import { describe, expect, it, vi } from "vitest";
import { initialProjectData } from "../../src/deps/services/shared/projectRepository.js";
import {
  buildResourceUsageIndex,
  selectFolderResourceIds,
  selectResourceUsage,
} from "../../src/deps/services/shared/resourceUsage.js";
import { scenePartitionFor } from "../../src/deps/services/shared/collab/partitions.js";
import {
  projectRepositoryStateToDomainState,
  recursivelyCheckResource,
} from "../../src/internal/project/projection.js";

const SCENE_VIEW_VERSION = "2";

const createCollection = (items = []) => ({
  items: Object.fromEntries(items.map((item) => [item.id, item])),
  tree: items.map((item) => ({ id: item.id })),
});

const createSection = ({ id, name, lines = [] }) => ({
  id,
  type: "section",
  name,
  lines: createCollection(lines),
});

const createScene = ({ id, name, sections = [] }) => ({
  id,
  type: "scene",
  name,
  sections: createCollection(sections),
});

const createImage = (id, name) => ({
  id,
  type: "image",
  name,
  fileId: `file-${id}`,
  width: 64,
  height: 64,
});

const backgroundLine = (id, imageId) => ({
  id,
  actions: {
    background: { resourceId: imageId, resourceType: "image" },
  },
});

const dialogueLine = (id) => ({
  id,
  actions: {
    dialogue: { content: [{ text: "Hello" }] },
  },
});

// Every scene with its lines, as the project is once all scenes are loaded.
const createFullState = () => {
  const state = structuredClone(initialProjectData);
  state.images = createCollection([
    createImage("image-bg", "Classroom"),
    createImage("image-button", "Button"),
    createImage("image-mask", "Wipe mask"),
    createImage("image-flake", "Flake"),
    createImage("image-spark", "Spark"),
    createImage("image-free", "Unused"),
  ]);
  state.layouts = createCollection([
    {
      id: "layout-menu",
      type: "layout",
      name: "Main menu",
      layoutType: "general",
      elements: createCollection([
        {
          id: "element-1",
          type: "sprite",
          name: "Start",
          imageId: "image-button",
          hoverImageId: "image-button",
        },
      ]),
    },
  ]);
  state.controls = createCollection([
    {
      id: "control-skip",
      type: "control",
      name: "Skip",
      elements: createCollection([
        { id: "element-2", type: "sprite", imageId: "image-button" },
      ]),
    },
  ]);
  state.animations = createCollection([
    {
      id: "animation-wipe",
      type: "animation",
      name: "Wipe left",
      animation: {
        type: "transition",
        mask: {
          kind: "single",
          imageId: "image-mask",
          channel: "red",
          softness: 0.1,
          progressDuration: 900,
          progressEasing: "linear",
        },
      },
    },
  ]);
  state.particles = createCollection([
    {
      id: "particle-snow",
      type: "particle",
      name: "Snowfall",
      width: 1920,
      height: 1080,
      modules: { appearance: { texture: "image-flake" } },
    },
    {
      id: "particle-sparks",
      type: "particle",
      name: "Sparks",
      width: 1920,
      height: 1080,
      modules: { appearance: { texture: "image-spark" } },
    },
  ]);
  state.scenes = createCollection([
    createScene({
      id: "scene-opening",
      name: "Opening",
      sections: [
        createSection({
          id: "section-1",
          name: "Section 1",
          lines: [
            backgroundLine("line-1", "image-bg"),
            dialogueLine("line-2"),
            backgroundLine("line-3", "image-bg"),
          ],
        }),
        createSection({
          id: "section-2",
          name: "Section 2",
          lines: [
            {
              id: "line-4",
              actions: {
                visual: {
                  items: [
                    {
                      id: "visual-1",
                      resourceId: "particle-snow",
                      resourceType: "particle",
                    },
                  ],
                },
              },
            },
          ],
        }),
      ],
    }),
    createScene({
      id: "scene-rooftop",
      name: "School rooftop",
      sections: [
        createSection({
          id: "section-3",
          name: "Section 1",
          lines: [
            dialogueLine("line-5"),
            {
              id: "line-6",
              actions: {
                visual: {
                  items: [
                    {
                      id: "visual-2",
                      resourceId: "image-button",
                      resourceType: "image",
                    },
                  ],
                },
              },
            },
          ],
        }),
      ],
    }),
    createScene({
      id: "scene-ending",
      name: "Ending",
      sections: [
        createSection({
          id: "section-4",
          name: "Section 1",
          lines: [backgroundLine("line-7", "image-bg")],
        }),
      ],
    }),
  ]);

  return state;
};

const stripLines = (state, keepSceneId) => {
  const stripped = structuredClone(state);
  for (const scene of Object.values(stripped.scenes.items)) {
    if (scene.id === keepSceneId) {
      continue;
    }
    for (const section of Object.values(scene.sections.items)) {
      section.lines = { items: {}, tree: [] };
    }
  }
  return stripped;
};

// The repository as the Images page finds it: "School rooftop" is the open
// scene, "Opening" has a stored snapshot, and "Ending" has none.
const createRepositoryFixture = () => {
  const fullState = createFullState();
  const repositoryState = stripLines(fullState, "scene-rooftop");
  const repository = {
    getState: () => structuredClone(repositoryState),
    getContextState: vi.fn(async ({ sceneIds }) => {
      const state = structuredClone(repositoryState);
      for (const sceneId of sceneIds) {
        state.scenes.items[sceneId] = structuredClone(
          fullState.scenes.items[sceneId],
        );
      }
      return state;
    }),
  };
  const store = {
    loadMaterializedViewCheckpoints: vi.fn(async ({ partitions }) =>
      partitions
        .filter((partition) => partition === scenePartitionFor("scene-opening"))
        .map((partition) => ({
          partition,
          viewVersion: SCENE_VIEW_VERSION,
          value: {
            scenes: {
              items: {
                "scene-opening": structuredClone(
                  fullState.scenes.items["scene-opening"],
                ),
              },
            },
          },
        })),
    ),
  };

  return { fullState, repository, store };
};

describe("buildResourceUsageIndex", () => {
  it("lists the lines of every scene that uses an image", async () => {
    const { repository, store } = createRepositoryFixture();

    const index = await buildResourceUsageIndex({ repository, store });

    expect(selectResourceUsage({ index, resourceId: "image-bg" })).toEqual({
      blocksDelete: true,
      usages: [
        {
          type: "scene",
          id: "scene-opening",
          name: "Opening",
          lines: [
            {
              sectionId: "section-1",
              sectionName: "Section 1",
              lineId: "line-1",
              lineNumber: 1,
              actionTypes: ["background"],
            },
            {
              sectionId: "section-1",
              sectionName: "Section 1",
              lineId: "line-3",
              lineNumber: 3,
              actionTypes: ["background"],
            },
          ],
        },
        {
          type: "scene",
          id: "scene-ending",
          name: "Ending",
          lines: [
            {
              sectionId: "section-4",
              sectionName: "Section 1",
              lineId: "line-7",
              lineNumber: 1,
              actionTypes: ["background"],
            },
          ],
        },
      ],
    });
  });

  it("reads the open scene from the repository, stored snapshots in one query, and the rest through the repository", async () => {
    const { repository, store } = createRepositoryFixture();

    await buildResourceUsageIndex({ repository, store });

    expect(store.loadMaterializedViewCheckpoints).toHaveBeenCalledTimes(1);
    expect(store.loadMaterializedViewCheckpoints).toHaveBeenCalledWith({
      viewName: "project_repository_scene_state",
      partitions: [
        scenePartitionFor("scene-opening"),
        scenePartitionFor("scene-ending"),
      ],
    });
    expect(repository.getContextState).toHaveBeenCalledTimes(1);
    expect(repository.getContextState).toHaveBeenCalledWith({
      sceneIds: ["scene-ending"],
    });
  });

  it("lists scenes, layouts and controls, in that order", async () => {
    const { repository, store } = createRepositoryFixture();

    const index = await buildResourceUsageIndex({ repository, store });

    expect(selectResourceUsage({ index, resourceId: "image-button" })).toEqual({
      blocksDelete: true,
      usages: [
        {
          type: "scene",
          id: "scene-rooftop",
          name: "School rooftop",
          lines: [
            {
              sectionId: "section-3",
              sectionName: "Section 1",
              lineId: "line-6",
              lineNumber: 2,
              actionTypes: ["visual"],
            },
          ],
        },
        { type: "layout", id: "layout-menu", name: "Main menu" },
        { type: "control", id: "control-skip", name: "Skip" },
      ],
    });
  });

  it("lists an animation that uses the image as a transition mask", async () => {
    const { repository, store } = createRepositoryFixture();

    const index = await buildResourceUsageIndex({ repository, store });

    expect(selectResourceUsage({ index, resourceId: "image-mask" })).toEqual({
      blocksDelete: true,
      usages: [{ type: "animation", id: "animation-wipe", name: "Wipe left" }],
    });
  });

  it("lets an image be deleted when only a particle nothing shows uses it", async () => {
    const { repository, store } = createRepositoryFixture();

    const index = await buildResourceUsageIndex({ repository, store });

    expect(selectResourceUsage({ index, resourceId: "image-flake" })).toEqual({
      blocksDelete: true,
      usages: [
        {
          type: "particle",
          id: "particle-snow",
          name: "Snowfall",
          isShown: true,
        },
      ],
    });
    expect(selectResourceUsage({ index, resourceId: "image-spark" })).toEqual({
      blocksDelete: false,
      usages: [
        {
          type: "particle",
          id: "particle-sparks",
          name: "Sparks",
          isShown: false,
        },
      ],
    });
  });

  it("lists a line once when two of its actions use the image", async () => {
    const { fullState, repository, store } = createRepositoryFixture();
    const line =
      fullState.scenes.items["scene-rooftop"].sections.items["section-3"].lines
        .items["line-6"];
    line.actions.background = {
      resourceId: "image-button",
      resourceType: "image",
    };
    repository.getState = () => structuredClone(fullState);

    const index = await buildResourceUsageIndex({ repository, store });

    expect(
      selectResourceUsage({ index, resourceId: "image-button" }).usages[0]
        .lines,
    ).toEqual([
      {
        sectionId: "section-3",
        sectionName: "Section 1",
        lineId: "line-6",
        lineNumber: 2,
        actionTypes: ["visual", "background"],
      },
    ]);
  });

  it("keeps the images the index was built from", async () => {
    const { repository, store } = createRepositoryFixture();

    const index = await buildResourceUsageIndex({ repository, store });

    expect(index.collections.images.items["image-bg"]).toMatchObject({
      name: "Classroom",
      fileId: "file-image-bg",
    });
    expect(index.collections.images.tree).toHaveLength(6);
  });

  it("loads the scenes that have no stored snapshot in batches", async () => {
    const state = structuredClone(initialProjectData);
    state.images = createCollection([createImage("image-bg", "Classroom")]);
    const fullScenes = Array.from({ length: 45 }, (_, sceneIndex) =>
      createScene({
        id: `scene-${sceneIndex}`,
        name: `Scene ${sceneIndex}`,
        sections: [
          createSection({
            id: `section-${sceneIndex}`,
            name: "Section 1",
            lines: [backgroundLine(`line-${sceneIndex}`, "image-bg")],
          }),
        ],
      }),
    );
    const fullState = structuredClone(state);
    fullState.scenes = createCollection(fullScenes);
    const repositoryState = stripLines(fullState);
    const repository = {
      getState: () => structuredClone(repositoryState),
      getContextState: vi.fn(async ({ sceneIds }) => {
        const loadedState = structuredClone(repositoryState);
        for (const sceneId of sceneIds) {
          loadedState.scenes.items[sceneId] = structuredClone(
            fullState.scenes.items[sceneId],
          );
        }
        return loadedState;
      }),
    };
    const store = { loadMaterializedViewCheckpoints: vi.fn(async () => []) };

    const index = await buildResourceUsageIndex({ repository, store });

    expect(
      repository.getContextState.mock.calls.map(
        ([{ sceneIds }]) => sceneIds.length,
      ),
    ).toEqual([20, 20, 5]);
    expect(
      selectResourceUsage({ index, resourceId: "image-bg" }).usages.map(
        (usage) => usage.id,
      ),
    ).toEqual(fullScenes.map((scene) => scene.id));
  });

  it("finds no usage for an image nothing uses", async () => {
    const { repository, store } = createRepositoryFixture();

    const index = await buildResourceUsageIndex({ repository, store });

    expect(selectResourceUsage({ index, resourceId: "image-free" })).toEqual({
      blocksDelete: false,
      usages: [],
    });
  });

  it("ignores a stored snapshot of another view version", async () => {
    const { repository, store } = createRepositoryFixture();
    store.loadMaterializedViewCheckpoints.mockImplementation(
      async ({ partitions }) =>
        partitions.map((partition) => ({
          partition,
          viewVersion: "1",
          value: { scenes: { items: {} } },
        })),
    );

    const index = await buildResourceUsageIndex({ repository, store });

    expect(repository.getContextState).toHaveBeenCalledWith({
      sceneIds: ["scene-opening", "scene-ending"],
    });
    expect(
      selectResourceUsage({ index, resourceId: "image-bg" }).usages.map(
        (usage) => usage.id,
      ),
    ).toEqual(["scene-opening", "scene-ending"]);
  });

  it("returns usages that can be changed without changing the index", async () => {
    const { repository, store } = createRepositoryFixture();
    const index = await buildResourceUsageIndex({ repository, store });

    selectResourceUsage({
      index,
      resourceId: "image-bg",
    }).usages[0].lines.length = 0;

    expect(
      selectResourceUsage({ index, resourceId: "image-bg" }).usages[0].lines,
    ).toHaveLength(2);
  });

  // The Images page decides whether an image can be deleted from this index,
  // so it has to agree with the check the other resource pages delete with.
  it("blocks a delete exactly when recursivelyCheckResource finds the image in use", async () => {
    const { fullState, repository, store } = createRepositoryFixture();
    const index = await buildResourceUsageIndex({ repository, store });
    const domainState = projectRepositoryStateToDomainState({
      repositoryState: fullState,
      projectId: "project-1",
    });

    const imageIds = Object.keys(fullState.images.items);
    const expected = Object.fromEntries(
      imageIds.map((imageId) => [
        imageId,
        recursivelyCheckResource({
          state: domainState,
          itemId: imageId,
          checkTargets: ["scenes", "layouts", "controls", "animations"],
        }).isUsed,
      ]),
    );
    const actual = Object.fromEntries(
      imageIds.map((imageId) => [
        imageId,
        selectResourceUsage({ index, resourceId: imageId }).blocksDelete,
      ]),
    );

    expect(actual).toEqual(expected);
    expect(expected).toEqual({
      "image-bg": true,
      "image-button": true,
      "image-mask": true,
      "image-flake": true,
      "image-spark": false,
      "image-free": false,
    });
  });
});

describe("selectFolderResourceIds", () => {
  const images = {
    items: {
      "folder-1": { id: "folder-1", type: "folder", name: "Folder One" },
      "image-1": { id: "image-1", type: "image", name: "Image One" },
      "folder-2": { id: "folder-2", type: "folder", name: "Folder Two" },
      "image-2": { id: "image-2", type: "image", name: "Image Two" },
      "image-3": { id: "image-3", type: "image", name: "Image Three" },
      "folder-3": { id: "folder-3", type: "folder", name: "Folder Three" },
      "image-4": { id: "image-4", type: "image", name: "Image Four" },
    },
    tree: [
      {
        id: "folder-1",
        children: [
          { id: "image-1" },
          { id: "folder-2", children: [{ id: "image-2" }] },
          { id: "image-3" },
        ],
      },
      { id: "folder-3" },
      { id: "image-4" },
    ],
  };

  it("lists the images in a folder and in the folders inside it, in tree order", () => {
    expect(
      selectFolderResourceIds({ collection: images, folderId: "folder-1" }),
    ).toEqual(["image-1", "image-2", "image-3"]);
  });

  it("lists the images of a folder inside another folder", () => {
    expect(
      selectFolderResourceIds({ collection: images, folderId: "folder-2" }),
    ).toEqual(["image-2"]);
  });

  it("lists nothing for an empty folder or a folder that is not there", () => {
    expect(
      selectFolderResourceIds({ collection: images, folderId: "folder-3" }),
    ).toEqual([]);
    expect(
      selectFolderResourceIds({ collection: images, folderId: "folder-9" }),
    ).toEqual([]);
  });
});

// A project where every kind of resource is used somewhere. Every scene's
// lines are in the repository state, as they are for the open scene.
const createAllResourcesRepository = () => {
  const state = structuredClone(initialProjectData);
  state.sounds = createCollection([
    { id: "sound-theme", type: "sound", name: "Theme" },
    { id: "sound-click", type: "sound", name: "Click" },
    { id: "sound-free", type: "sound", name: "Unused" },
  ]);
  state.colors = createCollection([
    { id: "color-ink", type: "color", name: "Ink", hex: "#000000" },
  ]);
  state.fonts = createCollection([
    { id: "font-serif", type: "font", name: "Serif" },
  ]);
  state.textStyles = createCollection([
    {
      id: "style-body",
      type: "textStyle",
      name: "Body",
      colorId: "color-ink",
      fontId: "font-serif",
    },
  ]);
  state.variables = createCollection([
    { id: "variable-score", type: "variable", name: "Score" },
    { id: "variable-name", type: "variable", name: "Player name" },
    {
      id: "variable-total",
      type: "variable",
      name: "Total",
      computed: { expr: { var: "variables.variable-score" } },
    },
  ]);
  state.characters = createCollection([
    {
      id: "character-hero",
      type: "character",
      name: "Hero",
      nameVariableId: "variable-name",
      sprites: createCollection([
        { id: "sprite-smile", type: "image", name: "Smile", fileId: "f-1" },
      ]),
    },
    {
      id: "character-guide",
      type: "character",
      name: "Guide",
      sprites: createCollection([]),
    },
  ]);
  state.layouts = createCollection([
    {
      id: "layout-menu",
      type: "layout",
      name: "Main menu",
      layoutType: "general",
      elements: createCollection([
        {
          id: "element-1",
          type: "text",
          textStyleId: "style-body",
          clickSoundId: "sound-click",
        },
        {
          id: "element-2",
          type: "fragment",
          fragmentLayoutId: "layout-footer",
        },
        { id: "element-3", type: "fragment", fragmentLayoutId: "layout-menu" },
      ]),
    },
    {
      id: "layout-footer",
      type: "layout",
      name: "Footer",
      layoutType: "general",
      elements: createCollection([]),
    },
  ]);
  state.controls = createCollection([
    {
      id: "control-skip",
      type: "control",
      name: "Skip",
      elements: createCollection([
        { id: "element-4", type: "sprite", resourceId: "sprite-smile" },
      ]),
    },
  ]);
  state.scenes = createCollection([
    createScene({
      id: "scene-opening",
      name: "Opening",
      sections: [
        createSection({
          id: "section-1",
          name: "Section 1",
          lines: [
            { id: "line-1", actions: { bgm: { resourceId: "sound-theme" } } },
            {
              id: "line-2",
              actions: {
                character: {
                  items: [
                    {
                      id: "character-hero",
                      sprites: [{ id: "body", resourceId: "sprite-smile" }],
                    },
                    { id: "character-guide" },
                  ],
                },
              },
            },
            {
              id: "line-3",
              actions: {
                updateVariable: {
                  operations: [{ variableId: "variable-score", op: "add" }],
                },
              },
            },
          ],
        }),
      ],
    }),
  ]);

  const repository = {
    getState: () => structuredClone(state),
    getContextState: vi.fn(),
  };
  const store = { loadMaterializedViewCheckpoints: vi.fn(async () => []) };

  return { repository, store };
};

const lineAt = (lineNumber, actionTypes) => ({
  sectionId: "section-1",
  sectionName: "Section 1",
  lineId: `line-${lineNumber}`,
  lineNumber,
  actionTypes,
});

describe("buildResourceUsageIndex for other resources", () => {
  const buildIndex = () => {
    const { repository, store } = createAllResourcesRepository();
    return buildResourceUsageIndex({ repository, store });
  };

  it("lists the lines, layouts and controls that use a sound", async () => {
    const index = await buildIndex();

    expect(selectResourceUsage({ index, resourceId: "sound-theme" })).toEqual({
      blocksDelete: true,
      usages: [
        {
          type: "scene",
          id: "scene-opening",
          name: "Opening",
          lines: [lineAt(1, ["bgm"])],
        },
      ],
    });
    expect(selectResourceUsage({ index, resourceId: "sound-click" })).toEqual({
      blocksDelete: true,
      usages: [{ type: "layout", id: "layout-menu", name: "Main menu" }],
    });
    expect(selectResourceUsage({ index, resourceId: "sound-free" })).toEqual({
      blocksDelete: false,
      usages: [],
    });
  });

  it("lists the text styles that use a color or a font, and the layouts that use a text style", async () => {
    const index = await buildIndex();
    const textStyleUsage = [
      { type: "textStyle", id: "style-body", name: "Body" },
    ];

    expect(selectResourceUsage({ index, resourceId: "color-ink" })).toEqual({
      blocksDelete: true,
      usages: textStyleUsage,
    });
    expect(selectResourceUsage({ index, resourceId: "font-serif" })).toEqual({
      blocksDelete: true,
      usages: textStyleUsage,
    });
    expect(selectResourceUsage({ index, resourceId: "style-body" })).toEqual({
      blocksDelete: true,
      usages: [{ type: "layout", id: "layout-menu", name: "Main menu" }],
    });
  });

  it("lists the lines, layouts and controls that use a color directly", async () => {
    const state = structuredClone(initialProjectData);
    state.colors = createCollection([
      { id: "color-paper", type: "color", name: "Paper", hex: "#ffffff" },
    ]);
    state.layouts = createCollection([
      {
        id: "layout-card",
        type: "layout",
        name: "Card",
        layoutType: "general",
        elements: createCollection([
          { id: "element-1", type: "rect", colorId: "color-paper" },
        ]),
      },
    ]);
    state.controls = createCollection([
      {
        id: "control-panel",
        type: "control",
        name: "Panel",
        elements: createCollection([
          { id: "element-2", type: "rect", colorId: "color-paper" },
        ]),
      },
    ]);
    state.scenes = createCollection([
      createScene({
        id: "scene-opening",
        name: "Opening",
        sections: [
          createSection({
            id: "section-1",
            name: "Section 1",
            lines: [
              dialogueLine("line-1"),
              {
                id: "line-2",
                actions: { background: { colorId: "color-paper" } },
              },
            ],
          }),
        ],
      }),
    ]);
    const repository = {
      getState: () => structuredClone(state),
      getContextState: vi.fn(),
    };
    const store = { loadMaterializedViewCheckpoints: vi.fn(async () => []) };

    const index = await buildResourceUsageIndex({ repository, store });

    expect(selectResourceUsage({ index, resourceId: "color-paper" })).toEqual({
      blocksDelete: true,
      usages: [
        {
          type: "scene",
          id: "scene-opening",
          name: "Opening",
          lines: [lineAt(2, ["background"])],
        },
        { type: "layout", id: "layout-card", name: "Card" },
        { type: "control", id: "control-panel", name: "Panel" },
      ],
    });
  });

  it("lists the computed variables and characters that use a variable", async () => {
    const index = await buildIndex();

    expect(
      selectResourceUsage({ index, resourceId: "variable-score" }),
    ).toEqual({
      blocksDelete: true,
      usages: [
        {
          type: "scene",
          id: "scene-opening",
          name: "Opening",
          lines: [lineAt(3, ["updateVariable"])],
        },
        { type: "variable", id: "variable-total", name: "Total" },
      ],
    });
    expect(selectResourceUsage({ index, resourceId: "variable-name" })).toEqual(
      {
        blocksDelete: true,
        usages: [{ type: "character", id: "character-hero", name: "Hero" }],
      },
    );
  });

  it("lists the places that use a sprite under the sprite and its character", async () => {
    const index = await buildIndex();
    const spritePlaces = [
      {
        type: "scene",
        id: "scene-opening",
        name: "Opening",
        lines: [lineAt(2, ["character"])],
      },
      { type: "control", id: "control-skip", name: "Skip" },
    ];

    expect(selectResourceUsage({ index, resourceId: "sprite-smile" })).toEqual({
      blocksDelete: true,
      usages: spritePlaces,
    });
    expect(
      selectResourceUsage({ index, resourceId: "character-hero" }),
    ).toEqual({ blocksDelete: true, usages: spritePlaces });
  });

  it("lists a character a line shows without a sprite", async () => {
    const index = await buildIndex();

    expect(
      selectResourceUsage({ index, resourceId: "character-guide" }).usages,
    ).toEqual([
      {
        type: "scene",
        id: "scene-opening",
        name: "Opening",
        lines: [lineAt(2, ["character"])],
      },
    ]);
  });

  it("lists a layout that holds another as a fragment, but not one that holds itself", async () => {
    const index = await buildIndex();

    expect(selectResourceUsage({ index, resourceId: "layout-footer" })).toEqual(
      {
        blocksDelete: true,
        usages: [{ type: "layout", id: "layout-menu", name: "Main menu" }],
      },
    );
    expect(selectResourceUsage({ index, resourceId: "layout-menu" })).toEqual({
      blocksDelete: false,
      usages: [],
    });
  });

  it("keeps every collection it was built from", async () => {
    const index = await buildIndex();

    expect(Object.keys(index.collections)).toEqual([
      "images",
      "sounds",
      "videos",
      "characters",
      "transforms",
      "animations",
      "audioEffects",
      "particles",
      "spritesheets",
      "colors",
      "fonts",
      "textStyles",
      "layouts",
      "variables",
      "controls",
    ]);
    expect(index.collections.sounds.items["sound-theme"].name).toBe("Theme");
  });
});

describe("selectResourceUsage for particles", () => {
  it("lists the scenes that show a particle and marks it shown for its images", async () => {
    const { repository, store } = createRepositoryFixture();

    const index = await buildResourceUsageIndex({ repository, store });

    expect(selectResourceUsage({ index, resourceId: "particle-snow" })).toEqual(
      {
        blocksDelete: true,
        usages: [
          {
            type: "scene",
            id: "scene-opening",
            name: "Opening",
            lines: [
              {
                sectionId: "section-2",
                sectionName: "Section 2",
                lineId: "line-4",
                lineNumber: 1,
                actionTypes: ["visual"],
              },
            ],
          },
        ],
      },
    );
    expect(
      selectResourceUsage({ index, resourceId: "image-flake" }).usages,
    ).toEqual([
      {
        type: "particle",
        id: "particle-snow",
        name: "Snowfall",
        isShown: true,
      },
    ]);
  });
});
