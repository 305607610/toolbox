//! HTML → editable PPTX.
//!
//! A local Chromium engine lays the page out and screenshots it. Its live DOM
//! is read in the same pass to obtain text runs (font, size, colour), line
//! boxes and image rectangles. The export then rebuilds each slide from native
//! PowerPoint objects: a decoration background picture, one picture per HTML
//! image, and one real editable text frame per rendered text line.

mod cdp;
mod pptx;

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use image::imageops::crop_imm;
use image::{DynamicImage, ImageFormat};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

use cdp::{PageRect, Session};

const PREVIEW_LONG_EDGE: u32 = 960;
const MAX_PAGES: usize = 200;
const MIN_CLARITY: u32 = 1024;
const MAX_CLARITY: u32 = 5120;
const MAX_SLIDE_PX: f64 = 5376.0; // 56 in × 96 dpi, PowerPoint's maximum
const MIN_SLIDE_PX: f64 = 96.0; // 1 in, PowerPoint's minimum
const SESSION_VERSION: u32 = 2;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewPage {
    pub index: usize,
    pub width: u32,
    pub height: u32,
    pub thumb: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewResult {
    pub session_id: String,
    pub title: String,
    pub page_count: usize,
    pub pages: Vec<PreviewPage>,
    pub slide_width_in: f64,
    pub slide_height_in: f64,
    pub slide_width_px: f64,
    pub slide_height_px: f64,
    pub info: String,
    pub warnings: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub path: String,
    pub page_count: usize,
    pub bytes: u64,
    pub warnings: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize)]
struct SessionMeta {
    version: u32,
    title: String,
    source: String,
    mode: String,
    page_count: usize,
    slide_width_px: f64,
    slide_height_px: f64,
    source_len: u64,
    source_modified_ms: u64,
}

#[derive(Debug, Deserialize)]
struct ExtractedRun {
    text: String,
    font: String,
    ea: String,
    size: f64,
    weight: u32,
    italic: bool,
    color: [u8; 3],
    alpha: f64,
    underline: bool,
    strike: bool,
    spacing: f64,
    valign: i32,
}

#[derive(Debug, Deserialize)]
struct ExtractedLine {
    page: usize,
    order: u64,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    text: String,
    runs: Vec<ExtractedRun>,
}

#[derive(Debug, Deserialize)]
struct ExtractedImage {
    page: usize,
    order: u64,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    #[serde(default)]
    name: String,
    #[serde(default)]
    kind: String,
}

#[derive(Debug, Deserialize)]
struct ExtractedModel {
    #[serde(default)]
    lines: Vec<ExtractedLine>,
    #[serde(default)]
    images: Vec<ExtractedImage>,
}

struct Analyzed {
    mode: String,
    pages: Vec<PageRect>,
    slide_width: f64,
    slide_height: f64,
    title: String,
    model: ExtractedModel,
    info: String,
    warnings: Vec<String>,
}

fn sessions_root() -> PathBuf {
    std::env::temp_dir().join("dingdang-html2ppt")
}

fn valid_session_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 80 && id.chars().all(|ch| ch.is_ascii_hexdigit())
}

fn new_session_id() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_nanos())
        .unwrap_or_default();
    format!("{:x}", nanos)
}

fn emit_progress(app: &AppHandle, stage: &str, current: usize, total: usize) {
    let _ = app.emit(
        "html2ppt-progress",
        serde_json::json!({
            "stage": stage,
            "current": current,
            "total": total
        }),
    );
}

fn validate_source(path: &Path) -> Result<(), String> {
    if !path.is_file() {
        return Err("找不到 HTML 文件，可能已被移动或删除。".to_string());
    }
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if extension != "html" && extension != "htm" {
        return Err("请选择 HTML 文件（.html 或 .htm）".to_string());
    }
    Ok(())
}

fn source_stamp(path: &Path) -> Result<(u64, u64), String> {
    let metadata = fs::metadata(path).map_err(|_| "找不到 HTML 文件，可能已被移动或删除。".to_string())?;
    let modified = metadata
        .modified()
        .ok()
        .and_then(|value| value.duration_since(UNIX_EPOCH).ok())
        .map(|value| value.as_millis() as u64)
        .unwrap_or(0);
    Ok((metadata.len(), modified))
}

fn px_to_emu(value: f64) -> i64 {
    (value * pptx::EMU_PER_CSS_PX as f64).round() as i64
}

fn validate_slide_size(width: f64, height: f64) -> Result<(), String> {
    if !(width.is_finite() && height.is_finite()) || width < 1.0 || height < 1.0 {
        return Err("无法确定页面尺寸，请检查 HTML 的布局。".to_string());
    }
    if width > MAX_SLIDE_PX || height > MAX_SLIDE_PX {
        return Err("页面尺寸超过 PPT 支持的上限（56 英寸）。请缩小 HTML 的画布尺寸后重试。".to_string());
    }
    if width < MIN_SLIDE_PX || height < MIN_SLIDE_PX {
        return Err("页面尺寸过小，无法生成 PPT 幻灯片。".to_string());
    }
    Ok(())
}

fn describe_info(mode: &str, has_page_size: bool, slide_count: usize) -> String {
    if mode == "slides" {
        format!("识别到 {slide_count} 个幻灯片容器")
    } else if has_page_size {
        "沿用 HTML 自带的 @page 页面尺寸".to_string()
    } else {
        "按 16:9 自动分页".to_string()
    }
}

/// Loads the HTML, decides how it is split into slides and extracts text and
/// image geometry from the live DOM. The browser session is returned so the
/// caller can take screenshots from the very same layout pass.
fn analyze_session(
    source: &Path,
    progress: &mut dyn FnMut(&str, usize, usize),
) -> Result<(Session, Analyzed), String> {
    validate_source(source)?;
    progress("launch", 0, 0);

    let mut session = Session::open(source)?;
    progress("load", 0, 0);
    let probe = session.probe()?;

    let mut warnings: Vec<String> = Vec::new();
    let (mode, pages, slide_width, slide_height, info) = if !probe.slides.is_empty() {
        let (width, height) = (probe.slides[0].w, probe.slides[0].h);
        validate_slide_size(width, height)?;
        let varied = probe
            .slides
            .iter()
            .any(|page| (page.w - width).abs() > 1.0 || (page.h - height).abs() > 1.5);
        if varied {
            warnings.push(
                "HTML 中的幻灯片尺寸不完全相同，已统一按第一页的尺寸输出。".to_string(),
            );
        }
        let count = probe.slides.len();
        let info = describe_info("slides", probe.page.is_some(), count);
        ("slides".to_string(), probe.slides, width, height, info)
    } else {
        let has_page = probe.page.is_some();
        let (width, height) = probe.page.unwrap_or((1280.0, 720.0));
        validate_slide_size(width, height)?;
        session.resize_viewport(width, height)?;
        let scroll_height = session.scroll_height()?;
        let count = ((scroll_height / height).ceil() as usize).max(1);
        if count > MAX_PAGES {
            return Err(format!(
                "HTML 会分成 {count} 页，超过单次转换上限 {MAX_PAGES} 页。请拆分 HTML 后重试。"
            ));
        }
        let mut pages = Vec::with_capacity(count);
        for index in 0..count {
            pages.push(PageRect {
                x: 0.0,
                y: index as f64 * height,
                w: width,
                h: height,
            });
        }
        let info = describe_info("flow", has_page, count);
        ("flow".to_string(), pages, width, height, info)
    };

    if pages.len() > MAX_PAGES {
        return Err(format!(
            "HTML 共分成 {} 页，超过单次转换上限 {MAX_PAGES} 页。请拆分 HTML 后重试。",
            pages.len()
        ));
    }

    progress("analyze", 0, pages.len());
    let model_value = session.extract(&pages)?;
    let model: ExtractedModel = serde_json::from_value(model_value)
        .map_err(|error| format!("无法读取页面结构：{error}"))?;

    let title = {
        let raw = probe.title.trim();
        if raw.is_empty() {
            source
                .file_stem()
                .and_then(|value| value.to_str())
                .unwrap_or("演示文稿")
                .to_string()
        } else {
            raw.chars().take(160).collect()
        }
    };

    Ok((
        session,
        Analyzed {
            mode,
            pages,
            slide_width,
            slide_height,
            title,
            model,
            info,
            warnings,
        },
    ))
}

fn preview_core(
    source_path: &str,
    progress: &mut dyn FnMut(&str, usize, usize),
) -> Result<PreviewResult, String> {
    let source = PathBuf::from(source_path);
    let (mut session, analyzed) = analyze_session(&source, progress)?;
    let total = analyzed.pages.len();

    let root = sessions_root();
    fs::create_dir_all(&root).map_err(|error| format!("无法创建缓存目录：{error}"))?;
    let session_id = new_session_id();
    let session_dir = root.join(&session_id);
    fs::create_dir_all(&session_dir).map_err(|error| format!("无法创建会话目录：{error}"))?;

    let scale = PREVIEW_LONG_EDGE as f64 / analyzed.slide_width.max(analyzed.slide_height);

    let build = (|| -> Result<PreviewResult, String> {
        let mut pages_out = Vec::with_capacity(total);
        for (index, page) in analyzed.pages.iter().enumerate() {
            progress("preview", index + 1, total);
            let jpeg = session.screenshot(*page, scale, Some(82))?;
            let decoded = image::load_from_memory(&jpeg)
                .map_err(|error| format!("无法读取预览图：{error}"))?;
            pages_out.push(PreviewPage {
                index: index + 1,
                width: decoded.width(),
                height: decoded.height(),
                thumb: format!(
                    "data:image/jpeg;base64,{}",
                    base64::Engine::encode(
                        &base64::engine::general_purpose::STANDARD,
                        &jpeg
                    )
                ),
            });
        }

        let (len, modified) = source_stamp(&source)?;
        let meta = SessionMeta {
            version: SESSION_VERSION,
            title: analyzed.title.clone(),
            source: source.to_string_lossy().into_owned(),
            mode: analyzed.mode.clone(),
            page_count: total,
            slide_width_px: analyzed.slide_width,
            slide_height_px: analyzed.slide_height,
            source_len: len,
            source_modified_ms: modified,
        };
        fs::write(
            session_dir.join("meta.json"),
            serde_json::to_vec(&meta).map_err(|error| error.to_string())?,
        )
        .map_err(|error| format!("无法保存会话信息：{error}"))?;

        Ok(PreviewResult {
            session_id: session_id.clone(),
            title: analyzed.title.clone(),
            page_count: total,
            pages: pages_out,
            slide_width_in: analyzed.slide_width / 96.0,
            slide_height_in: analyzed.slide_height / 96.0,
            slide_width_px: analyzed.slide_width,
            slide_height_px: analyzed.slide_height,
            info: analyzed.info.clone(),
            warnings: analyzed.warnings.clone(),
        })
    })();

    match build {
        Ok(result) => {
            prune_sessions(&root, &session_id);
            Ok(result)
        }
        Err(error) => {
            let _ = fs::remove_dir_all(&session_dir);
            Err(error)
        }
    }
}

fn prune_sessions(root: &Path, keep: &str) {
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };
    let mut directories: Vec<(SystemTime, PathBuf)> = entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.is_dir())
        .filter(|path| {
            path.file_name()
                .and_then(|value| value.to_str())
                .map(valid_session_id)
                .unwrap_or(false)
        })
        .filter_map(|path| {
            let modified = fs::metadata(&path).ok()?.modified().ok()?;
            Some((modified, path))
        })
        .collect();
    directories.sort_by(|left, right| right.0.cmp(&left.0));
    for (index, (_, path)) in directories.into_iter().enumerate() {
        let name = path
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or_default();
        if name == keep || index < 3 {
            continue;
        }
        let _ = fs::remove_dir_all(&path);
    }
}

fn prune_sources(root: &Path, keep: &Path) {
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };
    let mut directories: Vec<(SystemTime, PathBuf)> = entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.is_dir())
        .filter_map(|path| {
            let modified = fs::metadata(&path).ok()?.modified().ok()?;
            Some((modified, path))
        })
        .collect();
    directories.sort_by(|left, right| right.0.cmp(&left.0));
    for (index, (_, path)) in directories.into_iter().enumerate() {
        if path == keep || index < 8 {
            continue;
        }
        let _ = fs::remove_dir_all(&path);
    }
}

fn safe_source_stem(name: &str) -> String {
    let raw = Path::new(name)
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("document");
    let cleaned: String = raw
        .chars()
        .map(|ch| {
            if matches!(ch, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
                || ch.is_control()
            {
                '_'
            } else {
                ch
            }
        })
        .take(80)
        .collect();
    let trimmed = cleaned.trim().trim_end_matches('.').trim();
    if trimmed.is_empty() {
        "document".to_string()
    } else {
        trimmed.to_string()
    }
}

/// Accepts the text of a dropped, self-contained HTML file (one without
/// relative asset references) and stores it under a temporary path that the
/// regular preview pipeline can render.
#[tauri::command]
pub fn html2ppt_import_html(html: String, name: String) -> Result<String, String> {
    if html.len() > 60 * 1024 * 1024 {
        return Err("HTML 文件过大，请通过「选择 HTML」打开原文件。".to_string());
    }
    let root = sessions_root().join("sources");
    fs::create_dir_all(&root).map_err(|error| format!("无法创建临时目录：{error}"))?;
    let directory = root.join(new_session_id());
    fs::create_dir_all(&directory).map_err(|error| format!("无法创建临时目录：{error}"))?;
    let path = directory.join(format!("{}.html", safe_source_stem(&name)));
    fs::write(&path, html.as_bytes()).map_err(|error| format!("无法写入临时 HTML：{error}"))?;
    prune_sources(&root, &directory);
    Ok(path.to_string_lossy().into_owned())
}

fn encode_png(image: DynamicImage) -> Result<Vec<u8>, String> {
    let mut buffer = Vec::new();
    image
        .write_to(&mut std::io::Cursor::new(&mut buffer), ImageFormat::Png)
        .map_err(|error| format!("无法编码图片：{error}"))?;
    Ok(buffer)
}

fn crop_png(raw: &DynamicImage, image: &ExtractedImage, factor: f64) -> Result<Vec<u8>, String> {
    let max_x = raw.width() as f64;
    let max_y = raw.height() as f64;
    let x0 = ((image.x * factor).floor()).clamp(0.0, max_x);
    let y0 = ((image.y * factor).floor()).clamp(0.0, max_y);
    let x1 = (((image.x + image.w) * factor).ceil()).clamp(0.0, max_x);
    let y1 = (((image.y + image.h) * factor).ceil()).clamp(0.0, max_y);
    let width = (x1 - x0).round() as u32;
    let height = (y1 - y0).round() as u32;
    if width < 1 || height < 1 {
        return Err("图片区域为空".to_string());
    }
    let cropped = crop_imm(raw, x0.round() as u32, y0.round() as u32, width, height).to_image();
    encode_png(DynamicImage::ImageRgba8(cropped))
}

fn describe_run(run: &ExtractedRun) -> pptx::TextRun {
    pptx::TextRun {
        text: run.text.clone(),
        font: if run.font.trim().is_empty() {
            "Microsoft YaHei".to_string()
        } else {
            run.font.clone()
        },
        east_asian_font: if run.ea.trim().is_empty() {
            "Microsoft YaHei".to_string()
        } else {
            run.ea.clone()
        },
        size_px: run.size,
        weight: run.weight,
        italic: run.italic,
        color: run.color,
        alpha: run.alpha.clamp(0.0, 1.0),
        underline: run.underline,
        strike: run.strike,
        spacing_px: run.spacing,
        valign: run.valign,
    }
}

fn export_core(
    session_id: &str,
    clarity: u32,
    output_path: &str,
    progress: &mut dyn FnMut(&str, usize, usize),
) -> Result<ExportResult, String> {
    if !valid_session_id(session_id) {
        return Err("转换会话无效，请重新生成预览。".to_string());
    }
    if !(MIN_CLARITY..=MAX_CLARITY).contains(&clarity) {
        return Err("清晰度超出支持范围。".to_string());
    }
    let session_dir = sessions_root().join(session_id);
    let meta_path = session_dir.join("meta.json");
    if !meta_path.is_file() {
        return Err("预览已经失效，请重新生成预览后再导出。".to_string());
    }
    let meta: SessionMeta = serde_json::from_slice(
        &fs::read(&meta_path).map_err(|error| format!("无法读取会话信息：{error}"))?,
    )
    .map_err(|_| "会话信息已损坏，请重新生成预览。".to_string())?;
    if meta.version != SESSION_VERSION {
        return Err("预览已经失效，请重新生成预览后再导出。".to_string());
    }
    let source = PathBuf::from(&meta.source);
    let (len, modified) = source_stamp(&source)?;
    if len != meta.source_len || modified != meta.source_modified_ms {
        return Err("源 HTML 文件在预览后发生了改动，请重新生成预览后再导出。".to_string());
    }

    let mut target = PathBuf::from(output_path);
    if target.as_os_str().is_empty() {
        return Err("请选择保存位置。".to_string());
    }
    let has_pptx_extension = target
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.eq_ignore_ascii_case("pptx"))
        .unwrap_or(false);
    if !has_pptx_extension {
        let mut name = target.file_name().unwrap_or_default().to_os_string();
        name.push(".pptx");
        target.set_file_name(name);
    }
    let parent = target
        .parent()
        .filter(|path| !path.as_os_str().is_empty())
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."));
    if !parent.is_dir() {
        return Err("保存位置不存在，请重新选择。".to_string());
    }

    let (mut session, analyzed) = analyze_session(&source, progress)?;
    if analyzed.pages.len() != meta.page_count
        || (analyzed.slide_width - meta.slide_width_px).abs() > 0.5
        || (analyzed.slide_height - meta.slide_height_px).abs() > 0.5
    {
        return Err("HTML 的页面结构在预览后发生了变化，请重新生成预览后再导出。".to_string());
    }
    let total = analyzed.pages.len();
    let slide_width = analyzed.slide_width;
    let slide_height = analyzed.slide_height;
    let scale = clarity as f64 / slide_width.max(slide_height);
    let emu_width = px_to_emu(slide_width);
    let emu_height = px_to_emu(slide_height);
    let mut warnings = analyzed.warnings.clone();

    let mut lines_by_page: Vec<Vec<&ExtractedLine>> = vec![Vec::new(); total];
    for line in &analyzed.model.lines {
        if line.page < total {
            lines_by_page[line.page].push(line);
        }
    }
    for lines in &mut lines_by_page {
        lines.sort_by(|left, right| {
            left.order
                .cmp(&right.order)
                .then(left.y.partial_cmp(&right.y).unwrap_or(std::cmp::Ordering::Equal))
                .then(left.x.partial_cmp(&right.x).unwrap_or(std::cmp::Ordering::Equal))
        });
    }
    let mut images_by_page: Vec<Vec<&ExtractedImage>> = vec![Vec::new(); total];
    for image in &analyzed.model.images {
        if image.page < total {
            images_by_page[image.page].push(image);
        }
    }
    for images in &mut images_by_page {
        images.sort_by(|left, right| {
            left.order
                .cmp(&right.order)
                .then(left.y.partial_cmp(&right.y).unwrap_or(std::cmp::Ordering::Equal))
                .then(left.x.partial_cmp(&right.x).unwrap_or(std::cmp::Ordering::Equal))
        });
    }

    let work_dir = session_dir.join("work");
    let _ = fs::remove_dir_all(&work_dir);
    fs::create_dir_all(&work_dir).map_err(|error| format!("无法创建临时工作目录：{error}"))?;
    let temp_path = session_dir.join(format!("export-{}.pptx", new_session_id()));

    let export = (|| -> Result<u64, String> {
        // 1. Original screenshots are only needed where pictures will be cut out.
        for (index, page) in analyzed.pages.iter().enumerate() {
            if images_by_page[index].is_empty() {
                continue;
            }
            progress("capture", index + 1, total);
            let png = session.screenshot(*page, scale, None)?;
            fs::write(work_dir.join(format!("raw-{index}.png")), png)
                .map_err(|error| format!("无法保存页面截图：{error}"))?;
        }

        // 2. Hide text and replaced elements, then capture the pure decoration.
        session.hide_foreground()?;
        for (index, page) in analyzed.pages.iter().enumerate() {
            progress("background", index + 1, total);
            let png = session.screenshot(*page, scale, None)?;
            fs::write(work_dir.join(format!("bg-{index}.png")), png)
                .map_err(|error| format!("无法保存背景截图：{error}"))?;
        }
        drop(session);

        // 3. Assemble the presentation from native shapes.
        let options = pptx::PptxOptions {
            title: &analyzed.title,
            author: "叮当",
            width_emu: emu_width,
            height_emu: emu_height,
        };
        pptx::write_pptx(&temp_path, &options, total, |index| {
            progress("build", index + 1, total);
            let background = fs::read(work_dir.join(format!("bg-{index}.png")))
                .map_err(|error| format!("无法读取第 {} 页背景：{error}", index + 1))?;

            let raw = if images_by_page[index].is_empty() {
                None
            } else {
                let bytes = fs::read(work_dir.join(format!("raw-{index}.png")))
                    .map_err(|error| format!("无法读取第 {} 页截图：{error}", index + 1))?;
                Some(
                    image::load_from_memory(&bytes)
                        .map_err(|error| format!("无法解析第 {} 页截图：{error}", index + 1))?,
                )
            };

            // Merge text lines and pictures in document paint order.
            enum Entry {
                Text(usize),
                Image(usize),
            }
            let mut order: Vec<(u64, f64, f64, Entry)> = Vec::new();
            for (line_index, line) in lines_by_page[index].iter().enumerate() {
                order.push((line.order, line.y, line.x, Entry::Text(line_index)));
            }
            for (image_index, image) in images_by_page[index].iter().enumerate() {
                order.push((image.order, image.y, image.x, Entry::Image(image_index)));
            }
            order.sort_by(|left, right| {
                left.0
                    .cmp(&right.0)
                    .then(left.1.partial_cmp(&right.1).unwrap_or(std::cmp::Ordering::Equal))
                    .then(left.2.partial_cmp(&right.2).unwrap_or(std::cmp::Ordering::Equal))
            });

            let mut shapes = Vec::with_capacity(order.len());
            for (_, _, _, entry) in order {
                match entry {
                    Entry::Text(line_index) => {
                        let line = lines_by_page[index][line_index];
                        // Chrome's Range rect starts at the font's ascent box, while
                        // PowerPoint anchors the first line slightly higher inside a
                        // top-anchored text frame. Half of the difference is leading;
                        // this small font-relative nudge lines the ink up with the
                        // browser rendering.
                        let leading = line
                            .runs
                            .iter()
                            .map(|run| run.size)
                            .fold(0.0_f64, f64::max)
                            * 0.125;
                        let runs = line.runs.iter().map(describe_run).collect();
                        shapes.push(pptx::SlideShape::Text(pptx::TextLine {
                            x: px_to_emu(line.x),
                            y: px_to_emu(line.y + leading),
                            width: px_to_emu(line.w.max(1.0)),
                            height: px_to_emu(line.h.max(1.0)),
                            runs,
                            text: line.text.clone(),
                        }));
                    }
                    Entry::Image(image_index) => {
                        let image = images_by_page[index][image_index];
                        let Some(ref raw) = raw else {
                            continue;
                        };
                        match crop_png(raw, image, scale) {
                            Ok(png) => {
                                let description = if image.name.trim().is_empty() {
                                    format!("HTML 图片（{}）", image.kind)
                                } else {
                                    image.name.clone()
                                };
                                shapes.push(pptx::SlideShape::Picture(pptx::PictureShape {
                                    x: px_to_emu(image.x),
                                    y: px_to_emu(image.y),
                                    width: px_to_emu(image.w.max(1.0)),
                                    height: px_to_emu(image.h.max(1.0)),
                                    png,
                                    name: image.name.clone(),
                                    description,
                                }));
                            }
                            Err(error) => {
                                warnings.push(format!("第 {} 页有一张图片未能提取：{error}", index + 1));
                            }
                        }
                    }
                }
            }

            Ok(pptx::SlideContent {
                background_png: background,
                shapes,
            })
        })?;

        if fs::rename(&temp_path, &target).is_err() {
            fs::copy(&temp_path, &target)
                .map_err(|error| format!("无法写入目标文件（可能正被其他程序占用）：{error}"))?;
            let _ = fs::remove_file(&temp_path);
        }
        let size = fs::metadata(&target)
            .map(|value| value.len())
            .map_err(|error| format!("无法读取导出的文件：{error}"))?;
        Ok(size)
    })();

    let _ = fs::remove_dir_all(&work_dir);

    match export {
        Ok(size) => Ok(ExportResult {
            path: target.to_string_lossy().into_owned(),
            page_count: total,
            bytes: size,
            warnings: warnings.clone(),
        }),
        Err(error) => {
            let _ = fs::remove_file(&temp_path);
            Err(error)
        }
    }
}

#[tauri::command]
pub async fn html2ppt_preview(app: AppHandle, path: String) -> Result<PreviewResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut progress = |stage: &str, current: usize, total: usize| {
            emit_progress(&app, stage, current, total);
        };
        preview_core(&path, &mut progress)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn html2ppt_export(
    app: AppHandle,
    session_id: String,
    clarity: u32,
    path: String,
) -> Result<ExportResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut progress = |stage: &str, current: usize, total: usize| {
            emit_progress(&app, stage, current, total);
        };
        export_core(&session_id, clarity, &path, &mut progress)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    const SAMPLE: &str = r##"<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>可编辑转换测试</title>
<style>
  @page { size: 1280px 720px; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { font-family: "Microsoft YaHei", sans-serif; color: #0f172a; }
  .slide { width: 1280px; height: 720px; overflow: hidden; position: relative; break-after: page; page-break-after: always; }
  .slide:last-child { break-after: auto; page-break-after: auto; }
  .one { background: linear-gradient(135deg, #0f172a, #1d4ed8 60%, #0ea5e9); color: #fff; padding: 96px; }
  .one h1 { font-size: 80px; margin: 0 0 24px; letter-spacing: -1px; }
  .one p { font-size: 28px; color: #bae6fd; }
  .one .accent { color: #fde68a; }
  .two { background: #f8fafc; padding: 72px 88px; }
  .two h2 { font-size: 44px; margin: 0 0 32px; color: #2563eb; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 24px; }
  .card { padding: 28px; background: #fff; border-radius: 18px; box-shadow: 0 12px 26px rgba(15,23,42,.12); }
  .card h3 { font-size: 26px; margin: 0 0 10px; }
  .card p { font-size: 18px; line-height: 1.7; color: #475569; margin: 0; }
  .icon { display: block; width: 56px; height: 56px; margin-bottom: 14px; }
</style></head>
<body>
  <section class="slide one"><h1>样式保真</h1><p>渐变、字体、间距与浏览器渲染一致。<span class="accent">文字可编辑。</span></p></section>
  <section class="slide two"><h2>三栏卡片</h2><div class="grid">
    <div class="card"><svg class="icon" viewBox="0 0 56 56"><rect width="56" height="56" rx="14" fill="#2563eb"/><path d="M16 29l8 8 16-18" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg><h3>字体</h3><p>文字是真正的文本框，可以继续改。</p></div>
    <div class="card"><h3>布局</h3><p>网格、圆角与阴影原样保留。</p></div>
    <div class="card"><h3>图片</h3><p>每张图片都是独立对象，可以移动和替换。</p></div>
  </div></section>
</body></html>"##;

    #[test]
    fn editable_pipeline_smoke() {
        let dir = std::env::temp_dir().join("toolbox-html2ppt-test");
        fs::create_dir_all(&dir).expect("create test dir");
        let default_html = dir.join("sample.html");
        fs::write(&default_html, SAMPLE).expect("write sample");
        let env_html = std::env::var("H2P_HTML").ok();
        let html_path = env_html
            .clone()
            .map(PathBuf::from)
            .unwrap_or_else(|| default_html.clone());
        let clarity: u32 = std::env::var("H2P_CLARITY")
            .ok()
            .and_then(|value| value.parse().ok())
            .unwrap_or(2000);
        let out_path = std::env::var("H2P_OUT")
            .map(PathBuf::from)
            .unwrap_or_else(|_| dir.join("sample-editable.pptx"));

        let mut quiet = |_: &str, _: usize, _: usize| {};
        let preview = preview_core(&html_path.to_string_lossy(), &mut quiet)
            .expect("preview html");
        assert!(preview.page_count >= 1);
        assert_eq!(preview.pages.len(), preview.page_count);
        assert!(preview.pages[0].thumb.starts_with("data:image/jpeg;base64,"));
        println!(
            "preview: {} pages, {:.2}x{:.2} in, {}",
            preview.page_count, preview.slide_width_in, preview.slide_height_in, preview.info
        );

        let mut quiet = |_: &str, _: usize, _: usize| {};
        let exported = export_core(&preview.session_id, clarity, &out_path.to_string_lossy(), &mut quiet)
            .expect("export pptx");
        assert_eq!(exported.page_count, preview.page_count);
        let bytes = fs::read(&out_path).expect("read output");
        assert!(bytes.len() > 5_000, "pptx should not be empty");
        assert_eq!(&bytes[..2], b"PK");
        println!("wrote {} pages, {} bytes to {}", exported.page_count, bytes.len(), out_path.display());

        if env_html.is_none() {
            let file = fs::File::open(&out_path).expect("open pptx");
            let mut archive = zip::ZipArchive::new(file).expect("zip archive");
            let mut slide1 = String::new();
            archive
                .by_name("ppt/slides/slide1.xml")
                .expect("slide1")
                .read_to_string(&mut slide1)
                .expect("read slide1");
            assert!(slide1.contains("<a:t"), "slide should contain editable text");
            assert!(slide1.contains("样式保真"), "text runs should carry the words");
            assert!(slide1.contains("txBox=\"1\""), "text should be real text boxes");
            assert!(slide1.contains("<p:pic>"), "background picture should exist");

            let mut slide2 = String::new();
            archive
                .by_name("ppt/slides/slide2.xml")
                .expect("slide2")
                .read_to_string(&mut slide2)
                .expect("read slide2");
            let pictures = slide2.matches("<p:pic>").count();
            assert!(pictures >= 2, "slide2 should contain the background and the svg image, got {pictures}");
            assert!(slide2.contains("三栏卡片"));
        }
    }
}
