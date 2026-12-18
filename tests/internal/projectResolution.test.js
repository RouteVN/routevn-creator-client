import { describe, expect, it } from "vitest";
import {
  createProjectResolutionFormValues,
  formatCanvasMaxWidth,
  formatHalfViewportCanvasMaxWidth,
  getProjectOrientation,
  PROJECT_RESOLUTION_OPTIONS,
  resolveProjectResolution,
  scaleTemplateProjectStateForResolution,
} from "../../src/internal/projectResolution.js";
import { createLayoutEditorItemTemplate } from "../../src/internal/layoutEditorElementRegistry.js";

describe("project orientation", () => {
  it.each([
    [1920, 1080, "landscape"],
    [1080, 1920, "portrait"],
    [512, 512, "landscape"],
  ])("derives orientation from %s × %s", (width, height, orientation) => {
    expect(getProjectOrientation({ width, height })).toBe(orientation);
  });

  it("refuses a missing project resolution", () => {
    expect(() => getProjectOrientation()).toThrow("Project resolution");
  });
});

describe("project resolution presets", () => {
  it("limits a canvas to half the viewport height for its aspect ratio", () => {
    expect(
      formatHalfViewportCanvasMaxWidth({ width: 1920, height: 1080 }),
    ).toBe("min(100%, 88.8889vh)");
    expect(
      formatHalfViewportCanvasMaxWidth({ width: 1080, height: 1920 }),
    ).toBe("min(100%, 28.125vh)");
  });

  it("limits a canvas to any share of a container height in the requested unit", () => {
    expect(
      formatCanvasMaxWidth(
        { width: 1920, height: 1080 },
        { heightUnit: "cqh", heightPercent: 92 },
      ),
    ).toBe("min(100%, 163.5556cqh)");
    expect(formatCanvasMaxWidth({ width: 1080, height: 1920 })).toBe(
      "min(100%, 28.125vh)",
    );
  });

  it("includes a portrait 1080p option", () => {
    expect(PROJECT_RESOLUTION_OPTIONS).toContainEqual({
      value: "1080x1920",
      label: "1080x1920",
    });
  });

  it("resolves the portrait preset dimensions", () => {
    expect(createProjectResolutionFormValues("1080x1920")).toEqual({
      resolution: "1080x1920",
      resolutionWidth: 1080,
      resolutionHeight: 1920,
    });
    expect(resolveProjectResolution({ preset: "1080x1920" })).toEqual({
      width: 1080,
      height: 1920,
    });
  });

  it("scales text-style shadow geometry with project resolution", () => {
    const scaledState = scaleTemplateProjectStateForResolution(
      {
        project: {
          resolution: { width: 1920, height: 1080 },
        },
        textStyles: {
          items: {
            "style-1": {
              id: "style-1",
              type: "textStyle",
              fontSize: 32,
              shadow: {
                colorId: "shadow",
                alpha: 0.75,
                blur: 6,
                offsetX: -2,
                offsetY: 4,
              },
            },
          },
        },
      },
      { width: 960, height: 540 },
    );

    expect(scaledState.textStyles.items["style-1"]).toMatchObject({
      fontSize: 16,
      shadow: {
        colorId: "shadow",
        alpha: 0.75,
        blur: 3,
        offsetX: -1,
        offsetY: 2,
      },
    });
  });

  it("keeps a sprite's aspect lock in step with the shape it is scaled to", () => {
    const templateState = {
      project: { resolution: { width: 1920, height: 1080 } },
      layouts: {
        items: {
          "layout-1": {
            id: "layout-1",
            type: "layout",
            elements: {
              items: {
                "sprite-1": {
                  id: "sprite-1",
                  type: "sprite-ref-save-load-slot-image",
                  width: 384,
                  height: 216,
                  aspectRatioLock: 16 / 9,
                },
                "sprite-2": {
                  id: "sprite-2",
                  type: "sprite",
                  width: 200,
                  height: 100,
                },
              },
              tree: [{ id: "sprite-1" }, { id: "sprite-2" }],
            },
          },
        },
      },
    };

    const fourByThree = scaleTemplateProjectStateForResolution(templateState, {
      width: 1024,
      height: 768,
    });
    const scaledItems = fourByThree.layouts.items["layout-1"].elements.items;
    expect(scaledItems["sprite-1"]).toMatchObject({ width: 205, height: 154 });
    expect(scaledItems["sprite-1"].aspectRatioLock).toBeCloseTo(4 / 3);
    // A sprite without a lock gets none.
    expect(scaledItems["sprite-2"]).not.toHaveProperty("aspectRatioLock");

    // The same shape keeps its lock.
    const halfSize = scaleTemplateProjectStateForResolution(templateState, {
      width: 960,
      height: 540,
    });
    expect(
      halfSize.layouts.items["layout-1"].elements.items["sprite-1"]
        .aspectRatioLock,
    ).toBeCloseTo(16 / 9);
  });

  it("makes a new save image the shape of a 1024 x 768 project", () => {
    const template = createLayoutEditorItemTemplate(
      "sprite-save-load-slot-image",
      { projectResolution: { width: 1024, height: 768 } },
    );

    expect(template).toMatchObject({ width: 171, height: 128 });
    expect(template.aspectRatioLock).toBeCloseTo(4 / 3);
  });
});
