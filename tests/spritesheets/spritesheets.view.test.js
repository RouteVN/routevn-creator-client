import { readFileSync } from "node:fs";
import yaml from "js-yaml";
import { describe, expect, it } from "vitest";
import { EN_I18N } from "../support/i18n.js";
import { renderViewTree, viewElements } from "../support/renderView.js";
import * as spritesheetsStore from "../../src/pages/spritesheets/spritesheets.store.js";

const SPRITESHEETS_VIEW_PATH = "src/pages/spritesheets/spritesheets.view.yaml";

// The spritesheets page rendered after `setup` runs on its store.
const renderSpritesheetsView = (setup) => {
  const state = spritesheetsStore.createInitialState();
  spritesheetsStore.setItems(
    { state },
    {
      data: {
        tree: [{ id: "folder-1", children: [{ id: "spritesheet-1" }] }],
        items: {
          "folder-1": { id: "folder-1", type: "folder", name: "Folder One" },
          "spritesheet-1": {
            id: "spritesheet-1",
            type: "spritesheet",
            name: "Spritesheet One",
            parentId: "folder-1",
            jsonData: {},
            animations: {},
          },
        },
      },
    },
  );
  setup({ state });

  return renderViewTree(
    SPRITESHEETS_VIEW_PATH,
    spritesheetsStore.selectViewData({ state, i18n: EN_I18N }),
  );
};

// The "Used in" lists in `tree`, as the props each one gets.
const selectResourceUsages = (tree) =>
  viewElements(tree)
    .filter((element) => element.sel === "rvn-resource-usage")
    .map((element) => ({ id: element.data.attrs.id, ...element.data.props }));

const findElementById = (tree, id) =>
  viewElements(tree).find((element) => element.data?.attrs?.id === id);

describe("spritesheets view usage", () => {
  it("lists where the selected spritesheet is used in the detail panel", () => {
    const tree = renderSpritesheetsView((context) => {
      spritesheetsStore.setSelectedItemId(context, {
        itemId: "spritesheet-1",
      });
    });

    expect(selectResourceUsages(findElementById(tree, "detailView"))).toEqual([
      expect.objectContaining({
        slot: "resource-usage",
        resourceType: "spritesheets",
        resourceId: "spritesheet-1",
        resourceName: "Spritesheet One",
      }),
    ]);
  });

  it("lists where the selected spritesheet is used in the mobile detail sheet", () => {
    const tree = renderSpritesheetsView((context) => {
      spritesheetsStore.setUiConfig(context, { uiConfig: { id: "touch" } });
      spritesheetsStore.setSelectedItemId(context, {
        itemId: "spritesheet-1",
      });
    });

    expect(
      selectResourceUsages(findElementById(tree, "mobileDetailView")),
    ).toEqual([
      expect.objectContaining({
        slot: "resource-usage",
        resourceType: "spritesheets",
        resourceId: "spritesheet-1",
        resourceName: "Spritesheet One",
      }),
    ]);
  });

  it("lists no usage for a selected folder", () => {
    const tree = renderSpritesheetsView((context) => {
      spritesheetsStore.setSelectedFolderId(context, { folderId: "folder-1" });
    });

    expect(findElementById(tree, "detailView")).toBeDefined();
    expect(selectResourceUsages(tree)).toEqual([]);
  });

  it("shows why a spritesheet or a folder cannot be deleted", () => {
    expect(
      selectResourceUsages(
        renderSpritesheetsView((context) => {
          spritesheetsStore.openBlockedDeleteDialog(context, {
            itemId: "spritesheet-1",
          });
        }),
      ),
    ).toEqual([
      expect.objectContaining({
        id: "blockedDeleteDialog",
        mode: "blocked-delete",
        resourceType: "spritesheets",
        resourceId: "spritesheet-1",
        resourceName: "Spritesheet One",
      }),
    ]);
    expect(
      selectResourceUsages(
        renderSpritesheetsView((context) => {
          spritesheetsStore.openBlockedFolderDeleteDialog(context, {
            folderId: "folder-1",
          });
        }),
      ),
    ).toEqual([
      expect.objectContaining({
        id: "blockedFolderDeleteDialog",
        mode: "blocked-folder-delete",
        resourceType: "spritesheets",
        folderId: "folder-1",
        folderName: "Folder One",
      }),
    ]);

    const { refs } = yaml.load(
      readFileSync(new URL(`../../${SPRITESHEETS_VIEW_PATH}`, import.meta.url)),
    );
    for (const refName of [
      "blockedDeleteDialog",
      "blockedFolderDeleteDialog",
    ]) {
      expect(refs[refName].eventListeners.close.handler).toBe(
        "handleBlockedDeleteDialogClose",
      );
    }
  });
});
