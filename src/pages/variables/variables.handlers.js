import { generateId } from "../../internal/id.js";
import {
  getTagsCollection,
  resolveCollectionWithTags,
} from "../../internal/resourceTags.js";
import { createVariablesFileExplorerHandlers } from "../../internal/ui/fileExplorer.js";
import { createFileExplorerKeyboardScopeHandlers } from "../../internal/ui/fileExplorerKeyboardScope.js";
import { createProjectStateStream } from "../../deps/services/shared/projectStateStream.js";
import { runResourcePageMutation } from "../../internal/ui/resourcePages/resourcePageErrors.js";
import {
  checkResourceDeletable,
  prepareResourceUsage,
  showResourceDeleteBlocked,
} from "../../internal/ui/resourcePages/resourceDeleteUsage.js";
import { normalizeVariableEnumValues } from "../../internal/variableEnums.js";
import { createResourcePageTagHandlers } from "../../internal/ui/resourcePages/tags.js";
import {
  closeMobileResourceFileExplorerAfterSelection,
  handleMobileResourceDetailSheetClose,
  handleMobileResourceFileExplorerClose,
  handleMobileResourceFileExplorerOpen,
  mountMobileResourceWindowLayout,
  shouldSuppressMobileDetailSheetForFileExplorerSelection,
  syncMobileResourcePageUiConfig,
} from "../../internal/ui/resourcePages/mobileResourcePage.js";
import { VARIABLE_TAG_SCOPE_KEY } from "./variables.store.js";
import { selectVariablesPageCopy } from "./support/variablesPageCopy.js";
import { clearResourcePageSelection } from "../../internal/ui/resourcePages/resourceViewBackground.js";
import { tap } from "rxjs";
import { resolveComputedVariables } from "route-engine-js";
import { getRuntimeFieldItems } from "../../internal/runtimeFields.js";
import { toExecutableComputed } from "../../internal/computedExamples.js";

const EMPTY_TREE = { tree: [], items: {} };
const selectCopy = (deps = {}) => selectVariablesPageCopy(deps.i18n);

const normalizeOptionalTagIds = (tagIds) => {
  if (!Array.isArray(tagIds) || tagIds.length === 0) {
    return undefined;
  }

  return tagIds;
};

const resolveStoredVariableDefault = ({ variableType, defaultValue } = {}) => {
  if (
    variableType === "number" &&
    (defaultValue === undefined || defaultValue === "")
  ) {
    return 0;
  }

  return defaultValue ?? "";
};

const createVariableResourceData = ({
  name,
  description = "",
  scope = "device",
  variableType = "string",
  defaultValue,
  isEnum = false,
  enumValues = [],
  tagIds,
  computed,
} = {}) => {
  const enumEnabled = variableType === "string" && isEnum === true;
  const data = {
    name,
    description,
    type: "variable",
    variableType,
  };
  if (computed !== undefined) {
    data.computed = structuredClone(computed);
  } else {
    const storedDefault = resolveStoredVariableDefault({
      variableType,
      defaultValue,
    });
    data.scope = scope;
    data.default = storedDefault;
    data.value = storedDefault;
  }
  const normalizedTagIds = normalizeOptionalTagIds(tagIds);

  if (computed === undefined && variableType === "string") {
    data.isEnum = enumEnabled;
    data.enumValues = enumEnabled
      ? normalizeVariableEnumValues(enumValues)
      : [];
  }

  if (normalizedTagIds !== undefined) {
    data.tagIds = normalizedTagIds;
  }

  return data;
};

const toEngineVariableConfig = (item = {}) => {
  const config = {
    type: item.variableType,
    scope: item.computed === undefined ? item.scope : "context",
  };
  if (item.computed !== undefined) {
    config.computed = toExecutableComputed(item.computed);
  } else {
    config.default = structuredClone(item.default);
  }
  return config;
};

const validateComputedCandidate = ({
  repositoryState,
  variableId,
  data,
} = {}) => {
  if (data.computed === undefined) {
    return;
  }
  const variableItems = repositoryState?.variables?.items ?? {};
  const variableConfigs = Object.fromEntries(
    Object.entries(variableItems)
      .filter(([, item]) => item.type === "variable")
      .map(([id, item]) => [id, toEngineVariableConfig(item)]),
  );
  variableConfigs[variableId] = toEngineVariableConfig(data);
  const variables = Object.fromEntries(
    Object.entries(variableItems)
      .filter(
        ([id, item]) =>
          id !== variableId &&
          item.type === "variable" &&
          item.computed === undefined,
      )
      .map(([id, item]) => [id, structuredClone(item.value ?? item.default)]),
  );
  const runtime = Object.fromEntries(
    Object.entries(getRuntimeFieldItems()).map(([id, item]) => [
      id,
      structuredClone(item.default),
    ]),
  );
  resolveComputedVariables({ variableConfigs, variables, runtime });
};

const isValidVariableParentFolder = ({ repositoryState, groupId } = {}) => {
  return repositoryState?.variables?.items?.[groupId]?.type === "folder";
};

const getVariablesData = ({ repositoryState } = {}) => {
  const tagsData = getTagsCollection(repositoryState, VARIABLE_TAG_SCOPE_KEY);

  return {
    tagsData,
    variablesData: resolveCollectionWithTags({
      collection: repositoryState?.variables ?? EMPTY_TREE,
      tagsCollection: tagsData,
      itemType: "variable",
    }),
  };
};

const resolveDetailItemId = (detail = {}) => {
  return detail.itemId ?? detail.id ?? detail.item?.id ?? "";
};

const syncVariablesData = ({ store, repositoryState } = {}) => {
  const { tagsData, variablesData } = getVariablesData({ repositoryState });
  store.setTagsData({ tagsData });
  store.setItems({
    variablesData,
  });
};

export const handleBeforeMount = (deps) => {
  const { projectService, store, render } = deps;
  syncMobileResourcePageUiConfig(deps);
  const subscription = createProjectStateStream({ projectService })
    .pipe(
      tap(({ repositoryState }) => {
        syncVariablesData({ store, repositoryState });
        render();
      }),
    )
    .subscribe();
  const cleanupWindowLayout = mountMobileResourceWindowLayout(deps);

  return () => {
    subscription.unsubscribe();
    cleanupWindowLayout?.();
  };
};

export const handleAfterMount = (deps) => {
  focusFileExplorerKeyboardScope(deps);
  prepareResourceUsage(deps);
};

const refreshVariablesData = async (deps, { selectedItemId } = {}) => {
  const { store, render, projectService, refs } = deps;
  syncVariablesData({
    store,
    repositoryState: projectService.getState(),
  });
  if (selectedItemId !== undefined) {
    const item = store.selectVariableTreeItemById({ itemId: selectedItemId });
    if (item?.type === "folder") {
      store.setSelectedFolderId({ folderId: selectedItemId });
    } else {
      store.setSelectedFolderId({ folderId: undefined });
      store.setSelectedItemId({ itemId: item ? selectedItemId : undefined });
    }
  }
  render();

  if (selectedItemId) {
    refs?.fileexplorer?.selectItem?.({ itemId: selectedItemId });
  }
};

const {
  handleFileExplorerAction: handleVariablesFileExplorerAction,
  handleFileExplorerTargetChanged,
} = createVariablesFileExplorerHandlers({
  refresh: refreshVariablesData,
  copy: selectCopy,
  showDeleteBlocked: showResourceDeleteBlocked,
});
const {
  focusKeyboardScope: focusFileExplorerKeyboardScope,
  handleKeyboardScopeClick: handleFileExplorerKeyboardScopeClick,
  handleKeyboardScopeKeyDown: handleFileExplorerKeyboardScopeKeyDown,
} = createFileExplorerKeyboardScopeHandlers({
  fileExplorerRefName: "fileexplorer",
  onEditKey: ({ deps, selectedItemId, selectedExplorerItem }) => {
    if (selectedExplorerItem?.isFolder) {
      openFolderNameDialogWithValues({ deps, folderId: selectedItemId });
      return;
    }

    openVariableEditDialog({ deps, itemId: selectedItemId });
  },
  resolveSelectedItemId: ({ deps, selectedExplorerItem }) =>
    selectedExplorerItem?.isFolder
      ? undefined
      : (selectedExplorerItem?.itemId ?? deps.store.selectSelectedItemId()),
});

const {
  openCreateTagDialogForMode,
  handleCreateTagDialogClose,
  handleTagFilterChange,
  handleDetailTagAddOptionClick,
  handleDetailTagDraftValueChange,
  handleDetailTagOpenChange,
  handleDetailTagValueChange,
  handleCreateTagFormAction,
} = createResourcePageTagHandlers({
  resolveScopeKey: () => VARIABLE_TAG_SCOPE_KEY,
  updateItemTagIds: ({ deps, itemId, tagIds }) =>
    deps.projectService.updateVariable({
      variableId: itemId,
      data: {
        tagIds,
      },
    }),
  refreshAfterItemTagUpdate: ({ deps }) => refreshVariablesData(deps),
  getSelectedItemTagIds: ({ deps }) =>
    deps.store.selectSelectedItem()?.tagIds ?? [],
  appendCreatedTagByMode: ({ deps, mode, tagId }) => {
    if (mode !== "form") {
      return;
    }

    deps.refs.groupview?.appendTagIdToForm?.({ tagId });
  },
  updateItemTagFallbackMessage: ({ deps }) =>
    selectCopy(deps).failedUpdateTags ?? "Failed to update variable tags.",
  copy: selectCopy,
});

const openVariableEditDialog = ({ deps, itemId } = {}) => {
  const { refs, store, render } = deps;
  if (!itemId) {
    return;
  }

  refs.fileexplorer?.selectItem?.({ itemId });
  store.setSelectedItemId({ itemId, suppressMobileDetailSheet: true });
  render();
  refs.groupview?.openEditDialog?.({ itemId });
};

const openFolderNameDialogWithValues = ({ deps, folderId } = {}) => {
  const { refs, render, store } = deps;
  if (!folderId) {
    return;
  }

  const folder = store.selectFolderById({ folderId });
  if (!folder) {
    return;
  }

  const values = {
    name: folder.name ?? "",
    description: folder.description ?? "",
  };

  store.setSelectedFolderId({ folderId });
  refs.fileexplorer?.selectItem?.({ itemId: folderId });
  store.openFolderNameDialog({
    folderId,
    defaultValues: values,
  });
  render();
  refs.folderNameForm?.reset?.();
  refs.folderNameForm?.setValues?.({ values });
};

export const handleFileExplorerAction = async (deps, payload) => {
  const detail = payload?._event?.detail ?? {};
  const action = (detail.item || detail)?.value;

  if (action === "edit-item") {
    openVariableEditDialog({
      deps,
      itemId: detail.itemId,
    });
    return;
  }

  await handleVariablesFileExplorerAction(deps, payload);
};

export {
  handleFileExplorerTargetChanged,
  handleFileExplorerKeyboardScopeClick,
  handleFileExplorerKeyboardScopeKeyDown,
  handleMobileResourceFileExplorerOpen as handleMobileFileExplorerOpen,
  handleMobileResourceFileExplorerClose as handleMobileFileExplorerClose,
  handleMobileResourceDetailSheetClose as handleMobileDetailSheetClose,
  handleCreateTagDialogClose,
  handleTagFilterChange,
  handleDetailTagAddOptionClick,
  handleDetailTagDraftValueChange,
  handleDetailTagOpenChange,
  handleDetailTagValueChange,
  handleCreateTagFormAction,
};

export const handleDataChanged = refreshVariablesData;

export const handleFileExplorerSelectionChanged = (deps, payload) => {
  const { store, render } = deps;
  const detail = payload?._event?.detail ?? {};
  const itemId = resolveDetailItemId(detail);
  const isFolder =
    detail.isFolder === true ||
    detail.item?.type === "folder" ||
    detail.itemType === "folder";

  if (isFolder) {
    store.setSelectedFolderId({ folderId: itemId });
    render();
    focusFileExplorerKeyboardScope(deps);
    return;
  }

  if (!itemId) {
    store.setSelectedFolderId({ folderId: undefined });
    store.setSelectedItemId({ itemId: undefined });
    render();
    focusFileExplorerKeyboardScope(deps);
    return;
  }

  store.setSelectedFolderId({ folderId: undefined });
  const selectionPayload = { itemId };
  if (shouldSuppressMobileDetailSheetForFileExplorerSelection(deps)) {
    selectionPayload.suppressMobileDetailSheet = true;
  }
  store.setSelectedItemId(selectionPayload);
  closeMobileResourceFileExplorerAfterSelection(deps);
  render();
  focusFileExplorerKeyboardScope(deps);
};

export const handleFileExplorerDoubleClick = (deps, payload) => {
  const detail = payload?._event?.detail ?? {};
  const itemId = resolveDetailItemId(detail);
  const isFolder =
    detail.isFolder === true ||
    detail.item?.type === "folder" ||
    detail.itemType === "folder";

  if (isFolder || !itemId) {
    return;
  }

  openVariableEditDialog({ deps, itemId });
};

export const handleVariableItemClick = (deps, payload) => {
  const { store, render, refs } = deps;
  const detail = payload?._event?.detail ?? {};
  const itemId = resolveDetailItemId(detail);
  if (!itemId) {
    return;
  }

  const { fileexplorer } = refs;
  fileexplorer?.selectItem?.({ itemId });
  store.setSelectedFolderId({ folderId: undefined });
  const selectionPayload = { itemId };
  if (detail.suppressMobileDetailSheet === true) {
    selectionPayload.suppressMobileDetailSheet = true;
  }
  store.setSelectedItemId(selectionPayload);
  render();
};

export const handleResourceViewBackgroundClick = (deps) => {
  clearResourcePageSelection(deps, {
    fileExplorerRefName: "fileexplorer",
  });
};

export const handleDetailHeaderClick = (deps) => {
  const { store } = deps;
  const itemId = store.selectSelectedItemId();
  if (!itemId) {
    openFolderNameDialogWithValues({
      deps,
      folderId: store.selectSelectedFolderId(),
    });
    return;
  }

  openVariableEditDialog({ deps, itemId });
};

export const handleMobileDetailDeleteClick = async (deps, payload) => {
  payload?._event?.preventDefault?.();
  payload?._event?.stopPropagation?.();

  const itemId = deps.store.selectSelectedItemId();
  if (!itemId) {
    return;
  }

  await handleVariableDelete(deps, {
    _event: {
      detail: {
        itemId,
      },
    },
  });
};

export const handleFolderNameDialogClose = (deps) => {
  const { store, render } = deps;
  store.closeFolderNameDialog();
  render();
};

export const handleFolderNameFormAction = async (deps, payload) => {
  const { appService, store, render } = deps;
  const copy = selectCopy(deps);
  const { actionId, values } = payload._event.detail;
  if (actionId !== "submit") {
    return;
  }

  const name = values?.name?.trim();
  const description = values?.description?.trim() ?? "";
  if (!name) {
    appService.showAlert({
      message: copy.folderNameRequired ?? "Folder name is required.",
      title: copy.warningTitle ?? "Warning",
    });
    return;
  }

  const folderId = store.selectFolderNameDialogItemId();
  if (!folderId) {
    store.closeFolderNameDialog();
    render();
    return;
  }

  await handleFileExplorerAction(deps, {
    _event: {
      detail: {
        value: "rename-item-confirmed",
        itemId: folderId,
        newName: name,
        description,
      },
    },
  });
  store.closeFolderNameDialog();
  render();
};

export const handleVariableFormAddOptionClick = (deps, payload) => {
  const detail = payload?._event?.detail ?? {};
  const fieldName = detail.fieldName ?? detail.name;
  if (fieldName !== "tagIds") {
    return;
  }

  openCreateTagDialogForMode({
    deps,
    mode: "form",
  });
};

export const handleVariableCreated = async (deps, payload) => {
  const { appService, projectService, refs } = deps;
  const copy = selectCopy(deps);
  const detail = payload._event.detail;
  const {
    groupId,
    name,
    description,
    tagIds,
    scope,
    variableType,
    isEnum,
    enumValues,
    default: defaultValue,
    computed,
  } = detail;

  if (
    !isValidVariableParentFolder({
      repositoryState: projectService.getRepositoryState(),
      groupId,
    })
  ) {
    appService.showAlert({
      message:
        copy.selectFolderBeforeAddingVariable ??
        "Select a folder before adding a variable.",
      title: copy.warningTitle ?? "Warning",
    });
    await refreshVariablesData(deps);
    return;
  }

  const variableId = generateId();
  const data = createVariableResourceData({
    name,
    description,
    tagIds,
    scope,
    variableType,
    isEnum,
    enumValues,
    defaultValue,
    computed,
  });
  try {
    validateComputedCandidate({
      repositoryState: projectService.getRepositoryState(),
      variableId,
      data,
    });
  } catch {
    appService.showAlert({
      message:
        copy.computedFormulaInvalid ??
        "The computed formula is invalid. Review it and try again.",
      title: copy.warningTitle ?? "Warning",
    });
    return;
  }

  const createAttempt = await runResourcePageMutation({
    appService,
    fallbackMessage: copy.failedCreateVariable ?? "Failed to create variable.",
    title: copy.errorTitle ?? "Error",
    action: () =>
      projectService.createVariable({
        variableId,
        data,
        parentId: groupId,
        position: "last",
      }),
  });

  if (!createAttempt.ok) {
    return;
  }

  refs.groupview.closeDialog();
  await refreshVariablesData(deps);
};

export const handleVariableUpdated = async (deps, payload) => {
  const { appService, store, projectService, refs } = deps;
  const copy = selectCopy(deps);
  const detail = payload._event.detail;
  const {
    itemId,
    name,
    description,
    tagIds,
    scope,
    variableType,
    isEnum,
    enumValues,
    default: defaultValue,
    computed,
  } = detail;

  if (!itemId) {
    return;
  }
  const selectedItem = store.selectSelectedItem();
  const nextVariableType = variableType ?? selectedItem?.variableType;
  const data = {
    name,
    description: description ?? "",
  };
  if (computed !== undefined) {
    data.computed = structuredClone(computed);
  } else {
    const storedDefault = resolveStoredVariableDefault({
      variableType: nextVariableType,
      defaultValue,
    });
    data.scope = scope;
    data.default = storedDefault;
    data.value = storedDefault;
  }

  if (computed === undefined && nextVariableType === "string") {
    data.isEnum = isEnum === true;
    data.enumValues =
      isEnum === true ? normalizeVariableEnumValues(enumValues) : [];
  }

  // An empty list removes every tag.
  data.tagIds = Array.isArray(tagIds) ? tagIds : [];

  if (computed !== undefined) {
    try {
      validateComputedCandidate({
        repositoryState: projectService.getRepositoryState(),
        variableId: itemId,
        data: {
          ...selectedItem,
          ...data,
          variableType: nextVariableType,
        },
      });
    } catch {
      appService.showAlert({
        message:
          copy.computedFormulaInvalid ??
          "The computed formula is invalid. Review it and try again.",
        title: copy.warningTitle ?? "Warning",
      });
      return;
    }
  }

  const updateAttempt = await runResourcePageMutation({
    appService,
    fallbackMessage: copy.failedUpdateVariable ?? "Failed to update variable.",
    title: copy.errorTitle ?? "Error",
    action: () =>
      projectService.updateVariable({
        variableId: itemId,
        data,
      }),
  });

  if (!updateAttempt.ok) {
    return;
  }

  refs.groupview.closeDialog();
  store.setSelectedItemId({ itemId });

  await refreshVariablesData(deps);
};

// The table's Delete menu item and the mobile detail sheet delete here. A
// variable that something uses, such as a scene, a computed variable or a
// character's name, is not deleted: the dialog lists where it is used.
export const handleVariableDelete = async (deps, payload) => {
  const { store, projectService } = deps;
  const copy = selectCopy(deps);
  const { itemId } = payload._event.detail;
  const canDelete = await checkResourceDeletable(deps, {
    resourceType: "variables",
    itemId,
    copy,
  });
  if (!canDelete) {
    return;
  }

  await projectService.deleteVariables({
    variableIds: [itemId],
  });

  if (store.selectSelectedItemId() === itemId) {
    store.setSelectedItemId({ itemId: undefined });
  }

  await refreshVariablesData(deps);
};

export const handleBlockedDeleteDialogClose = (deps) => {
  const { store, render } = deps;

  store.closeBlockedDeleteDialog();
  render();
};
