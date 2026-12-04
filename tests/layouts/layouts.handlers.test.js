import { produce } from "immer";
import { describe, expect, it, vi } from "vitest";
import { EN_I18N } from "../support/i18n.js";
import * as layoutsStore from "../../src/pages/layouts/layouts.store.js";
import {
  createLayoutTemplate,
  handleAfterMount,
  handleBlockedDeleteDialogClose,
  handleDataChanged,
  handleFileExplorerAction,
  handleItemDelete,
  handleItemDuplicate,
  handleLayoutFormActionClick,
  handleLayoutItemClick,
  handleMobileDetailDeleteClick,
} from "../../src/pages/layouts/layouts.handlers.js";

describe("createLayoutTemplate", () => {
  const projectResolution = {
    width: 1920,
    height: 1080,
  };

  it("creates an NVL layout template without throwing", () => {
    const template = createLayoutTemplate("nvl", projectResolution);

    expect(template).toBeDefined();
    expect(Array.isArray(template.tree)).toBe(true);
    expect(Object.keys(template.items).length).toBeGreaterThan(0);
  });

  it("creates a save-load layout template without throwing", () => {
    const template = createLayoutTemplate("save-load", projectResolution);

    expect(template).toBeDefined();
    expect(Array.isArray(template.tree)).toBe(true);
    expect(Object.keys(template.items).length).toBeGreaterThan(0);
  });

  it("creates an empty input layout template", () => {
    const template = createLayoutTemplate("input", projectResolution);

    expect(template).toEqual({
      items: {},
      tree: [],
    });
  });

  it("creates a confirm dialog layout template without throwing", () => {
    const template = createLayoutTemplate("confirmDialog", projectResolution);

    expect(template).toBeDefined();
    expect(Array.isArray(template.tree)).toBe(true);
    expect(Object.keys(template.items).length).toBeGreaterThan(0);
  });

  it("creates a history layout template without throwing", () => {
    const template = createLayoutTemplate("history", projectResolution);
    const historyItems = Object.values(template.items);
    const closeText = historyItems.find(
      (item) => item.name === "Close Button Text",
    );

    expect(template).toBeDefined();
    expect(Array.isArray(template.tree)).toBe(true);
    expect(Object.keys(template.items).length).toBeGreaterThan(0);
    expect(
      historyItems.some((item) => item.type === "container-ref-history-line"),
    ).toBe(true);
    expect(
      historyItems.some(
        (item) =>
          item.type === "rect" && item.name === "Close Button Background",
      ),
    ).toBe(false);
    expect(closeText).toMatchObject({
      type: "text",
      click: {
        payload: {
          actions: {
            popOverlay: {},
          },
        },
      },
    });
  });

  it("creates layouts with empty elements and metadata, and has their thumbnails drawn", async () => {
    const createLayoutItem = vi.fn(async () => "layout-1");
    const deps = {
      i18n: EN_I18N,
      store: {
        selectTargetGroupId: () => "group-1",
        closeAddDialog: vi.fn(),
        setItems: vi.fn(),
        setTagsData: vi.fn(),
      },
      projectService: {
        createLayoutItem,
        requestLayoutThumbnails: vi.fn(async () => {}),
        getRepositoryState: () => ({
          project: {
            resolution: projectResolution,
          },
          layouts: {
            items: {},
            tree: [],
          },
        }),
      },
      appService: {
        showAlert: vi.fn(),
      },
      render: vi.fn(),
    };

    await handleLayoutFormActionClick(deps, {
      _event: {
        detail: {
          actionId: "submit",
          values: {
            name: "Choices",
            layoutType: "choice",
            description: "Choice menu",
            isFragment: "true",
          },
        },
      },
    });

    expect(createLayoutItem).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Choices",
        layoutType: "choice",
        parentId: "group-1",
        position: "last",
        elements: {
          items: {},
          tree: [],
        },
        data: expect.objectContaining({
          description: "Choice menu",
          isFragment: true,
          tagIds: [],
        }),
      }),
    );
    expect(deps.store.closeAddDialog).toHaveBeenCalled();
    // Its thumbnail is drawn in the background.
    const { layoutId } = createLayoutItem.mock.calls[0][0];
    expect(deps.projectService.requestLayoutThumbnails).toHaveBeenCalledWith({
      layoutIds: [layoutId],
    });
  });

  it("creates input layouts with a prompt, an input, and a submit button", async () => {
    const createLayoutItem = vi.fn(async () => "layout-1");
    const deps = {
      i18n: EN_I18N,
      store: {
        selectTargetGroupId: () => "group-1",
        closeAddDialog: vi.fn(),
        setItems: vi.fn(),
        setTagsData: vi.fn(),
      },
      projectService: {
        createLayoutItem,
        requestLayoutThumbnails: vi.fn(async () => {}),
        getRepositoryState: () => ({
          project: {
            resolution: projectResolution,
          },
          layouts: {
            items: {},
            tree: [],
          },
          textStyles: {
            items: {
              "style-1": {
                id: "style-1",
                type: "textStyle",
                name: "Default",
              },
            },
            tree: [{ id: "style-1" }],
          },
        }),
      },
      appService: {
        showAlert: vi.fn(),
      },
      render: vi.fn(),
    };

    await handleLayoutFormActionClick(deps, {
      _event: {
        detail: {
          actionId: "submit",
          values: {
            name: "Name Input",
            layoutType: "input",
          },
        },
      },
    });

    expect(createLayoutItem).toHaveBeenCalledTimes(1);
    const { layoutType, elements } = createLayoutItem.mock.calls[0][0];
    const items = Object.values(elements.items);
    expect(layoutType).toBe("input");
    expect(elements.tree.map((node) => elements.items[node.id].type)).toEqual([
      "text",
      "input",
      "container",
    ]);
    expect(items).toContainEqual(
      expect.objectContaining({
        type: "text",
        text: "Enter your name",
        textStyleId: "style-1",
      }),
    );
    expect(items).toContainEqual(
      expect.objectContaining({
        type: "container",
        formRole: "submit",
      }),
    );
    expect(items).toContainEqual(
      expect.objectContaining({
        type: "text",
        text: "Submit",
      }),
    );
    expect(deps.store.closeAddDialog).toHaveBeenCalled();
  });

  it("selects a layout without logging", () => {
    const layoutData = {
      id: "layout-1",
      type: "layout",
      name: "Layout One",
      layoutType: "general",
    };
    let selectedItemId;
    const consoleLog = vi.spyOn(console, "log").mockImplementation(() => {});
    const deps = {
      store: {
        selectSelectedItemId: vi.fn(() => selectedItemId),
        setSelectedItemId: vi.fn(({ itemId } = {}) => {
          selectedItemId = itemId;
        }),
        selectLayoutItemById: vi.fn(({ itemId } = {}) =>
          itemId === "layout-1" ? layoutData : undefined,
        ),
      },
      refs: {
        fileExplorer: {
          selectItem: vi.fn(),
        },
      },
      render: vi.fn(),
    };

    try {
      handleLayoutItemClick(deps, {
        _event: {
          detail: {
            itemId: "layout-1",
          },
        },
      });

      expect(deps.store.setSelectedItemId).toHaveBeenCalledWith({
        itemId: "layout-1",
      });
      expect(consoleLog).not.toHaveBeenCalled();
    } finally {
      consoleLog.mockRestore();
    }
  });

  it("ignores a repeated layout click without logging", () => {
    const layoutData = {
      id: "layout-1",
      type: "layout",
      name: "Layout One",
      layoutType: "general",
    };
    const consoleLog = vi.spyOn(console, "log").mockImplementation(() => {});
    const deps = {
      store: {
        selectSelectedItemId: vi.fn(() => "layout-1"),
        setSelectedItemId: vi.fn(),
        selectLayoutItemById: vi.fn(({ itemId } = {}) =>
          itemId === "layout-1" ? layoutData : undefined,
        ),
      },
      refs: {
        fileExplorer: {
          selectItem: vi.fn(),
        },
      },
      render: vi.fn(),
    };

    try {
      handleLayoutItemClick(deps, {
        _event: {
          detail: {
            itemId: "layout-1",
          },
        },
      });

      expect(deps.store.setSelectedItemId).not.toHaveBeenCalled();
      expect(consoleLog).not.toHaveBeenCalled();
    } finally {
      consoleLog.mockRestore();
    }
  });

  it("duplicates a layout and selects the duplicate", async () => {
    const duplicateLayoutItem = vi.fn(async () => "layout-copy");
    const deps = {
      i18n: EN_I18N,
      store: {
        setItems: vi.fn(),
        setTagsData: vi.fn(),
        setSelectedItemId: vi.fn(),
      },
      refs: {
        fileExplorer: {
          selectItem: vi.fn(),
        },
      },
      projectService: {
        duplicateLayoutItem,
        getRepositoryState: () => ({
          layouts: {
            items: {
              "layout-1": {
                id: "layout-1",
                type: "layout",
                name: "Layout One",
              },
              "layout-copy": {
                id: "layout-copy",
                type: "layout",
                name: "Layout One",
              },
            },
            tree: [{ id: "layout-1" }, { id: "layout-copy" }],
          },
        }),
      },
      appService: {
        showAlert: vi.fn(),
      },
      render: vi.fn(),
    };

    await handleItemDuplicate(deps, {
      _event: {
        detail: {
          itemId: "layout-1",
        },
      },
    });

    expect(duplicateLayoutItem).toHaveBeenCalledWith({
      layoutId: "layout-1",
    });
    expect(deps.store.setSelectedItemId).toHaveBeenCalledWith({
      itemId: "layout-copy",
    });
    expect(deps.refs.fileExplorer.selectItem).toHaveBeenCalledWith({
      itemId: "layout-copy",
    });
  });

  it("has out-of-date thumbnails drawn in the background when it opens", () => {
    // Opening also focuses the explorer on the next frame.
    vi.stubGlobal("requestAnimationFrame", vi.fn());
    const deps = {
      i18n: EN_I18N,
      appService: { getPayload: vi.fn(() => ({ p: "project-1" })) },
      projectService: {
        getRepositoryState: () => ({
          project: { resolution: projectResolution },
          layouts: { items: {}, tree: [] },
        }),
        requestLayoutThumbnails: vi.fn(async () => {}),
        prepareResourceUsage: vi.fn(async () => {}),
      },
      store: {
        setItems: vi.fn(),
        setTagsData: vi.fn(),
        setSelectedItemId: vi.fn(),
        selectSelectedItemId: vi.fn(() => undefined),
      },
      refs: { fileExplorer: { selectItem: vi.fn() } },
      render: vi.fn(),
    };

    try {
      handleAfterMount(deps);
    } finally {
      vi.unstubAllGlobals();
    }

    expect(deps.projectService.requestLayoutThumbnails).toHaveBeenCalledWith();
    // Finding where layouts are used starts too, ahead of a delete.
    expect(deps.projectService.prepareResourceUsage).toHaveBeenCalledOnce();
  });
});

describe("deleting a layout that is used", () => {
  // Another layout holds this one as a fragment.
  const LAYOUT_USAGE = {
    type: "layout",
    id: "layout-2",
    name: "Layout Two",
  };

  // The page on its real store, over a folder of layouts.
  const createPage = async ({ usage, folderUsage, layouts } = {}) => {
    let state = layoutsStore.createInitialState();
    const store = new Proxy(
      {},
      {
        get: (_target, name) => (payload) => {
          if (name.startsWith("select")) {
            return layoutsStore[name]({ state, i18n: EN_I18N }, payload);
          }
          let result;
          state = produce(state, (draft) => {
            result = layoutsStore[name]({ state: draft }, payload);
          });
          return result;
        },
      },
    );
    const repositoryState = {
      layouts: layouts ?? {
        items: {
          "folder-1": { id: "folder-1", type: "folder", name: "Menus" },
          "layout-1": {
            id: "layout-1",
            type: "layout",
            name: "Layout One",
            layoutType: "general",
            parentId: "folder-1",
          },
          "layout-2": {
            id: "layout-2",
            type: "layout",
            name: "Layout Two",
            layoutType: "general",
            parentId: "folder-1",
          },
        },
        tree: [
          {
            id: "folder-1",
            children: [{ id: "layout-1" }, { id: "layout-2" }],
          },
        ],
      },
    };
    const deps = {
      i18n: EN_I18N,
      store,
      render: vi.fn(),
      refs: { fileExplorer: { selectItem: vi.fn() } },
      appService: {
        showAlert: vi.fn(),
        showToast: vi.fn(),
        reportError: vi.fn(),
      },
      projectService: {
        ensureRepository: vi.fn(async () => {}),
        getState: () => repositoryState,
        getRepositoryState: () => repositoryState,
        getResourceUsage: vi.fn(async () => usage),
        getResourceFolderUsage: vi.fn(async () => folderUsage),
        deleteLayoutItem: vi.fn(async () => ({ valid: true })),
      },
    };
    await handleDataChanged(deps);

    return {
      deps,
      view: () => layoutsStore.selectViewData({ state, i18n: EN_I18N }),
    };
  };

  const deleteFromExplorer = (deps, itemId) =>
    handleFileExplorerAction(deps, {
      _event: { detail: { itemId, item: { value: "delete-item" } } },
    });

  it("lists where it is used instead of deleting it from the grid", async () => {
    const { deps, view } = await createPage({
      usage: { usages: [LAYOUT_USAGE], blocksDelete: true },
    });

    await handleItemDelete(deps, {
      _event: { detail: { itemId: "layout-1" } },
    });

    expect(deps.projectService.getResourceUsage).toHaveBeenCalledWith({
      resourceType: "layouts",
      resourceId: "layout-1",
    });
    expect(view()).toMatchObject({
      blockedDeleteItemId: "layout-1",
      blockedDeleteItemName: "Layout One",
      blockedDeleteFolderId: undefined,
    });
    expect(deps.render).toHaveBeenCalled();
    expect(deps.projectService.deleteLayoutItem).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
  });

  it("lists where it is used when deleted from the mobile detail sheet", async () => {
    const { deps, view } = await createPage({
      usage: { usages: [LAYOUT_USAGE], blocksDelete: true },
    });
    deps.store.setSelectedItemId({ itemId: "layout-1" });

    await handleMobileDetailDeleteClick(deps);

    expect(view().blockedDeleteItemId).toBe("layout-1");
    expect(deps.projectService.deleteLayoutItem).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
  });

  it("deletes a layout nothing uses", async () => {
    const { deps, view } = await createPage({
      usage: { usages: [], blocksDelete: false },
    });

    await handleItemDelete(deps, {
      _event: { detail: { itemId: "layout-1" } },
    });

    expect(view().blockedDeleteItemId).toBeUndefined();
    expect(deps.projectService.deleteLayoutItem).toHaveBeenCalledWith({
      layoutIds: ["layout-1"],
    });
  });

  it("still keeps the last layout of a type the game needs", async () => {
    const { deps, view } = await createPage({
      usage: { usages: [], blocksDelete: false },
      layouts: {
        items: {
          "layout-1": {
            id: "layout-1",
            type: "layout",
            name: "Layout One",
            layoutType: "dialogue-adv",
          },
        },
        tree: [{ id: "layout-1" }],
      },
    });

    await handleItemDelete(deps, {
      _event: { detail: { itemId: "layout-1" } },
    });

    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message:
        "Cannot delete the last Dialogue ADV layout. At least one Dialogue ADV layout must remain.",
    });
    expect(view().blockedDeleteItemId).toBeUndefined();
    expect(deps.projectService.deleteLayoutItem).not.toHaveBeenCalled();
  });

  it("lists where it is used when the file explorer deletes it", async () => {
    const { deps, view } = await createPage({
      usage: { usages: [LAYOUT_USAGE], blocksDelete: true },
    });

    await deleteFromExplorer(deps, "layout-1");

    expect(view().blockedDeleteItemId).toBe("layout-1");
    expect(deps.projectService.deleteLayoutItem).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
  });

  it("lists the used layouts of a folder instead of deleting it", async () => {
    const { deps, view } = await createPage({
      folderUsage: {
        items: [{ id: "layout-1", name: "Layout One", usages: [LAYOUT_USAGE] }],
        blocksDelete: true,
      },
    });

    await deleteFromExplorer(deps, "folder-1");

    expect(deps.projectService.getResourceFolderUsage).toHaveBeenCalledWith({
      resourceType: "layouts",
      folderId: "folder-1",
      characterId: undefined,
    });
    expect(view()).toMatchObject({
      blockedDeleteItemId: undefined,
      blockedDeleteFolderId: "folder-1",
      blockedDeleteFolderName: "Menus",
    });
    expect(deps.projectService.deleteLayoutItem).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
  });

  it("closes the list", async () => {
    const { deps, view } = await createPage({
      usage: { usages: [LAYOUT_USAGE], blocksDelete: true },
    });
    await handleItemDelete(deps, {
      _event: { detail: { itemId: "layout-1" } },
    });
    deps.render.mockClear();

    handleBlockedDeleteDialogClose(deps);

    expect(view().blockedDeleteItemId).toBeUndefined();
    expect(deps.render).toHaveBeenCalledOnce();
  });
});
