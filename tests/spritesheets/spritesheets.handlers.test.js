import { afterEach, describe, expect, it, vi } from "vitest";
import { EN_I18N } from "../support/i18n.js";
import {
  handleAfterMount,
  handleFilesDropped,
  handleBlockedDeleteDialogClose,
  handleDialogAtlasSourceClick,
  handleDialogFormAction,
  handleFileExplorerAction,
  handleItemDelete,
  handleMobileDetailDeleteClick,
  handleSpritesheetItemDoubleClick,
} from "../../src/pages/spritesheets/spritesheets.handlers.js";
import * as spritesheetsStore from "../../src/pages/spritesheets/spritesheets.store.js";

const UNUSED_SPRITESHEET_USAGE = { usages: [], blocksDelete: false };
const USED_SPRITESHEET_USAGE = {
  usages: [{ type: "scene", id: "scene-1", name: "Scene One", lines: [] }],
  blocksDelete: true,
};

// The page's real store over one project, bound to its state the way the
// framework binds it for handlers. `selectView` is the page's view data.
const createDeleteDeps = ({
  usage = UNUSED_SPRITESHEET_USAGE,
  folderUsage,
} = {}) => {
  const repositoryState = {
    spritesheets: {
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
    files: { tree: [], items: {} },
  };
  const context = {
    state: spritesheetsStore.createInitialState(),
    i18n: EN_I18N,
  };
  const store = {};
  for (const [name, storeFunction] of Object.entries(spritesheetsStore)) {
    if (typeof storeFunction === "function") {
      store[name] = vi.fn((payload) => storeFunction(context, payload));
    }
  }
  store.setItems({ data: repositoryState.spritesheets });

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
        deleteSpritesheets: vi.fn(async () => ({ valid: true })),
      },
      store,
      refs: {},
      render: vi.fn(),
    },
    selectView: () => spritesheetsStore.selectViewData(context),
  };
};

const existingSpritesheet = {
  id: "spritesheet-1",
  type: "spritesheet",
  name: "Walk Cycle",
  fileId: "sheet-file",
  width: 128,
  height: 128,
  sheetWidth: 512,
  sheetHeight: 128,
  frameCount: 4,
  jsonData: {},
  animations: {},
};

const createDialogDeps = ({
  dialogMode,
  dialogItemId,
  existingItem,
  sourceFiles,
  createsEmpty = false,
  confirmReplace = true,
} = {}) => {
  const appService = {
    showAlert: vi.fn(),
    showDialog: vi.fn(async () => confirmReplace),
    getAppCopy: vi.fn(() => ({})),
    navigate: vi.fn(),
    getPayload: vi.fn(() => ({ p: "project-1" })),
  };
  const projectService = {
    validateImageUploadFiles: vi.fn(async (files) => ({
      files,
      rejected: [],
      limit: 4096,
    })),
    uploadFiles: vi.fn(async ([file]) => [
      {
        fileId: `${file.name}-file`,
        fileRecords: [],
        dimensions: {
          width: 512,
          height: 128,
        },
      },
    ]),
    createSpritesheet: vi.fn(async () => ({})),
    updateSpritesheet: vi.fn(async () => ({})),
    getRepositoryState: vi.fn(() => ({
      spritesheets: {
        items: {},
        tree: [],
      },
      files: {
        items: {},
        tree: [],
      },
    })),
  };
  const store = {
    selectIsDialogSubmitting: vi.fn(() => false),
    setDialogSubmitting: vi.fn(),
    selectDialogCreatesEmpty: vi.fn(() => createsEmpty),
    selectDialogMode: vi.fn(() => dialogMode),
    selectDialogItemId: vi.fn(() => dialogItemId),
    selectDialogParentId: vi.fn(() => undefined),
    selectDialogImportData: vi.fn(() => undefined),
    selectDialogDraftAnimations: vi.fn(() => ({})),
    selectDialogSourceFiles: vi.fn(() => sourceFiles),
    selectDialogPreviewUrl: vi.fn(() => undefined),
    selectItemById: vi.fn(() => existingItem),
    selectSelectedItemId: vi.fn(() => undefined),
    setSelectedItemId: vi.fn(),
    setItems: vi.fn(),
    setTagsData: vi.fn(),
    closeDialog: vi.fn(),
  };

  return {
    i18n: EN_I18N,
    appService,
    projectService,
    refs: {},
    render: vi.fn(),
    store,
  };
};

const submitDialog = (deps, values) =>
  handleDialogFormAction(deps, {
    _event: {
      detail: {
        actionId: "submit",
        values,
      },
    },
  });

describe("spritesheets dialog form action", () => {
  it.each(["sheet.png", "atlas.json"])(
    "rejects a dropped atlas as a unit when %s is oversized",
    async (oversized) => {
      const files = ["sheet.png", "atlas.json"].map((name) => ({
        name,
        size: name === oversized ? 52_428_801 : 5,
      }));
      const showAlert = vi.fn();
      await handleFilesDropped(
        { appService: { showAlert }, i18n: EN_I18N },
        { _event: { detail: { files } } },
      );
      expect(showAlert).toHaveBeenCalledTimes(1);
      expect(showAlert.mock.calls[0][0].message).toBe(
        `${oversized} exceeds the 50 MB limit.`,
      );
    },
  );

  it("removes the default frame size when editing with empty size fields", async () => {
    const deps = createDialogDeps({
      dialogMode: "edit",
      dialogItemId: "spritesheet-1",
      existingItem: existingSpritesheet,
    });

    await submitDialog(deps, {
      name: "Walk Cycle",
      description: "",
      tagIds: [],
      width: "",
      height: "",
    });

    expect(deps.appService.showAlert).not.toHaveBeenCalled();
    expect(deps.projectService.updateSpritesheet).toHaveBeenCalledTimes(1);
    const [{ spritesheetId, data }] =
      deps.projectService.updateSpritesheet.mock.calls[0];
    expect(spritesheetId).toBe("spritesheet-1");
    expect(data.width).toBeNull();
    expect(data.height).toBeNull();
    expect(data.fileId).toBe("sheet-file");
  });

  it("sends no null size when the edited spritesheet has no frame size", async () => {
    const unsizedSpritesheet = structuredClone(existingSpritesheet);
    delete unsizedSpritesheet.width;
    delete unsizedSpritesheet.height;
    const deps = createDialogDeps({
      dialogMode: "edit",
      dialogItemId: "spritesheet-1",
      existingItem: unsizedSpritesheet,
    });

    await submitDialog(deps, {
      name: "Walk Cycle",
      description: "",
      tagIds: [],
      width: "",
      height: "",
    });

    const [{ data }] = deps.projectService.updateSpritesheet.mock.calls[0];
    expect(data.width).toBeUndefined();
    expect(data.height).toBeUndefined();
    // An undefined field is not a saved change, so the key must be absent.
    expect(Object.hasOwn(data, "width")).toBe(false);
    expect(Object.hasOwn(data, "height")).toBe(false);
  });

  it("does not send null sizes when creating with empty size fields", async () => {
    const deps = createDialogDeps({
      dialogMode: "create",
      sourceFiles: {
        pngFile: { name: "walk.png" },
        atlasFile: { name: "walk.json" },
      },
    });

    await submitDialog(deps, {
      name: "Walk Cycle",
      description: "",
      tagIds: [],
      width: "",
      height: "",
    });

    expect(deps.appService.showAlert).not.toHaveBeenCalled();
    expect(deps.projectService.createSpritesheet).toHaveBeenCalledTimes(1);
    const [{ data }] = deps.projectService.createSpritesheet.mock.calls[0];
    expect(data.type).toBe("spritesheet");
    expect(data.fileId).toBe("walk.png-file");
    expect(data.width).toBeUndefined();
    expect(data.height).toBeUndefined();
    expect(Object.hasOwn(data, "width")).toBe(false);
    expect(Object.hasOwn(data, "height")).toBe(false);
  });

  it("creates an empty spritesheet with no sheet file", async () => {
    const deps = createDialogDeps({
      dialogMode: "create",
      createsEmpty: true,
    });

    await submitDialog(deps, {
      name: " Blink ",
      description: "",
      tagIds: [],
      source: "empty",
    });

    expect(deps.projectService.uploadFiles).not.toHaveBeenCalled();
    const [{ data, fileRecords }] =
      deps.projectService.createSpritesheet.mock.calls[0];
    expect(data).toEqual({
      type: "spritesheet",
      name: "Blink",
      description: "",
      tagIds: [],
      jsonData: {},
      animations: {},
    });
    expect(fileRecords).toBeUndefined();
    expect(deps.store.closeDialog).toHaveBeenCalled();
  });

  it("sends no sheet or atlas when editing an empty spritesheet without a file", async () => {
    const emptySpritesheet = {
      id: "spritesheet-1",
      type: "spritesheet",
      name: "Blink",
      jsonData: {},
      animations: {},
    };
    const deps = createDialogDeps({
      dialogMode: "edit",
      dialogItemId: "spritesheet-1",
      existingItem: emptySpritesheet,
    });

    await submitDialog(deps, {
      name: "Blink 2",
      description: "",
      tagIds: [],
      width: "",
      height: "",
    });

    const [{ data }] = deps.projectService.updateSpritesheet.mock.calls[0];
    expect(data).not.toHaveProperty("fileId");
    expect(data).not.toHaveProperty("jsonData");
    expect(data.name).toBe("Blink 2");
  });

  describe("a spritesheet made in the editor", () => {
    const framedSpritesheet = {
      ...existingSpritesheet,
      frameSource: {
        frameWidth: 32,
        frameHeight: 32,
        frames: [{ fileId: "frame-a" }],
      },
    };
    const values = {
      name: "Walk Cycle",
      description: "",
      tagIds: [],
      width: "128",
      height: "128",
    };

    it("keeps the frames when no new file is chosen", async () => {
      const deps = createDialogDeps({
        dialogMode: "edit",
        dialogItemId: "spritesheet-1",
        existingItem: framedSpritesheet,
      });

      await submitDialog(deps, values);

      expect(deps.appService.showDialog).not.toHaveBeenCalled();
      const [{ data }] = deps.projectService.updateSpritesheet.mock.calls[0];
      expect(data.frameSource).toEqual(framedSpritesheet.frameSource);
    });

    it("asks first, then clears the frames when a new sheet replaces them", async () => {
      const deps = createDialogDeps({
        dialogMode: "edit",
        dialogItemId: "spritesheet-1",
        existingItem: framedSpritesheet,
        sourceFiles: { pngFile: { name: "walk.png" } },
      });

      await submitDialog(deps, values);

      expect(deps.appService.showDialog).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Replace the frames?" }),
      );
      const [{ data }] = deps.projectService.updateSpritesheet.mock.calls[0];
      expect(data.frameSource).toBeNull();
      expect(data.fileId).toBe("walk.png-file");
    });

    it("keeps a JSON for several images until its PNG files are chosen", async () => {
      const deps = createDialogDeps({
        dialogMode: "edit",
        dialogItemId: "spritesheet-1",
        existingItem: framedSpritesheet,
      });
      let sourceFiles = {};
      deps.store.selectDialogSourceFiles = vi.fn(() => sourceFiles);
      deps.store.selectDialogValues = vi.fn(() => values);
      deps.store.setDialogImport = vi.fn((payload) => {
        sourceFiles = payload.sourceFiles;
      });
      deps.refs = { dialogForm: { reset: vi.fn(), setValues: vi.fn() } };
      const atlas = {
        textures: [
          { image: "walk-0.png", frames: [] },
          { image: "walk-1.png", frames: [] },
        ],
      };
      deps.appService.pickFiles = vi.fn(
        async () =>
          new File([JSON.stringify(atlas)], "walk.json", {
            type: "application/json",
          }),
      );

      await handleDialogAtlasSourceClick(deps);

      const missingMessage =
        "Choose the PNG files this JSON uses: walk-0.png, walk-1.png.";
      expect(deps.appService.showAlert).toHaveBeenCalledWith(
        expect.objectContaining({ message: missingMessage }),
      );
      expect(sourceFiles).toMatchObject({
        atlasFile: { name: "walk.json" },
        missingImages: ["walk-0.png", "walk-1.png"],
      });

      // Saving now would drop the frames without a new sheet.
      deps.appService.showAlert.mockClear();
      await submitDialog(deps, values);

      expect(deps.appService.showAlert).toHaveBeenCalledWith(
        expect.objectContaining({ message: missingMessage }),
      );
      expect(deps.appService.showDialog).not.toHaveBeenCalled();
      expect(deps.projectService.updateSpritesheet).not.toHaveBeenCalled();
    });

    it("does not save when the replacement is declined", async () => {
      const deps = createDialogDeps({
        dialogMode: "edit",
        dialogItemId: "spritesheet-1",
        existingItem: framedSpritesheet,
        sourceFiles: { pngFile: { name: "walk.png" } },
        confirmReplace: false,
      });

      await submitDialog(deps, values);

      expect(deps.projectService.uploadFiles).not.toHaveBeenCalled();
      expect(deps.projectService.updateSpritesheet).not.toHaveBeenCalled();
    });
  });

  it("opens the spritesheet editor on double-click", () => {
    const deps = createDialogDeps({});

    handleSpritesheetItemDoubleClick(deps, {
      _event: { detail: { itemId: "spritesheet-1" } },
    });

    expect(deps.appService.navigate).toHaveBeenCalledWith(
      "/project/spritesheet-editor",
      { p: "project-1", ss: "spritesheet-1" },
    );
  });
});

describe("deleting a spritesheet that is used", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lists where it is used instead of deleting it from the grid", async () => {
    const { deps, selectView } = createDeleteDeps({
      usage: USED_SPRITESHEET_USAGE,
    });

    await handleItemDelete(deps, {
      _event: { detail: { itemId: "spritesheet-1" } },
    });

    expect(deps.projectService.getResourceUsage).toHaveBeenCalledWith({
      resourceType: "spritesheets",
      resourceId: "spritesheet-1",
    });
    expect(selectView()).toMatchObject({
      blockedDeleteItemId: "spritesheet-1",
      blockedDeleteItemName: "Spritesheet One",
    });
    expect(deps.render).toHaveBeenCalled();
    expect(deps.projectService.deleteSpritesheets).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
  });

  it("lists where it is used when deleted from the mobile detail sheet", async () => {
    const { deps, selectView } = createDeleteDeps({
      usage: USED_SPRITESHEET_USAGE,
    });
    deps.store.setSelectedItemId({ itemId: "spritesheet-1" });

    await handleMobileDetailDeleteClick(deps, {
      _event: { preventDefault: vi.fn(), stopPropagation: vi.fn() },
    });

    expect(selectView().blockedDeleteItemId).toBe("spritesheet-1");
    expect(deps.projectService.deleteSpritesheets).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
  });

  it("deletes a spritesheet nothing uses", async () => {
    const { deps, selectView } = createDeleteDeps();

    await handleItemDelete(deps, {
      _event: { detail: { itemId: "spritesheet-1" } },
    });

    expect(deps.projectService.deleteSpritesheets).toHaveBeenCalledWith({
      spritesheetIds: ["spritesheet-1"],
    });
    expect(selectView().blockedDeleteItemId).toBeUndefined();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
  });

  it("lists where it is used when the file explorer deletes it", async () => {
    const { deps, selectView } = createDeleteDeps({
      usage: USED_SPRITESHEET_USAGE,
    });

    await handleFileExplorerAction(deps, {
      _event: {
        detail: { itemId: "spritesheet-1", item: { value: "delete-item" } },
      },
    });

    expect(selectView()).toMatchObject({
      blockedDeleteItemId: "spritesheet-1",
      blockedDeleteItemName: "Spritesheet One",
    });
    expect(deps.projectService.deleteSpritesheets).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
  });

  it("lists the used spritesheets of a folder instead of deleting it", async () => {
    const { deps, selectView } = createDeleteDeps({
      folderUsage: {
        items: [
          {
            id: "spritesheet-1",
            name: "Spritesheet One",
            usages: USED_SPRITESHEET_USAGE.usages,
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
      resourceType: "spritesheets",
      folderId: "folder-1",
      characterId: undefined,
    });
    expect(selectView()).toMatchObject({
      blockedDeleteItemId: undefined,
      blockedDeleteFolderId: "folder-1",
      blockedDeleteFolderName: "Folder One",
    });
    expect(deps.projectService.deleteSpritesheets).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
  });

  it("closes the list", async () => {
    const { deps, selectView } = createDeleteDeps({
      usage: USED_SPRITESHEET_USAGE,
    });
    await handleItemDelete(deps, {
      _event: { detail: { itemId: "spritesheet-1" } },
    });
    deps.render.mockClear();

    handleBlockedDeleteDialogClose(deps);

    expect(selectView()).toMatchObject({
      blockedDeleteItemId: undefined,
      blockedDeleteFolderId: undefined,
    });
    expect(deps.render).toHaveBeenCalledOnce();
  });

  it("starts finding where spritesheets are used when the page mounts", () => {
    vi.stubGlobal("requestAnimationFrame", (callback) => callback());
    const { deps } = createDeleteDeps();

    handleAfterMount(deps);

    expect(deps.projectService.prepareResourceUsage).toHaveBeenCalledOnce();
  });
});
