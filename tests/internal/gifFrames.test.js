import { describe, expect, it } from "vitest";
import {
  isGifHeader,
  normalizeGifDelay,
  readGifFrames,
} from "../../src/internal/gifFrames.js";
import { encodeGif } from "../support/gifEncoder.js";

const RED = [255, 0, 0];
const GREEN = [0, 255, 0];
const BLUE = [0, 0, 255];
// Index 0 is the transparent color where a frame sets one.
const PALETTE = [[0, 0, 0], RED, GREEN, BLUE];
const LETTERS = new Map([
  ["255,0,0", "R"],
  ["0,255,0", "G"],
  ["0,0,255", "B"],
]);

// One letter per pixel, "." for transparent, rows split by "/".
const drawPixels = ({ pixels }, width) => {
  const letters = [];
  for (let offset = 0; offset < pixels.length; offset += 4) {
    letters.push(
      pixels[offset + 3] === 0
        ? "."
        : (LETTERS.get(`${pixels.slice(offset, offset + 3)}`) ?? "?"),
    );
  }
  const rows = [];
  for (let start = 0; start < letters.length; start += width) {
    rows.push(letters.slice(start, start + width).join(""));
  }
  return rows.join("/");
};

const readAll = (bytes) => {
  const gif = readGifFrames(bytes.buffer);
  return {
    ...gif,
    pictures: [...gif.frames()].map((frame) => drawPixels(frame, gif.width)),
    delays: [...gif.frames()].map((frame) => frame.delay),
  };
};

// A 3 × 2 red frame, then smaller frames that each use one disposal.
const createDisposalGif = () =>
  encodeGif({
    width: 3,
    height: 2,
    palette: PALETTE,
    frames: [
      { width: 3, height: 2, indexes: [1, 1, 1, 1, 1, 1], delay: 4 },
      // Its transparent pixel shows the red under it; afterwards its area
      // is cleared.
      {
        left: 1,
        width: 2,
        height: 1,
        indexes: [2, 0],
        delay: 8,
        disposal: 2,
        transparentIndex: 0,
      },
      // Afterwards the picture goes back to what it was before this frame.
      { top: 1, width: 1, height: 1, indexes: [3], delay: 0, disposal: 3 },
      { left: 2, top: 1, width: 1, height: 1, indexes: [2], delay: 1 },
    ],
  });

describe("readGifFrames", () => {
  it("shows each frame as the full picture a browser shows", () => {
    const gif = readAll(createDisposalGif());

    expect(gif).toMatchObject({ width: 3, height: 2, frameCount: 4 });
    expect(gif.pictures).toEqual([
      "RRR/RRR",
      // Only the green pixel replaces red; the transparent one keeps it.
      "RGR/RRR",
      // The previous frame's area was cleared to transparent.
      "R../BRR",
      // The blue pixel went with the frame that drew it.
      "R../RRG",
    ]);
  });

  it("plays delays of 10 ms or less as 100 ms, as browsers do", () => {
    expect(readAll(createDisposalGif()).delays).toEqual([40, 80, 100, 100]);
    expect(normalizeGifDelay(undefined)).toBe(100);
    expect(normalizeGifDelay(20)).toBe(20);
  });

  it("leaves out the parts of a frame outside the picture", () => {
    const gif = readAll(
      encodeGif({
        width: 2,
        height: 2,
        palette: PALETTE,
        frames: [
          { left: 1, top: 1, width: 2, height: 2, indexes: [3, 2, 2, 2] },
        ],
      }),
    );

    expect(gif.pictures).toEqual(["../.B"]);
  });

  it("refuses a file that is not a GIF it can read", () => {
    expect(() =>
      readGifFrames(new TextEncoder().encode("GIF89a").buffer),
    ).toThrow();
    expect(() =>
      readGifFrames(
        encodeGif({ width: 2, height: 1, palette: PALETTE, frames: [] }).buffer,
      ),
    ).toThrow("The GIF has no frames.");
  });

  it("refuses a GIF larger than the area allowed before making any frame", () => {
    const bytes = encodeGif({
      width: 3,
      height: 2,
      palette: PALETTE,
      frames: [{ width: 1, height: 1, indexes: [1] }],
    });

    expect(() => readGifFrames(bytes.buffer, { maxArea: 5 })).toThrow(
      "The GIF is too large: 3 × 2.",
    );
    expect(readGifFrames(bytes.buffer, { maxArea: 6 }).frameCount).toBe(1);
  });
});

describe("isGifHeader", () => {
  it("knows GIF files by their first bytes", () => {
    const encoder = new TextEncoder();
    expect(isGifHeader(encoder.encode("GIF89a"))).toBe(true);
    expect(isGifHeader(encoder.encode("GIF87a"))).toBe(true);
    expect(isGifHeader(encoder.encode("GIF8"))).toBe(false);
    expect(isGifHeader(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 13, 10))).toBe(
      false,
    );
  });
});
