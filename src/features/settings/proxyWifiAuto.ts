import { useEffect } from "react";
import { api, isHarmony } from "../../shared/api/api";
import { showToast } from "../../shared/model/store";
import { tr } from "../../shared/i18n";
import {
  loadActiveProfileId,
  loadProfiles,
  loadWifiRule,
  storeProfiles,
  WIFI_OFF_DIRECT_ID,
  WIFI_RULE_CHANGED_EVENT,
  type ProxyProfile,
} from "./proxyProfiles";

/**
 * WiFi 自动切换代理引擎：APP 启动、网络变化与定时轮询时检测当前 SSID。
 * 手动选择优先：规则只在 WiFi 连接状态变化（连上/离开指定 SSID）的那一刻
 * 触发一次，之后手动切换的代理一直生效到下一次状态变化，不再轮询纠正。
 * 连上指定 SSID 自动切 on 配置；离开指定 SSID 时，若规则记住了选择
 * （offRemembered）自动切 off 目标，否则派发离开事件由 App 层弹窗手动选。
 * 仅在自定义模式下切换/弹窗；读不到 SSID（无权限/平台不支持）时不做任何
 * 动作，避免误切。日志不记录 SSID 明文（弹窗标题展示给用户本人除外）。
 */

export const WIFI_LEFT_EVENT = "hg:proxy-wifi-left";
export type ProxyWifiLeftDetail = { ssid: string; onProfileId: string };

const POLL_MS = 15_000;
let checking = false;
/** 上次检测是否命中指定 SSID；null 表示本会话尚未成功检测。 */
let lastMatched: boolean | null = null;
/** 本次离开是否已弹窗；重新连上指定 SSID 后复位，防轮询重复弹窗。 */
let promptedForLeave = false;
/** 最近一次 WiFi 状态变化时刻，供自动选最快让行（WiFi 切换优先）。 */
let lastTransitionAt = 0;
export function lastWifiTransitionAt(): number { return lastTransitionAt; }

async function switchToProfile(target: ProxyProfile): Promise<void> {
  await api.proxySet("custom", target.url);
  storeProfiles(loadProfiles(), target.id);
  window.dispatchEvent(new Event("hg:proxy-changed"));
  showToast(
    tr("network.proxyWifiAutoSwitched", target.name || tr("network.proxyProfileUnnamed")),
    "ok",
  );
}

export async function checkProxyWifiRule(): Promise<void> {
  if (!isHarmony || checking) return;
  const rule = loadWifiRule();
  if (!rule.enabled || !rule.ssid.trim()) {
    lastMatched = null;
    promptedForLeave = false;
    return;
  }
  checking = true;
  try {
    const wifi = await api.wifiSsid(false);
    if (wifi.outcome !== "ok" && wifi.outcome !== "not_connected") return;
    const matched = wifi.outcome === "ok" && (wifi.ssid || "").trim() === rule.ssid.trim();
    const wasMatched = lastMatched;
    lastMatched = matched;
    if (matched) promptedForLeave = false;
    // 手动优先：只在状态变化那一刻触发；状态未变时用户手动选的代理保持生效。
    const transition = wasMatched === null || wasMatched !== matched;
    if (!transition) return;
    lastTransitionAt = Date.now();

    const state = await api.proxyState();
    if (state.mode !== "custom") return;
    const profiles = loadProfiles();

    if (matched) {
      const target = profiles.find(profile => profile.id === rule.onProfileId);
      if (!target || !target.url) return;
      if (loadActiveProfileId() === target.id && state.url === target.url) return;
      await switchToProfile(target);
      return;
    }

    // 未命中指定 SSID。
    if (rule.offRemembered && rule.offProfileId) {
      if (rule.offProfileId === WIFI_OFF_DIRECT_ID) {
        await api.proxySet("off", "");
        window.dispatchEvent(new Event("hg:proxy-changed"));
        showToast(tr("network.proxyWifiAutoSwitched", tr("common.direct")), "ok");
        return;
      }
      const target = profiles.find(profile => profile.id === rule.offProfileId);
      if (!target || !target.url) return;
      if (loadActiveProfileId() === target.id && state.url === target.url) return;
      await switchToProfile(target);
      return;
    }

    // 手动选模式：仅当刚离开（命中→未命中）或本会话首次检测就已离开且
    // 当前生效的正是 on 配置时弹窗；同一次离开只弹一次。
    if (promptedForLeave) return;
    if (wasMatched === false) return;
    const onProfile = profiles.find(profile => profile.id === rule.onProfileId);
    if (!onProfile || !onProfile.url) return;
    if (loadActiveProfileId() !== onProfile.id || state.url !== onProfile.url) return;
    promptedForLeave = true;
    const detail: ProxyWifiLeftDetail = { ssid: rule.ssid.trim(), onProfileId: onProfile.id };
    window.dispatchEvent(new CustomEvent<ProxyWifiLeftDetail>(WIFI_LEFT_EVENT, { detail }));
  } catch {
    // 切换失败时恢复旧状态，下次轮询按状态变化重试；不打扰用户。
    lastMatched = null;
  } finally {
    checking = false;
  }
}

/** 在 App 层挂载一次：打开 APP 后自动运行，不依赖代理弹窗。 */
export function useProxyWifiAutoSwitch(): void {
  useEffect(() => {
    if (!isHarmony) return;
    const check = () => { void checkProxyWifiRule(); };
    check();
    const timer = window.setInterval(check, POLL_MS);
    const onVisibility = () => { if (!document.hidden) check(); };
    window.addEventListener("online", check);
    window.addEventListener("offline", check);
    const onRuleChanged = () => { lastMatched = null; promptedForLeave = false; check(); };
    window.addEventListener(WIFI_RULE_CHANGED_EVENT, onRuleChanged);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", check);
      window.removeEventListener("offline", check);
      window.removeEventListener(WIFI_RULE_CHANGED_EVENT, onRuleChanged);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
}
