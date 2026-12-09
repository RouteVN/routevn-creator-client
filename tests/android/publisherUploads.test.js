import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  callAndroidBridge: vi.fn(),
}));

vi.mock("../../src/deps/clients/android/bridge.js", async () => {
  const actual = await vi.importActual(
    "../../src/deps/clients/android/bridge.js",
  );
  return {
    ...actual,
    callAndroidBridge: mocked.callAndroidBridge,
  };
});

import { createAndroidProjectServiceAdapters } from "../../src/deps/services/android/projectServiceAdapters.js";

const NO_TIMEOUT = { timeoutMs: Number.POSITIVE_INFINITY };
const BUILD = {
  path: "/data/user/0/com.routevn.creator/cache/publisher-builds/build-1.bin",
  sizeBytes: 2048,
  sha256: "ab".repeat(32),
};
const getCurrentReference = () => ({
  projectId: "project-1",
  repositoryProjectId: "project-1",
});

const createFileAdapter = () =>
  createAndroidProjectServiceAdapters({
    collabLog: vi.fn(),
    creatorVersion: 1,
  }).fileAdapter;

// Native reports progress through the export progress callback, tagged with
// the call's exportId.
const sendProgress = (exportId, phase, current, total) => {
  globalThis.__routeVNApkExportProgress({
    exportId,
    phase,
    current,
    total,
    elapsedMs: 5,
  });
};

const bridgeError = (message) => {
  const error = new Error(message);
  error.code = "CodedException";
  return error;
};

describe("Android publisher uploads", () => {
  beforeEach(() => {
    mocked.callAndroidBridge.mockReset();
  });

  afterEach(() => {
    delete globalThis.__routeVNApkExportProgress;
  });

  it("builds a version's package.bin natively from the project's files", async () => {
    const onProgress = vi.fn();
    mocked.callAndroidBridge.mockImplementation(async (method, payload) => {
      sendProgress(payload.exportId, "writePackage", 1, 4);
      sendProgress("another-export", "writePackage", 3, 4);
      return BUILD;
    });

    await expect(
      createFileAdapter().createPublisherBuild({
        kind: "package",
        projectData: { story: { initialSceneId: "scene-1" } },
        fileEntries: [
          { fileId: "file-1", mimeType: "image/png" },
          { fileId: "file-2" },
        ],
        staticFiles: undefined,
        options: { onProgress },
        getCurrentReference,
      }),
    ).resolves.toEqual(BUILD);

    expect(mocked.callAndroidBridge).toHaveBeenCalledExactlyOnceWith(
      "createPublisherBuild",
      {
        exportId: expect.any(String),
        kind: "package",
        projectId: "project-1",
        fileEntries: [
          { id: "file-1", mimeType: "image/png" },
          { id: "file-2" },
        ],
        instructionsJson: '{"story":{"initialSceneId":"scene-1"}}',
      },
      NO_TIMEOUT,
    );
    expect(onProgress).toHaveBeenCalledExactlyOnceWith({
      phase: "writePackage",
      current: 1,
      total: 4,
      elapsedMs: 5,
    });
  });

  it("builds a Direct Link's whole Web export ZIP with the player's files", async () => {
    mocked.callAndroidBridge.mockResolvedValue(BUILD);

    await createFileAdapter().createPublisherBuild({
      kind: "zip",
      projectData: { story: {} },
      fileEntries: [{ fileId: "icon-1", mimeType: "image/png" }],
      staticFiles: {
        indexHtml: "<!doctype html>",
        mainJs: "console.log('player');",
        manifestJson: '{"name":"Project One"}',
        webIconFileId: "icon-1",
      },
      getCurrentReference,
    });

    expect(mocked.callAndroidBridge).toHaveBeenCalledWith(
      "createPublisherBuild",
      expect.objectContaining({
        kind: "zip",
        indexHtml: "<!doctype html>",
        mainJs: "console.log('player');",
        manifestJson: '{"name":"Project One"}',
        webIconFileId: "icon-1",
      }),
      NO_TIMEOUT,
    );
  });

  it("writes a listed ZIP natively, naming project files by id", async () => {
    const onProgress = vi.fn();
    mocked.callAndroidBridge.mockImplementation(async (method, payload) => {
      sendProgress(payload.exportId, "writeZip", 10, 20);
      return { ...BUILD, path: BUILD.path.replace(".bin", ".zip") };
    });

    await expect(
      createFileAdapter().createPublisherZipBuild({
        entries: [
          { name: "assets/" },
          { name: "assets/one.png", fileId: "file-1" },
          { name: "manifest.json", bytes: Uint8Array.from([123, 125]) },
        ],
        onProgress,
        getCurrentReference,
      }),
    ).resolves.toMatchObject({ sizeBytes: 2048 });

    expect(mocked.callAndroidBridge).toHaveBeenCalledExactlyOnceWith(
      "createPublisherZipBuild",
      {
        exportId: expect.any(String),
        projectId: "project-1",
        entries: [
          { kind: "folder", name: "assets/" },
          { kind: "file", name: "assets/one.png", fileId: "file-1" },
          { kind: "bytes", name: "manifest.json", base64: "e30=" },
        ],
      },
      NO_TIMEOUT,
    );
    expect(onProgress).toHaveBeenCalledWith(
      expect.objectContaining({ current: 10, total: 20 }),
    );
  });

  it("refuses a ZIP entry whose file id could leave the project's files", async () => {
    await expect(
      createFileAdapter().createPublisherZipBuild({
        entries: [{ name: "one.png", fileId: "../project.db" }],
        getCurrentReference,
      }),
    ).rejects.toThrow();
    expect(mocked.callAndroidBridge).not.toHaveBeenCalled();
  });

  it("reads each project file's size and SHA-256 natively", async () => {
    const onProgress = vi.fn();
    const digests = [
      { sizeBytes: 3, sha256: "01".repeat(32) },
      { sizeBytes: 5, sha256: "02".repeat(32) },
    ];
    mocked.callAndroidBridge.mockImplementation(async (method, payload) => {
      sendProgress(payload.exportId, "readFiles", 8, 8);
      return digests;
    });

    await expect(
      createFileAdapter().digestProjectFiles({
        fileIds: ["file-1", "file-2"],
        onProgress,
        getCurrentReference,
      }),
    ).resolves.toEqual(digests);

    expect(mocked.callAndroidBridge).toHaveBeenCalledExactlyOnceWith(
      "digestPublisherBuildFiles",
      {
        exportId: expect.any(String),
        projectId: "project-1",
        fileIds: ["file-1", "file-2"],
      },
      NO_TIMEOUT,
    );
    expect(onProgress).toHaveBeenCalledWith(
      expect.objectContaining({ current: 8, total: 8 }),
    );
  });

  it("uploads a build from disk to the signed form, fields in order", async () => {
    const onProgress = vi.fn();
    mocked.callAndroidBridge.mockImplementation(async (method, payload) => {
      sendProgress(payload.exportId, "upload", 1024, 2048);
      return true;
    });

    await expect(
      createFileAdapter().uploadPublisherBuild({
        path: BUILD.path,
        upload: {
          url: "https://storage.example.com/incoming",
          fields: { key: "uploads/one", policy: "cG9saWN5", signature: "c2ln" },
        },
        onProgress,
      }),
    ).resolves.toBeUndefined();

    expect(mocked.callAndroidBridge).toHaveBeenCalledExactlyOnceWith(
      "uploadPublisherBuild",
      {
        exportId: expect.any(String),
        path: BUILD.path,
        url: "https://storage.example.com/incoming",
        fields: [
          ["key", "uploads/one"],
          ["policy", "cG9saWN5"],
          ["signature", "c2ln"],
        ],
      },
      NO_TIMEOUT,
    );
    expect(onProgress).toHaveBeenCalledWith(
      expect.objectContaining({ current: 1024, total: 2048 }),
    );
  });

  it("rejects with the native failure's code, as the desktop app does", async () => {
    const fileAdapter = createFileAdapter();
    mocked.callAndroidBridge.mockRejectedValueOnce(
      bridgeError("tooLarge: the build is 3000000000 bytes"),
    );
    await expect(
      fileAdapter.createPublisherZipBuild({
        entries: [{ name: "one.png", fileId: "file-1" }],
        getCurrentReference,
      }),
    ).rejects.toMatchObject({
      name: "PublisherUploadError",
      code: "tooLarge",
      message: "the build is 3000000000 bytes",
    });

    mocked.callAndroidBridge.mockRejectedValueOnce(
      bridgeError("cancelled: the upload was cancelled"),
    );
    await expect(
      fileAdapter.uploadPublisherBuild({
        path: BUILD.path,
        upload: { url: "https://storage.example.com/incoming", fields: {} },
      }),
    ).rejects.toMatchObject({ code: "cancelled" });
  });

  it("cancels the running upload by its exportId, even before native code starts it", async () => {
    let finishUpload;
    mocked.callAndroidBridge.mockImplementation((method) =>
      method === "uploadPublisherBuild"
        ? new Promise((resolve) => {
            finishUpload = resolve;
          })
        : Promise.resolve(true),
    );
    const fileAdapter = createFileAdapter();

    const upload = fileAdapter.uploadPublisherBuild({
      path: BUILD.path,
      upload: { url: "http://127.0.0.1:3100/upload", fields: { key: "one" } },
    });
    await fileAdapter.cancelPublisherUpload();
    finishUpload();
    await upload;

    const [[, uploadPayload], cancelCall] = mocked.callAndroidBridge.mock.calls;
    expect(cancelCall).toEqual([
      "cancelPublisherUpload",
      { exportId: uploadPayload.exportId },
      NO_TIMEOUT,
    ]);
  });

  it("asks native code for nothing when Cancel comes with no upload running", async () => {
    await createFileAdapter().cancelPublisherUpload();

    expect(mocked.callAndroidBridge).not.toHaveBeenCalled();
  });

  it("discards a build natively", async () => {
    mocked.callAndroidBridge.mockResolvedValue(true);

    await createFileAdapter().discardPublisherBuild({ path: BUILD.path });

    expect(mocked.callAndroidBridge.mock.calls).toEqual([
      ["discardPublisherBuild", { path: BUILD.path }, NO_TIMEOUT],
    ]);
  });
});
