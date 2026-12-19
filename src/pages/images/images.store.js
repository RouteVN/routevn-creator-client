import { formatDimensions } from "../../internal/dates.js";
import { formatFileSize } from "../../internal/files.js";
import { applyFolderRequiredRootDragOptions } from "../../internal/fileExplorerDragOptions.js";
import { formatI18nCopy } from "../../internal/ui/i18nCopy.js";
import { createMediaPageStore } from "../../internal/ui/resourcePages/media/createMediaPageStore.js";
import { createTagField } from "../../internal/ui/resourcePages/tags.js";
import { matchesTagAwareSearch } from "../../internal/resourceTags.js";
import {
  DEFAULT_PROJECT_RESOLUTION,
  requireProjectResolution,
} from "../../internal/projectResolution.js";
import {
  IMAGE_PREVIEW_DISPLAY_MODE_CANVAS,
  createImagePreviewOverlayViewData,
  isImagePreviewDisplayMode,
} from "../../internal/ui/resourcePages/imagePreviewOverlay.js";
import {
  DEFAULT_FILE_EXPLORER_AUTO_COLLAPSE_THRESHOLD,
  shouldStartCollapsedFileExplorer,
} from "../../internal/ui/resourcePages/media/mediaPageShared.js";
import { RESOURCE_USAGE_DETAIL_FIELD } from "../../internal/ui/resourcePages/resourceDeleteUsage.js";
import {
  createResourceScaleDetailField,
  createResourceScaleSlotField,
  getResourceScale,
  getResourceScalePreviewImage,
} from "../../internal/ui/resourcePages/resourceScaleFields.js";
import { selectImagesPageCopy } from "./support/imagesPageCopy.js";

const AUTO_COLLAPSE_FILE_EXPLORER_ITEM_THRESHOLD =
  DEFAULT_FILE_EXPLORER_AUTO_COLLAPSE_THRESHOLD;
const IMAGE_CARD_MAX_WIDTH = 400;
const IMAGE_CARD_HEIGHT = 225;
export const IMAGE_TAG_SCOPE_KEY = "images";

const resolveImageAspectRatio = (item) => {
  const width = Number(item?.width);
  const height = Number(item?.height);

  if (!Number.isFinite(width) || !Number.isFinite(height) || height <= 0) {
    return "16 / 9";
  }

  return `${Math.max(1, Math.round(width))} / ${Math.max(1, Math.round(height))}`;
};

const buildDetailFields = (item, { copy, dateTime } = {}) => {
  if (!item) {
    return [];
  }

  return [
    {
      type: "slot",
      slot: "image-file-id",
      label: "",
    },
    {
      type: "description",
      value: item.description ?? "",
    },
    {
      type: "slot",
      slot: "image-tags",
      label: copy.tagsLabel,
    },
    {
      type: "text",
      label: copy.fileTypeLabel,
      value: item.fileType ?? "",
    },
    {
      type: "text",
      label: copy.fileSizeLabel,
      value: formatFileSize(item.fileSize, dateTime),
    },
    {
      type: "text",
      label: copy.dimensionsLabel,
      value:
        item.width && item.height
          ? formatDimensions(item.width, item.height, dateTime)
          : "",
    },
    createResourceScaleDetailField(item, copy, dateTime),
    RESOURCE_USAGE_DETAIL_FIELD,
  ];
};

const buildMediaItem = (item) => ({
  id: item.id,
  name: item.name,
  cardKind: "image",
  fileId: item.fileId,
  previewFileId: item.thumbnailFileId ?? item.fileId,
  previewAspectRatio: resolveImageAspectRatio(item),
  canPreview: false,
});

const buildPendingMediaItem = (item) => ({
  id: item.id,
  name: item.name,
  cardKind: "image",
  isProcessing: true,
  isInteractive: false,
  canPreview: false,
});

const selectVisibleImageIds = ({ mediaGroups, items } = {}) => {
  return (mediaGroups ?? []).flatMap((group) =>
    (group.children ?? [])
      .map((child) => child.id)
      .filter((childItemId) => items?.[childItemId]?.type === "image"),
  );
};

const resolveAdjacentImageItemId = ({
  visibleImageIds,
  itemId,
  direction,
  distance = 1,
  clamp = false,
} = {}) => {
  const step =
    direction === "next" ? 1 : direction === "previous" ? -1 : undefined;
  if (!step) {
    return undefined;
  }

  const numericDistance = Number(distance);
  const itemDistance =
    Number.isFinite(numericDistance) && numericDistance > 0
      ? Math.floor(numericDistance)
      : 1;
  const imageIds = visibleImageIds ?? [];

  if (imageIds.length === 0) {
    return undefined;
  }

  const currentIndex = imageIds.indexOf(itemId);
  if (currentIndex === -1) {
    return step > 0 ? imageIds[0] : imageIds[imageIds.length - 1];
  }

  let nextIndex = currentIndex + step * itemDistance;
  if (clamp) {
    nextIndex = Math.max(0, Math.min(nextIndex, imageIds.length - 1));
  }

  return imageIds[nextIndex];
};

const createEditForm = ({ copy, tagOptions } = {}) => ({
  title: copy.editTitle,
  actions: {
    buttons: [
      {
        id: "submit",
        variant: "pr",
        validate: true,
        label: copy.updateButton,
      },
    ],
  },
  fields: [
    {
      name: "name",
      type: "input-text",
      label: copy.nameLabel,
      required: true,
    },
    {
      name: "description",
      type: "input-textarea",
      label: copy.descriptionLabel,
      required: false,
    },
    createTagField({
      label: copy.tagsLabel,
      placeholder: copy.selectTagsPlaceholder,
      addOptionLabel: copy.addTagOption,
      options: tagOptions,
    }),
    {
      type: "slot",
      slot: "image-slot",
      label: copy.imageLabel,
    },
    createResourceScaleSlotField(copy),
  ],
});

const {
  createInitialState: createMediaInitialState,
  setItems: setBaseItems,
  addPendingUploads,
  removePendingUploads,
  updatePendingUpload,
  setSelectedItemId: setBaseSelectedItemId,
  setSelectedFolderId,
  openEditDialog: openMediaEditDialog,
  closeEditDialog,
  openFolderNameDialog,
  closeFolderNameDialog,
  setEditUpload,
  setUiConfig,
  setAppWindowMetrics,
  selectItemById,
  openMobileFileExplorer,
  closeMobileFileExplorer,
  selectSelectedItem,
  selectSelectedItemId,
  selectEditItemId,
  selectEditUploadResult,
  selectFolderById,
  selectSelectedFolderId,
  selectFolderNameDialogItemId,
  selectIsTouchMode,
  selectIsTabletLandscape,
  selectIsMobileFileExplorerOpen,
  setSearchQuery,
  setTagsData,
  setActiveTagIds,
  setDetailTagIds,
  commitDetailTagIds,
  setDetailTagPopoverOpen,
  openCreateTagDialog,
  closeCreateTagDialog,
  setCreateTagSubmitting,
  selectTagsData,
  selectActiveTagIds,
  selectDetailTagIds,
  selectCreateTagContext,
  selectIsCreateTagSubmitting,
  selectViewData: selectMediaViewData,
} = createMediaPageStore({
  itemType: "image",
  resourceType: "images",
  title: "",
  selectedResourceId: "images",
  uploadText: "",
  acceptedFileTypes: [".jpg", ".jpeg", ".png", ".webp"],
  imageHeight: IMAGE_CARD_HEIGHT,
  maxWidth: IMAGE_CARD_MAX_WIDTH,
  showZoomControls: true,
  matchesSearch: matchesTagAwareSearch,
  buildDetailFields,
  buildMediaItem,
  buildPendingMediaItem,
  createEditForm,
  copy: selectImagesPageCopy,
  getSelectedPreviewFileId: (item) => item?.thumbnailFileId ?? item?.fileId,
  tagging: {
    tagFilterPlaceholder: "",
  },
  hiddenMobileDetailSlots: ["image-file-id"],
  extendViewData: ({ state, selectedItem, baseViewData, copy }) => {
    const previewItemId = state.fullImagePreviewItemId ?? state.selectedItemId;
    const previewImage = state.data?.items?.[previewItemId];
    const previewFlatItem = baseViewData.flatItems.find(
      (item) => item.id === previewItemId,
    );
    const projectResolution = requireProjectResolution(
      state.projectResolution,
      copy.projectResolutionLabel,
    );
    const visibleImageIds = selectVisibleImageIds({
      mediaGroups: baseViewData.mediaGroups,
      items: state.data?.items,
    });
    const previousItemId = previewItemId
      ? resolveAdjacentImageItemId({
          visibleImageIds,
          itemId: previewItemId,
          direction: "previous",
        })
      : undefined;
    const nextItemId = previewItemId
      ? resolveAdjacentImageItemId({
          visibleImageIds,
          itemId: previewItemId,
          direction: "next",
        })
      : undefined;
    const viewData = { ...baseViewData };

    Object.assign(
      viewData,
      createImagePreviewOverlayViewData({
        state,
        image: previewImage,
        projectResolution,
        previousItemId,
        nextItemId,
        breadcrumb: previewFlatItem?.fullLabel ?? previewImage?.name,
        copy,
      }),
    );
    const deleteDialogItem = state.deleteDialogItemId
      ? state.data?.items?.[state.deleteDialogItemId]
      : undefined;
    const deleteDialogItemName = deleteDialogItem?.name
      ? formatI18nCopy(copy.deleteTargetName, { name: deleteDialogItem.name })
      : copy.deleteTargetFallback;
    viewData.deleteDialogOpen = state.deleteDialogOpen;
    viewData.selectedOriginalFileId = selectedItem?.fileId;
    viewData.deleteDialogTitle = copy.deleteTitle;
    viewData.deleteDialogMessage = formatI18nCopy(copy.deleteMessage, {
      itemName: deleteDialogItemName,
    });
    viewData.deleteDialogConfirmLabel = copy.deleteButton;
    viewData.blockedDeleteImageId = state.blockedDeleteItemId;
    viewData.blockedDeleteImageName =
      state.data?.items?.[state.blockedDeleteItemId]?.name ?? "";
    viewData.blockedDeleteFolderId = state.blockedDeleteFolderId;
    viewData.blockedDeleteFolderName =
      state.data?.items?.[state.blockedDeleteFolderId]?.name ?? "";
    viewData.scaleLabel = copy.scaleLabel;
    viewData.editScale = state.editScale;
    viewData.editScaleImage = getResourceScalePreviewImage({
      item: state.data?.items?.[state.editItemId],
      uploadResult: state.editUploadResult,
    });
    viewData.projectResolution = projectResolution;
    return viewData;
  },
});

export const createInitialState = () => ({
  ...createMediaInitialState(),
  fullImagePreviewVisible: false,
  fullImagePreviewItemId: undefined,
  fullImagePreviewFileId: undefined,
  fullImagePreviewDisplayMode: IMAGE_PREVIEW_DISPLAY_MODE_CANVAS,
  fullImagePreviewTouchStartPoint: undefined,
  fullImagePreviewSuppressNextClick: false,
  deleteDialogOpen: false,
  deleteDialogItemId: undefined,
  blockedDeleteItemId: undefined,
  blockedDeleteFolderId: undefined,
  deletingItemIds: [],
  projectResolution: DEFAULT_PROJECT_RESOLUTION,
  editScale: 1,
});

export {
  setBaseItems as setItems,
  addPendingUploads,
  removePendingUploads,
  updatePendingUpload,
  setBaseSelectedItemId as setSelectedItemId,
  setSelectedFolderId,
  closeEditDialog,
  openFolderNameDialog,
  closeFolderNameDialog,
  setEditUpload,
  setUiConfig,
  setAppWindowMetrics,
  openMobileFileExplorer,
  closeMobileFileExplorer,
  selectSelectedItem,
  selectFolderById,
  selectSelectedFolderId,
  selectFolderNameDialogItemId,
  selectEditItemId,
  selectEditUploadResult,
  selectIsTouchMode,
  selectIsTabletLandscape,
  selectIsMobileFileExplorerOpen,
  setTagsData,
  setActiveTagIds,
  setDetailTagIds,
  commitDetailTagIds,
  setDetailTagPopoverOpen,
  openCreateTagDialog,
  closeCreateTagDialog,
  setCreateTagSubmitting,
  selectTagsData,
  selectActiveTagIds,
  selectDetailTagIds,
  selectCreateTagContext,
  selectIsCreateTagSubmitting,
  selectSelectedItemId,
  setSearchQuery,
};

export const selectImageItemById = selectItemById;

export const selectAdjacentImageItemId = (
  context,
  { itemId, direction, distance = 1, clamp = false } = {},
) => {
  const viewData = selectMediaViewData(context);
  return resolveAdjacentImageItemId({
    visibleImageIds: selectVisibleImageIds({
      mediaGroups: viewData.mediaGroups,
      items: context.state.data?.items,
    }),
    itemId,
    direction,
    distance,
    clamp,
  });
};

export const showFullImagePreview = ({ state }, { itemId } = {}) => {
  const item = state.data?.items?.[itemId];
  if (!(item?.type === "image") || !item.fileId) {
    return;
  }

  if (!state.fullImagePreviewVisible) {
    state.fullImagePreviewDisplayMode = IMAGE_PREVIEW_DISPLAY_MODE_CANVAS;
  }
  state.fullImagePreviewVisible = true;
  state.fullImagePreviewItemId = itemId;
  state.fullImagePreviewFileId = item.fileId;
  state.fullImagePreviewTouchStartPoint = undefined;
  state.fullImagePreviewSuppressNextClick = false;
};

export const hideFullImagePreview = ({ state }, _payload = {}) => {
  state.fullImagePreviewVisible = false;
  state.fullImagePreviewItemId = undefined;
  state.fullImagePreviewFileId = undefined;
  state.fullImagePreviewTouchStartPoint = undefined;
  state.fullImagePreviewSuppressNextClick = false;
};

export const setFullImagePreviewTouchStartPoint = (
  { state },
  { x, y } = {},
) => {
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    state.fullImagePreviewTouchStartPoint = undefined;
    return;
  }

  state.fullImagePreviewTouchStartPoint = { x, y };
};

export const clearFullImagePreviewTouchStartPoint = ({ state }) => {
  state.fullImagePreviewTouchStartPoint = undefined;
};

export const suppressNextFullImagePreviewClick = ({ state }) => {
  state.fullImagePreviewSuppressNextClick = true;
};

export const clearFullImagePreviewSuppressNextClick = ({ state }) => {
  state.fullImagePreviewSuppressNextClick = false;
};

export const setFullImagePreviewDisplayMode = (
  { state },
  { displayMode } = {},
) => {
  if (!isImagePreviewDisplayMode(displayMode)) {
    return;
  }

  state.fullImagePreviewDisplayMode = displayMode;
};

export const openDeleteDialog = ({ state }, { itemId } = {}) => {
  if (!itemId) {
    return;
  }

  state.deleteDialogOpen = true;
  state.deleteDialogItemId = itemId;
};

export const closeDeleteDialog = ({ state }) => {
  state.deleteDialogOpen = false;
  state.deleteDialogItemId = undefined;
};

export const selectDeleteDialogItemId = ({ state }) => state.deleteDialogItemId;

// An image that is used cannot be deleted. Asking to delete it shows where it
// is used instead of the confirm dialog.
export const openBlockedDeleteDialog = ({ state }, { itemId } = {}) => {
  state.deleteDialogOpen = false;
  state.deleteDialogItemId = undefined;
  state.blockedDeleteItemId = itemId;
};

// A folder that holds a used image cannot be deleted. Asking to delete it
// shows those images and where each is used.
export const openBlockedFolderDeleteDialog = ({ state }, { folderId } = {}) => {
  state.blockedDeleteFolderId = folderId;
};

export const closeBlockedDeleteDialog = ({ state }) => {
  state.blockedDeleteItemId = undefined;
  state.blockedDeleteFolderId = undefined;
};

// An image stays on the page until its delete has finished and the page
// refreshed, so it can be sent to delete again while the first delete runs.
export const startDeletingItem = ({ state }, { itemId } = {}) => {
  if (!state.deletingItemIds.includes(itemId)) {
    state.deletingItemIds.push(itemId);
  }
};

export const finishDeletingItem = ({ state }, { itemId } = {}) => {
  const index = state.deletingItemIds.indexOf(itemId);
  if (index >= 0) {
    state.deletingItemIds.splice(index, 1);
  }
};

export const selectIsDeletingItem = ({ state }, { itemId } = {}) =>
  state.deletingItemIds.includes(itemId);

export const setProjectResolution = ({ state }, { projectResolution } = {}) => {
  state.projectResolution = requireProjectResolution(
    projectResolution ?? DEFAULT_PROJECT_RESOLUTION,
    "Project resolution",
  );
};

// The edit dialog's Scale starts at the image's, and its field changes it
// outside the form.
export const openEditDialog = (context, payload = {}) => {
  openMediaEditDialog(context, payload);
  context.state.editScale = getResourceScale(
    context.state.data?.items?.[payload.itemId],
  );
};

export const setEditScale = ({ state }, { scale } = {}) => {
  state.editScale = scale;
};

export const selectEditScale = ({ state }) => state.editScale;

export const selectFullImagePreviewVisible = ({ state }) =>
  state.fullImagePreviewVisible;

export const selectFullImagePreviewTouchStartPoint = ({ state }) =>
  state.fullImagePreviewTouchStartPoint;

export const selectFullImagePreviewSuppressNextClick = ({ state }) =>
  state.fullImagePreviewSuppressNextClick;

export const selectViewData = (context) => {
  const viewData = selectMediaViewData(context);
  const flatItems = applyFolderRequiredRootDragOptions(viewData.flatItems);

  return {
    ...viewData,
    flatItems,
    startCollapsedFileExplorer: shouldStartCollapsedFileExplorer({
      flatItems,
      threshold: AUTO_COLLAPSE_FILE_EXPLORER_ITEM_THRESHOLD,
    }),
  };
};
