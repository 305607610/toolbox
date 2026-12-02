//! QQ 音乐 QMC 家族。
//!
//! - `.qmc0/.qmc2/.qmc3/.qmcflac/.qmcogg/.tkm`：固定密钥流（QMCv1）。
//! - `.mflac/.mgg`：文件尾部带 Base64 ekey（QMCv2），ekey 经 TEA 派生后
//!   使用 128 字节映射表或 RC4 变体。
//! - 新版 `musicex` / `STag` 需要客户端密钥库，这里只做识别并明确提示。

use super::{check_cancel, sniff, DecryptMeta, Progress};
use base64::Engine;
use std::fs::File;
use std::io::{BufReader, BufWriter, Read, Seek, SeekFrom, Write};
use std::path::Path;
use std::sync::atomic::AtomicBool;

const CHUNK: usize = 1 << 20;
const MAX_FOOTER: u64 = 64 * 1024;
const V2_PREFIX: &[u8] = b"QQMusic EncV2,Key:";
const V2_KEY1: [u8; 16] = [
    0x33, 0x38, 0x36, 0x5a, 0x4a, 0x59, 0x21, 0x40, 0x23, 0x2a, 0x24, 0x25, 0x5e, 0x26, 0x29,
    0x28,
];
const V2_KEY2: [u8; 16] = [
    0x2a, 0x2a, 0x23, 0x21, 0x28, 0x23, 0x24, 0x25, 0x26, 0x5e, 0x61, 0x31, 0x63, 0x5a, 0x2c,
    0x54,
];

const STATIC_BOX: [u8; 256] = [
    0x77, 0x48, 0x32, 0x73, 0xde, 0xf2, 0xc0, 0xc8, 0x95, 0xec, 0x30, 0xb2, 0x51, 0xc3, 0xe1,
    0xa0, 0x9e, 0xe6, 0x9d, 0xcf, 0xfa, 0x7f, 0x14, 0xd1, 0xce, 0xb8, 0xdc, 0xc3, 0x4a, 0x67,
    0x93, 0xd6, 0x28, 0xc2, 0x91, 0x70, 0xca, 0x8d, 0xa2, 0xa4, 0xf0, 0x08, 0x61, 0x90, 0x7e,
    0x6f, 0xa2, 0xe0, 0xeb, 0xae, 0x3e, 0xb6, 0x67, 0xc7, 0x92, 0xf4, 0x91, 0xb5, 0xf6, 0x6c,
    0x5e, 0x84, 0x40, 0xf7, 0xf3, 0x1b, 0x02, 0x7f, 0xd5, 0xab, 0x41, 0x89, 0x28, 0xf4, 0x25,
    0xcc, 0x52, 0x11, 0xad, 0x43, 0x68, 0xa6, 0x41, 0x8b, 0x84, 0xb5, 0xff, 0x2c, 0x92, 0x4a,
    0x26, 0xd8, 0x47, 0x6a, 0x7c, 0x95, 0x61, 0xcc, 0xe6, 0xcb, 0xbb, 0x3f, 0x47, 0x58, 0x89,
    0x75, 0xc3, 0x75, 0xa1, 0xd9, 0xaf, 0xcc, 0x08, 0x73, 0x17, 0xdc, 0xaa, 0x9a, 0xa2, 0x16,
    0x41, 0xd8, 0xa2, 0x06, 0xc6, 0x8b, 0xfc, 0x66, 0x34, 0x9f, 0xcf, 0x18, 0x23, 0xa0, 0x0a,
    0x74, 0xe7, 0x2b, 0x27, 0x70, 0x92, 0xe9, 0xaf, 0x37, 0xe6, 0x8c, 0xa7, 0xbc, 0x62, 0x65,
    0x9c, 0xc2, 0x08, 0xc9, 0x88, 0xb3, 0xf3, 0x43, 0xac, 0x74, 0x2c, 0x0f, 0xd4, 0xaf, 0xa1,
    0xc3, 0x01, 0x64, 0x95, 0x4e, 0x48, 0x9f, 0xf4, 0x35, 0x78, 0x95, 0x7a, 0x39, 0xd6, 0x6a,
    0xa0, 0x6d, 0x40, 0xe8, 0x4f, 0xa8, 0xef, 0x11, 0x1d, 0xf3, 0x1b, 0x3f, 0x3f, 0x07, 0xdd,
    0x6f, 0x5b, 0x19, 0x30, 0x19, 0xfb, 0xef, 0x0e, 0x37, 0xf0, 0x0e, 0xcd, 0x16, 0x49, 0xfe,
    0x53, 0x47, 0x13, 0x1a, 0xbd, 0xa4, 0xf1, 0x40, 0x19, 0x60, 0x0e, 0xed, 0x68, 0x09, 0x06,
    0x5f, 0x4d, 0xcf, 0x3d, 0x1a, 0xfe, 0x20, 0x77, 0xe4, 0xd9, 0xda, 0xf9, 0xa4, 0x2b, 0x76,
    0x1c, 0x71, 0xdb, 0x00, 0xbc, 0xfd, 0x0c, 0x6c, 0xa5, 0x47, 0xf7, 0xf6, 0x00, 0x79, 0x4a,
    0x11,
];

pub struct QmcInfo {
    pub kind: String,
    pub ext: Option<&'static str>,
    pub note: Option<String>,
}

enum Cipher {
    Static,
    Map(Vec<u8>),
    Rc4 {
        key: Vec<u8>,
        stream: Vec<u8>,
        hash: f64,
    },
}

struct Parsed {
    cipher: Cipher,
    audio_len: u64,
    kind: String,
    ext: Option<&'static str>,
}

fn read_at(file: &mut File, offset: u64, len: usize) -> Result<Vec<u8>, String> {
    let mut buffer = vec![0u8; len];
    file.seek(SeekFrom::Start(offset))
        .map_err(|_| "无法定位 QMC 数据".to_string())?;
    file.read_exact(&mut buffer)
        .map_err(|_| "QMC 文件不完整".to_string())?;
    Ok(buffer)
}

fn b64_decode(value: &str) -> Result<Vec<u8>, String> {
    let mut text = value.trim().trim_end_matches('\0').trim().to_string();
    while text.len() % 4 != 0 {
        text.push('=');
    }
    base64::engine::general_purpose::STANDARD
        .decode(text)
        .map_err(|_| "QMC 密钥不是有效的 Base64".to_string())
}

fn tea_decrypt_block(key: &[u8; 16], block: &mut [u8]) {
    let k0 = u32::from_be_bytes([key[0], key[1], key[2], key[3]]);
    let k1 = u32::from_be_bytes([key[4], key[5], key[6], key[7]]);
    let k2 = u32::from_be_bytes([key[8], key[9], key[10], key[11]]);
    let k3 = u32::from_be_bytes([key[12], key[13], key[14], key[15]]);
    let mut v0 = u32::from_be_bytes([block[0], block[1], block[2], block[3]]);
    let mut v1 = u32::from_be_bytes([block[4], block[5], block[6], block[7]]);
    let delta = 0x9e37_79b9u32;
    let mut sum = delta.wrapping_mul(16);

    for _ in 0..16 {
        v1 = v1.wrapping_sub(
            ((v0 << 4).wrapping_add(k2)) ^ (v0.wrapping_add(sum)) ^ ((v0 >> 5).wrapping_add(k3)),
        );
        v0 = v0.wrapping_sub(
            ((v1 << 4).wrapping_add(k0)) ^ (v1.wrapping_add(sum)) ^ ((v1 >> 5).wrapping_add(k1)),
        );
        sum = sum.wrapping_sub(delta);
    }

    block[0..4].copy_from_slice(&v0.to_be_bytes());
    block[4..8].copy_from_slice(&v1.to_be_bytes());
}

fn tea_cbc_decrypt(key: &[u8; 16], data: &[u8]) -> Result<Vec<u8>, String> {
    if data.len() < 16 || data.len() % 8 != 0 {
        return Err("QMC 密钥块长度异常".to_string());
    }

    let raw = data.to_vec();
    let mut buffer = data.to_vec();
    let length = buffer.len();

    tea_decrypt_block(key, &mut buffer[0..8]);
    let pad = (buffer[0] & 0x07) as usize;

    let mut offset = 8;
    while offset < length {
        for index in 0..8 {
            let previous = buffer[offset - 8 + index];
            buffer[offset + index] ^= previous;
        }
        tea_decrypt_block(key, &mut buffer[offset..offset + 8]);
        offset += 8;
    }

    for index in 8..length {
        buffer[index] ^= raw[index - 8];
    }

    if buffer[length - 7..].iter().any(|&byte| byte != 0) {
        return Err("QMC 密钥校验失败".to_string());
    }

    let start = 1 + pad + 2;
    if start >= length - 7 {
        return Err("QMC 密钥长度异常".to_string());
    }

    Ok(buffer[start..length - 7].to_vec())
}

fn derive_key(ekey: &str) -> Result<Vec<u8>, String> {
    let mut key = b64_decode(ekey)?;

    if key.len() >= 24 && key.starts_with(V2_PREFIX) {
        let mut data = key[V2_PREFIX.len()..].to_vec();
        data = tea_cbc_decrypt(&V2_KEY1, &data)?;
        data = tea_cbc_decrypt(&V2_KEY2, &data)?;
        let text = String::from_utf8_lossy(&data);
        key = b64_decode(text.trim())?;
    }

    if key.len() < 8 {
        return Err("QMC 密钥太短".to_string());
    }

    let mut tea_key = [0u8; 16];
    for index in 0..8 {
        let seed = 106.0 + index as f64 * 0.1;
        tea_key[index * 2] = (seed.tan().abs() * 100.0) as u8;
        tea_key[index * 2 + 1] = key[index];
    }

    let rest = tea_cbc_decrypt(&tea_key, &key[8..])?;
    let mut result = key[..8].to_vec();
    result.extend_from_slice(&rest);
    Ok(result)
}

fn segment_key(hash: f64, segment: u64, seed: u8) -> u64 {
    if seed == 0 {
        return 0;
    }
    (hash / ((segment + 1) as f64 * seed as f64) * 100.0) as u64
}

fn build_rc4(key: Vec<u8>) -> Cipher {
    let size = key.len();
    let mut state: Vec<u8> = (0..size).map(|index| index as u8).collect();

    let mut j = 0usize;
    for index in 0..size {
        j = (j + state[index] as usize + key[index] as usize) % size;
        state.swap(index, j);
    }

    let mut hash: u32 = 1;
    for &byte in &key {
        if byte == 0 {
            continue;
        }
        let next = hash.wrapping_mul(byte as u32);
        if next == 0 || next <= hash {
            break;
        }
        hash = next;
    }

    let mut stream = Vec::with_capacity(5632);
    let mut i = 0usize;
    let mut j = 0usize;
    for _ in 0..5632 {
        i = (i + 1) % size;
        j = (j + state[i] as usize) % size;
        state.swap(i, j);
        let index = (state[i] as usize + state[j] as usize) % size;
        stream.push(state[index]);
    }

    Cipher::Rc4 {
        key,
        stream,
        hash: hash as f64,
    }
}

fn rotate_like_c(value: u8, bits: u8) -> u8 {
    let shift = ((bits + 4) % 8) as u32;
    (((value as u32) << shift) | ((value as u32) >> shift)) as u8
}

fn static_mask(position: u64) -> u8 {
    let mut index = position;
    if index > 0x7fff {
        index %= 0x7fff;
    }
    STATIC_BOX[((index.wrapping_mul(index).wrapping_add(0x1b)) & 0xff) as usize]
}

fn map_mask(key: &[u8], position: u64) -> u8 {
    let mut index = position;
    if index > 0x7fff {
        index %= 0x7fff;
    }
    let offset = (index.wrapping_mul(index).wrapping_add(71214) % key.len() as u64) as usize;
    rotate_like_c(key[offset], (offset & 0x07) as u8)
}

fn rc4_mask(cipher: &Cipher, position: u64) -> u8 {
    let Cipher::Rc4 { key, stream, hash } = cipher else {
        return 0;
    };
    let size = key.len();
    if position < 0x80 {
        let seed = key[(position as usize) % size];
        let index = segment_key(*hash, position, seed) % size as u64;
        key[index as usize]
    } else {
        let segment = position / 0x1400;
        let segment_offset = (position % 0x1400) as usize;
        let seed = key[(segment as usize) % size];
        let skip = (segment_key(*hash, segment, seed) & 0x1ff) as usize;
        stream[skip + segment_offset]
    }
}

impl Cipher {
    fn apply(&self, position: u64, data: &mut [u8]) {
        match self {
            Cipher::Static => {
                for (index, byte) in data.iter_mut().enumerate() {
                    *byte ^= static_mask(position + index as u64);
                }
            }
            Cipher::Map(key) => {
                for (index, byte) in data.iter_mut().enumerate() {
                    *byte ^= map_mask(key, position + index as u64);
                }
            }
            Cipher::Rc4 { .. } => {
                for (index, byte) in data.iter_mut().enumerate() {
                    *byte ^= rc4_mask(self, position + index as u64);
                }
            }
        }
    }
}

fn path_ext(path: &Path) -> String {
    path.extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
}

fn ext_hint(path: &Path) -> Option<&'static str> {
    match path_ext(path).as_str() {
        "qmcflac" | "mflac" | "mflac0" => Some("flac"),
        "qmcogg" | "mgg" | "mgg1" | "mggl" => Some("ogg"),
        "qmc0" | "qmc2" | "qmc3" | "qmc4" | "qmc6" | "qmc8" | "tkm" => Some("mp3"),
        _ => None,
    }
}

fn is_qmc_path(path: &Path) -> bool {
    matches!(
        path_ext(path).as_str(),
        "qmc0"
            | "qmc1"
            | "qmc2"
            | "qmc3"
            | "qmc4"
            | "qmc6"
            | "qmc8"
            | "qmcflac"
            | "qmcogg"
            | "tkm"
            | "mflac"
            | "mflac0"
            | "mgg"
            | "mgg1"
            | "mggl"
    )
}

pub fn looks_like(path: &Path) -> bool {
    is_qmc_path(path)
}

fn parse(path: &Path) -> Result<Parsed, String> {
    let mut file = File::open(path).map_err(|error| format!("无法打开文件：{error}"))?;
    let size = file
        .metadata()
        .map_err(|error| format!("无法读取文件信息：{error}"))?
        .len();
    if size < 16 {
        return Err("QMC 文件太小".to_string());
    }

    if size >= 16 {
        let trailer = read_at(&mut file, size - 16, 16)?;
        if &trailer[8..16] == b"musicex\0" {
            return Err("新版 musicex 格式需要客户端密钥库，暂不支持离线解密".to_string());
        }
    }

    if size >= 8 {
        let tail = read_at(&mut file, size - 8, 8)?;
        if &tail[4..8] == b"QTag" {
            let chunk_len = u32::from_be_bytes([tail[0], tail[1], tail[2], tail[3]]) as u64;
            if chunk_len < 16 || chunk_len > MAX_FOOTER || chunk_len + 8 >= size {
                return Err("QTag 尾部长度异常".to_string());
            }
            let payload = read_at(&mut file, size - 8 - chunk_len, chunk_len as usize)?;
            let split = payload
                .iter()
                .position(|&byte| byte == b',')
                .unwrap_or(payload.len());
            let ekey = String::from_utf8_lossy(&payload[..split]);
            let key = derive_key(ekey.trim())?;
            return finish_parse(&mut file, size - 8 - chunk_len, Some(key), "QQ 音乐 QMCv2");
        }
        if &tail[4..8] == b"STag" {
            return Err("新版 STag 格式需要客户端密钥库，暂不支持离线解密".to_string());
        }
    }

    let last = read_at(&mut file, size - 4, 4)?;
    let footer_len = u32::from_le_bytes([last[0], last[1], last[2], last[3]]) as u64;

    if footer_len >= 16 && footer_len <= MAX_FOOTER && footer_len + 4 < size {
        let payload = read_at(&mut file, size - 4 - footer_len, footer_len as usize)?;
        let ekey = String::from_utf8_lossy(&payload);
        if let Ok(key) = derive_key(ekey.trim()) {
            // 尾部碰巧像 ekey 的静态 QMC 文件，只有解出可识别音频头才采用。
            if let Ok(parsed) =
                finish_parse(&mut file, size - 4 - footer_len, Some(key), "QQ 音乐 QMCv2")
            {
                if parsed.ext.is_some() {
                    return Ok(parsed);
                }
            }
        }
        if footer_len == 0x225 {
            return Err("新版 QMC 格式需要客户端密钥库，暂不支持离线解密".to_string());
        }
    }

    if matches!(
        path_ext(path).as_str(),
        "mflac" | "mflac0" | "mgg" | "mgg1" | "mggl"
    ) {
        return Err("未在文件尾部找到 QMCv2 密钥，可能来自新版客户端".to_string());
    }

    finish_parse(&mut file, size, None, "QQ 音乐 QMCv1")
}

fn finish_parse(
    file: &mut File,
    audio_len: u64,
    key: Option<Vec<u8>>,
    kind: &str,
) -> Result<Parsed, String> {
    if audio_len == 0 {
        return Err("QMC 文件缺少音频数据".to_string());
    }
    let cipher = match key {
        None => Cipher::Static,
        Some(key) if key.len() < 300 => Cipher::Map(key),
        Some(key) => build_rc4(key),
    };

    let mut probe = read_at(file, 0, 16)?;
    cipher.apply(0, &mut probe);
    let ext = sniff::audio_format(&probe);

    Ok(Parsed {
        cipher,
        audio_len,
        kind: kind.to_string(),
        ext,
    })
}

pub fn inspect(path: &Path) -> Result<QmcInfo, String> {
    let parsed = parse(path)?;
    Ok(QmcInfo {
        kind: parsed.kind,
        ext: parsed.ext.or_else(|| ext_hint(path)),
        note: None,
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
    let mut output_file =
        BufWriter::new(File::create(output).map_err(|error| format!("无法写入输出文件：{error}"))?);

    let mut buffer = vec![0u8; CHUNK];
    let mut position: u64 = 0;
    while position < parsed.audio_len {
        check_cancel(cancel)?;
        let want = CHUNK.min((parsed.audio_len - position) as usize);
        let read = input
            .read(&mut buffer[..want])
            .map_err(|error| format!("读取 QMC 失败：{error}"))?;
        if read == 0 {
            break;
        }
        parsed.cipher.apply(position, &mut buffer[..read]);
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
        ext: parsed.ext.or_else(|| ext_hint(path)).unwrap_or("mp3").to_string(),
        title: None,
        artist: None,
        album: None,
        kind: parsed.kind,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn simple_key_values_match_reference() {
        let mut actual = [0u8; 8];
        for (index, value) in actual.iter_mut().enumerate() {
            let seed = 106.0 + index as f64 * 0.1;
            *value = (seed.tan().abs() * 100.0) as u8;
        }
        assert_eq!(actual, [0x69, 0x56, 0x46, 0x38, 0x2b, 0x20, 0x15, 0x0b]);
    }

    #[test]
    fn static_cipher_is_symmetric() {
        let cipher = Cipher::Static;
        let mut data = b"hello qmc".to_vec();
        let original = data.clone();
        cipher.apply(0, &mut data);
        assert_ne!(data, original);
        cipher.apply(0, &mut data);
        assert_eq!(data, original);
    }

    #[test]
    fn rc4_masks_stay_in_bounds() {
        let key: Vec<u8> = (0..512).map(|index| (index % 97 + 1) as u8).collect();
        let cipher = build_rc4(key);
        for position in [0u64, 1, 0x7f, 0x80, 0x1400, 0x1fff, 0x14000] {
            let _ = rc4_mask(&cipher, position);
        }
    }
}
#[cfg(test)]
mod file_tests {
    use super::*;

    #[test]
    fn decrypts_static_qmc_file() {
        let dir = std::env::temp_dir().join(format!("toolbox-qmc-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let input = dir.join("sample.qmc0");
        let output = dir.join("sample.out");

        let mut plain = vec![0u8; 4096];
        plain[..4].copy_from_slice(b"fLaC");
        for (index, byte) in plain.iter_mut().enumerate().skip(4) {
            *byte = (index.wrapping_mul(7) % 251) as u8;
        }

        // 让尾部 4 字节看起来不像 ekey 长度，确保走静态 QMC 分支。
        loop {
            let mut cipher = plain.clone();
            Cipher::Static.apply(0, &mut cipher);
            let length = cipher.len();
            let footer = u32::from_le_bytes([
                cipher[length - 4],
                cipher[length - 3],
                cipher[length - 2],
                cipher[length - 1],
            ]) as u64;
            if footer < 16 || footer > MAX_FOOTER || footer + 4 >= length as u64 {
                std::fs::write(&input, &cipher).unwrap();
                break;
            }
            plain.extend_from_slice(&[0, 0, 0, 0]);
        }

        let cancel = AtomicBool::new(false);
        let meta = decrypt(&input, &output, &cancel, &mut |_| {}).expect("decrypt");
        assert_eq!(meta.ext, "flac");
        assert_eq!(std::fs::read(&output).unwrap(), plain);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
