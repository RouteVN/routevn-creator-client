import {
  formatCommandLineActionCount,
  localizeCommandLineBreadcrumb,
  localizeCommandLineForm,
  localizeCommandLineText,
  selectCommandLineCopy,
} from "../../internal/ui/sceneEditor/commandLineCopy.js";
import {
  getFirstOptionValue,
  toFolderSectionOptions,
} from "../../internal/folderSectionOptions.js";

const form = {
  fields: [
    {
      name: "resourceId",
      type: "select",
      label: "Confirm Dialog Layout",
      description: "Select which confirm dialog layout to show",
      required: true,
      clearable: false,
      placeholder: "Choose a layout",
      options: "${layoutOptions}",
    },
  ],
  actions: {
    layout: "",
    buttons: [],
  },
};

const toLayoutOptions = (layouts = []) => {
  return toFolderSectionOptions(
    (layouts || []).filter((layout) => layout.layoutType === "confirmDialog"),
    (layout) => ({
      value: layout.id,
      label: layout.name,
    }),
  );
};

const resolveSelectedResourceId = ({
  layoutOptions,
  selectedResourceId,
} = {}) => {
  if (
    selectedResourceId &&
    layoutOptions.some((layout) => layout.value === selectedResourceId)
  ) {
    return selectedResourceId;
  }

  return getFirstOptionValue(layoutOptions) ?? "";
};

const countActions = (actions = {}) => {
  return Object.keys(actions || {}).length;
};

export const createInitialState = () => ({
  mode: "current",
  selectedResourceId: "",
  confirmActions: {},
  cancelActions: {},
});

export const setMode = ({ state }, { mode } = {}) => {
  state.mode = mode;
};

export const setSelectedResourceId = ({ state }, { resourceId } = {}) => {
  state.selectedResourceId = resourceId ?? "";
};

export const setConfirmActions = ({ state }, { actions } = {}) => {
  state.confirmActions =
    actions && typeof actions === "object" && !Array.isArray(actions)
      ? { ...actions }
      : {};
};

export const setCancelActions = ({ state }, { actions } = {}) => {
  state.cancelActions =
    actions && typeof actions === "object" && !Array.isArray(actions)
      ? { ...actions }
      : {};
};

export const selectConfirmActions = ({ state }) => state.confirmActions;

export const selectCancelActions = ({ state }) => state.cancelActions;

export const selectSubmitData = ({ state }) => ({
  selectedResourceId: state.selectedResourceId,
  confirmActions: state.confirmActions,
  cancelActions: state.cancelActions,
});

export const selectViewData = ({ state, props, i18n }) => {
  const copy = selectCommandLineCopy(i18n);
  const layoutOptions = toLayoutOptions(props.layouts);
  const selectedResourceId = resolveSelectedResourceId({
    layoutOptions,
    selectedResourceId: state.selectedResourceId,
  });
  const confirmActionCount = countActions(state.confirmActions);
  const cancelActionCount = countActions(state.cancelActions);

  const breadcrumb = [
    {
      id: "actions",
      label: "Actions",
      click: true,
    },
    {
      id: "current",
      label: "Show Confirm Dialog",
      click: state.mode !== "current",
    },
    ...(state.mode === "confirmActions"
      ? [{ label: "Confirm Actions" }]
      : state.mode === "cancelActions"
        ? [{ label: "Cancel Actions" }]
        : []),
  ];

  return {
    confirmActionsLabel: localizeCommandLineText("Confirm Actions", copy),
    cancelActionsLabel: localizeCommandLineText("Cancel Actions", copy),
    submitButtonLabel: localizeCommandLineText("Submit", copy),
    mode: state.mode,
    breadcrumb: localizeCommandLineBreadcrumb(breadcrumb, copy),
    form: localizeCommandLineForm(form, copy),
    context: {
      layoutOptions,
    },
    defaultValues: {
      resourceId: selectedResourceId,
    },
    selectedResourceId,
    submitDisabled: !selectedResourceId,
    confirmActions: state.confirmActions,
    cancelActions: state.cancelActions,
    confirmActionsSummary:
      confirmActionCount > 0
        ? formatCommandLineActionCount(confirmActionCount, copy, i18n.dateTime)
        : localizeCommandLineText("No actions", copy),
    cancelActionsSummary:
      cancelActionCount > 0
        ? formatCommandLineActionCount(cancelActionCount, copy, i18n.dateTime)
        : localizeCommandLineText("Default hide only", copy),
    nestedHiddenModes: ["showConfirmDialog", "hideConfirmDialog"],
    allowAutoSlot: props.allowAutoSlot === true,
  };
};
