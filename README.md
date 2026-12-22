# 叮当

叮当是一个 Windows 桌面工具合集。当前版本已实现二十三个工具：电子印章、PDF 转 HTML、HTML 转 PPT、PDF 工具箱、文本编码转换、图片压缩、证件照、图片格式转换、图片处理、ICO 图标生成、二维码、音频转换、密钥生成、随机密码、JSON 格式化、Base64 / URL 编解码、颜色转换、文本对比、WireGuard 转 Clash、禁用 Windows 更新、Windows 常用开关、端口 / 进程查看、文件占用 / 解锁。

## 技术栈

Tauri 2 + React 19 + TypeScript + Ant Design 6 + Lucide + Vite；PDF 转换与页面处理使用 PDFium（BSD-3-Clause），PDF 字体映射与解密使用 lopdf（MIT），二维码生成使用 qrcode（MIT），识别使用 jsQR（Apache-2.0）。音频解密使用纯 Rust 的 AES / MD5 实现，转码调用本机 ffmpeg（需要 ffmpeg 在 PATH 中，或放到 `src-tauri/resources/ffmpeg/ffmpeg.exe`）。HTML 转 PPT 通过 DevTools 协议驱动本机已安装的 Microsoft Edge 或 Google Chrome 无头内核完成排版与截图，同时读取实时 DOM 的文字与图片结构，再由项目内置的 OOXML 打包器写成原生文本框与图片对象，不引入第二套浏览器内核，也不上传文件。禁用 Windows 更新与 Windows 常用开关使用 `winreg` 读写注册表，涉及 HKLM 的系统修改通过 PowerShell `Start-Process -Verb RunAs` 请求管理员权限；文件占用查看调用 Windows Restart Manager API（`rstrtmgr.dll`），结束占用进程与端口查看共用自动提权结束封装；文本编码转换使用 `encoding_rs`（MIT/Apache-2.0）在本地完成识别与转码。

界面控件使用 Ant Design 的成熟实现。界面功能图标使用 Lucide；品牌、应用与安装图标使用 `public/app.png`。

## 名称与图标

- 显示名称：叮当
- 安装目录：`%LOCALAPPDATA%\Toolbox`；可执行文件 `toolbox.exe`
- 应用内 logo、窗口与任务栏图标、安装器与卸载器图标：`public/app.png`
- 工具功能图标：Lucide

## 运行

```bash
npm install
npm run tauri dev
```

浏览器里预览界面：

```bash
npm run dev
```

构建：

```bash
npm run build
npm run tauri build
```

音频转码使用本机 ffmpeg：默认从 `PATH` 查找。若希望安装包自带，运行

```powershell
powershell -ExecutionPolicy Bypass -File scripts\prepare-ffmpeg.ps1
```

把 ffmpeg.exe / ffprobe.exe 复制到 `src-tauri/resources/ffmpeg/` 后再打包。

## 软件更新

- 侧栏底部显示当前版本与「检查更新」。点击后检查更新源；有新版本时弹窗显示版本与更新说明，可「下载并安装」。应用会退出、以被动模式运行 NSIS 安装器并自动重启到新版本。
- 启动约 3 秒后在后台静默检查更新；发现新版本时侧栏入口显示「有更新」。静默检查失败不打断使用，手动检查失败可重试。
- 更新源固定为 `https://github.com/305607610/toolbox/releases/latest/download/latest.json`。清单包含版本、更新说明、Windows 安装包地址与 minisign 签名；客户端启用 `requireSignedVersion`，同时校验签名中的版本，防止降级或替换旧安装包。传输只接受 HTTPS。
- 更新需要用户确认后才会下载安装；下载与安装期间弹窗不可关闭。签名、下载或安装失败都会在弹窗内提示并可重试。
- 仅支持通过 NSIS 安装的应用。0.1.0 等没有 updater 的旧版本需要手动安装一次 0.4.1；手动复制到其他目录的 `toolbox.exe` 不由此机制维护。更新沿用安装器在注册表里记录的安装目录（当前为 `D:\Toolbox`）。
- 实现使用 Tauri 官方 `tauri-plugin-updater` 与 `tauri-plugin-process`。自定义 NSIS 模板已支持 updater 使用的 `/P`、`/UPDATE`、`/R`、`/ARGS` 参数。

## 发布版本

1. 同步修改 `package.json`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json` 的 `version`（目前为 `0.5.0`），并在 `release-notes/<版本>.md` 写纯文本更新说明。
2. 本地构建并生成发布文件：

   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\release.ps1
   ```

   脚本读取 `.keys\dingdang-updater.key` 与 `.keys\dingdang-updater.key.password`（也可用 `TAURI_SIGNING_PRIVATE_KEY` / `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` 环境变量），执行 `npm run tauri build`，把签名安装包、`.sig` 与 `latest.json` 写入 `release\<版本>\`。`latest.json` 的下载地址固定指向 GitHub Release，安装包文件名固定为 `dingdang_<版本>_x64-setup.exe`。
3. 发布：提交并推送与版本号相同的 tag，例如：

   ```powershell
   git tag 0.4.1
   git push origin 0.4.1
   ```

   `.github/workflows/release.yml` 会重新构建、创建草稿 Release、上传安装包、`.sig` 与 `latest.json`，最后才发布草稿。仓库需要提前在 Settings → Secrets and variables → Actions 里设置 `TAURI_SIGNING_PRIVATE_KEY`（私钥文件全文）与 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` 两个 secret。

   也可以手动发布：创建 tag 与版本号相同的 GitHub Release（先存为草稿），上传 `release\<版本>\` 下的安装包、`.sig` 与 `latest.json`，再发布。tag 必须与 `version` 完全一致；Release 发布后才是 `latest`。
4. 验证：用上一版本安装包安装后启动应用，确认「检查更新」或静默检查发现新版本，点击「下载并安装」后应用自动重启且版本变为新版本。签名错误、断网、取消或版本相同应保持原版本并给出正确状态。

更新签名密钥只生成一次并长期沿用。私钥或密码丢失后，已安装的客户端无法验证后续更新，只能让用户手动重装；私钥泄露则可能被用来签发伪造更新。`.keys\` 已加入 `.gitignore`，不要提交、打包或外传，请另外做好离线备份。更换密钥并修改 `tauri.conf.json` 中的 `pubkey` 会让旧版本不再信任新清单，需要用户手动安装一次。Windows Authenticode 代码签名与 updater 签名无关，可以另配以减少 SmartScreen 提示。

## 电子印章

- 公章：单位名称上弧、中心五角星、合同/财务专用章底部文字、编号；直径、边框、文字距边框、弧跨度、字号（自动/手动）、字距、星标大小与位置、底部文字字号/位置/字距均可调。编号默认沿下弧排列，可切换横排，并单独调距边框、弧跨度、字号、位置与字距。
- 个人章：方形或圆形，自动/竖排/双列布局，1–6 字，朱文/白文；文字距边框、字间距、字号（自动/手动）、整体左右/上下偏移、边框粗细均可调。
- 椭圆章：上弧、中间、下弧文字与编号；宽高、边框、上/下弧的文字距边框、弧跨度、字号与字距，中间文字的字号/位置/字距，编号的字号/位置/字距均可调。
- 公章、个人章、椭圆章共用字体粗细（300–800）与做旧程度（0–100%，不规则的泛白磨损）参数，做旧对预览、PNG 与 SVG 导出一致生效。
- 签名：可手写（鼠标、触摸、手写笔，平滑度、笔宽、墨色、裁切留白可调，撤销/重做/清空），也可上传白纸上的签名照片或扫描件，自动估计纸张底色并把背景与阴影全部抠成透明，按去底阈值与边缘羽化保留笔迹、裁掉四周空白；笔迹可保留原色或统一墨色，本身已带透明通道的图片直接沿用。
- 右栏按对象分组：公章为「单位名称 / 章型与底部文字 / 编号 / 五角星 / 整体」，个人章为「姓名 / 版面 / 整体」，椭圆章为「整体 / 上弧 / 中间 / 下弧 / 编号」，签名分为「来源 / 笔迹（或图片笔迹）/ 导出」。每个对象的内容和几何在同一组里；数值都有数字输入与滑杆，字号可自动适配或手动指定，底部可恢复标准值。
- 文字溢出、字号超过布局、星标/底部文字/编号过近时给出提示并暂停导出；内置篆体缺字时列出字符、清空预览并禁用导出。
- 导出：透明或白底 PNG，300/600/1200 DPI，写入 pHYs 元数据；公章与椭圆章可另存 SVG。个人章与签名导出 PNG。
- 内置字体：敬峰中山王篆（SIL OFL 1.1）与崇羲小篆（CC BY-ND 3.0 TW）；另支持宋体、仿宋、楷体、黑体、华文中宋、微软雅黑、隶书、幼圆、华文行楷、华文新魏。
- 全部渲染在本地完成；导出的印章是设计稿，实际公章须按当地规定刻制备案。不提供国徽、机关模板或复刻现有印章的功能。
- 字体来源、授权与 SHA-256 见 `public/fonts/README.md`。

## 图片压缩

- JPG / PNG / WebP 批量压缩，可设目标体积、最大宽高、质量与输出格式。
- 逐张显示原始/压缩后体积与画质损耗，支持单张对比预览。
- 导出全部到指定文件夹，或逐张导出。

## 证件照

- 一寸、小一寸、大一寸、二寸、小二寸、大二寸六种照片规格，按 300 DPI 输出精确像素尺寸；规格内另设导出尺寸，可选标准 300 DPI 或原图分辨率（原尺寸），按当前构图使用源图像素（最高 3000 px 长边）。
- 导入照片后拖动、缩放构图，显示头顶与下巴辅助线；白底、蓝底、红底或原背景一键切换。
- 换底色在本地完成：从顶部与上侧取样背景色，只去除与画面边缘连通的相近区域，容差与羽化可调；无法识别时保留原图并提示。
- 6 寸相纸排版：按规格自动计算张数（4–12 张），居中排列并带裁切线。
- 导出 JPG/PNG，写入对应的 DPI 元数据：标准 300 DPI 或原图分辨率的有效 DPI；JPG 用 JFIF、PNG 用 pHYs，按毫米尺寸打印。原图分辨率（原尺寸）使用当前裁剪范围内的源图像素，裁得越紧可用像素越少；不足 300 DPI 时按 300 DPI 输出。
- 纯色背景、深色上衣的正面免冠照效果最好；与背景同色的衣物可能与背景一起被识别。

## PDF 转 HTML

- 单个 PDF 转成单个可离线打开的 HTML，页面尺寸与分页保持不变。
- 页面拆成真实元素：表格线、色块与曲线（含贝塞尔印章图形）是可缩放的 SVG 路径，并保留 PDF 的裁剪范围；文字按 PDF 字符坐标逐字定位，保留原始字号、颜色与字距，避免整体拉伸；内嵌字体会按 PDF 的 ToUnicode/CIDToGIDMap 重建 Unicode cmap、补齐浏览器需要的表后随文件携带；未内嵌的字体使用 PDFium 实际替换的字体家族。图片是独立 `<img>`，点击即可替换；图案、渐变、带裁剪的图片等无法拆分的复杂图形与无 Unicode 映射的符号按原样保留为底图或小图。
- 输出页自带「编辑文字 / 打印 / 保存副本」；修改后另存为新的单文件 HTML，按原毫米尺寸打印。
- 支持 144 / 192 / 300 DPI 与页面范围；加密 PDF 会请求密码。
- 使用 PDFium（BSD-3-Clause）做对象级提取，`pdfium.dll` 随应用打包；运行时不联网。

## HTML 转 PPT

- 把本地 `.html` / `.htm` 转成真正可编辑的 `.pptx`：本机已安装的 Microsoft Edge 或 Google Chrome 无头内核负责排版与截图，同一时间从实时 DOM 读取文字、样式和图片位置，再重建为 PowerPoint 原生对象。
- 文字是原生文本框：每个视觉行写入一个文本框，同一行里的不同样式（例如句末变色的 span）保留为多个文字段。字体、字号、粗细、斜体、颜色与透明度、下划线 / 删除线、字距、上下标都会写入；文本框位置按浏览器实测的行框定位，并按 PowerPoint 的字体度量做垂直对齐补偿。文字可以直接在 PowerPoint / WPS 里修改。
- 图片是独立对象：`<img>`、内嵌 `<svg>` 与 `<canvas>` 按页面上的实际位置裁切成单独的图片，可移动、缩放、替换或删除；`object-fit`、圆角、滤镜等渲染效果与浏览器所见一致。
- 卡片底色、圆角、边框、阴影、渐变、CSS 背景图与伪元素图标等装饰，保留为每页铺底的一整张背景图片。它不能单独编辑，但保证这些复杂样式与浏览器一致。
- 自动分页：相邻的 `.slide`、`.page`、`.ppt-slide`、`.pptx-slide`、`[data-slide]`、`.slides > section`、`section.slide` 容器各占一页，也识别自定义类名上声明的 `break-after: page`；没有容器时按 HTML 的 `@page` 尺寸（缺省为 16:9）把普通长网页自动分页。页面加载时等待字体与图片就绪，并冻结过渡动画。
- 工作区提供逐页大图预览、缩略图胶片条、上一页 / 下一页与方向键翻页；可选清晰度 1600 / 2560 / 3840（长边像素），只影响背景图和图片分辨率，不改变排版。
- 边界：原生文本依赖打开电脑上安装的字体，`@font-face` 网页字体会回退到 HTML 字体栈里的下一个本机字体；文字阴影、旋转 / 竖排文本等尚未映射为原生效果，列表标记与伪元素文字留在背景中；背景装饰不能单独编辑；动画、视频与交互不保留；引用在线资源的 HTML 需要联网加载；超过 200 页的 HTML 会提示拆分。
- 支持选择本地文件；自包含（未引用相对路径资源）的 HTML 可以直接拖入。引用了同目录 CSS、图片或字体的 HTML 会在拖入时提示改用「选择 HTML」，避免样式丢失。
- 全部处理在本机完成，临时文件写入系统临时目录并自动清理旧会话。

## 图片格式转换

- JPG、PNG、WebP、GIF、BMP、AVIF 批量转为 JPG、PNG 或 WebP，保持原尺寸与画面内容。
- 输出 JPG 可设置质量与透明区域背景色；PNG / WebP 保留透明背景。
- 逐张显示输出格式、尺寸与体积变化，支持单张或全部导出，文件名追加「_转换」。
- HEIC 暂不支持，会提示先转成 JPG 或 PNG。

## 图片处理

- 批量旋转 90° / 180° / 270°、水平或垂直翻转、按比例居中裁剪、按长边或百分比缩放。
- 文字水印：内容、字号（按图片宽度百分比）、颜色、九宫格位置、边距、粗体均可调。
- 输出格式可选自动 / JPG / PNG / WebP，可调质量；支持单张对比预览与批量导出。

## 二维码

- 生成文本 / 网址或 WiFi 二维码；尺寸、静区、纠错等级、前景色与背景色可调。
- 导出 PNG（按所选尺寸）或 SVG。
- 从图片、拖放或剪贴板识别二维码，支持网址、WiFi 与纯文本结果，可复制内容。

## 音频转换

- 解密网易云 `.ncm`、QQ 音乐 QMCv1（`.qmc0/.qmc2/.qmc3/.qmcflac/.qmcogg/.tkm`）与 QMCv2（`.mflac/.mgg`，支持文件尾部 ekey 与 QTag）、酷狗 `.kgm/.kgma/.vpr`、酷我 `.kwm`，还原成原始 MP3 / FLAC / OGG。
- 解密后可保留原格式，或转成 MP3、FLAC、WAV、M4A、OGG、Opus；MP3 / M4A / Opus 可选码率。
- 批量选择、逐条进度、取消转换、输出文件夹选择；同名文件自动加序号。
- 网易云文件会按「歌手 - 歌名」命名，并把标题、歌手、专辑写进输出文件的标签。
- 全部在本机完成，不联网、不上传。请只转换你合法拥有的文件。
- 新版 QQ 音乐 `musicex` / `STag` 需要客户端密钥库，工具会明确提示暂不支持，不会产出错误文件。

## 密钥生成

- 随机密钥：按位生成（默认 256 位），支持 Hex、Base64、Base64URL、Base62 四种编码，可加前缀，并按 `.env`、JSON、YAML 格式复制。
- 批量标识符：UUID v4、UUID v7、ULID、NanoID、MongoDB ObjectId，一次生成 1–100 条，逐条或全部复制。
- NanoID 可调长度与字母表；全部使用系统级加密随机数在本地生成。

## 随机密码

- 默认生成 12 位密码，长度可在 4–64 位之间调整，并提供 8 / 12 / 16 / 24 位快捷选项。
- 大写字母、小写字母、数字、特殊符号四类字符集可自由组合，每种启用的字符集至少出现一次。
- 可排除 `0 O 1 l I |` 等易混淆字符；实时显示强度与熵值。
- 使用系统级加密随机数在本地生成，不上传、不保存；一键复制到剪贴板。

## JSON 格式化

- 格式化（2 空格 / 4 空格 / Tab）、压缩、校验、键名递归排序。
- 解析错误定位到行列；结果语法高亮，可切换自动换行。
- 支持打开 `.json`、复制、另存为 `.json`；Ctrl Enter 格式化，Ctrl S 保存。

## Base64 / URL 编解码

- Base64 文本编码 / 解码，按 UTF-8 处理，兼容 URL-safe 字符与缺失的 `=` 补位。
- 任意文件转 Base64 或 Data URL；粘贴 Base64 / Data URL 还原文件并保存。
- URL 组件或完整链接编码解码；查询参数自动解析为键值表，可复制单个参数值。

## 颜色转换

- 一个输入框接受 HEX（`#RGB` / `#RRGGBB`，6 位可不带 `#`）、`rgb()/rgba()`、`hsl()/hsla()`、`hsv()/hsb()`、`cmyk()` 与裸 `r, g, b`；仅支持不透明颜色。
- 实时色块预览与系统取色器；输出 HEX / RGB / HSL / HSV / CMYK，每项可一键复制；非法输入只显示一行错误提示。

## 禁用 Windows 更新

- 暂停截止日期可配置：工具提供「1 个月 / 半年 / 1 年 / 5 年 / 10 年 / 20 年」快捷选项，也可以用日期选择器自定义（默认 20 年后，范围为明天到 10000 天内）。写入 `HKLM\SOFTWARE\Microsoft\WindowsUpdate\UX\Settings` 下的 `FlightSettingsMaxPauseDays`（DWORD，10000）与六个暂停时间字符串；`Pause*StartTime` 为当前 UTC 时间，`Pause*EndTime` 为所选日期的 `23:59:59Z`，格式为 `yyyy-MM-ddTHH:mm:ssZ`。
- 打开工具时读取注册表，在标题旁显示「已禁用 · 至 YYYY-MM-DD」或「未禁用」；存在暂停设置时可一键恢复（删除这 7 个值，回到 Windows 默认设置）。
- 写入需要管理员权限：通过系统 UAC 提示授权后执行，取消授权不会修改任何设置；写入成功或失败都会回到界面提示。
- 界面保持简洁：状态、日期选择与操作按钮，没有大段说明。
- 全部在本机完成，不联网。

## 端口 / 进程查看

- 列出本机正在监听的 TCP 端口与绑定的 UDP 端点：协议、本地地址、端口、PID、进程名；按端口、PID、进程或地址搜索，可按 TCP / UDP 筛选，支持刷新。
- 每行可「结束进程」（先确认）；结束成功自动刷新列表，失败给出错误提示。
- 使用 Windows 自带 NetTCPIP 模块读取端口并以 `Get-Process` 补全进程名；结束进程通过 `Stop-Process` 完成；全部本地执行，无需管理员权限（受保护进程可能拒绝结束）。

## PDF 工具箱

- 合并多个 PDF，可上移 / 下移调整顺序；提取、删除、旋转指定页面。
- 图片转 PDF：A4 或图片原尺寸，纵向 / 横向，页边距可调。
- 文字水印与图片盖章：内容或图片、字号或宽度、颜色、九宫格位置、边距、应用页码均可调。
- 移除密码：输入密码后另存为无密码副本。
- 页面级操作使用 PDFium，保留文字与矢量内容；加密 PDF 需先移除密码；全部本地完成。

## 文件占用 / 解锁

- 选择或输入文件、文件夹路径，调用 Windows Restart Manager API 检查正在占用该路径或目录下文件的进程（PID、应用名、类型、可执行路径）。
- 文件夹检查会递归扫描目录内文件（单次上限 1000 个），跳过符号链接；支持直接结束占用进程并自动刷新结果，系统关键进程（PID ≤ 4、自身进程及关键服务）禁止结束。
- 结束占用进程在无权限时自动触发管理员 UAC 提权重试，全部本地执行。

## Windows 常用开关

- 读取与切换 9 项可逆的 Windows 10/11 常用系统设置，分为「资源管理器与桌面」（显示文件扩展名、显示隐藏文件、桌面显示「此电脑」、Win11 经典右键菜单、任务栏时钟显示秒数）与「系统与隐私」（关闭任务栏联网搜索、关闭系统推荐与广告、启用长路径支持、关闭系统休眠）。
- HKCU 常规设置即时写入并通知系统壳层刷新；涉及策略键或 HKLM 的设置（关闭任务栏联网搜索、长路径、休眠）通过 UAC 提权执行。
- 顶部提供「重启资源管理器」按钮，便于经典右键菜单、搜索栏设置等立即生效。

## ICO 图标生成

- 拖入或选择 PNG、SVG、JPG、WebP、GIF、BMP、AVIF 图片，在本地多步降采样后打包为包含 32 位 RGBA PNG 帧的标准 Windows `.ico` 文件。
- 支持自选尺寸（16 / 24 / 32 / 48 / 64 / 128 / 256）及预设（Windows 标准 / 网页 Favicon / 全选），可调缩放方式（居中完整 / 铺满裁切）、内边距（0–25%）、圆角（0–50%）与透明/纯色背景，并在棋盘格中逐尺寸实时预览。

## 文本对比

- 支持双栏对齐对比与合并视图，基于 Myers 行级差异算法与行内词元差异高亮，精准标出新增、删除与局部变更。
- 支持「仅差异」折叠上下文、忽略空白、忽略大小写、自动换行、收起/展开输入区、交换左右、打开本地文本文件，并实时统计 `+新增 / -删除 / =相同` 行数。

## 文本编码转换

- 批量导入或拖入 TXT、CSV、SRT、JSON、日志等文本文件，自动检测 UTF-8（含 BOM）、UTF-16 LE/BE、GBK、GB18030、Big5、Shift-JIS、EUC-KR 与 Windows-1252，并识别换行符格式与疑似二进制文件。
- 支持手动指定源编码试读预览（防乱码确认），批量转换为目标编码并可统一换行符（保持原样 / CRLF / LF）；遇到目标编码无法表示的字符时替换为 `?` 并统计提示。

## WireGuard 转 Clash

- 粘贴或拖入一个或多个 WireGuard `.conf` 文件，支持同段或跨块多 `[Interface]` / `[Peer]` 解析、32 字节 Base64 密钥校验、IPv4/IPv6/域名 Endpoint 校验、`Reserved` 字节与 Base64 识别，并自动忽略 Mihomo 标准配置不支持的 AmneziaWG 混淆字段。
- 支持直接粘贴 `https://`、`http://`、`socks5://` / `socks5h://` 代理链接（含 URnetwork `https://用户名:密码@域名:端口` 格式），自动解析地址、端口、凭据、TLS 与 `#备注名` 并统一并入同一节点列表；域名入口自动配套 `proxy-server-nameserver` 防止 DNS 循环与 TLS 握手失败。
- 节点列表支持启用开关、重命名、调整顺序、单独设置 MTU 与 PersistentKeepalive（或 HTTP/SOCKS5 的 TLS / 跳过证书 / UDP），并在重名时自动去重。
- 支持导出完整 Clash / Mihomo YAML 配置（含 `select` / `url-test` / `fallback` 策略组、内置精简 / Loyalsoldier / 全局分流规则、IPv6 与 DNS64/NAT64 预设、`respect-rules` 与 `proxy-server-nameserver` 联动校验）、仅代理节点片段与 Clash Verge Rev 全局扩展 JS 脚本，全部在本地完成。纯 IPv6 WireGuard 节点的 DNS64 按节点地区自动匹配欧洲或美区服务器（也可手动指定）并直接写入节点 `dns`；全局 `nameserver` 保持国内 DoH，`direct-nameserver` 与 `proxy-server-nameserver` 分别解析直连目标和节点入口。完整配置同时启用域名嗅探、BBR 拥塞控制与 Loyalsoldier 的 applications / tld-not-cn / telegramcidr 规则集；国内 IP 规则按需解析，代理域名规则优先匹配，减少漏判与不必要的 DNS 查询。

## 已实现

- 无边框窗口与自绘顶栏：拖动、最小化、最大化、关闭
- 工具分组侧栏：全部工具、文书、图像、音频、开发、系统，带数量
- 常驻搜索：Ctrl K 聚焦，跨二十三个工具匹配名称、说明与标签，回车打开第一个结果
- 浅色默认，深色切换，选择在本地保存
- 两列工具卡片，含悬停、键盘焦点与「打开」动作
- 电子印章工具：四种模式、实时预览、PNG/SVG 导出与原生保存对话框
- 图片压缩工具：批量、目标体积、对比预览与批量导出
- 证件照工具：规格切换、本地换底色、构图辅助线、300 DPI/原图分辨率导出与 6 寸排版导出
- PDF 转 HTML 工具：逐页预览、可编辑文字层、可替换图片、单文件导出与保存副本
- HTML 转 PPT 工具：真实浏览器渲染、逐页预览与缩略图、可编辑文本框与独立图片、装饰背景底图、自动分页、三档清晰度与 PPTX 导出
- 禁用 Windows 更新工具：状态读取、快捷时长 / 日期选择、UAC 提权写入暂停设置与一键恢复
- 颜色转换工具：HEX / RGB / HSL / HSV / CMYK 互转、系统取色器、逐项复制与输入校验
- 文本对比工具：双栏 / 合并差异对比、行内局部高亮、上下文折叠与忽略选项
- 端口 / 进程查看工具：监听端口列表、搜索与协议筛选、进程结束确认与刷新
- 文件占用 / 解锁工具：文件与文件夹占用进程检查、类型识别与提权结束进程
- Windows 常用开关工具：9 项常用注册表开关读取/切换与资源管理器重启
- ICO 图标生成工具：多尺寸打包预览、圆角/内边距/背景调节与 `.ico` 导出
- 文本编码转换工具：多编码自动识别、试读预览、换行符转换与批量转码导出
- WireGuard 转 Clash 工具：批量导入 `.conf`、节点管理与校验诊断、YAML / Verge 扩展脚本导出
- 应用内更新：启动静默检查、侧栏「检查更新」、更新说明、下载进度、签名校验、被动安装与自动重启；GitHub Release 签名清单与 tag 触发的发布工作流
- 空搜索、空分组、未知工具的状态；Escape 返回

## 目录

- `src/pages/Home.tsx`：工作台首页、搜索与分组过滤
- `src/pages/SealTool.tsx`：电子印章工作区、模式切换与导出
- `src/pages/CompressTool.tsx`：图片压缩工作区
- `src/pages/IdPhotoTool.tsx`：证件照工作区、预览、换底色、排版与导出
- `src/pages/PdfTool.tsx`：PDF 转 HTML 工作区、预览、设置与导出
- `src/pages/HtmlToPptTool.tsx`：HTML 转 PPT 工作区、逐页预览、转换设置与导出
- `src/pages/WindowsUpdateTool.tsx`：禁用 Windows 更新工作台、状态显示与确认操作
- `src/pages/WinSwitchesTool.tsx`：Windows 常用开关管理界面与资源管理器重启
- `src/pages/ColorTool.tsx`：颜色转换工作台（输入、取色、格式输出与复制）
- `src/pages/DiffTool.tsx` 与 `src/diff/diff.ts`：文本对比工作台、Myers 行级与行内差异算法
- `src/pages/IcoTool.tsx` 与 `src/ico/ico.ts`：ICO 图标渲染、多尺寸预览与 `.ico` 打包
- `src/pages/TextEncodingTool.tsx`：文本编码识别预览与批量转码工作台
- `src/pages/WireGuardTool.tsx` 与 `src/wireguard/converter.ts`：WireGuard 配置解析、诊断与 Clash / Mihomo 输出生成
- `src/pages/PortsTool.tsx`：端口列表、搜索 / 筛选与结束进程确认
- `src/pages/FileLockTool.tsx`：文件与文件夹占用检查及进程结束工作台
- `src/components/UpdateControl.tsx`：检查更新入口、静默检查、更新弹窗、下载进度与安装重启
- `src/pages/AudioTool.tsx`：音频转换工作区、批量列表、进度与输出设置
- `src/pages/KeyTool.tsx`：随机密钥与批量标识符生成
- `src/pages/PasswordTool.tsx`：随机密码生成、字符集与长度设置
- `src-tauri/src/audio/`：NCM / QMC / KGM / KWM 解密、格式嗅探与 ffmpeg 调用
- `src/seal/`：印章几何、SVG/Canvas 渲染、字体、导出、签名与保存
- `src/compress/`：图片压缩与批量导出
- `src/idphoto/`：证件照规格、背景抠图、6 寸排版与 DPI 元数据
- `src-tauri/src/pdf.rs`：PDFium 对象抽取、字体/图片/SVG 重组与单文件 HTML 输出
- `src-tauri/src/html2ppt/`：无头浏览器与 DOM 结构提取（`cdp.rs` 与 `assets/*.js`、`assets/hide.css`）、会话与转换流程（`mod.rs`）、原生文本框 / 图片的 PPTX 打包（`pptx.rs` 与主题母版资源）
- `src-tauri/src/winps.rs`：PowerShell 执行、UAC 提权封装与通用进程结束
- `src-tauri/src/winupdate.rs`：读取 Windows 更新暂停设置、生成 PowerShell 脚本并通过 UAC 提权执行、恢复默认值
- `src-tauri/src/winswitches.rs`：9 项 Windows 常用开关的注册表读写、外壳通知与资源管理器重启
- `src-tauri/src/ports.rs`：端口列表与进程结束的 PowerShell 封装
- `src-tauri/src/filelock.rs`：Restart Manager 文件/目录占用扫描与进程结束
- `src-tauri/src/textencoding.rs`：文本编码探测、预览解码、换行符整理与 `encoding_rs` 转码
- `src/color/color.ts`：HEX / RGB / HSL / HSV / CMYK 转换与输入解析
- `src/pdf/`：前端保存单文件 HTML
- `src-tauri/resources/`：`pdfium.dll` 与其 BSD 许可
- `src/components/`：自绘顶栏、侧栏、工具卡片
- `src/tools.ts`：工具与分组的产品内容
- `src/styles/global.css`：布局、主题变量与视觉细节
- `src/styles/seal.css` / `compress.css` / `pdf.css` / `html2ppt.css` / `idphoto.css` / `audio.css` / `password.css` / `keygen.css` / `winupdate.css` / `winswitches.css` / `color.css` / `ports.css` / `filelock.css` / `ico.css` / `diff.css` / `textencoding.css` / `wireguard.css`：各工具的工作区布局
- `src/styles/fonts.css`：内置字体声明
- `src-tauri/`：Tauri 外壳、窗口配置、dialog / updater / process 插件与图标
- `public/app.png`：应用图标；`src-tauri/icons` 由它生成并携带来源信息
- `public/fonts/`：两款内置篆体、授权文件与来源说明
- `scripts/generate-font-coverage.py`：从字体 cmap 生成缺字检查数据
- `scripts/release.ps1`：统一版本校验、签名构建、发布文件收集
- `scripts/collect-update.mjs`：复制 ASCII 文件名的签名安装包并生成 `latest.json`
- `.github/workflows/release.yml`：版本 tag 触发构建、草稿上传、发布 Release
- `release-notes/`：各版本更新说明（纯文本，写入更新弹窗与 Release）

## 设计

工作台采用 Windows 桌面工具类的惯例语言，以 uTools 的完成度为基准；不套装饰性视觉世界，把工艺放在对齐、间距、状态与速度里。

设计系统见 `DESIGN.md` 与 `.impeccable/design.json`；方向契约见 `.impeccable/surfaces/home.md` 与 `.impeccable/surfaces/seal.md`；产品事实见 `PRODUCT.md`。
