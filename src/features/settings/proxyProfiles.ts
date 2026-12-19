/** 代理配置列表与 WiFi 自动切换规则的本地存储（仅前端 localStorage，不含后端状态）。 */

export type ProxyProfile = { id: string; name: string; url: string };

export type ProxyWifiRule = {
  enabled: boolean;
  ssid: string;
  onProfileId: string;
  /** 离开指定 WiFi 后的目标：配置 id，或 WIFI_OFF_DIRECT_ID 表示直连。 */
  offProfileId: string;
  /**
   * true：离开时自动切 offProfileId（弹窗勾选「记住我的选择」或三级菜单选定）；
   * false/缺省：离开时弹窗手动选。旧规则无此字段，按手动选处理。
   */
  offRemembered?: boolean;
};

/** offProfileId 的直连哨兵值（配置 id 以 p 开头，不会冲突）。 */
export const WIFI_OFF_DIRECT_ID = "__direct__";

export const PROFILES_KEY = "hghubx_proxy_profiles";
export const PROFILE_ACTIVE_KEY = "hghubx_proxy_profile_active";
export const WIFI_RULE_KEY = "hghubx_proxy_wifi_rule";
export const WIFI_RULE_CHANGED_EVENT = "hg:proxy-wifi-rule-changed";
export const PROBES_KEY = "hghubx_proxy_probes";
export const FAIL_PROMPT_KEY = "hghubx_proxy_fail_prompt";
export const FAIL_PROMPT_CHANGED_EVENT = "hg:proxy-fail-prompt-changed";
export const AUTO_FASTEST_KEY = "hghubx_proxy_auto_fastest";
export const AUTO_FASTEST_CHANGED_EVENT = "hg:proxy-auto-fastest-changed";

/** 「自动选最快」设置：定时测速全部配置，自动切延迟最低的。 */
export type ProxyAutoFastest = {
  enabled: boolean;
  /** 测速间隔（分钟），1-120，默认 15。 */
  intervalMinutes: number;
  /** 切换门槛（ms），0-1000，默认 50；0 表示有更快的就切。 */
  thresholdMs: number;
};

export function loadAutoFastest(): ProxyAutoFastest {
  const fallback: ProxyAutoFastest = { enabled: false, intervalMinutes: 15, thresholdMs: 50 };
  try {
    const raw = localStorage.getItem(AUTO_FASTEST_KEY);
    if (!raw) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return fallback;
    const value = parsed as Partial<ProxyAutoFastest>;
    const interval = typeof value.intervalMinutes === "number" && Number.isFinite(value.intervalMinutes)
      ? Math.min(120, Math.max(1, Math.round(value.intervalMinutes))) : fallback.intervalMinutes;
    const threshold = typeof value.thresholdMs === "number" && Number.isFinite(value.thresholdMs)
      ? Math.min(1000, Math.max(0, Math.round(value.thresholdMs))) : fallback.thresholdMs;
    return { enabled: value.enabled === true, intervalMinutes: interval, thresholdMs: threshold };
  } catch {
    return fallback;
  }
}

export function storeAutoFastest(setting: ProxyAutoFastest) {
  try {
    localStorage.setItem(AUTO_FASTEST_KEY, JSON.stringify(setting));
  } catch {
    // 存储不可用时仅本会话生效，由调用方状态持有。
  }
  window.dispatchEvent(new Event(AUTO_FASTEST_CHANGED_EVENT));
}

/** 「代理不通时提醒切换」开关，默认开启。 */
export function loadFailPromptEnabled(): boolean {
  try {
    return localStorage.getItem(FAIL_PROMPT_KEY) !== "0";
  } catch {
    return true;
  }
}

export function storeFailPromptEnabled(enabled: boolean) {
  try {
    localStorage.setItem(FAIL_PROMPT_KEY, enabled ? "1" : "0");
  } catch {
    // 存储不可用时仅本会话生效，由调用方状态持有。
  }
  window.dispatchEvent(new Event(FAIL_PROMPT_CHANGED_EVENT));
}

/** 单条配置最近一次测速结果，分类页胶囊与代理页共享。 */
export type ProxyProfileProbe = { ok: boolean; ms: number };

export function loadProfileProbes(): Record<string, ProxyProfileProbe> {
  try {
    const raw = localStorage.getItem(PROBES_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const probes: Record<string, ProxyProfileProbe> = {};
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (value && typeof value === "object"
        && typeof (value as ProxyProfileProbe).ok === "boolean"
        && typeof (value as ProxyProfileProbe).ms === "number") {
        probes[id] = value as ProxyProfileProbe;
      }
    }
    return probes;
  } catch {
    return {};
  }
}

export function storeProfileProbes(probes: Record<string, ProxyProfileProbe>) {
  try {
    localStorage.setItem(PROBES_KEY, JSON.stringify(probes));
  } catch {
    // 存储不可用时测速结果仅保留在内存。
  }
}

export function storeProfileProbe(id: string, probe: ProxyProfileProbe): Record<string, ProxyProfileProbe> {
  const probes = { ...loadProfileProbes(), [id]: probe };
  storeProfileProbes(probes);
  return probes;
}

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
  const fallback: ProxyWifiRule = { enabled: false, ssid: "", onProfileId: "", offProfileId: "", offRemembered: false };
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
      offRemembered: rule.offRemembered === true,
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

/** 源站健康状态：代理通但源站不通时为 abnormal，分类页源胶囊变黄提示。 */
export const SOURCE_HEALTH_EVENT = "hg:source-health-changed";
const SOURCE_HEALTH_KEY = "hghubx_source_health";

export function loadSourceAbnormal(): boolean {
  try {
    return window.localStorage.getItem(SOURCE_HEALTH_KEY) === "abnormal";
  } catch {
    return false;
  }
}

export function storeSourceHealth(sourceOk: boolean | undefined): void {
  if (sourceOk === undefined) return;
  try {
    const next = sourceOk ? "ok" : "abnormal";
    if (window.localStorage.getItem(SOURCE_HEALTH_KEY) !== next) {
      window.localStorage.setItem(SOURCE_HEALTH_KEY, next);
      window.dispatchEvent(new Event(SOURCE_HEALTH_EVENT));
    }
  } catch {
    // 存储不可用时仅靠事件通知当前页面。
    window.dispatchEvent(new Event(SOURCE_HEALTH_EVENT));
  }
}
