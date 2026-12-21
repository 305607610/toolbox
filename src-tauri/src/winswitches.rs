//! Windows common system toggles backed by deterministic, reversible registry settings.

use serde::Serialize;
use windows_sys::Win32::UI::Shell::{SHCNE_ASSOCCHANGED, SHCNF_IDLIST, SHChangeNotify};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    HWND_BROADCAST, SMTO_ABORTIFHUNG, SendMessageTimeoutW, WM_SETTINGCHANGE,
};
use winreg::RegKey;
use winreg::enums::{
    HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_WRITE,
};

use crate::winps::{ps_single_quote, run_elevated, run_powershell};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WinSwitchItem {
    pub id: String,
    pub group: String,
    pub label: String,
    pub enabled: bool,
    pub needs_admin: bool,
    pub needs_explorer_restart: bool,
    pub tip: Option<String>,
}

const EXPLORER_ADV_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced";
const DESKTOP_ICONS_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\HideDesktopIcons\NewStartPanel";
const THIS_PC_CLSID: &str = "{20D04FE0-3AEA-1069-A2D8-08002B30309D}";
const CLASSIC_MENU_BASE: &str = r"Software\Classes\CLSID\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}";
const CLASSIC_MENU_INPROC: &str = r"Software\Classes\CLSID\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}\InprocServer32";
const EXPLORER_POLICY_KEY: &str = r"Software\Policies\Microsoft\Windows\Explorer";
const HKLM_EXPLORER_POLICY_KEY: &str = r"SOFTWARE\Policies\Microsoft\Windows\Explorer";
const CONTENT_DELIVERY_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager";
const FILESYSTEM_KEY: &str = r"SYSTEM\CurrentControlSet\Control\FileSystem";
const POWER_KEY: &str = r"SYSTEM\CurrentControlSet\Control\Power";

const SUGGESTION_VALUES: [&str; 5] = [
    "SubscribedContent-338388Enabled",
    "SubscribedContent-338389Enabled",
    "SubscribedContent-353698Enabled",
    "SystemPaneSuggestionsEnabled",
    "SilentInstalledAppsEnabled",
];

fn read_dword(root: &RegKey, subkey: &str, name: &str) -> Option<u32> {
    root.open_subkey_with_flags(subkey, KEY_READ)
        .ok()
        .and_then(|key| key.get_value::<u32, _>(name).ok())
}

fn subkey_exists(root: &RegKey, subkey: &str) -> bool {
    root.open_subkey_with_flags(subkey, KEY_READ).is_ok()
}

fn write_dword(root: &RegKey, subkey: &str, name: &str, value: u32) -> Result<(), String> {
    let (key, _) = root
        .create_subkey_with_flags(subkey, KEY_WRITE)
        .map_err(|error| format!("无法打开注册表键：{error}"))?;
    key.set_value(name, &value)
        .map_err(|error| format!("无法写入注册表：{error}"))
}

fn notify_shell_changed() {
    unsafe {
        SHChangeNotify(
            SHCNE_ASSOCCHANGED as i32,
            SHCNF_IDLIST,
            std::ptr::null(),
            std::ptr::null(),
        );
        let policy: Vec<u16> = "Policy\0".encode_utf16().collect();
        let shell_state: Vec<u16> = "ShellState\0".encode_utf16().collect();
        let mut result: usize = 0;
        let _ = SendMessageTimeoutW(
            HWND_BROADCAST,
            WM_SETTINGCHANGE,
            0,
            policy.as_ptr() as isize,
            SMTO_ABORTIFHUNG,
            300,
            &mut result,
        );
        let _ = SendMessageTimeoutW(
            HWND_BROADCAST,
            WM_SETTINGCHANGE,
            0,
            shell_state.as_ptr() as isize,
            SMTO_ABORTIFHUNG,
            300,
            &mut result,
        );
    }
}

fn set_classic_context_menu(root: &RegKey, enabled: bool) -> Result<(), String> {
    if enabled {
        let (key, _) = root
            .create_subkey_with_flags(CLASSIC_MENU_INPROC, KEY_WRITE)
            .map_err(|error| format!("无法启用经典右键菜单：{error}"))?;
        key.set_value("", &"")
            .map_err(|error| format!("无法写入经典右键菜单设置：{error}"))?;
    } else if subkey_exists(root, CLASSIC_MENU_BASE) {
        root.delete_subkey_all(CLASSIC_MENU_BASE)
            .map_err(|error| format!("无法恢复默认右键菜单：{error}"))?;
    }
    Ok(())
}

fn read_suggestions_disabled(hkcu: &RegKey) -> bool {
    let start_iris = read_dword(hkcu, EXPLORER_ADV_KEY, "Start_IrisRecommendations") == Some(0);
    let content_disabled = SUGGESTION_VALUES
        .iter()
        .all(|name| read_dword(hkcu, CONTENT_DELIVERY_KEY, name) == Some(0));
    start_iris && content_disabled
}

fn set_suggestions_disabled(hkcu: &RegKey, disabled: bool) -> Result<(), String> {
    let flag = if disabled { 0 } else { 1 };
    for name in SUGGESTION_VALUES {
        write_dword(hkcu, CONTENT_DELIVERY_KEY, name, flag)?;
    }
    write_dword(hkcu, EXPLORER_ADV_KEY, "Start_IrisRecommendations", flag)?;
    Ok(())
}

fn build_bing_search_body(disabled: bool) -> String {
    let policy_path = ps_single_quote(&format!(r"HKLM:\{HKLM_EXPLORER_POLICY_KEY}"));
    if disabled {
        format!(
            "    $policyPath = '{policy_path}'\n    if (-not (Test-Path -LiteralPath $policyPath)) {{ New-Item -Path $policyPath -Force | Out-Null }}\n    Set-ItemProperty -LiteralPath $policyPath -Name 'DisableSearchBoxSuggestions' -Value 1 -Type DWord"
        )
    } else {
        format!(
            "    $policyPath = '{policy_path}'\n    if (Test-Path -LiteralPath $policyPath) {{ Remove-ItemProperty -LiteralPath $policyPath -Name 'DisableSearchBoxSuggestions' -ErrorAction SilentlyContinue }}"
        )
    }
}

fn set_bing_search_disabled_elevated(disabled: bool) -> Result<(), String> {
    let body = build_bing_search_body(disabled);
    run_elevated("dingdang-winswitches", "bing", "修改任务栏联网搜索设置", |result_path| {
        build_elevated_script(result_path, &body)
    })
}

fn build_elevated_script(result_path: &str, body: &str) -> String {
    format!(
        "$ErrorActionPreference = 'Stop'\n$resultPath = '{}'\ntry {{\n{body}\n    [System.IO.File]::WriteAllText($resultPath, 'OK', [System.Text.Encoding]::UTF8)\n    exit 0\n}} catch {{\n    [System.IO.File]::WriteAllText($resultPath, 'ERR:' + $_.Exception.Message, [System.Text.Encoding]::UTF8)\n    exit 1\n}}\n",
        ps_single_quote(result_path)
    )
}

fn set_long_paths_elevated(enabled: bool) -> Result<(), String> {
    let value = if enabled { 1 } else { 0 };
    let body = format!(
        "    $path = 'HKLM:\\{}'\n    if (-not (Test-Path -LiteralPath $path)) {{ New-Item -Path $path -Force | Out-Null }}\n    Set-ItemProperty -LiteralPath $path -Name 'LongPathsEnabled' -Value {value} -Type DWord",
        FILESYSTEM_KEY
    );
    run_elevated("dingdang-winswitches", "switch", "修改长路径支持", |result_path| {
        build_elevated_script(result_path, &body)
    })
}

fn set_hibernation_disabled_elevated(disabled: bool) -> Result<(), String> {
    let mode = if disabled { "off" } else { "on" };
    let body = format!(
        "    $exe = Join-Path $env:SystemRoot 'System32\\powercfg.exe'\n    & $exe /hibernate {mode}\n    if ($LASTEXITCODE -ne 0) {{ throw \"powercfg 执行失败（退出码 $LASTEXITCODE）\" }}"
    );
    run_elevated("dingdang-winswitches", "hiber", "修改系统休眠设置", |result_path| {
        build_elevated_script(result_path, &body)
    })
}

pub fn list_switches() -> Vec<WinSwitchItem> {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);

    let show_extensions = read_dword(&hkcu, EXPLORER_ADV_KEY, "HideFileExt").unwrap_or(1) == 0;
    let show_hidden = read_dword(&hkcu, EXPLORER_ADV_KEY, "Hidden").unwrap_or(2) == 1;
    let desktop_this_pc = read_dword(&hkcu, DESKTOP_ICONS_KEY, THIS_PC_CLSID).unwrap_or(1) == 0;
    let classic_menu = subkey_exists(&hkcu, CLASSIC_MENU_INPROC);
    let clock_seconds =
        read_dword(&hkcu, EXPLORER_ADV_KEY, "ShowSecondsInSystemClock").unwrap_or(0) == 1;
    let bing_disabled =
        read_dword(&hklm, HKLM_EXPLORER_POLICY_KEY, "DisableSearchBoxSuggestions").unwrap_or(0) == 1
            || read_dword(&hkcu, EXPLORER_POLICY_KEY, "DisableSearchBoxSuggestions").unwrap_or(0)
                == 1;
    let suggestions_disabled = read_suggestions_disabled(&hkcu);
    let long_paths = read_dword(&hklm, FILESYSTEM_KEY, "LongPathsEnabled").unwrap_or(0) == 1;
    let hibernation_disabled = read_dword(&hklm, POWER_KEY, "HibernateEnabled").unwrap_or(1) == 0;

    vec![
        WinSwitchItem {
            id: "show_extensions".to_string(),
            group: "explorer".to_string(),
            label: "显示文件扩展名".to_string(),
            enabled: show_extensions,
            needs_admin: false,
            needs_explorer_restart: false,
            tip: None,
        },
        WinSwitchItem {
            id: "show_hidden".to_string(),
            group: "explorer".to_string(),
            label: "显示隐藏文件".to_string(),
            enabled: show_hidden,
            needs_admin: false,
            needs_explorer_restart: false,
            tip: None,
        },
        WinSwitchItem {
            id: "desktop_this_pc".to_string(),
            group: "explorer".to_string(),
            label: "桌面显示「此电脑」".to_string(),
            enabled: desktop_this_pc,
            needs_admin: false,
            needs_explorer_restart: false,
            tip: None,
        },
        WinSwitchItem {
            id: "classic_context_menu".to_string(),
            group: "explorer".to_string(),
            label: "经典右键菜单".to_string(),
            enabled: classic_menu,
            needs_admin: false,
            needs_explorer_restart: true,
            tip: Some("在 Windows 11 上直接展开完整右键菜单，需重启资源管理器生效。".to_string()),
        },
        WinSwitchItem {
            id: "clock_seconds".to_string(),
            group: "explorer".to_string(),
            label: "任务栏时钟显示秒数".to_string(),
            enabled: clock_seconds,
            needs_admin: false,
            needs_explorer_restart: false,
            tip: None,
        },
        WinSwitchItem {
            id: "disable_bing_search".to_string(),
            group: "system".to_string(),
            label: "关闭任务栏联网搜索".to_string(),
            enabled: bing_disabled,
            needs_admin: true,
            needs_explorer_restart: true,
            tip: Some("禁止搜索框联网检索网页内容，修改需要管理员权限并重启资源管理器生效。".to_string()),
        },
        WinSwitchItem {
            id: "disable_suggestions".to_string(),
            group: "system".to_string(),
            label: "关闭系统推荐与广告".to_string(),
            enabled: suggestions_disabled,
            needs_admin: false,
            needs_explorer_restart: false,
            tip: Some("关闭开始菜单、设置与锁屏界面的应用推广与推荐内容。".to_string()),
        },
        WinSwitchItem {
            id: "long_paths".to_string(),
            group: "system".to_string(),
            label: "启用长路径支持".to_string(),
            enabled: long_paths,
            needs_admin: true,
            needs_explorer_restart: false,
            tip: Some("解除 260 字符路径长度限制，修改需要管理员权限。".to_string()),
        },
        WinSwitchItem {
            id: "disable_hibernation".to_string(),
            group: "system".to_string(),
            label: "关闭系统休眠".to_string(),
            enabled: hibernation_disabled,
            needs_admin: true,
            needs_explorer_restart: false,
            tip: Some("关闭后会移除休眠文件释放 C 盘空间，修改需要管理员权限。".to_string()),
        },
    ]
}

fn apply_switch(id: &str, enabled: bool) -> Result<(), String> {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    match id {
        "show_extensions" => {
            write_dword(&hkcu, EXPLORER_ADV_KEY, "HideFileExt", if enabled { 0 } else { 1 })?;
            notify_shell_changed();
        }
        "show_hidden" => {
            write_dword(&hkcu, EXPLORER_ADV_KEY, "Hidden", if enabled { 1 } else { 2 })?;
            notify_shell_changed();
        }
        "desktop_this_pc" => {
            write_dword(&hkcu, DESKTOP_ICONS_KEY, THIS_PC_CLSID, if enabled { 0 } else { 1 })?;
            notify_shell_changed();
        }
        "classic_context_menu" => {
            set_classic_context_menu(&hkcu, enabled)?;
            notify_shell_changed();
        }
        "clock_seconds" => {
            write_dword(
                &hkcu,
                EXPLORER_ADV_KEY,
                "ShowSecondsInSystemClock",
                if enabled { 1 } else { 0 },
            )?;
            notify_shell_changed();
        }
        "disable_bing_search" => {
            set_bing_search_disabled_elevated(enabled)?;
            notify_shell_changed();
        }
        "disable_suggestions" => {
            set_suggestions_disabled(&hkcu, enabled)?;
            notify_shell_changed();
        }
        "long_paths" => {
            set_long_paths_elevated(enabled)?;
        }
        "disable_hibernation" => {
            set_hibernation_disabled_elevated(enabled)?;
        }
        _ => return Err("不支持的开关项。".to_string()),
    }
    Ok(())
}

fn restart_explorer_sync() -> Result<(), String> {
    let script = r#"$ErrorActionPreference = 'Stop'
Stop-Process -Name explorer -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 400
if (-not (Get-Process -Name explorer -ErrorAction SilentlyContinue)) {
    Start-Process explorer.exe
}
"#;
    let _ = run_powershell(script)?;
    Ok(())
}

#[tauri::command]
pub fn winswitches_list() -> Vec<WinSwitchItem> {
    list_switches()
}

#[tauri::command]
pub async fn winswitches_set(id: String, enabled: bool) -> Result<Vec<WinSwitchItem>, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<Vec<WinSwitchItem>, String> {
        apply_switch(&id, enabled)?;
        Ok(list_switches())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn winswitches_restart_explorer() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(restart_explorer_sync)
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn lists_all_switches_uniquely() {
        let items = list_switches();
        assert_eq!(items.len(), 9);
        let ids: HashSet<&str> = items.iter().map(|item| item.id.as_str()).collect();
        assert_eq!(ids.len(), items.len());
        assert!(items.iter().all(|item| item.group == "explorer" || item.group == "system"));
        assert!(items.iter().all(|item| !item.label.is_empty()));
    }

    #[test]
    fn elevated_script_contains_result_path_and_commands() {
        let script = build_elevated_script(r"C:\tmp\o'k.txt", "    & powercfg /hibernate off");
        assert!(script.contains(r#"$resultPath = 'C:\tmp\o''k.txt'"#));
        assert!(script.contains("powercfg /hibernate off"));
        assert!(script.contains("WriteAllText($resultPath, 'OK'"));
    }

    #[test]
    fn rejects_unknown_switch_id() {
        let err = apply_switch("nonexistent_switch", true).expect_err("unknown switch should fail");
        assert!(err.contains("不支持"));
    }

    #[test]
    fn bing_search_script_targets_hklm_policy_hive() {
        let disable_body = build_bing_search_body(true);
        assert!(disable_body.contains(r"HKLM:\SOFTWARE\Policies\Microsoft\Windows\Explorer"));
        assert!(disable_body.contains("'DisableSearchBoxSuggestions' -Value 1"));

        let enable_body = build_bing_search_body(false);
        assert!(enable_body.contains(r"HKLM:\SOFTWARE\Policies\Microsoft\Windows\Explorer"));
        assert!(enable_body.contains("Remove-ItemProperty"));
        assert!(enable_body.contains("'DisableSearchBoxSuggestions'"));
    }
}
