import { produce } from "immer";
import { describe, expect, it, vi } from "vitest";
import * as controlsStore from "../../src/pages/controls/controls.store.js";
import {
  createControlTemplate,
  handleAfterMount,
  handleBlockedDeleteDialogClose,
  handleDataChanged,
  handleFileExplorerAction,
  handleItemDelete,
  handleKeyboardActionsChange,
  handleKeyboardActionsDelete,
  handleKeyboardItemRightClick,
  handleMobileDetailDeleteClick,
} from "../../src/pages/controls/controls.handlers.js";
import { EN_I18N } from "../support/i18n.js";

describe("createControlTemplate", () => {
  const projectResolution = {
    width: 1920,
    height: 1080,
  };

  it("creates control elements with required ids and names", () => {
    const template = createControlTemplate(projectResolution);
    const itemEntries = Object.entries(template.items);

    expect(Array.isArray(template.tree)).toBe(true);
    expect(itemEntries.length).toBeGreaterThan(0);

    itemEntries.forEach(([itemId, item]) => {
      expect(item.id).toBe(itemId);
      expect(item.name).toBeTruthy();
    });
  });
});

describe("handleKeyboardActionsChange", () => {
  it("merges the submitted action delta with existing keydown actions", async () => {
    const updateControlItem = vi.fn(async () => ({}));
    const deps = {
      appService: {
        showAlert: vi.fn(),
      },
      i18n: EN_I18N,
      projectService: {
        updateControlItem,
        getRepositoryState: () => ({
          controls: {
            items: {},
            tree: [],
          },
        }),
      },
      store: {
        selectKeyboardEditorPhase: () => "keydown",
        selectKeyboardEditorKey: () => "enter",
        selectSelectedItem: () => ({
          id: "control-1",
          type: "control",
          keyboard: {
            enter: {
              payload: {
                actions: {
                  toggleAutoMode: {},
                },
              },
            },
          },
        }),
        closeKeyboardEditor: vi.fn(),
        setItems: vi.fn(),
        setTagsData: vi.fn(),
      },
      render: vi.fn(),
      refs: {},
    };

    await handleKeyboardActionsChange(deps, {
      _event: {
        detail: {
          toggleSkipMode: {},
        },
      },
    });

    expect(updateControlItem).toHaveBeenCalledWith({
      controlId: "control-1",
      data: {
        keyboard: {
          enter: {
            payload: {
              actions: {
                toggleAutoMode: {},
                toggleSkipMode: {},
              },
            },
          },
        },
      },
    });
  });

  it("writes submitted keyup actions to control.keyup", async () => {
    const updateControlItem = vi.fn(async () => ({}));
    const deps = {
      appService: {
        showAlert: vi.fn(),
      },
      i18n: EN_I18N,
      projectService: {
        updateControlItem,
        getRepositoryState: () => ({
          controls: {
            items: {},
            tree: [],
          },
        }),
      },
      store: {
        selectKeyboardEditorPhase: () => "keyup",
        selectKeyboardEditorKey: () => "enter",
        selectSelectedItem: () => ({
          id: "control-1",
          type: "control",
          keyup: {
            enter: {
              payload: {
                actions: {
                  toggleAutoMode: {},
                },
              },
            },
          },
        }),
        closeKeyboardEditor: vi.fn(),
        setItems: vi.fn(),
        setTagsData: vi.fn(),
      },
      render: vi.fn(),
      refs: {},
    };

    await handleKeyboardActionsChange(deps, {
      _event: {
        detail: {
          toggleSkipMode: {},
        },
      },
    });

    expect(updateControlItem).toHaveBeenCalledWith({
      controlId: "control-1",
      data: {
        keyup: {
          enter: {
            payload: {
              actions: {
                toggleAutoMode: {},
                toggleSkipMode: {},
              },
            },
          },
        },
      },
    });
  });

  it("replaces a key's legacy reset with a resetting section transition", async () => {
    const updateControlItem = vi.fn(async () => ({}));
    const deps = {
      appService: { showAlert: vi.fn() },
      i18n: EN_I18N,
      projectService: {
        updateControlItem,
        getRepositoryState: () => ({ controls: { items: {}, tree: [] } }),
      },
      store: {
        selectKeyboardEditorPhase: () => "keydown",
        selectKeyboardEditorKey: () => "enter",
        selectSelectedItem: () => ({
          id: "control-1",
          type: "control",
          keyboard: {
            enter: {
              payload: {
                actions: {
                  resetStoryAtSection: { sectionId: "section-1" },
                  toggleAutoMode: {},
                },
              },
            },
          },
        }),
        closeKeyboardEditor: vi.fn(),
        setItems: vi.fn(),
        setTagsData: vi.fn(),
      },
      render: vi.fn(),
      refs: {},
    };

    await handleKeyboardActionsChange(deps, {
      _event: {
        detail: {
          sectionTransition: {
            sceneId: "scene-1",
            sectionId: "section-1",
            resetStory: true,
          },
        },
      },
    });

    expect(updateControlItem).toHaveBeenCalledWith({
      controlId: "control-1",
      data: {
        keyboard: {
          enter: {
            payload: {
              actions: {
                toggleAutoMode: {},
                sectionTransition: {
                  sceneId: "scene-1",
                  sectionId: "section-1",
                  resetStory: true,
                },
              },
            },
          },
        },
      },
    });
  });
});

describe("handleKeyboardItemRightClick", () => {
  it("sends an empty keyboard map when the last keydown binding is deleted", async () => {
    const updateControlItem = vi.fn(async () => ({}));
    const deps = {
      appService: {
        showAlert: vi.fn(),
        showDropdownMenu: vi.fn(async () => ({
          item: {
            key: "remove",
          },
        })),
      },
      i18n: EN_I18N,
      projectService: {
        updateControlItem,
        getRepositoryState: () => ({
          controls: {
            items: {},
            tree: [],
          },
        }),
      },
      store: {
        selectSelectedItem: () => ({
          id: "control-1",
          type: "control",
          keyboard: {
            enter: {
              payload: {
                actions: {
                  toggleAutoMode: {},
                },
              },
            },
          },
        }),
        setItems: vi.fn(),
        setTagsData: vi.fn(),
      },
      render: vi.fn(),
      refs: {},
    };

    await handleKeyboardItemRightClick(deps, {
      _event: {
        preventDefault: vi.fn(),
        clientX: 10,
        clientY: 20,
        currentTarget: {
          dataset: {
            key: "enter",
            phase: "keydown",
          },
        },
      },
    });

    expect(updateControlItem).toHaveBeenCalledTimes(1);
    expect(updateControlItem.mock.calls[0][0]).toStrictEqual({
      controlId: "control-1",
      data: {
        keyboard: {},
      },
    });
  });
});

describe("handleKeyboardActionsDelete", () => {
  it("saves the key's remaining actions and keeps the editor on the key", async () => {
    const updateControlItem = vi.fn(async () => ({}));
    const openKeyboardEditor = vi.fn();
    const deps = {
      appService: {
        showAlert: vi.fn(),
      },
      i18n: EN_I18N,
      projectService: {
        updateControlItem,
        getRepositoryState: () => ({
          controls: {
            items: {},
            tree: [],
          },
        }),
      },
      store: {
        selectKeyboardEditorPhase: () => "keydown",
        selectKeyboardEditorKey: () => "enter",
        selectSelectedItem: () => ({
          id: "control-1",
          type: "control",
          keyboard: {
            enter: {
              payload: {
                actions: {
                  toggleAutoMode: {},
                  sectionTransition: {
                    sceneId: "scene-1",
                    sectionId: "section-2",
                  },
                },
              },
            },
          },
        }),
        openKeyboardEditor,
        closeKeyboardEditor: vi.fn(),
        setItems: vi.fn(),
        setTagsData: vi.fn(),
      },
      render: vi.fn(),
      refs: {},
    };

    await handleKeyboardActionsDelete(deps, {
      _event: {
        detail: {
          actionType: "sectionTransition",
        },
      },
    });

    expect(updateControlItem).toHaveBeenCalledWith({
      controlId: "control-1",
      data: {
        keyboard: {
          enter: {
            payload: {
              actions: {
                toggleAutoMode: {},
              },
            },
          },
        },
      },
    });
    expect(openKeyboardEditor).toHaveBeenCalledWith({
      phase: "keydown",
      key: "enter",
      actions: {
        toggleAutoMode: {},
      },
    });
    expect(deps.store.closeKeyboardEditor).not.toHaveBeenCalled();
  });
});

describe("deleting a control that is used", () => {
  const SCENE_USAGE = {
    type: "scene",
    id: "scene-1",
    name: "Scene One",
    lines: [],
  };

  // The page on its real store, over a folder of controls.
  const createPage = async ({ usage, folderUsage } = {}) => {
    let state = controlsStore.createInitialState();
    const store = new Proxy(
      {},
      {
        get: (_target, name) => (payload) => {
          if (name.startsWith("select")) {
            return controlsStore[name]({ state, i18n: EN_I18N }, payload);
          }
          let result;
          state = produce(state, (draft) => {
            result = controlsStore[name]({ state: draft }, payload);
          });
          return result;
        },
      },
    );
    const repositoryState = {
      controls: {
        items: {
          "folder-1": { id: "folder-1", type: "folder", name: "Inputs" },
          "control-1": {
            id: "control-1",
            type: "control",
            name: "Control One",
            parentId: "folder-1",
          },
        },
        tree: [{ id: "folder-1", children: [{ id: "control-1" }] }],
      },
    };
    const deps = {
      i18n: EN_I18N,
      store,
      render: vi.fn(),
      refs: { fileExplorer: { selectItem: vi.fn() } },
      appService: {
        showAlert: vi.fn(),
        showToast: vi.fn(),
        reportError: vi.fn(),
      },
      projectService: {
        ensureRepository: vi.fn(async () => {}),
        getState: () => repositoryState,
        getRepositoryState: () => repositoryState,
        getResourceUsage: vi.fn(async () => usage),
        getResourceFolderUsage: vi.fn(async () => folderUsage),
        deleteControlItem: vi.fn(async () => ({ valid: true })),
        prepareResourceUsage: vi.fn(async () => {}),
      },
    };
    await handleDataChanged(deps);

    return {
      deps,
      view: () => controlsStore.selectViewData({ state, i18n: EN_I18N }),
    };
  };

  const deleteFromExplorer = (deps, itemId) =>
    handleFileExplorerAction(deps, {
      _event: { detail: { itemId, item: { value: "delete-item" } } },
    });

  it("starts finding where controls are used when the page opens", async () => {
    const { deps } = await createPage();
    // Opening also focuses the explorer on the next frame.
    vi.stubGlobal("requestAnimationFrame", vi.fn());

    try {
      handleAfterMount(deps);
    } finally {
      vi.unstubAllGlobals();
    }

    expect(deps.projectService.prepareResourceUsage).toHaveBeenCalledOnce();
  });

  it("lists where it is used instead of deleting it from the grid", async () => {
    const { deps, view } = await createPage({
      usage: { usages: [SCENE_USAGE], blocksDelete: true },
    });

    await handleItemDelete(deps, {
      _event: { detail: { itemId: "control-1" } },
    });

    expect(deps.projectService.getResourceUsage).toHaveBeenCalledWith({
      resourceType: "controls",
      resourceId: "control-1",
    });
    expect(view()).toMatchObject({
      blockedDeleteItemId: "control-1",
      blockedDeleteItemName: "Control One",
      blockedDeleteFolderId: undefined,
    });
    expect(deps.render).toHaveBeenCalled();
    expect(deps.projectService.deleteControlItem).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
  });

  it("lists where it is used when deleted from the mobile detail sheet", async () => {
    const { deps, view } = await createPage({
      usage: { usages: [SCENE_USAGE], blocksDelete: true },
    });
    deps.store.setSelectedItemId({ itemId: "control-1" });

    await handleMobileDetailDeleteClick(deps);

    expect(view().blockedDeleteItemId).toBe("control-1");
    expect(deps.projectService.deleteControlItem).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
  });

  it("deletes a control nothing uses", async () => {
    const { deps, view } = await createPage({
      usage: { usages: [], blocksDelete: false },
    });

    await handleItemDelete(deps, {
      _event: { detail: { itemId: "control-1" } },
    });

    expect(view().blockedDeleteItemId).toBeUndefined();
    expect(deps.projectService.deleteControlItem).toHaveBeenCalledWith({
      controlIds: ["control-1"],
    });
  });

  it("lists where it is used when the file explorer deletes it", async () => {
    const { deps, view } = await createPage({
      usage: { usages: [SCENE_USAGE], blocksDelete: true },
    });

    await deleteFromExplorer(deps, "control-1");

    expect(view().blockedDeleteItemId).toBe("control-1");
    expect(deps.projectService.deleteControlItem).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
  });

  it("lists the used controls of a folder instead of deleting it", async () => {
    const { deps, view } = await createPage({
      folderUsage: {
        items: [
          { id: "control-1", name: "Control One", usages: [SCENE_USAGE] },
        ],
        blocksDelete: true,
      },
    });

    await deleteFromExplorer(deps, "folder-1");

    expect(deps.projectService.getResourceFolderUsage).toHaveBeenCalledWith({
      resourceType: "controls",
      folderId: "folder-1",
      characterId: undefined,
    });
    expect(view()).toMatchObject({
      blockedDeleteItemId: undefined,
      blockedDeleteFolderId: "folder-1",
      blockedDeleteFolderName: "Inputs",
    });
    expect(deps.projectService.deleteControlItem).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
  });

  it("closes the list", async () => {
    const { deps, view } = await createPage({
      usage: { usages: [SCENE_USAGE], blocksDelete: true },
    });
    await handleItemDelete(deps, {
      _event: { detail: { itemId: "control-1" } },
    });
    deps.render.mockClear();

    handleBlockedDeleteDialogClose(deps);

    expect(view().blockedDeleteItemId).toBeUndefined();
    expect(deps.render).toHaveBeenCalledOnce();
  });
});
