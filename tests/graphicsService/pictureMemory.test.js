import { describe, expect, it } from "vitest";

import { createPictureMemory } from "../../src/deps/services/shared/pictureMemory.js";

const PICTURES = ["a", "b", "c", "d"];
const isPicture = (key) => PICTURES.includes(key);
const sizesOf = (...keys) => new Map(keys.map((key) => [key, 10]));
const stateOf = (src, animations = []) => ({
  elements: [
    { id: "root", type: "container", children: [{ id: "picture", src }] },
  ],
  animations,
});

describe("picture memory", () => {
  it("frees nothing while everything loaded fits", () => {
    const memory = createPictureMemory({ limitBytes: 30 });
    expect(memory.selectFreeable(sizesOf("a", "b", "c"))).toEqual([]);
  });

  it("frees those used longest ago, only until the rest fits", () => {
    const memory = createPictureMemory({ limitBytes: 20 });
    for (const key of ["b", "a", "c", "d"]) {
      memory.setNeeded("editor", [key]);
    }
    memory.setNeeded("editor", []);
    expect(memory.selectFreeable(sizesOf(...PICTURES))).toEqual(["b", "a"]);
  });

  it("keeps what any owner needs, even past the limit", () => {
    const memory = createPictureMemory({ limitBytes: 10 });
    memory.setNeeded("scene", ["a", "b"]);
    memory.setNeeded("click", ["b", "c"]);
    expect(memory.selectFreeable(sizesOf(...PICTURES))).toEqual(["d"]);

    memory.setNeeded("scene", []);
    expect(memory.selectFreeable(sizesOf("a", "b", "c"))).toEqual(["a"]);
  });

  it("tells whether any owner still needs a picture", () => {
    const memory = createPictureMemory({ limitBytes: 0 });
    memory.setNeeded("scene", ["a"]);
    memory.setNeeded("click", ["a", "b"]);
    memory.setNeeded("scene", ["c"]);
    expect(PICTURES.map(memory.isNeeded)).toEqual([true, true, true, false]);

    memory.setNeeded("click", []);
    expect(PICTURES.map(memory.isNeeded)).toEqual([false, false, true, false]);
  });

  it("keeps the files of the pictures freed last, up to a limit", () => {
    const memory = createPictureMemory({ limitBytes: 0 });
    const megabytes = (count) => ({
      buffer: new ArrayBuffer(count * 1024 * 1024),
      type: "image/png",
    });
    const keptSizes = () =>
      PICTURES.map(
        (key) => memory.getFreedSource(key)?.buffer.byteLength / 1024 / 1024,
      );
    memory.keepFreedSource("a", megabytes(12));
    memory.keepFreedSource("b", megabytes(12));
    memory.keepFreedSource("a", megabytes(12));
    expect(keptSizes()).toEqual([12, 12, NaN, NaN]);

    memory.keepFreedSource("c", megabytes(12));
    expect(keptSizes()).toEqual([12, NaN, 12, NaN]);

    memory.keepFreedSource("d", megabytes(33));
    expect(keptSizes()).toEqual([NaN, NaN, NaN, NaN]);
  });

  it("keeps what the canvas shows, in any field of its state", () => {
    const memory = createPictureMemory({ limitBytes: 0 });
    memory.stateDrawn(
      {
        elements: [{ id: "slider", thumbSrc: "a", hover: { src: "b" } }],
        animations: [{ id: "wipe", mask: { texture: "c" } }],
      },
      isPicture,
    );
    expect(memory.selectFreeable(sizesOf(...PICTURES))).toEqual(["d"]);
  });

  it("keeps the picture an animation can still draw until the state completes", () => {
    const memory = createPictureMemory({ limitBytes: 0 });
    memory.stateDrawn(stateOf("a"), isPicture);
    memory.stateCompleted(isPicture);
    memory.stateDrawn(
      stateOf("b", [{ id: "fade", type: "transition", playback: {} }]),
      isPicture,
    );
    expect(memory.selectFreeable(sizesOf("a", "b"))).toEqual([]);

    memory.stateCompleted(isPicture);
    expect(memory.selectFreeable(sizesOf("a", "b"))).toEqual(["a"]);
  });

  it.each([{ continuity: "persistent" }, { loop: true }])(
    "does not take a state as over while its transition can run on: %o",
    (playback) => {
      const memory = createPictureMemory({ limitBytes: 0 });
      memory.stateDrawn(stateOf("a"), isPicture);
      memory.stateCompleted(isPicture);
      memory.stateDrawn(
        stateOf("b", [{ id: "fade", type: "transition", playback }]),
        isPicture,
      );
      memory.stateCompleted(isPicture);
      expect(memory.selectFreeable(sizesOf("a", "b"))).toEqual([]);

      memory.stateDrawn(stateOf("c"), isPicture);
      memory.stateCompleted(isPicture);
      expect(memory.selectFreeable(sizesOf("a", "b", "c"))).toEqual(["a", "b"]);
    },
  );
});
