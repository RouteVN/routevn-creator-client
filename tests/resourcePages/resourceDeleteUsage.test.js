import { describe, expect, it, vi } from "vitest";
import {
  checkResourceDeletable,
  closeBlockedDeleteDialog,
  createBlockedDeleteState,
  openBlockedDeleteDialog,
  openBlockedFolderDeleteDialog,
  prepareResourceUsage,
  selectBlockedDeleteViewData,
} from "../../src/internal/ui/resourcePages/resourceDeleteUsage.js";
import {
  createCharacterSpritesFileExplorerHandlers,
  createControlsFileExplorerHandlers,
  createLayoutsFileExplorerHandlers,
  createResourceFileExplorerHandlers,
} from "../../src/internal/ui/fileExplorer.js";

const COPY = {
  errorTitle: "Error",
  failedDeleteResource: "Failed to delete resource.",
};

const SCENE_USAGE = {
  type: "scene",
  id: "scene-1",
  name: "Opening",
  lines: [],
};

// A page store over real state, as the framework binds the page's actions.
const createStore = () => {
  const state = createBlockedDeleteState();
  return {
    state,
    store: {
      openBlockedDeleteDialog: (payload) =>
        openBlockedDeleteDialog({ state }, payload),
      openBlockedFolderDeleteDialog: (payload) =>
        openBlockedFolderDeleteDialog({ state }, payload),
    },
  };
};

const createDeps = ({ usage, folderUsage, repositoryState = {} } = {}) => {
  const { state, store } = createStore();
  return {
    state,
    store,
    render: vi.fn(),
    i18n: { dateTime: {} },
    appService: {
      showAlert: vi.fn(),
      reportError: vi.fn(),
      getAppCopy: () => ({}),
    },
    projectService: {
      ensureRepository: vi.fn(async () => {}),
      getState: vi.fn(() => repositoryState),
      getResourceUsage: vi.fn(async () => usage),
      getResourceFolderUsage: vi.fn(async () => folderUsage),
      deleteSounds: vi.fn(async () => ({ valid: true })),
      deleteTextStyles: vi.fn(async () => ({ valid: true })),
      deleteAssetPacks: vi.fn(async () => ({ valid: true })),
    },
  };
};

describe("resourceDeleteUsage", () => {
  it("names the item or the folder whose delete is blocked", () => {
    const state = createBlockedDeleteState();
    const items = {
      "sound-1": { id: "sound-1", type: "sound", name: "Theme" },
      "folder-1": { id: "folder-1", type: "folder", name: "Music" },
    };

    openBlockedDeleteDialog({ state }, { itemId: "sound-1" });
    expect(selectBlockedDeleteViewData({ state, items })).toEqual({
      blockedDeleteItemId: "sound-1",
      blockedDeleteItemName: "Theme",
      blockedDeleteFolderId: undefined,
      blockedDeleteFolderName: "",
    });

    closeBlockedDeleteDialog({ state });
    openBlockedFolderDeleteDialog({ state }, { folderId: "folder-1" });
    expect(selectBlockedDeleteViewData({ state, items })).toEqual({
      blockedDeleteItemId: undefined,
      blockedDeleteItemName: "",
      blockedDeleteFolderId: "folder-1",
      blockedDeleteFolderName: "Music",
    });
  });

  it("lists where an item is used instead of letting it be deleted", async () => {
    const deps = createDeps({
      usage: { usages: [SCENE_USAGE], blocksDelete: true },
    });

    await expect(
      checkResourceDeletable(deps, {
        resourceType: "sounds",
        itemId: "sound-1",
        copy: COPY,
      }),
    ).resolves.toBe(false);

    expect(deps.projectService.getResourceUsage).toHaveBeenCalledWith({
      resourceType: "sounds",
      resourceId: "sound-1",
    });
    expect(deps.state.blockedDeleteItemId).toBe("sound-1");
    expect(deps.render).toHaveBeenCalledOnce();
  });

  it("lets an item nothing uses be deleted", async () => {
    const deps = createDeps({ usage: { usages: [], blocksDelete: false } });

    await expect(
      checkResourceDeletable(deps, {
        resourceType: "sounds",
        itemId: "sound-1",
        copy: COPY,
      }),
    ).resolves.toBe(true);

    expect(deps.state.blockedDeleteItemId).toBeUndefined();
    expect(deps.render).not.toHaveBeenCalled();
  });

  it("checks a sprite folder in the character that owns it", async () => {
    const deps = createDeps({
      folderUsage: {
        items: [{ id: "sprite-1", name: "Smile", usages: [SCENE_USAGE] }],
        blocksDelete: true,
      },
    });

    await expect(
      checkResourceDeletable(deps, {
        resourceType: "sprites",
        itemId: "folder-1",
        isFolder: true,
        characterId: "character-1",
        copy: COPY,
      }),
    ).resolves.toBe(false);

    expect(deps.projectService.getResourceFolderUsage).toHaveBeenCalledWith({
      resourceType: "sprites",
      folderId: "folder-1",
      characterId: "character-1",
    });
    expect(deps.state.blockedDeleteFolderId).toBe("folder-1");
  });

  it("reports a check that fails and does not delete", async () => {
    const deps = createDeps();
    deps.projectService.getResourceUsage.mockRejectedValue(
      new Error("scene could not be read"),
    );
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    await expect(
      checkResourceDeletable(deps, {
        resourceType: "sounds",
        itemId: "sound-1",
        copy: COPY,
      }),
    ).resolves.toBe(false);

    expect(deps.appService.showAlert).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Error" }),
    );
    expect(deps.appService.showAlert.mock.calls[0][0].message).toMatch(
      /^Failed to delete resource\./,
    );
    expect(deps.state.blockedDeleteItemId).toBeUndefined();
    consoleError.mockRestore();
  });

  it("starts finding where resources are used and reports a failure only in the log", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const projectService = {
      prepareResourceUsage: vi.fn(async () => {
        throw new Error("scene could not be read");
      }),
    };

    prepareResourceUsage({ projectService });
    await Promise.resolve();
    await Promise.resolve();

    expect(projectService.prepareResourceUsage).toHaveBeenCalledOnce();
    expect(consoleError).toHaveBeenCalledOnce();
    consoleError.mockRestore();
  });
});

describe("the file explorer's delete check", () => {
  const deleteEvent = (itemId) => ({
    _event: { detail: { itemId, item: { value: "delete-item" } } },
  });

  const soundsState = {
    sounds: {
      items: {
        "folder-1": { id: "folder-1", type: "folder", name: "Music" },
        "sound-1": { id: "sound-1", type: "sound", name: "Theme" },
      },
      tree: [{ id: "folder-1", children: [{ id: "sound-1" }] }],
    },
  };

  it("lists where a used item is used, through the page", async () => {
    const deps = createDeps({
      usage: { usages: [SCENE_USAGE], blocksDelete: true },
      repositoryState: soundsState,
    });
    const showDeleteBlocked = vi.fn();
    const handlers = createResourceFileExplorerHandlers({
      resourceType: "sounds",
      showDeleteBlocked,
    });

    await handlers.handleFileExplorerAction(deps, deleteEvent("sound-1"));

    expect(showDeleteBlocked).toHaveBeenCalledWith({
      deps,
      itemId: "sound-1",
      isFolder: false,
    });
    expect(deps.projectService.deleteSounds).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
  });

  it("checks every item in a folder", async () => {
    const deps = createDeps({
      folderUsage: {
        items: [{ id: "sound-1", name: "Theme", usages: [SCENE_USAGE] }],
        blocksDelete: true,
      },
      repositoryState: soundsState,
    });
    const showDeleteBlocked = vi.fn();
    const handlers = createResourceFileExplorerHandlers({
      resourceType: "sounds",
      showDeleteBlocked,
    });

    await handlers.handleFileExplorerAction(deps, deleteEvent("folder-1"));

    expect(deps.projectService.getResourceFolderUsage).toHaveBeenCalledWith({
      resourceType: "sounds",
      folderId: "folder-1",
      characterId: undefined,
    });
    expect(showDeleteBlocked).toHaveBeenCalledWith({
      deps,
      itemId: "folder-1",
      isFolder: true,
    });
    expect(deps.projectService.deleteSounds).not.toHaveBeenCalled();
  });

  it("alerts when the page has no list of places", async () => {
    const deps = createDeps({
      usage: { usages: [SCENE_USAGE], blocksDelete: true },
      repositoryState: soundsState,
    });
    const handlers = createResourceFileExplorerHandlers({
      resourceType: "sounds",
    });

    await handlers.handleFileExplorerAction(deps, deleteEvent("sound-1"));

    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: "Cannot delete resource, it is currently in use.",
    });
    expect(deps.projectService.deleteSounds).not.toHaveBeenCalled();
  });

  it("deletes an item nothing uses", async () => {
    const deps = createDeps({
      usage: { usages: [], blocksDelete: false },
      repositoryState: soundsState,
    });
    const handlers = createResourceFileExplorerHandlers({
      resourceType: "sounds",
      showDeleteBlocked: vi.fn(),
    });

    await handlers.handleFileExplorerAction(deps, deleteEvent("sound-1"));

    expect(deps.projectService.deleteSounds).toHaveBeenCalledWith({
      soundIds: ["sound-1"],
    });
  });

  it("keeps the last text style before it looks for uses", async () => {
    const deps = createDeps({
      repositoryState: {
        textStyles: {
          items: { "style-1": { id: "style-1", type: "textStyle" } },
          tree: [{ id: "style-1" }],
        },
      },
    });
    const showDeleteBlocked = vi.fn();
    const handlers = createResourceFileExplorerHandlers({
      resourceType: "textStyles",
      copy: {
        minimumTextStyleRequired: "At least one text style must remain.",
      },
      showDeleteBlocked,
    });

    await handlers.handleFileExplorerAction(deps, deleteEvent("style-1"));

    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: "At least one text style must remain.",
    });
    expect(deps.projectService.getResourceUsage).not.toHaveBeenCalled();
    expect(showDeleteBlocked).not.toHaveBeenCalled();
    expect(deps.projectService.deleteTextStyles).not.toHaveBeenCalled();
  });

  // Each explorer that looks for uses before it deletes, with an item to
  // delete and the method that would delete it.
  const EXPLORERS = [
    {
      name: "a resource explorer",
      createHandlers: () =>
        createResourceFileExplorerHandlers({
          resourceType: "sounds",
          copy: COPY,
          showDeleteBlocked: vi.fn(),
        }),
      itemId: "sound-1",
      repositoryState: soundsState,
      deleteMethod: "deleteSounds",
    },
    {
      name: "the layouts explorer",
      createHandlers: () =>
        createLayoutsFileExplorerHandlers({
          copy: COPY,
          showDeleteBlocked: vi.fn(),
        }),
      itemId: "layout-1",
      repositoryState: {
        layouts: {
          items: { "layout-1": { id: "layout-1", type: "layout" } },
          tree: [{ id: "layout-1" }],
        },
      },
      deleteMethod: "deleteLayoutItem",
    },
    {
      name: "the controls explorer",
      createHandlers: () =>
        createControlsFileExplorerHandlers({
          copy: COPY,
          showDeleteBlocked: vi.fn(),
        }),
      itemId: "control-1",
      repositoryState: {
        controls: {
          items: { "control-1": { id: "control-1", type: "control" } },
          tree: [{ id: "control-1" }],
        },
      },
      deleteMethod: "deleteControlItem",
    },
    {
      name: "the sprites explorer",
      createHandlers: () =>
        createCharacterSpritesFileExplorerHandlers({
          getCharacterId: () => "character-1",
          copy: COPY,
          showDeleteBlocked: vi.fn(),
        }),
      itemId: "sprite-1",
      repositoryState: {
        characters: {
          items: {
            "character-1": {
              id: "character-1",
              type: "character",
              sprites: {
                items: { "sprite-1": { id: "sprite-1", type: "image" } },
                tree: [{ id: "sprite-1" }],
              },
            },
          },
          tree: [{ id: "character-1" }],
        },
      },
      deleteMethod: "deleteCharacterSpriteItem",
    },
  ];

  it.each(EXPLORERS)(
    "reports a failed search for uses in $name and deletes nothing",
    async ({ createHandlers, itemId, repositoryState, deleteMethod }) => {
      const deps = createDeps({ repositoryState });
      const error = new Error("scene could not be read");
      deps.projectService.getResourceUsage.mockRejectedValue(error);
      deps.projectService[deleteMethod] = vi.fn(async () => ({ valid: true }));
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      await expect(
        createHandlers().handleFileExplorerAction(deps, deleteEvent(itemId)),
      ).resolves.toBeUndefined();

      expect(deps.appService.showAlert).toHaveBeenCalledOnce();
      expect(deps.appService.showAlert.mock.calls[0][0].title).toBe("Error");
      expect(deps.appService.showAlert.mock.calls[0][0].message).toMatch(
        /^Failed to delete resource\./,
      );
      expect(deps.appService.reportError).toHaveBeenCalledWith(error, {
        operation: "resourcePage.mutation",
      });
      expect(deps.projectService[deleteMethod]).not.toHaveBeenCalled();
      consoleError.mockRestore();
    },
  );

  it("deletes an asset pack without looking for uses", async () => {
    const deps = createDeps({
      repositoryState: {
        assetPacks: {
          items: { "pack-1": { id: "pack-1", type: "assetPack" } },
          tree: [{ id: "pack-1" }],
        },
      },
    });
    const handlers = createResourceFileExplorerHandlers({
      resourceType: "assetPacks",
    });

    await handlers.handleFileExplorerAction(deps, deleteEvent("pack-1"));

    expect(deps.projectService.getResourceUsage).not.toHaveBeenCalled();
    expect(deps.projectService.deleteAssetPacks).toHaveBeenCalled();
  });
});
