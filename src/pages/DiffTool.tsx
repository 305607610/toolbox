import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { App as AntdApp, Button, Input, Segmented, Switch } from "antd";
import {
  ArrowLeft,
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  FolderOpen,
  GitCompare,
  Trash2,
} from "lucide-react";
import { useToolBack } from "../hooks/useToolBack";
import {
  computeDiff,
  foldUnchangedRows,
  splitLines,
  type DiffSpan,
  type SplitDiffRow,
  type UnifiedDiffRow,
} from "../diff/diff";
import "../styles/studio.css";
import "../styles/code.css";
import "../styles/diff.css";

type ViewMode = "split" | "unified";

function renderSpans(text: string, spans: DiffSpan[] | undefined, kind: "add" | "del") {
  if (!spans || spans.length === 0) return text || " ";
  const cls = kind === "add" ? "diff-mark-add" : "diff-mark-del";
  return spans.map((span, idx) =>
    span.changed ? (
      <mark key={idx} className={cls}>
        {span.text}
      </mark>
    ) : (
      <span key={idx}>{span.text}</span>
    ),
  );
}

export default function DiffTool() {
  const goBack = useToolBack();
  const { message } = AntdApp.useApp();

  const [leftText, setLeftText] = useState("");
  const [rightText, setRightText] = useState("");
  const [leftName, setLeftName] = useState("");
  const [rightName, setRightName] = useState("");
  const [viewMode, setViewMode] = useState<ViewMode>("split");
  const [onlyChanges, setOnlyChanges] = useState(false);
  const [ignoreWhitespace, setIgnoreWhitespace] = useState(false);
  const [ignoreCase, setIgnoreCase] = useState(false);
  const [wrap, setWrap] = useState(false);
  const [inputsCollapsed, setInputsCollapsed] = useState(false);

  const leftFileRef = useRef<HTMLInputElement>(null);
  const rightFileRef = useRef<HTMLInputElement>(null);

  const deferredLeft = useDeferredValue(leftText);
  const deferredRight = useDeferredValue(rightText);

  const diff = useMemo(
    () =>
      computeDiff(deferredLeft, deferredRight, {
        ignoreWhitespace,
        ignoreCase,
      }),
    [deferredLeft, deferredRight, ignoreWhitespace, ignoreCase],
  );

  const splitItems = useMemo(
    () =>
      foldUnchangedRows<SplitDiffRow>(
        diff.splitRows,
        (row) => row.leftKind === "same" && row.rightKind === "same",
        onlyChanges,
      ),
    [diff.splitRows, onlyChanges],
  );

  const unifiedItems = useMemo(
    () =>
      foldUnchangedRows<UnifiedDiffRow>(
        diff.unifiedRows,
        (row) => row.lineKind === "same",
        onlyChanges,
      ),
    [diff.unifiedRows, onlyChanges],
  );

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable='true']")) return;
      goBack();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [goBack]);

  const loadSideFile = async (side: "left" | "right", file: File) => {
    try {
      const text = await file.text();
      if (side === "left") {
        setLeftText(text);
        setLeftName(file.name);
      } else {
        setRightText(text);
        setRightName(file.name);
      }
    } catch {
      message.error("无法读取这个文件");
    }
  };

  const swapSides = () => {
    setLeftText(rightText);
    setRightText(leftText);
    setLeftName(rightName);
    setRightName(leftName);
  };

  const clearAll = () => {
    setLeftText("");
    setRightText("");
    setLeftName("");
    setRightName("");
  };

  const hasContent = leftText.length > 0 || rightText.length > 0;
  const hasChanges = diff.stats.added > 0 || diff.stats.removed > 0;

  return (
    <div className="tool-page studio-page diff-page">
      <h1 className="visually-hidden">文本对比</h1>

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
        ref={leftFileRef}
        type="file"
        tabIndex={-1}
        className="visually-hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void loadSideFile("left", file);
        }}
      />
      <input
        ref={rightFileRef}
        type="file"
        tabIndex={-1}
        className="visually-hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void loadSideFile("right", file);
        }}
      />

      <div className="code-toolbar">
        <div className="code-toolbar-group">
          <Segmented
            size="small"
            className="encoding-direction"
            value={viewMode}
            options={[
              { label: "双栏", value: "split" },
              { label: "合并", value: "unified" },
            ]}
            onChange={(value) => setViewMode(value as ViewMode)}
          />
          <label className="diff-switch-item">
            <Switch
              size="small"
              checked={onlyChanges}
              onChange={setOnlyChanges}
            />
            仅差异
          </label>
          <label className="diff-switch-item">
            <Switch
              size="small"
              checked={ignoreWhitespace}
              onChange={setIgnoreWhitespace}
            />
            忽略空白
          </label>
          <label className="diff-switch-item">
            <Switch
              size="small"
              checked={ignoreCase}
              onChange={setIgnoreCase}
            />
            忽略大小写
          </label>
          <label className="diff-switch-item">
            <Switch size="small" checked={wrap} onChange={setWrap} />
            自动换行
          </label>
        </div>

        <span className="code-toolbar-spacer" />

        <div className="code-toolbar-group">
          {hasContent && (
            <span className="diff-stats">
              <span className="diff-stat-add">+{diff.stats.added}</span>
              <span className="diff-stat-del">-{diff.stats.removed}</span>
              <span className="diff-stat-same">={diff.stats.unchanged}</span>
            </span>
          )}
          <Button
            size="small"
            icon={
              inputsCollapsed ? (
                <ChevronDown size={14} strokeWidth={1.8} />
              ) : (
                <ChevronUp size={14} strokeWidth={1.8} />
              )
            }
            onClick={() => setInputsCollapsed((prev) => !prev)}
          >
            {inputsCollapsed ? "展开输入" : "收起输入"}
          </Button>
          <Button
            size="small"
            icon={<ArrowLeftRight size={14} strokeWidth={1.8} />}
            disabled={!hasContent}
            onClick={swapSides}
          >
            交换
          </Button>
          <Button
            size="small"
            icon={<Trash2 size={14} strokeWidth={1.8} />}
            disabled={!hasContent}
            onClick={clearAll}
          >
            清空
          </Button>
        </div>
      </div>

      {!inputsCollapsed && (
        <div className="diff-inputs">
          <section className="code-pane" aria-label="原文本">
            <header className="code-pane-head">
              <span className="code-pane-title">
                原文本{leftName ? ` · ${leftName}` : ""}
              </span>
              <div className="diff-pane-actions">
                <span className="code-pane-meta">
                  {splitLines(leftText).length} 行
                </span>
                <Button
                  size="small"
                  type="text"
                  icon={<FolderOpen size={13} strokeWidth={1.8} />}
                  onClick={() => leftFileRef.current?.click()}
                >
                  打开
                </Button>
              </div>
            </header>
            <div className="diff-input-body">
              <Input.TextArea
                className="code-input"
                value={leftText}
                spellCheck={false}
                placeholder="粘贴或打开原文本"
                onChange={(event) => {
                  setLeftText(event.target.value);
                  setLeftName("");
                }}
              />
            </div>
          </section>

          <section className="code-pane" aria-label="新文本">
            <header className="code-pane-head">
              <span className="code-pane-title">
                新文本{rightName ? ` · ${rightName}` : ""}
              </span>
              <div className="diff-pane-actions">
                <span className="code-pane-meta">
                  {splitLines(rightText).length} 行
                </span>
                <Button
                  size="small"
                  type="text"
                  icon={<FolderOpen size={13} strokeWidth={1.8} />}
                  onClick={() => rightFileRef.current?.click()}
                >
                  打开
                </Button>
              </div>
            </header>
            <div className="diff-input-body">
              <Input.TextArea
                className="code-input"
                value={rightText}
                spellCheck={false}
                placeholder="粘贴或打开新文本"
                onChange={(event) => {
                  setRightText(event.target.value);
                  setRightName("");
                }}
              />
            </div>
          </section>
        </div>
      )}

      <section className="diff-result-card" aria-label="对比结果">
        <header className="code-pane-head">
          <span className="code-pane-title">对比结果</span>
          <span className="code-pane-meta">
            {!hasContent
              ? "等待输入"
              : hasChanges
                ? `新增 ${diff.stats.added} 行 · 删除 ${diff.stats.removed} 行`
                : "内容完全一致"}
          </span>
        </header>

        <div className="diff-scroll">
          {!hasContent ? (
            <div className="code-empty">
              <GitCompare size={28} strokeWidth={1.4} />
              <span>输入或打开两段文本查看差异</span>
            </div>
          ) : viewMode === "split" ? (
            splitItems.length === 0 ? (
              <div className="code-empty">
                <span>两段文本没有差异</span>
              </div>
            ) : (
              <div className={`diff-table${wrap ? " is-wrap" : ""}`}>
                {splitItems.map((item, idx) =>
                  item.kind === "fold" ? (
                    <div className="diff-fold" key={`fold-${idx}`}>
                      已折叠 {item.hiddenCount} 行相同内容
                    </div>
                  ) : (
                    <div className="diff-split-row" key={`s-${idx}`}>
                      <span
                        className={`diff-ln${
                          item.leftKind === "remove"
                            ? " is-remove"
                            : item.leftKind === "empty"
                              ? " is-empty"
                              : ""
                        }`}
                      >
                        {item.leftLine ?? ""}
                      </span>
                      <span
                        className={`diff-cell${
                          item.leftKind === "remove"
                            ? " is-remove"
                            : item.leftKind === "empty"
                              ? " is-empty"
                              : ""
                        }`}
                      >
                        {item.leftKind === "empty"
                          ? " "
                          : item.leftKind === "remove"
                            ? renderSpans(item.leftText, item.leftSpans, "del")
                            : item.leftText || " "}
                      </span>
                      <span
                        className={`diff-ln is-right${
                          item.rightKind === "add"
                            ? " is-add"
                            : item.rightKind === "empty"
                              ? " is-empty"
                              : ""
                        }`}
                      >
                        {item.rightLine ?? ""}
                      </span>
                      <span
                        className={`diff-cell${
                          item.rightKind === "add"
                            ? " is-add"
                            : item.rightKind === "empty"
                              ? " is-empty"
                              : ""
                        }`}
                      >
                        {item.rightKind === "empty"
                          ? " "
                          : item.rightKind === "add"
                            ? renderSpans(item.rightText, item.rightSpans, "add")
                            : item.rightText || " "}
                      </span>
                    </div>
                  ),
                )}
              </div>
            )
          ) : unifiedItems.length === 0 ? (
            <div className="code-empty">
              <span>两段文本没有差异</span>
            </div>
          ) : (
            <div className={`diff-table${wrap ? " is-wrap" : ""}`}>
              {unifiedItems.map((item, idx) =>
                item.kind === "fold" ? (
                  <div className="diff-fold" key={`fold-${idx}`}>
                    已折叠 {item.hiddenCount} 行相同内容
                  </div>
                ) : (
                  <div className="diff-unified-row" key={`u-${idx}`}>
                    <span
                      className={`diff-ln${
                        item.lineKind === "remove"
                          ? " is-remove"
                          : item.lineKind === "add"
                            ? " is-add"
                            : ""
                      }`}
                    >
                      {item.leftLine ?? ""}
                    </span>
                    <span
                      className={`diff-ln${
                        item.lineKind === "remove"
                          ? " is-remove"
                          : item.lineKind === "add"
                            ? " is-add"
                            : ""
                      }`}
                    >
                      {item.rightLine ?? ""}
                    </span>
                    <span
                      className={`diff-sign${
                        item.lineKind === "remove"
                          ? " is-remove"
                          : item.lineKind === "add"
                            ? " is-add"
                            : ""
                      }`}
                    >
                      {item.lineKind === "add"
                        ? "+"
                        : item.lineKind === "remove"
                          ? "-"
                          : " "}
                    </span>
                    <span
                      className={`diff-cell${
                        item.lineKind === "remove"
                          ? " is-remove"
                          : item.lineKind === "add"
                            ? " is-add"
                            : ""
                      }`}
                    >
                      {item.lineKind === "add"
                        ? renderSpans(item.text, item.spans, "add")
                        : item.lineKind === "remove"
                          ? renderSpans(item.text, item.spans, "del")
                          : item.text || " "}
                    </span>
                  </div>
                ),
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
