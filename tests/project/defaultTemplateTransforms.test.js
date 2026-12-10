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
  it("groups the transforms as Default, Knee Up and Full Body", () => {
    expect(tree.map(toFolder)).toEqual([
      {
        name: "Default",
        type: "folder",
        children: ["Center Center", "Avatar"],
      },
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
    ]);
  });

  // Sprites share one scale. A knee-up sprite stands on the bottom edge; a
  // full-body sprite stands lower, its legs below the screen, so the
  // character shows at the same size and height in both.
  it("places Full Body below Knee Up, at the same x and scale", () => {
    const [, kneeUpFolder, fullBodyFolder] = tree;

    expect(kneeUpFolder.children.map(({ id }) => items[id].y)).toEqual([
      1080, 1080, 1080,
    ]);
    fullBodyFolder.children.forEach(({ id }, index) => {
      const kneeUp = items[kneeUpFolder.children[index].id];
      const fullBody = items[id];

      expect(fullBody).toMatchObject({
        type: "transform",
        x: kneeUp.x,
        y: 1500,
        anchorX: kneeUp.anchorX,
        anchorY: kneeUp.anchorY,
        scaleX: kneeUp.scaleX,
        scaleY: kneeUp.scaleY,
        rotation: kneeUp.rotation,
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
