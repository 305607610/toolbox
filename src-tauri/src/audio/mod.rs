//! 音频工具：识别并解密网易云/QQ 音乐/酷狗/酷我私有格式，再按需转码。

mod ffmpeg;
mod kgm;
mod kwm;
mod ncm;
mod qmc;
mod sniff;

use serde::Serialize;
use std::collections::HashSet;
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::AppHandle;

/// 单个文件的进度回调，参数为 0..=1。
pub type Progress<'a> = dyn FnMut(f64) + 'a;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AudioInfo {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub kind: String,
    pub encrypted: bool,
    pub output_ext: Option<String>,
    pub duration: Option<f64>,
    pub bitrate: Option<u64>,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub note: Option<String>,
    pub error: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AudioProgress {
    pub index: usize,
    pub stage: String,
    pub percent: f64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AudioResult {
    pub index: usize,
    pub path: String,
    pub ok: bool,
    pub output_path: Option<String>,
    pub output_name: Option<String>,
    pub ext: Option<String>,
    pub kind: Option<String>,
    pub error: Option<String>,
}

pub struct DecryptMeta {
    pub ext: String,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub kind: String,
}

pub(crate) fn check_cancel(cancel: &AtomicBool) -> Result<(), String> {
    if cancel.load(Ordering::Relaxed) {
        Err("已取消".to_string())
    } else {
        Ok(())
    }
}

#[derive(Clone, Copy)]
enum Kind {
    Ncm,
    Qmc,
    Kgm,
    Kwm,
    Plain(&'static str),
}

fn read_head(path: &Path, len: usize) -> std::io::Result<Vec<u8>> {
    let mut file = File::open(path)?;
    let mut buffer = vec![0u8; len];
    let read = file.read(&mut buffer)?;
    buffer.truncate(read);
    Ok(buffer)
}

fn detect(path: &Path) -> Result<Kind, String> {
    let head = read_head(path, 64).map_err(|error| format!("无法读取文件：{error}"))?;
    if head.starts_with(b"CTENFDAM") {
        return Ok(Kind::Ncm);
    }
    if head.len() >= 16 {
        let signature = &head[..16];
        if signature == kgm_signature_kgm() || signature == kgm_signature_vpr() {
            return Ok(Kind::Kgm);
        }
    }
    if head.starts_with(b"yeelion-kuwo") {
        return Ok(Kind::Kwm);
    }
    if qmc::looks_like(path) {
        return Ok(Kind::Qmc);
    }
    if let Some(ext) = sniff::audio_format(&head) {
        return Ok(Kind::Plain(ext));
    }

    let ext = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if matches!(
        ext.as_str(),
        "ncm" | "qmc0" | "qmc1" | "qmc2" | "qmc3" | "qmc4" | "qmc6" | "qmc8" | "qmcflac"
            | "qmcogg" | "tkm" | "mflac" | "mflac0" | "mgg" | "mgg1" | "mggl" | "kgm" | "kgma"
            | "vpr" | "kwm"
    ) {
        return Err(format!("无法识别 .{ext} 文件，可能已损坏或来自不受支持的客户端版本"));
    }

    Err("无法识别的音频格式".to_string())
}

fn kgm_signature_kgm() -> &'static [u8] {
    &[
        0x7c, 0xd5, 0x32, 0xeb, 0x86, 0x02, 0x7f, 0x4b, 0xa8, 0xaf, 0xa6, 0x8e, 0x0f, 0xff,
        0x99, 0x14,
    ]
}

fn kgm_signature_vpr() -> &'static [u8] {
    &[
        0x05, 0x28, 0xbc, 0x96, 0xe9, 0xe4, 0x5a, 0x43, 0x91, 0xaa, 0xbd, 0xd0, 0x7a, 0xf5, 0x36,
        0x31,
    ]
}

fn file_name(path: &Path) -> String {
    path.file_name()
        .map(|value| value.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string_lossy().into_owned())
}

fn stem(path: &Path) -> String {
    path.file_stem()
        .map(|value| value.to_string_lossy().into_owned())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "audio".to_string())
}

fn qmc_label(path: &Path) -> String {
    match path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "mflac" | "mflac0" => "QQ 音乐 QMCv2".to_string(),
        "mgg" | "mgg1" | "mggl" => "QQ 音乐 QMCv2".to_string(),
        _ => "QQ 音乐 QMCv1".to_string(),
    }
}

fn inspect_one(app: &AppHandle, path_string: &str) -> AudioInfo {
    let path = Path::new(path_string);
    let name = file_name(path);
    let size = std::fs::metadata(path).map(|meta| meta.len()).unwrap_or(0);

    let mut info = AudioInfo {
        path: path_string.to_string(),
        name,
        size,
        kind: "未知".to_string(),
        encrypted: false,
        output_ext: None,
        duration: None,
        bitrate: None,
        title: None,
        artist: None,
        album: None,
        note: None,
        error: None,
    };

    let detected = match detect(path) {
        Ok(kind) => kind,
        Err(error) => {
            info.kind = path
                .extension()
                .and_then(|value| value.to_str())
                .map(|ext| format!("未知 .{ext}"))
                .unwrap_or_else(|| "未知".to_string());
            info.error = Some(error);
            return info;
        }
    };

    match detected {
        Kind::Ncm => {
            info.kind = "网易云 NCM".to_string();
            info.encrypted = true;
            match ncm::inspect(path) {
                Ok(meta) => {
                    info.output_ext = meta.ext.map(str::to_string);
                    info.duration = meta.duration_ms.map(|value| value as f64 / 1000.0);
                    info.bitrate = meta.bitrate;
                    info.title = meta.title;
                    info.artist = meta.artist;
                    info.album = meta.album;
                }
                Err(error) => info.error = Some(error),
            }
        }
        Kind::Qmc => {
            info.kind = qmc_label(path);
            info.encrypted = true;
            match qmc::inspect(path) {
                Ok(meta) => {
                    info.kind = meta.kind;
                    info.output_ext = meta.ext.map(str::to_string);
                    info.note = meta.note;
                }
                Err(error) => info.error = Some(error),
            }
        }
        Kind::Kgm => {
            info.kind = "酷狗 KGM".to_string();
            info.encrypted = true;
            match kgm::inspect(path) {
                Ok(meta) => {
                    info.kind = meta.kind;
                    info.output_ext = meta.ext.map(str::to_string);
                    info.note = meta.note;
                }
                Err(error) => info.error = Some(error),
            }
        }
        Kind::Kwm => {
            info.kind = "酷我 KWM".to_string();
            info.encrypted = true;
            match kwm::inspect(path) {
                Ok(meta) => info.output_ext = meta.ext.map(str::to_string),
                Err(error) => info.error = Some(error),
            }
        }
        Kind::Plain(ext) => {
            info.kind = "普通音频".to_string();
            info.output_ext = Some(ext.to_string());
            if let Some(probe) = ffmpeg::probe(app, path) {
                info.duration = probe.duration;
                info.bitrate = probe.bitrate;
            }
        }
    }

    info
}

pub fn inspect(app: &AppHandle, paths: &[String]) -> Vec<AudioInfo> {
    paths
        .iter()
        .map(|path| inspect_one(app, path))
        .collect()
}

fn sanitize(value: &str) -> String {
    let mut text = String::with_capacity(value.len());
    for character in value.chars() {
        if character.is_control()
            || matches!(
                character,
                '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*'
            )
        {
            text.push('_');
        } else {
            text.push(character);
        }
    }
    let text = text.trim().trim_end_matches('.').to_string();
    let mut text: String = text.chars().take(120).collect();
    if text.is_empty() {
        text = "audio".to_string();
    }
    let upper = text.to_ascii_uppercase();
    if matches!(
        upper.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "COM1" | "COM2" | "COM3" | "COM4" | "COM5" | "COM6"
            | "COM7" | "COM8" | "COM9" | "LPT1" | "LPT2" | "LPT3" | "LPT4" | "LPT5" | "LPT6"
            | "LPT7" | "LPT8" | "LPT9"
    ) {
        text.insert(0, '_');
    }
    text
}

fn output_base(meta: &DecryptMeta, path: &Path) -> String {
    if let Some(title) = &meta.title {
        if let Some(artist) = &meta.artist {
            return sanitize(&format!("{artist} - {title}"));
        }
        return sanitize(title);
    }
    sanitize(&stem(path))
}

fn unique_name(dir: &Path, base: &str, ext: &str, used: &mut HashSet<String>) -> String {
    let mut name = format!("{base}.{ext}");
    let mut index = 2;
    while used.contains(&name) || dir.join(&name).exists() {
        name = format!("{base} ({index}).{ext}");
        index += 1;
    }
    used.insert(name.clone());
    name
}

fn temp_path(index: usize) -> PathBuf {
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|value| value.as_millis())
        .unwrap_or(0);
    std::env::temp_dir().join(format!(
        "toolbox-audio-{}-{index}-{stamp}.part",
        std::process::id()
    ))
}

fn sniff_file(path: &Path) -> Option<&'static str> {
    read_head(path, 32)
        .ok()
        .and_then(|head| sniff::audio_format(&head))
}

fn finalize_rename(temp: &Path, destination: &Path) -> Result<(), String> {
    if let Some(parent) = destination.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|error| format!("无法创建输出目录：{error}"))?;
    }
    match std::fs::rename(temp, destination) {
        Ok(()) => Ok(()),
        Err(_) => {
            std::fs::copy(temp, destination)
                .map_err(|error| format!("保存输出文件失败：{error}"))?;
            let _ = std::fs::remove_file(temp);
            Ok(())
        }
    }
}

fn transcode_or_copy(
    app: &AppHandle,
    input: &Path,
    destination: &Path,
    format: &str,
    bitrate: Option<u32>,
    tags: &ffmpeg::Tags,
    cancel: &AtomicBool,
    emit: &dyn Fn(AudioProgress),
    index: usize,
) -> Result<(), String> {
    let ffmpeg = ffmpeg::resolve(app)
        .ok_or_else(|| "未找到 ffmpeg，请安装 ffmpeg 或放到 resources/ffmpeg/ffmpeg.exe".to_string())?;
    let duration = ffmpeg::probe(app, input).and_then(|probe| probe.duration);

    emit(AudioProgress {
        index,
        stage: "转码".to_string(),
        percent: 0.0,
    });

    ffmpeg::transcode(
        &ffmpeg,
        input,
        destination,
        format,
        bitrate,
        tags,
        duration,
        cancel,
        &mut |value| {
            emit(AudioProgress {
                index,
                stage: "转码".to_string(),
                percent: value,
            });
        },
    )
}

fn process_one(
    app: &AppHandle,
    index: usize,
    path_string: &str,
    output_dir: &Path,
    format: &str,
    bitrate: Option<u32>,
    used: &mut HashSet<String>,
    cancel: &AtomicBool,
    emit: &dyn Fn(AudioProgress),
) -> Result<(PathBuf, String, String), String> {
    let path = Path::new(path_string);
    let kind = detect(path)?;

    emit(AudioProgress {
        index,
        stage: "准备".to_string(),
        percent: 0.0,
    });

    let mut temp: Option<PathBuf> = None;

    let result = (|| -> Result<(PathBuf, String, String), String> {
        let (meta, source_for_convert): (DecryptMeta, PathBuf) = match kind {
            Kind::Plain(ext) => {
                let meta = DecryptMeta {
                    ext: ext.to_string(),
                    title: None,
                    artist: None,
                    album: None,
                    kind: "普通音频".to_string(),
                };
                (meta, path.to_path_buf())
            }
            Kind::Ncm | Kind::Qmc | Kind::Kgm | Kind::Kwm => {
                let temp_file = temp_path(index);
                temp = Some(temp_file.clone());
                let mut on_progress = |value: f64| {
                    emit(AudioProgress {
                        index,
                        stage: "解密".to_string(),
                        percent: value.clamp(0.0, 1.0),
                    });
                };
                let meta = match kind {
                    Kind::Ncm => ncm::decrypt(path, &temp_file, cancel, &mut on_progress)?,
                    Kind::Qmc => qmc::decrypt(path, &temp_file, cancel, &mut on_progress)?,
                    Kind::Kgm => kgm::decrypt(path, &temp_file, cancel, &mut on_progress)?,
                    Kind::Kwm => kwm::decrypt(path, &temp_file, cancel, &mut on_progress)?,
                    Kind::Plain(_) => unreachable!(),
                };
                let actual_ext = sniff_file(&temp_file)
                    .map(str::to_string)
                    .unwrap_or_else(|| meta.ext.clone());
                let mut meta = meta;
                meta.ext = actual_ext;
                (meta, temp_file)
            }
        };

        let tags = ffmpeg::Tags {
            title: meta.title.clone(),
            artist: meta.artist.clone(),
            album: meta.album.clone(),
        };
        let base = output_base(&meta, path);
        let target_ext = if format == "original" {
            meta.ext.clone()
        } else {
            format.to_string()
        };
        let name = unique_name(output_dir, &base, &target_ext, used);
        let destination = output_dir.join(&name);

        let same_format = format == "original" || format.eq_ignore_ascii_case(&meta.ext);
        if same_format {
            if temp.is_some() {
                // 解密出的音频本身没有标签；用 ffmpeg 无损 copy 一次，把
                // 网易云元数据写成正式标签。没有 ffmpeg 时直接改名。
                let tagged = !matches!(kind, Kind::Plain(_))
                    && tags.title.is_some()
                    && ffmpeg::resolve(app).is_some();
                if tagged {
                    match transcode_or_copy(
                        app,
                        &source_for_convert,
                        &destination,
                        "copy",
                        None,
                        &tags,
                        cancel,
                        emit,
                        index,
                    ) {
                        Ok(()) => {
                            let _ = std::fs::remove_file(&source_for_convert);
                            temp = None;
                        }
                        Err(error) if error == "已取消" => return Err(error),
                        Err(_) => {
                            let _ = std::fs::remove_file(&destination);
                            finalize_rename(&source_for_convert, &destination)?;
                            temp = None;
                        }
                    }
                } else {
                    finalize_rename(&source_for_convert, &destination)?;
                    temp = None;
                }
            } else if source_for_convert != destination {
                std::fs::copy(&source_for_convert, &destination)
                    .map_err(|error| format!("保存输出文件失败：{error}"))?;
            }
        } else {
            transcode_or_copy(
                app,
                &source_for_convert,
                &destination,
                format,
                bitrate,
                &tags,
                cancel,
                emit,
                index,
            )?;
        }

        Ok((destination, target_ext, meta.kind))
    })();

    if let Some(temp_file) = temp {
        let _ = std::fs::remove_file(temp_file);
    }

    result
}

pub fn run_batch(
    app: &AppHandle,
    paths: &[String],
    output_dir: &str,
    format: &str,
    bitrate: Option<u32>,
    cancel: &AtomicBool,
    emit: &dyn Fn(AudioProgress),
) -> Vec<AudioResult> {
    let dir = Path::new(output_dir);
    if let Err(error) = std::fs::create_dir_all(dir) {
        return paths
            .iter()
            .enumerate()
            .map(|(index, path)| AudioResult {
                index,
                path: path.clone(),
                ok: false,
                output_path: None,
                output_name: None,
                ext: None,
                kind: None,
                error: Some(format!("无法创建输出目录：{error}")),
            })
            .collect();
    }

    let mut used = HashSet::new();
    let mut results = Vec::with_capacity(paths.len());
    let mut cancelled = false;

    for (index, path) in paths.iter().enumerate() {
        if cancelled || cancel.load(Ordering::Relaxed) {
            cancelled = true;
            results.push(AudioResult {
                index,
                path: path.clone(),
                ok: false,
                output_path: None,
                output_name: None,
                ext: None,
                kind: None,
                error: Some("已取消".to_string()),
            });
            continue;
        }

        match process_one(
            app,
            index,
            path,
            dir,
            format,
            bitrate,
            &mut used,
            cancel,
            emit,
        ) {
            Ok((destination, ext, kind)) => {
                emit(AudioProgress {
                    index,
                    stage: "完成".to_string(),
                    percent: 1.0,
                });
                results.push(AudioResult {
                    index,
                    path: path.clone(),
                    ok: true,
                    output_path: Some(destination.to_string_lossy().into_owned()),
                    output_name: destination
                        .file_name()
                        .map(|value| value.to_string_lossy().into_owned()),
                    ext: Some(ext),
                    kind: Some(kind),
                    error: None,
                });
            }
            Err(error) => {
                if error == "已取消" {
                    cancelled = true;
                }
                results.push(AudioResult {
                    index,
                    path: path.clone(),
                    ok: false,
                    output_path: None,
                    output_name: None,
                    ext: None,
                    kind: None,
                    error: Some(error),
                });
            }
        }
    }

    results
}

/// 给前端识别结果用的辅助函数：把路径列表去重。
pub fn dedupe_paths(paths: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    paths
        .into_iter()
        .filter(|path| seen.insert(path.to_ascii_lowercase()))
        .collect()
}