import {
  isAudioAvailable,
  createSilentGraphicsAudioRuntime,
} from "./deps/clients/audioAvailability.js";
import { errorReporter } from "./deps/clients/ios/errorReporting.js";
import { createGlobalUI } from "@rettangoli/ui";
import { configureAudioRuntime } from "route-graphics";

import { callIOSBridge } from "./deps/clients/ios/bridge.js";
import { createMobileAudioRuntime } from "./deps/clients/mobileAudioRuntime.js";
import { createIOSAudioOutput } from "./deps/clients/ios/audioOutput.js";
import { createIOSGraphicsAudioOutput } from "./deps/clients/ios/graphicsAudioOutput.js";
import { createDb } from "./deps/clients/ios/db.js";
import { createIOSFilePicker } from "./deps/clients/ios/filePicker.js";
import IOSRouter from "./deps/clients/ios/router.js";
import { installIOSSceneEditorKeyboard } from "./deps/clients/ios/sceneEditorKeyboard.js";
import { setupBackspaceNavigationGuard } from "./deps/clients/backspaceNavigation.js";
import { createBrowserEventsClient } from "./deps/clients/browserEvents.js";
import { createWindowMetricsClient } from "./deps/clients/windowMetrics.js";

import { createAppService } from "./deps/services/ios/appService.js";
import { createProjectService } from "./deps/services/ios/projectService.js";
import { createPendingQueueService } from "./deps/services/pendingQueueService.js";
import { createApiService } from "./deps/services/apiService.js";

import { createAudioService } from "./deps/services/audioService.js";
import Subject from "./deps/subject.js";
import { createGraphicsService } from "./deps/services/graphicsService.js";
import { createGraphicsUnavailableNotifier } from "./deps/services/shared/graphicsUnavailableNotice.js";
import { createBundleInstructions } from "./deps/services/shared/projectExportService.js";
import { deriveProjectFormatVersionFromAppVersion } from "./internal/projectCompatibility.js";
import { DEFAULT_PROJECT_RESOLUTION } from "./internal/projectResolution.js";
import { canEmbedYouTubeFrom } from "./internal/youtube.js";
import { withErrorDetails } from "./internal/errorDetails.js";
import { registerPrimitives } from "./primitives/registerPrimitives.js";
import { installNativeBackOverlays } from "./primitives/nativeBackOverlays.js";
import tauriConfig from "../src-tauri/tauri.conf.json";
import { createGlobalUIClient } from "./deps/clients/globalUI.js";
import {
  createClientUpdates,
  readClientUpdateContext,
} from "./deps/clients/clientUpdates.js";
import { createMobileUpdateRequest } from "./deps/clients/mobileUpdateRequest.js";
import { createIOSUpdater } from "./deps/clients/ios/updater.js";
import { saveWhenAppGoesInactive } from "./deps/clients/mobileLifecycle.js";
import { createNativeBackHandler } from "./deps/clients/nativeBack.js";

registerPrimitives();
// Before any dialog opens, so Back knows which one is on top.
const nativeBackOverlays = installNativeBackOverlays();
setupBackspaceNavigationGuard();

const iosAudioRuntime = createMobileAudioRuntime();
const iosGraphicsAudioOutput = createIOSGraphicsAudioOutput({
  runtime: iosAudioRuntime,
  onError: (error) => alertPreviewAudioFailure(error),
});
configureAudioRuntime(
  isAudioAvailable()
    ? iosGraphicsAudioOutput.graphicsRuntime
    : createSilentGraphicsAudioRuntime(),
);

const uiConfig = {
  id: "touch",
  inputMode: "touch",
  navigation: "bottom",
};
document.documentElement.dataset.rvnUiVersion = uiConfig.id;
document.documentElement.dataset.rvnInputMode = uiConfig.inputMode;

const readIOSEnv = (key, fallback) => {
  const value = window.env?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
};

const readIOSInitialPath = () => {
  const value = window.__ROUTEVN_IOS_INITIAL_PATH__;
  return typeof value === "string" && value.trim() ? value.trim() : "/projects";
};

const appDb = createDb({ path: "app.db" });
await appDb.init();

const initialPath = readIOSInitialPath();
const router = new IOSRouter({
  initialPath,
  resetStack: initialPath !== "/projects",
});
const filePicker = createIOSFilePicker();
const globalUIElement = document.querySelector("rtgl-global-ui");
const globalUI = createGlobalUIClient({
  globalUI: createGlobalUI(globalUIElement),
});
const audioService = createAudioService({
  createAudioContext: iosAudioRuntime.createAudioContext,
  createAudioOutput: (context) =>
    createIOSAudioOutput(context, {
      subscribeActivity: iosAudioRuntime.subscribeActivity,
    }),
});
const browserEventsClient = createBrowserEventsClient();
const windowMetricsClient = createWindowMetricsClient({
  loadMetrics: () => callIOSBridge("getWindowMetrics"),
});

const updateContext = await readClientUpdateContext(callIOSBridge, "ios");
const appVersion = updateContext?.currentVersion ?? tauriConfig.version;
const creatorVersion = deriveProjectFormatVersionFromAppVersion(appVersion);
const updateDebug = updateContext ? await callIOSBridge("isDebugBuild") : false;
const updateApiUrlOverride = updateDebug
  ? await callIOSBridge("getUpdateApiUrlOverride")
  : undefined;
const updateRequest = updateContext
  ? createMobileUpdateRequest({
      debug: updateDebug,
      override: updateApiUrlOverride,
    })
  : undefined;

const updater = createIOSUpdater({
  globalUI,
  keyValueStore: appDb,
  metadataClient: updateContext
    ? createClientUpdates({
        context: updateContext,
        keyValueStore: appDb,
        getLocaleUsage: () => appService.getAppLocaleUsage(),
        request: updateRequest,
      })
    : undefined,
  openUrl: (url) => appService.openUrl(url),
  getCopy: () => appService.getAppCopy(),
  isForeground: () =>
    document.visibilityState !== "hidden" &&
    iosAudioRuntime.isActive?.() !== false,
});

const subject = new Subject();

const notifyIOSBackState = () => {
  callIOSBridge("updateBackState", {
    canGoBack: router.canGoBack(),
  }).catch(() => {
    // Native bridge may not be present in browser-based smoke checks.
  });
};

router.setOnStackChange(notifyIOSBackState);

const projectService = createProjectService({
  router,
  filePicker,
  db: appDb,
  creatorVersion,
  errorTracker: errorReporter,
});

const openUrl = async (url) => {
  try {
    await callIOSBridge("openExternalUrl", { url });
  } catch {
    window.open(url, "_blank");
  }
};

const appService = createAppService({
  errorTracker: errorReporter,
  db: appDb,
  router,
  globalUI,
  filePicker,
  openUrl,
  appVersion,
  platform: "ios",
  distribution: updateContext?.distribution,
  updatesEnabled: true,
  updater,
  youtubeEmbedsSupported: canEmbedYouTubeFrom(window.location),
  audioService,
  projectService,
  subject,
  windowMetricsClient,
  uiConfig,
  triggerTestCrash: (kind) => callIOSBridge("triggerTestCrash", { kind }),
});
window.routeVNNativeBack = createNativeBackHandler({
  subject,
  appService,
  overlays: nativeBackOverlays,
  notifyBackState: notifyIOSBackState,
  platformName: "iOS",
});
saveWhenAppGoesInactive({ runtime: iosAudioRuntime, appService });
await appService.initUserConfig();
await appService.initializeProjectFolderSetup();
// Without a usable projects folder no project can be open, so start on
// Projects, which asks for the folder in a dialog.
if (
  !appService.getProjectFolderSetup().configured &&
  router.getPathName() !== "/projects"
) {
  router.reset("/projects");
}
installIOSSceneEditorKeyboard({
  onRevealError: () => {
    const copy = appService.getAppCopy();
    appService.showToast({
      title: copy.errorTitle ?? "Error",
      message:
        copy.failedRevealEditorCaret ??
        "Could not scroll to the cursor. Please restart the app.",
      status: "error",
    });
  },
});

if (window.__ROUTEVN_IOS_SMOKE_TEST__ === true) {
  window.routeVNIOSSmoke = {
    async run() {
      const before = await appService.loadAllProjects();
      const projectName = `iOS Smoke ${Date.now()}`;
      const createdProject = await appService.createNewProject({
        name: projectName,
        description: "Created by the iOS smoke test.",
        language: "en",
        template: "default",
        projectResolution: DEFAULT_PROJECT_RESOLUTION,
      });
      const after = await appService.loadAllProjects();
      appService.setCurrentProjectEntry(createdProject);
      appService.replace("/project", { p: createdProject?.id ?? "" });
      await projectService.ensureRepository();

      const assetFileId = "iosSmokeAsset";
      const assetJson = JSON.stringify({
        ok: true,
        projectId: createdProject?.id ?? "",
      });
      await callIOSBridge("writeProjectFile", {
        projectId: createdProject?.id ?? "",
        fileId: assetFileId,
        mimeType: "application/json",
        base64: btoa(assetJson),
      });

      const exportFilename = `ios-smoke-export-${Date.now()}.zip`;
      const exportPath = await filePicker.saveFilePicker({
        defaultPath: exportFilename,
        mimeType: "application/zip",
      });
      const exportData = createBundleInstructions({
        projectData: {
          screen: {
            width: DEFAULT_PROJECT_RESOLUTION.width,
            height: DEFAULT_PROJECT_RESOLUTION.height,
          },
        },
        bundler: {
          appVersion,
        },
        project: {
          namespace: createdProject?.id ?? "",
        },
      });
      const nativeExportResult = await callIOSBridge(
        "createDistributionZipStreamedToUri",
        {
          projectId: createdProject?.id ?? "",
          uri: exportPath,
          fileEntries: [{ id: assetFileId, mimeType: "application/json" }],
          instructionsJson: JSON.stringify(exportData),
          usePartFile: true,
          indexHtml: "<!doctype html><title>RouteVN Smoke</title>",
          mainJs: "console.log('RouteVN smoke export');",
        },
      );

      return {
        projectName,
        createdProjectId: createdProject?.id ?? "",
        beforeCount: Array.isArray(before) ? before.length : 0,
        afterCount: Array.isArray(after) ? after.length : 0,
        persisted:
          Array.isArray(after) &&
          after.some((entry) => entry?.id === createdProject?.id),
        assetFileId,
        exportedZipUri: nativeExportResult?.uri ?? exportPath,
        nativeZipStats: nativeExportResult?.stats ?? null,
      };
    },
  };
}

const apiService = createApiService({
  baseUrl: readIOSEnv("ROUTEVN_API_ENDPOINT", "https://api.example.invalid"),
});

const alertPreviewAudioFailure = (error) => {
  const copy = appService.getAppCopy();
  appService.showAlertWhenIdle({
    title: copy.errorTitle ?? "Error",
    message: withErrorDetails(
      copy.failedStartPreviewAudio ??
        "Could not start preview audio. Close and reopen the preview.",
      error,
      copy.errorDetailsLabel ?? "Details:",
    ),
  });
};

const graphicsService = await createGraphicsService({
  subject,
  audioAvailable: isAudioAvailable(),
  onGraphicsUnavailable: createGraphicsUnavailableNotifier({ appService }),
  audioOutput: isAudioAvailable() ? iosGraphicsAudioOutput : undefined,
  onAudioOutputError: alertPreviewAudioFailure,
  onRenderError: (error) => {
    console.error(error);
    errorReporter.capture(error, { operation: "graphics.render" });
  },
});
const dialogueQueueService = createPendingQueueService({ debounceMs: 2000 });

const componentDependencies = {
  windowMetricsClient,
  browserEventsClient,
  uiConfig,
  subject,
  graphicsService,
  appService,
  apiService,
  projectService,
  audioService,
};

const pageDependencies = {
  updaterService: updater,
  windowMetricsClient,
  browserEventsClient,
  uiConfig,
  subject,
  graphicsService,
  appService,
  apiService,
  projectService,
  dialogueQueueService,
};

const deps = {
  components: componentDependencies,
  pages: pageDependencies,
};

notifyIOSBackState();

export { deps };
