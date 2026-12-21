import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { App as AntdApp, Button, Segmented, Spin } from "antd";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  FileWarning,
  FolderOpen,
  Presentation,
  RotateCw,
} from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import HelpTip from "../components/HelpTip";
import { formatBytes } from "../compress/compress";
import { useToolBack } from "../hooks/useToolBack";
import { stemOf } from "../lib/files";
import { sanitizeFilename } from "../seal/filename";
import { isTauri } from "../seal/save";
import "../styles/html2ppt.css";

type Clarity = 1600 | 2560 | 3840;

interface PreviewPage {
  index: number;
  width: number;
  height: number;
  thumb: string;
}

interface PreviewResult {
  sessionId: string;
  title: string;
  pageCount: number;
  pages: PreviewPage[];
  slideWidthIn: number;
  slideHeightIn: number;
  slideWidthPx: number;
  slideHeightPx: number;
  info: string;
  warnings: string[];
}

interface ExportResult {
  path: string;
  pageCount: number;
  bytes: number;
  warnings: string[];
}

interface Progress {
  stage: string;
  current: number;
  total: number;
}

const CLARITY_OPTIONS: { label: string; value: Clarity }[] = [
  { label: "标准", value: 1600 },
  { label: "高清", value: 2560 },
  { label: "超清", value: 3840 },
];

const errorText = (cause: unknown) => {
  if (typeof cause === "string") return cause;
  if (cause instanceof Error) return cause.message;
  try {
    return JSON.stringify(cause);
  } catch {
    return String(cause);
  }
};

const fileNameOf = (path: string) =>
  path.split(/[\\/]/).filter(Boolean).pop() ?? path;

const ratioLabel = (width: number, height: number) => {
  if (!width || !height) return "";
  const value = width / height;
  const known: [number, string][] = [
    [16 / 9, "16:9"],
    [4 / 3, "4:3"],
    [3 / 2, "3:2"],
    [1, "1:1"],
    [21 / 9, "21:9"],
    [210 / 297, "A4 纵向"],
    [297 / 210, "A4 横向"],
  ];
  for (const [target, label] of known) {
    if (Math.abs(value - target) < 0.012) return label;
  }
  return `${value.toFixed(2)} : 1`;
};

/**
 * 拖入的 File 只能读到正文，拿不到同目录里的 CSS、图片和字体。这里判断
 * HTML 是否引用了本地相对资源；引用了就请用户通过文件选择器打开原始路径，
 * 避免出现“能打开但样式丢了”的假成功。
 */
const referencesLocalAssets = (html: string) => {
  if (/<base\b/i.test(html)) return true;

  const attribute =
    /\b(?:src|href|poster|data)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi;
  let match: RegExpExecArray | null;
  while ((match = attribute.exec(html))) {
    const raw = match[1].replace(/^["']|["']$/g, "").trim();
    if (!raw) continue;
    if (
      /^(?:data:|https?:|#|mailto:|tel:|javascript:|blob:|about:|\/\/)/i.test(
        raw,
      )
    ) {
      continue;
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) continue;
    return true;
  }

  if (
    /url\(\s*(['"]?)(?!data:|https?:|#|\/\/|about:)([^)'"]+)\1\s*\)/i.test(
      html,
    )
  ) {
    return true;
  }
  if (/@import\s+(?:url\()?\s*['"]?(?!data:|https?:|\/\/)/i.test(html)) {
    return true;
  }
  return false;
};

export default function HtmlToPptTool() {
  const goBack = useToolBack();
  const { message } = AntdApp.useApp();

  const [filePath, setFilePath] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");
  const [progressText, setProgressText] = useState("");
  const [reloadTick, setReloadTick] = useState(0);
  const [pageIndex, setPageIndex] = useState(0);
  const [dragging, setDragging] = useState(false);

  const [clarity, setClarity] = useState<Clarity>(2560);

  const requestRef = useRef(0);
  const mountedRef = useRef(true);
  const activeThumbRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: UnlistenFn | undefined;
    void listen<Progress>("html2ppt-progress", (event) => {
      const payload = event.payload;
      const { stage, current, total } = payload;
      if (stage === "launch") {
        setProgressText("正在启动浏览器渲染内核…");
      } else if (stage === "load") {
        setProgressText("正在加载页面…");
      } else if (stage === "analyze") {
        setProgressText("正在读取文字与图片…");
      } else if (stage === "preview") {
        setProgressText(`正在生成预览 · 第 ${current} / ${total} 页`);
      } else if (stage === "capture") {
        setProgressText(`正在提取图片 · 第 ${current} / ${total} 页`);
      } else if (stage === "background") {
        setProgressText(`正在渲染背景 · 第 ${current} / ${total} 页`);
      } else if (stage === "build") {
        setProgressText(`正在生成幻灯片 · 第 ${current} / ${total} 页`);
      }
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!filePath) return;
    if (!isTauri()) {
      setPreview(null);
      setPreviewing(false);
      setError("HTML 转 PPT 需要在桌面应用中使用。");
      return;
    }

    const requestId = ++requestRef.current;
    setPreviewing(true);
    setError("");
    setProgressText("正在准备渲染…");

    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const result = await invoke<PreviewResult>("html2ppt_preview", {
            path: filePath,
          });
          if (!mountedRef.current || requestRef.current !== requestId) return;
          setPreview(result);
          setPageIndex((current) =>
            current < result.pageCount ? current : 0,
          );
          setProgressText("");
        } catch (cause) {
          if (!mountedRef.current || requestRef.current !== requestId) return;
          setPreview(null);
          setError(errorText(cause));
        } finally {
          if (mountedRef.current && requestRef.current === requestId) {
            setPreviewing(false);
          }
        }
      })();
    }, 180);

    return () => window.clearTimeout(timer);
  }, [filePath, reloadTick]);

  useEffect(() => {
    if (!preview || preview.pageCount <= 1) return;
    activeThumbRef.current?.scrollIntoView({
      block: "nearest",
      inline: "center",
      behavior: "smooth",
    });
  }, [pageIndex, preview]);

  const acceptFile = useCallback((path: string, displayName?: string) => {
    setFileName(displayName ?? fileNameOf(path));
    setFilePath(path);
    setPreview(null);
    setError("");
    setPageIndex(0);
    setReloadTick((value) => value + 1);
  }, []);

  const pickFile = useCallback(async () => {
    if (exporting) return;
    if (!isTauri()) {
      message.error("HTML 转 PPT 需要在桌面应用中使用。");
      return;
    }
    try {
      const selected = await open({
        multiple: false,
        directory: false,
        filters: [{ name: "HTML", extensions: ["html", "htm"] }],
      });
      if (typeof selected === "string" && selected) {
        acceptFile(selected);
      }
    } catch (cause) {
      message.error(errorText(cause));
    }
  }, [acceptFile, exporting, message]);

  const exportPptx = async () => {
    if (!preview || previewing || exporting || error) return;
    if (!isTauri()) {
      message.error("导出需要在桌面应用中使用。");
      return;
    }
    setExporting(true);
    try {
      const suggested = `${sanitizeFilename(
        stemOf(fileName) || "演示文稿",
        "演示文稿",
      )}.pptx`;
      const target = await save({
        defaultPath: suggested,
        filters: [{ name: "PowerPoint 演示文稿", extensions: ["pptx"] }],
      });
      if (!target) return;
      setProgressText("正在准备幻灯片…");
      const result = await invoke<ExportResult>("html2ppt_export", {
        sessionId: preview.sessionId,
        clarity,
        path: target,
      });
      if (mountedRef.current) {
        message.success(
          `已导出 ${result.pageCount} 页 · ${formatBytes(result.bytes)}`,
        );
        if (result.warnings && result.warnings.length > 0) {
          message.warning(result.warnings.join(" "));
        }
      }
    } catch (cause) {
      message.error(errorText(cause));
    } finally {
      if (mountedRef.current) setExporting(false);
    }
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !previewing && !exporting) {
        goBack();
        return;
      }
      if (!preview || preview.pageCount <= 1) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable='true']")) return;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        setPageIndex((current) => Math.max(0, current - 1));
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        setPageIndex((current) =>
          Math.min(preview.pageCount - 1, current + 1),
        );
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [exporting, goBack, preview, previewing]);

  const onDrop = async (event: React.DragEvent) => {
    event.preventDefault();
    setDragging(false);
    if (exporting || previewing) return;
    const dropped = event.dataTransfer.files?.[0];
    if (!dropped) return;
    if (!/\.html?$/i.test(dropped.name)) {
      message.error("请选择 HTML 文件（.html 或 .htm）");
      return;
    }
    try {
      const html = await dropped.text();
      if (referencesLocalAssets(html)) {
        message.warning({
          content:
            "这份 HTML 引用了同目录的样式、图片或字体，拖入时无法一并读取。请点击「选择 HTML」打开原文件，才能保持样式一致。",
          duration: 6,
        });
        return;
      }
      if (!isTauri()) {
        message.error("HTML 转 PPT 需要在桌面应用中使用。");
        return;
      }
      const path = await invoke<string>("html2ppt_import_html", {
        html,
        name: dropped.name,
      });
      acceptFile(path, dropped.name);
    } catch (cause) {
      message.error(errorText(cause));
    }
  };

  const currentPage = preview?.pages[pageIndex] ?? null;
  const canExport =
    !!preview && !previewing && !exporting && !error && preview.pageCount > 0;
  const pageRatio = preview
    ? ratioLabel(preview.slideWidthPx, preview.slideHeightPx)
    : "";
  const slideSizeText = preview
    ? `${preview.slideWidthIn.toFixed(2)} × ${preview.slideHeightIn.toFixed(2)} in`
    : "";

  const exportMeta = useMemo(() => {
    if (!preview) return "";
    return `${preview.pageCount} 页 · 长边 ${clarity} px`;
  }, [clarity, preview]);

  const stageMeta = preview
    ? preview.pageCount > 1
      ? `第 ${pageIndex + 1} / ${preview.pageCount} 页 · ${pageRatio} · ${slideSizeText}`
      : `${pageRatio} · ${slideSizeText}`
    : "";

  return (
    <div
      className="tool-page html2ppt-page"
      onDragEnter={(event) => {
        event.preventDefault();
        if (!exporting && !previewing && filePath) setDragging(true);
      }}
      onDragOver={(event) => event.preventDefault()}
      onDragLeave={(event) => {
        if (event.currentTarget === event.target) setDragging(false);
      }}
      onDrop={(event) => void onDrop(event)}
    >
      <h1 className="visually-hidden">HTML 转 PPT</h1>

      <div className="h2p-topbar">
        <Button
          type="text"
          className="back-btn"
          icon={<ArrowLeft size={16} strokeWidth={1.8} />}
          onClick={goBack}
        >
          返回工作台
        </Button>
      </div>

      {!filePath ? (
        <div className="h2p-empty-wrap">
          <div className="h2p-drop" onClick={() => void pickFile()}>
            <span className="h2p-drop-icon" aria-hidden="true">
              <Presentation size={26} strokeWidth={1.6} />
            </span>
            <h2>拖入 HTML 开始转换</h2>
            <p>
              把 HTML 幻灯片转成 PPTX，字体、颜色、间距与版式都保持与浏览器渲染一致。请选择本地 .html / .htm 文件，以完整加载同目录的样式与图片。
            </p>
            <Button
              type="primary"
              size="large"
              icon={<FolderOpen size={16} strokeWidth={1.8} />}
              onClick={(event) => {
                event.stopPropagation();
                void pickFile();
              }}
            >
              选择 HTML
            </Button>
          </div>
        </div>
      ) : preview ? (
        <div className="h2p-workspace">
          <section className="h2p-stage" aria-label="幻灯片预览">
            <header className="h2p-stage-head">
              <div className="h2p-stage-file">
                <Presentation size={15} strokeWidth={1.7} aria-hidden="true" />
                <span title={fileName}>{fileName}</span>
              </div>
              <span className="h2p-stage-meta">{stageMeta}</span>
            </header>

            <div className="h2p-stage-body">
              <div className="h2p-viewport">
                {currentPage && (
                  <img
                    className="h2p-slide"
                    src={currentPage.thumb}
                    alt={`第 ${pageIndex + 1} 页预览`}
                    draggable={false}
                  />
                )}
              </div>

              {preview.pageCount > 1 && (
                <>
                  <Button
                    shape="circle"
                    size="small"
                    className="h2p-nav h2p-nav-prev"
                    icon={<ChevronLeft size={17} strokeWidth={1.9} />}
                    aria-label="上一页"
                    disabled={previewing || pageIndex <= 0}
                    onClick={() =>
                      setPageIndex((current) => Math.max(0, current - 1))
                    }
                  />
                  <Button
                    shape="circle"
                    size="small"
                    className="h2p-nav h2p-nav-next"
                    icon={<ChevronRight size={17} strokeWidth={1.9} />}
                    aria-label="下一页"
                    disabled={
                      previewing || pageIndex >= preview.pageCount - 1
                    }
                    onClick={() =>
                      setPageIndex((current) =>
                        Math.min(preview.pageCount - 1, current + 1),
                      )
                    }
                  />
                  <span className="h2p-page-pill" aria-hidden="true">
                    {pageIndex + 1} / {preview.pageCount}
                  </span>
                </>
              )}

              {previewing && (
                <div className="h2p-stage-busy" role="status">
                  <Spin size="small" />
                  <span>{progressText || "正在重新渲染…"}</span>
                </div>
              )}
            </div>

            {preview.pageCount > 1 && (
              <div className="h2p-filmstrip" aria-label="页面列表">
                {preview.pages.map((page, index) => (
                  <button
                    key={page.index}
                    type="button"
                    ref={index === pageIndex ? activeThumbRef : undefined}
                    className={`h2p-thumb${
                      index === pageIndex ? " is-active" : ""
                    }`}
                    aria-label={`查看第 ${index + 1} 页`}
                    aria-current={index === pageIndex ? "page" : undefined}
                    disabled={previewing}
                    onClick={() => setPageIndex(index)}
                  >
                    <img src={page.thumb} alt="" draggable={false} />
                    <span className="h2p-thumb-no">{index + 1}</span>
                  </button>
                ))}
              </div>
            )}
          </section>

          <aside className="h2p-panel" aria-label="转换设置">
            <section className="h2p-export">
              <div className="h2p-export-head">
                <span className="h2p-export-title">导出</span>
                <span className="h2p-export-meta">{exportMeta}</span>
              </div>
              <Button
                type="primary"
                size="large"
                block
                className="h2p-export-btn"
                icon={<Download size={16} strokeWidth={1.8} />}
                loading={exporting}
                disabled={!canExport}
                onClick={() => void exportPptx()}
              >
                导出 PPTX
              </Button>
              {exporting && progressText && (
                <p className="h2p-export-progress" role="status">
                  {progressText}
                </p>
              )}
            </section>

            <section className="h2p-section">
              <h2 className="h2p-section-title">转换设置</h2>

              <div className="h2p-field">
                <div className="h2p-label-row">
                  <span className="h2p-label">清晰度</span>
                  <HelpTip text="只影响导出清晰度，不改变排版。标准 / 高清 / 超清分别对应长边 1600 / 2560 / 3840 像素。" />
                </div>
                <Segmented
                  block
                  size="small"
                  value={clarity}
                  options={CLARITY_OPTIONS}
                  onChange={(value) => setClarity(value as Clarity)}
                  disabled={exporting}
                />
              </div>
            </section>

            <section className="h2p-section">
              <h2 className="h2p-section-title">文件</h2>
              <div className="h2p-file-row">
                <div className="h2p-file-text">
                  <span className="h2p-file-name" title={fileName}>
                    {fileName}
                  </span>
                </div>
                <Button
                  type="text"
                  size="small"
                  disabled={exporting}
                  onClick={() => void pickFile()}
                >
                  更换文件
                </Button>
              </div>
            </section>

            {preview.warnings.length > 0 && (
              <div className="h2p-warnings">
                {preview.warnings.map((warning, index) => (
                  <p key={`${index}-${warning}`}>{warning}</p>
                ))}
              </div>
            )}
          </aside>
        </div>
      ) : previewing ? (
        <div className="h2p-state-wrap">
          <div className="h2p-state-card" role="status" aria-live="polite">
            <span className="h2p-drop-icon" aria-hidden="true">
              <Presentation size={26} strokeWidth={1.6} />
            </span>
            <h2>正在用浏览器渲染…</h2>
            <p className="h2p-state-file" title={fileName}>
              {fileName}
            </p>
            <Spin />
            <p className="h2p-progress-text">
              {progressText || "正在准备渲染…"}
            </p>
          </div>
        </div>
      ) : (
        <div className="h2p-state-wrap">
          <div className="h2p-state-card">
            <span className="h2p-drop-icon is-error" aria-hidden="true">
              <FileWarning size={26} strokeWidth={1.6} />
            </span>
            <h2>没有转换成功</h2>
            <p className="h2p-state-file" title={fileName}>
              {fileName}
            </p>
            <p className="h2p-error-text">{error || "转换失败，请重试。"}</p>
            <div className="h2p-error-actions">
              <Button
                type="primary"
                icon={<FolderOpen size={16} strokeWidth={1.8} />}
                onClick={() => void pickFile()}
              >
                重新选择
              </Button>
              <Button
                icon={<RotateCw size={15} strokeWidth={1.8} />}
                onClick={() => setReloadTick((value) => value + 1)}
              >
                再试一次
              </Button>
            </div>
          </div>
        </div>
      )}

      <div
        className={`h2p-drop-overlay${dragging ? " is-active" : ""}`}
        aria-hidden="true"
      >
        <Presentation size={22} strokeWidth={1.7} />
        松开以打开 HTML
      </div>
    </div>
  );
}
