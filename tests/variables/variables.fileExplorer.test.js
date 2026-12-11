import { describe, expect, it, vi } from "vitest";
import { handleFileExplorerAction } from "../../src/pages/variables/variables.handlers.js";
import * as storeModule from "../../src/pages/variables/variables.store.js";
import {
  buildResourceUsageIndex,
  selectResourceUsage,
} from "../../src/deps/services/shared/resourceUsage.js";
import { EN_I18N } from "../support/i18n.js";

const createRepositoryState = () => ({
  variables: {
    items: {
      folder: {
        id: "folder",
        type: "folder",
        name: "Internal",
      },
      score: {
        id: "score",
        type: "variable",
        name: "Score",
      },
      internalLabel: {
        id: "internalLabel",
        type: "variable",
        name: "Internal label",
        computed: { expr: { var: "variables.score" } },
      },
      externalLabel: {
        id: "externalLabel",
        type: "variable",
        name: "External label",
        computed: { expr: { var: "variables.score" } },
      },
    },
    tree: [
      {
        id: "folder",
        children: [{ id: "score" }, { id: "internalLabel" }],
      },
      { id: "externalLabel" },
    ],
  },
});

// The real page store holding the variables of `repositoryState`, with every
// selector and action spied on.
const createStore = (repositoryState) => {
  const state = storeModule.createInitialState();
  const store = Object.fromEntries(
    Object.entries(storeModule)
      .filter(([, value]) => typeof value === "function")
      .map(([name, fn]) => [
        name,
        vi.fn((payload) => fn({ state, i18n: EN_I18N }, payload)),
      ]),
  );
  store.setItems({ variablesData: repositoryState.variables });
  return store;
};

// The usage checks are answered from the usage index the project service
// builds, here from `repositoryState` alone (it has no scenes). A folder's
// usage is given as `folderUsage`.
const createDeps = async ({
  repositoryState = createRepositoryState(),
  folderUsage = { items: [], blocksDelete: false },
} = {}) => {
  const index = await buildResourceUsageIndex({
    repository: { getState: () => repositoryState },
    store: {},
  });

  return {
    i18n: EN_I18N,
    appService: {
      showAlert: vi.fn(),
      showToast: vi.fn(),
      reportError: vi.fn(),
    },
    projectService: {
      deleteVariables: vi.fn(async () => ({ valid: true })),
      ensureRepository: vi.fn(async () => {}),
      getRepositoryState: vi.fn(() => repositoryState),
      getState: vi.fn(() => repositoryState),
      getResourceUsage: vi.fn(async ({ resourceId }) =>
        selectResourceUsage({ index, resourceId }),
      ),
      getResourceFolderUsage: vi.fn(async () => folderUsage),
    },
    store: createStore(repositoryState),
    render: vi.fn(),
    refs: { fileexplorer: { selectItem: vi.fn() } },
  };
};

const deleteExplorerItem = (deps, itemId) =>
  handleFileExplorerAction(deps, {
    _event: {
      detail: {
        itemId,
        item: {
          value: "delete-item",
        },
      },
    },
  });

describe("variables file explorer", () => {
  it("lists the computed variables that use a variable instead of deleting it", async () => {
    const deps = await createDeps();

    await deleteExplorerItem(deps, "score");

    expect(deps.projectService.getResourceUsage).toHaveBeenCalledWith({
      resourceType: "variables",
      resourceId: "score",
    });
    await expect(
      deps.projectService.getResourceUsage.mock.results[0].value,
    ).resolves.toEqual({
      usages: [
        { type: "variable", id: "internalLabel", name: "Internal label" },
        { type: "variable", id: "externalLabel", name: "External label" },
      ],
      blocksDelete: true,
    });
    expect(deps.store.selectViewData()).toMatchObject({
      blockedDeleteItemId: "score",
      blockedDeleteItemName: "Score",
      blockedDeleteFolderId: undefined,
    });
    expect(deps.render).toHaveBeenCalled();
    expect(deps.projectService.deleteVariables).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
  });

  it("lists the used variables of a folder instead of deleting it", async () => {
    const deps = await createDeps({
      folderUsage: {
        items: [
          {
            id: "score",
            name: "Score",
            usages: [
              { type: "variable", id: "externalLabel", name: "External label" },
            ],
          },
        ],
        blocksDelete: true,
      },
    });

    await deleteExplorerItem(deps, "folder");

    expect(deps.projectService.getResourceFolderUsage).toHaveBeenCalledWith({
      resourceType: "variables",
      folderId: "folder",
      characterId: undefined,
    });
    expect(deps.store.selectViewData()).toMatchObject({
      blockedDeleteItemId: undefined,
      blockedDeleteFolderId: "folder",
      blockedDeleteFolderName: "Internal",
    });
    expect(deps.projectService.deleteVariables).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
  });

  // The project service leaves out the places inside the folder, which go
  // with it.
  it("deletes a folder that nothing outside it uses", async () => {
    const deps = await createDeps();

    await deleteExplorerItem(deps, "folder");

    expect(deps.store.openBlockedFolderDeleteDialog).not.toHaveBeenCalled();
    expect(deps.projectService.deleteVariables).toHaveBeenCalledWith({
      variableIds: ["folder"],
    });
    expect(deps.store.setItems).toHaveBeenCalledTimes(2);
  });
});
