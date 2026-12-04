import { produce } from "immer";
import { describe, expect, it, vi } from "vitest";
import * as animationsStore from "../../src/pages/animations/animations.store.js";
import {
  handleAfterMount,
  handleAnimationItemClick,
  handleBlockedDeleteDialogClose,
  handleDataChanged,
  handleFileExplorerAction,
  handleFileExplorerSelectionChanged,
  handleItemDelete,
  handleMobileDetailDeleteClick,
  handleResourceViewBackgroundClick,
} from "../../src/pages/animations/animations.handlers.js";
import { EN_I18N } from "../support/i18n.js";

const SCENE_USAGE = {
  type: "scene",
  id: "scene-1",
  name: "Scene One",
  lines: [],
};

// The page on its real store, with a project of one animation in a folder.
// `usage` and `folderUsage` are what the project's usage index answers.
const createPage = async ({ usage, folderUsage } = {}) => {
  let state = animationsStore.createInitialState();
  const store = new Proxy(
    {},
    {
      get: (_target, name) => (payload) => {
        if (name.startsWith("select")) {
          return animationsStore[name]({ state, i18n: EN_I18N }, payload);
        }
        let result;
        state = produce(state, (draft) => {
          result = animationsStore[name]({ state: draft }, payload);
        });
        return result;
      },
    },
  );
  const repositoryState = {
    project: { resolution: { width: 1280, height: 720 } },
    images: { items: {}, tree: [] },
    animations: {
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
      deleteAnimations: vi.fn(async ({ animationIds }) => {
        const items = { ...repositoryState.animations.items };
        for (const animationId of animationIds) {
          delete items[animationId];
        }
        repositoryState.animations = { items, tree: [{ id: "folder-1" }] };
        return { valid: true };
      }),
    },
  };
  await handleDataChanged(deps);
  return {
    deps,
    state: () => state,
    view: () => animationsStore.selectViewData({ state, i18n: EN_I18N }),
  };
};

describe("animations.handlers", () => {
  it("asks for the animations' thumbnails when the page opens, without waiting for them", () => {
    // Opening also focuses the explorer on the next frame.
    vi.stubGlobal("requestAnimationFrame", vi.fn());
    const deps = {
      projectService: {
        requestAnimationThumbnails: vi.fn(() => new Promise(() => {})),
        prepareResourceUsage: vi.fn(async () => {}),
      },
      refs: {},
      store: {},
    };

    try {
      handleAfterMount(deps);
    } finally {
      vi.unstubAllGlobals();
    }

    expect(
      deps.projectService.requestAnimationThumbnails,
    ).toHaveBeenCalledWith();
    // Finding where animations are used starts too, ahead of a delete.
    expect(deps.projectService.prepareResourceUsage).toHaveBeenCalledOnce();
  });

  describe("deleting an animation that is used", () => {
    it("lists where it is used instead of deleting it", async () => {
      const { deps, view } = await createPage({
        usage: { usages: [SCENE_USAGE], blocksDelete: true },
      });

      await handleItemDelete(deps, {
        _event: { detail: { itemId: "animation-1" } },
      });

      expect(deps.projectService.getResourceUsage).toHaveBeenCalledWith({
        resourceType: "animations",
        resourceId: "animation-1",
      });
      expect(view()).toMatchObject({
        blockedDeleteItemId: "animation-1",
        blockedDeleteItemName: "Animation One",
      });
      expect(deps.projectService.deleteAnimations).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("lists where it is used when deleted from the mobile detail sheet", async () => {
      const { deps, view } = await createPage({
        usage: { usages: [SCENE_USAGE], blocksDelete: true },
      });
      deps.store.setSelectedItemId({ itemId: "animation-1" });

      await handleMobileDetailDeleteClick(deps);

      expect(view().blockedDeleteItemId).toBe("animation-1");
      expect(deps.projectService.deleteAnimations).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("deletes an animation nothing uses", async () => {
      const page = await createPage({
        usage: { usages: [], blocksDelete: false },
      });
      const { deps } = page;

      await handleItemDelete(deps, {
        _event: { detail: { itemId: "animation-1" } },
      });

      expect(deps.projectService.deleteAnimations).toHaveBeenCalledWith({
        animationIds: ["animation-1"],
      });
      expect(page.view().blockedDeleteItemId).toBeUndefined();
      expect(
        animationsStore.selectAnimationItemById(
          { state: page.state() },
          { itemId: "animation-1" },
        ),
      ).toBeUndefined();
    });

    it("lists where it is used when the file explorer deletes it", async () => {
      const { deps, view } = await createPage({
        usage: { usages: [SCENE_USAGE], blocksDelete: true },
      });

      await handleFileExplorerAction(deps, {
        _event: {
          detail: { itemId: "animation-1", item: { value: "delete-item" } },
        },
      });

      expect(view().blockedDeleteItemId).toBe("animation-1");
      expect(deps.projectService.deleteAnimations).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("lists the used animations of a folder instead of deleting it", async () => {
      const { deps, view } = await createPage({
        folderUsage: {
          items: [
            { id: "animation-1", name: "Animation One", usages: [SCENE_USAGE] },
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
        resourceType: "animations",
        folderId: "folder-1",
        characterId: undefined,
      });
      expect(view()).toMatchObject({
        blockedDeleteItemId: undefined,
        blockedDeleteFolderId: "folder-1",
        blockedDeleteFolderName: "Folder One",
      });
      expect(deps.projectService.deleteAnimations).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("closes the list", async () => {
      const { deps, view } = await createPage({
        usage: { usages: [SCENE_USAGE], blocksDelete: true },
      });
      await handleItemDelete(deps, {
        _event: { detail: { itemId: "animation-1" } },
      });
      deps.render.mockClear();

      handleBlockedDeleteDialogClose(deps);

      expect(view().blockedDeleteItemId).toBeUndefined();
      expect(deps.render).toHaveBeenCalledOnce();
    });
  });

  it("clears selection and preview runtime from a resource background click", async () => {
    const deps = {
      store: {
        setSelectedFolderId: vi.fn(),
        setSelectedItemId: vi.fn(),
        setAnimationPreviewVisible: vi.fn(),
        clearPreviewRuntime: vi.fn(),
      },
      refs: {
        fileExplorer: {
          clearSelection: vi.fn(),
        },
      },
      render: vi.fn(),
    };

    await handleResourceViewBackgroundClick(deps);

    expect(deps.store.setSelectedItemId).toHaveBeenCalledWith({
      itemId: undefined,
    });
    expect(deps.store.setAnimationPreviewVisible).toHaveBeenCalledWith({
      visible: false,
    });
    expect(deps.store.clearPreviewRuntime).toHaveBeenCalledOnce();
    expect(deps.refs.fileExplorer.clearSelection).toHaveBeenCalledOnce();
  });

  it("selects an animation from the catalog without logging", () => {
    const deps = {
      store: {
        selectSelectedItemId: vi.fn(() => undefined),
        setSelectedItemId: vi.fn(),
        clearPreviewRuntime: vi.fn(),
        getState: vi.fn(() => ({
          isTouchMode: false,
          isMobileFileExplorerOpen: false,
        })),
      },
      refs: {
        fileExplorer: {
          selectItem: vi.fn(),
        },
      },
      render: vi.fn(),
    };

    handleAnimationItemClick(deps, {
      _event: {
        detail: {
          itemId: "animation-1",
        },
      },
    });

    expect(deps.store.setSelectedItemId).toHaveBeenCalledWith({
      itemId: "animation-1",
    });
    expect(deps.refs.fileExplorer.selectItem).toHaveBeenCalledWith({
      itemId: "animation-1",
    });
  });

  it("selects an animation from the file explorer without logging", () => {
    vi.stubGlobal("requestAnimationFrame", (callback) => {
      callback();
      return 1;
    });

    const deps = {
      store: {
        selectSelectedItemId: vi.fn(() => undefined),
        setSelectedItemId: vi.fn(),
        clearPreviewRuntime: vi.fn(),
        getState: vi.fn(() => ({
          isTouchMode: false,
          isMobileFileExplorerOpen: false,
        })),
      },
      render: vi.fn(),
    };

    handleFileExplorerSelectionChanged(deps, {
      _event: {
        detail: {
          itemId: "animation-1",
          isFolder: false,
        },
      },
    });

    expect(deps.store.setSelectedItemId).toHaveBeenCalledWith({
      itemId: "animation-1",
    });

    vi.unstubAllGlobals();
  });

  it("renders the selected animation in the graphics preview canvas", async () => {
    let animationFrameCallback;
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn((callback) => {
        animationFrameCallback = callback;
        return 7;
      }),
    );
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    const selectedAnimation = {
      id: "animation-1",
      type: "animation",
      name: "Fade",
      animation: {
        type: "update",
        tween: {
          alpha: {
            keyframes: [
              {
                duration: 1000,
                value: 0,
                easing: "linear",
              },
            ],
          },
        },
      },
    };
    let previewRequestId;
    const deps = {
      appService: {
        showToast: vi.fn(),
      },
      graphicsService: {
        init: vi.fn(async () => {}),
        loadAssets: vi.fn(async () => {}),
        render: vi.fn(),
        setAnimationPlaybackMode: vi.fn(),
        setAnimationTime: vi.fn(),
      },
      projectService: {
        getRepositoryState: vi.fn(() => ({
          images: {
            items: {},
          },
          files: {},
        })),
      },
      refs: {
        detailCanvas: {},
        fileExplorer: {
          selectItem: vi.fn(),
        },
      },
      store: {
        selectSelectedItemId: vi
          .fn()
          .mockReturnValueOnce(undefined)
          .mockReturnValue("animation-1"),
        setSelectedItemId: vi.fn(),
        clearPreviewRuntime: vi.fn(),
        getState: vi.fn(() => ({
          isTouchMode: false,
          isMobileFileExplorerOpen: false,
        })),
        selectSelectedAnimation: vi.fn(() => selectedAnimation),
        selectProjectResolution: vi.fn(() => ({
          width: 800,
          height: 600,
        })),
        selectPreviewRuntime: vi.fn(() => ({})),
        setPreviewRuntime: vi.fn(),
        selectImagesData: vi.fn(() => ({
          items: {},
          tree: [],
        })),
        selectAnimationPreviewFrameId: vi.fn(() => undefined),
        clearAnimationPreviewPlayback: vi.fn(),
        selectAnimationPreviewStartedAtMs: vi.fn(() => undefined),
        setAnimationPreviewFrameId: vi.fn(),
        setAnimationPreviewStartedAtMs: vi.fn(),
        setAnimationPreviewRequestId: vi.fn(({ requestId } = {}) => {
          previewRequestId = requestId;
        }),
        selectAnimationPreviewRequestId: vi.fn(() => previewRequestId),
      },
      render: vi.fn(),
    };

    await handleAnimationItemClick(deps, {
      _event: {
        detail: {
          itemId: "animation-1",
        },
      },
    });

    expect(deps.graphicsService.init).toHaveBeenCalledWith({
      canvas: deps.refs.detailCanvas,
      width: 800,
      height: 600,
    });
    expect(deps.graphicsService.render).toHaveBeenCalledTimes(2);
    expect(deps.graphicsService.render).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        elements: expect.arrayContaining([
          expect.objectContaining({ id: "bg", fill: "#000000" }),
        ]),
      }),
    );
    expect(deps.graphicsService.render).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        elements: expect.arrayContaining([
          expect.objectContaining({ id: "bg", fill: "#000000" }),
        ]),
      }),
    );
    expect(deps.graphicsService.setAnimationPlaybackMode).toHaveBeenCalledWith(
      "manual",
    );
    expect(deps.graphicsService.setAnimationTime).toHaveBeenCalledWith(0);
    expect(
      deps.graphicsService.setAnimationTime.mock.invocationCallOrder[0],
    ).toBeLessThan(deps.graphicsService.render.mock.invocationCallOrder[0]);
    expect(deps.store.setAnimationPreviewFrameId).toHaveBeenCalledWith({
      frameId: 7,
    });

    await animationFrameCallback(250);

    expect(deps.store.setAnimationPreviewStartedAtMs).toHaveBeenCalledWith({
      startedAtMs: 250,
    });
    expect(deps.graphicsService.setAnimationTime).toHaveBeenLastCalledWith(0);

    await animationFrameCallback(1250);

    expect(deps.graphicsService.setAnimationTime).toHaveBeenLastCalledWith(999);

    await animationFrameCallback(1600);

    expect(deps.graphicsService.setAnimationTime).toHaveBeenLastCalledWith(999);

    await animationFrameCallback(1800);

    expect(deps.graphicsService.setAnimationTime).toHaveBeenLastCalledWith(999);

    await animationFrameCallback(2300);

    expect(deps.graphicsService.render).toHaveBeenCalledTimes(4);
    expect(deps.graphicsService.render.mock.calls[2][0].animations).toEqual([]);
    expect(deps.graphicsService.setAnimationTime).toHaveBeenLastCalledWith(50);

    vi.unstubAllGlobals();
  });

  it("primes transition previews before revealing the first live frame", async () => {
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn(() => 7),
    );
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    const selectedAnimation = {
      id: "transition-1",
      type: "animation",
      name: "Swipe",
      animation: {
        type: "transition",
        prev: {
          tween: {
            alpha: {
              keyframes: [
                {
                  duration: 1000,
                  value: 0,
                  easing: "linear",
                },
              ],
            },
          },
        },
        mask: [
          {
            kind: "single",
            imageId: "mask-first",
            progressDuration: 1000,
          },
          {
            kind: "single",
            imageId: "mask-second",
            progressDuration: 1000,
          },
        ],
      },
    };
    let previewRequestId;
    const deps = {
      appService: {
        showToast: vi.fn(),
      },
      graphicsService: {
        init: vi.fn(async () => {}),
        loadAssets: vi.fn(async () => {}),
        render: vi.fn(),
        setAnimationPlaybackMode: vi.fn(),
        setAnimationTime: vi.fn(),
      },
      projectService: {
        getRepositoryState: vi.fn(() => ({
          images: {
            items: {
              "mask-first": {
                id: "mask-first",
                type: "image",
                fileId: "mask-first.png",
              },
              "mask-second": {
                id: "mask-second",
                type: "image",
                fileId: "mask-second.png",
              },
            },
          },
          files: {},
        })),
        getFileContent: vi.fn(async (fileId) => ({
          url: `asset://${fileId}`,
          type: "image/png",
        })),
      },
      refs: {
        detailCanvas: {},
        fileExplorer: {
          selectItem: vi.fn(),
        },
      },
      store: {
        selectSelectedItemId: vi
          .fn()
          .mockReturnValueOnce(undefined)
          .mockReturnValue("transition-1"),
        setSelectedItemId: vi.fn(),
        clearPreviewRuntime: vi.fn(),
        getState: vi.fn(() => ({
          isTouchMode: false,
          isMobileFileExplorerOpen: false,
        })),
        selectSelectedAnimation: vi.fn(() => selectedAnimation),
        selectProjectResolution: vi.fn(() => ({
          width: 800,
          height: 600,
        })),
        selectPreviewRuntime: vi.fn(() => ({})),
        setPreviewRuntime: vi.fn(),
        selectImagesData: vi.fn(() => ({
          items: {
            "mask-first": {
              id: "mask-first",
              type: "image",
              fileId: "mask-first.png",
            },
            "mask-second": {
              id: "mask-second",
              type: "image",
              fileId: "mask-second.png",
            },
          },
          tree: [],
        })),
        selectAnimationPreviewFrameId: vi.fn(() => undefined),
        clearAnimationPreviewPlayback: vi.fn(),
        selectAnimationPreviewStartedAtMs: vi.fn(() => undefined),
        setAnimationPreviewFrameId: vi.fn(),
        setAnimationPreviewStartedAtMs: vi.fn(),
        setAnimationPreviewRequestId: vi.fn(({ requestId } = {}) => {
          previewRequestId = requestId;
        }),
        selectAnimationPreviewRequestId: vi.fn(() => previewRequestId),
        setAnimationPreviewVisible: vi.fn(),
      },
      render: vi.fn(),
    };

    await handleAnimationItemClick(deps, {
      _event: {
        detail: {
          itemId: "transition-1",
        },
      },
    });

    expect(deps.graphicsService.render).toHaveBeenCalledTimes(4);
    expect(deps.graphicsService.loadAssets).toHaveBeenCalledWith({
      "mask-first.png": {
        type: "image/png",
        url: "asset://mask-first.png",
      },
      "mask-second.png": {
        type: "image/png",
        url: "asset://mask-second.png",
      },
    });
    expect(deps.graphicsService.render.mock.calls[0][0].animations).toEqual([]);
    expect(
      deps.graphicsService.render.mock.calls[1][0].animations[0].type,
    ).toBe("transition");
    expect(deps.graphicsService.render.mock.calls[2][0].animations).toEqual([]);
    expect(
      deps.graphicsService.render.mock.calls[3][0].animations[0].type,
    ).toBe("transition");
    expect(deps.store.setAnimationPreviewVisible).toHaveBeenLastCalledWith({
      visible: true,
    });

    vi.unstubAllGlobals();
  });
});
