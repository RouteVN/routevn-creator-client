import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const MAX_TEXTURE_SIZE = 3379;

const createCanvas = ({ limit = 4096 } = {}) => {
  const canvas = { lost: false };
  const context = {
    MAX_TEXTURE_SIZE,
    isContextLost: () => canvas.lost,
    // A lost context answers every question with null.
    getParameter: (name) =>
      name === MAX_TEXTURE_SIZE && !canvas.lost ? limit : null,
  };
  canvas.getContext = (type) => (type === "webgl2" ? context : undefined);
  return canvas;
};

describe("the device's image size limit", () => {
  let getMaxTextureSize;

  beforeEach(async () => {
    vi.resetModules();
    ({ getMaxTextureSize } = await import(
      "../../src/deps/clients/web/imageTexture.js"
    ));
  });

  afterEach(() => vi.resetModules());

  it("stays known while the graphics context is lost", () => {
    const canvas = createCanvas();
    expect(getMaxTextureSize(canvas)).toBe(4096);
    canvas.lost = true;
    expect(getMaxTextureSize(canvas)).toBe(4096);
  });

  it("is unknown when the context was lost before it was read", () => {
    const canvas = createCanvas();
    canvas.lost = true;
    expect(() => getMaxTextureSize(canvas)).toThrow(
      "Unable to determine the device image size limit.",
    );
  });
});
