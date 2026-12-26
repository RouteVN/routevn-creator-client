import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUNDLE_PLAYER_INDEX_HTML } from "../../src/deps/services/shared/projectExportService.js";
import { createPlayerPackageFetch } from "../../scripts/playerPackageFetch.js";

// Each test imports the player script again after vi.resetModules(). That
// import takes about 0.2 s in a full test run and close to 1 s, the default
// vi.waitFor timeout, when the machine is busy.
const PLAYER_IMPORT_TIMEOUT_MS = 10_000;

const runtime = vi.hoisted(() => ({
  init: vi.fn(),
  render: vi.fn(),
  loadAssets: vi.fn(),
  resumeAudio: vi.fn(),
  tickerStart: vi.fn(),
  engineEvent: vi.fn(),
  createStorage: vi.fn(),
  createReader: vi.fn(),
  readAsset: vi.fn(),
  graphicsEventHandler: undefined,
  renderEngineState: undefined,
  persistence: undefined,
  handlePersistenceError: undefined,
}));

vi.mock("file-type", () => ({
  fileTypeFromBuffer: async () => ({ mime: "image/png" }),
}));
vi.mock("pixi.js", () => ({
  Ticker: class {
    start = runtime.tickerStart;
  },
}));
vi.mock("route-graphics", () => ({
  default: () => ({
    canvas: document.createElement("canvas"),
    init: async ({ eventHandler }) => {
      runtime.graphicsEventHandler = eventHandler;
    },
    render: runtime.render,
    loadAssets: runtime.loadAssets,
    resumeAudio: runtime.resumeAudio,
  }),
}));
vi.mock("route-engine-js", () => ({
  default: ({ handlePendingEffects }) => ({
    init: runtime.init.mockImplementation(() =>
      handlePendingEffects([{ name: "handleLineActions" }]),
    ),
    handleLineActions: () => {},
    selectRenderState: () => ({
      elements: [
        { src: "image-one" },
        { src: "image-two" },
        { src: "image-one" },
      ],
    }),
    selectPresentationState: () => ({}),
    selectSystemState: () => ({ contexts: [] }),
    selectHasPendingRenderWork: () => false,
  }),
  createIndexedDbPersistence: runtime.createStorage,
  createEffectsHandler: ({
    routeGraphics,
    persistence,
    handlePersistenceError,
  }) => {
    runtime.renderEngineState = routeGraphics.render;
    runtime.persistence = persistence;
    runtime.handlePersistenceError = handlePersistenceError;
    const handler = () =>
      routeGraphics.render({
        elements: [
          { src: "image-one" },
          { src: "image-two" },
          { src: "image-one" },
        ],
      });
    handler.reset = vi.fn();
    handler.dispose = vi.fn();
    handler.reconcilePlaybackScheduleV1 = vi.fn();
    handler.createRouteGraphicsEventHandler = () => runtime.engineEvent;
    return handler;
  },
}));
vi.mock("../../src/internal/audioRenderState.js", () => ({
  prepareRenderStateAudioChannelsForGraphics: ({ renderState }) => renderState,
}));
vi.mock("../../src/internal/project/layout.js", () => ({
  prepareRenderStateKeyboardForGraphics: ({ renderState }) => renderState,
}));
vi.mock("../../src/internal/runtime/graphicsEngineRuntime.js", () => ({
  loadGraphicsEnginePlugins: async () => ({}),
  preloadRuntimeSaveSlotImages: async () => ({ failed: 0 }),
  createRuntimeEventContext: vi.fn(),
  getRuntimeEventActions: (payload) => payload.actions,
  prepareRuntimeInteractionExecution: vi.fn(),
}));
vi.mock(
  "../../src/deps/services/shared/projectExportService.js",
  async (importOriginal) => ({
    ...(await importOriginal()),
    createBundleRangeReader: runtime.createReader,
  }),
);

const createReader = async () => ({
  manifest: {
    assets: { "image-one": {}, "image-two": {}, "image-three": {} },
  },
  readInstructions: async () => ({
    projectData: { screen: { width: 1920, height: 1080 } },
    bundleMetadata: {
      project: { name: "Project One", namespace: "project-one" },
    },
  }),
  hasAsset: (id) =>
    id === "image-one" || id === "image-two" || id === "image-three",
  readAsset: runtime.readAsset,
});

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
};

const createConnectionError = () =>
  createPlayerPackageFetch({
    fetchFn: async () => {
      throw new TypeError("Failed to fetch");
    },
    retryDelaysMs: [],
  })("./package.bin").catch((error) => error);

// Waits for a button that can be pressed. It cannot while a try is running.
const waitForRetryButton = () =>
  vi.waitFor(
    () => {
      const button = document.querySelector(
        ".loading-error-retry:not([aria-disabled])",
      );
      expect(button).not.toBeNull();
      return button;
    },
    { timeout: PLAYER_IMPORT_TIMEOUT_MS },
  );

const getNotices = () =>
  Array.from(document.querySelectorAll(".player-notice"));

const PROGRESS_NOT_KEPT =
  "Your progress can't be saved right now. New progress will be lost when you close the game.";

describe("exported player startup", () => {
  let dom;

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    dom = new JSDOM(BUNDLE_PLAYER_INDEX_HTML, { url: "https://example.test/" });
    dom.window.matchMedia = () => ({ matches: false });
    vi.stubGlobal("document", dom.window.document);
    vi.stubGlobal("window", dom.window);
    runtime.loadAssets.mockResolvedValue([]);
    runtime.resumeAudio.mockResolvedValue(undefined);
    runtime.createReader.mockReset().mockImplementation(createReader);
    runtime.readAsset.mockReset().mockImplementation(async () => ({
      buffer: new Uint8Array([1]),
      mime: "image/png",
    }));
    runtime.createStorage.mockReset().mockImplementation(() => ({
      load: async () => ({ saveSlots: {} }),
    }));
  });

  afterEach(() => {
    vi.useRealTimers();
    dom.window.close();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("loads unique opening assets before start, then renders without a second loading phase", async () => {
    const first = deferred();
    const second = deferred();
    runtime.loadAssets.mockImplementation((assets) =>
      Object.hasOwn(assets, "image-one") ? first.promise : second.promise,
    );
    const loading = document.querySelector("#loading");
    const progress = document.querySelector("#loading-progress");
    const boot = import("../../scripts/main.js");
    await vi.waitFor(
      () => expect(runtime.loadAssets).toHaveBeenCalledTimes(2),
      { timeout: PLAYER_IMPORT_TIMEOUT_MS },
    );

    expect(progress.value).toBe(20);
    expect(loading.classList.contains("ready")).toBe(false);
    expect(loading.querySelector("#loading-start").disabled).toBe(true);
    first.resolve([]);
    await vi.waitFor(() => expect(progress.value).toBe(60));
    expect(runtime.render).not.toHaveBeenCalled();
    expect(loading.classList.contains("hidden")).toBe(false);

    second.resolve([]);
    await vi.waitFor(() =>
      expect(loading.classList.contains("ready")).toBe(true),
    );
    expect(progress.value).toBe(100);
    expect(runtime.render).not.toHaveBeenCalled();
    expect(runtime.resumeAudio).not.toHaveBeenCalled();
    expect(runtime.tickerStart).not.toHaveBeenCalled();
    document
      .querySelector("#loading-start")
      .dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true }));
    expect(runtime.resumeAudio).toHaveBeenCalledOnce();
    document.querySelector("#loading-start").click();
    await boot;
    expect(progress.value).toBe(100);
    expect(runtime.init).toHaveBeenCalledOnce();
    expect(runtime.loadAssets).toHaveBeenCalledTimes(2);
    expect(runtime.render).toHaveBeenCalledOnce();
    expect(runtime.tickerStart).toHaveBeenCalledOnce();
    expect(loading.classList.contains("ready")).toBe(true);
    expect(loading.classList.contains("hidden")).toBe(true);
  });

  it("shows a loading failure instead of leaving the progress screen stuck", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    runtime.loadAssets.mockRejectedValue(new Error("Asset unavailable"));
    const boot = import("../../scripts/main.js");
    const loading = document.querySelector("#loading");
    await boot;

    expect(loading.classList.contains("error")).toBe(true);
    expect(loading.classList.contains("hidden")).toBe(false);
    expect(loading.querySelector(".loading-error-title").textContent).toBe(
      "Failed to load",
    );
    expect(runtime.render).not.toHaveBeenCalled();
    expect(runtime.tickerStart).not.toHaveBeenCalled();
    expect(loading.classList.contains("ready")).toBe(false);
    // The file is damaged, so another try gives the same result.
    expect(loading.querySelector(".loading-error-retry")).toBeNull();
  });

  it("offers another try when the connection is lost while the game opens", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const connectionError = await createConnectionError();
    runtime.createReader.mockRejectedValueOnce(connectionError);
    runtime.readAsset.mockRejectedValueOnce(connectionError);
    const loading = document.querySelector("#loading");
    const boot = import("../../scripts/main.js");

    const openRetry = await waitForRetryButton();
    expect(loading.querySelector(".loading-error-title").textContent).toBe(
      "Connection lost",
    );
    expect(openRetry.textContent).toBe("Try Again");
    openRetry.click();

    // The package opens now, and a picture of the first screen fails.
    const pictureRetry = await waitForRetryButton();
    expect(runtime.createReader).toHaveBeenCalledTimes(2);
    expect(runtime.init).toHaveBeenCalledOnce();
    pictureRetry.click();

    await vi.waitFor(() =>
      expect(loading.classList.contains("ready")).toBe(true),
    );
    expect(loading.classList.contains("error")).toBe(false);
    expect(document.querySelector("#loading-progress").value).toBe(100);
    document.querySelector("#loading-start").click();
    await boot;
    expect(runtime.init).toHaveBeenCalledOnce();
    expect(runtime.render).toHaveBeenCalledOnce();
    expect(loading.classList.contains("hidden")).toBe(true);
  });

  it("goes on from the same screen when a lost connection comes back", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    document.body.dataset.playerStart = "automatic";
    await import("../../scripts/main.js");
    const loading = document.querySelector("#loading");
    const nextScreen = { elements: [{ src: "image-three" }] };
    const laterScreen = { elements: [{ src: "image-one" }] };
    runtime.readAsset.mockRejectedValueOnce(await createConnectionError());

    runtime.renderEngineState(nextScreen);
    const retryButton = await waitForRetryButton();
    runtime.renderEngineState(laterScreen);
    expect(loading.classList.contains("hidden")).toBe(false);
    expect(runtime.render).toHaveBeenCalledOnce();
    const tap = { actions: { nextLine: {} } };
    expect(runtime.graphicsEventHandler("click", tap)).toBe(false);

    retryButton.click();
    await vi.waitFor(() => expect(runtime.render).toHaveBeenCalledTimes(3));
    expect(runtime.render.mock.calls.slice(1)).toEqual([
      [nextScreen],
      [laterScreen],
    ]);
    expect(loading.classList.contains("hidden")).toBe(true);
    expect(loading.classList.contains("error")).toBe(false);
  });

  it("shows that a try is running until the next screen is drawn or the try fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    document.body.dataset.playerStart = "automatic";
    await import("../../scripts/main.js");
    const loading = document.querySelector("#loading");
    const connectionError = await createConnectionError();
    const secondTry = deferred();
    const thirdTry = deferred();
    runtime.readAsset
      .mockRejectedValueOnce(connectionError)
      .mockReturnValueOnce(secondTry.promise)
      .mockReturnValueOnce(thirdTry.promise);
    runtime.renderEngineState({ elements: [{ src: "image-three" }] });

    const firstButton = await waitForRetryButton();
    firstButton.click();
    firstButton.click();
    await vi.waitFor(() => expect(runtime.readAsset).toHaveBeenCalledTimes(4));
    expect(firstButton.isConnected).toBe(true);
    expect(firstButton.getAttribute("aria-disabled")).toBe("true");
    expect(loading.classList.contains("hidden")).toBe(false);

    secondTry.reject(connectionError);
    const secondButton = await waitForRetryButton();
    secondButton.click();
    await vi.waitFor(() => expect(runtime.readAsset).toHaveBeenCalledTimes(5));
    expect(loading.classList.contains("hidden")).toBe(false);

    thirdTry.resolve({ buffer: new Uint8Array([1]), mime: "image/png" });
    await vi.waitFor(() => expect(runtime.render).toHaveBeenCalledTimes(2));
    expect(loading.classList.contains("hidden")).toBe(true);
    expect(loading.querySelector(".loading-error")).toBeNull();
  });

  it.each([
    [
      "is missing",
      () => {
        throw new Error("IndexedDB is not available in this environment.");
      },
    ],
    [
      "is blocked",
      () => ({
        load: async () => {
          throw new Error("The operation is insecure.");
        },
      }),
    ],
  ])("plays with one notice when storage %s", async (_case, createStorage) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    runtime.createStorage.mockImplementation(createStorage);
    document.body.dataset.playerStart = "automatic";
    await import("../../scripts/main.js");

    expect(runtime.render).toHaveBeenCalledOnce();
    expect(runtime.init.mock.calls[0][0].initialState.global.saveSlots).toEqual(
      {},
    );
    await expect(runtime.persistence.saveSlots({ 1: {} })).resolves.toBe(
      undefined,
    );
    await vi.waitFor(() => expect(getNotices()).toHaveLength(1));
    expect(getNotices()[0].textContent).toBe(PROGRESS_NOT_KEPT);
    expect(
      document.querySelector("#loading").classList.contains("hidden"),
    ).toBe(true);
  });

  it("does not cover a web game when a save fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    document.body.dataset.playerStart = "automatic";
    runtime.createStorage.mockImplementation(() => ({
      load: async () => ({ saveSlots: {} }),
      saveSlots: async () => {
        throw new Error("Storage is full");
      },
    }));
    await import("../../scripts/main.js");
    expect(getNotices()).toHaveLength(0);
    vi.useFakeTimers();
    const save = async () => {
      await runtime.persistence
        .saveSlots({ 1: {} })
        .catch(runtime.handlePersistenceError);
      await vi.advanceTimersByTimeAsync(0);
    };

    await save();
    await save();

    expect(getNotices()).toHaveLength(1);
    const loading = document.querySelector("#loading");
    expect(loading.classList.contains("hidden")).toBe(true);
    expect(loading.classList.contains("error")).toBe(false);

    // The slot looks saved, so a later failure is announced again.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(getNotices()).toHaveLength(0);
    await save();
    expect(getNotices()).toHaveLength(1);
  });

  it("keeps the package reads and save errors of native players as they are", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    document.body.dataset.playerStart = "automatic";
    const load = vi.fn(async () => ({ saveSlots: {} }));
    vi.stubGlobal("__ROUTEVN_PLAYER_HOST__", {
      createPersistence: () => ({ kind: "native-sqlite", load }),
    });
    await import("../../scripts/main.js");

    expect(load).toHaveBeenCalledOnce();
    expect(runtime.createStorage).not.toHaveBeenCalled();
    expect(runtime.createReader).toHaveBeenCalledExactlyOnceWith({
      url: "./package.bin",
      fetchFn: undefined,
    });
    runtime.handlePersistenceError(new Error("Disk is full"));
    const loading = document.querySelector("#loading");
    expect(loading.classList.contains("hidden")).toBe(false);
    expect(loading.querySelector(".loading-error-title").textContent).toBe(
      "Failed to save",
    );
    expect(loading.querySelector(".loading-error-retry")).toBeNull();
    expect(getNotices()).toHaveLength(0);
  });

  it("keeps native startup automatic without adding a progress screen", async () => {
    document.body.dataset.playerStart = "automatic";
    document.querySelector("#loading").replaceChildren();
    await import("../../scripts/main.js");

    expect(runtime.init).toHaveBeenCalledOnce();
    expect(runtime.render).toHaveBeenCalledOnce();
    expect(document.querySelector("#loading-progress")).toBeNull();
    expect(
      document.querySelector("#loading").classList.contains("hidden"),
    ).toBe(true);
  });

  it("ignores taps on the old screen while the next one waits for its assets", async () => {
    document.body.dataset.playerStart = "automatic";
    await import("../../scripts/main.js");
    expect(runtime.render).toHaveBeenCalledOnce();
    const tap = { actions: { nextLine: {} } };
    const nextScreen = { elements: [{ src: "image-three" }] };
    const nextAssets = deferred();
    runtime.loadAssets.mockReturnValue(nextAssets.promise);

    runtime.renderEngineState(nextScreen);

    expect(runtime.render).toHaveBeenCalledOnce();
    expect(runtime.graphicsEventHandler("click", tap)).toBe(false);
    expect(runtime.engineEvent).not.toHaveBeenCalled();
    // Events without actions, such as a finished render, still reach the engine.
    runtime.graphicsEventHandler("renderComplete", { id: "render-one" });
    expect(runtime.engineEvent).toHaveBeenCalledExactlyOnceWith(
      "renderComplete",
      { id: "render-one" },
    );

    nextAssets.resolve([]);
    await vi.waitFor(() => expect(runtime.render).toHaveBeenCalledTimes(2));
    expect(runtime.render).toHaveBeenLastCalledWith(nextScreen);
    runtime.graphicsEventHandler("click", tap);
    expect(runtime.engineEvent).toHaveBeenLastCalledWith("click", tap);
  });

  it("draws the screens that waited for assets in the order the engine produced them", async () => {
    document.body.dataset.playerStart = "automatic";
    await import("../../scripts/main.js");
    const waitingScreen = { elements: [{ src: "image-three" }] };
    const laterScreen = { elements: [{ src: "image-one" }] };
    const waitingAssets = deferred();
    runtime.loadAssets.mockReturnValue(waitingAssets.promise);

    runtime.renderEngineState(waitingScreen);
    runtime.renderEngineState(laterScreen);
    expect(runtime.render).toHaveBeenCalledOnce();

    waitingAssets.resolve([]);
    await vi.waitFor(() => expect(runtime.render).toHaveBeenCalledTimes(3));
    expect(runtime.render.mock.calls.slice(1)).toEqual([
      [waitingScreen],
      [laterScreen],
    ]);
  });

  it("keeps Android progress visible until the first frame and notifies its host once without Tauri", async () => {
    dom.window.close();
    dom = new JSDOM(
      readFileSync(
        new URL(
          "../../scripts/player-templates/android/index.html",
          import.meta.url,
        ),
        "utf8",
      ),
      { url: "https://appassets.androidplatform.net/web/index.html" },
    );
    vi.stubGlobal("document", dom.window.document);
    vi.stubGlobal("window", dom.window);
    const onReady = vi.fn(() => {
      expect(runtime.render).toHaveBeenCalledOnce();
      expect(
        document.querySelector("#loading").classList.contains("hidden"),
      ).toBe(true);
    });
    vi.stubGlobal("__ROUTEVN_PLAYER_HOST__", { onReady });
    const assets = deferred();
    runtime.loadAssets.mockReturnValue(assets.promise);
    const boot = import("../../scripts/main.js");
    await vi.waitFor(() => expect(runtime.loadAssets).toHaveBeenCalledTimes(2));
    expect(document.querySelector("#loading-progress").value).toBe(20);
    expect(
      document.querySelector("#loading").classList.contains("hidden"),
    ).toBe(false);
    expect(onReady).not.toHaveBeenCalled();
    assets.resolve([]);
    await boot;
    expect(onReady).toHaveBeenCalledOnce();
  });

  it("notifies the host when startup diagnostics should become visible", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const onReady = vi.fn();
    vi.stubGlobal("__ROUTEVN_PLAYER_HOST__", { onReady });
    runtime.loadAssets.mockRejectedValue(new Error("Asset unavailable"));
    await import("../../scripts/main.js");
    expect(onReady).toHaveBeenCalledOnce();
    expect(document.querySelector("#loading").classList.contains("error")).toBe(
      true,
    );
  });
});
