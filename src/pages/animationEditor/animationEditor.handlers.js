import { auditTime, filter, tap } from "rxjs";
import { generateId } from "../../internal/id.js";
import { withErrorDetails } from "../../internal/errorDetails.js";
import { sanitizeArtifactFileName } from "../../internal/artifactFileName.js";
import {
  createAnimationEditorPayload,
  getAnimationEditorBackPath,
  resolveAnimationEditorPayload,
} from "../../internal/animationEditorRoute.js";
import {
  isEditableTransitionMaskKind,
  isTransitionMaskComplete,
  serializeTransitionMask,
} from "../../internal/animationMasks.js";
import { resolveResourceFileType } from "../../internal/resourceFileMetadata.js";
import { canAutoTweenProperty } from "../../internal/animationPlayback.js";
import { createFileExplorerKeyboardScopeHandlers } from "../../internal/ui/fileExplorerKeyboardScope.js";
import { mountMobileResourceWindowLayout } from "../../internal/ui/resourcePages/mobileResourcePage.js";
import { runResourcePageMutation } from "../../internal/ui/resourcePages/resourcePageErrors.js";
import {
  areEditHistoryValuesEqual,
  getEditHistoryChangeKey,
  getEditHistoryOwner,
} from "../../internal/editHistory.js";
import { resolveEditHistoryShortcut } from "../../internal/ui/editHistory.js";
import {
  addKeyframeDefaultValues,
  AUTO_TWEEN_DEFAULT_DURATION,
  AUTO_TWEEN_DEFAULT_EASING,
  TIMELINE_ZOOM_STEP,
} from "./animationEditor.constants.js";
import {
  clearScheduledAnimationEditorAutosave,
  scheduleAnimationEditorAutosave,
} from "./support/animationEditorAutosave.js";
import { animationCanvasDataUrlToBlob } from "./support/animationEditorCanvasExport.js";
import { selectAnimationEditorPageCopy } from "./support/animationEditorPageCopy.js";
import {
  getInlineStartX,
  getInlineEndX,
} from "../../internal/textDirection.js";

const normalizeTween = (properties = {}) => {
  return Object.fromEntries(
    Object.entries(properties).map(([property, config]) => {
      if (config?.auto) {
        return [
          property,
          {
            auto: {
              duration:
                Number(config.auto.duration) || AUTO_TWEEN_DEFAULT_DURATION,
              easing: config.auto.easing ?? AUTO_TWEEN_DEFAULT_EASING,
            },
          },
        ];
      }

      const normalizedConfig = {
        keyframes: (config?.keyframes ?? []).map((keyframe) => {
          const normalizedKeyframe = {
            duration: Number(keyframe.duration) || 0,
            value: Number(keyframe.value) || 0,
            easing: keyframe.easing ?? "linear",
            relative: keyframe.relative ?? false,
          };
          if (keyframe.startValue !== undefined && keyframe.startValue !== "") {
            normalizedKeyframe.startValue = Number(keyframe.startValue) || 0;
          }
          const delay = Math.max(0, Number(keyframe.delay) || 0);
          if (delay > 0) {
            normalizedKeyframe.delay = delay;
          }
          return normalizedKeyframe;
        }),
      };

      if (config?.initialValue !== undefined && config.initialValue !== "") {
        normalizedConfig.initialValue = Number(config.initialValue) || 0;
      }

      return [property, normalizedConfig];
    }),
  );
};

const getEditorPayload = (appService) => {
  return resolveAnimationEditorPayload(appService.getPayload() || {});
};

const DEFAULT_NEW_ANIMATION_NAME = "New Animation";
const DOUBLE_KEY_SHORTCUT_WINDOW_MS = 500;

const selectCopy = ({ i18n } = {}) => selectAnimationEditorPageCopy(i18n);

const getDefaultNewAnimationName = (copy = {}) => {
  return copy.newAnimationName ?? DEFAULT_NEW_ANIMATION_NAME;
};

const isSpaceKey = (event) => {
  return (
    event?.code === "Space" || event?.key === " " || event?.key === "Spacebar"
  );
};

const isTextEntryEvent = (event) => {
  const target = event?.composedPath?.()[0] ?? event?.target;
  if (target?.isContentEditable) {
    return true;
  }

  return ["INPUT", "SELECT", "TEXTAREA"].includes(target?.tagName);
};

// A focused button keeps Space to press itself.
const isFocusedControlEvent = (event) => {
  const target = event.composedPath?.()[0] ?? event.target;
  return Boolean(target?.closest?.('button, [role="button"]'));
};

// Space plays or stops the preview, as the Play button does. A text field,
// a focused button, or an open dialog keeps the key.
const isPreviewPlaybackShortcutEvent = (event) => {
  return (
    isSpaceKey(event) &&
    !event.isComposing &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    !isTextEntryEvent(event) &&
    !isFocusedControlEvent(event) &&
    !event.composedPath().some((node) => node.tagName === "DIALOG")
  );
};

const stopPreviewPlaybackIndicator = ({
  preservePlayhead = false,
  store,
} = {}) => {
  const frameId = store.selectPreviewPlaybackFrameId();
  if (frameId !== undefined) {
    globalThis.cancelAnimationFrame(frameId);
  }

  store.stopPreviewPlayback(preservePlayhead ? { preservePlayhead: true } : {});
};

const schedulePreviewPlaybackIndicatorFrame = ({
  graphicsService,
  render,
  store,
} = {}) => {
  const startedAtMs = store.selectPreviewPlaybackStartedAtMs();
  const durationMs = store.selectPreviewPlaybackDurationMs();

  if (startedAtMs === undefined || durationMs === undefined) {
    return;
  }

  const frameId = globalThis.requestAnimationFrame((timestamp) => {
    const elapsedMs = Math.max(0, timestamp - startedAtMs);
    const loopEnabled = store.selectPreviewLoopEnabled();
    const completedCycle = elapsedMs >= durationMs;
    const nextTimeMs = loopEnabled
      ? Math.round(elapsedMs % durationMs)
      : Math.min(durationMs, Math.round(elapsedMs));

    if (loopEnabled && completedCycle) {
      store.startPreviewPlayback({
        startedAtMs: timestamp - nextTimeMs,
        durationMs,
      });
    }

    graphicsService.setAnimationTime(nextTimeMs);
    store.setPreviewPlayhead({
      timeMs: nextTimeMs,
      visible: true,
    });

    if (!loopEnabled && completedCycle) {
      stopPreviewPlaybackIndicator({
        store,
      });
      render();
      return;
    }

    schedulePreviewPlaybackIndicatorFrame({
      graphicsService,
      render,
      store,
    });
    render();
  });

  store.setPreviewPlaybackFrameId({
    frameId,
  });
};

const invalidatePreview = ({ store } = {}) => {
  stopPreviewPlaybackIndicator({
    store,
  });
  store.bumpPreviewRenderVersion({});
};

const collectRuntimeMaskTextureIds = (mask = {}) => {
  if (Array.isArray(mask)) {
    return mask.flatMap(collectRuntimeMaskTextureIds);
  }

  if (!mask) {
    return [];
  }

  if (mask.kind === "single") {
    return mask.texture ? [mask.texture] : [];
  }

  if (mask.kind === "sequence") {
    return (mask.textures ?? []).filter(Boolean);
  }

  return (mask.items ?? []).map((item) => item?.texture).filter(Boolean);
};

const collectRuntimeElementTextureIds = (elements = []) => {
  const textureIds = [];

  for (const element of elements ?? []) {
    if (element?.type === "sprite" && element.src) {
      textureIds.push(element.src);
    }

    if (Array.isArray(element?.children)) {
      textureIds.push(...collectRuntimeElementTextureIds(element.children));
    }
  }

  return textureIds;
};

const collectRuntimeRenderStateTextureIds = (renderState = {}) => {
  return [
    ...collectRuntimeElementTextureIds(renderState.elements),
    ...(renderState.animations ?? []).flatMap((animation) =>
      collectRuntimeMaskTextureIds(animation.mask),
    ),
  ];
};

const ensurePreviewAssetsLoaded = async ({
  graphicsService,
  projectService,
  renderState,
} = {}) => {
  if (!graphicsService || !projectService || !renderState) {
    return renderState;
  }

  const renderStates = Array.isArray(renderState) ? renderState : [renderState];
  const textureIds = Array.from(
    new Set(renderStates.flatMap(collectRuntimeRenderStateTextureIds)),
  );

  if (textureIds.length === 0) {
    return renderState;
  }

  const repositoryState = projectService.getRepositoryState() ?? {};
  const imageItems = repositoryState.images?.items ?? {};
  const imageItemsByFileId = new Map(
    Object.values(imageItems)
      .filter((item) => item?.fileId)
      .map((item) => [item.fileId, item]),
  );
  const assets = {};

  for (const fileId of textureIds) {
    const fileResult = await projectService.getFileContent(fileId);
    const imageItem = imageItemsByFileId.get(fileId);
    assets[fileId] = {
      url: fileResult.url,
      type:
        resolveResourceFileType({
          item: imageItem,
          files: repositoryState.files,
        }) ?? "image/png",
    };
  }

  await graphicsService.loadAssets(assets);
  return renderState;
};

const renderPreviewAnimationState = async ({
  graphicsService,
  projectService,
  store,
  shouldContinue,
} = {}) => {
  if (!graphicsService) {
    return false;
  }

  const resetState = store.selectAnimationResetState();
  const renderState = store.selectAnimationRenderStateWithAnimations();
  await ensurePreviewAssetsLoaded({
    graphicsService,
    projectService,
    renderState: [resetState, renderState],
  });

  if (shouldContinue?.() === false) {
    return false;
  }

  await graphicsService.render(resetState);

  if (shouldContinue?.() === false) {
    return false;
  }

  await graphicsService.render(renderState);
  return true;
};

const clearPreviewCanvas = async ({ graphicsService } = {}) => {
  if (!graphicsService) {
    return;
  }

  graphicsService.setAnimationPlaybackMode("manual");
  graphicsService.setAnimationTime(0);
  await graphicsService.render({
    elements: [],
    animations: [],
  });
};

const waitForPreviewPaint = async () => {
  await new Promise((resolve) => {
    if (typeof globalThis.requestAnimationFrame === "function") {
      globalThis.requestAnimationFrame(() => {
        globalThis.setTimeout(resolve, 0);
      });
      return;
    }

    globalThis.setTimeout(resolve, 0);
  });
};

const {
  focusKeyboardScope: focusImageSelectorKeyboardScope,
  handleKeyboardScopeClick: handleImageSelectorKeyboardScopeClick,
  handleKeyboardScopeKeyDown: handleImageSelectorKeyboardScopeKeyDown,
} = createFileExplorerKeyboardScopeHandlers({
  fileExplorerRefName: "imageSelectorFileExplorer",
  keyboardScopeRefName: "imageSelectorKeyboardScope",
});

const preparePreviewPlaybackAtStart = async ({
  graphicsService,
  projectService,
  startTimeMs = 0,
  store,
  shouldContinue,
} = {}) => {
  if (!graphicsService) {
    return false;
  }

  stopPreviewPlaybackIndicator({
    preservePlayhead: true,
    store,
  });
  graphicsService.setAnimationPlaybackMode("manual");
  graphicsService.setAnimationTime(startTimeMs);
  const rendered = await renderPreviewAnimationState({
    graphicsService,
    projectService,
    store,
    shouldContinue,
  });
  if (!rendered) {
    return false;
  }

  if (shouldContinue?.() === false) {
    return false;
  }

  graphicsService.setAnimationTime(startTimeMs);
  store.setPreviewPlaybackMode({
    mode: "manual",
  });
  store.markPreviewPrepared({});
  return true;
};

const ensureManualPreviewAtTime = async ({
  graphicsService,
  projectService,
  store,
  timeMs,
} = {}) => {
  if (!graphicsService || timeMs === undefined) {
    return;
  }

  const durationMs = store.selectPreviewDurationMs();
  const runtimeTimeMs =
    durationMs > 0 && timeMs >= durationMs
      ? Math.max(0, durationMs - 1)
      : timeMs;

  const needsPreparation =
    store.selectPreviewPlaybackMode() !== "manual" ||
    store.selectPreviewPreparedVersion() !== store.selectPreviewRenderVersion();

  if (needsPreparation) {
    stopPreviewPlaybackIndicator({
      preservePlayhead: true,
      store,
    });
    graphicsService.setAnimationPlaybackMode("manual");
    graphicsService.setAnimationTime(runtimeTimeMs);
    await renderPreviewAnimationState({
      graphicsService,
      projectService,
      store,
    });
    store.setPreviewPlaybackMode({
      mode: "manual",
    });
    store.markPreviewPrepared({});
  }

  graphicsService.setAnimationTime(runtimeTimeMs);
  return needsPreparation;
};

const renderPreviewForThumbnailCapture = async ({
  graphicsService,
  projectService,
  resetCanvas = false,
  store,
} = {}) => {
  if (!graphicsService) {
    return;
  }

  const captureTimeMs = store.selectPreviewPlayheadVisible()
    ? (store.selectPreviewPlayheadTimeMs() ?? 0)
    : 0;

  if (resetCanvas) {
    await clearPreviewCanvas({
      graphicsService,
    });
  }

  await ensureManualPreviewAtTime({
    graphicsService,
    projectService,
    store,
    timeMs: captureTimeMs,
  });
};

const getAnimationItem = ({ repositoryState, animationId } = {}) => {
  const item = repositoryState?.animations?.items?.[animationId];
  return item?.type === "animation" ? item : undefined;
};

const serializeTransitionMasksForPersistence = (masks = []) => {
  const serializedMasks = masks
    .map((mask) => {
      return isEditableTransitionMaskKind(mask.kind)
        ? serializeTransitionMask(mask)
        : structuredClone(mask);
    })
    .filter(Boolean);

  if (serializedMasks.length === 0) {
    return undefined;
  }

  return serializedMasks.length === 1 ? serializedMasks[0] : serializedMasks;
};

const createAnimationPersistSnapshot = ({ copy, store } = {}) => {
  const dialogType = store.selectDialogType();
  let animationData;

  if (dialogType === "transition") {
    const prevTween = normalizeTween(store.selectProperties({ side: "prev" }));
    const nextTween = normalizeTween(store.selectProperties({ side: "next" }));
    const transitionMask = serializeTransitionMasksForPersistence(
      store.selectTransitionMasks(),
    );

    animationData = {
      type: "transition",
    };

    if (Object.keys(prevTween).length > 0) {
      animationData.prev = {
        tween: prevTween,
      };
    }

    if (Object.keys(nextTween).length > 0) {
      animationData.next = {
        tween: nextTween,
      };
    }

    if (transitionMask) {
      animationData.mask = transitionMask;
    }
  } else {
    animationData = {
      type: "update",
      tween: normalizeTween(store.selectProperties({ side: "update" })),
    };
  }

  return {
    editMode: store.selectEditMode(),
    editItemId: store.selectEditItemId(),
    targetGroupId: store.selectTargetGroupId(),
    name:
      store.selectAnimationName().trim() || getDefaultNewAnimationName(copy),
    description: store.selectAnimationDescription(),
    animationData,
    cameraTracks: store.selectCameraTracks(),
    preview: store.selectPreviewData(),
  };
};

// Saves the snapshot. The preview images go with it only when they differ
// from what is saved, so an animation is not rewritten with the same ones.
const persistEditorSnapshot = async ({ deps, snapshot } = {}) => {
  const { appService, projectService, render, store } = deps;
  const copy = selectCopy(deps);
  let savedAnimationId = snapshot.editItemId;
  let mutationAttempt;
  const data = {
    name: snapshot.name,
    description: snapshot.description,
    animation: snapshot.animationData,
  };
  // An animation that never had camera tracks has no list to save. A saved
  // change cannot hold undefined, so the field is left out rather than set.
  // Removing the tracks of a saved animation saves an empty list instead.
  if (snapshot.cameraTracks !== undefined) {
    data.cameraTracks = snapshot.cameraTracks;
  }
  if (
    !areEditHistoryValuesEqual(
      snapshot.preview,
      store.selectAutosavePersistedPreview(),
    )
  ) {
    data.preview = snapshot.preview;
  }

  if (snapshot.editMode && savedAnimationId) {
    mutationAttempt = await runResourcePageMutation({
      appService,
      fallbackMessage:
        copy.failedUpdateAnimation ?? "Failed to update animation.",
      action: () =>
        projectService.updateAnimation({
          animationId: savedAnimationId,
          data,
        }),
    });
  } else {
    savedAnimationId = generateId();
    data.type = "animation";
    mutationAttempt = await runResourcePageMutation({
      appService,
      fallbackMessage:
        copy.failedCreateAnimation ?? "Failed to create animation.",
      action: () =>
        projectService.createAnimation({
          animationId: savedAnimationId,
          data,
          parentId: snapshot.targetGroupId,
          position: "last",
        }),
    });
  }

  if (!mutationAttempt.ok) {
    return mutationAttempt;
  }
  store.setAutosavePersistedPreview({ preview: snapshot.preview });

  if (!snapshot.editMode) {
    store.markAnimationPersisted({
      animationId: savedAnimationId,
    });
    appService.setPayload(
      createAnimationEditorPayload({
        payload: appService.getPayload() || {},
        animationId: savedAnimationId,
      }),
    );
  }

  store.setItems({
    data: projectService.getRepositoryState()?.animations,
  });
  store.setSelectedItemId({
    itemId: savedAnimationId,
  });
  render();

  return {
    ok: true,
  };
};

// What undo compares: the animation as autosave saves it, without the
// preview images, which are not part of the history.
const createAnimationEditFingerprint = (snapshot) => {
  return JSON.stringify({
    name: snapshot.name,
    description: snapshot.description,
    animation: snapshot.animationData,
    cameraTracks: snapshot.cameraTracks,
  });
};

// What autosave compares with what is saved: the animation and its preview
// images. A new animation is created by its first edit, which takes its
// preview images along, so a picked image alone creates nothing.
const createAnimationPersistFingerprint = (snapshot) => {
  return JSON.stringify({
    edit: createAnimationEditFingerprint(snapshot),
    preview: snapshot.editMode ? snapshot.preview : undefined,
  });
};

const createAnimationClipboardItem = ({ copy, store } = {}) => {
  const snapshot = createAnimationPersistSnapshot({ copy, store });
  const item = structuredClone(store.selectEditItemData() ?? {});
  item.type = "animation";

  if (snapshot.editItemId) {
    item.id = snapshot.editItemId;
  }

  item.name = snapshot.name;
  item.description = snapshot.description;
  item.animation = snapshot.animationData;
  item.cameraTracks = snapshot.cameraTracks;
  return item;
};

const getAnimationVideoFileConfig = ({ blob, name } = {}) => {
  const mp4 = blob.type.startsWith("video/mp4");
  const extension = mp4 ? "mp4" : "webm";
  const fileName = sanitizeArtifactFileName(name, {
    fallback: "animation",
  });

  return {
    fileName: `${fileName}.${extension}`,
    filter: {
      name: mp4 ? "MP4 Video" : "WebM Video",
      extensions: [extension],
    },
  };
};

const waitForAutosaveIdle = async ({ store } = {}) => {
  while (store.selectAutosaveInFlight()) {
    await new Promise((resolve) => {
      globalThis.setTimeout(resolve, 10);
    });
  }
};

const scheduleQueuedAutosave = ({ deps } = {}) => {
  const { store } = deps;
  return scheduleAnimationEditorAutosave(store, () =>
    flushQueuedAutosave({
      deps,
    }),
  );
};

const flushQueuedAutosave = async ({ deps, force = false } = {}) => {
  const { store } = deps;
  let didPersistFail = false;
  clearScheduledAnimationEditorAutosave(store);

  if (store.selectAutosaveInFlight()) {
    if (!force) {
      return {
        ok: true,
        deferred: true,
      };
    }

    await waitForAutosaveIdle({ store });
    return flushQueuedAutosave({ deps, force });
  }

  if (store.selectAutosavePersistedVersion() >= store.selectAutosaveVersion()) {
    return {
      ok: true,
    };
  }

  store.setAutosaveInFlight({
    inFlight: true,
  });

  try {
    do {
      const version = store.selectAutosaveVersion();
      const snapshot = createAnimationPersistSnapshot({
        copy: selectCopy(deps),
        store,
      });
      const fingerprint = createAnimationPersistFingerprint(snapshot);

      if (fingerprint === store.selectAutosavePersistedFingerprint()) {
        store.markAutosavePersisted({ version, fingerprint });
        store.setAutosavePendingSinceAt({ timestamp: undefined });
        continue;
      }

      store.setLastAutosaveFlushStartedAt({
        timestamp: globalThis.performance?.now?.() ?? Date.now(),
      });
      store.setAutosavePendingSinceAt({ timestamp: undefined });
      const mutationAttempt = await persistEditorSnapshot({
        deps,
        snapshot,
      });

      if (!mutationAttempt.ok) {
        didPersistFail = true;
        store.setAutosavePendingSinceAt({
          timestamp: globalThis.performance?.now?.() ?? Date.now(),
        });
        return mutationAttempt;
      }

      // A new animation is saved now, so its preview images count from here.
      store.markAutosavePersisted({
        version,
        fingerprint: createAnimationPersistFingerprint({
          ...snapshot,
          editMode: true,
        }),
      });
    } while (
      force &&
      store.selectAutosavePersistedVersion() < store.selectAutosaveVersion()
    );

    return {
      ok: true,
    };
  } finally {
    store.setAutosaveInFlight({
      inFlight: false,
    });

    if (
      !force &&
      !didPersistFail &&
      store.selectAutosaveTimerId() === undefined &&
      store.selectAutosavePersistedVersion() < store.selectAutosaveVersion()
    ) {
      scheduleQueuedAutosave({ deps });
    }
  }
};

const scheduleEditorAutosave = ({ deps } = {}) => {
  const { store } = deps;
  store.queueAutosave();
  if (store.selectAutosavePersistedVersion() < store.selectAutosaveVersion()) {
    scheduleQueuedAutosave({ deps });
  }
};

const getAnimationEditorEditFingerprint = (deps) =>
  createAnimationEditFingerprint(
    createAnimationPersistSnapshot({
      copy: selectCopy(deps),
      store: deps.store,
    }),
  );

// Undo starts from the animation as the page has it now.
const setAnimationEditorHistoryBaseline = (deps) => {
  const { store } = deps;
  store.setEditHistoryBaseline({
    snapshot: store.selectAnimationHistorySnapshot(),
    fingerprint: getAnimationEditorEditFingerprint(deps),
  });
};

// Records the animation as it is now against the last recorded version.
// Repeated edits to the same values, such as typing a number, are one step.
// An edit that changes nothing autosave saves is not a step.
const recordAnimationEditorEdit = (deps) => {
  const { store } = deps;
  const before = store.selectEditHistoryBaseline();
  // The baseline is set once the page has opened the animation.
  if (!before) {
    return;
  }
  const beforeFingerprint = store.selectEditHistoryBaselineFingerprint();
  const after = store.selectAnimationHistorySnapshot();
  const afterFingerprint = getAnimationEditorEditFingerprint(deps);
  store.setEditHistoryBaseline({
    snapshot: after,
    fingerprint: afterFingerprint,
  });
  if (afterFingerprint === beforeFingerprint) {
    return;
  }
  store.recordEditHistoryStep({
    before: { animation: before },
    after: { animation: after },
    mergeKey: getEditHistoryChangeKey(before, after),
    time: Date.now(),
  });
};

// Keeps the history for coming back to this animation. A new animation that
// was never saved has no id to come back to.
const retainAnimationEditorHistory = (deps) => {
  const { appService, store } = deps;
  const animationId = store.selectEditItemId();
  if (!animationId) {
    return;
  }
  appService.retainEditHistory({
    owner: getEditHistoryOwner("animation", animationId),
    history: store.selectEditHistory(),
    content: getAnimationEditorEditFingerprint(deps),
  });
};

// Every saved edit passes here, so this is where it enters the undo history.
const queueEditorAutosave = ({ deps } = {}) => {
  recordAnimationEditorEdit(deps);
  scheduleEditorAutosave({ deps });
};

// Undo and redo behave like an edit: the page shows the restored animation
// at once and autosave saves it. Autosave saves the whole animation and skips
// what is already saved, so undoing an edit not saved yet writes nothing.
const runAnimationEditorHistoryStep = async (deps, direction) => {
  const { render, store } = deps;
  if (store.selectAnimationVideoExportInProgress()) {
    return;
  }
  const step = store.selectEditHistoryStep({ direction });
  if (!step) {
    return;
  }

  store.moveEditHistoryStep({ direction });
  const snapshot = (direction === "undo" ? step.before : step.after).animation;
  const playheadTimeMs = store.selectPreviewPlayheadTimeMs();
  store.restoreAnimationHistorySnapshot({ snapshot });
  setAnimationEditorHistoryBaseline(deps);
  invalidatePreview({ store });
  render();
  scheduleEditorAutosave({ deps });
  if (
    Object.values(snapshot.tweenBySection).some(
      (properties) => properties?.camera,
    )
  ) {
    await refreshCameraPreview(deps, playheadTimeMs ?? 0);
  }
};

export const handleUndoButtonClick = (deps) =>
  runAnimationEditorHistoryStep(deps, "undo");

export const handleRedoButtonClick = (deps) =>
  runAnimationEditorHistoryStep(deps, "redo");

export const handleEditHistoryShortcutKeyDown = (deps, payload) => {
  const event = payload._event;
  const direction = resolveEditHistoryShortcut(event);
  if (!direction) {
    return;
  }
  event.preventDefault();
  void runAnimationEditorHistoryStep(deps, direction);
};

const initializePreview = async ({ deps } = {}) => {
  const { graphicsService, projectService, refs, store } = deps;
  if (!graphicsService) {
    return;
  }

  const { canvas } = refs;
  if (!canvas) {
    return;
  }

  const projectResolution = store.selectProjectResolution();
  await graphicsService.init({
    canvas,
    width: projectResolution.width,
    height: projectResolution.height,
  });
  if (store.selectCameraTracks()?.length) {
    await ensureManualPreviewAtTime({
      graphicsService,
      projectService,
      store,
      timeMs: 0,
    });
    return;
  }
  stopPreviewPlaybackIndicator({
    store,
  });
  graphicsService.setAnimationPlaybackMode("auto");
  const resetState = store.selectAnimationResetState();
  await ensurePreviewAssetsLoaded({
    graphicsService,
    projectService,
    renderState: resetState,
  });
  graphicsService.render(resetState);
  store.setPreviewPlaybackMode({
    mode: "auto",
  });
};

const syncEditorState = async ({ deps, repositoryState } = {}) => {
  const { appService, projectService, render, store } = deps;
  const copy = selectCopy(deps);
  const resolvedRepositoryState =
    repositoryState ?? projectService.getRepositoryState();
  const { animationId, dialogType, targetGroupId, name, description } =
    getEditorPayload(appService);

  store.setItems({
    data: resolvedRepositoryState?.animations,
  });
  store.setImages({
    images: resolvedRepositoryState?.images,
  });
  store.setProjectResolution({
    projectResolution: resolvedRepositoryState?.project?.resolution,
  });

  if (animationId) {
    const itemData = getAnimationItem({
      repositoryState: resolvedRepositoryState,
      animationId,
    });

    if (!itemData) {
      appService.showAlert({
        message: copy.animationNotFound ?? "Animation not found.",
        title: copy.errorTitle ?? "Error",
      });
      appService.navigate(
        getAnimationEditorBackPath(),
        createAnimationEditorPayload({
          payload: appService.getPayload() || {},
        }),
        { historyMode: "replace" },
      );
      return false;
    }

    store.setSelectedItemId({ itemId: animationId });
    store.openDialog({
      editMode: true,
      itemId: animationId,
      itemData,
      dialogType: itemData.animation?.type,
    });
    const snapshot = createAnimationPersistSnapshot({ copy, store });
    store.setAutosavePersistedFingerprint({
      fingerprint: createAnimationPersistFingerprint(snapshot),
    });
    store.setAutosavePersistedPreview({ preview: snapshot.preview });
  } else {
    store.setSelectedItemId({ itemId: undefined });
    store.openDialog({
      editMode: false,
      targetGroupId,
      dialogType,
    });
    store.setAnimationName({
      name: name ?? getDefaultNewAnimationName(copy),
    });
    store.setAnimationDescription({
      description: description ?? "",
    });
    // Nothing is saved for a new animation until it differs from how it
    // opened, so undoing back to that creates nothing.
    store.setAutosavePersistedFingerprint({
      fingerprint: createAnimationPersistFingerprint(
        createAnimationPersistSnapshot({ copy, store }),
      ),
    });
  }
  setAnimationEditorHistoryBaseline(deps);
  if (animationId) {
    store.resumeEditHistory({
      retainedEditHistory: appService.getRetainedEditHistory({
        owner: getEditHistoryOwner("animation", animationId),
      }),
      content: store.selectEditHistoryBaselineFingerprint(),
    });
  }

  render();
  await initializePreview({ deps });
  return true;
};

const mountTimelinePanSubscriptions = (deps) => {
  const { browserEventsClient, subject } = deps;
  const cleanupSubscriptions = [
    browserEventsClient.subscribeWindowEvent({
      type: "keydown",
      options: { capture: true },
      listener: (event) => {
        handleEditHistoryShortcutKeyDown(deps, {
          _event: event,
        });
        handleCopyAnimationJsonShortcutKeyDown(deps, {
          _event: event,
        });
        handleExportAnimationVideoShortcutKeyDown(deps, {
          _event: event,
        });
        handleCaptureAnimationCanvasShortcutKeyDown(deps, {
          _event: event,
        });
        handlePreviewPlaybackShortcutKeyDown(deps, {
          _event: event,
        });
        handleTimelinePanKeyDown(deps, {
          _event: event,
        });
      },
    }),
    browserEventsClient.subscribeWindowEvent({
      type: "keyup",
      options: { capture: true },
      listener: (event) =>
        handleTimelinePanKeyUp(deps, {
          _event: event,
        }),
    }),
    browserEventsClient.subscribeWindowEvent({
      type: "blur",
      listener: () => handleTimelinePanWindowBlur(deps),
    }),
    browserEventsClient.subscribeWindowEvent({
      type: "resize",
      listener: () => handleTimelineViewportResize(deps),
    }),
  ];
  const panelResizeSubscription = subject
    .pipe(
      filter(({ action }) =>
        ["panel-resize", "panel-resize-end"].includes(action),
      ),
      auditTime(0),
      tap(() => handleTimelineViewportResize(deps)),
    )
    .subscribe();

  return () => {
    cleanupSubscriptions.forEach((cleanup) => cleanup());
    panelResizeSubscription.unsubscribe();
  };
};

export const handleCopyAnimationJsonShortcutKeyDown = async (deps, payload) => {
  const { appService, store } = deps;
  const event = payload._event;
  const copy = selectCopy(deps);

  if (
    isTextEntryEvent(event) ||
    event.isComposing ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey
  ) {
    store.setAnimationJsonCopyShortcutStartedAt({ timestamp: undefined });
    return;
  }

  if (event.repeat) {
    return;
  }

  if (event.key?.toLowerCase() !== "y") {
    store.setAnimationJsonCopyShortcutStartedAt({ timestamp: undefined });
    return;
  }

  const timestamp = event.timeStamp;
  const startedAt = store.selectAnimationJsonCopyShortcutStartedAt();
  const elapsedMs = timestamp - startedAt;
  const shortcutComplete =
    startedAt !== undefined &&
    elapsedMs >= 0 &&
    elapsedMs <= DOUBLE_KEY_SHORTCUT_WINDOW_MS;

  if (!shortcutComplete) {
    store.setAnimationJsonCopyShortcutStartedAt({ timestamp });
    return;
  }

  store.setAnimationJsonCopyShortcutStartedAt({ timestamp: undefined });
  event.preventDefault();

  try {
    const item = createAnimationClipboardItem({ copy, store });
    await appService.copyText(JSON.stringify(item, null, 2));
    appService.showToast({
      message: copy.animationJsonCopied ?? "Animation JSON copied.",
    });
  } catch {
    appService.showToast({
      message: copy.failedCopyAnimationJson ?? "Failed to copy animation JSON.",
    });
  }
};

export const handleExportAnimationVideoShortcutKeyDown = async (
  deps,
  payload,
) => {
  const { store } = deps;
  const event = payload._event;

  if (
    isTextEntryEvent(event) ||
    event.isComposing ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey
  ) {
    store.setAnimationVideoShortcutStartedAt({ timestamp: undefined });
    return;
  }

  if (event.repeat) {
    return;
  }

  if (event.key?.toLowerCase() !== "v") {
    store.setAnimationVideoShortcutStartedAt({ timestamp: undefined });
    return;
  }

  const timestamp = event.timeStamp;
  const startedAt = store.selectAnimationVideoShortcutStartedAt();
  const elapsedMs = timestamp - startedAt;
  const shortcutComplete =
    startedAt !== undefined &&
    elapsedMs >= 0 &&
    elapsedMs <= DOUBLE_KEY_SHORTCUT_WINDOW_MS;

  if (!shortcutComplete) {
    store.setAnimationVideoShortcutStartedAt({ timestamp });
    return;
  }

  store.setAnimationVideoShortcutStartedAt({ timestamp: undefined });
  event.preventDefault();
  await handleExportAnimationVideo(deps);
};

export const handleCaptureAnimationCanvasShortcutKeyDown = async (
  deps,
  payload,
) => {
  const { store } = deps;
  const event = payload._event;

  if (
    isTextEntryEvent(event) ||
    event.isComposing ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey
  ) {
    store.setAnimationCanvasCaptureShortcutStartedAt({
      timestamp: undefined,
    });
    return;
  }

  if (event.repeat) {
    return;
  }

  if (event.key?.toLowerCase() !== "c") {
    store.setAnimationCanvasCaptureShortcutStartedAt({
      timestamp: undefined,
    });
    return;
  }

  const timestamp = event.timeStamp;
  const startedAt = store.selectAnimationCanvasCaptureShortcutStartedAt();
  const elapsedMs = timestamp - startedAt;
  const shortcutComplete =
    startedAt !== undefined &&
    elapsedMs >= 0 &&
    elapsedMs <= DOUBLE_KEY_SHORTCUT_WINDOW_MS;

  if (!shortcutComplete) {
    store.setAnimationCanvasCaptureShortcutStartedAt({ timestamp });
    return;
  }

  store.setAnimationCanvasCaptureShortcutStartedAt({ timestamp: undefined });
  event.preventDefault();
  await handleCaptureAnimationCanvas(deps);
};

export const handlePreviewPlaybackShortcutKeyDown = (deps, payload) => {
  const { store } = deps;
  const event = payload._event;
  // Over the timeline, holding Space pans it, so there the key up plays.
  if (
    !isPreviewPlaybackShortcutEvent(event) ||
    store.selectTimelinePanHovered()
  ) {
    return;
  }

  event.preventDefault();
  if (event.repeat) {
    return;
  }

  void handleReplayAnimation(deps);
};

export const handleBeforeMount = (deps) => {
  const {
    appService,
    graphicsService,
    projectService,
    render,
    store,
    uiConfig,
    windowMetricsClient,
  } = deps;
  store.setUiConfig({ uiConfig });
  const cleanupTimelinePanSubscriptions = mountTimelinePanSubscriptions(deps);
  // Phones and tablets place the tabs and the navbar's buttons differently.
  const cleanupWindowLayout = mountMobileResourceWindowLayout({
    windowMetricsClient,
    store,
    render,
  });
  // Leaving saves waiting changes, then has the thumbnail brought up to date
  // in the background, so leaving waits only for the save. The app going to
  // the background or quitting only saves.
  const unregisterBeforeNavigation = appService.registerBeforeNavigation(
    async ({ reason } = {}) => {
      const autosaveAttempt = await flushQueuedAutosave({
        deps,
        force: true,
      });
      if (!autosaveAttempt.ok) {
        throw new Error("Failed to save animation changes before navigation.");
      }
      const animationId = store.selectEditItemId();
      if (animationId && !reason) {
        void projectService.requestAnimationThumbnails({
          animationIds: [animationId],
        });
      }
    },
    {
      hasUnsavedChanges: () =>
        store.selectAutosavePersistedVersion() < store.selectAutosaveVersion(),
    },
  );

  return async () => {
    // Before the save below can let the next page open.
    retainAnimationEditorHistory(deps);
    unregisterBeforeNavigation();
    cleanupTimelinePanSubscriptions();
    cleanupWindowLayout?.();
    clearScheduledAnimationEditorAutosave(store);
    store.setPreviewPlaybackRequestId({ requestId: undefined });
    stopPreviewPlaybackIndicator({ store });
    // The graphics service is shared, and the next page can start its
    // renderer while the save below runs, so this page's goes first. It may
    // also have started it already, and that one stays.
    void graphicsService.destroy({ onlyIfDetached: true });
    const autosaveAttempt = await flushQueuedAutosave({
      deps,
      force: true,
    });
    if (!autosaveAttempt.ok) {
      throw new Error("Failed to save animation changes during cleanup.");
    }
  };
};

export const handleAfterMount = async (deps) => {
  const { projectService } = deps;
  await projectService.ensureRepository();
  await syncEditorState({ deps });
  handleTimelineViewportResize(deps);
};

export const handleBackClick = async (deps) => {
  const { appService, store } = deps;
  stopPreviewPlaybackIndicator({
    store,
  });
  const autosaveAttempt = await flushQueuedAutosave({
    deps,
    force: true,
  });

  if (!autosaveAttempt.ok) {
    return;
  }

  const currentPayload = appService.getPayload() || {};

  appService.navigate(
    getAnimationEditorBackPath(),
    createAnimationEditorPayload({
      payload: currentPayload,
    }),
    { historyMode: "replace" },
  );
};

export const handleClosePopover = (deps) => {
  const { render, store } = deps;
  store.closePopover();
  render();
};

export const handleMobileMaskClick = (deps, payload = {}) => {
  const { render, store } = deps;

  if (store.selectDialogType() !== "transition") {
    return;
  }

  const event = payload._event;
  const popoverPosition = {
    x: event?.clientX ?? 0,
    y: event?.clientY ?? 0,
  };

  if (store.selectHasEffectiveTransitionMask()) {
    store.setSelectedEditorTab({ tab: "mask" });
    render();
    return;
  }

  store.startPendingTransitionMask({});
  store.setPopover({
    mode: "addMask",
    x: popoverPosition.x,
    y: popoverPosition.y,
    payload: {},
  });
  render();
};

export const handleOpenPreviewDialog = (deps) => {
  const { render, store } = deps;
  store.openPreviewDialog({});
  render();
};

export const handleClosePreviewDialog = (deps) => {
  const { render, store } = deps;
  store.closePreviewDialog({});
  render();
};

const openAddProperties = (deps, { side, x, y } = {}) => {
  const { render, store } = deps;

  if (!side && store.selectDialogType() === "transition") {
    store.setPopover({
      mode: "addPropertySideMenu",
      x,
      y,
      payload: {},
    });
    render();
    return;
  }

  store.setPopover({
    mode: "addProperty",
    x,
    y,
    payload: {
      side: side ?? "update",
    },
  });
  render();
};

export const handleAddPropertiesClick = (deps, payload) => {
  const event = payload._event;
  openAddProperties(deps, {
    side: event.currentTarget?.dataset?.side,
    x: event.clientX,
    y: event.clientY,
  });
};

export const handleEmptyTimelineAddPropertiesKeyDown = (deps, payload) => {
  const event = payload._event;
  if (event.key !== "Enter" && event.key !== " ") {
    return;
  }

  event.preventDefault();
  const rect = event.currentTarget.getBoundingClientRect();
  openAddProperties(deps, {
    side: event.currentTarget.dataset.side,
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
  });
};

export const handleTimelineZoomChange = (deps, payload) => {
  const { render, store } = deps;
  store.setTimelineZoom({ zoom: resolveValueChange(payload) });
  render();
};

export const handleTimelineZoomIn = (deps) => {
  const { render, store } = deps;
  store.nudgeTimelineZoom({ delta: TIMELINE_ZOOM_STEP });
  render();
};

// rtgl-tabs moves focus with the arrow keys, and picks a tab on a click,
// Enter, or Space.
export const handleEditorTabClick = (deps, payload) => {
  const { render, store } = deps;
  const { id } = payload._event.detail;
  if (id === store.selectSelectedEditorTab()) {
    return;
  }

  store.setSelectedEditorTab({ tab: id });
  render();
};

export const handleTimelineZoomOut = (deps) => {
  const { render, store } = deps;
  store.nudgeTimelineZoom({ delta: -TIMELINE_ZOOM_STEP });
  render();
};

export const handleTimelineScroll = (deps, payload) => {
  const { render, store } = deps;
  const wasPlayheadVisible = store.selectTimelinePlayheadVisible();
  const previousViewportWidth = store.selectTimelineViewportWidth();
  const timelineViewport = payload._event.currentTarget;

  store.setTimelineScrollMetrics({
    scrollLeft: timelineViewport.scrollLeft,
    viewportWidth: timelineViewport.clientWidth,
  });

  if (
    previousViewportWidth !== timelineViewport.clientWidth ||
    wasPlayheadVisible !== store.selectTimelinePlayheadVisible()
  ) {
    render();
  }
};

export const handleTimelineViewportResize = (deps) => {
  const { refs, render, store } = deps;
  const timelineViewport = refs.timelineScrollContainer;
  if (
    !timelineViewport ||
    timelineViewport.clientWidth === store.selectTimelineViewportWidth()
  ) {
    return;
  }

  store.setTimelineScrollMetrics({
    scrollLeft: timelineViewport.scrollLeft,
    viewportWidth: timelineViewport.clientWidth,
  });
  render();
};

export const handleTimelineDurationExtend = (deps, payload) => {
  const { render, store } = deps;
  const { duration } = payload._event.detail;
  store.extendTimelineDisplayDuration({ duration });
  render();
};

export const handleTimelineUsedDurationPreview = (deps, payload) => {
  const { render, store } = deps;
  const { active, duration, side } = payload._event.detail;
  if (active) {
    store.setTimelineUsedDurationPreview({ side, duration });
  } else {
    store.clearTimelineUsedDurationPreview({});
  }
  render();
};

export const handleTimelinePanPointerEnter = (deps) => {
  const { store } = deps;
  store.setTimelinePanHovered({ hovered: true });
};

export const handleTimelinePanPointerLeave = (deps) => {
  const { store } = deps;
  store.setTimelinePanHovered({ hovered: false });
};

export const handleTimelinePanKeyDown = (deps, payload) => {
  const { render, store } = deps;
  const event = payload._event;
  if (
    !isSpaceKey(event) ||
    isTextEntryEvent(event) ||
    isFocusedControlEvent(event) ||
    !store.selectTimelinePanHovered() ||
    store.selectTimelinePanMode()
  ) {
    return;
  }

  event.preventDefault();
  store.setTimelinePanMode({ enabled: true });
  render();
};

const stopTimelinePanGesture = (deps) => {
  const { refs, store } = deps;
  const timelinePan = store.selectTimelinePan();
  if (!timelinePan) {
    return false;
  }

  refs.timelineScrollContainer?.releasePointerCapture?.(timelinePan.pointerId);
  store.stopTimelinePan({});
  return true;
};

export const handleTimelinePanKeyUp = (deps, payload) => {
  const { render, store } = deps;
  const event = payload._event;
  if (!isSpaceKey(event) || !store.selectTimelinePanMode()) {
    return;
  }

  event.preventDefault();
  const dragged = store.selectTimelinePanDragged();
  stopTimelinePanGesture(deps);
  store.setTimelinePanMode({ enabled: false });
  render();
  // Space let go over the timeline without dragging it plays or stops the
  // preview, as it does elsewhere on the page.
  if (!dragged && isPreviewPlaybackShortcutEvent(event)) {
    void handleReplayAnimation(deps);
  }
};

export const handleTimelinePanWindowBlur = (deps) => {
  const { render, store } = deps;
  const wasPanning = stopTimelinePanGesture(deps);
  if (!store.selectTimelinePanMode() && !wasPanning) {
    return;
  }

  store.setTimelinePanMode({ enabled: false });
  render();
};

export const handleTimelinePanStart = (deps, payload) => {
  const { render, store } = deps;
  const event = payload._event;
  if (!store.selectTimelinePanMode() || event.button !== 0) {
    if (store.selectTimelinePanClickSuppressed()) {
      store.clearTimelinePanClickSuppression({});
    }
    return;
  }

  event.preventDefault();
  event.stopPropagation();
  event.currentTarget.setPointerCapture?.(event.pointerId);
  store.startTimelinePan({
    pointerId: event.pointerId,
    startX: event.clientX,
    startScrollLeft: event.currentTarget.scrollLeft,
  });
  render();
};

export const handleTimelinePanClick = (deps, payload) => {
  const { store } = deps;
  if (!store.selectTimelinePanClickSuppressed()) {
    return;
  }

  payload._event.preventDefault();
  payload._event.stopPropagation();
  store.clearTimelinePanClickSuppression({});
};

export const handleTimelinePanMove = (deps, payload) => {
  const { store } = deps;
  const event = payload._event;
  const timelinePan = store.selectTimelinePan();
  if (!timelinePan || timelinePan.pointerId !== event.pointerId) {
    return;
  }

  event.preventDefault();
  event.stopPropagation();
  event.currentTarget.scrollLeft = Math.max(
    0,
    timelinePan.startScrollLeft - (event.clientX - timelinePan.startX),
  );
};

export const handleTimelinePanEnd = (deps, payload) => {
  const { render, store } = deps;
  const event = payload._event;
  const timelinePan = store.selectTimelinePan();
  if (!timelinePan || timelinePan.pointerId !== event.pointerId) {
    return;
  }

  event.preventDefault();
  event.stopPropagation();
  event.currentTarget.releasePointerCapture?.(event.pointerId);
  store.stopTimelinePan({});
  render();
};

const addAnimationProperty = async (deps, options) => {
  const { render, store } = deps;
  store.addProperty(options);
  invalidatePreview({ store });
  store.closePopover();
  render();
  queueEditorAutosave({ deps });
  if (options.property === "camera") await refreshCameraPreview(deps, 0);
};

export const handleAddPropertySideMenuItemClick = async (deps, payload) => {
  const { render, store } = deps;
  const { item } = payload._event.detail;
  const popover = store.selectPopover();

  if (item.value === "mask") {
    store.startPendingTransitionMask({});
    store.setPopover({
      mode: "addMask",
      x: popover.x,
      y: popover.y,
      payload: {},
    });
    render();
    return;
  }

  await addAnimationProperty(deps, {
    side: item.side,
    property: item.value,
  });
};

export const handleAddPropertyFormSubmit = async (deps, payload) => {
  const { store } = deps;
  const popover = store.selectPopover();
  const {
    payload: { side },
  } = popover;
  const trackedValues = popover.formValues ?? {};
  const mergedValues = mergeSubmittedFormValues({
    popover,
    payload,
  });
  const {
    property,
    initialValueType,
    tweenMode,
    duration,
    easing,
    side: submittedSide,
  } = mergedValues;
  const targetSide = submittedSide ?? side;
  const defaultInitialValue = store.selectDefaultInitialValue({ property });
  const useAutoTween =
    targetSide === "update" &&
    tweenMode === "auto" &&
    canAutoTweenProperty(property);
  const submittedInitialValue = hasOwnFormValue(trackedValues, "initialValue")
    ? trackedValues.initialValue
    : defaultInitialValue;

  const finalInitialValue = useAutoTween
    ? undefined
    : initialValueType === "value"
      ? submittedInitialValue !== undefined && submittedInitialValue !== ""
        ? submittedInitialValue
        : defaultInitialValue
      : undefined;

  await addAnimationProperty(deps, {
    side: targetSide,
    property,
    initialValue: finalInitialValue,
    tweenMode,
    autoDuration: duration,
    autoEasing: easing,
  });
};

export const handleAddKeyframeFromTimeline = (deps, payload) => {
  const { render, store } = deps;
  const { delay, duration, followingDelay, index, property } =
    payload._event.detail;
  const side =
    payload._event.detail.side ??
    (store.selectDialogType() === "transition" ? "prev" : "update");

  const keyframe = {
    ...addKeyframeDefaultValues,
    side,
    property,
    index,
  };
  if (duration !== undefined) {
    keyframe.duration = duration;
  }
  if (delay !== undefined) {
    keyframe.delay = delay;
  }
  if (followingDelay !== undefined) {
    keyframe.followingDelay = followingDelay;
  }

  store.addKeyframe(keyframe);
  store.setSelectedKeyframe({ side, property, index });
  invalidatePreview({ store });
  render();
  queueEditorAutosave({ deps });
};

export const handleAddKeyframeFormSubmit = (deps, payload) => {
  const { render, store } = deps;
  const popover = store.selectPopover();
  const {
    payload: { side, property, index },
  } = popover;
  const trackedValues = popover.formValues ?? {};

  const formValues = {
    ...mergeSubmittedFormValues({
      popover,
      payload,
    }),
  };
  if (!hasOwnFormValue(trackedValues, "value")) {
    formValues.value = addKeyframeDefaultValues.value;
  }

  if (formValues.duration < 1) {
    formValues.duration = 1;
  }

  store.addKeyframe({
    ...formValues,
    side,
    property,
    index,
  });
  invalidatePreview({
    store,
  });
  store.closePopover();
  render();
  queueEditorAutosave({
    deps,
  });
};

export const handleKeyframeRightClick = (deps, payload) => {
  const { render, store } = deps;
  store.setSelectedKeyframe({
    side: payload._event.detail.side,
    property: payload._event.detail.property,
    index: payload._event.detail.index,
  });
  store.setPopover({
    mode: "keyframeMenu",
    x: payload._event.detail.x,
    y: payload._event.detail.y,
    payload: {
      side: payload._event.detail.side,
      property: payload._event.detail.property,
      index: payload._event.detail.index,
    },
  });
  render();
};

const openSelectedKeyframeEditDialog = (deps, { x = 0, y = 0 } = {}) => {
  const { refs, render, store } = deps;
  const selectedKeyframe = store.selectSelectedKeyframe();
  const values = store.selectSelectedKeyframeFormValues();
  if (!selectedKeyframe || !values) {
    return false;
  }
  store.setPopover({
    mode: "editKeyframe",
    x,
    y,
    payload: selectedKeyframe,
  });
  render();
  refs.editKeyframeForm.reset();
  refs.editKeyframeForm.setValues({ values });
  return true;
};

export const handleKeyframeClick = (deps, payload) => {
  const { render, store } = deps;
  const { index, property, side, x, y } = payload._event.detail;
  store.setSelectedKeyframe({
    side,
    property,
    index,
  });
  if (store.selectIsTouchMode()) {
    openSelectedKeyframeEditDialog(deps, {
      x,
      y,
    });
    return;
  }

  store.closePopover();
  render();
};

export const handleKeyframeSelect = (deps, payload) => {
  const { render, store } = deps;
  const { index, property, side } = payload._event.detail;
  store.setSelectedKeyframe({ side, property, index });
  store.closePopover();
  render();
};

export const handleEditorSurfaceClick = (deps, payload) => {
  const { render, store } = deps;
  if (!store.selectTimelineSelection()) {
    return;
  }

  const selectionSurfaceClicked = payload._event
    .composedPath()
    .some(
      (element) =>
        element?.dataset?.keyframe === "true" ||
        element?.dataset?.timelineSelectionSurface === "true",
    );
  if (selectionSurfaceClicked) {
    return;
  }

  store.clearTimelineSelection({});
  render();
};

export const handleKeyframeDurationChange = (deps, payload) => {
  const { store } = deps;
  const { delay, duration, followingDelay, index, property, side } =
    payload._event.detail;
  store.setSelectedKeyframe({ side, property, index });
  store.setSelectedKeyframeTiming({ delay, duration, followingDelay });
  commitTimelineChange(deps);
};

export const handleAutoDurationChange = (deps, payload) => {
  const { store } = deps;
  const { duration, property, side } = payload._event.detail;
  store.setSelectedProperty({ side, property });
  store.setSelectedPropertyAutoDuration({ duration });
  commitTimelineChange(deps);
};

const commitTimelineChange = (deps) => {
  const { render, store } = deps;
  invalidatePreview({ store });
  render();
  queueEditorAutosave({ deps });
};

export const handleSelectedKeyframeDelayChange = (deps, payload) => {
  const { store } = deps;
  store.setSelectedKeyframeDelay({
    delay: resolveValueChange(payload),
  });
  commitTimelineChange(deps);
};

export const handleSelectedKeyframeDurationChange = (deps, payload) => {
  const { store } = deps;
  store.setSelectedKeyframeDuration({
    duration: resolveValueChange(payload),
  });
  commitTimelineChange(deps);
};

export const handleSelectedKeyframeEasingChange = (deps, payload) => {
  const { store } = deps;
  store.setSelectedKeyframeEasing({
    easing: resolveValueChange(payload),
  });
  commitTimelineChange(deps);
};

export const handleSelectedKeyframeValueChange = (deps, payload) => {
  const { store } = deps;
  store.setSelectedKeyframeValue({
    value: resolveValueChange(payload),
  });
  commitTimelineChange(deps);
};

export const handleSelectedKeyframeStartValueChange = (deps, payload) => {
  const { store } = deps;
  store.setSelectedKeyframeStartValue({
    startValue: resolveValueChange(payload),
  });
  commitTimelineChange(deps);
};

export const handleSelectedKeyframeRemoveStartValueClick = (deps) => {
  const { store } = deps;
  store.setSelectedKeyframeStartValue({ startValue: undefined });
  commitTimelineChange(deps);
};

export const handleSelectedKeyframeAddClick = (deps, payload) => {
  const { appService, render, store } = deps;
  const selectedKeyframe = store.selectSelectedKeyframe();
  if (!selectedKeyframe) {
    return;
  }

  const rect = payload._event.currentTarget.getBoundingClientRect();
  store.setPopover({
    mode: "selectedKeyframeAddMenu",
    x: getInlineStartX(rect, appService.getDocumentDirection()),
    y: rect.bottom,
    payload: selectedKeyframe,
  });
  render();
};

export const handleSelectedKeyframeAddMenuItemClick = (deps, payload) => {
  const { render, store } = deps;
  if (payload._event.detail.item.value === "initial-value") {
    store.closePopover();
    handleAdjustInitialCamera(deps);
    return;
  }
  if (payload._event.detail.item.value !== "start-value") {
    return;
  }

  store.setSelectedKeyframe(store.selectPopover().payload);
  store.setSelectedKeyframeStartValue({
    startValue: store.selectDefaultSelectedKeyframeStartValue(),
  });
  store.closePopover();
  invalidatePreview({ store });
  render();
  queueEditorAutosave({ deps });
};

export const handleSelectedKeyframeDeleteClick = (deps) => {
  const { render, store } = deps;
  const selectedKeyframe = store.selectSelectedKeyframe();
  if (!selectedKeyframe) {
    return;
  }

  store.deleteKeyframe(selectedKeyframe);
  store.closePopover();
  invalidatePreview({ store });
  render();
  queueEditorAutosave({ deps });
};

export const handleSelectedKeyframeRelativeChange = (deps, payload) => {
  const { store } = deps;
  store.setSelectedKeyframeRelative({
    relative: resolveValueChange(payload),
  });
  commitTimelineChange(deps);
};

const commitSelectedPropertyInitialValue = (deps, initialValue) => {
  const { render, store } = deps;
  const selectedProperty = store.selectSelectedProperty();
  if (!selectedProperty) {
    return;
  }

  const { side, property } = selectedProperty;
  store.updateInitialValue({
    side,
    property,
    initialValue,
  });
  invalidatePreview({ store });
  render();
  queueEditorAutosave({ deps });
};

export const handleSelectedPropertyInitialValueChange = (deps, payload) => {
  commitSelectedPropertyInitialValue(deps, resolveValueChange(payload));
};

export const handleSelectedPropertyInitialValueTypeChange = (deps, payload) => {
  const { store } = deps;
  const { property } = store.selectSelectedProperty();
  const initialValueType = resolveValueChange(payload);
  const initialValue =
    initialValueType === "value"
      ? store.selectDefaultInitialValue({ property })
      : undefined;
  commitSelectedPropertyInitialValue(deps, initialValue);
};

export const handleSelectedPropertyAutoDurationChange = (deps, payload) => {
  const { store } = deps;
  store.setSelectedPropertyAutoDuration({
    duration: resolveValueChange(payload),
  });
  commitTimelineChange(deps);
};

export const handleSelectedPropertyAutoEasingChange = (deps, payload) => {
  const { store } = deps;
  store.setSelectedPropertyAutoEasing({
    easing: resolveValueChange(payload),
  });
  commitTimelineChange(deps);
};

const openSelectedMaskNumberPopover = (deps, payload, { mode, value } = {}) => {
  const { render, store } = deps;
  const event = payload._event;
  const rect = event.currentTarget?.getBoundingClientRect?.();
  store.setPopover({
    mode,
    x: event.detail?.x ?? event.clientX ?? rect?.left ?? 0,
    y: event.detail?.y ?? event.clientY ?? rect?.bottom ?? 0,
    payload: {},
  });
  store.updatePopoverFormValues({
    formValues: { value },
  });
  render();
};

export const handleSelectedMaskSoftnessClick = (deps, payload) => {
  const { store } = deps;
  openSelectedMaskNumberPopover(deps, payload, {
    mode: "editSelectedMaskSoftness",
    value: store.selectMaskEditorTransitionMask()?.softness,
  });
};

export const handleSelectedMaskInitialValueClick = (deps, payload) => {
  const { store } = deps;
  const side = payload._event.detail?.side;
  if (side?.startsWith("mask:")) {
    store.setSelectedMask({ side });
  }
  openSelectedMaskNumberPopover(deps, payload, {
    mode: "editSelectedMaskInitialValue",
    value: store.selectMaskEditorTransitionMask()?.progress?.initialValue ?? 0,
  });
};

export const handleSelectedMaskNumberFieldKeyDown = (deps, payload) => {
  const event = payload._event;
  if (event.key !== "Enter" && event.key !== " ") {
    return;
  }

  event.preventDefault();
  event.stopPropagation();
  if (event.currentTarget.dataset.maskNumberField === "initial-value") {
    handleSelectedMaskInitialValueClick(deps, payload);
    return;
  }

  handleSelectedMaskSoftnessClick(deps, payload);
};

export const handleEditorPopoverPositioned = (deps) => {
  const { refs, store } = deps;
  if (
    ["editSelectedMaskInitialValue", "editSelectedMaskSoftness"].includes(
      store.selectPopover().mode,
    )
  ) {
    refs.selectedMaskNumberInput.focus();
  }
};

const commitSelectedMaskNumberInput = (deps, value) => {
  const { store } = deps;
  if (value === undefined || value === null || value === "") {
    return;
  }

  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) {
    return;
  }

  const { mode } = store.selectPopover();
  if (mode === "editSelectedMaskInitialValue") {
    if (numericValue < 0 || numericValue > 1) {
      return;
    }
    store.updateInitialValue({
      side: "mask",
      property: "progress",
      initialValue: numericValue,
    });
  } else if (mode === "editSelectedMaskSoftness") {
    if (numericValue < 0) {
      return;
    }
    store.setTransitionMaskSoftness({ softness: numericValue });
  } else {
    return;
  }

  store.closePopover();
  commitMaskChange(deps);
};

export const handleSelectedMaskNumberInputChange = (deps, payload) => {
  const { store } = deps;
  store.updatePopoverFormValues({
    formValues: {
      value: resolveValueChange(payload),
    },
  });
};

export const handleSelectedMaskNumberConfirmClick = (deps) => {
  const { store } = deps;
  commitSelectedMaskNumberInput(deps, store.selectPopover().formValues.value);
};

export const handleSelectedMaskNumberInputKeyDown = (deps, payload) => {
  const { render, store } = deps;
  const event = payload._event;
  if (event.key === "Enter") {
    event.preventDefault();
    event.stopPropagation();
    commitSelectedMaskNumberInput(deps, event.currentTarget.value);
  } else if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    store.closePopover();
    render();
  }
};

export const handleAutoTrackClick = (deps, payload) => {
  const { render, store } = deps;
  const { property, side, x, y } = payload._event.detail;
  store.setSelectedProperty({ side, property });

  if (!store.selectIsTouchMode()) {
    store.closePopover();
    render();
    return;
  }

  store.setPopover({
    mode: "editAuto",
    x,
    y,
    payload: {
      side,
      property,
    },
  });
  render();
};

export const handlePropertyNameClick = (deps, payload) => {
  const { render, store } = deps;
  const { property, side, x, y } = payload._event.detail;
  if (side === "mask" || side?.startsWith("mask:")) {
    selectMaskTimelineRow(deps, { clientX: x, clientY: y }, { side });
    return;
  }

  store.setSelectedProperty({ side, property });
  if (store.selectIsTouchMode()) {
    store.setPopover({
      mode: "propertyNameMenu",
      x,
      y,
      payload: {
        side,
        property,
      },
    });
  } else {
    store.closePopover();
  }
  render();
};

const selectMaskTimelineRow = (deps, event, { index, side } = {}) => {
  const { render, store } = deps;
  store.setSelectedMask({ index, side });
  if (store.selectIsTouchMode()) {
    store.setPopover({
      mode: "editMask",
      x: event.clientX,
      y: event.clientY,
      payload: {},
    });
  } else {
    store.closePopover();
  }
  render();
};

export const handleMaskTimelineRowClick = (deps, payload) => {
  const event = payload._event;
  const index = Number.parseInt(event.currentTarget?.dataset?.maskIndex, 10);
  const selection = {};
  if (Number.isInteger(index)) {
    selection.index = index;
  }
  selectMaskTimelineRow(deps, event, selection);
};

export const handleMaskTimelineRowKeyDown = (deps, payload) => {
  const event = payload._event;
  if (event.key !== "Enter" && event.key !== " ") {
    return;
  }

  event.preventDefault();
  event.stopPropagation();
  const index = Number.parseInt(event.currentTarget?.dataset?.maskIndex, 10);
  const selection = {};
  if (Number.isInteger(index)) {
    selection.index = index;
  }
  selectMaskTimelineRow(deps, event, selection);
};

export const handleSelectedPropertyDeleteClick = (deps) => {
  const { render, store } = deps;
  const selectedProperty = store.selectSelectedProperty();
  if (!selectedProperty) {
    return;
  }

  if (["prev", "next"].includes(selectedProperty.side)) {
    store.closePopover();
    store.openPropertyRemoveConfirmDialog({});
    render();
    return;
  }

  store.deleteProperty(selectedProperty);
  store.closePopover();
  invalidatePreview({ store });
  render();
  queueEditorAutosave({ deps });
};

export const handlePropertyRemoveConfirmDialogClose = (deps) => {
  const { render, store } = deps;
  store.closePropertyRemoveConfirmDialog({});
  render();
};

export const handlePropertyRemoveConfirmClick = (deps) => {
  const { render, store } = deps;
  const selectedProperty = store.selectSelectedProperty();

  store.closePropertyRemoveConfirmDialog({});
  if (!selectedProperty) {
    render();
    return;
  }

  store.deleteProperty(selectedProperty);
  store.closePopover();
  invalidatePreview({ store });
  render();
  queueEditorAutosave({ deps });
};

export const handleKeyframeDropdownItemClick = (deps, payload) => {
  const { render, store } = deps;
  const popover = store.selectPopover();
  const { side, property, index } = popover.payload;
  const { x, y } = popover;
  const value = payload._event.detail.item.value;
  let didMutate = false;

  if (value === "edit") {
    openSelectedKeyframeEditDialog(deps, { x, y });
    return;
  } else if (value === "edit-initial-value") {
    if (property === "camera") {
      store.closePopover();
      store.openCameraEditor({ side });
      invalidatePreview({ store });
      render();
      return;
    }
    store.setPopover({
      mode: "editInitialValue",
      x,
      y,
      payload: { side, property },
    });
    render();
    return;
  } else if (value === "delete-property") {
    if (["prev", "next"].includes(side)) {
      store.setSelectedProperty({ side, property });
      store.closePopover();
      store.openPropertyRemoveConfirmDialog({});
      render();
      return;
    }
    store.deleteProperty({ side, property });
    store.closePopover();
    didMutate = true;
  } else if (value === "delete-keyframe") {
    store.deleteKeyframe({ side, property, index });
    store.closePopover();
    didMutate = true;
  } else if (value === "add-right") {
    const addedIndex = Number(index) + 1;
    store.addKeyframe({
      ...addKeyframeDefaultValues,
      side,
      property,
      index: addedIndex,
    });
    store.setSelectedKeyframe({ side, property, index: addedIndex });
    store.closePopover();
    didMutate = true;
  } else if (value === "add-left") {
    const addedIndex = Number(index);
    store.addKeyframe({
      ...addKeyframeDefaultValues,
      side,
      property,
      index: addedIndex,
    });
    store.setSelectedKeyframe({ side, property, index: addedIndex });
    store.closePopover();
    didMutate = true;
  } else if (value === "move-right") {
    store.moveKeyframeRight({ side, property, index });
    store.closePopover();
    didMutate = true;
  } else if (value === "move-left") {
    store.moveKeyframeLeft({ side, property, index });
    store.closePopover();
    didMutate = true;
  }

  if (didMutate) {
    invalidatePreview({
      store,
    });
  }

  render();

  if (didMutate) {
    queueEditorAutosave({
      deps,
    });
  }
};

export const handleAdjustCamera = (deps) => {
  const { store, render } = deps;
  const selected =
    store.selectSelectedKeyframe() ?? store.selectSelectedProperty();
  store.openCameraEditor(selected);
  invalidatePreview({ store });
  render();
};

export const handleAdjustInitialCamera = (deps) => {
  const { store, render } = deps;
  const { side } =
    store.selectSelectedKeyframe() ?? store.selectSelectedProperty();
  store.openCameraEditor({ side });
  invalidatePreview({ store });
  render();
};

export const handleAdjustCameraStartValue = (deps) => {
  const { store, render } = deps;
  const { side, index } = store.selectSelectedKeyframe();
  store.openCameraEditor({ side, index, field: "startValue" });
  invalidatePreview({ store });
  render();
};

export const handleRemoveCameraInitialValue = async (deps) => {
  const { store } = deps;
  const { side } =
    store.selectSelectedKeyframe() ?? store.selectSelectedProperty();
  store.updateInitialValue({
    side,
    property: "camera",
    initialValue: undefined,
  });
  invalidatePreview({ store });
  queueEditorAutosave({ deps });
  await refreshCameraPreview(deps, 0);
};

export const handleCameraPoseChange = (deps, payload) => {
  const { store, render } = deps;
  store.setCameraEditorPose(payload._event.detail);
  render();
};

const refreshCameraPreview = async (deps, timeMs) => {
  const { appService, graphicsService, projectService, render, store } = deps;
  store.setPreviewPlayhead({ timeMs, visible: true });
  render();
  try {
    await ensureManualPreviewAtTime({
      graphicsService,
      projectService,
      store,
      timeMs,
    });
  } catch {
    appService.showToast({
      message: selectCopy(deps).failedRenderAnimationPreview,
    });
  }
};

export const handleCameraDone = async (deps) => {
  const { store, render } = deps;
  const timeMs = store.selectCameraEditorTimeMs();
  store.commitCameraEditor();
  invalidatePreview({ store });
  render();
  queueEditorAutosave({ deps });
  await refreshCameraPreview(deps, timeMs);
};

export const handleCameraClose = (deps) => {
  const { store, render } = deps;
  store.closeCameraEditor();
  render();
};

export const handleEditKeyframeFormSubmit = (deps, payload) => {
  const { render, store } = deps;
  const {
    payload: { side, property, index },
  } = store.selectPopover();

  const formValues = {
    ...payload._event.detail.values,
  };

  if (formValues.delay < 0) {
    formValues.delay = 0;
  }
  if (formValues.duration < 1) {
    formValues.duration = 1;
  }

  store.updateKeyframe({
    keyframe: formValues,
    side,
    index,
    property,
  });
  invalidatePreview({
    store,
  });
  store.closePopover();
  render();
  queueEditorAutosave({
    deps,
  });
};

export const handleEditAutoFormSubmit = (deps, payload) => {
  const { render, store } = deps;
  const {
    payload: { side, property },
  } = store.selectPopover();
  const formValues = {
    ...payload._event.detail.values,
  };

  if (formValues.duration < 1) {
    formValues.duration = 1;
  }

  store.updateAutoProperty({
    side,
    property,
    duration: formValues.duration,
    easing: formValues.easing,
  });
  invalidatePreview({
    store,
  });
  store.closePopover();
  render();
  queueEditorAutosave({
    deps,
  });
};

export const handleRulerTimeScrub = async (deps, payload) => {
  const { graphicsService, projectService, render, store } = deps;
  const { timeMs } = payload._event.detail;
  store.setPreviewPlaybackRequestId({ requestId: undefined });
  if (store.selectPreviewPlaying()) {
    stopPreviewPlaybackIndicator({ preservePlayhead: true, store });
  }
  store.setPreviewPlayhead({
    timeMs,
    visible: true,
  });
  render();
  const didChangePreviewState = await ensureManualPreviewAtTime({
    graphicsService,
    projectService,
    store,
    timeMs,
  });

  if (didChangePreviewState) {
    render();
  }
};

const updatePopoverFieldValue = ({ store, detail } = {}) => {
  const { name, value } = detail;
  const currentFormValues = store.selectPopover().formValues ?? {};
  store.updatePopoverFormValues({
    formValues: {
      ...currentFormValues,
      [name]: value,
    },
  });
};

const mergeSubmittedFormValues = ({ popover, payload } = {}) => {
  return Object.assign(
    {},
    payload?._event?.detail?.values,
    popover?.formValues,
  );
};

const hasOwnFormValue = (values, name) => {
  return Object.prototype.hasOwnProperty.call(values ?? {}, name);
};

const resolveValueChange = (payload) => {
  return (
    payload._event.detail?.value ??
    payload._event.currentTarget?.value ??
    payload._event.target?.value
  );
};

const resolveIndexFromDataset = (payload) => {
  return Number.parseInt(
    payload._event.currentTarget?.dataset?.index ?? "",
    10,
  );
};

const commitMaskChange = (deps) => {
  const { render, store } = deps;
  if (store.selectPopover().mode === "addMask") {
    render();
    return;
  }

  invalidatePreview({
    store,
  });
  render();
  queueEditorAutosave({
    deps,
  });
};

const openMaskImageSelector = ({
  render,
  store,
  target,
  index,
  selectedImageId,
} = {}) => {
  store.showImageSelectorDialog({
    target,
    index,
    selectedImageId,
  });
  render();
};

const PREVIEW_IMAGE_SELECTOR_TARGETS = new Set([
  "preview-background",
  "preview-outgoing",
  "preview-incoming",
  "preview-target",
]);

const isPreviewImageSelectorTarget = (target) => {
  return PREVIEW_IMAGE_SELECTOR_TARGETS.has(target);
};

export const handleAddPropertyFormChange = (deps, payload) => {
  const { render, store } = deps;
  const { name, value } = payload._event.detail ?? {};
  if (name === "side") {
    const currentFormValues = store.selectPopover().formValues ?? {};
    store.updatePopoverFormValues({
      formValues: {
        ...currentFormValues,
        side: value,
        property: undefined,
        initialValue: undefined,
      },
    });
    render();
    return;
  }

  if (name === "property") {
    const currentFormValues = store.selectPopover().formValues ?? {};
    const initialValue = store.selectDefaultInitialValue({
      property: value,
    });
    const nextFormValues = {
      ...currentFormValues,
      property: value,
      initialValue,
    };
    store.updatePopoverFormValues({
      formValues: nextFormValues,
    });
    render();
    return;
  }

  updatePopoverFieldValue({
    store,
    detail: payload._event.detail,
  });

  if (name === "tweenMode" && value === "auto") {
    const currentFormValues = store.selectPopover().formValues ?? {};
    store.updatePopoverFormValues({
      formValues: {
        ...currentFormValues,
        duration: currentFormValues.duration ?? AUTO_TWEEN_DEFAULT_DURATION,
        easing: currentFormValues.easing ?? AUTO_TWEEN_DEFAULT_EASING,
      },
    });
  }

  render();
};

export const handleAddKeyframeFormChange = (deps, payload) => {
  const { render, store } = deps;
  updatePopoverFieldValue({
    store,
    detail: payload._event.detail,
  });
  render();
};

export const handleEditInitialValueFormChange = (deps, payload) => {
  const { render, store } = deps;
  updatePopoverFieldValue({
    store,
    detail: payload._event.detail,
  });
  render();
};

export const handleOpenAddMaskClick = (deps, payload) => {
  const { render, store } = deps;
  store.startPendingTransitionMask({});
  store.setPopover({
    mode: "addMask",
    x: payload._event.clientX,
    y: payload._event.clientY,
    payload: {},
  });
  render();
};

export const handleAddMaskClick = (deps) => {
  const { appService, store } = deps;
  if (!isTransitionMaskComplete(store.selectMaskEditorTransitionMask())) {
    appService.showToast({
      message:
        selectCopy(deps).maskImageRequired ?? "Select an image for the mask.",
    });
    return;
  }

  store.commitPendingTransitionMask({});
  store.setSelectedMask({});
  store.closePopover();
  commitMaskChange(deps);
};

export const handleDisableMaskClick = (deps) => {
  const { store } = deps;
  store.disableTransitionMask({});
  store.closePopover();
  commitMaskChange(deps);
};

export const handleMaskRemoveRequestClick = (deps) => {
  const { render, store } = deps;
  store.openMaskRemoveConfirmDialog({});
  render();
};

export const handleMaskRemoveConfirmDialogClose = (deps) => {
  const { render, store } = deps;
  store.closeMaskRemoveConfirmDialog({});
  render();
};

export const handleMaskRemoveConfirmClick = (deps) => {
  const { store } = deps;
  store.disableTransitionMask({});
  store.closeMaskRemoveConfirmDialog({});
  store.closePopover();
  commitMaskChange(deps);
};

export const handleMaskKindChange = (deps, payload) => {
  const { store } = deps;
  store.setTransitionMaskKind({
    kind: resolveValueChange(payload),
  });
  commitMaskChange(deps);
};

export const handleMaskChannelChange = (deps, payload) => {
  const { store } = deps;
  store.setTransitionMaskChannel({
    channel: resolveValueChange(payload),
  });
  commitMaskChange(deps);
};

export const handleMaskInvertChange = (deps, payload) => {
  const { store } = deps;
  store.setTransitionMaskInvert({
    invert: resolveValueChange(payload) === "on",
  });
  commitMaskChange(deps);
};

export const handleMaskSampleChange = (deps, payload) => {
  const { store } = deps;
  store.setTransitionMaskSample({
    sample: resolveValueChange(payload),
  });
  commitMaskChange(deps);
};

export const handleMaskCombineChange = (deps, payload) => {
  const { store } = deps;
  store.setTransitionMaskCombine({
    combine: resolveValueChange(payload),
  });
  commitMaskChange(deps);
};

export const handleMaskSoftnessInput = (deps, payload) => {
  const { store } = deps;
  store.setTransitionMaskSoftness({
    softness: resolveValueChange(payload),
  });
  commitMaskChange(deps);
};

export const handleMaskProgressDurationInput = (deps, payload) => {
  const { store } = deps;
  store.setTransitionMaskProgressDuration({
    duration: resolveValueChange(payload),
  });
  commitMaskChange(deps);
};

export const handleMaskProgressEasingChange = (deps, payload) => {
  const { store } = deps;
  store.setTransitionMaskProgressEasing({
    easing: resolveValueChange(payload),
  });
  commitMaskChange(deps);
};

export const handleSingleMaskImageClick = (deps) => {
  const { render, store } = deps;
  openMaskImageSelector({
    render,
    store,
    target: "single",
    selectedImageId: store.selectMaskEditorTransitionMask()?.imageId,
  });
};

export const handleSingleMaskImageKeyDown = (deps, payload) => {
  const event = payload._event;
  if (event.key !== "Enter" && event.key !== " ") {
    return;
  }

  event.preventDefault();
  event.stopPropagation();
  handleSingleMaskImageClick(deps);
};

export const handleSequenceMaskAddClick = (deps) => {
  const { render, store } = deps;
  openMaskImageSelector({
    render,
    store,
    target: "sequence-add",
  });
};

export const handleSequenceMaskImageClick = (deps, payload) => {
  const { render, store } = deps;
  const index = resolveIndexFromDataset(payload);
  const transitionMask = store.selectMaskEditorTransitionMask();
  openMaskImageSelector({
    render,
    store,
    target: "sequence-item",
    index,
    selectedImageId: transitionMask?.imageIds?.[index],
  });
};

export const handleSequenceMaskRemoveClick = (deps, payload) => {
  payload._event.stopPropagation();
  const { store } = deps;
  store.removeTransitionMaskSequenceImage({
    index: resolveIndexFromDataset(payload),
  });
  commitMaskChange(deps);
};

export const handleSequenceMaskMoveUpClick = (deps, payload) => {
  payload._event.stopPropagation();
  const { store } = deps;
  store.moveTransitionMaskSequenceImageUp({
    index: resolveIndexFromDataset(payload),
  });
  commitMaskChange(deps);
};

export const handleSequenceMaskMoveDownClick = (deps, payload) => {
  payload._event.stopPropagation();
  const { store } = deps;
  store.moveTransitionMaskSequenceImageDown({
    index: resolveIndexFromDataset(payload),
  });
  commitMaskChange(deps);
};

export const handleCompositeMaskAddClick = (deps) => {
  const { render, store } = deps;
  openMaskImageSelector({
    render,
    store,
    target: "composite-add",
  });
};

export const handleCompositeMaskImageClick = (deps, payload) => {
  const { render, store } = deps;
  const index = resolveIndexFromDataset(payload);
  const transitionMask = store.selectMaskEditorTransitionMask();
  openMaskImageSelector({
    render,
    store,
    target: "composite-item",
    index,
    selectedImageId: transitionMask?.items?.[index]?.imageId,
  });
};

export const handleCompositeMaskRemoveClick = (deps, payload) => {
  payload._event.stopPropagation();
  const { store } = deps;
  store.removeTransitionMaskCompositeItem({
    index: resolveIndexFromDataset(payload),
  });
  commitMaskChange(deps);
};

export const handleCompositeMaskMoveUpClick = (deps, payload) => {
  payload._event.stopPropagation();
  const { store } = deps;
  store.moveTransitionMaskCompositeItemUp({
    index: resolveIndexFromDataset(payload),
  });
  commitMaskChange(deps);
};

export const handleCompositeMaskMoveDownClick = (deps, payload) => {
  payload._event.stopPropagation();
  const { store } = deps;
  store.moveTransitionMaskCompositeItemDown({
    index: resolveIndexFromDataset(payload),
  });
  commitMaskChange(deps);
};

export const handleCompositeMaskChannelChange = (deps, payload) => {
  const { store } = deps;
  store.updateTransitionMaskCompositeItemChannel({
    index: resolveIndexFromDataset(payload),
    channel: resolveValueChange(payload),
  });
  commitMaskChange(deps);
};

export const handleCompositeMaskInvertChange = (deps, payload) => {
  const { store } = deps;
  store.updateTransitionMaskCompositeItemInvert({
    index: resolveIndexFromDataset(payload),
    invert: resolveValueChange(payload) === "on",
  });
  commitMaskChange(deps);
};

export const handlePreviewImageClick = (deps, payload) => {
  const { render, store } = deps;
  const target = payload._event.currentTarget?.dataset?.target;
  if (!isPreviewImageSelectorTarget(target)) {
    return;
  }

  openMaskImageSelector({
    render,
    store,
    target,
    selectedImageId: store.selectPreviewImageId({ target }),
  });
};

export const handleMaskImageSelected = (deps, payload) => {
  const { render, store } = deps;
  store.setImageSelectorSelectedImageId({
    imageId: payload._event.detail?.imageId,
  });
  render();
};

export const handleMaskImageDoubleClick = (deps, payload) => {
  const imageId = payload?._event?.detail?.imageId;
  if (!imageId) {
    return;
  }

  deps.store.showFullImagePreview({ imageId });
  deps.render();
};

export const handleMaskImageFileExplorerClickItem = (deps, payload) => {
  const itemId = payload?._event?.detail?.itemId;
  if (!itemId) {
    return;
  }

  deps.refs.imageSelector?.transformedHandlers?.handleScrollToItem?.({
    itemId,
  });
  focusImageSelectorKeyboardScope(deps);
};

export {
  handleImageSelectorKeyboardScopeClick,
  handleImageSelectorKeyboardScopeKeyDown,
};

export const handleConfirmMaskImageSelection = async (deps) => {
  const { appService, graphicsService, projectService, render, store } = deps;
  const imageSelectorDialog = store.selectImageSelectorDialog();
  const { index, selectedImageId, target } = imageSelectorDialog;
  const isPreviewImageSelection = isPreviewImageSelectorTarget(target);

  if (target === "single" && !selectedImageId) {
    appService.showToast({
      message:
        selectCopy(deps).maskImageRequired ?? "Select an image for the mask.",
    });
    return;
  }

  if (target === "single") {
    store.setTransitionMaskImage({
      imageId: selectedImageId,
    });
  } else if (target === "sequence-add" && selectedImageId) {
    store.addTransitionMaskSequenceImage({
      imageId: selectedImageId,
    });
  } else if (target === "sequence-item") {
    store.updateTransitionMaskSequenceImage({
      index,
      imageId: selectedImageId,
    });
  } else if (target === "composite-add" && selectedImageId) {
    store.addTransitionMaskCompositeItem({
      imageId: selectedImageId,
    });
  } else if (target === "composite-item") {
    store.updateTransitionMaskCompositeItemImage({
      index,
      imageId: selectedImageId,
    });
  } else if (isPreviewImageSelection) {
    store.setPreviewImage({
      target,
      imageId: selectedImageId,
    });
  }

  store.hideImageSelectorDialog({});
  if (isPreviewImageSelection) {
    // A picked preview image saves on its own, but is not an edit to undo.
    scheduleEditorAutosave({ deps });
    invalidatePreview({
      store,
    });
    render();
    try {
      await renderPreviewForThumbnailCapture({
        graphicsService,
        projectService,
        resetCanvas: true,
        store,
      });
    } catch {
      appService?.showToast?.({
        message:
          selectCopy(deps).failedUpdatePreviewImage ??
          "Failed to update preview image.",
      });
    }
    return;
  }

  commitMaskChange({
    ...deps,
    render,
    store,
  });
};

export const handleCancelMaskImageSelection = (deps) => {
  const { render, store } = deps;
  store.hideImageSelectorDialog({});
  render();
};

export const handleCloseMaskImageSelectorDialog = (deps) => {
  const { render, store } = deps;
  store.hideImageSelectorDialog({});
  render();
};

export const handleMaskImagePreviewOverlayClick = (deps) => {
  deps.store.hideFullImagePreview();
  deps.render();
};

const playPreviewAnimation = async (deps) => {
  const { graphicsService, projectService, render, store } = deps;
  if (!graphicsService) {
    return;
  }

  if (store.selectPreviewPlaying()) {
    store.setPreviewPlaybackRequestId({ requestId: undefined });
    stopPreviewPlaybackIndicator({ preservePlayhead: true, store });
    render();
    return;
  }

  const durationMs = store.selectPreviewDurationMs();
  if (durationMs <= 0) {
    return;
  }

  const currentTimeMs = Number(store.selectPreviewPlayheadTimeMs());
  const startTimeMs = Number.isFinite(currentTimeMs)
    ? Math.min(Math.max(0, currentTimeMs), durationMs)
    : 0;
  const resolvedStartTimeMs = startTimeMs >= durationMs ? 0 : startTimeMs;

  const playbackRequestId = generateId();
  store.setPreviewPlaybackRequestId({
    requestId: playbackRequestId,
  });
  const isCurrentPlaybackRequest = () =>
    store.selectPreviewPlaybackRequestId() === playbackRequestId;

  const prepared = await preparePreviewPlaybackAtStart({
    graphicsService,
    projectService,
    startTimeMs: resolvedStartTimeMs,
    store,
    shouldContinue: isCurrentPlaybackRequest,
  });
  if (!prepared || !isCurrentPlaybackRequest()) {
    return;
  }

  render();

  await waitForPreviewPaint();
  if (!isCurrentPlaybackRequest()) {
    return;
  }

  graphicsService.setAnimationPlaybackMode("manual");
  store.setPreviewPlaybackMode({
    mode: "manual",
  });
  const rendered = await renderPreviewAnimationState({
    graphicsService,
    projectService,
    store,
    shouldContinue: isCurrentPlaybackRequest,
  });
  if (!rendered || !isCurrentPlaybackRequest()) {
    return;
  }

  graphicsService.setAnimationTime(resolvedStartTimeMs);

  store.startPreviewPlayback({
    startedAtMs: performance.now() - resolvedStartTimeMs,
    durationMs,
    timeMs: resolvedStartTimeMs,
  });
  schedulePreviewPlaybackIndicatorFrame({
    graphicsService,
    render,
    store,
  });
  render();
};

// Play is started from a button or shortcut that does not wait for it, so a
// preview that cannot render is explained here instead of failing silently.
export const handleReplayAnimation = async (deps) => {
  const { appService, i18n } = deps;
  try {
    await playPreviewAnimation(deps);
  } catch (error) {
    console.error("[animationEditor] Failed to play the preview", error);
    appService.reportError(error, {
      operation: "animationEditor.playPreview",
    });
    const copy = selectCopy(deps);
    appService.showAlert({
      title: copy.errorTitle ?? "Error",
      message: withErrorDetails(
        copy.failedRenderAnimationPreview ??
          "Failed to render animation preview.",
        error,
        i18n.appPage.errorDetailsLabel,
      ),
    });
  }
};

export const handleExportAnimationVideo = async (deps) => {
  const { appService, graphicsService, projectService, render, store } = deps;
  const copy = selectCopy(deps);
  if (!graphicsService || store.selectAnimationVideoExportInProgress()) {
    return;
  }

  const durationMs = store.selectPreviewDurationMs();
  if (durationMs <= 0) {
    appService.showToast({
      message:
        copy.failedExportAnimationVideo ?? "Failed to export animation video.",
      status: "error",
    });
    return;
  }

  store.setAnimationVideoExportInProgress({ inProgress: true });
  appService.showToast({
    message: copy.recordingAnimationVideo ?? "Recording animation video…",
    status: "info",
  });

  let recording;
  try {
    const playbackRequestId = generateId();
    store.setPreviewPlaybackRequestId({ requestId: playbackRequestId });
    const isCurrentPlaybackRequest = () =>
      store.selectPreviewPlaybackRequestId() === playbackRequestId;
    const prepared = await preparePreviewPlaybackAtStart({
      graphicsService,
      projectService,
      startTimeMs: 0,
      store,
      shouldContinue: isCurrentPlaybackRequest,
    });
    if (!prepared || !isCurrentPlaybackRequest()) {
      return;
    }

    graphicsService.setAnimationPlaybackMode("manual");
    const rendered = await renderPreviewAnimationState({
      graphicsService,
      projectService,
      store,
      shouldContinue: isCurrentPlaybackRequest,
    });
    if (!rendered || !isCurrentPlaybackRequest()) {
      return;
    }

    graphicsService.setAnimationTime(0);
    recording = graphicsService.startCanvasVideoRecording({ frameRate: 60 });
    await waitForPreviewPaint();
    if (!isCurrentPlaybackRequest()) {
      return;
    }

    store.startPreviewPlayback({
      startedAtMs: performance.now(),
      durationMs,
      timeMs: 0,
    });
    schedulePreviewPlaybackIndicatorFrame({
      graphicsService,
      render,
      store,
    });
    render();

    await new Promise((resolve) => {
      globalThis.setTimeout(resolve, durationMs);
    });
    if (!isCurrentPlaybackRequest()) {
      return;
    }

    stopPreviewPlaybackIndicator({ preservePlayhead: true, store });
    graphicsService.setAnimationTime(durationMs);
    await waitForPreviewPaint();
    const video = await recording.stop();
    recording = undefined;
    const { fileName, filter } = getAnimationVideoFileConfig({
      blob: video,
      name: store.selectAnimationName(),
    });
    const savedPath = await appService.saveFilePicker(video, fileName, {
      title: copy.saveAnimationVideoTitle ?? "Save animation video",
      filters: [filter],
    });
    if (!savedPath) {
      return;
    }

    appService.showToast({
      message: copy.animationVideoExported ?? "Animation video exported.",
      status: "success",
    });
  } catch {
    appService.showToast({
      message:
        copy.failedExportAnimationVideo ?? "Failed to export animation video.",
      status: "error",
    });
  } finally {
    store.setPreviewPlaybackRequestId({ requestId: undefined });
    stopPreviewPlaybackIndicator({ preservePlayhead: true, store });
    if (recording) {
      await recording.stop().catch(() => {});
    }
    store.setAnimationVideoExportInProgress({ inProgress: false });
    render();
  }
};

export const handleCaptureAnimationCanvas = async (deps) => {
  const { appService, graphicsService, store } = deps;
  const copy = selectCopy(deps);
  if (!graphicsService || store.selectAnimationCanvasCaptureInProgress()) {
    return;
  }

  store.setAnimationCanvasCaptureInProgress({ inProgress: true });
  try {
    const imageDataUrl = await graphicsService.extractBase64();
    const image = animationCanvasDataUrlToBlob(imageDataUrl);
    const animationName = sanitizeArtifactFileName(
      store.selectAnimationName(),
      {
        fallback: "animation",
      },
    );
    const savedPath = await appService.saveFilePicker(
      image,
      `${animationName}.png`,
      {
        title: copy.saveAnimationCanvasTitle ?? "Save animation canvas",
        filters: [
          { name: copy.pngFileTypeName ?? "PNG Image", extensions: ["png"] },
        ],
      },
    );
    if (!savedPath) {
      return;
    }

    appService.showToast({
      message: copy.animationCanvasCaptured ?? "Animation canvas captured.",
      status: "success",
    });
  } catch {
    appService.showToast({
      message:
        copy.failedCaptureAnimationCanvas ??
        "Failed to capture animation canvas.",
      status: "error",
    });
  } finally {
    store.setAnimationCanvasCaptureInProgress({ inProgress: false });
  }
};

export const handleTogglePreviewLoop = (deps) => {
  const { render, store } = deps;
  store.togglePreviewLoop({});
  render();
};

export const handleTimelineZoomButtonClick = (deps, payload) => {
  const { appService, refs, store, render } = deps;
  payload._event.stopPropagation();
  const rect = refs.timelineZoomButton.getBoundingClientRect();
  store.closePopover();
  store.setPopover({
    mode: "timelineZoom",
    x: getInlineEndX(rect, appService.getDocumentDirection()),
    y: rect.bottom,
  });
  render();
};

export const handleEditInitialValueFormSubmit = (deps, payload) => {
  const { render, store } = deps;
  const popover = store.selectPopover();
  const {
    payload: { side, property },
  } = popover;

  const { initialValue, valueSource } = mergeSubmittedFormValues({
    popover,
    payload,
  });
  const defaultInitialValue = store.selectDefaultInitialValue({ property });
  const finalInitialValue =
    valueSource === "default"
      ? undefined
      : initialValue === undefined || initialValue === ""
        ? defaultInitialValue
        : initialValue;

  store.updateInitialValue({
    side,
    property,
    initialValue: finalInitialValue,
  });
  invalidatePreview({
    store,
  });
  store.closePopover();
  render();
  queueEditorAutosave({
    deps,
  });
};
