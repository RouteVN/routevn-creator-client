import { afterEach, describe, expect, it, vi } from "vitest";
import { EN_I18N } from "../support/i18n.js";
import * as characterSpritesStore from "../../src/pages/characterSprites/characterSprites.store.js";
import {
  buildResourceUsageIndex,
  selectResourceUsage,
} from "../../src/deps/services/shared/resourceUsage.js";
import {
  handleAfterMount,
  handleBlockedDeleteDialogClose,
  handleEditDialogImageClick,
  handleEditFormAction,
  handleFileExplorerAction,
  handleFileExplorerKeyboardScopeKeyDown,
  handleItemDelete,
  handleMobileDetailDeleteClick,
  handleSpritesheetDialogFormAction,
  handleUploadClick,
  handlePreviewCanvasModeClick,
  handlePreviewFitModeClick,
  handlePreviewNextClick,
  handlePreviewOverlayKeyDown,
  handlePreviewPreviousClick,
  handlePreviewOverlayClick,
  handleSpriteItemClick,
  handleSpriteItemPreview,
  handleMobileDetailPreviewClick,
} from "../../src/pages/characterSprites/characterSprites.handlers.js";

const originalRequestAnimationFrame = globalThis.requestAnimationFrame;

const createPreviewDeps = ({
  selectedItemId = "sprite-1",
  previewVisible = true,
} = {}) => {
  const store = {
    selectFullImagePreviewVisible: vi.fn(() => previewVisible),
    selectSelectedItemId: vi.fn(() => selectedItemId),
    selectAdjacentSpriteItemId: vi.fn(({ direction }) => {
      return direction === "next" ? "sprite-2" : "sprite-0";
    }),
    selectEditScale: vi.fn(() => 1),
    selectSpriteItemById: vi.fn(({ itemId }) => ({
      id: itemId,
      type: "image",
      fileId: `${itemId}-file`,
    })),
    setSelectedItemId: vi.fn(),
    showFullImagePreview: vi.fn(),
    setFullImagePreviewDisplayMode: vi.fn(),
  };

  return {
    store,
    render: vi.fn(),
    refs: {
      fileExplorer: {
        selectItem: vi.fn(),
      },
      groupview: {
        scrollItemIntoView: vi.fn(),
      },
      previewOverlay: {
        focus: vi.fn(),
      },
    },
  };
};

const createEvent = (key, overrides = {}) => ({
  key,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  preventDefault: vi.fn(),
  stopPropagation: vi.fn(),
  ...overrides,
});

describe("characterSprites keyboard navigation", () => {
  it("goes back one browser-history entry with Shift+H", () => {
    const deps = {
      appService: {
        back: vi.fn(() => Promise.resolve(true)),
      },
      store: {
        selectFullImagePreviewVisible: vi.fn(() => false),
      },
      refs: {},
    };
    const event = createEvent("H", { shiftKey: true });

    handleFileExplorerKeyboardScopeKeyDown(deps, { _event: event });

    expect(deps.appService.back).toHaveBeenCalledTimes(1);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(event.stopPropagation).toHaveBeenCalledTimes(1);
  });
});

describe("characterSprites preview handlers", () => {
  afterEach(() => {
    globalThis.requestAnimationFrame = originalRequestAnimationFrame;
  });

  it("keeps the mobile sheet closed through preview navigation and restores it on a regular selection", async () => {
    globalThis.requestAnimationFrame = (callback) => callback();
    const context = {
      state: characterSpritesStore.createInitialState(),
      i18n: EN_I18N,
    };
    characterSpritesStore.setUiConfig(context, { uiConfig: { id: "touch" } });
    characterSpritesStore.setItems(context, {
      spritesData: {
        tree: [
          {
            id: "folder-1",
            children: [{ id: "sprite-1" }, { id: "sprite-2" }],
          },
        ],
        items: {
          "folder-1": { id: "folder-1", type: "folder", name: "Sprites" },
          "sprite-1": {
            id: "sprite-1",
            name: "Sprite 1",
            type: "image",
            fileId: "file-1",
          },
          "sprite-2": {
            id: "sprite-2",
            name: "Sprite 2",
            type: "image",
            fileId: "file-2",
          },
        },
      },
    });
    const deps = createPreviewDeps();
    deps.store = Object.fromEntries(
      Object.entries(characterSpritesStore).map(([name, handler]) => [
        name,
        (payload) => handler(context, payload),
      ]),
    );
    const viewData = () => characterSpritesStore.selectViewData(context);

    handleSpriteItemPreview(deps, {
      _event: {
        detail: { itemId: "sprite-1", source: "long-press" },
      },
    });
    expect(viewData().fullImagePreviewVisible).toBe(true);
    expect(viewData().showMobileDetailSheet).toBe(false);
    expect(deps.refs.fileExplorer.selectItem).toHaveBeenLastCalledWith({
      itemId: "sprite-1",
    });

    handlePreviewNextClick(deps, { _event: createEvent("click") });
    expect(deps.store.selectSelectedItemId()).toBe("sprite-2");
    expect(viewData().showMobileDetailSheet).toBe(false);
    handlePreviewOverlayClick(deps);
    expect(viewData().fullImagePreviewVisible).toBe(false);
    expect(viewData().showMobileDetailSheet).toBe(false);

    await handleSpriteItemClick(deps, {
      _event: { detail: { itemId: "sprite-2" } },
    });
    expect(viewData().showMobileDetailSheet).toBe(true);
    handleMobileDetailPreviewClick(deps, { _event: createEvent("click") });
    expect(viewData().fullImagePreviewVisible).toBe(true);
    expect(viewData().showMobileDetailSheet).toBe(false);
    handlePreviewOverlayClick(deps);
    expect(viewData().showMobileDetailSheet).toBe(false);
  });

  it("navigates preview items from the left and right overlay edges", () => {
    globalThis.requestAnimationFrame = vi.fn((callback) => {
      callback();
      return 1;
    });
    const deps = createPreviewDeps();
    const nextEvent = createEvent("click");
    const previousEvent = createEvent("click");

    handlePreviewNextClick(deps, {
      _event: nextEvent,
    });
    handlePreviewPreviousClick(deps, {
      _event: previousEvent,
    });

    expect(deps.store.selectAdjacentSpriteItemId).toHaveBeenNthCalledWith(1, {
      itemId: "sprite-1",
      direction: "next",
    });
    expect(deps.store.selectAdjacentSpriteItemId).toHaveBeenNthCalledWith(2, {
      itemId: "sprite-1",
      direction: "previous",
    });
    expect(deps.store.setSelectedItemId).toHaveBeenCalledWith({
      itemId: "sprite-2",
      suppressMobileDetailSheet: true,
    });
    expect(deps.store.setSelectedItemId).toHaveBeenCalledWith({
      itemId: "sprite-0",
      suppressMobileDetailSheet: true,
    });
    expect(nextEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(nextEvent.stopPropagation).toHaveBeenCalledTimes(1);
    expect(previousEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(previousEvent.stopPropagation).toHaveBeenCalledTimes(1);
  });

  it("uses vertical keys to navigate preview items and ignores text entry targets", () => {
    globalThis.requestAnimationFrame = vi.fn((callback) => {
      callback();
      return 1;
    });
    const deps = createPreviewDeps();

    handlePreviewOverlayKeyDown(deps, {
      _event: createEvent("ArrowDown"),
    });
    handlePreviewOverlayKeyDown(deps, {
      _event: createEvent("ArrowUp"),
    });
    handlePreviewOverlayKeyDown(deps, {
      _event: createEvent("d", {
        ctrlKey: true,
      }),
    });

    expect(deps.store.selectAdjacentSpriteItemId).toHaveBeenNthCalledWith(1, {
      itemId: "sprite-1",
      direction: "next",
    });
    expect(deps.store.selectAdjacentSpriteItemId).toHaveBeenNthCalledWith(2, {
      itemId: "sprite-1",
      direction: "previous",
    });
    expect(deps.store.selectAdjacentSpriteItemId).toHaveBeenNthCalledWith(3, {
      itemId: "sprite-1",
      direction: "next",
      distance: 10,
      clamp: true,
    });

    const inputEvent = createEvent("ArrowRight", {
      target: {
        tagName: "INPUT",
      },
    });
    handlePreviewOverlayKeyDown(deps, {
      _event: inputEvent,
    });

    expect(deps.store.selectAdjacentSpriteItemId).toHaveBeenCalledTimes(3);
    expect(inputEvent.preventDefault).not.toHaveBeenCalled();
    expect(inputEvent.stopPropagation).not.toHaveBeenCalled();
  });

  it("switches full sprite preview display modes from the overlay controls", () => {
    globalThis.requestAnimationFrame = vi.fn((callback) => {
      callback();
      return 1;
    });
    const deps = createPreviewDeps();
    const canvasEvent = createEvent("click");
    const fitEvent = createEvent("click");

    handlePreviewCanvasModeClick(deps, {
      _event: canvasEvent,
    });
    handlePreviewFitModeClick(deps, {
      _event: fitEvent,
    });

    expect(deps.store.setFullImagePreviewDisplayMode).toHaveBeenNthCalledWith(
      1,
      {
        displayMode: "canvas",
      },
    );
    expect(deps.store.setFullImagePreviewDisplayMode).toHaveBeenNthCalledWith(
      2,
      {
        displayMode: "fit",
      },
    );
    expect(canvasEvent.preventDefault).toHaveBeenCalledOnce();
    expect(canvasEvent.stopPropagation).toHaveBeenCalledOnce();
    expect(fitEvent.preventDefault).toHaveBeenCalledOnce();
    expect(fitEvent.stopPropagation).toHaveBeenCalledOnce();
    expect(deps.render).toHaveBeenCalledTimes(2);
    expect(deps.refs.previewOverlay.focus).toHaveBeenCalledTimes(2);
  });

  it("uses horizontal keys to switch full sprite preview display modes", () => {
    globalThis.requestAnimationFrame = vi.fn((callback) => {
      callback();
      return 1;
    });
    const deps = createPreviewDeps();

    handlePreviewOverlayKeyDown(deps, {
      _event: createEvent("ArrowLeft"),
    });
    handlePreviewOverlayKeyDown(deps, {
      _event: createEvent("ArrowRight"),
    });
    handlePreviewOverlayKeyDown(deps, {
      _event: createEvent("h"),
    });
    handlePreviewOverlayKeyDown(deps, {
      _event: createEvent("l"),
    });

    expect(deps.store.setFullImagePreviewDisplayMode).toHaveBeenNthCalledWith(
      1,
      {
        displayMode: "canvas",
      },
    );
    expect(deps.store.setFullImagePreviewDisplayMode).toHaveBeenNthCalledWith(
      2,
      {
        displayMode: "fit",
      },
    );
    expect(deps.store.setFullImagePreviewDisplayMode).toHaveBeenNthCalledWith(
      3,
      {
        displayMode: "canvas",
      },
    );
    expect(deps.store.setFullImagePreviewDisplayMode).toHaveBeenNthCalledWith(
      4,
      {
        displayMode: "fit",
      },
    );
    expect(deps.render).toHaveBeenCalledTimes(4);
    expect(deps.refs.previewOverlay.focus).toHaveBeenCalledTimes(4);
    expect(deps.store.selectAdjacentSpriteItemId).not.toHaveBeenCalled();
  });

  it("does not use tab as a full sprite preview shortcut", () => {
    const deps = createPreviewDeps();
    const event = createEvent("Tab");

    handlePreviewOverlayKeyDown(deps, {
      _event: event,
    });

    expect(deps.store.setFullImagePreviewDisplayMode).not.toHaveBeenCalled();
    expect(deps.render).not.toHaveBeenCalled();
    expect(deps.refs.previewOverlay.focus).not.toHaveBeenCalled();
    expect(deps.store.selectAdjacentSpriteItemId).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(event.stopPropagation).not.toHaveBeenCalled();
  });

  it("does not navigate when the preview is hidden", () => {
    const deps = createPreviewDeps({
      previewVisible: false,
    });
    const event = createEvent("ArrowRight");

    handlePreviewOverlayKeyDown(deps, {
      _event: event,
    });

    expect(deps.store.selectSelectedItemId).not.toHaveBeenCalled();
    expect(deps.store.selectAdjacentSpriteItemId).not.toHaveBeenCalled();
    expect(deps.store.setFullImagePreviewDisplayMode).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(event.stopPropagation).not.toHaveBeenCalled();
  });
});

const createUploadDeps = ({
  files,
  uploadResults = [],
  repositorySprites = {},
} = {}) => {
  const appService = {
    showDropdownMenu: vi.fn().mockResolvedValue({
      item: {
        key: "image",
      },
    }),
    pickFiles: vi.fn().mockResolvedValue(files),
    showAlert: vi.fn(),
    getPayload: vi.fn(() => ({
      characterId: "character-1",
    })),
  };
  const projectService = {
    validateImageUploadFiles: vi.fn(async (files) => ({
      files,
      rejected: [],
      limit: 4096,
    })),
    uploadFiles: vi.fn(async ([file]) => [
      uploadResults.find((result) => result.sourceFile === file) ?? {
        fileId: `${file.name}-file`,
        displayName: file.name.replace(/\.[^.]+$/, ""),
        fileRecords: [],
      },
    ]),
    createCharacterSpriteItem: vi.fn(),
    getRepositoryState: vi.fn(() => ({
      characters: {
        items: {
          "character-1": {
            id: "character-1",
            type: "character",
            name: "Hero",
            sprites: {
              items: repositorySprites,
              tree: Object.keys(repositorySprites).map((id) => ({ id })),
            },
          },
        },
      },
      files: {
        items: {},
        tree: [],
      },
    })),
  };
  const store = {
    selectCharacterId: vi.fn(() => "character-1"),
    addPendingUploads: vi.fn(),
    removePendingUploads: vi.fn(),
    updatePendingUpload: vi.fn(),
    setCharacterId: vi.fn(),
    setCharacterName: vi.fn(),
    setCharacterSpriteGroups: vi.fn(),
    setTagsData: vi.fn(),
    setItems: vi.fn(),
    setProjectResolution: vi.fn(),
    selectSelectedItemId: vi.fn(() => undefined),
    selectSelectedItem: vi.fn(() => undefined),
    selectFolderById: vi.fn(({ folderId }) => ({
      id: folderId,
      type: "folder",
      name: "Folder",
    })),
    selectSpriteTreeContainsItem: vi.fn(() => true),
  };

  return {
    i18n: EN_I18N,
    appService,
    projectService,
    render: vi.fn(),
    store,
  };
};

describe("characterSprites upload handlers", () => {
  it("filters unsupported image extensions before uploading a batch", async () => {
    const validFile = { name: "hero.png" };
    const invalidFile = { name: "hero.gif" };
    const deps = createUploadDeps({
      files: [validFile, invalidFile],
    });

    await handleUploadClick(deps, {
      _event: {
        detail: {
          groupId: "folder-1",
          x: 24,
          y: 32,
        },
      },
    });

    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: EN_I18N.characterSpritesPage.invalidImageFormatMessage,
      title: EN_I18N.resourcePages.warningTitle,
    });
    expect(deps.projectService.uploadFiles).toHaveBeenCalledTimes(1);
    expect(deps.projectService.uploadFiles).toHaveBeenCalledWith([validFile]);
    expect(deps.projectService.createCharacterSpriteItem).toHaveBeenCalledTimes(
      1,
    );
  });

  it("does not upload when every selected image has an unsupported extension", async () => {
    const deps = createUploadDeps({
      files: [{ name: "hero.gif" }],
    });

    await handleUploadClick(deps, {
      _event: {
        detail: {
          groupId: "folder-1",
        },
      },
    });

    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: EN_I18N.characterSpritesPage.invalidImageFormatMessage,
      title: EN_I18N.resourcePages.warningTitle,
    });
    expect(deps.projectService.uploadFiles).not.toHaveBeenCalled();
    expect(
      deps.projectService.createCharacterSpriteItem,
    ).not.toHaveBeenCalled();
  });

  it("validates an edit-dialog image replacement before upload", async () => {
    const appService = {
      pickFiles: vi.fn().mockResolvedValue({
        name: "hero.gif",
      }),
      showAlert: vi.fn(),
    };
    const deps = {
      i18n: EN_I18N,
      appService,
      projectService: {
        uploadFiles: vi.fn(),
      },
      render: vi.fn(),
      store: {
        setEditUpload: vi.fn(),
      },
    };

    await handleEditDialogImageClick(deps);

    expect(appService.showAlert).toHaveBeenCalledWith({
      message: "Only JPG/JPEG, PNG, and WEBP images are supported.",
      title: "Warning",
    });
    expect(deps.projectService.uploadFiles).not.toHaveBeenCalled();
    expect(deps.store.setEditUpload).not.toHaveBeenCalled();
  });
});

it("uploads valid character sprites and shows one warning for multiple oversized files", async () => {
  const files = ["Small.png", "Tall.png", "Wide.png"].map(
    (name) => new File([], name, { type: "image/png" }),
  );
  const deps = createUploadDeps({ files });
  deps.projectService.validateImageUploadFiles.mockResolvedValue({
    files: [files[0]],
    limit: 4096,
    rejected: [
      { file: files[1], width: 1, height: 5000 },
      { file: files[2], width: 5000, height: 1 },
    ],
  });
  await handleUploadClick(deps, {
    _event: { currentTarget: {}, detail: { groupId: "root" } },
  });
  expect(deps.projectService.uploadFiles).toHaveBeenCalledOnce();
  expect(deps.projectService.uploadFiles).toHaveBeenCalledWith([files[0]]);
  expect(deps.appService.showAlert.mock.calls).toEqual([
    [expect.objectContaining({ title: EN_I18N.imageUploadValidation.title })],
  ]);
  expect(deps.appService.showAlert.mock.calls[0][0].message).toContain(
    "Tall.png",
  );
  expect(deps.appService.showAlert.mock.calls[0][0].message).toContain(
    "Wide.png",
  );
});

it("leaves a character sprite replacement untouched when oversized", async () => {
  const file = new File([], "Tall.png", { type: "image/png" });
  const deps = createUploadDeps({ files: file });
  deps.store.setEditUpload = vi.fn();
  deps.projectService.validateImageUploadFiles.mockResolvedValue({
    files: [],
    limit: 4096,
    rejected: [{ file, width: 1, height: 5000 }],
  });
  await handleEditDialogImageClick(deps);
  expect(deps.projectService.uploadFiles).not.toHaveBeenCalled();
  expect(deps.store.setEditUpload).not.toHaveBeenCalled();
  expect(deps.appService.showAlert).toHaveBeenCalledOnce();
});

describe("characterSprites edit dialogs", () => {
  it.each([
    [
      "removes a saved spritesheet frame size",
      { width: 128, height: 128 },
      null,
    ],
    ["sends no null size for a spritesheet without one", {}, undefined],
  ])("%s when the size fields are empty", async (_, savedSize, expected) => {
    const deps = createUploadDeps();
    deps.projectService.updateCharacterSpriteItem = vi.fn(async () => ({}));
    Object.assign(deps.store, {
      selectIsSpritesheetDialogSubmitting: vi.fn(() => false),
      setSpritesheetDialogSubmitting: vi.fn(),
      selectSpritesheetDialogCreatesEmpty: vi.fn(() => false),
      selectSpritesheetDialogMode: vi.fn(() => "edit"),
      selectSpritesheetDialogItemId: vi.fn(() => "spritesheet-1"),
      selectSpritesheetDialogParentId: vi.fn(() => undefined),
      selectSpritesheetDialogImportData: vi.fn(() => undefined),
      selectSpritesheetDialogDraftAnimations: vi.fn(() => ({})),
      selectSpritesheetDialogSourceFiles: vi.fn(() => undefined),
      selectSpritesheetDialogPreviewUrl: vi.fn(() => undefined),
      selectSpriteItemById: vi.fn(() => ({
        id: "spritesheet-1",
        type: "spritesheet",
        name: "Walk Cycle",
        fileId: "sheet-file",
        ...savedSize,
        sheetWidth: 512,
        sheetHeight: 128,
        frameCount: 4,
        jsonData: {},
        animations: {},
      })),
      closeSpritesheetDialog: vi.fn(),
    });

    await handleSpritesheetDialogFormAction(deps, {
      _event: {
        detail: {
          actionId: "submit",
          values: {
            name: "Walk Cycle",
            description: "",
            tagIds: [],
            width: "",
            height: "",
          },
        },
      },
    });

    expect(deps.appService.showAlert).not.toHaveBeenCalled();
    expect(deps.projectService.updateCharacterSpriteItem).toHaveBeenCalledTimes(
      1,
    );
    const [{ spriteId, data }] =
      deps.projectService.updateCharacterSpriteItem.mock.calls[0];
    expect(spriteId).toBe("spritesheet-1");
    expect(data.width).toBe(expected);
    expect(data.height).toBe(expected);
    expect(data.fileId).toBe("sheet-file");
    // An undefined field is not a saved change, so the key must be absent.
    expect(Object.hasOwn(data, "width")).toBe(expected !== undefined);
    expect(Object.hasOwn(data, "height")).toBe(expected !== undefined);
  });

  it("keeps the typed image sprite name when the file is replaced", async () => {
    const deps = createUploadDeps();
    deps.projectService.updateCharacterSpriteItem = vi.fn(async () => ({}));
    Object.assign(deps.store, {
      selectEditItemId: vi.fn(() => "sprite-1"),
      selectEditScale: vi.fn(() => 1),
      selectSpriteItemById: vi.fn(() => ({ id: "sprite-1", type: "image" })),
      selectEditUploadResult: vi.fn(() => ({
        fileId: "file-2",
        thumbnailFileId: "thumbnail-2",
        displayName: "replacement",
        dimensions: {
          width: 640,
          height: 480,
        },
        fileRecords: [],
      })),
      closeEditDialog: vi.fn(),
    });

    await handleEditFormAction(deps, {
      _event: {
        detail: {
          actionId: "submit",
          values: {
            name: "Hero Smile",
            description: "Smiling pose",
            tagIds: ["tag-1"],
          },
        },
      },
    });

    expect(deps.projectService.updateCharacterSpriteItem).toHaveBeenCalledWith({
      characterId: "character-1",
      spriteId: "sprite-1",
      fileRecords: [],
      data: {
        fileId: "file-2",
        thumbnailFileId: "thumbnail-2",
        name: "Hero Smile",
        width: 640,
        height: 480,
        description: "Smiling pose",
        tagIds: ["tag-1"],
      },
    });
  });
});

describe("deleting a sprite that is used", () => {
  const SCENE_USAGE = {
    type: "scene",
    id: "scene-1",
    name: "Scene One",
    lines: [],
  };
  const createRepositoryState = () => ({
    characters: {
      tree: [{ id: "character-1" }],
      items: {
        "character-1": {
          id: "character-1",
          type: "character",
          name: "Character One",
          sprites: {
            tree: [{ id: "folder-1", children: [{ id: "sprite-1" }] }],
            items: {
              "folder-1": { id: "folder-1", type: "folder", name: "Faces" },
              "sprite-1": {
                id: "sprite-1",
                type: "image",
                name: "Smile",
                fileId: "file-1",
              },
            },
          },
        },
      },
    },
  });

  // The page with its real store, showing the sprites of "character-1" in
  // `repositoryState`. `getResourceUsage` and `getResourceFolderUsage` answer
  // the usage checks.
  const createDeleteDeps = ({
    repositoryState = createRepositoryState(),
    getResourceUsage = async () => ({ usages: [], blocksDelete: false }),
    folderUsage = { items: [], blocksDelete: false },
  } = {}) => {
    const storeState = characterSpritesStore.createInitialState();
    const store = Object.fromEntries(
      Object.entries(characterSpritesStore)
        .filter(([, value]) => typeof value === "function")
        .map(([name, fn]) => [
          name,
          vi.fn((payload) => fn({ state: storeState, i18n: EN_I18N }, payload)),
        ]),
    );
    const character = repositoryState.characters.items["character-1"];
    store.setCharacterId({ characterId: "character-1" });
    store.setCharacterName({ characterName: character.name });
    store.setItems({ spritesData: character.sprites });

    return {
      i18n: EN_I18N,
      appService: {
        getPayload: vi.fn(() => ({ characterId: "character-1" })),
        showAlert: vi.fn(),
        showToast: vi.fn(),
        reportError: vi.fn(),
      },
      projectService: {
        ensureRepository: vi.fn(async () => {}),
        getState: vi.fn(() => repositoryState),
        getRepositoryState: vi.fn(() => repositoryState),
        getResourceUsage: vi.fn(getResourceUsage),
        getResourceFolderUsage: vi.fn(async () => folderUsage),
        prepareResourceUsage: vi.fn(async () => {}),
        deleteCharacterSpriteItem: vi.fn(async () => ({ valid: true })),
      },
      store,
      render: vi.fn(),
      refs: {
        fileExplorer: { selectItem: vi.fn() },
        groupview: { scrollItemIntoView: vi.fn() },
      },
    };
  };
  const usedBySceneOne = async () => ({
    usages: [SCENE_USAGE],
    blocksDelete: true,
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("starts finding where sprites are used when the page mounts", () => {
    vi.stubGlobal("requestAnimationFrame", (callback) => callback());
    const deps = createDeleteDeps();
    deps.refs.fileExplorerKeyboardScope = { focus: vi.fn() };

    handleAfterMount(deps);

    expect(deps.projectService.prepareResourceUsage).toHaveBeenCalledOnce();
    expect(deps.refs.fileExplorerKeyboardScope.focus).toHaveBeenCalledOnce();
  });

  it("lists where it is used instead of deleting it from the grid", async () => {
    const deps = createDeleteDeps({ getResourceUsage: usedBySceneOne });

    await handleItemDelete(deps, {
      _event: { detail: { itemId: "sprite-1" } },
    });

    expect(deps.projectService.getResourceUsage).toHaveBeenCalledWith({
      resourceType: "sprites",
      resourceId: "sprite-1",
    });
    expect(deps.store.selectViewData()).toMatchObject({
      blockedDeleteItemId: "sprite-1",
      blockedDeleteItemName: "Smile",
    });
    expect(deps.render).toHaveBeenCalled();
    expect(
      deps.projectService.deleteCharacterSpriteItem,
    ).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
  });

  it("lists where it is used when deleted from the mobile detail sheet", async () => {
    const deps = createDeleteDeps({ getResourceUsage: usedBySceneOne });
    deps.store.setSelectedItemId({ itemId: "sprite-1" });

    await handleMobileDetailDeleteClick(deps);

    expect(deps.store.openBlockedDeleteDialog).toHaveBeenCalledWith({
      itemId: "sprite-1",
    });
    expect(
      deps.projectService.deleteCharacterSpriteItem,
    ).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
  });

  // The old check looked at scenes and layouts only.
  it("does not delete a sprite a control shows", async () => {
    const repositoryState = createRepositoryState();
    repositoryState.controls = {
      tree: [{ id: "control-1" }],
      items: {
        "control-1": {
          id: "control-1",
          type: "control",
          name: "Control One",
          elements: {
            tree: [{ id: "element-1" }],
            items: {
              "element-1": {
                id: "element-1",
                type: "sprite",
                imageId: "sprite-1",
              },
            },
          },
        },
      },
    };
    const index = await buildResourceUsageIndex({
      repository: { getState: () => repositoryState },
      store: {},
    });
    const deps = createDeleteDeps({
      repositoryState,
      getResourceUsage: async ({ resourceId }) =>
        selectResourceUsage({ index, resourceId }),
    });

    await handleItemDelete(deps, {
      _event: { detail: { itemId: "sprite-1" } },
    });

    expect(deps.store.openBlockedDeleteDialog).toHaveBeenCalledWith({
      itemId: "sprite-1",
    });
    expect(
      deps.projectService.deleteCharacterSpriteItem,
    ).not.toHaveBeenCalled();
  });

  it("deletes a sprite nothing uses", async () => {
    const deps = createDeleteDeps();

    await handleItemDelete(deps, {
      _event: { detail: { itemId: "sprite-1" } },
    });

    expect(deps.store.openBlockedDeleteDialog).not.toHaveBeenCalled();
    expect(deps.projectService.deleteCharacterSpriteItem).toHaveBeenCalledWith({
      characterId: "character-1",
      spriteIds: ["sprite-1"],
    });
  });

  it("lists where it is used when the file explorer deletes it", async () => {
    const deps = createDeleteDeps({ getResourceUsage: usedBySceneOne });

    await handleFileExplorerAction(deps, {
      _event: {
        detail: { itemId: "sprite-1", item: { value: "delete-item" } },
      },
    });

    expect(deps.store.openBlockedDeleteDialog).toHaveBeenCalledWith({
      itemId: "sprite-1",
    });
    expect(
      deps.projectService.deleteCharacterSpriteItem,
    ).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
  });

  it("lists the used sprites of a folder, with its character, instead of deleting it", async () => {
    const deps = createDeleteDeps({
      folderUsage: {
        items: [{ id: "sprite-1", name: "Smile", usages: [SCENE_USAGE] }],
        blocksDelete: true,
      },
    });

    await handleFileExplorerAction(deps, {
      _event: {
        detail: { itemId: "folder-1", item: { value: "delete-item" } },
      },
    });

    expect(deps.projectService.getResourceFolderUsage).toHaveBeenCalledWith({
      resourceType: "sprites",
      folderId: "folder-1",
      characterId: "character-1",
    });
    expect(deps.store.selectViewData()).toMatchObject({
      blockedDeleteItemId: undefined,
      blockedDeleteFolderId: "folder-1",
      blockedDeleteFolderName: "Faces",
      characterId: "character-1",
    });
    expect(
      deps.projectService.deleteCharacterSpriteItem,
    ).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
  });

  it("closes the list", () => {
    const deps = createDeleteDeps();
    deps.store.openBlockedDeleteDialog({ itemId: "sprite-1" });

    handleBlockedDeleteDialogClose(deps);

    expect(deps.store.selectViewData().blockedDeleteItemId).toBeUndefined();
    expect(deps.render).toHaveBeenCalledOnce();
  });
});
