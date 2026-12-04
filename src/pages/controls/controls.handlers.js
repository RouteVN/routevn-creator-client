import { generateId } from "../../internal/id.js";
import { createLayoutEditorPayload } from "../../internal/layoutEditorRoute.js";
import { createCatalogPageHandlers } from "../../internal/ui/resourcePages/catalog/createCatalogPageHandlers.js";
import { createControlsFileExplorerHandlers } from "../../internal/ui/fileExplorer.js";
import { appendTagIdToForm } from "../../internal/ui/resourcePages/tags.js";
import { runResourcePageMutation } from "../../internal/ui/resourcePages/resourcePageErrors.js";
import {
  checkResourceDeletable,
  prepareResourceUsage,
  showResourceDeleteBlocked,
} from "../../internal/ui/resourcePages/resourceDeleteUsage.js";
import {
  getInteractionActions,
  withInteractionPayload,
} from "../../internal/project/interactionPayload.js";
import { BASE_LAYOUT_KEYBOARD_OPTIONS } from "../../internal/project/layout.js";
import { mergeSubmittedActions } from "../../internal/navigationActions.js";
import {
  getTagsCollection,
  resolveCollectionWithTags,
} from "../../internal/resourceTags.js";
import {
  requireProjectResolution,
  scaleLayoutElementsForProjectResolution,
} from "../../internal/projectResolution.js";
import { CONTROL_TAG_SCOPE_KEY } from "./controls.store.js";
import { selectControlsPageCopy } from "./support/controlsPageCopy.js";

const selectCopy = (deps = {}) => selectControlsPageCopy(deps.i18n);

const KEYBOARD_LABELS = {
  enter: "keyboardEnter",
  space: "keyboardSpace",
  esc: "keyboardEscape",
  ctrl: "keyboardCtrl",
  left: "keyboardLeftArrow",
  right: "keyboardRightArrow",
  up: "keyboardUpArrow",
  down: "keyboardDownArrow",
};

const localizeKeyboardOption = (item, copy = {}) => ({
  ...item,
  label: copy[KEYBOARD_LABELS[item.value]] ?? item.label,
});

const {
  handleBeforeMount,
  handleAfterMount: handleAfterMountBase,
  refreshData: handleDataChanged,
  handleFileExplorerSelectionChanged: handleCatalogFileExplorerSelectionChanged,
  handleFileExplorerAction,
  handleFileExplorerTargetChanged,
  handleFileExplorerKeyboardScopeClick,
  handleFileExplorerKeyboardScopeKeyDown,
  handleResourceViewBackgroundClick,
  handleItemClick: handleCatalogControlItemClick,
  handleSearchInput,
  handleMobileFileExplorerOpen,
  handleMobileFileExplorerClose,
  handleMobileDetailSheetClose,
  openFolderNameDialogWithValues,
  handleFolderNameDialogClose,
  handleFolderNameFormAction,
  openCreateTagDialogForMode,
  handleCreateTagDialogClose,
  handleTagFilterChange,
  handleTagFilterAddOptionClick,
  handleDetailTagAddOptionClick,
  handleDetailTagDraftValueChange,
  handleDetailTagOpenChange,
  handleDetailTagValueChange,
  handleCreateTagFormAction,
} = createCatalogPageHandlers({
  resourceType: "controls",
  copy: selectCopy,
  onEditKey: ({ deps, selectedItemId }) => {
    openEditDialogWithValues({ deps, itemId: selectedItemId });
  },
  selectData: (repositoryState) => {
    const tagsData = getTagsCollection(repositoryState, CONTROL_TAG_SCOPE_KEY);

    return resolveCollectionWithTags({
      collection: repositoryState?.controls,
      tagsCollection: tagsData,
      itemType: "control",
    });
  },
  onProjectStateChanged: ({ deps, repositoryState }) => {
    deps.store.setTagsData({
      tagsData: getTagsCollection(repositoryState, CONTROL_TAG_SCOPE_KEY),
    });
  },
  createExplorerHandlers: ({ refresh, copy }) =>
    createControlsFileExplorerHandlers({
      refresh,
      copy,
      showDeleteBlocked: showResourceDeleteBlocked,
    }),
  tagging: {
    scopeKey: CONTROL_TAG_SCOPE_KEY,
    updateItemTagIds: ({ deps, itemId, tagIds }) =>
      deps.projectService.updateControlItem({
        controlId: itemId,
        data: {
          tagIds,
        },
      }),
    updateItemTagFallbackMessage: ({ deps }) =>
      selectCopy(deps).failedUpdateTags ?? "Failed to update control tags.",
    appendCreatedTagByMode: ({ deps, mode, tagId }) => {
      if (mode !== "form") {
        return;
      }

      appendTagIdToForm({
        form: deps.refs.controlForm,
        tagId,
      });
    },
  },
});

export const handleFileExplorerSelectionChanged = (deps, payload) => {
  handleCatalogFileExplorerSelectionChanged(deps, payload);
};

export const handleControlItemClick = (deps, payload) => {
  handleCatalogControlItemClick(deps, payload);
};

// Finding where controls are used starts when the page opens, ahead of a
// delete.
export const handleAfterMount = (deps) => {
  handleAfterMountBase(deps);
  prepareResourceUsage(deps);
};

export {
  handleBeforeMount,
  handleDataChanged,
  handleFileExplorerAction,
  handleFileExplorerTargetChanged,
  handleFileExplorerKeyboardScopeClick,
  handleFileExplorerKeyboardScopeKeyDown,
  handleResourceViewBackgroundClick,
  handleSearchInput,
  handleMobileFileExplorerOpen,
  handleMobileFileExplorerClose,
  handleMobileDetailSheetClose,
  handleFolderNameDialogClose,
  handleFolderNameFormAction,
  handleCreateTagDialogClose,
  handleTagFilterChange,
  handleTagFilterAddOptionClick,
  handleDetailTagAddOptionClick,
  handleDetailTagDraftValueChange,
  handleDetailTagOpenChange,
  handleDetailTagValueChange,
  handleCreateTagFormAction,
};

const getSelectedControl = (store) => {
  const selectedItem = store.selectSelectedItem();
  if (selectedItem?.type !== "control") {
    return undefined;
  }

  return selectedItem;
};

const getKeyboardPhaseFromEvent = (event) =>
  event?.currentTarget?.dataset?.phase === "keyup" ? "keyup" : "keydown";

const getKeyboardFieldForPhase = (phase) =>
  phase === "keyup" ? "keyup" : "keyboard";

const getKeyboardMap = (control, phase) => {
  const value = control?.[getKeyboardFieldForPhase(phase)];
  return value && typeof value === "object" ? value : {};
};

const getKeyboardEntryActions = (control, phase, key) => {
  return getInteractionActions(getKeyboardMap(control, phase)[key]);
};

const getKeyboardEditorMode = (actions = {}) => {
  const actionIds = Object.keys(actions);
  if (actionIds.length !== 1) {
    return "actions";
  }

  return actionIds[0];
};

const updateControlKeyboard = async ({
  appService,
  projectService,
  store,
  copy = {},
  phase = "keydown",
  key,
  interaction,
}) => {
  const control = getSelectedControl(store);
  if (!control?.id || !key) {
    return false;
  }

  const field = getKeyboardFieldForPhase(phase);
  const currentKeyboard = getKeyboardMap(control, phase);
  const nextKeyboard = {};

  Object.entries(currentKeyboard).forEach(([entryKey, entryValue]) => {
    if (entryKey !== key) {
      nextKeyboard[entryKey] = structuredClone(entryValue);
    }
  });

  if (interaction !== undefined) {
    nextKeyboard[key] = interaction;
  }

  // An empty map removes the last binding; undefined would not be stored.
  const data = {};
  data[field] = nextKeyboard;

  const updateAttempt = await runResourcePageMutation({
    appService,
    fallbackMessage:
      copy.failedUpdateKeyboardAction ?? "Failed to update keyboard action.",
    title: copy.errorTitle ?? "Error",
    action: () =>
      projectService.updateControlItem({
        controlId: control.id,
        data,
      }),
  });

  if (!updateAttempt.ok) {
    return false;
  }

  return true;
};

const openEditDialogWithValues = ({ deps, itemId } = {}) => {
  if (!itemId) {
    return;
  }

  const { store, refs, render } = deps;
  const { fileExplorer, controlForm } = refs;
  const controlItem = store.selectControlItemById({ itemId });
  if (!controlItem || controlItem.type !== "control") {
    return;
  }

  const editValues = {
    name: controlItem.name ?? "",
    description: controlItem.description ?? "",
    tagIds: controlItem.tagIds ?? [],
  };

  store.setSelectedItemId({ itemId, suppressMobileDetailSheet: true });
  fileExplorer?.selectItem?.({ itemId });
  store.openEditDialog({
    itemId,
    defaultValues: editValues,
  });
  render();
  controlForm.reset();
  controlForm.setValues({ values: editValues });
};

export const handleItemDoubleClick = (deps, payload) => {
  const { appService } = deps;
  const { itemId, isFolder } = payload._event.detail;
  if (isFolder) {
    return;
  }

  const currentPayload = appService.getPayload();
  appService.navigate("/project/layout-editor", {
    ...createLayoutEditorPayload({
      payload: currentPayload,
      layoutId: itemId,
      resourceType: "controls",
    }),
  });
};

export const handleMobileDetailOpenClick = (deps, payload) => {
  payload?._event?.preventDefault?.();
  payload?._event?.stopPropagation?.();

  const itemId = deps.store.selectSelectedItemId();
  if (!itemId) {
    return;
  }

  handleItemDoubleClick(deps, {
    _event: {
      detail: {
        itemId,
      },
    },
  });
};

export const handleMobileDetailDeleteClick = async (deps, payload) => {
  payload?._event?.preventDefault?.();
  payload?._event?.stopPropagation?.();

  const itemId = deps.store.selectSelectedItemId();
  if (!itemId) {
    return;
  }

  await handleItemDelete(deps, {
    _event: {
      detail: {
        itemId,
      },
    },
  });
};

export const handleAddControlClick = (deps, payload) => {
  const { store, render } = deps;
  const { groupId } = payload._event.detail;
  store.openAddDialog({ groupId });
  render();
};

export const handleAddDialogClose = (deps) => {
  const { store, render } = deps;
  store.closeAddDialog();
  render();
};

export const handleDetailHeaderClick = (deps) => {
  const { store } = deps;
  const selectedItemId = store.selectSelectedItemId();
  if (!selectedItemId) {
    openFolderNameDialogWithValues({
      deps,
      folderId: store.selectSelectedFolderId(),
    });
    return;
  }

  openEditDialogWithValues({ deps, itemId: selectedItemId });
};

export const handleControlFormAddOptionClick = (deps) => {
  openCreateTagDialogForMode({
    deps,
    mode: "form",
  });
};

export const createControlTemplate = (projectResolution, copy = {}) => {
  const spriteId = generateId();

  return scaleLayoutElementsForProjectResolution(
    {
      items: {
        [spriteId]: {
          id: spriteId,
          type: "sprite",
          name: copy.controlSpriteName ?? "Control Sprite",
          anchorX: 0,
          anchorY: 0,
          click: {
            payload: {
              actions: {
                nextLine: {},
              },
            },
          },
          height: 1080,
          rotation: 0,
          scaleX: 1,
          scaleY: 1,
          width: 1920,
          x: 0,
          y: 0,
        },
      },
      tree: [
        {
          id: spriteId,
        },
      ],
    },
    projectResolution,
  );
};

export const handleControlFormActionClick = async (deps, payload) => {
  const { store, projectService, appService } = deps;
  const copy = selectCopy(deps);
  const { actionId, values } = payload._event.detail;
  if (actionId !== "submit") {
    return;
  }

  const name = values?.name?.trim();
  if (!name) {
    appService.showAlert({
      message: copy.nameRequired ?? "Please enter a control name",
      title: copy.warningTitle ?? "Warning",
    });
    return;
  }

  const description = values?.description ?? "";
  const tagIds = Array.isArray(values?.tagIds) ? values.tagIds : [];
  const { editItemId, targetGroupId } = store.selectDialogItemIds();

  if (editItemId) {
    const updateAttempt = await runResourcePageMutation({
      appService,
      fallbackMessage: copy.failedUpdateControl ?? "Failed to update control.",
      title: copy.errorTitle ?? "Error",
      action: () =>
        projectService.updateControlItem({
          controlId: editItemId,
          data: {
            name,
            description,
            tagIds,
          },
        }),
    });

    if (!updateAttempt.ok) {
      return;
    }
  } else {
    const projectResolution = requireProjectResolution(
      projectService.getRepositoryState().project?.resolution,
      copy.projectResolutionLabel ?? "Project resolution",
    );

    const createAttempt = await runResourcePageMutation({
      appService,
      fallbackMessage: copy.failedCreateControl ?? "Failed to create control.",
      title: copy.errorTitle ?? "Error",
      action: () =>
        projectService.createControlItem({
          controlId: generateId(),
          name,
          data: {
            description,
            tagIds,
          },
          elements: createControlTemplate(projectResolution, copy),
          parentId: targetGroupId,
          position: "last",
        }),
    });

    if (!createAttempt.ok) {
      return;
    }
  }

  store.closeAddDialog();
  await handleDataChanged(deps);
};

// A control that something uses is not deleted. The dialog lists where it is
// used instead.
export const handleItemDelete = async (deps, payload) => {
  const { projectService } = deps;
  const copy = selectCopy(deps);
  const { itemId } = payload._event.detail;

  const canDelete = await checkResourceDeletable(deps, {
    resourceType: "controls",
    itemId,
    copy,
  });
  if (!canDelete) {
    return;
  }

  await projectService.deleteControlItem({ controlIds: [itemId] });
  await handleDataChanged(deps);
};

export const handleBlockedDeleteDialogClose = (deps) => {
  const { store, render } = deps;

  store.closeBlockedDeleteDialog();
  render();
};

export const handleKeyboardAddClick = async (deps, payload) => {
  const { appService, refs, render, store } = deps;
  const copy = selectCopy(deps);
  const control = getSelectedControl(store);
  if (!control) {
    return;
  }

  const phase = getKeyboardPhaseFromEvent(payload._event);
  const assignedKeys = new Set(Object.keys(getKeyboardMap(control, phase)));
  const availableItems = BASE_LAYOUT_KEYBOARD_OPTIONS.filter(
    (item) => !assignedKeys.has(item.value),
  ).map((item) => {
    const localizedItem = localizeKeyboardOption(item, copy);
    return {
      type: "item",
      key: localizedItem.value,
      label: localizedItem.label,
    };
  });

  if (availableItems.length === 0) {
    appService.showAlert({
      message:
        copy.allKeyboardKeysAssigned ??
        "All available keyboard keys are already assigned",
      title: copy.warningTitle ?? "Warning",
    });
    return;
  }

  const result = await appService.showDropdownMenu({
    items: availableItems,
    x: payload._event.clientX,
    y: payload._event.clientY,
    place: "bs",
  });
  if (!result?.item?.key) {
    return;
  }

  store.openKeyboardEditor({
    phase,
    key: result.item.key,
    actions: {},
  });
  render();

  refs.keyboardSystemActions.transformedHandlers.open({
    mode: "actions",
  });
};

export const handleKeyboardItemClick = (deps, payload) => {
  const { refs, render, store } = deps;
  const control = getSelectedControl(store);
  if (!control) {
    return;
  }

  const key = payload._event.currentTarget.dataset.key;
  if (!key) {
    return;
  }

  const phase = getKeyboardPhaseFromEvent(payload._event);
  const actions = getKeyboardEntryActions(control, phase, key);
  store.openKeyboardEditor({
    phase,
    key,
    actions,
  });
  render();

  refs.keyboardSystemActions.transformedHandlers.open({
    mode: getKeyboardEditorMode(actions),
  });
};

export const handleKeyboardItemRightClick = async (deps, payload) => {
  const { appService } = deps;
  const copy = selectCopy(deps);
  const event = payload._event;
  event.preventDefault();

  const key = event.currentTarget.dataset.key;
  if (!key) {
    return;
  }
  const phase = getKeyboardPhaseFromEvent(event);

  const result = await appService.showDropdownMenu({
    items: [
      { type: "item", key: "remove", label: copy.deleteMenuItem ?? "Delete" },
    ],
    x: event.clientX,
    y: event.clientY,
    place: "bs",
  });
  if (result?.item?.key !== "remove") {
    return;
  }

  const updated = await updateControlKeyboard({
    appService,
    projectService: deps.projectService,
    store: deps.store,
    copy,
    phase,
    key,
    interaction: undefined,
  });
  if (!updated) {
    return;
  }

  await handleDataChanged(deps);
};

export const handleKeyboardActionsChange = async (deps, payload) => {
  const { appService, render, store } = deps;
  const copy = selectCopy(deps);
  const key = store.selectKeyboardEditorKey();
  if (!key) {
    return;
  }

  const phase = store.selectKeyboardEditorPhase?.() ?? "keydown";
  const control = getSelectedControl(store);
  const currentActions = getKeyboardEntryActions(control, phase, key);
  const actions = mergeSubmittedActions(currentActions, payload._event.detail);
  const interaction = withInteractionPayload({}, { actions });
  const updated = await updateControlKeyboard({
    appService,
    projectService: deps.projectService,
    store,
    copy,
    phase,
    key,
    interaction,
  });

  store.closeKeyboardEditor();
  render();

  if (!updated) {
    return;
  }

  await handleDataChanged(deps);
};

// Delete in the actions list, or a command line submitted with nothing set,
// such as a section transition whose scene and section were cleared.
export const handleKeyboardActionsDelete = async (deps, payload) => {
  const { appService, render, store } = deps;
  const copy = selectCopy(deps);
  const key = store.selectKeyboardEditorKey();
  if (!key) {
    return;
  }

  const { actionType } = payload._event.detail;
  const phase = store.selectKeyboardEditorPhase?.() ?? "keydown";
  const control = getSelectedControl(store);
  const currentActions = getKeyboardEntryActions(control, phase, key);
  if (!Object.hasOwn(currentActions, actionType)) {
    return;
  }

  const actions = { ...currentActions };
  delete actions[actionType];
  const updated = await updateControlKeyboard({
    appService,
    projectService: deps.projectService,
    store,
    copy,
    phase,
    key,
    interaction: withInteractionPayload({}, { actions }),
  });
  if (!updated) {
    return;
  }

  // The editor stays on the key, with the actions that are left.
  store.openKeyboardEditor({ phase, key, actions });
  render();
  await handleDataChanged(deps);
};

export const handleKeyboardActionsClose = (deps) => {
  const { render, store } = deps;
  store.closeKeyboardEditor();
  render();
};
