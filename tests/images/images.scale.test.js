import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EN_I18N, FR_I18N } from "../support/i18n.js";
import { initialProjectData } from "../../src/deps/services/shared/projectRepository.js";
import { applyCommandToRepositoryStateWithCreatorModel } from "../../src/internal/creatorModelAdapter.js";
import * as imagesStore from "../../src/pages/images/images.store.js";
import {
  handleDataChanged,
  handleEditFormAction,
  handleEditScaleValueChange,
  handleImageItemEdit,
} from "../../src/pages/images/images.handlers.js";
import { renderViewYaml } from "../support/renderView.js";

// The page's real store, bound to one state the way the framework binds it.
const createStore = (i18n) => {
  const state = imagesStore.createInitialState();
  const store = {};
  for (const [name, action] of Object.entries(imagesStore)) {
    if (typeof action === "function" && name !== "createInitialState") {
      store[name] = (payload) => action({ state, i18n }, payload);
    }
  }
  return store;
};

// A project service that saves an image update the way the project
// repository does, through the creator model.
const createProjectService = (image) => {
  let repositoryState = structuredClone(initialProjectData);
  repositoryState.files = {
    items: {
      "figure-file": {
        id: "figure-file",
        type: "image",
        mimeType: "image/png",
        size: 1024,
        sha256: "figure-file-sha256",
      },
    },
    tree: [{ id: "figure-file" }],
  };
  repositoryState.images = {
    items: {
      figure: {
        id: "figure",
        type: "image",
        name: "Figure",
        fileId: "figure-file",
        width: 1240,
        height: 1920,
        ...image,
      },
    },
    tree: [{ id: "figure" }],
  };

  return {
    getRepositoryState: () => repositoryState,
    updateImage: vi.fn(async ({ imageId, data }) => {
      const result = applyCommandToRepositoryStateWithCreatorModel({
        repositoryState,
        command: { type: "image.update", payload: { imageId, data } },
      });
      if (result.valid) {
        repositoryState = result.repositoryState;
      }
      return result;
    }),
  };
};

const createDeps = ({ image, i18n = EN_I18N } = {}) => {
  const deps = {
    i18n,
    store: createStore(i18n),
    projectService: createProjectService(image),
    appService: { showAlert: vi.fn(), showToast: vi.fn() },
    refs: {},
    render: vi.fn(),
  };
  return deps;
};

const openEditDialog = async (deps) => {
  await handleDataChanged(deps);
  handleImageItemEdit(deps, { _event: { detail: { itemId: "figure" } } });
  return deps.store.selectViewData();
};

// The Scale field reports a scale once it is submitted in its preview.
const setScale = (deps, value) =>
  handleEditScaleValueChange(deps, { _event: { detail: { value } } });

const submit = (deps, values) =>
  handleEditFormAction(deps, {
    _event: {
      detail: {
        actionId: "submit",
        values: { name: "Figure", description: "", tagIds: [], ...values },
      },
    },
  });

const detailValue = (deps, label) =>
  deps.store
    .selectViewData()
    .detailFields.find((field) => field.label === label)?.value;

describe("image scale in the edit dialog", () => {
  // Closing the dialog focuses the explorer on the next frame.
  beforeEach(() => {
    vi.stubGlobal("requestAnimationFrame", (callback) => callback());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows the Scale field after the image, at the image's scale, with the image and canvas its preview draws", async () => {
    const deps = createDeps();

    const viewData = await openEditDialog(deps);

    const fields = viewData.editForm.fields;
    expect(fields.map((field) => field.name ?? field.slot).slice(-2)).toEqual([
      "image-slot",
      "scale-slot",
    ]);
    expect(fields.at(-1)).toEqual({
      type: "slot",
      slot: "scale-slot",
      label: "Scale",
    });
    expect(viewData.editScale).toBe(1);
    expect(viewData.editScaleImage).toEqual({
      fileId: "figure-file",
      width: 1240,
      height: 1920,
    });
    expect(viewData.projectResolution).toMatchObject({
      width: 1920,
      height: 1080,
    });

    const html = renderViewYaml("src/pages/images/images.view.yaml", viewData);
    const scaleSlot = html.slice(html.indexOf('slot="scale-slot"'));
    expect(scaleSlot).toContain("<rvn-image-scale-field");
    expect(scaleSlot).toContain('id="editScaleField"');
    expect(scaleSlot).toContain('label="Scale"');
  });

  it("starts at the image's saved scale", async () => {
    const deps = createDeps({ image: { scaleX: 0.5, scaleY: 0.5 } });

    const viewData = await openEditDialog(deps);

    expect(viewData.editScale).toBe(0.5);
    expect(viewData.editDefaultValues).not.toHaveProperty("scale");
  });

  it("saves the field's scale to both sides and shows it in the detail panel", async () => {
    const deps = createDeps();
    await openEditDialog(deps);
    expect(detailValue(deps, "Scale")).toBe("1");

    setScale(deps, 0.5);
    expect(deps.store.selectViewData().editScale).toBe(0.5);
    expect(deps.render).toHaveBeenCalled();
    await submit(deps);

    expect(deps.projectService.updateImage).toHaveBeenCalledWith(
      expect.objectContaining({
        imageId: "figure",
        data: expect.objectContaining({ scaleX: 0.5, scaleY: 0.5 }),
      }),
    );
    expect(
      deps.projectService.getRepositoryState().images.items.figure,
    ).toMatchObject({
      scaleX: 0.5,
      scaleY: 0.5,
    });
    expect(deps.store.selectViewData().isEditDialogOpen).toBe(false);
    expect(detailValue(deps, "Scale")).toBe("0.5");
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
  });

  it("writes the detail panel's scale as the locale does", async () => {
    const deps = createDeps({
      image: { scaleX: 1.25, scaleY: 1.25 },
      i18n: FR_I18N,
    });
    await openEditDialog(deps);

    expect(detailValue(deps, FR_I18N.resourcePages.scaleLabel)).toBe("1,25");
  });

  it("clears a saved scale set back to 1, and sends nothing for a scale left alone", async () => {
    const deps = createDeps({ image: { scaleX: 0.5, scaleY: 0.5 } });
    await openEditDialog(deps);

    setScale(deps, 1);
    await submit(deps);

    const [{ data }] = deps.projectService.updateImage.mock.calls[0];
    expect(data).toMatchObject({ scaleX: null, scaleY: null });
    const figure = deps.projectService.getRepositoryState().images.items.figure;
    expect(figure).not.toHaveProperty("scaleX");
    expect(figure).not.toHaveProperty("scaleY");
    expect(detailValue(deps, "Scale")).toBe("1");

    // A rename that leaves the scale alone sends no scale at all.
    await openEditDialog(deps);
    await submit(deps, { name: "Figure Two" });

    const [{ data: renameData }] =
      deps.projectService.updateImage.mock.calls[1];
    expect(renameData).not.toHaveProperty("scaleX");
    expect(renameData).not.toHaveProperty("scaleY");
    expect(renameData.name).toBe("Figure Two");
  });

  it("keeps sides scaled apart until the scale is changed, then gives both the new one", async () => {
    const deps = createDeps({ image: { scaleX: 0.5, scaleY: 0.25 } });
    const viewData = await openEditDialog(deps);
    expect(viewData.editScale).toBe(0.5);
    expect(detailValue(deps, "Scale")).toBe("0.5 × 0.25");

    await submit(deps, { name: "Figure Two" });

    const [{ data: renameData }] =
      deps.projectService.updateImage.mock.calls[0];
    expect(renameData).not.toHaveProperty("scaleX");
    expect(renameData).not.toHaveProperty("scaleY");
    expect(
      deps.projectService.getRepositoryState().images.items.figure,
    ).toMatchObject({ scaleX: 0.5, scaleY: 0.25 });

    await openEditDialog(deps);
    setScale(deps, 2);
    await submit(deps);

    const [{ data }] = deps.projectService.updateImage.mock.calls[1];
    expect(data).toMatchObject({ scaleX: 2, scaleY: 2 });
    expect(detailValue(deps, "Scale")).toBe("2");
  });

  it("previews a file replaced in the dialog at that file's size", async () => {
    const deps = createDeps();
    await openEditDialog(deps);

    deps.store.setEditUpload({
      uploadResult: {
        fileId: "new-file",
        dimensions: { width: 300, height: 200 },
      },
      previewFileId: "new-file-thumbnail",
    });

    expect(deps.store.selectViewData().editScaleImage).toEqual({
      fileId: "new-file",
      width: 300,
      height: 200,
    });
  });

  it("starts the next dialog at the saved scale after one closed without saving", async () => {
    const deps = createDeps({ image: { scaleX: 0.5, scaleY: 0.5 } });
    await openEditDialog(deps);
    setScale(deps, 2);
    deps.store.closeEditDialog();

    const viewData = await openEditDialog(deps);

    expect(viewData.editScale).toBe(0.5);
    expect(deps.projectService.updateImage).not.toHaveBeenCalled();
  });
});
