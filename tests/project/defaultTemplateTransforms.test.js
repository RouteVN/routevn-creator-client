import { readFileSync } from "node:fs";
import { validateState } from "@routevn/creator-model";
import { describe, expect, it } from "vitest";

const defaultRepositoryTemplate = JSON.parse(
  readFileSync(
    new URL("../../static/templates/default/repository.json", import.meta.url),
    "utf8",
  ),
);

const { items, tree } = defaultRepositoryTemplate.transforms;

const toFolder = (folderNode) => ({
  name: items[folderNode.id].name,
  type: items[folderNode.id].type,
  children: folderNode.children.map(({ id }) => items[id].name),
});

describe("default template transforms", () => {
  it("groups the transforms as Knee Up, Full Body and Default", () => {
    expect(tree.map(toFolder)).toEqual([
      {
        name: "Knee Up",
        type: "folder",
        children: ["Bottom Left", "Bottom Center", "Bottom Right"],
      },
      {
        name: "Full Body",
        type: "folder",
        children: ["Full Body Left", "Full Body Center", "Full Body Right"],
      },
      {
        name: "Default",
        type: "folder",
        children: ["Center Center", "Avatar"],
      },
    ]);
  });

  // Sprites share one scale, so a knee-up sprite fills the screen height at
  // scale 1. Full Body shrinks a full-body sprite of that scale to fit, its
  // feet on the bottom edge, at the same left, center and right positions as
  // Knee Up.
  it("places Full Body at the bottom left, center and right, at 0.6 scale", () => {
    const [kneeUpFolder, fullBodyFolder] = tree;
    const kneeUpXs = kneeUpFolder.children.map(({ id }) => items[id].x);

    expect(kneeUpXs).toEqual([300, 960, 1620]);
    fullBodyFolder.children.forEach(({ id }, index) => {
      const fullBody = items[id];

      expect(fullBody).toMatchObject({
        type: "transform",
        x: kneeUpXs[index],
        y: 1080,
        anchorX: 0.5,
        anchorY: 1,
        scaleX: 0.6,
        scaleY: 0.6,
        rotation: 0,
      });
      expect(
        defaultRepositoryTemplate.files.items[fullBody.thumbnailFileId],
      ).toMatchObject({ type: "image", mimeType: "image/jpeg" });
    });
  });

  it("is a valid project state", () => {
    expect(validateState({ state: defaultRepositoryTemplate })).toEqual({
      valid: true,
    });
  });
});
