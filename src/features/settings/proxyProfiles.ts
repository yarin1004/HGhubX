/** 代理配置列表与 WiFi 自动切换规则的本地存储（仅前端 localStorage，不含后端状态）。 */

export type ProxyProfile = { id: string; name: string; url: string };

export type ProxyWifiRule = {
  enabled: boolean;
  ssid: string;
  onProfileId: string;
  offProfileId: string;
};

export const PROFILES_KEY = "hghubx_proxy_profiles";
export const PROFILE_ACTIVE_KEY = "hghubx_proxy_profile_active";
export const WIFI_RULE_KEY = "hghubx_proxy_wifi_rule";
export const WIFI_RULE_CHANGED_EVENT = "hg:proxy-wifi-rule-changed";

export const newProfileId = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export function loadProfiles(): ProxyProfile[] {
  try {
    const raw = localStorage.getItem(PROFILES_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is ProxyProfile =>
      !!item && typeof item === "object"
      && typeof (item as ProxyProfile).id === "string"
      && typeof (item as ProxyProfile).name === "string"
      && typeof (item as ProxyProfile).url === "string");
  } catch {
    return [];
  }
}

export function loadActiveProfileId(): string {
  try {
    return localStorage.getItem(PROFILE_ACTIVE_KEY) || "";
  } catch {
    return "";
  }
}

export function storeProfiles(profiles: ProxyProfile[], activeId: string) {
  try {
    localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles));
    localStorage.setItem(PROFILE_ACTIVE_KEY, activeId);
  } catch {
    // 存储不可用时仅保留内存状态，不阻断代理切换。
  }
}

export function loadWifiRule(): ProxyWifiRule {
  const fallback: ProxyWifiRule = { enabled: false, ssid: "", onProfileId: "", offProfileId: "" };
  try {
    const raw = localStorage.getItem(WIFI_RULE_KEY);
    if (!raw) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return fallback;
    const rule = parsed as Partial<ProxyWifiRule>;
    return {
      enabled: rule.enabled === true,
      ssid: typeof rule.ssid === "string" ? rule.ssid : "",
      onProfileId: typeof rule.onProfileId === "string" ? rule.onProfileId : "",
      offProfileId: typeof rule.offProfileId === "string" ? rule.offProfileId : "",
    };
  } catch {
    return fallback;
  }
}

export function storeWifiRule(rule: ProxyWifiRule) {
  try {
    localStorage.setItem(WIFI_RULE_KEY, JSON.stringify(rule));
  } catch {
    // 存储不可用时规则仅在本会话内由调用方状态持有。
  }
  window.dispatchEvent(new Event(WIFI_RULE_CHANGED_EVENT));
}
