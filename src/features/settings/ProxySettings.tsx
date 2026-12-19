import { useEffect, useRef, useState } from "react";
import { api, isHarmony, isMobile, type ProxyMode, type ProxyProbe, type ProxyState, type WifiSsidResult } from "../../shared/api/api";
import { classifyApiError } from "../../shared/api/errorFormat";
import { useToast } from "../../shared/model/store";
import { IChevR, IEye, IEyeOff, ILink } from "../../shared/ui/icons";
import { Button, Input, SegmentedControl } from "../../shared/ui/ios/controls";
import { DialogHeader, Modal, Sheet, Toggle } from "../../shared/ui/ui";
import { tr, trDynamic, N_, type MessageKey } from "../../shared/i18n";
import { composeProxyFields, parseProxyDraft, type ProxyProtocol } from "./proxyUrl";
import {
  loadActiveProfileId,
  loadAutoFastest,
  loadFailPromptEnabled,
  loadProfileProbes,
  loadProfiles,
  loadWifiRule,
  newProfileId,
  storeAutoFastest,
  storeFailPromptEnabled,
  storeProfileProbe,
  storeProfiles,
  storeWifiRule,
  WIFI_OFF_DIRECT_ID,
  type ProxyAutoFastest,
  type ProxyProfile,
  type ProxyWifiRule,
} from "./proxyProfiles";

const MODES: ProxyMode[] = ["system", "custom", "off"];
const PROTOCOLS: ProxyProtocol[] = ["http", "https", "socks5"];
const PROTOCOL_LABELS: Record<ProxyProtocol, string> = { http: "HTTP", https: "HTTPS", socks5: "SOCKS5" };
const LABELS: Record<ProxyMode, MessageKey> = { system: N_("network.system"), custom: N_("common.custom"), off: N_("common.direct") };
const message = (error: unknown, fallback: string) => error instanceof Error ? error.message : typeof error === "string" ? error : fallback;

type ProfileProbe = { ok: boolean; ms: number };

/** 列表只展示脱敏地址（协议/主机/端口），不显示账号密码。 */
function maskedAddress(url: string): string {
  if (!url) return "";
  return parseProxyDraft(url).address;
}

function summary(state: ProxyState | null, failed: boolean): string {
  if (!state) return failed ? tr("network.failedToReadOpenToRetry") : tr("network.loading");
  if (state.mode === "off") return isMobile ? tr("network.directIgnoresSystemProxy") : tr("network.directIgnoresSystemProxyAndEnvironment");
  if (state.effective) return `${tr(LABELS[state.mode])} · ${trDynamic(state.effective)}`;
  return state.mode === "custom" ? tr("network.customProxy") : state.system_proxy || state.env_proxy ? tr("network.systemProxyDetected") : tr("network.systemNoProxyDetected");
}

/** Standalone proxy dialog/sheet mounted either from Settings or the root quick-overlay host. */
export function ProxySettingsOverlay({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved?: (next: ProxyState) => void;
}) {
  const toast = useToast();
  const [mode, setMode] = useState<ProxyMode>("system");
  const [protocol, setProtocol] = useState<ProxyProtocol>("http");
  const [host, setHost] = useState("");
  const [port, setPort] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "test" | "save" | "switch" | "testAll" | "delete">("");
  const [probe, setProbe] = useState<ProxyProbe | null>(null);
  const [profiles, setProfiles] = useState<ProxyProfile[]>([]);
  const [activeId, setActiveId] = useState("");
  const [editingId, setEditingId] = useState("");
  const [profileName, setProfileName] = useState("");
  const [profileProbes, setProfileProbes] = useState<Record<string, ProfileProbe>>({});
  const [testingId, setTestingId] = useState("");
  const [wifiRule, setWifiRule] = useState<ProxyWifiRule>(() => loadWifiRule());
  const [wifiSheetOpen, setWifiSheetOpen] = useState(false);
  const [wifiDraft, setWifiDraft] = useState<{ ssid: string; onProfileId: string; offProfileId: string }>(
    { ssid: "", onProfileId: "", offProfileId: "" },
  );
  const [currentWifi, setCurrentWifi] = useState<WifiSsidResult | null>(null);
  const [wifiBusy, setWifiBusy] = useState(false);
  const [failPromptEnabled, setFailPromptEnabled] = useState(() => loadFailPromptEnabled());
  const [autoFastest, setAutoFastest] = useState<ProxyAutoFastest>(() => loadAutoFastest());
  const [fastestSheetOpen, setFastestSheetOpen] = useState(false);
  const [fastestDraft, setFastestDraft] = useState<{ intervalMinutes: string; thresholdMs: string }>(
    { intervalMinutes: "15", thresholdMs: "50" },
  );
  const [testAllProgress, setTestAllProgress] = useState<{ done: number; total: number } | null>(null);
  const request = useRef(0);
  const probeGeneration = useRef(0);
  const pending = useRef(false);

  const read = async () => {
    const generation = ++request.current;
    setLoading(true);
    setLoadError("");
    setReady(false);
    try {
      const next = await api.proxyState();
      if (generation !== request.current) return;
      let stored = loadProfiles();
      if (stored.length === 0) {
        stored = [{ id: newProfileId(), name: tr("network.proxyProfileDefault"), url: next.url || "" }];
        storeProfiles(stored, stored[0].id);
      }
      let active = loadActiveProfileId();
      if (!stored.some(profile => profile.id === active)) {
        active = (stored.find(profile => profile.url && profile.url === next.url) || stored[0]).id;
      }
      const editing = stored.find(profile => profile.id === active) || stored[0];
      const parsed = parseProxyDraft(editing.url || next.url || "");
      setProfiles(stored);
      setActiveId(active);
      setEditingId(editing.id);
      setProfileName(editing.name);
      setProfileProbes(loadProfileProbes());
      setMode(next.mode);
      setProtocol(parsed.protocol);
      setHost(parsed.host);
      setPort(parsed.port);
      setUsername(parsed.username);
      setPassword(parsed.password);
            setPasswordVisible(false);
      setWifiRule(loadWifiRule());
      setFailPromptEnabled(loadFailPromptEnabled());
      setAutoFastest(loadAutoFastest());
      setReady(true);
      void refreshCurrentWifi(false);
    } catch (failure) {
      if (generation === request.current) setLoadError(message(failure, tr("network.failedToReadProxySettingsPlease")));
    } finally {
      if (generation === request.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
        setProbe(null);
    setError("");
    void read();
    const invalidateProbe = () => { probeGeneration.current++; setProbe(null); };
    window.addEventListener("hg:line-changed", invalidateProbe);
    window.addEventListener("hg:source-changed", invalidateProbe);
    return () => {
      request.current++;
      probeGeneration.current++;
      window.removeEventListener("hg:line-changed", invalidateProbe);
      window.removeEventListener("hg:source-changed", invalidateProbe);
    };
  }, [open]);

  const close = () => {
    if (pending.current) return;
    request.current++;
        onClose();
  };
  const change = () => { probeGeneration.current++; setProbe(null); setError(""); };
  const refreshCurrentWifi = async (requestPermission: boolean): Promise<WifiSsidResult | null> => {
    if (!isHarmony) {
      const unavailable: WifiSsidResult = { outcome: "unavailable" };
      setCurrentWifi(unavailable);
      return unavailable;
    }
    setWifiBusy(true);
    try {
      const result = await api.wifiSsid(requestPermission);
      setCurrentWifi(result);
      return result;
    } catch {
      const failed: WifiSsidResult = { outcome: "error" };
      setCurrentWifi(failed);
      return failed;
    } finally {
      setWifiBusy(false);
    }
  };
  const updateWifiRule = (patch: Partial<ProxyWifiRule>) => {
    setWifiRule(previous => {
      const next: ProxyWifiRule = { ...previous, ...patch };
      if (next.enabled) {
        if (!profiles.some(profile => profile.id === next.onProfileId)) {
          next.onProfileId = activeId || profiles[0]?.id || "";
        }
      }
      storeWifiRule(next);
      return next;
    });
  };
  const useCurrentWifi = async () => {
    const result = await refreshCurrentWifi(true);
    if (result?.outcome === "ok" && result.ssid) {
      setWifiDraft(previous => ({ ...previous, ssid: result.ssid || "" }));
    }
  };
  const openWifiSheet = () => {
    if (!isHarmony || disabled) return;
    const onProfileId = profiles.some(profile => profile.id === wifiRule.onProfileId)
      ? wifiRule.onProfileId
      : (activeId || profiles[0]?.id || "");
    const offProfileId = wifiRule.offRemembered
      && (wifiRule.offProfileId === WIFI_OFF_DIRECT_ID
        || profiles.some(profile => profile.id === wifiRule.offProfileId))
      ? wifiRule.offProfileId
      : "";
    setWifiDraft({ ssid: wifiRule.ssid, onProfileId, offProfileId });
    setWifiSheetOpen(true);
    void refreshCurrentWifi(false);
  };
  const saveWifiRule = () => {
    const next: ProxyWifiRule = { ...wifiRule, ...wifiDraft, ssid: wifiDraft.ssid.trim(), offRemembered: wifiDraft.offProfileId !== "" };
    setWifiRule(next);
    storeWifiRule(next);
    setWifiSheetOpen(false);
    toast(tr("network.proxyWifiSaved"), "ok");
  };
  const openFastestSheet = () => {
    if (disabled) return;
    setFastestDraft({
      intervalMinutes: String(autoFastest.intervalMinutes),
      thresholdMs: String(autoFastest.thresholdMs),
    });
    setFastestSheetOpen(true);
  };
  const saveAutoFastest = () => {
    const interval = Number.parseInt(fastestDraft.intervalMinutes, 10);
    const threshold = Number.parseInt(fastestDraft.thresholdMs, 10);
    const next: ProxyAutoFastest = {
      ...autoFastest,
      intervalMinutes: Number.isFinite(interval) ? Math.min(120, Math.max(1, interval)) : 15,
      thresholdMs: Number.isFinite(threshold) ? Math.min(1000, Math.max(0, threshold)) : 50,
    };
    setAutoFastest(next);
    storeAutoFastest(next);
    setFastestSheetOpen(false);
    toast(tr("network.proxyAutoFastestSaved"), "ok");
  };
  const selectProfile = (profile: ProxyProfile, force = false) => {
    if (pending.current && !force) return;
    const parsed = parseProxyDraft(profile.url);
    setEditingId(profile.id);
    setProfileName(profile.name);
    setProtocol(parsed.protocol);
    setHost(parsed.host);
    setPort(parsed.port);
    setUsername(parsed.username);
    setPassword(parsed.password);
        setPasswordVisible(false);
    change();
  };
  const addProfile = () => {
    if (pending.current || !ready) return;
    const profile: ProxyProfile = { id: newProfileId(), name: tr("network.proxyProfileNew"), url: "" };
    const nextProfiles = [...profiles, profile];
    setProfiles(nextProfiles);
    storeProfiles(nextProfiles, activeId);
    selectProfile(profile);
  };
  const switchProfile = async (profile: ProxyProfile) => {
    if (pending.current || !ready || profile.id === activeId) return;
    if (!profile.url) { selectProfile(profile); return; }
    pending.current = true;
    setBusy("switch");
    setError("");
    try {
      const next = await api.proxySet("custom", profile.url);
      setActiveId(profile.id);
      storeProfiles(profiles, profile.id);
      selectProfile(profile, true);
      onSaved?.(next);
      window.dispatchEvent(new Event("hg:proxy-changed"));
      toast(tr("network.proxyProfileSwitched", profile.name || tr("network.proxyProfileUnnamed")), "ok");
    } catch (failure) {
      setError(message(failure, tr("network.switchFailed")));
    } finally {
      pending.current = false;
      setBusy("");
    }
  };
  const deleteProfile = async () => {
    if (pending.current || !ready || profiles.length <= 1) return;
    const remaining = profiles.filter(profile => profile.id !== editingId);
    if (remaining.length === profiles.length) return;
    const wasActive = editingId === activeId;
    const fallback = remaining[0];
    pending.current = true;
    setBusy("delete");
    setError("");
    try {
      if (wasActive && fallback.url) {
        const next = await api.proxySet("custom", fallback.url);
        onSaved?.(next);
        window.dispatchEvent(new Event("hg:proxy-changed"));
      }
      const nextActive = wasActive ? fallback.id : activeId;
      if (wifiRule.onProfileId === editingId || wifiRule.offProfileId === editingId) {
        updateWifiRule({
          onProfileId: wifiRule.onProfileId === editingId ? "" : wifiRule.onProfileId,
          offProfileId: wifiRule.offProfileId === editingId ? "" : wifiRule.offProfileId,
          offRemembered: wifiRule.offProfileId === editingId ? false : wifiRule.offRemembered,
        });
      }
      setProfiles(remaining);
      setActiveId(nextActive);
      storeProfiles(remaining, nextActive);
      selectProfile(wasActive ? fallback : (remaining.find(profile => profile.id === nextActive) || fallback), true);
    } catch (failure) {
      setError(message(failure, tr("network.switchFailed")));
    } finally {
      pending.current = false;
      setBusy("");
    }
  };
  const testOneProfile = async (profile: ProxyProfile) => {
    if (pending.current || !ready || testingId) return;
    if (!profile.url) {
      setProfileProbes(storeProfileProbe(profile.id, { ok: false, ms: 0 }));
      return;
    }
    setTestingId(profile.id);
    try {
      const result = await api.proxyTest("custom", profile.url);
      setProfileProbes(storeProfileProbe(profile.id, { ok: result.ok, ms: result.ms }));
    } catch {
      setProfileProbes(storeProfileProbe(profile.id, { ok: false, ms: 0 }));
    } finally {
      setTestingId("");
    }
  };
  const testAllProfiles = async () => {
    if (pending.current || !ready || profiles.length === 0) return;
    pending.current = true;
    setBusy("testAll");
    setError("");
    setTestAllProgress({ done: 0, total: profiles.length });
    try {
      for (let index = 0; index < profiles.length; index++) {
        const profile = profiles[index];
        let result: ProfileProbe = { ok: false, ms: 0 };
        if (profile.url) {
          try {
            const probeResult = await api.proxyTest("custom", profile.url);
            result = { ok: probeResult.ok, ms: probeResult.ms };
          } catch {
            result = { ok: false, ms: 0 };
          }
        }
        setProfileProbes(storeProfileProbe(profile.id, result));
        setTestAllProgress({ done: index + 1, total: profiles.length });
      }
    } finally {
      pending.current = false;
      setBusy("");
      setTestAllProgress(null);
    }
  };
  const run = async (action: "test" | "save") => {
    if (pending.current || !ready) return;
    let targetUrl = "";
    if (mode === "custom") {
      const composed = composeProxyFields(protocol, host, port, username, password);
      if (!composed.ok) {
        setError(tr(composed.errorKey));
        return;
      }
      targetUrl = composed.url;
    }
    pending.current = true;
    setBusy(action);
    setError("");
    setProbe(null);
    const generation = ++probeGeneration.current;
    try {
      if (action === "test") {
        const result = await api.proxyTest(mode, targetUrl);
        if (generation === probeGeneration.current) setProbe(result);
        else setError(tr("network.lineUpdatedPleaseReTestThe"));
      } else {
        const next = await api.proxySet(mode, targetUrl);
        if (mode === "custom" && editingId) {
          const name = profileName.trim() || tr("network.proxyProfileUnnamed");
          const nextProfiles = profiles.map(profile =>
            profile.id === editingId ? { ...profile, name, url: targetUrl } : profile);
          setProfiles(nextProfiles);
          setActiveId(editingId);
          storeProfiles(nextProfiles, editingId);
        }
        const parsed = parseProxyDraft(next.url || "");
        setMode(next.mode);
        setProtocol(parsed.protocol);
        setHost(parsed.host);
        setPort(parsed.port);
        setUsername(parsed.username);
        setPassword(parsed.password);
                onSaved?.(next);
        onClose();
        window.dispatchEvent(new Event("hg:proxy-changed"));
        toast(tr("network.proxySettingsSaved", tr(LABELS[next.mode])), "ok");
      }
    } catch (failure) {
      setError(message(failure, action === "test" ? tr("network.proxyCheckFailed") : tr("network.failedToSaveProxySettings")));
    } finally {
      pending.current = false;
      setBusy("");
    }
  };

  const disabled = !ready || loading || !!busy;
  const body = <div data-sheet-body="" className="flex flex-col min-h-0 max-h-full" style={isMobile ? undefined : { maxHeight: "min(78dvh, 640px)" }}>
    <DialogHeader
      leading={<span className="ios-setting-icon" aria-hidden="true"><ILink size={16} /></span>}
      title={tr("network.proxyAccess")}
      onClose={close}
      closeLabel={tr("network.closeProxySettings")}
      closeDisabled={!!busy}
    />
    <form className={`flex-1 min-h-0 scroll-y overflow-y-auto ${isMobile ? "px-4" : "px-5"} pt-4 pb-5 space-y-4`} onSubmit={(event) => { event.preventDefault(); void run("save"); }}>
      <p className="text-[13px] text-mut leading-relaxed">{tr("network.appliesToHghubxOnlyTestConnectivity")}</p>
      {loadError && <div role="alert" className="text-[13px] text-danger">
        {loadError}
        <Button onClick={() => { void read(); }} disabled={loading} className="min-h-10 px-3 ml-1 text-primary">{tr("network.reload")}</Button>
      </div>}
      {loading && <p role="status" className="text-[13px] text-mut">{tr("network.readingProxySettings")}</p>}
      <SegmentedControl aria-label={tr("network.proxyMode")} activeIndex={MODES.indexOf(mode)}>
        {MODES.map(value => <Button key={value} disabled={disabled} aria-pressed={mode === value}
          className={isMobile ? "min-h-12" : ""} onClick={() => { setMode(value); change(); }}>{tr(LABELS[value])}</Button>)}
      </SegmentedControl>
      {mode === "custom" && (() => {
        const eyeBtnClass = isMobile
          ? "absolute right-1 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-11 h-11 min-w-11 min-h-11 p-0 border-0 rounded-full bg-transparent shadow-none text-mut hover:text-on"
          : "absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-8 h-8 min-w-8 min-h-8 rounded-lg border-0 bg-transparent shadow-none text-mut hover:bg-[var(--p-hover)] hover:text-on";
        const hintId = `proxy-address-hint${error ? " proxy-form-error" : ""}`;
        return (
          <div className="space-y-3">
            <div className="rounded-2xl bg-s3/50 px-3.5 py-3">
              <div className="flex items-center gap-3">
                <Button disabled={disabled || !isHarmony} onClick={openWifiSheet}
                  aria-label={tr("network.proxyWifiAutoSwitch")}
                  className={`flex-1 min-w-0 text-left ${isMobile ? "min-h-12" : "min-h-10"}`}>
                  <span className="block text-[14px] text-on">{tr("network.proxyWifiAutoSwitch")}</span>
                  <span className="block text-[12px] text-mut truncate">
                    {!isHarmony
                      ? tr("network.proxyWifiUnavailable")
                      : wifiRule.ssid.trim()
                        ? tr("network.proxyWifiSummary", wifiRule.ssid.trim(),
                            profiles.find(profile => profile.id === wifiRule.onProfileId)?.name || tr("network.proxyProfileUnnamed"),
                            wifiRule.offRemembered
                              ? wifiRule.offProfileId === WIFI_OFF_DIRECT_ID
                                ? tr("common.direct")
                                : profiles.find(profile => profile.id === wifiRule.offProfileId)?.name || tr("network.proxyProfileUnnamed")
                              : tr("network.proxyWifiAskEachTime"))
                        : tr("network.proxyWifiSsid")}
                  </span>
                </Button>
                <Toggle on={wifiRule.enabled} disabled={disabled || !isHarmony}
                  label={tr("network.proxyWifiAutoSwitch")}
                  onChange={enabled => updateWifiRule({ enabled })} />
              </div>
            </div>
            <div className="rounded-2xl bg-s3/50 px-3.5 py-3">
              <div className="flex items-center gap-3">
                <Button disabled={disabled} onClick={openFastestSheet}
                  aria-label={tr("network.proxyAutoFastest")}
                  className={`flex-1 min-w-0 text-left ${isMobile ? "min-h-12" : "min-h-10"}`}>
                  <span className="block text-[14px] text-on">{tr("network.proxyAutoFastest")}</span>
                  <span className="block text-[12px] text-mut truncate">
                    {tr("network.proxyAutoFastestSummary", autoFastest.intervalMinutes, autoFastest.thresholdMs)}
                  </span>
                </Button>
                <Toggle on={autoFastest.enabled} disabled={disabled}
                  label={tr("network.proxyAutoFastest")}
                  onChange={enabled => {
                    const next = { ...autoFastest, enabled };
                    setAutoFastest(next);
                    storeAutoFastest(next);
                  }} />
              </div>
            </div>
            <div className="rounded-2xl bg-s3/50 px-3.5 py-3">
              <div className="flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  <span className="block text-[14px] text-on">{tr("network.proxyFailPrompt")}</span>
                  <span className="block text-[12px] text-mut truncate">{tr("network.proxyFailPromptHint")}</span>
                </div>
                <Toggle on={failPromptEnabled} disabled={disabled}
                  label={tr("network.proxyFailPrompt")}
                  onChange={enabled => { setFailPromptEnabled(enabled); storeFailPromptEnabled(enabled); }} />
              </div>
            </div>
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-[14px] text-on">{tr("network.proxyProfiles")}</span>
                <Button disabled={disabled} onClick={() => { void testAllProfiles(); }}
                  className={`${isMobile ? "min-h-12" : "min-h-10"} px-3 text-primary`}>
                  {busy === "testAll" && testAllProgress
                    ? tr("network.proxyProfileTestingProgress", testAllProgress.done, testAllProgress.total)
                    : tr("network.proxyProfileTestAll")}
                </Button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {profiles.map(profile => {
                  const profileProbe = profileProbes[profile.id];
                  const isActive = profile.id === activeId;
                  return (
                    <div key={profile.id}
                      className={`px-3 py-2.5 rounded-2xl min-w-0 ${profile.id === editingId ? "bg-s3/70" : "bg-s3/30"}`}>
                      <Button disabled={disabled} onClick={() => selectProfile(profile)}
                        aria-pressed={profile.id === editingId}
                        className={`w-full min-w-0 text-left ${isMobile ? "min-h-12" : "min-h-10"}`}>
                        <span className="flex items-center gap-1.5 min-w-0">
                          <span aria-hidden="true"
                            className={`w-2.5 h-2.5 rounded-full shrink-0 ${profileProbe ? (profileProbe.ok ? "bg-mint" : "bg-danger") : "bg-dim"}`} />
                          <span className="block text-[14px] text-on truncate">
                            {profile.name || tr("network.proxyProfileUnnamed")}
                          </span>
                        </span>
                        <span className="block text-[12px] text-mut truncate mt-0.5">{maskedAddress(profile.url)}</span>
                        <span className={`block text-[12px] tabular-nums mt-0.5 ${profileProbe ? (profileProbe.ok ? "text-mint" : "text-danger") : "text-dim"}`}>
                          {testingId === profile.id
                            ? tr("network.testing")
                            : profileProbe
                              ? profileProbe.ok
                                ? `${profileProbe.ms}ms · ${tr("network.proxyConnected")}`
                                : tr("network.proxyDisconnected")
                              : tr("network.proxyUntested")}
                        </span>
                      </Button>
                      <div className="flex items-center gap-1.5 mt-1.5">
                        <Button variant="secondary" disabled={disabled || !!testingId}
                          onClick={() => { void testOneProfile(profile); }}
                          className={`${isMobile ? "min-h-12" : "min-h-10"} px-3 flex-1 min-w-0`}>
                          {tr("network.proxyProfileTestOne")}
                        </Button>
                        {isActive
                          ? <span className="text-[13px] text-mint px-1 flex-1 text-center">{tr("network.proxyProfileInUse")}</span>
                          : <Button variant="primary" disabled={disabled} onClick={() => { void switchProfile(profile); }}
                              className={`${isMobile ? "min-h-12" : "min-h-10"} px-3 flex-1 min-w-0`}>
                              {tr("network.proxyProfileSwitch")}
                            </Button>}
                      </div>
                    </div>
                  );
                })}
              </div>
              <Button disabled={disabled} onClick={addProfile}
                className={`w-full ${isMobile ? "min-h-12" : "min-h-10"} px-3 mt-2 text-primary`}>
                {`+ ${tr("network.proxyProfileAdd")}`}
              </Button>
            </div>
            <div>
              <label htmlFor="proxy-profile-name" className="block text-[14px] text-on mb-2">{tr("network.proxyProfileName")}</label>
              <Input key={`${editingId}-proxy-profile-name`} id="proxy-profile-name" aria-label={tr("network.proxyProfileName")} type="text" value={profileName}
                disabled={disabled} autoComplete="off" spellCheck={false}
                className={`w-full min-w-0 ${isMobile ? "min-h-12 text-[16px]" : "text-[14px]"}`}
                onChange={event => { setProfileName(event.target.value); change(); }} />
            </div>
            <div>
              <span className="block text-[14px] text-on mb-2">{tr("network.proxyProtocol")}</span>
              <SegmentedControl aria-label={tr("network.proxyProtocol")} activeIndex={PROTOCOLS.indexOf(protocol)}>
                {PROTOCOLS.map(value => <Button key={value} disabled={disabled} aria-pressed={protocol === value}
                  className={isMobile ? "min-h-12" : ""} onClick={() => { setProtocol(value); change(); }}>{PROTOCOL_LABELS[value]}</Button>)}
              </SegmentedControl>
            </div>
            <div className="flex gap-3">
              <div className="flex-1 min-w-0">
                <label htmlFor="proxy-host" className="block text-[14px] text-on mb-2">{tr("network.proxyHost")}</label>
                <Input key={`${editingId}-proxy-host`} id="proxy-host" aria-label={tr("network.proxyHost")} type="text" value={host}
                  disabled={disabled} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  placeholder="192.168.1.1" aria-invalid={!!error} aria-describedby={hintId}
                  className={`w-full min-w-0 ${isMobile ? "min-h-12 text-[16px]" : "text-[14px]"}`}
                  onChange={event => { setHost(event.target.value); change(); }}
                  onPaste={event => {
                    const pasted = event.clipboardData.getData("text").trim();
                    if (!pasted.includes("://") && !pasted.includes("@")) return;
                    const el = event.currentTarget;
                    const fullReplace = el.value.length === 0 || (el.selectionStart === 0 && el.selectionEnd === el.value.length);
                    if (!fullReplace) return;
                    const parsed = parseProxyDraft(pasted);
                    if (!parsed.host) return;
                    event.preventDefault();
                    setProtocol(parsed.protocol);
                    setHost(parsed.host);
                    setPort(parsed.port);
                    if (parsed.hasAuth && !username && !password) {
                      setUsername(parsed.username);
                      setPassword(parsed.password);
                    }
                    change();
                  }} />
              </div>
              <div className="w-28 shrink-0">
                <label htmlFor="proxy-port" className="block text-[14px] text-on mb-2">{tr("network.proxyPort")}</label>
                <Input key={`${editingId}-proxy-port`} id="proxy-port" aria-label={tr("network.proxyPort")} type="text" inputMode="numeric" value={port}
                  disabled={disabled} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  placeholder="7890" aria-invalid={!!error} aria-describedby={hintId}
                  className={`w-full min-w-0 ${isMobile ? "min-h-12 text-[16px]" : "text-[14px]"}`}
                  onChange={event => { setPort(event.target.value.replace(/[^0-9]/g, "").slice(0, 5)); change(); }} />
              </div>
            </div>
            <div className={isMobile ? "space-y-3" : "grid grid-cols-2 gap-3"}>
              <div>
                <label htmlFor="proxy-username" className="block text-[14px] text-on mb-2">{tr("network.proxyUsername")}</label>
                <Input key={`${editingId}-proxy-username`} id="proxy-username" aria-label={tr("network.proxyUsername")} type="text" value={username}
                  disabled={disabled} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  placeholder={tr("account.optional")} aria-describedby={hintId}
                  className={`w-full min-w-0 ${isMobile ? "min-h-12 text-[16px]" : "text-[14px]"}`}
                  onChange={event => { setUsername(event.target.value); change(); }} />
              </div>
              <div>
                <label htmlFor="proxy-password" className="block text-[14px] text-on mb-2">{tr("network.proxyPassword")}</label>
                <div className="relative">
                  <Input key={`${editingId}-proxy-password`} id="proxy-password" aria-label={tr("network.proxyPassword")} type={passwordVisible ? "text" : "password"} value={password}
                    disabled={disabled} autoComplete="off" autoCapitalize="none" spellCheck={false}
                    placeholder={tr("account.optional")} aria-describedby={hintId}
                    className={`w-full min-w-0 ${isMobile ? "min-h-12 text-[16px]" : "text-[14px]"}`} style={{ paddingRight: isMobile ? 52 : 42 }}
                    onChange={event => { setPassword(event.target.value); change(); }} />
                  <Button
                    type="button"
                    disabled={disabled}
                    className={eyeBtnClass}
                    onClick={() => setPasswordVisible(value => !value)} aria-label={passwordVisible ? tr("account.hidePassword") : tr("account.showPassword")} aria-pressed={passwordVisible}>
                    {passwordVisible ? <IEyeOff size={isMobile ? 20 : 16} /> : <IEye size={isMobile ? 20 : 16} />}
                  </Button>
                </div>
              </div>
            </div>
            <p id="proxy-address-hint" className="text-[12px] text-mut leading-relaxed">
              {isMobile ? tr("network.supportsHttpHttpsAndSocksOn") : tr("settings.proxyDesktopHint")}
            </p>
            {profiles.length > 1 && (
              <Button variant="danger" disabled={disabled} onClick={() => { void deleteProfile(); }}
                className={`${isMobile ? "min-h-12" : "min-h-10"} px-3`}>
                {tr("network.proxyProfileDelete")}
              </Button>
            )}
          </div>
        );
      })()}
      {mode !== "custom" && <p className="text-[13px] text-mut leading-relaxed">{mode === "system" ? (isMobile ? tr("network.usesSystemProxy") : tr("network.usesSystemProxyAndEnvironmentVariables")) : (isMobile ? tr("network.connectsDirectlyIgnoringSystemProxy") : tr("network.connectsDirectlyIgnoringSystemProxyAnd"))}</p>}
      {error && <p id="proxy-form-error" role="alert" className="text-[13px] text-danger break-words">{error}</p>}
      <div role="status" aria-live="polite" className={`text-[13px] break-words ${probe && !probe.ok ? "text-danger" : "text-mut"}`}>
        {busy === "test" ? tr("network.testingCurrentDraft") : probe ? probe.ok ? tr("network.availableMs", probe.ms) : tr("network.connectionFailed", probe.error ? classifyApiError(probe.error).message : (probe.status ? `HTTP ${probe.status}` : tr("network.pleaseCheckTheAddressAndNetwork"))) : tr("network.testingOnlyProbesTheCurrentDraft")}
      </div>
      <div className="flex gap-3">
        <Button variant="secondary" disabled={disabled} onClick={() => { void run("test"); }} className={`${isMobile ? "min-h-12" : "min-h-10"} flex-1 px-3`}>{busy === "test" ? tr("network.testing") : tr("network.testConnection")}</Button>
        <Button variant="primary" type="submit" disabled={disabled} className={`${isMobile ? "min-h-12" : "min-h-10"} flex-1 px-3`}>{busy === "save" ? tr("common.saving") : tr("network.saveProxy")}</Button>
      </div>
    </form>
  </div>;

  const wifiSheetBody = (
    <div data-sheet-body="" className="flex flex-col min-h-0 max-h-full"
      style={isMobile ? undefined : { maxHeight: "min(78dvh, 640px)" }}>
      <DialogHeader
        title={tr("network.proxyWifiAutoSwitch")}
        onClose={() => setWifiSheetOpen(false)}
        closeLabel={tr("network.closeProxySettings")}
      />
      <div className={`flex-1 min-h-0 scroll-y overflow-y-auto ${isMobile ? "px-4" : "px-5"} pt-3 pb-5 space-y-4`}>
        <div>
          <label htmlFor="proxy-wifi-ssid" className="block text-[13px] text-mut mb-2">{tr("network.proxyWifiOnLabel")}</label>
          <div className="flex gap-2">
            <Input id="proxy-wifi-ssid" aria-label={tr("network.proxyWifiSsid")} type="text" value={wifiDraft.ssid}
              disabled={disabled} autoComplete="off" spellCheck={false}
              placeholder={tr("network.proxyWifiSsid")}
              className={`flex-1 min-w-0 ${isMobile ? "min-h-12 text-[16px]" : "text-[14px]"}`}
              onChange={event => setWifiDraft(previous => ({ ...previous, ssid: event.target.value }))} />
            <Button disabled={disabled || wifiBusy} onClick={() => { void useCurrentWifi(); }}
              className={`${isMobile ? "min-h-12" : "min-h-10"} px-3 text-primary shrink-0`}>
              {tr("network.proxyWifiUseCurrent")}
            </Button>
          </div>
          <select aria-label={tr("network.proxyWifiTargetProfile")}
            value={wifiDraft.onProfileId}
            disabled={disabled}
            className={`ios-input w-full mt-2 ${isMobile ? "min-h-12 text-[16px]" : "text-[14px]"}`}
            onChange={event => setWifiDraft(previous => ({ ...previous, onProfileId: event.target.value }))}>
            {profiles.map(profile => (
              <option key={profile.id} value={profile.id}>{profile.name || tr("network.proxyProfileUnnamed")}</option>
            ))}
          </select>
        </div>
        <div>
          <span className="block text-[13px] text-mut mb-2">{tr("network.proxyWifiOffLabel")}</span>
          <select aria-label={tr("network.proxyWifiTargetProfile")}
            value={wifiDraft.offProfileId}
            disabled={disabled}
            className={`ios-input w-full ${isMobile ? "min-h-12 text-[16px]" : "text-[14px]"}`}
            onChange={event => setWifiDraft(previous => ({ ...previous, offProfileId: event.target.value }))}>
            <option value="">{tr("network.proxyWifiAskEachTime")}</option>
            {profiles.map(profile => (
              <option key={profile.id} value={profile.id}>{profile.name || tr("network.proxyProfileUnnamed")}</option>
            ))}
            <option value={WIFI_OFF_DIRECT_ID}>{tr("common.direct")}</option>
          </select>
          <p className="text-[12px] text-mut mt-2">{tr("network.proxyWifiOffHint")}</p>
        </div>
        <p role="status" className="text-[12px] text-mut">
          {currentWifi === null
            ? tr("network.loading")
            : currentWifi.outcome === "ok"
              ? tr("network.proxyWifiCurrent", currentWifi.ssid || "",
                  profiles.find(profile => profile.id === activeId)?.name || tr("network.proxyProfileUnnamed"))
              : currentWifi.outcome === "not_connected"
                ? tr("network.proxyWifiNotConnected")
                : currentWifi.outcome === "permission_denied"
                  ? tr("network.proxyWifiPermissionDenied")
                  : tr("network.proxyWifiUnavailable")}
        </p>
        <Button variant="primary" disabled={disabled} onClick={saveWifiRule}
          className={`w-full ${isMobile ? "min-h-12" : "min-h-10"} px-3`}>
          {tr("common.save")}
        </Button>
      </div>
    </div>
  );

  const fastestSheetBody = (
    <div data-sheet-body="" className="flex flex-col min-h-0 max-h-full"
      style={isMobile ? undefined : { maxHeight: "min(78dvh, 640px)" }}>
      <DialogHeader
        title={tr("network.proxyAutoFastest")}
        onClose={() => setFastestSheetOpen(false)}
        closeLabel={tr("network.closeProxySettings")}
      />
      <div className={`flex-1 min-h-0 scroll-y overflow-y-auto ${isMobile ? "px-4" : "px-5"} pt-3 pb-5 space-y-4`}>
        <p className="text-[13px] text-mut leading-relaxed">{tr("network.proxyAutoFastestHint")}</p>
        <div>
          <label htmlFor="proxy-fastest-interval" className="block text-[13px] text-mut mb-2">{tr("network.proxyAutoFastestInterval")}</label>
          <div className="flex items-center gap-2">
            <Input id="proxy-fastest-interval" aria-label={tr("network.proxyAutoFastestInterval")} type="text" inputMode="numeric"
              value={fastestDraft.intervalMinutes} disabled={disabled}
              autoComplete="off" spellCheck={false}
              className={`w-32 min-w-0 ${isMobile ? "min-h-12 text-[16px]" : "text-[14px]"}`}
              onChange={event => setFastestDraft(previous => ({
                ...previous,
                intervalMinutes: event.target.value.replace(/[^0-9]/g, "").slice(0, 3),
              }))} />
            <span className="text-[14px] text-mut">{tr("network.proxyAutoFastestIntervalUnit")}</span>
          </div>
        </div>
        <div>
          <label htmlFor="proxy-fastest-threshold" className="block text-[13px] text-mut mb-2">{tr("network.proxyAutoFastestThreshold")}</label>
          <div className="flex items-center gap-2">
            <Input id="proxy-fastest-threshold" aria-label={tr("network.proxyAutoFastestThreshold")} type="text" inputMode="numeric"
              value={fastestDraft.thresholdMs} disabled={disabled}
              autoComplete="off" spellCheck={false}
              className={`w-32 min-w-0 ${isMobile ? "min-h-12 text-[16px]" : "text-[14px]"}`}
              onChange={event => setFastestDraft(previous => ({
                ...previous,
                thresholdMs: event.target.value.replace(/[^0-9]/g, "").slice(0, 4),
              }))} />
            <span className="text-[14px] text-mut">{tr("network.proxyAutoFastestThresholdUnit")}</span>
          </div>
        </div>
        <Button variant="primary" disabled={disabled} onClick={saveAutoFastest}
          className={`w-full ${isMobile ? "min-h-12" : "min-h-10"} px-3`}>
          {tr("common.save")}
        </Button>
      </div>
    </div>
  );

  return <>
    {isMobile
      ? <Sheet open={open} onClose={close} label={tr("network.proxyAccess")} avoidNativeKeyboard dismissible={!busy}>{body}</Sheet>
      : <Modal open={open} onClose={close} label={tr("network.proxyAccess")} width={480} dismissible={!busy}>{body}</Modal>}
    {wifiSheetOpen && (isMobile
      ? <Sheet open={wifiSheetOpen} onClose={() => setWifiSheetOpen(false)} label={tr("network.proxyWifiAutoSwitch")} avoidNativeKeyboard>{wifiSheetBody}</Sheet>
      : <Modal open={wifiSheetOpen} onClose={() => setWifiSheetOpen(false)} label={tr("network.proxyWifiAutoSwitch")} width={440}>{wifiSheetBody}</Modal>)}
    {fastestSheetOpen && (isMobile
      ? <Sheet open={fastestSheetOpen} onClose={() => setFastestSheetOpen(false)} label={tr("network.proxyAutoFastest")} avoidNativeKeyboard>{fastestSheetBody}</Sheet>
      : <Modal open={fastestSheetOpen} onClose={() => setFastestSheetOpen(false)} label={tr("network.proxyAutoFastest")} width={440}>{fastestSheetBody}</Modal>)}
  </>;
}

/** Uses the same shared controls as the line picker and keeps proxy credentials out of summaries/logs. */
export default function ProxySettings() {
  const [open, setOpen] = useState(false);
  const [overlayRendered, setOverlayRendered] = useState(false);
  const [state, setState] = useState<ProxyState | null>(null);
  const [loadError, setLoadError] = useState("");
  const request = useRef(0);

  useEffect(() => {
    if (open) { setOverlayRendered(true); return; }
    if (!overlayRendered) return;
    const reduced = typeof window !== "undefined"
      && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(() => setOverlayRendered(false), reduced ? 0 : 220);
    return () => window.clearTimeout(timer);
  }, [open, overlayRendered]);

  const readSummary = async () => {
    const generation = ++request.current;
    try {
      const next = await api.proxyState();
      if (generation !== request.current) return;
      setState(next);
      setLoadError("");
    } catch (failure) {
      if (generation === request.current) setLoadError(message(failure, tr("network.failedToReadProxySettingsPlease")));
    }
  };

  useEffect(() => {
    void readSummary();
    const onProxyChanged = () => { void readSummary(); };
    window.addEventListener("hg:proxy-changed", onProxyChanged);
    return () => {
      request.current++;
      window.removeEventListener("hg:proxy-changed", onProxyChanged);
    };
  }, []);

  return <>
    <Button onClick={() => setOpen(true)} className="ios-settings-row text-left pressable">
      <span className="ios-setting-icon" aria-hidden="true"><ILink size={16} /></span>
      <div className="flex-1 min-w-0"><div className="text-[14px] text-on">{tr("network.proxyAccess")}</div><div className="text-[12px] text-mut truncate">{summary(state, !!loadError)}</div></div>
      <IChevR size={15} className="text-mut" />
    </Button>
    {(open || overlayRendered) && (
      <ProxySettingsOverlay open={open} onClose={() => setOpen(false)} onSaved={(next) => { setState(next); setLoadError(""); }} />
    )}
  </>;
}
