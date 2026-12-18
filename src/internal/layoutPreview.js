import { parseAndRender } from "jempl";
import { formatDate, resolveLayoutReferences } from "route-engine-js";
import { getFontFaceWeightDescriptor } from "./fontCapabilities.js";
import { DEFAULT_PREVIEW_SAMPLE_TEXT } from "./layoutEditorPreview/layoutEditorPreviewSampleText.js";
import { createSavedLayoutPreviewData } from "./layoutEditorPreview/layoutEditorPreviewValues.js";
import { getParticleSettleMs } from "./particlePreview.js";
import {
  buildLayoutElements,
  extractFileIdsFromRenderState,
} from "./project/layout.js";
import { toHierarchyStructure } from "./project/tree.js";
import { requireProjectResolution } from "./projectResolution.js";
import { getScaledResourceSize } from "./resourceScale.js";
import { resolveSpritesheetSize } from "./spritesheets.js";

// What a layout draws with its preview data, as the layout editor shows it.
// The editor's canvas adds its selection chrome on top, and a layout's
// thumbnail is drawn from it.

export const formatLayoutPreviewDate = formatDate;
const jemplFunctions = {
  formatDate: formatLayoutPreviewDate,
};

const toElementList = (elements) => {
  if (Array.isArray(elements)) {
    return elements.filter(Boolean);
  }

  return elements ? [elements] : [];
};

const toPlainObject = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }

  return value;
};

const toArray = (value) => {
  return Array.isArray(value) ? value : [];
};

const resolveFontAssetType = (fileName = "") => {
  if (fileName.endsWith(".woff2")) {
    return "font/woff2";
  }

  if (fileName.endsWith(".woff")) {
    return "font/woff";
  }

  if (fileName.endsWith(".ttf")) {
    return "font/ttf";
  }

  if (fileName.endsWith(".otf")) {
    return "font/otf";
  }

  return "font/ttf";
};

export const createFontAssetMetadataByFileId = (fontsItems = {}) => {
  const fontAssetMetadataByFileId = {};

  for (const fontItem of Object.values(fontsItems)) {
    const fileId = fontItem?.fileId;
    if (!fileId) {
      continue;
    }

    fontAssetMetadataByFileId[fileId] = {
      type: resolveFontAssetType(fontItem.name || ""),
      fontWeightDescriptor: getFontFaceWeightDescriptor(fontItem),
    };
  }

  return fontAssetMetadataByFileId;
};

const normalizeHistoryDialogueItem = (item) => {
  const nextItem = toPlainObject(item);
  const nextContent = toArray(nextItem.content);
  const firstContentItem = toPlainObject(nextContent[0]);

  return {
    ...nextItem,
    characterName: nextItem.characterName ?? "",
    text: nextItem.text ?? firstContentItem.text ?? "",
  };
};

// When the preview data has no history lines, the layout draws two from
// `sampleText`.
const normalizeLayoutEditorPreviewData = (
  previewData = {},
  sampleText = DEFAULT_PREVIEW_SAMPLE_TEXT,
) => {
  const nextPreviewData = toPlainObject(previewData);
  const nextRuntime = toPlainObject(nextPreviewData.runtime);
  const nextDialogue = toPlainObject(nextPreviewData.dialogue);
  const nextDialogueCharacter = toPlainObject(nextDialogue.character);
  const nextChoice = toPlainObject(nextPreviewData.choice);
  const nextConfirmDialog = toPlainObject(nextPreviewData.confirmDialog);
  const nextForm = toPlainObject(nextPreviewData.form);
  const dialogueContent = toArray(nextDialogue.content);
  const historyDialogue = toArray(nextPreviewData.historyDialogue);

  return {
    ...nextPreviewData,
    backgroundImageId:
      typeof nextPreviewData.backgroundImageId === "string" &&
      nextPreviewData.backgroundImageId.length > 0
        ? nextPreviewData.backgroundImageId
        : undefined,
    variables: toPlainObject(nextPreviewData.variables),
    form: {
      ...nextForm,
      values: toPlainObject(nextForm.values),
    },
    runtime: {
      ...nextRuntime,
      dialogueTextSpeed: nextRuntime.dialogueTextSpeed ?? 50,
      autoMode: nextRuntime.autoMode ?? false,
      skipMode: nextRuntime.skipMode ?? false,
      dialogueUIHidden: nextRuntime.dialogueUIHidden ?? false,
      isLineCompleted: nextRuntime.isLineCompleted ?? false,
      saveLoadPagination: nextRuntime.saveLoadPagination ?? 1,
      menuPage: nextRuntime.menuPage ?? "",
      menuEntryPoint: nextRuntime.menuEntryPoint ?? "",
      autoForwardDelay: nextRuntime.autoForwardDelay ?? 1000,
      skipUnseenText: nextRuntime.skipUnseenText ?? false,
      skipTransitionsAndAnimations:
        nextRuntime.skipTransitionsAndAnimations ?? false,
      soundVolume: nextRuntime.soundVolume ?? 50,
      musicVolume: nextRuntime.musicVolume ?? 50,
      muteAll: nextRuntime.muteAll ?? false,
    },
    dialogue: {
      ...nextDialogue,
      characterId:
        typeof nextDialogue.characterId === "string"
          ? nextDialogue.characterId
          : "",
      character: {
        ...nextDialogueCharacter,
        name: nextDialogueCharacter.name ?? "",
      },
      content:
        dialogueContent.length > 0
          ? dialogueContent
          : [
              {
                text: "",
              },
            ],
      lines: toArray(nextDialogue.lines),
    },
    choice: {
      ...nextChoice,
      items: toArray(nextChoice.items),
    },
    confirmDialog: {
      ...nextConfirmDialog,
      confirmActions: toPlainObject(nextConfirmDialog.confirmActions),
      cancelActions: toPlainObject(nextConfirmDialog.cancelActions),
    },
    historyDialogue:
      historyDialogue.length > 0
        ? historyDialogue.map(normalizeHistoryDialogueItem)
        : [
            {
              characterName: "Alice",
              text: sampleText.historyLines[0],
            },
            {
              characterName: "Bob",
              text: sampleText.historyLines[1],
            },
          ],
    saveSlots: toArray(nextPreviewData.saveSlots),
  };
};

const applyInputPreviewValues = (elements, formValues = {}) => {
  return toElementList(elements).map((element) => {
    const nextElement = {
      ...element,
    };

    if (
      nextElement.type === "input" &&
      typeof nextElement.field === "string" &&
      Object.hasOwn(formValues, nextElement.field)
    ) {
      nextElement.value = formValues[nextElement.field];
    }

    if (Array.isArray(nextElement.children)) {
      nextElement.children = applyInputPreviewValues(
        nextElement.children,
        formValues,
      );
    }

    return nextElement;
  });
};

const toPositiveNumber = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const createLayoutEditorPreviewBackgroundElement = ({
  previewData,
  repositoryState,
  resolution,
} = {}) => {
  const backgroundImageId = previewData?.backgroundImageId;
  if (!backgroundImageId) {
    return undefined;
  }

  const imageItem = repositoryState?.images?.items?.[backgroundImageId];
  if (imageItem?.type && imageItem.type !== "image") {
    return undefined;
  }

  const fileId = imageItem?.fileId;
  if (typeof fileId !== "string" || fileId.length === 0) {
    return undefined;
  }

  const resolutionWidth = toPositiveNumber(resolution?.width, undefined);
  const resolutionHeight = toPositiveNumber(resolution?.height, undefined);
  if (resolutionWidth === undefined || resolutionHeight === undefined) {
    return undefined;
  }

  const imageSize = getScaledResourceSize(imageItem);
  return {
    id: "layout-editor-preview-background",
    type: "sprite",
    src: fileId,
    fileType: imageItem?.fileType ?? "image/png",
    x: Math.round(resolutionWidth / 2),
    y: Math.round(resolutionHeight / 2),
    width: toPositiveNumber(imageSize.width, resolutionWidth),
    height: toPositiveNumber(imageSize.height, resolutionHeight),
    anchorX: 0.5,
    anchorY: 0.5,
  };
};

const createLayoutEditorPreviewCharacterSprite = ({
  previewData,
  repositoryState,
} = {}) => {
  const sprite = previewData.dialogue?.character?.sprite;
  if (!sprite?.items?.length) {
    return undefined;
  }

  const transform = repositoryState?.transforms?.items?.[sprite.transformId];
  const characters = Object.values(repositoryState?.characters?.items ?? {});
  const images = {};
  const spritesheets = {};
  const children = [];
  for (const item of sprite.items) {
    const resource = characters
      .map((character) => character.sprites?.items?.[item.resourceId])
      .find(Boolean);
    if (!resource?.fileId) {
      continue;
    }

    const child = {
      id: `layout-editor-preview-character-sprite-${item.id}`,
      x: 0,
      y: 0,
    };
    if (resource.type === "image") {
      images[item.resourceId] = resource;
      child.type = "sprite";
      child.imageId = item.resourceId;
      const { width, height } = getScaledResourceSize(resource);
      child.width = width;
      child.height = height;
    } else if (resource.type === "spritesheet") {
      spritesheets[item.resourceId] = resource;
      child.type = "spritesheet-animation";
      child.resourceId = item.resourceId;
      const { width, height } = resolveSpritesheetSize(resource);
      child.width = width;
      child.height = height;
    } else {
      continue;
    }
    children.push(child);
  }
  if (children.length === 0) {
    return undefined;
  }

  const { elements, resources } = buildLayoutElements(
    [
      {
        id: "layout-editor-preview-character-sprite",
        type: "container",
        x: transform?.x ?? 0,
        y: transform?.y ?? 0,
        anchorX: transform?.anchorX ?? 0,
        anchorY: transform?.anchorY ?? 0,
        scaleX: transform?.scaleX ?? 1,
        scaleY: transform?.scaleY ?? 1,
        rotation: transform?.rotation ?? 0,
        children,
      },
    ],
    images,
    { items: {} },
    { items: {} },
    { items: {} },
    {
      spritesheetsData: { items: spritesheets },
      filesData: repositoryState?.files,
    },
  );
  return resolveLayoutReferences(elements, { resources })[0];
};

const isHiddenLoopItem = (element) =>
  !!element &&
  typeof element === "object" &&
  !Array.isArray(element) &&
  Object.keys(element).length === 0;

// jempl renders each item of a repeated element whose `$when` is false, such
// as a hidden Save/Load Slot, as {}. Route Graphics cannot parse that, and the
// parent container then fails with "Width or height is missing".
const removeHiddenLoopItems = (elements) =>
  elements
    .filter((element) => !isHiddenLoopItem(element))
    .map((element) =>
      Array.isArray(element?.children)
        ? { ...element, children: removeHiddenLoopItems(element.children) }
        : element,
    );

const resolveLayoutPreviewElements = ({ elements, previewData } = {}) => {
  const normalizedPreviewData = normalizeLayoutEditorPreviewData(previewData);
  const renderedElements = removeHiddenLoopItems(
    toElementList(
      parseAndRender(toElementList(elements), normalizedPreviewData, {
        functions: jemplFunctions,
      }),
    ),
  );

  return applyInputPreviewValues(
    renderedElements,
    normalizedPreviewData.form.values,
  );
};

// The layout's elements, before its preview data fills them in. `mapElement`
// sees each element as it is built, as the editor's canvas uses to tell which
// authored element drew it.
export const createLayoutPreviewRenderState = ({
  layoutState,
  repositoryState,
  mapElement,
  videoRenderMode,
} = {}) => {
  const imageItems = repositoryState?.images?.items || {};
  const spritesheetsData = repositoryState?.spritesheets || {
    items: {},
    tree: [],
  };
  const soundsData = repositoryState?.sounds || {
    items: {},
    tree: [],
  };
  const particlesData = repositoryState?.particles || {
    items: {},
    tree: [],
  };
  const textStyleItems = repositoryState?.textStyles?.items || {};
  const colorsItems = repositoryState?.colors?.items || {};
  const fontsItems = repositoryState?.fonts?.items || {};
  const layoutHierarchyStructure = toHierarchyStructure(
    layoutState?.elements ?? { items: {}, tree: [] },
  );
  const { elements, resources } = buildLayoutElements(
    layoutHierarchyStructure,
    imageItems,
    { items: textStyleItems },
    { items: colorsItems },
    { items: fontsItems },
    {
      layoutId: layoutState?.id,
      layoutType: layoutState?.layoutType,
      layoutSchemaVersion: layoutState?.layoutSchemaVersion,
      filesData: repositoryState?.files,
      soundsData,
      particlesData,
      videosData: repositoryState?.videos,
      videoRenderMode,
      spritesheetsData,
      layoutsData: repositoryState?.layouts?.items || {},
      mapElement,
    },
  );

  return {
    renderStateElements: elements,
    resources,
    fontsItems,
  };
};

// What the layout draws with `previewData`: its elements, and the preview's
// background and character sprite, when it has them, to draw under and over
// them. `sampleText` fills in sample history lines the preview data lacks.
export const createLayoutPreviewElements = ({
  layoutState,
  repositoryState,
  previewData,
  resolution,
  mapElement,
  sampleText,
  videoRenderMode,
} = {}) => {
  const { renderStateElements, resources } = createLayoutPreviewRenderState({
    layoutState,
    repositoryState,
    mapElement,
    videoRenderMode,
  });
  const normalizedPreviewData = normalizeLayoutEditorPreviewData(
    previewData,
    sampleText,
  );
  const elements = resolveLayoutReferences(
    resolveLayoutPreviewElements({
      elements: renderStateElements,
      previewData: normalizedPreviewData,
    }),
    { resources },
  );

  return {
    elements,
    backgroundElement: createLayoutEditorPreviewBackgroundElement({
      previewData: normalizedPreviewData,
      repositoryState,
      resolution,
    }),
    characterSprite: createLayoutEditorPreviewCharacterSprite({
      previewData: normalizedPreviewData,
      repositoryState,
    }),
  };
};

// The type a layout is drawn as. Save and load screens share one.
export const toLayoutPreviewType = (layoutType) => {
  if (layoutType === "save" || layoutType === "load") {
    return "save-load";
  }

  return layoutType ?? "general";
};

// Text that types itself out is drawn in full, as the editor shows it once it
// has typed.
const showFullText = (elements) =>
  elements.map((element) => {
    const nextElement = { ...element };
    if (nextElement.type === "text-revealing") {
      nextElement.revealEffect = "none";
    }
    if (Array.isArray(nextElement.children)) {
      nextElement.children = showFullText(nextElement.children);
    }
    return nextElement;
  });

// A still picture shows a video as its thumbnail image, so the capture does
// not wait for a video frame and plays no sound.
const replaceVideosWithThumbnails = (elements, repositoryState) =>
  elements.map((element) => {
    let nextElement = { ...element };
    if (element.type === "video") {
      const {
        src,
        fileType: _fileType,
        loop: _loop,
        volume: _volume,
        ...common
      } = element;
      const video = Object.values(repositoryState.videos?.items ?? {}).find(
        (item) => item.type === "video" && item.fileId === src,
      );
      nextElement = { ...common, type: "container" };
      if (video?.thumbnailFileId) {
        nextElement.type = "sprite";
        nextElement.src = video.thumbnailFileId;
        nextElement.fileType =
          repositoryState.files?.items?.[video.thumbnailFileId]?.mimeType ??
          "image/jpeg";
      }
    }
    if (Array.isArray(nextElement.children)) {
      nextElement.children = replaceVideosWithThumbnails(
        nextElement.children,
        repositoryState,
      );
    }
    return nextElement;
  });

const collectElementsOfType = (elements, type) =>
  elements.flatMap((element) => [
    ...(element.type === type ? [element] : []),
    ...(Array.isArray(element.children)
      ? collectElementsOfType(element.children, type)
      : []),
  ]);

// Bump when a layout's preview starts drawing the same saved layout
// differently, so saved thumbnails are drawn again.
export const LAYOUT_THUMBNAIL_VERSION = 1;

// What a saved layout's thumbnail shows: the layout with its saved preview
// data, as the layout editor shows it in English when it opens, without its
// selection chrome, at the project's resolution, and the files that draws.
// Sounds are left out, since a still picture plays none.
export const createLayoutThumbnailSource = ({ item, repositoryState }) => {
  const resolution = requireProjectResolution(
    repositoryState.project?.resolution,
    "Project resolution",
  );
  const layoutState = {
    id: item.id,
    layoutType: toLayoutPreviewType(item.layoutType),
    layoutSchemaVersion: item.layoutSchemaVersion,
    elements: item.elements,
  };
  const { elements, backgroundElement, characterSprite } =
    createLayoutPreviewElements({
      layoutState,
      repositoryState,
      // The saved preview data, with what the editor's Preview fills in for
      // what is not saved, such as sample dialogue.
      previewData: createSavedLayoutPreviewData({
        layoutState,
        repositoryState,
        previewData: item.preview,
      }),
      resolution,
    });
  const renderedElements = replaceVideosWithThumbnails(
    showFullText(
      [backgroundElement, ...elements, characterSprite].filter(Boolean),
    ),
    repositoryState,
  );
  const fontAssets = createFontAssetMetadataByFileId(
    repositoryState.fonts?.items,
  );
  const assets = [];
  for (const {
    url: fileId,
    type,
    fontWeightDescriptor,
  } of extractFileIdsFromRenderState(renderedElements)) {
    const fontAsset = fontAssets[fileId];
    const fileType = fontAsset?.type ?? type;
    if (fileType.startsWith("audio/")) {
      continue;
    }
    const asset = { fileId, fileType };
    const weight = fontAsset?.fontWeightDescriptor ?? fontWeightDescriptor;
    if (weight !== undefined) {
      asset.fontWeightDescriptor = weight;
    }
    assets.push(asset);
  }

  const source = {
    width: resolution.width,
    height: resolution.height,
    renderState: { elements: renderedElements, animations: [] },
    assets,
  };
  // Particles move on the renderer's own clock, so they run for a while
  // before the thumbnail is taken, as long as the effect that shows its
  // particles soonest needs.
  const particleElements = collectElementsOfType(renderedElements, "particles");
  if (particleElements.length > 0) {
    source.settleMs = Math.min(
      ...particleElements.map((element) =>
        getParticleSettleMs(element.modules),
      ),
    );
  }
  return source;
};
