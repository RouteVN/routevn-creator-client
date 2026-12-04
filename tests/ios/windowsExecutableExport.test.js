import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { callIOSBridge } = vi.hoisted(() => ({ callIOSBridge: vi.fn() }));

vi.mock("../../src/deps/clients/ios/bridge.js", async (importOriginal) => ({
  ...(await importOriginal()),
  callIOSBridge,
}));

import { createIOSProjectServiceAdapters } from "../../src/deps/services/ios/projectServiceAdapters.js";

const createFileAdapter = () =>
  createIOSProjectServiceAdapters({ collabLog: vi.fn(), creatorVersion: 1 })
    .fileAdapter;

describe("iOS Windows executable export adapter", () => {
  beforeEach(() => {
    callIOSBridge.mockReset();
  });
  afterEach(() => {
    delete globalThis.__routeVNApkExportProgress;
  });

  it("checks the bundled Windows template through the native host", async () => {
    const adapter = createFileAdapter();
    callIOSBridge.mockResolvedValueOnce({ available: true });
    await expect(adapter.getWindowsExportAvailability()).resolves.toEqual({
      portableExecutable: true,
      installer: false,
      templateAvailable: true,
      installerHostSupported: false,
      installerToolAvailable: false,
    });
    expect(callIOSBridge).toHaveBeenCalledWith(
      "getWindowsExportAvailability",
      {},
    );
  });

  it("exports to the chosen location with safe project paths and its own progress", async () => {
    const onProgress = vi.fn();
    const progress = {
      phase: "encryptPayload",
      current: 12,
      total: 24,
      elapsedMs: 100,
    };
    const result = {
      uri: "file:///exports/Project%20One.exe",
      executableBytes: 4096,
      packageBinBytes: 1000,
      encryptedPayloadBytes: 1028,
      stats: { assetCount: 1 },
    };
    callIOSBridge.mockImplementation(async (_method, payload) => {
      globalThis.__routeVNApkExportProgress({
        ...progress,
        exportId: "another-export",
      });
      globalThis.__routeVNApkExportProgress({
        ...progress,
        exportId: payload.exportId,
      });
      return result;
    });

    await expect(
      createFileAdapter().createWindowsPortableExecutableToPath({
        projectData: { story: { initialSceneId: "scene-1" } },
        fileEntries: [{ fileId: " image-1 ", mimeType: "image/png" }],
        outputPath: "routevn-save://selected/export-1",
        title: "Project One",
        version: "1.0.0.3",
        applicationIdentifier: "com.example.project-one",
        publisher: "Studio One",
        description: "A story",
        copyright: "© Studio One",
        iconFileId: " icon-1 ",
        options: { onProgress },
        getCurrentReference: () => ({
          projectId: "cached-project",
          repositoryProjectId: " project-1 ",
        }),
      }),
    ).resolves.toEqual({ ...result, outputPath: result.uri });

    expect(callIOSBridge).toHaveBeenCalledExactlyOnceWith(
      "exportWindowsExecutableToUri",
      {
        projectId: "project-1",
        uri: "routevn-save://selected/export-1",
        exportId: expect.any(String),
        fileEntries: [{ id: "image-1", mimeType: "image/png" }],
        instructionsJson: JSON.stringify({
          story: { initialSceneId: "scene-1" },
        }),
        title: "Project One",
        version: "1.0.0.3",
        applicationIdentifier: "com.example.project-one",
        publisher: "Studio One",
        description: "A story",
        copyright: "© Studio One",
        iconFileId: "icon-1",
      },
    );
    expect(onProgress).toHaveBeenCalledExactlyOnceWith(progress);
  });
});
