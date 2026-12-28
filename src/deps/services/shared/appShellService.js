import { loadFont } from "./fontLoader.js";
import {
  createNavigationTiming,
  markNavigationTiming,
} from "../../../internal/navigationTiming.js";
import {
  APP_THEME_CLASS_NAMES,
  getThemeClassName,
  isDarkTheme,
  normalizeTheme,
} from "../../../internal/theme.js";
import { getDeviceLanguages } from "../../clients/deviceLanguages.js";
import { getTextDirection } from "../../../internal/textDirection.js";

const createNoopUpdater = () => ({
  checkForUpdates: async () => null,
  startAutomaticChecks: () => {},
  getUpdateInfo: () => null,
  getDownloadProgress: () => 0,
  isUpdateAvailable: () => false,
});

const applyThemeToDocument = (
  theme,
  root = typeof document === "undefined" ? undefined : document,
) => {
  const resolvedTheme = normalizeTheme(theme);
  const body = root?.body;
  const documentElement = root?.documentElement;

  [body, documentElement].forEach((element) => {
    if (!element?.classList) {
      return;
    }

    element.classList.toggle("dark", isDarkTheme(resolvedTheme));
    APP_THEME_CLASS_NAMES.forEach((className) => {
      element.classList.toggle(
        className,
        className === getThemeClassName(resolvedTheme),
      );
    });

    if (element.dataset) {
      element.dataset.rvnTheme = resolvedTheme;
    }
  });

  return resolvedTheme;
};

// Screen readers, hyphenation and spellcheck read the document language.
const applyLanguageToDocument = (
  language,
  root = typeof document === "undefined" ? undefined : document,
) => {
  if (root?.documentElement) {
    root.documentElement.lang = language;
    // Rettangoli UI lays out right to left under dir="rtl". The Rettangoli
    // runtime sets it too, but only from FE 2.2.
    root.documentElement.dir = getTextDirection(language);
  }
};

const getActiveElement = (root = document) => {
  let active = root.activeElement;
  while (active && active.shadowRoot && active.shadowRoot.activeElement) {
    active = active.shadowRoot.activeElement;
  }
  return active;
};

const isInputFocused = (root = document) => {
  let active = getActiveElement(root);
  if (active) {
    const tagName = active.tagName;
    if (!["BODY", "DIALOG"].includes(tagName)) {
      return true;
    }
  }
  return false;
};

const hideVirtualKeyboard = (root = document) => {
  const resolvedWindow =
    root?.defaultView || (typeof window === "undefined" ? undefined : window);
  resolvedWindow?.navigator?.virtualKeyboard?.hide?.();
};

// A wait before leaving a page shorter than this shows no message, so a quick
// save does not flash one.
const SHOW_SAVING_NOTICE_AFTER_MS = 300;

export const createAppShellService = ({
  router,
  subject,
  globalUI,
  filePicker,
  openUrl: openExternalUrl,
  appVersion,
  platform,
  distribution = "direct",
  updatesEnabled = false,
  updater,
  youtubeEmbedsSupported = false,
  audioService,
  triggerTestCrash,
}) => {
  const resolvedUpdater = {
    ...createNoopUpdater(),
    ...updater,
  };
  let appCopyProvider = () => ({});
  let appLocaleUsageProvider = () => ({});
  // Each handler with its check for unsaved changes, if it has one.
  const beforeNavigationHandlers = new Map();

  const getAppCopy = () => {
    try {
      return appCopyProvider?.() ?? {};
    } catch {
      return {};
    }
  };

  // The active app locale and whether it was user-selected, read through a
  // provider because the locale service exists only after page mount.
  const getAppLocaleUsage = () => {
    try {
      return appLocaleUsageProvider?.() ?? {};
    } catch {
      return {};
    }
  };

  const getCurrentProjectId = () => {
    return router.getPayload()?.p ?? "";
  };

  // Leaving a page waits for the saves it still owes. A wait that is long
  // enough to notice says so, instead of leaving the page looking frozen. Only
  // a move to another page has a destination: the app going to the background
  // or quitting also waits, but nobody is looking at the screen then.
  const prepareNavigation = async (payload = {}) => {
    let notice;
    const timer =
      payload.path === undefined
        ? undefined
        : setTimeout(() => {
            const copy = getAppCopy();
            notice = globalUI?.showProgressDialog?.({
              title: copy.savingChangesTitle ?? "Saving your changes…",
              message:
                copy.savingChangesMessage ??
                "Please wait while your changes are saved.",
              progress: {},
            });
          }, SHOW_SAVING_NOTICE_AFTER_MS);

    try {
      for (const handler of beforeNavigationHandlers.keys()) {
        await handler(payload);
      }
    } finally {
      clearTimeout(timer);
      notice?.close();
    }
  };

  const navigate = (path, payload, options = {}) => {
    const timing =
      options.timing ??
      createNavigationTiming({
        platform,
        source: "appService.navigate",
        path,
        payload,
      });
    const historyMode = options.historyMode;
    const historyState = options.historyState;
    markNavigationTiming(timing, "appService.navigate.dispatch");
    subject.dispatch("redirect", {
      path,
      payload,
      timing,
      historyMode,
      historyState,
    });
  };

  return {
    setAppCopyProvider(provider) {
      appCopyProvider =
        typeof provider === "function" ? provider : () => provider ?? {};
    },

    getAppCopy,

    setAppLocaleUsageProvider(provider) {
      appLocaleUsageProvider =
        typeof provider === "function" ? provider : () => provider ?? {};
    },

    getAppLocaleUsage,

    getDeviceLanguages,

    // `hasUnsavedChanges` says, at once, whether the handler still has
    // something to save.
    registerBeforeNavigation(handler, { hasUnsavedChanges } = {}) {
      beforeNavigationHandlers.set(handler, hasUnsavedChanges);
      return () => {
        beforeNavigationHandlers.delete(handler);
      };
    },

    prepareNavigation,

    hasUnsavedChanges() {
      return [...beforeNavigationHandlers.values()].some((check) =>
        Boolean(check?.()),
      );
    },

    navigate,

    // Leaves the open project for the Projects list in place of its route
    // entry. Projects then keeps its own entry below the next project it
    // opens, so going back from that project returns to the list.
    backToProjects() {
      navigate("/projects", undefined, {
        historyMode: "replace",
        historyState: { preserveProjectsEntryOnProjectOpen: true },
      });
    },

    redirect(path, payload, options) {
      router.redirect(path, payload, options);
    },

    replace(path, payload, options) {
      router.replace(path, payload, options);
    },

    getPath() {
      return router.getPathName();
    },

    getPayload() {
      return router.getPayload();
    },

    getHistoryState() {
      return router.getHistoryState?.() ?? {};
    },

    getCurrentProjectId() {
      return getCurrentProjectId();
    },

    setPayload(payload, options) {
      router.setPayload(payload, options);
    },

    async back() {
      const target = router.getBackTarget?.();
      if (target) {
        await prepareNavigation(target);
      }
      const didGoBack = router.back();
      if (didGoBack === true) {
        subject.dispatch("app.route.request", {
          path: router.getPathName(),
          payload: router.getPayload(),
          historyState: router.getHistoryState?.() ?? {},
          navigationPrepared: true,
          shouldUpdateHistory: false,
        });
      }
      return didGoBack;
    },

    restoreAfterFailedHistoryPop() {
      router.restoreAfterFailedPop?.();
    },

    acceptCurrentHistoryEntry() {
      router.acceptCurrentHistoryEntry?.();
    },

    canGoBack() {
      return router.canGoBack?.() ?? true;
    },

    async openUrl(url) {
      try {
        await openExternalUrl(url);
      } catch {
        const copy = getAppCopy();
        globalUI.showToast({
          title: copy.errorTitle ?? "Error",
          message: copy.failedOpenLink ?? "Failed to open link.",
          status: "error",
        });
      }
    },

    showDialog(options) {
      return globalUI.showConfirm(options);
    },

    showAlert(options) {
      return globalUI.showAlert(options);
    },

    // Shows app UI that nothing the user did asked for, once no global dialog
    // is open. showUI runs only then.
    runWhenIdle(showUI) {
      return globalUI.runWhenIdle(showUI);
    },

    // An alert for a failure raised in the background. Showing an alert closes
    // any open global dialog, so wait until none is open.
    showAlertWhenIdle(options) {
      return globalUI.runWhenIdle(() => globalUI.showAlert(options));
    },

    // A question raised in the background, shown once no global dialog is
    // open. getOptions runs only then, so the question reflects that moment;
    // it returns nothing when there is no longer anything to ask.
    showDialogWhenIdle(getOptions) {
      return globalUI.runWhenIdle(() => {
        const options = getOptions();
        return options ? globalUI.showConfirm(options) : false;
      });
    },

    showToast(options) {
      return globalUI.showToast(options);
    },

    showFormDialog(options) {
      return globalUI.showFormDialog(options);
    },

    showComponentDialog(options) {
      return globalUI.showComponentDialog(options);
    },

    closeAll() {
      return globalUI.closeAll();
    },

    showDropdownMenu(options) {
      return globalUI.showDropdownMenu(options);
    },

    openFolderPicker(options) {
      return filePicker.openFolderPicker(options);
    },

    openFilePicker(options) {
      return filePicker.openFilePicker(options);
    },

    saveFilePicker(...args) {
      return filePicker.saveFilePicker(...args);
    },

    writeFile(...args) {
      return filePicker.writeFile(...args);
    },

    isInputFocused,

    blurActiveElement(root = document) {
      const active = getActiveElement(root);
      if (active?.blur) {
        active.blur();
      }
      hideVirtualKeyboard(root);
    },

    applyTheme(theme) {
      return applyThemeToDocument(theme);
    },

    // `language` is a BCP 47 tag, such as an app locale id.
    setDocumentLanguage(language) {
      applyLanguageToDocument(language);
    },

    // "rtl" when the app language is written right to left, otherwise "ltr".
    getDocumentDirection() {
      return document.documentElement.dir === "rtl" ? "rtl" : "ltr";
    },

    // Rettangoli UI forms use these as their default validation messages; a
    // field's own message still takes precedence. window.rtgl comes from the
    // Rettangoli UI script, which loads before the app.
    setFormValidationMessages(messages) {
      globalThis.rtgl?.setFormMessages(messages);
    },

    // Rettangoli UI components and primitives show these where the app passes
    // no text of its own, such as a select's placeholder, and redraw when they
    // change.
    setUiMessages(messages) {
      globalThis.rtgl?.setUiMessages(messages);
    },

    getAppVersion() {
      return appVersion;
    },

    getPlatform() {
      return platform;
    },

    getDistribution() {
      return distribution;
    },

    // Asks the native app to crash on purpose for a test crash project. Resolves
    // false where the platform cannot, including an app shell older than this
    // bundle, so the caller carries on normally.
    async triggerTestCrash(kind) {
      try {
        return Boolean(await triggerTestCrash?.(kind));
      } catch {
        return false;
      }
    },

    areUpdatesEnabled() {
      return Boolean(updatesEnabled);
    },

    // Whether YouTube's player can play inside the app on this platform.
    canEmbedYouTube() {
      return youtubeEmbedsSupported;
    },

    checkForUpdates(silent, options = {}) {
      return resolvedUpdater.checkForUpdates(silent, {
        ...options,
        copy: options.copy ?? getAppCopy(),
      });
    },

    startAutomaticUpdateChecks(options = {}) {
      return resolvedUpdater.startAutomaticChecks({
        ...options,
        getCopy: options.getCopy ?? getAppCopy,
      });
    },

    getUpdateInfo() {
      return resolvedUpdater.getUpdateInfo();
    },

    getUpdateDownloadProgress() {
      return resolvedUpdater.getDownloadProgress();
    },

    isUpdateAvailable() {
      return resolvedUpdater.isUpdateAvailable();
    },

    getAudioService() {
      return audioService;
    },

    async loadFont(fontName, fontUrl, options) {
      return loadFont(fontName, fontUrl, options);
    },
  };
};
