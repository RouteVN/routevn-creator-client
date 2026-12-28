import { configureAudioRuntime } from "route-graphics";
import {
  isAudioAvailable,
  createSilentGraphicsAudioRuntime,
} from "./deps/clients/audioAvailability.js";
import { errorReporter } from "./deps/clients/tauri/errorReporting.js";
import { createGlobalUI } from "@rettangoli/ui";

import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";

// Infra - Tauri
import { createDb } from "./deps/clients/tauri/db";
import { createTauriFilePicker } from "./deps/clients/tauri/filePicker";
import { setupFileDropNavigationGuard } from "./deps/clients/tauri/fileDropNavigation";
import { setupBackspaceNavigationGuard } from "./deps/clients/backspaceNavigation.js";
import createUpdater from "./deps/clients/tauri/updater";
import { setupCloseListener } from "./deps/clients/tauri/windowClose";
import { createFullscreenEscapeClient } from "./deps/clients/tauri/fullscreenEscape.js";
import { triggerTestCrash } from "./deps/clients/tauri/testCrash.js";
import { createBrowserEventsClient } from "./deps/clients/browserEvents.js";
import { createGlobalUIClient } from "./deps/clients/globalUI.js";

// Services
import { createAppService } from "./deps/services/appService";
import { createAudioService } from "./deps/services/audioService";
import { createProjectService } from "./deps/services/projectService";
import { createPendingQueueService } from "./deps/services/pendingQueueService";
import { createApiService } from "./deps/services/apiService";

import Subject from "./deps/subject";
import Router from "./deps/clients/router";
import { createGraphicsService } from "./deps/services/graphicsService";
import { createGraphicsUnavailableNotifier } from "./deps/services/shared/graphicsUnavailableNotice.js";
import { deriveProjectFormatVersionFromAppVersion } from "./internal/projectCompatibility.js";
import { canEmbedYouTubeFrom } from "./internal/youtube.js";
import { registerPrimitives } from "./primitives/registerPrimitives";

registerPrimitives();
if (!isAudioAvailable())
  configureAudioRuntime(createSilentGraphicsAudioRuntime());
setupFileDropNavigationGuard();
setupBackspaceNavigationGuard();

const rawDistribution = import.meta.env?.VITE_ROUTEVN_DISTRIBUTION;
const distribution = rawDistribution === "steam" ? rawDistribution : "direct";
const updatesEnabled = distribution === "direct";

// Initialize app database
const appDb = createDb({ path: "sqlite:app.db" });
await appDb.init();

// Create instances needed for app service
const router = new Router();
const filePicker = createTauriFilePicker();
const globalUIElement = document.querySelector("rtgl-global-ui");
const globalUI = createGlobalUIClient({
  globalUI: createGlobalUI(globalUIElement),
});
const audioService = createAudioService();
const browserEventsClient = createBrowserEventsClient();
const fullscreenEscapeClient = createFullscreenEscapeClient();

// Get app version
const appVersion = await getVersion();
const creatorVersion = deriveProjectFormatVersionFromAppVersion(appVersion);

// Create updater
const updater = updatesEnabled
  ? createUpdater({
      globalUI,
      keyValueStore: appDb,
      getLocaleUsage: () => appService.getAppLocaleUsage(),
    })
  : undefined;

// Create subject for inter-component communication
const subject = new Subject();
router.subscribePopState(subject.dispatchCall("routePop"));

const projectMediaOrigin =
  (await invoke("get_project_media_server_origin").catch(() => undefined)) ??
  undefined;

// Create project service (manages repositories and project operations)
const projectService = createProjectService({
  router,
  db: appDb,
  filePicker,
  creatorVersion,
  projectMediaOrigin,
  errorTracker: errorReporter,
});

// Create app service
const appService = createAppService({
  db: appDb,
  router,
  globalUI,
  filePicker,
  openUrl,
  appVersion,
  platform: "tauri",
  distribution,
  updatesEnabled,
  updater,
  youtubeEmbedsSupported: canEmbedYouTubeFrom(window.location),
  audioService,
  projectService,
  subject,
  errorTracker: errorReporter,
  triggerTestCrash,
});
await appService.initUserConfig();

const apiService = createApiService();

const graphicsService = await createGraphicsService({
  subject,
  audioAvailable: isAudioAvailable(),
  onGraphicsUnavailable: createGraphicsUnavailableNotifier({ appService }),
  projectMediaOrigin,
  onRenderError: (error) => {
    console.error(error);
    errorReporter.capture(error, { operation: "graphics.render" });
  },
});

// Create dialogue queue service for debounced writes
const dialogueQueueService = createPendingQueueService({ debounceMs: 2000 });

setupCloseListener({ appService, globalUI });

const componentDependencies = {
  browserEventsClient,
  distribution,
  updatesEnabled,
  subject,
  graphicsService,
  appService,
  apiService,
  projectService,
  audioService,
};

const pageDependencies = {
  browserEventsClient,
  fullscreenEscapeClient,
  distribution,
  updatesEnabled,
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

export { deps };
