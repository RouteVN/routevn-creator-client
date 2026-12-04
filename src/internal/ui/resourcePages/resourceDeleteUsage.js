import { runResourcePageMutation } from "./resourcePageErrors.js";

// A resource that something uses cannot be deleted. Asking to delete it, or a
// folder that holds it, opens a dialog that lists where it is used. The page
// store keeps which item or folder that dialog is for, with these pieces.

export const createBlockedDeleteState = () => ({
  blockedDeleteItemId: undefined,
  blockedDeleteFolderId: undefined,
});

export const openBlockedDeleteDialog = ({ state }, { itemId } = {}) => {
  state.blockedDeleteItemId = itemId;
};

export const openBlockedFolderDeleteDialog = ({ state }, { folderId } = {}) => {
  state.blockedDeleteFolderId = folderId;
};

export const closeBlockedDeleteDialog = ({ state }) => {
  state.blockedDeleteItemId = undefined;
  state.blockedDeleteFolderId = undefined;
};

// The dialog's item or folder with its name, for the page's view. `items`
// holds the collection's items and folders.
export const selectBlockedDeleteViewData = ({ state, items = {} }) => ({
  blockedDeleteItemId: state.blockedDeleteItemId,
  blockedDeleteItemName: items[state.blockedDeleteItemId]?.name ?? "",
  blockedDeleteFolderId: state.blockedDeleteFolderId,
  blockedDeleteFolderName: items[state.blockedDeleteFolderId]?.name ?? "",
});

// The detail panel field that lists where the selected resource is used. The
// slotted list shows its own heading.
export const RESOURCE_USAGE_DETAIL_FIELD = Object.freeze({
  type: "slot",
  slot: "resource-usage",
  label: "",
});

// Opens the dialog that lists where an item, or the used items in a folder,
// are used. The file explorer calls it when its delete check finds a use.
export const showResourceDeleteBlocked = ({ deps, itemId, isFolder }) => {
  const { store, render } = deps;

  if (isFolder) {
    store.openBlockedFolderDeleteDialog({ folderId: itemId });
  } else {
    store.openBlockedDeleteDialog({ itemId });
  }
  render();
};

// Whether an item, or a folder and everything in it, can be deleted. When
// something uses it, the dialog lists those places and this returns false. A
// check that fails is reported and returns false too. A folder of character
// sprites also takes its `characterId`.
export const checkResourceDeletable = async (
  deps,
  { resourceType, itemId, isFolder = false, characterId, copy },
) => {
  const { appService, projectService } = deps;
  const usageAttempt = await runResourcePageMutation({
    appService,
    fallbackMessage: copy.failedDeleteResource,
    title: copy.errorTitle,
    action: () =>
      isFolder
        ? projectService.getResourceFolderUsage({
            resourceType,
            folderId: itemId,
            characterId,
          })
        : projectService.getResourceUsage({
            resourceType,
            resourceId: itemId,
          }),
  });
  if (!usageAttempt.ok) {
    return false;
  }

  if (usageAttempt.result.blocksDelete) {
    showResourceDeleteBlocked({ deps, itemId, isFolder });
    return false;
  }

  return true;
};

// Finding where resources are used reads every scene. Starting it when the
// page mounts has it ready by the time an item is selected or deleted. A
// failure is reported by whichever of those asks for the usage next.
export const prepareResourceUsage = ({ projectService }) => {
  projectService.prepareResourceUsage().catch((error) => {
    console.error("Failed to prepare where resources are used:", error);
  });
};
