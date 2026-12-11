import { describe, expect, it, vi } from "vitest";
import { createApkExportProgressClient } from "../../src/deps/clients/apkExportProgress.js";
import {
  WINDOWS_EXECUTABLE_MIME_TYPE,
  createMobileWindowsExport,
} from "../../src/deps/services/shared/mobileWindowsExport.js";

const createExport = ({ callBridge, target = {} } = {}) => ({
  target,
  windowsExport: createMobileWindowsExport({
    callBridge,
    progressClient: createApkExportProgressClient({ target }),
    resolveProjectId: (reference) => reference.projectId,
    assertSafeFileId: (fileId) => {
      if (fileId.includes("/")) {
        throw new Error(`Unsafe file id: ${fileId}`);
      }
      return fileId;
    },
  }),
});

const exportRequest = (overrides = {}) => ({
  projectData: { story: { initialSceneId: "scene-1" } },
  fileEntries: [{ fileId: "file-1", mimeType: "image/png" }, { id: "file-2" }],
  outputPath: "content://documents/project-one.exe",
  title: "  Project One  ",
  version: "1.2.3.4",
  applicationIdentifier: "project-one",
  publisher: "  Studio One  ",
  description: "",
  copyright: undefined,
  iconFileId: "icon-1",
  getCurrentReference: () => ({ projectId: "project-1" }),
  ...overrides,
});

const UNAVAILABLE = {
  portableExecutable: false,
  installer: false,
  templateAvailable: false,
  installerHostSupported: false,
  installerToolAvailable: false,
};

describe("mobile Windows export", () => {
  it("offers the portable executable, never the installer, when the template checks out", async () => {
    const callBridge = vi.fn(async () => ({ available: true }));
    const { windowsExport } = createExport({ callBridge });

    await expect(windowsExport.getWindowsExportAvailability()).resolves.toEqual(
      {
        ...UNAVAILABLE,
        portableExecutable: true,
        templateAvailable: true,
      },
    );
    expect(callBridge).toHaveBeenCalledWith("getWindowsExportAvailability", {});
  });

  it.each([
    ["a missing template", async () => ({ available: false })],
    [
      "an invalid template",
      async () => ({ available: false, reason: "Not a Windows executable." }),
    ],
    [
      "a failed bridge call",
      async () => {
        throw new Error("Unknown bridge method");
      },
    ],
  ])("reports Windows export unavailable for %s", async (_case, callBridge) => {
    const { windowsExport } = createExport({ callBridge });
    await expect(windowsExport.getWindowsExportAvailability()).resolves.toEqual(
      UNAVAILABLE,
    );
  });

  it("asks for an .exe save location with a type Android keeps the name for", async () => {
    const saveFilePicker = vi.fn(async () => undefined);
    const { windowsExport } = createExport({ callBridge: vi.fn() });

    await expect(
      windowsExport.promptWindowsExecutablePath({
        exeName: "Project One_1.0.0",
        options: { title: "Save EXE", fileTypeName: "EXE file" },
        filePicker: { saveFilePicker },
      }),
    ).resolves.toBeUndefined();
    expect(saveFilePicker).toHaveBeenCalledWith({
      title: "Save EXE",
      defaultPath: "Project One_1.0.0.exe",
      filters: [{ name: "EXE file", extensions: ["exe"] }],
      mimeType: WINDOWS_EXECUTABLE_MIME_TYPE,
    });
    expect(WINDOWS_EXECUTABLE_MIME_TYPE).toBe("application/octet-stream");
  });

  it("sends the normalized metadata and forwards only this export's progress", async () => {
    let target;
    const callBridge = vi.fn(async (_method, payload) => {
      target.__routeVNApkExportProgress({
        exportId: "another-export",
        phase: "encryptPayload",
        current: 9,
        total: 10,
      });
      target.__routeVNApkExportProgress({
        exportId: payload.exportId,
        phase: "encryptPayload",
        current: 5,
        total: 10,
        elapsedMs: 120,
      });
      return {
        uri: "content://documents/saved.exe",
        executableBytes: 2048,
        packageBinBytes: 1000,
      };
    });
    const created = createExport({ callBridge });
    target = created.target;
    const onProgress = vi.fn();

    const result =
      await created.windowsExport.createWindowsPortableExecutableToPath(
        exportRequest({ options: { onProgress } }),
      );

    expect(callBridge).toHaveBeenCalledExactlyOnceWith(
      "exportWindowsExecutableToUri",
      {
        projectId: "project-1",
        uri: "content://documents/project-one.exe",
        exportId: expect.any(String),
        fileEntries: [
          { id: "file-1", mimeType: "image/png" },
          { id: "file-2" },
        ],
        instructionsJson: JSON.stringify({
          story: { initialSceneId: "scene-1" },
        }),
        title: "Project One",
        version: "1.2.3.4",
        // A one-word identifier gets the player prefix, as on desktop.
        applicationIdentifier: "vn.routevn.player.project-one",
        publisher: "Studio One",
        iconFileId: "icon-1",
      },
    );
    expect(onProgress).toHaveBeenCalledExactlyOnceWith({
      phase: "encryptPayload",
      current: 5,
      total: 10,
      elapsedMs: 120,
    });
    expect(result).toEqual({
      uri: "content://documents/saved.exe",
      outputPath: "content://documents/saved.exe",
      executableBytes: 2048,
      packageBinBytes: 1000,
    });
  });

  it.each([
    [{ title: " " }, "Project title is required for Windows export."],
    [
      { version: "1.2.3.4.5" },
      "Windows file version must be numeric dot-separated text like 1.0.0",
    ],
    [{ iconFileId: "" }, "Project icon is required for Windows export."],
    [{ iconFileId: "../icon" }, "Unsafe file id: ../icon"],
  ])(
    "rejects %o before the native export starts",
    async (override, message) => {
      const callBridge = vi.fn();
      const { windowsExport } = createExport({ callBridge });
      await expect(
        windowsExport.createWindowsPortableExecutableToPath(
          exportRequest(override),
        ),
      ).rejects.toThrow(message);
      expect(callBridge).not.toHaveBeenCalled();
    },
  );

  it("stops forwarding progress after a failed export and keeps its error code", async () => {
    let exportId;
    let target;
    const error = Object.assign(new Error("Not enough free space."), {
      code: "not-enough-space",
    });
    const callBridge = vi.fn(async (_method, payload) => {
      exportId = payload.exportId;
      throw error;
    });
    const created = createExport({ callBridge });
    target = created.target;
    const onProgress = vi.fn();

    await expect(
      created.windowsExport.createWindowsPortableExecutableToPath(
        exportRequest({ options: { onProgress } }),
      ),
    ).rejects.toBe(error);
    target.__routeVNApkExportProgress({
      exportId,
      phase: "finalizeExecutable",
      current: 1,
      total: 1,
    });
    expect(onProgress).not.toHaveBeenCalled();
  });
});
