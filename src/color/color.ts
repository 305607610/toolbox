export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export interface Hsl {
  h: number;
  s: number;
  l: number;
}

export interface Hsv {
  h: number;
  s: number;
  v: number;
}

export interface Cmyk {
  c: number;
  m: number;
  y: number;
  k: number;
}

export interface ColorFormats {
  hex: string;
  rgb: Rgb;
  hsl: Hsl;
  hsv: Hsv;
  cmyk: Cmyk;
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

const round = (value: number) => Math.round(value);

export function hexToRgb(value: string): Rgb | null {
  const trimmed = value.trim();
  const hasHash = trimmed.startsWith("#");
  const raw = hasHash ? trimmed.slice(1) : trimmed;
  if (hasHash && /^[0-9a-f]{3}$/i.test(raw)) {
    return {
      r: parseInt(raw[0] + raw[0], 16),
      g: parseInt(raw[1] + raw[1], 16),
      b: parseInt(raw[2] + raw[2], 16),
    };
  }
  if (/^[0-9a-f]{6}$/i.test(raw)) {
    return {
      r: parseInt(raw.slice(0, 2), 16),
      g: parseInt(raw.slice(2, 4), 16),
      b: parseInt(raw.slice(4, 6), 16),
    };
  }
  return null;
}

export function rgbToHex(rgb: Rgb): string {
  return (
    "#" +
    [rgb.r, rgb.g, rgb.b]
      .map((component) => clamp(round(component), 0, 255).toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase()
  );
}

export function rgbToHsl(rgb: Rgb): Hsl {
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (delta !== 0) {
    s = delta / (1 - Math.abs(2 * l - 1));
    if (max === r) h = 60 * (((g - b) / delta) % 6);
    else if (max === g) h = 60 * ((b - r) / delta + 2);
    else h = 60 * ((r - g) / delta + 4);
  }
  if (h < 0) h += 360;
  return {
    h: round(h) % 360,
    s: clamp(round(s * 100), 0, 100),
    l: clamp(round(l * 100), 0, 100),
  };
}

export function hslToRgb(hsl: Hsl): Rgb {
  const h = ((hsl.h % 360) + 360) % 360;
  const s = clamp(hsl.s, 0, 100) / 100;
  const l = clamp(hsl.l, 0, 100) / 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return {
    r: clamp(round((r + m) * 255), 0, 255),
    g: clamp(round((g + m) * 255), 0, 255),
    b: clamp(round((b + m) * 255), 0, 255),
  };
}

export function rgbToHsv(rgb: Rgb): Hsv {
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  let h = 0;
  if (delta !== 0) {
    if (max === r) h = 60 * (((g - b) / delta) % 6);
    else if (max === g) h = 60 * ((b - r) / delta + 2);
    else h = 60 * ((r - g) / delta + 4);
  }
  if (h < 0) h += 360;
  return {
    h: round(h) % 360,
    s: clamp(round(max === 0 ? 0 : (delta / max) * 100), 0, 100),
    v: clamp(round(max * 100), 0, 100),
  };
}

export function hsvToRgb(hsv: Hsv): Rgb {
  const h = ((hsv.h % 360) + 360) % 360;
  const s = clamp(hsv.s, 0, 100) / 100;
  const v = clamp(hsv.v, 0, 100) / 100;
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return {
    r: clamp(round((r + m) * 255), 0, 255),
    g: clamp(round((g + m) * 255), 0, 255),
    b: clamp(round((b + m) * 255), 0, 255),
  };
}

export function rgbToCmyk(rgb: Rgb): Cmyk {
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const k = 1 - Math.max(r, g, b);
  if (k >= 1) return { c: 0, m: 0, y: 0, k: 100 };
  return {
    c: clamp(round(((1 - r - k) / (1 - k)) * 100), 0, 100),
    m: clamp(round(((1 - g - k) / (1 - k)) * 100), 0, 100),
    y: clamp(round(((1 - b - k) / (1 - k)) * 100), 0, 100),
    k: clamp(round(k * 100), 0, 100),
  };
}

export function cmykToRgb(cmyk: Cmyk): Rgb {
  const c = clamp(cmyk.c, 0, 100) / 100;
  const m = clamp(cmyk.m, 0, 100) / 100;
  const y = clamp(cmyk.y, 0, 100) / 100;
  const k = clamp(cmyk.k, 0, 100) / 100;
  return {
    r: clamp(round(255 * (1 - c) * (1 - k)), 0, 255),
    g: clamp(round(255 * (1 - m) * (1 - k)), 0, 255),
    b: clamp(round(255 * (1 - y) * (1 - k)), 0, 255),
  };
}

interface Token {
  value: number;
  percent: boolean;
}

function tokenize(body: string): Token[] | null {
  const parts = body.split(/[\s,/]+/).filter(Boolean);
  const tokens: Token[] = [];
  for (const part of parts) {
    const percent = part.endsWith("%");
    const number = Number(percent ? part.slice(0, -1) : part);
    if (!Number.isFinite(number)) return null;
    tokens.push({ value: number, percent });
  }
  return tokens;
}

function readAlpha(token: Token | undefined): boolean {
  if (!token) return true;
  return token.percent ? token.value >= 100 : token.value >= 1;
}

/**
 * Reads HEX (#RGB / #RRGGBB), rgb()/rgba(), hsl()/hsla(), hsv()/hsb(), cmyk()
 * and bare `r, g, b` lists. Opaque colors only; a transparent alpha is
 * rejected because every output format here is opaque.
 */
export function parseColor(value: string): Rgb | null {
  const raw = value.trim();
  if (!raw) return null;

  const hex = hexToRgb(raw);
  if (hex) return hex;

  let name = "";
  let body = raw;
  const call = /^([a-z]+)\s*\((.*)\)\s*$/i.exec(raw);
  if (call) {
    name = call[1].toLowerCase();
    body = call[2];
  } else if (/[()]/.test(raw)) {
    return null;
  }

  const tokens = tokenize(body);
  if (!tokens || tokens.length < 3) return null;

  if (name === "" && tokens.length === 3) {
    name = tokens.some((token) => token.percent) ? "hsl" : "rgb";
  }
  if (name === "" && tokens.length === 4 && tokens.some((token) => token.percent)) {
    name = "cmyk";
  }

  if (name === "rgb" || name === "rgba") {
    if (tokens.length === 4 && name === "rgba") {
      if (!readAlpha(tokens[3])) return null;
    } else if (tokens.length !== 3) {
      return null;
    }
    const [r, g, b] = tokens;
    const component = (token: Token) =>
      clamp(round(token.percent ? (token.value / 100) * 255 : token.value), 0, 255);
    return { r: component(r), g: component(g), b: component(b) };
  }

  if (name === "hsl" || name === "hsla") {
    if (tokens.length === 4 && name === "hsla") {
      if (!readAlpha(tokens[3])) return null;
    } else if (tokens.length !== 3) {
      return null;
    }
    return hslToRgb({
      h: tokens[0].value,
      s: tokens[1].value,
      l: tokens[2].value,
    });
  }

  if (name === "hsv" || name === "hsb" || name === "hsva" || name === "hsba") {
    if (tokens.length === 4 && (name === "hsva" || name === "hsba")) {
      if (!readAlpha(tokens[3])) return null;
    } else if (tokens.length !== 3) {
      return null;
    }
    return hsvToRgb({
      h: tokens[0].value,
      s: tokens[1].value,
      v: tokens[2].value,
    });
  }

  if (name === "cmyk") {
    if (tokens.length !== 4) return null;
    const values = tokens.map((token) => token.value);
    const asPercent = tokens.some((token) => token.percent) ||
      values.some((value) => value > 1);
    const toPercent = (value: number) => (asPercent ? value : value * 100);
    return cmykToRgb({
      c: toPercent(values[0]),
      m: toPercent(values[1]),
      y: toPercent(values[2]),
      k: toPercent(values[3]),
    });
  }

  return null;
}

export function colorFormats(rgb: Rgb): ColorFormats {
  return {
    hex: rgbToHex(rgb),
    rgb,
    hsl: rgbToHsl(rgb),
    hsv: rgbToHsv(rgb),
    cmyk: rgbToCmyk(rgb),
  };
}

export function formatRgb(rgb: Rgb): string {
  return `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`;
}

export function formatHsl(hsl: Hsl): string {
  return `hsl(${hsl.h}, ${hsl.s}%, ${hsl.l}%)`;
}

export function formatHsv(hsv: Hsv): string {
  return `hsv(${hsv.h}, ${hsv.s}%, ${hsv.v}%)`;
}

export function formatCmyk(cmyk: Cmyk): string {
  return `cmyk(${cmyk.c}%, ${cmyk.m}%, ${cmyk.y}%, ${cmyk.k}%)`;
}
