import {
  applyAudioEffectMixToBgm,
  getAudioEffectFinalMix,
} from "../../audioEffectDefinition.js";
import { createAssetLoadSessionGuard } from "../assetLoadSessionGuard.js";
import {
  setSceneEditorPageLoading,
  setSceneEditorAssetLoading as setSceneAssetLoading,
  disposeSceneLoadingDetails,
} from "./loadingProgress.js";
import {
  debounce,
  debounceTime,
  EMPTY,
  filter,
  fromEvent,
  map,
  merge,
  of,
  switchMap,
  take,
  tap,
  throttleTime,
  timer,
} from "rxjs";
import {
  extractFileIdsFromRenderState,
  extractFileIdsForLayouts,
  extractFileIdsForScenes,
  extractFileIdsForValue,
  extractInitialHybridSceneIds,
  extractLayoutIdsFromValue,
  extractSceneIdsFromValue,
  extractTransitionTargetSceneIds,
  extractTransitionTargetSceneIdsFromActions,
  resolveEventBindings,
} from "../../project/layout.js";
import { normalizeLineActions } from "../../project/engineActions.js";
import {
  constructAudioEffectResources,
  fillMissingDialogueContent,
} from "../../project/projection.js";
import {
  getRouteEngineSectionIds,
  sanitizeProjectDataForRouteEngine,
  summarizeProjectDataForRouteEngine,
} from "../../project/routeEngineProjectData.js";
import {
  captureGraphicsElementThumbnailImage,
  prepareRuntimeInteractionExecution,
} from "../../runtime/graphicsEngineRuntime.js";
import { getFontFaceWeightDescriptor } from "../../fontCapabilities.js";
import {
  showAssetLoadFailures,
  getAssetNames,
  getAssetLoadFailures,
} from "../assetLoadFeedback.js";
import {
  ACTION_TRANSFORM_TARGET_TYPES,
  createBackgroundTransformEditorCanvasState,
  createProjectDataWithBackgroundTransformEditor,
  selectBackgroundTransformEditorRenderedBounds,
} from "./backgroundTransformEditor.js";
import {
  debugLog,
  getDebugDurationMs,
  getDebugNow,
  isDebugEnabled,
} from "../../../deps/services/shared/debugLog.js";
import { selectSceneEditorCopy } from "./sceneEditorCopy.js";
import { withErrorDetails } from "../../errorDetails.js";
import { getComputedVariableErrorName } from "../../computedVariableError.js";
import {
  formatRoutingCycleMessage,
  getRoutingCycleLines,
  isRoutingCycleError,
  ROUTING_CYCLE_FALLBACK_COPY,
} from "../../routingCycleError.js";
import {
  emitSceneEditorTiming,
  shouldMeasureSceneEditorTiming,
} from "./sceneEditorTiming.js";

const NO_PENDING_CANVAS_RENDER = Symbol("no-pending-canvas-render");
const SCENE_EDITOR_PERF_SCOPE = "scene-editor-perf";
const SCENE_EDITOR_CANVAS_RENDER_DEBOUNCE_MS = 50;
const CANVAS_RUNTIME_LINE_SYNC_WINDOW_MS = 1200;

const selectProjectDataWithCurrentAudioEffects = (deps) => {
  const projectData = deps.store.selectProjectData();
  const repositoryState = deps.projectService?.getRepositoryState?.();
  if (!repositoryState?.audioEffects?.items) {
    return projectData;
  }

  return {
    ...projectData,
    resources: {
      ...projectData?.resources,
      audioEffects: constructAudioEffectResources(
        repositoryState.audioEffects.items,
      ),
    },
  };
};

const createCanvasAudioPreviewKey = (
  projectData,
  { sceneId, sectionId, lineId },
) => {
  if (!sceneId || !sectionId || !lineId) {
    return undefined;
  }

  const selectedLine = projectData?.story?.scenes?.[sceneId]?.sections?.[
    sectionId
  ]?.lines?.find((line) => line?.id === lineId);
  const bgm = selectedLine?.actions?.bgm;
  const resourceIds = new Set();
  if (bgm?.audioEffects?.resourceId) {
    resourceIds.add(bgm.audioEffects.resourceId);
  }
  bgm?.sounds?.forEach((sound) => {
    if (sound.beginEffect?.resourceId) {
      resourceIds.add(sound.beginEffect.resourceId);
    }
    if (sound.endEffect?.resourceId) {
      resourceIds.add(sound.endEffect.resourceId);
    }
  });
  const audioEffects = Object.fromEntries(
    [...resourceIds].map((resourceId) => [
      resourceId,
      projectData?.resources?.audioEffects?.[resourceId],
    ]),
  );

  return JSON.stringify({
    sceneId,
    sectionId,
    lineId,
    bgm,
    audioEffects,
  });
};

// The full-screen preview, or the layout editor of a visual, has the graphics
// while it is open, so the page's canvas does not draw.
const isSceneEditorPreviewVisible = (store) => {
  const previewScene = store?.selectPreviewScene?.();
  return (
    previewScene?.previewVisible === true ||
    previewScene?.visualLayoutEditorOpen === true
  );
};

// Graphics could not start on this device, so the editor has no canvas.
const isSceneEditorCanvasUnavailable = (store) => {
  return store?.selectIsCanvasUnavailable?.() === true;
};

const waitForNextFrame = () =>
  new Promise((resolve) => {
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => resolve());
      return;
    }

    globalThis.setTimeout(resolve, 0);
  });

const getPresentationStateSnapshot = (store) => {
  try {
    return JSON.stringify(store.selectEffectivePresentationState?.() ?? {});
  } catch {
    return undefined;
  }
};

const selectCurrentRouteEnginePointerSnapshot = (systemState = {}) => {
  const contexts = Array.isArray(systemState?.contexts)
    ? systemState.contexts
    : [];
  const currentContext = contexts[contexts.length - 1];
  const currentPointerMode = currentContext?.currentPointerMode ?? "read";
  const pointers = currentContext?.pointers ?? {};

  if (!currentContext || !currentPointerMode) {
    return {
      contextCount: contexts.length,
      currentPointer: undefined,
      currentPointerMode,
      pointerModes: Object.keys(pointers),
    };
  }

  return {
    contextCount: contexts.length,
    currentPointer: pointers[currentPointerMode],
    currentPointerMode,
    pointerModes: Object.keys(pointers),
  };
};

const createRuntimeCurrentLineRenderStateHandler = (deps) => {
  const { subject } = deps;
  let lastDispatchedLineKey;

  return ({ systemState }) => {
    const { currentPointer } =
      selectCurrentRouteEnginePointerSnapshot(systemState);
    const sectionId = currentPointer?.sectionId;
    const lineId = currentPointer?.lineId;
    const lineKey = sectionId && lineId ? `${sectionId}:${lineId}` : undefined;

    if (!lineKey) {
      return;
    }

    if (lineKey === lastDispatchedLineKey) {
      return;
    }

    lastDispatchedLineKey = lineKey;
    subject.dispatch("sceneEditor.runtimeCurrentLineChanged", {
      sectionId,
      lineId,
    });
  };
};

const getCanvasRootFromHost = (canvasHost) => {
  const canvasRoot =
    canvasHost?.getCanvasRoot?.() ||
    canvasHost?.shadowRoot?.querySelector?.("#canvas") ||
    canvasHost?.querySelector?.("#canvas");

  if (canvasRoot?.isConnected) {
    return canvasRoot;
  }

  return canvasRoot;
};

const getBackgroundTransformEditorCanvasRoot = (refs) => {
  const nestedCanvasRoot =
    refs?.systemActions?.transformedHandlers?.handleGetBackgroundTransformPreviewCanvasRoot?.();
  if (nestedCanvasRoot?.isConnected) {
    return nestedCanvasRoot;
  }

  return getCanvasRootFromHost(refs?.backgroundTransformPreviewCanvasHost);
};

const getCurrentCanvasRoot = (
  refs,
  { preferTransformEditorCanvas = false } = {},
) => {
  if (preferTransformEditorCanvas) {
    const transformEditorCanvasRoot =
      getBackgroundTransformEditorCanvasRoot(refs);
    if (transformEditorCanvasRoot?.isConnected) {
      return transformEditorCanvasRoot;
    }
  }

  return getCanvasRootFromHost(refs?.previewCanvasHost);
};

const waitForMountedCanvasRoot = async (refs, maxFrames = 10, options = {}) => {
  for (let attempt = 0; attempt < maxFrames; attempt += 1) {
    const canvasRoot = getCurrentCanvasRoot(refs, options);
    if (canvasRoot?.isConnected) {
      return canvasRoot;
    }

    await waitForNextFrame();
  }

  return getCurrentCanvasRoot(refs, options);
};

const attachGraphicsCanvasToMountedRoot = async (deps, maxFrames = 10) => {
  const preferTransformEditorCanvas =
    deps?.store?.selectIsBackgroundTransformEditorOpen?.() === true;
  const mountedCanvasRoot = await waitForMountedCanvasRoot(
    deps?.refs,
    maxFrames,
    { preferTransformEditorCanvas },
  );
  if (!mountedCanvasRoot?.isConnected) {
    return mountedCanvasRoot;
  }

  await deps?.graphicsService?.attachCanvas?.(mountedCanvasRoot);
  return mountedCanvasRoot;
};

export const createSceneEditorRenderQueue = (renderCanvas) => {
  let activeRenderPromise;
  let pendingPayload = NO_PENDING_CANVAS_RENDER;

  const start = () => {
    activeRenderPromise = (async () => {
      while (pendingPayload !== NO_PENDING_CANVAS_RENDER) {
        const nextPayload = pendingPayload;
        pendingPayload = NO_PENDING_CANVAS_RENDER;
        await renderCanvas(nextPayload);
      }
    })().finally(() => {
      activeRenderPromise = undefined;
      if (pendingPayload !== NO_PENDING_CANVAS_RENDER) {
        start();
      }
    });

    return activeRenderPromise;
  };

  const queueRender = (payload) => {
    pendingPayload = payload;
    if (!activeRenderPromise) {
      return start();
    }

    return activeRenderPromise;
  };
  // Waits for the render running now, and any queued after it, without asking
  // for another. A failed render is reported by whoever asked for it.
  queueRender.waitForIdle = async () => {
    try {
      await activeRenderPromise;
    } catch {
      // Reported by the render's own caller.
    }
  };
  return queueRender;
};

const toCanvasRenderPayload = (payload = {}) => {
  const renderPayload = { ...payload };
  delete renderPayload.completion;
  delete renderPayload.debounceMs;
  delete renderPayload.flush;
  delete renderPayload.rebuildAfterPlaybackFailure;
  return renderPayload;
};

export const flushSceneEditorCanvasRender = (subject, renderPayload = {}) => {
  return new Promise((resolve, reject) => {
    const payload = { ...renderPayload };
    payload.flush = true;
    payload.completion = { resolve, reject };
    subject.dispatch("sceneEditor.renderCanvas", payload);
  });
};

// Waits until the canvas shows every change asked for so far: a render still
// waiting out its debounce runs now, and one already running is finished.
// Unlike a flush, it does not start the canvas again from the selected line
// when nothing is waiting, so a menu or other screen opened by clicking in the
// canvas stays on screen.
export const waitForSceneEditorCanvasRender = (subject) => {
  return new Promise((resolve, reject) => {
    subject.dispatch("sceneEditor.renderCanvas", {
      flush: true,
      waitOnly: true,
      completion: { resolve, reject },
    });
  });
};

const createAssetLoadCache = () => ({
  sceneIds: new Set(),
  pendingSceneIds: new Set(),
  fileIds: new Set(),
  pendingFileLoads: new Map(),
  // What the engine's current scene needs, and what clicks in the canvas
  // since then need on top. See addNeededFiles.
  canvasAssetUse: undefined,
  playedAssetUses: [],
});

let assetLoadCache = createAssetLoadCache();

const resetAssetLoadCache = () => {
  assetLoadCache = createAssetLoadCache();
};

// Graphics free the pictures and videos nobody needs once too many are loaded.
// So whatever loads files, or is about to draw them, says so in a use of its
// own before it looks whether they are loaded, and ends the use when they may
// go. The canvas can then show another scene while files still load for the
// scene before it.
const addNeededFiles = (deps, use, fileIds) => {
  if (use.ended || fileIds.length === 0) {
    return;
  }
  fileIds.forEach((fileId) => use.fileIds.add(fileId));
  deps.graphicsService?.setNeededAssets?.({
    owner: use,
    fileIds: [...use.fileIds],
  });
};

const startAssetUse = (deps, fileIds = []) => {
  const use = { fileIds: new Set(), ended: false };
  addNeededFiles(deps, use, [...fileIds]);
  return use;
};

const endAssetUse = (deps, use) => {
  if (use.ended) {
    return;
  }
  use.ended = true;
  if (use.fileIds.size > 0) {
    deps.graphicsService?.setNeededAssets?.({ owner: use, fileIds: [] });
  }
};

// Runs a canvas render with a use for what it needs. The use lasts until the
// next render has drawn, or ends here when this one did not get that far.
const runWithCanvasAssetUse = async (deps, runRender, fileIds) => {
  const cache = assetLoadCache;
  const use = startAssetUse(deps, fileIds);
  try {
    return await runRender(use);
  } finally {
    if (cache.canvasAssetUse !== use) {
      endAssetUse(deps, use);
    }
  }
};

// The engine is on the line this render drew, so what it played before, and
// the scene it was in, is no longer needed.
const keepCanvasAssetUse = (deps, use, playedAssetUses) => {
  const cache = assetLoadCache;
  const replacedUses = [...playedAssetUses];
  if (!use.ended && cache.canvasAssetUse !== use) {
    if (cache.canvasAssetUse) {
      replacedUses.push(cache.canvasAssetUse);
    }
    cache.canvasAssetUse = use;
  }
  cache.playedAssetUses = cache.playedAssetUses.filter(
    (playedUse) => !playedAssetUses.includes(playedUse),
  );
  replacedUses.forEach((replacedUse) => endAssetUse(deps, replacedUse));
};

const getErrorMessage = (error) => {
  if (typeof error?.message === "string" && error.message.length > 0) {
    return error.message;
  }

  return String(error ?? "Unknown asset load error");
};

const markSceneAssetsLoaded = (fileIds = []) => {
  fileIds.forEach((fileId) => {
    if (!fileId) {
      return;
    }
    assetLoadCache.fileIds.add(fileId);
  });
};

const markSceneAssetLoadFailures = (failures = []) => {
  failures.forEach(({ fileId }) => {
    if (!fileId) {
      return;
    }
    assetLoadCache.fileIds.delete(fileId);
  });
};

const getResourceItemsByFileId = (resources = {}) => {
  const { sounds, images, videos = {}, voices = {}, fonts = {} } = resources;
  const voiceItems = Object.values(voices || {}).flatMap((sceneVoices) =>
    Object.values(sceneVoices || {}),
  );

  return new Map(
    [
      ...Object.values(sounds || {}),
      ...voiceItems,
      ...Object.values(images || {}),
      ...Object.values(videos || {}),
      ...Object.values(fonts || {}),
    ]
      .filter((item) => item?.fileId)
      .map((item) => [item.fileId, item]),
  );
};

const resolveFileReferenceType = (
  fileReference,
  resourceItemsByFileId = new Map(),
) => {
  const resourceType = resourceItemsByFileId.get(fileReference?.url)?.fileType;
  if (typeof resourceType === "string" && resourceType.length > 0) {
    return resourceType;
  }

  return fileReference?.type;
};

const isAudioAssetReference = (fileReference, resourceItemsByFileId) => {
  const type = resolveFileReferenceType(fileReference, resourceItemsByFileId);
  return (
    typeof type === "string" &&
    (type.startsWith("audio/") || type === "audio/*")
  );
};

const hasCachedSceneAsset = (deps, fileReference, resourceItemsByFileId) => {
  const fileId = fileReference?.url;
  if (!fileId || !assetLoadCache.fileIds.has(fileId)) {
    return false;
  }

  if (isAudioAssetReference(fileReference, resourceItemsByFileId)) {
    return true;
  }

  const hasLoadedAsset = deps.graphicsService?.hasLoadedAsset;
  if (typeof hasLoadedAsset !== "function") {
    return true;
  }

  const isStillLoaded = hasLoadedAsset(fileId);
  if (!isStillLoaded) {
    assetLoadCache.fileIds.delete(fileId);
  }

  return isStillLoaded;
};

const getUniqueFileIdsFromReferences = (fileReferences = []) => {
  return Array.from(
    new Set(fileReferences.map((fileReference) => fileReference?.url)),
  ).filter(Boolean);
};

const selectFileReferencesForAssetLoad = (
  deps,
  fileReferences = [],
  resources = {},
) => {
  const resourceItemsByFileId = getResourceItemsByFileId(resources);
  const missingFileReferences = fileReferences.filter((fileReference) => {
    const fileId = fileReference?.url;
    if (!fileId) {
      return false;
    }

    return (
      !hasCachedSceneAsset(deps, fileReference, resourceItemsByFileId) &&
      !assetLoadCache.pendingFileLoads.has(fileId)
    );
  });

  return {
    missingFileReferences,
  };
};

const findNonCloneablePaths = (root, limit = 5) => {
  const paths = [];
  const queue = [{ value: root, path: "$" }];
  const visited = new WeakSet();

  const isWindowLike = (value) =>
    typeof window !== "undefined" && value === window;
  const isNodeLike = (value) =>
    typeof Node !== "undefined" && value instanceof Node;
  const isEventLike = (value) =>
    typeof Event !== "undefined" && value instanceof Event;

  while (queue.length > 0 && paths.length < limit) {
    const { value, path } = queue.shift();

    if (!value || typeof value !== "object") {
      continue;
    }

    if (isWindowLike(value) || isNodeLike(value) || isEventLike(value)) {
      paths.push(path);
      continue;
    }

    if (visited.has(value)) {
      continue;
    }
    visited.add(value);

    if (Array.isArray(value)) {
      value.forEach((item, index) => {
        queue.push({ value: item, path: `${path}[${index}]` });
      });
      continue;
    }

    Object.entries(value).forEach(([key, item]) => {
      queue.push({ value: item, path: `${path}.${key}` });
    });
  }

  return paths;
};

export const cloneWithDiagnostics = (value, label) => {
  try {
    return structuredClone(value);
  } catch (error) {
    if (error?.name === "DataCloneError") {
      const paths = findNonCloneablePaths(value);
      console.error(
        `[sceneEditor] Non-cloneable data in ${label}. Possible paths:`,
        paths.length > 0 ? paths : ["(path not detected)"],
      );
    }
    throw error;
  }
};

const setSceneLoadingProgress = ({ store, render }, progress) => {
  store.setSceneLoadingProgress(progress);
  render();
};

const createAssetLoadingProgress = (deps, resources, total) => {
  const { projectService, i18n } = deps;
  const names = getAssetNames(
    projectService.getRepositoryState(),
    resources,
    i18n?.resourceTypes ?? {},
    i18n?.resourcePages?.labelValue,
  );
  return ({ stage, completed, fileId }) =>
    setSceneLoadingProgress(deps, {
      stage,
      completed,
      total,
      assetName: names.get(fileId) ?? fileId,
    });
};

async function createAssetsFromFileIds(
  fileReferences,
  { graphicsService, projectService },
  resources,
  onProgress,
) {
  const resourceItemsByFileId = getResourceItemsByFileId(resources);

  const assets = {};
  const failedFileLoads = new Map();
  let completed = 0;
  const uniqueReferences = new Map(
    fileReferences.map((reference) => [reference.url, reference]),
  );
  for (const fileObj of uniqueReferences.values()) {
    const { url: fileId } = fileObj;
    const foundItem = resourceItemsByFileId.get(fileId);
    onProgress?.({ stage: "reading", completed, fileId });

    // A picture that graphics freed not long ago need not be read again.
    const freedSource = graphicsService.getFreedAssetSource?.(fileId);
    if (freedSource) {
      assets[fileId] = freedSource;
      onProgress?.({ stage: "reading", completed: ++completed });
      continue;
    }

    try {
      const result = await projectService.getFileContent(fileId, {
        verifyImageIntegrity: true,
      });
      const type = foundItem?.fileType ?? result.type ?? fileObj?.type;

      assets[fileId] = {
        url: result.url,
        buffer: result.buffer,
        type: type || "image/png",
        fontWeightDescriptor: getFontFaceWeightDescriptor(foundItem),
      };
    } catch (error) {
      failedFileLoads.set(fileId, error);
      console.error(`Failed to load file ${fileId}:`, error);
    }
    onProgress?.({ stage: "reading", completed: ++completed });
  }

  return { assets, failedFileLoads };
}

const isVideoAsset = (asset) => {
  return typeof asset?.type === "string" && asset.type.startsWith("video/");
};

const splitAssetEntriesForLoading = (assets = {}) => {
  const entries = Object.entries(assets);
  return {
    primaryEntries: entries.filter(([, asset]) => !isVideoAsset(asset)),
    videoEntries: entries.filter(([, asset]) => isVideoAsset(asset)),
  };
};

const entriesToAssets = (entries = []) => Object.fromEntries(entries);

const loadAssetEntriesAsGroup = async (
  graphicsService,
  entries,
  { isolateFailures = false, onProgress } = {},
) => {
  if (entries.length === 0) {
    return {
      loadedAssetIds: [],
      failedAssetLoads: [],
    };
  }

  try {
    if (onProgress) {
      await graphicsService.loadAssets(entriesToAssets(entries), {
        onProgress,
      });
    } else {
      await graphicsService.loadAssets(entriesToAssets(entries));
    }
    return {
      loadedAssetIds: entries.map(([fileId]) => fileId),
      failedAssetLoads: [],
    };
  } catch (error) {
    const failures = getAssetLoadFailures(error);
    if (
      onProgress &&
      error instanceof AggregateError &&
      failures.every(({ fileId }) => entries.some(([id]) => id === fileId))
    ) {
      const failedIds = new Set(failures.map(({ fileId }) => fileId));
      return {
        loadedAssetIds: entries
          .map(([fileId]) => fileId)
          .filter((id) => !failedIds.has(id)),
        failedAssetLoads: failures,
      };
    }
    if (!isolateFailures || entries.length === 1) {
      return {
        loadedAssetIds: [],
        failedAssetLoads: entries.map(([fileId]) => ({ fileId, error })),
      };
    }

    if (onProgress) {
      const result = { loadedAssetIds: [], failedAssetLoads: [] };
      for (const [fileId, asset] of entries) {
        onProgress({ completed: result.loadedAssetIds.length, fileId });
        try {
          await graphicsService.loadAssets({ [fileId]: asset });
          result.loadedAssetIds.push(fileId);
        } catch (error) {
          result.failedAssetLoads.push({ fileId, error });
        }
      }
      return result;
    }

    const settled = await Promise.allSettled(
      entries.map(async ([fileId, asset]) => {
        await graphicsService.loadAssets({ [fileId]: asset });
        return fileId;
      }),
    );

    return settled.reduce(
      (result, entry, index) => {
        const fileId = entries[index]?.[0];
        if (entry.status === "fulfilled") {
          result.loadedAssetIds.push(entry.value);
          return result;
        }

        result.failedAssetLoads.push({
          fileId,
          error: entry.reason,
        });
        return result;
      },
      {
        loadedAssetIds: [],
        failedAssetLoads: [],
      },
    );
  }
};

const loadAssetsWithFailureIsolation = async (
  graphicsService,
  assets,
  expectedFileIds,
  failedFileLoads,
  onProgress,
) => {
  const loadedAssetIds = [];
  const failedAssetLoads = [];
  const unresolvedAssetIds = expectedFileIds.filter(
    (fileId) => !assets[fileId],
  );

  unresolvedAssetIds.forEach((fileId) => {
    failedAssetLoads.push({
      fileId,
      error:
        failedFileLoads.get(fileId) ??
        new Error("Scene asset file content was not available"),
    });
  });

  const { primaryEntries, videoEntries } = splitAssetEntriesForLoading(assets);
  const primaryResult = await loadAssetEntriesAsGroup(
    graphicsService,
    primaryEntries,
    {
      isolateFailures: true,
      onProgress: onProgress
        ? (progress) => onProgress({ ...progress, stage: "decoding" })
        : undefined,
    },
  );
  const videoResult = await loadAssetEntriesAsGroup(
    graphicsService,
    videoEntries,
    {
      isolateFailures: true,
      onProgress: onProgress
        ? (progress) =>
            onProgress({
              ...progress,
              completed:
                primaryResult.loadedAssetIds.length + progress.completed,
              stage: "decoding",
            })
        : undefined,
    },
  );

  loadedAssetIds.push(
    ...primaryResult.loadedAssetIds,
    ...videoResult.loadedAssetIds,
  );
  failedAssetLoads.push(
    ...primaryResult.failedAssetLoads,
    ...videoResult.failedAssetLoads,
  );

  onProgress?.({ stage: "decoding", completed: loadedAssetIds.length });

  return {
    loadedAssetIds,
    failedAssetLoads,
    primaryAssetCount: primaryEntries.length,
    videoAssetCount: videoEntries.length,
    unresolvedAssetCount: unresolvedAssetIds.length,
  };
};

const loadMissingAssetReferences = async (
  deps,
  missingFileReferences,
  resources,
  context,
  reportProgress = false,
) => {
  const { graphicsService, projectService, store } = deps;
  const cache = assetLoadCache;
  const canvas = getCurrentCanvasRoot(deps.refs);
  const isCurrent = createAssetLoadSessionGuard({
    projectService,
    canvas,
    isCacheCurrent: () => cache === assetLoadCache,
  });
  const startedAt = getDebugNow();
  const expectedFileIds = getUniqueFileIdsFromReferences(missingFileReferences);
  const updateProgress = reportProgress
    ? createAssetLoadingProgress(deps, resources, expectedFileIds.length)
    : undefined;
  const onProgress = updateProgress
    ? (progress) => {
        if (isCurrent()) updateProgress(progress);
      }
    : undefined;
  const { assets, failedFileLoads } = await createAssetsFromFileIds(
    missingFileReferences,
    deps,
    resources,
    onProgress,
  );
  if (!isCurrent()) return [];
  const result = await loadAssetsWithFailureIsolation(
    graphicsService,
    assets,
    expectedFileIds,
    failedFileLoads,
    onProgress,
  );

  if (!isCurrent()) return [];
  markSceneAssetsLoaded(result.loadedAssetIds);
  markSceneAssetLoadFailures(result.failedAssetLoads);

  if (result.failedAssetLoads.length > 0) {
    const warnedFileIds = new Set(store.selectWarnedAssetFileIds());
    const unreportedFailures = result.failedAssetLoads.filter(
      ({ fileId }) => !warnedFileIds.has(fileId),
    );
    // Keep warning history in the mounted editor, independent of asset caches
    // cleared when returning from fullscreen preview. Retries still run.
    if (unreportedFailures.length > 0) {
      store.markAssetWarningsShown({
        fileIds: unreportedFailures.map(({ fileId }) => fileId),
      });
      showAssetLoadFailures(deps, unreportedFailures, resources);
    }
  }

  emitSceneEditorTiming("runtime.assets.load", {
    ...context,
    durationMs: getDebugDurationMs(startedAt),
    requestedAssetCount: expectedFileIds.length,
    loadedAssetCount: result.loadedAssetIds.length,
    failedAssetCount: result.failedAssetLoads.length,
    primaryAssetCount: result.primaryAssetCount,
    videoAssetCount: result.videoAssetCount,
    unresolvedAssetCount: result.unresolvedAssetCount,
    failedAssetIds: result.failedAssetLoads.map(({ fileId }) => fileId),
    failedAssetMessages: result.failedAssetLoads.map(({ error }) =>
      getErrorMessage(error),
    ),
  });

  return result.loadedAssetIds;
};

// Loads files that nobody loads yet, and lets others wait for them meanwhile.
// They stay needed until the others can see that they are loaded.
const startMissingFileLoad = (
  deps,
  missingFileReferences,
  resources,
  context,
  reportProgress,
) => {
  const cache = assetLoadCache;
  const fileIds = getUniqueFileIdsFromReferences(missingFileReferences);
  const use = startAssetUse(deps, fileIds);
  const load = loadMissingAssetReferences(
    deps,
    missingFileReferences,
    resources,
    context,
    reportProgress,
  ).finally(() => {
    fileIds.forEach((fileId) => {
      cache.pendingFileLoads.delete(fileId);
    });
    endAssetUse(deps, use);
  });
  fileIds.forEach((fileId) => {
    cache.pendingFileLoads.set(fileId, load);
  });
  return load;
};

async function loadAssetsForSceneIds(
  deps,
  projectData,
  sceneIds,
  assetUse,
  { showLoading = true, reportProgress = showLoading } = {},
) {
  const cache = assetLoadCache;
  const isCurrent = createAssetLoadSessionGuard({
    projectService: deps.projectService,
    isCacheCurrent: () => cache === assetLoadCache,
  });
  const { appService } = deps;
  const allScenes = projectData?.story?.scenes || {};

  const uniqueSceneIds = Array.from(new Set(sceneIds || [])).filter(
    (sceneId) => !!allScenes[sceneId],
  );
  if (uniqueSceneIds.length === 0) {
    return;
  }

  const fileReferences = extractFileIdsForScenes(projectData, uniqueSceneIds);
  addNeededFiles(
    deps,
    assetUse,
    getUniqueFileIdsFromReferences(fileReferences),
  );
  const { missingFileReferences } = selectFileReferencesForAssetLoad(
    deps,
    fileReferences,
    projectData.resources,
  );
  const pendingFileIds = getUniqueFileIdsFromReferences(fileReferences).filter(
    (fileId) => cache.pendingFileLoads.has(fileId),
  );
  const isAnySceneUntracked = uniqueSceneIds.some(
    (sceneId) =>
      !cache.sceneIds.has(sceneId) && !cache.pendingSceneIds.has(sceneId),
  );

  if (
    missingFileReferences.length === 0 &&
    pendingFileIds.length === 0 &&
    !isAnySceneUntracked
  ) {
    return;
  }

  const shouldShowLoading = showLoading && missingFileReferences.length > 0;
  const pendingLoadPromises = pendingFileIds
    .map((fileId) => cache.pendingFileLoads.get(fileId))
    .filter(Boolean);

  try {
    uniqueSceneIds.forEach((sceneId) => {
      cache.pendingSceneIds.add(sceneId);
    });

    if (shouldShowLoading) {
      setSceneAssetLoading(deps, true);
    }

    if (missingFileReferences.length > 0) {
      await startMissingFileLoad(
        deps,
        missingFileReferences,
        projectData.resources,
        {
          source: "scene",
          sceneIds: uniqueSceneIds,
        },
        reportProgress,
      );
    }

    if (pendingLoadPromises.length > 0) {
      await Promise.all(pendingLoadPromises);
    }

    if (!isCurrent()) return;
    uniqueSceneIds.forEach((sceneId) => {
      cache.pendingSceneIds.delete(sceneId);
      cache.sceneIds.add(sceneId);
    });
  } catch (error) {
    if (!isCurrent()) return;
    uniqueSceneIds.forEach((sceneId) => {
      cache.pendingSceneIds.delete(sceneId);
    });
    const copy = selectSceneEditorCopy(deps.i18n);
    appService?.showAlert({
      message: copy.failedLoadSceneAssets ?? "Failed to load some scene assets",
      title: copy.warningTitle ?? "Warning",
    });
    console.error("[sceneEditor] Failed to load scene assets:", error);
  } finally {
    if (shouldShowLoading && isCurrent()) {
      setSceneAssetLoading(deps, false);
    }
  }
}

async function preloadFileReferences(
  deps,
  fileReferences,
  assetUse,
  { resources = {}, showLoading = false, reportProgress = showLoading } = {},
) {
  if (!Array.isArray(fileReferences) || fileReferences.length === 0) {
    return;
  }

  const cache = assetLoadCache;
  const isCurrent = createAssetLoadSessionGuard({
    projectService: deps.projectService,
    isCacheCurrent: () => cache === assetLoadCache,
  });
  const { appService } = deps;
  addNeededFiles(
    deps,
    assetUse,
    getUniqueFileIdsFromReferences(fileReferences),
  );
  const { missingFileReferences } = selectFileReferencesForAssetLoad(
    deps,
    fileReferences,
    resources,
  );
  const pendingFileIds = getUniqueFileIdsFromReferences(fileReferences).filter(
    (fileId) => cache.pendingFileLoads.has(fileId),
  );

  if (missingFileReferences.length === 0 && pendingFileIds.length === 0) {
    return;
  }

  const shouldShowLoading = showLoading && missingFileReferences.length > 0;
  const pendingLoadPromises = pendingFileIds
    .map((fileId) => cache.pendingFileLoads.get(fileId))
    .filter(Boolean);

  try {
    if (shouldShowLoading) {
      setSceneAssetLoading(deps, true);
    }

    if (missingFileReferences.length > 0) {
      await startMissingFileLoad(
        deps,
        missingFileReferences,
        resources,
        {
          source: "file-references",
        },
        reportProgress,
      );
    }

    if (pendingLoadPromises.length > 0) {
      await Promise.all(pendingLoadPromises);
    }
  } catch (error) {
    if (!isCurrent()) return;
    const copy = selectSceneEditorCopy(deps.i18n);
    appService?.showAlert({
      message: copy.failedLoadSceneAssets ?? "Failed to load some scene assets",
      title: copy.warningTitle ?? "Warning",
    });
    console.error(
      "[sceneEditor] Failed to load temporary scene assets:",
      error,
    );
  } finally {
    if (shouldShowLoading && isCurrent()) {
      setSceneAssetLoading(deps, false);
    }
  }
}

async function preloadDirectTransitionScenes(
  deps,
  projectData,
  sceneIds,
  assetUse,
) {
  const directTargets = Array.from(
    new Set(
      (sceneIds || []).flatMap((sceneId) =>
        extractTransitionTargetSceneIds(projectData, sceneId),
      ),
    ),
  );

  if (directTargets.length === 0) {
    return;
  }

  await loadAssetsForSceneIds(deps, projectData, directTargets, assetUse, {
    showLoading: false,
  });
}

async function preloadLayoutAssetsByIds(
  deps,
  projectData,
  layoutIds,
  assetUse,
) {
  const cache = assetLoadCache;
  const uniqueLayoutIds = Array.from(new Set(layoutIds || [])).filter(
    (layoutId) => Boolean(projectData?.resources?.layouts?.[layoutId]),
  );

  if (uniqueLayoutIds.length === 0) {
    return;
  }

  const fileReferences = extractFileIdsForLayouts(projectData, uniqueLayoutIds);
  addNeededFiles(
    deps,
    assetUse,
    getUniqueFileIdsFromReferences(fileReferences),
  );
  const { missingFileReferences } = selectFileReferencesForAssetLoad(
    deps,
    fileReferences,
    projectData.resources,
  );
  const pendingFileIds = getUniqueFileIdsFromReferences(fileReferences).filter(
    (fileId) => cache.pendingFileLoads.has(fileId),
  );

  if (missingFileReferences.length === 0 && pendingFileIds.length === 0) {
    return;
  }

  const pendingLoadPromises = pendingFileIds
    .map((fileId) => cache.pendingFileLoads.get(fileId))
    .filter(Boolean);
  if (missingFileReferences.length > 0) {
    await startMissingFileLoad(
      deps,
      missingFileReferences,
      projectData.resources,
      {
        source: "layout",
        layoutIds: uniqueLayoutIds,
      },
    );
  }

  if (pendingLoadPromises.length > 0) {
    await Promise.all(pendingLoadPromises);
  }
}

const createBeforeHandleActionsHook = (deps) => {
  const prepareActions = async (actions, eventContext, assetUse) => {
    const projectData = selectProjectDataWithCurrentAudioEffects(deps);
    const { eventData, preparedActions, resolvedActions } =
      await prepareRuntimeInteractionExecution({
        actions,
        eventContext,
        graphicsService: deps.graphicsService,
        canvasRoot: getCurrentCanvasRoot(deps.refs),
        resolveEventBindings,
      });
    const layoutIds = Array.from(
      new Set([
        ...extractLayoutIdsFromValue(resolvedActions, projectData),
        ...extractLayoutIdsFromValue(eventData, projectData),
      ]),
    );

    if (layoutIds.length > 0) {
      await preloadLayoutAssetsByIds(deps, projectData, layoutIds, assetUse);
    }

    const transitionSceneIds = Array.from(
      new Set([
        ...extractTransitionTargetSceneIdsFromActions(
          resolvedActions,
          projectData,
        ),
        ...extractTransitionTargetSceneIdsFromActions(eventData, projectData),
        ...extractSceneIdsFromValue(resolvedActions, projectData),
        ...extractSceneIdsFromValue(eventData, projectData),
      ]),
    );

    if (transitionSceneIds.length === 0) {
      return preparedActions;
    }

    await loadAssetsForSceneIds(
      deps,
      projectData,
      transitionSceneIds,
      assetUse,
      {
        showLoading: false,
      },
    );
    await preloadDirectTransitionScenes(
      deps,
      projectData,
      transitionSceneIds,
      assetUse,
    );
    return preparedActions;
  };

  return async (actions, eventContext) => {
    const cache = assetLoadCache;
    const assetUse = startAssetUse(deps);
    try {
      return await prepareActions(actions, eventContext, assetUse);
    } finally {
      // Only now, so a render that is under way does not end it.
      if (assetUse.fileIds.size > 0) {
        cache.playedAssetUses.push(assetUse);
      }
    }
  };
};

// The user plays the canvas by clicking or scrolling forward. That moves Route
// Engine on, outside any canvas render, into lines that keep their transitions,
// and it can fail there, for example on a loop between sections. The
// subscriptions handle the failure.
const createCanvasPlaybackErrorHandler = (deps) => {
  return (error) => {
    deps.subject.dispatch("sceneEditor.canvasPlaybackFailed", { error });
  };
};

// Route Engine leaves a line as soon as it enters it through these actions: a
// section transition or a story reset moves to another section, and a
// conditional or a random action does that or continues to the next line. The
// canvas shows one line, so the line it enters keeps none of them. Following
// them would show another line, and a transition loop in the story would stop
// the canvas. The full-screen preview still plays them.
const CANVAS_ENTRY_LINE_ROUTING_ACTION_TYPES = [
  "sectionTransition",
  "resetStoryAtSection",
  "conditional",
  "random",
];

// The entered line is the selected line, or the section's first line when the
// selected line is not in that section.
const stripCanvasEntryLineRouting = (projectData) => {
  const { story } = projectData;
  const scene = story.scenes?.[story.initialSceneId];
  const section = scene?.sections?.[scene.initialSectionId];
  const entryLine = section?.lines.find(
    (line) => line.id === section.initialLineId,
  );
  if (!entryLine?.actions) {
    return projectData;
  }

  for (const actionType of CANVAS_ENTRY_LINE_ROUTING_ACTION_TYPES) {
    delete entryLine.actions[actionType];
  }
  return projectData;
};

const stripSelectedLinePreviewAudioEffect = (
  projectData,
  { sceneId, sectionId, lineId },
) => {
  if (!sceneId || !sectionId || !lineId) {
    return projectData;
  }

  const selectedLine = projectData?.story?.scenes?.[sceneId]?.sections?.[
    sectionId
  ]?.lines?.find((line) => line?.id === lineId);
  const bgm = selectedLine?.actions?.bgm;
  const resourceId = bgm?.audioEffects?.resourceId;
  if (!resourceId) {
    return projectData;
  }

  const resource = projectData?.resources?.audioEffects?.[resourceId];
  if (resource?.type !== "update") {
    return projectData;
  }

  // Settle the line where its effect leaves it, without replaying the effect.
  const settledBgm = applyAudioEffectMixToBgm(
    bgm,
    getAudioEffectFinalMix(resource),
    { sounds: projectData.resources.sounds },
  );
  delete settledBgm.audioEffects;
  selectedLine.actions.bgm = settledBgm;
  return projectData;
};

const createProjectDataWithSelectedEntryPoint = (projectData, selection) => {
  const { sceneId, sectionId, lineId } = selection;
  const projectDataWithSelection = structuredClone(projectData);

  if (!sceneId || !projectDataWithSelection?.story?.scenes?.[sceneId]) {
    const sanitized = sanitizeProjectDataForRouteEngine(
      projectDataWithSelection,
    );
    return stripCanvasEntryLineRouting(sanitized.projectData);
  }

  projectDataWithSelection.story.initialSceneId = sceneId;
  const selectedScene = projectDataWithSelection.story.scenes[sceneId];

  if (sectionId && selectedScene.sections?.[sectionId]) {
    selectedScene.initialSectionId = sectionId;

    if (lineId) {
      selectedScene.sections[sectionId].initialLineId = lineId;
    }
  }

  const sanitized = sanitizeProjectDataForRouteEngine(
    stripSelectedLinePreviewAudioEffect(projectDataWithSelection, selection),
  );
  return stripCanvasEntryLineRouting(sanitized.projectData);
};

const createProjectDataWithAudioEffectHandoff = (
  projectData,
  { sceneId, sectionId, lineId },
  previousPresentationState,
) => {
  const selectedSection =
    projectData?.story?.scenes?.[sceneId]?.sections?.[sectionId];
  const selectedLineIndex = selectedSection?.lines?.findIndex(
    (line) => line?.id === lineId,
  );
  const selectedBgm = selectedSection?.lines?.[selectedLineIndex]?.actions?.bgm;
  const previousBgm = toPlainObject(previousPresentationState).bgm;
  const previousSounds = previousBgm?.sounds ?? [];
  const hasChannelTransition = (() => {
    const resourceId = selectedBgm?.audioEffects?.resourceId;
    return (
      projectData?.resources?.audioEffects?.[resourceId]?.type === "transition"
    );
  })();

  if (
    selectedLineIndex < 0 ||
    previousSounds.length === 0 ||
    !hasChannelTransition
  ) {
    return {
      projectData,
      shouldAdvanceToSelectedLine: false,
    };
  }

  const nextProjectData = structuredClone(projectData);
  const nextSection = nextProjectData.story.scenes[sceneId].sections[sectionId];
  const usedLineIds = new Set(nextSection.lines.map((line) => line.id));
  let handoffLineId = "__scene-editor-audio-effect-handoff__";
  let suffix = 2;
  while (usedLineIds.has(handoffLineId)) {
    handoffLineId = `__scene-editor-audio-effect-handoff-${suffix}__`;
    suffix += 1;
  }

  const handoffBgm = structuredClone(previousBgm);
  delete handoffBgm.audioEffects;
  nextSection.lines.splice(selectedLineIndex, 0, {
    id: handoffLineId,
    actions: {
      bgm: handoffBgm,
    },
  });
  nextSection.initialLineId = handoffLineId;

  return {
    projectData: nextProjectData,
    shouldAdvanceToSelectedLine: true,
  };
};

const initRouteEngineWithDiagnostics = (
  graphicsService,
  projectData,
  options = {},
) => {
  try {
    graphicsService.initRouteEngine(projectData, options);
  } catch (error) {
    console.error(
      "[sceneEditor] RouteEngine init failed",
      summarizeProjectDataForRouteEngine(projectData),
    );
    throw error;
  }
};

const toPlainObject = (value) => {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value
    : {};
};

// The unsaved presentation state of the open action, with its visual layouts
// built for the engine and the text styles they add.
const selectTemporaryPresentationState = (store) => {
  const temporaryState = store.selectTemporaryPresentationStateForEngine?.();
  return {
    presentationState: toPlainObject(temporaryState?.presentationState),
    textStyles: toPlainObject(temporaryState?.textStyles),
  };
};

const hasTemporaryPresentationState = (temporaryState) => {
  return Object.keys(temporaryState.presentationState).length > 0;
};

const createProjectDataWithTemporaryPresentationState = (
  projectData,
  { sceneId, sectionId, lineId },
  temporaryState,
) => {
  if (!hasTemporaryPresentationState(temporaryState)) {
    return projectData;
  }

  const { presentationState: temporaryPresentationState, textStyles } =
    temporaryState;
  const nextProjectData = structuredClone(projectData);
  const selectedSection =
    nextProjectData?.story?.scenes?.[sceneId]?.sections?.[sectionId];
  const selectedLine = selectedSection?.lines?.find(
    (line) => line?.id === lineId,
  );

  if (!selectedLine) {
    return projectData;
  }

  // The committed lines were normalized when the project data was built. The
  // preview is normalized the same way, so it draws what saving would draw.
  selectedLine.actions = {
    ...toPlainObject(selectedLine.actions),
    ...normalizeLineActions(temporaryPresentationState),
  };
  fillMissingDialogueContent(selectedSection.lines);
  Object.assign(nextProjectData.resources.textStyles, textStyles);

  return nextProjectData;
};

const prepareTemporaryPresentationProjectData = async (
  deps,
  projectData,
  selection,
  temporaryState,
  assetUse,
) => {
  if (!hasTemporaryPresentationState(temporaryState)) {
    return projectData;
  }

  await preloadFileReferences(
    deps,
    extractFileIdsForValue(projectData, temporaryState.presentationState),
    assetUse,
    {
      resources: projectData?.resources,
      showLoading: false,
    },
  );

  return stripSelectedLinePreviewAudioEffect(
    createProjectDataWithTemporaryPresentationState(
      projectData,
      selection,
      temporaryState,
    ),
    selection,
  );
};

// `assetUse` belongs to a caller that loaded the scene's files. Without it the
// scene is the one already loaded, and what that needs stays needed.
export const renderSceneEditorState = async (deps, payload = {}, assetUse) => {
  const { store, graphicsService, refs } = deps;
  const cache = assetLoadCache;
  if (!assetUse) {
    return await runWithCanvasAssetUse(
      deps,
      (ownAssetUse) => renderSceneEditorState(deps, payload, ownAssetUse),
      cache.canvasAssetUse?.fileIds,
    );
  }
  const isCurrent = createAssetLoadSessionGuard({
    projectService: deps.projectService,
    canvas: getCurrentCanvasRoot(refs),
    isCacheCurrent: () => cache === assetLoadCache,
  });
  if (isSceneEditorCanvasUnavailable(store)) {
    return;
  }
  const {
    preserveAnimationPlayback = false,
    skipAnimations = true,
    skipCanvasPaint = false,
    syncCommittedSectionChanges = false,
    reportProgress = false,
  } = payload;
  const perfEnabled = isDebugEnabled(SCENE_EDITOR_PERF_SCOPE);
  const timingEnabled = shouldMeasureSceneEditorTiming();
  const shouldMeasure = perfEnabled || timingEnabled;
  const renderStartedAt = shouldMeasure ? getDebugNow() : 0;
  const sceneId = store.selectSceneId();
  const sectionId = store.selectSelectedSectionId();
  const lineId = store.selectSelectedLineId();
  const projectDataProjectionStartedAt = shouldMeasure ? getDebugNow() : 0;
  const projectedProjectData = selectProjectDataWithCurrentAudioEffects(deps);
  // Route Engine cannot start a scene without a section.
  if (
    getRouteEngineSectionIds(projectedProjectData?.story?.scenes?.[sceneId])
      .length === 0
  ) {
    return;
  }
  const projectDataProjectionDurationMs = shouldMeasure
    ? getDebugDurationMs(projectDataProjectionStartedAt)
    : undefined;
  const projectDataSelectionStartedAt = shouldMeasure ? getDebugNow() : 0;
  const selection = {
    sceneId,
    sectionId,
    lineId,
  };
  const canvasAudioPreviewKey = createCanvasAudioPreviewKey(
    projectedProjectData,
    selection,
  );
  const shouldPreviewSelectedLineAudioEffect =
    canvasAudioPreviewKey !== undefined &&
    canvasAudioPreviewKey !== store.selectCanvasAudioPreviewKey?.();
  const projectData = createProjectDataWithSelectedEntryPoint(
    projectedProjectData,
    selection,
  );
  const projectDataSelectionDurationMs = shouldMeasure
    ? getDebugDurationMs(projectDataSelectionStartedAt)
    : undefined;
  const isMuted = store.selectIsMuted();
  const skipAudio = payload?.skipAudio === true || isMuted;
  const shouldRenderSelectedLineAudioEffect =
    shouldPreviewSelectedLineAudioEffect && !skipAudio;
  const backgroundTransformEditorOpen =
    store.selectIsBackgroundTransformEditorOpen?.() === true;
  // Read once, so the scene and the outline draw the same transform even when
  // a preview starts or ends during the render.
  const backgroundTransformEditor =
    store.selectCanvasBackgroundTransformEditor?.();
  graphicsService.setEngineAudioMuted?.(isMuted);
  graphicsService.setRuntimeInteractionsEnabled?.(
    !backgroundTransformEditorOpen,
  );

  const onRenderState = createRuntimeCurrentLineRenderStateHandler(deps);
  const previousPresentationState =
    store.selectPreviousPresentationState?.() ?? {};
  let audioEffectRenderState;
  const captureSuppressedAudioEffectRenderState = ({ renderState }) => {
    if (
      shouldRenderSelectedLineAudioEffect &&
      (renderState?.audioEffects?.length ?? 0) > 0
    ) {
      audioEffectRenderState = renderState;
    }
  };
  const initializeSelectedLineEngine = (engineProjectData) => {
    const handoffPreview = createProjectDataWithAudioEffectHandoff(
      engineProjectData,
      selection,
      previousPresentationState,
    );
    initRouteEngineWithDiagnostics(
      graphicsService,
      handoffPreview.projectData,
      {
        enableGlobalKeyboardBindings: false,
        audioEffectsMode: "snapshot",
        onSuppressedRenderState: captureSuppressedAudioEffectRenderState,
        suppressRenderEffects: true,
        onRenderState,
      },
    );
    if (handoffPreview.shouldAdvanceToSelectedLine) {
      graphicsService.engineHandleActions(
        {
          markLineCompleted: {},
          nextLine: {},
        },
        undefined,
        {
          suppressRenderEffects: true,
        },
      );
    }
  };
  const engineInitStartedAt = shouldMeasure ? getDebugNow() : 0;
  const playedAssetUses = [...cache.playedAssetUses];
  initializeSelectedLineEngine(projectData);
  const engineInitDurationMs = shouldMeasure
    ? getDebugDurationMs(engineInitStartedAt)
    : undefined;
  const presentationStateStartedAt = shouldMeasure ? getDebugNow() : 0;
  const presentationState = graphicsService.engineSelectPresentationState();
  store.setPresentationState({
    presentationState,
  });
  const presentationStateDurationMs = shouldMeasure
    ? getDebugDurationMs(presentationStateStartedAt)
    : undefined;
  if (syncCommittedSectionChanges) {
    await updateSceneEditorSectionChanges(deps);
  }
  const temporaryPresentationState = selectTemporaryPresentationState(store);
  const temporaryPresentationStateStartedAt = shouldMeasure ? getDebugNow() : 0;
  let renderProjectData = await prepareTemporaryPresentationProjectData(
    deps,
    projectData,
    selection,
    temporaryPresentationState,
    assetUse,
  );
  renderProjectData = createProjectDataWithBackgroundTransformEditor(
    renderProjectData,
    selection,
    backgroundTransformEditor,
  );

  if (renderProjectData !== projectData) {
    audioEffectRenderState = undefined;
    initializeSelectedLineEngine(renderProjectData);
  }
  const temporaryPresentationStateDurationMs = shouldMeasure
    ? getDebugDurationMs(temporaryPresentationStateStartedAt)
    : undefined;
  const renderStateSelectStartedAt = shouldMeasure ? getDebugNow() : 0;
  let currentRenderState =
    audioEffectRenderState ?? graphicsService.engineSelectRenderState();
  if (
    !shouldRenderSelectedLineAudioEffect &&
    (currentRenderState?.audioEffects?.length ?? 0) > 0
  ) {
    currentRenderState = {
      ...currentRenderState,
      audioEffects: [],
    };
  }
  const renderStateSummary = {
    elementCount: Array.isArray(currentRenderState?.elements)
      ? currentRenderState.elements.length
      : 0,
    animationCount: Array.isArray(currentRenderState?.animations)
      ? currentRenderState.animations.length
      : 0,
    audioCount: Array.isArray(currentRenderState?.audio)
      ? currentRenderState.audio.length
      : 0,
  };
  const renderStateSelectDurationMs = shouldMeasure
    ? getDebugDurationMs(renderStateSelectStartedAt)
    : undefined;
  if (!currentRenderState) {
    if (perfEnabled) {
      debugLog(SCENE_EDITOR_PERF_SCOPE, "render-state.missing-render-state", {
        durationMs: getDebugDurationMs(renderStartedAt),
        sceneId,
        sectionId,
        lineId,
      });
    }
    if (timingEnabled) {
      emitSceneEditorTiming("runtime.render-state.missing-render-state", {
        durationMs: getDebugDurationMs(renderStartedAt),
        sceneId,
        sectionId,
        lineId,
        projectDataProjectionDurationMs,
        projectDataSelectionDurationMs,
        engineInitDurationMs,
        renderStateSelectDurationMs,
        presentationStateDurationMs,
        temporaryPresentationStateDurationMs,
      });
    }
    return;
  }

  await preloadFileReferences(
    deps,
    extractFileIdsFromRenderState(currentRenderState),
    assetUse,
    {
      resources: renderProjectData?.resources,
      showLoading: false,
      reportProgress,
    },
  );

  if (!isCurrent()) return;
  if (reportProgress) setSceneLoadingProgress(deps, { stage: "paint" });
  const activeAudioFileIds = skipAudio
    ? []
    : (graphicsService.collectRenderStateAudioKeys?.(currentRenderState) ?? []);
  const audioLoadStartedAt = shouldMeasure ? getDebugNow() : 0;
  try {
    await graphicsService.ensureAudioAssetsLoaded(activeAudioFileIds);
  } catch (error) {
    // Asset preloading reports failures above; a warm-up retry must not block paint.
    console.error("[sceneEditor] Failed to warm up audio assets", error);
  }
  const audioLoadDurationMs = shouldMeasure
    ? getDebugDurationMs(audioLoadStartedAt)
    : undefined;

  let canvasPaintDurationMs = 0;
  // The render state the canvas drew, which the visuals' pictures are taken
  // from once the line is set up.
  let drawnRenderState;
  if (!skipCanvasPaint) {
    await graphicsService.warmRenderStateVideoAssets?.(currentRenderState);
    await attachGraphicsCanvasToMountedRoot(deps, 2);
    const canvasPaintStartedAt = shouldMeasure ? getDebugNow() : 0;
    if (backgroundTransformEditorOpen) {
      // The kept metrics set the transform's origin, so a previewed
      // transform's, which can have another scale, are not kept.
      const keepsMetrics =
        backgroundTransformEditor?.previewTransform === undefined;
      const canvasWidth =
        getBackgroundTransformEditorCanvasRoot(refs)?.getBoundingClientRect?.()
          .width;
      const canvasUnitsPerCssPixel =
        canvasWidth > 0 ? renderProjectData.screen.width / canvasWidth : 1;
      const backgroundTransformCanvasState =
        createBackgroundTransformEditorCanvasState({
          renderState: currentRenderState,
          graphicsService,
          editorState: backgroundTransformEditor,
          canvasUnitsPerCssPixel,
        });
      if (
        backgroundTransformEditor?.targetType ===
        ACTION_TRANSFORM_TARGET_TYPES.BACKGROUND
      ) {
        graphicsService.render(backgroundTransformCanvasState.renderState);
        if (keepsMetrics) {
          const renderedBounds = selectBackgroundTransformEditorRenderedBounds({
            graphicsService,
            editorState: backgroundTransformEditor,
            projectResolution: renderProjectData.screen,
          });
          store.setBackgroundTransformEditorSelectedElementMetrics?.({
            metrics: {
              ...backgroundTransformCanvasState.selectedElementMetrics,
              renderedBounds,
            },
          });
        }
      } else {
        if (keepsMetrics) {
          store.setBackgroundTransformEditorSelectedElementMetrics?.({
            metrics: backgroundTransformCanvasState.selectedElementMetrics,
          });
        }
        graphicsService.render(backgroundTransformCanvasState.renderState);
      }
    } else {
      graphicsService.engineRenderCurrentState({
        preserveAnimationPlayback,
        renderState: currentRenderState,
        skipAudio,
        skipAnimations,
      });
      if (!skipAudio) {
        store.setCanvasAudioPreviewKey?.({
          previewKey: canvasAudioPreviewKey,
        });
      }
    }
    if (shouldMeasure) {
      canvasPaintDurationMs = getDebugDurationMs(canvasPaintStartedAt);
    }
    if (!backgroundTransformEditorOpen) {
      drawnRenderState = currentRenderState;
    }
  }
  if (isCurrent()) keepCanvasAssetUse(deps, assetUse, playedAssetUses);

  const nextLineConfigStartedAt = shouldMeasure ? getDebugNow() : 0;
  graphicsService.engineHandleActions(
    {
      setNextLineConfig: {
        auto: {
          enabled: false,
        },
      },
    },
    undefined,
    {
      suppressRenderEffects: true,
    },
  );
  const nextLineConfigDurationMs = shouldMeasure
    ? getDebugDurationMs(nextLineConfigStartedAt)
    : undefined;

  if (perfEnabled) {
    debugLog(SCENE_EDITOR_PERF_SCOPE, "render-state.complete", {
      durationMs: getDebugDurationMs(renderStartedAt),
      sceneId,
      sectionId,
      lineId,
      skipAnimations,
      skipCanvasPaint,
      isMuted,
      projectDataProjectionDurationMs,
      projectDataSelectionDurationMs,
      engineInitDurationMs,
      renderStateSelectDurationMs,
      audioLoadDurationMs,
      canvasPaintDurationMs,
      nextLineConfigDurationMs,
      presentationStateDurationMs,
      temporaryPresentationStateDurationMs,
      elementCount: renderStateSummary.elementCount,
      animationCount: renderStateSummary.animationCount,
      audioCount: renderStateSummary.audioCount,
    });
  }
  if (timingEnabled) {
    emitSceneEditorTiming("runtime.render-state.complete", {
      durationMs: getDebugDurationMs(renderStartedAt),
      sceneId,
      sectionId,
      lineId,
      skipAnimations,
      skipCanvasPaint,
      isMuted,
      projectDataProjectionDurationMs,
      projectDataSelectionDurationMs,
      engineInitDurationMs,
      renderStateSelectDurationMs,
      audioLoadDurationMs,
      canvasPaintDurationMs,
      nextLineConfigDurationMs,
      presentationStateDurationMs,
      temporaryPresentationStateDurationMs,
      elementCount: renderStateSummary.elementCount,
      animationCount: renderStateSummary.animationCount,
      audioCount: renderStateSummary.audioCount,
    });
  }

  if (drawnRenderState) {
    await captureSceneEditorVisualSnapshots(deps, drawnRenderState);
  }
};

const findRenderElementById = (elements = [], elementId) => {
  for (const element of elements) {
    if (element.id === elementId) {
      return element;
    }
    const child = findRenderElementById(element.children, elementId);
    if (child) {
      return child;
    }
  }
  return undefined;
};

// Pictures of the line's visuals, each alone, for the visual panel. They are
// taken from the canvas as `renderState` was just drawn, by default as the
// engine last drew it, while the actions dialog is open. A visual drawn as it
// was when its picture was taken keeps that picture.
export const captureSceneEditorVisualSnapshots = async (deps, renderState) => {
  const { graphicsService, render, store } = deps;
  if (!store.selectShouldCaptureVisualSnapshots?.()) {
    return;
  }

  const drawnRenderState =
    renderState ?? graphicsService.engineSelectRenderState();

  const visualItems =
    store.selectEffectivePresentationState().visual?.items ?? [];
  const snapshots = store.selectVisualSnapshots();
  const nextSnapshots = {};
  for (const { id } of visualItems) {
    const elementId = `visual-${id}`;
    const element = findRenderElementById(
      drawnRenderState?.elements,
      elementId,
    );
    // A visual the canvas does not draw has no picture, which the panel
    // shows by its resource.
    if (!element) {
      nextSnapshots[id] =
        snapshots[id] && snapshots[id].url === undefined ? snapshots[id] : {};
      continue;
    }
    const key = JSON.stringify(element);
    if (snapshots[id]?.key === key) {
      nextSnapshots[id] = snapshots[id];
      continue;
    }
    let url;
    try {
      url = await captureGraphicsElementThumbnailImage(
        graphicsService,
        elementId,
      );
    } catch (error) {
      // The panel shows the visual by its resource.
      console.warn("[sceneEditor] A visual's picture could not be taken", {
        visualId: id,
        error,
      });
    }
    // Kept with its key, so that it is not taken again until it changes.
    nextSnapshots[id] = { key, url };
  }
  const changed =
    Object.keys(nextSnapshots).length !== Object.keys(snapshots).length ||
    Object.keys(nextSnapshots).some(
      (id) => nextSnapshots[id] !== snapshots[id],
    );
  if (!changed) {
    return;
  }

  store.setVisualSnapshots({ snapshots: nextSnapshots });
  render();
};

const getSceneSectionIds = (scene) => {
  const sectionIds = [];
  const seen = new Set();

  for (const section of scene?.sections || []) {
    if (!section?.id || seen.has(section.id)) {
      continue;
    }

    seen.add(section.id);
    sectionIds.push(section.id);
  }

  return sectionIds;
};

// `entryLineId` is the line a link into the scene asks for, such as a line
// that uses a resource. The `lineId` the editor keeps in the payload is the
// line it last had selected, and an entry does not go back to it.
export const resolveSceneEditorEntrySelection = (
  scene,
  { sectionId, entryLineId } = {},
) => {
  const sections = Array.isArray(scene?.sections) ? scene.sections : [];
  const selectedSection =
    sections.find((section) => section.id === sectionId) ||
    sections.find((section) => section.id === scene?.initialSectionId) ||
    sections[0];
  const lines = selectedSection?.lines ?? [];
  const selectedLine =
    lines.find((line) => line.id === entryLineId) ??
    lines.find((line) => line.id === selectedSection.initialLineId) ??
    lines[0];

  return {
    sectionId: selectedSection?.id,
    lineId: selectedLine?.id,
  };
};

export const updateSceneEditorSectionChanges = async (deps) => {
  const { store, graphicsService } = deps;
  // The changes come from the engine that renders the canvas.
  if (isSceneEditorCanvasUnavailable(store)) {
    return;
  }
  const timingStartedAt = getDebugNow();
  const selectedSectionId = store.selectSelectedSectionId();
  const sectionIds = getSceneSectionIds(store.selectScene?.());
  if (sectionIds.length === 0 && selectedSectionId) {
    sectionIds.push(selectedSectionId);
  }
  if (sectionIds.length === 0) {
    emitSceneEditorTiming("runtime.section-changes", {
      durationMs: getDebugDurationMs(timingStartedAt),
      selectedSectionId,
      sectionCount: 0,
    });
    return;
  }

  const changesBySectionId = {};
  let lineChangeCount = 0;
  for (const sectionId of sectionIds) {
    changesBySectionId[sectionId] =
      graphicsService.engineSelectSectionLineChanges({
        sectionId,
        includePresentationState: true,
      });
    lineChangeCount += Array.isArray(changesBySectionId[sectionId]?.lines)
      ? changesBySectionId[sectionId].lines.length
      : 0;
  }

  if (store.setSectionLineChangesBySectionId) {
    store.setSectionLineChangesBySectionId({ changesBySectionId });
    emitSceneEditorTiming("runtime.section-changes", {
      durationMs: getDebugDurationMs(timingStartedAt),
      selectedSectionId,
      sectionCount: sectionIds.length,
      lineChangeCount,
    });
    return;
  }

  store.setSectionLineChanges({
    changes: selectedSectionId ? changesBySectionId[selectedSectionId] : {},
  });
  emitSceneEditorTiming("runtime.section-changes", {
    durationMs: getDebugDurationMs(timingStartedAt),
    selectedSectionId,
    sectionCount: sectionIds.length,
    lineChangeCount,
  });
};

export const initializeSceneEditorPage = async (deps) => {
  const {
    refs,
    graphicsService,
    store,
    projectService,
    appService,
    render,
    subject,
    syncProjectState,
    // Whether another scene was asked for since. That request then puts its
    // scene in the store, and the page starts with the scene it finds there.
    isSceneReplaced = () => false,
  } = deps;
  setSceneLoadingProgress(deps, { stage: "repository" });
  await projectService.ensureRepository();

  const {
    s,
    sectionId: payloadSectionId,
    entryLineId,
  } = appService.getPayload();
  let sceneId = s;

  setSceneLoadingProgress(deps, { stage: "scenes" });
  try {
    await projectService.setActiveSceneId(sceneId);
  } catch (error) {
    if (!isSceneReplaced()) {
      throw error;
    }
  }

  syncProjectState(store, projectService);

  const isReplaced = isSceneReplaced();
  if (isReplaced) {
    sceneId = store.selectSceneId();
  } else {
    store.setSceneId({ sceneId });
  }

  const scene = isReplaced ? undefined : store.selectScene();
  if (scene?.sections?.length > 0) {
    const entrySelection = resolveSceneEditorEntrySelection(scene, {
      sectionId: payloadSectionId,
      entryLineId,
    });
    store.setSelectedSectionId({
      selectedSectionId: entrySelection.sectionId,
    });
    store.setSelectedLineId({ selectedLineId: entrySelection.lineId });
    const nextPayload = {
      ...appService.getPayload(),
      s: sceneId,
    };
    delete nextPayload.sceneId;
    delete nextPayload.entryLineId;
    if (entrySelection.sectionId) {
      nextPayload.sectionId = entrySelection.sectionId;
    } else {
      delete nextPayload.sectionId;
    }
    if (entrySelection.lineId) {
      nextPayload.lineId = entrySelection.lineId;
    } else {
      delete nextPayload.lineId;
    }
    appService.setPayload?.(nextPayload);
  } else if (scene?.sections?.length === 0) {
    store.setSelectedSectionId({ selectedSectionId: undefined });
    store.setSelectedLineId({ selectedLineId: undefined });
    const nextPayload = { ...appService.getPayload(), s: sceneId };
    delete nextPayload.sceneId;
    delete nextPayload.sectionId;
    delete nextPayload.lineId;
    delete nextPayload.entryLineId;
    appService.setPayload?.(nextPayload);
  }

  resetAssetLoadCache("initialize scene editor");
  const cache = assetLoadCache;
  const isCurrent = createAssetLoadSessionGuard({
    projectService: deps.projectService,
    isCacheCurrent: () => cache === assetLoadCache,
  });
  const assetUse = startAssetUse(deps);
  cache.canvasAssetUse = assetUse;
  setSceneAssetLoading(deps, false);

  const projectData = selectProjectDataWithCurrentAudioEffects(deps);
  const previewWidth = projectData?.screen?.width;
  const previewHeight = projectData?.screen?.height;

  const initialProjectData = createProjectDataWithSelectedEntryPoint(
    projectData,
    {
      sceneId,
      sectionId: store.selectSelectedSectionId(),
      lineId: store.selectSelectedLineId(),
    },
  );
  const initialSceneIds = extractInitialHybridSceneIds(projectData, sceneId);

  // Keep the loading overlay visible while mounting the real editor/canvas DOM.
  setSceneLoadingProgress(deps, { stage: "graphics" });
  const mountedCanvasRoot = await waitForMountedCanvasRoot(refs);
  if (!mountedCanvasRoot?.isConnected) {
    throw new Error("Scene editor canvas failed to mount");
  }
  subject.dispatch("sceneEditor.canvasMounted", {
    canvasRoot: mountedCanvasRoot,
  });

  await graphicsService.init({
    canvas: mountedCanvasRoot,
    beforeHandleActions: createBeforeHandleActionsHook(deps),
    onPlaybackError: createCanvasPlaybackErrorHandler(deps),
    freeUnusedPictures: true,
    width: previewWidth,
    height: previewHeight,
  });
  store.setCanvasAudioPreviewKey?.({ previewKey: undefined });

  await loadAssetsForSceneIds(deps, projectData, initialSceneIds, assetUse, {
    showLoading: false,
    reportProgress: true,
  });

  if (!isCurrent() || !mountedCanvasRoot.isConnected) return;
  void preloadDirectTransitionScenes(
    deps,
    initialProjectData,
    initialSceneIds,
    assetUse,
  );

  await renderSceneEditorState(
    deps,
    {
      skipAnimations: true,
      reportProgress: true,
    },
    assetUse,
  );
  setSceneLoadingProgress(deps, { stage: "scenes" });
  await updateSceneEditorSectionChanges(deps);
  if (!isSceneReplaced()) {
    setSceneEditorPageLoading(deps, false);
  }
  render();

  setTimeout(() => {
    if (isSceneEditorPreviewVisible(store)) {
      return;
    }

    subject.dispatch("sceneEditor.renderCanvas", {});
  }, 1000);
};

const restoreSceneEditorCanvas = async (deps) => {
  const { store, render, graphicsService, refs } = deps;
  const sceneId = store.selectSceneId();

  store.hidePreviewScene();
  render();
  if (isSceneEditorCanvasUnavailable(store)) {
    return;
  }

  resetAssetLoadCache("restore scene editor from preview");
  const cache = assetLoadCache;
  const isCurrent = createAssetLoadSessionGuard({
    projectService: deps.projectService,
    isCacheCurrent: () => cache === assetLoadCache,
  });
  const assetUse = startAssetUse(deps);
  cache.canvasAssetUse = assetUse;
  setSceneAssetLoading(deps, false);

  const projectData = selectProjectDataWithCurrentAudioEffects(deps);
  const previewWidth = projectData?.screen?.width;
  const previewHeight = projectData?.screen?.height;
  const mountedCanvasRoot = await waitForMountedCanvasRoot(refs);
  if (!mountedCanvasRoot?.isConnected) {
    throw new Error("Scene editor canvas failed to mount");
  }
  deps.subject.dispatch("sceneEditor.canvasMounted", {
    canvasRoot: mountedCanvasRoot,
  });
  await graphicsService.init({
    canvas: mountedCanvasRoot,
    beforeHandleActions: createBeforeHandleActionsHook(deps),
    onPlaybackError: createCanvasPlaybackErrorHandler(deps),
    freeUnusedPictures: true,
    width: previewWidth,
    height: previewHeight,
  });
  store.setCanvasAudioPreviewKey?.({ previewKey: undefined });

  const initialSceneIds = extractInitialHybridSceneIds(projectData, sceneId);

  await loadAssetsForSceneIds(deps, projectData, initialSceneIds, assetUse, {
    showLoading: false,
  });
  if (!isCurrent() || !mountedCanvasRoot.isConnected) return;
  void preloadDirectTransitionScenes(
    deps,
    projectData,
    initialSceneIds,
    assetUse,
  );

  // The editor's render starts the engine for the current selection. A render
  // queued while the assets loaded may already have painted that line's audio,
  // so the restore starts no engine of its own: a strict one would send the
  // audio's transition as an enter on a node that exists, and fail.
  await renderSceneEditorState(deps, {}, assetUse);
  // The line's presentation state may have changed while the canvas was
  // away, as when a visual's layout was edited. The panels show it.
  render();
};

// Closing the full-screen preview gives the canvas back to the scene editor.
// Nothing waits for that, so its failure is reported and alerted here.
export const restoreSceneEditorFromPreview = async (deps) => {
  try {
    await restoreSceneEditorCanvas(deps);
  } catch (error) {
    reportCanvasRenderFailure(deps, error, "sceneEditor.restoreFromPreview");
    alertCanvasRenderFailure(deps, error);
  }
};

export const renderSceneEditorCanvas = (deps, payload) =>
  runWithCanvasAssetUse(deps, (assetUse) =>
    loadAndRenderSceneEditorCanvas(deps, payload, assetUse),
  );

const loadAndRenderSceneEditorCanvas = async (deps, payload, assetUse) => {
  const { store, render } = deps;
  const timingEnabled = shouldMeasureSceneEditorTiming();
  const canvasStartedAt = timingEnabled ? getDebugNow() : 0;
  if (store.selectIsScenePageLoading()) {
    if (timingEnabled) {
      emitSceneEditorTiming("runtime.render-canvas.skipped", {
        durationMs: getDebugDurationMs(canvasStartedAt),
        reason: "scene-page-loading",
        skipRender: payload?.skipRender === true,
      });
    }
    return;
  }

  if (isSceneEditorPreviewVisible(store)) {
    if (timingEnabled) {
      emitSceneEditorTiming("runtime.render-canvas.skipped", {
        durationMs: getDebugDurationMs(canvasStartedAt),
        reason: "preview-visible",
        skipRender: payload?.skipRender === true,
      });
    }
    return;
  }

  if (isSceneEditorCanvasUnavailable(store)) {
    if (timingEnabled) {
      emitSceneEditorTiming("runtime.render-canvas.skipped", {
        durationMs: getDebugDurationMs(canvasStartedAt),
        reason: "canvas-unavailable",
        skipRender: payload?.skipRender === true,
      });
    }
    return;
  }

  const cache = assetLoadCache;
  const isCurrent = createAssetLoadSessionGuard({
    projectService: deps.projectService,
    isCacheCurrent: () => cache === assetLoadCache,
  });
  const backgroundTransformEditorOpen =
    store.selectIsBackgroundTransformEditorOpen?.() === true;
  const mountedCanvasRoot = getCurrentCanvasRoot(deps.refs, {
    preferTransformEditorCanvas: backgroundTransformEditorOpen,
  });
  if (!mountedCanvasRoot?.isConnected) {
    if (timingEnabled) {
      emitSceneEditorTiming("runtime.render-canvas.skipped", {
        durationMs: getDebugDurationMs(canvasStartedAt),
        reason: "missing-canvas-root",
        skipRender: payload?.skipRender === true,
      });
    }
    return;
  }

  const perfEnabled = isDebugEnabled(SCENE_EDITOR_PERF_SCOPE);
  const shouldMeasure = perfEnabled || timingEnabled;
  const renderStartedAt = shouldMeasure ? getDebugNow() : 0;
  const sceneId = store.selectSceneId();
  const sectionId = store.selectSelectedSectionId();
  const lineId = store.selectSelectedLineId();
  const projectDataStartedAt = shouldMeasure ? getDebugNow() : 0;
  const projectData = createProjectDataWithSelectedEntryPoint(
    selectProjectDataWithCurrentAudioEffects(deps),
    {
      sceneId,
      sectionId,
      lineId,
    },
  );
  const projectDataDurationMs = shouldMeasure
    ? getDebugDurationMs(projectDataStartedAt)
    : undefined;
  const sceneIdsToLoad = extractInitialHybridSceneIds(projectData, sceneId);
  const shouldSyncPresentationState =
    payload?.skipRender === true && payload?.syncPresentationState === true;
  const previousPresentationStateSnapshot = shouldSyncPresentationState
    ? getPresentationStateSnapshot(store)
    : undefined;

  const sceneAssetLoadStartedAt = shouldMeasure ? getDebugNow() : 0;
  await loadAssetsForSceneIds(deps, projectData, sceneIdsToLoad, assetUse, {
    showLoading: false,
  });
  // Leaving the page, or the project, while the assets load removes the
  // canvas, and the project may be closed by now.
  if (!mountedCanvasRoot.isConnected || !isCurrent()) {
    if (timingEnabled) {
      emitSceneEditorTiming("runtime.render-canvas.skipped", {
        durationMs: getDebugDurationMs(canvasStartedAt),
        reason: "canvas-removed-during-asset-load",
        skipRender: payload?.skipRender === true,
      });
    }
    return;
  }
  const sceneAssetLoadDurationMs = shouldMeasure
    ? getDebugDurationMs(sceneAssetLoadStartedAt)
    : undefined;
  void preloadDirectTransitionScenes(
    deps,
    projectData,
    sceneIdsToLoad,
    assetUse,
  );

  const renderSceneStateStartedAt = shouldMeasure ? getDebugNow() : 0;
  await renderSceneEditorState(
    deps,
    {
      ...payload,
      syncCommittedSectionChanges: true,
    },
    assetUse,
  );
  const renderSceneStateDurationMs = shouldMeasure
    ? getDebugDurationMs(renderSceneStateStartedAt)
    : undefined;

  let uiRenderDurationMs = 0;
  const shouldRenderUi =
    !payload?.skipRender ||
    (shouldSyncPresentationState &&
      previousPresentationStateSnapshot !==
        getPresentationStateSnapshot(store));
  if (shouldRenderUi) {
    const uiRenderStartedAt = shouldMeasure ? getDebugNow() : 0;
    render();
    if (shouldMeasure) {
      uiRenderDurationMs = getDebugDurationMs(uiRenderStartedAt);
    }
  }

  if (perfEnabled) {
    debugLog(SCENE_EDITOR_PERF_SCOPE, "render-canvas.complete", {
      durationMs: getDebugDurationMs(renderStartedAt),
      sceneId,
      sectionId,
      lineId,
      skipRender: payload?.skipRender === true,
      skipAnimations: payload?.skipAnimations ?? true,
      skipCanvasPaint: payload?.skipCanvasPaint === true,
      projectDataDurationMs,
      sceneAssetLoadDurationMs,
      renderSceneStateDurationMs,
      uiRenderDurationMs,
      sceneIdsToLoad,
    });
  }
  if (timingEnabled) {
    emitSceneEditorTiming("runtime.render-canvas.complete", {
      durationMs: getDebugDurationMs(renderStartedAt),
      sceneId,
      sectionId,
      lineId,
      skipRender: payload?.skipRender === true,
      skipAnimations: payload?.skipAnimations ?? true,
      skipCanvasPaint: payload?.skipCanvasPaint === true,
      syncPresentationState: payload?.syncPresentationState === true,
      shouldRenderUi,
      projectDataDurationMs,
      sceneAssetLoadDurationMs,
      renderSceneStateDurationMs,
      uiRenderDurationMs,
      sceneIdsToLoad,
    });
  }
};

const flattenRefs = (value) => {
  if (!value) {
    return [];
  }

  if (Array.isArray(value)) {
    return value.flatMap((item) => flattenRefs(item));
  }

  if (typeof value === "object") {
    return [value];
  }

  return [];
};

const getRefElements = (refs) => {
  return Object.values(refs || {}).flatMap((entry) => flattenRefs(entry));
};

const findRuntimeSectionIdForLine = (store, lineId) => {
  if (!lineId) {
    return undefined;
  }

  return store
    .selectScene()
    ?.sections?.find((section) =>
      section.lines?.some((line) => line.id === lineId),
    )?.id;
};

const getRuntimeLinesEditorRef = (refs, { sectionId, lineId } = {}) => {
  const refElements = getRefElements(refs).filter(
    (element) => element?.scrollLineIntoView || element?.getLines,
  );

  if (sectionId) {
    const sectionEditor = refElements.find(
      (element) => element?.dataset?.sectionId === sectionId,
    );
    if (sectionEditor) {
      return sectionEditor;
    }
  }

  if (lineId) {
    const lineEditor = refElements.find((element) => {
      const lines = element?.getLines?.() || element?.lines;
      return Array.isArray(lines)
        ? lines.some((line) => line?.id === lineId)
        : false;
    });
    if (lineEditor) {
      return lineEditor;
    }
  }

  return refs?.linesEditor || refElements[0];
};

const scrollRuntimeLineIntoView = (refs, { sectionId, lineId } = {}) => {
  if (!lineId) {
    return;
  }

  getRuntimeLinesEditorRef(refs, { sectionId, lineId })?.scrollLineIntoView?.({
    lineId,
  });
};

const syncRuntimeCurrentLineSelection = (deps, payload = {}) => {
  const { refs, store, render } = deps;
  const { sectionId, lineId } = payload;
  const selectedSectionId = store.selectSelectedSectionId();
  const selectedLineId = store.selectSelectedLineId();

  if (!lineId) {
    return false;
  }

  const nextSectionId = sectionId || findRuntimeSectionIdForLine(store, lineId);
  if (!nextSectionId) {
    return false;
  }

  if (lineId === selectedLineId && nextSectionId === selectedSectionId) {
    return false;
  }

  const nextSection = store
    .selectScene()
    ?.sections?.find((section) => section.id === nextSectionId);
  const hasLine = nextSection?.lines?.some((line) => line.id === lineId);
  if (!hasLine) {
    return false;
  }

  if (nextSectionId !== selectedSectionId) {
    store.setSelectedSectionId({ selectedSectionId: nextSectionId });
  }
  store.setSelectedLineId({ selectedLineId: lineId });
  render();
  scrollRuntimeLineIntoView(refs, { sectionId: nextSectionId, lineId });
  return true;
};

const createCanvasRuntimeLineSyncGate = (store) => {
  let intent;

  const getExpectedLineId = ({ direction, lineId }) => {
    if (direction === "previous") {
      return store.selectPreviousLineId({ lineId });
    }

    return store.selectNextLineId({ lineId });
  };

  return {
    mark: ({ direction } = {}) => {
      if (direction !== "next" && direction !== "previous") {
        intent = undefined;
        return;
      }

      const lineIdAtInput = store.selectSelectedLineId();
      const sectionIdAtInput = store.selectSelectedSectionId();
      const expectedLineId = getExpectedLineId({
        direction,
        lineId: lineIdAtInput,
      });

      if (
        !lineIdAtInput ||
        !expectedLineId ||
        expectedLineId === lineIdAtInput
      ) {
        intent = undefined;
        return;
      }

      intent = {
        expectedLineId,
        expiresAt: Date.now() + CANVAS_RUNTIME_LINE_SYNC_WINDOW_MS,
        lineIdAtInput,
        sectionIdAtInput,
      };
    },
    shouldAllow: (payload = {}) => {
      if (!intent) {
        return false;
      }

      if (Date.now() > intent.expiresAt) {
        intent = undefined;
        return false;
      }

      const selectedLineId = store.selectSelectedLineId();
      const selectedSectionId = store.selectSelectedSectionId();
      if (
        selectedLineId !== intent.lineIdAtInput ||
        selectedSectionId !== intent.sectionIdAtInput
      ) {
        intent = undefined;
        return false;
      }

      if (payload.sectionId && payload.sectionId !== intent.sectionIdAtInput) {
        return false;
      }

      return payload.lineId === intent.expectedLineId;
    },
    consume: () => {
      intent = undefined;
    },
  };
};

const getCanvasRuntimeLineSyncDirection = (event) => {
  if (event?.deltaY < 0) {
    return "previous";
  }

  if (event?.deltaY > 0) {
    return "next";
  }

  return undefined;
};

const primeCanvasPointerHoverForWheel = (event) => {
  const target = event?.target;
  if (!target || typeof target.dispatchEvent !== "function") {
    return false;
  }

  if (typeof PointerEvent !== "function" && typeof MouseEvent !== "function") {
    return false;
  }

  const PointerMoveEvent =
    typeof PointerEvent === "function" ? PointerEvent : MouseEvent;
  const pointerMoveEvent = new PointerMoveEvent("pointermove", {
    bubbles: true,
    button: 0,
    buttons: 0,
    cancelable: true,
    clientX: event.clientX,
    clientY: event.clientY,
    composed: true,
    pointerId: 1,
    pointerType: "mouse",
    screenX: event.screenX,
    screenY: event.screenY,
  });

  target.dispatchEvent(pointerMoveEvent);
  return true;
};

const handleCanvasWheelFocusBlur = (deps, event) => {
  const inputFocused = deps.appService?.isInputFocused?.() === true;
  primeCanvasPointerHoverForWheel(event);

  if (!inputFocused) {
    return;
  }

  setTimeout(() => {
    deps.appService.blurActiveElement?.();
  }, 0);
};

const handleCanvasRollbackWheelFallback = async (deps, payload = {}) => {
  const { refs, store, render } = deps;
  if (store.selectIsBackgroundTransformEditorOpen?.()) {
    return;
  }
  const { lineIdAtWheel } = payload;
  const currentLineId = store.selectSelectedLineId();

  if (!lineIdAtWheel || currentLineId !== lineIdAtWheel) {
    return;
  }

  const previousLineId = store.selectPreviousLineId({
    lineId: currentLineId,
  });
  if (!previousLineId) {
    return;
  }

  store.setSelectedLineId({ selectedLineId: previousLineId });
  render();
  scrollRuntimeLineIntoView(refs, {
    sectionId: store.selectSelectedSectionId(),
    lineId: previousLineId,
  });
  await renderSceneEditorState(deps, {
    skipAnimations: true,
  });
};

const hasSelectedLineScreenTransition = (store) => {
  const selectedLine = store.selectSelectedLine?.();
  const lineActions = normalizeLineActions(selectedLine?.actions ?? {});
  return !!lineActions?.screen?.animations?.resourceId;
};

const handleCanvasForwardNavigationFallback = async (deps, payload = {}) => {
  const { refs, store, render } = deps;
  if (store.selectIsBackgroundTransformEditorOpen?.()) {
    return;
  }
  const { lineIdAtInput } = payload;
  const currentLineId = store.selectSelectedLineId();

  if (!lineIdAtInput || currentLineId !== lineIdAtInput) {
    return;
  }

  if (!hasSelectedLineScreenTransition(store)) {
    return;
  }

  const nextLineId = store.selectNextLineId({
    lineId: currentLineId,
  });
  if (!nextLineId || nextLineId === currentLineId) {
    return;
  }

  store.setSelectedLineId({ selectedLineId: nextLineId });
  render();
  scrollRuntimeLineIntoView(refs, {
    sectionId: store.selectSelectedSectionId(),
    lineId: nextLineId,
  });
  await renderSceneEditorState(deps, {
    skipAnimations: true,
  });
};

// A canvas render that nothing waits for, such as a queued one, has no caller
// to receive its error.
const reportCanvasRenderFailure = (
  deps,
  error,
  operation = "sceneEditor.renderCanvas",
) => {
  console.error("[sceneEditor] Failed to render canvas", error);
  // A loop between the author's transitions is a story to fix, not a crash.
  if (isRoutingCycleError(error)) {
    return;
  }
  deps.appService.reportError(error, { operation });
};

// A transition loop and a computed variable that cannot be calculated are
// explained as the full-screen preview explains them.
const getCanvasRenderFailureMessage = (deps, error) => {
  const { i18n, projectService, store } = deps;
  const copy = selectSceneEditorCopy(i18n);
  if (isRoutingCycleError(error)) {
    const loopCopy = { ...ROUTING_CYCLE_FALLBACK_COPY, ...copy };
    return formatRoutingCycleMessage({
      message: loopCopy.transitionLoop,
      copy: loopCopy,
      // The canvas plays the project data the store builds.
      cycleLines: getRoutingCycleLines(error, store.selectProjectData()),
    });
  }
  const variableName = getComputedVariableErrorName(error, () =>
    projectService.getRepositoryState(),
  );
  if (variableName) {
    return copy.computedVariableFailed.replaceAll("{name}", () => variableName);
  }
  return withErrorDetails(
    copy.failedRenderCanvas ?? "Could not update the canvas.",
    error,
    copy.errorDetailsLabel ?? "Details:",
  );
};

const alertCanvasRenderFailure = (deps, error) => {
  const { appService, i18n } = deps;
  const copy = selectSceneEditorCopy(i18n);
  appService.showAlertWhenIdle({
    title: copy.errorTitle ?? "Error",
    message: getCanvasRenderFailureMessage(deps, error),
  });
};

export const mountSceneEditorSubscriptions = (deps) => {
  const { subject } = deps;
  // A render or canvas input still running when the page unmounts, for
  // example when the user leaves the project, can fail on the closed project.
  // The user is on another page by then, so the failure is not theirs to see.
  let mounted = true;
  // Edits keep re-rendering the canvas, so alert once until a render succeeds.
  let canvasFailureAlerted = false;
  const handleCanvasRenderFailure = (error) => {
    if (!mounted) {
      console.warn("[sceneEditor] Canvas render failed after leaving", error);
      return;
    }
    reportCanvasRenderFailure(deps, error);
    if (!canvasFailureAlerted) {
      canvasFailureAlerted = true;
      alertCanvasRenderFailure(deps, error);
    }
  };
  // A failed canvas interaction is followed by one rebuild of the canvas. If
  // the engine fails again after that with nobody having touched the canvas or
  // asked for a render, the story repeats it by itself, for example a line
  // whose next-line setting moves on to a looping line. Rebuilding again
  // would never end, so that failure is only reported.
  let canvasRebuiltAfterPlaybackFailure = false;
  const handleCanvasPlaybackFailure = (error) => {
    if (canvasRebuiltAfterPlaybackFailure) {
      reportCanvasRenderFailure(deps, error);
      return;
    }
    canvasRebuiltAfterPlaybackFailure = true;
    handleCanvasRenderFailure(error);
    // Route Engine keeps the work it could not finish and fails again on its
    // next action. Starting it again from the selected line leaves the canvas
    // working.
    subject.dispatch("sceneEditor.renderCanvas", {
      flush: true,
      rebuildAfterPlaybackFailure: true,
    });
  };
  // Tapping or scrolling the canvas can move to another line and render it.
  // Nothing waits for that render, so its failure is handled here.
  const runCanvasInputFallback = async (fallback, payload) => {
    try {
      await fallback(deps, payload);
    } catch (error) {
      handleCanvasRenderFailure(error);
    }
  };
  const canvasRuntimeLineSyncGate = createCanvasRuntimeLineSyncGate(deps.store);
  const queueRenderCanvas = createSceneEditorRenderQueue((payload) =>
    renderSceneEditorCanvas(deps, payload),
  );
  // The render still waiting out its debounce. A wait for the canvas cuts the
  // debounce short, so it runs this render instead of dropping it.
  let debouncedRenderPayload = NO_PENDING_CANVAS_RENDER;

  const streams = [
    subject.pipe(
      filter(({ action }) => action === "sceneEditor.renderCanvas"),
      tap(({ payload }) => {
        if (payload?.waitOnly !== true) {
          debouncedRenderPayload = payload;
          if (payload?.rebuildAfterPlaybackFailure !== true) {
            canvasRebuiltAfterPlaybackFailure = false;
          }
        }
        emitSceneEditorTiming("runtime.render-canvas.event", {
          phase: "received",
          skipRender: payload?.skipRender === true,
          skipAnimations: payload?.skipAnimations ?? true,
          skipCanvasPaint: payload?.skipCanvasPaint === true,
          syncPresentationState: payload?.syncPresentationState === true,
        });
      }),
      debounce(({ payload }) => {
        if (payload?.flush === true) {
          return of(undefined);
        }

        return timer(
          payload?.debounceMs ?? SCENE_EDITOR_CANVAS_RENDER_DEBOUNCE_MS,
        );
      }),
      tap(async ({ payload }) => {
        const queueStartedAt = getDebugNow();
        const completion = payload?.completion;
        const renderPayload =
          payload?.waitOnly === true ? debouncedRenderPayload : payload;
        debouncedRenderPayload = NO_PENDING_CANVAS_RENDER;

        try {
          if (renderPayload === NO_PENDING_CANVAS_RENDER) {
            await queueRenderCanvas.waitForIdle();
            completion?.resolve();
            return;
          }

          await queueRenderCanvas(toCanvasRenderPayload(renderPayload));
          emitSceneEditorTiming("runtime.render-canvas.event", {
            phase: "queued-complete",
            durationMs: getDebugDurationMs(queueStartedAt),
            skipRender: renderPayload?.skipRender === true,
            skipAnimations: renderPayload?.skipAnimations ?? true,
            skipCanvasPaint: renderPayload?.skipCanvasPaint === true,
            syncPresentationState:
              renderPayload?.syncPresentationState === true,
          });
          canvasFailureAlerted = false;
          completion?.resolve();
        } catch (error) {
          if (completion) {
            completion.reject(error);
            return;
          }

          handleCanvasRenderFailure(error);
        }
      }),
    ),
    subject.pipe(
      filter(({ action }) => action === "sceneEditor.canvasPlaybackFailed"),
      tap(({ payload }) => {
        handleCanvasPlaybackFailure(payload.error);
      }),
    ),
    subject.pipe(
      filter(({ action }) => action === "sceneEditor.canvasMounted"),
      switchMap(({ payload }) => {
        const canvasRoot = payload?.canvasRoot;
        if (!canvasRoot) {
          return EMPTY;
        }

        return merge(
          fromEvent(canvasRoot, "pointerdown", { capture: true }),
          fromEvent(canvasRoot, "click", { capture: true }),
          fromEvent(canvasRoot, "wheel", { capture: true, passive: true }),
        ).pipe(
          tap(() => {
            canvasRebuiltAfterPlaybackFailure = false;
          }),
        );
      }),
    ),
    subject.pipe(
      filter(
        ({ action }) => action === "sceneEditor.runtimeCurrentLineChanged",
      ),
      throttleTime(50, undefined, {
        leading: true,
        trailing: true,
      }),
      tap(({ payload }) => {
        if (!canvasRuntimeLineSyncGate.shouldAllow(payload)) {
          return;
        }

        if (syncRuntimeCurrentLineSelection(deps, payload)) {
          canvasRuntimeLineSyncGate.consume();
        }
      }),
    ),
    subject.pipe(
      filter(({ action }) => action === "sceneEditor.canvasMounted"),
      switchMap(({ payload }) => {
        const canvasRoot = payload?.canvasRoot;
        if (!canvasRoot) {
          return EMPTY;
        }

        return fromEvent(canvasRoot, "wheel", {
          capture: true,
          passive: true,
        }).pipe(
          tap((event) => {
            canvasRuntimeLineSyncGate.mark({
              direction: getCanvasRuntimeLineSyncDirection(event),
            });
            handleCanvasWheelFocusBlur(deps, event);
          }),
        );
      }),
    ),
    subject.pipe(
      filter(({ action }) => action === "sceneEditor.canvasMounted"),
      switchMap(({ payload }) => {
        const canvasRoot = payload?.canvasRoot;
        if (!canvasRoot) {
          return EMPTY;
        }

        // Arm before the renderer handles release, including when iOS omits
        // the compatibility click. Only a matching canvas press/release is an
        // activation; cancellation or release elsewhere ends the gesture.
        const pointerTarget = canvasRoot.ownerDocument ?? canvasRoot;
        return merge(
          fromEvent(canvasRoot, "pointerdown", { capture: true }).pipe(
            switchMap((press) => {
              if (press.isPrimary === false || press.button !== 0) {
                return EMPTY;
              }
              return merge(
                fromEvent(pointerTarget, "pointerup", { capture: true }),
                fromEvent(pointerTarget, "pointercancel", { capture: true }),
              ).pipe(
                filter((event) => event.pointerId === press.pointerId),
                take(1),
                filter(
                  (event) =>
                    event.type === "pointerup" &&
                    event.isPrimary !== false &&
                    event.button === 0 &&
                    event.composedPath().includes(canvasRoot),
                ),
              );
            }),
          ),
          fromEvent(canvasRoot, "click", { capture: true }).pipe(
            filter(
              (event) =>
                event.detail === 0 ||
                typeof globalThis.PointerEvent !== "function",
            ),
          ),
        ).pipe(
          tap(() => {
            canvasRuntimeLineSyncGate.mark({ direction: "next" });
          }),
          map(() => ({
            lineIdAtInput: deps.store.selectSelectedLineId(),
          })),
          debounceTime(140),
          tap(async (payload) => {
            await runCanvasInputFallback(
              handleCanvasForwardNavigationFallback,
              payload,
            );
          }),
        );
      }),
    ),
    subject.pipe(
      filter(({ action }) => action === "sceneEditor.canvasMounted"),
      switchMap(({ payload }) => {
        const canvasRoot = payload?.canvasRoot;
        if (!canvasRoot) {
          return EMPTY;
        }

        return fromEvent(canvasRoot, "wheel", {
          capture: true,
          passive: true,
        }).pipe(
          filter((event) => event?.deltaY > 0),
          map(() => ({
            lineIdAtInput: deps.store.selectSelectedLineId(),
          })),
          debounceTime(140),
          tap(async (payload) => {
            await runCanvasInputFallback(
              handleCanvasForwardNavigationFallback,
              payload,
            );
          }),
        );
      }),
    ),
    subject.pipe(
      filter(({ action }) => action === "sceneEditor.canvasMounted"),
      switchMap(({ payload }) => {
        const canvasRoot = payload?.canvasRoot;
        if (!canvasRoot) {
          return EMPTY;
        }

        return fromEvent(canvasRoot, "wheel", {
          capture: true,
          passive: true,
        }).pipe(
          filter((event) => event?.deltaY < 0),
          map(() => ({
            lineIdAtWheel: deps.store.selectSelectedLineId(),
          })),
          debounceTime(120),
          tap(async (payload) => {
            await runCanvasInputFallback(
              handleCanvasRollbackWheelFallback,
              payload,
            );
          }),
        );
      }),
    ),
  ];

  const active = streams.map((stream) => stream.subscribe());
  return () => {
    mounted = false;
    disposeSceneLoadingDetails(deps.store);
    active.forEach((subscription) => subscription?.unsubscribe?.());
  };
};

export const resetSceneEditorRuntime = async (deps) => {
  const { graphicsService, store } = deps;
  setSceneAssetLoading(deps, false);
  disposeSceneLoadingDetails(store);
  resetAssetLoadCache("scene editor unmount");
  // The next page may already have started its graphics.
  await graphicsService.destroy({ onlyIfDetached: true });
};
