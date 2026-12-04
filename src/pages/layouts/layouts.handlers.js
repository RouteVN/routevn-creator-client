import { generateId } from "../../internal/id.js";
import { createLayoutEditorPayload } from "../../internal/layoutEditorRoute.js";
import {
  requireProjectResolution,
  scaleLayoutElementsForProjectResolution,
} from "../../internal/projectResolution.js";
import {
  CURRENT_LAYOUT_SCHEMA_VERSION,
  isFragmentLayout,
} from "../../internal/project/layout.js";
import { createCatalogPageHandlers } from "../../internal/ui/resourcePages/catalog/createCatalogPageHandlers.js";
import { appendTagIdToForm } from "../../internal/ui/resourcePages/tags.js";
import { runResourcePageMutation } from "../../internal/ui/resourcePages/resourcePageErrors.js";
import {
  checkResourceDeletable,
  prepareResourceUsage,
  showResourceDeleteBlocked,
} from "../../internal/ui/resourcePages/resourceDeleteUsage.js";
import { createLayoutsFileExplorerHandlers } from "../../internal/ui/fileExplorer.js";
import { formatI18nCopy } from "../../internal/ui/i18nCopy.js";
import {
  getTagsCollection,
  resolveCollectionWithTags,
} from "../../internal/resourceTags.js";
import { LAYOUT_TAG_SCOPE_KEY } from "./layouts.store.js";
import {
  selectInputLayoutTemplateCopy,
  selectLayoutsPageCopy,
} from "./support/layoutsPageCopy.js";
import { createInputLayoutElements } from "./support/inputLayoutTemplate.js";

const selectCopy = (deps = {}) => selectLayoutsPageCopy(deps.i18n);

const syncEditFormValues = ({ deps, values } = {}) => {
  const { editForm } = deps.refs;
  editForm.reset();
  editForm.setValues({ values });
};

const navigateToLayoutEditor = ({ appService, layoutId } = {}) => {
  const currentPayload = appService.getPayload();
  appService.navigate("/project/layout-editor", {
    ...createLayoutEditorPayload({
      payload: currentPayload,
      layoutId,
      resourceType: "layouts",
    }),
  });
};

const normalizeBooleanField = (value) => value === true || value === "true";

const openLayoutEditorWithItem = ({ deps, itemId } = {}) => {
  if (!itemId) {
    return;
  }

  const { appService, store } = deps;
  const layoutItem = store.selectLayoutItemById({ itemId });
  if (!layoutItem || layoutItem.type !== "layout") {
    return;
  }

  navigateToLayoutEditor({ appService, layoutId: itemId });
};

const openEditDialogWithValues = ({ deps, itemId } = {}) => {
  if (!itemId) {
    return;
  }

  const { store, render, refs } = deps;
  const layoutItem = store.selectLayoutItemById({ itemId });
  if (!layoutItem || layoutItem.type !== "layout") {
    return;
  }

  store.setSelectedItemId({ itemId, suppressMobileDetailSheet: true });
  refs.fileExplorer?.selectItem?.({ itemId });
  store.openEditDialog({
    itemId,
    defaultValues: {
      name: layoutItem.name ?? "",
      description: layoutItem.description ?? "",
      tagIds: layoutItem.tagIds ?? [],
      isFragment: isFragmentLayout(layoutItem),
    },
  });
  render();

  syncEditFormValues({
    deps,
    values: {
      name: layoutItem.name ?? "",
      description: layoutItem.description ?? "",
      tagIds: layoutItem.tagIds ?? [],
      isFragment: isFragmentLayout(layoutItem),
    },
  });
};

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
  handleItemClick: handleCatalogLayoutItemClick,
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
  resourceType: "layouts",
  copy: ({ i18n }) => selectLayoutsPageCopy(i18n),
  onEditKey: ({ deps, selectedItemId }) => {
    openEditDialogWithValues({ deps, itemId: selectedItemId });
  },
  selectData: (repositoryState) => {
    const tagsData = getTagsCollection(repositoryState, LAYOUT_TAG_SCOPE_KEY);

    return resolveCollectionWithTags({
      collection: repositoryState?.layouts,
      tagsCollection: tagsData,
      itemType: "layout",
    });
  },
  onProjectStateChanged: ({ deps, repositoryState }) => {
    deps.store.setTagsData({
      tagsData: getTagsCollection(repositoryState, LAYOUT_TAG_SCOPE_KEY),
    });
  },
  createExplorerHandlers: ({ refresh }) =>
    createLayoutsFileExplorerHandlers({
      copy: ({ i18n }) => selectLayoutsPageCopy(i18n),
      refresh,
      showDeleteBlocked: showResourceDeleteBlocked,
    }),
  tagging: {
    scopeKey: LAYOUT_TAG_SCOPE_KEY,
    updateItemTagIds: ({ deps, itemId, tagIds }) =>
      deps.projectService.updateLayoutItem({
        layoutId: itemId,
        data: {
          tagIds,
        },
      }),
    updateItemTagFallbackMessage: ({ deps }) =>
      selectCopy(deps).failedUpdateTags ?? "Failed to update layout tags.",
    appendCreatedTagByMode: ({ deps, mode, tagId }) => {
      if (mode === "add-form") {
        appendTagIdToForm({
          form: deps.refs.layoutForm,
          tagId,
        });
        return;
      }

      if (mode !== "edit-form") {
        return;
      }

      appendTagIdToForm({
        form: deps.refs.editForm,
        tagId,
      });
    },
  },
});

// Layout thumbnails out of date, such as after a text style they use
// changed, are drawn again in the background. Finding where layouts are used
// starts too, ahead of a delete.
export const handleAfterMount = (deps) => {
  const { projectService } = deps;
  handleAfterMountBase(deps);
  void projectService.requestLayoutThumbnails();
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

export const handleFileExplorerSelectionChanged = (deps, payload) => {
  handleCatalogFileExplorerSelectionChanged(deps, payload);
};

export const handleLayoutItemClick = (deps, payload) => {
  handleCatalogLayoutItemClick(deps, payload);
};

export const handleFileExplorerDoubleClick = (deps, payload) => {
  const { itemId, isFolder } = payload._event.detail;
  if (isFolder) {
    return;
  }

  openLayoutEditorWithItem({ deps, itemId });
};

export const handleLayoutItemDoubleClick = (deps, payload) => {
  const { itemId } = payload._event.detail;
  openLayoutEditorWithItem({ deps, itemId });
};

export const handleMobileDetailOpenClick = (deps, payload) => {
  payload?._event?.preventDefault?.();
  payload?._event?.stopPropagation?.();

  const itemId = deps.store.selectSelectedItemId();
  if (!itemId) {
    return;
  }

  handleLayoutItemDoubleClick(deps, {
    _event: {
      detail: {
        itemId,
      },
    },
  });
};

export const handleMobileDetailDuplicateClick = async (deps, payload) => {
  payload?._event?.preventDefault?.();
  payload?._event?.stopPropagation?.();

  const itemId = deps.store.selectSelectedItemId();
  if (!itemId) {
    return;
  }

  await handleItemDuplicate(deps, {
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

export const handleAddLayoutClick = (deps, payload) => {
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

export const handleEditDialogClose = (deps) => {
  const { store, render } = deps;
  store.closeEditDialog();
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

export const handleAddFormAddOptionClick = (deps) => {
  openCreateTagDialogForMode({
    deps,
    mode: "add-form",
  });
};

export const handleEditFormAddOptionClick = (deps) => {
  openCreateTagDialogForMode({
    deps,
    mode: "edit-form",
    itemId: deps.store.selectEditItemId(),
  });
};

const createLayoutElement = (id, data) => ({
  id,
  ...data,
});

const createEmptyLayoutElements = () => ({
  items: {},
  tree: [],
});

// A new Input layout starts with a prompt, an input, and a submit button.
// Other new layouts start empty.
const createNewLayoutElements = ({ deps, layoutType } = {}) => {
  if (layoutType !== "input") {
    return createEmptyLayoutElements();
  }

  const { projectService, i18n } = deps;
  const repositoryState = projectService.getRepositoryState();
  return createInputLayoutElements({
    projectResolution: requireProjectResolution(
      repositoryState.project?.resolution,
      "Project resolution",
    ),
    textStylesData: repositoryState.textStyles,
    copy: selectInputLayoutTemplateCopy(i18n),
  });
};

export const createLayoutTemplate = (layoutType, projectResolution) => {
  if (layoutType === "dialogue-adv") {
    const containerId = generateId();
    const nameTextId = generateId();
    const contentTextId = generateId();

    return scaleLayoutElementsForProjectResolution(
      {
        items: {
          [containerId]: createLayoutElement(containerId, {
            type: "container",
            name: "Dialogue Container",
            x: 35,
            y: 695,
            gapX: 0,
            gapY: 0,
            width: 1850,
            height: 350,
            anchorX: 0,
            anchorY: 0,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
          }),
          [nameTextId]: createLayoutElement(nameTextId, {
            type: "text",
            name: "Character Name",
            x: 40,
            y: 30,
            width: 400,
            height: 40,
            anchorX: 0,
            anchorY: 0,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
            text: "${dialogue.character.name}",
            textStyle: {
              align: "left",
            },
          }),
          [contentTextId]: createLayoutElement(contentTextId, {
            type: "text-revealing-ref-dialogue-content",
            name: "Dialogue Content",
            x: 40,
            y: 110,
            width: 1440,
            anchorX: 0,
            anchorY: 0,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
            text: "${dialogue.content[0].text}",
            textStyle: {
              align: "left",
            },
          }),
        },
        tree: [
          {
            id: containerId,
            children: [
              {
                id: nameTextId,
              },
              {
                id: contentTextId,
              },
            ],
          },
        ],
      },
      projectResolution,
    );
  }

  if (layoutType === "dialogue-nvl" || layoutType === "nvl") {
    const nvlContainerId = generateId();
    const nvlBackgroundId = generateId();
    const nvlLinesId = generateId();
    const lineContainerId = generateId();
    const lineNameTextId = generateId();
    const lineContentTextId = generateId();

    return scaleLayoutElementsForProjectResolution(
      {
        items: {
          [nvlContainerId]: createLayoutElement(nvlContainerId, {
            type: "container",
            name: "NVL Container",
            x: 100,
            y: 80,
            width: 1720,
            height: 920,
            anchorX: 0,
            anchorY: 0,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
          }),
          [nvlBackgroundId]: createLayoutElement(nvlBackgroundId, {
            type: "sprite",
            name: "NVL Background",
            x: 0,
            y: 0,
            width: 1720,
            height: 920,
            anchorX: 0,
            anchorY: 0,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
            imageId: "foPOJMdjT9agVRh68ST1o",
          }),
          [nvlLinesId]: createLayoutElement(nvlLinesId, {
            type: "container",
            name: "NVL Lines",
            x: 40,
            y: 30,
            gapX: 24,
            gapY: 24,
            width: 1640,
            height: 860,
            direction: "vertical",
            anchorToBottom: true,
            anchorX: 0,
            anchorY: 0,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
          }),
          [lineContainerId]: createLayoutElement(lineContainerId, {
            type: "container-ref-dialogue-line",
            name: "Container (Dialogue Line)",
            x: 0,
            y: 0,
            width: 1640,
            height: 0,
            direction: "vertical",
            anchorX: 0,
            anchorY: 0,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
          }),
          [lineNameTextId]: createLayoutElement(lineNameTextId, {
            type: "text-ref-dialogue-line-character-name",
            name: "Text (Line Character Name)",
            $when: "line.characterName",
            x: 0,
            y: 0,
            width: 280,
            height: 40,
            anchorX: 0,
            anchorY: 0,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
            text: "text",
            textStyle: {
              align: "left",
            },
            textStyleId: "qdM8QXbdBoqiPDUHZWheh",
          }),
          [lineContentTextId]: createLayoutElement(lineContentTextId, {
            type: "text-revealing",
            name: "Text (Line Content)",
            x: 0,
            y: 44,
            width: 1640,
            height: 72,
            anchorX: 0,
            anchorY: 0,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
            text: "${line.content[0].text}",
            textStyle: {
              wordWrapWidth: 300,
              align: "left",
            },
            textStyleId: "1TqapkiPUErN434i6YCFW",
            revealEffect: "none",
          }),
        },
        tree: [
          {
            id: nvlContainerId,
            children: [
              {
                id: nvlBackgroundId,
              },
              {
                id: nvlLinesId,
                children: [
                  {
                    id: lineContainerId,
                    children: [
                      {
                        id: lineNameTextId,
                      },
                      {
                        id: lineContentTextId,
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      projectResolution,
    );
  }

  if (layoutType === "history") {
    const historyContainerId = generateId();
    const titleTextId = generateId();
    const closeButtonTextId = generateId();
    const historyScrollContainerId = generateId();
    const historyItemContainerId = generateId();
    const historyCharacterNameId = generateId();
    const historyContentId = generateId();

    return scaleLayoutElementsForProjectResolution(
      {
        items: {
          [historyContainerId]: createLayoutElement(historyContainerId, {
            type: "container",
            name: "History Container",
            x: 0,
            y: 0,
            gapX: 0,
            gapY: 0,
            width: 1920,
            height: 1080,
            anchorX: 0,
            anchorY: 0,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
          }),
          [titleTextId]: createLayoutElement(titleTextId, {
            type: "text",
            name: "History Title",
            x: 960,
            y: 120,
            width: 720,
            height: 64,
            anchorX: 0.5,
            anchorY: 0.5,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
            text: "Dialogue History",
            textStyle: {
              align: "center",
            },
          }),
          [historyScrollContainerId]: createLayoutElement(
            historyScrollContainerId,
            {
              type: "container",
              name: "History Scroll Container",
              x: 490,
              y: 220,
              width: 940,
              height: 560,
              direction: "vertical",
              gapX: 15,
              gapY: 15,
              scroll: true,
              anchorX: 0,
              anchorY: 0,
              scaleX: 1,
              scaleY: 1,
              rotation: 0,
            },
          ),
          [historyItemContainerId]: createLayoutElement(
            historyItemContainerId,
            {
              type: "container-ref-history-line",
              name: "Container (History Item)",
              x: 0,
              y: 0,
              width: 920,
              gapX: 5,
              gapY: 5,
              direction: "vertical",
              anchorX: 0,
              anchorY: 0,
              scaleX: 1,
              scaleY: 1,
              rotation: 0,
            },
          ),
          [historyCharacterNameId]: createLayoutElement(
            historyCharacterNameId,
            {
              type: "text-ref-history-line-character-name",
              name: "Text (History Character Name)",
              $when: "item.characterName",
              x: 0,
              y: 0,
              width: 920,
              height: 40,
              anchorX: 0,
              anchorY: 0,
              scaleX: 1,
              scaleY: 1,
              rotation: 0,
              text: "text",
              textStyle: {
                align: "left",
              },
            },
          ),
          [historyContentId]: createLayoutElement(historyContentId, {
            type: "text-ref-history-line-content",
            name: "Text (History Line Content)",
            x: 0,
            y: 0,
            width: 920,
            height: 72,
            anchorX: 0,
            anchorY: 0,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
            text: "text",
            textStyle: {
              align: "left",
            },
          }),
          [closeButtonTextId]: createLayoutElement(closeButtonTextId, {
            type: "text",
            name: "Close Button Text",
            x: 960,
            y: 855,
            width: 120,
            height: 40,
            anchorX: 0.5,
            anchorY: 0.5,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
            text: "Close",
            textStyle: {
              align: "center",
            },
            click: {
              payload: {
                actions: {
                  popOverlay: {},
                },
              },
            },
          }),
        },
        tree: [
          {
            id: historyContainerId,
            children: [
              {
                id: titleTextId,
              },
              {
                id: historyScrollContainerId,
                children: [
                  {
                    id: historyItemContainerId,
                    children: [
                      {
                        id: historyCharacterNameId,
                      },
                      {
                        id: historyContentId,
                      },
                    ],
                  },
                ],
              },
              {
                id: closeButtonTextId,
              },
            ],
          },
        ],
      },
      projectResolution,
    );
  }

  if (layoutType === "choice") {
    const choicesContainerId = generateId();
    const choiceItemContainerId = generateId();
    const choiceTextId = generateId();
    const choiceBackgroundId = generateId();

    return scaleLayoutElementsForProjectResolution(
      {
        items: {
          [choicesContainerId]: createLayoutElement(choicesContainerId, {
            type: "container",
            name: "Choices Container",
            x: 64,
            y: 300,
            width: 0,
            height: 0,
            anchorX: 0,
            anchorY: 0,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
            direction: "vertical",
            gapX: 36,
            gapY: 36,
          }),
          [choiceItemContainerId]: createLayoutElement(choiceItemContainerId, {
            type: "container-ref-choice-item",
            name: "Container (Repeated Choice Item)",
            x: 0,
            y: 0,
            anchorX: 0,
            anchorY: 0,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
            hover: {
              inheritToChildren: true,
            },
            click: {
              inheritToChildren: true,
            },
            rightClick: {
              inheritToChildren: true,
            },
          }),
          [choiceTextId]: createLayoutElement(choiceTextId, {
            type: "text-ref-choice-item-content",
            name: "Text (Choice Content)",
            x: 960,
            y: 10,
            anchorX: 0.5,
            anchorY: 0,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
            text: "text",
            textStyle: {
              align: "center",
            },
            textStyleId: "WkzTF7gNhJSnG4MnZTh2U",
          }),
          [choiceBackgroundId]: createLayoutElement(choiceBackgroundId, {
            type: "sprite",
            name: "Choice Background",
            x: 0,
            y: 0,
            width: 1800,
            height: 80,
            anchorX: 0,
            anchorY: 0,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
            imageId: "cdCXiw7A7zJxawo4iMwNS",
            hoverImageId: "KFdkZTWLURDHTkVV2dGEp",
          }),
        },
        tree: [
          {
            id: choicesContainerId,
            children: [
              {
                id: choiceItemContainerId,
                children: [
                  {
                    id: choiceBackgroundId,
                  },
                  {
                    id: choiceTextId,
                  },
                ],
              },
            ],
          },
        ],
      },
      projectResolution,
    );
  }

  if (layoutType === "confirmDialog") {
    const rootId = generateId();
    const textId = generateId();
    const confirmOkContainerId = generateId();
    const confirmOkTextId = generateId();
    const confirmCancelContainerId = generateId();
    const confirmCancelTextId = generateId();
    const spriteId = generateId();

    return scaleLayoutElementsForProjectResolution(
      {
        items: {
          [rootId]: createLayoutElement(rootId, {
            type: "container",
            name: "Root",
            x: -1,
            y: 0,
            gapX: 0,
            gapY: 0,
            width: 1920,
            height: 1080,
            anchorX: 0,
            anchorY: 0,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
          }),
          [textId]: createLayoutElement(textId, {
            type: "text",
            name: "Text",
            x: 960,
            y: 400,
            width: 560,
            anchorX: 0.5,
            anchorY: 0,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
            text: "Are you sure to go back to title page?",
            textStyle: {
              align: "center",
            },
            textStyleId: "AZb6o5taVeKePPowGTqqr",
          }),
          [confirmOkContainerId]: createLayoutElement(confirmOkContainerId, {
            type: "container-ref-confirm-dialog-ok",
            name: "Container (Confirm OK)",
            x: 800,
            y: 540,
            anchorX: 0.5,
            anchorY: 0,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
            width: 0,
            height: 0,
          }),
          [confirmOkTextId]: createLayoutElement(confirmOkTextId, {
            type: "text",
            name: "Text",
            x: 0,
            y: 0,
            anchorX: 0,
            anchorY: 0,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
            text: "Yes",
            textStyle: {
              align: "left",
            },
            textStyleId: "WkzTF7gNhJSnG4MnZTh2U",
            hoverTextStyleId: "6wXcAmc_SmJHzMIeKp--Z",
          }),
          [confirmCancelContainerId]: createLayoutElement(
            confirmCancelContainerId,
            {
              type: "container-ref-confirm-dialog-cancel",
              name: "Container (Confirm Cancel)",
              x: 1120,
              y: 540,
              anchorX: 0.5,
              anchorY: 0,
              scaleX: 1,
              scaleY: 1,
              rotation: 0,
              width: 0,
              height: 0,
            },
          ),
          [confirmCancelTextId]: createLayoutElement(confirmCancelTextId, {
            type: "text",
            name: "Text",
            x: 0,
            y: 0,
            anchorX: 0,
            anchorY: 0,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
            text: "No",
            textStyle: {
              align: "left",
            },
            textStyleId: "WkzTF7gNhJSnG4MnZTh2U",
            hoverTextStyleId: "6wXcAmc_SmJHzMIeKp--Z",
          }),
          [spriteId]: createLayoutElement(spriteId, {
            type: "sprite",
            name: "Sprite",
            x: 960,
            y: 336,
            anchorX: 0.5,
            anchorY: 0,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
            width: 840,
            height: 320,
            imageId: "QO_Ou5DAengpMP4_WnMBy",
          }),
        },
        tree: [
          {
            id: rootId,
            children: [
              {
                id: spriteId,
                children: [],
              },
              {
                id: textId,
                children: [],
              },
              {
                id: confirmOkContainerId,
                children: [
                  {
                    id: confirmOkTextId,
                    children: [],
                  },
                ],
              },
              {
                id: confirmCancelContainerId,
                children: [
                  {
                    id: confirmCancelTextId,
                    children: [],
                  },
                ],
              },
            ],
          },
        ],
      },
      projectResolution,
    );
  }

  if (layoutType === "input") {
    return createEmptyLayoutElements();
  }

  if (layoutType === "general" || layoutType === "save-load") {
    const rootId = generateId();
    const textId = generateId();

    return scaleLayoutElementsForProjectResolution(
      {
        items: {
          [rootId]: createLayoutElement(rootId, {
            type: "container",
            name: "Root",
            x: 0,
            y: 0,
            gapX: 0,
            gapY: 0,
            width: 1920,
            height: 1080,
            anchorX: 0,
            anchorY: 0,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
          }),
          [textId]: createLayoutElement(textId, {
            type: "text",
            name: "Placeholder Text",
            x: 960,
            y: 540,
            width: 800,
            height: 100,
            anchorX: 0.5,
            anchorY: 0.5,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
            text: "The most flexible layout, you can put anything here.",
            textStyle: {
              align: "center",
            },
          }),
        },
        tree: [
          {
            id: rootId,
            children: [
              {
                id: textId,
              },
            ],
          },
        ],
      },
      projectResolution,
    );
  }

  return {
    items: {},
    tree: [],
  };
};

const protectedLayoutTypeLabels = {
  "dialogue-adv": "Dialogue ADV",
  "dialogue-nvl": "Dialogue NVL",
  choice: "Choice",
};

const getProtectedLayoutTypeLabel = (layoutType, copy = {}) => {
  if (layoutType === "dialogue-adv") {
    return copy.layoutTypeDialogueAdv ?? protectedLayoutTypeLabels[layoutType];
  }

  if (layoutType === "dialogue-nvl") {
    return copy.layoutTypeDialogueNvl ?? protectedLayoutTypeLabels[layoutType];
  }

  if (layoutType === "choice") {
    return copy.layoutTypeChoice ?? protectedLayoutTypeLabels[layoutType];
  }

  return protectedLayoutTypeLabels[layoutType] ?? layoutType ?? "";
};

const canDeleteLayoutItem = (layouts, itemId) => {
  const items = Object.values(layouts?.items || {});
  const item = layouts?.items?.[itemId];
  const layoutType = item?.layoutType;

  if (!protectedLayoutTypeLabels[layoutType]) {
    return true;
  }

  const matchingCount = items.filter(
    (layout) => layout?.layoutType === layoutType,
  ).length;

  return matchingCount > 1;
};

export const handleLayoutFormActionClick = async (deps, payload) => {
  const { store, projectService, appService } = deps;
  const copy = selectCopy(deps);
  const { actionId, values } = payload._event.detail;
  if (actionId !== "submit") {
    return;
  }

  const name = values?.name?.trim();
  if (!name) {
    appService.showAlert({
      message: copy.nameRequired ?? "Please enter a layout name",
      title: copy.warningTitle ?? "Warning",
    });
    return;
  }

  const layoutType = values?.layoutType;
  if (!layoutType) {
    appService.showAlert({
      message: copy.layoutTypeRequired ?? "Please select a layout type",
      title: copy.warningTitle ?? "Warning",
    });
    return;
  }
  const isFragment = normalizeBooleanField(values?.isFragment);
  const description = values?.description ?? "";

  const layoutId = generateId();
  const createAttempt = await runResourcePageMutation({
    appService,
    fallbackMessage: copy.failedCreateLayout ?? "Failed to create layout.",
    action: () =>
      projectService.createLayoutItem({
        layoutId,
        name,
        layoutType,
        data: {
          description,
          tagIds: Array.isArray(values?.tagIds) ? values.tagIds : [],
          isFragment,
          layoutSchemaVersion: CURRENT_LAYOUT_SCHEMA_VERSION,
        },
        elements: createNewLayoutElements({ deps, layoutType }),
        parentId: store.selectTargetGroupId(),
        position: "last",
      }),
  });

  if (!createAttempt.ok) {
    return;
  }

  store.closeAddDialog();
  await handleDataChanged(deps);
  void projectService.requestLayoutThumbnails({ layoutIds: [layoutId] });
};

export const handleEditFormActionClick = async (deps, payload) => {
  const { store, projectService, appService, render } = deps;
  const copy = selectCopy(deps);
  const { actionId, values } = payload._event.detail;
  if (actionId !== "submit") {
    return;
  }

  const name = values?.name?.trim();
  if (!name) {
    appService.showAlert({
      message: copy.nameRequired ?? "Please enter a layout name",
      title: copy.warningTitle ?? "Warning",
    });
    return;
  }

  const editItemId = store.selectEditItemId();
  if (!editItemId) {
    store.closeEditDialog();
    render();
    return;
  }

  const updateAttempt = await runResourcePageMutation({
    appService,
    fallbackMessage: copy.failedUpdateLayout ?? "Failed to update layout.",
    action: () =>
      projectService.updateLayoutItem({
        layoutId: editItemId,
        data: {
          name,
          description: values?.description ?? "",
          tagIds: Array.isArray(values?.tagIds) ? values.tagIds : [],
          isFragment: normalizeBooleanField(values?.isFragment),
        },
      }),
  });
  if (!updateAttempt.ok) {
    return;
  }

  store.closeEditDialog();
  await handleDataChanged(deps);
};

export const handleOpenLayoutEditorClick = (deps, payload) => {
  const { appService } = deps;
  const layoutId = payload._event.currentTarget?.dataset?.layoutId;
  if (!layoutId) {
    return;
  }

  navigateToLayoutEditor({ appService, layoutId });
};

// A layout that something uses is not deleted. The dialog lists where it is
// used instead. The last layout of a type the game needs is kept too.
export const handleItemDelete = async (deps, payload) => {
  const { projectService, appService, render } = deps;
  const copy = selectCopy(deps);
  const { itemId } = payload._event.detail;

  const canDelete = await checkResourceDeletable(deps, {
    resourceType: "layouts",
    itemId,
    copy,
  });
  if (!canDelete) {
    return;
  }

  const state = projectService.getState();
  const layoutType = state.layouts?.items?.[itemId]?.layoutType;
  if (!canDeleteLayoutItem(state.layouts, itemId)) {
    const layoutTypeLabel = getProtectedLayoutTypeLabel(layoutType, copy);
    appService.showAlert({
      message: formatI18nCopy(
        copy.protectedLayoutDeleteMessage ??
          "Cannot delete the last {layoutType} layout. At least one {layoutType} layout must remain.",
        {
          layoutType: layoutTypeLabel,
        },
      ),
    });
    render();
    return;
  }

  await projectService.deleteLayoutItem({ layoutIds: [itemId] });
  await handleDataChanged(deps);
};

export const handleItemDuplicate = async (deps, payload) => {
  const { appService, projectService } = deps;
  const copy = selectCopy(deps);
  const { itemId } = payload._event.detail;
  if (!itemId) {
    return;
  }

  const duplicateAttempt = await runResourcePageMutation({
    appService,
    fallbackMessage:
      copy.failedDuplicateLayout ?? "Failed to duplicate layout.",
    action: () =>
      projectService.duplicateLayoutItem({
        layoutId: itemId,
      }),
  });
  if (!duplicateAttempt.ok) {
    return;
  }

  await handleDataChanged(deps, {
    selectedItemId: duplicateAttempt.result,
  });
};

export const handleBlockedDeleteDialogClose = (deps) => {
  const { store, render } = deps;

  store.closeBlockedDeleteDialog();
  render();
};
