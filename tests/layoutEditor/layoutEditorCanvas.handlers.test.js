import { Subject } from "rxjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  handleAfterMount,
  handleBeforeMount,
  handleCanvasClick,
  handleCanvasDoubleClick,
  handleCanvasPointerDown,
  handleCanvasPointerMove,
  handleCanvasPointerUp,
  handleCanvasResize,
  handleOnUpdate,
} from "../../src/components/layoutEditorCanvas/layoutEditorCanvas.handlers.js";
import * as canvasStore from "../../src/components/layoutEditorCanvas/layoutEditorCanvas.store.js";
import { EN_I18N } from "../support/i18n.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

const bounds = (x, y, width, height) => ({
  x,
  y,
  width,
  height,
  corners: [
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + height },
    { x, y: y + height },
  ],
});

const createNestedContentHits = () => [
  {
    path: [
      {
        id: "parent",
        type: "container",
        bounds: bounds(0, 0, 100, 100),
      },
      {
        id: "child",
        type: "rect",
        bounds: bounds(20, 20, 40, 40),
      },
    ],
  },
];

const createStore = (props) => {
  const state = canvasStore.createInitialState();
  const bindAction = (action) => (payload) => action({ state, props }, payload);
  const bindSelector = (selector) => (payload) =>
    selector({ state, props }, payload);

  return {
    state,
    selectWarnedAssetFileIds: bindSelector(
      canvasStore.selectWarnedAssetFileIds,
    ),
    markAssetWarningsShown: bindAction(canvasStore.markAssetWarningsShown),
    selectTimedOutVideoFileIds: bindSelector(
      canvasStore.selectTimedOutVideoFileIds,
    ),
    selectIsVideoLoading: bindSelector(canvasStore.selectIsVideoLoading),
    setVideoLoading: bindAction(canvasStore.setVideoLoading),
    selectHasDrawnLayout: bindSelector(canvasStore.selectHasDrawnLayout),
    markLayoutDrawn: bindAction(canvasStore.markLayoutDrawn),
    rememberTimedOutVideoFileIds: bindAction(
      canvasStore.rememberTimedOutVideoFileIds,
    ),
    setGraphicsReady: bindAction(canvasStore.setGraphicsReady),
    selectIsGraphicsReady: bindSelector(canvasStore.selectIsGraphicsReady),
    setActiveRenderRequestId: bindAction(canvasStore.setActiveRenderRequestId),
    selectActiveRenderRequestId: bindSelector(
      canvasStore.selectActiveRenderRequestId,
    ),
    setSelectionOccurrences: bindAction(canvasStore.setSelectionOccurrences),
    selectSelectionOccurrencesById: bindSelector(
      canvasStore.selectSelectionOccurrencesById,
    ),
    selectSelectionOccurrenceState: bindSelector(
      canvasStore.selectSelectionOccurrenceState,
    ),
    selectHoveredSelection: bindSelector(canvasStore.selectHoveredSelection),
    setHoveredSelection: bindAction(canvasStore.setHoveredSelection),
    clearHoveredSelection: bindAction(canvasStore.clearHoveredSelection),
    setSelectedOccurrence: bindAction(canvasStore.setSelectedOccurrence),
    selectSelectedOccurrenceId: bindSelector(
      canvasStore.selectSelectedOccurrenceId,
    ),
    clearSelectedOccurrence: bindAction(canvasStore.clearSelectedOccurrence),
    setPointerGesture: bindAction(canvasStore.setPointerGesture),
    selectPointerGesture: bindSelector(canvasStore.selectPointerGesture),
    clearPointerGesture: bindAction(canvasStore.clearPointerGesture),
    setPendingClickGesture: bindAction(canvasStore.setPendingClickGesture),
    selectPendingClickGesture: bindSelector(
      canvasStore.selectPendingClickGesture,
    ),
    clearPendingClickGesture: bindAction(canvasStore.clearPendingClickGesture),
    setDoubleClickSequence: bindAction(canvasStore.setDoubleClickSequence),
    selectDoubleClickSequence: bindSelector(
      canvasStore.selectDoubleClickSequence,
    ),
    clearDoubleClickSequence: bindAction(canvasStore.clearDoubleClickSequence),
    setLastPointerPosition: bindAction(canvasStore.setLastPointerPosition),
    selectLastPointerPosition: bindSelector(
      canvasStore.selectLastPointerPosition,
    ),
    clearLastPointerPosition: bindAction(canvasStore.clearLastPointerPosition),
    setDeepSelectActive: bindAction(canvasStore.setDeepSelectActive),
    selectDeepSelectActive: bindSelector(canvasStore.selectDeepSelectActive),
    selectResolvedSelectedOccurrenceId: bindSelector(
      canvasStore.selectResolvedSelectedOccurrenceId,
    ),
    setHoverFrameId: bindAction(canvasStore.setHoverFrameId),
    selectHoverFrameId: bindSelector(canvasStore.selectHoverFrameId),
    setCanvasRenderState: bindAction(canvasStore.setCanvasRenderState),
    selectCanvasRenderState: bindSelector(canvasStore.selectCanvasRenderState),
    selectDragRenderState: bindSelector(canvasStore.selectDragRenderState),
    selectPendingUpdatedItem: bindSelector(
      canvasStore.selectPendingUpdatedItem,
    ),
    setPendingUpdatedItem: bindAction(canvasStore.setPendingUpdatedItem),
    clearPendingUpdatedItem: bindAction(canvasStore.clearPendingUpdatedItem),
    startDragging: bindAction(canvasStore.startDragging),
    stopDragging: bindAction(canvasStore.stopDragging),
    selectDragging: bindSelector(canvasStore.selectDragging),
    setDragStartPosition: bindAction(canvasStore.setDragStartPosition),
    selectSelectedOccurrenceOwnerId: bindSelector(
      canvasStore.selectSelectedOccurrenceOwnerId,
    ),
    cacheFileContent: bindAction(canvasStore.cacheFileContent),
    selectCachedFileContent: bindSelector(canvasStore.selectCachedFileContent),
    clearCachedFileContent: bindAction(canvasStore.clearCachedFileContent),
    clearFileContentCache: bindAction(canvasStore.clearFileContentCache),
  };
};

const createDeps = ({ selectedItemId } = {}) => {
  const props = {
    selectedItemId,
    resolution: {
      width: 100,
      height: 100,
    },
    layoutState: {
      id: "layout-main",
      layoutType: "general",
      elements: {
        items: {
          parent: {
            type: "container",
            x: 0,
            y: 0,
            width: 100,
            height: 100,
          },
          child: {
            type: "rect",
            x: 20,
            y: 20,
            width: 40,
            height: 40,
          },
        },
        tree: [{ id: "parent", children: [{ id: "child" }] }],
      },
    },
    previewData: {},
  };
  const store = createStore(props);
  const canvasBounds = {
    left: 0,
    top: 0,
    width: 100,
    height: 100,
  };
  const baseElements = [{ id: "base", type: "rect", width: 100, height: 100 }];
  const parsedElements = [
    {
      id: "parent",
      type: "container",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      children: [
        {
          id: "child",
          type: "rect",
          x: 20,
          y: 20,
          width: 40,
          height: 40,
        },
      ],
    },
  ];
  store.setGraphicsReady({ value: true });
  store.setSelectionOccurrences({
    occurrencesById: {
      parent: {
        ownerItemId: "parent",
        authoredPath: ["parent"],
      },
      child: {
        ownerItemId: "child",
        authoredPath: ["parent", "child"],
      },
    },
    occurrenceIdsByOwner: {
      parent: ["parent"],
      child: ["child"],
    },
  });
  store.setCanvasRenderState({
    elements: [
      { id: "base", type: "rect", width: 100, height: 100 },
      {
        id: "selected-border-group",
        type: "container",
        width: 100,
        height: 100,
        children: [],
      },
    ],
    baseElements,
    parsedElements,
    canvasUnitsPerCssPixel: 2,
  });

  return {
    props,
    store,
    refs: {
      canvas: {
        isConnected: true,
        getBoundingClientRect: () => canvasBounds,
      },
    },
    i18n: EN_I18N,
    graphicsService: {
      hitTestElementBounds: vi.fn(createNestedContentHits),
      render: vi.fn(),
      parse: vi.fn(({ elements }) => ({ elements })),
      waitUntilReady: vi.fn(),
      hasLoadedAsset: vi.fn(() => true),
      loadAssets: vi.fn(),
      setNeededAssets: vi.fn(),
    },
    projectService: {
      ensureRepository: vi.fn(),
      getEnsuredProjectId: vi.fn(() => "project-1"),
      getRepositoryState: vi.fn(() => ({
        layouts: { items: {} },
        images: { items: {} },
        textStyles: { items: {} },
        colors: { items: {} },
        fonts: { items: {} },
      })),
    },
    canvasBounds,
    dispatchEvent: vi.fn(),
    render: vi.fn(),
  };
};

const runClick = (deps, { clickCount = 1, metaKey = false } = {}) => {
  const event = {
    button: 0,
    isPrimary: true,
    pointerId: clickCount,
    clientX: 30,
    clientY: 30,
    metaKey,
    ctrlKey: false,
    detail: clickCount,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  };

  handleCanvasPointerDown(deps, { _event: event });
  handleCanvasPointerUp(deps, { _event: event });
  handleCanvasClick(deps, { _event: event });

  return event;
};

const createDragHarness = () => {
  vi.stubGlobal(
    "requestAnimationFrame",
    vi.fn(() => 1),
  );
  const deps = createDeps({ selectedItemId: "parent" });
  const { parsedElements } = deps.store.selectCanvasRenderState();
  deps.store.setCanvasRenderState({
    elements: parsedElements,
    baseElements: parsedElements,
    parsedElements,
    canvasUnitsPerCssPixel: 1,
  });
  const pointer = {
    button: 0,
    isPrimary: true,
    pointerId: 1,
    pointerType: "mouse",
    clientX: 30,
    clientY: 30,
    currentTarget: {
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn(),
    },
  };
  return {
    deps,
    start: () => handleCanvasPointerDown(deps, { _event: pointer }),
    move: (deltaX) =>
      handleCanvasPointerMove(deps, {
        _event: { ...pointer, clientX: pointer.clientX + deltaX },
      }),
    end: () => handleCanvasPointerUp(deps, { _event: pointer }),
    renderedParent: () =>
      deps.graphicsService.render.mock.calls.at(-1)[0].elements[0],
    renderParentDraft: () => {
      const oldProps = { ...deps.props };
      const elements = deps.props.layoutState.elements;
      deps.props.layoutState = {
        ...deps.props.layoutState,
        elements: {
          ...elements,
          items: {
            ...elements.items,
            parent: deps.store.selectPendingUpdatedItem(),
          },
        },
      };
      return handleOnUpdate(deps, { oldProps, newProps: deps.props });
    },
  };
};

const delayNextAssetLoad = (deps) => {
  let release;
  let notifyStarted;
  const started = new Promise((resolve) => {
    notifyStarted = resolve;
  });
  deps.graphicsService.loadAssets.mockImplementationOnce(() => {
    notifyStarted();
    return new Promise((resolve) => {
      release = resolve;
    });
  });
  return { started, release: () => release() };
};

describe("layoutEditorCanvas drag rendering", () => {
  it.each(["move", "release"])(
    "retains collaborator fields on %s after a drag draft is acknowledged",
    async (nextAction) => {
      const drag = createDragHarness();
      drag.start();
      await drag.move(10);
      const dragRenderState = drag.deps.store.selectDragRenderState();
      await drag.renderParentDraft();

      const oldProps = { ...drag.deps.props };
      const layoutState = drag.deps.props.layoutState;
      const updatedItem = {
        ...layoutState.elements.items.parent,
        name: "Container Two",
        opacity: 0.5,
      };
      drag.deps.props.layoutState = {
        ...layoutState,
        elements: {
          ...layoutState.elements,
          items: { ...layoutState.elements.items, parent: updatedItem },
        },
      };
      await handleOnUpdate(drag.deps, {
        oldProps,
        newProps: drag.deps.props,
      });
      expect(drag.deps.store.selectDragRenderState()).toBe(dragRenderState);

      if (nextAction === "move") {
        await drag.move(20);
        expect(drag.renderedParent().x).toBe(20);
      }
      await drag.end();
      const updates = drag.deps.dispatchEvent.mock.calls
        .map(([event]) => event)
        .filter(({ type }) => type === "update");
      expect(updates.at(-1).detail.updatedItem).toMatchObject({
        x: nextAction === "move" ? 20 : 10,
        name: "Container Two",
        opacity: 0.5,
      });
    },
  );

  it("keeps movement relative to drag start across parent redraws", async () => {
    const drag = createDragHarness();
    drag.start();
    await drag.move(10);
    await drag.renderParentDraft();
    await drag.move(20);
    expect(drag.renderedParent()).toMatchObject({ x: 20, y: 0 });
    await drag.move(25);
    expect(drag.renderedParent()).toMatchObject({ x: 25, y: 0 });
    await drag.end();
    expect(drag.renderedParent()).toMatchObject({ x: 25, y: 0 });
  });

  it("does not let a delayed full redraw overwrite newer movement", async () => {
    const drag = createDragHarness();
    drag.start();
    await drag.move(10);
    const assets = delayNextAssetLoad(drag.deps);
    const redraw = drag.renderParentDraft();
    await assets.started;
    await drag.move(20);
    expect(drag.renderedParent().x).toBe(20);
    assets.release();
    await redraw;
    expect(drag.renderedParent().x).toBe(20);
    await drag.move(25);
    expect(drag.renderedParent().x).toBe(25);
  });

  it("starts the next drag from the latest position before the release redraw finishes", async () => {
    const drag = createDragHarness();
    drag.start();
    await drag.move(10);
    const assets = delayNextAssetLoad(drag.deps);
    const released = drag.end();
    await assets.started;
    drag.start();
    await drag.move(10);
    expect(drag.deps.store.selectPendingUpdatedItem().x).toBe(20);
    expect(drag.renderedParent().x).toBe(20);
    assets.release();
    await released;
    expect(drag.renderedParent().x).toBe(20);
    await drag.end();
    const updates = drag.deps.dispatchEvent.mock.calls
      .map(([event]) => event)
      .filter(({ type }) => type === "update");
    expect(updates.map(({ detail }) => detail.updatedItem.x)).toEqual([10, 20]);
    const eventTypes = drag.deps.dispatchEvent.mock.calls.map(
      ([event]) => event.type,
    );
    expect(eventTypes.indexOf("update")).toBeLessThan(
      eventTypes.lastIndexOf("drag-update"),
    );
  });

  it("keeps the current position when canvas chrome resizes during a drag", async () => {
    const drag = createDragHarness();
    drag.start();
    await drag.move(10);
    drag.deps.canvasBounds.width = 200;
    handleCanvasResize(drag.deps);
    expect(drag.renderedParent().x).toBe(10);
  });
});

describe("layoutEditorCanvas pointer selection", () => {
  it("renders hover with Route Graphics rects and a one-CSS-pixel light-gray line", () => {
    const deps = createDeps();

    handleCanvasPointerMove(deps, {
      _event: {
        pointerId: 1,
        clientX: 30,
        clientY: 30,
        metaKey: false,
        ctrlKey: false,
      },
    });

    const renderedElements =
      deps.graphicsService.render.mock.calls[0][0].elements;
    expect(renderedElements.map(({ id }) => id)).toEqual([
      "base",
      "hover-border-outer",
      "hover-border-inner",
      "selected-border-group",
    ]);
    expect(renderedElements[2].border).toMatchObject({
      color: "#b3b3b3",
      width: 2,
    });
  });

  it("does not render child hover chrome inside the selected parent", () => {
    const deps = createDeps({ selectedItemId: "parent" });

    handleCanvasPointerMove(deps, {
      _event: {
        pointerId: 1,
        pointerType: "mouse",
        clientX: 30,
        clientY: 30,
        metaKey: false,
        ctrlKey: false,
      },
    });

    expect(deps.store.selectHoveredSelection()).toBeUndefined();
    expect(deps.graphicsService.render).not.toHaveBeenCalled();
  });

  it("tracks touch movement without rendering hover chrome", () => {
    const deps = createDeps();
    const pointerEvent = {
      button: 0,
      isPrimary: true,
      pointerId: 1,
      pointerType: "touch",
      clientX: 30,
      clientY: 30,
      metaKey: false,
      ctrlKey: false,
    };

    handleCanvasPointerDown(deps, { _event: pointerEvent });
    handleCanvasPointerMove(deps, {
      _event: {
        ...pointerEvent,
        clientX: 31,
      },
    });

    expect(deps.store.selectLastPointerPosition()).toMatchObject({
      clientX: 31,
      pointerType: "touch",
    });
    expect(deps.store.selectPointerGesture()).toMatchObject({
      pointerId: 1,
      moved: false,
    });
    expect(deps.store.selectHoveredSelection()).toBeUndefined();
    expect(deps.graphicsService.render).not.toHaveBeenCalled();
  });

  it.each(["move", "right", "rotate"])(
    "suppresses hover previews during %s dragging",
    (dragMode) => {
      const deps = createDeps({ selectedItemId: "parent" });
      deps.store.setHoveredSelection({
        selection: {
          itemId: "child",
          occurrenceId: "child",
          bounds: bounds(20, 20, 40, 40),
        },
      });
      deps.store.startDragging({ dragMode });

      handleCanvasPointerMove(deps, {
        _event: {
          pointerId: 1,
          pointerType: "mouse",
          clientX: 30,
          clientY: 30,
          metaKey: false,
          ctrlKey: false,
        },
      });

      expect(deps.store.selectHoveredSelection()).toBeUndefined();
      expect(deps.graphicsService.hitTestElementBounds).not.toHaveBeenCalled();
    },
  );

  it("ignores a queued hover update after dragging starts", () => {
    let runFrame;
    vi.stubGlobal("requestAnimationFrame", (callback) => {
      runFrame = callback;
      return 1;
    });
    const deps = createDeps({ selectedItemId: "parent" });

    handleCanvasPointerMove(deps, {
      _event: {
        pointerId: 1,
        pointerType: "mouse",
        clientX: 30,
        clientY: 30,
        metaKey: false,
        ctrlKey: false,
      },
    });
    deps.store.startDragging({ dragMode: "move" });
    runFrame();

    expect(deps.store.selectHoveredSelection()).toBeUndefined();
    expect(deps.graphicsService.hitTestElementBounds).not.toHaveBeenCalled();
  });

  it.each(["before", "after"])(
    "does not turn a renderer drag that starts %s wrapper pointerdown into a parent click",
    (dragStartOrder) => {
      const deps = createDeps({ selectedItemId: "child" });
      const pointerEvent = {
        button: 0,
        isPrimary: true,
        pointerId: 1,
        pointerType: "mouse",
        clientX: 30,
        clientY: 30,
        metaKey: false,
        ctrlKey: false,
        detail: 1,
      };

      if (dragStartOrder === "before") {
        deps.store.startDragging({ dragMode: "move" });
      }
      handleCanvasPointerDown(deps, { _event: pointerEvent });
      if (dragStartOrder === "after") {
        deps.store.startDragging({ dragMode: "move" });
      }
      handleCanvasPointerMove(deps, {
        _event: {
          ...pointerEvent,
          clientX: 40,
          clientY: 40,
        },
      });
      deps.store.stopDragging();
      handleCanvasPointerUp(deps, { _event: pointerEvent });
      handleCanvasClick(deps, { _event: pointerEvent });

      expect(deps.store.selectPointerGesture()).toBeUndefined();
      expect(deps.store.selectPendingClickGesture()).toBeUndefined();
      expect(deps.dispatchEvent).not.toHaveBeenCalled();
    },
  );

  it("observes a normal click without consuming the authored gesture", () => {
    const deps = createDeps();
    const event = runClick(deps);

    expect(deps.dispatchEvent).toHaveBeenCalledTimes(1);
    expect(deps.dispatchEvent.mock.calls[0][0].detail).toEqual({
      itemId: "parent",
      occurrenceId: "parent",
    });
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(event.stopPropagation).not.toHaveBeenCalled();
  });

  it("keeps the selected parent on a single click over its child", () => {
    const deps = createDeps({ selectedItemId: "parent" });
    deps.graphicsService.hitTestElementBounds.mockReturnValue([
      {
        path: [
          {
            id: "selected-border-group",
            type: "container",
            bounds: bounds(0, 0, 100, 100),
          },
          {
            id: "selected-border",
            type: "rect",
            bounds: bounds(0, 0, 100, 100),
          },
        ],
      },
      ...createNestedContentHits(),
    ]);

    runClick(deps);

    expect(deps.dispatchEvent.mock.calls[0][0].detail).toEqual({
      itemId: "parent",
      occurrenceId: "parent",
    });
  });

  it("drags the selected parent when the pointer starts over its child", async () => {
    const deps = createDeps({ selectedItemId: "parent" });
    deps.store.setHoveredSelection({
      selection: {
        itemId: "child",
        occurrenceId: "child",
        bounds: bounds(20, 20, 40, 40),
      },
    });
    const currentTarget = {
      setPointerCapture: vi.fn(),
    };
    const pointerEvent = {
      button: 0,
      isPrimary: true,
      pointerId: 1,
      pointerType: "mouse",
      currentTarget,
      clientX: 30,
      clientY: 30,
      metaKey: false,
      ctrlKey: false,
    };

    handleCanvasPointerDown(deps, { _event: pointerEvent });
    await handleCanvasPointerMove(deps, {
      _event: {
        ...pointerEvent,
        clientX: 40,
        clientY: 35,
      },
    });

    expect(deps.store.selectPointerGesture()).toMatchObject({
      directDragItemId: "parent",
    });
    expect(deps.store.selectPendingUpdatedItem()).toMatchObject({
      id: "parent",
      x: 10,
      y: 5,
    });
  });

  it("renders drag previews from cached canvas state", async () => {
    const deps = createDeps({ selectedItemId: "parent" });
    const parsedElements = [
      {
        id: "parent",
        type: "container",
        x: 0,
        y: 0,
        width: 100,
        height: 100,
        children: [
          {
            id: "child",
            type: "rect",
            x: 20,
            y: 20,
            width: 40,
            height: 40,
          },
        ],
      },
    ];
    deps.store.setCanvasRenderState({
      elements: parsedElements,
      baseElements: parsedElements,
      parsedElements,
      canvasUnitsPerCssPixel: 1,
    });
    deps.graphicsService.render.mockClear();
    deps.projectService.ensureRepository.mockClear();
    const currentTarget = {
      setPointerCapture: vi.fn(),
    };
    const pointerEvent = {
      button: 0,
      isPrimary: true,
      pointerId: 1,
      pointerType: "mouse",
      currentTarget,
      clientX: 30,
      clientY: 30,
      metaKey: false,
      ctrlKey: false,
    };

    handleCanvasPointerDown(deps, { _event: pointerEvent });
    deps.graphicsService.render.mockClear();
    deps.projectService.ensureRepository.mockClear();
    await handleCanvasPointerMove(deps, {
      _event: {
        ...pointerEvent,
        clientX: 40,
        clientY: 35,
      },
    });

    expect(deps.projectService.ensureRepository).not.toHaveBeenCalled();
    expect(deps.graphicsService.render).toHaveBeenCalled();
    const lastRender = deps.graphicsService.render.mock.calls.at(-1)[0];
    expect(lastRender.elements[0]).toMatchObject({
      id: "parent",
      x: 10,
      y: 5,
    });
    expect(
      deps.dispatchEvent.mock.calls
        .map(([event]) => event)
        .find(({ type }) => type === "drag-update"),
    ).toMatchObject({
      detail: {
        itemId: "parent",
      },
    });
  });

  it("moves only the outer fragment container in cached drag previews", async () => {
    const deps = createDeps({ selectedItemId: "fragment-ref" });
    deps.props.layoutState.elements.items["fragment-ref"] = {
      type: "fragment-ref",
      fragmentLayoutId: "fragment-layout",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    };
    const fragmentElements = [
      {
        id: "fragment-ref",
        type: "container",
        x: 0,
        y: 0,
        width: 100,
        height: 100,
        children: [
          {
            id: "fragment-ref--fragment-child",
            type: "rect",
            x: 20,
            y: 20,
            width: 40,
            height: 40,
          },
        ],
      },
    ];
    deps.store.setSelectionOccurrences({
      occurrencesById: {
        "fragment-ref": {
          ownerItemId: "fragment-ref",
          authoredPath: ["fragment-ref"],
        },
        "fragment-ref--fragment-child": {
          ownerItemId: "fragment-ref",
          authoredPath: ["fragment-ref"],
        },
      },
      occurrenceIdsByOwner: {
        "fragment-ref": ["fragment-ref", "fragment-ref--fragment-child"],
      },
    });
    deps.store.setCanvasRenderState({
      elements: fragmentElements,
      baseElements: fragmentElements,
      parsedElements: fragmentElements,
      canvasUnitsPerCssPixel: 1,
    });
    deps.graphicsService.hitTestElementBounds.mockReturnValue([
      {
        path: [
          {
            id: "fragment-ref",
            type: "container",
            bounds: bounds(0, 0, 100, 100),
          },
          {
            id: "fragment-ref--fragment-child",
            type: "rect",
            bounds: bounds(20, 20, 40, 40),
          },
        ],
      },
    ]);
    deps.graphicsService.render.mockClear();
    const currentTarget = {
      setPointerCapture: vi.fn(),
    };
    const pointerEvent = {
      button: 0,
      isPrimary: true,
      pointerId: 1,
      pointerType: "mouse",
      currentTarget,
      clientX: 30,
      clientY: 30,
      metaKey: false,
      ctrlKey: false,
    };

    handleCanvasPointerDown(deps, { _event: pointerEvent });
    await handleCanvasPointerMove(deps, {
      _event: {
        ...pointerEvent,
        clientX: 40,
        clientY: 35,
      },
    });

    const lastRender = deps.graphicsService.render.mock.calls.at(-1)[0];
    expect(lastRender.elements[0]).toMatchObject({
      id: "fragment-ref",
      x: 10,
      y: 5,
    });
    expect(lastRender.elements[0].children[0]).toMatchObject({
      id: "fragment-ref--fragment-child",
      x: 20,
      y: 20,
    });
  });

  it("moves the selected item from its center after crossing the drag threshold", async () => {
    const deps = createDeps({ selectedItemId: "parent" });
    deps.graphicsService.hitTestElementBounds.mockReturnValue([
      {
        path: [
          {
            id: "selected-border-group",
            type: "container",
            bounds: bounds(0, 0, 100, 100),
          },
          {
            id: "selected-border",
            type: "rect",
            bounds: bounds(0, 0, 100, 100),
          },
        ],
      },
      {
        path: [
          {
            id: "parent",
            type: "container",
            bounds: bounds(0, 0, 100, 100),
          },
        ],
      },
    ]);
    const currentTarget = {
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn(),
    };
    const pointerEvent = {
      button: 0,
      isPrimary: true,
      pointerId: 1,
      pointerType: "mouse",
      currentTarget,
      clientX: 30,
      clientY: 30,
      metaKey: false,
      ctrlKey: false,
    };

    handleCanvasPointerDown(deps, { _event: pointerEvent });
    await handleCanvasPointerMove(deps, {
      _event: {
        ...pointerEvent,
        clientX: 40,
        clientY: 35,
      },
    });

    expect(deps.store.selectPointerGesture()).toMatchObject({
      directDragItemId: "parent",
    });
    expect(deps.store.selectDragging()).toMatchObject({
      isDragging: true,
      dragMode: "move",
    });
    expect(currentTarget.setPointerCapture).toHaveBeenCalledWith(1);
  });

  it.each([
    {
      caseName: "moves the outermost parent before a hover indicator is shown",
      hoveredSelection: undefined,
      expectedItemId: "parent",
      expectedX: 10,
      expectedY: 5,
    },
    {
      caseName: "moves the child represented by the hover indicator",
      hoveredSelection: {
        itemId: "child",
        occurrenceId: "child",
        bounds: bounds(20, 20, 40, 40),
      },
      expectedItemId: "child",
      expectedX: 30,
      expectedY: 25,
    },
  ])(
    "$caseName",
    async ({ hoveredSelection, expectedItemId, expectedX, expectedY }) => {
      const deps = createDeps();
      deps.store.setHoveredSelection({ selection: hoveredSelection });
      const currentTarget = {
        setPointerCapture: vi.fn(),
        releasePointerCapture: vi.fn(),
      };
      const pointerEvent = {
        button: 0,
        isPrimary: true,
        pointerId: 1,
        pointerType: "mouse",
        currentTarget,
        clientX: 30,
        clientY: 30,
        metaKey: false,
        ctrlKey: false,
      };

      handleCanvasPointerDown(deps, { _event: pointerEvent });
      await handleCanvasPointerMove(deps, {
        _event: {
          ...pointerEvent,
          clientX: 40.25,
          clientY: 35.25,
        },
      });

      expect(deps.dispatchEvent.mock.calls[0][0]).toMatchObject({
        type: "selection-change",
        detail: {
          itemId: expectedItemId,
          occurrenceId: expectedItemId,
        },
      });
      expect(deps.store.selectPendingUpdatedItem()).toMatchObject({
        id: expectedItemId,
        x: expectedX,
        y: expectedY,
      });
      expect(deps.store.selectDragging()).toMatchObject({
        isDragging: true,
        dragMode: "move",
      });
      expect(currentTarget.setPointerCapture).toHaveBeenCalledWith(1);

      await handleCanvasPointerUp(deps, {
        _event: {
          ...pointerEvent,
          clientX: 40.25,
          clientY: 35.25,
        },
      });

      const canvasEvents = deps.dispatchEvent.mock.calls.map(
        ([event]) => event,
      );
      expect(
        canvasEvents.find(({ type }) => type === "drag-update"),
      ).toMatchObject({
        detail: {
          itemId: expectedItemId,
          updatedItem: expect.objectContaining({ x: expectedX, y: expectedY }),
        },
      });
      expect(canvasEvents.find(({ type }) => type === "update")).toMatchObject({
        detail: {
          itemId: expectedItemId,
          updatedItem: expect.objectContaining({ x: expectedX, y: expectedY }),
        },
      });
      expect(deps.store.selectDragging().isDragging).toBe(false);
      expect(currentTarget.releasePointerCapture).toHaveBeenCalledWith(1);
    },
  );

  it("deep-selects with Command and descends one level on double-click", () => {
    const deepDeps = createDeps();
    runClick(deepDeps, { metaKey: true });

    expect(deepDeps.dispatchEvent.mock.calls[0][0].detail).toMatchObject({
      itemId: "child",
    });

    const doubleClickDeps = createDeps({ selectedItemId: "parent" });
    runClick(doubleClickDeps, { clickCount: 1 });
    doubleClickDeps.graphicsService.hitTestElementBounds.mockImplementationOnce(
      () => [
        {
          path: [
            {
              id: "selected-border-group",
              type: "container",
              bounds: bounds(0, 0, 100, 100),
            },
            {
              id: "selected-border",
              type: "rect",
              bounds: bounds(0, 0, 100, 100),
            },
          ],
        },
        ...createNestedContentHits(),
      ],
    );
    runClick(doubleClickDeps, { clickCount: 2 });
    handleCanvasDoubleClick(doubleClickDeps);

    const selectionEvents = doubleClickDeps.dispatchEvent.mock.calls
      .map(([event]) => event)
      .filter(({ type }) => type === "selection-change");
    expect(selectionEvents).toHaveLength(2);
    expect(selectionEvents[1].detail).toEqual({
      itemId: "child",
      occurrenceId: "child",
    });
  });

  it("moves selection chrome when another occurrence of the selected item is clicked", () => {
    const deps = createDeps({ selectedItemId: "parent" });
    const repeatedElements = [
      {
        id: "parent-instance-0",
        type: "container",
        x: 0,
        y: 0,
        width: 20,
        height: 20,
      },
      {
        id: "parent-instance-1",
        type: "container",
        x: 60,
        y: 0,
        width: 20,
        height: 20,
      },
    ];
    deps.store.setSelectionOccurrences({
      occurrencesById: {
        "parent-instance-0": {
          ownerItemId: "parent",
          authoredPath: ["parent"],
        },
        "parent-instance-1": {
          ownerItemId: "parent",
          authoredPath: ["parent"],
        },
      },
      occurrenceIdsByOwner: {
        parent: ["parent-instance-0", "parent-instance-1"],
      },
    });
    deps.store.setCanvasRenderState({
      elements: repeatedElements,
      baseElements: repeatedElements,
      parsedElements: repeatedElements,
      canvasUnitsPerCssPixel: 1,
    });
    deps.graphicsService.hitTestElementBounds.mockReturnValue([
      {
        path: [
          {
            id: "parent-instance-1",
            type: "container",
            bounds: bounds(60, 0, 20, 20),
          },
        ],
      },
    ]);

    runClick(deps);

    const renderedElements =
      deps.graphicsService.render.mock.calls.at(-1)[0].elements;
    expect(deps.store.selectSelectedOccurrenceId()).toBe("parent-instance-1");
    expect(renderedElements.at(-1)).toMatchObject({
      id: "selected-border-group",
      x: 60,
      width: 20,
    });
    expect(deps.dispatchEvent.mock.calls.at(-1)[0].detail.metrics.id).toBe(
      "parent-instance-1",
    );
  });

  it("restores hover chrome after a full canvas render", async () => {
    const deps = createDeps();
    handleCanvasPointerMove(deps, {
      _event: {
        pointerId: 1,
        pointerType: "mouse",
        clientX: 30,
        clientY: 30,
        metaKey: false,
        ctrlKey: false,
      },
    });
    deps.graphicsService.render.mockClear();

    await handleOnUpdate(deps, {
      oldProps: deps.props,
      newProps: {
        ...deps.props,
        previewData: {
          changed: true,
        },
      },
    });

    const renderedElements =
      deps.graphicsService.render.mock.calls.at(-1)[0].elements;
    expect(renderedElements.map(({ id }) => id)).toContain(
      "hover-border-inner",
    );
    expect(deps.store.selectHoveredSelection()).toMatchObject({
      itemId: "parent",
      occurrenceId: "parent",
    });
  });

  it("says which pictures the canvas needs before it loads and draws them", async () => {
    const deps = createDeps();
    const calls = [];
    deps.graphicsService.setNeededAssets.mockImplementation((payload) =>
      calls.push(["needed", payload]),
    );
    deps.graphicsService.loadAssets.mockImplementation(async () =>
      calls.push(["load"]),
    );
    deps.graphicsService.render.mockImplementation(() => calls.push(["draw"]));
    deps.store.setGraphicsReady({ value: true });
    deps.projectService.getRepositoryState.mockReturnValue({
      layouts: { items: {} },
      images: {
        items: {
          "image-1": { id: "image-1", type: "image", fileId: "file-1" },
        },
      },
      textStyles: { items: {} },
      colors: { items: {} },
      fonts: { items: {} },
    });
    const layoutState = {
      id: "layout-1",
      layoutType: "general",
      elements: {
        items: {
          picture: {
            id: "picture",
            type: "sprite",
            name: "Picture",
            x: 0,
            y: 0,
            width: 10,
            height: 10,
            imageId: "image-1",
          },
        },
        tree: [{ id: "picture" }],
      },
    };

    await handleOnUpdate(deps, {
      oldProps: deps.props,
      newProps: { ...deps.props, layoutState },
    });

    expect(calls.map(([name]) => name)).toEqual(["needed", "load", "draw"]);
    expect(calls[0][1]).toEqual({
      owner: "layout-editor-render",
      fileIds: ["file-1"],
    });
  });

  it("renders a changed layout from the repository state without ensuring the repository again", async () => {
    const deps = createDeps();
    deps.graphicsService.render.mockClear();
    deps.projectService.ensureRepository.mockClear();
    deps.projectService.getRepositoryState.mockClear();

    // An edit panel popover's value changes the layout on every move.
    await handleOnUpdate(deps, {
      oldProps: deps.props,
      newProps: { ...deps.props, previewData: { changed: true } },
    });

    expect(deps.projectService.ensureRepository).not.toHaveBeenCalled();
    expect(deps.projectService.getRepositoryState).toHaveBeenCalledTimes(1);
    expect(deps.graphicsService.render).toHaveBeenCalled();
  });

  it("rebuilds editor chrome with the current canvas CSS scale", () => {
    const deps = createDeps({ selectedItemId: "parent" });
    const { elements, baseElements, parsedElements } =
      deps.store.selectCanvasRenderState();
    deps.store.setCanvasRenderState({
      elements,
      baseElements,
      parsedElements,
      canvasUnitsPerCssPixel: 1,
    });
    deps.canvasBounds.width = 50;

    expect(handleCanvasResize(deps)).toBe(true);

    const renderedElements =
      deps.graphicsService.render.mock.calls.at(-1)[0].elements;
    const overlayChildren = renderedElements.at(-1).children;
    expect(
      overlayChildren.find(({ id }) => id === "selected-border-outer").border
        .width,
    ).toBe(2);
    expect(
      overlayChildren.find(({ id }) => id === "selected-border-inner").border
        .width,
    ).toBe(2);
    expect(
      overlayChildren.find(({ id }) => id === "selected-border-anchor").width,
    ).toBe(16);
    const rotationHandle = overlayChildren.find(
      ({ id }) => id === "selected-border-rotate",
    );
    expect(rotationHandle.width).toBe(32);
    expect(rotationHandle.cornerRadius).toBe(16);
    expect(deps.store.selectCanvasRenderState().canvasUnitsPerCssPixel).toBe(2);
  });

  it("observes canvas size changes and disconnects on unmount", () => {
    const deps = createDeps({ selectedItemId: "parent" });
    const frameCallbacks = [];
    const observe = vi.fn();
    const disconnect = vi.fn();
    let resizeCallback;
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("requestAnimationFrame", (callback) => {
      frameCallbacks.push(callback);
      return frameCallbacks.length;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback) {
          resizeCallback = callback;
        }

        observe = observe;
        disconnect = disconnect;
      },
    );
    deps.appService = {
      isInputFocused: vi.fn(() => false),
    };
    deps.subject = new Subject();
    deps.graphicsService.destroy = vi.fn();
    const { elements, baseElements, parsedElements } =
      deps.store.selectCanvasRenderState();
    deps.store.setCanvasRenderState({
      elements,
      baseElements,
      parsedElements,
      canvasUnitsPerCssPixel: 1,
    });

    const cleanup = handleBeforeMount(deps);
    frameCallbacks.shift()();
    expect(observe).toHaveBeenCalledWith(deps.refs.canvas);

    deps.canvasBounds.width = 50;
    resizeCallback();
    frameCallbacks.shift()();
    expect(deps.graphicsService.render).toHaveBeenCalledTimes(1);

    cleanup();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });
});

describe("layoutEditorCanvas resize handles", () => {
  // A 40 by 20 rect turned a quarter turn around its centre at (50, 50), so
  // its right side faces down the canvas.
  const createResizeHarness = () => {
    const deps = createDeps({ selectedItemId: "child" });
    const item = deps.props.layoutState.elements.items.child;
    Object.assign(item, {
      x: 50,
      y: 50,
      width: 40,
      height: 20,
      anchorX: 0.5,
      anchorY: 0.5,
      rotation: 90,
    });
    const element = {
      id: "child",
      type: "rect",
      x: 30,
      y: 40,
      width: 40,
      height: 20,
      originX: 20,
      originY: 10,
      rotation: 90,
    };
    deps.store.setCanvasRenderState({
      elements: [element],
      baseElements: [{ ...item, id: "child" }],
      parsedElements: [element],
      canvasUnitsPerCssPixel: 1,
    });
    deps.graphicsService.hitTestElementBounds = vi.fn(() => [
      {
        path: [
          {
            id: "selected-border-resize-right",
            type: "rect",
            bounds: {
              corners: [
                { x: 60, y: 64 },
                { x: 60, y: 76 },
                { x: 40, y: 76 },
                { x: 40, y: 64 },
              ],
            },
          },
        ],
      },
    ]);
    deps.subject = new Subject();
    deps.appService = { isInputFocused: vi.fn(() => false) };
    deps.graphicsService.destroy = vi.fn();
    vi.stubGlobal("ResizeObserver", undefined);
    vi.stubGlobal("window", new EventTarget());
    const cleanup = handleBeforeMount(deps);
    const dispatch = (action, payload) =>
      deps.subject.next({ action, payload });
    const lastUpdatedItem = () =>
      deps.dispatchEvent.mock.calls
        .map(([event]) => event)
        .filter(({ type }) => type === "drag-update")
        .at(-1).detail.updatedItem;

    return { deps, cleanup, dispatch, lastUpdatedItem };
  };

  it("widens a quarter-turned item when its right handle is dragged down", () => {
    const { deps, cleanup, dispatch, lastUpdatedItem } = createResizeHarness();

    dispatch("border-drag-start", {
      targetId: "selected-border-resize-right",
    });
    dispatch("border-drag-move", { x: 50, y: 70 });
    dispatch("border-drag-move", { x: 50, y: 90 });

    // The far side stays at y 30, so the centre moves down by half the growth.
    expect(lastUpdatedItem()).toMatchObject({
      x: 50,
      y: 60,
      width: 60,
      height: 20,
    });
    // The selection chrome is drawn from the parsed element, and stays
    // centred on the moved anchor point.
    expect(
      deps.graphicsService.render.mock.calls.at(-1)[0].elements,
    ).toContainEqual(
      expect.objectContaining({
        id: "selected-border-group",
        x: 50,
        y: 60,
        width: 60,
        height: 20,
        anchorX: 0.5,
        anchorY: 0.5,
        rotation: 90,
      }),
    );

    cleanup();
  });

  it("leaves the size alone when the handle is dragged along its side", () => {
    const { deps, cleanup, dispatch } = createResizeHarness();

    dispatch("border-drag-start", {
      targetId: "selected-border-resize-right",
    });
    dispatch("border-drag-move", { x: 50, y: 70 });
    dispatch("border-drag-move", { x: 80, y: 70 });

    expect(deps.store.selectPendingUpdatedItem()).toMatchObject({
      width: 40,
      height: 20,
    });

    cleanup();
  });
});

describe("layoutEditorCanvas with selection off", () => {
  const selectionEvents = (deps) =>
    deps.dispatchEvent.mock.calls
      .map(([event]) => event)
      .filter(({ type }) => type === "selection-change");

  it("neither selects nor moves an element on a press", () => {
    const { deps, start, move, end } = createDragHarness();
    deps.props.disableSelection = true;

    start();
    move(20);
    end();
    handleCanvasClick(deps, { _event: { detail: 1 } });

    expect(selectionEvents(deps)).toHaveLength(0);
    expect(deps.store.selectDragging().isDragging).toBe(false);
    expect(deps.store.selectPendingUpdatedItem()).toBeUndefined();
  });

  it("does not let an earlier click make a double-click select", () => {
    const deps = createDeps({ selectedItemId: "parent" });
    runClick(deps);
    expect(selectionEvents(deps)).toHaveLength(1);

    deps.props.disableSelection = true;
    deps.dispatchEvent.mockClear();
    runClick(deps, { clickCount: 2 });
    handleCanvasDoubleClick(deps);

    expect(selectionEvents(deps)).toHaveLength(0);
  });

  it("clears the hover highlight when selection turns off", async () => {
    const deps = createDeps();
    deps.store.setHoveredSelection({
      selection: {
        itemId: "child",
        occurrenceId: "child",
        bounds: bounds(20, 20, 40, 40),
      },
    });
    const oldProps = { ...deps.props };
    deps.props = { ...deps.props, disableSelection: true };

    await handleOnUpdate(deps, { oldProps, newProps: deps.props });

    expect(deps.store.selectHoveredSelection()).toBeUndefined();
  });
  it("covers the canvas with the assets label until the layout is first drawn", async () => {
    const deps = createDeps();
    const viewData = () =>
      canvasStore.selectViewData({
        state: deps.store.state,
        props: deps.props,
        i18n: EN_I18N,
      });
    expect(viewData()).toMatchObject({
      isCanvasLoading: true,
      canvasLoadingLabel: "Loading assets...",
    });

    await handleOnUpdate(deps, {
      oldProps: deps.props,
      newProps: { ...deps.props, previewData: { changed: true } },
    });

    expect(deps.graphicsService.render).toHaveBeenCalled();
    expect(deps.store.selectHasDrawnLayout()).toBe(true);
    expect(deps.render).toHaveBeenCalled();
    expect(viewData().isCanvasLoading).toBe(false);

    // After the first draw only a loading video covers the canvas.
    deps.store.setActiveRenderRequestId({ requestId: "render-2" });
    deps.store.setVideoLoading({ requestId: "render-2", value: true });
    expect(viewData()).toMatchObject({
      isCanvasLoading: true,
      canvasLoadingLabel: "Loading video...",
    });
  });

  it("keeps the first loading state while the layout has not arrived", async () => {
    const deps = createDeps();
    const layoutState = deps.props.layoutState;
    deps.props = { ...deps.props, layoutState: undefined };

    await handleOnUpdate(deps, {
      oldProps: { ...deps.props, layoutState },
      newProps: deps.props,
    });

    expect(deps.graphicsService.render).toHaveBeenCalled();
    expect(deps.store.selectHasDrawnLayout()).toBe(false);
  });

  it("stops covering the canvas when graphics fail to start", async () => {
    const deps = createDeps();
    const error = new Error("Graphics could not start.");
    deps.graphicsService.init = vi.fn().mockRejectedValue(error);

    await expect(handleAfterMount(deps)).rejects.toBe(error);

    expect(deps.store.selectHasDrawnLayout()).toBe(true);
    expect(deps.render).toHaveBeenCalled();
  });
});
