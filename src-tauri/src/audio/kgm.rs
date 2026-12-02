//! 酷狗 `.kgm/.kgma/.vpr`。
//!
//! 头部 0x40 字节里记录了音频偏移、加密类型与密钥。老版本用 T2/T3
//! 流密码，新版本用 MaskV2；这里用音频头探测实际算法，避免只认版本号。

use super::{check_cancel, sniff, DecryptMeta, Progress};
use md5::{Digest, Md5};
use std::fs::File;
use std::io::{BufReader, BufWriter, Read, Seek, SeekFrom, Write};
use std::path::Path;
use std::sync::atomic::AtomicBool;

const CHUNK: usize = 1 << 20;

const KGM_SIGNATURE: [u8; 16] = [
    0x7c, 0xd5, 0x32, 0xeb, 0x86, 0x02, 0x7f, 0x4b, 0xa8, 0xaf, 0xa6, 0x8e, 0x0f, 0xff, 0x99,
    0x14,
];
const VPR_SIGNATURE: [u8; 16] = [
    0x05, 0x28, 0xbc, 0x96, 0xe9, 0xe4, 0x5a, 0x43, 0x91, 0xaa, 0xbd, 0xd0, 0x7a, 0xf5, 0x36,
    0x31,
];
const SLOT_KEY: &[u8] = b"l,/'";

const VPR_MASK_DIFF: [u8; 17] = [
    0x25, 0xdf, 0xe8, 0xa6, 0x75, 0x1e, 0x75, 0x0e, 0x2f, 0x80, 0xf3, 0x2d, 0xb8, 0xb6, 0xe3,
    0x11, 0x00,
];

const TABLE1: [u8; 272] = [
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x01, 0x21, 0x01, 0x61, 0x01, 0x21, 0x01, 0xe1, 0x01, 0x21, 0x01, 0x61, 0x01,
    0x21, 0x01, 0xd2, 0x23, 0x02, 0x02, 0x42, 0x42, 0x02, 0x02, 0xc2, 0xc2, 0x02, 0x02, 0x42,
    0x42, 0x02, 0x02, 0xd3, 0xd3, 0x02, 0x03, 0x63, 0x43, 0x63, 0x03, 0xe3, 0xc3, 0xe3, 0x03,
    0x63, 0x43, 0x63, 0x03, 0x94, 0xb4, 0x94, 0x65, 0x04, 0x04, 0x04, 0x04, 0x84, 0x84, 0x84,
    0x84, 0x04, 0x04, 0x04, 0x04, 0x95, 0x95, 0x95, 0x95, 0x04, 0x05, 0x25, 0x05, 0xe5, 0x85,
    0xa5, 0x85, 0xe5, 0x05, 0x25, 0x05, 0xd6, 0xb6, 0x96, 0xb6, 0xd6, 0x27, 0x06, 0x06, 0xc6,
    0xc6, 0x86, 0x86, 0xc6, 0xc6, 0x06, 0x06, 0xd7, 0xd7, 0x97, 0x97, 0xd7, 0xd7, 0x06, 0x07,
    0xe7, 0xc7, 0xe7, 0x87, 0xe7, 0xc7, 0xe7, 0x07, 0x18, 0x38, 0x18, 0x78, 0x18, 0x38, 0x18,
    0xe9, 0x08, 0x08, 0x08, 0x08, 0x08, 0x08, 0x08, 0x08, 0x19, 0x19, 0x19, 0x19, 0x19, 0x19,
    0x19, 0x19, 0x08, 0x09, 0x29, 0x09, 0x69, 0x09, 0x29, 0x09, 0xda, 0x3a, 0x1a, 0x3a, 0x5a,
    0x3a, 0x1a, 0x3a, 0xda, 0x2b, 0x0a, 0x0a, 0x4a, 0x4a, 0x0a, 0x0a, 0xdb, 0xdb, 0x1b, 0x1b,
    0x5b, 0x5b, 0x1b, 0x1b, 0xdb, 0xdb, 0x0a, 0x0b, 0x6b, 0x4b, 0x6b, 0x0b, 0x9c, 0xbc, 0x9c,
    0x7c, 0x1c, 0x3c, 0x1c, 0x7c, 0x9c, 0xbc, 0x9c, 0x6d, 0x0c, 0x0c, 0x0c, 0x0c, 0x9d, 0x9d,
    0x9d, 0x9d, 0x1d, 0x1d, 0x1d, 0x1d, 0x9d, 0x9d, 0x9d, 0x9d, 0x0c, 0x0d, 0x2d, 0x0d, 0xde,
    0xbe, 0x9e, 0xbe, 0xde, 0x3e, 0x1e, 0x3e, 0xde, 0xbe, 0x9e, 0xbe, 0xde, 0x2f, 0x0e, 0x0e,
    0xdf, 0xdf, 0x9f, 0x9f, 0xdf, 0xdf, 0x1f, 0x1f, 0xdf, 0xdf, 0x9f, 0x9f, 0xdf, 0xdf, 0x0e,
    0x0f, 0x00, 0x20, 0x00, 0x60, 0x00, 0x20, 0x00, 0xe0, 0x00, 0x20, 0x00, 0x60, 0x00, 0x20,
    0x00, 0xf1,
];

const TABLE2: [u8; 272] = [
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x01, 0x23, 0x01, 0x67, 0x01, 0x23, 0x01, 0xef, 0x01, 0x23, 0x01, 0x67, 0x01,
    0x23, 0x01, 0xdf, 0x21, 0x02, 0x02, 0x46, 0x46, 0x02, 0x02, 0xce, 0xce, 0x02, 0x02, 0x46,
    0x46, 0x02, 0x02, 0xde, 0xde, 0x02, 0x03, 0x65, 0x47, 0x65, 0x03, 0xed, 0xcf, 0xed, 0x03,
    0x65, 0x47, 0x65, 0x03, 0x9d, 0xbf, 0x9d, 0x63, 0x04, 0x04, 0x04, 0x04, 0x8c, 0x8c, 0x8c,
    0x8c, 0x04, 0x04, 0x04, 0x04, 0x9c, 0x9c, 0x9c, 0x9c, 0x04, 0x05, 0x27, 0x05, 0xeb, 0x8d,
    0xaf, 0x8d, 0xeb, 0x05, 0x27, 0x05, 0xdb, 0xbd, 0x9f, 0xbd, 0xdb, 0x25, 0x06, 0x06, 0xca,
    0xca, 0x8e, 0x8e, 0xca, 0xca, 0x06, 0x06, 0xda, 0xda, 0x9e, 0x9e, 0xda, 0xda, 0x06, 0x07,
    0xe9, 0xcb, 0xe9, 0x8f, 0xe9, 0xcb, 0xe9, 0x07, 0x19, 0x3b, 0x19, 0x7f, 0x19, 0x3b, 0x19,
    0xe7, 0x08, 0x08, 0x08, 0x08, 0x08, 0x08, 0x08, 0x08, 0x18, 0x18, 0x18, 0x18, 0x18, 0x18,
    0x18, 0x18, 0x08, 0x09, 0x2b, 0x09, 0x6f, 0x09, 0x2b, 0x09, 0xd7, 0x39, 0x1b, 0x39, 0x5f,
    0x39, 0x1b, 0x39, 0xd7, 0x29, 0x0a, 0x0a, 0x4e, 0x4e, 0x0a, 0x0a, 0xd6, 0xd6, 0x1a, 0x1a,
    0x5e, 0x5e, 0x1a, 0x1a, 0xd6, 0xd6, 0x0a, 0x0b, 0x6d, 0x4f, 0x6d, 0x0b, 0x95, 0xb7, 0x95,
    0x7b, 0x1d, 0x3f, 0x1d, 0x7b, 0x95, 0xb7, 0x95, 0x6b, 0x0c, 0x0c, 0x0c, 0x0c, 0x94, 0x94,
    0x94, 0x94, 0x1c, 0x1c, 0x1c, 0x1c, 0x94, 0x94, 0x94, 0x94, 0x0c, 0x0d, 0x2f, 0x0d, 0xd3,
    0xb5, 0x97, 0xb5, 0xd3, 0x3d, 0x1f, 0x3d, 0xd3, 0xb5, 0x97, 0xb5, 0xd3, 0x2d, 0x0e, 0x0e,
    0xd2, 0xd2, 0x96, 0x96, 0xd2, 0xd2, 0x1e, 0x1e, 0xd2, 0xd2, 0x96, 0x96, 0xd2, 0xd2, 0x0e,
    0x0f, 0x00, 0x22, 0x00, 0x66, 0x00, 0x22, 0x00, 0xee, 0x00, 0x22, 0x00, 0x66, 0x00, 0x22,
    0x00, 0xfe,
];

const MASK_V2_PRE_DEF: [u8; 272] = [
    0xb8, 0xd5, 0x3d, 0xb2, 0xe9, 0xaf, 0x78, 0x8c, 0x83, 0x33, 0x71, 0x51, 0x76, 0xa0, 0xcd,
    0x37, 0x2f, 0x3e, 0x35, 0x8d, 0xa9, 0xbe, 0x98, 0xb7, 0xe7, 0x8c, 0x22, 0xce, 0x5a, 0x61,
    0xdf, 0x68, 0x69, 0x89, 0xfe, 0xa5, 0xb6, 0xde, 0xa9, 0x77, 0xfc, 0xc8, 0xbd, 0xbd, 0xe5,
    0x6d, 0x3e, 0x5a, 0x36, 0xef, 0x69, 0x4e, 0xbe, 0xe1, 0xe9, 0x66, 0x1c, 0xf3, 0xd9, 0x02,
    0xb6, 0xf2, 0x12, 0x9b, 0x44, 0xd0, 0x6f, 0xb9, 0x35, 0x89, 0xb6, 0x46, 0x6d, 0x73, 0x82,
    0x06, 0x69, 0xc1, 0xed, 0xd7, 0x85, 0xc2, 0x30, 0xdf, 0xa2, 0x62, 0xbe, 0x79, 0x2d, 0x62,
    0x62, 0x3d, 0x0d, 0x7e, 0xbe, 0x48, 0x89, 0x23, 0x02, 0xa0, 0xe4, 0xd5, 0x75, 0x51, 0x32,
    0x02, 0x53, 0xfd, 0x16, 0x3a, 0x21, 0x3b, 0x16, 0x0f, 0xc3, 0xb2, 0xbb, 0xb3, 0xe2, 0xba,
    0x3a, 0x3d, 0x13, 0xec, 0xf6, 0x01, 0x45, 0x84, 0xa5, 0x70, 0x0f, 0x93, 0x49, 0x0c, 0x64,
    0xcd, 0x31, 0xd5, 0xcc, 0x4c, 0x07, 0x01, 0x9e, 0x00, 0x1a, 0x23, 0x90, 0xbf, 0x88, 0x1e,
    0x3b, 0xab, 0xa6, 0x3e, 0xc4, 0x73, 0x47, 0x10, 0x7e, 0x3b, 0x5e, 0xbc, 0xe3, 0x00, 0x84,
    0xff, 0x09, 0xd4, 0xe0, 0x89, 0x0f, 0x5b, 0x58, 0x70, 0x4f, 0xfb, 0x65, 0xd8, 0x5c, 0x53,
    0x1b, 0xd3, 0xc8, 0xc6, 0xbf, 0xef, 0x98, 0xb0, 0x50, 0x4f, 0x0f, 0xea, 0xe5, 0x83, 0x58,
    0x8c, 0x28, 0x2c, 0x84, 0x67, 0xcd, 0xd0, 0x9e, 0x47, 0xdb, 0x27, 0x50, 0xca, 0xf4, 0x63,
    0x63, 0xe8, 0x97, 0x7f, 0x1b, 0x4b, 0x0c, 0xc2, 0xc1, 0x21, 0x4c, 0xcc, 0x58, 0xf5, 0x94,
    0x52, 0xa3, 0xf3, 0xd3, 0xe0, 0x68, 0xf4, 0x00, 0x23, 0xf3, 0x5e, 0x0a, 0x7b, 0x93, 0xdd,
    0xab, 0x12, 0xb2, 0x13, 0xe8, 0x84, 0xd7, 0xa7, 0x9f, 0x0f, 0x32, 0x4c, 0x55, 0x1d, 0x04,
    0x36, 0x52, 0xdc, 0x03, 0xf3, 0xf9, 0x4e, 0x42, 0xe9, 0x3d, 0x61, 0xef, 0x7c, 0xb6, 0xb3,
    0x93, 0x50,
];

pub struct KgmInfo {
    pub kind: String,
    pub ext: Option<&'static str>,
    pub note: Option<String>,
}

#[derive(Clone)]
enum Cipher {
    T2,
    T3 {
        slot: [u8; 16],
        file: [u8; 17],
    },
    MaskV2 {
        key: [u8; 17],
        vpr: bool,
    },
}

struct Parsed {
    cipher: Cipher,
    audio_offset: u64,
    audio_len: u64,
    kind: String,
    ext: Option<&'static str>,
    note: Option<String>,
}

fn md5_transform(data: &[u8]) -> [u8; 16] {
    let mut hasher = Md5::new();
    hasher.update(data);
    let mut digest = [0u8; 16];
    digest.copy_from_slice(&hasher.finalize());
    for index in (0..8).step_by(2) {
        digest.swap(index, 14 - index);
        digest.swap(index + 1, 15 - index);
    }
    digest
}

fn offset_mask(position: u64) -> u8 {
    (position ^ (position >> 8) ^ (position >> 16) ^ (position >> 24)) as u8
}

fn read_u32_at(header: &[u8], offset: usize) -> u32 {
    u32::from_le_bytes([
        header[offset],
        header[offset + 1],
        header[offset + 2],
        header[offset + 3],
    ])
}

fn mask_v2_mask(position: u64) -> u8 {
    let mut offset = position >> 4;
    let mut mask = 0u8;
    while offset >= 0x11 {
        mask ^= TABLE1[(offset % 272) as usize];
        offset >>= 4;
        mask ^= TABLE2[(offset % 272) as usize];
        offset >>= 4;
    }
    mask ^= MASK_V2_PRE_DEF[(position % 272) as usize];
    mask ^= (mask & 15) << 4;
    mask
}

/// 解出 `x ^ (x << 4)` 里的 x；用于测试时反向生成 KGM 文件。
#[cfg(test)]
fn unshift4(value: u8) -> u8 {
    let low = value & 0x0f;
    let high = (value >> 4) ^ low;
    low | (high << 4)
}

impl Cipher {
    fn apply(&self, position: u64, data: &mut [u8]) {
        match self {
            Cipher::T2 => {
                for (index, byte) in data.iter_mut().enumerate() {
                    let value = *byte;
                    let key = SLOT_KEY[((position + index as u64) % 4) as usize];
                    *byte = value ^ (value << 4) ^ key;
                }
            }
            Cipher::T3 { slot, file } => {
                for (index, byte) in data.iter_mut().enumerate() {
                    let pos = position + index as u64;
                    let value = *byte ^ file[(pos % 17) as usize];
                    *byte = value
                        ^ (value << 4)
                        ^ slot[(pos % 16) as usize]
                        ^ offset_mask(pos);
                }
            }
            Cipher::MaskV2 { key, vpr } => {
                for (index, byte) in data.iter_mut().enumerate() {
                    let pos = position + index as u64;
                    let mut value = key[(pos % 17) as usize] ^ *byte;
                    value ^= (value & 15) << 4;

                    let mut output = value ^ mask_v2_mask(pos);
                    if *vpr {
                        output ^= VPR_MASK_DIFF[(pos % 17) as usize];
                    }
                    *byte = output;
                }
            }
        }
    }

    #[cfg(test)]
    fn encrypt(&self, position: u64, data: &mut [u8]) {
        match self {
            Cipher::T2 => {
                for (index, byte) in data.iter_mut().enumerate() {
                    let pos = position + index as u64;
                    let key = SLOT_KEY[(pos % 4) as usize];
                    *byte = unshift4(*byte ^ key);
                }
            }
            Cipher::T3 { slot, file } => {
                for (index, byte) in data.iter_mut().enumerate() {
                    let pos = position + index as u64;
                    let value = *byte ^ slot[(pos % 16) as usize] ^ offset_mask(pos);
                    *byte = unshift4(value) ^ file[(pos % 17) as usize];
                }
            }
            Cipher::MaskV2 { key, vpr } => {
                for (index, byte) in data.iter_mut().enumerate() {
                    let pos = position + index as u64;
                    let mut value = *byte ^ mask_v2_mask(pos);
                    if *vpr {
                        value ^= VPR_MASK_DIFF[(pos % 17) as usize];
                    }
                    // T(x) = x ^ ((x & 15) << 4) 是自逆的。
                    value ^= (value & 15) << 4;
                    *byte = key[(pos % 17) as usize] ^ value;
                }
            }
        }
    }
}

fn read_at(file: &mut File, offset: u64, len: usize) -> Result<Vec<u8>, String> {
    let mut buffer = vec![0u8; len];
    file.seek(SeekFrom::Start(offset))
        .map_err(|_| "无法定位 KGM 数据".to_string())?;
    file.read_exact(&mut buffer)
        .map_err(|_| "KGM 文件不完整".to_string())?;
    Ok(buffer)
}

fn parse(path: &Path) -> Result<Parsed, String> {
    let mut file = File::open(path).map_err(|error| format!("无法打开文件：{error}"))?;
    let size = file
        .metadata()
        .map_err(|error| format!("无法读取文件信息：{error}"))?
        .len();
    if size < 0x40 {
        return Err("KGM 文件太小".to_string());
    }

    let header = read_at(&mut file, 0, 0x40)?;
    let signature = &header[..16];
    let (kind, vpr) = if signature == KGM_SIGNATURE {
        ("酷狗 KGM", false)
    } else if signature == VPR_SIGNATURE {
        ("酷狗 VPR", true)
    } else {
        return Err("不是酷狗 KGM/VPR 文件".to_string());
    };

    let audio_offset = read_u32_at(&header, 0x10) as u64;
    let kind_id = read_u32_at(&header, 0x14);
    let slot = read_u32_at(&header, 0x18);
    let file_key = &header[0x2c..0x3c];

    if audio_offset < 0x40 || audio_offset >= size {
        return Err("KGM 音频偏移异常".to_string());
    }

    let mut candidates = Vec::new();
    if kind_id == 2 {
        candidates.push(Cipher::T2);
    }
    if kind_id == 3 {
        let slot_hash = md5_transform(SLOT_KEY);
        let file_hash = md5_transform(file_key);
        let mut file_bytes = [0u8; 17];
        file_bytes[..16].copy_from_slice(&file_hash);
        file_bytes[16] = 0x6b;
        candidates.push(Cipher::T3 {
            slot: slot_hash,
            file: file_bytes,
        });
    }
    let mut key = [0u8; 17];
    key[..16].copy_from_slice(&header[0x1c..0x2c]);
    candidates.push(Cipher::MaskV2 { key, vpr });

    let mut probe = read_at(&mut file, audio_offset, 16)?;
    let mut chosen = None;
    for cipher in &candidates {
        let mut attempt = probe.clone();
        cipher.apply(0, &mut attempt);
        if sniff::audio_format(&attempt).is_some() {
            chosen = Some(cipher.clone());
            probe = attempt;
            break;
        }
    }

    let cipher = chosen.ok_or_else(|| {
        format!("KGM 加密方式无法识别（type={kind_id}, slot={slot}）")
    })?;
    let ext = sniff::audio_format(&probe);
    let note = if candidates.len() > 1 {
        Some(format!("按音频头选择了 {} 方式", cipher_name(&cipher)))
    } else {
        None
    };

    Ok(Parsed {
        cipher,
        audio_offset,
        audio_len: size - audio_offset,
        kind: kind.to_string(),
        ext,
        note,
    })
}

fn cipher_name(cipher: &Cipher) -> &'static str {
    match cipher {
        Cipher::T2 => "T2",
        Cipher::T3 { .. } => "T3",
        Cipher::MaskV2 { .. } => "MaskV2",
    }
}


pub fn inspect(path: &Path) -> Result<KgmInfo, String> {
    let parsed = parse(path)?;
    Ok(KgmInfo {
        kind: parsed.kind,
        ext: parsed.ext,
        note: parsed.note,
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
        .map_err(|_| "无法定位 KGM 音频".to_string())?;
    let mut output_file =
        BufWriter::new(File::create(output).map_err(|error| format!("无法写入输出文件：{error}"))?);

    let mut buffer = vec![0u8; CHUNK];
    let mut position: u64 = 0;
    while position < parsed.audio_len {
        check_cancel(cancel)?;
        let want = CHUNK.min((parsed.audio_len - position) as usize);
        let read = input
            .read(&mut buffer[..want])
            .map_err(|error| format!("读取 KGM 失败：{error}"))?;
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
        ext: parsed.ext.unwrap_or("mp3").to_string(),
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
    fn t2_roundtrip() {
        let cipher = Cipher::T2;
        let original = b"kgm test data".to_vec();
        let mut data = original.clone();
        cipher.encrypt(0, &mut data);
        assert_ne!(data, original);
        cipher.apply(0, &mut data);
        assert_eq!(data, original);
    }

    #[test]
    fn mask_v2_roundtrip() {
        let mut key = [0u8; 17];
        for (index, byte) in key.iter_mut().enumerate() {
            *byte = index as u8;
        }
        let cipher = Cipher::MaskV2 { key, vpr: true };
        let original = b"mask v2 roundtrip".to_vec();
        let mut data = original.clone();
        cipher.encrypt(0, &mut data);
        assert_ne!(data, original);
        cipher.apply(0, &mut data);
        assert_eq!(data, original);
    }

    #[test]
    fn tables_have_expected_length() {
        assert_eq!(TABLE1.len(), 272);
        assert_eq!(TABLE2.len(), 272);
        assert_eq!(MASK_V2_PRE_DEF.len(), 272);
    }
}
#[cfg(test)]
mod file_tests {
    use super::*;

    fn make_header(kind: u32, signature: [u8; 16], key: [u8; 16], file_key: [u8; 16]) -> Vec<u8> {
        let mut header = vec![0u8; 0x400];
        header[..16].copy_from_slice(&signature);
        header[0x10..0x14].copy_from_slice(&0x400u32.to_le_bytes());
        header[0x14..0x18].copy_from_slice(&kind.to_le_bytes());
        header[0x18..0x1c].copy_from_slice(&1u32.to_le_bytes());
        header[0x1c..0x2c].copy_from_slice(&key);
        header[0x2c..0x3c].copy_from_slice(&file_key);
        header
    }

    fn plain_audio() -> Vec<u8> {
        let mut plain = vec![0u8; 4096];
        plain[..4].copy_from_slice(b"fLaC");
        for (index, byte) in plain.iter_mut().enumerate().skip(4) {
            *byte = (index.wrapping_mul(11) % 251) as u8;
        }
        plain
    }

    fn roundtrip(name: &str, header: Vec<u8>, cipher: &Cipher) {
        let dir = std::env::temp_dir().join(format!(
            "toolbox-kgm-test-{}-{}",
            std::process::id(),
            name.replace('.', "_")
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let input = dir.join(name);
        let output = dir.join(format!("{name}.out"));

        let plain = plain_audio();
        let mut audio = plain.clone();
        cipher.encrypt(0, &mut audio);
        let mut file = header;
        file.extend_from_slice(&audio);
        std::fs::write(&input, file).unwrap();

        let cancel = AtomicBool::new(false);
        let meta = decrypt(&input, &output, &cancel, &mut |_| {}).expect("decrypt");
        assert_eq!(meta.ext, "flac");
        assert_eq!(std::fs::read(&output).unwrap(), plain);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn decrypts_t2_kgm() {
        let key = [0x11u8; 16];
        let header = make_header(2, KGM_SIGNATURE, key, [0u8; 16]);
        roundtrip("t2.kgm", header, &Cipher::T2);
    }

    #[test]
    fn decrypts_t3_kgm() {
        let key = [0x22u8; 16];
        let file_key = [0x33u8; 16];
        let header = make_header(3, KGM_SIGNATURE, key, file_key);
        let mut file_hash = [0u8; 17];
        file_hash[..16].copy_from_slice(&md5_transform(&file_key));
        file_hash[16] = 0x6b;
        let cipher = Cipher::T3 {
            slot: md5_transform(SLOT_KEY),
            file: file_hash,
        };
        roundtrip("t3.kgm", header, &cipher);
    }

    #[test]
    fn decrypts_mask_v2_kgm_and_vpr() {
        let mut key = [0u8; 17];
        for (index, byte) in key.iter_mut().enumerate().take(16) {
            *byte = (index * 13) as u8;
        }
        let kgm = make_header(4, KGM_SIGNATURE, [0u8; 16], [0u8; 16]);
        let mut kgm = kgm;
        kgm[0x1c..0x2c].copy_from_slice(&key[..16]);
        roundtrip(
            "mask.kgm",
            kgm,
            &Cipher::MaskV2 { key, vpr: false },
        );

        let vpr = make_header(4, VPR_SIGNATURE, [0u8; 16], [0u8; 16]);
        let mut vpr = vpr;
        vpr[0x1c..0x2c].copy_from_slice(&key[..16]);
        roundtrip("mask.vpr", vpr, &Cipher::MaskV2 { key, vpr: true });
    }
}
