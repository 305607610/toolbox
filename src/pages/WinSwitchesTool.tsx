import { useCallback, useEffect, useState } from "react";
import { App as AntdApp, Button, Popconfirm, Spin, Switch } from "antd";
import { invoke } from "@tauri-apps/api/core";
import { ArrowLeft, RefreshCw, RotateCw, ToggleLeft } from "lucide-react";
import HelpTip from "../components/HelpTip";
import { useToolBack } from "../hooks/useToolBack";
import { isTauri } from "../seal/save";
import "../styles/winswitches.css";

interface WinSwitchItem {
  id: string;
  group: "explorer" | "system";
  label: string;
  enabled: boolean;
  needsAdmin: boolean;
  needsExplorerRestart: boolean;
  tip: string | null;
}

const GROUPS: { id: "explorer" | "system"; title: string }[] = [
  { id: "explorer", title: "资源管理器与桌面" },
  { id: "system", title: "系统与隐私" },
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

export default function WinSwitchesTool() {
  const goBack = useToolBack();
  const { message } = AntdApp.useApp();
  const desktop = isTauri();

  const [items, setItems] = useState<WinSwitchItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busyAdmin, setBusyAdmin] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [restartNeeded, setRestartNeeded] = useState(false);

  const load = useCallback(async () => {
    if (!desktop) {
      setLoading(false);
      setError("此功能需要在桌面应用中使用。");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const result = await invoke<WinSwitchItem[]>("winswitches_list");
      setItems(result);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setLoading(false);
    }
  }, [desktop]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = async (item: WinSwitchItem, enabled: boolean) => {
    if (busyId !== null || restarting) return;
    setBusyId(item.id);
    setBusyAdmin(item.needsAdmin);
    try {
      const next = await invoke<WinSwitchItem[]>("winswitches_set", {
        id: item.id,
        enabled,
      });
      setItems(next);
      if (item.needsExplorerRestart) {
        setRestartNeeded(true);
      }
      message.success(`${item.label}：${enabled ? "已开启" : "已关闭"}`);
    } catch (cause) {
      message.error(errorText(cause));
    } finally {
      setBusyId(null);
      setBusyAdmin(false);
    }
  };

  const restartExplorer = async () => {
    if (restarting || busyId !== null) return;
    setRestarting(true);
    try {
      await invoke("winswitches_restart_explorer");
      setRestartNeeded(false);
      message.success("已重启资源管理器");
    } catch (cause) {
      message.error(errorText(cause));
    } finally {
      setRestarting(false);
    }
  };

  return (
    <div className="tool-page winsw-page">
      <h1 className="visually-hidden">Windows 常用开关</h1>

      <div className="winsw-topbar">
        <Button
          type="text"
          className="back-btn"
          icon={<ArrowLeft size={16} strokeWidth={1.8} />}
          onClick={goBack}
        >
          返回工作台
        </Button>
      </div>

      <div className="winsw-toolbar">
        <div className="winsw-title-wrap">
          <span className="winsw-icon" aria-hidden="true">
            <ToggleLeft size={20} strokeWidth={1.7} />
          </span>
          <h2>Windows 常用开关</h2>
        </div>

        <div className="winsw-toolbar-actions">
          <Popconfirm
            title="重启资源管理器？桌面与文件窗口会短暂刷新。"
            okText="重启"
            cancelText="取消"
            onConfirm={() => void restartExplorer()}
          >
            <Button
              type={restartNeeded ? "primary" : "default"}
              icon={<RotateCw size={15} strokeWidth={1.8} />}
              loading={restarting}
              disabled={!desktop || loading || busyId !== null}
            >
              重启资源管理器
            </Button>
          </Popconfirm>
          <Button
            icon={<RefreshCw size={15} strokeWidth={1.8} />}
            loading={loading}
            disabled={busyId !== null || restarting}
            onClick={() => void load()}
          >
            刷新
          </Button>
        </div>
      </div>

      {error && (
        <div className="winsw-error" role="alert">
          <span>{error}</span>
          <Button size="small" onClick={() => void load()}>
            重试
          </Button>
        </div>
      )}

      {busyAdmin && (
        <p className="winsw-busy" role="status">
          正在等待管理员授权…
        </p>
      )}

      {loading && items.length === 0 ? (
        <div style={{ padding: "48px 0", textAlign: "center" }}>
          <Spin />
        </div>
      ) : (
        <div className="winsw-groups">
          {GROUPS.map((group) => {
            const groupItems = items.filter((item) => item.group === group.id);
            if (groupItems.length === 0) return null;
            return (
              <section
                key={group.id}
                className="winsw-card"
                aria-label={group.title}
              >
                <div className="winsw-card-head">{group.title}</div>
                {groupItems.map((item) => (
                  <div className="winsw-row" key={item.id}>
                    <span className="winsw-row-label">
                      <span>{item.label}</span>
                      {item.tip && <HelpTip text={item.tip} />}
                    </span>
                    <Switch
                      checked={item.enabled}
                      loading={busyId === item.id}
                      disabled={busyId !== null || restarting}
                      aria-label={item.label}
                      onChange={(checked) => void toggle(item, checked)}
                    />
                  </div>
                ))}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
