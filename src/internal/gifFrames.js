import { decompressFrame, parseGIF } from "gifuct-js";

// Turns an animated GIF into the full pictures a browser shows while playing
// it, one per GIF frame, with how long each one shows.

// Browsers play a delay of 10 ms or less, or none, as 100 ms.
const SHORT_GIF_DELAY_MS = 10;
const SHORT_GIF_DELAY_PLAYED_MS = 100;

// What happens to a frame's area before the next frame is drawn.
const DISPOSE_TO_BACKGROUND = 2;
const DISPOSE_TO_PREVIOUS = 3;

// GIF files start with "GIF87a" or "GIF89a".
export const isGifHeader = (bytes) =>
  bytes.length >= 6 &&
  bytes[0] === 0x47 &&
  bytes[1] === 0x49 &&
  bytes[2] === 0x46 &&
  bytes[3] === 0x38 &&
  (bytes[4] === 0x37 || bytes[4] === 0x39) &&
  bytes[5] === 0x61;

export const normalizeGifDelay = (delay) =>
  delay > SHORT_GIF_DELAY_MS ? delay : SHORT_GIF_DELAY_PLAYED_MS;

// Draws one GIF frame's own area onto the picture so far. Transparent pixels
// leave what is under them, as in a browser.
const drawFrame = ({ pixels, width, height, frame }) => {
  const { left, top, width: frameWidth, height: frameHeight } = frame.dims;
  const colors = frame.colorTable ?? [];
  const startX = Math.max(0, left);
  const startY = Math.max(0, top);
  const endX = Math.min(width, left + frameWidth);
  const endY = Math.min(height, top + frameHeight);

  for (let y = startY; y < endY; y += 1) {
    for (let x = startX; x < endX; x += 1) {
      const colorIndex = frame.pixels[(y - top) * frameWidth + (x - left)];
      const color = colors[colorIndex];
      if (colorIndex === frame.transparentIndex || !color) {
        continue;
      }

      const offset = (y * width + x) * 4;
      pixels[offset] = color[0];
      pixels[offset + 1] = color[1];
      pixels[offset + 2] = color[2];
      pixels[offset + 3] = 255;
    }
  }

  return { startX, startY, endX, endY };
};

const clearArea = ({ pixels, width, area }) => {
  for (let y = area.startY; y < area.endY; y += 1) {
    pixels.fill(0, (y * width + area.startX) * 4, (y * width + area.endX) * 4);
  }
};

// Reads the GIF in `buffer`. `frames()` makes the pictures one at a time,
// each `{ pixels, delay }` with `pixels` in RGBA, so a long GIF is never held
// in memory all at once. Throws when the file is not a GIF it can read.
export const readGifFrames = (buffer, { maxArea = Infinity } = {}) => {
  const gif = parseGIF(buffer);
  const width = gif.lsd?.width ?? 0;
  const height = gif.lsd?.height ?? 0;
  const sources = (gif.frames ?? []).filter((frame) => frame.image);
  if (!(width > 0 && height > 0) || sources.length === 0) {
    throw new Error("The GIF has no frames.");
  }
  if (width * height > maxArea) {
    throw new Error(`The GIF is too large: ${width} × ${height}.`);
  }

  return {
    width,
    height,
    frameCount: sources.length,
    *frames() {
      const pixels = new Uint8ClampedArray(width * height * 4);
      for (const source of sources) {
        const frame = decompressFrame(source, gif.gct, false);
        const previous =
          frame.disposalType === DISPOSE_TO_PREVIOUS
            ? pixels.slice()
            : undefined;
        const area = drawFrame({ pixels, width, height, frame });

        yield { pixels: pixels.slice(), delay: normalizeGifDelay(frame.delay) };

        if (frame.disposalType === DISPOSE_TO_BACKGROUND) {
          clearArea({ pixels, width, area });
        } else if (previous) {
          pixels.set(previous);
        }
      }
    },
  };
};
