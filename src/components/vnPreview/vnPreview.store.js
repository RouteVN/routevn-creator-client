import { formatLoadingProgress } from "../../internal/ui/assetLoadingProgress.js";
import {
  DEFAULT_PROJECT_RESOLUTION,
  formatProjectResolutionAspectRatio,
  requireProjectResolution,
} from "../../internal/projectResolution.js";
import { isTouchUiConfig } from "../../internal/ui/resourcePages/mobileResourcePage.js";

const createEmptyAssetLoadCache = () => ({
  sceneIds: [],
  fileIds: [],
});

const toPositiveDimension = (value) => {
  const numericValue = Number(value);
  return Number.isFinite(numericValue) && numericValue > 0
    ? numericValue
    : undefined;
};

const formatCssPixels = (value) => `${Math.round(value * 100) / 100}px`;

const createPreviewLayout = ({
  isRotated,
  projectResolution,
  viewportSize,
}) => {
  const projectWidth =
    toPositiveDimension(projectResolution?.width) ??
    DEFAULT_PROJECT_RESOLUTION.width;
  const projectHeight =
    toPositiveDimension(projectResolution?.height) ??
    DEFAULT_PROJECT_RESOLUTION.height;
  const viewportWidth =
    toPositiveDimension(viewportSize?.width) ??
    DEFAULT_PROJECT_RESOLUTION.width;
  const viewportHeight =
    toPositiveDimension(viewportSize?.height) ??
    DEFAULT_PROJECT_RESOLUTION.height;
  const availableWidth = isRotated ? viewportHeight : viewportWidth;
  const availableHeight = isRotated ? viewportWidth : viewportHeight;
  const scale = Math.min(
    availableWidth / projectWidth,
    availableHeight / projectHeight,
  );
  const width = projectWidth * scale;
  const height = projectHeight * scale;
  const stageWidth = isRotated ? height : width;
  const stageHeight = isRotated ? width : height;
  const canvasHostLeft = (stageWidth - width) / 2;
  const canvasHostTop = (stageHeight - height) / 2;

  const previewStageStyle = [
    "position: relative",
    "flex: 0 0 auto",
    `width: ${formatCssPixels(stageWidth)}`,
    `height: ${formatCssPixels(stageHeight)}`,
    "max-width: 100vw",
    "max-height: 100vh",
    "background: #000",
  ].join("; ");
  const previewFrameStyle = [
    "position: absolute",
    "inset: 0",
    "overflow: hidden",
    "pointer-events: none",
    "z-index: 1",
  ].join("; ");
  const previewCanvasHostStyle = [
    "position: absolute",
    `left: ${formatCssPixels(canvasHostLeft)}`,
    `top: ${formatCssPixels(canvasHostTop)}`,
    `width: ${formatCssPixels(width)}`,
    `height: ${formatCssPixels(height)}`,
    `aspect-ratio: ${projectWidth} / ${projectHeight}`,
    "overflow: visible",
    "background: #000",
    "z-index: 0",
  ].join("; ");

  return {
    previewCanvasHostStyle,
    previewFrameStyle,
    previewStageStyle,
  };
};

const readAssetLoadCache = (state) => {
  if (!state || typeof state !== "object") {
    return createEmptyAssetLoadCache();
  }

  if (
    !state.assetLoadCache ||
    !Array.isArray(state.assetLoadCache.sceneIds) ||
    !Array.isArray(state.assetLoadCache.fileIds)
  ) {
    return createEmptyAssetLoadCache();
  }

  return state.assetLoadCache;
};

const ensureAssetLoadCache = (state) => {
  if (!state || typeof state !== "object") {
    return createEmptyAssetLoadCache();
  }

  if (
    !state.assetLoadCache ||
    !Array.isArray(state.assetLoadCache.sceneIds) ||
    !Array.isArray(state.assetLoadCache.fileIds)
  ) {
    state.assetLoadCache = createEmptyAssetLoadCache();
  }

  return state.assetLoadCache;
};

export const createInitialState = () => ({
  loadingProgress: { stage: "repository" },
  loadingDetailsVisible: false,
  isAssetLoading: false,
  isPreviewReady: false,
  isRotated: false,
  isTouchMode: false,
  assetLoadCache: createEmptyAssetLoadCache(),
  playback: {
    lineKey: undefined,
    // Nothing the player can press leads to the next line.
    isHeld: false,
    interactionCount: 0,
    // The Input whose submission the engine has yet to take.
    submittedFormKey: undefined,
    // Why the player can't go on, once they have tried: "control" or "input".
    notice: undefined,
  },
  projectResolution: DEFAULT_PROJECT_RESOLUTION,
  // The mount handler replaces this with the window size.
  viewportSize: {
    width: DEFAULT_PROJECT_RESOLUTION.width,
    height: DEFAULT_PROJECT_RESOLUTION.height,
  },
});

export const setLoadingDetailsVisible = ({ state }, { visible }) => {
  state.loadingDetailsVisible = visible;
};

export const selectIsPreviewLoading = ({ state }) =>
  !state.isPreviewReady || state.isAssetLoading;

export const setLoadingProgress = ({ state }, progress) => {
  state.loadingProgress = progress;
};

export const selectLoadingDescription = ({ state, i18n }) =>
  formatLoadingProgress(state.loadingProgress, i18n?.vnPreview ?? {});

export const setUiConfig = ({ state }, { uiConfig } = {}) => {
  state.isTouchMode = isTouchUiConfig(uiConfig);
};

export const togglePreviewRotation = ({ state }, _payload = {}) => {
  state.isRotated = !state.isRotated;
};

export const selectIsPreviewRotated = ({ state }) => state.isRotated;

export const setAssetLoading = ({ state }, { isLoading } = {}) => {
  state.isAssetLoading = isLoading;
};

export const setPreviewReady = ({ state }, { isPreviewReady } = {}) => {
  state.isPreviewReady = isPreviewReady === true;
};

export const setPlaybackPosition = (
  { state },
  { lineKey, isHeld, isInputEnd },
) => {
  const { playback } = state;
  const isSameLine = playback.lineKey === lineKey;
  if (!isSameLine || (playback.notice === "control" && !isHeld)) {
    playback.notice = undefined;
  }
  if (isSameLine && isInputEnd) {
    playback.notice = "input";
  }
  playback.lineKey = lineKey;
  playback.isHeld = isHeld;
  playback.submittedFormKey = undefined;
};

export const notePlaybackInteraction = ({ state }, { submittedFormKey }) => {
  state.playback.interactionCount += 1;
  state.playback.submittedFormKey = submittedFormKey;
};

export const showControlNotice = ({ state }, _payload = {}) => {
  state.playback.notice = "control";
};

export const selectIsPlayerHeld = ({ state }) => state.playback.isHeld;

export const selectInteractionCount = ({ state }) =>
  state.playback.interactionCount;

export const selectSubmittedFormKey = ({ state }) =>
  state.playback.submittedFormKey;

export const selectHoldNotice = ({ state }) => state.playback.notice;

export const resetAssetLoadCache = ({ state }, _payload = {}) => {
  state.assetLoadCache = createEmptyAssetLoadCache();
};

export const setProjectResolution = ({ state }, { projectResolution } = {}) => {
  state.projectResolution = requireProjectResolution(
    projectResolution,
    "Project resolution",
  );
};

export const setViewportSize = ({ state }, { width, height } = {}) => {
  state.viewportSize = {
    width: toPositiveDimension(width) ?? state.viewportSize.width,
    height: toPositiveDimension(height) ?? state.viewportSize.height,
  };
};

export const selectAssetLoadCache = ({ state }) => readAssetLoadCache(state);

export const selectHasLoadedAssetFileId = ({ state }, { fileId } = {}) => {
  return !!fileId && readAssetLoadCache(state).fileIds.includes(fileId);
};

export const selectHasLoadedAssetSceneId = ({ state }, { sceneId } = {}) => {
  return !!sceneId && readAssetLoadCache(state).sceneIds.includes(sceneId);
};

export const markAssetFileIdsLoaded = ({ state }, { fileIds } = {}) => {
  const assetLoadCache = ensureAssetLoadCache(state);

  for (const fileId of fileIds ?? []) {
    if (!fileId || assetLoadCache.fileIds.includes(fileId)) {
      continue;
    }
    assetLoadCache.fileIds.push(fileId);
  }
};

export const markAssetSceneIdsLoaded = ({ state }, { sceneIds } = {}) => {
  const assetLoadCache = ensureAssetLoadCache(state);

  for (const sceneId of sceneIds ?? []) {
    if (!sceneId || assetLoadCache.sceneIds.includes(sceneId)) {
      continue;
    }
    assetLoadCache.sceneIds.push(sceneId);
  }
};

const getHoldNoticeText = (notice, copy) => {
  if (notice === "control") {
    return (
      copy.noControlNotice ??
      "The story can't continue here because this line has no Control that goes to the next line. Close the preview to add one."
    );
  }
  if (notice === "input") {
    return (
      copy.noLineAfterInputNotice ??
      "The story can't continue here because no line follows this Input. Close the preview to add one."
    );
  }
  return undefined;
};

export const selectViewData = ({ props: attrs, state, i18n }) => {
  const copy = i18n?.vnPreview ?? {};
  const previewLayout = createPreviewLayout({
    isRotated: state.isRotated,
    projectResolution: state.projectResolution,
    viewportSize: state.viewportSize,
  });

  return {
    sceneId: attrs.sceneId,
    sectionId: attrs.sectionId,
    lineId: attrs.lineId,
    isAssetLoading: state.isAssetLoading,
    isPreviewLoading: !state.isPreviewReady || state.isAssetLoading,
    isPreviewReady: state.isPreviewReady,
    canvasAspectRatio: formatProjectResolutionAspectRatio(
      state.projectResolution,
    ),
    isRotated: state.isRotated,
    showRotatePreviewButton: state.isTouchMode,
    rotatePreviewLabel: state.isRotated
      ? (copy.restoreOrientationButton ?? "Restore preview orientation")
      : (copy.rotateButton ?? "Rotate preview 90 degrees"),
    closePreviewLabel: copy.closeButton ?? "Exit full screen",
    loadingPreviewLabel: state.loadingDetailsVisible
      ? formatLoadingProgress(state.loadingProgress, copy, false)
      : (copy.loading ?? "Loading preview..."),
    loadingPreviewAssetLabel: state.loadingDetailsVisible
      ? state.loadingProgress.assetName
      : undefined,
    holdNotice: getHoldNoticeText(state.playback.notice, copy),
    ...previewLayout,
  };
};
