import { useCallback, useEffect, useRef, useState } from "react";
import { api, isMobile, type ProxyState } from "../../shared/api/api";
import { showToast } from "../../shared/model/store";
import { ICheck, IChevronDown } from "../../shared/ui/icons";
import { Button } from "../../shared/ui/ios/controls";
import { DialogHeader, Modal, Sheet } from "../../shared/ui/ui";
import { tr } from "../../shared/i18n";
import { parseProxyDraft } from "./proxyUrl";
import {
  loadActiveProfileId,
  loadProfileProbes,
  loadProfiles,
  storeProfileProbe,
  storeProfileProbes,
  storeProfiles,
  storeSourceHealth,
  type ProxyProfile,
  type ProxyProfileProbe,
} from "./proxyProfiles";

/**
 * 分类页顶部代理胶囊：状态点（绿=连通、红=不通、灰=直连/跟随系统/未测）
 * + 当前配置名 + 延迟小字。进入分类页自动测当前代理，切换后立即测新代理；
 * 点胶囊从底部弹出切换列表。测速结果与代理页共享 localStorage。
 * 日志/展示不含账号密码（地址脱敏）。
 */

const RETEST_MIN_INTERVAL_MS = 15_000;

function dotClass(probe: ProxyProfileProbe | undefined, active: boolean): string {
  if (!active || !probe) return "bg-dim";
  return probe.ok ? "bg-mint" : "bg-danger";
}

export function ProxyCategoryPill({ active }: { active: boolean }) {
  const [state, setState] = useState<ProxyState | null>(null);
  const [profiles, setProfiles] = useState<ProxyProfile[]>([]);
  const [activeId, setActiveId] = useState("");
  const [probes, setProbes] = useState<Record<string, ProxyProfileProbe>>(() => loadProfileProbes());
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [testingAll, setTestingAll] = useState(false);
  const testingRef = useRef(false);
  const lastTestAtRef = useRef(0);

  const refresh = useCallback(async (): Promise<ProxyState | null> => {
    try {
      const next = await api.proxyState();
      setState(next);
      setProfiles(loadProfiles());
      setActiveId(loadActiveProfileId());
      setProbes(loadProfileProbes());
      return next;
    } catch {
      return null;
    }
  }, []);

  const testProfile = useCallback(async (profile: ProxyProfile): Promise<void> => {
    if (!profile.url) {
      setProbes(storeProfileProbe(profile.id, { ok: false, ms: 0 }));
      return;
    }
    try {
      const result = await api.proxyTest("custom", profile.url);
      setProbes(storeProfileProbe(profile.id, { ok: result.ok, ms: result.ms }));
      if (result.ok) storeSourceHealth(result.source_ok);
    } catch {
      setProbes(storeProfileProbe(profile.id, { ok: false, ms: 0 }));
    }
  }, []);

  const testCurrent = useCallback(async (force: boolean) => {
    if (testingRef.current) return;
    if (!force && Date.now() - lastTestAtRef.current < RETEST_MIN_INTERVAL_MS) return;
    const next = await refresh();
    if (!next || next.mode !== "custom") return;
    const stored = loadProfiles();
    const current = stored.find(profile => profile.id === loadActiveProfileId())
      || stored.find(profile => profile.url && profile.url === next.url);
    if (!current) return;
    testingRef.current = true;
    lastTestAtRef.current = Date.now();
    try {
      await testProfile(current);
    } finally {
      testingRef.current = false;
    }
  }, [refresh, testProfile]);

  useEffect(() => {
    if (active) void testCurrent(false);
  }, [active, testCurrent]);

  useEffect(() => {
    const onChanged = () => { void testCurrent(true); };
    window.addEventListener("hg:proxy-changed", onChanged);
    return () => window.removeEventListener("hg:proxy-changed", onChanged);
  }, [testCurrent]);

  const switchTo = async (profile: ProxyProfile | null) => {
    if (busy) return;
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
      setOpen(false);
      window.dispatchEvent(new Event("hg:proxy-changed"));
    } catch {
      showToast(tr("network.switchFailed"), "info");
    } finally {
      setBusy(false);
    }
  };

  const testAll = async () => {
    if (testingAll || busy) return;
    setTestingAll(true);
    try {
      const nextProbes: Record<string, ProxyProfileProbe> = { ...loadProfileProbes() };
      for (const profile of profiles) {
        if (!profile.url) {
          nextProbes[profile.id] = { ok: false, ms: 0 };
        } else {
          try {
            const result = await api.proxyTest("custom", profile.url);
            nextProbes[profile.id] = { ok: result.ok, ms: result.ms };
            if (result.ok) storeSourceHealth(result.source_ok);
          } catch {
            nextProbes[profile.id] = { ok: false, ms: 0 };
          }
        }
        setProbes({ ...nextProbes });
      }
      storeProfileProbes(nextProbes);
    } finally {
      setTestingAll(false);
    }
  };

  const isCustom = state?.mode === "custom";
  const currentProfile = isCustom
    ? profiles.find(profile => profile.id === activeId)
      || profiles.find(profile => profile.url && profile.url === state?.url)
    : undefined;
  const currentProbe = currentProfile ? probes[currentProfile.id] : undefined;
  const pillName = !state
    ? tr("network.proxyAccess")
    : state.mode === "off"
      ? tr("common.direct")
      : state.mode === "system"
        ? tr("network.system")
        : currentProfile?.name || tr("network.customProxy");
  // 胶囊本体只保留状态点 + 名称 + 箭头，延迟/连通文案只进无障碍标签，
  // 详细延迟点开二级菜单看，避免标题行一行放不下被挤到第二行。
  const ariaSub = isCustom
    ? currentProbe
      ? currentProbe.ok
        ? tr("network.proxyConnectedMs", currentProbe.ms)
        : tr("network.proxyDisconnected")
      : tr("network.testing")
    : "";
  const ariaLabel = `${tr("network.proxyAccess")} · ${pillName}${ariaSub ? ` · ${ariaSub}` : ""}`;

  const sheetBody = (
    <div data-sheet-body="" className="flex flex-col min-h-0 max-h-full"
      style={isMobile ? undefined : { maxHeight: "min(78dvh, 640px)" }}>
      <DialogHeader
        title={tr("network.proxySwitchTitle")}
        onClose={() => setOpen(false)}
        closeLabel={tr("network.closeProxySettings")}
      />
      <div className={`flex-1 min-h-0 scroll-y overflow-y-auto ${isMobile ? "px-4" : "px-5"} pt-3 pb-5 space-y-2`}>
        <div className="flex justify-end">
          <Button disabled={testingAll || busy} onClick={() => { void testAll(); }}
            className={`${isMobile ? "min-h-12" : "min-h-10"} px-3 text-primary`}>
            {testingAll ? tr("network.testing") : tr("network.proxyProfileTestAll")}
          </Button>
        </div>
        {profiles.map(profile => {
          const probe = probes[profile.id];
          const isCurrent = isCustom && currentProfile?.id === profile.id;
          return (
            <Button key={profile.id} disabled={busy || !profile.url}
              aria-pressed={isCurrent}
              onClick={() => { void switchTo(profile); }}
              className={`w-full text-left px-3.5 py-3 rounded-2xl ${isCurrent ? "bg-s3/70" : "hover:bg-[var(--p-hover)]"} ${isMobile ? "min-h-12" : ""}`}>
              <span className="flex items-center gap-2.5 min-w-0">
                <span aria-hidden="true" className={`w-2.5 h-2.5 rounded-full shrink-0 ${dotClass(probe, true)}`} />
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
                {isCurrent && <ICheck size={16} className="text-mint shrink-0" />}
              </span>
            </Button>
          );
        })}
        <Button disabled={busy} aria-pressed={state?.mode === "off"}
          onClick={() => { void switchTo(null); }}
          className={`w-full text-left px-3.5 py-3 rounded-2xl ${state?.mode === "off" ? "bg-s3/70" : "hover:bg-[var(--p-hover)]"} ${isMobile ? "min-h-12" : ""}`}>
          <span className="flex items-center gap-2.5 min-w-0">
            <span aria-hidden="true" className="w-2.5 h-2.5 rounded-full shrink-0 bg-dim" />
            <span className="flex-1 min-w-0">
              <span className="block text-[14px] text-on truncate">{tr("common.direct")}</span>
              <span className="block text-[12px] text-mut truncate">{tr("network.proxyDirectHint")}</span>
            </span>
            {state?.mode === "off" && <ICheck size={16} className="text-mint shrink-0" />}
          </span>
        </Button>
      </div>
    </div>
  );

  return (
    <>
      <Button
        type="button"
        aria-label={ariaLabel}
        title={ariaLabel}
        onClick={() => { setOpen(true); void refresh(); }}
        className="ios-source-pill ios-category-proxy-pill pressable min-w-0"
      >
        <span aria-hidden="true"
          className={`w-2.5 h-2.5 rounded-full shrink-0 ${dotClass(currentProbe, isCustom)}`} />
        <span className="truncate min-w-0">{pillName}</span>
        <IChevronDown size={13} className="shrink-0 text-mut" />
      </Button>
      {open && (isMobile
        ? <Sheet open={open} onClose={() => setOpen(false)} label={tr("network.proxySwitchTitle")}>{sheetBody}</Sheet>
        : <Modal open={open} onClose={() => setOpen(false)} label={tr("network.proxySwitchTitle")} width={440}>{sheetBody}</Modal>)}
    </>
  );
}
