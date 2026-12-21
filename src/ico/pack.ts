export function packIco(
  frames: { size: number; pngBytes: Uint8Array }[],
): Uint8Array {
  const sorted = [...frames].sort((a, b) => a.size - b.size);
  const headerSize = 6;
  const entrySize = 16;
  const dirSize = headerSize + entrySize * sorted.length;
  const totalBytes = sorted.reduce(
    (sum, frame) => sum + frame.pngBytes.length,
    dirSize,
  );

  const buffer = new ArrayBuffer(totalBytes);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  view.setUint16(0, 0, true);
  view.setUint16(2, 1, true);
  view.setUint16(4, sorted.length, true);

  let offset = dirSize;
  sorted.forEach((frame, index) => {
    const entryOffset = headerSize + index * entrySize;
    const dim = frame.size >= 256 ? 0 : frame.size;
    view.setUint8(entryOffset, dim);
    view.setUint8(entryOffset + 1, dim);
    view.setUint8(entryOffset + 2, 0);
    view.setUint8(entryOffset + 3, 0);
    view.setUint16(entryOffset + 4, 1, true);
    view.setUint16(entryOffset + 6, 32, true);
    view.setUint32(entryOffset + 8, frame.pngBytes.length, true);
    view.setUint32(entryOffset + 12, offset, true);

    bytes.set(frame.pngBytes, offset);
    offset += frame.pngBytes.length;
  });

  return bytes;
}
