import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Button, Modal, Progress, Spin } from "antd";
import { CheckCircle2, CircleAlert, Download, RefreshCw } from "lucide-react";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type DownloadEvent, type Update } from "@tauri-apps/plugin-updater";
import { isTauri } from "../seal/save";
import "../styles/update.css";

type Phase =
  | "idle"
  | "checking"
  | "latest"
  | "available"
  | "downloading"
  | "installing"
  | "error";

interface ReleaseInfo {
  version: string;
  notes: string;
}

interface UpdateControlProps {
  currentVersion: string;
}

const formatBytes = (bytes: number) => {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
};

const describeError = (cause: unknown) => {
  const detail = cause instanceof Error ? cause.message : String(cause);
  if (/signature/i.test(detail)) return "安装包签名校验失败，更新已取消。";
  return "更新失败，请检查网络连接后重试。";
};

export default function UpdateControl({ currentVersion }: UpdateControlProps) {
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [release, setRelease] = useState<ReleaseInfo | null>(null);
  const [errorText, setErrorText] = useState("");
  const [pendingVersion, setPendingVersion] = useState<string | null>(null);
  const [percent, setPercent] = useState<number | undefined>(undefined);
  const [downloaded, setDownloaded] = useState(0);
  const [total, setTotal] = useState<number | null>(null);

  const updateRef = useRef<Update | null>(null);
  const openRef = useRef(false);
  const requestRef = useRef(0);
  const downloadedRef = useRef(0);
  const totalRef = useRef<number | undefined>(undefined);

  const releaseUpdate = useCallback(async () => {
    const current = updateRef.current;
    updateRef.current = null;
    if (current) await current.close().catch(() => undefined);
  }, []);

  // Check quietly on launch. A failed background check never interrupts the user;
  // the sidebar only changes to "有更新" when an update is actually found.
  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const update = await check({ timeout: 30000 });
          if (!update) return;
          if (cancelled) {
            await update.close();
            return;
          }
          setPendingVersion(update.version);
          await update.close();
        } catch (cause) {
          console.debug("automatic update check skipped", cause);
        }
      })();
    }, 3000);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  const runCheck = useCallback(async () => {
    const request = requestRef.current + 1;
    requestRef.current = request;
    await releaseUpdate();
    setPhase("checking");
    setErrorText("");
    setRelease(null);
    setPercent(undefined);
    setDownloaded(0);
    setTotal(null);

    let update: Update | null = null;
    try {
      update = await check({ timeout: 30000 });
    } catch (cause) {
      if (request !== requestRef.current) return;
      console.error("check for updates failed", cause);
      setErrorText("检查更新失败，请检查网络连接后重试。");
      setPhase("error");
      return;
    }

    if (request !== requestRef.current || !openRef.current) {
      await update?.close().catch(() => undefined);
      return;
    }

    if (!update) {
      setPendingVersion(null);
      setPhase("latest");
      return;
    }

    updateRef.current = update;
    setPendingVersion(update.version);
    setRelease({
      version: update.version,
      notes: update.body?.trim() ?? "",
    });
    setPhase("available");
  }, [releaseUpdate]);

  const openDialog = () => {
    if (!isTauri()) return;
    openRef.current = true;
    setOpen(true);
    void runCheck();
  };

  const closeDialog = () => {
    if (phase === "downloading" || phase === "installing") return;
    openRef.current = false;
    requestRef.current += 1;
    setOpen(false);
    setPhase("idle");
    setErrorText("");
    void releaseUpdate();
  };

  const startInstall = async () => {
    const pending = updateRef.current;
    if (!pending) return;
    downloadedRef.current = 0;
    totalRef.current = undefined;
    setDownloaded(0);
    setTotal(null);
    setPercent(undefined);
    setErrorText("");
    setPhase("downloading");

    const onEvent = (event: DownloadEvent) => {
      if (event.event === "Started") {
        totalRef.current = event.data.contentLength;
        setTotal(event.data.contentLength ?? null);
      } else if (event.event === "Progress") {
        downloadedRef.current += event.data.chunkLength;
        setDownloaded(downloadedRef.current);
        if (totalRef.current) {
          setPercent(
            Math.min(100, Math.round((downloadedRef.current / totalRef.current) * 100)),
          );
        }
      } else if (event.event === "Finished") {
        setPercent(100);
        setPhase("installing");
      }
    };

    try {
      await pending.downloadAndInstall(onEvent);
      // Windows 下 updater 会先退出应用并交给 NSIS 重启；其他平台在这里重启。
      await relaunch();
    } catch (cause) {
      console.error("update failed", cause);
      setErrorText(describeError(cause));
      setPhase("error");
    }
  };

  let footer: ReactNode = null;
  if (phase === "latest") {
    footer = (
      <Button key="close" onClick={closeDialog}>
        关闭
      </Button>
    );
  } else if (phase === "available") {
    footer = [
      <Button key="later" onClick={closeDialog}>
        稍后
      </Button>,
      <Button
        key="install"
        type="primary"
        icon={<Download size={15} strokeWidth={1.8} />}
        onClick={() => void startInstall()}
      >
        下载并安装
      </Button>,
    ];
  } else if (phase === "error") {
    footer = [
      <Button key="close" onClick={closeDialog}>
        关闭
      </Button>,
      <Button
        key="retry"
        type="primary"
        icon={<RefreshCw size={14} strokeWidth={1.8} />}
        onClick={() => void runCheck()}
      >
        重试
      </Button>,
    ];
  }

  const inProgress = phase === "downloading" || phase === "installing";
  const hasUpdate = pendingVersion !== null;

  if (!isTauri()) return null;

  return (
    <>
      <button
        type="button"
        className={`update-link${hasUpdate ? " has-update" : ""}`}
        title={hasUpdate ? `发现新版本 v${pendingVersion}` : undefined}
        aria-label={hasUpdate ? `检查更新，发现新版本 ${pendingVersion}` : "检查更新"}
        onClick={openDialog}
      >
        {hasUpdate ? "有更新" : "检查更新"}
      </button>

      <Modal
        open={open}
        title={
          <div className="update-dialog-title">
            <span>软件更新</span>
            {currentVersion && (
              <span className="update-current-version">当前版本 v{currentVersion}</span>
            )}
          </div>
        }
        centered
        width={460}
        destroyOnHidden
        closable={!inProgress}
        maskClosable={!inProgress}
        keyboard={!inProgress}
        footer={footer}
        onCancel={closeDialog}
      >
        <div className="update-panel" role="status" aria-live="polite">
          {phase === "checking" && (
            <div className="update-line">
              <Spin size="small" />
              <span>正在检查更新</span>
            </div>
          )}

          {phase === "latest" && (
            <div className="update-line update-line--success">
              <CheckCircle2 size={17} strokeWidth={1.8} aria-hidden="true" />
              <span>已是最新版本</span>
            </div>
          )}

          {phase === "available" && release && (
            <>
              <div className="update-release-version">发现新版本 v{release.version}</div>
              {release.notes && <div className="update-notes">{release.notes}</div>}
            </>
          )}

          {phase === "downloading" && release && (
            <>
              <div className="update-line">
                <span>正在下载 v{release.version}</span>
                {percent !== undefined && (
                  <span className="update-percent">{percent}%</span>
                )}
              </div>
              {percent !== undefined && (
                <Progress percent={percent} showInfo={false} status="active" />
              )}
              <div className="update-meta">
                {formatBytes(downloaded)}
                {total ? ` / ${formatBytes(total)}` : ""}
              </div>
            </>
          )}

          {phase === "installing" && (
            <div className="update-line">
              <Spin size="small" />
              <span>正在安装，应用将重启</span>
            </div>
          )}

          {phase === "error" && (
            <div className="update-line update-line--error">
              <CircleAlert size={17} strokeWidth={1.8} aria-hidden="true" />
              <span>{errorText}</span>
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}
