//! Windows Update pause settings.
//!
//! Disabling uses the same values as the reference PowerShell command:
//! `FlightSettingsMaxPauseDays` is raised and the pause windows for all update
//! kinds are set from now to a caller-chosen end date (within 10000 days).
//! Writing to HKLM needs
//! administrator rights, so the PowerShell script is started through UAC with
//! `Start-Process -Verb RunAs`; the original non-elevated app receives the
//! outcome through a temporary result file.

use std::fs;
use std::process::{Command, Stdio};
use std::time::{SystemTime, UNIX_EPOCH};

use base64::Engine;
use serde::Serialize;
use winreg::enums::{HKEY_LOCAL_MACHINE, KEY_READ};
use winreg::RegKey;

const SETTINGS_SUBKEY: &str = r"SOFTWARE\Microsoft\WindowsUpdate\UX\Settings";
const SETTINGS_PATH_PS: &str = r"HKLM:\SOFTWARE\Microsoft\WindowsUpdate\UX\Settings";
const MAX_PAUSE_DAYS: u32 = 10_000;

const VALUE_NAMES: [&str; 7] = [
    "FlightSettingsMaxPauseDays",
    "PauseUpdatesStartTime",
    "PauseUpdatesExpiryTime",
    "PauseFeatureUpdatesStartTime",
    "PauseFeatureUpdatesEndTime",
    "PauseQualityUpdatesStartTime",
    "PauseQualityUpdatesEndTime",
];

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowsUpdateStatus {
    /// True when the long pause written by this tool is active.
    pub paused: bool,
    /// True when at least one of the seven registry values exists.
    pub has_settings: bool,
    pub expires_at: Option<String>,
    /// First ten characters (YYYY-MM-DD) of `expires_at`, for display.
    pub expires_on: Option<String>,
    pub max_pause_days: Option<u32>,
}

fn read_status() -> Result<WindowsUpdateStatus, String> {
    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
    let key = match hklm.open_subkey_with_flags(SETTINGS_SUBKEY, KEY_READ) {
        Ok(key) => key,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(WindowsUpdateStatus {
                paused: false,
                has_settings: false,
                expires_at: None,
                expires_on: None,
                max_pause_days: None,
            });
        }
        Err(error) => return Err(format!("无法读取 Windows 更新设置：{error}")),
    };

    let max_pause_days: Option<u32> = key.get_value("FlightSettingsMaxPauseDays").ok();
    let expires_at: Option<String> = key.get_value("PauseUpdatesExpiryTime").ok();
    let expires_on = expires_at.as_deref().and_then(|value| {
        value
            .get(..10)
            .filter(|date| date.len() == 10 && date.bytes().all(|byte| byte.is_ascii_digit() || byte == b'-'))
            .map(str::to_string)
    });

    let now = time::OffsetDateTime::now_utc();
    let today = format!("{:04}-{:02}-{:02}", now.year(), now.month() as u8, now.day());
    let pause_active = expires_on
        .as_deref()
        .map(|date| date > today.as_str())
        .unwrap_or(false);
    let paused = pause_active && max_pause_days.unwrap_or(0) >= MAX_PAUSE_DAYS;

    let has_settings = key.enum_values().filter_map(Result::ok).any(|(name, _)| {
        VALUE_NAMES
            .iter()
            .any(|wanted| wanted.eq_ignore_ascii_case(&name))
    });

    Ok(WindowsUpdateStatus {
        paused,
        has_settings,
        expires_at,
        expires_on,
        max_pause_days,
    })
}

fn encode_powershell(script: &str) -> String {
    let bytes: Vec<u8> = script
        .encode_utf16()
        .flat_map(|unit| unit.to_le_bytes())
        .collect();
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

fn powershell_path() -> String {
    if let Ok(root) = std::env::var("SystemRoot") {
        let candidate = format!(r"{root}\System32\WindowsPowerShell\v1.0\powershell.exe");
        if std::path::Path::new(&candidate).is_file() {
            return candidate;
        }
    }
    "powershell.exe".to_string()
}

fn ps_single_quote(value: &str) -> String {
    value.replace('\'', "''")
}

const DISABLE_SCRIPT: &str = r#"$ErrorActionPreference = 'Stop'
$resultPath = '__RESULT__'
try {
    $path = '__PATH__'
    if (-not (Test-Path -LiteralPath $path)) {
        New-Item -Path $path -Force | Out-Null
    }
    $start = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    $end = '__END__'
    Set-ItemProperty -LiteralPath $path -Name 'FlightSettingsMaxPauseDays' -Value 10000 -Type DWord
    Set-ItemProperty -LiteralPath $path -Name 'PauseUpdatesStartTime' -Value $start -Type String
    Set-ItemProperty -LiteralPath $path -Name 'PauseUpdatesExpiryTime' -Value $end -Type String
    Set-ItemProperty -LiteralPath $path -Name 'PauseFeatureUpdatesStartTime' -Value $start -Type String
    Set-ItemProperty -LiteralPath $path -Name 'PauseFeatureUpdatesEndTime' -Value $end -Type String
    Set-ItemProperty -LiteralPath $path -Name 'PauseQualityUpdatesStartTime' -Value $start -Type String
    Set-ItemProperty -LiteralPath $path -Name 'PauseQualityUpdatesEndTime' -Value $end -Type String
    [System.IO.File]::WriteAllText($resultPath, 'OK', [System.Text.Encoding]::UTF8)
    exit 0
} catch {
    if ($resultPath) {
        [System.IO.File]::WriteAllText($resultPath, 'ERR:' + $_.Exception.Message, [System.Text.Encoding]::UTF8)
    }
    exit 1
}
"#;

const RESTORE_SCRIPT: &str = r#"$ErrorActionPreference = 'Stop'
$resultPath = '__RESULT__'
try {
    $path = '__PATH__'
    if (Test-Path -LiteralPath $path) {
        $names = @(
            'FlightSettingsMaxPauseDays',
            'PauseUpdatesStartTime',
            'PauseUpdatesExpiryTime',
            'PauseFeatureUpdatesStartTime',
            'PauseFeatureUpdatesEndTime',
            'PauseQualityUpdatesStartTime',
            'PauseQualityUpdatesEndTime'
        )
        foreach ($name in $names) {
            Remove-ItemProperty -LiteralPath $path -Name $name -ErrorAction SilentlyContinue
        }
    }
    [System.IO.File]::WriteAllText($resultPath, 'OK', [System.Text.Encoding]::UTF8)
    exit 0
} catch {
    if ($resultPath) {
        [System.IO.File]::WriteAllText($resultPath, 'ERR:' + $_.Exception.Message, [System.Text.Encoding]::UTF8)
    }
    exit 1
}
"#;

/// Runs `inner` in an elevated Windows PowerShell through a UAC prompt. The
/// outer script is itself non-elevated and only hands the encoded inner script
/// to `Start-Process -Verb RunAs`.
const LAUNCHER_SCRIPT: &str = r#"$ErrorActionPreference = 'Stop'
$resultPath = '__RESULT__'
try {
    $encoded = '__ENCODED__'
    $shell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -EncodedCommand ' + $encoded
    $process = Start-Process -FilePath $shell -ArgumentList $arguments -Verb RunAs -Wait -PassThru -WindowStyle Hidden
    exit $process.ExitCode
} catch {
    $message = $_.Exception.Message
    if ($null -eq $message) { $message = '无法请求管理员权限' }
    if ($message -match 'cancel|取消|1223') {
        [System.IO.File]::WriteAllText($resultPath, 'CANCELLED', [System.Text.Encoding]::UTF8)
    } else {
        [System.IO.File]::WriteAllText($resultPath, 'ERR:' + $message, [System.Text.Encoding]::UTF8)
    }
    exit 1
}
"#;

fn disable_script(registry_path: &str, result_path: &str, end_utc: &str) -> String {
    DISABLE_SCRIPT
        .replace("__PATH__", &ps_single_quote(registry_path))
        .replace("__RESULT__", &ps_single_quote(result_path))
        .replace("__END__", &ps_single_quote(end_utc))
}

/// Converts a `YYYY-MM-DD` picker value into the UTC timestamp that is written
/// to the pause windows. The selected day is treated as a UTC calendar day and
/// runs until 23:59:59Z. Today and dates past the 10000-day registry limit are
/// rejected so the browser never advertises a pause Windows would ignore.
fn end_timestamp_for(end_date: &str) -> Result<String, String> {
    if !end_date.is_ascii() || end_date.len() != 10 {
        return Err("暂停截止日期格式无效".to_string());
    }
    let bytes = end_date.as_bytes();
    if bytes[4] != b'-' || bytes[7] != b'-' {
        return Err("暂停截止日期格式无效".to_string());
    }
    let year: i32 = end_date[0..4]
        .parse()
        .map_err(|_| "暂停截止日期格式无效".to_string())?;
    let month_number: u8 = end_date[5..7]
        .parse()
        .map_err(|_| "暂停截止日期格式无效".to_string())?;
    let day: u8 = end_date[8..10]
        .parse()
        .map_err(|_| "暂停截止日期格式无效".to_string())?;
    let month = time::Month::try_from(month_number)
        .map_err(|_| "暂停截止日期无效".to_string())?;
    let date = time::Date::from_calendar_date(year, month, day)
        .map_err(|_| "暂停截止日期无效".to_string())?;
    let today = time::OffsetDateTime::now_utc().date();
    if date <= today {
        return Err("暂停截止日期需要晚于今天".to_string());
    }
    if date > today + time::Duration::days(10_000) {
        return Err("暂停截止日期不能超过 10000 天".to_string());
    }
    Ok(format!(
        "{:04}-{:02}-{:02}T23:59:59Z",
        date.year(),
        date.month() as u8,
        date.day()
    ))
}

fn restore_script(registry_path: &str, result_path: &str) -> String {
    RESTORE_SCRIPT
        .replace("__PATH__", &ps_single_quote(registry_path))
        .replace("__RESULT__", &ps_single_quote(result_path))
}

fn launcher_script(inner: &str, result_path: &str) -> String {
    LAUNCHER_SCRIPT
        .replace("__ENCODED__", &encode_powershell(inner))
        .replace("__RESULT__", &ps_single_quote(result_path))
}

fn read_result(path: &std::path::Path) -> String {
    let bytes = fs::read(path).unwrap_or_default();
    String::from_utf8_lossy(&bytes)
        .trim_start_matches('\u{feff}')
        .trim()
        .to_string()
}

/// Runs the elevation launcher and returns its result file contents. The
/// result path is embedded in both scripts rather than passed through an
/// environment variable, because an elevated process does not necessarily
/// inherit variables that were only set for the calling process.
fn run_elevated(
    action: &str,
    build_inner: impl FnOnce(&str) -> String,
) -> Result<(), String> {
    let dir = std::env::temp_dir().join("dingdang-winupdate");
    fs::create_dir_all(&dir).map_err(|error| format!("无法创建临时目录：{error}"))?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_nanos())
        .unwrap_or_default();
    let result_path = dir.join(format!("result-{}-{stamp}.txt", std::process::id()));
    let _ = fs::remove_file(&result_path);

    let result_text = result_path.to_string_lossy().into_owned();
    let inner = build_inner(&result_text);
    let encoded = encode_powershell(&launcher_script(&inner, &result_text));
    let mut command = Command::new(powershell_path());
    command
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-EncodedCommand",
            &encoded,
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        command.creation_flags(CREATE_NO_WINDOW);
    }

    let output = command
        .output()
        .map_err(|error| format!("无法启动 PowerShell：{error}"))?;
    let result = read_result(&result_path);
    let _ = fs::remove_file(&result_path);

    if result == "OK" {
        return Ok(());
    }
    if result == "CANCELLED" {
        return Err("已取消管理员授权。".to_string());
    }
    if let Some(message) = result.strip_prefix("ERR:") {
        return Err(format!("{action}失败：{message}"));
    }

    let code = output.status.code().unwrap_or(-1);
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if stderr.is_empty() {
        Err(format!("{action}失败（PowerShell 退出码 {code}）。"))
    } else {
        Err(format!("{action}失败（PowerShell 退出码 {code}）：{stderr}"))
    }
}

#[tauri::command]
pub fn windows_update_status() -> Result<WindowsUpdateStatus, String> {
    read_status()
}

#[tauri::command]
pub async fn windows_update_disable(end_date: String) -> Result<WindowsUpdateStatus, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<WindowsUpdateStatus, String> {
        let end_utc = end_timestamp_for(&end_date)?;
        run_elevated("禁用 Windows 更新", |result_path| {
            disable_script(SETTINGS_PATH_PS, result_path, &end_utc)
        })?;
        read_status()
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn windows_update_restore() -> Result<WindowsUpdateStatus, String> {
    tauri::async_runtime::spawn_blocking(|| -> Result<WindowsUpdateStatus, String> {
        run_elevated("恢复 Windows 更新", |result_path| {
            restore_script(SETTINGS_PATH_PS, result_path)
        })?;
        read_status()
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use winreg::enums::{HKEY_CURRENT_USER, KEY_ALL_ACCESS};

    fn run_script_direct(build: impl FnOnce(&str) -> String) -> (i32, String) {
        let dir = std::env::temp_dir().join("dingdang-winupdate-tests");
        fs::create_dir_all(&dir).expect("test temp dir");
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|value| value.as_nanos())
            .unwrap_or_default();
        let result_path = dir.join(format!("result-{stamp}.txt"));
        let _ = fs::remove_file(&result_path);
        let result_text = result_path.to_string_lossy().into_owned();
        let script = build(&result_text);
        let encoded = encode_powershell(&script);
        let output = Command::new(powershell_path())
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-EncodedCommand",
                &encoded,
            ])
            .output()
            .expect("run script");
        let result = read_result(&result_path);
        let _ = fs::remove_file(&result_path);
        (output.status.code().unwrap_or(-1), result)
    }

    #[test]
    fn disable_and_restore_roundtrip_in_test_hive() {
        let base = format!(r"Software\DingdangWinUpdateTest-{}", std::process::id());
        let subkey = format!(r"{base}\Settings");
        let ps_path = format!(r"HKCU:\{subkey}");

        let today = time::OffsetDateTime::now_utc().date();
        let chosen = today + time::Duration::days(3650);
        let chosen_date = format!(
            "{:04}-{:02}-{:02}",
            chosen.year(),
            chosen.month() as u8,
            chosen.day()
        );
        let end_utc = end_timestamp_for(&chosen_date).expect("chosen end timestamp");
        let disable = disable_script(&ps_path, r"C:\temp\result.txt", &end_utc);
        for wanted in [
            "FlightSettingsMaxPauseDays",
            "PauseUpdatesStartTime",
            "PauseUpdatesExpiryTime",
            "PauseFeatureUpdatesStartTime",
            "PauseFeatureUpdatesEndTime",
            "PauseQualityUpdatesStartTime",
            "PauseQualityUpdatesEndTime",
            "-Value 10000 -Type DWord",
        ] {
            assert!(disable.contains(wanted), "script should contain {wanted}");
        }

        let (code, result) =
            run_script_direct(|result_path| disable_script(&ps_path, result_path, &end_utc));
        assert_eq!(code, 0, "disable script failed: {result}");
        assert_eq!(result, "OK");

        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let key = hkcu
            .open_subkey_with_flags(&subkey, KEY_READ)
            .expect("open test settings");
        let max_days: u32 = key
            .get_value("FlightSettingsMaxPauseDays")
            .expect("max pause days");
        assert_eq!(max_days, 10000);
        let start: String = key.get_value("PauseUpdatesStartTime").expect("start");
        let end: String = key.get_value("PauseUpdatesExpiryTime").expect("end");
        for name in [
            "PauseUpdatesStartTime",
            "PauseFeatureUpdatesStartTime",
            "PauseQualityUpdatesStartTime",
        ] {
            let value: String = key.get_value(name).expect(name);
            assert_eq!(value, start, "{name} should equal the common start");
        }
        for name in [
            "PauseUpdatesExpiryTime",
            "PauseFeatureUpdatesEndTime",
            "PauseQualityUpdatesEndTime",
        ] {
            let value: String = key.get_value(name).expect(name);
            assert_eq!(value, end, "{name} should equal the common end");
        }
        assert_eq!(start.len(), 20, "UTC timestamp format: {start}");
        assert!(start.ends_with('Z'));
        assert_eq!(end, end_utc, "custom end date should be written as chosen");
        assert_eq!(&end[..10], chosen_date, "end date should be configurable");
        drop(key);

        let (code, result) = run_script_direct(|result_path| restore_script(&ps_path, result_path));
        assert_eq!(code, 0, "restore script failed: {result}");
        assert_eq!(result, "OK");
        let key = hkcu
            .open_subkey_with_flags(&subkey, KEY_READ)
            .expect("open test settings after restore");
        let remaining: Vec<String> = key
            .enum_values()
            .filter_map(Result::ok)
            .map(|(name, _)| name)
            .filter(|name| {
                VALUE_NAMES
                    .iter()
                    .any(|wanted| wanted.eq_ignore_ascii_case(name))
            })
            .collect();
        assert!(remaining.is_empty(), "pause values should be removed: {remaining:?}");
        drop(key);

        let hkcu_all = RegKey::predef(HKEY_CURRENT_USER);
        if let Ok(key) = hkcu_all.open_subkey_with_flags(&base, KEY_ALL_ACCESS) {
            let _ = key.delete_subkey_all("Settings");
            drop(key);
        }
        let _ = hkcu_all.delete_subkey(&base);
    }

    #[test]
    fn status_reads_from_registry() {
        let status = read_status().expect("read Windows Update settings");
        println!("windows update status: {status:?}");
        assert!(status.max_pause_days.is_none() || status.max_pause_days.unwrap() > 0);
        if let Some(date) = status.expires_on.as_deref() {
            assert_eq!(date.len(), 10);
        }
    }

    #[test]
    fn end_date_validation() {
        let today = time::OffsetDateTime::now_utc().date();
        let format_date = |date: time::Date| {
            format!("{:04}-{:02}-{:02}", date.year(), date.month() as u8, date.day())
        };
        assert!(end_timestamp_for(&format_date(today)).is_err());
        assert!(end_timestamp_for(&format_date(today - time::Duration::days(1))).is_err());
        assert!(end_timestamp_for("not-a-date").is_err());
        assert!(end_timestamp_for("2026-02-30").is_err());
        let tomorrow = format_date(today + time::Duration::days(1));
        assert_eq!(
            end_timestamp_for(&tomorrow).expect("tomorrow is valid"),
            format!("{tomorrow}T23:59:59Z")
        );
        let ten_years = format_date(today + time::Duration::days(3650));
        assert_eq!(
            end_timestamp_for(&ten_years).expect("ten years is valid"),
            format!("{ten_years}T23:59:59Z")
        );
        let too_far = format_date(today + time::Duration::days(10_001));
        assert!(end_timestamp_for(&too_far).is_err());
    }

    #[test]
    fn launcher_encodes_inner_script() {
        let encoded = encode_powershell("Write-Output 'ok'");
        let decoded = base64::engine::general_purpose::STANDARD
            .decode(encoded)
            .expect("base64");
        let units: Vec<u16> = decoded
            .chunks_exact(2)
            .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
            .collect();
        assert_eq!(String::from_utf16(&units).unwrap(), "Write-Output 'ok'");

        let launcher = launcher_script("Write-Output 'ok'", r"C:\temp\result.txt");
        assert!(launcher.contains(r#"$resultPath = 'C:\temp\result.txt'"#));
        assert!(!launcher.contains("DINGDANG_WINUPDATE_RESULT"));
    }
}
