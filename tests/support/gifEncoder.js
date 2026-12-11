// Writes small GIF files for tests, with each frame's area, disposal, delay
// and transparency set exactly. The image data is uncompressed LZW: a clear
// code before the code table can grow past the first code size.
//
// `palette` is up to 256 `[r, g, b]` colors. Each frame is `{ left, top,
// width, height, indexes, delay, disposal, transparentIndex }`, with `indexes`
// the palette index of each pixel, row by row, and `delay` in hundredths of a
// second.

const pushWord = (bytes, value) => {
  bytes.push(value & 0xff, (value >> 8) & 0xff);
};

const encodeImageData = (indexes, minCodeSize) => {
  const clearCode = 1 << minCodeSize;
  const endCode = clearCode + 1;
  const codeSize = minCodeSize + 1;
  // Short runs keep the code table well below the next code size, even for
  // decoders that widen codes one entry early.
  const runLength = Math.max(1, clearCode - 3);
  const codes = [];
  indexes.forEach((index, position) => {
    if (position % runLength === 0) {
      codes.push(clearCode);
    }
    codes.push(index);
  });
  codes.push(endCode);

  const data = [];
  let buffer = 0;
  let bufferSize = 0;
  for (const code of codes) {
    buffer |= code << bufferSize;
    bufferSize += codeSize;
    while (bufferSize >= 8) {
      data.push(buffer & 0xff);
      buffer >>= 8;
      bufferSize -= 8;
    }
  }
  if (bufferSize > 0) {
    data.push(buffer & 0xff);
  }

  const bytes = [minCodeSize];
  for (let start = 0; start < data.length; start += 255) {
    const block = data.slice(start, start + 255);
    bytes.push(block.length, ...block);
  }
  bytes.push(0);
  return bytes;
};

export const encodeGif = ({ width, height, palette, frames, loop = 0 }) => {
  let sizeBits = 1;
  while (1 << sizeBits < palette.length) {
    sizeBits += 1;
  }
  const tableSize = 1 << sizeBits;
  const minCodeSize = Math.max(2, sizeBits);

  const bytes = [...new TextEncoder().encode("GIF89a")];
  pushWord(bytes, width);
  pushWord(bytes, height);
  bytes.push(0x80 | 0x70 | (sizeBits - 1), 0, 0);
  for (let index = 0; index < tableSize; index += 1) {
    bytes.push(...(palette[index] ?? [0, 0, 0]));
  }

  bytes.push(0x21, 0xff, 0x0b, ...new TextEncoder().encode("NETSCAPE2.0"));
  bytes.push(0x03, 0x01);
  pushWord(bytes, loop);
  bytes.push(0x00);

  for (const frame of frames) {
    const hasTransparency = frame.transparentIndex !== undefined;
    bytes.push(0x21, 0xf9, 0x04);
    bytes.push(((frame.disposal ?? 0) << 2) | (hasTransparency ? 1 : 0));
    pushWord(bytes, frame.delay ?? 0);
    bytes.push(hasTransparency ? frame.transparentIndex : 0, 0x00);

    bytes.push(0x2c);
    pushWord(bytes, frame.left ?? 0);
    pushWord(bytes, frame.top ?? 0);
    pushWord(bytes, frame.width);
    pushWord(bytes, frame.height);
    bytes.push(0x00);
    bytes.push(...encodeImageData(frame.indexes, minCodeSize));
  }

  bytes.push(0x3b);
  return new Uint8Array(bytes);
};
