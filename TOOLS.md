# 工具功能模块

本文档定义本轮新增的十一个工具。每个工具先列功能模块与交互，再列输入输出和实现边界；实现完成后在对应模块前标记 `[x]`。

**状态：十一个工具已全部实现并接入工作台。**

## 分组调整

| 分组 | 工具 |
| --- | --- |
| 文书 | 电子印章、PDF 转 HTML、HTML 转 PPT、PDF 工具箱、文本编码转换 |
| 图像 | 图片压缩、证件照、图片格式转换、图片处理、ICO 图标生成、二维码 |
| 音频 | 音频转换 |
| 开发 | 密钥生成、随机密码、JSON 格式化、Base64 / URL 编解码、颜色转换、文本对比、WireGuard 转 Clash |
| 系统 | 禁用 Windows 更新、Windows 常用开关、端口 / 进程查看、文件占用 / 解锁 |

---

## 1. 图片格式转换

把一批图片统一转成 JPG、PNG 或 WebP，不改构图、不压缩到指定体积。

### 功能模块

- [x] 批量导入：拖入或选择多张图片；支持 JPG、PNG、WebP、GIF（首帧）、BMP、AVIF；跳过重复文件并提示不支持的格式。
- [x] 输出格式：JPG / PNG / WebP 三选一；JPG 自动铺白色背景，透明区域不会变黑。
- [x] 质量：JPG / WebP 可调 30–100；PNG 不显示质量。
- [x] 背景色：输出 JPG 时可选择透明区域的填充色，默认白色。
- [x] 尺寸：保持原图像素尺寸，只换编码格式。
- [x] 逐张结果：列表显示原尺寸/体积 → 新格式/体积，失败项单独标出。
- [x] 对比预览：点击任意一张，左右对比原图与转换结果。
- [x] 导出：单张导出，或全部导出到同一文件夹；文件名追加「_转换」避免覆盖原图。

### 输入输出

- 输入：一个或多个图片文件。
- 输出：同数量、同尺寸的 JPG / PNG / WebP 文件。
- 边界：GIF 只取首帧；HEIC、TIFF 暂不支持，遇到时提示改用原图导出。

---

## 2. 图片处理

对一批图片应用同一组旋转、翻转、裁剪、缩放与水印操作。

### 功能模块

- [x] 批量导入：与图片格式转换共用文件选择、去重、拖放和列表交互。
- [x] 旋转：顺时针 90° / 180° / 270°；不损失画质。
- [x] 翻转：水平、垂直可分别开关。
- [x] 裁剪：原始比例、1:1、4:3、3:4、16:9、9:16 六种比例，居中裁剪。
- [x] 缩放：保持原尺寸、限制长边（像素）、按百分比缩放三种模式；不放大原图。
- [x] 文字水印：内容、字号（按图片宽度百分比）、颜色、九宫格位置、边距（按图片宽度百分比）、粗体开关。
- [x] 输出：自动 / JPG / PNG / WebP；JPG 与 WebP 可调质量；JPG 铺白底。
- [x] 逐张结果与对比预览：显示处理前后尺寸、体积和格式。
- [x] 导出：单张或全部导出，文件名追加「_处理」。

### 输入输出

- 输入：一个或多个图片文件。
- 输出：应用相同设置后的图片文件。
- 操作顺序：居中裁剪 → 旋转/翻转 → 缩放 → 水印 → 编码。

---

## 3. 二维码

生成二维码，或从图片/剪贴板中识别二维码。

### 功能模块

- [x] 生成：内容类型为文本/网址或 WiFi；文本直接编码，WiFi 按 `WIFI:T:WPA;S:ssid;P:password;;` 规范拼装并转义特殊字符。
- [x] 外观：尺寸 128–1024 px、静区 0–8 模块、纠错等级 L/M/Q/H、前景色、背景色。
- [x] 实时预览：右侧画布随参数更新；内容为空时显示占位状态。
- [x] 导出：PNG（按所选尺寸）与 SVG（矢量）。
- [x] 识别：拖入、选择图片，或从剪贴板粘贴；解码后在结果卡片显示内容，可复制。
- [x] 识别结果类型提示：网址、WiFi、纯文本；网址提供「在浏览器打开」。
- [x] 失败反馈：未识别到二维码、图片无法读取时给出明确提示。

### 输入输出

- 生成输入：文本或 WiFi 参数。
- 生成输出：PNG / SVG。
- 识别输入：PNG / JPG / WebP / GIF / BMP 图片。
- 识别输出：二维码文本内容。
- 边界：识别只处理单张图片中的第一个二维码；不调用摄像头。

---

## 4. JSON 格式化

校验、格式化、压缩和整理 JSON 文本。

### 功能模块

- [x] 输入：可编辑文本框；支持打开 `.json` 文件、从剪贴板粘贴、清空。
- [x] 格式化：缩进 2 空格 / 4 空格 / Tab；解析后重新序列化。
- [x] 压缩：去掉所有非必要空白。
- [x] 校验：解析错误时显示错误原因与行列位置；成功时提示对象/数组结构。
- [x] 键名排序：递归按字母序重排对象键，数组顺序保持不变。
- [x] 转义 / 反转义：把整段 JSON 转成带引号的转义字符串，或还原。
- [x] 输出：右侧只读高亮视图；字符串、数字、布尔、null、键名分色显示。
- [x] 统计：输入/输出的字符数与行数。
- [x] 复制与保存：复制结果、另存为 `.json` 文件。

### 输入输出

- 输入：JSON 文本或 `.json` 文件。
- 输出：格式化/压缩/排序后的 JSON 文本；另存为 `.json`。
- 边界：只处理标准 JSON，不支持 JSON5、注释和尾逗号。

---

## 5. Base64 / URL 编解码

文本与文件的 Base64 转换，以及 URL 编码解码。

### 功能模块

- [x] 模式切换：Base64 与 URL 两个标签页。
- [x] Base64 文本：编码/解码双向切换，UTF-8 安全；解码兼容 URL-safe 字符与缺失的 `=` 补位。
- [x] Base64 文件：选择任意文件 → 生成 Base64（可切换纯 Base64 / Data URL）；粘贴 Base64 → 还原为文件并保存。
- [x] URL 编码：组件编码（`encodeURIComponent`）与完整链接编码（`encodeURI`）两种范围。
- [x] URL 解码：对应两种范围的解码；非法百分号编码给出错误提示。
- [x] 查询参数：解析完整 URL 的查询字符串为键值表，可复制单个值。
- [x] 通用操作：实时转换、交换输入输出、复制结果、清空。
- [x] 统计：字符数、字节数。

### 输入输出

- 输入：文本、文件、URL。
- 输出：文本、Base64、Data URL、还原后的文件。
- 边界：不做加密，不把 Base64 当安全手段。

---

## 6. PDF 工具箱

围绕现有 PDF 做页面级与叠加级处理，全部本地完成。

### 功能模块

- [x] 合并：选择多个 PDF，可上移/下移调整顺序；合并为一个 PDF。
- [x] 提取页面：输入页码范围（如 `1-3,5`），复制到新 PDF。
- [x] 删除页面：输入要删除的页码范围，保留其余页面。
- [x] 旋转页面：指定页码范围，顺时针旋转 90° / 180° / 270°。
- [x] 图片转 PDF：选择多张图片，按顺序每张一页；A4 或图片原尺寸；纵向/横向；页边距可调。
- [x] 文字水印：内容、字号、颜色、九宫格位置、页边距、应用页面范围。
- [x] 图片盖章：选择 PNG/JPG 印章或签名图片，设置宽度百分比、九宫格位置、页边距、应用页面范围；保留 PNG 透明通道。
- [x] 移除密码：输入密码后另存为无密码 PDF。
- [x] 文件信息：读取每个 PDF 的页数与体积，作为范围校验依据。
- [x] 导出：统一保存对话框，写入用户选择的路径。

### 输入输出

- 输入：一个或多个 PDF；图片；印章 PNG/JPG。
- 输出：新的 PDF 文件。
- 边界：不提供在线服务；加密 PDF 需要输入密码；页面范围越界时阻止导出并提示。

### 实现要点

- 页面复制、合并、旋转、水印、盖章使用 PDFium（`pdfium-render`），保留文字与矢量内容。
- 图片转 PDF 使用 `image` 解码、PDFium 创建页面与图片对象。
- 加密 PDF 的打开与另存依赖 PDFium 的密码加载能力。
- 所有命令通过 Tauri `invoke` 调用 Rust，文件读写走本地路径，不经过网络。
---

## 7. 音频转换

把网易云、QQ 音乐、酷狗、酷我下载的加密音频还原成通用格式，并在本机完成转码。

### 功能模块

- [x] 批量导入：拖入或选择多个音频文件；支持 NCM、QMCv1、QMCv2（mflac/mgg）、KGM/KGMA/VPR、KWM，以及常见 MP3/FLAC/WAV/M4A/OGG 等。
- [x] 自动识别：按文件头与扩展名判断平台与加密方式；每条显示原格式、解出格式、时长、码率与是否加密。
- [x] 解密：网易云 NCM、QQ 音乐 QMCv1/QMCv2（文件尾部 ekey 与 QTag）、酷狗 KGM/KGMA/VPR（T2/T3/MaskV2）、酷我 KWM。
- [x] 输出格式：保留原格式 / MP3 / FLAC / WAV / M4A / OGG / OPUS；MP3、M4A、OPUS 可选码率。
- [x] 元数据：网易云文件按「歌手 - 歌名」命名，并把标题、歌手、专辑写入输出文件标签；保留原格式时用 ffmpeg 无损 copy 写标签。
- [x] 批量处理：逐条进度、当前阶段（准备/解密/转码/完成）、取消转换；失败项单独标出原因。
- [x] 输出目录：选择文件夹，同名文件自动加序号；全部处理完成后可再次转换。
- [x] 边界提示：新版 musicex / STag 需要客户端密钥库时明确提示；试听片段解密后仍只有片段。

### 输入输出

- 输入：一个或多个加密音频或普通音频文件。
- 输出：原格式或指定格式的音频文件，写入用户选择的文件夹。
- 边界：全部本地完成，不联网、不上传、不绕过账号权限；只处理用户合法拥有的文件。解密模块不做在线密钥获取。

### 实现要点

- `src-tauri/src/audio/ncm.rs`：NCM 头部解析、AES-128-ECB 元数据、RC4 风格密钥流。
- `src-tauri/src/audio/qmc.rs`：QMCv1 固定密钥流；QMCv2 ekey 的 TEA-CBC 派生、Map / RC4 两种解密器，以及 musicex / STag 识别。
- `src-tauri/src/audio/kgm.rs`：KGM/VPR 头部解析，音频头探测选择 T2、T3 或 MaskV2。
- `src-tauri/src/audio/kwm.rs`：酷我 0x400 头部、种子字符串掩码。
- `src-tauri/src/audio/ffmpeg.rs`：ffmpeg/ffprobe 定位、进度解析、取消与错误回传。
- 所有解密都在 Rust 中流式读写，不把整首音频经 IPC 传给前端；进度通过 `audio-progress` 事件回传。
- ffmpeg 优先从 `resources/ffmpeg/ffmpeg.exe` 查找，其次 PATH；没有 ffmpeg 时仍可输出「保留原格式」的解密结果。

---



## 8. HTML 转 PPT

把本地 HTML 转成可编辑的 PowerPoint（`.pptx`）：文字是真正的文本框，图片是独立的图片对象，装饰背景保留为底图。

### 功能模块

- [x] 选择文件：原生文件对话框选择单个 `.html` / `.htm`；自包含（不引用相对路径资源）的 HTML 可以直接拖入，引用了同目录样式、图片或字体的 HTML 会提示改用「选择 HTML」。
- [x] 自动分页：识别相邻的 `.slide`、`.page`、`.ppt-slide`、`.pptx-slide`、`[data-slide]`、`.slides > section`、`section.slide` 容器，以及自定义类名上声明的 `break-after: page`，各占一页；没有容器时按 HTML 的 `@page` 尺寸（缺省 16:9、1280 px 宽）把普通长网页自动分页。
- [x] 可编辑文字：按浏览器实测的行框逐行生成原生文本框；写入字体（拉丁 / 东亚字体分别设置）、字号、粗细、斜体、颜色与透明度、下划线 / 删除线、字距、上下标；同一行内不同样式的 `span` 保留为多个文字段。按 PowerPoint 字体度量对行框位置做垂直补偿（约 0.125 em）。
- [x] 可编辑图片：`<img>`（含 `<picture>` 内的图片）、内嵌 `<svg>`（非嵌套）、`<canvas>` 作为独立图片对象，按实际渲染区域从页面截图中裁切；可移动、缩放、替换或删除。被幻灯片边缘裁切的图片按交集裁切。
- [x] 装饰背景：卡片底色、圆角、边框、阴影、渐变、CSS 背景图、伪元素图标等保留为每页一整张背景图片（`背景装饰（底图）`），不可单独编辑。
- [x] 渲染等待：等待文档、字体与图片就绪（有超时上限），冻结过渡与动画；加载完成后让 `html/body` 的溢出可见，保证屏幕外的幻灯片仍能截图。
- [x] 预览：逐页预览（960 px 长边 JPEG）、缩略图胶片条、上一页 / 下一页与方向键翻页；重新渲染时显示进度并禁止导出。
- [x] 清晰度：长边 1600 / 2560（默认）/ 3840 像素三档，只影响背景图与图片的像素，不改变排版、文字或对象位置。
- [x] 导出：保存对话框选择 `.pptx` 路径；幻灯片尺寸等于 HTML 页面像素尺寸（1 CSS px = 9525 EMU）；写入标题（HTML `<title>`，缺失时用文件名）与作者「叮当」；带进度、导出后提示与失败提示。
- [x] 失败提示：未安装 Edge / Chrome、页面加载超时、页面尺寸超出 PPT 上下限（1–56 英寸）、超过 200 页、预览失效、源文件在预览后发生变化、目标文件被占用等情况给出中文提示。

### 输入输出

- 输入：一个本地 HTML 文件。
- 输出：一个 `.pptx`。每页包含 1 张全幅背景图片、若干原生文本框和若干图片对象；文本框数量等于浏览器排出的视觉行数。
- 已知边界：原生文本依赖本机字体，`@font-face` 网页字体会回退到 CSS 字体栈里的下一个本机字体；文字阴影、旋转 / 竖排文本、多栏文字等尚未映射为原生效果；列表标记、伪元素文字与表单控件留在背景中；背景装饰不可单独编辑；动画、视频、交互不保留；HTML 引用在线资源时需联网；超过 200 页拒绝。

### 实现要点

- `src/html2ppt/assets/probe.js`：在页面内识别幻灯片容器（常见类名 + `break-after: page`）并解析 `@page` 尺寸（关键字、方向、长度单位）。
- `src/html2ppt/assets/extract.js`：遍历实时 DOM。文本用 `Range.getClientRects()` 逐字确定换行位置，按基线聚类成行，沿内联边界合并或拆分文字段；读取 `font-size`、`font-weight`、`font-style`、`color`、`-webkit-text-fill-color`、透明度、`letter-spacing`、`text-decoration`、`vertical-align`、`text-transform`，并把 `@font-face` 字体替换为字体栈中的本机后备字体。图片记录逐页裁切后的矩形。
- `src/html2ppt/assets/hide.css`：背景截屏前用 `-webkit-text-fill-color: transparent` 隐藏文字（不改 `color`，保持 `currentColor` 的边框与填充），用 `visibility: hidden` 隐藏 `img / svg / canvas`，伪元素文字与表单控件保持可见。
- `src-tauri/src/html2ppt/cdp.rs`：定位 Edge / Chrome，以独立临时用户目录无头启动；最小 WebSocket 客户端经 DevTools 协议驱动 `Page.navigate`、`Emulation.setDeviceMetricsOverride`、`Runtime.evaluate` 与 `Page.captureScreenshot`（`captureBeyondViewport`、按比例缩放）。
- `src-tauri/src/html2ppt/mod.rs`：`analyze_session` 在同一浏览器会话内完成探测、结构提取与截图；预览生成 JPEG 缩略图并写入会话 `meta.json`；导出先截取含原图的页面（裁图片用），再隐藏前景截背景，最后按 DOM 顺序合并图片与文字，调用 PPTX 打包器。导出前核对源文件长度 / 修改时间与预览尺寸，避免导出的页面与预览不一致。旧会话自动清理。
- `src-tauri/src/html2ppt/pptx.rs`：OOXML 打包（`zip`），`slideN.xml` 中背景与图片为 `<p:pic>`，文字为 `<p:sp txBox="1">`（`a:bodyPr wrap="none"`、四边内边距 0、`noAutofit`，使用 `a:rPr` 写字体 / 字号 / 颜色 / 字距 / 上下标）。主题与母版资源在 `assets/theme1.xml`、`assets/slideMaster1.xml`。
- `src/pages/HtmlToPptTool.tsx` 与 `src/styles/html2ppt.css`：简洁工作台（预览 + 导出 + 清晰度 + 文件），加载 / 错误状态。

---

## 9. 禁用 Windows 更新

把 Windows 更新暂停到指定日期，并在工具里显示 / 恢复。

### 功能模块

- [x] 状态读取：打开工具时读取 `HKLM\SOFTWARE\Microsoft\WindowsUpdate\UX\Settings`，标题旁显示「已禁用 · 至 YYYY-MM-DD」或「未禁用」；已禁用时日期选择器默认显示当前截止日期。
- [x] 暂停日期：提供「1 个月 / 半年 / 1 年 / 5 年 / 10 年 / 20 年」快捷选项（按今天起算），也可用日期选择器自定义（默认 20 年后，可选范围是明天到 9999 天，后端上限 10000 天）；以 `YYYY-MM-DD` 传给后端并校验为未来有效日期，写入时转成 `YYYY-MM-DDT23:59:59Z`。
- [x] 禁用：确认后写入 7 个值：`FlightSettingsMaxPauseDays=10000`（DWORD），`PauseUpdatesStartTime`、`PauseFeatureUpdatesStartTime`、`PauseQualityUpdatesStartTime` 为当前 UTC 时间，`PauseUpdatesExpiryTime`、`PauseFeatureUpdatesEndTime`、`PauseQualityUpdatesEndTime` 为所选截止时间，格式 `yyyy-MM-ddTHH:mm:ssZ`。
- [x] 恢复：当上述注册表值存在时显示「恢复 Windows 更新」，确认后删除这 7 个值，回到 Windows 默认设置。
- [x] 管理员权限：通过 PowerShell `Start-Process -Verb RunAs` 触发 UAC 提权，内层脚本用 `-EncodedCommand` 执行并把结果写入临时文件（结果路径直接嵌在脚本里）；等待期间显示「正在等待管理员授权…」。取消 UAC 不改任何设置并提示「已取消管理员授权」。
- [x] 失败提示：PowerShell 执行失败或注册表写入被拒绝时，错误在页面内与 toast 中显示；状态读取失败可点击「重试」。
- [x] 确认弹窗：禁用弹窗显示所选日期与需要管理员权限；恢复弹窗只说明会删除暂停设置。
- [x] 简洁界面：居中卡片只保留标题 / 状态徽标、一行「暂停至」日期选择器与两个按钮，没有说明段落与路径提示。

### 输入输出

- 输入：暂停截止日期（`YYYY-MM-DD`）与点击「禁用 Windows 更新」/「恢复 Windows 更新」。
- 输出：注册表值写入 / 删除；界面刷新当前状态。
- 边界：仅 Windows；写入与删除需要管理员权限；禁用会同时修改功能更新与质量更新的暂停时间；不做终止更新服务或防火墙拦截等额外操作。

### 实现要点

- `src-tauri/src/winupdate.rs`：`winreg` 读取状态；`end_timestamp_for` 校验 `YYYY-MM-DD` 并转成 `T23:59:59Z`；`DISABLE_SCRIPT` / `RESTORE_SCRIPT` 为工作脚本（路径、结果路径、日期用单引号转义），`LAUNCHER_SCRIPT` 负责 UAC 提权并写回结果；结果文件带 BOM 时统一去掉。`windows_update_status`、`windows_update_disable(end_date)`、`windows_update_restore` 三个 Tauri 命令在 `lib.rs` 注册。
- 单元测试在 HKCU 测试键上跑通禁用 → 校验 7 个值与所选截止日期 → 恢复 → 校验已删除；另有日期校验、状态读取与编码测试。
- `src/pages/WindowsUpdateTool.tsx`（AntD DatePicker + dayjs）与 `src/styles/winupdate.css`：页面、确认弹窗与状态刷新。

---

## 10. 颜色转换

在 HEX、RGB、HSL、HSV、CMYK 之间转换颜色。

### 功能模块

- [x] 输入：单个输入框接受 `#RGB` / `#RRGGBB`（6 位可不带 `#`）、`rgb()/rgba()`、`hsl()/hsla()`、`hsv()/hsb()`、`cmyk()` 和裸 `r, g, b` 列表；只支持不透明颜色（alpha 小于 1 会判定为无效）。
- [x] 取色：左侧色块实时显示当前颜色，点击打开系统取色器；取色后把输入同步为 `#RRGGBB`。
- [x] 输出：HEX、RGB、HSL、HSV、CMYK 五行，每行一个复制按钮，HEX 也有独立的复制按钮；颜色值用界面字体与等宽数字显示。
- [x] 校验：无法解析时输入框标红并显示一行错误提示，保留上一个有效颜色的输出；清空时提示「请输入颜色值」。
- [x] 界面：居中卡片只放色块、颜色输入、复制按钮与四行输出，没有说明文字。

### 输入输出

- 输入：一种颜色文本或系统取色器选择的颜色。
- 输出：五种颜色格式字符串。

### 实现要点

- `src/color/color.ts`：纯函数实现 hex / RGB / HSL / HSV / CMYK 互转与解析；颜色值以整数百分比显示。
- `src/pages/ColorTool.tsx` 与 `src/styles/color.css`：页面、取色器、复制与校验。

---

## 11. 端口 / 进程查看

查看本机监听的端口与对应进程，并可结束占用端口的进程。

### 功能模块

- [x] 列表：显示协议（TCP / UDP）、本地地址、端口、PID、进程名；按端口升序排列并去重。
- [x] 搜索：按端口、PID、进程名或地址即时过滤；按「全部 / TCP / UDP」筛选；右上角显示当前数量。
- [x] 刷新：手动刷新；刷新中显示加载状态；读取失败显示错误条与「重试」。
- [x] 结束进程：每行提供「结束进程」，先弹出确认框（显示进程名与 PID）；成功后自动刷新列表，失败在 toast 中显示原因。PID 0–4 的系统进程不提供操作。
- [x] 界面：工具栏（搜索、协议筛选、刷新、数量）+ 表格；无说明段落。

### 输入输出

- 输入：搜索词、协议筛选、结束进程的确认。
- 输出：实时端口列表；结束指定 PID 及其刷新结果。
- 边界：仅列出本机正在监听的 TCP 端口与绑定的 UDP 端点；受保护进程可能无法结束；不需要管理员权限。

### 实现要点

- `src-tauri/src/ports.rs`：Windows PowerShell 调用 `Get-NetTCPConnection -State Listen` 与 `Get-NetUDPEndpoint`，用 `Get-Process` 补全进程名，输出 UTF-8 JSON；`ports_list` 与 `ports_kill`（`Stop-Process -Force`）注册到 `lib.rs`。
- `src/pages/PortsTool.tsx` 与 `src/styles/ports.css`：Ant Design Table / Input / Segmented / Popconfirm；滚动区高度随窗口调整。

---

## 12. 软件更新

在应用外壳内检查并安装新版本，不需要再手动寻找安装包。

### 功能模块

- [x] 版本显示：侧栏底部从 `getVersion()` 读取并显示当前版本；浏览器预览使用构建时的 `package.json` 版本作为回退，且不显示更新入口。
- [x] 检查更新：点击侧栏「检查更新」打开弹窗并检查；依次显示「正在检查更新」「已是最新版本」或「发现新版本 vX.Y.Z」与更新说明。
- [x] 静默检查：应用启动约 3 秒后在后台检查一次；发现新版本时侧栏入口变为「有更新」，失败不中断、不弹错；用户确认后才安装。
- [x] 下载安装：弹窗内「下载并安装」调用 updater，显示百分比与已下载 / 总大小；下载和安装期间禁止关闭弹窗；完成后退出应用、交给 NSIS 被动安装并自动重启；重启失败有错误提示。
- [x] 错误处理：手动检查失败、更新失败、签名校验失败分别在弹窗内提示，可「重试」或「关闭」；更新资源在不安装或重试时释放。
- [x] 简洁界面：侧栏只增加一行文字入口与版本；弹窗只保留标题、当前版本、结果 / 说明 / 进度和必要按钮。

### 输入输出

- 输入：点击「检查更新」→「下载并安装」；或应用启动后的静默检查。
- 输出：安装新版本并重启；或界面状态与错误提示。
- 边界：仅 Windows NSIS 安装版；不更新手动复制到别处的 `toolbox.exe`；0.1.0 等没有 updater 的旧版本需手动安装首个带更新功能的版本；启动检查需要能访问 GitHub；不会在用户处理任务时自动重启。

### 实现要点

- 更新源与信任：`tauri.conf.json` 的 `plugins.updater` 固定为 `https://github.com/305607610/toolbox/releases/latest/download/latest.json`、内嵌 minisign 公钥，启用 `requireSignedVersion`；`bundle.createUpdaterArtifacts` 产出 `.sig`。清单同时提供 `windows-x86_64-nsis` 与 `windows-x86_64`，下载地址使用 ASCII 文件名的 GitHub Release 附件。
- 插件与权限：Rust 注册 `tauri_plugin_updater::Builder` 与 `tauri_plugin_process::init()`；`capabilities/default.json` 放行 `updater:default` 与 `process:default`；JS 使用 `@tauri-apps/plugin-updater` 与 `@tauri-apps/plugin-process`。
- 状态机在 `src/components/UpdateControl.tsx`：检查 / 结果 / 下载 / 安装 / 错误；`runCheck` 用请求序号忽略关闭后的过期结果，关闭、重试、更新完成后调用 `Update.close()`；`downloadAndInstall` 的 `Started` / `Progress` / `Finished` 事件驱动进度。
- `src-tauri/nsis/installer.nsi` 沿用 Tauri 模板，已支持 updater 传入的 `/P`（被动）、`/UPDATE`、`/R`（重启）与 `/ARGS`；更新沿用注册表记录的安装目录。
- 发布：`scripts/release.ps1` 检查三处版本一致、读取签名密钥、执行 `npm run tauri build`，再调用 `scripts/collect-update.mjs` 生成 `release/<版本>/` 下的签名安装包、`.sig`、`release-notes.txt` 与 `latest.json`。`.github/workflows/release.yml` 在推送与版本相同的 tag 时构建，先建草稿 Release、上传全部文件，再发布；需要两个签名 secret。
- 签名密钥：`.keys/dingdang-updater.key` 与密码文件仅本地保留且被 git 忽略；公钥写死在 `tauri.conf.json`。密钥丢失或更换会导致旧客户端无法自动更新，必须离线备份。

---

## 13. 文件占用 / 解锁

检查正在占用文件或文件夹的进程，支持直接结束进程解除占用。

### 功能模块

- [x] 选择目标：通过原生对话框选择文件或文件夹，或直接输入 / 粘贴路径（自动清理两端引号）回车检测。
- [x] 占用检测：调用 Windows Restart Manager API；文件夹递归扫描内部文件（单次上限 1000 个，跳过符号链接）。
- [x] 列表展示：显示应用 / 进程名、类型（应用 / 服务 / 资源管理器 / 控制台 / 系统关键）、PID 与可执行路径。
- [x] 解除占用：每行提供「结束进程」（先确认；PID ≤ 4、自身进程及系统关键进程不提供），结束失败遇权限不足自动触发 UAC 提权重试，成功后自动重新检测。

### 实现要点

- `src-tauri/src/filelock.rs`：通过 `windows-sys` 调用 `rstrtmgr.dll`（`RmStartSession` / `RmRegisterResources` / `RmGetList`）与 `QueryFullProcessImageNameW`，结束进程复用 `src-tauri/src/winps.rs`。
- `src/pages/FileLockTool.tsx` 与 `src/styles/filelock.css`：路径工具栏、空状态卡片与 Ant Design Table 列表。

---

## 14. Windows 常用开关

集中管理常用的可逆 Windows 10/11 系统设置开关。

### 功能模块

- [x] 状态读取：打开即从注册表读取 9 项开关的真实状态。
- [x] 资源管理器与桌面组：显示文件扩展名、显示隐藏文件、桌面显示「此电脑」、Win11 经典右键菜单、任务栏时钟显示秒数。
- [x] 系统与隐私组：关闭任务栏联网搜索、关闭系统推荐与广告、启用长路径支持（260 字符限制）、关闭系统休眠（删除休眠文件）。
- [x] 权限分级：HKCU 常规开关通过 `winreg` 直接写入并发送壳层通知；策略键与 HKLM / `powercfg` 开关（关闭任务栏联网搜索、长路径、休眠）通过 UAC 提权执行。
- [x] 资源管理器重启：顶部提供确认弹窗重启资源管理器按钮，修改相关选项时高亮提示。

### 实现要点

- `src-tauri/src/winswitches.rs`：`winreg` 读写 HKCU / HKLM 状态，`SHChangeNotify` / `WM_SETTINGCHANGE` 通知刷新，提权与进程重启复用 `src-tauri/src/winps.rs`。
- `src/pages/WinSwitchesTool.tsx` 与 `src/styles/winswitches.css`：分组卡片与 Ant Design Switch 列表。

---

## 15. ICO 图标生成

把 PNG、SVG 等图片打包生成多尺寸的 Windows `.ico` 图标。

### 功能模块

- [x] 图片输入：拖入或选择 PNG、SVG、JPG、WebP、GIF、BMP、AVIF。
- [x] 多尺寸打包：支持 16 / 24 / 32 / 48 / 64 / 128 / 256 七档像素尺寸自由多选，并提供「Windows 标准」「网页 Favicon」「全选」预设。
- [x] 画面调节：缩放方式（居中完整 / 铺满裁切）、内边距（0–25%）、圆角（0–50%）与透明 / 纯色背景。
- [x] 实时预览与导出：在棋盘格中逐尺寸预览像素效果与单帧体积，写入标准 `ICONDIR` + PNG 帧导出 `.ico`。

### 实现要点

- `src/ico/ico.ts`：矢量/位图解码、多步降采样渲染、圆角裁切与二进制 `ICONDIR` 打包；`src/seal/save.ts` 增加 `ico` 导出支持。
- `src/pages/IcoTool.tsx` 与 `src/styles/ico.css`：棋盘格预览网格与右侧设置面板。

---

## 16. 文本对比

对比两段文本或本地文件的差异，支持双栏与合并视图。

### 功能模块

- [x] 双输入区：支持直接粘贴或打开本地文本文件，可收起 / 展开输入区与交换左右内容。
- [x] 差异视图：支持「双栏」对齐视图与「合并」视图，实时统计 `+新增 / -删除 / =相同` 行数。
- [x] 差异过滤与选项：支持「仅差异」折叠未变更上下文（保留前后 3 行）、忽略空白、忽略大小写、自动换行。
- [x] 局部高亮：配对修改行自动按词元对比高亮行内局部变更。

### 实现要点

- `src/diff/diff.ts`：前缀/后缀裁剪 + Myers 差异算法、行内词元差异与上下文折叠。
- `src/pages/DiffTool.tsx` 与 `src/styles/diff.css`：对齐网格视图、主题差异配色与工具栏。

---

## 17. 文本编码转换

自动识别并批量转换常见文本编码与换行符格式。

### 功能模块

- [x] 批量导入：拖入或选择多个文本文件，去重并读取字节。
- [x] 编码识别：检测 BOM、无 BOM UTF-16、UTF-8 与候选启发式评分（GBK / GB18030 / Big5 / Shift-JIS / EUC-KR / Windows-1252），并标识换行符与疑似二进制文件。
- [x] 试读预览：点击任意行弹窗预览前 12,000 字符，可在弹窗内切换源编码确认是否乱码。
- [x] 批量转码：支持转为 UTF-8、UTF-8 (BOM)、GBK、GB18030、Big5、UTF-16 LE/BE、Shift-JIS、EUC-KR、Windows-1252，可选整理换行符（保持原样 / CRLF / LF）；不可表示字符替换为 `?` 并计数告警。
- [x] 导出：单文件保存或批量导出到指定文件夹（追加「_转码」避免覆盖原文件）。

### 实现要点

- `src-tauri/src/textencoding.rs`：基于 `encoding_rs` 实现探测评分、预览截断、换行符规范化与无 HTML 实体转义的 `?` 替换编码。
- `src/pages/TextEncodingTool.tsx` 与 `src/styles/textencoding.css`：批量列表、编码预览弹窗与右侧转码面板。

---

## 18. WireGuard 转 Clash

把一个或多个 WireGuard `.conf` 配置或 `https://` / `http://` / `socks5://` 代理链接（如 URnetwork）转换为兼容 Clash / Mihomo 的 YAML 配置或 Clash Verge Rev 扩展脚本，全部在本地完成。

### 功能模块

- [x] 导入配置：支持直接粘贴单段或多段 `[Interface]` / `[Peer]` 文本、`https://` / `http://` / `socks5://` 代理链接（可混排），支持拖入或批量选择 `.conf` / `.txt` / `.ini` 文件，并提供示例加载。
- [x] 解析兼容：校验 32 字节 Base64 `PrivateKey` / `PublicKey` / `PresharedKey`、IPv4 / 完整 IPv6 / 域名 `Endpoint`、字节或 Base64 格式的 `Reserved`、`AllowedIPs`（非全流量自动保留）、单节点 `MTU` 与 `PersistentKeepalive`；自动解析代理链接的协议、域名/IP、端口、用户名/密码（兼容密码特殊字符）、`tls`、`skip-cert-verify`、`sni` 与 `#备注名`；从注释、文件名或域名自动识别常见城市/国家并映射为中文节点名称（如日本、东京、巴黎、纽约等）；安全忽略标准 Mihomo 不支持的 AmneziaWG 混淆字段。
- [x] 节点管理：开关启用/禁用、重命名与自动去重、上移/下移排序、WireGuard 单节点 MTU / Keepalive 覆盖、HTTP/SOCKS5 单节点 TLS / 跳过证书 / UDP 开关与移除。
- [x] 三种导出模式：「完整配置」（含策略组、分流规则与 DNS）、「仅代理节点」（仅 `proxies:` 片段）与「Verge 脚本」（Clash Verge Rev `function main(config)` JS 扩展脚本）。
- [x] 策略与 DNS 参数：支持 `select` / `url-test` / `fallback` 策略组、内置精简 / Loyalsoldier / 全局代理分流规则、IPv6 与 `ipv6-timeout`、DNS64/NAT64 预设（自动按节点地区 / 关闭 / nat64.net / ZTVI / 自定义）、`remote-dns-resolve`、BBR 拥塞控制（`ip-stack.congestion-controller`，可按需关闭）、`respect-rules` 与 `proxy-server-nameserver` / `direct-nameserver` 分层配置。纯 IPv6 WireGuard 节点会改用匹配地区的 DNS64 解析（即使原始配置写了普通 DNS），双栈节点保留原 DNS；自动模式欧洲节点用 nat64.net 欧洲服务器，美区/亚太节点用 ZTVI 与 nat64.net 美区服务器；DNS64 不再混入全局 `nameserver`，全局解析固定使用国内 DoH。
- [x] 分流与性能：完整配置启用 HTTP / TLS / QUIC 域名嗅探、`cache-algorithm: arc` 与 `store-fake-ip`；Loyalsoldier 模式使用 applications / private / reject / direct / proxy / gfw / tld-not-cn / lancidr / cncidr / telegramcidr 规则集；代理域名规则放在国内 IP 规则之前，国内 IP 集合和 `GEOIP,CN` 不再使用 `no-resolve`，确保 Fake-IP 下未收录的国内域名仍可按解析结果直连；内置精简模式也直接放行 `.cn` 域名。
- [x] 实时校验与诊断：检查密钥、Endpoint、IPv6 隧道 DNS64（是否缺少预设、是否关闭远端解析、是否存在无效自定义地址）、IPv6 高 MTU、重名去重、IPv6 开关与纯 IPv6 节点冲突及 `respect-rules` 空前置 DNS 风险，并提供一键启用 DNS64 或重置 MTU 为 1280 的快捷修复。
- [x] 输出预览与导出：YAML / JavaScript 语法高亮、自动换行开关、一键复制、导出 `.yaml` / `.js`（`Ctrl+S` 快捷键）。

### 输入输出

- 输入：WireGuard `.conf` 文本或文件。
- 输出：Clash / Mihomo 完整 YAML 配置、`proxies:` 片段或 Clash Verge Rev JS 扩展脚本。
- 边界：全部在前端本地解析与生成，不联网也不上传任何密钥；AmneziaWG 混淆字段仅提示忽略不透传；内置精简规则依赖本地 GeoIP 数据。

### 实现要点

- `src/wireguard/converter.ts`：纯前端 INI 解析器、IPv4/IPv6/Endpoint/密钥校验器、YAML 与 JS 脚本生成器、诊断分析与语法高亮。
- `src/pages/WireGuardTool.tsx` 与 `src/styles/wireguard.css`：左侧配置导入、节点管理、参数设置与右侧吸顶预览、诊断工作台。
