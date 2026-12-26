import { readFileSync } from "node:fs";
import { Subject } from "rxjs";
import { h } from "snabbdom/build/h.js";
import yaml from "js-yaml";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseView } from "../../node_modules/@rettangoli/fe/src/parser.js";
import { parse } from "../../node_modules/@rettangoli/fe/node_modules/jempl/src/index.js";
import * as handlers from "../../src/pages/sceneEditorLexical/sceneEditorLexical.handlers.js";
import * as storeModule from "../../src/pages/sceneEditorLexical/sceneEditorLexical.store.js";
import { composeRepositoryState } from "../../src/deps/services/shared/projectRepositoryViews/sceneStateView.js";
import { projectRepositoryStateToDomainState } from "../../src/internal/project/projection.js";
import { EN_I18N } from "../support/i18n.js";
import { createRetainedEditHistoryService } from "../../src/deps/services/shared/retainedEditHistoryService.js";

const SCENE_EDITOR_VIEW = yaml.load(
  readFileSync(
    new URL(
      "../../src/pages/sceneEditorLexical/sceneEditorLexical.view.yaml",
      import.meta.url,
    ),
    "utf8",
  ),
);

const bindStore = (state) =>
  Object.fromEntries(
    Object.entries(storeModule)
      .filter(([, value]) => typeof value === "function")
      .map(([name, fn]) => [
        name,
        (payload) => fn({ state, i18n: EN_I18N }, payload),
      ]),
  );

const createLine = (id, text) => ({
  id,
  actions: {
    dialogue: { content: [{ text }] },
    updateVariable: {
      id: `update-${id}`,
      operations: [{ variableId: "variable-1", op: "set", value: 1 }],
    },
  },
});

const createTree = (items) => ({
  items: Object.fromEntries(items.map((item) => [item.id, item])),
  tree: items.map((item) => ({ id: item.id, children: [] })),
});

const createSection = (id, lines = []) => ({
  id,
  name: id,
  lines: createTree(lines),
});

const createScene = (id, sections) => ({
  id,
  type: "scene",
  name: id,
  sections: createTree(sections),
});

const OTHER_SECTION_ID = "x-5\u{1F600}";

// Main state holds each scene's sections without lines. Only the scene the
// project has loaded adds its lines, as in the app.
const createProject = () => {
  const loadedScenes = {
    "scene-1": createScene("scene-1", [
      createSection("section-1", [createLine("line-1", "First")]),
      createSection("section-2", [createLine("line-2", "Second")]),
      createSection("section-3", [
        createLine("line-3", "Third"),
        createLine("line-4", "Third, continued"),
      ]),
    ]),
    "scene-2": createScene("scene-2", [
      createSection("section-4", [createLine("line-5", "Other scene")]),
    ]),
    // A section id with characters a view id may not hold.
    "scene-3": createScene("scene-3", [
      createSection(OTHER_SECTION_ID, [createLine("line-6", "Third scene")]),
    ]),
  };
  const mainState = {
    project: { resolution: { width: 1920, height: 1080 } },
    story: { initialSceneId: "scene-1" },
    scenes: {
      items: {
        "scene-1": createScene("scene-1", [
          createSection("section-1"),
          createSection("section-2"),
          createSection("section-3"),
        ]),
        "scene-2": createScene("scene-2", [createSection("section-4")]),
        "scene-3": createScene("scene-3", [createSection(OTHER_SECTION_ID)]),
      },
      tree: [
        { id: "scene-1", children: [] },
        { id: "scene-2", children: [] },
        { id: "scene-3", children: [] },
      ],
    },
  };
  let activeSceneId;
  let activeSceneRequestCount = 0;
  let notifyListener;
  // A scene listed here loads once its promise resolves, and is the project's
  // active one from then on. Its overview, listed in the second, still holds
  // back the end of the load.
  const sceneLoads = {};
  const sceneOverviews = {};
  const getRepositoryState = () =>
    composeRepositoryState({
      mainState,
      activeSceneId,
      activeSceneState: activeSceneId
        ? {
            scenes: { items: { [activeSceneId]: loadedScenes[activeSceneId] } },
          }
        : undefined,
    });
  const getDomainState = () =>
    projectRepositoryStateToDomainState({
      repositoryState: getRepositoryState(),
    });

  const notify = () =>
    notifyListener?.({
      repositoryState: getRepositoryState(),
      domainState: getDomainState(),
      revision: 1,
    });

  return {
    sceneLoads,
    sceneOverviews,
    notify,
    getActiveSceneId: () => activeSceneId,
    getSavedText: (sceneId, sectionId) =>
      Object.values(
        loadedScenes[sceneId].sections.items[sectionId].lines.items,
      ).map((line) => line.actions.dialogue.content[0].text),
    deleteScene: (sceneId) => {
      delete mainState.scenes.items[sceneId];
      mainState.scenes.tree = mainState.scenes.tree.filter(
        ({ id }) => id !== sceneId,
      );
      delete loadedScenes[sceneId];
    },
    ensureRepository: async () => {},
    getCurrentProjectInfo: async () => ({ language: "en" }),
    clearActiveSceneId: vi.fn(async () => {
      activeSceneId = undefined;
    }),
    subscribeProjectState: (listener) => {
      notifyListener = listener;
      return () => {};
    },
    // Like the project runtime, this makes the scene asked for last the active
    // one, and notifies the new state before it resolves.
    setActiveSceneId: vi.fn(async (sceneId) => {
      activeSceneRequestCount += 1;
      const requestCount = activeSceneRequestCount;
      if (activeSceneId === sceneId) {
        return;
      }
      await sceneLoads[sceneId];
      if (requestCount !== activeSceneRequestCount) {
        return;
      }
      activeSceneId = sceneId;
      await sceneOverviews[sceneId];
      notify();
    }),
    getEnsuredProjectId: () => "project-1",
    getRepositoryState,
    getDomainState,
    ensureRepository: async () => ({
      getContextState: async () => ({
        ...mainState,
        scenes: { items: loadedScenes },
      }),
    }),
    getRepositoryRevision: () => 1,
    cacheSceneTextStats: vi.fn(async () => {}),
    syncSectionLinesSnapshot: vi.fn(async ({ sectionId, lines }) => {
      for (const scene of Object.values(loadedScenes)) {
        if (scene.sections.items[sectionId]) {
          scene.sections.items[sectionId].lines = createTree(
            structuredClone(lines),
          );
        }
      }
      notify();
      return { valid: true };
    }),
  };
};

const mountSceneEditor = ({ projectService = createProject() } = {}) => {
  const state = storeModule.createInitialState();
  const store = bindStore(state);
  const subject = new Subject();
  subject.dispatch = (action, payload) => subject.next({ action, payload });
  let routePayload = { p: "project-1" };
  const deps = {
    store,
    projectService,
    appService: {
      ...createRetainedEditHistoryService(),
      getUserConfig: () => undefined,
      registerBeforeNavigation: () => () => {},
      getPayload: () => routePayload,
      setPayload: (payload) => {
        routePayload = payload;
      },
      navigate: vi.fn(),
      getPlatform: () => "web",
      showToast: vi.fn(),
      showAlert: vi.fn(),
      showAlertWhenIdle: vi.fn(),
      reportError: vi.fn(),
      blurActiveElement: vi.fn(),
    },
    browserEventsClient: { subscribeWindowEvent: () => () => {} },
    graphicsService: {
      engineSelectSectionLineChanges: () => ({}),
      destroy: vi.fn(async () => {}),
    },
    refs: {},
    render: vi.fn(),
    subject,
    i18n: EN_I18N,
    uiConfig: {},
  };
  const unmount = handlers.handleBeforeMount(deps);
  return { deps, state, store, projectService, unmount };
};

const selectShownLineIds = (store) =>
  Object.fromEntries(
    store
      .selectScene()
      .sections.map((section) => [
        section.id,
        section.lines.map((line) => line.id),
      ]),
  );

const selectCachedLineCounts = (projectService, sceneId) =>
  projectService.cacheSceneTextStats.mock.calls
    .filter(([options]) => options.sceneId === sceneId)
    .map(([options]) => options.textStats.lineCount);

const editSectionThree = (deps) =>
  handlers.handleEditorDataChanged(deps, {
    _event: {
      currentTarget: { dataset: { sectionId: "section-3" } },
      detail: {
        lines: [
          createLine("line-3", "Third"),
          createLine("line-4", "Third, continued"),
        ],
        selectedLineId: "line-4",
        reason: "text",
      },
    },
  });

const SCENE_ONE_LINE_IDS = {
  "section-1": ["line-1"],
  "section-2": ["line-2"],
  "section-3": ["line-3", "line-4"],
};

const renderSectionBlockKeys = (state) => {
  const rendered = parseView({
    h,
    template: parse(SCENE_EDITOR_VIEW.template),
    viewData: storeModule.selectViewData({ state, i18n: EN_I18N }),
    refs: SCENE_EDITOR_VIEW.refs,
    handlers,
  });
  const keys = [];
  const visit = (node) => {
    if (node.data?.attrs?.["data-section-block-id"]) {
      keys.push(node.data.key);
    }
    node.children?.forEach(visit);
  };
  visit(rendered);
  return keys;
};

describe("scene editor scene switch", () => {
  it("keeps the lines of the section selected when the scene was left", async () => {
    const { deps, store, projectService } = mountSceneEditor();
    await handlers.syncSceneEditorRoutePayload(deps, { s: "scene-1" });

    // Editing section 3 selects it.
    await editSectionThree(deps);
    expect(store.selectSelectedSectionId()).toBe("section-3");

    // Another scene, then back, without leaving the scene editor, as from
    // Recently Visited or Back.
    await handlers.syncSceneEditorRoutePayload(deps, { s: "scene-2" });
    await handlers.syncSceneEditorRoutePayload(deps, { s: "scene-1" });

    expect(selectShownLineIds(store)).toEqual(SCENE_ONE_LINE_IDS);
    // Scene 1's text stats are never counted from scene 2's lines.
    expect(new Set(selectCachedLineCounts(projectService, "scene-1"))).toEqual(
      new Set([4]),
    );
    // Only the edit is saved, when scene 1 is left.
    expect(
      projectService.syncSectionLinesSnapshot.mock.calls.map(([options]) => [
        options.sectionId,
        options.lines.map((line) => line.id),
      ]),
    ).toEqual([["section-3", ["line-3", "line-4"]]]);
  });

  // Types into a line, which records an undo step.
  const typeInLine = (deps, { sectionId, lineId, text }) =>
    handlers.handleEditorDataChanged(deps, {
      _event: {
        currentTarget: { dataset: { sectionId } },
        detail: {
          lines: [createLine(lineId, text)],
          selectedLineId: lineId,
          reason: "text",
        },
      },
    });

  it("keeps a scene's undo history while another scene is opened without an edit", async () => {
    const { deps, store } = mountSceneEditor();
    await handlers.syncSceneEditorRoutePayload(deps, { s: "scene-1" });
    await typeInLine(deps, {
      sectionId: "section-1",
      lineId: "line-1",
      text: "First, edited",
    });
    expect(store.selectEditHistory().undo).toHaveLength(1);

    await handlers.syncSceneEditorRoutePayload(deps, { s: "scene-2" });
    expect(store.selectEditHistory().undo).toHaveLength(0);
    await handlers.syncSceneEditorRoutePayload(deps, { s: "scene-1" });

    expect(store.selectEditHistory().undo).toHaveLength(1);
  });

  it("drops a scene's undo history once another scene is edited", async () => {
    const { deps, store } = mountSceneEditor();
    await handlers.syncSceneEditorRoutePayload(deps, { s: "scene-1" });
    await typeInLine(deps, {
      sectionId: "section-1",
      lineId: "line-1",
      text: "First, edited",
    });

    await handlers.syncSceneEditorRoutePayload(deps, { s: "scene-2" });
    await typeInLine(deps, {
      sectionId: "section-4",
      lineId: "line-5",
      text: "Other scene, edited",
    });
    await handlers.syncSceneEditorRoutePayload(deps, { s: "scene-1" });
    expect(store.selectEditHistory().undo).toHaveLength(0);

    // Scene 2 now has the history that is kept.
    await handlers.syncSceneEditorRoutePayload(deps, { s: "scene-2" });
    expect(store.selectEditHistory().undo).toHaveLength(1);
  });

  it("ignores the project state while a replaced switch ends and the next still loads", async () => {
    const { deps, store, projectService } = mountSceneEditor();
    await handlers.syncSceneEditorRoutePayload(deps, { s: "scene-1" });
    await editSectionThree(deps);

    // Scene 2 is opened, then scene 3 before scene 2 has loaded.
    let finishSceneTwoLoad;
    let finishSceneThreeLoad;
    projectService.sceneLoads["scene-2"] = new Promise((resolve) => {
      finishSceneTwoLoad = resolve;
    });
    projectService.sceneLoads["scene-3"] = new Promise((resolve) => {
      finishSceneThreeLoad = resolve;
    });
    const toSceneTwo = handlers.syncSceneEditorRoutePayload(deps, {
      s: "scene-2",
    });
    await vi.waitFor(() =>
      expect(projectService.setActiveSceneId).toHaveBeenLastCalledWith(
        "scene-2",
      ),
    );
    const toSceneThree = handlers.syncSceneEditorRoutePayload(deps, {
      s: "scene-3",
    });
    await vi.waitFor(() =>
      expect(projectService.setActiveSceneId).toHaveBeenLastCalledWith(
        "scene-3",
      ),
    );

    // Scene 2's switch ends first; scene 3's state arrives after it.
    finishSceneTwoLoad();
    await toSceneTwo;
    finishSceneThreeLoad();
    await toSceneThree;
    expect(store.selectSceneId()).toBe("scene-3");

    expect(new Set(selectCachedLineCounts(projectService, "scene-1"))).toEqual(
      new Set([4]),
    );
    await handlers.syncSceneEditorRoutePayload(deps, { s: "scene-1" });
    expect(selectShownLineIds(store)).toEqual(SCENE_ONE_LINE_IDS);
  });

  it("drops saved drafts when the scene changes and keeps unsaved ones", () => {
    const state = storeModule.createInitialState();
    const store = bindStore(state);
    store.setSceneId({ sceneId: "scene-1" });
    store.setDraftSection({
      draftSection: {
        sceneId: "scene-1",
        sectionId: "section-1",
        lines: [createLine("line-1", "First")],
        dirty: false,
      },
    });
    store.setDraftSection({
      draftSection: {
        sceneId: "scene-1",
        sectionId: "section-2",
        lines: [createLine("line-2", "Second, edited")],
        dirty: true,
      },
    });
    store.setDraftSection({
      draftSection: {
        sceneId: "scene-2",
        sectionId: "section-4",
        lines: [createLine("line-5", "Other scene")],
        dirty: false,
      },
    });

    store.setSceneId({ sceneId: "scene-2" });

    expect(Object.keys(state.draftSections)).toEqual(["scene-1:section-2"]);
  });

  it("keys each section's block, and so its editor, by the section", async () => {
    const state = storeModule.createInitialState();
    const store = bindStore(state);
    const project = createProject();

    const renderScene = async (sceneId) => {
      await project.setActiveSceneId(sceneId);
      store.setRepositoryState({ repository: project.getRepositoryState() });
      store.setDomainState({ domainState: project.getDomainState() });
      store.setSceneId({ sceneId });
      return renderSectionBlockKeys(state);
    };

    // The first section of each scene gets its own key, so the editor of
    // scene 1's first section is not reused for scene 2's first section.
    // Characters a view id may not hold, and "x", are escaped.
    const sceneOneKeys = await renderScene("scene-1");
    expect(sceneOneKeys).toEqual([
      "sectionBlocksectionx00002d1",
      "sectionBlocksectionx00002d2",
      "sectionBlocksectionx00002d3",
    ]);
    expect(await renderScene("scene-2")).toEqual([
      "sectionBlocksectionx00002d4",
    ]);
    expect(await renderScene("scene-3")).toEqual([
      "sectionBlockx000078x00002d5x01f600",
    ]);
    expect(await renderScene("scene-1")).toEqual(sceneOneKeys);
  });
});

describe("scene editor scene requests", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  // Lets every step run that waits for nothing held back.
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

  const createHold = () => {
    const hold = {};
    hold.promise = new Promise((resolve, reject) => {
      hold.release = resolve;
      hold.fail = reject;
    });
    hold.promise.catch(() => {});
    return hold;
  };

  const createCanvasRoot = () =>
    Object.assign(new EventTarget(), { isConnected: true });

  // Asks for a scene as the app does. The app puts the route in the address
  // right after.
  const requestScene = (deps, sceneId, payload = {}) => {
    const routePayload = { p: "project-1", s: sceneId, ...payload };
    deps.subject.dispatch("redirect", {
      path: "/project/scene-editor",
      payload: routePayload,
    });
    deps.appService.setPayload(routePayload);
  };

  const openSceneOne = async () => {
    const page = mountSceneEditor();
    requestScene(page.deps, "scene-1");
    await settle();
    page.store.setSelectedSectionId({ selectedSectionId: "section-3" });
    page.store.setSelectedLineId({ selectedLineId: "line-4" });
    page.renderCanvas = vi.fn();
    page.deps.subject.subscribe(({ action, payload }) => {
      if (action === "sceneEditor.renderCanvas") {
        page.renderCanvas(payload);
      }
    });
    return page;
  };

  // The scene is shown, and the project, the address and the canvas are on it.
  const expectSceneShown = (
    { deps, store, projectService, renderCanvas },
    sceneId,
    { sectionId, lineId },
  ) => {
    expect(store.selectSceneId()).toBe(sceneId);
    expect(store.selectIsScenePageLoading()).toBe(false);
    expect(store.selectIsNextSceneLoading()).toBe(false);
    expect(store.selectSelectedSectionId()).toBe(sectionId);
    expect(store.selectSelectedLineId()).toBe(lineId);
    expect(projectService.getActiveSceneId()).toBe(sceneId);
    expect(deps.appService.getPayload()).toEqual({
      p: "project-1",
      s: sceneId,
      sectionId,
      lineId,
    });
    expect(renderCanvas).toHaveBeenLastCalledWith({ skipAnimations: true });
  };

  const SCENE_ONE_SELECTION = { sectionId: "section-3", lineId: "line-4" };
  const SCENE_THREE_SELECTION = {
    sectionId: OTHER_SECTION_ID,
    lineId: "line-6",
  };

  it("stays on the open scene when it is asked for right after another one", async () => {
    const page = await openSceneOne();

    requestScene(page.deps, "scene-2");
    requestScene(page.deps, "scene-1");
    await settle();

    expectSceneShown(page, "scene-1", SCENE_ONE_SELECTION);
    expect(selectShownLineIds(page.store)).toEqual(SCENE_ONE_LINE_IDS);
  });

  // Until its overview is there, the next scene is already the project's
  // active one.
  it.each([["sceneLoads"], ["sceneOverviews"]])(
    "goes back to the open scene without waiting for the other one (%s)",
    async (held) => {
      const page = await openSceneOne();
      const hold = createHold();
      page.projectService[held]["scene-2"] = hold.promise;

      requestScene(page.deps, "scene-2");
      await settle();
      expect(page.store.selectIsScenePageLoading()).toBe(true);
      requestScene(page.deps, "scene-1");
      await settle();
      expectSceneShown(page, "scene-1", SCENE_ONE_SELECTION);

      hold.release();
      await settle();
      expectSceneShown(page, "scene-1", SCENE_ONE_SELECTION);

      // The project's next change still has the open scene's lines.
      page.projectService.notify();
      await settle();
      expect(selectShownLineIds(page.store)).toEqual(SCENE_ONE_LINE_IDS);
    },
  );

  it("shows the scene asked for last when the one before it loads longer", async () => {
    const page = await openSceneOne();
    const hold = createHold();
    page.projectService.sceneLoads["scene-2"] = hold.promise;

    requestScene(page.deps, "scene-2");
    await settle();
    requestScene(page.deps, "scene-3");
    await settle();
    expectSceneShown(page, "scene-3", SCENE_THREE_SELECTION);

    hold.release();
    await settle();
    page.projectService.notify();
    await settle();
    expectSceneShown(page, "scene-3", SCENE_THREE_SELECTION);
    expect(selectShownLineIds(page.store)).toEqual({
      [OTHER_SECTION_ID]: ["line-6"],
    });
  });

  it.each([["sceneLoads"], ["sceneOverviews"]])(
    "keeps the open scene when the next one fails to load (%s)",
    async (held) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const page = await openSceneOne();
      const hold = createHold();
      page.projectService[held]["scene-2"] = hold.promise;

      requestScene(page.deps, "scene-2");
      await settle();
      hold.fail(new Error("Storage read failed"));
      await settle();

      expectSceneShown(page, "scene-1", SCENE_ONE_SELECTION);
      expect(selectShownLineIds(page.store)).toEqual(SCENE_ONE_LINE_IDS);
      expect(page.deps.appService.showToast).toHaveBeenCalledTimes(1);
    },
  );

  it("keeps the open scene when the next one was deleted", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const page = await openSceneOne();
    page.projectService.deleteScene("scene-2");

    requestScene(page.deps, "scene-2");
    await settle();

    expectSceneShown(page, "scene-1", SCENE_ONE_SELECTION);
    expect(page.deps.appService.showToast).toHaveBeenCalledTimes(1);
  });

  it("says nothing when a scene nobody waits for any more fails to load", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const page = await openSceneOne();
    const hold = createHold();
    page.projectService.sceneLoads["scene-2"] = hold.promise;

    requestScene(page.deps, "scene-2");
    await settle();
    requestScene(page.deps, "scene-3");
    hold.fail(new Error("Storage read failed"));
    await settle();

    expectSceneShown(page, "scene-3", SCENE_THREE_SELECTION);
    expect(page.deps.appService.showToast).not.toHaveBeenCalled();
  });

  it("leaves to the scene list when the open scene cannot be loaded again either", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const page = await openSceneOne();
    page.projectService.setActiveSceneId.mockRejectedValue(
      new Error("Storage read failed"),
    );

    requestScene(page.deps, "scene-2");
    await settle();

    expect(page.deps.appService.navigate).toHaveBeenCalledWith(
      "/project/scenes",
      expect.objectContaining({ p: "project-1" }),
      { historyMode: "replace" },
    );
  });

  it("leaves the next page's address alone when the editor is left while a scene loads", async () => {
    const page = await openSceneOne();
    const hold = createHold();
    page.projectService.sceneLoads["scene-2"] = hold.promise;

    requestScene(page.deps, "scene-2");
    await settle();
    await page.unmount();
    page.deps.appService.setPayload({ p: "project-1" });
    hold.release();
    await settle();

    expect(page.deps.appService.getPayload()).toEqual({ p: "project-1" });
    expect(page.deps.appService.showToast).not.toHaveBeenCalled();
  });

  it("saves and keeps what is typed in the open scene while the next one loads", async () => {
    const page = await openSceneOne();
    const { deps, projectService } = page;
    const typeInLineTwo = (text) =>
      handlers.handleEditorDataChanged(deps, {
        _event: {
          currentTarget: { dataset: { sectionId: "section-2" } },
          detail: {
            lines: [createLine("line-2", text)],
            selectedLineId: "line-2",
            reason: "text",
          },
        },
      });
    const hold = createHold();
    projectService.sceneOverviews["scene-2"] = hold.promise;

    await typeInLineTwo("Before");
    requestScene(deps, "scene-2");
    await settle();
    expect(projectService.getActiveSceneId()).toBe("scene-2");

    // An autosave runs while the project has the next scene's lines only.
    await typeInLineTwo("Before, during");
    await handlers.prepareSceneEditorNavigation(deps, { reason: "background" });
    expect(projectService.getSavedText("scene-1", "section-2")).toEqual([
      "Before, during",
    ]);
    expect(selectShownLineIds(page.store)).toEqual(SCENE_ONE_LINE_IDS);

    await typeInLineTwo("Before, during, after");
    requestScene(deps, "scene-1");
    await settle();
    hold.release();
    await settle();

    expect(projectService.getSavedText("scene-1", "section-2")).toEqual([
      "Before, during, after",
    ]);
    expect(selectShownLineIds(page.store)).toEqual(SCENE_ONE_LINE_IDS);
    expect(
      page.store.selectScene().sections[1].lines[0].actions.dialogue.content,
    ).toEqual([{ text: "Before, during, after" }]);
    expect(page.store.selectPendingDraftSections()).toEqual([]);
  });

  describe("full-screen preview", () => {
    it("does not open while another scene loads", async () => {
      const page = await openSceneOne();
      const hold = createHold();
      page.projectService.sceneLoads["scene-2"] = hold.promise;

      requestScene(page.deps, "scene-2");
      await settle();
      handlers.handlePreviewShortcut(page.deps);
      await settle();
      expect(page.store.selectPreviewScene().previewVisible).toBe(false);

      hold.release();
      await settle();
      handlers.handlePreviewShortcut(page.deps);
      await settle();
      expect(page.store.selectPreviewScene().previewVisible).toBe(true);
    });

    it("does not open over a scene asked for while its lines were saved", async () => {
      const page = await openSceneOne();

      handlers.handlePreviewClick(page.deps);
      requestScene(page.deps, "scene-2");
      await settle();

      expect(page.store.selectSceneId()).toBe("scene-2");
      expect(page.store.selectPreviewScene().previewVisible).toBe(false);
    });

    it("gives the graphics back to the page's canvas when another scene is asked for", async () => {
      const page = await openSceneOne();
      const canvasRoot = createCanvasRoot();
      page.deps.refs.previewCanvasHost = { getCanvasRoot: () => canvasRoot };
      page.deps.graphicsService.init = vi.fn(() => new Promise(() => {}));
      vi.stubGlobal("requestAnimationFrame", (callback) =>
        setTimeout(callback, 0),
      );
      handlers.handlePreviewClick(page.deps);
      await settle();
      expect(page.store.selectPreviewScene().previewVisible).toBe(true);

      requestScene(page.deps, "scene-2");
      requestScene(page.deps, "scene-3");
      await settle();

      expect(page.store.selectPreviewScene().previewVisible).toBe(false);
      expect(page.deps.graphicsService.init).toHaveBeenCalledTimes(1);
      expect(page.deps.graphicsService.init).toHaveBeenCalledWith(
        expect.objectContaining({ canvas: canvasRoot }),
      );
      await page.unmount();
      vi.unstubAllGlobals();
    });
  });

  describe("while the page opens its first scene", () => {
    // The page on a device without graphics, which opens without a canvas.
    const openPage = async () => {
      const page = mountSceneEditor();
      const hold = createHold();
      page.projectService.sceneLoads["scene-1"] = hold.promise;
      const canvasRoot = createCanvasRoot();
      page.deps.refs.previewCanvasHost = { getCanvasRoot: () => canvasRoot };
      page.deps.graphicsService.init = vi.fn(async () => {
        throw new Error("This browser does not support WebGL");
      });
      page.deps.appService.setPayload({ p: "project-1", s: "scene-1" });
      vi.stubGlobal("requestAnimationFrame", (callback) =>
        setTimeout(callback, 0),
      );
      const opened = handlers.handleAfterMount(page.deps);
      await settle();
      return { ...page, hold, opened };
    };

    afterEach(() => vi.unstubAllGlobals());

    it.each([
      ["loads", (hold) => hold.release()],
      ["fails to load", (hold) => hold.fail(new Error("Storage read failed"))],
    ])(
      "shows another scene asked for meanwhile, when the first one then %s",
      async (_name, end) => {
        const page = await openPage();

        requestScene(page.deps, "scene-2");
        await settle();
        end(page.hold);
        await page.opened;
        await settle();

        expect(page.store.selectSceneId()).toBe("scene-2");
        expect(page.store.selectIsScenePageLoading()).toBe(false);
        expect(page.projectService.getActiveSceneId()).toBe("scene-2");
        expect(page.deps.appService.getPayload()).toMatchObject({
          s: "scene-2",
          lineId: "line-5",
        });
        expect(page.deps.graphicsService.init).toHaveBeenCalledTimes(1);
        expect(page.deps.appService.navigate).not.toHaveBeenCalled();
      },
    );

    it("shows the first scene when it is asked for again after another one", async () => {
      const page = await openPage();

      requestScene(page.deps, "scene-2");
      requestScene(page.deps, "scene-1");
      await settle();
      expect(page.store.selectIsScenePageLoading()).toBe(true);
      page.hold.release();
      await page.opened;
      await settle();

      expect(page.store.selectSceneId()).toBe("scene-1");
      expect(page.store.selectIsScenePageLoading()).toBe(false);
      expect(selectShownLineIds(page.store)).toEqual(SCENE_ONE_LINE_IDS);
      expect(page.deps.appService.navigate).not.toHaveBeenCalled();
    });
  });
});
