import { useEffect } from "react";
import { api, isHarmony } from "../../shared/api/api";
import { showToast } from "../../shared/model/store";
import { tr } from "../../shared/i18n";
import {
  loadActiveProfileId,
  loadProfiles,
  loadWifiRule,
  storeProfiles,
  WIFI_RULE_CHANGED_EVENT,
} from "./proxyProfiles";

/**
 * WiFi 自动切换代理引擎：APP 启动、网络变化与定时轮询时检测当前 SSID，
 * 命中规则 SSID 切 on 配置，否则切 off 配置。仅在自定义模式下生效；
 * 读不到 SSID（无权限/平台不支持）时不做任何切换，避免误切。
 * 日志不记录 SSID 明文。
 */

const POLL_MS = 15_000;
let checking = false;

export async function checkProxyWifiRule(): Promise<void> {
  if (!isHarmony || checking) return;
  const rule = loadWifiRule();
  if (!rule.enabled || !rule.ssid.trim()) return;
  checking = true;
  try {
    const state = await api.proxyState();
    if (state.mode !== "custom") return;
    const wifi = await api.wifiSsid(false);
    if (wifi.outcome !== "ok" && wifi.outcome !== "not_connected") return;
    const matched = wifi.outcome === "ok" && (wifi.ssid || "").trim() === rule.ssid.trim();
    const targetId = matched ? rule.onProfileId : rule.offProfileId;
    if (!targetId) return;
    const profiles = loadProfiles();
    const target = profiles.find(profile => profile.id === targetId);
    if (!target || !target.url) return;
    if (loadActiveProfileId() === target.id && state.url === target.url) return;
    await api.proxySet("custom", target.url);
    storeProfiles(profiles, target.id);
    window.dispatchEvent(new Event("hg:proxy-changed"));
    showToast(
      tr("network.proxyWifiAutoSwitched", target.name || tr("network.proxyProfileUnnamed")),
      "ok",
    );
  } catch {
    // 检测/切换失败静默等待下次轮询，不打扰用户。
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
    window.addEventListener(WIFI_RULE_CHANGED_EVENT, check);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", check);
      window.removeEventListener("offline", check);
      window.removeEventListener(WIFI_RULE_CHANGED_EVENT, check);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
}
