import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EN_I18N } from "../support/i18n.js";
import { createTestFontFile } from "../support/fontFixtures.js";

const { generateIdMock, processPendingUploadsMock } = vi.hoisted(() => ({
  generateIdMock: vi.fn(() => "font-123"),
  processPendingUploadsMock: vi.fn(),
}));

vi.mock("../../src/internal/id.js", () => ({
  generateId: generateIdMock,
}));

vi.mock(
  "../../src/internal/ui/resourcePages/media/processPendingUploads.js",
  () => ({
    processPendingUploads: processPendingUploadsMock,
  }),
);

import {
  handleAfterMount,
  handleBlockedDeleteDialogClose,
  handleDataChanged,
  handleEditFormAction,
  handleFileExplorerAction,
  handleFilesDropRejected,
  handleItemDelete,
  handleMobileDetailDeleteClick,
  handleUploadClick,
} from "../../src/pages/fonts/fonts.handlers.js";
import * as fontsStore from "../../src/pages/fonts/fonts.store.js";

const UNUSED_FONT_USAGE = { usages: [], blocksDelete: false };
const USED_FONT_USAGE = {
  usages: [{ type: "textStyle", id: "text-style-1", name: "Text Style One" }],
  blocksDelete: true,
};

// The page's real store over one project, bound to its state the way the
// framework binds it for handlers. `selectView` is the page's view data.
const createDeleteDeps = ({ usage = UNUSED_FONT_USAGE, folderUsage } = {}) => {
  const repositoryState = {
    fonts: {
      tree: [{ id: "folder-1", children: [{ id: "font-1" }] }],
      items: {
        "folder-1": { id: "folder-1", type: "folder", name: "Folder One" },
        "font-1": {
          id: "font-1",
          type: "font",
          name: "Font One",
          parentId: "folder-1",
        },
      },
    },
    files: { tree: [], items: {} },
  };
  const context = { state: fontsStore.createInitialState(), i18n: EN_I18N };
  const store = {};
  for (const [name, storeFunction] of Object.entries(fontsStore)) {
    if (typeof storeFunction === "function") {
      store[name] = vi.fn((payload) => storeFunction(context, payload));
    }
  }
  store.setItems({ data: repositoryState.fonts });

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
        deleteFonts: vi.fn(async () => ({ valid: true })),
      },
      store,
      refs: {},
      render: vi.fn(),
    },
    selectView: () => fontsStore.selectViewData(context),
  };
};

describe("fonts handlers", () => {
  beforeEach(() => {
    generateIdMock.mockClear();
    processPendingUploadsMock.mockReset();
  });

  it("hydrates font file metadata from repository files on refresh", async () => {
    const repositoryState = {
      files: {
        tree: [],
        items: {
          "file-1": {
            id: "file-1",
            mimeType: "font/woff2",
            size: 2048,
          },
        },
      },
      fonts: {
        tree: [{ id: "font-1" }],
        items: {
          "font-1": {
            id: "font-1",
            type: "font",
            name: "Inter",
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
        tree: [{ id: "font-1" }],
        items: {
          "font-1": {
            id: "font-1",
            type: "font",
            name: "Inter",
            fileId: "file-1",
            fileType: "font/woff2",
            fileSize: 2048,
            resolvedTags: [],
          },
        },
      },
    });
  });

  it("marks pending uploads with the created font id before creating", async () => {
    const file = createTestFontFile({
      name: "inter.ttf",
      weight: 400,
    });
    const uploadResult = {
      fileId: "file-1",
      fileRecords: [{ id: "file-1" }],
      displayName: "Inter",
      fontName: "Inter",
      fileName: "inter.ttf",
      fileSize: 2048,
      fileType: "font/ttf",
    };
    const removePendingUpload = vi.fn();
    processPendingUploadsMock.mockImplementation(
      async ({ files, processFile }) => {
        await processFile({
          file: files[0],
          pendingUploadId: "pending-font-1",
          removePendingUpload,
        });
        return { status: "ok", successfulUploadCount: 1 };
      },
    );

    const deps = {
      i18n: EN_I18N,
      appService: {
        pickFiles: vi.fn(async () => [file]),
        showAlert: vi.fn(),
      },
      projectService: {
        uploadFiles: vi.fn(async () => [uploadResult]),
        createFont: vi.fn(async () => ({ valid: true })),
        getState: vi.fn(() => ({
          fonts: {
            tree: [],
            items: {
              "font-123": {
                id: "font-123",
                type: "font",
                name: "Inter",
                fileId: "file-1",
              },
            },
          },
          files: {
            tree: [],
            items: {},
          },
        })),
        subscribeProjectState: vi.fn(() => () => {}),
      },
      store: {
        updatePendingUpload: vi.fn(),
        setTagsData: vi.fn(),
        setItems: vi.fn(),
        setSelectedItemId: vi.fn(),
      },
      render: vi.fn(),
      refs: {
        fileExplorer: {
          selectItem: vi.fn(),
        },
      },
    };

    await handleUploadClick(deps, {
      _event: {
        detail: {
          groupId: "folder-1",
        },
      },
    });

    expect(deps.appService.pickFiles).toHaveBeenCalledWith({
      accept: ".ttf,.otf,.woff2",
      multiple: true,
      resume: { type: "upload", groupId: "folder-1" },
      interruptedPick: undefined,
    });
    expect(uploadResult.fontCapabilities).toEqual({
      kind: "static",
      defaultWeight: 400,
      minWeight: 400,
      maxWeight: 400,
    });
    expect(deps.store.updatePendingUpload).toHaveBeenCalledWith({
      itemId: "pending-font-1",
      updates: {
        resolvedItemId: "font-123",
      },
    });
    expect(deps.projectService.createFont).toHaveBeenCalledWith({
      fontId: "font-123",
      fileRecords: uploadResult.fileRecords,
      data: expect.objectContaining({
        type: "font",
        name: "Inter",
        fileId: "file-1",
        fontFamily: "Inter",
        minWeight: 400,
        defaultWeight: 400,
        maxWeight: 400,
      }),
      parentId: "folder-1",
      position: "last",
    });
    expect(removePendingUpload).toHaveBeenCalledTimes(1);
  });

  it("rejects unsupported TTC uploads before uploading", async () => {
    const file = createTestFontFile({
      name: "collection.ttc",
      type: "font/collection",
    });
    const deps = {
      i18n: EN_I18N,
      appService: {
        pickFiles: vi.fn(async () => [file]),
        showAlert: vi.fn(),
      },
      projectService: {
        uploadFiles: vi.fn(),
      },
      store: {},
    };

    await handleUploadClick(deps, {
      _event: {
        detail: {
          groupId: "folder-1",
        },
      },
    });

    expect(deps.projectService.uploadFiles).not.toHaveBeenCalled();
    expect(processPendingUploadsMock).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining("WOFF2"),
      }),
    );
  });

  it("shows an alert and rejects WOFF1 uploads before uploading", async () => {
    const file = new File(["legacy woff"], "legacy.woff", {
      type: "font/woff",
    });
    const deps = {
      i18n: EN_I18N,
      appService: {
        pickFiles: vi.fn(async () => [file]),
        showAlert: vi.fn(),
      },
      projectService: {
        uploadFiles: vi.fn(),
      },
      store: {},
    };

    await handleUploadClick(deps, {
      _event: {
        detail: {
          groupId: "folder-1",
        },
      },
    });

    expect(deps.projectService.uploadFiles).not.toHaveBeenCalled();
    expect(processPendingUploadsMock).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message:
        "Invalid file format. Please upload a TTF, OTF, or WOFF2 font file.",
      title: "Warning",
    });
  });

  it("shows an alert when a WOFF1 file is rejected during drag and drop", () => {
    const deps = {
      i18n: EN_I18N,
      appService: {
        showAlert: vi.fn(),
      },
    };

    handleFilesDropRejected(deps, {
      _event: {
        detail: {
          rejectedFiles: [
            new File(["legacy woff"], "legacy.woff", {
              type: "font/woff",
            }),
          ],
        },
      },
    });

    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message:
        "Invalid file format. Please upload a TTF, OTF, or WOFF2 font file.",
      title: "Warning",
    });
  });

  it("rejects replacements with unknown weights when metadata would become stale", async () => {
    const deps = {
      i18n: EN_I18N,
      appService: {
        showAlert: vi.fn(),
      },
      projectService: {
        updateFont: vi.fn(),
      },
      store: {
        selectEditItemId: vi.fn(() => "font-1"),
        selectEditUploadResult: vi.fn(() => ({
          fileId: "file-new",
          fontName: "Unknown Font",
          fontCapabilities: {
            kind: "unrestricted",
          },
        })),
        selectFontItemById: vi.fn(() => ({
          id: "font-1",
          minWeight: 400,
          defaultWeight: 400,
          maxWeight: 400,
        })),
      },
    };

    await handleEditFormAction(deps, {
      _event: {
        detail: {
          actionId: "submit",
          values: {
            name: "Updated Font",
            description: "",
            tagIds: [],
          },
        },
      },
    });

    expect(deps.projectService.updateFont).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining("could not be read"),
      }),
    );
  });

  describe("deleting a font that is used", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("lists where it is used instead of deleting it from the grid", async () => {
      const { deps, selectView } = createDeleteDeps({
        usage: USED_FONT_USAGE,
      });

      await handleItemDelete(deps, {
        _event: { detail: { itemId: "font-1" } },
      });

      expect(deps.projectService.getResourceUsage).toHaveBeenCalledWith({
        resourceType: "fonts",
        resourceId: "font-1",
      });
      expect(selectView()).toMatchObject({
        blockedDeleteItemId: "font-1",
        blockedDeleteItemName: "Font One",
      });
      expect(deps.render).toHaveBeenCalled();
      expect(deps.projectService.deleteFonts).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("lists where it is used when deleted from the mobile detail sheet", async () => {
      const { deps, selectView } = createDeleteDeps({
        usage: USED_FONT_USAGE,
      });
      deps.store.setSelectedItemId({ itemId: "font-1" });

      await handleMobileDetailDeleteClick(deps, {
        _event: { preventDefault: vi.fn(), stopPropagation: vi.fn() },
      });

      expect(selectView().blockedDeleteItemId).toBe("font-1");
      expect(deps.projectService.deleteFonts).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("deletes a font nothing uses", async () => {
      const { deps, selectView } = createDeleteDeps();

      await handleItemDelete(deps, {
        _event: { detail: { itemId: "font-1" } },
      });

      expect(deps.projectService.deleteFonts).toHaveBeenCalledWith({
        fontIds: ["font-1"],
      });
      expect(selectView().blockedDeleteItemId).toBeUndefined();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("lists where it is used when the file explorer deletes it", async () => {
      const { deps, selectView } = createDeleteDeps({
        usage: USED_FONT_USAGE,
      });

      await handleFileExplorerAction(deps, {
        _event: {
          detail: { itemId: "font-1", item: { value: "delete-item" } },
        },
      });

      expect(selectView()).toMatchObject({
        blockedDeleteItemId: "font-1",
        blockedDeleteItemName: "Font One",
      });
      expect(deps.projectService.deleteFonts).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("lists the used fonts of a folder instead of deleting it", async () => {
      const { deps, selectView } = createDeleteDeps({
        folderUsage: {
          items: [
            { id: "font-1", name: "Font One", usages: USED_FONT_USAGE.usages },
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
        resourceType: "fonts",
        folderId: "folder-1",
        characterId: undefined,
      });
      expect(selectView()).toMatchObject({
        blockedDeleteItemId: undefined,
        blockedDeleteFolderId: "folder-1",
        blockedDeleteFolderName: "Folder One",
      });
      expect(deps.projectService.deleteFonts).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("closes the list", async () => {
      const { deps, selectView } = createDeleteDeps({
        usage: USED_FONT_USAGE,
      });
      await handleItemDelete(deps, {
        _event: { detail: { itemId: "font-1" } },
      });
      deps.render.mockClear();

      handleBlockedDeleteDialogClose(deps);

      expect(selectView()).toMatchObject({
        blockedDeleteItemId: undefined,
        blockedDeleteFolderId: undefined,
      });
      expect(deps.render).toHaveBeenCalledOnce();
    });

    it("starts finding where fonts are used when the page mounts", () => {
      vi.stubGlobal("requestAnimationFrame", (callback) => callback());
      const { deps } = createDeleteDeps();

      handleAfterMount(deps);

      expect(deps.projectService.prepareResourceUsage).toHaveBeenCalledOnce();
    });
  });
});
