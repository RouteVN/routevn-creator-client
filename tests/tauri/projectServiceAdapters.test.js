import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  exists: vi.fn(),
  join: vi.fn(),
  mkdir: vi.fn(async () => {}),
  writeFile: vi.fn(async () => {}),
  readFile: vi.fn(),
  readDir: vi.fn(async () => []),
  resolveResource: vi.fn(),
  convertFileSrc: vi.fn((value) => value),
  invoke: vi.fn(async () => {}),
  channels: [],
  connection: {
    init: vi.fn(async () => {}),
    select: vi.fn(async () => []),
    execute: vi.fn(async () => {}),
  },
  getManagedSqliteConnection: vi.fn(),
  createPersistedTauriProjectStore: vi.fn(),
  loadTemplate: vi.fn(),
  getTemplateFiles: vi.fn(async () => []),
  resolveProjectResolutionForWrite: vi.fn(),
  scaleTemplateProjectStateForResolution: vi.fn(),
  createProjectCreateRepositoryEvent: vi.fn(),
  createProjectCollabService: vi.fn(),
  createWebSocketTransport: vi.fn(),
  applyCommandToRepository: vi.fn(),
  commandToSyncEvent: vi.fn(),
  fileTypeFromBuffer: vi.fn(),
  createSquareCroppedImageFile: vi.fn(),
  getImageDimensions: vi.fn(),
}));

vi.mock("file-type", () => ({
  fileTypeFromBuffer: mocked.fileTypeFromBuffer,
}));

vi.mock("../../src/deps/clients/web/fileProcessors.js", () => ({
  createSquareCroppedImageFile: mocked.createSquareCroppedImageFile,
  getImageDimensions: mocked.getImageDimensions,
}));

vi.mock("@tauri-apps/plugin-fs", () => ({
  mkdir: mocked.mkdir,
  writeFile: mocked.writeFile,
  readFile: mocked.readFile,
  readDir: mocked.readDir,
  exists: mocked.exists,
}));

vi.mock("@tauri-apps/api/path", () => ({
  join: mocked.join,
  resolveResource: mocked.resolveResource,
}));

vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    constructor() {
      mocked.channels.push(this);
    }

    set onmessage(handler) {
      this.messageHandler = handler;
    }
  },
  convertFileSrc: mocked.convertFileSrc,
  invoke: mocked.invoke,
}));

vi.mock("../../src/deps/clients/tauri/sqliteConnectionManager.js", () => ({
  getManagedSqliteConnection: mocked.getManagedSqliteConnection,
}));

vi.mock("../../src/deps/services/tauri/collabClientStore.js", () => ({
  PROJECT_DB_NAME: "project.db",
  createPersistedTauriProjectStore: mocked.createPersistedTauriProjectStore,
  evictPersistedTauriProjectStoreCache: vi.fn(async () => {}),
}));

vi.mock(
  "../../src/deps/services/shared/collab/createProjectCollabService.js",
  () => ({
    createProjectCollabService: mocked.createProjectCollabService,
  }),
);

vi.mock(
  "../../src/deps/services/web/collab/createWebSocketTransport.js",
  () => ({
    createWebSocketTransport: mocked.createWebSocketTransport,
  }),
);

vi.mock("../../src/deps/services/shared/collab/mappers.js", () => ({
  commandToSyncEvent: mocked.commandToSyncEvent,
}));

vi.mock("../../src/deps/services/shared/projectRepository.js", async () => {
  const actual = await vi.importActual(
    "../../src/deps/services/shared/projectRepository.js",
  );

  return {
    ...actual,
    applyCommandToRepository: mocked.applyCommandToRepository,
    assertSupportedProjectState: vi.fn(),
    createProjectCreateRepositoryEvent:
      mocked.createProjectCreateRepositoryEvent,
  };
});

vi.mock("../../src/deps/clients/web/templateLoader.js", () => ({
  loadTemplate: mocked.loadTemplate,
  getTemplateFiles: mocked.getTemplateFiles,
}));

vi.mock("../../src/internal/projectResolution.js", () => ({
  DEFAULT_PROJECT_RESOLUTION: {
    width: 1280,
    height: 720,
  },
  requireProjectResolution: vi.fn(),
  resolveProjectResolutionForWrite: mocked.resolveProjectResolutionForWrite,
  scaleTemplateProjectStateForResolution:
    mocked.scaleTemplateProjectStateForResolution,
}));

import { createTauriProjectServiceAdapters } from "../../src/deps/services/tauri/projectServiceAdapters.js";
import { initialProjectData } from "../../src/deps/services/shared/projectRepository.js";
import { expectInitializedProjectStorageContract } from "../support/projectInitializationContract.js";

const createSessionMock = () => ({
  start: vi.fn(async () => {}),
  stop: vi.fn(async () => {}),
  submitEvent: vi.fn(async () => {}),
  syncNow: vi.fn(async () => {}),
  flushDrafts: vi.fn(async () => {}),
  setOnlineTransport: vi.fn(async () => {}),
  getActor: vi.fn(() => ({
    userId: "user-1",
    clientId: "client-1",
  })),
});

const createMacosApplicationExportOptions = (overrides = {}) => {
  const options = {
    projectData: {},
    fileEntries: [],
    outputPath: "/exports/Game.app.zip",
    title: "Game",
    shortVersion: "1.0.3",
    bundleVersion: "4",
    applicationIdentifier: "vn.routevn.player.game",
    publisher: "Studio One",
    description: "A visual novel",
    copyright: "Copyright © 2026 Studio One",
    category: "public.app-category.games",
    iconFileId: "icon-1",
    getCurrentReference: () => ({
      projectPath: "/projects/demo",
      cacheKey: "/projects/demo",
    }),
  };
  Object.assign(options, overrides);
  return options;
};

const createRemoteSceneCreateCommand = ({ schemaVersion = 1 } = {}) => ({
  id: "cmd-scene-1",
  partition: "m",
  projectId: "project-1",
  actor: {
    userId: "user-2",
    clientId: "client-2",
  },
  clientTs: 1,
  schemaVersion,
  type: "scene.create",
  payload: {
    sceneId: "scene-1",
    data: {
      name: "Scene 1",
    },
  },
});

describe("tauri project service adapters preflight reads", () => {
  beforeEach(() => {
    mocked.exists.mockReset();
    mocked.join.mockReset();
    mocked.mkdir.mockClear();
    mocked.writeFile.mockClear();
    mocked.readFile.mockReset();
    mocked.readDir.mockReset();
    mocked.readDir.mockResolvedValue([]);
    mocked.resolveResource.mockReset();
    mocked.convertFileSrc.mockClear();
    mocked.invoke.mockReset();
    mocked.channels.length = 0;
    mocked.connection.init.mockClear();
    mocked.connection.select.mockReset();
    mocked.connection.execute.mockReset();
    mocked.getManagedSqliteConnection.mockReset();
    mocked.createPersistedTauriProjectStore.mockReset();
    mocked.loadTemplate.mockReset();
    mocked.getTemplateFiles.mockReset();
    mocked.resolveProjectResolutionForWrite.mockReset();
    mocked.scaleTemplateProjectStateForResolution.mockReset();
    mocked.createProjectCreateRepositoryEvent.mockReset();
    mocked.createProjectCollabService.mockReset();
    mocked.createWebSocketTransport.mockReset();
    mocked.applyCommandToRepository.mockReset();
    mocked.commandToSyncEvent.mockReset();
    mocked.fileTypeFromBuffer.mockReset();
    mocked.createSquareCroppedImageFile.mockReset();
    mocked.getImageDimensions.mockReset();

    mocked.join.mockImplementation(async (...parts) => parts.join("/"));
    mocked.getManagedSqliteConnection.mockReturnValue(mocked.connection);
    mocked.getTemplateFiles.mockResolvedValue([]);
    mocked.invoke.mockResolvedValue(undefined);
    mocked.fileTypeFromBuffer.mockResolvedValue({
      ext: "png",
      mime: "image/png",
    });
    mocked.getImageDimensions.mockResolvedValue({ width: 512, height: 512 });
    mocked.createSquareCroppedImageFile.mockImplementation(
      async () => new Blob([Uint8Array.from([4, 5, 6])], { type: "image/png" }),
    );
    mocked.createWebSocketTransport.mockReturnValue({
      kind: "transport",
    });
    mocked.commandToSyncEvent.mockImplementation((command) => ({
      id: command?.id,
      partition: command?.partition,
      projectId: command?.projectId,
      type: command?.type,
      schemaVersion: command?.schemaVersion,
      payload: structuredClone(command?.payload),
      clientTs: command?.clientTs,
      meta: structuredClone(command?.meta ?? {}),
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("checks the project volume before importing a pack", async () => {
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: vi.fn(),
      creatorVersion: 1,
    });
    mocked.invoke.mockResolvedValueOnce(12345);
    expect(
      await fileAdapter.getAvailableImportBytes({
        projectPath: "/projects/one",
      }),
    ).toBe(12345);
    expect(mocked.invoke).toHaveBeenCalledWith("project_available_bytes", {
      projectPath: "/projects/one",
    });
  });

  it("rejects invalid project file ids before resolving tauri file paths", async () => {
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });

    await expect(
      fileAdapter.getFileContent({
        fileId: "../project.db",
        getCurrentReference: () => ({
          projectPath: "/projects/project-two",
          cacheKey: "/projects/project-two",
        }),
      }),
    ).rejects.toThrow("Project file id is invalid.");

    expect(mocked.join).not.toHaveBeenCalled();
  });

  it("serves video file content through the project media server when available", async () => {
    mocked.exists.mockResolvedValue(true);
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
      projectMediaOrigin: "http://127.0.0.1:42123",
    });

    const result = await fileAdapter.getFileContent({
      fileId: "video-1",
      fileMetadata: { mimeType: "video/mp4" },
      getCurrentReference: () => ({
        projectPath: "/projects/project-two",
        cacheKey: "/projects/project-two",
      }),
    });

    expect(result).toEqual({
      url: "http://127.0.0.1:42123/file.mp4?path=%2Fprojects%2Fproject-two%2Ffiles%2Fvideo-1",
      type: "video/mp4",
    });
    expect(mocked.convertFileSrc).not.toHaveBeenCalled();
  });

  it("continues to serve non-video file content through Tauri asset URLs", async () => {
    mocked.exists.mockResolvedValue(true);
    mocked.convertFileSrc.mockImplementation((filePath) => {
      return `asset://localhost/${encodeURIComponent(filePath)}`;
    });
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
      projectMediaOrigin: "http://127.0.0.1:42123",
    });

    const result = await fileAdapter.getFileContent({
      fileId: "image-1",
      fileMetadata: { mimeType: "image/png" },
      getCurrentReference: () => ({
        projectPath: "/projects/project-two",
        cacheKey: "/projects/project-two",
      }),
    });

    expect(result).toEqual({
      url: "asset://localhost/%2Fprojects%2Fproject-two%2Ffiles%2Fimage-1",
    });
    expect(mocked.convertFileSrc).toHaveBeenCalledWith(
      "/projects/project-two/files/image-1",
    );
  });

  it("rejects missing project files before returning a Tauri asset URL", async () => {
    mocked.exists.mockResolvedValue(false);
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });

    await expect(
      fileAdapter.getFileContent({
        fileId: "missing-icon",
        fileMetadata: { mimeType: "image/png" },
        getCurrentReference: () => ({
          projectPath: "/projects/project-two",
          cacheKey: "/projects/project-two",
        }),
      }),
    ).rejects.toThrow("File not found: missing-icon");

    expect(mocked.convertFileSrc).not.toHaveBeenCalled();
  });

  it("passes repository mime metadata into streamed native ZIP export", async () => {
    mocked.exists.mockResolvedValue(true);
    mocked.invoke.mockResolvedValue({
      assetCount: 1,
      rawAssetBytes: 1,
      storedChunkBytes: 1,
      packageBinBytes: 1,
      zipBytes: 1,
    });

    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });

    await expect(
      fileAdapter.createDistributionZipStreamedToPath({
        projectData: { bundleMetadata: { project: { namespace: "demo" } } },
        fileEntries: [
          { fileId: "font-1", mimeType: "font/ttf" },
          { fileId: "icon-1", mimeType: "image/png" },
        ],
        outputPath: "/exports/demo.zip",
        staticFiles: {
          manifestJson: '{"name":"Demo"}',
          webIconFileId: "icon-1",
        },
        getCurrentReference: () => ({
          projectPath: "/projects/demo",
          cacheKey: "/projects/demo",
        }),
      }),
    ).resolves.toBe("/exports/demo.zip");

    expect(mocked.invoke).toHaveBeenCalledWith(
      "create_distribution_zip_streamed",
      expect.objectContaining({
        outputPath: "/exports/demo.zip",
        manifestJson: '{"name":"Demo"}',
        webIconFileId: "icon-1",
        assets: [
          {
            id: "font-1",
            path: "/projects/demo/files/font-1",
            mime: "font/ttf",
          },
          {
            id: "icon-1",
            path: "/projects/demo/files/icon-1",
            mime: "image/png",
          },
        ],
      }),
    );
  });

  it("forwards streamed native ZIP progress through a Tauri channel", async () => {
    mocked.exists.mockResolvedValue(true);
    mocked.invoke.mockImplementation(async (command, payload) => {
      if (command === "create_distribution_zip_streamed") {
        payload.onProgress.messageHandler({
          phase: "writePackage",
          current: 2,
          total: 4,
        });
      }
      return {
        assetCount: 1,
        rawAssetBytes: 4,
        storedChunkBytes: 4,
        packageBinBytes: 4,
        zipBytes: 4,
      };
    });
    const onProgress = vi.fn();
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });

    await fileAdapter.createDistributionZipStreamedToPath({
      projectData: { bundleMetadata: { project: { namespace: "demo" } } },
      fileEntries: [{ fileId: "image-1", mimeType: "image/png" }],
      outputPath: "/exports/demo.zip",
      options: { onProgress },
      staticFiles: {},
      getCurrentReference: () => ({
        projectPath: "/projects/demo",
        cacheKey: "/projects/demo",
      }),
    });

    expect(mocked.channels).toHaveLength(1);
    expect(onProgress).toHaveBeenCalledWith({
      phase: "writePackage",
      current: 2,
      total: 4,
    });
  });

  it("builds a version's package.bin for RouteVN Publisher with no player files", async () => {
    const build = {
      path: "/tmp/routevn-publisher-builds/build-one.bin",
      sizeBytes: 4,
      sha256: "b".repeat(64),
    };
    mocked.exists.mockResolvedValue(true);
    mocked.invoke.mockImplementation(async (command, payload) => {
      if (command === "create_publisher_build") {
        payload.onProgress.messageHandler({
          phase: "writePackage",
          current: 2,
          total: 4,
        });
      }
      return build;
    });
    const onProgress = vi.fn();
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });
    const projectData = {
      bundleMetadata: { project: { namespace: "namespace-one" } },
    };

    await expect(
      fileAdapter.createPublisherBuild({
        projectData,
        fileEntries: [{ fileId: "image-1", mimeType: "image/png" }],
        options: { onProgress },
        getCurrentReference: () => ({
          projectPath: "/projects/demo",
          cacheKey: "/projects/demo",
        }),
      }),
    ).resolves.toEqual(build);

    expect(mocked.invoke).toHaveBeenCalledExactlyOnceWith(
      "create_publisher_build",
      {
        assets: [
          {
            id: "image-1",
            path: "/projects/demo/files/image-1",
            mime: "image/png",
          },
        ],
        instructionsJson: JSON.stringify(projectData),
        onProgress: mocked.channels[0],
      },
    );
    expect(onProgress).toHaveBeenCalledWith({
      phase: "writePackage",
      current: 2,
      total: 4,
    });
  });

  it("forwards all Windows release metadata to portable and installer exports", async () => {
    mocked.exists.mockResolvedValue(true);
    mocked.resolveResource.mockResolvedValue(
      "/resources/player-templates/windows/RouteVNPlayerTemplate.exe",
    );
    mocked.readFile.mockResolvedValue(Uint8Array.from([1, 2, 3]));
    mocked.invoke.mockImplementation(async (command, payload) => {
      if (command === "export_windows_portable_executable") {
        payload.onProgress.messageHandler({
          phase: "encryptPayload",
          current: 0,
          total: 0,
        });
      }
      return { outputPath: "/exports/Game.exe" };
    });
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });
    const onProgress = vi.fn();
    const options = {
      projectData: { bundleMetadata: { project: { namespace: "demo" } } },
      fileEntries: [{ fileId: "image-1", mimeType: "image/png" }],
      outputPath: "/exports/Game.exe",
      title: "Game",
      version: "1.0.0.4",
      applicationIdentifier: "vn.routevn.player.game",
      publisher: "Studio One",
      description: "A visual novel",
      copyright: "Copyright © 2026 Studio One",
      iconFileId: "icon-1",
      options: { onProgress },
      getCurrentReference: () => ({
        projectPath: "/projects/demo",
        cacheKey: "/projects/demo",
      }),
    };

    await fileAdapter.createWindowsPortableExecutableToPath(options);
    await fileAdapter.createWindowsInstallerToPath({
      ...options,
      outputPath: "/exports/Game Setup.exe",
    });

    const expectedMetadata = {
      applicationIdentifier: "vn.routevn.player.game",
      publisher: "Studio One",
      description: "A visual novel",
      copyright: "Copyright © 2026 Studio One",
    };
    const portablePayload = mocked.invoke.mock.calls.find(
      ([command]) => command === "export_windows_portable_executable",
    )[1];
    expect(portablePayload).toEqual(
      expect.objectContaining({
        ...expectedMetadata,
        iconPath: "/projects/demo/files/icon-1",
        onProgress: mocked.channels[0],
      }),
    );
    // The exporter renders the portable executable's icon itself.
    expect(portablePayload).not.toHaveProperty("iconPng");
    expect(mocked.invoke).toHaveBeenCalledWith(
      "export_windows_installer_from_project",
      expect.objectContaining(expectedMetadata),
    );
    expect(mocked.channels).toHaveLength(1);
    expect(onProgress).toHaveBeenCalledWith({
      phase: "encryptPayload",
      current: 0,
      total: 0,
    });
    const installerPayload = mocked.invoke.mock.calls.find(
      ([command]) => command === "export_windows_installer_from_project",
    )[1];
    expect(installerPayload).not.toHaveProperty("onProgress");
  });

  it("normalizes oversized Windows installer icons to a 256px PNG", async () => {
    mocked.exists.mockResolvedValue(true);
    mocked.resolveResource.mockResolvedValue(
      "/resources/player-templates/windows/RouteVNPlayerTemplate.exe",
    );
    mocked.readFile.mockResolvedValue(Uint8Array.from([1, 2, 3]));
    mocked.getImageDimensions.mockResolvedValue({ width: 512, height: 512 });
    mocked.invoke.mockResolvedValue({ outputPath: "/exports/Game.exe" });
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });

    await fileAdapter.createWindowsInstallerToPath({
      projectData: { bundleMetadata: { project: { namespace: "demo" } } },
      fileEntries: [],
      outputPath: "/exports/Game Setup.exe",
      title: "Game",
      version: "1.0.0.4",
      applicationIdentifier: "vn.routevn.player.game",
      iconFileId: "icon-1",
      getCurrentReference: () => ({
        projectPath: "/projects/demo",
        cacheKey: "/projects/demo",
      }),
    });

    expect(mocked.createSquareCroppedImageFile).toHaveBeenCalledWith({
      file: expect.any(Blob),
      sourceX: 0,
      sourceY: 0,
      sourceSize: 512,
      outputSize: 256,
    });
    expect(mocked.invoke).toHaveBeenCalledWith(
      "export_windows_installer_from_project",
      expect.objectContaining({ iconPng: [4, 5, 6] }),
    );
  });

  it("requires a valid application identifier for Windows exports", async () => {
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });
    const options = {
      projectData: {},
      fileEntries: [],
      outputPath: "/exports/Game.exe",
      title: "Game",
      version: "1.0.0.4",
      applicationIdentifier: "",
      iconFileId: "icon-1",
      getCurrentReference: () => ({
        projectPath: "/projects/demo",
        cacheKey: "/projects/demo",
      }),
    };

    await expect(
      fileAdapter.createWindowsPortableExecutableToPath(options),
    ).rejects.toThrow(
      "Windows application identifier must use only letters, numbers, hyphens, and periods.",
    );
    await expect(
      fileAdapter.createWindowsInstallerToPath(options),
    ).rejects.toThrow(
      "Windows application identifier must use only letters, numbers, hyphens, and periods.",
    );
    expect(mocked.invoke).not.toHaveBeenCalled();
  });

  it("prefixes a one-word Windows identifier for the player", async () => {
    mocked.exists.mockResolvedValue(true);
    mocked.resolveResource.mockResolvedValue(
      "/resources/player-templates/windows/RouteVNPlayerTemplate.exe",
    );
    mocked.readFile.mockResolvedValue(Uint8Array.from([1, 2, 3]));
    mocked.invoke.mockResolvedValue({ outputPath: "/exports/Game.exe" });
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });
    const options = {
      projectData: { bundleMetadata: { project: { namespace: "demo" } } },
      fileEntries: [],
      outputPath: "/exports/Game.exe",
      title: "Game",
      version: "1.0.0.4",
      applicationIdentifier: "project-one",
      iconFileId: "icon-1",
      getCurrentReference: () => ({
        projectPath: "/projects/demo",
        cacheKey: "/projects/demo",
      }),
    };

    await fileAdapter.createWindowsPortableExecutableToPath(options);
    await fileAdapter.createWindowsInstallerToPath({
      ...options,
      outputPath: "/exports/Game Setup.exe",
    });

    for (const command of [
      "export_windows_portable_executable",
      "export_windows_installer_from_project",
    ]) {
      expect(mocked.invoke).toHaveBeenCalledWith(
        command,
        expect.objectContaining({
          applicationIdentifier: "vn.routevn.player.project-one",
        }),
      );
    }
  });

  it("preflights and invokes universal macOS application export", async () => {
    const onProgress = vi.fn();
    mocked.exists.mockResolvedValue(true);
    mocked.resolveResource.mockResolvedValue(
      "/resources/player-templates/macos/RouteVNPlayerTemplate.app.zip",
    );
    mocked.readFile.mockResolvedValue(Uint8Array.from([1, 2, 3]));
    mocked.invoke.mockImplementation(async (command) => {
      if (command === "get_macos_export_host_capabilities") {
        return {
          hostSupported: true,
          dittoAvailable: true,
          codesignAvailable: true,
          sipsAvailable: true,
          iconutilAvailable: true,
          lipoAvailable: true,
          available: true,
        };
      }
      if (command === "export_macos_application") {
        return {
          outputPath: "/exports/Game.app.zip",
          stats: { assetCount: 1 },
        };
      }
      return undefined;
    });
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });

    await expect(
      fileAdapter.getMacosExportAvailability(),
    ).resolves.toMatchObject({
      application: true,
      templateAvailable: true,
      hostSupported: true,
    });
    await expect(
      fileAdapter.createMacosApplicationToPath(
        createMacosApplicationExportOptions({
          projectData: { bundleMetadata: { project: { namespace: "demo" } } },
          fileEntries: [{ fileId: "image-1", mimeType: "image/png" }],
          options: { onProgress },
        }),
      ),
    ).resolves.toMatchObject({ outputPath: "/exports/Game.app.zip" });

    expect(mocked.invoke).toHaveBeenCalledWith(
      "export_macos_application",
      expect.objectContaining({
        templatePath:
          "/resources/player-templates/macos/RouteVNPlayerTemplate.app.zip",
        outputPath: "/exports/Game.app.zip",
        shortVersion: "1.0.3",
        bundleVersion: "4",
        applicationIdentifier: "vn.routevn.player.game",
        publisher: "Studio One",
        description: "A visual novel",
        copyright: "Copyright © 2026 Studio One",
        category: "public.app-category.games",
        iconPng: [1, 2, 3],
        onProgress: mocked.channels[0],
        assets: [
          {
            id: "image-1",
            path: "/projects/demo/files/image-1",
            mime: "image/png",
          },
        ],
      }),
    );
    expect(mocked.channels[0].messageHandler).toBe(onProgress);
  });

  const createNotarizedExportOptions = (overrides = {}) => ({
    projectData: { story: {} },
    fileEntries: [{ fileId: "image-1", mimeType: "image/png" }],
    outputPath: "/exports/Game.app.zip",
    projectId: "project-1",
    versionId: "version-1",
    title: "Game",
    shortVersion: "1.0.3",
    bundleVersion: "4",
    applicationIdentifier: "com.example.game",
    iconFileId: "icon-1",
    teamId: "ABCDE12345",
    getCurrentReference: () => ({ projectPath: "/projects/demo" }),
    ...overrides,
  });

  it("invokes notarized macOS export and finishes one later", async () => {
    mocked.exists.mockResolvedValue(true);
    mocked.resolveResource.mockImplementation(
      async (path) => `/resources/${path}`,
    );
    mocked.readFile.mockResolvedValue(Uint8Array.from([1, 2, 3]));
    const result = { status: "completed", outputPath: "/exports/Game.app.zip" };
    mocked.invoke.mockResolvedValue(result);
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });
    const onProgress = vi.fn();

    expect(
      await fileAdapter.exportNotarizedMacosApplication(
        createNotarizedExportOptions({ options: { onProgress } }),
      ),
    ).toBe(result);
    expect(mocked.invoke).toHaveBeenLastCalledWith(
      "export_notarized_macos_application",
      {
        request: {
          templatePath:
            "/resources/player-templates/macos/RouteVNPlayerTemplate.app.zip",
          outputPath: "/exports/Game.app.zip",
          assets: [
            {
              id: "image-1",
              path: "/projects/demo/files/image-1",
              mime: "image/png",
            },
          ],
          instructionsJson: JSON.stringify({ story: {} }),
          iconPng: [1, 2, 3],
          projectId: "project-1",
          versionId: "version-1",
          title: "Game",
          shortVersion: "1.0.3",
          bundleVersion: "4",
          applicationIdentifier: "com.example.game",
          teamId: "ABCDE12345",
        },
        onProgress: mocked.channels[0],
      },
    );
    expect(mocked.channels[0].messageHandler).toBe(onProgress);

    await fileAdapter.getMacosNotarizationRequirements();
    expect(mocked.invoke).toHaveBeenLastCalledWith(
      "get_macos_notarization_requirements",
    );
    await fileAdapter.listMacosNotarizations();
    expect(mocked.invoke).toHaveBeenLastCalledWith("list_macos_notarizations");
    expect(
      await fileAdapter.finishMacosNotarization({
        id: "1-1",
        outputPath: "/exports/Game.app.zip",
        options: { onProgress },
      }),
    ).toBe(result);
    expect(mocked.invoke).toHaveBeenLastCalledWith(
      "finish_macos_notarization",
      {
        id: "1-1",
        outputPath: "/exports/Game.app.zip",
        onProgress: mocked.channels[1],
      },
    );
    expect(mocked.channels[1].messageHandler).toBe(onProgress);
  });

  it("rejects an invalid team before notarized macOS export", async () => {
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });
    mocked.invoke.mockClear();
    await expect(
      fileAdapter.exportNotarizedMacosApplication(
        createNotarizedExportOptions({ teamId: "team" }),
      ),
    ).rejects.toThrow("Invalid Apple team ID.");
    expect(mocked.invoke).not.toHaveBeenCalled();
  });

  it("cancels notarized macOS export, also before the exporter has started", async () => {
    mocked.exists.mockResolvedValue(true);
    mocked.resolveResource.mockImplementation(
      async (path) => `/resources/${path}`,
    );
    mocked.invoke.mockResolvedValue(undefined);
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });
    // Cancelled while the export still reads its icon.
    mocked.readFile.mockImplementationOnce(async () => {
      await fileAdapter.cancelMacosNotarization();
      return Uint8Array.from([1, 2, 3]);
    });
    await expect(
      fileAdapter.exportNotarizedMacosApplication(
        createNotarizedExportOptions(),
      ),
    ).rejects.toEqual({
      code: "cancelled",
      message: "The macOS export was cancelled.",
      pending: false,
    });
    expect(mocked.invoke).toHaveBeenCalledWith("cancel_macos_notarization");
    expect(mocked.invoke).not.toHaveBeenCalledWith(
      "export_notarized_macos_application",
      expect.anything(),
    );

    // The next export starts: the old request is forgotten.
    mocked.readFile.mockResolvedValue(Uint8Array.from([1, 2, 3]));
    await fileAdapter.exportNotarizedMacosApplication(
      createNotarizedExportOptions(),
    );
    expect(mocked.invoke).toHaveBeenLastCalledWith(
      "export_notarized_macos_application",
      expect.anything(),
    );
  });

  it("rejects unsupported project icon bytes before macOS export", async () => {
    mocked.readFile.mockResolvedValue(Uint8Array.from([1, 2, 3]));
    mocked.fileTypeFromBuffer.mockResolvedValue({
      ext: "gif",
      mime: "image/gif",
    });
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });

    await expect(
      fileAdapter.createMacosApplicationToPath(
        createMacosApplicationExportOptions(),
      ),
    ).rejects.toThrow(
      "Project icon must be a PNG, JPEG, or WebP image for macOS application export.",
    );

    expect(mocked.getImageDimensions).not.toHaveBeenCalled();
    expect(mocked.invoke).not.toHaveBeenCalledWith(
      "export_macos_application",
      expect.anything(),
    );
  });

  it("rejects non-square project icons before macOS export", async () => {
    mocked.readFile.mockResolvedValue(Uint8Array.from([1, 2, 3]));
    mocked.getImageDimensions.mockResolvedValue({ width: 512, height: 256 });
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });

    await expect(
      fileAdapter.createMacosApplicationToPath(
        createMacosApplicationExportOptions(),
      ),
    ).rejects.toThrow(
      "Project icon must be square for macOS application export. Current size: 512x256.",
    );

    expect(mocked.invoke).not.toHaveBeenCalledWith(
      "export_macos_application",
      expect.anything(),
    );
  });

  it("rejects project icons that cannot be decoded before macOS export", async () => {
    mocked.readFile.mockResolvedValue(Uint8Array.from([1, 2, 3]));
    mocked.getImageDimensions.mockResolvedValue(undefined);
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });

    await expect(
      fileAdapter.createMacosApplicationToPath(
        createMacosApplicationExportOptions(),
      ),
    ).rejects.toThrow(
      "Project icon could not be decoded for macOS application export.",
    );

    expect(mocked.invoke).not.toHaveBeenCalledWith(
      "export_macos_application",
      expect.anything(),
    );
  });

  it("keeps the macOS host visible when the running shell lacks preflight commands", async () => {
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    mocked.exists.mockResolvedValue(true);
    mocked.resolveResource.mockResolvedValue(
      "/resources/player-templates/macos/RouteVNPlayerTemplate.app.zip",
    );
    mocked.invoke.mockRejectedValue(
      "Command get_macos_export_host_capabilities not found",
    );
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });

    await expect(
      fileAdapter.getMacosExportAvailability(),
    ).resolves.toMatchObject({
      application: false,
      templateAvailable: true,
      hostSupported: true,
      capabilityCheckError:
        "Command get_macos_export_host_capabilities not found",
    });
  });

  it("preserves macOS template inspection errors for user-facing diagnostics", async () => {
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    mocked.resolveResource.mockResolvedValue(
      "/resources/player-templates/macos/RouteVNPlayerTemplate.app.zip",
    );
    mocked.exists.mockRejectedValue(
      "forbidden path: /resources/player-templates/macos/RouteVNPlayerTemplate.app.zip",
    );
    mocked.invoke.mockResolvedValue({
      hostSupported: true,
      available: true,
    });
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });

    await expect(
      fileAdapter.getMacosExportAvailability(),
    ).resolves.toMatchObject({
      application: false,
      templateAvailable: false,
      templateCheckError:
        "forbidden path: /resources/player-templates/macos/RouteVNPlayerTemplate.app.zip",
    });
  });

  it("reads creatorVersion from app_state without creating the project store", async () => {
    mocked.exists.mockResolvedValue(true);
    mocked.connection.select.mockResolvedValue([
      {
        value: "1",
      },
    ]);

    const { storageAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });

    const creatorVersion = await storageAdapter.readCreatorVersionByReference({
      reference: {
        projectPath: "/projects/project-two",
      },
    });

    expect(creatorVersion).toBe(1);
    expect(mocked.getManagedSqliteConnection).toHaveBeenCalledWith({
      dbPath: "sqlite:/projects/project-two/project.db",
      busyTimeoutMs: 15000,
    });
  });

  it("persists normalized project identity metadata by reference", async () => {
    mocked.exists.mockResolvedValue(true);
    const { storageAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });

    await storageAdapter.writeProjectInfoByReference({
      reference: {
        projectPath: "/projects/project-one",
      },
      projectInfo: {
        id: "project-1",
        namespace: "project-one",
        nativeApplicationIdentifier: "vn.routevn.player.project-one",
        name: "Project One",
        language: "zh-Hans",
      },
    });

    expect(mocked.connection.execute).toHaveBeenCalledWith(
      "INSERT OR REPLACE INTO app_state (key, value) VALUES ($1, $2)",
      [
        "projectInfo",
        JSON.stringify({
          id: "project-1",
          namespace: "project-one",
          nativeApplicationIdentifier: "vn.routevn.player.project-one",
          name: "Project One",
          description: "",
          language: "zh-Hans",
          iconFileId: null,
        }),
      ],
    );
  });

  it("treats missing creatorVersion metadata as project format 0", async () => {
    mocked.exists.mockResolvedValue(true);
    mocked.connection.select.mockResolvedValue([]);

    const { storageAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });

    const creatorVersion = await storageAdapter.readCreatorVersionByReference({
      reference: {
        projectPath: "/projects/legacy",
      },
    });

    expect(creatorVersion).toBe(0);
  });

  it("throws a database-open error when project.db is missing", async () => {
    mocked.exists.mockResolvedValue(false);

    const { storageAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });

    await expect(
      storageAdapter.readCreatorVersionByReference({
        reference: {
          projectPath: "/projects/missing",
        },
      }),
    ).rejects.toThrow("unable to open database file");
    expect(mocked.getManagedSqliteConnection).not.toHaveBeenCalled();
  });

  it("seeds the main materialized view checkpoint during project initialization", async () => {
    const store = {
      clearEvents: vi.fn(async () => {}),
      clearMaterializedViewCheckpoints: vi.fn(async () => {}),
      insertDraft: vi.fn(async () => {}),
      saveMaterializedViewCheckpoint: vi.fn(async () => {}),
      app: {
        set: vi.fn(async () => {}),
      },
    };
    const templateState = structuredClone(initialProjectData);

    mocked.loadTemplate.mockResolvedValue(structuredClone(templateState));
    mocked.resolveProjectResolutionForWrite.mockReturnValue(
      templateState.project.resolution,
    );
    mocked.scaleTemplateProjectStateForResolution.mockImplementation(
      (value) => value,
    );
    mocked.createPersistedTauriProjectStore.mockResolvedValue(store);
    mocked.createProjectCreateRepositoryEvent.mockReturnValue({
      id: "project-create:project-1",
      partition: "m",
      projectId: "project-1",
      type: "project.create",
      schemaVersion: 1,
      payload: {
        state: structuredClone(templateState),
      },
      clientTs: 1,
      meta: {
        clientTs: 1,
      },
    });
    const { storageAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });

    await storageAdapter.initializeProject({
      projectId: "project-1",
      projectPath: "/projects/project-1",
      template: "blank",
      projectInfo: {
        id: "project-1",
        name: "Project 1",
      },
      projectResolution: templateState.project.resolution,
    });

    expect(store.clearEvents).not.toHaveBeenCalled();
    expect(store.clearMaterializedViewCheckpoints).not.toHaveBeenCalled();
    expect(store.insertDraft).toHaveBeenCalledTimes(1);
    expect(store.saveMaterializedViewCheckpoint).toHaveBeenCalledTimes(1);

    const draftEvents = [store.insertDraft.mock.calls[0]?.[0]];
    const checkpoint = store.saveMaterializedViewCheckpoint.mock.calls[0]?.[0];
    const appValues = new Map(store.app.set.mock.calls);

    expectInitializedProjectStorageContract({
      projectId: "project-1",
      creatorVersion: 2,
      templateState,
      expectedProjectInfo: {
        id: "project-1",
        namespace: "",
        name: "Project 1",
        description: "",
        iconFileId: null,
      },
      draftEvents,
      committedEvents: [],
      checkpoint,
      storedCreatorVersion: appValues.get("creatorVersion"),
      storedProjectInfo: appValues.get("projectInfo"),
    });
  });

  it("rejects a non-empty project folder before initialization writes", async () => {
    mocked.readDir.mockResolvedValue([{ name: "project.db" }]);
    const store = {
      clearEvents: vi.fn(async () => {}),
      clearMaterializedViewCheckpoints: vi.fn(async () => {}),
      insertDraft: vi.fn(async () => {}),
      saveMaterializedViewCheckpoint: vi.fn(async () => {}),
      app: {
        set: vi.fn(async () => {}),
      },
    };
    mocked.createPersistedTauriProjectStore.mockResolvedValue(store);
    const { storageAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });

    await expect(
      storageAdapter.initializeProject({
        projectId: "project-1",
        projectPath: "/projects/existing-project",
        template: "blank",
        projectInfo: {
          id: "project-1",
          name: "Project One",
        },
        projectResolution: {
          width: 1280,
          height: 720,
        },
      }),
    ).rejects.toMatchObject({ code: "project_folder_not_empty" });

    expect(mocked.mkdir).not.toHaveBeenCalled();
    expect(mocked.writeFile).not.toHaveBeenCalled();
    expect(mocked.loadTemplate).not.toHaveBeenCalled();
    expect(mocked.createPersistedTauriProjectStore).not.toHaveBeenCalled();
    expect(store.clearEvents).not.toHaveBeenCalled();
    expect(store.clearMaterializedViewCheckpoints).not.toHaveBeenCalled();
  });

  it("persists a projection gap for incompatible remote commands", async () => {
    const session = createSessionMock();
    const repository = {
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const repositoryStore = {
      app: {
        set: vi.fn(async () => {}),
        remove: vi.fn(async () => {}),
      },
    };
    mocked.createProjectCollabService.mockReturnValue(session);

    const { collabAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });

    await collabAdapter.createSessionForProject({
      projectId: "project-1",
      token: "token-1",
      userId: "user-1",
      clientId: "client-1",
      mode: "explicit",
      getRepositoryByProject: async () => repository,
      getStoreByProject: async () => repositoryStore,
    });

    const collabConfig = mocked.createProjectCollabService.mock.calls[0][0];
    await collabConfig.onCommittedCommand({
      command: createRemoteSceneCreateCommand({ schemaVersion: 2 }),
      committedEvent: {
        id: "evt-2",
        committedId: 2,
      },
      sourceType: "remote",
      isFromCurrentActor: false,
    });

    expect(mocked.applyCommandToRepository).not.toHaveBeenCalled();
    expect(repositoryStore.app.set).toHaveBeenCalledWith(
      "projectorGap",
      expect.objectContaining({
        commandType: "scene.create",
        remoteSchemaVersion: 2,
        supportedSchemaVersion: 1,
      }),
    );
    expect(repositoryStore.app.remove).not.toHaveBeenCalled();
  });

  it("applies compatible remote commands and clears projection-gap state", async () => {
    const session = createSessionMock();
    const repository = {
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const repositoryStore = {
      app: {
        set: vi.fn(async () => {}),
        remove: vi.fn(async () => {}),
      },
    };
    mocked.createProjectCollabService.mockReturnValue(session);
    mocked.applyCommandToRepository.mockResolvedValue({
      events: [{ id: "evt-local-1" }],
      mode: "single",
    });

    const { collabAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });

    await collabAdapter.createSessionForProject({
      projectId: "project-1",
      token: "token-1",
      userId: "user-1",
      clientId: "client-1",
      mode: "explicit",
      getRepositoryByProject: async () => repository,
      getStoreByProject: async () => repositoryStore,
    });

    const command = createRemoteSceneCreateCommand();
    const collabConfig = mocked.createProjectCollabService.mock.calls[0][0];
    await collabConfig.onCommittedCommand({
      command,
      committedEvent: {
        id: "evt-3",
        committedId: 3,
      },
      sourceType: "remote",
      isFromCurrentActor: false,
    });

    expect(mocked.applyCommandToRepository).toHaveBeenCalledWith({
      repository,
      command,
      projectId: "project-1",
    });
    expect(repositoryStore.app.remove).toHaveBeenCalledWith("projectorGap");
  });

  it("uses a local-only session in local mode without starting the sync client", async () => {
    const repository = {
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const repositoryStore = {
      insertDraft: vi.fn(async () => {}),
      insertDrafts: vi.fn(async () => {}),
    };

    const { collabAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });

    const session = await collabAdapter.createSessionForProject({
      projectId: "project-1",
      userId: "user-1",
      clientId: "client-1",
      mode: "local",
      getRepositoryByProject: async () => repository,
      getStoreByProject: async () => repositoryStore,
    });

    expect(mocked.createProjectCollabService).not.toHaveBeenCalled();

    await expect(
      session.submitCommand({
        id: "cmd-1",
        partition: "m",
        projectId: "project-1",
        type: "scene.create",
        schemaVersion: 1,
        payload: {
          sceneId: "scene-1",
          data: {
            name: "Scene 1",
          },
        },
        clientTs: 10,
        meta: {
          clientTs: 10,
        },
      }),
    ).resolves.toEqual({
      valid: true,
      commandId: "cmd-1",
    });

    expect(repositoryStore.insertDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "cmd-1",
        projectId: "project-1",
        type: "scene.create",
        createdAt: 10,
      }),
    );
  });

  it.each(["template", "descriptor"])(
    "hides Android export when the %s resource is missing",
    async (missing) => {
      mocked.resolveResource.mockImplementation(
        async (path) => `/resources/${path}`,
      );
      mocked.exists.mockImplementation(async (path) =>
        missing === "template"
          ? !path.endsWith(".apk")
          : !path.endsWith(".json"),
      );
      const { fileAdapter } = createTauriProjectServiceAdapters({
        collabLog: () => {},
        creatorVersion: 2,
      });
      expect(await fileAdapter.getAndroidExportAvailability()).toEqual({
        available: false,
      });
      expect(mocked.invoke).not.toHaveBeenCalled();
    },
  );

  it("checks Android capabilities with both resource paths and preserves native failure reasons", async () => {
    mocked.resolveResource.mockImplementation(
      async (path) => `/resources/${path}`,
    );
    mocked.exists.mockResolvedValue(true);
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });
    mocked.invoke.mockResolvedValue({
      available: false,
      reason: "invalid descriptor",
    });
    expect(await fileAdapter.getAndroidExportAvailability()).toEqual({
      available: false,
      reason: "invalid descriptor",
    });
    expect(mocked.invoke).toHaveBeenCalledWith(
      "get_android_export_host_capabilities",
      {
        templatePath:
          "/resources/player-templates/android/RouteVNPlayerTemplate.apk",
        descriptorPath:
          "/resources/player-templates/android/RouteVNPlayerTemplate.json",
      },
    );
    mocked.invoke.mockRejectedValue(new Error("command unavailable"));
    expect(await fileAdapter.getAndroidExportAvailability()).toEqual({
      available: false,
      reason: "command unavailable",
    });
  });

  it("says whether the App Bundle template is installed too", async () => {
    mocked.resolveResource.mockImplementation(
      async (path) => `/resources/${path}`,
    );
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });
    mocked.exists.mockImplementation(async (path) => !path.includes(".aab"));
    mocked.invoke.mockResolvedValue({
      available: true,
      signingSupported: true,
    });
    expect(await fileAdapter.getAndroidExportAvailability()).toEqual({
      available: true,
      signingSupported: true,
      bundleAvailable: false,
    });
    expect(mocked.invoke).toHaveBeenCalledTimes(1);

    mocked.exists.mockResolvedValue(true);
    mocked.invoke.mockReset();
    mocked.invoke.mockImplementation(async (command) =>
      command === "get_android_bundle_export_capabilities"
        ? { available: true }
        : { available: true, signingSupported: true },
    );
    expect(await fileAdapter.getAndroidExportAvailability()).toEqual({
      available: true,
      signingSupported: true,
      bundleAvailable: true,
    });
    expect(mocked.invoke).toHaveBeenCalledWith(
      "get_android_bundle_export_capabilities",
      {
        templatePath:
          "/resources/player-templates/android/RouteVNPlayerTemplate.aab",
        descriptorPath:
          "/resources/player-templates/android/RouteVNPlayerTemplate.aab.json",
      },
    );
  });

  it("keeps APK export when the App Bundle check fails", async () => {
    mocked.resolveResource.mockImplementation(
      async (path) => `/resources/${path}`,
    );
    mocked.exists.mockResolvedValue(true);
    mocked.invoke.mockImplementation(async (command) => {
      if (command === "get_android_bundle_export_capabilities") {
        throw new Error("command unavailable");
      }
      return { available: true, signingSupported: true };
    });
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });
    expect(await fileAdapter.getAndroidExportAvailability()).toEqual({
      available: true,
      signingSupported: true,
      bundleAvailable: false,
    });
  });

  it("prompts for an App Bundle with localized dialog copy", async () => {
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });
    const filePicker = {
      saveFilePicker: vi.fn(async () => "/exports/Project One-1.2.3.aab"),
    };
    await fileAdapter.promptAndroidBundlePath({
      defaultFileName: "Project One-1.2.3.aab",
      filePicker,
      options: { title: "Save One", fileTypeName: "Type One" },
    });
    expect(filePicker.saveFilePicker).toHaveBeenCalledWith({
      title: "Save One",
      defaultPath: "Project One-1.2.3.aab",
      filters: [{ name: "Type One", extensions: ["aab"] }],
    });
  });

  it("exports an App Bundle with the bundle template and the signing key", async () => {
    mocked.resolveResource.mockImplementation(
      async (path) => `/resources/${path}`,
    );
    mocked.exists.mockResolvedValue(true);
    const result = { outputPath: "/exports/project.aab" };
    mocked.invoke.mockResolvedValue(result);
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });
    const payload = {
      projectData: { projectData: {} },
      fileEntries: [],
      outputPath: "/exports/project.aab",
      applicationName: "Project One",
      applicationId: "com.example.project_one",
      versionName: "1.2.3",
      versionCode: 42,
      orientation: "landscape",
      iconFileId: "icon-1",
      iconBackgroundColor: "#FFFFFF",
      splashBackgroundColor: "#000000",
      options: {},
      getCurrentReference: () => ({ projectPath: "/projects/project-one" }),
    };
    await expect(
      fileAdapter.createAndroidBundleToPath(payload),
    ).rejects.toThrow("signing key");
    expect(mocked.invoke).not.toHaveBeenCalled();

    const signingKey = {
      certificateSha256: "a".repeat(64),
      certificate: "Certificate One",
      privateKey: "Key One",
    };
    expect(
      await fileAdapter.createAndroidBundleToPath({ ...payload, signingKey }),
    ).toBe(result);
    expect(mocked.invoke).toHaveBeenCalledWith("export_android_app_bundle", {
      request: expect.objectContaining({
        templatePath:
          "/resources/player-templates/android/RouteVNPlayerTemplate.aab",
        descriptorPath:
          "/resources/player-templates/android/RouteVNPlayerTemplate.aab.json",
        outputPath: "/exports/project.aab",
        applicationId: "com.example.project_one",
        orientation: "landscape",
        iconPath: "/projects/project-one/files/icon-1",
      }),
      signingKey,
      onProgress: mocked.channels[0],
    });
  });

  it("names a picked keystore file and reads its key by path", async () => {
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });
    const filePicker = {
      openFilePicker: vi.fn(async () => "C:\\keys\\Project One.p12"),
    };
    const keystore = await fileAdapter.promptAndroidKeystore({
      options: { title: "Pick One", fileTypeName: "Type One" },
      filePicker,
    });
    expect(filePicker.openFilePicker).toHaveBeenCalledWith({
      title: "Pick One",
      multiple: false,
      filters: [
        { name: "Type One", extensions: ["p12", "pfx", "keystore", "jks"] },
      ],
    });
    expect(keystore).toEqual({
      name: "Project One.p12",
      path: "C:\\keys\\Project One.p12",
    });

    const material = { certificateSha256: "a".repeat(64) };
    mocked.invoke.mockResolvedValueOnce(material);
    expect(
      await fileAdapter.readAndroidKeystore({
        keystore,
        password: "pass one",
        alias: "upload",
      }),
    ).toBe(material);
    expect(mocked.invoke).toHaveBeenCalledWith("read_android_keystore", {
      path: "C:\\keys\\Project One.p12",
      password: "pass one",
      alias: "upload",
    });

    filePicker.openFilePicker.mockResolvedValueOnce(null);
    expect(
      await fileAdapter.promptAndroidKeystore({ filePicker }),
    ).toBeUndefined();
  });

  it("prompts for an APK with localized dialog copy", async () => {
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });
    const filePicker = {
      saveFilePicker: vi.fn(
        async () => "/exports/Project One-1.2.3-unsigned.apk",
      ),
    };
    await fileAdapter.promptAndroidApkPath({
      defaultFileName: "Project One-1.2.3-unsigned.apk",
      filePicker,
      options: { title: "Save One", fileTypeName: "Type One" },
    });
    expect(filePicker.saveFilePicker).toHaveBeenCalledWith({
      title: "Save One",
      defaultPath: "Project One-1.2.3-unsigned.apk",
      filters: [{ name: "Type One", extensions: ["apk"] }],
    });
  });

  it("passes the exact Android request using disk paths and a progress channel", async () => {
    mocked.resolveResource.mockImplementation(
      async (path) => `/resources/${path}`,
    );
    mocked.exists.mockResolvedValue(true);
    const result = {
      outputPath: "/exports/project.apk",
      apkBytes: 10,
      packageBinBytes: 5,
      encryptedPayloadBytes: 7,
      stats: {},
    };
    mocked.invoke.mockResolvedValue(result);
    const onProgress = vi.fn();
    const projectData = {
      projectData: { screen: { width: 1080, height: 1920 } },
    };
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });
    expect(
      await fileAdapter.createAndroidApkToPath({
        projectData,
        fileEntries: [{ fileId: "image-1", mimeType: "image/png" }],
        outputPath: "/exports/project.apk",
        applicationName: "Project One",
        applicationId: "com.example.project_one",
        versionName: "1.2.3",
        versionCode: 42,
        orientation: "portrait",
        iconFileId: "icon-1",
        iconBackgroundColor: "#aabbcc",
        splashBackgroundColor: "#123456",
        options: { onProgress },
        getCurrentReference: () => ({ projectPath: "/projects/project-one" }),
      }),
    ).toBe(result);
    expect(mocked.invoke).toHaveBeenCalledWith("export_android_apk", {
      request: {
        templatePath:
          "/resources/player-templates/android/RouteVNPlayerTemplate.apk",
        descriptorPath:
          "/resources/player-templates/android/RouteVNPlayerTemplate.json",
        outputPath: "/exports/project.apk",
        assets: [
          {
            id: "image-1",
            path: "/projects/project-one/files/image-1",
            mime: "image/png",
          },
        ],
        instructionsJson: JSON.stringify(projectData),
        applicationId: "com.example.project_one",
        applicationName: "Project One",
        versionName: "1.2.3",
        versionCode: 42,
        orientation: "portrait",
        iconPath: "/projects/project-one/files/icon-1",
        iconBackgroundColor: "#AABBCC",
        splashBackgroundColor: "#123456",
      },
      onProgress: mocked.channels[0],
    });
    const progress = { phase: "writeApk", current: 1, total: 2, elapsedMs: 10 };
    mocked.channels[0].messageHandler(progress);
    expect(onProgress).toHaveBeenCalledWith(progress);
    expect(mocked.readFile).not.toHaveBeenCalled();
  });

  it("passes optional Android icon paths", async () => {
    mocked.resolveResource.mockImplementation(
      async (path) => `/resources/${path}`,
    );
    mocked.exists.mockResolvedValue(true);
    const result = {
      outputPath: "/exports/project.apk",
      apkBytes: 10,
      packageBinBytes: 5,
      encryptedPayloadBytes: 7,
      stats: {},
    };
    mocked.invoke.mockResolvedValue(result);
    const onProgress = vi.fn();
    const projectData = {
      projectData: { screen: { width: 1080, height: 1920 } },
    };
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });
    expect(
      await fileAdapter.createAndroidApkToPath({
        projectData,
        fileEntries: [{ fileId: "image-1", mimeType: "image/png" }],
        outputPath: "/exports/project.apk",
        applicationName: "Project One",
        applicationId: "com.example.project_one",
        versionName: "1.2.3",
        versionCode: 42,
        orientation: "portrait",
        iconFileId: "icon-1",
        adaptiveIconFileId: "adaptive-1",
        splashIconFileId: "splash-1",
        iconBackgroundColor: "#aabbcc",
        splashBackgroundColor: "#123456",
        options: { onProgress },
        getCurrentReference: () => ({ projectPath: "/projects/project-one" }),
      }),
    ).toBe(result);
    expect(mocked.invoke).toHaveBeenCalledWith("export_android_apk", {
      request: {
        templatePath:
          "/resources/player-templates/android/RouteVNPlayerTemplate.apk",
        descriptorPath:
          "/resources/player-templates/android/RouteVNPlayerTemplate.json",
        outputPath: "/exports/project.apk",
        assets: [
          {
            id: "image-1",
            path: "/projects/project-one/files/image-1",
            mime: "image/png",
          },
        ],
        instructionsJson: JSON.stringify(projectData),
        applicationId: "com.example.project_one",
        applicationName: "Project One",
        versionName: "1.2.3",
        versionCode: 42,
        orientation: "portrait",
        iconPath: "/projects/project-one/files/icon-1",
        adaptiveIconPath: "/projects/project-one/files/adaptive-1",
        splashIconPath: "/projects/project-one/files/splash-1",
        iconBackgroundColor: "#AABBCC",
        splashBackgroundColor: "#123456",
      },
      onProgress: mocked.channels[0],
    });
    const progress = { phase: "writeApk", current: 1, total: 2, elapsedMs: 10 };
    mocked.channels[0].messageHandler(progress);
    expect(onProgress).toHaveBeenCalledWith(progress);
    expect(mocked.readFile).not.toHaveBeenCalled();
  });

  it("offers iOS export only on a Mac with the bundled template", async () => {
    mocked.resolveResource.mockImplementation(
      async (path) => `/resources/${path}`,
    );
    mocked.exists.mockResolvedValue(true);
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });
    vi.stubGlobal("navigator", { platform: "Win32" });
    expect(await fileAdapter.getIosExportAvailability()).toEqual({
      available: false,
      hostSupported: false,
      templateAvailable: false,
    });
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    expect(await fileAdapter.getIosExportAvailability()).toEqual({
      available: true,
      hostSupported: true,
      templateAvailable: true,
    });
    expect(mocked.exists).toHaveBeenCalledWith(
      "/resources/player-templates/ios/RouteVNPlayerTemplate.app.zip",
    );
  });

  it("passes the exact iOS request using disk paths and a progress channel", async () => {
    mocked.resolveResource.mockImplementation(
      async (path) => `/resources/${path}`,
    );
    mocked.exists.mockResolvedValue(true);
    const result = { outputPath: "/exports/project.ipa", uploaded: true };
    mocked.invoke.mockResolvedValue(result);
    const onProgress = vi.fn();
    const projectData = {
      projectData: { screen: { width: 1920, height: 1080 } },
    };
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });
    const request = {
      projectData,
      fileEntries: [{ fileId: "image-1", mimeType: "image/png" }],
      outputPath: "/exports/project.ipa",
      applicationName: " Project One ",
      bundleIdentifier: "com.example.project-one",
      version: "1.2.3",
      buildNumber: "7",
      orientation: "landscape",
      iconFileId: "icon-1",
      teamId: "ABCDE12345",
      distribution: "appStore",
      upload: true,
      options: { onProgress },
      getCurrentReference: () => ({ projectPath: "/projects/project-one" }),
    };
    expect(await fileAdapter.exportIosApplication(request)).toBe(result);
    expect(mocked.invoke).toHaveBeenCalledWith("export_ios_application", {
      request: {
        templatePath:
          "/resources/player-templates/ios/RouteVNPlayerTemplate.app.zip",
        outputPath: "/exports/project.ipa",
        installDeviceId: undefined,
        assets: [
          {
            id: "image-1",
            path: "/projects/project-one/files/image-1",
            mime: "image/png",
          },
        ],
        instructionsJson: JSON.stringify(projectData),
        applicationName: "Project One",
        bundleIdentifier: "com.example.project-one",
        version: "1.2.3",
        buildNumber: "7",
        orientation: "landscape",
        iconPath: "/projects/project-one/files/icon-1",
        teamId: "ABCDE12345",
        distribution: "appStore",
        upload: true,
      },
      onProgress: mocked.channels[0],
    });
    const progress = { phase: "signApplication", current: 0, total: 0 };
    mocked.channels[0].messageHandler(progress);
    expect(onProgress).toHaveBeenCalledWith(progress);

    // A development build for a device has no output path.
    mocked.invoke.mockClear();
    await fileAdapter.exportIosApplication({
      ...request,
      outputPath: undefined,
      installDeviceId: "device-1",
      distribution: "development",
      upload: false,
    });
    expect(mocked.invoke.mock.calls[0][1].request).toEqual(
      expect.objectContaining({
        outputPath: undefined,
        installDeviceId: "device-1",
        distribution: "development",
      }),
    );

    mocked.invoke.mockClear();
    await expect(
      fileAdapter.exportIosApplication({ ...request, teamId: "team" }),
    ).rejects.toThrow("Invalid Apple team ID.");
    await expect(
      fileAdapter.exportIosApplication({ ...request, buildNumber: "0" }),
    ).rejects.toThrow("Invalid iOS version or build number.");
    await expect(
      fileAdapter.exportIosApplication({
        ...request,
        bundleIdentifier: "com.example.project_one",
      }),
    ).rejects.toThrow("Invalid iOS platform details: ios-identifier-invalid");
    expect(mocked.invoke).not.toHaveBeenCalled();
  });

  it("cancels the iOS export, also before the exporter has started", async () => {
    mocked.resolveResource.mockImplementation(
      async (path) => `/resources/${path}`,
    );
    mocked.exists.mockResolvedValue(true);
    mocked.invoke.mockResolvedValue(undefined);
    const { fileAdapter } = createTauriProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });
    let cancelling;
    const request = {
      projectData: { projectData: { screen: { width: 1920, height: 1080 } } },
      fileEntries: [],
      outputPath: "/exports/project.ipa",
      applicationName: "Project One",
      bundleIdentifier: "com.example.project-one",
      version: "1.2.3",
      buildNumber: "7",
      orientation: "landscape",
      iconFileId: "icon-1",
      teamId: "ABCDE12345",
      distribution: "development",
      // The creator cancels while the adapter still resolves files.
      getCurrentReference: () => {
        cancelling ??= fileAdapter.cancelIosExport();
        return { projectPath: "/projects/project-one" };
      },
    };
    await expect(fileAdapter.exportIosApplication(request)).rejects.toEqual({
      code: "cancelled",
      message: "The iOS export was cancelled.",
      ipaSaved: false,
    });
    await cancelling;
    expect(mocked.invoke).toHaveBeenCalledWith("cancel_ios_export");
    expect(mocked.invoke).not.toHaveBeenCalledWith(
      "export_ios_application",
      expect.anything(),
    );

    // The next export starts: the old request is forgotten.
    mocked.invoke.mockClear();
    await fileAdapter.exportIosApplication({
      ...request,
      getCurrentReference: () => ({ projectPath: "/projects/project-one" }),
    });
    expect(mocked.invoke).toHaveBeenCalledWith(
      "export_ios_application",
      expect.anything(),
    );
  });
});
