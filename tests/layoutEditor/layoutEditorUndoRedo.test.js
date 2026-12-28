import { produce } from "immer";
import { Subject } from "rxjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLayoutCommandApi } from "../../src/deps/services/shared/commandApi/layouts.js";
import { createCommandApiShared } from "../../src/deps/services/shared/commandApi/shared.js";
import { createProjectRepository } from "../../src/deps/services/shared/projectRepository.js";
import * as layoutEditorStore from "../../src/pages/layoutEditor/layoutEditor.store.js";
import {
  handleAfterMount,
  handleBeforeMount,
  handleDataChanged,
  handleFileExplorerAction,
  handleFileExplorerVisibilityToggle,
  handleLayoutEditorCanvasDragUpdate,
  handleRedoButtonClick,
  handleUndoButtonClick,
} from "../../src/pages/layoutEditor/layoutEditor.handlers.js";
import { createLayoutEditorRepositoryStoreData } from "../../src/pages/layoutEditor/support/layoutEditorRepositoryState.js";
import { EN_I18N } from "../support/i18n.js";
import { createRetainedEditHistoryService } from "../../src/deps/services/shared/retainedEditHistoryService.js";

const rect = (name, x = 0) => ({
  type: "rect",
  name,
  x,
  y: 0,
  width: 100,
  height: 40,
  anchorX: 0,
  anchorY: 0,
  scaleX: 1,
  scaleY: 1,
  rotation: 0,
});

// A project with one layout of two elements, on a real repository, so every
// save is checked by the model.
const createProject = async () => {
  const repository = await createProjectRepository({
    projectId: "project-1",
    store: {
      appendEvents: vi.fn(async () => {}),
      loadMaterializedViewCheckpoint: vi.fn(async () => undefined),
      saveMaterializedViewCheckpoint: vi.fn(async () => {}),
      deleteMaterializedViewCheckpoint: vi.fn(async () => {}),
    },
    events: [],
    historyLoaded: true,
  });
  let commandIndex = 0;
  const shared = createCommandApiShared({
    idGenerator: () => `cmd-${++commandIndex}`,
    now: () => 1,
    getCurrentProjectId: () => "project-1",
    getCurrentRepository: async () => repository,
    getCachedRepository: () => repository,
    ensureCommandSessionForProject: async () => ({
      getActor: () => ({ userId: "user-1", clientId: "client-1" }),
      submitCommand: async (command) => command.id,
      submitCommands: async (commands) => commands.map(({ id }) => id),
    }),
    getOrCreateLocalActor: () => ({ userId: "user-1", clientId: "client-1" }),
    storyBasePartitionFor: () => "m",
    storyScenePartitionFor: () => "m",
    scenePartitionFor: () => "s:test",
    resourceTypePartitionFor: () => "m",
  });
  const api = createLayoutCommandApi(shared);
  await api.createLayoutItem({
    layoutId: "layout-1",
    name: "Layout One",
    layoutType: "general",
  });
  for (const id of ["a", "b"]) {
    await api.createLayoutElement({
      layoutId: "layout-1",
      elementId: id,
      data: rect(id.toUpperCase()),
    });
  }
  return { repository, api };
};

// The page on the layout. Pages given the same project and history service
// are one app session, left and opened again.
const createPage = async ({
  project,
  retainedEditHistoryService = createRetainedEditHistoryService(),
} = {}) => {
  const { repository, api } = project ?? (await createProject());

  const projectService = {
    ...api,
    getRepositoryState: () => repository.getState(),
    getState: () => repository.getState(),
    ensureRepository: async () => {},
  };
  for (const name of [
    "updateLayoutElement",
    "createLayoutElement",
    "deleteLayoutElement",
  ]) {
    vi.spyOn(projectService, name);
  }

  let state = produce(layoutEditorStore.createInitialState(), (draft) => {
    layoutEditorStore.syncRepositoryState(
      { state: draft },
      createLayoutEditorRepositoryStoreData({
        repositoryState: repository.getState(),
        layoutId: "layout-1",
      }),
    );
  });
  const store = new Proxy(
    {},
    {
      get: (_target, name) => (payload) => {
        if (name.startsWith("select")) {
          return layoutEditorStore[name]({ state }, payload);
        }
        let result;
        state = produce(state, (draft) => {
          result = layoutEditorStore[name]({ state: draft }, payload);
        });
        return result;
      },
    },
  );

  const subject = new Subject();
  subject.dispatch = (action, payload) => subject.next({ action, payload });
  let keydown;
  let hasUnsavedChanges;
  const deps = {
    projectService,
    store,
    subject,
    appService: {
      ...retainedEditHistoryService,
      registerBeforeNavigation: (_handler, options) => {
        hasUnsavedChanges = options.hasUnsavedChanges;
        return () => {};
      },
      getPayload: () => ({ l: "layout-1" }),
      showAlert: vi.fn(),
      showToast: vi.fn(),
    },
    browserEventsClient: {
      subscribeWindowEvent: ({ listener }) => {
        keydown = listener;
        return () => {};
      },
    },
    uiConfig: {},
    i18n: EN_I18N,
    refs: {
      layoutEditorCanvas: { discardPendingUpdate: vi.fn() },
      fileExplorer: { clearSelection: vi.fn(), selectItem: vi.fn() },
    },
    render: vi.fn(),
  };
  const cleanup = handleBeforeMount(deps);
  await handleAfterMount(deps);

  const shown = (id) => store.selectItemDataById({ itemId: id });
  const saved = (id) =>
    repository.getState().layouts.items["layout-1"].elements.items[id];
  const press = (init) => {
    const event = {
      code: "KeyZ",
      key: "z",
      metaKey: true,
      composedPath: () => [],
      preventDefault: vi.fn(),
      ...init,
    };
    keydown(event);
    return event;
  };
  const drag = (id, change) =>
    handleLayoutEditorCanvasDragUpdate(deps, {
      _event: {
        detail: { itemId: id, updatedItem: { ...shown(id), ...change } },
      },
    });
  const view = () =>
    layoutEditorStore.selectViewData({
      state,
      constants: {
        contextMenuItems: [],
        emptyContextMenuItems: [],
        controlContextMenuItems: [],
        controlEmptyContextMenuItems: [],
      },
      i18n: EN_I18N,
    });

  return {
    api,
    deps,
    store,
    projectService,
    shown,
    saved,
    press,
    drag,
    view,
    hasUnsavedChanges: () => hasUnsavedChanges(),
    cleanup: async () => (await cleanup)?.(),
  };
};

describe("layout editor undo and redo", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("undoes a drag at once, and saves nothing for an edit not saved yet", async () => {
    const page = await createPage();
    page.drag("a", { x: 300 });
    page.drag("a", { x: 320 });
    expect(page.view()).toMatchObject({
      undoDisabled: false,
      redoDisabled: true,
    });

    handleUndoButtonClick(page.deps);

    expect(page.shown("a").x).toBe(0);
    expect(
      page.deps.refs.layoutEditorCanvas.discardPendingUpdate,
    ).toHaveBeenCalled();
    expect(page.view()).toMatchObject({
      undoDisabled: true,
      redoDisabled: false,
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect(page.projectService.updateLayoutElement).not.toHaveBeenCalled();
    expect(page.saved("a").x).toBe(0);

    handleRedoButtonClick(page.deps);
    expect(page.shown("a").x).toBe(320);
    await vi.advanceTimersByTimeAsync(1000);
    expect(page.saved("a").x).toBe(320);

    await page.cleanup();
  });

  it("undoes a saved edit with the keyboard and saves the old value", async () => {
    const page = await createPage();
    page.drag("b", { x: 50 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(page.saved("b").x).toBe(50);

    const undo = page.press();
    expect(undo.preventDefault).toHaveBeenCalled();
    expect(page.shown("b").x).toBe(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(page.saved("b").x).toBe(0);

    page.press({ shiftKey: true });
    expect(page.shown("b").x).toBe(50);

    await page.cleanup();
  });

  it("leaves the keys to a focused field", async () => {
    const page = await createPage();
    page.drag("a", { x: 300 });

    const event = page.press({
      composedPath: () => [{ tagName: "INPUT" }],
    });

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(page.shown("a").x).toBe(300);

    await page.cleanup();
  });

  it("undoes a delete at once and saves it in the background", async () => {
    const page = await createPage();
    page.store.setSelectedItemId({ itemId: "a" });
    await handleFileExplorerAction(page.deps, {
      _event: { detail: { itemId: "a", item: { value: "delete-item" } } },
    });
    expect(page.saved("a")).toBeUndefined();

    handleUndoButtonClick(page.deps);
    // Shown before the save runs.
    expect(page.shown("a")).toMatchObject({ name: "A" });
    expect(page.saved("a")).toBeUndefined();
    expect(page.hasUnsavedChanges()).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(page.saved("a")).toMatchObject({ name: "A" });
    expect(page.hasUnsavedChanges()).toBe(false);
    expect(page.projectService.createLayoutElement).toHaveBeenLastCalledWith(
      expect.objectContaining({
        layoutId: "layout-1",
        elementId: "a",
        index: 0,
      }),
    );

    // Redo removes it again, along with the selection on it.
    page.store.setSelectedItemId({ itemId: "a" });
    handleRedoButtonClick(page.deps);
    expect(page.shown("a")).toBeUndefined();
    expect(page.store.selectSelectedItemId()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(0);
    expect(page.saved("a")).toBeUndefined();

    await page.cleanup();
  });

  it("keeps an undone delete on screen while its save waits", async () => {
    const page = await createPage();
    await handleFileExplorerAction(page.deps, {
      _event: { detail: { itemId: "a", item: { value: "delete-item" } } },
    });
    let finishSave;
    page.projectService.createLayoutElement.mockImplementationOnce(
      async (options) => {
        await new Promise((resolve) => {
          finishSave = resolve;
        });
        return page.api.createLayoutElement(options);
      },
    );

    handleUndoButtonClick(page.deps);
    await vi.advanceTimersByTimeAsync(0);
    // A refresh from the repository, which does not have it yet.
    await handleDataChanged(page.deps);
    expect(page.saved("a")).toBeUndefined();
    expect(page.shown("a")).toMatchObject({ name: "A" });

    finishSave();
    await vi.advanceTimersByTimeAsync(0);
    expect(page.saved("a")).toMatchObject({ name: "A" });
    expect(page.shown("a")).toMatchObject({ name: "A" });

    await page.cleanup();
  });

  it("waits while an explorer action runs, so its step holds only its change", async () => {
    const page = await createPage();
    page.drag("a", { x: 300 });
    await vi.advanceTimersByTimeAsync(1000);
    let finishDelete;
    page.projectService.deleteLayoutElement.mockImplementationOnce(
      async (options) => {
        await new Promise((resolve) => {
          finishDelete = resolve;
        });
        return page.api.deleteLayoutElement(options);
      },
    );

    const deleting = handleFileExplorerAction(page.deps, {
      _event: { detail: { itemId: "b", item: { value: "delete-item" } } },
    });
    await vi.advanceTimersByTimeAsync(0);
    page.press();
    expect(page.shown("a").x).toBe(300);
    finishDelete();
    await deleting;

    // Two steps: the drag, then the delete.
    handleUndoButtonClick(page.deps);
    expect(page.shown("b")).toMatchObject({ name: "B" });
    expect(page.shown("a").x).toBe(300);
    handleUndoButtonClick(page.deps);
    expect(page.shown("a").x).toBe(0);

    await page.cleanup();
  });

  it("saves waiting edits before an explorer action and records only the action", async () => {
    const page = await createPage();
    page.drag("a", { x: 300 });

    await handleFileExplorerAction(page.deps, {
      _event: {
        detail: {
          itemId: "b",
          newName: "Bee",
          item: { value: "rename-item-confirmed" },
        },
      },
    });

    expect(page.saved("a").x).toBe(300);
    expect(page.saved("b").name).toBe("Bee");
    handleUndoButtonClick(page.deps);
    expect(page.shown("b").name).toBe("B");
    expect(page.shown("a").x).toBe(300);

    await page.cleanup();
  });

  it("says when a step can no longer apply, and drops it", async () => {
    const page = await createPage();
    page.store.recordEditHistoryStep({
      before: {
        c: { parentId: "missing", index: 0, data: rect("C") },
      },
      after: { c: null },
      time: 0,
    });

    handleUndoButtonClick(page.deps);

    expect(page.deps.appService.showToast).toHaveBeenCalledWith({
      message: "This change can't be undone.",
      status: "warning",
    });
    expect(page.view()).toMatchObject({
      undoDisabled: true,
      redoDisabled: true,
    });

    await page.cleanup();
  });

  it("leaves no step behind when a visibility change fails after a while", async () => {
    const page = await createPage();
    page.projectService.updateLayoutElement.mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      return { valid: false, error: { message: "rejected" } };
    });

    const toggling = handleFileExplorerVisibilityToggle(page.deps, {
      _event: { detail: { itemId: "a", hidden: true } },
    });
    await vi.advanceTimersByTimeAsync(2500);
    await toggling;

    expect(page.shown("a").hidden).toBeUndefined();
    expect(page.view().undoDisabled).toBe(true);

    await page.cleanup();
  });

  it("keeps an edit saved early on screen until its save finishes", async () => {
    const page = await createPage();
    let finishSave;
    page.projectService.updateLayoutElement.mockImplementationOnce(
      async (options) => {
        await new Promise((resolve) => {
          finishSave = resolve;
        });
        return page.api.updateLayoutElement(options);
      },
    );

    page.drag("a", { x: 300 });
    // Editing another element sends a's edit to save at once.
    page.drag("b", { x: 50 });
    await vi.advanceTimersByTimeAsync(0);
    await handleDataChanged(page.deps);
    expect(page.saved("a").x).toBe(0);
    expect(page.shown("a").x).toBe(300);

    finishSave();
    await vi.advanceTimersByTimeAsync(1000);
    expect(page.saved("a").x).toBe(300);
    expect(page.saved("b").x).toBe(50);

    await page.cleanup();
  });

  it("keeps undo and redo when the page is left and opened again", async () => {
    const project = await createProject();
    const retainedEditHistoryService = createRetainedEditHistoryService();
    const page = await createPage({ project, retainedEditHistoryService });
    page.drag("a", { x: 300 });
    await vi.advanceTimersByTimeAsync(1000);
    page.drag("b", { x: 50 });
    await vi.advanceTimersByTimeAsync(1000);
    handleUndoButtonClick(page.deps);
    await page.cleanup();
    expect(page.saved("a").x).toBe(300);
    expect(page.saved("b").x).toBe(0);

    const reopened = await createPage({ project, retainedEditHistoryService });

    expect(reopened.view()).toMatchObject({
      undoDisabled: false,
      redoDisabled: false,
    });
    handleUndoButtonClick(reopened.deps);
    expect(reopened.shown("a").x).toBe(0);
    handleRedoButtonClick(reopened.deps);
    handleRedoButtonClick(reopened.deps);
    expect(reopened.shown("a").x).toBe(300);
    expect(reopened.shown("b").x).toBe(50);
    await reopened.cleanup();
    expect(reopened.saved("a").x).toBe(300);
    expect(reopened.saved("b").x).toBe(50);
  });

  it("drops the history once another editor is left with an edit", async () => {
    const project = await createProject();
    const retainedEditHistoryService = createRetainedEditHistoryService();
    const page = await createPage({ project, retainedEditHistoryService });
    page.drag("a", { x: 300 });
    await page.cleanup();

    // Another editor left without an edit keeps this layout's history.
    retainedEditHistoryService.retainEditHistory({
      owner: "transform:transform-1",
      history: { undo: [], redo: [] },
    });
    const kept = await createPage({ project, retainedEditHistoryService });
    expect(kept.view()).toMatchObject({ undoDisabled: false });
    await kept.cleanup();

    retainedEditHistoryService.retainEditHistory({
      owner: "transform:transform-1",
      history: { undo: [{ before: {}, after: {}, time: 0 }], redo: [] },
    });
    const reopened = await createPage({ project, retainedEditHistoryService });

    expect(reopened.view()).toMatchObject({
      undoDisabled: true,
      redoDisabled: true,
    });
    await reopened.cleanup();
  });

  it("starts with no history", async () => {
    const page = await createPage();

    expect(page.view()).toMatchObject({
      undoDisabled: true,
      redoDisabled: true,
      undoLabel: "Undo",
      redoLabel: "Redo",
    });
    handleUndoButtonClick(page.deps);
    expect(page.shown("a").x).toBe(0);

    await page.cleanup();
  });
});
