import { beforeEach, describe, expect, it, vi } from "vitest";
import createRouteEngine from "route-engine-js";

import { createPictureMemory } from "../../src/deps/services/shared/pictureMemory.js";
import {
  initializeSceneEditorPage,
  renderSceneEditorCanvas,
  renderSceneEditorState,
  restoreSceneEditorFromPreview,
} from "../../src/internal/ui/sceneEditor/runtime.js";

const SCENE_IDS = ["scene-1", "scene-2", "scene-3"];

const createProjectData = () => ({
  screen: { width: 1920, height: 1080, backgroundColor: "#000000" },
  resources: {
    images: Object.fromEntries(
      [...SCENE_IDS, "shared", "menu"].map((name) => [
        `${name}-image`,
        {
          id: `${name}-image`,
          fileId: `${name}.png`,
          fileType: "image/png",
          width: 1920,
          height: 1080,
        },
      ]),
    ),
    videos: {},
    sounds: {},
    fonts: {},
    colors: {},
    textStyles: {},
    controls: {},
    transforms: {},
    characters: {},
    animations: {},
    variables: {},
    layouts: {
      menu: {
        id: "menu",
        name: "Menu",
        layoutType: "general",
        elements: [
          { id: "menu-picture", type: "sprite", src: "menu.png", x: 0, y: 0 },
        ],
      },
    },
  },
  story: {
    initialSceneId: "scene-1",
    scenes: Object.fromEntries(
      SCENE_IDS.map((sceneId) => [
        sceneId,
        {
          name: sceneId,
          initialSectionId: `${sceneId}-section`,
          sections: {
            [`${sceneId}-section`]: {
              name: "Section",
              initialLineId: `${sceneId}-line-1`,
              lines: [
                {
                  id: `${sceneId}-line-1`,
                  actions: { background: { resourceId: `${sceneId}-image` } },
                },
                {
                  id: `${sceneId}-line-2`,
                  actions: { background: { resourceId: "shared-image" } },
                },
              ],
            },
          },
        },
      ]),
    ),
  },
});

// Graphics that free a picture as soon as nobody needs it and the canvas does
// not show it, so a picture that is not said to be needed is always missed.
const createGraphicsService = (projectData) => {
  const pictures = new Set(
    Object.values(projectData.resources.images).map(({ fileId }) => fileId),
  );
  const isPicture = (key) => pictures.has(key);
  const memory = createPictureMemory({ limitBytes: 0 });
  const loaded = new Set();
  const heldLoads = new Map();
  let engine;
  let initOptions;
  const free = () => {
    const sizes = new Map([...loaded].map((key) => [key, 1]));
    memory.selectFreeable(sizes).forEach((key) => loaded.delete(key));
  };
  const collectPictures = (value, found = new Set()) => {
    if (isPicture(value)) found.add(value);
    if (value && typeof value === "object") {
      Object.values(value).forEach((child) => collectPictures(child, found));
    }
    return found;
  };
  const service = {
    loaded,
    // The pictures of each drawn state, and those among them not loaded.
    drawn: [],
    missing: [],
    selectInitOptions: () => initOptions,
    // Loads of this picture wait until the returned function is called.
    holdLoad: (fileId) => {
      let release;
      heldLoads.set(
        fileId,
        new Promise((resolve) => {
          release = resolve;
        }),
      );
      return release;
    },
    init: async (options) => {
      initOptions = options;
    },
    hasLoadedAsset: (fileId) => loaded.has(fileId),
    setNeededAssets: ({ owner, fileIds }) => {
      memory.setNeeded(owner, fileIds);
      free();
    },
    loadAssets: vi.fn(async (assets) => {
      const fileIds = Object.keys(assets);
      await Promise.all(fileIds.map((fileId) => heldLoads.get(fileId)));
      fileIds.forEach((fileId) => loaded.add(fileId));
      free();
    }),
    initRouteEngine: (engineProjectData) => {
      engine = createRouteEngine({ handlePendingEffects() {} });
      engine.init({
        initialState: { global: {}, projectData: engineProjectData },
      });
    },
    engineSelectRenderState: () => engine.selectRenderState(),
    engineSelectPresentationState: () => engine.selectPresentationState(),
    engineSelectSectionLineChanges: (options) =>
      engine.selectSectionLineChanges(options),
    engineHandleActions: (actions, eventContext) =>
      engine.handleActions(actions, eventContext),
    ensureAudioAssetsLoaded: async () => {},
    setEngineAudioMuted: () => {},
    engineRenderCurrentState: ({ renderState }) => {
      const shown = [...collectPictures(renderState)];
      service.drawn.push(shown);
      service.missing.push(...shown.filter((key) => !loaded.has(key)));
      memory.stateDrawn(renderState, isPicture);
      memory.stateCompleted(isPicture);
    },
  };
  return service;
};

describe("the pictures the scene editor needs", () => {
  let deps;
  let graphicsService;
  let selection;
  let projectData;

  const select = (sceneId, line = 1) => {
    selection = {
      sceneId,
      sectionId: `${sceneId}-section`,
      lineId: `${sceneId}-line-${line}`,
    };
  };
  const renderScene = (sceneId, line) => {
    select(sceneId, line);
    return renderSceneEditorCanvas(deps, { skipRender: true });
  };

  beforeEach(async () => {
    projectData = createProjectData();
    graphicsService = createGraphicsService(projectData);
    const canvasRoot = { isConnected: true };
    let pageLoading = true;
    select("scene-1");
    deps = {
      graphicsService,
      appService: {
        showAlert: vi.fn(),
        getPayload: () => ({ s: "scene-1" }),
        setPayload: vi.fn(),
      },
      projectService: {
        ensureRepository: async () => {},
        setActiveSceneId: async () => {},
        getEnsuredProjectId: () => "project-one",
        getRepositoryState: () => ({}),
        getFileContent: async (fileId) => ({ url: `asset://${fileId}` }),
      },
      subject: { dispatch: vi.fn() },
      syncProjectState: vi.fn(),
      render: vi.fn(),
      i18n: {},
      refs: { previewCanvasHost: { getCanvasRoot: () => canvasRoot } },
      store: {
        hidePreviewScene: vi.fn(),
        selectSceneId: () => selection.sceneId,
        selectSelectedSectionId: () => selection.sectionId,
        selectSelectedLineId: () => selection.lineId,
        selectScene: () => ({
          sections: [{ id: selection.sectionId, lines: [] }],
        }),
        selectProjectData: () => projectData,
        selectIsMuted: () => true,
        selectIsScenePageLoading: () => pageLoading,
        selectIsSceneAssetLoading: () => false,
        selectPreviewScene: () => ({ previewVisible: false }),
        selectWarnedAssetFileIds: () => [],
        markAssetWarningsShown: vi.fn(),
        setSceneId: vi.fn(),
        setSelectedSectionId: vi.fn(),
        setSelectedLineId: vi.fn(),
        setPresentationState: vi.fn(),
        setSectionLineChanges: vi.fn(),
        setSceneAssetLoading: vi.fn(),
        setSceneLoadingProgress: vi.fn(),
        setSceneLoadingDetailsVisible: vi.fn(),
        setScenePageLoading: ({ isLoading }) => {
          pageLoading = isLoading;
        },
      },
    };
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    await initializeSceneEditorPage(deps);
    vi.useRealTimers();
    pageLoading = false;
  });

  it("starts graphics that free the pictures not needed", () => {
    expect(graphicsService.selectInitOptions()).toMatchObject({
      freeUnusedPictures: true,
    });
  });

  it("lets the pictures of a scene go once the next one is drawn", async () => {
    expect([...graphicsService.loaded].sort()).toEqual([
      "scene-1.png",
      "shared.png",
    ]);
    await renderScene("scene-2");
    await renderScene("scene-3");
    expect([...graphicsService.loaded].sort()).toEqual([
      "scene-3.png",
      "shared.png",
    ]);

    await renderScene("scene-1");

    expect(graphicsService.drawn.at(-1)).toEqual(["scene-1.png"]);
    expect(graphicsService.missing).toEqual([]);
    // The picture both scenes use was never loaded again.
    expect(
      graphicsService.loadAssets.mock.calls.filter(
        ([assets]) => assets["shared.png"],
      ),
    ).toHaveLength(1);
  });

  it("does not read the file of a picture freed not long ago again", async () => {
    const freedSource = { buffer: new ArrayBuffer(4), type: "image/png" };
    graphicsService.getFreedAssetSource = (fileId) =>
      fileId === "scene-2.png" ? freedSource : undefined;
    const readFile = vi.spyOn(deps.projectService, "getFileContent");

    await renderScene("scene-2");
    await renderScene("scene-3");

    expect(readFile.mock.calls.map(([fileId]) => fileId)).toEqual([
      "scene-3.png",
    ]);
    expect(graphicsService.loadAssets).toHaveBeenCalledWith({
      "scene-2.png": freedSource,
    });
    expect(graphicsService.missing).toEqual([]);
  });

  it("keeps every picture of the scene while its lines are drawn", async () => {
    await renderScene("scene-1", 2);
    select("scene-1", 1);
    await renderSceneEditorState(deps);
    expect(graphicsService.loaded).toContain("scene-1.png");
    expect(graphicsService.loaded).toContain("shared.png");
    expect(graphicsService.loadAssets).toHaveBeenCalledTimes(1);
    expect(graphicsService.missing).toEqual([]);
  });

  it("draws the right pictures when scenes are switched while they load", async () => {
    const releaseSecond = graphicsService.holdLoad("scene-2.png");
    const second = renderScene("scene-2");
    await vi.waitFor(() =>
      expect(graphicsService.loadAssets).toHaveBeenCalledTimes(2),
    );
    // Two more switches, the last one back to the scene still loading.
    const third = renderScene("scene-3");
    const secondAgain = renderScene("scene-2");
    releaseSecond();
    await Promise.all([second, third, secondAgain]);

    expect(graphicsService.drawn.at(-1)).toEqual(["scene-2.png"]);
    expect(graphicsService.missing).toEqual([]);

    // The scene passed through on the way does not stay needed.
    await renderScene("scene-2");
    expect(graphicsService.missing).toEqual([]);
    expect([...graphicsService.loaded].sort()).toEqual([
      "scene-2.png",
      "shared.png",
    ]);
  });

  it("keeps the scene on the canvas when the next one fails", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const { initRouteEngine } = graphicsService;
    graphicsService.initRouteEngine = () => {
      throw new Error("Engine stopped for the test");
    };
    await expect(renderScene("scene-2")).rejects.toThrow("Engine stopped");
    graphicsService.initRouteEngine = initRouteEngine;
    consoleError.mockRestore();

    expect([...graphicsService.loaded].sort()).toEqual([
      "scene-1.png",
      "shared.png",
    ]);
  });

  it("keeps the scene a click in the canvas leads to until the canvas is drawn again", async () => {
    const { beforeHandleActions } = graphicsService.selectInitOptions();
    await beforeHandleActions(
      {
        sectionTransition: {
          sceneId: "scene-2",
          sectionId: "scene-2-section",
        },
      },
      {},
    );
    expect(graphicsService.loaded).toContain("scene-2.png");

    await renderScene("scene-1");

    expect([...graphicsService.loaded].sort()).toEqual([
      "scene-1.png",
      "shared.png",
    ]);
  });

  it("loads a layout when a click opens it, not on return from the full-screen preview", async () => {
    await restoreSceneEditorFromPreview(deps);
    expect(graphicsService.drawn.at(-1)).toEqual(["scene-1.png"]);
    expect(graphicsService.loaded).not.toContain("menu.png");

    const { beforeHandleActions } = graphicsService.selectInitOptions();
    await beforeHandleActions({ pushOverlay: { resourceId: "menu" } }, {});
    expect(graphicsService.loaded).toContain("menu.png");
  });
});
