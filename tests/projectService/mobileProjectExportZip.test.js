import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  callAndroidBridge: vi.fn(),
  callIOSBridge: vi.fn(),
  core: {},
}));

vi.mock("../../src/deps/services/shared/projectServiceCore.js", () => ({
  createProjectServiceCore: () => mocked.core,
}));
vi.mock("../../src/deps/services/android/projectServiceAdapters.js", () => ({
  createAndroidProjectServiceAdapters: () => ({}),
}));
vi.mock("../../src/deps/services/ios/projectServiceAdapters.js", () => ({
  createIOSProjectServiceAdapters: () => ({}),
}));
vi.mock("../../src/deps/clients/android/bridge.js", () => ({
  callAndroidBridge: mocked.callAndroidBridge,
}));
vi.mock("../../src/deps/clients/ios/bridge.js", () => ({
  callIOSBridge: mocked.callIOSBridge,
}));

const URI = "content://documents/document/project-one.zip";
const SAVED = { uri: URI, name: "Project One-20261203-101500.zip" };

const createService = async (platform) => {
  const { createProjectService } = await import(
    `../../src/deps/services/${platform}/projectService.js`
  );
  return createProjectService({});
};

// Native Android finishes an export later through a window callback.
const finishAndroidExport = (result) => {
  const { requestId } = mocked.callAndroidBridge.mock.calls.find(
    ([method]) => method === "exportProjectZip",
  )[1];
  window.__routeVNAndroidProjectExportResult({ requestId, ...result });
};

beforeEach(() => {
  vi.stubGlobal("window", {});
  mocked.callAndroidBridge.mockReset();
  mocked.callIOSBridge.mockReset();
  mocked.core.releaseProjectRuntime = vi.fn(async () => {});
  mocked.core.ensureRepository = vi.fn(async () => {});
  mocked.core.getEnsuredProjectId = vi.fn(() => "project-1");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Android exportProjectZip", () => {
  it("releases the project, saves the zip natively and reopens the project", async () => {
    mocked.callAndroidBridge.mockResolvedValue(true);
    const service = await createService("android");

    const exported = service.exportProjectZip({
      projectId: "project-1",
      uri: URI,
    });
    await vi.waitFor(() =>
      expect(mocked.callAndroidBridge).toHaveBeenCalledWith(
        "exportProjectZip",
        { requestId: expect.any(String), projectId: "project-1", uri: URI },
      ),
    );
    finishAndroidExport({ export: SAVED });

    await expect(exported).resolves.toEqual(SAVED);
    expect(mocked.core.releaseProjectRuntime).toHaveBeenCalledWith("project-1");
    expect(mocked.core.ensureRepository).toHaveBeenCalled();
    expect(mocked.callAndroidBridge).not.toHaveBeenCalledWith(
      "discardPendingSaveDocument",
      expect.anything(),
    );
  });

  it("removes the chosen document when the export fails", async () => {
    mocked.callAndroidBridge.mockResolvedValue(true);
    const service = await createService("android");

    const exported = service.exportProjectZip({
      projectId: "project-1",
      uri: URI,
    });
    await vi.waitFor(() => expect(mocked.callAndroidBridge).toHaveBeenCalled());
    finishAndroidExport({
      error: { message: "Project storage was not found." },
    });

    await expect(exported).rejects.toThrow("Project storage was not found.");
    expect(mocked.callAndroidBridge).toHaveBeenCalledWith(
      "discardPendingSaveDocument",
      { uri: URI },
    );
    expect(mocked.core.ensureRepository).toHaveBeenCalled();
  });

  it("removes the chosen document when the project cannot be released", async () => {
    mocked.callAndroidBridge.mockResolvedValue(false);
    mocked.core.releaseProjectRuntime = vi.fn(async () => {
      throw new Error("busy");
    });
    const service = await createService("android");

    await expect(
      service.exportProjectZip({ projectId: "project-1", uri: URI }),
    ).rejects.toThrow("busy");
    expect(mocked.callAndroidBridge.mock.calls).toEqual([
      ["discardPendingSaveDocument", { uri: URI }],
    ]);
  });

  // The Projects list exports a project with none open, so nothing reopens.
  it("saves the zip of a project that is not open", async () => {
    mocked.callAndroidBridge.mockResolvedValue(true);
    mocked.core.getEnsuredProjectId = vi.fn(() => undefined);
    mocked.core.ensureRepository = vi.fn(async () => {
      throw new Error("No project selected (missing ?p= in URL)");
    });
    const service = await createService("android");

    const exported = service.exportProjectZip({
      projectId: "project-2",
      uri: URI,
    });
    await vi.waitFor(() => expect(mocked.callAndroidBridge).toHaveBeenCalled());
    finishAndroidExport({ export: SAVED });

    await expect(exported).resolves.toEqual(SAVED);
    expect(mocked.core.releaseProjectRuntime).toHaveBeenCalledWith("project-2");
    expect(mocked.callAndroidBridge).toHaveBeenCalledWith("exportProjectZip", {
      requestId: expect.any(String),
      projectId: "project-2",
      uri: URI,
    });
    expect(mocked.callAndroidBridge).not.toHaveBeenCalledWith(
      "discardPendingSaveDocument",
      expect.anything(),
    );
  });

  it("removes the chosen document when no project is selected", async () => {
    mocked.callAndroidBridge.mockResolvedValue(true);
    mocked.core.getEnsuredProjectId = vi.fn(() => undefined);
    const service = await createService("android");

    await expect(service.exportProjectZip({ uri: URI })).rejects.toThrow(
      "No project selected.",
    );
    expect(mocked.callAndroidBridge.mock.calls).toEqual([
      ["discardPendingSaveDocument", { uri: URI }],
    ]);
    expect(mocked.core.releaseProjectRuntime).not.toHaveBeenCalled();
  });
});

describe("iOS exportProjectZip", () => {
  it("releases the project, saves the zip natively and reopens the project", async () => {
    mocked.callIOSBridge.mockResolvedValue(SAVED);
    const service = await createService("ios");

    await expect(
      service.exportProjectZip({ projectId: "project-1", uri: URI }),
    ).resolves.toEqual(SAVED);
    expect(mocked.callIOSBridge).toHaveBeenCalledWith("exportProjectZip", {
      projectId: "project-1",
      uri: URI,
    });
    expect(mocked.core.releaseProjectRuntime).toHaveBeenCalledWith("project-1");
    expect(mocked.core.ensureRepository).toHaveBeenCalled();
  });

  // The Projects list exports a project with none open, so nothing reopens.
  it("saves the zip of a project that is not open", async () => {
    mocked.callIOSBridge.mockResolvedValue(SAVED);
    mocked.core.getEnsuredProjectId = vi.fn(() => undefined);
    mocked.core.ensureRepository = vi.fn(async () => {
      throw new Error("No project selected (missing ?p= in URL)");
    });
    const service = await createService("ios");

    await expect(
      service.exportProjectZip({ projectId: "project-2", uri: URI }),
    ).resolves.toEqual(SAVED);
    expect(mocked.core.releaseProjectRuntime).toHaveBeenCalledWith("project-2");
    expect(mocked.callIOSBridge).toHaveBeenCalledWith("exportProjectZip", {
      projectId: "project-2",
      uri: URI,
    });
  });

  it("reopens the project when it cannot be released", async () => {
    mocked.core.releaseProjectRuntime = vi.fn(async () => {
      throw new Error("busy");
    });
    const service = await createService("ios");

    await expect(
      service.exportProjectZip({ projectId: "project-1", uri: URI }),
    ).rejects.toThrow("busy");
    expect(mocked.callIOSBridge).not.toHaveBeenCalled();
    expect(mocked.core.ensureRepository).toHaveBeenCalled();
  });
});
