import { useCallback, useEffect, useRef, useState } from "react";
import { api, isMobile } from "../../shared/api/api";
import { showToast } from "../../shared/model/store";
import { Button } from "../../shared/ui/ios/controls";
import { DialogHeader, Modal, Sheet } from "../../shared/ui/ui";
import { tr } from "../../shared/i18n";
import { parseProxyDraft } from "./proxyUrl";
import {
  loadProfileProbes,
  loadProfiles,
  storeProfileProbe,
  storeProfiles,
  type ProxyProfile,
  type ProxyProfileProbe,
} from "./proxyProfiles";
import {
  HEALTH_CLOSE_EVENT,
  HEALTH_FAIL_EVENT,
  resolveProxyHealth,
  snoozeProxyHealth,
  useProxyHealthMonitor,
  type ProxyHealthFailDetail,
} from "./proxyHealth";
import { WIFI_LEFT_EVENT } from "./proxyWifiAuto";

/**
 * App 层全局弹窗：当前代理连续检测不通时弹出，手动选可用代理。
 * 打开时自动逐个测速其他配置更新状态点；「重新检测」测当前配置，
 * 通了关闭并 toast，仍不通留在弹窗刷新列表；「稍后再说」5 分钟内不再弹。
 * 离开 WiFi 弹窗优先：它出现时本弹窗让位关闭。地址脱敏，日志不含账密。
 */

function dotClass(probe: ProxyProfileProbe | undefined): string {
  if (!probe) return "bg-dim";
  return probe.ok ? "bg-mint" : "bg-danger";
}

export function ProxyHealthPrompt() {
  useProxyHealthMonitor();
  const [detail, setDetail] = useState<ProxyHealthFailDetail | null>(null);
  const [profiles, setProfiles] = useState<ProxyProfile[]>([]);
  const [probes, setProbes] = useState<Record<string, ProxyProfileProbe>>({});
  const [testingId, setTestingId] = useState("");
  const [busy, setBusy] = useState(false);
  const [rechecking, setRechecking] = useState(false);
  const sessionRef = useRef(0);

  const testCandidates = useCallback(async (session: number, failedId: string) => {
    for (const profile of loadProfiles()) {
      if (session !== sessionRef.current) return;
      if (profile.id === failedId) continue;
      if (!profile.url) {
        setProbes(storeProfileProbe(profile.id, { ok: false, ms: 0 }));
        continue;
      }
      setTestingId(profile.id);
      try {
        const result = await api.proxyTest("custom", profile.url);
        if (session !== sessionRef.current) return;
        setProbes(storeProfileProbe(profile.id, { ok: result.ok, ms: result.ms }));
      } catch {
        if (session !== sessionRef.current) return;
        setProbes(storeProfileProbe(profile.id, { ok: false, ms: 0 }));
      }
    }
    if (session === sessionRef.current) setTestingId("");
  }, []);

  const closeLocal = useCallback(() => {
    sessionRef.current += 1;
    setTestingId("");
    setDetail(null);
  }, []);

  useEffect(() => {
    const onFailed = (event: Event) => {
      const next = (event as CustomEvent<ProxyHealthFailDetail>).detail;
      if (!next) return;
      const session = ++sessionRef.current;
      setProfiles(loadProfiles());
      setProbes(loadProfileProbes());
      setDetail(next);
      void testCandidates(session, next.profileId);
    };
    const onEngineClose = () => closeLocal();
    const onWifiLeft = () => {
      // 离开 WiFi 弹窗优先，本弹窗让位并稍后提醒。
      snoozeProxyHealth();
      closeLocal();
    };
    window.addEventListener(HEALTH_FAIL_EVENT, onFailed);
    window.addEventListener(HEALTH_CLOSE_EVENT, onEngineClose);
    window.addEventListener(WIFI_LEFT_EVENT, onWifiLeft);
    return () => {
      window.removeEventListener(HEALTH_FAIL_EVENT, onFailed);
      window.removeEventListener(HEALTH_CLOSE_EVENT, onEngineClose);
      window.removeEventListener(WIFI_LEFT_EVENT, onWifiLeft);
    };
  }, [closeLocal, testCandidates]);

  if (!detail) return null;

  const failedProfile = profiles.find(profile => profile.id === detail.profileId);
  const candidates = profiles.filter(profile => profile.id !== detail.profileId);

  const snooze = () => {
    if (busy || rechecking) return;
    snoozeProxyHealth();
    closeLocal();
  };

  const choose = async (profile: ProxyProfile | null) => {
    if (busy || rechecking) return;
    setBusy(true);
    try {
      if (profile === null) {
        await api.proxySet("off", "");
        showToast(tr("network.proxyProfileSwitched", tr("common.direct")), "ok");
      } else {
        if (!profile.url) return;
        await api.proxySet("custom", profile.url);
        storeProfiles(profiles, profile.id);
        showToast(
          tr("network.proxyProfileSwitched", profile.name || tr("network.proxyProfileUnnamed")),
          "ok",
        );
      }
      resolveProxyHealth();
      closeLocal();
      window.dispatchEvent(new Event("hg:proxy-changed"));
    } catch {
      showToast(tr("network.switchFailed"), "info");
    } finally {
      setBusy(false);
    }
  };

  const recheck = async () => {
    if (busy || rechecking || !failedProfile?.url) return;
    setRechecking(true);
    try {
      let ok = false;
      try {
        const result = await api.proxyTest("custom", failedProfile.url);
        ok = result.ok;
        setProbes(storeProfileProbe(failedProfile.id, { ok: result.ok, ms: result.ms }));
      } catch {
        setProbes(storeProfileProbe(failedProfile.id, { ok: false, ms: 0 }));
      }
      if (ok) {
        resolveProxyHealth();
        closeLocal();
        showToast(tr("network.proxyHealthRecovered"), "ok");
        return;
      }
      const session = ++sessionRef.current;
      void testCandidates(session, detail.profileId);
    } finally {
      setRechecking(false);
    }
  };

  const title = tr("network.proxyHealthFailedTitle");
  const body = (
    <div data-sheet-body="" className="flex flex-col min-h-0 max-h-full"
      style={isMobile ? undefined : { maxHeight: "min(78dvh, 640px)" }}>
      <DialogHeader
        leading={<span aria-hidden="true" className="w-2.5 h-2.5 rounded-full bg-danger shrink-0" />}
        title={title} onClose={snooze} closeLabel={tr("network.closeProxySettings")} />
      <div className={`flex-1 min-h-0 scroll-y overflow-y-auto ${isMobile ? "px-4" : "px-5"} pt-3 pb-5 space-y-2`}>
        <p className="text-[13px] text-mut pb-1">
          {tr("network.proxyHealthFailedHint",
            failedProfile?.name || tr("network.proxyProfileUnnamed"))}
        </p>
        {candidates.map(profile => {
          const probe = probes[profile.id];
          return (
            <Button key={profile.id} disabled={busy || rechecking || !profile.url}
              onClick={() => { void choose(profile); }}
              className={`w-full text-left px-3.5 py-3 rounded-2xl hover:bg-[var(--p-hover)] ${isMobile ? "min-h-12" : ""}`}>
              <span className="flex items-center gap-2.5 min-w-0">
                <span aria-hidden="true" className={`w-2.5 h-2.5 rounded-full shrink-0 ${dotClass(probe)}`} />
                <span className="flex-1 min-w-0">
                  <span className="block text-[14px] text-on truncate">
                    {profile.name || tr("network.proxyProfileUnnamed")}
                  </span>
                  <span className="block text-[12px] text-mut truncate">
                    {profile.url ? parseProxyDraft(profile.url).address : ""}
                  </span>
                </span>
                <span className={`text-[12px] tabular-nums shrink-0 ${probe ? (probe.ok ? "text-mint" : "text-danger") : "text-dim"}`}>
                  {testingId === profile.id
                    ? tr("network.testing")
                    : probe
                      ? probe.ok
                        ? `${probe.ms}ms · ${tr("network.proxyConnected")}`
                        : tr("network.proxyDisconnected")
                      : tr("network.proxyUntested")}
                </span>
              </span>
            </Button>
          );
        })}
        <Button disabled={busy || rechecking} onClick={() => { void choose(null); }}
          className={`w-full text-left px-3.5 py-3 rounded-2xl hover:bg-[var(--p-hover)] ${isMobile ? "min-h-12" : ""}`}>
          <span className="flex items-center gap-2.5 min-w-0">
            <span aria-hidden="true" className="w-2.5 h-2.5 rounded-full shrink-0 bg-dim" />
            <span className="flex-1 min-w-0">
              <span className="block text-[14px] text-on truncate">{tr("common.direct")}</span>
              <span className="block text-[12px] text-mut truncate">{tr("network.proxyDirectHint")}</span>
            </span>
          </span>
        </Button>
        <div className="flex gap-2 pt-2">
          <Button variant="secondary" disabled={busy || rechecking} onClick={snooze}
            className={`flex-1 ${isMobile ? "min-h-12" : "min-h-10"} px-3`}>
            {tr("network.proxyHealthSnooze")}
          </Button>
          <Button variant="primary" disabled={busy || rechecking || !failedProfile?.url}
            onClick={() => { void recheck(); }}
            className={`flex-1 ${isMobile ? "min-h-12" : "min-h-10"} px-3`}>
            {rechecking ? tr("network.testing") : tr("network.proxyHealthRecheck")}
          </Button>
        </div>
      </div>
    </div>
  );

  return isMobile
    ? <Sheet open onClose={snooze} label={title}>{body}</Sheet>
    : <Modal open onClose={snooze} label={title} width={440}>{body}</Modal>;
}
