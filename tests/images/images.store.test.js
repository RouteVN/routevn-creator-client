import { describe, expect, it } from "vitest";
import { EN_I18N, FR_I18N, RU_I18N } from "../support/i18n.js";
import {
  clearFullImagePreviewSuppressNextClick,
  clearFullImagePreviewTouchStartPoint,
  closeBlockedDeleteDialog,
  closeDeleteDialog,
  commitDetailTagIds,
  createInitialState,
  finishDeletingItem,
  hideFullImagePreview,
  openBlockedDeleteDialog,
  openBlockedFolderDeleteDialog,
  openDeleteDialog,
  selectAdjacentImageItemId,
  selectFullImagePreviewSuppressNextClick,
  selectFullImagePreviewTouchStartPoint,
  selectDeleteDialogItemId,
  selectIsDeletingItem,
  selectViewData,
  setFullImagePreviewDisplayMode,
  setFullImagePreviewTouchStartPoint,
  setDetailTagIds,
  setItems,
  setProjectResolution,
  setSelectedItemId,
  setTagsData,
  setUiConfig,
  showFullImagePreview,
  startDeletingItem,
  suppressNextFullImagePreviewClick,
} from "../../src/pages/images/images.store.js";

const createContext = () => ({
  state: createInitialState(),
  i18n: {
    resourcePages: {},
    imagesPage: {
      title: "Images",
      deleteButton: "Delete",
      deleteMessage: "Delete {itemName}? This cannot be undone.",
      deleteTargetFallback: "this image",
      deleteTargetName: '"{name}"',
      deleteTitle: "Delete Image",
    },
  },
});

describe("images store detail tag draft", () => {
  it("uses the form-owned sticky edit action", () => {
    const viewData = selectViewData({
      state: createInitialState(),
      i18n: EN_I18N,
    });

    expect(viewData.editForm).not.toHaveProperty("sticky");
    expect(viewData.editForm.actions).toEqual({
      buttons: [
        {
          id: "submit",
          variant: "pr",
          validate: true,
          label: "Update",
        },
      ],
    });
  });

  it("uses tag names for selected values in the edit form", () => {
    const context = createContext();

    setTagsData(context, {
      tagsData: {
        tree: [{ id: "tag-background" }],
        items: {
          "tag-background": {
            id: "tag-background",
            type: "tag",
            name: "Background",
          },
        },
      },
    });

    const viewData = selectViewData(context);
    const tagField = viewData.editForm.fields.find(
      (field) => field.name === "tagIds",
    );

    expect(tagField.options).toEqual([
      {
        label: "Background",
        value: "tag-background",
      },
    ]);
  });

  it("suppresses the mobile detail sheet for file explorer item jumps", () => {
    const context = createContext();

    setUiConfig(context, {
      uiConfig: {
        id: "touch",
      },
    });
    setItems(context, {
      data: {
        tree: [{ id: "image-1" }],
        items: {
          "image-1": {
            id: "image-1",
            type: "image",
            name: "Hero",
          },
        },
      },
    });

    setSelectedItemId(context, {
      itemId: "image-1",
      suppressMobileDetailSheet: true,
    });

    expect(selectViewData(context).showMobileDetailSheet).toBe(false);

    setSelectedItemId(context, {
      itemId: "image-1",
    });

    expect(selectViewData(context).showMobileDetailSheet).toBe(true);
  });

  it("preserves a local detail tag draft across tag-only data refreshes", () => {
    const context = createContext();

    setTagsData(context, {
      tagsData: {
        tree: [{ id: "tag-1" }],
        items: {
          "tag-1": {
            id: "tag-1",
            type: "tag",
            name: "Background",
          },
        },
      },
    });
    setItems(context, {
      data: {
        tree: [{ id: "image-1" }],
        items: {
          "image-1": {
            id: "image-1",
            type: "image",
            name: "Hero",
            tagIds: [],
          },
        },
      },
    });
    setSelectedItemId(context, {
      itemId: "image-1",
    });

    setDetailTagIds(context, {
      tagIds: ["tag-1"],
    });
    setItems(context, {
      data: {
        tree: [{ id: "image-1" }],
        items: {
          "image-1": {
            id: "image-1",
            type: "image",
            name: "Hero",
            tagIds: [],
          },
        },
      },
    });

    expect(context.state.detailTagIds).toEqual(["tag-1"]);
    expect(context.state.detailTagIdsDirty).toBe(true);
  });

  it("clears the local draft after the detail tag selection is saved", () => {
    const context = createContext();

    setTagsData(context, {
      tagsData: {
        tree: [{ id: "tag-1" }],
        items: {
          "tag-1": {
            id: "tag-1",
            type: "tag",
            name: "Background",
          },
        },
      },
    });

    setDetailTagIds(context, {
      tagIds: ["tag-1"],
    });
    commitDetailTagIds(context, {
      tagIds: ["tag-1"],
    });

    expect(context.state.detailTagIds).toEqual(["tag-1"]);
    expect(context.state.detailTagIdsDirty).toBe(false);
  });
});

describe("images store delete dialog", () => {
  it("tracks the selected image for delete confirmation", () => {
    const context = createContext();

    setItems(context, {
      data: {
        tree: [{ id: "image-1" }],
        items: {
          "image-1": {
            id: "image-1",
            type: "image",
            name: "Hero",
          },
        },
      },
    });

    openDeleteDialog(context, {
      itemId: "image-1",
    });

    const viewData = selectViewData(context);
    expect(viewData.deleteDialogOpen).toBe(true);
    expect(viewData.deleteDialogTitle).toBe("Delete Image");
    expect(viewData.deleteDialogMessage).toBe(
      'Delete "Hero"? This cannot be undone.',
    );
    expect(viewData.deleteDialogConfirmLabel).toBe("Delete");
    expect(selectDeleteDialogItemId(context)).toBe("image-1");

    closeDeleteDialog(context);

    expect(selectDeleteDialogItemId(context)).toBeUndefined();
    expect(selectViewData(context).deleteDialogOpen).toBe(false);
  });

  it("tracks the used image, or the folder of used images, that cannot be deleted", () => {
    const context = createContext();
    setItems(context, {
      data: {
        tree: [{ id: "folder-1", children: [{ id: "image-1" }] }],
        items: {
          "folder-1": { id: "folder-1", type: "folder", name: "Folder One" },
          "image-1": {
            id: "image-1",
            type: "image",
            name: "Hero",
            parentId: "folder-1",
          },
        },
      },
    });

    openDeleteDialog(context, { itemId: "image-1" });
    openBlockedDeleteDialog(context, { itemId: "image-1" });

    expect(selectViewData(context)).toMatchObject({
      deleteDialogOpen: false,
      blockedDeleteImageId: "image-1",
      blockedDeleteImageName: "Hero",
      blockedDeleteFolderId: undefined,
    });

    closeBlockedDeleteDialog(context);
    openBlockedFolderDeleteDialog(context, { folderId: "folder-1" });

    expect(selectViewData(context)).toMatchObject({
      blockedDeleteImageId: undefined,
      blockedDeleteFolderId: "folder-1",
      blockedDeleteFolderName: "Folder One",
    });

    closeBlockedDeleteDialog(context);

    expect(selectViewData(context)).toMatchObject({
      blockedDeleteImageId: undefined,
      blockedDeleteFolderId: undefined,
    });
  });

  it("tracks the images whose delete is running", () => {
    const context = createContext();

    expect(selectIsDeletingItem(context, { itemId: "image-1" })).toBe(false);

    startDeletingItem(context, { itemId: "image-1" });
    startDeletingItem(context, { itemId: "image-1" });
    startDeletingItem(context, { itemId: "image-2" });

    expect(selectIsDeletingItem(context, { itemId: "image-1" })).toBe(true);
    expect(selectIsDeletingItem(context, { itemId: "image-2" })).toBe(true);

    finishDeletingItem(context, { itemId: "image-1" });

    expect(selectIsDeletingItem(context, { itemId: "image-1" })).toBe(false);
    expect(selectIsDeletingItem(context, { itemId: "image-2" })).toBe(true);
  });

  it("quotes the image name with the catalog template", () => {
    const context = { ...createContext(), i18n: RU_I18N };

    setItems(context, {
      data: {
        tree: [{ id: "image-1" }],
        items: {
          "image-1": {
            id: "image-1",
            type: "image",
            name: "Hero",
          },
        },
      },
    });
    openDeleteDialog(context, {
      itemId: "image-1",
    });

    expect(selectViewData(context).deleteDialogMessage).toBe(
      "Удалить «Hero»? Это действие нельзя отменить.",
    );
  });
});

describe("images store preview navigation", () => {
  it("marks media groups that contain child folders", () => {
    const context = createContext();

    setItems(context, {
      data: {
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
    });

    const viewData = selectViewData(context);

    expect(viewData.mediaGroups[0]).toEqual(
      expect.objectContaining({
        id: "parent-folder",
        hasChildren: false,
        hasChildFolders: true,
      }),
    );
    expect(viewData.mediaGroups[1]).toEqual(
      expect.objectContaining({
        id: "child-folder",
        hasChildren: false,
        hasChildFolders: false,
      }),
    );
  });

  it.each([
    ["thumbnail-file", "thumbnail-file"],
    [undefined, "original-file"],
  ])(
    "uses grid preview %s with fallback to the original",
    (thumbnailFileId, expectedFileId) => {
      const context = createContext();
      setItems(context, {
        data: {
          tree: [{ id: "image-1" }],
          items: {
            "image-1": {
              id: "image-1",
              type: "image",
              name: "Image One",
              fileId: "original-file",
              thumbnailFileId,
            },
          },
        },
      });
      const viewData = selectViewData(context);
      expect(viewData.mediaGroups[0].children[0].previewFileId).toBe(
        expectedFileId,
      );
    },
  );

  it("uses the original file for the full preview overlay", () => {
    const context = createContext();

    setItems(context, {
      data: {
        tree: [{ id: "image-1" }],
        items: {
          "image-1": {
            id: "image-1",
            type: "image",
            name: "Image 1",
            fileId: "original-file",
            thumbnailFileId: "thumbnail-file",
          },
        },
      },
    });

    showFullImagePreview(context, {
      itemId: "image-1",
    });

    expect(context.state.fullImagePreviewVisible).toBe(true);
    expect(context.state.fullImagePreviewItemId).toBe("image-1");
    expect(context.state.fullImagePreviewFileId).toBe("original-file");
  });

  it("shows the preview folder and item names as a breadcrumb", () => {
    const context = createContext();

    setItems(context, {
      data: {
        tree: [
          {
            id: "backgrounds",
            children: [{ id: "image-1" }],
          },
        ],
        items: {
          backgrounds: {
            id: "backgrounds",
            type: "folder",
            name: "Backgrounds",
          },
          "image-1": {
            id: "image-1",
            type: "image",
            name: "School",
            fileId: "school-file",
          },
        },
      },
    });

    showFullImagePreview(context, {
      itemId: "image-1",
    });

    expect(selectViewData(context).fullImagePreviewBreadcrumb).toBe(
      "Backgrounds > School",
    );

    hideFullImagePreview(context);

    expect(context.state.fullImagePreviewItemId).toBeUndefined();
  });

  it("can show the full preview image at project canvas scale", () => {
    const context = createContext();

    setProjectResolution(context, {
      projectResolution: {
        width: 1920,
        height: 1080,
      },
    });
    setItems(context, {
      data: {
        tree: [{ id: "image-1" }],
        items: {
          "image-1": {
            id: "image-1",
            type: "image",
            name: "Small Icon",
            fileId: "icon-file",
            width: 48,
            height: 48,
          },
        },
      },
    });
    setSelectedItemId(context, {
      itemId: "image-1",
    });
    showFullImagePreview(context, {
      itemId: "image-1",
    });

    const viewData = selectViewData(context);

    expect(viewData.fullImagePreviewImageWrapperStyle).toContain("width: 2.5%");
    expect(viewData.fullImagePreviewImageWrapperStyle).toContain(
      "height: 4.444444444444445%",
    );
    expect(viewData.fullImagePreviewCanvasModeButton.selected).toBe(true);
    expect(viewData.fullImagePreviewFitModeButton.selected).toBe(false);
  });

  it("writes the image's dimensions as the locale does", () => {
    const context = createContext();
    setItems(context, {
      data: {
        tree: [{ id: "image-1" }],
        items: {
          "image-1": {
            id: "image-1",
            type: "image",
            name: "Image One",
            fileId: "image-file",
            width: 1920,
            height: 1080,
          },
        },
      },
    });
    setSelectedItemId(context, { itemId: "image-1" });
    const dimensions = (i18n) =>
      selectViewData({ state: context.state, i18n }).detailFields.find(
        (field) => field.label === i18n.resourcePages.dimensionsLabel,
      ).value;

    expect(dimensions(EN_I18N)).toBe("1920 × 1080");
    expect(dimensions(FR_I18N)).toBe("1920\u00a0×\u00a01080");
  });

  it("sets the full preview display mode", () => {
    const context = createContext();

    expect(context.state.fullImagePreviewDisplayMode).toBe("canvas");

    setFullImagePreviewDisplayMode(context, {
      displayMode: "fit",
    });
    expect(context.state.fullImagePreviewDisplayMode).toBe("fit");

    setFullImagePreviewDisplayMode(context, {
      displayMode: "canvas",
    });
    expect(context.state.fullImagePreviewDisplayMode).toBe("canvas");

    setFullImagePreviewDisplayMode(context, {
      displayMode: "unknown",
    });
    expect(context.state.fullImagePreviewDisplayMode).toBe("canvas");
  });

  it("tracks and clears full preview touch interaction state", () => {
    const context = createContext();

    setFullImagePreviewTouchStartPoint(context, {
      x: 24,
      y: 32,
    });
    suppressNextFullImagePreviewClick(context);

    expect(selectFullImagePreviewTouchStartPoint(context)).toEqual({
      x: 24,
      y: 32,
    });
    expect(selectFullImagePreviewSuppressNextClick(context)).toBe(true);

    clearFullImagePreviewTouchStartPoint(context);
    clearFullImagePreviewSuppressNextClick(context);

    expect(selectFullImagePreviewTouchStartPoint(context)).toBeUndefined();
    expect(selectFullImagePreviewSuppressNextClick(context)).toBe(false);

    setFullImagePreviewTouchStartPoint(context, {
      x: 24,
      y: 32,
    });
    suppressNextFullImagePreviewClick(context);
    hideFullImagePreview(context);

    expect(selectFullImagePreviewTouchStartPoint(context)).toBeUndefined();
    expect(selectFullImagePreviewSuppressNextClick(context)).toBe(false);
  });

  it("uses the project resolution frame for the full preview overlay", () => {
    const context = createContext();
    const viewData = selectViewData(context);

    expect(viewData.fullImagePreviewFrameStyle).toContain(
      "aspect-ratio: 1920 / 1080",
    );
    expect(viewData.fullImagePreviewFrameStyle).toContain(
      "width: min(88vw, calc((var(--rvn-app-viewport-height, 100vh) - 120px) * (1920 / 1080)))",
    );
  });

  it("jumps adjacent image selection by distance and clamps to visible bounds", () => {
    const context = createContext();

    setItems(context, {
      data: {
        tree: [
          { id: "image-1" },
          { id: "image-2" },
          { id: "image-3" },
          { id: "image-4" },
          { id: "image-5" },
        ],
        items: {
          "image-1": {
            id: "image-1",
            type: "image",
            name: "Image 1",
          },
          "image-2": {
            id: "image-2",
            type: "image",
            name: "Image 2",
          },
          "image-3": {
            id: "image-3",
            type: "image",
            name: "Image 3",
          },
          "image-4": {
            id: "image-4",
            type: "image",
            name: "Image 4",
          },
          "image-5": {
            id: "image-5",
            type: "image",
            name: "Image 5",
          },
        },
      },
    });

    expect(
      selectAdjacentImageItemId(context, {
        itemId: "image-2",
        direction: "next",
        distance: 10,
        clamp: true,
      }),
    ).toBe("image-5");
    expect(
      selectAdjacentImageItemId(context, {
        itemId: "image-2",
        direction: "previous",
        distance: 10,
        clamp: true,
      }),
    ).toBe("image-1");
    expect(
      selectAdjacentImageItemId(context, {
        itemId: "image-5",
        direction: "next",
      }),
    ).toBeUndefined();
  });
});
