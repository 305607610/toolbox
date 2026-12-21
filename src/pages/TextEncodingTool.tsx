import { useCallback, useEffect, useRef, useState } from "react";
import {
  App as AntdApp,
  Button,
  Modal,
  Popconfirm,
  Segmented,
  Select,
  Spin,
  Tooltip,
} from "antd";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowLeft,
  Download,
  FileText,
  FolderPlus,
  Languages,
  Plus,
  X,
} from "lucide-react";
import HelpTip from "../components/HelpTip";
import { useToolBack } from "../hooks/useToolBack";
import { formatBytes } from "../compress/compress";
import { dedupeFilename } from "../compress/compress";
import { exportBatch } from "../compress/export";
import { extensionOf, readFileBytes, saveRawBytes, stemOf } from "../lib/files";
import { isTauri } from "../seal/save";
import { sanitizeFilename } from "../seal/filename";
import "../styles/studio.css";
import "../styles/textencoding.css";

interface InspectResult {
  detectedEncoding: string;
  detectedLabel: string;
  usedEncoding: string;
  usedLabel: string;
  hasBom: boolean;
  lineEnding: string;
  charCount: number;
  lineCount: number;
  decodeErrors: boolean;
  likelyBinary: boolean;
  preview: string;
  previewTruncated: boolean;
}

interface ConvertResult {
  detectedEncoding: string;
  usedEncoding: string;
  targetEncoding: string;
  targetLabel: string;
  decodeErrors: boolean;
  unmappableCount: number;
  outputBytes: number[];
}

interface TextSource {
  id: string;
  file: File;
  name: string;
  size: number;
  bytes: Uint8Array;
}

type Job =
  | { status: "working" }
  | {
      status: "done";
      inspect: InspectResult;
      convert: ConvertResult;
      blob: Blob;
      settingsKey: string;
    }
  | { status: "error"; message: string; settingsKey: string };

interface Settings {
  sourceEncoding: string;
  targetEncoding: string;
  lineEnding: "keep" | "crlf" | "lf";
}

const TARGET_OPTIONS = [
  { value: "utf-8", label: "UTF-8" },
  { value: "utf-8-bom", label: "UTF-8 (BOM)" },
  { value: "gbk", label: "GBK" },
  { value: "gb18030", label: "GB18030" },
  { value: "big5", label: "Big5" },
  { value: "utf-16le", label: "UTF-16 LE" },
  { value: "utf-16be", label: "UTF-16 BE" },
  { value: "shift_jis", label: "Shift-JIS" },
  { value: "euc-kr", label: "EUC-KR" },
  { value: "windows-1252", label: "Windows-1252" },
];

const SOURCE_OPTIONS = [{ value: "auto", label: "自动识别" }, ...TARGET_OPTIONS];

const DEFAULT_SETTINGS: Settings = {
  sourceEncoding: "auto",
  targetEncoding: "utf-8",
  lineEnding: "keep",
};

const makeId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

const fileKey = (file: File) =>
  `${file.name}:${file.size}:${file.lastModified}`;

const settingsKeyOf = (settings: Settings) =>
  `${settings.sourceEncoding}:${settings.targetEncoding}:${settings.lineEnding}`;

const outputFilename = (original: string, suffix: string) => {
  const stem = sanitizeFilename(stemOf(original), "文本");
  const ext = extensionOf(original);
  return ext ? `${stem}${suffix}.${ext}` : `${stem}${suffix}`;
};

const errorText = (cause: unknown) =>
  typeof cause === "string"
    ? cause
    : cause instanceof Error
      ? cause.message
      : "处理失败";

export default function TextEncodingTool() {
  const goBack = useToolBack();
  const { message } = AntdApp.useApp();
  const desktop = isTauri();

  const [sources, setSources] = useState<TextSource[]>([]);
  const [jobs, setJobs] = useState<Record<string, Job>>({});
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [dragging, setDragging] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);

  const [previewId, setPreviewId] = useState<string | null>(null);
  const [previewEncoding, setPreviewEncoding] = useState<string>("auto");
  const [previewData, setPreviewData] = useState<InspectResult | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const sourcesRef = useRef<TextSource[]>([]);
  const jobsRef = useRef<Record<string, Job>>({});
  const runRef = useRef(0);
  const dragDepth = useRef(0);

  const commitSources = useCallback((next: TextSource[]) => {
    sourcesRef.current = next;
    setSources(next);
  }, []);

  const applyJobs = useCallback((next: Record<string, Job>) => {
    jobsRef.current = next;
    setJobs(next);
  }, []);

  const addFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const incoming = Array.from(fileList);
      if (incoming.length === 0) return;

      const existing = new Set(
        sourcesRef.current.map((item) => fileKey(item.file)),
      );
      const fresh: TextSource[] = [];
      let duplicates = 0;

      for (const file of incoming) {
        if (existing.has(fileKey(file))) {
          duplicates += 1;
          continue;
        }
        try {
          const bytes = await readFileBytes(file);
          fresh.push({
            id: makeId(),
            file,
            name: file.name,
            size: file.size,
            bytes,
          });
        } catch {
          message.error(`无法读取 ${file.name}`);
        }
      }

      if (fresh.length > 0) {
        commitSources([...sourcesRef.current, ...fresh]);
      }
      if (duplicates > 0) {
        message.warning(`已跳过 ${duplicates} 个重复文件`);
      }
    },
    [commitSources, message],
  );

  const removeSource = (id: string) => {
    commitSources(sourcesRef.current.filter((item) => item.id !== id));
    const next = { ...jobsRef.current };
    delete next[id];
    applyJobs(next);
    setPreviewId((current) => (current === id ? null : current));
  };

  const clearAll = () => {
    commitSources([]);
    applyJobs({});
    setPreviewId(null);
  };

  useEffect(() => {
    if (sources.length === 0) {
      applyJobs({});
      return;
    }
    if (!desktop) {
      const next: Record<string, Job> = {};
      const key = settingsKeyOf(settings);
      for (const item of sources) {
        next[item.id] = {
          status: "error",
          message: "需要在桌面应用中使用",
          settingsKey: key,
        };
      }
      applyJobs(next);
      return;
    }

    const key = settingsKeyOf(settings);
    const targets = sources.filter((item) => {
      const job = jobsRef.current[item.id];
      if (!job || job.status === "working") return true;
      return job.settingsKey !== key;
    });
    if (targets.length === 0) return;

    const run = ++runRef.current;
    const isCurrent = () => runRef.current === run;

    const timer = window.setTimeout(() => {
      if (!isCurrent()) return;
      const next = { ...jobsRef.current };
      for (const item of targets) next[item.id] = { status: "working" };
      applyJobs(next);

      void (async () => {
        for (const item of targets) {
          if (!isCurrent()) return;
          try {
            const payloadBytes = Array.from(item.bytes);
            const [inspect, convert] = await Promise.all([
              invoke<InspectResult>("text_encoding_inspect", {
                bytes: payloadBytes,
                sourceEncoding: settings.sourceEncoding,
              }),
              invoke<ConvertResult>("text_encoding_convert", {
                bytes: payloadBytes,
                sourceEncoding: settings.sourceEncoding,
                targetEncoding: settings.targetEncoding,
                lineEnding: settings.lineEnding,
              }),
            ]);
            if (!isCurrent()) return;
            const blob = new Blob([new Uint8Array(convert.outputBytes)]);
            applyJobs({
              ...jobsRef.current,
              [item.id]: {
                status: "done",
                inspect,
                convert,
                blob,
                settingsKey: key,
              },
            });
          } catch (cause) {
            if (!isCurrent()) return;
            applyJobs({
              ...jobsRef.current,
              [item.id]: {
                status: "error",
                message: errorText(cause),
                settingsKey: key,
              },
            });
          }
        }
      })();
    }, 100);

    return () => {
      window.clearTimeout(timer);
      runRef.current += 1;
    };
  }, [sources, settings, desktop, applyJobs]);

  const previewSource = previewId
    ? (sources.find((item) => item.id === previewId) ?? null)
    : null;

  useEffect(() => {
    if (!previewSource || !desktop) {
      setPreviewData(null);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    invoke<InspectResult>("text_encoding_inspect", {
      bytes: Array.from(previewSource.bytes),
      sourceEncoding: previewEncoding,
    })
      .then((result) => {
        if (!cancelled) setPreviewData(result);
      })
      .catch((cause) => {
        if (!cancelled) message.error(errorText(cause));
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [previewSource, previewEncoding, desktop, message]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || previewId) return;
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(
          "input, textarea, [contenteditable='true'], .ant-select, .ant-popover, .ant-modal",
        ) ||
        document.querySelector(
          ".ant-popover:not(.ant-popover-hidden), .ant-select-dropdown:not(.ant-select-dropdown-hidden), .ant-modal-wrap",
        )
      ) {
        return;
      }
      goBack();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [goBack, previewId]);

  const doneCount = sources.filter(
    (item) => jobs[item.id]?.status === "done",
  ).length;
  const errorCount = sources.filter(
    (item) => jobs[item.id]?.status === "error",
  ).length;
  const warnCount = sources.filter((item) => {
    const job = jobs[item.id];
    if (job?.status !== "done") return false;
    return (
      job.inspect.decodeErrors ||
      job.inspect.likelyBinary ||
      job.convert.unmappableCount > 0
    );
  }).length;
  const workingCount = sources.length - doneCount - errorCount;
  const key = settingsKeyOf(settings);
  const stale = sources.some((item) => {
    const job = jobs[item.id];
    return !!job && job.status !== "working" && job.settingsKey !== key;
  });

  const exportOne = async (item: TextSource) => {
    const job = jobs[item.id];
    if (job?.status !== "done" || stale) return;
    setSavingId(item.id);
    try {
      const bytes = new Uint8Array(job.convert.outputBytes);
      const result = await saveRawBytes(
        bytes,
        outputFilename(item.name, "_转码"),
      );
      if (result.status === "saved") message.success(`已导出：${result.path}`);
    } catch (cause) {
      message.error(errorText(cause));
    } finally {
      setSavingId(null);
    }
  };

  const exportAll = async () => {
    if (stale || workingCount > 0) return;
    const used = new Set<string>();
    const files = sources.flatMap((item) => {
      const job = jobs[item.id];
      if (job?.status !== "done") return [];
      return [
        {
          filename: dedupeFilename(outputFilename(item.name, "_转码"), used),
          blob: job.blob,
        },
      ];
    });
    if (files.length === 0) return;

    setExporting(true);
    try {
      const result = await exportBatch(files);
      if (result.status === "saved") {
        message.success(
          result.path
            ? `已导出 ${result.count} 个文件`
            : `已开始下载 ${result.count} 个文件`,
        );
      }
    } catch (cause) {
      message.error(errorText(cause));
    } finally {
      setExporting(false);
    }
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
    if (event.dataTransfer.files.length > 0) {
      void addFiles(event.dataTransfer.files);
    }
  };

  const targetLabel =
    TARGET_OPTIONS.find((item) => item.value === settings.targetEncoding)
      ?.label ?? settings.targetEncoding;

  return (
    <div
      className="tool-page studio-page"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <h1 className="visually-hidden">文本编码转换</h1>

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
        multiple
        tabIndex={-1}
        className="visually-hidden"
        onChange={(event) => {
          if (event.target.files) void addFiles(event.target.files);
          event.target.value = "";
        }}
      />

      {sources.length === 0 ? (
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
              <Languages size={26} strokeWidth={1.6} />
            </span>
            <h2>拖入文本文件开始转码</h2>
            <p>支持 TXT、CSV、SRT、JSON、XML、日志与常见源码文件。</p>
            <Button
              type="primary"
              size="large"
              icon={<FolderPlus size={16} strokeWidth={1.8} />}
              onClick={(event) => {
                event.stopPropagation();
                inputRef.current?.click();
              }}
            >
              选择文件
            </Button>
          </div>
        </div>
      ) : (
        <div className="studio-workspace">
          <section className="studio-card" aria-label="待转换文件">
            <header className="studio-card-head">
              <div className="studio-card-title">
                <strong>{sources.length} 个文件</strong>
                <span>
                  {formatBytes(
                    sources.reduce((sum, item) => sum + item.size, 0),
                  )}
                </span>
              </div>
              <div className="studio-card-actions">
                <Button
                  size="small"
                  icon={<Plus size={14} strokeWidth={1.8} />}
                  onClick={() => inputRef.current?.click()}
                >
                  添加文件
                </Button>
                <Popconfirm
                  title="清空全部文件？"
                  okText="清空"
                  cancelText="取消"
                  placement="bottomRight"
                  onConfirm={clearAll}
                >
                  <Button size="small" type="text">
                    清空
                  </Button>
                </Popconfirm>
              </div>
            </header>

            <div className="studio-rows">
              {sources.map((item) => {
                const job = jobs[item.id];
                const done = job?.status === "done" ? job : null;
                const warnParts: string[] = [];
                if (done) {
                  if (done.inspect.likelyBinary) warnParts.push("疑似二进制文件");
                  if (done.inspect.decodeErrors) warnParts.push("存在解码异常字符");
                  if (done.convert.unmappableCount > 0) {
                    warnParts.push(
                      `${done.convert.unmappableCount} 个字符无法表示，已替换为 ?`,
                    );
                  }
                }
                return (
                  <div className="studio-row" key={item.id}>
                    <button
                      type="button"
                      className="studio-row-open"
                      aria-label={`预览 ${item.name}`}
                      onClick={() => {
                        setPreviewEncoding(settings.sourceEncoding);
                        setPreviewId(item.id);
                      }}
                    >
                      <span className="studio-thumb" aria-hidden="true">
                        <FileText size={20} strokeWidth={1.6} />
                      </span>
                      <span className="studio-row-text">
                        <span className="studio-name" title={item.name}>
                          {item.name}
                        </span>
                        <span
                          className={`studio-meta${job?.status === "error" ? " is-error" : ""}`}
                        >
                          {job?.status === "error" ? (
                            <>
                              <span>{formatBytes(item.size)}</span>
                              <span className="studio-sep">·</span>
                              <span>{job.message}</span>
                            </>
                          ) : !done ? (
                            <>
                              <span>{formatBytes(item.size)}</span>
                              <span className="studio-sep">·</span>
                              <span className="studio-busy">
                                <Spin size="small" />
                                分析中…
                              </span>
                            </>
                          ) : (
                            <>
                              <span>{formatBytes(item.size)}</span>
                              <span className="studio-sep">·</span>
                              <span>
                                {done.inspect.usedLabel}
                                <span className="studio-arrow">→</span>
                                {done.convert.targetLabel}
                              </span>
                              <span className="studio-sep">·</span>
                              <span>{done.inspect.lineEnding}</span>
                              <span className="studio-sep">·</span>
                              <span>{done.inspect.lineCount} 行</span>
                            </>
                          )}
                        </span>
                        {warnParts.length > 0 && (
                          <span className="studio-meta tenc-meta-warn">
                            {warnParts.join(" · ")}
                          </span>
                        )}
                      </span>
                    </button>

                    <div className="studio-row-actions">
                      <Tooltip title="导出这一个">
                        <Button
                          type="text"
                          size="small"
                          className="studio-icon-btn"
                          aria-label={`导出 ${item.name}`}
                          icon={<Download size={15} strokeWidth={1.8} />}
                          loading={savingId === item.id}
                          disabled={!done || stale}
                          onClick={() => void exportOne(item)}
                        />
                      </Tooltip>
                      <Tooltip title="移除">
                        <Button
                          type="text"
                          size="small"
                          className="studio-icon-btn"
                          aria-label={`移除 ${item.name}`}
                          icon={<X size={15} strokeWidth={1.8} />}
                          onClick={() => removeSource(item.id)}
                        />
                      </Tooltip>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <aside className="studio-panel" aria-label="转换设置">
            <div className="studio-panel-head">
              <h2 className="studio-panel-title">转换设置</h2>
              <span className="studio-panel-meta">{targetLabel}</span>
            </div>

            <section className="studio-section">
              <h3 className="studio-section-title">
                源编码
                <HelpTip text="默认自动识别；如点击预览发现乱码，可在此指定原文件编码。" />
              </h3>
              <Select
                value={settings.sourceEncoding}
                options={SOURCE_OPTIONS}
                onChange={(value) =>
                  setSettings((prev) => ({ ...prev, sourceEncoding: value }))
                }
              />
            </section>

            <section className="studio-section">
              <h3 className="studio-section-title">目标编码</h3>
              <Select
                value={settings.targetEncoding}
                options={TARGET_OPTIONS}
                onChange={(value) =>
                  setSettings((prev) => ({ ...prev, targetEncoding: value }))
                }
              />
            </section>

            <section className="studio-section">
              <h3 className="studio-section-title">换行符</h3>
              <Segmented
                block
                className="studio-segmented"
                value={settings.lineEnding}
                options={[
                  { label: "保持原样", value: "keep" },
                  { label: "CRLF", value: "crlf" },
                  { label: "LF", value: "lf" },
                ]}
                onChange={(value) =>
                  setSettings((prev) => ({
                    ...prev,
                    lineEnding: value as Settings["lineEnding"],
                  }))
                }
              />
            </section>

            <section className="studio-result">
              <div className="studio-result-head">
                <span className="studio-result-title">转换结果</span>
                <span
                  className={`studio-status${errorCount > 0 ? " is-warn" : ""}`}
                  aria-live="polite"
                >
                  {stale || workingCount > 0
                    ? `处理中 ${doneCount}/${sources.length}`
                    : errorCount > 0
                      ? `${errorCount} 个失败`
                      : "全部完成"}
                </span>
              </div>

              <div className="studio-stats">
                <div className="studio-stat">
                  <span>文件</span>
                  <strong>{sources.length}</strong>
                </div>
                <div className="studio-stat">
                  <span>完成</span>
                  <strong>{doneCount}</strong>
                </div>
                <div className="studio-stat">
                  <span>告警</span>
                  <strong>{warnCount}</strong>
                </div>
              </div>

              <Button
                type="primary"
                size="large"
                block
                className="studio-export"
                icon={<Download size={16} strokeWidth={1.8} />}
                loading={exporting}
                disabled={stale || workingCount > 0 || doneCount === 0}
                onClick={() => void exportAll()}
              >
                导出全部
              </Button>
            </section>
          </aside>
        </div>
      )}

      <div
        className={`studio-drop-overlay${dragging ? " is-active" : ""}`}
        aria-hidden="true"
      >
        <FolderPlus size={22} strokeWidth={1.7} />
        松开以添加文件
      </div>

      <Modal
        open={previewSource !== null}
        onCancel={() => setPreviewId(null)}
        width={780}
        centered
        destroyOnHidden
        title={
          previewSource ? (
            <div className="studio-modal-title">
              <span className="studio-modal-name" title={previewSource.name}>
                {previewSource.name}
              </span>
              <span className="studio-modal-sub">
                {previewData
                  ? `识别：${previewData.detectedLabel} · 字符 ${previewData.charCount} · ${previewData.lineEnding}`
                  : formatBytes(previewSource.size)}
              </span>
            </div>
          ) : null
        }
        footer={[
          <Button key="close" onClick={() => setPreviewId(null)}>
            关闭
          </Button>,
        ]}
      >
        <div className="tenc-preview-bar">
          <div className="tenc-preview-stats">
            {previewData?.decodeErrors && (
              <span className="tenc-meta-warn">存在解码替换字符</span>
            )}
            {previewData?.previewTruncated && (
              <span>仅预览前 12,000 个字符</span>
            )}
          </div>
          <label className="tenc-preview-override">
            <span>试读编码</span>
            <Select
              size="small"
              value={previewEncoding}
              options={SOURCE_OPTIONS}
              onChange={setPreviewEncoding}
            />
          </label>
        </div>

        {previewLoading ? (
          <div style={{ padding: "48px 0", textAlign: "center" }}>
            <Spin />
          </div>
        ) : (
          <pre className="tenc-preview-text">
            {previewData?.preview || "（空文件）"}
          </pre>
        )}
      </Modal>
    </div>
  );
}
