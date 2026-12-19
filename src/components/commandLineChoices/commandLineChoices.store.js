import { toFlatItems } from "../../internal/project/tree.js";
import {
  getFirstOptionValue,
  toFolderedItems,
  toFolderSectionOptions,
} from "../../internal/folderSectionOptions.js";
import { getTransitionAnimationOptions } from "../../internal/animationOptions.js";
import {
  normalizeAnimationPlaybackContinuity,
  normalizeAnimationPlaybackSpeed,
} from "../../internal/animationPlayback.js";
import {
  localizeCommandLineBreadcrumb,
  localizeCommandLineDropdownMenu,
  localizeCommandLineForm,
  localizeCommandLineText,
  selectCommandLineCopy,
} from "../../internal/ui/sceneEditor/commandLineCopy.js";

const CHOICE_UPDATE_VARIABLE_ALLOWED_MODES = Object.freeze(["updateVariable"]);

const CHOICE_FORM_TEMPLATE = Object.freeze({
  title: "Edit Choice",
  fields: [
    {
      name: "content",
      type: "input-text",
      label: "Choice Content",
      required: true,
      placeholder: "Enter choice content",
    },
    {
      name: "actionType",
      type: "segmented-control",
      label: "Action",
      required: true,
      options: [
        { value: "nextLine", label: "Continue" },
        { value: "sectionTransition", label: "Move to section" },
      ],
    },
    {
      $when: `values.actionType == 'sectionTransition'`,
      type: "row",
      fields: [
        {
          name: "sceneId",
          type: "select",
          label: "Scene",
          placeholder: "Choose a scene",
          options: "${scenes}",
        },
        {
          name: "sectionId",
          type: "select",
          label: "Section",
          placeholder: "Choose a section",
          options: "${sections}",
        },
      ],
    },
    {
      $when: `values.actionType == 'sectionTransition'`,
      name: "transitionAnimationId",
      type: "select",
      label: "Animation",
      required: false,
      clearable: true,
      placeholder: "Animation",
      options: "${transitionAnimationOptions}",
    },
    {
      $when: `values.actionType == 'sectionTransition' && values.transitionAnimationId`,
      type: "row",
      fields: [
        {
          name: "playbackSpeed",
          label: "Playback Speed",
          type: "slider-with-input",
          min: 0.1,
          max: 3,
          step: 0.1,
          required: true,
        },
        {
          name: "playbackContinuity",
          label: "Continuity",
          type: "segmented-control",
          clearable: false,
          options: [
            { value: "render", label: "Single Line" },
            { value: "persistent", label: "Persistent" },
          ],
        },
      ],
    },
    {
      type: "slot",
      slot: "updateVariables",
      label: "Update Variables",
    },
  ],
});

const toPlainObject = (value) => {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value
    : {};
};

const getChoiceLayoutOptions = (layouts = []) => {
  return toFolderSectionOptions(
    layouts.filter((layout) => layout.layoutType === "choice"),
    (layout) => ({
      value: layout?.id || "",
      label: layout?.name || "",
    }),
  );
};

const resolveSelectedResourceId = ({ layouts, resourceId } = {}) => {
  const resourceOptions = getChoiceLayoutOptions(layouts);

  if (
    resourceId &&
    resourceOptions.some(
      (resourceOption) => resourceOption.value === resourceId,
    )
  ) {
    return resourceId;
  }

  return getFirstOptionValue(resourceOptions) ?? "";
};

const getDropdownMenuItems = (choiceIndex, itemCount) => {
  const items = [];

  if (
    !Number.isInteger(choiceIndex) ||
    choiceIndex < 0 ||
    choiceIndex >= itemCount
  ) {
    return items;
  }

  if (choiceIndex > 0) {
    items.push({ label: "Move Up", type: "item", value: "moveUp" });
  }

  if (choiceIndex < itemCount - 1) {
    items.push({ label: "Move Down", type: "item", value: "moveDown" });
  }

  items.push({ label: "Delete", type: "item", value: "delete" });
  return items;
};

const createNextLineChoice = (content) => ({
  content,
  events: {
    click: {
      actions: {
        nextLine: {},
      },
    },
  },
});

const getChoiceClickActions = (choice = {}) => {
  return toPlainObject(choice.events?.click?.actions);
};

const createChoiceUpdateVariableActions = (updateVariable) => {
  const actions = {};

  if (updateVariable !== undefined) {
    actions.updateVariable = updateVariable;
  }

  return actions;
};

export const createInitialState = () => ({
  mode: "list", // "list" or "editChoice"
  items: [createNextLineChoice("Choice 1"), createNextLineChoice("Choice 2")],
  selectedResourceId: "",
  editingIndex: -1,
  editForm: {
    // content: "",
    actionType: "nextLine",
    updateVariable: undefined,
    playbackSpeed: 1,
    playbackContinuity: "render",
    // sceneId,
    // sectionId,
  },
  choiceFormTemplate: CHOICE_FORM_TEMPLATE,
  dropdownMenu: {
    isOpen: false,
    position: { x: 0, y: 0 },
    choiceIndex: null,
    items: [
      { label: "Move Up", type: "item", value: "moveUp" },
      { label: "Move Down", type: "item", value: "moveDown" },
      { label: "Delete", type: "item", value: "delete" },
    ],
  },
  scenes: {
    items: {},
    tree: [],
  },
  animations: {
    items: {},
    tree: [],
  },
});

export const setMode = ({ state }, { mode } = {}) => {
  state.mode = mode;
};

export const setEditingIndex = ({ state }, { index } = {}) => {
  state.editingIndex = index;

  if (index >= 0 && state.items && state.items[index]) {
    const choice = state.items[index];
    const clickActions = getChoiceClickActions(choice);

    state.editForm.content = choice.content || "";
    state.editForm.updateVariable = clickActions.updateVariable;
    if (clickActions.sectionTransition) {
      state.editForm.actionType = "sectionTransition";
      state.editForm.sceneId = clickActions.sectionTransition?.sceneId;
      state.editForm.sectionId = clickActions.sectionTransition?.sectionId;
      state.editForm.transitionAnimationId =
        clickActions.sectionTransition?.screen?.animations?.resourceId;
      state.editForm.playbackSpeed = normalizeAnimationPlaybackSpeed(
        clickActions.sectionTransition?.screen?.animations?.playback?.speed,
      );
      state.editForm.playbackContinuity = normalizeAnimationPlaybackContinuity(
        clickActions.sectionTransition?.screen?.animations?.playback
          ?.continuity,
      );
    } else if (clickActions.nextLine) {
      state.editForm.actionType = "nextLine";
      state.editForm.sceneId = "";
      state.editForm.sectionId = "";
      state.editForm.transitionAnimationId = "";
      state.editForm.playbackSpeed = 1;
      state.editForm.playbackContinuity = "render";
    } else {
      state.editForm.actionType = "nextLine";
      state.editForm.sceneId = "";
      state.editForm.sectionId = "";
      state.editForm.transitionAnimationId = "";
      state.editForm.playbackSpeed = 1;
      state.editForm.playbackContinuity = "render";
    }
  } else {
    // New choice or reset

    state.editForm.content = "";
    state.editForm.actionType = "nextLine";
    state.editForm.updateVariable = undefined;
    state.editForm.sceneId = "";
    state.editForm.sectionId = "";
    state.editForm.transitionAnimationId = "";
    state.editForm.playbackSpeed = 1;
    state.editForm.playbackContinuity = "render";
  }
};

export const updateEditForm = ({ state }, { field, value } = {}) => {
  state.editForm[field] = value;
};

const buildChoiceDataFromEditForm = (editForm = {}) => {
  const actions = {};

  if (editForm.updateVariable !== undefined) {
    actions.updateVariable = editForm.updateVariable;
  }

  if (editForm.actionType === "nextLine") {
    actions.nextLine = {};
  } else if (editForm.actionType === "sectionTransition") {
    const sectionTransition = {
      sceneId: editForm.sceneId,
      sectionId: editForm.sectionId,
    };

    if (editForm.transitionAnimationId) {
      sectionTransition.screen = {
        animations: {
          resourceId: editForm.transitionAnimationId,
          playback: {
            continuity: normalizeAnimationPlaybackContinuity(
              editForm.playbackContinuity,
            ),
            speed: normalizeAnimationPlaybackSpeed(editForm.playbackSpeed),
          },
        },
      };
    }

    actions.sectionTransition = sectionTransition;
  }

  return {
    content: editForm.content,
    events: {
      click: {
        actions,
      },
    },
  };
};

export const addChoice = ({ state }, _payload = {}) => {
  state.items.push(createNextLineChoice(`Choice ${state.items.length + 1}`));
};

export const removeChoice = ({ state }, { index } = {}) => {
  if (
    state.items.length <= 1 ||
    !Number.isInteger(index) ||
    index < 0 ||
    index >= state.items.length
  ) {
    return;
  }

  state.items.splice(index, 1);
};

export const moveChoice = ({ state }, { index, direction } = {}) => {
  const targetIndex = direction === "up" ? index - 1 : index + 1;
  if (
    !Number.isInteger(index) ||
    targetIndex < 0 ||
    targetIndex >= state.items.length
  ) {
    return;
  }

  const items = [...state.items];
  const [item] = items.splice(index, 1);
  items.splice(targetIndex, 0, item);
  state.items = items;
};

export const setScenes = ({ state }, { scenes } = {}) => {
  state.scenes = scenes;
};

export const setAnimations = ({ state }, { animations } = {}) => {
  state.animations = animations ?? { items: {}, tree: [] };
};

export const saveChoice = ({ state }, _payload = {}) => {
  const { editingIndex, editForm } = state;
  const choiceData = buildChoiceDataFromEditForm(editForm);

  if (editingIndex >= 0) {
    // Update existing choice
    state.items[editingIndex] = choiceData;
  } else {
    // Add new choice
    state.items.push(choiceData);
  }

  // Reset form and mode
  state.mode = "list";
  state.editingIndex = -1;
};

export const updateChoice = ({ state }, { index, content, target } = {}) => {
  if (state.items[index]) {
    if (content !== undefined) state.items[index].content = content;
    if (target !== undefined) state.items[index].target = target;
  }
};

export const setSelectedResourceId = ({ state }, { resourceId } = {}) => {
  state.selectedResourceId = resourceId;
};

export const showDropdownMenu = ({ state }, { position, choiceIndex } = {}) => {
  state.dropdownMenu.isOpen = true;
  state.dropdownMenu.position = position;
  state.dropdownMenu.choiceIndex = choiceIndex;
  state.dropdownMenu.items = getDropdownMenuItems(
    choiceIndex,
    state.items.length,
  );
};

export const hideDropdownMenu = ({ state }, _payload = {}) => {
  state.dropdownMenu.isOpen = false;
  state.dropdownMenu.choiceIndex = null;
};

export const setItems = ({ state }, { items } = {}) => {
  state.items = Array.isArray(items) ? items : [];
};

export const selectDropdownMenuChoiceIndex = ({ state }) => {
  return state.dropdownMenu.choiceIndex;
};

// Selectors
export const selectMode = ({ state }) => state?.mode || "list";
export const selectEditingIndex = ({ state }) => state?.editingIndex ?? -1;
export const selectEditForm = ({ state }) =>
  state?.editForm || {
    content: "",
    variables: "",
    actionType: "nextLine",
    sceneId: "",
    sectionId: "",
    updateVariable: undefined,
  };
export const selectItems = ({ state }) => state?.items || [];
export const selectItemsWithEditingDraft = ({ state }) => {
  const items = [...(state?.items || [])];

  if (state?.mode !== "editChoice") {
    return items;
  }

  const choiceData = buildChoiceDataFromEditForm(state.editForm);
  const editingIndex = state?.editingIndex ?? -1;

  if (editingIndex >= 0 && items[editingIndex]) {
    items[editingIndex] = choiceData;
  } else {
    items.push(choiceData);
  }

  return items;
};
export const selectSelectedResourceId = ({ state }) =>
  state?.selectedResourceId || "";

const form = {
  fields: [
    {
      name: "resourceId",
      type: "select",
      label: "Choices Layout",
      required: false,
      clearable: false,
      placeholder: "Choose a layout...",
      options: "${resourceOptions}",
    },
    {
      type: "slot",
      slot: "choices",
      label: "Choices",
    },
  ],
};

export const selectViewData = ({ state, props, i18n }) => {
  const copy = selectCommandLineCopy(i18n);
  const layouts = props?.layouts || [];
  const allScenes = toFolderedItems(state.scenes).filter(
    (item) => item.type === "scene",
  );
  const scenes = toFolderSectionOptions(allScenes, (item) => ({
    label: item.name,
    value: item.id,
  }));

  const selectedScene = allScenes.find(
    (scene) => scene.id === state.editForm.sceneId,
  );

  let sections = [];
  if (selectedScene) {
    sections = toFlatItems(selectedScene.sections).map((item) => {
      return {
        label: item.name,
        value: item.id,
      };
    });
  }

  const resourceOptions = getChoiceLayoutOptions(layouts);
  const selectedResourceId = resolveSelectedResourceId({
    layouts,
    resourceId: state.selectedResourceId,
  });

  // Pre-compute complex expressions for template
  const continueLabel = localizeCommandLineText("Continue", copy);
  const moveToSectionLabel = localizeCommandLineText("Move to section", copy);
  const processedItems = (state?.items || []).map((item) => ({
    ...item,
    actionLabel: getChoiceClickActions(item).sectionTransition
      ? moveToSectionLabel
      : continueLabel,
  }));

  const editModeTitle =
    (state?.editingIndex ?? -1) >= 0
      ? localizeCommandLineText("Edit Choice", copy)
      : localizeCommandLineText("Add New Choice", copy);

  let breadcrumb = [
    {
      id: "actions",
      label: "Actions",
      click: true,
    },
  ];

  if (state?.mode === "editChoice") {
    breadcrumb.push({
      id: "list",
      label: "Choices",
      click: true,
    });
    breadcrumb.push({
      label: editModeTitle,
    });
  } else {
    breadcrumb.push({
      label: "Choices",
    });
  }

  // Create context for form template
  const context = {
    resourceOptions: resourceOptions,
  };

  const editFormContext = {
    values: state.editForm,
    scenes,
    sections,
    transitionAnimationOptions: getTransitionAnimationOptions(
      state.animations,
      state.editForm.transitionAnimationId,
    ),
  };
  const choiceUpdateVariableActions = createChoiceUpdateVariableActions(
    state.editForm.updateVariable,
  );

  // Create defaultValues with items data
  const defaultValues = {
    resourceId: selectedResourceId,
    items: processedItems,
    content: state?.editForm?.content || "",
    actionType: state?.editForm?.actionType,
    sceneId: state?.editForm?.sceneId,
    sectionId: state?.editForm?.sectionId,
    transitionAnimationId: state?.editForm?.transitionAnimationId,
    playbackSpeed: normalizeAnimationPlaybackSpeed(
      state?.editForm?.playbackSpeed,
    ),
    playbackContinuity: normalizeAnimationPlaybackContinuity(
      state?.editForm?.playbackContinuity,
    ),
  };

  const dropdownMenu = {
    ...state.dropdownMenu,
    items: getDropdownMenuItems(
      state.dropdownMenu.choiceIndex,
      state.items.length,
    ),
  };

  const viewData = {
    submitButtonLabel: localizeCommandLineText("Submit", copy),
    addChoiceButtonLabel: localizeCommandLineText("+ Add Choice", copy),
    cancelButtonLabel: localizeCommandLineText("Cancel", copy),
    saveChoiceButtonLabel: localizeCommandLineText("Save Choice", copy),
    mode: state?.mode || "list",
    items: processedItems,
    layouts: resourceOptions,
    selectedResourceId,
    editingIndex: state?.editingIndex ?? -1,
    choiceFormKey: `${state?.editingIndex ?? -1}:${
      state.editForm.transitionAnimationId ?? "no-animation"
    }`,
    editForm: state?.editForm,
    editFormContext,
    defaultValues,
    editModeTitle,
    breadcrumb: localizeCommandLineBreadcrumb(breadcrumb, copy),
    choiceFormTemplate: localizeCommandLineForm(CHOICE_FORM_TEMPLATE, copy),
    choiceUpdateVariableActions,
    choiceUpdateVariableAllowedModes: CHOICE_UPDATE_VARIABLE_ALLOWED_MODES,
    form: localizeCommandLineForm(form, copy),
    context,
    dropdownMenu: localizeCommandLineDropdownMenu(dropdownMenu, copy),
  };

  return viewData;
};
