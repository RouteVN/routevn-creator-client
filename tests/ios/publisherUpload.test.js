import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  callIOSBridge: vi.fn(),
}));

vi.mock("../../src/deps/clients/ios/bridge.js", async () => {
  const actual = await vi.importActual("../../src/deps/clients/ios/bridge.js");
  return {
    ...actual,
    callIOSBridge: mocked.callIOSBridge,
  };
});

import { createIOSProjectServiceAdapters } from "../../src/deps/services/ios/projectServiceAdapters.js";

const PROGRESS_CALLBACK = "__routeVNPublisherUploadProgress";
const getCurrentReference = () => ({
  projectId: "project-1",
  repositoryProjectId: "project-1",
});
const build = {
  path: "/tmp/routevn-publisher-builds/build-1.bin",
  sizeBytes: 12,
  sha256: "ab".repeat(32),
};

// Answers `method` with `value`, sending `events` as native progress for the
// call's own progress ID first, and one for another call's ID.
const answerWithProgress = (method, value, events = []) => {
  mocked.callIOSBridge.mockImplementation(async (calledMethod, payload) => {
    if (calledMethod !== method) {
      throw new Error(`Unexpected bridge method: ${calledMethod}`);
    }
    globalThis[PROGRESS_CALLBACK]?.({
      exportId: "another-call",
      phase: "writePackage",
      current: 99,
      total: 99,
    });
    for (const event of events) {
      globalThis[PROGRESS_CALLBACK]?.({
        exportId: payload.exportId,
        elapsedMs: 0,
        ...event,
      });
    }
    return value;
  });
};

const rejectWith = (message) => {
  mocked.callIOSBridge.mockImplementation(async () => {
    const error = new Error(message);
    error.code = "CodedError";
    throw error;
  });
};

const createFileAdapter = () =>
  createIOSProjectServiceAdapters({ collabLog: vi.fn(), creatorVersion: 1 })
    .fileAdapter;

describe("iOS publisher build and upload", () => {
  beforeEach(() => {
    mocked.callIOSBridge.mockReset();
  });

  afterEach(() => {
    delete globalThis[PROGRESS_CALLBACK];
  });

  it("writes a version's package.bin natively from the project's files", async () => {
    answerWithProgress("createPublisherBuild", build, [
      { phase: "writePackage", current: 4, total: 12 },
    ]);
    const onProgress = vi.fn();

    await expect(
      createFileAdapter().createPublisherBuild({
        kind: "package",
        projectData: { story: "One" },
        fileEntries: [
          { id: "image-1", mimeType: "image/png" },
          { id: "sound-1" },
        ],
        options: { onProgress },
        getCurrentReference,
      }),
    ).resolves.toEqual(build);

    const [, payload] = mocked.callIOSBridge.mock.calls[0];
    expect(payload).toEqual({
      kind: "package",
      projectId: "project-1",
      fileEntries: [
        { id: "image-1", mimeType: "image/png" },
        { id: "sound-1" },
      ],
      instructionsJson: JSON.stringify({ story: "One" }),
      exportId: expect.any(String),
    });
    expect(onProgress.mock.calls).toEqual([
      [{ phase: "writePackage", current: 4, total: 12, elapsedMs: 0 }],
    ]);
  });

  it("writes a Direct Link build as the whole Web export ZIP", async () => {
    answerWithProgress("createPublisherBuild", build);

    await createFileAdapter().createPublisherBuild({
      kind: "zip",
      projectData: {},
      fileEntries: [{ id: "icon-1", mimeType: "image/png" }],
      staticFiles: {
        indexHtml: "<html></html>",
        mainJs: "main();",
        manifestJson: "{}",
        webIconFileId: "icon-1",
      },
      getCurrentReference,
    });

    expect(mocked.callIOSBridge.mock.calls[0][1]).toMatchObject({
      kind: "zip",
      indexHtml: "<html></html>",
      mainJs: "main();",
      manifestJson: "{}",
      webIconFileId: "icon-1",
    });
  });

  it("refuses a file ID that isn't a project file's before calling native code", async () => {
    await expect(
      createFileAdapter().createPublisherBuild({
        kind: "package",
        projectData: {},
        fileEntries: [{ id: "../project.db" }],
        getCurrentReference,
      }),
    ).rejects.toThrow();
    expect(mocked.callIOSBridge).not.toHaveBeenCalled();
  });

  it("writes a listed ZIP natively, project files by ID and made bytes as base64", async () => {
    answerWithProgress("createPublisherZipBuild", build, [
      { phase: "writeZip", current: 3, total: 6 },
    ]);
    const onProgress = vi.fn();

    await expect(
      createFileAdapter().createPublisherZipBuild({
        entries: [
          { name: "manifest.json", bytes: Uint8Array.from([123, 125]) },
          { name: "files/" },
          { name: "files/image-1", fileId: "image-1" },
        ],
        onProgress,
        getCurrentReference,
      }),
    ).resolves.toEqual(build);

    const [, payload] = mocked.callIOSBridge.mock.calls[0];
    expect(payload).toEqual({
      projectId: "project-1",
      entries: [
        { kind: "bytes", name: "manifest.json", base64: "e30=" },
        { kind: "folder", name: "files/" },
        { kind: "file", name: "files/image-1", fileId: "image-1" },
      ],
      exportId: expect.any(String),
    });
    expect(onProgress).toHaveBeenCalledWith(
      expect.objectContaining({ current: 3, total: 6 }),
    );
  });

  it("reads the size and SHA-256 of project files natively", async () => {
    const digests = [{ sizeBytes: 3, sha256: "cd".repeat(32) }];
    answerWithProgress("digestPublisherBuildFiles", digests, [
      { phase: "readFiles", current: 3, total: 3 },
    ]);
    const onProgress = vi.fn();

    await expect(
      createFileAdapter().digestProjectFiles({
        fileIds: ["image-1"],
        onProgress,
        getCurrentReference,
      }),
    ).resolves.toEqual(digests);

    expect(mocked.callIOSBridge.mock.calls[0][1]).toEqual({
      projectId: "project-1",
      fileIds: ["image-1"],
      exportId: expect.any(String),
    });
    expect(onProgress).toHaveBeenCalledWith(
      expect.objectContaining({ current: 3, total: 3 }),
    );
  });

  it("uploads a build from disk to the signed form, its fields in order", async () => {
    answerWithProgress("uploadPublisherBuild", true, [
      { phase: "upload", current: 0, total: 12 },
      { phase: "upload", current: 12, total: 12 },
    ]);
    const onProgress = vi.fn();

    await createFileAdapter().uploadPublisherBuild({
      path: build.path,
      upload: {
        url: "http://127.0.0.1:3100/local-storage/incoming",
        fields: { key: "builds/one", policy: "signed" },
      },
      onProgress,
    });

    expect(mocked.callIOSBridge.mock.calls[0]).toEqual([
      "uploadPublisherBuild",
      {
        path: build.path,
        url: "http://127.0.0.1:3100/local-storage/incoming",
        fields: [
          ["key", "builds/one"],
          ["policy", "signed"],
        ],
        exportId: expect.any(String),
      },
    ]);
    expect(onProgress.mock.calls.map(([event]) => event.current)).toEqual([
      0, 12,
    ]);
  });

  it("rejects with the native failure's code, as the desktop app does", async () => {
    rejectWith("uploadFailed: HTTP 403");

    const rejection = createFileAdapter().uploadPublisherBuild({
      path: build.path,
      upload: { url: "https://storage.example/", fields: {} },
    });

    await expect(rejection).rejects.toMatchObject({
      name: "PublisherUploadError",
      code: "uploadFailed",
      message: "HTTP 403",
    });
  });

  it("names a build over the limit tooLarge", async () => {
    rejectWith("tooLarge: the build is 3000000000 bytes");

    await expect(
      createFileAdapter().createPublisherZipBuild({
        entries: [],
        getCurrentReference,
      }),
    ).rejects.toMatchObject({ code: "tooLarge" });
  });

  it("cancels the running upload by its exportId, even before native code starts it", async () => {
    let finishUpload;
    mocked.callIOSBridge.mockImplementation((method) =>
      method === "uploadPublisherBuild"
        ? new Promise((resolve) => {
            finishUpload = resolve;
          })
        : Promise.resolve(true),
    );
    const fileAdapter = createFileAdapter();

    const upload = fileAdapter.uploadPublisherBuild({
      path: build.path,
      upload: { url: "http://127.0.0.1:3100/upload", fields: { key: "one" } },
    });
    await fileAdapter.cancelPublisherUpload();
    finishUpload();
    await upload;

    const [[, uploadPayload], cancelCall] = mocked.callIOSBridge.mock.calls;
    expect(cancelCall).toEqual([
      "cancelPublisherUpload",
      { exportId: uploadPayload.exportId },
    ]);
  });

  it("asks native code for nothing when Cancel comes with no upload running", async () => {
    await createFileAdapter().cancelPublisherUpload();

    expect(mocked.callIOSBridge).not.toHaveBeenCalled();
  });

  it("deletes a build natively", async () => {
    mocked.callIOSBridge.mockResolvedValue(true);

    await createFileAdapter().discardPublisherBuild({ path: build.path });

    expect(mocked.callIOSBridge.mock.calls).toEqual([
      ["discardPublisherBuild", { path: build.path }],
    ]);
  });
});
