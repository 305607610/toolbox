//! 音频容器嗅探：只认文件头，不依赖扩展名。

/// 根据文件头判断实际音频格式，返回建议扩展名。
pub fn audio_format(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() < 4 {
        return None;
    }

    if bytes.starts_with(b"ID3") {
        return Some("mp3");
    }
    if bytes[0] == 0xff && (bytes[1] & 0xe0) == 0xe0 {
        return Some("mp3");
    }
    if bytes.starts_with(b"fLaC") {
        return Some("flac");
    }
    if bytes.starts_with(b"OggS") {
        return Some("ogg");
    }
    if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WAVE" {
        return Some("wav");
    }
    if bytes.len() >= 12 && bytes[4..8] == *b"ftyp" {
        let brand = &bytes[8..12];
        if brand == b"M4A " || brand == b"M4B " || brand == b"mp42" || brand == b"isom" {
            return Some("m4a");
        }
        return Some("m4a");
    }
    if bytes.starts_with(b"MAC ") {
        return Some("ape");
    }
    if bytes.starts_with(b"wvpk") {
        return Some("wv");
    }
    if bytes.starts_with(b"DSD ") {
        return Some("dsf");
    }
    if bytes.starts_with(b"FORM") && bytes.len() >= 12 {
        if &bytes[8..12] == b"AIFF" || &bytes[8..12] == b"AIFC" {
            return Some("aiff");
        }
    }
    if bytes.starts_with(b"ADIF") || bytes.starts_with(b"ADTS") {
        return Some("aac");
    }
    if bytes.starts_with(&[0x30, 0x26, 0xb2, 0x75]) {
        return Some("wma");
    }
    if bytes.starts_with(b"TTA1") {
        return Some("tta");
    }
    if bytes.starts_with(b"DFF") || bytes.starts_with(b"FRM8") {
        return Some("dff");
    }

    None
}

/// 把扩展名规范成嗅探结果里使用的名字。
pub fn normalize_ext(ext: &str) -> Option<&'static str> {
    match ext.to_ascii_lowercase().as_str() {
        "mp3" => Some("mp3"),
        "flac" => Some("flac"),
        "ogg" | "oga" => Some("ogg"),
        "opus" => Some("opus"),
        "wav" | "wave" => Some("wav"),
        "m4a" | "mp4" | "aac" | "m4b" => Some("m4a"),
        "ape" => Some("ape"),
        "wv" => Some("wv"),
        "wma" => Some("wma"),
        "aiff" | "aif" | "aifc" => Some("aiff"),
        "dsf" => Some("dsf"),
        "dff" => Some("dff"),
        "tta" => Some("tta"),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_common_headers() {
        assert_eq!(audio_format(b"ID3\x04\x00\x00\x00\x00\x00\x00"), Some("mp3"));
        assert_eq!(audio_format(b"fLaC\x00\x00\x00\x22"), Some("flac"));
        assert_eq!(audio_format(b"OggS\x00\x02\x00\x00"), Some("ogg"));
        assert_eq!(
            audio_format(b"RIFF\x24\x00\x00\x00WAVEfmt "),
            Some("wav")
        );
        assert_eq!(
            audio_format(b"\x00\x00\x00\x20ftypM4A \x00\x00\x00\x00"),
            Some("m4a")
        );
        assert_eq!(audio_format(b"\xff\xfb\x90\x64"), Some("mp3"));
        assert_eq!(audio_format(b"not audio"), None);
    }
}