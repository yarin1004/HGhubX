import { useEffect } from "react";
import { api } from "../../shared/api/api";
import { showToast } from "../../shared/model/store";
import { tr } from "../../shared/i18n";
import {
  AUTO_FASTEST_CHANGED_EVENT,
  loadActiveProfileId,
  loadAutoFastest,
  loadProfiles,
  storeProfileProbe,
  storeProfiles,
  type ProxyProfile,
} from "./proxyProfiles";
import { lastWifiTransitionAt } from "./proxyWifiAuto";
import { proxyPromptOwner } from "./proxyPromptGate";

/**
 * 「自动选最快」引擎：开启后按自定义间隔（分钟）定时测速全部配置，
 * 自动切换到延迟最低的可用配置。当前配置比最快慢超过门槛（ms，
 * 0 表示有更快的就切）或当前不通时才切，差距在门槛内不切防频繁跳。
 * 手动切换后本轮不纠正（测速期间生效配置变了就放弃本轮切换），
 * 下一轮测速再按规则判断。WiFi 状态变化触发的切换优先：变化后
 * 1 分钟内本引擎不切换；全局代理弹窗打开时也不切换。仅前台运行，
 * 仅自定义模式。测速结果写入共享 probes。日志不含账密。
 */

const WIFI_PRIORITY_MS = 60_000;

let running = false;
let timer = -1;
let nextDueAt = 0;

async function runAutoFastestRound(): Promise<void> {
  if (running || document.hidden) return;
  const setting = loadAutoFastest();
  if (!setting.enabled) return;
  running = true;
  try {
    let state;
    try {
      state = await api.proxyState();
    } catch {
      return; // 状态未知本轮跳过。
    }
    if (state.mode !== "custom") return;
    const profiles = loadProfiles().filter(profile => profile.url);
    if (profiles.length < 2) return;
    const activeAtStart = loadActiveProfileId();
    const current = profiles.find(profile => profile.id === activeAtStart)
      || profiles.find(profile => profile.url === state.url);
    if (!current) return;

    const results = new Map<string, { ok: boolean; ms: number }>();
    for (const profile of profiles) {
      let result = { ok: false, ms: 0 };
      try {
        const probe = await api.proxyTest("custom", profile.url);
        result = { ok: probe.ok, ms: probe.ms };
      } catch {
        result = { ok: false, ms: 0 };
      }
      results.set(profile.id, result);
      storeProfileProbe(profile.id, result);
    }

    let fastest: ProxyProfile | null = null;
    let fastestMs = Number.POSITIVE_INFINITY;
    for (const profile of profiles) {
      const result = results.get(profile.id);
      if (result?.ok && result.ms < fastestMs) {
        fastest = profile;
        fastestMs = result.ms;
      }
    }
    if (!fastest || fastest.id === current.id) return;
    const currentResult = results.get(current.id);
    const shouldSwitch = !currentResult?.ok
      || currentResult.ms - fastestMs > setting.thresholdMs;
    if (!shouldSwitch) return;

    // 手动优先：测速期间用户手动切了代理，本轮不纠正，下一轮再判断。
    if (loadActiveProfileId() !== activeAtStart) return;
    // WiFi 变化触发的切换优先，本轮让行。
    if (Date.now() - lastWifiTransitionAt() < WIFI_PRIORITY_MS) return;
    // 全局代理弹窗打开时不抢切换。
    if (proxyPromptOwner()) return;

    await api.proxySet("custom", fastest.url);
    storeProfiles(loadProfiles(), fastest.id);
    window.dispatchEvent(new Event("hg:proxy-changed"));
    showToast(
      tr("network.proxyAutoFastestSwitched", fastest.name || tr("network.proxyProfileUnnamed"), fastestMs),
      "ok",
    );
  } catch {
    // 本轮失败静默等下一轮，不打扰用户。
  } finally {
    running = false;
  }
}

function schedule(): void {
  if (timer !== -1) {
    window.clearTimeout(timer);
    timer = -1;
  }
  const setting = loadAutoFastest();
  if (!setting.enabled) {
    nextDueAt = 0;
    return;
  }
  const intervalMs = setting.intervalMinutes * 60_000;
  nextDueAt = Date.now() + intervalMs;
  timer = window.setTimeout(() => {
    timer = -1;
    void runAutoFastestRound().finally(schedule);
  }, intervalMs);
}

/** 在 App 层挂载一次：打开 APP 后自动运行，不依赖代理弹窗。 */
export function useProxyAutoFastest(): void {
  useEffect(() => {
    schedule();
    const onSettingChanged = () => schedule();
    const onVisibility = () => {
      if (document.hidden) return;
      // 回前台时若已到测速时间，立即补测一轮再重新排程。
      if (loadAutoFastest().enabled && nextDueAt > 0 && Date.now() >= nextDueAt) {
        if (timer !== -1) {
          window.clearTimeout(timer);
          timer = -1;
        }
        void runAutoFastestRound().finally(schedule);
      }
    };
    window.addEventListener(AUTO_FASTEST_CHANGED_EVENT, onSettingChanged);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      if (timer !== -1) window.clearTimeout(timer);
      timer = -1;
      window.removeEventListener(AUTO_FASTEST_CHANGED_EVENT, onSettingChanged);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
}
