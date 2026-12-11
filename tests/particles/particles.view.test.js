import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as particlesStore from "../../src/pages/particles/particles.store.js";
import { EN_I18N } from "../support/i18n.js";
import { renderViewTree, viewElements } from "../support/renderView.js";

const view = readFileSync(
  new URL("../../src/pages/particles/particles.view.yaml", import.meta.url),
  "utf8",
);

// The page's view, rendered from its real store with one particle in a
// folder, after `setup` has changed the state.
const renderPage = (setup) => {
  const state = particlesStore.createInitialState();
  particlesStore.setItems(
    { state },
    {
      data: {
        items: {
          "folder-1": { id: "folder-1", type: "folder", name: "Folder One" },
          "particle-1": {
            id: "particle-1",
            type: "particle",
            name: "Particle One",
            width: 640,
            height: 360,
            modules: { emission: {}, appearance: {} },
          },
        },
        tree: [{ id: "folder-1", children: [{ id: "particle-1" }] }],
      },
    },
  );
  setup(state);
  return renderViewTree(
    "src/pages/particles/particles.view.yaml",
    particlesStore.selectViewData({ state, i18n: EN_I18N }),
  );
};

const findElement = (tree, sel, id) =>
  viewElements(tree).find(
    (node) =>
      node.sel === sel && (id === undefined || node.data?.attrs?.id === id),
  );

const usageElements = (tree) =>
  viewElements(tree).filter((node) => node.sel === "rvn-resource-usage");

describe("particles page view", () => {
  it("fills the detail panel's last slot with where the particle is used", () => {
    const tree = renderPage((state) => {
      particlesStore.setSelectedItemId({ state }, { itemId: "particle-1" });
    });
    const detailView = findElement(tree, "rvn-detail-view", "detailView");

    expect(usageElements(detailView)).toHaveLength(1);
    expect(usageElements(detailView)[0].data.attrs.slot).toBe("resource-usage");
    expect(usageElements(detailView)[0].data.props).toMatchObject({
      key: "particle-1",
      resourceType: "particles",
      resourceId: "particle-1",
      resourceName: "Particle One",
    });
  });

  it("lists where the particle is used in the mobile detail sheet", () => {
    const tree = renderPage((state) => {
      particlesStore.setUiConfig({ state }, { uiConfig: { id: "touch" } });
      particlesStore.setSelectedItemId({ state }, { itemId: "particle-1" });
    });
    const sheet = findElement(tree, "rvn-detail-view", "mobileDetailView");

    expect(usageElements(sheet)).toHaveLength(1);
    expect(usageElements(sheet)[0].data.attrs.slot).toBe("resource-usage");
    expect(usageElements(sheet)[0].data.props).toMatchObject({
      resourceType: "particles",
      resourceId: "particle-1",
    });
  });

  it("does not list where a folder is used", () => {
    const tree = renderPage((state) => {
      particlesStore.setSelectedFolderId({ state }, { folderId: "folder-1" });
    });

    expect(usageElements(tree)).toEqual([]);
  });

  it("opens the list of where a particle or a folder's particles are used when they cannot be deleted", () => {
    const itemTree = renderPage((state) => {
      particlesStore.openBlockedDeleteDialog(
        { state },
        { itemId: "particle-1" },
      );
    });
    expect(
      findElement(itemTree, "rvn-resource-usage", "blockedDeleteDialog").data
        .props,
    ).toMatchObject({
      mode: "blocked-delete",
      resourceType: "particles",
      resourceId: "particle-1",
      resourceName: "Particle One",
    });

    const folderTree = renderPage((state) => {
      particlesStore.openBlockedFolderDeleteDialog(
        { state },
        { folderId: "folder-1" },
      );
    });
    expect(
      findElement(folderTree, "rvn-resource-usage", "blockedFolderDeleteDialog")
        .data.props,
    ).toMatchObject({
      mode: "blocked-folder-delete",
      resourceType: "particles",
      folderId: "folder-1",
      folderName: "Folder One",
    });
    expect(usageElements(renderPage(() => {}))).toEqual([]);
  });
});

describe("particles view", () => {
  it("adds particles and edits their name, description and tags in dialogs", () => {
    expect(view).toContain(
      "rtgl-form#addForm key=${isAddDialogOpen} :defaultValues=${addFormDefaults} :form=${addForm}",
    );
    expect(view).toContain(
      "rtgl-form#editForm key=${isEditDialogOpen} :defaultValues=${editDefaultValues} :form=${editForm}",
    );
    // The effect is edited on the particle editor page.
    expect(view).not.toContain("particleDialog");
    expect(view).not.toContain("dialogCanvas");
    expect(view).not.toContain("previewImageSelectorDialog");
  });

  it("plays the selected particle in the desktop detail panel", () => {
    expect(view.match(/div#detailCanvas /g)).toHaveLength(1);
    expect(view).toContain('rtgl-view slot="particle-preview"');
  });

  it("opens, duplicates and deletes from the phone detail sheet", () => {
    const sheet = view.slice(
      view.indexOf("rvn-mobile-sheet#mobileDetailSheet"),
    );

    expect(sheet).toContain(
      "rtgl-button#mobileDetailOpenButton w=1fg v=se pre=chevronRight: ${openButton}",
    );
    expect(sheet).toContain(
      "rtgl-button#mobileDetailDuplicateButton w=1fg v=se pre=duplicate: ${duplicateButton}",
    );
    expect(sheet).toContain(
      "rtgl-button#mobileDetailDeleteButton w=1fg v=se pre=trash: ${deleteButton}",
    );
    expect(sheet).not.toContain("mobileDetailPreviewButton");
  });

  it("opens and duplicates from the center menu", () => {
    for (const listener of [
      "item-edit:\n        handler: handleParticleItemEdit",
      "item-duplicate:\n        handler: handleItemDuplicate",
      "item-dblclick:\n        handler: handleParticleItemDoubleClick",
    ]) {
      expect(view).toContain(listener);
    }
  });
});
