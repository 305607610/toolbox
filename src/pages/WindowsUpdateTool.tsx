import { useCallback, useEffect, useState } from "react";
import { App as AntdApp, Button, DatePicker, Segmented } from "antd";
import dayjs, { type Dayjs } from "dayjs";
import "dayjs/locale/zh-cn";
import { ArrowLeft, RefreshCw, ShieldOff, Undo2 } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { useToolBack } from "../hooks/useToolBack";
import { isTauri } from "../seal/save";
import "../styles/winupdate.css";

dayjs.locale("zh-cn");

interface WindowsUpdateStatus {
  paused: boolean;
  hasSettings: boolean;
  expiresAt: string | null;
  expiresOn: string | null;
  maxPauseDays: number | null;
}

type Busy = "disable" | "restore" | null;

const defaultEndDate = () => dayjs().add(20, "year").startOf("day");

const PRESETS = [
  { label: "1 个月", value: "1m", months: 1 },
  { label: "半年", value: "6m", months: 6 },
  { label: "1 年", value: "1y", months: 12 },
  { label: "5 年", value: "5y", months: 60 },
  { label: "10 年", value: "10y", months: 120 },
  { label: "20 年", value: "20y", months: 240 },
] as const;

const presetEndDate = (months: number) => dayjs().add(months, "month").startOf("day");

const errorText = (cause: unknown) => {
  if (typeof cause === "string") return cause;
  if (cause instanceof Error) return cause.message;
  try {
    return JSON.stringify(cause);
  } catch {
    return String(cause);
  }
};

export default function WindowsUpdateTool() {
  const goBack = useToolBack();
  const { message, modal } = AntdApp.useApp();

  const [status, setStatus] = useState<WindowsUpdateStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState<Busy>(null);
  const [endDate, setEndDate] = useState<Dayjs>(defaultEndDate);

  const refresh = useCallback(async () => {
    if (!isTauri()) {
      setLoading(false);
      setLoadError("此功能需要在桌面应用中使用。");
      return;
    }
    setLoading(true);
    setLoadError("");
    try {
      const result = await invoke<WindowsUpdateStatus>("windows_update_status");
      setStatus(result);
      if (result.paused && result.expiresOn) {
        const current = dayjs(result.expiresOn);
        if (current.isValid()) setEndDate(current);
      }
    } catch (cause) {
      setLoadError(errorText(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const runAction = useCallback(
    async (kind: "disable" | "restore") => {
      if (busy) return;
      setBusy(kind);
      setActionError("");
      try {
        const result = await invoke<WindowsUpdateStatus>(
          kind === "disable" ? "windows_update_disable" : "windows_update_restore",
          kind === "disable" ? { endDate: endDate.format("YYYY-MM-DD") } : undefined,
        );
        setStatus(result);
        if (kind === "disable") {
          if (result.expiresOn) setEndDate(dayjs(result.expiresOn));
          message.success(
            result.expiresOn
              ? `已禁用 Windows 更新 · 暂停至 ${result.expiresOn}`
              : "已禁用 Windows 更新",
          );
        } else {
          setEndDate(defaultEndDate());
          message.success("已恢复 Windows 更新");
        }
      } catch (cause) {
        const text = errorText(cause);
        setActionError(text);
        message.error(text);
      } finally {
        setBusy(null);
      }
    },
    [busy, endDate, message],
  );

  const confirmDisable = () => {
    if (busy) return;
    modal.confirm({
      title: "禁用 Windows 更新？",
      content: `将暂停至 ${endDate.format("YYYY-MM-DD")}，需要管理员权限。`,
      okText: "继续",
      cancelText: "取消",
      centered: true,
      onOk: () => runAction("disable"),
    });
  };

  const confirmRestore = () => {
    if (busy) return;
    modal.confirm({
      title: "恢复 Windows 更新？",
      content: "将删除暂停设置，需要管理员权限。",
      okText: "继续",
      cancelText: "取消",
      centered: true,
      onOk: () => runAction("restore"),
    });
  };

  const paused = status?.paused ?? false;
  const statusLabel = loading
    ? "读取中"
    : loadError
      ? "读取失败"
      : paused
        ? `已禁用${status?.expiresOn ? ` · 至 ${status.expiresOn}` : ""}`
        : "未禁用";
  const activePreset = PRESETS.find(
    (preset) =>
      presetEndDate(preset.months).format("YYYY-MM-DD") ===
      endDate.format("YYYY-MM-DD"),
  )?.value;

  return (
    <div className="tool-page winupd-page">
      <h1 className="visually-hidden">禁用 Windows 更新</h1>

      <div className="winupd-topbar">
        <Button
          type="text"
          className="back-btn"
          icon={<ArrowLeft size={16} strokeWidth={1.8} />}
          onClick={goBack}
        >
          返回工作台
        </Button>
      </div>

      <div className="winupd-wrap">
        <section className="winupd-card" aria-label="禁用 Windows 更新">
          <header className="winupd-head">
            <span className="winupd-icon" aria-hidden="true">
              <ShieldOff size={24} strokeWidth={1.6} />
            </span>
            <h2>禁用 Windows 更新</h2>
            <span
              className={`winupd-pill${paused ? " is-on" : ""}${
                loadError ? " is-error" : ""
              }`}
            >
              {statusLabel}
            </span>
          </header>

          <div className="winupd-row">
            <label className="winupd-label" htmlFor="winupd-end">
              暂停至
            </label>
            <DatePicker
              id="winupd-end"
              className="winupd-date"
              value={endDate}
              format="YYYY-MM-DD"
              allowClear={false}
              disabled={busy !== null || loading || !!loadError}
              disabledDate={(current) => {
                if (!current) return false;
                const today = dayjs().startOf("day");
                return (
                  current.isBefore(today.add(1, "day")) ||
                  current.isAfter(today.add(9999, "day"))
                );
              }}
              onChange={(value) => {
                if (value) {
                  setEndDate(value);
                  setActionError("");
                }
              }}
            />
          </div>

          <div className="winupd-row winupd-preset-row">
            <span className="winupd-label">快捷</span>
            <Segmented
              className="winupd-presets"
              size="small"
              block
              value={activePreset}
              options={PRESETS.map(({ label, value }) => ({ label, value }))}
              disabled={busy !== null || loading || !!loadError}
              onChange={(value) => {
                const preset = PRESETS.find((item) => item.value === value);
                if (preset) {
                  setEndDate(presetEndDate(preset.months));
                  setActionError("");
                }
              }}
            />
          </div>

          {loadError && (
            <div className="winupd-error" role="alert">
              <span>{loadError}</span>
              <Button
                size="small"
                icon={<RefreshCw size={13} strokeWidth={1.8} />}
                loading={loading}
                onClick={() => void refresh()}
              >
                重试
              </Button>
            </div>
          )}

          {(actionError || busy) && !loadError && (
            <p
              className={actionError ? "winupd-action-error" : "winupd-busy"}
              role={actionError ? "alert" : "status"}
            >
              {actionError || "正在等待管理员授权…"}
            </p>
          )}

          <div className="winupd-actions">
            <Button
              type="primary"
              size="large"
              icon={<ShieldOff size={16} strokeWidth={1.8} />}
              loading={busy === "disable"}
              disabled={busy !== null || loading || !!loadError}
              onClick={confirmDisable}
            >
              禁用 Windows 更新
            </Button>
            {status?.hasSettings && (
              <Button
                size="large"
                icon={<Undo2 size={16} strokeWidth={1.8} />}
                loading={busy === "restore"}
                disabled={busy !== null || loading || !!loadError}
                onClick={confirmRestore}
              >
                恢复 Windows 更新
              </Button>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
