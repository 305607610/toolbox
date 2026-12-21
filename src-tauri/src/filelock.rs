//! Inspects Windows file/directory locks using the Restart Manager API and terminates locking processes.

use std::collections::{HashMap, HashSet, VecDeque};
use std::ffi::c_void;
use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use windows_sys::Win32::Foundation::{
    CloseHandle, ERROR_MORE_DATA, ERROR_SUCCESS,
};
use windows_sys::Win32::Storage::FileSystem::GetFullPathNameW;
use windows_sys::Win32::System::RestartManager::{
    CCH_RM_SESSION_KEY, RM_PROCESS_INFO, RmConsole, RmCritical, RmEndSession, RmExplorer,
    RmGetList, RmMainWindow, RmOtherWindow, RmRegisterResources, RmService, RmStartSession,
};
use windows_sys::Win32::System::Threading::{
    OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
};

use crate::winps::kill_process;

const MAX_SCAN_FILES: usize = 1000;
const REGISTER_CHUNK_SIZE: usize = 256;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileLockEntry {
    pub pid: u32,
    pub app_name: String,
    pub process_name: String,
    pub executable_path: String,
    pub kind: String,
    pub service_name: String,
    pub can_kill: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileLockReport {
    pub target_path: String,
    pub is_dir: bool,
    pub scanned_files: usize,
    pub truncated: bool,
    pub entries: Vec<FileLockEntry>,
}

struct RmSessionGuard(u32);

impl Drop for RmSessionGuard {
    fn drop(&mut self) {
        if self.0 != 0 {
            unsafe {
                let _ = RmEndSession(self.0);
            }
        }
    }
}

struct HandleGuard(*mut c_void);

impl Drop for HandleGuard {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }
}

fn to_wide_null(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

fn wide_buf_to_string(buf: &[u16]) -> String {
    let end = buf.iter().position(|&unit| unit == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..end]).trim().to_string()
}

fn strip_surrounding_quotes(raw: &str) -> &str {
    let trimmed = raw.trim();
    if trimmed.len() >= 2 && trimmed.starts_with('"') && trimmed.ends_with('"') {
        &trimmed[1..trimmed.len() - 1]
    } else {
        trimmed
    }
}

fn normalize_target_path(raw: &str) -> Result<PathBuf, String> {
    let cleaned = strip_surrounding_quotes(raw).trim();
    if cleaned.is_empty() {
        return Err("请先选择或输入文件、文件夹路径。".to_string());
    }
    let wide = to_wide_null(cleaned);
    let needed = unsafe { GetFullPathNameW(wide.as_ptr(), 0, std::ptr::null_mut(), std::ptr::null_mut()) };
    if needed == 0 {
        return Ok(PathBuf::from(cleaned));
    }
    let mut buffer = vec![0u16; needed as usize];
    let written = unsafe {
        GetFullPathNameW(
            wide.as_ptr(),
            needed,
            buffer.as_mut_ptr(),
            std::ptr::null_mut(),
        )
    };
    if written == 0 || written as usize >= buffer.len() {
        return Ok(PathBuf::from(cleaned));
    }
    let full = String::from_utf16_lossy(&buffer[..written as usize]);
    let trimmed = full.strip_prefix(r"\\?\").unwrap_or(&full);
    Ok(PathBuf::from(trimmed))
}

fn collect_targets(target: &Path, is_dir: bool) -> (Vec<String>, usize, bool) {
    let target_str = target.to_string_lossy().into_owned();
    if !is_dir {
        return (vec![target_str], 1, false);
    }

    let mut files = Vec::new();
    let mut queue = VecDeque::new();
    let mut truncated = false;
    queue.push_back(target.to_path_buf());

    while let Some(dir) = queue.pop_front() {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            if file_type.is_symlink() {
                continue;
            }
            let path = entry.path();
            if file_type.is_dir() {
                queue.push_back(path);
            } else if file_type.is_file() {
                if files.len() >= MAX_SCAN_FILES {
                    truncated = true;
                    break;
                }
                files.push(path.to_string_lossy().into_owned());
            }
        }
        if truncated {
            break;
        }
    }

    let scanned_files = files.len();
    let mut resources = Vec::with_capacity(files.len() + 1);
    resources.push(target_str);
    resources.extend(files);
    (resources, scanned_files, truncated)
}

fn query_process_image_path(pid: u32) -> String {
    if pid <= 4 {
        return String::new();
    }
    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if handle.is_null() {
        return String::new();
    }
    let _guard = HandleGuard(handle);
    let mut buf = vec![0u16; 1024];
    let mut size = buf.len() as u32;
    let ok = unsafe { QueryFullProcessImageNameW(handle, 0, buf.as_mut_ptr(), &mut size) };
    if ok == 0 || size == 0 {
        return String::new();
    }
    String::from_utf16_lossy(&buf[..size as usize])
}

fn kind_label(app_type: i32) -> &'static str {
    if app_type == RmMainWindow || app_type == RmOtherWindow {
        "应用"
    } else if app_type == RmService {
        "服务"
    } else if app_type == RmExplorer {
        "资源管理器"
    } else if app_type == RmConsole {
        "控制台"
    } else if app_type == RmCritical {
        "系统关键"
    } else {
        "进程"
    }
}

fn register_resources(session: u32, paths: &[String]) -> Result<(), String> {
    for chunk in paths.chunks(REGISTER_CHUNK_SIZE) {
        let wide_storage: Vec<Vec<u16>> = chunk.iter().map(|item| to_wide_null(item)).collect();
        let ptrs: Vec<*const u16> = wide_storage.iter().map(|item| item.as_ptr()).collect();
        let status = unsafe {
            RmRegisterResources(
                session,
                ptrs.len() as u32,
                ptrs.as_ptr(),
                0,
                std::ptr::null(),
                0,
                std::ptr::null(),
            )
        };
        if status != ERROR_SUCCESS {
            return Err(format!("注册占用检查资源失败（错误码 {status}）。"));
        }
    }
    Ok(())
}

fn list_locking_processes(resources: &[String]) -> Result<Vec<FileLockEntry>, String> {
    let mut session: u32 = 0;
    let mut session_key = [0u16; (CCH_RM_SESSION_KEY as usize) + 1];
    let start_status = unsafe { RmStartSession(&mut session, 0, session_key.as_mut_ptr()) };
    if start_status != ERROR_SUCCESS {
        if start_status == 5 || start_status == 29 {
            return Err(format!("无法启动占用检测会话（系统拒绝写入会话信息，错误码 {start_status}）。"));
        }
        return Err(format!("无法启动占用检测会话（错误码 {start_status}）。"));
    }
    let _session_guard = RmSessionGuard(session);

    register_resources(session, resources)?;

    let mut needed: u32 = 0;
    let mut count: u32;
    let mut reboot_reasons: u32 = 0;
    let mut list: Vec<RM_PROCESS_INFO> = Vec::new();

    for _ in 0..8 {
        count = list.len() as u32;
        let ptr = if list.is_empty() {
            std::ptr::null_mut()
        } else {
            list.as_mut_ptr()
        };
        let status = unsafe {
            RmGetList(
                session,
                &mut needed,
                &mut count,
                ptr,
                &mut reboot_reasons,
            )
        };
        if status == ERROR_SUCCESS {
            list.truncate(count as usize);
            break;
        }
        if status == ERROR_MORE_DATA {
            list.resize(needed as usize, RM_PROCESS_INFO::default());
            continue;
        }
        return Err(format!("读取文件占用进程失败（错误码 {status}）。"));
    }

    let self_pid = std::process::id();
    let mut seen: HashSet<u32> = HashSet::new();
    let mut exe_cache: HashMap<u32, String> = HashMap::new();
    let mut entries = Vec::new();

    for info in list {
        let pid = info.Process.dwProcessId;
        if !seen.insert(pid) {
            continue;
        }
        let executable_path = exe_cache
            .entry(pid)
            .or_insert_with(|| query_process_image_path(pid))
            .clone();
        let process_name = Path::new(&executable_path)
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("")
            .to_string();
        let raw_app = wide_buf_to_string(&info.strAppName);
        let app_name = if !raw_app.is_empty() {
            raw_app
        } else if !process_name.is_empty() {
            process_name.clone()
        } else {
            format!("PID {pid}")
        };
        let service_name = wide_buf_to_string(&info.strServiceShortName);
        let can_kill = pid > 4 && pid != self_pid && info.ApplicationType != RmCritical;

        entries.push(FileLockEntry {
            pid,
            app_name,
            process_name,
            executable_path,
            kind: kind_label(info.ApplicationType).to_string(),
            service_name,
            can_kill,
        });
    }

    entries.sort_by(|left, right| {
        right
            .can_kill
            .cmp(&left.can_kill)
            .then_with(|| left.app_name.to_lowercase().cmp(&right.app_name.to_lowercase()))
            .then_with(|| left.pid.cmp(&right.pid))
    });

    Ok(entries)
}

pub fn inspect_path(raw_path: &str) -> Result<FileLockReport, String> {
    let target = normalize_target_path(raw_path)?;
    let meta = fs::symlink_metadata(&target)
        .map_err(|_| "找不到指定的文件或文件夹。".to_string())?;
    let is_dir = meta.is_dir();
    let (resources, scanned_files, truncated) = collect_targets(&target, is_dir);
    let entries = list_locking_processes(&resources)?;

    Ok(FileLockReport {
        target_path: target.to_string_lossy().into_owned(),
        is_dir,
        scanned_files,
        truncated,
        entries,
    })
}

#[tauri::command]
pub async fn filelock_inspect(path: String) -> Result<FileLockReport, String> {
    tauri::async_runtime::spawn_blocking(move || inspect_path(&path))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn filelock_kill(pid: u32) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || kill_process(pid))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn unique_temp_dir(name: &str) -> PathBuf {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|v| v.as_nanos())
            .unwrap_or_default();
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join("test-tmp")
            .join(format!("dingdang-filelock-{name}-{}-{stamp}", std::process::id()));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn normalizes_quoted_paths_without_verbatim_prefix() {
        let dir = unique_temp_dir("norm");
        let file = dir.join("sample.txt");
        fs::write(&file, b"ok").expect("write sample");

        let quoted = format!("  \"{}\"  ", file.display());
        let normalized = normalize_target_path(&quoted).expect("normalize");
        assert_eq!(normalized, file);
        assert!(!normalized.to_string_lossy().starts_with(r"\\?\"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn collects_single_and_nested_directory_targets() {
        let dir = unique_temp_dir("collect");
        let sub = dir.join("nested");
        fs::create_dir_all(&sub).expect("create nested");
        let a = dir.join("a.txt");
        let b = sub.join("b.bin");
        fs::write(&a, b"a").expect("write a");
        fs::write(&b, b"b").expect("write b");

        let (single, count_single, trunc_single) = collect_targets(&a, false);
        assert_eq!(single.len(), 1);
        assert_eq!(count_single, 1);
        assert!(!trunc_single);

        let (many, count_many, trunc_many) = collect_targets(&dir, true);
        assert_eq!(count_many, 2);
        assert!(!trunc_many);
        assert!(many.contains(&dir.to_string_lossy().into_owned()));
        assert!(many.contains(&a.to_string_lossy().into_owned()));
        assert!(many.contains(&b.to_string_lossy().into_owned()));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn maps_restart_manager_app_kinds_and_rejects_missing() {
        assert_eq!(kind_label(RmMainWindow), "应用");
        assert_eq!(kind_label(RmService), "服务");
        assert_eq!(kind_label(RmExplorer), "资源管理器");
        assert_eq!(kind_label(RmConsole), "控制台");
        assert_eq!(kind_label(RmCritical), "系统关键");

        let missing = std::env::temp_dir().join("dingdang-filelock-missing-999999.txt");
        assert!(inspect_path(&missing.to_string_lossy()).is_err());
    }
}
