import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BUNDLE_FORMAT_VERSION_V4,
  BUNDLE_HEADER_SIZE,
  BUNDLE_PLAYER_INDEX_HTML,
  BUNDLE_WEB_ICON_192_FILE_NAME,
  BUNDLE_WEB_ICON_512_FILE_NAME,
  BUNDLE_WEB_ICON_FILES,
  createBundleInstructions,
  createBundlePlayerIndexHtml,
  createBundleResult,
  createBundleWebManifest,
  createProjectExportService,
  normalizeExportFileEntries,
  parseBundle,
} from "../../src/deps/services/shared/projectExportService.js";

const originalFetch = globalThis.fetch;
const readRepositoryFile = (relativeUrl) =>
  readFileSync(fileURLToPath(new URL(relativeUrl, import.meta.url)), "utf8");
const webPlayerIndexHtml = readRepositoryFile("../../static/bundle/index.html");
const macosPlayerIndexHtml = readRepositoryFile(
  "../../scripts/player-templates/macos/index.html",
);
const windowsPlayerIndexHtml = readRepositoryFile(
  "../../scripts/player-templates/windows/index.html",
);
const macosPlayerBuildScript = readRepositoryFile(
  "../../scripts/build-macos-player-template.js",
);
const windowsPlayerBuildScript = readRepositoryFile(
  "../../scripts/build-windows-player-template.js",
);

describe("projectExportService", () => {
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("loads persistence in native players and custom chrome only on Windows", () => {
    expect(BUNDLE_PLAYER_INDEX_HTML).not.toContain("windowChrome.js");
    expect(BUNDLE_PLAYER_INDEX_HTML).not.toContain(
      "player-runtime-persistence-host.js",
    );
    expect(macosPlayerIndexHtml).not.toContain("windowChrome.js");
    expect(macosPlayerIndexHtml).toContain(
      '<script src="./player-runtime-persistence-host.js"></script>',
    );
    expect(
      macosPlayerIndexHtml.indexOf("player-runtime-persistence-host.js"),
    ).toBeLessThan(macosPlayerIndexHtml.indexOf("./main.js"));
    expect(windowsPlayerIndexHtml).toContain(
      '<script src="./windowChrome.js" defer></script>',
    );
    expect(windowsPlayerIndexHtml).toContain(
      '<script src="./player-runtime-persistence-host.js"></script>',
    );
    expect(windowsPlayerIndexHtml.indexOf("windowChrome.js")).toBeLessThan(
      windowsPlayerIndexHtml.indexOf("player-runtime-persistence-host.js"),
    );
    expect(
      windowsPlayerIndexHtml.indexOf("player-runtime-persistence-host.js"),
    ).toBeLessThan(windowsPlayerIndexHtml.indexOf("./main.js"));
    expect(
      windowsPlayerIndexHtml.replace(
        '  <script src="./windowChrome.js" defer></script>\n',
        "",
      ),
    ).toBe(macosPlayerIndexHtml);
  });

  it("stages dedicated desktop index documents instead of deriving the web document", () => {
    expect(macosPlayerBuildScript).toContain(
      '"scripts/player-templates/macos/index.html"',
    );
    expect(windowsPlayerBuildScript).toContain(
      '"scripts/player-templates/windows/index.html"',
    );
    expect(macosPlayerBuildScript).not.toContain("BUNDLE_PLAYER_INDEX_HTML");
    expect(windowsPlayerBuildScript).not.toContain("BUNDLE_PLAYER_INDEX_HTML");
  });

  it("keeps the loading and click-to-start surface only in the web player HTML", () => {
    for (const html of [BUNDLE_PLAYER_INDEX_HTML, webPlayerIndexHtml]) {
      expect(html).toContain('<body data-player-start="click">');
      expect(html).toContain('<span id="loading-label">Loading…</span>');
      const dom = new JSDOM(html);
      expect(
        dom.window.document.querySelector("#loading-progress").tagName,
      ).toBe("PROGRESS");
      expect(dom.window.document.querySelector("#loading-progress").value).toBe(
        0,
      );
      dom.window.close();
      expect(html).toContain('id="loading-start"');
      expect(html).toContain("disabled>Click to start</button>");
      expect(html).toContain("#loading.ready");
    }

    for (const html of [macosPlayerIndexHtml, windowsPlayerIndexHtml]) {
      expect(html).toContain('<body data-player-start="automatic">');
      expect(html).toContain('<div id="loading"></div>');
      expect(html).not.toContain('id="loading-progress"');
      expect(html).not.toContain("#loading.ready");
    }
  });

  it("sizes the player canvas within custom window chrome", () => {
    expect(BUNDLE_PLAYER_INDEX_HTML).toContain(
      "var(--rvn-app-viewport-height, 100vh)",
    );
  });

  it("delegates promptDistributionZipPath through the stable file-adapter contract", async () => {
    const promptDistributionZipPath = vi.fn(async () => undefined);
    const service = createProjectExportService({
      fileAdapter: {
        downloadBundle: vi.fn(),
        createDistributionZip: vi.fn(),
        createDistributionZipStreamed: vi.fn(),
        promptDistributionZipPath,
        createDistributionZipStreamedToPath: vi.fn(),
      },
      filePicker: {
        saveFilePicker: vi.fn(),
      },
      getCurrentReference: vi.fn(),
      getFileContent: vi.fn(),
    });

    await expect(
      service.promptDistributionZipPath("project-one"),
    ).resolves.toBeUndefined();
    expect(promptDistributionZipPath).toHaveBeenCalledWith({
      zipName: "project-one",
      options: {},
      filePicker: {
        saveFilePicker: expect.any(Function),
      },
    });
  });

  it("delegates createDistributionZipStreamedToPath through the stable file-adapter contract", async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: false,
    }));
    const createDistributionZipStreamedToPath = vi.fn(
      async ({ outputPath }) => outputPath,
    );
    const getCurrentReference = vi.fn(() => ({
      projectPath: "/tmp/project-1",
    }));
    const onProgress = vi.fn();
    const getFileContent = vi.fn();
    const service = createProjectExportService({
      fileAdapter: {
        downloadBundle: vi.fn(),
        createDistributionZip: vi.fn(),
        createDistributionZipStreamed: vi.fn(),
        promptDistributionZipPath: vi.fn(),
        createDistributionZipStreamedToPath,
      },
      filePicker: {
        saveFilePicker: vi.fn(),
      },
      getCurrentReference,
      getFileContent,
    });

    await expect(
      service.createDistributionZipStreamedToPath(
        {
          bundleMetadata: {
            project: {
              namespace: "project-one",
              iconFileId: "icon-1",
            },
          },
        },
        [{ fileId: "file-1", mimeType: "image/png" }],
        "/tmp/export.zip",
        { onProgress },
      ),
    ).resolves.toBe("/tmp/export.zip");
    expect(createDistributionZipStreamedToPath).toHaveBeenCalledWith({
      projectData: {
        bundleMetadata: {
          project: {
            namespace: "project-one",
            iconFileId: "icon-1",
          },
        },
      },
      fileEntries: [{ id: "file-1", mimeType: "image/png" }],
      outputPath: "/tmp/export.zip",
      options: { onProgress },
      staticFiles: {
        indexHtml: expect.any(String),
        manifestJson: expect.any(String),
        mainJs: undefined,
        webIconFileId: "icon-1",
        webIconFiles: BUNDLE_WEB_ICON_FILES,
      },
      getCurrentReference,
      getFileContent,
    });
  });

  it("delegates macOS application exports through the stable file-adapter contract", async () => {
    const promptMacosApplicationPath = vi.fn(async () => "/tmp/Game.app.zip");
    const getMacosExportAvailability = vi.fn(async () => ({
      application: true,
      templateAvailable: true,
      hostSupported: true,
    }));
    const createMacosApplicationToPath = vi.fn(async ({ outputPath }) => ({
      outputPath,
    }));
    const getCurrentReference = vi.fn(() => ({
      projectPath: "/tmp/project-1",
    }));
    const onProgress = vi.fn();
    const service = createProjectExportService({
      fileAdapter: {
        promptMacosApplicationPath,
        getMacosExportAvailability,
        createMacosApplicationToPath,
      },
      filePicker: {
        saveFilePicker: vi.fn(),
      },
      getCurrentReference,
      getFileContent: vi.fn(),
    });

    await expect(service.promptMacosApplicationPath("Game")).resolves.toBe(
      "/tmp/Game.app.zip",
    );
    await expect(service.getMacosExportAvailability()).resolves.toMatchObject({
      application: true,
    });
    await expect(
      service.createMacosApplicationToPath(
        { projectData: {} },
        [{ fileId: "image-1", mimeType: "image/png" }],
        "/tmp/Game.app.zip",
        {
          title: "Game",
          shortVersion: "1.0.3",
          bundleVersion: "4",
          applicationIdentifier: "vn.routevn.player.game",
          publisher: "Studio One",
          description: "A visual novel",
          copyright: "Copyright © 2026 Studio One",
          category: "public.app-category.games",
          iconFileId: "icon-1",
        },
        { onProgress },
      ),
    ).resolves.toEqual({ outputPath: "/tmp/Game.app.zip" });
    expect(createMacosApplicationToPath).toHaveBeenCalledWith({
      projectData: { projectData: {} },
      fileEntries: [{ id: "image-1", mimeType: "image/png" }],
      outputPath: "/tmp/Game.app.zip",
      title: "Game",
      shortVersion: "1.0.3",
      bundleVersion: "4",
      applicationIdentifier: "vn.routevn.player.game",
      publisher: "Studio One",
      description: "A visual novel",
      copyright: "Copyright © 2026 Studio One",
      category: "public.app-category.games",
      iconFileId: "icon-1",
      options: { onProgress },
      getCurrentReference,
    });
  });

  it("delegates notarized macOS export to the file adapter", async () => {
    const result = { status: "completed", outputPath: "/tmp/Game.app.zip" };
    const requirements = { xcode: { status: "ready" }, teams: [] };
    const fileAdapter = {
      getMacosNotarizationRequirements: vi.fn(async () => requirements),
      exportNotarizedMacosApplication: vi.fn(async () => result),
      cancelMacosNotarization: vi.fn(async () => {}),
      finishMacosNotarization: vi.fn(async () => result),
      listMacosNotarizations: vi.fn(async () => [
        { id: "2-1", projectId: "project-1", versionId: "version-2" },
        { id: "1-1", projectId: "project-2", versionId: "version-1" },
      ]),
    };
    const getCurrentReference = vi.fn();
    const onProgress = vi.fn();
    const service = createProjectExportService({
      fileAdapter,
      filePicker: { saveFilePicker: vi.fn() },
      getCurrentReference,
      getFileContent: vi.fn(),
    });
    const metadata = {
      projectId: "project-1",
      versionId: "version-1",
      title: "Game",
      shortVersion: "1.0.3",
      bundleVersion: "4",
      applicationIdentifier: "com.example.game",
      iconFileId: "icon-1",
      teamId: "ABCDE12345",
    };

    expect(await service.getMacosNotarizationRequirements()).toBe(requirements);
    expect(
      await service.exportNotarizedMacosApplication(
        { projectData: {} },
        [{ fileId: "image-1", mimeType: "image/png" }],
        "/tmp/Game.app.zip",
        metadata,
        { onProgress },
      ),
    ).toBe(result);
    expect(fileAdapter.exportNotarizedMacosApplication).toHaveBeenCalledWith({
      projectData: { projectData: {} },
      fileEntries: [{ id: "image-1", mimeType: "image/png" }],
      outputPath: "/tmp/Game.app.zip",
      ...metadata,
      options: { onProgress },
      getCurrentReference,
    });
    await service.cancelMacosNotarization();
    expect(fileAdapter.cancelMacosNotarization).toHaveBeenCalledTimes(1);

    // Other projects' games are not this project's to finish.
    expect(await service.listMacosNotarizations("project-1")).toEqual([
      { id: "2-1", projectId: "project-1", versionId: "version-2" },
    ]);
    expect(
      await service.finishMacosNotarization(
        { id: "2-1", outputPath: "/tmp/Game.app.zip" },
        { onProgress },
      ),
    ).toBe(result);
    expect(fileAdapter.finishMacosNotarization).toHaveBeenCalledWith({
      id: "2-1",
      outputPath: "/tmp/Game.app.zip",
      options: { onProgress },
    });
  });

  it("reports that hosts without the exporter cannot notarize", async () => {
    const service = createProjectExportService({
      fileAdapter: {},
      filePicker: { saveFilePicker: vi.fn() },
      getCurrentReference: vi.fn(),
      getFileContent: vi.fn(),
    });
    expect(await service.getMacosNotarizationRequirements()).toEqual({
      xcode: { status: "unsupportedHost" },
      teams: [],
    });
    expect(await service.listMacosNotarizations("project-1")).toEqual([]);
  });

  it("delegates all Windows release metadata through the stable file-adapter contract", async () => {
    const createWindowsPortableExecutableToPath = vi.fn(async () => ({
      outputPath: "/tmp/Game.exe",
    }));
    const createWindowsInstallerToPath = vi.fn(async () => ({
      outputPath: "/tmp/Game Setup.exe",
    }));
    const getCurrentReference = vi.fn(() => ({
      projectPath: "/tmp/project-1",
    }));
    const service = createProjectExportService({
      fileAdapter: {
        createWindowsPortableExecutableToPath,
        createWindowsInstallerToPath,
      },
      filePicker: {
        saveFilePicker: vi.fn(),
      },
      getCurrentReference,
      getFileContent: vi.fn(),
    });
    const metadata = {
      title: "Game",
      version: "1.0.0.4",
      applicationIdentifier: "vn.routevn.player.game",
      publisher: "Studio One",
      description: "A visual novel",
      copyright: "Copyright © 2026 Studio One",
      iconFileId: "icon-1",
    };
    const onProgress = vi.fn();

    await service.createWindowsPortableExecutableToPath(
      { projectData: {} },
      [{ fileId: "image-1", mimeType: "image/png" }],
      "/tmp/Game.exe",
      metadata,
      { onProgress },
    );
    await service.createWindowsInstallerToPath(
      { projectData: {} },
      [{ fileId: "image-1", mimeType: "image/png" }],
      "/tmp/Game Setup.exe",
      metadata,
    );

    const expectedPayload = {
      projectData: { projectData: {} },
      fileEntries: [{ id: "image-1", mimeType: "image/png" }],
      outputPath: expect.any(String),
      ...metadata,
      getCurrentReference,
    };
    expect(createWindowsPortableExecutableToPath).toHaveBeenCalledWith({
      ...expectedPayload,
      options: { onProgress },
    });
    expect(createWindowsInstallerToPath).toHaveBeenCalledWith({
      ...expectedPayload,
      options: {},
    });
  });

  it("normalizes export file entries into stable id/mime objects", () => {
    expect(
      normalizeExportFileEntries([
        { fileId: "file-2", mimeType: "image/png" },
        { id: "file-2" },
        { id: "file-3", mime: "font/ttf" },
        { fileId: "file-4" },
      ]),
    ).toEqual([
      { id: "file-2", mimeType: "image/png" },
      { id: "file-3", mimeType: "font/ttf" },
      { id: "file-4" },
    ]);
  });

  it("stores project title and icon metadata in bundle instructions", () => {
    expect(
      createBundleInstructions({
        projectData: {},
        project: {
          namespace: "project-one",
          title: "Project One",
          iconFileId: "icon-1",
        },
      }).bundleMetadata.project,
    ).toEqual({
      namespace: "project-one",
      title: "Project One",
      iconFileId: "icon-1",
    });
  });

  it("renders Web application metadata with fixed colors", () => {
    const project = {
      namespace: "project-one",
      title: "Project One",
      iconFileId: "icon-1",
    };
    const instructions = createBundleInstructions({ projectData: {}, project });

    expect(instructions.bundleMetadata.project).toEqual(project);

    const indexHtml = createBundlePlayerIndexHtml({
      title: project.title,
      iconFileName512: BUNDLE_WEB_ICON_512_FILE_NAME,
    });
    expect(indexHtml).toContain("<title>Project One</title>");
    expect(indexHtml).toContain(
      '<meta name="application-name" content="Project One" />',
    );
    expect(indexHtml).not.toContain('<meta name="description"');
    expect(indexHtml).toContain(
      '<meta name="theme-color" content="#000000" />',
    );
    expect(indexHtml).toContain("background: #000000;");
    expect(indexHtml).toContain(
      `<link rel="icon" href="./${BUNDLE_WEB_ICON_512_FILE_NAME}" />`,
    );

    const manifest = JSON.parse(
      createBundleWebManifest({
        title: project.title,
        iconFileName192: BUNDLE_WEB_ICON_192_FILE_NAME,
        iconFileName512: BUNDLE_WEB_ICON_512_FILE_NAME,
      }),
    );
    expect(manifest).toMatchObject({
      name: "Project One",
      short_name: "Project One",
      theme_color: "#000000",
      background_color: "#000000",
      icons: [
        {
          src: `./${BUNDLE_WEB_ICON_192_FILE_NAME}`,
          sizes: "192x192",
          type: "image/png",
          purpose: "any",
        },
        {
          src: `./${BUNDLE_WEB_ICON_512_FILE_NAME}`,
          sizes: "512x512",
          type: "image/png",
          purpose: "any",
        },
      ],
    });
    expect(manifest).not.toHaveProperty("description");
  });

  it("leaves the Web player page unchanged without screen backgrounds", () => {
    const indexHtml = createBundlePlayerIndexHtml({ title: "Project One" });

    expect(indexHtml).toContain('<div id="loading">');
    expect(indexHtml).not.toContain("modulepreload");
    expect(indexHtml).not.toContain("background-image");
    expect(indexHtml).not.toContain("__ROUTEVN_");
  });

  it("inlines the Web screen backgrounds into the player page", () => {
    const loadingBackgroundDataUrl = "data:image/jpeg;base64,TE9BRElORw==";
    const startBackgroundDataUrl = "data:image/jpeg;base64,U1RBUlQ=";
    const indexHtml = createBundlePlayerIndexHtml({
      title: "Project One",
      loadingBackgroundDataUrl,
      startBackgroundDataUrl,
    });
    const dom = new JSDOM(indexHtml);
    const { document } = dom.window;

    expect(document.querySelector("#loading").className).toBe(
      "has-loading-background has-start-background",
    );
    expect(indexHtml).toContain(
      `#loading-background { background-image: url("${loadingBackgroundDataUrl}"); }`,
    );
    expect(indexHtml).toContain(
      `#loading-start-background { background-image: url("${startBackgroundDataUrl}"); }`,
    );
    expect(
      document.querySelector('link[rel="modulepreload"]').getAttribute("href"),
    ).toBe("./main.js");
    expect(indexHtml).not.toContain("__ROUTEVN_");
    dom.window.close();
  });

  it("uses the default fade durations for missing or invalid values", () => {
    const indexHtml = createBundlePlayerIndexHtml({
      startBackgroundDataUrl: "data:image/png;base64,U1RBUlQ=",
      loadingFadeDuration: "abc",
    });

    expect(indexHtml).toContain(
      'style="--loading-fade-duration: 0ms; --start-fade-duration: 0ms"',
    );
  });

  it("keeps the start prompt when only a loading background is set", () => {
    const indexHtml = createBundlePlayerIndexHtml({
      loadingBackgroundDataUrl: "data:image/png;base64,TE9BRElORw==",
    });
    const dom = new JSDOM(indexHtml);

    expect(dom.window.document.querySelector("#loading").className).toBe(
      "has-loading-background",
    );
    expect(indexHtml).not.toContain("#loading-start-background { background");
    dom.window.close();
  });

  it("rejects screen backgrounds that are not plain image data", () => {
    expect(() =>
      createBundlePlayerIndexHtml({
        loadingBackgroundDataUrl:
          'data:image/png;base64,AAAA"); } </style><script>alert(1)</script>',
      }),
    ).toThrow("The Web screen background is not a supported image.");
    expect(() =>
      createBundlePlayerIndexHtml({
        startBackgroundDataUrl: "data:image/svg+xml;base64,AAAA",
      }),
    ).toThrow("The Web screen background is not a supported image.");
  });

  it("reads and re-encodes the selected Web screen backgrounds for export", async () => {
    const blob = { size: 4 };
    globalThis.fetch = vi.fn(async (url) => {
      if (url === "/bundle/main.js") {
        return { ok: false };
      }
      return { ok: true, blob: async () => blob };
    });
    const revoke = vi.fn();
    const getFileContent = vi.fn(async (fileId) => ({
      url: `blob:${fileId}`,
      revoke,
    }));
    const createImageDataUrl = vi.fn(async () => ({
      dataUrl: "data:image/jpeg;base64,U0NSRUVO",
      width: 1920,
      height: 1080,
    }));
    const createDistributionZipStreamedToPath = vi.fn(
      async ({ outputPath }) => outputPath,
    );
    const service = createProjectExportService({
      fileAdapter: { createDistributionZipStreamedToPath },
      getFileContent,
      createImageDataUrl,
    });

    await service.createDistributionZipStreamedToPath(
      {},
      [],
      "/tmp/export.zip",
      {
        webScreens: {
          loadingBackgroundFileId: "background-1",
          startBackgroundFileId: "background-1",
          loadingFadeDuration: 1200,
          startFadeDuration: 0,
        },
      },
    );

    // The same file used for both screens is read once.
    expect(getFileContent).toHaveBeenCalledTimes(1);
    expect(getFileContent).toHaveBeenCalledWith("background-1");
    expect(createImageDataUrl).toHaveBeenCalledWith(blob);
    expect(revoke).toHaveBeenCalledTimes(1);
    const { staticFiles } =
      createDistributionZipStreamedToPath.mock.calls[0][0];
    expect(staticFiles.indexHtml).toContain(
      '#loading-background { background-image: url("data:image/jpeg;base64,U0NSRUVO"); }',
    );
    expect(staticFiles.indexHtml).toContain(
      'class="has-loading-background has-start-background" style="--loading-fade-duration: 1200ms; --start-fade-duration: 0ms; --loading-art-ratio: 1.7778"',
    );
  });

  it("fails the export when a Web screen background cannot be read", async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: false }));
    const createDistributionZipStreamedToPath = vi.fn();
    const service = createProjectExportService({
      fileAdapter: { createDistributionZipStreamedToPath },
      getFileContent: vi.fn(async () => ({ url: "blob:background-1" })),
      createImageDataUrl: vi.fn(),
    });

    await expect(
      service.createDistributionZipStreamedToPath({}, [], "/tmp/export.zip", {
        webScreens: { loadingBackgroundFileId: "background-1" },
      }),
    ).rejects.toThrow("The Web screen background could not be read.");
    expect(createDistributionZipStreamedToPath).not.toHaveBeenCalled();
  });

  it("stores repeated raw assets once in bundle format v4", async () => {
    const repeatedBytes = Uint8Array.from(
      Array.from({ length: 160 * 1024 }, (_, index) => index % 251),
    );
    const { bundle } = await createBundleResult(
      {
        projectData: {
          story: {
            initialSceneId: "scene-1",
            scenes: {
              "scene-1": {
                initialSectionId: "section-1",
                sections: {
                  "section-1": {
                    lines: [],
                  },
                },
              },
            },
          },
        },
      },
      {
        "file-a": {
          buffer: repeatedBytes,
          mime: "application/octet-stream",
        },
        "file-b": {
          buffer: repeatedBytes,
          mime: "application/octet-stream",
        },
      },
    );

    const parsed = await parseBundle(bundle);

    expect(parsed.version).toBe(4);
    expect(parsed.manifest.assets["file-a"].chunks).toEqual(
      parsed.manifest.assets["file-b"].chunks,
    );
    expect(parsed.manifest.assets["file-a"].encoding).toBe("raw");
    expect(parsed.manifest.assets["file-a"].chunks).toHaveLength(1);
    const totalChunkReferences =
      Object.values(parsed.manifest.assets).reduce(
        (sum, asset) => sum + (asset?.chunks?.length ?? 0),
        0,
      ) + (parsed.manifest.instructions?.chunks?.length ?? 0);
    expect(Object.keys(parsed.manifest.chunks).length).toBeLessThan(
      totalChunkReferences,
    );
    expect(Array.from(parsed.assets["file-a"].buffer)).toEqual(
      Array.from(repeatedBytes),
    );
    expect(Array.from(parsed.assets["file-b"].buffer)).toEqual(
      Array.from(repeatedBytes),
    );
  });

  it("stores non-identical raw assets separately in bundle format v4", async () => {
    const baseBytes = Uint8Array.from(
      Array.from({ length: 96 * 1024 }, (_, index) => index % 251),
    );
    const variantBytes = Uint8Array.from(
      Array.from({ length: 96 * 1024 }, (_, index) => (index * 7) % 251),
    );

    const { bundle } = await createBundleResult(
      {
        projectData: {
          story: {
            initialSceneId: "scene-1",
            scenes: {
              "scene-1": {
                initialSectionId: "section-1",
                sections: {
                  "section-1": {
                    lines: [],
                  },
                },
              },
            },
          },
        },
      },
      {
        base: {
          buffer: baseBytes,
          mime: "application/octet-stream",
        },
        shifted: {
          buffer: variantBytes,
          mime: "application/octet-stream",
        },
      },
    );

    const parsed = await parseBundle(bundle);
    const baseChunks = parsed.manifest.assets.base.chunks;
    const shiftedChunks = parsed.manifest.assets.shifted.chunks;

    expect(baseChunks).toHaveLength(1);
    expect(shiftedChunks).toHaveLength(1);
    expect(baseChunks).not.toEqual(shiftedChunks);
    expect(Array.from(parsed.assets.base.buffer)).toEqual(
      Array.from(baseBytes),
    );
    expect(Array.from(parsed.assets.shifted.buffer)).toEqual(
      Array.from(variantBytes),
    );
  });

  it("parses bundle format v4 diced-image assets with atlas payloads", async () => {
    const textEncoder = new TextEncoder();
    const rawAssetChunk = Uint8Array.from([1, 2, 3]);
    const atlasChunk = Uint8Array.from([9, 8, 7, 6]);
    const instructionsChunk = textEncoder.encode(
      JSON.stringify({
        projectData: {
          story: {
            initialSceneId: "scene-1",
            scenes: {
              "scene-1": {
                initialSectionId: "section-1",
                sections: {
                  "section-1": {
                    lines: [],
                  },
                },
              },
            },
          },
        },
      }),
    );
    const manifest = {
      chunking: {
        algorithm: "none",
        mode: "whole-file-only",
      },
      imageOptimization: {
        algorithm: "sprite-dicing",
        eligibleMimeTypes: ["image/png", "image/jpeg", "image/webp"],
        grouping: "decoded-image-dimensions",
        unitSize: 64,
        padding: 0,
        trimTransparent: false,
        atlasSizeLimit: 2048,
        ppu: 1,
        pivot: { x: 0, y: 0 },
      },
      chunks: {
        "chunk-raw": {
          start: 0,
          length: rawAssetChunk.byteLength,
          sha256: "chunk-raw",
        },
        "chunk-atlas": {
          start: rawAssetChunk.byteLength,
          length: atlasChunk.byteLength,
          sha256: "chunk-atlas",
        },
        "chunk-instructions": {
          start: rawAssetChunk.byteLength + atlasChunk.byteLength,
          length: instructionsChunk.byteLength,
          sha256: "chunk-instructions",
        },
      },
      assets: {
        rawAsset: {
          encoding: "raw",
          mime: "application/octet-stream",
          size: rawAssetChunk.byteLength,
          chunks: ["chunk-raw"],
        },
        dicedAsset: {
          encoding: "diced-image",
          mime: "image/png",
          size: 16,
          width: 2,
          height: 2,
          atlasId: "atlas-1",
          vertices: [
            { x: 0, y: 0 },
            { x: 2, y: 0 },
            { x: 2, y: 2 },
            { x: 0, y: 2 },
          ],
          uvs: [
            { u: 0, v: 0 },
            { u: 1, v: 0 },
            { u: 1, v: 1 },
            { u: 0, v: 1 },
          ],
          indices: [0, 1, 2, 0, 2, 3],
          rect: { x: 0, y: 0, width: 2, height: 2 },
          pivot: { x: 0, y: 0 },
        },
      },
      atlases: {
        "atlas-1": {
          mime: "image/png",
          size: atlasChunk.byteLength,
          chunks: ["chunk-atlas"],
        },
      },
      instructions: {
        mime: "application/json",
        size: instructionsChunk.byteLength,
        chunks: ["chunk-instructions"],
      },
    };
    const manifestBytes = textEncoder.encode(JSON.stringify(manifest));
    const bundle = new Uint8Array(
      BUNDLE_HEADER_SIZE +
        manifestBytes.byteLength +
        rawAssetChunk.byteLength +
        atlasChunk.byteLength +
        instructionsChunk.byteLength,
    );

    bundle[0] = BUNDLE_FORMAT_VERSION_V4;
    new DataView(bundle.buffer).setUint32(1, manifestBytes.byteLength, false);
    bundle.set(manifestBytes, BUNDLE_HEADER_SIZE);
    bundle.set(rawAssetChunk, BUNDLE_HEADER_SIZE + manifestBytes.byteLength);
    bundle.set(
      atlasChunk,
      BUNDLE_HEADER_SIZE + manifestBytes.byteLength + rawAssetChunk.byteLength,
    );
    bundle.set(
      instructionsChunk,
      BUNDLE_HEADER_SIZE +
        manifestBytes.byteLength +
        rawAssetChunk.byteLength +
        atlasChunk.byteLength,
    );

    const parsed = await parseBundle(bundle);

    expect(parsed.version).toBe(4);
    expect(Array.from(parsed.assets.rawAsset.buffer)).toEqual(
      Array.from(rawAssetChunk),
    );
    expect(parsed.assets.dicedAsset).toMatchObject({
      encoding: "diced-image",
      atlasId: "atlas-1",
      width: 2,
      height: 2,
      indices: [0, 1, 2, 0, 2, 3],
    });
    expect(Array.from(parsed.atlases["atlas-1"].buffer)).toEqual(
      Array.from(atlasChunk),
    );
    expect(parsed.instructions.projectData.story.initialSceneId).toBe(
      "scene-1",
    );
  });
});

it("reports Android export unavailable for adapters without the capability", async () => {
  const service = createProjectExportService({ fileAdapter: {} });
  expect(await service.getAndroidExportAvailability()).toEqual({
    available: false,
  });
});

it.each([
  [1080, 1920, "portrait"],
  [1920, 1080, "landscape"],
])(
  "derives Android orientation in the shared facade (%s × %s)",
  async (width, height, orientation) => {
    const fileAdapter = {
      getAndroidExportAvailability: vi.fn(async () => ({ available: true })),
      promptAndroidApkPath: vi.fn(),
      createAndroidApkToPath: vi.fn(async () => ({
        outputPath: "/exports/project.apk",
      })),
    };
    const filePicker = {};
    const getCurrentReference = () => ({
      projectPath: "/projects/project-one",
    });
    const service = createProjectExportService({
      fileAdapter,
      filePicker,
      getCurrentReference,
    });
    const projectData = { projectData: { screen: { width, height } } };
    const metadata = {
      applicationName: "Project One",
      applicationId: "com.example.project_one",
      versionName: "1.2.3",
      versionCode: 42,
      iconFileId: "icon-1",
      adaptiveIconFileId: "adaptive-1",
      splashIconFileId: "splash-1",
      iconBackgroundColor: "#FFFFFF",
      splashBackgroundColor: "#000000",
    };
    expect(await service.getAndroidExportAvailability()).toEqual({
      available: true,
    });
    await service.promptAndroidApkPath(
      { defaultFileName: "project.apk" },
      { title: "Save One" },
    );
    expect(fileAdapter.promptAndroidApkPath).toHaveBeenCalledWith({
      defaultFileName: "project.apk",
      options: { title: "Save One" },
      filePicker,
    });
    await service.createAndroidApkToPath(
      projectData,
      [{ fileId: "image-1", mimeType: "image/png" }],
      "/exports/project.apk",
      metadata,
    );
    expect(fileAdapter.createAndroidApkToPath).toHaveBeenCalledWith({
      projectData,
      fileEntries: [{ id: "image-1", mimeType: "image/png" }],
      outputPath: "/exports/project.apk",
      ...metadata,
      orientation,
      options: {},
      getCurrentReference,
    });
    const withoutOptionalIcons = { ...metadata };
    delete withoutOptionalIcons.adaptiveIconFileId;
    delete withoutOptionalIcons.splashIconFileId;
    await service.createAndroidApkToPath(
      projectData,
      [],
      "/exports/project.apk",
      withoutOptionalIcons,
    );
    expect(fileAdapter.createAndroidApkToPath).toHaveBeenLastCalledWith(
      expect.objectContaining({
        adaptiveIconFileId: undefined,
        splashIconFileId: undefined,
      }),
    );
  },
);

it("passes an App Bundle export to the adapter with the APK fields and the key", async () => {
  const fileAdapter = {
    promptAndroidBundlePath: vi.fn(async () => "/exports/project.aab"),
    createAndroidBundleToPath: vi.fn(async () => ({
      outputPath: "/exports/project.aab",
    })),
  };
  const filePicker = {};
  const getCurrentReference = () => ({ projectPath: "/projects/project-one" });
  const service = createProjectExportService({
    fileAdapter,
    filePicker,
    getCurrentReference,
  });
  await service.promptAndroidBundlePath(
    { defaultFileName: "project.aab" },
    { title: "Save One" },
  );
  expect(fileAdapter.promptAndroidBundlePath).toHaveBeenCalledWith({
    defaultFileName: "project.aab",
    options: { title: "Save One" },
    filePicker,
  });
  const projectData = {
    projectData: { screen: { width: 1920, height: 1080 } },
  };
  const signingKey = { certificateSha256: "a".repeat(64) };
  await service.createAndroidBundleToPath(
    projectData,
    [{ fileId: "image-1", mimeType: "image/png" }],
    "/exports/project.aab",
    {
      applicationName: "Project One",
      applicationId: "com.example.project_one",
      versionName: "1.2.3",
      versionCode: 42,
      iconFileId: "icon-1",
      iconBackgroundColor: "#FFFFFF",
      splashBackgroundColor: "#000000",
      signingKey,
    },
  );
  expect(fileAdapter.createAndroidBundleToPath).toHaveBeenCalledWith(
    expect.objectContaining({
      fileEntries: [{ id: "image-1", mimeType: "image/png" }],
      outputPath: "/exports/project.aab",
      applicationId: "com.example.project_one",
      orientation: "landscape",
      signingKey,
      getCurrentReference,
    }),
  );
});
