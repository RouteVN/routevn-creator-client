import {
  createRuntimeActionPreview,
  getRuntimeActionModes,
  isRuntimeActionMode,
} from "../../internal/runtimeActions.js";
import {
  buildCharacterSpritePreviewFileIds,
  buildCharacterSpritePreviewLayers,
  buildDialogueSpritePreviewLayers,
} from "../../internal/characterSpritePreview.js";
import { applyAudioEffectMixToBgm } from "../../internal/audioEffectDefinition.js";
import { normalizeLineActions } from "../../internal/project/engineActions.js";
import { formatList } from "../../internal/dates.js";
import { isEditableRandomDistribution } from "../../internal/randomActions.js";
import {
  NEUTRAL_PRESENTATION_ACTION_CSS_ORDER,
  PRESENTATION_ACTION_CSS_ORDER,
} from "../../internal/presentationActionOrder.js";
import {
  getLayoutInputFieldItems,
  getVisualLayoutMedia,
} from "../../internal/project/layout.js";
import { findSceneIdBySectionId } from "../../internal/project/projection.js";
import { toFolderedItems } from "../../internal/folderSectionOptions.js";
import {
  getSpritesheetAnimationPreview,
  toSpritesheetAnimationSelectionValue,
} from "../../internal/spritesheets.js";
import {
  formatCommandLineActionCount,
  formatCommandLineCopy,
  formatCommandLinePluralCopy,
  localizeCommandLineDropdownMenu,
  localizeCommandLineText,
  selectCommandLineCopy,
} from "../../internal/ui/sceneEditor/commandLineCopy.js";
import { formatRandomDistributionSummary } from "../../internal/ui/sceneEditor/randomCopy.js";

export const createInitialState = () => ({
  mode: "actions",
  actions: {},
  authoredDialogueWasCleared: false,
  isTouchMode: false,
  showHelpButton: true,
  isActionsDialogOpen: false,
  suppressDialogClose: false,
  // The visual the visual panel opens in its edit view, when the dialog is
  // opened again on a visual after its layout was edited.
  editVisualId: undefined,
  dropdownMenu: {
    isOpen: false,
    position: { x: 0, y: 0 },
    actionType: null,
    items: [
      {
        label: "Delete",
        icon: "trash",
        type: "item",
        value: "delete",
      },
    ],
  },
  repositoryState: {}, // Add this - default to empty object
});

export const setUiConfig = ({ state }, { uiConfig } = {}) => {
  state.isTouchMode =
    uiConfig?.id === "touch" || uiConfig?.inputMode === "touch";
};

export const setHelpButtonVisible = ({ state }, { visible }) => {
  state.showHelpButton = visible;
};

const getHiddenModes = (attrs = {}) => {
  if (!Array.isArray(attrs.hiddenModes)) {
    return [];
  }

  const hiddenModes = new Set();
  for (const mode of attrs.hiddenModes) {
    if (typeof mode === "string" && mode.length > 0) {
      hiddenModes.add(mode);
    }
  }

  return [...hiddenModes];
};

const getAllowedModes = (attrs = {}) => {
  return Array.isArray(attrs.allowedModes)
    ? attrs.allowedModes.filter(
        (mode) => typeof mode === "string" && mode.length > 0,
      )
    : [];
};

const resolveVoiceResourceId = (voice) => {
  return voice?.sounds?.[0]?.resourceId ?? voice?.resourceId;
};

const getDialogVariant = (attrs = {}) => {
  if (
    attrs.dialogVariant === "scene-editor-left" ||
    attrs.dialogVariant === "scene-editor-mobile"
  ) {
    return attrs.dialogVariant;
  }

  return "default";
};

const parseBooleanProp = (value, fallback = false) => {
  if (value === undefined || value === null) {
    return fallback;
  }

  if (value === true || value === "") {
    return true;
  }

  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true" || normalized === "1") {
      return true;
    }
    if (normalized === "false" || normalized === "0") {
      return false;
    }
  }

  return Boolean(value);
};

const shouldShowEmbeddedClose = (attrs = {}) => {
  return (
    attrs.actionType === "system" &&
    parseBooleanProp(attrs.showEmbeddedClose, true)
  );
};

const buildColorPreview = (colors, colorId) => {
  if (!colorId) {
    return undefined;
  }

  const color = colors[colorId];
  if (!color) {
    return {
      colorId,
      colorName: colorId,
      colorHex: undefined,
    };
  }

  return {
    colorId,
    colorName: color.name ?? colorId,
    colorHex: color.hex,
  };
};

const buildSpritesheetPreview = (spritesheets, resourceId, animationName) => {
  const spritesheet = spritesheets?.items?.[resourceId];
  if (spritesheet?.type !== "spritesheet") {
    return undefined;
  }

  const resolvedAnimationName =
    animationName ?? Object.keys(spritesheet.animations ?? {})[0];
  const spritesheetPreview = getSpritesheetAnimationPreview(
    spritesheets,
    resourceId,
    resolvedAnimationName,
  );
  const selectionValue = toSpritesheetAnimationSelectionValue(
    resourceId,
    resolvedAnimationName,
  );

  return {
    ...spritesheet,
    type: "spritesheet",
    name: resolvedAnimationName
      ? `${spritesheet.name} / ${resolvedAnimationName}`
      : spritesheet.name,
    animationName: resolvedAnimationName,
    spritesheetFileId: spritesheetPreview.fileId,
    spritesheetAtlas: spritesheetPreview.atlas,
    spritesheetAnimation: spritesheetPreview.animation,
    spritesheetPreviewKey: selectionValue
      ? `${selectionValue}:${spritesheetPreview.fileId ?? ""}`
      : undefined,
  };
};

const resolveBackgroundPreviewAction = ({ actions, presentationState }) => {
  const actionBackground = isPlainObject(actions.background)
    ? actions.background
    : undefined;
  const effectiveBackground = isPlainObject(presentationState.background)
    ? presentationState.background
    : undefined;

  if (!actionBackground) {
    return effectiveBackground;
  }

  if (!effectiveBackground) {
    return actionBackground;
  }

  return {
    ...effectiveBackground,
    ...actionBackground,
  };
};

export const selectViewData = ({ state, props, props: attrs, i18n }) => {
  const copy = selectCommandLineCopy(i18n);
  const displayActions = selectDisplayActions({ state });
  const authoredActions = selectAction({ state });
  const actionProps = { ...props };
  actionProps.actions = authoredActions;
  actionProps.authoredDialogueWasCleared =
    state.authoredDialogueWasCleared === true;
  const { actions: actionsObject, preview } = selectActionsData({
    props: actionProps,
    state,
    copy,
    dateTime: i18n.dateTime,
  });
  const hiddenModes = getHiddenModes(attrs);
  const allowedModes = getAllowedModes(attrs);
  const backgroundTransformEditor = attrs.backgroundTransformEditor ?? {};
  const transformEditorOpen = backgroundTransformEditor.isOpen === true;
  const dialogVariant = getDialogVariant(attrs);

  const repositoryState = state.repositoryState;
  // Layouts and controls in the order their selects list them, each with its
  // folder, so a command line can head each folder's items with a section.
  const layoutItems = toFolderedItems(repositoryState.layouts);
  const toLayoutProp = (layout) => ({
    id: layout.id,
    name: layout.name,
    layoutType: layout.layoutType,
    parentId: layout.parentId,
    folderLabel: layout.folderLabel,
  });
  const choiceLayouts = layoutItems
    .filter((layout) => layout.layoutType === "choice")
    .map(toLayoutProp);

  const inputLayouts = layoutItems
    .filter((layout) => layout.layoutType === "input")
    .map((layout) => {
      const inputLayout = toLayoutProp(layout);
      inputLayout.elements = layout.elements;
      return inputLayout;
    });

  const controlLayouts = toFolderedItems(repositoryState.controls)
    .filter((control) => control.type === "control")
    .map((control) => ({
      id: control.id,
      name: control.name,
      type: control.type,
      parentId: control.parentId,
      folderLabel: control.folderLabel,
    }));

  const dialogueLayouts = layoutItems
    .filter(
      (layout) =>
        layout.layoutType === "dialogue-adv" ||
        layout.layoutType === "dialogue-nvl",
    )
    .map(toLayoutProp);

  const confirmDialogLayouts = layoutItems
    .filter((layout) => layout.layoutType === "confirmDialog")
    .map(toLayoutProp);

  const allCharacters = Object.entries(
    repositoryState.characters?.items || {},
  ).map(([id, character]) => ({
    id,
    ...character,
  }));

  return {
    currentSceneId: props.currentSceneId,
    mode: state.mode,
    isActionsDialogOpen: state.isActionsDialogOpen,
    editVisualId: state.editVisualId,
    visualSnapshots: props.visualSnapshots,
    showHelpButton: state.showHelpButton,
    dropdownMenu: localizeCommandLineDropdownMenu(state.dropdownMenu, copy),
    displayActions,
    authoredDialogue: authoredActions.dialogue,
    actions: actionsObject,
    runtimeAction: actionsObject[state.mode] ?? {},
    preview,
    repositoryState,
    selectedLineId: props.selectedLineId,
    layouts: choiceLayouts, // Default to choice layouts for backward compatibility
    choiceLayouts,
    inputLayouts,
    controlLayouts,
    dialogueLayouts,
    confirmDialogLayouts,
    allCharacters,
    characterTree: repositoryState.characters?.tree || [],
    transforms: repositoryState.transforms || { items: {}, tree: [] },
    defaultDialogueAvatarTransformId:
      repositoryState.project?.defaultDialogueAvatarTransformId,
    animations: repositoryState.animations || { items: {}, tree: [] },
    selectedLine: props.selectedLine,
    isLastStop: props.isLastStop,
    previousPresentationState: props.previousPresentationState ?? {},
    hasPreviousPresentationStateContext:
      props.hasPreviousPresentationStateContext === true,
    actionsType: attrs.actionType,
    showSelected: !!attrs.showSelected,
    presentationActionOrder:
      attrs.actionType === "presentation"
        ? PRESENTATION_ACTION_CSS_ORDER
        : NEUTRAL_PRESENTATION_ACTION_CSS_ORDER,
    showEmbeddedClose: shouldShowEmbeddedClose(attrs),
    dialogVariant,
    actionsDialogFullscreen: transformEditorOpen,
    actionsDialogFullscreenHorizontalInset: "0px",
    actionsDialogPadding: "none",
    actionsDialogCompact: state.isTouchMode,
    actionsDialogWidth: state.isTouchMode
      ? "100%"
      : transformEditorOpen
        ? "100%"
        : "800px",
    actionsDialogHeight: transformEditorOpen
      ? "100vh"
      : state.isTouchMode
        ? "min(56dvh, 480px)"
        : "80vh",
    actionsDialogPanelWidth: state.isTouchMode
      ? "100vw"
      : transformEditorOpen
        ? "100vw"
        : (attrs.dialogPanelWidth ?? "50vw"),
    actionsDialogPanelTop: attrs.dialogPanelTop ?? "0px",
    actionsDialogPanelBottom: attrs.dialogPanelBottom ?? "0px",
    actionsDialogPanelRight: attrs.dialogPanelRight ?? "0px",
    hiddenModes,
    allowedModes,
    allowAutoSlot: parseBooleanProp(attrs.allowAutoSlot, false),
    allowCurrentValue: parseBooleanProp(attrs.allowCurrentValue, false),
    suppressDialogClose:
      state.suppressDialogClose === true ||
      parseBooleanProp(attrs.suppressDialogClose, false) ||
      attrs.backgroundTransformEditor?.suppressActionsDialogClose === true,
    backgroundTransformEditor,
    isRuntimeActionMode: isRuntimeActionMode(state.mode),
    nextLineLabel: localizeCommandLineText("Next Line", copy),
    toggleAutoModeLabel: localizeCommandLineText("Toggle Auto Mode", copy),
    toggleSkipModeLabel: localizeCommandLineText("Toggle Skip Mode", copy),
    startSkipModeLabel: localizeCommandLineText("Start Skip Mode", copy),
    stopSkipModeLabel: localizeCommandLineText("Stop Skip Mode", copy),
    toggleDialogueUILabel: localizeCommandLineText(
      "Toggle Dialogue Box Visibility",
      copy,
    ),
    hideConfirmDialogLabel: localizeCommandLineText(
      "Hide Confirm Dialog",
      copy,
    ),
    nextLineConfigLabel: localizeCommandLineText("Next Line Config", copy),
    confirmButtonLabel: localizeCommandLineText("Confirm", copy),
  };
};

export const selectRepositoryState = ({ state }) => {
  return state.repositoryState;
};

export const setRepositoryState = ({ state }, { repositoryState } = {}) => {
  state.repositoryState = repositoryState;
};

export const selectDisplayActions = ({ state }) => {
  const actions = state.actions || {};
  return Object.entries(actions).map(([key, value]) => {
    return {
      name: key,
      payload: value,
    };
  });
};

export const selectAction = ({ state }) => {
  return state.actions || {};
};

export const selectMode = ({ state }) => {
  return state.mode;
};

export const updateActions = ({ state }, payload = {}) => {
  state.actions = { ...payload };
};

export const setAuthoredDialogueWasCleared = (
  { state },
  { authoredDialogueWasCleared } = {},
) => {
  state.authoredDialogueWasCleared = authoredDialogueWasCleared === true;
};

export const showActionsDialog = ({ state }, _payload = {}) => {
  state.isActionsDialogOpen = true;
};

export const hideActionsDialog = ({ state }, _payload = {}) => {
  state.isActionsDialogOpen = false;
  state.suppressDialogClose = false;
  state.mode = "hidden";
  state.editVisualId = undefined;
};

// Any other panel, or the visual panel opened again, starts as usual.
export const setMode = ({ state }, payload = {}) => {
  const mode = payload.mode;
  if (mode === undefined) {
    return;
  }
  state.mode = mode === "resetStoryAtSection" ? "sectionTransition" : mode;
  state.editVisualId = undefined;
};

export const setEditVisualId = ({ state }, { visualId } = {}) => {
  state.editVisualId = visualId;
};

export const setSuppressDialogClose = (
  { state },
  { suppressDialogClose } = {},
) => {
  state.suppressDialogClose = suppressDialogClose === true;
};

export const selectSuppressDialogClose = ({ state }) => {
  return state.suppressDialogClose === true;
};

const resolveDialogueModeLabel = (dialogue, layoutsItems) => {
  if (dialogue?.mode === "nvl") {
    return "NVL";
  }

  if (dialogue?.mode === "adv") {
    return "ADV";
  }

  const layoutId = dialogue?.ui?.resourceId ?? dialogue?.gui?.resourceId;
  const layoutType = layoutsItems?.[layoutId]?.layoutType;
  if (layoutType === "dialogue-nvl") {
    return "NVL";
  }

  return "ADV";
};

const truncatePreviewText = (value = "", maxLength = 36) => {
  const text = String(value ?? "");
  if (text.length <= maxLength) {
    return text;
  }

  return `${text.slice(0, Math.max(0, maxLength - 3))}...`;
};

const isPlainObject = (value) => {
  return value !== null && typeof value === "object" && !Array.isArray(value);
};

const toPreviewLabel = (value, fallback = "") => {
  if (typeof value === "string") {
    return value;
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }

  if (isPlainObject(value)) {
    const candidate =
      value.label ?? value.name ?? value.field ?? value.id ?? value.value;

    return candidate === undefined
      ? fallback
      : toPreviewLabel(candidate, fallback);
  }

  return fallback;
};

const resolveDialogueActionForPreview = ({
  actions,
  presentationState,
  props,
}) => {
  const authoredDialogue = isPlainObject(actions.dialogue)
    ? actions.dialogue
    : undefined;
  const presentationDialogue = isPlainObject(presentationState.dialogue)
    ? presentationState.dialogue
    : undefined;

  if (props.actionType === "presentation") {
    return presentationDialogue ?? authoredDialogue;
  }

  return authoredDialogue ?? presentationDialogue;
};

const isDisplayablePresentationDialogue = (dialogue, layoutsItems) => {
  if (dialogue?.clear === true) {
    return false;
  }

  const layoutId = dialogue?.ui?.resourceId ?? dialogue?.gui?.resourceId;
  return Boolean(layoutsItems?.[layoutId]?.name);
};

const findSectionReference = (sceneItems = {}, sectionId) => {
  if (typeof sectionId !== "string" || sectionId.length === 0) {
    return {};
  }

  for (const scene of Object.values(sceneItems)) {
    const section = scene?.sections?.items?.[sectionId];
    if (section) {
      return {
        scene,
        section,
      };
    }
  }

  return {};
};

// A section with its scene, joined by the catalog's separator.
const formatSceneSectionLabel = (sceneName, sectionName, copy) =>
  formatCommandLineCopy(
    "{scene} - {section}",
    { scene: sceneName, section: sectionName },
    copy,
  );

const formatSectionReferenceLabel = (
  { scene, section, sectionId } = {},
  copy,
) => {
  const sceneName = scene?.name ?? "";
  const sectionName = section?.name ?? sectionId ?? "";

  if (sceneName && sectionName) {
    return formatSceneSectionLabel(sceneName, sectionName, copy);
  }

  return sectionName || sceneName;
};

const countActions = (actions = {}) => {
  return actions && typeof actions === "object" && !Array.isArray(actions)
    ? Object.keys(actions).length
    : 0;
};

// A typed-in value shows as it is; a value's catalog label is translated.
const formatRuntimeActionSummary = (runtimePreview, copy) => {
  const action = localizeCommandLineText(runtimePreview.label, copy);
  const value =
    localizeCommandLineText(runtimePreview.valueLabel, copy) ??
    runtimePreview.valueText;
  if (value === undefined) {
    return action;
  }

  return formatCommandLineCopy("{action}: {value}", { action, value }, copy);
};

// A boolean is shown with the same label as in the operation's value select.
const formatUpdateVariableValue = (value, copy) => {
  if (typeof value === "boolean") {
    return localizeCommandLineText(value ? "True" : "False", copy);
  }

  return value;
};

const isActionBranchDefault = (branch) => {
  return (
    branch &&
    typeof branch === "object" &&
    !Array.isArray(branch) &&
    !Object.hasOwn(branch, "when")
  );
};

const formatConditionalSummary = (branches = [], copy, dateTime) => {
  const conditionalCount = branches.filter(
    (branch) => !isActionBranchDefault(branch),
  ).length;
  const hasDefault = branches.some((branch) => isActionBranchDefault(branch));
  const branchLabel =
    conditionalCount > 0
      ? formatCommandLinePluralCopy(
          "branchCount",
          conditionalCount,
          copy,
          dateTime,
        )
      : "";

  if (branchLabel && hasDefault) {
    return formatCommandLineCopy(
      "{branches} + default",
      { branches: branchLabel },
      copy,
    );
  }

  if (branchLabel) {
    return branchLabel;
  }

  return hasDefault
    ? localizeCommandLineText("default", copy)
    : localizeCommandLineText("0 branches", copy);
};

const isDisplayableScreenAction = (screenAction) => {
  return Boolean(
    screenAction?.animations?.resourceId ||
      screenAction?.opacity !== undefined ||
      Object.hasOwn(screenAction ?? {}, "blur"),
  );
};

// Moved from sceneEditor.store.js - now returns object instead of array
export const selectActionsData = ({ props, state, copy, dateTime }) => {
  const actions = normalizeLineActions(props.actions || {});
  const presentationState =
    props.presentationState && typeof props.presentationState === "object"
      ? props.presentationState
      : {};

  const repositoryStateData = state.repositoryState || {};
  // Images, videos and sounds: accessed directly by ID (e.g., images[id])
  const images = repositoryStateData.images?.items || {};
  const videos = repositoryStateData.videos?.items || {};
  const sounds = repositoryStateData.sounds?.items || {};
  const voices = repositoryStateData.voices?.items || {};
  const files = repositoryStateData.files?.items || {};
  const animations = repositoryStateData.animations?.items || {};
  const colors = repositoryStateData.colors?.items || {};
  const scenes = repositoryStateData.scenes || {};
  // Layouts: need full tree structure for toFlatItems() to search through nested folders
  const layoutsHierarchy = repositoryStateData.layouts || {};
  const layoutsItems = layoutsHierarchy.items || {};
  const spritesheets = repositoryStateData.spritesheets ?? {};
  const particles = repositoryStateData.particles?.items ?? {};
  const controlsItems = repositoryStateData.controls?.items || {};
  const sceneItems = scenes.items || {};

  const actionsObject = {};
  const preview = {};

  const backgroundAction = resolveBackgroundPreviewAction({
    actions,
    presentationState,
  });

  if (backgroundAction?.resourceId || backgroundAction?.colorId) {
    const backgroundImage = images[backgroundAction.resourceId];
    const backgroundVideo = videos[backgroundAction.resourceId];
    const backgroundLayout = layoutsItems[backgroundAction.resourceId];
    const backgroundSpritesheet = buildSpritesheetPreview(
      spritesheets,
      backgroundAction.resourceId,
      backgroundAction.animationName,
    );
    const colorPreview = buildColorPreview(colors, backgroundAction.colorId);
    actionsObject.background = backgroundAction;
    if (backgroundImage) {
      preview.background = {
        ...backgroundImage,
        ...colorPreview,
        type: "image",
      };
    } else if (backgroundSpritesheet) {
      preview.background = {
        ...backgroundSpritesheet,
        ...colorPreview,
      };
    } else if (backgroundVideo) {
      preview.background = {
        ...backgroundVideo,
        ...colorPreview,
        type: "video",
      };
    } else if (backgroundLayout) {
      preview.background = {
        ...backgroundLayout,
        ...colorPreview,
        type: "layout",
      };
    } else if (colorPreview) {
      preview.background = {
        ...colorPreview,
        name: colorPreview.colorName,
        type: "color",
      };
    }
  }

  if (isDisplayableScreenAction(actions.screen)) {
    const animationResourceId = actions.screen?.animations?.resourceId;
    const animation = animations[animationResourceId];
    actionsObject.screen = actions.screen;
    preview.screen = {
      animation,
      label:
        animation?.name ||
        animationResourceId ||
        localizeCommandLineText("Screen", copy),
    };
  }

  if (presentationState.layout) {
    actionsObject.layout = presentationState.layout;
    preview.layout = layoutsItems[presentationState.layout.resourceId];
  }

  const authoredBgm = isPlainObject(actions.bgm) ? actions.bgm : undefined;
  const effectiveBgm = isPlainObject(presentationState.bgm)
    ? presentationState.bgm
    : undefined;
  const authoredBgmStops =
    authoredBgm &&
    (Object.keys(authoredBgm).length === 0 ||
      (Array.isArray(authoredBgm.sounds) && authoredBgm.sounds.length === 0));
  let bgmAction = authoredBgmStops
    ? authoredBgm
    : (effectiveBgm ?? authoredBgm);
  if (!authoredBgm && effectiveBgm?.audioEffectMix) {
    // Music from an earlier line keeps what its audio effect left. Show and
    // save that level, so saving the BGM here does not change what plays.
    bgmAction = applyAudioEffectMixToBgm(
      effectiveBgm,
      effectiveBgm.audioEffectMix,
      { sounds },
    );
    delete bgmAction.audioEffectMix;
  }
  if (!authoredBgmStops && effectiveBgm && authoredBgm) {
    bgmAction = {
      ...effectiveBgm,
      ...authoredBgm,
    };
  }
  if (bgmAction) {
    actionsObject.bgm = bgmAction;
    if (!authoredBgmStops) {
      const bgmResourceId =
        bgmAction.sounds?.[0]?.resourceId ?? bgmAction.resourceId;
      if (bgmResourceId || props.actionType !== "presentation") {
        preview.bgm = sounds[bgmResourceId] ?? {
          name: bgmResourceId ?? localizeCommandLineText("BGM", copy),
        };
      }
    }
  }

  const voiceAction = isPlainObject(actions.voice)
    ? actions.voice
    : isPlainObject(presentationState.voice)
      ? presentationState.voice
      : undefined;
  const voiceResourceId = resolveVoiceResourceId(voiceAction);
  if (voiceResourceId) {
    actionsObject.voice = voiceAction;
    preview.voice = voices[voiceResourceId] ??
      sounds[voiceResourceId] ??
      (files[voiceResourceId]
        ? {
            id: voiceResourceId,
            name: files[voiceResourceId].name ?? voiceResourceId,
            fileId: voiceResourceId,
          }
        : undefined) ?? {
        id: voiceResourceId,
        name: voiceResourceId,
      };
  }

  // Sound Effects
  const authoredSfx = isPlainObject(actions.sfx) ? actions.sfx : undefined;
  const effectiveSfx = isPlainObject(presentationState.sfx)
    ? presentationState.sfx
    : undefined;
  const authoredSfxStopsAll =
    (Array.isArray(authoredSfx?.channels) &&
      authoredSfx.channels.length === 0) ||
    (Array.isArray(authoredSfx?.items) && authoredSfx.items.length === 0);
  const sfxAction = authoredSfxStopsAll
    ? authoredSfx
    : (effectiveSfx ?? authoredSfx);
  if (Array.isArray(sfxAction?.items) || Array.isArray(sfxAction?.channels)) {
    const soundEffects = Array.isArray(sfxAction.channels)
      ? sfxAction.channels.flatMap((channel) => channel.sounds ?? [])
      : sfxAction.items;
    const soundEffectsData = soundEffects.map((sfx) => ({
      ...sfx,
      sound: sounds[sfx.resourceId],
    }));
    const names = formatList(
      soundEffectsData
        .map((sfx) => sfx.sound?.name ?? sfx.resourceId ?? "")
        .filter((name) => name !== ""),
      dateTime,
    );

    actionsObject.sfx = sfxAction;
    if (names || props.actionType !== "presentation") {
      preview.sfx = {
        names: names || localizeCommandLineText("Stop Sound Effects", copy),
      };
    }
  }

  const characterItems = presentationState.character?.items;
  if (characterItems) {
    actionsObject.character = presentationState.character;
  }
  if (
    characterItems &&
    (characterItems.length > 0 || props.actionType !== "presentation")
  ) {
    preview.character = characterItems.map((char) => {
      const character = repositoryStateData.characters?.items?.[char.id];
      const spriteFileIds = buildCharacterSpritePreviewFileIds({
        spritesCollection: character?.sprites,
        spriteIds: Array.isArray(char.sprites)
          ? char.sprites.map((sprite) => sprite?.resourceId)
          : [],
      });
      const spritePreviewLayers = buildCharacterSpritePreviewLayers({
        spritesCollection: character?.sprites,
        spriteIds: Array.isArray(char.sprites)
          ? char.sprites.map((sprite) => sprite?.resourceId)
          : [],
      });

      if (spriteFileIds.length === 0 && character?.fileId) {
        spriteFileIds.push(character.fileId);
        spritePreviewLayers.push({
          kind: "image",
          fileId: character.fileId,
          previewKey: `image:${character.id ?? char.id}:${character.fileId}`,
        });
      }

      return {
        ...char,
        name: character?.name || "",
        spriteFileIds,
        spritePreviewLayers,
        spritePreviewBr: "none",
        hasSpritePreview: spritePreviewLayers.length > 0,
      };
    });
  }

  if (actions.sectionTransition) {
    actionsObject.sectionTransition = actions.sectionTransition;
    const { sectionId } = actions.sectionTransition;
    // A transition saved with only its section goes to that section's scene.
    const sceneId =
      actions.sectionTransition.sceneId ??
      findSceneIdBySectionId(scenes, sectionId);
    const scene = sceneItems[sceneId];
    const section = scene?.sections?.items?.[sectionId];
    if (scene) {
      const isCurrentScene = sceneId === props.currentSceneId;
      const sceneName =
        scene.name || localizeCommandLineText("Unknown Scene", copy);
      const sectionName =
        section?.name || localizeCommandLineText("Unknown Section", copy);

      preview.sectionTransition = {
        scene,
        section,
        label: isCurrentScene
          ? sectionName
          : formatSceneSectionLabel(sceneName, sectionName, copy),
      };
    }
  }

  if (actions.resetStoryAtSection) {
    actionsObject.resetStoryAtSection = actions.resetStoryAtSection;
    const sectionId = actions.resetStoryAtSection.sectionId;
    const { scene, section } = findSectionReference(sceneItems, sectionId);
    const targetLabel = formatSectionReferenceLabel(
      {
        scene,
        section,
        sectionId,
      },
      copy,
    );

    preview.resetStoryAtSection = {
      scene,
      section,
      sectionId,
      label: targetLabel,
    };
  }

  if (actions.pushOverlay) {
    actionsObject.pushOverlay = actions.pushOverlay;
    const layout = layoutsItems[actions.pushOverlay.resourceId];
    if (layout) {
      preview.pushOverlay = {
        layout,
        summary: formatCommandLineCopy(
          "Push overlay: {layout}",
          { layout: layout.name },
          copy,
        ),
      };
    }
  }

  if (actions.popOverlay) {
    actionsObject.popOverlay = actions.popOverlay;
    preview.popOverlay = {
      summary: localizeCommandLineText("Pop current overlay", copy),
    };
  }

  if (actions.rollbackByOffset) {
    actionsObject.rollbackByOffset = actions.rollbackByOffset;
    const rawOffset = Number(actions.rollbackByOffset.offset);
    const offset = Number.isFinite(rawOffset) ? rawOffset : -1;
    preview.rollbackByOffset = {
      offset,
      summary: formatCommandLinePluralCopy(
        "rollbackLineCount",
        Math.abs(offset),
        copy,
        dateTime,
      ),
    };
  }

  if (actions.showConfirmDialog) {
    actionsObject.showConfirmDialog = actions.showConfirmDialog;
    const confirmActions =
      actions.showConfirmDialog.confirmActions &&
      typeof actions.showConfirmDialog.confirmActions === "object"
        ? actions.showConfirmDialog.confirmActions
        : {};
    const cancelActions =
      actions.showConfirmDialog.cancelActions &&
      typeof actions.showConfirmDialog.cancelActions === "object"
        ? actions.showConfirmDialog.cancelActions
        : {};

    preview.showConfirmDialog = {
      layout: layoutsItems[actions.showConfirmDialog.resourceId],
      resourceId: actions.showConfirmDialog.resourceId,
      layoutName:
        layoutsItems[actions.showConfirmDialog.resourceId]?.name ??
        actions.showConfirmDialog.resourceId ??
        localizeCommandLineText("No layout", copy),
      confirmActionCount: Object.keys(confirmActions).length,
      cancelActionCount: Object.keys(cancelActions).length,
    };
    preview.showConfirmDialog.title = formatCommandLineCopy(
      "Show confirm dialog: {layout}",
      { layout: preview.showConfirmDialog.layoutName },
      copy,
    );
    preview.showConfirmDialog.summary = formatCommandLineCopy(
      "Confirm: {confirmActions}, Cancel: {cancelActions}",
      {
        confirmActions: formatCommandLineActionCount(
          preview.showConfirmDialog.confirmActionCount,
          copy,
          dateTime,
        ),
        cancelActions: formatCommandLineActionCount(
          preview.showConfirmDialog.cancelActionCount,
          copy,
          dateTime,
        ),
      },
      copy,
    );
  }

  if (actions.random) {
    actionsObject.random = actions.random;
    // A form other than weighted counts no outcomes, but the row still shows
    // so that the action can be opened and deleted.
    const distribution = actions.random.distribution;
    const outcomes =
      distribution?.type === "weighted" && Array.isArray(distribution.outcomes)
        ? distribution.outcomes
        : [];
    preview.random = {
      outcomeCount: outcomes.length,
      summary: formatCommandLinePluralCopy(
        "outcomeCount",
        outcomes.length,
        copy,
        dateTime,
      ),
    };
    preview.random.title = formatCommandLineCopy(
      "Random: {summary}",
      { summary: preview.random.summary },
      copy,
    );
  }

  if (actions.conditional) {
    actionsObject.conditional = actions.conditional;
    const branches = Array.isArray(actions.conditional.branches)
      ? actions.conditional.branches
      : [];
    preview.conditional = {
      branchCount: branches.length,
      summary: formatConditionalSummary(branches, copy, dateTime),
    };
    preview.conditional.title = formatCommandLineCopy(
      "Conditional: {summary}",
      { summary: preview.conditional.summary },
      copy,
    );
  }

  if (actions.hideConfirmDialog !== undefined) {
    actionsObject.hideConfirmDialog = actions.hideConfirmDialog;
    preview.hideConfirmDialog = true;
  }

  if (actions.saveSlot) {
    actionsObject.saveSlot = actions.saveSlot;
    const rawSlotId =
      actions.saveSlot.slotId ??
      actions.saveSlot.slot ??
      actions.saveSlot.slotKey;
    const slotId =
      rawSlotId === undefined || rawSlotId === null || rawSlotId === ""
        ? undefined
        : String(rawSlotId);

    preview.saveSlot = {
      slotId,
      label: slotId ?? localizeCommandLineText("Auto", copy),
    };
    preview.saveSlot.summary = formatCommandLineCopy(
      "Save slot {slot}",
      { slot: preview.saveSlot.label },
      copy,
    );
  }

  if (actions.loadSlot) {
    actionsObject.loadSlot = actions.loadSlot;
    const rawSlotId =
      actions.loadSlot.slotId ??
      actions.loadSlot.slot ??
      actions.loadSlot.slotKey;
    const slotId =
      rawSlotId === undefined || rawSlotId === null || rawSlotId === ""
        ? undefined
        : String(rawSlotId);

    preview.loadSlot = {
      slotId,
      label: slotId ?? localizeCommandLineText("Auto", copy),
    };
    preview.loadSlot.summary = formatCommandLineCopy(
      "Load slot {slot}",
      { slot: preview.loadSlot.label },
      copy,
    );
  }

  const dialogueAction = resolveDialogueActionForPreview({
    actions,
    presentationState,
    props,
  });
  const authoredDialogueWasCleared =
    props.actionType === "presentation" &&
    (props.authoredDialogueWasCleared === true ||
      props.actions?.dialogue?.clear === true);

  const shouldShowDialogue =
    dialogueAction &&
    !authoredDialogueWasCleared &&
    (props.actionType !== "presentation" ||
      isDisplayablePresentationDialogue(dialogueAction, layoutsItems));

  if (shouldShowDialogue) {
    actionsObject.dialogue = dialogueAction;
    const authoredDialogue = isPlainObject(actions.dialogue)
      ? actions.dialogue
      : undefined;
    const dialogueModeLabel = resolveDialogueModeLabel(
      dialogueAction,
      layoutsItems,
    );
    const customCharacterNameLabel =
      dialogueAction.clear === true ||
      typeof dialogueAction.character?.name !== "string" ||
      dialogueAction.character.name.length === 0
        ? undefined
        : formatCommandLineCopy(
            "Name: {name}",
            { name: truncatePreviewText(dialogueAction.character.name) },
            copy,
          );
    const hasDialogueCharacter =
      !!dialogueAction.characterId || customCharacterNameLabel !== undefined;
    const persistCharacterLabel =
      dialogueAction.clear === true ||
      hasDialogueCharacter !== true ||
      dialogueAction.persistCharacter !== true
        ? undefined
        : localizeCommandLineText("Persist Speaker", copy);
    const spriteItems = Array.isArray(dialogueAction.character?.sprite?.items)
      ? dialogueAction.character.sprite.items
      : [];
    const spriteAnimationId =
      dialogueAction.character?.sprite?.animations?.resourceId;
    const spritePreviewLayers = buildDialogueSpritePreviewLayers({
      characters: repositoryStateData.characters,
      characterId: dialogueAction.characterId,
      spriteItems,
    });
    const spriteLabel =
      spriteItems.length === 0 && spriteAnimationId
        ? localizeCommandLineText("Sprite Animation", copy)
        : undefined;
    const appendLabel =
      authoredDialogue?.append === true || dialogueAction.append === true
        ? localizeCommandLineText("append", copy)
        : undefined;
    if (dialogueAction.clear === true) {
      preview.dialogue = {
        name: localizeCommandLineText("Dialogue: Clear", copy),
        modeLabel: dialogueModeLabel,
        customCharacterNameLabel,
        persistCharacterLabel,
        hasSpritePreview: spritePreviewLayers.length > 0,
        spritePreviewLayers,
        spriteLabel,
        appendLabel,
      };
    } else {
      preview.dialogue = {
        name:
          layoutsItems[
            dialogueAction.ui?.resourceId ?? dialogueAction.gui?.resourceId
          ]?.name || localizeCommandLineText("No layout", copy),
        modeLabel: dialogueModeLabel,
        customCharacterNameLabel,
        persistCharacterLabel,
        hasSpritePreview: spritePreviewLayers.length > 0,
        spritePreviewLayers,
        spriteLabel,
        appendLabel,
      };
    }
  }

  if (actions.choice) {
    actionsObject.choice = actions.choice;
    preview.choice = {
      layout: layoutsItems[actions.choice.layoutId],
      items: Array.isArray(actions.choice.items)
        ? actions.choice.items.map((item) => ({
            ...item,
            content: truncatePreviewText(item.content),
          }))
        : [],
    };
  }

  if (actions.form) {
    actionsObject.form = actions.form;
    const variableItems = repositoryStateData.variables?.items || {};
    const layout = layoutsItems[actions.form.resourceId];
    const inputFieldItems = getLayoutInputFieldItems({
      layout,
      layoutId: actions.form.resourceId,
      layoutsData: layoutsHierarchy,
    });
    const inputFieldsById = new Map(
      inputFieldItems.map((field) => [field.field, field]),
    );
    const fields =
      actions.form.fields &&
      typeof actions.form.fields === "object" &&
      !Array.isArray(actions.form.fields)
        ? actions.form.fields
        : {};
    const fieldItems = Object.entries(fields).map(([fieldId, field], index) => {
      const variableId = field?.variableId;
      const variable = variableItems[variableId];
      const inputField = inputFieldsById.get(fieldId) ?? inputFieldItems[index];
      const fieldLabel = toPreviewLabel(
        inputField?.label ?? inputField?.field ?? fieldId,
        fieldId,
      );
      const variableName = toPreviewLabel(
        variable?.name ?? variableId,
        localizeCommandLineText("No variable", copy),
      );

      return {
        field: fieldId,
        fieldLabel,
        variableId,
        variableName,
        summary: formatCommandLineCopy(
          "{field}: {variable}",
          {
            field: fieldLabel,
            variable: variableName,
          },
          copy,
        ),
      };
    });

    preview.form = {
      layout,
      layoutName:
        layout?.name ??
        actions.form.resourceId ??
        localizeCommandLineText("No layout", copy),
      fields: fieldItems,
      fieldCount: fieldItems.length,
      submitActionCount: countActions(actions.form.submitActions),
    };
  }

  if (presentationState.control) {
    actionsObject.control = presentationState.control;
    preview.control = controlsItems[presentationState.control.resourceId];
  }

  // Next Line
  if (actions.nextLine) {
    actionsObject.nextLine = actions.nextLine;
    preview.nextLine = actions.nextLine;
  }

  // Toggle Auto Mode
  if (actions.toggleAutoMode !== undefined) {
    actionsObject.toggleAutoMode = actions.toggleAutoMode;
    preview.toggleAutoMode = actions.toggleAutoMode;
  }

  // Toggle Skip Mode
  if (actions.toggleSkipMode !== undefined) {
    actionsObject.toggleSkipMode = actions.toggleSkipMode;
    preview.toggleSkipMode = actions.toggleSkipMode;
  }

  if (actions.startSkipMode !== undefined) {
    actionsObject.startSkipMode = actions.startSkipMode;
    preview.startSkipMode = actions.startSkipMode;
  }

  if (actions.stopSkipMode !== undefined) {
    actionsObject.stopSkipMode = actions.stopSkipMode;
    preview.stopSkipMode = actions.stopSkipMode;
  }

  if (actions.toggleDialogueUI !== undefined) {
    actionsObject.toggleDialogueUI = actions.toggleDialogueUI;
    preview.toggleDialogueUI = actions.toggleDialogueUI;
  }

  const runtimePreviewItems = [];
  for (const mode of getRuntimeActionModes()) {
    if (actions[mode] === undefined) {
      continue;
    }

    actionsObject[mode] = actions[mode];
    const runtimePreview = createRuntimeActionPreview(mode, actions[mode]);
    if (!runtimePreview) {
      continue;
    }

    const runtimeActionPreview = {
      ...runtimePreview,
      summary: formatRuntimeActionSummary(runtimePreview, copy),
    };
    preview[mode] = runtimeActionPreview;
    runtimePreviewItems.push(runtimeActionPreview);
  }

  if (runtimePreviewItems.length > 0) {
    preview.runtimeActions = runtimePreviewItems;
  }

  // Visual
  const visualAction = isPlainObject(presentationState.visual)
    ? presentationState.visual
    : isPlainObject(actions.visual)
      ? actions.visual
      : undefined;
  if (Array.isArray(visualAction?.items)) {
    actionsObject.visual = visualAction;
  }
  if (
    Array.isArray(visualAction?.items) &&
    (visualAction.items.length > 0 || props.actionType !== "presentation")
  ) {
    preview.visual = {
      count: visualAction.items.length,
      items: visualAction.items.map((item) => {
        // A visual saved as a layout shows the first media its layout shows.
        const media = item.layout
          ? (getVisualLayoutMedia(item.layout) ?? {})
          : item;
        const { resourceId, animationName } = media;
        const imageData = images[resourceId];
        const spritesheetData = spritesheets.items?.[resourceId];
        const videoData = videos[resourceId];
        const layoutData = layoutsItems[resourceId];
        const particleData = particles[resourceId];
        // As in Route Engine, a particle is looked up before a layout.
        const resourcesByType = {
          image: imageData,
          spritesheet: spritesheetData,
          video: videoData,
          particle: particleData,
          layout: layoutData,
        };
        const resourceType = resourcesByType[media.resourceType]
          ? media.resourceType
          : (Object.keys(resourcesByType).find(
              (type) => resourcesByType[type],
            ) ?? "layout");
        const resource = resourcesByType[resourceType];
        const spritesheetPreview =
          resourceType === "spritesheet"
            ? buildSpritesheetPreview(spritesheets, resourceId, animationName)
            : undefined;
        return {
          ...item,
          resource,
          previewFileId: resource?.thumbnailFileId ?? resource?.fileId,
          resourceType,
          spritesheetFileId: spritesheetPreview?.spritesheetFileId,
          spritesheetAtlas: spritesheetPreview?.spritesheetAtlas,
          spritesheetAnimation: spritesheetPreview?.spritesheetAnimation,
          spritesheetPreviewKey: spritesheetPreview?.spritesheetPreviewKey,
        };
      }),
    };
  }

  // Set Next Line Config
  if (actions.setNextLineConfig) {
    actionsObject.setNextLineConfig = actions.setNextLineConfig;
    preview.setNextLineConfig = actions.setNextLineConfig;
  }

  // Update Variable
  if (actions.updateVariable) {
    actionsObject.updateVariable = actions.updateVariable;
    const variableItems = repositoryStateData.variables?.items || {};
    const operations = Array.isArray(actions.updateVariable.operations)
      ? actions.updateVariable.operations
      : [];

    const summary =
      formatList(
        operations.map((op) => {
          const variable = variableItems[op.variableId];
          const varName = variable?.name || op.variableId;
          if (op.op === "toggle") {
            return formatCommandLineCopy(
              "{variable} toggle",
              { variable: varName },
              copy,
            );
          } else if (op.op === "set") {
            return `${varName} = ${formatUpdateVariableValue(op.value, copy)}`;
          } else if (op.op === "increment") {
            return `${varName} +${op.value ?? 1}`;
          } else if (op.op === "decrement") {
            return `${varName} -${op.value ?? 1}`;
          } else if (op.op === "multiply") {
            return `${varName} *${op.value}`;
          } else if (op.op === "divide") {
            return `${varName} /${op.value}`;
          } else if (op.op === "random") {
            return isEditableRandomDistribution(op.distribution, variable)
              ? formatCommandLineCopy(
                  "{variable} = random ({values})",
                  {
                    variable: varName,
                    values: formatRandomDistributionSummary(
                      op.distribution,
                      copy,
                      dateTime,
                    ),
                  },
                  copy,
                )
              : formatCommandLineCopy(
                  "{variable} = random",
                  { variable: varName },
                  copy,
                );
          }
          return `${varName} ${op.op}`;
        }),
        dateTime,
      ) || localizeCommandLineText("No operations", copy);

    preview.updateVariable = {
      summary,
      operationCount: operations.length,
    };
  }

  return {
    actions: actionsObject,
    preview,
  };
};

export const showDropdownMenu = ({ state }, { position, actionType } = {}) => {
  state.dropdownMenu = {
    ...state.dropdownMenu,
    isOpen: true,
    position,
    actionType,
  };
};

export const hideDropdownMenu = ({ state }, _payload = {}) => {
  state.dropdownMenu.isOpen = false;
  state.dropdownMenu.actionType = null;
};

export const selectDropdownMenuActionType = ({ state }) => {
  return state.dropdownMenu.actionType;
};

export const deleteAction = ({ state }, { _actionType } = {}) => {
  hideDropdownMenu(state);
};
