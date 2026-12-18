import { selectResourceSelectorEmptyMessage } from "../../internal/ui/resourcePages/selectorEmptyState.js";
import { toFlatGroups, toFlatItems } from "../../internal/project/tree.js";
import {
  toFolderedItems,
  toFolderSectionOptions,
} from "../../internal/folderSectionOptions.js";
import {
  DEFAULT_ANIMATION_PLAYBACK_SPEED,
  canLoopAnimationById,
  getAnimationModeById,
  getAnimationType,
  normalizeAnimationPlaybackSpeed,
} from "../../internal/animationPlayback.js";
import {
  getSpritesheetAnimationPreview,
  toSpritesheetAnimationSelectionValue,
} from "../../internal/spritesheets.js";
import {
  formatBackgroundTransformEditorPair,
  formatBackgroundTransformEditorRotation,
  normalizeBackgroundTransformEditorTransform,
} from "../../internal/ui/sceneEditor/backgroundTransformEditor.js";
import {
  localizeCommandLineBreadcrumb,
  localizeCommandLineForm,
  localizeCommandLineOptions,
  localizeCommandLineText,
  selectCommandLineCopy,
} from "../../internal/ui/sceneEditor/commandLineCopy.js";
import { createCommandLineResourceSelectorLayout } from "../../internal/ui/sceneEditor/commandLineResourceSelectorLayout.js";
import { isTouchUiConfig } from "../../internal/ui/resourcePages/mobileResourcePage.js";
import {
  COMMAND_LINE_SHADER_ADJUSTMENTS,
  createCommandLineShaderAdjustmentFilter,
  createInitialCommandLineShaderAdjustments,
  getCommandLineShaderAdjustment,
  getCommandLineShaderAdjustmentValue,
  normalizeCommandLineShaderAdjustmentValue,
  orderCommandLineShaderAdjustmentFilters,
} from "../../internal/commandLineShaderAdjustments.js";

const tabs = [
  {
    id: "image",
    label: "Images",
  },
  {
    id: "spritesheet",
    label: "Spritesheets",
  },
  {
    id: "layout",
    label: "Layouts",
  },
  {
    id: "video",
    label: "Videos",
  },
];

const ANIMATION_PLAYBACK_CONTINUITY_OPTIONS = [
  {
    label: "Single Line",
    value: "render",
  },
  {
    label: "Persistent",
    value: "persistent",
  },
];

const DEFAULT_BACKGROUND_OPACITY = 1;
const BACKGROUND_RESOURCE_CARD_ASPECT_RATIO = "16 / 9";
const DEFAULT_BACKGROUND_BLUR = {
  x: 6,
  y: 9,
  quality: 3,
  kernelSize: 9,
  repeatEdgePixels: true,
};
const BACKGROUND_BLUR_KERNEL_SIZE_OPTIONS = [5, 7, 9, 11, 13, 15];

// Form structure will be created dynamically in selectViewData
const createEmptyCollection = () => ({
  items: {},
  tree: [],
});

const normalizeResourceCollection = (collection) => {
  const sourceItems =
    collection && typeof collection.items === "object" && collection.items
      ? collection.items
      : {};
  const items = { ...sourceItems };
  const tree = Array.isArray(collection?.tree) ? collection.tree : [];

  return { items, tree };
};

const normalizeBackgroundOpacity = (opacity) => {
  if (opacity === undefined || opacity === null || opacity === "") {
    return undefined;
  }

  const parsedOpacity = Number(opacity);
  if (!Number.isFinite(parsedOpacity)) {
    return undefined;
  }

  return Math.max(0, Math.min(1, parsedOpacity));
};

const normalizeBackgroundBlurNumber = (value, fallback) => {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }

  const parsedValue = Number(value);
  return Number.isFinite(parsedValue) ? parsedValue : fallback;
};

const normalizeBackgroundBlurBoolean = (value, fallback) => {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }

  return value === true || value === "true";
};

const normalizeBackgroundBlurKernelSize = (value) => {
  const parsedValue = normalizeBackgroundBlurNumber(
    value,
    DEFAULT_BACKGROUND_BLUR.kernelSize,
  );

  if (BACKGROUND_BLUR_KERNEL_SIZE_OPTIONS.includes(parsedValue)) {
    return parsedValue;
  }

  return BACKGROUND_BLUR_KERNEL_SIZE_OPTIONS.reduce((closest, option) => {
    const currentDistance = Math.abs(option - parsedValue);
    const closestDistance = Math.abs(closest - parsedValue);
    return currentDistance < closestDistance ? option : closest;
  }, DEFAULT_BACKGROUND_BLUR.kernelSize);
};

const normalizeBackgroundBlur = (blur = {}) => {
  const source =
    blur && typeof blur === "object" && !Array.isArray(blur) ? blur : {};

  return {
    x: normalizeBackgroundBlurNumber(source.x, DEFAULT_BACKGROUND_BLUR.x),
    y: normalizeBackgroundBlurNumber(source.y, DEFAULT_BACKGROUND_BLUR.y),
    quality: normalizeBackgroundBlurNumber(
      source.quality,
      DEFAULT_BACKGROUND_BLUR.quality,
    ),
    kernelSize: normalizeBackgroundBlurKernelSize(source.kernelSize),
    repeatEdgePixels: normalizeBackgroundBlurBoolean(
      source.repeatEdgePixels,
      DEFAULT_BACKGROUND_BLUR.repeatEdgePixels,
    ),
  };
};

export const createInitialState = () => ({
  mode: "current",
  tab: "image",
  imageItems: createEmptyCollection(),
  spritesheetItems: createEmptyCollection(),
  layoutItems: createEmptyCollection(),
  videoItems: createEmptyCollection(),
  animationItems: createEmptyCollection(),
  transformItems: createEmptyCollection(),
  colorItems: createEmptyCollection(),
  customTransformEnabled: false,
  selectedCustomTransform: undefined,
  selectedResourceId: undefined,
  selectedResourceType: undefined,
  selectedSpritesheetAnimationName: undefined,
  tempSelectedResourceId: undefined,
  tempSelectedResourceType: undefined,
  tempSelectedSpritesheetAnimationName: undefined,
  selectedTransformId: undefined,
  selectedColorId: undefined,
  backgroundColorOptionEnabled: false,
  selectedOpacity: undefined,
  opacityOptionEnabled: false,
  selectedFlipX: undefined,
  flipXOptionEnabled: false,
  selectedFlipY: undefined,
  flipYOptionEnabled: false,
  backgroundFilters: undefined,
  backgroundShaderAdjustments: createInitialCommandLineShaderAdjustments(),
  selectedBlurEnabled: false,
  selectedBlurExplicit: false,
  selectedBlur: { ...DEFAULT_BACKGROUND_BLUR },
  animationOptionEnabled: false,
  selectedAnimationMode: "none",
  selectedAnimationId: undefined,
  selectedAnimationPlaybackContinuity: "render",
  selectedAnimationPlaybackSpeed: DEFAULT_ANIMATION_PLAYBACK_SPEED,
  selectedAnimationLoop: false,
  backgroundLoop: false,
  pendingResourceId: undefined,
  pendingSpritesheetAnimationName: undefined,
  fullImagePreviewVisible: false,
  fullImagePreviewFileId: undefined,
  fullSpritesheetPreviewVisible: false,
  fullSpritesheetPreviewFileId: undefined,
  fullSpritesheetPreviewAtlas: undefined,
  fullSpritesheetPreviewAnimation: undefined,
  fullSpritesheetPreviewKey: undefined,
  searchQuery: "",
  searchPopover: {
    isOpen: false,
    position: {
      x: 0,
      y: 0,
    },
  },
  isTouchMode: false,
});

export const setUiConfig = ({ state }, { uiConfig } = {}) => {
  state.isTouchMode = isTouchUiConfig(uiConfig);
  if (!state.isTouchMode) {
    state.searchPopover.isOpen = false;
  }
};

export const selectTempSelectedResourceId = ({ state }) => {
  return state.tempSelectedResourceId;
};

export const selectTempSelectedResource = ({ state }) => {
  const resourceId = state.tempSelectedResourceId;
  const resourceType = state.tempSelectedResourceType ?? state.tab;

  if (!resourceId || !resourceType) {
    return null;
  }

  return selectResourceById(
    { state },
    {
      resourceId,
      resourceType,
      animationName: state.tempSelectedSpritesheetAnimationName,
    },
  );
};

export const setMode = ({ state }, { mode } = {}) => {
  state.mode = mode;
  if (mode !== "gallery") {
    state.searchPopover.isOpen = false;
  }
};

export const selectMode = ({ state }) => {
  return state.mode;
};

export const setRepositoryState = (
  { state },
  {
    images,
    spritesheets,
    layouts,
    videos,
    animations,
    transforms,
    colors,
  } = {},
) => {
  state.imageItems = normalizeResourceCollection(images);
  state.spritesheetItems = normalizeResourceCollection(spritesheets);
  state.layoutItems = normalizeResourceCollection(layouts);
  state.videoItems = normalizeResourceCollection(videos);
  state.animationItems = normalizeResourceCollection(animations);
  state.transformItems = normalizeResourceCollection(transforms);
  state.colorItems = normalizeResourceCollection(colors);

  const selectedAnimationMode = getAnimationModeById(
    state.animationItems,
    state.selectedAnimationId,
  );
  if (selectedAnimationMode) {
    state.selectedAnimationMode = selectedAnimationMode;
    if (
      selectedAnimationMode !== "update" ||
      !canLoopAnimationById(state.animationItems, state.selectedAnimationId)
    ) {
      state.selectedAnimationLoop = false;
    }
  }
};

export const setTab = ({ state }, { tab } = {}) => {
  state.tab = tab;
};

export const setSelectedResource = (
  { state },
  { resourceId, resourceType, animationName } = {},
) => {
  state.selectedResourceId = resourceId;
  state.selectedResourceType = resourceType;
  state.selectedSpritesheetAnimationName =
    resourceId && resourceType === "spritesheet" ? animationName : undefined;

  // Automatically set the tab based on resource type
  if (resourceType) {
    state.tab = resourceType;
  }
};

export const setTempSelectedResource = (
  { state },
  { resourceId, resourceType, animationName } = {},
) => {
  state.tempSelectedResourceId = resourceId;
  state.tempSelectedResourceType = resourceId
    ? (resourceType ?? state.tab)
    : undefined;
  state.tempSelectedSpritesheetAnimationName =
    resourceId && (resourceType ?? state.tab) === "spritesheet"
      ? animationName
      : undefined;
};

export const setPendingResourceId = (
  { state },
  { resourceId, animationName } = {},
) => {
  state.pendingResourceId = resourceId;
  state.pendingSpritesheetAnimationName = animationName;
};

export const selectPendingResourceId = ({ state }) => {
  return state.pendingResourceId;
};

export const selectPendingSpritesheetAnimationName = ({ state }) => {
  return state.pendingSpritesheetAnimationName;
};

export const clearPendingResourceId = ({ state }, _payload = {}) => {
  state.pendingResourceId = undefined;
  state.pendingSpritesheetAnimationName = undefined;
};

export const showFullImagePreview = ({ state }, { imageId } = {}) => {
  const item = state.imageItems.items[imageId];
  if (!(item?.type === "image") || !item.fileId) {
    return;
  }

  state.fullImagePreviewVisible = true;
  state.fullImagePreviewFileId = item.fileId;
  state.fullSpritesheetPreviewVisible = false;
};

export const showFullSpritesheetPreview = (
  { state },
  { resourceId, animationName } = {},
) => {
  const preview = getSpritesheetAnimationPreview(
    state.spritesheetItems,
    resourceId,
    animationName,
  );
  if (!preview.fileId || !preview.atlas || !preview.animation) {
    return;
  }

  const selectionValue = toSpritesheetAnimationSelectionValue(
    resourceId,
    animationName,
  );
  state.fullImagePreviewVisible = false;
  state.fullSpritesheetPreviewVisible = true;
  state.fullSpritesheetPreviewFileId = preview.fileId;
  state.fullSpritesheetPreviewAtlas = preview.atlas;
  state.fullSpritesheetPreviewAnimation = preview.animation;
  state.fullSpritesheetPreviewKey = `${selectionValue}:${preview.fileId}`;
};

export const hideFullImagePreview = ({ state }, _payload = {}) => {
  state.fullImagePreviewVisible = false;
  state.fullImagePreviewFileId = undefined;
  state.fullSpritesheetPreviewVisible = false;
  state.fullSpritesheetPreviewFileId = undefined;
  state.fullSpritesheetPreviewAtlas = undefined;
  state.fullSpritesheetPreviewAnimation = undefined;
  state.fullSpritesheetPreviewKey = undefined;
};

export const setSearchQuery = ({ state }, { value } = {}) => {
  state.searchQuery = value ?? "";
};

export const openSearchPopover = ({ state }, { position } = {}) => {
  state.searchPopover.isOpen = true;
  state.searchPopover.position.x = position?.x ?? 0;
  state.searchPopover.position.y = position?.y ?? 0;
};

export const closeSearchPopover = ({ state }, _payload = {}) => {
  state.searchPopover.isOpen = false;
};

export const setSelectedAnimationMode = ({ state }, { mode } = {}) => {
  if (mode !== "update" && mode !== "transition") {
    state.selectedAnimationMode = "none";
    state.selectedAnimationId = undefined;
    state.selectedAnimationLoop = false;
    return;
  }

  state.selectedAnimationMode = mode;
  if (
    mode !== "update" ||
    !canLoopAnimationById(state.animationItems, state.selectedAnimationId)
  ) {
    state.selectedAnimationLoop = false;
  }

  const selectedAnimationMode = getAnimationModeById(
    state.animationItems,
    state.selectedAnimationId,
  );
  if (selectedAnimationMode && selectedAnimationMode !== mode) {
    state.selectedAnimationId = undefined;
  }
};

export const selectSelectedAnimationMode = ({ state }) => {
  return state.selectedAnimationMode;
};

export const setSelectedAnimation = ({ state }, { animationId } = {}) => {
  state.selectedAnimationId = animationId === "none" ? undefined : animationId;
  state.animationOptionEnabled = !!state.selectedAnimationId;

  const selectedAnimationMode = getAnimationModeById(
    state.animationItems,
    state.selectedAnimationId,
  );
  if (selectedAnimationMode) {
    state.selectedAnimationMode = selectedAnimationMode;
    if (
      selectedAnimationMode !== "update" ||
      !canLoopAnimationById(state.animationItems, state.selectedAnimationId)
    ) {
      state.selectedAnimationLoop = false;
    }
  } else if (!state.selectedAnimationId) {
    state.selectedAnimationMode = "none";
    state.selectedAnimationLoop = false;
  }
};

export const selectSelectedAnimation = ({ state }) => {
  return state.selectedAnimationId;
};

export const showAnimationOption = ({ state }) => {
  state.animationOptionEnabled = true;
};

export const removeAnimationOption = ({ state }) => {
  state.animationOptionEnabled = false;
  state.selectedAnimationId = undefined;
  state.selectedAnimationMode = "none";
  state.selectedAnimationLoop = false;
};

export const selectAnimationOptionEnabled = ({ state }) => {
  return state.animationOptionEnabled;
};

export const setSelectedTransform = ({ state }, { transformId } = {}) => {
  state.selectedTransformId =
    typeof transformId === "string" && transformId.length > 0
      ? transformId
      : undefined;
};

export const selectSelectedTransform = ({ state }) => {
  return state.selectedTransformId;
};

export const selectSelectedTransformResource = ({ state }) => {
  if (!state.selectedTransformId) {
    return undefined;
  }

  return toFlatItems(state.transformItems).find(
    (item) => item.id === state.selectedTransformId,
  );
};

export const setCustomTransformEnabled = ({ state }, { enabled } = {}) => {
  state.customTransformEnabled = enabled === true || enabled === "true";
};

export const selectCustomTransformEnabled = ({ state }) => {
  return state.customTransformEnabled;
};

export const setCustomTransform = ({ state }, { transform } = {}) => {
  state.selectedCustomTransform = transform
    ? normalizeBackgroundTransformEditorTransform(transform)
    : undefined;
};

export const selectCustomTransform = ({ state }) => {
  return state.selectedCustomTransform;
};

export const setSelectedColor = ({ state }, { colorId } = {}) => {
  state.selectedColorId =
    typeof colorId === "string" && colorId.length > 0 ? colorId : undefined;
  state.backgroundColorOptionEnabled = !!state.selectedColorId;
};

export const selectSelectedColor = ({ state }) => {
  return state.selectedColorId;
};

export const showBackgroundColorOption = ({ state }) => {
  state.backgroundColorOptionEnabled = true;
};

export const selectBackgroundColorOptionEnabled = ({ state }) => {
  return state.backgroundColorOptionEnabled;
};

export const setSelectedOpacity = ({ state }, { opacity } = {}) => {
  state.selectedOpacity = normalizeBackgroundOpacity(opacity);
  state.opacityOptionEnabled = true;
};

export const selectSelectedOpacity = ({ state }) => {
  return state.selectedOpacity;
};

export const showOpacityOption = ({ state }) => {
  state.opacityOptionEnabled = true;
};

export const removeOpacityOption = ({ state }) => {
  state.opacityOptionEnabled = false;
  state.selectedOpacity = undefined;
};

export const selectOpacityOptionEnabled = ({ state }) => {
  return state.opacityOptionEnabled;
};

export const setSelectedFlipX = ({ state }, { flipX } = {}) => {
  state.selectedFlipX = flipX === true || flipX === "true";
  state.flipXOptionEnabled = state.selectedFlipX;
};

export const selectSelectedFlipX = ({ state }) => {
  return state.selectedFlipX;
};

export const showFlipXOption = ({ state }) => {
  state.flipXOptionEnabled = true;
  state.selectedFlipX = true;
};

export const removeFlipXOption = ({ state }) => {
  state.flipXOptionEnabled = false;
  state.selectedFlipX = false;
};

export const selectFlipXOptionEnabled = ({ state }) => {
  return state.flipXOptionEnabled;
};

export const setSelectedFlipY = ({ state }, { flipY } = {}) => {
  state.selectedFlipY = flipY === true || flipY === "true";
  state.flipYOptionEnabled = state.selectedFlipY;
};

export const selectSelectedFlipY = ({ state }) => {
  return state.selectedFlipY;
};

export const showFlipYOption = ({ state }) => {
  state.flipYOptionEnabled = true;
  state.selectedFlipY = true;
};

export const removeFlipYOption = ({ state }) => {
  state.flipYOptionEnabled = false;
  state.selectedFlipY = false;
};

export const selectFlipYOptionEnabled = ({ state }) => {
  return state.flipYOptionEnabled;
};

export const setBackgroundFilters = ({ state }, { filters } = {}) => {
  state.backgroundFilters = Array.isArray(filters)
    ? orderCommandLineShaderAdjustmentFilters(structuredClone(filters))
    : undefined;

  for (const adjustment of COMMAND_LINE_SHADER_ADJUSTMENTS) {
    const value = getCommandLineShaderAdjustmentValue(
      state.backgroundFilters,
      adjustment.id,
    );
    state.backgroundShaderAdjustments[adjustment.id].enabled =
      value !== undefined;
    state.backgroundShaderAdjustments[adjustment.id].value =
      value ?? adjustment.defaultValue;
  }
};

export const selectBackgroundFilters = ({ state }) => {
  return state.backgroundFilters;
};

export const setSelectedBackgroundShaderAdjustment = (
  { state },
  { adjustmentId, value } = {},
) => {
  const adjustment = getCommandLineShaderAdjustment(adjustmentId);
  const normalizedValue = normalizeCommandLineShaderAdjustmentValue(
    adjustmentId,
    value,
  );
  state.backgroundShaderAdjustments[adjustmentId].value = normalizedValue;
  state.backgroundShaderAdjustments[adjustmentId].enabled = true;

  if (!Array.isArray(state.backgroundFilters)) {
    state.backgroundFilters = [];
  }

  const filterIndex = state.backgroundFilters.findIndex(
    (filter) => filter?.id === adjustment.filterId,
  );
  const filter = createCommandLineShaderAdjustmentFilter(
    adjustmentId,
    normalizedValue,
  );
  if (filterIndex >= 0) {
    state.backgroundFilters[filterIndex] = filter;
  } else {
    state.backgroundFilters.push(filter);
  }

  state.backgroundFilters = orderCommandLineShaderAdjustmentFilters(
    state.backgroundFilters,
  );
};

export const selectBackgroundShaderAdjustmentValue = (
  { state },
  { adjustmentId } = {},
) => {
  return state.backgroundShaderAdjustments[adjustmentId].value;
};

export const showBackgroundShaderAdjustmentOption = (
  { state },
  { adjustmentId } = {},
) => {
  setSelectedBackgroundShaderAdjustment(
    { state },
    {
      adjustmentId,
      value: state.backgroundShaderAdjustments[adjustmentId].value,
    },
  );
};

export const removeBackgroundShaderAdjustmentOption = (
  { state },
  { adjustmentId } = {},
) => {
  const adjustment = getCommandLineShaderAdjustment(adjustmentId);
  state.backgroundShaderAdjustments[adjustmentId].enabled = false;
  state.backgroundShaderAdjustments[adjustmentId].value =
    adjustment.defaultValue;

  if (!Array.isArray(state.backgroundFilters)) {
    state.backgroundFilters = [];
    return;
  }

  for (let index = state.backgroundFilters.length - 1; index >= 0; index -= 1) {
    if (state.backgroundFilters[index]?.id === adjustment.filterId) {
      state.backgroundFilters.splice(index, 1);
    }
  }
};

export const selectBackgroundShaderAdjustmentOptionEnabled = (
  { state },
  { adjustmentId } = {},
) => {
  return state.backgroundShaderAdjustments[adjustmentId].enabled;
};

export const setSelectedBlur = ({ state }, { blur } = {}) => {
  state.selectedBlurExplicit = true;
  if (blur === null) {
    state.selectedBlurEnabled = false;
    return;
  }

  state.selectedBlurEnabled = true;
  state.selectedBlur = normalizeBackgroundBlur(blur);
};

export const showBlurOption = ({ state }) => {
  state.selectedBlurEnabled = true;
  state.selectedBlurExplicit = true;
  state.selectedBlur = normalizeBackgroundBlur(state.selectedBlur);
};

export const setSelectedBlurField = ({ state }, { fieldName, value } = {}) => {
  state.selectedBlurEnabled = true;
  state.selectedBlurExplicit = true;
  state.selectedBlur[fieldName] = value;
  state.selectedBlur = normalizeBackgroundBlur(state.selectedBlur);
};

export const selectSelectedBlur = ({ state }) => {
  return state.selectedBlurEnabled
    ? normalizeBackgroundBlur(state.selectedBlur)
    : undefined;
};

export const selectSelectedBlurActionValue = ({ state }) => {
  if (state.selectedBlurEnabled) {
    return normalizeBackgroundBlur(state.selectedBlur);
  }

  if (state.selectedBlurExplicit) {
    return null;
  }

  return undefined;
};

export const setSelectedAnimationPlaybackContinuity = (
  { state },
  { continuity } = {},
) => {
  state.selectedAnimationPlaybackContinuity =
    continuity === "persistent" ? "persistent" : "render";
};

export const selectSelectedAnimationPlaybackContinuity = ({ state }) => {
  return state.selectedAnimationPlaybackContinuity;
};

export const setSelectedAnimationPlaybackSpeed = (
  { state },
  { speed } = {},
) => {
  state.selectedAnimationPlaybackSpeed = normalizeAnimationPlaybackSpeed(speed);
};

export const selectSelectedAnimationPlaybackSpeed = ({ state }) => {
  return state.selectedAnimationPlaybackSpeed;
};

export const setSelectedAnimationLoop = ({ state }, { loop } = {}) => {
  state.selectedAnimationLoop = loop === true || loop === "true";
};

export const selectSelectedAnimationLoop = ({ state }) => {
  return state.selectedAnimationLoop;
};

export const selectSelectedAnimationCanLoop = ({ state }) => {
  return canLoopAnimationById(state.animationItems, state.selectedAnimationId);
};

export const setBackgroundLoop = ({ state }, { loop } = {}) => {
  state.backgroundLoop = loop;
};

export const selectBackgroundLoop = ({ state }) => {
  return state.backgroundLoop;
};

export const selectTab = ({ state }) => {
  return state.tab;
};

export const selectBreadcrumb = ({ state }) => {
  const breadcrumb = [
    {
      id: "actions",
      label: "Actions",
      click: true,
    },
  ];

  if (state.mode === "gallery") {
    breadcrumb.push({
      id: "current",
      label: "Background",
      click: true,
    });
    breadcrumb.push({
      label: "Select",
    });
  } else {
    breadcrumb.push({
      label: "Background",
    });
  }

  return breadcrumb;
};

export const selectSelectedResource = ({ state }) => {
  if (!state.selectedResourceId || !state.selectedResourceType) {
    return null;
  }

  return selectResourceById(
    { state },
    {
      resourceId: state.selectedResourceId,
      resourceType: state.selectedResourceType,
      animationName: state.selectedSpritesheetAnimationName,
    },
  );
};

const selectResourceById = (
  { state, copy },
  { resourceId, resourceType, animationName } = {},
) => {
  if (!resourceId || !resourceType) {
    return null;
  }

  const itemsMap = {
    image: state.imageItems,
    spritesheet: state.spritesheetItems,
    layout: state.layoutItems,
    video: state.videoItems,
  };

  const itemsList = itemsMap[resourceType] || [];
  const flatItems = toFlatItems(itemsList);
  const item = flatItems.find((item) => item.id === resourceId);

  if (!item) {
    return null;
  }

  const layoutTypeLabels = {
    general: localizeCommandLineText("General", copy),
    "save-load": localizeCommandLineText("Save / Load", copy),
    confirmDialog: localizeCommandLineText("Confirm Dialog", copy),
    history: localizeCommandLineText("History", copy),
    "dialogue-adv": localizeCommandLineText("Dialogue ADV", copy),
    "dialogue-nvl": localizeCommandLineText("Dialogue NVL", copy),
    choice: localizeCommandLineText("Choice", copy),
  };

  const typeInfo = layoutTypeLabels[item.layoutType] ?? item.layoutType;
  const spritesheetPreview =
    resourceType === "spritesheet"
      ? getSpritesheetAnimationPreview(
          state.spritesheetItems,
          resourceId,
          animationName,
        )
      : {};
  const spritesheetSelectionValue = toSpritesheetAnimationSelectionValue(
    resourceId,
    animationName,
  );

  return {
    resourceId,
    resourceType,
    animationName: resourceType === "spritesheet" ? animationName : undefined,
    fileId:
      resourceType === "spritesheet"
        ? spritesheetPreview.fileId
        : (item.thumbnailFileId ?? item.fileId),
    spritesheetAtlas: spritesheetPreview.atlas,
    spritesheetAnimation: spritesheetPreview.animation,
    spritesheetPreviewKey: spritesheetSelectionValue
      ? `${spritesheetSelectionValue}:${spritesheetPreview.fileId ?? ""}`
      : undefined,
    previewAspectRatio: BACKGROUND_RESOURCE_CARD_ASPECT_RATIO,
    resourceCardStyle: "max-width: 100%; box-sizing: border-box;",
    name:
      resourceType === "spritesheet" && animationName
        ? `${item.name} / ${animationName}`
        : item.name,
    itemBorderColor: "bo",
    itemHoverBorderColor: "ac",
    typeInfo,
    layoutType: item.layoutType,
    layoutTypeDisplay: item.layoutType
      ? layoutTypeLabels[item.layoutType] || item.layoutType
      : localizeCommandLineText("Layout", copy),
    item: item,
    tab: resourceType,
  };
};

const createCustomTransformDetails = ({ state, copy, dateTime }) => {
  const transform = normalizeBackgroundTransformEditorTransform(
    state.selectedCustomTransform,
  );
  const formatOptions = { copy, dateTime };

  return [
    {
      label: "Position",
      value: formatBackgroundTransformEditorPair(
        "{x}, {y}",
        [transform.x, transform.y],
        formatOptions,
      ),
    },
    {
      label: "Scale",
      value: formatBackgroundTransformEditorPair(
        "{x} x {y}",
        [transform.scaleX, transform.scaleY],
        formatOptions,
      ),
    },
    {
      label: "Anchor",
      value: formatBackgroundTransformEditorPair(
        "{x}, {y}",
        [transform.anchorX, transform.anchorY],
        formatOptions,
      ),
    },
    {
      label: "Rotation",
      value: formatBackgroundTransformEditorRotation(
        transform.rotation,
        dateTime,
      ),
    },
    {
      label: "Origin",
      value: formatBackgroundTransformEditorPair(
        "{x}, {y}",
        [transform.originX, transform.originY],
        formatOptions,
      ),
    },
  ];
};

export const selectViewData = ({ state, i18n }) => {
  const copy = selectCommandLineCopy(i18n);
  const resourceSelectorLayout = createCommandLineResourceSelectorLayout({
    isTouchMode: state.isTouchMode,
  });
  const itemsMap = {
    image: state.imageItems,
    spritesheet: state.spritesheetItems,
    layout: state.layoutItems,
    video: state.videoItems,
  };
  const items = itemsMap[state.tab] || createEmptyCollection();
  const flatItems = toFlatItems(items).filter((item) => item.type === "folder");
  const searchQuery = (state.searchQuery ?? "").toLowerCase().trim();
  const matchesSearch = (item) => {
    if (!searchQuery) {
      return true;
    }

    const name = (item.name ?? "").toLowerCase();
    const description = (item.description ?? "").toLowerCase();
    return name.includes(searchQuery) || description.includes(searchQuery);
  };
  const flatGroups = toFlatGroups(items)
    .map((group) => {
      const children = group.children
        .filter(
          (layout) => state.tab !== "layout" || layout.layoutType === "general",
        )
        .filter(matchesSearch)
        .map((child) => {
          const isSelected = child.id === state.tempSelectedResourceId;
          const itemBorderColor = isSelected ? "pr" : "bo";
          const itemHoverBorderColor = isSelected ? "pr" : "ac";
          const selectedResourceInsetStyle = isSelected
            ? " box-shadow: inset 0 0 0 1px var(--color-pr);"
            : "";
          const resourceCardStyle =
            resourceSelectorLayout.cardStyle + selectedResourceInsetStyle;
          const layoutTypeLabels = {
            general: localizeCommandLineText("General", copy),
            "save-load": localizeCommandLineText("Save / Load", copy),
            confirmDialog: localizeCommandLineText("Confirm Dialog", copy),
            history: localizeCommandLineText("History", copy),
            "dialogue-adv": localizeCommandLineText("Dialogue ADV", copy),
            "dialogue-nvl": localizeCommandLineText("Dialogue NVL", copy),
            choice: localizeCommandLineText("Choice", copy),
          };

          return {
            ...child,
            itemBorderColor,
            itemHoverBorderColor,
            previewFileId: child.thumbnailFileId ?? child.fileId,
            previewAspectRatio: BACKGROUND_RESOURCE_CARD_ASPECT_RATIO,
            resourceCardStyle,
            typeInfo: layoutTypeLabels[child.layoutType] ?? child.layoutType,
            layoutTypeDisplay: child.layoutType
              ? layoutTypeLabels[child.layoutType] || child.layoutType
              : localizeCommandLineText("Layout", copy),
          };
        });

      return {
        ...group,
        children,
        hasChildren: children.length > 0,
        shouldDisplay: !searchQuery || children.length > 0,
      };
    })
    .filter((group) => group.shouldDisplay);

  const selectedResource = selectResourceById(
    { state, copy },
    {
      resourceId: state.selectedResourceId,
      resourceType: state.selectedResourceType,
      animationName: state.selectedSpritesheetAnimationName,
    },
  );
  const breadcrumb = selectBreadcrumb({ state });
  const selectedAnimationMode = state.selectedAnimationMode ?? "none";
  const selectedAnimationCanLoop = selectSelectedAnimationCanLoop({ state });
  const animationOptions = toFolderSectionOptions(
    toFolderedItems(state.animationItems).filter(
      (item) => item.type === "animation",
    ),
    (item) => ({
      value: item.id,
      label: item.name,
      suffixText:
        getAnimationType(item) === "transition"
          ? localizeCommandLineText("Transition", copy)
          : localizeCommandLineText("Update", copy),
    }),
  );
  const transformOptions = toFolderSectionOptions(
    toFolderedItems(state.transformItems).filter(
      (item) => item.type === "transform",
    ),
    (item) => ({
      value: item.id,
      label: item.name,
    }),
  );
  const colorOptions = toFolderSectionOptions(
    toFolderedItems(state.colorItems).filter((item) => item.type === "color"),
    (item) => ({
      value: item.id,
      label: item.name ?? item.id,
    }),
  );

  const formFields = [
    {
      type: "slot",
      slot: "background",
      label: "Background",
    },
    {
      type: "row",
      fields: [
        {
          name: "customTransform",
          label: "Transform",
          type: "segmented-control",
          clearable: false,
          options: [
            { value: false, label: "Predefined" },
            { value: true, label: "Custom" },
          ],
        },
        {
          $when: "customTransform == false",
          name: "transformId",
          label: "Predefined Transform",
          type: "select",
          clearable: true,
          placeholder: "Select transform",
          options: transformOptions,
        },
        {
          $when: "customTransform == true",
          type: "slot",
          slot: "transformSpacer",
        },
      ],
    },
    {
      $when: "customTransform == true",
      type: "slot",
      slot: "custom-transform",
    },
  ];

  formFields.push({
    type: "row",
    fields: [
      {
        name: "animationId",
        label: "Animation",
        type: "select",
        clearable: true,
        placeholder: "Select animation",
        options: animationOptions,
      },
      {
        type: "slot",
        slot: "animationSpacer",
      },
    ],
  });
  if (selectedAnimationMode !== "none") {
    formFields.push({
      type: "row",
      fields: [
        {
          name: "playbackSpeed",
          label: "Playback Speed",
          type: "slider-with-input",
          min: 0.01,
          max: Math.max(4, state.selectedAnimationPlaybackSpeed),
          step: 0.01,
          required: true,
        },
        {
          name: "playbackContinuity",
          label: "Continuity",
          type: "segmented-control",
          clearable: false,
          options: ANIMATION_PLAYBACK_CONTINUITY_OPTIONS,
        },
      ],
    });
  }
  if (selectedAnimationMode === "update") {
    formFields.push({
      name: "playbackLoop",
      label: "Loop",
      type: "segmented-control",
      clearable: false,
      disabled: !selectedAnimationCanLoop,
      description: selectedAnimationCanLoop
        ? undefined
        : "loopingRequiresKeyframesDescription",
      options: [
        { value: false, label: "Don't Loop" },
        { value: true, label: "Loop" },
      ],
    });
  }
  if (selectedResource?.resourceType === "video") {
    formFields.push({
      name: "loop",
      label: "Loop Video",
      type: "select",
      placeholder: "Select an option",
      options: [
        { value: true, label: "Loop" },
        { value: false, label: "Don't Loop" },
      ],
    });
  }

  const optionFields = [];
  if (state.backgroundColorOptionEnabled) {
    optionFields.push({
      type: "section",
      id: "background-color",
      label: "Background Color",
      action: {
        id: "remove",
        icon: "x",
        label: "Remove",
      },
      fields: [
        {
          name: "colorId",
          type: "select",
          clearable: false,
          required: true,
          placeholder: "Select color",
          options: colorOptions,
        },
      ],
    });
  }
  if (state.opacityOptionEnabled) {
    optionFields.push({
      type: "section",
      id: "opacity",
      label: "Opacity",
      action: {
        id: "remove",
        icon: "x",
        label: "Remove",
      },
      fields: [
        {
          name: "opacity",
          type: "slider-with-input",
          min: 0,
          max: 1,
          step: 0.01,
        },
      ],
    });
  }
  if (state.selectedBlurEnabled) {
    optionFields.push({
      type: "section",
      id: "blur",
      label: "Blur",
      action: {
        id: "remove",
        icon: "x",
        label: "Remove",
      },
      fields: [
        {
          type: "row",
          fields: [
            {
              name: "blurX",
              label: "Blur X",
              type: "slider-with-input",
              min: 0,
              max: Math.max(64, state.selectedBlur.x),
              step: 0.5,
              required: true,
            },
            {
              name: "blurY",
              label: "Blur Y",
              type: "slider-with-input",
              min: 0,
              max: Math.max(64, state.selectedBlur.y),
              step: 0.5,
              required: true,
            },
          ],
        },
        {
          type: "row",
          fields: [
            {
              name: "blurQuality",
              label: "Quality",
              type: "slider-with-input",
              min: 1,
              max: Math.max(10, state.selectedBlur.quality),
              step: 1,
              required: true,
            },
            {
              name: "blurKernelSize",
              label: "Kernel Size",
              type: "select",
              clearable: false,
              required: true,
              options: BACKGROUND_BLUR_KERNEL_SIZE_OPTIONS.map((value) => ({
                value,
                label: String(value),
              })),
            },
          ],
        },
        {
          name: "blurRepeatEdgePixels",
          label: "Repeat Edge Pixels",
          type: "segmented-control",
          clearable: false,
          options: [
            { value: false, label: "No" },
            { value: true, label: "Yes" },
          ],
        },
      ],
    });
  }
  if (state.flipXOptionEnabled) {
    optionFields.push({
      type: "section",
      id: "flip-x",
      label: "Flip X",
      action: {
        id: "remove",
        icon: "x",
        label: "Remove",
      },
      fields: [],
    });
  }
  if (state.flipYOptionEnabled) {
    optionFields.push({
      type: "section",
      id: "flip-y",
      label: "Flip Y",
      action: {
        id: "remove",
        icon: "x",
        label: "Remove",
      },
      fields: [],
    });
  }
  for (const adjustment of COMMAND_LINE_SHADER_ADJUSTMENTS) {
    if (!state.backgroundShaderAdjustments[adjustment.id].enabled) {
      continue;
    }

    optionFields.push({
      type: "section",
      id: adjustment.id,
      label: adjustment.label,
      action: {
        id: "remove",
        icon: "x",
        label: "Remove",
      },
      fields: [
        {
          name: adjustment.id,
          type: "slider-with-input",
          min: adjustment.min,
          max: adjustment.max,
          step: adjustment.step,
        },
      ],
    });
  }
  const optionsSection = {
    type: "section",
    id: "options",
    label: "Options",
    fields: optionFields,
  };
  const allOptionsVisible =
    state.backgroundColorOptionEnabled &&
    state.opacityOptionEnabled &&
    state.selectedBlurEnabled &&
    state.flipXOptionEnabled &&
    state.flipYOptionEnabled &&
    COMMAND_LINE_SHADER_ADJUSTMENTS.every(
      (adjustment) => state.backgroundShaderAdjustments[adjustment.id].enabled,
    );
  if (!allOptionsVisible) {
    optionsSection.action = {
      id: "add",
      icon: "plus",
      label: "Add Option",
    };
  }
  formFields.push(optionsSection);

  const form = {
    fields: formFields,
  };

  const defaultValues = {
    background: selectedResource?.fileId || "",
    colorId: state.selectedColorId,
    customTransform: state.customTransformEnabled,
    transformId: state.selectedTransformId,
    opacity: state.selectedOpacity ?? DEFAULT_BACKGROUND_OPACITY,
    flipX: state.selectedFlipX,
    flipY: state.selectedFlipY,
    playbackContinuity: state.selectedAnimationPlaybackContinuity,
    playbackSpeed: state.selectedAnimationPlaybackSpeed,
    playbackLoop: state.selectedAnimationLoop,
    animationId: state.selectedAnimationId,
    loop: state.backgroundLoop ?? false,
    blurX: state.selectedBlur.x,
    blurY: state.selectedBlur.y,
    blurQuality: state.selectedBlur.quality,
    blurKernelSize: state.selectedBlur.kernelSize,
    blurRepeatEdgePixels: state.selectedBlur.repeatEdgePixels,
  };
  for (const adjustment of COMMAND_LINE_SHADER_ADJUSTMENTS) {
    defaultValues[adjustment.id] =
      state.backgroundShaderAdjustments[adjustment.id].value;
  }
  const shaderAdjustmentKeyParts = COMMAND_LINE_SHADER_ADJUSTMENTS.flatMap(
    (adjustment) => [
      state.backgroundShaderAdjustments[adjustment.id].enabled
        ? `${adjustment.id}-option`
        : `no-${adjustment.id}-option`,
      state.backgroundShaderAdjustments[adjustment.id].value,
    ],
  );
  return {
    mode: state.mode,
    tab: state.tab,
    tabs: localizeCommandLineOptions(tabs, copy),
    tabsLabel: localizeCommandLineText("Resource types", copy),
    breadcrumb: localizeCommandLineBreadcrumb(breadcrumb, copy),
    items: flatItems,
    showImageSelectorFileExplorer: resourceSelectorLayout.showFileExplorer,
    resourceSelectorMinCardWidth: resourceSelectorLayout.minCardWidth,
    resourceSelectorGridStyle: resourceSelectorLayout.gridStyle,
    resourceSelectorItemStyle: resourceSelectorLayout.itemStyle,
    groups: flatGroups,
    selectorEmptyMessage: selectResourceSelectorEmptyMessage({
      groups: flatGroups,
      searchQuery: searchQuery,
      i18n,
    }),
    tempSelectedResourceId: state.tempSelectedResourceId,
    tempSelectedSpritesheetValue: toSpritesheetAnimationSelectionValue(
      state.tempSelectedResourceId,
      state.tempSelectedSpritesheetAnimationName,
    ),
    selectedResource,
    customTransformDetails: createCustomTransformDetails({
      state,
      copy,
      dateTime: i18n.dateTime,
    }).map((item) => ({
      ...item,
      label: localizeCommandLineText(item.label, copy),
    })),
    fullImagePreviewVisible: state.fullImagePreviewVisible,
    fullImagePreviewFileId: state.fullImagePreviewFileId,
    fullSpritesheetPreviewVisible: state.fullSpritesheetPreviewVisible,
    fullSpritesheetPreviewFileId: state.fullSpritesheetPreviewFileId,
    fullSpritesheetPreviewAtlas: state.fullSpritesheetPreviewAtlas,
    fullSpritesheetPreviewAnimation: state.fullSpritesheetPreviewAnimation,
    fullSpritesheetPreviewKey: state.fullSpritesheetPreviewKey,
    searchQuery: state.searchQuery,
    searchPlaceholder: localizeCommandLineText("Search...", copy),
    showInlineSearch: !state.isTouchMode,
    showSearchButton: state.isTouchMode,
    searchButtonLabel: localizeCommandLineText("Search", copy),
    searchPopover: {
      isOpen: state.searchPopover.isOpen,
      position: {
        x: state.searchPopover.position.x,
        y: state.searchPopover.position.y,
      },
    },
    dialogueForm: {
      key: [
        selectedResource?.resourceType ?? "none",
        selectedResource?.resourceId ?? "none",
        selectedResource?.animationName ?? "none",
        state.backgroundColorOptionEnabled
          ? "background-color-option"
          : "no-background-color-option",
        state.selectedColorId ?? "none",
        state.customTransformEnabled ? "custom-transform" : "preset-transform",
        state.selectedTransformId ?? "none",
        JSON.stringify(state.selectedCustomTransform ?? {}),
        state.opacityOptionEnabled ? "opacity-option" : "no-opacity-option",
        state.selectedOpacity ?? DEFAULT_BACKGROUND_OPACITY,
        state.flipXOptionEnabled ? "flip-x-option" : "no-flip-x-option",
        state.selectedFlipX ? "flip-x" : "no-flip-x",
        state.flipYOptionEnabled ? "flip-y-option" : "no-flip-y-option",
        state.selectedFlipY ? "flip-y" : "no-flip-y",
        ...shaderAdjustmentKeyParts,
        state.selectedBlurEnabled ? "blur" : "no-blur",
        state.selectedBlur.x,
        state.selectedBlur.y,
        state.selectedBlur.quality,
        state.selectedBlur.kernelSize,
        state.selectedBlur.repeatEdgePixels ? "repeat-edge" : "no-repeat-edge",
        state.animationOptionEnabled
          ? "animation-option"
          : "no-animation-option",
        state.selectedAnimationPlaybackContinuity ?? "render",
        state.selectedAnimationPlaybackSpeed,
        state.selectedAnimationLoop ? "animation-loop" : "animation-no-loop",
        selectedAnimationMode,
        state.selectedAnimationId ?? "none",
        state.backgroundLoop ? "loop" : "no-loop",
      ].join(":"),
      form: localizeCommandLineForm(form, copy),
      defaultValues,
    },
    backgroundColorOptionVisible: state.backgroundColorOptionEnabled,
    noThumbnailLabel: localizeCommandLineText("No thumbnail", copy),
    selectBackgroundLabel: localizeCommandLineText("Select Background", copy),
    submitButtonLabel: localizeCommandLineText("Submit", copy),
    selectButtonLabel: localizeCommandLineText("Select", copy),
    transformEditorTitle: localizeCommandLineText("Transform", copy),
    doneButtonLabel: localizeCommandLineText("Done", copy),
  };
};
