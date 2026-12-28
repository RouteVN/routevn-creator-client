import { warnOnceIfAudioUnavailable } from "../../internal/ui/audioUnavailableNotice.js";
import { setSceneEditorPageLoading } from "../../internal/ui/sceneEditor/loadingProgress.js";
import { mountSceneEditorWindowLayout } from "./support/windowLayout.js";
import { getSceneStartupErrorMessage } from "./support/startupError.js";
import { filter, tap } from "rxjs";
import { createProjectStateStream } from "../../deps/services/shared/projectStateStream.js";
import { generateId } from "../../internal/id.js";
import { captureCanvasScreenImage } from "../../internal/runtime/graphicsEngineRuntime.js";
import {
  areSceneEditorLinesEqual,
  cloneSceneEditorLine,
  cloneSceneEditorLines,
  createSceneEditorDraftSection,
  ensureSceneEditorDraftSection,
  hasPendingSceneEditorDraftChanges,
  replaceSceneEditorDraftSectionLines,
  setSceneEditorDraftSectionCompositionState,
} from "../../internal/ui/sceneEditorLexical/draftSection.js";
import { createSceneEditorDraftPersistence } from "../../internal/ui/sceneEditorLexical/draftPersistence.js";
import {
  createEmptyContent,
  getLineDialogueContent,
  setEditedLineDialogueContent,
} from "../../internal/ui/sceneEditorLexical/contentModel.js";
import {
  diffSceneEditorSectionLines,
  getSceneEditorLineEditMergeKey,
  getSceneEditorRestoreFocus,
  restoreSceneEditorSectionLines,
} from "../../internal/ui/sceneEditorLexical/lineHistory.js";
import { getEditHistoryOwner } from "../../internal/editHistory.js";
import {
  resolveEditHistoryShortcut,
  selectEditHistoryCopy,
} from "../../internal/ui/editHistory.js";
import {
  findCharacterIdByShortcut,
  syncSceneEditorProjectState,
} from "../../internal/ui/sceneEditor/lineOperations.js";
import {
  emitSceneEditorTiming,
  getSceneEditorTimingDurationMs,
  getSceneEditorTimingNow,
} from "../../internal/ui/sceneEditor/sceneEditorTiming.js";
import {
  captureSceneEditorVisualSnapshots,
  cloneWithDiagnostics,
  flushSceneEditorCanvasRender,
  initializeSceneEditorPage,
  mountSceneEditorSubscriptions,
  resetSceneEditorRuntime,
  resolveSceneEditorEntrySelection,
  restoreSceneEditorFromPreview,
  updateSceneEditorSectionChanges,
  waitForSceneEditorCanvasRender,
} from "../../internal/ui/sceneEditor/runtime.js";
import {
  applyBackgroundTransformAnchorOrigin,
  applyBackgroundTransformDragChange,
  applyBackgroundTransformResizeChange,
  createActionItemWithInlineTransform,
  createBackgroundTransformEditorPositionPreviewCanvasState,
  createBackgroundWithInlineTransform,
  getBackgroundTransformDragModeFromTargetId,
  isBackgroundTransformResizeMode,
  normalizeBackgroundTransformEditorTransform,
} from "../../internal/ui/sceneEditor/backgroundTransformEditor.js";
import { getDefaultVisualLayoutTransform } from "../../internal/project/layout.js";
import { getScaledResourceSize } from "../../internal/resourceScale.js";
import {
  createSceneEditorSectionWithName,
  isSectionsOverviewOpen,
  reconcileSceneEditorSelection,
  scrollSceneEditorSectionTabIntoView,
  selectSceneEditorSection,
} from "../../internal/ui/sceneEditor/sectionOperations.js";
import {
  describeDraftSection,
  selectSceneEditorCopy,
} from "../../internal/ui/sceneEditor/sceneEditorCopy.js";
import { withErrorDetails } from "../../internal/errorDetails.js";
import { mergeSubmittedActions } from "../../internal/navigationActions.js";
import { keepControlOnFirstLine } from "../../internal/sectionAdvance.js";
import { createLayoutEditorSceneBackdrop } from "../../internal/layoutEditorSceneBackdrop.js";
import { isGraphicsUnavailableError } from "../../internal/graphicsErrors.js";
import {
  createSceneCanvasFileName,
  dataUrlToBlob,
} from "./support/sceneCanvasDownload.js";
const DEAD_END_TOOLTIP_CONTENT =
  "This section has no transition to another section.";
const MISSING_PROJECT_RESOLUTION_MESSAGE =
  "Project is missing required resolution settings.";
const SHOW_LINE_NUMBERS_CONFIG_KEY = "sceneEditor.showLineNumbers";
const IS_MUTED_CONFIG_KEY = "sceneEditor.isMuted";
const FONT_SIZE_CONFIG_KEY = "sceneEditor.fontSize";
const SCENE_EDITOR_FONT_SIZES = new Set(["xs", "sm", "md", "lg", "xl"]);
const SCENE_EDITOR_SELECTION_URL_SYNC_THROTTLE_MS = 250;
const SCENE_EDITOR_TEXT_CANVAS_RENDER_DEBOUNCE_MS = 100;
const SCENE_TEXT_STATS_REFRESH_DEBOUNCE_MS = 400;
const SCENE_TEXT_STATS_IDLE_TIMEOUT_MS = 1500;

const selectCopy = ({ i18n } = {}) => selectSceneEditorCopy(i18n);

const normalizeSceneEditorFontSize = (fontSize) =>
  SCENE_EDITOR_FONT_SIZES.has(fontSize) ? fontSize : "md";

const toPlainObject = (value) => {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value
    : {};
};

const normalizeTemporaryPresentationState = (detail = {}) => {
  return toPlainObject(detail.presentationState);
};

const requestTemporaryPresentationCanvasRender = (
  subject,
  { preserveAnimationPlayback = false, skipAnimations = false } = {},
) => {
  const renderPayload = {
    skipRender: true,
    skipAnimations,
  };

  if (preserveAnimationPlayback) {
    renderPayload.preserveAnimationPlayback = true;
  }

  subject?.dispatch?.("sceneEditor.renderCanvas", renderPayload);
};

const clearTemporaryPresentationPreview = ({ store, subject }) => {
  store.clearTemporaryPresentationState?.();
  requestTemporaryPresentationCanvasRender(subject, {
    preserveAnimationPlayback: true,
    skipAnimations: true,
  });
};

const cancelSceneTextStatsRefresh = (store) => {
  const handle = store.selectSceneTextStatsRefreshHandle?.();
  if (!handle) {
    return;
  }

  if (handle.type === "idle") {
    globalThis.cancelIdleCallback?.(handle.id);
  } else if (handle.type === "timeout") {
    globalThis.clearTimeout?.(handle.id);
  }

  store.clearSceneTextStatsRefreshHandle?.();
};

// Another scene can leave automatic advance or Auto mode on for this one, so
// the notice on a section without a Control waits until their lines are read.
// Only a scene with such a section reads them, once while it is open.
const readOtherScenes = async (deps) => {
  const { projectService, render, store } = deps;
  if (!store.selectShouldReadOtherScenes()) {
    return;
  }

  const sceneId = store.selectSceneId();
  const mountVersion = store.selectMountVersion();
  store.startReadingOtherScenes();
  try {
    const repository = await projectService.ensureRepository();
    const repositoryState = await repository.getContextState({
      sceneIds: store.selectOtherSceneIds(),
    });
    if (
      sceneId !== store.selectSceneId() ||
      mountVersion !== store.selectMountVersion()
    ) {
      return;
    }
    store.setOtherScenes({ repositoryState });
    render();
  } catch (error) {
    // Without them the scene gets no notice.
    console.warn("Failed to read the other scenes:", error);
  }
};

const recomputeSceneTextStats = (deps, { render = true } = {}) => {
  deps.store.refreshSceneTextStats?.();
  if (render) {
    deps.render?.();
  }
  // Follows every change to the lines, after a pause in typing.
  void readOtherScenes(deps);
};

const cacheCurrentSceneTextStats = async (deps) => {
  const { store, projectService } = deps;
  const sceneId = store.selectSceneId();
  if (!sceneId) {
    return;
  }

  const textStats = {
    ...store.selectSceneTextStats(),
    language: store.selectProjectLanguage(),
  };

  try {
    await projectService.cacheSceneTextStats({ sceneId, textStats });
  } catch (error) {
    console.warn("Failed to cache scene text count:", error);
  }
};

const refreshSceneTextStatsNow = (deps, options = {}) => {
  cancelSceneTextStatsRefresh(deps.store);
  recomputeSceneTextStats(deps, options);
};

const runScheduledSceneTextStatsRefresh = (deps, options = {}) => {
  const { store } = deps;

  if (typeof globalThis.requestIdleCallback !== "function") {
    recomputeSceneTextStats(deps, options);
    return;
  }

  const idleId = globalThis.requestIdleCallback(
    () => {
      store.clearSceneTextStatsRefreshHandle?.();
      recomputeSceneTextStats(deps, options);
    },
    { timeout: SCENE_TEXT_STATS_IDLE_TIMEOUT_MS },
  );
  store.setSceneTextStatsRefreshHandle?.({
    handle: { type: "idle", id: idleId },
  });
};

const scheduleSceneTextStatsRefresh = (
  deps,
  { debounceMs = SCENE_TEXT_STATS_REFRESH_DEBOUNCE_MS, render = true } = {},
) => {
  const { store } = deps;
  cancelSceneTextStatsRefresh(store);

  const timeoutId = globalThis.setTimeout?.(() => {
    store.clearSceneTextStatsRefreshHandle?.();
    runScheduledSceneTextStatsRefresh(deps, { render });
  }, debounceMs);

  if (timeoutId !== undefined) {
    store.setSceneTextStatsRefreshHandle?.({
      handle: { type: "timeout", id: timeoutId },
    });
    return;
  }

  recomputeSceneTextStats(deps, { render });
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
  return Object.values(refs || {}).flatMap((value) => flattenRefs(value));
};

const isLinesEditorRef = (element) => {
  return !!(
    element?.focusLine ||
    element?.scrollLineIntoView ||
    element?.focusContainer ||
    element?.getLines ||
    element?.getLinesSnapshot
  );
};

const getLinesEditorRef = (refs, { sectionId, lineId } = {}) => {
  const refElements = getRefElements(refs).filter(isLinesEditorRef);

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
      const editorLines =
        element?.getLines?.() ||
        element?.getLinesSnapshot?.() ||
        element?.lines;
      return Array.isArray(editorLines)
        ? editorLines.some((line) => line?.id === lineId)
        : false;
    });
    if (lineEditor) {
      return lineEditor;
    }
  }

  return refs?.linesEditor || refElements[0];
};

// The editor showing this section, and no other. getLinesEditorRef falls back
// to another editor, which would mix up sections while the editors on screen
// still belong to the previous scene.
const findSectionEditorRef = (refs, sectionId) => {
  if (!sectionId) {
    return undefined;
  }

  return getRefElements(refs)
    .filter(isLinesEditorRef)
    .find((element) => element?.dataset?.sectionId === sectionId);
};

const forEachLinesEditorRef = (refs, callback) => {
  getRefElements(refs).filter(isLinesEditorRef).forEach(callback);
};

const getSectionIdFromPayload = (payload) => {
  const event = payload?._event;
  return (
    event?.currentTarget?.dataset?.sectionId ||
    event?.target?.closest?.("[data-section-id]")?.dataset?.sectionId ||
    undefined
  );
};

const findSectionIdForLine = (store, lineId) => {
  if (!lineId) {
    return undefined;
  }

  const scene = store.selectScene?.();
  return scene?.sections?.find((section) =>
    section.lines?.some((line) => line.id === lineId),
  )?.id;
};

const findNextSectionFirstLineTarget = (store, { sectionId, lineId } = {}) => {
  if (!sectionId || !lineId) {
    return undefined;
  }

  const scene = store.selectScene?.();
  const sections = Array.isArray(scene?.sections) ? scene.sections : [];
  const sectionIndex = sections.findIndex(
    (section) => section.id === sectionId,
  );
  if (sectionIndex < 0) {
    return undefined;
  }

  const currentLines = Array.isArray(sections[sectionIndex]?.lines)
    ? sections[sectionIndex].lines
    : [];
  const lineIndex = currentLines.findIndex((line) => line.id === lineId);
  if (lineIndex < 0 || lineIndex < currentLines.length - 1) {
    return undefined;
  }

  for (const nextSection of sections.slice(sectionIndex + 1)) {
    const firstLine = Array.isArray(nextSection?.lines)
      ? nextSection.lines[0]
      : undefined;
    if (nextSection?.id && firstLine?.id) {
      return {
        sectionId: nextSection.id,
        lineId: firstLine.id,
      };
    }
  }

  return undefined;
};

const findPreviousSectionLastLineTarget = (
  store,
  { sectionId, lineId } = {},
) => {
  if (!sectionId || !lineId) {
    return undefined;
  }

  const scene = store.selectScene?.();
  const sections = Array.isArray(scene?.sections) ? scene.sections : [];
  const sectionIndex = sections.findIndex(
    (section) => section.id === sectionId,
  );
  if (sectionIndex < 0) {
    return undefined;
  }

  const currentLines = Array.isArray(sections[sectionIndex]?.lines)
    ? sections[sectionIndex].lines
    : [];
  const lineIndex = currentLines.findIndex((line) => line.id === lineId);
  if (lineIndex !== 0) {
    return undefined;
  }

  for (let index = sectionIndex - 1; index >= 0; index -= 1) {
    const previousSection = sections[index];
    const previousLines = Array.isArray(previousSection?.lines)
      ? previousSection.lines
      : [];
    const lastLine = previousLines[previousLines.length - 1];
    if (previousSection?.id && lastLine?.id) {
      return {
        sectionId: previousSection.id,
        lineId: lastLine.id,
      };
    }
  }

  return undefined;
};

const selectEditorTarget = (
  deps,
  { sectionId, lineId, payloadThrottleMs } = {},
) => {
  const { appService, store } = deps;
  const nextSectionId = sectionId || findSectionIdForLine(store, lineId);

  if (nextSectionId && nextSectionId !== store.selectSelectedSectionId?.()) {
    store.setSelectedSectionId?.({ selectedSectionId: nextSectionId });
  }

  if (lineId) {
    store.setSelectedLineId?.({ selectedLineId: lineId });
  }

  if (
    appService?.getPayload &&
    appService?.setPayload &&
    (nextSectionId || lineId)
  ) {
    const nextPayload = {
      ...appService.getPayload(),
      sectionId: nextSectionId || store.selectSelectedSectionId?.(),
    };

    if (lineId) {
      nextPayload.lineId = lineId;
    } else {
      delete nextPayload.lineId;
    }

    if (payloadThrottleMs > 0) {
      appService.setPayload(nextPayload, { throttleMs: payloadThrottleMs });
    } else {
      appService.setPayload(nextPayload);
    }
  }

  return nextSectionId;
};

const createDocumentDraftLine = ({ lineId, sectionId } = {}) => {
  const actions = {
    dialogue: {
      content: createEmptyContent(),
    },
  };

  return {
    id: lineId || generateId(),
    sectionId,
    actions,
  };
};

const getNestedPrimitiveEditor = (element) => {
  if (!element || typeof element.querySelector !== "function") {
    return undefined;
  }

  return (
    element.shadowRoot?.querySelector?.("rvn-lexical-scene-document-editor") ||
    element.querySelector?.("rvn-lexical-scene-document-editor")
  );
};

const getLiveLinesFromElement = (element) => {
  const editorElement = getNestedPrimitiveEditor(element) || element;
  return (
    editorElement?.getLines?.() ||
    editorElement?.getLinesSnapshot?.() ||
    editorElement?.lines
  );
};

const resolveActionTargetLineId = (store) => {
  return store.selectActionTargetLineId?.() || store.selectSelectedLineId();
};

const finalizeActionTargetLine = (store, lineId) => {
  if (lineId) {
    store.setSelectedLineId({ selectedLineId: lineId });
  }
  store.clearActionTargetLineId?.();
};

const reconcileDraftSectionForSection = (deps, sectionId) => {
  const { store } = deps;
  const selectedDraftSection = store.selectDraftSection?.();
  const targetSectionId =
    sectionId ||
    store.selectSelectedSectionId?.() ||
    selectedDraftSection?.sectionId;
  const existingDraftSection =
    store.selectDraftSectionBySectionId?.({ sectionId: targetSectionId }) ||
    (selectedDraftSection?.sectionId === targetSectionId
      ? selectedDraftSection
      : undefined);
  const sceneId = store.selectSceneId?.() || existingDraftSection?.sceneId;

  if (!sceneId || !targetSectionId) {
    store.clearDraftSection?.();
    return undefined;
  }

  const committedScene = store.selectCommittedScene?.();
  const committedSection = committedScene?.sections?.find(
    (section) => section.id === targetSectionId,
  );
  const draftSourceSection =
    committedSection ||
    (existingDraftSection ? { lines: existingDraftSection.lines } : undefined);
  const nextDraftSection = ensureSceneEditorDraftSection({
    draftSection: existingDraftSection,
    sceneId,
    sectionId: targetSectionId,
    section: draftSourceSection,
    revision: store.selectRepositoryRevision?.(),
  });
  store.setDraftSection({ draftSection: nextDraftSection });
  return nextDraftSection;
};

const syncDraftSectionFromLines = (deps, liveLines, { sectionId } = {}) => {
  const { store } = deps;
  const targetSectionId = sectionId || store.selectSelectedSectionId?.();
  const draftSection =
    store.selectDraftSectionBySectionId?.({ sectionId: targetSectionId }) ||
    reconcileDraftSectionForSection(deps, targetSectionId);

  if (!draftSection || !Array.isArray(liveLines) || liveLines.length === 0) {
    return draftSection;
  }

  if (areSceneEditorLinesEqual(draftSection.lines, liveLines)) {
    return draftSection;
  }

  const nextDraftSection = replaceSceneEditorDraftSectionLines(draftSection, {
    lines: liveLines,
    source: "live-editor",
    dirty: true,
  });
  store.setDraftSection({ draftSection: nextDraftSection });
  recordSceneEditorLineEdit(deps, nextDraftSection);
  return nextDraftSection;
};

// Saves read the section's own editor only: lines from another section's
// editor would be saved over this section's lines.
const syncDraftSectionFromLiveEditor = (deps, { sectionId } = {}) => {
  const { refs, store } = deps;
  const targetSectionId = sectionId || store.selectSelectedSectionId?.();
  const linesEditorRef = findSectionEditorRef(refs, targetSectionId);
  const liveLines = getLiveLinesFromElement(linesEditorRef);
  return syncDraftSectionFromLines(deps, liveLines, {
    sectionId: targetSectionId,
  });
};

const focusLinesEditorLine = (refs, payload = {}) => {
  const linesEditorRef = getLinesEditorRef(refs, payload);
  if (!linesEditorRef) {
    return;
  }

  linesEditorRef.focusLine(payload);
};

const scrollLinesEditorLineIntoView = (
  refs,
  lineId,
  sectionId,
  options = {},
) => {
  const linesEditorRef = getLinesEditorRef(refs, { lineId, sectionId });
  if (!linesEditorRef || !lineId) {
    return;
  }

  linesEditorRef.scrollLineIntoView({ lineId, ...options });
};

const getSceneEditorSectionsScrollContainer = (refs) => {
  return (
    refs?.sceneEditorSectionsScroll ||
    getRefElements(refs).find(
      (element) => element?.id === "sceneEditorSectionsScroll",
    ) ||
    refs?.sceneEditorLeftEditor?.querySelector?.("#sceneEditorSectionsScroll")
  );
};

const resetSceneEditorSectionsScroll = (refs) => {
  const scrollContainer = getSceneEditorSectionsScrollContainer(refs);
  if (!scrollContainer) {
    return;
  }

  const previousScrollBehavior = scrollContainer.style?.scrollBehavior;
  if (scrollContainer.style) {
    scrollContainer.style.scrollBehavior = "auto";
  }
  scrollContainer.scrollTop = 0;
  scrollContainer.scrollTo?.({
    top: 0,
    left: scrollContainer.scrollLeft ?? 0,
    behavior: "auto",
  });
  if (scrollContainer.style) {
    scrollContainer.style.scrollBehavior = previousScrollBehavior;
  }
};

export const scrollEntrySelectionIntoView = (deps) => {
  const { refs, store } = deps;
  const selectedSectionId = store.selectSelectedSectionId?.();
  const scene = store.selectScene?.();
  const firstSectionId = scene?.sections?.[0]?.id;
  if (!selectedSectionId || selectedSectionId === firstSectionId) {
    resetSceneEditorSectionsScroll(refs);
    return;
  }

  scrollSceneEditorSectionTabIntoView(deps, selectedSectionId);
};

const focusLinesEditorContainer = (refs, sectionId) => {
  const linesEditorRef = getLinesEditorRef(refs, { sectionId });
  if (!linesEditorRef?.focusContainer) {
    return;
  }

  linesEditorRef.focusContainer();
  requestAnimationFrame(() => {
    linesEditorRef.focusContainer();
  });
};

const blurLinesEditorFocus = (refs) => {
  forEachLinesEditorRef(refs, (linesEditorRef) => {
    linesEditorRef.blurEditor?.({
      lineId: linesEditorRef.getSelectedLineId?.(),
    });
  });
};

const prepareActionsDialogOpen = (deps, lineId) => {
  const { appService, refs, store } = deps;
  if (lineId) {
    store.setActionTargetLineId({ lineId });
  }
  blurLinesEditorFocus(refs);
  appService.blurActiveElement();
};

const shouldAnimateLineNavigation = (
  store,
  { previousLineId, nextLineId } = {},
) => {
  if (!previousLineId || !nextLineId || previousLineId === nextLineId) {
    return false;
  }

  const scene = store.selectScene();
  const currentSection = scene?.sections?.find(
    (section) => section.id === store.selectSelectedSectionId?.(),
  );
  const currentLines = Array.isArray(currentSection?.lines)
    ? currentSection.lines
    : [];
  const previousLineIndex = currentLines.findIndex(
    (line) => line.id === previousLineId,
  );
  const nextLineIndex = currentLines.findIndex(
    (line) => line.id === nextLineId,
  );

  if (previousLineIndex < 0 || nextLineIndex < 0) {
    return false;
  }

  return nextLineIndex === previousLineIndex + 1;
};

const dispatchLineNavigationRender = (
  subject,
  store,
  { previousLineId, nextLineId, skipRender = false } = {},
) => {
  if (!nextLineId || previousLineId === nextLineId) {
    return;
  }

  const skipAnimations = !shouldAnimateLineNavigation(store, {
    previousLineId,
    nextLineId,
  });

  subject.dispatch("sceneEditor.renderCanvas", {
    skipRender,
    syncPresentationState: true,
    skipAnimations,
    preserveAnimationPlayback: skipAnimations,
  });
};

// The command layer words its refusals in English, for logs. A refusal the
// user can resolve is explained here in their language instead.
const getSceneEditorCommandRefusalMessage = (copy, code) => {
  if (code === "last_section") {
    return (
      copy.cannotDeleteLastSection ?? "A scene must keep at least one section."
    );
  }
  if (code === "section_referenced") {
    return (
      copy.cannotDeleteReferencedSection ??
      "This section can't be deleted because another section links to it. Remove those links first."
    );
  }

  return undefined;
};

// Thrown by `assertSceneEditorCommandResult` once the user has been told why a
// command was refused. It stops the save that ran the command, and
// `persistSceneEditorCommand` then ends the action without reporting an error.
class SceneEditorCommandRefusedError extends Error {}

const assertSceneEditorCommandResult = (
  result,
  { appService, copy, fallbackMessage } = {},
) => {
  if (result?.valid !== false) {
    return result;
  }

  const { code, message, details } = result.error ?? {};
  const error = new SceneEditorCommandRefusedError(message ?? fallbackMessage);
  error.code = code ?? "validation_failed";
  error.details = details;

  const refusalMessage = getSceneEditorCommandRefusalMessage(copy, code);
  if (refusalMessage === undefined) {
    console.error("[sceneEditor] Command refused", result);
  }
  appService.showAlert({
    message:
      refusalMessage ??
      withErrorDetails(
        fallbackMessage,
        message === undefined ? undefined : error,
        copy.errorDetailsLabel ?? "Details:",
      ),
    title: copy.errorTitle ?? "Error",
  });
  throw error;
};

const isMissingProjectResolutionError = (error) => {
  const message = String(error?.message || "").toLowerCase();
  return (
    message.includes("project resolution is required") &&
    message.includes("width") &&
    message.includes("height")
  );
};

// Takes the project state into the store. While a scene switch loads the next
// scene, the project state can hold that scene's lines and none of the scene
// still in the store: see syncSceneEditorProjectPayload. The switch takes it
// once the project has the lines of the scene it shows.
const syncStoreProjectState = (store, projectService) => {
  if (store.selectIsNextSceneLoading?.() && store.selectSceneId()) {
    return;
  }
  syncSceneEditorProjectState(store, projectService);
};

const reconcileCurrentEditorSession = (deps) => {
  // The store's committed lines are out of date until the switch ends, so a
  // saved draft keeps its own.
  if (deps.store.selectIsNextSceneLoading?.()) {
    return;
  }
  reconcileDraftSectionForSection(deps, deps.store.selectSelectedSectionId?.());
};

// Keeps the open scene's undo history for coming back to it, as the page or
// the scene is left.
const retainSceneEditorHistory = (deps) => {
  const { appService, store } = deps;
  appService.retainEditHistory({
    owner: getEditHistoryOwner("scene", store.selectSceneId()),
    history: store.selectEditHistory(),
  });
};

// Takes back the history kept for the scene now open.
const resumeSceneEditorHistory = (deps) => {
  const { appService, store } = deps;
  store.resumeEditHistory({
    retainedEditHistory: appService.getRetainedEditHistory({
      owner: getEditHistoryOwner("scene", store.selectSceneId()),
    }),
  });
};

// Puts a section whose draft could not be saved back to its stored lines, in
// the store and in the editor showing it.
const revertFailedDraftSection = (deps, { draftSection }) => {
  const { appService, projectService, refs, store, subject } = deps;
  const { sceneId, sectionId } = draftSection;
  // A history kept for this scene could bring the dropped lines back.
  appService.clearRetainedEditHistory({
    owner: getEditHistoryOwner("scene", sceneId),
  });

  syncStoreProjectState(store, projectService);

  const isCurrentScene = store.selectSceneId() === sceneId;
  const committedSection = isCurrentScene
    ? store
        .selectCommittedScene()
        ?.sections?.find((section) => section.id === sectionId)
    : undefined;
  if (committedSection) {
    store.setDraftSection({
      draftSection: createSceneEditorDraftSection({
        sceneId,
        sectionId,
        section: committedSection,
        revision: store.selectRepositoryRevision(),
      }),
    });
  } else {
    store.removeDraftSection({ sceneId, sectionId });
  }
  if (!isCurrentScene) {
    return;
  }

  store.resetEditHistory();
  findSectionEditorRef(refs, sectionId)?.replaceLines({
    lines: committedSection?.lines ?? [],
  });
  reconcileSceneEditorSelection(store);
  scheduleSceneTextStatsRefresh(deps);
  subject.dispatch("sceneEditor.renderCanvas", {
    skipRender: true,
    syncPresentationState: true,
    skipAnimations: true,
  });
};

const {
  cancelSceneEditorDraftFlush,
  flushSceneEditorDrafts,
  hasUnsavedSceneEditorChanges,
  runAfterSceneEditorDraftSave,
  runSceneEditorPersistence,
  scheduleSceneEditorDraftFlush,
  waitForSceneEditorPersistence,
} = createSceneEditorDraftPersistence({
  syncDraftSectionFromLiveEditor,
  syncStoreProjectState,
  reconcileCurrentEditorSession,
  revertFailedDraftSection,
  describeDraftSection,
  onDidFlush: async (deps) => {
    refreshSceneTextStatsNow(deps, { render: false });
    await cacheCurrentSceneTextStats(deps);
  },
});

// Runs the save for an action, and resolves to whether the command went
// through. When the command layer refused it, the user was already told why,
// so this resolves to false and the action ends there. Any other failure is
// thrown.
const persistSceneEditorCommand = async (deps, task, options) => {
  try {
    await runSceneEditorPersistence(deps, task, options);
    return true;
  } catch (error) {
    if (error instanceof SceneEditorCommandRefusedError) {
      return false;
    }
    throw error;
  }
};

// Takes the project's lines into the page, under the drafts not saved yet.
const takeProjectStateIntoPage = (deps) => {
  const { store, projectService } = deps;
  syncStoreProjectState(store, projectService);
  reconcileCurrentEditorSession(deps);
};

// What the page works out from its lines: what each line changes, from the
// canvas's engine, and the scene's text stats.
const refreshSceneEditorLineSummaries = async (deps) => {
  await updateSceneEditorSectionChanges(deps);
  refreshSceneTextStatsNow(deps, { render: false });
  await cacheCurrentSceneTextStats(deps);
};

const refreshSceneEditorStateFromProject = async (deps) => {
  takeProjectStateIntoPage(deps);
  await refreshSceneEditorLineSummaries(deps);
};

const SCENE_EDITOR_TEXT_EDITOR_TAG_NAME = "rvn-lexical-scene-document-editor";

const selectPageSectionLines = (store) =>
  Object.fromEntries(
    (store.selectScene()?.sections ?? []).map((section) => [
      section.id,
      section.lines ?? [],
    ]),
  );

// Records an edit to the lines as an undo step, given the lines of the
// sections it may have changed, against their baselines. Typing in one line
// less than a second apart is one step. A composition is recorded once it
// ends, and an edit that changes nothing is not a step.
const recordSceneEditorLineEdits = (deps, sectionLines) => {
  const { store } = deps;
  const baselines = store.selectLineEditBaselines({
    sectionIds: Object.keys(sectionLines),
  });
  const before = {};
  const after = {};
  for (const [sectionId, lines] of Object.entries(sectionLines)) {
    const step = diffSceneEditorSectionLines({
      sectionId,
      before: baselines[sectionId],
      after: lines,
    });
    Object.assign(before, step.before);
    Object.assign(after, step.after);
  }
  store.recordLineEdit({
    before,
    after,
    mergeKey: getSceneEditorLineEditMergeKey(before, after),
    time: Date.now(),
    baselines: sectionLines,
  });
};

const recordSceneEditorLineEdit = (deps, draftSection) => {
  if (draftSection.isComposing) {
    return;
  }
  recordSceneEditorLineEdits(deps, {
    [draftSection.sectionId]: draftSection.lines,
  });
};

const findSceneLine = (store, lineId) =>
  store
    .selectScene()
    ?.sections?.flatMap((section) => section.lines ?? [])
    .find((line) => line.id === lineId);

// A dirty draft hides its section's saved lines, actions included. After a
// command saved a line's actions, a draft that is still dirty, such as from
// typing while drafts saved, takes them and keeps its unsaved text.
const takeSavedLineActionsIntoDraft = (deps, lineId) => {
  const { store } = deps;
  const sectionId = findSectionIdForLine(store, lineId);
  const draftSection = store.selectDraftSectionBySectionId({ sectionId });
  const savedLine = store
    .selectCommittedScene()
    ?.sections?.find((section) => section.id === sectionId)
    ?.lines?.find((line) => line.id === lineId);
  if (!draftSection?.dirty || !savedLine) {
    return;
  }
  const lines = draftSection.lines.map((line) =>
    line.id === lineId
      ? setEditedLineDialogueContent(
          cloneSceneEditorLine({
            id: lineId,
            sectionId: line.sectionId,
            actions: savedLine.actions ?? {},
          }),
          getLineDialogueContent(line),
        )
      : line,
  );
  store.setDraftSection({
    draftSection: replaceSceneEditorDraftSectionLines(draftSection, {
      lines,
      source: draftSection.lastSource,
      dirty: true,
    }),
  });
};

const isStoredSceneLine = (store, lineId) =>
  store
    .selectCommittedScene()
    ?.sections?.some((section) =>
      section.lines?.some((line) => line.id === lineId),
    ) === true;

// A line command saves through `projectService` directly: it already runs in
// the save queue. A refusal the user was told about ends it, and resolves to
// false.
const saveLineCommand = async (task) => {
  try {
    await task();
    return true;
  } catch (error) {
    if (error instanceof SceneEditorCommandRefusedError) {
      return false;
    }
    throw error;
  }
};

// Runs a line action command for `lineId` as an undo step. The line id is
// read before anything is awaited, since the selection can move meanwhile.
// The command takes its place in the save queue at once, so leaving the page
// waits for it. When its turn comes, pending drafts are saved first, so the
// command applies to the lines the page shows. A line that is then neither
// shown nor stored is gone: its section could not be saved, which was
// reported, or it was deleted, with its section or by an edit saved before
// the command's turn. Its command does not run, and neither does one whose
// draft save failed outright.
const runRecordedLineCommand = async (deps, { lineId }, command) => {
  const { store } = deps;
  store.setLineCommandRunning({ running: true });
  try {
    return await runAfterSceneEditorDraftSave(
      deps,
      { sectionId: findSectionIdForLine(store, lineId) },
      async () => {
        const line = findSceneLine(store, lineId);
        if (!line && !isStoredSceneLine(store, lineId)) {
          clearTemporaryPresentationPreview(deps);
          return undefined;
        }
        store.setEditHistoryBaselines({
          baselines: selectPageSectionLines(store),
        });
        try {
          return await command({ lineId, line });
        } finally {
          takeSavedLineActionsIntoDraft(deps, lineId);
        }
      },
    );
  } finally {
    // However the command ended, saved, refused, failed or skipped, the
    // actions dialog it came from is closed, so its line must not keep undo
    // off. A failure still goes on to be reported.
    if (store.selectActionTargetLineId?.() === lineId) {
      store.clearActionTargetLineId?.();
    }
    recordSceneEditorLineEdits(deps, selectPageSectionLines(store));
    store.setLineCommandRunning({ running: false });
  }
};

// Undo and redo behave like an edit: the restored lines go into the drafts
// and the editors at once, and the draft flush saves them with all of their
// actions. A step whose sections are gone, such as a deleted section, is
// dropped.
const runSceneEditorHistoryStep = (deps, direction) => {
  const { appService, i18n, refs, render, store, subject } = deps;
  if (store.selectIsEditHistoryBlocked() || isSectionsOverviewOpen(store)) {
    return;
  }
  const step = store.selectEditHistoryStep({ direction });
  if (!step) {
    return;
  }

  const target = direction === "undo" ? step.before : step.after;
  const previous = direction === "undo" ? step.after : step.before;
  const stepSectionIds = new Set(
    [...Object.values(target), ...Object.values(previous)]
      .filter(Boolean)
      .map((entry) => entry.sectionId),
  );
  const sections = (store.selectScene()?.sections ?? []).filter((section) =>
    stepSectionIds.has(section.id),
  );
  if (sections.length === 0) {
    const copy = selectEditHistoryCopy(i18n);
    store.dropEditHistoryStep({ direction });
    render();
    appService.showToast({
      message:
        direction === "undo"
          ? copy.undoUnavailableMessage
          : copy.redoUnavailableMessage,
    });
    return;
  }

  const restoredSections = sections.map((section) => {
    const draftSection = reconcileDraftSectionForSection(deps, section.id);
    const lines = restoreSceneEditorSectionLines({
      sectionId: section.id,
      lines: draftSection.lines,
      target,
    });
    store.setDraftSection({
      draftSection: replaceSceneEditorDraftSectionLines(draftSection, {
        lines,
        source: "structure",
        dirty: true,
        actionLineIds: Object.values(target)
          .filter((entry) => entry?.sectionId === section.id)
          .map((entry) => entry.line.id),
      }),
    });
    return { id: section.id, lines };
  });
  store.moveEditHistoryStep({
    direction,
    baselines: Object.fromEntries(
      restoredSections.map((section) => [section.id, section.lines]),
    ),
  });
  const focus = getSceneEditorRestoreFocus({
    sections: restoredSections,
    target,
    previous,
  });
  const previousSectionId = store.selectSelectedSectionId();
  if (focus) {
    selectEditorTarget(deps, {
      sectionId: focus.sectionId,
      lineId: focus.lineId,
    });
  }
  render();

  // Setting lines keeps a focused editor's own text, so the restored lines
  // are loaded into the editors directly.
  for (const section of restoredSections) {
    const linesEditorRef = getLinesEditorRef(refs, { sectionId: section.id });
    if (linesEditorRef?.dataset?.sectionId !== section.id) {
      continue;
    }
    const isFocusSection = focus?.sectionId === section.id;
    linesEditorRef.replaceLines({
      lines: section.lines,
      lineId: isFocusSection ? focus.lineId : undefined,
      cursorPosition: isFocusSection ? focus.cursorPosition : undefined,
    });
  }
  // A change in another section moves the caret there.
  if (focus && focus.sectionId !== previousSectionId) {
    focusLinesEditorLine(refs, focus);
  }
  scheduleSceneTextStatsRefresh(deps);
  subject.dispatch("sceneEditor.renderCanvas", {
    skipRender: true,
    syncPresentationState: true,
    skipAnimations: true,
  });
  scheduleSceneEditorDraftFlush(deps, {
    reason: "structure",
  });
};

export const handleUndoButtonClick = (deps) =>
  runSceneEditorHistoryStep(deps, "undo");

export const handleRedoButtonClick = (deps) =>
  runSceneEditorHistoryStep(deps, "redo");

// Keeps the text editor focused, so undo can put the caret back.
export const handleEditHistoryButtonMouseDown = (_deps, payload) => {
  payload._event.preventDefault();
};

export const handleEditHistoryShortcutKeyDown = (deps, payload) => {
  const event = payload._event;
  const direction = resolveEditHistoryShortcut(event, {
    textEditorTagName: SCENE_EDITOR_TEXT_EDITOR_TAG_NAME,
  });
  if (!direction) {
    return;
  }
  event.preventDefault();
  runSceneEditorHistoryStep(deps, direction);
};

const syncSceneEditorProjectPayload = async (deps, payload = {}) => {
  const { store, render, subject } = deps;
  // While a scene switch loads the next scene, the project state holds that
  // scene's lines and none of the scene still in the store. Applied, it would
  // show that scene's sections empty, and refresh its drafts to empty ones.
  // The switch applies the project state once the store has the next scene.
  if (store.selectIsNextSceneLoading()) {
    return;
  }

  const pendingDraftSections = store.selectPendingDraftSections?.() || [];
  const hadPendingSessionChanges =
    pendingDraftSections.length > 0 ||
    hasPendingSceneEditorDraftChanges(store.selectDraftSection());
  const { repositoryState, domainState, revision } = payload;

  store.setRepositoryState({ repository: repositoryState });
  store.setDomainState({ domainState });
  store.setRepositoryRevision({ revision });

  if (!store.selectSceneId()) {
    return;
  }

  reconcileCurrentEditorSession(deps);
  reconcileSceneEditorSelection(store);
  await updateSceneEditorSectionChanges(deps);

  if (hadPendingSessionChanges) {
    recomputeSceneTextStats(deps, { render: false });
    subject.dispatch("sceneEditor.renderCanvas", {
      skipRender: true,
      syncPresentationState: true,
      skipAnimations: true,
    });
    return;
  }

  refreshSceneTextStatsNow(deps, { render: false });
  await cacheCurrentSceneTextStats(deps);
  render();
  subject.dispatch("sceneEditor.renderCanvas", {
    skipAnimations: true,
  });
};

const normalizeRoutePath = (path) => String(path || "").replace(/\/+$/, "");

const getSceneEditorRoutePayload = (eventPayload = {}) => {
  if (normalizeRoutePath(eventPayload.path) !== "/project/scene-editor") {
    return undefined;
  }

  return eventPayload.payload || {};
};

// The page is saved, not left: for the app going to the background or quitting.
const SAVE_ONLY_NAVIGATION_REASONS = new Set(["background", "quit"]);

// Before the app is suspended or quits there may be no later autosave, and
// the process may end: save the drafts, wait for every save already queued,
// such as a line action still being written, and save again what was typed
// meanwhile (a flush keeps such lines for the next autosave), a few times at
// most.
const MAX_SUSPEND_SAVE_PASSES = 3;

const saveSceneEditorBeforeSuspend = async (deps) => {
  for (let pass = 0; pass < MAX_SUSPEND_SAVE_PASSES; pass += 1) {
    await flushSceneEditorDrafts(deps, { force: true });
    await waitForSceneEditorPersistence(deps);
    if (deps.store.selectPendingDraftSections().length === 0) {
      return;
    }
  }
};

export const prepareSceneEditorNavigation = async (
  deps,
  { path, payload, reason } = {},
) => {
  if (SAVE_ONLY_NAVIGATION_REASONS.has(reason)) {
    await saveSceneEditorBeforeSuspend(deps);
    return;
  }
  const currentProjectId =
    deps.projectService.getEnsuredProjectId?.() ??
    deps.appService?.getCurrentProjectId?.();
  if (
    normalizeRoutePath(path) === "/project/scene-editor" &&
    payload?.p === currentProjectId
  ) {
    return;
  }

  cancelSceneTextStatsRefresh(deps.store);
  await flushSceneEditorDrafts(deps, { force: true });
  // A line action still waiting to be saved must reach this project before
  // the page leaves it, or it would run against the next project opened.
  await waitForSceneEditorPersistence(deps);
  refreshSceneTextStatsNow(deps, { render: false });
  await cacheCurrentSceneTextStats(deps);
};

// Loads a scene and shows it, unless `isReplaced` says that another scene was
// asked for meanwhile. That request then ends the load and the loading state.
const showScene = async (
  deps,
  { sceneId, sectionId, entryLineId, routePayload },
  { isReplaced },
) => {
  const { store, projectService, appService, render, subject } = deps;
  const isOpenScene = sceneId === store.selectSceneId();

  // Loading the next scene notifies the project state before the store has
  // the next scene, see syncSceneEditorProjectPayload.
  store.startNextSceneLoad();
  await projectService.setActiveSceneId(sceneId);
  if (isReplaced()) {
    return;
  }

  const repositoryState = syncSceneEditorProjectState(store, projectService);
  if (!repositoryState.scenes?.items?.[sceneId]) {
    throw new Error("Scene not found");
  }
  if (!isOpenScene) {
    retainSceneEditorHistory(deps);
    store.setSceneId({ sceneId });
    resumeSceneEditorHistory(deps);
  }
  store.finishNextSceneLoad();

  const entrySelection = resolveSceneEditorEntrySelection(store.selectScene(), {
    sectionId,
    entryLineId,
  });
  store.setSelectedSectionId({
    selectedSectionId: entrySelection.sectionId,
  });
  store.setSelectedLineId({ selectedLineId: entrySelection.lineId });

  const nextPayload = {
    ...appService.getPayload(),
    ...routePayload,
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

  reconcileCurrentEditorSession(deps);
  await updateSceneEditorSectionChanges(deps);
  refreshSceneTextStatsNow(deps, { render: false });
  await cacheCurrentSceneTextStats(deps);
  if (isReplaced()) {
    return;
  }

  setSceneEditorPageLoading(deps, false);
  render();
  if (!isOpenScene) {
    scrollEntrySelectionIntoView(deps);
  }
  subject.dispatch("sceneEditor.renderCanvas", {
    skipAnimations: true,
  });
};

// The scene still in the store, at the line selected in it.
const selectOpenSceneEntry = (store) => ({
  sceneId: store.selectSceneId(),
  sectionId: store.selectSelectedSectionId(),
  entryLineId: store.selectSelectedLineId(),
});

export const syncSceneEditorRoutePayload = async (deps, routePayload = {}) => {
  const { store, appService, render } = deps;
  const nextSceneId = routePayload.s || routePayload.sceneId;
  const isOpenScene = nextSceneId === store.selectSceneId();

  // The open scene is already shown, unless this request replaces one for
  // another scene that is still loading. That one then stops, and this one
  // ends the loading state and loads the open scene in the project again.
  if (!nextSceneId || (isOpenScene && !store.selectIsScenePageLoading())) {
    return;
  }

  store.advanceSceneRequest();
  const requestCount = store.selectSceneRequestCount();
  const isReplaced = () => requestCount !== store.selectSceneRequestCount();

  setSceneEditorPageLoading(deps, true);
  if (store.selectPreviewScene?.().previewVisible) {
    // The preview has the graphics. This closes it, and gives them back to
    // the page's canvas.
    void restoreSceneEditorFromPreview(deps);
  }
  store.closeSectionsOverviewPanel?.();
  store.hideDropdownMenu?.();
  store.hidePopover?.();
  store.hideSectionCreateDialog?.();
  store.hideSectionMoveSceneDialog?.();
  store.hideSceneSettingsDialog?.();
  store.closeBackgroundTransformEditor?.();
  store.clearTemporaryPresentationState?.();
  store.clearActionTargetLineId?.();
  render();

  try {
    await flushSceneEditorDrafts(deps, { force: true });
    refreshSceneTextStatsNow(deps, { render: false });
    await cacheCurrentSceneTextStats(deps);
    if (isReplaced()) {
      return;
    }

    const entry = isOpenScene
      ? selectOpenSceneEntry(store)
      : {
          sceneId: nextSceneId,
          sectionId: routePayload.sectionId,
          entryLineId: routePayload.entryLineId,
        };
    await showScene(deps, { ...entry, routePayload }, { isReplaced });
  } catch (error) {
    if (isReplaced()) {
      console.warn("[sceneEditor] Replaced scene switch failed", error);
      return;
    }

    if (!store.selectIsNextSceneLoading()) {
      setSceneEditorPageLoading(deps, false);
      render();
      throw error;
    }

    // The next scene could not be loaded, so the open one stays.
    try {
      await showScene(deps, selectOpenSceneEntry(store), { isReplaced });
    } catch (openSceneError) {
      console.error("[sceneEditor] Failed to keep scene open", openSceneError);
      if (!isReplaced()) {
        leaveToScenes(appService);
      }
    }
    throw error;
  }
};

const BACKGROUND_TRANSFORM_EDITOR_RENDER_PAYLOAD = {
  skipRender: true,
  skipAnimations: true,
  skipAudio: true,
};

const requestBackgroundTransformEditorCanvasRender = (
  subject,
  renderPayload = {},
) => {
  subject?.dispatch?.("sceneEditor.renderCanvas", {
    ...BACKGROUND_TRANSFORM_EDITOR_RENDER_PAYLOAD,
    ...renderPayload,
  });
};

const renderBackgroundTransformPositionPreview = (
  deps,
  { transform, startTransform } = {},
) => {
  const { graphicsService, store } = deps;
  if (store.selectIsCanvasUnavailable()) {
    return false;
  }
  const renderState = graphicsService?.engineSelectRenderState?.();
  if (!renderState || !startTransform) {
    return false;
  }

  const editorState = {
    ...store.selectBackgroundTransformEditor?.(),
    transform,
  };
  const canvasState = createBackgroundTransformEditorPositionPreviewCanvasState(
    {
      renderState,
      graphicsService,
      editorState,
      startTransform,
    },
  );
  graphicsService.render(canvasState.renderState);
  return true;
};

const getRepositoryItemById = (collection, itemId) => {
  if (!itemId) {
    return undefined;
  }

  return collection?.items?.[itemId] ?? collection?.[itemId];
};

const getBackgroundResourceDimensions = (repositoryState = {}, resourceId) => {
  const resource =
    getRepositoryItemById(repositoryState.images, resourceId) ??
    getRepositoryItemById(repositoryState.videos, resourceId);
  // A background draws at its resource's size times the resource's scale.
  const { width, height } = getScaledResourceSize(resource);

  return {
    width: Number.isFinite(width) && width > 0 ? width : undefined,
    height: Number.isFinite(height) && height > 0 ? height : undefined,
  };
};

const getDefaultBackgroundTransform = (store, background = {}) => {
  const repositoryState = store.selectRepositoryState?.() ?? {};
  const resolution = repositoryState.project?.resolution;
  const resourceId = background.resourceId;
  const isLayoutBackground =
    !!resourceId &&
    !!getRepositoryItemById(repositoryState.layouts, resourceId);
  const width = Number(resolution?.width);
  const height = Number(resolution?.height);
  const dimensions = getBackgroundResourceDimensions(
    repositoryState,
    resourceId,
  );
  const defaultOriginX = isLayoutBackground
    ? 0
    : (dimensions.width ?? (Number.isFinite(width) ? width : 0)) / 2;
  const defaultOriginY = isLayoutBackground
    ? 0
    : (dimensions.height ?? (Number.isFinite(height) ? height : 0)) / 2;

  return normalizeBackgroundTransformEditorTransform({
    x: isLayoutBackground ? 0 : Number.isFinite(width) ? width / 2 : 0,
    y: isLayoutBackground ? 0 : Number.isFinite(height) ? height / 2 : 0,
    anchorX: isLayoutBackground ? 0 : 0.5,
    anchorY: isLayoutBackground ? 0 : 0.5,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    originX: defaultOriginX,
    originY: defaultOriginY,
  });
};

const selectTransformResourceById = (store, transformId) => {
  if (!transformId) {
    return undefined;
  }

  const transforms = store.selectRepositoryState?.()?.transforms;
  return transforms?.items?.[transformId] ?? transforms?.[transformId];
};

// Reopen before the render that closes the transform editor: the command line
// mounts during that render and only reads its initial state on mount.
const reopenBackgroundCommandLine = ({ refs, store, background } = {}) => {
  const selectedLine = store.selectSelectedLine?.();
  const actions = {
    ...toPlainObject(selectedLine?.actions),
    background: toPlainObject(background),
  };

  refs?.systemActions?.transformedHandlers?.open?.({
    mode: "background",
    actions,
  });
};

const getDuplicateActionItemIds = (items = []) => {
  const counts = new Map();
  for (const item of items) {
    if (item?.id) {
      counts.set(item.id, (counts.get(item.id) ?? 0) + 1);
    }
  }

  return new Set(
    Array.from(counts.entries())
      .filter(([, count]) => count > 1)
      .map(([id]) => id),
  );
};

const getCharacterTransformEditorTargetId = (
  item = {},
  index = 0,
  items = [],
) => {
  const duplicateIds = getDuplicateActionItemIds(items);
  if (!duplicateIds.has(item.id)) {
    return `character-container-${item.id}`;
  }

  const spritePartIds = item.sprites?.map(({ resourceId }) => resourceId) || [];
  return spritePartIds.length > 0
    ? `character-container-${item.id}-${index}-${spritePartIds.join("-")}`
    : `character-container-${item.id}`;
};

const getActionTransformEditorTargetId = ({
  targetType,
  item,
  itemIndex,
  action,
} = {}) => {
  if (targetType === "visual") {
    return item?.id ? `visual-${item.id}` : undefined;
  }

  if (targetType === "character") {
    return getCharacterTransformEditorTargetId(
      item,
      itemIndex,
      action?.items ?? [],
    );
  }

  return undefined;
};

const replaceActionItem = ({ action, itemIndex, item } = {}) => {
  const items = Array.isArray(action?.items) ? [...action.items] : [];
  if (!Number.isInteger(itemIndex) || !items[itemIndex]) {
    return toPlainObject(action);
  }

  items[itemIndex] = item;
  return {
    ...toPlainObject(action),
    items,
  };
};

const selectEditorActionSnapshot = (store, editor = {}) => {
  const actionKey = editor?.actionKey === "character" ? "character" : "visual";
  return toPlainObject(
    editor?.action ?? store.selectSelectedLine?.()?.actions?.[actionKey],
  );
};

const reopenActionTransformCommandLine = ({
  refs,
  store,
  actionKey,
  itemIndex,
  item,
  action,
} = {}) => {
  const selectedLine = store.selectSelectedLine?.();
  const actions = {
    ...toPlainObject(selectedLine?.actions),
  };
  actions[actionKey] = action
    ? toPlainObject(action)
    : replaceActionItem({
        action: actions[actionKey],
        itemIndex,
        item,
      });

  refs?.systemActions?.transformedHandlers?.open?.({
    mode: actionKey,
    actions,
  });
};

const selectInitialBackgroundTransformEditorTransform = (
  store,
  background = {},
) => {
  const selectedLine = store.selectSelectedLine?.();
  const transformId =
    background.transformId ?? selectedLine?.actions?.background?.transformId;
  const transform = selectTransformResourceById(store, transformId);
  const inlineBackground = transformId ? {} : toPlainObject(background);

  return normalizeBackgroundTransformEditorTransform({
    ...getDefaultBackgroundTransform(store, background),
    ...toPlainObject(transform),
    ...inlineBackground,
  });
};

// A visual without a predefined transform is centered on the screen.
const selectInitialActionTransformEditorTransform = (
  store,
  item = {},
  targetType,
) => {
  const resolution = store.selectRepositoryState?.()?.project?.resolution;
  const transform =
    selectTransformResourceById(store, item.transformId) ??
    (targetType === "visual"
      ? getDefaultVisualLayoutTransform(resolution)
      : undefined);

  return normalizeBackgroundTransformEditorTransform({
    ...toPlainObject(transform),
    ...toPlainObject(item),
  });
};

const handleBackgroundTransformBorderDragStart = (deps, payload = {}) => {
  if (!deps.store.selectIsBackgroundTransformEditorOpen?.()) {
    return;
  }

  if (!getBackgroundTransformDragModeFromTargetId(payload.targetId)) {
    return;
  }

  deps.store.resetBackgroundTransformEditorDrag();
};

const handleBackgroundTransformBorderDragMove = (deps, payload = {}) => {
  const { refs, store, subject } = deps;
  if (!store.selectIsBackgroundTransformEditorOpen?.()) {
    return;
  }

  if (typeof payload.x !== "number" || typeof payload.y !== "number") {
    return;
  }

  const dragMode = getBackgroundTransformDragModeFromTargetId(payload.targetId);
  if (!dragMode) {
    return;
  }

  const editor = store.selectBackgroundTransformEditor?.();
  if (editor.isDragCancelled) {
    return;
  }

  const transform = normalizeBackgroundTransformEditorTransform(
    editor?.transform,
  );
  if (!editor?.dragStartPosition) {
    if (
      isBackgroundTransformResizeMode(dragMode) &&
      !editor?.selectedElementMetrics
    ) {
      return;
    }

    store.setBackgroundTransformEditorDragStartPosition?.({
      dragStartPosition: {
        x: payload.x,
        y: payload.y,
        resizeEdge: isBackgroundTransformResizeMode(dragMode)
          ? dragMode
          : undefined,
        selectedElementMetrics: editor?.selectedElementMetrics,
        transformStartX: transform.x,
        transformStartY: transform.y,
        transformStartScaleX: transform.scaleX,
        transformStartScaleY: transform.scaleY,
      },
    });
    return;
  }

  const updatedTransform = editor.dragStartPosition.resizeEdge
    ? applyBackgroundTransformResizeChange({
        transform,
        dragStartPosition: editor.dragStartPosition,
        x: payload.x,
        y: payload.y,
      })
    : applyBackgroundTransformDragChange({
        transform,
        dragStartPosition: editor.dragStartPosition,
        x: payload.x,
        y: payload.y,
      });

  store.setBackgroundTransformEditorTransform?.({
    transform: updatedTransform,
  });
  // The inspector shows the values while dragging, without rendering the
  // page; the page renders when the drag ends.
  refs.systemActions.transformedHandlers.handleSetBackgroundTransformEditorTransientTransform(
    { transform: updatedTransform },
  );
  requestBackgroundTransformEditorCanvasRender(subject, {
    debounceMs: 0,
  });
};

const handleBackgroundTransformBorderDragEnd = (deps) => {
  if (!deps.store.selectIsBackgroundTransformEditorOpen?.()) {
    return;
  }

  deps.store.resetBackgroundTransformEditorDrag();
  deps.render();
  requestBackgroundTransformEditorCanvasRender(deps.subject, {
    debounceMs: 0,
  });
};

const mountBackgroundTransformEditorSubscriptions = (deps) => {
  const { subject } = deps;
  const streams = [
    subject.pipe(
      filter(({ action }) => action === "border-drag-start"),
      tap(({ payload }) =>
        handleBackgroundTransformBorderDragStart(deps, payload),
      ),
    ),
    subject.pipe(
      filter(({ action }) => action === "border-drag-move"),
      tap(({ payload }) =>
        handleBackgroundTransformBorderDragMove(deps, payload),
      ),
    ),
    subject.pipe(
      filter(({ action }) => action === "border-drag-end"),
      tap(() => handleBackgroundTransformBorderDragEnd(deps)),
    ),
  ];
  const active = streams.map((stream) => stream.subscribe());
  return () => active.forEach((subscription) => subscription?.unsubscribe?.());
};

export const handleBackgroundTransformCustomize = (deps, payload) => {
  payload?._event?.stopPropagation?.();
  const { store, render, subject } = deps;
  const background = toPlainObject(payload?._event?.detail?.background);
  const transform = selectInitialBackgroundTransformEditorTransform(
    store,
    background,
  );

  store.setTemporaryPresentationState?.({
    presentationState: {
      background,
    },
  });
  store.openBackgroundTransformEditor?.({
    background,
    targetName: payload?._event?.detail?.targetName,
    transform,
  });
  render();
  requestBackgroundTransformEditorCanvasRender(subject, {
    skipRender: false,
  });
};

export const handleBackgroundTransformEditorChange = (deps, payload) => {
  payload?._event?.stopPropagation?.();
  const { store, render, subject } = deps;
  const transient = payload?._event?.detail?.transient === true;
  const editor = store.selectBackgroundTransformEditor?.();
  const transform = applyBackgroundTransformAnchorOrigin({
    transform: payload?._event?.detail?.transform,
    selectedElementMetrics: editor?.selectedElementMetrics,
  });

  store.clearBackgroundTransformEditorDragStartPosition?.();
  store.setBackgroundTransformEditorTransform?.({ transform });
  if (
    transient &&
    renderBackgroundTransformPositionPreview(deps, {
      transform,
      startTransform: payload?._event?.detail?.startTransform,
    })
  ) {
    return;
  }

  if (!transient) {
    render();
  }
  requestBackgroundTransformEditorCanvasRender(subject, {
    debounceMs: 0,
    skipRender: false,
  });
};

// A value chosen in an inspector popover shows on the canvas while the slider
// moves. The page is not rendered: new inspector values would rebuild the
// open popover and end the drag.
export const handleBackgroundTransformEditorPreview = (deps, payload) => {
  const { store, subject } = deps;
  const { _event: event } = payload;
  event.stopPropagation();
  store.setBackgroundTransformEditorPreviewTransform({
    transform: event.detail.transform,
  });
  requestBackgroundTransformEditorCanvasRender(subject, { debounceMs: 0 });
};

// Closing the popover without submitting puts the transform back.
export const handleBackgroundTransformEditorPreviewCancel = (deps, payload) => {
  const { store, subject } = deps;
  payload._event.stopPropagation();
  if (!store.selectHasBackgroundTransformEditorPreviewTransform()) {
    return;
  }

  store.clearBackgroundTransformEditorPreviewTransform();
  requestBackgroundTransformEditorCanvasRender(subject, { debounceMs: 0 });
};

// The canvas changed size, as when it zooms, so the outline is drawn again at
// the new size and its handles keep their on-screen size.
export const handleBackgroundTransformEditorCanvasResize = (deps, payload) => {
  const { subject } = deps;
  payload._event.stopPropagation();
  requestBackgroundTransformEditorCanvasRender(subject, { debounceMs: 0 });
};

// The canvas cancelled a pointer, as the zoom viewport does to the first
// finger of a pinch, so its drag is dropped.
export const handleBackgroundTransformEditorDragCancel = (deps, payload) => {
  const { render, store, subject } = deps;
  payload._event.stopPropagation();
  store.cancelBackgroundTransformEditorDrag();
  render();
  requestBackgroundTransformEditorCanvasRender(subject, { debounceMs: 0 });
};

const closeActionTransformEditor = (deps, payload) => {
  payload?._event?.preventDefault?.();
  payload?._event?.stopPropagation?.();
  payload?._event?.stopImmediatePropagation?.();
  const { refs, store, render, subject } = deps;
  store.suppressNextActionsDialogClose?.();
  const editor = store.selectBackgroundTransformEditor?.();
  const actionKey = editor?.actionKey === "character" ? "character" : "visual";
  const action = selectEditorActionSnapshot(store, editor);
  const nextItem = createActionItemWithInlineTransform(
    editor?.item,
    editor?.transform,
    { preserveTransformId: true },
  );
  const nextAction = replaceActionItem({
    action,
    itemIndex: editor?.itemIndex,
    item: nextItem,
  });

  refs?.systemActions?.transformedHandlers?.handleSetActionCustomTransform?.({
    targetType: editor?.targetType,
    itemIndex: editor?.itemIndex,
    item: editor?.item,
    transform: editor?.transform,
    action,
  });
  store.closeBackgroundTransformEditor?.();
  reopenActionTransformCommandLine({
    refs,
    store,
    actionKey,
    action: nextAction,
  });
  render();
  requestBackgroundTransformEditorCanvasRender(subject);
  globalThis.setTimeout?.(() => {
    store.clearSuppressNextActionsDialogClose?.();
    render();
  }, 50);
};

export const handleBackgroundTransformEditorCloseClick = (deps, payload) => {
  payload?._event?.preventDefault?.();
  payload?._event?.stopPropagation?.();
  payload?._event?.stopImmediatePropagation?.();
  const { refs, store, render, subject } = deps;
  const editor = store.selectBackgroundTransformEditor?.();
  if (editor?.targetType && editor.targetType !== "background") {
    closeActionTransformEditor(deps, payload);
    return;
  }

  store.suppressNextActionsDialogClose?.();
  const nextBackground = createBackgroundWithInlineTransform(
    editor?.background,
    editor?.transform,
  );
  store.setTemporaryPresentationState?.({
    presentationState: {
      background: nextBackground,
    },
  });
  refs?.systemActions?.transformedHandlers?.handleSetBackgroundCustomTransform?.(
    {
      background: editor?.background,
      transform: editor?.transform,
    },
  );
  store.closeBackgroundTransformEditor?.();
  reopenBackgroundCommandLine({
    refs,
    store,
    background: nextBackground,
  });
  render();
  requestBackgroundTransformEditorCanvasRender(subject);
  globalThis.setTimeout?.(() => {
    store.clearSuppressNextActionsDialogClose?.();
    render();
  }, 50);
};

export const handleBackgroundTransformEditorDone = (deps, payload) => {
  handleBackgroundTransformEditorCloseClick(deps, payload);
};

export const handleBackgroundTransformEditorCancel = (deps, payload) => {
  payload?._event?.preventDefault?.();
  payload?._event?.stopPropagation?.();
  payload?._event?.stopImmediatePropagation?.();
  const { refs, render, store, subject } = deps;
  const editor = store.selectBackgroundTransformEditor?.();

  store.suppressNextActionsDialogClose?.();
  store.closeBackgroundTransformEditor?.();

  if (!editor?.targetType || editor.targetType === "background") {
    const background = toPlainObject(editor?.background);
    store.setTemporaryPresentationState?.({
      presentationState: {
        background,
      },
    });
    reopenBackgroundCommandLine({ refs, store, background });
    render();
    requestTemporaryPresentationCanvasRender(subject, { skipAnimations: true });
    globalThis.setTimeout?.(() => {
      store.clearSuppressNextActionsDialogClose?.();
      render();
    }, 50);
    return;
  }

  const actionKey = editor?.actionKey === "character" ? "character" : "visual";
  const action = selectEditorActionSnapshot(store, editor);
  store.setTemporaryPresentationState?.({
    presentationState: {
      [actionKey]: action,
    },
  });
  reopenActionTransformCommandLine({
    refs,
    store,
    actionKey,
    action,
  });
  render();
  requestTemporaryPresentationCanvasRender(subject, { skipAnimations: true });
  globalThis.setTimeout?.(() => {
    store.clearSuppressNextActionsDialogClose?.();
    render();
  }, 50);
};

export const handleActionTransformCustomize = (deps, payload) => {
  payload?._event?.stopPropagation?.();
  const { store, render, subject } = deps;
  const detail = toPlainObject(payload?._event?.detail);
  const targetType = detail.targetType === "character" ? "character" : "visual";
  const actionKey = detail.actionKey === "character" ? "character" : "visual";
  const selectedLine = store.selectSelectedLine?.();
  const action = toPlainObject(
    detail.action ?? selectedLine?.actions?.[actionKey],
  );
  const itemIndex = detail.itemIndex;
  const item = toPlainObject(detail.item ?? action.items?.[itemIndex]);
  const transform = selectInitialActionTransformEditorTransform(
    store,
    item,
    targetType,
  );
  const targetId = getActionTransformEditorTargetId({
    targetType,
    item,
    itemIndex,
    action,
  });

  store.setTemporaryPresentationState?.({
    presentationState: {
      [actionKey]: action,
    },
  });
  store.openBackgroundTransformEditor?.({
    targetType,
    actionKey,
    action,
    itemIndex,
    item,
    targetId,
    targetName: detail.targetName,
    transform,
  });
  render();
  requestBackgroundTransformEditorCanvasRender(subject);
};

export const handleActionTransformEditorDone = (deps, payload) => {
  closeActionTransformEditor(deps, payload);
};

export const handleBeforeMount = (deps) => {
  const {
    appService,
    browserEventsClient,
    projectService,
    store,
    subject,
    uiConfig,
  } = deps;
  store.advanceMountVersion();
  setSceneEditorPageLoading(deps, true);
  store.setUiConfig({ uiConfig });
  const cleanupWindowLayout = mountSceneEditorWindowLayout(deps);
  const showLineNumbers =
    appService.getUserConfig(SHOW_LINE_NUMBERS_CONFIG_KEY) ?? true;
  const isMuted = appService.getUserConfig(IS_MUTED_CONFIG_KEY) ?? false;
  const fontSize = normalizeSceneEditorFontSize(
    appService.getUserConfig(FONT_SIZE_CONFIG_KEY),
  );
  store.setSceneSettings({
    showLineNumbers,
    isMuted,
    fontSize,
  });
  const unregisterBeforeNavigation = appService.registerBeforeNavigation(
    (payload) => prepareSceneEditorNavigation(deps, payload),
    { hasUnsavedChanges: () => hasUnsavedSceneEditorChanges(deps) },
  );

  const cleanupRuntimeSubscriptions = mountSceneEditorSubscriptions(deps);
  // A capture listener runs before the editor's own key handlers, which
  // would otherwise swallow the keys.
  const cleanupHistoryShortcuts = browserEventsClient.subscribeWindowEvent({
    type: "keydown",
    options: { capture: true },
    listener: (event) =>
      handleEditHistoryShortcutKeyDown(deps, { _event: event }),
  });
  const cleanupBackgroundTransformEditorSubscriptions =
    mountBackgroundTransformEditorSubscriptions(deps);
  const projectSubscription = createProjectStateStream({
    projectService,
    emitCurrent: false,
  }).subscribe({
    next: (payload) => {
      void syncSceneEditorProjectPayload(deps, payload).catch(() => {});
    },
  });
  const routeSubscription = subject
    .pipe(
      filter(
        ({ action }) => action === "redirect" || action === "app.route.request",
      ),
      filter(({ payload }) => !!getSceneEditorRoutePayload(payload)),
      tap(({ payload }) => {
        const routePayload = getSceneEditorRoutePayload(payload);
        void syncSceneEditorRoutePayload(deps, routePayload).catch((error) => {
          const copy = selectCopy(deps);
          console.error("[sceneEditor] Failed to switch scene", error);
          appService?.showToast?.({
            message: copy.failedSwitchScene ?? "Failed to switch scene",
            status: "error",
          });
        });
      }),
    )
    .subscribe();

  return async () => {
    // Before the save below can let the next page open.
    retainSceneEditorHistory(deps);
    store.advanceMountVersion();
    // A scene still loading must not change the next page's route.
    store.advanceSceneRequest();
    cleanupWindowLayout?.();
    unregisterBeforeNavigation();
    projectSubscription.unsubscribe();
    routeSubscription.unsubscribe();
    cleanupRuntimeSubscriptions();
    cleanupHistoryShortcuts();
    cleanupBackgroundTransformEditorSubscriptions();
    cancelSceneTextStatsRefresh(store);
    await flushSceneEditorDrafts(deps, { force: true });
    await projectService.clearActiveSceneId().catch(() => {});
    await resetSceneEditorRuntime(deps);
  };
};

const leaveToScenes = (appService) => {
  appService.navigate("/project/scenes", appService.getPayload(), {
    historyMode: "replace",
  });
};

export const handleAfterMount = async (deps) => {
  const { projectService, appService, store, render, i18n } = deps;
  const mountVersion = store.selectMountVersion();
  const requestCount = store.selectSceneRequestCount();
  const isSceneReplaced = () =>
    requestCount !== store.selectSceneRequestCount();
  try {
    await initializeSceneEditorPage({
      ...deps,
      syncProjectState: syncStoreProjectState,
      isSceneReplaced,
    }).catch((error) => {
      if (!isGraphicsUnavailableError(error)) {
        throw error;
      }
      // Graphics could not start on this device, and the graphics service
      // has told the user. Lines and their actions need no canvas, so the
      // editor stays open without it.
      store.markCanvasUnavailable();
      if (!isSceneReplaced()) {
        setSceneEditorPageLoading(deps, false);
      }
    });
    if (!isSceneReplaced()) {
      resumeSceneEditorHistory(deps);
    }
    const projectInfo = await projectService.getCurrentProjectInfo();
    store.setProjectLanguage({ language: projectInfo.language });
    reconcileCurrentEditorSession(deps);
    refreshSceneTextStatsNow(deps, { render: false });
    render();
    await cacheCurrentSceneTextStats(deps);
    scrollEntrySelectionIntoView(deps);
  } catch (error) {
    if (mountVersion !== store.selectMountVersion()) return;
    const copy = selectCopy(deps);
    if (!isMissingProjectResolutionError(error)) {
      console.error("[sceneEditor] Failed to open scene", error);
      setSceneEditorPageLoading(deps, false);
      appService.showAlert({
        message: getSceneStartupErrorMessage({ error, projectService, i18n }),
        title: copy.errorTitle ?? "Error",
      });
      leaveToScenes(appService);
      return;
    }

    appService?.showAlert({
      message:
        copy.missingProjectResolution ?? MISSING_PROJECT_RESOLUTION_MESSAGE,
      title: copy.errorTitle ?? "Error",
    });
    appService?.navigate("/projects");
  }
};

export const handleDataChanged = async (deps) => {
  const { projectService } = deps;
  await projectService.ensureRepository();
  await syncSceneEditorProjectPayload(deps, {
    repositoryState: projectService.getRepositoryState(),
    domainState: projectService.getDomainState(),
    revision: projectService.getRepositoryRevision(),
  });
};

export const handleSectionTabClick = async (deps, payload) => {
  const { store } = deps;
  if (isSectionsOverviewOpen(store)) {
    return;
  }

  const event = payload?._event;
  const sectionId =
    event?.currentTarget?.dataset?.sectionId ||
    event?.currentTarget?.id?.replace("sectionTab", "") ||
    "";
  if (!sectionId) {
    return;
  }

  await flushSceneEditorDrafts(deps, { force: true });
  await selectSceneEditorSection(deps, sectionId);
  reconcileCurrentEditorSession(deps);
  deps.render();
};

export const handleSectionHeaderClick = handleSectionTabClick;

export const handleSectionsTabsWheel = (deps, payload) => {
  const event = payload._event;
  const container = event.currentTarget;
  const maxScrollLeft = container.scrollWidth - container.clientWidth;

  if (maxScrollLeft <= 0 || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) {
    return;
  }

  event.preventDefault();
  container.scrollLeft = Math.max(
    0,
    Math.min(maxScrollLeft, container.scrollLeft + event.deltaY),
  );
};

const openSectionTabDropdown = (deps, event) => {
  const { store, render } = deps;
  const sectionId =
    event.currentTarget?.dataset?.sectionId ||
    event.currentTarget?.id?.replace("sectionTab", "") ||
    "";

  store.showSectionDropdownMenu({
    position: {
      x: event.clientX,
      y: event.clientY,
    },
    sectionId,
  });

  render();
};

// Submitted actions merge into the line's actions. When they replace the
// line's navigation actions (see mergeSubmittedActions), a merge could not
// remove those, so the line's actions are written whole.
const createLineActionsWrite = (line, actions) => {
  const lineActions = line?.actions ?? {};
  const nextActions = mergeSubmittedActions(lineActions, actions);
  const replace = Object.entries(lineActions).some(
    ([actionType, action]) =>
      !Object.hasOwn(actions, actionType) && nextActions[actionType] !== action,
  );
  return { data: replace ? nextActions : actions, replace };
};

// A submitted dialogue is saved after the line's other actions: written
// whole, those carry the line's dialogue from before the submit. It keeps the
// line's text unless it brings its own.
const saveSubmittedDialogue = async (deps, { lineId, dialogue }) => {
  const { appService, projectService } = deps;
  const copy = selectCopy(deps);
  assertSceneEditorCommandResult(
    await projectService.updateLineDialogueAction({
      lineId,
      dialogue,
      preserve: Object.hasOwn(dialogue, "content")
        ? undefined
        : ["dialogue.content"],
    }),
    {
      appService,
      copy,
      fallbackMessage:
        copy.failedSaveDialogueAction ?? "Failed to save dialogue action",
    },
  );
};

const submitSceneEditorCommandLine = async (
  deps,
  payload,
  { lineId, line },
) => {
  const { store, render, projectService, subject, appService } = deps;
  const copy = selectCopy(deps);
  if (lineId) {
    store.setSelectedLineId({ selectedLineId: lineId });
  }

  // Handle section/scene transitions
  if (payload._event.detail.sectionTransition) {
    if (!lineId) {
      return;
    }

    let safeDetail;
    try {
      safeDetail = cloneWithDiagnostics(
        payload._event.detail,
        "command line submit detail (sectionTransition)",
      );
    } catch {
      appService?.showAlert({
        message:
          copy.invalidActionPayload ??
          "Invalid action payload (non-serializable data)",
        title: copy.errorTitle ?? "Error",
      });
      return;
    }

    const { dialogue, ...actions } = safeDetail;
    const { data, replace } = createLineActionsWrite(line, actions);
    const didSave = await saveLineCommand(async () => {
      assertSceneEditorCommandResult(
        await projectService.updateLineActions({
          lineId,
          data,
          replace,
        }),
        {
          appService,
          copy,
          fallbackMessage:
            copy.failedSaveSectionTransition ??
            "Failed to save section transition",
        },
      );
      if (dialogue) {
        await saveSubmittedDialogue(deps, { lineId, dialogue });
      }
    });
    if (!didSave) {
      return;
    }

    await refreshSceneEditorStateFromProject(deps);
    finalizeActionTargetLine(store, lineId);
    render();

    // Render the canvas with the latest data
    subject.dispatch("sceneEditor.renderCanvas", {});
    return;
  }

  // Handle pushOverlay
  if (payload._event.detail.pushOverlay) {
    if (!lineId) {
      return;
    }

    let safeDetail;
    try {
      safeDetail = cloneWithDiagnostics(
        payload._event.detail,
        "command line submit detail (pushOverlay)",
      );
    } catch {
      appService?.showAlert({
        message:
          copy.invalidActionPayload ??
          "Invalid action payload (non-serializable data)",
        title: copy.errorTitle ?? "Error",
      });
      return;
    }

    await projectService.updateLineActions({
      lineId,
      data: safeDetail,
      replace: false,
    });

    await refreshSceneEditorStateFromProject(deps);
    finalizeActionTargetLine(store, lineId);
    render();

    // Render the canvas with the latest data
    subject.dispatch("sceneEditor.renderCanvas", {});
    return;
  }

  // Handle popOverlay
  if (payload._event.detail.popOverlay) {
    if (!lineId) {
      return;
    }

    let safeDetail;
    try {
      safeDetail = cloneWithDiagnostics(
        payload._event.detail,
        "command line submit detail (popOverlay)",
      );
    } catch {
      appService?.showAlert({
        message:
          copy.invalidActionPayload ??
          "Invalid action payload (non-serializable data)",
        title: copy.errorTitle ?? "Error",
      });
      return;
    }

    await projectService.updateLineActions({
      lineId,
      data: safeDetail,
      replace: false,
    });

    await refreshSceneEditorStateFromProject(deps);
    finalizeActionTargetLine(store, lineId);
    render();

    // Render the canvas with the latest data
    subject.dispatch("sceneEditor.renderCanvas", {});
    return;
  }

  if (!lineId) {
    return;
  }

  let submissionData = payload?._event?.detail || {};

  try {
    submissionData = cloneWithDiagnostics(
      submissionData,
      "command line submit detail (general)",
    );
  } catch {
    appService?.showAlert({
      message:
        copy.invalidActionPayload ??
        "Invalid action payload (non-serializable data)",
      title: copy.errorTitle ?? "Error",
    });
    return;
  }

  const { dialogue, ...otherActions } = submissionData;

  let didSave = false;
  try {
    didSave = await saveLineCommand(async () => {
      if (Object.keys(otherActions).length > 0) {
        const { data, replace } = createLineActionsWrite(line, otherActions);
        assertSceneEditorCommandResult(
          await projectService.updateLineActions({
            lineId,
            data,
            replace,
          }),
          {
            appService,
            copy,
            fallbackMessage:
              copy.failedSaveLineActions ?? "Failed to save line actions",
          },
        );
      }

      if (dialogue) {
        await saveSubmittedDialogue(deps, { lineId, dialogue });
      }
    });
  } finally {
    // A save that did not go through, refused or failed, ends the preview.
    if (!didSave) {
      clearTemporaryPresentationPreview(deps);
    }
  }
  if (!didSave) {
    return;
  }

  store.clearTemporaryPresentationState?.();
  await refreshSceneEditorStateFromProject(deps);
  finalizeActionTargetLine(store, lineId);
  render();

  // Trigger debounced canvas render
  subject.dispatch("sceneEditor.renderCanvas", {});
  return true;
};

export const handleCommandLineSubmit = (deps, payload) =>
  runRecordedLineCommand(
    deps,
    { lineId: resolveActionTargetLineId(deps.store) },
    ({ lineId, line }) =>
      submitSceneEditorCommandLine(deps, payload, { lineId, line }),
  );

// The line's scene as the canvas draws it, as the backdrop of a visual's
// layout. A canvas that cannot draw it gives an empty backdrop.
const captureVisualLayoutBackdrop = async (deps, visualId) => {
  const { graphicsService, subject } = deps;
  try {
    await flushSceneEditorCanvasRender(subject, {
      skipRender: true,
      syncPresentationState: true,
      skipAnimations: true,
      preserveAnimationPlayback: true,
    });
  } catch (error) {
    console.warn("[sceneEditor] The layout editor opens without the scene", {
      error,
    });
  }
  return createLayoutEditorSceneBackdrop(
    graphicsService.engineSelectRenderState()?.elements,
    { replacedElementId: `visual-${visualId}` },
  );
};

// Edit Layout on a visual saves the line's visuals as Submit does, then opens
// the visual's layout full screen over the page, drawn in the line's scene.
// The page's canvas waits under it until it closes.
export const handleVisualLayoutEdit = async (deps, payload) => {
  const { render, store } = deps;
  const { actions, visualId, returnToEditView } = payload._event.detail;
  const lineId = resolveActionTargetLineId(store);
  // Undo waits from the save until the editor is open, or the save failed.
  store.startOpeningVisualLayoutEditor();
  let didSave = false;
  try {
    didSave = await runRecordedLineCommand(
      deps,
      { lineId },
      ({ lineId: targetLineId, line }) =>
        submitSceneEditorCommandLine(
          deps,
          { _event: { detail: actions } },
          { lineId: targetLineId, line },
        ),
    );
  } finally {
    if (didSave !== true) {
      store.closeVisualLayoutEditor();
    }
  }
  if (didSave !== true) {
    return;
  }

  // Without graphics, which the user was told about, the layout opens
  // without its scene, for its elements to be edited in the lists.
  const sceneBackdrop = store.selectIsCanvasUnavailable()
    ? undefined
    : await captureVisualLayoutBackdrop(deps, visualId);
  // The editor's saves are one undo step, taken when it closes.
  store.setEditHistoryBaselines({ baselines: selectPageSectionLines(store) });
  store.openVisualLayoutEditor({
    sceneId: store.selectSceneId(),
    sectionId: findSectionIdForLine(store, lineId),
    lineId,
    visualId,
    returnToEditView,
    sceneBackdrop,
  });
  render();
};

// Closing the layout editor takes the line as it saved it, records it as an
// undo step, opens the visual panel again where the layout was opened from,
// and gives the canvas back to the page.
//
// The panel takes the editor's place in the same render, and the canvas comes
// back after, as it takes a moment. Until then, the presentation state is the
// one from before the layout was edited, so the panel is given the line's
// visuals as the editor saved them, as its unsaved state, and the editor's
// picture of the layout until the canvas draws it. What each line changes is
// worked out again once the canvas's engine has the edits.
export const handleVisualLayoutEditorClose = async (deps, payload) => {
  const { refs, render, store } = deps;
  const { snapshotUrl } = payload._event.detail;
  const { isOpen, lineId, visualId, returnToEditView } =
    store.selectVisualLayoutEditor();
  if (!isOpen) {
    return;
  }

  if (snapshotUrl) {
    store.setVisualSnapshot({ visualId, url: snapshotUrl });
  }
  takeProjectStateIntoPage(deps);
  takeSavedLineActionsIntoDraft(deps, lineId);
  recordSceneEditorLineEdits(deps, selectPageSectionLines(store));

  const actions = toPlainObject(findSceneLine(store, lineId)?.actions);
  store.setTemporaryPresentationState({
    presentationState: { visual: actions.visual },
  });
  store.closeVisualLayoutEditor();
  prepareActionsDialogOpen(deps, lineId);
  render();
  refs.systemActions.transformedHandlers.open({
    mode: "visual",
    actions,
    editVisualId: returnToEditView ? visualId : undefined,
  });

  await restoreSceneEditorFromPreview(deps);
  await refreshSceneEditorLineSummaries(deps);
  render();
};

export const handleEditorDataChanged = async (deps, payload) => {
  const { refs, render, subject, store } = deps;
  const handlerStartedAt = getSceneEditorTimingNow();
  const detail = payload?._event?.detail || {};
  const traceId = detail.traceId;
  if (isSectionsOverviewOpen(store)) {
    emitSceneEditorTiming("page.editor-data-changed.ignored", {
      traceId,
      reason: "sections-overview-open",
      durationMs: getSceneEditorTimingDurationMs(handlerStartedAt),
    });
    return;
  }

  const nextLines = detail.lines;
  if (!Array.isArray(nextLines)) {
    emitSceneEditorTiming("page.editor-data-changed.ignored", {
      traceId,
      reason: "invalid-lines",
      durationMs: getSceneEditorTimingDurationMs(handlerStartedAt),
    });
    return;
  }
  const changeReason = detail.reason || "text";
  const sectionId =
    getSectionIdFromPayload(payload) ||
    nextLines.find((line) => line?.sectionId)?.sectionId ||
    store.selectSelectedSectionId?.();

  const reconcileStartedAt = getSceneEditorTimingNow();
  const draftSection = reconcileDraftSectionForSection(deps, sectionId);
  const reconcileDurationMs =
    getSceneEditorTimingDurationMs(reconcileStartedAt);
  if (!draftSection) {
    emitSceneEditorTiming("page.editor-data-changed.ignored", {
      traceId,
      reason: "missing-draft-section",
      sectionId,
      lineCount: nextLines.length,
      reconcileDurationMs,
      durationMs: getSceneEditorTimingDurationMs(handlerStartedAt),
    });
    return;
  }

  const draftReplaceStartedAt = getSceneEditorTimingNow();
  const nextDraftSection = replaceSceneEditorDraftSectionLines(draftSection, {
    lines: nextLines,
    source: changeReason,
    dirty: true,
  });
  store.setDraftSection({ draftSection: nextDraftSection });
  recordSceneEditorLineEdit(deps, nextDraftSection);
  const draftReplaceDurationMs = getSceneEditorTimingDurationMs(
    draftReplaceStartedAt,
  );
  const detailSelectedLineId = detail.selectedLineId;
  const selectedLineId =
    detailSelectedLineId ||
    (sectionId === store.selectSelectedSectionId?.()
      ? store.selectSelectedLineId()
      : undefined) ||
    nextLines[0]?.id;
  const previousSectionId = store.selectSelectedSectionId?.();
  const previousLineId = store.selectSelectedLineId?.();
  const selectTargetStartedAt = getSceneEditorTimingNow();
  selectEditorTarget(deps, {
    sectionId,
    lineId: selectedLineId,
  });
  const selectTargetDurationMs = getSceneEditorTimingDurationMs(
    selectTargetStartedAt,
  );
  const selectionChanged =
    previousSectionId !== store.selectSelectedSectionId?.() ||
    previousLineId !== store.selectSelectedLineId?.();
  const renderStartedAt = getSceneEditorTimingNow();
  render();
  const renderDurationMs = getSceneEditorTimingDurationMs(renderStartedAt);
  scheduleSceneTextStatsRefresh(deps);
  const focusTarget = detail.focusTarget;
  let focusScheduled = false;
  if (
    focusTarget?.lineId &&
    changeReason === "structure" &&
    focusTarget.skipPageRestore !== true
  ) {
    focusScheduled = true;
    const focusPayload = {
      ...focusTarget,
      sectionId,
    };
    requestAnimationFrame(() => {
      if (store.selectSelectedLineId() !== focusPayload.lineId) {
        return;
      }

      focusLinesEditorLine(refs, focusPayload);
    });
  }
  const scheduleFlushStartedAt = getSceneEditorTimingNow();
  scheduleSceneEditorDraftFlush(deps, {
    reason: changeReason,
  });
  const scheduleFlushDurationMs = getSceneEditorTimingDurationMs(
    scheduleFlushStartedAt,
  );

  const canvasDispatchStartedAt = getSceneEditorTimingNow();
  subject.dispatch("sceneEditor.renderCanvas", {
    debounceMs: SCENE_EDITOR_TEXT_CANVAS_RENDER_DEBOUNCE_MS,
    skipRender: true,
    syncPresentationState: true,
    skipAnimations: true,
    preserveAnimationPlayback: true,
  });
  const canvasDispatchDurationMs = getSceneEditorTimingDurationMs(
    canvasDispatchStartedAt,
  );
  emitSceneEditorTiming("page.editor-data-changed", {
    traceId,
    durationMs: getSceneEditorTimingDurationMs(handlerStartedAt),
    sectionId,
    selectedLineId,
    changeReason,
    lineCount: nextLines.length,
    reconcileDurationMs,
    draftReplaceDurationMs,
    selectTargetDurationMs,
    renderDurationMs,
    scheduleFlushDurationMs,
    canvasDispatchDurationMs,
    selectionChanged,
    focusScheduled,
    canvasDispatched: true,
  });
};

export const handleEditorCompositionStateChanged = (deps, payload) => {
  const { store } = deps;
  const timingStartedAt = getSceneEditorTimingNow();
  const sectionId = getSectionIdFromPayload(payload);
  const draftSection =
    store.selectDraftSectionBySectionId?.({ sectionId }) ||
    reconcileDraftSectionForSection(deps, sectionId);
  if (!draftSection) {
    emitSceneEditorTiming("page.editor-composition-state.ignored", {
      durationMs: getSceneEditorTimingDurationMs(timingStartedAt),
      sectionId,
      reason: "missing-draft-section",
    });
    return;
  }

  const isComposing = payload?._event?.detail?.isComposing === true;
  const nextDraftSection = setSceneEditorDraftSectionCompositionState(
    draftSection,
    {
      isComposing,
    },
  );
  store.setDraftSection({ draftSection: nextDraftSection });
  recordSceneEditorLineEdit(deps, nextDraftSection);
  emitSceneEditorTiming("page.editor-composition-state", {
    durationMs: getSceneEditorTimingDurationMs(timingStartedAt),
    sectionId,
    isComposing,
  });
};

export const handleEditorBlur = async (deps, payload) => {
  const { store } = deps;
  const blurStartedAt = getSceneEditorTimingNow();
  const sectionId = getSectionIdFromPayload(payload);
  const skipDraftFlush = store.selectSkipNextEditorBlurDraftFlush?.() === true;
  if (skipDraftFlush) {
    store.setSkipNextEditorBlurDraftFlush({ value: false });
  }

  setTimeout(() => {
    const timeoutStartedAt = getSceneEditorTimingNow();
    // The editor reports changes only while it has focus, so a change that
    // reaches it after the blur, such as a keyboard finishing a word, is not
    // in the draft yet. Take its lines first, or the render would load the
    // draft's older lines over that change. Only for a section of the scene
    // on screen: during a scene switch the blur can come from an editor of
    // the previous scene.
    const editorRef = findSectionEditorRef(deps.refs, sectionId);
    const isSceneSection =
      editorRef &&
      store
        .selectScene()
        ?.sections?.some((section) => section.id === sectionId);
    const liveLines = isSceneSection && getLiveLinesFromElement(editorRef);
    const draftSection =
      liveLines && syncDraftSectionFromLines(deps, liveLines, { sectionId });
    const renderStartedAt = getSceneEditorTimingNow();
    deps.render();
    const renderDurationMs = getSceneEditorTimingDurationMs(renderStartedAt);

    // Preview saves before it blurs the editor, so its blur saves only a
    // change that reached the editor after that save.
    if (skipDraftFlush && !draftSection?.dirty) {
      emitSceneEditorTiming("page.editor-blur", {
        durationMs: getSceneEditorTimingDurationMs(timeoutStartedAt),
        queuedDelayMs: getSceneEditorTimingDurationMs(blurStartedAt),
        renderDurationMs,
        skipDraftFlush,
      });
      return;
    }

    const scheduleFlushStartedAt = getSceneEditorTimingNow();
    scheduleSceneEditorDraftFlush(deps, { reason: "text" });
    emitSceneEditorTiming("page.editor-blur", {
      durationMs: getSceneEditorTimingDurationMs(timeoutStartedAt),
      queuedDelayMs: getSceneEditorTimingDurationMs(blurStartedAt),
      renderDurationMs,
      scheduleFlushDurationMs: getSceneEditorTimingDurationMs(
        scheduleFlushStartedAt,
      ),
      skipDraftFlush,
    });
  }, 0);
};

export const handleSelectedLineChanged = (deps, payload) => {
  const { store, refs, render, subject } = deps;
  const timingStartedAt = getSceneEditorTimingNow();
  const detail = payload?._event?.detail || {};
  const lineId = detail.lineId;
  const sectionId =
    getSectionIdFromPayload(payload) || findSectionIdForLine(store, lineId);
  const previousLineId = store.selectSelectedLineId();
  const previousSectionId = store.selectSelectedSectionId?.();
  const isSameSelection =
    lineId === previousLineId && sectionId === previousSectionId;
  let adjacentSectionTarget;
  const canCrossSectionFromCurrentMode =
    detail.mode === "block" ||
    (detail.mode === "text-editor" && detail.isBoundaryNavigation === true);
  if (isSameSelection && canCrossSectionFromCurrentMode) {
    if (detail.navigationDirection === "down") {
      adjacentSectionTarget = findNextSectionFirstLineTarget(store, {
        sectionId,
        lineId,
      });
    } else if (detail.navigationDirection === "up") {
      adjacentSectionTarget = findPreviousSectionLastLineTarget(store, {
        sectionId,
        lineId,
      });
    }
  }

  if (!lineId || (isSameSelection && !adjacentSectionTarget)) {
    emitSceneEditorTiming("page.selected-line-changed.ignored", {
      durationMs: getSceneEditorTimingDurationMs(timingStartedAt),
      reason: !lineId ? "missing-line-id" : "same-selection",
      sectionId,
      lineId,
      previousSectionId,
      previousLineId,
      mode: detail.mode,
    });
    return;
  }

  const target = adjacentSectionTarget || { sectionId, lineId };
  const selectTargetStartedAt = getSceneEditorTimingNow();
  selectEditorTarget(deps, {
    sectionId: target.sectionId,
    lineId: target.lineId,
    payloadThrottleMs: SCENE_EDITOR_SELECTION_URL_SYNC_THROTTLE_MS,
  });
  const selectTargetDurationMs = getSceneEditorTimingDurationMs(
    selectTargetStartedAt,
  );

  const renderStartedAt = getSceneEditorTimingNow();
  render();
  const renderDurationMs = getSceneEditorTimingDurationMs(renderStartedAt);

  if (adjacentSectionTarget) {
    requestAnimationFrame(() => {
      const currentSectionId = store.selectSelectedSectionId?.();
      const currentLineId = store.selectSelectedLineId?.();
      if (
        currentSectionId !== adjacentSectionTarget.sectionId ||
        currentLineId !== adjacentSectionTarget.lineId
      ) {
        return;
      }

      scrollLinesEditorLineIntoView(
        refs,
        adjacentSectionTarget.lineId,
        adjacentSectionTarget.sectionId,
        { behavior: detail.mode === "block" ? "instant" : "auto" },
      );
      if (detail.mode === "text-editor") {
        focusLinesEditorLine(refs, {
          sectionId: adjacentSectionTarget.sectionId,
          lineId: adjacentSectionTarget.lineId,
          cursorPosition: detail.cursorPosition,
          goalColumn: detail.cursorPosition,
          direction: detail.navigationDirection,
        });
      } else {
        focusLinesEditorContainer(refs, adjacentSectionTarget.sectionId);
      }
    });
  }

  dispatchLineNavigationRender(subject, store, {
    previousLineId,
    nextLineId: target.lineId,
    skipRender: true,
  });
  emitSceneEditorTiming("page.selected-line-changed", {
    durationMs: getSceneEditorTimingDurationMs(timingStartedAt),
    selectTargetDurationMs,
    renderDurationMs,
    sectionId: target.sectionId,
    lineId: target.lineId,
    previousSectionId,
    previousLineId,
    isSameSelection,
    adjacentSectionNavigation: Boolean(adjacentSectionTarget),
    mode: detail.mode,
    navigationDirection: detail.navigationDirection,
  });
};

export const handlePreviewButtonMouseDown = (deps, payload) => {
  payload?._event?.preventDefault?.();
  deps.store.setSkipNextEditorBlurDraftFlush({ value: true });
};

export const handleDownloadCanvasButtonMouseDown = (_deps, payload) => {
  payload?._event?.preventDefault?.();
};

const setDialogueCharacterFromShortcut = async (deps, payload, { lineId }) => {
  const { store, projectService, render, subject } = deps;
  if (isSectionsOverviewOpen(store)) {
    return;
  }

  const detail = payload?._event?.detail || {};
  const shortcut = detail.shortcut;
  if (!lineId || !shortcut) {
    return;
  }

  const sectionId =
    getSectionIdFromPayload(payload) ||
    findSectionIdForLine(store, lineId) ||
    store.selectSelectedSectionId?.();
  selectEditorTarget(deps, { sectionId, lineId });
  const currentSection = store
    .selectScene()
    ?.sections?.find((section) => section.id === sectionId);
  const currentLine =
    currentSection?.lines?.find((line) => line.id === lineId) ||
    store.selectSelectedLine();
  const existingDialogue = currentLine?.actions?.dialogue || {};

  const isClearShortcut = String(shortcut) === "0";
  if (isClearShortcut && !existingDialogue.characterId) {
    return;
  }

  let characterId;
  if (!isClearShortcut) {
    const repositoryState = projectService.getRepositoryState();
    characterId = findCharacterIdByShortcut(repositoryState, shortcut);
    if (!characterId) {
      return;
    }
  }

  if (!isClearShortcut && existingDialogue.characterId === characterId) {
    return;
  }

  const { content: _content, ...updatedDialogue } =
    structuredClone(existingDialogue);

  if (isClearShortcut) {
    delete updatedDialogue.characterId;
  } else {
    updatedDialogue.characterId = characterId;
  }

  await projectService.updateLineDialogueAction({
    lineId,
    dialogue: updatedDialogue,
    preserve: ["dialogue.content"],
  });

  await refreshSceneEditorStateFromProject(deps);
  render();
  subject.dispatch("sceneEditor.renderCanvas", {});
};

export const handleDialogueCharacterShortcut = (deps, payload) =>
  runRecordedLineCommand(
    deps,
    {
      lineId:
        payload?._event?.detail?.lineId || deps.store.selectSelectedLineId(),
    },
    ({ lineId }) => setDialogueCharacterFromShortcut(deps, payload, { lineId }),
  );

export const handleAddActionsButtonClick = (deps) => {
  const { refs, render, store } = deps;
  const lineId = store.selectSelectedLineId();
  prepareActionsDialogOpen(deps, lineId);
  refs.systemActions?.transformedHandlers?.open?.({
    mode: "actions",
  });
  render();
};

export const handleSystemActionsDialogOpen = (deps, payload) => {
  const { store } = deps;
  const { selectedLineId } = payload._event.detail;
  const lineId = selectedLineId ?? store.selectSelectedLineId();
  prepareActionsDialogOpen(deps, lineId);
  // The line is drawn already: its visuals' pictures are taken from it.
  void captureSceneEditorVisualSnapshots(deps);
};

export const handleMobileKeyboardToolbarActionClick = (deps, payload) => {
  const actionId = payload?._event?.detail?.actionId;
  payload?._event?.preventDefault?.();
  payload?._event?.stopPropagation?.();

  if (actionId === "actions" || actionId === "add-actions") {
    handleAddActionsButtonClick(deps);
    return;
  }

  if (actionId === "preview") {
    handlePreviewClick(deps);
    return;
  }

  if (actionId === "undo" || actionId === "redo") {
    runSceneEditorHistoryStep(deps, actionId);
    return;
  }

  if (actionId === "sections-overview") {
    handleSectionsOverviewClick(deps, payload);
    return;
  }

  if (actionId === "scene-settings") {
    handleSceneSettingsClick(deps);
  }
};

export const handleMobileKeyboardStateChange = (deps, payload) => {
  const { store, render, dispatchEvent } = deps;
  const startedAt = getSceneEditorTimingNow();
  const detail = payload?._event?.detail || {};

  store.setMobileKeyboardState(detail);
  const renderStartedAt = getSceneEditorTimingNow();
  render();
  dispatchEvent(
    new CustomEvent("mobile-keyboard-state-change", {
      detail: store.selectMobileKeyboardState(),
      bubbles: true,
    }),
  );
  const renderDurationMs = getSceneEditorTimingDurationMs(renderStartedAt);
  emitSceneEditorTiming("page.mobile-keyboard-state", {
    durationMs: getSceneEditorTimingDurationMs(startedAt),
    renderDurationMs,
    isVisible: detail.isVisible === true,
    bottom: detail.bottom,
    keyboardInset: detail.keyboardInset,
    visualHeight: detail.visualHeight,
    layoutHeight: detail.layoutHeight,
  });
};

export const handleSectionAddClick = (deps, payload) => {
  const { store, render } = deps;
  const copy = selectCopy(deps);
  payload?._event?.preventDefault?.();
  payload?._event?.stopPropagation?.();
  if (isSectionsOverviewOpen(store)) {
    return;
  }

  const scene = store.selectScene();
  const sectionCount = scene?.sections?.length || 0;
  const defaultName = (copy.sectionFallback ?? "Section {index}").replaceAll(
    "{index}",
    String(sectionCount + 1),
  );
  store.showSectionCreateDialog({ defaultName });
  render();
};

export const handleSectionMenuClick = (deps, payload) => {
  const { store } = deps;
  if (isSectionsOverviewOpen(store)) {
    return;
  }

  payload?._event?.preventDefault?.();
  payload?._event?.stopPropagation?.();
  openSectionTabDropdown(deps, payload._event);
};

export const handleSectionsOverviewClick = (deps, payload) => {
  const { store, render, appService } = deps;
  if (payload?._event) {
    payload._event.preventDefault();
  }

  appService.blurActiveElement();

  store.hideDeadEndTooltip();
  store.openSectionsOverviewPanel();
  render();
};

export const handleSectionsOverviewClose = (deps) => {
  const { store, render } = deps;
  store.hideDeadEndTooltip();
  store.closeSectionsOverviewPanel();
  render();
};

export const handleSectionsOverviewWarningMouseEnter = (deps, payload) => {
  const { store, render } = deps;
  const copy = selectCopy(deps);
  const rect = payload._event.currentTarget.getBoundingClientRect();

  store.showDeadEndTooltip({
    x: rect.left + rect.width / 2,
    y: rect.top - 8,
    content: copy.deadEndTooltipContent ?? DEAD_END_TOOLTIP_CONTENT,
  });
  render();
};

export const handleSectionsOverviewWarningMouseLeave = (deps) => {
  const { store, render } = deps;
  store.hideDeadEndTooltip();
  render();
};

export const handleSectionsOverviewRowClick = async (deps, payload) => {
  const { store } = deps;
  const sectionId =
    payload._event.currentTarget?.dataset?.sectionId ||
    payload._event.currentTarget?.id?.replace("sectionOverviewRow", "") ||
    "";

  if (!sectionId) {
    return;
  }

  store.closeSectionsOverviewPanel();
  await flushSceneEditorDrafts(deps, { force: true });
  await selectSceneEditorSection(deps, sectionId);
  reconcileCurrentEditorSession(deps);
  deps.render();
};

export const handleNewLine = async (deps, payload) => {
  if (isSectionsOverviewOpen(deps.store)) {
    return;
  }
  cancelSceneEditorDraftFlush(deps);

  const { store, render, subject, refs } = deps;
  const detail = payload?._event?.detail || {};
  const sectionId =
    getSectionIdFromPayload(payload) || store.selectSelectedSectionId?.();
  const draftSection = reconcileDraftSectionForSection(deps, sectionId);
  if (!draftSection) {
    return;
  }

  const lines = cloneSceneEditorLines(draftSection.lines);
  const requestedPosition =
    detail.position === "before" || detail.position === "after"
      ? detail.position
      : undefined;
  const selectedLineId = store.selectSelectedLineId();
  const baseLineId =
    typeof detail.lineId === "string" && detail.lineId
      ? detail.lineId
      : selectedLineId;
  const baseLine = baseLineId
    ? lines.find((line) => line.id === baseLineId)
    : undefined;
  const newLine = createDocumentDraftLine({
    sectionId: draftSection.sectionId || baseLine?.sectionId,
  });
  const baseIndex = baseLineId
    ? lines.findIndex((line) => line.id === baseLineId)
    : -1;

  if (requestedPosition === "before" && baseIndex >= 0) {
    lines.splice(baseIndex, 0, newLine);
  } else if (requestedPosition === "after" && baseIndex >= 0) {
    lines.splice(baseIndex + 1, 0, newLine);
  } else {
    lines.push(newLine);
  }

  const nextDraftSection = replaceSceneEditorDraftSectionLines(draftSection, {
    lines,
    source: "structure",
    dirty: true,
    actionLineIds: keepControlOnFirstLine(draftSection.lines[0]?.id, lines),
  });
  store.setDraftSection({ draftSection: nextDraftSection });
  recordSceneEditorLineEdit(deps, nextDraftSection);
  selectEditorTarget(deps, {
    sectionId: draftSection.sectionId,
    lineId: newLine.id,
  });
  render();
  scheduleSceneTextStatsRefresh(deps);
  subject.dispatch("sceneEditor.renderCanvas", {
    skipRender: true,
    syncPresentationState: true,
    skipAnimations: true,
  });

  const focusTarget = {
    sectionId: draftSection.sectionId,
    lineId: newLine.id,
    cursorPosition: 0,
  };
  requestAnimationFrame(() => {
    if (store.selectSelectedLineId() !== focusTarget.lineId) {
      return;
    }

    // The primitive owns caret recovery and cancels it on newer input. A
    // second page-level focus would start a fresh, stale request after that.
    focusLinesEditorLine(refs, focusTarget);
  });

  scheduleSceneEditorDraftFlush(deps, {
    reason: "structure",
  });
};

export const handleLineNavigation = (deps, payload) => {
  const { store, refs, render, subject } = deps;
  if (isSectionsOverviewOpen(store)) {
    return;
  }

  const { targetLineId, mode, direction, targetCursorPosition } =
    payload._event.detail;
  const sectionId =
    getSectionIdFromPayload(payload) ||
    findSectionIdForLine(store, targetLineId) ||
    store.selectSelectedSectionId?.();
  const currentLineId = store.selectSelectedLineId();

  if (mode === "block") {
    if (direction === "up" && currentLineId === targetLineId) {
      dispatchLineNavigationRender(subject, store, {
        previousLineId: currentLineId,
        nextLineId: targetLineId,
      });
      return;
    }

    selectEditorTarget(deps, { sectionId, lineId: targetLineId });
    render();

    if (targetLineId) {
      requestAnimationFrame(() => {
        scrollLinesEditorLineIntoView(refs, targetLineId, sectionId);
      });
    }

    dispatchLineNavigationRender(subject, store, {
      previousLineId: currentLineId,
      nextLineId: targetLineId,
    });
    return;
  }

  const resolvedCurrentLineId = currentLineId || targetLineId;
  let nextLineId = targetLineId;

  if (
    resolvedCurrentLineId &&
    targetLineId &&
    targetLineId !== resolvedCurrentLineId &&
    (direction === "up" || direction === "down" || direction === "end")
  ) {
    nextLineId = resolvedCurrentLineId;
  }

  if (nextLineId === resolvedCurrentLineId) {
    if (direction === "up" || direction === "end") {
      nextLineId = store.selectPreviousLineId({
        lineId: resolvedCurrentLineId,
      });
    } else if (direction === "down") {
      nextLineId = store.selectNextLineId({ lineId: resolvedCurrentLineId });
    }
  }

  if (nextLineId && nextLineId !== currentLineId) {
    const nextSectionId = findSectionIdForLine(store, nextLineId) || sectionId;
    const linesEditorRef = getLinesEditorRef(refs, {
      sectionId: nextSectionId,
      lineId: nextLineId,
    });

    selectEditorTarget(deps, { sectionId: nextSectionId, lineId: nextLineId });
    render();

    requestAnimationFrame(() => {
      if (linesEditorRef) {
        const isEndNavigation = targetCursorPosition === -1;
        focusLinesEditorLine(refs, {
          sectionId: nextSectionId,
          lineId: nextLineId,
          cursorPosition: isEndNavigation
            ? Number.MAX_SAFE_INTEGER
            : targetCursorPosition,
          goalColumn: isEndNavigation
            ? Number.MAX_SAFE_INTEGER
            : targetCursorPosition,
          direction: direction ?? undefined,
        });
      }

      dispatchLineNavigationRender(subject, store, {
        previousLineId: currentLineId,
        nextLineId,
      });
    });
  } else if (direction === "up" && currentLineId === targetLineId) {
    dispatchLineNavigationRender(subject, store, {
      previousLineId: currentLineId,
      nextLineId: targetLineId,
    });
  }
};

export const handleSwapLine = async (deps, payload) => {
  if (isSectionsOverviewOpen(deps.store)) {
    return;
  }
  cancelSceneEditorDraftFlush(deps);

  const { store, render, refs, subject } = deps;
  const detail = payload?._event?.detail || {};
  const direction =
    detail.direction === "up" || detail.direction === "down"
      ? detail.direction
      : undefined;
  const sectionId =
    getSectionIdFromPayload(payload) || store.selectSelectedSectionId?.();
  const lineId =
    typeof detail.lineId === "string" && detail.lineId
      ? detail.lineId
      : store.selectSelectedLineId();
  const draftSection = reconcileDraftSectionForSection(deps, sectionId);

  if (!direction || !lineId || !draftSection) {
    return;
  }

  const lines = cloneSceneEditorLines(draftSection.lines);
  const currentIndex = lines.findIndex((line) => line.id === lineId);
  const targetIndex = direction === "up" ? currentIndex - 1 : currentIndex + 1;

  if (currentIndex < 0 || targetIndex < 0 || targetIndex >= lines.length) {
    return;
  }

  const [movedLine] = lines.splice(currentIndex, 1);
  lines.splice(targetIndex, 0, movedLine);

  const nextDraftSection = replaceSceneEditorDraftSectionLines(draftSection, {
    lines,
    source: "structure",
    dirty: true,
    actionLineIds: keepControlOnFirstLine(draftSection.lines[0].id, lines),
  });
  store.setDraftSection({ draftSection: nextDraftSection });
  recordSceneEditorLineEdit(deps, nextDraftSection);
  selectEditorTarget(deps, {
    sectionId: draftSection.sectionId,
    lineId,
  });
  render();
  subject.dispatch("sceneEditor.renderCanvas", {
    skipRender: true,
    syncPresentationState: true,
    skipAnimations: true,
  });

  requestAnimationFrame(() => {
    scrollLinesEditorLineIntoView(refs, lineId, draftSection.sectionId);
    focusLinesEditorContainer(refs, draftSection.sectionId);
  });

  scheduleSceneEditorDraftFlush(deps, {
    reason: "structure",
  });
};

export const handleSectionTabRightClick = (deps, payload) => {
  const { store } = deps;
  if (isSectionsOverviewOpen(store)) {
    return;
  }

  payload._event.preventDefault();
  payload._event.stopPropagation();

  openSectionTabDropdown(deps, payload._event);
};

export const handleSectionsEmptySpaceContextMenu = (deps, payload) => {
  const { store, render } = deps;
  const event = payload._event;
  if (
    isSectionsOverviewOpen(store) ||
    event.target?.closest?.("[data-section-block-id]")
  ) {
    return;
  }

  event.preventDefault();
  event.stopPropagation();
  store.showAddSectionDropdownMenu({
    position: {
      x: event.clientX,
      y: event.clientY,
    },
  });
  render();
};

export const handleActionsDialogClose = (deps) => {
  const { render, store, subject } = deps;
  const suppressNext = store.selectSuppressNextActionsDialogClose?.() === true;
  const editorOpen = store.selectIsBackgroundTransformEditorOpen?.() === true;
  if (suppressNext) {
    store.clearSuppressNextActionsDialogClose?.();
    return;
  }

  if (editorOpen) {
    return;
  }

  const lineId = store.selectActionTargetLineId?.();
  if (lineId) {
    store.setSelectedLineId({ selectedLineId: lineId });
  }
  store.clearActionTargetLineId?.();
  store.closeBackgroundTransformEditor?.();
  clearTemporaryPresentationPreview({ store, subject });
  render();
};

export const handleTemporaryPresentationStateChange = (deps, payload) => {
  payload?._event?.stopPropagation?.();
  const { store, subject } = deps;
  const presentationState = normalizeTemporaryPresentationState(
    payload?._event?.detail,
  );
  store.setTemporaryPresentationState?.({
    presentationState,
  });
  requestTemporaryPresentationCanvasRender(subject);
};

export const handleDropdownMenuClickOverlay = (deps) => {
  const { store, render } = deps;
  store.hideDropdownMenu();
  render();
};

const getDefaultSectionName = (store, copy = {}) => {
  const scene = store.selectScene();
  const sectionCount = scene?.sections?.length || 0;
  return (copy.sectionFallback ?? "Section {index}").replaceAll(
    "{index}",
    String(sectionCount + 1),
  );
};

const moveSceneEditorSectionWithinScene = async (
  deps,
  { sectionId, direction } = {},
) => {
  const { store, projectService, appService } = deps;
  const copy = selectCopy(deps);
  const scene = store.selectScene();
  const sections = Array.isArray(scene?.sections) ? scene.sections : [];
  const sectionIndex = sections.findIndex(
    (section) => section.id === sectionId,
  );
  const targetSection =
    direction === "up"
      ? sections[sectionIndex - 1]
      : sections[sectionIndex + 1];

  if (!sectionId || !targetSection?.id) {
    return;
  }

  await flushSceneEditorDrafts(deps, { force: true });
  const didMove = await persistSceneEditorCommand(
    deps,
    async () => {
      assertSceneEditorCommandResult(
        await projectService.moveSectionItem({
          sectionId,
          position: direction === "up" ? "before" : "after",
          positionTargetId: targetSection.id,
        }),
        {
          appService,
          copy,
          fallbackMessage: copy.failedMoveSection ?? "Failed to move section",
        },
      );
    },
    {
      label: direction === "up" ? "move-section-up" : "move-section-down",
      meta: {
        sectionId,
        targetSectionId: targetSection.id,
      },
    },
  );
  if (!didMove) {
    return;
  }

  await refreshSceneEditorStateFromProject(deps);
  await selectSceneEditorSection(deps, sectionId);
};

// Deletes an action of the selected line from the line's action menu.
const deleteSelectedLineActions = async (
  deps,
  actionsType,
  { lineId, line },
) => {
  const { projectService, subject } = deps;
  const selectedLineId = lineId;
  const selectedLine = line;

  if (actionsType && selectedLineId && selectedLine) {
    // Keep editable content while clearing the dialogue presentation.
    if (actionsType === "dialogue") {
      const currentDialogue = selectedLine?.actions?.dialogue;
      if (currentDialogue) {
        await projectService.updateLineDialogueAction({
          lineId: selectedLineId,
          dialogue: { clear: true },
          preserve: ["dialogue.content"],
        });
      }
    } else {
      const currentActions = selectedLine?.actions || {};
      const nextActions = structuredClone(currentActions);
      delete nextActions[actionsType];

      await projectService.updateLineActions({
        lineId: selectedLineId,
        data: nextActions,
        replace: true,
      });
    }

    await refreshSceneEditorStateFromProject(deps);

    // Trigger re-render to update the view
    subject.dispatch("sceneEditor.renderCanvas", {});
  }
};

export const handleDropdownMenuClickItem = async (deps, payload) => {
  const { store, render, projectService, subject, appService } = deps;
  const copy = selectCopy(deps);
  const item = payload._event.detail.item || payload._event.detail;
  const action = item?.value;
  const dropdownState = store.selectDropdownMenu();
  const sectionId = dropdownState.sectionId;
  if (item?.disabled === true) {
    render();
    return;
  }
  const actionsType = dropdownState.actionsType;
  const lineId = dropdownState.lineId;
  const sceneId = store.selectSceneId();

  store.hideDropdownMenu();

  if (typeof action === "string" && action.startsWith("go-to-section:")) {
    const nextSectionId = action.replace("go-to-section:", "");
    if (nextSectionId) {
      await flushSceneEditorDrafts(deps, { force: true });
      await selectSceneEditorSection(deps, nextSectionId);
      reconcileCurrentEditorSession(deps);
      render();
      return;
    }
  }

  if (action === "add-section") {
    store.showSectionCreateDialog({
      defaultName: getDefaultSectionName(store, copy),
    });
    render();
    return;
  }

  if (action === "add-section-above" || action === "add-section-below") {
    store.showSectionCreateDialog({
      defaultName: getDefaultSectionName(store, copy),
      placementPosition: action === "add-section-above" ? "before" : "after",
      placementTargetSectionId: sectionId,
    });
    render();
    return;
  }

  if (action === "move-section-up" || action === "move-section-down") {
    await moveSceneEditorSectionWithinScene(deps, {
      sectionId,
      direction: action === "move-section-up" ? "up" : "down",
    });
    render();
    return;
  }

  if (action === "delete-section") {
    render();
    await flushSceneEditorDrafts(deps, { force: true });
    const didDelete = await persistSceneEditorCommand(
      deps,
      async () => {
        assertSceneEditorCommandResult(
          await projectService.deleteSectionItem({
            sceneId,
            sectionIds: [sectionId],
          }),
          {
            appService,
            copy,
            fallbackMessage:
              copy.failedDeleteSection ?? "Failed to delete section",
          },
        );
      },
      {
        label: "delete-section",
        meta: {
          sceneId,
          sectionId,
        },
      },
    );
    if (!didDelete) {
      render();
      return;
    }

    // Update store with new repository state
    syncStoreProjectState(store, projectService);
    reconcileCurrentEditorSession(deps);

    // Update scene data and select first remaining section
    const newScene = store.selectScene();
    if (newScene && newScene.sections.length > 0) {
      store.setSelectedSectionId({
        selectedSectionId: newScene.sections[0].id,
      });
    }
    reconcileCurrentEditorSession(deps);
  } else if (action === "duplicate-section") {
    await flushSceneEditorDrafts(deps, { force: true });
    let duplicateSectionId;
    const didDuplicate = await persistSceneEditorCommand(
      deps,
      async () => {
        duplicateSectionId = assertSceneEditorCommandResult(
          await projectService.duplicateSectionItem({
            sectionId,
          }),
          {
            appService,
            copy,
            fallbackMessage:
              copy.failedDuplicateSection ?? "Failed to duplicate section",
          },
        );
      },
      {
        label: "duplicate-section",
        meta: {
          sceneId,
          sectionId,
        },
      },
    );
    if (!didDuplicate) {
      render();
      return;
    }

    await refreshSceneEditorStateFromProject(deps);

    if (typeof duplicateSectionId === "string") {
      await selectSceneEditorSection(deps, duplicateSectionId);
    } else {
      subject.dispatch("sceneEditor.renderCanvas", {});
    }
  } else if (action === "move-section-scene") {
    store.showSectionMoveSceneDialog({
      sectionId,
    });
  } else if (action === "edit-section") {
    store.showSectionEditDialog({
      sectionId,
    });
  } else if (action === "delete-line") {
    await deleteSceneEditorLine(deps, lineId);
  } else if (action === "delete-actions") {
    await runRecordedLineCommand(
      deps,
      { lineId: store.selectSelectedLineId() },
      ({ lineId, line }) =>
        deleteSelectedLineActions(deps, actionsType, { lineId, line }),
    );
  }

  render();
};

export const handlePopoverClickOverlay = (deps) => {
  const { store, render } = deps;
  store.hidePopover();
  render();
};

export const handleSectionCreateDialogClose = (deps) => {
  const { store, render } = deps;
  store.hideSectionCreateDialog();
  render();
};

export const handleSectionMoveSceneDialogClose = (deps) => {
  const { store, render } = deps;
  store.hideSectionMoveSceneDialog();
  render();
};

export const handleSceneSettingsClick = (deps) => {
  const { store, render } = deps;
  store.showSceneSettingsDialog();
  render();
};

export const handleSceneSettingsDialogClose = (deps) => {
  const { store, render } = deps;
  store.hideSceneSettingsDialog();
  render();
};

export const handleSceneSettingsFormAction = (deps, payload) => {
  const { store, render, appService, refs, subject } = deps;
  const detail = payload._event.detail || {};
  const action = detail.actionId;

  if (action !== "save") {
    return;
  }

  const previousIsMuted = store.selectIsMuted();
  const showLineNumbers = detail.values?.showLineNumbers ?? true;
  const isMuted = detail.values?.isMuted ?? false;
  const fontSize = normalizeSceneEditorFontSize(detail.values?.fontSize);
  store.setSceneSettings({
    showLineNumbers,
    isMuted,
    fontSize,
  });
  appService.setUserConfig(SHOW_LINE_NUMBERS_CONFIG_KEY, showLineNumbers);
  appService.setUserConfig(IS_MUTED_CONFIG_KEY, isMuted);
  appService.setUserConfig(FONT_SIZE_CONFIG_KEY, fontSize);
  store.hideSceneSettingsDialog();
  render();

  requestAnimationFrame(() => {
    forEachLinesEditorRef(refs, (linesEditorRef) => {
      linesEditorRef?.hardRefresh?.();
    });
  });

  if (previousIsMuted !== isMuted) {
    subject.dispatch("sceneEditor.renderCanvas", {});
  }
};

export const handleSectionMoveSceneFormActionClick = async (deps, payload) => {
  const { store, render, projectService, appService, subject } = deps;
  const copy = selectCopy(deps);
  const detail = payload._event.detail || {};
  const action = detail.actionId;
  const values = detail.values || {};

  if (action === "cancel") {
    store.hideSectionMoveSceneDialog();
    render();
    return;
  }

  if (action !== "submit") {
    return;
  }

  const dialog = store.selectSectionMoveSceneDialog();
  const sectionId = dialog.sectionId;
  const sceneId = store.selectSceneId();
  const targetSceneId = values.sceneId;

  if (!sectionId || !sceneId || !targetSceneId) {
    appService?.showAlert({
      message:
        copy.selectSceneToMoveSection ?? "Select a scene to move this section.",
      title: copy.errorTitle ?? "Error",
    });
    return;
  }

  if (targetSceneId === sceneId) {
    appService?.showAlert({
      message: copy.selectDifferentScene ?? "Select a different scene.",
      title: copy.errorTitle ?? "Error",
    });
    return;
  }

  if (store.selectWouldRemoveAllSections({ sectionIds: [sectionId] })) {
    appService?.showAlert({
      message:
        copy.sceneMustKeepOneSection ??
        "This scene must keep at least one section.",
      title: copy.errorTitle ?? "Error",
    });
    return;
  }

  store.hideSectionMoveSceneDialog();

  const didMove = await persistSceneEditorCommand(
    deps,
    async () => {
      assertSceneEditorCommandResult(
        await projectService.moveSectionItem({
          sectionId,
          sceneId: targetSceneId,
          position: "last",
        }),
        {
          appService,
          copy,
          fallbackMessage: copy.failedMoveSection ?? "Failed to move section",
        },
      );
    },
    {
      label: "move-section-scene",
      meta: {
        sceneId,
        targetSceneId,
        sectionId,
      },
    },
  );
  if (!didMove) {
    render();
    return;
  }

  store.forgetOtherScenes();
  await refreshSceneEditorStateFromProject(deps);
  subject.dispatch("sceneEditor.renderCanvas", {});
  render();
};

export const handleSectionCreateFormActionClick = async (deps, payload) => {
  const { store, render, projectService } = deps;
  const detail = payload._event.detail || {};
  const action = detail.actionId;
  const values = detail.values || {};
  const nextSectionName = String(values.name || "").trim();

  if (action === "cancel") {
    store.hideSectionCreateDialog();
    render();
    return;
  }

  if (action === "submit") {
    const sectionCreateDialog = store.selectSectionCreateDialog();
    const isEditMode = sectionCreateDialog.mode === "edit";
    const sectionId = sectionCreateDialog.sectionId;
    const sceneId = store.selectSceneId();

    store.hideSectionCreateDialog();
    if (isEditMode) {
      if (sectionId && nextSectionName && sceneId) {
        await runSceneEditorPersistence(
          deps,
          async () => {
            await projectService.renameSectionItem({
              sceneId,
              sectionId,
              name: nextSectionName,
            });
          },
          {
            label: "edit-section",
            meta: {
              sceneId,
              sectionId,
            },
          },
        );

        syncStoreProjectState(store, projectService);
        reconcileCurrentEditorSession(deps);
      }

      render();
      return;
    }

    if (nextSectionName) {
      await createSceneEditorSectionWithName(
        deps,
        nextSectionName,
        syncStoreProjectState,
        {
          inheritPresentationFromSelectedLine:
            values.inheritPresentationFromSelectedLine ?? true,
          position: sectionCreateDialog.placementPosition || "last",
          positionTargetId: sectionCreateDialog.placementTargetSectionId,
        },
      );
      reconcileCurrentEditorSession(deps);
      render();
      return;
    }
  }

  render();
};

export const handleFormActionClick = async (deps, payload) => {
  const { store, render, projectService } = deps;
  const detail = payload._event.detail;

  const action = detail.actionId;
  const values = detail.values;

  if (action === "cancel") {
    store.hidePopover();
    render();
    return;
  }

  if (action === "submit") {
    const popoverState = store.selectPopover();
    const sectionId = popoverState.sectionId;
    const popoverMode = popoverState.mode;
    const sceneId = store.selectSceneId();
    const nextSectionName = String(values?.name || "").trim();

    // Hide popover
    store.hidePopover();

    if (popoverMode === "create-section" && nextSectionName && sceneId) {
      await createSceneEditorSectionWithName(
        deps,
        nextSectionName,
        syncStoreProjectState,
      );
      reconcileCurrentEditorSession(deps);
      render();
      return;
    }

    if (sectionId && nextSectionName && sceneId) {
      await runSceneEditorPersistence(
        deps,
        async () => {
          await projectService.renameSectionItem({
            sceneId,
            sectionId,
            name: nextSectionName,
          });
        },
        {
          label: "rename-section",
          meta: {
            sceneId,
            sectionId,
          },
        },
      );

      // Update store with new repository state
      syncStoreProjectState(store, projectService);
      reconcileCurrentEditorSession(deps);
    }

    render();
  }
};

export const handleToggleSectionsGraphView = (deps) => {
  const { store, render } = deps;
  store.toggleSectionsGraphView();
  render();
};

export const handleDownloadCanvasClick = async (deps) => {
  const { appService, graphicsService, refs, store, subject } = deps;
  if (store.selectIsCanvasUnavailable()) {
    return;
  }
  const copy = selectCopy(deps);

  try {
    // Save what the canvas shows. Rendering it again would start it from the
    // selected line and close a menu opened by clicking in the canvas.
    await waitForSceneEditorCanvasRender(subject);
    const canvasRoot = refs.previewCanvasHost?.getCanvasRoot?.();
    const imageDataUrl = await captureCanvasScreenImage(
      graphicsService,
      canvasRoot,
    );
    if (!imageDataUrl) {
      throw new Error("Canvas image is unavailable");
    }

    const blob = dataUrlToBlob(imageDataUrl);
    const savedPath = await appService.saveFilePicker(
      blob,
      createSceneCanvasFileName(),
      {
        title: copy.saveCanvasDialogTitle ?? "Save canvas image",
        filters: [
          { name: copy.pngFileTypeName ?? "PNG Image", extensions: ["png"] },
        ],
      },
    );
    if (!savedPath) {
      return;
    }

    appService.showToast({
      message: copy.canvasDownloaded ?? "Canvas downloaded.",
      status: "success",
    });
  } catch {
    appService.showToast({
      title: copy.errorTitle ?? "Error",
      message: copy.failedDownloadCanvas ?? "Failed to download canvas.",
      status: "error",
    });
  }
};

export const handlePreviewClick = (deps) => {
  const { store, render, appService, projectService } = deps;
  // The preview needs graphics too, which this device could not start. A
  // scene that is loading takes the place of the one a preview would show.
  if (
    store.selectIsCanvasUnavailable() ||
    store.selectIsScenePageLoading() ||
    !store.selectScene()?.sections?.length
  ) {
    return;
  }

  const openPreview = async () => {
    const copy = selectCopy(deps);
    let didPersistDraft = false;

    try {
      const sceneId = store.selectSceneId();
      const sectionId = store.selectSelectedSectionId?.();
      const lineId = store.selectSelectedLineId();

      await flushSceneEditorDrafts(deps, {
        sectionId,
        showErrorAlert: false,
        force: true,
      });
      if (
        store.selectIsScenePageLoading() ||
        store.selectSceneId() !== sceneId
      ) {
        return;
      }
      syncStoreProjectState(store, projectService);
      didPersistDraft = true;
      store.setSkipNextEditorBlurDraftFlush({ value: true });
      blurLinesEditorFocus(deps.refs);
      appService?.blurActiveElement?.();
      // A save that failed may have dropped the line preview was asked from;
      // start that section from its first line then.
      const sectionLines =
        store.selectScene()?.sections?.find((item) => item.id === sectionId)
          ?.lines ?? [];
      store.showPreviewSceneId({
        sceneId,
        sectionId,
        lineId: sectionLines.some((item) => item.id === lineId)
          ? lineId
          : sectionLines[0]?.id,
      });
      store.setSkipNextEditorBlurDraftFlush({ value: false });
      render();
      warnOnceIfAudioUnavailable(deps);
    } catch (error) {
      store.setSkipNextEditorBlurDraftFlush({ value: false });
      console.error("[sceneEditor] Failed to open preview", error);
      appService?.showAlert({
        message: withErrorDetails(
          didPersistDraft
            ? (copy.failedOpenPreview ?? "Failed to open preview")
            : (copy.failedSaveBeforePreview ??
                "Failed to save scene changes before preview"),
          error,
          copy.errorDetailsLabel ?? "Details:",
        ),
        title: copy.errorTitle ?? "Error",
      });
    }
  };

  void openPreview();
};

export const handlePreviewShortcut = (deps) => {
  handlePreviewClick(deps);
};

const deleteSceneEditorLine = async (deps, lineId) => {
  const { store, render, subject, appService } = deps;
  if (isSectionsOverviewOpen(store)) {
    return false;
  }

  const sectionId =
    findSectionIdForLine(store, lineId) || store.selectSelectedSectionId?.();

  if (!lineId || !sectionId) {
    return false;
  }

  const scene = store.selectScene();
  const section = scene?.sections?.find((item) => item.id === sectionId);
  const lines = Array.isArray(section?.lines) ? section.lines : [];
  const currentIndex = lines.findIndex((line) => line.id === lineId);
  if (currentIndex < 0) {
    return false;
  }

  const nextSelectedLineId =
    lines[currentIndex + 1]?.id || lines[currentIndex - 1]?.id;

  if (lines.length <= 1) {
    return false;
  }

  // The lines after a section's first line rely on the control it sets, so
  // that line is deleted only once the user has removed its control.
  if (currentIndex === 0 && lines[0].actions?.control?.resourceId) {
    const copy = selectCopy(deps);
    // Close the line menu before the alert opens over it.
    render();
    await appService.showAlert({
      message:
        copy.cannotDeleteFirstLineWithControl ??
        "The first line can't be deleted while it has a Control action. To delete this line, remove its Control action first.",
      title: copy.warningTitle ?? "Warning",
    });
    // The alert took the keyboard. Give it back to the lines, so that the
    // line shortcuts keep working.
    focusLinesEditorContainer(deps.refs, sectionId);
    return false;
  }

  cancelSceneEditorDraftFlush(deps);
  const draftSection =
    store.selectDraftSectionBySectionId?.({ sectionId }) ||
    reconcileDraftSectionForSection(deps, sectionId);
  if (!draftSection) {
    return false;
  }

  const nextLines = cloneSceneEditorLines(draftSection.lines).filter(
    (line) => line.id !== lineId,
  );
  const nextDraftSection = replaceSceneEditorDraftSectionLines(draftSection, {
    lines: nextLines,
    source: "structure",
    dirty: true,
  });

  store.setDraftSection({ draftSection: nextDraftSection });
  recordSceneEditorLineEdit(deps, nextDraftSection);
  selectEditorTarget(deps, {
    sectionId,
    lineId: nextSelectedLineId,
  });
  render();
  scheduleSceneTextStatsRefresh(deps);
  subject.dispatch("sceneEditor.renderCanvas", {
    skipRender: true,
    syncPresentationState: true,
    skipAnimations: true,
  });

  if (nextSelectedLineId) {
    focusLinesEditorContainer(deps.refs, sectionId);
    requestAnimationFrame(() => {
      scrollLinesEditorLineIntoView(deps.refs, nextSelectedLineId, sectionId);
      focusLinesEditorContainer(deps.refs, sectionId);
    });
  } else {
    focusLinesEditorContainer(deps.refs, sectionId);
  }
  scheduleSceneEditorDraftFlush(deps, {
    reason: "structure",
  });
  return true;
};

export const handleDeleteLineShortcut = async (deps, payload) => {
  const { store } = deps;
  const detail = payload?._event?.detail || {};
  const lineId =
    typeof detail.lineId === "string" && detail.lineId
      ? detail.lineId
      : store.selectSelectedLineId();

  await deleteSceneEditorLine(deps, lineId);
};

export const handleLineContextMenuRequest = (deps, payload) => {
  const { store, render } = deps;
  if (isSectionsOverviewOpen(store)) {
    return;
  }

  const detail = payload?._event?.detail || {};
  const lineId = detail.lineId;
  if (!lineId) {
    return;
  }

  selectEditorTarget(deps, {
    sectionId:
      getSectionIdFromPayload(payload) || findSectionIdForLine(store, lineId),
    lineId,
  });
  store.showLineDropdownMenu({
    position: detail.position || { x: 0, y: 0 },
    lineId,
  });
  render();
};

export const handleLineContextMenuDismiss = (deps) => {
  const { store, render } = deps;
  const dropdownState = store.selectDropdownMenu();
  if (!dropdownState.lineId) {
    return;
  }

  store.hideDropdownMenu();
  render();
};

const deleteLineActionItem = async (deps, payload, { line }) => {
  const { subject, render, projectService } = deps;
  const { actionType } = payload._event.detail;
  const selectedLine = line;
  if (!selectedLine || !selectedLine.actions) {
    return;
  }
  // Create a new actions object without the action to delete
  const newActions = { ...selectedLine.actions };
  if (newActions.hasOwnProperty(actionType)) {
    if (actionType === "dialogue") {
      newActions[actionType] = {
        content: newActions[actionType].content,
      };
    } else {
      delete newActions[actionType];
    }
  }
  await projectService.updateLineActions({
    lineId: selectedLine.id,
    data: newActions,
    replace: true,
  });
  // Update store with new repository state
  await refreshSceneEditorStateFromProject(deps);
  // Trigger re-render
  render();
  subject.dispatch("sceneEditor.renderCanvas", {});
};

export const handleLineDeleteActionItem = (deps, payload) =>
  runRecordedLineCommand(
    deps,
    { lineId: deps.store.selectSelectedLineId() },
    ({ line }) => deleteLineActionItem(deps, payload, { line }),
  );

export const handleHidePreviewScene = async (deps) => {
  await restoreSceneEditorFromPreview(deps);
};

export const handlePreviewCurrentLineChanged = (deps, payload) => {
  const { subject } = deps;
  const detail = payload?._event?.detail ?? {};
  const { sectionId, lineId } = detail;
  if (!lineId) {
    return;
  }

  subject.dispatch("sceneEditor.runtimeCurrentLineChanged", {
    sectionId,
    lineId,
  });
};

export const handleBackClick = (deps) => {
  const { appService } = deps;
  leaveToScenes(appService);
};

// Keeps the text editor focused, so a software keyboard does not move the
// button away before the tap ends.
export const handleAddControlMouseDown = (_deps, payload) => {
  payload._event.preventDefault();
};

// The notice on a section whose lines hold the player gives the line that
// needs one a control.
export const handleAddControlClick = (deps, payload) => {
  const { appService, projectService, render, store, subject } = deps;
  const { sectionId } = payload._event.currentTarget.dataset;
  const problem = store.selectControlProblem({ sectionId });
  if (!problem?.controlId) {
    return;
  }

  const copy = selectCopy(deps);
  return runRecordedLineCommand(
    deps,
    { lineId: problem.lineId },
    async ({ lineId }) => {
      const didSave = await saveLineCommand(async () => {
        assertSceneEditorCommandResult(
          await projectService.updateLineActions({
            lineId,
            data: {
              control: {
                resourceId: problem.controlId,
                resourceType: "control",
              },
            },
            replace: false,
          }),
          {
            appService,
            copy,
            fallbackMessage:
              copy.failedSaveLineActions ?? "Failed to save line actions",
          },
        );
      });
      if (!didSave) {
        return;
      }

      // The section may not be the selected one, whose draft alone is
      // refreshed with the page.
      takeProjectStateIntoPage(deps);
      reconcileDraftSectionForSection(deps, sectionId);
      takeSavedLineActionsIntoDraft(deps, lineId);
      await refreshSceneEditorLineSummaries(deps);
      render();
      subject.dispatch("sceneEditor.renderCanvas", {});
    },
  );
};

const deleteSystemAction = async (deps, payload, { line }) => {
  const { render, projectService, subject } = deps;
  const { actionType } = payload._event.detail;
  const selectedLine = line;
  if (!selectedLine) {
    return;
  }
  // Create a new actions object with the action cleared
  // For inherited actions, we set a "clear" value
  // to override inherited state. For non-inherited actions, we delete the key.
  const newActions = structuredClone(selectedLine.actions || {});
  if (actionType === "visual") {
    // Clear visual by setting empty items array
    newActions.visual = { items: [] };
  } else if (actionType === "character") {
    // Clear characters by setting empty items array
    newActions.character = { items: [] };
  } else if (actionType === "background") {
    // Clear background by setting without resourceId
    newActions.background = {};
  } else if (actionType === "bgm") {
    // Clear inherited BGM by writing an explicit empty action
    newActions.bgm = {};
  } else if (actionType === "sfx") {
    // Stop every active persistent SFX channel
    newActions.sfx = { channels: [] };
  } else if (actionType === "control") {
    newActions.control = {};
  } else {
    // For non-inherited actions, delete as before
    delete newActions[actionType];
  }
  if (actionType === "dialogue") {
    await projectService.updateLineDialogueAction({
      lineId: selectedLine.id,
      dialogue: { clear: true },
      preserve: ["dialogue.content"],
    });
  } else {
    await projectService.updateLineActions({
      lineId: selectedLine.id,
      data: newActions,
      replace: true,
    });
  }
  // Update store with new repository state
  await refreshSceneEditorStateFromProject(deps);
  // Trigger re-render
  render();

  subject.dispatch("sceneEditor.renderCanvas", {});
};

export const handleSystemActionsActionDelete = (deps, payload) =>
  runRecordedLineCommand(
    deps,
    { lineId: deps.store.selectSelectedLineId() },
    ({ line }) => deleteSystemAction(deps, payload, { line }),
  );
