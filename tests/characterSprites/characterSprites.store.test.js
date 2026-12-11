import { describe, expect, it } from "vitest";
import { EN_I18N, RU_I18N } from "../support/i18n.js";
import {
  addPendingUploads,
  clearCharacterSpritesView,
  closeBlockedDeleteDialog,
  createInitialState,
  openBlockedDeleteDialog,
  openBlockedFolderDeleteDialog,
  removePendingUploads,
  openSpritesheetCreateDialog,
  setActiveTagIds,
  setCharacterId,
  setCharacterSpriteGroups,
  selectAdjacentSpriteItemId,
  selectViewData,
  setFullImagePreviewDisplayMode,
  setItems,
  setProjectResolution,
  setSelectedFolderId,
  setSelectedItemId,
  setUiConfig,
  showFullImagePreview,
} from "../../src/pages/characterSprites/characterSprites.store.js";

const USAGE_SPRITES_DATA = {
  tree: [
    {
      id: "folder-1",
      children: [{ id: "sprite-1" }, { id: "sheet-1" }],
    },
  ],
  items: {
    "folder-1": { id: "folder-1", type: "folder", name: "Faces" },
    "sprite-1": {
      id: "sprite-1",
      type: "image",
      name: "Smile",
      fileId: "file-1",
    },
    "sheet-1": {
      id: "sheet-1",
      type: "spritesheet",
      name: "Blink",
      fileId: "file-2",
      animations: {},
    },
  },
};

describe("characterSprites store usage", () => {
  it.each([
    { inputMode: "mouse", itemId: "sprite-1" },
    { inputMode: "touch", itemId: "sprite-1" },
    { inputMode: "mouse", itemId: "sheet-1" },
    { inputMode: "touch", itemId: "sheet-1" },
  ])(
    "ends the $inputMode detail panel of $itemId with where it is used",
    ({ inputMode, itemId }) => {
      const state = createInitialState();
      state.characterName = "Character One";
      setUiConfig({ state }, { uiConfig: { inputMode } });
      setItems({ state }, { spritesData: USAGE_SPRITES_DATA });
      setSelectedItemId({ state }, { itemId });

      const viewData = selectViewData({ state, i18n: EN_I18N });

      expect(viewData.detailFields.at(-1)).toEqual({
        type: "slot",
        slot: "resource-usage",
        label: "",
      });
      expect(viewData.mobileDetailFields.at(-1)).toMatchObject({
        slot: "resource-usage",
      });
    },
  );

  it("leaves the usage out of a folder's detail panel", () => {
    const state = createInitialState();
    state.characterName = "Character One";
    setItems({ state }, { spritesData: USAGE_SPRITES_DATA });
    setSelectedFolderId({ state }, { folderId: "folder-1" });

    const viewData = selectViewData({ state, i18n: EN_I18N });

    expect(
      viewData.detailFields.some((field) => field.slot === "resource-usage"),
    ).toBe(false);
  });

  it("names the sprite or folder that cannot be deleted, with the character", () => {
    const state = createInitialState();
    state.characterName = "Character One";
    setCharacterId({ state }, { characterId: "character-1" });
    setItems({ state }, { spritesData: USAGE_SPRITES_DATA });

    openBlockedDeleteDialog({ state }, { itemId: "sprite-1" });
    expect(selectViewData({ state, i18n: EN_I18N })).toMatchObject({
      blockedDeleteItemId: "sprite-1",
      blockedDeleteItemName: "Smile",
      blockedDeleteFolderId: undefined,
    });

    closeBlockedDeleteDialog({ state });
    openBlockedFolderDeleteDialog({ state }, { folderId: "folder-1" });
    expect(selectViewData({ state, i18n: EN_I18N })).toMatchObject({
      blockedDeleteItemId: undefined,
      blockedDeleteFolderId: "folder-1",
      blockedDeleteFolderName: "Faces",
      characterId: "character-1",
    });

    closeBlockedDeleteDialog({ state });
    expect(selectViewData({ state, i18n: EN_I18N })).toMatchObject({
      blockedDeleteItemId: undefined,
      blockedDeleteFolderId: undefined,
    });
  });

  // The list belongs to the character the page showed.
  it("closes the list when the page leaves the character", () => {
    const state = createInitialState();
    setItems({ state }, { spritesData: USAGE_SPRITES_DATA });
    openBlockedFolderDeleteDialog({ state }, { folderId: "folder-1" });

    clearCharacterSpritesView({ state });

    expect(state.blockedDeleteFolderId).toBeUndefined();
    expect(state.blockedDeleteItemId).toBeUndefined();
  });
});

describe("characterSprites store", () => {
  it("marks media groups that contain child folders", () => {
    const state = createInitialState();
    state.characterName = "Hero";

    setItems(
      { state },
      {
        spritesData: {
          tree: [
            {
              id: "parent-folder",
              children: [{ id: "child-folder" }],
            },
          ],
          items: {
            "parent-folder": {
              id: "parent-folder",
              type: "folder",
              name: "Parent",
            },
            "child-folder": {
              id: "child-folder",
              type: "folder",
              name: "Child",
            },
          },
        },
      },
    );

    const viewData = selectViewData({ state, i18n: EN_I18N });

    expect(viewData.mediaGroups[0]).toEqual(
      expect.objectContaining({
        id: "parent-folder",
        hasChildren: false,
        hasChildFolders: true,
      }),
    );
  });

  it("hides a resolved sprite item while its pending upload card is still visible", () => {
    const state = createInitialState();
    state.characterName = "Hero";
    state.spritesData = {
      tree: [
        {
          id: "folder-1",
          children: [{ id: "sprite-1" }],
        },
      ],
      items: {
        "folder-1": {
          id: "folder-1",
          type: "folder",
          name: "Main",
        },
        "sprite-1": {
          id: "sprite-1",
          type: "image",
          name: "Hero Idle",
          fileId: "file-1",
          thumbnailFileId: "thumb-1",
        },
      },
    };

    addPendingUploads(
      { state },
      {
        items: [
          {
            id: "pending-sprite-1",
            parentId: "folder-1",
            name: "Hero Idle",
            resolvedItemId: "sprite-1",
          },
        ],
      },
    );

    const viewDataWhilePending = selectViewData({ state, i18n: EN_I18N });
    expect(
      viewDataWhilePending.mediaGroups[0].children.map((child) => child.id),
    ).toEqual(["pending-sprite-1"]);

    removePendingUploads(
      { state },
      {
        itemIds: ["pending-sprite-1"],
      },
    );

    const viewDataAfterPending = selectViewData({ state, i18n: EN_I18N });
    expect(
      viewDataAfterPending.mediaGroups[0].children.map((child) => child.id),
    ).toEqual(["sprite-1"]);
    expect(viewDataAfterPending.mediaGroups[0].children[0].previewFileId).toBe(
      "thumb-1",
    );
  });

  it("filters and searches sprites by tags", () => {
    const state = createInitialState();
    state.characterName = "Hero";
    state.tagsData = {
      tree: [{ id: "tag-idle" }, { id: "tag-attack" }],
      items: {
        "tag-idle": {
          id: "tag-idle",
          type: "tag",
          name: "Idle",
        },
        "tag-attack": {
          id: "tag-attack",
          type: "tag",
          name: "Attack",
        },
      },
    };
    state.spritesData = {
      tree: [
        {
          id: "folder-1",
          children: [{ id: "sprite-1" }, { id: "sprite-2" }],
        },
      ],
      items: {
        "folder-1": {
          id: "folder-1",
          type: "folder",
          name: "Main",
        },
        "sprite-1": {
          id: "sprite-1",
          type: "image",
          name: "Hero Idle",
          fileId: "file-1",
          tagIds: ["tag-idle"],
          resolvedTags: [{ id: "tag-idle", name: "Idle" }],
        },
        "sprite-2": {
          id: "sprite-2",
          type: "image",
          name: "Hero Attack",
          fileId: "file-2",
          tagIds: ["tag-attack"],
          resolvedTags: [{ id: "tag-attack", name: "Attack" }],
        },
      },
    };

    setActiveTagIds(
      { state },
      {
        tagIds: ["tag-idle"],
      },
    );

    const filteredViewData = selectViewData({ state, i18n: EN_I18N });
    expect(
      filteredViewData.mediaGroups[0].children.map((child) => child.id),
    ).toEqual(["sprite-1"]);

    setActiveTagIds(
      { state },
      {
        tagIds: ["tag-idle", "tag-attack"],
      },
    );

    const orFilteredViewData = selectViewData({ state, i18n: EN_I18N });
    expect(
      orFilteredViewData.mediaGroups[0].children.map((child) => child.id),
    ).toEqual(["sprite-1", "sprite-2"]);

    state.searchQuery = "attack";
    const searchViewData = selectViewData({ state, i18n: EN_I18N });
    expect(
      searchViewData.mediaGroups[0].children.map((child) => child.id),
    ).toEqual(["sprite-2"]);

    setActiveTagIds(
      { state },
      {
        tagIds: [],
      },
    );

    const searchOnlyViewData = selectViewData({ state, i18n: EN_I18N });
    expect(
      searchOnlyViewData.mediaGroups[0].children.map((child) => child.id),
    ).toEqual(["sprite-2"]);
  });

  it("shows matching sprite groups in character order", () => {
    const state = createInitialState();
    state.characterName = "Hero";
    state.tagsData = {
      tree: [{ id: "tag-expression" }, { id: "tag-idle" }, { id: "tag-body" }],
      items: {
        "tag-expression": {
          id: "tag-expression",
          type: "tag",
          name: "Expression",
        },
        "tag-idle": {
          id: "tag-idle",
          type: "tag",
          name: "Idle",
        },
        "tag-body": {
          id: "tag-body",
          type: "tag",
          name: "Body",
        },
      },
    };
    state.spritesData = {
      tree: [
        {
          id: "folder-1",
          children: [{ id: "sprite-1" }],
        },
      ],
      items: {
        "folder-1": {
          id: "folder-1",
          type: "folder",
          name: "Main",
        },
        "sprite-1": {
          id: "sprite-1",
          type: "image",
          name: "Hero Idle",
          fileId: "file-1",
          tagIds: ["tag-expression", "tag-idle"],
        },
      },
    };

    setCharacterSpriteGroups(
      { state },
      {
        spriteGroups: [
          {
            id: "expression",
            name: "Expression",
            tags: ["tag-expression"],
          },
          {
            id: "idle",
            name: "Idle",
            tags: ["tag-idle"],
          },
          {
            id: "body",
            name: "Body",
            tags: ["tag-body"],
          },
        ],
      },
    );
    setSelectedItemId(
      { state },
      {
        itemId: "sprite-1",
      },
    );

    const viewData = selectViewData({ state, i18n: EN_I18N });

    expect(viewData.selectedItemSpriteGroups).toEqual([
      {
        id: "expression",
        name: "Expression",
        tags: ["tag-expression"],
        tagSummary: "Expression",
      },
      {
        id: "idle",
        name: "Idle",
        tags: ["tag-idle"],
        tagSummary: "Idle",
      },
    ]);
    expect(
      viewData.detailFields.map((field) => field.slot).filter(Boolean),
    ).toContain("sprite-groups");
    expect(
      viewData.mobileDetailFields.map((field) => field.slot).filter(Boolean),
    ).not.toContain("sprite-groups");
  });

  it("provides tag labels to the edit form tag selector", () => {
    const state = createInitialState();
    state.tagsData = {
      tree: [{ id: "tag-idle" }],
      items: {
        "tag-idle": {
          id: "tag-idle",
          type: "tag",
          name: "Idle",
        },
      },
    };

    const viewData = selectViewData({ state, i18n: EN_I18N });

    expect(viewData.editForm.fields[2]).toMatchObject({
      name: "tagIds",
      type: "tag-select",
      options: [
        {
          label: "Idle",
          value: "tag-idle",
        },
      ],
    });
  });

  it("shows spritesheet items with preview and clip detail data", () => {
    const state = createInitialState();
    state.characterName = "Hero";
    state.spritesData = {
      tree: [
        {
          id: "folder-1",
          children: [{ id: "sheet-1" }],
        },
      ],
      items: {
        "folder-1": {
          id: "folder-1",
          type: "folder",
          name: "Main",
        },
        "sheet-1": {
          id: "sheet-1",
          type: "spritesheet",
          name: "Hero Sheet",
          fileId: "sheet-file",
          jsonData: {
            frames: {
              "idle-1": {},
              "idle-2": {},
            },
          },
          animations: {
            Idle: {
              frames: [0, 1],
              fps: 12,
              loop: true,
            },
          },
        },
      },
    };

    setSelectedItemId(
      { state },
      {
        itemId: "sheet-1",
      },
    );

    const viewData = selectViewData({ state, i18n: EN_I18N });

    expect(viewData.mediaGroups[0].children[0]).toMatchObject({
      id: "sheet-1",
      cardKind: "image",
      previewFileId: "sheet-file",
    });
    expect(viewData.selectedItemType).toBe("spritesheet");
    expect(viewData.detailPreviewFileId).toBe("sheet-file");
    expect(viewData.detailPreviewAtlas).toBe(
      state.spritesData.items["sheet-1"].jsonData,
    );
    expect(viewData.detailClipOptions).toEqual([
      expect.objectContaining({
        name: "Idle",
        frameCount: 2,
        fpsLabel: "12",
      }),
    ]);
    expect(
      viewData.detailFields.map((field) => field.slot).filter(Boolean),
    ).toContain("spritesheet-preview");
    expect(
      viewData.detailFields.map((field) => field.slot).filter(Boolean),
    ).toContain("spritesheet-animations");
    expect(viewData.acceptedFileTypes).toContain(".json");
  });

  it("opens the spritesheet add dialog from dropped spritesheet files", () => {
    const state = createInitialState();
    const importData = {
      suggestedName: "Hero Sheet",
      defaultWidth: 64,
      defaultHeight: 96,
      jsonData: {
        frames: {
          "idle-1": {},
        },
      },
      animations: {
        Idle: {
          frames: [0],
          fps: 24,
          loop: true,
        },
      },
    };

    openSpritesheetCreateDialog(
      { state },
      {
        parentId: "folder-1",
        previewUrl: "blob:sheet",
        importData,
        sourceFiles: {
          pngFiles: [{ name: "hero.png" }],
          pngFile: {
            name: "hero.png",
          },
          atlasFile: {
            name: "hero.json",
          },
        },
        values: {
          name: "Hero Sheet",
          description: "",
          tagIds: [],
          source: "file",
          width: 64,
          height: 96,
        },
      },
    );

    const viewData = selectViewData({ state, i18n: EN_I18N });

    expect(viewData.isSpritesheetAddDialogOpen).toBe(true);
    expect(viewData.isSpritesheetEditDialogOpen).toBe(false);
    expect(viewData.spritesheetAddForm.title).toBe("Add Spritesheet");
    expect(
      viewData.spritesheetAddForm.fields.map(
        (field) => field.name ?? field.slot,
      ),
    ).toEqual(["name", "description", "tagIds", "source", "spritesheet-files"]);
    expect(viewData.spritesheetDialogValues.source).toBe("file");
    expect(viewData.spritesheetCreateFileLabels).toMatchObject({
      show: true,
      pngFileName: "hero.png",
      jsonFileName: "hero.json",
    });
  });

  it("uses the original file and exposes adjacent controls for the full preview overlay", () => {
    const state = createInitialState();
    state.characterName = "Hero";
    state.spritesData = {
      tree: [
        {
          id: "folder-1",
          children: [
            { id: "sprite-1" },
            { id: "sprite-2" },
            { id: "sprite-3" },
          ],
        },
      ],
      items: {
        "folder-1": {
          id: "folder-1",
          type: "folder",
          name: "Main",
        },
        "sprite-1": {
          id: "sprite-1",
          type: "image",
          name: "Hero Idle",
          fileId: "file-1",
        },
        "sprite-2": {
          id: "sprite-2",
          type: "image",
          name: "Hero Smile",
          fileId: "original-file",
          thumbnailFileId: "thumbnail-file",
          width: 48,
          height: 48,
        },
        "sprite-3": {
          id: "sprite-3",
          type: "image",
          name: "Hero Sad",
          fileId: "file-3",
        },
      },
    };

    setSelectedItemId(
      { state },
      {
        itemId: "sprite-2",
      },
    );
    showFullImagePreview(
      { state },
      {
        itemId: "sprite-2",
      },
    );

    const viewData = selectViewData({ state, i18n: EN_I18N });
    expect(state.fullImagePreviewVisible).toBe(true);
    expect(state.fullImagePreviewFileId).toBe("original-file");
    expect(viewData.fullImagePreviewBreadcrumb).toBe("Main > Hero Smile");
    expect(viewData.fullImagePreviewFrameStyle).toContain(
      "aspect-ratio: 1920 / 1080",
    );
    expect(viewData.fullImagePreviewFrameStyle).toContain(
      "width: min(88vw, calc((var(--rvn-app-viewport-height, 100vh) - 120px) * (1920 / 1080)))",
    );
    expect(viewData.fullImagePreviewImageWrapperStyle).toContain("width: 2.5%");
    expect(viewData.fullImagePreviewImageWrapperStyle).toContain(
      "height: 4.444444444444445%",
    );
    expect(viewData.fullImagePreviewCanvasModeButton.selected).toBe(true);
    expect(viewData.fullImagePreviewFitModeButton.selected).toBe(false);
    expect(viewData.fullImagePreviewPreviousVisible).toBe(true);
    expect(viewData.fullImagePreviewNextVisible).toBe(true);
  });

  it("uses project resolution for full sprite preview sizing and sets mode", () => {
    const state = createInitialState();
    state.characterName = "Hero";
    state.spritesData = {
      tree: [
        {
          id: "folder-1",
          children: [{ id: "sprite-1" }],
        },
      ],
      items: {
        "folder-1": {
          id: "folder-1",
          type: "folder",
          name: "Main",
        },
        "sprite-1": {
          id: "sprite-1",
          type: "image",
          name: "Hero Icon",
          fileId: "sprite-file",
          width: 54,
          height: 96,
        },
      },
    };

    setProjectResolution(
      { state },
      {
        projectResolution: {
          width: 1080,
          height: 1920,
        },
      },
    );
    setSelectedItemId(
      { state },
      {
        itemId: "sprite-1",
      },
    );
    showFullImagePreview(
      { state },
      {
        itemId: "sprite-1",
      },
    );

    const canvasViewData = selectViewData({ state, i18n: EN_I18N });
    expect(canvasViewData.fullImagePreviewFrameStyle).toContain(
      "aspect-ratio: 1080 / 1920",
    );
    expect(canvasViewData.fullImagePreviewImageWrapperStyle).toContain(
      "width: 5%",
    );
    expect(canvasViewData.fullImagePreviewImageWrapperStyle).toContain(
      "height: 5%",
    );

    setFullImagePreviewDisplayMode(
      { state },
      {
        displayMode: "fit",
      },
    );

    const fitViewData = selectViewData({ state, i18n: EN_I18N });
    expect(state.fullImagePreviewDisplayMode).toBe("fit");
    expect(fitViewData.fullImagePreviewImageWrapperStyle).toBe(
      "position: absolute; inset: 0;",
    );
    expect(fitViewData.fullImagePreviewCanvasModeButton.selected).toBe(false);
    expect(fitViewData.fullImagePreviewFitModeButton.selected).toBe(true);

    setFullImagePreviewDisplayMode(
      { state },
      {
        displayMode: "canvas",
      },
    );
    expect(state.fullImagePreviewDisplayMode).toBe("canvas");
  });

  it("jumps adjacent sprite selection by distance and clamps to visible bounds", () => {
    const state = createInitialState();
    state.characterName = "Hero";
    state.spritesData = {
      tree: [
        {
          id: "folder-1",
          children: [
            { id: "sprite-1" },
            { id: "sprite-2" },
            { id: "sprite-3" },
            { id: "sprite-4" },
            { id: "sprite-5" },
          ],
        },
      ],
      items: {
        "folder-1": {
          id: "folder-1",
          type: "folder",
          name: "Main",
        },
        "sprite-1": {
          id: "sprite-1",
          type: "image",
          name: "Hero 1",
        },
        "sprite-2": {
          id: "sprite-2",
          type: "image",
          name: "Hero 2",
        },
        "sprite-3": {
          id: "sprite-3",
          type: "image",
          name: "Hero 3",
        },
        "sprite-4": {
          id: "sprite-4",
          type: "image",
          name: "Hero 4",
        },
        "sprite-5": {
          id: "sprite-5",
          type: "image",
          name: "Hero 5",
        },
      },
    };

    expect(
      selectAdjacentSpriteItemId(
        { state },
        {
          itemId: "sprite-2",
          direction: "next",
          distance: 10,
          clamp: true,
        },
      ),
    ).toBe("sprite-5");
    expect(
      selectAdjacentSpriteItemId(
        { state },
        {
          itemId: "sprite-2",
          direction: "previous",
          distance: 10,
          clamp: true,
        },
      ),
    ).toBe("sprite-1");
    expect(
      selectAdjacentSpriteItemId(
        { state },
        {
          itemId: "sprite-5",
          direction: "next",
        },
      ),
    ).toBeUndefined();
  });

  it("picks the plural form of each spritesheet clip's frame count", () => {
    const state = createInitialState();
    state.characterName = "Hero";
    const frames = (count) =>
      Array.from({ length: count }, (_, index) => `frame-${index}`);
    state.spritesheetDialogDraftAnimations = {
      idle: { frames: frames(1), fps: 12 },
      walk: { frames: frames(3), fps: 12 },
      run: { frames: frames(5), fps: 12 },
    };
    const summaries = (i18n) =>
      selectViewData({ state, i18n }).spritesheetDialogClipOptions.map(
        (clip) => clip.summaryLabel,
      );

    expect(summaries(EN_I18N)).toEqual([
      "1 frame • 12 fps",
      "3 frames • 12 fps",
      "5 frames • 12 fps",
    ]);
    expect(summaries(RU_I18N)).toEqual([
      "1 кадр • 12 FPS",
      "3 кадра • 12 FPS",
      "5 кадров • 12 FPS",
    ]);
  });
});
