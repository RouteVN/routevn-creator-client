// The preview loads scenes as the story reaches them. These tests mount the
// preview with its real project data and store code, a repository that only
// hands out the scenes asked for, and a graphics service that records what it
// is given.
import { afterEach, describe, expect, it, vi } from "vitest";
import * as previewStore from "../../src/components/vnPreview/vnPreview.store.js";
import { handleAfterMount } from "../../src/components/vnPreview/vnPreview.handlers.js";
import { cancelPreviewStartup } from "../../src/components/vnPreview/support/vnPreviewStartup.js";
import { EN_I18N } from "../support/i18n.js";

const SCENE_IDS = ["scene-1", "scene-2", "scene-3", "scene-4", "scene-5"];
const sectionIdOf = (sceneId) => `${sceneId}-section-1`;
const lineIdOf = (sceneId, number) => `${sceneId}-line-${number}`;
const imageIdOf = (sceneId) => `${sceneId}-image`;
const fileIdOf = (sceneId) => `${sceneId}-file`;
const jumpTo = (sceneId) => ({
  sectionTransition: { sceneId, sectionId: sectionIdOf(sceneId) },
});

// Each scene shows its own picture on its first line and jumps to the next
// scene on its third. `firstLineJumps` makes a scene's first line jump on at
// once, and `emptySceneIds` leaves scenes without lines.
const createStory = ({ firstLineJumps = {}, emptySceneIds = [] } = {}) => {
  const createLines = (sceneId) => {
    if (emptySceneIds.includes(sceneId)) {
      return { items: {}, tree: [] };
    }

    const nextSceneId = SCENE_IDS[SCENE_IDS.indexOf(sceneId) + 1];
    const firstLineActions = {
      background: { resourceId: imageIdOf(sceneId), resourceType: "image" },
    };
    if (firstLineJumps[sceneId]) {
      Object.assign(firstLineActions, jumpTo(firstLineJumps[sceneId]));
    }
    const items = {
      [lineIdOf(sceneId, 1)]: {
        id: lineIdOf(sceneId, 1),
        actions: firstLineActions,
      },
      [lineIdOf(sceneId, 2)]: { id: lineIdOf(sceneId, 2), actions: {} },
      [lineIdOf(sceneId, 3)]: {
        id: lineIdOf(sceneId, 3),
        actions: nextSceneId ? jumpTo(nextSceneId) : {},
      },
    };
    return {
      items,
      tree: Object.keys(items).map((id) => ({ id })),
    };
  };

  // The repository state with the lines of the given scenes only.
  return (loadedSceneIds) => ({
    project: { resolution: { width: 1920, height: 1080 } },
    story: { initialSceneId: "scene-1" },
    layouts: { items: {}, tree: [] },
    controls: { items: {}, tree: [] },
    images: {
      items: Object.fromEntries(
        SCENE_IDS.map((sceneId) => [
          imageIdOf(sceneId),
          {
            id: imageIdOf(sceneId),
            type: "image",
            name: `Picture of ${sceneId}`,
            fileId: fileIdOf(sceneId),
            fileType: "image/png",
            width: 1920,
            height: 1080,
          },
        ]),
      ),
      tree: SCENE_IDS.map((sceneId) => ({ id: imageIdOf(sceneId) })),
    },
    scenes: {
      items: Object.fromEntries(
        SCENE_IDS.map((sceneId) => [
          sceneId,
          {
            id: sceneId,
            type: "scene",
            name: sceneId,
            sections: {
              items: {
                [sectionIdOf(sceneId)]: {
                  id: sectionIdOf(sceneId),
                  name: "Section 1",
                  lines: loadedSceneIds.includes(sceneId)
                    ? createLines(sceneId)
                    : { items: {}, tree: [] },
                },
              },
              tree: [{ id: sectionIdOf(sceneId) }],
            },
          },
        ]),
      ),
      tree: SCENE_IDS.map((sceneId) => ({ id: sceneId })),
    },
  });
};

// A gate that work can be made to wait at.
const createGate = () => {
  let release;
  let closed;
  return {
    close: () => {
      closed = new Promise((resolve) => {
        release = resolve;
      });
    },
    open: () => {
      release?.();
      closed = undefined;
    },
    pass: () => closed,
  };
};

const createStore = () => {
  const state = previewStore.createInitialState();
  const store = {};
  for (const [name, method] of Object.entries(previewStore)) {
    if (name === "createInitialState") continue;
    store[name] = (payload) =>
      method({ state, props: {}, i18n: EN_I18N }, payload);
  }
  return store;
};

const flush = async () => {
  for (let turn = 0; turn < 50; turn += 1) {
    await Promise.resolve();
  }
};

const mountedPreviews = [];

const mountPreview = async (storyOptions) => {
  const createState = createStory(storyOptions);
  const sceneGate = createGate();
  const fileGate = createGate();
  let sceneReadsRunning = 0;
  const repository = {
    mostSceneReadsAtOnce: 0,
    getContextState: vi.fn(async ({ sceneIds = [], sectionIds = [] } = {}) => {
      sceneReadsRunning += 1;
      repository.mostSceneReadsAtOnce = Math.max(
        repository.mostSceneReadsAtOnce,
        sceneReadsRunning,
      );
      try {
        await sceneGate.pass();
        const sectionSceneIds = SCENE_IDS.filter((sceneId) =>
          sectionIds.includes(sectionIdOf(sceneId)),
        );
        return createState([...sceneIds, ...sectionSceneIds]);
      } finally {
        sceneReadsRunning -= 1;
      }
    }),
  };
  const preview = {};
  const graphicsService = {
    setEngineAudioMuted: vi.fn(),
    init: vi.fn(async (options) => {
      preview.beforeHandleActions = options.beforeHandleActions;
    }),
    initRouteEngine: vi.fn((_projectData, options) => {
      preview.onRenderState = options.onRenderState;
    }),
    loadAssets: vi.fn(async () => {}),
    engineHandleActions: vi.fn(),
    setEnginePlaybackHeld: vi.fn(),
    destroy: vi.fn(),
  };
  const store = createStore();
  const deps = {
    appService: { showAlert: vi.fn(), showToast: vi.fn() },
    dispatchEvent: vi.fn(),
    graphicsService,
    i18n: EN_I18N,
    projectService: {
      ensureRepository: vi.fn(async () => repository),
      getRepositoryState: vi.fn(() => createState([])),
      getFileContent: vi.fn(async (fileId) => {
        await fileGate.pass();
        return { url: `blob:${fileId}`, type: "image/png" };
      }),
    },
    props: { sceneId: "scene-1" },
    refs: { canvas: {} },
    render: vi.fn(),
    store,
  };
  await handleAfterMount(deps);
  mountedPreviews.push(deps);

  // The scenes whose lines the engine has been given.
  const selectEngineSceneIds = () => {
    const updates = graphicsService.engineHandleActions.mock.calls
      .map(([actions]) => actions?.updateProjectData?.projectData)
      .filter(Boolean);
    const projectData =
      updates.at(-1) ?? graphicsService.initRouteEngine.mock.calls[0][0];
    return SCENE_IDS.filter(
      (sceneId) =>
        projectData.story.scenes[sceneId].sections[sectionIdOf(sceneId)].lines
          .length > 0,
    );
  };
  const selectLoadedFileIds = () =>
    graphicsService.loadAssets.mock.calls.flatMap(([assets]) =>
      Object.keys(assets),
    );

  return {
    deps,
    fileGate,
    graphicsService,
    repository,
    sceneGate,
    selectEngineSceneIds,
    selectLoadedFileIds,
    store,
    // The story enters this line and the engine draws it.
    enterLine: (sceneId, number) =>
      preview.onRenderState({
        systemState: {
          contexts: [
            {
              currentPointerMode: "read",
              pointers: {
                read: {
                  sectionId: sectionIdOf(sceneId),
                  lineId: lineIdOf(sceneId, number),
                },
              },
            },
          ],
        },
      }),
    // The player taps, or an element asks for these actions.
    tap: (actions = { nextLine: {} }) => {
      const tapped = { settled: false };
      tapped.done = preview.beforeHandleActions(actions, {}).finally(() => {
        tapped.settled = true;
      });
      return tapped;
    },
  };
};

afterEach(() => {
  // Ends the preview's session, as closing it does.
  for (const { store } of mountedPreviews.splice(0)) {
    cancelPreviewStartup(store);
  }
});

describe("vnPreview scene loading", () => {
  it("starts with the first scene and the scene it jumps to", async () => {
    const preview = await mountPreview();

    expect(preview.selectEngineSceneIds()).toEqual(["scene-1", "scene-2"]);
    expect(preview.selectLoadedFileIds()).toEqual([
      "scene-1-file",
      "scene-2-file",
    ]);
  });

  it("makes a tap wait for the lines and the pictures of the scene the next line jumps to", async () => {
    const preview = await mountPreview();
    preview.sceneGate.close();
    preview.fileGate.close();
    preview.enterLine("scene-2", 1);
    preview.enterLine("scene-2", 2);

    const tap = preview.tap();
    await flush();
    expect(tap.settled).toBe(false);
    expect(preview.store.selectIsPreviewLoading()).toBe(true);
    expect(preview.selectEngineSceneIds()).toEqual(["scene-1", "scene-2"]);

    preview.sceneGate.open();
    await flush();
    expect(preview.selectEngineSceneIds()).toContain("scene-3");
    // The lines are there now, but the picture is not.
    expect(tap.settled).toBe(false);
    expect(preview.store.selectIsPreviewLoading()).toBe(true);

    preview.fileGate.open();
    await tap.done;
    expect(preview.selectLoadedFileIds()).toContain("scene-3-file");
    expect(preview.store.selectIsPreviewLoading()).toBe(false);
  });

  it("lets a tap through at once when the next line jumps nowhere", async () => {
    const preview = await mountPreview();
    preview.sceneGate.close();
    preview.enterLine("scene-2", 1);

    await preview.tap().done;

    expect(preview.store.selectIsPreviewLoading()).toBe(false);
  });

  it("lets a tap through at once when the scene is already there", async () => {
    const preview = await mountPreview();
    preview.enterLine("scene-2", 1);
    await flush();
    expect(preview.selectLoadedFileIds()).toContain("scene-3-file");
    const sceneReads = preview.repository.getContextState.mock.calls.length;
    preview.sceneGate.close();
    preview.enterLine("scene-2", 2);

    await preview.tap().done;

    expect(preview.store.selectIsPreviewLoading()).toBe(false);
    expect(preview.repository.getContextState).toHaveBeenCalledTimes(
      sceneReads,
    );
  });

  it("holds Auto and Skip until the scene the next line jumps to is there", async () => {
    const preview = await mountPreview();
    const { setEnginePlaybackHeld } = preview.graphicsService;
    preview.sceneGate.close();
    preview.fileGate.close();
    preview.enterLine("scene-2", 1);
    expect(setEnginePlaybackHeld).not.toHaveBeenCalled();

    preview.enterLine("scene-2", 2);
    expect(setEnginePlaybackHeld.mock.calls).toEqual([[true]]);

    preview.sceneGate.open();
    await flush();
    expect(setEnginePlaybackHeld.mock.calls).toEqual([[true]]);

    preview.fileGate.open();
    await flush();
    expect(setEnginePlaybackHeld.mock.calls).toEqual([[true], [false]]);
    expect(preview.selectEngineSceneIds()).toContain("scene-3");
    expect(preview.selectLoadedFileIds()).toContain("scene-3-file");
  });

  it("also loads the scene that the first line of the target jumps on to", async () => {
    const preview = await mountPreview({
      firstLineJumps: { "scene-3": "scene-5" },
    });
    preview.enterLine("scene-2", 2);

    await preview.tap().done;

    expect(preview.selectEngineSceneIds()).toEqual([
      "scene-1",
      "scene-2",
      "scene-3",
      "scene-5",
    ]);
    expect(preview.selectLoadedFileIds()).toEqual(
      expect.arrayContaining(["scene-3-file", "scene-5-file"]),
    );
  });

  it("waits for the scene that tapped actions jump to", async () => {
    const preview = await mountPreview();
    preview.sceneGate.close();
    preview.enterLine("scene-1", 1);

    const tap = preview.tap(jumpTo("scene-4"));
    await flush();
    expect(tap.settled).toBe(false);
    expect(preview.store.selectIsPreviewLoading()).toBe(true);

    preview.sceneGate.open();
    await tap.done;
    expect(preview.selectEngineSceneIds()).toContain("scene-4");
    expect(preview.selectLoadedFileIds()).toContain("scene-4-file");
  });

  it("reads scenes one request at a time, so that none is dropped", async () => {
    const preview = await mountPreview();
    preview.sceneGate.close();
    // Entering scene 2 starts loading scene 3 in the background.
    preview.enterLine("scene-2", 1);
    const tap = preview.tap(jumpTo("scene-5"));
    await flush();

    preview.sceneGate.open();
    await tap.done;
    await flush();

    expect(preview.repository.mostSceneReadsAtOnce).toBe(1);
    expect(preview.selectEngineSceneIds()).toEqual([
      "scene-1",
      "scene-2",
      "scene-3",
      "scene-5",
    ]);
  });

  it("asks only once for a scene that has no lines", async () => {
    const preview = await mountPreview({ emptySceneIds: ["scene-3"] });
    preview.enterLine("scene-2", 2);
    await preview.tap().done;
    const sceneReads = preview.repository.getContextState.mock.calls.length;
    preview.sceneGate.close();

    await preview.tap().done;

    expect(preview.repository.getContextState).toHaveBeenCalledTimes(
      sceneReads,
    );
    expect(preview.store.selectIsPreviewLoading()).toBe(false);
  });

  it("releases Auto and Skip when the scene cannot be read", async () => {
    const preview = await mountPreview();
    const { setEnginePlaybackHeld } = preview.graphicsService;
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    preview.repository.getContextState.mockRejectedValue(
      new Error("The scene could not be read."),
    );

    preview.enterLine("scene-2", 2);
    await flush();

    expect(setEnginePlaybackHeld.mock.calls).toEqual([[true], [false]]);
    consoleError.mockRestore();
  });
});
