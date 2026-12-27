import { fileTypeFromBuffer } from "file-type";
import { getCurrentWindow } from "@tauri-apps/api/window";
import createRouteEngine, {
  createEffectsHandler,
  createIndexedDbPersistence,
} from "route-engine-js";
import { Ticker } from "pixi.js";

import createRouteGraphics, { configureAudioRuntime } from "route-graphics";
import { prepareRenderStateAudioChannelsForGraphics } from "../src/internal/audioRenderState.js";
import {
  extractFileIdsForValue,
  prepareRenderStateKeyboardForGraphics,
} from "../src/internal/project/layout.js";
import {
  createRuntimeEventContext,
  getRuntimeEventActions,
  loadGraphicsEnginePlugins,
  preloadRuntimeSaveSlotImages,
  prepareRuntimeInteractionExecution,
} from "../src/internal/runtime/graphicsEngineRuntime.js";
import { resolveBundleAssetMimeType } from "../src/internal/bundleRuntimeAssets.js";
import { createBundleRangeReader as createPackageBinRangeReader } from "../src/deps/services/shared/projectExportService.js";
import { installPlayerAudioUnlock } from "./playerAudioUnlock.js";
import { waitForPlayerStart } from "./playerStartGate.js";
import { updatePlayerLoadingProgress } from "./playerLoadingProgress.js";
import { createPlayerStartupEffects } from "./playerStartupEffects.js";
import { createPlayerRenderQueue } from "./playerRenderQueue.js";
import {
  createPlayerPackageFetch,
  isPackageConnectionError,
} from "./playerPackageFetch.js";
import { createPlayerBrowserPersistence } from "./playerBrowserPersistence.js";
import { getPlayerMessages } from "./playerMessages.js";
import {
  createAssetKindLookup,
  createAssetSizeLookup,
  createLineAssetScanner,
  createLookaheadRunner,
  createPlayerAssetLookahead,
  createSceneStartIndex,
  createSectionLineIndex,
  createStoryPosition,
  watchLineEntries,
} from "./playerAssetLookahead.js";
import { createPlayerAssetPreloader } from "./playerAssetPreloader.js";
import {
  createBundleAssetLoader,
  createRuntimeError,
} from "./playerBundleAssetLoader.js";

const hostAudioRuntime = globalThis.__ROUTEVN_PLAYER_HOST__?.audioRuntime;
if (hostAudioRuntime) configureAudioRuntime(hostAudioRuntime);

// A native player has its package and its save database on the device. Only a
// web export depends on a connection and on the browser's storage.
const createHostPersistence =
  globalThis.__ROUTEVN_PLAYER_HOST__?.createPersistence;
const isNativePlayer = typeof createHostPersistence === "function";

const MAX_DIAGNOSTIC_EVENTS = 24;
const MAX_DIAGNOSTIC_TEXT_LENGTH = 12_000;
const diagnosticEvents = [];

const truncateDiagnosticText = (value) => {
  if (value.length <= MAX_DIAGNOSTIC_TEXT_LENGTH) {
    return value;
  }

  return `${value.slice(0, MAX_DIAGNOSTIC_TEXT_LENGTH)}\n... truncated ...`;
};

const stringifyDiagnosticValue = (value) => {
  if (value === undefined) {
    return "";
  }

  if (typeof value === "string") {
    return value;
  }

  if (value instanceof Error) {
    return formatErrorForDiagnostics(value);
  }

  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
};

const formatErrorForDiagnostics = (error) => {
  if (!error) {
    return "";
  }

  if (typeof error === "string") {
    return error;
  }

  const lines = [];
  const name = typeof error.name === "string" ? error.name : "";
  const message =
    typeof error.message === "string" && error.message.length > 0
      ? error.message
      : String(error);

  lines.push(name && name !== "Error" ? `${name}: ${message}` : message);

  if (error.details !== undefined) {
    lines.push(`Details: ${stringifyDiagnosticValue(error.details)}`);
  }

  if (error.stack) {
    lines.push(`Stack: ${error.stack}`);
  }

  if (error.cause) {
    lines.push(`Cause: ${formatErrorForDiagnostics(error.cause)}`);
  }

  return lines.filter(Boolean).join("\n");
};

const recordDiagnosticStep = (message, details) => {
  const entry = {
    time: new Date().toISOString(),
    message,
    details,
  };
  diagnosticEvents.push(entry);
  if (diagnosticEvents.length > MAX_DIAGNOSTIC_EVENTS) {
    diagnosticEvents.shift();
  }
};

document.addEventListener(
  "contextmenu",
  (event) => {
    event.preventDefault();
  },
  { capture: true },
);

const formatDiagnosticEvents = () =>
  diagnosticEvents
    .map((event) => {
      const details = stringifyDiagnosticValue(event.details);
      return details
        ? `[${event.time}] ${event.message}\n${details}`
        : `[${event.time}] ${event.message}`;
    })
    .join("\n\n");

const getBundleProjectTitle = (bundleMetadata) => {
  const title = bundleMetadata?.project?.title?.trim?.();
  if (title) {
    return title;
  }

  const name = bundleMetadata?.project?.name?.trim?.();
  if (name) {
    return name;
  }

  return "";
};

const hasTauriCurrentWindow = () =>
  !!globalThis.window?.__TAURI_INTERNALS__?.metadata?.currentWindow;

const setNativeWindowTitle = async (title) => {
  if (!hasTauriCurrentWindow()) {
    return false;
  }

  try {
    await getCurrentWindow().setTitle(title);
    recordDiagnosticStep("Set native window title", { title });
    return true;
  } catch (error) {
    console.warn("Failed to set native window title.", error);
    recordDiagnosticStep("Failed to set native window title", {
      title,
      error: formatErrorForDiagnostics(error),
    });
    return false;
  }
};

const setBundleDocumentTitle = async (bundleMetadata) => {
  const title = getBundleProjectTitle(bundleMetadata);
  if (!title) {
    return false;
  }

  document.title = title;
  return setNativeWindowTitle(title);
};

let playerHostReadyNotified = false;

const showNativeWindow = async ({ reason } = {}) => {
  if (!playerHostReadyNotified) {
    playerHostReadyNotified = true;
    globalThis.__ROUTEVN_PLAYER_HOST__?.onReady?.();
  }
  if (!hasTauriCurrentWindow()) {
    return false;
  }

  try {
    await getCurrentWindow().show();
    recordDiagnosticStep("Showed native window", { reason });
    return true;
  } catch (error) {
    console.warn("Failed to show native window.", error);
    recordDiagnosticStep("Failed to show native window", {
      reason,
      error: formatErrorForDiagnostics(error),
    });
    return false;
  }
};

const setBundleFavicon = ({ url, type }) => {
  const head = document.head;
  if (!head || !url) {
    return;
  }

  let link = document.querySelector(
    'link[rel="icon"][data-routevn-bundle-icon="true"]',
  );
  if (!link) {
    link = document.createElement("link");
    link.rel = "icon";
    link.dataset.routevnBundleIcon = "true";
    head.appendChild(link);
  }

  link.type = type ?? "image/png";
  link.href = url;
};

const setNativeWindowIcon = async ({ assetId, bytes }) => {
  if (!hasTauriCurrentWindow()) {
    return false;
  }

  await getCurrentWindow().setIcon(bytes);
  recordDiagnosticStep("Set native window icon", {
    assetId,
    size: bytes.byteLength,
  });
  return true;
};

const readBundleAssetObjectUrl = async ({ bundleReader, assetId }) => {
  const metadata = await bundleReader.readAsset(assetId);
  if (metadata?.encoding === "diced-image") {
    throw new Error("Diced image assets are not supported as favicon images.");
  }

  const content = metadata.buffer;
  const bytes =
    content instanceof Uint8Array ? content.slice() : new Uint8Array(content);
  const fileType = await fileTypeFromBuffer(content);
  const type = resolveBundleAssetMimeType({
    bundleMime: metadata.mime,
    detectedMime: fileType?.mime,
  });

  return {
    url: URL.createObjectURL(new Blob([content], { type })),
    type,
    size: content.byteLength,
    bytes,
  };
};

const loadBundleFavicon = async ({ bundleMetadata, bundleReader }) => {
  const iconFileId = bundleMetadata?.project?.iconFileId;
  if (!iconFileId || !bundleReader.hasAsset(iconFileId)) {
    return false;
  }

  recordDiagnosticStep("Loading project favicon", { assetId: iconFileId });
  try {
    const favicon = await readBundleAssetObjectUrl({
      bundleReader,
      assetId: iconFileId,
    });
    setBundleFavicon({
      url: favicon.url,
      type: favicon.type,
    });
    const didSetNativeIcon = await setNativeWindowIcon({
      assetId: iconFileId,
      bytes: favicon.bytes,
    }).catch((error) => {
      console.warn("Failed to set native window icon.", error);
      recordDiagnosticStep("Failed to set native window icon", {
        assetId: iconFileId,
        error: formatErrorForDiagnostics(error),
      });
      return false;
    });
    recordDiagnosticStep("Loaded project favicon", {
      assetId: iconFileId,
      type: favicon.type,
      size: favicon.size,
      nativeIcon: didSetNativeIcon,
    });
    return didSetNativeIcon;
  } catch (error) {
    console.warn("Failed to load project favicon.", error);
    recordDiagnosticStep("Failed to load project favicon", {
      assetId: iconFileId,
      error: formatErrorForDiagnostics(error),
    });
    return false;
  }
};

// The most time one lookahead pass may spend reading the assets of lines.
const LINE_SCAN_BUDGET_MS = 4;

const createBundleAssetLookahead = ({
  projectData,
  bundleReader,
  bundleAssetLoader,
  renderQueue,
  storyPosition,
  getEngine,
}) => {
  const manifestAssets = bundleReader.manifest.assets;
  const getAssetKind = createAssetKindLookup({ projectData, manifestAssets });
  const preloader = createPlayerAssetPreloader({
    loadAsset: (assetId) => bundleAssetLoader.loadAsset(assetId),
    canLoad: () =>
      !renderQueue.hasWaitingStates() &&
      !getEngine().selectHasPendingRenderWork(),
    onError: (error, { assetId }) => {
      console.warn(`Failed to preload asset "${assetId}".`, error);
    },
  });
  const lineScanner = createLineAssetScanner({
    scanLine: (line) =>
      extractFileIdsForValue(projectData, line)
        .map((file) => file.url)
        .filter((assetId) => getAssetKind(assetId) !== undefined),
    now: () => performance.now(),
    budgetMs: LINE_SCAN_BUDGET_MS,
  });
  const lookahead = createPlayerAssetLookahead({
    sections: createSectionLineIndex(projectData),
    sceneStarts: createSceneStartIndex(projectData),
    resources: projectData?.resources,
    getPointer: () => storyPosition.getPointer(),
    getLineAssetIds: (line) => lineScanner.getLineAssetIds(line),
    getStateAssetIds: (renderState) =>
      bundleAssetLoader.collectMediaAssetIds(renderState),
    getWaitingStates: () => renderQueue.getWaitingStates(),
    getAssetSize: createAssetSizeLookup({
      projectData,
      manifestAssets,
      getAssetKind,
    }),
    getAssetKind,
    getLoadedAssetIds: () => bundleAssetLoader.getLoadedMediaAssetIds(),
    isAssetLoaded: (assetId) => bundleAssetLoader.isAssetLoaded(assetId),
    unloadAssets: (assetIds) => bundleAssetLoader.unloadAssets(assetIds),
    preloader,
  });

  return createLookaheadRunner({
    update: (drawnScreens) => {
      lineScanner.startPass();
      return lookahead.update(drawnScreens);
    },
    onError: (error) => {
      console.warn("Failed to plan asset preloading.", error);
    },
  });
};

const hideLoadingOverlay = () => {
  const loadingElement = document.getElementById("loading");
  if (loadingElement) {
    loadingElement.classList.add("hidden");
  }
};

const setLoadingError = ({
  title: titleText = "Failed to load",
  summary = "Failed to load",
  error,
  details,
  retry,
} = {}) => {
  const loadingElement = document.getElementById("loading");
  if (!loadingElement) {
    return;
  }

  loadingElement.classList.remove("hidden");
  loadingElement.classList.add("error");
  loadingElement.textContent = "";

  const panel = document.createElement("div");
  panel.className = "loading-error";

  const title = document.createElement("h1");
  title.className = "loading-error-title";
  title.textContent = titleText;

  const summaryElement = document.createElement("p");
  summaryElement.className = "loading-error-summary";
  summaryElement.textContent = summary;

  const detailBlocks = [];
  const detailsText = stringifyDiagnosticValue(details);
  if (detailsText) {
    detailBlocks.push(`Context:\n${detailsText}`);
  }

  const errorText = formatErrorForDiagnostics(error);
  if (errorText) {
    detailBlocks.push(`Error:\n${errorText}`);
  }

  const recentSteps = formatDiagnosticEvents();
  if (recentSteps) {
    detailBlocks.push(`Recent steps:\n${recentSteps}`);
  }

  const detailsElement = document.createElement("pre");
  detailsElement.className = "loading-error-details";
  detailsElement.textContent = truncateDiagnosticText(
    detailBlocks.filter(Boolean).join("\n\n"),
  );

  if (retry) {
    panel.lang = retry.locale;
    panel.dir = "auto";
    detailsElement.dir = "ltr";
    const retryButton = document.createElement("button");
    retryButton.type = "button";
    retryButton.className = "loading-error-retry";
    retryButton.textContent = retry.label;
    retryButton.addEventListener("click", retry.onClick, { once: true });
    panel.append(title, summaryElement, retryButton, detailsElement);
  } else {
    panel.append(title, summaryElement, detailsElement);
  }
  loadingElement.append(panel);
};

// Shows that the connection was lost. `retryRequested` resolves when the
// player asks to try again, and the button then shows that a try is running.
// `close` makes the loading screen look as it did before.
const showConnectionLost = (error) => {
  const messages = getPlayerMessages();
  const loadingElement = document.getElementById("loading");
  const wasHidden = loadingElement.classList.contains("hidden");
  const previousContent = Array.from(loadingElement.childNodes);
  const retryRequested = new Promise((resolve) => {
    setLoadingError({
      title: messages.connectionLostTitle,
      summary: messages.connectionLostMessage,
      error,
      retry: {
        locale: messages.locale,
        label: messages.retryButton,
        onClick: ({ currentTarget: retryButton }) => {
          retryButton.setAttribute("aria-disabled", "true");
          resolve();
        },
      },
    });
  });
  const panel = loadingElement.firstElementChild;

  return {
    retryRequested,
    close: () => {
      // An error that ends the game may have replaced the panel.
      if (!panel.isConnected) {
        return;
      }

      loadingElement.classList.remove("error");
      loadingElement.classList.toggle("hidden", wasHidden);
      loadingElement.replaceChildren(...previousContent);
    },
  };
};

const loadFromPackage = async (load) => {
  for (;;) {
    try {
      return await load();
    } catch (error) {
      if (!isPackageConnectionError(error)) {
        throw error;
      }
      console.error("Failed to download the game:", error);
      const connectionLost = showConnectionLost(error);
      await connectionLost.retryRequested;
      connectionLost.close();
    }
  }
};

const NOTICE_DURATION_MS = 10_000;

// Resolves when the notice is gone.
const showProgressNotKeptNotice = async () => {
  const { locale, progressNotKeptMessage } = getPlayerMessages();
  const notice = document.createElement("div");
  notice.className = "player-notice";
  notice.setAttribute("role", "status");
  notice.lang = locale;
  notice.dir = "auto";
  notice.textContent = progressNotKeptMessage;
  document.body.append(notice);
  await new Promise((resolve) => setTimeout(resolve, NOTICE_DURATION_MS));
  notice.remove();
};

const createPackageFetch = () =>
  createPlayerPackageFetch({
    onRetry: ({ failedTries, delayMs, error }) => {
      recordDiagnosticStep("Trying a package download again", {
        failedTries,
        delayMs,
        error: error?.message,
      });
    },
  });

const preloadBundleData = async () => {
  recordDiagnosticStep("Opening package bundle", { url: "./package.bin" });
  const bundleReader = await createPackageBinRangeReader({
    url: "./package.bin",
    fetchFn: isNativePlayer ? undefined : createPackageFetch(),
  }).catch((error) => {
    throw createRuntimeError("Failed to open package.bin.", error, {
      url: "./package.bin",
    });
  });
  recordDiagnosticStep("Reading bundle instructions", {
    totalLength: bundleReader.totalLength,
    assetCount: Object.keys(bundleReader.manifest?.assets ?? {}).length,
    atlasCount: Object.keys(bundleReader.manifest?.atlases ?? {}).length,
  });
  const vnbundleInstructions = await bundleReader
    .readInstructions()
    .catch((error) => {
      throw createRuntimeError("Failed to read bundle instructions.", error, {
        totalLength: bundleReader.totalLength,
      });
    });
  const jsonData = {
    ...vnbundleInstructions.projectData,
  };
  await Promise.all([
    setBundleDocumentTitle(vnbundleInstructions.bundleMetadata),
    loadBundleFavicon({
      bundleMetadata: vnbundleInstructions.bundleMetadata,
      bundleReader,
    }),
  ]);

  return {
    jsonData,
    bundleReader,
    bundleMetadata: vnbundleInstructions.bundleMetadata,
  };
};

const createBundleNamespace = (bundleMetadata) => {
  const metadataNamespace = bundleMetadata?.project?.namespace;
  if (typeof metadataNamespace === "string" && metadataNamespace.length > 0) {
    return metadataNamespace;
  }

  const pathname =
    typeof window?.location?.pathname === "string" &&
    window.location.pathname.length > 0
      ? window.location.pathname
      : "/";

  return `bundle:${pathname}`;
};

const createRuntimePersistence = ({
  namespace,
  onLoadFailed,
  onProgressNotKept,
}) =>
  isNativePlayer
    ? createHostPersistence()
    : createPlayerBrowserPersistence({
        createPersistence: () => createIndexedDbPersistence({ namespace }),
        onLoadFailed,
        onProgressNotKept,
      });

const prepareEngine = async (
  { jsonData, bundleReader, bundleMetadata },
  { onStepComplete, onAssetProgress, waitForStart },
) => {
  recordDiagnosticStep("Preparing graphics runtime", {
    assetCount: Object.keys(bundleReader.manifest?.assets ?? {}).length,
    atlasCount: Object.keys(bundleReader.manifest?.atlases ?? {}).length,
  });
  const plugins = await loadGraphicsEnginePlugins().catch((error) => {
    throw createRuntimeError("Failed to load graphics engine plugins.", error);
  });
  onStepComplete();
  const namespace = createBundleNamespace(bundleMetadata);

  // Create dedicated ticker for auto mode
  const ticker = new Ticker();

  const routeGraphics = createRouteGraphics();
  let engine;
  let resolveFirstRender;
  let rejectFirstRender;
  let firstRenderSettled = false;
  const firstRenderPromise = new Promise((resolve, reject) => {
    resolveFirstRender = resolve;
    rejectFirstRender = reject;
  });
  const bundleAssetLoader = createBundleAssetLoader({
    recordDiagnosticStep,
    bundleReader,
    routeGraphics,
  });
  const screenWidth = Number(jsonData?.screen?.width);
  const screenHeight = Number(jsonData?.screen?.height);

  if (!Number.isFinite(screenWidth) || screenWidth <= 0) {
    throw new Error(
      "Bundle projectData.screen.width is required and must be a positive number.",
    );
  }

  if (!Number.isFinite(screenHeight) || screenHeight <= 0) {
    throw new Error(
      "Bundle projectData.screen.height is required and must be a positive number.",
    );
  }

  const canvasContainer = document.getElementById("canvas");
  if (canvasContainer) {
    canvasContainer.style.setProperty(
      "--project-screen-width",
      String(screenWidth),
    );
    canvasContainer.style.setProperty(
      "--project-screen-height",
      String(screenHeight),
    );
  }

  const markFirstRender = () => {
    if (firstRenderSettled) {
      return;
    }

    firstRenderSettled = true;
    resolveFirstRender();
  };

  const failFirstRender = (error) => {
    if (firstRenderSettled) {
      return false;
    }

    firstRenderSettled = true;
    rejectFirstRender(error);
    return true;
  };

  const handleRuntimeRenderFailure = (error, details) => {
    const runtimeError = createRuntimeError(
      "Failed to render runtime state.",
      error,
      details,
    );
    console.error("Failed to render runtime state:", runtimeError);

    if (failFirstRender(runtimeError)) {
      return;
    }

    setLoadingError({
      summary: "The player failed while rendering the current scene.",
      error: runtimeError,
    });
  };

  const renderPreparedState = (renderState) => {
    try {
      routeGraphics.render(renderState);
      markFirstRender();
    } catch (error) {
      handleRuntimeRenderFailure(error, {
        hasRenderState: !!renderState,
      });
    }
  };

  const storyPosition = createStoryPosition({
    readSystemState: () => engine.selectSystemState(),
  });

  const prepareRenderState = (renderState) => {
    const audioRenderState = prepareRenderStateAudioChannelsForGraphics({
      renderState,
      presentationState: engine?.selectPresentationState?.(),
    });
    return prepareRenderStateKeyboardForGraphics({
      renderState: audioRenderState,
    });
  };

  // Set while the screen says that the connection was lost.
  let connectionLost;

  const renderQueue = createPlayerRenderQueue({
    collectMissingAssetIds: (renderState) =>
      bundleAssetLoader.collectMissingAssetIds(renderState),
    ensureAssetsLoaded: (assetIds) =>
      bundleAssetLoader.ensureAssetsLoaded(assetIds),
    render: renderPreparedState,
    onRendered: (renderState) => {
      // Until every waiting screen is drawn, the game would ignore taps.
      if (connectionLost && !renderQueue.hasWaitingStates()) {
        connectionLost.close();
        connectionLost = undefined;
      }
      assetLookahead.onRendered({
        renderState,
        entersLine: storyPosition.entersLine(renderState),
      });
    },
    onAssetLoadStart: ({ assetIds }) => {
      recordDiagnosticStep("Loading render assets", { assetIds });
    },
    canRetry: isPackageConnectionError,
    onAssetLoadError: (error, { assetIds }) => {
      const runtimeError = createRuntimeError(
        "Failed to load runtime assets.",
        error,
        { assetIds },
      );

      console.error("Failed to load runtime assets:", runtimeError);
      if (isPackageConnectionError(error)) {
        connectionLost?.close();
        connectionLost = showConnectionLost(runtimeError);
        void connectionLost.retryRequested.then(() => renderQueue.retry());
        return;
      }

      if (failFirstRender(runtimeError)) {
        return;
      }

      setLoadingError({
        summary: "Runtime asset loading failed after the player started.",
        error: runtimeError,
      });
    },
  });

  const renderEngineState = (renderState) => {
    const preparedState = prepareRenderState(renderState);
    storyPosition.onScreenQueued(preparedState);
    renderQueue.enqueue(preparedState);
  };

  const assetLookahead = createBundleAssetLookahead({
    projectData: jsonData,
    bundleReader,
    bundleAssetLoader,
    renderQueue,
    storyPosition,
    getEngine: () => engine,
  });

  // One notice at a time, and it waits until the game is on screen.
  let hasProgressNotice = false;
  const requestProgressNotice = () => {
    if (hasProgressNotice) {
      return;
    }

    hasProgressNotice = true;
    void firstRenderPromise.then(showProgressNotKeptNotice).then(
      () => {
        hasProgressNotice = false;
      },
      () => {},
    );
  };

  const persistence = createRuntimePersistence({
    namespace,
    onLoadFailed: (error) => {
      console.warn("Playing without browser storage:", error);
      recordDiagnosticStep("Playing without browser storage", {
        error: formatErrorForDiagnostics(error),
      });
    },
    onProgressNotKept: requestProgressNotice,
  });
  const persistenceKind = persistence.kind ?? "indexed-db";
  recordDiagnosticStep("Loading runtime save data", {
    persistenceKind,
    namespace,
  });
  const {
    saveSlots,
    globalDeviceVariables,
    globalAccountVariables,
    globalRuntime,
    accountViewedRegistry,
  } = await persistence.load().catch((error) => {
    throw createRuntimeError("Failed to load runtime save data.", error, {
      persistenceKind,
      namespace,
    });
  });
  onStepComplete();

  const handlePersistenceError = (error) => {
    const runtimeError = createRuntimeError(
      "Failed to save runtime data.",
      error,
      { persistenceKind },
    );
    console.error("Failed to save runtime data:", runtimeError);
    recordDiagnosticStep("Runtime persistence write failed", {
      error: formatErrorForDiagnostics(runtimeError),
      persistenceKind,
    });
    // A web export shows a notice instead.
    if (!isNativePlayer) {
      return;
    }

    setLoadingError({
      title: "Failed to save",
      summary:
        "The player could not save runtime data. Existing save data was left in place.",
      error: runtimeError,
    });
    void showNativeWindow({ reason: "persistence-error" });
  };

  const effectsHandler = createEffectsHandler({
    getEngine: () => engine,
    handlePersistenceError,
    persistence,
    routeGraphics: {
      render: renderEngineState,
    },
    ticker,
  });

  const engineEventHandler = effectsHandler.createRouteGraphicsEventHandler({
    preprocessPayload: async (eventName, payload) => {
      const actions = getRuntimeEventActions(payload);
      if (!actions) {
        return payload;
      }

      const eventContext = createRuntimeEventContext(payload);
      const { preparedActions, thumbnailPreloadError } =
        await prepareRuntimeInteractionExecution({
          actions,
          eventContext,
          graphicsService: routeGraphics,
          canvasRoot: routeGraphics.canvas,
          swallowThumbnailPreloadError: true,
        });

      if (thumbnailPreloadError) {
        console.warn(
          "Failed to preload save thumbnail image.",
          thumbnailPreloadError,
        );
      }

      return {
        ...payload,
        actions: preparedActions,
      };
    },
  });

  // While a state waits for its assets the screen still shows the one before
  // it. A tap there would run that old screen's actions in the story position
  // the engine has already moved to.
  // Releasing the skip key is the exception: it does not depend on the screen
  // shown, and dropping it would leave the story skipping.
  const routeGraphicsEventHandler = (eventName, payload) => {
    const actions = getRuntimeEventActions(payload);
    const stopsSkipModeOnly =
      actions && Object.keys(actions).every((name) => name === "stopSkipMode");
    if (renderQueue.hasWaitingStates() && actions && !stopsSkipModeOnly) {
      return false;
    }

    return engineEventHandler(eventName, payload);
  };

  recordDiagnosticStep("Initializing graphics engine", {
    width: screenWidth,
    height: screenHeight,
  });
  await routeGraphics
    .init({
      width: screenWidth,
      height: screenHeight,
      plugins,
      eventHandler: routeGraphicsEventHandler,
    })
    .catch((error) => {
      throw createRuntimeError("Failed to initialize graphics engine.", error, {
        width: screenWidth,
        height: screenHeight,
      });
    });
  onStepComplete();

  installPlayerAudioUnlock({
    resumeAudio: () => routeGraphics.resumeAudio(),
  });

  canvasContainer?.appendChild(routeGraphics.canvas);

  const startupEffects = waitForStart
    ? createPlayerStartupEffects({ getEngine: () => engine, effectsHandler })
    : undefined;
  engine = createRouteEngine({
    handlePendingEffects: watchLineEntries(
      startupEffects ?? effectsHandler,
      (pointer) => storyPosition.onLineEntered(pointer),
    ),
  });
  const preloadSaveSlotImagesResult = await preloadRuntimeSaveSlotImages(
    routeGraphics,
    saveSlots,
  ).catch((error) => {
    throw createRuntimeError(
      "Failed to preload saved thumbnail images.",
      error,
    );
  });
  onStepComplete();

  if (preloadSaveSlotImagesResult.failed > 0) {
    console.warn(
      `Failed to preload ${preloadSaveSlotImagesResult.failed} saved thumbnail image(s) during bundle startup.`,
    );
  }

  const initializeEngine = () => {
    recordDiagnosticStep("Starting route engine", { namespace });
    try {
      engine.init({
        namespace,
        initialState: {
          global: {
            saveSlots,
            variables: {
              ...globalDeviceVariables,
              ...globalAccountVariables,
            },
            runtime: globalRuntime,
            accountViewedRegistry,
          },
          projectData: jsonData,
        },
      });
    } catch (error) {
      throw createRuntimeError("Failed to start route engine.", error, {
        namespace,
      });
    }
  };

  if (waitForStart) {
    initializeEngine();
    const openingState = prepareRenderState(engine.selectRenderState());
    await loadFromPackage(() =>
      bundleAssetLoader.ensureAssetsLoaded(
        bundleAssetLoader.collectMissingAssetIds(openingState),
        onAssetProgress,
      ),
    );
  }

  return {
    startEngine: () => {
      if (startupEffects) {
        startupEffects.start();
      } else {
        initializeEngine();
      }
      ticker.start();
    },
    waitForFirstRender: () => firstRenderPromise,
  };
};

const bootstrap = async () => {
  const loadingElement = document.getElementById("loading");
  const startMode = document.body?.dataset.playerStart;
  // Five setup steps occupy the first 20%; opening assets occupy the rest.
  let completedSteps = 0;
  const onStepComplete = () => {
    completedSteps += 1;
    updatePlayerLoadingProgress(loadingElement, {
      loaded: completedSteps * 4,
      total: 100,
    });
  };
  const onAssetProgress = ({ loaded, total }) => {
    updatePlayerLoadingProgress(loadingElement, {
      loaded: 20 + (total === 0 ? 80 : (loaded / total) * 80),
      total: 100,
    });
  };
  try {
    const preloadedData = await loadFromPackage(preloadBundleData);
    onStepComplete();
    const engineRuntime = await prepareEngine(preloadedData, {
      onStepComplete,
      onAssetProgress,
      waitForStart: startMode === "click",
    });
    await waitForPlayerStart({
      loadingElement,
      startMode,
    });
    engineRuntime.startEngine();
    await engineRuntime.waitForFirstRender();
    hideLoadingOverlay();
    await showNativeWindow({ reason: "first-render" });
  } catch (error) {
    console.error("Failed to start bundle player:", error);
    setLoadingError({
      summary: "The player could not finish startup.",
      error,
    });
    await showNativeWindow({ reason: "startup-error" });
  }
};

await bootstrap();
