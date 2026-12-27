import { describe, expect, it } from "vitest";
import createRouteEngine from "route-engine-js";
import {
  buildLayoutElements,
  extractFileIdsFromRenderState,
} from "../../src/internal/project/layout.js";
import {
  createNvlDialogueProject,
  NVL_STYLED_LINES,
} from "../support/nvlDialogue.js";

const emptyCollection = { items: {}, tree: [] };

describe("dialogue layout projection", () => {
  it.each([undefined, "typewriter", "softWipe", "none"])(
    "shows every run and only reveals the newest NVL line with effect %s",
    (revealEffect) => {
      const engine = createRouteEngine({ handlePendingEffects: () => {} });
      engine.init({
        initialState: {
          projectData: createNvlDialogueProject(revealEffect, {
            lineContents: NVL_STYLED_LINES,
          }),
        },
      });
      const collectText = (elements) =>
        elements.flatMap((element) =>
          element.type === "text-revealing"
            ? [element]
            : collectText(element.children ?? []),
        );

      for (let index = 0; index < NVL_STYLED_LINES.length; index += 1) {
        const expectedLines =
          index === 3
            ? [NVL_STYLED_LINES[index]]
            : NVL_STYLED_LINES.slice(0, index + 1);
        const text = collectText(engine.selectRenderState().elements);
        expect(text.map((element) => element.content)).toEqual(expectedLines);
        expect(
          text.map((element) => element.revealEffect ?? "typewriter"),
        ).toEqual(
          expectedLines.map((_, lineIndex) =>
            lineIndex === expectedLines.length - 1
              ? (revealEffect ?? "typewriter")
              : "none",
          ),
        );

        engine.handleAction("markLineCompleted", {});
        expect(
          collectText(engine.selectRenderState().elements).every(
            (element) => element.revealEffect === "none",
          ),
        ).toBe(true);
        if (index < NVL_STYLED_LINES.length - 1) {
          engine.handleActions({ nextLine: {} });
        }
      }
    },
  );

  it("projects ADV dialogue content for append-compatible text reveal", () => {
    const { elements } = buildLayoutElements(
      [
        {
          id: "dialogue-text",
          type: "text-revealing-ref-dialogue-content",
          revealEffect: "typewriter",
        },
      ],
      {},
      emptyCollection,
      emptyCollection,
      emptyCollection,
      { layoutId: "layout-1" },
    );

    expect(elements[0]).toMatchObject({
      id: "dialogue-text",
      type: "text-revealing",
      content: "${dialogue.content}",
      initialRevealedCharacters: "${dialogue.initialRevealedCharacters}",
      speed: "${dialogue.textSpeed}",
      revealEffect: "typewriter",
    });
  });

  it("projects the alignment of ADV dialogue content", () => {
    const { elements, resources } = buildLayoutElements(
      [
        {
          id: "dialogue-text",
          type: "text-revealing-ref-dialogue-content",
          textStyleId: "style-1",
          textStyle: { align: "center" },
        },
      ],
      {},
      {
        items: {
          "style-1": {
            id: "style-1",
            type: "textStyle",
            fontId: "font-1",
            colorId: "color-1",
          },
        },
        tree: [{ id: "style-1" }],
      },
      emptyCollection,
      emptyCollection,
      { layoutId: "layout-1" },
    );

    expect(resources.textStyles[elements[0].textStyleId].align).toBe("center");
    expect(resources.textStyles["style-1"].align).toBeUndefined();
  });

  it("projects text reveal indicator image refs for ADV dialogue content", () => {
    const imageItems = {
      "image-revealing": {
        id: "image-revealing",
        type: "image",
        fileId: "file-revealing",
      },
      "image-complete": {
        id: "image-complete",
        type: "image",
        fileId: "file-complete",
      },
    };
    const { elements } = buildLayoutElements(
      [
        {
          id: "dialogue-text",
          type: "text-revealing-ref-dialogue-content",
          indicator: {
            revealing: {
              imageId: "image-revealing",
              width: 12,
              height: 13,
              offsetX: 16,
              offsetY: -4,
            },
            complete: {
              imageId: "image-complete",
              width: 14,
              height: 15,
              offsetX: 24,
              offsetY: 3,
            },
          },
        },
      ],
      imageItems,
      emptyCollection,
      emptyCollection,
      emptyCollection,
      { layoutId: "layout-1" },
    );

    expect(elements[0].indicator).toEqual({
      revealing: {
        kind: "image",
        src: "file-revealing",
        width: 12,
        height: 13,
        offsetX: 16,
        offsetY: -4,
      },
      complete: {
        kind: "image",
        src: "file-complete",
        width: 14,
        height: 15,
        offsetX: 24,
        offsetY: 3,
      },
    });
    expect(extractFileIdsFromRenderState(elements)).toEqual([
      {
        url: "file-revealing",
        type: "image/png",
      },
      {
        url: "file-complete",
        type: "image/png",
      },
    ]);
  });

  it("projects text reveal indicator spritesheet refs for ADV dialogue content", () => {
    const spritesheetsData = {
      items: {
        "sheet-indicator": {
          id: "sheet-indicator",
          type: "spritesheet",
          fileId: "file-sheet",
          jsonData: {
            frames: {
              "blink-0": {
                frame: {
                  x: 0,
                  y: 0,
                  w: 18,
                  h: 20,
                },
              },
            },
          },
          animations: {
            blink: {
              frames: ["blink-0"],
              fps: 12,
              loop: true,
            },
          },
        },
      },
      tree: [{ id: "sheet-indicator", children: [] }],
    };
    const { elements } = buildLayoutElements(
      [
        {
          id: "dialogue-text",
          type: "text-revealing-ref-dialogue-content",
          indicator: {
            revealing: {
              kind: "spritesheet",
              resourceId: "sheet-indicator",
              animationName: "blink",
              width: 18,
              height: 20,
              offsetX: 16,
              offsetY: 0,
            },
          },
        },
      ],
      {},
      emptyCollection,
      emptyCollection,
      emptyCollection,
      { layoutId: "layout-1", spritesheetsData },
    );

    expect(elements[0].indicator).toEqual({
      revealing: {
        kind: "spritesheet",
        src: "file-sheet",
        atlas: spritesheetsData.items["sheet-indicator"].jsonData,
        clips: {
          blink: ["blink-0"],
        },
        playback: {
          autoplay: true,
          fps: 12,
          loop: true,
          clip: "blink",
        },
        width: 18,
        height: 20,
        offsetX: 16,
        offsetY: 0,
      },
    });
  });
});

describe("NVL dialogue line content", () => {
  it("shows every run of each line in a Text (Dialogue Line Content) element", () => {
    const engine = createRouteEngine({ handlePendingEffects: () => {} });
    engine.init({
      initialState: {
        projectData: createNvlDialogueProject(undefined, {
          lineContents: NVL_STYLED_LINES,
          lineText: { type: "text-ref-dialogue-line-content" },
        }),
      },
    });
    const collectLineText = (elements) =>
      elements.flatMap((element) =>
        element.id?.includes("line-text")
          ? [element]
          : collectLineText(element.children ?? []),
      );

    for (let index = 0; index < NVL_STYLED_LINES.length; index += 1) {
      const expectedLines =
        index === 3
          ? [NVL_STYLED_LINES[index]]
          : NVL_STYLED_LINES.slice(0, index + 1);
      const lineTexts = collectLineText(engine.selectRenderState().elements);
      expect(lineTexts.map((element) => element.type)).toEqual(
        expectedLines.map(() => "text"),
      );
      expect(lineTexts.map((element) => element.content)).toEqual(
        expectedLines,
      );
      engine.handleAction("markLineCompleted", {});
      if (index < NVL_STYLED_LINES.length - 1) {
        engine.handleActions({ nextLine: {} });
      }
    }
  });
});
