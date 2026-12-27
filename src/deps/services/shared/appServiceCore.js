import { createAppShellService } from "./appShellService.js";
import { createFileSelectionService } from "./fileSelectionService.js";
import { createProjectEntriesService } from "./projectEntriesService.js";
import { createRetainedEditHistoryService } from "./retainedEditHistoryService.js";
import { createTouchLayoutService } from "./touchLayoutService.js";
import { createUserConfigService } from "./userConfigService.js";
import { getLocalProjectPathFromPayload } from "../../../internal/localProjectRoute.js";
import { normalizeTheme } from "../../../internal/theme.js";
import { noopErrorTracker } from "../../clients/errorReporting.js";
import { createAssetStoreClient } from "../../clients/assetStoreClient.js";
import { createCreatorUploadClient } from "../../clients/creatorUploadClient.js";
import { createProjectTemplateDownloadService } from "./projectTemplateDownloadService.js";
import { createDeviceFactsClient } from "../../clients/deviceFacts.js";
import { createNewsClient } from "../../clients/newsClient.js";
import { createNewsService } from "./newsService.js";
import { getNewsPlatform } from "../../../internal/news.js";
import { isUpdateVersion } from "../../../internal/updateVersion.js";

export const createAppServiceCore = ({
  db,
  router,
  globalUI,
  filePicker,
  openUrl,
  appVersion,
  platform,
  distribution,
  updatesEnabled,
  updater,
  youtubeEmbedsSupported,
  audioService,
  projectService,
  subject,
  errorTracker = noopErrorTracker,
  platformAdapter = {},
  triggerTestCrash,
  windowMetricsClient,
  uiConfig,
  assetStoreClient,
  creatorUploadClient = createCreatorUploadClient(),
  newsClient,
}) => {
  const getCurrentProjectId = () => {
    return router.getPayload()?.p ?? "";
  };

  const getCurrentProjectPath = () => {
    return getLocalProjectPathFromPayload(router.getPayload());
  };

  const projectEntriesService = createProjectEntriesService({
    db,
    getCurrentProjectId,
    getCurrentProjectPath,
    projectService,
    platformAdapter,
  });

  const appShellService = createAppShellService({
    router,
    subject,
    globalUI,
    filePicker,
    openUrl,
    appVersion,
    platform,
    distribution,
    updatesEnabled,
    updater,
    youtubeEmbedsSupported,
    audioService,
    triggerTestCrash,
  });

  const fileSelectionService = createFileSelectionService({
    globalUI,
    filePicker,
    projectService,
    platformAdapter,
    getAppCopy: appShellService.getAppCopy,
  });

  const userConfigService = createUserConfigService({
    db,
    onChange: ({ key }) => {
      subject.dispatch("app.userConfig.changed", { key });
    },
    onLoadError: () => {
      const copy = appShellService.getAppCopy?.() ?? {};
      appShellService.showToast({
        title: copy.errorTitle ?? "Error",
        message:
          copy.failedLoadAppSettings ??
          "Failed to load app settings. Using defaults.",
        status: "error",
      });
    },
    onPersistError: () => {
      const copy = appShellService.getAppCopy?.() ?? {};
      appShellService.showToast({
        title: copy.errorTitle ?? "Error",
        message: copy.failedSaveAppSettings ?? "Failed to save app settings.",
        status: "error",
      });
    },
  });

  // A view or a download of an asset store pack names this device and the
  // app's active language. A pack's or template's page also asks for what it
  // shows in that language.
  const getUiLanguage = () => appShellService.getAppLocaleUsage().uiLanguage;
  const assetStore =
    assetStoreClient ??
    createAssetStoreClient({
      getDevice: createDeviceFactsClient({
        keyValueStore: db,
        platform,
        distribution,
        appVersion,
        getUiLanguage,
      }).get,
      getLanguage: getUiLanguage,
    });

  const projectTemplateDownloads = createProjectTemplateDownloadService({
    assetStore,
  });

  // News is chosen by the app's platform and version. A build without a release
  // version, such as a test build, gets the news meant for every version.
  const newsApp = {
    platform: getNewsPlatform({ platform, navigator: globalThis.navigator }),
    version: isUpdateVersion(appVersion)
      ? appVersion.replace(/^v/, "")
      : "0.0.0",
  };
  const newsService = createNewsService({
    db,
    newsClient: newsClient ?? createNewsClient({ getClient: () => newsApp }),
    subject,
    userConfig: userConfigService,
    getSource: () => ({ ...newsApp, language: getUiLanguage() ?? "en" }),
  });

  const touchLayoutService = createTouchLayoutService({
    windowMetricsClient,
    uiConfig,
  });

  const retainedEditHistoryService = createRetainedEditHistoryService({
    getProjectKey: () => `${getCurrentProjectId()}:${getCurrentProjectPath()}`,
    getProjectState: () => projectService.getRepositoryState(),
  });

  const getTheme = () => {
    return normalizeTheme(userConfigService.getUserConfig("appearance.theme"));
  };

  const applyTheme = (theme) => {
    const nextTheme = appShellService.applyTheme(theme);
    platformAdapter.applyTheme?.(nextTheme);
    return nextTheme;
  };

  return {
    ...projectEntriesService,
    ...fileSelectionService,
    ...appShellService,
    ...userConfigService,
    ...touchLayoutService,
    ...retainedEditHistoryService,
    ...newsService,

    async initUserConfig() {
      const userConfig = await userConfigService.initUserConfig();
      applyTheme(getTheme());
      return userConfig;
    },

    // Report an already-handled error; this never shows UI.
    reportError(error, context) {
      errorTracker.capture(error, context);
    },

    // Saves what the open page still holds in memory, at the moments the app
    // leaves the user's hands: sent to the background, where the system may end
    // it, or about to quit. Nothing can wait on a failure there, so it is
    // reported, not thrown.
    async saveBeforeSuspend(reason) {
      try {
        await appShellService.prepareNavigation({ reason });
      } catch (error) {
        console.error("[app] Failed to save before suspending", error);
        errorTracker.capture(error, { operation: "app.saveBeforeSuspend" });
      }
    },

    getTheme,
    applyTheme,

    // Where an upload code's build goes in RouteVN Publisher, and a signed
    // form to upload it with. Each call replaces the code's previous upload.
    prepareBuildUpload({ code, publicationTypes }) {
      return creatorUploadClient.prepareBuildUpload({ code, publicationTypes });
    },

    // Reports an uploaded build and waits for RouteVN's check of it: DONE or
    // REJECTED with its code, or undefined once `isCancelled()` is true.
    waitForBuildCheck({ code, storageKey, sizeBytes, sha256, isCancelled }) {
      return creatorUploadClient.waitForBuildCheck({
        code,
        storageKey,
        sizeBytes,
        sha256,
        isCancelled,
      });
    },

    // Free packs from the RouteVN asset store, newest first.
    listAssetStorePacks({ cursor, query, categories, assetTypes } = {}) {
      return assetStore.listAssetPacks({
        cursor,
        query,
        categories,
        assetTypes,
      });
    },

    // A creator's profile and one page of their free packs.
    getAssetStoreCreator({ creatorId, cursor, requestId } = {}) {
      return assetStore.getCreatorById({ creatorId, cursor, requestId });
    },

    // Counts one click of a link on a creator's page. The link opens whether
    // or not its click is counted, so a failure is not shown.
    async recordAssetStoreCreatorLinkClick({ creatorId, url }) {
      try {
        await assetStore.recordCreatorLinkClick({ creatorId, url });
      } catch {
        // The click stays uncounted.
      }
    },

    cancelAssetStoreCreator({ requestId }) {
      assetStore.cancelCreatorRequest({ requestId });
    },

    // One free pack, with its package's manifest and the URLs of its media
    // files. Each read counts one view of the pack.
    getAssetStorePack({ assetPackId } = {}) {
      return assetStore.getAssetPackById({ assetPackId });
    },

    // The signed URL of a pack's package ZIP, which an import reads. With
    // `countDownload`, set when an import starts, it counts one download of
    // the pack.
    getAssetStorePackDownload({ assetPackId, countDownload } = {}) {
      return assetStore.getAssetPackDownload({ assetPackId, countDownload });
    },

    // Project templates from the asset store that a new project can start
    // from, newest first, as cards: title, summary, cover, resolution,
    // languages and creator.
    listProjectTemplates({ cursor } = {}) {
      return assetStore.listProjectTemplates({ cursor });
    },

    // One project template, with its description and screenshots. Each read
    // counts one view of the template.
    getProjectTemplate({ templateId } = {}) {
      return assetStore.getProjectTemplateById({
        projectTemplateId: templateId,
      });
    },

    // A store template, downloaded and checked, that `createNewProject`
    // creates a project from: `{id, repository, files}`. It counts one
    // download of the template; `onProgress` follows the download.
    downloadProjectTemplate({ templateId, onProgress } = {}) {
      return projectTemplateDownloads.downloadProjectTemplate({
        templateId,
        onProgress,
      });
    },

    // What the Create Project form shows of a template file, a template's
    // package ZIP on this device, once its manifest is checked: `{title,
    // resolution}`.
    readProjectTemplateFileInfo({ file } = {}) {
      return projectTemplateDownloads.readProjectTemplateFileInfo({ file });
    },

    // A template file, read and checked, that `createNewProject` creates a
    // project from: `{repository, files}`. `onProgress` follows the reading.
    readProjectTemplateFile({ file, onProgress } = {}) {
      return projectTemplateDownloads.readProjectTemplateFile({
        file,
        onProgress,
      });
    },

    getFileDisplayPath(path) {
      return platformAdapter.getFileDisplayPath?.(path) ?? path;
    },

    setTheme(theme) {
      const nextTheme = normalizeTheme(theme);
      userConfigService.setUserConfig("appearance.theme", nextTheme);
      applyTheme(nextTheme);
      return nextTheme;
    },
  };
};
