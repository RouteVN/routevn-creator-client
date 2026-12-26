import {
  getMaxTextureSize,
  validateImageTextureSource,
} from "../clients/web/imageTexture.js";
import {
  runAsyncOperation,
  getAssetTimeoutMs,
} from "../../internal/asyncOperation.js";
import createRouteGraphics, {
  Assets,
  AudioAsset,
  createAssetBufferManager,
} from "route-graphics";
import createRouteEngine, { createEffectsHandler } from "route-engine-js";
import { Ticker } from "pixi.js";
import { prepareRenderStateAudioChannelsForGraphics } from "../../internal/audioRenderState.js";
import {
  prepareRenderStateKeyboardForGraphics,
  toRouteGraphicsKeyboardResource,
} from "../../internal/project/layout.js";
import {
  createRuntimeEventContext,
  getRuntimeEventActions,
  isRuntimeRightClickEvent,
  loadGraphicsEnginePlugins,
} from "../../internal/runtime/graphicsEngineRuntime.js";
import { requireProjectResolution } from "../../internal/projectResolution.js";
import {
  applyShownTextReveals,
  createShownTextReveals,
} from "../../internal/shownTextReveals.js";
import { normalizeRouteEngineActions } from "../../internal/routeEngineActions.js";
import {
  isGraphicsContextCreationError,
  isGraphicsUnavailableError,
} from "../../internal/graphicsErrors.js";
import { startCanvasVideoRecording } from "../clients/canvasVideoRecorder.js";
import { decodeAudioBuffer } from "../clients/audioDecoder.js";
import { loadFontBuffer } from "./shared/fontLoader.js";
import { createPictureMemory } from "./shared/pictureMemory.js";

const selectLoopingUpdateAnimations = (animations = []) => {
  if (!Array.isArray(animations)) {
    return [];
  }

  return animations.filter(
    (animation) =>
      animation?.type === "update" && animation?.playback?.loop === true,
  );
};

const cloneBufferForAudioDecode = (value) => {
  if (value instanceof ArrayBuffer) {
    return value.slice(0);
  }

  if (ArrayBuffer.isView(value)) {
    return value.buffer.slice(
      value.byteOffset,
      value.byteOffset + value.byteLength,
    );
  }

  return new ArrayBuffer(0);
};

const TAURI_ASSET_URL_PREFIXES = [
  "http://asset.localhost/",
  "asset://localhost/",
];

const createNoopRouteEnginePersistence = () => ({
  namespace: "",
  load: async () => ({
    saveSlots: {},
    globalDeviceVariables: {},
    globalAccountVariables: {},
    globalRuntime: {},
  }),
  clear: async () => {},
  saveSlots: async () => {},
  saveGlobalDeviceVariables: async () => {},
  saveGlobalAccountVariables: async () => {},
  saveGlobalRuntime: async () => {},
  applyScopedDataUpdates: async () => {},
});

const DIALOGUE_CHARACTER_SPRITE_CONTAINER_ID = "dialogue-character-sprite";
const LAYOUT_EDITOR_ROTATION_TARGET_ID = "selected-border-rotate";
const INTERACTION_SOUND_KEYS = ["hover", "click", "rightClick"];
const VIDEO_ASSET_READY_TIMEOUT_MS = 3000;
const VIDEO_ASSET_WARMUP_TIMEOUT_MS = 2500;
const VIDEO_ASSET_FRAME_WARMUP_TIMEOUT_MS = 500;

const isLayoutEditorDragTarget = (targetId) => {
  return (
    targetId === "selected-border" ||
    targetId === LAYOUT_EDITOR_ROTATION_TARGET_ID ||
    targetId?.startsWith("selected-border-resize-")
  );
};

const createLayoutEditorDragPayload = (
  payload,
  { includePosition = false } = {},
) => {
  const event = payload?._event ?? {};
  const rotationTarget = event.id === LAYOUT_EDITOR_ROTATION_TARGET_ID;
  const dragPayload = {
    targetId: event.id,
    rotationPivotX: payload?.rotationPivotX,
    rotationPivotY: payload?.rotationPivotY,
  };

  if (includePosition) {
    dragPayload.x = rotationTarget ? event.x : Math.round(event.x);
    dragPayload.y = rotationTarget ? event.y : Math.round(event.y);
  }

  return dragPayload;
};

const normalizeGraphicsInteractionSoundVolume = (value) => {
  if (value === undefined || value === null) {
    return undefined;
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return undefined;
  }

  return Math.min(Math.max(parsed, 0), 100);
};

const sanitizeGraphicsInteractionSoundVolume = (interaction, disableSound) => {
  if (
    !interaction ||
    typeof interaction !== "object" ||
    Array.isArray(interaction) ||
    (!disableSound && !Object.hasOwn(interaction, "soundVolume"))
  ) {
    return interaction;
  }

  const nextInteraction = { ...interaction };
  if (disableSound) {
    delete nextInteraction.sound;
    delete nextInteraction.soundSrc;
  }
  const nextVolume = normalizeGraphicsInteractionSoundVolume(
    interaction.soundVolume,
  );

  if (nextVolume === undefined) {
    delete nextInteraction.soundVolume;
  } else {
    nextInteraction.soundVolume = nextVolume;
  }

  return nextInteraction;
};

const sanitizeGraphicsElementSoundVolumes = (elements, disableSound) => {
  if (!Array.isArray(elements) || elements.length === 0) {
    return elements;
  }

  let didChange = false;
  const nextElements = elements.map((element) => {
    if (!element || typeof element !== "object") {
      return element;
    }

    let nextElement = element;

    for (const interactionKey of INTERACTION_SOUND_KEYS) {
      const interaction = element[interactionKey];
      const nextInteraction = sanitizeGraphicsInteractionSoundVolume(
        interaction,
        disableSound,
      );
      if (nextInteraction !== interaction) {
        if (nextElement === element) {
          nextElement = { ...element };
        }
        nextElement[interactionKey] = nextInteraction;
        didChange = true;
      }
    }

    const children = element.children;
    const nextChildren = sanitizeGraphicsElementSoundVolumes(
      children,
      disableSound,
    );
    if (nextChildren !== children) {
      if (nextElement === element) {
        nextElement = { ...element };
      }
      nextElement.children = nextChildren;
      didChange = true;
    }

    return nextElement;
  });

  return didChange ? nextElements : elements;
};

const sanitizeRenderStateInteractionSoundVolumes = (
  renderState,
  disableSound = false,
) => {
  const elements = renderState?.elements;
  const nextElements = sanitizeGraphicsElementSoundVolumes(
    elements,
    disableSound,
  );

  if (nextElements === elements) {
    return renderState;
  }

  return {
    ...renderState,
    elements: nextElements,
  };
};

const findRenderElementById = (nodes, elementId) => {
  if (!Array.isArray(nodes)) {
    return undefined;
  }

  for (const node of nodes) {
    if (node?.id === elementId) {
      return node;
    }

    const child = findRenderElementById(node?.children, elementId);
    if (child) {
      return child;
    }
  }

  return undefined;
};

let routeEngineDialogueSpriteSupportProbe;

const getRouteEngineDialogueSpriteSupportProbe = () => {
  if (routeEngineDialogueSpriteSupportProbe) {
    return routeEngineDialogueSpriteSupportProbe;
  }

  try {
    const probeProjectData = {
      screen: {
        width: 100,
        height: 100,
      },
      resources: {
        images: {
          probeImage: {
            fileId: "probe-image",
            width: 10,
            height: 10,
          },
        },
        transforms: {
          probeTransform: {
            x: 1,
            y: 2,
          },
        },
        layouts: {
          probeLayout: {
            elements: [],
          },
        },
        animations: {},
        characters: {},
        controls: {},
        colors: {},
        fonts: {},
        sounds: {},
        textStyles: {},
        variables: {},
        videos: {},
      },
      story: {
        initialSceneId: "probeScene",
        scenes: {
          probeScene: {
            initialSectionId: "probeSection",
            sections: {
              probeSection: {
                initialLineId: "probeLine",
                lines: [
                  {
                    id: "probeLine",
                    actions: {
                      dialogue: {
                        mode: "adv",
                        ui: {
                          resourceId: "probeLayout",
                        },
                        character: {
                          sprite: {
                            transformId: "probeTransform",
                            items: [
                              {
                                id: "base",
                                resourceId: "probeImage",
                              },
                            ],
                          },
                        },
                      },
                    },
                  },
                ],
              },
            },
          },
        },
      },
    };
    const probeEngine = createRouteEngine({
      handlePendingEffects() {},
    });
    probeEngine.init({
      initialState: {
        global: {},
        projectData: probeProjectData,
      },
    });
    const presentationSprite =
      probeEngine.selectPresentationState()?.dialogue?.character?.sprite;
    const renderElement = findRenderElementById(
      probeEngine.selectRenderState()?.elements,
      DIALOGUE_CHARACTER_SPRITE_CONTAINER_ID,
    );

    routeEngineDialogueSpriteSupportProbe = {
      presentationSpritePresent: Boolean(presentationSprite),
      renderElementFound: Boolean(renderElement),
    };
  } catch (error) {
    routeEngineDialogueSpriteSupportProbe = {
      presentationSpritePresent: false,
      renderElementFound: false,
      error: error?.message || String(error),
    };
  }

  return routeEngineDialogueSpriteSupportProbe;
};

const SUPPORTED_AUDIO_MIME_TYPES = new Set([
  "audio/mpeg",
  "audio/x-mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "audio/vnd.wave",
  "audio/ogg",
  "audio/x-ogg",
  "application/ogg",
]);

// Keep this in sync with src-tauri/src/project_file_protocol.rs.
const PIXI_EXTENSION_BY_MIME_TYPE = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "video/mp4": "mp4",
};

const isTauriAssetUrl = (url) => {
  return (
    typeof url === "string" &&
    TAURI_ASSET_URL_PREFIXES.some((prefix) => url.startsWith(prefix))
  );
};

const getProjectFileProtocolOrigin = (assetUrl) => {
  if (assetUrl.startsWith("http://asset.localhost/")) {
    return "http://project-file.localhost";
  }

  if (assetUrl.startsWith("asset://localhost/")) {
    return "project-file://localhost";
  }

  return undefined;
};

const normalizeMediaAssetUrlForPixi = (asset, options = {}) => {
  const { projectMediaOrigin } = options;
  const url = asset?.url;
  const extension = PIXI_EXTENSION_BY_MIME_TYPE[asset?.type];
  const mediaOrigin =
    typeof projectMediaOrigin === "string" && projectMediaOrigin.length > 0
      ? projectMediaOrigin
      : getProjectFileProtocolOrigin(url);
  const assetPath = getTauriAssetFilePath(url);

  if (!extension || !mediaOrigin || !assetPath) {
    return url;
  }

  return `${mediaOrigin}/pixi-asset.${extension}?path=${encodeURIComponent(
    assetPath,
  )}`;
};

const getTauriAssetFilePath = (assetUrl) => {
  if (typeof assetUrl !== "string") {
    return undefined;
  }

  const matchingPrefix = TAURI_ASSET_URL_PREFIXES.find((prefix) =>
    assetUrl.startsWith(prefix),
  );
  if (!matchingPrefix) {
    return undefined;
  }

  try {
    let filePath = decodeURIComponent(assetUrl.slice(matchingPrefix.length));

    if (/^\/[A-Za-z]:[\\/]/.test(filePath)) {
      filePath = filePath.slice(1);
    }

    return filePath;
  } catch {
    return undefined;
  }
};

const normalizeGraphicsAssetForLoad = (asset = {}, options = {}) => {
  const assetType = asset?.type ?? "";
  const isPixiUrlBackedMedia =
    (assetType.startsWith("image/") || assetType.startsWith("video/")) &&
    isTauriAssetUrl(asset.url) &&
    Boolean(PIXI_EXTENSION_BY_MIME_TYPE[assetType]);

  if (!isPixiUrlBackedMedia) {
    return asset;
  }

  return {
    ...asset,
    url: normalizeMediaAssetUrlForPixi(asset, options),
  };
};

const isDataUrl = (value) =>
  typeof value === "string" && value.startsWith("data:");

const getDataUrlMimeType = (value) => {
  if (!isDataUrl(value)) {
    return undefined;
  }

  const commaIndex = value.indexOf(",");
  if (commaIndex < 0) {
    return undefined;
  }

  const header = value.slice(0, commaIndex);
  const mimeMatch = header.match(/^data:([^;,]+)?(?:;base64)?$/);
  return mimeMatch?.[1] ?? undefined;
};

const decodeDataUrlToArrayBuffer = (value) => {
  if (!isDataUrl(value)) {
    throw new Error("Asset URL is not a data URL");
  }

  const commaIndex = value.indexOf(",");
  if (commaIndex < 0) {
    throw new Error("Asset data URL is invalid");
  }

  const header = value.slice(0, commaIndex);
  const body = value.slice(commaIndex + 1);
  const isBase64 = header.includes(";base64");

  if (!isBase64) {
    return new TextEncoder().encode(decodeURIComponent(body)).buffer;
  }

  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes.buffer;
};

const estimateAudioBufferBytes = (audioBuffer) => {
  if (!audioBuffer) {
    return 0;
  }

  return audioBuffer.length * audioBuffer.numberOfChannels * 4;
};

let managedAudioDecodeContext;
let managedAudioCache = new Map();
let managedAudioPendingLoads = new Map();
let managedAudioResetToken = 0;

const createManagedAudioDecodeContext = () => {
  const AudioContextConstructor =
    globalThis.AudioContext || globalThis.webkitAudioContext;

  if (typeof AudioContextConstructor !== "function") {
    return undefined;
  }

  return new AudioContextConstructor();
};

const getManagedAudioDecodeContext = () => {
  if (
    managedAudioDecodeContext &&
    managedAudioDecodeContext.state !== "closed"
  ) {
    return managedAudioDecodeContext;
  }

  managedAudioDecodeContext = createManagedAudioDecodeContext();
  return managedAudioDecodeContext;
};

const closeManagedAudioDecodeContext = async () => {
  const currentContext = managedAudioDecodeContext;
  managedAudioDecodeContext = undefined;

  if (!currentContext || currentContext.state === "closed") {
    return;
  }

  try {
    await currentContext.close();
  } catch (error) {
    console.error(
      "[graphicsService] Failed to close managed audio decode context",
      error,
    );
  }
};

const installManagedAudioAsset = () => {
  if (AudioAsset?.__rvnManaged === true) {
    return;
  }

  const load = async (key, arrayBuffer) => {
    if (managedAudioCache.has(key)) {
      return managedAudioCache.get(key);
    }

    const pendingLoad = managedAudioPendingLoads.get(key);
    if (pendingLoad) {
      return await pendingLoad;
    }

    const decodeContext = getManagedAudioDecodeContext();
    if (!decodeContext) {
      return undefined;
    }

    const decodeSource = cloneBufferForAudioDecode(arrayBuffer);
    if (decodeSource.byteLength === 0) {
      return undefined;
    }

    const currentResetToken = managedAudioResetToken;
    const nextPendingLoad = runAsyncOperation(
      () =>
        decodeAudioBuffer({
          audioContext: decodeContext,
          arrayBuffer: decodeSource,
        }),
      {
        timeoutMs: getAssetTimeoutMs({ size: decodeSource.byteLength }),
        label: `Decode audio ${key}`,
      },
    )
      .then((audioBuffer) => {
        if (managedAudioResetToken !== currentResetToken) {
          return undefined;
        }

        managedAudioCache.set(key, audioBuffer);
        return audioBuffer;
      })
      .catch((error) => {
        const failure = new Error(`Unable to decode audio asset ${key}.`, {
          cause: error,
        });
        failure.fileId = key;
        throw failure;
      })
      .finally(() => {
        managedAudioPendingLoads.delete(key);
      });

    managedAudioPendingLoads.set(key, nextPendingLoad);
    return await nextPendingLoad;
  };

  const getAsset = (key) => {
    return managedAudioCache.get(key);
  };

  const unload = async (key) => {
    managedAudioCache.delete(key);
    managedAudioPendingLoads.delete(key);

    if (managedAudioCache.size === 0 && managedAudioPendingLoads.size === 0) {
      await closeManagedAudioDecodeContext();
    }
  };

  const clear = async () => {
    managedAudioResetToken += 1;
    managedAudioCache = new Map();
    managedAudioPendingLoads = new Map();
    await closeManagedAudioDecodeContext();
  };

  const getStats = () => {
    return Array.from(managedAudioCache.entries()).map(
      ([key, audioBuffer]) => ({
        key,
        duration: audioBuffer.duration,
        channels: audioBuffer.numberOfChannels,
        sampleRate: audioBuffer.sampleRate,
        estimatedBytes: estimateAudioBufferBytes(audioBuffer),
      }),
    );
  };

  AudioAsset.load = load;
  AudioAsset.getAsset = getAsset;
  AudioAsset.unload = unload;
  AudioAsset.remove = unload;
  AudioAsset.clear = clear;
  AudioAsset.reset = clear;
  AudioAsset.getStats = getStats;
  AudioAsset.__rvnManaged = true;
};

installManagedAudioAsset();

// Pauses between the tries to start graphics after a context could not be
// created.
const GRAPHICS_START_RETRY_DELAYS_MS = [500, 1500];

// The pixels an editor's canvas keeps loaded: about four 4K pictures, or
// sixteen of 1920x1080. Each takes these bytes twice, decoded in memory and as
// a texture on the graphics chip.
const PICTURE_MEMORY_LIMIT_BYTES = 128 * 1024 * 1024;

const waitBeforeGraphicsRetry = (delayMs, signal) =>
  new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, delayMs);
    signal?.addEventListener("abort", onAbort, { once: true });
  });

export const createGraphicsService = async ({
  subject,
  projectMediaOrigin,
  audioOutput,
  audioAvailable = true,
  onAudioOutputError,
  onRenderError,
  // Called when graphics cannot start because the device has no usable WebGL.
  // The initialization still rejects with the same error.
  onGraphicsUnavailable,
  // Pauses before each new try after a context could not be created.
  startRetryDelaysMs = GRAPHICS_START_RETRY_DELAYS_MS,
  pictureMemoryLimitBytes = PICTURE_MEMORY_LIMIT_BYTES,
} = {}) => {
  let routeGraphics;
  let routeGraphicsInitPromise;
  let destroyRuntimePromise;
  let graphicsLifecycleQueue = Promise.resolve();
  const queueGraphicsLifecycle = (operation) => {
    const pending = graphicsLifecycleQueue.then(operation);
    graphicsLifecycleQueue = pending.catch(() => {});
    return pending;
  };
  let engine;
  let engineAudioEffectsMode;
  let engineGeneration = 0;
  let assetBufferManager;
  let loadedAssetTypes = new Map();
  let enableGlobalKeyboardBindings = true;
  let routeEngineProjectData;
  // Create dedicated ticker for auto mode
  let ticker;
  let beforeHandleActions;
  let onPlaybackError;
  let actionQueue = Promise.resolve();
  let assetLoadQueue = Promise.resolve();
  let assetLoadRuntimeVersion = 0;
  let pendingClickInteractionTimeouts = new Map();
  let deferredAudioRenderToken = 0;
  let deferredAudioRenderKeySignature = "";
  let deferredAudioRenderState;
  let suppressedEngineRenderEffects = 0;
  let isEngineAudioMuted = false;
  let runtimeInteractionsEnabled = true;
  // While true, the engine's Auto and Skip timers stand still.
  let enginePlaybackHeld = false;
  // The state drawn last, kept so it can be drawn again once the pictures
  // are back after a lost graphics context.
  let lastGraphicsRender;
  // The state Route Graphics last drew without failing: what was on the
  // stage when a graphics context is lost.
  let drawnGraphicsState;
  // Dialogue lines that were on the stage when the graphics context was
  // lost, drawn whole while they stay unchanged.
  let shownTextReveals = new Map();
  // Pending while the pictures are loaded anew after a lost graphics context.
  let pictureRestore;
  let pictureRestoreRequested = false;
  // Whether the pictures were already loaded anew for a state that failed on
  // a released picture, until a state is drawn again.
  let releasedPicturesReloaded = false;
  // Pictures loaded from bytes handed over by the caller, which the buffer
  // manager does not keep, by key.
  let directPictureSources = new Map();
  // Only for an owner that starts graphics with `freeUnusedPictures`. The
  // others expect everything they loaded to stay.
  let pictureMemory;
  // The last freeing asked for, while it waits its turn among the loads.
  let waitingPictureFreeing;
  // Pictures found fit for this device since graphics started. One that is
  // loaded again after it was freed is not checked again.
  let checkedPictures = new Set();

  const isBlobUrl = (url) => typeof url === "string" && url.startsWith("blob:");

  const classifyAsset = (mimeType) => {
    if (!mimeType) {
      return "texture";
    }

    if (SUPPORTED_AUDIO_MIME_TYPES.has(mimeType)) {
      return "audio";
    }

    if (
      mimeType.startsWith("font/") ||
      [
        "application/font-woff",
        "application/font-woff2",
        "application/x-font-ttf",
        "application/x-font-otf",
      ].includes(mimeType)
    ) {
      return "font";
    }

    if (mimeType === "video/mp4") {
      return "video";
    }

    return "texture";
  };

  const normalizeFontFamily = (value) => {
    return value?.replace(/^["']|["']$/g, "");
  };

  const getAudioAssetLoadPromise = (key, bufferEntry) => {
    if (!bufferEntry || AudioAsset.getAsset?.(key)) {
      return undefined;
    }

    return (
      managedAudioPendingLoads.get(key) ??
      AudioAsset.load(key, bufferEntry.buffer)
    );
  };

  const decodeAudioAssetEntries = async (audioEntries = []) => {
    const loadPromises = audioEntries
      .map(([key, bufferEntry]) => getAudioAssetLoadPromise(key, bufferEntry))
      .filter(Boolean);

    if (loadPromises.length === 0) {
      return;
    }

    const results = await Promise.allSettled(loadPromises);
    const errors = results
      .filter((result) => result.status === "rejected")
      .map((result) => result.reason);
    if (errors.length === 1) {
      throw errors[0];
    }
    if (errors.length > 1) {
      throw new AggregateError(errors, "Unable to decode audio assets.");
    }
  };

  // The owner holds playback while it loads what the next line needs, so that
  // Auto and Skip cannot enter a line before its scene has arrived. The
  // timers run on the playback ticker, which callers that pass
  // onPlaybackError get.
  const setEnginePlaybackHeld = (value) => {
    enginePlaybackHeld = value === true;
  };

  const setRuntimeInteractionsEnabled = (value) => {
    const nextRuntimeInteractionsEnabled = value !== false;

    if (runtimeInteractionsEnabled === nextRuntimeInteractionsEnabled) {
      return;
    }

    runtimeInteractionsEnabled = nextRuntimeInteractionsEnabled;
    if (!nextRuntimeInteractionsEnabled) {
      clearAllPendingClickInteractions();
    }
  };

  const ensureTicker = () => {
    if (!ticker) {
      ticker = new Ticker();
    }

    ticker.start();
    return ticker;
  };

  const ensureAudioAssetsLoaded = async (assetKeys = []) => {
    if (!audioAvailable) return;
    const uniqueAudioKeys = Array.from(
      new Set(assetKeys.filter((key) => typeof key === "string" && key)),
    );
    const bufferMap = assetBufferManager?.getBufferMap?.() ?? {};
    await decodeAudioAssetEntries(
      uniqueAudioKeys.map((key) => [key, bufferMap[key]]),
    );
  };

  const invalidateDeferredAudioRender = () => {
    deferredAudioRenderToken += 1;
    deferredAudioRenderKeySignature = "";
    deferredAudioRenderState = undefined;
  };

  const setEngineAudioMuted = (value) => {
    const nextIsMuted = value === true;

    if (isEngineAudioMuted === nextIsMuted) {
      return;
    }

    isEngineAudioMuted = nextIsMuted;
    if (nextIsMuted) {
      invalidateDeferredAudioRender();
    }
  };

  const collectAudioKeys = (audioElements = [], keys = []) => {
    for (const audioElement of audioElements) {
      const key = audioElement?.src;
      if (typeof key === "string" && key) {
        keys.push(key);
      }

      if (Array.isArray(audioElement?.children)) {
        collectAudioKeys(audioElement.children, keys);
      }
    }

    return keys;
  };

  const collectElementAudioKeys = (elements = [], keys = []) => {
    for (const element of elements) {
      if (!element || typeof element !== "object") {
        continue;
      }

      for (const interactionKey of INTERACTION_SOUND_KEYS) {
        const interaction = element[interactionKey];
        const soundKey = interaction?.soundSrc ?? interaction?.sound;
        if (typeof soundKey === "string" && soundKey) {
          keys.push(soundKey);
        }
      }

      const revealSoundKey = element.revealSound?.src;
      if (typeof revealSoundKey === "string" && revealSoundKey) {
        keys.push(revealSoundKey);
      }

      if (Array.isArray(element.children)) {
        collectElementAudioKeys(element.children, keys);
      }
    }

    return keys;
  };

  const getRenderStateAudioKeys = (renderState) => {
    return Array.from(
      new Set([
        ...collectAudioKeys(renderState?.audio ?? []),
        ...collectElementAudioKeys(renderState?.elements ?? []),
      ]),
    );
  };

  const collectElementVideoKeys = (elements = [], keys = []) => {
    for (const element of elements) {
      if (!element || typeof element !== "object") {
        continue;
      }

      const key = element.src;
      if (
        typeof key === "string" &&
        key &&
        (element.type === "video" || loadedAssetTypes.get(key) === "video")
      ) {
        keys.push(key);
      }

      if (Array.isArray(element.children)) {
        collectElementVideoKeys(element.children, keys);
      }
    }

    return keys;
  };

  const getRenderStateVideoKeys = (renderState) => {
    return Array.from(
      new Set(collectElementVideoKeys(renderState?.elements ?? [])),
    );
  };

  const getMissingDecodedAudioKeys = (assetKeys = []) => {
    const uniqueAudioKeys = Array.from(
      new Set(assetKeys.filter((key) => typeof key === "string" && key)),
    );

    return uniqueAudioKeys.filter((key) => !AudioAsset.getAsset?.(key));
  };

  const getDecodableAudioKeys = (assetKeys = []) => {
    const bufferMap = assetBufferManager?.getBufferMap?.() ?? {};
    return Array.from(
      new Set(
        assetKeys.filter(
          (key) => typeof key === "string" && key && !!bufferMap[key],
        ),
      ),
    );
  };

  const splitRenderableAudio = (audioElements = []) => {
    const renderableAudio = [];
    const missingAudioKeys = [];
    const missingAudioElementIds = [];

    audioElements.forEach((audioElement) => {
      const key = audioElement?.src;
      if (typeof key === "string" && key) {
        if (AudioAsset.getAsset?.(key)) {
          renderableAudio.push(audioElement);
          return;
        }

        missingAudioKeys.push(key);
        if (typeof audioElement.id === "string" && audioElement.id) {
          missingAudioElementIds.push(audioElement.id);
        }
        return;
      }

      if (Array.isArray(audioElement?.children)) {
        const splitChildren = splitRenderableAudio(audioElement.children);
        missingAudioKeys.push(...splitChildren.missingAudioKeys);
        missingAudioElementIds.push(...splitChildren.missingAudioElementIds);
        renderableAudio.push(
          splitChildren.missingAudioKeys.length > 0
            ? {
                ...audioElement,
                children: splitChildren.renderableAudio,
              }
            : audioElement,
        );
        return;
      }

      renderableAudio.push(audioElement);
    });

    return {
      renderableAudio,
      missingAudioKeys: Array.from(new Set(missingAudioKeys)),
      missingAudioElementIds: Array.from(new Set(missingAudioElementIds)),
    };
  };

  const filterAvailableAudioEffects = (renderState, unavailableTargetIds) => {
    if (!Array.isArray(renderState?.audioEffects)) {
      return renderState?.audioEffects;
    }

    const unavailableTargetIdSet = new Set(unavailableTargetIds);
    return renderState.audioEffects.filter(
      (audioEffect) => !unavailableTargetIdSet.has(audioEffect?.targetId),
    );
  };

  const hasUnavailableAudioEffectTarget = (
    renderState,
    unavailableTargetIds,
  ) => {
    if (!Array.isArray(renderState?.audioEffects)) {
      return false;
    }

    return (
      filterAvailableAudioEffects(renderState, unavailableTargetIds).length !==
      renderState.audioEffects.length
    );
  };

  const createAudioFallbackRenderState = (renderState) => {
    const { renderableAudio, missingAudioElementIds } = splitRenderableAudio(
      renderState?.audio,
    );
    const fallbackRenderState = {
      ...renderState,
      audio: renderableAudio,
    };
    if (Array.isArray(renderState?.audioEffects)) {
      fallbackRenderState.audioEffects = filterAvailableAudioEffects(
        renderState,
        missingAudioElementIds,
      );
    }
    return fallbackRenderState;
  };

  const pruneDecodedAudioCache = async (retainedAudioKeys = []) => {
    const retainedAudioKeySet = new Set(
      retainedAudioKeys.filter((key) => typeof key === "string" && key),
    );
    const keysToUnload = Array.from(managedAudioCache.keys()).filter(
      (key) => !retainedAudioKeySet.has(key),
    );

    if (keysToUnload.length === 0) {
      return;
    }

    await Promise.all(keysToUnload.map((key) => AudioAsset.unload?.(key)));
  };

  const scheduleDeferredAudioRender = (audioKeys = [], renderState) => {
    const uniqueAudioKeys = getDecodableAudioKeys(audioKeys);
    const nextSignature = uniqueAudioKeys.slice().sort().join("|");

    if (uniqueAudioKeys.length === 0) {
      invalidateDeferredAudioRender();
      return;
    }

    deferredAudioRenderState = renderState;

    if (nextSignature === deferredAudioRenderKeySignature) {
      return;
    }

    const scheduledToken = deferredAudioRenderToken + 1;
    deferredAudioRenderToken = scheduledToken;
    deferredAudioRenderKeySignature = nextSignature;

    void ensureAudioAssetsLoaded(uniqueAudioKeys)
      .then(() => {
        if (
          scheduledToken !== deferredAudioRenderToken ||
          !engine ||
          !routeGraphics
        ) {
          return;
        }

        const hasDeferredRenderState = deferredAudioRenderState !== undefined;
        const nextRenderState = hasDeferredRenderState
          ? deferredAudioRenderState
          : engine.selectRenderState();
        deferredAudioRenderState = undefined;
        const remainingMissingAudioKeys = getDecodableAudioKeys(
          getMissingDecodedAudioKeys(getRenderStateAudioKeys(nextRenderState)),
        );

        if (scheduledToken === deferredAudioRenderToken) {
          deferredAudioRenderKeySignature = "";
        }

        if (!hasDeferredRenderState && remainingMissingAudioKeys.length > 0) {
          const remainingSignature = remainingMissingAudioKeys
            .slice()
            .sort()
            .join("|");
          if (remainingSignature !== nextSignature) {
            scheduleDeferredAudioRender(
              remainingMissingAudioKeys,
              nextRenderState,
            );
            return;
          }
        }

        let renderStateAfterAudioDecode = nextRenderState;
        if (remainingMissingAudioKeys.length > 0) {
          renderStateAfterAudioDecode =
            createAudioFallbackRenderState(nextRenderState);
        }
        renderEngineState(renderStateAfterAudioDecode, {
          allowDeferredAudio: false,
        });
      })
      .catch((error) => {
        let rejectedRenderState;
        if (scheduledToken === deferredAudioRenderToken) {
          deferredAudioRenderKeySignature = "";
          rejectedRenderState = deferredAudioRenderState;
          deferredAudioRenderState = undefined;
        }
        console.error(
          "[graphicsService] Failed to decode deferred audio render assets",
          error,
        );
        if (rejectedRenderState && engine && routeGraphics) {
          renderEngineState(
            createAudioFallbackRenderState(rejectedRenderState),
            {
              allowDeferredAudio: false,
            },
          );
        }
      });
  };

  const getCachedPixiAsset = (key) => {
    if (!Assets.cache?.has?.(key)) {
      return undefined;
    }

    return Assets.cache.get(key);
  };

  const isUsableCachedPixiAsset = (asset) => {
    if (!asset) {
      return false;
    }

    const texture =
      typeof asset?.destroy === "function" ? asset : asset?.texture;
    const source =
      texture?.source ??
      texture?._source ??
      texture?.baseTexture ??
      asset?.source ??
      asset?.baseTexture;

    if (texture?.destroyed === true || source?.destroyed === true) {
      return false;
    }

    return true;
  };

  const hasLoadedFontFace = (key) => {
    if (typeof document === "undefined" || !document.fonts) {
      return false;
    }

    for (const fontFace of document.fonts) {
      if (normalizeFontFamily(fontFace.family) === key) {
        return true;
      }
    }

    return false;
  };

  const hasLoadedAsset = (key) => {
    const assetType = loadedAssetTypes.get(key);

    if (!assetType) {
      return false;
    }

    if (assetType === "texture" || assetType === "video") {
      return isUsableCachedPixiAsset(getCachedPixiAsset(key));
    }

    if (assetType === "font") {
      return hasLoadedFontFace(key);
    }

    if (assetType === "audio") {
      return !!AudioAsset.getAsset?.(key);
    }

    return false;
  };

  const isLoadedPicture = (key) => {
    const assetType = loadedAssetTypes.get(key);
    return assetType === "texture" || assetType === "video";
  };

  const getVideoResourceForKey = (key) => {
    const asset = getCachedPixiAsset(key);
    const resource =
      asset?.source?.resource ??
      asset?.baseTexture?.resource ??
      asset?.resource ??
      asset;

    if (
      typeof HTMLVideoElement !== "undefined" &&
      resource instanceof HTMLVideoElement
    ) {
      return resource;
    }

    return undefined;
  };

  // Route Graphics takes a video element's texture from the shared cache and
  // reads its video without checking that it is there. A video whose file did
  // not load, or was unloaded, would stop the whole render, so it is left out
  // of the frame instead. Its failed load is reported where it was requested.
  const hasRenderableVideoTexture = (key) => {
    const texture = getCachedPixiAsset(key);
    return (
      isUsableCachedPixiAsset(texture) && Boolean(texture.source?.resource)
    );
  };

  const omitUnloadedVideoElements = (elements) => {
    if (!Array.isArray(elements) || elements.length === 0) {
      return elements;
    }

    let didChange = false;
    const nextElements = [];
    for (const element of elements) {
      if (
        element?.type === "video" &&
        !hasRenderableVideoTexture(element.src)
      ) {
        didChange = true;
        continue;
      }

      const children = element?.children;
      const nextChildren = omitUnloadedVideoElements(children);
      if (nextChildren === children) {
        nextElements.push(element);
        continue;
      }

      const nextElement = { ...element };
      nextElement.children = nextChildren;
      nextElements.push(nextElement);
      didChange = true;
    }

    return didChange ? nextElements : elements;
  };

  const omitUnloadedVideos = (renderState) => {
    const elements = renderState?.elements;
    const nextElements = omitUnloadedVideoElements(elements);
    if (nextElements === elements) {
      return renderState;
    }

    const nextRenderState = { ...renderState };
    nextRenderState.elements = nextElements;
    return nextRenderState;
  };

  const isVideoReadyForPlayback = (video) => {
    if (!video) {
      return true;
    }

    const haveFutureData =
      typeof video.HAVE_FUTURE_DATA === "number" ? video.HAVE_FUTURE_DATA : 3;

    return (
      video.readyState >= haveFutureData &&
      video.videoWidth > 0 &&
      video.videoHeight > 0
    );
  };

  const getVideoLoadError = (key, video) => {
    const error = video?.error;
    if (!error) {
      return new Error(`Video asset "${key}" failed to load.`);
    }

    const details =
      typeof error.message === "string" && error.message.length > 0
        ? error.message
        : `media error code ${error.code}`;
    return new Error(`Video asset "${key}" failed to load (${details}).`);
  };

  const waitForVideoReadyForPlayback = async (
    key,
    video,
    {
      timeoutMs = VIDEO_ASSET_READY_TIMEOUT_MS,
      signal,
      startLoading = true,
    } = {},
  ) => {
    if (!video || isVideoReadyForPlayback(video)) {
      return;
    }

    await new Promise((resolve, reject) => {
      let timeoutId;
      const cleanup = () => {
        clearTimeout(timeoutId);
        video.removeEventListener("loadeddata", handleReady);
        video.removeEventListener("canplay", handleReady);
        video.removeEventListener("canplaythrough", handleReady);
        video.removeEventListener("playing", handleReady);
        video.removeEventListener("error", handleError);
        signal?.removeEventListener("abort", handleAbort);
      };
      const finish = () => {
        cleanup();
        resolve();
      };
      const fail = (error) => {
        cleanup();
        reject(error);
      };
      const handleReady = () => {
        if (isVideoReadyForPlayback(video)) {
          finish();
        }
      };
      const handleError = () => {
        fail(getVideoLoadError(key, video));
      };

      const handleAbort = () =>
        fail(signal.reason ?? new DOMException("Aborted", "AbortError"));

      video.addEventListener("loadeddata", handleReady);
      video.addEventListener("canplay", handleReady);
      video.addEventListener("canplaythrough", handleReady);
      video.addEventListener("playing", handleReady);
      video.addEventListener("error", handleError);
      signal?.addEventListener("abort", handleAbort, { once: true });
      timeoutId = setTimeout(() => {
        const error = new Error(
          `Timed out waiting for video asset "${key}" to preload.`,
        );
        error.code = "video_ready_timeout";
        fail(error);
      }, timeoutMs);

      if (startLoading) {
        try {
          video.preload = "auto";
          video.load();
        } catch {}
      }

      if (signal?.aborted) handleAbort();
      else if (!startLoading && video.error) handleError();
      else handleReady();
    });
  };

  const isVideoReady = (key) => {
    const video = getVideoResourceForKey(key);
    return Boolean(video) && isVideoReadyForPlayback(video);
  };

  const waitForVideosReady = async (keys, { timeoutMs, signal } = {}) => {
    signal?.throwIfAborted();
    const results = await Promise.all(
      keys.map(async (fileId) => {
        const video = getVideoResourceForKey(fileId);
        if (!video)
          return {
            fileId,
            error: new Error(`Video asset "${fileId}" is unavailable.`),
          };
        try {
          await waitForVideoReadyForPlayback(fileId, video, {
            timeoutMs,
            signal,
            startLoading: false,
          });
        } catch (error) {
          if (signal?.aborted) throw error;
          return { fileId, error };
        }
        return undefined;
      }),
    );
    return { failures: results.filter(Boolean) };
  };

  const waitForVideoWarmFrame = async (key, video) => {
    if (
      !video ||
      video.paused ||
      typeof video.requestVideoFrameCallback !== "function"
    ) {
      return;
    }

    await new Promise((resolve, reject) => {
      let timeoutId;
      let callbackId;
      const cleanup = () => {
        clearTimeout(timeoutId);
        video.removeEventListener("error", handleError);
        if (
          callbackId !== undefined &&
          typeof video.cancelVideoFrameCallback === "function"
        ) {
          video.cancelVideoFrameCallback(callbackId);
        }
      };
      const finish = () => {
        cleanup();
        resolve();
      };
      const fail = (error) => {
        cleanup();
        reject(error);
      };
      const handleError = () => {
        fail(getVideoLoadError(key, video));
      };

      video.addEventListener("error", handleError);
      timeoutId = setTimeout(() => {
        fail(new Error(`Timed out warming video asset "${key}".`));
      }, VIDEO_ASSET_FRAME_WARMUP_TIMEOUT_MS);
      callbackId = video.requestVideoFrameCallback(() => {
        callbackId = undefined;
        finish();
      });
    });
  };

  const resetVideoPlaybackPosition = (video) => {
    try {
      if (Number.isFinite(video.currentTime) && video.currentTime !== 0) {
        video.currentTime = 0;
      }
    } catch {}
  };

  const startVideoPlaybackWarmup = async (key, video) => {
    const playResult = video.play?.();
    if (!playResult || typeof playResult.then !== "function") {
      return;
    }

    await new Promise((resolve, reject) => {
      let timeoutId;
      const cleanup = () => {
        clearTimeout(timeoutId);
        video.removeEventListener("playing", finish);
        video.removeEventListener("error", handleError);
      };
      const finish = () => {
        cleanup();
        resolve();
      };
      const fail = (error) => {
        cleanup();
        reject(error);
      };
      const handleError = () => {
        fail(getVideoLoadError(key, video));
      };

      video.addEventListener("playing", finish);
      video.addEventListener("error", handleError);
      timeoutId = setTimeout(() => {
        fail(new Error(`Timed out starting video asset "${key}".`));
      }, VIDEO_ASSET_WARMUP_TIMEOUT_MS);
      playResult.then(finish, fail);
    });
  };

  const warmVideoForPlayback = async (key) => {
    const video = getVideoResourceForKey(key);
    if (!video) {
      return;
    }

    if (
      video.__routevnPlaybackWarmed === true ||
      video.__routevnPlaybackWarmupAttempted === true ||
      video.__routevnPlaybackWarmupStarted === true
    ) {
      return;
    }

    video.__routevnPlaybackWarmupStarted = true;
    video.__routevnPlaybackWarmupAttempted = true;
    let previousMuted = video.muted;
    let previousVolume = video.volume;
    let previousLoop = video.loop;
    let shouldRestorePlaybackProperties = false;
    let didWarmPlayback = false;
    try {
      await waitForVideoReadyForPlayback(key, video);

      if (getVideoResourceForKey(key) !== video) {
        return;
      }

      previousMuted = video.muted;
      previousVolume = video.volume;
      previousLoop = video.loop;
      shouldRestorePlaybackProperties = true;

      video.muted = true;
      video.volume = 0;
      video.loop = true;
      await startVideoPlaybackWarmup(key, video);
      await waitForVideoWarmFrame(key, video);
      didWarmPlayback = true;
    } catch {
    } finally {
      if (getVideoResourceForKey(key) === video) {
        try {
          video.pause?.();
        } catch {}
        resetVideoPlaybackPosition(video);

        if (shouldRestorePlaybackProperties) {
          video.muted = previousMuted;
          video.volume = previousVolume;
          video.loop = previousLoop;
        }

        video.__routevnPlaybackWarmed = didWarmPlayback;
        video.__routevnPlaybackWarmupStarted = false;
      }
    }
  };

  const warmVideoAssetsForPlayback = async (assetEntries = []) => {
    const videoAssetKeys = assetEntries
      .filter(([, value]) => classifyAsset(value?.type) === "video")
      .map(([key]) => key);

    if (videoAssetKeys.length === 0) {
      return;
    }

    await Promise.all(videoAssetKeys.map(warmVideoForPlayback));
  };

  const warmRenderStateVideoAssets = async (renderState) => {
    const videoAssetKeys = getRenderStateVideoKeys(renderState);
    if (videoAssetKeys.length === 0) {
      return;
    }

    await Promise.all(videoAssetKeys.map(warmVideoForPlayback));
  };

  const getTrackedVideoEntries = () => {
    const videoKeys = Array.from(loadedAssetTypes.entries())
      .filter(([, type]) => type === "video")
      .map(([key]) => key);

    return videoKeys.map((key) => ({
      key,
      video: getVideoResourceForKey(key),
    }));
  };

  const releaseVideoElementResource = (video) => {
    if (!video) {
      return;
    }

    try {
      video.pause();
    } catch {}

    try {
      video.currentTime = 0;
    } catch {}

    try {
      video.muted = true;
      video.loop = false;
      video.preload = "none";
      video.autoplay = false;
    } catch {}

    try {
      video.srcObject = null;
    } catch {}

    try {
      Array.from(video.querySelectorAll("source")).forEach((sourceElement) => {
        sourceElement.removeAttribute("src");
        sourceElement.remove();
      });
    } catch {}

    try {
      video.src = "";
    } catch {}

    try {
      video.removeAttribute("src");
    } catch {}

    try {
      video.removeAttribute("poster");
    } catch {}

    try {
      video.load();
    } catch {}
  };

  const releaseTrackedVideoResources = (entries = getTrackedVideoEntries()) => {
    if (entries.length === 0) {
      return;
    }

    entries.forEach(({ video }) => {
      releaseVideoElementResource(video);
    });
  };

  const clearLoadedFonts = () => {
    if (typeof document === "undefined" || !document.fonts) {
      return;
    }

    const fontKeys = new Set(
      Array.from(loadedAssetTypes.entries())
        .filter(([, type]) => type === "font")
        .map(([key]) => key),
    );

    if (fontKeys.size === 0) {
      return;
    }

    for (const fontFace of document.fonts) {
      const family = normalizeFontFamily(fontFace.family);
      if (family && fontKeys.has(family)) {
        document.fonts.delete(fontFace);
      }
    }
  };

  const unloadTrackedPixiAssets = async () => {
    const pixiAssetKeys = Array.from(loadedAssetTypes.entries())
      .filter(([, type]) => type === "texture" || type === "video")
      .map(([key]) => key);

    if (pixiAssetKeys.length === 0) {
      return;
    }

    const destroyCachedPixiAsset = (key) => {
      const asset = getCachedPixiAsset(key);
      if (!asset) {
        return;
      }

      const texture =
        typeof asset?.destroy === "function" ? asset : asset?.texture;
      const source = texture?.source ?? texture?._source;
      const resource = source?.resource;

      if (
        typeof HTMLVideoElement !== "undefined" &&
        resource instanceof HTMLVideoElement
      ) {
        releaseVideoElementResource(resource);
      }

      if (
        typeof ImageBitmap !== "undefined" &&
        resource instanceof ImageBitmap &&
        typeof resource.close === "function"
      ) {
        try {
          resource.close();
        } catch {}
      }

      if (
        texture &&
        typeof texture.destroy === "function" &&
        texture.destroyed !== true
      ) {
        texture.destroy(true);
      } else if (
        source &&
        typeof source.destroy === "function" &&
        source.destroyed !== true
      ) {
        source.destroy();
      }

      if (Assets.cache?.has?.(key)) {
        Assets.cache.remove(key);
      }
    };

    await Promise.all(
      pixiAssetKeys.map(async (key) => {
        if (!Assets.cache?.has || Assets.cache.has(key)) {
          await runAsyncOperation(() => Assets.unload(key), {
            label: `Unload image ${key}`,
          }).catch((error) => {
            console.error(
              `[graphicsService] Failed to unload asset ${key}`,
              error,
            );
          });
        }
        destroyCachedPixiAsset(key);
      }),
    );
  };

  const unloadTrackedAudioAssets = async () => {
    const audioKeys = Array.from(loadedAssetTypes.entries())
      .filter(([, type]) => type === "audio")
      .map(([key]) => key);

    if (audioKeys.length === 0) {
      return { count: 0, strategy: "none" };
    }

    if (typeof AudioAsset?.unload === "function") {
      await Promise.all(
        audioKeys.map((key) =>
          runAsyncOperation(() => AudioAsset.unload(key), {
            label: `Unload audio ${key}`,
          }),
        ),
      );
      return { count: audioKeys.length, strategy: "unload" };
    }

    if (typeof AudioAsset?.remove === "function") {
      audioKeys.forEach((key) => AudioAsset.remove(key));
      return { count: audioKeys.length, strategy: "remove" };
    }

    if (typeof AudioAsset?.clear === "function") {
      AudioAsset.clear();
      return { count: audioKeys.length, strategy: "clear" };
    }

    if (typeof AudioAsset?.reset === "function") {
      AudioAsset.reset();
      return { count: audioKeys.length, strategy: "reset" };
    }

    return {
      count: audioKeys.length,
      strategy: "unsupported",
      availableMethods: Object.keys(AudioAsset ?? {}),
      keys: audioKeys,
    };
  };

  const destroyRuntime = async () => {
    audioOutput?.close();
    assetLoadRuntimeVersion += 1;
    ticker?.stop();
    invalidateDeferredAudioRender();
    clearAllPendingClickInteractions();

    const activeRouteGraphics = routeGraphics;
    routeGraphics = undefined;
    engineGeneration += 1;
    engine = undefined;
    engineAudioEffectsMode = undefined;
    routeEngineProjectData = undefined;
    enableGlobalKeyboardBindings = true;
    beforeHandleActions = undefined;
    onPlaybackError = undefined;
    enginePlaybackHeld = false;
    actionQueue = Promise.resolve();
    assetLoadQueue = Promise.resolve();
    lastGraphicsRender = undefined;
    drawnGraphicsState = undefined;
    shownTextReveals = new Map();
    pictureRestore = undefined;
    pictureRestoreRequested = false;
    releasedPicturesReloaded = false;
    directPictureSources = new Map();
    pictureMemory = undefined;
    waitingPictureFreeing = undefined;
    checkedPictures = new Set();

    const trackedVideoEntries = getTrackedVideoEntries();

    releaseTrackedVideoResources(trackedVideoEntries);
    if (activeRouteGraphics) {
      activeRouteGraphics.setAnimationPlaybackMode?.("manual");
      activeRouteGraphics.destroy();
    }

    try {
      await Promise.all([
        unloadTrackedPixiAssets(),
        unloadTrackedAudioAssets(),
      ]);
    } finally {
      clearLoadedFonts();
      loadedAssetTypes = new Map();
      assetBufferManager?.clear();
      assetBufferManager = undefined;

      ticker = undefined;
    }
  };

  const runDestroyRuntime = () => {
    if (!destroyRuntimePromise) {
      destroyRuntimePromise = destroyRuntime().finally(() => {
        destroyRuntimePromise = undefined;
      });
    }

    return destroyRuntimePromise;
  };

  // Every state goes to Route Graphics through here. While the pictures are
  // loaded anew the state is only kept, and the last one kept is drawn once
  // they are back: drawn sooner, it would name pictures that are not there.
  const drawGraphicsState = (renderState, options) => {
    lastGraphicsRender = { renderState, options };
    pictureMemory?.stateDrawn(renderState, isLoadedPicture);
    if (pictureRestore) {
      return pictureRestore;
    }
    const drawn = applyShownTextReveals(renderState, shownTextReveals);
    shownTextReveals = drawn.shown;
    let rendered;
    try {
      rendered =
        options === undefined
          ? routeGraphics.render(drawn.renderState)
          : routeGraphics.render(drawn.renderState, options);
    } catch (error) {
      return reloadReleasedPictures(error);
    }
    drawnGraphicsState = drawn.renderState;
    releasedPicturesReloaded = false;
    return rendered;
  };

  // Route Graphics names the elements of a frame that failed because a
  // picture they draw was released under them.
  const isReleasedPictureError = (error) =>
    Array.isArray(error?.releasedTextureLabels) &&
    error.releasedTextureLabels.length > 0;

  // A frame that draws a released picture fails, and so does every frame
  // after it while the picture stays on the stage: the canvas is left black.
  // The pictures are loaded anew, once, and the state is drawn again. A state
  // that still fails then goes to the owner, as a failed restore does.
  const reloadReleasedPictures = (error) => {
    if (!isReleasedPictureError(error) || releasedPicturesReloaded) {
      throw error;
    }
    releasedPicturesReloaded = true;
    console.warn(
      "[graphicsService] A picture was released under the canvas. Loading the pictures again.",
      error,
    );
    // The restore is pending before the stage is emptied: Route Graphics can
    // report the empty stage as complete within render, and that must not
    // count as the line having finished, which would draw it again now.
    const { renderState, options } = lastGraphicsRender;
    const restore = restoreLostPictures();
    // Emptied at once, before the next frame draws the stage again.
    const emptyState = { ...renderState, elements: [], animations: [] };
    if (options === undefined) {
      routeGraphics.render(emptyState);
    } else {
      routeGraphics.render(emptyState, options);
    }
    return restore;
  };

  const reloadPictures = async (activeRouteGraphics, isCurrent) => {
    const bufferMap = assetBufferManager?.getBufferMap?.() ?? {};
    const pictures = {};
    for (const [key, type] of loadedAssetTypes) {
      const source = directPictureSources.get(key) ?? bufferMap[key];
      if (type === "texture" && source) {
        pictures[key] = { ...source };
      }
    }

    // Nothing may still draw a picture while it is taken away.
    const last = lastGraphicsRender;
    if (last) {
      const emptyState = { ...last.renderState, elements: [], animations: [] };
      await (last.options === undefined
        ? activeRouteGraphics.render(emptyState)
        : activeRouteGraphics.render(emptyState, last.options));
      await activeRouteGraphics.whenRenderReady?.().catch(() => {});
    }

    const keys = Object.keys(pictures);
    if (keys.length === 0 || !isCurrent()) {
      return;
    }
    await activeRouteGraphics.unloadAssets(keys);
    if (!isCurrent()) {
      return;
    }
    await activeRouteGraphics.loadAssets(pictures);
  };

  // The browser's graphics process can die, as it does on a phone or tablet
  // that runs short of memory. The context then comes back, but every picture
  // decoded before has lost its pixels, and so has every text already drawn:
  // the canvas shows only what is drawn from then on, over black. So the
  // pictures are read again from where they were loaded, and the last state
  // is drawn again from an empty stage, which makes its texts anew too. A
  // dialogue line that was on the stage is drawn whole, not typed out again
  // from its first letter. A picture released under the canvas is brought
  // back the same way.
  const restoreLostPictures = () => {
    pictureRestoreRequested = true;
    if (pictureRestore) {
      return pictureRestore;
    }

    const activeRouteGraphics = routeGraphics;
    const runtimeVersion = assetLoadRuntimeVersion;
    // The lines on the stage now were already shown, so they come back whole
    // rather than typing themselves out again.
    const lostState = drawnGraphicsState;
    const isCurrent = () =>
      routeGraphics === activeRouteGraphics &&
      runtimeVersion === assetLoadRuntimeVersion;
    // After the loads already running, and before any asked for later.
    const reloaded = assetLoadQueue.then(async () => {
      // A context lost again meanwhile takes the new pictures with it.
      while (pictureRestoreRequested && isCurrent()) {
        pictureRestoreRequested = false;
        await reloadPictures(activeRouteGraphics, isCurrent);
      }
    });
    assetLoadQueue = reloaded.catch(() => {});

    const restore = reloaded
      .then(() => {
        if (pictureRestore === restore) {
          pictureRestore = undefined;
        }
        const last = lastGraphicsRender;
        if (last && isCurrent()) {
          shownTextReveals = createShownTextReveals(lostState);
          return drawGraphicsState(last.renderState, last.options);
        }
      })
      .catch((error) => {
        if (pictureRestore === restore) {
          pictureRestore = undefined;
        }
        if (!isCurrent()) {
          return;
        }
        if (!onRenderError) {
          throw error;
        }
        onRenderError(error);
      });
    pictureRestore = restore;
    return restore;
  };

  // Frees the pictures and videos the owner does not need once there are too
  // many. It waits its turn among the loads, so none of them is loading. They
  // count as not loaded from the moment they are chosen, so one asked for
  // again is loaded again, after this.
  const freeUnusedPictures = () => {
    // One that still waits behind the last load serves for this call too.
    // Behind an earlier load it would not free what the later ones bring.
    if (!pictureMemory || waitingPictureFreeing === assetLoadQueue) {
      return;
    }
    const activePictureMemory = pictureMemory;
    const freeing = assetLoadQueue
      .then(async () => {
        if (waitingPictureFreeing === freeing) {
          waitingPictureFreeing = undefined;
        }
        if (pictureMemory !== activePictureMemory) {
          return;
        }
        const sizes = new Map();
        for (const key of loadedAssetTypes.keys()) {
          if (isLoadedPicture(key)) {
            const source = getCachedPixiAsset(key)?.source;
            sizes.set(
              key,
              (source?.pixelWidth ?? 0) * (source?.pixelHeight ?? 0) * 4,
            );
          }
        }
        const keys = activePictureMemory.selectFreeable(sizes);
        if (keys.length === 0) {
          return;
        }
        keys.forEach((key) => {
          const source = directPictureSources.get(key);
          if (source) activePictureMemory.keepFreedSource(key, source);
          loadedAssetTypes.delete(key);
          directPictureSources.delete(key);
        });
        await routeGraphics.unloadAssets(keys);
      })
      .catch((error) => {
        console.error("[graphicsService] Failed to free pictures", error);
      });
    waitingPictureFreeing = freeing;
    assetLoadQueue = freeing;
  };

  // Without the pictures and videos that no owner needs any more.
  const dropUnneededPictures = (assetEntries) =>
    assetEntries.filter(([key, asset]) => {
      const assetType = classifyAsset(asset.type);
      if (
        !pictureMemory ||
        (assetType !== "texture" && assetType !== "video") ||
        pictureMemory.isNeeded(key)
      ) {
        return true;
      }
      if (isBlobUrl(asset.url)) URL.revokeObjectURL(asset.url);
      return false;
    });

  // The buffer manager keeps the bytes it reads until graphics end. A picture
  // or video that comes as a blob is read here instead, so that its bytes can
  // go when it is freed.
  const readFreeableBlobs = (assetEntries, operationOptions) =>
    Promise.all(
      assetEntries.map(async ([key, asset]) => {
        const assetType = classifyAsset(asset.type);
        if (
          asset.buffer ||
          !isBlobUrl(asset.url) ||
          (assetType !== "texture" && assetType !== "video")
        ) {
          return [key, asset];
        }
        try {
          const buffer = await runAsyncOperation(async () => {
            const response = await fetch(asset.url);
            return await response.arrayBuffer();
          }, operationOptions);
          return [key, { ...asset, buffer }];
        } catch (error) {
          URL.revokeObjectURL(asset.url);
          throw error;
        }
      }),
    );

  const loadBuffersWithRetry = async (
    bufferManager,
    assets,
    retryCount = 1,
    options = {},
  ) => {
    let attempt = 0;
    while (attempt <= retryCount) {
      try {
        await runAsyncOperation(() => bufferManager.load(assets), options);
        return;
      } catch (error) {
        if (
          attempt >= retryCount ||
          error.name === "TimeoutError" ||
          options.signal?.aborted
        ) {
          throw error;
        }
        attempt += 1;
      }
    }
  };

  const runAssetLoad = async (
    assets,
    runtimeVersion,
    { signal, onlyWhileNeeded = false } = {},
  ) => {
    signal?.throwIfAborted();
    const timeoutMs = Math.max(
      ...Object.values(assets).map(getAssetTimeoutMs),
      30_000,
    );
    const operationOptions = {
      signal,
      timeoutMs,
      label: `Load assets ${Object.keys(assets).join(", ")}`,
    };
    const activeBufferManager = assetBufferManager;
    if (!activeBufferManager || runtimeVersion !== assetLoadRuntimeVersion) {
      return;
    }

    const normalizedAssetEntries = Object.entries(assets || {}).map(
      ([key, asset]) => [
        key,
        normalizeGraphicsAssetForLoad(asset, { projectMediaOrigin }),
      ],
    );
    const normalizedAssetsByKey = new Map(normalizedAssetEntries);
    let assetEntriesToLoad = normalizedAssetEntries.filter(([key, asset]) => {
      // The buffer manager does not know of the pictures it did not read, see
      // readFreeableBlobs.
      if (
        asset.buffer ||
        isDataUrl(asset?.url) ||
        (pictureMemory && isLoadedPicture(key))
      ) {
        return !hasLoadedAsset(key);
      }

      return !activeBufferManager.has(key) || !hasLoadedAsset(key);
    });
    if (onlyWhileNeeded) {
      assetEntriesToLoad = dropUnneededPictures(assetEntriesToLoad);
    }

    if (assetEntriesToLoad.length === 0) {
      return;
    }

    const imageFailures = [];
    const rejectedKeys = new Set();
    for (const [fileId, asset] of assetEntriesToLoad) {
      if (!asset.type?.startsWith("image/")) continue;
      if (checkedPictures.has(fileId)) continue;
      try {
        await validateImageTextureSource(asset, {
          limit: getMaxTextureSize(routeGraphics.canvas),
          signal,
        });
        if (pictureMemory) checkedPictures.add(fileId);
      } catch (error) {
        if (signal?.aborted || error.name === "TimeoutError") throw error;
        error.fileId = fileId;
        imageFailures.push(error);
        rejectedKeys.add(fileId);
        if (isBlobUrl(asset.url)) URL.revokeObjectURL(asset.url);
      }
    }
    if (runtimeVersion !== assetLoadRuntimeVersion) return;
    assetEntriesToLoad = assetEntriesToLoad.filter(
      ([key]) => !rejectedKeys.has(key),
    );
    if (assetEntriesToLoad.length === 0) {
      throw new AggregateError(imageFailures, "Images could not be loaded.");
    }
    if (pictureMemory) {
      if (onlyWhileNeeded) {
        assetEntriesToLoad = dropUnneededPictures(assetEntriesToLoad);
      }
      assetEntriesToLoad = await readFreeableBlobs(
        assetEntriesToLoad,
        operationOptions,
      );
      if (runtimeVersion !== assetLoadRuntimeVersion) return;
    }

    const directAssetEntries = assetEntriesToLoad.filter(
      ([, asset]) => asset.buffer || isDataUrl(asset?.url),
    );
    const bufferedAssetEntries = assetEntriesToLoad.filter(
      ([, asset]) => !asset.buffer && !isDataUrl(asset?.url),
    );
    const bufferedAssetEntriesToFetch = bufferedAssetEntries.filter(
      ([key]) => !activeBufferManager.has(key),
    );

    const directBufferMap = Object.fromEntries(
      directAssetEntries.map(([key, asset]) => {
        const bufferEntry = {
          buffer: asset.buffer ?? decodeDataUrlToArrayBuffer(asset.url),
          type: asset.type ?? getDataUrlMimeType(asset.url),
        };
        if (asset.fontWeightDescriptor !== undefined) {
          bufferEntry.fontWeightDescriptor = asset.fontWeightDescriptor;
        }
        return [key, bufferEntry];
      }),
    );
    directAssetEntries.forEach(([, asset]) => {
      if (isBlobUrl(asset.url)) URL.revokeObjectURL(asset.url);
    });
    const bufferedAssets = Object.fromEntries(bufferedAssetEntriesToFetch);
    const blobUrlsToRevoke = bufferedAssetEntriesToFetch
      .map(([, asset]) => asset?.url)
      .filter(isBlobUrl);

    try {
      if (bufferedAssetEntriesToFetch.length > 0) {
        await loadBuffersWithRetry(
          activeBufferManager,
          bufferedAssets,
          1,
          operationOptions,
        );
      }
    } finally {
      blobUrlsToRevoke.forEach((url) => {
        URL.revokeObjectURL(url);
      });
    }

    if (
      signal?.aborted ||
      runtimeVersion !== assetLoadRuntimeVersion ||
      assetBufferManager !== activeBufferManager
    ) {
      return;
    }

    const fullBufferMap = activeBufferManager.getBufferMap();
    const loadedBufferMap = Object.fromEntries(
      bufferedAssetEntries
        .map(([key]) => {
          const bufferEntry = fullBufferMap[key];
          if (!bufferEntry) {
            return [key, undefined];
          }

          const loadedBufferEntry = { ...bufferEntry };
          const fontWeightDescriptor =
            normalizedAssetsByKey.get(key)?.fontWeightDescriptor;
          if (fontWeightDescriptor !== undefined) {
            loadedBufferEntry.fontWeightDescriptor = fontWeightDescriptor;
          }
          return [key, loadedBufferEntry];
        })
        .filter(([, value]) => !!value),
    );
    const deltaBufferMap = {
      ...loadedBufferMap,
      ...directBufferMap,
    };
    for (const [key, bufferEntry] of Object.entries(directBufferMap)) {
      if (classifyAsset(bufferEntry.type) === "texture") {
        directPictureSources.set(key, bufferEntry);
      }
    }

    if (Object.keys(deltaBufferMap).length === 0) {
      return;
    }

    const audioAssetEntries = Object.entries(deltaBufferMap).filter(
      ([, value]) => classifyAsset(value?.type) === "audio",
    );
    let audioLoadError;
    if (audioAvailable && audioAssetEntries.length > 0) {
      try {
        await runAsyncOperation(
          () => decodeAudioAssetEntries(audioAssetEntries),
          operationOptions,
        );
      } catch (error) {
        // Finish loading the working assets before reporting damaged audio.
        audioLoadError = error;
      }

      if (
        signal?.aborted ||
        runtimeVersion !== assetLoadRuntimeVersion ||
        assetBufferManager !== activeBufferManager
      ) {
        return;
      }
    }

    const fontAssetEntries = Object.entries(deltaBufferMap).filter(
      ([, value]) => classifyAsset(value?.type) === "font",
    );
    if (fontAssetEntries.length > 0) {
      await runAsyncOperation(
        () =>
          Promise.all(
            fontAssetEntries.map(([key, value]) =>
              loadFontBuffer(key, value.buffer, value.type, {
                weight: value.fontWeightDescriptor,
                signal,
              }),
            ),
          ),
        operationOptions,
      );

      if (
        signal?.aborted ||
        runtimeVersion !== assetLoadRuntimeVersion ||
        assetBufferManager !== activeBufferManager
      ) {
        return;
      }
    }

    const renderAssetEntries = Object.entries(deltaBufferMap).filter(
      ([, value]) => {
        const assetType = classifyAsset(value?.type);
        return assetType !== "audio" && assetType !== "font";
      },
    );
    const renderAssetBufferMap = Object.fromEntries(renderAssetEntries);

    if (Object.keys(renderAssetBufferMap).length > 0) {
      const activeRouteGraphics = routeGraphics;
      if (!activeRouteGraphics) {
        return;
      }
      try {
        await runAsyncOperation(
          () => activeRouteGraphics.loadAssets(renderAssetBufferMap),
          operationOptions,
        );
      } catch (error) {
        if (!pictureMemory || error.name === "TimeoutError") throw error;
        // The others did load. They count as loaded below, so that a caller
        // who tries each file again finds only the damaged ones missing.
        imageFailures.push(error);
        for (const [key] of renderAssetEntries) {
          if (!isUsableCachedPixiAsset(getCachedPixiAsset(key))) {
            rejectedKeys.add(key);
            directPictureSources.delete(key);
          }
        }
      }

      if (
        signal?.aborted ||
        runtimeVersion !== assetLoadRuntimeVersion ||
        routeGraphics !== activeRouteGraphics
      ) {
        return;
      }

      await runAsyncOperation(
        () => warmVideoAssetsForPlayback(renderAssetEntries),
        operationOptions,
      );

      if (
        signal?.aborted ||
        runtimeVersion !== assetLoadRuntimeVersion ||
        routeGraphics !== activeRouteGraphics
      ) {
        return;
      }
    }

    assetEntriesToLoad.forEach(([key, asset]) => {
      if (rejectedKeys.has(key)) return;
      const assetType = classifyAsset(asset?.type);
      if (assetType !== "audio" || AudioAsset.getAsset?.(key)) {
        loadedAssetTypes.set(key, assetType);
      }
    });
    if (imageFailures.length > 0) {
      if (audioLoadError) imageFailures.push(audioLoadError);
      throw new AggregateError(imageFailures, "Assets could not be loaded.");
    }
    if (audioLoadError) {
      throw audioLoadError;
    }
  };

  // A caller that passes onPlaybackError owns recovery from engine failures
  // during playback, such as an immediate routing cycle. Other callers keep the
  // thrown error.
  const reportPlaybackError = (error, generation) => {
    if (!onPlaybackError) throw error;
    console.error("[graphicsService] Playback failed", error);
    const handlePlaybackError = onPlaybackError;
    // Let the engine call and the ticker frame unwind before the owner reacts,
    // for example by closing the preview and destroying this runtime.
    queueMicrotask(() => {
      if (generation !== engineGeneration) return;
      try {
        handlePlaybackError(error);
      } catch (handlerError) {
        console.error(
          "[graphicsService] Playback error handler failed",
          handlerError,
        );
      }
    });
  };

  const runEnginePlayback = (callback, generation = engineGeneration) => {
    try {
      return callback();
    } catch (error) {
      reportPlaybackError(error, generation);
    }
  };

  // The engine schedules Auto and Skip steps on this ticker. A throw would
  // escape Pixi's frame loop and stop the ticker without telling anyone.
  // route-engine keeps shared state per ticker object, so every engine on one
  // Pixi ticker must receive the same wrapper.
  const playbackTickers = new WeakMap();
  const getPlaybackTicker = (sourceTicker) => {
    if (playbackTickers.has(sourceTicker)) {
      return playbackTickers.get(sourceTicker);
    }
    const wrappedCallbacks = new Map();
    const playbackTicker = {
      add: (callback) => {
        const generation = engineGeneration;
        const wrapped = (frame) => {
          // A held frame is not counted, so the timers resume where they were.
          if (enginePlaybackHeld) return;
          try {
            callback(frame);
          } catch (error) {
            reportPlaybackError(error, generation);
          }
        };
        wrappedCallbacks.set(callback, wrapped);
        sourceTicker.add(wrapped);
      },
      remove: (callback) => {
        sourceTicker.remove(wrappedCallbacks.get(callback) ?? callback);
        wrappedCallbacks.delete(callback);
      },
    };
    playbackTickers.set(sourceTicker, playbackTicker);
    return playbackTicker;
  };

  const runInteractionActions = async (actions, eventContext) => {
    const generation = engineGeneration;
    let nextActions = actions;

    if (beforeHandleActions) {
      const preparedActions = await beforeHandleActions(actions, eventContext);
      if (preparedActions !== undefined) {
        nextActions = preparedActions;
      }
    }

    if (!engine || generation !== engineGeneration) {
      return;
    }

    nextActions = normalizeRouteEngineActions(nextActions);
    runEnginePlayback(
      () => engine.handleActions(nextActions, eventContext),
      generation,
    );
    return {
      actions: nextActions,
      eventContext,
    };
  };

  const getActiveControlKeyboard = () => {
    const presentationState = engine?.selectPresentationState?.();
    const controlResourceId = presentationState?.control?.resourceId;
    if (!controlResourceId) {
      return;
    }

    const control =
      routeEngineProjectData?.resources?.controls?.[controlResourceId];
    const keyboard = toRouteGraphicsKeyboardResource(
      control?.keyboard,
      control?.keyup,
    );
    return Object.keys(keyboard).length > 0 ? keyboard : undefined;
  };

  const withActiveControlKeyboard = (renderState) => {
    if (!enableGlobalKeyboardBindings) {
      return renderState;
    }

    const keyboard = getActiveControlKeyboard();
    if (!keyboard || typeof keyboard !== "object") {
      return renderState;
    }

    const global =
      renderState?.global && typeof renderState.global === "object"
        ? renderState.global
        : {};

    return {
      ...renderState,
      global: {
        ...global,
        keyboard,
      },
    };
  };

  const syncRouteEngineProjectDataFromActions = (actions) => {
    const projectData = actions?.updateProjectData?.projectData;
    if (projectData && typeof projectData === "object") {
      routeEngineProjectData = projectData;
    }
  };

  const renderEngineState = (renderState, options = {}) => {
    const { allowDeferredAudio = true, skipAudio = false } = options;
    let nextRenderState = prepareRenderStateAudioChannelsForGraphics({
      renderState: withActiveControlKeyboard(renderState),
      presentationState: engine?.selectPresentationState?.(),
    });
    nextRenderState = prepareRenderStateKeyboardForGraphics({
      renderState: nextRenderState,
      enableGlobalKeyboardBindings,
    });
    nextRenderState = sanitizeRenderStateInteractionSoundVolumes(
      nextRenderState,
      !audioAvailable,
    );
    const effectiveSkipAudio =
      skipAudio || isEngineAudioMuted || !audioAvailable;

    if (
      effectiveSkipAudio &&
      (nextRenderState?.audio?.length > 0 ||
        nextRenderState?.audioEffects?.length > 0)
    ) {
      invalidateDeferredAudioRender();
      nextRenderState = {
        ...nextRenderState,
        audio: [],
      };
      if (nextRenderState.audioEffects) nextRenderState.audioEffects = [];
    }

    const requestedAudioKeys = getRenderStateAudioKeys(nextRenderState);
    let retainedAudioKeys = requestedAudioKeys;
    let missingAudioKeys = [];
    let deferredFullRenderState;

    if (allowDeferredAudio && !effectiveSkipAudio) {
      const splitAudio = splitRenderableAudio(nextRenderState.audio);
      const { renderableAudio } = splitAudio;
      missingAudioKeys = getMissingDecodedAudioKeys(requestedAudioKeys);

      if (splitAudio.missingAudioKeys.length > 0) {
        const decodableMissingAudioKeys = getDecodableAudioKeys(
          splitAudio.missingAudioKeys,
        );
        if (
          ((nextRenderState.animations?.length ?? 0) > 0 ||
            hasUnavailableAudioEffectTarget(
              nextRenderState,
              splitAudio.missingAudioElementIds,
            )) &&
          decodableMissingAudioKeys.length ===
            splitAudio.missingAudioKeys.length
        ) {
          deferredFullRenderState = nextRenderState;
        }
        const audioFallbackRenderState = {
          ...nextRenderState,
          audio: renderableAudio,
        };
        if (Array.isArray(nextRenderState.audioEffects)) {
          audioFallbackRenderState.audioEffects = filterAvailableAudioEffects(
            nextRenderState,
            splitAudio.missingAudioElementIds,
          );
        }
        nextRenderState = audioFallbackRenderState;
        retainedAudioKeys = getRenderStateAudioKeys(nextRenderState);
      }

      if (missingAudioKeys.length > 0) {
        scheduleDeferredAudioRender(missingAudioKeys, deferredFullRenderState);
      } else {
        invalidateDeferredAudioRender();
      }
    }

    if (deferredFullRenderState) {
      return;
    }

    nextRenderState = omitUnloadedVideos({
      ...nextRenderState,
      animations: nextRenderState?.animations || [],
    });
    if (!routeGraphics) {
      return;
    }

    const rendered =
      engineAudioEffectsMode === "snapshot"
        ? drawGraphicsState(nextRenderState, {
            audioEffectsMode: "snapshot",
          })
        : drawGraphicsState(nextRenderState);
    // render() is async. Left alone, a failed render is only an anonymous
    // unhandled rejection, so hand it to the owner when there is one.
    Promise.resolve(rendered).catch((error) => {
      if (!onRenderError) {
        throw error;
      }
      onRenderError(error);
    });
    void pruneDecodedAudioCache(retainedAudioKeys);
  };

  const disableTextRevealingEffects = (elements = []) => {
    if (!Array.isArray(elements) || elements.length === 0) {
      return elements;
    }

    return elements.map((element) => {
      if (!element || typeof element !== "object") {
        return element;
      }

      const nextElement = {
        ...element,
      };

      if (nextElement.type === "text-revealing") {
        nextElement.revealEffect = "none";
      }

      if (
        Array.isArray(nextElement.children) &&
        nextElement.children.length > 0
      ) {
        nextElement.children = disableTextRevealingEffects(
          nextElement.children,
        );
      }

      return nextElement;
    });
  };

  const runWithSuppressedEngineRenderEffects = (callback) => {
    suppressedEngineRenderEffects += 1;
    try {
      return callback();
    } finally {
      suppressedEngineRenderEffects -= 1;
    }
  };

  const enqueueInteractionActions = (actions, eventContext) => {
    actionQueue = actionQueue
      .then(() => {
        return runInteractionActions(actions, eventContext);
      })
      .catch((error) => {
        console.error("[graphicsService] Failed to process interaction", error);
      });
  };

  const clearPendingClickInteraction = (interactionId) => {
    const timeoutId = pendingClickInteractionTimeouts.get(interactionId);
    if (timeoutId === undefined) {
      return;
    }

    clearTimeout(timeoutId);
    pendingClickInteractionTimeouts.delete(interactionId);
  };

  const clearAllPendingClickInteractions = () => {
    for (const timeoutId of pendingClickInteractionTimeouts.values()) {
      clearTimeout(timeoutId);
    }
    pendingClickInteractionTimeouts = new Map();
  };

  const scheduleClickInteraction = (actions, eventContext) => {
    const interactionId = eventContext?._event?.id ?? "__unknown__";
    clearPendingClickInteraction(interactionId);

    // Route Graphics currently emits the generic click path on right mouse
    // release for some element plugins. Delay left-click processing one task
    // so a same-element rightClick can cancel it.
    const timeoutId = setTimeout(() => {
      pendingClickInteractionTimeouts.delete(interactionId);
      enqueueInteractionActions(actions, eventContext);
    }, 0);

    pendingClickInteractionTimeouts.set(interactionId, timeoutId);
  };

  const waitUntilReady = async () => {
    await graphicsLifecycleQueue;
    if (!routeGraphicsInitPromise) {
      return;
    }

    await routeGraphicsInitPromise;
  };

  const runWithNonPassiveWheelListeners = async (callback) => {
    const addEventListener =
      typeof EventTarget === "undefined"
        ? undefined
        : EventTarget.prototype?.addEventListener;

    if (!addEventListener) {
      return await callback();
    }

    EventTarget.prototype.addEventListener = function (
      type,
      listener,
      options,
    ) {
      if (
        type === "wheel" &&
        options &&
        typeof options === "object" &&
        options.passive === true &&
        options.capture === true
      ) {
        return addEventListener.call(this, type, listener, {
          ...options,
          passive: false,
        });
      }

      return addEventListener.call(this, type, listener, options);
    };

    try {
      return await callback();
    } finally {
      EventTarget.prototype.addEventListener = addEventListener;
    }
  };

  const attachCanvas = async (canvas) => {
    if (!routeGraphics?.canvas || !canvas) {
      return;
    }

    const currentParent = routeGraphics.canvas.parentNode;
    if (currentParent && currentParent !== canvas) {
      currentParent.removeChild(routeGraphics.canvas);
    }

    if (
      canvas.children.length > 0 &&
      canvas.children[0] !== routeGraphics.canvas
    ) {
      canvas.removeChild(canvas.children[0]);
    }

    routeGraphics.canvas.style.width = "100%";
    routeGraphics.canvas.style.height = "100%";
    routeGraphics.canvas.style.display = "block";

    if (routeGraphics.canvas.parentNode !== canvas) {
      canvas.appendChild(routeGraphics.canvas);
    }
  };

  const initGraphicsOnce = (options = {}) =>
    queueGraphicsLifecycle(async () => {
      options.signal?.throwIfAborted();
      if (routeGraphicsInitPromise) {
        await routeGraphicsInitPromise;
      }

      if (destroyRuntimePromise) {
        await destroyRuntimePromise;
      }

      if (routeGraphics) {
        await runDestroyRuntime();
      }

      options.signal?.throwIfAborted();
      let activeRouteGraphics;
      let rendererInitialization;
      routeGraphicsInitPromise = (async () => {
        ticker = new Ticker();
        ticker.start();
        const { canvas, beforeHandleActions: onBeforeHandleActions } = options;
        const { width: renderWidth, height: renderHeight } =
          requireProjectResolution(
            {
              width: options.width,
              height: options.height,
            },
            "Graphics runtime resolution",
          );
        beforeHandleActions = onBeforeHandleActions;
        onPlaybackError = options.onPlaybackError;
        enginePlaybackHeld = false;
        actionQueue = Promise.resolve();
        assetLoadQueue = Promise.resolve();
        assetLoadRuntimeVersion += 1;
        invalidateDeferredAudioRender();
        clearAllPendingClickInteractions();
        runtimeInteractionsEnabled = true;
        loadedAssetTypes = new Map();
        lastGraphicsRender = undefined;
        drawnGraphicsState = undefined;
        shownTextReveals = new Map();
        pictureRestore = undefined;
        pictureRestoreRequested = false;
        releasedPicturesReloaded = false;
        directPictureSources = new Map();
        pictureMemory = options.freeUnusedPictures
          ? createPictureMemory({ limitBytes: pictureMemoryLimitBytes })
          : undefined;
        waitingPictureFreeing = undefined;
        checkedPictures = new Set();
        assetBufferManager = createAssetBufferManager();
        // Media playback can remain pending until the browser produces audio.
        // It must not hold up canvas creation, asset loading, or teardown.
        if (audioOutput) {
          void audioOutput.resume().catch((error) => {
            console.error(
              "[graphicsService] Failed to start audio output",
              error,
            );
            onAudioOutputError?.(error);
          });
        }
        const plugins = await runAsyncOperation(loadGraphicsEnginePlugins, {
          signal: options.signal,
          label: "Load graphics plugins",
        });

        await runWithNonPassiveWheelListeners(() =>
          runAsyncOperation(
            () => {
              activeRouteGraphics = createRouteGraphics();
              routeGraphics = activeRouteGraphics;
              rendererInitialization = Promise.resolve().then(() =>
                activeRouteGraphics.init({
                  width: renderWidth,
                  height: renderHeight,
                  plugins,
                  eventHandler: (eventName, payload) => {
                    if (
                      routeGraphics !== activeRouteGraphics ||
                      options.signal?.aborted
                    )
                      return;
                    if (eventName === "rendererContextRestored") {
                      void restoreLostPictures();
                      return;
                    }
                    const eventId = payload?._event?.id;
                    const actions = getRuntimeEventActions(payload);
                    const layoutEditorDragTarget =
                      isLayoutEditorDragTarget(eventId);
                    if (eventName === "dragMove") {
                      if (layoutEditorDragTarget) {
                        subject.dispatch(
                          "border-drag-move",
                          createLayoutEditorDragPayload(payload, {
                            includePosition: true,
                          }),
                        );
                      }
                    } else if (eventName === "dragStart") {
                      if (layoutEditorDragTarget) {
                        subject.dispatch(
                          "border-drag-start",
                          createLayoutEditorDragPayload(payload),
                        );
                      }
                    } else if (eventName === "dragEnd") {
                      if (layoutEditorDragTarget) {
                        subject.dispatch(
                          "border-drag-end",
                          createLayoutEditorDragPayload(payload),
                        );
                      }
                    }

                    if (
                      eventName === "renderComplete" &&
                      payload?.aborted !== true &&
                      !pictureRestore
                    ) {
                      pictureMemory?.stateCompleted(isLoadedPicture);
                    }

                    if (!runtimeInteractionsEnabled) {
                      return;
                    }

                    if (!engine) {
                      return;
                    }

                    if (eventName === "renderComplete") {
                      // While the pictures are loaded anew the stage is
                      // empty, and that is not the line having finished.
                      if (payload?.aborted === true || pictureRestore) {
                        return;
                      }
                      runEnginePlayback(() =>
                        engine.handleActions({ markLineCompleted: {} }),
                      );
                      return;
                    }

                    if (actions && engine) {
                      const eventContext = createRuntimeEventContext(payload);

                      const interactionId =
                        eventContext?._event?.id ?? "__unknown__";

                      if (isRuntimeRightClickEvent(eventName)) {
                        clearPendingClickInteraction(interactionId);
                        enqueueInteractionActions(actions, eventContext);
                        return;
                      }

                      if (eventName === "click") {
                        scheduleClickInteraction(actions, eventContext);
                        return;
                      }

                      enqueueInteractionActions(actions, eventContext);
                    }
                  },
                }),
              );
              return rendererInitialization;
            },
            {
              signal: options.signal,
              label: "Initialize graphics",
            },
          ),
        );

        options.signal?.throwIfAborted();
        if (canvas) {
          await attachCanvas(canvas);
        }
      })();

      try {
        await routeGraphicsInitPromise;
      } catch (error) {
        // Invalidate this session immediately, but never destroy Pixi while
        // Application.init is pending. Its renderer does not exist yet.
        routeGraphics = undefined;
        if (rendererInitialization) {
          const destroyFailedRenderer = () => {
            activeRouteGraphics.setAnimationPlaybackMode?.("manual");
            activeRouteGraphics.destroy();
          };
          // Use the underlying promise, including rejection, rather than the
          // abortable wait. Cleanup owns only this renderer, not its replacement.
          void rendererInitialization
            .then(destroyFailedRenderer, destroyFailedRenderer)
            .catch((cleanupError) => {
              console.error(
                "[graphicsService] Failed to release abandoned renderer",
                cleanupError,
              );
            });
        }
        try {
          await runDestroyRuntime();
        } catch (cleanupError) {
          console.error(
            "[graphicsService] Failed to release initialization resources",
            cleanupError,
          );
        }
        throw error;
      } finally {
        routeGraphicsInitPromise = undefined;
      }
    });

  // A context that cannot be created may only be refused for the moment, such
  // as while the graphics process restarts or memory is short, so starting is
  // tried again after short pauses before the device is given up on. The owner
  // hears about a device that cannot show graphics once, after the last try.
  const initGraphics = async (options = {}) => {
    for (let retry = 0; ; retry += 1) {
      try {
        return await initGraphicsOnce(options);
      } catch (error) {
        const delayMs = startRetryDelaysMs[retry];
        if (isGraphicsContextCreationError(error) && delayMs !== undefined) {
          console.warn(
            "[graphicsService] Graphics did not start, trying again",
            error,
          );
          await waitBeforeGraphicsRetry(delayMs, options.signal);
          continue;
        }

        if (isGraphicsUnavailableError(error)) {
          onGraphicsUnavailable?.(error);
        }
        throw error;
      }
    }
  };

  return {
    init: initGraphics,
    // With `onlyWhileNeeded`, a picture or video that no owner needs any more
    // (see setNeededAssets) when its turn comes is left out, without an error.
    loadAssets: async (assets, options = {}) => {
      await runAsyncOperation(waitUntilReady, {
        signal: options.signal,
        label: "Wait for graphics",
      });
      const runtimeVersion = assetLoadRuntimeVersion;
      const queuedLoad = assetLoadQueue.then(async () => {
        options.signal?.throwIfAborted();
        if (!options.onProgress)
          return runAssetLoad(assets, runtimeVersion, options);
        const entries = Object.entries(assets);
        let completed = 0;
        const failures = [];
        // Report the asset actually being decoded. Keep the shared queue so
        // background prefetch cannot interleave with this startup batch.
        for (const [fileId, asset] of entries) {
          options.signal?.throwIfAborted();
          options.onProgress({ completed, total: entries.length, fileId });
          try {
            await runAssetLoad({ [fileId]: asset }, runtimeVersion, options);
            completed += 1;
          } catch (error) {
            if (options.signal?.aborted || error.name === "TimeoutError")
              throw error;
            const failure = new Error(`Unable to load asset ${fileId}.`, {
              cause: error,
            });
            failure.fileId = fileId;
            failures.push(failure);
          }
        }
        options.onProgress({ completed, total: entries.length });
        if (failures.length)
          throw new AggregateError(failures, "Assets could not be loaded.");
      });
      assetLoadQueue = queuedLoad.catch(() => {});
      freeUnusedPictures();
      return runAsyncOperation(() => queuedLoad, {
        signal: options.signal,
        // Each asset/stage has its own deadline. This bounds time in the queue.
        timeoutMs:
          30_000 +
          Object.values(assets).reduce(
            (sum, asset) => sum + getAssetTimeoutMs(asset) * 4,
            0,
          ),
        label: "Wait for asset loading",
      });
    },
    extractBase64: async (label) => {
      if (!routeGraphics || typeof routeGraphics.extractBase64 !== "function") {
        return;
      }

      return await routeGraphics.extractBase64(label);
    },
    // The frame's pixels as a canvas, for callers that scale them, without
    // encoding a full-size PNG.
    extractCanvas: async (label) => await routeGraphics.extractCanvas(label),
    startCanvasVideoRecording: (options = {}) => {
      return startCanvasVideoRecording({
        ...options,
        canvas: routeGraphics?.canvas,
      });
    },
    getCanvas: () => routeGraphics?.canvas,
    hasLoadedAsset,
    // The file of a picture freed not long ago, as `{ buffer, type }` for
    // loadAssets, so that the caller need not read it from storage again.
    getFreedAssetSource: (key) => pictureMemory?.getFreedSource(key),
    // Says which files `owner`, any value of the caller's own, needs loaded
    // from now on, in place of those it said before. Say it before asking
    // whether they are loaded. Until then a file can be freed at any time,
    // unless the canvas shows it. It does nothing for graphics started without
    // `freeUnusedPictures`.
    setNeededAssets: ({ owner, fileIds }) => {
      pictureMemory?.setNeeded(owner, fileIds);
      freeUnusedPictures();
    },
    initRouteEngine: (projectData, options = {}) => {
      const routeEngineTicker = ensureTicker();
      engineGeneration += 1;
      const currentEngineGeneration = engineGeneration;
      enginePlaybackHeld = false;
      routeEngineProjectData = projectData;
      engineAudioEffectsMode = options.audioEffectsMode;
      enableGlobalKeyboardBindings =
        options.enableGlobalKeyboardBindings ?? true;
      const suppressRenderEffects = options.suppressRenderEffects === true;
      const onRenderState =
        typeof options.onRenderState === "function"
          ? options.onRenderState
          : undefined;
      const onSuppressedRenderState =
        typeof options.onSuppressedRenderState === "function"
          ? options.onSuppressedRenderState
          : undefined;
      const initialGlobal = options.initialGlobal ?? {};
      const namespace =
        typeof options.namespace === "string" && options.namespace.length > 0
          ? options.namespace
          : undefined;
      const persistence =
        options.persistence === false
          ? createNoopRouteEnginePersistence()
          : (options.persistence ??
            (namespace ? undefined : createNoopRouteEnginePersistence()));

      let routeEngine;
      const handleExternalEffects = createEffectsHandler({
        getEngine: () => routeEngine,
        routeGraphics: {
          render: (renderState) => {
            if (currentEngineGeneration !== engineGeneration) {
              return;
            }
            if (suppressedEngineRenderEffects > 0) {
              // The system state is a deep copy of the whole engine state,
              // story included. The scene editor makes several suppressed
              // renders per canvas update, so copying it here ran a large
              // project out of memory.
              onSuppressedRenderState?.({ renderState });
              return;
            }
            renderEngineState(renderState);
            onRenderState?.({
              renderState,
              systemState: routeEngine?.selectSystemState?.(),
            });
          },
        },
        namespace,
        persistence,
        ticker: onPlaybackError
          ? getPlaybackTicker(routeEngineTicker)
          : routeEngineTicker,
      });
      const handlePendingEffects = (effects) => {
        if (currentEngineGeneration !== engineGeneration) {
          return;
        }

        return handleExternalEffects(effects);
      };
      routeEngine = createRouteEngine({ handlePendingEffects });
      engine = routeEngine;
      const initEngine = () => {
        routeEngine.init({
          initialState: {
            global: initialGlobal,
            projectData,
          },
          namespace,
        });
      };

      if (suppressRenderEffects) {
        runWithSuppressedEngineRenderEffects(initEngine);
        return;
      }

      initEngine();
    },

    engineSelectPresentationState: () => {
      if (!engine) {
        return undefined;
      }
      return engine.selectPresentationState();
    },

    debugRouteEngineDialogueSpriteSupport: () => {
      return getRouteEngineDialogueSpriteSupportProbe();
    },

    engineSelectRenderState: () => {
      if (!engine) {
        return undefined;
      }
      return engine.selectRenderState();
    },

    engineSelectSectionLineChanges: (payload) => {
      if (!engine) {
        return [];
      }
      return engine.selectSectionLineChanges(payload);
    },

    engineSelectPresentationChanges: () => {
      if (!engine) {
        return undefined;
      }
      return engine.selectPresentationChanges();
    },

    ensureAudioAssetsLoaded,
    collectRenderStateAudioKeys: getRenderStateAudioKeys,
    warmRenderStateVideoAssets,
    isVideoReady,
    waitForVideosReady,

    engineRenderCurrentState: (options = {}) => {
      if (!engine || !routeGraphics) {
        return;
      }
      const {
        preserveAnimationPlayback = false,
        renderState: requestedRenderState,
        skipAudio = false,
        skipAnimations = false,
      } = options;
      let renderState = requestedRenderState ?? engine.selectRenderState();
      const loopingAnimations = skipAnimations
        ? selectLoopingUpdateAnimations(renderState?.animations)
        : [];
      const nextAnimationPlaybackMode =
        skipAnimations &&
        !preserveAnimationPlayback &&
        loopingAnimations.length === 0
          ? "manual"
          : "auto";
      routeGraphics.setAnimationPlaybackMode?.(nextAnimationPlaybackMode);
      const effectiveSkipAudio =
        skipAudio || isEngineAudioMuted || !audioAvailable;
      if (skipAnimations) {
        renderState = {
          ...renderState,
          animations: loopingAnimations,
          elements: disableTextRevealingEffects(renderState?.elements),
        };
      }
      renderEngineState(renderState, {
        skipAudio: effectiveSkipAudio,
      });
    },

    engineHandleActions: (actions, eventContext, options = {}) => {
      if (!engine) {
        return;
      }
      actions = normalizeRouteEngineActions(actions);
      syncRouteEngineProjectDataFromActions(actions);
      if (options.suppressRenderEffects) {
        return runWithSuppressedEngineRenderEffects(() => {
          engine.handleActions(actions, eventContext);
        });
      }
      engine.handleActions(actions, eventContext);
    },
    setEngineAudioMuted,
    setEnginePlaybackHeld,
    setRuntimeInteractionsEnabled,

    setAnimationPlaybackMode: (mode) => {
      routeGraphics?.setAnimationPlaybackMode?.(mode);
    },
    setAnimationTime: (timeMs) => {
      routeGraphics?.setAnimationTime?.(timeMs);
    },
    waitUntilReady,
    attachCanvas,
    render: (payload) => {
      let renderState = payload;
      if (!audioAvailable) {
        renderState = { ...payload, audio: [], audioEffects: [] };
      }
      if (!routeGraphics) {
        return undefined;
      }
      return drawGraphicsState(
        omitUnloadedVideos(
          sanitizeRenderStateInteractionSoundVolumes(
            renderState,
            !audioAvailable,
          ),
        ),
      );
    },
    parse: (payload) => routeGraphics?.parse(payload),
    hitTestElementBounds: (point) =>
      routeGraphics?.hitTestElementBounds(point) ?? [],
    // An owner leaving the page passes `onlyIfDetached`. The page can start
    // the next owner's graphics before this shut-down runs, and they must
    // stay. Graphics whose canvas is still in the page are that next owner's,
    // since the leaving owner's canvas went with it.
    destroy: ({ onlyIfDetached = false } = {}) =>
      queueGraphicsLifecycle(async () => {
        if (routeGraphicsInitPromise) {
          await routeGraphicsInitPromise.catch(() => {});
        }

        if (onlyIfDetached && routeGraphics?.canvas?.isConnected) {
          return;
        }

        await runDestroyRuntime();
      }),
  };
};
