import { describe, expect, it } from "vitest";
import { normalizeLineActions } from "../../src/internal/project/engineActions.js";

describe("normalizeLineActions", () => {
  it("keeps pure dialogue clear actions", () => {
    expect(
      normalizeLineActions({
        dialogue: {
          clear: true,
        },
      }),
    ).toEqual({
      dialogue: {
        clear: true,
      },
    });
  });

  it("keeps dialogue clear while editable content is present", () => {
    expect(
      normalizeLineActions({
        dialogue: {
          clear: true,
          content: [{ text: "Keep writing" }],
        },
      }),
    ).toEqual({
      dialogue: {
        clear: true,
        content: [{ text: "Keep writing" }],
      },
    });
  });

  it("removes stale dialogue clear when presentation data is present", () => {
    expect(
      normalizeLineActions({
        dialogue: {
          clear: true,
          mode: "adv",
          character: {
            sprite: {
              transformId: "portrait-left",
              items: [{ id: "base", resourceId: "sprite-base" }],
            },
          },
        },
      }),
    ).toEqual({
      dialogue: {
        mode: "adv",
        character: {
          sprite: {
            transformId: "portrait-left",
            items: [{ id: "base", resourceId: "sprite-base" }],
          },
        },
      },
    });
  });

  it("normalizes background blur kernel size to a supported route-graphics value", () => {
    expect(
      normalizeLineActions({
        background: {
          resourceId: "bg-school",
          blur: {
            x: 12,
            y: 12,
            quality: 5,
            kernelSize: 12,
            repeatEdgePixels: true,
          },
        },
      }),
    ).toEqual({
      background: {
        resourceId: "bg-school",
        blur: {
          x: 12,
          y: 12,
          quality: 5,
          kernelSize: 11,
          repeatEdgePixels: true,
        },
      },
    });
  });

  it("removes stale numeric background transforms and preserves flip overrides", () => {
    expect(
      normalizeLineActions({
        background: {
          resourceId: "bg-school",
          transformId: "bg-center",
          x: 1400,
          y: 800,
          anchorX: 0.5,
          anchorY: 0.5,
          scaleX: 1.2,
          scaleY: 1.2,
          flipX: false,
          flipY: true,
          rotation: 0,
          originX: 960,
          originY: 540,
        },
      }),
    ).toEqual({
      background: {
        resourceId: "bg-school",
        transformId: "bg-center",
        flipX: false,
        flipY: true,
      },
    });
  });

  it("normalizes screen blur kernel size to a supported route-graphics value", () => {
    expect(
      normalizeLineActions({
        screen: {
          animations: {
            resourceId: "screen-crossfade",
          },
          blur: {
            x: 12,
            y: 12,
            quality: 5,
            kernelSize: 12,
            repeatEdgePixels: true,
          },
        },
      }),
    ).toEqual({
      screen: {
        animations: {
          resourceId: "screen-crossfade",
        },
        blur: {
          x: 12,
          y: 12,
          quality: 5,
          kernelSize: 11,
          repeatEdgePixels: true,
        },
      },
    });
  });

  it("normalizes visual and character item blur kernel sizes", () => {
    expect(
      normalizeLineActions({
        visual: {
          items: [
            {
              id: "visual-1",
              resourceId: "cg-1",
              blur: {
                x: 10,
                y: 10,
                quality: 3,
                kernelSize: 12,
                repeatEdgePixels: true,
              },
            },
          ],
        },
        character: {
          items: [
            {
              id: "character-1",
              sprites: [],
              blur: {
                x: 10,
                y: 10,
                quality: 3,
                kernelSize: 14,
                repeatEdgePixels: false,
              },
            },
          ],
        },
      }),
    ).toEqual({
      visual: {
        items: [
          {
            id: "visual-1",
            resourceId: "cg-1",
            blur: {
              x: 10,
              y: 10,
              quality: 3,
              kernelSize: 11,
              repeatEdgePixels: true,
            },
          },
        ],
      },
      character: {
        items: [
          {
            id: "character-1",
            sprites: [],
            blur: {
              x: 10,
              y: 10,
              quality: 3,
              kernelSize: 13,
              repeatEdgePixels: false,
            },
          },
        ],
      },
    });
  });

  it("raises blur strength below 0 and quality below 1 on every blurred action", () => {
    const blur = (values) => ({
      kernelSize: 9,
      repeatEdgePixels: true,
      ...values,
    });

    expect(
      normalizeLineActions({
        background: {
          resourceId: "bg-school",
          blur: blur({ x: -4, y: 6, quality: 0 }),
        },
        screen: {
          blur: blur({ x: 6, y: -1, quality: 0.5 }),
        },
        visual: {
          items: [
            {
              id: "visual-1",
              resourceId: "cg-1",
              blur: blur({ x: -2, y: -3, quality: -1 }),
            },
          ],
        },
        character: {
          items: [
            {
              id: "character-1",
              sprites: [],
              blur: blur({ x: 0, y: 0, quality: 1 }),
            },
          ],
        },
      }),
    ).toEqual({
      background: {
        resourceId: "bg-school",
        blur: blur({ x: 0, y: 6, quality: 1 }),
      },
      screen: {
        blur: blur({ x: 6, y: 0, quality: 1 }),
      },
      visual: {
        items: [
          {
            id: "visual-1",
            resourceId: "cg-1",
            blur: blur({ x: 0, y: 0, quality: 1 }),
          },
        ],
      },
      character: {
        items: [
          {
            id: "character-1",
            sprites: [],
            blur: blur({ x: 0, y: 0, quality: 1 }),
          },
        ],
      },
    });
  });

  it("leaves an unset blur quality to the renderer's default", () => {
    expect(
      normalizeLineActions({
        background: {
          resourceId: "bg-school",
          blur: { x: 6, y: 9, kernelSize: 9, repeatEdgePixels: true },
        },
      }).background.blur,
    ).toEqual({ x: 6, y: 9, kernelSize: 9, repeatEdgePixels: true });
  });

  it("preserves blur null clear actions", () => {
    expect(
      normalizeLineActions({
        background: {
          blur: null,
        },
        screen: {
          blur: null,
        },
        visual: {
          items: [
            {
              id: "visual-1",
              blur: null,
            },
          ],
        },
        character: {
          items: [
            {
              id: "character-1",
              blur: null,
            },
          ],
        },
      }),
    ).toEqual({
      background: {
        blur: null,
      },
      screen: {
        blur: null,
      },
      visual: {
        items: [
          {
            id: "visual-1",
            blur: null,
          },
        ],
      },
      character: {
        items: [
          {
            id: "character-1",
            blur: null,
          },
        ],
      },
    });
  });
});
