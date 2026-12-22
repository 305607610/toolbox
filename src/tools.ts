import type { LucideIcon } from "lucide-react";
import {
  AppWindow,
  Binary,
  Braces,
  FileImage,
  FileCode2,
  FileLock2,
  FileStack,
  GitCompare,
  IdCard,
  ImageDown,
  KeyRound,
  KeySquare,
  Languages,
  Music2,
  Network,
  Palette,
  Presentation,
  QrCode,
  ShieldOff,
  SlidersHorizontal,
  Stamp,
  ToggleLeft,
  Waypoints,
} from "lucide-react";

export type ToolId =
  | "seal"
  | "compress"
  | "idphoto"
  | "pdf"
  | "html2ppt"
  | "convert"
  | "imageedit"
  | "ico"
  | "qrcode"
  | "json"
  | "base64"
  | "diff"
  | "pdftools"
  | "textencoding"
  | "audio"
  | "password"
  | "keygen"
  | "winupdate"
  | "winswitches"
  | "color"
  | "ports"
  | "filelock"
  | "wireguard";
export type ToolGroupId = "documents" | "images" | "audio" | "dev" | "system";

export interface ToolGroup {
  id: ToolGroupId;
  label: string;
}

export interface Tool {
  id: ToolId;
  name: string;
  groupId: ToolGroupId;
  description: string;
  tags: string[];
  icon: LucideIcon;
  planned: string[];
}

export const toolGroups: ToolGroup[] = [
  { id: "documents", label: "文书" },
  { id: "images", label: "图像" },
  { id: "audio", label: "音频" },
  { id: "dev", label: "开发" },
  { id: "system", label: "系统" },
];

export const tools: Tool[] = [
  {
    id: "seal",
    name: "电子印章",
    groupId: "documents",
    description:
      "快速生成电子签章，支持自定义签章文字、样式、颜色，一键导出透明底签章图片",
    tags: ["公章", "个人章", "椭圆章", "手写签名"],
    icon: Stamp,
    planned: [],
  },
  {
    id: "pdf",
    name: "PDF 转 HTML",
    groupId: "documents",
    description:
      "把 PDF 转成单个可离线打开的 HTML，原页原样呈现，文字可编辑、图片可替换",
    tags: ["PDF", "HTML", "可编辑", "离线"],
    icon: FileCode2,
    planned: [],
  },
  {
    id: "html2ppt",
    name: "HTML 转 PPT",
    groupId: "documents",
    description:
      "用浏览器内核把 HTML 幻灯片高保真转成 PPTX，字体、颜色与版式原样保留，一页不少",
    tags: ["HTML", "PPTX", "幻灯片", "高保真"],
    icon: Presentation,
    planned: [],
  },
  {
    id: "pdftools",
    name: "PDF 工具箱",
    groupId: "documents",
    description:
      "合并、拆分、删除、旋转 PDF 页面，添加水印或印章，也能把图片转成 PDF",
    tags: ["合并", "拆分", "旋转", "水印", "图片转 PDF"],
    icon: FileStack,
    planned: [],
  },
  {
    id: "textencoding",
    name: "文本编码转换",
    groupId: "documents",
    description:
      "自动识别并批量转换 UTF-8、GBK、Big5、UTF-16 等文本编码与换行符",
    tags: ["UTF-8", "GBK", "编码转换", "乱码修复"],
    icon: Languages,
    planned: [],
  },
  {
    id: "compress",
    name: "图片压缩",
    groupId: "images",
    description:
      "无损 / 有损压缩图片，在控制画质损耗的前提下减小图片体积，支持批量处理",
    tags: ["JPG", "PNG", "WebP", "批量"],
    icon: ImageDown,
    planned: [],
  },
  {
    id: "idphoto",
    name: "证件照",
    groupId: "images",
    description:
      "一寸、二寸证件照制作，自动更换底色，可排版到 6 寸相纸打印",
    tags: ["一寸", "二寸", "换底色", "排版打印"],
    icon: IdCard,
    planned: [],
  },
  {
    id: "convert",
    name: "图片格式转换",
    groupId: "images",
    description:
      "把一批图片统一转成 JPG、PNG 或 WebP，保持原尺寸与画面内容",
    tags: ["JPG", "PNG", "WebP", "批量"],
    icon: FileImage,
    planned: [],
  },
  {
    id: "imageedit",
    name: "图片处理",
    groupId: "images",
    description:
      "批量旋转、翻转、裁剪、缩放与加水印，同一组设置一次套用到所有图片",
    tags: ["旋转", "裁剪", "缩放", "水印"],
    icon: SlidersHorizontal,
    planned: [],
  },
  {
    id: "ico",
    name: "ICO 图标生成",
    groupId: "images",
    description:
      "把 PNG、SVG 等图片按多种像素尺寸打包生成 Windows ICO 图标",
    tags: ["ICO", "图标", "SVG", "多尺寸"],
    icon: AppWindow,
    planned: [],
  },
  {
    id: "qrcode",
    name: "二维码",
    groupId: "images",
    description:
      "生成文本、网址与 WiFi 二维码，也能从图片或剪贴板识别二维码",
    tags: ["生成", "识别", "WiFi", "PNG / SVG"],
    icon: QrCode,
    planned: [],
  },
  {
    id: "audio",
    name: "音频转换",
    groupId: "audio",
    description:
      "解密网易云、QQ 音乐、酷狗、酷我的加密音频，再转成 MP3、FLAC 等通用格式",
    tags: ["NCM", "QMC", "MFLAC", "KGM", "KWM", "批量"],
    icon: Music2,
    planned: [],
  },
  {
    id: "keygen",
    name: "密钥生成",
    groupId: "dev",
    description:
      "生成随机密钥与批量标识符，支持 Hex、Base64 编码和 UUID、ULID、NanoID",
    tags: ["密钥", "JWT", "UUID", "ULID", "NanoID"],
    icon: KeySquare,
    planned: [],
  },
  {
    id: "password",
    name: "随机密码",
    groupId: "dev",
    description:
      "生成安全随机的密码，可自定义长度与字符集，默认 12 位，一键复制",
    tags: ["密码", "随机", "安全", "强度"],
    icon: KeyRound,
    planned: [],
  },
  {
    id: "json",
    name: "JSON 格式化",
    groupId: "dev",
    description:
      "格式化、压缩、校验与排序 JSON，出错时直接定位到行列",
    tags: ["格式化", "压缩", "校验", "高亮"],
    icon: Braces,
    planned: [],
  },
  {
    id: "base64",
    name: "Base64 / URL 编解码",
    groupId: "dev",
    description:
      "文本与文件的 Base64 编解码，以及 URL 编码解码和查询参数解析",
    tags: ["Base64", "URL", "文件", "Data URL"],
    icon: Binary,
    planned: [],
  },
  {
    id: "color",
    name: "颜色转换",
    groupId: "dev",
    description: "HEX、RGB、HSL、HSV、CMYK 互相转换，可选色并一键复制",
    tags: ["HEX", "RGB", "HSL", "取色"],
    icon: Palette,
    planned: [],
  },
  {
    id: "diff",
    name: "文本对比",
    groupId: "dev",
    description: "双栏或合并对比两段文本与代码，逐行高亮新增、删除与局部差异",
    tags: ["对比", "Diff", "行内高亮", "文本"],
    icon: GitCompare,
    planned: [],
  },
  {
    id: "wireguard",
    name: "WireGuard 转 Clash",
    groupId: "dev",
    description: "将 WireGuard 配置与 HTTPS / SOCKS5 代理链接转为 Clash / Mihomo 配置",
    tags: ["WireGuard", "Clash", "Mihomo", "HTTPS"],
    icon: Waypoints,
    planned: [],
  },
  {
    id: "winupdate",
    name: "禁用 Windows 更新",
    groupId: "system",
    description: "把 Windows 更新暂停到指定日期，可随时恢复",
    tags: ["Windows", "更新", "暂停"],
    icon: ShieldOff,
    planned: [],
  },
  {
    id: "winswitches",
    name: "Windows 常用开关",
    groupId: "system",
    description: "快速开关扩展名、经典右键菜单、长路径与休眠等常用系统设置",
    tags: ["Windows", "系统开关", "右键菜单", "扩展名"],
    icon: ToggleLeft,
    planned: [],
  },
  {
    id: "ports",
    name: "端口 / 进程查看",
    groupId: "system",
    description: "查看本机监听的端口、PID 与进程，可结束占用端口的进程",
    tags: ["端口", "进程", "PID", "网络"],
    icon: Network,
    planned: [],
  },
  {
    id: "filelock",
    name: "文件占用 / 解锁",
    groupId: "system",
    description: "查看正在占用文件或文件夹的进程，支持直接结束进程解除占用",
    tags: ["文件占用", "解锁", "进程", "PID"],
    icon: FileLock2,
    planned: [],
  },
];

export const toolsInGroup = (groupId: ToolGroupId) =>
  tools.filter((tool) => tool.groupId === groupId);

export const getGroup = (groupId: ToolGroupId) =>
  toolGroups.find((group) => group.id === groupId);

export const getTool = (id: string | undefined) =>
  tools.find((tool) => tool.id === id);

export const isToolGroupId = (value: string | null): value is ToolGroupId =>
  !!value && toolGroups.some((group) => group.id === value);
