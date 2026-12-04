import { afterEach, describe, expect, it, vi } from "vitest";
import {
  handleAfterMount,
  handleBlockedDeleteDialogClose,
  handleDataChanged,
  handleMobileDetailDeleteClick,
  handleVariableCreated,
  handleVariableDelete,
  handleVariableUpdated,
} from "../../src/pages/variables/variables.handlers.js";
import {
  buildResourceUsageIndex,
  selectResourceUsage,
} from "../../src/deps/services/shared/resourceUsage.js";
import { EN_I18N } from "../support/i18n.js";

// Answers usage checks from the usage index the project service builds,
// here from `repositoryState` alone (it has no scenes).
const createIndexedResourceUsage = async (repositoryState) => {
  const index = await buildResourceUsageIndex({
    repository: { getState: () => repositoryState },
    store: {},
  });
  return async ({ resourceId }) => selectResourceUsage({ index, resourceId });
};

const createRepositoryState = () => ({
  tags: {},
  variables: {
    items: {
      folder1: {
        id: "folder1",
        type: "folder",
        name: "Variables",
      },
      variable1: {
        id: "variable1",
        type: "variable",
        name: "Score",
        variableType: "number",
        scope: "context",
        default: 0,
        value: 0,
      },
    },
    tree: [
      {
        id: "folder1",
        children: [{ id: "variable1" }],
      },
    ],
  },
});

const createDeps = ({
  repositoryState = createRepositoryState(),
  getResourceUsage = async () => ({ usages: [], blocksDelete: false }),
  selectedItemId,
} = {}) => ({
  appService: {
    showAlert: vi.fn(),
    showToast: vi.fn(),
    reportError: vi.fn(),
  },
  i18n: EN_I18N,
  projectService: {
    createVariable: vi.fn(),
    deleteVariables: vi.fn(),
    getRepositoryState: vi.fn(() => repositoryState),
    getResourceUsage: vi.fn(getResourceUsage),
    getState: vi.fn(() => repositoryState),
    prepareResourceUsage: vi.fn(async () => {}),
    updateVariable: vi.fn(),
  },
  store: {
    openBlockedDeleteDialog: vi.fn(),
    openBlockedFolderDeleteDialog: vi.fn(),
    closeBlockedDeleteDialog: vi.fn(),
    selectSelectedItemId: vi.fn(() => selectedItemId),
    setItems: vi.fn(),
    setTagsData: vi.fn(),
    setSelectedFolderId: vi.fn(),
    setSelectedItemId: vi.fn(),
    selectSelectedItem: vi.fn(() => repositoryState.variables.items.variable1),
    selectVariableTreeItemById: vi.fn(
      ({ itemId }) => repositoryState.variables.items[itemId],
    ),
  },
  render: vi.fn(),
  refs: {
    fileexplorer: {
      selectItem: vi.fn(),
    },
    groupview: {
      closeDialog: vi.fn(),
    },
  },
});

describe("variables.handlers", () => {
  it("does not create a variable when the target group is not a folder", async () => {
    const deps = createDeps();

    await handleVariableCreated(deps, {
      _event: {
        detail: {
          groupId: "variable1",
          name: "Level",
          description: "",
          scope: "context",
          variableType: "number",
          default: 0,
        },
      },
    });

    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: "Select a folder before adding a variable.",
      title: "Warning",
    });
    expect(deps.projectService.createVariable).not.toHaveBeenCalled();
    expect(deps.store.setItems).toHaveBeenCalledWith({
      variablesData: expect.objectContaining({
        items: expect.objectContaining({
          folder1: expect.objectContaining({
            type: "folder",
          }),
          variable1: expect.objectContaining({
            type: "variable",
          }),
        }),
      }),
    });
    expect(deps.render).toHaveBeenCalledTimes(1);
  });

  it("preserves selected folders after variables data refresh", async () => {
    const deps = createDeps();

    await handleDataChanged(deps, { selectedItemId: "folder1" });

    expect(deps.store.selectVariableTreeItemById).toHaveBeenCalledWith({
      itemId: "folder1",
    });
    expect(deps.store.setSelectedFolderId).toHaveBeenCalledWith({
      folderId: "folder1",
    });
    expect(deps.store.setSelectedItemId).not.toHaveBeenCalled();
    expect(deps.refs.fileexplorer.selectItem).toHaveBeenCalledWith({
      itemId: "folder1",
    });
  });

  it("creates stored number variables with a zero default when omitted", async () => {
    const deps = createDeps();

    await handleVariableCreated(deps, {
      _event: {
        detail: {
          groupId: "folder1",
          name: "Level",
          description: "",
          scope: "context",
          variableType: "number",
        },
      },
    });

    expect(deps.projectService.createVariable).toHaveBeenCalledWith({
      variableId: expect.any(String),
      parentId: "folder1",
      position: "last",
      data: {
        type: "variable",
        name: "Level",
        description: "",
        scope: "context",
        variableType: "number",
        default: 0,
        value: 0,
      },
    });
  });

  it("updates stored number variables with a zero default when omitted", async () => {
    const deps = createDeps();

    await handleVariableUpdated(deps, {
      _event: {
        detail: {
          itemId: "variable1",
          name: "Score",
          description: "",
          scope: "context",
          variableType: "number",
        },
      },
    });

    expect(deps.projectService.updateVariable).toHaveBeenCalledWith({
      variableId: "variable1",
      data: {
        name: "Score",
        description: "",
        scope: "context",
        default: 0,
        value: 0,
        tagIds: [],
      },
    });
  });

  it("removes every tag when the edit dialog has none", async () => {
    const deps = createDeps();

    await handleVariableUpdated(deps, {
      _event: {
        detail: {
          itemId: "variable1",
          name: "Score",
          description: "",
          tagIds: [],
          scope: "context",
          variableType: "number",
          default: 3,
        },
      },
    });

    expect(
      deps.projectService.updateVariable.mock.calls[0][0].data.tagIds,
    ).toEqual([]);
  });

  it("creates a computed variable without stored values", async () => {
    const deps = createDeps();
    const computed = {
      expr: {
        add: [{ var: "variables.variable1" }, 5],
      },
      examples: [
        {
          id: "example-1",
          name: "Score with bonus",
          input: { variables: { variable1: 10 } },
        },
      ],
    };

    await handleVariableCreated(deps, {
      _event: {
        detail: {
          groupId: "folder1",
          name: "Score with bonus",
          description: "",
          variableType: "number",
          computed,
        },
      },
    });

    expect(deps.projectService.createVariable).toHaveBeenCalledWith({
      variableId: expect.any(String),
      parentId: "folder1",
      position: "last",
      data: {
        type: "variable",
        name: "Score with bonus",
        description: "",
        variableType: "number",
        computed,
      },
    });
    const data = deps.projectService.createVariable.mock.calls[0][0].data;
    expect(data).not.toHaveProperty("default");
    expect(data).not.toHaveProperty("value");
    expect(data).not.toHaveProperty("scope");
    expect(deps.refs.groupview.closeDialog).toHaveBeenCalledOnce();
  });

  it("keeps the dialog open when engine validation rejects a formula", async () => {
    const deps = createDeps();

    await handleVariableCreated(deps, {
      _event: {
        detail: {
          groupId: "folder1",
          name: "Broken",
          description: "",
          variableType: "number",
          computed: {
            expr: { var: "variables.missing" },
          },
        },
      },
    });

    expect(deps.projectService.createVariable).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: "The computed formula is invalid. Review it and try again.",
      title: "Warning",
    });
    expect(deps.refs.groupview.closeDialog).not.toHaveBeenCalled();
    expect(deps.render).not.toHaveBeenCalled();
  });

  describe("deleting a variable that is used", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("starts finding where variables are used when the page mounts", () => {
      vi.stubGlobal("requestAnimationFrame", (callback) => callback());
      const deps = createDeps();
      deps.refs.fileExplorerKeyboardScope = { focus: vi.fn() };

      handleAfterMount(deps);

      expect(deps.projectService.prepareResourceUsage).toHaveBeenCalledOnce();
      expect(deps.refs.fileExplorerKeyboardScope.focus).toHaveBeenCalledOnce();
    });

    it("lists the computed variable that uses it instead of deleting it", async () => {
      const repositoryState = createRepositoryState();
      repositoryState.variables.items.computed1 = {
        id: "computed1",
        type: "variable",
        name: "Score label",
        variableType: "string",
        computed: { expr: { var: "variables.variable1" } },
      };
      const deps = createDeps({
        repositoryState,
        getResourceUsage: await createIndexedResourceUsage(repositoryState),
      });

      await handleVariableDelete(deps, {
        _event: { detail: { itemId: "variable1" } },
      });

      expect(deps.projectService.getResourceUsage).toHaveBeenCalledWith({
        resourceType: "variables",
        resourceId: "variable1",
      });
      await expect(
        deps.projectService.getResourceUsage.mock.results[0].value,
      ).resolves.toEqual({
        usages: [{ type: "variable", id: "computed1", name: "Score label" }],
        blocksDelete: true,
      });
      expect(deps.store.openBlockedDeleteDialog).toHaveBeenCalledWith({
        itemId: "variable1",
      });
      expect(deps.render).toHaveBeenCalled();
      expect(deps.projectService.deleteVariables).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    // Before the usage index, nothing checked the characters.
    it("does not delete a variable a character shows as its name", async () => {
      const repositoryState = createRepositoryState();
      repositoryState.characters = {
        tree: [{ id: "character1" }],
        items: {
          character1: {
            id: "character1",
            type: "character",
            name: "Character One",
            nameVariableId: "variable1",
          },
        },
      };
      const deps = createDeps({
        repositoryState,
        getResourceUsage: await createIndexedResourceUsage(repositoryState),
      });

      await handleVariableDelete(deps, {
        _event: { detail: { itemId: "variable1" } },
      });

      expect(deps.store.openBlockedDeleteDialog).toHaveBeenCalledWith({
        itemId: "variable1",
      });
      expect(deps.projectService.deleteVariables).not.toHaveBeenCalled();
    });

    // The table's Delete menu item and the mobile detail sheet use this
    // handler, so it must refuse what the explorer refuses.
    it("lists where it is used when deleted from the mobile detail sheet", async () => {
      const deps = createDeps({
        selectedItemId: "variable1",
        getResourceUsage: async () => ({
          usages: [{ type: "scene", id: "scene1", name: "Scene One" }],
          blocksDelete: true,
        }),
      });

      await handleMobileDetailDeleteClick(deps);

      expect(deps.store.openBlockedDeleteDialog).toHaveBeenCalledWith({
        itemId: "variable1",
      });
      expect(deps.projectService.deleteVariables).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("deletes a variable that nothing uses", async () => {
      const deps = createDeps();

      await handleVariableDelete(deps, {
        _event: { detail: { itemId: "variable1" } },
      });

      expect(deps.store.openBlockedDeleteDialog).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
      expect(deps.projectService.deleteVariables).toHaveBeenCalledWith({
        variableIds: ["variable1"],
      });
    });

    it("closes the list", () => {
      const deps = createDeps();

      handleBlockedDeleteDialogClose(deps);

      expect(deps.store.closeBlockedDeleteDialog).toHaveBeenCalledOnce();
      expect(deps.render).toHaveBeenCalledOnce();
    });
  });
});
