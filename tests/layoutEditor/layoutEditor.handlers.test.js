import { describe, expect, it, vi } from "vitest";
import { Subject } from "rxjs";
import { produce } from "immer";
import * as panelStore from "../../src/components/layoutEditPanel/layoutEditPanel.store.js";
import {
  handleSoundFormAction,
  handleOptionSelected,
} from "../../src/components/layoutEditPanel/layoutEditPanel.handlers.js";
import { EN_I18N, PT_I18N } from "../support/i18n.js";
import * as layoutEditorStore from "../../src/pages/layoutEditor/layoutEditor.store.js";
import { createLayoutEditorRepositoryStoreData } from "../../src/pages/layoutEditor/support/layoutEditorRepositoryState.js";
import {
  handleBackClick,
  handleBeforeMount,
  handleFileExplorerAction,
  handleFileExplorerItemClick,
  handleFileExplorerVisibilityToggle,
  handleLayoutEditorCanvasBackgroundClick,
  handleLayoutEditorCanvasDragUpdate,
  handleLayoutEditorCanvasMetricsChange,
  handleLayoutEditorCanvasSelectionChange,
  handleLayoutEditPanelUpdateHandler,
  handleMobilePanelModeChange,
  handleNodeDetailBackClick,
  handleNodeMoveNextClick,
  handleNodeMovePreviousClick,
  handleLayoutEditorPreviewDataChange,
  handleRightPanelModeChange,
} from "../../src/pages/layoutEditor/layoutEditor.handlers.js";
import { enqueueLayoutEditorPersistence } from "../../src/pages/layoutEditor/support/layoutEditorPersistenceQueue.js";
import { createRetainedEditHistoryService } from "../../src/deps/services/shared/retainedEditHistoryService.js";

const createLayoutEditorDeps = ({
  pendingPersistPayload,
  updateLayoutElement = vi.fn(async () => ({ valid: true })),
  updateControlElement = vi.fn(async () => ({ valid: true })),
  updateLayoutItem = vi.fn(async () => ({ valid: true })),
  updateControlItem = vi.fn(async () => ({ valid: true })),
  resourceType = "layouts",
  previewData = {
    backgroundImageId: "image-preview",
  },
} = {}) => {
  const state = {
    pendingPersistPayload,
    previewData,
    previewEditVersion: 0,
    previewSavedVersion: 0,
  };

  const store = {
    selectPendingPersistPayload: vi.fn(() => state.pendingPersistPayload),
    setPendingPersistPayload: vi.fn(({ payload } = {}) => {
      state.pendingPersistPayload = payload;
    }),
    clearPendingPersistPayload: vi.fn(({ persistenceRequestId } = {}) => {
      if (
        !persistenceRequestId ||
        state.pendingPersistPayload?.persistenceRequestId ===
          persistenceRequestId
      ) {
        state.pendingPersistPayload = undefined;
      }
    }),
    selectLastPersistErrorAt: vi.fn(() => 0),
    setLastPersistErrorAt: vi.fn(),
    syncRepositoryState: vi.fn(),
    selectLayoutId: vi.fn(() => "layout-1"),
    selectLayoutName: vi.fn(() => "Layout One"),
    selectLayoutResourceType: vi.fn(() => resourceType),
    selectProjectResolution: vi.fn(() => ({ width: 1920, height: 1080 })),
    selectImages: vi.fn(() => ({ items: {}, tree: [] })),
    selectSpritesheetsData: vi.fn(() => ({ items: {}, tree: [] })),
    selectVideosData: vi.fn(() => ({ items: {}, tree: [] })),
    selectParticlesData: vi.fn(() => ({ items: {}, tree: [] })),
    selectLayoutsData: vi.fn(() => ({ items: {}, tree: [] })),
    selectPreviewData: vi.fn(() => state.previewData),
    setPreviewData: vi.fn(({ previewData: nextPreviewData } = {}) => {
      state.previewData = nextPreviewData;
    }),
    markPreviewDataEdited: vi.fn(() => {
      state.previewEditVersion += 1;
    }),
    selectPreviewEditVersion: vi.fn(() => state.previewEditVersion),
    selectUnsavedPreviewData: vi.fn(() =>
      state.previewEditVersion > state.previewSavedVersion
        ? state.previewData
        : undefined,
    ),
    markPreviewDataSaved: vi.fn(({ version } = {}) => {
      state.previewSavedVersion = Math.max(state.previewSavedVersion, version);
    }),
    markPreviewDataSaveFailed: vi.fn(({ version } = {}) => {
      state.previewSavedVersion = Math.max(state.previewSavedVersion, version);
    }),
    selectSelectedItemId: vi.fn(() => undefined),
    selectItemDataById: vi.fn(({ itemId } = {}) => ({
      id: itemId,
      type: "container",
      name: "Container",
      x: 0,
      y: 0,
    })),
    updateSelectedItem: vi.fn(),
    selectLayoutElements: vi.fn(() => ({ items: {}, tree: [] })),
    recordEditHistoryStep: vi.fn(),
    selectEditHistory: vi.fn(() => ({ undo: [], redo: [] })),
    resumeEditHistory: vi.fn(),
    addSavingPersistPayload: vi.fn(),
    removeSavingPersistPayload: vi.fn(),
    setStructureEditRunning: vi.fn(),
    selectIsStructureEditRunning: vi.fn(() => false),
  };

  const appService = {
    ...createRetainedEditHistoryService(),
    getPayload: vi.fn(() => ({
      p: "project-1",
      layoutId: "layout-1",
      resourceType: "layouts",
    })),
    navigate: vi.fn(),
    reportError: vi.fn(),
    showAlert: vi.fn(),
    showAlertWhenIdle: vi.fn(),
    showToast: vi.fn(),
  };

  const projectService = {
    getRepositoryState: vi.fn(() => ({
      layouts: {
        items: {
          "layout-1": {
            elements: {
              items: {
                "item-1": {
                  type: "container",
                  x: 0,
                  y: 0,
                },
              },
            },
          },
        },
      },
      controls: { items: {} },
    })),
    getRepository: vi.fn(async () => ({
      getState: () => ({
        layouts: {
          items: {
            "layout-1": {
              type: "layout",
            },
          },
        },
      }),
    })),
    ensureRepository: vi.fn(async () => {}),
    updateLayoutElement,
    updateControlElement,
    updateLayoutItem,
    updateControlItem,
    createLayoutElement: vi.fn(async () => ({ valid: true })),
    deleteLayoutElement: vi.fn(async () => ({ valid: true })),
    moveLayoutElement: vi.fn(async () => ({ valid: true })),
    createControlElement: vi.fn(async () => ({ valid: true })),
    deleteControlElement: vi.fn(async () => ({ valid: true })),
    moveControlElement: vi.fn(async () => ({ valid: true })),
    requestLayoutThumbnails: vi.fn(async () => {}),
  };

  return {
    appService,
    projectService,
    store,
    render: vi.fn(),
    refs: {
      layoutEditPanel: {
        setTransientValues: vi.fn(),
      },
    },
    subject: {
      dispatch: vi.fn(),
    },
    i18n: EN_I18N,
  };
};

const createDraftReconciliationHarness = (resourceType, initialItem = {}) => {
  const deps = createLayoutEditorDeps({ resourceType });
  let repositoryState = {
    project: { resolution: { width: 1920, height: 1080 } },
    [resourceType]: {
      items: {
        "layout-1": {
          elements: {
            tree: [{ id: "item-1" }],
            items: {
              "item-1": {
                type: "container-ref-save-load-slot",
                name: "Container One",
                x: 0,
                y: 0,
                paginationMode: "continuous",
                ...initialItem,
              },
            },
          },
        },
      },
    },
  };
  let state = layoutEditorStore.createInitialState();
  for (const name of [
    "syncRepositoryState",
    "setSelectedItemId",
    "updateSelectedItem",
    "setPendingPersistPayload",
    "clearPendingPersistPayload",
  ]) {
    deps.store[name] = vi.fn((payload) => {
      state = produce(state, (draft) => {
        layoutEditorStore[name]({ state: draft }, payload);
      });
    });
  }
  for (const name of [
    "selectSelectedItemId",
    "selectSelectedItemData",
    "selectItemDataById",
    "selectImages",
    "selectPendingPersistPayload",
  ]) {
    deps.store[name] = (payload) => layoutEditorStore[name]({ state }, payload);
  }
  const updateElement = vi.fn(async ({ elementId, data, replace }) => {
    repositoryState = produce(repositoryState, (draft) => {
      const items = draft[resourceType].items["layout-1"].elements.items;
      if (replace) {
        items[elementId] = data;
      } else {
        Object.assign(items[elementId], data);
      }
    });
    return { valid: true };
  });
  deps.projectService.updateLayoutElement = updateElement;
  deps.projectService.updateControlElement = updateElement;
  deps.projectService.getRepositoryState = () => repositoryState;
  deps.appService.getPayload = () => ({
    p: "project-1",
    [resourceType === "controls" ? "c" : "l"]: "layout-1",
  });
  deps.store.syncRepositoryState(
    createLayoutEditorRepositoryStoreData({
      repositoryState,
      layoutId: "layout-1",
      resourceType,
    }),
  );
  deps.store.setSelectedItemId({ itemId: "item-1" });
  return {
    deps,
    updateElement,
    savedItem: () =>
      repositoryState[resourceType].items["layout-1"].elements.items["item-1"],
    edit: (name, value) =>
      handleLayoutEditPanelUpdateHandler(deps, {
        _event: { detail: { name, value } },
      }),
  };
};

describe.each(["layouts", "controls"])(
  "layoutEditor %s draft reconciliation",
  (resourceType) => {
    it("supersedes a debounced draft when a newer field is saved immediately", async () => {
      const { deps, edit, savedItem } =
        createDraftReconciliationHarness(resourceType);
      await edit("x", 10);
      await edit("paginationMode", "paginated");

      expect(savedItem()).toMatchObject({ x: 10, paginationMode: "paginated" });
      expect(deps.store.selectSelectedItemData()).toMatchObject({
        x: 10,
        paginationMode: "paginated",
      });
      expect(deps.store.selectPendingPersistPayload()).toBeUndefined();

      await edit("x", 20);
      await handleBackClick(deps);
      expect(savedItem()).toMatchObject({ x: 20, paginationMode: "paginated" });
    });

    it("retains edits made while an immediate save is in flight", async () => {
      const { deps, edit, savedItem, updateElement } =
        createDraftReconciliationHarness(resourceType);
      const persist = updateElement.getMockImplementation();
      let release;
      const saveReady = new Promise((resolve) => {
        release = resolve;
      });
      updateElement.mockImplementationOnce(async (payload) => {
        await saveReady;
        return persist(payload);
      });
      await edit("x", 10);
      const saving = edit("paginationMode", "paginated");
      await vi.waitFor(() => expect(updateElement).toHaveBeenCalledTimes(1));
      await edit("x", 20);
      const pending = deps.store.selectPendingPersistPayload();
      release();
      await saving;

      expect(savedItem()).toMatchObject({ x: 10, paginationMode: "paginated" });
      expect(deps.store.selectSelectedItemData()).toMatchObject({
        x: 20,
        paginationMode: "paginated",
      });
      expect(deps.store.selectPendingPersistPayload()).toEqual(pending);
      await handleBackClick(deps);
      expect(savedItem()).toMatchObject({ x: 20, paginationMode: "paginated" });
    });

    it("accepts refreshed fields once the pending save is acknowledged", async () => {
      const { deps, edit, savedItem, updateElement } =
        createDraftReconciliationHarness(resourceType);
      const persist = updateElement.getMockImplementation();
      updateElement.mockImplementationOnce(async (payload) => {
        const result = await persist(payload);
        await persist({ elementId: "item-1", data: { name: "Container Two" } });
        return result;
      });
      await edit("x", 10);
      await handleBackClick(deps);

      expect(deps.store.selectPendingPersistPayload()).toBeUndefined();
      expect(deps.store.selectSelectedItemData().name).toBe("Container Two");
      await edit("x", 20);
      await handleBackClick(deps);
      expect(savedItem()).toMatchObject({ x: 20, name: "Container Two" });
    });
  },
);

describe("layoutEditor.handleFileExplorerVisibilityToggle", () => {
  it("optimistically updates and persists element visibility", async () => {
    const updateLayoutElement = vi.fn(async () => ({ valid: true }));
    const deps = createLayoutEditorDeps({ updateLayoutElement });

    await handleFileExplorerVisibilityToggle(deps, {
      _event: {
        detail: {
          itemId: "item-1",
          hidden: true,
        },
      },
    });

    expect(deps.store.updateSelectedItem).toHaveBeenCalledWith({
      itemId: "item-1",
      updatedItem: {
        id: "item-1",
        type: "container",
        name: "Container",
        x: 0,
        y: 0,
        hidden: true,
      },
    });
    expect(updateLayoutElement).toHaveBeenCalledWith({
      layoutId: "layout-1",
      elementId: "item-1",
      data: {
        hidden: true,
      },
      replace: false,
    });
    expect(deps.render).toHaveBeenCalled();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
  });

  it("rolls back the optimistic state when visibility persistence fails", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const updateLayoutElement = vi.fn(async () => ({
      valid: false,
      error: {
        message: "model rejected update",
      },
    }));
    const deps = createLayoutEditorDeps({ updateLayoutElement });

    await handleFileExplorerVisibilityToggle(deps, {
      _event: {
        detail: {
          itemId: "item-1",
          hidden: true,
        },
      },
    });

    expect(deps.store.updateSelectedItem).toHaveBeenLastCalledWith({
      itemId: "item-1",
      updatedItem: {
        id: "item-1",
        type: "container",
        name: "Container",
        x: 0,
        y: 0,
      },
    });
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: "Failed to update element visibility.",
      title: "Error",
    });
    expect(consoleError).toHaveBeenCalledWith(
      "[layoutEditor] Element visibility update was rejected",
      expect.objectContaining({
        itemId: "item-1",
        layoutId: "layout-1",
      }),
    );
    consoleError.mockRestore();
  });

  it("persists visibility through the control element command", async () => {
    const updateControlElement = vi.fn(async () => ({ valid: true }));
    const deps = createLayoutEditorDeps({
      resourceType: "controls",
      updateControlElement,
    });

    await handleFileExplorerVisibilityToggle(deps, {
      _event: {
        detail: {
          itemId: "item-1",
          hidden: true,
        },
      },
    });

    expect(updateControlElement).toHaveBeenCalledWith({
      controlId: "layout-1",
      elementId: "item-1",
      data: {
        hidden: true,
      },
      replace: false,
    });
  });

  it("flushes edits queued during an in-flight save before visibility", async () => {
    let releaseFirstPersist;
    const firstPersistReleased = new Promise((resolve) => {
      releaseFirstPersist = resolve;
    });
    let markFirstPersistStarted;
    const firstPersistStarted = new Promise((resolve) => {
      markFirstPersistStarted = resolve;
    });
    const updateLayoutElement = vi.fn(async () => {
      if (updateLayoutElement.mock.calls.length === 1) {
        markFirstPersistStarted();
        await firstPersistReleased;
      }
      return { valid: true };
    });
    const deps = createLayoutEditorDeps({
      pendingPersistPayload: {
        layoutId: "layout-1",
        resourceType: "layouts",
        selectedItemId: "item-1",
        updatedItem: {
          id: "item-1",
          type: "container",
          x: 12,
          y: 0,
        },
        persistenceRequestId: "persist-before-visibility",
      },
      updateLayoutElement,
    });

    const visibilityPromise = handleFileExplorerVisibilityToggle(deps, {
      _event: {
        detail: {
          itemId: "item-1",
          hidden: true,
        },
      },
    });
    await firstPersistStarted;

    handleLayoutEditorCanvasDragUpdate(deps, {
      _event: {
        detail: {
          itemId: "item-1",
          updatedItem: {
            id: "item-1",
            type: "container",
            x: 24,
            y: 0,
          },
        },
      },
    });
    releaseFirstPersist();
    await visibilityPromise;

    expect(updateLayoutElement).toHaveBeenNthCalledWith(1, {
      layoutId: "layout-1",
      elementId: "item-1",
      data: {
        x: 12,
      },
      replace: false,
    });
    expect(updateLayoutElement).toHaveBeenNthCalledWith(2, {
      layoutId: "layout-1",
      elementId: "item-1",
      data: {
        x: 24,
      },
      replace: false,
    });
    expect(updateLayoutElement).toHaveBeenNthCalledWith(3, {
      layoutId: "layout-1",
      elementId: "item-1",
      data: {
        hidden: true,
      },
      replace: false,
    });
  });
});

describe("layoutEditor.handleLayoutEditorCanvasDragUpdate", () => {
  it("updates changed canvas values in the detail panel while persistence stays queued", () => {
    const updateLayoutElement = vi.fn(async () => ({ valid: true }));
    const deps = createLayoutEditorDeps({ updateLayoutElement });
    deps.store.selectItemDataById.mockReturnValue({
      id: "item-1",
      type: "container",
      x: 10,
      y: 20,
      width: 100,
      height: 50,
      rotation: 10,
    });

    handleLayoutEditorCanvasDragUpdate(deps, {
      _event: {
        detail: {
          itemId: "item-1",
          updatedItem: {
            id: "item-1",
            type: "container",
            x: 12,
            y: 24,
            width: 120,
            height: 60,
            rotation: 12.35,
          },
        },
      },
    });

    expect(deps.refs.layoutEditPanel.setTransientValues).toHaveBeenCalledWith({
      values: {
        x: 12,
        y: 24,
        width: 120,
        height: 60,
        rotation: 12.35,
      },
    });
    expect(deps.render).not.toHaveBeenCalled();
    expect(updateLayoutElement).not.toHaveBeenCalled();
    expect(deps.subject.dispatch).toHaveBeenCalledWith(
      "layoutEditor.updateElement",
      expect.objectContaining({
        selectedItemId: "item-1",
        updatedItem: expect.objectContaining({
          x: 12,
          y: 24,
          width: 120,
          height: 60,
          rotation: 12.35,
        }),
      }),
    );
  });

  it("updates only canvas values that changed during the drag", () => {
    const deps = createLayoutEditorDeps();
    deps.store.selectItemDataById.mockReturnValue({
      id: "item-1",
      type: "container",
      x: 0,
      y: 5,
      width: 100,
      height: 40,
      rotation: 10,
    });

    handleLayoutEditorCanvasDragUpdate(deps, {
      _event: {
        detail: {
          itemId: "item-1",
          updatedItem: {
            id: "item-1",
            type: "container",
            x: 20,
            y: 5,
            width: 100,
            height: 40,
            rotation: 10,
          },
        },
      },
    });

    expect(deps.refs.layoutEditPanel.setTransientValues).toHaveBeenCalledWith({
      values: {
        x: 20,
      },
    });
  });
});

describe("layoutEditor.handleBackClick", () => {
  it("flushes a pending debounced change before navigating back", async () => {
    const updateLayoutElement = vi.fn(async () => ({ valid: true }));
    const deps = createLayoutEditorDeps({
      pendingPersistPayload: {
        layoutId: "layout-1",
        resourceType: "layouts",
        selectedItemId: "item-1",
        updatedItem: {
          id: "item-1",
          type: "container",
          x: 24,
          y: 0,
        },
        persistenceRequestId: "persist-1",
      },
      updateLayoutElement,
    });

    await handleBackClick(deps);

    expect(updateLayoutElement).toHaveBeenCalledWith({
      layoutId: "layout-1",
      elementId: "item-1",
      data: {
        x: 24,
      },
      replace: false,
    });
    expect(deps.store.clearPendingPersistPayload).toHaveBeenCalledWith({
      persistenceRequestId: "persist-1",
    });
    expect(deps.appService.navigate).toHaveBeenCalledWith(
      "/project/layouts",
      {
        p: "project-1",
      },
      {
        historyMode: "replace",
      },
    );
  });

  it("drops the edit that failed to save, says so in the user's language, and does not navigate", async () => {
    const updateLayoutElement = vi.fn(async () => ({
      valid: false,
      error: {
        message: "save failed",
      },
    }));
    const deps = createLayoutEditorDeps({
      pendingPersistPayload: {
        layoutId: "layout-1",
        resourceType: "layouts",
        selectedItemId: "item-1",
        updatedItem: {
          id: "item-1",
          type: "container",
          x: 24,
          y: 0,
        },
        persistenceRequestId: "persist-2",
      },
      updateLayoutElement,
    });

    await handleBackClick(deps);

    expect(deps.appService.showAlertWhenIdle).toHaveBeenCalledWith({
      message:
        "Your latest changes to element “Container” in layout “Layout One” could not be saved and were removed. Please enter them again.\n\nDetails:\nsave failed",
      title: "Error",
    });
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
    expect(deps.appService.reportError).toHaveBeenCalledWith(
      expect.objectContaining({ message: "save failed" }),
      { operation: "layoutEditor.saveElement" },
    );
    expect(deps.store.selectPendingPersistPayload()).toBeUndefined();
    expect(deps.store.syncRepositoryState).toHaveBeenCalled();
    expect(deps.appService.navigate).not.toHaveBeenCalled();

    // The edit is not saved again, and the page can be left.
    await handleBackClick(deps);

    expect(updateLayoutElement).toHaveBeenCalledTimes(1);
    expect(deps.appService.navigate).toHaveBeenCalledTimes(1);
  });

  it("names the control when the edit that failed to save belongs to one", async () => {
    const updateControlElement = vi.fn(async () => {
      throw new Error("database is locked");
    });
    const deps = createLayoutEditorDeps({
      resourceType: "controls",
      pendingPersistPayload: {
        layoutId: "layout-1",
        resourceType: "controls",
        selectedItemId: "item-1",
        updatedItem: { id: "item-1", type: "container", x: 24, y: 0 },
        persistenceRequestId: "persist-3",
      },
      updateControlElement,
    });
    deps.store.selectLayoutName.mockReturnValue("Control One");
    deps.projectService.getRepositoryState.mockReturnValue({
      layouts: { items: {} },
      controls: {
        items: {
          "layout-1": {
            elements: {
              items: { "item-1": { type: "container", x: 0, y: 0 } },
            },
          },
        },
      },
    });

    await handleBackClick(deps);

    expect(deps.appService.showAlertWhenIdle).toHaveBeenCalledWith({
      message:
        "Your latest changes to element “Container” in control “Control One” could not be saved and were removed. Please enter them again.\n\nDetails:\ndatabase is locked",
      title: "Error",
    });
    expect(deps.store.selectPendingPersistPayload()).toBeUndefined();
  });

  it("flushes the latest canvas drag change before navigating back", async () => {
    const updateLayoutElement = vi.fn(async () => ({ valid: true }));
    const deps = createLayoutEditorDeps({
      updateLayoutElement,
    });

    handleLayoutEditorCanvasDragUpdate(deps, {
      _event: {
        detail: {
          itemId: "item-1",
          updatedItem: {
            id: "item-1",
            type: "container",
            x: 42,
            y: 0,
          },
        },
      },
    });

    await handleBackClick(deps);

    expect(deps.store.setPendingPersistPayload).toHaveBeenCalled();
    expect(deps.subject.dispatch).toHaveBeenCalledWith(
      "layoutEditor.updateElement",
      expect.objectContaining({
        layoutId: "layout-1",
        resourceType: "layouts",
        selectedItemId: "item-1",
        updatedItem: {
          id: "item-1",
          type: "container",
          x: 42,
          y: 0,
        },
      }),
    );
    expect(updateLayoutElement).toHaveBeenCalledWith({
      layoutId: "layout-1",
      elementId: "item-1",
      data: {
        x: 42,
      },
      replace: false,
    });
    expect(deps.appService.navigate).toHaveBeenCalledWith(
      "/project/layouts",
      {
        p: "project-1",
      },
      {
        historyMode: "replace",
      },
    );
  });

  it("does not navigate when an in-flight immediate save fails", async () => {
    let resolveTask;
    const taskFinished = new Promise((resolve) => {
      resolveTask = resolve;
    });
    const deps = createLayoutEditorDeps();

    void enqueueLayoutEditorPersistence({
      owner: deps.projectService,
      task: async () => {
        await taskFinished;
        return {
          ok: false,
        };
      },
    });

    const backPromise = handleBackClick(deps);
    resolveTask();
    await backPromise;

    expect(deps.appService.navigate).not.toHaveBeenCalled();
  });
});

describe("layoutEditor preview autosave", () => {
  // A mounted editor, with the page's subject, and its hook for leaving.
  const mountEditor = (options) => {
    const deps = createLayoutEditorDeps(options);
    const subject = new Subject();
    subject.dispatch = vi.fn((action, payload) =>
      subject.next({ action, payload }),
    );
    deps.subject = subject;
    let beforeNavigation;
    let hasUnsavedChanges;
    deps.appService.registerBeforeNavigation = vi.fn((callback, options) => {
      beforeNavigation = callback;
      hasUnsavedChanges = options.hasUnsavedChanges;
      return vi.fn();
    });
    deps.browserEventsClient = {
      subscribeWindowEvent: vi.fn(() => vi.fn()),
    };
    deps.store.setUiConfig = vi.fn();
    deps.store.selectIsTouchMode = vi.fn(() => false);
    const cleanup = handleBeforeMount(deps);
    return {
      deps,
      cleanup,
      leave: (navigation) => beforeNavigation(navigation),
      hasUnsavedChanges: () => hasUnsavedChanges(),
    };
  };
  const changePreview = (deps, previewData, { edited = true } = {}) =>
    handleLayoutEditorPreviewDataChange(deps, {
      _event: { detail: { previewData, edited } },
    });

  it("saves the preview data on its own a moment after it changes, outside the undo history", async () => {
    vi.useFakeTimers();
    try {
      const { deps, cleanup } = mountEditor();
      const { updateLayoutItem } = deps.projectService;

      changePreview(deps, { backgroundImageId: "image-two" });
      const previewData = {
        backgroundImageId: "image-two",
        runtime: { autoMode: true },
      };
      changePreview(deps, previewData);
      expect(updateLayoutItem).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(500);

      expect(updateLayoutItem).toHaveBeenCalledTimes(1);
      expect(updateLayoutItem).toHaveBeenCalledWith({
        layoutId: "layout-1",
        data: { preview: previewData },
      });
      expect(deps.store.recordEditHistoryStep).not.toHaveBeenCalled();

      // What is saved is not saved again on leaving.
      await handleBackClick(deps);
      await cleanup();
      expect(updateLayoutItem).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("saves nothing for preview data the Preview derives on its own, as when it opens", async () => {
    const { deps, leave } = mountEditor();

    changePreview(
      deps,
      {
        backgroundImageId: "image-preview",
        dialogue: { content: [{ text: "This is a sample dialogue content." }] },
      },
      { edited: false },
    );
    await leave({});

    expect(deps.store.selectPreviewData()).toMatchObject({
      dialogue: { content: [{ text: "This is a sample dialogue content." }] },
    });
    expect(deps.subject.dispatch).not.toHaveBeenCalled();
    expect(deps.projectService.updateLayoutItem).not.toHaveBeenCalled();
  });

  it("saves an edit undone while the save of the edit ran", async () => {
    const { deps, leave, hasUnsavedChanges } = mountEditor();
    expect(hasUnsavedChanges()).toBe(false);
    let finishSave;
    deps.projectService.updateLayoutItem.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishSave = () => resolve({ valid: true });
        }),
    );

    changePreview(deps, { backgroundImageId: "image-two" });
    expect(hasUnsavedChanges()).toBe(true);
    const saving = leave({});
    await vi.waitFor(() =>
      expect(deps.projectService.updateLayoutItem).toHaveBeenCalledOnce(),
    );
    // Back to how it opened, while image-two saves.
    changePreview(deps, { backgroundImageId: "image-preview" });
    finishSave();
    await saving;
    expect(hasUnsavedChanges()).toBe(true);
    await leave({});
    expect(hasUnsavedChanges()).toBe(false);

    expect(
      deps.projectService.updateLayoutItem.mock.calls.map(
        ([{ data }]) => data.preview.backgroundImageId,
      ),
    ).toEqual(["image-two", "image-preview"]);
    expect(deps.store.selectUnsavedPreviewData()).toBeUndefined();
  });

  it("saves a changed preview at once on leaving, then asks for the layout's thumbnail", async () => {
    const { deps, leave } = mountEditor();
    const { requestLayoutThumbnails, updateLayoutItem } = deps.projectService;
    const previewData = { backgroundImageId: "image-two" };

    changePreview(deps, previewData);
    await leave({});

    expect(updateLayoutItem).toHaveBeenCalledWith({
      layoutId: "layout-1",
      data: { preview: previewData },
    });
    expect(requestLayoutThumbnails).toHaveBeenCalledWith({
      layoutIds: ["layout-1"],
    });
    expect(updateLayoutItem.mock.invocationCallOrder[0]).toBeLessThan(
      requestLayoutThumbnails.mock.invocationCallOrder[0],
    );
  });

  it("asks for no thumbnail for the background or quitting", async () => {
    const { deps, leave } = mountEditor();

    changePreview(deps, { backgroundImageId: "image-two" });
    await leave({ reason: "background" });
    await leave({ reason: "quit" });

    expect(deps.projectService.updateLayoutItem).toHaveBeenCalledTimes(1);
    expect(deps.projectService.requestLayoutThumbnails).not.toHaveBeenCalled();
  });

  it("saves a control's preview through the control command, and asks for no thumbnail", async () => {
    const { deps, leave } = mountEditor({ resourceType: "controls" });
    const previewData = { backgroundImageId: "image-two" };

    changePreview(deps, previewData);
    await leave({});

    expect(deps.projectService.updateControlItem).toHaveBeenCalledWith({
      controlId: "layout-1",
      data: { preview: previewData },
    });
    expect(deps.projectService.updateLayoutItem).not.toHaveBeenCalled();
    expect(deps.projectService.requestLayoutThumbnails).not.toHaveBeenCalled();
  });

  it("does not save a preview that failed to save again, and says so without stopping the page from being left", async () => {
    const { deps, leave } = mountEditor({
      updateLayoutItem: vi.fn(async () => ({ valid: false })),
    });

    changePreview(deps, { backgroundImageId: "image-two" });
    await leave({});
    await leave({});

    expect(deps.projectService.updateLayoutItem).toHaveBeenCalledTimes(1);
    expect(deps.appService.showAlertWhenIdle).toHaveBeenCalledWith({
      message:
        "Failed to save layout preview.\n\nDetails:\nFailed to save layout preview.",
      title: "Error",
    });
    expect(deps.appService.reportError).toHaveBeenCalledWith(
      expect.objectContaining({ message: "Failed to save layout preview." }),
      { operation: "layoutEditor.savePreview" },
    );
    expect(deps.store.markPreviewDataSaved).not.toHaveBeenCalled();
    expect(deps.store.selectUnsavedPreviewData()).toBeUndefined();
    expect(deps.projectService.requestLayoutThumbnails).toHaveBeenCalledTimes(
      2,
    );
  });
});

describe.each(["layouts", "controls"])(
  "layoutEditor %s revealing sound persistence",
  (resourceType) => {
    const createSoundHarness = (stopTiming = "immediate") => {
      const harness = createDraftReconciliationHarness(resourceType, {
        type: "text-revealing",
        revealSoundId: "sound-one",
        revealSoundStopTiming: stopTiming,
      });
      let panelState = panelStore.createInitialState();
      const pendingUpdates = [];
      const panel = {
        store: {},
        render: vi.fn(),
        dispatchEvent: (event) => {
          pendingUpdates.push(
            handleLayoutEditPanelUpdateHandler(harness.deps, { _event: event }),
          );
        },
      };
      for (const name of [
        "selectValues",
        "selectSoundFormDialog",
        "openSoundFormDialog",
        "closeSoundFormDialog",
        "updateValueProperty",
        "setSoundFormDialogSoundId",
        "closePopoverForm",
      ]) {
        panel.store[name] = (payload) =>
          panelStore[name]({ state: panelState }, payload);
      }
      const reselect = () => {
        harness.deps.store.setSelectedItemId({ itemId: undefined });
        harness.deps.store.syncRepositoryState(
          createLayoutEditorRepositoryStoreData({
            repositoryState: harness.deps.projectService.getRepositoryState(),
            layoutId: "layout-1",
            resourceType,
          }),
        );
        harness.deps.store.setSelectedItemId({ itemId: "item-1" });
        panelState = panelStore.createInitialState();
        panelStore.setValues(
          { state: panelState },
          {
            values: harness.deps.store.selectSelectedItemData(),
          },
        );
        panel.store.openSoundFormDialog({
          name: "revealSoundId",
          stopTimingName: "revealSoundStopTiming",
        });
        return panel.store.selectSoundFormDialog();
      };
      reselect();
      return {
        ...harness,
        panel,
        reselect,
        save: async (stopTiming) => {
          panel.store.setSoundFormDialogSoundId({ soundId: "sound-two" });
          handleSoundFormAction(panel, {
            _event: { detail: { actionId: "submit", values: { stopTiming } } },
          });
          await Promise.all(pendingUpdates);
          await handleBackClick(harness.deps);
        },
        remove: async () => {
          handleOptionSelected(panel, {
            _event: {
              currentTarget: { dataset: { name: "revealSoundId" } },
              detail: { item: { value: "" } },
            },
          });
          await Promise.all(pendingUpdates);
          await handleBackClick(harness.deps);
        },
      };
    };

    it("saves Loop End through panel events and restores it on reselection", async () => {
      const { save, savedItem, reselect } = createSoundHarness();
      await save("loopEnd");
      expect(savedItem()).toMatchObject({
        revealSoundId: "sound-two",
        revealSoundStopTiming: "loopEnd",
      });
      expect(reselect()).toMatchObject({
        selectedSoundId: "sound-two",
        stopTiming: "loopEnd",
      });
      await save("immediate");
      expect(savedItem().revealSoundStopTiming).toBe("immediate");
      expect(reselect().stopTiming).toBe("immediate");
    });

    it("removes the saved Stop setting so a new sound uses Immediate", async () => {
      const { save, remove, savedItem, reselect } =
        createSoundHarness("loopEnd");
      await remove();
      expect(savedItem()).not.toHaveProperty("revealSoundId");
      expect(savedItem()).not.toHaveProperty("revealSoundStopTiming");
      const dialog = reselect();
      expect(dialog.stopTiming).toBe("immediate");
      await save(dialog.stopTiming);
      expect(savedItem()).toMatchObject({
        revealSoundId: "sound-two",
        revealSoundStopTiming: "immediate",
      });
    });

    it.each([undefined, "", "invalid"])(
      "normalizes invalid Stop value %s before persistence",
      async (value) => {
        const { save, savedItem } = createSoundHarness("loopEnd");
        await save(value);
        expect(savedItem().revealSoundStopTiming).toBe("immediate");
      },
    );
  },
);

describe("layoutEditor.handleLayoutEditPanelUpdateHandler", () => {
  it("queues click sound ID and volume in one atomic update", async () => {
    const updateLayoutElement = vi.fn(async () => ({ valid: true }));
    const deps = createLayoutEditorDeps({
      updateLayoutElement,
    });
    const currentElement = {
      id: "item-1",
      type: "text",
      name: "Dialogue Text",
      clickSoundId: "sound-old",
      click: {
        payload: {
          action: "next",
        },
        soundVolume: 20,
      },
    };

    deps.store.selectSelectedItemId = vi.fn(() => "item-1");
    deps.store.selectSelectedItemData = vi.fn(() => currentElement);
    deps.store.selectImages = vi.fn(() => ({ items: {}, tree: [] }));

    await handleLayoutEditPanelUpdateHandler(deps, {
      _event: {
        detail: {
          name: "clickSoundId",
          value: "sound-new",
          formValues: {
            ...currentElement,
            clickSoundId: "sound-new",
            click: {
              ...currentElement.click,
              soundVolume: 65,
            },
          },
        },
      },
    });

    const expectedUpdatedItem = expect.objectContaining({
      clickSoundId: "sound-new",
      click: {
        payload: {
          action: "next",
        },
        soundVolume: 65,
      },
    });
    expect(deps.store.updateSelectedItem).toHaveBeenCalledWith({
      updatedItem: expectedUpdatedItem,
    });
    expect(deps.subject.dispatch).toHaveBeenCalledTimes(1);
    expect(deps.subject.dispatch).toHaveBeenCalledWith(
      "layoutEditor.updateElement",
      expect.objectContaining({
        updatedItem: expectedUpdatedItem,
      }),
    );
    expect(updateLayoutElement).not.toHaveBeenCalled();
  });

  it("applies the other scale a kept aspect ratio moves with the change", async () => {
    const deps = createLayoutEditorDeps({
      updateLayoutElement: vi.fn(async () => ({ valid: true })),
    });
    const currentElement = {
      id: "item-1",
      type: "sprite",
      name: "Sprite",
      scaleX: 1,
      scaleY: 1,
    };
    deps.store.selectSelectedItemId = vi.fn(() => "item-1");
    deps.store.selectSelectedItemData = vi.fn(() => currentElement);
    deps.store.selectImages = vi.fn(() => ({ items: {}, tree: [] }));

    await handleLayoutEditPanelUpdateHandler(deps, {
      _event: {
        detail: {
          name: "scaleX",
          value: 1.5,
          linkedValues: { scaleY: 1.5 },
          formValues: { ...currentElement, scaleX: 1.5, scaleY: 1.5 },
        },
      },
    });

    expect(deps.store.updateSelectedItem).toHaveBeenCalledWith({
      updatedItem: expect.objectContaining({ scaleX: 1.5, scaleY: 1.5 }),
    });
  });

  it("persists text reveal indicator visual updates immediately", async () => {
    const updateLayoutElement = vi.fn(async () => ({ valid: true }));
    const deps = createLayoutEditorDeps({
      updateLayoutElement,
    });
    const currentElement = {
      id: "item-1",
      type: "text-revealing-ref-dialogue-content",
      name: "Dialogue Text",
    };

    deps.store.selectSelectedItemId = vi.fn(() => "item-1");
    deps.store.selectSelectedItemData = vi.fn(() => currentElement);
    deps.store.selectImages = vi.fn(() => ({
      items: {
        "image-indicator": {
          id: "image-indicator",
          type: "image",
          fileId: "file-indicator",
        },
      },
      tree: [{ id: "image-indicator" }],
    }));
    deps.projectService.getRepositoryState = vi.fn(() => ({
      images: {
        items: {
          "image-indicator": {
            id: "image-indicator",
            type: "image",
            fileId: "file-indicator",
          },
        },
        tree: [{ id: "image-indicator" }],
      },
      layouts: {
        items: {
          "layout-1": {
            elements: {
              items: {
                "item-1": {
                  type: "text-revealing-ref-dialogue-content",
                  name: "Dialogue Text",
                },
              },
            },
          },
        },
      },
      controls: { items: {} },
    }));

    await handleLayoutEditPanelUpdateHandler(deps, {
      _event: {
        detail: {
          name: "indicator",
          value: {
            revealing: {
              imageId: "image-indicator",
              width: 24,
              height: 20,
              offsetX: 12,
              offsetY: 2,
            },
          },
          formValues: {
            ...currentElement,
            indicator: {
              revealing: {
                imageId: "image-indicator",
                width: 24,
                height: 20,
                offsetX: 12,
                offsetY: 2,
              },
            },
          },
        },
      },
    });

    expect(deps.store.updateSelectedItem).toHaveBeenCalledWith({
      updatedItem: {
        ...currentElement,
        indicator: {
          revealing: {
            imageId: "image-indicator",
            width: 24,
            height: 20,
            offsetX: 12,
            offsetY: 2,
          },
        },
      },
    });
    expect(updateLayoutElement).toHaveBeenCalledWith({
      layoutId: "layout-1",
      elementId: "item-1",
      data: {
        indicator: {
          revealing: {
            imageId: "image-indicator",
            width: 24,
            height: 20,
            offsetX: 12,
            offsetY: 2,
          },
        },
      },
      replace: false,
    });
  });
});

describe("layoutEditor.handleFileExplorerAction", () => {
  it.each([
    [{ width: 800, height: 450 }, 800, 450],
    [{ width: 800 }, 640, 360],
  ])(
    "creates a video with resource dimensions or the fallback",
    async (size, width, height) => {
      vi.useFakeTimers();
      try {
        const deps = createLayoutEditorDeps();
        deps.store.selectVideosData = vi.fn(() => ({
          items: { "video-one": { type: "video", name: "Video One", ...size } },
          tree: [{ id: "video-one" }],
        }));
        deps.store.selectProjectResolution = vi.fn(() => ({
          width: 1920,
          height: 1080,
        }));
        deps.store.setSelectedItemId = vi.fn();
        deps.store.setDetailPanelSelectedItemId = vi.fn();
        deps.store.setRightPanelMode = vi.fn();
        deps.refs.fileExplorer = { selectItem: vi.fn() };
        deps.appService.showFormDialog = vi.fn(async () => ({
          actionId: "submit",
          values: { name: "Video One", videoId: "video-one" },
        }));
        await handleFileExplorerAction(deps, {
          _event: {
            detail: {
              item: { value: { action: "new-child-item", type: "video" } },
            },
          },
        });
        expect(deps.projectService.createLayoutElement).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              type: "video",
              videoId: "video-one",
              width,
              height,
              loop: true,
              volume: 100,
              aspectRatioLock: width / height,
            }),
          }),
        );
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("creates image elements at the top of the selected parent", async () => {
    vi.useFakeTimers();
    const createLayoutElement = vi.fn(async () => ({ valid: true }));
    const deps = createLayoutEditorDeps();
    let selectedItemId;
    deps.appService.showComponentDialog = vi.fn(async () => ({
      actionId: "create",
      values: {
        name: "Hero Image",
        imageId: "image-1",
      },
    }));
    deps.projectService.createLayoutElement = createLayoutElement;
    deps.store.selectProjectResolution = vi.fn(() => ({
      width: 1920,
      height: 1080,
    }));
    deps.store.selectImages = vi.fn(() => ({
      items: {
        "image-1": {
          id: "image-1",
          width: 320,
          height: 160,
        },
      },
      tree: [{ id: "image-1" }],
    }));
    deps.store.selectSelectedItemId = vi.fn(() => selectedItemId);
    deps.store.setSelectedItemId = vi.fn(({ itemId } = {}) => {
      selectedItemId = itemId;
    });
    deps.store.setDetailPanelSelectedItemId = vi.fn();
    deps.store.setRightPanelMode = vi.fn();
    deps.refs.fileExplorer = {
      selectItem: vi.fn(),
    };

    try {
      await handleFileExplorerAction(deps, {
        _event: {
          detail: {
            itemId: "parent-1",
            item: {
              value: {
                action: "new-child-item",
                type: "sprite",
              },
            },
          },
        },
      });

      expect(createLayoutElement).toHaveBeenCalledWith({
        layoutId: "layout-1",
        elementId: expect.any(String),
        data: expect.objectContaining({
          type: "sprite",
          name: "Hero Image",
          imageId: "image-1",
        }),
        parentId: "parent-1",
        position: "first",
      });
      const createdElementId = createLayoutElement.mock.calls[0][0].elementId;
      expect(deps.store.setSelectedItemId).toHaveBeenCalledWith({
        itemId: createdElementId,
      });
      expect(deps.store.setDetailPanelSelectedItemId).toHaveBeenCalledWith({
        itemId: createdElementId,
      });
      expect(deps.refs.fileExplorer.selectItem).not.toHaveBeenCalled();

      vi.advanceTimersByTime(32);

      expect(deps.refs.fileExplorer.selectItem).toHaveBeenCalledWith({
        itemId: createdElementId,
      });
      expect(deps.render.mock.invocationCallOrder[0]).toBeLessThan(
        deps.refs.fileExplorer.selectItem.mock.invocationCallOrder[0],
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("names the parts of a new save/load slot in the app's language", async () => {
    const createLayoutElement = vi.fn(async () => ({ valid: true }));
    const deps = createLayoutEditorDeps();
    deps.i18n = PT_I18N;
    deps.projectService.createLayoutElement = createLayoutElement;
    deps.store.selectProjectResolution = vi.fn(() => ({
      width: 1920,
      height: 1080,
    }));
    deps.store.setSelectedItemId = vi.fn();
    deps.store.setDetailPanelSelectedItemId = vi.fn();
    deps.store.setRightPanelMode = vi.fn();

    await handleFileExplorerAction(deps, {
      _event: {
        detail: {
          item: {
            value: {
              action: "new-child-item",
              type: "container-ref-save-load-slot",
            },
          },
        },
      },
    });

    const createdNames = createLayoutElement.mock.calls.map(
      ([payload]) => payload.data.name,
    );
    expect(createdNames).toEqual([
      PT_I18N.layoutEditorPage.containerSaveLoadSlotMenuItem,
      PT_I18N.layoutEditorPage.imageSaveImageMenuItem,
      PT_I18N.layoutEditorPage.textSaveDateMenuItem,
    ]);
  });
});

describe("layoutEditor.handleLayoutEditorCanvasMetricsChange", () => {
  it("skips syncing panel metrics while the deferred detail panel selection is still pending", () => {
    const deps = {
      store: {
        selectSelectedItemId: vi.fn(() => "selected-item"),
        selectDetailPanelSelectedItemId: vi.fn(() => "stale-panel-item"),
        selectSelectedElementMetrics: vi.fn(),
        setSelectedElementMetrics: vi.fn(),
      },
      refs: {
        layoutEditPanel: {
          getSelectedElementMetrics: vi.fn(() => ({
            id: "stale-panel-item",
            width: 20,
            height: 20,
          })),
          setSelectedElementMetrics: vi.fn(),
        },
      },
    };

    handleLayoutEditorCanvasMetricsChange(deps, {
      _event: {
        detail: {
          itemId: "selected-item",
          metrics: {
            id: "selected-item",
            width: 76,
            height: 54,
          },
        },
      },
    });

    expect(deps.store.setSelectedElementMetrics).toHaveBeenCalledWith({
      metrics: {
        id: "selected-item",
        width: 76,
        height: 54,
      },
    });
    expect(
      deps.refs.layoutEditPanel.setSelectedElementMetrics,
    ).not.toHaveBeenCalled();
  });

  it("accepts metrics for a repeated occurrence of the selected authored item", () => {
    const metrics = {
      id: "selected-item-instance-2",
      width: 76,
      height: 54,
    };
    const deps = {
      store: {
        selectSelectedItemId: vi.fn(() => "selected-item"),
        selectDetailPanelSelectedItemId: vi.fn(() => "selected-item"),
        selectSelectedElementMetrics: vi.fn(),
        setSelectedElementMetrics: vi.fn(),
      },
      refs: {
        layoutEditPanel: {
          getSelectedElementMetrics: vi.fn(),
          setSelectedElementMetrics: vi.fn(),
        },
      },
    };

    handleLayoutEditorCanvasMetricsChange(deps, {
      _event: {
        detail: {
          itemId: "selected-item",
          metrics,
        },
      },
    });

    expect(deps.store.setSelectedElementMetrics).toHaveBeenCalledWith({
      metrics,
    });
    expect(
      deps.refs.layoutEditPanel.setSelectedElementMetrics,
    ).toHaveBeenCalledWith({ metrics });
  });

  it("keeps the metrics it has when a render reports the same ones, so the edit panel's props stay as they were", () => {
    const storedMetrics = {
      id: "selected-item",
      type: "container",
      width: 76,
      height: 54,
    };
    const deps = {
      store: {
        selectSelectedItemId: vi.fn(() => "selected-item"),
        selectDetailPanelSelectedItemId: vi.fn(() => "selected-item"),
        selectSelectedElementMetrics: vi.fn(() => storedMetrics),
        setSelectedElementMetrics: vi.fn(),
      },
      refs: {
        layoutEditPanel: {
          getSelectedElementMetrics: vi.fn(() => storedMetrics),
          setSelectedElementMetrics: vi.fn(),
        },
      },
    };
    const report = (metrics) =>
      handleLayoutEditorCanvasMetricsChange(deps, {
        _event: { detail: { itemId: "selected-item", metrics } },
      });

    // A slider moving X renders the same metrics in a new object.
    report({ ...storedMetrics });
    expect(deps.store.setSelectedElementMetrics).not.toHaveBeenCalled();
    expect(
      deps.refs.layoutEditPanel.setSelectedElementMetrics,
    ).not.toHaveBeenCalled();

    report({ ...storedMetrics, width: 80 });
    expect(deps.store.setSelectedElementMetrics).toHaveBeenCalledWith({
      metrics: { ...storedMetrics, width: 80 },
    });
  });
});

describe("layoutEditor.handleFileExplorerItemClick", () => {
  it("clears node selection after clicking empty explorer space", async () => {
    const store = {
      selectSelectedItemId: vi.fn(() => "node-1"),
      setSelectedItemId: vi.fn(),
      setDetailPanelSelectedItemId: vi.fn(),
      setRightPanelMode: vi.fn(),
    };
    const render = vi.fn();

    await handleFileExplorerItemClick(
      { store, render },
      {
        _event: {
          detail: {
            itemId: undefined,
          },
        },
      },
    );

    expect(store.setSelectedItemId).toHaveBeenCalledWith({
      itemId: undefined,
    });
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("closes the mobile node explorer and reveals detail for the selected node", async () => {
    const store = {
      setSelectedItemId: vi.fn(),
      selectSelectedItemId: vi.fn(() => undefined),
      selectIsTouchMode: vi.fn(() => true),
      selectIsMobileFileExplorerOpen: vi.fn(() => true),
      setDetailPanelSelectedItemId: vi.fn(),
      setRightPanelMode: vi.fn(),
      closeMobileFileExplorer: vi.fn(),
    };
    const render = vi.fn();

    await handleFileExplorerItemClick(
      { store, refs: {}, render },
      {
        _event: {
          detail: {
            itemId: "node-1",
          },
        },
      },
    );

    expect(store.setSelectedItemId).toHaveBeenCalledWith({ itemId: "node-1" });
    expect(store.setDetailPanelSelectedItemId).toHaveBeenCalledWith({
      itemId: "node-1",
    });
    expect(store.closeMobileFileExplorer).toHaveBeenCalled();
    expect(render).toHaveBeenCalledTimes(1);
  });
});

describe("layoutEditor.handleFileExplorerItemClick (stepping)", () => {
  it("keeps the Elements list open when the selection comes from the up/down buttons", async () => {
    const store = {
      setSelectedItemId: vi.fn(),
      selectSelectedItemId: vi.fn(() => undefined),
      selectIsTouchMode: vi.fn(() => true),
      selectIsMobileFileExplorerOpen: vi.fn(() => true),
      setDetailPanelSelectedItemId: vi.fn(),
      setRightPanelMode: vi.fn(),
      closeMobileFileExplorer: vi.fn(),
    };
    const render = vi.fn();

    await handleFileExplorerItemClick(
      { store, refs: {}, render },
      {
        _event: {
          detail: {
            itemId: "node-2",
            source: "navigation",
          },
        },
      },
    );

    expect(store.setSelectedItemId).toHaveBeenCalledWith({ itemId: "node-2" });
    expect(store.setDetailPanelSelectedItemId).toHaveBeenCalledWith({
      itemId: "node-2",
    });
    expect(store.closeMobileFileExplorer).not.toHaveBeenCalled();
    expect(render).toHaveBeenCalledTimes(1);
  });
});

describe("layoutEditor.handleFileExplorerItemClick (tablet landscape pane)", () => {
  it("selects straight into the detail panel without needing the inline list to be open", async () => {
    const store = {
      setSelectedItemId: vi.fn(),
      selectSelectedItemId: vi.fn(() => undefined),
      selectIsTouchMode: vi.fn(() => true),
      selectIsMobileFileExplorerOpen: vi.fn(() => false),
      selectIsTabletLandscape: vi.fn(() => true),
      setDetailPanelSelectedItemId: vi.fn(),
      setRightPanelMode: vi.fn(),
      closeMobileFileExplorer: vi.fn(),
    };
    const render = vi.fn();

    await handleFileExplorerItemClick(
      { store, refs: {}, render },
      { _event: { detail: { itemId: "node-3" } } },
    );

    expect(store.setSelectedItemId).toHaveBeenCalledWith({ itemId: "node-3" });
    expect(store.setDetailPanelSelectedItemId).toHaveBeenCalledWith({
      itemId: "node-3",
    });
    expect(render).toHaveBeenCalledTimes(1);
  });
});

describe("layoutEditor.handleNodeMove*Click", () => {
  it.each([
    ["previous", handleNodeMovePreviousClick],
    ["next", handleNodeMoveNextClick],
  ])(
    "steps the highlighted element %s without wrapping",
    (direction, handler) => {
      const navigateSelection = vi.fn();

      handler({ refs: { fileExplorer: { navigateSelection } } });

      expect(navigateSelection).toHaveBeenCalledWith({
        direction,
        clamp: true,
      });
    },
  );
});

describe("layoutEditor.handleLayoutEditorCanvasBackgroundClick", () => {
  it("clears node and explorer selection after clicking outside the canvas", () => {
    const background = {};
    const store = {
      selectIsCanvasSelectionDisabled: vi.fn(() => false),
      selectShowsMobilePanels: vi.fn(() => false),
      selectDetailPanelSelectedItemId: vi.fn(() => "node-1"),
      selectSelectedItemId: vi.fn(() => "node-1"),
      setSelectedItemId: vi.fn(),
      setDetailPanelSelectedItemId: vi.fn(),
      setRightPanelMode: vi.fn(),
    };
    const refs = {
      fileExplorer: {
        clearSelection: vi.fn(),
      },
    };
    const render = vi.fn();

    handleLayoutEditorCanvasBackgroundClick(
      { store, refs, render },
      {
        _event: {
          target: background,
          currentTarget: background,
        },
      },
    );

    expect(store.setSelectedItemId).toHaveBeenCalledWith({
      itemId: undefined,
    });
    expect(refs.fileExplorer.clearSelection).toHaveBeenCalledTimes(1);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("keeps selection after a click inside the canvas", () => {
    const store = {
      setSelectedItemId: vi.fn(),
    };
    const refs = {
      fileExplorer: {
        clearSelection: vi.fn(),
      },
    };
    const render = vi.fn();

    handleLayoutEditorCanvasBackgroundClick(
      { store, refs, render },
      {
        _event: {
          target: {},
          currentTarget: {},
        },
      },
    );

    expect(store.setSelectedItemId).not.toHaveBeenCalled();
    expect(refs.fileExplorer.clearSelection).not.toHaveBeenCalled();
    expect(render).not.toHaveBeenCalled();
  });
});

describe("layoutEditor.handleLayoutEditorCanvasSelectionChange", () => {
  it("synchronizes canvas selection with explorer and touch detail", () => {
    const store = {
      setSelectedItemId: vi.fn(),
      selectIsTouchMode: vi.fn(() => true),
      setDetailPanelSelectedItemId: vi.fn(),
      setRightPanelMode: vi.fn(),
    };
    const refs = {
      fileExplorer: {
        selectItem: vi.fn(),
      },
    };
    const render = vi.fn();

    handleLayoutEditorCanvasSelectionChange(
      { store, refs, render },
      {
        _event: {
          detail: {
            itemId: "node-1",
            occurrenceId: "node-1-instance-2",
          },
        },
      },
    );

    expect(store.setSelectedItemId).toHaveBeenCalledWith({ itemId: "node-1" });
    expect(refs.fileExplorer.selectItem).toHaveBeenCalledWith({
      itemId: "node-1",
    });
    expect(store.setDetailPanelSelectedItemId).toHaveBeenCalledWith({
      itemId: "node-1",
    });
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("clears all canonical selection surfaces for an empty canvas hit", () => {
    const store = {
      selectShowsMobilePanels: vi.fn(() => false),
      selectDetailPanelSelectedItemId: vi.fn(() => "node-1"),
      selectSelectedItemId: vi.fn(() => "node-1"),
      setSelectedItemId: vi.fn(),
      setDetailPanelSelectedItemId: vi.fn(),
      setRightPanelMode: vi.fn(),
    };
    const refs = {
      fileExplorer: {
        clearSelection: vi.fn(),
      },
    };
    const render = vi.fn();

    handleLayoutEditorCanvasSelectionChange(
      { store, refs, render },
      {
        _event: {
          detail: {
            itemId: undefined,
          },
        },
      },
    );

    expect(store.setSelectedItemId).toHaveBeenCalledWith({
      itemId: undefined,
    });
    expect(store.setDetailPanelSelectedItemId).toHaveBeenCalledWith({
      itemId: undefined,
    });
    expect(refs.fileExplorer.clearSelection).toHaveBeenCalledTimes(1);
    expect(render).toHaveBeenCalledTimes(1);
  });
});

describe("layoutEditor empty canvas press on phones", () => {
  const createStore = ({ showsMobilePanels, detailItemId }) => ({
    selectIsCanvasSelectionDisabled: vi.fn(() => false),
    selectShowsMobilePanels: vi.fn(() => showsMobilePanels),
    selectDetailPanelSelectedItemId: vi.fn(() => detailItemId),
    selectSelectedItemId: vi.fn(() => detailItemId),
    setSelectedItemId: vi.fn(),
    setDetailPanelSelectedItemId: vi.fn(),
    setRightPanelMode: vi.fn(),
    openMobileFileExplorer: vi.fn(),
  });
  const background = {};
  const pressEmptyCanvas = {
    "the canvas background": (deps) =>
      handleLayoutEditorCanvasBackgroundClick(deps, {
        _event: { target: background, currentTarget: background },
      }),
    "an empty spot on the canvas": (deps) =>
      handleLayoutEditorCanvasSelectionChange(deps, {
        _event: { detail: { itemId: undefined } },
      }),
  };

  describe.each(Object.entries(pressEmptyCanvas))("on %s", (_name, press) => {
    it("stays in Edit and goes to the Elements list from an element", () => {
      const store = createStore({
        showsMobilePanels: true,
        detailItemId: "node-1",
      });

      press({ store, refs: {}, render: vi.fn() });

      expect(store.setDetailPanelSelectedItemId).toHaveBeenCalledWith({
        itemId: undefined,
      });
      expect(store.openMobileFileExplorer).toHaveBeenCalledTimes(1);
    });

    it("stays in Preview", () => {
      const store = createStore({
        showsMobilePanels: true,
        detailItemId: undefined,
      });

      press({ store, refs: {}, render: vi.fn() });

      expect(store.openMobileFileExplorer).not.toHaveBeenCalled();
    });

    it("leaves the right panel's tabs to tablets and desktop", () => {
      const store = createStore({
        showsMobilePanels: false,
        detailItemId: "node-1",
      });

      press({ store, refs: {}, render: vi.fn() });

      expect(store.openMobileFileExplorer).not.toHaveBeenCalled();
    });
  });
});

describe("layoutEditor.handleMobilePanelModeChange", () => {
  const createStore = (selectedItemId) => ({
    selectSelectedItemId: vi.fn(() => selectedItemId),
    openMobileFileExplorer: vi.fn(),
    closeMobileFileExplorer: vi.fn(),
    setSelectedItemId: vi.fn(),
    setDetailPanelSelectedItemId: vi.fn(),
    setRightPanelMode: vi.fn(),
  });
  const refs = { fileExplorer: { clearSelection: vi.fn() } };
  const choose = (store, id) => {
    const render = vi.fn();
    handleMobilePanelModeChange(
      { store, render, refs },
      { _event: { detail: { id } } },
    );
    return render;
  };

  it("shows the preview under the canvas with nothing selected", () => {
    const store = createStore("node-1");
    refs.fileExplorer.clearSelection.mockClear();

    const render = choose(store, "preview");

    expect(store.closeMobileFileExplorer).toHaveBeenCalled();
    expect(store.setSelectedItemId).toHaveBeenCalledWith({
      itemId: undefined,
    });
    expect(store.setDetailPanelSelectedItemId).toHaveBeenCalledWith({
      itemId: undefined,
    });
    expect(refs.fileExplorer.clearSelection).toHaveBeenCalledTimes(1);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("goes back to the element selected on the canvas in Edit", () => {
    const store = createStore("node-1");

    const render = choose(store, "edit");

    expect(store.closeMobileFileExplorer).toHaveBeenCalled();
    expect(store.setDetailPanelSelectedItemId).toHaveBeenCalledWith({
      itemId: "node-1",
    });
    expect(store.setRightPanelMode).toHaveBeenCalledWith({ mode: "edit" });
    expect(store.openMobileFileExplorer).not.toHaveBeenCalled();
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("opens the Elements list in Edit when nothing is selected", () => {
    const store = createStore(undefined);

    const render = choose(store, "edit");

    expect(store.openMobileFileExplorer).toHaveBeenCalled();
    expect(store.setDetailPanelSelectedItemId).toHaveBeenCalledWith({
      itemId: undefined,
    });
    expect(store.closeMobileFileExplorer).not.toHaveBeenCalled();
    expect(render).toHaveBeenCalledTimes(1);
  });
});

describe("layoutEditor.handleNodeDetailBackClick", () => {
  it("returns to the Elements list from the selected node's back button and unselects the node", () => {
    const calls = [];
    const store = {
      selectSelectedItemId: vi.fn(() => "node-1"),
      selectIsMobileFileExplorerOpen: vi.fn(() => false),
      openMobileFileExplorer: vi.fn(() => calls.push("open")),
      closeMobileFileExplorer: vi.fn(),
      setSelectedItemId: vi.fn(() => calls.push("deselect")),
      setDetailPanelSelectedItemId: vi.fn(() => calls.push("clear-detail")),
      setRightPanelMode: vi.fn(),
    };
    const render = vi.fn(() => calls.push("render"));

    handleNodeDetailBackClick({ store, render, refs: {} });

    expect(store.setSelectedItemId).toHaveBeenCalledWith({
      itemId: undefined,
    });
    expect(store.setDetailPanelSelectedItemId).toHaveBeenCalledWith({
      itemId: undefined,
    });
    expect(store.closeMobileFileExplorer).not.toHaveBeenCalled();
    expect(calls).toEqual(["deselect", "clear-detail", "open", "render"]);
  });
});

describe("layoutEditor.handleBeforeMount", () => {
  const createMountDeps = ({ isTouchMode }) => ({
    appService: { registerBeforeNavigation: vi.fn(() => vi.fn()) },
    store: {
      setUiConfig: vi.fn(),
      selectIsTouchMode: vi.fn(() => isTouchMode),
      openMobileFileExplorer: vi.fn(),
    },
    uiConfig: { inputMode: isTouchMode ? "touch" : "mouse" },
    subject: new Subject(),
    browserEventsClient: { subscribeWindowEvent: vi.fn(() => vi.fn()) },
  });

  it("starts touch layouts on the node explorer instead of the preview", () => {
    const deps = createMountDeps({ isTouchMode: true });

    handleBeforeMount(deps);

    expect(deps.store.setUiConfig).toHaveBeenCalledWith({
      uiConfig: deps.uiConfig,
    });
    expect(deps.store.openMobileFileExplorer).toHaveBeenCalledTimes(1);
  });

  it("keeps the window metrics in the store for the tablet landscape layout", () => {
    const deps = createMountDeps({ isTouchMode: true });
    let publish;
    deps.windowMetricsClient = {
      subscribe: vi.fn((listener) => {
        publish = listener;
        return vi.fn();
      }),
    };
    deps.store.setAppWindowMetrics = vi.fn();
    deps.store.selectSelectedItemId = vi.fn(() => undefined);
    deps.render = vi.fn();

    handleBeforeMount(deps);
    publish({ width: 1408, height: 880 });

    expect(deps.store.setAppWindowMetrics).toHaveBeenCalledWith({
      width: 1408,
      height: 880,
    });
    expect(deps.render).toHaveBeenCalledTimes(1);
  });

  it("re-highlights the selected element in the explorer that appears after rotating", () => {
    vi.useFakeTimers();

    try {
      const selectItem = vi.fn();
      const deps = createMountDeps({ isTouchMode: true });
      let publish;
      deps.windowMetricsClient = {
        subscribe: vi.fn((listener) => {
          publish = listener;
          return vi.fn();
        }),
      };
      deps.store.setAppWindowMetrics = vi.fn();
      deps.store.selectSelectedItemId = vi.fn(() => "node-1");
      deps.render = vi.fn();
      deps.refs = { fileExplorer: { selectItem } };

      handleBeforeMount(deps);
      publish({ width: 1408, height: 880 });

      expect(selectItem).not.toHaveBeenCalled();

      vi.runAllTimers();

      expect(selectItem).toHaveBeenCalledWith({ itemId: "node-1" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not open the mobile node explorer on desktop layouts", () => {
    const deps = createMountDeps({ isTouchMode: false });

    handleBeforeMount(deps);

    expect(deps.store.openMobileFileExplorer).not.toHaveBeenCalled();
  });
});

describe("layoutEditor right panel mode", () => {
  const createModeStore = (overrides = {}) => ({
    selectIsCanvasSelectionDisabled: vi.fn(() => false),
    selectShowsMobilePanels: vi.fn(() => false),
    selectDetailPanelSelectedItemId: vi.fn(() => undefined),
    setSelectedItemId: vi.fn(),
    selectSelectedItemId: vi.fn(() => undefined),
    selectIsTouchMode: vi.fn(() => false),
    setDetailPanelSelectedItemId: vi.fn(),
    setRightPanelMode: vi.fn(),
    pickRightPanelTab: vi.fn(),
    closeMobileFileExplorer: vi.fn(),
    ...overrides,
  });

  it("switches the right panel when a tab is picked", () => {
    const store = createModeStore();
    const render = vi.fn();

    handleRightPanelModeChange(
      { store, render },
      { _event: { detail: { id: "edit" } } },
    );

    expect(store.pickRightPanelTab).toHaveBeenCalledWith({ mode: "edit" });
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("clears the selection and the Elements list selection when Preview is picked", () => {
    const store = createModeStore({
      selectSelectedItemId: vi.fn(() => "node-1"),
    });
    const refs = { fileExplorer: { clearSelection: vi.fn() } };
    const render = vi.fn();

    handleRightPanelModeChange(
      { store, refs, render },
      { _event: { detail: { id: "preview" } } },
    );

    expect(store.pickRightPanelTab).toHaveBeenCalledWith({ mode: "preview" });
    expect(store.setSelectedItemId).toHaveBeenCalledWith({
      itemId: undefined,
    });
    expect(store.setDetailPanelSelectedItemId).toHaveBeenCalledWith({
      itemId: undefined,
    });
    expect(refs.fileExplorer.clearSelection).toHaveBeenCalledTimes(1);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("keeps the selection when Edit is picked", () => {
    const store = createModeStore({
      selectSelectedItemId: vi.fn(() => "node-1"),
    });
    const refs = { fileExplorer: { clearSelection: vi.fn() } };

    handleRightPanelModeChange(
      { store, refs, render: vi.fn() },
      { _event: { detail: { id: "edit" } } },
    );

    expect(store.setSelectedItemId).not.toHaveBeenCalled();
    expect(refs.fileExplorer.clearSelection).not.toHaveBeenCalled();
  });

  it("shows Edit as soon as an element is picked on a touch layout", async () => {
    const store = createModeStore({
      selectIsTouchMode: vi.fn(() => true),
      selectIsMobileFileExplorerOpen: vi.fn(() => false),
      selectIsTabletLandscape: vi.fn(() => true),
    });

    await handleFileExplorerItemClick(
      { store, refs: {}, render: vi.fn() },
      { _event: { detail: { itemId: "node-1" } } },
    );

    expect(store.setRightPanelMode).toHaveBeenCalledWith({ mode: "edit" });
  });

  it("shows Edit when the canvas selects an element and keeps it when it clears", () => {
    const store = createModeStore({
      selectIsTouchMode: vi.fn(() => true),
      selectSelectedItemId: vi.fn(() => "node-1"),
    });
    const refs = {
      fileExplorer: { selectItem: vi.fn(), clearSelection: vi.fn() },
    };

    handleLayoutEditorCanvasSelectionChange(
      { store, refs, render: vi.fn() },
      { _event: { detail: { itemId: "node-1" } } },
    );
    expect(store.setRightPanelMode).toHaveBeenLastCalledWith({ mode: "edit" });

    store.setRightPanelMode.mockClear();
    handleLayoutEditorCanvasSelectionChange(
      { store, refs, render: vi.fn() },
      { _event: { detail: {} } },
    );
    expect(store.setRightPanelMode).not.toHaveBeenCalled();
  });

  it("keeps the tab after clearing the selection from the explorer or canvas background", async () => {
    const store = createModeStore({
      selectSelectedItemId: vi.fn(() => "node-1"),
    });
    const refs = { fileExplorer: { clearSelection: vi.fn() } };

    await handleFileExplorerItemClick(
      { store, refs, render: vi.fn() },
      { _event: { detail: {} } },
    );
    const background = {};
    handleLayoutEditorCanvasBackgroundClick(
      { store, refs, render: vi.fn() },
      { _event: { target: background, currentTarget: background } },
    );

    expect(store.setSelectedItemId).toHaveBeenCalledTimes(2);
    expect(store.setRightPanelMode).not.toHaveBeenCalled();
  });

  it("keeps the tab when nothing was selected", async () => {
    const store = createModeStore();
    const refs = { fileExplorer: { clearSelection: vi.fn() } };
    const background = {};

    handleLayoutEditorCanvasBackgroundClick(
      { store, refs, render: vi.fn() },
      { _event: { target: background, currentTarget: background } },
    );
    await handleFileExplorerItemClick(
      { store, refs, render: vi.fn() },
      { _event: { detail: {} } },
    );
    handleLayoutEditorCanvasSelectionChange(
      { store, refs, render: vi.fn() },
      { _event: { detail: { itemId: undefined } } },
    );

    expect(store.setRightPanelMode).not.toHaveBeenCalled();
    expect(refs.fileExplorer.clearSelection).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["is already loaded in the detail panel", "node-1"],
    ["has not loaded in the detail panel yet", undefined],
  ])(
    "shows Edit on desktop when the clicked element %s",
    async (_name, loadedDetailId) => {
      vi.useFakeTimers();

      try {
        let requestId;
        const store = createModeStore({
          requestDetailPanelSelectionSync: vi.fn((payload) => {
            requestId = payload.requestId;
          }),
          selectDetailPanelSelectionRequestId: vi.fn(() => requestId),
          selectSelectedItemId: vi.fn(() => "node-1"),
          selectDetailPanelSelectedItemId: vi.fn(() => loadedDetailId),
        });
        const render = vi.fn();

        await handleFileExplorerItemClick(
          { store, refs: {}, render },
          { _event: { detail: { itemId: "node-1" } } },
        );
        vi.runAllTimers();

        expect(store.setRightPanelMode).toHaveBeenCalledWith({ mode: "edit" });
        if (loadedDetailId === undefined) {
          expect(store.setDetailPanelSelectedItemId).toHaveBeenCalledWith({
            itemId: "node-1",
          });
        }
      } finally {
        vi.useRealTimers();
      }
    },
  );
});
