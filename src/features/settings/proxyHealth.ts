import { useEffect } from "react";
import { api } from "../../shared/api/api";
import {
  FAIL_PROMPT_CHANGED_EVENT,
  loadActiveProfileId,
  loadFailPromptEnabled,
  loadProfiles,
  storeProfileProbe,
  storeSourceHealth,
} from "./proxyProfiles";
import { claimProxyPrompt, releaseProxyPrompt } from "./proxyPromptGate";

/**
 * 当前代理健康检测引擎：自定义模式且有生效配置时，APP 前台每 30 秒
 * 测一次当前代理，连续 2 次失败判定不通并派发事件由 App 层弹窗选代理。
 * 切后台暂停、回前台立即测一次；恢复通畅自动重置计数并关闭弹窗。
 * 「稍后再说」后 5 分钟内不再弹；与离开 WiFi 弹窗经互斥门只弹一个
 * （离开弹窗优先，本弹窗抢不到门时等下个检测周期再试）。
 * 测速结果写入共享 probes，分类页胶囊同步红/绿。日志不含账密。
 */

export const HEALTH_FAIL_EVENT = "hg:proxy-health-failed";
export const HEALTH_CLOSE_EVENT = "hg:proxy-health-close";
export type ProxyHealthFailDetail = { profileId: string };

export const HEALTH_PROMPT_OWNER = "proxy-health";

const CHECK_INTERVAL_MS = 30_000;
const FAIL_THRESHOLD = 2;
const SNOOZE_MS = 5 * 60_000;

let checking = false;
let failProfileId = "";
let failCount = 0;
let snoozeUntil = 0;
let promptOpen = false;

function resetFailures(): void {
  failProfileId = "";
  failCount = 0;
  snoozeUntil = 0;
}

function closePromptFromEngine(): void {
  if (!promptOpen) return;
  promptOpen = false;
  releaseProxyPrompt(HEALTH_PROMPT_OWNER);
  window.dispatchEvent(new Event(HEALTH_CLOSE_EVENT));
}

/** 弹窗内选了新配置/直连或重新检测已通：重置计数，关闭后不再弹。 */
export function resolveProxyHealth(): void {
  resetFailures();
  promptOpen = false;
  releaseProxyPrompt(HEALTH_PROMPT_OWNER);
}

/** 弹窗点「稍后再说」（或被离开 WiFi 弹窗抢占）：5 分钟内不再弹。 */
export function snoozeProxyHealth(): void {
  snoozeUntil = Date.now() + SNOOZE_MS;
  promptOpen = false;
  releaseProxyPrompt(HEALTH_PROMPT_OWNER);
}

export async function checkProxyHealth(): Promise<void> {
  if (checking || document.hidden) return;
  if (!loadFailPromptEnabled()) {
    resetFailures();
    closePromptFromEngine();
    return;
  }
  checking = true;
  try {
    let state;
    try {
      state = await api.proxyState();
    } catch {
      return; // 状态未知不判定失败，等下个周期。
    }
    if (state.mode !== "custom") {
      resetFailures();
      closePromptFromEngine();
      return;
    }
    const profiles = loadProfiles();
    const current = profiles.find(profile => profile.id === loadActiveProfileId())
      || profiles.find(profile => profile.url && profile.url === state.url);
    if (!current || !current.url) {
      resetFailures();
      closePromptFromEngine();
      return;
    }
    let ok = false;
    try {
      const result = await api.proxyTest("custom", current.url);
      ok = result.ok;
      storeProfileProbe(current.id, { ok: result.ok, ms: result.ms });
      if (result.ok) storeSourceHealth(result.source_ok);
    } catch {
      storeProfileProbe(current.id, { ok: false, ms: 0 });
    }
    if (ok) {
      resetFailures();
      closePromptFromEngine();
      return;
    }
    if (failProfileId === current.id) {
      failCount += 1;
    } else {
      failProfileId = current.id;
      failCount = 1;
    }
    if (failCount < FAIL_THRESHOLD || promptOpen || Date.now() < snoozeUntil) return;
    if (!claimProxyPrompt(HEALTH_PROMPT_OWNER)) return; // 离开 WiFi 弹窗占用中，下个周期再试。
    promptOpen = true;
    const detail: ProxyHealthFailDetail = { profileId: current.id };
    window.dispatchEvent(new CustomEvent<ProxyHealthFailDetail>(HEALTH_FAIL_EVENT, { detail }));
  } finally {
    checking = false;
  }
}

/** 在 App 层挂载一次：打开 APP 后自动运行，不依赖代理弹窗。 */
export function useProxyHealthMonitor(): void {
  useEffect(() => {
    const check = () => { void checkProxyHealth(); };
    check();
    const timer = window.setInterval(check, CHECK_INTERVAL_MS);
    const onVisibility = () => { if (!document.hidden) check(); };
    const onProxyChanged = () => {
      // 已切换到新代理（手动/WiFi 自动/弹窗内选择）：旧失败计数作废。
      resetFailures();
      closePromptFromEngine();
    };
    const onSettingChanged = () => {
      if (loadFailPromptEnabled()) {
        check();
      } else {
        resetFailures();
        closePromptFromEngine();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("hg:proxy-changed", onProxyChanged);
    window.addEventListener(FAIL_PROMPT_CHANGED_EVENT, onSettingChanged);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("hg:proxy-changed", onProxyChanged);
      window.removeEventListener(FAIL_PROMPT_CHANGED_EVENT, onSettingChanged);
    };
  }, []);
}
