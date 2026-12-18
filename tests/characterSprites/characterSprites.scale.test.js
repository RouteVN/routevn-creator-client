import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EN_I18N } from "../support/i18n.js";
import { initialProjectData } from "../../src/deps/services/shared/projectRepository.js";
import { applyCommandToRepositoryStateWithCreatorModel } from "../../src/internal/creatorModelAdapter.js";
import * as characterSpritesStore from "../../src/pages/characterSprites/characterSprites.store.js";
import {
  handleBeforeMount,
  handleEditFormAction,
  handleEditScaleValueChange,
  handleSpriteItemEdit,
} from "../../src/pages/characterSprites/characterSprites.handlers.js";

const createFile = (id) => ({
  id,
  type: "image",
  mimeType: "image/png",
  size: 1024,
  sha256: `${id}-sha256`,
});

const BODY_SPRITE = {
  id: "body",
  type: "image",
  name: "Body",
  fileId: "body-file",
  width: 1240,
  height: 1920,
};

// A sprite next to a spritesheet sprite is saved by the client's own sprite
// rules instead of the creator model's.
const WALK_SPRITESHEET = {
  id: "walk",
  type: "spritesheet",
  name: "Walk Cycle",
  fileId: "sheet-file",
  sheetWidth: 512,
  sheetHeight: 128,
  frameCount: 4,
  width: 128,
  height: 128,
  jsonData: {},
  animations: {},
};

// The page's real store, bound to one state the way the framework binds it.
const createStore = () => {
  const state = characterSpritesStore.createInitialState();
  const store = {};
  for (const [name, action] of Object.entries(characterSpritesStore)) {
    if (typeof action === "function" && name !== "createInitialState") {
      store[name] = (payload) => action({ state, i18n: EN_I18N }, payload);
    }
  }
  store.setCharacterId({ characterId: "hero" });
  return store;
};

// A project service that saves a sprite update the way the project
// repository does.
const createProjectService = (sprites) => {
  let repositoryState = structuredClone(initialProjectData);
  repositoryState.files = {
    items: {
      "body-file": createFile("body-file"),
      "sheet-file": createFile("sheet-file"),
    },
    tree: [{ id: "body-file" }, { id: "sheet-file" }],
  };
  repositoryState.characters = {
    items: {
      hero: {
        id: "hero",
        type: "character",
        name: "Hero",
        sprites: {
          items: Object.fromEntries(
            sprites.map((sprite) => [sprite.id, structuredClone(sprite)]),
          ),
          tree: sprites.map(({ id }) => ({ id })),
        },
      },
    },
    tree: [{ id: "hero" }],
  };
  const listeners = new Set();

  return {
    getRepositoryState: () => repositoryState,
    subscribeProjectState: (listener, { emitCurrent } = {}) => {
      listeners.add(listener);
      if (emitCurrent) {
        listener({ repositoryState });
      }
      return () => listeners.delete(listener);
    },
    updateCharacterSpriteItem: vi.fn(
      async ({ characterId, spriteId, data }) => {
        const result = applyCommandToRepositoryStateWithCreatorModel({
          repositoryState,
          command: {
            type: "character.sprite.update",
            payload: { characterId, spriteId, data },
          },
        });
        if (result.valid) {
          repositoryState = result.repositoryState;
          listeners.forEach((listener) => listener({ repositoryState }));
        }
        return result;
      },
    ),
  };
};

const mountPage = (sprites) => {
  const deps = {
    i18n: EN_I18N,
    store: createStore(),
    projectService: createProjectService(sprites),
    appService: { showAlert: vi.fn(), showToast: vi.fn() },
    refs: {},
    render: vi.fn(),
  };
  const cleanup = handleBeforeMount(deps);
  return { deps, cleanup };
};

const openEditDialog = (deps) => {
  handleSpriteItemEdit(deps, { _event: { detail: { itemId: "body" } } });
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
        values: { name: "Body", description: "", tagIds: [], ...values },
      },
    },
  });

const savedBody = (deps) =>
  deps.projectService.getRepositoryState().characters.items.hero.sprites.items
    .body;

const detailValue = (deps, label) =>
  deps.store
    .selectViewData()
    .detailFields.find((field) => field.label === label)?.value;

describe.each([
  ["a character with image sprites only", [BODY_SPRITE]],
  [
    "a character that also has a spritesheet sprite",
    [BODY_SPRITE, WALK_SPRITESHEET],
  ],
])("image sprite scale in the edit dialog, for %s", (_label, sprites) => {
  let mounted;

  beforeEach(() => {
    vi.stubGlobal("requestAnimationFrame", (callback) => callback());
    mounted = mountPage(sprites);
  });

  afterEach(() => {
    mounted.cleanup();
    vi.unstubAllGlobals();
  });

  it("shows the Scale field after the image, at the sprite's scale, with the sprite and canvas its preview draws", () => {
    const viewData = openEditDialog(mounted.deps);

    const fields = viewData.editForm.fields;
    expect(fields.map((field) => field.name ?? field.slot).slice(-2)).toEqual([
      "image-slot",
      "scale-slot",
    ]);
    expect(fields.at(-1)).toMatchObject({ type: "slot", label: "Scale" });
    expect(viewData.editScale).toBe(1);
    expect(viewData.editScaleImage).toEqual({
      fileId: "body-file",
      width: 1240,
      height: 1920,
    });
    expect(viewData.projectResolution).toMatchObject({
      width: 1920,
      height: 1080,
    });
  });

  it("saves the field's scale to both sides, shows it in the detail panel and in the next dialog", async () => {
    const { deps } = mounted;
    openEditDialog(deps);

    setScale(deps, 0.5);
    await submit(deps);

    expect(deps.appService.showAlert).not.toHaveBeenCalled();
    expect(deps.appService.showToast).not.toHaveBeenCalled();
    expect(savedBody(deps)).toMatchObject({ scaleX: 0.5, scaleY: 0.5 });
    expect(detailValue(deps, "Scale")).toBe("0.5");
    expect(openEditDialog(deps).editScale).toBe(0.5);
  });

  it("clears the saved scale when it is set back to 1", async () => {
    const { deps } = mounted;
    openEditDialog(deps);
    setScale(deps, 0.5);
    await submit(deps);

    openEditDialog(deps);
    setScale(deps, 1);
    await submit(deps);

    expect(savedBody(deps)).not.toHaveProperty("scaleX");
    expect(savedBody(deps)).not.toHaveProperty("scaleY");
    expect(detailValue(deps, "Scale")).toBe("1");
  });

  it("sends no scale for a rename that leaves it alone", async () => {
    const { deps } = mounted;
    openEditDialog(deps);

    await submit(deps, { name: "Body Two" });

    const [{ data }] =
      deps.projectService.updateCharacterSpriteItem.mock.calls[0];
    expect(data).not.toHaveProperty("scaleX");
    expect(data).not.toHaveProperty("scaleY");
    expect(data.name).toBe("Body Two");
  });
});
