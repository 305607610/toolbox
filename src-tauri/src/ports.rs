//! Local listening-port inspector and process terminator.
//!
//! Listening TCP sockets and bound UDP endpoints are read through Windows'
//! NetTCPIP module and joined with process names. PowerShell runs with a hidden
//! console; its UTF-8 output is parsed as JSON.

use std::fs;
use std::process::{Command, Output, Stdio};
use std::time::{SystemTime, UNIX_EPOCH};

use base64::Engine;
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PortEntry {
    pub protocol: String,
    pub address: String,
    pub port: u16,
    pub pid: u32,
    pub process: String,
}

#[derive(Debug, Deserialize)]
struct ListPayload {
    #[serde(default)]
    items: Vec<RawPort>,
}

#[derive(Debug, Deserialize)]
struct RawPort {
    #[serde(default)]
    protocol: String,
    #[serde(default)]
    address: String,
    #[serde(default)]
    port: u32,
    #[serde(default)]
    pid: u32,
    #[serde(default)]
    process: Option<String>,
}

const LIST_SCRIPT: &str = r#"[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
$rows = New-Object System.Collections.ArrayList
$pids = @{}
try {
    Get-NetTCPConnection -State Listen -ErrorAction Stop | ForEach-Object {
        $procId = 0
        if ($_.OwningProcess) { $procId = [int]$_.OwningProcess }
        [void]$rows.Add([pscustomobject]@{ protocol = 'TCP'; address = [string]$_.LocalAddress; port = [int]$_.LocalPort; pid = $procId; process = '' })
        $pids[[string]$procId] = $true
    }
} catch { }
try {
    Get-NetUDPEndpoint -ErrorAction Stop | ForEach-Object {
        $procId = 0
        if ($_.OwningProcess) { $procId = [int]$_.OwningProcess }
        [void]$rows.Add([pscustomobject]@{ protocol = 'UDP'; address = [string]$_.LocalAddress; port = [int]$_.LocalPort; pid = $procId; process = '' })
        $pids[[string]$procId] = $true
    }
} catch { }
$names = @{}
foreach ($key in $pids.Keys) {
    try {
        $names[$key] = (Get-Process -Id ([int]$key) -ErrorAction Stop).ProcessName
    } catch {
        $names[$key] = ''
    }
}
foreach ($entry in $rows) {
    $entry.process = [string]$names[[string]$entry.pid]
}
([pscustomobject]@{ items = @($rows) }) | ConvertTo-Json -Compress -Depth 4
"#;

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

fn run_powershell_output(script: &str) -> Result<Output, String> {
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

fn run_powershell(script: &str) -> Result<String, String> {
    let output = run_powershell_output(script)?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    } else {
        Err(system_error_text(&output))
    }
}

/// Turns the CLIXML progress/error record that Windows PowerShell writes to a
/// redirected stderr stream into one readable line. When stderr is plain text
/// it is simply normalised and trimmed.
fn clean_error_text(raw: &str) -> String {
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
    // Drop the serialized-object preamble PowerShell adds before the message.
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

fn system_error_text(output: &Output) -> String {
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

fn list_ports() -> Result<Vec<PortEntry>, String> {
    let stdout = run_powershell(LIST_SCRIPT)?;
    let trimmed = stdout.trim_start_matches('\u{feff}').trim();
    if trimmed.is_empty() {
        return Err("没有读取到端口信息".to_string());
    }
    let payload: ListPayload =
        serde_json::from_str(trimmed).map_err(|error| format!("无法解析端口信息：{error}"))?;

    let mut entries: Vec<PortEntry> = payload
        .items
        .into_iter()
        .filter(|item| item.protocol == "TCP" || item.protocol == "UDP")
        .map(|item| PortEntry {
            protocol: item.protocol,
            address: if item.address.is_empty() {
                "*".to_string()
            } else {
                item.address
            },
            port: item.port.min(u16::MAX as u32) as u16,
            pid: item.pid,
            process: item.process.unwrap_or_default(),
        })
        .collect();
    entries.sort_by(|left, right| {
        left.port
            .cmp(&right.port)
            .then_with(|| left.protocol.cmp(&right.protocol))
            .then_with(|| left.address.cmp(&right.address))
            .then_with(|| left.pid.cmp(&right.pid))
    });
    entries.dedup_by(|left, right| {
        left.port == right.port
            && left.protocol == right.protocol
            && left.address == right.address
            && left.pid == right.pid
    });
    Ok(entries)
}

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

fn ps_quote(value: &str) -> String {
    value.replace('\'', "''")
}

fn is_access_denied(message: &str) -> bool {
    let lower = message.to_lowercase();
    lower.contains("access is denied")
        || lower.contains("access denied")
        || lower.contains("拒绝访问")
        || lower.contains("0x80070005")
        || lower.contains("unauthorizedaccess")
}

/// Stops a process as the current user. The message comes back on stdout so
/// PowerShell's CLIXML stderr wrapper never reaches the interface.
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

/// Retries `Stop-Process` in an elevated PowerShell after a UAC prompt. The
/// inner script reports its outcome through a temporary result file because
/// the elevated process has its own console.
fn stop_elevated(pid: u32) -> Result<(), String> {
    let dir = std::env::temp_dir().join("dingdang-ports");
    fs::create_dir_all(&dir).map_err(|error| format!("无法创建临时目录：{error}"))?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_nanos())
        .unwrap_or_default();
    let result_path = dir.join(format!("kill-{}-{stamp}.txt", std::process::id()));
    let _ = fs::remove_file(&result_path);
    let result_ps = ps_quote(&result_path.to_string_lossy());

    let inner = ELEVATED_STOP_SCRIPT
        .replace("__RESULT__", &result_ps)
        .replace("__PID__", &pid.to_string());
    let encoded_inner = encode_powershell(&inner);
    let launcher = ELEVATED_LAUNCHER_SCRIPT
        .replace("__RESULT__", &result_ps)
        .replace("__ENCODED__", &encoded_inner);

    let output = run_powershell_output(&launcher)?;
    let raw = fs::read(&result_path).unwrap_or_default();
    let _ = fs::remove_file(&result_path);
    let result = String::from_utf8_lossy(&raw)
        .trim_start_matches('\u{feff}')
        .trim()
        .to_string();
    if result == "OK" {
        return Ok(());
    }
    if result == "CANCELLED" {
        return Err("已取消管理员授权。".to_string());
    }
    if let Some(message) = result.strip_prefix("ERR:") {
        return Err(clean_error_text(message));
    }
    Err(system_error_text(&output))
}

/// Stops a process as the current user; if Windows denies access (services and
/// processes owned by another account), asks for elevation through UAC once
/// and retries.
fn kill_process(pid: u32) -> Result<(), String> {
    if pid <= 4 {
        return Err("不能结束系统进程。".to_string());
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

#[tauri::command]
pub async fn ports_list() -> Result<Vec<PortEntry>, String> {
    tauri::async_runtime::spawn_blocking(list_ports)
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn ports_kill(pid: u32) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || kill_process(pid))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_local_ports() {
        let ports = list_ports().expect("list local ports");
        assert!(!ports.is_empty(), "there should be at least one listening port");
        assert!(ports
            .iter()
            .all(|entry| entry.protocol == "TCP" || entry.protocol == "UDP"));
        assert!(ports
            .windows(2)
            .all(|pair| pair[0].port <= pair[1].port));
        println!("listed {} ports, first: {:?}", ports.len(), ports.first());
    }

    #[test]
    fn refuses_to_kill_system_pids() {
        assert!(kill_process(0).is_err());
        assert!(kill_process(4).is_err());
    }

    #[test]
    fn cleans_clixml_error_text() {
        let sample = "#< CLIXML\n<Objs Version=\"1.1.0.1\" xmlns=\"http://schemas.microsoft.com/powershell/2004/04\"><S S=\"Error\">Cannot stop process &quot;mysqld (7456)&quot; because of the following error: Access is denied_x000D__x000A_</S></Objs>";
        let cleaned = clean_error_text(sample);
        assert!(cleaned.contains("Cannot stop process"));
        assert!(cleaned.contains("Access is denied"));
        assert!(!cleaned.contains("CLIXML"));
        assert!(!cleaned.contains("<Objs"));
        assert!(cleaned.chars().count() <= 241);
        assert!(is_access_denied(&cleaned));
        assert!(!is_access_denied("Cannot find a process with the process identifier 999999"));
    }

    #[test]
    fn kills_own_child_process() {
        let mut child = Command::new("cmd")
            .args(["/C", "ping -n 30 127.0.0.1 > nul"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn child process");
        kill_process(child.id()).expect("stop own child process");
        let status = child.wait().expect("wait for killed child");
        assert!(!status.success(), "killed child should not exit successfully");
    }
}
