import { resolveResourceFileType } from "../resourceFileMetadata.js";
import {
  RESOURCE_SCALE_FIELDS,
  getScaledResourceSize,
} from "../resourceScale.js";
import { resolveLayoutReferences } from "route-engine-js";
import { getFirstTextStyleId } from "../../constants/textStyles.js";
import { toAlphanumericId } from "../layoutEditorElementRegistry.js";
import {
  createRenderableParticleData,
  isBuiltinParticleTextureName,
  isRenderableParticleTexture,
} from "../particles.js";
import {
  resolveSpritesheetAnimationFps,
  resolveSpritesheetFrameName,
  resolveSpritesheetSize,
} from "../spritesheets.js";
import {
  createDuplicateItemName,
  deleteTreeItem,
  filterTreeCollection,
  insertTreeItem,
  moveTreeItem,
  ROOT_TREE_PARENT_ID,
  toHierarchyStructure,
  updateTreeItem,
} from "./tree.js";
import { normalizeEngineActions } from "./engineActions.js";
import {
  getInteractionActions,
  getInteractionPayload,
  withInteractionPayload,
} from "./interactionPayload.js";
import { generateId } from "../id.js";
import { isSectionJumpActionType } from "../navigationActions.js";
import { DEFAULT_PROJECT_RESOLUTION } from "../projectResolution.js";
import { areEditHistoryValuesEqual } from "../editHistory.js";
import { toRouteGraphicsLayoutTextContent } from "../layoutTextContent.js";
import {
  isRightToLeftTextDirection,
  isVerticalTextWritingMode,
} from "../layoutTextWritingMode.js";
import { normalizeSaveLoadDateFormat } from "../saveLoadDateFormats.js";
import { toFontIds } from "../fontIds.js";
import { getFontFaceWeightDescriptor } from "../fontCapabilities.js";

const TEXT_NODE_TYPES = new Set([
  "text",
  "text-revealing",
  "text-ref-character-name",
  "text-revealing-ref-dialogue-content",
  "text-ref-choice-item-content",
  "text-ref-save-load-slot-date",
  "text-ref-dialogue-line-character-name",
  "text-ref-dialogue-line-content",
  "text-ref-history-line-character-name",
  "text-ref-history-line-content",
]);

const BASE_INTERACTION_KEYS = [
  "click",
  "rightClick",
  "scrollUp",
  "scrollDown",
  "hover",
];

const INPUT_INTERACTION_KEYS = [
  "change",
  "submit",
  "focusEvent",
  "blurEvent",
  "selectionChange",
  "compositionStart",
  "compositionUpdate",
  "compositionEnd",
];

export const CURRENT_LAYOUT_SCHEMA_VERSION = 2;
const LAYOUT_ROTATION_PRECISION = 100;

export const normalizeLayoutRotation = (value) => {
  if (!Number.isFinite(value)) {
    return value;
  }

  const roundingOffset = Math.sign(value) * Number.EPSILON;
  return (
    Math.round((value + roundingOffset) * LAYOUT_ROTATION_PRECISION) /
    LAYOUT_ROTATION_PRECISION
  );
};

import {
  combineLayoutConditions,
  compileSavedLayoutWhen,
  compileVisibilityCondition,
} from "../layoutConditions.js";
import { withResolvedResourceFileMetadata } from "../resourceFileMetadata.js";

const DIALOGUE_LINE_CONTENT = "${line.content}";
// The layout editor, new NVL layouts and the default template bind an NVL
// line's text element to its first run. A line with styled words has several
// runs, so that element is projected as the whole line.
const FIRST_RUN_DIALOGUE_LINE_TEXT = "${line.content[0].text}";

const TEXT_CONTENT_BY_TYPE = {
  "text-ref-character-name": "${dialogue.character.name}",
  "text-revealing-ref-dialogue-content": "${dialogue.content}",
  "text-ref-choice-item-content": "${item.content}",
  "text-ref-dialogue-line-character-name": "${line.characterName}",
  "text-ref-dialogue-line-content": DIALOGUE_LINE_CONTENT,
  "text-ref-history-line-character-name": "${item.characterName}",
  "text-ref-history-line-content": "${item.text}",
};

const TEXT_RENDER_TYPE_BY_TYPE = {
  "text-ref-character-name": "text",
  "text-revealing-ref-dialogue-content": "text-revealing",
  "text-ref-choice-item-content": "text",
  "text-ref-save-load-slot-date": "text",
  "text-ref-dialogue-line-character-name": "text",
  "text-ref-dialogue-line-content": "text",
  "text-ref-history-line-character-name": "text",
  "text-ref-history-line-content": "text",
};

const SPRITE_IMAGE_BY_TYPE = {
  "sprite-ref-save-load-slot-image": "${item.image}",
};

const SPRITE_RENDER_TYPE_BY_TYPE = {
  "sprite-ref-save-load-slot-image": "sprite",
};

const CHOICE_SINGLE_ITEM_CONTAINER_TYPE = "container-ref-choice-single-item";
const MAX_CHOICE_SINGLE_ITEM_INDEX = 19;

const normalizeChoiceSingleItemIndex = (value) => {
  const index = Number(value);

  if (!Number.isInteger(index) || index < 0) {
    return 0;
  }

  return Math.min(index, MAX_CHOICE_SINGLE_ITEM_INDEX);
};

const createChoiceSingleItemClickInteraction = (choiceItemIndex) => ({
  payload: {
    actions: `\${choice.items[${choiceItemIndex}].events.click.actions}`,
  },
});

const REPEATING_CONTAINER_CONFIG = {
  "container-ref-choice-item": {
    each: "item, i in choice.items",
    click: {
      payload: {
        actions: "${item.events.click.actions}",
      },
    },
  },
  "container-ref-save-load-slot": {
    each: "item, i in saveSlots",
  },
  "container-ref-dialogue-line": {
    each: "line, i in dialogue.lines",
  },
  "container-ref-history-line": {
    each: "item, i in historyDialogue",
  },
};

const SPECIAL_CONTAINER_INTERACTIONS = {
  "container-ref-confirm-dialog-ok": {
    click: {
      payload: {
        actions: "${confirmDialog.confirmActions}",
      },
    },
  },
  "container-ref-confirm-dialog-cancel": {
    click: {
      payload: {
        actions: "${confirmDialog.cancelActions}",
      },
    },
  },
};

const withInteractionEventData = (interaction, eventData) => {
  const normalizedInteraction = normalizeEngineActions(interaction);

  if (!eventData || typeof eventData !== "object" || Array.isArray(eventData)) {
    return normalizedInteraction;
  }

  if (
    !normalizedInteraction ||
    typeof normalizedInteraction !== "object" ||
    Array.isArray(normalizedInteraction) ||
    !Object.hasOwn(normalizedInteraction, "payload")
  ) {
    return normalizedInteraction;
  }

  const payload = getInteractionPayload(normalizedInteraction);
  const nextEventData =
    payload._event && typeof payload._event === "object"
      ? {
          ...payload._event,
          ...eventData,
        }
      : { ...eventData };

  return withInteractionPayload(normalizedInteraction, {
    ...payload,
    _event: nextEventData,
  });
};

const DEFAULT_TEXT_STYLE_RESOURCE = {
  fontSize: 24,
  fontWeight: "normal",
  fontStyle: "normal",
  lineHeight: 1.2,
  breakWords: true,
};

export const BASE_LAYOUT_KEYBOARD_OPTIONS = [
  { value: "enter", label: "Enter" },
  { value: "space", label: "Space" },
  { value: "esc", label: "Escape" },
  { value: "ctrl", label: "Ctrl" },
  { value: "left", label: "Left Arrow" },
  { value: "right", label: "Right Arrow" },
  { value: "up", label: "Up Arrow" },
  { value: "down", label: "Down Arrow" },
];

export const BASE_LAYOUT_KEYBOARD_LABELS = Object.fromEntries(
  BASE_LAYOUT_KEYBOARD_OPTIONS.map((item) => [item.value, item.label]),
);

const isLayoutResource = (item) => item?.type === "layout";

export const isFragmentLayout = (layout) => layout?.isFragment === true;

export const normalizeLayoutSchemaVersion = (value) =>
  Number.isInteger(value) && value >= 1 ? value : 1;

// A visual shows a layout, a project layout or a custom one of its own: a
// layer the size of the screen, whose elements are placed on the screen.
// Visuals saved before that could show one image, spritesheet, video or
// particle, set by resourceId, resourceType and, for a spritesheet,
// animationName, placed by the visual's transform.
const VISUAL_LAYOUT_CONTENT_ID = "content";

const VISUAL_RESOURCE_COLLECTIONS = {
  image: "images",
  spritesheet: "spritesheets",
  video: "videos",
  particle: "particles",
  layout: "layouts",
};

// The element that shows each kind of resource, and its resource id field.
const VISUAL_MEDIA_ELEMENTS = {
  sprite: { resourceType: "image", idField: "imageId" },
  "spritesheet-animation": {
    resourceType: "spritesheet",
    idField: "resourceId",
  },
  video: { resourceType: "video", idField: "videoId" },
  particle: { resourceType: "particle", idField: "particleId" },
  "fragment-ref": { resourceType: "layout", idField: "fragmentLayoutId" },
};

const VISUAL_PLACEMENT_DEFAULTS = {
  x: 0,
  y: 0,
  anchorX: 0,
  anchorY: 0,
  scaleX: 1,
  scaleY: 1,
  rotation: 0,
};

const toPositiveSize = (value) =>
  Number.isFinite(value) && value > 0 ? value : undefined;

const setVisualLayoutSize = (target, { width, height } = {}) => {
  const positiveWidth = toPositiveSize(width);
  const positiveHeight = toPositiveSize(height);
  if (positiveWidth !== undefined && positiveHeight !== undefined) {
    target.width = positiveWidth;
    target.height = positiveHeight;
  }
};

// A media element keeps its resource's aspect ratio when it is resized, as an
// element added in the layout editor does.
const setVisualMediaSize = (element, size) => {
  setVisualLayoutSize(element, size);
  if (element.width !== undefined && element.height !== undefined) {
    element.aspectRatioLock = element.width / element.height;
  }
};

const hasOwnVisualLayoutSize = (layout) =>
  toPositiveSize(layout?.width) !== undefined &&
  toPositiveSize(layout?.height) !== undefined;

// Where a visual's transform put it on the screen: the visual's own values
// over its transform's, with a flip as a negative scale.
const resolveVisualPlacement = (item = {}, resources = {}) => {
  const transform =
    item.transform ?? resources.transforms?.[item.transformId] ?? {};
  const placement = {};
  for (const [field, defaultValue] of Object.entries(
    VISUAL_PLACEMENT_DEFAULTS,
  )) {
    placement[field] = item[field] ?? transform[field] ?? defaultValue;
  }
  if (item.flipX ?? transform.flipX) {
    placement.scaleX *= -1;
  }
  if (item.flipY ?? transform.flipY) {
    placement.scaleY *= -1;
  }
  return placement;
};

// The fields that place a visual on the screen. A visual whose layout
// carries the placement has none of them: the engine centers its layout on the
// screen, which a layout the size of the screen covers.
const VISUAL_PLACEMENT_FIELDS = [
  "transformId",
  "transform",
  "x",
  "y",
  "anchorX",
  "anchorY",
  "scaleX",
  "scaleY",
  "flipX",
  "flipY",
  "rotation",
  "originX",
  "originY",
];

const placeVisualAsScreenLayer = (item) => {
  for (const field of VISUAL_PLACEMENT_FIELDS) {
    delete item[field];
  }
};

// How the engine places a layout visual without a transform: centered on the
// screen at scale 1, like a background. A custom transform starts from it.
export const getDefaultVisualLayoutTransform = (
  resolution = DEFAULT_PROJECT_RESOLUTION,
) => ({
  x: resolution.width / 2,
  y: resolution.height / 2,
  anchorX: 0.5,
  anchorY: 0.5,
  scaleX: 1,
  scaleY: 1,
  rotation: 0,
});

// The layout of a new visual, with no elements yet.
export const createEmptyVisualLayout = () => ({
  layoutSchemaVersion: CURRENT_LAYOUT_SCHEMA_VERSION,
  elements: { items: {}, tree: [] },
});

const createVisualMediaElement = ({
  resourceType,
  resourceId,
  animationName,
  resource,
  placement,
}) => {
  const element = {
    name: resource?.name ?? resourceId,
    ...placement,
  };

  if (resourceType === "image") {
    // The element takes the size the image draws at, scale included, since
    // an element with a size of its own ignores its image's scale.
    element.type = "sprite";
    element.imageId = resourceId;
    setVisualMediaSize(element, getScaledResourceSize(resource));
  } else if (resourceType === "spritesheet") {
    element.type = "spritesheet-animation";
    element.resourceId = resourceId;
    element.animationName =
      animationName ?? Object.keys(resource?.animations ?? {})[0];
    setVisualMediaSize(element, resolveSpritesheetSize(resource));
  } else if (resourceType === "video") {
    // A video visual played once; a layout video loops unless told not to.
    element.type = "video";
    element.videoId = resourceId;
    element.loop = resource?.loop ?? false;
    element.volume = resource?.volume ?? 100;
    setVisualMediaSize(element, resource);
  } else if (resourceType === "particle") {
    element.type = "particle";
    element.particleId = resourceId;
    setVisualMediaSize(element, resource);
  } else {
    return undefined;
  }

  return element;
};

// A layout drawn on a canvas of its own size becomes a screen layer: its
// elements go into a container of that size, placed where the visual put it.
const toScreenVisualLayout = (layout, { name, placement }) => {
  const container = {
    type: "container",
    name,
    ...placement,
    direction: "absolute",
    gapX: 0,
    gapY: 0,
  };
  setVisualLayoutSize(container, layout);
  const elements = structuredClone(layout?.elements ?? { items: {}, tree: [] });
  return {
    layoutSchemaVersion: normalizeLayoutSchemaVersion(
      layout?.layoutSchemaVersion,
    ),
    elements: {
      items: { ...elements.items, [VISUAL_LAYOUT_CONTENT_ID]: container },
      tree: [{ id: VISUAL_LAYOUT_CONTENT_ID, children: elements.tree }],
    },
  };
};

const resolveVisualResourceType = (
  { resourceId, resourceType } = {},
  resources = {},
) => {
  if (resourceType) {
    return resourceType;
  }

  return Object.keys(VISUAL_RESOURCE_COLLECTIONS).find(
    (type) => resources[VISUAL_RESOURCE_COLLECTIONS[type]]?.[resourceId],
  );
};

// The screen layer a visual of one resource becomes. A media resource becomes
// one element placed where the visual's transform placed the resource. A
// shared layout is copied: on the screen as it is, or, with a canvas of its
// own size, in a container placed where the visual put that canvas.
// `resources` holds the project's items by collection, such as `images`.
export const createVisualLayoutFromResource = ({
  resourceType,
  resourceId,
  animationName,
  resources = {},
  placement = VISUAL_PLACEMENT_DEFAULTS,
}) => {
  const type = resolveVisualResourceType(
    { resourceId, resourceType },
    resources,
  );
  const resource = resources[VISUAL_RESOURCE_COLLECTIONS[type]]?.[resourceId];

  if (type === "layout") {
    if (hasOwnVisualLayoutSize(resource)) {
      return toScreenVisualLayout(resource, {
        name: resource.name ?? resourceId,
        placement,
      });
    }
    return {
      layoutSchemaVersion: normalizeLayoutSchemaVersion(
        resource?.layoutSchemaVersion,
      ),
      elements: structuredClone(resource?.elements ?? { items: {}, tree: [] }),
    };
  }

  const layout = createEmptyVisualLayout();
  const element = createVisualMediaElement({
    resourceType: type,
    resourceId,
    animationName,
    resource,
    placement,
  });
  if (element) {
    layout.elements.items[VISUAL_LAYOUT_CONTENT_ID] = element;
    layout.elements.tree.push({ id: VISUAL_LAYOUT_CONTENT_ID });
  }
  return layout;
};

// A visual item with a custom layout, its own, as a screen layer. One that
// names a resource is given a layout that shows it, a copy for a project
// layout, and one with a layout on a canvas of its own size gets that layout
// as a screen layer. Either way the placement moves from the visual into the
// layout. A project layout drawn on the screen is copied as it is and stays
// placed by the visual. Every other field is kept.
export const toCustomLayoutVisualItem = (item, resources = {}) => {
  const hasResource = item?.resourceId !== undefined;
  if (!hasResource && !hasOwnVisualLayoutSize(item?.layout)) {
    return item;
  }

  const resourceType = hasResource
    ? resolveVisualResourceType(item, resources)
    : undefined;
  const keepsPlacement =
    resourceType === "layout" &&
    !hasOwnVisualLayoutSize(resources.layouts?.[item.resourceId]);
  const placement = resolveVisualPlacement(item, resources);
  const layoutItem = structuredClone(item);
  delete layoutItem.resourceId;
  delete layoutItem.resourceType;
  delete layoutItem.animationName;
  layoutItem.layout = hasResource
    ? createVisualLayoutFromResource({
        resourceType,
        resourceId: item.resourceId,
        animationName: item.animationName,
        resources,
        placement,
      })
    : toScreenVisualLayout(item.layout, {
        name: getVisualLayoutMedia(item.layout)?.resourceId ?? item.id,
        placement,
      });
  if (!keepsPlacement) {
    placeVisualAsScreenLayer(layoutItem);
  }
  return layoutItem;
};

// Whether a visual item shows a project layout, by reference.
export const isLinkedLayoutVisualItem = (item, resources = {}) =>
  item?.resourceId !== undefined &&
  resolveVisualResourceType(item, resources) === "layout";

// The tweened properties that look the same on the visual's screen layer as
// on the resource it showed.
const SCREEN_LAYER_TWEEN_PROPERTIES = ["alpha", "blurX", "blurY"];

const tweensOnScreenLayer = (tween = {}) =>
  Object.keys(tween).every((property) =>
    SCREEN_LAYER_TWEEN_PROPERTIES.includes(property),
  );

// An animation that fades or blurs a visual looks the same on its screen
// layer. One that moves, scales, turns or masks it, or that is gone, would
// act on the whole screen layer instead of the resource.
const animatesOnScreenLayer = (item, resources) => {
  const animationId = item.animations?.resourceId;
  if (animationId === undefined) {
    return true;
  }

  const animation = resources.animations?.[animationId]?.animation;
  return (
    animation !== undefined &&
    animation.mask === undefined &&
    tweensOnScreenLayer(animation.tween) &&
    tweensOnScreenLayer(animation.prev?.tween) &&
    tweensOnScreenLayer(animation.next?.tween)
  );
};

// A transform with an origin turns and flips the visual around that point,
// which a layout element has not. Without a turn or a flip, the origin
// changes nothing.
const turnsAroundOwnOrigin = (item, resources) => {
  const transform =
    item.transform ?? resources.transforms?.[item.transformId] ?? {};
  const hasOrigin = ["originX", "originY"].some(
    (field) => (item[field] ?? transform[field]) !== undefined,
  );
  if (!hasOrigin) {
    return false;
  }

  const { rotation, scaleX, scaleY } = resolveVisualPlacement(item, resources);
  return rotation !== 0 || scaleX < 0 || scaleY < 0;
};

// Whether a visual saved before visuals were layouts looks the same as a
// custom layout: its resource is there, and neither its transform nor its
// animation acts differently on a screen layer.
const looksSameAsCustomLayout = (item, resources) => {
  if (item.resourceId !== undefined) {
    const type = resolveVisualResourceType(item, resources);
    if (!resources[VISUAL_RESOURCE_COLLECTIONS[type]]?.[item.resourceId]) {
      return false;
    }
  }

  return (
    !turnsAroundOwnOrigin(item, resources) &&
    animatesOnScreenLayer(item, resources)
  );
};

// A visual item as it is saved now. A visual shows either a project layout,
// kept by reference so that its later edits show, or a custom layout of its
// own. A visual saved before that with one image, spritesheet, video or
// particle gets a custom layout that shows it, when that looks the same.
// Otherwise it is kept as it is, which the engine still draws, until its
// layout is edited.
export const toLayoutVisualItem = (item, resources = {}) => {
  if (
    isLinkedLayoutVisualItem(item, resources) ||
    !looksSameAsCustomLayout(item, resources)
  ) {
    return item;
  }

  return toCustomLayoutVisualItem(item, resources);
};

const collectVisualLayoutElementIds = (nodes = [], ids = []) => {
  for (const node of nodes) {
    ids.push(node.id);
    collectVisualLayoutElementIds(node.children, ids);
  }
  return ids;
};

// The elements of a visual's layout in order, as stored (items and a tree) or
// as built for the engine (nested elements), such as in a presentation state.
const listVisualLayoutElements = (elements) => {
  if (Array.isArray(elements)) {
    return elements.flatMap((element) => [
      element,
      ...listVisualLayoutElements(element.children),
    ]);
  }

  const items = elements?.items ?? {};
  return collectVisualLayoutElementIds(elements?.tree).map((id) => ({
    ...items[id],
    id,
  }));
};

// The first resource a visual's layout shows, in element order, which stands
// for the visual in lists and thumbnails.
export const getVisualLayoutMedia = (layout) => {
  for (const element of listVisualLayoutElements(layout?.elements)) {
    const mediaElement = VISUAL_MEDIA_ELEMENTS[element.type];
    const resourceId = element[mediaElement?.idField];
    if (!resourceId) {
      continue;
    }

    const media = {
      elementId: element.id,
      resourceType: mediaElement.resourceType,
      resourceId,
    };
    if (element.type === "spritesheet-animation") {
      media.animationName = element.animationName;
    }
    return media;
  }

  return undefined;
};

export const countVisualLayoutElements = (layout) =>
  Object.keys(layout?.elements?.items ?? {}).length;

const findElementTreeNode = (nodes = [], nodeId) => {
  for (const node of nodes) {
    if (node.id === nodeId) {
      return node;
    }
    const child = findElementTreeNode(node.children, nodeId);
    if (child) {
      return child;
    }
  }
  return undefined;
};

// A place in a layout's elements as the tree helpers take it. A command gives
// the place as a position, or as an index among the parent's elements without
// the one being moved.
const toElementTreePlacement = (
  elements,
  { parentId, position = "last", positionTargetId, index, movingId },
) => {
  const isRoot = !parentId || parentId === ROOT_TREE_PARENT_ID;
  const treeParentId = isRoot ? ROOT_TREE_PARENT_ID : parentId;
  if (!Number.isInteger(index)) {
    return { parentId: treeParentId, position, positionTargetId };
  }

  const siblings = (
    isRoot
      ? elements.tree
      : (findElementTreeNode(elements.tree, parentId)?.children ?? [])
  ).filter((node) => node.id !== movingId);
  const target = siblings[index];
  if (!target) {
    return { parentId: treeParentId, position: "last" };
  }
  return {
    parentId: treeParentId,
    position: "before",
    positionTargetId: target.id,
  };
};

const LAYOUT_ELEMENTS_COMMANDS = {
  create: (elements, { elementId, data, ...placement }) =>
    insertTreeItem({
      treeCollection: elements,
      value: { ...data, id: elementId },
      ...toElementTreePlacement(elements, placement),
    }),
  update: (elements, { elementId, data, replace }) =>
    updateTreeItem({
      treeCollection: elements,
      id: elementId,
      value: data,
      replace,
    }),
  delete: (elements, { elementIds }) =>
    elementIds.reduce(
      (treeCollection, id) => deleteTreeItem({ treeCollection, id }),
      elements,
    ),
  move: (elements, { elementId, ...placement }) =>
    moveTreeItem({
      treeCollection: elements,
      id: elementId,
      ...toElementTreePlacement(elements, {
        ...placement,
        movingId: elementId,
      }),
    }),
};

// A layout's elements after a change, as a layout's element commands change
// a layout: `create`, `update`, `delete` or `move`. The elements given are not
// changed. An update or a move of an element that is not there changes
// nothing and gives undefined.
export const applyLayoutElementsCommand = (elements, { type, ...command }) => {
  if (
    (type === "update" || type === "move") &&
    !elements?.items?.[command.elementId]
  ) {
    return undefined;
  }

  return LAYOUT_ELEMENTS_COMMANDS[type](elements, command);
};

const usesStackingContextRenderOrder = (layoutSchemaVersion) =>
  normalizeLayoutSchemaVersion(layoutSchemaVersion) >=
  CURRENT_LAYOUT_SCHEMA_VERSION;

const isDirectedLayoutContainer = (node) =>
  node?.direction === "horizontal" || node?.direction === "vertical";

const applyLayoutRenderOrder = ({
  nodes,
  layoutSchemaVersion,
  parentNode,
} = {}) => {
  const sourceNodes = Array.isArray(nodes) ? nodes : [];
  if (!usesStackingContextRenderOrder(layoutSchemaVersion)) {
    return sourceNodes;
  }

  const orderedNodes = isDirectedLayoutContainer(parentNode)
    ? sourceNodes
    : [...sourceNodes].reverse();

  return orderedNodes.map((node) => {
    if (!Array.isArray(node?.children) || node.children.length === 0) {
      return node;
    }

    return {
      ...node,
      children: applyLayoutRenderOrder({
        nodes: node.children,
        layoutSchemaVersion,
        parentNode: node,
      }),
    };
  });
};

export const filterLayoutsByType = (layoutsData, layoutTypes = []) => {
  const allowedLayoutTypes = new Set(layoutTypes);

  return filterTreeCollection(layoutsData, (item) => {
    if (!isLayoutResource(item)) {
      return false;
    }

    return allowedLayoutTypes.has(item.layoutType);
  });
};

export const filterLayoutsExcludingTypes = (
  layoutsData,
  excludedLayoutTypes = [],
) => {
  const blockedLayoutTypes = new Set(excludedLayoutTypes);

  return filterTreeCollection(layoutsData, (item) => {
    if (!isLayoutResource(item)) {
      return false;
    }

    return !blockedLayoutTypes.has(item.layoutType);
  });
};

const getLayoutsItemsMap = (layoutsData = {}) => {
  const data = layoutsData ?? {};
  return data.items ?? data;
};

const getLayoutTraversalItem = ({ layout, layoutId, layoutsData } = {}) => {
  if (layout?.id === layoutId) {
    return layout;
  }

  return getLayoutsItemsMap(layoutsData)[layoutId];
};

export const visitLayoutItemsWithFragments = (
  { layout, layoutId, layoutsData, visited = new Set() } = {},
  visitor,
) => {
  if (!layoutId || visited.has(layoutId) || typeof visitor !== "function") {
    return false;
  }

  const layoutItem = getLayoutTraversalItem({
    layout,
    layoutId,
    layoutsData,
  });
  if (!layoutItem?.elements?.items) {
    return false;
  }

  visited.add(layoutId);

  for (const item of Object.values(layoutItem.elements.items)) {
    if (
      visitor({
        item,
        layout: layoutItem,
        layoutId,
      }) === true
    ) {
      return true;
    }

    if (item?.type !== "fragment-ref" || !item.fragmentLayoutId) {
      continue;
    }

    const fragmentLayout =
      getLayoutsItemsMap(layoutsData)[item.fragmentLayoutId];
    if (!isFragmentLayout(fragmentLayout)) {
      continue;
    }

    if (
      visitLayoutItemsWithFragments(
        {
          layoutId: item.fragmentLayoutId,
          layoutsData,
          visited,
        },
        visitor,
      )
    ) {
      return true;
    }
  }

  return false;
};

export const getLayoutInputFieldItems = ({
  layout,
  layoutId,
  layoutsData,
} = {}) => {
  const inputFields = [];
  const addedFields = new Set();

  visitLayoutItemsWithFragments(
    {
      layout,
      layoutId,
      layoutsData,
    },
    ({ item }) => {
      if (
        item?.type !== "input" ||
        typeof item.field !== "string" ||
        item.field.length === 0 ||
        addedFields.has(item.field)
      ) {
        return false;
      }

      addedFields.add(item.field);
      inputFields.push({
        field: item.field,
        label: item.name ?? item.field,
        defaultValue: item.value ?? "",
        placeholder: item.placeholder,
        multiline: item.multiline,
        maxLength: item.maxLength,
      });

      return false;
    },
  );

  return inputFields;
};

const createLayoutDuplicateId = () => {
  return generateId();
};

const ensureMappedLayoutElementId = (idMap, sourceId, createId) => {
  if (typeof sourceId !== "string" || sourceId.length === 0) {
    return createId();
  }

  const existingId = idMap.get(sourceId);
  if (existingId) {
    return existingId;
  }

  const nextId = createId();
  idMap.set(sourceId, nextId);
  return nextId;
};

const duplicateLayoutTreeNodes = (nodes, idMap, createId) => {
  return (Array.isArray(nodes) ? nodes : [])
    .filter((node) => node && typeof node.id === "string")
    .map((node) => {
      const nextId = ensureMappedLayoutElementId(idMap, node?.id, createId);
      const nextNode = {
        ...node,
        id: nextId,
      };

      if (Array.isArray(node?.children) && node.children.length > 0) {
        nextNode.children = duplicateLayoutTreeNodes(
          node.children,
          idMap,
          createId,
        );
      }

      return nextNode;
    });
};

export const cloneLayoutElementsWithFreshIds = (
  elements = {},
  createId = createLayoutDuplicateId,
) => {
  const sourceItems =
    elements?.items && typeof elements.items === "object" ? elements.items : {};
  const idMap = new Map();
  const nextTree = duplicateLayoutTreeNodes(elements?.tree, idMap, createId);
  const nextItems = {};

  Object.entries(sourceItems).forEach(([sourceId, sourceItem]) => {
    const nextId = ensureMappedLayoutElementId(idMap, sourceId, createId);
    const nextItem = structuredClone(sourceItem);
    nextItem.id = nextId;
    nextItems[nextId] = nextItem;
  });

  return {
    items: nextItems,
    tree: nextTree,
  };
};

const findLayoutTreeNode = (nodes, elementId, parentId) => {
  for (const node of nodes ?? []) {
    if (node.id === elementId) {
      return { node, parentId };
    }

    const found = findLayoutTreeNode(node.children, elementId, node.id);
    if (found) {
      return found;
    }
  }

  return undefined;
};

// The elements to create for a copy of one element and everything inside
// it, parents before their children. The copy takes the next free numbered
// name and goes right above the element it was made from in the element
// list, which is one layer above it.
export const createLayoutElementDuplicatePlan = (
  elements,
  elementId,
  createId = createLayoutDuplicateId,
) => {
  const source = findLayoutTreeNode(elements?.tree, elementId, null);
  if (!source || !elements.items?.[elementId]) {
    return [];
  }

  const plan = [];
  const addNode = (node, placement) => {
    const item = elements.items[node.id];
    if (!item) {
      return;
    }

    const data = structuredClone(item);
    delete data.id;
    delete data.parentId;
    const nextElementId = createId();
    plan.push({ elementId: nextElementId, data, ...placement });
    for (const child of node.children ?? []) {
      addNode(child, { parentId: nextElementId, position: "last" });
    }
  };

  addNode(source.node, {
    parentId: source.parentId,
    position: "before",
    positionTargetId: elementId,
  });
  plan[0].data.name = createDuplicateItemName(elements, elementId);

  return plan;
};

const toWordWrapWidth = (value) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
};

const toFiniteNumber = (value, fallback) => {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const resolveTextStyleId = (nodeTextStyleId, textStylesData = {}) => {
  const textStyleItems = textStylesData.items || {};

  if (nodeTextStyleId && textStyleItems[nodeTextStyleId]) {
    return nodeTextStyleId;
  }

  return getFirstTextStyleId(textStylesData);
};

const normalizeTextStyleResource = (textStyleData) => {
  const fontIds = toFontIds(textStyleData?.fontId);
  if (fontIds.length === 0 || !textStyleData?.colorId) {
    return undefined;
  }

  const textStyle = {
    fontId: fontIds,
    colorId: textStyleData.colorId,
    fontSize: toFiniteNumber(
      textStyleData.fontSize,
      DEFAULT_TEXT_STYLE_RESOURCE.fontSize,
    ),
    fontWeight:
      textStyleData.fontWeight ?? DEFAULT_TEXT_STYLE_RESOURCE.fontWeight,
    fontStyle: textStyleData.fontStyle ?? DEFAULT_TEXT_STYLE_RESOURCE.fontStyle,
    lineHeight: toFiniteNumber(
      textStyleData.lineHeight,
      DEFAULT_TEXT_STYLE_RESOURCE.lineHeight,
    ),
    breakWords:
      textStyleData.breakWords ?? DEFAULT_TEXT_STYLE_RESOURCE.breakWords,
  };

  if (
    typeof textStyleData.align === "string" &&
    textStyleData.align.length > 0
  ) {
    textStyle.align = textStyleData.align;
  }

  const wordWrapWidth = toWordWrapWidth(textStyleData.wordWrapWidth);
  if (wordWrapWidth !== undefined) {
    textStyle.wordWrap = textStyleData.wordWrap ?? true;
    textStyle.wordWrapWidth = wordWrapWidth;
  } else if (typeof textStyleData.wordWrap === "boolean") {
    textStyle.wordWrap = textStyleData.wordWrap;
  }

  if (textStyleData.strokeColorId) {
    textStyle.strokeColorId = textStyleData.strokeColorId;
  }
  if (textStyleData.strokeAlpha !== undefined) {
    textStyle.strokeAlpha = textStyleData.strokeAlpha;
  }
  if (textStyleData.strokeWidth !== undefined) {
    textStyle.strokeWidth = textStyleData.strokeWidth;
  }
  if (textStyleData.shadow?.colorId) {
    textStyle.shadow = {
      colorId: textStyleData.shadow.colorId,
      alpha: toFiniteNumber(textStyleData.shadow.alpha, 1),
      blur: toFiniteNumber(textStyleData.shadow.blur, 0),
      offsetX: toFiniteNumber(textStyleData.shadow.offsetX, 2),
      offsetY: toFiniteNumber(textStyleData.shadow.offsetY, 2),
    };
  }

  return textStyle;
};

const buildNodeTextStyleOverrides = (node) => {
  const overrides = {};

  if (
    typeof node.textStyle?.align === "string" &&
    node.textStyle.align.length > 0
  ) {
    overrides.align = node.textStyle.align;
  }

  const wordWrapWidth = toWordWrapWidth(node.textStyle?.wordWrapWidth);
  if (wordWrapWidth !== undefined) {
    overrides.wordWrap = true;
    overrides.wordWrapWidth = wordWrapWidth;
    overrides.breakWords = true;
  }

  return Object.keys(overrides).length > 0 ? overrides : undefined;
};

const ensureNodeTextStyleId = ({
  textStyles,
  textStylesData,
  layoutId,
  node,
  textStyleId,
  variant,
}) => {
  const resolvedTextStyleId = resolveTextStyleId(textStyleId, textStylesData);
  if (!resolvedTextStyleId) {
    return undefined;
  }

  const overrides = buildNodeTextStyleOverrides(node);
  if (!overrides) {
    return resolvedTextStyleId;
  }

  const derivedId = `__layout:${layoutId}:${node.id}:${variant}`;
  if (!textStyles[derivedId]) {
    const baseTextStyle = textStyles[resolvedTextStyleId];
    if (!baseTextStyle) {
      return resolvedTextStyleId;
    }

    textStyles[derivedId] = {
      ...baseTextStyle,
      ...overrides,
    };
  }

  return derivedId;
};

const buildConditionalOverrideTextStyleId = ({
  context,
  node,
  rule,
  baseTextStyleId,
  variant,
}) => {
  const hasTextStyleId =
    typeof rule?.set?.textStyleId === "string" &&
    rule.set.textStyleId.length > 0;
  const hasTextStyleAlign =
    typeof rule?.set?.textStyle?.align === "string" &&
    rule.set.textStyle.align.length > 0;

  if (!hasTextStyleId && !hasTextStyleAlign) {
    return undefined;
  }

  return ensureNodeTextStyleId({
    textStyles: context.textStyles,
    textStylesData: context.textStylesData,
    layoutId: context.layoutId,
    node: {
      ...node,
      textStyle: {
        ...node.textStyle,
        ...rule?.set?.textStyle,
      },
    },
    textStyleId: hasTextStyleId ? rule.set.textStyleId : baseTextStyleId,
    variant,
  });
};

const applyConditionalVisibilityOverride = (
  currentWhen,
  condition,
  visible,
) => {
  if (typeof visible !== "boolean") {
    return currentWhen;
  }

  if (visible) {
    return currentWhen === undefined
      ? undefined
      : combineLayoutConditions("any", condition, currentWhen);
  }

  return combineLayoutConditions("all", { not: condition }, currentWhen);
};

const applyConditionalOverrides = ({ element, node, context }) => {
  const conditionalOverrides = Array.isArray(node.conditionalOverrides)
    ? node.conditionalOverrides
    : [];

  if (conditionalOverrides.length === 0) {
    return element;
  }

  const nextElement = {
    ...element,
  };
  let conditionalWhenExpression = nextElement["$when"];

  conditionalOverrides.forEach((rule, index) => {
    if (!rule || typeof rule !== "object" || !rule.when || !rule.set) {
      return;
    }

    const condition = compileVisibilityCondition(rule.when);
    if (!condition) {
      return;
    }

    const nextConditionalOverride = {};

    const conditionalTextStyleId = buildConditionalOverrideTextStyleId({
      context,
      node,
      rule,
      baseTextStyleId: node.textStyleId,
      variant: `conditional-${index}-base`,
    });

    if (conditionalTextStyleId) {
      nextConditionalOverride.textStyleId = conditionalTextStyleId;
    }

    if (
      typeof rule.set.hoverTextStyleId === "string" &&
      rule.set.hoverTextStyleId.length > 0
    ) {
      const conditionalHoverTextStyleId = ensureNodeTextStyleId({
        textStyles: context.textStyles,
        textStylesData: context.textStylesData,
        layoutId: context.layoutId,
        node,
        textStyleId: rule.set.hoverTextStyleId,
        variant: `conditional-${index}-hover`,
      });

      if (conditionalHoverTextStyleId) {
        nextConditionalOverride.hover = {
          textStyleId: conditionalHoverTextStyleId,
        };
      }
    }

    if (
      typeof rule.set.clickTextStyleId === "string" &&
      rule.set.clickTextStyleId.length > 0
    ) {
      const conditionalClickTextStyleId = ensureNodeTextStyleId({
        textStyles: context.textStyles,
        textStylesData: context.textStylesData,
        layoutId: context.layoutId,
        node,
        textStyleId: rule.set.clickTextStyleId,
        variant: `conditional-${index}-click`,
      });

      if (conditionalClickTextStyleId) {
        nextConditionalOverride.click = {
          textStyleId: conditionalClickTextStyleId,
        };
      }
    }

    if (typeof rule.set.imageId === "string" && rule.set.imageId.length > 0) {
      nextConditionalOverride.imageId = rule.set.imageId;
    }

    if (
      typeof rule.set.hoverImageId === "string" &&
      rule.set.hoverImageId.length > 0
    ) {
      nextConditionalOverride.hoverImageId = rule.set.hoverImageId;
    }

    if (
      typeof rule.set.clickImageId === "string" &&
      rule.set.clickImageId.length > 0
    ) {
      nextConditionalOverride.clickImageId = rule.set.clickImageId;
    }

    if (typeof rule.set.opacity === "number") {
      nextConditionalOverride.alpha = rule.set.opacity;
    }

    if (Number.isFinite(rule.set.anchorX)) {
      nextConditionalOverride.anchorX = rule.set.anchorX;
    }

    if (Number.isFinite(rule.set.anchorY)) {
      nextConditionalOverride.anchorY = rule.set.anchorY;
    }

    conditionalWhenExpression = applyConditionalVisibilityOverride(
      conditionalWhenExpression,
      condition,
      rule.set.visible,
    );

    if (Object.keys(nextConditionalOverride).length === 0) {
      return;
    }

    // $if merges the guarded attributes into the element. Each positive
    // index gives an ordered override its own always-true directive key.
    nextConditionalOverride.$when = condition;
    nextElement[`$if ${index + 1}`] = nextConditionalOverride;
  });

  if (conditionalWhenExpression) {
    nextElement["$when"] = conditionalWhenExpression;
  } else {
    delete nextElement["$when"];
  }

  return nextElement;
};

const normalizeSliderChange = (change, sliderId) => {
  const interactionPayload = getInteractionPayload(change);
  const updateVariable = interactionPayload?.actions?.updateVariable;
  if (!updateVariable) {
    return normalizeEngineActions(change);
  }

  const fallbackId = toAlphanumericId(`slider${sliderId}update`);
  const sanitizedId = toAlphanumericId(updateVariable.id, fallbackId);

  if (sanitizedId === updateVariable.id) {
    return normalizeEngineActions(change);
  }

  return normalizeEngineActions(
    withInteractionPayload(change, {
      ...interactionPayload,
      actions: {
        ...interactionPayload.actions,
        updateVariable: {
          ...updateVariable,
          id: sanitizedId,
        },
      },
    }),
  );
};

const mergeInteractionPayloadActions = (baseInteraction, extraInteraction) => {
  const basePayload = getInteractionPayload(baseInteraction);
  const extraPayload = getInteractionPayload(extraInteraction);
  const baseActions = getInteractionActions(baseInteraction);
  const extraActions = getInteractionActions(extraInteraction);
  let mergedActions;

  if (typeof extraActions === "string") {
    mergedActions = extraActions;
  } else if (typeof baseActions === "string") {
    mergedActions = baseActions;
  } else {
    mergedActions = {
      ...baseActions,
      ...extraActions,
    };
  }

  return normalizeEngineActions(
    withInteractionPayload(baseInteraction, {
      ...basePayload,
      ...extraPayload,
      actions: mergedActions,
    }),
  );
};

const updateChildrenIds = (children, indexVar) => {
  return children.map((child) => {
    const updatedChild = {
      ...child,
      id: `${child.id}-instance-\${${indexVar}}`,
    };

    if (updatedChild.children && updatedChild.children.length > 0) {
      updatedChild.children = updateChildrenIds(
        updatedChild.children,
        indexVar,
      );
    }

    return updatedChild;
  });
};

const prefixElementIds = (elements, prefix) => {
  return (elements || []).map((element) => {
    const nextElement = {
      ...element,
      id: `${prefix}--${element.id}`,
    };

    if (
      Array.isArray(nextElement.children) &&
      nextElement.children.length > 0
    ) {
      nextElement.children = prefixElementIds(nextElement.children, prefix);
    }

    return nextElement;
  });
};

const resolveFragmentChildren = ({
  node,
  imageItems,
  context,
  ancestry = [],
}) => {
  const fragmentLayoutId = node.fragmentLayoutId;
  const fragmentStack = context.fragmentStack || [];
  if (
    !fragmentLayoutId ||
    fragmentStack.includes(fragmentLayoutId) ||
    !context.layoutsData?.[fragmentLayoutId]
  ) {
    return [];
  }

  const fragmentLayout = context.layoutsData[fragmentLayoutId];
  if (fragmentLayout.type !== "layout" || !isFragmentLayout(fragmentLayout)) {
    return [];
  }

  const fragmentNodes = toHierarchyStructure(fragmentLayout.elements);
  const orderedFragmentNodes = applyLayoutRenderOrder({
    nodes: fragmentNodes,
    layoutSchemaVersion: fragmentLayout.layoutSchemaVersion,
  });
  const fragmentContext = {
    ...context,
    layoutId: fragmentLayoutId,
    layoutSchemaVersion: normalizeLayoutSchemaVersion(
      fragmentLayout.layoutSchemaVersion,
    ),
    fragmentStack: [...fragmentStack, fragmentLayoutId],
  };

  return prefixElementIds(
    orderedFragmentNodes
      .map((child) =>
        mapLayoutNode({
          node: child,
          imageItems,
          context: fragmentContext,
          ancestry,
        }),
      )
      .filter(Boolean),
    node.id,
  );
};

const isNvlLinesContainer = (node) => {
  if (node.type !== "container" || !Array.isArray(node.children)) {
    return false;
  }

  return node.children.some(
    (child) => child.type === "container-ref-dialogue-line",
  );
};

const getImageFileId = (imageItems, imageId) => {
  const fileId = imageItems?.[imageId]?.fileId;
  return typeof fileId === "string" && fileId.length > 0
    ? `${fileId}`
    : undefined;
};

const toPositiveFiniteNumber = (value) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : undefined;
};

const toOptionalFiniteNumber = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
};

const applyTextRevealIndicatorVisualMetrics = (nextVisual, visual) => {
  const width = toPositiveFiniteNumber(visual?.width);
  const height = toPositiveFiniteNumber(visual?.height);
  const offsetX = toOptionalFiniteNumber(visual?.offsetX);
  const offsetY = toOptionalFiniteNumber(visual?.offsetY);

  if (width !== undefined) {
    nextVisual.width = width;
  }
  if (height !== undefined) {
    nextVisual.height = height;
  }
  if (offsetX !== undefined) {
    nextVisual.offsetX = offsetX;
  }
  if (offsetY !== undefined) {
    nextVisual.offsetY = offsetY;
  }

  return nextVisual;
};

const createTextRevealIndicatorImageVisual = (visual, imageItems) => {
  const src = getImageFileId(imageItems, visual?.imageId);
  if (!src) {
    return undefined;
  }

  return applyTextRevealIndicatorVisualMetrics(
    {
      kind: "image",
      src,
    },
    visual,
  );
};

const createTextRevealIndicatorSpritesheetVisual = (
  visual,
  spritesheetItems,
) => {
  const spritesheet = spritesheetItems?.[visual?.resourceId];
  if (
    spritesheet?.type !== "spritesheet" ||
    typeof spritesheet.fileId !== "string" ||
    spritesheet.fileId.length === 0 ||
    !spritesheet.jsonData
  ) {
    return undefined;
  }

  const clips = toSpritesheetRuntimeClips(spritesheet);
  const animationName = resolveSpritesheetAnimationName(
    spritesheet,
    visual?.animationName,
  );
  const selectedAnimation =
    typeof animationName === "string"
      ? spritesheet.animations?.[animationName]
      : undefined;
  const playback = {
    autoplay: true,
    fps: resolveSpritesheetAnimationFps(selectedAnimation),
    loop: selectedAnimation?.loop ?? true,
  };

  if (typeof animationName === "string" && animationName.length > 0) {
    playback.clip = animationName;
  }

  return applyTextRevealIndicatorVisualMetrics(
    {
      kind: "spritesheet",
      src: `${spritesheet.fileId}`,
      atlas: structuredClone(spritesheet.jsonData),
      ...(Object.keys(clips).length > 0 ? { clips } : {}),
      playback,
    },
    visual,
  );
};

const createTextRevealIndicatorVisual = (
  visual,
  { imageItems, spritesheetItems } = {},
) => {
  if (visual?.kind === "spritesheet" || visual?.resourceId) {
    return createTextRevealIndicatorSpritesheetVisual(visual, spritesheetItems);
  }

  return createTextRevealIndicatorImageVisual(visual, imageItems);
};

const createTextRevealIndicator = ({
  node,
  imageItems,
  spritesheetItems,
} = {}) => {
  const source = node?.indicator;
  if (!source || typeof source !== "object" || Array.isArray(source)) {
    return undefined;
  }

  const revealing = createTextRevealIndicatorVisual(source.revealing, {
    imageItems,
    spritesheetItems,
  });
  const complete = createTextRevealIndicatorVisual(source.complete, {
    imageItems,
    spritesheetItems,
  });
  if (!revealing && !complete) {
    return undefined;
  }

  const indicator = {};
  const offsetX = toOptionalFiniteNumber(source.offsetX);
  const offsetY = toOptionalFiniteNumber(source.offsetY);

  if (revealing) {
    indicator.revealing = revealing;
  }
  if (complete) {
    indicator.complete = complete;
  }
  if (offsetX !== undefined) {
    indicator.offsetX = offsetX;
  }
  if (offsetY !== undefined) {
    indicator.offsetY = offsetY;
  }

  return indicator;
};

const getSoundFileReference = (soundItems, soundId) => {
  const sound = soundItems?.[soundId];
  const fileId = sound?.fileId;

  if (typeof fileId !== "string" || fileId.length === 0) {
    return undefined;
  }

  return {
    soundSrc: `${fileId}`,
    soundFileType:
      typeof sound?.fileType === "string" && sound.fileType.length > 0
        ? sound.fileType
        : undefined,
  };
};

const getRevealSoundReference = (soundItems, soundId, stopTiming) => {
  const soundReference = getSoundFileReference(soundItems, soundId);
  if (!soundReference) {
    return undefined;
  }

  return {
    src: soundReference.soundSrc,
    fileType: soundReference.soundFileType ?? "audio/*",
    stopTiming: stopTiming ?? "immediate",
  };
};

const applyInteractionSoundVariants = ({ element, node, soundItems }) => {
  const hoverSound = getSoundFileReference(soundItems, node.hoverSoundId);
  const clickSound = getSoundFileReference(soundItems, node.clickSoundId);

  if (!hoverSound && !clickSound) {
    return element;
  }

  const nextElement = {
    ...element,
  };

  if (hoverSound) {
    nextElement.hover = {
      ...nextElement.hover,
      soundSrc: hoverSound.soundSrc,
      ...(hoverSound.soundFileType
        ? { soundFileType: hoverSound.soundFileType }
        : {}),
    };
  }

  if (clickSound) {
    nextElement.click = {
      ...nextElement.click,
      soundSrc: clickSound.soundSrc,
      ...(clickSound.soundFileType
        ? { soundFileType: clickSound.soundFileType }
        : {}),
    };
  }

  return nextElement;
};

const toSpritesheetRuntimeClips = (spritesheet = {}) => {
  const frameNames = Object.keys(spritesheet.jsonData?.frames ?? {});

  return Object.fromEntries(
    Object.entries(spritesheet.animations ?? {})
      .map(([clipName, animation]) => {
        const frames = (animation?.frames ?? [])
          .map((frameRef) => resolveSpritesheetFrameName(frameNames, frameRef))
          .filter((frameName) => typeof frameName === "string");

        if (
          typeof clipName !== "string" ||
          clipName.length === 0 ||
          frames.length === 0
        ) {
          return undefined;
        }

        return [clipName, frames];
      })
      .filter(Boolean),
  );
};

const resolveSpritesheetAnimationName = (spritesheet = {}, animationName) => {
  if (
    typeof animationName === "string" &&
    spritesheet.animations?.[animationName] &&
    typeof spritesheet.animations[animationName] === "object" &&
    !Array.isArray(spritesheet.animations[animationName])
  ) {
    return animationName;
  }

  return Object.keys(spritesheet.animations ?? {})[0];
};

const buildBaseElement = (node, context = {}) => {
  const element = {
    id: node.id,
    type: node.type,
    x: node.x,
    y: node.y,
    width: node.width,
    height: node.height,
    anchorX: node.anchorX ?? 0,
    anchorY: node.anchorY ?? 0,
    scaleX: node.scaleX ?? 1,
    scaleY: node.scaleY ?? 1,
    rotation: normalizeLayoutRotation(node.rotation ?? 0),
  };

  if (typeof node.opacity === "number") {
    element.alpha = node.opacity;
  }

  BASE_INTERACTION_KEYS.forEach((key) => {
    const interaction = withInteractionEventData(
      node[key],
      context.slotEventData,
    );
    if (interaction) {
      element[key] = interaction;
    }
  });

  const whenExpression = combineLayoutConditions(
    "all",
    compileSavedLayoutWhen(node.$when),
    compileVisibilityCondition(node.visibilityCondition),
  );
  if (whenExpression) {
    element["$when"] = whenExpression;
  }

  if (node["$each"]) {
    element["$each"] = node["$each"];
  }

  if (node.formRole === "submit") {
    element.formRole = "submit";
  }

  return element;
};

const getTextNodeContent = (node, context = {}) => {
  if (node.content !== undefined) {
    return toRouteGraphicsLayoutTextContent(node.content);
  }

  if (
    node.type === "text-ref-choice-item-content" &&
    Number.isInteger(context.choiceItemIndex)
  ) {
    return `\${choice.items[${context.choiceItemIndex}].content}`;
  }

  if (node.type === "text-ref-save-load-slot-date") {
    const dateFormat = normalizeSaveLoadDateFormat(node.dateFormat);
    return `\${formatDate(item.savedAt, ${JSON.stringify(dateFormat)})}`;
  }

  const referencedContent = TEXT_CONTENT_BY_TYPE[node.type];
  if (referencedContent !== undefined) {
    return referencedContent;
  }

  if (node.text === FIRST_RUN_DIALOGUE_LINE_TEXT) {
    return DIALOGUE_LINE_CONTENT;
  }

  // The renderer's legacy string path drops fontWeight. Keep old persisted
  // text nodes compatible by projecting them through the rich-text path.
  return toRouteGraphicsLayoutTextContent([{ text: node.text ?? "" }]);
};

const toTextRevealingSegments = (content) => {
  if (Array.isArray(content)) {
    return content;
  }

  return [{ text: String(content ?? "") }];
};

const applyTextNode = ({ element, node, context }) => {
  if (!TEXT_NODE_TYPES.has(node.type)) {
    return element;
  }

  const renderType = TEXT_RENDER_TYPE_BY_TYPE[node.type] ?? element.type;
  const content = getTextNodeContent(node, context);
  const nextElement = {
    ...element,
    type: renderType,
    text: node.text,
  };

  if (node.type === "text-revealing-ref-dialogue-content") {
    nextElement.content = TEXT_CONTENT_BY_TYPE[node.type];
    nextElement.initialRevealedCharacters =
      "${dialogue.initialRevealedCharacters}";
  } else if (
    renderType === "text-revealing" &&
    content !== DIALOGUE_LINE_CONTENT
  ) {
    nextElement.content = toTextRevealingSegments(content);
  } else {
    nextElement.content = content;
  }

  if (isVerticalTextWritingMode(node.writingMode)) {
    nextElement.writingMode = node.writingMode;
  }

  if (isRightToLeftTextDirection(node.direction)) {
    nextElement.direction = node.direction;
  }

  const textStyleId = ensureNodeTextStyleId({
    textStyles: context.textStyles,
    textStylesData: context.textStylesData,
    layoutId: context.layoutId,
    node,
    textStyleId: node.textStyleId,
    variant: "base",
  });
  if (textStyleId) {
    nextElement.textStyleId = textStyleId;
  }

  if (node.hoverTextStyleId) {
    const hoverTextStyleId = ensureNodeTextStyleId({
      textStyles: context.textStyles,
      textStylesData: context.textStylesData,
      layoutId: context.layoutId,
      node,
      textStyleId: node.hoverTextStyleId,
      variant: "hover",
    });

    if (hoverTextStyleId) {
      nextElement.hover = {
        ...nextElement.hover,
        textStyleId: hoverTextStyleId,
      };
    }
  }

  if (node.clickTextStyleId) {
    const clickTextStyleId = ensureNodeTextStyleId({
      textStyles: context.textStyles,
      textStylesData: context.textStylesData,
      layoutId: context.layoutId,
      node,
      textStyleId: node.clickTextStyleId,
      variant: "click",
    });

    if (clickTextStyleId) {
      nextElement.click = {
        ...nextElement.click,
        textStyleId: clickTextStyleId,
      };
    }
  }

  if (
    node.type === "text-revealing" ||
    node.type === "text-revealing-ref-dialogue-content"
  ) {
    nextElement.speed = "${dialogue.textSpeed}";
  }

  if (renderType === "text-revealing" && node.revealEffect) {
    nextElement.revealEffect = node.revealEffect;
  }

  if (renderType === "text-revealing") {
    const indicator = createTextRevealIndicator({
      node,
      imageItems: context.imageItems,
      spritesheetItems: context.spritesheetItems,
    });
    if (indicator) {
      nextElement.indicator = indicator;
    }

    const revealSound = getRevealSoundReference(
      context.soundItems,
      node.revealSoundId,
      node.revealSoundStopTiming,
    );
    if (revealSound) {
      nextElement.revealSound = revealSound;
    }
  }

  return nextElement;
};

const clampSpriteBlur = (blur) => {
  const result = structuredClone(blur);
  for (const [key, min] of [
    ["x", 0],
    ["y", 0],
    ["quality", 1],
  ]) {
    if (Number.isFinite(result[key])) {
      result[key] = Math.max(min, result[key]);
    }
  }
  return result;
};

const applySpriteNode = ({ element, node }) => {
  if (node.type !== "sprite" && !SPRITE_IMAGE_BY_TYPE[node.type]) {
    return element;
  }

  return {
    ...element,
    type: SPRITE_RENDER_TYPE_BY_TYPE[node.type] ?? "sprite",
    ...(SPRITE_IMAGE_BY_TYPE[node.type]
      ? { imageId: SPRITE_IMAGE_BY_TYPE[node.type] }
      : node.imageId
        ? { imageId: node.imageId }
        : {}),
    ...(node.src ? { src: node.src } : {}),
    ...(node.hoverImageId ? { hoverImageId: node.hoverImageId } : {}),
    ...(node.clickImageId ? { clickImageId: node.clickImageId } : {}),
    ...(node.blur && typeof node.blur === "object" && !Array.isArray(node.blur)
      ? { blur: clampSpriteBlur(node.blur) }
      : {}),
  };
};

const applyVideoNode = ({ element, node, context }) => {
  if (node.type !== "video") return element;
  const video = context.videoItems[node.videoId];
  if (video?.type !== "video" || !video.fileId) {
    return { ...element, type: "container" };
  }
  return {
    ...element,
    type: "video",
    src: video.fileId,
    fileType:
      resolveResourceFileType({ item: video, files: context.filesData }) ??
      "video/mp4",
    loop: node.loop ?? true,
    volume: context.videoRenderMode === "editor" ? 0 : (node.volume ?? 100),
  };
};

const applyParticleNode = ({ element, node, context }) => {
  if (node.type !== "particle") {
    return element;
  }

  const particle = context.particleItems?.[node.particleId];
  if (particle?.type !== "particle") {
    return {
      ...element,
      type: "container",
    };
  }

  const renderableParticle = createRenderableParticleData(
    particle,
    context.imageItems,
  );

  if (
    !isRenderableParticleTexture(
      renderableParticle.modules?.appearance?.texture,
    )
  ) {
    return {
      ...element,
      type: "container",
    };
  }

  const nextElement = {
    ...element,
    type: "particles",
    modules: structuredClone(renderableParticle.modules ?? {}),
  };

  if (renderableParticle.seed !== undefined) {
    nextElement.seed = renderableParticle.seed;
  }

  return nextElement;
};

const applySpritesheetAnimationNode = ({ element, node, context }) => {
  if (node.type !== "spritesheet-animation") {
    return element;
  }

  const spritesheet = context.spritesheetItems?.[node.resourceId];
  if (
    spritesheet?.type !== "spritesheet" ||
    typeof spritesheet.fileId !== "string" ||
    spritesheet.fileId.length === 0 ||
    !spritesheet.jsonData
  ) {
    return {
      ...element,
      type: "container",
    };
  }

  const clips = toSpritesheetRuntimeClips(spritesheet);
  const animationName = resolveSpritesheetAnimationName(
    spritesheet,
    node.animationName,
  );
  const selectedAnimation =
    typeof animationName === "string"
      ? spritesheet.animations?.[animationName]
      : undefined;
  const fps = resolveSpritesheetAnimationFps(selectedAnimation);
  const playback = {
    autoplay: true,
    fps,
    loop: selectedAnimation?.loop ?? true,
  };

  if (typeof animationName === "string" && animationName.length > 0) {
    playback.clip = animationName;
  }

  return {
    ...element,
    type: "spritesheet-animation",
    resourceId: node.resourceId,
    resourceType: "spritesheet",
    ...(typeof animationName === "string" && animationName.length > 0
      ? { animationName }
      : {}),
    src: `${spritesheet.fileId}`,
    atlas: structuredClone(spritesheet.jsonData),
    ...(Object.keys(clips).length > 0 ? { clips } : {}),
    playback,
  };
};

const applyRectNode = ({ element, node }) => {
  if (node.type !== "rect") {
    return element;
  }

  return {
    ...element,
    ...(typeof node.colorId === "string" && node.colorId.length > 0
      ? { colorId: node.colorId }
      : {}),
    ...(node.border ? { border: structuredClone(node.border) } : {}),
  };
};

const applyInputNode = ({ element, node, context }) => {
  if (node.type !== "input") {
    return element;
  }

  const nextElement = {
    ...element,
    field: node.field,
  };

  if (node.value !== undefined) {
    nextElement.value = node.value;
  }
  if (node.placeholder !== undefined) {
    nextElement.placeholder = node.placeholder;
  }
  if (typeof node.multiline === "boolean") {
    nextElement.multiline = node.multiline;
  }
  if (typeof node.disabled === "boolean") {
    nextElement.disabled = node.disabled;
  }
  if (Number.isFinite(node.maxLength)) {
    nextElement.maxLength = node.maxLength;
  }
  if (node.padding !== undefined) {
    nextElement.padding = structuredClone(node.padding);
  }

  const textStyleId = ensureNodeTextStyleId({
    textStyles: context.textStyles,
    textStylesData: context.textStylesData,
    layoutId: context.layoutId,
    node,
    textStyleId: node.textStyleId,
    variant: "base",
  });
  if (textStyleId) {
    nextElement.textStyleId = textStyleId;
  }

  INPUT_INTERACTION_KEYS.forEach((key) => {
    const interaction = withInteractionEventData(
      node[key],
      context.slotEventData,
    );
    if (interaction) {
      nextElement[key] = interaction;
    }
  });

  return nextElement;
};

const applySliderNode = ({ element, node, imageItems }) => {
  if (node.type !== "slider") {
    return element;
  }

  const nextElement = {
    ...element,
    direction: node.direction ?? "horizontal",
    min: node.min ?? 0,
    max: node.max ?? 100,
    step: node.step ?? 1,
    initialValue: node.initialValue ?? 0,
  };

  if (node.thumbImageId) {
    nextElement.thumbImageId = node.thumbImageId;
  }
  if (node.barImageId) {
    nextElement.barImageId = node.barImageId;
  }
  if (node.hoverThumbImageId) {
    nextElement.hoverThumbImageId = node.hoverThumbImageId;
  }
  if (node.hoverBarImageId) {
    nextElement.hoverBarImageId = node.hoverBarImageId;
  }

  const thumbSrc = getImageFileId(imageItems, node.thumbImageId);
  if (thumbSrc) {
    nextElement.thumbSrc = thumbSrc;
  }

  const barSrc = getImageFileId(imageItems, node.barImageId);
  if (barSrc) {
    nextElement.barSrc = barSrc;
  }

  const hoverThumbSrc = getImageFileId(imageItems, node.hoverThumbImageId);
  const hoverBarSrc = getImageFileId(imageItems, node.hoverBarImageId);
  if (hoverThumbSrc || hoverBarSrc) {
    nextElement.hover = {
      ...nextElement.hover,
    };

    if (hoverThumbSrc) {
      nextElement.hover.thumbSrc = hoverThumbSrc;
    }

    if (hoverBarSrc) {
      nextElement.hover.barSrc = hoverBarSrc;
    }
  }

  if (node.change) {
    nextElement.change = normalizeSliderChange(node.change, node.id);
  }

  return nextElement;
};

const applyContainerNode = ({ element, node }) => {
  if (
    node.type !== "container" &&
    node.type !== "fragment-ref" &&
    node.type !== CHOICE_SINGLE_ITEM_CONTAINER_TYPE &&
    !REPEATING_CONTAINER_CONFIG[node.type] &&
    !SPECIAL_CONTAINER_INTERACTIONS[node.type]
  ) {
    return element;
  }

  const gapX = node.gapX ?? 0;
  const gapY = node.gapY ?? 0;
  const nextElement = {
    ...element,
    direction: node.direction,
    gapX,
    gapY,
    containerType: node.containerType,
  };

  if (typeof node.scroll === "boolean") {
    nextElement.scroll = node.scroll;
  }

  // Left to right is the Route Graphics default, so only right to left is
  // passed on. Route Graphics ignores it for absolute containers.
  if (node.readingDirection === "rtl") {
    nextElement.readingDirection = node.readingDirection;
  }

  if (node.anchorToBottom || isNvlLinesContainer(node)) {
    nextElement.anchorToBottom = true;
  }

  const repeatingConfig = REPEATING_CONTAINER_CONFIG[node.type];
  if (!repeatingConfig) {
    if (node.type === CHOICE_SINGLE_ITEM_CONTAINER_TYPE) {
      const choiceItemIndex = normalizeChoiceSingleItemIndex(
        node.choiceItemIndex,
      );

      return {
        ...nextElement,
        type: "container",
        click: mergeInteractionPayloadActions(
          nextElement.click,
          createChoiceSingleItemClickInteraction(choiceItemIndex),
        ),
      };
    }

    const specialContainerInteraction =
      SPECIAL_CONTAINER_INTERACTIONS[node.type];

    if (specialContainerInteraction) {
      return {
        ...nextElement,
        type: "container",
        click: mergeInteractionPayloadActions(
          nextElement.click,
          specialContainerInteraction.click,
        ),
      };
    }

    return node.type === "fragment-ref"
      ? {
          ...nextElement,
          type: "container",
        }
      : nextElement;
  }
  return {
    ...nextElement,
    type: "container",
    $each: repeatingConfig.each,
    id: `${node.id}-instance-\${i}`,
    ...(repeatingConfig.click
      ? {
          click: mergeInteractionPayloadActions(
            nextElement.click,
            repeatingConfig.click,
          ),
        }
      : {}),
  };
};

const mapLayoutNode = ({ node, imageItems, context, ancestry = [] }) => {
  if (node.hidden === true) {
    return undefined;
  }

  const effectiveNode = node;
  const nodeContext =
    effectiveNode.type === "container-ref-save-load-slot"
      ? {
          ...context,
          slotEventData: {
            slotId: "${item.slotId}",
          },
        }
      : effectiveNode.type === CHOICE_SINGLE_ITEM_CONTAINER_TYPE
        ? {
            ...context,
            choiceItemIndex: normalizeChoiceSingleItemIndex(
              effectiveNode.choiceItemIndex,
            ),
          }
        : context;
  const nodeAncestry = [
    ...ancestry,
    {
      layoutId: nodeContext.layoutId,
      node: effectiveNode,
    },
  ];
  let element = buildBaseElement(node, nodeContext);

  element = applyTextNode({
    element,
    node: effectiveNode,
    context: nodeContext,
  });
  element = applySpriteNode({ element, node: effectiveNode });
  element = applyVideoNode({
    element,
    node: effectiveNode,
    context: nodeContext,
  });
  element = applyParticleNode({
    element,
    node: effectiveNode,
    context: nodeContext,
  });
  element = applySpritesheetAnimationNode({
    element,
    node: effectiveNode,
    context: nodeContext,
  });
  element = applyRectNode({ element, node: effectiveNode });
  element = applyInputNode({
    element,
    node: effectiveNode,
    context: nodeContext,
  });
  element = applySliderNode({ element, node: effectiveNode, imageItems });
  element = applyContainerNode({ element, node: effectiveNode });
  element = applyInteractionSoundVariants({
    element,
    node: effectiveNode,
    soundItems: nodeContext.soundItems,
  });
  element = applyConditionalOverrides({
    element,
    node: effectiveNode,
    context: nodeContext,
  });

  // A Show override can reveal a hidden choice, but the choice must exist.
  if (node.type === CHOICE_SINGLE_ITEM_CONTAINER_TYPE) {
    element.$when = combineLayoutConditions("all", element.$when, {
      var: `choice.items[${nodeContext.choiceItemIndex}]`,
    });
  }

  if (
    element.type === "text-revealing" &&
    ancestry.some(({ node }) => node.type === "container-ref-dialogue-line")
  ) {
    element["$if i < dialogue.lines.length - 1"] = {
      revealEffect: "none",
    };
  }

  const childContext = nodeContext;

  const resolvedChildren =
    effectiveNode.type === "fragment-ref"
      ? resolveFragmentChildren({
          node: effectiveNode,
          imageItems,
          context: childContext,
          ancestry: nodeAncestry,
        })
      : effectiveNode.children?.length > 0
        ? effectiveNode.children
            .map((child) =>
              mapLayoutNode({
                node: child,
                imageItems,
                context: childContext,
                ancestry: nodeAncestry,
              }),
            )
            .filter(Boolean)
        : [];

  if (resolvedChildren.length > 0) {
    element.children = resolvedChildren;

    if (REPEATING_CONTAINER_CONFIG[effectiveNode.type]) {
      element.children = updateChildrenIds(element.children, "i");
    }
  }

  if (typeof nodeContext.mapElement === "function") {
    element = nodeContext.mapElement({
      element,
      node: effectiveNode,
      ancestry: nodeAncestry,
    });
  }

  return element;
};

const createImageResources = (imageItems = {}, filesData = {}) => {
  const images = {};

  Object.entries(imageItems).forEach(([imageId, item]) => {
    const normalizedItem = withResolvedResourceFileMetadata({
      item,
      files: filesData,
    });

    if (!normalizedItem?.fileId) {
      return;
    }

    if (normalizedItem.type && normalizedItem.type !== "image") {
      return;
    }

    const image = {
      fileId: `${normalizedItem.fileId}`,
    };

    if (normalizedItem.fileType) {
      image.fileType = normalizedItem.fileType;
    }
    if (normalizedItem.width !== undefined) {
      image.width = normalizedItem.width;
    }
    if (normalizedItem.height !== undefined) {
      image.height = normalizedItem.height;
    }
    // A sprite without a size of its own draws at its image's scaled size.
    for (const field of RESOURCE_SCALE_FIELDS) {
      if (normalizedItem[field] !== undefined) {
        image[field] = normalizedItem[field];
      }
    }

    images[imageId] = image;
  });

  return images;
};

const createColorResources = (colorsData = {}) => {
  return Object.entries(colorsData.items || {}).reduce(
    (result, [colorId, item]) => {
      if (item?.type && item.type !== "color") {
        return result;
      }
      if (!item?.hex) {
        return result;
      }

      result[colorId] = {
        hex: item.hex,
      };
      return result;
    },
    {},
  );
};

const createFontResources = (fontsData = {}, filesData = {}) => {
  return Object.entries(fontsData.items || {}).reduce(
    (result, [fontId, item]) => {
      const normalizedItem = withResolvedResourceFileMetadata({
        item,
        files: filesData,
      });

      if (normalizedItem?.type && normalizedItem.type !== "font") {
        return result;
      }
      if (!normalizedItem?.fileId) {
        return result;
      }

      const font = {
        fileId: `${normalizedItem.fileId}`,
      };
      if (normalizedItem.fileType) {
        font.fileType = normalizedItem.fileType;
      }
      if (normalizedItem.minWeight !== undefined) {
        font.minWeight = normalizedItem.minWeight;
      }
      if (normalizedItem.defaultWeight !== undefined) {
        font.defaultWeight = normalizedItem.defaultWeight;
      }
      if (normalizedItem.maxWeight !== undefined) {
        font.maxWeight = normalizedItem.maxWeight;
      }

      result[fontId] = font;
      return result;
    },
    {},
  );
};

const createTextStyleResources = (textStylesData = {}) => {
  return Object.entries(textStylesData.items || {}).reduce(
    (result, [textStyleId, item]) => {
      if (item?.type && item.type !== "textStyle") {
        return result;
      }

      const textStyle = normalizeTextStyleResource(item);
      if (!textStyle) {
        return result;
      }

      result[textStyleId] = textStyle;
      return result;
    },
    {},
  );
};

export const createLayoutReferenceResources = (
  imageItems,
  textStylesData,
  colorsData,
  fontsData,
  filesData,
) => {
  return {
    images: createImageResources(imageItems, filesData),
    colors: createColorResources(colorsData),
    fonts: createFontResources(fontsData, filesData),
    textStyles: createTextStyleResources(textStylesData),
  };
};

export const buildLayoutElements = (
  layout,
  imageItems,
  textStylesData,
  colorsData,
  fontsData,
  options = {},
) => {
  const resources = createLayoutReferenceResources(
    imageItems,
    textStylesData,
    colorsData,
    fontsData,
    options.filesData,
  );
  const textStyles = {
    ...resources.textStyles,
  };
  const layoutSchemaVersion = normalizeLayoutSchemaVersion(
    options.layoutSchemaVersion,
  );
  const context = {
    layoutId: options.layoutId ?? "preview",
    layoutType: options.layoutType,
    layoutSchemaVersion,
    imageItems,
    soundItems: options.soundsData?.items || {},
    textStylesData,
    textStyles,
    particleItems: options.particlesData?.items || {},
    videoItems: options.videosData?.items || {},
    filesData: options.filesData,
    videoRenderMode: options.videoRenderMode,
    spritesheetItems: options.spritesheetsData?.items || {},
    layoutsData: options.layoutsData,
    fragmentStack: options.fragmentStack ?? [],
    mapElement: options.mapElement,
  };

  const orderedLayout = applyLayoutRenderOrder({
    nodes: layout,
    layoutSchemaVersion,
  });

  const elements = orderedLayout
    .map((node) =>
      mapLayoutNode({
        node,
        imageItems,
        context,
      }),
    )
    .filter(Boolean);

  return {
    elements,
    resources: {
      ...resources,
      textStyles,
    },
  };
};

export const buildLayoutRenderElements = (
  layout,
  imageItems,
  textStylesData,
  colorsData,
  fontsData,
  options = {},
) => {
  const { elements, resources } = buildLayoutElements(
    layout,
    imageItems,
    textStylesData,
    colorsData,
    fontsData,
    options,
  );

  return resolveLayoutReferences(elements, {
    resources,
  });
};

export const extractFileIdsFromRenderState = (obj) => {
  const fileReferencesByKey = new Map();
  const defaultFileReferenceType = "image/png";

  const isRuntimeAssetReference = (value) => {
    if (typeof value !== "string" || value.length === 0) {
      return false;
    }

    return (
      value.includes("${") ||
      value.startsWith("data:") ||
      value.startsWith("blob:") ||
      value.startsWith("http://") ||
      value.startsWith("https://")
    );
  };

  const resolvePreferredFileReferenceType = (currentType, nextType) => {
    const normalizedCurrent =
      typeof currentType === "string" && currentType.length > 0
        ? currentType
        : undefined;
    const normalizedNext =
      typeof nextType === "string" && nextType.length > 0
        ? nextType
        : defaultFileReferenceType;

    if (!normalizedCurrent || normalizedCurrent === normalizedNext) {
      return normalizedNext;
    }

    if (
      normalizedCurrent === defaultFileReferenceType &&
      normalizedNext !== defaultFileReferenceType
    ) {
      return normalizedNext;
    }

    return normalizedCurrent;
  };

  const addFileReference = (
    fileId,
    type = defaultFileReferenceType,
    metadata = {},
  ) => {
    if (typeof fileId !== "string" || fileId.length === 0) {
      return;
    }

    if (isRuntimeAssetReference(fileId)) {
      return;
    }

    const existingReference = fileReferencesByKey.get(fileId);
    const preferredType = resolvePreferredFileReferenceType(
      existingReference?.type,
      type,
    );
    const fontWeightDescriptor = getFontFaceWeightDescriptor(metadata);

    if (
      existingReference?.type === preferredType &&
      (fontWeightDescriptor === undefined ||
        existingReference.fontWeightDescriptor === fontWeightDescriptor)
    ) {
      return;
    }

    const nextReference = {
      ...existingReference,
      url: fileId,
      type: preferredType,
    };
    if (fontWeightDescriptor !== undefined) {
      nextReference.fontWeightDescriptor = fontWeightDescriptor;
    }
    fileReferencesByKey.set(fileId, nextReference);
  };

  const traverse = (value) => {
    if (value === null || value === undefined) return;

    if (typeof value === "string") {
      if (value.startsWith("file:")) {
        addFileReference(value.replace("file:", ""));
      }
      return;
    }

    if (Array.isArray(value)) {
      value.forEach(traverse);
      return;
    }

    if (typeof value === "object") {
      Object.keys(value).forEach((key) => {
        if (key === "fontFamily") {
          const fontFileIds = Array.isArray(value[key])
            ? value[key]
            : typeof value[key] === "string"
              ? value[key].split(",")
              : [];

          fontFileIds.forEach((fontFileId) => {
            if (typeof fontFileId !== "string") {
              return;
            }

            const normalizedFontFileId = fontFileId.trim();
            if (!normalizedFontFileId) {
              return;
            }

            addFileReference(
              normalizedFontFileId.startsWith("file:")
                ? normalizedFontFileId.replace("file:", "")
                : normalizedFontFileId,
              value.fileType || "font/ttf",
              value,
            );
          });
          return;
        }

        if (
          (key === "fileId" ||
            key === "url" ||
            key === "src" ||
            key === "soundSrc" ||
            key === "thumbSrc" ||
            key === "barSrc" ||
            key === "hoverUrl" ||
            key === "clickUrl" ||
            key === "fontFileId" ||
            key === "texture") &&
          typeof value[key] === "string"
        ) {
          const fileId = value[key].startsWith("file:")
            ? value[key].replace("file:", "")
            : value[key];
          if (
            (key === "texture" || key === "src") &&
            isBuiltinParticleTextureName(fileId)
          ) {
            return;
          }
          addFileReference(
            fileId,
            key === "soundSrc"
              ? value.soundFileType || value.fileType || "audio/*"
              : value.fileType || "image/png",
            value,
          );
        }

        if (key === "textures" && Array.isArray(value[key])) {
          value[key].forEach((texture) => {
            if (typeof texture !== "string" || texture.length === 0) {
              return;
            }

            const fileId = texture.startsWith("file:")
              ? texture.replace("file:", "")
              : texture;
            addFileReference(fileId, value.fileType || "image/png");
          });
        }

        traverse(value[key]);
      });
    }
  };

  traverse(obj);
  return Array.from(fileReferencesByKey.values());
};

const RESOURCE_REFERENCE_KEYS = new Set([
  "resourceId",
  "guiId",
  "bgmId",
  "sfxId",
  "layoutId",
  "characterId",
  "transformId",
  "textStyleId",
  "fontId",
  "fontFileId",
  "colorId",
  "strokeColorId",
  "particleId",
  "videoId",
  "imageId",
  "hoverSoundId",
  "clickSoundId",
  "revealSoundId",
  "hoverImageId",
  "clickImageId",
  "thumbImageId",
  "barImageId",
  "hoverThumbImageId",
  "hoverBarImageId",
]);

const createResourceSelection = () => ({
  images: new Set(),
  spritesheets: new Set(),
  videos: new Set(),
  sounds: new Set(),
  voices: new Set(),
  particles: new Set(),
  fonts: new Set(),
  colors: new Set(),
  textStyles: new Set(),
  layouts: new Set(),
  characters: new Set(),
  transforms: new Set(),
  animations: new Set(),
});

const hasVoiceResourceId = (voices = {}, resourceId) => {
  for (const sceneVoices of Object.values(voices || {})) {
    if (sceneVoices?.[resourceId]) {
      return true;
    }
  }

  return false;
};

const addResourceIdToSelection = (selection, resources, resourceId) => {
  if (typeof resourceId !== "string" || resourceId.length === 0) {
    return;
  }

  if (resources.images?.[resourceId]) {
    selection.images.add(resourceId);
  }
  if (resources.spritesheets?.[resourceId]) {
    selection.spritesheets.add(resourceId);
  }
  if (resources.videos?.[resourceId]) {
    selection.videos.add(resourceId);
  }
  if (resources.sounds?.[resourceId]) {
    selection.sounds.add(resourceId);
  }
  if (hasVoiceResourceId(resources.voices, resourceId)) {
    selection.voices.add(resourceId);
  }
  if (resources.particles?.[resourceId]) {
    selection.particles.add(resourceId);
  }
  if (resources.fonts?.[resourceId]) {
    selection.fonts.add(resourceId);
  }
  if (resources.colors?.[resourceId]) {
    selection.colors.add(resourceId);
  }
  if (resources.textStyles?.[resourceId]) {
    selection.textStyles.add(resourceId);
  }
  if (resources.layouts?.[resourceId]) {
    selection.layouts.add(resourceId);
  }
  if (resources.characters?.[resourceId]) {
    selection.characters.add(resourceId);
  }
  if (resources.transforms?.[resourceId]) {
    selection.transforms.add(resourceId);
  }
  if (resources.animations?.[resourceId]) {
    selection.animations.add(resourceId);
  }
};

const traverseScene = (value, handleEntry) => {
  if (!value || typeof value !== "object") {
    return;
  }

  if (Array.isArray(value)) {
    value.forEach((item) => {
      traverseScene(item, handleEntry);
    });
    return;
  }

  Object.entries(value).forEach(([key, entry]) => {
    handleEntry(key, entry);
    traverseScene(entry, handleEntry);
  });
};

const pickByIds = (items = {}, idSet) => {
  if (!idSet || idSet.size === 0) {
    return {};
  }

  return Array.from(idSet).reduce((result, id) => {
    if (items[id]) {
      result[id] = items[id];
    }
    return result;
  }, {});
};

const pickVoiceResourcesByIds = (voices = {}, idSet) => {
  if (!idSet || idSet.size === 0) {
    return {};
  }

  return Object.entries(voices || {}).reduce(
    (result, [sceneId, sceneVoices]) => {
      const pickedSceneVoices = pickByIds(sceneVoices, idSet);
      if (Object.keys(pickedSceneVoices).length > 0) {
        result[sceneId] = pickedSceneVoices;
      }
      return result;
    },
    {},
  );
};

const collectResourceSelectionFromValue = (projectData, value) => {
  const resources = projectData?.resources || {};
  const selection = createResourceSelection();
  const pendingLayoutIds = [];
  const queuedLayoutIds = new Set();
  const pendingTextStyleIds = [];
  const queuedTextStyleIds = new Set();

  const scanValue = (node) => {
    traverseScene(node, (key, entry) => {
      if (!RESOURCE_REFERENCE_KEYS.has(key)) {
        return;
      }

      const resourceIds = Array.isArray(entry) ? entry : [entry];
      resourceIds.forEach((resourceId) => {
        if (typeof resourceId !== "string") {
          return;
        }

        const hadLayout = selection.layouts.has(resourceId);
        const hadTextStyle = selection.textStyles.has(resourceId);
        addResourceIdToSelection(selection, resources, resourceId);

        if (
          !hadLayout &&
          selection.layouts.has(resourceId) &&
          !queuedLayoutIds.has(resourceId)
        ) {
          queuedLayoutIds.add(resourceId);
          pendingLayoutIds.push(resourceId);
        }

        if (
          !hadTextStyle &&
          selection.textStyles.has(resourceId) &&
          !queuedTextStyleIds.has(resourceId)
        ) {
          queuedTextStyleIds.add(resourceId);
          pendingTextStyleIds.push(resourceId);
        }
      });
    });
  };

  scanValue(value);
  traverseScene(value, (key, entry) => {
    if (
      key !== "character" ||
      !entry ||
      typeof entry !== "object" ||
      !Array.isArray(entry.items)
    ) {
      return;
    }

    entry.items.forEach((item) => {
      if (typeof item?.id === "string" && resources.characters?.[item.id]) {
        selection.characters.add(item.id);
      }
    });
  });

  while (pendingLayoutIds.length > 0) {
    const layoutId = pendingLayoutIds.shift();
    const layout = resources.layouts?.[layoutId];
    if (!layout) {
      continue;
    }
    scanValue(layout);
  }

  while (pendingTextStyleIds.length > 0) {
    const textStyleId = pendingTextStyleIds.shift();
    const textStyle = resources.textStyles?.[textStyleId];
    if (!textStyle) {
      continue;
    }
    scanValue(textStyle);
  }

  return selection;
};

const dedupeFileReferences = (fileReferences = []) => {
  const dedupedReferences = new Map();

  fileReferences.forEach((fileReference) => {
    const fileId = fileReference?.url;
    if (!fileId || dedupedReferences.has(fileId)) {
      return;
    }
    dedupedReferences.set(fileId, fileReference);
  });

  return Array.from(dedupedReferences.values());
};

const resolveTargetSceneIdFromActionEntry = (allScenes, entry) => {
  if (!entry || typeof entry !== "object") {
    return undefined;
  }

  if (typeof entry.sceneId === "string" && allScenes[entry.sceneId]) {
    return entry.sceneId;
  }

  if (typeof entry.sectionId !== "string" || entry.sectionId.length === 0) {
    return undefined;
  }

  for (const [sceneId, scene] of Object.entries(allScenes)) {
    if (scene?.sections?.[entry.sectionId]) {
      return sceneId;
    }
  }

  return undefined;
};

export const extractTransitionTargetSceneIds = (projectData, sceneId) => {
  const scene = projectData?.story?.scenes?.[sceneId];
  const allScenes = projectData?.story?.scenes || {};

  if (!scene) {
    return [];
  }

  const sceneIds = new Set();

  traverseScene(scene, (key, entry) => {
    if (!isSectionJumpActionType(key)) {
      return;
    }

    const targetSceneId = resolveTargetSceneIdFromActionEntry(allScenes, entry);
    if (!targetSceneId) {
      return;
    }

    sceneIds.add(targetSceneId);
  });

  return Array.from(sceneIds);
};

export const extractTransitionTargetSceneIdsFromActions = (
  actions,
  projectData,
) => {
  const allScenes = projectData?.story?.scenes || {};
  if (!actions || typeof actions !== "object") {
    return [];
  }

  const sceneIds = new Set();
  traverseScene(actions, (key, entry) => {
    if (!isSectionJumpActionType(key)) {
      return;
    }

    const targetSceneId = resolveTargetSceneIdFromActionEntry(allScenes, entry);
    if (!targetSceneId) {
      return;
    }

    sceneIds.add(targetSceneId);
  });

  return Array.from(sceneIds);
};

const getValueByPath = (source, path) => {
  if (!path) {
    return source;
  }

  return path.split(".").reduce((result, segment) => {
    if (result === null || result === undefined) {
      return undefined;
    }
    return result[segment];
  }, source);
};

export const resolveEventBindings = (value, eventData) => {
  if (Array.isArray(value)) {
    return value.map((entry) => resolveEventBindings(entry, eventData));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        resolveEventBindings(entry, eventData),
      ]),
    );
  }
  return resolveEventBindingString(value, eventData);
};

const resolveEventBindingString = (value, eventData) => {
  if (typeof value !== "string") {
    return value;
  }
  if (value === "_event") {
    return eventData;
  }
  if (!value.startsWith("_event.")) {
    return value;
  }

  const resolvedValue = getValueByPath(
    eventData,
    value.slice("_event.".length),
  );
  return resolvedValue === undefined ? value : resolvedValue;
};

export const extractSceneIdsFromValue = (value, projectData) => {
  const allScenes = projectData?.story?.scenes || {};
  const sceneIds = new Set();

  traverseScene(value, (key, entry) => {
    if (key !== "sceneId" || typeof entry !== "string" || !allScenes[entry]) {
      return;
    }

    sceneIds.add(entry);
  });

  return Array.from(sceneIds);
};

export const extractLayoutIdsFromValue = (value, projectData) => {
  const allLayouts = projectData?.resources?.layouts || {};
  if (!value || typeof value !== "object") {
    return [];
  }

  const layoutIds = new Set();

  const scanNode = (node) => {
    if (!node || typeof node !== "object") {
      return;
    }

    if (Array.isArray(node)) {
      node.forEach(scanNode);
      return;
    }

    if (typeof node.layoutId === "string" && allLayouts[node.layoutId]) {
      layoutIds.add(node.layoutId);
    }

    if (
      typeof node.resourceId === "string" &&
      allLayouts[node.resourceId] &&
      (typeof node.resourceType !== "string" ||
        node.resourceType === "layout" ||
        node.resourceType === "control")
    ) {
      layoutIds.add(node.resourceId);
    }

    Object.values(node).forEach(scanNode);
  };

  scanNode(value);
  return Array.from(layoutIds);
};

// A visual's own layout is built in its line, not in the resources. There its
// elements name some files directly, as a built project layout does: a
// video's, a particle's texture and a hover or click sound.
const collectBuiltVisualLayoutElements = (value) => {
  const layoutElements = [];

  traverseScene(value, (key, entry) => {
    if (key !== "visual" || !Array.isArray(entry?.items)) {
      return;
    }

    for (const item of entry.items) {
      if (Array.isArray(item?.layout?.elements)) {
        layoutElements.push(item.layout.elements);
      }
    }
  });

  return layoutElements;
};

export const extractFileIdsForScene = (projectData, sceneId) => {
  const scene = projectData?.story?.scenes?.[sceneId];
  const resources = projectData?.resources;

  if (!scene || !resources) {
    return [];
  }

  const selection = collectResourceSelectionFromValue(projectData, scene);
  const scopedLayouts = pickByIds(resources.layouts, selection.layouts);

  const scopedResources = {
    visualLayouts: collectBuiltVisualLayoutElements(scene),
    images: pickByIds(resources.images, selection.images),
    spritesheets: pickByIds(resources.spritesheets, selection.spritesheets),
    videos: pickByIds(resources.videos, selection.videos),
    sounds: pickByIds(resources.sounds, selection.sounds),
    voices: pickVoiceResourcesByIds(resources.voices, selection.voices),
    particles: pickByIds(resources.particles, selection.particles),
    fonts: pickByIds(resources.fonts, selection.fonts),
    colors: pickByIds(resources.colors, selection.colors),
    textStyles: pickByIds(resources.textStyles, selection.textStyles),
    layouts: scopedLayouts,
    characters: pickByIds(resources.characters, selection.characters),
    transforms: pickByIds(resources.transforms, selection.transforms),
    animations: pickByIds(resources.animations, selection.animations),
  };

  return dedupeFileReferences(extractFileIdsFromRenderState(scopedResources));
};

export const extractFileIdsForValue = (projectData, value) => {
  const resources = projectData?.resources;
  if (!resources || !value || typeof value !== "object") {
    return [];
  }

  const selection = collectResourceSelectionFromValue(projectData, value);
  const scopedResources = {
    visualLayouts: collectBuiltVisualLayoutElements(value),
    images: pickByIds(resources.images, selection.images),
    spritesheets: pickByIds(resources.spritesheets, selection.spritesheets),
    videos: pickByIds(resources.videos, selection.videos),
    sounds: pickByIds(resources.sounds, selection.sounds),
    voices: pickVoiceResourcesByIds(resources.voices, selection.voices),
    particles: pickByIds(resources.particles, selection.particles),
    fonts: pickByIds(resources.fonts, selection.fonts),
    colors: pickByIds(resources.colors, selection.colors),
    textStyles: pickByIds(resources.textStyles, selection.textStyles),
    layouts: pickByIds(resources.layouts, selection.layouts),
    characters: pickByIds(resources.characters, selection.characters),
    transforms: pickByIds(resources.transforms, selection.transforms),
    animations: pickByIds(resources.animations, selection.animations),
  };

  return dedupeFileReferences(extractFileIdsFromRenderState(scopedResources));
};

export const extractFileIdsForLayouts = (projectData, layoutIds = []) => {
  const resources = projectData?.resources;
  if (!resources || !Array.isArray(layoutIds) || layoutIds.length === 0) {
    return [];
  }

  const validLayoutIds = new Set(
    layoutIds.filter((layoutId) => typeof layoutId === "string" && layoutId),
  );
  const scopedLayouts = pickByIds(resources.layouts, validLayoutIds);

  if (Object.keys(scopedLayouts).length === 0) {
    return [];
  }

  const selection = collectResourceSelectionFromValue(
    projectData,
    scopedLayouts,
  );
  const scopedResources = {
    images: pickByIds(resources.images, selection.images),
    spritesheets: pickByIds(resources.spritesheets, selection.spritesheets),
    videos: pickByIds(resources.videos, selection.videos),
    sounds: pickByIds(resources.sounds, selection.sounds),
    particles: pickByIds(resources.particles, selection.particles),
    layouts: scopedLayouts,
    fonts: pickByIds(resources.fonts, selection.fonts),
    colors: pickByIds(resources.colors, selection.colors),
    textStyles: pickByIds(resources.textStyles, selection.textStyles),
  };

  return dedupeFileReferences(extractFileIdsFromRenderState(scopedResources));
};

export const extractFileIdsForScenes = (projectData, sceneIds = []) => {
  return dedupeFileReferences(
    sceneIds.flatMap((sceneId) => extractFileIdsForScene(projectData, sceneId)),
  );
};

export const extractInitialHybridSceneIds = (projectData, sceneId) => {
  if (!sceneId) {
    return [];
  }

  const relatedSceneIds = [
    sceneId,
    ...extractTransitionTargetSceneIds(projectData, sceneId),
  ];
  return Array.from(new Set(relatedSceneIds));
};

const asKeyboardMap = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }

  return value;
};

const KEYBOARD_KEY_CANONICAL_MAP = {
  enter: "enter",
  space: "space",
  esc: "escape",
  escape: "escape",
  ctrl: "ctrl",
  control: "ctrl",
  left: "arrowleft",
  arrowleft: "arrowleft",
  right: "arrowright",
  arrowright: "arrowright",
  up: "arrowup",
  arrowup: "arrowup",
  down: "arrowdown",
  arrowdown: "arrowdown",
};

const normalizeKeyboardKeyForGraphics = (key) => {
  return KEYBOARD_KEY_CANONICAL_MAP[key] ?? key;
};

export const getLayoutKeyboardResourceId = (layoutId) => {
  return `layout-keyboard:${layoutId}`;
};

const getKeyboardResourceActions = (interaction) => {
  if (interaction?.actions && typeof interaction.actions === "object") {
    return interaction.actions;
  }

  return getInteractionActions(interaction);
};

const getKeyboardResourcePayload = (interaction) => {
  if (interaction?.payload && typeof interaction.payload === "object") {
    return getInteractionPayload(interaction);
  }

  return {
    actions: getKeyboardResourceActions(interaction),
  };
};

const assignRouteGraphicsKeyboardPhase = ({ resource, keyboardMap, phase }) => {
  const input = asKeyboardMap(keyboardMap);
  if (!input) {
    return;
  }

  Object.entries(input).forEach(([key, interaction]) => {
    const resourceKey = normalizeKeyboardKeyForGraphics(key);
    const existingEntry = resource[resourceKey] ?? {};
    const payload = getKeyboardResourcePayload(interaction);

    resource[resourceKey] = {
      ...existingEntry,
      [phase]: {
        payload: structuredClone(payload),
      },
    };

    if (phase === "keydown") {
      resource[resourceKey].actions = structuredClone(
        getKeyboardResourceActions(interaction),
      );
    }
  });
};
export const toRouteGraphicsKeyboardResource = (keyboardMap, keyupMap) => {
  const hasKeydown = asKeyboardMap(keyboardMap);
  const hasKeyup = asKeyboardMap(keyupMap);
  if (!hasKeydown && !hasKeyup) {
    return {};
  }

  const resource = {};
  assignRouteGraphicsKeyboardPhase({
    resource,
    keyboardMap,
    phase: "keydown",
  });
  assignRouteGraphicsKeyboardPhase({
    resource,
    keyboardMap: keyupMap,
    phase: "keyup",
  });

  return resource;
};

export const toRouteEngineKeyboardResource = (keyboardMap) => {
  const input = asKeyboardMap(keyboardMap);
  if (!input) {
    return {};
  }

  const resource = {};
  Object.entries(input).forEach(([key, interaction]) => {
    const actions = getInteractionActions(interaction);
    resource[normalizeKeyboardKeyForGraphics(key)] = {
      actions: structuredClone(actions),
    };
  });

  return resource;
};

const asKeyboardPayload = (value, fallback = {}) => {
  if (value?.payload && typeof value.payload === "object") {
    return value.payload;
  }

  if (value?.actions && typeof value.actions === "object") {
    return {
      actions: value.actions,
    };
  }

  return fallback;
};

const toRouteGraphicsKeyboardEntry = (value = {}) => {
  const entry = {};

  if (value?.keydown && typeof value.keydown === "object") {
    entry.keydown = {
      payload: structuredClone(asKeyboardPayload(value.keydown)),
    };
  }

  if (value?.keyup && typeof value.keyup === "object") {
    entry.keyup = {
      payload: structuredClone(asKeyboardPayload(value.keyup)),
    };
  }

  if (!entry.keydown && !entry.keyup) {
    entry.keydown = {
      payload: structuredClone(asKeyboardPayload(value, {})),
    };
  }

  return entry;
};

export const prepareRenderStateKeyboardForGraphics = ({
  renderState,
  enableGlobalKeyboardBindings = true,
}) => {
  const existingGlobal =
    renderState?.global && typeof renderState.global === "object"
      ? renderState.global
      : {};
  const existingKeyboard = asKeyboardMap(existingGlobal.keyboard);

  if (!enableGlobalKeyboardBindings) {
    if (!existingKeyboard) {
      return renderState;
    }

    return {
      ...renderState,
      global: {
        ...existingGlobal,
        keyboard: undefined,
      },
    };
  }

  if (!existingKeyboard) {
    return renderState;
  }

  const normalizedKeyboard = {};
  Object.entries(existingKeyboard).forEach(([key, value]) => {
    normalizedKeyboard[normalizeKeyboardKeyForGraphics(key)] =
      toRouteGraphicsKeyboardEntry(value);
  });

  return {
    ...renderState,
    global: {
      ...existingGlobal,
      keyboard: normalizedKeyboard,
    },
  };
};

export const layoutHierarchyStructureToRenderState = (
  layout,
  imageItems,
  textStylesData,
  colorsData,
  fontsData,
  options = {},
) => {
  return buildLayoutRenderElements(
    layout,
    imageItems,
    textStylesData,
    colorsData,
    fontsData,
    options,
  );
};

// Undo history for layout and control elements. A snapshot records, for each
// element, its data, parent and index in a layout's { items, tree }, or null
// where it does not exist. restoreLayoutElementSnapshot brings elements back
// to a snapshot and lists the operations that save the same change.
// Copies plain data. Unlike structuredClone it also reads store drafts, which
// pages pass while a store action runs.
const cloneHistoryValue = (value) => {
  if (Array.isArray(value)) {
    return value.map(cloneHistoryValue);
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        cloneHistoryValue(entry),
      ]),
    );
  }
  return value;
};

const findElementTreeLocation = (nodes, elementId, parentId = null) => {
  for (const [index, node] of (nodes ?? []).entries()) {
    if (node.id === elementId) {
      return { node, parentId, index };
    }
    const location = findElementTreeLocation(node.children, elementId, node.id);
    if (location) {
      return location;
    }
  }
  return undefined;
};

const collectElementTreeIds = (node, ids = []) => {
  ids.push(node.id);
  for (const child of node.children ?? []) {
    collectElementTreeIds(child, ids);
  }
  return ids;
};

export const captureLayoutElementSnapshot = (elements, elementIds) => {
  const snapshot = {};
  for (const elementId of elementIds) {
    const item = elements?.items?.[elementId];
    const location = findElementTreeLocation(elements?.tree, elementId);
    if (!item || !location) {
      snapshot[elementId] = null;
      continue;
    }
    const { id: _id, ...data } = item;
    snapshot[elementId] = {
      parentId: location.parentId,
      index: location.index,
      data: cloneHistoryValue(data),
    };
  }
  return snapshot;
};

// Every element whose data, parent or index differs between two versions of
// a layout's elements.
export const getChangedLayoutElementIds = (before, after) => {
  const elementIds = [
    ...new Set([
      ...Object.keys(before?.items ?? {}),
      ...Object.keys(after?.items ?? {}),
    ]),
  ];
  const beforeSnapshot = captureLayoutElementSnapshot(before, elementIds);
  const afterSnapshot = captureLayoutElementSnapshot(after, elementIds);
  return elementIds.filter(
    (id) => !areEditHistoryValuesEqual(beforeSnapshot[id], afterSnapshot[id]),
  );
};

const cloneElementTree = (nodes) =>
  (nodes ?? []).map((node) => ({
    ...node,
    children: cloneElementTree(node.children),
  }));

const removeElementTreeNode = (nodes, elementId) => {
  for (const [index, node] of nodes.entries()) {
    if (node.id === elementId) {
      nodes.splice(index, 1);
      return node;
    }
    const removed = removeElementTreeNode(node.children, elementId);
    if (removed) {
      return removed;
    }
  }
  return undefined;
};

const insertElementTreeNode = (tree, node, parentId, index) => {
  const siblings =
    parentId === null
      ? tree
      : findElementTreeLocation(tree, parentId).node.children;
  siblings.splice(Math.min(Math.max(index, 0), siblings.length), 0, node);
};

// Applies one operation the way the model's element commands do, to
// elements whose items and tree this code owns.
const applyLayoutElementOperation = (elements, operation) => {
  const { type, elementId } = operation;
  if (type === "create") {
    elements.items[elementId] = {
      id: elementId,
      ...cloneHistoryValue(operation.data),
    };
    insertElementTreeNode(
      elements.tree,
      { id: elementId, children: [] },
      operation.parentId,
      operation.index,
    );
  } else if (type === "delete") {
    for (const id of operation.elementIds) {
      const node = removeElementTreeNode(elements.tree, id);
      for (const removedId of node ? collectElementTreeIds(node) : []) {
        delete elements.items[removedId];
      }
    }
  } else if (type === "move") {
    const node = removeElementTreeNode(elements.tree, elementId);
    insertElementTreeNode(
      elements.tree,
      node,
      operation.parentId,
      operation.index,
    );
  } else if (type === "update") {
    elements.items[elementId] = operation.replace
      ? { id: elementId, ...cloneHistoryValue(operation.data) }
      : { ...elements.items[elementId], ...cloneHistoryValue(operation.data) };
  }
};

// Brings the elements in `target` back to how it records them. Returns the
// restored elements and the create, delete, move, and update operations that
// save the change, in order. Returns valid: false when a restored element's
// parent would not exist, or when a delete would remove an element the target
// does not cover.
export const restoreLayoutElementSnapshot = ({ elements, target }) => {
  const working = {
    items: { ...elements?.items },
    tree: cloneElementTree(elements?.tree),
  };
  const operations = [];
  const run = (operation) => {
    operations.push(operation);
    applyLayoutElementOperation(working, operation);
  };
  const locate = (id) => findElementTreeLocation(working.tree, id);
  const elementIds = Object.keys(target);
  const stays = (id) => Boolean(target[id]);
  const restoredIds = elementIds.filter(stays);
  const removed = new Set(
    elementIds.filter((id) => target[id] === null && locate(id)),
  );

  // Each restored element's parent must stay or be restored.
  for (const id of restoredIds) {
    const { parentId } = target[id];
    if (
      parentId !== null &&
      !stays(parentId) &&
      (!locate(parentId) || removed.has(parentId))
    ) {
      return { valid: false };
    }
  }
  // A delete takes the descendants with it, so each must be covered: removed
  // too, or restored elsewhere, which takes its own children along.
  const coversDescendants = (node) =>
    node.children.every(
      (child) =>
        stays(child.id) ||
        (Object.hasOwn(target, child.id) && coversDescendants(child)),
    );
  for (const id of removed) {
    if (!coversDescendants(locate(id).node)) {
      return { valid: false };
    }
  }

  // Where an element ends up: its target parent, or where it is now.
  const getFinalParentId = (id) =>
    stays(id) ? target[id].parentId : (locate(id)?.parentId ?? null);
  const getFinalDepth = (parentId) => {
    let depth = 0;
    const visited = new Set();
    for (let id = parentId; id !== null; id = getFinalParentId(id)) {
      if (visited.has(id)) {
        return undefined;
      }
      visited.add(id);
      depth += 1;
    }
    return depth;
  };
  const isInsideRemoved = (id) => {
    for (let parentId = locate(id)?.parentId ?? null; parentId !== null; ) {
      if (removed.has(parentId)) {
        return true;
      }
      parentId = locate(parentId)?.parentId ?? null;
    }
    return false;
  };
  const holdsRestored = (node) =>
    node.children.some((child) => stays(child.id) || holdsRestored(child));

  // Delete first what holds nothing that stays, so siblings close up.
  const deletedFirst = [...removed].filter(
    (id) => !isInsideRemoved(id) && !holdsRestored(locate(id).node),
  );
  if (deletedFirst.length > 0) {
    run({ type: "delete", elementIds: deletedFirst });
  }

  // Then place each parent's children, parents nearest the root first, so a
  // parent exists before its children and nothing moves into its own
  // descendant. Within a list, elements the target does not cover keep their
  // order and fill the indexes the target leaves free; each element is moved
  // or created only if it is not already in place.
  const parentIds = [...new Set(restoredIds.map((id) => target[id].parentId))];
  const depths = new Map(parentIds.map((id) => [id, getFinalDepth(id)]));
  if ([...depths.values()].includes(undefined)) {
    return { valid: false };
  }
  parentIds.sort((a, b) => depths.get(a) - depths.get(b));
  for (const parentId of parentIds) {
    const children =
      parentId === null ? working.tree : locate(parentId).node.children;
    const kept = children
      .map((node) => node.id)
      .filter((id) => !Object.hasOwn(target, id));
    const placed = restoredIds
      .filter((id) => target[id].parentId === parentId)
      .sort((a, b) => target[a].index - target[b].index);
    const order = [];
    while (kept.length > 0 || placed.length > 0) {
      const takePlaced =
        placed.length > 0 &&
        (kept.length === 0 || target[placed[0]].index <= order.length);
      order.push(takePlaced ? placed.shift() : kept.shift());
    }
    for (const [index, id] of order.entries()) {
      const location = locate(id);
      if (!location) {
        run({
          type: "create",
          elementId: id,
          parentId,
          index,
          data: target[id].data,
        });
      } else if (location.parentId !== parentId || location.index !== index) {
        run({ type: "move", elementId: id, parentId, index });
      }
    }
  }

  // Restore each element's data.
  for (const id of restoredIds) {
    const { data } = target[id];
    const { id: _id, ...currentData } = working.items[id];
    if (areEditHistoryValuesEqual(currentData, data)) {
      continue;
    }
    if (data.type !== "folder") {
      run({ type: "update", elementId: id, data, replace: true });
      continue;
    }
    // Folders accept only name and hidden, and a replace would drop their
    // type. A key cannot be removed, so a cleared hidden becomes false.
    const folderData = { name: data.name };
    if (Object.hasOwn(data, "hidden") || Object.hasOwn(currentData, "hidden")) {
      folderData.hidden = data.hidden === true;
    }
    run({ type: "update", elementId: id, data: folderData, replace: false });
  }

  // Last, delete what held elements that have now moved out.
  const deletedLast = [...removed].filter(
    (id) => locate(id) && !isInsideRemoved(id),
  );
  if (deletedLast.length > 0) {
    run({ type: "delete", elementIds: deletedLast });
  }

  return { valid: true, elements: working, operations };
};
