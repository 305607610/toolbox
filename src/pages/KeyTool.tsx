import { useEffect, useMemo, useState } from "react";
import {
  App as AntdApp,
  Button,
  Input,
  InputNumber,
  Segmented,
  Select,
  Tooltip,
} from "antd";
import {
  ArrowLeft,
  Copy,
  Fingerprint,
  KeySquare,
  RefreshCw,
} from "lucide-react";
import { useToolBack } from "../hooks/useToolBack";
import "../styles/studio.css";
import "../styles/keygen.css";

type Mode = "secret" | "identifier";
type Encoding = "hex" | "base64" | "base64url" | "base62";
type CopyFormat = "raw" | "env" | "json" | "yaml";
type IdType = "uuid4" | "uuid7" | "ulid" | "nanoid" | "objectid";
type NanoAlphabet = "default" | "alnum" | "lower" | "digits";

const MIN_BITS = 64;
const MAX_BITS = 1024;
const DEFAULT_BITS = 256;
const BIT_PRESETS = [128, 256, 512];

const MIN_COUNT = 1;
const MAX_COUNT = 100;

const BASE62 =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

const ENCODINGS: { label: string; value: Encoding }[] = [
  { label: "Hex", value: "hex" },
  { label: "Base64", value: "base64" },
  { label: "Base64URL", value: "base64url" },
  { label: "Base62", value: "base62" },
];

const COPY_FORMATS: { label: string; value: CopyFormat }[] = [
  { label: "纯文本", value: "raw" },
  { label: ".env", value: "env" },
  { label: "JSON", value: "json" },
  { label: "YAML", value: "yaml" },
];

const ID_TYPES: { label: string; value: IdType; hint: string }[] = [
  { label: "UUID v4", value: "uuid4", hint: "完全随机，最通用" },
  { label: "UUID v7", value: "uuid7", hint: "按时间有序，适合数据库主键" },
  { label: "ULID", value: "ulid", hint: "26 位，可按字典序排序" },
  { label: "NanoID", value: "nanoid", hint: "更短、URL 安全" },
  { label: "ObjectId", value: "objectid", hint: "MongoDB 24 位十六进制" },
];

const NANO_ALPHABETS: { label: string; value: NanoAlphabet; chars: string }[] = [
  {
    label: "默认（URL 安全）",
    value: "default",
    chars: "useandom-26T198340PX75pxJACKVERYMINDBUSHWOLF_GQZbfghjklqvwyzrict",
  },
  {
    label: "字母 + 数字",
    value: "alnum",
    chars: "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz",
  },
  {
    label: "小写 + 数字",
    value: "lower",
    chars: "0123456789abcdefghijklmnopqrstuvwxyz",
  },
  { label: "纯数字", value: "digits", chars: "0123456789" },
];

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

const bytesToHex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

const bytesToBase64 = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes));

const bytesToBase64Url = (bytes: Uint8Array) =>
  bytesToBase64(bytes)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

function randomChars(alphabet: string, length: number): string {
  let result = "";
  for (let index = 0; index < length; index += 1) {
    result += alphabet[randomIndex(alphabet.length)];
  }
  return result;
}

function generateSecret(bits: number, encoding: Encoding): string {
  if (encoding === "base62") {
    // Same entropy budget, expressed in the 62-character alphabet.
    return randomChars(BASE62, Math.ceil(bits / Math.log2(BASE62.length)));
  }
  const bytes = new Uint8Array(Math.ceil(bits / 8));
  crypto.getRandomValues(bytes);
  if (encoding === "hex") return bytesToHex(bytes);
  if (encoding === "base64") return bytesToBase64(bytes);
  return bytesToBase64Url(bytes);
}

function uuidV7(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const time = Date.now();
  bytes[0] = Math.floor(time / 2 ** 40) & 0xff;
  bytes[1] = Math.floor(time / 2 ** 32) & 0xff;
  bytes[2] = Math.floor(time / 2 ** 24) & 0xff;
  bytes[3] = Math.floor(time / 2 ** 16) & 0xff;
  bytes[4] = Math.floor(time / 2 ** 8) & 0xff;
  bytes[5] = time & 0xff;
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytesToHex(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function encodeTime(time: number, length: number): string {
  let result = "";
  let value = time;
  for (let index = 0; index < length; index += 1) {
    result = CROCKFORD[value % 32] + result;
    value = Math.floor(value / 32);
  }
  return result;
}

function ulid(): string {
  return encodeTime(Date.now(), 10) + randomChars(CROCKFORD, 16);
}

let objectIdCounter = Math.floor(Math.random() * 0x1000000);

function objectId(): string {
  const time = Math.floor(Date.now() / 1000)
    .toString(16)
    .padStart(8, "0");
  const random = new Uint8Array(5);
  crypto.getRandomValues(random);
  objectIdCounter = (objectIdCounter + 1) % 0x1000000;
  return `${time}${bytesToHex(random)}${objectIdCounter.toString(16).padStart(6, "0")}`;
}

function nanoId(length: number, alphabet: NanoAlphabet): string {
  const chars =
    NANO_ALPHABETS.find((item) => item.value === alphabet)?.chars ??
    NANO_ALPHABETS[0].chars;
  return randomChars(chars, length);
}

function generateIdentifiers(
  type: IdType,
  count: number,
  nanoLength: number,
  nanoAlphabet: NanoAlphabet,
): string[] {
  return Array.from({ length: count }, () => {
    switch (type) {
      case "uuid4":
        return crypto.randomUUID();
      case "uuid7":
        return uuidV7();
      case "ulid":
        return ulid();
      case "nanoid":
        return nanoId(nanoLength, nanoAlphabet);
      case "objectid":
        return objectId();
    }
  });
}

function formatSecret(
  value: string,
  format: CopyFormat,
): string {
  if (format === "env") return `SECRET=${value}`;
  if (format === "json") return JSON.stringify({ secret: value }, null, 2);
  if (format === "yaml") return `secret: ${value}`;
  return value;
}

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

export default function KeyTool() {
  const goBack = useToolBack();
  const { message } = AntdApp.useApp();

  const [mode, setMode] = useState<Mode>("secret");

  // Random key state.
  const [bits, setBits] = useState(DEFAULT_BITS);
  const [encoding, setEncoding] = useState<Encoding>("hex");
  const [prefix, setPrefix] = useState("");
  const [copyFormat, setCopyFormat] = useState<CopyFormat>("raw");
  const [secret, setSecret] = useState(() =>
    generateSecret(DEFAULT_BITS, "hex"),
  );

  // Identifier state.
  const [idType, setIdType] = useState<IdType>("uuid4");
  const [idCount, setIdCount] = useState(5);
  const [nanoLength, setNanoLength] = useState(21);
  const [nanoAlphabet, setNanoAlphabet] = useState<NanoAlphabet>("default");
  const [identifiers, setIdentifiers] = useState(() =>
    generateIdentifiers("uuid4", 5, 21, "default"),
  );

  useEffect(() => {
    setSecret(generateSecret(bits, encoding));
  }, [bits, encoding]);

  useEffect(() => {
    setIdentifiers(
      generateIdentifiers(idType, idCount, nanoLength, nanoAlphabet),
    );
  }, [idType, idCount, nanoLength, nanoAlphabet]);

  const secretValue = `${prefix}${secret}`;
  const secretPreview = useMemo(
    () => formatSecret(secretValue, copyFormat),
    [secretValue, copyFormat],
  );

  const regenerateSecret = () => {
    setSecret(generateSecret(bits, encoding));
  };

  const copySecret = async () => {
    try {
      await navigator.clipboard.writeText(secretPreview);
      message.success("已复制");
    } catch {
      message.error("复制失败，请手动选择文本");
    }
  };

  const regenerateIdentifiers = () => {
    setIdentifiers(
      generateIdentifiers(idType, idCount, nanoLength, nanoAlphabet),
    );
  };

  const copyIdentifier = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      message.success("已复制");
    } catch {
      message.error("复制失败，请手动选择文本");
    }
  };

  const copyAllIdentifiers = async () => {
    try {
      await navigator.clipboard.writeText(identifiers.join("\n"));
      message.success(`已复制 ${identifiers.length} 条`);
    } catch {
      message.error("复制失败，请手动选择文本");
    }
  };

  return (
    <div className="tool-page studio-page keygen-page">
      <h1 className="visually-hidden">密钥生成</h1>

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

      <div className="keygen-modes">
        <Segmented
          value={mode}
          onChange={(value) => setMode(value as Mode)}
          options={[
            {
              value: "secret",
              label: (
                <span className="keygen-mode-label">
                  <KeySquare size={14} strokeWidth={1.9} />
                  随机密钥
                </span>
              ),
            },
            {
              value: "identifier",
              label: (
                <span className="keygen-mode-label">
                  <Fingerprint size={14} strokeWidth={1.9} />
                  批量标识符
                </span>
              ),
            },
          ]}
        />
      </div>

      {mode === "secret" ? (
        <>
          <section className="keygen-hero" aria-label="生成的密钥">
            <div className="keygen-hero-head">
              <span className="keygen-label">生成结果</span>
              <span className="keygen-chip">
                {ENCODINGS.find((item) => item.value === encoding)?.label}
              </span>
            </div>

            <div className="keygen-output" aria-live="polite">
              {prefix ? <span className="keygen-prefix">{prefix}</span> : null}
              {secret}
            </div>

            <div className="keygen-hero-foot">
              <span className="keygen-meta">
                {bits} 位 · ≈{Math.ceil(bits / 8)} 字节 · {secret.length} 字符
              </span>
              <div className="keygen-actions">
                <Select
                  size="small"
                  className="keygen-format"
                  value={copyFormat}
                  options={COPY_FORMATS}
                  onChange={(value) => setCopyFormat(value)}
                  aria-label="复制格式"
                />
                <Button
                  icon={<RefreshCw size={15} strokeWidth={1.9} />}
                  onClick={regenerateSecret}
                >
                  重新生成
                </Button>
                <Button
                  type="primary"
                  icon={<Copy size={15} strokeWidth={1.9} />}
                  onClick={copySecret}
                >
                  复制
                </Button>
              </div>
            </div>
          </section>

          <section className="keygen-settings">
            <div className="keygen-row">
              <span className="keygen-row-label">密钥长度</span>
              <div className="keygen-row-control">
                <div className="keygen-presets">
                  {BIT_PRESETS.map((preset) => (
                    <Button
                      key={preset}
                      size="small"
                      type={bits === preset ? "primary" : "default"}
                      onClick={() => setBits(preset)}
                    >
                      {preset} 位
                    </Button>
                  ))}
                </div>
                <InputNumber
                  min={MIN_BITS}
                  max={MAX_BITS}
                  step={8}
                  value={bits}
                  onChange={(value) =>
                    setBits(clamp(Number(value) || DEFAULT_BITS, MIN_BITS, MAX_BITS))
                  }
                  addonAfter="位"
                  aria-label="密钥位数"
                />
              </div>
            </div>

            <div className="keygen-row">
              <span className="keygen-row-label">输出编码</span>
              <div className="keygen-row-control">
                <Segmented
                  value={encoding}
                  onChange={(value) => setEncoding(value as Encoding)}
                  options={ENCODINGS}
                />
              </div>
            </div>

            <div className="keygen-row">
              <span className="keygen-row-label">前缀</span>
              <div className="keygen-row-control">
                <Input
                  className="keygen-prefix-input"
                  value={prefix}
                  onChange={(event) => setPrefix(event.target.value)}
                  placeholder="可选，例如 sk_live_"
                  aria-label="密钥前缀"
                />
              </div>
            </div>
          </section>
        </>
      ) : (
        <>
          <section className="keygen-settings">
            <div className="keygen-row">
              <span className="keygen-row-label">类型</span>
              <div className="keygen-row-control">
                <Select
                  className="keygen-id-type"
                  value={idType}
                  options={ID_TYPES}
                  onChange={(value) => setIdType(value)}
                  aria-label="标识符类型"
                />
                <span className="keygen-hint">
                  {ID_TYPES.find((item) => item.value === idType)?.hint}
                </span>
              </div>
            </div>

            <div className="keygen-row">
              <span className="keygen-row-label">数量</span>
              <div className="keygen-row-control">
                <div className="keygen-presets">
                  {[1, 10, 50].map((preset) => (
                    <Button
                      key={preset}
                      size="small"
                      type={idCount === preset ? "primary" : "default"}
                      onClick={() => setIdCount(preset)}
                    >
                      {preset}
                    </Button>
                  ))}
                </div>
                <InputNumber
                  min={MIN_COUNT}
                  max={MAX_COUNT}
                  value={idCount}
                  onChange={(value) =>
                    setIdCount(clamp(Number(value) || 1, MIN_COUNT, MAX_COUNT))
                  }
                  addonAfter="条"
                  aria-label="生成数量"
                />
              </div>
            </div>

            {idType === "nanoid" ? (
              <>
                <div className="keygen-row">
                  <span className="keygen-row-label">NanoID 长度</span>
                  <div className="keygen-row-control">
                    <InputNumber
                      min={4}
                      max={64}
                      value={nanoLength}
                      onChange={(value) =>
                        setNanoLength(clamp(Number(value) || 21, 4, 64))
                      }
                      addonAfter="字符"
                      aria-label="NanoID 长度"
                    />
                  </div>
                </div>
                <div className="keygen-row">
                  <span className="keygen-row-label">字母表</span>
                  <div className="keygen-row-control">
                    <Select
                      className="keygen-id-type"
                      value={nanoAlphabet}
                      options={NANO_ALPHABETS.map(({ label, value }) => ({
                        label,
                        value,
                      }))}
                      onChange={(value) => setNanoAlphabet(value)}
                      aria-label="NanoID 字母表"
                    />
                  </div>
                </div>
              </>
            ) : null}
          </section>

          <section className="keygen-results">
            <header className="keygen-results-head">
              <span className="keygen-results-title">
                生成结果
                <span className="keygen-results-count">
                  {identifiers.length} 条
                </span>
              </span>
              <div className="keygen-actions">
                <Button
                  icon={<RefreshCw size={15} strokeWidth={1.9} />}
                  onClick={regenerateIdentifiers}
                >
                  重新生成
                </Button>
                <Button
                  type="primary"
                  icon={<Copy size={15} strokeWidth={1.9} />}
                  onClick={copyAllIdentifiers}
                >
                  全部复制
                </Button>
              </div>
            </header>
            <div className="keygen-id-list">
              {identifiers.map((value, index) => (
                <div className="keygen-id-row" key={`${value}-${index}`}>
                  <span className="keygen-id-index">{index + 1}</span>
                  <code className="keygen-id-value">{value}</code>
                  <Tooltip title="复制这一条">
                    <Button
                      type="text"
                      size="small"
                      className="keygen-id-copy"
                      icon={<Copy size={14} strokeWidth={1.9} />}
                      onClick={() => copyIdentifier(value)}
                      aria-label={`复制第 ${index + 1} 条`}
                    />
                  </Tooltip>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}