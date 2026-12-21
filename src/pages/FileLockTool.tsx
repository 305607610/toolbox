import { useCallback, useEffect, useState } from "react";
import { App as AntdApp, Button, Input, Popconfirm, Table } from "antd";
import type { TableColumnsType } from "antd";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import {
  ArrowLeft,
  FileLock2,
  FileSearch,
  FolderOpen,
  RefreshCw,
} from "lucide-react";
import { useToolBack } from "../hooks/useToolBack";
import { isTauri } from "../seal/save";
import "../styles/filelock.css";

interface FileLockEntry {
  pid: number;
  appName: string;
  processName: string;
  executablePath: string;
  kind: string;
  serviceName: string;
  canKill: boolean;
}

interface FileLockReport {
  targetPath: string;
  isDir: boolean;
  scannedFiles: number;
  truncated: boolean;
  entries: FileLockEntry[];
}

const errorText = (cause: unknown) => {
  if (typeof cause === "string") return cause;
  if (cause instanceof Error) return cause.message;
  try {
    return JSON.stringify(cause);
  } catch {
    return String(cause);
  }
};

export default function FileLockTool() {
  const goBack = useToolBack();
  const { message } = AntdApp.useApp();
  const desktop = isTauri();

  const [pathInput, setPathInput] = useState("");
  const [report, setReport] = useState<FileLockReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [killing, setKilling] = useState<number | null>(null);
  const [scrollY, setScrollY] = useState(() =>
    Math.max(220, window.innerHeight - 265),
  );

  useEffect(() => {
    const onResize = () => setScrollY(Math.max(220, window.innerHeight - 265));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const inspect = useCallback(
    async (targetPath: string) => {
      const trimmed = targetPath.trim();
      if (!trimmed) {
        setError("请先选择或输入文件、文件夹路径。");
        return;
      }
      if (!desktop) {
        setError("此功能需要在桌面应用中使用。");
        return;
      }
      setLoading(true);
      setError("");
      try {
        const next = await invoke<FileLockReport>("filelock_inspect", {
          path: trimmed,
        });
        setReport(next);
        setPathInput(next.targetPath);
      } catch (cause) {
        setReport(null);
        setError(errorText(cause));
      } finally {
        setLoading(false);
      }
    },
    [desktop],
  );

  const pickFile = async () => {
    if (!desktop) {
      message.warning("此功能需要在桌面应用中使用。");
      return;
    }
    try {
      const selected = await open({
        multiple: false,
        title: "选择要检查的文件",
      });
      if (typeof selected === "string" && selected) {
        setPathInput(selected);
        await inspect(selected);
      }
    } catch (cause) {
      message.error(errorText(cause));
    }
  };

  const pickDir = async () => {
    if (!desktop) {
      message.warning("此功能需要在桌面应用中使用。");
      return;
    }
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: "选择要检查的文件夹",
      });
      if (typeof selected === "string" && selected) {
        setPathInput(selected);
        await inspect(selected);
      }
    } catch (cause) {
      message.error(errorText(cause));
    }
  };

  const kill = async (entry: FileLockEntry) => {
    if (killing !== null) return;
    setKilling(entry.pid);
    try {
      await invoke("filelock_kill", { pid: entry.pid });
      message.success(`已结束进程 ${entry.appName}`);
      if (report?.targetPath) {
        await inspect(report.targetPath);
      }
    } catch (cause) {
      message.error(errorText(cause));
    } finally {
      setKilling(null);
    }
  };

  const columns: TableColumnsType<FileLockEntry> = [
    {
      title: "应用 / 进程",
      dataIndex: "appName",
      ellipsis: true,
      render: (value: string, record) => (
        <span title={value}>
          {value}
          {record.processName &&
          record.processName.toLowerCase() !== value.toLowerCase() ? (
            <span className="filelock-sub"> ({record.processName})</span>
          ) : null}
        </span>
      ),
    },
    {
      title: "类型",
      dataIndex: "kind",
      width: 110,
      render: (value: string, record) => (
        <span
          className="filelock-kind"
          title={record.serviceName || value}
        >
          {value}
        </span>
      ),
    },
    {
      title: "PID",
      dataIndex: "pid",
      width: 86,
      align: "right",
      render: (value: number) => <span className="filelock-num">{value}</span>,
    },
    {
      title: "可执行路径",
      dataIndex: "executablePath",
      ellipsis: true,
      render: (value: string) =>
        value ? (
          <span className="filelock-sub" title={value}>
            {value}
          </span>
        ) : (
          <span className="filelock-sub">—</span>
        ),
    },
    {
      title: "操作",
      key: "action",
      width: 96,
      render: (_, record) =>
        record.canKill ? (
          <Popconfirm
            title={
              record.processName.toLowerCase() === "explorer.exe"
                ? "结束资源管理器会导致桌面短暂重启，继续？"
                : `结束进程 ${record.appName}（PID ${record.pid}）？`
            }
            okText="结束"
            cancelText="取消"
            okButtonProps={{ danger: true }}
            onConfirm={() => void kill(record)}
          >
            <Button
              type="link"
              size="small"
              danger
              disabled={killing !== null}
              loading={killing === record.pid}
              className="filelock-kill"
            >
              结束进程
            </Button>
          </Popconfirm>
        ) : (
          <span className="filelock-sub">—</span>
        ),
    },
  ];

  const countText = loading
    ? "检测中…"
    : report
      ? report.entries.length === 0
        ? "未发现占用"
        : `${report.entries.length} 个占用进程`
      : "";

  const targetMeta = report
    ? report.isDir
      ? `文件夹 · 已扫描 ${report.scannedFiles} 个文件${report.truncated ? "（已达上限 1000）" : ""}`
      : "文件"
    : "";

  return (
    <div className="tool-page filelock-page">
      <h1 className="visually-hidden">文件占用查看 / 解锁</h1>

      <div className="filelock-topbar">
        <Button
          type="text"
          className="back-btn"
          icon={<ArrowLeft size={16} strokeWidth={1.8} />}
          onClick={goBack}
        >
          返回工作台
        </Button>
      </div>

      <div className="filelock-toolbar">
        <Input
          className="filelock-path"
          allowClear
          value={pathInput}
          prefix={<FileSearch size={15} strokeWidth={1.8} aria-hidden="true" />}
          placeholder="输入或选择文件 / 文件夹路径"
          aria-label="目标路径"
          onChange={(event) => setPathInput(event.target.value)}
          onPressEnter={() => void inspect(pathInput)}
        />
        <Button
          icon={<FileSearch size={15} strokeWidth={1.8} />}
          disabled={loading}
          onClick={() => void pickFile()}
        >
          选择文件
        </Button>
        <Button
          icon={<FolderOpen size={15} strokeWidth={1.8} />}
          disabled={loading}
          onClick={() => void pickDir()}
        >
          选择文件夹
        </Button>
        <Button
          type="primary"
          icon={<RefreshCw size={15} strokeWidth={1.8} />}
          loading={loading}
          disabled={!pathInput.trim()}
          onClick={() => void inspect(pathInput)}
        >
          {report ? "刷新" : "检测"}
        </Button>
        {countText && (
          <span
            className={`filelock-count${report && report.entries.length === 0 && !loading ? " is-clear" : ""}`}
          >
            {countText}
          </span>
        )}
      </div>

      {error && (
        <div className="filelock-error" role="alert">
          <span>{error}</span>
          {pathInput.trim() && (
            <Button size="small" onClick={() => void inspect(pathInput)}>
              重试
            </Button>
          )}
        </div>
      )}

      {!report && !loading ? (
        <div className="filelock-empty-wrap">
          <div className="filelock-empty-card">
            <span className="filelock-empty-icon" aria-hidden="true">
              <FileLock2 size={26} strokeWidth={1.6} />
            </span>
            <h2>选择文件或文件夹检查占用</h2>
            <div className="filelock-empty-actions">
              <Button
                type="primary"
                size="large"
                icon={<FileSearch size={16} strokeWidth={1.8} />}
                onClick={() => void pickFile()}
              >
                选择文件
              </Button>
              <Button
                size="large"
                icon={<FolderOpen size={16} strokeWidth={1.8} />}
                onClick={() => void pickDir()}
              >
                选择文件夹
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <div className="filelock-table-card">
          {report && (
            <div className="filelock-target-bar">
              <span className="filelock-target-path" title={report.targetPath}>
                {report.targetPath}
              </span>
              <span className="filelock-target-meta">{targetMeta}</span>
            </div>
          )}
          <Table<FileLockEntry>
            rowKey={(record) => `${record.pid}`}
            columns={columns}
            dataSource={report?.entries ?? []}
            loading={loading}
            pagination={false}
            size="small"
            scroll={{ y: scrollY }}
            locale={{ emptyText: "未发现占用该路径的进程" }}
          />
        </div>
      )}
    </div>
  );
}
