import { useEffect, useState } from "react";
import { api, isMobile } from "../../shared/api/api";
import { showToast } from "../../shared/model/store";
import { Button } from "../../shared/ui/ios/controls";
import { DialogHeader, Modal, Sheet } from "../../shared/ui/ui";
import { tr } from "../../shared/i18n";
import { parseProxyDraft } from "./proxyUrl";
import {
  loadProfileProbes,
  loadProfiles,
  loadWifiRule,
  storeProfiles,
  storeWifiRule,
  WIFI_OFF_DIRECT_ID,
  type ProxyProfile,
  type ProxyProfileProbe,
} from "./proxyProfiles";
import {
  useProxyWifiAutoSwitch,
  WIFI_LEFT_EVENT,
  type ProxyWifiLeftDetail,
} from "./proxyWifiAuto";
import SourceCheckbox from "./SourceCheckbox";
import { claimProxyPrompt, releaseProxyPrompt } from "./proxyPromptGate";

const LEAVE_PROMPT_OWNER = "proxy-wifi-leave";

/**
 * App 层全局弹窗：离开指定 WiFi 且规则未记住选择时弹出，手动选代理。
 * 勾选「记住我的选择」后写入规则 off 目标，之后离开自动切换不再弹窗；
 * 不勾选只本次生效。关闭弹窗等同保持当前（不记住）。
 * 测速状态复用共享 probes；地址脱敏，日志不含 SSID/账密。
 */

function dotClass(probe: ProxyProfileProbe | undefined): string {
  if (!probe) return "bg-dim";
  return probe.ok ? "bg-mint" : "bg-danger";
}

export function ProxyWifiLeavePrompt() {
  useProxyWifiAutoSwitch();
  const [detail, setDetail] = useState<ProxyWifiLeftDetail | null>(null);
  const [profiles, setProfiles] = useState<ProxyProfile[]>([]);
  const [probes, setProbes] = useState<Record<string, ProxyProfileProbe>>({});
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onLeft = (event: Event) => {
      const next = (event as CustomEvent<ProxyWifiLeftDetail>).detail;
      if (!next) return;
      claimProxyPrompt(LEAVE_PROMPT_OWNER, true); // 离开弹窗优先，抢占不通弹窗。
      setProfiles(loadProfiles());
      setProbes(loadProfileProbes());
      setRemember(false);
      setDetail(next);
    };
    window.addEventListener(WIFI_LEFT_EVENT, onLeft);
    return () => window.removeEventListener(WIFI_LEFT_EVENT, onLeft);
  }, []);

  if (!detail) return null;

  const onProfile = profiles.find(profile => profile.id === detail.onProfileId);
  const candidates = profiles.filter(profile => profile.id !== detail.onProfileId);

  const rememberChoice = (offProfileId: string) => {
    if (!remember) return;
    storeWifiRule({ ...loadWifiRule(), offProfileId, offRemembered: true });
  };

  const choose = async (profile: ProxyProfile | null) => {
    if (busy) return;
    setBusy(true);
    try {
      if (profile === null) {
        await api.proxySet("off", "");
        rememberChoice(WIFI_OFF_DIRECT_ID);
        showToast(tr("network.proxyProfileSwitched", tr("common.direct")), "ok");
      } else {
        if (!profile.url) return;
        await api.proxySet("custom", profile.url);
        storeProfiles(profiles, profile.id);
        rememberChoice(profile.id);
        showToast(
          tr("network.proxyProfileSwitched", profile.name || tr("network.proxyProfileUnnamed")),
          "ok",
        );
      }
      releaseProxyPrompt(LEAVE_PROMPT_OWNER);
      setDetail(null);
      window.dispatchEvent(new Event("hg:proxy-changed"));
    } catch {
      showToast(tr("network.switchFailed"), "info");
    } finally {
      setBusy(false);
    }
  };

  const keepCurrent = () => {
    if (busy) return;
    rememberChoice(detail.onProfileId);
    releaseProxyPrompt(LEAVE_PROMPT_OWNER);
    setDetail(null);
  };

  const title = tr("network.proxyWifiLeftTitle", detail.ssid);
  const body = (
    <div data-sheet-body="" className="flex flex-col min-h-0 max-h-full"
      style={isMobile ? undefined : { maxHeight: "min(78dvh, 640px)" }}>
      <DialogHeader title={title} onClose={keepCurrent} closeLabel={tr("network.closeProxySettings")} />
      <div className={`flex-1 min-h-0 scroll-y overflow-y-auto ${isMobile ? "px-4" : "px-5"} pt-3 pb-5 space-y-2`}>
        <p className="text-[13px] text-mut pb-1">
          {tr("network.proxyWifiLeftHint",
            onProfile?.name || tr("network.proxyProfileUnnamed"))}
        </p>
        {candidates.map(profile => {
          const probe = probes[profile.id];
          return (
            <Button key={profile.id} disabled={busy || !profile.url}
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
                  {probe
                    ? probe.ok
                      ? `${probe.ms}ms · ${tr("network.proxyConnected")}`
                      : tr("network.proxyDisconnected")
                    : tr("network.proxyUntested")}
                </span>
              </span>
            </Button>
          );
        })}
        <Button disabled={busy} onClick={() => { void choose(null); }}
          className={`w-full text-left px-3.5 py-3 rounded-2xl hover:bg-[var(--p-hover)] ${isMobile ? "min-h-12" : ""}`}>
          <span className="flex items-center gap-2.5 min-w-0">
            <span aria-hidden="true" className="w-2.5 h-2.5 rounded-full shrink-0 bg-dim" />
            <span className="flex-1 min-w-0">
              <span className="block text-[14px] text-on truncate">{tr("common.direct")}</span>
              <span className="block text-[12px] text-mut truncate">{tr("network.proxyDirectHint")}</span>
            </span>
          </span>
        </Button>
        <label className={`flex items-center gap-2.5 px-1 pt-2 cursor-pointer ${isMobile ? "min-h-12" : "min-h-10"}`}>
          <SourceCheckbox checked={remember} disabled={busy}
            onChange={event => setRemember(event.target.checked)} />
          <span className="text-[14px] text-on">{tr("network.proxyWifiRememberChoice")}</span>
        </label>
        <Button variant="secondary" disabled={busy} onClick={keepCurrent}
          className={`w-full ${isMobile ? "min-h-12" : "min-h-10"} px-3`}>
          {tr("network.proxyWifiKeepCurrent")}
        </Button>
      </div>
    </div>
  );

  return isMobile
    ? <Sheet open onClose={keepCurrent} label={title}>{body}</Sheet>
    : <Modal open onClose={keepCurrent} label={title} width={440}>{body}</Modal>;
}
