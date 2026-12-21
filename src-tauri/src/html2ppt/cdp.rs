//! Drives a locally installed Chromium-based browser over the DevTools
//! protocol. The real browser engine lays the page out and screenshots it,
//! while a companion script reads the live DOM (text runs, styles and image
//! rectangles) so the presentation can be rebuilt from editable objects.

use std::fs;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use base64::Engine;
use serde_json::{json, Value};
use tungstenite::stream::MaybeTlsStream;
use tungstenite::{Message, WebSocket};
use url::Url;

const VIEWPORT_W: f64 = 1280.0;
const VIEWPORT_H: f64 = 720.0;

const PROBE_JS: &str = include_str!("assets/probe.js");
const EXTRACT_JS: &str = include_str!("assets/extract.js");
const HIDE_CSS: &str = include_str!("assets/hide.css");

#[derive(Debug, Clone, Copy)]
pub struct PageRect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Debug)]
pub struct Probe {
    pub slides: Vec<PageRect>,
    pub page: Option<(f64, f64)>,
    pub title: String,
}

fn value_to_rect(value: &Value) -> Option<PageRect> {
    Some(PageRect {
        x: value.get("x")?.as_f64()?,
        y: value.get("y")?.as_f64()?,
        w: value.get("w")?.as_f64()?,
        h: value.get("h")?.as_f64()?,
    })
}

pub fn rect_value(rect: &PageRect) -> Value {
    json!({ "x": rect.x, "y": rect.y, "w": rect.w, "h": rect.h })
}

pub struct Session {
    child: Child,
    profile_dir: PathBuf,
    socket: WebSocket<MaybeTlsStream<TcpStream>>,
    browser_ws_url: String,
    next_id: u64,
}

impl Session {
    /// Launches the browser on a fresh temporary profile, loads `path` at a
    /// 1280 × 720 viewport and waits for fonts and images.
    pub fn open(path: &Path) -> Result<Self, String> {
        let absolute = fs::canonicalize(path)
            .map_err(|_| "找不到 HTML 文件，可能已被移动或删除".to_string())?;
        let url = Url::from_file_path(&absolute)
            .map_err(|_| "无法解析 HTML 文件路径".to_string())?;

        let mut session = Self::launch()?;
        session.send("Page.enable", json!({}))?;
        session.send("Runtime.enable", json!({}))?;
        session.set_viewport(VIEWPORT_W, VIEWPORT_H)?;

        let navigation = session.send("Page.navigate", json!({ "url": url.as_str() }))?;
        if let Some(error) = navigation.get("errorText").and_then(Value::as_str) {
            if !error.is_empty() {
                return Err(format!("无法打开 HTML：{error}"));
            }
        }

        let deadline = Instant::now() + Duration::from_secs(30);
        loop {
            let state = session.evaluate("document.readyState", false)?;
            if state.as_str() == Some("complete") {
                break;
            }
            if Instant::now() >= deadline {
                return Err("HTML 加载超时。请检查页面中是否有无法访问的外部资源或阻塞脚本。".to_string());
            }
            thread::sleep(Duration::from_millis(60));
        }

        session.wait_for_assets()?;

        let _ = session.evaluate("window.scrollTo(0, 0); true", false)?;
        let style = "html, body { overflow: visible !important; } *, *::before, *::after { animation-duration: 0s !important; animation-delay: 0s !important; transition-duration: 0s !important; transition-delay: 0s !important; }";
        let script = format!(
            "(function () {{ var style = document.createElement('style'); style.id = '__toolbox_html2ppt_prep__'; style.textContent = {}; (document.head || document.documentElement).appendChild(style); return true; }})()",
            serde_json::to_string(style).unwrap_or_else(|_| "\"\"".to_string())
        );
        let _ = session.evaluate(&script, false)?;
        session.settle()?;

        Ok(session)
    }

    fn launch() -> Result<Self, String> {
        let executable = find_browser()?;
        let profile_dir = std::env::temp_dir().join(format!(
            "toolbox-html2ppt-profile-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|value| value.as_nanos())
                .unwrap_or_default()
        ));
        fs::create_dir_all(&profile_dir)
            .map_err(|error| format!("无法创建渲染临时目录：{error}"))?;

        let mut command = Command::new(&executable);
        command
            .arg("--headless=new")
            .arg("--disable-gpu")
            .arg("--hide-scrollbars")
            .arg("--no-first-run")
            .arg("--no-default-browser-check")
            .arg("--disable-extensions")
            .arg("--disable-background-networking")
            .arg("--disable-component-update")
            .arg("--disable-sync")
            .arg("--mute-audio")
            .arg("--allow-file-access-from-files")
            .arg("--force-color-profile=srgb")
            .arg("--remote-debugging-port=0")
            .arg(format!("--user-data-dir={}", profile_dir.display()))
            .arg("--window-size=1280,720")
            .arg("about:blank")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            command.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = command
            .spawn()
            .map_err(|error| format!("无法启动浏览器渲染内核：{error}"))?;

        let port_file = profile_dir.join("DevToolsActivePort");
        let deadline = Instant::now() + Duration::from_secs(20);
        let mut port = 0_u16;
        let mut exit_status = None;
        loop {
            if port_file.is_file() {
                if let Ok(text) = fs::read_to_string(&port_file) {
                    if let Some(line) = text.lines().next() {
                        if let Ok(value) = line.trim().parse::<u16>() {
                            port = value;
                            break;
                        }
                    }
                }
            }
            // Edge sometimes hands the launch off to another process and the
            // directly spawned process exits with code 0 while the real browser
            // is still starting and about to write DevToolsActivePort. Keep
            // waiting for the port file instead of treating that as a failure.
            if exit_status.is_none() {
                if let Ok(Some(status)) = child.try_wait() {
                    exit_status = Some(status);
                }
            }
            if Instant::now() >= deadline {
                break;
            }
            thread::sleep(Duration::from_millis(80));
        }
        if port == 0 {
            let _ = child.kill();
            let _ = child.wait();
            let _ = fs::remove_dir_all(&profile_dir);
            return Err(match exit_status {
                Some(status) => format!("浏览器渲染内核意外退出（{status}）"),
                None => "浏览器渲染内核没有及时就绪".to_string(),
            });
        }

        let browser_ws_url = browser_ws_url(port);
        let deadline = Instant::now() + Duration::from_secs(10);
        let mut last_problem = String::new();
        let socket_url = loop {
            match devtools_json(port, "/json/list") {
                Ok(targets) => {
                    if let Some(url) = targets
                        .as_array()
                        .and_then(|items| {
                            items.iter().find(|item| {
                                item.get("type").and_then(Value::as_str) == Some("page")
                            })
                        })
                        .and_then(|item| item.get("webSocketDebuggerUrl"))
                        .and_then(Value::as_str)
                    {
                        break url.to_string();
                    }
                }
                Err(error) => last_problem = error,
            }
            if Instant::now() >= deadline {
                close_browser(&browser_ws_url);
                let _ = child.kill();
                let _ = child.wait();
                let _ = fs::remove_dir_all(&profile_dir);
                return Err(format!("无法连接浏览器渲染内核{last_problem}"));
            }
            thread::sleep(Duration::from_millis(80));
        };

        let mut socket = match tungstenite::connect(socket_url.as_str()) {
            Ok((socket, _)) => socket,
            Err(error) => {
                close_browser(&browser_ws_url);
                let _ = child.kill();
                let _ = child.wait();
                let _ = fs::remove_dir_all(&profile_dir);
                return Err(format!("无法连接浏览器渲染内核：{error}"));
            }
        };
        if let MaybeTlsStream::Plain(stream) = socket.get_mut() {
            let _ = stream.set_read_timeout(Some(Duration::from_secs(120)));
        }

        Ok(Self {
            child,
            profile_dir,
            socket,
            browser_ws_url,
            next_id: 0,
        })
    }

    fn send(&mut self, method: &str, params: Value) -> Result<Value, String> {
        self.next_id += 1;
        let id = self.next_id;
        let payload = serde_json::to_string(&json!({
            "id": id,
            "method": method,
            "params": params
        }))
        .map_err(|error| format!("无法生成浏览器指令：{error}"))?;
        self.socket
            .send(Message::Text(payload.into()))
            .map_err(|error| format!("无法发送浏览器指令：{error}"))?;

        loop {
            match self.socket.read() {
                Ok(Message::Text(text)) => {
                    let Ok(message) = serde_json::from_str::<Value>(text.as_str()) else {
                        continue;
                    };
                    if message.get("id").and_then(Value::as_u64) != Some(id) {
                        continue;
                    }
                    if let Some(error) = message.get("error") {
                        return Err(format!("浏览器指令执行失败（{method}）：{error}"));
                    }
                    return Ok(message.get("result").cloned().unwrap_or(Value::Null));
                }
                Ok(Message::Binary(_))
                | Ok(Message::Ping(_))
                | Ok(Message::Pong(_))
                | Ok(Message::Frame(_)) => {}
                Ok(Message::Close(_)) => return Err("浏览器渲染内核已关闭连接".to_string()),
                Err(tungstenite::Error::Io(error))
                    if matches!(
                        error.kind(),
                        std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                    ) =>
                {
                    return Err("浏览器渲染超时".to_string());
                }
                Err(error) => return Err(format!("浏览器渲染连接异常：{error}")),
            }
        }
    }

    fn evaluate(&mut self, expression: &str, await_promise: bool) -> Result<Value, String> {
        let result = self.send(
            "Runtime.evaluate",
            json!({
                "expression": expression,
                "awaitPromise": await_promise,
                "returnByValue": true
            }),
        )?;
        if let Some(exception) = result.get("exceptionDetails") {
            let text = exception
                .get("exception")
                .and_then(|value| value.get("description"))
                .and_then(Value::as_str)
                .or_else(|| exception.get("text").and_then(Value::as_str))
                .unwrap_or("页面脚本执行失败");
            return Err(format!("页面脚本执行失败：{text}"));
        }
        Ok(result
            .get("result")
            .and_then(|value| value.get("value"))
            .cloned()
            .unwrap_or(Value::Null))
    }

    fn wait_for_assets(&mut self) -> Result<(), String> {
        // `document.fonts.status` can already read "loaded" before a webfont has
        // been requested; waiting on FontFaceSet.ready waits for the real loads.
        let _ = self.evaluate(
            "(function () { if (!document.fonts || !document.fonts.ready) { return true; } return document.fonts.ready.then(function () { return true; }); })()",
            true,
        )?;

        let deadline = Instant::now() + Duration::from_secs(8);
        loop {
            let pending = self.evaluate(
                "JSON.stringify({images: Array.from(document.images).filter(function (img) { return !img.complete; }).length, ready: document.readyState})",
                false,
            )?;
            let parsed: Value =
                serde_json::from_str(pending.as_str().unwrap_or("{}")).unwrap_or_else(|_| json!({}));
            let images_ready = parsed.get("images").and_then(Value::as_u64) == Some(0);
            if images_ready && parsed.get("ready").and_then(Value::as_str) == Some("complete") {
                break;
            }
            if Instant::now() >= deadline {
                break;
            }
            thread::sleep(Duration::from_millis(80));
        }
        Ok(())
    }

    fn settle(&mut self) -> Result<(), String> {
        let _ = self.evaluate(
            "new Promise(function (resolve) { requestAnimationFrame(function () { requestAnimationFrame(function () { setTimeout(resolve, 120); }); }); })",
            true,
        )?;
        Ok(())
    }

    fn set_viewport(&mut self, width: f64, height: f64) -> Result<(), String> {
        self.send(
            "Emulation.setDeviceMetricsOverride",
            json!({
                "width": width,
                "height": height,
                "deviceScaleFactor": 1,
                "mobile": false
            }),
        )?;
        Ok(())
    }

    pub fn resize_viewport(&mut self, width: f64, height: f64) -> Result<(), String> {
        self.set_viewport(width, height)?;
        thread::sleep(Duration::from_millis(120));
        self.wait_for_assets()?;
        self.settle()
    }

    fn evaluate_json_string(&mut self, expression: &str) -> Result<Value, String> {
        let raw = self.evaluate(expression, false)?;
        let text = raw
            .as_str()
            .ok_or_else(|| "页面没有返回有效的分析结果".to_string())?;
        serde_json::from_str(text).map_err(|error| format!("无法解析页面分析结果：{error}"))
    }

    pub fn probe(&mut self) -> Result<Probe, String> {
        let value = self.evaluate_json_string(PROBE_JS)?;
        let slides = value
            .get("slides")
            .and_then(Value::as_array)
            .map(|items| items.iter().filter_map(value_to_rect).collect::<Vec<_>>())
            .unwrap_or_default();
        let page = value.get("page").and_then(|page| {
            Some((page.get("w")?.as_f64()?, page.get("h")?.as_f64()?))
        });
        Ok(Probe {
            slides,
            page,
            title: value
                .get("title")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string(),
        })
    }

    pub fn extract(&mut self, pages: &[PageRect]) -> Result<Value, String> {
        let config = json!({ "pages": pages.iter().map(rect_value).collect::<Vec<_>>() });
        let script = EXTRACT_JS.replace("__H2P_CONFIG__", &config.to_string());
        let value = self.evaluate_json_string(&script)?;
        if let Some(error) = value.get("error").and_then(Value::as_str) {
            return Err(format!("无法解析页面结构：{error}"));
        }
        Ok(value)
    }

    pub fn scroll_height(&mut self) -> Result<f64, String> {
        let value = self.evaluate(
            "Math.max(document.documentElement.scrollHeight || 0, document.body ? document.body.scrollHeight || 0 : 0, window.innerHeight || 0)",
            false,
        )?;
        value
            .as_f64()
            .ok_or_else(|| "无法读取页面高度".to_string())
    }

    pub fn screenshot(
        &mut self,
        clip: PageRect,
        scale: f64,
        jpeg_quality: Option<u8>,
    ) -> Result<Vec<u8>, String> {
        let mut params = json!({
            "format": if jpeg_quality.is_some() { "jpeg" } else { "png" },
            "clip": {
                "x": clip.x,
                "y": clip.y,
                "width": clip.w,
                "height": clip.h,
                "scale": scale
            },
            "captureBeyondViewport": true,
            "fromSurface": true
        });
        if let Some(quality) = jpeg_quality {
            params["quality"] = json!(quality as u64);
        }
        let result = self.send("Page.captureScreenshot", params)?;
        let data = result
            .get("data")
            .and_then(Value::as_str)
            .ok_or_else(|| "浏览器没有返回页面截图".to_string())?;
        base64::engine::general_purpose::STANDARD
            .decode(data)
            .map_err(|_| "无法解码页面截图".to_string())
    }

    /// Makes text glyphs and replaced image elements transparent so the next
    /// screenshots contain only decoration (backgrounds, borders, shadows).
    pub fn hide_foreground(&mut self) -> Result<(), String> {
        let script = format!(
            "(function () {{ var style = document.createElement('style'); style.id = '__toolbox_html2ppt_bg__'; style.textContent = {}; (document.head || document.documentElement).appendChild(style); document.documentElement.classList.add('__h2p_bg__'); return true; }})()",
            serde_json::to_string(HIDE_CSS).unwrap_or_else(|_| "\"\"".to_string())
        );
        let _ = self.evaluate(&script, false)?;
        let _ = self.evaluate(
            "new Promise(function (resolve) { requestAnimationFrame(function () { setTimeout(resolve, 90); }); })",
            true,
        )?;
        Ok(())
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        let _ = self.socket.close(None);
        // The process we spawned may have handed off to another Edge process,
        // so `child.kill()` alone can miss the browser. Ask it to exit through
        // the browser-level DevTools connection as well.
        close_browser(&self.browser_ws_url);
        let _ = self.child.kill();
        let _ = self.child.wait();
        // Browser shutdown is asynchronous. Do not delay returning the preview
        // result while its temporary profile is still being released.
        let profile_dir = self.profile_dir.clone();
        thread::spawn(move || {
            for _ in 0..60 {
                if fs::remove_dir_all(&profile_dir).is_ok() {
                    break;
                }
                thread::sleep(Duration::from_millis(120));
            }
        });
    }
}

fn browser_ws_url(port: u16) -> String {
    for _ in 0..10 {
        if let Ok(value) = devtools_json(port, "/json/version") {
            if let Some(url) = value.get("webSocketDebuggerUrl").and_then(Value::as_str) {
                return url.to_string();
            }
        }
        thread::sleep(Duration::from_millis(80));
    }
    String::new()
}

fn close_browser(url: &str) {
    if url.is_empty() || !url.starts_with("ws://") {
        return;
    }
    if let Ok((mut socket, _)) = tungstenite::connect(url) {
        let _ = socket.send(Message::Text(
            json!({ "id": 1, "method": "Browser.close" }).to_string().into(),
        ));
        let _ = socket.flush();
        thread::sleep(Duration::from_millis(120));
        let _ = socket.close(None);
    }
}

fn find_browser() -> Result<PathBuf, String> {
    if let Ok(custom) = std::env::var("TOOLBOX_BROWSER_PATH") {
        let path = PathBuf::from(custom.trim());
        if path.is_file() {
            return Ok(path);
        }
    }

    let bases = [
        std::env::var("ProgramFiles(x86)").ok(),
        std::env::var("ProgramFiles").ok(),
        std::env::var("LocalAppData").ok(),
    ];
    let relative = [
        r"Microsoft\Edge\Application\msedge.exe",
        r"Google\Chrome\Application\chrome.exe",
        r"Chromium\Application\chrome.exe",
    ];
    let mut candidates = Vec::new();
    for base in bases.into_iter().flatten() {
        for rel in relative {
            candidates.push(PathBuf::from(&base).join(rel));
        }
    }
    for candidate in candidates {
        if candidate.is_file() {
            return Ok(candidate);
        }
    }

    Err("未找到可用于渲染的 Microsoft Edge 或 Google Chrome 浏览器，请安装其中之一后重试。".to_string())
}

fn devtools_json(port: u16, path: &str) -> Result<Value, String> {
    let address = SocketAddr::from(([127, 0, 0, 1], port));
    let mut stream = TcpStream::connect_timeout(&address, Duration::from_secs(2))
        .map_err(|error| format!("连接调试端口失败：{error}"))?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let request = format!(
        "GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
    );
    stream
        .write_all(request.as_bytes())
        .map_err(|error| format!("发送调试请求失败：{error}"))?;

    // Chrome's DevTools HTTP server keeps the connection alive, so read exactly
    // Content-Length bytes instead of waiting for EOF.
    let mut response = Vec::new();
    let mut header_end: Option<usize> = None;
    let mut content_length: Option<usize> = None;
    let mut buffer = [0_u8; 8192];
    loop {
        match stream.read(&mut buffer) {
            Ok(0) => break,
            Ok(read) => {
                response.extend_from_slice(&buffer[..read]);
                if header_end.is_none() {
                    if let Some(position) =
                        response.windows(4).position(|window| window == b"\r\n\r\n")
                    {
                        header_end = Some(position);
                        let headers =
                            String::from_utf8_lossy(&response[..position]).to_ascii_lowercase();
                        for line in headers.lines() {
                            if let Some(value) = line.strip_prefix("content-length:") {
                                content_length = value.trim().parse::<usize>().ok();
                            }
                        }
                    }
                }
                if let (Some(position), Some(length)) = (header_end, content_length) {
                    if response.len() >= position + 4 + length {
                        break;
                    }
                }
            }
            Err(error)
                if matches!(
                    error.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) =>
            {
                break;
            }
            Err(error) => return Err(format!("读取调试响应失败：{error}")),
        }
    }
    let separator = response
        .windows(4)
        .position(|window| window == b"\r\n\r\n")
        .ok_or_else(|| "调试端口返回了无法识别的响应".to_string())?;
    let headers = String::from_utf8_lossy(&response[..separator]).to_ascii_lowercase();
    let raw_body = &response[separator + 4..];
    let body = if headers.contains("transfer-encoding: chunked") {
        decode_chunked(raw_body)?
    } else if let Some(length) = content_length {
        raw_body[..length.min(raw_body.len())].to_vec()
    } else {
        raw_body.to_vec()
    };
    serde_json::from_slice(&body).map_err(|error| format!("调试端口返回了无效数据：{error}"))
}

fn decode_chunked(body: &[u8]) -> Result<Vec<u8>, String> {
    let mut output = Vec::new();
    let mut position = 0;
    loop {
        let rest = &body[position..];
        let line_end = rest
            .windows(2)
            .position(|window| window == b"\r\n")
            .ok_or_else(|| "调试端口分块响应不完整".to_string())?;
        let line = String::from_utf8_lossy(&rest[..line_end]);
        let size = usize::from_str_radix(line.split(';').next().unwrap_or("").trim(), 16)
            .map_err(|_| "调试端口分块响应格式错误".to_string())?;
        position += line_end + 2;
        if size == 0 {
            break;
        }
        if position + size + 2 > body.len() {
            return Err("调试端口分块响应长度不足".to_string());
        }
        output.extend_from_slice(&body[position..position + size]);
        position += size + 2;
    }
    Ok(output)
}
