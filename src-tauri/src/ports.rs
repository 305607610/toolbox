//! Local listening-port inspector and process terminator.
//!
//! Listening TCP sockets and bound UDP endpoints are read through Windows'
//! NetTCPIP module and joined with process names. PowerShell runs with a hidden
//! console; its UTF-8 output is parsed as JSON.

use serde::{Deserialize, Serialize};

use crate::winps::{kill_process, run_powershell};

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
    use crate::winps::{clean_error_text, is_access_denied};
    use std::process::{Command, Stdio};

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
