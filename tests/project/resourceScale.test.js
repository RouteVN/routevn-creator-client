// @vitest-environment jsdom
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import createRouteEngine from "route-engine-js";
import { initialProjectData } from "../../src/deps/services/shared/projectRepository.js";
import { applyCommandToRepositoryStateWithCreatorModel } from "../../src/internal/creatorModelAdapter.js";
import { toLayoutVisualItem } from "../../src/internal/project/layout.js";
import { constructProjectData } from "../../src/internal/project/projection.js";

let parseElements;

beforeAll(async () => {
  // The graphics bundle also imports audio workers; parsing uses no workers.
  vi.stubGlobal("Worker", class {});
  const { containerPlugin, rectPlugin, spritePlugin } = await import(
    "route-graphics"
  );
  const parserPlugins = [containerPlugin, rectPlugin, spritePlugin];
  parseElements = (elements) =>
    elements.map((state) =>
      parserPlugins
        .find((plugin) => plugin.type === state.type)
        .parse({ state, parserPlugins }),
    );
});

afterAll(() => {
  vi.unstubAllGlobals();
});

const createTreeCollection = (items = {}) => ({
  items,
  tree: Object.keys(items).map((id) => ({ id })),
});

const createFile = (id) => ({
  id,
  type: "image",
  mimeType: "image/png",
  size: 1024,
  sha256: `${id}-sha256`,
});

const findSprite = (elements, src) => {
  for (const element of elements ?? []) {
    if (element.type === "sprite" && element.src === src) {
      return element;
    }
    const child = findSprite(element.children, src);
    if (child) {
      return child;
    }
  }
};

// A project with a background image, a figure image and a character sprite,
// each made at twice the size it shows at.
const createRepositoryState = () => {
  const state = structuredClone(initialProjectData);
  state.files = createTreeCollection({
    "forest-file": createFile("forest-file"),
    "figure-file": createFile("figure-file"),
    "hero-body-file": createFile("hero-body-file"),
  });
  state.images = createTreeCollection({
    forest: {
      id: "forest",
      type: "image",
      name: "Forest",
      fileId: "forest-file",
      width: 3840,
      height: 2160,
    },
    figure: {
      id: "figure",
      type: "image",
      name: "Figure",
      fileId: "figure-file",
      width: 1240,
      height: 1920,
    },
  });
  state.characters = createTreeCollection({
    hero: {
      id: "hero",
      type: "character",
      name: "Hero",
      sprites: createTreeCollection({
        "hero-body": {
          id: "hero-body",
          type: "image",
          name: "Body",
          fileId: "hero-body-file",
          width: 1240,
          height: 1920,
        },
      }),
    },
  });
  return state;
};

// The updates the image and sprite edit dialogs send, applied the way the
// project repository applies them.
const applyCommand = (repositoryState, command) => {
  const result = applyCommandToRepositoryStateWithCreatorModel({
    repositoryState,
    command,
  });
  expect(result.error).toBeUndefined();
  return result.repositoryState;
};

const updateImage = (state, imageId, data) =>
  applyCommand(state, {
    type: "image.update",
    payload: { imageId, data },
  });

const updateSprite = (state, data) =>
  applyCommand(state, {
    type: "character.sprite.update",
    payload: { characterId: "hero", spriteId: "hero-body", data },
  });

const CENTER_TRANSFORM = {
  id: "center",
  type: "transform",
  x: 960,
  y: 1080,
  anchorX: 0.5,
  anchorY: 1,
  scaleX: 1,
  scaleY: 1,
  rotation: 0,
};

// Builds the line's render state the way the scene editor does: a background,
// the character and a visual of the figure, saved as the visual panel saves
// it, through the project data, Route Engine and Route Graphics' parsers.
const renderLine = (repositoryState) => {
  const state = structuredClone(repositoryState);
  state.transforms = createTreeCollection({ center: CENTER_TRANSFORM });
  const visual = toLayoutVisualItem(
    { id: "figure-visual", resourceId: "figure", transformId: "center" },
    {
      images: state.images.items,
      transforms: state.transforms.items,
    },
  );
  state.story = { initialSceneId: "scene-1" };
  state.scenes = createTreeCollection({
    "scene-1": {
      id: "scene-1",
      type: "scene",
      name: "Scene 1",
      sections: createTreeCollection({
        "section-1": {
          id: "section-1",
          name: "Section 1",
          lines: createTreeCollection({
            "line-1": {
              id: "line-1",
              actions: {
                background: { resourceId: "forest" },
                character: {
                  items: [
                    {
                      id: "hero",
                      transformId: "center",
                      sprites: [{ id: "body", resourceId: "hero-body" }],
                    },
                  ],
                },
                visual: { items: [visual] },
              },
            },
          }),
        },
      }),
    },
  });

  const projectData = constructProjectData(state);
  const engine = createRouteEngine({ handlePendingEffects() {} });
  engine.init({ initialState: { global: {}, projectData } });
  const elements = parseElements(engine.selectRenderState().elements);
  const sizeOf = (src) => {
    const { width, height } = findSprite(elements, src);
    return { width, height };
  };
  return {
    background: sizeOf("forest-file"),
    sprite: sizeOf("hero-body-file"),
    visual: sizeOf("figure-file"),
  };
};

describe("an image and a character sprite scaled in their edit dialogs", () => {
  it("draw at their file size before a scale is set", () => {
    expect(renderLine(createRepositoryState())).toEqual({
      background: { width: 3840, height: 2160 },
      sprite: { width: 1240, height: 1920 },
      visual: { width: 1240, height: 1920 },
    });
  });

  it("draw at their file size times their scale as a background, a character sprite and a new visual", () => {
    let state = createRepositoryState();
    state = updateImage(state, "forest", { scaleX: 0.5, scaleY: 0.5 });
    state = updateImage(state, "figure", { scaleX: 0.5, scaleY: 0.5 });
    state = updateSprite(state, { scaleX: 0.25, scaleY: 0.5 });

    expect(state.images.items.forest).toMatchObject({
      scaleX: 0.5,
      scaleY: 0.5,
    });
    expect(
      state.characters.items.hero.sprites.items["hero-body"],
    ).toMatchObject({ scaleX: 0.25, scaleY: 0.5 });
    expect(renderLine(state)).toEqual({
      background: { width: 1920, height: 1080 },
      sprite: { width: 310, height: 960 },
      visual: { width: 620, height: 960 },
    });
  });

  it("go back to their file size on an axis whose scale is cleared", () => {
    let state = createRepositoryState();
    state = updateImage(state, "forest", { scaleX: 0.5, scaleY: 0.5 });
    state = updateSprite(state, { scaleX: 0.25, scaleY: 0.5 });

    state = updateImage(state, "forest", { scaleX: null });
    state = updateSprite(state, { scaleX: null, scaleY: null });

    expect(state.images.items.forest).not.toHaveProperty("scaleX");
    expect(state.images.items.forest.scaleY).toBe(0.5);
    expect(
      state.characters.items.hero.sprites.items["hero-body"],
    ).not.toHaveProperty("scaleX");
    const { background, sprite } = renderLine(state);
    expect(background).toEqual({ width: 3840, height: 1080 });
    expect(sprite).toEqual({ width: 1240, height: 1920 });
  });
});
