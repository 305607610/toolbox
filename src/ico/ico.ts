import { canvasToBlob, decodeImage, isSupportedRaster, makeCanvas } from "../image/io";
export { packIco } from "./pack";

export const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256] as const;
export type IcoSize = (typeof ICO_SIZES)[number];

export const DEFAULT_ICO_SIZES: IcoSize[] = [16, 32, 48, 64, 128, 256];

export interface IcoOptions {
  fit: "contain" | "cover";
  paddingPercent: number;
  radiusPercent: number;
  background: string | null;
}

export interface DecodedIcoSource {
  source: CanvasImageSource;
  width: number;
  height: number;
  isVector: boolean;
  cleanup: () => void;
}

export interface IcoFrame {
  size: IcoSize;
  pngBytes: Uint8Array;
  blob: Blob;
}

export const isSvgFile = (file: File) =>
  /\.svg$/i.test(file.name) || file.type === "image/svg+xml";

export const isSupportedIcoSource = (file: File) =>
  isSupportedRaster(file) || isSvgFile(file);

export async function decodeIcoSource(file: File): Promise<DecodedIcoSource> {
  if (isSvgFile(file)) {
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.decoding = "async";
      image.src = url;
      await image.decode();
      const width = Math.max(1, image.naturalWidth || 512);
      const height = Math.max(1, image.naturalHeight || 512);
      return {
        source: image,
        width,
        height,
        isVector: true,
        cleanup: () => URL.revokeObjectURL(url),
      };
    } catch (error) {
      URL.revokeObjectURL(url);
      throw error;
    }
  }

  const bitmap = await decodeImage(file);
  return {
    source: bitmap,
    width: bitmap.width,
    height: bitmap.height,
    isVector: false,
    cleanup: () => bitmap.close(),
  };
}

function downscaleRaster(
  source: CanvasImageSource,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  dw: number,
  dh: number,
): HTMLCanvasElement {
  let currentSource: CanvasImageSource = source;
  let currW = sw;
  let currH = sh;
  let currX = sx;
  let currY = sy;

  while (currW > dw * 2 && currH > dh * 2) {
    const nextW = Math.max(dw, Math.round(currW / 2));
    const nextH = Math.max(dh, Math.round(currH / 2));
    const step = makeCanvas(nextW, nextH);
    const ctx = step.getContext("2d");
    if (!ctx) break;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(currentSource, currX, currY, currW, currH, 0, 0, nextW, nextH);
    currentSource = step;
    currX = 0;
    currY = 0;
    currW = nextW;
    currH = nextH;
  }

  const finalCanvas = makeCanvas(dw, dh);
  const ctx = finalCanvas.getContext("2d");
  if (ctx) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(currentSource, currX, currY, currW, currH, 0, 0, dw, dh);
  }
  return finalCanvas;
}

function clipRoundedRect(
  ctx: CanvasRenderingContext2D,
  size: number,
  radiusPx: number,
) {
  if (radiusPx <= 0) return;
  const r = Math.min(size / 2, radiusPx);
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(0, 0, size, size, r);
  } else {
    ctx.moveTo(r, 0);
    ctx.arcTo(size, 0, size, size, r);
    ctx.arcTo(size, size, 0, size, r);
    ctx.arcTo(0, size, 0, 0, r);
    ctx.arcTo(0, 0, size, 0, r);
    ctx.closePath();
  }
  ctx.clip();
}

export async function renderIcoFrame(
  decoded: DecodedIcoSource,
  size: IcoSize,
  options: IcoOptions,
): Promise<IcoFrame> {
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建画布");

  ctx.save();
  if (options.radiusPercent > 0) {
    clipRoundedRect(ctx, size, (size * options.radiusPercent) / 100);
  }
  if (options.background) {
    ctx.fillStyle = options.background;
    ctx.fillRect(0, 0, size, size);
  }

  const pad = Math.min(
    Math.floor((size - 2) / 2),
    Math.round((size * options.paddingPercent) / 100),
  );
  const inner = Math.max(1, size - pad * 2);

  const srcW = decoded.width;
  const srcH = decoded.height;

  let sx = 0;
  let sy = 0;
  let sw = srcW;
  let sh = srcH;
  let dx = pad;
  let dy = pad;
  let dw = inner;
  let dh = inner;

  if (options.fit === "cover") {
    const scale = Math.max(inner / srcW, inner / srcH);
    sw = inner / scale;
    sh = inner / scale;
    sx = (srcW - sw) / 2;
    sy = (srcH - sh) / 2;
  } else {
    const scale = Math.min(inner / srcW, inner / srcH);
    dw = Math.max(1, Math.round(srcW * scale));
    dh = Math.max(1, Math.round(srcH * scale));
    dx = Math.round((size - dw) / 2);
    dy = Math.round((size - dh) / 2);
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  if (!decoded.isVector && (sw > dw * 2 || sh > dh * 2)) {
    const scaled = downscaleRaster(decoded.source, sx, sy, sw, sh, dw, dh);
    ctx.drawImage(scaled, dx, dy, dw, dh);
  } else {
    ctx.drawImage(decoded.source, sx, sy, sw, sh, dx, dy, dw, dh);
  }
  ctx.restore();

  const blob = await canvasToBlob(canvas, "png");
  const pngBytes = new Uint8Array(await blob.arrayBuffer());
  return { size, pngBytes, blob };
}
