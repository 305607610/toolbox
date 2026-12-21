//! OOXML writer for the editable presentation.
//!
//! Every slide contains one decoration background picture (browser rendered
//! boxes, gradients and shadows), plus native PowerPoint objects: one picture
//! per HTML image and one real text frame per rendered text line. Text keeps
//! its editable runs (font, size, weight, colour, spacing).

use std::fs::File;
use std::io::Write;
use std::path::Path;

use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

const XML_DECL: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#;
const NS_A: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";
const NS_R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_P: &str = "http://schemas.openxmlformats.org/presentationml/2006/main";
const NS_REL: &str = "http://schemas.openxmlformats.org/package/2006/relationships";
const REL_IMAGE: &str =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image";
const REL_LAYOUT: &str =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout";
const REL_SLIDE: &str =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide";
const REL_MASTER: &str =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster";

const THEME_XML: &str = include_str!("assets/theme1.xml");
const SLIDE_MASTER_XML: &str = include_str!("assets/slideMaster1.xml");

pub const EMU_PER_INCH: i64 = 914_400;
pub const EMU_PER_CSS_PX: i64 = 9_525;
/// PowerPoint refuses slide dimensions above 56 inches.
pub const MAX_SLIDE_EMU: i64 = 56 * EMU_PER_INCH;

pub struct PptxOptions<'a> {
    pub title: &'a str,
    pub author: &'a str,
    pub width_emu: i64,
    pub height_emu: i64,
}

pub struct TextRun {
    pub text: String,
    pub font: String,
    pub east_asian_font: String,
    pub size_px: f64,
    pub weight: u32,
    pub italic: bool,
    pub color: [u8; 3],
    pub alpha: f64,
    pub underline: bool,
    pub strike: bool,
    pub spacing_px: f64,
    pub valign: i32,
}

pub struct TextLine {
    pub x: i64,
    pub y: i64,
    pub width: i64,
    pub height: i64,
    pub runs: Vec<TextRun>,
    /// Plain text used for the shape name / alt text.
    pub text: String,
}

pub struct PictureShape {
    pub x: i64,
    pub y: i64,
    pub width: i64,
    pub height: i64,
    pub png: Vec<u8>,
    pub name: String,
    pub description: String,
}

pub enum SlideShape {
    Text(TextLine),
    Picture(PictureShape),
}

pub struct SlideContent {
    /// Full-bleed image rendered with text glyphs and images hidden.
    pub background_png: Vec<u8>,
    /// Front-to-back order follows the HTML paint order.
    pub shapes: Vec<SlideShape>,
}

fn xml_escape(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 8);
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            '\t' | '\n' | '\r' => out.push(' '),
            ch if (ch as u32) < 0x20 => {}
            ch => out.push(ch),
        }
    }
    out
}

fn snippet(input: &str, limit: usize) -> String {
    let collapsed = input.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut out = String::new();
    for ch in collapsed.chars() {
        if out.chars().count() >= limit {
            out.push('…');
            break;
        }
        out.push(ch);
    }
    out
}

fn timestamp() -> String {
    let now = time::OffsetDateTime::now_utc();
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z",
        now.year(),
        now.month() as u8,
        now.day(),
        now.hour(),
        now.minute(),
        now.second()
    )
}

fn write_entry<W: Write + std::io::Seek>(
    zip: &mut ZipWriter<W>,
    name: &str,
    data: &[u8],
    compress: bool,
) -> Result<(), String> {
    let method = if compress {
        CompressionMethod::Deflated
    } else {
        CompressionMethod::Stored
    };
    let options = SimpleFileOptions::default().compression_method(method);
    zip.start_file(name, options)
        .map_err(|error| format!("写入 {name} 失败：{error}"))?;
    zip.write_all(data)
        .map_err(|error| format!("写入 {name} 失败：{error}"))
}

fn write_xml<W: Write + std::io::Seek>(
    zip: &mut ZipWriter<W>,
    name: &str,
    data: &str,
) -> Result<(), String> {
    write_entry(zip, name, data.as_bytes(), true)
}

fn content_types(slide_count: usize) -> String {
    let mut slides = String::new();
    for index in 1..=slide_count {
        slides.push_str(&format!(
            r#"<Override PartName="/ppt/slides/slide{index}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>"#
        ));
    }
    format!(
        r#"{XML_DECL}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/ppt/presProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presProps+xml"/><Override PartName="/ppt/viewProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml"/><Override PartName="/ppt/tableStyles.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>{slides}</Types>"#
    )
}

fn root_rels() -> String {
    format!(
        r#"{XML_DECL}<Relationships xmlns="{NS_REL}"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>"#
    )
}

fn presentation_xml(width_emu: i64, height_emu: i64, slide_count: usize) -> String {
    let mut ids = String::new();
    for index in 0..slide_count {
        ids.push_str(&format!(
            r#"<p:sldId id="{}" r:id="rId{}"/>"#,
            256 + index,
            6 + index
        ));
    }
    format!(
        r#"{XML_DECL}<p:presentation xmlns:a="{NS_A}" xmlns:r="{NS_R}" xmlns:p="{NS_P}" saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>{ids}</p:sldIdLst><p:sldSz cx="{width_emu}" cy="{height_emu}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>"#
    )
}

fn presentation_rels(slide_count: usize) -> String {
    let mut rels = format!(
        r#"{XML_DECL}<Relationships xmlns="{NS_REL}"><Relationship Id="rId1" Type="{REL_MASTER}" Target="slideMasters/slideMaster1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/presProps" Target="presProps.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/viewProps" Target="viewProps.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/><Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/tableStyles" Target="tableStyles.xml"/>"#
    );
    for index in 1..=slide_count {
        rels.push_str(&format!(
            r#"<Relationship Id="rId{}" Type="{REL_SLIDE}" Target="slides/slide{index}.xml"/>"#,
            5 + index
        ));
    }
    rels.push_str("</Relationships>");
    rels
}

fn slide_master_rels() -> String {
    format!(
        r#"{XML_DECL}<Relationships xmlns="{NS_REL}"><Relationship Id="rId1" Type="{REL_LAYOUT}" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>"#
    )
}

fn slide_layout_xml() -> String {
    format!(
        r#"{XML_DECL}<p:sldLayout xmlns:a="{NS_A}" xmlns:r="{NS_R}" xmlns:p="{NS_P}" type="blank" preserve="1"><p:cSld name="空白"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>"#
    )
}

fn slide_layout_rels() -> String {
    format!(
        r#"{XML_DECL}<Relationships xmlns="{NS_REL}"><Relationship Id="rId1" Type="{REL_MASTER}" Target="../slideMasters/slideMaster1.xml"/></Relationships>"#
    )
}

fn pres_props_xml() -> String {
    format!(
        r#"{XML_DECL}<p:presentationPr xmlns:a="{NS_A}" xmlns:r="{NS_R}" xmlns:p="{NS_P}"><p:extLst><p:ext uri="{{E76CE94A-603C-4142-B9EB-6D1370010A27}}"><p14:discardImageEditData xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" val="0"/></p:ext><p:ext uri="{{D31A062A-798A-4329-ABDD-BBA856620510}}"><p14:defaultImageDpi xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" val="0"/></p:ext></p:extLst></p:presentationPr>"#
    )
}

fn view_props_xml() -> String {
    format!(
        r#"{XML_DECL}<p:viewPr xmlns:a="{NS_A}" xmlns:r="{NS_R}" xmlns:p="{NS_P}" lastView="sldThumbnailView"><p:normalViewPr><p:restoredLeft sz="15620"/><p:restoredTop sz="94660"/></p:normalViewPr><p:slideViewPr><p:cSldViewPr snapToGrid="0" snapToObjects="1"><p:cViewPr varScale="1"><p:scale><a:sx n="124" d="100"/><a:sy n="124" d="100"/></p:scale><p:origin x="0" y="0"/></p:cViewPr></p:cSldViewPr></p:slideViewPr><p:notesTextViewPr><p:cViewPr><p:scale><a:sx n="100" d="100"/><a:sy n="100" d="100"/></p:scale><p:origin x="0" y="0"/></p:cViewPr></p:notesTextViewPr><p:gridSpacing cx="76200" cy="76200"/></p:viewPr>"#
    )
}

fn table_styles_xml() -> String {
    r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>"#.to_string()
}

fn core_xml(title: &str, author: &str, time: &str) -> String {
    format!(
        r#"{XML_DECL}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>{}</dc:title><dc:creator>{}</dc:creator><cp:lastModifiedBy>{}</cp:lastModifiedBy><cp:revision>1</cp:revision><dcterms:created xsi:type="dcterms:W3CDTF">{time}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">{time}</dcterms:modified></cp:coreProperties>"#,
        xml_escape(title),
        xml_escape(author),
        xml_escape(author),
    )
}

fn app_xml(slide_count: usize) -> String {
    format!(
        r#"{XML_DECL}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>叮当</Application><PresentationFormat>自定义</PresentationFormat><Slides>{slide_count}</Slides><Notes>0</Notes><HiddenSlides>0</HiddenSlides><MMClips>0</MMClips><ScaleCrop>false</ScaleCrop><LinksUpToDate>false</LinksUpToDate><SharedDoc>false</SharedDoc><HyperlinksChanged>false</HyperlinksChanged><AppVersion>1.0</AppVersion></Properties>"#
    )
}

fn bullet(text: &str, limit: usize) -> String {
    let value = snippet(text, limit);
    if value.is_empty() {
        String::new()
    } else {
        format!(" · {value}")
    }
}

fn picture_xml(
    id: usize,
    name: &str,
    description: &str,
    x: i64,
    y: i64,
    width: i64,
    height: i64,
    rel_id: &str,
) -> String {
    format!(
        r#"<p:pic><p:nvPicPr><p:cNvPr id="{id}" name="{}" descr="{}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="{rel_id}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{width}" cy="{height}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>"#,
        xml_escape(name),
        xml_escape(description)
    )
}

fn color_xml(color: [u8; 3], alpha: f64) -> String {
    let alpha_xml = if alpha < 0.999 {
        format!(
            r#"<a:alpha val="{}"/>"#,
            (alpha.clamp(0.0, 1.0) * 100_000.0).round() as i64
        )
    } else {
        String::new()
    };
    format!(
        r#"<a:srgbClr val="{:02X}{:02X}{:02X}">{alpha_xml}</a:srgbClr>"#,
        color[0], color[1], color[2]
    )
}

fn run_xml(run: &TextRun) -> String {
    let mut attributes = String::new();
    let size = (run.size_px * 0.75 * 100.0).round() as i64;
    attributes.push_str(&format!(r#" lang="zh-CN" altLang="en-US" sz="{size}""#));
    if run.weight >= 600 {
        attributes.push_str(r#" b="1""#);
    }
    if run.italic {
        attributes.push_str(r#" i="1""#);
    }
    if run.underline {
        attributes.push_str(r#" u="sng""#);
    }
    if run.strike {
        attributes.push_str(r#" strike="sngStrike""#);
    }
    let spacing = (run.spacing_px * 0.75 * 100.0).round() as i64;
    if spacing != 0 {
        attributes.push_str(&format!(r#" spc="{spacing}""#));
    }
    if run.valign > 0 {
        attributes.push_str(r#" baseline="30000""#);
    } else if run.valign < 0 {
        attributes.push_str(r#" baseline="-25000""#);
    }
    attributes.push_str(r#" dirty="0""#);

    let font = xml_escape(&run.font);
    let east = xml_escape(&run.east_asian_font);
    format!(
        r#"<a:r><a:rPr{attributes}><a:solidFill>{fill}</a:solidFill><a:latin typeface="{font}"/><a:ea typeface="{east}"/><a:cs typeface="{font}"/></a:rPr><a:t xml:space="preserve">{text}</a:t></a:r>"#,
        fill = color_xml(run.color, run.alpha),
        text = xml_escape(&run.text)
    )
}

fn text_shape_xml(id: usize, line: &TextLine, text_index: usize) -> String {
    let mut runs = String::new();
    for run in &line.runs {
        runs.push_str(&run_xml(run));
    }
    let name = format!("文本 {text_index}{}", bullet(&line.text, 18));
    let description = line.text.clone();
    format!(
        r#"<p:sp><p:nvSpPr><p:cNvPr id="{id}" name="{}" descr="{}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{width}" cy="{height}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" rtlCol="0" anchor="t" anchorCtr="0"><a:noAutofit/></a:bodyPr><a:lstStyle/><a:p><a:pPr algn="l"><a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft></a:pPr>{runs}<a:endParaRPr lang="zh-CN"/></a:p></p:txBody></p:sp>"#,
        xml_escape(&name),
        xml_escape(&description),
        x = line.x,
        y = line.y,
        width = line.width,
        height = line.height
    )
}

/// Builds the slide XML and returns it together with the number of
/// relationships that were generated for media objects.
fn slide_xml(
    slide_width: i64,
    slide_height: i64,
    content: &SlideContent,
    background_media_id: usize,
    first_media_id: usize,
) -> (String, usize, Vec<(usize, usize)>) {
    // Media rel ids start at rId2: rId1 is always the blank slide layout.
    let mut next_shape_id = 2_usize;
    let mut next_rel = 2_usize;
    let mut media = Vec::new();

    let mut shapes = String::new();
    // The full-bleed decoration layer is always the bottom-most picture.
    let background_rel = next_rel;
    shapes.push_str(&picture_xml(
        next_shape_id,
        "背景装饰（底图）",
        "HTML 的背景、边框与阴影等装饰层",
        0,
        0,
        slide_width,
        slide_height,
        &format!("rId{background_rel}"),
    ));
    media.push((background_rel, background_media_id));
    next_shape_id += 1;
    next_rel += 1;

    let mut picture_index = 0_usize;
    let mut text_index = 0_usize;
    for shape in &content.shapes {
        match shape {
            SlideShape::Text(line) => {
                text_index += 1;
                shapes.push_str(&text_shape_xml(next_shape_id, line, text_index));
                next_shape_id += 1;
            }
            SlideShape::Picture(picture) => {
                picture_index += 1;
                let rel = next_rel;
                let name = if picture.name.trim().is_empty() {
                    format!("图片 {picture_index}")
                } else {
                    format!("图片 {picture_index} · {}", snippet(&picture.name, 30))
                };
                shapes.push_str(&picture_xml(
                    next_shape_id,
                    &name,
                    &picture.description,
                    picture.x,
                    picture.y,
                    picture.width,
                    picture.height,
                    &format!("rId{rel}"),
                ));
                media.push((rel, first_media_id + picture_index - 1));
                next_shape_id += 1;
                next_rel += 1;
            }
        }
    }

    let xml = format!(
        r#"{XML_DECL}<p:sld xmlns:a="{NS_A}" xmlns:r="{NS_R}" xmlns:p="{NS_P}"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>{shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>"#
    );
    (xml, media.len(), media)
}

fn slide_rels(media: &[(usize, usize)]) -> String {
    let mut rels = format!(
        r#"{XML_DECL}<Relationships xmlns="{NS_REL}"><Relationship Id="rId1" Type="{REL_LAYOUT}" Target="../slideLayouts/slideLayout1.xml"/>"#
    );
    for (rel_id, media_id) in media {
        rels.push_str(&format!(
            r#"<Relationship Id="rId{rel_id}" Type="{REL_IMAGE}" Target="../media/image{media_id}.png"/>"#
        ));
    }
    rels.push_str("</Relationships>");
    rels
}

/// Builds the deck at `out`. The callback is invoked once per slide in order
/// and returns everything needed to write that slide; its data is released
/// immediately after the slide has been written.
pub fn write_pptx<F>(
    out: &Path,
    options: &PptxOptions<'_>,
    slide_count: usize,
    mut slide_for_index: F,
) -> Result<(), String>
where
    F: FnMut(usize) -> Result<SlideContent, String>,
{
    if slide_count == 0 {
        return Err("没有可导出的页面".to_string());
    }
    if options.width_emu <= 0
        || options.height_emu <= 0
        || options.width_emu > MAX_SLIDE_EMU
        || options.height_emu > MAX_SLIDE_EMU
    {
        return Err("页面尺寸超出 PPT 支持的范围".to_string());
    }

    let file = File::create(out).map_err(|error| format!("无法创建 PPTX 文件：{error}"))?;
    let mut zip = ZipWriter::new(std::io::BufWriter::new(file));
    let stamp = timestamp();

    write_xml(&mut zip, "[Content_Types].xml", &content_types(slide_count))?;
    write_xml(&mut zip, "_rels/.rels", &root_rels())?;
    write_xml(
        &mut zip,
        "ppt/presentation.xml",
        &presentation_xml(options.width_emu, options.height_emu, slide_count),
    )?;
    write_xml(
        &mut zip,
        "ppt/_rels/presentation.xml.rels",
        &presentation_rels(slide_count),
    )?;
    write_xml(&mut zip, "ppt/presProps.xml", &pres_props_xml())?;
    write_xml(&mut zip, "ppt/viewProps.xml", &view_props_xml())?;
    write_xml(&mut zip, "ppt/tableStyles.xml", &table_styles_xml())?;
    write_xml(&mut zip, "ppt/theme/theme1.xml", THEME_XML)?;
    write_xml(&mut zip, "ppt/slideMasters/slideMaster1.xml", SLIDE_MASTER_XML)?;
    write_xml(
        &mut zip,
        "ppt/slideMasters/_rels/slideMaster1.xml.rels",
        &slide_master_rels(),
    )?;
    write_xml(
        &mut zip,
        "ppt/slideLayouts/slideLayout1.xml",
        &slide_layout_xml(),
    )?;
    write_xml(
        &mut zip,
        "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
        &slide_layout_rels(),
    )?;
    write_xml(
        &mut zip,
        "docProps/core.xml",
        &core_xml(options.title, options.author, &stamp),
    )?;
    write_xml(&mut zip, "docProps/app.xml", &app_xml(slide_count))?;

    let mut next_media_id = 1_usize;
    for index in 0..slide_count {
        let page = index + 1;
        let content = slide_for_index(index)?;
        if content.background_png.is_empty() {
            return Err(format!("第 {page} 页背景渲染结果为空"));
        }
        let background_id = next_media_id;
        next_media_id += 1;
        write_entry(
            &mut zip,
            &format!("ppt/media/image{background_id}.png"),
            &content.background_png,
            false,
        )?;

        let first_picture_id = next_media_id;
        let (xml, _, media) = slide_xml(
            options.width_emu,
            options.height_emu,
            &content,
            background_id,
            first_picture_id,
        );
        let mut picture_id = first_picture_id;
        for shape in &content.shapes {
            if let SlideShape::Picture(picture) = shape {
                if picture.png.is_empty() {
                    return Err(format!("第 {page} 页的图片为空"));
                }
                write_entry(
                    &mut zip,
                    &format!("ppt/media/image{picture_id}.png"),
                    &picture.png,
                    false,
                )?;
                picture_id += 1;
            }
        }
        next_media_id = picture_id;

        write_xml(&mut zip, &format!("ppt/slides/slide{page}.xml"), &xml)?;
        write_xml(
            &mut zip,
            &format!("ppt/slides/_rels/slide{page}.xml.rels"),
            &slide_rels(&media),
        )?;
    }

    let mut writer = zip
        .finish()
        .map_err(|error| format!("写入 PPTX 失败：{error}"))?;
    writer
        .flush()
        .map_err(|error| format!("写入 PPTX 失败：{error}"))?;
    Ok(())
}
