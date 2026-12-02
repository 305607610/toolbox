//! 网易云音乐 `.ncm` 容器。
//!
//! 文件结构：魔数 + 2 字节填充 + AES 密钥块 + AES 元数据块 + 9 字节
//! CRC/间隔 + 封面 + 加密音频。音频是标准 MP3/FLAC，用 256 字节循环
//! 密钥流异或。

use super::{check_cancel, sniff, DecryptMeta, Progress};
use aes::Aes128;
use aes::cipher::{Array, BlockCipherDecrypt, KeyInit};
use base64::Engine;
use serde_json::Value;
use std::fs::File;
use std::io::{BufReader, BufWriter, Read, Seek, SeekFrom, Write};
use std::path::Path;
use std::sync::atomic::AtomicBool;

const MAGIC: &[u8] = b"CTENFDAM";
const CORE_KEY: [u8; 16] = *b"hzHRAmso5kInbaxW";
const META_KEY: [u8; 16] = [
    0x23, 0x31, 0x34, 0x6c, 0x6a, 0x6b, 0x5f, 0x21, 0x5c, 0x5d, 0x26, 0x30, 0x55, 0x3c, 0x27,
    0x28,
];
const CHUNK: usize = 1 << 20;

pub struct NcmInfo {
    pub ext: Option<&'static str>,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub duration_ms: Option<u64>,
    pub bitrate: Option<u64>,
}

struct Meta {
    title: Option<String>,
    artist: Option<String>,
    album: Option<String>,
    duration_ms: Option<u64>,
    bitrate: Option<u64>,
    format: Option<String>,
}

struct Parsed {
    mask: [u8; 256],
    meta: Meta,
    audio_offset: u64,
    audio_len: u64,
    ext: Option<&'static str>,
}

fn read_u32<R: Read>(reader: &mut R) -> Result<usize, String> {
    let mut buf = [0u8; 4];
    reader
        .read_exact(&mut buf)
        .map_err(|_| "NCM 文件头不完整".to_string())?;
    Ok(u32::from_le_bytes(buf) as usize)
}

fn aes_ecb_decrypt(key: &[u8; 16], data: &[u8]) -> Result<Vec<u8>, String> {
    if data.is_empty() || data.len() % 16 != 0 {
        return Err("NCM 加密块长度异常".to_string());
    }

    let cipher = Aes128::new(&Array::from(*key));
    let mut out = Vec::with_capacity(data.len());
    for chunk in data.chunks_exact(16) {
        let mut block = Array::from(<[u8; 16]>::try_from(chunk).unwrap());
        cipher.decrypt_block(&mut block);
        out.extend_from_slice(block.as_slice());
    }

    // PKCS#7 去填充；只有尾部确实是一组合法填充时才裁掉。
    if let Some(&pad) = out.last() {
        let pad = pad as usize;
        if (1..=16).contains(&pad)
            && pad <= out.len()
            && out[out.len() - pad..].iter().all(|&b| b as usize == pad)
        {
            out.truncate(out.len() - pad);
        }
    }

    Ok(out)
}

fn build_mask(key: &[u8]) -> Result<[u8; 256], String> {
    if key.is_empty() {
        return Err("NCM 密钥为空".to_string());
    }

    let mut boxed = [0u8; 256];
    for (i, value) in boxed.iter_mut().enumerate() {
        *value = i as u8;
    }

    let mut last = 0u8;
    for i in 0..256usize {
        let swap = boxed[i];
        last = swap.wrapping_add(last).wrapping_add(key[i % key.len()]);
        boxed[i] = boxed[last as usize];
        boxed[last as usize] = swap;
    }

    let mut mask = [0u8; 256];
    for (i, value) in mask.iter_mut().enumerate() {
        let j = (i as u8).wrapping_add(1);
        let a = boxed[j as usize];
        let b = boxed[a.wrapping_add(j) as usize];
        *value = boxed[a.wrapping_add(b) as usize];
    }

    Ok(mask)
}

fn artist_from_json(value: &Value) -> Option<String> {
    let items = value.as_array()?;
    let mut names = Vec::new();
    for item in items {
        let name = item
            .as_array()
            .and_then(|parts| parts.first())
            .and_then(Value::as_str)
            .or_else(|| item.as_str());
        if let Some(name) = name {
            if !name.is_empty() {
                names.push(name.to_string());
            }
        }
    }
    if names.is_empty() {
        None
    } else {
        Some(names.join("/"))
    }
}

fn parse_meta(chunk: &[u8]) -> Option<Meta> {
    // 明文形如 `163 key(Don't modify):<base64>`，前缀里没有冒号。
    let colon = chunk.iter().position(|&b| b == b':')?;
    let encoded = std::str::from_utf8(&chunk[colon + 1..]).ok()?.trim_matches('\0');
    let decoded = base64::engine::general_purpose::STANDARD
        .decode(encoded.trim())
        .ok()?;
    let plain = aes_ecb_decrypt(&META_KEY, &decoded).ok()?;

    let text = String::from_utf8_lossy(&plain);
    let text = text.strip_prefix("music:").unwrap_or(&text).trim_matches('\0');
    let value: Value = serde_json::from_str(text).ok()?;
    let value = if value.get("musicName").is_some() {
        value
    } else {
        value.get("mainMusic").cloned()?
    };

    Some(Meta {
        title: value
            .get("musicName")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_string),
        artist: value.get("artist").and_then(artist_from_json),
        album: value
            .get("album")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_string),
        duration_ms: value.get("duration").and_then(Value::as_u64),
        bitrate: value.get("bitrate").and_then(Value::as_u64),
        format: value
            .get("format")
            .and_then(Value::as_str)
            .map(|s| s.to_ascii_lowercase()),
    })
}

fn parse(path: &Path) -> Result<Parsed, String> {
    let file = File::open(path).map_err(|error| format!("无法打开文件：{error}"))?;
    let file_size = file
        .metadata()
        .map_err(|error| format!("无法读取文件信息：{error}"))?
        .len();
    let mut reader = BufReader::with_capacity(64 * 1024, file);

    let mut magic = [0u8; 8];
    reader
        .read_exact(&mut magic)
        .map_err(|_| "NCM 文件头不完整".to_string())?;
    if magic != MAGIC {
        return Err("不是网易云 NCM 文件".to_string());
    }

    let mut gap = [0u8; 2];
    reader
        .read_exact(&mut gap)
        .map_err(|_| "NCM 文件头不完整".to_string())?;

    let key_len = read_u32(&mut reader)?;
    if key_len == 0 || key_len > 1 << 20 {
        return Err("NCM 密钥块长度异常".to_string());
    }
    let mut key_chunk = vec![0u8; key_len];
    reader
        .read_exact(&mut key_chunk)
        .map_err(|_| "NCM 密钥块不完整".to_string())?;
    for byte in &mut key_chunk {
        *byte ^= 0x64;
    }

    let key_plain = aes_ecb_decrypt(&CORE_KEY, &key_chunk)?;
    if key_plain.len() <= 17 {
        return Err("NCM 密钥无效".to_string());
    }
    let mask = build_mask(&key_plain[17..])?;

    let meta_len = read_u32(&mut reader)?;
    let meta = if meta_len == 0 {
        Meta {
            title: None,
            artist: None,
            album: None,
            duration_ms: None,
            bitrate: None,
            format: None,
        }
    } else {
        if meta_len > 16 << 20 {
            return Err("NCM 元数据块长度异常".to_string());
        }
        let mut chunk = vec![0u8; meta_len];
        reader
            .read_exact(&mut chunk)
            .map_err(|_| "NCM 元数据不完整".to_string())?;
        for byte in &mut chunk {
            *byte ^= 0x63;
        }
        parse_meta(&chunk).unwrap_or(Meta {
            title: None,
            artist: None,
            album: None,
            duration_ms: None,
            bitrate: None,
            format: None,
        })
    };

    // CRC(4) + 间隔(5)
    let mut skip = [0u8; 9];
    reader
        .read_exact(&mut skip)
        .map_err(|_| "NCM 封面信息不完整".to_string())?;

    let cover_len = read_u32(&mut reader)?;
    if cover_len > 100 << 20 || cover_len as u64 + 16 > file_size {
        return Err("NCM 封面长度异常".to_string());
    }
    if cover_len > 0 {
        reader
            .seek(SeekFrom::Current(cover_len as i64))
            .map_err(|_| "NCM 封面读取失败".to_string())?;
    }

    let audio_offset = reader
        .stream_position()
        .map_err(|_| "无法定位 NCM 音频".to_string())?;
    if audio_offset >= file_size {
        return Err("NCM 文件缺少音频数据".to_string());
    }
    let audio_len = file_size - audio_offset;

    let mut probe = [0u8; 16];
    let read = reader
        .read(&mut probe)
        .map_err(|_| "NCM 音频读取失败".to_string())?;
    for (index, byte) in probe[..read].iter_mut().enumerate() {
        *byte ^= mask[index & 0xff];
    }
    let ext = sniff::audio_format(&probe[..read]).or_else(|| {
        meta.format
            .as_deref()
            .and_then(|format| sniff::normalize_ext(format))
    });

    Ok(Parsed {
        mask,
        meta,
        audio_offset,
        audio_len,
        ext,
    })
}

pub fn inspect(path: &Path) -> Result<NcmInfo, String> {
    let parsed = parse(path)?;
    Ok(NcmInfo {
        ext: parsed.ext,
        title: parsed.meta.title,
        artist: parsed.meta.artist,
        album: parsed.meta.album,
        duration_ms: parsed.meta.duration_ms,
        bitrate: parsed.meta.bitrate,
    })
}

pub fn decrypt(
    path: &Path,
    output: &Path,
    cancel: &AtomicBool,
    progress: &mut Progress<'_>,
) -> Result<DecryptMeta, String> {
    let parsed = parse(path)?;

    let mut input = BufReader::with_capacity(
        CHUNK,
        File::open(path).map_err(|error| format!("无法打开文件：{error}"))?,
    );
    input
        .seek(SeekFrom::Start(parsed.audio_offset))
        .map_err(|_| "无法定位 NCM 音频".to_string())?;
    let mut output_file =
        BufWriter::new(File::create(output).map_err(|error| format!("无法写入输出文件：{error}"))?);

    let mut buffer = vec![0u8; CHUNK];
    let mut position: u64 = 0;
    loop {
        check_cancel(cancel)?;
        let read = input
            .read(&mut buffer)
            .map_err(|error| format!("读取 NCM 失败：{error}"))?;
        if read == 0 {
            break;
        }
        for (index, byte) in buffer[..read].iter_mut().enumerate() {
            *byte ^= parsed.mask[((position + index as u64) & 0xff) as usize];
        }
        output_file
            .write_all(&buffer[..read])
            .map_err(|error| format!("写入解码结果失败：{error}"))?;
        position += read as u64;
        progress((position as f64 / parsed.audio_len as f64).min(1.0));
    }
    output_file
        .flush()
        .map_err(|error| format!("写入解码结果失败：{error}"))?;

    Ok(DecryptMeta {
        ext: parsed.ext.unwrap_or("mp3").to_string(),
        title: parsed.meta.title,
        artist: parsed.meta.artist,
        album: parsed.meta.album,
        kind: "网易云 NCM".to_string(),
    })
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "需要真实 NCM 样本，通过 TOOLBOX_NCM_SAMPLE 指定"]
    fn decrypts_real_sample() {
        let sample = std::env::var("TOOLBOX_NCM_SAMPLE").expect("TOOLBOX_NCM_SAMPLE");
        let info = inspect(Path::new(&sample)).expect("inspect");
        let output = std::env::temp_dir().join(format!(
            "toolbox-ncm-test-{}.out",
            std::process::id()
        ));
        let cancel = AtomicBool::new(false);
        let meta = decrypt(Path::new(&sample), &output, &cancel, &mut |_| {}).expect("decrypt");

        let mut file = File::open(&output).expect("open output");
        let mut head = [0u8; 16];
        file.read_exact(&mut head).expect("read head");
        assert!(
            head.starts_with(b"ID3") || head.starts_with(b"fLaC") || head[0] == 0xff,
            "unexpected output head: {head:?}"
        );
        println!(
            "kind={}, ext={:?}, title={:?}, artist={:?}, album={:?}, bytes={}",
            meta.kind,
            info.ext,
            meta.title,
            meta.artist,
            meta.album,
            std::fs::metadata(&output).map(|m| m.len()).unwrap_or(0)
        );
        let _ = std::fs::remove_file(output);
    }
}
