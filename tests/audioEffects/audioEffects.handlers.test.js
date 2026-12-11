import { produce } from "immer";
import { describe, expect, it, vi } from "vitest";
import * as audioEffectsStore from "../../src/pages/audioEffects/audioEffects.store.js";
import {
  handleAddFormAction,
  handleAfterMount,
  handleAudioEffectItemDoubleClick,
  handleAudioEffectItemEdit,
  handleBlockedDeleteDialogClose,
  handleDataChanged,
  handleDetailHeaderClick,
  handleEditFormAction,
  handleFileExplorerAction,
  handleItemDelete,
  handleMobileDetailDeleteClick,
} from "../../src/pages/audioEffects/audioEffects.handlers.js";
import { EN_I18N } from "../support/i18n.js";

const CONTROL_USAGE = {
  type: "control",
  id: "control-1",
  name: "Control One",
};

// The page on its real store, with a project of one audio effect in a
// folder. `usage` and `folderUsage` are what the project's usage index
// answers.
const createPage = async ({ usage, folderUsage } = {}) => {
  let state = audioEffectsStore.createInitialState();
  const store = new Proxy(
    {},
    {
      get: (_target, name) => (payload) => {
        if (name.startsWith("select")) {
          return audioEffectsStore[name]({ state, i18n: EN_I18N }, payload);
        }
        let result;
        state = produce(state, (draft) => {
          result = audioEffectsStore[name]({ state: draft }, payload);
        });
        return result;
      },
    },
  );
  const repositoryState = {
    audioEffects: {
      items: {
        "folder-1": { id: "folder-1", type: "folder", name: "Folder One" },
        "effect-1": {
          id: "effect-1",
          type: "audioEffect",
          name: "Effect One",
          audioEffect: { type: "update", tween: {} },
        },
      },
      tree: [{ id: "folder-1", children: [{ id: "effect-1" }] }],
    },
  };
  const deps = {
    store,
    i18n: EN_I18N,
    render: vi.fn(),
    refs: { fileExplorer: { selectItem: vi.fn() } },
    appService: { showAlert: vi.fn(), showToast: vi.fn() },
    projectService: {
      ensureRepository: vi.fn(async () => {}),
      getState: vi.fn(() => repositoryState),
      getRepositoryState: vi.fn(() => repositoryState),
      getResourceUsage: vi.fn(async () => usage),
      getResourceFolderUsage: vi.fn(async () => folderUsage),
      deleteAudioEffects: vi.fn(async ({ audioEffectIds }) => {
        const items = { ...repositoryState.audioEffects.items };
        for (const audioEffectId of audioEffectIds) {
          delete items[audioEffectId];
        }
        repositoryState.audioEffects = { items, tree: [{ id: "folder-1" }] };
        return { valid: true };
      }),
    },
  };
  await handleDataChanged(deps);
  return {
    deps,
    state: () => state,
    view: () => audioEffectsStore.selectViewData({ state, i18n: EN_I18N }),
  };
};

describe("audioEffects.handlers", () => {
  it("starts finding where audio effects are used when the page opens", () => {
    // Opening also focuses the explorer on the next frame.
    vi.stubGlobal("requestAnimationFrame", vi.fn());
    const deps = {
      projectService: { prepareResourceUsage: vi.fn(async () => {}) },
      refs: {},
      store: {},
    };

    try {
      handleAfterMount(deps);
    } finally {
      vi.unstubAllGlobals();
    }

    expect(deps.projectService.prepareResourceUsage).toHaveBeenCalledOnce();
  });

  it.each([
    [
      "transition",
      {
        type: "transition",
        prev: {
          volume: {
            keyframes: [{ value: 0, duration: 1000, easing: "easeInOutSine" }],
          },
        },
        next: {
          volume: {
            initialValue: 0,
            keyframes: [
              { value: 100, duration: 1000, easing: "easeInOutSine" },
            ],
          },
        },
      },
    ],
    [
      "update",
      {
        type: "update",
        tween: {
          volume: {
            keyframes: [{ value: 100, duration: 300, easing: "easeInOutSine" }],
          },
        },
      },
    ],
  ])(
    "creates a valid %s effect and keeps it selected",
    async (type, effect) => {
      const repositoryState = {
        audioEffects: { items: {}, tree: [] },
      };
      let selectedItemId;
      const deps = {
        i18n: EN_I18N,
        appService: {
          getPayload: vi.fn(() => ({ p: "project-1", stale: "keep" })),
          navigate: vi.fn(),
          showAlert: vi.fn(),
        },
        projectService: {
          createAudioEffect: vi.fn(async ({ audioEffectId, data }) => {
            repositoryState.audioEffects.items[audioEffectId] = {
              id: audioEffectId,
              ...data,
            };
            repositoryState.audioEffects.tree.push({ id: audioEffectId });
            return { valid: true };
          }),
          getRepositoryState: vi.fn(() => repositoryState),
        },
        store: {
          selectTargetGroupId: vi.fn(() => "folder-1"),
          closeAddDialog: vi.fn(),
          setItems: vi.fn(),
          setSelectedFolderId: vi.fn(),
          setSelectedItemId: vi.fn(({ itemId }) => {
            selectedItemId = itemId;
          }),
          setTagsData: vi.fn(),
          selectSelectedItemId: vi.fn(() => selectedItemId),
          selectAudioEffectItemById: vi.fn(
            ({ itemId }) => repositoryState.audioEffects.items[itemId],
          ),
        },
        refs: { fileExplorer: { selectItem: vi.fn() } },
        render: vi.fn(),
      };

      await handleAddFormAction(deps, {
        _event: {
          detail: {
            actionId: "submit",
            values: {
              name: " Effect One ",
              description: "Description",
              tagIds: ["smooth"],
              dialogType: type,
            },
          },
        },
      });

      expect(deps.projectService.createAudioEffect).toHaveBeenCalledWith({
        audioEffectId: expect.any(String),
        parentId: "folder-1",
        position: "last",
        data: {
          type: "audioEffect",
          name: "Effect One",
          description: "Description",
          tagIds: ["smooth"],
          audioEffect: effect,
        },
      });
      const audioEffectId =
        deps.projectService.createAudioEffect.mock.calls[0][0].audioEffectId;
      expect(deps.appService.navigate).not.toHaveBeenCalled();
      expect(deps.store.closeAddDialog).toHaveBeenCalledOnce();
      expect(deps.store.setSelectedItemId).toHaveBeenCalledWith({
        itemId: audioEffectId,
      });
      expect(deps.refs.fileExplorer.selectItem).toHaveBeenCalledWith({
        itemId: audioEffectId,
      });
    },
  );

  it("does not open the editor when a folder is double-clicked", () => {
    const deps = {
      appService: { navigate: vi.fn() },
    };
    handleAudioEffectItemDoubleClick(deps, {
      _event: {
        detail: { itemId: "folder-1", isFolder: true },
      },
    });
    expect(deps.appService.navigate).not.toHaveBeenCalled();
  });

  it("routes catalog Open actions to the dedicated editor", async () => {
    const deps = {
      appService: {
        getPayload: vi.fn(() => ({ p: "project-1" })),
        navigate: vi.fn(),
      },
      store: {},
    };

    handleAudioEffectItemEdit(deps, {
      _event: { detail: { itemId: "effect-1" } },
    });
    await handleFileExplorerAction(deps, {
      _event: {
        detail: {
          itemId: "effect-1",
          item: { value: "edit-item" },
        },
      },
    });

    expect(deps.appService.navigate).toHaveBeenCalledTimes(2);
    expect(deps.appService.navigate).toHaveBeenNthCalledWith(
      1,
      "/project/audio-effects-editor",
      {
        p: "project-1",
        aef: "effect-1",
      },
    );
    expect(deps.appService.navigate).toHaveBeenNthCalledWith(
      2,
      "/project/audio-effects-editor",
      {
        p: "project-1",
        aef: "effect-1",
      },
    );
    expect(deps.appService.navigate).toHaveBeenNthCalledWith(
      2,
      "/project/audio-effects-editor",
      {
        p: "project-1",
        aef: "effect-1",
      },
    );
  });

  it("opens and saves audio-effect metadata from the detail header", async () => {
    const item = {
      id: "effect-1",
      type: "audioEffect",
      name: "Old Name",
      description: "Old description",
      tagIds: ["smooth"],
      audioEffect: {
        type: "update",
        tween: {
          volume: {
            keyframes: [{ value: 50, duration: 300, easing: "linear" }],
          },
        },
      },
    };
    const editForm = { reset: vi.fn(), setValues: vi.fn() };
    const deps = {
      i18n: EN_I18N,
      appService: { showAlert: vi.fn(), showToast: vi.fn() },
      projectService: {
        updateAudioEffect: vi.fn(async ({ data }) => {
          Object.assign(item, data);
          return { valid: true };
        }),
        getRepositoryState: vi.fn(() => ({
          audioEffects: {
            items: { "effect-1": item },
            tree: [{ id: "effect-1" }],
          },
        })),
      },
      store: {
        selectSelectedItemId: vi.fn(() => "effect-1"),
        selectAudioEffectItemById: vi.fn(() => item),
        setSelectedItemId: vi.fn(),
        openEditDialog: vi.fn(),
        selectEditItemId: vi.fn(() => "effect-1"),
        closeEditDialog: vi.fn(),
        setItems: vi.fn(),
        setSelectedFolderId: vi.fn(),
        setTagsData: vi.fn(),
      },
      refs: {
        editForm,
        fileExplorer: { selectItem: vi.fn() },
      },
      render: vi.fn(),
    };

    handleDetailHeaderClick(deps);

    const editValues = {
      name: "Old Name",
      description: "Old description",
      tagIds: ["smooth"],
    };
    expect(deps.store.openEditDialog).toHaveBeenCalledWith({
      itemId: "effect-1",
      defaultValues: editValues,
    });
    expect(editForm.reset).toHaveBeenCalledOnce();
    expect(editForm.setValues).toHaveBeenCalledWith({ values: editValues });

    await handleEditFormAction(deps, {
      _event: {
        detail: {
          actionId: "submit",
          values: {
            name: " New Name ",
            description: "New description",
            tagIds: ["smooth", "volume"],
          },
        },
      },
    });

    expect(deps.projectService.updateAudioEffect).toHaveBeenCalledWith({
      audioEffectId: "effect-1",
      data: {
        name: "New Name",
        description: "New description",
        tagIds: ["smooth", "volume"],
      },
    });
    expect(deps.store.closeEditDialog).toHaveBeenCalledOnce();
  });

  describe("deleting an audio effect that is used", () => {
    it("lists where it is used instead of deleting it", async () => {
      const { deps, view } = await createPage({
        usage: { usages: [CONTROL_USAGE], blocksDelete: true },
      });

      await handleItemDelete(deps, {
        _event: { detail: { itemId: "effect-1" } },
      });

      expect(deps.projectService.getResourceUsage).toHaveBeenCalledWith({
        resourceType: "audioEffects",
        resourceId: "effect-1",
      });
      expect(view()).toMatchObject({
        blockedDeleteItemId: "effect-1",
        blockedDeleteItemName: "Effect One",
      });
      expect(deps.projectService.deleteAudioEffects).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("lists where it is used when deleted from the mobile detail sheet", async () => {
      const { deps, view } = await createPage({
        usage: { usages: [CONTROL_USAGE], blocksDelete: true },
      });
      deps.store.setSelectedItemId({ itemId: "effect-1" });

      await handleMobileDetailDeleteClick(deps);

      expect(view().blockedDeleteItemId).toBe("effect-1");
      expect(deps.projectService.deleteAudioEffects).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("deletes an audio effect nothing uses", async () => {
      const page = await createPage({
        usage: { usages: [], blocksDelete: false },
      });
      const { deps } = page;

      await handleItemDelete(deps, {
        _event: { detail: { itemId: "effect-1" } },
      });

      expect(deps.projectService.deleteAudioEffects).toHaveBeenCalledWith({
        audioEffectIds: ["effect-1"],
      });
      expect(page.view().blockedDeleteItemId).toBeUndefined();
      expect(
        audioEffectsStore.selectAudioEffectItemById(
          { state: page.state() },
          { itemId: "effect-1" },
        ),
      ).toBeUndefined();
    });

    it("lists where it is used when the file explorer deletes it", async () => {
      const { deps, view } = await createPage({
        usage: { usages: [CONTROL_USAGE], blocksDelete: true },
      });

      await handleFileExplorerAction(deps, {
        _event: {
          detail: { itemId: "effect-1", item: { value: "delete-item" } },
        },
      });

      expect(view().blockedDeleteItemId).toBe("effect-1");
      expect(deps.projectService.deleteAudioEffects).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("lists the used audio effects of a folder instead of deleting it", async () => {
      const { deps, view } = await createPage({
        folderUsage: {
          items: [
            { id: "effect-1", name: "Effect One", usages: [CONTROL_USAGE] },
          ],
          blocksDelete: true,
        },
      });

      await handleFileExplorerAction(deps, {
        _event: {
          detail: { itemId: "folder-1", item: { value: "delete-item" } },
        },
      });

      expect(deps.projectService.getResourceFolderUsage).toHaveBeenCalledWith({
        resourceType: "audioEffects",
        folderId: "folder-1",
        characterId: undefined,
      });
      expect(view()).toMatchObject({
        blockedDeleteItemId: undefined,
        blockedDeleteFolderId: "folder-1",
        blockedDeleteFolderName: "Folder One",
      });
      expect(deps.projectService.deleteAudioEffects).not.toHaveBeenCalled();
      expect(deps.appService.showAlert).not.toHaveBeenCalled();
    });

    it("closes the list", async () => {
      const { deps, view } = await createPage({
        usage: { usages: [CONTROL_USAGE], blocksDelete: true },
      });
      await handleItemDelete(deps, {
        _event: { detail: { itemId: "effect-1" } },
      });
      deps.render.mockClear();

      handleBlockedDeleteDialogClose(deps);

      expect(view().blockedDeleteItemId).toBeUndefined();
      expect(deps.render).toHaveBeenCalledOnce();
    });
  });
});
