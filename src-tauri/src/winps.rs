//! Shared Windows PowerShell execution, UAC elevation, and process termination helpers.

use std::fs;
use std::process::{Command, Output, Stdio};
use std::time::{SystemTime, UNIX_EPOCH};

use base64::Engine;

const ELEVATED_LAUNCHER_SCRIPT: &str = r#"$ErrorActionPreference = 'Stop'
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

const ELEVATED_STOP_SCRIPT: &str = r#"[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
$resultPath = '__RESULT__'
try {
    Stop-Process -Id __PID__ -Force -ErrorAction Stop
    [System.IO.File]::WriteAllText($resultPath, 'OK', [System.Text.Encoding]::UTF8)
    exit 0
} catch {
    $message = $_.Exception.Message
    if ($_.Exception.InnerException) { $message = $message + ' ' + $_.Exception.InnerException.Message }
    [System.IO.File]::WriteAllText($resultPath, 'ERR:' + $message, [System.Text.Encoding]::UTF8)
    exit 1
}
"#;

pub fn powershell_path() -> String {
    if let Ok(root) = std::env::var("SystemRoot") {
        let candidate = format!(r"{root}\System32\WindowsPowerShell\v1.0\powershell.exe");
        if std::path::Path::new(&candidate).is_file() {
            return candidate;
        }
    }
    "powershell.exe".to_string()
}

pub fn encode_powershell(script: &str) -> String {
    let bytes: Vec<u8> = script
        .encode_utf16()
        .flat_map(|unit| unit.to_le_bytes())
        .collect();
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

pub fn ps_single_quote(value: &str) -> String {
    value.replace('\'', "''")
}

pub fn launcher_script(inner: &str, result_path: &str) -> String {
    ELEVATED_LAUNCHER_SCRIPT
        .replace("__ENCODED__", &encode_powershell(inner))
        .replace("__RESULT__", &ps_single_quote(result_path))
}

pub fn read_result_file(path: &std::path::Path) -> String {
    let bytes = fs::read(path).unwrap_or_default();
    String::from_utf8_lossy(&bytes)
        .trim_start_matches('\u{feff}')
        .trim()
        .to_string()
}

pub fn run_powershell_output(script: &str) -> Result<Output, String> {
    let encoded = encode_powershell(script);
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
    command
        .output()
        .map_err(|error| format!("无法启动系统命令：{error}"))
}

pub fn run_powershell(script: &str) -> Result<String, String> {
    let output = run_powershell_output(script)?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    } else {
        Err(system_error_text(&output))
    }
}

/// Turns PowerShell CLIXML stderr records into a concise, single-line message.
pub fn clean_error_text(raw: &str) -> String {
    let mut text = String::new();
    let mut in_tag = false;
    for ch in raw.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => text.push(ch),
            _ => {}
        }
    }
    let text = text
        .replace("_x000D_", " ")
        .replace("_x000A_", " ")
        .replace("_x0009_", " ")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&amp;", "&");
    let mut cleaned = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if let Some(rest) = cleaned.strip_prefix("#< CLIXML") {
        cleaned = rest.trim().to_string();
    }
    let mut chars = cleaned.chars();
    let short: String = chars.by_ref().take(240).collect();
    if chars.next().is_some() {
        format!("{short}…")
    } else {
        short
    }
}

pub fn system_error_text(output: &Output) -> String {
    let stderr = clean_error_text(&String::from_utf8_lossy(&output.stderr));
    if stderr.is_empty() {
        format!(
            "系统命令执行失败（退出码 {}）",
            output.status.code().unwrap_or(-1)
        )
    } else {
        format!("系统命令执行失败：{stderr}")
    }
}

pub fn is_access_denied(message: &str) -> bool {
    let lower = message.to_lowercase();
    lower.contains("access is denied")
        || lower.contains("access denied")
        || lower.contains("拒绝访问")
        || lower.contains("0x80070005")
        || lower.contains("unauthorizedaccess")
}

/// Runs `build_inner(result_path)` inside an elevated PowerShell prompt via UAC.
pub fn run_elevated(
    temp_subdir: &str,
    prefix: &str,
    action: &str,
    build_inner: impl FnOnce(&str) -> String,
) -> Result<(), String> {
    let dir = std::env::temp_dir().join(temp_subdir);
    fs::create_dir_all(&dir).map_err(|error| format!("无法创建临时目录：{error}"))?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_nanos())
        .unwrap_or_default();
    let result_path = dir.join(format!("{prefix}-{}-{stamp}.txt", std::process::id()));
    let _ = fs::remove_file(&result_path);

    let result_text = result_path.to_string_lossy().into_owned();
    let inner = build_inner(&result_text);
    let launcher = launcher_script(&inner, &result_text);
    let output = run_powershell_output(&launcher)?;
    let result = read_result_file(&result_path);
    let _ = fs::remove_file(&result_path);

    if result == "OK" {
        return Ok(());
    }
    if result == "CANCELLED" {
        return Err("已取消管理员授权。".to_string());
    }
    if let Some(message) = result.strip_prefix("ERR:") {
        let cleaned = clean_error_text(message);
        return Err(if action.is_empty() {
            cleaned
        } else {
            format!("{action}失败：{cleaned}")
        });
    }

    let code = output.status.code().unwrap_or(-1);
    let stderr = clean_error_text(&String::from_utf8_lossy(&output.stderr));
    if stderr.is_empty() {
        Err(format!("{action}失败（PowerShell 退出码 {code}）。"))
    } else {
        Err(format!("{action}失败（PowerShell 退出码 {code}）：{stderr}"))
    }
}

fn try_stop_direct(pid: u32) -> Result<(), String> {
    let script = format!(
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n$ErrorActionPreference = 'Stop'\ntry {{\n  Stop-Process -Id {pid} -Force -ErrorAction Stop\n  Write-Output 'OK'\n  exit 0\n}} catch {{\n  $message = $_.Exception.Message\n  if ($_.Exception.InnerException) {{ $message = $message + ' ' + $_.Exception.InnerException.Message }}\n  Write-Output ('ERR:' + $message)\n  exit 1\n}}"
    );
    let output = run_powershell_output(&script)?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stdout = stdout.trim_start_matches('\u{feff}').trim();
    if output.status.success() && stdout.contains("OK") {
        return Ok(());
    }
    if let Some(position) = stdout.find("ERR:") {
        return Err(clean_error_text(&stdout[position + 4..]));
    }
    Err(clean_error_text(&String::from_utf8_lossy(&output.stderr)))
}

fn stop_elevated(pid: u32) -> Result<(), String> {
    run_elevated("dingdang-ports", "kill", "", |result_path| {
        ELEVATED_STOP_SCRIPT
            .replace("__RESULT__", &ps_single_quote(result_path))
            .replace("__PID__", &pid.to_string())
    })
}

/// Stops a process as the current user, retrying with UAC elevation once if access is denied.
pub fn kill_process(pid: u32) -> Result<(), String> {
    if pid <= 4 {
        return Err("不能结束系统进程。".to_string());
    }
    if pid == std::process::id() {
        return Err("不能结束工具自身进程。".to_string());
    }
    match try_stop_direct(pid) {
        Ok(()) => Ok(()),
        Err(message) if is_access_denied(&message) => match stop_elevated(pid) {
            Ok(()) => Ok(()),
            Err(error) if error.contains("取消管理员授权") => Err(error),
            Err(error) => Err(format!("无法结束进程：{error}")),
        },
        Err(message) => Err(format!("无法结束进程：{message}")),
    }
}
