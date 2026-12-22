import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  App as AntdApp,
  Button,
  Input,
  InputNumber,
  Popconfirm,
  Segmented,
  Select,
  Switch,
  Tag,
  Tooltip,
} from "antd";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  Copy,
  Download,
  FilePlus2,
  FolderOpen,
  Info,
  RotateCcw,
  Sparkles,
  Trash2,
  Waypoints,
  X,
  XCircle,
} from "lucide-react";
import HelpTip from "../components/HelpTip";
import { useToolBack } from "../hooks/useToolBack";
import { saveExport } from "../seal/save";
import {
  DEFAULT_SETTINGS,
  DNS64_PRESETS,
  SAMPLE_WIREGUARD_TEXT,
  generateOutput,
  highlightOutput,
  isValidWgKey,
  parseImportConfigs,
  type ConverterSettings,
  type Dns64Preset,
  type ExportMode,
  type FindProcessMode,
  type GroupType,
  type ProxyNode,
  type RuleMode,
} from "../wireguard/converter";
import "../styles/studio.css";
import "../styles/code.css";
import "../styles/wireguard.css";

const EXPORT_FILENAME: Record<ExportMode, { name: string; ext: "yaml" | "js" }> = {
  full: { name: "clash-wireguard.yaml", ext: "yaml" },
  proxies: { name: "wireguard-proxies.yaml", ext: "yaml" },
  script: { name: "clash-verge-wireguard.js", ext: "js" },
};

const GROUP_TYPE_OPTIONS: { label: string; value: GroupType }[] = [
  { label: "手动选择 (select)", value: "select" },
  { label: "自动测速 (url-test)", value: "url-test" },
  { label: "故障转移 (fallback)", value: "fallback" },
];

const RULE_MODE_OPTIONS: { label: string; value: RuleMode }[] = [
  { label: "内置精简", value: "builtin" },
  { label: "Loyalsoldier", value: "loyalsoldier" },
  { label: "全局代理", value: "global" },
];

const DNS64_OPTIONS: { label: string; value: Dns64Preset }[] = [
  { label: "自动（按节点地区）", value: "auto" },
  { label: "关闭（双栈 / IPv4 隧道）", value: "off" },
  { label: DNS64_PRESETS.nat64.label, value: "nat64" },
  { label: DNS64_PRESETS.ztvi.label, value: "ztvi" },
  { label: "自定义", value: "custom" },
];

const FIND_PROCESS_OPTIONS: { label: string; value: FindProcessMode }[] = [
  { label: "严格（strict）", value: "strict" },
  { label: "始终（always）", value: "always" },
  { label: "关闭（off）", value: "off" },
];

export default function WireGuardTool() {
  const goBack = useToolBack();
  const { message } = AntdApp.useApp();

  const [exportMode, setExportMode] = useState<ExportMode>("full");
  const [rawInput, setRawInput] = useState("");
  const [nodes, setNodes] = useState<ProxyNode[]>([]);
  const [settings, setSettings] = useState<ConverterSettings>(DEFAULT_SETTINGS);
  const [wrap, setWrap] = useState(false);
  const [dragging, setDragging] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);

  const result = useMemo(
    () => generateOutput(nodes, settings, exportMode),
    [nodes, settings, exportMode],
  );

  const highlighted = useMemo(
    () => highlightOutput(result.code, exportMode),
    [result.code, exportMode],
  );

  const enabledCount = useMemo(
    () => nodes.filter((node) => node.enabled).length,
    [nodes],
  );

  const showTunnelSettings = useMemo(
    () => nodes.length === 0 || nodes.some((node) => node.kind === "wireguard"),
    [nodes],
  );

  const hasPendingInput = useMemo(
    () =>
      /^\s*\[interface\]/im.test(rawInput) ||
      /^\s*(https?|socks5h?|socks5\+tls|socks):\/\/\S+/im.test(rawInput),
    [rawInput],
  );

  const parseAndAppend = useCallback(
    (text: string, source: string, clearTextarea: boolean) => {
      const parsed = parseImportConfigs(
        text,
        source,
        settings.defaultMtu,
        nodes.length,
      );
      if (parsed.length === 0) {
        message.error("未识别到 WireGuard 配置或代理链接");
        return 0;
      }
      setNodes((prev) => [...prev, ...parsed]);
      if (clearTextarea) setRawInput("");
      message.success(`已添加 ${parsed.length} 个节点`);
      return parsed.length;
    },
    [message, nodes.length, settings.defaultMtu],
  );

  const importFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      const added: ProxyNode[] = [];
      let failed = 0;

      for (const file of files) {
        try {
          const text = await file.text();
          const parsed = parseImportConfigs(
            text,
            file.name,
            settings.defaultMtu,
            nodes.length + added.length,
          );
          if (parsed.length === 0) failed += 1;
          else added.push(...parsed);
        } catch {
          failed += 1;
        }
      }

      if (added.length > 0) {
        setNodes((prev) => [...prev, ...added]);
        message.success(`已导入 ${added.length} 个节点`);
      }
      if (failed > 0) {
        message.warning(`${failed} 个文件未识别到有效配置`);
      }
    },
    [message, nodes.length, settings.defaultMtu],
  );

  const loadSample = () => {
    const parsed = parseImportConfigs(
      SAMPLE_WIREGUARD_TEXT,
      "粘贴配置",
      settings.defaultMtu,
      nodes.length,
    );
    if (parsed.length > 0) {
      setNodes((prev) => [...prev, ...parsed]);
      message.success(`已加载 ${parsed.length} 个示例节点`);
    }
  };

  const updateNode = (id: string, patch: Partial<ProxyNode>) => {
    setNodes((prev) =>
      prev.map((item) =>
        item.id === id ? ({ ...item, ...patch } as ProxyNode) : item,
      ),
    );
  };

  const moveNode = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= nodes.length) return;
    setNodes((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
  };

  const removeNode = (id: string) => {
    setNodes((prev) => prev.filter((item) => item.id !== id));
  };

  const updateSetting = <K extends keyof ConverterSettings>(
    key: K,
    value: ConverterSettings[K],
  ) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
  };

  const copyOutput = async () => {
    if (!result.code) return;
    try {
      await navigator.clipboard.writeText(result.code);
      message.success("已复制到剪贴板");
    } catch {
      message.error("复制失败，请手动选中复制");
    }
  };

  const exportOutput = useCallback(async () => {
    if (!result.code) return;
    const spec = EXPORT_FILENAME[exportMode];
    try {
      const outcome = await saveExport(
        new TextEncoder().encode(result.code),
        spec.name,
        spec.ext,
      );
      if (outcome.status === "saved") {
        message.success(`已保存：${outcome.path}`);
      }
    } catch (error) {
      message.error(error instanceof Error ? error.message : "保存失败");
    }
  }, [exportMode, message, result.code]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "s"
      ) {
        if (!result.code) return;
        event.preventDefault();
        void exportOutput();
        return;
      }
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(
          "input, textarea, [contenteditable='true'], .ant-select, .ant-popover",
        ) ||
        document.querySelector(
          ".ant-popover:not(.ant-popover-hidden), .ant-select-dropdown:not(.ant-select-dropdown-hidden)",
        )
      ) {
        return;
      }
      goBack();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [exportOutput, goBack, result.code]);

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
    if (!carriesFiles(event)) return;
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    if (event.dataTransfer.files.length > 0) {
      void importFiles(event.dataTransfer.files);
    }
  };

  const formatLabel = exportMode === "script" ? "JavaScript" : "YAML";

  const errorCount = result.diagnostics.filter((d) => d.level === "error").length;
  const warnCount = result.diagnostics.filter((d) => d.level === "warn").length;

  return (
    <div
      className="tool-page studio-page wg-page"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <h1 className="visually-hidden">WireGuard 转 Clash</h1>

      <div className="studio-topbar wg-topbar">
        <Button
          type="text"
          className="back-btn"
          icon={<ArrowLeft size={16} strokeWidth={1.8} />}
          onClick={goBack}
        >
          返回工作台
        </Button>

        <Segmented
          className="tool-segmented"
          value={exportMode}
          options={[
            { label: "完整配置", value: "full" },
            { label: "仅代理节点", value: "proxies" },
            { label: "Verge 脚本", value: "script" },
          ]}
          onChange={(value) => setExportMode(value as ExportMode)}
        />
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".conf,.txt,.ini"
        multiple
        tabIndex={-1}
        className="visually-hidden"
        onChange={(event) => {
          if (event.target.files) void importFiles(event.target.files);
          event.target.value = "";
        }}
      />

      <div className="wg-workspace">
        <div className="wg-left">
          <section className="studio-card" aria-label="导入配置">
            <header className="studio-card-head">
              <div className="studio-card-title">
                <strong>导入配置</strong>
                <HelpTip text="支持拖入 .conf/.txt 文件，或粘贴多段 WireGuard 配置与 https://、socks5:// 代理链接；Ctrl+Enter 快速添加。" />
              </div>
              <div className="studio-card-actions">
                <Button
                  size="small"
                  icon={<FolderOpen size={14} strokeWidth={1.8} />}
                  onClick={() => fileInputRef.current?.click()}
                >
                  选择文件
                </Button>
                <Button
                  size="small"
                  icon={<Sparkles size={14} strokeWidth={1.8} />}
                  onClick={loadSample}
                >
                  示例
                </Button>
                {rawInput && (
                  <Button
                    size="small"
                    type="text"
                    icon={<Trash2 size={14} strokeWidth={1.8} />}
                    onClick={() => setRawInput("")}
                  >
                    清空
                  </Button>
                )}
                <Button
                  size="small"
                  type="primary"
                  icon={<FilePlus2 size={14} strokeWidth={1.8} />}
                  disabled={!rawInput.trim()}
                  onClick={() => parseAndAppend(rawInput, "粘贴配置", true)}
                >
                  解析添加
                </Button>
              </div>
            </header>
            <div className="wg-card-body">
              <Input.TextArea
                className="wg-textarea"
                value={rawInput}
                spellCheck={false}
                autoSize={{ minRows: 5, maxRows: 10 }}
                placeholder={`粘贴 WireGuard .conf 或代理链接（https:// / http:// / socks5://）\n\n[Interface]\nPrivateKey = ...\nAddress = 10.64.0.2/32\n\n[Peer]\nPublicKey = ...\nEndpoint = example.com:51820\n\n# 或粘贴 URnetwork 链接：\n# https://user:pass@proxy.ur.io:7161#URnetwork`}
                onChange={(event) => setRawInput(event.target.value)}
                onKeyDown={(event) => {
                  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
                    if (!rawInput.trim()) return;
                    event.preventDefault();
                    parseAndAppend(rawInput, "粘贴配置", true);
                  }
                }}
              />
            </div>
          </section>

          <section className="studio-card" aria-label="节点列表">
            <header className="studio-card-head">
              <div className="studio-card-title">
                <strong>节点列表</strong>
                <span>
                  {enabledCount}/{nodes.length} 启用
                </span>
              </div>
              {nodes.length > 0 && (
                <div className="studio-card-actions">
                  <Popconfirm
                    title="清空全部节点？"
                    okText="清空"
                    cancelText="取消"
                    placement="bottomRight"
                    onConfirm={() => setNodes([])}
                  >
                    <Button size="small" type="text">
                      清空
                    </Button>
                  </Popconfirm>
                </div>
              )}
            </header>

            {nodes.length === 0 ? (
              <div className="wg-nodes-empty">暂无节点</div>
            ) : (
              <div className="studio-rows">
                {nodes.map((node, index) => {
                  const isWg = node.kind === "wireguard";
                  const keyValid = isWg
                    ? isValidWgKey(node.privateKey) &&
                      isValidWgKey(node.publicKey) &&
                      (!node.presharedKey || isValidWgKey(node.presharedKey))
                    : true;
                  const pureV6 = isWg && Boolean(node.ipv6 && !node.ip);
                  const dualStack = isWg && Boolean(node.ip && node.ipv6);

                  return (
                    <div
                      key={node.id}
                      className={`wg-node-row${node.enabled ? "" : " is-disabled"}`}
                    >
                      <div className="wg-node-top">
                        <Switch
                          size="small"
                          checked={node.enabled}
                          aria-label={`启用 ${node.name}`}
                          onChange={(checked) =>
                            updateNode(node.id, { enabled: checked })
                          }
                        />
                        <Input
                          size="small"
                          className="wg-node-name"
                          value={node.name}
                          placeholder="节点名称"
                          onChange={(event) =>
                            updateNode(node.id, { name: event.target.value })
                          }
                        />
                        <div className="wg-node-tags">
                          {isWg ? (
                            <>
                              {!keyValid && (
                                <Tag className="wg-tag" color="error">
                                  密钥异常
                                </Tag>
                              )}
                              {!node.endpointValid && (
                                <Tag className="wg-tag" color="error">
                                  Endpoint 异常
                                </Tag>
                              )}
                              {!node.ip && !node.ipv6 && (
                                <Tag className="wg-tag" color="error">
                                  缺少 IP
                                </Tag>
                              )}
                              {pureV6 && (
                                <Tag className="wg-tag" color="warning">
                                  纯 IPv6
                                </Tag>
                              )}
                              {dualStack && (
                                <Tag className="wg-tag" color="success">
                                  双栈
                                </Tag>
                              )}
                              {node.isDomainEndpoint && (
                                <Tag className="wg-tag" color="processing">
                                  域名
                                </Tag>
                              )}
                              {node.reserved && (
                                <Tag className="wg-tag">Reserved</Tag>
                              )}
                            </>
                          ) : (
                            <>
                              {!node.endpointValid && (
                                <Tag className="wg-tag" color="error">
                                  地址异常
                                </Tag>
                              )}
                              <Tag
                                className="wg-tag"
                                color={node.tls ? "success" : "default"}
                              >
                                {node.kind === "socks5"
                                  ? node.tls
                                    ? "SOCKS5 TLS"
                                    : "SOCKS5"
                                  : node.tls
                                    ? "HTTPS"
                                    : "HTTP"}
                              </Tag>
                              {node.isDomainEndpoint && (
                                <Tag className="wg-tag" color="processing">
                                  域名
                                </Tag>
                              )}
                            </>
                          )}
                        </div>
                        <div className="studio-row-actions">
                          {nodes.length > 1 && (
                            <>
                              <Tooltip title="上移">
                                <Button
                                  type="text"
                                  size="small"
                                  className="studio-icon-btn"
                                  aria-label={`上移 ${node.name}`}
                                  icon={<ArrowUp size={14} strokeWidth={1.8} />}
                                  disabled={index === 0}
                                  onClick={() => moveNode(index, -1)}
                                />
                              </Tooltip>
                              <Tooltip title="下移">
                                <Button
                                  type="text"
                                  size="small"
                                  className="studio-icon-btn"
                                  aria-label={`下移 ${node.name}`}
                                  icon={
                                    <ArrowDown size={14} strokeWidth={1.8} />
                                  }
                                  disabled={index === nodes.length - 1}
                                  onClick={() => moveNode(index, 1)}
                                />
                              </Tooltip>
                            </>
                          )}
                          <Tooltip title="移除">
                            <Button
                              type="text"
                              size="small"
                              className="studio-icon-btn"
                              aria-label={`移除 ${node.name}`}
                              icon={<X size={14} strokeWidth={1.8} />}
                              onClick={() => removeNode(node.id)}
                            />
                          </Tooltip>
                        </div>
                      </div>

                      <div className="wg-node-bottom">
                        <div className="wg-node-info">
                          <span className="wg-mono">
                            {node.server
                              ? `${node.isV6Endpoint ? `[${node.server}]` : node.server}:${node.port ?? "?"}`
                              : node.endpointRaw || "未填写地址"}
                          </span>
                          {isWg ? (
                            <>
                              {node.ip && (
                                <span className="wg-mono">{node.ip}</span>
                              )}
                              {node.ipv6 && (
                                <span className="wg-mono">{node.ipv6}</span>
                              )}
                            </>
                          ) : (
                            node.username && (
                              <span
                                className="wg-node-source"
                                title={node.username}
                              >
                                用户: {node.username}
                              </span>
                            )
                          )}
                          {node.source !== "粘贴配置" && (
                            <span className="wg-node-source" title={node.source}>
                              {node.source}
                            </span>
                          )}
                        </div>

                        {isWg ? (
                          <div className="wg-node-params">
                            <label className="wg-mini-field">
                              <span>MTU</span>
                              <InputNumber
                                size="small"
                                className="wg-mini-input"
                                min={576}
                                max={1500}
                                precision={0}
                                controls={false}
                                value={node.mtu}
                                onChange={(value) => {
                                  if (
                                    typeof value === "number" &&
                                    Number.isFinite(value)
                                  ) {
                                    updateNode(node.id, {
                                      mtu: Math.round(value),
                                    });
                                  }
                                }}
                                onBlur={() => {
                                  const clamped = Math.min(
                                    1500,
                                    Math.max(576, node.mtu),
                                  );
                                  if (clamped !== node.mtu) {
                                    updateNode(node.id, { mtu: clamped });
                                  }
                                }}
                              />
                            </label>
                            <label className="wg-mini-field">
                              <span>Keepalive</span>
                              <InputNumber
                                size="small"
                                className="wg-mini-input"
                                min={0}
                                max={3600}
                                precision={0}
                                controls={false}
                                placeholder="默认"
                                value={node.keepalive}
                                onChange={(value) =>
                                  updateNode(node.id, {
                                    keepalive:
                                      typeof value === "number" && value >= 0
                                        ? value
                                        : null,
                                  })
                                }
                              />
                            </label>
                          </div>
                        ) : (
                          <div className="wg-node-params">
                            <label className="wg-mini-switch">
                              <span>TLS</span>
                              <Switch
                                size="small"
                                checked={node.tls}
                                onChange={(checked) =>
                                  updateNode(node.id, { tls: checked })
                                }
                              />
                            </label>
                            {node.tls && (
                              <label className="wg-mini-switch">
                                <span>跳过证书</span>
                                <Switch
                                  size="small"
                                  checked={node.skipCertVerify}
                                  onChange={(checked) =>
                                    updateNode(node.id, {
                                      skipCertVerify: checked,
                                    })
                                  }
                                />
                              </label>
                            )}
                            {node.kind === "socks5" && (
                              <label className="wg-mini-switch">
                                <span>UDP</span>
                                <Switch
                                  size="small"
                                  checked={node.udp}
                                  onChange={(checked) =>
                                    updateNode(node.id, { udp: checked })
                                  }
                                />
                              </label>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section
            className="studio-card wg-settings-card"
            aria-label="转换设置"
          >
            <header className="studio-card-head">
              <div className="studio-card-title">
                <strong>转换设置</strong>
              </div>
              <div className="studio-card-actions">
                <Button
                  size="small"
                  type="text"
                  icon={<RotateCcw size={13} strokeWidth={1.8} />}
                  onClick={() => setSettings(DEFAULT_SETTINGS)}
                >
                  恢复默认
                </Button>
              </div>
            </header>

            {exportMode !== "proxies" && (
              <div className="studio-section">
                <h3 className="studio-section-title">策略组与分流</h3>
                <div className="wg-two-col">
                  <div className="studio-field">
                    <span className="studio-label">策略组名称</span>
                    <Input
                      value={settings.groupName}
                      placeholder="节点选择"
                      onChange={(event) =>
                        updateSetting("groupName", event.target.value)
                      }
                    />
                  </div>
                  <div className="studio-field">
                    <span className="studio-label">策略组类型</span>
                    <Select
                      value={settings.groupType}
                      options={GROUP_TYPE_OPTIONS}
                      onChange={(value) => updateSetting("groupType", value)}
                    />
                  </div>
                </div>

                {exportMode === "full" && (
                  <div className="studio-field">
                    <span className="studio-label">
                      分流规则
                      <HelpTip text="内置精简无需下载远程规则；Loyalsoldier 需客户端联网拉取规则集。" />
                    </span>
                    <Segmented
                      block
                      className="studio-segmented"
                      value={settings.ruleMode}
                      options={RULE_MODE_OPTIONS}
                      onChange={(value) =>
                        updateSetting("ruleMode", value as RuleMode)
                      }
                    />
                  </div>
                )}
              </div>
            )}

            {showTunnelSettings && (
              <div className="studio-section">
                <h3 className="studio-section-title">WireGuard 默认参数</h3>
                <div className="wg-two-col">
                  <div className="studio-field">
                    <span className="studio-label">默认 MTU</span>
                    <InputNumber
                      style={{ width: "100%" }}
                      min={576}
                      max={1500}
                      precision={0}
                      value={settings.defaultMtu}
                      onChange={(value) => {
                        if (
                          typeof value === "number" &&
                          Number.isFinite(value)
                        ) {
                          updateSetting("defaultMtu", Math.round(value));
                        }
                      }}
                      onBlur={() => {
                        const clamped = Math.min(
                          1500,
                          Math.max(576, settings.defaultMtu),
                        );
                        if (clamped !== settings.defaultMtu) {
                          updateSetting("defaultMtu", clamped);
                        }
                      }}
                    />
                  </div>
                  <div className="studio-field">
                    <span className="studio-label">默认 Keepalive</span>
                    <InputNumber
                      style={{ width: "100%" }}
                      min={0}
                      max={3600}
                      precision={0}
                      suffix="秒"
                      placeholder="可选"
                      value={settings.defaultKeepalive}
                      onChange={(value) =>
                        updateSetting(
                          "defaultKeepalive",
                          typeof value === "number" ? value : null,
                        )
                      }
                    />
                  </div>
                </div>

                <div className="wg-switch-line">
                  <span className="wg-switch-label">
                    远端 DNS 解析
                    <HelpTip text="写入 remote-dns-resolve: true，通过隧道解析域名以减少 DNS 泄露。" />
                  </span>
                  <Switch
                    size="small"
                    checked={settings.remoteDnsResolve}
                    onChange={(checked) =>
                      updateSetting("remoteDnsResolve", checked)
                    }
                  />
                </div>

                <div className="wg-switch-line">
                  <span className="wg-switch-label">
                    BBR 拥塞控制
                    <HelpTip text="使用 Mihomo 内置协议栈的 BBR，旧版内核可能不支持。" />
                  </span>
                  <Switch
                    size="small"
                    checked={settings.wireGuardBbr}
                    onChange={(checked) =>
                      updateSetting("wireGuardBbr", checked)
                    }
                  />
                </div>
              </div>
            )}

            {exportMode === "full" && (
              <div className="studio-section">
                <h3 className="studio-section-title">DNS 与网络</h3>

                <div className="wg-timeout-row">
                  <span className="wg-switch-label">启用 IPv6</span>
                  <div className="studio-row-inline">
                    <InputNumber
                      size="small"
                      className="wg-timeout-input"
                      min={0}
                      max={5000}
                      precision={0}
                      suffix="ms"
                      disabled={!settings.ipv6}
                      value={settings.ipv6Timeout}
                      aria-label="ipv6-timeout"
                      onChange={(value) => {
                        if (
                          typeof value === "number" &&
                          Number.isFinite(value)
                        ) {
                          updateSetting("ipv6Timeout", Math.round(value));
                        }
                      }}
                      onBlur={() => {
                        const clamped = Math.min(
                          5000,
                          Math.max(0, settings.ipv6Timeout),
                        );
                        if (clamped !== settings.ipv6Timeout) {
                          updateSetting("ipv6Timeout", clamped);
                        }
                      }}
                    />
                    <Switch
                      size="small"
                      checked={settings.ipv6}
                      onChange={(checked) => updateSetting("ipv6", checked)}
                    />
                  </div>
                </div>

                <div className="studio-field">
                  <span className="studio-label">
                    DNS64 / NAT64
                    <HelpTip text="纯 IPv6 隧道通过 DNS64 访问 IPv4 站点；自动模式按节点地区选择服务器。" />
                  </span>
                  <Select
                    value={settings.dns64Preset}
                    options={DNS64_OPTIONS}
                    onChange={(value) => updateSetting("dns64Preset", value)}
                  />
                </div>

                {settings.dns64Preset === "custom" && (
                  <div className="studio-field">
                    <span className="studio-label">自定义 DNS64 地址</span>
                    <Input
                      className="wg-mono"
                      value={settings.customDns64}
                      placeholder="例如 2a00:1098:2b::1, 2602:fc59:b0:9e::64"
                      onChange={(event) =>
                        updateSetting("customDns64", event.target.value)
                      }
                    />
                  </div>
                )}

                <div className="wg-switch-line">
                  <span className="wg-switch-label">
                    遵守分流规则
                    <HelpTip text="DNS 查询遵守分流规则，需同时填写下方的代理节点 DNS（respect-rules）。" />
                  </span>
                  <Switch
                    size="small"
                    checked={settings.respectRules}
                    onChange={(checked) =>
                      updateSetting("respectRules", checked)
                    }
                  />
                </div>

                <div className="studio-field">
                  <span className="studio-label">
                    代理节点 DNS
                    <HelpTip text="仅用于解析代理节点域名（proxy-server-nameserver）。" />
                  </span>
                  <Input
                    className="wg-mono"
                    value={settings.proxyServerNameserver}
                    placeholder="223.5.5.5, 119.29.29.29"
                    onChange={(event) =>
                      updateSetting("proxyServerNameserver", event.target.value)
                    }
                  />
                </div>

                <div className="studio-field">
                  <span className="studio-label">
                    直连 DNS
                    <HelpTip text="仅用于解析直连目标的域名（direct-nameserver）。" />
                  </span>
                  <Input
                    className="wg-mono"
                    value={settings.directNameserver}
                    placeholder="223.5.5.5, 119.29.29.29"
                    onChange={(event) =>
                      updateSetting("directNameserver", event.target.value)
                    }
                  />
                </div>

                <div className="wg-two-col">
                  <div className="studio-field">
                    <span className="studio-label">
                      混合端口
                      <HelpTip text="本机 HTTP / SOCKS5 混合代理端口（mixed-port）。" />
                    </span>
                    <InputNumber
                      style={{ width: "100%" }}
                      min={1}
                      max={65535}
                      precision={0}
                      value={settings.mixedPort}
                      onChange={(value) => {
                        if (
                          typeof value === "number" &&
                          Number.isFinite(value)
                        ) {
                          updateSetting("mixedPort", Math.round(value));
                        }
                      }}
                      onBlur={() => {
                        const clamped = Math.min(
                          65535,
                          Math.max(1, settings.mixedPort),
                        );
                        if (clamped !== settings.mixedPort) {
                          updateSetting("mixedPort", clamped);
                        }
                      }}
                    />
                  </div>
                  <div className="studio-field">
                    <span className="studio-label">进程匹配模式</span>
                    <Select
                      value={settings.findProcessMode}
                      options={FIND_PROCESS_OPTIONS}
                      onChange={(value) =>
                        updateSetting("findProcessMode", value)
                      }
                    />
                  </div>
                </div>

                <div className="wg-switch-line">
                  <span className="wg-switch-label">记住策略组选择</span>
                  <Switch
                    size="small"
                    checked={settings.storeSelected}
                    onChange={(checked) =>
                      updateSetting("storeSelected", checked)
                    }
                  />
                </div>
              </div>
            )}
          </section>
        </div>

        <div className="wg-right">
          <section
            className="code-pane wg-preview-pane"
            aria-label="输出预览"
          >
            <header className="code-pane-head">
              <span className="code-pane-title">
                输出预览
                {result.code
                  ? ` · ${formatLabel} · ${result.lineCount} 行`
                  : ""}
              </span>
              <div className="wg-preview-head-actions">
                <label className="code-wrap-toggle">
                  <Switch size="small" checked={wrap} onChange={setWrap} />
                  换行
                </label>
                <Button
                  size="small"
                  icon={<Copy size={14} strokeWidth={1.8} />}
                  disabled={!result.code}
                  onClick={() => void copyOutput()}
                >
                  复制
                </Button>
                <Button
                  size="small"
                  type="primary"
                  icon={<Download size={14} strokeWidth={1.8} />}
                  disabled={!result.code}
                  onClick={() => void exportOutput()}
                >
                  导出
                </Button>
              </div>
            </header>

            <div className="wg-preview-body">
              {result.code ? (
                <pre
                  className={`code-output${wrap ? " is-wrap" : ""}`}
                  dangerouslySetInnerHTML={{ __html: highlighted }}
                />
              ) : (
                <div className="code-empty">
                  <Waypoints size={28} strokeWidth={1.4} />
                  <span>导入 WireGuard 配置或代理链接后生成结果</span>
                  {hasPendingInput ? (
                    <Button
                      type="primary"
                      size="small"
                      onClick={() => parseAndAppend(rawInput, "粘贴配置", true)}
                    >
                      解析当前输入
                    </Button>
                  ) : (
                    <Button size="small" onClick={loadSample}>
                      加载示例
                    </Button>
                  )}
                </div>
              )}
            </div>
          </section>

          {result.diagnostics.length > 0 && (
            <section
              className="studio-card wg-diag-card"
              aria-label="配置诊断"
            >
              <header className="studio-card-head">
                <div className="studio-card-title">
                  <strong>配置诊断</strong>
                  <span>
                    {errorCount > 0
                      ? `${errorCount} 项错误`
                      : warnCount > 0
                        ? `${warnCount} 项提示`
                        : "正常"}
                  </span>
                </div>
              </header>
              <div className="wg-diag-list">
                {result.diagnostics.map((diag) => (
                  <div
                    key={diag.id}
                    className={`wg-diag-item is-${diag.level}`}
                  >
                    <span className="wg-diag-main">
                      {diag.level === "ok" ? (
                        <CheckCircle2 size={14} strokeWidth={1.9} />
                      ) : diag.level === "info" ? (
                        <Info size={14} strokeWidth={1.9} />
                      ) : diag.level === "warn" ? (
                        <AlertTriangle size={14} strokeWidth={1.9} />
                      ) : (
                        <XCircle size={14} strokeWidth={1.9} />
                      )}
                      <span className="wg-diag-text">{diag.text}</span>
                    </span>

                    {diag.action?.type === "enable-dns64" && (
                      <Button
                        size="small"
                        onClick={() => updateSetting("dns64Preset", "nat64")}
                      >
                        启用 DNS64
                      </Button>
                    )}

                    {diag.action?.type === "fix-mtu" && (
                      <Button
                        size="small"
                        onClick={() => {
                          const targetIds = new Set(
                            diag.action?.type === "fix-mtu"
                              ? diag.action.nodeIds
                              : [],
                          );
                          setNodes((prev) =>
                            prev.map((n) =>
                              targetIds.has(n.id) && n.kind === "wireguard"
                                ? { ...n, mtu: 1280 }
                                : n,
                            ),
                          );
                        }}
                      >
                        设为 1280
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>

      <div
        className={`studio-drop-overlay${dragging ? " is-active" : ""}`}
        aria-hidden="true"
      >
        <FolderOpen size={22} strokeWidth={1.7} />
        松开以导入配置
      </div>
    </div>
  );
}
