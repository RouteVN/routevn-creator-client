import { afterEach, describe, expect, it, vi } from "vitest";
import {
  handleAfterMount,
  handleBlockedDeleteDialogClose,
  handleDataChanged,
  handleEditDialogVideoClick,
  handleEditFormAction,
  handleFileExplorerAction,
  handleFileExplorerKeyboardScopeKeyDown,
  handleItemDelete,
  handleMobileDetailDeleteClick,
  handleOutsideVideoClick,
} from "../../src/pages/videos/videos.handlers.js";
import * as videosStore from "../../src/pages/videos/videos.store.js";
import { EN_I18N, FR_I18N } from "../support/i18n.js";

const originalRequestAnimationFrame = globalThis.requestAnimationFrame;

const UNUSED_VIDEO_USAGE = { usages: [], blocksDelete: false };
const USED_VIDEO_USAGE = {
  usages: [{ type: "scene", id: "scene-1", name: "Scene One", lines: [] }],
  blocksDelete: true,
};

// The page's real store over one project, bound to its state the way the
// framework binds it for handlers. `selectView` is the page's view data.
const createDeleteDeps = ({ usage = UNUSED_VIDEO_USAGE, folderUsage } = {}) => {
  const repositoryState = {
    videos: {
      tree: [{ id: "folder-1", children: [{ id: "video-1" }] }],
      items: {
        "folder-1": { id: "folder-1", type: "folder", name: "Folder One" },
        "video-1": {
          id: "video-1",
          type: "video",
          name: "Video One",
          parentId: "folder-1",
        },
      },
    },
    files: { tree: [], items: {} },
  };
  const context = { state: videosStore.createInitialState(), i18n: EN_I18N };
  const store = {};
  for (const [name, storeFunction] of Object.entries(videosStore)) {
    if (typeof storeFunction === "function") {
      store[name] = vi.fn((payload) => storeFunction(context, payload));
    }
  }
  store.setItems({ data: repositoryState.videos });

  return {
    deps: {
      i18n: EN_I18N,
      appService: { showAlert: vi.fn(), showToast: vi.fn() },
      projectService: {
        ensureRepository: vi.fn(async () => {}),
        getState: vi.fn(() => repositoryState),
        getRepositoryState: vi.fn(() => repositoryState),
        getResourceUsage: vi.fn(async () => usage),
        getResourceFolderUsage: vi.fn(async () => folderUsage),
        prepareResourceUsage: vi.fn(async () => {}),
        deleteVideoIfUnused: vi.fn(async () => ({ deleted: true })),
        deleteVideos: vi.fn(async () => ({ valid: true })),
      },
      store,
      refs: {},
      render: vi.fn(),
    },
    selectView: () => videosStore.selectViewData(context),
  };
};

describe("videos handlers", () => {
  afterEach(() => {
    globalThis.requestAnimationFrame = originalRequestAnimationFrame;
  });

  it("pauses playback before closing the preview", () => {
    const calls = [];
    handleOutsideVideoClick({
      refs: {
        videoPreviewElement: {
          tagName: "VIDEO",
          pause: () => calls.push("pause"),
        },
      },
      store: { setVideoNotVisible: () => calls.push("close") },
      render: () => calls.push("render"),
    });

    expect(calls).toEqual(["pause", "close", "render"]);
  });

  it("explains an upload that saved no file in the app language", async () => {
    const appService = {
      pickFiles: vi.fn(async () => ({ name: "clip.mp4" })),
      showAlert: vi.fn(),
      getAppCopy: () => FR_I18N.appPage,
    };

    await handleEditDialogVideoClick({
      appService,
      projectService: { uploadFiles: vi.fn(async () => []) },
      store: {},
      render: vi.fn(),
      i18n: FR_I18N,
    });

    expect(appService.showAlert).toHaveBeenCalledWith({
      message: FR_I18N.videosPage.failedUploadVideo,
      title: FR_I18N.appPage.errorTitle,
    });
  });

  it("can close the preview while its video is still loading", () => {
    const store = { setVideoNotVisible: vi.fn() };
    const render = vi.fn();
    handleOutsideVideoClick({ refs: {}, store, render });

    expect(store.setVideoNotVisible).toHaveBeenCalledOnce();
    expect(render).toHaveBeenCalledOnce();
  });

  it("hydrates video file metadata from repository files on refresh", async () => {
    const repositoryState = {
      files: {
        tree: [],
        items: {
          "file-1": {
            id: "file-1",
            mimeType: "video/mp4",
            size: 2048,
          },
        },
      },
      videos: {
        tree: [{ id: "video-1" }],
        items: {
          "video-1": {
            id: "video-1",
            type: "video",
            name: "Intro",
            fileId: "file-1",
          },
        },
      },
    };
    const deps = {
      projectService: {
        getState: () => repositoryState,
      },
      store: {
        setTagsData: vi.fn(),
        setItems: vi.fn(),
        setSelectedItemId: vi.fn(),
      },
      refs: {
        fileExplorer: {
          selectItem: vi.fn(),
        },
      },
      render: vi.fn(),
    };

    await handleDataChanged(deps);

    expect(deps.store.setItems).toHaveBeenCalledWith({
      data: {
        tree: [{ id: "video-1" }],
        items: {
          "video-1": {
            id: "video-1",
            type: "video",
            name: "Intro",
            fileId: "file-1",
            fileType: "video/mp4",
            fileSize: 2048,
            resolvedTags: [],
          },
        },
      },
    });
  });

  it("opens the selected video preview when Enter is pressed", async () => {
    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();
    const deps = {
      store: {
        selectSelectedItemId: vi.fn(() => "video-1"),
        selectVideoItemById: vi.fn(() => ({
          id: "video-1",
          fileId: "video-file-1",
          fileType: "video/mp4",
        })),
        setVideoVisible: vi.fn(),
      },
      refs: {
        fileExplorer: {
          getSelectedItem: vi.fn(() => ({
            itemId: "video-1",
            isFolder: false,
          })),
        },
      },
      projectService: {
        getFileContent: vi.fn(async () => ({ url: "blob:video-1" })),
      },
      render: vi.fn(),
    };

    handleFileExplorerKeyboardScopeKeyDown(deps, {
      _event: {
        key: "Enter",
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        preventDefault,
        stopPropagation,
      },
    });

    await vi.waitFor(() => {
      expect(deps.store.setVideoVisible).toHaveBeenCalledWith({
        video: {
          url: "blob:video-1",
          fileType: "video/mp4",
          autoplay: true,
          muted: false,
        },
      });
    });
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(stopPropagation).toHaveBeenCalledOnce();
    expect(deps.render).toHaveBeenCalledOnce();
  });

  it("opens the selected video edit dialog when e is pressed", () => {
    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();
    const deps = {
      store: {
        selectSelectedItemId: vi.fn(() => "video-1"),
        selectVideoItemById: vi.fn(() => ({
          id: "video-1",
          name: "Opening",
          description: "Opening movie",
          tagIds: ["tag-1"],
          thumbnailFileId: "thumbnail-1",
        })),
        setSelectedItemId: vi.fn(),
        openEditDialog: vi.fn(),
      },
      refs: {
        fileExplorer: {
          getSelectedItem: vi.fn(() => ({
            itemId: "video-1",
            isFolder: false,
          })),
          selectItem: vi.fn(),
        },
        editForm: {
          reset: vi.fn(),
          setValues: vi.fn(),
        },
      },
      render: vi.fn(),
    };

    handleFileExplorerKeyboardScopeKeyDown(deps, {
      _event: {
        key: "e",
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        preventDefault,
        stopPropagation,
      },
    });

    expect(deps.store.openEditDialog).toHaveBeenCalledWith({
      itemId: "video-1",
      defaultValues: {
        name: "Opening",
        description: "Opening movie",
        tagIds: ["tag-1"],
      },
      previewFileId: "thumbnail-1",
    });
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(stopPropagation).toHaveBeenCalledOnce();
  });

  it("keeps the typed name when the edit dialog replaces the video file", async () => {
    globalThis.requestAnimationFrame = (callback) => {
      callback();
      return 1;
    };
    const updateVideo = vi.fn(async () => ({}));
    const deps = {
      i18n: EN_I18N,
      appService: {
        showAlert: vi.fn(),
      },
      projectService: {
        updateVideo,
        getRepositoryState: () => ({
          videos: {
            items: {},
            tree: [],
          },
          files: {
            items: {},
            tree: [],
          },
        }),
      },
      store: {
        selectEditItemId: vi.fn(() => "video-1"),
        selectEditUploadResult: vi.fn(() => ({
          fileId: "video-file-2",
          thumbnailFileId: "thumbnail-2",
          displayName: "replacement",
          duration: 12,
          dimensions: {
            width: 1920,
            height: 1080,
          },
          fileRecords: [],
        })),
        closeEditDialog: vi.fn(),
        setTagsData: vi.fn(),
        setItems: vi.fn(),
      },
      refs: {},
      render: vi.fn(),
    };

    await handleEditFormAction(deps, {
      _event: {
        detail: {
          actionId: "submit",
          values: {
            name: "Opening",
            description: "Opening movie",
            tagIds: ["tag-1"],
          },
        },
      },
    });

    expect(deps.appService.showAlert).not.toHaveBeenCalled();
    expect(updateVideo).toHaveBeenCalledWith({
      videoId: "video-1",
      fileRecords: [],
      data: {
        fileId: "video-file-2",
        thumbnailFileId: "thumbnail-2",
        name: "Opening",
        duration: 12,
        width: 1920,
        height: 1080,
        description: "Opening movie",
        tagIds: ["tag-1"],
      },
    });
  });

  describe("deleting a video that is used", () => {
    it("lists where it is used instead of deleting it from the grid", async () => {
      const { deps, selectView } = createDeleteDeps({
        usage: USED_VIDEO_USAGE,
      });

      await handleItemDelete(deps, {
        _event: { detail: { itemId: "video-1" } },
      });

      expect(deps.projectService.getResourceUsage).toHaveBeenCalledWith({
        resourceType: "videos",
        resourceId: "video-1",
      });
      expect(selectView()).toMatchObject({
        blockedDeleteItemId: "video-1",
        blockedDeleteItemName: "Video One",
      });
      expect(deps.render).toHaveBeenCalled();
      expect(deps.projectService.deleteVideoIfUnused).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("lists where it is used when deleted from the mobile detail sheet", async () => {
      const { deps, selectView } = createDeleteDeps({
        usage: USED_VIDEO_USAGE,
      });
      deps.store.setSelectedItemId({ itemId: "video-1" });

      await handleMobileDetailDeleteClick(deps, {
        _event: { preventDefault: vi.fn(), stopPropagation: vi.fn() },
      });

      expect(selectView().blockedDeleteItemId).toBe("video-1");
      expect(deps.projectService.deleteVideoIfUnused).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("deletes a video nothing uses", async () => {
      const { deps, selectView } = createDeleteDeps();

      await handleItemDelete(deps, {
        _event: { detail: { itemId: "video-1" } },
      });

      expect(deps.projectService.deleteVideoIfUnused).toHaveBeenCalledWith({
        videoId: "video-1",
        checkTargets: [],
      });
      expect(selectView().blockedDeleteItemId).toBeUndefined();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("reports a delete that did not go ahead", async () => {
      const { deps } = createDeleteDeps();
      deps.projectService.deleteVideoIfUnused.mockResolvedValue({
        deleted: false,
      });

      await handleItemDelete(deps, {
        _event: { detail: { itemId: "video-1" } },
      });

      expect(deps.appService.showAlert).toHaveBeenCalledWith({
        message: "Failed to delete resource.",
      });
    });

    it("lists where it is used when the file explorer deletes it", async () => {
      const { deps, selectView } = createDeleteDeps({
        usage: USED_VIDEO_USAGE,
      });

      await handleFileExplorerAction(deps, {
        _event: {
          detail: { itemId: "video-1", item: { value: "delete-item" } },
        },
      });

      expect(selectView()).toMatchObject({
        blockedDeleteItemId: "video-1",
        blockedDeleteItemName: "Video One",
      });
      expect(deps.projectService.deleteVideos).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("lists the used videos of a folder instead of deleting it", async () => {
      const { deps, selectView } = createDeleteDeps({
        folderUsage: {
          items: [
            {
              id: "video-1",
              name: "Video One",
              usages: USED_VIDEO_USAGE.usages,
            },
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
        resourceType: "videos",
        folderId: "folder-1",
        characterId: undefined,
      });
      expect(selectView()).toMatchObject({
        blockedDeleteItemId: undefined,
        blockedDeleteFolderId: "folder-1",
        blockedDeleteFolderName: "Folder One",
      });
      expect(deps.projectService.deleteVideos).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("closes the list", async () => {
      const { deps, selectView } = createDeleteDeps({
        usage: USED_VIDEO_USAGE,
      });
      await handleItemDelete(deps, {
        _event: { detail: { itemId: "video-1" } },
      });
      deps.render.mockClear();

      handleBlockedDeleteDialogClose(deps);

      expect(selectView()).toMatchObject({
        blockedDeleteItemId: undefined,
        blockedDeleteFolderId: undefined,
      });
      expect(deps.render).toHaveBeenCalledOnce();
    });

    it("starts finding where videos are used when the page mounts", () => {
      globalThis.requestAnimationFrame = (callback) => callback();
      const { deps } = createDeleteDeps();

      handleAfterMount(deps);

      expect(deps.projectService.prepareResourceUsage).toHaveBeenCalledOnce();
    });
  });
});
