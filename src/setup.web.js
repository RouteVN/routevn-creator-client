import { configureAudioRuntime } from "route-graphics";
import {
  isAudioAvailable,
  createSilentGraphicsAudioRuntime,
} from "./deps/clients/audioAvailability.js";
import { createGlobalUI } from "@rettangoli/ui";

// Infra - Web
import { createDb } from "./deps/clients/web/db.js";
import { createWebFilePicker } from "./deps/clients/web/filePicker.js";
import { installVtBridge } from "./deps/clients/web/vtBridge.js";
import { resetWebAppStateForVisualTests } from "./deps/clients/web/vtAppStateReset.js";
import { setupSaveBeforeLeaving } from "./deps/clients/web/pageLeave.js";
import { setupBackspaceNavigationGuard } from "./deps/clients/backspaceNavigation.js";
import { createBrowserEventsClient } from "./deps/clients/browserEvents.js";
import { createGlobalUIClient } from "./deps/clients/globalUI.js";
import { createWebErrorReporter } from "./deps/clients/web/errorReporting.js";

// Services - Web
import { createAppService } from "./deps/services/web/appService.js";
import { createWebProjectServiceWithCollab } from "./deps/services/web/collabBootstrapService.js";
import { createPendingQueueService } from "./deps/services/pendingQueueService.js";
import { createApiService } from "./deps/services/apiService.js";

// Shared Services & Dependencies
import { createAudioService } from "./deps/services/audioService.js";
import Subject from "./deps/subject.js";
import Router from "./deps/clients/router.js";
import { createGraphicsService } from "./deps/services/graphicsService.js";
import { createGraphicsUnavailableNotifier } from "./deps/services/shared/graphicsUnavailableNotice.js";
import { deriveProjectFormatVersionFromAppVersion } from "./internal/projectCompatibility.js";
import { isVisualTestMode } from "./internal/visualTestMode.js";
import { canEmbedYouTubeFrom } from "./internal/youtube.js";
import { registerPrimitives } from "./primitives/registerPrimitives.js";
import tauriConfig from "../src-tauri/tauri.conf.json";

registerPrimitives();
setupBackspaceNavigationGuard();
if (!isAudioAvailable())
  configureAudioRuntime(createSilentGraphicsAudioRuntime());

await resetWebAppStateForVisualTests();

const uiVersions = {
  normal: {
    id: "normal",
    inputMode: "pointer",
    navigation: "sidebar",
  },
  touch: {
    id: "touch",
    inputMode: "touch",
    navigation: "bottom",
  },
};

const isTouchPrimaryDevice = () =>
  window.matchMedia("(pointer: coarse)").matches ||
  window.matchMedia("(hover: none)").matches;

const isTouchVisualTest =
  isVisualTestMode() &&
  new URLSearchParams(window.location.search).get("vt-input-mode") === "touch";
const activeUiVersion =
  isTouchVisualTest || isTouchPrimaryDevice() ? "touch" : "normal";
const uiConfig = uiVersions[activeUiVersion];
document.documentElement.dataset.rvnUiVersion = uiConfig.id;
document.documentElement.dataset.rvnInputMode = uiConfig.inputMode;

// Initialize app database using web adapter
const appDb = createDb({ path: "app" });
await appDb.init();

// Create instances needed for app service
const router = new Router();
const filePicker = createWebFilePicker();
const globalUIElement = document.querySelector("rtgl-global-ui");
const globalUI = createGlobalUIClient({
  globalUI: createGlobalUI(globalUIElement),
});
const audioService = createAudioService();
const browserEventsClient = createBrowserEventsClient();

const appVersion = tauriConfig.version;
const errorReporter = createWebErrorReporter({
  release: `routevn-creator@${appVersion}`,
});
const creatorVersion = deriveProjectFormatVersionFromAppVersion(appVersion);

const updater = {
  checkForUpdates: async () => null,
  startAutomaticChecks: () => {},
  getUpdateInfo: () => null,
  getDownloadProgress: () => 0,
  isUpdateAvailable: () => false,
};

// Create subject for inter-component communication
const subject = new Subject();
router.subscribePopState(subject.dispatchCall("routePop"));
installVtBridge({ subject, router });
const collabConfig = {
  endpointUrl: "ws://127.0.0.1:8787/sync",
  debugEnabled: false,
};

// Create project service (web version)
const projectService = await createWebProjectServiceWithCollab({
  router,
  filePicker,
  subject,
  db: appDb,
  collabConfig,
  creatorVersion,
});

// Create app service (web version)
const appService = createAppService({
  db: appDb,
  router,
  globalUI,
  filePicker,
  openUrl: (url) => window.open(url, "_blank"),
  appVersion,
  platform: "web",
  youtubeEmbedsSupported: canEmbedYouTubeFrom(window.location),
  audioService,
  projectService,
  subject,
  errorTracker: errorReporter,
});
await appService.initUserConfig();
setupSaveBeforeLeaving({ appService });

const apiService = createApiService();

// Initialize async resources first
const graphicsService = await createGraphicsService({
  subject,
  audioAvailable: isAudioAvailable(),
  onGraphicsUnavailable: createGraphicsUnavailableNotifier({ appService }),
  onRenderError: (error) => {
    console.error(error);
    errorReporter.capture(error, { operation: "graphics.render" });
  },
});

// Create dialogue queue service for debounced writes
const dialogueQueueService = createPendingQueueService({ debounceMs: 2000 });

const componentDependencies = {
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

export { deps };
