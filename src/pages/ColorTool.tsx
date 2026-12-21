import { useMemo, useState } from "react";
import { App as AntdApp, Button, Input } from "antd";
import { ArrowLeft, Copy } from "lucide-react";
import { useToolBack } from "../hooks/useToolBack";
import {
  colorFormats,
  formatCmyk,
  formatHsl,
  formatHsv,
  formatRgb,
  hexToRgb,
  parseColor,
  type Rgb,
} from "../color/color";
import "../styles/color.css";

const INITIAL = "#2563EB";
const INITIAL_RGB: Rgb = { r: 37, g: 99, b: 235 };

export default function ColorTool() {
  const goBack = useToolBack();
  const { message } = AntdApp.useApp();

  const [text, setText] = useState(INITIAL);
  const [rgb, setRgb] = useState<Rgb>(INITIAL_RGB);
  const [invalid, setInvalid] = useState(false);

  const formats = useMemo(() => colorFormats(rgb), [rgb]);
  const rows = useMemo(
    () => [
      { key: "RGB", value: formatRgb(formats.rgb) },
      { key: "HSL", value: formatHsl(formats.hsl) },
      { key: "HSV", value: formatHsv(formats.hsv) },
      { key: "CMYK", value: formatCmyk(formats.cmyk) },
    ],
    [formats],
  );

  const changeText = (value: string) => {
    setText(value);
    const next = parseColor(value);
    if (next) {
      setRgb(next);
      setInvalid(false);
    } else {
      setInvalid(true);
    }
  };

  const pickColor = (value: string) => {
    const next = hexToRgb(value);
    if (!next) return;
    setText(value.toUpperCase());
    setRgb(next);
    setInvalid(false);
  };

  const copy = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      message.success(`已复制 ${label}`);
    } catch {
      message.error("复制失败，请手动选择文本复制");
    }
  };

  return (
    <div className="tool-page color-page">
      <h1 className="visually-hidden">颜色转换</h1>

      <div className="color-topbar">
        <Button
          type="text"
          className="back-btn"
          icon={<ArrowLeft size={16} strokeWidth={1.8} />}
          onClick={goBack}
        >
          返回工作台
        </Button>
      </div>

      <div className="color-wrap">
        <section className="color-card" aria-label="颜色转换">
          <div className="color-top">
            <label
              className={`color-swatch${invalid ? " is-invalid" : ""}`}
              style={{ backgroundColor: formats.hex }}
              aria-label="打开取色器"
            >
              <input
                type="color"
                value={formats.hex}
                aria-label="选择颜色"
                onChange={(event) => pickColor(event.target.value)}
              />
            </label>

            <div className="color-input-area">
              <label className="color-label" htmlFor="color-value">
                颜色
              </label>
              <div className="color-input-line">
                <Input
                  id="color-value"
                  size="large"
                  allowClear
                  value={text}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder="#2563EB / rgb() / hsl()"
                  status={invalid ? "error" : undefined}
                  aria-label="颜色值"
                  onChange={(event) => changeText(event.target.value)}
                />
                <Button
                  type="text"
                  icon={<Copy size={16} strokeWidth={1.8} />}
                  aria-label="复制 HEX"
                  title="复制 HEX"
                  onClick={() => void copy("HEX", formats.hex)}
                />
              </div>
            </div>
          </div>

          {invalid && (
            <p className="color-error" role="alert">
              {text.trim() ? "无法识别这个颜色值" : "请输入颜色值"}
            </p>
          )}

          <div className="color-list">
            {rows.map((row) => (
              <div className="color-row" key={row.key}>
                <span className="color-row-label">{row.key}</span>
                <span className="color-row-value">{row.value}</span>
                <Button
                  type="text"
                  size="small"
                  icon={<Copy size={14} strokeWidth={1.8} />}
                  aria-label={`复制 ${row.key}`}
                  title={`复制 ${row.key}`}
                  onClick={() => void copy(row.key, row.value)}
                />
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
