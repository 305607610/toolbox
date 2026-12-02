import { useCallback, useEffect, useRef, useState } from "react";
import {
  App as AntdApp,
  Button,
  Popconfirm,
  Progress,
  Select,
  Tooltip,
} from "antd";
import {
  ArrowLeft,
  FolderOpen,
  Music2,
  Plus,
  Square,
  X,
} from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import HelpTip from "../components/HelpTip";
import { useToolBack } from "../hooks/useToolBack";
import { formatBytes } from "../compress/compress";
import { isTauri } from "../seal/save";
import "../styles/studio.css";
import "../styles/audio.css";

type Status = "idle" | "working" | "done" | "error" | "cancelled";

interface AudioInfo {
  path: string;
  name: string;
  size: number;
  kind: string;
  encrypted: boolean;
  outputExt: string | null;
  duration: number | null;
  bitrate: number | null;
  title: string | null;
  artist: string | null;
  album: string | null;
  note: string | null;
  error: string | null;
}

interface AudioItem extends AudioInfo {
  status: Status;
  stage: string;
  percent: number;
  outputName: string | null;
  outputPath: string | null;
  resultError: string | null;
}

interface AudioProgress {
  index: number;
  stage: string;
  percent: number;
}

interface AudioResult {
  index: number;
  path: string;
  ok: boolean;
  outputPath: string | null;
  outputName: string | null;
  ext: string | null;
  kind: string | null;
  error: string | null;
}

const FORMATS = [
  { value: "original", label: "保留原格式" },
  { value: "mp3", label: "MP3" },
  { value: "flac", label: "FLAC" },
  { value: "wav", label: "WAV" },
  { value: "m4a", label: "M4A" },
  { value: "ogg", label: "OGG" },
  { value: "opus", label: "OPUS" },
];

const BITRATES = [128, 192, 256, 320];
const OPUS_BITRATES = [96, 128, 160, 192];

const AUDIO_EXTENSIONS = [
  "ncm",
  "qmc0",
  "qmc1",
  "qmc2",
  "qmc3",
  "qmc4",
  "qmc6",
  "qmc8",
  "qmcflac",
  "qmcogg",
  "tkm",
  "mflac",
  "mflac0",
  "mgg",
  "mgg1",
  "mggl",
  "kgm",
  "kgma",
  "vpr",
  "kwm",
  "mp3",
  "flac",
  "wav",
  "m4a",
  "aac",
  "ogg",
  "opus",
  "wma",
  "ape",
  "aiff",
  "aif",
  "wv",
  "dsf",
  "dff",
  "tta",
];

const errorText = (error: unknown) =>
  typeof error === "string"
    ? error
    : error instanceof Error
      ? error.message
      : "操作失败";

const dirname = (path: string) => {
  const index = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
  return index > 0 ? path.slice(0, index) : "";
};

const formatDuration = (seconds: number | null) => {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return null;
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
};

const formatBitrate = (bitrate: number | null) => {
  if (!bitrate) return null;
  if (bitrate >= 1_000_000) return `${(bitrate / 1_000_000).toFixed(1)} Mbps`;
  return `${Math.round(bitrate / 1000)} kbps`;
};

const toItem = (info: AudioInfo): AudioItem => ({
  ...info,
  status: info.error ? "error" : "idle",
  stage: info.error ? "无法识别" : "等待",
  percent: 0,
  outputName: null,
  outputPath: null,
  resultError: null,
});

export default function AudioTool() {
  const goBack = useToolBack();
  const { message } = AntdApp.useApp();
  const desktop = isTauri();

  const [items, setItems] = useState<AudioItem[]>([]);
  const [format, setFormat] = useState("original");
  const [bitrate, setBitrate] = useState(320);
  const [outputDir, setOutputDir] = useState("");
  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const itemsRef = useRef<AudioItem[]>([]);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    let unlisten: UnlistenFn | undefined;
    void listen<AudioProgress>("audio-progress", (event) => {
      const progress = event.payload;
      setItems((previous) =>
        previous.map((item, index) =>
          index === progress.index
            ? {
                ...item,
                status: "working",
                stage: progress.stage,
                percent: progress.percent,
              }
            : item,
        ),
      );
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      unlisten?.();
    };
  }, []);

  const needsBitrate = format === "mp3" || format === "m4a" || format === "opus";

  useEffect(() => {
    if (format === "opus") {
      setBitrate((current) => (OPUS_BITRATES.includes(current) ? current : 160));
    } else if (format === "mp3" || format === "m4a") {
      setBitrate((current) => (BITRATES.includes(current) ? current : 320));
    }
  }, [format]);

  const pickFiles = useCallback(async () => {
    if (!desktop) {
      message.warning("音频转换需要在桌面应用中使用");
      return;
    }
    try {
      const selected = await open({
        multiple: true,
        title: "选择音频文件",
        filters: [{ name: "音频与加密音乐", extensions: AUDIO_EXTENSIONS }],
      });
      if (!selected) return;
      const paths = Array.isArray(selected) ? selected : [selected];
      const existing = new Set(
        itemsRef.current.map((item) => item.path.toLowerCase()),
      );
      const fresh = paths.filter((path) => !existing.has(path.toLowerCase()));
      if (fresh.length === 0) return;

      setLoadingFiles(true);
      const infos = await invoke<AudioInfo[]>("audio_inspect", { paths: fresh });
      setItems((previous) => [...previous, ...infos.map(toItem)]);
      if (!outputDir) {
        const firstDir = dirname(fresh[0]);
        if (firstDir) setOutputDir(firstDir);
      }
    } catch (error) {
      message.error(errorText(error));
    } finally {
      setLoadingFiles(false);
    }
  }, [desktop, message, outputDir]);

  const pickOutputDir = async () => {
    if (!desktop) return;
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: "选择输出文件夹",
      });
      if (typeof selected === "string") setOutputDir(selected);
    } catch (error) {
      message.error(errorText(error));
    }
  };

  const removeItem = (path: string) => {
    if (running) return;
    setItems((previous) => previous.filter((item) => item.path !== path));
  };

  const clearAll = () => {
    if (running) return;
    setItems([]);
  };

  const start = async () => {
    const paths = itemsRef.current.map((item) => item.path);
    if (paths.length === 0) {
      message.warning("请先选择音频文件");
      return;
    }
    if (!outputDir) {
      message.warning("请选择输出文件夹");
      return;
    }

    setRunning(true);
    setCancelling(false);
    setItems((previous) =>
      previous.map((item) => ({
        ...item,
        status: "idle",
        stage: "等待",
        percent: 0,
        outputName: null,
        outputPath: null,
        resultError: null,
      })),
    );

    try {
      const results = await invoke<AudioResult[]>("audio_convert", {
        paths,
        outputDir,
        format,
        bitrate: needsBitrate ? bitrate : null,
      });

      setItems((previous) =>
        previous.map((item, index) => {
          const result = results.find((entry) => entry.index === index);
          if (!result) return item;
          if (result.ok) {
            return {
              ...item,
              status: "done",
              stage: "完成",
              percent: 1,
              outputName: result.outputName,
              outputPath: result.outputPath,
              resultError: null,
            };
          }
          const cancelled = result.error === "已取消";
          return {
            ...item,
            status: cancelled ? "cancelled" : "error",
            stage: cancelled ? "已取消" : "失败",
            percent: 0,
            resultError: result.error ?? "转换失败",
          };
        }),
      );

      const failed = results.filter((result) => !result.ok).length;
      if (failed > 0) {
        message.warning(`完成 ${results.length - failed} 个，失败 ${failed} 个`);
      } else {
        message.success(`已转换 ${results.length} 个文件`);
      }
    } catch (error) {
      message.error(errorText(error));
    } finally {
      setRunning(false);
      setCancelling(false);
    }
  };

  const cancel = async () => {
    setCancelling(true);
    try {
      await invoke("audio_cancel");
    } catch (error) {
      message.error(errorText(error));
    }
  };

  const doneCount = items.filter((item) => item.status === "done").length;
  const failedCount = items.filter(
    (item) => item.status === "error" || item.status === "cancelled",
  ).length;
  const workingCount = items.filter((item) => item.status === "working").length;
  const formatLabel =
    FORMATS.find((entry) => entry.value === format)?.label ?? format;

  const statusText = running
    ? workingCount > 0
      ? `转换中 ${doneCount + failedCount}/${items.length}`
      : `准备中 ${doneCount + failedCount}/${items.length}`
    : doneCount + failedCount > 0
      ? `完成 ${doneCount} · 失败 ${failedCount}`
      : "等待开始";

  return (
    <div className="tool-page studio-page">
      <h1 className="visually-hidden">音频转换</h1>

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

      {items.length === 0 ? (
        <div className="studio-empty-wrap">
          <div
            className="studio-drop"
            onClick={() => void pickFiles()}
            role="button"
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                void pickFiles();
              }
            }}
          >
            <span className="studio-drop-icon" aria-hidden="true">
              <Music2 size={26} strokeWidth={1.6} />
            </span>
            <h2>选择音频文件开始转换</h2>
            <p>
              支持网易云 NCM、QQ 音乐 QMC / MFLAC / MGG、酷狗 KGM / VPR、酷我
              KWM，也支持 MP3、FLAC、WAV、M4A、OGG 等常见格式。
            </p>
            <Button
              type="primary"
              size="large"
              icon={<Plus size={16} strokeWidth={1.8} />}
              loading={loadingFiles}
              onClick={(event) => {
                event.stopPropagation();
                void pickFiles();
              }}
            >
              选择文件
            </Button>
          </div>
        </div>
      ) : (
        <div className="studio-workspace">
          <section className="studio-card" aria-label="待转换音频">
            <header className="studio-card-head">
              <div className="studio-card-title">
                <strong>{items.length} 个文件</strong>
                <span>
                  {formatBytes(items.reduce((sum, item) => sum + item.size, 0))}
                </span>
              </div>
              <div className="studio-card-actions">
                <Button
                  size="small"
                  icon={<Plus size={14} strokeWidth={1.8} />}
                  loading={loadingFiles}
                  disabled={running}
                  onClick={() => void pickFiles()}
                >
                  添加文件
                </Button>
                <Popconfirm
                  title="清空全部文件？"
                  okText="清空"
                  cancelText="取消"
                  placement="bottomRight"
                  onConfirm={clearAll}
                  disabled={running}
                >
                  <Button size="small" type="text" disabled={running}>
                    清空
                  </Button>
                </Popconfirm>
              </div>
            </header>

            <div className="studio-rows">
              {items.map((item, index) => {
                const error = item.resultError ?? item.error;
                const duration = formatDuration(item.duration);
                const bitrateLabel = formatBitrate(item.bitrate);
                const subtitle = [item.artist, item.title]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <div className="studio-row" key={`${item.path}-${index}`}>
                    <div
                      className="studio-row-open"
                      style={{ cursor: "default" }}
                    >
                      <span
                        className="studio-thumb audio-thumb"
                        aria-hidden="true"
                      >
                        <Music2 size={20} strokeWidth={1.6} />
                      </span>
                      <span className="studio-row-text">
                        <span className="studio-name" title={item.name}>
                          {item.name}
                        </span>
                        <span
                          className={`studio-meta${error ? " is-error" : ""}`}
                        >
                          <span>{formatBytes(item.size)}</span>
                          <span className="studio-sep">·</span>
                          <span>{item.kind}</span>
                          {item.encrypted && (
                            <>
                              <span className="studio-sep">·</span>
                              <span>加密</span>
                            </>
                          )}
                          {item.outputExt && (
                            <>
                              <span className="studio-sep">·</span>
                              <span>解出 {item.outputExt.toUpperCase()}</span>
                            </>
                          )}
                          {duration && (
                            <>
                              <span className="studio-sep">·</span>
                              <span>{duration}</span>
                            </>
                          )}
                          {bitrateLabel && (
                            <>
                              <span className="studio-sep">·</span>
                              <span>{bitrateLabel}</span>
                            </>
                          )}
                        </span>
                        {subtitle && (
                          <span className="studio-meta">{subtitle}</span>
                        )}
                        {item.note && !error && (
                          <span className="studio-meta">{item.note}</span>
                        )}
                        {item.status === "working" && (
                          <span className="audio-progress">
                            <Progress
                              percent={Math.round(item.percent * 100)}
                              size="small"
                              showInfo={false}
                              status="active"
                            />
                            <span className="studio-meta">
                              {item.stage || "处理中"} ·{" "}
                              {Math.round(item.percent * 100)}%
                            </span>
                          </span>
                        )}
                        {item.status === "done" && item.outputName && (
                          <span className="studio-meta">
                            <span className="studio-arrow">→</span>
                            <span className="audio-output" title={item.outputPath ?? ""}>
                              {item.outputName}
                            </span>
                          </span>
                        )}
                        {error && (
                          <span className="studio-meta is-error">{error}</span>
                        )}
                      </span>
                    </div>
                    <div className="studio-row-actions">
                      <Tooltip title="移除">
                        <Button
                          type="text"
                          size="small"
                          className="studio-icon-btn"
                          aria-label={`移除 ${item.name}`}
                          icon={<X size={15} strokeWidth={1.8} />}
                          disabled={running}
                          onClick={() => removeItem(item.path)}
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
              <span className="studio-panel-meta">{formatLabel}</span>
            </div>

            <section className="studio-section">
              <h3 className="studio-section-title">
                输出格式
                <HelpTip text="保留原格式不会二次压缩：解出什么就是什么；选择其他格式会调用 ffmpeg 转码。" />
              </h3>
              <Select
                className="studio-select"
                value={format}
                options={FORMATS}
                onChange={setFormat}
                disabled={running}
              />
            </section>

            {needsBitrate && (
              <section className="studio-section">
                <h3 className="studio-section-title">码率</h3>
                <Select
                  className="studio-select"
                  value={bitrate}
                  options={(format === "opus" ? OPUS_BITRATES : BITRATES).map(
                    (value) => ({
                      value,
                      label: `${value} kbps`,
                    }),
                  )}
                  onChange={setBitrate}
                  disabled={running}
                />
              </section>
            )}

            <section className="studio-section">
              <h3 className="studio-section-title">
                输出文件夹
                <HelpTip text="解码后的文件和转码后的文件都会保存到这里；同名文件会自动加序号。" />
              </h3>
              <Button
                block
                icon={<FolderOpen size={15} strokeWidth={1.8} />}
                onClick={() => void pickOutputDir()}
                disabled={running}
              >
                {outputDir ? "更换文件夹" : "选择文件夹"}
              </Button>
              <span className="audio-path" title={outputDir}>
                {outputDir || "尚未选择输出文件夹"}
              </span>
            </section>

            <section className="studio-result">
              <div className="studio-result-head">
                <span className="studio-result-title">转换结果</span>
                <span
                  className={`studio-status${failedCount > 0 ? " is-warn" : ""}`}
                  aria-live="polite"
                >
                  {statusText}
                </span>
              </div>

              <div className="studio-stats">
                <div className="studio-stat">
                  <span>文件</span>
                  <strong>{items.length}</strong>
                </div>
                <div className="studio-stat">
                  <span>完成</span>
                  <strong>{doneCount}</strong>
                </div>
                <div className="studio-stat">
                  <span>失败</span>
                  <strong>{failedCount}</strong>
                </div>
              </div>

              {running ? (
                <Button
                  danger
                  size="large"
                  block
                  className="studio-export"
                  icon={<Square size={15} strokeWidth={1.8} />}
                  loading={cancelling}
                  onClick={() => void cancel()}
                >
                  取消转换
                </Button>
              ) : (
                <Button
                  type="primary"
                  size="large"
                  block
                  className="studio-export"
                  icon={<Music2 size={16} strokeWidth={1.8} />}
                  disabled={items.length === 0 || !outputDir}
                  onClick={() => void start()}
                >
                  {doneCount > 0 ? `重新转换 ${items.length} 个` : "开始转换"}
                </Button>
              )}

              </section>
          </aside>
        </div>
      )}
    </div>
  );
}