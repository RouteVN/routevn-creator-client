import { produce } from "immer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as sceneEditorStore from "../../src/pages/sceneEditorLexical/sceneEditorLexical.store.js";
import {
  handleAddControlClick,
  handleEditorDataChanged,
  handleNewLine,
  handleRedoButtonClick,
  handleSectionMoveSceneFormActionClick,
  handleSwapLine,
  handleSystemActionsActionDelete,
  handleUndoButtonClick,
} from "../../src/pages/sceneEditorLexical/sceneEditorLexical.handlers.js";
import { createRetainedEditHistoryService } from "../../src/deps/services/shared/retainedEditHistoryService.js";
import { JA_I18N, EN_I18N } from "../support/i18n.js";
import { renderViewTree, viewElements } from "../support/renderView.js";

const CONTROL = { resourceId: "control-1", resourceType: "control" };
const CONTROL_RESOURCE = {
  id: "control-1",
  type: "control",
  name: "Control One",
  elements: {
    items: {
      area: {
        id: "area",
        type: "rect",
        click: { payload: { actions: { nextLine: {} } } },
      },
    },
    tree: [{ id: "area" }],
  },
};
const MENU_CONTROL_RESOURCE = {
  id: "control-2",
  type: "control",
  name: "Control Two",
  elements: { items: {}, tree: [] },
};

const toDialogue = (text) => ({ content: [{ text }] });

const line = (id, actions = {}) => ({
  id,
  actions: { ...actions, dialogue: toDialogue(id) },
});

const toCollection = (items) => ({
  items: Object.fromEntries(items.map((item) => [item.id, item])),
  tree: items.map(({ id }) => ({ id })),
});

const threeLines = (prefix, firstLineActions = {}) => [
  line(`${prefix}-1`, firstLineActions),
  line(`${prefix}-2`),
  line(`${prefix}-3`),
];

const scene = (id, sections) => ({
  id,
  type: "scene",
  name: id,
  sections: toCollection(
    sections.map((section) => ({
      ...section,
      name: section.id,
      lines: toCollection(section.lines),
    })),
  ),
});

// The scene editor on its real store, over a project kept in memory. The
// first scene is open, with its first section selected. As in the app, the
// page's project state has the lines of the open scene only.
const createPage = ({
  firstLineActions = {},
  otherSections = [],
  otherScenes = [],
  controls = [CONTROL_RESOURCE],
  i18n = EN_I18N,
  isTouchMode = false,
} = {}) => {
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
    project: { resolution: { width: 1920, height: 1080 } },
    controls: toCollection(controls),
    layouts: toCollection([]),
    scenes: toCollection([
      scene("scene-1", [
        { id: "section-1", lines: threeLines("line", firstLineActions) },
        ...otherSections,
      ]),
      ...otherScenes,
    ]),
  };
  const readSections = () => repositoryState.scenes.items["scene-1"].sections;
  const updateSection = (sectionId, recipe) => {
    repositoryState = produce(repositoryState, (draft) => {
      recipe(draft.scenes.items["scene-1"].sections.items[sectionId]);
    });
  };
  const getContextState = vi.fn(async () => repositoryState);
  const deps = {
    store,
    render: vi.fn(),
    refs: {},
    i18n,
    subject: { dispatch: vi.fn() },
    graphicsService: { engineSelectSectionLineChanges: () => ({}) },
    appService: {
      ...createRetainedEditHistoryService(),
      getPayload: () => ({}),
      setPayload: vi.fn(),
      showAlert: vi.fn(),
      showAlertWhenIdle: vi.fn(),
      showToast: vi.fn(),
      reportError: vi.fn(),
      blurActiveElement: vi.fn(),
    },
    projectService: {
      getRepositoryState: () =>
        produce(repositoryState, ({ scenes }) => {
          for (const { id, sections } of Object.values(scenes.items)) {
            if (id !== "scene-1") {
              for (const section of Object.values(sections.items)) {
                delete section.lines;
              }
            }
          }
        }),
      ensureRepository: async () => ({ getContextState }),
      getDomainState: () => ({}),
      getRepositoryRevision: () => 1,
      getEnsuredProjectId: () => "project-1",
      // Saves whole lines for new and marked lines, and only the dialogue of
      // the others, as the project service does.
      syncSectionLinesSnapshot: vi.fn(
        async ({ sectionId, lines, actionLineIds = [] }) => {
          updateSection(sectionId, (section) => {
            section.lines = toCollection(
              lines.map(({ id, actions }) => {
                const saved = section.lines.items[id];
                return saved && !actionLineIds.includes(id)
                  ? {
                      id,
                      actions: { ...saved.actions, dialogue: actions.dialogue },
                    }
                  : { id, actions };
              }),
            );
          });
          return { valid: true };
        },
      ),
      updateLineActions: vi.fn(async ({ lineId, data, replace }) => {
        const { id: sectionId } = Object.values(readSections().items).find(
          ({ lines }) => lines.items[lineId],
        );
        updateSection(sectionId, (section) => {
          const saved = section.lines.items[lineId];
          saved.actions = replace ? data : { ...saved.actions, ...data };
        });
        return { valid: true };
      }),
      moveSectionItem: vi.fn(async ({ sectionId, sceneId }) => {
        repositoryState = produce(repositoryState, ({ scenes }) => {
          const { sections } = scenes.items["scene-1"];
          const target = scenes.items[sceneId].sections;
          target.items[sectionId] = sections.items[sectionId];
          target.tree.push({ id: sectionId });
          delete sections.items[sectionId];
          sections.tree = sections.tree.filter(({ id }) => id !== sectionId);
        });
        return { valid: true };
      }),
      cacheSceneTextStats: vi.fn(async () => {}),
    },
  };
  store.setRepositoryState({
    repository: deps.projectService.getRepositoryState(),
  });
  store.setSceneId({ sceneId: "scene-1" });
  store.setSelectedSectionId({ selectedSectionId: "section-1" });
  store.setSelectedLineId({ selectedLineId: "line-2" });
  store.setUiConfig({
    uiConfig: isTouchMode ? { id: "touch", inputMode: "touch" } : {},
  });

  const viewData = () => sceneEditorStore.selectViewData({ state, i18n });
  const elements = () =>
    viewElements(
      renderViewTree(
        "src/pages/sceneEditorLexical/sceneEditorLexical.view.yaml",
        viewData(),
      ),
    );
  const findById = (id) =>
    elements().find((element) => element.data?.attrs?.id === id);
  return {
    deps,
    store,
    viewData,
    findById,
    getContextState,
    notice: (sectionIndex = 0) =>
      viewData().sectionEditorItems[sectionIndex].controlNotice,
    // The Control each line of the page sets, in order.
    pageControls: (sectionIndex = 0) =>
      store
        .selectScene()
        .sections[
          sectionIndex
        ].lines.map(({ actions }) => actions.control?.resourceId),
    savedControls: (sectionId = "section-1") => {
      const { lines } = readSections().items[sectionId];
      return lines.tree.map(
        ({ id }) => lines.items[id].actions.control?.resourceId,
      );
    },
    addControl: (sectionId = "section-1") =>
      handleAddControlClick(deps, {
        _event: { currentTarget: { dataset: { sectionId } } },
      }),
    // Types into a line and leaves time for the save.
    type: async (sectionId, lineId, text) => {
      const { lines } = store
        .selectScene()
        .sections.find(({ id }) => id === sectionId);
      await handleEditorDataChanged(deps, {
        _event: {
          currentTarget: { dataset: { sectionId } },
          detail: {
            selectedLineId: lineId,
            lines: lines.map((item) =>
              item.id === lineId
                ? {
                    ...item,
                    actions: { ...item.actions, dialogue: toDialogue(text) },
                  }
                : item,
            ),
          },
        },
      });
      await vi.runAllTimersAsync();
    },
    undo: async () => {
      handleUndoButtonClick(deps);
      await vi.runAllTimersAsync();
    },
    redo: async () => {
      handleRedoButtonClick(deps);
      await vi.runAllTimersAsync();
    },
  };
};

const lineEvent = (detail) => ({
  _event: { currentTarget: { dataset: { sectionId: "section-1" } }, detail },
});

describe("scene editor: a section's Control", () => {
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

  describe("stays on the first line", () => {
    it.each([
      [
        "a line is added before it",
        handleNewLine,
        { lineId: "line-1", position: "before" },
        4,
      ],
      [
        "it moves down",
        handleSwapLine,
        { lineId: "line-1", direction: "down" },
        3,
      ],
      [
        "the next line moves up",
        handleSwapLine,
        { lineId: "line-2", direction: "up" },
        3,
      ],
    ])("when %s, also once saved", async (_name, edit, detail, lineCount) => {
      const page = createPage({ firstLineActions: { control: CONTROL } });
      const expected = Array.from({ length: lineCount }, (_, index) =>
        index === 0 ? "control-1" : undefined,
      );

      await edit(page.deps, lineEvent(detail));
      expect(page.pageControls()).toEqual(expected);
      await vi.runAllTimersAsync();
      expect(page.savedControls()).toEqual(expected);
      expect(page.notice()).toBeUndefined();

      await page.undo();
      expect(page.savedControls()).toEqual(["control-1", undefined, undefined]);
      expect(page.store.selectScene().sections[0].lines[0].id).toBe("line-1");
    });

    it("leaves lines further down where they are", async () => {
      const page = createPage({ firstLineActions: { control: CONTROL } });
      await handleSwapLine(
        page.deps,
        lineEvent({ lineId: "line-2", direction: "down" }),
      );
      expect(page.pageControls()).toEqual(["control-1", undefined, undefined]);
    });
  });

  describe("missing", () => {
    it.each([false, true])(
      "is shown above the section's lines with a button that adds it (touch: %s)",
      async (isTouchMode) => {
        const page = createPage({ isTouchMode });
        expect(page.viewData().isTouchMode).toBe(isTouchMode);
        expect(page.findById("sectionControlNotice0")).toBeDefined();
        expect(page.findById("addControlButton0").data.attrs).toMatchObject({
          "data-section-id": "section-1",
        });
        expect(page.notice()).toMatchObject({
          message:
            "This section has no Control, so players can't click or tap to continue.",
          addControlLabel: "Add Control",
        });

        await page.addControl();

        expect(page.savedControls()).toEqual([
          "control-1",
          undefined,
          undefined,
        ]);
        expect(page.findById("sectionControlNotice0")).toBeUndefined();
        // The author stays on the line they were writing.
        expect(page.store.selectSelectedLineId()).toBe("line-2");

        await page.undo();
        expect(page.savedControls()).toEqual([undefined, undefined, undefined]);
        expect(page.notice()).toBeDefined();
      },
    );

    it("is shown once the author removes it from the first line", async () => {
      const page = createPage({ firstLineActions: { control: CONTROL } });
      expect(page.notice()).toBeUndefined();

      page.store.setSelectedLineId({ selectedLineId: "line-1" });
      await handleSystemActionsActionDelete(page.deps, {
        _event: { detail: { actionType: "control" } },
      });

      expect(page.notice()).toBeDefined();
    });

    it("says where it was removed when a later line removes it", async () => {
      const page = createPage({ firstLineActions: { control: CONTROL } });
      await handleSystemActionsActionDelete(page.deps, {
        _event: { detail: { actionType: "control" } },
      });

      expect(page.notice().message).toBe(
        "There is no Control from line 2 on, so players can't click or tap to continue.",
      );
      await page.addControl();
      expect(page.savedControls()).toEqual([
        "control-1",
        "control-1",
        undefined,
      ]);
      expect(page.notice()).toBeUndefined();
    });

    it("offers to replace a Control that never goes to the next line", async () => {
      const page = createPage({
        controls: [MENU_CONTROL_RESOURCE, CONTROL_RESOURCE],
        firstLineActions: {
          control: { resourceId: "control-2", resourceType: "control" },
        },
      });
      expect(page.notice()).toMatchObject({
        message:
          "This section's Control never goes to the next line, so players can't click or tap to continue.",
        addControlLabel: "Replace Control",
      });
      await page.addControl();
      expect(page.savedControls()[0]).toBe("control-1");
      expect(page.notice()).toBeUndefined();
    });

    it("says to create one when the project has none to add", async () => {
      const page = createPage({ controls: [] });
      expect(page.notice().canAddControl).toBe(false);
      expect(page.findById("sectionControlNotice0")).toBeDefined();
      expect(page.findById("addControlButton0")).toBeUndefined();

      await page.addControl();
      expect(page.deps.projectService.updateLineActions).not.toHaveBeenCalled();
    });

    it("keeps the notice and says why when the project refuses the change", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const page = createPage();
      page.deps.projectService.updateLineActions.mockResolvedValue({
        valid: false,
        error: { code: "validation_failed", message: "Refused" },
      });

      await page.addControl();

      expect(page.deps.appService.showAlert).toHaveBeenCalledOnce();
      expect(page.notice()).toBeDefined();
    });

    describe("in a section that is not selected", () => {
      const createTwoSectionPage = async () => {
        const page = createPage({
          firstLineActions: { control: CONTROL },
          otherSections: [{ id: "section-2", lines: threeLines("other") }],
        });
        // The page keeps a draft of a section the author wrote in.
        await page.type("section-2", "other-2", "Written");
        await page.type("section-1", "line-2", "Written");
        expect(page.store.selectSelectedSectionId()).toBe("section-1");
        expect(page.notice(0)).toBeUndefined();
        expect(page.notice(1)).toBeDefined();
        return page;
      };

      it("adds the Control as one undo step, and typing there keeps it", async () => {
        const page = await createTwoSectionPage();
        const withControl = ["control-1", undefined, undefined];
        const withoutControl = [undefined, undefined, undefined];

        await page.addControl("section-2");
        expect(page.savedControls("section-2")).toEqual(withControl);
        expect(page.pageControls(1)).toEqual(withControl);
        expect(page.notice(1)).toBeUndefined();

        await page.undo();
        expect(page.savedControls("section-2")).toEqual(withoutControl);
        expect(page.notice(1)).toBeDefined();
        await page.redo();
        expect(page.savedControls("section-2")).toEqual(withControl);
        expect(page.notice(1)).toBeUndefined();

        await page.type("section-2", "other-1", "Written later");
        expect(page.savedControls("section-2")).toEqual(withControl);
        await page.undo();
        expect(page.savedControls("section-2")).toEqual(withControl);
        expect(page.notice(1)).toBeUndefined();
      });

      it("keeps what is typed there while the Control saves", async () => {
        const page = await createTwoSectionPage();
        const { updateLineActions } = page.deps.projectService;
        const save = updateLineActions.getMockImplementation();
        updateLineActions.mockImplementation(async (payload) => {
          void page.type("section-2", "other-1", "Written meanwhile");
          return save(payload);
        });
        const noticesShown = [];
        page.deps.render.mockImplementation(() =>
          noticesShown.push(page.notice(1) !== undefined),
        );

        await page.addControl("section-2");
        expect(noticesShown.at(-1)).toBe(false);
        const [firstLine] = page.store.selectScene().sections[1].lines;
        expect(firstLine.actions).toEqual({
          control: CONTROL,
          dialogue: toDialogue("Written meanwhile"),
        });
      });

      it("adds no empty text to its line while another is typed", async () => {
        const [, ...otherLines] = threeLines("other");
        const page = createPage({
          firstLineActions: { control: CONTROL },
          otherSections: [
            {
              id: "section-2",
              lines: [{ id: "other-1", actions: {} }, ...otherLines],
            },
          ],
        });
        await page.type("section-2", "other-2", "Written");
        await page.type("section-1", "line-2", "Written");
        const { updateLineActions } = page.deps.projectService;
        const save = updateLineActions.getMockImplementation();
        updateLineActions.mockImplementation(async (payload) => {
          void page.type("section-2", "other-3", "Written meanwhile");
          return save(payload);
        });

        await page.addControl("section-2");
        const [firstLine, , thirdLine] =
          page.store.selectScene().sections[1].lines;
        expect(firstLine.actions).toEqual({ control: CONTROL });
        expect(thirdLine.actions.dialogue).toEqual(
          toDialogue("Written meanwhile"),
        );
      });
    });

    describe("with other scenes in the project", () => {
      const AUTO = { auto: { enabled: true, delay: 500 } };
      const createOtherScene = (firstLineActions) =>
        scene("scene-2", [
          { id: "scene-2-section", lines: threeLines("far", firstLineActions) },
        ]);

      it("is shown once their lines are read, which happens once", async () => {
        const page = createPage({
          otherScenes: [createOtherScene({ control: CONTROL })],
        });
        expect(page.notice()).toBeUndefined();

        await page.type("section-1", "line-2", "Written");
        expect(page.notice()).toBeDefined();
        await page.type("section-1", "line-2", "Written again");
        expect(page.getContextState).toHaveBeenCalledExactlyOnceWith({
          sceneIds: ["scene-2"],
        });
      });

      it("is not shown when one of them leaves automatic advance on", async () => {
        const page = createPage({
          otherScenes: [createOtherScene({ setNextLineConfig: AUTO })],
        });
        await page.type("section-1", "line-2", "Written");
        expect(page.getContextState).toHaveBeenCalledOnce();
        expect(page.notice()).toBeUndefined();
        await page.addControl();
        expect(page.savedControls()).toEqual([undefined, undefined, undefined]);
      });

      it("is not shown when their lines can't be read", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const page = createPage({ otherScenes: [createOtherScene()] });
        page.getContextState.mockRejectedValue(new Error("Not read"));
        await page.type("section-1", "line-2", "Written");
        expect(warn).toHaveBeenCalledOnce();
        expect(page.notice()).toBeUndefined();
      });

      it("does not read them for a scene whose sections have a Control", async () => {
        const page = createPage({
          firstLineActions: { control: CONTROL },
          otherScenes: [createOtherScene()],
        });
        await page.type("section-1", "line-2", "Written");
        expect(page.getContextState).not.toHaveBeenCalled();
      });

      it("reads them again after a section moves to one of them", async () => {
        const page = createPage({
          otherSections: [
            {
              id: "section-2",
              lines: threeLines("other", { control: CONTROL }),
            },
          ],
          otherScenes: [createOtherScene()],
        });
        await page.type("section-1", "line-2", "Written");
        expect(page.notice()).toBeDefined();

        await page.deps.projectService.updateLineActions({
          lineId: "other-1",
          data: { setNextLineConfig: AUTO },
        });
        page.store.showSectionMoveSceneDialog({ sectionId: "section-2" });
        await handleSectionMoveSceneFormActionClick(page.deps, {
          _event: {
            detail: { actionId: "submit", values: { sceneId: "scene-2" } },
          },
        });
        await vi.runAllTimersAsync();
        expect(page.viewData().sectionEditorItems).toHaveLength(1);
        expect(page.notice()).toBeUndefined();
      });
    });

    it("is translated", () => {
      expect(createPage({ i18n: JA_I18N }).notice().message).toBe(
        JA_I18N.sceneEditorPage.sectionControlMissing,
      );
    });
  });

  it("tells the Input action whether the selected line is the last stop", () => {
    const page = createPage({ firstLineActions: { control: CONTROL } });
    expect(page.findById("systemActions").data.props.isLastStop).toBe(false);
    page.store.setSelectedLineId({ selectedLineId: "line-3" });
    expect(page.findById("systemActions").data.props.isLastStop).toBe(true);
  });
});
