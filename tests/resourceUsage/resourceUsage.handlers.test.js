import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  handleAfterMount,
  handleDialogClose,
  handleDialogKeyDown,
  handleDialogRowClick,
  handleOnUpdate,
  handlePanelRowClick,
  handlePanelRowKeyDown,
  handleShowAllClick,
} from "../../src/components/resourceUsage/resourceUsage.handlers.js";
import * as storeModule from "../../src/components/resourceUsage/resourceUsage.store.js";
import { EN_I18N } from "../support/i18n.js";

const USAGES = [
  {
    type: "scene",
    id: "scene-1",
    name: "Scene One",
    lines: [
      {
        sectionId: "section-1",
        sectionName: "Section One",
        lineId: "line-2",
        lineNumber: 2,
        actionTypes: ["background"],
      },
      {
        sectionId: "section-2",
        sectionName: "Section Two",
        lineId: "line-9",
        lineNumber: 4,
        actionTypes: ["visual"],
      },
    ],
  },
  {
    type: "scene",
    id: "scene-2",
    name: "Scene Two",
    lines: [
      {
        sectionId: "section-3",
        sectionName: "Section Three",
        lineId: "line-12",
        lineNumber: 1,
        actionTypes: ["background"],
      },
    ],
  },
  { type: "layout", id: "layout-1", name: "Layout One" },
  { type: "control", id: "control-1", name: "Control One" },
  { type: "animation", id: "animation-1", name: "Animation One" },
  { type: "particle", id: "particle-1", name: "Particle One", isShown: true },
  { type: "platformDetails", platform: "web", property: "iconFileId" },
];

// The component's real store over a real state, as the framework binds it.
const createStore = () => {
  const context = { state: storeModule.createInitialState() };
  const store = {};
  for (const [name, fn] of Object.entries(storeModule)) {
    if (name === "createInitialState" || name === "selectViewData") {
      continue;
    }
    store[name] = (payload) => fn(context, payload);
  }
  return { context, store };
};

const createDeps = ({
  usages = USAGES,
  usedItems = [],
  props = {},
  payload = { p: "project-1", s: "scene-9", sectionId: "old", lineId: "old" },
} = {}) => {
  const { context, store } = createStore();
  return {
    context,
    store,
    props: {
      resourceType: "images",
      resourceId: "image-1",
      resourceName: "Image One",
      ...props,
    },
    i18n: EN_I18N,
    refs: { dialogList: { focus: vi.fn() } },
    render: vi.fn(),
    dispatchEvent: vi.fn(),
    projectService: {
      getResourceUsage: vi.fn(async () => ({ usages, blocksDelete: true })),
      getResourceFolderUsage: vi.fn(async () => ({
        items: usedItems,
        blocksDelete: usedItems.length > 0,
      })),
    },
    appService: {
      getPayload: vi.fn(() => payload),
      getDocumentDirection: vi.fn(() => "ltr"),
      navigate: vi.fn(),
      showToast: vi.fn(),
    },
  };
};

const createKeyEvent = (key) => ({
  _event: { key, preventDefault: vi.fn(), stopPropagation: vi.fn() },
});

const createRowEvent = (rowId) => ({
  _event: { currentTarget: { dataset: { rowId } } },
});

describe("resourceUsage.handlers", () => {
  const originalRequestAnimationFrame = globalThis.requestAnimationFrame;

  beforeEach(() => {
    globalThis.requestAnimationFrame = (callback) => callback();
  });

  afterEach(() => {
    globalThis.requestAnimationFrame = originalRequestAnimationFrame;
  });

  it("loads where the image is used when it mounts", async () => {
    const deps = createDeps();

    await handleAfterMount(deps);

    expect(deps.projectService.getResourceUsage).toHaveBeenCalledWith({
      resourceType: "images",
      resourceId: "image-1",
    });
    expect(deps.context.state.status).toBe("ready");
    expect(deps.context.state.usages).toEqual(USAGES);
    expect(deps.render).toHaveBeenCalled();
  });

  it("loads the usage of the next image when the image changes", async () => {
    const deps = createDeps();
    await handleAfterMount(deps);
    deps.store.openDialog();
    deps.projectService.getResourceUsage.mockResolvedValue({
      usages: [],
      blocksDelete: false,
    });

    await handleOnUpdate(deps, {
      oldProps: { resourceId: "image-1" },
      newProps: { resourceId: "image-2" },
    });

    expect(deps.projectService.getResourceUsage).toHaveBeenLastCalledWith({
      resourceType: "images",
      resourceId: "image-2",
    });
    expect(deps.context.state.subjectId).toBe("image-2");
    expect(deps.context.state.usages).toEqual([]);
    expect(deps.context.state.isDialogOpen).toBe(false);
  });

  it("does not load again when only the image's name changes", async () => {
    const deps = createDeps();
    await handleAfterMount(deps);

    await handleOnUpdate(deps, {
      oldProps: { resourceId: "image-1", resourceName: "Image One" },
      newProps: { resourceId: "image-1", resourceName: "Renamed" },
    });

    expect(deps.projectService.getResourceUsage).toHaveBeenCalledTimes(1);
  });

  it("keeps the usage of the image shown now when an earlier image answers late", async () => {
    const deps = createDeps();
    let answerFirst;
    deps.projectService.getResourceUsage
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            answerFirst = () => resolve({ usages: USAGES, blocksDelete: true });
          }),
      )
      .mockResolvedValueOnce({ usages: [], blocksDelete: false });

    const firstLoad = handleAfterMount(deps);
    await handleOnUpdate(deps, {
      oldProps: { resourceId: "image-1" },
      newProps: { resourceId: "image-2" },
    });
    answerFirst();
    await firstLoad;

    expect(deps.context.state.subjectId).toBe("image-2");
    expect(deps.context.state.usages).toEqual([]);
  });

  it("shows a failed load in the panel without a toast", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const deps = createDeps();
    deps.projectService.getResourceUsage.mockRejectedValue(
      new Error("no scene"),
    );

    await handleAfterMount(deps);
    consoleError.mockRestore();

    expect(deps.context.state.status).toBe("failed");
    expect(deps.appService.showToast).not.toHaveBeenCalled();
    expect(deps.dispatchEvent).not.toHaveBeenCalled();
  });

  it("opens the full list from Show all and loads the usage again", async () => {
    const deps = createDeps();
    await handleAfterMount(deps);

    await handleShowAllClick(deps);

    expect(deps.context.state.isDialogOpen).toBe(true);
    expect(deps.context.state.activeRowId).toBeUndefined();
    expect(deps.refs.dialogList.focus).toHaveBeenCalled();
    expect(deps.projectService.getResourceUsage).toHaveBeenCalledTimes(2);
  });

  it("opens the scene editor at the first line that uses the image from a panel scene row", async () => {
    const deps = createDeps();
    await handleAfterMount(deps);

    handlePanelRowClick(deps, createRowEvent("scene:scene-1"));

    // The line and section the editor had open before are left out.
    expect(deps.appService.navigate).toHaveBeenCalledWith(
      "/project/scene-editor",
      {
        p: "project-1",
        s: "scene-1",
        sectionId: "section-1",
        entryLineId: "line-2",
      },
    );
  });

  it.each([
    [
      "layout:layout-1",
      "/project/layout-editor",
      { p: "project-1", s: "scene-9", l: "layout-1" },
    ],
    [
      "control:control-1",
      "/project/layout-editor",
      { p: "project-1", s: "scene-9", c: "control-1" },
    ],
    ["animation:animation-1", "/project/animation-editor", undefined],
    ["particle:particle-1", "/project/particle-editor", undefined],
    [
      "platformDetails:web:iconFileId",
      "/project/releases/platform-details",
      undefined,
    ],
  ])("opens %s from the panel at %s", async (rowId, path, expectedPayload) => {
    const deps = createDeps({ payload: { p: "project-1", s: "scene-9" } });
    await handleAfterMount(deps);

    handlePanelRowClick(deps, createRowEvent(rowId));

    expect(deps.appService.navigate).toHaveBeenCalledTimes(1);
    const [calledPath, calledPayload] = deps.appService.navigate.mock.calls[0];
    expect(calledPath).toBe(path);
    expect(calledPayload.p).toBe("project-1");
    if (expectedPayload) {
      expect(calledPayload).toEqual(expectedPayload);
    }
  });

  it("names the animation and the particle in the payload their editors read", async () => {
    const deps = createDeps({ payload: { p: "project-1" } });
    await handleAfterMount(deps);

    handlePanelRowClick(deps, createRowEvent("animation:animation-1"));
    handlePanelRowClick(deps, createRowEvent("particle:particle-1"));

    const payloads = deps.appService.navigate.mock.calls.map(
      ([, payload]) => payload,
    );
    expect(Object.values(payloads[0])).toContain("animation-1");
    expect(Object.values(payloads[1])).toContain("particle-1");
  });

  it("opens a text style in its editor, and a character or variable on its page", async () => {
    const deps = createDeps({
      usages: [
        { type: "textStyle", id: "style-1", name: "Style One" },
        { type: "character", id: "character-1", name: "Character One" },
        { type: "variable", id: "variable-1", name: "Variable One" },
      ],
      props: {
        resourceType: "colors",
        resourceId: "color-1",
        resourceName: "Color One",
      },
      payload: { p: "project-1" },
    });
    await handleAfterMount(deps);

    expect(deps.projectService.getResourceUsage).toHaveBeenCalledWith({
      resourceType: "colors",
      resourceId: "color-1",
    });

    handlePanelRowClick(deps, createRowEvent("textStyle:style-1"));
    handlePanelRowClick(deps, createRowEvent("character:character-1"));
    handlePanelRowClick(deps, createRowEvent("variable:variable-1"));

    expect(deps.appService.navigate.mock.calls).toEqual([
      ["/project/text-style-editor", { p: "project-1", ts: "style-1" }],
      ["/project/characters", { p: "project-1" }],
      ["/project/variables", { p: "project-1" }],
    ]);
  });

  it("opens a panel row with Enter and ignores a row that is gone", async () => {
    const deps = createDeps();
    await handleAfterMount(deps);

    handlePanelRowKeyDown(deps, {
      _event: {
        key: "Enter",
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        currentTarget: { dataset: { rowId: "layout:layout-1" } },
      },
    });
    handlePanelRowClick(deps, createRowEvent("layout:deleted"));

    expect(deps.appService.navigate).toHaveBeenCalledTimes(1);
  });

  it("shows a scene's lines when its row is clicked, and opens a line when that is clicked", async () => {
    const deps = createDeps();
    await handleAfterMount(deps);
    await handleShowAllClick(deps);

    // The arrow keys were on a row before the mouse took over.
    handleDialogKeyDown(deps, createKeyEvent("ArrowDown"));
    handleDialogRowClick(deps, createRowEvent("scene:scene-1"));

    expect(deps.context.state.expandedRowIds).toEqual(["scene:scene-1"]);
    expect(deps.context.state.activeRowId).toBeUndefined();
    expect(deps.appService.navigate).not.toHaveBeenCalled();
    expect(deps.context.state.isDialogOpen).toBe(true);

    handleDialogRowClick(deps, createRowEvent("line:scene-1:1"));

    expect(deps.context.state.isDialogOpen).toBe(false);
    expect(deps.appService.navigate).toHaveBeenCalledWith(
      "/project/scene-editor",
      {
        p: "project-1",
        s: "scene-1",
        sectionId: "section-2",
        entryLineId: "line-9",
      },
    );
  });

  it("moves through the full list with the arrow keys", async () => {
    const deps = createDeps();
    await handleAfterMount(deps);
    await handleShowAllClick(deps);
    const press = (key) => {
      const event = createKeyEvent(key);
      handleDialogKeyDown(deps, event);
      return event;
    };

    // No row is marked until a key is pressed. The first key goes to the
    // first row, and Up there stays on it.
    expect(deps.context.state.activeRowId).toBeUndefined();
    press("ArrowDown");
    expect(deps.context.state.activeRowId).toBe("scene:scene-1");
    press("ArrowUp");
    expect(deps.context.state.activeRowId).toBe("scene:scene-1");

    // Right shows the scene's lines, and Right again steps into them.
    expect(press("ArrowRight")._event.preventDefault).toHaveBeenCalled();
    expect(deps.context.state.expandedRowIds).toEqual(["scene:scene-1"]);
    press("ArrowRight");
    expect(deps.context.state.activeRowId).toBe("line:scene-1:0");
    press("ArrowDown");
    expect(deps.context.state.activeRowId).toBe("line:scene-1:1");

    // Left on a line goes back to its scene, and Left again hides the lines.
    press("ArrowLeft");
    expect(deps.context.state.activeRowId).toBe("scene:scene-1");
    press("ArrowLeft");
    expect(deps.context.state.expandedRowIds).toEqual([]);

    press("ArrowDown");
    press("ArrowDown");
    expect(deps.context.state.activeRowId).toBe("layout:layout-1");

    // Enter opens the layout.
    press("Enter");
    expect(deps.context.state.isDialogOpen).toBe(false);
    expect(deps.appService.navigate).toHaveBeenCalledWith(
      "/project/layout-editor",
      expect.objectContaining({ l: "layout-1" }),
    );
  });

  it("stops at the last row and leaves other keys alone", async () => {
    const deps = createDeps({
      usages: [{ type: "layout", id: "layout-1", name: "Layout One" }],
    });
    await handleAfterMount(deps);
    await handleShowAllClick(deps);

    handleDialogKeyDown(deps, createKeyEvent("ArrowDown"));
    expect(deps.context.state.activeRowId).toBe("layout:layout-1");

    const tab = createKeyEvent("Tab");
    handleDialogKeyDown(deps, tab);
    expect(tab._event.preventDefault).not.toHaveBeenCalled();
  });

  // The panel's dialog sits inside the page's detail area, which moves the
  // image selection with the same keys.
  it("keeps every key pressed in the dialog from reaching the page behind it", async () => {
    const deps = createDeps();
    await handleAfterMount(deps);
    await handleShowAllClick(deps);

    for (const key of ["ArrowDown", "Enter", "e", "j", "Tab"]) {
      const event = createKeyEvent(key);
      handleDialogKeyDown(deps, event);
      expect(event._event.stopPropagation).toHaveBeenCalledTimes(1);
    }
  });

  it("keeps Enter on a panel row from reaching the page, and leaves other keys to it", async () => {
    const deps = createDeps();
    await handleAfterMount(deps);

    const arrow = { _event: { ...createKeyEvent("ArrowDown")._event } };
    handlePanelRowKeyDown(deps, arrow);
    expect(arrow._event.stopPropagation).not.toHaveBeenCalled();

    const enter = createKeyEvent("Enter");
    enter._event.currentTarget = { dataset: { rowId: "layout:layout-1" } };
    handlePanelRowKeyDown(deps, enter);
    expect(enter._event.stopPropagation).toHaveBeenCalledTimes(1);
    expect(deps.appService.navigate).toHaveBeenCalledTimes(1);
  });

  it("shows a scene's lines with Left and hides them with Right under a right-to-left layout", async () => {
    const deps = createDeps();
    deps.appService.getDocumentDirection.mockReturnValue("rtl");
    await handleAfterMount(deps);
    await handleShowAllClick(deps);
    const press = (key) => handleDialogKeyDown(deps, createKeyEvent(key));

    press("ArrowDown");
    press("ArrowRight");
    expect(deps.context.state.expandedRowIds).toEqual([]);

    press("ArrowLeft");
    expect(deps.context.state.expandedRowIds).toEqual(["scene:scene-1"]);
    press("ArrowLeft");
    expect(deps.context.state.activeRowId).toBe("line:scene-1:0");

    press("ArrowRight");
    expect(deps.context.state.activeRowId).toBe("scene:scene-1");
    press("ArrowRight");
    expect(deps.context.state.expandedRowIds).toEqual([]);
  });

  // The panel lists the same places under the same row ids.
  it("scrolls the dialog's row into view, not the panel row of the same place", async () => {
    const deps = createDeps();
    const panelRow = {
      dataset: { rowId: "scene:scene-1" },
      scrollIntoView: vi.fn(),
    };
    const dialogRow = {
      dataset: { rowId: "scene:scene-1" },
      scrollIntoView: vi.fn(),
    };
    deps.refs.panelRow0 = panelRow;
    deps.refs.dialogRow1 = dialogRow;
    await handleAfterMount(deps);
    await handleShowAllClick(deps);

    handleDialogKeyDown(deps, createKeyEvent("ArrowDown"));

    expect(dialogRow.scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
    expect(panelRow.scrollIntoView).not.toHaveBeenCalled();
  });

  it("closes the full list", async () => {
    const deps = createDeps();
    await handleAfterMount(deps);
    await handleShowAllClick(deps);

    handleDialogClose(deps);

    expect(deps.context.state.isDialogOpen).toBe(false);
    expect(deps.dispatchEvent).not.toHaveBeenCalled();
  });

  describe("when the delete of a used image is blocked", () => {
    const createBlockedDeps = (options = {}) =>
      createDeps({ ...options, props: { mode: "blocked-delete" } });

    it("tells the page when the dialog closes", async () => {
      const deps = createBlockedDeps();
      await handleAfterMount(deps);

      handleDialogClose(deps);

      expect(deps.dispatchEvent).toHaveBeenCalledTimes(1);
      expect(deps.dispatchEvent.mock.calls[0][0].type).toBe("close");
    });

    it("closes and opens the place a row names", async () => {
      const deps = createBlockedDeps();
      await handleAfterMount(deps);

      handleDialogRowClick(deps, createRowEvent("control:control-1"));

      expect(deps.dispatchEvent.mock.calls[0][0].type).toBe("close");
      expect(deps.appService.navigate).toHaveBeenCalledWith(
        "/project/layout-editor",
        expect.objectContaining({ c: "control-1" }),
      );
    });

    it("lists only the places that keep the image from being deleted", async () => {
      const deps = createBlockedDeps({
        usages: [
          { type: "layout", id: "layout-1", name: "Layout One" },
          {
            type: "particle",
            id: "particle-1",
            name: "Shown Particle",
            isShown: true,
          },
          {
            type: "particle",
            id: "particle-2",
            name: "Unshown Particle",
            isShown: false,
          },
        ],
      });

      await handleAfterMount(deps);

      expect(deps.context.state.usages.map((usage) => usage.id)).toEqual([
        "layout-1",
        "particle-1",
      ]);
    });

    it("closes when nothing uses the image any more", async () => {
      const deps = createBlockedDeps({ usages: [] });

      await handleAfterMount(deps);

      expect(deps.dispatchEvent.mock.calls[0][0].type).toBe("close");
    });

    it("closes with a toast when the usage cannot be loaded", async () => {
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      const deps = createBlockedDeps();
      deps.projectService.getResourceUsage.mockRejectedValue(
        new Error("no scene"),
      );

      await handleAfterMount(deps);
      consoleError.mockRestore();

      expect(deps.appService.showToast).toHaveBeenCalledWith({
        message: "Couldn't load where this is used.",
      });
      expect(deps.dispatchEvent.mock.calls[0][0].type).toBe("close");
    });
  });

  describe("a folder that cannot be deleted", () => {
    const USED_ITEMS = [
      { id: "image-1", name: "Image One", usages: USAGES.slice(0, 3) },
      { id: "image-2", name: "Image Two", usages: USAGES.slice(2, 3) },
    ];
    const createFolderDeps = (options = {}) =>
      createDeps({
        usedItems: USED_ITEMS,
        ...options,
        props: {
          mode: "blocked-folder-delete",
          resourceId: undefined,
          resourceName: undefined,
          folderId: "folder-1",
          folderName: "Folder One",
        },
      });

    it("loads the used images of the folder when it mounts", async () => {
      const deps = createFolderDeps();

      await handleAfterMount(deps);

      expect(deps.projectService.getResourceFolderUsage).toHaveBeenCalledWith({
        resourceType: "images",
        folderId: "folder-1",
        characterId: undefined,
      });
      expect(deps.projectService.getResourceUsage).not.toHaveBeenCalled();
      expect(deps.context.state).toMatchObject({
        subjectId: "folder-1",
        status: "ready",
        usages: [],
        usedItems: USED_ITEMS,
      });
      expect(deps.dispatchEvent).not.toHaveBeenCalled();
    });

    it("looks for a sprite folder in the character that owns it", async () => {
      const deps = createDeps({
        usedItems: USED_ITEMS,
        props: {
          mode: "blocked-folder-delete",
          resourceType: "sprites",
          resourceId: undefined,
          resourceName: undefined,
          folderId: "folder-1",
          folderName: "Folder One",
          characterId: "character-1",
        },
      });

      await handleAfterMount(deps);

      expect(deps.projectService.getResourceFolderUsage).toHaveBeenCalledWith({
        resourceType: "sprites",
        folderId: "folder-1",
        characterId: "character-1",
      });
    });

    it("leaves a particle nothing shows out of an image's places", async () => {
      const deps = createFolderDeps({
        usedItems: [
          {
            id: "image-1",
            name: "Image One",
            usages: [
              { type: "layout", id: "layout-1", name: "Layout One" },
              {
                type: "particle",
                id: "particle-2",
                name: "Unshown Particle",
                isShown: false,
              },
            ],
          },
        ],
      });

      await handleAfterMount(deps);

      expect(deps.context.state.usedItems).toEqual([
        {
          id: "image-1",
          name: "Image One",
          usages: [{ type: "layout", id: "layout-1", name: "Layout One" }],
        },
      ]);
    });

    it("asks to close when no image in the folder is used any more", async () => {
      const deps = createFolderDeps({ usedItems: [] });

      await handleAfterMount(deps);

      expect(deps.dispatchEvent).toHaveBeenCalledTimes(1);
      expect(deps.dispatchEvent.mock.calls[0][0].type).toBe("close");
    });

    it("reports a failed load and asks to close", async () => {
      const deps = createFolderDeps();
      deps.projectService.getResourceFolderUsage.mockRejectedValue(
        new Error("read failed"),
      );
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      await handleAfterMount(deps);

      expect(deps.appService.showToast).toHaveBeenCalledWith({
        message: "Couldn't load where this is used.",
      });
      expect(deps.dispatchEvent.mock.calls[0][0].type).toBe("close");
      consoleError.mockRestore();
    });

    it("expands a scene under the image it was clicked in", async () => {
      const deps = createFolderDeps();
      await handleAfterMount(deps);

      handleDialogRowClick(deps, createRowEvent("item:image-1:scene:scene-1"));

      expect(deps.context.state.expandedRowIds).toEqual([
        "item:image-1:scene:scene-1",
      ]);
      expect(deps.appService.navigate).not.toHaveBeenCalled();
    });

    it("asks to close and opens the place when a row is chosen", async () => {
      const deps = createFolderDeps();
      await handleAfterMount(deps);

      handleDialogRowClick(
        deps,
        createRowEvent("item:image-2:layout:layout-1"),
      );

      expect(deps.dispatchEvent.mock.calls[0][0].type).toBe("close");
      expect(deps.appService.navigate).toHaveBeenCalledTimes(1);
      expect(deps.appService.navigate.mock.calls[0][0]).toBe(
        "/project/layout-editor",
      );
    });

    it("asks to close when the dialog closes", async () => {
      const deps = createFolderDeps();
      await handleAfterMount(deps);

      handleDialogClose(deps);

      expect(deps.dispatchEvent.mock.calls[0][0].type).toBe("close");
    });

    it("loads again when another folder is shown", async () => {
      const deps = createFolderDeps();
      await handleAfterMount(deps);
      deps.props.folderId = "folder-2";

      await handleOnUpdate(deps, {
        oldProps: { mode: "blocked-folder-delete", folderId: "folder-1" },
        newProps: { mode: "blocked-folder-delete", folderId: "folder-2" },
      });

      expect(
        deps.projectService.getResourceFolderUsage,
      ).toHaveBeenLastCalledWith({
        resourceType: "images",
        folderId: "folder-2",
        characterId: undefined,
      });
      expect(deps.context.state.subjectId).toBe("folder-2");
    });
  });
});
