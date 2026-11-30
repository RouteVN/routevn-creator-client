import { produce } from "immer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as sceneEditorStore from "../../src/pages/sceneEditorLexical/sceneEditorLexical.store.js";
import {
  handleDeleteLineShortcut,
  handleDropdownMenuClickItem,
  handleEditorDataChanged,
  handleLineContextMenuRequest,
  handleSystemActionsActionDelete,
} from "../../src/pages/sceneEditorLexical/sceneEditorLexical.handlers.js";
import { createStoryCommandApi } from "../../src/deps/services/shared/commandApi/story.js";
import { scenePartitionFor } from "../../src/deps/services/shared/collab/partitions.js";
import { createRetainedEditHistoryService } from "../../src/deps/services/shared/retainedEditHistoryService.js";
import { EN_I18N, JA_I18N } from "../support/i18n.js";

const CONTROL = { resourceId: "control-1", resourceType: "control" };

const dialogueLine = (id, text, actions = {}) => ({
  id,
  actions: { ...actions, dialogue: { content: [{ text }] } },
});

const toLineItems = (lines) => ({
  items: Object.fromEntries(lines.map((line) => [line.id, line])),
  tree: lines.map((line) => ({ id: line.id })),
});

const createDeferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

const DEFAULT_LINES = [
  dialogueLine("line-1", "First", { control: CONTROL }),
  dialogueLine("line-2", "Second"),
  dialogueLine("line-3", "Third"),
];

// The scene editor on its real store, over a project kept in memory. Removing
// an action goes through the real story command API.
const createPage = ({ lines = DEFAULT_LINES, i18n = EN_I18N } = {}) => {
  let state = sceneEditorStore.createInitialState();
  const store = new Proxy(
    {},
    {
      get: (_target, name) => (payload) => {
        if (name.startsWith("select")) {
          return sceneEditorStore[name]({ state, i18n }, payload);
        }
        let result;
        state = produce(state, (draft) => {
          result = sceneEditorStore[name]({ state: draft }, payload);
        });
        return result;
      },
    },
  );
  let repositoryState = {
    scenes: {
      items: {
        "scene-1": {
          id: "scene-1",
          type: "scene",
          name: "Scene One",
          sections: {
            items: {
              "section-1": {
                id: "section-1",
                name: "Section One",
                lines: toLineItems(lines),
              },
            },
            tree: [{ id: "section-1" }],
          },
        },
      },
      tree: [{ id: "scene-1" }],
    },
  };
  const updateRepository = (recipe) => {
    repositoryState = produce(repositoryState, recipe);
  };
  // Every write that reached the project, in order.
  const writes = [];

  const storyCommandApi = createStoryCommandApi({
    ensureCommandContext: async () => ({
      projectId: "project-1",
      state: structuredClone(repositoryState),
    }),
    submitCommandWithContext: async ({ payload }) => {
      const { lineId, data } = payload;
      writes.push(`actions ${lineId}`);
      updateRepository((draft) => {
        draft.scenes.items["scene-1"].sections.items["section-1"].lines.items[
          lineId
        ].actions = data;
      });
      return { valid: true };
    },
    scenePartitionFor: (_projectId, sceneId) => scenePartitionFor(sceneId),
  });

  // The section's lines editor, as far as the page asks it for focus.
  const linesEditor = {
    dataset: { sectionId: "section-1" },
    focusContainer: vi.fn(),
    scrollLineIntoView: vi.fn(),
  };
  const deps = {
    store,
    render: vi.fn(),
    refs: { sectionEditor0: linesEditor },
    i18n,
    subject: { dispatch: vi.fn() },
    graphicsService: { engineSelectSectionLineChanges: () => ({}) },
    appService: {
      ...createRetainedEditHistoryService(),
      getPayload: () => ({}),
      setPayload: vi.fn(),
      showToast: vi.fn(),
      showAlert: vi.fn(),
      showAlertWhenIdle: vi.fn(),
      reportError: vi.fn(),
      blurActiveElement: vi.fn(),
    },
    projectService: {
      getRepositoryState: () => repositoryState,
      getDomainState: () => ({}),
      getRepositoryRevision: () => 1,
      getEnsuredProjectId: () => "project-1",
      syncSectionLinesSnapshot: vi.fn(async ({ lines }) => {
        writes.push(`lines ${lines.map((line) => line.id).join(",")}`);
        updateRepository((draft) => {
          const section =
            draft.scenes.items["scene-1"].sections.items["section-1"];
          section.lines = toLineItems(
            lines.map((line) => ({
              id: line.id,
              actions: {
                ...section.lines.items[line.id]?.actions,
                ...line.actions,
              },
            })),
          );
        });
        return { valid: true };
      }),
      updateLineActions: storyCommandApi.updateLineActions,
      updateLineDialogueAction: storyCommandApi.updateLineDialogueAction,
      cacheSceneTextStats: vi.fn(async () => {}),
    },
  };
  store.setRepositoryState({ repository: repositoryState });
  store.setSceneId({ sceneId: "scene-1" });
  store.setSelectedSectionId({ selectedSectionId: "section-1" });
  store.setSelectedLineId({ selectedLineId: lines[0].id });

  const pageLines = () => store.selectScene().sections[0].lines;
  return {
    deps,
    store,
    writes,
    linesEditor,
    pageLineIds: () => pageLines().map((line) => line.id),
    // The line menu, opened by a right click or a long press, then Delete.
    deleteFromLineMenu: async (lineId) => {
      handleLineContextMenuRequest(deps, {
        _event: { detail: { lineId, position: { x: 10, y: 10 } } },
      });
      const [item] = store.selectDropdownMenu().items;
      await handleDropdownMenuClickItem(deps, { _event: { detail: { item } } });
    },
    // The delete shortcut of block mode.
    deleteWithShortcut: (lineId) =>
      handleDeleteLineShortcut(deps, { _event: { detail: { lineId } } }),
    // The Control action removed from the selected line's actions.
    removeControl: (lineId) => {
      store.setSelectedLineId({ selectedLineId: lineId });
      return handleSystemActionsActionDelete(deps, {
        _event: { detail: { actionType: "control" } },
      });
    },
    // The editor reporting typing in a line.
    type: (lineId, text) =>
      handleEditorDataChanged(deps, {
        _event: {
          currentTarget: { dataset: { sectionId: "section-1" } },
          detail: {
            reason: "text",
            selectedLineId: lineId,
            lines: pageLines().map((line) => ({
              ...line,
              sectionId: "section-1",
              actions: {
                ...line.actions,
                dialogue:
                  line.id === lineId
                    ? { ...line.actions.dialogue, content: [{ text }] }
                    : line.actions.dialogue,
              },
            })),
          },
        },
      }),
  };
};

const DELETES = {
  "the line menu": (page, lineId) => page.deleteFromLineMenu(lineId),
  "the delete shortcut": (page, lineId) => page.deleteWithShortcut(lineId),
};

describe("scene editor: deleting a section's first line", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", (callback) =>
      setTimeout(callback, 16),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  for (const [name, deleteLine] of Object.entries(DELETES)) {
    describe(`from ${name}`, () => {
      it("keeps a first line that has a control and tells the user to remove the control first", async () => {
        const page = createPage();

        await deleteLine(page, "line-1");
        await vi.advanceTimersByTimeAsync(5000);

        expect(page.pageLineIds()).toEqual(["line-1", "line-2", "line-3"]);
        expect(page.deps.appService.showAlert.mock.calls).toEqual([
          [
            {
              message:
                "The first line can't be deleted while it has a Control action. To delete this line, remove its Control action first.",
              title: "Warning",
            },
          ],
        ]);
        expect(page.store.selectDropdownMenu().isOpen).toBe(false);
        expect(page.writes).toEqual([]);
      });

      it("deletes the first line once its control has been removed", async () => {
        const page = createPage();

        await page.removeControl("line-1");
        await deleteLine(page, "line-1");
        await vi.advanceTimersByTimeAsync(5000);

        expect(page.pageLineIds()).toEqual(["line-2", "line-3"]);
        expect(page.deps.appService.showAlert).not.toHaveBeenCalled();
        expect(page.writes).toEqual(["actions line-1", "lines line-2,line-3"]);
      });

      it("deletes a first line that never had a control", async () => {
        const page = createPage({
          lines: [
            dialogueLine("line-1", "First", {
              background: { resourceId: "image-1" },
            }),
            dialogueLine("line-2", "Second"),
          ],
        });

        await deleteLine(page, "line-1");

        expect(page.pageLineIds()).toEqual(["line-2"]);
        expect(page.deps.appService.showAlert).not.toHaveBeenCalled();
      });

      it("deletes a later line that has a control", async () => {
        const page = createPage({
          lines: [
            dialogueLine("line-1", "First"),
            dialogueLine("line-2", "Second", { control: CONTROL }),
            dialogueLine("line-3", "Third"),
          ],
        });

        await deleteLine(page, "line-2");

        expect(page.pageLineIds()).toEqual(["line-1", "line-3"]);
        expect(page.deps.appService.showAlert).not.toHaveBeenCalled();
      });

      it("says nothing about a section's only line, which is never deleted", async () => {
        const page = createPage({
          lines: [dialogueLine("line-1", "First", { control: CONTROL })],
        });

        await deleteLine(page, "line-1");

        expect(page.pageLineIds()).toEqual(["line-1"]);
        expect(page.deps.appService.showAlert).not.toHaveBeenCalled();
      });
    });
  }

  it("closes the line menu before the alert opens over it", async () => {
    const page = createPage();
    const { render, appService } = page.deps;
    let menuWhenAlertOpened;
    appService.showAlert.mockImplementationOnce(async () => {
      menuWhenAlertOpened = {
        isOpen: page.store.selectDropdownMenu().isOpen,
        renders: render.mock.calls.length,
      };
    });

    handleLineContextMenuRequest(page.deps, {
      _event: { detail: { lineId: "line-1", position: { x: 10, y: 10 } } },
    });
    const rendersWithMenuOpen = render.mock.calls.length;
    const [item] = page.store.selectDropdownMenu().items;
    await handleDropdownMenuClickItem(page.deps, {
      _event: { detail: { item } },
    });

    expect(menuWhenAlertOpened.isOpen).toBe(false);
    expect(menuWhenAlertOpened.renders).toBeGreaterThan(rendersWithMenuOpen);
  });

  it("gives the keyboard back to the lines once the alert is closed", async () => {
    const page = createPage();
    const alert = createDeferred();
    page.deps.appService.showAlert.mockReturnValueOnce(alert.promise);

    const deleting = page.deleteWithShortcut("line-1");
    await vi.advanceTimersByTimeAsync(50);
    expect(page.linesEditor.focusContainer).not.toHaveBeenCalled();

    alert.resolve();
    await deleting;
    expect(page.linesEditor.focusContainer).toHaveBeenCalled();
    expect(page.pageLineIds()).toEqual(["line-1", "line-2", "line-3"]);
  });

  it("explains the refusal in the user's language", async () => {
    const page = createPage({ i18n: JA_I18N });

    await page.deleteWithShortcut("line-1");

    expect(page.deps.appService.showAlert).toHaveBeenCalledWith({
      message: JA_I18N.sceneEditorPage.cannotDeleteFirstLineWithControl,
      title: JA_I18N.resourcePages.warningTitle,
    });
    expect(JA_I18N.sceneEditorPage.cannotDeleteFirstLineWithControl).toContain(
      JA_I18N.commandLinePage.Control,
    );
  });

  it("still saves text typed before the refused delete", async () => {
    const page = createPage();
    await page.type("line-2", "Second, rewritten");

    await page.deleteWithShortcut("line-1");
    await vi.advanceTimersByTimeAsync(5000);

    expect(page.deps.appService.showAlert).toHaveBeenCalledOnce();
    expect(page.writes).toEqual(["lines line-1,line-2,line-3"]);
  });
});
