import {
  hasPendingLayoutEditorVideos,
  loadAvailableLayoutEditorAssets,
  waitForLayoutEditorVideos,
} from "./support/layoutEditorAssetFeedback.js";
import { debounceTime, filter, fromEvent, tap } from "rxjs";
import {
  DEFAULT_PROJECT_RESOLUTION,
  requireProjectResolution,
} from "../../internal/projectResolution.js";
import { generateId, generatePrefixedId } from "../../internal/id.js";
import { normalizeLayoutRotation } from "../../internal/project/layout.js";
import {
  canResizeLayoutEditorItemHeight,
  canResizeLayoutEditorItemWidth,
  getMinLayoutEditorItemSize,
  MIN_LAYOUT_EDITOR_ITEM_SIZE,
} from "../../internal/layoutEditorElementRegistry.js";
import { createTransformKeyboardIntent } from "../../internal/transformKeyboard.js";
import { selectLayoutPreviewSampleText } from "../../internal/ui/layoutPreviewSampleText.js";
import {
  createLayoutEditorAssetReferences,
  createLayoutEditorHoverOverlay,
  createLayoutEditorRenderedElements,
  createLayoutEditorSelectionRenderState,
  omitUnavailableLayoutElements,
} from "./support/layoutEditorCanvasRender.js";
import {
  resolveLayoutEditorCanvasHitPath,
  selectLayoutEditorCanvasClick,
  selectLayoutEditorCanvasHover,
  selectNextLayoutEditorCanvasHit,
} from "./support/layoutEditorCanvasSelection.js";
import {
  calculateLayoutEditorRotationDragUpdate,
  createLayoutEditorRotationDragStart,
  LAYOUT_EDITOR_ROTATION_TARGET_ID,
  resolveLayoutEditorAxisRotationFromBounds,
  resolveLayoutEditorRotationPivotFromBounds,
} from "./support/layoutEditorCanvasRotation.js";

const KEYBOARD_SAVE_DELAY = 1000;

const KEYBOARD_UNITS = {
  NORMAL: 1,
  FAST: 10,
};
const RESIZE_TARGET_PREFIX = "selected-border-resize-";
const POINTER_DRAG_THRESHOLD = 4;

const mountSubscriptions = (deps) => {
  const streams = subscriptions(deps) || [];
  const active = streams.map((stream) => stream.subscribe());
  return () => active.forEach((subscription) => subscription?.unsubscribe?.());
};

const requireCanvasResolution = (props = {}) => {
  return requireProjectResolution(
    props.resolution ?? DEFAULT_PROJECT_RESOLUTION,
    "Layout editor canvas resolution",
  );
};

const getLayoutItemById = (props = {}, itemId) => {
  const item = props.layoutState?.elements?.items?.[itemId];
  if (!itemId || !item) {
    return undefined;
  }

  return {
    id: itemId,
    ...item,
  };
};

const getSelectedItem = (props = {}, pendingUpdatedItem) => {
  if (pendingUpdatedItem) {
    return pendingUpdatedItem;
  }

  return getLayoutItemById(props, props.selectedItemId);
};

const toStoredItem = (item = {}) => {
  const nextItem = {};

  for (const [key, value] of Object.entries(item)) {
    if (key === "id") {
      continue;
    }

    nextItem[key] = value;
  }

  return nextItem;
};

const createLayoutDataWithUpdatedItem = (layoutData, updatedItem) => {
  if (!updatedItem?.id) {
    return layoutData;
  }

  const nextItems = Object.assign({}, layoutData?.items);
  nextItems[updatedItem.id] = toStoredItem(updatedItem);

  return {
    tree: layoutData?.tree ?? [],
    items: nextItems,
  };
};

// The page has ensured the repository before it gives the canvas a layout,
// so each render reads its state without ensuring it again, which validates
// the whole project.
const getRepositoryState = (deps) => deps.projectService.getRepositoryState();

const areCanvasItemsEquivalent = (left, right) => {
  if (!left || !right) {
    return false;
  }

  return (
    left.id === right.id &&
    left.x === right.x &&
    left.y === right.y &&
    left.width === right.width &&
    left.height === right.height &&
    (left.rotation ?? 0) === (right.rotation ?? 0)
  );
};

const areCanvasLayoutStatesEquivalent = (left = {}, right = {}) => {
  return (
    left?.id === right?.id &&
    left?.layoutType === right?.layoutType &&
    left?.layoutSchemaVersion === right?.layoutSchemaVersion &&
    left?.elements === right?.elements
  );
};

const isCanvasRenderRequestStale = (deps, renderRequestId) => {
  return deps.store.selectActiveRenderRequestId() !== renderRequestId;
};

const finishStaleCanvasRender = (deps, renderRequestId) => {
  if (!isCanvasRenderRequestStale(deps, renderRequestId)) {
    return false;
  }
  return true;
};

export const applyCanvasItemDragChange = ({
  item,
  dragStartPosition,
  x,
  y,
} = {}) => {
  if (
    !item ||
    !dragStartPosition ||
    typeof x !== "number" ||
    typeof y !== "number"
  ) {
    return item;
  }

  return {
    ...item,
    x: dragStartPosition.itemStartX + x - dragStartPosition.x,
    y: dragStartPosition.itemStartY + y - dragStartPosition.y,
  };
};

const getAspectRatioLock = (item = {}) => {
  const aspectRatioLock = Number(item.aspectRatioLock);
  if (Number.isFinite(aspectRatioLock) && aspectRatioLock > 0) {
    return aspectRatioLock;
  }

  return undefined;
};

const canResizeCanvasItemForEdge = (item = {}, resizeEdge) => {
  if (resizeEdge === "left" || resizeEdge === "right") {
    return canResizeLayoutEditorItemWidth(item);
  }

  if (resizeEdge === "top" || resizeEdge === "bottom") {
    return canResizeLayoutEditorItemHeight(item);
  }

  return false;
};

const toRadians = (degrees) => (degrees * Math.PI) / 180;

const clampResizeDimension = (value, min = MIN_LAYOUT_EDITOR_ITEM_SIZE) => {
  if (!Number.isFinite(value)) {
    return min;
  }

  return Math.max(min, Math.round(value));
};

export const applyCanvasItemResizeChange = ({
  item,
  dragStartPosition,
  resizeEdge,
  x,
  y,
} = {}) => {
  if (
    !item ||
    !dragStartPosition ||
    typeof resizeEdge !== "string" ||
    typeof x !== "number" ||
    typeof y !== "number"
  ) {
    return item;
  }

  // Only the sides that change need a start size. Text sets only the side it
  // wraps at, its width or, written vertically, its height, and measures the
  // other.
  const aspectRatioLock = getAspectRatioLock(item);
  const keepsAspectRatio = aspectRatioLock !== undefined;
  const resizesWidth =
    resizeEdge === "left" || resizeEdge === "right" || keepsAspectRatio;
  const resizesHeight =
    resizeEdge === "top" || resizeEdge === "bottom" || keepsAspectRatio;
  if (
    (resizesWidth && typeof dragStartPosition.itemStartWidth !== "number") ||
    (resizesHeight && typeof dragStartPosition.itemStartHeight !== "number")
  ) {
    return item;
  }

  const pointerDeltaX = x - dragStartPosition.x;
  const pointerDeltaY = y - dragStartPosition.y;
  // The handles turn with the element, so the pointer movement is measured
  // along the element's own axes as they appear on the canvas.
  const axisRadians = toRadians(
    dragStartPosition.axisRotation ?? item.rotation ?? 0,
  );
  const deltaX =
    pointerDeltaX * Math.cos(axisRadians) +
    pointerDeltaY * Math.sin(axisRadians);
  const deltaY =
    pointerDeltaY * Math.cos(axisRadians) -
    pointerDeltaX * Math.sin(axisRadians);
  const nextItem = {
    ...item,
  };
  // While the aspect ratio is fixed, the pair stops shrinking when the
  // shorter side reaches its least size.
  const minWidth = getMinLayoutEditorItemSize({
    name: "width",
    aspectRatioLock,
  });
  const minHeight = getMinLayoutEditorItemSize({
    name: "height",
    aspectRatioLock,
  });

  if (!canResizeCanvasItemForEdge(item, resizeEdge)) {
    return item;
  }

  if (resizeEdge === "left") {
    nextItem.width = clampResizeDimension(
      dragStartPosition.itemStartWidth - deltaX,
      minWidth,
    );
    if (aspectRatioLock) {
      nextItem.height = clampResizeDimension(nextItem.width / aspectRatioLock);
    }
  } else if (resizeEdge === "right") {
    nextItem.width = clampResizeDimension(
      dragStartPosition.itemStartWidth + deltaX,
      minWidth,
    );
    if (aspectRatioLock) {
      nextItem.height = clampResizeDimension(nextItem.width / aspectRatioLock);
    }
  } else if (resizeEdge === "top") {
    nextItem.height = clampResizeDimension(
      dragStartPosition.itemStartHeight - deltaY,
      minHeight,
    );
    if (aspectRatioLock) {
      nextItem.width = clampResizeDimension(nextItem.height * aspectRatioLock);
    }
  } else if (resizeEdge === "bottom") {
    nextItem.height = clampResizeDimension(
      dragStartPosition.itemStartHeight + deltaY,
      minHeight,
    );
    if (aspectRatioLock) {
      nextItem.width = clampResizeDimension(nextItem.height * aspectRatioLock);
    }
  }

  // The position is the anchor point, and the element turns around it. Move
  // it so the side opposite the dragged one stays where it was: the right and
  // bottom sides for the left and top handles, the left and top sides
  // otherwise.
  const widthChange = resizesWidth
    ? nextItem.width - dragStartPosition.itemStartWidth
    : 0;
  const heightChange = resizesHeight
    ? nextItem.height - dragStartPosition.itemStartHeight
    : 0;
  const shiftX =
    ((item.anchorX ?? 0) - (resizeEdge === "left" ? 1 : 0)) * widthChange;
  const shiftY =
    ((item.anchorY ?? 0) - (resizeEdge === "top" ? 1 : 0)) * heightChange;
  const itemRadians = toRadians(item.rotation ?? 0);
  nextItem.x =
    dragStartPosition.itemStartX +
    Math.round(shiftX * Math.cos(itemRadians) - shiftY * Math.sin(itemRadians));
  nextItem.y =
    dragStartPosition.itemStartY +
    Math.round(shiftX * Math.sin(itemRadians) + shiftY * Math.cos(itemRadians));

  return nextItem;
};

export const applyCanvasItemRotationChange = ({ item, rotation } = {}) => {
  if (!item || !Number.isFinite(rotation)) {
    return item;
  }

  const normalizedRotation = normalizeLayoutRotation(rotation);
  if (item.rotation === normalizedRotation) {
    return item;
  }

  return {
    ...item,
    rotation: normalizedRotation,
  };
};

const getDragModeFromTargetId = (targetId) => {
  if (targetId === LAYOUT_EDITOR_ROTATION_TARGET_ID) {
    return "rotate";
  }

  if (targetId?.startsWith(RESIZE_TARGET_PREFIX)) {
    return targetId.slice(RESIZE_TARGET_PREFIX.length);
  }

  return "move";
};

const findCanvasTargetBounds = (deps, { targetId, position } = {}) => {
  if (!targetId || !position) {
    return undefined;
  }

  const hits = deps.graphicsService.hitTestElementBounds({
    x: position.x,
    y: position.y,
  });

  for (const hit of hits) {
    const target = hit.path?.find(({ id }) => id === targetId);
    if (target?.bounds) {
      return target.bounds;
    }
  }

  return undefined;
};

const resolveRotationDragPivot = (
  deps,
  payload,
  position,
  { requireTargetBounds = false } = {},
) => {
  const targetBounds = findCanvasTargetBounds(deps, {
    targetId: payload.targetId,
    position,
  });
  const boundsPivot = resolveLayoutEditorRotationPivotFromBounds({
    bounds: targetBounds,
  });
  if (boundsPivot) {
    return boundsPivot;
  }

  if (
    requireTargetBounds ||
    !Number.isFinite(payload.rotationPivotX) ||
    !Number.isFinite(payload.rotationPivotY)
  ) {
    return undefined;
  }

  return {
    x: payload.rotationPivotX,
    y: payload.rotationPivotY,
  };
};

// The handle is drawn inside every rotated ancestor of the element, so its
// drawn bounds give the direction of the element's axes on the canvas.
const resolveResizeAxisRotation = (deps, payload, dragMode) => {
  if (dragMode === "move" || dragMode === "rotate") {
    return undefined;
  }

  return resolveLayoutEditorAxisRotationFromBounds({
    bounds: findCanvasTargetBounds(deps, {
      targetId: payload.targetId,
      position: deps.store.selectLastPointerPosition(),
    }),
  });
};

const startCanvasRotationDrag = (
  deps,
  { currentItem, payload, position, requireTargetBounds = false } = {},
) => {
  const pivot = resolveRotationDragPivot(deps, payload, position, {
    requireTargetBounds,
  });
  const dragStart = createLayoutEditorRotationDragStart({
    x: position?.x,
    y: position?.y,
    pivotX: pivot?.x,
    pivotY: pivot?.y,
    itemRotation: currentItem.rotation,
  });
  if (!dragStart) {
    return false;
  }

  deps.store.setRotationDragStart({ dragStart });
  return true;
};

const isDeepSelectModifierActive = (event = {}) => {
  return event.metaKey === true || event.ctrlKey === true;
};

const toRendererPointerPosition = (deps, event = {}) => {
  const canvasBounds = deps.refs.canvas.getBoundingClientRect();
  if (canvasBounds.width <= 0 || canvasBounds.height <= 0) {
    return undefined;
  }

  const { width, height } = requireCanvasResolution(deps.props);
  const localX = event.clientX - canvasBounds.left;
  const localY = event.clientY - canvasBounds.top;

  if (
    localX < 0 ||
    localY < 0 ||
    localX > canvasBounds.width ||
    localY > canvasBounds.height
  ) {
    return undefined;
  }

  return {
    x: (localX / canvasBounds.width) * width,
    y: (localY / canvasBounds.height) * height,
    clientX: event.clientX,
    clientY: event.clientY,
    pointerType: event.pointerType,
  };
};

const getCanvasUnitsPerCssPixel = (deps, props = deps.props) => {
  const canvasBounds = deps.refs.canvas.getBoundingClientRect();
  if (canvasBounds.width <= 0) {
    return 1;
  }

  const { width } = requireCanvasResolution(props);
  return width / canvasBounds.width;
};

const toMoveDragPosition = (position) => ({
  ...position,
  x: Math.round(position.x),
  y: Math.round(position.y),
});

const hitTestCanvasPosition = (deps, position) => {
  if (!position) {
    return {
      blocked: false,
      path: [],
    };
  }

  const hits = deps.graphicsService.hitTestElementBounds({
    x: position.x,
    y: position.y,
  });

  return resolveLayoutEditorCanvasHitPath({
    hits,
    occurrencesById: deps.store.selectSelectionOccurrencesById(),
  });
};

const areBoundsCornersEqual = (left, right) => {
  const leftCorners = left?.corners ?? [];
  const rightCorners = right?.corners ?? [];

  return (
    leftCorners.length === rightCorners.length &&
    leftCorners.every((corner, index) => {
      return (
        corner.x === rightCorners[index]?.x &&
        corner.y === rightCorners[index]?.y
      );
    })
  );
};

const areCanvasSelectionsEqual = (left, right) => {
  if (!left || !right) {
    return left === right;
  }

  return (
    left.itemId === right.itemId &&
    left.occurrenceId === right.occurrenceId &&
    areBoundsCornersEqual(left.bounds, right.bounds)
  );
};

const renderCanvasHoverOverlay = (deps, selection) => {
  const { elements, canvasUnitsPerCssPixel } =
    deps.store.selectCanvasRenderState();
  if (elements.length === 0) {
    return;
  }

  const hoverElements = createLayoutEditorHoverOverlay({
    bounds: selection?.bounds,
    canvasUnitsPerCssPixel,
  });
  const selectionOverlayIndex = elements.findIndex(({ id }) => {
    return id?.startsWith("selected-border");
  });
  const renderedElements =
    selectionOverlayIndex < 0
      ? [...elements, ...hoverElements]
      : [
          ...elements.slice(0, selectionOverlayIndex),
          ...hoverElements,
          ...elements.slice(selectionOverlayIndex),
        ];
  deps.graphicsService.render({
    elements: renderedElements,
    animations: [],
  });
};

const clearCanvasHover = (deps) => {
  if (!deps.store.selectHoveredSelection()) {
    return;
  }

  deps.store.clearHoveredSelection();
  renderCanvasHoverOverlay(deps);
};

const updateCanvasHover = (deps) => {
  const position = deps.store.selectLastPointerPosition();
  const pointerGesture = deps.store.selectPointerGesture();
  const { isDragging } = deps.store.selectDragging();
  if (
    deps.props.disableSelection === true ||
    !position ||
    position.pointerType === "touch" ||
    pointerGesture?.moved === true ||
    isDragging
  ) {
    clearCanvasHover(deps);
    return;
  }

  const hitResolution = hitTestCanvasPosition(deps, position);
  const selection = selectLayoutEditorCanvasHover(hitResolution, {
    deepSelect: deps.store.selectDeepSelectActive(),
    selectedOccurrenceId: deps.store.selectResolvedSelectedOccurrenceId(),
  });
  const currentSelection = deps.store.selectHoveredSelection();

  if (areCanvasSelectionsEqual(currentSelection, selection)) {
    return;
  }

  deps.store.setHoveredSelection({ selection });
  renderCanvasHoverOverlay(deps, selection);
};

const scheduleCanvasHoverUpdate = (deps) => {
  if (deps.store.selectHoverFrameId() !== undefined) {
    return;
  }

  if (typeof globalThis.requestAnimationFrame !== "function") {
    updateCanvasHover(deps);
    return;
  }

  const frameId = globalThis.requestAnimationFrame(() => {
    deps.store.setHoverFrameId({ frameId: undefined });
    updateCanvasHover(deps);
  });
  deps.store.setHoverFrameId({ frameId });
};

const dispatchSelectedElementMetrics = (deps, { itemId, metrics } = {}) => {
  deps.dispatchEvent(
    new CustomEvent("selected-element-metrics-change", {
      detail: {
        itemId,
        metrics,
      },
      bubbles: true,
      composed: true,
    }),
  );
};

const restoreCanvasHoverAfterRender = (deps) => {
  deps.store.clearHoveredSelection();
  const position = deps.store.selectLastPointerPosition();
  if (
    position &&
    position.pointerType !== "touch" &&
    deps.store.selectDragging().isDragging !== true
  ) {
    scheduleCanvasHoverUpdate(deps);
  }
};

const renderCachedCanvasChrome = (
  deps,
  { canvasUnitsPerCssPixel = getCanvasUnitsPerCssPixel(deps) } = {},
) => {
  const { baseElements, parsedElements } = deps.store.selectCanvasRenderState();
  if (baseElements.length === 0 || parsedElements.length === 0) {
    return false;
  }

  const { occurrencesById, occurrenceIdsByOwner } =
    deps.store.selectSelectionOccurrenceState();
  const { elements, selectedElementMetrics } =
    createLayoutEditorSelectionRenderState({
      baseElements,
      parsedElements,
      selectedItemId: deps.props.selectedItemId,
      selectedOccurrenceId: deps.store.selectSelectedOccurrenceId(),
      occurrencesById,
      occurrenceIdsByOwner,
      selectedItem:
        deps.props.layoutState?.elements?.items?.[deps.props.selectedItemId],
      disableMoveDrag: deps.props.disableMoveDrag === true,
      canvasUnitsPerCssPixel,
    });

  deps.graphicsService.render({
    elements,
    animations: [],
  });
  deps.store.setCanvasRenderState({
    elements,
    baseElements,
    parsedElements,
    canvasUnitsPerCssPixel,
  });
  dispatchSelectedElementMetrics(deps, {
    itemId: deps.props.selectedItemId,
    metrics: selectedElementMetrics,
  });
  restoreCanvasHoverAfterRender(deps);
  return true;
};

const updateCanvasElementsByOccurrence = (
  elements,
  occurrenceIds,
  updateElement,
) => {
  let updateCount = 0;
  const visit = (element) => {
    if (!element || typeof element !== "object") {
      return element;
    }

    let nextElement = element;
    if (occurrenceIds.has(element.id)) {
      updateCount += 1;
      // Apply transient changes at each outer occurrence only. Fragment children
      // share that owner and would otherwise receive the same delta twice.
      return updateElement(element);
    }

    if (Array.isArray(element.children)) {
      const children = element.children.map(visit);
      if (children.some((child, index) => child !== element.children[index])) {
        nextElement = { ...nextElement, children };
      }
    }

    return nextElement;
  };

  return {
    elements: elements.map(visit),
    updateCount,
  };
};

const createTransientCanvasItemUpdater = ({ updatedItem, dragging } = {}) => {
  const dragStart = dragging?.dragStartPosition;
  if (!updatedItem || !dragStart) {
    return undefined;
  }

  const deltaX = Number.isFinite(updatedItem.x)
    ? updatedItem.x - (dragStart.itemStartX ?? updatedItem.x)
    : 0;
  const deltaY = Number.isFinite(updatedItem.y)
    ? updatedItem.y - (dragStart.itemStartY ?? updatedItem.y)
    : 0;
  const deltaWidth = Number.isFinite(updatedItem.width)
    ? updatedItem.width - (dragStart.itemStartWidth ?? updatedItem.width)
    : 0;
  const deltaHeight = Number.isFinite(updatedItem.height)
    ? updatedItem.height - (dragStart.itemStartHeight ?? updatedItem.height)
    : 0;
  const rotationDelta = Number.isFinite(dragStart.rotationDelta)
    ? dragStart.rotationDelta
    : 0;

  return (element) => {
    const nextElement = { ...element };
    if (deltaX !== 0) {
      nextElement.x = (Number.isFinite(element.x) ? element.x : 0) + deltaX;
    }
    if (deltaY !== 0) {
      nextElement.y = (Number.isFinite(element.y) ? element.y : 0) + deltaY;
    }
    if (deltaWidth !== 0 && Number.isFinite(element.width)) {
      nextElement.width = element.width + deltaWidth;
    }
    if (deltaHeight !== 0 && Number.isFinite(element.height)) {
      nextElement.height = element.height + deltaHeight;
    }
    // A parsed element is placed by its top left corner, with the anchor
    // point kept as an origin inside it. The origin grows with the size, so
    // the corner moves back by as much.
    if (
      deltaWidth !== 0 &&
      Number.isFinite(element.originX) &&
      element.width > 0
    ) {
      nextElement.originX = Math.round(
        (element.originX / element.width) * nextElement.width,
      );
      nextElement.x =
        (nextElement.x ?? 0) - (nextElement.originX - element.originX);
    }
    if (
      deltaHeight !== 0 &&
      Number.isFinite(element.originY) &&
      element.height > 0
    ) {
      nextElement.originY = Math.round(
        (element.originY / element.height) * nextElement.height,
      );
      nextElement.y =
        (nextElement.y ?? 0) - (nextElement.originY - element.originY);
    }
    if (rotationDelta !== 0) {
      nextElement.rotation =
        (Number.isFinite(element.rotation) ? element.rotation : 0) +
        rotationDelta;
    }
    return nextElement;
  };
};

const renderTransientCanvasItem = (deps, updatedItem) => {
  const { store, props, graphicsService } = deps;
  const dragRenderState = store.selectDragRenderState();
  if (!dragRenderState) {
    return false;
  }
  const {
    baseElements,
    parsedElements,
    occurrencesById,
    occurrenceIdsByOwner,
  } = dragRenderState;
  const { canvasUnitsPerCssPixel } = store.selectCanvasRenderState();
  const occurrenceIds = new Set(occurrenceIdsByOwner[updatedItem.id] ?? []);
  const updateElement = createTransientCanvasItemUpdater({
    updatedItem,
    dragging: store.selectDragging(),
  });
  if (
    baseElements.length === 0 ||
    parsedElements.length === 0 ||
    occurrenceIds.size === 0 ||
    !updateElement
  ) {
    return false;
  }

  const nextBaseState = updateCanvasElementsByOccurrence(
    baseElements,
    occurrenceIds,
    updateElement,
  );
  const nextParsedState = updateCanvasElementsByOccurrence(
    parsedElements,
    occurrenceIds,
    updateElement,
  );
  if (nextBaseState.updateCount === 0 || nextParsedState.updateCount === 0) {
    return false;
  }

  const { elements, selectedElementMetrics } =
    createLayoutEditorSelectionRenderState({
      baseElements: nextBaseState.elements,
      parsedElements: nextParsedState.elements,
      selectedItemId: updatedItem.id,
      selectedOccurrenceId: store.selectSelectedOccurrenceId(),
      occurrencesById,
      occurrenceIdsByOwner,
      selectedItem: updatedItem,
      disableMoveDrag: props.disableMoveDrag === true,
      canvasUnitsPerCssPixel,
    });
  // A full render awaiting assets must not paint over this newer position.
  store.setActiveRenderRequestId({ requestId: undefined });
  graphicsService.render({ elements, animations: [] });
  store.setCanvasRenderState({
    elements,
    baseElements: nextBaseState.elements,
    parsedElements: nextParsedState.elements,
    canvasUnitsPerCssPixel,
  });
  dispatchSelectedElementMetrics(deps, {
    itemId: updatedItem.id,
    metrics: selectedElementMetrics,
  });
  return true;
};

const dispatchCanvasSelection = (deps, selection) => {
  const shouldRefreshSelectedOccurrence =
    selection?.itemId === deps.props.selectedItemId &&
    selection.occurrenceId !== deps.store.selectSelectedOccurrenceId();

  if (selection) {
    deps.store.setSelectedOccurrence({
      occurrenceId: selection.occurrenceId,
      ownerItemId: selection.itemId,
    });
  } else {
    deps.store.clearSelectedOccurrence();
  }

  deps.dispatchEvent(
    new CustomEvent("selection-change", {
      detail: {
        itemId: selection?.itemId,
        occurrenceId: selection?.occurrenceId,
      },
      bubbles: true,
      composed: true,
    }),
  );

  if (shouldRefreshSelectedOccurrence) {
    renderCachedCanvasChrome(deps);
  }
};

const selectCanvasPointerDragTarget = (deps, { event, hitResolution } = {}) => {
  const selectedOccurrenceId = deps.store.selectResolvedSelectedOccurrenceId();
  const selectedSelection = hitResolution.path?.find(
    ({ occurrenceId }) => occurrenceId === selectedOccurrenceId,
  );
  if (selectedSelection && !isDeepSelectModifierActive(event)) {
    return selectedSelection;
  }

  const hoveredSelection = deps.store.selectHoveredSelection();
  const hoveredSelectionIsUnderPointer = hitResolution.path?.some(
    ({ itemId, occurrenceId }) => {
      return (
        itemId === hoveredSelection?.itemId &&
        occurrenceId === hoveredSelection?.occurrenceId
      );
    },
  );
  if (hoveredSelectionIsUnderPointer) {
    return hoveredSelection;
  }

  const hoverSelection = selectLayoutEditorCanvasHover(hitResolution, {
    deepSelect: isDeepSelectModifierActive(event),
    selectedOccurrenceId,
  });
  if (hoverSelection) {
    return hoverSelection;
  }

  return hitResolution.path?.find(
    ({ occurrenceId }) => occurrenceId === selectedOccurrenceId,
  );
};

const startCanvasPointerSelectionDrag = (
  deps,
  { event, pointerGesture } = {},
) => {
  const selection = pointerGesture.dragSelection;

  deps.store.setPointerGesture({
    gesture: {
      ...pointerGesture,
      moved: true,
    },
  });
  clearCanvasHover(deps);

  if (!selection) {
    return false;
  }

  dispatchCanvasSelection(deps, selection);
  const pendingUpdatedItem = deps.store.selectPendingUpdatedItem();
  const currentItem =
    pendingUpdatedItem?.id === selection.itemId
      ? pendingUpdatedItem
      : getLayoutItemById(deps.props, selection.itemId);
  const canMove =
    currentItem &&
    Number.isFinite(currentItem.x) &&
    Number.isFinite(currentItem.y) &&
    deps.props.disableInteraction !== true &&
    deps.props.disableMoveDrag !== true;
  if (!canMove) {
    return false;
  }

  deps.store.setPointerGesture({
    gesture: {
      ...pointerGesture,
      moved: true,
      directDragItemId: selection.itemId,
    },
  });
  deps.store.setPendingUpdatedItem({ updatedItem: currentItem });
  deps.store.startDragging({ dragMode: "move" });
  deps.store.setDragStartPosition({
    x: Math.round(pointerGesture.startX),
    y: Math.round(pointerGesture.startY),
    itemStartX: currentItem.x,
    itemStartY: currentItem.y,
    itemStartWidth: currentItem.width,
    itemStartHeight: currentItem.height,
  });
  event.currentTarget?.setPointerCapture?.(event.pointerId);
  deps.render();
  return true;
};

export const applyCanvasItemKeyboardChange = ({
  item,
  key,
  unit = 1,
  resize = false,
} = {}) => {
  if (!item || typeof key !== "string") {
    return item;
  }

  const intent = createTransformKeyboardIntent({ key, resize, unit });
  if (!intent) {
    return item;
  }

  if (
    intent.type === "resize" &&
    intent.axis === "x" &&
    !canResizeLayoutEditorItemWidth(item)
  ) {
    return item;
  }

  if (
    intent.type === "resize" &&
    intent.axis === "y" &&
    !canResizeLayoutEditorItemHeight(item)
  ) {
    return item;
  }

  const fieldName =
    intent.type === "resize"
      ? intent.axis === "x"
        ? "width"
        : "height"
      : intent.axis;
  // Folders have no position or size to nudge.
  if (!Number.isFinite(item[fieldName])) {
    return item;
  }

  if (intent.type === "move") {
    return {
      ...item,
      [fieldName]: Math.round(item[fieldName] + intent.delta),
    };
  }

  // A size stops at its least, as resizing with the pointer does, and moves
  // the other with it while the aspect ratio is fixed.
  const aspectRatioLock = getAspectRatioLock(item);
  const nextValue = clampResizeDimension(
    item[fieldName] + intent.delta,
    getMinLayoutEditorItemSize({ name: fieldName, aspectRatioLock }),
  );
  if (nextValue === item[fieldName]) {
    return item;
  }

  const nextItem = {
    ...item,
    [fieldName]: nextValue,
  };
  if (aspectRatioLock) {
    if (fieldName === "width") {
      nextItem.height = clampResizeDimension(nextValue / aspectRatioLock);
    } else {
      nextItem.width = clampResizeDimension(nextValue * aspectRatioLock);
    }
  }
  return nextItem;
};

const dispatchCanvasItemEvent = (deps, eventName, updatedItem) => {
  if (!updatedItem?.id) {
    return;
  }

  deps.dispatchEvent(
    new CustomEvent(eventName, {
      detail: {
        itemId: updatedItem.id,
        updatedItem,
      },
      bubbles: true,
      composed: true,
    }),
  );
};

// The graphics free the pictures and videos nobody needs once too many are
// loaded, as after trying one picture after another. What the last render asked
// for stays: a render before it no longer draws.
const setCanvasAssetsNeeded = (deps, owner, fileReferences) => {
  deps.graphicsService.setNeededAssets({
    owner,
    fileIds: fileReferences.map(({ url }) => url),
  });
};

const prefetchLayoutEditorAssets = async (
  deps,
  props = deps.props,
  _options = {},
) => {
  if (!deps.store.selectIsGraphicsReady()) {
    return;
  }

  try {
    await deps.graphicsService.waitUntilReady?.();
    const repositoryState = getRepositoryState(deps);
    const layoutState = {
      id: props.layoutState?.id,
      layoutType: props.layoutState?.layoutType,
      layoutSchemaVersion: props.layoutState?.layoutSchemaVersion,
      elements: props.layoutState?.elements,
    };
    const { fileReferences } = createLayoutEditorAssetReferences({
      layoutState,
      repositoryState,
      previewData: props.previewData,
      resolution: props.resolution,
      sampleText: selectLayoutPreviewSampleText(deps.i18n),
      sceneBackdrop: props.sceneBackdrop,
    });

    if (fileReferences.length === 0) {
      return;
    }

    setCanvasAssetsNeeded(deps, "layout-editor-prefetch", fileReferences);
    await loadAvailableLayoutEditorAssets(
      deps,
      fileReferences,
      repositoryState,
    );
  } catch (error) {
    console.error("[layoutEditorCanvas] Failed to prefetch assets", error);
  }
};

const renderLayoutEditorCanvas = async (
  deps,
  props = deps.props,
  { clearFirst = false, updatedItem } = {},
) => {
  const renderRequestId = generateId();
  const wasVideoLoading = deps.store.selectIsVideoLoading();
  deps.store.setActiveRenderRequestId({
    requestId: renderRequestId,
  });
  if (wasVideoLoading) deps.render();
  if (!deps.store.selectIsGraphicsReady()) {
    return;
  }

  try {
    await deps.graphicsService.waitUntilReady?.();
    if (finishStaleCanvasRender(deps, renderRequestId)) {
      return;
    }
    const repositoryState = getRepositoryState(deps);
    if (finishStaleCanvasRender(deps, renderRequestId)) {
      return;
    }
    const layoutData = updatedItem
      ? createLayoutDataWithUpdatedItem(
          props.layoutState?.elements,
          updatedItem,
        )
      : props.layoutState?.elements;
    const layoutState = {
      id: props.layoutState?.id,
      layoutType: props.layoutState?.layoutType,
      layoutSchemaVersion: props.layoutState?.layoutSchemaVersion,
      elements: layoutData,
    };
    const canvasUnitsPerCssPixel = getCanvasUnitsPerCssPixel(deps, props);
    const {
      elements,
      baseElements,
      parsedElements,
      fileReferences,
      selectedElementMetrics,
      occurrencesById,
      occurrenceIdsByOwner,
    } = createLayoutEditorRenderedElements({
      layoutState,
      repositoryState,
      previewData: props.previewData,
      resolution: props.resolution,
      selectedItemId: props.selectedItemId,
      selectedOccurrenceId: deps.store.selectSelectedOccurrenceId(),
      disableMoveDrag: props.disableMoveDrag === true,
      canvasUnitsPerCssPixel,
      graphicsService: deps.graphicsService,
      sampleText: selectLayoutPreviewSampleText(deps.i18n),
      sceneBackdrop: props.sceneBackdrop,
    });
    if (finishStaleCanvasRender(deps, renderRequestId)) {
      return;
    }

    setCanvasAssetsNeeded(deps, "layout-editor-render", fileReferences);

    dispatchSelectedElementMetrics(deps, {
      itemId: props.selectedItemId,
      metrics: selectedElementMetrics,
    });

    // Show the loading state while a video's first frame is on its way.
    const showVideoLoading = () => {
      if (
        isCanvasRenderRequestStale(deps, renderRequestId) ||
        deps.store.selectIsVideoLoading()
      ) {
        return;
      }
      deps.store.setVideoLoading({ requestId: renderRequestId, value: true });
      deps.render();
    };
    if (hasPendingLayoutEditorVideos(deps, fileReferences)) {
      showVideoLoading();
    }
    const failedFileIds = await loadAvailableLayoutEditorAssets(
      deps,
      fileReferences,
      repositoryState,
    );
    if (finishStaleCanvasRender(deps, renderRequestId)) return;
    const videoFailures = await waitForLayoutEditorVideos(deps, {
      fileReferences,
      failedFileIds,
      isRenderCurrent: () => !isCanvasRenderRequestStale(deps, renderRequestId),
      onWaitStart: showVideoLoading,
    });
    if (finishStaleCanvasRender(deps, renderRequestId)) return;
    const wasWaitingForVideo = deps.store.selectIsVideoLoading();
    deps.store.setVideoLoading({ requestId: renderRequestId, value: false });
    if (wasWaitingForVideo) deps.render();
    failedFileIds.push(...videoFailures);
    if (clearFirst) {
      deps.graphicsService.render({
        id: generatePrefixedId("layout-editor-preview-clear-"),
        elements: [],
        animations: [],
      });
    }

    const availableElements = omitUnavailableLayoutElements(
      elements,
      failedFileIds,
    );

    deps.graphicsService.render({
      elements: availableElements,
      animations: [],
    });
    // The canvas mounts before the page passes in its layout; only a draw of
    // that layout ends the first loading state.
    if (layoutState.id !== undefined && !deps.store.selectHasDrawnLayout()) {
      deps.store.markLayoutDrawn();
      deps.render();
    }
    deps.store.setCanvasRenderState({
      elements: availableElements,
      baseElements: omitUnavailableLayoutElements(baseElements, failedFileIds),
      parsedElements: omitUnavailableLayoutElements(
        parsedElements,
        failedFileIds,
      ),
      canvasUnitsPerCssPixel,
    });
    deps.store.setSelectionOccurrences({
      occurrencesById,
      occurrenceIdsByOwner,
    });
    restoreCanvasHoverAfterRender(deps);
  } catch (error) {
    if (
      !isCanvasRenderRequestStale(deps, renderRequestId) &&
      deps.store.selectIsVideoLoading()
    ) {
      deps.store.setVideoLoading({ requestId: renderRequestId, value: false });
      deps.render();
    }
    console.error("[layoutEditorCanvas] Failed to render canvas", error);
  }
};

const initCanvasGraphics = async (deps, props = deps.props) => {
  const { width, height } = requireCanvasResolution(props);

  deps.store.setGraphicsReady({ value: false });
  await deps.graphicsService.init({
    canvas: deps.refs.canvas,
    freeUnusedPictures: true,
    width,
    height,
  });
  deps.store.setGraphicsReady({ value: true });
};

export const handleCanvasResize = (deps) => {
  if (!deps.store.selectIsGraphicsReady()) {
    return false;
  }

  const { canvasUnitsPerCssPixel } = deps.store.selectCanvasRenderState();
  const nextCanvasUnitsPerCssPixel = getCanvasUnitsPerCssPixel(deps);
  if (canvasUnitsPerCssPixel === nextCanvasUnitsPerCssPixel) {
    return false;
  }

  return renderCachedCanvasChrome(deps, {
    canvasUnitsPerCssPixel: nextCanvasUnitsPerCssPixel,
  });
};

export const handleCanvasPointerMove = (deps, payload) => {
  const event = payload._event;
  const position = toRendererPointerPosition(deps, event);
  const deepSelectActive = isDeepSelectModifierActive(event);
  deps.store.setDeepSelectActive({ value: deepSelectActive });

  if (!position) {
    deps.store.clearLastPointerPosition();
    clearCanvasHover(deps);
    return;
  }

  deps.store.setLastPointerPosition({ position });
  const pointerGesture = deps.store.selectPointerGesture();
  if (
    pointerGesture?.pointerId === event.pointerId &&
    pointerGesture.directDragItemId
  ) {
    return handleBorderDragMove(deps, toMoveDragPosition(position));
  }

  if (deps.store.selectDragging().isDragging) {
    deps.store.clearPointerGesture();
    deps.store.clearPendingClickGesture();
    clearCanvasHover(deps);
    return;
  }

  if (
    pointerGesture?.pointerId === event.pointerId &&
    pointerGesture.moved !== true
  ) {
    const distance = Math.hypot(
      position.clientX - pointerGesture.startClientX,
      position.clientY - pointerGesture.startClientY,
    );

    if (distance >= POINTER_DRAG_THRESHOLD) {
      const startedDragging = startCanvasPointerSelectionDrag(deps, {
        event,
        pointerGesture,
      });
      if (startedDragging) {
        return handleBorderDragMove(deps, toMoveDragPosition(position));
      }
      return;
    }
  }

  if (event.pointerType === "touch") {
    clearCanvasHover(deps);
    return;
  }

  scheduleCanvasHoverUpdate(deps);
};

export const handleCanvasPointerLeave = (deps) => {
  deps.store.clearLastPointerPosition();
  clearCanvasHover(deps);
};

export const handleCanvasPointerDown = (deps, payload) => {
  const event = payload._event;
  if (event.button !== 0 || event.isPrimary === false) {
    return;
  }

  deps.store.clearPendingClickGesture();
  // With selection off, a press neither selects an element nor moves one,
  // and an earlier click cannot make it a double-click.
  if (deps.props.disableSelection === true) {
    deps.store.clearPointerGesture();
    deps.store.clearDoubleClickSequence();
    clearCanvasHover(deps);
    return;
  }

  if (deps.store.selectDragging().isDragging) {
    deps.store.clearPointerGesture();
    clearCanvasHover(deps);
    return;
  }

  const position = toRendererPointerPosition(deps, event);
  const hitResolution = hitTestCanvasPosition(deps, position);
  const dragSelection = selectCanvasPointerDragTarget(deps, {
    event,
    hitResolution,
  });

  if (!position || hitResolution.blocked === true) {
    deps.store.clearPointerGesture();
    clearCanvasHover(deps);
    return;
  }

  deps.store.setPointerGesture({
    gesture: {
      pointerId: event.pointerId,
      startClientX: position.clientX,
      startClientY: position.clientY,
      startX: position.x,
      startY: position.y,
      hitResolution,
      dragSelection,
      selectedItemIdAtStart: deps.props.selectedItemId,
      moved: false,
    },
  });
};

export const handleCanvasPointerUp = (deps, payload) => {
  const event = payload._event;
  const pointerGesture = deps.store.selectPointerGesture();
  if (!pointerGesture || pointerGesture.pointerId !== event.pointerId) {
    return;
  }

  deps.store.clearPointerGesture();
  if (pointerGesture.directDragItemId) {
    deps.store.clearPendingClickGesture();
    event.currentTarget?.releasePointerCapture?.(event.pointerId);
    return handleBorderDragEnd(deps);
  }

  if (pointerGesture.moved === true) {
    deps.store.clearPendingClickGesture();
    return;
  }

  deps.store.setPendingClickGesture({
    gesture: {
      hitResolution: pointerGesture.hitResolution,
      selectedItemIdAtStart: pointerGesture.selectedItemIdAtStart,
    },
  });
};

export const handleCanvasPointerCancel = (deps) => {
  const pointerGesture = deps.store.selectPointerGesture();
  deps.store.clearPointerGesture();
  deps.store.clearPendingClickGesture();
  clearCanvasHover(deps);

  if (pointerGesture?.directDragItemId) {
    return handleBorderDragEnd(deps);
  }
};

export const handleCanvasClick = (deps, payload) => {
  const event = payload._event;
  const clickGesture = deps.store.selectPendingClickGesture();
  deps.store.clearPendingClickGesture();

  if (!clickGesture) {
    return;
  }

  const clickCount = event.detail ?? 1;
  const currentSequence = deps.store.selectDoubleClickSequence();
  if (clickCount > 1) {
    deps.store.setDoubleClickSequence({
      sequence: {
        selectedItemIdAtStart:
          currentSequence?.selectedItemIdAtStart ??
          clickGesture.selectedItemIdAtStart,
        hitResolution: clickGesture.hitResolution,
      },
    });
    return;
  }

  deps.store.setDoubleClickSequence({
    sequence: {
      selectedItemIdAtStart: clickGesture.selectedItemIdAtStart,
      hitResolution: clickGesture.hitResolution,
    },
  });
  const selection = selectLayoutEditorCanvasClick(clickGesture.hitResolution, {
    deepSelect: isDeepSelectModifierActive(event),
    selectedItemId: clickGesture.selectedItemIdAtStart,
  });
  dispatchCanvasSelection(deps, selection);
};

export const handleCanvasDoubleClick = (deps) => {
  const sequence = deps.store.selectDoubleClickSequence();
  deps.store.clearDoubleClickSequence();
  deps.store.clearPendingClickGesture();
  if (!sequence) {
    return;
  }

  const selection = selectNextLayoutEditorCanvasHit(sequence.hitResolution, {
    selectedItemId: sequence.selectedItemIdAtStart,
  });
  dispatchCanvasSelection(deps, selection);
};

const handleCanvasModifierChange = (deps, event) => {
  if (event.key !== "Meta" && event.key !== "Control") {
    return;
  }

  const deepSelectActive = isDeepSelectModifierActive(event);
  if (deps.store.selectDeepSelectActive() === deepSelectActive) {
    return;
  }

  deps.store.setDeepSelectActive({ value: deepSelectActive });
  if (deps.store.selectLastPointerPosition()) {
    scheduleCanvasHoverUpdate(deps);
  }
};

// The page replaced the item, as with undo, so the next render shows the
// page's item instead of the one the canvas was moving.
export const handleDiscardPendingUpdate = (deps) => {
  deps.store.clearPendingUpdatedItem();
};

export const handleUseDefaultSelectionOccurrence = async (deps) => {
  deps.store.clearSelectedOccurrence();
  await renderLayoutEditorCanvas(deps, deps.props, {
    updatedItem: deps.store.selectPendingUpdatedItem(),
    reason: "default-selection-occurrence",
  });
};

const handleKeyboardMove = async (deps, event) => {
  if (deps.props.disableInteraction === true) {
    return;
  }

  const pendingUpdatedItem = deps.store.selectPendingUpdatedItem();
  const currentItem = getSelectedItem(deps.props, pendingUpdatedItem);
  if (!currentItem) {
    return;
  }

  event.preventDefault();

  const updatedItem = applyCanvasItemKeyboardChange({
    item: currentItem,
    key: event.key,
    unit: event.shiftKey ? KEYBOARD_UNITS.FAST : KEYBOARD_UNITS.NORMAL,
    resize: event.metaKey || deps.props.disableMoveDrag === true,
  });
  if (updatedItem === currentItem) {
    return;
  }

  deps.store.setPendingUpdatedItem({ updatedItem });
  await renderLayoutEditorCanvas(deps, deps.props, {
    updatedItem,
    reason: "keyboard-move",
  });
  dispatchCanvasItemEvent(deps, "drag-update", updatedItem);
  deps.subject.dispatch("layoutEditorCanvas.keyboardNavigationMoved", {
    itemId: currentItem.id,
  });
};

const handleBorderDragStart = (deps, payload = {}) => {
  if (deps.props.disableInteraction === true) {
    return;
  }

  const currentItem = getSelectedItem(
    deps.props,
    deps.store.selectPendingUpdatedItem(),
  );
  if (!currentItem) {
    return;
  }

  const dragMode = getDragModeFromTargetId(payload.targetId);
  if (
    dragMode !== "move" &&
    dragMode !== "rotate" &&
    !canResizeCanvasItemForEdge(currentItem, dragMode)
  ) {
    return;
  }

  deps.store.startDragging({
    dragMode,
    axisRotation: resolveResizeAxisRotation(deps, payload, dragMode),
  });
  if (dragMode === "rotate") {
    startCanvasRotationDrag(deps, {
      currentItem,
      payload,
      position: deps.store.selectLastPointerPosition(),
      requireTargetBounds: true,
    });
  }
  deps.store.clearPointerGesture();
  deps.store.clearPendingClickGesture();
  clearCanvasHover(deps);
  deps.render();
};

const handleBorderDragMove = async (deps, payload = {}) => {
  if (typeof payload.x !== "number" || typeof payload.y !== "number") {
    return;
  }

  const currentItem = getSelectedItem(
    deps.props,
    deps.store.selectPendingUpdatedItem(),
  );
  if (!currentItem) {
    return;
  }

  const dragging = deps.store.selectDragging();
  if (!dragging.dragStartPosition) {
    if (dragging.dragMode === "rotate") {
      startCanvasRotationDrag(deps, {
        currentItem,
        payload,
        position: payload,
      });
      return;
    }

    deps.store.setDragStartPosition({
      x: payload.x,
      y: payload.y,
      itemStartX: currentItem.x,
      itemStartY: currentItem.y,
      itemStartWidth: currentItem.width,
      itemStartHeight: currentItem.height,
      axisRotation: dragging.axisRotation,
    });
    return;
  }

  let updatedItem;

  if (dragging.dragMode === "move") {
    updatedItem = applyCanvasItemDragChange({
      item: currentItem,
      dragStartPosition: dragging.dragStartPosition,
      x: payload.x,
      y: payload.y,
    });
  } else if (dragging.dragMode === "rotate") {
    const rotationUpdate = calculateLayoutEditorRotationDragUpdate({
      dragStart: dragging.dragStartPosition,
      x: payload.x,
      y: payload.y,
    });
    if (!rotationUpdate) {
      return;
    }

    deps.store.updateRotationDragProgress(rotationUpdate);
    updatedItem = applyCanvasItemRotationChange({
      item: currentItem,
      rotation: rotationUpdate.rotation,
    });
  } else {
    updatedItem = applyCanvasItemResizeChange({
      item: currentItem,
      dragStartPosition: dragging.dragStartPosition,
      resizeEdge: dragging.dragMode,
      x: payload.x,
      y: payload.y,
    });
  }
  if (updatedItem === currentItem) {
    return;
  }

  deps.store.setPendingUpdatedItem({ updatedItem });
  dispatchCanvasItemEvent(deps, "drag-update", updatedItem);
  if (!renderTransientCanvasItem(deps, updatedItem)) {
    await renderLayoutEditorCanvas(deps, deps.props, {
      updatedItem,
      reason: "border-drag-move",
    });
  }
};

const handleBorderDragEnd = async (deps) => {
  const pendingUpdatedItem = getSelectedItem(
    deps.props,
    deps.store.selectPendingUpdatedItem(),
  );

  deps.store.stopDragging();
  deps.render();

  if (!pendingUpdatedItem) {
    return;
  }

  dispatchCanvasItemEvent(deps, "update", pendingUpdatedItem);
  await renderLayoutEditorCanvas(deps, deps.props, {
    updatedItem: pendingUpdatedItem,
    reason: "border-drag-end",
  });
};

const subscriptions = (deps) => {
  const { appService, subject } = deps;

  return [
    fromEvent(window, "keydown").pipe(
      filter((event) => {
        if (appService.isInputFocused()) {
          return false;
        }

        return ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(
          event.key,
        );
      }),
      tap((event) => {
        handleKeyboardMove(deps, event);
      }),
    ),
    fromEvent(window, "keydown").pipe(
      tap((event) => {
        handleCanvasModifierChange(deps, event);
      }),
    ),
    fromEvent(window, "keyup").pipe(
      tap((event) => {
        handleCanvasModifierChange(deps, event);
      }),
    ),
    subject.pipe(
      filter(({ action }) => action === "border-drag-start"),
      tap(({ payload }) => {
        handleBorderDragStart(deps, payload);
      }),
    ),
    subject.pipe(
      filter(({ action }) => action === "border-drag-move"),
      tap(({ payload }) => {
        handleBorderDragMove(deps, payload);
      }),
    ),
    subject.pipe(
      filter(({ action }) => action === "border-drag-end"),
      tap(() => {
        handleBorderDragEnd(deps);
      }),
    ),
    subject.pipe(
      filter(
        ({ action }) => action === "layoutEditorCanvas.keyboardNavigationMoved",
      ),
      debounceTime(KEYBOARD_SAVE_DELAY),
      tap(async ({ payload }) => {
        const pendingUpdatedItem = getSelectedItem(
          deps.props,
          deps.store.selectPendingUpdatedItem(),
        );
        if (!pendingUpdatedItem || pendingUpdatedItem.id !== payload?.itemId) {
          return;
        }

        dispatchCanvasItemEvent(deps, "update", pendingUpdatedItem);
      }),
    ),
  ];
};

const mountCanvasResizeObserver = (deps) => {
  if (typeof globalThis.ResizeObserver !== "function") {
    return () => {};
  }

  let observer;
  let mountFrameId;
  let mountTimerId;
  let resizeFrameId;
  let disposed = false;

  const runResize = () => {
    resizeFrameId = undefined;
    if (!disposed) {
      handleCanvasResize(deps);
    }
  };
  const scheduleResize = () => {
    if (resizeFrameId !== undefined) {
      return;
    }

    if (typeof globalThis.requestAnimationFrame === "function") {
      resizeFrameId = globalThis.requestAnimationFrame(runResize);
      return;
    }

    runResize();
  };
  const mountObserver = () => {
    mountFrameId = undefined;
    mountTimerId = undefined;
    if (disposed || !deps.refs.canvas) {
      return;
    }

    observer = new globalThis.ResizeObserver(scheduleResize);
    observer.observe(deps.refs.canvas);
  };

  if (typeof globalThis.requestAnimationFrame === "function") {
    mountFrameId = globalThis.requestAnimationFrame(mountObserver);
  } else {
    mountTimerId = globalThis.setTimeout(mountObserver, 0);
  }

  return () => {
    disposed = true;
    observer?.disconnect();
    if (
      mountFrameId !== undefined &&
      typeof globalThis.cancelAnimationFrame === "function"
    ) {
      globalThis.cancelAnimationFrame(mountFrameId);
    }
    if (mountTimerId !== undefined) {
      globalThis.clearTimeout?.(mountTimerId);
    }
    if (
      resizeFrameId !== undefined &&
      typeof globalThis.cancelAnimationFrame === "function"
    ) {
      globalThis.cancelAnimationFrame(resizeFrameId);
    }
  };
};

export const handleBeforeMount = (deps) => {
  const cleanupSubscriptions = mountSubscriptions(deps);
  const cleanupCanvasResizeObserver = mountCanvasResizeObserver(deps);

  return () => {
    const hoverFrameId = deps.store.selectHoverFrameId();
    if (
      hoverFrameId !== undefined &&
      typeof globalThis.cancelAnimationFrame === "function"
    ) {
      globalThis.cancelAnimationFrame(hoverFrameId);
    }
    cleanupCanvasResizeObserver();
    cleanupSubscriptions?.();
    void deps.graphicsService.destroy({ onlyIfDetached: true });
  };
};

export const handleAfterMount = async (deps) => {
  try {
    await initCanvasGraphics(deps);
    await prefetchLayoutEditorAssets(deps, deps.props, {
      reason: "after-mount",
    });
    await renderLayoutEditorCanvas(deps, deps.props, {
      reason: "after-mount",
    });
    setCanvasAssetsNeeded(deps, "layout-editor-prefetch", []);
  } catch (error) {
    // Graphics that fail to start must not leave the canvas loading forever.
    deps.store.markLayoutDrawn();
    deps.render();
    throw error;
  }
};

export const prefetchAssets = async (
  deps,
  { reason = "manual-prefetch", reasonDetails } = {},
) => {
  await prefetchLayoutEditorAssets(deps, deps.props, {
    reason,
    reasonDetails,
  });
};

export const restartPreview = async (deps) => {
  await renderLayoutEditorCanvas(deps, deps.props, {
    clearFirst: true,
    updatedItem: deps.store.selectPendingUpdatedItem(),
    reason: "restart-preview",
  });
};

export const handleOnUpdate = async (deps, changes) => {
  const { oldProps = {}, newProps = {} } = changes;
  const didResolutionChange =
    oldProps.resolution?.width !== newProps.resolution?.width ||
    oldProps.resolution?.height !== newProps.resolution?.height;
  const didCanvasInputsChange =
    didResolutionChange ||
    oldProps.selectedItemId !== newProps.selectedItemId ||
    oldProps.previewData !== newProps.previewData ||
    oldProps.sceneBackdrop !== newProps.sceneBackdrop ||
    oldProps.disableMoveDrag !== newProps.disableMoveDrag ||
    oldProps.disableInteraction !== newProps.disableInteraction ||
    !areCanvasLayoutStatesEquivalent(
      oldProps.layoutState,
      newProps.layoutState,
    );

  if (didResolutionChange) {
    await initCanvasGraphics(deps, newProps);
  }

  if (!deps.store.selectIsGraphicsReady()) {
    return;
  }

  if (newProps.disableSelection === true) {
    clearCanvasHover(deps);
  }

  if (
    deps.store.selectSelectedOccurrenceOwnerId() &&
    deps.store.selectSelectedOccurrenceOwnerId() !== newProps.selectedItemId
  ) {
    deps.store.clearSelectedOccurrence();
  }

  const pendingUpdatedItem = deps.store.selectPendingUpdatedItem();
  if (pendingUpdatedItem && newProps.selectedItemId !== pendingUpdatedItem.id) {
    deps.store.clearPendingUpdatedItem();
  }

  const nextSelectedItem = getSelectedItem(newProps);
  if (
    areCanvasItemsEquivalent(
      nextSelectedItem,
      deps.store.selectPendingUpdatedItem(),
    )
  ) {
    // Accept refreshed item fields; the gesture's render snapshot stays separate.
    deps.store.clearPendingUpdatedItem();
  }

  if (!didCanvasInputsChange) {
    return;
  }

  const nextPendingUpdatedItem = deps.store.selectPendingUpdatedItem();
  await renderLayoutEditorCanvas(deps, newProps, {
    updatedItem: nextPendingUpdatedItem,
  });
};
