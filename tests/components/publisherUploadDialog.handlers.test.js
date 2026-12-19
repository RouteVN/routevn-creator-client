import { beforeEach, describe, expect, it, vi } from "vitest";
import * as handlers from "../../src/components/publisherUploadDialog/publisherUploadDialog.handlers.js";
import * as dialogStore from "../../src/components/publisherUploadDialog/publisherUploadDialog.store.js";
import { CreatorUploadError } from "../../src/deps/clients/creatorUploadClient.js";
import { EN_I18N } from "../support/i18n.js";

const NOW = Date.UTC(2026, 11, 7, 12);
const SHA256 = "b".repeat(64);

const prepared = (overrides = {}) => ({
  publicationType: "VISUAL_NOVEL_STORE",
  publicationName: "Story One",
  versionName: "0.2.0",
  storageKey: "Xk4bP9sLq2Wm7TzA",
  upload: { url: "https://uploads.example/", fields: { key: "incoming/one" } },
  expiresAt: NOW + 600_000,
  ...overrides,
});

const build = {
  path: "/tmp/builds/build-one.bin",
  sizeBytes: 4096,
  sha256: SHA256,
};

const version = { id: "v1", name: "0.2.0", actionIndex: 12 };

// As the desktop app's build and upload reject.
const nativeError = (code, message) =>
  Object.assign(new Error(message), { name: "PublisherUploadError", code });

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
};

const createDeps = ({
  appService = {},
  projectService = {},
  props = { open: true, version },
} = {}) => {
  const state = dialogStore.createInitialState();
  const store = Object.fromEntries(
    Object.entries(dialogStore)
      .filter(([name]) => name !== "createInitialState")
      .map(([name, fn]) => [
        name,
        (payload) => fn({ state, i18n: EN_I18N }, payload),
      ]),
  );
  store.syncFromProps({ props });
  const deps = {
    state,
    store,
    render: vi.fn(),
    dispatchEvent: vi.fn(),
    i18n: EN_I18N,
    appService: {
      prepareBuildUpload: vi.fn(async () => prepared()),
      waitForBuildCheck: vi.fn(async () => ({ status: "DONE" })),
      ...appService,
    },
    projectService: {
      getCurrentProjectInfo: vi.fn(async () => ({ iconFileId: undefined })),
      loadRepositoryState: vi.fn(async () => ({})),
      createPublisherBuild: vi.fn(async () => build),
      uploadPublisherBuild: vi.fn(async () => {}),
      cancelPublisherUpload: vi.fn(async () => {}),
      discardPublisherBuild: vi.fn(async () => {}),
      createAssetPackPublisherBuild: vi.fn(async () => build),
      createProjectTemplatePublisherBuild: vi.fn(async () => build),
      ...projectService,
    },
  };
  return deps;
};

vi.mock("../../src/internal/ui/versionExportData.js", () => ({
  createVersionExportData: vi.fn(async () => ({
    transformedData: { projectData: "story" },
    fileEntries: [{ fileId: "image-one" }],
  })),
}));

const typeCode = (deps, value) =>
  handlers.handleCodeInput(deps, { _event: { detail: { value } } });

const continueWith = async (deps, value) => {
  typeCode(deps, value);
  await handlers.handleContinueClick(deps);
};

const closeEvents = (deps) =>
  deps.dispatchEvent.mock.calls.filter(([event]) => event.type === "close");

const cancelAndReopen = async (deps) => {
  await handlers.handleCancelClick(deps);
  handlers.handleOnUpdate(deps, { newProps: { open: false } });
  handlers.handleOnUpdate(deps, { newProps: { open: true, version } });
};

describe("publisherUploadDialog handlers", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });

  it("refuses a code in the wrong format without calling RouteVN", async () => {
    const deps = createDeps();

    await continueWith(deps, "K7QM-4XR0");

    expect(deps.appService.prepareBuildUpload).not.toHaveBeenCalled();
    expect(deps.store.selectViewData().errorMessage).toBe(
      "Enter the eight-character code from RouteVN Publisher.",
    );
  });

  it("prepares once when Enter and Continue both ask while it runs", async () => {
    const pending = deferred();
    const deps = createDeps({
      appService: { prepareBuildUpload: vi.fn(() => pending.promise) },
    });
    typeCode(deps, "K7QM4XRT");

    const first = handlers.handleCodeKeyDown(deps, {
      _event: { key: "Enter" },
    });
    await handlers.handleContinueClick(deps);
    pending.resolve(prepared());
    await first;

    expect(deps.appService.prepareBuildUpload).toHaveBeenCalledTimes(1);
    expect(deps.store.selectViewData().isConfirmStep).toBe(true);
  });

  it.each(["BBBBBBBB", "K7QM4XRT"])(
    "keeps the new destination when a cancelled code check finishes last (%s)",
    async (firstCode) => {
      const deps = createDeps();
      const pending = deferred();
      deps.appService.prepareBuildUpload.mockReturnValueOnce(pending.promise);

      const first = continueWith(deps, firstCode);
      await cancelAndReopen(deps);
      await continueWith(deps, "K7QM4XRT");
      pending.resolve(
        prepared({
          publicationName: firstCode === "K7QM4XRT" ? "Story One" : "Story Two",
          upload: { url: "https://uploads.example/old", fields: {} },
          storageKey: "old",
        }),
      );
      await first;

      expect(deps.store.selectViewData().destination).toBe(
        "To Story One 0.2.0",
      );
      await handlers.handleUploadClick(deps);
      expect(deps.projectService.uploadPublisherBuild).toHaveBeenCalledWith(
        expect.objectContaining({ upload: prepared().upload }),
      );
      expect(deps.appService.waitForBuildCheck).toHaveBeenCalledWith(
        expect.objectContaining({
          code: "K7QM4XRT",
          storageKey: prepared().storageKey,
        }),
      );
    },
  );

  it("keeps checking the new code when a cancelled check fails", async () => {
    const deps = createDeps();
    const pending = deferred();
    const current = deferred();
    deps.appService.prepareBuildUpload
      .mockReturnValueOnce(pending.promise)
      .mockReturnValueOnce(current.promise);

    const first = continueWith(deps, "BBBBBBBB");
    await cancelAndReopen(deps);
    const second = continueWith(deps, "K7QM4XRT");
    pending.reject(new CreatorUploadError("codeExpired", "expired"));
    await first;

    expect(deps.store.selectViewData()).toMatchObject({
      isCodeStep: true,
      preparing: true,
      errorMessage: undefined,
    });
    current.resolve(prepared());
    await second;
    expect(deps.store.selectViewData().isConfirmStep).toBe(true);
  });

  it("prepares once with the normalized code and shows where it goes", async () => {
    const deps = createDeps();

    await continueWith(deps, " k7qm-4xrt ");

    expect(deps.appService.prepareBuildUpload.mock.calls).toEqual([
      [
        {
          code: "K7QM4XRT",
          publicationTypes: ["VISUAL_NOVEL_STORE"],
        },
      ],
    ]);
    expect(deps.store.selectViewData().isConfirmStep).toBe(true);
  });

  it("says where a code goes when RouteVN refuses it for this source", async () => {
    const deps = createDeps({
      appService: {
        prepareBuildUpload: vi.fn(async () => {
          const error = new CreatorUploadError("wrongType", "wrong type");
          error.publicationType = "ASSET_PACK";
          throw error;
        }),
      },
    });

    await continueWith(deps, "K7QM4XRT");

    const view = deps.store.selectViewData();
    expect(view.isCodeStep).toBe(true);
    expect(view.errorMessage).toMatch(/asset pack/);
  });

  it("names why a code can't be used", async () => {
    const deps = createDeps({
      appService: {
        prepareBuildUpload: vi.fn(async () => {
          throw new CreatorUploadError("codeExpired", "expired");
        }),
      },
    });

    await continueWith(deps, "K7QM4XRT");

    const view = deps.store.selectViewData();
    expect(view.isCodeStep).toBe(true);
    expect(view.errorMessage).toMatch(/has expired/);
  });

  it("builds package.bin, posts it to the form, and waits for the check with its size and SHA-256", async () => {
    const deps = createDeps();
    await continueWith(deps, "K7QM4XRT");

    await handlers.handleUploadClick(deps);

    const [projectData, fileEntries, options] =
      deps.projectService.createPublisherBuild.mock.calls[0];
    expect(projectData).toEqual({ projectData: "story" });
    expect(fileEntries).toEqual([{ fileId: "image-one" }]);
    // A version's build is always package.bin, with no player files.
    expect(options).toEqual({ onProgress: expect.any(Function) });
    expect(deps.projectService.uploadPublisherBuild).toHaveBeenCalledWith(
      expect.objectContaining({
        path: build.path,
        upload: prepared().upload,
      }),
    );
    expect(deps.appService.waitForBuildCheck).toHaveBeenCalledWith(
      expect.objectContaining({
        code: "K7QM4XRT",
        storageKey: "Xk4bP9sLq2Wm7TzA",
        sizeBytes: 4096,
        sha256: SHA256,
      }),
    );
    expect(deps.appService.prepareBuildUpload).toHaveBeenCalledTimes(1);
    const view = deps.store.selectViewData();
    expect(view.isDone).toBe(true);
    expect(view.copy.doneTitle).toBe("Upload successful");
    expect(deps.projectService.discardPublisherBuild).toHaveBeenCalledWith({
      path: build.path,
    });
  });

  it("says Creator can't upload to a Direct Link listing", async () => {
    const deps = createDeps({
      appService: {
        prepareBuildUpload: vi.fn(async () => {
          const error = new CreatorUploadError("wrongType", "wrong type");
          error.publicationType = "VISUAL_NOVEL_DIRECT";
          throw error;
        }),
      },
    });

    await continueWith(deps, "K7QM4XRT");

    const view = deps.store.selectViewData();
    expect(view.isCodeStep).toBe(true);
    expect(view.errorMessage).toBe(
      "Creator can't upload to a Direct Link listing. Use a code from a Visual Novel Store listing.",
    );
    expect(deps.projectService.createPublisherBuild).not.toHaveBeenCalled();
  });

  it("prepares again when the form's ten minutes pass before the upload starts", async () => {
    const fresh = prepared({
      storageKey: "Fresh0Upload0Key",
      upload: {
        url: "https://uploads.example/",
        fields: { key: "incoming/fresh" },
      },
    });
    const deps = createDeps({
      appService: {
        prepareBuildUpload: vi
          .fn()
          .mockResolvedValueOnce(prepared())
          .mockResolvedValueOnce(fresh),
      },
      projectService: {
        createPublisherBuild: vi.fn(async () => {
          vi.setSystemTime(NOW + 600_000);
          return build;
        }),
      },
    });
    await continueWith(deps, "K7QM4XRT");

    await handlers.handleUploadClick(deps);

    expect(deps.appService.prepareBuildUpload).toHaveBeenCalledTimes(2);
    expect(deps.projectService.uploadPublisherBuild).toHaveBeenCalledWith(
      expect.objectContaining({ upload: fresh.upload }),
    );
    expect(deps.appService.waitForBuildCheck).toHaveBeenCalledWith(
      expect.objectContaining({ storageKey: "Fresh0Upload0Key" }),
    );
  });

  it("retries a rejected upload by preparing again, without building again", async () => {
    const deps = createDeps({
      appService: {
        waitForBuildCheck: vi
          .fn()
          .mockResolvedValueOnce({
            status: "REJECTED",
            rejectionCode: "HASH_MISMATCH",
          })
          .mockResolvedValueOnce({ status: "DONE" }),
      },
    });
    await continueWith(deps, "K7QM4XRT");
    await handlers.handleUploadClick(deps);
    expect(deps.store.selectViewData().errorMessage).toBe(
      "The file didn't arrive complete. Try again.",
    );
    expect(deps.projectService.discardPublisherBuild).not.toHaveBeenCalled();

    await handlers.handleRetryClick(deps);

    expect(deps.appService.prepareBuildUpload).toHaveBeenCalledTimes(2);
    expect(deps.projectService.createPublisherBuild).toHaveBeenCalledTimes(1);
    expect(deps.projectService.uploadPublisherBuild).toHaveBeenCalledTimes(2);
    expect(deps.store.selectViewData().isDone).toBe(true);
  });

  it.each(["retry", "expiring form"])(
    "ignores a cancelled %s preparation after the dialog reopens",
    async (reason) => {
      const deps = createDeps();
      const pending = deferred();
      if (reason === "expiring form") {
        deps.appService.prepareBuildUpload.mockResolvedValueOnce(
          prepared({ expiresAt: NOW }),
        );
      }
      await continueWith(deps, "BBBBBBBB");
      if (reason === "retry") {
        deps.projectService.uploadPublisherBuild.mockRejectedValueOnce(
          nativeError("uploadFailed", "connection reset"),
        );
        await handlers.handleUploadClick(deps);
      }
      deps.appService.prepareBuildUpload.mockReturnValueOnce(pending.promise);
      const running =
        reason === "retry"
          ? handlers.handleRetryClick(deps)
          : handlers.handleUploadClick(deps);
      await vi.waitFor(() =>
        expect(deps.appService.prepareBuildUpload).toHaveBeenCalledTimes(2),
      );

      await cancelAndReopen(deps);
      await continueWith(deps, "K7QM4XRT");
      pending.resolve(prepared({ publicationName: "Story Two" }));
      await running;

      expect(deps.projectService.createPublisherBuild).toHaveBeenCalledTimes(1);
      expect(deps.store.selectViewData().destination).toBe(
        "To Story One 0.2.0",
      );
    },
  );

  it("shows a dropped upload with Try again", async () => {
    const deps = createDeps({
      projectService: {
        uploadPublisherBuild: vi.fn(async () => {
          throw nativeError("uploadFailed", "connection reset");
        }),
      },
    });
    await continueWith(deps, "K7QM4XRT");

    await handlers.handleUploadClick(deps);

    const view = deps.store.selectViewData();
    expect(view.errorMessage).toMatch(/didn't finish/);
    expect(view.canRetry).toBe(true);
    expect(view.steps.map(({ state }) => state)).toEqual([
      "done",
      "failed",
      "pending",
    ]);
  });

  it("shows why a build failed, with its details", async () => {
    const deps = createDeps({
      projectService: {
        createPublisherBuild: vi.fn(async () => {
          throw nativeError("buildFailed", "Failed to create package file");
        }),
      },
    });
    await continueWith(deps, "K7QM4XRT");

    await handlers.handleUploadClick(deps);

    const view = deps.store.selectViewData();
    expect(view.errorMessage).toBe(
      "Creator couldn't build the file to upload.",
    );
    expect(view.errorDetails).toMatch(/Failed to create package file/);
  });

  it("stops the upload on Cancel, closes, and drops the build", async () => {
    const upload = deferred();
    const deps = createDeps({
      projectService: {
        uploadPublisherBuild: vi.fn(() => upload.promise),
        cancelPublisherUpload: vi.fn(async () => {
          upload.reject(nativeError("cancelled", "the upload was cancelled"));
        }),
      },
    });
    await continueWith(deps, "K7QM4XRT");
    const running = handlers.handleUploadClick(deps);
    await vi.waitFor(() =>
      expect(deps.projectService.uploadPublisherBuild).toHaveBeenCalled(),
    );

    await handlers.handleCancelClick(deps);
    await running;

    expect(deps.projectService.cancelPublisherUpload).toHaveBeenCalled();
    expect(closeEvents(deps)).toHaveLength(1);
    expect(deps.projectService.discardPublisherBuild).toHaveBeenCalledWith({
      path: build.path,
    });
    expect(deps.appService.waitForBuildCheck).not.toHaveBeenCalled();
  });

  it("stops asking about the check once it is closed", async () => {
    let isCancelled;
    const check = deferred();
    const deps = createDeps({
      appService: {
        waitForBuildCheck: vi.fn((options) => {
          isCancelled = options.isCancelled;
          return check.promise;
        }),
      },
    });
    await continueWith(deps, "K7QM4XRT");
    const running = handlers.handleUploadClick(deps);
    await vi.waitFor(() => expect(isCancelled).toBeDefined());
    expect(isCancelled()).toBe(false);
    expect(deps.store.selectViewData().isChecking).toBe(true);

    await handlers.handleCloseClick(deps);
    check.resolve(undefined);
    await running;

    expect(isCancelled()).toBe(true);
    expect(closeEvents(deps)).toHaveLength(1);
  });

  it("asks for a new code when the code was replaced during the check", async () => {
    const deps = createDeps({
      appService: {
        waitForBuildCheck: vi.fn(async () => {
          throw new CreatorUploadError("uploadNotFound", "replaced");
        }),
      },
    });
    await continueWith(deps, "K7QM4XRT");

    await handlers.handleUploadClick(deps);
    expect(deps.store.selectViewData().needsNewCode).toBe(true);

    await handlers.handleDifferentCodeClick(deps);
    expect(deps.store.selectViewData().isCodeStep).toBe(true);
    expect(deps.projectService.discardPublisherBuild).toHaveBeenCalledWith({
      path: build.path,
    });
    expect(deps.store.selectBuild()).toBeUndefined();
  });

  it("doesn't upload once closed while a fresh form is prepared", async () => {
    const fresh = deferred();
    const deps = createDeps({
      appService: {
        prepareBuildUpload: vi
          .fn()
          .mockResolvedValueOnce(prepared())
          .mockImplementationOnce(() => fresh.promise),
      },
      projectService: {
        createPublisherBuild: vi.fn(async () => {
          vi.setSystemTime(NOW + 600_000);
          return build;
        }),
      },
    });
    await continueWith(deps, "K7QM4XRT");
    const running = handlers.handleUploadClick(deps);
    await vi.waitFor(() =>
      expect(deps.appService.prepareBuildUpload).toHaveBeenCalledTimes(2),
    );

    await handlers.handleCloseClick(deps);
    fresh.resolve(prepared({ storageKey: "Fresh0Upload0Key" }));
    await running;

    expect(deps.projectService.uploadPublisherBuild).not.toHaveBeenCalled();
  });
  it("uploads the asset pack's ZIP when opened from an asset pack", async () => {
    const deps = createDeps({
      appService: {
        prepareBuildUpload: vi.fn(async () =>
          prepared({ publicationType: "ASSET_PACK" }),
        ),
      },
      props: { open: true, assetPackId: "pack-1" },
    });
    await continueWith(deps, "K7QM4XRT");

    await handlers.handleUploadClick(deps);

    expect(
      deps.projectService.createAssetPackPublisherBuild,
    ).toHaveBeenCalledWith({ assetPackId: "pack-1" });
    expect(deps.projectService.createPublisherBuild).not.toHaveBeenCalled();
    expect(deps.projectService.uploadPublisherBuild).toHaveBeenCalledWith(
      expect.objectContaining({ path: build.path }),
    );
    expect(deps.appService.waitForBuildCheck).toHaveBeenCalledWith(
      expect.objectContaining({ sizeBytes: build.sizeBytes, sha256: SHA256 }),
    );
    expect(deps.store.selectViewData().isDone).toBe(true);
  });

  it("uploads the project template's ZIP when opened from Export as template", async () => {
    const deps = createDeps({
      appService: {
        prepareBuildUpload: vi.fn(async () =>
          prepared({ publicationType: "PROJECT_TEMPLATE" }),
        ),
      },
      props: {
        open: true,
        projectTemplate: {
          name: "Project One",
          description: "A starter story.",
        },
      },
    });
    deps.projectService.createProjectTemplatePublisherBuild = vi.fn(
      async ({ onProgress }) => {
        onProgress({ current: 50, total: 200 });
        expect(deps.store.selectViewData().steps[0].detail).toBe("25%");
        return build;
      },
    );
    await continueWith(deps, "K7QM4XRT");

    await handlers.handleUploadClick(deps);

    expect(
      deps.projectService.createProjectTemplatePublisherBuild,
    ).toHaveBeenCalledWith({
      name: "Project One",
      description: "A starter story.",
      onProgress: expect.any(Function),
    });
    expect(deps.projectService.createPublisherBuild).not.toHaveBeenCalled();
    expect(deps.projectService.uploadPublisherBuild).toHaveBeenCalledWith(
      expect.objectContaining({ path: build.path }),
    );
    expect(deps.appService.waitForBuildCheck).toHaveBeenCalledWith(
      expect.objectContaining({ sizeBytes: build.sizeBytes, sha256: SHA256 }),
    );
    expect(deps.store.selectViewData().isDone).toBe(true);
  });
});
