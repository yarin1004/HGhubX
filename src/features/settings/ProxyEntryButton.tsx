import { useEffect, useState } from "react";
import { api, type ProxyState } from "../../shared/api/api";
import { openProxySettings } from "../../shared/model/quickOverlays";
import { ILink } from "../../shared/ui/icons";
import { Button } from "../../shared/ui/ios/controls";
import { tr } from "../../shared/i18n";

/** 当前生效配置名（自定义模式），只读本地配置列表，不含凭据。 */
function activeProfileName(): string {
  try {
    const activeId = localStorage.getItem("hghubx_proxy_profile_active") || "";
    const raw = localStorage.getItem("hghubx_proxy_profiles");
    if (!raw) return "";
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return "";
    const found = parsed.find(
      (item): item is { id: string; name: string } =>
        !!item && typeof item === "object"
        && (item as { id?: unknown }).id === activeId
        && typeof (item as { name?: unknown }).name === "string",
    );
    return found?.name || "";
  } catch {
    return "";
  }
}

function statusLabel(state: ProxyState | null): string {
  if (!state) return tr("network.proxyAccess");
  if (state.mode === "custom") return activeProfileName() || tr("network.customProxy");
  if (state.mode === "off") return tr("common.direct");
  return tr("network.system");
}

/**
 * 「我的」页代理入口：样式与扫一扫图标按钮一致，右上角状态点表示当前模式
 * （自定义=绿、跟随系统=主题色、直连=灰），点击打开代理 quick overlay
 * （多配置切换 + 一键测速）。
 */
export function ProxyEntryButton({ className = "" }: { className?: string }) {
  const [state, setState] = useState<ProxyState | null>(null);

  useEffect(() => {
    let alive = true;
    const read = () => {
      api.proxyState()
        .then(next => { if (alive) setState(next); })
        .catch(() => { if (alive) setState(null); });
    };
    read();
    window.addEventListener("hg:proxy-changed", read);
    return () => {
      alive = false;
      window.removeEventListener("hg:proxy-changed", read);
    };
  }, []);

  const ariaLabel = `${tr("network.proxyAccess")} · ${statusLabel(state)}`;
  const dotClass = state?.mode === "custom"
    ? "bg-mint"
    : state?.mode === "system"
      ? "bg-primary"
      : "bg-dim";

  return (
    <Button
      type="button"
      aria-label={ariaLabel}
      title={ariaLabel}
      onClick={openProxySettings}
      className={`ios-icon-button ${className}`.trim()}
    >
      <span className="relative inline-flex">
        <ILink size={17} strokeWidth={1.7} />
        <span aria-hidden="true" className={`absolute -top-0.5 -right-1 w-2 h-2 rounded-full ${dotClass}`} />
      </span>
    </Button>
  );
}
