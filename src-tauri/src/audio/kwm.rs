//! 酷我音乐 `.kwm`。
//!
//! 文件头 0x400 字节，头部里带一个十进制种子；种子字符串与固定根密钥
//! 异或得到 32 字节掩码，音频从 0x400 开始按 32 字节循环异或。

use super::{check_cancel, sniff, DecryptMeta, Progress};
use std::fs::File;
use std::io::{BufReader, BufWriter, Read, Seek, SeekFrom, Write};
use std::path::Path;
use std::sync::atomic::AtomicBool;

const CHUNK: usize = 1 << 20;
const MAGIC: &[u8] = b"yeelion-kuwo";
const ROOT: &[u8; 32] = b"MoOtOiTvINGwd2E6n0E1i7L5t2IoOoNk";
const AUDIO_OFFSET: u64 = 0x400;

pub struct KwmInfo {
    pub ext: Option<&'static str>,
}

struct Parsed {
    mask: [u8; 32],
    audio_len: u64,
    ext: Option<&'static str>,
}

fn read_at(file: &mut File, offset: u64, len: usize) -> Result<Vec<u8>, String> {
    let mut buffer = vec![0u8; len];
    file.seek(SeekFrom::Start(offset))
        .map_err(|_| "无法定位 KWM 数据".to_string())?;
    file.read_exact(&mut buffer)
        .map_err(|_| "KWM 文件不完整".to_string())?;
    Ok(buffer)
}

fn parse(path: &Path) -> Result<Parsed, String> {
    let mut file = File::open(path).map_err(|error| format!("无法打开文件：{error}"))?;
    let size = file
        .metadata()
        .map_err(|error| format!("无法读取文件信息：{error}"))?
        .len();
    if size <= AUDIO_OFFSET + 16 {
        return Err("KWM 文件太小".to_string());
    }

    let header = read_at(&mut file, 0, 0x40)?;
    if &header[..MAGIC.len()] != MAGIC {
        return Err("不是酷我 KWM 文件，或暂不支持此版本".to_string());
    }

    let seed = u32::from_le_bytes([header[24], header[25], header[26], header[27]]);
    let seed_text = seed.to_string();
    let mut mask = [0u8; 32];
    let bytes = seed_text.as_bytes();
    let count = bytes.len().min(mask.len());
    mask[..count].copy_from_slice(&bytes[..count]);
    for index in 0..mask.len() {
        mask[index] ^= ROOT[index];
    }

    let mut probe = read_at(&mut file, AUDIO_OFFSET, 16)?;
    for (index, byte) in probe.iter_mut().enumerate() {
        *byte ^= mask[index & 31];
    }

    Ok(Parsed {
        mask,
        audio_len: size - AUDIO_OFFSET,
        ext: sniff::audio_format(&probe),
    })
}


pub fn inspect(path: &Path) -> Result<KwmInfo, String> {
    let parsed = parse(path)?;
    Ok(KwmInfo { ext: parsed.ext })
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
        .seek(SeekFrom::Start(AUDIO_OFFSET))
        .map_err(|_| "无法定位 KWM 音频".to_string())?;
    let mut output_file =
        BufWriter::new(File::create(output).map_err(|error| format!("无法写入输出文件：{error}"))?);

    let mut buffer = vec![0u8; CHUNK];
    let mut position: u64 = 0;
    while position < parsed.audio_len {
        check_cancel(cancel)?;
        let want = CHUNK.min((parsed.audio_len - position) as usize);
        let read = input
            .read(&mut buffer[..want])
            .map_err(|error| format!("读取 KWM 失败：{error}"))?;
        if read == 0 {
            break;
        }
        for (index, byte) in buffer[..read].iter_mut().enumerate() {
            *byte ^= parsed.mask[((position + index as u64) & 31) as usize];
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
        title: None,
        artist: None,
        album: None,
        kind: "酷我 KWM".to_string(),
    })
}
#[cfg(test)]
mod file_tests {
    use super::*;

    #[test]
    fn decrypts_kwm_file() {
        let dir = std::env::temp_dir().join(format!("toolbox-kwm-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let input = dir.join("sample.kwm");
        let output = dir.join("sample.out");

        let seed: u32 = 123456789;
        let mut mask = [0u8; 32];
        let seed_text = seed.to_string();
        let bytes = seed_text.as_bytes();
        mask[..bytes.len()].copy_from_slice(bytes);
        for index in 0..mask.len() {
            mask[index] ^= ROOT[index];
        }

        let mut plain = vec![0u8; 4096];
        plain[..4].copy_from_slice(b"fLaC");
        for (index, byte) in plain.iter_mut().enumerate().skip(4) {
            *byte = (index.wrapping_mul(17) % 251) as u8;
        }
        let mut audio = plain.clone();
        for (index, byte) in audio.iter_mut().enumerate() {
            *byte ^= mask[index & 31];
        }

        let mut header = vec![0u8; 0x400];
        header[..MAGIC.len()].copy_from_slice(MAGIC);
        header[24..28].copy_from_slice(&seed.to_le_bytes());
        header.extend_from_slice(&audio);
        std::fs::write(&input, header).unwrap();

        let cancel = AtomicBool::new(false);
        let meta = decrypt(&input, &output, &cancel, &mut |_| {}).expect("decrypt");
        assert_eq!(meta.ext, "flac");
        assert_eq!(std::fs::read(&output).unwrap(), plain);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
