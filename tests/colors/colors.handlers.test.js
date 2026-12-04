import { produce } from "immer";
import { describe, expect, it, vi } from "vitest";
import * as colorsStore from "../../src/pages/colors/colors.store.js";
import {
  handleAfterMount,
  handleBlockedDeleteDialogClose,
  handleDataChanged,
  handleFileExplorerAction,
  handleItemDelete,
  handleMobileDetailDeleteClick,
} from "../../src/pages/colors/colors.handlers.js";
import { EN_I18N } from "../support/i18n.js";

const TEXT_STYLE_USAGE = {
  type: "textStyle",
  id: "text-style-1",
  name: "Text Style One",
};

// The page on its real store, with a project of one color in a folder.
// `usage` and `folderUsage` are what the project's usage index answers.
const createPage = async ({ usage, folderUsage } = {}) => {
  let state = colorsStore.createInitialState();
  const store = new Proxy(
    {},
    {
      get: (_target, name) => (payload) => {
        if (name.startsWith("select")) {
          return colorsStore[name]({ state, i18n: EN_I18N }, payload);
        }
        let result;
        state = produce(state, (draft) => {
          result = colorsStore[name]({ state: draft }, payload);
        });
        return result;
      },
    },
  );
  const repositoryState = {
    colors: {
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
  };
  const deps = {
    store,
    i18n: EN_I18N,
    render: vi.fn(),
    refs: { fileExplorer: { selectItem: vi.fn() } },
    appService: { showAlert: vi.fn(), showToast: vi.fn() },
    projectService: {
      ensureRepository: vi.fn(async () => {}),
      getState: vi.fn(() => repositoryState),
      getRepositoryState: vi.fn(() => repositoryState),
      getResourceUsage: vi.fn(async () => usage),
      getResourceFolderUsage: vi.fn(async () => folderUsage),
      deleteColors: vi.fn(async ({ colorIds }) => {
        const items = { ...repositoryState.colors.items };
        for (const colorId of colorIds) {
          delete items[colorId];
        }
        repositoryState.colors = { items, tree: [{ id: "folder-1" }] };
        return { valid: true };
      }),
    },
  };
  await handleDataChanged(deps);
  return {
    deps,
    state: () => state,
    view: () => colorsStore.selectViewData({ state, i18n: EN_I18N }),
  };
};

describe("colors.handlers", () => {
  it("starts finding where colors are used when the page opens", () => {
    // Opening also focuses the explorer on the next frame.
    vi.stubGlobal("requestAnimationFrame", vi.fn());
    const deps = {
      projectService: { prepareResourceUsage: vi.fn(async () => {}) },
      refs: {},
      store: {},
    };

    try {
      handleAfterMount(deps);
    } finally {
      vi.unstubAllGlobals();
    }

    expect(deps.projectService.prepareResourceUsage).toHaveBeenCalledOnce();
  });

  describe("deleting a color that is used", () => {
    it("lists where it is used instead of deleting it", async () => {
      const { deps, view } = await createPage({
        usage: { usages: [TEXT_STYLE_USAGE], blocksDelete: true },
      });

      await handleItemDelete(deps, {
        _event: { detail: { itemId: "color-1" } },
      });

      expect(deps.projectService.getResourceUsage).toHaveBeenCalledWith({
        resourceType: "colors",
        resourceId: "color-1",
      });
      expect(view()).toMatchObject({
        blockedDeleteItemId: "color-1",
        blockedDeleteItemName: "Color One",
      });
      expect(deps.projectService.deleteColors).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("lists where it is used when deleted from the mobile detail sheet", async () => {
      const { deps, view } = await createPage({
        usage: { usages: [TEXT_STYLE_USAGE], blocksDelete: true },
      });
      deps.store.setSelectedItemId({ itemId: "color-1" });

      await handleMobileDetailDeleteClick(deps);

      expect(view().blockedDeleteItemId).toBe("color-1");
      expect(deps.projectService.deleteColors).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("deletes a color nothing uses", async () => {
      const page = await createPage({
        usage: { usages: [], blocksDelete: false },
      });
      const { deps } = page;

      await handleItemDelete(deps, {
        _event: { detail: { itemId: "color-1" } },
      });

      expect(deps.projectService.deleteColors).toHaveBeenCalledWith({
        colorIds: ["color-1"],
      });
      expect(page.view().blockedDeleteItemId).toBeUndefined();
      expect(
        colorsStore.selectColorItemById(
          { state: page.state() },
          { itemId: "color-1" },
        ),
      ).toBeUndefined();
    });

    it("lists where it is used when the file explorer deletes it", async () => {
      const { deps, view } = await createPage({
        usage: { usages: [TEXT_STYLE_USAGE], blocksDelete: true },
      });

      await handleFileExplorerAction(deps, {
        _event: {
          detail: { itemId: "color-1", item: { value: "delete-item" } },
        },
      });

      expect(view().blockedDeleteItemId).toBe("color-1");
      expect(deps.projectService.deleteColors).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("lists the used colors of a folder instead of deleting it", async () => {
      const { deps, view } = await createPage({
        folderUsage: {
          items: [
            { id: "color-1", name: "Color One", usages: [TEXT_STYLE_USAGE] },
          ],
          blocksDelete: true,
        },
      });

      await handleFileExplorerAction(deps, {
        _event: {
          detail: { itemId: "folder-1", item: { value: "delete-item" } },
        },
      });

      expect(deps.projectService.getResourceFolderUsage).toHaveBeenCalledWith({
        resourceType: "colors",
        folderId: "folder-1",
        characterId: undefined,
      });
      expect(view()).toMatchObject({
        blockedDeleteItemId: undefined,
        blockedDeleteFolderId: "folder-1",
        blockedDeleteFolderName: "Folder One",
      });
      expect(deps.projectService.deleteColors).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("closes the list", async () => {
      const { deps, view } = await createPage({
        usage: { usages: [TEXT_STYLE_USAGE], blocksDelete: true },
      });
      await handleItemDelete(deps, {
        _event: { detail: { itemId: "color-1" } },
      });
      deps.render.mockClear();

      handleBlockedDeleteDialogClose(deps);

      expect(view().blockedDeleteItemId).toBeUndefined();
      expect(deps.render).toHaveBeenCalledOnce();
    });
  });
});
