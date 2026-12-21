//! Local text encoding detection, preview decoding, line-ending normalization, and transcoding.

use std::borrow::Cow;

use encoding_rs::{BIG5, EUC_KR, EncoderResult, Encoding, GB18030, GBK, SHIFT_JIS, UTF_16BE, UTF_16LE, UTF_8, WINDOWS_1252};
use serde::Serialize;

const PREVIEW_MAX_CHARS: usize = 12_000;
const DETECT_SAMPLE_BYTES: usize = 65_536;
const KOREAN_COMMON_SYLLABLES: &str = "은는이가을를에의와과도로서고하되있없다요습니입합것수적자시안지그내말년월일원명한정인사국어";
const EXTRA_SIMPLIFIED: &str = "编码转换测试包含标点符号数字内容系统文件设置软件网页表格数据图片视频音频";
const EXTRA_TRADITIONAL: &str = "編碼轉換測試包含標點符號數字內容系統文件設置軟體網頁表格數據圖片視頻音頻";

const SIMPLIFIED_CHARS: &str = "的一不了人在我有这他么们中来上大为和国地到以说时要就出会可也你对生能而子那得于着下自之年过发后作里用道行所然家种事成方多经去法学如都同现当没动面起看定天分还进好小部其些主样理心她本前开但因只从想实日军者意无力它与长把机十民第公此已工使情明性知全三又关点正业外将两高间由问很最重并物手应战向头文体政美相见被利什二等产或新己制身果加西斯月话合回特代内信表化老给世位次度门任常先海通教儿原东声提立及比员解水名真论处走义各入几口认条平系气题活尔更别打女变四神总何电数安少报才结反受目太量再感建务做接必场件计管期市直德资命山金指克许统区保至队形社便空决治展马科司五基眼书非则听白却界达光放强即像难且权思王象完设式色路记南品住告类求据程北边死张该交规万取拉格望觉术领共确传师观清今切院让识候带导争运笑飞风步改收根干造言联持组每济车亲极林服快办议往元英士证近失转夫令准布始怎呢存未远叫台单影具罗字爱击流备兵连调深商算质团集百需价花党华城石级整";
const TRADITIONAL_CHARS: &str = "這們來為國說時會對能過發後裡道種成經法學如現當沒動面起看定分還進好小部其些主樣理心她本開因從想實日軍者意無力與長把機民第公此已工使情明性知全三又關點正業外將兩高間由問很最重並物手應戰向頭文體政美相見被利什產或新己制身果加西斯月話合回特代內信表化老給世位次度門任常先海通教兒原東聲提立及比員解水名真論處走義各入幾口認條平系氣題活爾更別打女變四神總何電數安少報才結反受目太量再感建務做接必場件計管期市直德資命山金指克許統區保至隊形社便空決治展馬科司五基眼書非則聽白卻界達光放強即像難且權思王象完設式色路記南品住告類求據程北邊死張該交規萬取拉格望覺術領共確傳師觀清今切院讓識候帶導爭運笑飛風步改收根幹造言聯持組每濟車親極林服快辦議往元英士證近失轉夫令準布始怎呢存未遠叫台單影具羅字愛擊流備兵連調深商算質團集百需價花黨華城石級整";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextEncodingInspectResult {
    pub detected_encoding: String,
    pub detected_label: String,
    pub used_encoding: String,
    pub used_label: String,
    pub has_bom: bool,
    pub line_ending: String,
    pub char_count: usize,
    pub line_count: usize,
    pub decode_errors: bool,
    pub likely_binary: bool,
    pub preview: String,
    pub preview_truncated: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextEncodingConvertResult {
    pub detected_encoding: String,
    pub used_encoding: String,
    pub target_encoding: String,
    pub target_label: String,
    pub decode_errors: bool,
    pub unmappable_count: usize,
    pub output_bytes: Vec<u8>,
}

fn label_for(id: &str) -> Option<&'static str> {
    match id {
        "utf-8" => Some("UTF-8"),
        "utf-8-bom" => Some("UTF-8 (BOM)"),
        "gbk" => Some("GBK"),
        "gb18030" => Some("GB18030"),
        "big5" => Some("Big5"),
        "utf-16le" => Some("UTF-16 LE"),
        "utf-16be" => Some("UTF-16 BE"),
        "shift_jis" => Some("Shift-JIS"),
        "euc-kr" => Some("EUC-KR"),
        "windows-1252" => Some("Windows-1252"),
        _ => None,
    }
}

fn encoding_rs_for(id: &str) -> Option<&'static Encoding> {
    match id {
        "utf-8" | "utf-8-bom" => Some(UTF_8),
        "gbk" => Some(GBK),
        "gb18030" => Some(GB18030),
        "big5" => Some(BIG5),
        "utf-16le" => Some(UTF_16LE),
        "utf-16be" => Some(UTF_16BE),
        "shift_jis" => Some(SHIFT_JIS),
        "euc-kr" => Some(EUC_KR),
        "windows-1252" => Some(WINDOWS_1252),
        _ => None,
    }
}

fn detect_bom(bytes: &[u8]) -> Option<(&'static str, usize)> {
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        Some(("utf-8-bom", 3))
    } else if bytes.starts_with(&[0xFF, 0xFE]) {
        Some(("utf-16le", 2))
    } else if bytes.starts_with(&[0xFE, 0xFF]) {
        Some(("utf-16be", 2))
    } else {
        None
    }
}

fn detect_utf16_no_bom(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() < 4 || bytes.len() % 2 != 0 {
        return None;
    }
    let sample_len = bytes.len().min(4096);
    let pairs = sample_len / 2;
    let mut le_zero = 0usize;
    let mut be_zero = 0usize;
    for chunk in bytes[..pairs * 2].chunks_exact(2) {
        if chunk[0] == 0 && chunk[1] != 0 {
            be_zero += 1;
        } else if chunk[1] == 0 && chunk[0] != 0 {
            le_zero += 1;
        }
    }
    let threshold = (pairs * 3) / 10;
    let noise_limit = pairs / 40;
    if le_zero > threshold && be_zero <= noise_limit {
        Some("utf-16le")
    } else if be_zero > threshold && le_zero <= noise_limit {
        Some("utf-16be")
    } else {
        None
    }
}

fn has_gb18030_four_byte(bytes: &[u8]) -> bool {
    let mut index = 0usize;
    while index < bytes.len() {
        let b0 = bytes[index];
        if b0 < 0x80 {
            index += 1;
            continue;
        }
        if (0x81..=0xFE).contains(&b0) && index + 1 < bytes.len() {
            let b1 = bytes[index + 1];
            if (0x30..=0x39).contains(&b1) && index + 3 < bytes.len() {
                let b2 = bytes[index + 2];
                let b3 = bytes[index + 3];
                if (0x81..=0xFE).contains(&b2) && (0x30..=0x39).contains(&b3) {
                    return true;
                }
            }
            index += 2;
            continue;
        }
        index += 1;
    }
    false
}

fn score_candidate(id: &str, text: &str, had_errors: bool) -> i64 {
    let mut score: i64 = if had_errors { -50_000 } else { 0 };
    let mut halfwidth_kana = 0i64;
    let mut fullwidth_kana = 0i64;
    let mut hangul = 0i64;
    let mut common_hangul = 0i64;
    let mut cjk_ideographs = 0i64;

    for ch in text.chars() {
        match ch {
            '\u{FFFD}' => score -= 200,
            c if c < ' ' && !matches!(c, '\t' | '\n' | '\r') => score -= 120,
            '\u{007F}'..='\u{009F}' => score -= 100,
            '\u{E000}'..='\u{F8FF}' => score -= 40,
            '\u{F900}'..='\u{FAFF}' => score -= 8,
            '\u{FF61}'..='\u{FF9F}' => halfwidth_kana += 1,
            '\u{3040}'..='\u{30FF}' => fullwidth_kana += 1,
            '\u{AC00}'..='\u{D7AF}' => {
                hangul += 1;
                if KOREAN_COMMON_SYLLABLES.contains(ch) {
                    common_hangul += 1;
                }
            }
            '，' | '。' | '、' | '；' | '：' | '？' | '！' | '（' | '）' | '《' | '》' | '“' | '”' | '【' | '】' | '　' => {
                if id != "euc-kr" || ch != '。' {
                    score += 14;
                }
            }
            '\u{4E00}'..='\u{9FFF}' => {
                cjk_ideographs += 1;
                score += 3;
                if id == "gbk" || id == "gb18030" {
                    if SIMPLIFIED_CHARS.contains(ch) || EXTRA_SIMPLIFIED.contains(ch) {
                        score += 10;
                    }
                } else if id == "big5" && (TRADITIONAL_CHARS.contains(ch) || EXTRA_TRADITIONAL.contains(ch)) {
                    score += 10;
                }
            }
            '\u{00A0}'..='\u{00FF}' if id == "windows-1252" => score += 2,
            _ => {}
        }
    }

    if id == "shift_jis" {
        score += fullwidth_kana * 12;
        if fullwidth_kana == 0 && halfwidth_kana > 0 {
            score -= halfwidth_kana * 15;
        }
    } else {
        score -= halfwidth_kana * 10;
    }

    if id == "euc-kr" {
        // Real Korean text is predominantly Hangul with frequent grammatical syllables;
        // GBK Chinese text decoded as EUC-KR produces mixed Hanja + rare Hangul syllables.
        if hangul > 0 && hangul >= cjk_ideographs * 4 && common_hangul * 4 >= hangul {
            score += hangul * 14 + common_hangul * 10;
        } else if hangul > 0 && cjk_ideographs > 0 {
            score -= cjk_ideographs * 10;
        }
    }

    score
}

fn detect_encoding(bytes: &[u8]) -> (&'static str, bool) {
    if let Some((bom_id, _)) = detect_bom(bytes) {
        return (bom_id, true);
    }
    if let Some(utf16_id) = detect_utf16_no_bom(bytes) {
        return (utf16_id, false);
    }
    if bytes.is_empty() || std::str::from_utf8(bytes).is_ok() {
        return ("utf-8", false);
    }

    let sample_end = bytes.len().min(DETECT_SAMPLE_BYTES);
    let sample = &bytes[..sample_end];

    let candidates = ["gbk", "big5", "shift_jis", "euc-kr", "windows-1252"];
    let mut best_id = "gbk";
    let mut best_score = i64::MIN;

    for candidate in candidates {
        let Some(enc) = encoding_rs_for(candidate) else {
            continue;
        };
        let (decoded, _, had_errors) = enc.decode(sample);
        let mut score = score_candidate(candidate, &decoded, had_errors);
        if candidate == "gbk" && !had_errors {
            score += 1;
        }
        if score > best_score {
            best_score = score;
            best_id = candidate;
        }
    }

    if best_id == "gbk" && has_gb18030_four_byte(sample) {
        best_id = "gb18030";
    }
    (best_id, false)
}

fn decode_bytes(bytes: &[u8], encoding_id: &str) -> Result<(String, bool, bool), String> {
    let enc = encoding_rs_for(encoding_id).ok_or_else(|| "不支持的源编码。".to_string())?;
    let (bom_encoding, bom_len) = detect_bom(bytes)
        .map(|(id, len)| (Some(id), len))
        .unwrap_or((None, 0));

    let slice = match (encoding_id, bom_encoding) {
        ("utf-8" | "utf-8-bom", Some("utf-8-bom")) => &bytes[bom_len..],
        ("utf-16le", Some("utf-16le")) => &bytes[bom_len..],
        ("utf-16be", Some("utf-16be")) => &bytes[bom_len..],
        _ => bytes,
    };

    let (decoded, _, had_errors) = enc.decode(slice);
    let cleaned = if decoded.starts_with('\u{FEFF}') && bom_len == 0 && (encoding_id == "utf-8" || encoding_id == "utf-8-bom") {
        decoded.trim_start_matches('\u{FEFF}').to_string()
    } else {
        decoded.into_owned()
    };
    Ok((cleaned, had_errors, bom_len > 0))
}

fn detect_line_ending(text: &str) -> &'static str {
    let bytes = text.as_bytes();
    let mut crlf = 0usize;
    let mut lf = 0usize;
    let mut cr = 0usize;
    let mut index = 0usize;

    while index < bytes.len() {
        match bytes[index] {
            b'\r' => {
                if index + 1 < bytes.len() && bytes[index + 1] == b'\n' {
                    crlf += 1;
                    index += 2;
                    continue;
                }
                cr += 1;
            }
            b'\n' => lf += 1,
            _ => {}
        }
        index += 1;
    }

    match (crlf > 0, lf > 0, cr > 0) {
        (false, false, false) => "无换行",
        (true, false, false) => "CRLF",
        (false, true, false) => "LF",
        (false, false, true) => "CR",
        _ => "混合",
    }
}

fn convert_line_endings<'a>(text: &'a str, mode: &str) -> Result<Cow<'a, str>, String> {
    match mode {
        "keep" => Ok(Cow::Borrowed(text)),
        "lf" => {
            if !text.contains('\r') {
                return Ok(Cow::Borrowed(text));
            }
            let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
            Ok(Cow::Owned(normalized))
        }
        "crlf" => {
            let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
            Ok(Cow::Owned(normalized.replace('\n', "\r\n")))
        }
        _ => Err("不支持的换行符模式。".to_string()),
    }
}

fn encode_with_encoding_rs(text: &str, enc: &'static Encoding) -> (Vec<u8>, usize) {
    let mut encoder = enc.new_encoder();
    let mut out = Vec::with_capacity(text.len() + 16);
    let mut remaining = text;
    let mut unmappable = 0usize;

    while !remaining.is_empty() {
        out.reserve(remaining.len().min(4096) * 2 + 16);
        let (result, read) = encoder.encode_from_utf8_to_vec_without_replacement(remaining, &mut out, true);
        remaining = &remaining[read..];
        match result {
            EncoderResult::InputEmpty => break,
            EncoderResult::OutputFull => continue,
            EncoderResult::Unmappable(_) => {
                unmappable += 1;
                out.push(b'?');
                if read == 0 {
                    let mut chars = remaining.chars();
                    if let Some(ch) = chars.next() {
                        remaining = &remaining[ch.len_utf8()..];
                    } else {
                        break;
                    }
                }
            }
        }
    }

    (out, unmappable)
}

fn encode_text(text: &str, target_encoding: &str) -> Result<(Vec<u8>, usize), String> {
    match target_encoding {
        "utf-8" => Ok((text.as_bytes().to_vec(), 0)),
        "utf-8-bom" => {
            let mut out = Vec::with_capacity(text.len() + 3);
            out.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
            out.extend_from_slice(text.as_bytes());
            Ok((out, 0))
        }
        "utf-16le" => {
            let mut out = Vec::with_capacity(text.len() * 2 + 2);
            out.extend_from_slice(&[0xFF, 0xFE]);
            for unit in text.encode_utf16() {
                out.extend_from_slice(&unit.to_le_bytes());
            }
            Ok((out, 0))
        }
        "utf-16be" => {
            let mut out = Vec::with_capacity(text.len() * 2 + 2);
            out.extend_from_slice(&[0xFE, 0xFF]);
            for unit in text.encode_utf16() {
                out.extend_from_slice(&unit.to_be_bytes());
            }
            Ok((out, 0))
        }
        _ => {
            let enc = encoding_rs_for(target_encoding)
                .ok_or_else(|| "不支持的目标编码。".to_string())?;
            Ok(encode_with_encoding_rs(text, enc))
        }
    }
}

fn preview_slice(text: &str) -> (String, bool) {
    let mut chars = text.chars();
    let head: String = chars.by_ref().take(PREVIEW_MAX_CHARS).collect();
    let truncated = chars.next().is_some();
    (head, truncated)
}

fn is_likely_binary(bytes: &[u8], used_encoding: &str) -> bool {
    if used_encoding == "utf-16le" || used_encoding == "utf-16be" {
        return false;
    }
    let sample = &bytes[..bytes.len().min(8192)];
    sample.iter().any(|&b| b == 0)
}

pub fn inspect_bytes(bytes: &[u8], source_encoding: &str) -> Result<TextEncodingInspectResult, String> {
    let (detected_id, has_bom) = detect_encoding(bytes);
    let used_id = if source_encoding == "auto" {
        detected_id
    } else {
        source_encoding
    };
    let detected_label = label_for(detected_id)
        .ok_or_else(|| "不支持的源编码。".to_string())?
        .to_string();
    let used_label = label_for(used_id)
        .ok_or_else(|| "不支持的源编码。".to_string())?
        .to_string();

    let (text, decode_errors, _) = decode_bytes(bytes, used_id)?;
    let line_ending = detect_line_ending(&text).to_string();
    let char_count = text.chars().count();
    let line_count = if text.is_empty() {
        0
    } else {
        text.lines().count()
    };
    let likely_binary = is_likely_binary(bytes, used_id);
    let (preview, preview_truncated) = preview_slice(&text);

    Ok(TextEncodingInspectResult {
        detected_encoding: detected_id.to_string(),
        detected_label,
        used_encoding: used_id.to_string(),
        used_label,
        has_bom,
        line_ending,
        char_count,
        line_count,
        decode_errors,
        likely_binary,
        preview,
        preview_truncated,
    })
}

pub fn convert_bytes(
    bytes: &[u8],
    source_encoding: &str,
    target_encoding: &str,
    line_ending: &str,
) -> Result<TextEncodingConvertResult, String> {
    let (detected_id, _) = detect_encoding(bytes);
    let used_id = if source_encoding == "auto" {
        detected_id
    } else {
        source_encoding
    };
    let target_label = label_for(target_encoding)
        .ok_or_else(|| "不支持的目标编码。".to_string())?
        .to_string();

    let (decoded, decode_errors, _) = decode_bytes(bytes, used_id)?;
    let normalized = convert_line_endings(&decoded, line_ending)?;
    let (output_bytes, unmappable_count) = encode_text(&normalized, target_encoding)?;

    Ok(TextEncodingConvertResult {
        detected_encoding: detected_id.to_string(),
        used_encoding: used_id.to_string(),
        target_encoding: target_encoding.to_string(),
        target_label,
        decode_errors,
        unmappable_count,
        output_bytes,
    })
}

#[tauri::command]
pub async fn text_encoding_inspect(
    bytes: Vec<u8>,
    source_encoding: String,
) -> Result<TextEncodingInspectResult, String> {
    tauri::async_runtime::spawn_blocking(move || inspect_bytes(&bytes, &source_encoding))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn text_encoding_convert(
    bytes: Vec<u8>,
    source_encoding: String,
    target_encoding: String,
    line_ending: String,
) -> Result<TextEncodingConvertResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        convert_bytes(&bytes, &source_encoding, &target_encoding, &line_ending)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_and_converts_gbk_to_utf8_and_back() {
        let sample = "中文编码转换测试，包含标点符号和数字123。\r\n第二行内容。";
        let (gbk_bytes, _, _) = GBK.encode(sample);

        let inspected = inspect_bytes(&gbk_bytes, "auto").expect("inspect gbk");
        assert_eq!(inspected.detected_encoding, "gbk");
        assert!(!inspected.decode_errors);
        assert_eq!(inspected.line_ending, "CRLF");
        assert_eq!(inspected.preview, sample);

        let converted = convert_bytes(&gbk_bytes, "auto", "utf-8-bom", "lf")
            .expect("convert gbk to utf-8-bom");
        assert!(converted.output_bytes.starts_with(&[0xEF, 0xBB, 0xBF]));
        let text = std::str::from_utf8(&converted.output_bytes[3..]).expect("valid utf8");
        assert_eq!(text, "中文编码转换测试，包含标点符号和数字123。\n第二行内容。");

        let back = convert_bytes(&converted.output_bytes, "auto", "gbk", "crlf")
            .expect("convert back to gbk");
        assert_eq!(back.unmappable_count, 0);
        assert_eq!(back.output_bytes, gbk_bytes.as_ref());
    }

    #[test]
    fn distinguishes_traditional_big5_japanese_shift_jis_and_korean_euc_kr() {
        let trad = "這是一段繁體中文測試內容，用於驗證編碼識別與轉換效果。";
        let (big5_bytes, _, _) = BIG5.encode(trad);
        let big5_info = inspect_bytes(&big5_bytes, "auto").expect("inspect big5");
        assert_eq!(big5_info.detected_encoding, "big5");
        assert_eq!(big5_info.preview, trad);

        let jp = "日本語のエンコーディングテストです。カタカナとひらがな。";
        let (sjis_bytes, _, _) = SHIFT_JIS.encode(jp);
        let sjis_info = inspect_bytes(&sjis_bytes, "auto").expect("inspect shift_jis");
        assert_eq!(sjis_info.detected_encoding, "shift_jis");
        assert_eq!(sjis_info.preview, jp);

        let ko = "한국어 인코딩 변환 테스트입니다. 정상적으로 감지되어야 합니다.";
        let (euckr_bytes, _, _) = EUC_KR.encode(ko);
        let euckr_info = inspect_bytes(&euckr_bytes, "auto").expect("inspect euc-kr");
        assert_eq!(euckr_info.detected_encoding, "euc-kr");
        assert_eq!(euckr_info.preview, ko);
    }

    #[test]
    fn replaces_unmappable_characters_with_question_mark_not_html_ncr() {
        let text = "你好 😀 世界";
        let converted = convert_bytes(text.as_bytes(), "utf-8", "gbk", "keep")
            .expect("convert with unmappable emoji");
        assert_eq!(converted.unmappable_count, 1);
        let (decoded, _, _) = GBK.decode(&converted.output_bytes);
        assert_eq!(decoded, "你好 ? 世界");
        assert!(!decoded.contains("&#"));
    }

    #[test]
    fn utf16_bom_and_no_bom_roundtrip() {
        let text = "Hello UTF-16 世界\r\nLine 2";
        let converted = convert_bytes(text.as_bytes(), "utf-8", "utf-16le", "keep")
            .expect("encode utf-16le");
        assert!(converted.output_bytes.starts_with(&[0xFF, 0xFE]));

        let info = inspect_bytes(&converted.output_bytes, "auto").expect("inspect utf-16le");
        assert_eq!(info.detected_encoding, "utf-16le");
        assert!(info.has_bom);
        assert!(!info.likely_binary);
        assert_eq!(info.preview, text);

        // Without BOM
        let no_bom = &converted.output_bytes[2..];
        let info_no_bom = inspect_bytes(no_bom, "auto").expect("inspect utf-16le no bom");
        assert_eq!(info_no_bom.detected_encoding, "utf-16le");
        assert!(!info_no_bom.has_bom);
        assert_eq!(info_no_bom.preview, text);
    }

    #[test]
    fn crlf_conversion_does_not_double_cr() {
        let text = "a\r\nb\nc\rd";
        let converted = convert_bytes(text.as_bytes(), "utf-8", "utf-8", "crlf")
            .expect("normalize crlf");
        assert_eq!(
            std::str::from_utf8(&converted.output_bytes).unwrap(),
            "a\r\nb\r\nc\r\nd"
        );
    }
}
