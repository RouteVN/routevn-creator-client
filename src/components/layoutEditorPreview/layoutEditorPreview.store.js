import { getLayoutPreviewSections } from "../../internal/layoutEditorPreview/layoutEditorPreviewData.js";
import {
  createDefaultPreviewValues,
  createLayoutPreviewData,
  createPreviewChoicesData,
  createPreviewSaveLoadViewData,
  createSavedPreviewValues,
} from "../../internal/layoutEditorPreview/layoutEditorPreviewValues.js";
import { formatSampleLine } from "../../internal/layoutEditorPreview/layoutEditorPreviewSampleText.js";
import {
  createChoiceFormDefaultValues,
  createHistoryFormDefaultValues,
  createNvlFormDefaultValues,
  createPreviewInputFieldsViewData,
  createPreviewVariablesViewData,
  createSaveLoadPreviewViewData,
  findSaveLoadPreviewSettings,
  getSaveLoadPreviewWindow,
} from "../../internal/layoutEditorPreview/layoutEditorPreviewSupport.js";
import { toFlatGroups, toFlatItems } from "../../internal/project/tree.js";
import { toCharacterSelectOptions } from "../../internal/characterOptions.js";
import { buildCharacterSpritePreviewLayer } from "../../internal/characterSpritePreview.js";
import { getImageSelectorResources } from "../../internal/imageSelectorResources.js";
import { isTouchUiConfig } from "../../internal/ui/resourcePages/mobileResourcePage.js";
import { selectRuntimeFieldTexts } from "../../internal/ui/runtimeFieldCopy.js";
import { selectLayoutPreviewSampleText } from "../../internal/ui/layoutPreviewSampleText.js";

const EMPTY_LAYOUT_DATA = {
  items: {},
  tree: [],
};
const PREVIEW_BACKGROUND_SLOT = "preview-background";
const PREVIEW_BACKGROUND_MENU_ITEMS = [
  {
    type: "item",
    label: "Remove Background",
    value: "remove-background",
  },
];
const DIALOGUE_CUSTOM_CHARACTER_NAME_FIELD = "dialogue-custom-character-name";
const DIALOGUE_CHARACTER_NAME_FIELD = "dialogue-character-name";

const resetPreviewStateValues = (state, sampleText) => {
  Object.assign(state, createDefaultPreviewValues(sampleText));
  state.imageSelectorDialog = {
    open: false,
    resourceTarget: "images",
    characterId: undefined,
    selectedImageId: undefined,
  };
  state.dropdownMenu = {
    isOpen: false,
    x: 0,
    y: 0,
    items: [],
  };
  state.fullImagePreviewVisible = false;
  state.fullImagePreviewImageId = undefined;
};

const cloneFormField = (field) => {
  if (!field || typeof field !== "object") {
    return field;
  }

  const nextField = {
    ...field,
  };

  if (Array.isArray(field.fields)) {
    nextField.fields = field.fields.map((childField) =>
      cloneFormField(childField),
    );
  }

  return nextField;
};

const withPreviewBackgroundSlot = (form, backgroundLabel = "Background") => {
  if (!form || typeof form !== "object") {
    return form;
  }

  const nextFields = Array.isArray(form.fields)
    ? form.fields.map((field) => cloneFormField(field))
    : [];

  if (
    nextFields.some(
      (field) =>
        field?.type === "slot" && field?.slot === PREVIEW_BACKGROUND_SLOT,
    )
  ) {
    return {
      ...form,
      fields: nextFields,
    };
  }

  return {
    ...form,
    fields: [
      { type: "slot", slot: PREVIEW_BACKGROUND_SLOT, label: backgroundLabel },
      ...nextFields,
    ],
  };
};

const withDialogueCharacterNameField = (form, { visible } = {}) => {
  if (!form || typeof form !== "object") {
    return form;
  }

  const filterCharacterNameField = (field) => {
    const nextField = cloneFormField(field);

    if (Array.isArray(nextField?.fields)) {
      nextField.fields = nextField.fields
        .map((childField) => filterCharacterNameField(childField))
        .filter(Boolean);
    }

    if (!visible && nextField?.name === DIALOGUE_CHARACTER_NAME_FIELD) {
      return {
        type: "slot",
        slot: "dialogueCharacterNameSpacer",
      };
    }

    return nextField;
  };

  return {
    ...form,
    fields: Array.isArray(form.fields)
      ? form.fields.map(filterCharacterNameField).filter(Boolean)
      : [],
  };
};

const createPreviewBackgroundOnlyForm = (copy = {}) => {
  return withPreviewBackgroundSlot(
    {
      description:
        copy.previewBackgroundOnlyDescription ??
        "Choose preview-only data for the canvas",
      fields: [],
    },
    copy.previewBackgroundLabel,
  );
};

// The preview forms in the constants file are written in English. Each text
// maps to its catalog string; texts without one stay as written.
const createPreviewFormTexts = (i18n) => {
  const copy = i18n.layoutEditorPage;
  const panelCopy = i18n.layoutEditPanel;
  return {
    Speaker: i18n.commandLinePage.Speaker,
    "Select speaker": copy.previewSpeakerPlaceholder,
    "Custom Speaker Name": copy.previewCustomSpeakerNameLabel,
    No: panelCopy.noOption,
    Yes: panelCopy.yesOption,
    "Character Name": copy.previewCharacterNameLabel,
    "Dialogue Content": copy.previewDialogueContentLabel,
    "Auto Mode": copy.previewAutoModeLabel,
    "Skip Mode": copy.previewSkipModeLabel,
    "Line Completed": copy.previewLineCompletedLabel,
    False: panelCopy.falseOption,
    True: panelCopy.trueOption,
    "Edit to see how the layout will look like with different content items":
      copy.previewNvlDescription,
    "Number of Lines": copy.previewLinesNumLabel,
    "Select number of lines": copy.previewLinesNumPlaceholder,
    "Character name": copy.previewLineCharacterNameLabel,
    "Enter character name": copy.previewCharacterNamePlaceholder,
    "Line content text": copy.previewLineTextLabel,
    "Enter line text": copy.previewLineTextPlaceholder,
    "Number of Choices": copy.previewChoicesNumLabel,
    "Select number of choices": copy.previewChoicesNumPlaceholder,
    "Choice content text": copy.previewChoiceTextLabel,
    "Enter choice text": copy.previewChoiceTextPlaceholder,
    "Edit to see how the history layout will look like with different history entries":
      copy.previewHistoryDescription,
    "Number of History Lines": copy.previewHistoryLinesNumLabel,
    "Select number of history lines": copy.previewHistoryLinesNumPlaceholder,
    "History line text": copy.previewHistoryTextLabel,
    "Enter history line text": copy.previewHistoryTextPlaceholder,
    "Edit to see how the layout will look like with different save slot data":
      copy.previewSaveLoadDescription,
    "Number of Slots": copy.previewSlotsNumLabel,
    "Select number of slots": copy.previewSlotsNumPlaceholder,
    "Save image": copy.previewSaveImageLabel,
    "Select image": copy.previewBackgroundPlaceholder,
    "Save date": copy.previewSaveDateLabel,
    "Enter save date": copy.previewSaveDatePlaceholder,
  };
};

const localizePreviewFormText = (value, texts) =>
  typeof value === "string" ? (texts[value] ?? value) : value;

const localizePreviewFormField = (field, texts) => {
  if (!field || typeof field !== "object") {
    return field;
  }

  const localizedField = { ...field };
  if (field.label !== undefined) {
    localizedField.label = localizePreviewFormText(field.label, texts);
  }
  if (field.placeholder !== undefined) {
    localizedField.placeholder = localizePreviewFormText(
      field.placeholder,
      texts,
    );
  }
  if (Array.isArray(field.options)) {
    localizedField.options = field.options.map((option) => ({
      ...option,
      label: localizePreviewFormText(option.label, texts),
    }));
  }
  if (Array.isArray(field.fields)) {
    localizedField.fields = field.fields.map((childField) =>
      localizePreviewFormField(childField, texts),
    );
  }
  return localizedField;
};

const localizePreviewForm = (form, texts) => {
  const localizedForm = {
    ...form,
    fields: form.fields.map((field) => localizePreviewFormField(field, texts)),
  };
  if (form.description !== undefined) {
    localizedForm.description = localizePreviewFormText(
      form.description,
      texts,
    );
  }
  return localizedForm;
};

const createPreviewVariablesFormLabels = (i18n) => {
  const copy = i18n.layoutEditorPage;
  const commandLineCopy = i18n.commandLinePage;
  return {
    description:
      copy.previewVariablesDescription ??
      "Edit visibility conditions to preview conditional elements",
    runtimeState: copy.previewRuntimeStateLabel ?? "Runtime state",
    variable: commandLineCopy.Variable,
    trueOption: i18n.layoutEditPanel.trueOption,
    falseOption: i18n.layoutEditPanel.falseOption,
    types: {
      boolean: commandLineCopy.boolean,
      number: commandLineCopy.number,
      string: commandLineCopy.string,
    },
  };
};

const resolvePreviewBackgroundFormTarget = ({
  layoutType,
  dialoguePreviewMode,
  hasInputFields,
  hasPreviewVariables,
  hasSaveLoadPreview,
} = {}) => {
  if (layoutType === "dialogue-adv" || dialoguePreviewMode === "dialogue") {
    return "dialogue";
  }

  if (layoutType === "dialogue-nvl" || dialoguePreviewMode === "nvl") {
    return "nvl";
  }

  if (layoutType === "choice") {
    return "choice";
  }

  if (layoutType === "history") {
    return "history";
  }

  if (hasInputFields) {
    return "inputFields";
  }

  if (hasPreviewVariables) {
    return "previewVariables";
  }

  if (hasSaveLoadPreview) {
    return "saveLoad";
  }

  return "backgroundOnly";
};

const getLayoutState = (state) => {
  return (
    state.layoutState ?? {
      elements: EMPTY_LAYOUT_DATA,
      id: undefined,
      layoutType: undefined,
    }
  );
};

export const createInitialState = () => ({
  layoutState: undefined,
  repositoryState: {},
  speakerAvatarUrls: {},
  previewHydrationVersion: 0,
  // In English until `hydratePreviewState`, which runs before the first
  // render, fills in the sample text in the app's language.
  ...createDefaultPreviewValues(),
  imageSelectorDialog: {
    open: false,
    resourceTarget: "images",
    characterId: undefined,
    selectedImageId: undefined,
  },
  dropdownMenu: {
    isOpen: false,
    x: 0,
    y: 0,
    items: [],
  },
  fullImagePreviewVisible: false,
  fullImagePreviewImageId: undefined,
  isTouchMode: false,
});

export const setUiConfig = ({ state }, { uiConfig } = {}) => {
  state.isTouchMode = isTouchUiConfig(uiConfig);
};

export const setLayoutState = ({ state }, { layoutState } = {}) => {
  state.layoutState = layoutState;
};

export const setRepositoryState = ({ state }, { repositoryState } = {}) => {
  state.repositoryState = repositoryState ?? {};
};

export const setSpeakerAvatarUrls = ({ state }, { urls }) => {
  state.speakerAvatarUrls = urls;
};

export const resetPreviewState = ({ state, i18n }, _payload = {}) => {
  resetPreviewStateValues(state, selectLayoutPreviewSampleText(i18n));
  state.previewHydrationVersion += 1;
};

// What is not saved shows the sample text in the app's language. It is saved
// with the rest once the user edits the Preview, as the English text was.
export const hydratePreviewState = (
  { state, i18n },
  { previewData, charactersData } = {},
) => {
  const sampleText = selectLayoutPreviewSampleText(i18n);
  resetPreviewStateValues(state, sampleText);
  Object.assign(
    state,
    createSavedPreviewValues(previewData, { charactersData, sampleText }),
  );
  state.previewHydrationVersion += 1;
};

export const setDialogueDefaultValue = (
  { state },
  { name, fieldValue } = {},
) => {
  state.dialogueDefaultValues[name] = fieldValue;
};

export const setNvlDefaultValue = (
  { state, i18n },
  { name, fieldValue } = {},
) => {
  if (/^characterName\d+$/.test(name)) {
    const index = Number.parseInt(name.slice("characterName".length), 10);
    state.nvlDefaultValues.characterNames[index] = fieldValue;
    return;
  }

  if (/^line\d+$/.test(name)) {
    const index = Number.parseInt(name.slice("line".length), 10);
    state.nvlDefaultValues.lines[index] = fieldValue;
    return;
  }

  state.nvlDefaultValues[name] = fieldValue;

  if (name !== "linesNum") {
    return;
  }

  const lines = [];
  const characterNames = [];
  const { nvlLine } = selectLayoutPreviewSampleText(i18n);

  for (let index = 0; index < fieldValue; index += 1) {
    characterNames.push(state.nvlDefaultValues.characterNames[index] ?? "");
    lines.push(
      state.nvlDefaultValues.lines[index] || formatSampleLine(nvlLine, index),
    );
  }

  state.nvlDefaultValues.characterNames = characterNames;
  state.nvlDefaultValues.lines = lines;
};

export const setPreviewRevealingSpeed = ({ state }, { value } = {}) => {
  state.previewRevealingSpeed = value;
};

export const setChoiceDefaultValue = (
  { state, i18n },
  { name, fieldValue } = {},
) => {
  if (/^choice\d+$/.test(name)) {
    const index = Number.parseInt(name.slice("choice".length), 10);
    state.choiceDefaultValues.choices[index] = fieldValue;
    return;
  }

  state.choiceDefaultValues[name] = fieldValue;

  if (name !== "choicesNum") {
    return;
  }

  const choices = [];
  const { choice } = selectLayoutPreviewSampleText(i18n);
  for (let index = 0; index < fieldValue; index += 1) {
    choices.push(
      state.choiceDefaultValues.choices[index] ||
        formatSampleLine(choice, index),
    );
  }
  state.choiceDefaultValues.choices = choices;
};

export const setHistoryDefaultValue = (
  { state, i18n },
  { name, fieldValue } = {},
) => {
  if (/^characterName\d+$/.test(name)) {
    const index = Number.parseInt(name.slice("characterName".length), 10);
    state.historyDefaultValues.characterNames[index] = fieldValue;
    return;
  }

  if (/^text\d+$/.test(name)) {
    const index = Number.parseInt(name.slice("text".length), 10);
    state.historyDefaultValues.texts[index] = fieldValue;
    return;
  }

  state.historyDefaultValues[name] = fieldValue;

  if (name !== "linesNum") {
    return;
  }

  const texts = [];
  const characterNames = [];
  const { historyLine } = selectLayoutPreviewSampleText(i18n);

  for (let index = 0; index < fieldValue; index += 1) {
    characterNames.push(state.historyDefaultValues.characterNames[index] ?? "");
    texts.push(
      state.historyDefaultValues.texts[index] ??
        formatSampleLine(historyLine, index),
    );
  }

  state.historyDefaultValues.characterNames = characterNames;
  state.historyDefaultValues.texts = texts;
};

export const setSaveLoadDefaultValue = (
  { state },
  { name, fieldValue } = {},
) => {
  const layoutState = getLayoutState(state);
  const saveLoadPreviewSettings = findSaveLoadPreviewSettings({
    currentLayoutId: layoutState.id,
    currentLayoutData: layoutState.elements,
    currentLayoutType: layoutState.layoutType,
    layoutsData: state.repositoryState.layouts,
    layoutId: layoutState.id,
  });
  const { startIndex } = getSaveLoadPreviewWindow({
    saveLoadDefaultValues: state.saveLoadDefaultValues,
    saveLoadPreviewSettings,
    previewVariableValues: state.previewVariableValues,
    variablesData: state.repositoryState.variables,
  });

  if (/^saveImageId\d+$/.test(name)) {
    const index =
      startIndex + Number.parseInt(name.slice("saveImageId".length), 10);
    state.saveLoadDefaultValues.saveImageIds[index] = fieldValue;
    return;
  }

  if (/^saveDate\d+$/.test(name)) {
    const index =
      startIndex + Number.parseInt(name.slice("saveDate".length), 10);
    state.saveLoadDefaultValues.saveDates[index] = fieldValue;
    return;
  }

  state.saveLoadDefaultValues[name] = fieldValue;

  if (name !== "slotsNum") {
    return;
  }

  const saveImageIds = [];
  const saveDates = [];

  for (let index = 0; index < fieldValue; index += 1) {
    saveImageIds.push(state.saveLoadDefaultValues.saveImageIds[index]);
    saveDates.push(state.saveLoadDefaultValues.saveDates[index] ?? "");
  }

  state.saveLoadDefaultValues.saveImageIds = saveImageIds;
  state.saveLoadDefaultValues.saveDates = saveDates;
};

export const setPreviewVariableValue = (
  { state },
  { name, fieldValue } = {},
) => {
  if (!name) {
    return;
  }

  state.previewVariableValues[name] = fieldValue;
};

export const setPreviewInputFieldValue = (
  { state },
  { name, fieldValue } = {},
) => {
  if (!name) {
    return;
  }

  state.previewInputFieldValues[name] = fieldValue;
};

export const setPreviewBackgroundImageId = ({ state }, { imageId } = {}) => {
  state.previewBackgroundImageId = imageId ?? undefined;
};

export const openImageSelectorDialog = (
  { state },
  { resourceTarget = "images" } = {},
) => {
  state.imageSelectorDialog.open = true;
  state.imageSelectorDialog.resourceTarget =
    resourceTarget === "characterSprites" ? "characters" : resourceTarget;
  state.imageSelectorDialog.selectedImageId =
    resourceTarget === "characterSprites"
      ? state.dialogueDefaultValues["dialogue-character-sprite-id"]
      : state.previewBackgroundImageId;
  state.imageSelectorDialog.characterId = undefined;
  if (resourceTarget === "characterSprites") {
    state.imageSelectorDialog.characterId = toFlatItems(
      state.repositoryState.characters,
    ).find(
      (character) =>
        character.sprites?.items?.[state.imageSelectorDialog.selectedImageId],
    )?.id;
  }
  state.dropdownMenu.isOpen = false;
  state.dropdownMenu.x = 0;
  state.dropdownMenu.y = 0;
  state.dropdownMenu.items = [];
};

export const closeImageSelectorDialog = ({ state }, _payload = {}) => {
  state.imageSelectorDialog.open = false;
  state.imageSelectorDialog.selectedImageId = undefined;
  state.imageSelectorDialog.characterId = undefined;
};

export const applyImageSelectorSelection = ({ state }) => {
  const { resourceTarget, selectedImageId } = state.imageSelectorDialog;
  if (resourceTarget === "characters" || !selectedImageId) {
    return;
  }
  if (resourceTarget === "characterSprites") {
    if (
      !state.dialogueDefaultValues["dialogue-character-sprite-id"] &&
      !state.dialogueDefaultValues["dialogue-character-sprite-transform-id"]
    ) {
      state.dialogueDefaultValues["dialogue-character-sprite-transform-id"] =
        state.repositoryState.project?.defaultDialogueAvatarTransformId;
    }
    state.dialogueDefaultValues["dialogue-character-sprite-id"] =
      selectedImageId;
  } else {
    state.previewBackgroundImageId = selectedImageId;
  }
  state.imageSelectorDialog.open = false;
  state.imageSelectorDialog.selectedImageId = undefined;
  state.imageSelectorDialog.characterId = undefined;
};

export const setImageSelectorSelection = ({ state }, { imageId } = {}) => {
  if (state.imageSelectorDialog.resourceTarget === "characters") {
    const character = state.repositoryState.characters.items[imageId];
    state.imageSelectorDialog.characterId = imageId;
    state.imageSelectorDialog.resourceTarget = "characterSprites";
    if (
      !character.sprites?.items?.[state.imageSelectorDialog.selectedImageId]
    ) {
      state.imageSelectorDialog.selectedImageId = undefined;
    }
    return;
  }
  state.imageSelectorDialog.selectedImageId = imageId ?? undefined;
};

export const showImageSelectorCharacters = ({ state }) => {
  state.imageSelectorDialog.resourceTarget = "characters";
};

export const selectDialogueDefaultValues = ({ state }) =>
  state.dialogueDefaultValues;

export const selectImageSelectorSelectedImageId = ({ state }) =>
  state.imageSelectorDialog.selectedImageId;

export const showFullImagePreview = ({ state }, { imageId } = {}) => {
  state.fullImagePreviewVisible = true;
  state.fullImagePreviewImageId = imageId;
};

export const hideFullImagePreview = ({ state }, _payload = {}) => {
  state.fullImagePreviewVisible = false;
  state.fullImagePreviewImageId = undefined;
};

export const showDropdownMenu = ({ state }, { x, y, items } = {}) => {
  state.dropdownMenu.isOpen = true;
  state.dropdownMenu.x = x ?? 0;
  state.dropdownMenu.y = y ?? 0;
  state.dropdownMenu.items = Array.isArray(items)
    ? items
    : PREVIEW_BACKGROUND_MENU_ITEMS;
};

export const hideDropdownMenu = ({ state }, _payload = {}) => {
  state.dropdownMenu.isOpen = false;
  state.dropdownMenu.x = 0;
  state.dropdownMenu.y = 0;
  state.dropdownMenu.items = [];
};

export const selectPreviewVariableValues = ({ state }) => {
  return state.previewVariableValues;
};

export const selectRepositoryState = ({ state }) => {
  return state.repositoryState;
};

export const selectChoicesData = ({ state }) => createPreviewChoicesData(state);

const selectSaveLoadPreviewViewData = (state) =>
  createPreviewSaveLoadViewData({
    layoutState: getLayoutState(state),
    repositoryState: state.repositoryState,
    values: state,
  });

export const selectSaveLoadData = ({ state }) => ({
  slots: selectSaveLoadPreviewViewData(state).visibleSaveLoadSlots,
});

export const selectHasSaveLoadPreview = ({ state }) =>
  selectSaveLoadPreviewViewData(state).hasSaveLoadPreview;

export const selectPreviewData = ({ state, i18n }) =>
  createLayoutPreviewData({
    layoutState: getLayoutState(state),
    repositoryState: state.repositoryState,
    values: state,
    sampleText: selectLayoutPreviewSampleText(i18n),
  });

export const selectViewData = ({ state, constants, props = {}, i18n }) => {
  const copy = i18n.layoutEditorPage;
  const formTexts = createPreviewFormTexts(i18n);
  const sampleText = selectLayoutPreviewSampleText(i18n);
  const layoutState = getLayoutState(state);
  const layoutType = layoutState.layoutType;
  const previewHydrationVersion = Number.isFinite(state.previewHydrationVersion)
    ? state.previewHydrationVersion
    : 0;
  const previewVariablesViewData = createPreviewVariablesViewData({
    layoutType,
    currentLayoutId: layoutState.id,
    currentLayoutData: layoutState.elements,
    layoutsData: state.repositoryState.layouts,
    variablesData: state.repositoryState.variables,
    previewVariableValues: state.previewVariableValues,
    labels: createPreviewVariablesFormLabels(i18n),
    runtimeFieldTexts: selectRuntimeFieldTexts(i18n),
  });
  const inputFieldsViewData = createPreviewInputFieldsViewData({
    currentLayoutId: layoutState.id,
    currentLayoutData: layoutState.elements,
    currentLayoutType: layoutType,
    layoutsData: state.repositoryState.layouts,
    previewInputFieldValues: state.previewInputFieldValues,
    description: copy.previewInputFieldsDescription,
  });
  const saveLoadPreviewViewData = createSaveLoadPreviewViewData({
    currentLayoutId: layoutState.id,
    currentLayoutData: layoutState.elements,
    currentLayoutType: layoutType,
    layoutsData: state.repositoryState.layouts,
    saveLoadDefaultValues: state.saveLoadDefaultValues,
    previewVariableValues: state.previewVariableValues,
    variablesData: state.repositoryState.variables,
    images: state.repositoryState.images,
    saveLoadForm: localizePreviewForm(constants.saveLoadForm, formTexts),
  });
  const previewSections = getLayoutPreviewSections({
    layoutType,
    currentLayoutId: layoutState.id,
    currentLayoutData: layoutState.elements,
    layoutsData: state.repositoryState.layouts,
    variablesData: state.repositoryState.variables,
    hasSaveLoadPreview: saveLoadPreviewViewData.hasSaveLoadPreview,
  });
  const charactersData =
    props.charactersData ?? state.repositoryState.characters;
  const identityKey = `${layoutState.id ?? "none"}:${layoutType ?? "none"}:${previewHydrationVersion}`;
  const previewBackgroundFormTarget = resolvePreviewBackgroundFormTarget({
    layoutType,
    dialoguePreviewMode: previewSections.dialoguePreviewMode,
    hasInputFields: inputFieldsViewData.hasInputFields,
    hasPreviewVariables: previewVariablesViewData.hasPreviewVariables,
    hasSaveLoadPreview: saveLoadPreviewViewData.hasSaveLoadPreview,
  });
  const imageSelectorResources = getImageSelectorResources(
    state.repositoryState,
    state.imageSelectorDialog.resourceTarget,
    state.imageSelectorDialog.characterId,
  );
  const fileExplorerItems = toFlatItems(imageSelectorResources).filter(
    (item) => item.type === "folder",
  );
  const isCharacterSelection =
    state.imageSelectorDialog.resourceTarget === "characters";
  const avatarResources = getImageSelectorResources(
    state.repositoryState,
    "characterSprites",
  );
  const avatar =
    avatarResources.items[
      state.dialogueDefaultValues["dialogue-character-sprite-id"]
    ];
  const transforms = state.repositoryState.transforms ?? EMPTY_LAYOUT_DATA;
  const toTransformOption = (transform) => ({
    value: transform.id,
    label: transform.name,
  });
  const transformOptions = toFlatItems(transforms)
    .filter((item) => item.type === "transform" && !item.parentId)
    .map(toTransformOption);
  for (const group of toFlatGroups(transforms)) {
    const children = group.children.filter((item) => item.type === "transform");
    if (children.length > 0) {
      transformOptions.push(
        { type: "section", label: group.fullLabel },
        ...children.map(toTransformOption),
      );
    }
  }
  const dialogueForm = withDialogueCharacterNameField(
    localizePreviewForm(constants.dialogueForm, formTexts),
    {
      visible:
        state.dialogueDefaultValues[DIALOGUE_CUSTOM_CHARACTER_NAME_FIELD] ===
        true,
    },
  );
  const nvlForm = localizePreviewForm(constants.nvlForm, formTexts);
  const choiceForm = localizePreviewForm(constants.choiceForm, formTexts);
  const historyForm = localizePreviewForm(constants.historyForm, formTexts);
  const backgroundLabel = copy.previewBackgroundLabel;

  return {
    layoutType,
    previewBackgroundSlot: PREVIEW_BACKGROUND_SLOT,
    previewBackgroundImageId: state.previewBackgroundImageId,
    // The names below the Background and Character Avatar cards.
    previewBackgroundImageName:
      state.repositoryState.images?.items?.[state.previewBackgroundImageId]
        ?.name ?? "",
    previewBackgroundOnlyForm:
      previewBackgroundFormTarget === "backgroundOnly"
        ? createPreviewBackgroundOnlyForm(copy)
        : undefined,
    previewBackgroundOnlyFormKey: `${identityKey}:background-only`,
    imageSelectorDialog: state.imageSelectorDialog,
    imageSelectorCharacterName:
      state.repositoryState.characters?.items?.[
        state.imageSelectorDialog.characterId
      ]?.name,
    isCharacterSelection,
    imageSelectorSelectedId: isCharacterSelection
      ? state.imageSelectorDialog.characterId
      : state.imageSelectorDialog.selectedImageId,
    imageSelectorConfirmDisabled: !state.imageSelectorDialog.selectedImageId,
    imageSelectorConfirmLabel: i18n.layoutEditPanel.okButton,
    dropdownMenu: {
      ...state.dropdownMenu,
      items: state.dropdownMenu.items.map((item) =>
        item.value === "remove-background"
          ? {
              ...item,
              label: copy.previewRemoveBackgroundMenuItem ?? item.label,
            }
          : item,
      ),
    },
    fileExplorerItems,
    showImageSelectorFileExplorer: !state.isTouchMode,
    fullImagePreviewVisible: state.fullImagePreviewVisible,
    fullImagePreviewImageId: state.fullImagePreviewImageId,
    showDialogueForm: previewBackgroundFormTarget === "dialogue",
    showNvlForm: previewBackgroundFormTarget === "nvl",
    showChoiceForm: previewBackgroundFormTarget === "choice",
    showHistoryForm: previewBackgroundFormTarget === "history",
    showInputFieldsForm: previewBackgroundFormTarget === "inputFields",
    showPreviewVariablesForm:
      previewBackgroundFormTarget === "previewVariables",
    showSaveLoadForm: previewBackgroundFormTarget === "saveLoad",
    dialogueForm:
      previewBackgroundFormTarget === "dialogue"
        ? withPreviewBackgroundSlot(dialogueForm, backgroundLabel)
        : dialogueForm,
    dialogueDefaultValues: state.dialogueDefaultValues,
    characterAvatarPreview: buildCharacterSpritePreviewLayer(avatar),
    characterAvatarThumbnailFileId: avatar?.thumbnailFileId ?? avatar?.fileId,
    characterAvatarName: avatar?.name ?? "",
    dialogueContext: {
      characterAvatarLabel: copy.previewCharacterAvatarLabel,
      avatarTransformLabel: copy.previewAvatarTransformLabel,
      avatarTransformPlaceholder: copy.previewAvatarTransformPlaceholder,
      transformOptions,
      characterOptions: toCharacterSelectOptions(charactersData, {
        groupByFolder: true,
        imageSrcByFileId: state.speakerAvatarUrls,
        includeMissingValue:
          state.dialogueDefaultValues["dialogue-character-id"],
      }),
    },
    dialogueFormKey: `${identityKey}:dialogue`,
    nvlForm:
      previewBackgroundFormTarget === "nvl"
        ? withPreviewBackgroundSlot(nvlForm, backgroundLabel)
        : nvlForm,
    nvlDefaultValues: createNvlFormDefaultValues(
      state.nvlDefaultValues,
      sampleText,
    ),
    nvlContext: {
      characterNames: state.nvlDefaultValues.characterNames,
      lines: state.nvlDefaultValues.lines,
      linesNum: state.nvlDefaultValues.linesNum,
    },
    nvlFormKey: `${identityKey}:nvl`,
    previewRevealingSpeed: state.previewRevealingSpeed,
    choiceForm:
      previewBackgroundFormTarget === "choice"
        ? withPreviewBackgroundSlot(choiceForm, backgroundLabel)
        : choiceForm,
    choiceDefaultValues: createChoiceFormDefaultValues(
      state.choiceDefaultValues,
      sampleText,
    ),
    choicesContext: {
      choices: state.choiceDefaultValues.choices,
      choicesNum: state.choiceDefaultValues.choicesNum,
    },
    choiceFormKey: `${identityKey}:choice`,
    historyForm:
      previewBackgroundFormTarget === "history"
        ? withPreviewBackgroundSlot(historyForm, backgroundLabel)
        : historyForm,
    historyDefaultValues: createHistoryFormDefaultValues(
      state.historyDefaultValues,
      sampleText,
    ),
    historyContext: {
      characterNames: state.historyDefaultValues.characterNames,
      texts: state.historyDefaultValues.texts,
      linesNum: state.historyDefaultValues.linesNum,
    },
    historyFormKey: `${identityKey}:history`,
    saveLoadForm:
      previewBackgroundFormTarget === "saveLoad"
        ? withPreviewBackgroundSlot(
            saveLoadPreviewViewData.saveLoadForm,
            backgroundLabel,
          )
        : saveLoadPreviewViewData.saveLoadForm,
    saveLoadDefaultValues: saveLoadPreviewViewData.saveLoadDefaultValues,
    saveLoadContext: saveLoadPreviewViewData.saveLoadContext,
    saveLoadFormKey: saveLoadPreviewViewData.saveLoadFormKey,
    hasSaveLoadPreview: saveLoadPreviewViewData.hasSaveLoadPreview,
    inputFieldsForm:
      previewBackgroundFormTarget === "inputFields"
        ? withPreviewBackgroundSlot(
            inputFieldsViewData.inputFieldsForm,
            backgroundLabel,
          )
        : inputFieldsViewData.inputFieldsForm,
    inputFieldsDefaultValues: inputFieldsViewData.inputFieldsDefaultValues,
    inputFieldsFormKey: inputFieldsViewData.inputFieldsFormKey,
    hasInputFields: inputFieldsViewData.hasInputFields,
    previewVariablesForm:
      previewBackgroundFormTarget === "previewVariables"
        ? withPreviewBackgroundSlot(
            previewVariablesViewData.previewVariablesForm,
            backgroundLabel,
          )
        : previewVariablesViewData.previewVariablesForm,
    previewVariablesDefaultValues:
      previewVariablesViewData.previewVariablesDefaultValues,
    previewVariablesFormKey: previewVariablesViewData.previewVariablesFormKey,
    hasPreviewVariables: previewVariablesViewData.hasPreviewVariables,
  };
};
