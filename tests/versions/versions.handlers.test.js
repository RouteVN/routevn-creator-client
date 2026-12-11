import { describe, expect, it, vi } from "vitest";
import {
  handleAndroidExportFormChange,
  handleBeforeMount,
  handleDataChanged,
  handleAndroidExportFormAction,
  handleAfterMount,
  handleDownloadAndroidApkClick,
  handleDownloadMacosApplicationClick,
  handleDownloadWindowsExecutableClick,
  handleDownloadZipClick,
  handlePublisherUploadClick,
  handleExportConfirmationClose,
  handleExportConfirmationConfirm,
  handleExportConfirmationInstallerClick,
  handleExportClick,
  handleExportOptionClick,
  handleExportOptionsClose,
  handleMacosExportFormAction,
  handleMobileDetailSheetClose,
  handlePlatformDetailsCreated,
  handlePlatformDetailsDialogClose,
  handleVersionFormAction,
} from "../../src/pages/versions/versions.handlers.js";
import { initialProjectData } from "../../src/deps/services/shared/projectRepository.js";
import { EN_I18N, FR_I18N, PT_I18N } from "../support/i18n.js";

const createTreeCollection = (items = {}, tree = []) => ({
  items,
  tree,
});

const createDeps = ({ repository, version, editingVersionId } = {}) => {
  const selectedVersion = version || {
    id: "version-1",
    name: "Version 1",
    actionIndex: 3,
    createdAt: "2026-01-01T00:00:00.000Z",
  };
  const progressDialog = {
    close: vi.fn(),
    update: vi.fn(),
    waitForPaint: vi.fn(async () => {}),
  };
  let exportConfirmationPending = false;
  let exportConfirmation;
  let platformDetailsDialog;

  return {
    appService: {
      getPlatform: vi.fn(() => "tauri"),
      getPayload: vi.fn(() => ({ p: "project-1" })),
      getCurrentProjectEntry: vi.fn(() => ({
        id: "project-1",
        name: "Project One",
      })),
      getAppVersion: vi.fn(() => "1.0.0"),
      getFileDisplayPath: vi.fn((path) => path),
      showAlert: vi.fn(),
      showDialog: vi.fn(async () => true),
      showProgressDialog: vi.fn(() => progressDialog),
      closeAll: vi.fn(),
      discardPendingSaveDocument: vi.fn(async () => ({ deleted: true })),
    },
    projectService: {
      ensureRepository: vi.fn(async () => repository),
      getRepository: vi.fn(async () => repository),
      getRepositoryRevision: vi.fn(() => repository?.getRevision?.()),
      loadRepositoryState: vi.fn(async (actionIndex) =>
        repository?.loadState?.(actionIndex),
      ),
      addVersionToProject: vi.fn(async () => {}),
      getCurrentProjectInfo: vi.fn(async () => ({
        namespace: "project-one",
        nativeApplicationIdentifier: "vn.routevn.player.project-one",
        name: "Project One",
        iconFileId: "icon-1",
        publisher: "Studio One",
      })),
      getCurrentPlatformDetailsDefaults: vi.fn(async () => ({
        applicationName: "Project One",
        applicationIdentifier: "",
      })),
      getCurrentPlatformDetails: vi.fn(async (platform) => {
        const applicationInfo = {
          applicationName: "Project One",
          iconFileId: "icon-1",
        };
        if (platform === "web") {
          applicationInfo.applicationIdentifier = "web-project-one";
        }
        if (platform === "windows") {
          applicationInfo.applicationIdentifier = "com.example.windows-project";
          applicationInfo.publisher = "Studio One";
          applicationInfo.description = "Project description";
          applicationInfo.copyright = "";
        }
        if (platform === "macos") {
          applicationInfo.applicationIdentifier =
            "vn.routevn.player.project-one";
          applicationInfo.publisher = "Studio One";
          applicationInfo.description = "Project description";
          applicationInfo.copyright = "";
          applicationInfo.category = "public.app-category.games";
        }
        return applicationInfo;
      }),
      getFileContent: vi.fn(async () => new Uint8Array([1])),
      getRepositoryState: vi.fn(
        () => repository?.getState?.() ?? structuredClone(initialProjectData),
      ),
      promptDistributionZipPath: vi.fn(async () => undefined),
      createDistributionZipStreamedToPath: vi.fn(async () => "/tmp/export.zip"),
      createDistributionZipStreamed: vi.fn(async () => "/tmp/export.zip"),
      promptWindowsExecutablePath: vi.fn(async () => "/tmp/export.exe"),
      promptWindowsInstallerPath: vi.fn(async () => "/tmp/export-setup.exe"),
      promptMacosApplicationPath: vi.fn(async () => "/tmp/export.app.zip"),
      getMacosExportAvailability: vi.fn(async () => ({
        application: true,
        templateAvailable: true,
        hostSupported: true,
        dittoAvailable: true,
        codesignAvailable: true,
        sipsAvailable: true,
        iconutilAvailable: true,
        lipoAvailable: true,
      })),
      createWindowsPortableExecutableToPath: vi.fn(async () => ({
        outputPath: "/tmp/export.exe",
      })),
      createWindowsInstallerToPath: vi.fn(async () => ({
        outputPath: "/tmp/export-setup.exe",
      })),
      createMacosApplicationToPath: vi.fn(async () => ({
        outputPath: "/tmp/export.app.zip",
      })),
    },
    i18n: EN_I18N,
    refs: {
      macosExportForm: {
        reset: vi.fn(),
        setValues: vi.fn(),
      },
    },
    store: {
      selectEditingVersionId: vi.fn(() => editingVersionId),
      selectVersion: vi.fn((versionId) =>
        versionId === selectedVersion.id ? selectedVersion : undefined,
      ),
      addVersion: vi.fn(),
      updateVersion: vi.fn(),
      setSelectedItemId: vi.fn(),
      closeVersionDialog: vi.fn(),
      closeDropdownMenu: vi.fn(),
      openExportConfirmation: vi.fn((confirmation) => {
        exportConfirmation = confirmation;
      }),
      selectExportConfirmation: vi.fn(() => exportConfirmation),
      closeExportConfirmation: vi.fn(),
      setExportConfirmationPending: vi.fn(({ pending }) => {
        exportConfirmationPending = pending;
      }),
      selectExportConfirmationPending: vi.fn(() => exportConfirmationPending),
      openPlatformDetailsDialog: vi.fn((dialog) => {
        platformDetailsDialog = dialog;
      }),
      selectPlatformDetailsDialog: vi.fn(() => platformDetailsDialog),
      closePlatformDetailsDialog: vi.fn(),
      openExportOptions: vi.fn(),
      closeExportOptions: vi.fn(),
      resetMacosNotarization: vi.fn(),
      openPublisherUpload: vi.fn(),
    },
    progressDialog,
    render: vi.fn(),
  };
};

const createVersionClickPayload = (versionId = "version-1") => ({
  _event: {
    stopPropagation: vi.fn(),
    currentTarget: {
      dataset: {
        versionId,
      },
    },
  },
});

const chooseAndConfirmExport = async (handler, deps) => {
  await handler(deps, createVersionClickPayload());
  await handleExportConfirmationConfirm(deps);
};

const chooseAndSubmitMacosExport = async (
  deps,
  values = { version: "2.4.1", buildNumber: "258" },
) => {
  await handleDownloadMacosApplicationClick(deps, createVersionClickPayload());
  await handleMacosExportFormAction(deps, {
    _event: {
      detail: {
        actionId: "submit",
        values,
      },
    },
  });
};

describe("versions lifecycle", () => {
  it("syncs touch UI config before mount", () => {
    const setUiConfig = vi.fn();
    const setVersions = vi.fn();
    const deps = {
      appService: {
        getPlatform: vi.fn(() => "web"),
        getPayload: vi.fn(() => ({ p: "project-1" })),
      },
      projectService: {
        getCachedVersions: vi.fn(() => undefined),
      },
      store: {
        setUiConfig,
        setPlatform: vi.fn(),
        setVisualTestMode: vi.fn(),
        setVersions,
      },
      uiConfig: {
        id: "touch",
        inputMode: "touch",
      },
    };

    handleBeforeMount(deps);

    expect(setUiConfig).toHaveBeenCalledWith({
      uiConfig: deps.uiConfig,
    });
    expect(deps.store.setPlatform).toHaveBeenCalledWith({ platform: "web" });
    expect(deps.store.setVisualTestMode).toHaveBeenCalledWith({
      enabled: false,
    });
    expect(setVersions).not.toHaveBeenCalled();
  });

  it("hydrates the first render from the current project's version cache", () => {
    const versions = [
      {
        id: "version-1",
        name: "Version One",
      },
    ];
    const deps = {
      appService: {
        getPlatform: vi.fn(() => "web"),
        getPayload: vi.fn(() => ({ p: "project-1" })),
      },
      projectService: {
        getCachedVersions: vi.fn(() => versions),
      },
      store: {
        setUiConfig: vi.fn(),
        setPlatform: vi.fn(),
        setVisualTestMode: vi.fn(),
        setVersions: vi.fn(),
      },
      uiConfig: {
        id: "normal",
        inputMode: "pointer",
      },
    };

    handleBeforeMount(deps);

    expect(deps.projectService.getCachedVersions).toHaveBeenCalledWith(
      "project-1",
    );
    expect(deps.store.setVersions).toHaveBeenCalledWith({ versions });
  });

  it("settles loading and shows feedback when versions fail to load", async () => {
    const deps = {
      appService: {
        getPayload: vi.fn(() => ({ p: "project-1" })),
        showToast: vi.fn(),
      },
      projectService: {
        ensureRepository: vi.fn(async () => {}),
        loadVersionsFromProject: vi.fn(async () => {
          throw new Error("storage unavailable");
        }),
      },
      store: {
        setVersions: vi.fn(),
        setVersionsLoading: vi.fn(),
      },
      i18n: EN_I18N,
      render: vi.fn(),
    };

    await handleDataChanged(deps);

    expect(deps.store.setVersionsLoading).toHaveBeenCalledWith({
      loading: false,
    });
    expect(deps.store.setVersions).not.toHaveBeenCalled();
    expect(deps.appService.showToast).toHaveBeenCalledWith({
      message: "Failed to load versions. Please try again.",
    });
    expect(deps.render).toHaveBeenCalledTimes(1);
  });
});

describe("versions.handleVersionFormAction", () => {
  it("uses repository revision to create a version without loading full history", async () => {
    const repository = {
      getRevision: vi.fn(() => 7),
      loadEvents: vi.fn(async () => []),
      getEvents: vi.fn(() => []),
    };
    const deps = createDeps({
      repository,
    });

    await handleVersionFormAction(deps, {
      _event: {
        detail: {
          actionId: "submit",
          values: {
            name: "Checkpoint 7",
            description: "notes",
          },
        },
      },
    });

    expect(deps.projectService.ensureRepository).toHaveBeenCalledTimes(1);
    expect(deps.projectService.getRepositoryRevision).toHaveBeenCalledTimes(1);
    expect(repository.loadEvents).not.toHaveBeenCalled();
    expect(deps.projectService.addVersionToProject).toHaveBeenCalledWith(
      "project-1",
      expect.objectContaining({
        name: "Checkpoint 7",
        notes: "notes",
        actionIndex: 7,
      }),
    );
    expect(deps.store.closeVersionDialog).toHaveBeenCalled();
  });
});

describe("versions.handleMobileDetailSheetClose", () => {
  it("clears the selected version when the mobile detail sheet closes", () => {
    const deps = {
      store: {
        selectSelectedItemId: vi.fn(() => "version-1"),
        setSelectedItemId: vi.fn(),
      },
      render: vi.fn(),
    };

    handleMobileDetailSheetClose(deps);

    expect(deps.store.setSelectedItemId).toHaveBeenCalledWith({
      itemId: undefined,
    });
    expect(deps.render).toHaveBeenCalledTimes(1);
  });
});

describe("versions.handlePublisherUploadClick", () => {
  const publisherOptionPayload = () => {
    const payload = createVersionClickPayload();
    payload._event.currentTarget.dataset.exportOption = "publisher";
    return payload;
  };

  it("opens the upload dialog for the version without asking for platform details", async () => {
    const deps = createDeps();
    // The project has no Web platform details.
    deps.projectService.getCurrentPlatformDetails.mockResolvedValue(undefined);

    await handleExportOptionClick(deps, publisherOptionPayload());

    expect(deps.store.openPublisherUpload).toHaveBeenCalledExactlyOnceWith({
      version: expect.objectContaining({ id: "version-1" }),
    });
    expect(deps.store.setSelectedItemId).toHaveBeenCalledWith({
      itemId: "version-1",
    });
    expect(deps.store.closeExportOptions).toHaveBeenCalled();
    expect(
      deps.projectService.getCurrentPlatformDetails,
    ).not.toHaveBeenCalled();
    expect(deps.appService.showDialog).not.toHaveBeenCalled();
    expect(deps.store.openPlatformDetailsDialog).not.toHaveBeenCalled();
    expect(deps.store.openExportConfirmation).not.toHaveBeenCalled();
  });

  it("stays closed while another export is being checked", async () => {
    const deps = createDeps();
    deps.store.setExportConfirmationPending({ pending: true });

    await handlePublisherUploadClick(deps, createVersionClickPayload());

    expect(deps.store.openPublisherUpload).not.toHaveBeenCalled();
  });

  it("says the version is gone instead of opening the dialog", async () => {
    const deps = createDeps();

    await handlePublisherUploadClick(deps, createVersionClickPayload("gone"));

    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: "Version not found.",
      title: "Error",
    });
    expect(deps.store.openPublisherUpload).not.toHaveBeenCalled();
  });
});

describe("versions.handleDownloadZipClick", () => {
  it("cancels the confirmation without opening the save dialog", async () => {
    const repository = {
      loadState: vi.fn(async () => structuredClone(initialProjectData)),
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const deps = createDeps({ repository });

    await handleDownloadZipClick(deps, createVersionClickPayload());
    handleExportConfirmationClose(deps);

    expect(deps.store.closeExportConfirmation).toHaveBeenCalledTimes(1);
    expect(
      deps.projectService.promptDistributionZipPath,
    ).not.toHaveBeenCalled();
    expect(deps.projectService.loadRepositoryState).not.toHaveBeenCalled();
  });

  it("opens the platform details form instead of exporting when Web platform details has not been added", async () => {
    const repository = {
      loadState: vi.fn(async () => structuredClone(initialProjectData)),
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const deps = createDeps({ repository });
    deps.projectService.getCurrentPlatformDetails.mockResolvedValue(undefined);

    await handleDownloadZipClick(deps, createVersionClickPayload());

    expect(deps.projectService.getCurrentPlatformDetails).toHaveBeenCalledWith(
      "web",
    );
    expect(deps.appService.showDialog).toHaveBeenCalledWith({
      title: EN_I18N.versionsPage.platformDetailsSetupTitle,
      message: EN_I18N.versionsPage.platformDetailsSetupMessage,
      confirmText: EN_I18N.versionsPage.platformDetailsSetupContinue,
      cancelText: EN_I18N.versionsPage.cancelButton,
    });
    expect(
      deps.projectService.getCurrentPlatformDetailsDefaults,
    ).toHaveBeenCalledWith("web");
    expect(deps.store.openPlatformDetailsDialog).toHaveBeenCalledWith({
      exportType: "web",
      platform: "web",
      versionId: "version-1",
      applicationInfo: {
        applicationName: "Project One",
        applicationIdentifier: "",
      },
    });
    expect(deps.store.openExportConfirmation).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
    expect(
      deps.projectService.promptDistributionZipPath,
    ).not.toHaveBeenCalled();
  });

  it("does not open the platform details form when the setup prompt is cancelled", async () => {
    const repository = {
      loadState: vi.fn(async () => structuredClone(initialProjectData)),
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const deps = createDeps({ repository });
    deps.projectService.getCurrentPlatformDetails.mockResolvedValue(undefined);
    deps.appService.showDialog.mockResolvedValue(false);

    await handleDownloadZipClick(deps, createVersionClickPayload());

    expect(deps.store.openPlatformDetailsDialog).not.toHaveBeenCalled();
    expect(
      deps.projectService.getCurrentPlatformDetailsDefaults,
    ).not.toHaveBeenCalled();
    expect(deps.store.openExportConfirmation).not.toHaveBeenCalled();
  });

  it("alerts when the platform details defaults cannot be loaded", async () => {
    const repository = {
      loadState: vi.fn(async () => structuredClone(initialProjectData)),
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const deps = createDeps({ repository });
    deps.projectService.getCurrentPlatformDetails.mockResolvedValue(undefined);
    deps.projectService.getCurrentPlatformDetailsDefaults.mockRejectedValue(
      new Error("failed"),
    );

    await handleDownloadWindowsExecutableClick(
      deps,
      createVersionClickPayload(),
    );

    expect(deps.store.openPlatformDetailsDialog).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: EN_I18N.versionsPage.platformDetailsLoadFailed,
      title: EN_I18N.versionsPage.errorTitle,
    });
  });

  it("continues to the export confirmation once the platform details form is saved", async () => {
    const repository = {
      loadState: vi.fn(async () => structuredClone(initialProjectData)),
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const deps = createDeps({ repository });
    deps.projectService.getCurrentPlatformDetails.mockResolvedValueOnce(
      undefined,
    );
    await handleDownloadWindowsExecutableClick(
      deps,
      createVersionClickPayload(),
    );

    await handlePlatformDetailsCreated(deps);

    expect(deps.store.closePlatformDetailsDialog).toHaveBeenCalled();
    expect(deps.store.openExportConfirmation).toHaveBeenCalledWith(
      expect.objectContaining({
        exportType: "windows-executable",
        platform: "windows",
        versionId: "version-1",
      }),
    );
  });

  it("closes the platform details form without exporting", () => {
    const deps = createDeps({});

    handlePlatformDetailsDialogClose(deps);

    expect(deps.store.closePlatformDetailsDialog).toHaveBeenCalled();
    expect(deps.store.openExportConfirmation).not.toHaveBeenCalled();
    expect(deps.render).toHaveBeenCalled();
  });

  it("stops before the save dialog when Web application identifier is missing", async () => {
    const repositoryState = structuredClone(initialProjectData);
    const repository = {
      loadState: vi.fn(async () => repositoryState),
      getState: vi.fn(() => repositoryState),
    };
    const deps = createDeps({ repository });
    deps.projectService.getCurrentPlatformDetails.mockResolvedValue({
      applicationName: "Project One",
      applicationIdentifier: "",
      iconFileId: "icon-1",
    });

    await handleDownloadZipClick(deps, createVersionClickPayload());

    expect(
      deps.projectService.promptDistributionZipPath,
    ).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: EN_I18N.versionsPage.platformDetailsWebIdentifierRequired,
      title: EN_I18N.versionsPage.warningTitle,
    });
  });

  it("stops before the save dialog when Web application identifier is invalid", async () => {
    const repositoryState = structuredClone(initialProjectData);
    const repository = {
      loadState: vi.fn(async () => repositoryState),
      getState: vi.fn(() => repositoryState),
    };
    const deps = createDeps({ repository });
    deps.projectService.getCurrentPlatformDetails.mockResolvedValue({
      applicationName: "Project One",
      applicationIdentifier: "com.yourteam/yourvn",
      iconFileId: "icon-1",
    });

    await handleDownloadZipClick(deps, createVersionClickPayload());

    expect(
      deps.projectService.promptDistributionZipPath,
    ).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: EN_I18N.versionsPage.platformDetailsWebIdentifierInvalid,
      title: EN_I18N.versionsPage.warningTitle,
    });
  });

  it("revokes the temporary icon URL after export preflight", async () => {
    const repository = {
      loadState: vi.fn(async () => structuredClone(initialProjectData)),
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const deps = createDeps({ repository });
    const revoke = vi.fn();
    deps.projectService.getFileContent.mockResolvedValue({
      url: "blob:platform-icon",
      revoke,
    });

    await handleDownloadZipClick(deps, createVersionClickPayload());

    expect(revoke).toHaveBeenCalledTimes(1);
    expect(deps.store.openExportConfirmation).toHaveBeenCalledTimes(1);
  });

  it("uses the Web Application Name and Project Info icon in export confirmation", async () => {
    const repository = {
      loadState: vi.fn(async () => structuredClone(initialProjectData)),
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const deps = createDeps({ repository });
    deps.projectService.getCurrentPlatformDetails.mockResolvedValue({
      applicationName: "Web Edition",
      applicationIdentifier: "com.example.web-edition",
      iconFileId: "web-icon",
    });

    await handleDownloadZipClick(deps, createVersionClickPayload());

    expect(deps.projectService.getFileContent).toHaveBeenCalledWith("icon-1");
    expect(deps.store.openExportConfirmation).toHaveBeenCalledWith(
      expect.objectContaining({
        applicationInfo: expect.objectContaining({
          applicationName: "Web Edition",
          iconFileId: "icon-1",
          applicationIdentifier: "com.example.web-edition",
        }),
      }),
    );
  });

  it("uses repository.loadState when available instead of forcing full history load", async () => {
    const repository = {
      loadState: vi.fn(async () => structuredClone(initialProjectData)),
      loadEvents: vi.fn(async () => []),
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const deps = createDeps({
      repository,
    });

    await handleDownloadZipClick(deps, createVersionClickPayload());

    expect(deps.store.openExportConfirmation).toHaveBeenCalledWith(
      expect.objectContaining({
        exportType: "web",
        platform: "web",
        versionId: "version-1",
        versionName: "Version 1",
      }),
    );
    expect(
      deps.projectService.promptDistributionZipPath,
    ).not.toHaveBeenCalled();

    await handleExportConfirmationConfirm(deps);

    expect(deps.projectService.loadRepositoryState).toHaveBeenCalledWith(3);
    expect(repository.loadEvents).not.toHaveBeenCalled();
    expect(
      deps.projectService.createDistributionZipStreamed,
    ).toHaveBeenCalled();
  });

  it("replays an exact revision match instead of exporting the live projection", async () => {
    const repository = {
      getRevision: vi.fn(() => 3),
      getState: vi.fn(() => structuredClone(initialProjectData)),
      loadState: vi.fn(async () => structuredClone(initialProjectData)),
    };
    const deps = createDeps({ repository });

    await chooseAndConfirmExport(handleDownloadZipClick, deps);

    expect(deps.projectService.loadRepositoryState).toHaveBeenCalledWith(3);
    expect(deps.projectService.getRepositoryState).not.toHaveBeenCalled();
  });

  it("shows native Web export phases in the managed progress dialog", async () => {
    const repository = {
      getRevision: vi.fn(() => 3),
      getState: vi.fn(() => structuredClone(initialProjectData)),
      loadState: vi.fn(async () => structuredClone(initialProjectData)),
    };
    const deps = createDeps({ repository });
    deps.projectService.promptDistributionZipPath.mockResolvedValue(
      "/tmp/export.zip",
    );
    deps.projectService.createDistributionZipStreamedToPath.mockImplementation(
      async (_projectData, _fileEntries, outputPath, options) => {
        options.onProgress({
          phase: "scanAssets",
          current: 1,
          total: 2,
          elapsedMs: 1200,
        });
        options.onProgress({
          phase: "writePackage",
          current: 1024,
          total: 2048,
        });
        options.onProgress({
          phase: "finalize",
          current: 1,
          total: 1,
        });
        return outputPath;
      },
    );

    await chooseAndConfirmExport(handleDownloadZipClick, deps);

    expect(deps.appService.showProgressDialog).toHaveBeenCalledWith({
      message: EN_I18N.versionsPage.bundleInProgressMessage,
      progress: {},
      status: EN_I18N.versionsPage.bundlePreparingProjectStatus,
      title: EN_I18N.versionsPage.bundleInProgressTitle,
    });
    expect(deps.progressDialog.waitForPaint).toHaveBeenCalledTimes(1);
    expect(deps.progressDialog.update).toHaveBeenCalledWith({
      progress: { current: 1, total: 2 },
      status: "Scanning assets... 1 / 2 · 1s",
    });
    expect(deps.progressDialog.update).toHaveBeenCalledWith({
      progress: { current: 1024, total: 2048 },
      status: "Writing package... 1 KB / 2 KB",
    });
    expect(deps.progressDialog.update).toHaveBeenCalledWith({
      progress: {},
      status: EN_I18N.versionsPage.bundleFinalizingStatus,
    });
    expect(deps.progressDialog.close).toHaveBeenCalledTimes(1);
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: "ZIP export completed.\nSaved to: /tmp/export.zip",
      title: EN_I18N.versionsPage.exportCompletedTitle,
    });
  });

  it("shows package sizes and elapsed times with French units", async () => {
    const repository = {
      getRevision: vi.fn(() => 3),
      getState: vi.fn(() => structuredClone(initialProjectData)),
      loadState: vi.fn(async () => structuredClone(initialProjectData)),
    };
    const deps = createDeps({ repository });
    deps.i18n = FR_I18N;
    const copy = FR_I18N.versionsPage;
    const MB = 1024 * 1024;
    deps.projectService.promptDistributionZipPath.mockResolvedValue(
      "/tmp/export.zip",
    );
    deps.projectService.createDistributionZipStreamedToPath.mockImplementation(
      async (_projectData, _fileEntries, outputPath, options) => {
        options.onProgress({
          phase: "writePackage",
          current: 1.5 * MB,
          total: 12.3 * MB,
          elapsedMs: 65000,
        });
        return outputPath;
      },
    );

    await chooseAndConfirmExport(handleDownloadZipClick, deps);

    expect(deps.progressDialog.update).toHaveBeenCalledWith({
      progress: { current: 1.5 * MB, total: 12.3 * MB },
      status: copy.bundleElapsedStatus
        .replace(
          "{status}",
          copy.bundleWritingPackageStatus
            .replace("{current}", "1,5\u00a0Mo")
            .replace("{total}", "12,3\u00a0Mo"),
        )
        .replace("{elapsed}", "1\u00a0min 5\u00a0s"),
    });
  });

  it("formats package sizes and an unknown error in the app language", async () => {
    const repository = {
      getRevision: vi.fn(() => 3),
      getState: vi.fn(() => structuredClone(initialProjectData)),
      loadState: vi.fn(async () => structuredClone(initialProjectData)),
    };
    const deps = createDeps({ repository });
    deps.i18n = PT_I18N;
    const copy = PT_I18N.versionsPage;
    const MB = 1024 * 1024;
    deps.projectService.promptDistributionZipPath.mockResolvedValue(
      "/tmp/export.zip",
    );
    deps.projectService.createDistributionZipStreamedToPath.mockImplementation(
      async (_projectData, _fileEntries, _outputPath, options) => {
        options.onProgress({
          phase: "writePackage",
          current: 1.5 * MB,
          total: 12.3 * MB,
        });
        throw {};
      },
    );

    await chooseAndConfirmExport(handleDownloadZipClick, deps);

    expect(deps.projectService.promptDistributionZipPath).toHaveBeenCalledWith(
      expect.any(String),
      { title: copy.saveZipDialogTitle, fileTypeName: copy.zipFileTypeName },
    );
    expect(deps.progressDialog.update).toHaveBeenCalledWith({
      progress: { current: 1.5 * MB, total: 12.3 * MB },
      status: copy.bundleWritingPackageStatus
        .replace("{current}", "1,5 MB")
        .replace("{total}", "12,3 MB"),
    });
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: copy.failedSaveZipFile.replace(
        "{message}",
        copy.unknownErrorDetails,
      ),
      title: copy.errorTitle,
    });
  });

  it("discards an Android save document when export preparation fails", async () => {
    const repository = {
      getRevision: vi.fn(() => 3),
      getState: vi.fn(() => structuredClone(initialProjectData)),
      loadState: vi.fn(async () => {
        throw new Error("history replay failed");
      }),
    };
    const deps = createDeps({ repository });
    deps.appService.getPlatform.mockReturnValue("android");
    deps.projectService.promptDistributionZipPath.mockResolvedValue(
      "content://exports/project-one.zip",
    );

    await chooseAndConfirmExport(handleDownloadZipClick, deps);

    expect(deps.appService.discardPendingSaveDocument).toHaveBeenCalledWith(
      "content://exports/project-one.zip",
    );
    expect(
      deps.projectService.createDistributionZipStreamedToPath,
    ).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: expect.stringContaining("history replay failed"),
      title: EN_I18N.versionsPage.errorTitle,
    });
  });

  it("reports when Android cannot remove a failed save document", async () => {
    const repository = {
      getRevision: vi.fn(() => 3),
      getState: vi.fn(() => structuredClone(initialProjectData)),
      loadState: vi.fn(async () => {
        throw new Error("history replay failed");
      }),
    };
    const deps = createDeps({ repository });
    deps.appService.getPlatform.mockReturnValue("android");
    deps.appService.discardPendingSaveDocument.mockRejectedValue(
      new Error("The incomplete export could not be removed."),
    );
    deps.projectService.promptDistributionZipPath.mockResolvedValue(
      "content://exports/project-one.zip",
    );

    await chooseAndConfirmExport(handleDownloadZipClick, deps);

    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: expect.stringMatching(
        /history replay failed.*incomplete export could not be removed/,
      ),
      title: EN_I18N.versionsPage.errorTitle,
    });
  });

  it("passes file mime metadata into streamed ZIP export", async () => {
    const repositoryState = structuredClone(initialProjectData);
    repositoryState.story = {
      initialSceneId: "scene-1",
    };
    repositoryState.files = createTreeCollection(
      {
        "file-1": {
          id: "file-1",
          mimeType: "image/png",
          size: 123,
          sha256: "hash-1",
        },
      },
      [{ id: "file-1" }],
    );
    repositoryState.images = createTreeCollection(
      {
        "image-1": {
          id: "image-1",
          type: "image",
          fileId: "file-1",
        },
      },
      [{ id: "image-1" }],
    );
    repositoryState.scenes = createTreeCollection(
      {
        "scene-1": {
          id: "scene-1",
          type: "scene",
          name: "Scene 1",
          initialSectionId: "section-1",
          sections: createTreeCollection(
            {
              "section-1": {
                id: "section-1",
                type: "section",
                name: "Section 1",
                lines: createTreeCollection(
                  {
                    "line-1": {
                      id: "line-1",
                      actions: {
                        background: {
                          resourceId: "image-1",
                          resourceType: "image",
                        },
                      },
                    },
                  },
                  [{ id: "line-1" }],
                ),
              },
            },
            [{ id: "section-1" }],
          ),
        },
      },
      [{ id: "scene-1" }],
    );

    const repository = {
      loadState: vi.fn(async () => repositoryState),
      loadEvents: vi.fn(async () => []),
      getState: vi.fn(() => repositoryState),
    };
    const deps = createDeps({
      repository,
    });

    await chooseAndConfirmExport(handleDownloadZipClick, deps);

    expect(
      deps.projectService.createDistributionZipStreamed,
    ).toHaveBeenCalled();
    expect(
      deps.projectService.createDistributionZipStreamed.mock.calls[0][0]
        .bundleMetadata.project,
    ).toMatchObject({
      namespace: "web-project-one",
      title: "Project One",
      iconFileId: "icon-1",
    });
    expect(
      deps.projectService.createDistributionZipStreamed.mock.calls[0][1],
    ).toEqual([
      { fileId: "file-1", mimeType: "image/png" },
      { fileId: "icon-1", mimeType: "image/png" },
    ]);
  });

  it.each(["tauri", "ios"])(
    "uses the same Web application metadata and filename on %s",
    async (platform) => {
      const repositoryState = structuredClone(initialProjectData);
      const repository = {
        loadState: vi.fn(async () => structuredClone(repositoryState)),
        getState: vi.fn(() => structuredClone(repositoryState)),
      };
      const deps = createDeps({ repository });
      deps.appService.getPlatform.mockReturnValue(platform);
      const savedPath =
        platform === "ios"
          ? "file:///private/export/Web%20Edition_Version%201.zip"
          : "/exports/Web Edition_Version 1.zip";
      const displayPath =
        platform === "ios" ? "Exports / Web Edition_Version 1.zip" : savedPath;
      deps.projectService.createDistributionZipStreamed.mockResolvedValue(
        savedPath,
      );
      deps.appService.getFileDisplayPath.mockReturnValue(displayPath);
      deps.projectService.getCurrentPlatformDetails.mockResolvedValue({
        applicationName: "Web Edition",
        applicationIdentifier: "com.example.web-edition",
        iconFileId: "web-icon",
      });

      await chooseAndConfirmExport(handleDownloadZipClick, deps);

      expect(
        deps.projectService.promptDistributionZipPath,
      ).toHaveBeenCalledWith("Web Edition_Version 1", {
        title: EN_I18N.versionsPage.saveZipDialogTitle,
        fileTypeName: EN_I18N.versionsPage.zipFileTypeName,
      });
      expect(deps.appService.getFileDisplayPath).toHaveBeenCalledWith(
        savedPath,
      );
      expect(deps.appService.showAlert).toHaveBeenCalledWith({
        title: EN_I18N.versionsPage.exportCompletedTitle,
        message: `ZIP export completed.\nSaved to: ${displayPath}`,
      });
      expect(
        deps.projectService.createDistributionZipStreamed.mock.calls[0][0]
          .bundleMetadata.project,
      ).toMatchObject({
        namespace: "com.example.web-edition",
        title: "Web Edition",
        iconFileId: "icon-1",
      });
      expect(
        deps.projectService.createDistributionZipStreamed.mock.calls[0][1],
      ).toContainEqual({ fileId: "icon-1", mimeType: "image/png" });
    },
  );

  it("drops invalid font mime metadata before export", async () => {
    const repositoryState = structuredClone(initialProjectData);
    repositoryState.story.initialSceneId = "scene-1";
    repositoryState.files = createTreeCollection(
      {
        "file-font-1": {
          id: "file-font-1",
          type: "font",
          mimeType: "font/sample_font",
          size: 857712,
          sha256: "font-hash-1",
        },
      },
      [{ id: "file-font-1" }],
    );
    repositoryState.fonts = createTreeCollection(
      {
        "font-1": {
          id: "font-1",
          type: "font",
          fileId: "file-font-1",
        },
      },
      [{ id: "font-1" }],
    );
    repositoryState.textStyles = createTreeCollection(
      {
        "text-style-1": {
          id: "text-style-1",
          type: "textStyle",
          fontId: "font-1",
        },
      },
      [{ id: "text-style-1" }],
    );
    repositoryState.layouts = createTreeCollection(
      {
        "layout-1": {
          id: "layout-1",
          type: "layout",
          layoutType: "normal",
          elements: createTreeCollection(
            {
              "text-1": {
                id: "text-1",
                type: "text",
                textStyleId: "text-style-1",
              },
            },
            [{ id: "text-1" }],
          ),
        },
      },
      [{ id: "layout-1" }],
    );
    repositoryState.scenes = createTreeCollection(
      {
        "scene-1": {
          id: "scene-1",
          type: "scene",
          name: "Scene 1",
          initialSectionId: "section-1",
          sections: createTreeCollection(
            {
              "section-1": {
                id: "section-1",
                type: "section",
                name: "Section 1",
                lines: createTreeCollection(
                  {
                    "line-1": {
                      id: "line-1",
                      actions: {
                        dialogue: {
                          ui: {
                            resourceId: "layout-1",
                          },
                        },
                      },
                    },
                  },
                  [{ id: "line-1" }],
                ),
              },
            },
            [{ id: "section-1" }],
          ),
        },
      },
      [{ id: "scene-1" }],
    );

    const repository = {
      loadState: vi.fn(async () => repositoryState),
      loadEvents: vi.fn(async () => []),
      getState: vi.fn(() => repositoryState),
    };
    const deps = createDeps({
      repository,
    });

    await chooseAndConfirmExport(handleDownloadZipClick, deps);

    expect(
      deps.projectService.createDistributionZipStreamed,
    ).toHaveBeenCalled();
    expect(
      deps.projectService.createDistributionZipStreamed.mock.calls[0][1],
    ).toEqual([
      { fileId: "file-font-1" },
      { fileId: "icon-1", mimeType: "image/png" },
    ]);
  });
});

describe("versions Windows export handlers", () => {
  it("requires a Windows icon before opening export confirmation", async () => {
    const repository = {
      loadState: vi.fn(async () => structuredClone(initialProjectData)),
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const deps = createDeps({ repository });
    deps.projectService.getCurrentPlatformDetails.mockResolvedValue({
      applicationName: "Windows Edition",
      iconFileId: "",
      applicationIdentifier: "com.example.windows-edition",
      publisher: "Release Studio",
      description: "Windows release",
      copyright: "",
    });

    await handleDownloadWindowsExecutableClick(
      deps,
      createVersionClickPayload(),
    );

    expect(deps.store.openExportConfirmation).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: EN_I18N.versionsPage.platformDetailsWindowsIconRequired,
      title: EN_I18N.versionsPage.warningTitle,
    });
  });

  it("requires a Windows application identifier before opening export confirmation", async () => {
    const repository = {
      loadState: vi.fn(async () => structuredClone(initialProjectData)),
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const deps = createDeps({ repository });
    deps.projectService.getCurrentPlatformDetails.mockResolvedValue({
      applicationName: "Windows Edition",
      iconFileId: "windows-icon",
      applicationIdentifier: "",
      publisher: "Release Studio",
      description: "Windows release",
      copyright: "",
    });

    await handleDownloadWindowsExecutableClick(
      deps,
      createVersionClickPayload(),
    );

    expect(deps.store.openExportConfirmation).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: EN_I18N.versionsPage.platformDetailsWindowsIdentifierRequired,
      title: EN_I18N.versionsPage.warningTitle,
    });
  });

  it("sanitizes artifact filenames without changing embedded titles", async () => {
    const repository = {
      loadState: vi.fn(async () => structuredClone(initialProjectData)),
      loadEvents: vi.fn(async () => []),
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const deps = createDeps({ repository });
    deps.projectService.getCurrentPlatformDetails.mockResolvedValue({
      applicationName: "Story: Part/Two\\Final",
      iconFileId: "windows-icon",
      applicationIdentifier: "com.example.story",
      publisher: "Release Studio",
      description: "Windows release",
      copyright: "",
    });

    await chooseAndConfirmExport(handleDownloadWindowsExecutableClick, deps);

    expect(
      deps.projectService.promptWindowsExecutablePath,
    ).toHaveBeenCalledWith("Story- Part-Two-Final_Version 1", {
      title: EN_I18N.versionsPage.saveWindowsExecutableDialogTitle,
      fileTypeName: EN_I18N.versionsPage.windowsExecutableFileTypeName,
    });
    expect(
      deps.projectService.createWindowsPortableExecutableToPath.mock
        .calls[0][3],
    ).toMatchObject({
      title: "Story: Part/Two\\Final",
    });
  });

  it("uses a numeric Windows file version instead of the release display name for EXE export", async () => {
    const repository = {
      loadState: vi.fn(async () => structuredClone(initialProjectData)),
      loadEvents: vi.fn(async () => []),
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const deps = createDeps({
      repository,
      version: {
        id: "version-1",
        name: "Version 1",
        actionIndex: 3,
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    });
    deps.projectService.getCurrentPlatformDetails.mockResolvedValue({
      applicationName: "Windows Edition",
      iconFileId: "windows-icon",
      applicationIdentifier: "com.example.windows-edition",
      publisher: "Release Studio",
      description: "Windows release",
      copyright: "Copyright © 2026 Release Studio",
    });
    deps.projectService.createWindowsPortableExecutableToPath.mockImplementation(
      async (_projectData, _fileEntries, outputPath, _metadata, options) => {
        options.onProgress({
          phase: "scanAssets",
          current: 1,
          total: 2,
          elapsedMs: 1200,
        });
        options.onProgress({
          phase: "encryptPayload",
          current: 0,
          total: 0,
          elapsedMs: 2400,
        });
        options.onProgress({
          phase: "finalizeExecutable",
          current: 0,
          total: 0,
          elapsedMs: 3100,
        });
        return { outputPath };
      },
    );

    await chooseAndConfirmExport(handleDownloadWindowsExecutableClick, deps);

    expect(
      deps.projectService.createWindowsPortableExecutableToPath,
    ).toHaveBeenCalled();
    expect(deps.appService.showProgressDialog).toHaveBeenCalledWith({
      message: "Please wait while the Windows executable is being created...",
      progress: {},
      status: "Creating executable...",
      title: "Windows export in progress",
    });
    expect(deps.progressDialog.waitForPaint).toHaveBeenCalledTimes(1);
    expect(deps.progressDialog.update).toHaveBeenCalledWith({
      progress: { current: 1, total: 2 },
      status: "Scanning assets... 1 / 2 · 1s",
    });
    expect(deps.progressDialog.update).toHaveBeenCalledWith({
      progress: {},
      status: "Encrypting application payload... · 2s",
    });
    expect(deps.progressDialog.update).toHaveBeenCalledWith({
      progress: {},
      status: "Finalizing executable... · 3s",
    });
    expect(deps.progressDialog.close).toHaveBeenCalledTimes(1);
    expect(
      deps.projectService.promptWindowsExecutablePath,
    ).toHaveBeenCalledWith("Windows Edition_Version 1", {
      title: EN_I18N.versionsPage.saveWindowsExecutableDialogTitle,
      fileTypeName: EN_I18N.versionsPage.windowsExecutableFileTypeName,
    });
    expect(
      deps.projectService.createWindowsPortableExecutableToPath.mock
        .calls[0][3],
    ).toMatchObject({
      title: "Windows Edition",
      version: "1.0.0.3",
      applicationIdentifier: "com.example.windows-edition",
      publisher: "Release Studio",
      description: "Windows release",
      copyright: "Copyright © 2026 Release Studio",
      iconFileId: "windows-icon",
    });
    expect(
      deps.projectService.createWindowsPortableExecutableToPath.mock
        .calls[0][4],
    ).toEqual({ onProgress: expect.any(Function) });
  });

  it("uses a numeric Windows file version instead of the release display name for installer export", async () => {
    const repository = {
      loadState: vi.fn(async () => structuredClone(initialProjectData)),
      loadEvents: vi.fn(async () => []),
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const deps = createDeps({
      repository,
      version: {
        id: "version-1",
        name: "Version 1",
        actionIndex: 65536,
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    });

    await handleDownloadWindowsExecutableClick(
      deps,
      createVersionClickPayload(),
    );
    await handleExportConfirmationInstallerClick(deps);

    expect(deps.projectService.createWindowsInstallerToPath).toHaveBeenCalled();
    expect(deps.appService.showProgressDialog).toHaveBeenCalledWith({
      message: "Please wait while the Windows installer is being created...",
      status: "Creating installer...",
      title: "Windows installer export",
    });
    expect(deps.progressDialog.close).toHaveBeenCalledTimes(1);
    expect(
      deps.projectService.createWindowsInstallerToPath.mock.calls[0][3],
    ).toMatchObject({
      title: "Project One",
      version: "1.0.1.0",
      applicationIdentifier: "com.example.windows-project",
      publisher: "Studio One",
      description: "Project description",
      copyright: "",
      iconFileId: "icon-1",
    });
  });

  it("stops before opening the save dialog when Windows file version data is missing", async () => {
    const repository = {
      loadState: vi.fn(async () => structuredClone(initialProjectData)),
      loadEvents: vi.fn(async () => []),
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const deps = createDeps({
      repository,
      version: {
        id: "version-1",
        name: "Version 1",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    });

    await chooseAndConfirmExport(handleDownloadWindowsExecutableClick, deps);

    expect(
      deps.projectService.promptWindowsExecutablePath,
    ).not.toHaveBeenCalled();
    expect(
      deps.projectService.createWindowsPortableExecutableToPath,
    ).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining(
          "Windows export requires a valid non-negative release action index.",
        ),
      }),
    );
  });

  it("shows and logs string errors from Windows EXE export", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const repository = {
      loadState: vi.fn(async () => structuredClone(initialProjectData)),
      loadEvents: vi.fn(async () => []),
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const deps = createDeps({
      repository,
    });
    deps.projectService.createWindowsPortableExecutableToPath = vi.fn(
      async () => {
        throw "native export failed";
      },
    );

    try {
      await chooseAndConfirmExport(handleDownloadWindowsExecutableClick, deps);

      expect(deps.appService.showAlert).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining("native export failed"),
        }),
      );
      expect(consoleError).toHaveBeenCalledWith(
        "Version Windows executable export failed",
        expect.objectContaining({
          error: "native export failed",
          errorMessage: "native export failed",
          outputPath: "/tmp/export.exe",
          versionActionIndex: 3,
          versionId: "version-1",
          versionName: "Version 1",
          windowsFileVersion: "1.0.0.3",
        }),
      );
      expect(deps.progressDialog.close).toHaveBeenCalledTimes(1);
    } finally {
      consoleError.mockRestore();
    }
  });

  it("explains missing native Windows EXE export command errors", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const repository = {
      loadState: vi.fn(async () => structuredClone(initialProjectData)),
      loadEvents: vi.fn(async () => []),
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const deps = createDeps({
      repository,
    });
    deps.projectService.createWindowsPortableExecutableToPath = vi.fn(
      async () => {
        throw "Command export_windows_portable_executable not found";
      },
    );

    try {
      await chooseAndConfirmExport(handleDownloadWindowsExecutableClick, deps);

      expect(deps.appService.showAlert).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining(
            "Restart the Tauri dev process so the native shell rebuilds.",
          ),
        }),
      );
      expect(consoleError).toHaveBeenCalledWith(
        "Version Windows executable export failed",
        expect.objectContaining({
          errorMessage: expect.stringContaining(
            "Restart the Tauri dev process so the native shell rebuilds.",
          ),
        }),
      );
    } finally {
      consoleError.mockRestore();
    }
  });
});

describe("versions macOS export handlers", () => {
  it("requires a macOS icon before opening export confirmation", async () => {
    const repository = {
      loadState: vi.fn(async () => structuredClone(initialProjectData)),
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const deps = createDeps({ repository });
    deps.projectService.getCurrentPlatformDetails.mockResolvedValue({
      applicationName: "Mac Edition",
      iconFileId: "",
      applicationIdentifier: "com.example.mac-edition",
      publisher: "Release Studio",
      description: "macOS release",
      copyright: "",
      category: "public.app-category.games",
    });

    await handleDownloadMacosApplicationClick(
      deps,
      createVersionClickPayload(),
    );

    expect(deps.store.openExportConfirmation).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: EN_I18N.versionsPage.platformDetailsMacosIconRequired,
      title: EN_I18N.versionsPage.warningTitle,
    });
  });

  it("reports template inspection errors instead of claiming the template is absent", async () => {
    const repository = {
      loadState: vi.fn(async () => structuredClone(initialProjectData)),
      loadEvents: vi.fn(async () => []),
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const deps = createDeps({ repository });
    deps.projectService.getMacosExportAvailability.mockResolvedValue({
      application: false,
      templateAvailable: false,
      templateCheckError: "forbidden path: /resources/player-templates/macos",
      hostSupported: true,
    });

    await chooseAndSubmitMacosExport(deps);

    expect(deps.appService.showAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining(
          "Unable to verify the bundled macOS player template: forbidden path",
        ),
      }),
    );
    expect(
      deps.projectService.promptMacosApplicationPath,
    ).not.toHaveBeenCalled();
  });

  it("explains a stale native shell instead of opening the save dialog", async () => {
    const repository = {
      loadState: vi.fn(async () => structuredClone(initialProjectData)),
      loadEvents: vi.fn(async () => []),
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const deps = createDeps({ repository });
    deps.projectService.getMacosExportAvailability.mockResolvedValue({
      application: false,
      templateAvailable: true,
      hostSupported: true,
      capabilityCheckError:
        "Command get_macos_export_host_capabilities not found",
    });

    await chooseAndSubmitMacosExport(deps);

    expect(deps.appService.showAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining(
          "Restart the Tauri dev process so the native shell rebuilds.",
        ),
      }),
    );
    expect(
      deps.projectService.promptMacosApplicationPath,
    ).not.toHaveBeenCalled();
  });

  it("prefills the version name and exports with manually entered native versions", async () => {
    const repository = {
      loadState: vi.fn(async () => structuredClone(initialProjectData)),
      loadEvents: vi.fn(async () => []),
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const deps = createDeps({ repository });
    deps.projectService.getCurrentPlatformDetails.mockResolvedValue({
      applicationName: "Mac Edition",
      iconFileId: "mac-icon",
      applicationIdentifier: "com.example.mac-edition",
      publisher: "Release Studio",
      description: "macOS release",
      copyright: "Copyright © 2026 Release Studio",
      category: "public.app-category.games",
    });
    deps.projectService.createMacosApplicationToPath.mockImplementation(
      async (_projectData, _fileEntries, outputPath, _metadata, options) => {
        options.onProgress({
          phase: "scanAssets",
          current: 1,
          total: 2,
          elapsedMs: 1200,
        });
        options.onProgress({
          phase: "signApplication",
          current: 0,
          total: 0,
          elapsedMs: 2400,
        });
        return { outputPath };
      },
    );

    await chooseAndSubmitMacosExport(deps);

    expect(deps.projectService.createMacosApplicationToPath).toHaveBeenCalled();
    expect(deps.refs.macosExportForm.reset).toHaveBeenCalledTimes(1);
    expect(deps.refs.macosExportForm.setValues).toHaveBeenCalledWith({
      values: {
        version: "",
        buildNumber: "",
        signing: "unnotarized",
      },
    });
    expect(deps.appService.showProgressDialog).toHaveBeenCalledWith({
      message: EN_I18N.versionsPage.macosApplicationInProgressMessage,
      progress: {},
      status: EN_I18N.versionsPage.bundlePreparingProjectStatus,
      title: EN_I18N.versionsPage.macosApplicationInProgressTitle,
    });
    expect(deps.progressDialog.waitForPaint).toHaveBeenCalledTimes(1);
    expect(deps.progressDialog.update).toHaveBeenCalledWith({
      progress: { current: 1, total: 2 },
      status: "Scanning assets... 1 / 2 · 1s",
    });
    expect(deps.progressDialog.update).toHaveBeenCalledWith({
      progress: {},
      status: "Signing application... · 2s",
    });
    expect(deps.progressDialog.close).toHaveBeenCalledTimes(1);
    expect(deps.projectService.promptMacosApplicationPath).toHaveBeenCalledWith(
      "Mac Edition_Version 1",
      {
        title: EN_I18N.versionsPage.saveMacosApplicationDialogTitle,
        fileTypeName: EN_I18N.versionsPage.macosApplicationFileTypeName,
      },
    );
    expect(
      deps.projectService.createMacosApplicationToPath.mock.calls[0][3],
    ).toEqual({
      title: "Mac Edition",
      shortVersion: "2.4.1",
      bundleVersion: "258",
      applicationIdentifier: "com.example.mac-edition",
      iconFileId: "mac-icon",
    });
    expect(
      deps.projectService.createMacosApplicationToPath.mock.calls[0][4],
    ).toEqual({ onProgress: expect.any(Function) });
  });

  it("prefills the version field when the version name is a valid 3-part semver", async () => {
    const repository = {
      loadState: vi.fn(async () => structuredClone(initialProjectData)),
      loadEvents: vi.fn(async () => []),
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const deps = createDeps({
      repository,
      version: {
        id: "version-1",
        name: "1.2.3",
        actionIndex: 3,
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    });

    await handleDownloadMacosApplicationClick(
      deps,
      createVersionClickPayload(),
    );

    expect(deps.refs.macosExportForm.setValues).toHaveBeenCalledWith({
      values: {
        version: "1.2.3",
        buildNumber: "",
        signing: "unnotarized",
      },
    });
  });

  it("requires a manually entered build number for every macOS export", async () => {
    const repository = {
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const deps = createDeps({ repository });

    await handleDownloadMacosApplicationClick(
      deps,
      createVersionClickPayload(),
    );
    await handleMacosExportFormAction(deps, {
      _event: {
        detail: {
          actionId: "submit",
          values: { version: "2.4.1", buildNumber: "" },
        },
      },
    });

    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: EN_I18N.versionsPage.macosExportBuildNumberRequired,
      title: EN_I18N.versionsPage.warningTitle,
    });
    expect(deps.store.closeExportConfirmation).not.toHaveBeenCalled();
    expect(
      deps.projectService.createMacosApplicationToPath,
    ).not.toHaveBeenCalled();
  });
});

const createAndroidDeps = () => {
  const deps = createDeps({
    repository: {
      loadState: vi.fn(async () => structuredClone(initialProjectData)),
    },
    version: { id: "version-1", name: "1.2.3", actionIndex: 3 },
  });
  deps.projectService.getCurrentPlatformDetails.mockResolvedValue({
    applicationName: "Project One",
    applicationIdentifier: "com.example.project_one",
    iconFileId: "icon-1",
    adaptiveIconFileId: "adaptive-1",
    splashIconFileId: "splash-1",
    iconBackgroundColor: "#FFFFFF",
    splashBackgroundColor: "#000000",
  });
  deps.projectService.getAndroidExportAvailability = vi.fn(async () => ({
    available: true,
  }));
  deps.projectService.promptAndroidApkPath = vi.fn(
    async () => "/exports/project.apk",
  );
  deps.projectService.createAndroidApkToPath = vi.fn(async () => ({
    outputPath: "/exports/project.apk",
  }));
  deps.projectService.promptAndroidBundlePath = vi.fn(
    async () => "/exports/project.aab",
  );
  deps.projectService.createAndroidBundleToPath = vi.fn(async () => ({
    outputPath: "/exports/project.aab",
  }));
  deps.store.selectCanExportAndroidBundle = vi.fn(() => false);
  deps.refs.androidExportForm = { reset: vi.fn(), setValues: vi.fn() };
  let signingStatus = { supported: false };
  deps.store.setAndroidSigningStatus = vi.fn((status) => {
    signingStatus = status;
  });
  deps.store.selectAndroidSigningStatus = vi.fn(() => signingStatus);
  deps.projectService.supportsAndroidSigning = vi.fn(() => false);
  let lastBuildNumber;
  deps.store.setAndroidLastBuildNumber = vi.fn(({ buildNumber }) => {
    lastBuildNumber = buildNumber;
  });
  deps.store.selectAndroidLastBuildNumber = vi.fn(() => lastBuildNumber);
  deps.projectService.getLastAndroidBuildNumber = vi.fn(async () => undefined);
  deps.projectService.recordAndroidBuildNumber = vi.fn(async () => undefined);
  return deps;
};

const FORM_DEFAULTS = { format: "apk", signing: "signed" };
const submitAndroidExport = (
  deps,
  values = { version: "1.2.3", buildNumber: "42" },
) =>
  handleAndroidExportFormAction(deps, {
    _event: { detail: { actionId: "submit", values } },
  });

describe("Android Build Number memory", () => {
  it("starts a first export with an empty Build Number and records the one exported", async () => {
    const deps = createAndroidDeps();
    await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
    expect(deps.projectService.getLastAndroidBuildNumber).toHaveBeenCalledWith(
      "com.example.project_one",
    );
    expect(deps.refs.androidExportForm.setValues).toHaveBeenCalledWith({
      values: expect.objectContaining({ buildNumber: "" }),
    });
    await submitAndroidExport(deps);
    expect(deps.appService.showDialog).not.toHaveBeenCalled();
    expect(deps.projectService.recordAndroidBuildNumber).toHaveBeenCalledWith({
      applicationId: "com.example.project_one",
      buildNumber: 42,
    });
  });

  it("starts the next export one above the last Build Number", async () => {
    const deps = createAndroidDeps();
    deps.projectService.getLastAndroidBuildNumber.mockResolvedValue(42);
    await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
    expect(deps.refs.androidExportForm.setValues).toHaveBeenCalledWith({
      values: expect.objectContaining({ buildNumber: "43" }),
    });
  });

  it("asks before exporting a Build Number that is not higher than the last", async () => {
    const deps = createAndroidDeps();
    deps.projectService.getLastAndroidBuildNumber.mockResolvedValue(42);
    deps.appService.showDialog.mockResolvedValue(false);
    await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
    await submitAndroidExport(deps);
    expect(deps.appService.showDialog).toHaveBeenCalledWith({
      title: EN_I18N.versionsPage.warningTitle,
      message:
        "Build Number 42 is not higher than the last export (42). Devices with that build won't install this one as an update.",
      confirmText: EN_I18N.versionsPage.androidExportAnywayButton,
      cancelText: EN_I18N.versionsPage.cancelButton,
    });
    expect(deps.projectService.promptAndroidApkPath).not.toHaveBeenCalled();

    deps.appService.showDialog.mockResolvedValue(true);
    await submitAndroidExport(deps);
    expect(deps.projectService.promptAndroidApkPath).toHaveBeenCalled();
  });

  it("opens and finishes the export when the last Build Number cannot be read or written", async () => {
    const deps = createAndroidDeps();
    deps.projectService.getLastAndroidBuildNumber.mockRejectedValue(
      new Error("read failed"),
    );
    deps.projectService.recordAndroidBuildNumber.mockRejectedValue(
      new Error("write failed"),
    );
    await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
    await submitAndroidExport(deps);
    expect(deps.projectService.createAndroidApkToPath).toHaveBeenCalled();
    expect(deps.appService.showAlert).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: EN_I18N.versionsPage.exportCompletedTitle,
      }),
    );
  });

  it("does not record a Build Number when the export fails", async () => {
    const deps = createAndroidDeps();
    deps.projectService.createAndroidApkToPath.mockRejectedValue(
      new Error("export failed"),
    );
    await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
    await submitAndroidExport(deps);
    expect(deps.projectService.recordAndroidBuildNumber).not.toHaveBeenCalled();
  });
});

it("exports Android without optional icon ids", async () => {
  const deps = createAndroidDeps();
  deps.projectService.getCurrentPlatformDetails.mockResolvedValue({
    applicationName: "Project One",
    applicationIdentifier: "com.example.project_one",
    iconFileId: "icon-1",
    iconBackgroundColor: "#FFFFFF",
    splashBackgroundColor: "#000000",
  });
  await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
  await submitAndroidExport(deps);
  expect(deps.projectService.createAndroidApkToPath).toHaveBeenCalledWith(
    expect.any(Object),
    expect.any(Array),
    expect.any(String),
    expect.objectContaining({
      adaptiveIconFileId: undefined,
      splashIconFileId: undefined,
    }),
    expect.any(Object),
  );
});

it("prefills Android native version inputs and exports with the entered version and build", async () => {
  const deps = createAndroidDeps();
  await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
  expect(deps.refs.androidExportForm.reset).toHaveBeenCalledTimes(1);
  expect(deps.refs.androidExportForm.setValues).toHaveBeenCalledWith({
    values: { version: "1.2.3", buildNumber: "", ...FORM_DEFAULTS },
  });
  deps.projectService.createAndroidApkToPath.mockImplementation(
    async (_data, _files, outputPath, _metadata, options) => {
      options.onProgress({
        phase: "writeApk",
        current: 1,
        total: 2,
        elapsedMs: 1500,
      });
      return { outputPath };
    },
  );
  await submitAndroidExport(deps, { version: "2.3.4", buildNumber: "42" });
  expect(deps.projectService.promptAndroidApkPath).toHaveBeenCalledWith(
    { defaultFileName: "Project One-2.3.4-unsigned.apk" },
    {
      title: EN_I18N.versionsPage.saveAndroidApkDialogTitle,
      fileTypeName: EN_I18N.versionsPage.androidApkFileTypeName,
    },
  );
  expect(deps.projectService.createAndroidApkToPath).toHaveBeenCalledWith(
    expect.any(Object),
    expect.any(Array),
    "/exports/project.apk",
    {
      applicationName: "Project One",
      applicationId: "com.example.project_one",
      iconFileId: "icon-1",
      adaptiveIconFileId: "adaptive-1",
      splashIconFileId: "splash-1",
      versionName: "2.3.4",
      versionCode: 42,
      iconBackgroundColor: "#FFFFFF",
      splashBackgroundColor: "#000000",
      signingCertificateSha256: undefined,
    },
    { onProgress: expect.any(Function) },
  );
  expect(deps.appService.showProgressDialog).toHaveBeenCalledWith({
    message: EN_I18N.versionsPage.androidApkInProgressMessage,
    title: EN_I18N.versionsPage.androidApkInProgressTitle,
    steps: [
      {
        label: EN_I18N.versionsPage.androidPrepareProjectStep,
        state: "active",
      },
      { label: EN_I18N.versionsPage.androidPackGameStep, state: "pending" },
      { label: EN_I18N.versionsPage.androidBuildApkStep, state: "pending" },
      { label: EN_I18N.versionsPage.androidSaveApkStep, state: "pending" },
    ],
  });
  expect(deps.progressDialog.update).toHaveBeenLastCalledWith({
    steps: [
      { label: EN_I18N.versionsPage.androidPrepareProjectStep, state: "done" },
      { label: EN_I18N.versionsPage.androidPackGameStep, state: "done" },
      {
        label: EN_I18N.versionsPage.androidBuildApkStep,
        state: "active",
        detail: "1 / 2",
      },
      { label: EN_I18N.versionsPage.androidSaveApkStep, state: "pending" },
    ],
  });
  expect(deps.progressDialog.close).toHaveBeenCalledTimes(1);
  expect(deps.appService.showAlert).toHaveBeenCalledWith({
    message: EN_I18N.versionsPage.androidApkExportCompletedMessage.replace(
      "{path}",
      "/exports/project.apk",
    ),
    title: EN_I18N.versionsPage.exportCompletedTitle,
  });
});

it.each([
  ["", "42", "androidExportVersionRequired"],
  ["1.2", "42", "androidExportVersionInvalid"],
  ["1.2.3", "", "androidExportBuildNumberRequired"],
  ["1.2.3", "01", "androidExportBuildNumberInvalid"],
  ["1.2.3", "2100000001", "androidExportBuildNumberInvalid"],
])(
  "validates Android version %s and build %s",
  async (version, buildNumber, key) => {
    const deps = createAndroidDeps();
    await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
    await submitAndroidExport(deps, { version, buildNumber });
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: EN_I18N.versionsPage[key],
      title: EN_I18N.versionsPage.warningTitle,
    });
    expect(deps.store.closeExportConfirmation).not.toHaveBeenCalled();
    expect(deps.projectService.promptAndroidApkPath).not.toHaveBeenCalled();
  },
);

it("leaves the Android Version blank for a nonnumeric release name", async () => {
  const deps = createAndroidDeps();
  deps.store.selectVersion.mockReturnValue({
    id: "version-1",
    name: "Release One",
  });
  await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
  expect(deps.refs.androidExportForm.setValues).toHaveBeenCalledWith({
    values: { version: "", buildNumber: "", ...FORM_DEFAULTS },
  });
});

it("opens Android setup when platform details are missing and resumes after creation", async () => {
  const deps = createAndroidDeps();
  const applicationInfo = await deps.projectService.getCurrentPlatformDetails();
  deps.projectService.getCurrentPlatformDetails.mockResolvedValueOnce(
    undefined,
  );
  await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
  expect(deps.store.openPlatformDetailsDialog).toHaveBeenCalledWith(
    expect.objectContaining({
      platform: "android",
      exportType: "android-apk",
      versionId: "version-1",
    }),
  );
  expect(deps.projectService.promptAndroidApkPath).not.toHaveBeenCalled();
  await handlePlatformDetailsCreated(deps);
  expect(deps.store.openExportConfirmation).toHaveBeenCalledWith(
    expect.objectContaining({ applicationInfo, exportType: "android-apk" }),
  );
});

it("does not start export when unavailable or the save picker is cancelled", async () => {
  const deps = createAndroidDeps();
  await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
  deps.projectService.getAndroidExportAvailability.mockResolvedValue({
    available: false,
  });
  await submitAndroidExport(deps);
  expect(deps.projectService.promptAndroidApkPath).not.toHaveBeenCalled();
  deps.projectService.getAndroidExportAvailability.mockResolvedValue({
    available: true,
  });
  deps.projectService.promptAndroidApkPath.mockResolvedValue(undefined);
  await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
  await submitAndroidExport(deps);
  expect(deps.appService.showProgressDialog).not.toHaveBeenCalled();
  expect(deps.projectService.createAndroidApkToPath).not.toHaveBeenCalled();
});

it.each(["capability", "picker", "export"])(
  "shows localized Android failure details for %s failures",
  async (stage) => {
    const deps = createAndroidDeps();
    await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
    const method = {
      capability: "getAndroidExportAvailability",
      picker: "promptAndroidApkPath",
      export: "createAndroidApkToPath",
    }[stage];
    deps.projectService[method].mockRejectedValue(new Error("Failure One"));
    await submitAndroidExport(deps);
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: `${EN_I18N.versionsPage.androidExportFailed}\n\n${EN_I18N.versionsPage.errorDetailsLabel}\nFailure One`,
      title: EN_I18N.versionsPage.errorTitle,
    });
    if (stage === "export")
      expect(deps.progressDialog.close).toHaveBeenCalledTimes(1);
  },
);

it("tells the creator to free up space when the Android export lacks it", async () => {
  const deps = createAndroidDeps();
  await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
  deps.projectService.createAndroidApkToPath.mockRejectedValue({
    code: "not-enough-space",
    message: "Not enough free space to export: about 2.3 GB is needed.",
  });
  await submitAndroidExport(deps);
  expect(deps.appService.showAlert).toHaveBeenCalledWith({
    message: `${EN_I18N.versionsPage.androidExportNotEnoughSpace}\n\n${EN_I18N.versionsPage.errorDetailsLabel}\nNot enough free space to export: about 2.3 GB is needed.`,
    title: EN_I18N.versionsPage.errorTitle,
  });
  expect(deps.progressDialog.close).toHaveBeenCalledTimes(1);
});

it("refreshes availability and pending macOS exports during Versions setup", async () => {
  const deps = createAndroidDeps();
  const notarizations = [{ id: "1-1", versionId: "version-1" }];
  deps.store.setPendingMacosNotarizations = vi.fn();
  deps.projectService.listMacosNotarizations = vi.fn(async () => notarizations);
  deps.store.setAndroidExportAvailability = vi.fn();
  deps.store.setMacosExportAvailability = vi.fn();
  deps.store.setWindowsExportAvailability = vi.fn();
  deps.store.setIosExportAvailability = vi.fn();
  deps.store.setVersions = vi.fn();
  deps.projectService.getWindowsExportAvailability = vi.fn(async () => ({}));
  deps.projectService.loadVersionsFromProject = vi.fn(async () => []);
  await handleAfterMount(deps);
  expect(deps.store.setAndroidExportAvailability).toHaveBeenCalledWith({
    availability: { available: true },
  });
  expect(deps.projectService.listMacosNotarizations).toHaveBeenCalledWith(
    "project-1",
  );
  expect(deps.store.setPendingMacosNotarizations).toHaveBeenCalledWith({
    notarizations,
  });
});

const KEY_ONE = "a".repeat(64);
const KEY_TWO = "b".repeat(64);

const createSigningDeps = ({ currentKey } = {}) => {
  const deps = createAndroidDeps();
  deps.projectService.supportsAndroidSigning = vi.fn(() => true);
  deps.projectService.getAndroidSigningSummary = vi.fn(async () => ({
    currentKey: currentKey
      ? { certificateSha256: currentKey, origin: "created", addedAt: 1 }
      : undefined,
    previousKeys: [],
  }));
  deps.projectService.ensureAndroidSigningKey = vi.fn(async () => ({
    certificateSha256: currentKey ?? KEY_TWO,
    created: !currentKey,
  }));
  deps.store.selectCanExportAndroidBundle = vi.fn(() => true);
  return deps;
};

const signedValues = (values = {}) => ({
  version: "1.2.3",
  buildNumber: "42",
  signing: "signed",
  ...values,
});

const STEP_KEYS = [
  "androidCreateKeyStep",
  "androidPrepareProjectStep",
  "androidPackGameStep",
  "androidBuildApkStep",
  "androidSignApkStep",
  "androidSaveApkStep",
  "androidBuildBundleStep",
  "androidSignBundleStep",
  "androidSaveBundleStep",
];
const stepLabels = ({ steps }) =>
  steps.map(({ label, state }) => [
    STEP_KEYS.find((key) => EN_I18N.versionsPage[key] === label),
    state,
  ]);

const exportedSigningFingerprint = (deps) =>
  deps.projectService.createAndroidApkToPath.mock.calls[0][3]
    .signingCertificateSha256;

describe("signed Android export", () => {
  it("asks before the first signed export makes the game's key", async () => {
    const deps = createSigningDeps();
    deps.appService.showDialog.mockResolvedValueOnce(false);
    await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
    await submitAndroidExport(deps, signedValues());
    expect(deps.appService.showDialog).toHaveBeenCalledWith({
      title: EN_I18N.versionsPage.androidNewKeyConfirmTitle,
      message: EN_I18N.versionsPage.androidNewKeyConfirmMessage,
      confirmText: EN_I18N.versionsPage.androidNewKeyConfirmButton,
      cancelText: EN_I18N.versionsPage.cancelButton,
    });
    expect(deps.store.closeExportConfirmation).not.toHaveBeenCalled();
    expect(deps.projectService.ensureAndroidSigningKey).not.toHaveBeenCalled();
  });

  it("asks before an App Bundle makes the game's key", async () => {
    const deps = createSigningDeps();
    deps.appService.showDialog.mockResolvedValueOnce(false);
    await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
    await submitAndroidExport(deps, signedValues({ format: "aab" }));
    expect(deps.appService.showDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        title: EN_I18N.versionsPage.androidNewKeyConfirmTitle,
      }),
    );
    expect(deps.projectService.promptAndroidBundlePath).not.toHaveBeenCalled();
  });

  it("asks nothing more after the export made the key", async () => {
    const deps = createSigningDeps();
    await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
    await submitAndroidExport(deps, signedValues());
    expect(deps.projectService.createAndroidApkToPath).toHaveBeenCalled();
    // Only the confirmation before the export.
    expect(deps.appService.showDialog).toHaveBeenCalledTimes(1);
  });

  it("asks nothing about keys when the project already has one", async () => {
    const deps = createSigningDeps({ currentKey: KEY_ONE });
    await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
    await submitAndroidExport(deps, signedValues());
    expect(deps.appService.showDialog).not.toHaveBeenCalled();
  });

  it("makes the project's key during the first signed export and signs with it", async () => {
    const deps = createSigningDeps();
    await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
    expect(deps.store.setAndroidSigningStatus).toHaveBeenCalledWith({
      supported: true,
      currentKey: undefined,
    });
    expect(deps.projectService.ensureAndroidSigningKey).not.toHaveBeenCalled();

    await submitAndroidExport(deps, signedValues());
    // The dialog closes before the key is made, so a second click cannot
    // start another export.
    expect(
      deps.store.closeExportConfirmation.mock.invocationCallOrder[0],
    ).toBeLessThan(
      deps.projectService.ensureAndroidSigningKey.mock.invocationCallOrder[0],
    );
    expect(deps.projectService.ensureAndroidSigningKey).toHaveBeenCalledWith({
      applicationName: "Project One",
      applicationId: "com.example.project_one",
    });
    expect(
      stepLabels(deps.appService.showProgressDialog.mock.calls[0][0]),
    ).toEqual([
      ["androidCreateKeyStep", "active"],
      ["androidPrepareProjectStep", "pending"],
      ["androidPackGameStep", "pending"],
      ["androidBuildApkStep", "pending"],
      ["androidSignApkStep", "pending"],
      ["androidSaveApkStep", "pending"],
    ]);
    expect(stepLabels(deps.progressDialog.update.mock.calls[0][0])).toEqual([
      ["androidCreateKeyStep", "done"],
      ["androidPrepareProjectStep", "active"],
      ["androidPackGameStep", "pending"],
      ["androidBuildApkStep", "pending"],
      ["androidSignApkStep", "pending"],
      ["androidSaveApkStep", "pending"],
    ]);
    expect(
      deps.projectService.ensureAndroidSigningKey.mock.invocationCallOrder[0],
    ).toBeLessThan(
      deps.projectService.createAndroidApkToPath.mock.invocationCallOrder[0],
    );
    expect(deps.projectService.promptAndroidApkPath).toHaveBeenCalledWith(
      { defaultFileName: "Project One-1.2.3.apk" },
      expect.any(Object),
    );
    expect(exportedSigningFingerprint(deps)).toBe(KEY_TWO);
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message:
        EN_I18N.versionsPage.androidSignedApkExportCompletedMessage.replace(
          "{path}",
          "/exports/project.apk",
        ),
      title: EN_I18N.versionsPage.exportCompletedTitle,
    });
  });

  it("signs with the project's key and says which key it is", async () => {
    const deps = createSigningDeps({ currentKey: KEY_ONE });
    await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
    expect(deps.store.setAndroidSigningStatus).toHaveBeenCalledWith({
      supported: true,
      currentKey: KEY_ONE,
    });
    await submitAndroidExport(deps, signedValues());
    expect(
      stepLabels(deps.appService.showProgressDialog.mock.calls[0][0]),
    ).toEqual([
      ["androidPrepareProjectStep", "active"],
      ["androidPackGameStep", "pending"],
      ["androidBuildApkStep", "pending"],
      ["androidSignApkStep", "pending"],
      ["androidSaveApkStep", "pending"],
    ]);
    expect(exportedSigningFingerprint(deps)).toBe(KEY_ONE);
  });

  it("makes no key when the save dialog is cancelled", async () => {
    const deps = createSigningDeps();
    deps.projectService.promptAndroidApkPath.mockResolvedValue(undefined);
    await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
    await submitAndroidExport(deps, signedValues());
    expect(deps.projectService.ensureAndroidSigningKey).not.toHaveBeenCalled();
    expect(deps.projectService.createAndroidApkToPath).not.toHaveBeenCalled();
  });

  it("explains a key that cannot be made and exports nothing", async () => {
    const deps = createSigningDeps();
    deps.projectService.ensureAndroidSigningKey.mockRejectedValue({
      code: "signing-failed",
      message: "Random source One failed",
    });
    await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
    await submitAndroidExport(deps, signedValues());
    expect(deps.projectService.createAndroidApkToPath).not.toHaveBeenCalled();
    expect(deps.progressDialog.close).toHaveBeenCalledTimes(1);
    const { message, title } = deps.appService.showAlert.mock.calls[0][0];
    expect(title).toBe(EN_I18N.versionsPage.errorTitle);
    expect(message).toContain(EN_I18N.versionsPage.androidSigningKeyFailed);
    expect(message).toContain("Random source One failed");
  });

  it("exports unsigned without touching keys when Unsigned is chosen", async () => {
    const deps = createSigningDeps({ currentKey: KEY_ONE });
    await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
    await submitAndroidExport(deps, signedValues({ signing: "unsigned" }));
    expect(deps.projectService.ensureAndroidSigningKey).not.toHaveBeenCalled();
    expect(exportedSigningFingerprint(deps)).toBeUndefined();
    expect(deps.projectService.promptAndroidApkPath).toHaveBeenCalledWith(
      { defaultFileName: "Project One-1.2.3-unsigned.apk" },
      expect.any(Object),
    );
  });

  it("refuses a signed export when the project's keys have no usable current key", async () => {
    const deps = createSigningDeps();
    deps.projectService.getAndroidSigningSummary.mockResolvedValue({
      currentKey: undefined,
      currentKeyUnusable: true,
      previousKeys: [],
    });
    await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
    await submitAndroidExport(deps, signedValues());
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: EN_I18N.versionsPage.androidSigningKeyUnusable,
      title: EN_I18N.versionsPage.warningTitle,
    });
    expect(deps.store.closeExportConfirmation).not.toHaveBeenCalled();
    expect(deps.projectService.ensureAndroidSigningKey).not.toHaveBeenCalled();
    expect(deps.projectService.promptAndroidApkPath).not.toHaveBeenCalled();

    // An App Bundle is always signed, so it is refused too.
    await submitAndroidExport(deps, signedValues({ format: "aab" }));
    expect(deps.projectService.promptAndroidBundlePath).not.toHaveBeenCalled();

    // An unsigned APK needs no key.
    await submitAndroidExport(deps, signedValues({ signing: "unsigned" }));
    expect(deps.projectService.promptAndroidApkPath).toHaveBeenCalled();
  });

  it("does not open the dialog when the keys cannot be read", async () => {
    const deps = createSigningDeps();
    deps.projectService.getAndroidSigningSummary.mockRejectedValue(
      new Error("Database One is locked"),
    );
    await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
    expect(deps.store.openExportConfirmation).not.toHaveBeenCalled();
    expect(deps.appService.showAlert.mock.calls[0][0].message).toContain(
      EN_I18N.versionsPage.androidSigningStatusFailed,
    );
  });
});

describe("Android App Bundle export", () => {
  it("signs the bundle with the project's key and saves it", async () => {
    const deps = createSigningDeps({ currentKey: KEY_ONE });
    deps.projectService.getAndroidExportAvailability.mockResolvedValue({
      available: true,
      bundleAvailable: true,
    });
    deps.projectService.createAndroidBundleToPath.mockImplementation(
      async (_data, _files, outputPath, _metadata, options) => {
        options.onProgress({ phase: "signBundle", current: 3, total: 9 });
        return { outputPath };
      },
    );
    await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
    await submitAndroidExport(deps, signedValues({ format: "aab" }));

    expect(deps.projectService.promptAndroidBundlePath).toHaveBeenCalledWith(
      { defaultFileName: "Project One-1.2.3.aab" },
      {
        title: EN_I18N.versionsPage.saveAndroidBundleDialogTitle,
        fileTypeName: EN_I18N.versionsPage.androidBundleFileTypeName,
      },
    );
    expect(deps.projectService.promptAndroidApkPath).not.toHaveBeenCalled();
    expect(deps.projectService.createAndroidApkToPath).not.toHaveBeenCalled();
    expect(deps.projectService.createAndroidBundleToPath).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(Array),
      "/exports/project.aab",
      expect.objectContaining({
        applicationId: "com.example.project_one",
        versionName: "1.2.3",
        versionCode: 42,
        signingCertificateSha256: KEY_ONE,
      }),
      { onProgress: expect.any(Function) },
    );
    expect(
      stepLabels(deps.appService.showProgressDialog.mock.calls[0][0]),
    ).toEqual([
      ["androidPrepareProjectStep", "active"],
      ["androidPackGameStep", "pending"],
      ["androidBuildBundleStep", "pending"],
      ["androidSignBundleStep", "pending"],
      ["androidSaveBundleStep", "pending"],
    ]);
    expect(stepLabels(deps.progressDialog.update.mock.calls.at(-1)[0])).toEqual(
      [
        ["androidPrepareProjectStep", "done"],
        ["androidPackGameStep", "done"],
        ["androidBuildBundleStep", "done"],
        ["androidSignBundleStep", "active"],
        ["androidSaveBundleStep", "pending"],
      ],
    );
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: EN_I18N.versionsPage.androidBundleExportCompletedMessage.replace(
        "{path}",
        "/exports/project.aab",
      ),
      title: EN_I18N.versionsPage.exportCompletedTitle,
    });
  });

  it("makes the project's first key for a bundle even when Unsigned was picked for an APK", async () => {
    const deps = createSigningDeps();
    deps.projectService.getAndroidExportAvailability.mockResolvedValue({
      available: true,
      bundleAvailable: true,
    });
    await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
    await submitAndroidExport(
      deps,
      signedValues({ format: "aab", signing: "unsigned" }),
    );
    expect(deps.projectService.ensureAndroidSigningKey).toHaveBeenCalledTimes(
      1,
    );
    expect(
      stepLabels(deps.appService.showProgressDialog.mock.calls[0][0])[0],
    ).toEqual(["androidCreateKeyStep", "active"]);
    expect(
      deps.projectService.createAndroidBundleToPath.mock.calls[0][3]
        .signingCertificateSha256,
    ).toBe(KEY_TWO);
  });

  it("exports an APK when this host cannot make bundles", async () => {
    const deps = createSigningDeps({ currentKey: KEY_ONE });
    deps.store.selectCanExportAndroidBundle.mockReturnValue(false);
    await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
    await submitAndroidExport(deps, signedValues({ format: "aab" }));
    expect(
      deps.projectService.createAndroidBundleToPath,
    ).not.toHaveBeenCalled();
    expect(deps.projectService.createAndroidApkToPath).toHaveBeenCalledTimes(1);
  });

  it("stops when the bundle template is missing", async () => {
    const deps = createSigningDeps({ currentKey: KEY_ONE });
    await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
    await submitAndroidExport(deps, signedValues({ format: "aab" }));
    expect(deps.projectService.promptAndroidBundlePath).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: EN_I18N.versionsPage.androidExportUnavailable,
      title: EN_I18N.versionsPage.errorTitle,
    });
  });

  it("explains a failed bundle export", async () => {
    const deps = createSigningDeps({ currentKey: KEY_ONE });
    deps.projectService.getAndroidExportAvailability.mockResolvedValue({
      available: true,
      bundleAvailable: true,
    });
    deps.projectService.createAndroidBundleToPath.mockRejectedValue(
      new Error("Failure One"),
    );
    await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
    await submitAndroidExport(deps, signedValues({ format: "aab" }));
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: `${EN_I18N.versionsPage.androidBundleExportFailed}\n\n${EN_I18N.versionsPage.errorDetailsLabel}\nFailure One`,
      title: EN_I18N.versionsPage.errorTitle,
    });
    expect(deps.progressDialog.close).toHaveBeenCalledTimes(1);
  });

  it("tells the creator to free up space when a bundle export lacks it", async () => {
    const deps = createSigningDeps({ currentKey: KEY_ONE });
    deps.projectService.getAndroidExportAvailability.mockResolvedValue({
      available: true,
      bundleAvailable: true,
    });
    deps.projectService.createAndroidBundleToPath.mockRejectedValue({
      code: "not-enough-space",
      message: "Not enough free space to export: about 2.3 GB is needed.",
    });
    await handleDownloadAndroidApkClick(deps, createVersionClickPayload());
    await submitAndroidExport(deps, signedValues({ format: "aab" }));
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: `${EN_I18N.versionsPage.androidBundleExportNotEnoughSpace}\n\n${EN_I18N.versionsPage.errorDetailsLabel}\nNot enough free space to export: about 2.3 GB is needed.`,
      title: EN_I18N.versionsPage.errorTitle,
    });
  });
});

describe("versions export options", () => {
  const optionPayload = (exportOption) => {
    const payload = createVersionClickPayload();
    payload._event.currentTarget.dataset.exportOption = exportOption;
    return payload;
  };

  it("opens the export options for the version of the Export button", () => {
    const deps = createDeps();
    handleExportClick(deps, createVersionClickPayload());
    expect(deps.store.openExportOptions).toHaveBeenCalledWith({
      versionId: "version-1",
    });
    expect(deps.store.openExportConfirmation).not.toHaveBeenCalled();
    expect(deps.render).toHaveBeenCalled();
  });

  it("closes the export options without exporting", () => {
    const deps = createDeps();
    handleExportOptionsClose(deps);
    expect(deps.store.closeExportOptions).toHaveBeenCalled();
    expect(deps.store.openExportConfirmation).not.toHaveBeenCalled();
  });

  it.each([
    ["web", "web", "web"],
    ["windows", "windows-executable", "windows"],
    ["macos", "macos-application", "macos"],
  ])(
    "starts the %s export from its option",
    async (exportOption, exportType, platform) => {
      const deps = createDeps();
      await handleExportOptionClick(deps, optionPayload(exportOption));
      expect(deps.store.closeExportOptions).toHaveBeenCalled();
      expect(deps.store.openExportConfirmation).toHaveBeenCalledWith(
        expect.objectContaining({
          exportType,
          platform,
          versionId: "version-1",
        }),
      );
    },
  );

  it("does not build an installer from another platform's confirmation", async () => {
    const deps = createDeps();
    await handleExportOptionClick(deps, optionPayload("web"));
    await handleExportConfirmationInstallerClick(deps);
    expect(deps.store.closeExportConfirmation).not.toHaveBeenCalled();
    expect(
      deps.projectService.createWindowsInstallerToPath,
    ).not.toHaveBeenCalled();
  });
});

describe("versions.handleAndroidExportFormChange", () => {
  const change = (detail) => {
    const androidExportForm = { setValues: vi.fn() };
    handleAndroidExportFormChange(
      { refs: { androidExportForm } },
      { _event: { detail } },
    );
    return androidExportForm.setValues;
  };

  it("selects Signed again when the format returns to APK", () => {
    const setValues = change({
      name: "format",
      value: "apk",
      values: { format: "apk" },
    });
    expect(setValues).toHaveBeenCalledWith({ values: { signing: "signed" } });
  });

  it("keeps the signing choice on other changes", () => {
    expect(
      change({ name: "format", value: "aab", values: { format: "aab" } }),
    ).not.toHaveBeenCalled();
    expect(
      change({
        name: "signing",
        value: "unsigned",
        values: { format: "apk", signing: "unsigned" },
      }),
    ).not.toHaveBeenCalled();
  });
});

const createMobileWindowsDeps = (platform) => {
  const deps = createAndroidDeps();
  deps.appService.getPlatform.mockReturnValue(platform);
  deps.projectService.getCurrentPlatformDetails.mockResolvedValue({
    applicationName: "Project One",
    applicationIdentifier: "com.example.project-one",
    iconFileId: "icon-1",
  });
  deps.projectService.promptWindowsExecutablePath.mockResolvedValue(
    "content://documents/project-one.exe",
  );
  deps.projectService.createWindowsPortableExecutableToPath.mockResolvedValue({
    outputPath: "content://documents/project-one.exe",
  });
  deps.appService.getFileDisplayPath.mockImplementation((path) =>
    path === "content://documents/project-one.exe"
      ? "Downloads/project-one.exe"
      : path,
  );
  return deps;
};

describe("Windows export on the Android and iOS apps", () => {
  const mountDeps = (platform) => {
    const deps = createMobileWindowsDeps(platform);
    deps.store.setPendingMacosNotarizations = vi.fn();
    deps.projectService.listMacosNotarizations = vi.fn(async () => []);
    deps.store.setAndroidExportAvailability = vi.fn();
    deps.store.setMacosExportAvailability = vi.fn();
    deps.store.setWindowsExportAvailability = vi.fn();
    deps.store.setIosExportAvailability = vi.fn();
    deps.store.setVersions = vi.fn();
    deps.projectService.loadVersionsFromProject = vi.fn(async () => []);
    deps.projectService.getWindowsExportAvailability = vi.fn(async () => ({
      portableExecutable: true,
      installer: false,
      templateAvailable: true,
      installerHostSupported: false,
      installerToolAvailable: false,
    }));
    return deps;
  };

  it.each(["android", "ios"])(
    "checks the bundled Windows template on %s",
    async (platform) => {
      const deps = mountDeps(platform);
      await handleAfterMount(deps);
      expect(
        deps.projectService.getWindowsExportAvailability,
      ).toHaveBeenCalled();
      expect(deps.store.setWindowsExportAvailability).toHaveBeenCalledWith({
        availability: expect.objectContaining({ portableExecutable: true }),
      });
    },
  );

  it("never offers Windows export on the web", async () => {
    const deps = mountDeps("web");
    await handleAfterMount(deps);
    expect(
      deps.projectService.getWindowsExportAvailability,
    ).not.toHaveBeenCalled();
    expect(deps.store.setWindowsExportAvailability).toHaveBeenCalledWith({
      availability: expect.objectContaining({ portableExecutable: false }),
    });
  });

  it.each(["android", "ios"])(
    "stops when the %s save picker is cancelled",
    async (platform) => {
      const deps = createMobileWindowsDeps(platform);
      deps.projectService.promptWindowsExecutablePath.mockResolvedValue(
        undefined,
      );
      await chooseAndConfirmExport(handleDownloadWindowsExecutableClick, deps);
      expect(
        deps.projectService.createWindowsPortableExecutableToPath,
      ).not.toHaveBeenCalled();
      expect(deps.appService.showProgressDialog).not.toHaveBeenCalled();
      expect(deps.appService.closeAll).toHaveBeenCalled();
    },
  );

  it("shows where the executable was saved", async () => {
    const deps = createMobileWindowsDeps("android");
    await chooseAndConfirmExport(handleDownloadWindowsExecutableClick, deps);
    expect(
      deps.projectService.createWindowsPortableExecutableToPath.mock
        .calls[0][2],
    ).toBe("content://documents/project-one.exe");
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message:
        "Windows executable export completed.\nSaved to: Downloads/project-one.exe",
      title: EN_I18N.versionsPage.exportCompletedTitle,
    });
    expect(deps.appService.discardPendingSaveDocument).not.toHaveBeenCalled();
  });

  it("removes the Android document and asks for space when the export lacks it", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const deps = createMobileWindowsDeps("android");
    deps.projectService.createWindowsPortableExecutableToPath.mockRejectedValue(
      {
        code: "not-enough-space",
        message: "Not enough free space to export: about 2.3 GB is needed.",
      },
    );
    try {
      await chooseAndConfirmExport(handleDownloadWindowsExecutableClick, deps);
    } finally {
      consoleError.mockRestore();
    }
    expect(deps.appService.discardPendingSaveDocument).toHaveBeenCalledWith(
      "content://documents/project-one.exe",
    );
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: `${EN_I18N.versionsPage.windowsExportNotEnoughSpace}\n\n${EN_I18N.versionsPage.errorDetailsLabel}\nNot enough free space to export: about 2.3 GB is needed.`,
      title: EN_I18N.versionsPage.errorTitle,
    });
    expect(deps.progressDialog.close).toHaveBeenCalledTimes(1);
  });

  it("still asks for space when removing the Android document also fails", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const deps = createMobileWindowsDeps("android");
    deps.projectService.createWindowsPortableExecutableToPath.mockRejectedValue(
      Object.assign(new Error("Not enough free space to export."), {
        code: "not-enough-space",
      }),
    );
    deps.appService.discardPendingSaveDocument.mockRejectedValue(
      new Error("The document could not be deleted."),
    );
    try {
      await chooseAndConfirmExport(handleDownloadWindowsExecutableClick, deps);
    } finally {
      consoleError.mockRestore();
    }
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message: `${EN_I18N.versionsPage.windowsExportNotEnoughSpace}\n\n${EN_I18N.versionsPage.errorDetailsLabel}\nNot enough free space to export. The document could not be deleted.\nNot enough free space to export.`,
      title: EN_I18N.versionsPage.errorTitle,
    });
  });

  it("keeps the iOS destination alone when the export fails", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const deps = createMobileWindowsDeps("ios");
    deps.projectService.createWindowsPortableExecutableToPath.mockRejectedValue(
      Object.assign(new Error("The Windows player template is missing."), {
        code: "template-missing",
      }),
    );
    try {
      await chooseAndConfirmExport(handleDownloadWindowsExecutableClick, deps);
    } finally {
      consoleError.mockRestore();
    }
    expect(deps.appService.discardPendingSaveDocument).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      message:
        "Failed to save Windows executable: The Windows player template is missing.",
      title: EN_I18N.versionsPage.errorTitle,
    });
  });
});
