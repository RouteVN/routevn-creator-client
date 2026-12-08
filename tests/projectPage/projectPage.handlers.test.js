import { describe, expect, it, vi } from "vitest";
import * as projectPageHandlers from "../../src/pages/project/project.handlers.js";
import { EN_I18N } from "../support/i18n.js";
import { mountHandlers } from "../support/mountHandlers.js";

const {
  handleAnalyticsLinkClick,
  handleAnalyticsLinkKeyDown,
  handleBackButtonKeyDown,
  handleBeforeMount,
  handleEditDialogIconClick,
  handleEditFormAction,
  handleProjectActionMenuClickItem,
  handleProjectActionsClick,
  handlePublisherUploadClose,
  handleSceneTextAnalyticsRetry,
} = projectPageHandlers;

// Adds what mounting the page needs besides the project load under test.
const withMountDeps = (deps) => ({
  ...deps,
  appService: {
    getPlatform: vi.fn(() => "android"),
    ...deps.appService,
  },
  projectService: {
    subscribeProjectState: vi.fn(() => vi.fn()),
    ...deps.projectService,
  },
  store: {
    setPlatform: vi.fn(),
    setUiConfig: vi.fn(),
    ...deps.store,
  },
});

const mountProjectPage = (deps) => mountHandlers(projectPageHandlers, deps);

const createDeps = () => ({
  appService: {
    getPayload: vi.fn(() => ({ p: "project-1" })),
    navigate: vi.fn(),
    backToProjects: vi.fn(),
  },
});

const createKeyEvent = (key) => ({
  key,
  preventDefault: vi.fn(),
});

const withProjectAnalyticsRequestState = (store = {}) => {
  let requestId = 0;

  return {
    setSceneTextAnalyticsStatus: vi.fn(),
    ...store,
    selectProjectAnalyticsRequestId: vi.fn(() => requestId),
    setProjectAnalyticsRequestId: vi.fn((payload) => {
      requestId = payload.requestId;
    }),
  };
};

describe("project page handlers", () => {
  it("loads resource counts before resolving per-scene text analytics", async () => {
    let resolveSceneTextStats;
    const sceneTextStatsPromise = new Promise((resolve) => {
      resolveSceneTextStats = resolve;
    });
    const repositoryState = {
      project: { resolution: { width: 1920, height: 1080 } },
      scenes: {
        items: {
          "scene-1": { id: "scene-1", name: "Opening", type: "scene" },
        },
        tree: [{ id: "scene-1" }],
      },
      images: {
        items: {
          "image-1": { id: "image-1", type: "image" },
        },
      },
    };
    const deps = withMountDeps({
      appService: {
        getCurrentProjectEntry: vi.fn(() => ({ source: "local" })),
      },
      projectService: {
        getCurrentProjectInfo: vi.fn(async () => ({
          name: "Project One",
          language: "en",
        })),
        getRepositoryState: vi.fn(() => repositoryState),
        ensureSceneTextStats: vi.fn(() => sceneTextStatsPromise),
      },
      store: withProjectAnalyticsRequestState({
        setCurrentProject: vi.fn(),
        setProjectAnalytics: vi.fn(),
        selectCurrentProject: vi.fn(() => ({ language: "en" })),
      }),
      render: vi.fn(),
      i18n: EN_I18N,
    });

    const page = mountProjectPage(deps);

    await vi.waitFor(() => {
      expect(deps.projectService.ensureSceneTextStats).toHaveBeenCalledWith({
        sceneIds: ["scene-1"],
        language: "en",
      });
    });
    expect(deps.store.setProjectAnalytics).toHaveBeenCalledTimes(1);
    expect(deps.store.setSceneTextAnalyticsStatus).toHaveBeenLastCalledWith({
      status: "loading",
    });
    expect(deps.render).toHaveBeenCalledTimes(1);

    resolveSceneTextStats({
      "scene-1": {
        lineCount: 2,
        wordCount: 45,
        characterCount: 180,
        language: "en",
      },
    });
    await page.afterMount;
    await vi.waitFor(() => {
      expect(deps.store.setSceneTextAnalyticsStatus).toHaveBeenLastCalledWith({
        status: "ready",
      });
    });

    expect(deps.projectService.ensureSceneTextStats).toHaveBeenCalledWith({
      sceneIds: ["scene-1"],
      language: "en",
    });
    expect(deps.store.setProjectAnalytics).toHaveBeenCalledTimes(2);
    expect(deps.store.setProjectAnalytics).toHaveBeenLastCalledWith({
      analytics: expect.objectContaining({
        scenes: [
          {
            id: "scene-1",
            name: "Opening",
            textStats: {
              lineCount: 2,
              wordCount: 45,
              characterCount: 180,
              language: "en",
            },
          },
        ],
      }),
    });
    expect(deps.store.setSceneTextAnalyticsStatus).toHaveBeenLastCalledWith({
      status: "ready",
    });
    expect(deps.render).toHaveBeenCalledTimes(2);
  });

  it("recalculates missing scene text analytics instead of completing with partial results", async () => {
    const repositoryState = {
      project: { resolution: { width: 1920, height: 1080 } },
      scenes: {
        items: {
          "scene-1": { id: "scene-1", name: "Opening", type: "scene" },
        },
        tree: [{ id: "scene-1" }],
      },
    };
    const ensureSceneTextStats = vi
      .fn()
      .mockRejectedValueOnce(new Error("temporary scene projection failure"))
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({
        "scene-1": {
          lineCount: 2,
          wordCount: 45,
          characterCount: 180,
          language: "en",
        },
      });
    const deps = withMountDeps({
      appService: {
        getCurrentProjectEntry: vi.fn(() => ({ source: "local" })),
      },
      projectService: {
        getCurrentProjectInfo: vi.fn(async () => ({
          name: "Project One",
          language: "en",
        })),
        getRepositoryState: vi.fn(() => repositoryState),
        ensureSceneTextStats,
      },
      store: withProjectAnalyticsRequestState({
        setCurrentProject: vi.fn(),
        setProjectAnalytics: vi.fn(),
        selectCurrentProject: vi.fn(() => ({ language: "en" })),
      }),
      render: vi.fn(),
      i18n: EN_I18N,
    });

    const page = mountProjectPage(deps);

    await vi.waitFor(
      () => {
        expect(ensureSceneTextStats).toHaveBeenCalledTimes(3);
        expect(deps.store.setProjectAnalytics).toHaveBeenLastCalledWith({
          analytics: expect.objectContaining({
            scenes: [
              expect.objectContaining({
                id: "scene-1",
                textStats: expect.objectContaining({ wordCount: 45 }),
              }),
            ],
          }),
        });
      },
      { timeout: 1_500 },
    );
    await page.afterMount;
  });

  it("stops retrying permanent failures and exposes an analytics error", async () => {
    const repositoryState = {
      project: { resolution: { width: 1920, height: 1080 } },
      scenes: {
        items: {
          "scene-1": { id: "scene-1", name: "Opening", type: "scene" },
        },
        tree: [{ id: "scene-1" }],
      },
    };
    const ensureSceneTextStats = vi.fn(async () => {
      throw new Error("malformed scene projection");
    });
    const deps = withMountDeps({
      appService: {
        getCurrentProjectEntry: vi.fn(() => ({ source: "local" })),
      },
      projectService: {
        getCurrentProjectInfo: vi.fn(async () => ({
          name: "Project One",
          language: "en",
        })),
        getRepositoryState: vi.fn(() => repositoryState),
        ensureSceneTextStats,
      },
      store: withProjectAnalyticsRequestState({
        setCurrentProject: vi.fn(),
        setProjectAnalytics: vi.fn(),
        selectCurrentProject: vi.fn(() => ({ language: "en" })),
      }),
      render: vi.fn(),
      i18n: EN_I18N,
    });

    const page = mountProjectPage(deps);

    await vi.waitFor(
      () => {
        expect(deps.store.setSceneTextAnalyticsStatus).toHaveBeenLastCalledWith(
          {
            status: "error",
          },
        );
      },
      { timeout: 1_500 },
    );
    await page.afterMount;
    expect(ensureSceneTextStats).toHaveBeenCalledTimes(3);
  });

  it("stops loading the project when the page closes before its details load", async () => {
    let projectOpen = true;
    let resolveProjectInfo;
    // Like the project service, reading the repository fails once the
    // project is no longer open.
    const getRepositoryState = vi.fn(() => {
      if (!projectOpen) {
        throw new Error(
          "Repository not initialized. Call ensureRepository() first.",
        );
      }
      return {
        project: { resolution: { width: 1920, height: 1080 } },
        scenes: {
          items: {
            "scene-1": { id: "scene-1", name: "Opening", type: "scene" },
          },
          tree: [{ id: "scene-1" }],
        },
      };
    });
    const deps = withMountDeps({
      appService: {
        getCurrentProjectEntry: vi.fn(() => ({ source: "local" })),
      },
      projectService: {
        ensureRepository: vi.fn(async () => {}),
        getCurrentProjectInfo: vi.fn(
          () =>
            new Promise((resolve) => {
              resolveProjectInfo = resolve;
            }),
        ),
        getRepositoryState,
        ensureSceneTextStats: vi.fn(async () => ({})),
      },
      store: withProjectAnalyticsRequestState({
        setCurrentProject: vi.fn(),
        setProjectAnalytics: vi.fn(),
        selectCurrentProject: vi.fn(() => ({ language: "en" })),
      }),
      render: vi.fn(),
      i18n: EN_I18N,
    });

    const page = mountProjectPage(deps);
    await vi.waitFor(() =>
      expect(deps.projectService.getCurrentProjectInfo).toHaveBeenCalledOnce(),
    );

    // The user leaves the project: the page closes, then the project does.
    page.unmount();
    projectOpen = false;
    resolveProjectInfo({ name: "Project One", language: "en" });

    await expect(page.afterMount).resolves.toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(getRepositoryState).not.toHaveBeenCalled();
    expect(deps.store.setProjectAnalytics).not.toHaveBeenCalled();
    expect(deps.projectService.ensureSceneTextStats).not.toHaveBeenCalled();
  });

  it("shows feedback when a manual analytics retry keeps failing", async () => {
    const deps = {
      appService: {
        showToast: vi.fn(),
      },
      projectService: {
        getRepositoryState: vi.fn(() => ({
          scenes: {
            items: {
              "scene-1": { id: "scene-1", name: "Opening", type: "scene" },
            },
            tree: [{ id: "scene-1" }],
          },
        })),
        ensureSceneTextStats: vi.fn(async () => {
          throw new Error("malformed scene projection");
        }),
      },
      store: withProjectAnalyticsRequestState({
        setProjectAnalytics: vi.fn(),
        selectCurrentProject: vi.fn(() => ({ language: "en" })),
      }),
      render: vi.fn(),
      i18n: EN_I18N,
    };

    await handleSceneTextAnalyticsRetry(deps);

    expect(deps.projectService.ensureSceneTextStats).toHaveBeenCalledTimes(3);
    expect(deps.appService.showToast).toHaveBeenCalledWith({
      message: EN_I18N.projectPage.failedCalculateSceneTextAnalytics,
    });
  });

  it("suppresses failure feedback from a superseded manual retry", async () => {
    let rejectFinalAttempt;
    const finalAttempt = new Promise((_resolve, reject) => {
      rejectFinalAttempt = reject;
    });
    const ensureSceneTextStats = vi
      .fn()
      .mockRejectedValueOnce(new Error("temporary projection failure"))
      .mockRejectedValueOnce(new Error("temporary projection failure"))
      .mockReturnValueOnce(finalAttempt);
    const deps = {
      appService: {
        showToast: vi.fn(),
      },
      projectService: {
        getRepositoryState: vi.fn(() => ({
          scenes: {
            items: {
              "scene-1": { id: "scene-1", name: "Opening", type: "scene" },
            },
            tree: [{ id: "scene-1" }],
          },
        })),
        ensureSceneTextStats,
      },
      store: withProjectAnalyticsRequestState({
        setProjectAnalytics: vi.fn(),
        selectCurrentProject: vi.fn(() => ({ language: "en" })),
      }),
      render: vi.fn(),
      i18n: EN_I18N,
    };

    const retryPromise = handleSceneTextAnalyticsRetry(deps);
    await vi.waitFor(
      () => {
        expect(ensureSceneTextStats).toHaveBeenCalledTimes(3);
      },
      { timeout: 1_500 },
    );

    deps.store.setProjectAnalyticsRequestId({ requestId: 2 });
    rejectFinalAttempt(new Error("permanent projection failure"));
    await retryPromise;

    expect(deps.appService.showToast).not.toHaveBeenCalled();
    expect(deps.store.setSceneTextAnalyticsStatus).not.toHaveBeenCalledWith({
      status: "error",
    });
  });

  it("refreshes analytics from repository state subscriptions", async () => {
    let projectStateListener;
    const unsubscribe = vi.fn();
    const deps = {
      appService: {
        getPlatform: vi.fn(() => "web"),
        getCurrentProjectEntry: vi.fn(() => ({ source: "local" })),
      },
      projectService: {
        // The project details stay loading; only state updates refresh.
        getCurrentProjectInfo: vi.fn(() => new Promise(() => {})),
        subscribeProjectState: vi.fn((listener) => {
          projectStateListener = listener;
          return unsubscribe;
        }),
        ensureSceneTextStats: vi.fn(async () => ({
          "scene-1": {
            lineCount: 2,
            wordCount: 45,
            characterCount: 180,
            language: "en",
          },
        })),
      },
      store: withProjectAnalyticsRequestState({
        setPlatform: vi.fn(),
        setUiConfig: vi.fn(),
        setCurrentProject: vi.fn(),
        setProjectAnalytics: vi.fn(),
        selectCurrentProject: vi.fn(() => ({ language: "en" })),
      }),
      render: vi.fn(),
      i18n: EN_I18N,
    };

    const cleanup = handleBeforeMount(deps);
    projectStateListener({
      repositoryState: {
        images: {
          items: {
            "image-1": { id: "image-1", type: "image" },
            "image-2": { id: "image-2", type: "image" },
          },
        },
      },
    });

    expect(deps.projectService.subscribeProjectState).toHaveBeenCalledWith(
      expect.any(Function),
      { emitCurrent: false },
    );
    expect(deps.store.setProjectAnalytics).toHaveBeenCalledWith({
      analytics: expect.objectContaining({
        resourceGroups: expect.arrayContaining([
          expect.objectContaining({
            key: "assets",
            resources: expect.arrayContaining([{ key: "images", count: 2 }]),
          }),
        ]),
      }),
    });
    projectStateListener({
      repositoryState: {
        scenes: {
          items: {
            "scene-1": { id: "scene-1", name: "Opening", type: "scene" },
          },
          tree: [{ id: "scene-1" }],
        },
      },
    });

    await vi.waitFor(() => {
      expect(deps.projectService.ensureSceneTextStats).toHaveBeenCalledWith({
        sceneIds: ["scene-1"],
        language: "en",
      });
      expect(deps.store.setProjectAnalytics).toHaveBeenLastCalledWith({
        analytics: expect.objectContaining({
          scenes: [
            expect.objectContaining({
              id: "scene-1",
              textStats: expect.objectContaining({ language: "en" }),
            }),
          ],
        }),
      });
    });

    cleanup();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("does not let an older manual refresh overwrite newer repository analytics", async () => {
    let projectStateListener;
    let resolveManualSceneTextStats;
    let currentProject = { language: "en" };
    const manualSceneTextStatsPromise = new Promise((resolve) => {
      resolveManualSceneTextStats = resolve;
    });
    const initialRepositoryState = {
      project: { resolution: { width: 1920, height: 1080 } },
      images: {
        items: {
          "image-1": { id: "image-1", type: "image" },
        },
      },
      scenes: {
        items: {
          "scene-1": { id: "scene-1", name: "Older Scene", type: "scene" },
        },
        tree: [{ id: "scene-1" }],
      },
    };
    const newerRepositoryState = {
      ...initialRepositoryState,
      images: {
        items: {
          "image-1": { id: "image-1", type: "image" },
          "image-2": { id: "image-2", type: "image" },
        },
      },
      scenes: {
        items: {
          "scene-1": { id: "scene-1", name: "Newer Scene", type: "scene" },
        },
        tree: [{ id: "scene-1" }],
      },
    };
    const ensureSceneTextStats = vi
      .fn()
      .mockImplementationOnce(() => manualSceneTextStatsPromise)
      .mockResolvedValueOnce({
        "scene-1": {
          lineCount: 2,
          wordCount: 22,
          characterCount: 88,
          language: "en",
        },
      });
    const deps = {
      appService: {
        getPlatform: vi.fn(() => "web"),
        getCurrentProjectEntry: vi.fn(() => ({ source: "local" })),
      },
      projectService: {
        getCurrentProjectInfo: vi.fn(async () => ({
          name: "Project One",
          language: "en",
        })),
        getRepositoryState: vi.fn(() => initialRepositoryState),
        subscribeProjectState: vi.fn((listener) => {
          projectStateListener = listener;
          return vi.fn();
        }),
        ensureSceneTextStats,
      },
      store: withProjectAnalyticsRequestState({
        setPlatform: vi.fn(),
        setUiConfig: vi.fn(),
        setCurrentProject: vi.fn(({ project }) => {
          currentProject = { ...currentProject, ...project };
        }),
        selectCurrentProject: vi.fn(() => currentProject),
        setProjectAnalytics: vi.fn(),
      }),
      render: vi.fn(),
      i18n: EN_I18N,
    };

    const page = mountProjectPage(deps);
    await vi.waitFor(() => {
      expect(ensureSceneTextStats).toHaveBeenCalledTimes(1);
    });

    projectStateListener({ repositoryState: newerRepositoryState });
    await vi.waitFor(() => {
      expect(ensureSceneTextStats).toHaveBeenCalledTimes(2);
      expect(deps.store.setProjectAnalytics).toHaveBeenLastCalledWith({
        analytics: expect.objectContaining({
          resourceGroups: expect.arrayContaining([
            expect.objectContaining({
              key: "assets",
              resources: expect.arrayContaining([{ key: "images", count: 2 }]),
            }),
          ]),
          scenes: [
            expect.objectContaining({
              name: "Newer Scene",
              textStats: expect.objectContaining({ wordCount: 22 }),
            }),
          ],
        }),
      });
    });
    const renderCountAfterNewerRefresh = deps.render.mock.calls.length;

    resolveManualSceneTextStats({
      "scene-1": {
        lineCount: 1,
        wordCount: 11,
        characterCount: 44,
        language: "en",
      },
    });
    await page.afterMount;
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(deps.render).toHaveBeenCalledTimes(renderCountAfterNewerRefresh);
    expect(deps.store.setProjectAnalytics).toHaveBeenLastCalledWith({
      analytics: expect.objectContaining({
        resourceGroups: expect.arrayContaining([
          expect.objectContaining({
            key: "assets",
            resources: expect.arrayContaining([{ key: "images", count: 2 }]),
          }),
        ]),
        scenes: [
          expect.objectContaining({
            name: "Newer Scene",
            textStats: expect.objectContaining({ wordCount: 22 }),
          }),
        ],
      }),
    });
    page.unmount();
  });

  it("requires project icon sources to be at least 512px", async () => {
    const deps = {
      appService: {
        pickFiles: vi.fn(async () => undefined),
      },
      store: {},
      render: vi.fn(),
      i18n: EN_I18N,
    };

    await handleEditDialogIconClick(deps);

    expect(deps.appService.pickFiles).toHaveBeenCalledWith({
      accept: "image/*",
      multiple: false,
      validations: [
        {
          type: "image-min-size",
          minWidth: 512,
          minHeight: 512,
        },
      ],
    });
  });

  it("activates Back to Projects from Enter and Space", () => {
    const deps = createDeps();
    const enterEvent = createKeyEvent("Enter");
    const spaceEvent = createKeyEvent(" ");

    handleBackButtonKeyDown(deps, {
      _event: enterEvent,
    });
    handleBackButtonKeyDown(deps, {
      _event: spaceEvent,
    });

    expect(enterEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(spaceEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(deps.appService.backToProjects).toHaveBeenCalledTimes(2);
  });

  it("ignores unrelated Back to Projects key presses", () => {
    const deps = createDeps();
    const event = createKeyEvent("ArrowRight");

    handleBackButtonKeyDown(deps, {
      _event: event,
    });

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(deps.appService.backToProjects).not.toHaveBeenCalled();
  });

  it("opens resource analytics in their resource pages", () => {
    const deps = createDeps();

    handleAnalyticsLinkClick(deps, {
      _event: {
        currentTarget: {
          dataset: { resourceKey: "images" },
        },
      },
    });

    expect(deps.appService.navigate).toHaveBeenCalledWith("/project/images", {
      p: "project-1",
    });
  });

  it("opens character and scene analytics in their editors", () => {
    const deps = createDeps();

    handleAnalyticsLinkClick(deps, {
      _event: {
        currentTarget: {
          dataset: { characterId: "character-1" },
        },
      },
    });
    handleAnalyticsLinkClick(deps, {
      _event: {
        currentTarget: {
          dataset: { sceneId: "scene-1" },
        },
      },
    });

    expect(deps.appService.navigate).toHaveBeenNthCalledWith(
      1,
      "/project/character-sprites",
      {
        p: "project-1",
        characterId: "character-1",
      },
    );
    expect(deps.appService.navigate).toHaveBeenNthCalledWith(
      2,
      "/project/scene-editor",
      {
        p: "project-1",
        s: "scene-1",
      },
    );
  });

  it("supports keyboard activation for analytics links", () => {
    const deps = createDeps();
    const enterEvent = {
      ...createKeyEvent("Enter"),
      currentTarget: {
        dataset: { resourceKey: "scenes" },
      },
    };
    const unrelatedEvent = {
      ...createKeyEvent("ArrowRight"),
      currentTarget: {
        dataset: { resourceKey: "images" },
      },
    };

    handleAnalyticsLinkKeyDown(deps, { _event: enterEvent });
    handleAnalyticsLinkKeyDown(deps, { _event: unrelatedEvent });

    expect(enterEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(unrelatedEvent.preventDefault).not.toHaveBeenCalled();
    expect(deps.appService.navigate).toHaveBeenCalledTimes(1);
    expect(deps.appService.navigate).toHaveBeenCalledWith("/project/scenes", {
      p: "project-1",
    });
  });

  // Deps for "Export source" on a local mobile project named Project One.
  const createZipExportDeps = ({
    platform = "android",
    saveFilePicker = vi.fn(async () => "content://saved/project.zip"),
    exportProjectZip = vi.fn(async () => ({
      name: "Project One-20261203-101500.zip",
    })),
  } = {}) => ({
    appService: {
      getPlatform: vi.fn(() => platform),
      getCurrentProjectEntry: vi.fn(() => ({
        id: "project-1",
        source: "local",
      })),
      saveFilePicker,
      showAlert: vi.fn(),
    },
    projectService: { exportProjectZip },
    store: {
      closeProjectActionMenu: vi.fn(),
      selectCurrentProject: vi.fn(() => ({ name: "Project One" })),
      setProjectExportLoading: vi.fn(),
    },
    render: vi.fn(),
    i18n: EN_I18N,
  });

  const clickExportSource = (deps) =>
    handleProjectActionMenuClickItem(deps, {
      _event: { detail: { item: { value: "export" } } },
    });

  it.each(["android", "ios"])(
    "saves a local %s project as a zip chosen in the save dialog",
    async (platform) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(2026, 11, 3, 10, 15, 0));
      const deps = createZipExportDeps({ platform });
      try {
        await clickExportSource(deps);
      } finally {
        vi.useRealTimers();
      }

      const copy = EN_I18N.projectPage;
      expect(deps.appService.saveFilePicker).toHaveBeenCalledWith({
        title: copy.selectExportFolderTitle,
        defaultPath: "Project One-20261203-101500.zip",
        filters: [{ name: copy.zipFileTypeName, extensions: ["zip"] }],
        mimeType: "application/zip",
      });
      expect(deps.projectService.exportProjectZip).toHaveBeenCalledWith({
        projectId: "project-1",
        uri: "content://saved/project.zip",
      });
      expect(
        deps.store.setProjectExportLoading.mock.calls.map(([call]) => call),
      ).toEqual([{ isLoading: true }, { isLoading: false }]);
      expect(deps.appService.showAlert).toHaveBeenCalledWith({
        message: 'Project exported to "Project One-20261203-101500.zip".',
        title: copy.exportCompleteTitle,
      });
    },
  );

  it("does nothing more when the save dialog is cancelled", async () => {
    const deps = createZipExportDeps({
      saveFilePicker: vi.fn(async () => undefined),
    });

    await clickExportSource(deps);

    expect(deps.projectService.exportProjectZip).not.toHaveBeenCalled();
    expect(deps.store.setProjectExportLoading).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
  });

  it("alerts and exports nothing when the save dialog fails", async () => {
    const deps = createZipExportDeps({
      saveFilePicker: vi.fn(async () => {
        throw new Error("Another document picker is already open.");
      }),
    });

    await clickExportSource(deps);

    const copy = EN_I18N.projectPage;
    expect(deps.appService.saveFilePicker).toHaveBeenCalledTimes(1);
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: copy.failedSelectExportFolder,
      title: copy.errorTitle,
    });
    expect(deps.projectService.exportProjectZip).not.toHaveBeenCalled();
  });

  it("leads a failed project export alert with the localized message", async () => {
    const deps = createZipExportDeps({
      exportProjectZip: vi.fn(async () => {
        throw new Error("Failed to save the project ZIP.");
      }),
    });

    await clickExportSource(deps);

    const copy = EN_I18N.projectPage;
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: `${copy.failedExportProject}\n\n${copy.errorDetailsLabel}\nFailed to save the project ZIP.`,
      title: copy.errorTitle,
    });
    expect(deps.store.setProjectExportLoading).toHaveBeenLastCalledWith({
      isLoading: false,
    });
  });

  it.each([
    ["web", "local", ["exportTemplate"]],
    ["android", "cloud", ["exportTemplate"]],
    ["android", "local", ["export", "exportTemplate"]],
  ])(
    "offers Export as template on %s for a %s project",
    (platform, source, values) => {
      const deps = {
        appService: {
          getPlatform: vi.fn(() => platform),
          getCurrentProjectEntry: vi.fn(() => ({ id: "project-1", source })),
        },
        store: { openProjectActionMenu: vi.fn() },
        render: vi.fn(),
        i18n: EN_I18N,
      };
      const _event = {
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        currentTarget: {
          getBoundingClientRect: () => ({ left: 0, right: 40, bottom: 40 }),
        },
      };

      handleProjectActionsClick(deps, { _event });

      const { items } = deps.store.openProjectActionMenu.mock.calls[0][0];
      expect(items.map((item) => item.value)).toEqual(values);
      expect(items.at(-1).label).toBe(EN_I18N.projectPage.exportTemplate);
    },
  );

  it("offers Export as template as a ZIP file or to RouteVN Publisher in the desktop app", () => {
    const deps = {
      appService: {
        getPlatform: vi.fn(() => "tauri"),
        getCurrentProjectEntry: vi.fn(() => ({ id: "project-1" })),
      },
      store: { openProjectActionMenu: vi.fn() },
      render: vi.fn(),
      i18n: EN_I18N,
    };
    const _event = {
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      currentTarget: {
        getBoundingClientRect: () => ({ left: 0, right: 40, bottom: 40 }),
      },
    };

    handleProjectActionsClick(deps, { _event });

    const { items } = deps.store.openProjectActionMenu.mock.calls[0][0];
    expect(items).toEqual([
      {
        label: "Export as template",
        type: "item",
        items: [
          { label: "ZIP File", type: "item", value: "exportTemplate" },
          {
            label: "RouteVN Publisher",
            type: "item",
            value: "exportTemplatePublisher",
          },
        ],
      },
    ]);
  });

  it("offers Export as template as a ZIP file or to RouteVN Publisher on iOS", () => {
    const deps = {
      appService: {
        getPlatform: vi.fn(() => "ios"),
        getCurrentProjectEntry: vi.fn(() => ({
          id: "project-1",
          source: "local",
        })),
      },
      store: { openProjectActionMenu: vi.fn() },
      render: vi.fn(),
      i18n: EN_I18N,
    };
    const _event = {
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      currentTarget: {
        getBoundingClientRect: () => ({ left: 0, right: 40, bottom: 40 }),
      },
    };

    handleProjectActionsClick(deps, { _event });

    const { items } = deps.store.openProjectActionMenu.mock.calls[0][0];
    expect(items.map((item) => item.value)).toEqual(["export", undefined]);
    expect(items[1].items.map((item) => item.value)).toEqual([
      "exportTemplate",
      "exportTemplatePublisher",
    ]);
  });

  const createTemplateExportDeps = ({ prepareProjectTemplate } = {}) => {
    const progressDialog = {
      waitForPaint: vi.fn(async () => {}),
      update: vi.fn(),
      close: vi.fn(),
    };
    const bundle = new Blob(["zip"], { type: "application/zip" });
    return {
      bundle,
      progressDialog,
      deps: {
        appService: {
          saveFilePicker: vi.fn(async () => "/exports/Night Train.zip"),
          showProgressDialog: vi.fn(() => progressDialog),
          writeFile: vi.fn(async (path) => path),
          showAlert: vi.fn(),
          showToast: vi.fn(),
        },
        projectService: {
          prepareProjectTemplate:
            prepareProjectTemplate ??
            vi.fn(async () => ({ repository: { id: 1 } })),
          createProjectTemplateBundle: vi.fn(async ({ onProgress }) => {
            onProgress({ current: 50, total: 200 });
            return bundle;
          }),
        },
        store: {
          closeProjectActionMenu: vi.fn(),
          selectCurrentProject: vi.fn(() => ({
            name: "Night Train",
            description: "A starter mystery.",
          })),
        },
        render: vi.fn(),
        i18n: EN_I18N,
      },
    };
  };

  it("exports the project as a template file from the action menu", async () => {
    const { deps, bundle, progressDialog } = createTemplateExportDeps();

    await handleProjectActionMenuClickItem(deps, {
      _event: { detail: { item: { value: "exportTemplate" } } },
    });

    const copy = EN_I18N.projectPage;
    expect(deps.projectService.prepareProjectTemplate).toHaveBeenCalledWith({
      name: "Night Train",
      description: "A starter mystery.",
    });
    expect(deps.appService.saveFilePicker).toHaveBeenCalledWith({
      title: copy.saveTemplateTitle,
      defaultPath: "Night Train.zip",
      filters: [{ name: copy.zipFileTypeName, extensions: ["zip"] }],
    });
    expect(
      deps.projectService.createProjectTemplateBundle,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        repository: { id: 1 },
        name: "Night Train",
        description: "A starter mystery.",
      }),
    );
    expect(progressDialog.update).toHaveBeenCalledWith({
      status: "Reading files… 25%",
      progress: { current: 50, total: 200 },
    });
    expect(deps.appService.writeFile).toHaveBeenCalledWith(
      "/exports/Night Train.zip",
      bundle,
    );
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      title: copy.exportCompleteTitle,
      message: "Template saved to: /exports/Night Train.zip",
    });
  });

  it("refuses a project a template cannot hold before asking where to save", async () => {
    const { ProjectTemplateExportError } = await import(
      "../../src/internal/projectTemplatePackage.js"
    );
    const { deps } = createTemplateExportDeps({
      prepareProjectTemplate: vi.fn(async () => {
        throw new ProjectTemplateExportError(
          "project_template_too_many_files",
          "The project uses 2001 files.",
        );
      }),
    });

    await handleProjectActionMenuClickItem(deps, {
      _event: { detail: { item: { value: "exportTemplate" } } },
    });

    expect(deps.appService.saveFilePicker).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      title: EN_I18N.projectPage.errorTitle,
      message:
        "This project uses more than 2000 files, the most a template can hold.",
    });
  });

  it("opens the upload dialog for the project as a template from RouteVN Publisher", async () => {
    const { deps } = createTemplateExportDeps();
    deps.store.openPublisherUpload = vi.fn();

    await handleProjectActionMenuClickItem(deps, {
      _event: { detail: { item: { value: "exportTemplatePublisher" } } },
    });

    expect(deps.projectService.prepareProjectTemplate).toHaveBeenCalledWith({
      name: "Night Train",
      description: "A starter mystery.",
    });
    expect(deps.store.openPublisherUpload).toHaveBeenCalledOnce();
    expect(deps.appService.saveFilePicker).not.toHaveBeenCalled();
    expect(deps.render).toHaveBeenCalledTimes(2);
  });

  it("refuses a project a template cannot hold before asking for a code", async () => {
    const { ProjectTemplateExportError } = await import(
      "../../src/internal/projectTemplatePackage.js"
    );
    const { deps } = createTemplateExportDeps({
      prepareProjectTemplate: vi.fn(async () => {
        throw new ProjectTemplateExportError(
          "project_template_too_many_files",
          "The project uses 2001 files.",
        );
      }),
    });
    deps.store.openPublisherUpload = vi.fn();

    await handleProjectActionMenuClickItem(deps, {
      _event: { detail: { item: { value: "exportTemplatePublisher" } } },
    });

    expect(deps.store.openPublisherUpload).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      title: EN_I18N.projectPage.errorTitle,
      message:
        "This project uses more than 2000 files, the most a template can hold.",
    });
  });

  it("closes the upload dialog", () => {
    const deps = {
      store: { closePublisherUpload: vi.fn() },
      render: vi.fn(),
    };

    handlePublisherUploadClose(deps);

    expect(deps.store.closePublisherUpload).toHaveBeenCalledOnce();
    expect(deps.render).toHaveBeenCalledOnce();
  });

  it("leads a failed template export alert with the localized message", async () => {
    const { deps, progressDialog } = createTemplateExportDeps();
    deps.projectService.createProjectTemplateBundle = vi.fn(async () => {
      throw new Error("Could not read file 'abc'.");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});

    await handleProjectActionMenuClickItem(deps, {
      _event: { detail: { item: { value: "exportTemplate" } } },
    });

    const copy = EN_I18N.projectPage;
    expect(progressDialog.close).toHaveBeenCalled();
    expect(deps.appService.writeFile).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      title: copy.errorTitle,
      message: `${copy.failedExportTemplate}\n\n${copy.errorDetailsLabel}\nCould not read file 'abc'.`,
    });
  });

  it("persists project language from the edit form", async () => {
    const nextProjectInfo = {
      name: "Project One Updated",
      description: "Updated description",
      language: "zh-Hans",
      iconFileId: "icon-1",
    };
    let currentProjectInfo = {
      name: "Project One",
      description: "Description",
      language: "en",
    };
    const deps = {
      appService: {
        getCurrentProjectEntry: vi.fn(() => ({
          id: "project-1",
          source: "local",
        })),
        showAlert: vi.fn(),
        updateCachedProject: vi.fn(),
      },
      projectService: {
        updateCurrentProjectInfo: vi.fn(async () => nextProjectInfo),
        getRepositoryState: vi.fn(() => ({
          scenes: {
            items: {
              "scene-1": { id: "scene-1", name: "Opening", type: "scene" },
            },
            tree: [{ id: "scene-1" }],
          },
        })),
        ensureSceneTextStats: vi.fn(async () => ({
          "scene-1": {
            lineCount: 2,
            wordCount: 45,
            characterCount: 180,
            language: "zh-Hans",
          },
        })),
      },
      store: withProjectAnalyticsRequestState({
        selectEditIconFileId: vi.fn(() => "icon-1"),
        selectCurrentProject: vi.fn(() => currentProjectInfo),
        setCurrentProject: vi.fn(({ project }) => {
          currentProjectInfo = project;
        }),
        closeEditDialog: vi.fn(),
        setProjectAnalytics: vi.fn(),
      }),
      subject: {
        dispatch: vi.fn(),
      },
      render: vi.fn(),
      i18n: EN_I18N,
    };

    await handleEditFormAction(deps, {
      _event: {
        detail: {
          actionId: "submit",
          values: {
            name: "Project One Updated",
            description: "Updated description",
            language: "zh-Hans",
          },
        },
      },
    });

    expect(deps.projectService.updateCurrentProjectInfo).toHaveBeenCalledWith({
      name: "Project One Updated",
      description: "Updated description",
      language: "zh-Hans",
      iconFileId: "icon-1",
    });
    expect(deps.appService.updateCachedProject).toHaveBeenCalledWith(
      "project-1",
      nextProjectInfo,
    );
    expect(deps.store.setCurrentProject).toHaveBeenCalledWith({
      project: {
        name: "Project One Updated",
        description: "Updated description",
        language: "zh-Hans",
        iconFileId: "icon-1",
      },
    });
    expect(deps.projectService.ensureSceneTextStats).toHaveBeenCalledWith({
      sceneIds: ["scene-1"],
      language: "zh-Hans",
    });
    expect(deps.store.setProjectAnalytics).toHaveBeenLastCalledWith({
      analytics: expect.objectContaining({
        scenes: [
          expect.objectContaining({
            textStats: expect.objectContaining({ language: "zh-Hans" }),
          }),
        ],
      }),
    });
  });
});
