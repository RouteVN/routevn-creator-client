import { generateId } from "../id.js";
import { formatI18nCopy } from "./i18nCopy.js";
import {
  getResourcePageErrorMessage,
  runResourcePageMutation,
} from "./resourcePages/resourcePageErrors.js";
import {
  getFirstTextStyleId,
  getTextStyleCount,
  getTextStyleRemovalCount,
} from "../../constants/textStyles.js";
import { canItemReceiveChildren } from "../fileExplorerDragOptions.js";

export const isTextElementType = (type) =>
  [
    "text",
    "text-revealing",
    "text-ref-character-name",
    "text-revealing-ref-dialogue-content",
    "text-ref-choice-item-content",
    "text-ref-save-load-slot-date",
    "text-ref-dialogue-line-character-name",
    "text-ref-dialogue-line-content",
  ].includes(type);

// The localized message leads; the failure's own text follows as details.
const getResultErrorMessage = (appService, errorOrResult, fallbackMessage) =>
  getResourcePageErrorMessage({ appService, errorOrResult, fallbackMessage });

export const resolveMenuItem = (detail = {}) => detail.item || detail;

export const resolveExplorerMove = (detail = {}) => {
  const { position, source, target } = detail;
  if (!source?.id) {
    return null;
  }

  if (position === "inside") {
    if (!canItemReceiveChildren(target)) {
      return null;
    }

    return {
      itemId: source.id,
      parentId: target.id,
      repositoryPosition: "last",
    };
  }

  if (position === "above") {
    if (!target?.id) {
      return null;
    }

    return {
      itemId: source.id,
      parentId: target.parentId ?? null,
      repositoryPosition: "before",
      repositoryPositionTargetId: target.id,
    };
  }

  if (position === "below") {
    if (!target?.id) {
      return null;
    }

    return {
      itemId: source.id,
      parentId: target.parentId ?? null,
      repositoryPosition: "after",
      repositoryPositionTargetId: target.id,
    };
  }

  return null;
};

const createActionHandlers = ({ handleAction, handleMove }) => {
  return {
    handleFileExplorerAction: async (deps, payload) => {
      await handleAction({
        deps,
        detail: payload?._event?.detail || {},
      });
    },
    handleFileExplorerTargetChanged: async (deps, payload) => {
      await handleMove({
        deps,
        detail: payload?._event?.detail || {},
      });
    },
  };
};

const noopRefresh = async () => {};

const RESOURCE_FILE_EXPLORER_API = Object.freeze({
  images: {
    createMethod: "createImage",
    updateMethod: "updateImage",
    moveMethod: "moveImage",
    deleteMethod: "deleteImages",
    idField: "imageId",
    deleteField: "imageIds",
  },
  spritesheets: {
    createMethod: "createSpritesheet",
    updateMethod: "updateSpritesheet",
    moveMethod: "moveSpritesheet",
    deleteMethod: "deleteSpritesheets",
    idField: "spritesheetId",
    deleteField: "spritesheetIds",
  },
  sounds: {
    createMethod: "createSound",
    updateMethod: "updateSound",
    moveMethod: "moveSound",
    deleteMethod: "deleteSounds",
    idField: "soundId",
    deleteField: "soundIds",
  },
  videos: {
    createMethod: "createVideo",
    updateMethod: "updateVideo",
    moveMethod: "moveVideo",
    deleteMethod: "deleteVideos",
    idField: "videoId",
    deleteField: "videoIds",
  },
  animations: {
    createMethod: "createAnimation",
    updateMethod: "updateAnimation",
    moveMethod: "moveAnimation",
    deleteMethod: "deleteAnimations",
    duplicateMethod: "duplicateAnimation",
    idField: "animationId",
    deleteField: "animationIds",
  },
  audioEffects: {
    createMethod: "createAudioEffect",
    updateMethod: "updateAudioEffect",
    moveMethod: "moveAudioEffect",
    deleteMethod: "deleteAudioEffects",
    duplicateMethod: "duplicateAudioEffect",
    idField: "audioEffectId",
    deleteField: "audioEffectIds",
  },
  particles: {
    createMethod: "createParticle",
    updateMethod: "updateParticle",
    moveMethod: "moveParticle",
    deleteMethod: "deleteParticles",
    idField: "particleId",
    deleteField: "particleIds",
  },
  characters: {
    createMethod: "createCharacter",
    updateMethod: "updateCharacter",
    moveMethod: "moveCharacter",
    deleteMethod: "deleteCharacters",
    idField: "characterId",
    deleteField: "characterIds",
  },
  fonts: {
    createMethod: "createFont",
    updateMethod: "updateFont",
    moveMethod: "moveFont",
    deleteMethod: "deleteFonts",
    idField: "fontId",
    deleteField: "fontIds",
  },
  transforms: {
    createMethod: "createTransform",
    updateMethod: "updateTransform",
    moveMethod: "moveTransform",
    deleteMethod: "deleteTransforms",
    idField: "transformId",
    deleteField: "transformIds",
  },
  colors: {
    createMethod: "createColor",
    updateMethod: "updateColor",
    moveMethod: "moveColor",
    deleteMethod: "deleteColors",
    idField: "colorId",
    deleteField: "colorIds",
  },
  textStyles: {
    createMethod: "createTextStyle",
    updateMethod: "updateTextStyle",
    moveMethod: "moveTextStyle",
    deleteMethod: "deleteTextStyles",
    duplicateMethod: "duplicateTextStyle",
    idField: "textStyleId",
    deleteField: "textStyleIds",
  },
  variables: {
    createMethod: "createVariable",
    updateMethod: "updateVariable",
    moveMethod: "moveVariable",
    deleteMethod: "deleteVariables",
    idField: "variableId",
    deleteField: "variableIds",
  },
  controls: {
    createMethod: "createControlItem",
    updateMethod: "updateControlItem",
    moveMethod: "reorderControlItem",
    deleteMethod: "deleteControlItem",
    idField: "controlId",
    deleteField: "controlIds",
  },
  assetPacks: {
    createMethod: "createAssetPack",
    updateMethod: "updateAssetPack",
    moveMethod: "moveAssetPack",
    deleteMethod: "deleteAssetPacks",
    duplicateMethod: "duplicateAssetPack",
    idField: "assetPackId",
    deleteField: "assetPackIds",
  },
});

const getDeletionBlockedMessage = ({ itemType, reason } = {}) => {
  if (reason === "minimum-text-style") {
    return "At least one text style must remain.";
  }

  if (reason === "in-use") {
    return itemType === "folder"
      ? "Cannot delete folder. There are items in use."
      : "Cannot delete resource, it is currently in use.";
  }

  return "Failed to delete resource.";
};

const getDeletionBlockedCopyMessage = ({
  copy = {},
  itemType,
  reason,
} = {}) => {
  if (reason === "minimum-text-style") {
    return (
      copy.minimumTextStyleRequired ??
      getDeletionBlockedMessage({
        itemType,
        reason,
      })
    );
  }

  if (reason === "in-use") {
    return itemType === "folder"
      ? (copy.cannotDeleteFolderInUse ??
          getDeletionBlockedMessage({
            itemType,
            reason,
          }))
      : (copy.cannotDeleteResourceInUse ??
          getDeletionBlockedMessage({
            itemType,
            reason,
          }));
  }

  return (
    copy.failedDeleteResource ??
    getDeletionBlockedMessage({
      itemType,
      reason,
    })
  );
};

// The message for a delete the model refuses. A folder an asset pack picks,
// or a folder that holds one, cannot be deleted while the pack picks it, and
// the model's error names the pack.
const getFailedDeleteMessage = ({ copy, error }) => {
  const assetPackName = error?.details?.assetPackName;
  if (assetPackName !== undefined) {
    return formatI18nCopy(
      copy.cannotDeleteFolderInAssetPack ??
        "The asset pack “{assetPackName}” uses this folder or a folder in it. Remove it from the pack, then delete the folder.",
      { assetPackName },
    );
  }
  return copy.failedDeleteResource ?? "Failed to delete resource.";
};

// Whether an item, or a folder and everything in it, can be deleted. It is
// the check whose places the page's "Used in" list shows, so the two cannot
// disagree. A sprite folder also takes the `characterId` that owns it.
export const validateResourceDeletion = async ({
  projectService,
  resourceType,
  currentItem,
  itemId,
  characterId,
}) => {
  // Nothing in a project points at an asset pack.
  if (resourceType === "assetPacks") {
    return { canDelete: true };
  }

  if (resourceType === "textStyles") {
    const textStyles = projectService.getState()?.textStyles;
    const textStyleCount = getTextStyleCount(textStyles);
    const removalCount = getTextStyleRemovalCount(textStyles, itemId);
    if (textStyleCount - removalCount < 1) {
      return { canDelete: false, reason: "minimum-text-style" };
    }
  }

  const usage =
    currentItem?.type === "folder"
      ? await projectService.getResourceFolderUsage({
          resourceType,
          folderId: itemId,
          characterId,
        })
      : await projectService.getResourceUsage({
          resourceType,
          resourceId: itemId,
        });

  return usage.blocksDelete
    ? { canDelete: false, reason: "in-use" }
    : { canDelete: true };
};

// Tells the user why a delete did not go ahead. A use is listed by the page,
// through `showDeleteBlocked`, when the page has that list.
const showDeletionBlocked = ({
  deps,
  deletion,
  itemId,
  currentItem,
  copy,
  showDeleteBlocked,
}) => {
  if (deletion.reason === "in-use" && showDeleteBlocked) {
    showDeleteBlocked({
      deps,
      itemId,
      isFolder: currentItem?.type === "folder",
    });
    return;
  }

  deps.appService.showAlert({
    message:
      deletion.message ??
      getDeletionBlockedCopyMessage({
        copy,
        itemType: currentItem?.type,
        reason: deletion.reason,
      }),
  });
};

// Whether a delete from the explorer can go ahead. When it cannot, the user
// is told why: where the item is used, another rule the delete breaks, or
// that the check itself failed.
const checkExplorerDeletion = async ({
  deps,
  validate,
  itemId,
  currentItem,
  copy,
  showDeleteBlocked,
}) => {
  const attempt = await runResourcePageMutation({
    appService: deps.appService,
    fallbackMessage: copy.failedDeleteResource ?? "Failed to delete resource.",
    title: copy.errorTitle ?? "Error",
    action: validate,
  });
  if (!attempt.ok) {
    return false;
  }

  const deletion = attempt.result;
  if (deletion.canDelete) {
    return true;
  }

  showDeletionBlocked({
    deps,
    deletion,
    itemId,
    currentItem,
    copy,
    showDeleteBlocked,
  });
  return false;
};

// The Text Styles page also deletes from its grid and its detail sheet.
// Those deletes need the explorer's checks, or a text style that a line's
// visual uses can be deleted.
export const checkTextStyleDeletion = async ({
  projectService,
  itemId,
  copy = {},
}) => {
  const currentItem = projectService.getState()?.textStyles?.items?.[itemId];
  const deletion = await validateResourceDeletion({
    projectService,
    resourceType: "textStyles",
    currentItem,
    itemId,
  });
  if (deletion.canDelete) {
    return deletion;
  }

  return {
    canDelete: false,
    reason: deletion.reason,
    message: getDeletionBlockedCopyMessage({
      copy,
      itemType: currentItem?.type,
      reason: deletion.reason,
    }),
  };
};

// `showDeleteBlocked({ deps, itemId, isFolder })` lists where an item that
// cannot be deleted is used, in place of a plain alert.
export const createResourceFileExplorerHandlers = ({
  resourceType,
  refresh = noopRefresh,
  copy,
  validateDeletion = validateResourceDeletion,
  showDeleteBlocked,
}) => {
  const resolveCopy = (deps) => {
    if (typeof copy === "function") {
      return copy(deps);
    }

    return copy ?? {};
  };
  const resourceApi = RESOURCE_FILE_EXPLORER_API[resourceType];

  return createActionHandlers({
    handleAction: async ({ deps, detail }) => {
      const { appService, projectService } = deps;
      await projectService.ensureRepository();

      const state = projectService.getState();
      const resolvedCopy = resolveCopy(deps);
      const menuItem = resolveMenuItem(detail);
      const action = menuItem?.value;
      const itemId = detail.itemId;
      const collection = state?.[resourceType];
      const currentItem = collection?.items?.[itemId];
      let createdItemId;

      if (action === "new-item") {
        createdItemId = await projectService[resourceApi.createMethod]({
          [resourceApi.idField]: generateId(),
          data: {
            type: "folder",
            name: resolvedCopy.newFolderName ?? "New Folder",
          },
          parentId: null,
          position: "last",
        });
        if (createdItemId?.valid === false) {
          appService.showAlert({
            message:
              resolvedCopy.failedCreateFolder ?? "Failed to create folder.",
          });
          return;
        }
      } else if (action === "new-child-folder") {
        if (!itemId) {
          return;
        }

        createdItemId = await projectService[resourceApi.createMethod]({
          [resourceApi.idField]: generateId(),
          data: {
            type: "folder",
            name: resolvedCopy.newFolderName ?? "New Folder",
          },
          parentId: itemId,
          position: "last",
        });
        if (createdItemId?.valid === false) {
          appService.showAlert({
            message:
              resolvedCopy.failedCreateFolder ?? "Failed to create folder.",
          });
          return;
        }
      } else if (action === "rename-item-confirmed") {
        if (!itemId || !detail.newName) {
          return;
        }

        const data = {
          name: detail.newName,
        };

        if ("description" in detail) {
          data.description = detail.description ?? "";
        }

        await projectService[resourceApi.updateMethod]({
          [resourceApi.idField]: itemId,
          data,
        });
        await refresh(deps, { selectedItemId: itemId });
        return;
      } else if (action === "delete-item") {
        if (!currentItem) {
          return;
        }

        const canDelete = await checkExplorerDeletion({
          deps,
          itemId,
          currentItem,
          copy: resolvedCopy,
          showDeleteBlocked,
          validate: () =>
            validateDeletion({
              projectService,
              resourceType,
              currentItem,
              itemId,
              copy: resolvedCopy,
              dateTime: deps.i18n.dateTime,
            }),
        });
        if (!canDelete) {
          return;
        }

        const deleteResult = await projectService[resourceApi.deleteMethod]({
          [resourceApi.deleteField]: [itemId],
        });
        if (deleteResult?.valid === false) {
          appService.showAlert({
            message: getFailedDeleteMessage({
              copy: resolvedCopy,
              error: deleteResult.error,
            }),
          });
          return;
        }

        await refresh(deps, { deletedItemId: itemId });
        return;
      } else if (action === "duplicate-item") {
        if (
          !itemId ||
          currentItem?.type === "folder" ||
          !resourceApi.duplicateMethod
        ) {
          return;
        }

        const duplicateItemId = await projectService[
          resourceApi.duplicateMethod
        ]({
          [resourceApi.idField]: itemId,
        });
        if (duplicateItemId?.valid === false) {
          appService.showAlert({
            message: getResultErrorMessage(
              appService,
              duplicateItemId,
              resolvedCopy.failedDuplicateResource ??
                "Failed to duplicate resource.",
            ),
            title: resolvedCopy.errorTitle ?? "Error",
          });
          return;
        }

        await refresh(deps, { selectedItemId: duplicateItemId });
        return;
      } else if (
        action &&
        typeof action === "object" &&
        action.action === "new-child-item"
      ) {
        const nextValue = {
          ...action,
          id: generateId(),
        };
        delete nextValue.action;

        await projectService[resourceApi.createMethod]({
          [resourceApi.idField]: nextValue.id,
          data: nextValue,
          parentId: itemId || null,
          position: "last",
        });
      } else {
        return;
      }

      await refresh(deps, { selectedItemId: createdItemId });
    },
    handleMove: async ({ deps, detail }) => {
      const { projectService } = deps;
      await projectService.ensureRepository();

      const move = resolveExplorerMove(detail);
      if (!move) {
        return;
      }

      await projectService[resourceApi.moveMethod]({
        [resourceApi.idField]: move.itemId,
        parentId: move.parentId,
        position: move.repositoryPosition,
        positionTargetId: move.repositoryPositionTargetId,
      });

      await refresh(deps);
    },
  });
};

export const createLayoutsFileExplorerHandlers = ({
  refresh = noopRefresh,
  copy,
  showDeleteBlocked,
}) => {
  const resolveCopy = (deps) => {
    if (typeof copy === "function") {
      return copy(deps);
    }

    return copy ?? {};
  };

  return createActionHandlers({
    handleAction: async ({ deps, detail }) => {
      const { appService, projectService } = deps;
      await projectService.ensureRepository();

      const state = projectService.getState();
      const resolvedCopy = resolveCopy(deps);
      const menuItem = resolveMenuItem(detail);
      const action = menuItem?.value;
      const itemId = detail.itemId;
      const collection = state?.layouts;
      const currentItem = collection?.items?.[itemId];

      if (action === "new-item") {
        await projectService.createLayoutItem({
          layoutId: generateId(),
          name: resolvedCopy.newFolderName ?? "New Folder",
          parentId: null,
          position: "last",
          data: {
            type: "folder",
          },
        });
      } else if (action === "new-child-folder") {
        if (!itemId) {
          return;
        }

        await projectService.createLayoutItem({
          layoutId: generateId(),
          name: resolvedCopy.newFolderName ?? "New Folder",
          parentId: itemId,
          position: "last",
          data: {
            type: "folder",
          },
        });
      } else if (action === "rename-item-confirmed") {
        if (!itemId || !detail.newName) {
          return;
        }

        const data = {
          name: detail.newName,
        };

        if ("description" in detail) {
          data.description = detail.description ?? "";
        }

        await projectService.updateLayoutItem({
          layoutId: itemId,
          data,
        });
        await refresh(deps, { selectedItemId: itemId });
        return;
      } else if (action === "delete-item") {
        if (!currentItem) {
          return;
        }

        const canDelete = await checkExplorerDeletion({
          deps,
          itemId,
          currentItem,
          copy: resolvedCopy,
          showDeleteBlocked,
          validate: () =>
            validateResourceDeletion({
              projectService,
              resourceType: "layouts",
              currentItem,
              itemId,
            }),
        });
        if (!canDelete) {
          return;
        }

        const deleteResult = await projectService.deleteLayoutItem({
          layoutIds: [itemId],
        });
        if (deleteResult?.valid === false) {
          appService.showAlert({
            message: getFailedDeleteMessage({
              copy: resolvedCopy,
              error: deleteResult.error,
            }),
          });
          return;
        }
      } else if (action === "duplicate-item") {
        if (!itemId || currentItem?.type !== "layout") {
          return;
        }

        const duplicateLayoutId = await projectService.duplicateLayoutItem({
          layoutId: itemId,
        });
        if (duplicateLayoutId?.valid === false) {
          appService.showAlert({
            message: getResultErrorMessage(
              appService,
              duplicateLayoutId,
              resolvedCopy.failedDuplicateLayout ??
                "Failed to duplicate layout.",
            ),
            title: resolvedCopy.errorTitle ?? "Error",
          });
          return;
        }

        await refresh(deps, { selectedItemId: duplicateLayoutId });
        return;
      } else {
        return;
      }

      await refresh(deps);
    },
    handleMove: async ({ deps, detail }) => {
      const { projectService } = deps;
      await projectService.ensureRepository();

      const move = resolveExplorerMove(detail);
      if (!move) {
        return;
      }

      await projectService.reorderLayoutItem({
        layoutId: move.itemId,
        parentId: move.parentId,
        position: move.repositoryPosition,
        positionTargetId: move.repositoryPositionTargetId,
      });

      await refresh(deps);
    },
  });
};

export const createControlsFileExplorerHandlers = ({
  refresh = noopRefresh,
  copy,
  showDeleteBlocked,
}) => {
  const resolveCopy = (deps) => {
    if (typeof copy === "function") {
      return copy(deps);
    }

    return copy ?? {};
  };

  return createActionHandlers({
    handleAction: async ({ deps, detail }) => {
      const { appService, projectService } = deps;
      await projectService.ensureRepository();

      const state = projectService.getState();
      const resolvedCopy = resolveCopy(deps);
      const menuItem = resolveMenuItem(detail);
      const action = menuItem?.value;
      const itemId = detail.itemId;
      const collection = state?.controls;
      const currentItem = collection?.items?.[itemId];

      if (action === "new-item") {
        await projectService.createControlItem({
          controlId: generateId(),
          name: resolvedCopy.newFolderName ?? "New Folder",
          parentId: null,
          position: "last",
          data: {
            type: "folder",
          },
        });
      } else if (action === "new-child-folder") {
        if (!itemId) {
          return;
        }

        await projectService.createControlItem({
          controlId: generateId(),
          name: resolvedCopy.newFolderName ?? "New Folder",
          parentId: itemId,
          position: "last",
          data: {
            type: "folder",
          },
        });
      } else if (action === "rename-item-confirmed") {
        if (!itemId || !detail.newName) {
          return;
        }

        const data = {
          name: detail.newName,
        };

        if ("description" in detail) {
          data.description = detail.description ?? "";
        }

        await projectService.updateControlItem({
          controlId: itemId,
          data,
        });
        await refresh(deps, { selectedItemId: itemId });
        return;
      } else if (action === "delete-item") {
        if (!currentItem) {
          return;
        }

        const canDelete = await checkExplorerDeletion({
          deps,
          itemId,
          currentItem,
          copy: resolvedCopy,
          showDeleteBlocked,
          validate: () =>
            validateResourceDeletion({
              projectService,
              resourceType: "controls",
              currentItem,
              itemId,
            }),
        });
        if (!canDelete) {
          return;
        }

        const deleteResult = await projectService.deleteControlItem({
          controlIds: [itemId],
        });
        if (deleteResult?.valid === false) {
          appService.showAlert({
            message: getFailedDeleteMessage({
              copy: resolvedCopy,
              error: deleteResult.error,
            }),
          });
          return;
        }
      } else {
        return;
      }

      await refresh(deps);
    },
    handleMove: async ({ deps, detail }) => {
      const { projectService } = deps;
      await projectService.ensureRepository();

      const move = resolveExplorerMove(detail);
      if (!move) {
        return;
      }

      await projectService.reorderControlItem({
        controlId: move.itemId,
        parentId: move.parentId,
        position: move.repositoryPosition,
        positionTargetId: move.repositoryPositionTargetId,
      });

      await refresh(deps);
    },
  });
};

export const createLayoutElementsFileExplorerHandlers = ({
  getLayoutId,
  getResourceType = () => "layouts",
  refresh = noopRefresh,
  copy,
}) => {
  const resolveCopy = (deps) => {
    if (typeof copy === "function") {
      return copy(deps);
    }

    return copy ?? {};
  };

  return createActionHandlers({
    handleAction: async ({ deps, detail }) => {
      const { appService, projectService } = deps;
      await projectService.ensureRepository();
      const state = projectService.getState();

      const layoutId = getLayoutId(deps);
      const resourceType = getResourceType(deps);
      const isControls = resourceType === "controls";
      const resolvedCopy = resolveCopy(deps);
      if (!layoutId) {
        appService.showAlert({
          message: isControls
            ? (resolvedCopy.controlMissing ?? "Control is missing.")
            : (resolvedCopy.layoutMissing ?? "Layout is missing."),
        });
        return;
      }

      const createElement = isControls
        ? projectService.createControlElement.bind(projectService)
        : projectService.createLayoutElement.bind(projectService);
      const updateElement = isControls
        ? projectService.updateControlElement.bind(projectService)
        : projectService.updateLayoutElement.bind(projectService);
      const deleteElement = isControls
        ? projectService.deleteControlElement.bind(projectService)
        : projectService.deleteLayoutElement.bind(projectService);
      const ownerPayloadKey = isControls ? "controlId" : "layoutId";

      const menuItem = resolveMenuItem(detail);
      const action = menuItem?.value;
      const itemId = detail.itemId;
      let createdItemId;
      if (action === "rename-item-confirmed") {
        if (!itemId || !detail.newName) {
          return;
        }

        await updateElement({
          [ownerPayloadKey]: layoutId,
          elementId: itemId,
          data: {
            name: detail.newName,
          },
          replace: false,
        });
      } else if (action === "delete-item") {
        if (!itemId) {
          return;
        }

        await deleteElement({
          [ownerPayloadKey]: layoutId,
          elementIds: [itemId],
        });
      } else if (action === "duplicate-item") {
        if (!itemId) {
          return;
        }

        const duplicateElement = isControls
          ? projectService.duplicateControlElement.bind(projectService)
          : projectService.duplicateLayoutElement.bind(projectService);
        const duplicateResult = await duplicateElement({
          [ownerPayloadKey]: layoutId,
          elementId: itemId,
        });
        if (duplicateResult?.valid === false) {
          appService.showAlert({
            message: getResultErrorMessage(
              appService,
              duplicateResult,
              resolvedCopy.failedDuplicateResource ??
                "Failed to duplicate resource.",
            ),
            title: resolvedCopy.errorTitle ?? "Error",
          });
          return;
        }

        createdItemId = duplicateResult;
      } else if (action === "new-item") {
        createdItemId = generateId();
        await createElement({
          [ownerPayloadKey]: layoutId,
          elementId: createdItemId,
          data: {
            type: "folder",
            name: resolvedCopy.newFolderName ?? "New Folder",
          },
          parentId: null,
          position: "first",
        });
      } else if (action === "new-child-folder") {
        if (!itemId) {
          return;
        }

        createdItemId = generateId();
        await createElement({
          [ownerPayloadKey]: layoutId,
          elementId: createdItemId,
          data: {
            type: "folder",
            name: resolvedCopy.newFolderName ?? "New Folder",
          },
          parentId: itemId,
          position: "first",
        });
      } else if (
        action &&
        typeof action === "object" &&
        action.action === "new-child-item"
      ) {
        const nextValue = {
          ...action,
          id: generateId(),
        };
        delete nextValue.action;
        const { id: nextElementId, ...nextElementData } = nextValue;

        if (isTextElementType(nextValue.type)) {
          const firstTextStyleId = getFirstTextStyleId(state.textStyles);
          if (firstTextStyleId) {
            nextElementData.textStyleId = firstTextStyleId;
          }
        }

        const createResult = await createElement({
          [ownerPayloadKey]: layoutId,
          elementId: nextElementId,
          data: nextElementData,
          parentId: itemId || null,
          position: "first",
        });
        if (createResult?.valid === false) {
          appService.showAlert({
            message: getResultErrorMessage(
              appService,
              createResult,
              resolvedCopy.failedCreateLayoutItem ??
                "Failed to create layout item.",
            ),
            title: resolvedCopy.errorTitle ?? "Error",
          });
          console.error("Failed to create layout editor element:", {
            resourceType,
            layoutId,
            itemId,
            data: nextElementData,
            createResult,
          });
          return;
        }

        createdItemId = nextElementId;
      } else {
        return;
      }

      await refresh(deps, { selectedItemId: createdItemId });
    },
    handleMove: async ({ deps, detail }) => {
      const { appService, projectService } = deps;
      await projectService.ensureRepository();

      const layoutId = getLayoutId(deps);
      const resourceType = getResourceType(deps);
      const isControls = resourceType === "controls";
      const resolvedCopy = resolveCopy(deps);
      if (!layoutId) {
        appService.showAlert({
          message: isControls
            ? (resolvedCopy.controlMissing ?? "Control is missing.")
            : (resolvedCopy.layoutMissing ?? "Layout is missing."),
        });
        return;
      }

      const moveElement = isControls
        ? projectService.moveControlElement.bind(projectService)
        : projectService.moveLayoutElement.bind(projectService);
      const ownerPayloadKey = isControls ? "controlId" : "layoutId";

      const move = resolveExplorerMove(detail);
      if (!move) {
        return;
      }

      await moveElement({
        [ownerPayloadKey]: layoutId,
        elementId: move.itemId,
        parentId: move.parentId,
        position: move.repositoryPosition,
        positionTargetId: move.repositoryPositionTargetId,
      });

      await refresh(deps);
    },
  });
};

export const createScenesFileExplorerHandlers = ({
  refresh = noopRefresh,
  copy,
}) => {
  const resolveCopy = (deps) => {
    if (typeof copy === "function") {
      return copy(deps);
    }

    return copy ?? {};
  };

  return createActionHandlers({
    handleAction: async ({ deps, detail }) => {
      const { appService, projectService } = deps;
      await projectService.ensureRepository();

      const resolvedCopy = resolveCopy(deps);
      const menuItem = resolveMenuItem(detail);
      const action = menuItem?.value;
      const itemId = detail.itemId;

      if (action === "new-item") {
        const createResult = await projectService.createSceneItem({
          sceneId: generateId(),
          parentId: null,
          position: "last",
          data: {
            name: resolvedCopy.newFolderName ?? "New Folder",
            type: "folder",
          },
        });
        if (createResult?.valid === false) {
          appService.showAlert({
            message: getResultErrorMessage(
              appService,
              createResult,
              resolvedCopy.failedCreateFolder ?? "Failed to create folder.",
            ),
          });
          return;
        }
      } else if (action === "new-child-folder") {
        if (!itemId) {
          return;
        }

        const createResult = await projectService.createSceneItem({
          sceneId: generateId(),
          parentId: itemId,
          position: "last",
          data: {
            name: resolvedCopy.newFolderName ?? "New Folder",
            type: "folder",
          },
        });
        if (createResult?.valid === false) {
          appService.showAlert({
            message: getResultErrorMessage(
              appService,
              createResult,
              resolvedCopy.failedCreateFolder ?? "Failed to create folder.",
            ),
          });
          return;
        }
      } else if (action === "rename-item-confirmed") {
        if (!itemId || !detail.newName) {
          return;
        }

        const data = {
          name: detail.newName,
        };

        if ("description" in detail) {
          data.description = detail.description ?? "";
        }

        await projectService.updateSceneItem({
          sceneId: itemId,
          data,
        });
        await refresh(deps, { selectedItemId: itemId });
        return;
      } else if (action === "delete-item") {
        if (!itemId) {
          return;
        }

        const deleteResult = await projectService.deleteSceneIfUnused({
          sceneId: itemId,
        });
        if (!deleteResult.deleted) {
          appService.showAlert({
            message: deleteResult.usage?.isUsed
              ? (resolvedCopy.cannotDeleteResourceInUse ??
                "Cannot delete resource, it is currently in use.")
              : (resolvedCopy.failedDeleteResource ??
                "Failed to delete resource."),
          });
          return;
        }
      } else {
        return;
      }

      await refresh(deps);
    },
    handleMove: async ({ deps, detail }) => {
      const { projectService } = deps;
      await projectService.ensureRepository();

      const move = resolveExplorerMove(detail);
      if (!move) {
        return;
      }

      await projectService.reorderSceneItem({
        sceneId: move.itemId,
        parentId: move.parentId,
        position: move.repositoryPosition,
        positionTargetId: move.repositoryPositionTargetId,
      });

      await refresh(deps);
    },
  });
};

export const createVariablesFileExplorerHandlers = ({
  refresh = noopRefresh,
  copy,
  showDeleteBlocked,
}) => {
  return createResourceFileExplorerHandlers({
    resourceType: "variables",
    refresh,
    copy,
    showDeleteBlocked,
  });
};

export const createCharacterSpritesFileExplorerHandlers = ({
  getCharacterId,
  refresh = noopRefresh,
  copy,
  showDeleteBlocked,
}) => {
  const resolveCopy = (deps) => {
    if (typeof copy === "function") {
      return copy(deps);
    }

    return copy ?? {};
  };

  return createActionHandlers({
    handleAction: async ({ deps, detail }) => {
      const { appService, projectService } = deps;
      const resolvedCopy = resolveCopy(deps);
      await projectService.ensureRepository();

      const state = projectService.getState();
      const characterId = getCharacterId(deps);
      if (!characterId) {
        appService.showAlert({
          message: resolvedCopy.characterMissing ?? "Character is missing.",
        });
        return;
      }

      const menuItem = resolveMenuItem(detail);
      const action = menuItem?.value;
      const itemId = detail.itemId;
      if (action === "new-item") {
        await projectService.createCharacterSpriteItem({
          characterId,
          spriteId: generateId(),
          position: "last",
          data: {
            type: "folder",
            name: resolvedCopy.newFolderName ?? "New Folder",
          },
        });
      } else if (action === "new-child-folder") {
        if (!itemId) {
          return;
        }

        await projectService.createCharacterSpriteItem({
          characterId,
          spriteId: generateId(),
          parentId: itemId,
          position: "last",
          data: {
            type: "folder",
            name: resolvedCopy.newFolderName ?? "New Folder",
          },
        });
      } else if (action === "rename-item-confirmed") {
        if (!itemId || !detail.newName) {
          return;
        }

        const data = {
          name: detail.newName,
        };

        if ("description" in detail) {
          data.description = detail.description ?? "";
        }

        await projectService.updateCharacterSpriteItem({
          characterId,
          spriteId: itemId,
          data,
        });
        await refresh(deps, { selectedItemId: itemId });
        return;
      } else if (action === "delete-item") {
        if (!itemId) {
          return;
        }

        const currentItem =
          state.characters?.items?.[characterId]?.sprites?.items?.[itemId];
        const canDelete = await checkExplorerDeletion({
          deps,
          itemId,
          currentItem,
          copy: resolvedCopy,
          showDeleteBlocked,
          validate: () =>
            validateResourceDeletion({
              projectService,
              resourceType: "sprites",
              currentItem,
              itemId,
              characterId,
            }),
        });
        if (!canDelete) {
          return;
        }

        await projectService.deleteCharacterSpriteItem({
          characterId,
          spriteIds: [itemId],
        });
      } else if (
        action &&
        typeof action === "object" &&
        action.action === "new-child-item"
      ) {
        const nextValue = {
          ...action,
          id: generateId(),
        };
        delete nextValue.action;
        const { id: nextSpriteId, ...nextSpriteData } = nextValue;

        await projectService.createCharacterSpriteItem({
          characterId,
          spriteId: nextSpriteId,
          parentId: itemId ?? null,
          position: "last",
          data: nextSpriteData,
        });
      } else {
        return;
      }

      await refresh(deps);
    },
    handleMove: async ({ deps, detail }) => {
      const { appService, projectService } = deps;
      const resolvedCopy = resolveCopy(deps);
      await projectService.ensureRepository();

      const characterId = getCharacterId(deps);
      if (!characterId) {
        appService.showAlert({
          message: resolvedCopy.characterMissing ?? "Character is missing.",
        });
        return;
      }

      const move = resolveExplorerMove(detail);
      if (!move) {
        return;
      }

      try {
        const moveResult = await projectService.moveCharacterSpriteItem({
          characterId,
          spriteId: move.itemId,
          parentId: move.parentId ?? null,
          position: move.repositoryPosition,
          positionTargetId: move.repositoryPositionTargetId,
        });

        if (moveResult?.valid === false) {
          console.error("Failed to move character sprite", moveResult);
          appService.showAlert({
            message: getResultErrorMessage(
              appService,
              moveResult,
              resolvedCopy.failedMoveSprite ??
                "Failed to move character sprite.",
            ),
            title: resolvedCopy.errorTitle ?? "Error",
          });
          return;
        }
      } catch (error) {
        console.error("Failed to move character sprite", error);
        appService.showAlert({
          message: getResultErrorMessage(
            appService,
            error,
            resolvedCopy.failedMoveSprite ?? "Failed to move character sprite.",
          ),
          title: resolvedCopy.errorTitle ?? "Error",
        });
        return;
      }

      await refresh(deps);
    },
  });
};
