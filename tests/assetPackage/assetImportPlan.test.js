import { describe, expect, it } from "vitest";
import {
  ASSET_PACKAGE_KIND,
  ASSET_PACKAGE_RESOURCE_CONFIGS,
  ASSET_PACKAGE_RESOURCE_TYPES,
} from "../../src/internal/assetPackageResources.js";
import {
  createAssetImportPlan,
  nameDependencyFolders,
  rewriteAssetImportPlanReferences,
} from "../../src/internal/assetImportPlan.js";
import { createParticlePreset } from "../../src/pages/particles/support/particlePresets.js";

const createCollection = (resourceType) => {
  const folderId = `folder-${resourceType}`;
  return {
    items: {
      [folderId]: {
        id: folderId,
        type: "folder",
        name: resourceType,
      },
    },
    tree: [{ id: folderId }],
  };
};

const createManifest = () => {
  const repository = {
    files: {
      items: {
        "file-font": {
          id: "file-font",
          mimeType: "font/woff2",
          source: { url: "./files/file-font" },
        },
      },
    },
  };
  for (const { resourceType } of ASSET_PACKAGE_RESOURCE_CONFIGS) {
    repository[resourceType] = createCollection(resourceType);
  }

  repository.fonts.items["font-1"] = {
    id: "font-1",
    type: "font",
    name: "Body Font",
    fileId: "file-font",
    fontFamily: "Body Font",
  };
  repository.fonts.tree[0].children = [{ id: "font-1" }];
  repository.colors.items["color-1"] = {
    id: "color-1",
    type: "color",
    name: "Body Color",
    hex: "#112233",
  };
  repository.colors.tree[0].children = [{ id: "color-1" }];
  repository.textStyles.items["text-style-1"] = {
    id: "text-style-1",
    type: "textStyle",
    name: "Body",
    fontId: ["font-1"],
    colorId: "color-1",
    fontSize: 24,
    lineHeight: 1.5,
    fontWeight: "400",
  };
  repository.textStyles.tree[0].children = [{ id: "text-style-1" }];
  repository.audioEffects.items["audio-effect-1"] = {
    id: "audio-effect-1",
    type: "audioEffect",
    name: "Fade Out",
    audioEffect: {
      type: "update",
      tween: {
        volume: {
          keyframes: [{ duration: 500, value: 0 }],
        },
      },
    },
  };
  repository.audioEffects.tree[0].children = [{ id: "audio-effect-1" }];

  return {
    schema: "routevn.import-pack.v1",
    package: {
      kind: ASSET_PACKAGE_KIND,
    },
    repository,
  };
};

describe("asset import plan", () => {
  it("accepts every package resource collection and rewrites dependencies", () => {
    const manifest = createManifest();
    let id = 0;

    const plan = createAssetImportPlan({
      manifest,
      manifestUrl: "https://example.com/asset-package.json",
      repositoryState: {},
      createId: () => `generated-${++id}`,
      resolveFileUrl: ({ descriptor, manifestUrl }) =>
        new URL(descriptor.source.url, manifestUrl).href,
    });

    expect(new Set(plan.entries.map((entry) => entry.resourceType))).toEqual(
      new Set(ASSET_PACKAGE_RESOURCE_TYPES),
    );
    const font = plan.resources.find(
      (resource) => resource.sourceId === "fonts:font-1",
    );
    const color = plan.resources.find(
      (resource) => resource.sourceId === "colors:color-1",
    );
    const textStyle = plan.resources.find(
      (resource) => resource.sourceId === "textStyles:text-style-1",
    );
    const audioEffect = plan.resources.find(
      (resource) => resource.sourceId === "audioEffects:audio-effect-1",
    );
    expect(font.data.fileId).toBe(plan.files[0].destinationId);
    expect(textStyle.data.fontId).toEqual([font.destinationId]);
    expect(textStyle.data.colorId).toBe(color.destinationId);
    expect(textStyle.dependencySourceIds).toEqual(
      expect.arrayContaining(["fonts:font-1", "colors:color-1"]),
    );
    expect(audioEffect).toMatchObject({
      resourceType: "audioEffects",
      type: "audioEffect",
      data: {
        type: "audioEffect",
        audioEffect: {
          type: "update",
        },
      },
    });
    const entrySourceIds = plan.entries.map((entry) => entry.sourceId);
    expect(entrySourceIds.indexOf(font.sourceId)).toBeLessThan(
      entrySourceIds.indexOf(textStyle.sourceId),
    );
    expect(entrySourceIds.indexOf(color.sourceId)).toBeLessThan(
      entrySourceIds.indexOf(textStyle.sourceId),
    );
  });

  it("preserves manifest resource-type and folder order for review", () => {
    const manifest = {
      schema: "routevn.import-pack.v1",
      package: { kind: ASSET_PACKAGE_KIND },
      repository: {
        files: { items: {} },
        variables: {
          items: {
            "folder-variables-one": {
              id: "folder-variables-one",
              type: "folder",
              name: "Variables One",
            },
            "variable-one": {
              id: "variable-one",
              type: "variable",
              name: "Variable One",
              variableType: "string",
              scope: "context",
              default: "one",
              value: "one",
            },
            "folder-variables-two": {
              id: "folder-variables-two",
              type: "folder",
              name: "Variables Two",
            },
            "folder-variables-nested": {
              id: "folder-variables-nested",
              type: "folder",
              name: "Nested Variables",
            },
            "variable-two": {
              id: "variable-two",
              type: "variable",
              name: "Variable Two",
              variableType: "string",
              scope: "context",
              default: "two",
              value: "two",
            },
            "variable-three": {
              id: "variable-three",
              type: "variable",
              name: "Variable Three",
              variableType: "string",
              scope: "context",
              default: "three",
              value: "three",
            },
            "variable-root": {
              id: "variable-root",
              type: "variable",
              name: "Root Variable",
              variableType: "string",
              scope: "context",
              default: "root",
              value: "root",
            },
          },
          tree: [
            {
              id: "folder-variables-one",
              children: [{ id: "variable-one" }],
            },
            {
              id: "folder-variables-two",
              children: [
                {
                  id: "folder-variables-nested",
                  children: [{ id: "variable-two" }],
                },
                { id: "variable-three" },
              ],
            },
            { id: "variable-root" },
          ],
        },
        colors: {
          items: {
            "folder-colors": {
              id: "folder-colors",
              type: "folder",
              name: "Colors Folder",
            },
            "color-one": {
              id: "color-one",
              type: "color",
              name: "Color One",
              hex: "#112233",
            },
          },
          tree: [
            {
              id: "folder-colors",
              children: [{ id: "color-one" }],
            },
          ],
        },
      },
    };
    let id = 0;

    const plan = createAssetImportPlan({
      manifest,
      repositoryState: {},
      createId: () => `generated-${++id}`,
    });

    expect(plan.reviewSections).toEqual([
      {
        resourceType: "variables",
        items: [
          {
            kind: "folder",
            sourceId: "variables:folder-variables-one",
            name: "Variables One",
            depth: 0,
          },
          {
            kind: "resources",
            sourceIds: ["variables:variable-one"],
            depth: 1,
            parentSourceId: "variables:folder-variables-one",
          },
          {
            kind: "folder",
            sourceId: "variables:folder-variables-two",
            name: "Variables Two",
            depth: 0,
          },
          {
            kind: "folder",
            sourceId: "variables:folder-variables-nested",
            name: "Nested Variables",
            depth: 1,
            parentSourceId: "variables:folder-variables-two",
          },
          {
            kind: "resources",
            sourceIds: ["variables:variable-two"],
            depth: 2,
            parentSourceId: "variables:folder-variables-nested",
          },
          {
            kind: "resources",
            sourceIds: ["variables:variable-three"],
            depth: 1,
            parentSourceId: "variables:folder-variables-two",
          },
          {
            kind: "resources",
            sourceIds: ["variables:variable-root"],
            depth: 0,
          },
        ],
      },
      {
        resourceType: "colors",
        items: [
          {
            kind: "folder",
            sourceId: "colors:folder-colors",
            name: "Colors Folder",
            depth: 0,
          },
          {
            kind: "resources",
            sourceIds: ["colors:color-one"],
            depth: 1,
            parentSourceId: "colors:folder-colors",
          },
        ],
      },
    ]);
  });

  it("does not rewrite non-reference values that match resource ids", () => {
    const manifest = createManifest();
    manifest.repository.variables.items["variable-1"] = {
      id: "variable-1",
      type: "variable",
      name: "Stored color id",
      variableType: "string",
      scope: "context",
      default: "color-1",
      value: "color-1",
    };
    manifest.repository.variables.tree[0].children = [{ id: "variable-1" }];
    let id = 0;

    const plan = createAssetImportPlan({
      manifest,
      repositoryState: {},
      createId: () => `generated-${++id}`,
    });
    const variable = plan.resources.find(
      (resource) => resource.sourceId === "variables:variable-1",
    );

    expect(variable.data.default).toBe("color-1");
    expect(variable.data.value).toBe("color-1");
    expect(variable.dependencySourceIds).toEqual([]);
  });

  it("rewrites computed variable references without changing literal values", () => {
    const manifest = createManifest();
    manifest.repository.variables.items.variableBase = {
      id: "variableBase",
      type: "variable",
      name: "Base",
      variableType: "string",
      scope: "context",
      default: "color-1",
      value: "color-1",
    };
    manifest.repository.variables.items.variableDerived = {
      id: "variableDerived",
      type: "variable",
      name: "Derived",
      variableType: "string",
      computed: { expr: { var: "variables.variableBase" } },
    };
    manifest.repository.variables.tree[0].children = [
      { id: "variableDerived" },
      { id: "variableBase" },
    ];
    let id = 0;

    const plan = createAssetImportPlan({
      manifest,
      repositoryState: {},
      createId: () => `generated-${++id}`,
    });
    const base = plan.resources.find(
      (resource) => resource.sourceId === "variables:variableBase",
    );
    const derived = plan.resources.find(
      (resource) => resource.sourceId === "variables:variableDerived",
    );

    expect(base.data.default).toBe("color-1");
    expect(base.data.value).toBe("color-1");
    expect(derived.data.computed.expr.var).toBe(
      `variables[${JSON.stringify(base.destinationId)}]`,
    );
    expect(derived.dependencySourceIds).toContain("variables:variableBase");
  });

  it("rejects unresolved required resource references", () => {
    const manifest = createManifest();
    delete manifest.repository.fonts.items["font-1"];
    manifest.repository.fonts.tree[0].children = [];

    expect(() =>
      createAssetImportPlan({
        manifest,
        repositoryState: {},
        createId: () => "generated",
      }),
    ).toThrow("Referenced resource 'font-1' is missing.");
  });

  it("rejects project-only scene and section references", () => {
    const manifest = createManifest();
    manifest.repository.controls.items["control-1"] = {
      id: "control-1",
      type: "control",
      name: "Continue",
      interaction: {
        resetStoryAtSection: { sectionId: "section-1" },
      },
    };
    manifest.repository.controls.tree[0].children = [{ id: "control-1" }];

    expect(() =>
      createAssetImportPlan({
        manifest,
        repositoryState: {},
        createId: () => "generated",
      }),
    ).toThrow("Project reference 'sectionId' is not supported");
  });

  it("rejects file MIME types that do not match their owning resource", () => {
    const manifest = createManifest();
    manifest.repository.files.items["file-font"].mimeType = "text/html";

    expect(() =>
      createAssetImportPlan({
        manifest,
        repositoryState: {},
        createId: () => "generated",
      }),
    ).toThrow("unsupported type for font assets");
  });

  it("shows sound waveform previews without importing the preview PNG", () => {
    const manifest = createManifest();
    manifest.repository.files.items["file-sound"] = {
      id: "file-sound",
      mimeType: "audio/mpeg",
      source: { url: "./files/file-sound" },
    };
    manifest.repository.files.items["file-waveform"] = {
      id: "file-waveform",
      mimeType: "application/json",
      source: { url: "./files/file-waveform" },
    };
    manifest.repository.files.items["file-waveform-preview"] = {
      id: "file-waveform-preview",
      mimeType: "image/png",
      source: { url: "./files/file-waveform-preview" },
    };
    manifest.repository.sounds.items["sound-1"] = {
      id: "sound-1",
      type: "sound",
      name: "Theme",
      fileId: "file-sound",
      waveformDataFileId: "file-waveform",
      duration: 1.5,
      previewMediaFileId: "file-waveform-preview",
    };
    manifest.repository.sounds.tree[0].children = [{ id: "sound-1" }];
    let id = 0;

    const plan = createAssetImportPlan({
      manifest,
      manifestUrl: "https://example.com/asset-package.json",
      repositoryState: {},
      createId: () => `generated-${++id}`,
      resolveFileUrl: ({ descriptor, manifestUrl }) =>
        new URL(descriptor.source.url, manifestUrl).href,
    });

    const sound = plan.resources.find(
      (resource) => resource.sourceId === "sounds:sound-1",
    );
    expect(sound).toMatchObject({
      previewSourceId: "file-waveform-preview",
      previewKind: "image",
      previewMimeType: "image/png",
    });
    expect(sound.data.previewMediaFileId).toBeUndefined();
    expect(plan.files.map((file) => file.sourceId)).toEqual(
      expect.arrayContaining(["file-sound", "file-waveform"]),
    );
    expect(plan.files.map((file) => file.sourceId)).not.toContain(
      "file-waveform-preview",
    );
    expect(plan.previewFiles.map((file) => file.sourceId)).toContain(
      "file-waveform-preview",
    );
    // The full-screen preview plays the sound itself.
    expect(sound.largePreviewSourceId).toBe("file-sound");
    expect(plan.previewFiles.map((file) => file.sourceId)).toContain(
      "file-sound",
    );
  });

  it("previews colors as swatches of their value", () => {
    const manifest = createManifest();
    manifest.repository.colors.items["color-2"] = {
      id: "color-2",
      type: "color",
      name: "Highlight",
      hex: "#ffd84d",
    };
    manifest.repository.colors.tree[0].children.push({ id: "color-2" });
    let id = 0;

    const plan = createAssetImportPlan({
      manifest,
      manifestUrl: "https://example.com/asset-package.json",
      repositoryState: {},
      createId: () => `generated-${++id}`,
      resolveFileUrl: ({ descriptor, manifestUrl }) =>
        new URL(descriptor.source.url, manifestUrl).href,
    });

    const resource = (sourceId) =>
      plan.resources.find((item) => item.sourceId === sourceId);
    expect(resource("colors:color-1").colorHex).toBe("#112233");
    expect(resource("colors:color-2").colorHex).toBe("#FFD84D");
    expect(resource("colors:color-2").previewSourceId).toBeUndefined();
    expect(resource("fonts:font-1")).not.toHaveProperty("colorHex");
  });

  it("accepts package-only WebM previews", () => {
    const manifest = createManifest();
    manifest.repository.files.items["file-particle-preview"] = {
      id: "file-particle-preview",
      mimeType: "video/webm",
      source: { url: "./files/file-particle-preview" },
    };
    manifest.repository.files.items["file-particle-thumbnail"] = {
      id: "file-particle-thumbnail",
      mimeType: "video/webm",
      source: { url: "./files/file-particle-thumbnail" },
    };
    manifest.repository.particles.items["particle-1"] = {
      ...createParticlePreset({
        presetId: "sparkle",
        projectResolution: { width: 640, height: 360 },
      }),
      id: "particle-1",
      previewMediaFileId: "file-particle-preview",
      thumbnailMediaFileId: "file-particle-thumbnail",
    };
    manifest.repository.particles.tree[0].children = [{ id: "particle-1" }];
    let id = 0;

    const plan = createAssetImportPlan({
      manifest,
      manifestUrl: "https://example.com/asset-package.json",
      repositoryState: {},
      createId: () => `generated-${++id}`,
      resolveFileUrl: ({ descriptor, manifestUrl }) =>
        new URL(descriptor.source.url, manifestUrl).href,
    });

    const particle = plan.resources.find(
      (resource) => resource.sourceId === "particles:particle-1",
    );
    expect(particle).toMatchObject({
      previewSourceId: "file-particle-thumbnail",
      previewKind: "video",
      previewMimeType: "video/webm",
    });
    expect(particle.data.previewMediaFileId).toBeUndefined();
    expect(particle.data.thumbnailMediaFileId).toBeUndefined();
    expect(plan.files.map((file) => file.sourceId)).not.toContain(
      "file-particle-preview",
    );
    expect(plan.files.map((file) => file.sourceId)).not.toContain(
      "file-particle-thumbnail",
    );
    expect(plan.previewFiles.map((file) => file.sourceId)).toContain(
      "file-particle-thumbnail",
    );
    expect(particle.largePreviewSourceId).toBe("file-particle-preview");
    expect(plan.previewFiles.map((file) => file.sourceId)).toContain(
      "file-particle-preview",
    );
  });
});

// A v2 pack: a layout the author picked, using a text style that comes as a
// dependency; the text style uses a font, also a dependency, and a color the
// author picked.
const createV2Manifest = () => ({
  schema: "routevn.import-pack.v2",
  package: { kind: ASSET_PACKAGE_KIND, name: "Package Name" },
  repository: {
    files: {
      items: {
        "file-font": {
          id: "file-font",
          mimeType: "font/woff2",
          source: { url: "./files/file-font" },
        },
      },
    },
    colors: {
      items: {
        "color-1": {
          id: "color-1",
          type: "color",
          name: "Ink",
          hex: "#112233",
        },
      },
      tree: [{ id: "color-1" }],
    },
    layouts: {
      items: {
        "folder-menus": { id: "folder-menus", type: "folder", name: "Menus" },
        "layout-1": {
          id: "layout-1",
          type: "layout",
          name: "Title Menu",
          layoutType: "general",
          elements: {
            items: {
              title: {
                id: "title",
                type: "text",
                name: "Title",
                text: "Title",
                textStyleId: "text-style-1",
              },
            },
            tree: [{ id: "title" }],
          },
        },
      },
      tree: [{ id: "folder-menus", children: [{ id: "layout-1" }] }],
    },
  },
  dependencies: {
    fonts: {
      items: {
        "font-1": {
          id: "font-1",
          type: "font",
          name: "Serif",
          fileId: "file-font",
          fontFamily: "Serif",
        },
      },
    },
    textStyles: {
      items: {
        "text-style-1": {
          id: "text-style-1",
          type: "textStyle",
          name: "Title",
          fontId: ["font-1"],
          colorId: "color-1",
          fontSize: 48,
          lineHeight: 1.2,
          fontWeight: "700",
        },
      },
    },
  },
});

const planV2 = (manifest, options = {}) => {
  let id = 0;
  return createAssetImportPlan({
    manifest,
    manifestUrl: "https://example.com/pack/asset-package.json",
    projectId: "project-1",
    createId: () => `generated-${++id}`,
    dependencyFolderName: "Fantasy UI",
    ...options,
  });
};

describe("asset import plan for v2 packages", () => {
  it("lists only the author's picks and brings their dependencies into folders named after the pack", () => {
    const plan = planV2(createV2Manifest());

    expect(plan.resources.map((resource) => resource.name)).toEqual([
      "Ink",
      "Title Menu",
    ]);
    expect(plan.reviewSections.map((section) => section.resourceType)).toEqual([
      "colors",
      "layouts",
    ]);
    expect(plan.dependencies.map((resource) => resource.name).sort()).toEqual([
      "Serif",
      "Title",
    ]);

    const layout = plan.resources.find(
      (resource) => resource.name === "Title Menu",
    );
    // The color is a pick the layout reaches through its text style, so the
    // review keeps it selected with the layout.
    expect(layout.dependencySourceIds).toEqual(["colors:color-1"]);
    expect([...layout.packageDependencySourceIds].sort()).toEqual([
      "fonts:font-1",
      "textStyles:text-style-1",
    ]);

    const folders = plan.entries.filter(
      (entry) => entry.folder && entry.dependency,
    );
    expect(
      folders.map((entry) => [entry.resourceType, entry.data.name]),
    ).toEqual(
      expect.arrayContaining([
        ["fonts", "Fantasy UI"],
        ["textStyles", "Fantasy UI"],
      ]),
    );
    const destinationOf = (sourceId) =>
      plan.entries.find((entry) => entry.sourceId === sourceId).destinationId;
    const textStyle = plan.dependencies.find(
      (resource) => resource.name === "Title",
    );
    expect(textStyle.parentDestinationId).toBe(
      destinationOf("dependencies:textStyles"),
    );
    expect(layout.data.elements.items.title.textStyleId).toBe(
      textStyle.destinationId,
    );
    expect(textStyle.data.fontId).toEqual([destinationOf("fonts:font-1")]);
    expect(textStyle.data.colorId).toBe(destinationOf("colors:color-1"));
    expect(plan.files.map((file) => file.sourceId)).toEqual(["file-font"]);
  });

  it("numbers a dependency folder whose name the project or the pack already uses", () => {
    // The pack's own colors sit in a top-level "Fantasy UI" folder, and the
    // text style uses a second color that comes as a dependency.
    const manifest = createV2Manifest();
    manifest.repository.colors = {
      items: {
        "folder-colors": {
          id: "folder-colors",
          type: "folder",
          name: "Fantasy UI",
        },
        "color-1": manifest.repository.colors.items["color-1"],
      },
      tree: [{ id: "folder-colors", children: [{ id: "color-1" }] }],
    };
    manifest.dependencies.colors = {
      items: {
        "color-2": {
          id: "color-2",
          type: "color",
          name: "Gold",
          hex: "#FFD84D",
        },
      },
    };
    manifest.dependencies.textStyles.items["text-style-1"].colorId = "color-2";
    const plan = planV2(manifest, {
      repositoryState: {
        fonts: {
          items: { mine: { id: "mine", type: "folder", name: "fantasy ui" } },
          tree: [{ id: "mine" }],
        },
      },
    });

    const folderName = (resourceType) =>
      plan.entries.find(
        (entry) => entry.sourceId === `dependencies:${resourceType}`,
      ).data.name;
    expect(folderName("fonts")).toBe("Fantasy UI 2");
    expect(folderName("colors")).toBe("Fantasy UI 2");
    expect(folderName("textStyles")).toBe("Fantasy UI");

    const unnamed = planV2(createV2Manifest(), {
      dependencyFolderName: undefined,
    });
    expect(
      unnamed.entries.find((entry) => entry.sourceId === "dependencies:fonts")
        .data.name,
    ).toBe("Package Name");
  });

  it("names dependency folders again against the project when the import runs", () => {
    const plan = planV2(createV2Manifest());
    const folderNames = (entries) =>
      Object.fromEntries(
        entries
          .filter((entry) => entry.dependency && entry.folder)
          .map((entry) => [entry.resourceType, entry.data.name]),
      );
    expect(plan.dependencyFolderBaseName).toBe("Fantasy UI");
    expect(folderNames(plan.entries)).toEqual({
      fonts: "Fantasy UI",
      textStyles: "Fantasy UI",
    });

    // While the review was open, the project gained a top-level fonts
    // folder by the pack's name, and a nested text styles folder by it.
    const entries = nameDependencyFolders({
      entries: plan.entries,
      baseName: plan.dependencyFolderBaseName,
      repositoryState: {
        fonts: {
          items: { mine: { id: "mine", type: "folder", name: "FANTASY UI" } },
          tree: [{ id: "mine" }],
        },
        textStyles: {
          items: {
            outer: { id: "outer", type: "folder", name: "Styles" },
            inner: { id: "inner", type: "folder", name: "Fantasy UI" },
          },
          tree: [{ id: "outer", children: [{ id: "inner" }] }],
        },
      },
    });

    expect(folderNames(entries)).toEqual({
      fonts: "Fantasy UI 2",
      textStyles: "Fantasy UI",
    });
    expect(entries.filter((entry) => !entry.dependency)).toEqual(
      plan.entries.filter((entry) => !entry.dependency),
    );
  });

  it("numbers a dependency folder past a top-level folder the same import brings", () => {
    const entries = nameDependencyFolders({
      baseName: "Fantasy UI",
      repositoryState: {},
      entries: [
        {
          resourceType: "colors",
          folder: true,
          data: { type: "folder", name: "Fantasy UI" },
        },
        {
          resourceType: "colors",
          folder: true,
          parentDestinationId: "folder-1",
          data: { type: "folder", name: "Fantasy UI 2" },
        },
        {
          resourceType: "colors",
          folder: true,
          dependency: true,
          data: { type: "folder", name: "Fantasy UI" },
        },
      ],
    });

    expect(entries[2].data.name).toBe("Fantasy UI 2");
  });

  it.each([
    [
      "a v1 package with dependencies",
      (manifest) => {
        manifest.schema = "routevn.import-pack.v1";
      },
      "unsupported_field",
    ],
    [
      "a dependency folder",
      (manifest) => {
        manifest.dependencies.fonts.items["font-1"].type = "folder";
      },
      "unsupported_resource",
    ],
    [
      "a dependency tree",
      (manifest) => {
        manifest.dependencies.fonts.tree = [{ id: "font-1" }];
      },
      "unsupported_field",
    ],
    [
      "a resource that is both picked and a dependency",
      (manifest) => {
        manifest.dependencies.colors = {
          items: {
            "color-1": {
              id: "color-1",
              type: "color",
              name: "Ink",
              hex: "#112233",
            },
          },
        };
      },
      "duplicate_resource_id",
    ],
    [
      "a dependency nothing uses",
      (manifest) => {
        manifest.dependencies.colors = {
          items: {
            "color-2": {
              id: "color-2",
              type: "color",
              name: "Spare",
              hex: "#445566",
            },
          },
        };
      },
      "unused_dependency",
    ],
    [
      "more than 500 picks and dependencies of one type",
      (manifest) => {
        for (let index = 0; index < 500; index += 1) {
          manifest.dependencies.colors ??= { items: {} };
          manifest.dependencies.colors.items[`spare-${index}`] = {
            id: `spare-${index}`,
            type: "color",
            name: `Spare ${index}`,
            hex: "#445566",
          };
        }
      },
      "too_many_resources",
    ],
  ])("rejects %s", (_name, edit, code) => {
    const manifest = createV2Manifest();
    edit(manifest);
    expect(() => planV2(manifest)).toThrow(expect.objectContaining({ code }));
  });
});

// A v2 package whose Title Menu carries the layout thumbnail the project
// keeps, and, when `withPreview`, the full-size PNG the creator draws at export.
const createLayoutPreviewManifest = ({ withPreview }) => {
  const manifest = createV2Manifest();
  manifest.repository.files.items["file-layout-thumbnail"] = {
    id: "file-layout-thumbnail",
    mimeType: "image/jpeg",
    source: { url: "./files/file-layout-thumbnail" },
  };
  manifest.repository.files.items["file-layout-preview"] = {
    id: "file-layout-preview",
    mimeType: "image/png",
    source: { url: "./files/file-layout-preview" },
  };
  const layout = manifest.repository.layouts.items["layout-1"];
  layout.thumbnailFileId = "file-layout-thumbnail";
  if (withPreview) {
    layout.previewMediaFileId = "file-layout-preview";
  }
  return manifest;
};

describe("layout previews in packages", () => {
  it("shows a layout's full-size preview full screen, and keeps its thumbnail in the grid", () => {
    const plan = planV2(createLayoutPreviewManifest({ withPreview: true }));

    const layout = plan.resources.find(
      (resource) => resource.name === "Title Menu",
    );
    expect(layout).toMatchObject({
      previewSourceId: "file-layout-thumbnail",
      previewKind: "image",
      previewMimeType: "image/jpeg",
      largePreviewSourceId: "file-layout-preview",
    });
    expect(plan.previewFiles.map((file) => file.sourceId)).toEqual(
      expect.arrayContaining(["file-layout-thumbnail", "file-layout-preview"]),
    );
  });

  it("imports the layout's thumbnail, not its package-only preview", () => {
    const plan = planV2(createLayoutPreviewManifest({ withPreview: true }));

    const layout = plan.resources.find(
      (resource) => resource.name === "Title Menu",
    );
    expect(layout.data).not.toHaveProperty("previewMediaFileId");
    expect(layout.data).not.toHaveProperty("thumbnailMediaFileId");
    const thumbnail = plan.files.find(
      (file) => file.sourceId === "file-layout-thumbnail",
    );
    expect(layout.data.thumbnailFileId).toBe(thumbnail.destinationId);
    expect(plan.files.map((file) => file.sourceId)).not.toContain(
      "file-layout-preview",
    );
  });

  it("shows the thumbnail full screen for a layout without a full-size preview", () => {
    const plan = planV2(createLayoutPreviewManifest({ withPreview: false }));

    const layout = plan.resources.find(
      (resource) => resource.name === "Title Menu",
    );
    expect(layout.previewSourceId).toBe("file-layout-thumbnail");
    expect(layout.largePreviewSourceId).toBe("file-layout-thumbnail");
    expect(plan.previewFiles.map((file) => file.sourceId)).not.toContain(
      "file-layout-preview",
    );
  });

  it("shows the thumbnail full screen when the full-size preview is not an image", () => {
    const manifest = createLayoutPreviewManifest({ withPreview: true });
    manifest.repository.files.items["file-layout-preview"].mimeType =
      "application/octet-stream";

    const plan = planV2(manifest);

    const layout = plan.resources.find(
      (resource) => resource.name === "Title Menu",
    );
    expect(layout.largePreviewSourceId).toBe("file-layout-thumbnail");
  });
});

// A v2 package whose Title Menu has a Start button jumping into the story
// through a story link.
const createLinkManifest = () => {
  const manifest = createV2Manifest();
  manifest.repository.layouts.items["layout-1"].elements.items.start = {
    id: "start",
    type: "container",
    name: "Start",
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    click: {
      payload: {
        actions: {
          resetStoryAtSection: { sectionId: "link.start" },
          nextLine: {},
        },
      },
    },
  };
  manifest.repository.layouts.items["layout-1"].elements.tree.push({
    id: "start",
  });
  manifest.links = {
    items: {
      "link.start": {
        kind: "section",
        name: "Start",
        sceneName: "Title",
      },
    },
  };
  return manifest;
};

describe("links in v2 packages", () => {
  it("lists the story links the resources jump through", () => {
    const plan = planV2(createLinkManifest());

    expect(plan.links).toEqual([
      {
        id: "link.start",
        kind: "section",
        name: "Start",
        sceneName: "Title",
      },
    ]);
    const titleMenu = plan.resources.find(
      (resource) => resource.name === "Title Menu",
    );
    expect(titleMenu.linkIds).toEqual(["link.start"]);
  });

  it("sends a story link where the importer chose, or drops its jump when unset", () => {
    const plan = planV2(createLinkManifest());
    const titleMenu = plan.resources.find(
      (resource) => resource.name === "Title Menu",
    );
    const actionsOf = (linkTargets) =>
      rewriteAssetImportPlanReferences({
        resources: [titleMenu],
        linkTargets,
      })[0].data.elements.items.start.click.payload.actions;

    expect(actionsOf({ "link.start": "section-9" })).toEqual({
      resetStoryAtSection: { sectionId: "section-9" },
      nextLine: {},
    });
    // The jump goes; the button's other actions stay.
    expect(actionsOf({ "link.start": "" })).toEqual({ nextLine: {} });
  });

  it("upgrades resolved legacy links while retaining nested screen options", () => {
    const plan = planV2(createLinkManifest());
    const resource = structuredClone(
      plan.resources.find((resource) => resource.name === "Title Menu"),
    );
    const screen = {
      animations: {
        resourceId: "animation-1",
        playback: { speed: 2, continuity: "render" },
      },
    };
    resource.data.elements.items.start.click.payload.actions = {
      conditional: {
        branches: [
          {
            actions: {
              resetStoryAtSection: { sectionId: "link.start", screen },
            },
          },
        ],
      },
    };
    const [rewritten] = rewriteAssetImportPlanReferences({
      resources: [resource],
      linkTargets: { "link.start": "section-9" },
      repositoryState: {
        scenes: {
          items: { "scene-3": { sections: { items: { "section-9": {} } } } },
        },
      },
    });
    expect(rewritten.data.elements.items.start.click.payload.actions).toEqual({
      conditional: {
        branches: [
          {
            actions: {
              sectionTransition: {
                sceneId: "scene-3",
                sectionId: "section-9",
                resetStory: true,
                screen,
              },
            },
          },
        ],
      },
    });
    expect(
      resource.data.elements.items.start.click.payload.actions.conditional
        .branches[0].actions,
    ).toHaveProperty("resetStoryAtSection");
  });

  it("rejects a jump without a story link, or through one of the wrong kind", () => {
    const withoutLink = createLinkManifest();
    delete withoutLink.links;
    expect(() => planV2(withoutLink)).toThrow(
      "Project reference 'sectionId' is not supported",
    );

    const wrongKind = createLinkManifest();
    wrongKind.links.items["link.start"].kind = "scene";
    expect(() => planV2(wrongKind)).toThrow(
      "Project reference 'sectionId' is not supported",
    );
  });

  it("rejects story links that are not a section or a scene", () => {
    const manifest = createLinkManifest();
    manifest.links.items["link.start"].kind = "line";
    expect(() => planV2(manifest)).toThrow("must be section, scene or layout");

    const extraField = createLinkManifest();
    extraField.links.items["link.start"].sectionId = "section-1";
    expect(() => planV2(extraField)).toThrow("is not supported");
  });

  it("opens a layout through a link, or drops the open action when unset", () => {
    const manifest = createLinkManifest();
    manifest.repository.layouts.items["layout-1"].elements.items.start.click = {
      payload: { actions: { pushOverlay: { resourceId: "link.menu" } } },
    };
    manifest.links.items = {
      "link.menu": { kind: "layout", name: "Menu Page", layoutType: "general" },
    };
    const plan = planV2(manifest);
    expect(plan.links).toEqual([
      {
        id: "link.menu",
        kind: "layout",
        name: "Menu Page",
        layoutType: "general",
      },
    ]);
    const titleMenu = plan.resources.find(
      (resource) => resource.name === "Title Menu",
    );
    expect(titleMenu.linkIds).toEqual(["link.menu"]);
    // The opened layout is not a dependency.
    expect(titleMenu.dependencySourceIds).not.toContain("layouts:link.menu");
    const actionsOf = (linkTargets) =>
      rewriteAssetImportPlanReferences({
        resources: [titleMenu],
        linkTargets,
      })[0].data.elements.items.start.click.payload.actions;
    expect(actionsOf({ "link.menu": "layout-9" })).toEqual({
      pushOverlay: { resourceId: "layout-9" },
    });
    expect(actionsOf({ "link.menu": "" })).toEqual({});

    // A layout neither carried nor linked is still missing.
    delete manifest.links;
    expect(() => planV2(manifest)).toThrow(
      "Referenced resource 'link.menu' is missing.",
    );
  });

  it("accepts a layout link only where an action opens a layout", () => {
    const manifest = createLinkManifest();
    manifest.repository.layouts.items["layout-1"].elements.items.start.click = {
      payload: { actions: { playSound: { resourceId: "link.menu" } } },
    };
    manifest.links.items = {
      "link.menu": { kind: "layout", name: "Menu Page" },
    };
    expect(() => planV2(manifest)).toThrow(
      "Referenced resource 'link.menu' is missing.",
    );
  });

  it("rejects a section jump that names a scene, and overlong link text", () => {
    const withScene = createLinkManifest();
    withScene.repository.layouts.items[
      "layout-1"
    ].elements.items.start.click.payload.actions = {
      sectionTransition: { sectionId: "link.start", sceneId: "link.title" },
    };
    withScene.links.items["link.title"] = { kind: "scene", name: "Title" };
    expect(() => planV2(withScene)).toThrow(
      "A section jump in an asset package cannot name a scene.",
    );

    const longName = createLinkManifest();
    longName.links.items["link.start"].name = "x".repeat(201);
    expect(() => planV2(longName)).toThrow("is too long");
  });

  it("checks each resource again once its links are set", () => {
    const plan = planV2(createLinkManifest());
    const titleMenu = plan.resources.find(
      (resource) => resource.name === "Title Menu",
    );
    let error;
    try {
      rewriteAssetImportPlanReferences({
        resources: [titleMenu],
        linkTargets: { "link.start": "section-9" },
        resourceNames: { [titleMenu.sourceId]: "   " },
      });
    } catch (caught) {
      error = caught;
    }
    expect(error?.code).toBe("resource_validation_failed");
  });

  it("rejects a link id that is also a resource id", () => {
    const manifest = createLinkManifest();
    manifest.links.items["color-1"] = { kind: "scene", name: "Title" };
    expect(() => planV2(manifest)).toThrow(
      "Link id 'color-1' is also a resource id.",
    );
  });
});

describe("character sprite tags in v3 packages", () => {
  const createSpriteTagManifest = () => {
    const manifest = createManifest();
    manifest.schema = "routevn.import-pack.v3";
    manifest.repository.files.items["file-sprite"] = {
      id: "file-sprite",
      mimeType: "image/png",
      source: { url: "./files/file-sprite" },
    };
    const sprite = (id, tagIds) => {
      const item = { id, type: "image", name: id, fileId: "file-sprite" };
      if (tagIds) item.tagIds = tagIds;
      return item;
    };
    manifest.repository.characters.items["character-1"] = {
      id: "character-1",
      type: "character",
      name: "Character One",
      sprites: {
        items: {
          "sprite-1": sprite("sprite-1", ["tag-1"]),
          "sprite-2": sprite("sprite-2", ["tag-1", "tag-2"]),
          "sprite-3": sprite("sprite-3"),
        },
        tree: [
          { id: "sprite-1", children: [] },
          { id: "sprite-2", children: [] },
          { id: "sprite-3", children: [] },
        ],
      },
      spriteTags: {
        items: {
          "tag-1": { id: "tag-1", type: "tag", name: "Tag One" },
          "tag-2": {
            id: "tag-2",
            type: "tag",
            name: "Tag Two",
            color: "#112233",
          },
        },
        tree: [{ id: "tag-1" }, { id: "tag-2" }],
      },
      spriteGroups: [
        { id: "group-1", name: "Group One", tags: ["tag-1"] },
        { id: "group-2", name: "Group Two", tags: ["tag-2"] },
      ],
    };
    manifest.repository.characters.tree[0].children = [{ id: "character-1" }];
    return manifest;
  };
  const plan = (manifest) => {
    let id = 0;
    return createAssetImportPlan({
      manifest,
      repositoryState: {},
      createId: () => `generated-${++id}`,
    });
  };
  const findCharacter = (resources) =>
    resources.find(({ sourceId }) => sourceId === "characters:character-1");

  it("creates the character without its tags, which follow under new ids", () => {
    const character = findCharacter(plan(createSpriteTagManifest()).resources);

    expect(character.data.spriteTags).toBeUndefined();
    expect(character.data.spriteGroups).toBeUndefined();
    for (const sprite of Object.values(character.data.sprites.items)) {
      expect(sprite.tagIds).toBeUndefined();
    }

    const { tags, sprites, spriteGroups } = character.characterSpriteTags;
    expect(tags.map(({ data }) => data)).toEqual([
      { type: "tag", name: "Tag One" },
      { type: "tag", name: "Tag Two", color: "#112233" },
    ]);
    const [tagOne, tagTwo] = tags.map(({ tagId }) => tagId);
    expect(tagOne).not.toBe("tag-1");
    expect(
      sprites.map(({ spriteId, tagIds }) => ({ spriteId, tagIds })),
    ).toEqual([
      { spriteId: "sprite-1", tagIds: [tagOne] },
      { spriteId: "sprite-2", tagIds: [tagOne, tagTwo] },
    ]);
    // The groups keep their ids, which previews pick sprites by.
    expect(spriteGroups.items).toEqual([
      { id: "group-1", name: "Group One", tags: [tagOne] },
      { id: "group-2", name: "Group Two", tags: [tagTwo] },
    ]);
    const commandIds = [
      character.commandId,
      ...tags.map(({ commandId }) => commandId),
      ...sprites.map(({ commandId }) => commandId),
      spriteGroups.commandId,
    ];
    expect(new Set(commandIds).size).toBe(commandIds.length);
  });

  it("keeps the tags on the entry that is committed, also once references are rewritten", () => {
    const created = plan(createSpriteTagManifest());
    const entry = created.entries.find(
      ({ sourceId }) => sourceId === "characters:character-1",
    );
    const rewritten = findCharacter(
      rewriteAssetImportPlanReferences({ resources: created.resources }),
    );

    expect(entry.characterSpriteTags.tags).toHaveLength(2);
    expect(rewritten.characterSpriteTags).toEqual(entry.characterSpriteTags);
  });

  it("carries tags without groups, and adds nothing for a character without tags", () => {
    const withoutGroups = createSpriteTagManifest();
    delete withoutGroups.repository.characters.items["character-1"]
      .spriteGroups;
    expect(
      findCharacter(plan(withoutGroups).resources).characterSpriteTags
        .spriteGroups,
    ).toBeUndefined();

    const withoutTags = createSpriteTagManifest();
    const character = withoutTags.repository.characters.items["character-1"];
    delete character.spriteGroups;
    delete character.spriteTags;
    for (const sprite of Object.values(character.sprites.items)) {
      delete sprite.tagIds;
    }
    const planned = plan(withoutTags);
    expect(findCharacter(planned.resources)).not.toHaveProperty(
      "characterSpriteTags",
    );
    // The same ids as the package gets without the schema that has tags.
    withoutTags.schema = "routevn.import-pack.v2";
    expect(plan(withoutTags).entries).toEqual(planned.entries);
  });

  it.each([
    [
      "a sprite's tag the character does not have",
      (character) => {
        character.sprites.items["sprite-1"].tagIds = ["tag-missing"];
      },
    ],
    [
      "a group's tag the character does not have",
      (character) => {
        character.spriteGroups[0].tags = ["tag-missing"];
      },
    ],
    [
      "sprite tags without the tags themselves",
      (character) => {
        delete character.spriteTags;
      },
    ],
    [
      "two tags of one name",
      (character) => {
        character.spriteTags.items["tag-2"].name = " tag one ";
      },
    ],
    [
      "a tag whose id is not its key",
      (character) => {
        character.spriteTags.items["tag-2"].id = "tag-other";
      },
    ],
    [
      "a tag left out of the tree",
      (character) => {
        character.spriteTags.tree.pop();
      },
    ],
    [
      "a tag with a field that is not a tag's",
      (character) => {
        character.spriteTags.items["tag-1"].scopeKey = "images";
      },
    ],
    [
      "two groups of one id",
      (character) => {
        character.spriteGroups[1].id = "group-1";
      },
    ],
    [
      "a tag whose color is not one",
      (character) => {
        character.spriteTags.items["tag-2"].color = "red";
      },
    ],
    [
      "a group without tags",
      (character) => {
        character.spriteGroups[0].tags = [];
      },
    ],
    [
      "tags on a folder of sprites",
      (character) => {
        character.sprites.items["sprite-3"].type = "folder";
        character.sprites.items["sprite-3"].tagIds = ["tag-1"];
      },
    ],
    [
      "a group without a name",
      (character) => {
        character.spriteGroups[0].name = "";
      },
    ],
  ])("rejects %s", (_name, change) => {
    const manifest = createSpriteTagManifest();
    change(manifest.repository.characters.items["character-1"]);

    expect(() => plan(manifest)).toThrow(
      expect.objectContaining({ name: "AssetImportPlanError" }),
    );
  });

  it("still leaves out a resource's own tags", () => {
    const manifest = createSpriteTagManifest();
    manifest.repository.characters.items["character-1"].tagIds = ["tag-1"];

    expect(() => plan(manifest)).toThrow(
      expect.objectContaining({ code: "unsupported_tag_scope" }),
    );
  });
});

describe("character sprites in packages", () => {
  // A character with an avatar, a sprite outside a folder, a folder with a
  // sprite and a subfolder, and a sprite with a thumbnail of its own.
  const createCharacterManifest = ({ avatar = true } = {}) => {
    const manifest = createManifest();
    const file = (id) => {
      manifest.repository.files.items[id] = {
        id,
        mimeType: "image/png",
        source: { url: `./files/${id}` },
      };
    };
    for (const id of [
      "file-avatar",
      "file-plain",
      "file-happy",
      "file-happy-thumbnail",
      "file-coat",
    ]) {
      file(id);
    }
    manifest.repository.files.items["file-happy"].size = 2048;
    const character = {
      id: "character-1",
      type: "character",
      name: "Character One",
      sprites: {
        items: {
          "folder-faces": { id: "folder-faces", type: "folder", name: "Faces" },
          "sprite-happy": {
            id: "sprite-happy",
            type: "image",
            name: "Happy",
            description: "A smile.",
            fileId: "file-happy",
            thumbnailFileId: "file-happy-thumbnail",
            width: 698,
            height: 945,
          },
          "folder-outfits": {
            id: "folder-outfits",
            type: "folder",
            name: "Outfits",
          },
          "sprite-coat": {
            id: "sprite-coat",
            type: "image",
            name: "Coat",
            fileId: "file-coat",
          },
          "sprite-plain": {
            id: "sprite-plain",
            type: "image",
            name: "Plain",
            fileId: "file-plain",
          },
        },
        tree: [
          {
            id: "folder-faces",
            children: [
              {
                id: "folder-outfits",
                children: [{ id: "sprite-coat", children: [] }],
              },
              { id: "sprite-happy", children: [] },
            ],
          },
          { id: "sprite-plain", children: [] },
        ],
      },
    };
    if (avatar) character.fileId = "file-avatar";
    manifest.repository.characters.items["character-1"] = character;
    manifest.repository.characters.tree[0].children = [{ id: "character-1" }];
    return manifest;
  };
  const plan = (manifest) => {
    let id = 0;
    return createAssetImportPlan({
      manifest,
      repositoryState: {},
      createId: () => `generated-${++id}`,
    });
  };
  const findCharacter = (resources) =>
    resources.find(({ sourceId }) => sourceId === "characters:character-1");

  it("lists a character's sprites outside a folder first, then each folder's under its path", () => {
    const character = findCharacter(plan(createCharacterManifest()).resources);

    expect(character.spriteCount).toBe(3);
    expect(character.spriteSections).toEqual([
      {
        id: undefined,
        folderIds: [],
        folderNames: [],
        sprites: [
          {
            id: "sprite-plain",
            name: "Plain",
            previewSourceId: "file-plain",
            largePreviewSourceId: "file-plain",
            fileType: "image/png",
          },
        ],
      },
      {
        id: "folder-faces",
        folderIds: ["folder-faces"],
        folderNames: ["Faces"],
        sprites: [
          {
            id: "sprite-happy",
            name: "Happy",
            description: "A smile.",
            previewSourceId: "file-happy-thumbnail",
            largePreviewSourceId: "file-happy",
            fileType: "image/png",
            fileSize: 2048,
            width: 698,
            height: 945,
          },
        ],
      },
      {
        id: "folder-outfits",
        folderIds: ["folder-faces", "folder-outfits"],
        folderNames: ["Faces", "Outfits"],
        sprites: [
          {
            id: "sprite-coat",
            name: "Coat",
            previewSourceId: "file-coat",
            largePreviewSourceId: "file-coat",
            fileType: "image/png",
          },
        ],
      },
    ]);
  });

  it("lists a character's folders and sprites as a tree for its page's explorer", () => {
    const character = findCharacter(plan(createCharacterManifest()).resources);

    expect(character.spriteExplorerItems).toEqual([
      {
        id: "folder-faces",
        type: "folder",
        name: "Faces",
        _level: 0,
        parentId: undefined,
        hasChildren: true,
      },
      {
        id: "folder-outfits",
        type: "folder",
        name: "Outfits",
        _level: 1,
        parentId: "folder-faces",
        hasChildren: true,
      },
      {
        id: "sprite-coat",
        type: "image",
        name: "Coat",
        _level: 2,
        parentId: "folder-outfits",
        hasChildren: false,
      },
      {
        id: "sprite-happy",
        type: "image",
        name: "Happy",
        _level: 1,
        parentId: "folder-faces",
        hasChildren: false,
      },
      {
        id: "sprite-plain",
        type: "image",
        name: "Plain",
        _level: 0,
        parentId: undefined,
        hasChildren: false,
      },
    ]);
  });

  it("lets the store preview every sprite's image and thumbnail", () => {
    const previewSourceIds = plan(createCharacterManifest()).previewFiles.map(
      ({ sourceId }) => sourceId,
    );

    expect(previewSourceIds).toEqual(
      expect.arrayContaining([
        "file-avatar",
        "file-plain",
        "file-happy",
        "file-happy-thumbnail",
        "file-coat",
      ]),
    );
  });

  it("shows a character's avatar on its card, or else its first sprite", () => {
    const withAvatar = findCharacter(plan(createCharacterManifest()).resources);
    expect(withAvatar.previewSourceId).toBe("file-avatar");
    expect(withAvatar.avatarSourceId).toBe("file-avatar");

    const withoutAvatar = findCharacter(
      plan(createCharacterManifest({ avatar: false })).resources,
    );
    expect(withoutAvatar.previewSourceId).toBe("file-plain");
    expect(withoutAvatar.previewKind).toBe("image");
    expect(withoutAvatar.previewMimeType).toBe("image/png");
    expect(withoutAvatar.avatarSourceId).toBeUndefined();
  });

  it("counts no sprites for a character without any", () => {
    const manifest = createCharacterManifest();
    delete manifest.repository.characters.items["character-1"].sprites;
    const character = findCharacter(plan(manifest).resources);

    expect(character.spriteCount).toBe(0);
    expect(character.spriteSections).toEqual([]);
    expect(character.spriteExplorerItems).toEqual([]);
    expect(character.previewSourceId).toBe("file-avatar");
  });
});
