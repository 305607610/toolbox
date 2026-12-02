import { useEffect, useMemo, useState } from "react";
import {
  App as AntdApp,
  Button,
  InputNumber,
  Slider,
  Switch,
  Tooltip,
} from "antd";
import {
  ArrowLeft,
  Check,
  Copy,
  KeyRound,
  RefreshCw,
} from "lucide-react";
import { useToolBack } from "../hooks/useToolBack";
import "../styles/studio.css";
import "../styles/password.css";

type SetKey = "upper" | "lower" | "digits" | "symbols";

interface CharsetDef {
  key: SetKey;
  label: string;
  preview: string;
  chars: string;
}

const CHARSETS: CharsetDef[] = [
  {
    key: "upper",
    label: "大写字母",
    preview: "A–Z",
    chars: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  },
  {
    key: "lower",
    label: "小写字母",
    preview: "a–z",
    chars: "abcdefghijklmnopqrstuvwxyz",
  },
  {
    key: "digits",
    label: "数字",
    preview: "0–9",
    chars: "0123456789",
  },
  {
    key: "symbols",
    label: "特殊符号",
    preview: "!@#",
    chars: "!@#$%^&*()-_=+[]{};:,.?/~|",
  },
];

const AMBIGUOUS_CHARS = new Set("0O1lI|");

const MIN_LENGTH = 4;
const MAX_LENGTH = 64;
const DEFAULT_LENGTH = 12;
const PRESET_LENGTHS = [8, 12, 16, 24];

const DEFAULT_SETS: Record<SetKey, boolean> = {
  upper: true,
  lower: true,
  digits: true,
  symbols: true,
};

/** Returns a cryptographically random integer in [0, max), without modulo bias. */
function randomIndex(max: number): number {
  if (max <= 1) return 0;
  const limit = Math.floor(0x100000000 / max) * max;
  const buffer = new Uint32Array(1);
  let value = 0;
  do {
    crypto.getRandomValues(buffer);
    value = buffer[0];
  } while (value >= limit);
  return value % max;
}

function randomChar(pool: string): string {
  return pool[randomIndex(pool.length)];
}

function shuffle<T>(items: T[]): T[] {
  for (let index = items.length - 1; index > 0; index -= 1) {
    const swap = randomIndex(index + 1);
    [items[index], items[swap]] = [items[swap], items[index]];
  }
  return items;
}

function poolsFor(
  sets: Record<SetKey, boolean>,
  excludeAmbiguous: boolean,
): string[] {
  return CHARSETS.filter((set) => sets[set.key]).map((set) =>
    excludeAmbiguous
      ? [...set.chars].filter((char) => !AMBIGUOUS_CHARS.has(char)).join("")
      : set.chars,
  );
}

function generatePassword(
  length: number,
  sets: Record<SetKey, boolean>,
  excludeAmbiguous: boolean,
): string {
  const pools = poolsFor(sets, excludeAmbiguous).filter(Boolean);
  if (!pools.length) return "";

  const target = Math.max(MIN_LENGTH, Math.min(MAX_LENGTH, length));
  // Guarantee at least one character from every enabled set, then fill the rest.
  const chars = pools.map((pool) => randomChar(pool));
  const all = pools.join("");
  while (chars.length < target) {
    chars.push(randomChar(all));
  }
  return shuffle(chars.slice(0, target)).join("");
}

function entropyBits(
  length: number,
  sets: Record<SetKey, boolean>,
  excludeAmbiguous: boolean,
): number {
  const poolSize = poolsFor(sets, excludeAmbiguous).join("").length;
  if (!poolSize) return 0;
  return Math.round(length * Math.log2(poolSize));
}

const STRENGTH_LEVELS = [
  { key: "weak", label: "弱", min: 0 },
  { key: "fair", label: "一般", min: 45 },
  { key: "strong", label: "强", min: 65 },
  { key: "great", label: "极强", min: 90 },
] as const;

function strengthOf(bits: number) {
  let level = 0;
  STRENGTH_LEVELS.forEach((item, index) => {
    if (bits >= item.min) level = index;
  });
  return { level, ...STRENGTH_LEVELS[level] };
}

function charClass(char: string): string {
  if (/[0-9]/.test(char)) return "password-char-digit";
  if (/[a-zA-Z]/.test(char)) return "password-char-letter";
  return "password-char-symbol";
}

export default function PasswordTool() {
  const goBack = useToolBack();
  const { message } = AntdApp.useApp();

  const [length, setLength] = useState(DEFAULT_LENGTH);
  const [sets, setSets] = useState<Record<SetKey, boolean>>(DEFAULT_SETS);
  const [excludeAmbiguous, setExcludeAmbiguous] = useState(false);
  const [password, setPassword] = useState(() =>
    generatePassword(DEFAULT_LENGTH, DEFAULT_SETS, false),
  );
  const [justCopied, setJustCopied] = useState(false);

  // Any option change produces a fresh password of the new shape.
  useEffect(() => {
    setPassword(generatePassword(length, sets, excludeAmbiguous));
  }, [length, sets, excludeAmbiguous]);

  useEffect(() => {
    if (!justCopied) return;
    const timer = window.setTimeout(() => setJustCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [justCopied]);

  const enabledCount = CHARSETS.filter((set) => sets[set.key]).length;
  const bits = useMemo(
    () => entropyBits(length, sets, excludeAmbiguous),
    [length, sets, excludeAmbiguous],
  );
  const strength = strengthOf(bits);

  const toggleSet = (key: SetKey, checked: boolean) => {
    if (!checked && enabledCount === 1) {
      message.warning("至少保留一种字符类型");
      return;
    }
    setSets((previous) => ({ ...previous, [key]: checked }));
  };

  const regenerate = () => {
    setPassword(generatePassword(length, sets, excludeAmbiguous));
  };

  const copyPassword = async () => {
    if (!password) return;
    try {
      await navigator.clipboard.writeText(password);
      setJustCopied(true);
      message.success("密码已复制到剪贴板");
    } catch {
      message.error("复制失败，请手动选择密码文本");
    }
  };

  return (
    <div className="tool-page studio-page password-page">
      <h1 className="visually-hidden">随机密码生成器</h1>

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

      <section className="password-hero" aria-label="生成的密码">
        <div className="password-hero-head">
          <span className="password-hero-label">
            <KeyRound size={15} strokeWidth={1.9} />
            生成结果
          </span>
          <span className={`password-strength is-${strength.key}`}>
            <span className="password-strength-bars" aria-hidden="true">
              {STRENGTH_LEVELS.map((item, index) => (
                <i
                  key={item.key}
                  className={index <= strength.level ? "is-on" : undefined}
                />
              ))}
            </span>
            {strength.label}
          </span>
        </div>

        <div className="password-output" aria-live="polite">
          {password ? (
            [...password].map((char, index) => (
              <span key={`${char}-${index}`} className={charClass(char)}>
                {char}
              </span>
            ))
          ) : (
            <span className="password-output-empty">请至少启用一种字符类型</span>
          )}
        </div>

        <div className="password-hero-foot">
          <span className="password-entropy">
            {length} 位 · 约 {bits} 位熵
          </span>
          <div className="password-actions">
            <Tooltip title="在当前设置下重新生成">
              <Button
                icon={<RefreshCw size={15} strokeWidth={1.9} />}
                onClick={regenerate}
              >
                重新生成
              </Button>
            </Tooltip>
            <Button
              type="primary"
              icon={
                justCopied ? (
                  <Check size={15} strokeWidth={2} />
                ) : (
                  <Copy size={15} strokeWidth={1.9} />
                )
              }
              onClick={copyPassword}
              disabled={!password}
            >
              {justCopied ? "已复制" : "复制密码"}
            </Button>
          </div>
        </div>
      </section>

      <div className="password-grid">
        <section className="password-card">
          <header className="password-card-head">
            <h2 className="password-card-title">密码长度</h2>
            <span className="password-card-meta">{length} 位</span>
          </header>
          <div className="password-card-body">
            <Slider
              min={MIN_LENGTH}
              max={MAX_LENGTH}
              value={length}
              onChange={(value) => setLength(value)}
              tooltip={{ formatter: (value) => `${value} 位` }}
              aria-label="密码长度"
            />
            <div className="password-length-row">
              <InputNumber
                min={MIN_LENGTH}
                max={MAX_LENGTH}
                value={length}
                onChange={(value) =>
                  setLength(
                    Math.max(
                      MIN_LENGTH,
                      Math.min(MAX_LENGTH, Number(value) || DEFAULT_LENGTH),
                    ),
                  )
                }
                aria-label="密码长度数值"
              />
              <div className="password-presets">
                {PRESET_LENGTHS.map((preset) => (
                  <Button
                    key={preset}
                    size="small"
                    type={length === preset ? "primary" : "default"}
                    onClick={() => setLength(preset)}
                  >
                    {preset}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section className="password-card">
          <header className="password-card-head">
            <h2 className="password-card-title">字符集</h2>
            <span className="password-card-meta">
              已启用 {enabledCount} / {CHARSETS.length}
            </span>
          </header>
          <div className="password-card-body is-compact">
            {CHARSETS.map((set) => (
              <label key={set.key} className="password-option">
                <span className="password-option-preview" aria-hidden="true">
                  {set.preview}
                </span>
                <span className="password-option-text">
                  <span className="password-option-label">{set.label}</span>
                </span>
                <Switch
                  size="small"
                  checked={sets[set.key]}
                  onChange={(checked) => toggleSet(set.key, checked)}
                  aria-label={set.label}
                />
              </label>
            ))}
            <label className="password-option is-flat">
              <span className="password-option-text">
                <span className="password-option-label">
                  排除易混淆字符
                  <span className="password-option-note">0 O 1 l I |</span>
                </span>
              </span>
              <Switch
                size="small"
                checked={excludeAmbiguous}
                onChange={setExcludeAmbiguous}
                aria-label="排除易混淆字符"
              />
            </label>
          </div>
        </section>
      </div>
    </div>
  );
}