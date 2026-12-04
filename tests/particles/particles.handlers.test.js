import { produce } from "immer";
import { describe, expect, it, vi } from "vitest";
import * as particlesStore from "../../src/pages/particles/particles.store.js";
import {
  handleAfterMount,
  handleBeforeMount,
  handleAddFormAction,
  handleAddFormAddOptionClick,
  handleAddParticleClick,
  handleBlockedDeleteDialogClose,
  handleCreateTagFormAction,
  handleDataChanged,
  handleDetailHeaderClick,
  handleEditFormAction,
  handleFileExplorerAction,
  handleItemDelete,
  handleItemDuplicate,
  handleMobileDetailDeleteClick,
  handleMobileDetailDuplicateClick,
  handleMobileDetailOpenClick,
  handleParticleItemClick,
  handleParticleItemDoubleClick,
  handleParticleItemEdit,
  handleResourceViewBackgroundClick,
} from "../../src/pages/particles/particles.handlers.js";
import { createParticlePreset } from "../../src/pages/particles/support/particlePresets.js";
import { EN_I18N } from "../support/i18n.js";

const SCENE_USAGE = {
  type: "scene",
  id: "scene-1",
  name: "Scene One",
  lines: [],
};

const createParticle = () => {
  const rain = createParticlePreset({
    presetId: "rain",
    projectResolution: { width: 640, height: 360 },
  });
  return {
    id: "particle-1",
    type: "particle",
    name: "Particle One",
    description: "Rainfall.",
    tagIds: ["tag-1"],
    width: rain.width,
    height: rain.height,
    seed: rain.seed,
    modules: {
      ...rain.modules,
      appearance: { ...rain.modules.appearance, texture: "image-1" },
    },
    thumbnailFileId: "thumb-1",
    thumbnailSourceHash: "hash-1",
    preview: { background: { imageId: "image-1" } },
  };
};

// The page on its real store, with a project of one particle.
const createPage = async () => {
  let state = particlesStore.createInitialState();
  const store = new Proxy(
    {},
    {
      get: (_target, name) => (payload) => {
        if (name.startsWith("select")) {
          return particlesStore[name]({ state, i18n: EN_I18N }, payload);
        }
        let result;
        state = produce(state, (draft) => {
          result = particlesStore[name]({ state: draft }, payload);
        });
        return result;
      },
    },
  );
  const repositoryState = {
    project: { resolution: { width: 1280, height: 720 } },
    images: { items: {}, tree: [] },
    tags: {
      particles: {
        items: { "tag-1": { id: "tag-1", type: "tag", name: "Weather" } },
        tree: [{ id: "tag-1" }],
      },
    },
    particles: {
      items: {
        "folder-1": { id: "folder-1", type: "folder", name: "Folder One" },
        "particle-1": createParticle(),
      },
      tree: [{ id: "folder-1", children: [{ id: "particle-1" }] }],
    },
  };
  // The store keeps what it reads, frozen, so the project changes by
  // replacing its collections.
  const withItem = (collection, id, data) => ({
    items: { ...collection.items, [id]: { id, ...data } },
    tree: [...collection.tree, { id }],
  });
  const deps = {
    store,
    i18n: EN_I18N,
    render: vi.fn(),
    refs: {
      fileExplorer: { selectItem: vi.fn() },
      addForm: { getValues: vi.fn(() => ({ tagIds: [] })), setValues: vi.fn() },
      editForm: { reset: vi.fn(), setValues: vi.fn() },
    },
    appService: {
      getPayload: vi.fn(() => ({ p: "project-1" })),
      navigate: vi.fn(),
      showAlert: vi.fn(),
      showToast: vi.fn(),
    },
    projectService: {
      ensureRepository: vi.fn(async () => {}),
      getState: vi.fn(() => repositoryState),
      getRepositoryState: vi.fn(() => repositoryState),
      requestParticleThumbnails: vi.fn(async () => {}),
      prepareResourceUsage: vi.fn(async () => {}),
      // What the project's usage index answers: nothing uses the particle.
      getResourceUsage: vi.fn(async () => ({
        usages: [],
        blocksDelete: false,
      })),
      getResourceFolderUsage: vi.fn(async () => ({
        items: [],
        blocksDelete: false,
      })),
      createParticle: vi.fn(async ({ particleId, data }) => {
        repositoryState.particles = withItem(
          repositoryState.particles,
          particleId,
          data,
        );
        return { valid: true };
      }),
      updateParticle: vi.fn(async ({ particleId, data }) => {
        const { items, tree } = repositoryState.particles;
        repositoryState.particles = {
          items: { ...items, [particleId]: { ...items[particleId], ...data } },
          tree,
        };
        return { valid: true };
      }),
      createTag: vi.fn(async ({ scopeKey, tagId, data }) => {
        repositoryState.tags = {
          ...repositoryState.tags,
          [scopeKey]: withItem(repositoryState.tags[scopeKey], tagId, data),
        };
        return { valid: true };
      }),
    },
  };
  await handleDataChanged(deps);
  return {
    deps,
    state: () => state,
    view: () => particlesStore.selectViewData({ state, i18n: EN_I18N }),
    repositoryState,
  };
};

const editorCall = (particleId) => [
  "/project/particle-editor",
  { p: "project-1", pt: particleId },
];

describe("particles handlers", () => {
  it("has out-of-date thumbnails drawn in the background when it opens", async () => {
    // Opening also focuses the explorer on the next frame.
    vi.stubGlobal("requestAnimationFrame", vi.fn());
    const { deps } = await createPage();

    try {
      handleAfterMount(deps);
    } finally {
      vi.unstubAllGlobals();
    }

    expect(
      deps.projectService.requestParticleThumbnails,
    ).toHaveBeenCalledWith();
    // Finding where particles are used starts too, ahead of a delete.
    expect(deps.projectService.prepareResourceUsage).toHaveBeenCalledOnce();
  });

  it("shuts its preview's graphics down when it goes, unless the next page has started its own", async () => {
    const { deps } = await createPage();
    const unsubscribeProjectState = vi.fn();
    deps.projectService.subscribeProjectState = vi.fn(
      () => unsubscribeProjectState,
    );
    deps.graphicsService = { destroy: vi.fn(async () => {}) };

    const cleanup = handleBeforeMount(deps);
    cleanup();

    expect(unsubscribeProjectState).toHaveBeenCalledOnce();
    expect(deps.graphicsService.destroy).toHaveBeenCalledWith({
      onlyIfDetached: true,
    });
  });

  it("opens particles in the editor", async () => {
    const page = await createPage();
    const { deps } = page;
    deps.store.setSelectedItemId({ itemId: "particle-1" });

    handleParticleItemDoubleClick(deps, {
      _event: { detail: { itemId: "particle-1" } },
    });
    handleParticleItemEdit(deps, {
      _event: { detail: { itemId: "particle-1" } },
    });
    handleMobileDetailOpenClick(deps);
    await handleFileExplorerAction(deps, {
      _event: {
        detail: { itemId: "particle-1", item: { value: "edit-item" } },
      },
    });
    handleParticleItemDoubleClick(deps, {
      _event: { detail: { itemId: "folder-1", isFolder: true } },
    });

    expect(deps.appService.navigate.mock.calls).toEqual([
      editorCall("particle-1"),
      editorCall("particle-1"),
      editorCall("particle-1"),
      editorCall("particle-1"),
    ]);
  });

  it("adds a particle from a preset at the project's size and opens it", async () => {
    const page = await createPage();
    const { deps } = page;
    handleAddParticleClick(deps, { _event: { detail: { groupId: "_root" } } });
    expect(page.view().isAddDialogOpen).toBe(true);

    await handleAddFormAction(deps, {
      _event: {
        detail: {
          actionId: "submit",
          values: {
            name: " Particle Two ",
            description: "Sparkles.",
            tagIds: ["tag-1"],
            presetId: "sparkle",
          },
        },
      },
    });

    const sparkle = createParticlePreset({
      presetId: "sparkle",
      projectResolution: { width: 1280, height: 720 },
    });
    const [{ particleId, data, parentId, position }] =
      deps.projectService.createParticle.mock.calls[0];
    expect(data).toEqual({
      type: "particle",
      name: "Particle Two",
      description: "Sparkles.",
      tagIds: ["tag-1"],
      width: 1280,
      height: 720,
      seed: sparkle.seed,
      modules: sparkle.modules,
    });
    // The texture is picked in the editor.
    expect(data.modules.appearance.texture).toBeUndefined();
    expect([parentId, position]).toEqual([undefined, "last"]);
    expect(page.view().isAddDialogOpen).toBe(false);
    expect(deps.appService.navigate).toHaveBeenCalledWith(
      ...editorCall(particleId),
    );
  });

  it("starts the add form on Snow and asks for a name", async () => {
    const page = await createPage();
    const { deps } = page;

    expect(page.view().addFormDefaults).toEqual({
      name: "",
      description: "",
      tagIds: [],
      presetId: "snow",
    });
    await handleAddFormAction(deps, {
      _event: {
        detail: { actionId: "submit", values: { name: " ", presetId: "snow" } },
      },
    });

    expect(deps.projectService.createParticle).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: "Particle name is required.",
      title: "Warning",
    });
  });

  it("edits the name, description and tags from the detail header", async () => {
    const page = await createPage();
    const { deps } = page;
    deps.store.setSelectedItemId({ itemId: "particle-1" });

    handleDetailHeaderClick(deps);

    const values = {
      name: "Particle One",
      description: "Rainfall.",
      tagIds: ["tag-1"],
    };
    expect(page.view().isEditDialogOpen).toBe(true);
    expect(page.view().editDefaultValues).toEqual(values);
    expect(deps.refs.editForm.reset).toHaveBeenCalledOnce();
    expect(deps.refs.editForm.setValues).toHaveBeenCalledWith({ values });

    await handleEditFormAction(deps, {
      _event: {
        detail: {
          actionId: "submit",
          values: { name: "Rain", description: "", tagIds: [] },
        },
      },
    });

    expect(deps.projectService.updateParticle).toHaveBeenCalledWith({
      particleId: "particle-1",
      data: { name: "Rain", description: "", tagIds: [] },
    });
    expect(page.view().isEditDialogOpen).toBe(false);
  });

  it("duplicates a particle with its values, a numbered name, tags, thumbnail and its hash, and preview background, in its folder", async () => {
    const page = await createPage();
    const { deps } = page;
    const source = page.repositoryState.particles.items["particle-1"];

    await handleFileExplorerAction(deps, {
      _event: {
        detail: { itemId: "particle-1", item: { value: "duplicate-item" } },
      },
    });

    const [{ particleId, data, parentId, position, positionTargetId }] =
      deps.projectService.createParticle.mock.calls[0];
    expect(data).toEqual({
      type: "particle",
      name: "Particle One 2",
      description: "Rainfall.",
      tagIds: ["tag-1"],
      width: source.width,
      height: source.height,
      seed: source.seed,
      modules: source.modules,
      thumbnailFileId: "thumb-1",
      thumbnailSourceHash: "hash-1",
      preview: { background: { imageId: "image-1" } },
    });
    expect(data.modules).not.toBe(source.modules);
    expect(data.preview).not.toBe(source.preview);
    expect([parentId, position, positionTargetId]).toEqual([
      "folder-1",
      "after",
      "particle-1",
    ]);
    expect(page.view().selectedItemId).toBe(particleId);

    await handleMobileDetailDuplicateClick(deps);
    await handleItemDuplicate(deps, {
      _event: { detail: { itemId: "particle-1" } },
    });
    expect(deps.projectService.createParticle).toHaveBeenCalledTimes(3);
  });

  it("deletes a particle nothing uses", async () => {
    const page = await createPage();
    const { deps, repositoryState } = page;
    deps.projectService.deleteParticleIfUnused = vi.fn(
      async ({ particleId }) => {
        const { [particleId]: _deleted, ...items } =
          repositoryState.particles.items;
        repositoryState.particles = { items, tree: [{ id: "folder-1" }] };
        return {
          deleted: true,
          usage: { inProps: {}, isUsed: false, count: 0 },
        };
      },
    );

    await handleItemDelete(deps, {
      _event: { detail: { itemId: "particle-1" } },
    });

    expect(deps.projectService.getResourceUsage).toHaveBeenCalledWith({
      resourceType: "particles",
      resourceId: "particle-1",
    });
    // The usage index was asked already, so the delete does not read every
    // scene again.
    expect(deps.projectService.deleteParticleIfUnused).toHaveBeenCalledWith({
      particleId: "particle-1",
      checkTargets: [],
    });
    expect(
      particlesStore.selectParticleItemById(
        { state: page.state() },
        { itemId: "particle-1" },
      ),
    ).toBeUndefined();
    expect(page.view().blockedDeleteItemId).toBeUndefined();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
  });

  // A scene can show a particle as a visual, which the project model does
  // not check when the particle is deleted.
  it("lists where a particle is used instead of deleting it", async () => {
    const page = await createPage();
    const { deps } = page;
    deps.projectService.getResourceUsage = vi.fn(async () => ({
      usages: [SCENE_USAGE],
      blocksDelete: true,
    }));
    deps.projectService.deleteParticleIfUnused = vi.fn();

    await handleItemDelete(deps, {
      _event: { detail: { itemId: "particle-1" } },
    });

    expect(page.view()).toMatchObject({
      blockedDeleteItemId: "particle-1",
      blockedDeleteItemName: "Particle One",
    });
    expect(deps.projectService.deleteParticleIfUnused).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
    expect(
      particlesStore.selectParticleItemById(
        { state: page.state() },
        { itemId: "particle-1" },
      ),
    ).toMatchObject({ id: "particle-1" });
  });

  it("lists where a particle is used when deleted from the mobile detail sheet", async () => {
    const page = await createPage();
    const { deps } = page;
    deps.projectService.getResourceUsage = vi.fn(async () => ({
      usages: [SCENE_USAGE],
      blocksDelete: true,
    }));
    deps.projectService.deleteParticleIfUnused = vi.fn();
    deps.store.setSelectedItemId({ itemId: "particle-1" });

    await handleMobileDetailDeleteClick(deps);

    expect(page.view().blockedDeleteItemId).toBe("particle-1");
    expect(deps.projectService.deleteParticleIfUnused).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
  });

  it("lists where a particle is used when the file explorer deletes it", async () => {
    const page = await createPage();
    const { deps } = page;
    deps.projectService.getResourceUsage = vi.fn(async () => ({
      usages: [SCENE_USAGE],
      blocksDelete: true,
    }));
    deps.projectService.deleteParticles = vi.fn();

    await handleFileExplorerAction(deps, {
      _event: {
        detail: { itemId: "particle-1", item: { value: "delete-item" } },
      },
    });

    expect(deps.projectService.getResourceUsage).toHaveBeenCalledWith({
      resourceType: "particles",
      resourceId: "particle-1",
    });
    expect(page.view().blockedDeleteItemId).toBe("particle-1");
    expect(deps.projectService.deleteParticles).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
  });

  it("lists the used particles of a folder instead of deleting it", async () => {
    const page = await createPage();
    const { deps } = page;
    deps.projectService.getResourceFolderUsage = vi.fn(async () => ({
      items: [
        { id: "particle-1", name: "Particle One", usages: [SCENE_USAGE] },
      ],
      blocksDelete: true,
    }));
    deps.projectService.deleteParticles = vi.fn();

    await handleFileExplorerAction(deps, {
      _event: {
        detail: { itemId: "folder-1", item: { value: "delete-item" } },
      },
    });

    expect(deps.projectService.getResourceFolderUsage).toHaveBeenCalledWith({
      resourceType: "particles",
      folderId: "folder-1",
      characterId: undefined,
    });
    expect(page.view()).toMatchObject({
      blockedDeleteItemId: undefined,
      blockedDeleteFolderId: "folder-1",
      blockedDeleteFolderName: "Folder One",
    });
    expect(deps.projectService.deleteParticles).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
  });

  it("closes the list of where a particle is used", async () => {
    const page = await createPage();
    const { deps } = page;
    deps.store.openBlockedDeleteDialog({ itemId: "particle-1" });
    deps.render.mockClear();

    handleBlockedDeleteDialogClose(deps);

    expect(page.view().blockedDeleteItemId).toBeUndefined();
    expect(deps.render).toHaveBeenCalledOnce();
  });

  // Finding where the particle is used can read every scene, and the
  // particle stays listed meanwhile.
  it("ignores another delete of a particle while its delete runs", async () => {
    const page = await createPage();
    const { deps } = page;
    let finishCheck;
    deps.projectService.getResourceUsage = vi.fn(
      () =>
        new Promise((resolve) => {
          finishCheck = () =>
            resolve({ usages: [SCENE_USAGE], blocksDelete: true });
        }),
    );
    deps.projectService.deleteParticleIfUnused = vi.fn();
    const payload = { _event: { detail: { itemId: "particle-1" } } };

    const firstDelete = handleItemDelete(deps, payload);
    await handleItemDelete(deps, payload);
    finishCheck();
    await firstDelete;

    expect(deps.projectService.getResourceUsage).toHaveBeenCalledTimes(1);
    expect(page.view().blockedDeleteItemId).toBe("particle-1");

    // Once it has finished, the particle can be sent to delete again.
    deps.store.closeBlockedDeleteDialog();
    const nextDelete = handleItemDelete(deps, payload);
    finishCheck();
    await nextDelete;
    expect(deps.projectService.getResourceUsage).toHaveBeenCalledTimes(2);
    expect(deps.projectService.deleteParticleIfUnused).not.toHaveBeenCalled();
  });

  it("reports a delete the project refuses", async () => {
    const { deps } = await createPage();
    deps.projectService.deleteParticleIfUnused = vi.fn(async () => ({
      deleted: false,
      usage: { inProps: {}, isUsed: false, count: 0 },
      deleteResult: { valid: false, error: { message: "refused" } },
    }));
    deps.render.mockClear();

    await handleItemDelete(deps, {
      _event: { detail: { itemId: "particle-1" } },
    });

    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: expect.stringContaining("Failed to delete particle."),
      title: "Error",
    });
    expect(deps.render).toHaveBeenCalled();
  });

  it("puts a tag created from the add form into that form", async () => {
    const page = await createPage();
    const { deps } = page;
    handleAddParticleClick(deps, { _event: { detail: { groupId: "_root" } } });

    handleAddFormAddOptionClick(deps);
    expect(page.view().isCreateTagDialogOpen).toBe(true);
    await handleCreateTagFormAction(deps, {
      _event: { detail: { actionId: "submit", values: { name: "Night" } } },
    });

    const [{ tagId, scopeKey }] = deps.projectService.createTag.mock.calls[0];
    expect(scopeKey).toBe("particles");
    expect(deps.refs.addForm.setValues).toHaveBeenCalledWith({
      values: { tagIds: [tagId] },
    });
  });

  it("clears the selection from a resource background click", async () => {
    const page = await createPage();
    const { deps } = page;
    deps.store.setSelectedItemId({ itemId: "particle-1" });
    deps.refs.fileExplorer.clearSelection = vi.fn();

    handleResourceViewBackgroundClick(deps);

    expect(page.view().selectedItemId).toBeUndefined();
    expect(deps.refs.fileExplorer.clearSelection).toHaveBeenCalledOnce();
  });

  it("plays the selected particle on its preview background in the detail panel, but not once the page has gone", async () => {
    const page = await createPage();
    const { deps, repositoryState } = page;
    repositoryState.images = {
      items: {
        "image-1": {
          id: "image-1",
          type: "image",
          name: "Image One",
          fileId: "file-1",
          fileType: "image/png",
        },
        "image-2": {
          id: "image-2",
          type: "image",
          name: "Image Two",
          fileId: "file-2",
          fileType: "image/png",
        },
      },
      tree: [{ id: "image-1" }, { id: "image-2" }],
    };
    // The texture is image-1; the preview background is another image.
    repositoryState.particles.items["particle-1"].preview = {
      background: { imageId: "image-2" },
    };
    await handleDataChanged(deps);
    const canvas = { isConnected: true };
    deps.refs.detailCanvas = canvas;
    deps.projectService.getFileContent = vi.fn(async (fileId) => ({
      url: `blob:${fileId}`,
      type: "image/png",
    }));
    deps.graphicsService = {
      init: vi.fn(async () => {}),
      loadAssets: vi.fn(async () => {}),
      render: vi.fn(),
    };
    const select = () =>
      handleParticleItemClick(deps, {
        _event: { detail: { itemId: "particle-1" } },
      });

    await select();

    expect(deps.graphicsService.loadAssets).toHaveBeenCalledWith({
      "file-1": { url: "blob:file-1", type: "image/png" },
      "file-2": { url: "blob:file-2", type: "image/png" },
    });
    const [[renderState]] = deps.graphicsService.render.mock.calls;
    expect(renderState.elements.map(({ type }) => type)).toEqual([
      "sprite",
      "particles",
    ]);
    expect(renderState.elements[0]).toMatchObject({
      id: "particle-preview-bg",
      src: "file-2",
    });

    // A double click opens the editor while the texture loads. The editor
    // has the shared renderer by then, so the panel does not draw there.
    deps.store.setSelectedItemId({ itemId: undefined });
    deps.graphicsService.render.mockClear();
    deps.graphicsService.loadAssets.mockImplementation(async () => {
      canvas.isConnected = false;
    });

    await select();

    expect(deps.graphicsService.loadAssets).toHaveBeenCalledTimes(2);
    expect(deps.graphicsService.render).not.toHaveBeenCalled();
  });

  it("keeps the page usable and says so when the detail preview cannot draw the saved particle", async () => {
    const { deps } = await createPage();
    deps.refs.detailCanvas = { isConnected: true };
    deps.projectService.getFileContent = vi.fn(async (fileId) => ({
      url: `blob:${fileId}`,
      type: "image/png",
    }));
    const invalidData = new Error("Input Error: invalid particle data");
    deps.graphicsService = {
      init: vi.fn(async () => {}),
      loadAssets: vi.fn(async () => {}),
      render: vi.fn(),
    };
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const select = () =>
      handleParticleItemClick(deps, {
        _event: { detail: { itemId: "particle-1" } },
      });

    try {
      // The renderer can refuse the data at once or after it starts.
      deps.graphicsService.render.mockImplementationOnce(() => {
        throw invalidData;
      });
      await expect(select()).resolves.toBeUndefined();
      deps.store.setSelectedItemId({ itemId: undefined });
      deps.graphicsService.render.mockImplementationOnce(async () => {
        throw invalidData;
      });
      await expect(select()).resolves.toBeUndefined();
      expect(consoleError.mock.calls).toEqual([
        ["[particles] Failed to draw the detail preview", invalidData],
        ["[particles] Failed to draw the detail preview", invalidData],
      ]);
    } finally {
      consoleError.mockRestore();
    }

    expect(deps.appService.showToast.mock.calls).toEqual([
      [{ message: "Failed to draw the particle preview." }],
      [{ message: "Failed to draw the particle preview." }],
    ]);
  });
});
