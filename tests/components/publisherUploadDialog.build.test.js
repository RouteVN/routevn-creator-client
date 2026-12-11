import { describe, expect, it, vi } from "vitest";
import * as handlers from "../../src/components/publisherUploadDialog/publisherUploadDialog.handlers.js";
import * as dialogStore from "../../src/components/publisherUploadDialog/publisherUploadDialog.store.js";
import { initialProjectData } from "../../src/deps/services/shared/projectRepository.js";
import { createProjectExportService } from "../../src/deps/services/shared/projectExportService.js";
import { EN_I18N } from "../support/i18n.js";

// A version's build made as the app makes it: the dialog asks the real
// export data and export service, and only the native file adapter is faked.

const build = {
  path: "/tmp/builds/build-one.bin",
  sizeBytes: 4096,
  sha256: "b".repeat(64),
};

const projectInfo = {
  id: "project-1",
  name: "Project One",
  namespace: "namespace-one",
  iconFileId: "icon-one",
};

const createDeps = () => {
  const state = dialogStore.createInitialState();
  const store = Object.fromEntries(
    Object.entries(dialogStore)
      .filter(([name]) => name !== "createInitialState")
      .map(([name, fn]) => [
        name,
        (payload) => fn({ state, i18n: EN_I18N }, payload),
      ]),
  );
  // Versions opens the dialog with the version alone.
  store.syncFromProps({
    props: { open: true, version: { id: "v1", name: "0.2.0", actionIndex: 3 } },
  });
  const fileAdapter = { createPublisherBuild: vi.fn(async () => build) };
  const getCurrentReference = vi.fn(() => ({ projectId: "project-1" }));
  // Only a Web export reads player files and screen backgrounds.
  const getFileContent = vi.fn(async () => {
    throw new Error("A version's build reads no project file in JavaScript.");
  });
  const exportService = createProjectExportService({
    fileAdapter,
    filePicker: {},
    getCurrentReference,
    getFileContent,
  });
  const projectService = {
    getCurrentProjectInfo: vi.fn(async () => projectInfo),
    getCurrentPlatformDetails: vi.fn(async () => undefined),
    loadRepositoryState: vi.fn(async () => structuredClone(initialProjectData)),
    createPublisherBuild: exportService.createPublisherBuild,
    uploadPublisherBuild: vi.fn(async () => {}),
    cancelPublisherUpload: vi.fn(async () => {}),
    discardPublisherBuild: vi.fn(async () => {}),
  };
  return {
    deps: {
      store,
      render: vi.fn(),
      dispatchEvent: vi.fn(),
      i18n: EN_I18N,
      appService: {
        getAppVersion: vi.fn(() => "1.0.0"),
        prepareBuildUpload: vi.fn(async () => ({
          publicationType: "VISUAL_NOVEL_STORE",
          publicationName: "Story One",
          versionName: "0.2.0",
          storageKey: "Xk4bP9sLq2Wm7TzA",
          upload: { url: "https://uploads.example/", fields: { key: "one" } },
          expiresAt: Date.now() + 600_000,
        })),
        waitForBuildCheck: vi.fn(async () => ({ status: "DONE" })),
      },
      projectService,
    },
    fileAdapter,
    getCurrentReference,
    getFileContent,
  };
};

describe("publisherUploadDialog version build", () => {
  it("names package.bin by the project, with no platform details", async () => {
    const { deps, fileAdapter, getCurrentReference, getFileContent } =
      createDeps();

    handlers.handleCodeInput(deps, {
      _event: { detail: { value: "K7QM4XRT" } },
    });
    await handlers.handleContinueClick(deps);
    await handlers.handleUploadClick(deps);

    expect(deps.store.selectViewData().isDone).toBe(true);
    expect(deps.projectService.loadRepositoryState).toHaveBeenCalledWith(3);
    expect(
      deps.projectService.getCurrentPlatformDetails,
    ).not.toHaveBeenCalled();
    expect(getFileContent).not.toHaveBeenCalled();

    expect(fileAdapter.createPublisherBuild).toHaveBeenCalledTimes(1);
    const [request] = fileAdapter.createPublisherBuild.mock.calls[0];
    // No build kind and no player files: package.bin is all a version sends.
    expect(Object.keys(request).sort()).toEqual([
      "fileEntries",
      "getCurrentReference",
      "options",
      "projectData",
    ]);
    expect(request.getCurrentReference).toBe(getCurrentReference);
    expect(request.options).toEqual({ onProgress: expect.any(Function) });
    expect(request.projectData.bundleMetadata.project).toEqual({
      namespace: "namespace-one",
      title: "Project One",
      iconFileId: "icon-one",
    });
    expect(request.fileEntries).toContainEqual(
      expect.objectContaining({ id: "icon-one", mimeType: "image/png" }),
    );
  });
});
