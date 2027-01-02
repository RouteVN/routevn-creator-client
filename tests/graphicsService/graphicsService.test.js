import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SHOWN_TEXT_REVEAL_CHARACTERS } from "../../src/internal/shownTextReveals.js";

vi.mock("../../src/deps/clients/web/imageTexture.js", () => ({
  getMaxTextureSize: () => 4096,
  validateImageTextureSource: vi.fn(async () => {}),
}));

const createAssetBufferManagerMock = vi.fn();
const createRouteGraphicsMock = vi.fn();
const createRouteEngineMock = vi.fn();
const createEffectsHandlerMock = vi.fn(() => vi.fn());
const tickerCallbacks = new Set();
let routeGraphicsInitOptions;

const routeGraphicsInstance = {
  init: vi.fn(async (options) => {
    routeGraphicsInitOptions = options;
  }),
  destroy: vi.fn(),
  loadAssets: vi.fn(async () => {}),
  unloadAssets: vi.fn(async (keys) => keys),
  render: vi.fn(),
  parse: vi.fn((state) => state),
  setAnimationPlaybackMode: vi.fn(),
  canvas: {
    style: {},
  },
};

const assetsCache = new Map();
const assetsApi = {
  cache: {
    has: vi.fn((key) => assetsCache.has(key)),
    get: vi.fn((key) => assetsCache.get(key)),
    remove: vi.fn((key) => assetsCache.delete(key)),
  },
  unload: vi.fn(async () => {}),
};

const audioAssetApi = {
  getAsset: vi.fn(() => undefined),
  load: vi.fn(async () => {}),
  unload: vi.fn(async () => {}),
  remove: vi.fn(),
  clear: vi.fn(),
  reset: vi.fn(),
};

vi.mock("route-graphics", () => ({
  default: createRouteGraphicsMock,
  Assets: assetsApi,
  AudioAsset: audioAssetApi,
  createAssetBufferManager: createAssetBufferManagerMock,
  textPlugin: {},
  inputPlugin: {},
  rectPlugin: {},
  spritePlugin: {},
  sliderPlugin: {},
  containerPlugin: {},
  textRevealingPlugin: {},
  videoPlugin: {},
  tweenPlugin: {},
  soundPlugin: {},
}));

vi.mock("route-engine-js", () => ({
  default: createRouteEngineMock,
  createEffectsHandler: createEffectsHandlerMock,
}));

vi.mock("pixi.js", () => ({
  Rectangle: class Rectangle {},
  Ticker: class Ticker {
    start() {}
    stop() {}
    add(callback) {
      tickerCallbacks.add(callback);
    }
    remove(callback) {
      tickerCallbacks.delete(callback);
    }
  },
}));

describe("graphicsService", () => {
  beforeEach(() => {
    routeGraphicsInitOptions = undefined;
    delete routeGraphicsInstance.canvas.isConnected;
    tickerCallbacks.clear();
    assetsCache.clear();
    audioAssetApi.getAsset = vi.fn(() => undefined);
    audioAssetApi.load = vi.fn(async () => {});
    audioAssetApi.unload = vi.fn(async () => {});
    audioAssetApi.remove = vi.fn();
    audioAssetApi.clear = vi.fn();
    audioAssetApi.reset = vi.fn();
    routeGraphicsInstance.init.mockClear();
    routeGraphicsInstance.destroy.mockClear();
    routeGraphicsInstance.loadAssets.mockClear();
    routeGraphicsInstance.unloadAssets.mockClear();
    routeGraphicsInstance.render.mockClear();
    routeGraphicsInstance.setAnimationPlaybackMode.mockClear();
    createAssetBufferManagerMock.mockReset();
    createRouteGraphicsMock.mockReset();
    createRouteEngineMock.mockReset();
    createEffectsHandlerMock.mockClear();
    assetsApi.unload.mockClear();
    assetsApi.cache.has.mockClear();
    assetsApi.cache.get.mockClear();
    assetsApi.cache.remove.mockClear();
    audioAssetApi.getAsset.mockClear();
    audioAssetApi.load.mockClear();
    audioAssetApi.unload.mockClear();
    audioAssetApi.remove.mockClear();
    audioAssetApi.clear.mockClear();
    audioAssetApi.reset.mockClear();

    createRouteGraphicsMock.mockReturnValue(routeGraphicsInstance);
    createRouteEngineMock.mockReturnValue({
      init: vi.fn(),
      selectRenderState: vi.fn(() => ({
        id: "render-1",
        elements: [],
        audio: [],
        animations: [],
      })),
      selectPresentationState: vi.fn(() => undefined),
      selectPresentationChanges: vi.fn(() => undefined),
      selectSectionLineChanges: vi.fn(() => []),
      handleActions: vi.fn(),
    });
  });

  it("renders animated scenes without waiting for unavailable audio", async () => {
    createAssetBufferManagerMock.mockReturnValue({ clear: vi.fn() });
    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: { dispatch: vi.fn() },
      audioAvailable: false,
    });
    try {
      await service.init({
        canvas: { children: [], appendChild: vi.fn(), removeChild: vi.fn() },
        width: 1920,
        height: 1080,
      });
      service.initRouteEngine({
        screen: { width: 1920, height: 1080 },
        story: { scenes: {} },
        resources: {},
      });
      routeGraphicsInstance.render.mockClear();
      service.engineRenderCurrentState({
        renderState: {
          id: "scene-one",
          elements: [
            {
              id: "button",
              click: { soundSrc: "cached-sound" },
              children: [{ id: "child", hover: { sound: "cached-sound" } }],
            },
          ],
          audio: [{ id: "sound-one", src: "missing-sound" }],
          audioEffects: [],
          animations: [{ id: "animation-one" }],
        },
      });
      expect(routeGraphicsInstance.render).toHaveBeenCalledWith(
        expect.objectContaining({
          audio: [],
          audioEffects: [],
          animations: [{ id: "animation-one" }],
          elements: [
            { id: "button", click: {}, children: [{ id: "child", hover: {} }] },
          ],
        }),
      );
      const state = {
        elements: [{ id: "button", click: { soundSrc: "cached-sound" } }],
        audio: [{ id: "sound-one", src: "cached-sound" }],
        audioEffects: [{ id: "effect-one" }],
      };
      expect(service.parse(state)).toEqual(state);
      service.render(state);
      expect(routeGraphicsInstance.render).toHaveBeenLastCalledWith({
        elements: [{ id: "button", click: {} }],
        audio: [],
        audioEffects: [],
      });
      const loadAudio = vi.spyOn(audioAssetApi, "load");
      await service.ensureAudioAssetsLoaded(["cached-sound"]);
      expect(loadAudio).not.toHaveBeenCalled();
      loadAudio.mockRestore();
    } finally {
      await service.destroy();
    }
  });

  it("starts the platform output before graphics and closes it before destroying sources", async () => {
    const calls = [];
    const audioOutput = {
      resume: vi.fn(async () => calls.push("output.resume")),
      close: vi.fn(() => calls.push("output.close")),
    };
    routeGraphicsInstance.init.mockImplementationOnce(async () =>
      calls.push("graphics.init"),
    );
    routeGraphicsInstance.destroy.mockImplementationOnce(() =>
      calls.push("graphics.destroy"),
    );
    createAssetBufferManagerMock.mockReturnValue({ clear: vi.fn() });
    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({ audioOutput });
    await service.init({ width: 1920, height: 1080 });
    await service.destroy();
    expect(calls).toEqual([
      "output.resume",
      "graphics.init",
      "output.close",
      "graphics.destroy",
    ]);
  });

  it("releases platform output if graphics initialization fails", async () => {
    const audioOutput = { resume: vi.fn(async () => {}), close: vi.fn() };
    routeGraphicsInstance.init.mockRejectedValueOnce(
      new Error("Initialization failed"),
    );
    createAssetBufferManagerMock.mockReturnValue({ clear: vi.fn() });
    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({ audioOutput });
    await expect(service.init({ width: 1920, height: 1080 })).rejects.toThrow(
      "Initialization failed",
    );
    expect(audioOutput.close).toHaveBeenCalledOnce();
  });

  it("keeps the next owner's graphics when the last owner shuts down after them", async () => {
    createAssetBufferManagerMock.mockReturnValue({ clear: vi.fn() });
    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService();
    await service.init({ width: 1920, height: 1080 });
    // The next page starts its graphics before the last page's clean-up asks
    // to shut its own down; the new canvas is in the page.
    const next = service.init({ width: 1920, height: 1080 });
    const leaving = service.destroy({ onlyIfDetached: true });
    routeGraphicsInstance.canvas.isConnected = true;
    await Promise.all([next, leaving]);

    // Only the first graphics were shut down, by the second start.
    expect(routeGraphicsInstance.destroy).toHaveBeenCalledOnce();
    service.render({ elements: [], animations: [] });
    expect(routeGraphicsInstance.render).toHaveBeenCalled();
    await service.destroy();
  });

  it("shuts down a leaving owner's graphics once their canvas has left the page", async () => {
    createAssetBufferManagerMock.mockReturnValue({ clear: vi.fn() });
    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService();
    await service.init({ width: 1920, height: 1080 });
    routeGraphicsInstance.canvas.isConnected = false;
    await service.destroy({ onlyIfDetached: true });
    expect(routeGraphicsInstance.destroy).toHaveBeenCalledOnce();

    // Without the option it shuts them down even with the canvas in the page.
    await service.init({ width: 1920, height: 1080 });
    routeGraphicsInstance.canvas.isConnected = true;
    await service.destroy();
    expect(routeGraphicsInstance.destroy).toHaveBeenCalledTimes(2);
  });

  it("can initialize, close and reopen while platform playback remains pending", async () => {
    const audioOutput = {
      resume: vi.fn(() => new Promise(() => {})),
      close: vi.fn(),
    };
    createAssetBufferManagerMock.mockReturnValue({ clear: vi.fn() });
    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({ audioOutput });
    await service.init({ width: 1920, height: 1080 });
    await service.destroy();
    await service.init({ width: 1920, height: 1080 });
    expect(routeGraphicsInstance.init).toHaveBeenCalledTimes(2);
    expect(audioOutput.close).toHaveBeenCalledOnce();
    await service.destroy();
  });

  it("reports playback failure without preventing the preview from rendering", async () => {
    const failure = new Error("Playback denied");
    const audioOutput = {
      resume: vi.fn().mockRejectedValue(failure),
      close: vi.fn(),
    };
    const onAudioOutputError = vi.fn();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    createAssetBufferManagerMock.mockReturnValue({ clear: vi.fn() });
    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      audioOutput,
      onAudioOutputError,
    });
    try {
      await service.init({ width: 1920, height: 1080 });
      expect(routeGraphicsInstance.init).toHaveBeenCalledOnce();
      expect(onAudioOutputError).toHaveBeenCalledWith(failure);
    } finally {
      await service.destroy();
      log.mockRestore();
    }
  });

  it("hands a failed engine render to the owner instead of leaving an unhandled rejection", async () => {
    const failure = new Error("Render failed");
    const onRenderError = vi.fn();
    createAssetBufferManagerMock.mockReturnValue({ clear: vi.fn() });
    createRouteEngineMock.mockReturnValue({
      init: vi.fn(),
      selectRenderState: vi.fn(() => ({
        id: "render-failure",
        elements: [],
        audio: [],
        animations: [],
      })),
      selectPresentationState: vi.fn(() => undefined),
      selectPresentationChanges: vi.fn(() => undefined),
      selectSectionLineChanges: vi.fn(() => []),
      handleActions: vi.fn(),
    });
    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: { dispatch: vi.fn() },
      onRenderError,
    });
    try {
      await service.init({
        canvas: {
          children: [],
          appendChild: vi.fn(),
          removeChild: vi.fn(),
        },
        width: 1920,
        height: 1080,
      });
      service.initRouteEngine({
        screen: { width: 1920, height: 1080 },
        story: { scenes: {} },
        resources: {},
      });
      routeGraphicsInstance.render.mockClear();
      routeGraphicsInstance.render.mockRejectedValueOnce(failure);

      service.engineRenderCurrentState();

      await vi.waitFor(() => {
        expect(onRenderError).toHaveBeenCalledWith(failure);
      });
    } finally {
      await service.destroy();
    }
  });

  it("ignores stale queued asset loads after runtime destroy", async () => {
    let resolveLoad;
    const bufferManager = {
      has: vi.fn(() => false),
      load: vi.fn(
        () =>
          new Promise((resolve) => {
            resolveLoad = resolve;
          }),
      ),
      getBufferMap: vi.fn(() => ({
        "image-1": {
          buffer: new ArrayBuffer(8),
          type: "image/png",
        },
      })),
      clear: vi.fn(),
    };
    createAssetBufferManagerMock.mockReturnValue(bufferManager);

    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: {
        dispatch: vi.fn(),
      },
    });

    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    });

    const pendingLoad = service.loadAssets({
      "image-1": {
        url: "blob:http://localhost/image-1",
        type: "image/png",
      },
    });

    await vi.waitFor(() => {
      expect(resolveLoad).toEqual(expect.any(Function));
    });
    await service.destroy();
    resolveLoad();

    await expect(pendingLoad).resolves.toBeUndefined();
    expect(routeGraphicsInstance.loadAssets).not.toHaveBeenCalled();
  });

  it("ignores asset loads that finish after route graphics has been destroyed", async () => {
    let resolveRenderAssetLoad;
    const bufferManager = {
      has: vi.fn(() => false),
      load: vi.fn(async () => {}),
      getBufferMap: vi.fn(() => ({
        "image-1": {
          buffer: new ArrayBuffer(8),
          type: "image/png",
        },
      })),
      clear: vi.fn(),
    };
    createAssetBufferManagerMock.mockReturnValue(bufferManager);
    routeGraphicsInstance.loadAssets.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRenderAssetLoad = resolve;
        }),
    );
    assetsCache.set("image-1", {
      source: {},
    });

    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: {
        dispatch: vi.fn(),
      },
    });

    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    });

    const pendingLoad = service.loadAssets({
      "image-1": {
        url: "blob:http://localhost/image-1",
        type: "image/png",
      },
    });

    await vi.waitFor(() => {
      expect(resolveRenderAssetLoad).toEqual(expect.any(Function));
    });
    await service.destroy();
    resolveRenderAssetLoad();

    await expect(pendingLoad).resolves.toBeUndefined();
    expect(service.hasLoadedAsset("image-1")).toBe(false);
  });

  it.each([
    ["abort", "resolve"],
    ["abort", "reject"],
    ["timeout", "resolve"],
    ["timeout", "reject"],
  ])(
    "defers abandoned renderer destruction until initialization settles: %s then %s",
    async (cancellation, outcome) => {
      let release;
      let fail;
      const stuck = {
        ...routeGraphicsInstance,
        init: vi.fn(
          () =>
            new Promise((resolve, reject) => {
              release = resolve;
              fail = reject;
            }),
        ),
        destroy: vi.fn(),
        canvas: { style: {} },
      };
      const replacement = { ...routeGraphicsInstance, destroy: vi.fn() };
      createRouteGraphicsMock
        .mockReturnValueOnce(stuck)
        .mockReturnValueOnce(replacement);
      const { createGraphicsService } = await import(
        "../../src/deps/services/graphicsService.js"
      );
      const service = await createGraphicsService({
        subject: { dispatch: vi.fn() },
      });
      const controller = new AbortController();
      if (cancellation === "timeout") vi.useFakeTimers();
      try {
        const opening = service
          .init({ width: 1280, height: 720, signal: controller.signal })
          .catch((error) => error);
        await vi.waitFor(() => expect(stuck.init).toHaveBeenCalledOnce());
        if (cancellation === "timeout")
          await vi.advanceTimersByTimeAsync(30_000);
        else controller.abort();
        expect((await opening).name).toBe(
          cancellation === "timeout" ? "TimeoutError" : "AbortError",
        );
      } finally {
        vi.useRealTimers();
      }
      expect(stuck.destroy).not.toHaveBeenCalled();
      await service.destroy();
      await service.init({ width: 1280, height: 720 });
      expect(stuck.destroy).not.toHaveBeenCalled();
      if (outcome === "reject") fail(new Error("Late initialization failure"));
      else release();
      await vi.waitFor(() => expect(stuck.destroy).toHaveBeenCalledOnce());
      expect(service.getCanvas()).toBe(replacement.canvas);
      expect(replacement.destroy).not.toHaveBeenCalled();
      await service.destroy();
    },
  );

  it("preserves the initialization error if renderer cleanup throws", async () => {
    const failure = new Error("Initialization failed");
    const cleanupFailure = new Error("Renderer cleanup failed");
    routeGraphicsInstance.init.mockRejectedValueOnce(failure);
    routeGraphicsInstance.destroy.mockImplementationOnce(() => {
      throw cleanupFailure;
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { createGraphicsService } = await import(
        "../../src/deps/services/graphicsService.js"
      );
      const service = await createGraphicsService({});
      await expect(service.init({ width: 64, height: 64 })).rejects.toBe(
        failure,
      );
      expect(log).toHaveBeenCalledWith(
        "[graphicsService] Failed to release abandoned renderer",
        cleanupFailure,
      );
      await service.init({ width: 64, height: 64 });
      await service.destroy();
    } finally {
      log.mockRestore();
    }
  });

  describe("when a WebGL context cannot be created", () => {
    const contextFailure = () =>
      new Error(
        "This browser does not support WebGL. Try using the canvas renderer",
      );

    const startService = async (options = {}) => {
      const { createGraphicsService } = await import(
        "../../src/deps/services/graphicsService.js"
      );
      return createGraphicsService({ startRetryDelaysMs: [5, 10], ...options });
    };

    it("tries again, then tells the owner once and still rejects", async () => {
      const failure = contextFailure();
      routeGraphicsInstance.init
        .mockRejectedValueOnce(failure)
        .mockRejectedValueOnce(failure)
        .mockRejectedValueOnce(failure);
      const onGraphicsUnavailable = vi.fn();
      const service = await startService({ onGraphicsUnavailable });

      await expect(service.init({ width: 64, height: 64 })).rejects.toBe(
        failure,
      );

      expect(routeGraphicsInstance.init).toHaveBeenCalledTimes(3);
      expect(onGraphicsUnavailable).toHaveBeenCalledExactlyOnceWith(failure);
      await service.destroy();
    });

    it("starts when a later try gets a context, and tells nobody", async () => {
      routeGraphicsInstance.init.mockRejectedValueOnce(contextFailure());
      const onGraphicsUnavailable = vi.fn();
      const service = await startService({ onGraphicsUnavailable });

      await service.init({ width: 64, height: 64 });

      expect(routeGraphicsInstance.init).toHaveBeenCalledTimes(2);
      expect(onGraphicsUnavailable).not.toHaveBeenCalled();
      await service.destroy();
    });

    it("stops trying again when it is cancelled while it waits", async () => {
      routeGraphicsInstance.init.mockRejectedValueOnce(contextFailure());
      const onGraphicsUnavailable = vi.fn();
      const service = await startService({
        onGraphicsUnavailable,
        startRetryDelaysMs: [500, 500],
      });
      const controller = new AbortController();

      const started = service.init({
        width: 64,
        height: 64,
        signal: controller.signal,
      });
      const rejection = expect(started).rejects.toThrow();
      await vi.waitFor(() =>
        expect(routeGraphicsInstance.init).toHaveBeenCalledTimes(1),
      );
      controller.abort();
      await rejection;

      expect(routeGraphicsInstance.init).toHaveBeenCalledTimes(1);
      expect(onGraphicsUnavailable).not.toHaveBeenCalled();
      await service.destroy();
    });
  });

  it("does not try again when the device has no WebGL at all, which Pixi remembers", async () => {
    const failure = new Error("CanvasRenderer is not yet implemented");
    routeGraphicsInstance.init.mockRejectedValueOnce(failure);
    const onGraphicsUnavailable = vi.fn();
    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({ onGraphicsUnavailable });

    await expect(service.init({ width: 64, height: 64 })).rejects.toBe(failure);

    expect(routeGraphicsInstance.init).toHaveBeenCalledTimes(1);
    expect(onGraphicsUnavailable).toHaveBeenCalledExactlyOnceWith(failure);
    await service.destroy();
  });

  it("does not call the WebGL owner for other initialization failures", async () => {
    routeGraphicsInstance.init.mockRejectedValueOnce(
      new Error("Initialization failed"),
    );
    const onGraphicsUnavailable = vi.fn();
    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({ onGraphicsUnavailable });

    await expect(service.init({ width: 64, height: 64 })).rejects.toThrow(
      "Initialization failed",
    );

    expect(onGraphicsUnavailable).not.toHaveBeenCalled();
  });

  it("releases the asset queue after a decoder hangs so the next request can retry", async () => {
    const manager = {
      has: () => false,
      load: vi.fn(async () => {}),
      getBufferMap: () => ({}),
      clear: vi.fn(),
    };
    createAssetBufferManagerMock.mockReturnValue(manager);
    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: { dispatch: vi.fn() },
    });
    await service.init({ width: 1280, height: 720 });
    routeGraphicsInstance.loadAssets.mockImplementationOnce(
      () => new Promise(() => {}),
    );
    vi.useFakeTimers();
    try {
      const assets = {
        image: { buffer: new ArrayBuffer(4), type: "image/png" },
      };
      const first = service.loadAssets(assets).catch((error) => error);
      await vi.advanceTimersByTimeAsync(30_000);
      expect((await first).name).toBe("TimeoutError");
      await service.loadAssets(assets);
      expect(routeGraphicsInstance.loadAssets).toHaveBeenCalledTimes(2);
      await service.destroy();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("destroys every renderer when initialization requests overlap", async () => {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    let releaseSecond;
    const secondGate = new Promise((resolve) => {
      releaseSecond = resolve;
    });
    const renderers = Array.from({ length: 3 }, (_, index) => ({
      ...routeGraphicsInstance,
      init: vi.fn(async () => {
        if (index === 0) await gate;
        if (index === 1) await secondGate;
      }),
      destroy: vi.fn(),
      canvas: { style: {} },
    }));
    for (const renderer of renderers)
      createRouteGraphicsMock.mockReturnValueOnce(renderer);
    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: { dispatch: vi.fn() },
    });
    const options = { width: 1280, height: 720 };
    const first = service.init(options);
    await vi.waitFor(() => expect(renderers[0].init).toHaveBeenCalled());
    const second = service.init(options);
    const third = service.init(options);
    release();
    await vi.waitFor(() => expect(renderers[1].init).toHaveBeenCalled());
    const prematureDestroy = renderers[1].destroy.mock.calls.length;
    releaseSecond();
    await Promise.all([first, second, third]);
    await service.destroy();
    expect(prematureDestroy).toBe(0);
    for (const renderer of renderers)
      expect(renderer.destroy).toHaveBeenCalledOnce();
  });

  it("waits for in-flight destroy before reinitializing the runtime", async () => {
    let resolveUnload;
    const bufferManager = {
      has: vi.fn(() => false),
      load: vi.fn(async () => {}),
      getBufferMap: vi.fn(() => ({
        "image-1": {
          buffer: new ArrayBuffer(8),
          type: "image/png",
        },
      })),
      clear: vi.fn(),
    };
    createAssetBufferManagerMock.mockReturnValue(bufferManager);
    assetsApi.unload.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveUnload = resolve;
        }),
    );
    assetsCache.set("image-1", {
      source: {},
    });

    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: {
        dispatch: vi.fn(),
      },
    });

    const initOptions = {
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    };

    await service.init(initOptions);
    await service.loadAssets({
      "image-1": {
        url: "blob:http://localhost/image-1",
        type: "image/png",
      },
    });

    const destroyPromise = service.destroy();
    await vi.waitFor(() => {
      expect(assetsApi.unload).toHaveBeenCalledWith("image-1");
    });

    const initPromise = service.init(initOptions);
    await Promise.resolve();

    expect(routeGraphicsInstance.init).toHaveBeenCalledTimes(1);

    resolveUnload();
    await destroyPromise;
    await initPromise;

    expect(routeGraphicsInstance.init).toHaveBeenCalledTimes(2);
    expect(() => {
      service.initRouteEngine({
        screen: { width: 1920, height: 1080 },
      });
    }).not.toThrow();
  });

  it("recreates a missing ticker before route engine init", async () => {
    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: {
        dispatch: vi.fn(),
      },
    });

    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    });
    await service.destroy();

    expect(() => {
      service.initRouteEngine({
        screen: { width: 1920, height: 1080 },
      });
    }).not.toThrow();
    expect(createRouteEngineMock).toHaveBeenCalled();
    expect(createEffectsHandlerMock).toHaveBeenCalledWith(
      expect.objectContaining({
        ticker: expect.objectContaining({
          start: expect.any(Function),
        }),
      }),
    );

    await service.destroy();
  });

  it("routes tauri Pixi media through the provided localhost origin", async () => {
    const filePath = "/Users/test/project/files/image-1";
    const localhostOrigin = "http://127.0.0.1:45123";
    const expectedUrl = `${localhostOrigin}/pixi-asset.png?path=${encodeURIComponent(filePath)}`;
    const bufferManager = {
      has: vi.fn(() => false),
      load: vi.fn(async () => {}),
      getBufferMap: vi.fn(() => ({
        "image-1": {
          url: expectedUrl,
          type: "image/png",
          source: "url",
        },
      })),
      clear: vi.fn(),
    };
    createAssetBufferManagerMock.mockReturnValue(bufferManager);

    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: {
        dispatch: vi.fn(),
      },
      projectMediaOrigin: localhostOrigin,
    });

    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    });

    await service.loadAssets({
      "image-1": {
        url: `http://asset.localhost/${encodeURIComponent(filePath)}`,
        type: "image/png",
      },
    });

    expect(bufferManager.load).toHaveBeenCalledWith({
      "image-1": {
        url: expectedUrl,
        type: "image/png",
      },
    });
    expect(routeGraphicsInstance.loadAssets).toHaveBeenCalledWith({
      "image-1": {
        url: expectedUrl,
        type: "image/png",
        source: "url",
      },
    });
  });

  it.each([false, true])(
    "registers runtime fonts with their weight descriptor (verified buffer: %s)",
    async (verified) => {
      const fontFaces = [];
      const fontFaceSet = {
        add: vi.fn((fontFace) => fontFaces.push(fontFace)),
        delete: vi.fn(),
        [Symbol.iterator]: () => fontFaces[Symbol.iterator](),
      };
      class TestFontFace {
        constructor(family, source, descriptors) {
          this.family = family;
          this.source = source;
          this.weight = descriptors.weight ?? "normal";
        }

        async load() {
          return this;
        }
      }
      const originalDocument = globalThis.document;
      const originalFontFace = globalThis.FontFace;
      const createObjectUrl = vi
        .spyOn(URL, "createObjectURL")
        .mockReturnValue("blob:runtime-font");
      const revokeObjectUrl = vi
        .spyOn(URL, "revokeObjectURL")
        .mockImplementation(() => {});
      globalThis.document = {
        fonts: fontFaceSet,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      };
      globalThis.FontFace = TestFontFace;

      const fontBuffer = new ArrayBuffer(8);
      const bufferManager = {
        has: vi.fn(() => false),
        load: vi.fn(async () => {}),
        getBufferMap: vi.fn(() => ({
          "font-600": {
            buffer: fontBuffer,
            type: "font/woff2",
          },
        })),
        clear: vi.fn(),
      };
      createAssetBufferManagerMock.mockReturnValue(bufferManager);

      const { createGraphicsService } = await import(
        "../../src/deps/services/graphicsService.js"
      );
      const service = await createGraphicsService({
        subject: {
          dispatch: vi.fn(),
        },
      });

      try {
        await service.init({
          canvas: {
            children: [],
            appendChild: vi.fn(),
            removeChild: vi.fn(),
          },
          width: 1920,
          height: 1080,
        });

        await service.loadAssets({
          "font-600": {
            url: verified ? "blob:verified-font" : "font://semibold",
            buffer: verified ? fontBuffer : undefined,
            type: "font/woff2",
            fontWeightDescriptor: "600",
          },
        });

        expect(fontFaces).toHaveLength(1);
        expect(fontFaces[0]).toMatchObject({
          family: "font-600",
          weight: "600",
        });
        expect(routeGraphicsInstance.loadAssets).not.toHaveBeenCalled();
        expect(createObjectUrl).toHaveBeenCalledOnce();
        expect(revokeObjectUrl).toHaveBeenCalledWith("blob:runtime-font");
        if (verified) {
          expect(bufferManager.load).not.toHaveBeenCalled();
          expect(revokeObjectUrl).toHaveBeenCalledWith("blob:verified-font");
        } else {
          expect(bufferManager.load).toHaveBeenCalledOnce();
        }
      } finally {
        await service.destroy();
        globalThis.document = originalDocument;
        globalThis.FontFace = originalFontFace;
        createObjectUrl.mockRestore();
        revokeObjectUrl.mockRestore();
      }
    },
  );

  it("routes tauri Pixi video media through the provided localhost origin", async () => {
    const filePath = "/Users/test/project/files/video-1";
    const localhostOrigin = "http://127.0.0.1:45123";
    const expectedUrl = `${localhostOrigin}/pixi-asset.mp4?path=${encodeURIComponent(filePath)}`;
    const bufferManager = {
      has: vi.fn(() => false),
      load: vi.fn(async () => {}),
      getBufferMap: vi.fn(() => ({
        "video-1": {
          url: expectedUrl,
          type: "video/mp4",
          source: "url",
        },
      })),
      clear: vi.fn(),
    };
    createAssetBufferManagerMock.mockReturnValue(bufferManager);

    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: {
        dispatch: vi.fn(),
      },
      projectMediaOrigin: localhostOrigin,
    });

    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    });

    await service.loadAssets({
      "video-1": {
        url: `http://asset.localhost/${encodeURIComponent(filePath)}`,
        type: "video/mp4",
      },
    });

    expect(bufferManager.load).toHaveBeenCalledWith({
      "video-1": {
        url: expectedUrl,
        type: "video/mp4",
      },
    });
    expect(routeGraphicsInstance.loadAssets).toHaveBeenCalledWith({
      "video-1": {
        url: expectedUrl,
        type: "video/mp4",
        source: "url",
      },
    });
  });

  it("checks video readiness and reports missing, timed-out, and failed videos", async () => {
    class FakeVideo extends EventTarget {
      HAVE_FUTURE_DATA = 3;
      readyState = 0;
      videoWidth = 0;
      videoHeight = 0;
    }
    const original = globalThis.HTMLVideoElement;
    globalThis.HTMLVideoElement = FakeVideo;
    vi.useFakeTimers();
    try {
      const { createGraphicsService } = await import(
        "../../src/deps/services/graphicsService.js"
      );
      const service = await createGraphicsService({
        subject: { dispatch: vi.fn() },
      });
      const slow = new FakeVideo();
      const failed = new FakeVideo();
      const ready = new FakeVideo();
      ready.readyState = 3;
      ready.videoWidth = 100;
      ready.videoHeight = 100;
      assetsCache.set("slow", { source: { resource: slow } });
      assetsCache.set("failed", { source: { resource: failed } });
      assetsCache.set("ready", { source: { resource: ready } });
      expect(service.isVideoReady("missing")).toBe(false);
      expect(service.isVideoReady("slow")).toBe(false);
      expect(service.isVideoReady("ready")).toBe(true);
      const pending = service.waitForVideosReady(
        ["slow", "failed", "ready", "missing"],
        { timeoutMs: 30000 },
      );
      failed.dispatchEvent(new Event("error"));
      await vi.advanceTimersByTimeAsync(30000);
      const { failures } = await pending;
      expect(failures.map(({ fileId }) => fileId)).toEqual([
        "slow",
        "failed",
        "missing",
      ]);
      expect(failures[0].error.code).toBe("video_ready_timeout");
      slow.readyState = 3;
      slow.videoWidth = 100;
      slow.videoHeight = 100;
      expect(service.isVideoReady("slow")).toBe(true);
      expect(await service.waitForVideosReady(["slow"])).toEqual({
        failures: [],
      });
      const later = new FakeVideo();
      assetsCache.set("later", { source: { resource: later } });
      const readyWait = service.waitForVideosReady(["later"], {
        timeoutMs: 30000,
      });
      later.readyState = 3;
      later.videoWidth = 100;
      later.videoHeight = 100;
      later.dispatchEvent(new Event("canplay"));
      expect(await readyWait).toEqual({ failures: [] });
      const controller = new AbortController();
      later.readyState = 0;
      const aborted = service.waitForVideosReady(["later"], {
        signal: controller.signal,
      });
      controller.abort();
      await expect(aborted).rejects.toMatchObject({ name: "AbortError" });
    } finally {
      vi.useRealTimers();
      if (original === undefined) delete globalThis.HTMLVideoElement;
      else globalThis.HTMLVideoElement = original;
    }
  });

  it("waits for video assets to have playable frame data before resolving", async () => {
    class FakeVideoElement {
      constructor() {
        this.HAVE_FUTURE_DATA = 3;
        this.readyState = 0;
        this.videoWidth = 0;
        this.videoHeight = 0;
        this.currentTime = 0;
        this.loop = false;
        this.muted = false;
        this.paused = true;
        this.volume = 0.8;
        this.load = vi.fn();
        this.pause = vi.fn(() => {
          this.paused = true;
        });
        this.play = vi.fn(
          () =>
            new Promise((resolve) => {
              this.resolvePlay = () => {
                this.paused = false;
                this.currentTime = 0.25;
                this.dispatch("playing");
                resolve();
              };
            }),
        );
        this.listenersByType = new Map();
      }

      addEventListener(type, listener) {
        const listeners = this.listenersByType.get(type) ?? new Set();
        listeners.add(listener);
        this.listenersByType.set(type, listeners);
      }

      removeEventListener(type, listener) {
        this.listenersByType.get(type)?.delete(listener);
      }

      dispatch(type) {
        this.listenersByType.get(type)?.forEach((listener) => listener());
      }
    }

    const originalHTMLVideoElement = globalThis.HTMLVideoElement;
    globalThis.HTMLVideoElement = FakeVideoElement;

    try {
      const video = new FakeVideoElement();
      const bufferManager = {
        has: vi.fn(() => false),
        load: vi.fn(async () => {}),
        getBufferMap: vi.fn(() => ({
          "video-1": {
            url: "http://127.0.0.1:45123/file.mp4?path=video-1",
            type: "video/mp4",
            source: "url",
          },
        })),
        clear: vi.fn(),
      };
      createAssetBufferManagerMock.mockReturnValue(bufferManager);
      routeGraphicsInstance.loadAssets.mockImplementationOnce(async () => {
        assetsCache.set("video-1", {
          source: {
            resource: video,
          },
        });
      });

      const { createGraphicsService } = await import(
        "../../src/deps/services/graphicsService.js"
      );
      const service = await createGraphicsService({
        subject: {
          dispatch: vi.fn(),
        },
      });

      await service.init({
        canvas: {
          children: [],
          appendChild: vi.fn(),
          removeChild: vi.fn(),
        },
        width: 1920,
        height: 1080,
      });

      let resolved = false;
      const pendingLoad = service
        .loadAssets({
          "video-1": {
            url: "http://127.0.0.1:45123/file.mp4?path=video-1",
            type: "video/mp4",
          },
        })
        .then(() => {
          resolved = true;
        });

      await vi.waitFor(() => {
        expect(video.load).toHaveBeenCalled();
      });
      await Promise.resolve();

      expect(resolved).toBe(false);
      expect(video.preload).toBe("auto");

      video.readyState = video.HAVE_FUTURE_DATA;
      video.videoWidth = 1920;
      video.videoHeight = 1080;
      video.dispatch("canplay");

      await vi.waitFor(() => {
        expect(video.play).toHaveBeenCalled();
      });
      await Promise.resolve();

      expect(resolved).toBe(false);
      expect(video.muted).toBe(true);
      expect(video.volume).toBe(0);
      expect(video.loop).toBe(true);

      video.resolvePlay();
      await pendingLoad;

      expect(resolved).toBe(true);
      expect(video.pause).toHaveBeenCalled();
      expect(video.currentTime).toBe(0);
      expect(video.muted).toBe(false);
      expect(video.volume).toBe(0.8);
      expect(video.loop).toBe(false);
    } finally {
      if (originalHTMLVideoElement === undefined) {
        delete globalThis.HTMLVideoElement;
      } else {
        globalThis.HTMLVideoElement = originalHTMLVideoElement;
      }
    }
  });

  it("continues loading when video playback warm-up stalls", async () => {
    vi.useFakeTimers();

    class FakeVideoElement {
      constructor() {
        this.HAVE_FUTURE_DATA = 3;
        this.readyState = 0;
        this.videoWidth = 0;
        this.videoHeight = 0;
        this.currentTime = 0;
        this.loop = false;
        this.muted = false;
        this.paused = true;
        this.volume = 0.8;
        this.load = vi.fn();
        this.pause = vi.fn(() => {
          this.paused = true;
        });
        this.play = vi.fn(() => new Promise(() => {}));
        this.listenersByType = new Map();
      }

      addEventListener(type, listener) {
        const listeners = this.listenersByType.get(type) ?? new Set();
        listeners.add(listener);
        this.listenersByType.set(type, listeners);
      }

      removeEventListener(type, listener) {
        this.listenersByType.get(type)?.delete(listener);
      }

      dispatch(type) {
        this.listenersByType.get(type)?.forEach((listener) => listener());
      }
    }

    const originalHTMLVideoElement = globalThis.HTMLVideoElement;
    globalThis.HTMLVideoElement = FakeVideoElement;

    try {
      const video = new FakeVideoElement();
      const bufferManager = {
        has: vi.fn(() => false),
        load: vi.fn(async () => {}),
        getBufferMap: vi.fn(() => ({
          "video-1": {
            url: "http://127.0.0.1:45123/file.mp4?path=video-1",
            type: "video/mp4",
            source: "url",
          },
        })),
        clear: vi.fn(),
      };
      createAssetBufferManagerMock.mockReturnValue(bufferManager);
      routeGraphicsInstance.loadAssets.mockImplementationOnce(async () => {
        assetsCache.set("video-1", {
          source: {
            resource: video,
          },
        });
      });

      const { createGraphicsService } = await import(
        "../../src/deps/services/graphicsService.js"
      );
      const service = await createGraphicsService({
        subject: {
          dispatch: vi.fn(),
        },
      });

      await service.init({
        canvas: {
          children: [],
          appendChild: vi.fn(),
          removeChild: vi.fn(),
        },
        width: 1920,
        height: 1080,
      });

      let resolved = false;
      const pendingLoad = service
        .loadAssets({
          "video-1": {
            url: "http://127.0.0.1:45123/file.mp4?path=video-1",
            type: "video/mp4",
          },
        })
        .then(() => {
          resolved = true;
        });

      await vi.waitFor(() => {
        expect(video.load).toHaveBeenCalled();
      });

      video.readyState = video.HAVE_FUTURE_DATA;
      video.videoWidth = 1920;
      video.videoHeight = 1080;
      video.dispatch("canplay");

      await vi.waitFor(() => {
        expect(video.play).toHaveBeenCalled();
      });
      expect(resolved).toBe(false);

      await vi.advanceTimersByTimeAsync(3000);
      await pendingLoad;

      expect(resolved).toBe(true);
      expect(video.pause).toHaveBeenCalled();
      expect(video.currentTime).toBe(0);
      expect(video.muted).toBe(false);
      expect(video.volume).toBe(0.8);
      expect(video.loop).toBe(false);

      video.play.mockClear();
      await service.warmRenderStateVideoAssets({
        elements: [
          {
            id: "video-element",
            type: "video",
            src: "video-1",
          },
        ],
      });

      expect(video.play).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      if (originalHTMLVideoElement === undefined) {
        delete globalThis.HTMLVideoElement;
      } else {
        globalThis.HTMLVideoElement = originalHTMLVideoElement;
      }
    }
  });

  it("decodes data url image assets locally instead of sending them through the fetch-based loader", async () => {
    const bufferManager = {
      has: vi.fn(() => false),
      load: vi.fn(async () => {}),
      getBufferMap: vi.fn(() => ({})),
      clear: vi.fn(),
    };
    createAssetBufferManagerMock.mockReturnValue(bufferManager);

    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: {
        dispatch: vi.fn(),
      },
    });

    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    });

    await service.loadAssets({
      "thumb-1": {
        url: "data:image/jpeg;base64,AA==",
        type: "image/jpeg",
      },
    });

    expect(bufferManager.load).not.toHaveBeenCalled();
    expect(routeGraphicsInstance.loadAssets).toHaveBeenCalledWith({
      "thumb-1": {
        buffer: expect.any(ArrayBuffer),
        type: "image/jpeg",
      },
    });
  });

  it("decodes buffered audio assets during loadAssets", async () => {
    const audioBuffer = new ArrayBuffer(8);
    const decodedAudioKeys = new Set();
    const bufferManager = {
      has: vi.fn(() => true),
      load: vi.fn(async () => {}),
      getBufferMap: vi.fn(() => ({
        "sound-1": {
          buffer: audioBuffer,
          type: "audio/mpeg",
        },
      })),
      clear: vi.fn(),
    };
    createAssetBufferManagerMock.mockReturnValue(bufferManager);
    audioAssetApi.getAsset = vi.fn((key) =>
      decodedAudioKeys.has(key) ? { key } : undefined,
    );
    audioAssetApi.load = vi.fn(async (key) => {
      decodedAudioKeys.add(key);
      return { key };
    });

    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: {
        dispatch: vi.fn(),
      },
    });

    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    });

    await service.loadAssets({
      "sound-1": {
        url: "blob:http://localhost/sound-1",
        type: "audio/mpeg",
      },
    });

    expect(bufferManager.load).not.toHaveBeenCalled();
    expect(audioAssetApi.load).toHaveBeenCalledWith("sound-1", audioBuffer);
    expect(routeGraphicsInstance.loadAssets).not.toHaveBeenCalled();
  });

  it.each([1, 2])(
    "loads valid visuals, fonts and audio despite %s damaged sounds, then retries only failures",
    async (failureCount) => {
      const { createGraphicsService } = await import(
        "../../src/deps/services/graphicsService.js"
      );
      const failures = Array.from({ length: failureCount }, (_, index) =>
        Object.assign(new Error("Invalid audio bytes"), {
          fileId: `damaged-sound-${index}`,
        }),
      );
      const failedIds = new Set(failures.map((error) => error.fileId));
      const decodedKeys = new Set();
      audioAssetApi.getAsset = vi.fn((key) =>
        decodedKeys.has(key) ? { key } : undefined,
      );
      audioAssetApi.load = vi.fn(async (key) => {
        if (failedIds.has(key)) {
          throw failures.find((error) => error.fileId === key);
        }
        decodedKeys.add(key);
        return { key };
      });
      const fontFaces = new Set();
      vi.stubGlobal("document", {
        fonts: fontFaces,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      });
      vi.stubGlobal(
        "FontFace",
        class {
          constructor(family) {
            this.family = family;
          }
          async load() {
            return this;
          }
        },
      );
      createAssetBufferManagerMock.mockReturnValue({
        has: vi.fn(() => false),
        getBufferMap: () => ({}),
        clear: vi.fn(),
      });
      routeGraphicsInstance.loadAssets.mockImplementationOnce(
        async (assets) => {
          for (const key of Object.keys(assets))
            assetsCache.set(key, { source: {} });
        },
      );
      const assets = {
        "image-one": { buffer: new ArrayBuffer(8), type: "image/png" },
        "font-one": { buffer: new ArrayBuffer(8), type: "font/woff2" },
        "sound-one": { buffer: new ArrayBuffer(8), type: "audio/mpeg" },
      };
      for (const key of failedIds) {
        assets[key] = { buffer: new ArrayBuffer(8), type: "audio/mpeg" };
      }
      const service = await createGraphicsService({});
      try {
        await service.init({ width: 1920, height: 1080 });
        const failure = await service
          .loadAssets(assets)
          .catch((error) => error);
        if (failureCount === 1) {
          expect(failure).toBe(failures[0]);
        } else {
          expect(failure).toBeInstanceOf(AggregateError);
          expect(failure.errors).toEqual(failures);
        }
        expect(routeGraphicsInstance.loadAssets).toHaveBeenCalledWith({
          "image-one": assets["image-one"],
        });
        for (const key of ["image-one", "font-one", "sound-one"]) {
          expect(service.hasLoadedAsset(key)).toBe(true);
        }
        for (const key of failedIds)
          expect(service.hasLoadedAsset(key)).toBe(false);
        expect(fontFaces.size).toBe(1);

        failedIds.clear();
        audioAssetApi.load.mockClear();
        await service.loadAssets(assets);
        expect(audioAssetApi.load.mock.calls.map(([key]) => key)).toEqual(
          failures.map((error) => error.fileId),
        );
        expect(routeGraphicsInstance.loadAssets).toHaveBeenCalledOnce();
        expect(fontFaces.size).toBe(1);
        for (const key of Object.keys(assets))
          expect(service.hasLoadedAsset(key)).toBe(true);
      } finally {
        await service.destroy();
        vi.unstubAllGlobals();
      }
    },
  );

  it("waits for destination channel audio before rendering an animated engine state", async () => {
    const bgmBuffer = new ArrayBuffer(8);
    const decodedAudioKeys = new Set();
    let resolveAudioLoad;
    const bufferManager = {
      has: vi.fn(() => true),
      load: vi.fn(async () => {}),
      getBufferMap: vi.fn(() => ({
        "destination-bgm": {
          buffer: bgmBuffer,
          type: "audio/mpeg",
        },
      })),
      clear: vi.fn(),
    };
    createAssetBufferManagerMock.mockReturnValue(bufferManager);
    audioAssetApi.getAsset = vi.fn((key) =>
      decodedAudioKeys.has(key) ? { key } : undefined,
    );
    audioAssetApi.load = vi.fn(
      (key) =>
        new Promise((resolve) => {
          resolveAudioLoad = () => {
            decodedAudioKeys.add(key);
            resolve({ key });
          };
        }),
    );

    const renderState = {
      id: "render-transition",
      elements: [{ id: "story", type: "container", children: [] }],
      audio: [
        {
          id: "channel:bgm",
          type: "audio-channel",
          playback: { commandId: 0, operation: "resume" },
          volume: 100,
          children: [
            {
              id: "bgm:default",
              type: "sound",
              src: "destination-bgm",
              loop: false,
            },
          ],
        },
      ],
      animations: [
        {
          id: "screen-animation-transition",
          type: "transition",
          targetId: "story",
        },
      ],
    };
    const selectRenderState = vi.fn(() => renderState);
    createRouteEngineMock.mockReturnValue({
      init: vi.fn(),
      selectRenderState,
      selectPresentationState: vi.fn(() => ({
        bgm: {
          loop: true,
          sounds: [{ id: "default", resourceId: "destination-bgm" }],
        },
      })),
      selectPresentationChanges: vi.fn(() => undefined),
      selectSectionLineChanges: vi.fn(() => []),
      handleActions: vi.fn(),
    });

    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: {
        dispatch: vi.fn(),
      },
    });

    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    });
    service.initRouteEngine({
      screen: { width: 1920, height: 1080 },
      story: { scenes: {} },
      resources: {},
    });
    routeGraphicsInstance.render.mockClear();

    service.engineRenderCurrentState();

    await vi.waitFor(() => {
      expect(audioAssetApi.load).toHaveBeenCalledWith(
        "destination-bgm",
        bgmBuffer,
      );
    });
    expect(routeGraphicsInstance.render).not.toHaveBeenCalled();

    resolveAudioLoad();

    await vi.waitFor(() => {
      expect(routeGraphicsInstance.render).toHaveBeenCalledTimes(1);
    });
    const expected = structuredClone(renderState);
    expected.audio[0].loop = false;
    expected.audio[0].children[0].loop = true;
    expect(routeGraphicsInstance.render).toHaveBeenCalledWith(expected);
    expect(renderState.audio[0].children[0].loop).toBe(false);
    expect(selectRenderState).toHaveBeenCalledTimes(1);
  });

  it("adds destination channel audio after rendering a static engine state", async () => {
    const bgmBuffer = new ArrayBuffer(8);
    const decodedAudioKeys = new Set();
    let resolveAudioLoad;
    const bufferManager = {
      has: vi.fn(() => true),
      load: vi.fn(async () => {}),
      getBufferMap: vi.fn(() => ({
        "destination-bgm": {
          buffer: bgmBuffer,
          type: "audio/mpeg",
        },
      })),
      clear: vi.fn(),
    };
    createAssetBufferManagerMock.mockReturnValue(bufferManager);
    audioAssetApi.getAsset = vi.fn((key) =>
      decodedAudioKeys.has(key) ? { key } : undefined,
    );
    audioAssetApi.load = vi.fn(
      (key) =>
        new Promise((resolve) => {
          resolveAudioLoad = () => {
            decodedAudioKeys.add(key);
            resolve({ key });
          };
        }),
    );

    const renderState = {
      id: "render-static",
      elements: [{ id: "story", type: "container", children: [] }],
      audio: [
        {
          id: "channel:bgm",
          type: "audio-channel",
          volume: 100,
          children: [
            {
              id: "bgm:default",
              type: "sound",
              src: "destination-bgm",
              loop: true,
            },
          ],
        },
      ],
      animations: [],
    };
    const selectRenderState = vi.fn(() => renderState);
    createRouteEngineMock.mockReturnValue({
      init: vi.fn(),
      selectRenderState,
      selectPresentationState: vi.fn(() => undefined),
      selectPresentationChanges: vi.fn(() => undefined),
      selectSectionLineChanges: vi.fn(() => []),
      handleActions: vi.fn(),
    });

    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: {
        dispatch: vi.fn(),
      },
    });

    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    });
    service.initRouteEngine({
      screen: { width: 1920, height: 1080 },
      story: { scenes: {} },
      resources: {},
    });
    routeGraphicsInstance.render.mockClear();

    service.engineRenderCurrentState();

    await vi.waitFor(() => {
      expect(audioAssetApi.load).toHaveBeenCalledWith(
        "destination-bgm",
        bgmBuffer,
      );
    });
    expect(routeGraphicsInstance.render).toHaveBeenCalledTimes(1);
    expect(routeGraphicsInstance.render).toHaveBeenLastCalledWith({
      ...renderState,
      audio: [
        {
          ...renderState.audio[0],
          children: [],
        },
      ],
    });

    resolveAudioLoad();

    await vi.waitFor(() => {
      expect(routeGraphicsInstance.render).toHaveBeenCalledTimes(2);
    });
    expect(routeGraphicsInstance.render).toHaveBeenLastCalledWith(renderState);
    expect(selectRenderState).toHaveBeenCalledTimes(2);
  });

  it("waits for an audio-effect target before rendering a static engine state", async () => {
    const bgmBuffer = new ArrayBuffer(8);
    const decodedAudioKeys = new Set();
    let resolveAudioLoad;
    const bufferManager = {
      has: vi.fn(() => true),
      load: vi.fn(async () => {}),
      getBufferMap: vi.fn(() => ({
        "effect-bgm": {
          buffer: bgmBuffer,
          type: "audio/mpeg",
        },
      })),
      clear: vi.fn(),
    };
    createAssetBufferManagerMock.mockReturnValue(bufferManager);
    audioAssetApi.getAsset = vi.fn((key) =>
      decodedAudioKeys.has(key) ? { key } : undefined,
    );
    audioAssetApi.load = vi.fn(
      (key) =>
        new Promise((resolve) => {
          resolveAudioLoad = () => {
            decodedAudioKeys.add(key);
            resolve({ key });
          };
        }),
    );

    const renderState = {
      id: "render-audio-effect",
      elements: [{ id: "story", type: "container", children: [] }],
      audio: [
        {
          id: "channel:bgm",
          type: "audio-channel",
          volume: 100,
          children: [
            {
              id: "bgm:sound-1",
              type: "sound",
              src: "effect-bgm",
              loop: true,
            },
          ],
        },
      ],
      audioEffects: [
        {
          id: "effect-1",
          type: "audio-transition",
          targetId: "bgm:sound-1",
          properties: {},
        },
      ],
      animations: [],
    };
    createRouteEngineMock.mockReturnValue({
      init: vi.fn(),
      selectRenderState: vi.fn(() => renderState),
      selectPresentationState: vi.fn(() => undefined),
      selectPresentationChanges: vi.fn(() => undefined),
      selectSectionLineChanges: vi.fn(() => []),
      handleActions: vi.fn(),
    });

    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: {
        dispatch: vi.fn(),
      },
    });

    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    });
    service.initRouteEngine({
      screen: { width: 1920, height: 1080 },
      story: { scenes: {} },
      resources: {},
    });
    routeGraphicsInstance.render.mockClear();

    service.engineRenderCurrentState();

    await vi.waitFor(() => {
      expect(audioAssetApi.load).toHaveBeenCalledWith("effect-bgm", bgmBuffer);
    });
    expect(routeGraphicsInstance.render).not.toHaveBeenCalled();

    resolveAudioLoad();

    await vi.waitFor(() => {
      expect(routeGraphicsInstance.render).toHaveBeenCalledWith(renderState);
    });
  });

  it("removes effects whose audio target cannot be decoded", async () => {
    const renderState = {
      id: "render-missing-audio-effect-target",
      elements: [],
      audio: [
        {
          id: "bgm:sound-1",
          type: "sound",
          src: "missing-effect-bgm",
        },
      ],
      audioEffects: [
        {
          id: "effect-1",
          type: "audio-transition",
          targetId: "bgm:sound-1",
          properties: {},
        },
      ],
      animations: [],
    };
    createRouteEngineMock.mockReturnValue({
      init: vi.fn(),
      selectRenderState: vi.fn(() => renderState),
      selectPresentationState: vi.fn(() => undefined),
      selectPresentationChanges: vi.fn(() => undefined),
      selectSectionLineChanges: vi.fn(() => []),
      handleActions: vi.fn(),
    });

    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: { dispatch: vi.fn() },
    });
    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    });
    service.initRouteEngine({
      screen: { width: 1920, height: 1080 },
      story: { scenes: {} },
      resources: {},
    });
    routeGraphicsInstance.render.mockClear();

    service.engineRenderCurrentState();

    expect(routeGraphicsInstance.render).toHaveBeenCalledWith({
      ...renderState,
      audio: [],
      audioEffects: [],
    });
  });

  it("preserves an outgoing effect whose target belongs to the previous state", async () => {
    const renderState = {
      id: "render-outgoing-audio-effect",
      elements: [],
      audio: [
        {
          id: "bgm:incoming",
          type: "sound",
          src: "missing-incoming-bgm",
        },
      ],
      audioEffects: [
        {
          id: "effect-1",
          type: "audio-transition",
          targetId: "bgm:outgoing",
          properties: {},
        },
      ],
      animations: [],
    };
    createRouteEngineMock.mockReturnValue({
      init: vi.fn(),
      selectRenderState: vi.fn(() => renderState),
      selectPresentationState: vi.fn(() => undefined),
      selectPresentationChanges: vi.fn(() => undefined),
      selectSectionLineChanges: vi.fn(() => []),
      handleActions: vi.fn(),
    });

    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: { dispatch: vi.fn() },
    });
    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    });
    service.initRouteEngine({
      screen: { width: 1920, height: 1080 },
      story: { scenes: {} },
      resources: {},
    });
    routeGraphicsInstance.render.mockClear();

    service.engineRenderCurrentState();

    expect(routeGraphicsInstance.render).toHaveBeenCalledWith({
      ...renderState,
      audio: [],
    });
  });

  it("does not render a stale deferred state when newer audio is not yet decodable", async () => {
    const firstBgmBuffer = new ArrayBuffer(8);
    const decodedAudioKeys = new Set();
    let resolveFirstAudioLoad;
    const bufferManager = {
      has: vi.fn(() => true),
      load: vi.fn(async () => {}),
      getBufferMap: vi.fn(() => ({
        "first-bgm": {
          buffer: firstBgmBuffer,
          type: "audio/mpeg",
        },
      })),
      clear: vi.fn(),
    };
    createAssetBufferManagerMock.mockReturnValue(bufferManager);
    audioAssetApi.getAsset = vi.fn((key) =>
      decodedAudioKeys.has(key) ? { key } : undefined,
    );
    audioAssetApi.load = vi.fn(
      (key) =>
        new Promise((resolve) => {
          resolveFirstAudioLoad = () => {
            decodedAudioKeys.add(key);
            resolve({ key });
          };
        }),
    );

    const firstRenderState = {
      id: "render-first",
      elements: [{ id: "first-story", type: "container", children: [] }],
      audio: [
        {
          id: "first-bgm",
          type: "sound",
          src: "first-bgm",
          loop: true,
        },
      ],
      animations: [
        {
          id: "first-transition",
          type: "transition",
          targetId: "first-story",
        },
      ],
    };
    const latestRenderState = {
      id: "render-latest",
      elements: [{ id: "latest-story", type: "container", children: [] }],
      audio: [
        {
          id: "latest-bgm",
          type: "sound",
          src: "latest-bgm",
          loop: true,
        },
      ],
      animations: [
        {
          id: "latest-transition",
          type: "transition",
          targetId: "latest-story",
        },
      ],
    };
    let currentRenderState = firstRenderState;
    createRouteEngineMock.mockReturnValue({
      init: vi.fn(),
      selectRenderState: vi.fn(() => currentRenderState),
      selectPresentationState: vi.fn(() => undefined),
      selectPresentationChanges: vi.fn(() => undefined),
      selectSectionLineChanges: vi.fn(() => []),
      handleActions: vi.fn(),
    });

    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: {
        dispatch: vi.fn(),
      },
    });

    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    });
    service.initRouteEngine({
      screen: { width: 1920, height: 1080 },
      story: { scenes: {} },
      resources: {},
    });
    routeGraphicsInstance.render.mockClear();

    service.engineRenderCurrentState();

    await vi.waitFor(() => {
      expect(audioAssetApi.load).toHaveBeenCalledWith(
        "first-bgm",
        firstBgmBuffer,
      );
    });
    expect(routeGraphicsInstance.render).not.toHaveBeenCalled();

    currentRenderState = latestRenderState;
    service.engineRenderCurrentState();

    expect(routeGraphicsInstance.render).toHaveBeenCalledWith({
      ...latestRenderState,
      audio: [],
    });

    resolveFirstAudioLoad();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(routeGraphicsInstance.render).toHaveBeenCalledTimes(1);
  });

  it("renders an audio-stripped animated state when deferred loading rejects", async () => {
    const rejectedBgmBuffer = new ArrayBuffer(8);
    const loadError = new Error("audio decode failed");
    const bufferManager = {
      has: vi.fn(() => true),
      load: vi.fn(async () => {}),
      getBufferMap: vi.fn(() => ({
        "rejected-bgm": {
          buffer: rejectedBgmBuffer,
          type: "audio/mpeg",
        },
      })),
      clear: vi.fn(),
    };
    createAssetBufferManagerMock.mockReturnValue(bufferManager);
    audioAssetApi.getAsset = vi.fn(() => undefined);
    audioAssetApi.load = vi.fn(async () => {
      throw loadError;
    });

    const renderState = {
      id: "render-rejected-audio",
      elements: [{ id: "story", type: "container", children: [] }],
      audio: [
        {
          id: "channel:bgm",
          type: "audio-channel",
          volume: 100,
          children: [
            {
              id: "bgm:default",
              type: "sound",
              src: "rejected-bgm",
              loop: true,
            },
          ],
        },
      ],
      animations: [
        {
          id: "screen-animation-transition",
          type: "transition",
          targetId: "story",
        },
      ],
    };
    createRouteEngineMock.mockReturnValue({
      init: vi.fn(),
      selectRenderState: vi.fn(() => renderState),
      selectPresentationState: vi.fn(() => undefined),
      selectPresentationChanges: vi.fn(() => undefined),
      selectSectionLineChanges: vi.fn(() => []),
      handleActions: vi.fn(),
    });

    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: {
        dispatch: vi.fn(),
      },
    });

    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    });
    service.initRouteEngine({
      screen: { width: 1920, height: 1080 },
      story: { scenes: {} },
      resources: {},
    });
    routeGraphicsInstance.render.mockClear();
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    try {
      service.engineRenderCurrentState();

      await vi.waitFor(() => {
        expect(routeGraphicsInstance.render).toHaveBeenCalledWith({
          ...renderState,
          audio: [
            {
              ...renderState.audio[0],
              children: [],
            },
          ],
        });
      });
      expect(consoleError).toHaveBeenCalledWith(
        "[graphicsService] Failed to decode deferred audio render assets",
        loadError,
      );
    } finally {
      consoleError.mockRestore();
    }
  });

  it("renders an audio-stripped animated state after a previous decode produced no asset", async () => {
    const bgmBuffer = new ArrayBuffer(8);
    const bufferManager = {
      has: vi.fn(() => true),
      load: vi.fn(async () => {}),
      getBufferMap: vi.fn(() => ({
        "broken-bgm": {
          buffer: bgmBuffer,
          type: "audio/mpeg",
        },
      })),
      clear: vi.fn(),
    };
    createAssetBufferManagerMock.mockReturnValue(bufferManager);
    audioAssetApi.getAsset = vi.fn(() => undefined);
    audioAssetApi.load = vi.fn(async () => undefined);

    const staticRenderState = {
      id: "render-static",
      elements: [{ id: "story", type: "container", children: [] }],
      audio: [
        {
          id: "bgm",
          type: "sound",
          src: "broken-bgm",
          loop: true,
        },
      ],
      animations: [],
    };
    const animatedRenderState = {
      ...staticRenderState,
      id: "render-animated",
      animations: [
        {
          id: "screen-animation-transition",
          type: "transition",
          targetId: "story",
        },
      ],
    };
    let currentRenderState = staticRenderState;
    createRouteEngineMock.mockReturnValue({
      init: vi.fn(),
      selectRenderState: vi.fn(() => currentRenderState),
      selectPresentationState: vi.fn(() => undefined),
      selectPresentationChanges: vi.fn(() => undefined),
      selectSectionLineChanges: vi.fn(() => []),
      handleActions: vi.fn(),
    });

    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: {
        dispatch: vi.fn(),
      },
    });

    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    });
    service.initRouteEngine({
      screen: { width: 1920, height: 1080 },
      story: { scenes: {} },
      resources: {},
    });
    routeGraphicsInstance.render.mockClear();

    service.engineRenderCurrentState();

    await vi.waitFor(() => {
      expect(audioAssetApi.load).toHaveBeenCalledTimes(1);
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    currentRenderState = animatedRenderState;
    routeGraphicsInstance.render.mockClear();
    service.engineRenderCurrentState();

    await vi.waitFor(() => {
      expect(audioAssetApi.load).toHaveBeenCalledTimes(2);
    });
    await vi.waitFor(() => {
      expect(routeGraphicsInstance.render).toHaveBeenCalledWith({
        ...animatedRenderState,
        audio: [],
      });
    });
  });

  describe("playback errors", () => {
    const loopError = Object.assign(
      new Error(
        'RouteEngine exceeded 1000 synchronous effect batches at section "section-one", line "line-one". Check for an immediate routing cycle.',
      ),
      {
        code: "routing_cycle",
        pointer: { sectionId: "section-one", lineId: "line-one" },
      },
    );
    const projectData = {
      screen: { width: 1920, height: 1080 },
      story: { scenes: {} },
      resources: {},
    };

    const startPlayback = async (options) => {
      const { createGraphicsService } = await import(
        "../../src/deps/services/graphicsService.js"
      );
      const service = await createGraphicsService();
      await service.init({ width: 1920, height: 1080, ...options });
      service.initRouteEngine(projectData);
      const engine = createRouteEngineMock.mock.results.at(-1).value;
      const { ticker } = createEffectsHandlerMock.mock.calls.at(-1)[0];
      return { service, engine, ticker };
    };

    const silenceConsoleError = () =>
      vi.spyOn(console, "error").mockImplementation(() => {});

    // The owner hears about a failure only after the engine call unwinds.
    const flushPlaybackErrors = () =>
      new Promise((resolve) => setTimeout(resolve, 0));

    it("reports an engine failure from an interaction to the opted-in owner", async () => {
      const onPlaybackError = vi.fn();
      const { service, engine } = await startPlayback({ onPlaybackError });
      engine.handleActions.mockImplementation(() => {
        throw loopError;
      });
      const log = silenceConsoleError();
      try {
        routeGraphicsInitOptions.eventHandler("change", {
          actions: { nextLine: {} },
        });
        await vi.waitFor(() =>
          expect(onPlaybackError).toHaveBeenCalledWith(loopError),
        );
        expect(onPlaybackError).toHaveBeenCalledOnce();
      } finally {
        log.mockRestore();
      }
      await service.destroy();
    });

    it("keeps interaction preparation failures out of playback errors", async () => {
      const onPlaybackError = vi.fn();
      const preparationError = new Error("Asset read failed");
      const { service, engine } = await startPlayback({
        onPlaybackError,
        beforeHandleActions: async () => {
          throw preparationError;
        },
      });
      const log = silenceConsoleError();
      try {
        routeGraphicsInitOptions.eventHandler("change", {
          actions: { nextLine: {} },
        });
        await vi.waitFor(() =>
          expect(log).toHaveBeenCalledWith(
            "[graphicsService] Failed to process interaction",
            preparationError,
          ),
        );
        await flushPlaybackErrors();
        expect(engine.handleActions).not.toHaveBeenCalled();
        expect(onPlaybackError).not.toHaveBeenCalled();
      } finally {
        log.mockRestore();
      }
      await service.destroy();
    });

    it.each([true, false])(
      "routes a line completion failure (opted in: %s)",
      async (optedIn) => {
        const onPlaybackError = optedIn ? vi.fn() : undefined;
        const { service, engine } = await startPlayback({ onPlaybackError });
        engine.handleActions.mockImplementation(() => {
          throw loopError;
        });
        const complete = () =>
          routeGraphicsInitOptions.eventHandler("renderComplete", {});
        const log = silenceConsoleError();
        try {
          if (optedIn) {
            expect(complete).not.toThrow();
            expect(onPlaybackError).not.toHaveBeenCalled();
            await vi.waitFor(() =>
              expect(onPlaybackError).toHaveBeenCalledWith(loopError),
            );
          } else {
            expect(complete).toThrow(loopError);
          }
        } finally {
          log.mockRestore();
        }
        await service.destroy();
      },
    );

    it.each([true, false])(
      "routes an Auto or Skip step failure (opted in: %s)",
      async (optedIn) => {
        const onPlaybackError = optedIn ? vi.fn() : undefined;
        const { service, ticker } = await startPlayback({ onPlaybackError });
        const step = vi.fn(() => {
          throw loopError;
        });
        ticker.add(step);
        const [tick] = tickerCallbacks;
        const frame = { deltaMS: 16 };
        const log = silenceConsoleError();
        try {
          if (optedIn) {
            expect(() => tick(frame)).not.toThrow();
            expect(onPlaybackError).not.toHaveBeenCalled();
            await vi.waitFor(() =>
              expect(onPlaybackError).toHaveBeenCalledWith(loopError),
            );
          } else {
            expect(() => tick(frame)).toThrow(loopError);
          }
          expect(step).toHaveBeenCalledWith(frame);
        } finally {
          log.mockRestore();
        }
        ticker.remove(step);
        expect(tickerCallbacks.size).toBe(0);
        await service.destroy();
      },
    );

    it("gives every engine on one Pixi ticker the same playback ticker", async () => {
      // route-engine coordinates Auto and Skip per ticker object.
      const { service, ticker } = await startPlayback({
        onPlaybackError: vi.fn(),
      });
      service.initRouteEngine(projectData);
      expect(createEffectsHandlerMock.mock.calls.at(-1)[0].ticker).toBe(ticker);
      await service.destroy();
    });

    it("does not run Auto and Skip steps while playback is held", async () => {
      const { service, ticker } = await startPlayback({
        onPlaybackError: vi.fn(),
      });
      const step = vi.fn();
      ticker.add(step);
      const [tick] = tickerCallbacks;

      service.setEnginePlaybackHeld(true);
      tick({ deltaMS: 16 });
      tick({ deltaMS: 16 });
      expect(step).not.toHaveBeenCalled();

      // The held frames are not handed over later: the timers resume where
      // they were.
      service.setEnginePlaybackHeld(false);
      tick({ deltaMS: 16 });
      expect(step.mock.calls).toEqual([[{ deltaMS: 16 }]]);
      await service.destroy();
    });

    it("starts a new engine with playback not held", async () => {
      const { service, ticker } = await startPlayback({
        onPlaybackError: vi.fn(),
      });
      const step = vi.fn();
      ticker.add(step);
      const [tick] = tickerCallbacks;
      service.setEnginePlaybackHeld(true);

      service.initRouteEngine(projectData);
      tick({ deltaMS: 16 });

      expect(step).toHaveBeenCalledTimes(1);
      await service.destroy();
    });

    it("does not report a failure from a replaced engine", async () => {
      const onPlaybackError = vi.fn();
      const { service, ticker } = await startPlayback({ onPlaybackError });
      ticker.add(() => {
        throw loopError;
      });
      const [tick] = tickerCallbacks;
      service.initRouteEngine(projectData);
      const log = silenceConsoleError();
      try {
        expect(() => tick({ deltaMS: 16 })).not.toThrow();
        await flushPlaybackErrors();
        expect(onPlaybackError).not.toHaveBeenCalled();
      } finally {
        log.mockRestore();
      }
      await service.destroy();
    });

    it("keeps a failing owner handler out of the frame loop", async () => {
      const handlerError = new Error("Handler failed");
      const { service, ticker } = await startPlayback({
        onPlaybackError: () => {
          throw handlerError;
        },
      });
      ticker.add(() => {
        throw loopError;
      });
      const [tick] = tickerCallbacks;
      const log = silenceConsoleError();
      try {
        expect(() => tick({ deltaMS: 16 })).not.toThrow();
        await vi.waitFor(() =>
          expect(log).toHaveBeenCalledWith(
            "[graphicsService] Playback error handler failed",
            handlerError,
          ),
        );
      } finally {
        log.mockRestore();
      }
      await service.destroy();
    });
  });

  it("uses actions returned from beforeHandleActions without mutating the original interaction payload", async () => {
    const handleActions = vi.fn();
    createRouteEngineMock.mockReturnValue({
      init: vi.fn(),
      selectRenderState: vi.fn(() => ({
        id: "render-1",
        elements: [],
        audio: [],
        animations: [],
      })),
      selectPresentationState: vi.fn(() => undefined),
      selectPresentationChanges: vi.fn(() => undefined),
      selectSectionLineChanges: vi.fn(() => []),
      handleActions,
    });

    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: {
        dispatch: vi.fn(),
      },
    });

    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
      beforeHandleActions: async (actions) => {
        const nextActions = structuredClone(actions);
        nextActions.toggleSkipMode = {};
        return nextActions;
      },
    });

    service.initRouteEngine({
      screen: { width: 1920, height: 1080 },
      story: { scenes: {} },
      resources: {},
    });

    const originalActions = {
      updateVariable: {
        id: "update1",
        operations: [
          {
            variableId: "var-1",
            op: "set",
            value: "_event.value",
          },
        ],
      },
    };

    routeGraphicsInitOptions.eventHandler("change", {
      _event: {
        id: "slider-1",
        value: 42,
      },
      actions: originalActions,
    });

    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(handleActions).toHaveBeenCalledWith(
      {
        updateVariable: {
          id: "update1",
          operations: [
            {
              variableId: "var-1",
              op: "set",
              value: "_event.value",
            },
          ],
        },
        toggleSkipMode: {},
      },
      {
        _event: {
          id: "slider-1",
          value: 42,
        },
      },
    );
    expect(originalActions).toEqual({
      updateVariable: {
        id: "update1",
        operations: [
          {
            variableId: "var-1",
            op: "set",
            value: "_event.value",
          },
        ],
      },
    });
  });

  it("gives Route Engine a negative Next Line Config delay from an interaction as 0", async () => {
    const handleActions = vi.fn();
    createRouteEngineMock.mockReturnValue({
      init: vi.fn(),
      selectRenderState: vi.fn(() => ({
        id: "render-1",
        elements: [],
        audio: [],
        animations: [],
      })),
      selectPresentationState: vi.fn(() => undefined),
      selectPresentationChanges: vi.fn(() => undefined),
      selectSectionLineChanges: vi.fn(() => []),
      handleActions,
    });

    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: {
        dispatch: vi.fn(),
      },
    });
    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    });
    service.initRouteEngine({
      screen: { width: 1920, height: 1080 },
      story: { scenes: {} },
      resources: {},
    });

    const originalActions = {
      setNextLineConfig: {
        auto: { enabled: true, trigger: "fromStart", delay: -500 },
      },
    };
    routeGraphicsInitOptions.eventHandler("click", {
      _event: { id: "button-1" },
      actions: originalActions,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(handleActions).toHaveBeenCalledWith(
      {
        setNextLineConfig: {
          auto: { enabled: true, trigger: "fromStart", delay: 0 },
        },
      },
      { _event: { id: "button-1" } },
    );
    expect(originalActions.setNextLineConfig.auto.delay).toBe(-500);
  });

  it("uses a noop persistence adapter when initRouteEngine has no namespace", async () => {
    const engineInit = vi.fn();
    createRouteEngineMock.mockReturnValue({
      init: engineInit,
      selectRenderState: vi.fn(() => ({
        id: "render-1",
        elements: [],
        audio: [],
        animations: [],
      })),
      selectPresentationState: vi.fn(() => undefined),
      selectPresentationChanges: vi.fn(() => undefined),
      selectSectionLineChanges: vi.fn(() => []),
      handleActions: vi.fn(),
    });

    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: {
        dispatch: vi.fn(),
      },
    });

    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    });

    service.initRouteEngine({
      screen: { width: 1920, height: 1080 },
      story: { scenes: {} },
      resources: {},
    });

    expect(createEffectsHandlerMock).toHaveBeenCalledWith(
      expect.objectContaining({
        namespace: undefined,
        persistence: expect.objectContaining({
          load: expect.any(Function),
          saveSlots: expect.any(Function),
          saveGlobalRuntime: expect.any(Function),
          applyScopedDataUpdates: expect.any(Function),
        }),
      }),
    );
    expect(engineInit).toHaveBeenCalledWith(
      expect.objectContaining({
        namespace: undefined,
      }),
    );
  });

  it("passes namespace through to route-engine persistence when provided", async () => {
    const engineInit = vi.fn();
    createRouteEngineMock.mockReturnValue({
      init: engineInit,
      selectRenderState: vi.fn(() => ({
        id: "render-1",
        elements: [],
        audio: [],
        animations: [],
      })),
      selectPresentationState: vi.fn(() => undefined),
      selectPresentationChanges: vi.fn(() => undefined),
      selectSectionLineChanges: vi.fn(() => []),
      handleActions: vi.fn(),
    });

    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: {
        dispatch: vi.fn(),
      },
    });

    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    });

    service.initRouteEngine(
      {
        screen: { width: 1920, height: 1080 },
        story: { scenes: {} },
        resources: {},
      },
      {
        namespace: "project-preview",
      },
    );

    expect(createEffectsHandlerMock).toHaveBeenCalledWith(
      expect.objectContaining({
        namespace: "project-preview",
        persistence: undefined,
      }),
    );
    expect(engineInit).toHaveBeenCalledWith(
      expect.objectContaining({
        namespace: "project-preview",
      }),
    );
  });

  it("notifies initRouteEngine render callbacks after engine-driven renders", async () => {
    let effectsHandlerOptions;
    createEffectsHandlerMock.mockImplementation((options) => {
      effectsHandlerOptions = options;
      return vi.fn();
    });

    createRouteEngineMock.mockReturnValue({
      init: vi.fn(),
      selectRenderState: vi.fn(() => ({
        id: "render-1",
        elements: [],
        audio: [],
        animations: [],
      })),
      selectPresentationState: vi.fn(() => undefined),
      selectPresentationChanges: vi.fn(() => undefined),
      selectSectionLineChanges: vi.fn(() => []),
      selectSystemState: vi.fn(() => ({
        contexts: [
          {
            currentPointerMode: "read",
            pointers: {
              read: {
                sectionId: "section-1",
              },
            },
          },
        ],
      })),
      handleActions: vi.fn(),
    });

    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: {
        dispatch: vi.fn(),
      },
    });

    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    });

    const onRenderState = vi.fn();
    service.initRouteEngine(
      {
        screen: { width: 1920, height: 1080 },
        story: { scenes: {} },
        resources: {},
      },
      {
        onRenderState,
      },
    );

    effectsHandlerOptions.routeGraphics.render({
      id: "render-2",
      elements: [],
      audio: [],
      animations: [],
    });

    expect(onRenderState).toHaveBeenCalledWith({
      renderState: {
        id: "render-2",
        elements: [],
        audio: [],
        animations: [],
      },
      systemState: {
        contexts: [
          {
            currentPointerMode: "read",
            pointers: {
              read: {
                sectionId: "section-1",
              },
            },
          },
        ],
      },
    });
  });

  it("suppresses only initialization renders for editor-owned canvases", async () => {
    let effectsHandlerOptions;
    createEffectsHandlerMock.mockImplementation((options) => {
      effectsHandlerOptions = options;
      return vi.fn();
    });
    const systemState = {
      contexts: [
        {
          currentPointerMode: "read",
        },
      ],
    };
    const selectSystemState = vi.fn(() => systemState);
    const handleActions = vi.fn(() => {
      effectsHandlerOptions.routeGraphics.render({
        id: "interaction-render",
        elements: [],
        audio: [],
        animations: [],
      });
    });
    createRouteEngineMock.mockReturnValue({
      init: vi.fn(() => {
        effectsHandlerOptions.routeGraphics.render({
          id: "initialization-render",
          elements: [],
          audio: [],
          animations: [],
        });
      }),
      selectRenderState: vi.fn(() => ({
        id: "render-1",
        elements: [],
        audio: [],
        animations: [],
      })),
      selectPresentationState: vi.fn(() => undefined),
      selectPresentationChanges: vi.fn(() => undefined),
      selectSectionLineChanges: vi.fn(() => []),
      selectSystemState,
      handleActions,
    });

    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: {
        dispatch: vi.fn(),
      },
    });

    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    });

    const onRenderState = vi.fn();
    const onSuppressedRenderState = vi.fn();
    service.initRouteEngine(
      {
        screen: { width: 1920, height: 1080 },
        story: { scenes: {} },
        resources: {},
      },
      {
        onRenderState,
        onSuppressedRenderState,
        suppressRenderEffects: true,
      },
    );

    expect(routeGraphicsInstance.render).not.toHaveBeenCalled();
    expect(onRenderState).not.toHaveBeenCalled();
    expect(onSuppressedRenderState).toHaveBeenCalledWith({
      renderState: {
        id: "initialization-render",
        elements: [],
        audio: [],
        animations: [],
      },
    });
    // Suppressed renders must not copy the engine state.
    expect(selectSystemState).not.toHaveBeenCalled();

    service.engineHandleActions({ nextLine: true });

    expect(handleActions).toHaveBeenCalledWith({ nextLine: true }, undefined);
    expect(routeGraphicsInstance.render).toHaveBeenCalledWith({
      id: "interaction-render",
      elements: [],
      audio: [],
      animations: [],
    });
    expect(onRenderState).toHaveBeenCalledWith({
      renderState: {
        id: "interaction-render",
        elements: [],
        audio: [],
        animations: [],
      },
      systemState,
    });
  });

  it("renders a supplied engine state instead of the settled state", async () => {
    const settledRenderState = {
      id: "settled-render",
      elements: [],
      audio: [],
      animations: [],
    };
    const transitionRenderState = {
      id: "transition-render",
      elements: [],
      audio: [],
      audioEffects: [
        {
          id: "fade-in",
          type: "audio-transition",
          targetId: "bgm:main",
        },
      ],
      animations: [],
    };
    const selectRenderState = vi.fn(() => settledRenderState);
    createRouteEngineMock.mockReturnValue({
      init: vi.fn(),
      selectRenderState,
      selectPresentationState: vi.fn(() => undefined),
      selectPresentationChanges: vi.fn(() => undefined),
      selectSectionLineChanges: vi.fn(() => []),
      handleActions: vi.fn(),
    });

    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: {
        dispatch: vi.fn(),
      },
    });

    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    });
    service.initRouteEngine({
      screen: { width: 1920, height: 1080 },
      story: { scenes: {} },
      resources: {},
    });
    routeGraphicsInstance.render.mockClear();

    service.engineRenderCurrentState({
      renderState: transitionRenderState,
    });

    expect(selectRenderState).not.toHaveBeenCalled();
    expect(routeGraphicsInstance.render).toHaveBeenCalledWith(
      transitionRenderState,
    );
  });

  describe("video elements", () => {
    const createVideoTexture = () => ({
      destroyed: false,
      destroy: vi.fn(),
      source: {
        destroyed: false,
        resource: { pause: vi.fn() },
      },
    });

    const createRenderState = () => ({
      id: "render-with-videos",
      elements: [
        {
          id: "background",
          type: "video",
          src: "video-missing",
        },
        {
          id: "character",
          type: "sprite",
          src: "image-1",
        },
        {
          id: "layer",
          type: "container",
          children: [
            {
              id: "loaded-video",
              type: "video",
              src: "video-loaded",
            },
            {
              id: "destroyed-video",
              type: "video",
              src: "video-destroyed",
            },
            {
              id: "video-without-src",
              type: "video",
            },
          ],
        },
      ],
      audio: [],
      animations: [],
    });

    const expectedElements = [
      {
        id: "character",
        type: "sprite",
        src: "image-1",
      },
      {
        id: "layer",
        type: "container",
        children: [
          {
            id: "loaded-video",
            type: "video",
            src: "video-loaded",
          },
        ],
      },
    ];

    const createService = async () => {
      createAssetBufferManagerMock.mockReturnValue({ clear: vi.fn() });
      assetsCache.set("video-loaded", createVideoTexture());
      // An unloaded texture can stay in the cache, destroyed and without its
      // video.
      const destroyedTexture = createVideoTexture();
      destroyedTexture.destroyed = true;
      destroyedTexture.source.destroyed = true;
      destroyedTexture.source.resource = null;
      assetsCache.set("video-destroyed", destroyedTexture);
      const { createGraphicsService } = await import(
        "../../src/deps/services/graphicsService.js"
      );
      const service = await createGraphicsService({
        subject: { dispatch: vi.fn() },
      });
      await service.init({ width: 1920, height: 1080 });
      return service;
    };

    it("leaves a video that is not loaded out of an engine render", async () => {
      const service = await createService();
      try {
        service.initRouteEngine({
          screen: { width: 1920, height: 1080 },
          story: { scenes: {} },
          resources: {},
        });
        routeGraphicsInstance.render.mockClear();
        const renderState = createRenderState();

        service.engineRenderCurrentState({ renderState });

        expect(routeGraphicsInstance.render).toHaveBeenCalledOnce();
        expect(routeGraphicsInstance.render.mock.calls[0][0]).toEqual({
          ...renderState,
          elements: expectedElements,
        });
        // The caller's state is not changed.
        expect(renderState.elements).toHaveLength(3);
        expect(renderState.elements[2].children).toHaveLength(3);
      } finally {
        await service.destroy();
      }
    });

    it("leaves a video that is not loaded out of a direct render", async () => {
      const service = await createService();
      try {
        routeGraphicsInstance.render.mockClear();
        const renderState = createRenderState();

        service.render(renderState);

        expect(routeGraphicsInstance.render).toHaveBeenCalledWith({
          ...renderState,
          elements: expectedElements,
        });
      } finally {
        await service.destroy();
      }
    });

    it("passes a state whose videos are all loaded on unchanged", async () => {
      const service = await createService();
      try {
        routeGraphicsInstance.render.mockClear();
        const renderState = {
          elements: [{ id: "intro", type: "video", src: "video-loaded" }],
          animations: [],
        };

        service.render(renderState);

        expect(routeGraphicsInstance.render.mock.calls[0][0]).toBe(renderState);
      } finally {
        await service.destroy();
      }
    });
  });

  it("uses renderer snapshot mode for editor frames and completion callbacks only", async () => {
    audioAssetApi.getAsset.mockReturnValue({});
    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({ subject: { dispatch() {} } });
    await service.init({ width: 64, height: 64 });
    const projectData = { resources: {}, story: { scenes: {} } };
    const state = {
      elements: [],
      animations: [],
      audio: [{ id: "bgm:main", type: "sound", src: "track-one" }],
      audioEffects: [
        {
          id: "fade-one",
          type: "audio-transition",
          targetId: "bgm:main",
          properties: {
            volume: { enter: { keyframes: [{ value: 100, duration: 1000 }] } },
          },
        },
      ],
    };
    service.initRouteEngine(projectData, { audioEffectsMode: "snapshot" });
    service.engineRenderCurrentState({ renderState: state });
    expect(routeGraphicsInstance.render).toHaveBeenLastCalledWith(state, {
      audioEffectsMode: "snapshot",
    });
    createEffectsHandlerMock.mock.lastCall[0].routeGraphics.render(state);
    expect(routeGraphicsInstance.render).toHaveBeenLastCalledWith(state, {
      audioEffectsMode: "snapshot",
    });

    service.setEngineAudioMuted(true);
    service.engineRenderCurrentState({ renderState: state });
    expect(routeGraphicsInstance.render).toHaveBeenLastCalledWith(
      { ...state, audio: [], audioEffects: [] },
      { audioEffectsMode: "snapshot" },
    );
    createEffectsHandlerMock.mock.lastCall[0].routeGraphics.render(state);
    expect(routeGraphicsInstance.render).toHaveBeenLastCalledWith(
      { ...state, audio: [], audioEffects: [] },
      { audioEffectsMode: "snapshot" },
    );

    service.setEngineAudioMuted(false);
    service.initRouteEngine(projectData);
    service.engineRenderCurrentState({ renderState: state });
    expect(routeGraphicsInstance.render).toHaveBeenLastCalledWith(state);
    await service.destroy();
  });

  it("ignores delayed render effects from a replaced engine", async () => {
    const effectsHandlerOptions = [];
    const effectsHandlers = [];
    createEffectsHandlerMock.mockImplementation((options) => {
      effectsHandlerOptions.push(options);
      const effectsHandler = vi.fn(() => {
        options.getEngine().selectRenderState();
      });
      effectsHandlers.push(effectsHandler);
      return effectsHandler;
    });
    const engineRecords = [];
    createRouteEngineMock.mockImplementation(({ handlePendingEffects }) => {
      const routeEngine = {
        init: vi.fn(),
        selectRenderState: vi.fn(() => ({
          id: `render-${engineRecords.length + 1}`,
          elements: [],
          audio: [],
          animations: [],
        })),
        selectPresentationState: vi.fn(() => undefined),
        selectPresentationChanges: vi.fn(() => undefined),
        selectSectionLineChanges: vi.fn(() => []),
        handleActions: vi.fn(),
      };
      engineRecords.push({ handlePendingEffects, routeEngine });
      return routeEngine;
    });

    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: {
        dispatch: vi.fn(),
      },
    });

    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    });

    const projectData = {
      screen: { width: 1920, height: 1080 },
      story: { scenes: {} },
      resources: {},
    };
    service.initRouteEngine(projectData);
    service.initRouteEngine(projectData);
    routeGraphicsInstance.render.mockClear();

    expect(effectsHandlerOptions[0].getEngine()).toBe(
      engineRecords[0].routeEngine,
    );
    expect(() =>
      engineRecords[0].handlePendingEffects([{ name: "render" }]),
    ).not.toThrow();
    expect(effectsHandlers[0]).not.toHaveBeenCalled();

    effectsHandlerOptions[0].routeGraphics.render({
      id: "stale-render",
      elements: [],
      audio: [],
      animations: [],
    });

    expect(routeGraphicsInstance.render).not.toHaveBeenCalled();
    engineRecords[1].handlePendingEffects([{ name: "render" }]);
    expect(effectsHandlers[1]).toHaveBeenCalledWith([{ name: "render" }]);

    effectsHandlerOptions[1].routeGraphics.render({
      id: "current-render",
      elements: [],
      audio: [],
      animations: [],
    });

    expect(routeGraphicsInstance.render).toHaveBeenCalledWith(
      expect.objectContaining({ id: "current-render" }),
    );
  });

  it("sanitizes invalid interaction sound volumes before direct renders", async () => {
    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: {
        dispatch: vi.fn(),
      },
    });

    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    });

    const payload = {
      id: "render-1",
      elements: [
        {
          id: "button",
          click: {
            sound: "click-sfx",
            soundVolume: Number.NaN,
          },
          hover: {
            sound: "hover-sfx",
            soundVolume: "75",
          },
          rightClick: {
            sound: "right-click-sfx",
            soundVolume: 150,
          },
          children: [
            {
              id: "child-button",
              click: {
                sound: "child-click-sfx",
                soundVolume: "loud",
              },
            },
          ],
        },
        {
          id: "muted-button",
          click: {
            sound: "muted-click-sfx",
            soundVolume: -25,
          },
        },
      ],
      audio: [],
      animations: [],
    };

    service.render(payload);

    expect(routeGraphicsInstance.render).toHaveBeenCalledWith({
      id: "render-1",
      elements: [
        {
          id: "button",
          click: {
            sound: "click-sfx",
          },
          hover: {
            sound: "hover-sfx",
            soundVolume: 75,
          },
          rightClick: {
            sound: "right-click-sfx",
            soundVolume: 100,
          },
          children: [
            {
              id: "child-button",
              click: {
                sound: "child-click-sfx",
              },
            },
          ],
        },
        {
          id: "muted-button",
          click: {
            sound: "muted-click-sfx",
            soundVolume: 0,
          },
        },
      ],
      audio: [],
      animations: [],
    });
    expect(Number.isNaN(payload.elements[0].click.soundVolume)).toBe(true);
    expect(payload.elements[0].hover.soundVolume).toBe("75");
  });

  it("decodes interaction sound assets from render-state elements", async () => {
    const decodedAudioKeys = new Set();
    const hoverBuffer = new ArrayBuffer(8);
    const clickBuffer = new ArrayBuffer(8);
    const revealBuffer = new ArrayBuffer(8);
    const bufferManager = {
      has: vi.fn((key) =>
        ["hover-sfx", "click-sfx", "reveal-sfx"].includes(key),
      ),
      load: vi.fn(async () => {}),
      getBufferMap: vi.fn(() => ({
        "hover-sfx": {
          buffer: hoverBuffer,
          type: "audio/ogg",
        },
        "click-sfx": {
          buffer: clickBuffer,
          type: "audio/mpeg",
        },
        "reveal-sfx": {
          buffer: revealBuffer,
          type: "audio/wav",
        },
      })),
      clear: vi.fn(),
    };
    createAssetBufferManagerMock.mockReturnValue(bufferManager);
    audioAssetApi.getAsset = vi.fn((key) =>
      decodedAudioKeys.has(key) ? { key } : undefined,
    );
    audioAssetApi.load = vi.fn(async (key) => {
      decodedAudioKeys.add(key);
      return { key };
    });

    const renderState = {
      id: "render-1",
      elements: [
        {
          id: "button",
          revealSound: {
            src: "reveal-sfx",
          },
          hover: {
            soundSrc: "hover-sfx",
          },
          children: [
            {
              id: "child-button",
              click: {
                sound: "click-sfx",
              },
            },
          ],
        },
      ],
      audio: [],
      animations: [],
    };
    createRouteEngineMock.mockReturnValue({
      init: vi.fn(),
      selectRenderState: vi.fn(() => renderState),
      selectPresentationState: vi.fn(() => undefined),
      selectPresentationChanges: vi.fn(() => undefined),
      selectSectionLineChanges: vi.fn(() => []),
      handleActions: vi.fn(),
    });

    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: {
        dispatch: vi.fn(),
      },
    });

    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    });
    service.initRouteEngine({
      screen: { width: 1920, height: 1080 },
      story: { scenes: {} },
      resources: {},
    });
    routeGraphicsInstance.render.mockClear();

    expect(service.collectRenderStateAudioKeys(renderState).sort()).toEqual([
      "click-sfx",
      "hover-sfx",
      "reveal-sfx",
    ]);

    service.engineRenderCurrentState();

    await vi.waitFor(() => {
      expect(audioAssetApi.load).toHaveBeenCalledWith("hover-sfx", hoverBuffer);
      expect(audioAssetApi.load).toHaveBeenCalledWith("click-sfx", clickBuffer);
      expect(audioAssetApi.load).toHaveBeenCalledWith(
        "reveal-sfx",
        revealBuffer,
      );
    });
    await vi.waitFor(() => {
      expect(routeGraphicsInstance.render).toHaveBeenCalledTimes(2);
    });
  });

  it("keeps engine-driven follow-up renders muted after renderComplete", async () => {
    let effectsHandlerOptions;
    createEffectsHandlerMock.mockImplementation((options) => {
      effectsHandlerOptions = options;
      return vi.fn();
    });

    const handleActions = vi.fn((actions) => {
      if (actions?.markLineCompleted) {
        effectsHandlerOptions.routeGraphics.render({
          id: "render-2",
          elements: [],
          audio: [
            {
              id: "bgm",
              src: "file-1",
              type: "sound",
              loop: true,
            },
          ],
          animations: [],
        });
      }
    });

    createRouteEngineMock.mockReturnValue({
      init: vi.fn(),
      selectRenderState: vi.fn(() => ({
        id: "render-1",
        elements: [],
        audio: [
          {
            id: "bgm",
            src: "file-1",
            type: "sound",
            loop: true,
          },
        ],
        animations: [],
      })),
      selectPresentationState: vi.fn(() => undefined),
      selectPresentationChanges: vi.fn(() => undefined),
      selectSectionLineChanges: vi.fn(() => []),
      handleActions,
    });

    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: {
        dispatch: vi.fn(),
      },
    });

    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    });

    service.setEngineAudioMuted(true);
    service.initRouteEngine({
      screen: { width: 1920, height: 1080 },
      story: { scenes: {} },
      resources: {},
    });
    routeGraphicsInstance.render.mockClear();

    routeGraphicsInitOptions.eventHandler("renderComplete", {});

    expect(handleActions).toHaveBeenCalledWith({
      markLineCompleted: {},
    });
    expect(routeGraphicsInstance.render).toHaveBeenCalledWith(
      expect.objectContaining({
        audio: [],
      }),
    );
  });

  it("switches scene editor preview renders to manual playback when animations are skipped", async () => {
    createRouteEngineMock.mockReturnValue({
      init: vi.fn(),
      selectRenderState: vi.fn(() => ({
        id: "render-1",
        elements: [
          {
            id: "dialogue",
            type: "text-revealing",
            revealEffect: "typing",
          },
        ],
        audio: [],
        animations: [
          {
            id: "animation-1",
            targetId: "dialogue",
            type: "update",
          },
        ],
      })),
      selectPresentationState: vi.fn(() => undefined),
      selectPresentationChanges: vi.fn(() => undefined),
      selectSectionLineChanges: vi.fn(() => []),
      handleActions: vi.fn(),
    });

    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: {
        dispatch: vi.fn(),
      },
    });

    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    });

    service.initRouteEngine({
      screen: { width: 1920, height: 1080 },
      story: { scenes: {} },
      resources: {},
    });
    routeGraphicsInstance.render.mockClear();

    service.engineRenderCurrentState({
      skipAnimations: true,
    });

    expect(routeGraphicsInstance.setAnimationPlaybackMode).toHaveBeenCalledWith(
      "manual",
    );
    expect(routeGraphicsInstance.render).toHaveBeenCalledWith(
      expect.objectContaining({
        animations: [],
        elements: [
          expect.objectContaining({
            id: "dialogue",
            revealEffect: "none",
          }),
        ],
      }),
    );
  });

  it("can preserve playback mode while skipping render-state animations", async () => {
    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: {
        dispatch: vi.fn(),
      },
    });

    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    });

    service.initRouteEngine({
      screen: { width: 1920, height: 1080 },
      story: { scenes: {} },
      resources: {},
    });
    routeGraphicsInstance.render.mockClear();

    service.engineRenderCurrentState({
      preserveAnimationPlayback: true,
      skipAnimations: true,
    });

    expect(routeGraphicsInstance.setAnimationPlaybackMode).toHaveBeenCalledWith(
      "auto",
    );
    expect(routeGraphicsInstance.render).toHaveBeenCalledWith(
      expect.objectContaining({
        animations: [],
      }),
    );
  });

  it("keeps looping updates active while skipping finite animations", async () => {
    createRouteEngineMock.mockReturnValue({
      init: vi.fn(),
      selectRenderState: vi.fn(() => ({
        id: "render-1",
        elements: [],
        audio: [],
        animations: [
          {
            id: "background-loop",
            targetId: "background",
            type: "update",
            playback: {
              loop: true,
            },
          },
          {
            id: "background-enter",
            targetId: "background",
            type: "update",
          },
        ],
      })),
      selectPresentationState: vi.fn(() => undefined),
      selectPresentationChanges: vi.fn(() => undefined),
      selectSectionLineChanges: vi.fn(() => []),
      handleActions: vi.fn(),
    });

    const { createGraphicsService } = await import(
      "../../src/deps/services/graphicsService.js"
    );
    const service = await createGraphicsService({
      subject: {
        dispatch: vi.fn(),
      },
    });

    await service.init({
      canvas: {
        children: [],
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
      width: 1920,
      height: 1080,
    });

    service.initRouteEngine({
      screen: { width: 1920, height: 1080 },
      story: { scenes: {} },
      resources: {},
    });
    routeGraphicsInstance.render.mockClear();

    service.engineRenderCurrentState({
      skipAnimations: true,
    });

    expect(routeGraphicsInstance.setAnimationPlaybackMode).toHaveBeenCalledWith(
      "auto",
    );
    expect(routeGraphicsInstance.render).toHaveBeenCalledWith(
      expect.objectContaining({
        animations: [
          expect.objectContaining({
            id: "background-loop",
            playback: {
              loop: true,
            },
          }),
        ],
      }),
    );
  });

  describe("when an editor frees the pictures it does not need", () => {
    const addressOf = (key) => `https://files.test/${key}.png`;
    const stateOf = (...keys) => ({
      elements: keys.map((key) => ({ id: `${key}-sprite`, src: key })),
      animations: [],
    });
    // Two pictures of these sizes fit.
    const pictureMemoryLimitBytes = 2 * 100 * 100 * 4;

    const startEditor = async (initOptions = { freeUnusedPictures: true }) => {
      const files = new Map();
      createAssetBufferManagerMock.mockReturnValue({
        has: vi.fn((key) => files.has(key)),
        load: vi.fn(async (assets) => {
          for (const [key, { url, type }] of Object.entries(assets)) {
            files.set(key, { url, type, source: "url" });
          }
        }),
        getBufferMap: vi.fn(() => Object.fromEntries(files)),
        clear: vi.fn(),
      });
      routeGraphicsInstance.loadAssets.mockImplementation(async (assets) => {
        for (const key of Object.keys(assets)) {
          assetsCache.set(key, {
            source: { pixelWidth: 100, pixelHeight: 100 },
          });
        }
      });
      routeGraphicsInstance.unloadAssets.mockImplementation(async (keys) => {
        keys.forEach((key) => assetsCache.delete(key));
        return keys;
      });
      const { createGraphicsService } = await import(
        "../../src/deps/services/graphicsService.js"
      );
      const service = await createGraphicsService({
        subject: { dispatch: vi.fn() },
        pictureMemoryLimitBytes,
      });
      await service.init({
        canvas: { children: [], appendChild: vi.fn(), removeChild: vi.fn() },
        width: 1920,
        height: 1080,
        ...initOptions,
      });
      const load = (...keys) =>
        service.loadAssets(
          Object.fromEntries(
            keys.map((key) => [
              key,
              { url: addressOf(key), type: "image/png" },
            ]),
          ),
        );
      // Another load runs after everything asked for before it.
      const settle = async () => {
        await service.loadAssets({});
        await Promise.resolve();
      };
      // As the editors do: say what is needed, load it, and draw it.
      const show = async (...keys) => {
        service.setNeededAssets({ owner: "editor", fileIds: keys });
        await load(...keys.filter((key) => !service.hasLoadedAsset(key)));
        await service.render(stateOf(...keys));
        routeGraphicsInitOptions.eventHandler("renderComplete", {});
        await settle();
      };
      return { service, load, settle, show };
    };

    afterEach(() => {
      routeGraphicsInstance.unloadAssets.mockReset();
      routeGraphicsInstance.unloadAssets.mockImplementation(
        async (keys) => keys,
      );
      routeGraphicsInstance.loadAssets.mockReset();
      routeGraphicsInstance.loadAssets.mockImplementation(async () => {});
    });

    it("keeps the loaded pictures under the limit however many are shown", async () => {
      const { service, show } = await startEditor();
      try {
        for (let index = 0; index < 12; index += 1) {
          await show(`picture-${index}`);
        }
        expect([...assetsCache.keys()]).toEqual(["picture-10", "picture-11"]);
      } finally {
        await service.destroy();
      }
    });

    it("loads a freed picture again when it is needed again", async () => {
      const { service, show } = await startEditor();
      try {
        await show("picture-1");
        await show("picture-2");
        await show("picture-3");
        expect(service.hasLoadedAsset("picture-1")).toBe(false);
        routeGraphicsInstance.loadAssets.mockClear();

        await show("picture-1");

        expect(routeGraphicsInstance.loadAssets).toHaveBeenCalledWith({
          "picture-1": {
            url: addressOf("picture-1"),
            type: "image/png",
            source: "url",
          },
        });
        expect(service.hasLoadedAsset("picture-1")).toBe(true);
      } finally {
        await service.destroy();
      }
    });

    it("keeps a picture asked for again while others load", async () => {
      const { service, load, settle, show } = await startEditor();
      try {
        await show("picture-1", "shared");
        const loading = load("picture-2", "picture-3");
        service.setNeededAssets({
          owner: "next scene",
          fileIds: ["shared", "picture-2", "picture-3"],
        });
        service.setNeededAssets({ owner: "editor", fileIds: [] });
        await service.render(stateOf("shared"));
        routeGraphicsInitOptions.eventHandler("renderComplete", {});
        await loading;
        await settle();
        expect([...assetsCache.keys()].sort()).toEqual([
          "picture-2",
          "picture-3",
          "shared",
        ]);
      } finally {
        await service.destroy();
      }
    });

    it("keeps the picture a running transition leaves until it is over", async () => {
      const { service, load, settle } = await startEditor();
      try {
        await load("picture-1");
        await service.render(stateOf("picture-1"));
        routeGraphicsInitOptions.eventHandler("renderComplete", {});
        service.setNeededAssets({
          owner: "editor",
          fileIds: ["picture-2", "picture-3"],
        });
        await load("picture-2", "picture-3");
        await service.render(stateOf("picture-2"));
        routeGraphicsInitOptions.eventHandler("renderComplete", {
          aborted: true,
        });
        await settle();
        expect(service.hasLoadedAsset("picture-1")).toBe(true);

        routeGraphicsInitOptions.eventHandler("renderComplete", {});
        await settle();
        expect(service.hasLoadedAsset("picture-1")).toBe(false);
      } finally {
        await service.destroy();
      }
    });

    it("does not load the freed pictures anew after a lost graphics context", async () => {
      const { service, show } = await startEditor();
      try {
        await show("picture-1");
        await show("picture-2");
        await show("picture-3");
        routeGraphicsInstance.loadAssets.mockClear();

        routeGraphicsInitOptions.eventHandler("rendererContextRestored", {});

        await vi.waitFor(() =>
          expect(routeGraphicsInstance.loadAssets).toHaveBeenCalledOnce(),
        );
        expect(
          Object.keys(routeGraphicsInstance.loadAssets.mock.calls[0][0]),
        ).toEqual(["picture-2", "picture-3"]);
      } finally {
        await service.destroy();
      }
    });

    const blobAsset = () => ({
      url: URL.createObjectURL(
        new Blob([new Uint8Array(4)], { type: "image/png" }),
      ),
      type: "image/png",
    });
    // As the editors do when a group fails: each file on its own.
    const loadEach = (service, assets) =>
      Promise.allSettled(
        Object.entries(assets).map(([key, asset]) =>
          service.loadAssets({ [key]: asset }),
        ),
      );

    it("frees what was loaded behind a freeing that already waited", async () => {
      const { service, load, settle } = await startEditor();
      const finishLoads = [];
      routeGraphicsInstance.loadAssets.mockImplementation(
        (assets) =>
          new Promise((resolve) =>
            finishLoads.push(() => {
              for (const key of Object.keys(assets)) {
                assetsCache.set(key, {
                  source: { pixelWidth: 100, pixelHeight: 100 },
                });
              }
              resolve();
            }),
          ),
      );
      try {
        const keys = [1, 2, 3, 4, 5, 6].map((index) => `picture-${index}`);
        const loads = keys.map((key) => load(key));
        service.setNeededAssets({ owner: "editor", fileIds: ["picture-6"] });
        for (const index of keys.keys()) {
          await vi.waitFor(() => expect(finishLoads).toHaveLength(index + 1));
          finishLoads[index]();
        }
        await Promise.all(loads);
        await vi.waitFor(() =>
          expect([...assetsCache.keys()]).toEqual(["picture-5", "picture-6"]),
        );
        await settle();
      } finally {
        await service.destroy();
      }
    });

    it.each(["check", "decode"])(
      "retries and names only the picture that fails to %s",
      async (step) => {
        const { validateImageTextureSource } = await import(
          "../../src/deps/clients/web/imageTexture.js"
        );
        const { service } = await startEditor();
        const fetchSpy = vi.spyOn(globalThis, "fetch");
        const keys = ["picture-1", "damaged", "picture-2"];
        const assets = Object.fromEntries(
          keys.map((key) => [key, blobAsset()]),
        );
        const damagedUrl = assets.damaged.url;
        const decodeError = new Error("The source image cannot be decoded.");
        if (step === "check") {
          validateImageTextureSource.mockImplementation(async ({ url }) => {
            if (url === damagedUrl) throw decodeError;
          });
        } else {
          routeGraphicsInstance.loadAssets.mockImplementation(
            async (sources) => {
              for (const key of Object.keys(sources)) {
                if (key !== "damaged") {
                  assetsCache.set(key, {
                    source: { pixelWidth: 100, pixelHeight: 100 },
                  });
                }
              }
              if (sources.damaged) throw decodeError;
            },
          );
        }
        try {
          service.setNeededAssets({ owner: "editor", fileIds: keys });
          await expect(service.loadAssets(assets)).rejects.toThrow();
          expect(keys.map((key) => service.hasLoadedAsset(key))).toEqual([
            true,
            false,
            true,
          ]);
          fetchSpy.mockClear();
          validateImageTextureSource.mockClear();
          routeGraphicsInstance.loadAssets.mockClear();

          const retries = await loadEach(service, assets);

          expect(retries.map(({ status }) => status)).toEqual([
            "fulfilled",
            "rejected",
            "fulfilled",
          ]);
          const readAgain = [
            ...fetchSpy.mock.calls.map(([url]) => url),
            ...validateImageTextureSource.mock.calls.map(([{ url }]) => url),
          ];
          expect(readAgain).toEqual([damagedUrl]);
          expect(routeGraphicsInstance.loadAssets).not.toHaveBeenCalled();
        } finally {
          validateImageTextureSource.mockImplementation(async () => {});
          fetchSpy.mockRestore();
          await service.destroy();
        }
      },
    );

    it("checks a picture once, however often it is freed and loaded again", async () => {
      const { validateImageTextureSource } = await import(
        "../../src/deps/clients/web/imageTexture.js"
      );
      const { service, show } = await startEditor();
      try {
        validateImageTextureSource.mockClear();
        for (const index of [1, 2, 3, 1, 2, 3]) {
          await show(`picture-${index}`);
        }
        expect(
          validateImageTextureSource.mock.calls.map(([{ url }]) => url),
        ).toEqual([1, 2, 3].map((index) => addressOf(`picture-${index}`)));
      } finally {
        await service.destroy();
      }
    });

    it("skips a picture that was replaced before its turn, when asked to", async () => {
      const revokeObjectUrl = vi.spyOn(URL, "revokeObjectURL");
      const { service, load } = await startEditor();
      try {
        const loading = load("picture-1");
        const replaced = blobAsset();
        const pick = (key, asset) => {
          service.setNeededAssets({ owner: "editor", fileIds: [key] });
          return service.loadAssets(
            { [key]: asset },
            { onlyWhileNeeded: true },
          );
        };
        const picks = [
          pick("replaced", replaced),
          pick("picture-2", {
            url: addressOf("picture-2"),
            type: "image/png",
          }),
        ];
        await Promise.all([loading, ...picks]);

        expect(
          routeGraphicsInstance.loadAssets.mock.calls.flatMap(([assets]) =>
            Object.keys(assets),
          ),
        ).toEqual(["picture-1", "picture-2"]);
        expect(service.hasLoadedAsset("replaced")).toBe(false);
        expect(revokeObjectUrl).toHaveBeenCalledWith(replaced.url);
      } finally {
        await service.destroy();
        revokeObjectUrl.mockRestore();
      }
    });

    it("hands back the file of a picture it freed", async () => {
      const { service, settle, show } = await startEditor();
      try {
        await service.loadAssets({ "picture-1": blobAsset() });
        expect(service.getFreedAssetSource("picture-1")).toBeUndefined();
        await show("picture-2");
        await show("picture-3");
        expect(service.hasLoadedAsset("picture-1")).toBe(false);

        const source = service.getFreedAssetSource("picture-1");
        expect(source).toEqual({
          buffer: expect.any(ArrayBuffer),
          type: "image/png",
        });
        service.setNeededAssets({ owner: "editor", fileIds: ["picture-1"] });
        await service.loadAssets({ "picture-1": source });
        expect(service.hasLoadedAsset("picture-1")).toBe(true);

        // One that was loaded from an address has no bytes to hand back.
        await settle();
        expect(service.hasLoadedAsset("picture-2")).toBe(false);
        expect(service.getFreedAssetSource("picture-2")).toBeUndefined();
      } finally {
        await service.destroy();
      }
    });

    it("keeps the bytes of a blob picture out of the buffer manager", async () => {
      const revokeObjectUrl = vi.spyOn(URL, "revokeObjectURL");
      const { service, settle, show } = await startEditor();
      try {
        const loadBlob = () =>
          service.loadAssets({
            "picture-1": {
              url: URL.createObjectURL(
                new Blob([new Uint8Array(4)], { type: "image/png" }),
              ),
              type: "image/png",
            },
          });
        await loadBlob();
        await show("picture-2");
        await show("picture-3");
        await settle();
        expect(service.hasLoadedAsset("picture-1")).toBe(false);

        await loadBlob();

        expect(routeGraphicsInstance.loadAssets).toHaveBeenLastCalledWith({
          "picture-1": { buffer: expect.any(ArrayBuffer), type: "image/png" },
        });
        expect(
          createAssetBufferManagerMock.mock.results[0].value.load.mock.calls.flatMap(
            ([assets]) => Object.keys(assets),
          ),
        ).toEqual(["picture-2", "picture-3"]);
        expect(revokeObjectUrl).toHaveBeenCalledTimes(2);
      } finally {
        await service.destroy();
        revokeObjectUrl.mockRestore();
      }
    });

    it("keeps everything for an owner that did not ask for it", async () => {
      const { service, show } = await startEditor({});
      try {
        await show("picture-1");
        await show("picture-2");
        await show("picture-3");
        await show("picture-4");
        expect(routeGraphicsInstance.unloadAssets).not.toHaveBeenCalled();
        expect(assetsCache.size).toBe(4);
      } finally {
        await service.destroy();
      }
    });
  });

  describe("when a lost graphics context comes back", () => {
    const backgroundUrl = "https://files.test/background-1.png";
    const pictureSources = {
      "background-1": { url: backgroundUrl, type: "image/png", source: "url" },
      "sprite-1": {
        buffer: new ArrayBuffer(4),
        type: "image/webp",
        source: "buffer",
      },
      "theme-1": {
        buffer: new ArrayBuffer(4),
        type: "audio/mpeg",
        source: "buffer",
      },
    };
    const lineOne = {
      id: "line-1",
      elements: [{ id: "background", type: "sprite", src: "background-1" }],
      animations: [{ id: "fade-in" }],
      audio: [{ id: "music", src: "theme-1" }],
    };
    const lineTwo = {
      id: "line-2",
      elements: [{ id: "character", type: "sprite", src: "sprite-1" }],
      animations: [],
      audio: [],
    };
    // A line with dialogue text that types itself out.
    const createDialogueLine = (text) => ({
      id: `line-${text}`,
      elements: [
        { id: "background", type: "sprite", src: "background-1" },
        {
          id: "dialogue-box",
          type: "container",
          children: [
            {
              id: "dialogue-text",
              type: "text-revealing",
              speed: 50,
              content: [{ text }],
            },
          ],
        },
      ],
      animations: [],
      audio: [],
    });
    // The same line with its text drawn whole from the start.
    const createShownDialogueLine = (text) => {
      const line = createDialogueLine(text);
      line.elements[1].children[0].initialRevealedCharacters =
        SHOWN_TEXT_REVEAL_CHARACTERS;
      return line;
    };

    // A service that has loaded two pictures and a sound, with its calls to
    // Route Graphics recorded in order.
    const startService = async (options = {}, initOptions = {}) => {
      audioAssetApi.getAsset = vi.fn((key) =>
        key === "theme-1" ? {} : undefined,
      );
      createAssetBufferManagerMock.mockReturnValue({
        has: vi.fn(() => false),
        load: vi.fn(async () => {}),
        getBufferMap: vi.fn(() => pictureSources),
        clear: vi.fn(),
      });
      const { createGraphicsService } = await import(
        "../../src/deps/services/graphicsService.js"
      );
      const service = await createGraphicsService({
        subject: { dispatch: vi.fn() },
        ...options,
      });
      await service.init({
        canvas: { children: [], appendChild: vi.fn(), removeChild: vi.fn() },
        width: 1920,
        height: 1080,
        ...initOptions,
      });
      await service.loadAssets({
        "background-1": { url: backgroundUrl, type: "image/png" },
        "sprite-1": { url: "https://files.test/sprite-1", type: "image/webp" },
        "theme-1": { url: "https://files.test/theme-1", type: "audio/mpeg" },
      });

      const calls = [];
      routeGraphicsInstance.render.mockImplementation((renderState) => {
        calls.push(["render", renderState]);
      });
      routeGraphicsInstance.unloadAssets.mockImplementation(async (keys) => {
        calls.push(["unload", keys]);
        return keys;
      });
      routeGraphicsInstance.loadAssets.mockImplementation(async (assets) => {
        calls.push(["load", assets]);
      });
      return { service, calls };
    };
    const restoreContext = () =>
      routeGraphicsInitOptions.eventHandler("rendererContextRestored", {});
    // Holds the pictures back until the returned function is called.
    const holdPictureLoads = (calls) => {
      let release;
      const held = new Promise((resolve) => {
        release = resolve;
      });
      routeGraphicsInstance.loadAssets.mockImplementation(async (assets) => {
        calls.push(["load", assets]);
        await held;
      });
      return release;
    };
    const countCalls = (calls, name) =>
      calls.filter(([callName]) => callName === name).length;

    afterEach(() => {
      routeGraphicsInstance.render.mockReset();
      routeGraphicsInstance.unloadAssets.mockReset();
      routeGraphicsInstance.unloadAssets.mockImplementation(
        async (keys) => keys,
      );
      routeGraphicsInstance.loadAssets.mockReset();
      routeGraphicsInstance.loadAssets.mockImplementation(async () => {});
    });

    it("loads the pictures again and draws the last state from an empty stage", async () => {
      const { service, calls } = await startService();
      try {
        await service.render(lineOne);
        calls.length = 0;

        restoreContext();

        await vi.waitFor(() => expect(calls).toHaveLength(4));
        expect(calls).toEqual([
          // The sound keeps playing while the stage is empty.
          ["render", { ...lineOne, elements: [], animations: [] }],
          ["unload", ["background-1", "sprite-1"]],
          [
            "load",
            {
              "background-1": pictureSources["background-1"],
              "sprite-1": pictureSources["sprite-1"],
            },
          ],
          ["render", lineOne],
        ]);
      } finally {
        await service.destroy();
      }
    });

    it("loads again a picture that came as a data URL", async () => {
      const { service, calls } = await startService();
      try {
        await service.loadAssets({
          "thumb-1": { url: "data:image/jpeg;base64,AA==", type: "image/jpeg" },
        });
        calls.length = 0;

        restoreContext();

        await vi.waitFor(() => expect(countCalls(calls, "load")).toBe(1));
        expect(calls).toEqual([
          ["unload", ["background-1", "sprite-1", "thumb-1"]],
          [
            "load",
            {
              "background-1": pictureSources["background-1"],
              "sprite-1": pictureSources["sprite-1"],
              "thumb-1": {
                buffer: expect.any(ArrayBuffer),
                type: "image/jpeg",
              },
            },
          ],
        ]);
      } finally {
        await service.destroy();
      }
    });

    it("keeps the states asked for meanwhile and draws only the last one", async () => {
      const { service, calls } = await startService();
      try {
        await service.render(lineOne);
        const releasePictures = holdPictureLoads(calls);
        restoreContext();
        await vi.waitFor(() => expect(countCalls(calls, "load")).toBe(1));
        calls.length = 0;

        service.render(lineOne);
        const drawn = service.render(lineTwo);
        expect(calls).toEqual([]);

        releasePictures();
        await drawn;
        expect(calls).toEqual([["render", lineTwo]]);
      } finally {
        await service.destroy();
      }
    });

    it("draws an engine state asked for meanwhile once the pictures are back", async () => {
      let effectsHandlerOptions;
      createEffectsHandlerMock.mockImplementation((options) => {
        effectsHandlerOptions = options;
        return vi.fn();
      });
      const { service, calls } = await startService();
      try {
        service.initRouteEngine({
          screen: { width: 1920, height: 1080 },
          story: { scenes: {} },
          resources: {},
        });
        effectsHandlerOptions.routeGraphics.render(lineOne);
        const releasePictures = holdPictureLoads(calls);
        restoreContext();
        await vi.waitFor(() => expect(countCalls(calls, "load")).toBe(1));
        calls.length = 0;

        effectsHandlerOptions.routeGraphics.render(lineTwo);
        expect(calls).toEqual([]);

        releasePictures();
        await vi.waitFor(() => expect(calls).toHaveLength(1));
        expect(calls[0]).toEqual(["render", expect.objectContaining(lineTwo)]);
      } finally {
        createEffectsHandlerMock.mockImplementation(() => vi.fn());
        await service.destroy();
      }
    });

    it("does not take the empty stage for the line having finished", async () => {
      const handleActions = vi.fn();
      createRouteEngineMock.mockReturnValue({
        init: vi.fn(),
        selectRenderState: vi.fn(() => lineOne),
        selectPresentationState: vi.fn(() => undefined),
        selectPresentationChanges: vi.fn(() => undefined),
        selectSectionLineChanges: vi.fn(() => []),
        handleActions,
      });
      const { service, calls } = await startService();
      try {
        service.initRouteEngine({
          screen: { width: 1920, height: 1080 },
          story: { scenes: {} },
          resources: {},
        });
        service.engineRenderCurrentState();
        const releasePictures = holdPictureLoads(calls);
        restoreContext();
        await vi.waitFor(() => expect(countCalls(calls, "load")).toBe(1));

        routeGraphicsInitOptions.eventHandler("renderComplete", {});
        expect(handleActions).not.toHaveBeenCalled();

        calls.length = 0;
        releasePictures();
        await vi.waitFor(() => expect(calls).toHaveLength(1));
        routeGraphicsInitOptions.eventHandler("renderComplete", {});
        expect(handleActions).toHaveBeenCalledWith({ markLineCompleted: {} });
      } finally {
        await service.destroy();
      }
    });

    it("draws a dialogue line that was on the stage whole, not typed out again", async () => {
      const { service, calls } = await startService();
      try {
        await service.render(createDialogueLine("Hello there."));
        calls.length = 0;

        restoreContext();

        await vi.waitFor(() => expect(calls).toHaveLength(4));
        expect(calls[3]).toEqual([
          "render",
          createShownDialogueLine("Hello there."),
        ]);
      } finally {
        await service.destroy();
      }
    });

    it("keeps the line whole while later states draw it unchanged, and types out the next line", async () => {
      const { service, calls } = await startService();
      try {
        await service.render(createDialogueLine("Hello there."));
        restoreContext();
        await vi.waitFor(() => expect(countCalls(calls, "render")).toBe(3));
        calls.length = 0;

        await service.render(createDialogueLine("Hello there."));
        await service.render(createDialogueLine("The next line."));
        await service.render(createDialogueLine("Hello there."));

        expect(calls).toEqual([
          ["render", createShownDialogueLine("Hello there.")],
          ["render", createDialogueLine("The next line.")],
          ["render", createDialogueLine("Hello there.")],
        ]);
      } finally {
        await service.destroy();
      }
    });

    it("keeps the line whole when a later state only moves it to another layer, and types it out when its text style changes", async () => {
      const { service, calls } = await startService();
      try {
        await service.render(createDialogueLine("Hello there."));
        restoreContext();
        await vi.waitFor(() => expect(countCalls(calls, "render")).toBe(3));
        calls.length = 0;

        const raised = createDialogueLine("Hello there.");
        raised.elements[1].children[0].zIndex = 4;
        const raisedShown = createShownDialogueLine("Hello there.");
        raisedShown.elements[1].children[0].zIndex = 4;
        await service.render(raised);
        const restyled = createDialogueLine("Hello there.");
        restyled.elements[1].children[0].textStyle = { fontSize: 40 };
        await service.render(restyled);

        expect(calls).toEqual([
          ["render", raisedShown],
          ["render", restyled],
        ]);
      } finally {
        await service.destroy();
      }
    });

    it("types out a line asked for while the pictures load", async () => {
      const { service, calls } = await startService();
      try {
        await service.render(createDialogueLine("Hello there."));
        const releasePictures = holdPictureLoads(calls);
        restoreContext();
        await vi.waitFor(() => expect(countCalls(calls, "load")).toBe(1));
        calls.length = 0;

        const drawn = service.render(createDialogueLine("The next line."));
        releasePictures();
        await drawn;

        expect(calls).toEqual([
          ["render", createDialogueLine("The next line.")],
        ]);
      } finally {
        await service.destroy();
      }
    });

    it("loads the pictures once more when the context is lost again meanwhile", async () => {
      const { service, calls } = await startService();
      try {
        await service.render(lineOne);
        calls.length = 0;
        const releasePictures = holdPictureLoads(calls);
        restoreContext();
        await vi.waitFor(() => expect(countCalls(calls, "load")).toBe(1));

        restoreContext();
        releasePictures();

        await vi.waitFor(() =>
          expect(calls.at(-1)).toEqual(["render", lineOne]),
        );
        expect(calls.map(([name]) => name)).toEqual([
          "render",
          "unload",
          "load",
          "render",
          "unload",
          "load",
          "render",
        ]);
        // Only the last of them draws the state itself.
        expect(calls.filter(([, value]) => value === lineOne)).toHaveLength(1);
      } finally {
        await service.destroy();
      }
    });

    it("waits for a load that is running, and holds back one asked for later", async () => {
      const { service, calls } = await startService();
      try {
        calls.length = 0;
        const releasePictures = holdPictureLoads(calls);
        const runningLoad = service.loadAssets({
          "sprite-2": { url: "data:image/png;base64,AA==", type: "image/png" },
        });
        await vi.waitFor(() => expect(countCalls(calls, "load")).toBe(1));

        restoreContext();
        const laterLoad = service.loadAssets({
          "sprite-3": { url: "data:image/png;base64,AA==", type: "image/png" },
        });
        await Promise.resolve();
        expect(calls.map(([name]) => name)).toEqual(["load"]);

        releasePictures();
        await Promise.all([runningLoad, laterLoad]);
        expect(
          calls.map(([name, value]) =>
            name === "load" ? Object.keys(value) : name,
          ),
        ).toEqual([
          ["sprite-2"],
          "unload",
          ["background-1", "sprite-1", "sprite-2"],
          ["sprite-3"],
        ]);
      } finally {
        await service.destroy();
      }
    });

    it("tells the owner when the pictures cannot be loaded again, and draws again afterwards", async () => {
      const onRenderError = vi.fn();
      const { service, calls } = await startService({ onRenderError });
      try {
        await service.render(lineOne);
        const failure = new Error("Could not load asset");
        routeGraphicsInstance.loadAssets.mockImplementation(async () => {
          throw failure;
        });

        restoreContext();

        await vi.waitFor(() =>
          expect(onRenderError).toHaveBeenCalledWith(failure),
        );
        calls.length = 0;
        await service.render(lineTwo);
        expect(calls).toEqual([["render", lineTwo]]);
      } finally {
        await service.destroy();
      }
    });

    describe("and when a frame fails on a released picture", () => {
      const releasedPictureError = () => {
        const error = new TypeError(
          `null is not an object (evaluating 'e.naturalWidth') [Route Graphics: released texture on "background"]`,
        );
        error.releasedTextureLabels = ["background"];
        return error;
      };
      // Draws like Route Graphics, but fails the given number of states that
      // draw anything.
      const failDrawing = (calls, failures) => {
        let failuresLeft = failures;
        routeGraphicsInstance.render.mockImplementation((renderState) => {
          calls.push(["render", renderState]);
          if (renderState.elements.length > 0 && failuresLeft > 0) {
            failuresLeft -= 1;
            throw releasedPictureError();
          }
        });
      };
      const emptyLineOne = { ...lineOne, elements: [], animations: [] };
      const loadedPictures = {
        "background-1": pictureSources["background-1"],
        "sprite-1": pictureSources["sprite-1"],
      };

      it("empties the stage, loads the pictures again and draws the state again", async () => {
        const onRenderError = vi.fn();
        const { service, calls } = await startService({ onRenderError });
        try {
          failDrawing(calls, 1);

          const drawn = service.render(lineOne);

          // Emptied in the same turn, before another frame draws the stage.
          expect(calls).toEqual([
            ["render", lineOne],
            ["render", emptyLineOne],
          ]);
          await drawn;
          expect(calls.slice(2)).toEqual([
            ["render", emptyLineOne],
            ["unload", ["background-1", "sprite-1"]],
            ["load", loadedPictures],
            ["render", lineOne],
          ]);
          expect(onRenderError).not.toHaveBeenCalled();
        } finally {
          await service.destroy();
        }
      });

      it("does not take the emptied stage for the line having finished", async () => {
        // Route Graphics reports a stage with nothing to animate as complete
        // within render. The engine then marks the line completed and draws
        // the line again, which here still names the released picture.
        let effectsHandlerOptions;
        createEffectsHandlerMock.mockImplementation((options) => {
          effectsHandlerOptions = options;
          return vi.fn();
        });
        const handleActions = vi.fn((actions) => {
          if (actions?.markLineCompleted) {
            effectsHandlerOptions.routeGraphics.render(lineOne);
          }
        });
        createRouteEngineMock.mockReturnValue({
          init: vi.fn(),
          selectRenderState: vi.fn(() => lineOne),
          selectPresentationState: vi.fn(() => undefined),
          selectPresentationChanges: vi.fn(() => undefined),
          selectSectionLineChanges: vi.fn(() => []),
          handleActions,
        });
        const onPlaybackError = vi.fn();
        const { service, calls } = await startService({}, { onPlaybackError });
        try {
          service.initRouteEngine({
            screen: { width: 1920, height: 1080 },
            story: { scenes: {} },
            resources: {},
          });
          let picturesReleased = true;
          routeGraphicsInstance.render.mockImplementation((renderState) => {
            calls.push(["render", renderState]);
            if (renderState.elements.length === 0) {
              routeGraphicsInitOptions.eventHandler("renderComplete", {});
              return;
            }
            if (picturesReleased) {
              throw releasedPictureError();
            }
          });
          routeGraphicsInstance.loadAssets.mockImplementation(
            async (assets) => {
              calls.push(["load", assets]);
              picturesReleased = false;
            },
          );
          calls.length = 0;

          service.engineRenderCurrentState();

          await vi.waitFor(() =>
            expect(calls.at(-1)).toEqual([
              "render",
              expect.objectContaining({
                id: "line-1",
                elements: lineOne.elements,
              }),
            ]),
          );
          await new Promise((resolve) => setTimeout(resolve, 0));
          expect(onPlaybackError).not.toHaveBeenCalled();
          expect(handleActions).not.toHaveBeenCalled();
          expect(countCalls(calls, "load")).toBe(1);
        } finally {
          createEffectsHandlerMock.mockImplementation(() => vi.fn());
          await service.destroy();
        }
      });

      it("tells the owner when the state still fails after the pictures were loaded again", async () => {
        const onRenderError = vi.fn();
        const { service, calls } = await startService({ onRenderError });
        try {
          failDrawing(calls, Infinity);

          await service.render(lineOne);

          expect(countCalls(calls, "load")).toBe(1);
          expect(onRenderError).toHaveBeenCalledTimes(1);
          expect(onRenderError.mock.calls[0][0].releasedTextureLabels).toEqual([
            "background",
          ]);
        } finally {
          await service.destroy();
        }
      });

      it("throws a state that fails again to its caller, without loading again", async () => {
        const { service, calls } = await startService({
          onRenderError: vi.fn(),
        });
        try {
          failDrawing(calls, Infinity);
          await service.render(lineOne);
          calls.length = 0;

          expect(() => service.render(lineTwo)).toThrow("released texture");
          expect(calls).toEqual([["render", lineTwo]]);
        } finally {
          await service.destroy();
        }
      });

      it("loads the pictures again for a later failure once a state was drawn", async () => {
        const { service, calls } = await startService({
          onRenderError: vi.fn(),
        });
        try {
          failDrawing(calls, 1);
          await service.render(lineOne);
          failDrawing(calls, 1);

          await service.render(lineTwo);

          expect(countCalls(calls, "load")).toBe(2);
          expect(calls.at(-1)).toEqual(["render", lineTwo]);
        } finally {
          await service.destroy();
        }
      });

      it("draws whole a line that was on the stage before the frame failed, and types out a new one", async () => {
        const { service, calls } = await startService();
        try {
          await service.render(createDialogueLine("Hello there."));
          const withCharacter = createDialogueLine("Hello there.");
          withCharacter.elements.push({
            id: "character",
            type: "sprite",
            src: "sprite-1",
          });
          const withCharacterShown = createShownDialogueLine("Hello there.");
          withCharacterShown.elements.push(withCharacter.elements[2]);
          calls.length = 0;
          failDrawing(calls, 1);

          await service.render(withCharacter);
          expect(calls.at(-1)).toEqual(["render", withCharacterShown]);

          calls.length = 0;
          failDrawing(calls, 1);
          await service.render(createDialogueLine("The next line."));
          expect(calls.at(-1)).toEqual([
            "render",
            createDialogueLine("The next line."),
          ]);
        } finally {
          await service.destroy();
        }
      });

      it("draws a state asked for while the pictures load instead of the failed one", async () => {
        const { service, calls } = await startService();
        try {
          failDrawing(calls, 1);
          const release = holdPictureLoads(calls);
          const drawn = service.render(lineOne);
          await vi.waitFor(() => expect(countCalls(calls, "load")).toBe(1));

          service.render(lineTwo);
          release();
          await drawn;

          expect(calls.at(-1)).toEqual(["render", lineTwo]);
          expect(
            calls.filter(
              ([name, state]) => name === "render" && state === lineOne,
            ),
          ).toHaveLength(1);
        } finally {
          await service.destroy();
        }
      });

      it("throws any other failure to its caller and loads nothing again", async () => {
        const { service, calls } = await startService();
        try {
          routeGraphicsInstance.render.mockImplementation((renderState) => {
            calls.push(["render", renderState]);
            throw new Error("Shader failed to compile");
          });

          expect(() => service.render(lineOne)).toThrow(
            "Shader failed to compile",
          );
          await new Promise((resolve) => setTimeout(resolve, 0));
          expect(calls).toEqual([["render", lineOne]]);
        } finally {
          routeGraphicsInstance.render.mockReset();
          await service.destroy();
        }
      });
    });

    it("leaves graphics that were shut down alone", async () => {
      const { service, calls } = await startService();
      await service.render(lineOne);
      const leavingOwnerEvents = routeGraphicsInitOptions.eventHandler;
      await service.destroy();
      calls.length = 0;

      leavingOwnerEvents("rendererContextRestored", {});
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(calls).toEqual([]);
    });
  });
});
