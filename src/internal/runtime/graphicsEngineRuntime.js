const SAVE_ACTION_KEYS = new Set(["saveSlot", "saveSaveSlot"]);
const LOAD_ACTION_KEYS = new Set(["loadSlot", "loadSaveSlot"]);
const RIGHT_CLICK_EVENT_NAMES = new Set(["rightclick", "rightClick"]);
const THUMBNAIL_MAX_WIDTH = 400;
const THUMBNAIL_MAX_HEIGHT = 225;
const THUMBNAIL_FORMAT = "image/jpeg";
const THUMBNAIL_QUALITY = 0.75;

const findDisplayObjectByLabel = (parent, label) => {
  if (!parent || !Array.isArray(parent.children)) {
    return undefined;
  }

  return parent.children.find((child) => child?.label === label);
};

const destroyDisplayObject = (displayObject) => {
  if (!displayObject || displayObject.destroyed) {
    return;
  }

  displayObject.stop?.();
  displayObject.removeFromParent?.();
  displayObject.destroy?.({ children: true });
};

const replacePluginDisplay = async (plugin, params = {}) => {
  const { parent, prevElement, nextElement, signal } = params;

  if (signal?.aborted || parent?.destroyed) {
    return;
  }

  destroyDisplayObject(findDisplayObjectByLabel(parent, prevElement?.id));

  if (signal?.aborted || parent?.destroyed || !nextElement) {
    return;
  }

  return await plugin.add?.({
    ...params,
    element: nextElement,
  });
};

const isMissingPlayMethodError = (error) => {
  return (
    error instanceof TypeError &&
    /play is not a function/.test(error.message ?? "")
  );
};

export const createSafeSpritesheetAnimationPlugin = (plugin) => {
  if (!plugin) {
    return undefined;
  }

  return {
    ...plugin,
    update: async (params = {}) => {
      const displayObject = findDisplayObjectByLabel(
        params.parent,
        params.prevElement?.id,
      );

      if (displayObject && typeof displayObject.play !== "function") {
        return await replacePluginDisplay(plugin, params);
      }

      try {
        return await plugin.update?.(params);
      } catch (error) {
        if (!isMissingPlayMethodError(error)) {
          throw error;
        }

        return await replacePluginDisplay(plugin, params);
      }
    },
  };
};

export const createSafeSpritePlugin = (plugin) => {
  if (!plugin) {
    return undefined;
  }

  return {
    ...plugin,
    update: async (params = {}) => {
      const displayObject = findDisplayObjectByLabel(
        params.parent,
        params.prevElement?.id,
      );

      if (displayObject && typeof displayObject.play === "function") {
        return await replacePluginDisplay(plugin, params);
      }

      return await plugin.update?.(params);
    },
  };
};

export const loadGraphicsEnginePlugins = async () => {
  const routeGraphicsModule = await import("route-graphics");
  const spritesheetAnimationPlugin = Object.prototype.hasOwnProperty.call(
    routeGraphicsModule,
    "spritesheetAnimationPlugin",
  )
    ? routeGraphicsModule.spritesheetAnimationPlugin
    : undefined;
  const particlesPlugin = Object.prototype.hasOwnProperty.call(
    routeGraphicsModule,
    "particlesPlugin",
  )
    ? routeGraphicsModule.particlesPlugin
    : undefined;
  const {
    containerPlugin,
    inputPlugin,
    rectPlugin,
    sliderPlugin,
    soundPlugin,
    spritePlugin,
    textPlugin,
    textRevealingPlugin,
    tweenPlugin,
    videoPlugin,
  } = routeGraphicsModule;

  return {
    elements: [
      textPlugin,
      inputPlugin,
      rectPlugin,
      createSafeSpritePlugin(spritePlugin),
      sliderPlugin,
      containerPlugin,
      textRevealingPlugin,
      videoPlugin,
      particlesPlugin,
      createSafeSpritesheetAnimationPlugin(spritesheetAnimationPlugin),
    ].filter(Boolean),
    animations: [tweenPlugin].filter(Boolean),
    audio: [soundPlugin].filter(Boolean),
  };
};

export const isRuntimeRightClickEvent = (eventName) => {
  return RIGHT_CLICK_EVENT_NAMES.has(eventName);
};

export const getRuntimeEventActions = (payload = {}) => {
  if (payload?.actions && typeof payload.actions === "object") {
    return payload.actions;
  }

  if (
    payload?.payload?.actions &&
    typeof payload.payload.actions === "object"
  ) {
    return payload.payload.actions;
  }

  return undefined;
};

export const getRuntimeEventData = (payload = {}) => {
  return payload?._event;
};

export const createRuntimeEventContext = (payload = {}) => {
  const eventData = getRuntimeEventData(payload);
  if (!eventData) {
    return undefined;
  }

  return {
    _event: eventData,
  };
};

export const hasRuntimeSaveAction = (actions = {}) => {
  if (!actions || typeof actions !== "object" || Array.isArray(actions)) {
    return false;
  }

  if (actions.saveSlot || actions.saveSaveSlot) {
    return true;
  }

  const confirmDialog = actions.showConfirmDialog;
  if (!confirmDialog || typeof confirmDialog !== "object") {
    return false;
  }

  return (
    hasRuntimeSaveAction(confirmDialog.confirmActions) ||
    hasRuntimeSaveAction(confirmDialog.cancelActions)
  );
};

const getCanvasElement = (canvasRoot) => {
  if (!canvasRoot || typeof canvasRoot !== "object") {
    return;
  }

  if (typeof canvasRoot.toDataURL === "function") {
    return canvasRoot;
  }

  if (typeof canvasRoot.querySelector !== "function") {
    return;
  }

  return canvasRoot.querySelector("canvas") ?? undefined;
};

const getThumbnailDimensions = (sourceWidth, sourceHeight) => {
  if (!(sourceWidth > 0) || !(sourceHeight > 0)) {
    return;
  }

  const scale = Math.min(
    THUMBNAIL_MAX_WIDTH / sourceWidth,
    THUMBNAIL_MAX_HEIGHT / sourceHeight,
    1,
  );

  return {
    width: Math.max(1, Math.round(sourceWidth * scale)),
    height: Math.max(1, Math.round(sourceHeight * scale)),
  };
};

const renderThumbnailDataUrl = ({
  source,
  sourceWidth,
  sourceHeight,
  format = THUMBNAIL_FORMAT,
}) => {
  const thumbnailDimensions = getThumbnailDimensions(sourceWidth, sourceHeight);
  if (
    !thumbnailDimensions ||
    typeof document === "undefined" ||
    typeof document.createElement !== "function"
  ) {
    return;
  }

  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) {
    return;
  }

  canvas.width = thumbnailDimensions.width;
  canvas.height = thumbnailDimensions.height;
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);

  const thumbnailDataUrl = canvas.toDataURL(format, THUMBNAIL_QUALITY);
  canvas.remove?.();
  return thumbnailDataUrl;
};

const loadImageFromDataUrl = (value) => {
  return new Promise((resolve, reject) => {
    if (typeof Image !== "function") {
      reject(new Error("Image constructor is unavailable"));
      return;
    }

    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Unable to load thumbnail image"));
    image.src = value;
  });
};

const createCanvasThumbnailDataUrl = (canvasElement) => {
  const thumbnailDataUrl = renderThumbnailDataUrl({
    source: canvasElement,
    sourceWidth: canvasElement.width,
    sourceHeight: canvasElement.height,
  });

  return (
    thumbnailDataUrl ??
    canvasElement.toDataURL(THUMBNAIL_FORMAT, THUMBNAIL_QUALITY)
  );
};

const createDataUrlThumbnailImage = async (value) => {
  if (typeof value !== "string" || value.length === 0) {
    return;
  }

  try {
    const image = await loadImageFromDataUrl(value);
    return (
      renderThumbnailDataUrl({
        source: image,
        sourceWidth: image.naturalWidth || image.width,
        sourceHeight: image.naturalHeight || image.height,
      }) ?? value
    );
  } catch {
    return value;
  }
};

// The current frame's thumbnail, scaled straight from its pixels, without
// encoding and decoding a full-size PNG first.
export const captureGraphicsThumbnailImage = async (graphicsService) => {
  const frame = await graphicsService.extractCanvas();
  return renderThumbnailDataUrl({
    source: frame,
    sourceWidth: frame.width,
    sourceHeight: frame.height,
  });
};

// A thumbnail of one element of the frame alone, such as a visual, framed as
// the whole screen. It is a PNG, so that the screen around the element stays
// transparent.
export const captureGraphicsElementThumbnailImage = async (
  graphicsService,
  label,
) => {
  const frame = await graphicsService.extractCanvas(label);
  return renderThumbnailDataUrl({
    source: frame,
    sourceWidth: frame.width,
    sourceHeight: frame.height,
    format: "image/png",
  });
};

export const captureCanvasThumbnailImage = async (
  graphicsService,
  canvasRoot,
) => {
  if (typeof graphicsService?.extractBase64 === "function") {
    const fullSizeImage = await captureCanvasImage(graphicsService, canvasRoot);
    return await createDataUrlThumbnailImage(fullSizeImage);
  }

  const canvasElement = getCanvasElement(canvasRoot);
  if (!canvasElement || typeof canvasElement.toDataURL !== "function") {
    return;
  }

  try {
    return createCanvasThumbnailDataUrl(canvasElement);
  } catch {
    return;
  }
};

const captureCanvasElementImage = (canvasRoot) => {
  const canvasElement = getCanvasElement(canvasRoot);
  if (!canvasElement || typeof canvasElement.toDataURL !== "function") {
    return;
  }

  try {
    return canvasElement.toDataURL();
  } catch {
    return;
  }
};

// Everything the canvas shows, including a menu opened over the story. A save
// slot's thumbnail uses captureCanvasImage instead, which leaves the menu out.
export const captureCanvasScreenImage = async (graphicsService, canvasRoot) => {
  if (typeof graphicsService?.extractBase64 === "function") {
    try {
      const extracted = await graphicsService.extractBase64();
      if (typeof extracted === "string" && extracted.length > 0) {
        return extracted;
      }
    } catch {
      // Fall back to DOM canvas capture below.
    }
  }

  return captureCanvasElementImage(canvasRoot);
};

export const captureCanvasImage = async (graphicsService, canvasRoot) => {
  if (typeof graphicsService?.extractBase64 === "function") {
    try {
      const extracted = await graphicsService.extractBase64("story");
      if (typeof extracted === "string" && extracted.length > 0) {
        return extracted;
      }
    } catch {
      try {
        const extracted = await graphicsService.extractBase64();
        if (typeof extracted === "string" && extracted.length > 0) {
          return extracted;
        }
      } catch {
        // Fall back to DOM canvas capture below.
      }
    }
  }

  return captureCanvasElementImage(canvasRoot);
};

const getDataUrlMimeType = (value) => {
  if (typeof value !== "string" || !value.startsWith("data:")) {
    return;
  }

  const mimeType = value.slice("data:".length).split(";")[0];
  return mimeType || undefined;
};

// A Slot Id of _event.slotId, which the help text used to suggest, means the
// clicked item's slot, as Auto does. A confirm dialog's actions run on the
// click on its button, which has no slot, so it is filled like Auto.
const isAutoSlot = (value) => value === undefined || value === "_event.slotId";

const fillSlotBinding = (payload, slotBinding, fieldName) => {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return;
  }

  if (!isAutoSlot(payload.slotId) || !isAutoSlot(payload.slot)) {
    return;
  }

  if (slotBinding === undefined) {
    return;
  }

  payload[fieldName] = slotBinding;
};

const fillThumbnailImage = (payload, thumbnailImage) => {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return;
  }

  if (payload.thumbnailImage !== undefined || thumbnailImage === undefined) {
    return;
  }

  payload.thumbnailImage = thumbnailImage;
};

export const applyRuntimeActionContext = (
  actions,
  { slotBinding, thumbnailImage } = {},
) => {
  if (!actions || typeof actions !== "object" || Array.isArray(actions)) {
    return actions;
  }

  Object.entries(actions).forEach(([actionName, payload]) => {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return;
    }

    if (actionName === "showConfirmDialog") {
      applyRuntimeActionContext(payload.confirmActions, {
        slotBinding,
        thumbnailImage,
      });
      applyRuntimeActionContext(payload.cancelActions, {
        slotBinding,
        thumbnailImage,
      });
      return;
    }

    if (SAVE_ACTION_KEYS.has(actionName)) {
      fillSlotBinding(
        payload,
        slotBinding,
        actionName === "saveSlot" ? "slotId" : "slot",
      );
      fillThumbnailImage(payload, thumbnailImage);
      return;
    }

    if (LOAD_ACTION_KEYS.has(actionName)) {
      fillSlotBinding(
        payload,
        slotBinding,
        actionName === "loadSlot" ? "slotId" : "slot",
      );
    }
  });

  return actions;
};

const isMissingSlotId = (slotId) =>
  slotId === undefined || slotId === null || slotId === "";

// A Save Slot or Load Slot action left on Auto gets its slot from the save or
// load slot item that was clicked. Anywhere else, such as a title screen Load
// button or a key, it has no slot and Route Engine would throw, so the action
// is left out and saves or loads nothing.
const removeSlotActionsWithoutSlot = (actions) => {
  if (!actions || typeof actions !== "object" || Array.isArray(actions)) {
    return;
  }

  for (const [actionName, payload] of Object.entries(actions)) {
    if (actionName === "showConfirmDialog") {
      removeSlotActionsWithoutSlot(payload?.confirmActions);
      removeSlotActionsWithoutSlot(payload?.cancelActions);
      continue;
    }

    if (
      (actionName === "saveSlot" || actionName === "loadSlot") &&
      isMissingSlotId(payload?.slotId)
    ) {
      console.warn(
        `[runtime] Skipped ${actionName}: it has no slot outside a save or load slot item.`,
      );
      delete actions[actionName];
    }
  }
};

const EVENT_BINDING = "_event";

// Payloads whose bindings Route Engine does not resolve with the rest of the
// action: a confirm dialog's or a form's actions run on a later click, project
// data is used as it is, and the actions below run from inside the action.
const LATER_EVENT_BINDING_KEYS = new Map([
  ["conditional", new Set(["branches"])],
  ["updateProjectData", new Set(["projectData"])],
  ["showConfirmDialog", new Set(["confirmActions", "cancelActions"])],
  ["form", new Set(["submitActions", "cancelActions"])],
  ["submitForm", new Set(["actions"])],
  ["cancelForm", new Set(["actions"])],
]);

// Route Engine reads only the event's own properties, and a null value counts
// as found.
const canResolveEventBinding = (binding, eventData) => {
  if (eventData === undefined || eventData === null) {
    return false;
  }

  if (binding === EVENT_BINDING) {
    return true;
  }

  let value = eventData;
  for (const key of binding.slice(EVENT_BINDING.length + 1).split(".")) {
    if (value === undefined || value === null || !Object.hasOwn(value, key)) {
      return false;
    }
    value = value[key];
  }

  return value !== undefined;
};

const findUnresolvedEventBinding = (value, eventData, parentKey) => {
  if (typeof value === "string") {
    const isBinding =
      value === EVENT_BINDING || value.startsWith(`${EVENT_BINDING}.`);
    return isBinding && !canResolveEventBinding(value, eventData)
      ? value
      : undefined;
  }

  if (Array.isArray(value)) {
    for (const entry of value) {
      const binding = findUnresolvedEventBinding(entry, eventData, parentKey);
      if (binding) {
        return binding;
      }
    }
    return undefined;
  }

  if (!value || typeof value !== "object") {
    return undefined;
  }

  const laterKeys = LATER_EVENT_BINDING_KEYS.get(parentKey);
  for (const [key, entry] of Object.entries(value)) {
    if (laterKeys?.has(key)) {
      continue;
    }
    const binding = findUnresolvedEventBinding(entry, eventData, key);
    if (binding) {
      return binding;
    }
  }
  return undefined;
};

// Route Engine runs these actions with their payloads as they are, apart from
// a music action's audio effects.
const LITERAL_PAYLOAD_ACTIONS = new Set([
  "background",
  "bgm",
  "character",
  "choice",
  "cleanAll",
  "control",
  "dialogue",
  "form",
  "layout",
  "screen",
  "sfx",
  "visual",
  "voice",
]);

const getEventBindingPayload = (actionName, payload) => {
  if (actionName === "bgm") {
    return payload?.audioEffects;
  }

  // Route Engine resolves only the outcome it draws.
  if (actionName === "random") {
    return undefined;
  }

  return LITERAL_PAYLOAD_ACTIONS.has(actionName) ? undefined : payload;
};

// Actions that Route Engine runs from inside another action, with the same
// event: a conditional's branches, a random outcome, and a submitted or
// cancelled form's actions.
const getNestedActions = (actionName, payload) => {
  if (actionName === "conditional") {
    return payload?.branches?.map((branch) => branch?.actions) ?? [];
  }

  if (actionName === "random") {
    return (
      payload?.distribution?.outcomes?.map((outcome) => outcome?.actions) ?? []
    );
  }

  if (actionName === "submitForm" || actionName === "cancelForm") {
    return [payload?.actions];
  }

  return [];
};

// An action can take a value from the event that runs it, such as Current
// Value, which is a slider's new value, or _event.slotId, the slot of the save
// or load slot item that was clicked. A click or key that has no such value
// would make Route Engine throw, so the action is left out and does nothing.
const removeActionsWithUnresolvedEventBindings = (actions, eventData) => {
  if (!actions || typeof actions !== "object" || Array.isArray(actions)) {
    return;
  }

  for (const [actionName, payload] of Object.entries(actions)) {
    for (const nestedActions of getNestedActions(actionName, payload)) {
      removeActionsWithUnresolvedEventBindings(nestedActions, eventData);
    }
    const binding = findUnresolvedEventBinding(
      getEventBindingPayload(actionName, payload),
      eventData,
      actionName,
    );
    if (binding) {
      console.warn(
        `[runtime] Skipped ${actionName}: the event that ran it has no ${binding}.`,
      );
      delete actions[actionName];
    }
  }
};

export const prepareRuntimeInteractionActions = (actions, eventData) => {
  if (!actions || typeof actions !== "object" || Array.isArray(actions)) {
    return actions;
  }

  const preparedActions = structuredClone(actions);
  const slotBinding = eventData?.slotId;

  applyRuntimeActionContext(preparedActions, {
    slotBinding,
  });
  removeSlotActionsWithoutSlot(preparedActions);
  removeActionsWithUnresolvedEventBindings(preparedActions, eventData);

  return preparedActions;
};

export const preloadRuntimeThumbnailImage = async (graphicsService, value) => {
  if (
    !graphicsService ||
    typeof value !== "string" ||
    !value.startsWith("data:") ||
    typeof graphicsService.loadAssets !== "function"
  ) {
    return;
  }

  if (typeof graphicsService.hasLoadedAsset === "function") {
    const hasLoaded = graphicsService.hasLoadedAsset(value);
    if (hasLoaded) {
      return;
    }
  }

  await graphicsService.loadAssets({
    [value]: {
      source: "url",
      url: value,
      type: getDataUrlMimeType(value) ?? "image/jpeg",
    },
  });
};

export const preloadRuntimeSaveSlotImages = async (
  graphicsService,
  saveSlots = {},
) => {
  if (!saveSlots || typeof saveSlots !== "object" || Array.isArray(saveSlots)) {
    return {
      attempted: 0,
      failed: 0,
    };
  }

  const images = Array.from(
    new Set(
      Object.values(saveSlots)
        .map((saveSlot) => saveSlot?.image ?? saveSlot?.thumbnailImage)
        .filter(
          (value) => typeof value === "string" && value.startsWith("data:"),
        ),
    ),
  );

  let failed = 0;

  for (const image of images) {
    try {
      await preloadRuntimeThumbnailImage(graphicsService, image);
    } catch {
      failed += 1;
    }
  }

  return {
    attempted: images.length,
    failed,
  };
};

export const prepareRuntimeInteractionExecution = async ({
  actions,
  eventContext,
  graphicsService,
  canvasRoot,
  resolveEventBindings,
  captureThumbnail = "save-only",
  swallowThumbnailPreloadError = false,
} = {}) => {
  const eventData = eventContext?._event;
  const preparedActions = prepareRuntimeInteractionActions(actions, eventData);
  const shouldCaptureThumbnail =
    captureThumbnail === "always" ||
    (captureThumbnail === "save-only" && hasRuntimeSaveAction(preparedActions));
  let thumbnailImage;
  let thumbnailPreloadError;

  if (shouldCaptureThumbnail) {
    thumbnailImage = await captureCanvasThumbnailImage(
      graphicsService,
      canvasRoot,
    );
  }

  applyRuntimeActionContext(preparedActions, {
    thumbnailImage,
  });

  if (thumbnailImage) {
    try {
      await preloadRuntimeThumbnailImage(graphicsService, thumbnailImage);
    } catch (error) {
      if (!swallowThumbnailPreloadError) {
        throw error;
      }

      thumbnailPreloadError = error;
    }
  }

  const resolvedActions =
    typeof resolveEventBindings === "function"
      ? resolveEventBindings(preparedActions, eventData)
      : undefined;

  return {
    eventData,
    preparedActions,
    resolvedActions,
    thumbnailImage,
    thumbnailPreloadError,
  };
};
