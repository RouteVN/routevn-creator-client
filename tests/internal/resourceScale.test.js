import { describe, expect, it } from "vitest";
import { getScaledResourceSize } from "../../src/internal/resourceScale.js";
import {
  createResourceScaleDetailField,
  createResourceScaleUpdate,
  getResourceScalePreviewImage,
} from "../../src/internal/ui/resourcePages/resourceScaleFields.js";
import { createLayoutPreviewElements } from "../../src/internal/layoutPreview.js";
import { createTransformThumbnailSource } from "../../src/internal/transformPreview.js";
import { createAnimationResourcePreviewStates } from "../../src/internal/animationPreview.js";
import {
  IMAGE_PREVIEW_DISPLAY_MODE_CANVAS,
  createImagePreviewImageWrapperStyle,
} from "../../src/internal/ui/resourcePages/imagePreviewOverlay.js";
import { getImageDimensions } from "../../src/components/layoutEditPanel/support/layoutEditPanelTextRevealIndicator.js";
import { applyLayoutItemFieldChange } from "../../src/internal/ui/layoutEditor/layoutEditorMutations.js";

// Made at twice the size it shows at, and squeezed a little more across.
const FIGURE = {
  id: "figure",
  type: "image",
  name: "Figure",
  fileId: "figure-file",
  width: 1240,
  height: 1920,
  scaleX: 0.25,
  scaleY: 0.5,
};
const FIGURE_SIZE = { width: 310, height: 960 };

const FOREST = {
  id: "forest",
  type: "image",
  name: "Forest",
  fileId: "forest-file",
  width: 3840,
  height: 2160,
  scaleX: 0.5,
  scaleY: 0.5,
};
const FOREST_SIZE = { width: 1920, height: 1080 };

const sizeOf = ({ width, height }) => ({ width, height });

describe("getScaledResourceSize", () => {
  it.each([
    ["no scale", { width: 100, height: 50 }, { width: 100, height: 50 }],
    [
      "a scale on both axes",
      { width: 100, height: 50, scaleX: 0.5, scaleY: 2 },
      { width: 50, height: 100 },
    ],
    [
      "a scale on one axis",
      { width: 100, height: 50, scaleY: 0.5 },
      { width: 100, height: 25 },
    ],
    ["no size", { scaleX: 0.5 }, { width: undefined, height: undefined }],
  ])("gives a resource with %s its drawn size", (_label, resource, size) => {
    expect(getScaledResourceSize(resource)).toEqual(size);
  });

  it("scales a size the resource does not hold, such as a spritesheet frame", () => {
    expect(
      getScaledResourceSize({ scaleX: 0.5 }, { width: 256, height: 512 }),
    ).toEqual({ width: 128, height: 512 });
  });

  it("gives a missing resource no size", () => {
    expect(getScaledResourceSize(undefined)).toEqual({
      width: undefined,
      height: undefined,
    });
  });
});

describe("createResourceScaleUpdate", () => {
  it.each([
    ["a new scale", {}, 0.5, { scaleX: 0.5, scaleY: 0.5 }],
    ["an unchanged scale", { scaleX: 0.5, scaleY: 0.5 }, 0.5, {}],
    ["a scale of 1 with none saved", {}, 1, {}],
    [
      "a scale set back to 1",
      { scaleX: 0.5, scaleY: 0.5 },
      1,
      { scaleX: null, scaleY: null },
    ],
    [
      "sides scaled apart, left as the dialog started",
      { scaleX: 0.5, scaleY: 0.25 },
      0.5,
      {},
    ],
    [
      "sides scaled apart, given one new scale",
      { scaleX: 0.5, scaleY: 0.25 },
      0.25,
      { scaleX: 0.25 },
    ],
  ])("sends only what changes for %s", (_label, item, scale, update) => {
    expect(createResourceScaleUpdate({ scale, item })).toEqual(update);
  });
});

describe("getResourceScalePreviewImage", () => {
  const item = { fileId: "figure-file", width: 1240, height: 1920 };

  it("previews the resource's own file", () => {
    expect(getResourceScalePreviewImage({ item })).toEqual(item);
  });

  it("previews a file replaced in the dialog at that file's size", () => {
    expect(
      getResourceScalePreviewImage({
        item,
        uploadResult: {
          fileId: "new-file",
          dimensions: { width: 300, height: 200 },
        },
      }),
    ).toEqual({ fileId: "new-file", width: 300, height: 200 });
  });
});

describe("createResourceScaleDetailField", () => {
  const copy = { scaleLabel: "Scale" };

  it.each([
    ["no scale", {}, "1"],
    ["one scale for both sides", { scaleX: 0.5, scaleY: 0.5 }, "0.5"],
    ["sides scaled apart", { scaleX: 0.5, scaleY: 0.25 }, "0.5 × 0.25"],
  ])("shows %s", (_label, item, value) => {
    expect(createResourceScaleDetailField(item, copy, {})).toEqual({
      type: "text",
      label: "Scale",
      value,
    });
  });
});

describe("previews the editor draws itself", () => {
  it("draws the layout editor's background, character sprite and an unsized image element at their scaled size", () => {
    const { elements, backgroundElement, characterSprite } =
      createLayoutPreviewElements({
        layoutState: {
          id: "layout-1",
          layoutType: "general",
          elements: {
            items: { logo: { id: "logo", type: "sprite", imageId: "figure" } },
            tree: [{ id: "logo" }],
          },
        },
        repositoryState: {
          images: { items: { figure: FIGURE, forest: FOREST } },
          characters: {
            items: {
              hero: {
                id: "hero",
                type: "character",
                sprites: { items: { body: { ...FIGURE, id: "body" } } },
              },
            },
          },
          transforms: { items: {} },
        },
        previewData: {
          backgroundImageId: "forest",
          dialogue: {
            character: {
              sprite: { items: [{ id: "base", resourceId: "body" }] },
            },
          },
        },
        resolution: { width: 1920, height: 1080 },
      });

    expect(sizeOf(backgroundElement)).toEqual(FOREST_SIZE);
    expect(sizeOf(characterSprite.children[0])).toEqual(FIGURE_SIZE);
    expect(elements.find((element) => element.src === "figure-file")).toEqual(
      expect.objectContaining(FIGURE_SIZE),
    );
  });

  it("draws a transform's target image and character sprites at their scaled size", () => {
    const repositoryState = {
      project: { resolution: { width: 1920, height: 1080 } },
      images: { items: { figure: FIGURE } },
      characters: {
        items: {
          hero: {
            id: "hero",
            type: "character",
            sprites: { items: { body: { ...FIGURE, id: "body" } } },
          },
        },
      },
    };
    const transform = {
      type: "transform",
      x: 960,
      y: 1080,
      anchorX: 0.5,
      anchorY: 1,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
    };
    const drawnTarget = (target) =>
      createTransformThumbnailSource({
        item: { ...transform, preview: { target } },
        repositoryState,
      }).renderState.elements[1];

    expect(sizeOf(drawnTarget({ imageId: "figure" }))).toEqual(FIGURE_SIZE);
    expect(
      sizeOf(
        drawnTarget({
          characterId: "hero",
          sprites: [{ id: "base", resourceId: "body" }],
        }).children[0],
      ),
    ).toEqual(FIGURE_SIZE);
  });

  it("draws an animation preview's background and target images at their scaled size", () => {
    const { renderState } = createAnimationResourcePreviewStates({
      animationItem: {
        type: "animation",
        animation: {
          type: "update",
          tween: { alpha: { keyframes: [{ duration: 100, value: 0 }] } },
        },
        preview: {
          background: { imageId: "forest" },
          target: { imageId: "figure" },
        },
      },
      imagesData: { items: { figure: FIGURE, forest: FOREST } },
      projectResolution: { width: 1920, height: 1080 },
    });
    const sprite = (src) =>
      renderState.elements.find((element) => element.src === src);

    expect(sizeOf(sprite("forest-file"))).toEqual(FOREST_SIZE);
    expect(sizeOf(sprite("figure-file"))).toEqual(FIGURE_SIZE);
  });

  it("shows an image at canvas scale at the size it draws at", () => {
    const style = createImagePreviewImageWrapperStyle({
      image: FIGURE,
      displayMode: IMAGE_PREVIEW_DISPLAY_MODE_CANVAS,
      projectResolution: { width: 1920, height: 1080 },
    });

    expect(style).toContain(`width: ${(310 / 1920) * 100}%`);
    expect(style).toContain(`height: ${(960 / 1080) * 100}%`);
  });
});

describe("sizes the editor gives a new element from an image", () => {
  it("gives a text reveal indicator image its scaled size in whole pixels", () => {
    expect(
      getImageDimensions({ width: 101, height: 50, scaleX: 0.5, scaleY: 0.5 }),
    ).toEqual({ width: 51, height: 25 });
  });

  it("gives a layout image element its image's scaled size when the image is picked", () => {
    const item = {
      id: "logo",
      type: "sprite",
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    };

    const nextItem = applyLayoutItemFieldChange({
      item,
      name: "imageId",
      value: "figure",
      imagesData: { items: { figure: FIGURE } },
    });

    expect(nextItem).toMatchObject({
      imageId: "figure",
      ...FIGURE_SIZE,
      aspectRatioLock: 310 / 960,
    });
  });
});
