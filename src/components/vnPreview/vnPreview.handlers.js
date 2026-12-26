import { runAsyncOperation } from "../../internal/asyncOperation.js";
import {
  getPreviewSignal,
  syncPreviewLoadingDetails,
  startPreviewStartup,
  cancelPreviewStartup,
} from "./support/vnPreviewStartup.js";
import { filter, tap } from "rxjs";
import { constructProjectData } from "../../internal/project/projection.js";
import {
  extractFileIdsForLayouts,
  extractSceneIdsFromValue,
  extractFileIdsForScenes,
  extractInitialHybridSceneIds,
  extractLayoutIdsFromValue,
  resolveEventBindings,
  extractTransitionTargetSceneIds,
  extractTransitionTargetSceneIdsFromActions,
} from "../../internal/project/layout.js";
import { prepareRuntimeInteractionExecution } from "../../internal/runtime/graphicsEngineRuntime.js";
import {
  collectPreviewLineTargets,
  collectPreviewMissingTargets,
  collectSceneIdsFromValue,
  collectSectionIdsFromValue,
  ensurePreviewProjectDataTargets,
  resolveSceneIdForSectionId,
  selectPreviewEntryLines,
  selectPreviewNextLine,
  withPreviewEntryPoint,
} from "./support/vnPreviewProjectData.js";
import { remapRotatedPreviewEventCoordinates } from "./support/vnPreviewPointerCoordinates.js";
import { selectSceneEditorCopy } from "../../internal/ui/sceneEditor/sceneEditorCopy.js";
import {
  getAssetLoadFailures,
  showAssetLoadFailures,
} from "../../internal/ui/assetLoadFeedback.js";
import { isFontAssetError } from "../../internal/fontAssetError.js";
import {
  formatRoutingCycleMessage,
  getRoutingCycleLines,
  isRoutingCycleError,
  ROUTING_CYCLE_FALLBACK_COPY,
} from "../../internal/routingCycleError.js";
import { withErrorDetails } from "../../internal/errorDetails.js";
import { isGraphicsUnavailableError } from "../../internal/graphicsErrors.js";
import {
  getComputedVariableErrorId,
  getComputedVariableErrorName,
} from "../../internal/computedVariableError.js";
import { loadPreviewStartupAssets } from "./support/vnPreviewAssets.js";
import {
  explainPreviewHold,
  syncPreviewHold,
} from "./support/vnPreviewHold.js";

const FORWARDED_PREVIEW_KEY_EVENT = "__rvnForwardedPreviewKeyEvent";
const PREVIEW_FORWARDED_KEYS = new Set(["Enter"]);
const PREVIEW_LEGACY_KEY_CODE_BY_KEY = new Map([["Enter", 13]]);
const PREVIEW_COORDINATE_EVENT_TYPES = [
  "pointerdown",
  "pointermove",
  "pointerup",
  "pointerover",
  "pointerout",
  "pointerleave",
  "pointercancel",
  "wheel",
];

const focusPreviewSurface = (refs) => {
  const previewSurface = refs?.previewSurface;
  if (!previewSurface?.focus) {
    return;
  }

  previewSurface.focus({ preventScroll: true });
  if (typeof requestAnimationFrame !== "function") {
    return;
  }

  requestAnimationFrame(() => {
    if (previewSurface.isConnected === false) {
      return;
    }

    previewSurface.focus({ preventScroll: true });
  });
};

const suppressPreviewKeyboardEvent = (event) => {
  event.preventDefault?.();
  event.stopPropagation?.();
  event.stopImmediatePropagation?.();
};

const isPreviewSurfaceEventTarget = (previewSurface, target) => {
  if (!previewSurface || !target) {
    return false;
  }

  if (target === previewSurface) {
    return true;
  }

  return typeof previewSurface.contains === "function"
    ? previewSurface.contains(target)
    : false;
};

const shouldForwardPreviewKeyEvent = (event, refs) => {
  const previewSurface = refs?.previewSurface;
  if (
    event?.[FORWARDED_PREVIEW_KEY_EVENT] === true ||
    event?.defaultPrevented ||
    !PREVIEW_FORWARDED_KEYS.has(event?.key) ||
    !previewSurface ||
    typeof previewSurface.dispatchEvent !== "function" ||
    typeof KeyboardEvent !== "function"
  ) {
    return false;
  }

  return !isPreviewSurfaceEventTarget(previewSurface, event.target);
};

const toPositiveInteger = (value) => {
  const numericValue = Number(value);
  return Number.isFinite(numericValue) && numericValue > 0
    ? Math.round(numericValue)
    : undefined;
};

const resolveForwardedPreviewLegacyKeyCode = (event) => {
  return (
    toPositiveInteger(event?.keyCode) ??
    toPositiveInteger(event?.which) ??
    toPositiveInteger(event?.charCode) ??
    PREVIEW_LEGACY_KEY_CODE_BY_KEY.get(event?.key) ??
    0
  );
};

const defineForwardedPreviewEventProperty = (event, key, value) => {
  try {
    Object.defineProperty(event, key, {
      configurable: true,
      enumerable: true,
      value,
    });
    return event[key] === value;
  } catch {
    return false;
  }
};

const applyForwardedPreviewKeyEventProperties = (forwardedEvent, event) => {
  const legacyKeyCode = resolveForwardedPreviewLegacyKeyCode(event);
  const properties = {
    [FORWARDED_PREVIEW_KEY_EVENT]: true,
    altKey: event.altKey === true,
    charCode: legacyKeyCode,
    code: event.code,
    ctrlKey: event.ctrlKey === true,
    key: event.key,
    keyCode: legacyKeyCode,
    metaKey: event.metaKey === true,
    repeat: event.repeat === true,
    shiftKey: event.shiftKey === true,
    which: legacyKeyCode,
  };
  let didSetLegacyProperties = true;

  Object.entries(properties).forEach(([key, value]) => {
    const didSet = defineForwardedPreviewEventProperty(
      forwardedEvent,
      key,
      value,
    );
    if (
      (key === "charCode" || key === "keyCode" || key === "which") &&
      !didSet
    ) {
      didSetLegacyProperties = false;
    }
  });

  return didSetLegacyProperties;
};

const createForwardedPreviewKeyEvent = (event) => {
  if (typeof KeyboardEvent !== "function") {
    return undefined;
  }

  const legacyKeyCode = resolveForwardedPreviewLegacyKeyCode(event);
  const forwardedEvent = new KeyboardEvent(event.type, {
    altKey: event.altKey === true,
    bubbles: true,
    cancelable: true,
    charCode: legacyKeyCode,
    code: event.code,
    composed: true,
    ctrlKey: event.ctrlKey === true,
    key: event.key,
    keyCode: legacyKeyCode,
    metaKey: event.metaKey === true,
    repeat: event.repeat === true,
    shiftKey: event.shiftKey === true,
    which: legacyKeyCode,
  });
  if (applyForwardedPreviewKeyEventProperties(forwardedEvent, event)) {
    return forwardedEvent;
  }

  if (typeof Event !== "function") {
    return undefined;
  }

  const fallbackEvent = new Event(event.type, {
    bubbles: true,
    cancelable: true,
    composed: true,
  });
  return applyForwardedPreviewKeyEventProperties(fallbackEvent, event)
    ? fallbackEvent
    : undefined;
};

const forwardPreviewKeyEvent = (event, refs) => {
  const previewSurface = refs?.previewSurface;
  const forwardedEvent = createForwardedPreviewKeyEvent(event);
  if (!previewSurface || !forwardedEvent) {
    return false;
  }

  focusPreviewSurface(refs);
  previewSurface.dispatchEvent(forwardedEvent);
  return true;
};

const waitForBrowserPaint = async () => {
  if (typeof requestAnimationFrame !== "function") {
    await new Promise((resolve) => setTimeout(resolve, 32));
    return;
  }

  await new Promise((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(resolve);
    });
  });
};

/**
 * Load assets (images and fonts) for rendering
 * @param {Object} deps - Component dependencies
 * @param {Array} fileReferences - File references with url and type to load
 * @returns {Promise<Object>} Loaded assets
 */
const loadAssets = async (deps, fileReferences) => {
  const { projectService, store } = deps;
  const signal = getPreviewSignal(store);
  signal?.throwIfAborted();
  const assets = {};
  const contents = [];
  let currentFileId;
  try {
    for (const fileObj of fileReferences) {
      const { url: fileId, type } = fileObj;
      currentFileId = fileId;
      const result = await projectService.getFileContent(fileId, {
        verifyImageIntegrity: true,
        signal,
      });
      signal?.throwIfAborted();
      contents.push(result);
      assets[fileId] = {
        url: result.url,
        buffer: result.buffer,
        type: type || result.type || "image/png",
        fontWeightDescriptor: fileObj.fontWeightDescriptor,
      };
    }
    return assets;
  } catch (error) {
    contents.forEach((content) => content.revoke?.());
    if (isFontAssetError(error)) throw error;
    const failure = new Error(`Unable to read asset ${currentFileId}.`, {
      cause: error,
    });
    failure.fileId = currentFileId;
    throw failure;
  }
};

const reportAssetFailure = (deps, error, projectData, options) => {
  if (error.reported) return;
  showAssetLoadFailures(
    deps,
    getAssetLoadFailures(error),
    projectData?.resources,
    options,
  );
  error.reported = true;
};

const resetAssetLoadCache = (store) => {
  store.resetAssetLoadCache();
};

const setAssetLoading = (deps, isLoading) => {
  const { store, render } = deps;
  if (getPreviewSignal(store)?.aborted) return;
  if (isLoading) store.setLoadingProgress({ stage: "loading" });
  store.setAssetLoading({ isLoading: isLoading });
  syncPreviewLoadingDetails(deps);
  render();
};

async function loadAssetsForSceneIds(
  deps,
  projectData,
  sceneIds,
  { showLoading = true } = {},
) {
  const { store } = deps;
  const allScenes = projectData?.story?.scenes || {};

  const uniqueSceneIds = Array.from(new Set(sceneIds || [])).filter(
    (sceneId) => !!allScenes[sceneId],
  );
  if (uniqueSceneIds.length === 0) {
    return;
  }

  const fileReferences = extractFileIdsForScenes(projectData, uniqueSceneIds);
  const missingFileReferences = fileReferences.filter((fileReference) => {
    const fileId = fileReference?.url;
    return fileId && !store.selectHasLoadedAssetFileId({ fileId });
  });
  const isAnySceneUntracked = uniqueSceneIds.some(
    (sceneId) => !store.selectHasLoadedAssetSceneId({ sceneId }),
  );

  if (missingFileReferences.length === 0 && !isAnySceneUntracked) {
    return;
  }

  const shouldShowLoading = showLoading && missingFileReferences.length > 0;

  try {
    if (shouldShowLoading) {
      setAssetLoading(deps, true);
    }

    if (missingFileReferences.length > 0) {
      const assets = await loadAssets(deps, missingFileReferences);
      const { graphicsService } = deps;
      await graphicsService.loadAssets(assets, {
        signal: getPreviewSignal(store),
      });
      getPreviewSignal(store)?.throwIfAborted();

      store.markAssetFileIdsLoaded({
        fileIds: Object.keys(assets),
      });
    }

    store.markAssetSceneIdsLoaded({
      sceneIds: uniqueSceneIds,
    });
  } catch (error) {
    if (getPreviewSignal(store)?.aborted) throw error;
    reportAssetFailure(deps, error, projectData);
    if (isFontAssetError(error)) throw error;
    console.error("[vnPreview] Failed to load scene assets:", error);
  } finally {
    if (shouldShowLoading) {
      setAssetLoading(deps, false);
    }
  }
}

const preloadDirectTransitionScenes = async (deps, projectData, sceneIds) => {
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

  await loadAssetsForSceneIds(deps, projectData, directTargets, {
    showLoading: false,
  });
};

const preloadLayoutAssetsByIds = async (deps, projectData, layoutIds) => {
  const { store } = deps;
  const uniqueLayoutIds = Array.from(new Set(layoutIds || [])).filter(
    (layoutId) => Boolean(projectData?.resources?.layouts?.[layoutId]),
  );

  if (uniqueLayoutIds.length === 0) {
    return;
  }

  const fileReferences = extractFileIdsForLayouts(projectData, uniqueLayoutIds);
  const missingFileReferences = fileReferences.filter((fileReference) => {
    const fileId = fileReference?.url;
    return fileId && !store.selectHasLoadedAssetFileId({ fileId });
  });

  if (missingFileReferences.length === 0) {
    return;
  }

  try {
    const assets = await loadAssets(deps, missingFileReferences);
    const { graphicsService } = deps;
    await graphicsService.loadAssets(assets, {
      signal: getPreviewSignal(store),
    });
    getPreviewSignal(store)?.throwIfAborted();

    store.markAssetFileIdsLoaded({ fileIds: Object.keys(assets) });
  } catch (error) {
    if (getPreviewSignal(store)?.aborted) throw error;
    reportAssetFailure(deps, error, projectData);
    throw error;
  }
};

const applyHydrationResult = (deps, runtime, hydrationResult) => {
  getPreviewSignal(deps.store)?.throwIfAborted();
  if (!hydrationResult?.didLoad) {
    return false;
  }

  runtime.projectData = hydrationResult.projectData;
  runtime.loadedSceneIds = new Set(hydrationResult.loadedSceneIds);
  deps.graphicsService.engineHandleActions(
    {
      updateProjectData: {
        projectData: runtime.projectData,
      },
    },
    undefined,
    {
      suppressRenderEffects: true,
    },
  );
  return true;
};

const runPreviewHydration = async (
  deps,
  {
    repository,
    runtime,
    sceneIds = [],
    sectionIds = [],
    initialSceneId,
    initialSectionId,
    initialLineId,
    showLoading = false,
  } = {},
) => {
  const { missingSceneIds, missingSectionIds } = collectPreviewMissingTargets({
    projectData: runtime.projectData,
    loadedSceneIds: Array.from(runtime.loadedSceneIds),
    sceneIds,
    sectionIds,
  });
  const hasMissingTargets =
    missingSceneIds.length > 0 || missingSectionIds.length > 0;

  if (!hasMissingTargets) {
    return {
      didLoad: false,
      projectData: runtime.projectData,
      loadedSceneIds: Array.from(runtime.loadedSceneIds),
      missingSceneIds,
      missingSectionIds,
    };
  }

  if (showLoading) {
    setAssetLoading(deps, true);
  }

  try {
    const hydrationResult = await runAsyncOperation(
      () =>
        ensurePreviewProjectDataTargets({
          repository,
          projectData: runtime.projectData,
          loadedSceneIds: Array.from(runtime.loadedSceneIds),
          sceneIds: missingSceneIds,
          sectionIds: missingSectionIds,
          initialSceneId,
          initialSectionId,
          initialLineId,
        }),
      { signal: getPreviewSignal(deps.store), label: "Prepare preview scenes" },
    );
    applyHydrationResult(deps, runtime, hydrationResult);
    return hydrationResult;
  } finally {
    if (showLoading) {
      setAssetLoading(deps, false);
    }
  }
};

// Each hydration reads the scenes loaded so far again together with the new
// ones and replaces the project data with the result. Two running at once
// would each start from the same scenes, and the one that ends last would
// drop what the other loaded, so they run one after another.
const hydratePreviewTargets = (deps, options = {}) => {
  const { runtime } = options;
  const hydration = runtime.hydrationQueue.then(() =>
    runPreviewHydration(deps, options),
  );
  runtime.hydrationQueue = hydration.catch(() => {});
  return hydration;
};

const selectTargetSceneIds = (runtime, { sceneIds = [], sectionIds = [] }) => {
  const targetSceneIds = new Set(sceneIds);
  sectionIds.forEach((sectionId) => {
    const sceneId = resolveSceneIdForSectionId(runtime.projectData, sectionId);
    if (sceneId) {
      targetSceneIds.add(sceneId);
    }
  });
  return Array.from(targetSceneIds).filter(
    (sceneId) => !!runtime.projectData?.story?.scenes?.[sceneId],
  );
};

// Scene pictures are loaded one request at a time, so that a request for a
// scene which is already being loaded waits for it instead of reading its
// files a second time.
const loadSceneAssets = (deps, runtime, sceneIds, options) => {
  const load = runtime.assetLoadQueue.then(async () => {
    await loadAssetsForSceneIds(deps, runtime.projectData, sceneIds, options);
    sceneIds.forEach((sceneId) => {
      // Before its lines are there a scene does not name its pictures yet.
      if (runtime.loadedSceneIds.has(sceneId)) {
        runtime.assetLoadedSceneIds.add(sceneId);
      }
    });
  });
  runtime.assetLoadQueue = load.catch(() => {});
  return load;
};

// False while the story could not enter one of these scenes or sections yet:
// its lines are not in the project data, or its pictures have not been
// loaded. What has been asked for once is not waited for again: a scene that
// is still empty then has no lines to wait for, and a picture that failed to
// load was reported.
const arePreviewTargetsReady = (runtime, { sceneIds, sectionIds }) => {
  const targets = {
    sceneIds: sceneIds.filter(
      (sceneId) => !runtime.requestedTargetIds.has(sceneId),
    ),
    sectionIds: sectionIds.filter(
      (sectionId) => !runtime.requestedTargetIds.has(sectionId),
    ),
  };
  const { missingSceneIds, missingSectionIds } = collectPreviewMissingTargets({
    projectData: runtime.projectData,
    loadedSceneIds: Array.from(runtime.loadedSceneIds),
    sceneIds: targets.sceneIds,
    sectionIds: targets.sectionIds,
  });
  if (missingSceneIds.length > 0 || missingSectionIds.length > 0) {
    return false;
  }

  return selectTargetSceneIds(runtime, targets).every((sceneId) =>
    runtime.assetLoadedSceneIds.has(sceneId),
  );
};

// Loads the lines and the pictures of the scenes and sections the story is
// about to be able to enter. A jump lands on a first line whose own actions
// may jump again at once, so the targets of those first lines are loaded too.
const loadPreviewTargets = async (
  deps,
  { repository, runtime, sceneIds = [], sectionIds = [], ...entryPoint } = {},
) => {
  const requestedSceneIds = new Set();
  const requestedSectionIds = new Set();
  let targets = { sceneIds, sectionIds };

  for (;;) {
    const nextSceneIds = targets.sceneIds.filter(
      (sceneId) => sceneId && !requestedSceneIds.has(sceneId),
    );
    const nextSectionIds = targets.sectionIds.filter(
      (sectionId) => sectionId && !requestedSectionIds.has(sectionId),
    );
    if (nextSceneIds.length === 0 && nextSectionIds.length === 0) {
      return;
    }

    nextSceneIds.forEach((sceneId) => requestedSceneIds.add(sceneId));
    nextSectionIds.forEach((sectionId) => requestedSectionIds.add(sectionId));
    const loadedTargets = {
      sceneIds: nextSceneIds,
      sectionIds: nextSectionIds,
    };
    await hydratePreviewTargets(deps, {
      repository,
      runtime,
      ...loadedTargets,
      ...entryPoint,
      showLoading: false,
    });
    await loadSceneAssets(
      deps,
      runtime,
      selectTargetSceneIds(runtime, loadedTargets),
      { showLoading: false },
    );
    getPreviewSignal(deps.store)?.throwIfAborted();
    [...nextSceneIds, ...nextSectionIds].forEach((targetId) =>
      runtime.requestedTargetIds.add(targetId),
    );
    targets = collectPreviewLineTargets(
      selectPreviewEntryLines(runtime.projectData, loadedTargets),
    );
  }
};

// The scenes and sections named by the line that advancing would enter.
const selectNextLineTargets = (runtime) => {
  const nextLine = selectPreviewNextLine(
    runtime.projectData,
    runtime.currentPointer,
  );
  return collectPreviewLineTargets(nextLine ? [nextLine] : []);
};

// Called when the story enters a line. Auto and Skip advance without passing
// through beforeHandleActions, so playback is held until the line after this
// one can be entered.
const holdPlaybackForNextLine = (deps, options) => {
  const { graphicsService } = deps;
  const { runtime } = options;
  const targets = selectNextLineTargets(runtime);
  if (arePreviewTargetsReady(runtime, targets)) {
    return;
  }

  runtime.playbackHoldCount += 1;
  graphicsService.setEnginePlaybackHeld(true);
  void loadPreviewTargets(deps, { ...options, ...targets })
    .catch((error) => {
      if (getPreviewSignal(deps.store)?.aborted) return;
      console.error("[vnPreview] Failed to load the next scene:", error);
    })
    .finally(() => {
      runtime.playbackHoldCount -= 1;
      if (runtime.playbackHoldCount > 0) return;
      if (getPreviewSignal(deps.store)?.aborted) return;
      graphicsService.setEnginePlaybackHeld(false);
    });
};

const selectCurrentPointerSnapshot = (systemState = {}) => {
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

const createSceneTargetPrefetcher = (
  deps,
  { repository, runtime, initialSceneId, initialSectionId, initialLineId } = {},
) => {
  const prefetchedSceneIds = new Set();
  let prefetchQueue = Promise.resolve();

  return (sceneId) => {
    if (!sceneId || prefetchedSceneIds.has(sceneId)) {
      return;
    }

    prefetchedSceneIds.add(sceneId);
    prefetchQueue = prefetchQueue
      .then(async () => {
        const transitionSceneIds = extractTransitionTargetSceneIds(
          runtime.projectData,
          sceneId,
        );

        if (transitionSceneIds.length === 0) {
          return;
        }

        await hydratePreviewTargets(deps, {
          repository,
          runtime,
          sceneIds: transitionSceneIds,
          sectionIds: [],
          initialSceneId,
          initialSectionId,
          initialLineId,
          showLoading: false,
        });
        await loadSceneAssets(deps, runtime, transitionSceneIds, {
          showLoading: false,
        });
        await preloadDirectTransitionScenes(
          deps,
          runtime.projectData,
          transitionSceneIds,
        );
      })
      .catch((error) => {
        prefetchedSceneIds.delete(sceneId);
        if (getPreviewSignal(deps.store)?.aborted) return;
        console.error("[vnPreview] Failed to prefetch scene targets:", error);
      });
  };
};

const createBeforeHandleActionsHook = (
  deps,
  { repository, runtime, sceneId, sectionId, lineId } = {},
) => {
  return async (actions, eventContext) => {
    deps.store.notePlaybackInteraction({
      submittedFormKey: actions?.submitForm?.formKey,
    });
    const { eventData, preparedActions, resolvedActions } =
      await runAsyncOperation(
        () =>
          prepareRuntimeInteractionExecution({
            actions,
            eventContext,
            graphicsService: deps.graphicsService,
            canvasRoot: deps.refs?.canvas,
            resolveEventBindings,
          }),
        {
          signal: getPreviewSignal(deps.store),
          label: "Prepare preview interaction",
        },
      );
    const referencedSceneIds = collectSceneIdsFromValue(
      resolvedActions,
      eventData,
    );
    const referencedSectionIds = collectSectionIdsFromValue(
      resolvedActions,
      eventData,
    );

    // The actions may advance the story, and the line they enter may jump at
    // once. The engine drops a jump into a scene whose lines it does not have,
    // and draws nothing for pictures that have not arrived, so both are
    // waited for here, before the engine is given the actions.
    const nextLineTargets = selectNextLineTargets(runtime);
    const targets = {
      sceneIds: [...referencedSceneIds, ...nextLineTargets.sceneIds],
      sectionIds: [...referencedSectionIds, ...nextLineTargets.sectionIds],
    };
    if (!arePreviewTargetsReady(runtime, targets)) {
      setAssetLoading(deps, true);
      try {
        await loadPreviewTargets(deps, {
          repository,
          runtime,
          ...targets,
          initialSceneId: sceneId,
          initialSectionId: sectionId,
          initialLineId: lineId,
        });
      } finally {
        setAssetLoading(deps, false);
      }
    }

    const layoutIds = Array.from(
      new Set([
        ...extractLayoutIdsFromValue(resolvedActions, runtime.projectData),
        ...extractLayoutIdsFromValue(eventData, runtime.projectData),
      ]),
    );
    if (layoutIds.length > 0) {
      await preloadLayoutAssetsByIds(deps, runtime.projectData, layoutIds);
    }

    const transitionSceneIds = Array.from(
      new Set([
        ...extractTransitionTargetSceneIdsFromActions(
          resolvedActions,
          runtime.projectData,
        ),
        ...extractTransitionTargetSceneIdsFromActions(
          eventData,
          runtime.projectData,
        ),
        ...extractSceneIdsFromValue(resolvedActions, runtime.projectData),
        ...extractSceneIdsFromValue(eventData, runtime.projectData),
      ]),
    );

    if (transitionSceneIds.length === 0) {
      getPreviewSignal(deps.store)?.throwIfAborted();
      return preparedActions;
    }

    await loadAssetsForSceneIds(deps, runtime.projectData, transitionSceneIds, {
      showLoading: false,
    });
    await preloadDirectTransitionScenes(
      deps,
      runtime.projectData,
      transitionSceneIds,
    );
    getPreviewSignal(deps.store)?.throwIfAborted();
    return preparedActions;
  };
};

export const handleBeforeMount = (deps) => {
  const {
    browserEventsClient,
    dispatchEvent,
    store,
    graphicsService,
    refs,
    subject,
    uiConfig,
  } = deps;
  store.setUiConfig({ uiConfig });
  store.setViewportSize({
    width: browserEventsClient.getViewportWidth(),
    height: browserEventsClient.getViewportHeight(),
  });
  function handleKeyDown(event) {
    if (event.key !== "Escape") {
      if (
        shouldForwardPreviewKeyEvent(event, refs) &&
        forwardPreviewKeyEvent(event, refs)
      ) {
        suppressPreviewKeyboardEvent(event);
      }
      return;
    }

    suppressPreviewKeyboardEvent(event);
    cancelPreviewStartup(store);
    dispatchEvent(new CustomEvent("close"));
  }

  function handleKeyUp(event) {
    if (!shouldForwardPreviewKeyEvent(event, refs)) {
      return;
    }

    if (forwardPreviewKeyEvent(event, refs)) {
      suppressPreviewKeyboardEvent(event);
    }
  }

  function handlePreviewCoordinateEvent(event) {
    if (!store.selectIsPreviewRotated()) {
      return;
    }

    const canvas = graphicsService.getCanvas?.();
    const canvasRect = canvas?.getBoundingClientRect?.();
    remapRotatedPreviewEventCoordinates(event, canvasRect);
  }

  const nativeBackSubscription = subject
    ?.pipe(
      filter(({ action }) => action === "app.nativeBack"),
      tap(({ payload }) => {
        payload?.handle?.();
        cancelPreviewStartup(store);
        dispatchEvent(new CustomEvent("close"));
      }),
    )
    .subscribe();

  window.addEventListener("keydown", handleKeyDown, true);
  window.addEventListener("keyup", handleKeyUp, true);
  PREVIEW_COORDINATE_EVENT_TYPES.forEach((eventType) => {
    window.addEventListener(eventType, handlePreviewCoordinateEvent, true);
  });

  return () => {
    cancelPreviewStartup(store);
    store.setAssetLoading({ isLoading: false });
    store.setPreviewReady({ isPreviewReady: false });
    resetAssetLoadCache(store);
    void graphicsService.destroy?.({ onlyIfDetached: true });
    nativeBackSubscription?.unsubscribe();
    window.removeEventListener("keydown", handleKeyDown, true);
    window.removeEventListener("keyup", handleKeyUp, true);
    PREVIEW_COORDINATE_EVENT_TYPES.forEach((eventType) => {
      window.removeEventListener(eventType, handlePreviewCoordinateEvent, true);
    });
  };
};

export const handleClosePreview = (
  { dispatchEvent, store },
  { _event: event },
) => {
  event.preventDefault();
  event.stopPropagation();
  cancelPreviewStartup(store);
  dispatchEvent(new CustomEvent("close"));
};

export const handleRotatePreview = (deps, payload) => {
  const { store, render, refs } = deps;
  const { _event: event } = payload;
  event.preventDefault();
  event.stopPropagation();
  store.togglePreviewRotation();
  render();
  focusPreviewSurface(refs);
};

// The buttons over the scene keep their clicks to themselves.
export const handlePreviewSurfaceClick = (deps) => {
  explainPreviewHold(deps);
};

export const handlePreviewSurfaceKeyDown = (deps, { _event: event }) => {
  // Enter on one of the buttons presses that button.
  if (event.key === "Enter" && event.target === event.currentTarget) {
    explainPreviewHold(deps);
  }
};

const closePreview = (deps, showFeedback) => {
  const { dispatchEvent, store, render } = deps;
  cancelPreviewStartup(store);
  store.setAssetLoading({ isLoading: false });
  store.setPreviewReady({ isPreviewReady: false });
  render();
  showFeedback();
  dispatchEvent(new CustomEvent("close"));
};

// `projectData` is what the engine was playing. It holds the lines of every
// scene the preview has loaded, which the project state on its own does not.
const getPreviewStoppedMessage = (
  { i18n, projectService },
  error,
  projectData,
) => {
  if (isRoutingCycleError(error)) {
    const copy = { ...ROUTING_CYCLE_FALLBACK_COPY, ...i18n?.vnPreview };
    return formatRoutingCycleMessage({
      message: copy.transitionLoop,
      copy,
      cycleLines: getRoutingCycleLines(error, projectData),
    });
  }
  const variableName = getComputedVariableErrorName(error, () =>
    projectService.getRepositoryState(),
  );
  if (variableName) {
    return (
      i18n?.vnPreview?.computedVariableFailed ??
      "Could not calculate computed variable “{name}”. Its formula may have produced the wrong type of value. Check the formula and the variables it uses in Variables."
    ).replaceAll("{name}", () => variableName);
  }
  return withErrorDetails(
    i18n?.vnPreview?.playbackFailed ??
      "Something went wrong while playing the preview.",
    error,
    selectSceneEditorCopy(i18n).errorDetailsLabel ?? "Details:",
  );
};

const showPreviewStoppedAlert = (deps, error, projectData) => {
  const { appService, i18n } = deps;
  appService.showAlert({
    title: i18n?.vnPreview?.stoppedTitle ?? "Preview stopped",
    message: getPreviewStoppedMessage(deps, error, projectData),
  });
};

const handlePlaybackError = (deps, error, runtime) => {
  const { store } = deps;
  if (getPreviewSignal(store)?.aborted) return;
  closePreview(deps, () =>
    showPreviewStoppedAlert(deps, error, runtime.projectData),
  );
};

export const handleAfterMount = async (deps) => {
  const { appService, i18n } = deps;
  const startup = startPreviewStartup(deps);
  // Filled in by the startup with what the engine is given to play.
  const preview = {};
  try {
    await initializePreview(deps, startup, preview);
  } catch (error) {
    if (startup.signal.aborted) return;
    console.error("[vnPreview] Failed to initialize preview", error);
    closePreview(deps, () => {
      if (isRoutingCycleError(error) || getComputedVariableErrorId(error)) {
        showPreviewStoppedAlert(deps, error, preview.runtime?.projectData);
      } else if (error?.name === "TimeoutError") {
        appService.showAlert({
          title: i18n?.resourcePages?.warningTitle ?? "Warning",
          message: startup.timeoutMessage(error),
        });
      } else if (!error?.reported && !isGraphicsUnavailableError(error)) {
        // A device without WebGL has already been told by the graphics
        // service.
        const copy = selectSceneEditorCopy(i18n);
        appService.showAlert({
          title: copy.errorTitle ?? "Error",
          message: withErrorDetails(
            copy.failedOpenPreview ?? "Failed to open preview",
            error,
            copy.errorDetailsLabel ?? "Details:",
          ),
        });
      }
    });
  }
};

const initializePreview = async (deps, startup, preview) => {
  const {
    dispatchEvent,
    projectService,
    graphicsService,
    refs,
    props: attrs,
    store,
  } = deps;
  focusPreviewSurface(refs);

  const repository = await startup.step("repository", () =>
    projectService.ensureRepository(),
  );
  const { canvas } = refs;
  graphicsService.setEngineAudioMuted?.(false);
  store.setPreviewReady({ isPreviewReady: false });

  const sceneId = attrs.sceneId;
  const sectionId = attrs.sectionId;
  const lineId = attrs.lineId;

  const state =
    typeof sceneId === "string" && sceneId.length > 0
      ? await startup.step("scenes", () =>
          repository.getContextState({
            sceneIds: [sceneId],
          }),
        )
      : projectService.getRepositoryState();

  const projectData = constructProjectData(state, {
    initialSceneId: sceneId,
  });

  let projectDataWithInitial = withPreviewEntryPoint(projectData, {
    sceneId,
    sectionId,
    lineId,
  });
  const initialSceneIds = extractInitialHybridSceneIds(
    projectDataWithInitial,
    sceneId,
  );
  let loadedSceneIds =
    typeof sceneId === "string" && sceneId.length > 0 ? [sceneId] : [];

  if (initialSceneIds.length > 0) {
    const hydrationResult = await startup.step("scenes", () =>
      ensurePreviewProjectDataTargets({
        repository,
        projectData: projectDataWithInitial,
        loadedSceneIds,
        sceneIds: initialSceneIds,
        sectionIds: [],
        initialSceneId: sceneId,
        initialSectionId: sectionId,
        initialLineId: lineId,
      }),
    );

    if (hydrationResult.didLoad) {
      projectDataWithInitial = hydrationResult.projectData;
      loadedSceneIds = hydrationResult.loadedSceneIds;
    }
  }

  const runtime = {
    projectData: projectDataWithInitial,
    loadedSceneIds: new Set(loadedSceneIds),
    // The scenes whose pictures have been asked for. The ones the story
    // starts with are loaded below, before the engine starts.
    assetLoadedSceneIds: new Set(loadedSceneIds),
    // The scenes and sections that a wait has asked for.
    requestedTargetIds: new Set(),
    hydrationQueue: Promise.resolve(),
    assetLoadQueue: Promise.resolve(),
    // Where the story is, as of the last state the engine drew.
    currentPointer: undefined,
    playbackHoldCount: 0,
  };
  preview.runtime = runtime;
  const beforeHandleActions = createBeforeHandleActionsHook(deps, {
    repository,
    runtime,
    sceneId,
    sectionId,
    lineId,
  });
  const scheduleSceneTargetPrefetch = createSceneTargetPrefetcher(deps, {
    repository,
    runtime,
    initialSceneId: sceneId,
    initialSectionId: sectionId,
    initialLineId: lineId,
  });
  let lastRenderedSceneId;
  let lastDispatchedLineKey;
  const previewWidth = projectDataWithInitial?.screen?.width;
  const previewHeight = projectDataWithInitial?.screen?.height;
  store.setProjectResolution({
    projectResolution: {
      width: previewWidth,
      height: previewHeight,
    },
  });
  deps.render();
  await startup.step("graphics", () =>
    graphicsService.init({
      signal: startup.signal,
      canvas: canvas,
      beforeHandleActions,
      onPlaybackError: (error) => handlePlaybackError(deps, error, runtime),
      width: previewWidth,
      height: previewHeight,
    }),
  );
  resetAssetLoadCache(store);
  store.setAssetLoading({ isLoading: false });

  setAssetLoading(deps, true);
  try {
    const fileIds = await loadPreviewStartupAssets(
      deps,
      [
        ...extractFileIdsForScenes(projectDataWithInitial, initialSceneIds),
        ...extractFileIdsForLayouts(
          projectDataWithInitial,
          Object.keys(projectDataWithInitial?.resources?.layouts ?? {}),
        ),
      ],
      {
        signal: startup.signal,
        onProgress: startup.progress,
        resources: projectDataWithInitial.resources,
      },
    );
    startup.signal.throwIfAborted();
    if (fileIds.length > 0) store.markAssetFileIdsLoaded({ fileIds });
    if (initialSceneIds.length > 0) {
      store.markAssetSceneIdsLoaded({ sceneIds: initialSceneIds });
    }
  } catch (error) {
    if (startup.signal.aborted || error.name === "TimeoutError") throw error;
    reportAssetFailure(deps, error, projectDataWithInitial, {
      previewBlocked: true,
    });
    throw error;
  } finally {
    if (!startup.signal.aborted) setAssetLoading(deps, false);
  }

  await startup.step("engine", () =>
    graphicsService.initRouteEngine(runtime.projectData, {
      handleEffects: true,
      onRenderState: ({ systemState }) => {
        const { currentPointer, currentPointerMode } =
          selectCurrentPointerSnapshot(systemState);
        const currentSectionId = currentPointer?.sectionId;
        const currentLineId = currentPointer?.lineId;
        const currentLineKey =
          currentSectionId && currentLineId
            ? `${currentSectionId}:${currentLineId}`
            : undefined;

        runtime.currentPointer = currentPointer;
        syncPreviewHold(deps, {
          projectData: runtime.projectData,
          systemState,
          pointer: currentPointer,
          pointerMode: currentPointerMode,
        });
        if (currentLineKey && currentLineKey !== lastDispatchedLineKey) {
          lastDispatchedLineKey = currentLineKey;
          holdPlaybackForNextLine(deps, {
            repository,
            runtime,
            initialSceneId: sceneId,
            initialSectionId: sectionId,
            initialLineId: lineId,
          });
          dispatchEvent(
            new CustomEvent("current-line-changed", {
              detail: {
                sectionId: currentSectionId,
                lineId: currentLineId,
              },
              bubbles: true,
              composed: true,
            }),
          );
        }

        const currentSceneId = resolveSceneIdForSectionId(
          runtime.projectData,
          currentSectionId,
        );

        if (!currentSceneId || currentSceneId === lastRenderedSceneId) {
          return;
        }

        lastRenderedSceneId = currentSceneId;
        scheduleSceneTargetPrefetch(currentSceneId);
      },
    }),
  );
  await startup.step("paint", waitForBrowserPaint);
  store.setPreviewReady({ isPreviewReady: true });
  syncPreviewLoadingDetails(deps);
  deps.render();
  void preloadDirectTransitionScenes(
    deps,
    runtime.projectData,
    initialSceneIds,
  ).catch((error) => {
    if (!startup.signal.aborted)
      console.error("[vnPreview] Failed to prefetch scene assets:", error);
  });
};
