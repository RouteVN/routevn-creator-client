import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as colorsStore from "../../src/pages/colors/colors.store.js";
import { EN_I18N } from "../support/i18n.js";
import { renderViewTree, viewElements } from "../support/renderView.js";

// The page's view, rendered from its real store with one color in a folder,
// after `setup` has changed the state.
const renderPage = (setup) => {
  const state = colorsStore.createInitialState();
  colorsStore.setItems(
    { state },
    {
      data: {
        items: {
          "folder-1": { id: "folder-1", type: "folder", name: "Folder One" },
          "color-1": {
            id: "color-1",
            type: "color",
            name: "Color One",
            hex: "#336699",
          },
        },
        tree: [{ id: "folder-1", children: [{ id: "color-1" }] }],
      },
    },
  );
  setup(state);
  return renderViewTree(
    "src/pages/colors/colors.view.yaml",
    colorsStore.selectViewData({ state, i18n: EN_I18N }),
  );
};

const findElement = (tree, sel, id) =>
  viewElements(tree).find(
    (node) =>
      node.sel === sel && (id === undefined || node.data?.attrs?.id === id),
  );

const usageElements = (tree) =>
  viewElements(tree).filter((node) => node.sel === "rvn-resource-usage");

describe("colors page view", () => {
  it("fills the detail panel's last slot with where the color is used", () => {
    const tree = renderPage((state) => {
      colorsStore.setSelectedItemId({ state }, { itemId: "color-1" });
    });
    const detailView = findElement(tree, "rvn-detail-view", "detailView");

    expect(usageElements(detailView)).toHaveLength(1);
    expect(usageElements(detailView)[0].data.attrs.slot).toBe("resource-usage");
    expect(usageElements(detailView)[0].data.props).toMatchObject({
      key: "color-1",
      resourceType: "colors",
      resourceId: "color-1",
      resourceName: "Color One",
    });
  });

  it("lists where the color is used in the mobile detail sheet", () => {
    const tree = renderPage((state) => {
      colorsStore.setUiConfig({ state }, { uiConfig: { id: "touch" } });
      colorsStore.setSelectedItemId({ state }, { itemId: "color-1" });
    });
    const sheet = findElement(tree, "rvn-detail-view", "mobileDetailView");

    expect(usageElements(sheet)).toHaveLength(1);
    expect(usageElements(sheet)[0].data.attrs.slot).toBe("resource-usage");
    expect(usageElements(sheet)[0].data.props).toMatchObject({
      resourceType: "colors",
      resourceId: "color-1",
    });
  });

  it("does not list where a folder is used", () => {
    const tree = renderPage((state) => {
      colorsStore.setSelectedFolderId({ state }, { folderId: "folder-1" });
    });

    expect(usageElements(tree)).toEqual([]);
  });

  it("opens the list of where a color or a folder's colors are used when they cannot be deleted", () => {
    const itemTree = renderPage((state) => {
      colorsStore.openBlockedDeleteDialog({ state }, { itemId: "color-1" });
    });
    expect(
      findElement(itemTree, "rvn-resource-usage", "blockedDeleteDialog").data
        .props,
    ).toMatchObject({
      mode: "blocked-delete",
      resourceType: "colors",
      resourceId: "color-1",
      resourceName: "Color One",
    });

    const folderTree = renderPage((state) => {
      colorsStore.openBlockedFolderDeleteDialog(
        { state },
        { folderId: "folder-1" },
      );
    });
    expect(
      findElement(folderTree, "rvn-resource-usage", "blockedFolderDeleteDialog")
        .data.props,
    ).toMatchObject({
      mode: "blocked-folder-delete",
      resourceType: "colors",
      folderId: "folder-1",
      folderName: "Folder One",
    });
    expect(usageElements(renderPage(() => {}))).toEqual([]);
  });
});

describe("colors view", () => {
  it("shows an edit action in the mobile detail sheet", () => {
    const colorsView = readFileSync(
      new URL("../../src/pages/colors/colors.view.yaml", import.meta.url),
      "utf8",
    );

    const mobileDetailStart = colorsView.indexOf("$if showMobileDetailSheet");
    const folderDialogStart = colorsView.indexOf(
      "rtgl-dialog#folderNameDialog",
      mobileDetailStart,
    );
    const mobileDetailBranch = colorsView.slice(
      mobileDetailStart,
      folderDialogStart,
    );

    expect(mobileDetailBranch).toContain(
      "rtgl-button#mobileDetailEditButton w=1fg v=se pre=edit: ${editButton}",
    );
    expect(mobileDetailBranch).toContain(
      "rtgl-button#mobileDetailPreviewButton w=1fg v=se pre=zoomIn: ${previewButton}",
    );
    expect(colorsView).toContain("handler: handleMobileDetailEditClick");
  });
});
