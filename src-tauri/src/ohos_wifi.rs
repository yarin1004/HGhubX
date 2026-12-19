//! HarmonyOS 当前 WiFi SSID 桥接：经 `@ohos-rs/ability` 的 `WifiBridgePlugin`
//! （`hghubx.wifi`）调用 `@kit.ConnectivityKit` 的 `wifiManager.getLinkedInfo()`。
//! SSID 仅回传前端做规则匹配，不写入日志。

use napi_derive_ohos::napi;
use openharmony_ability::{
    impl_bridge_napi_type, AsyncBridge, BridgeCallOptions, BridgeContextRequirement, BridgePlugin,
    OpenHarmonyApp,
};

const MAX_SSID_CHARS: usize = 64;

pub struct WifiBridgePlugin;

impl BridgePlugin for WifiBridgePlugin {
    type Mode = AsyncBridge;

    const ID: &'static str = "hghubx.wifi";
    const REQUIRED_CONTEXTS: &'static [BridgeContextRequirement] =
        &[BridgeContextRequirement::Ability];
}

#[napi(object)]
#[derive(Clone, Debug)]
pub struct WifiSsidRequest {
    pub request_permission: bool,
}

impl_bridge_napi_type!(WifiSsidRequest, "hghubx.wifi.SsidRequest");

#[napi(object)]
#[derive(Clone, Debug)]
pub struct WifiSsidResponse {
    pub outcome: String,
    pub ssid: String,
}

impl_bridge_napi_type!(WifiSsidResponse, "hghubx.wifi.SsidResponse");

/// 在 OpenHarmony Ability `module.init()` 返回前登记插件声明，供 ArkTS `BridgeHost` 激活对应的 `LazyPlugin`。
pub fn register(ohos_app: &OpenHarmonyApp) {
    if matches!(ohos_app.registered_plugin::<WifiBridgePlugin>(), Ok(None)) {
        if let Err(e) = ohos_app.register_plugin(WifiBridgePlugin) {
            eprintln!("[ohos] failed to register hghubx.wifi: {e}");
        }
    }
}

pub async fn current_ssid(request_permission: bool) -> crate::WifiSsidResult {
    let unavailable = || crate::WifiSsidResult {
        outcome: "unavailable".to_string(),
        ssid: None,
    };
    let Some(ohos_app) = tauri::ohos::APP.lock().ok().and_then(|guard| guard.clone()) else {
        return unavailable();
    };
    let Ok(bridge) = ohos_app.bridge() else {
        return unavailable();
    };
    // 申请权限需要等用户操作，给更长的超时；普通读取快速返回。
    let options = if request_permission {
        BridgeCallOptions::for_user_interaction()
    } else {
        BridgeCallOptions::default().with_timeout_ms(3_000)
    };
    match bridge
        .call_async::<WifiBridgePlugin, WifiSsidRequest, WifiSsidResponse>(
            "current-ssid",
            WifiSsidRequest { request_permission },
            options,
        )
        .await
    {
        Ok(resp) => match resp.outcome.as_str() {
            "ok" => {
                let ssid: String = resp.ssid.trim().chars().take(MAX_SSID_CHARS).collect();
                if ssid.is_empty() {
                    crate::WifiSsidResult {
                        outcome: "not_connected".to_string(),
                        ssid: None,
                    }
                } else {
                    crate::WifiSsidResult {
                        outcome: "ok".to_string(),
                        ssid: Some(ssid),
                    }
                }
            }
            "not_connected" | "permission_denied" | "unavailable" | "error" => {
                crate::WifiSsidResult {
                    outcome: resp.outcome,
                    ssid: None,
                }
            }
            _ => crate::WifiSsidResult {
                outcome: "error".to_string(),
                ssid: None,
            },
        },
        Err(_) => unavailable(),
    }
}
