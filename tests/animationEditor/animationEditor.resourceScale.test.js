import { describe, expect, it } from "vitest";
import * as editor from "../../src/pages/animationEditor/animationEditor.store.js";
import { EN_I18N } from "../support/i18n.js";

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

const createState = () => {
  const state = editor.createInitialState();
  editor.setProjectResolution(
    { state },
    { projectResolution: { width: 1920, height: 1080 } },
  );
  editor.setImages(
    { state },
    {
      images: {
        items: { figure: FIGURE, forest: FOREST },
        tree: [{ id: "figure" }, { id: "forest" }],
      },
    },
  );
  editor.setPreviewImage(
    { state },
    { target: "preview-background", imageId: "forest" },
  );
  editor.setPreviewImage(
    { state },
    { target: "preview-target", imageId: "figure" },
  );
  return state;
};

describe("scaled preview images in the animation editor", () => {
  it("draws the preview's background and target at their scaled size", () => {
    const { elements } = editor.selectAnimationRenderStateWithAnimations({
      state: createState(),
    });
    const sizeOf = (src) => {
      const { width, height } = elements.find((element) => element.src === src);
      return { width, height };
    };

    expect(sizeOf("forest-file")).toEqual({ width: 1920, height: 1080 });
    expect(sizeOf("figure-file")).toEqual({ width: 310, height: 960 });
  });

  it("frames the camera over the target at its scaled size", () => {
    const state = createState();
    editor.addProperty({ state }, { side: "update", property: "camera" });
    editor.openCameraEditor({ state }, { side: "update", index: 0 });

    expect(
      editor.selectViewData({ state, i18n: EN_I18N }).cameraImageSize,
    ).toEqual({ width: 310, height: 960 });
  });
});
