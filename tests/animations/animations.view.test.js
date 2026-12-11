import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import * as animationsStore from "../../src/pages/animations/animations.store.js";
import { EN_I18N } from "../support/i18n.js";
import { renderViewTree, viewElements } from "../support/renderView.js";

// The page's view, rendered from its real store with one animation in a
// folder, after `setup` has changed the state.
const renderPage = (setup) => {
  const state = animationsStore.createInitialState();
  animationsStore.setItems(
    { state },
    {
      data: {
        items: {
          "folder-1": { id: "folder-1", type: "folder", name: "Folder One" },
          "animation-1": {
            id: "animation-1",
            type: "animation",
            name: "Animation One",
            animation: { type: "update" },
          },
        },
        tree: [{ id: "folder-1", children: [{ id: "animation-1" }] }],
      },
    },
  );
  setup(state);
  return renderViewTree(
    "src/pages/animations/animations.view.yaml",
    animationsStore.selectViewData({ state, i18n: EN_I18N }),
  );
};

const findElement = (tree, sel, id) =>
  viewElements(tree).find(
    (node) =>
      node.sel === sel && (id === undefined || node.data?.attrs?.id === id),
  );

const usageElements = (tree) =>
  viewElements(tree).filter((node) => node.sel === "rvn-resource-usage");

describe("animations view", () => {
  it("ends the selected animation's detail panel with where it is used", () => {
    const tree = renderPage((state) => {
      animationsStore.setSelectedItemId({ state }, { itemId: "animation-1" });
    });
    const panel = viewElements(tree).find((node) =>
      node.children?.some((child) => child.sel === "rvn-resource-usage"),
    );

    // The list is the last field. Only the space that lets it scroll clear of
    // the help button follows it.
    expect(panel.children.at(-2).sel).toBe("rvn-resource-usage");
    expect(panel.children.at(-1).data.attrs["aria-hidden"]).toBe("true");
    expect(usageElements(tree)).toHaveLength(1);
    expect(usageElements(tree)[0].data.props).toEqual({
      key: "animation-1",
      resourceType: "animations",
      resourceId: "animation-1",
      resourceName: "Animation One",
    });
  });

  it("lists where the animation is used in the mobile detail sheet", () => {
    const tree = renderPage((state) => {
      animationsStore.setUiConfig({ state }, { uiConfig: { id: "touch" } });
      animationsStore.setSelectedItemId({ state }, { itemId: "animation-1" });
    });
    const sheet = findElement(tree, "rvn-mobile-sheet", "mobileDetailSheet");

    expect(usageElements(sheet)).toHaveLength(1);
    expect(usageElements(sheet)[0].data.props).toMatchObject({
      resourceType: "animations",
      resourceId: "animation-1",
    });
  });

  it("does not list where a folder is used", () => {
    const tree = renderPage((state) => {
      animationsStore.setSelectedFolderId({ state }, { folderId: "folder-1" });
    });

    expect(usageElements(tree)).toEqual([]);
  });

  it("opens the list of where an animation or a folder's animations are used when they cannot be deleted", () => {
    const itemTree = renderPage((state) => {
      animationsStore.openBlockedDeleteDialog(
        { state },
        { itemId: "animation-1" },
      );
    });
    expect(
      findElement(itemTree, "rvn-resource-usage", "blockedDeleteDialog").data
        .props,
    ).toMatchObject({
      mode: "blocked-delete",
      resourceType: "animations",
      resourceId: "animation-1",
      resourceName: "Animation One",
    });

    const folderTree = renderPage((state) => {
      animationsStore.openBlockedFolderDeleteDialog(
        { state },
        { folderId: "folder-1" },
      );
    });
    expect(
      findElement(folderTree, "rvn-resource-usage", "blockedFolderDeleteDialog")
        .data.props,
    ).toMatchObject({
      mode: "blocked-folder-delete",
      resourceType: "animations",
      folderId: "folder-1",
      folderName: "Folder One",
    });
    expect(usageElements(renderPage(() => {}))).toEqual([]);
  });

  it("uses the shared resource import action", () => {
    const animationsView = readFileSync(
      new URL(
        "../../src/pages/animations/animations.view.yaml",
        import.meta.url,
      ),
      "utf8",
    );
    const catalogView = readFileSync(
      new URL(
        "../../src/components/catalogResourcesView/catalogResourcesView.view.yaml",
        import.meta.url,
      ),
      "utf8",
    );

    expect(animationsView).not.toContain("import-in-actions-menu");
    expect(catalogView).toContain("rvn-resource-import-action");
  });

  it("lays animations out as a grid with column zoom, six per row on desktop until changed", () => {
    const animationsView = readFileSync(
      new URL(
        "../../src/pages/animations/animations.view.yaml",
        import.meta.url,
      ),
      "utf8",
    );
    const mobileBranchStart = animationsView.indexOf("$if showMobileTopTabs");
    const desktopBranchStart = animationsView.indexOf(
      "$else:",
      mobileBranchStart,
    );
    const desktopGrid = animationsView
      .slice(desktopBranchStart)
      .split("\n")
      .find((line) => line.includes("rvn-catalog-resources-view#groupview"));

    expect(desktopGrid).toContain("show-zoom-controls");
    expect(desktopGrid).toContain("zoom-control-mode=columns");
    expect(desktopGrid).toContain("default-items-per-row=6");
    expect(desktopGrid).toContain(
      'items-per-row-config-key="groupAnimationsView.itemsPerRow"',
    );
    // One animation per row was the timeline list.
    expect(animationsView).not.toContain("fixed-items-per-row");
  });

  it("passes property defaults to every catalog timeline with curves", () => {
    const catalogView = readFileSync(
      new URL(
        "../../src/components/catalogResourcesView/catalogResourcesView.view.yaml",
        import.meta.url,
      ),
      "utf8",
    );
    expect(
      catalogView.match(/:defaultValues=\$\{item\.timelineDefaultValues\}/g),
    ).toHaveLength(3);
    expect(catalogView).toContain(
      "$for maskTimelineRow in item.maskTimelineRows",
    );
    expect(catalogView).toContain(
      ":properties=${maskTimelineRow.properties} :defaultValues=${item.maskTimelineDefaultValues}",
    );
  });

  it("uses edit, duplicate, and delete icons in the mobile detail sheet", () => {
    const animationsView = readFileSync(
      new URL(
        "../../src/pages/animations/animations.view.yaml",
        import.meta.url,
      ),
      "utf8",
    );

    const mobileDetailStart = animationsView.indexOf(
      "$if showMobileDetailSheet",
    );
    const folderDialogStart = animationsView.indexOf(
      "rtgl-dialog#folderNameDialog",
      mobileDetailStart,
    );
    const mobileDetailBranch = animationsView.slice(
      mobileDetailStart,
      folderDialogStart,
    );

    expect(mobileDetailBranch).toContain(
      "rtgl-button#mobileDetailOpenButton w=1fg v=se pre=edit: ${editButton}",
    );
    expect(mobileDetailBranch).toContain(
      "rtgl-button#mobileDetailDuplicateButton w=1fg v=se pre=duplicate: ${duplicateButton}",
    );
    expect(mobileDetailBranch).toContain(
      "rtgl-button#mobileDetailDeleteButton w=1fg v=se pre=trash: ${deleteButton}",
    );
    expect(mobileDetailBranch).not.toContain(
      "rtgl-button#mobileDetailOpenButton w=1fg v=se: ${openButton}",
    );
  });
});
