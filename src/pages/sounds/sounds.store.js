import { formatFileSize } from "../../internal/files.js";
import { applyFolderRequiredRootDragOptions } from "../../internal/fileExplorerDragOptions.js";
import { formatI18nCopy } from "../../internal/ui/i18nCopy.js";
import { createMediaPageStore } from "../../internal/ui/resourcePages/media/createMediaPageStore.js";
import {
  RESOURCE_USAGE_DETAIL_FIELD,
  closeBlockedDeleteDialog,
  createBlockedDeleteState,
  openBlockedDeleteDialog,
  openBlockedFolderDeleteDialog,
  selectBlockedDeleteViewData,
} from "../../internal/ui/resourcePages/resourceDeleteUsage.js";
import { createTagField } from "../../internal/ui/resourcePages/tags.js";
import { matchesTagAwareSearch } from "../../internal/resourceTags.js";
import { selectSoundsPageCopy } from "./support/soundsPageCopy.js";

const SOUND_TAG_SCOPE_KEY = "sounds";

const formatDuration = (duration, copy) => {
  if (duration === undefined || duration === null) {
    return copy.unknownValue;
  }

  return `${Math.floor(duration / 60).toString()}:${Math.floor(duration % 60)
    .toString()
    .padStart(2, "0")}`;
};

const buildDetailFields = (item, { copy, dateTime } = {}) => {
  if (!item) {
    return [];
  }

  return [
    {
      type: "slot",
      slot: "sound-waveform",
      label: "",
    },
    {
      type: "description",
      value: item.description ?? "",
    },
    {
      type: "slot",
      slot: "sound-tags",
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
      label: copy.durationLabel,
      value: formatDuration(item.duration, copy),
    },
    RESOURCE_USAGE_DETAIL_FIELD,
  ];
};

const buildMediaItem = (item) => ({
  id: item.id,
  name: item.name,
  cardKind: "sound",
  waveformDataFileId: item.waveformDataFileId,
  canPreview: false,
});

const buildPendingMediaItem = (item) => ({
  id: item.id,
  name: item.name,
  cardKind: "sound",
  isProcessing: true,
  isInteractive: false,
  canPreview: false,
});

const createEditForm = ({ copy } = {}) => ({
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
    }),
    {
      type: "slot",
      slot: "sound-slot",
      label: copy.soundLabel,
    },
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
  openEditDialog,
  closeEditDialog,
  openFolderNameDialog,
  closeFolderNameDialog,
  setEditUpload,
  setUiConfig,
  setAppWindowMetrics,
  selectIsTabletLandscape,
  openMobileFileExplorer,
  closeMobileFileExplorer,
  selectItemById,
  selectSelectedItemId,
  selectEditItemId,
  selectEditUploadResult,
  selectFolderById,
  selectSelectedFolderId,
  selectFolderNameDialogItemId,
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
  itemType: "sound",
  resourceType: "sounds",
  title: "",
  selectedResourceId: "sounds",
  uploadText: "",
  acceptedFileTypes: [".mp3", ".wav", ".ogg"],
  previewMenuLabel: "",
  matchesSearch: matchesTagAwareSearch,
  buildDetailFields,
  buildMediaItem,
  buildPendingMediaItem,
  createEditForm,
  copy: selectSoundsPageCopy,
  getSelectedPreviewFileId: (item) => item?.waveformDataFileId,
  tagging: {
    tagFilterPlaceholder: "",
  },
  hiddenMobileDetailSlots: ["sound-waveform"],
  extendViewData: ({ state, baseViewData, copy }) => {
    const deleteDialogItem = state.mobileDeleteDialogItemId
      ? state.data?.items?.[state.mobileDeleteDialogItemId]
      : undefined;
    const deleteDialogItemName = deleteDialogItem?.name
      ? formatI18nCopy(copy.deleteTargetName, { name: deleteDialogItem.name })
      : copy.deleteTargetFallback;

    // Touch players span the window, except beside the tablet explorer pane.
    let touchAudioPlayerLeft = 0;
    if (baseViewData.showTabletLandscapeExplorer) {
      touchAudioPlayerLeft = baseViewData.tabletLandscapeExplorerWidth;
    }

    return {
      ...baseViewData,
      ...selectBlockedDeleteViewData({ state, items: state.data?.items }),
      playingSound: state.playingSound,
      showAudioPlayer: state.showAudioPlayer,
      audioPlayerLeft: state.isTouchMode
        ? touchAudioPlayerLeft
        : state.audioPlayerLeft,
      audioPlayerRight: state.isTouchMode ? 0 : state.audioPlayerRight,
      audioPlayerBottom: state.isTouchMode
        ? "calc(64px + env(safe-area-inset-bottom))"
        : "0px",
      mobileDeleteDialogOpen: state.mobileDeleteDialogOpen,
      mobileDeleteDialogTitle: copy.deleteTitle,
      mobileDeleteDialogMessage: formatI18nCopy(copy.deleteMessage, {
        itemName: deleteDialogItemName,
      }),
      mobileDeleteDialogConfirmLabel: copy.deleteButton,
    };
  },
});

export const createInitialState = () => ({
  ...createMediaInitialState(),
  ...createBlockedDeleteState(),
  playingSound: {
    title: "",
    fileId: undefined,
  },
  showAudioPlayer: false,
  audioPlayerLeft: 0,
  audioPlayerRight: 0,
  mobileDeleteDialogOpen: false,
  mobileDeleteDialogItemId: undefined,
});

export {
  setBaseItems as setItems,
  addPendingUploads,
  removePendingUploads,
  updatePendingUpload,
  setBaseSelectedItemId as setSelectedItemId,
  setSelectedFolderId,
  openEditDialog,
  closeEditDialog,
  openFolderNameDialog,
  closeFolderNameDialog,
  setEditUpload,
  setUiConfig,
  setAppWindowMetrics,
  selectIsTabletLandscape,
  openMobileFileExplorer,
  closeMobileFileExplorer,
  selectFolderById,
  selectSelectedFolderId,
  selectFolderNameDialogItemId,
  selectEditItemId,
  selectEditUploadResult,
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
  openBlockedDeleteDialog,
  openBlockedFolderDeleteDialog,
  closeBlockedDeleteDialog,
};

export const selectSoundItemById = selectItemById;

export const selectPlayingSoundFileId = ({ state }) =>
  state.playingSound.fileId;

export const openAudioPlayer = ({ state }, { fileId, fileName } = {}) => {
  state.playingSound.fileId = fileId;
  state.playingSound.title = fileName;
  state.showAudioPlayer = true;
};

export const closeAudioPlayer = ({ state }, _payload = {}) => {
  state.showAudioPlayer = false;
  state.playingSound = {
    title: "",
    fileId: undefined,
  };
};

const resolveAudioPlayerWidth = (input = {}) => {
  const widthValue = input?.payload?.width ?? input?.width;
  const parsedWidth =
    typeof widthValue === "number" ? widthValue : Number(widthValue);
  return Number.isFinite(parsedWidth) ? parsedWidth : 0;
};

export const updateAudioPlayerLeft = ({ state }, payload = {}) => {
  state.audioPlayerLeft = resolveAudioPlayerWidth(payload) + 64;
};

export const updateAudioPlayerRight = ({ state }, payload = {}) => {
  state.audioPlayerRight = resolveAudioPlayerWidth(payload);
};

export const openMobileDeleteDialog = ({ state }, { itemId } = {}) => {
  if (!itemId) {
    return;
  }

  state.mobileDeleteDialogOpen = true;
  state.mobileDeleteDialogItemId = itemId;
};

export const closeMobileDeleteDialog = ({ state }) => {
  state.mobileDeleteDialogOpen = false;
  state.mobileDeleteDialogItemId = undefined;
};

export const selectMobileDeleteDialogItemId = ({ state }) =>
  state.mobileDeleteDialogItemId;

export const selectViewData = (context) => {
  const viewData = selectMediaViewData(context);

  return {
    ...viewData,
    flatItems: applyFolderRequiredRootDragOptions(viewData.flatItems),
  };
};

export { SOUND_TAG_SCOPE_KEY };
