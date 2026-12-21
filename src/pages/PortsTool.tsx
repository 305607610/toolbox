import { useCallback, useEffect, useMemo, useState } from "react";
import {
  App as AntdApp,
  Button,
  Input,
  Popconfirm,
  Segmented,
  Table,
} from "antd";
import type { TableColumnsType } from "antd";
import { ArrowLeft, RefreshCw, Search } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { useToolBack } from "../hooks/useToolBack";
import { isTauri } from "../seal/save";
import "../styles/ports.css";

interface PortEntry {
  protocol: string;
  address: string;
  port: number;
  pid: number;
  process: string;
}

type ProtocolFilter = "all" | "tcp" | "udp";

const errorText = (cause: unknown) => {
  if (typeof cause === "string") return cause;
  if (cause instanceof Error) return cause.message;
  try {
    return JSON.stringify(cause);
  } catch {
    return String(cause);
  }
};

export default function PortsTool() {
  const goBack = useToolBack();
  const { message } = AntdApp.useApp();

  const [entries, setEntries] = useState<PortEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [protocol, setProtocol] = useState<ProtocolFilter>("all");
  const [killing, setKilling] = useState<number | null>(null);
  const [scrollY, setScrollY] = useState(() =>
    Math.max(240, window.innerHeight - 225),
  );

  const load = useCallback(async () => {
    if (!isTauri()) {
      setLoading(false);
      setError("此功能需要在桌面应用中使用。");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const result = await invoke<PortEntry[]>("ports_list");
      setEntries(result);
    } catch (cause) {
      setEntries([]);
      setError(errorText(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onResize = () => setScrollY(Math.max(240, window.innerHeight - 225));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return entries.filter((entry) => {
      if (protocol !== "all" && entry.protocol.toLowerCase() !== protocol) {
        return false;
      }
      if (!needle) return true;
      return [entry.port, entry.pid, entry.process, entry.address, entry.protocol]
        .join(" ")
        .toLowerCase()
        .includes(needle);
    });
  }, [entries, protocol, query]);

  const kill = async (pid: number, processName: string) => {
    if (killing !== null) return;
    setKilling(pid);
    try {
      await invoke("ports_kill", { pid });
      message.success(processName ? `已结束进程 ${processName}` : "已结束进程");
      await load();
    } catch (cause) {
      message.error(errorText(cause));
    } finally {
      setKilling(null);
    }
  };

  const columns: TableColumnsType<PortEntry> = [
    {
      title: "协议",
      dataIndex: "protocol",
      width: 72,
      render: (value: string) => (
        <span className={`ports-proto is-${value.toLowerCase()}`}>{value}</span>
      ),
    },
    {
      title: "地址",
      dataIndex: "address",
      ellipsis: true,
      render: (value: string) => <span title={value}>{value}</span>,
    },
    {
      title: "端口",
      dataIndex: "port",
      width: 88,
      align: "right",
      render: (value: number) => <span className="ports-num">{value}</span>,
    },
    {
      title: "PID",
      dataIndex: "pid",
      width: 86,
      align: "right",
      render: (value: number) => (
        <span className="ports-num">{value > 0 ? value : "—"}</span>
      ),
    },
    {
      title: "进程",
      dataIndex: "process",
      ellipsis: true,
      render: (value: string) =>
        value ? value : <span className="ports-dash">—</span>,
    },
    {
      title: "操作",
      key: "action",
      width: 96,
      render: (_, record) =>
        record.pid > 4 ? (
          <Popconfirm
            title={
              record.process
                ? `结束进程 ${record.process}（PID ${record.pid}）？`
                : `结束进程 PID ${record.pid}？`
            }
            okText="结束"
            cancelText="取消"
            okButtonProps={{ danger: true }}
            onConfirm={() => kill(record.pid, record.process)}
          >
            <Button
              type="link"
              size="small"
              danger
              disabled={killing !== null}
              loading={killing === record.pid}
              className="ports-kill"
            >
              结束进程
            </Button>
          </Popconfirm>
        ) : (
          <span className="ports-dash">—</span>
        ),
    },
  ];

  const countText = loading && entries.length === 0
    ? "读取中…"
    : visible.length === entries.length
      ? `${entries.length} 个端口`
      : `${visible.length} / ${entries.length} 个端口`;

  return (
    <div className="tool-page ports-page">
      <h1 className="visually-hidden">端口 / 进程查看</h1>

      <div className="ports-topbar">
        <Button
          type="text"
          className="back-btn"
          icon={<ArrowLeft size={16} strokeWidth={1.8} />}
          onClick={goBack}
        >
          返回工作台
        </Button>
      </div>

      <div className="ports-toolbar">
        <Input
          className="ports-search"
          allowClear
          value={query}
          prefix={<Search size={15} strokeWidth={1.8} aria-hidden="true" />}
          placeholder="搜索端口、PID 或进程"
          aria-label="搜索端口、PID 或进程"
          onChange={(event) => setQuery(event.target.value)}
        />
        <Segmented
          value={protocol}
          options={[
            { label: "全部", value: "all" },
            { label: "TCP", value: "tcp" },
            { label: "UDP", value: "udp" },
          ]}
          onChange={(value) => setProtocol(value as ProtocolFilter)}
        />
        <Button
          icon={<RefreshCw size={15} strokeWidth={1.8} />}
          loading={loading}
          onClick={() => void load()}
        >
          刷新
        </Button>
        <span className="ports-count">{countText}</span>
      </div>

      {error && (
        <div className="ports-error" role="alert">
          <span>{error}</span>
          <Button size="small" onClick={() => void load()}>
            重试
          </Button>
        </div>
      )}

      <div className="ports-table-card">
        <Table<PortEntry>
          rowKey={(record) =>
            `${record.protocol}|${record.address}|${record.port}|${record.pid}`
          }
          columns={columns}
          dataSource={visible}
          loading={loading}
          pagination={false}
          size="small"
          scroll={{ y: scrollY }}
          locale={{ emptyText: error ? " " : "没有匹配的端口" }}
        />
      </div>
    </div>
  );
}
