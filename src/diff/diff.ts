export interface DiffSpan {
  text: string;
  changed: boolean;
}

export interface SplitDiffRow {
  kind: "row";
  leftLine: number | null;
  leftText: string;
  leftKind: "same" | "remove" | "empty";
  leftSpans?: DiffSpan[];
  rightLine: number | null;
  rightText: string;
  rightKind: "same" | "add" | "empty";
  rightSpans?: DiffSpan[];
}

export interface FoldDiffRow {
  kind: "fold";
  hiddenCount: number;
}

export type SplitRenderItem = SplitDiffRow | FoldDiffRow;

export interface UnifiedDiffRow {
  kind: "row";
  lineKind: "same" | "remove" | "add";
  leftLine: number | null;
  rightLine: number | null;
  text: string;
  spans?: DiffSpan[];
}

export type UnifiedRenderItem = UnifiedDiffRow | FoldDiffRow;

export interface DiffStats {
  added: number;
  removed: number;
  unchanged: number;
}

export interface DiffOptions {
  ignoreWhitespace: boolean;
  ignoreCase: boolean;
}

export interface DiffResult {
  splitRows: SplitDiffRow[];
  unifiedRows: UnifiedDiffRow[];
  stats: DiffStats;
}

type Op =
  | { type: "equal"; leftIndex: number; rightIndex: number }
  | { type: "remove"; leftIndex: number }
  | { type: "add"; rightIndex: number };

const MAX_MYERS_EDIT_DISTANCE = 2000;
const CONTEXT_LINES = 3;

export function splitLines(text: string): string[] {
  if (!text) return [];
  return text.split(/\r?\n/);
}

function normalizeLine(line: string, options: DiffOptions): string {
  let result = line;
  if (options.ignoreWhitespace) {
    result = result.trim().replace(/\s+/g, " ");
  }
  if (options.ignoreCase) {
    result = result.toLowerCase();
  }
  return result;
}

function myersOps(leftKeys: string[], rightKeys: string[]): Op[] {
  const n = leftKeys.length;
  const m = rightKeys.length;

  let prefix = 0;
  while (prefix < n && prefix < m && leftKeys[prefix] === rightKeys[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < n - prefix &&
    suffix < m - prefix &&
    leftKeys[n - 1 - suffix] === rightKeys[m - 1 - suffix]
  ) {
    suffix += 1;
  }

  const ops: Op[] = [];
  for (let i = 0; i < prefix; i += 1) {
    ops.push({ type: "equal", leftIndex: i, rightIndex: i });
  }

  const midN = n - prefix - suffix;
  const midM = m - prefix - suffix;

  if (midN === 0) {
    for (let j = 0; j < midM; j += 1) {
      ops.push({ type: "add", rightIndex: prefix + j });
    }
  } else if (midM === 0) {
    for (let i = 0; i < midN; i += 1) {
      ops.push({ type: "remove", leftIndex: prefix + i });
    }
  } else {
    const midOps = myersMiddle(
      leftKeys,
      rightKeys,
      prefix,
      midN,
      prefix,
      midM,
    );
    ops.push(...midOps);
  }

  for (let i = 0; i < suffix; i += 1) {
    ops.push({
      type: "equal",
      leftIndex: n - suffix + i,
      rightIndex: m - suffix + i,
    });
  }

  return ops;
}

function myersMiddle(
  leftKeys: string[],
  rightKeys: string[],
  leftStart: number,
  n: number,
  rightStart: number,
  m: number,
): Op[] {
  const max = Math.min(n + m, MAX_MYERS_EDIT_DISTANCE);
  const offset = max;
  const v = new Int32Array(2 * max + 1);
  v.fill(-1);
  v[offset + 1] = 0;

  const trace: Int32Array[] = [];

  for (let d = 0; d <= max; d += 1) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) {
        x = v[offset + k + 1];
      } else {
        x = v[offset + k - 1] + 1;
      }
      let y = x - k;
      while (
        x < n &&
        y < m &&
        leftKeys[leftStart + x] === rightKeys[rightStart + y]
      ) {
        x += 1;
        y += 1;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        const result: Op[] = [];
        let curX = n;
        let curY = m;
        for (let step = d; step > 0; step -= 1) {
          const prevV = trace[step];
          const curK = curX - curY;
          let prevK: number;
          if (
            curK === -step ||
            (curK !== step && prevV[offset + curK - 1] < prevV[offset + curK + 1])
          ) {
            prevK = curK + 1;
          } else {
            prevK = curK - 1;
          }
          const prevX = prevV[offset + prevK];
          const prevY = prevX - prevK;

          while (curX > prevX && curY > prevY) {
            curX -= 1;
            curY -= 1;
            result.push({
              type: "equal",
              leftIndex: leftStart + curX,
              rightIndex: rightStart + curY,
            });
          }

          if (curX > prevX) {
            curX -= 1;
            result.push({ type: "remove", leftIndex: leftStart + curX });
          } else if (curY > prevY) {
            curY -= 1;
            result.push({ type: "add", rightIndex: rightStart + curY });
          }
        }
        while (curX > 0 && curY > 0) {
          curX -= 1;
          curY -= 1;
          result.push({
            type: "equal",
            leftIndex: leftStart + curX,
            rightIndex: rightStart + curY,
          });
        }
        result.reverse();
        return result;
      }
    }
  }

  // Fallback for extremely large edit distances
  const fallback: Op[] = [];
  for (let i = 0; i < n; i += 1) {
    fallback.push({ type: "remove", leftIndex: leftStart + i });
  }
  for (let j = 0; j < m; j += 1) {
    fallback.push({ type: "add", rightIndex: rightStart + j });
  }
  return fallback;
}

function tokenizeInline(line: string): string[] {
  return line.match(/[A-Za-z0-9_]+|\s+|./gu) ?? [];
}

function mergeSpans(spans: DiffSpan[]): DiffSpan[] {
  const merged: DiffSpan[] = [];
  for (const span of spans) {
    if (!span.text) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.changed === span.changed) {
      prev.text += span.text;
    } else {
      merged.push({ ...span });
    }
  }
  return merged;
}

export function computeInlineSpans(
  leftLine: string,
  rightLine: string,
): { leftSpans: DiffSpan[]; rightSpans: DiffSpan[] } {
  const leftTokens = tokenizeInline(leftLine);
  const rightTokens = tokenizeInline(rightLine);

  if (leftTokens.length + rightTokens.length > 600) {
    return {
      leftSpans: [{ text: leftLine, changed: true }],
      rightSpans: [{ text: rightLine, changed: true }],
    };
  }

  const ops = myersOps(leftTokens, rightTokens);
  const leftSpans: DiffSpan[] = [];
  const rightSpans: DiffSpan[] = [];

  for (const op of ops) {
    if (op.type === "equal") {
      leftSpans.push({ text: leftTokens[op.leftIndex], changed: false });
      rightSpans.push({ text: rightTokens[op.rightIndex], changed: false });
    } else if (op.type === "remove") {
      leftSpans.push({ text: leftTokens[op.leftIndex], changed: true });
    } else {
      rightSpans.push({ text: rightTokens[op.rightIndex], changed: true });
    }
  }

  return {
    leftSpans: mergeSpans(leftSpans),
    rightSpans: mergeSpans(rightSpans),
  };
}

export function computeDiff(
  leftText: string,
  rightText: string,
  options: DiffOptions,
): DiffResult {
  const leftLines = splitLines(leftText);
  const rightLines = splitLines(rightText);

  const leftKeys = leftLines.map((line) => normalizeLine(line, options));
  const rightKeys = rightLines.map((line) => normalizeLine(line, options));

  const ops = myersOps(leftKeys, rightKeys);

  const splitRows: SplitDiffRow[] = [];
  const unifiedRows: UnifiedDiffRow[] = [];
  let added = 0;
  let removed = 0;
  let unchanged = 0;

  let index = 0;
  while (index < ops.length) {
    const op = ops[index];
    if (op.type === "equal") {
      unchanged += 1;
      const leftTextValue = leftLines[op.leftIndex];
      const rightTextValue = rightLines[op.rightIndex];
      splitRows.push({
        kind: "row",
        leftLine: op.leftIndex + 1,
        leftText: leftTextValue,
        leftKind: "same",
        rightLine: op.rightIndex + 1,
        rightText: rightTextValue,
        rightKind: "same",
      });
      unifiedRows.push({
        kind: "row",
        lineKind: "same",
        leftLine: op.leftIndex + 1,
        rightLine: op.rightIndex + 1,
        text: rightTextValue,
      });
      index += 1;
      continue;
    }

    const removes: number[] = [];
    const adds: number[] = [];
    while (index < ops.length && ops[index].type !== "equal") {
      const current = ops[index];
      if (current.type === "remove") {
        removes.push(current.leftIndex);
        removed += 1;
      } else if (current.type === "add") {
        adds.push(current.rightIndex);
        added += 1;
      }
      index += 1;
    }

    const pairCount = Math.min(removes.length, adds.length);
    const maxCount = Math.max(removes.length, adds.length);
    const pairedLeftSpans: (DiffSpan[] | undefined)[] = [];
    const pairedRightSpans: (DiffSpan[] | undefined)[] = [];

    for (let i = 0; i < pairCount; i += 1) {
      const { leftSpans, rightSpans } = computeInlineSpans(
        leftLines[removes[i]],
        rightLines[adds[i]],
      );
      pairedLeftSpans[i] = leftSpans;
      pairedRightSpans[i] = rightSpans;
    }

    for (let i = 0; i < maxCount; i += 1) {
      const hasLeft = i < removes.length;
      const hasRight = i < adds.length;
      splitRows.push({
        kind: "row",
        leftLine: hasLeft ? removes[i] + 1 : null,
        leftText: hasLeft ? leftLines[removes[i]] : "",
        leftKind: hasLeft ? "remove" : "empty",
        leftSpans: hasLeft ? pairedLeftSpans[i] : undefined,
        rightLine: hasRight ? adds[i] + 1 : null,
        rightText: hasRight ? rightLines[adds[i]] : "",
        rightKind: hasRight ? "add" : "empty",
        rightSpans: hasRight ? pairedRightSpans[i] : undefined,
      });
    }

    for (let i = 0; i < removes.length; i += 1) {
      unifiedRows.push({
        kind: "row",
        lineKind: "remove",
        leftLine: removes[i] + 1,
        rightLine: null,
        text: leftLines[removes[i]],
        spans: pairedLeftSpans[i],
      });
    }
    for (let i = 0; i < adds.length; i += 1) {
      unifiedRows.push({
        kind: "row",
        lineKind: "add",
        leftLine: null,
        rightLine: adds[i] + 1,
        text: rightLines[adds[i]],
        spans: pairedRightSpans[i],
      });
    }
  }

  return {
    splitRows,
    unifiedRows,
    stats: { added, removed, unchanged },
  };
}

export function foldUnchangedRows<T extends { kind: "row" }>(
  rows: T[],
  isUnchanged: (row: T) => boolean,
  onlyChanges: boolean,
): (T | FoldDiffRow)[] {
  if (!onlyChanges) return rows;
  if (rows.length === 0) return [];

  const keep = new Uint8Array(rows.length);
  for (let i = 0; i < rows.length; i += 1) {
    if (!isUnchanged(rows[i])) {
      const start = Math.max(0, i - CONTEXT_LINES);
      const end = Math.min(rows.length - 1, i + CONTEXT_LINES);
      for (let j = start; j <= end; j += 1) {
        keep[j] = 1;
      }
    }
  }

  const out: (T | FoldDiffRow)[] = [];
  let hidden = 0;
  for (let i = 0; i < rows.length; i += 1) {
    if (keep[i]) {
      if (hidden > 0) {
        out.push({ kind: "fold", hiddenCount: hidden });
        hidden = 0;
      }
      out.push(rows[i]);
    } else {
      hidden += 1;
    }
  }
  if (hidden > 0) {
    out.push({ kind: "fold", hiddenCount: hidden });
  }
  return out;
}
