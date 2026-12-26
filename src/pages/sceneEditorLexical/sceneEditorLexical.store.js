import {
  canChangeLaterSections,
  findSectionsWithoutControl,
  isLastStop,
} from "../../internal/sectionAdvance.js";
import { wouldRemoveAllSections } from "../../internal/sectionRemoval.js";
import { formatLoadingProgress } from "../../internal/ui/assetLoadingProgress.js";
import {
  createEditHistory,
  dropEditHistoryStep as dropHistoryStep,
  getEditHistoryStep,
  isEditHistoryEmpty,
  moveEditHistoryStep as moveHistoryStep,
  recordEditHistoryStep,
  resumeEditHistory as resumeHistory,
} from "../../internal/editHistory.js";
import { selectEditHistoryCopy } from "../../internal/ui/editHistory.js";
import {
  buildLayoutElements,
  isFragmentLayout,
} from "../../internal/project/layout.js";
import {
  toFlatItems,
  toHierarchyStructure,
} from "../../internal/project/tree.js";
import { buildSceneDocumentLineDecorations } from "../../internal/ui/sceneEditor/lineViewModels.js";
import {
  cloneSceneEditorLines,
  overlaySceneWithDraftSections,
} from "../../internal/ui/sceneEditorLexical/draftSection.js";
import { cloneTextStyle } from "../../internal/ui/sceneEditorLexical/contentModel.js";
import {
  constructProjectData,
  createVisualLayoutBuilder,
  toStoredVisualPresentationState,
  getSectionPresentation,
} from "../../internal/project/projection.js";
import {
  applyBackgroundTransformAnchorOrigin,
  normalizeBackgroundTransformEditorTransform,
} from "../../internal/ui/sceneEditor/backgroundTransformEditor.js";
import {
  emitSceneEditorTiming,
  getSceneEditorTimingDurationMs,
  getSceneEditorTimingNow,
} from "../../internal/ui/sceneEditor/sceneEditorTiming.js";
import {
  DEFAULT_PROJECT_RESOLUTION,
  formatHalfViewportCanvasMaxWidth,
  formatProjectResolutionAspectRatio,
  requireProjectResolution,
} from "../../internal/projectResolution.js";
import {
  localizeSceneEditorForm,
  selectSceneEditorCopy,
} from "../../internal/ui/sceneEditor/sceneEditorCopy.js";
import {
  buildSceneTextStats,
  createEmptySceneTextStats,
  formatSceneTextStatsLabel,
  normalizeSceneTextStats,
} from "../../internal/ui/sceneTextStats.js";
import {
  DEFAULT_PROJECT_LANGUAGE,
  normalizeProjectLanguage,
} from "../../internal/projectLanguage.js";
import { isTouchLandscape } from "../../internal/touchLayout.js";
import { getTextDirection } from "../../internal/textDirection.js";

const INACTIVE_SECTION_EDITOR_SELECTED_LINE_ID = "";

const SCENE_EDITOR_FONT_SIZE_OPTIONS = [
  { value: "xs", label: "Extra Small" },
  { value: "sm", label: "Small" },
  { value: "md", label: "Medium" },
  { value: "lg", label: "Large" },
  { value: "xl", label: "Extra Large" },
];
const DEFAULT_SCENE_EDITOR_FONT_SIZE = "md";
const MOBILE_KEYBOARD_TOOLBAR_HEIGHT_PX = 48;
const MOBILE_TAB_BAR_HEIGHT_PX = 64;
const MOBILE_PREVIEW_VERTICAL_PADDING_PX = 16;
const MOBILE_PREVIEW_MIN_HEIGHT_PX = 72;

const SCENE_EDITOR_DROPDOWN_COPY_KEYS = Object.freeze({
  "Add section": "addSectionMenuItem",
  "Add section above": "addSectionAboveMenuItem",
  "Add section below": "addSectionBelowMenuItem",
  "Move up": "moveUpMenuItem",
  "Move down": "moveDownMenuItem",
  Edit: "editMenuItem",
  Duplicate: "duplicateMenuItem",
  "Move to scene": "moveToSceneMenuItem",
  Delete: "deleteMenuItem",
});

const createSceneEditorFontSizeOptions = (copy = {}) => [
  { value: "xs", label: copy.fontSizeExtraSmall ?? "Extra Small" },
  { value: "sm", label: copy.fontSizeSmall ?? "Small" },
  { value: "md", label: copy.fontSizeMedium ?? "Medium" },
  { value: "lg", label: copy.fontSizeLarge ?? "Large" },
  { value: "xl", label: copy.fontSizeExtraLarge ?? "Extra Large" },
];

const localizeDropdownMenu = (dropdownMenu = {}, copy = {}) => {
  return {
    ...dropdownMenu,
    items: (dropdownMenu.items ?? []).map((item) => {
      const copyKey = SCENE_EDITOR_DROPDOWN_COPY_KEYS[item.label];
      return {
        ...item,
        label: copyKey ? (copy[copyKey] ?? item.label) : item.label,
      };
    }),
  };
};

const normalizeSceneEditorFontSize = (fontSize) =>
  SCENE_EDITOR_FONT_SIZE_OPTIONS.some((option) => option.value === fontSize)
    ? fontSize
    : DEFAULT_SCENE_EDITOR_FONT_SIZE;

const appendMissingIds = (orderedIds, allIds) => {
  const seen = new Set();
  const result = [];

  for (const id of orderedIds || []) {
    if (!allIds.includes(id) || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }

  for (const id of allIds || []) {
    if (seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }

  return result;
};

const getOrderedIdsFromHierarchy = (tree, fallbackIds) => {
  const orderedFromHierarchy = Array.isArray(tree)
    ? tree
        .map((node) =>
          typeof node?.id === "string" && node.id.length > 0 ? node.id : null,
        )
        .filter((id) => id !== null)
    : [];

  return appendMissingIds(orderedFromHierarchy, fallbackIds);
};

const toPlainObject = (value) => {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value
    : {};
};

const mergePresentationStates = (
  presentationState,
  temporaryPresentationState,
) => {
  return {
    ...toPlainObject(presentationState),
    ...toPlainObject(temporaryPresentationState),
  };
};

const getSectionLineChangesForSection = (state, sectionId) => {
  if (sectionId) {
    if (
      Object.prototype.hasOwnProperty.call(
        state.sectionLineChangesBySectionId ?? {},
        sectionId,
      )
    ) {
      return state.sectionLineChangesBySectionId[sectionId] ?? {};
    }

    return sectionId === state.selectedSectionId
      ? (state.sectionLineChanges ?? {})
      : {};
  }

  return state.sectionLineChanges ?? {};
};

const getSectionLinePresentationState = (state, lineId) => {
  const sectionLineChanges = getSectionLineChangesForSection(
    state,
    state.selectedSectionId,
  );
  const selectedLineEntry = (sectionLineChanges?.lines || []).find(
    (line) => line.id === lineId,
  );
  if (!selectedLineEntry) {
    return undefined;
  }

  return toStoredVisualPresentationState(
    toPlainObject(selectedLineEntry.presentationState),
  );
};

const getPreviousSectionLinePresentationState = (state, lineId) => {
  const sectionLineChanges = getSectionLineChangesForSection(
    state,
    state.selectedSectionId,
  );
  const lines = sectionLineChanges?.lines ?? [];
  const selectedLineIndex = lines.findIndex((line) => line.id === lineId);
  if (selectedLineIndex <= 0) {
    return {};
  }

  return toStoredVisualPresentationState(
    toPlainObject(lines[selectedLineIndex - 1].presentationState),
  );
};

const collectActionTargetSectionIds = (actions) => {
  const sectionIds = new Set();

  const scanActionValue = (value, key) => {
    if (key === "when") {
      return;
    }

    if (!value || typeof value !== "object") {
      return;
    }

    if (
      (key === "sectionTransition" || key === "resetStoryAtSection") &&
      typeof value.sectionId === "string" &&
      value.sectionId.length > 0
    ) {
      sectionIds.add(value.sectionId);
    }

    if (Array.isArray(value)) {
      value.forEach((entry) => scanActionValue(entry));
      return;
    }

    Object.entries(value).forEach(([entryKey, entryValue]) => {
      scanActionValue(entryValue, entryKey);
    });
  };

  scanActionValue(actions);

  return [...sectionIds];
};

const toFlatTree = (ids = []) => {
  return ids.map((id) => ({ id }));
};

const buildTextStyleOptions = (repositoryState = {}) => {
  const textStyles = repositoryState.textStyles || { items: {}, tree: [] };
  const textStyleItems = textStyles.items || {};
  const orderedIds = getOrderedIdsFromHierarchy(
    textStyles.tree,
    Object.keys(textStyleItems),
  );

  return orderedIds
    .map((id) => textStyleItems[id])
    .filter((item) => item?.type === "textStyle" && item?.id)
    .map((item) => ({
      id: item.id,
      name: item.name || item.id,
    }));
};

const MENTION_VARIABLE_TYPES = new Set(["string", "number", "integer"]);

const buildMentionTargetOptions = (repositoryState = {}) => {
  const variablesData = repositoryState.variables || { items: {}, tree: [] };
  const variableItems = variablesData.items || {};
  const flatItems = toFlatItems(variablesData);
  const seenIds = new Set(flatItems.map((item) => item.id));

  for (const [id, item] of Object.entries(variableItems)) {
    if (seenIds.has(id)) {
      continue;
    }

    flatItems.push({
      id,
      ...item,
    });
  }

  return flatItems
    .filter((item) => {
      const variableType = String(item?.variableType ?? "").toLowerCase();
      return MENTION_VARIABLE_TYPES.has(variableType);
    })
    .map((item) => ({
      id: item.id,
      label: item.name || item.id,
      variableType: String(item.variableType).toLowerCase(),
    }));
};

const buildMoveSectionSceneOptions = (repositoryState = {}, currentSceneId) => {
  const scenesData = repositoryState.scenes || { items: {}, tree: [] };
  return toFlatItems(scenesData)
    .filter((item) => item?.type === "scene" && item.id !== currentSceneId)
    .map((item) => ({
      value: item.id,
      label: item.name ?? item.id,
    }));
};

const isPlainObject = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

const HEX_COLOR_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

// The canvas keeps only the run styles the editor saves: bold, italic,
// underline and a hex color, which Route Engine accepts. It rejects others,
// such as fontSize or a named color, and when it rejects the first line, the
// scene cannot be opened to fix it.
const toCanvasTextStyle = (textStyle) => {
  const nextTextStyle = cloneTextStyle(textStyle);
  if (nextTextStyle?.fill && !HEX_COLOR_PATTERN.test(nextTextStyle.fill)) {
    delete nextTextStyle.fill;
  }

  return nextTextStyle && Object.keys(nextTextStyle).length > 0
    ? nextTextStyle
    : undefined;
};

const sanitizeDialogueContentInlineTextStyleMetadata = (content) => {
  if (!Array.isArray(content)) {
    return content;
  }

  let changed = false;
  const nextContent = content.map((item) => {
    if (!isPlainObject(item)) {
      return item;
    }

    const hasInlineTextStyle = Object.hasOwn(item, "textStyle");
    const hasTextStyleSegmentId = Object.hasOwn(item, "textStyleSegmentId");
    if (!hasInlineTextStyle && !hasTextStyleSegmentId) {
      return item;
    }

    const nextItem = { ...item };
    const textStyle = toCanvasTextStyle(item.textStyle);
    if (textStyle) {
      nextItem.textStyle = textStyle;
    } else {
      delete nextItem.textStyle;
    }
    delete nextItem.textStyleSegmentId;

    changed = true;
    return nextItem;
  });

  return changed ? nextContent : content;
};

const sanitizeSceneDialogueContentInlineTextStyleMetadata = (
  repositoryState = {},
) => {
  const sceneItems = repositoryState.scenes?.items;
  if (!isPlainObject(sceneItems)) {
    return repositoryState;
  }

  let scenesChanged = false;
  const nextSceneItems = {};

  Object.entries(sceneItems).forEach(([sceneId, scene]) => {
    const sectionItems = scene?.sections?.items;
    if (!isPlainObject(sectionItems)) {
      nextSceneItems[sceneId] = scene;
      return;
    }

    let sectionsChanged = false;
    const nextSectionItems = {};

    Object.entries(sectionItems).forEach(([sectionId, section]) => {
      const lineItems = section?.lines?.items;
      if (!isPlainObject(lineItems)) {
        nextSectionItems[sectionId] = section;
        return;
      }

      let linesChanged = false;
      const nextLineItems = {};

      Object.entries(lineItems).forEach(([lineId, line]) => {
        const dialogue = line?.actions?.dialogue;
        const nextContent = sanitizeDialogueContentInlineTextStyleMetadata(
          dialogue?.content,
        );

        if (nextContent === dialogue?.content) {
          nextLineItems[lineId] = line;
          return;
        }

        nextLineItems[lineId] = {
          ...line,
          actions: {
            ...line.actions,
            dialogue: {
              ...dialogue,
              content: nextContent,
            },
          },
        };
        linesChanged = true;
      });

      if (!linesChanged) {
        nextSectionItems[sectionId] = section;
        return;
      }

      nextSectionItems[sectionId] = {
        ...section,
        lines: {
          ...section.lines,
          items: nextLineItems,
        },
      };
      sectionsChanged = true;
    });

    if (!sectionsChanged) {
      nextSceneItems[sceneId] = scene;
      return;
    }

    nextSceneItems[sceneId] = {
      ...scene,
      sections: {
        ...scene.sections,
        items: nextSectionItems,
      },
    };
    scenesChanged = true;
  });

  if (!scenesChanged) {
    return repositoryState;
  }

  return {
    ...repositoryState,
    scenes: {
      ...repositoryState.scenes,
      items: nextSceneItems,
    },
  };
};

const prepareProjectDataSourceStateForPreview = (repositoryState = {}) => {
  return sanitizeSceneDialogueContentInlineTextStyleMetadata(repositoryState);
};

const getDraftSectionKey = (sceneId, sectionId) => {
  if (!sceneId || !sectionId) {
    return undefined;
  }

  return String(sceneId) + ":" + String(sectionId);
};

// The id of a section's block in the view, which is also its render key, so
// a section's editor is never reused for another section. View ids may hold
// only letters and digits, and section ids can hold any character, so every
// other character, and "x", is written as "x" and its six hex digits.
const toSectionBlockId = (sectionId) =>
  "sectionBlock" +
  Array.from(String(sectionId), (character) =>
    /^[a-wyzA-Z0-9]$/.test(character)
      ? character
      : "x" + character.codePointAt(0).toString(16).padStart(6, "0"),
  ).join("");

const getDraftSections = (state) => {
  const draftSections = Object.values(state.draftSections || {}).filter(
    (draftSection) => draftSection?.sceneId && draftSection?.sectionId,
  );
  const legacyDraftSection = state.draftSection;
  if (!legacyDraftSection?.sceneId || !legacyDraftSection?.sectionId) {
    return draftSections;
  }

  const legacyKey = getDraftSectionKey(
    legacyDraftSection.sceneId,
    legacyDraftSection.sectionId,
  );
  const hasLegacyDraftSection = draftSections.some(
    (draftSection) =>
      getDraftSectionKey(draftSection.sceneId, draftSection.sectionId) ===
      legacyKey,
  );

  if (!hasLegacyDraftSection) {
    draftSections.push(legacyDraftSection);
  }

  return draftSections;
};

const getDraftSectionForSelection = (state, sceneId, sectionId) => {
  const draftSectionKey = getDraftSectionKey(sceneId, sectionId);
  if (!draftSectionKey) {
    return undefined;
  }

  return state.draftSections?.[draftSectionKey];
};

const overlayDraftSectionOnRepositoryState = (
  repositoryState,
  draftSection,
) => {
  if (!draftSection?.sceneId || !draftSection?.sectionId) {
    return repositoryState;
  }

  const repositoryScenes = repositoryState?.scenes;
  const repositoryScene = repositoryScenes?.items?.[draftSection.sceneId];
  const repositorySections = repositoryScene?.sections;
  const repositorySection = repositorySections?.items?.[draftSection.sectionId];

  if (!repositoryScene || !repositorySection) {
    return repositoryState;
  }

  const draftLines = cloneSceneEditorLines(draftSection.lines);
  const lineItems = {};

  for (const line of draftLines) {
    if (!line?.id) {
      continue;
    }

    lineItems[line.id] = {
      ...repositorySection.lines?.items?.[line.id],
      id: line.id,
      actions: structuredClone(line.actions || {}),
    };
  }

  return {
    ...repositoryState,
    scenes: {
      ...repositoryScenes,
      items: {
        ...repositoryScenes?.items,
        [draftSection.sceneId]: {
          ...repositoryScene,
          sections: {
            ...repositorySections,
            items: {
              ...repositorySections?.items,
              [draftSection.sectionId]: {
                ...repositorySection,
                initialLineId:
                  draftLines[0]?.id ?? repositorySection.initialLineId,
                lines: {
                  ...repositorySection.lines,
                  items: lineItems,
                  tree: toFlatTree(Object.keys(lineItems)),
                },
              },
            },
          },
        },
      },
    },
  };
};

const overlayDraftSectionsOnRepositoryState = (repositoryState, state) => {
  return getDraftSections(state).reduce(
    (nextRepositoryState, draftSection) =>
      overlayDraftSectionOnRepositoryState(nextRepositoryState, draftSection),
    repositoryState,
  );
};

const buildProjectDataSourceState = (state) => {
  const repositoryState = state.repositoryState || {};
  const domainState = state.domainState || {};
  const domainScenes = domainState.scenes || {};
  const domainSections = domainState.sections || {};
  const domainLines = domainState.lines || {};

  if (Object.keys(domainScenes).length === 0) {
    return overlayDraftSectionsOnRepositoryState(repositoryState, state);
  }

  const sceneIds = Object.keys(domainScenes);
  const sceneItems = {};

  for (const sceneId of sceneIds) {
    const scene = domainScenes[sceneId];
    const sectionIds = Array.isArray(scene?.sectionIds) ? scene.sectionIds : [];
    const sectionItems = {};

    for (const sectionId of sectionIds) {
      const section = domainSections[sectionId];
      if (!section) {
        continue;
      }

      const draftSection = getDraftSectionForSelection(
        state,
        sceneId,
        sectionId,
      );
      const draftLines = cloneSceneEditorLines(draftSection?.lines);
      const lineIds = draftSection
        ? draftLines.map((line) => line.id)
        : Array.isArray(section.lineIds)
          ? section.lineIds
          : [];
      const lineItems = {};

      for (const lineId of lineIds) {
        const line =
          draftLines.find((draftLine) => draftLine.id === lineId) ||
          domainLines[lineId];
        if (!line) {
          continue;
        }

        lineItems[lineId] = {
          id: lineId,
          actions: structuredClone(line.actions || {}),
        };
      }

      sectionItems[sectionId] = {
        id: sectionId,
        name: section.name || `Section ${sectionId}`,
        initialLineId: draftSection ? draftLines[0]?.id : section.initialLineId,
        lines: {
          items: lineItems,
          tree: toFlatTree(Object.keys(lineItems)),
        },
      };
    }

    sceneItems[sceneId] = {
      id: sceneId,
      type: scene?.type || "scene",
      name: scene?.name || `Scene ${sceneId}`,
      initialSectionId: scene?.initialSectionId,
      sections: {
        items: sectionItems,
        tree: toFlatTree(Object.keys(sectionItems)),
      },
    };
  }

  return {
    ...repositoryState,
    story: {
      ...repositoryState.story,
      initialSceneId:
        domainState.story?.initialSceneId ||
        repositoryState.story?.initialSceneId,
    },
    scenes: {
      ...repositoryState.scenes,
      items: sceneItems,
      tree: toFlatTree(sceneIds),
    },
  };
};

export const createInitialState = () => ({
  isTouchMode: false,
  appWindowMetrics: { width: 0, height: 0 },
  mobileKeyboardState: {
    isVisible: false,
    bottom: 0,
    keyboardInset: 0,
    visualOffsetTop: 0,
    pageTop: 0,
    visualHeight: 0,
    layoutHeight: 0,
  },
  sceneId: undefined,
  selectedLineId: undefined,
  canvasAudioPreviewKey: undefined,
  sectionsGraphView: false,
  selectedSectionId: "1",
  sectionsOverviewPanel: {
    isOpen: false,
  },
  dropdownMenu: {
    isOpen: false,
    position: { x: 0, y: 0 },
    items: [],
    sectionId: null,
    actionsType: null,
    lineId: undefined,
  },
  popover: {
    isOpen: false,
    position: { x: 0, y: 0 },
    sectionId: null,
    mode: null,
    defaultName: "",
  },
  sectionCreateDialog: {
    isOpen: false,
    formKey: 0,
    mode: "create",
    sectionId: undefined,
    placementPosition: undefined,
    placementTargetSectionId: undefined,
    defaultValues: {
      name: "",
      inheritPresentationFromSelectedLine: true,
    },
  },
  sectionMoveSceneDialog: {
    isOpen: false,
    formKey: 0,
    sectionId: undefined,
    defaultValues: {
      sceneId: undefined,
    },
  },
  sceneSettings: {
    showLineNumbers: true,
    fontSize: DEFAULT_SCENE_EDITOR_FONT_SIZE,
  },
  sceneSettingsDialog: {
    isOpen: false,
    formKey: 0,
    defaultValues: {
      showLineNumbers: true,
      fontSize: DEFAULT_SCENE_EDITOR_FONT_SIZE,
      isMuted: false,
    },
  },
  repositoryState: {},
  repositoryRevision: 0,
  domainState: {},
  projectLanguage: DEFAULT_PROJECT_LANGUAGE,
  draftSection: undefined,
  draftSections: {},
  isNextSceneLoading: false,
  draftSaveTimerId: undefined,
  sceneTextStats: createEmptySceneTextStats(),
  sceneTextStatsRefreshHandle: undefined,
  lastDraftFlushStartedAt: 0,
  draftSavePendingSinceAt: 0,
  draftFlushInFlight: false,
  previewVisible: false,
  // The full-screen editor of a visual's layout, over the page. When it
  // closes, the visual panel opens again, in the visual's edit view when
  // `returnToEditView` is set.
  visualLayoutEditor: {
    isOpen: false,
    // Edit Layout saved the line and takes the scene for the editor.
    isOpening: false,
    sceneId: undefined,
    sectionId: undefined,
    lineId: undefined,
    visualId: undefined,
    returnToEditView: false,
    sceneBackdrop: undefined,
  },
  previewSceneId: undefined,
  previewSectionId: undefined,
  previewLineId: undefined,
  skipNextEditorBlurDraftFlush: false,
  presentationState: {},
  temporaryPresentationState: {},
  backgroundTransformEditor: {
    isOpen: false,
    transform: normalizeBackgroundTransformEditorTransform(),
    previewTransform: undefined,
    dragStartPosition: undefined,
    isDragCancelled: false,
    selectedElementMetrics: undefined,
    background: {},
    targetType: "background",
    actionKey: "background",
    action: undefined,
    itemIndex: undefined,
    item: undefined,
    targetId: undefined,
    targetName: undefined,
    suppressNextActionsDialogClose: false,
  },
  sectionLineChanges: {},
  sectionLineChangesBySectionId: {},
  isMuted: false,
  sceneLoadingProgress: { stage: "repository" },
  sceneLoadingDetailsVisible: false,
  isScenePageLoading: true,
  // Graphics could not start on this device, so the editor runs without its
  // canvas.
  isCanvasUnavailable: false,
  mountVersion: 0,
  // Counts the scenes asked for while the page is open. Only the last one
  // asked for is shown.
  sceneRequestCount: 0,
  isSceneAssetLoading: false,
  warnedAssetFileIds: [],
  lockingLineId: null, // Lock to prevent duplicate split/merge operations
  actionTargetLineId: undefined,
  // Pictures of the line's visuals, each alone, by visual id, for the visual
  // panel: `{ key, url }`, where `key` is the visual's render element as it was
  // drawn when the picture was taken.
  visualSnapshots: {},
  // Undo and redo for line edits, kept when the scene is left. A section's
  // baseline is its lines as of its last recorded edit; until then they are
  // the committed lines. Undo waits while a line action command runs or waits
  // to run.
  editHistory: createEditHistory(),
  editHistoryBaselines: {},
  runningLineCommandCount: 0,
  // Whether another scene may leave automatic advance or Auto mode on for this
  // one: undefined until asked, "reading" its lines, then "changes" or "none".
  otherScenesAdvance: undefined,
  deadEndTooltip: {
    open: false,
    x: 0,
    y: 0,
    content: "",
  },
});

export const setSceneId = ({ state }, { sceneId } = {}) => {
  if (sceneId !== state.sceneId) {
    state.editHistory = createEditHistory();
    state.editHistoryBaselines = {};
    // A saved draft is refreshed from the stored lines only while its scene is
    // open. Kept across a scene change, it could later show, and then save,
    // lines that are out of date. Unsaved drafts stay until they are saved.
    for (const [draftSectionKey, draftSection] of Object.entries(
      state.draftSections,
    )) {
      if (!draftSection.dirty) {
        delete state.draftSections[draftSectionKey];
      }
    }
    if (!state.draftSection?.dirty) {
      state.draftSection = undefined;
    }
    state.otherScenesAdvance = undefined;
  }
  state.sceneId = sceneId;
};

// From when a scene switch loads the next scene until the store has the scene
// it shows. A switch replaced by a later one leaves this for that one to end.
export const startNextSceneLoad = ({ state }) => {
  state.isNextSceneLoading = true;
};

export const finishNextSceneLoad = ({ state }) => {
  state.isNextSceneLoading = false;
};

export const selectIsNextSceneLoading = ({ state }) => {
  return state.isNextSceneLoading;
};

// Each section's lines as of its last recorded edit: its baseline, or its
// committed lines when no edit was recorded in it yet.
export const selectLineEditBaselines = ({ state }, { sectionIds } = {}) => {
  const baselines = {};
  let committedSections;
  for (const sectionId of sectionIds) {
    if (state.editHistoryBaselines[sectionId]) {
      baselines[sectionId] = state.editHistoryBaselines[sectionId];
      continue;
    }
    committedSections ??= selectCommittedScene({ state })?.sections ?? [];
    baselines[sectionId] =
      committedSections.find((section) => section.id === sectionId)?.lines ??
      [];
  }
  return baselines;
};

// Undo and redo wait while a line action command runs, the preview, the
// layout editor of a visual, the actions dialog or a transform editor is
// open or opening, or text is being composed.
export const selectIsEditHistoryBlocked = ({ state }) =>
  state.runningLineCommandCount > 0 ||
  state.previewVisible ||
  state.visualLayoutEditor.isOpen ||
  state.visualLayoutEditor.isOpening ||
  state.actionTargetLineId !== undefined ||
  state.backgroundTransformEditor.isOpen ||
  getDraftSections(state).some((draftSection) => draftSection.isComposing);

// Records an edit to the lines, when it touched any, and takes the sections'
// lines after it as their baselines.
export const recordLineEdit = (
  { state },
  { before, after, mergeKey, time, baselines } = {},
) => {
  if (Object.keys(before).length > 0) {
    recordEditHistoryStep(state.editHistory, {
      before,
      after,
      mergeKey,
      time,
    });
  }
  Object.assign(state.editHistoryBaselines, baselines);
};

// Forgets every recorded edit, so undo cannot bring back lines that were
// dropped because they could not be saved.
export const resetEditHistory = ({ state }) => {
  state.editHistory = createEditHistory();
  state.editHistoryBaselines = {};
};

export const selectEditHistory = ({ state }) => state.editHistory;

// Takes back the history kept when the scene was last left. A step restores
// only the lines it touched, so the history is kept whatever the scene holds
// now. An edit recorded while the scene was still opening stays instead.
export const resumeEditHistory = ({ state }, { retainedEditHistory } = {}) => {
  if (isEditHistoryEmpty(state.editHistory)) {
    state.editHistory = resumeHistory(retainedEditHistory);
  }
};

export const setEditHistoryBaselines = ({ state }, { baselines } = {}) => {
  Object.assign(state.editHistoryBaselines, baselines);
};

export const selectEditHistoryStep = ({ state }, { direction } = {}) =>
  getEditHistoryStep(state.editHistory, direction);

// Moves an undone or redone step to the other stack, and takes the restored
// sections' lines as their baselines.
export const moveEditHistoryStep = (
  { state },
  { direction, baselines } = {},
) => {
  moveHistoryStep(state.editHistory, direction);
  Object.assign(state.editHistoryBaselines, baselines);
};

export const dropEditHistoryStep = ({ state }, { direction } = {}) => {
  dropHistoryStep(state.editHistory, direction);
};

// Line action commands wait for each other, so several can be pending. Each
// one that starts also ends.
export const setLineCommandRunning = ({ state }, { running } = {}) => {
  state.runningLineCommandCount = Math.max(
    0,
    state.runningLineCommandCount + (running === true ? 1 : -1),
  );
};

export const setUiConfig = ({ state }, { uiConfig } = {}) => {
  state.isTouchMode =
    uiConfig?.id === "touch" || uiConfig?.inputMode === "touch";
};

export const setAppWindowMetrics = ({ state }, { width, height }) => {
  state.appWindowMetrics.width = width;
  state.appWindowMetrics.height = height;
};

const selectMobileSideBySide = ({ state }) =>
  isTouchLandscape({
    isTouchMode: state.isTouchMode,
    width: state.appWindowMetrics.width,
    height: state.appWindowMetrics.height,
  });

const selectMobileWorkspaceLayout = ({ state }) => {
  const sideBySide = selectMobileSideBySide({ state });
  let mobileSystemActionsDialogBottom = sideBySide
    ? selectMobileSceneEditorBottomInset({ state })
    : "0px";
  if (sideBySide && state.mobileKeyboardState.isVisible) {
    mobileSystemActionsDialogBottom = `calc(${mobileSystemActionsDialogBottom} + ${MOBILE_KEYBOARD_TOOLBAR_HEIGHT_PX}px)`;
  }
  return {
    mobileSideBySide: sideBySide,
    mobileWorkspaceStyle: sideBySide
      ? "display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); grid-template-rows: minmax(0, 1fr);"
      : "display: flex; flex-direction: column;",
    mobilePreviewPanelStyle: sideBySide
      ? "grid-column: 2; grid-row: 1; min-height: 0; overflow: hidden; border-left: 1px solid var(--border);"
      : "",
    mobilePresentationStatePadding: sideBySide ? "md" : "0",
    mobilePresentationStateStyle: sideBySide
      ? "flex: 1; min-height: 0; overflow: hidden;"
      : "",
    mobilePresentationStateScrollStyle: sideBySide
      ? "flex: 1; min-height: 0; overscroll-behavior: contain;"
      : "",
    mobileLinesPanelStyle: sideBySide
      ? `grid-column: 1; grid-row: 1; padding-bottom: ${MOBILE_KEYBOARD_TOOLBAR_HEIGHT_PX}px; box-sizing: border-box;`
      : "",
    mobileToolbarWidth: sideBySide ? "60%" : "100%",
    mobileSystemActionsDialogRight: sideBySide ? "40%" : "0px",
    mobileSystemActionsDialogBottom,
  };
};

export const setMobileKeyboardState = (
  { state },
  {
    isVisible,
    bottom,
    keyboardInset,
    visualOffsetTop,
    pageTop,
    visualHeight,
    layoutHeight,
  } = {},
) => {
  state.mobileKeyboardState.isVisible = isVisible === true;
  state.mobileKeyboardState.bottom = Number.isFinite(bottom)
    ? Math.max(0, Math.round(bottom))
    : 0;
  state.mobileKeyboardState.keyboardInset = Number.isFinite(keyboardInset)
    ? Math.max(0, Math.round(keyboardInset))
    : 0;
  state.mobileKeyboardState.visualOffsetTop = Number.isFinite(visualOffsetTop)
    ? Math.max(0, Math.round(visualOffsetTop))
    : 0;
  state.mobileKeyboardState.pageTop = Number.isFinite(pageTop)
    ? Math.max(0, Math.round(pageTop))
    : 0;
  state.mobileKeyboardState.visualHeight = Number.isFinite(visualHeight)
    ? Math.max(0, Math.round(visualHeight))
    : 0;
  state.mobileKeyboardState.layoutHeight = Number.isFinite(layoutHeight)
    ? Math.max(0, Math.round(layoutHeight))
    : 0;
};

export const selectMobileKeyboardState = ({ state }) => ({
  ...state.mobileKeyboardState,
});

export const setRepositoryState = ({ state }, { repository } = {}) => {
  state.repositoryState = repository;
};

export const setRepositoryRevision = ({ state }, { revision } = {}) => {
  state.repositoryRevision = Number.isFinite(revision) ? revision : 0;
};

export const setDomainState = ({ state }, { domainState } = {}) => {
  state.domainState = domainState || {};
};

export const setDraftSection = ({ state }, { draftSection } = {}) => {
  if (!draftSection?.sceneId || !draftSection?.sectionId) {
    state.draftSection = draftSection;
    return;
  }

  if (!state.draftSections) {
    state.draftSections = {};
  }

  const draftSectionKey = getDraftSectionKey(
    draftSection.sceneId,
    draftSection.sectionId,
  );
  state.draftSections[draftSectionKey] = draftSection;

  if (
    draftSection.sceneId === state.sceneId &&
    draftSection.sectionId === state.selectedSectionId
  ) {
    state.draftSection = draftSection;
  }
};

export const clearDraftSection = ({ state }, _payload = {}) => {
  const draftSectionKey = getDraftSectionKey(
    state.sceneId,
    state.selectedSectionId,
  );
  if (draftSectionKey && state.draftSections) {
    delete state.draftSections[draftSectionKey];
  }
  state.draftSection = undefined;
};

// Drops one section's draft, whichever section is selected.
export const removeDraftSection = ({ state }, { sceneId, sectionId } = {}) => {
  const draftSectionKey = getDraftSectionKey(sceneId, sectionId);
  if (draftSectionKey && state.draftSections) {
    delete state.draftSections[draftSectionKey];
  }
  if (
    state.draftSection?.sceneId === sceneId &&
    state.draftSection?.sectionId === sectionId
  ) {
    state.draftSection = undefined;
  }
};

export const setDraftSaveTimerId = ({ state }, { timerId } = {}) => {
  state.draftSaveTimerId = timerId;
};

export const clearDraftSaveTimer = ({ state }, _payload = {}) => {
  state.draftSaveTimerId = undefined;
};

export const setSceneTextStatsRefreshHandle = ({ state }, { handle } = {}) => {
  state.sceneTextStatsRefreshHandle = handle;
};

export const clearSceneTextStatsRefreshHandle = ({ state }, _payload = {}) => {
  state.sceneTextStatsRefreshHandle = undefined;
};

export const setProjectLanguage = ({ state }, { language } = {}) => {
  state.projectLanguage = normalizeProjectLanguage(language);
};

export const refreshSceneTextStats = ({ state }, _payload = {}) => {
  state.sceneTextStats = buildSceneTextStats(selectScene({ state }), {
    language: state.projectLanguage,
  });
};

export const setSceneTextStats = ({ state }, { stats } = {}) => {
  state.sceneTextStats = normalizeSceneTextStats(stats);
};

export const setLastDraftFlushStartedAt = ({ state }, { timestamp } = {}) => {
  state.lastDraftFlushStartedAt = Number.isFinite(timestamp) ? timestamp : 0;
};

export const setDraftSavePendingSinceAt = ({ state }, { timestamp } = {}) => {
  state.draftSavePendingSinceAt = Number.isFinite(timestamp) ? timestamp : 0;
};

export const setDraftFlushInFlight = ({ state }, { value } = {}) => {
  state.draftFlushInFlight = value === true;
};

export const showPreviewSceneId = (
  { state },
  { sceneId, sectionId, lineId } = {},
) => {
  state.previewVisible = true;
  state.previewSceneId = sceneId;
  state.previewSectionId = sectionId;
  state.previewLineId = lineId;
};

// Edit Layout has begun: the line is saved, then the scene taken, before the
// editor opens.
export const startOpeningVisualLayoutEditor = ({ state }) => {
  state.visualLayoutEditor.isOpening = true;
};

// Opens the layout of a visual on a line in the full-screen layout editor,
// drawn over `sceneBackdrop`, the line's rendered scene.
export const openVisualLayoutEditor = (
  { state },
  {
    sceneId,
    sectionId,
    lineId,
    visualId,
    returnToEditView = false,
    sceneBackdrop,
  } = {},
) => {
  state.visualLayoutEditor = {
    isOpen: true,
    isOpening: false,
    sceneId,
    sectionId,
    lineId,
    visualId,
    returnToEditView,
    sceneBackdrop,
  };
};

export const closeVisualLayoutEditor = ({ state }) => {
  state.visualLayoutEditor = createInitialState().visualLayoutEditor;
};

export const selectVisualLayoutEditor = ({ state }) => state.visualLayoutEditor;

export const hidePreviewScene = ({ state }, _payload = {}) => {
  state.previewVisible = false;
  state.previewSectionId = undefined;
  state.previewLineId = undefined;
};

export const setSkipNextEditorBlurDraftFlush = ({ state }, { value } = {}) => {
  state.skipNextEditorBlurDraftFlush = value === true;
};

export const selectSkipNextEditorBlurDraftFlush = ({ state }) => {
  return state.skipNextEditorBlurDraftFlush === true;
};

// The engine's presentation state, with visual layouts in their saved form.
export const setPresentationState = ({ state }, { presentationState } = {}) => {
  state.presentationState = toStoredVisualPresentationState(presentationState);
};

export const setTemporaryPresentationState = (
  { state },
  { presentationState } = {},
) => {
  state.temporaryPresentationState = toPlainObject(presentationState);
};

export const clearTemporaryPresentationState = ({ state }, _payload = {}) => {
  state.temporaryPresentationState = {};
};

export const selectTemporaryPresentationState = ({ state }) => {
  return toPlainObject(state.temporaryPresentationState);
};

// Layout builders by repository state, which the store replaces instead of
// changing it, so that a slider dragged in the visual panel builds layouts
// from the resources it already gathered.
const visualLayoutBuilders = new WeakMap();

const getVisualLayoutBuilder = (repositoryState) => {
  let builder = visualLayoutBuilders.get(repositoryState);
  if (!builder) {
    builder = createVisualLayoutBuilder(repositoryState, {
      keepStoredLayouts: true,
    });
    visualLayoutBuilders.set(repositoryState, builder);
  }
  return builder;
};

// The temporary presentation state as the engine takes it: visual layouts
// built from their saved form, with the text styles those layouts add.
export const selectTemporaryPresentationStateForEngine = ({ state }) => {
  const built = getVisualLayoutBuilder(state.repositoryState).buildActions(
    toPlainObject(state.temporaryPresentationState),
  );
  return {
    presentationState: built.actions,
    textStyles: built.textStyles,
  };
};

export const selectEffectivePresentationState = ({ state }) => {
  return mergePresentationStates(
    state.presentationState,
    state.temporaryPresentationState,
  );
};

export const openBackgroundTransformEditor = (
  { state },
  {
    background,
    transform,
    targetType = "background",
    actionKey = "background",
    action,
    itemIndex,
    item,
    targetId,
    targetName,
  } = {},
) => {
  state.backgroundTransformEditor.isOpen = true;
  state.backgroundTransformEditor.background = toPlainObject(background);
  state.backgroundTransformEditor.targetType = targetType;
  state.backgroundTransformEditor.actionKey = actionKey;
  state.backgroundTransformEditor.action = action
    ? toPlainObject(action)
    : undefined;
  state.backgroundTransformEditor.itemIndex = itemIndex;
  state.backgroundTransformEditor.item = item ? toPlainObject(item) : undefined;
  state.backgroundTransformEditor.targetId = targetId;
  state.backgroundTransformEditor.targetName = targetName;
  state.backgroundTransformEditor.transform =
    normalizeBackgroundTransformEditorTransform(transform);
  state.backgroundTransformEditor.previewTransform = undefined;
  state.backgroundTransformEditor.dragStartPosition = undefined;
  state.backgroundTransformEditor.isDragCancelled = false;
  state.backgroundTransformEditor.selectedElementMetrics = undefined;
};

export const closeBackgroundTransformEditor = ({ state }, _payload = {}) => {
  state.backgroundTransformEditor.isOpen = false;
  state.backgroundTransformEditor.previewTransform = undefined;
  state.backgroundTransformEditor.dragStartPosition = undefined;
  state.backgroundTransformEditor.isDragCancelled = false;
  state.backgroundTransformEditor.selectedElementMetrics = undefined;
};

export const setBackgroundTransformEditorSelectedElementMetrics = (
  { state },
  { metrics } = {},
) => {
  state.backgroundTransformEditor.selectedElementMetrics = metrics;
  state.backgroundTransformEditor.transform =
    applyBackgroundTransformAnchorOrigin({
      transform: state.backgroundTransformEditor.transform,
      selectedElementMetrics: metrics,
    });
};

// A change replaces the transform previewed from an inspector popover.
export const setBackgroundTransformEditorTransform = (
  { state },
  { transform } = {},
) => {
  state.backgroundTransformEditor.transform =
    normalizeBackgroundTransformEditorTransform(transform);
  state.backgroundTransformEditor.previewTransform = undefined;
};

// A transform chosen in an inspector popover and not submitted yet. Only the
// canvas shows it; a change or a cancel replaces it.
export const setBackgroundTransformEditorPreviewTransform = (
  { state },
  { transform } = {},
) => {
  state.backgroundTransformEditor.previewTransform =
    normalizeBackgroundTransformEditorTransform(transform);
};

export const clearBackgroundTransformEditorPreviewTransform = ({ state }) => {
  state.backgroundTransformEditor.previewTransform = undefined;
};

export const selectHasBackgroundTransformEditorPreviewTransform = ({ state }) =>
  state.backgroundTransformEditor.previewTransform !== undefined;

export const setBackgroundTransformEditorDragStartPosition = (
  { state },
  { dragStartPosition } = {},
) => {
  state.backgroundTransformEditor.dragStartPosition = dragStartPosition;
};

export const clearBackgroundTransformEditorDragStartPosition = (
  { state },
  _payload = {},
) => {
  state.backgroundTransformEditor.dragStartPosition = undefined;
};

// A canvas drag starts or ends, so the next one starts where it finds the
// target.
export const resetBackgroundTransformEditorDrag = ({ state }) => {
  state.backgroundTransformEditor.dragStartPosition = undefined;
  state.backgroundTransformEditor.isDragCancelled = false;
};

// A cancelled pointer, such as the first finger of a pinch, drops its drag:
// the target goes back to where the drag found it, and the moves the pointer
// sends until it lifts move nothing.
export const cancelBackgroundTransformEditorDrag = ({ state }) => {
  const editor = state.backgroundTransformEditor;
  const start = editor.dragStartPosition;
  if (start) {
    editor.transform.x = start.transformStartX;
    editor.transform.y = start.transformStartY;
    editor.transform.scaleX = start.transformStartScaleX;
    editor.transform.scaleY = start.transformStartScaleY;
  }
  editor.dragStartPosition = undefined;
  editor.isDragCancelled = true;
};

export const suppressNextActionsDialogClose = ({ state }, _payload = {}) => {
  state.backgroundTransformEditor.suppressNextActionsDialogClose = true;
};

export const clearSuppressNextActionsDialogClose = (
  { state },
  _payload = {},
) => {
  state.backgroundTransformEditor.suppressNextActionsDialogClose = false;
};

export const selectSuppressNextActionsDialogClose = ({ state }) => {
  return (
    state.backgroundTransformEditor.suppressNextActionsDialogClose === true
  );
};

export const selectBackgroundTransformEditor = ({ state }) => {
  return state.backgroundTransformEditor;
};

// The editor as the canvas draws it: with the previewed transform while an
// inspector popover previews one.
export const selectCanvasBackgroundTransformEditor = ({ state }) => {
  const editor = state.backgroundTransformEditor;
  if (editor.previewTransform === undefined) {
    return editor;
  }

  return {
    ...editor,
    transform: editor.previewTransform,
  };
};

export const selectIsBackgroundTransformEditorOpen = ({ state }) => {
  return state.backgroundTransformEditor.isOpen === true;
};

const syncPresentationStateFromSelectedLineChanges = (state) => {
  const syncedPresentationState = getSectionLinePresentationState(
    state,
    state.selectedLineId,
  );
  if (syncedPresentationState !== undefined) {
    state.presentationState = syncedPresentationState;
  }
};

export const setSectionLineChanges = ({ state }, { changes } = {}) => {
  state.sectionLineChanges = changes ?? {};
  if (state.selectedSectionId) {
    state.sectionLineChangesBySectionId[state.selectedSectionId] =
      state.sectionLineChanges;
  }
  syncPresentationStateFromSelectedLineChanges(state);
};

export const setSectionLineChangesBySectionId = (
  { state },
  { changesBySectionId } = {},
) => {
  state.sectionLineChangesBySectionId = toPlainObject(changesBySectionId);
  state.sectionLineChanges = state.selectedSectionId
    ? (state.sectionLineChangesBySectionId[state.selectedSectionId] ?? {})
    : {};
  syncPresentationStateFromSelectedLineChanges(state);
};

export const setSceneLoadingDetailsVisible = ({ state }, { visible }) => {
  state.sceneLoadingDetailsVisible = visible;
};

export const setSceneLoadingProgress = ({ state }, progress) => {
  state.sceneLoadingProgress = progress;
};

export const setScenePageLoading = ({ state }, { isLoading } = {}) => {
  state.isScenePageLoading = isLoading;
  if (isLoading) state.sceneLoadingProgress = { stage: "scenes" };
};

export const advanceMountVersion = ({ state }) => {
  state.mountVersion += 1;
};

export const selectMountVersion = ({ state }) => state.mountVersion;

export const advanceSceneRequest = ({ state }) => {
  state.sceneRequestCount += 1;
};

export const selectSceneRequestCount = ({ state }) => state.sceneRequestCount;

export const selectIsScenePageLoading = ({ state }) => {
  return state.isScenePageLoading;
};

export const markCanvasUnavailable = ({ state }) => {
  state.isCanvasUnavailable = true;
};

export const selectIsCanvasUnavailable = ({ state }) => {
  return state.isCanvasUnavailable;
};

// The visuals' pictures are taken while the actions dialog is open, from the
// canvas.
export const selectShouldCaptureVisualSnapshots = ({ state }) =>
  !state.isCanvasUnavailable && state.actionTargetLineId !== undefined;

export const selectVisualSnapshots = ({ state }) => state.visualSnapshots;

export const setVisualSnapshots = ({ state }, { snapshots } = {}) => {
  state.visualSnapshots = snapshots;
};

// A picture taken elsewhere, such as by the layout editor, kept until the
// canvas draws the visual again.
export const setVisualSnapshot = ({ state }, { visualId, url } = {}) => {
  state.visualSnapshots[visualId] = { url };
};

// The visuals' pictures by visual id, for the visual panel. Without a canvas
// there are none to wait for.
export const selectVisualSnapshotUrls = ({ state }) => {
  if (state.isCanvasUnavailable) {
    return undefined;
  }
  return Object.fromEntries(
    Object.entries(state.visualSnapshots).map(([visualId, { url }]) => [
      visualId,
      url,
    ]),
  );
};

export const setSceneAssetLoading = ({ state }, { isLoading } = {}) => {
  state.isSceneAssetLoading = isLoading;
};

export const selectIsSceneAssetLoading = ({ state }) => {
  return state.isSceneAssetLoading;
};

export const selectWarnedAssetFileIds = ({ state }) => {
  return state.warnedAssetFileIds;
};

export const markAssetWarningsShown = ({ state }, { fileIds }) => {
  for (const fileId of fileIds) {
    if (!state.warnedAssetFileIds.includes(fileId)) {
      state.warnedAssetFileIds.push(fileId);
    }
  }
};

export const selectSectionLineChanges = ({ state }) => {
  return state.sectionLineChanges;
};

export const selectPreviewScene = ({ state }) => {
  return {
    previewVisible: state.previewVisible,
    visualLayoutEditorOpen: state.visualLayoutEditor.isOpen,
    previewSceneId: state.previewSceneId,
  };
};

// Repository selectors
export const selectRepositoryState = ({ state }) => {
  return state.repositoryState;
};

export const selectRepositoryRevision = ({ state }) => {
  return state.repositoryRevision;
};

export const selectDomainState = ({ state }) => {
  return state.domainState;
};

export const selectDraftSection = ({ state }) => {
  const draftSectionKey = getDraftSectionKey(
    state.sceneId,
    state.selectedSectionId,
  );
  return state.draftSections?.[draftSectionKey] ?? state.draftSection;
};

export const selectDraftSectionBySectionId = (
  { state },
  { sectionId } = {},
) => {
  const draftSectionKey = getDraftSectionKey(state.sceneId, sectionId);
  if (!draftSectionKey) {
    return undefined;
  }

  return state.draftSections?.[draftSectionKey];
};

export const selectPendingDraftSections = ({ state }) => {
  return getDraftSections(state).filter((draftSection) => draftSection?.dirty);
};

export const selectDraftSaveTimerId = ({ state }) => {
  return state.draftSaveTimerId;
};

export const selectSceneTextStatsRefreshHandle = ({ state }) => {
  return state.sceneTextStatsRefreshHandle;
};

export const selectProjectLanguage = ({ state }) => {
  return state.projectLanguage;
};

export const selectSceneTextStats = ({ state }) => {
  return normalizeSceneTextStats(state.sceneTextStats);
};

export const selectLastDraftFlushStartedAt = ({ state }) => {
  return state.lastDraftFlushStartedAt;
};

export const selectDraftSavePendingSinceAt = ({ state }) => {
  return state.draftSavePendingSinceAt;
};

export const selectDraftFlushInFlight = ({ state }) => {
  return state.draftFlushInFlight === true;
};

export const selectCharacters = ({ state }) => {
  const characters = state.repositoryState.characters?.items || {};
  const processedCharacters = {};

  Object.keys(characters).forEach((characterId) => {
    const character = characters[characterId];
    if (character.type === "character") {
      processedCharacters[characterId] = {
        name: character.name,
        variables: {
          name: character.name || "Unnamed Character",
        },
        sprites: {},
      };
      if (character.nameVariableId) {
        processedCharacters[characterId].nameVariableId =
          character.nameVariableId;
      }

      // Process sprite parts if they exist
      if (character.sprites && character.sprites.items) {
        Object.keys(character.sprites.items).forEach((spriteId) => {
          const sprite = character.sprites.items[spriteId];
          if (sprite.fileId) {
            processedCharacters[characterId].sprites[spriteId] = {
              fileId: sprite.fileId,
            };
          }
        });
      }
    }
  });

  return processedCharacters;
};

export const selectLayouts = ({ state }) => {
  const layouts = state.repositoryState.layouts?.items || {};
  const images = state.repositoryState.images?.items || {};
  const textStylesData = state.repositoryState.textStyles || {
    items: {},
    tree: [],
  };
  const colors = state.repositoryState.colors || { items: {}, tree: [] };
  const fonts = state.repositoryState.fonts || { items: {}, tree: [] };
  const files = state.repositoryState.files || { items: {}, tree: [] };
  const processedLayouts = {};

  Object.keys(layouts).forEach((layoutId) => {
    const layout = layouts[layoutId];
    if (layout.type === "layout") {
      processedLayouts[layoutId] = {
        id: layoutId,
        name: layout.name,
        layoutType: layout.layoutType,
        isFragment: isFragmentLayout(layout),
        elements: buildLayoutElements(
          toHierarchyStructure(layout.elements),
          images,
          textStylesData,
          colors,
          fonts,
          {
            layoutId,
            layoutType: layout.layoutType,
            layoutSchemaVersion: layout.layoutSchemaVersion,
            filesData: files,
            layoutsData: layouts,
          },
        ).elements,
      };
    }
  });

  return processedLayouts;
};

const buildSceneFromDomainState = ({ state }) => {
  if (!state.sceneId) {
    return null;
  }

  const domainState = selectDomainState({ state });
  const scene = domainState?.scenes?.[state.sceneId];
  if (!scene) {
    return null;
  }

  const sectionsById = domainState?.sections || {};
  const linesById = domainState?.lines || {};

  const sections = (scene.sectionIds || [])
    .map((sectionId) => sectionsById[sectionId])
    .filter((section) => !!section)
    .map((section) => ({
      ...section,
      lines: (section.lineIds || [])
        .map((lineId) => linesById[lineId])
        .filter((line) => !!line),
    }));

  const repositoryInitialSectionId =
    state.repositoryState?.scenes?.items?.[state.sceneId]?.initialSectionId;

  return {
    ...scene,
    initialSectionId:
      scene.initialSectionId || repositoryInitialSectionId || sections[0]?.id,
    sections,
  };
};

// The sections of a scene as the project saves it, with their lines, in order.
const readRepositorySections = (repositoryScene) => {
  const sectionItems = repositoryScene.sections?.items || {};
  const orderedSectionIds = getOrderedIdsFromHierarchy(
    repositoryScene.sections?.tree,
    Object.keys(sectionItems),
  );

  return orderedSectionIds
    .map((sectionId) => ({
      id: sectionId,
      ...sectionItems[sectionId],
    }))
    .filter((section) => !!section?.id && section.type !== "folder")
    .map((section) => {
      const lineItems = section.lines?.items || {};
      const orderedLineIds = getOrderedIdsFromHierarchy(
        section.lines?.tree,
        Object.keys(lineItems),
      );

      return {
        ...section,
        lines: orderedLineIds
          .map((lineId) => ({
            id: lineId,
            ...lineItems[lineId],
          }))
          .filter((line) => !!line?.id),
      };
    });
};

const buildSceneFromRepositoryState = ({ state }) => {
  if (!state.sceneId) {
    return null;
  }

  const repositoryScene = state.repositoryState?.scenes?.items?.[state.sceneId];
  if (!repositoryScene || repositoryScene.type !== "scene") {
    return null;
  }

  return {
    id: state.sceneId,
    ...repositoryScene,
    sections: readRepositorySections(repositoryScene),
  };
};

export const selectCommittedScene = ({ state }) => {
  const domainScene = buildSceneFromDomainState({ state });
  if (domainScene) {
    return domainScene;
  }

  return buildSceneFromRepositoryState({ state });
};

export const selectScene = ({ state }) => {
  const baseScene = selectCommittedScene({ state });
  return overlaySceneWithDraftSections(baseScene, getDraftSections(state));
};

export const selectSceneId = ({ state }) => {
  return state.sceneId;
};

export const selectSelectedSectionId = ({ state }) => {
  return state.selectedSectionId;
};

export const selectSelectedLineId = ({ state }) => {
  return state.selectedLineId;
};

export const selectPreviousPresentationState = ({ state }) => {
  return getPreviousSectionLinePresentationState(state, state.selectedLineId);
};

export const selectCanvasAudioPreviewKey = ({ state }) => {
  return state.canvasAudioPreviewKey;
};

export const setCanvasAudioPreviewKey = ({ state }, { previewKey } = {}) => {
  state.canvasAudioPreviewKey = previewKey;
};

export const setSelectedLineId = ({ state }, { selectedLineId } = {}) => {
  const selectionChanged = state.selectedLineId !== selectedLineId;
  const syncedPresentationState = getSectionLinePresentationState(
    state,
    selectedLineId,
  );
  state.selectedLineId = selectedLineId;
  if (selectionChanged) {
    state.temporaryPresentationState = {};
  }
  if (!selectedLineId) {
    state.presentationState = {};
    return;
  }

  if (syncedPresentationState !== undefined) {
    state.presentationState = syncedPresentationState;
  }
};

export const selectActionTargetLineId = ({ state }) => {
  return state.actionTargetLineId;
};

export const setActionTargetLineId = ({ state }, { lineId } = {}) => {
  state.actionTargetLineId = lineId;
};

export const clearActionTargetLineId = ({ state }, _payload = {}) => {
  state.actionTargetLineId = undefined;
};

export const setSelectedSectionId = ({ state }, { selectedSectionId } = {}) => {
  state.selectedSectionId = selectedSectionId;
};

export const openSectionsOverviewPanel = ({ state }, _payload = {}) => {
  state.sectionsOverviewPanel.isOpen = true;
  state.deadEndTooltip.open = false;
};

export const closeSectionsOverviewPanel = ({ state }, _payload = {}) => {
  state.sectionsOverviewPanel.isOpen = false;
  state.deadEndTooltip.open = false;
};

export const selectIsSectionsOverviewOpen = ({ state }) => {
  return state.sectionsOverviewPanel.isOpen;
};

// Set lock to prevent duplicate split/merge operations on the same line
export const setLockingLineId = ({ state }, { lineId } = {}) => {
  state.lockingLineId = lineId;
};

// Clear lock after split/merge operation completes
export const clearLockingLineId = ({ state }, _payload = {}) => {
  state.lockingLineId = null;
};

// Get current locked line ID
export const selectLockingLineId = ({ state }) => {
  return state.lockingLineId;
};

export const selectDropdownMenu = ({ state }) => {
  return state.dropdownMenu;
};

export const selectPopover = ({ state }) => {
  return state.popover;
};

export const selectSectionCreateDialog = ({ state }) => {
  return state.sectionCreateDialog;
};

export const selectSectionMoveSceneDialog = ({ state }) => {
  return state.sectionMoveSceneDialog;
};

// Deleting the sections, or moving them to another scene, would leave the
// current scene without a section.
export const selectWouldRemoveAllSections = ({ state }, { sectionIds }) => {
  const sections =
    state.repositoryState?.scenes?.items?.[state.sceneId]?.sections;
  return (
    Object.keys(sections?.items ?? {}).length <= 1 ||
    wouldRemoveAllSections(sections, sectionIds)
  );
};

export const showSectionDropdownMenu = (
  { state },
  { position, sectionId } = {},
) => {
  const scene = selectCommittedScene({ state });
  const sceneOptions = buildMoveSectionSceneOptions(
    state.repositoryState,
    state.sceneId,
  );
  const sections = Array.isArray(scene?.sections) ? scene.sections : [];
  const sectionIndex = sections.findIndex(
    (section) => section.id === sectionId,
  );
  const hasPreviousSection = sectionIndex > 0;
  const hasNextSection =
    sectionIndex >= 0 && sectionIndex < sections.length - 1;
  const items = [
    { label: "Add section above", type: "item", value: "add-section-above" },
    { label: "Add section below", type: "item", value: "add-section-below" },
  ];

  if (hasPreviousSection) {
    items.push({ label: "Move up", type: "item", value: "move-section-up" });
  }

  if (hasNextSection) {
    items.push({
      label: "Move down",
      type: "item",
      value: "move-section-down",
    });
  }

  items.push(
    { label: "Edit", type: "item", value: "edit-section" },
    { label: "Duplicate", type: "item", value: "duplicate-section" },
  );

  const canRemoveSection = !selectWouldRemoveAllSections(
    { state },
    { sectionIds: [sectionId] },
  );

  if (sceneOptions.length > 0 && canRemoveSection) {
    items.push({
      label: "Move to scene",
      type: "item",
      value: "move-section-scene",
    });
  }

  if (canRemoveSection) {
    items.push({ label: "Delete", type: "item", value: "delete-section" });
  }

  state.dropdownMenu = {
    isOpen: true,
    position,
    items,
    sectionId,
    actionsType: null,
    lineId: undefined,
  };
};

export const showAddSectionDropdownMenu = ({ state }, { position } = {}) => {
  state.dropdownMenu.isOpen = true;
  state.dropdownMenu.position = position;
  state.dropdownMenu.items = [
    { label: "Add section", type: "item", value: "add-section" },
  ];
  state.dropdownMenu.sectionId = null;
  state.dropdownMenu.actionsType = null;
  state.dropdownMenu.lineId = undefined;
};

export const showSectionsOverviewDropdownMenu = (
  { state },
  { position } = {},
) => {
  const scene = selectScene({ state });
  const items = (scene?.sections || []).map((section, index) => ({
    label: `${index + 1}. ${section.name || `Section ${index + 1}`}`,
    type: "item",
    value: `go-to-section:${section.id}`,
  }));

  state.dropdownMenu = {
    isOpen: true,
    position,
    items,
    sectionId: null,
    actionsType: null,
    lineId: undefined,
  };
};

export const showActionsDropdownMenu = (
  { state },
  { position, actionsType } = {},
) => {
  state.dropdownMenu = {
    isOpen: true,
    position,
    items: [{ label: "Delete", type: "item", value: "delete-actions" }],
    sectionId: null,
    actionsType,
    lineId: undefined,
  };
};

export const showLineDropdownMenu = ({ state }, { position, lineId } = {}) => {
  state.dropdownMenu = {
    isOpen: true,
    position,
    items: [{ label: "Delete", type: "item", value: "delete-line" }],
    sectionId: null,
    actionsType: null,
    lineId,
  };
};

export const hideDropdownMenu = ({ state }, _payload = {}) => {
  state.dropdownMenu = {
    isOpen: false,
    position: { x: 0, y: 0 },
    items: [],
    sectionId: null,
    actionsType: null,
    lineId: undefined,
  };
};

export const showPopover = (
  { state },
  { position, sectionId, mode, defaultName } = {},
) => {
  state.popover = {
    isOpen: true,
    position,
    sectionId,
    mode: mode || "rename-section",
    defaultName: defaultName || "",
  };
};

export const hidePopover = ({ state }, _payload = {}) => {
  state.popover = {
    isOpen: false,
    position: { x: 0, y: 0 },
    sectionId: null,
    mode: null,
    defaultName: "",
  };
};

export const showSectionCreateDialog = (
  { state },
  { defaultName, placementPosition, placementTargetSectionId } = {},
) => {
  state.sectionCreateDialog = {
    isOpen: true,
    formKey: (state.sectionCreateDialog?.formKey || 0) + 1,
    mode: "create",
    sectionId: undefined,
    placementPosition,
    placementTargetSectionId,
    defaultValues: {
      name: defaultName || "",
      inheritPresentationFromSelectedLine: true,
    },
  };
};

export const showSectionEditDialog = ({ state }, { sectionId } = {}) => {
  const scene = selectCommittedScene({ state });
  const section = scene?.sections?.find((section) => section.id === sectionId);

  state.sectionCreateDialog = {
    isOpen: true,
    formKey: (state.sectionCreateDialog?.formKey || 0) + 1,
    mode: "edit",
    sectionId,
    placementPosition: undefined,
    placementTargetSectionId: undefined,
    defaultValues: {
      name: section?.name || "",
    },
  };
};

export const hideSectionCreateDialog = ({ state }, _payload = {}) => {
  state.sectionCreateDialog = {
    ...state.sectionCreateDialog,
    isOpen: false,
    sectionId: undefined,
    placementPosition: undefined,
    placementTargetSectionId: undefined,
  };
};

export const showSectionMoveSceneDialog = ({ state }, { sectionId } = {}) => {
  state.sectionMoveSceneDialog = {
    isOpen: true,
    formKey: (state.sectionMoveSceneDialog?.formKey || 0) + 1,
    sectionId,
    defaultValues: {
      sceneId: undefined,
    },
  };
};

export const hideSectionMoveSceneDialog = ({ state }, _payload = {}) => {
  state.sectionMoveSceneDialog.isOpen = false;
  state.sectionMoveSceneDialog.sectionId = undefined;
};

export const showSceneSettingsDialog = ({ state }, _payload = {}) => {
  state.sceneSettingsDialog.isOpen = true;
  state.sceneSettingsDialog.formKey += 1;
  state.sceneSettingsDialog.defaultValues = {
    showLineNumbers: state.sceneSettings.showLineNumbers,
    fontSize: normalizeSceneEditorFontSize(state.sceneSettings.fontSize),
    isMuted: state.isMuted,
  };
};

export const hideSceneSettingsDialog = ({ state }, _payload = {}) => {
  state.sceneSettingsDialog.isOpen = false;
};

export const setSceneSettings = (
  { state },
  { showLineNumbers, isMuted, fontSize } = {},
) => {
  state.sceneSettings.showLineNumbers =
    showLineNumbers ?? state.sceneSettings.showLineNumbers;
  state.sceneSettings.fontSize = normalizeSceneEditorFontSize(
    fontSize ?? state.sceneSettings.fontSize,
  );
  state.isMuted = isMuted ?? state.isMuted;
};

export const selectProjectData = ({ state }) => {
  const timingStartedAt = getSceneEditorTimingNow();
  const sourceStartedAt = getSceneEditorTimingNow();
  const sourceState = buildProjectDataSourceState(state);
  const sourceDurationMs = getSceneEditorTimingDurationMs(sourceStartedAt);
  const sanitizeStartedAt = getSceneEditorTimingNow();
  const sanitizedState = prepareProjectDataSourceStateForPreview(sourceState);
  const sanitizeDurationMs = getSceneEditorTimingDurationMs(sanitizeStartedAt);
  const constructStartedAt = getSceneEditorTimingNow();
  const projectData = constructProjectData(sanitizedState, {
    keepStoredVisualLayouts: true,
  });
  const constructDurationMs =
    getSceneEditorTimingDurationMs(constructStartedAt);
  const sceneItems = sourceState?.scenes?.items || {};
  const sectionCount = Object.values(sceneItems).reduce(
    (sum, scene) => sum + Object.keys(scene?.sections?.items || {}).length,
    0,
  );
  const lineCount = Object.values(sceneItems).reduce((sum, scene) => {
    const sections = Object.values(scene?.sections?.items || {});
    return (
      sum +
      sections.reduce(
        (sectionSum, section) =>
          sectionSum + Object.keys(section?.lines?.items || {}).length,
        0,
      )
    );
  }, 0);
  emitSceneEditorTiming("store.select-project-data", {
    durationMs: getSceneEditorTimingDurationMs(timingStartedAt),
    sourceDurationMs,
    sanitizeDurationMs,
    constructDurationMs,
    sceneCount: Object.keys(sceneItems).length,
    sectionCount,
    lineCount,
    draftSectionCount: Object.keys(state.draftSections || {}).length,
  });
  return projectData;
};

const selectCanvasAspectRatio = ({ state }) => {
  const projectResolution = state.repositoryState?.project?.resolution
    ? requireProjectResolution(
        state.repositoryState.project.resolution,
        "Project resolution",
      )
    : DEFAULT_PROJECT_RESOLUTION;

  return formatProjectResolutionAspectRatio(projectResolution);
};

const selectProjectResolution = ({ state }) => {
  return state.repositoryState?.project?.resolution
    ? requireProjectResolution(
        state.repositoryState.project.resolution,
        "Project resolution",
      )
    : DEFAULT_PROJECT_RESOLUTION;
};

const selectCanvasAspectRatioWidthMultiplier = ({ state }) => {
  const projectResolution = state.repositoryState?.project?.resolution
    ? requireProjectResolution(
        state.repositoryState.project.resolution,
        "Project resolution",
      )
    : DEFAULT_PROJECT_RESOLUTION;
  const width = Number(projectResolution.width);
  const height = Number(projectResolution.height);
  const ratio = width / height;

  return Number.isFinite(ratio) && ratio > 0 ? ratio : 16 / 9;
};

const selectPreviewCanvasMaxWidth = ({ state }) => {
  const projectResolution = state.repositoryState?.project?.resolution
    ? requireProjectResolution(
        state.repositoryState.project.resolution,
        "Project resolution",
      )
    : DEFAULT_PROJECT_RESOLUTION;

  return formatHalfViewportCanvasMaxWidth(projectResolution);
};

const formatMobileKeyboardCanvasMaxHeight = (visualHeight) => {
  const availableHeight =
    visualHeight -
    MOBILE_KEYBOARD_TOOLBAR_HEIGHT_PX -
    MOBILE_PREVIEW_VERTICAL_PADDING_PX;
  return `max(${MOBILE_PREVIEW_MIN_HEIGHT_PX}px, calc(${availableHeight}px - var(--rvn-mobile-overlay-top-inset, 0px)))`;
};

const selectMobilePreviewCanvasMaxWidth = ({ state }) => {
  if (selectMobileSideBySide({ state })) {
    const availableHeight =
      state.appWindowMetrics.height - MOBILE_TAB_BAR_HEIGHT_PX;
    const ratio = selectCanvasAspectRatioWidthMultiplier({ state });
    // Keyboard occlusion changes the space below the preview, not its size.
    return `min(100%, calc(max(1px, ${availableHeight}px - var(--rvn-mobile-overlay-top-inset, 0px) - env(safe-area-inset-bottom, 0px)) * ${ratio}))`;
  }
  const defaultMaxWidth = selectPreviewCanvasMaxWidth({ state });
  if (!state.isTouchMode || !state.mobileKeyboardState?.isVisible) {
    return defaultMaxWidth;
  }

  const visualHeight = Number(state.mobileKeyboardState.visualHeight);
  if (!Number.isFinite(visualHeight) || visualHeight <= 0) {
    return defaultMaxWidth;
  }

  const widthMultiplier = selectCanvasAspectRatioWidthMultiplier({ state });
  const maxHeight = formatMobileKeyboardCanvasMaxHeight(visualHeight);

  return `min(100%, calc(${maxHeight} * ${widthMultiplier}))`;
};

const selectMobileSystemActionsDialogTop = ({ state }) => {
  if (selectMobileSideBySide({ state })) {
    return `calc(${state.mobileKeyboardState.visualOffsetTop}px + var(--rvn-mobile-overlay-top-inset, 0px))`;
  }
  const projectResolution = selectProjectResolution({ state });
  const viewportWidthHeight = Number(
    ((projectResolution.height / projectResolution.width) * 100).toFixed(4),
  );
  let maximumCanvasHeight = "50vh";

  if (state.isTouchMode && state.mobileKeyboardState?.isVisible) {
    const visualHeight = Number(state.mobileKeyboardState.visualHeight);
    if (Number.isFinite(visualHeight) && visualHeight > 0) {
      maximumCanvasHeight = formatMobileKeyboardCanvasMaxHeight(visualHeight);
    }
  }

  // iPad can retain a stale vw after window changes; dvw follows the app width.
  const previewHeight = `min(${viewportWidthHeight}dvw, ${maximumCanvasHeight})`;
  const visualOffsetTop = state.isTouchMode
    ? state.mobileKeyboardState.visualOffsetTop
    : 0;
  return `calc(${visualOffsetTop}px + var(--rvn-mobile-overlay-top-inset, 0px) + ${previewHeight})`;
};

const selectMobileEditorBottomSpacerHeight = ({ state }) => {
  if (selectMobileSideBySide({ state })) {
    return `${MOBILE_KEYBOARD_TOOLBAR_HEIGHT_PX}px`;
  }
  // Only compensate for the area actually covered below the visual viewport.
  // keyboardInset also includes keyboard height already removed by resizing or
  // viewport panning; adding it again lets the entire last section scroll away.
  const obscuredBottom = state.mobileKeyboardState.isVisible
    ? state.mobileKeyboardState.bottom
    : 0;
  return `${obscuredBottom + MOBILE_KEYBOARD_TOOLBAR_HEIGHT_PX}px`;
};

const selectMobileSceneEditorTopInset = ({ state }) => {
  // iOS pans the visual viewport to the caret while fixed elements remain in
  // the layout viewport. Follow that pan, as the keyboard toolbar already does.
  return `${state.isTouchMode ? state.mobileKeyboardState.visualOffsetTop : 0}px`;
};

const selectMobileSceneEditorBottomInset = ({ state }) => {
  if (
    selectMobileSideBySide({ state }) &&
    state.mobileKeyboardState.isVisible
  ) {
    const { layoutHeight, visualHeight, visualOffsetTop } =
      state.mobileKeyboardState;
    const obscuredBottom = Math.max(
      0,
      layoutHeight - visualHeight - visualOffsetTop,
    );
    return `${obscuredBottom}px`;
  }
  if (!state.isTouchMode || state.mobileKeyboardState?.isVisible) {
    return "0px";
  }

  return `calc(${MOBILE_TAB_BAR_HEIGHT_PX}px + env(safe-area-inset-bottom))`;
};

const selectSystemActionsDialogPanelWidth = ({ state }) => {
  return state.backgroundTransformEditor.isOpen === true
    ? "calc(100vw - 64px)"
    : "calc((100vw - 64px) / 2)";
};

const readControlProblems = (state, scene) => {
  const { controls, layouts } = selectRepositoryState({ state });
  return findSectionsWithoutControl({
    sections: scene?.sections,
    controls: controls?.items,
    layouts: layouts?.items,
  });
};

export const selectOtherSceneIds = ({ state }) =>
  toFlatItems(selectRepositoryState({ state }).scenes)
    .filter(({ id, type }) => type === "scene" && id !== state.sceneId)
    .map(({ id }) => id);

// The scene's sections without a Control to continue with. None while another
// scene may have made their lines advance by themselves.
const findControlProblems = (state, scene) => {
  const problems = readControlProblems(state, scene);
  return Object.keys(problems).length === 0 ||
    state.otherScenesAdvance === "none" ||
    selectOtherSceneIds({ state }).length === 0
    ? problems
    : {};
};

// Whether a notice waits for the other scenes' lines, which are not in the
// page's project state.
export const selectShouldReadOtherScenes = ({ state }) =>
  state.otherScenesAdvance === undefined &&
  Object.keys(readControlProblems(state, selectScene({ state }))).length > 0 &&
  selectOtherSceneIds({ state }).length > 0;

export const startReadingOtherScenes = ({ state }) => {
  state.otherScenesAdvance = "reading";
};

// Another scene got lines from this one.
export const forgetOtherScenes = ({ state }) => {
  state.otherScenesAdvance = undefined;
};

// Takes a project state that has the other scenes' lines.
export const setOtherScenes = ({ state }, { repositoryState }) => {
  const { controls, layouts, scenes } = repositoryState;
  const changesAdvance = canChangeLaterSections({
    sections: selectOtherSceneIds({ state }).flatMap((sceneId) =>
      readRepositorySections(scenes.items[sceneId]),
    ),
    controls: controls?.items,
    layouts: layouts?.items,
  });
  state.otherScenesAdvance = changesAdvance ? "changes" : "none";
};

export const selectControlProblem = ({ state }, { sectionId } = {}) =>
  findControlProblems(state, selectScene({ state }))[sectionId];

const createControlNotice = (problem, copy) => {
  if (!problem) {
    return undefined;
  }

  const messages = {
    missing:
      copy.sectionControlMissing ??
      "This section has no Control, so players can't click or tap to continue.",
    removed: (
      copy.sectionControlRemoved ??
      "There is no Control from line {line} on, so players can't click or tap to continue."
    ).replaceAll("{line}", String(problem.lineNumber)),
    unusable:
      copy.sectionControlUnusable ??
      "This section's Control never goes to the next line, so players can't click or tap to continue.",
  };
  return {
    message: messages[problem.reason],
    canAddControl: problem.controlId !== undefined,
    addControlLabel:
      problem.reason === "unusable"
        ? (copy.replaceControlButton ?? "Replace Control")
        : (copy.addControlButton ?? "Add Control"),
    noControlHint:
      copy.noControlToAddHint ??
      "First create a Control that goes to the next line. You can do this in Controls.",
  };
};

const selectBackgroundTransformEditorViewData = ({ state }) => {
  const editor = state.backgroundTransformEditor;
  const transform = normalizeBackgroundTransformEditorTransform(
    editor.transform,
  );

  return {
    isOpen: editor.isOpen === true,
    transform,
    canvasAspectRatio: selectCanvasAspectRatio({ state }),
    projectResolution: selectProjectResolution({ state }),
    selectedElementMetrics: editor.selectedElementMetrics,
    targetName: editor.targetName,
    targetType: editor.targetType,
    suppressNextActionsDialogClose:
      editor.suppressNextActionsDialogClose === true,
    suppressActionsDialogClose:
      editor.isOpen === true || editor.suppressNextActionsDialogClose === true,
  };
};

export const selectViewData = ({ state, i18n }) => {
  const timingStartedAt = getSceneEditorTimingNow();
  const copy = selectSceneEditorCopy(i18n);
  const editHistoryCopy = selectEditHistoryCopy(i18n);
  const sceneSelectStartedAt = getSceneEditorTimingNow();
  const scene = selectScene({ state });
  const sceneSelectDurationMs =
    getSceneEditorTimingDurationMs(sceneSelectStartedAt);
  if (!scene) {
    emitSceneEditorTiming("store.select-view-data", {
      durationMs: getSceneEditorTimingDurationMs(timingStartedAt),
      sceneSelectDurationMs,
      hasScene: false,
      sectionCount: 0,
      totalLineCount: 0,
      isTouchMode: state.isTouchMode,
    });
    return {
      scene: { id: "", name: copy.sceneLabel ?? "Scene", sections: [] },
      sections: [],
      sectionsOverviewOpen: false,
      sectionsOverviewItems: [],
      documentEditorLines: [],
      documentLineDecorations: [],
      sectionEditorItems: [],
      hasNoSections: false,
      isPreviewHidden: state.isCanvasUnavailable,
      textStyles: [],
      mentionTargets: [],
      currentLine: null,
      actionsData: [],
      presentationState: selectEffectivePresentationState({ state }),
      previousPresentationState: getPreviousSectionLinePresentationState(
        state,
        state.selectedLineId,
      ),
      dropdownMenu: localizeDropdownMenu(state.dropdownMenu, copy),
      popover: state.popover,
      selectedLineId: state.selectedLineId,
      sectionsGraphView: state.sectionsGraphView,
      layouts: [],
      allCharacters: [],
      form: { fields: [], actions: { buttons: [] } },
      selectedLine: null,
      selectedLineActions: {},
      isLastStop: false,
      sectionsGraph: JSON.stringify(
        { nodes: [], edges: [], adjacencyList: {} },
        null,
        2,
      ),
      previewVisible: state.previewVisible,
      previewSceneId: state.previewSceneId,
      previewSectionId: state.previewSectionId,
      previewLineId: state.previewLineId,
      canvasAspectRatio: selectCanvasAspectRatio({ state }),
      previewCanvasMaxWidth: selectPreviewCanvasMaxWidth({ state }),
      mobilePreviewCanvasMaxWidth: selectMobilePreviewCanvasMaxWidth({ state }),
      mobileSystemActionsDialogTop: selectMobileSystemActionsDialogTop({
        state,
      }),
      mobileEditorBottomSpacerHeight: selectMobileEditorBottomSpacerHeight({
        state,
      }),
      mobileSceneEditorBottomInset: selectMobileSceneEditorBottomInset({
        state,
      }),
      mobileSceneEditorTopInset: selectMobileSceneEditorTopInset({ state }),
      systemActionsDialogPanelWidth: selectSystemActionsDialogPanelWidth({
        state,
      }),
      sectionLineChanges: state.sectionLineChanges,
      sectionCreateDialog: state.sectionCreateDialog,
      sectionCreateForm: { fields: [], actions: { buttons: [] } },
      sectionMoveSceneDialog: state.sectionMoveSceneDialog,
      sectionMoveSceneForm: { fields: [], actions: { buttons: [] } },
      sceneSettings: state.sceneSettings,
      linesEditorKey: `document-${state.sceneSettings.showLineNumbers ? "line-numbers-show" : "line-numbers-hide"}`,
      sceneSettingsDialog: state.sceneSettingsDialog,
      sceneSettingsForm: { fields: [], actions: { buttons: [] } },
      isScenePageLoading: state.isScenePageLoading,
      isSceneAssetLoading: state.isSceneAssetLoading,
      deadEndTooltip: state.deadEndTooltip,
      sceneTextStatsLabel: formatSceneTextStatsLabel(state.sceneTextStats, {
        language: state.projectLanguage,
        copy,
        dateTime: i18n?.dateTime,
      }),
      backgroundTransformEditor: selectBackgroundTransformEditorViewData({
        state,
      }),
      isTouchMode: state.isTouchMode,
      ...selectMobileWorkspaceLayout({ state }),
      loadingAssetsLabel: state.sceneLoadingDetailsVisible
        ? formatLoadingProgress(
            state.sceneLoadingProgress,
            i18n?.vnPreview,
            false,
          )
        : (copy.loadingAssetsLabel ?? "Loading assets..."),
      loadingSceneLabel: state.sceneLoadingDetailsVisible
        ? formatLoadingProgress(
            state.sceneLoadingProgress,
            i18n?.vnPreview,
            false,
          )
        : (copy.loadingSceneLabel ?? "Loading scene..."),
      loadingAssetName: state.sceneLoadingDetailsVisible
        ? state.sceneLoadingProgress?.assetName
        : undefined,
      previewButton: copy.previewButton ?? "Preview",
      downloadCanvasButton: copy.downloadCanvasButton ?? "Download canvas",
      isCanvasUnavailable: state.isCanvasUnavailable,
      canvasUnavailableMessage: copy.canvasUnavailableMessage,
      sectionsTitle: copy.sectionsLabel ?? "Sections",
      stateTitle: copy.stateTitle ?? "Presentation state",
      undoDisabled: true,
      redoDisabled: true,
      undoLabel: editHistoryCopy.undoLabel,
      redoLabel: editHistoryCopy.redoLabel,
    };
  }

  const optionsStartedAt = getSceneEditorTimingNow();
  const repositoryState = selectRepositoryState({ state });
  const layouts = repositoryState.layouts || { items: {} };
  const controls = repositoryState.controls || { items: {} };
  const textStyles = buildTextStyleOptions(repositoryState);
  const mentionTargets = buildMentionTargetOptions(repositoryState);
  const optionsDurationMs = getSceneEditorTimingDurationMs(optionsStartedAt);
  const selectedSceneFirstSectionId = scene.sections?.[0]?.id;
  const selectedSceneInitialSectionId =
    scene.initialSectionId || selectedSceneFirstSectionId;
  const menuSceneId = repositoryState.story?.initialSceneId;

  const sectionPresentationStartedAt = getSceneEditorTimingNow();
  const sectionPresentationById = Object.fromEntries(
    scene.sections.map((section) => [
      section.id,
      getSectionPresentation({
        section,
        initialSectionId: selectedSceneInitialSectionId,
        layouts,
        controls,
        menuSceneId,
        scenes: repositoryState.scenes,
      }),
    ]),
  );
  const controlProblems = findControlProblems(state, scene);
  const sectionPresentationDurationMs = getSceneEditorTimingDurationMs(
    sectionPresentationStartedAt,
  );

  const graphStartedAt = getSceneEditorTimingNow();
  const sectionTransitionsDAG = selectSectionTransitionsDAG({ state });
  const graphDurationMs = getSceneEditorTimingDurationMs(graphStartedAt);

  const sections = scene.sections.map((section) => {
    return {
      ...section,
      bgc: section.id === state.selectedSectionId ? "" : "mu",
      isDeadEnd: !!sectionPresentationById[section.id]?.isDeadEnd,
    };
  });
  const sectionsOverviewItems = scene.sections.map((section, index) => ({
    id: section.id,
    name:
      section.name ||
      (copy.sectionFallback ?? "Section {index}").replaceAll(
        "{index}",
        String(index + 1),
      ),
    isSelected: section.id === state.selectedSectionId,
    rowBgc: "mu",
    rowBc: "mu",
    rowTextColor: "fg",
    isDeadEnd: !!sectionPresentationById[section.id]?.isDeadEnd,
  }));

  const popoverMode = state.popover.mode;
  const isCreateSectionPopover = popoverMode === "create-section";
  const popoverSectionId = state.popover.sectionId || state.selectedSectionId;
  const formTargetSection = scene.sections.find(
    (section) => section.id === popoverSectionId,
  );

  const sectionForm =
    isCreateSectionPopover || formTargetSection
      ? {
          fields: [
            {
              name: "name",
              type: "input-text",
              label: "Section Name",
              value: isCreateSectionPopover
                ? state.popover.defaultName || ""
                : formTargetSection?.name || "",
              required: true,
            },
          ],
          actions: {
            layout: "",
            buttons: [
              {
                id: "submit",
                variant: "pr",
                label: isCreateSectionPopover ? "Create" : "Rename",
              },
            ],
          },
        }
      : { fields: [], actions: { buttons: [] } };
  const localizedSectionForm = localizeSceneEditorForm(sectionForm, copy);

  // Get current section for lines/actions panel
  const currentSection = scene.sections.find(
    (section) => section.id === state.selectedSectionId,
  );

  const selectedLine = currentSection?.lines?.find(
    (line) => line.id === state.selectedLineId,
  );
  const documentEditorLines = Array.isArray(currentSection?.lines)
    ? currentSection.lines
    : [];
  const selectedDecorationsStartedAt = getSceneEditorTimingNow();
  const documentLineDecorations = buildSceneDocumentLineDecorations({
    i18n,
    lines: documentEditorLines,
    repositoryState,
    sectionLineChanges: getSectionLineChangesForSection(
      state,
      currentSection?.id,
    ),
  });
  const selectedDecorationsDurationMs = getSceneEditorTimingDurationMs(
    selectedDecorationsStartedAt,
  );
  const sectionItemsStartedAt = getSceneEditorTimingNow();
  const sectionEditorItems = sections.map((section, index) => {
    const sectionLines = Array.isArray(section.lines) ? section.lines : [];
    const sectionLineChanges = getSectionLineChangesForSection(
      state,
      section.id,
    );

    return {
      ...section,
      index,
      name:
        section.name ||
        (copy.sectionFallback ?? "Section {index}").replaceAll(
          "{index}",
          String(index + 1),
        ),
      isSelected: section.id === state.selectedSectionId,
      selectionActive:
        section.id === state.selectedSectionId &&
        state.backgroundTransformEditor.isOpen !== true,
      selectedLineId:
        section.id === state.selectedSectionId
          ? (state.selectedLineId ?? INACTIVE_SECTION_EDITOR_SELECTED_LINE_ID)
          : INACTIVE_SECTION_EDITOR_SELECTED_LINE_ID,
      hasPreviousSectionLine: sections
        .slice(0, index)
        .some((item) => item.lines?.[0]?.id),
      hasNextSectionLine: sections
        .slice(index + 1)
        .some((item) => item.lines?.[0]?.id),
      blockId: toSectionBlockId(section.id),
      editorKey: `document-${section.id}-${state.sceneSettings.showLineNumbers ? "line-numbers-show" : "line-numbers-hide"}`,
      controlNotice: createControlNotice(controlProblems[section.id], copy),
      documentEditorLines: sectionLines,
      documentLineDecorations: buildSceneDocumentLineDecorations({
        i18n,
        lines: sectionLines,
        repositoryState,
        sectionLineChanges,
      }),
    };
  });
  const sectionItemsDurationMs = getSceneEditorTimingDurationMs(
    sectionItemsStartedAt,
  );

  const isEditingSection = state.sectionCreateDialog.mode === "edit";
  const moveSectionSceneOptions = buildMoveSectionSceneOptions(
    repositoryState,
    state.sceneId,
  );
  const sectionCreateFields = [
    {
      name: "name",
      type: "input-text",
      label: "Section Name",
      required: true,
    },
  ];

  if (!isEditingSection) {
    sectionCreateFields.push({
      name: "inheritPresentationFromSelectedLine",
      type: "segmented-control",
      label: "Inherit state from selected line",
      required: true,
      clearable: false,
      options: [
        { value: false, label: "Don't Inherit" },
        { value: true, label: "Inherit" },
      ],
    });
  }

  const sectionCreateForm = {
    title: isEditingSection ? "Edit Section" : "Create Section",
    fields: sectionCreateFields,
    actions: {
      layout: "",
      buttons: [
        {
          id: "submit",
          variant: "pr",
          label: isEditingSection ? "Save" : "Create",
        },
      ],
    },
  };

  const sectionMoveSceneForm = {
    title: "Move Section",
    fields: [
      {
        name: "sceneId",
        type: "select",
        label: "Scene",
        required: true,
        // The scene pickers in the line actions ask for a scene the same way.
        placeholder: i18n.commandLinePage["Choose a scene"],
        options: moveSectionSceneOptions,
      },
    ],
    actions: {
      buttons: [
        {
          id: "submit",
          variant: "pr",
          label: "Move",
          type: "submit",
          validate: true,
        },
      ],
    },
  };

  const sceneSettingsForm = {
    title: "Settings",
    fields: [
      {
        name: "showLineNumbers",
        type: "segmented-control",
        label: "Show line numbers",
        required: true,
        clearable: false,
        options: [
          { value: false, label: "Hide" },
          { value: true, label: "Show" },
        ],
      },
      {
        name: "fontSize",
        type: "select",
        label: "Text size",
        required: true,
        clearable: false,
        options: createSceneEditorFontSizeOptions(copy),
      },
      {
        name: "isMuted",
        type: "segmented-control",
        label: "Preview audio",
        required: true,
        clearable: false,
        options: [
          { value: false, label: "On" },
          { value: true, label: "Muted" },
        ],
      },
    ],
    actions: {
      buttons: [
        {
          id: "save",
          variant: "pr",
          label: "Save",
          type: "submit",
          validate: true,
        },
      ],
    },
  };
  const layoutCharacterStartedAt = getSceneEditorTimingNow();
  const layoutsViewData = Object.entries(selectLayouts({ state })).map(
    ([id, item]) => ({
      id,
      ...item,
    }),
  );
  const allCharacters = Object.entries(
    repositoryState.characters?.items || {},
  ).map(([id, item]) => ({
    id,
    ...item,
  }));
  const layoutCharacterDurationMs = getSceneEditorTimingDurationMs(
    layoutCharacterStartedAt,
  );
  const totalLineCount = scene.sections.reduce(
    (sum, section) =>
      sum + (Array.isArray(section.lines) ? section.lines.length : 0),
    0,
  );
  emitSceneEditorTiming("store.select-view-data", {
    durationMs: getSceneEditorTimingDurationMs(timingStartedAt),
    sceneSelectDurationMs,
    optionsDurationMs,
    sectionPresentationDurationMs,
    graphDurationMs,
    selectedDecorationsDurationMs,
    sectionItemsDurationMs,
    layoutCharacterDurationMs,
    hasScene: true,
    sectionCount: scene.sections.length,
    totalLineCount,
    selectedSectionLineCount: documentEditorLines.length,
    textStyleCount: textStyles.length,
    mentionTargetCount: mentionTargets.length,
    isTouchMode: state.isTouchMode,
    sectionsGraphView: state.sectionsGraphView,
  });

  return {
    scene: scene,
    sections,
    sectionsOverviewOpen: state.sectionsOverviewPanel.isOpen,
    sectionsOverviewItems,
    documentEditorLines,
    sectionEditorItems,
    hasNoSections: sections.length === 0,
    // A scene without sections has nothing to preview.
    isPreviewHidden: state.isCanvasUnavailable || sections.length === 0,
    emptySectionsMessage: copy.emptySectionsMessage,
    addSectionLabel: copy.addSectionMenuItem,
    textStyles,
    mentionTargets,
    // The script is written in the project language, so the text editor
    // takes its direction, whatever the app language is.
    scriptTextDirection: getTextDirection(state.projectLanguage),
    documentLineDecorations,
    dropdownMenu: localizeDropdownMenu(state.dropdownMenu, copy),
    popover: state.popover,
    form: localizedSectionForm,
    selectedLineId: state.selectedLineId,
    selectedLine,
    selectedLineActions: toPlainObject(selectedLine?.actions),
    isLastStop: isLastStop({
      lines: currentSection?.lines,
      lineId: state.selectedLineId,
      controls: controls.items,
      layouts: layouts.items,
    }),
    sectionsGraphView: state.sectionsGraphView,
    layouts: layoutsViewData,
    allCharacters,
    sectionsGraph: JSON.stringify(sectionTransitionsDAG, null, 2),
    previewVisible: state.previewVisible,
    previewSceneId: state.previewSceneId,
    previewSectionId: state.previewSectionId,
    previewLineId: state.previewLineId,
    visualLayoutEditor: state.visualLayoutEditor,
    canvasAspectRatio: selectCanvasAspectRatio({ state }),
    previewCanvasMaxWidth: selectPreviewCanvasMaxWidth({ state }),
    mobilePreviewCanvasMaxWidth: selectMobilePreviewCanvasMaxWidth({ state }),
    mobileSystemActionsDialogTop: selectMobileSystemActionsDialogTop({ state }),
    mobileEditorBottomSpacerHeight: selectMobileEditorBottomSpacerHeight({
      state,
    }),
    mobileSceneEditorBottomInset: selectMobileSceneEditorBottomInset({
      state,
    }),
    mobileSceneEditorTopInset: selectMobileSceneEditorTopInset({ state }),
    systemActionsDialogPanelWidth: selectSystemActionsDialogPanelWidth({
      state,
    }),
    presentationState: selectEffectivePresentationState({ state }),
    previousPresentationState: getPreviousSectionLinePresentationState(
      state,
      state.selectedLineId,
    ),
    visualSnapshots: selectVisualSnapshotUrls({ state }),
    sectionLineChanges: state.sectionLineChanges,
    sectionCreateDialog: state.sectionCreateDialog,
    sectionCreateForm: localizeSceneEditorForm(sectionCreateForm, copy),
    sectionMoveSceneDialog: state.sectionMoveSceneDialog,
    sectionMoveSceneForm: localizeSceneEditorForm(sectionMoveSceneForm, copy),
    sceneSettings: state.sceneSettings,
    linesEditorKey: `document-${state.sceneSettings.showLineNumbers ? "line-numbers-show" : "line-numbers-hide"}`,
    sceneSettingsDialog: state.sceneSettingsDialog,
    sceneSettingsForm: localizeSceneEditorForm(sceneSettingsForm, copy),
    isScenePageLoading: state.isScenePageLoading,
    isSceneAssetLoading: state.isSceneAssetLoading,
    deadEndTooltip: state.deadEndTooltip,
    sceneTextStatsLabel: formatSceneTextStatsLabel(state.sceneTextStats, {
      language: state.projectLanguage,
      copy,
      dateTime: i18n?.dateTime,
    }),
    backgroundTransformEditor: selectBackgroundTransformEditorViewData({
      state,
    }),
    isTouchMode: state.isTouchMode,
    ...selectMobileWorkspaceLayout({ state }),
    loadingAssetsLabel: state.sceneLoadingDetailsVisible
      ? formatLoadingProgress(
          state.sceneLoadingProgress,
          i18n?.vnPreview,
          false,
        )
      : (copy.loadingAssetsLabel ?? "Loading assets..."),
    loadingSceneLabel: state.sceneLoadingDetailsVisible
      ? formatLoadingProgress(
          state.sceneLoadingProgress,
          i18n?.vnPreview,
          false,
        )
      : (copy.loadingSceneLabel ?? "Loading scene..."),
    loadingAssetName: state.sceneLoadingDetailsVisible
      ? state.sceneLoadingProgress?.assetName
      : undefined,
    previewButton: copy.previewButton ?? "Preview",
    downloadCanvasButton: copy.downloadCanvasButton ?? "Download canvas",
    isCanvasUnavailable: state.isCanvasUnavailable,
    canvasUnavailableMessage: copy.canvasUnavailableMessage,
    sectionsTitle: copy.sectionsLabel ?? "Sections",
    stateTitle: copy.stateTitle ?? "Presentation state",
    undoDisabled: state.editHistory.undo.length === 0,
    redoDisabled: state.editHistory.redo.length === 0,
    undoLabel: editHistoryCopy.undoLabel,
    redoLabel: editHistoryCopy.redoLabel,
  };
};

export const selectPreviousLineId = ({ state }, payload) => {
  const { lineId } = payload;
  const scene = selectScene({ state });
  if (!scene) return lineId;

  const currentSection = scene.sections.find(
    (section) => section.id === state.selectedSectionId,
  );
  const currentLines = Array.isArray(currentSection?.lines)
    ? currentSection.lines
    : [];
  const lineIndex = currentLines.findIndex((line) => line.id === lineId);
  if (lineIndex === 0) {
    return lineId;
  }
  return currentLines[lineIndex - 1]?.id;
};

export const selectNextLineId = ({ state }, payload) => {
  const { lineId } = payload;
  const scene = selectScene({ state });
  if (!scene) return lineId;

  const currentSection = scene.sections.find(
    (section) => section.id === state.selectedSectionId,
  );
  const currentLines = Array.isArray(currentSection?.lines)
    ? currentSection.lines
    : [];
  const lineIndex = currentLines.findIndex((line) => line.id === lineId);
  if (lineIndex >= currentLines.length - 1) {
    return lineId;
  }
  return currentLines[lineIndex + 1]?.id;
};

export const selectSelectedLine = ({ state }) => {
  const scene = selectScene({ state });
  if (!scene) return null;

  return scene.sections
    .find((section) => section.id === state.selectedSectionId)
    ?.lines.find((line) => line.id === state.selectedLineId);
};

export const toggleSectionsGraphView = ({ state }, _payload = {}) => {
  state.sectionsGraphView = !state.sectionsGraphView;
};

export const selectSectionTransitionsDAG = ({ state }) => {
  const currentScene = selectScene({ state });

  if (!currentScene) {
    return { nodes: [], edges: [], adjacencyList: {} };
  }

  const nodes = [];
  const edges = [];

  // Add all sections from current scene as nodes
  currentScene.sections.forEach((section) => {
    nodes.push({
      id: section.id,
      sceneId: currentScene.id,
      sceneName: currentScene.name,
      sectionName: section.name,
      type: "section",
    });

    // Check all lines in this section for section transitions within current scene
    if (section.lines) {
      section.lines.forEach((line) => {
        collectActionTargetSectionIds(line.actions).forEach((sectionId) => {
          // Only include transitions to other sections within the same scene
          const targetSection = currentScene.sections.find(
            (s) => s.id === sectionId,
          );

          if (targetSection) {
            edges.push({
              from: section.id,
              to: sectionId,
              type: "section",
              lineId: line.id,
            });
          }
        });
      });
    }
  });

  // Create adjacency list for easier graph traversal
  const adjacencyList = {};
  nodes.forEach((node) => {
    adjacencyList[node.id] = {
      node,
      outgoing: edges.filter((edge) => edge.from === node.id),
      incoming: edges.filter((edge) => edge.to === node.id),
    };
  });

  return {
    nodes,
    edges,
    adjacencyList,
  };
};

export const selectIsMuted = ({ state }) => {
  return state.isMuted;
};

export const showDeadEndTooltip = ({ state }, { x, y, content } = {}) => {
  state.deadEndTooltip = {
    open: true,
    x,
    y,
    content,
  };
};

export const hideDeadEndTooltip = ({ state }, _payload = {}) => {
  state.deadEndTooltip = {
    ...state.deadEndTooltip,
    open: false,
  };
};
