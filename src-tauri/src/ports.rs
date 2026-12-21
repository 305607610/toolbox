//! Local listening-port inspector and process terminator.
//!
//! Listening TCP sockets and bound UDP endpoints are read through Windows'
//! NetTCPIP module and joined with process names. PowerShell runs with a hidden
//! console; its UTF-8 output is parsed as JSON.

use std::process::Command;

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

fn run_powershell(script: &str) -> Result<String, String> {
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
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let output = command
        .output()
        .map_err(|error| format!("无法启动系统命令：{error}"))?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        if stderr.is_empty() {
            Err(format!(
                "系统命令执行失败（退出码 {}）",
                output.status.code().unwrap_or(-1)
            ))
        } else {
            Err(format!("系统命令执行失败：{stderr}"))
        }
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

fn kill_process(pid: u32) -> Result<(), String> {
    if pid <= 4 {
        return Err("不能结束系统进程。".to_string());
    }
    let script = format!(
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n$ErrorActionPreference = 'Stop'\ntry {{\n  Stop-Process -Id {pid} -Force -ErrorAction Stop\n  exit 0\n}} catch {{\n  [Console]::Error.WriteLine($_.Exception.Message)\n  exit 1\n}}"
    );
    run_powershell(&script)?;
    Ok(())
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
}
