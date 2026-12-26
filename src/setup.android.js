import {
  isAudioAvailable,
  createSilentGraphicsAudioRuntime,
} from "./deps/clients/audioAvailability.js";
import { errorReporter } from "./deps/clients/android/errorReporting.js";
import { createGlobalUI } from "@rettangoli/ui";
import { configureAudioRuntime } from "route-graphics";

import { createDb } from "./deps/clients/android/db.js";
import { callAndroidBridge } from "./deps/clients/android/bridge.js";
import { createAndroidFilePicker } from "./deps/clients/android/filePicker.js";
import { createAndroidAudioRuntime } from "./deps/clients/android/audioRuntime.js";
import { createAndroidUpdater } from "./deps/clients/android/updater.js";
import AndroidRouter from "./deps/clients/android/router.js";
import { createBrowserEventsClient } from "./deps/clients/browserEvents.js";
import { createWindowMetricsClient } from "./deps/clients/windowMetrics.js";
import { createGlobalUIClient } from "./deps/clients/globalUI.js";

import { createAppService } from "./deps/services/android/appService.js";
import { createProjectService } from "./deps/services/android/projectService.js";
import { createPendingQueueService } from "./deps/services/pendingQueueService.js";
import { createApiService } from "./deps/services/apiService.js";

import { createAudioService } from "./deps/services/audioService.js";
import Subject from "./deps/subject.js";
import { createGraphicsService } from "./deps/services/graphicsService.js";
import { createGraphicsUnavailableNotifier } from "./deps/services/shared/graphicsUnavailableNotice.js";
import { deriveProjectFormatVersionFromAppVersion } from "./internal/projectCompatibility.js";
import { canEmbedYouTubeFrom } from "./internal/youtube.js";
import { registerPrimitives } from "./primitives/registerPrimitives.js";
import { installNativeBackOverlays } from "./primitives/nativeBackOverlays.js";
import { setAndroidDebugBuild } from "./internal/navigationTiming.js";
import tauriConfig from "../src-tauri/tauri.conf.json";
import {
  createClientUpdates,
  readClientUpdateContext,
} from "./deps/clients/clientUpdates.js";
import { createMobileUpdateRequest } from "./deps/clients/mobileUpdateRequest.js";
import { saveWhenAppGoesInactive } from "./deps/clients/mobileLifecycle.js";
import { createNativeBackHandler } from "./deps/clients/nativeBack.js";

registerPrimitives();
// Before any dialog opens, so Back knows which one is on top.
const nativeBackOverlays = installNativeBackOverlays();

const androidAudioRuntime = createAndroidAudioRuntime();
configureAudioRuntime(
  isAudioAvailable()
    ? androidAudioRuntime.graphicsRuntime
    : createSilentGraphicsAudioRuntime(),
);

let isAndroidDebugBuild = false;
try {
  isAndroidDebugBuild = await callAndroidBridge("isDebugBuild");
} catch {
  // The bridge is absent in browser-only smoke checks.
}
setAndroidDebugBuild(isAndroidDebugBuild);

const uiConfig = {
  id: "touch",
  inputMode: "touch",
  navigation: "bottom",
};
document.documentElement.dataset.rvnUiVersion = uiConfig.id;
document.documentElement.dataset.rvnInputMode = uiConfig.inputMode;

const readAndroidEnv = (key, fallback) => {
  const value = window.env?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
};

const appDb = createDb({ path: "app.db" });
await appDb.init();

const filePicker = createAndroidFilePicker({
  getRouteStack: () => router.stack,
});
// Android may have ended the previous page while a picker was in front. Start
// on the page the picker was opened from, so that page can carry on.
const interruptedPick = await filePicker.takeInterruptedPick();
const router = new AndroidRouter({
  initialPath: "/projects",
  restoredStack: interruptedPick?.routeStack,
});
const globalUIElement = document.querySelector("rtgl-global-ui");
const globalUI = createGlobalUIClient({
  globalUI: createGlobalUI(globalUIElement),
});
const audioService = createAudioService({
  createAudioContext: androidAudioRuntime.createAudioContext,
  createPreviewStream: androidAudioRuntime.createPreviewStream,
});
const browserEventsClient = createBrowserEventsClient();
const windowMetricsClient = createWindowMetricsClient({
  loadMetrics: () => callAndroidBridge("getWindowMetrics"),
});

const updateContext = await readClientUpdateContext(
  callAndroidBridge,
  "android",
);
const appVersion = updateContext?.currentVersion ?? tauriConfig.version;
const creatorVersion = deriveProjectFormatVersionFromAppVersion(appVersion);

const updater = createAndroidUpdater({
  globalUI,
  keyValueStore: appDb,
  distribution: updateContext?.distribution,
  metadataClient: updateContext
    ? createClientUpdates({
        context: updateContext,
        keyValueStore: appDb,
        getLocaleUsage: () => appService.getAppLocaleUsage(),
        request: createMobileUpdateRequest({
          debug: isAndroidDebugBuild,
          override: readAndroidEnv("ROUTEVN_UPDATE_API_URL", undefined),
        }),
      })
    : undefined,
  getCopy: () => appService.getAppCopy(),
  openUrl: (url) => appService.openUrl(url),
});

const subject = new Subject();

const notifyAndroidBackState = () => {
  void callAndroidBridge("updateBackState", {
    canGoBack: router.canGoBack(),
  }).catch(() => {
    // The bridge is absent in browser-only smoke checks.
  });
};

router.setOnStackChange(notifyAndroidBackState);

const projectService = createProjectService({
  router,
  filePicker,
  db: appDb,
  creatorVersion,
  errorTracker: errorReporter,
});

const openUrl = async (url) => {
  try {
    await callAndroidBridge("openExternalUrl", { url });
    return;
  } catch {
    window.open(url, "_blank");
  }
};

const appService = createAppService({
  db: appDb,
  router,
  globalUI,
  filePicker,
  interruptedPick,
  openUrl,
  appVersion,
  platform: "android",
  distribution: updateContext?.distribution,
  updatesEnabled: Boolean(updater),
  updater,
  youtubeEmbedsSupported: canEmbedYouTubeFrom(window.location),
  audioService,
  projectService,
  subject,
  windowMetricsClient,
  uiConfig,
  triggerTestCrash: (kind) => callAndroidBridge("triggerTestCrash", { kind }),
  errorTracker: errorReporter,
});
window.routeVNNativeBack = createNativeBackHandler({
  subject,
  appService,
  overlays: nativeBackOverlays,
  notifyBackState: notifyAndroidBackState,
  openProjectsFromProject: true,
  platformName: "Android",
});
saveWhenAppGoesInactive({ runtime: androidAudioRuntime, appService });
await appService.initUserConfig();
// Startup lands directly on Projects without waiting for native backup status;
// the footer backup card is the entry point for backup setup.
void appService.initializeBackup();

const apiService = createApiService({
  baseUrl: readAndroidEnv(
    "ROUTEVN_API_ENDPOINT",
    "https://api.example.invalid",
  ),
});

const graphicsService = await createGraphicsService({
  subject,
  audioAvailable: isAudioAvailable(),
  onGraphicsUnavailable: createGraphicsUnavailableNotifier({ appService }),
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
  windowMetricsClient,
  browserEventsClient,
  uiConfig,
  subject,
  graphicsService,
  appService,
  apiService,
  projectService,
  updaterService: updater,
  dialogueQueueService,
};

const deps = {
  components: componentDependencies,
  pages: pageDependencies,
};

const installAndroidDebugHooks = () => {
  if (!isAndroidDebugBuild) {
    return;
  }

  window.__RVN_DEBUG_APP__ = {
    listProjects: () => appService.loadAllProjects(),
    async openProject(projectId) {
      const projects = await appService.loadAllProjects();
      const project = projects.find((entry) => entry?.id === projectId);
      if (project) {
        appService.setCurrentProjectEntry(project);
      }
      await projectService.ensureProjectCompatibleById(projectId);
      appService.navigate("/project", { p: projectId });
    },
    navigate: (path, payload) => {
      appService.navigate(path, payload);
    },
    getPayload: () => appService.getPayload(),
  };
};

installAndroidDebugHooks();
notifyAndroidBackState();
void callAndroidBridge("markSplashReady").catch(() => {});

export { deps };
