import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  App as AntdApp,
  Button,
  ColorPicker,
  Segmented,
  Slider,
  Spin,
} from "antd";
import {
  ArrowLeft,
  Download,
  Image as ImageIcon,
  ImagePlus,
  RefreshCw,
} from "lucide-react";
import { useToolBack } from "../hooks/useToolBack";
import { formatBytes } from "../compress/compress";
import { stemOf } from "../lib/files";
import { sanitizeFilename } from "../seal/filename";
import { saveExport } from "../seal/save";
import {
  decodeIcoSource,
  DEFAULT_ICO_SIZES,
  ICO_SIZES,
  isSupportedIcoSource,
  packIco,
  renderIcoFrame,
  type IcoFrame,
  type IcoOptions,
  type IcoSize,
} from "../ico/ico";
import "../styles/studio.css";
import "../styles/ico.css";

interface SourceMeta {
  file: File;
  name: string;
  size: number;
  width: number;
  height: number;
}

interface RenderedPreview {
  size: IcoSize;
  url: string;
  bytes: number;
  frame: IcoFrame;
}

const DEFAULT_OPTIONS: IcoOptions = {
  fit: "contain",
  paddingPercent: 0,
  radiusPercent: 0,
  background: null,
};

export default function IcoTool() {
  const goBack = useToolBack();
  const { message } = AntdApp.useApp();

  const [source, setSource] = useState<SourceMeta | null>(null);
  const [selectedSizes, setSelectedSizes] = useState<IcoSize[]>(DEFAULT_ICO_SIZES);
  const [options, setOptions] = useState<IcoOptions>(DEFAULT_OPTIONS);
  const [bgMode, setBgMode] = useState<"transparent" | "solid">("transparent");
  const [solidBg, setSolidBg] = useState("#ffffff");
  const [previews, setPreviews] = useState<RenderedPreview[]>([]);
  const [rendering, setRendering] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [dragging, setDragging] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const previewsRef = useRef<RenderedPreview[]>([]);
  const runRef = useRef(0);

  const revokePreviews = useCallback((list: RenderedPreview[]) => {
    for (const item of list) URL.revokeObjectURL(item.url);
  }, []);

  useEffect(
    () => () => {
      revokePreviews(previewsRef.current);
    },
    [revokePreviews],
  );

  const loadFile = useCallback(
    async (file: File) => {
      if (!isSupportedIcoSource(file)) {
        message.warning("请选择 PNG、SVG、JPG、WebP、GIF、BMP 或 AVIF 图片");
        return;
      }
      try {
        const decoded = await decodeIcoSource(file);
        try {
          setSource({
            file,
            name: file.name,
            size: file.size,
            width: decoded.width,
            height: decoded.height,
          });
        } finally {
          decoded.cleanup();
        }
      } catch {
        message.error("无法读取这张图片");
      }
    },
    [message],
  );

  const effectiveOptions = useMemo<IcoOptions>(
    () => ({
      ...options,
      background: bgMode === "solid" ? solidBg : null,
    }),
    [options, bgMode, solidBg],
  );

  useEffect(() => {
    if (!source) {
      revokePreviews(previewsRef.current);
      previewsRef.current = [];
      setPreviews([]);
      return;
    }

    const run = ++runRef.current;
    setRendering(true);

    const timer = window.setTimeout(() => {
      void (async () => {
        let decoded: Awaited<ReturnType<typeof decodeIcoSource>> | null = null;
        try {
          decoded = await decodeIcoSource(source.file);
          if (runRef.current !== run) return;

          const ordered = [...selectedSizes].sort((a, b) => b - a);
          const next: RenderedPreview[] = [];
          for (const size of ordered) {
            const frame = await renderIcoFrame(decoded, size, effectiveOptions);
            if (runRef.current !== run) {
              for (const item of next) URL.revokeObjectURL(item.url);
              return;
            }
            next.push({
              size,
              url: URL.createObjectURL(frame.blob),
              bytes: frame.pngBytes.length,
              frame,
            });
          }

          revokePreviews(previewsRef.current);
          previewsRef.current = next;
          setPreviews(next);
        } catch {
          if (runRef.current === run) {
            message.error("生成图标预览失败");
          }
        } finally {
          decoded?.cleanup();
          if (runRef.current === run) {
            setRendering(false);
          }
        }
      })();
    }, 80);

    return () => {
      window.clearTimeout(timer);
      runRef.current += 1;
    };
  }, [source, selectedSizes, effectiveOptions, revokePreviews, message]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(
          "input, textarea, [contenteditable='true'], .ant-select, .ant-popover, .ant-color-picker",
        ) ||
        document.querySelector(
          ".ant-popover:not(.ant-popover-hidden), .ant-select-dropdown:not(.ant-select-dropdown-hidden), .ant-color-picker",
        )
      ) {
        return;
      }
      goBack();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [goBack]);

  const toggleSize = (size: IcoSize) => {
    setSelectedSizes((current) => {
      if (current.includes(size)) {
        if (current.length <= 1) return current;
        return current.filter((item) => item !== size);
      }
      return [...current, size].sort((a, b) => a - b);
    });
  };

  const estimatedBytes = useMemo(() => {
    if (previews.length === 0) return 0;
    return previews.reduce((sum, item) => sum + item.bytes, 6 + 16 * previews.length);
  }, [previews]);

  const exportIco = async () => {
    if (!source || previews.length === 0 || rendering) return;
    setExporting(true);
    try {
      const icoBytes = packIco(previews.map((item) => item.frame));
      const filename = `${sanitizeFilename(stemOf(source.name), "icon")}.ico`;
      const result = await saveExport(icoBytes, filename, "ico");
      if (result.status === "saved") {
        message.success(`已导出：${result.path}`);
      }
    } catch (error) {
      message.error(error instanceof Error ? error.message : "导出失败");
    } finally {
      setExporting(false);
    }
  };

  const clearSource = () => {
    setSource(null);
    if (inputRef.current) inputRef.current.value = "";
  };

  const carriesFiles = (event: React.DragEvent) =>
    Array.from(event.dataTransfer?.types ?? []).includes("Files");

  const onDragEnter = (event: React.DragEvent<HTMLDivElement>) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    dragDepth.current += 1;
    setDragging(true);
  };

  const onDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };

  const onDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    if (!carriesFiles(event)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };

  const onDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) void loadFile(file);
  };

  const maxSize = selectedSizes.length > 0 ? Math.max(...selectedSizes) : 0;

  return (
    <div
      className="tool-page studio-page"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <h1 className="visually-hidden">ICO 图标生成</h1>

      <div className="studio-topbar">
        <Button
          type="text"
          className="back-btn"
          icon={<ArrowLeft size={16} strokeWidth={1.8} />}
          onClick={goBack}
        >
          返回工作台
        </Button>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept=".png,.svg,.jpg,.jpeg,.webp,.gif,.bmp,.avif,image/png,image/svg+xml,image/jpeg,image/webp,image/gif,image/bmp,image/avif"
        tabIndex={-1}
        className="visually-hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void loadFile(file);
        }}
      />

      {!source ? (
        <div className="studio-empty-wrap">
          <div
            className="studio-drop"
            onClick={() => inputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                inputRef.current?.click();
              }
            }}
          >
            <span className="studio-drop-icon" aria-hidden="true">
              <ImageIcon size={26} strokeWidth={1.6} />
            </span>
            <h2>拖入图片生成 ICO 图标</h2>
            <p>支持 PNG、SVG、JPG、WebP、GIF、BMP、AVIF。</p>
            <Button
              type="primary"
              size="large"
              icon={<ImagePlus size={16} strokeWidth={1.8} />}
              onClick={(event) => {
                event.stopPropagation();
                inputRef.current?.click();
              }}
            >
              选择图片
            </Button>
          </div>
        </div>
      ) : (
        <div className="studio-workspace">
          <section className="studio-card" aria-label="尺寸预览">
            <header className="studio-card-head">
              <div className="studio-card-title">
                <strong title={source.name}>{source.name}</strong>
                <span>
                  {source.width}×{source.height} · {formatBytes(source.size)}
                </span>
              </div>
              <div className="studio-card-actions">
                <Button
                  size="small"
                  icon={<RefreshCw size={14} strokeWidth={1.8} />}
                  onClick={() => inputRef.current?.click()}
                >
                  更换图片
                </Button>
                <Button size="small" type="text" onClick={clearSource}>
                  清空
                </Button>
              </div>
            </header>

            <div className="ico-card-body">
              {rendering && previews.length === 0 ? (
                <div style={{ padding: "56px 0", textAlign: "center" }}>
                  <Spin />
                </div>
              ) : (
                <div className="ico-grid">
                  {previews.map((item) => {
                    const displaySize = Math.min(item.size, 96);
                    return (
                      <div className="ico-tile" key={item.size}>
                        <div className="ico-stage">
                          <img
                            src={item.url}
                            alt={`${item.size}×${item.size}`}
                            style={{ width: displaySize, height: displaySize }}
                            draggable={false}
                          />
                        </div>
                        <div className="ico-tile-meta">
                          <strong>
                            {item.size}×{item.size}
                          </strong>
                          <span>{formatBytes(item.bytes)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          <aside className="studio-panel" aria-label="图标设置">
            <div className="studio-panel-head">
              <h2 className="studio-panel-title">图标设置</h2>
              <span className="studio-panel-meta">
                {selectedSizes.length} 个尺寸
              </span>
            </div>

            <section className="studio-section">
              <h3 className="studio-section-title">包含尺寸</h3>
              <div className="ico-preset-row">
                <Button
                  size="small"
                  onClick={() => setSelectedSizes(DEFAULT_ICO_SIZES)}
                >
                  Windows 标准
                </Button>
                <Button
                  size="small"
                  onClick={() => setSelectedSizes([16, 32, 48])}
                >
                  网页 Favicon
                </Button>
                <Button
                  size="small"
                  onClick={() => setSelectedSizes([...ICO_SIZES])}
                >
                  全选
                </Button>
              </div>
              <div className="ico-size-grid">
                {ICO_SIZES.map((size) => {
                  const active = selectedSizes.includes(size);
                  return (
                    <button
                      key={size}
                      type="button"
                      className={`ico-size-btn${active ? " is-active" : ""}`}
                      aria-pressed={active}
                      onClick={() => toggleSize(size)}
                    >
                      {size}
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="studio-section">
              <h3 className="studio-section-title">缩放方式</h3>
              <Segmented
                block
                className="studio-segmented"
                value={options.fit}
                options={[
                  { label: "居中完整", value: "contain" },
                  { label: "铺满裁切", value: "cover" },
                ]}
                onChange={(value) =>
                  setOptions((prev) => ({
                    ...prev,
                    fit: value as IcoOptions["fit"],
                  }))
                }
              />
            </section>

            <section className="studio-section">
              <div className="studio-label-row">
                <h3 className="studio-section-title">内边距</h3>
                <span className="studio-value">{options.paddingPercent}%</span>
              </div>
              <Slider
                min={0}
                max={25}
                value={options.paddingPercent}
                onChange={(value) =>
                  setOptions((prev) => ({ ...prev, paddingPercent: value }))
                }
              />
            </section>

            <section className="studio-section">
              <div className="studio-label-row">
                <h3 className="studio-section-title">圆角</h3>
                <span className="studio-value">{options.radiusPercent}%</span>
              </div>
              <Slider
                min={0}
                max={50}
                value={options.radiusPercent}
                onChange={(value) =>
                  setOptions((prev) => ({ ...prev, radiusPercent: value }))
                }
              />
            </section>

            <section className="studio-section">
              <h3 className="studio-section-title">背景</h3>
              <Segmented
                block
                className="studio-segmented"
                value={bgMode}
                options={[
                  { label: "透明", value: "transparent" },
                  { label: "纯色", value: "solid" },
                ]}
                onChange={(value) =>
                  setBgMode(value as "transparent" | "solid")
                }
              />
              {bgMode === "solid" && (
                <ColorPicker
                  value={solidBg}
                  disabledAlpha
                  showText
                  onChange={(color) =>
                    setSolidBg(color.toHexString().slice(0, 7))
                  }
                />
              )}
            </section>

            <section className="studio-result">
              <div className="studio-result-head">
                <span className="studio-result-title">导出文件</span>
                <span className="studio-status" aria-live="polite">
                  {rendering ? "渲染中…" : "已就绪"}
                </span>
              </div>

              <div className="studio-stats">
                <div className="studio-stat">
                  <span>包含尺寸</span>
                  <strong>{selectedSizes.length} 项</strong>
                </div>
                <div className="studio-stat">
                  <span>最大尺寸</span>
                  <strong>{maxSize}px</strong>
                </div>
                <div className="studio-stat">
                  <span>预估体积</span>
                  <strong>
                    {estimatedBytes > 0 ? formatBytes(estimatedBytes) : "—"}
                  </strong>
                </div>
              </div>

              <Button
                type="primary"
                size="large"
                block
                className="studio-export"
                icon={<Download size={16} strokeWidth={1.8} />}
                loading={exporting}
                disabled={rendering || previews.length === 0}
                onClick={() => void exportIco()}
              >
                导出 ICO
              </Button>
            </section>
          </aside>
        </div>
      )}

      <div
        className={`studio-drop-overlay${dragging ? " is-active" : ""}`}
        aria-hidden="true"
      >
        <ImagePlus size={22} strokeWidth={1.7} />
        松开以更换图片
      </div>
    </div>
  );
}
