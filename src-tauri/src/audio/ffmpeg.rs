//! 调用外部 ffmpeg/ffprobe。优先使用随包资源，其次 PATH。

use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use tauri::Manager;

#[derive(Default, Clone)]
pub struct Tags {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
}

#[derive(Default, Clone)]
pub struct Probe {
    pub duration: Option<f64>,
    pub bitrate: Option<u64>,
    pub sample_rate: Option<u32>,
    pub channels: Option<u32>,
}

fn find_in_path(name: &str) -> Option<PathBuf> {
    let paths = std::env::var_os("PATH")?;
    std::env::split_paths(&paths)
        .map(|dir| dir.join(name))
        .find(|candidate| candidate.is_file())
}

fn candidates(app: &tauri::AppHandle, name: &str) -> Vec<PathBuf> {
    let mut list = Vec::new();

    if let Ok(value) = std::env::var("TOOLBOX_FFMPEG_DIR") {
        list.push(PathBuf::from(value).join(name));
    }
    if let Ok(value) = std::env::var("TOOLBOX_FFMPEG") {
        let path = PathBuf::from(value);
        if name == "ffmpeg.exe" {
            list.push(path);
        } else if let Some(parent) = path.parent() {
            list.push(parent.join(name));
        }
    }

    if let Ok(dir) = app.path().resource_dir() {
        list.push(dir.join("resources").join("ffmpeg").join(name));
        list.push(dir.join("ffmpeg").join(name));
        list.push(dir.join(name));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            list.push(parent.join("resources").join("ffmpeg").join(name));
            list.push(parent.join(name));
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        list.push(cwd.join("src-tauri").join("resources").join("ffmpeg").join(name));
        list.push(cwd.join("resources").join("ffmpeg").join(name));
    }

    list.into_iter().filter(|path| path.is_file()).collect()
}

pub fn resolve(app: &tauri::AppHandle) -> Option<PathBuf> {
    candidates(app, "ffmpeg.exe")
        .into_iter()
        .next()
        .or_else(|| find_in_path("ffmpeg.exe"))
        .or_else(|| find_in_path("ffmpeg"))
}

fn resolve_ffprobe(app: &tauri::AppHandle) -> Option<PathBuf> {
    candidates(app, "ffprobe.exe")
        .into_iter()
        .next()
        .or_else(|| find_in_path("ffprobe.exe"))
        .or_else(|| find_in_path("ffprobe"))
}

fn hidden(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
}

pub fn probe(app: &tauri::AppHandle, path: &Path) -> Option<Probe> {
    let ffprobe = resolve_ffprobe(app)?;
    let mut command = Command::new(ffprobe);
    command.args([
        "-v",
        "error",
        "-select_streams",
        "a:0",
        "-show_entries",
        "format=duration,bit_rate:stream=sample_rate,channels",
        "-of",
        "default=nokey=0:noprint_wrappers=1",
    ]);
    command.arg(path);
    command.stdin(Stdio::null());
    command.stdout(Stdio::piped());
    command.stderr(Stdio::null());
    hidden(&mut command);

    let output = command.output().ok()?;
    if !output.status.success() {
        return None;
    }

    let text = String::from_utf8_lossy(&output.stdout);
    let mut result = Probe::default();
    for line in text.lines() {
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        match key.trim() {
            "duration" => result.duration = value.trim().parse::<f64>().ok(),
            "bit_rate" => result.bitrate = value.trim().parse::<u64>().ok(),
            "sample_rate" => result.sample_rate = value.trim().parse::<u32>().ok(),
            "channels" => result.channels = value.trim().parse::<u32>().ok(),
            _ => {}
        }
    }
    Some(result)
}

fn codec_args(format: &str, bitrate: Option<u32>) -> Option<Vec<String>> {
    let bitrate = bitrate.unwrap_or(match format {
        "mp3" | "m4a" => 320,
        "opus" => 160,
        _ => 0,
    });

    let args: Vec<String> = match format {
        "mp3" => vec![
            "-c:a".into(),
            "libmp3lame".into(),
            "-b:a".into(),
            format!("{bitrate}k"),
        ],
        "flac" => vec![
            "-c:a".into(),
            "flac".into(),
            "-compression_level".into(),
            "8".into(),
        ],
        "wav" => vec!["-c:a".into(), "pcm_s16le".into()],
        "m4a" => vec![
            "-c:a".into(),
            "aac".into(),
            "-b:a".into(),
            format!("{bitrate}k"),
        ],
        "ogg" => vec!["-c:a".into(), "libvorbis".into(), "-q:a".into(), "6".into()],
        "opus" => vec![
            "-c:a".into(),
            "libopus".into(),
            "-b:a".into(),
            format!("{bitrate}k"),
        ],
        "copy" => vec!["-c:a".into(), "copy".into()],
        _ => return None,
    };
    Some(args)
}

fn kill_quietly(child: &mut Child) {
    let _ = child.kill();
    let _ = child.wait();
}

pub fn transcode(
    ffmpeg: &Path,
    input: &Path,
    output: &Path,
    format: &str,
    bitrate: Option<u32>,
    tags: &Tags,
    duration: Option<f64>,
    cancel: &AtomicBool,
    progress: &mut super::Progress,
) -> Result<(), String> {
    let codec = codec_args(format, bitrate).ok_or_else(|| format!("不支持的输出格式：{format}"))?;

    let mut command = Command::new(ffmpeg);
    command.args([
        "-hide_banner",
        "-nostdin",
        "-y",
        "-loglevel",
        "error",
        "-i",
    ]);
    command.arg(input);
    command.args(["-map", "0:a:0", "-vn", "-map_metadata", "0"]);
    command.args(&codec);

    if let Some(title) = &tags.title {
        command.arg("-metadata").arg(format!("title={title}"));
    }
    if let Some(artist) = &tags.artist {
        command.arg("-metadata").arg(format!("artist={artist}"));
    }
    if let Some(album) = &tags.album {
        command.arg("-metadata").arg(format!("album={album}"));
    }

    command.args(["-progress", "pipe:1", "-nostats"]);
    command.arg(output);
    command.stdin(Stdio::null());
    command.stdout(Stdio::piped());
    command.stderr(Stdio::piped());
    hidden(&mut command);

    let mut child = command
        .spawn()
        .map_err(|error| format!("无法启动 ffmpeg：{error}"))?;

    let stderr = child.stderr.take();
    let (stderr_tx, stderr_rx) = mpsc::channel::<String>();
    let stderr_thread = std::thread::spawn(move || {
        let mut text = String::new();
        if let Some(stderr) = stderr {
            let mut reader = BufReader::new(stderr);
            let mut buffer = [0u8; 4096];
            loop {
                match reader.read(&mut buffer) {
                    Ok(0) | Err(_) => break,
                    Ok(read) => {
                        if text.len() < 16 * 1024 {
                            text.push_str(&String::from_utf8_lossy(&buffer[..read]));
                        }
                    }
                }
            }
        }
        let _ = stderr_tx.send(text);
    });

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "无法读取 ffmpeg 进度".to_string())?;
    let reader = BufReader::new(stdout);

    for line in reader.lines() {
        if cancel.load(Ordering::Relaxed) {
            kill_quietly(&mut child);
            let _ = stderr_thread.join();
            let _ = std::fs::remove_file(output);
            return Err("已取消".to_string());
        }
        let Ok(line) = line else {
            break;
        };
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        if key == "out_time_us" || key == "out_time_ms" {
            if let (Ok(micros), Some(total)) = (value.trim().parse::<f64>(), duration) {
                if total > 0.0 {
                    progress((micros / 1_000_000.0 / total).clamp(0.0, 1.0));
                }
            }
        } else if key == "progress" && value.trim() == "end" {
            progress(1.0);
        }
    }

    let status = child.wait().map_err(|error| format!("等待 ffmpeg 失败：{error}"))?;
    let stderr_text = stderr_rx.recv().unwrap_or_default();
    let _ = stderr_thread.join();

    if cancel.load(Ordering::Relaxed) {
        let _ = std::fs::remove_file(output);
        return Err("已取消".to_string());
    }

    if !status.success() {
        let _ = std::fs::remove_file(output);
        let detail = stderr_text.trim();
        let detail = if detail.len() > 900 {
            &detail[detail.len() - 900..]
        } else {
            detail
        };
        return Err(if detail.is_empty() {
            "ffmpeg 转码失败".to_string()
        } else {
            format!("ffmpeg 转码失败：{detail}")
        });
    }

    progress(1.0);
    Ok(())
}


