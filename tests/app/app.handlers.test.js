import { JSDOM } from "jsdom";
import { NEVER } from "rxjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import Subject from "../../src/deps/subject.js";
import {
  createRouteTransitionRunner,
  handleBeforeMount,
  handleHelpFloatingButtonClick,
  handleMobileTabLostPointerCapture,
  handleMobileTabPointerCancel,
  handleMobileTabPointerDown,
  handleMobileTabPointerUp,
  handleSceneEditorKeyboardStateChange,
  handleWindowPop,
  maybePromptLinuxAppImageDesktopIntegration,
} from "../../src/pages/app/app.handlers.js";
import {
  createInitialState as createAppState,
  selectCurrentPageTutorialVideo,
  selectCurrentRoutePattern,
  selectIsTouchMode,
  setCurrentRoute,
  setUiConfig,
} from "../../src/pages/app/app.store.js";
import { EN_I18N, FR_I18N, PT_I18N } from "../support/i18n.js";

describe("app help button", () => {
  const openedDocsUrl = async (uiConfig) => {
    const state = createAppState();
    setUiConfig({ state }, { uiConfig });
    setCurrentRoute({ state }, { route: "/project/tutorials" });
    const deps = {
      appService: {
        getDocumentDirection: () => "ltr",
        openUrl: vi.fn(),
        showDropdownMenu: vi.fn(async () => ({ item: { key: "docs" } })),
      },
      store: {
        selectCurrentRoutePattern: () => selectCurrentRoutePattern({ state }),
        selectIsTouchMode: () => selectIsTouchMode({ state }),
        selectCurrentPageTutorialVideo: () =>
          selectCurrentPageTutorialVideo({ state }),
      },
    };
    await handleHelpFloatingButtonClick(deps, {
      _event: {
        currentTarget: {
          getBoundingClientRect: () => ({ right: 0, top: 0 }),
        },
      },
    });
    return deps.appService.openUrl.mock.calls[0][0];
  };

  it("opens the mobile video tutorials from Tutorials in touch mode", async () => {
    expect(await openedDocsUrl({ id: "normal", inputMode: "pointer" })).toBe(
      "https://routevn.com/en/creator/docs/video-tutorials/",
    );
    expect(await openedDocsUrl({ id: "touch", inputMode: "touch" })).toBe(
      "https://routevn.com/en/creator/docs/video-tutorials-mobile/",
    );
  });
});

describe("app mobile tab press feedback", () => {
  const createDeps = () => {
    let pressedMobileTabId;

    return {
      appService: {
        recordInteractionTiming: vi.fn(),
      },
      render: vi.fn(),
      store: {
        clearPressedMobileTabId: vi.fn(() => {
          pressedMobileTabId = undefined;
        }),
        selectPressedMobileTabId: vi.fn(() => pressedMobileTabId),
        setPressedMobileTabId: vi.fn(({ tabId }) => {
          pressedMobileTabId = tabId;
        }),
      },
    };
  };

  const createPointerEvent = () => ({
    currentTarget: {
      dataset: { tabId: "release" },
      releasePointerCapture: vi.fn(),
      setPointerCapture: vi.fn(),
    },
    pointerId: 7,
    timeStamp: 10,
  });

  it("shows feedback on pointer down and clears it on pointer up", () => {
    const deps = createDeps();
    const event = createPointerEvent();

    handleMobileTabPointerDown(deps, { _event: event });

    expect(event.currentTarget.setPointerCapture).toHaveBeenCalledWith(7);
    expect(deps.store.setPressedMobileTabId).toHaveBeenCalledWith({
      tabId: "release",
    });
    expect(deps.render).toHaveBeenCalledTimes(1);

    handleMobileTabPointerUp(deps, { _event: event });

    expect(event.currentTarget.releasePointerCapture).toHaveBeenCalledWith(7);
    expect(deps.store.clearPressedMobileTabId).toHaveBeenCalledOnce();
    expect(deps.render).toHaveBeenCalledTimes(2);
  });

  it("clears feedback when the pointer is cancelled or capture is lost", () => {
    const deps = createDeps();
    const event = createPointerEvent();

    handleMobileTabPointerDown(deps, { _event: event });
    handleMobileTabPointerCancel(deps, { _event: event });

    expect(deps.store.clearPressedMobileTabId).toHaveBeenCalledOnce();
    expect(deps.render).toHaveBeenCalledTimes(2);

    handleMobileTabPointerDown(deps, { _event: event });
    handleMobileTabLostPointerCapture(deps);

    expect(deps.store.clearPressedMobileTabId).toHaveBeenCalledTimes(2);
    expect(deps.render).toHaveBeenCalledTimes(4);
  });
});

describe("app Scene Editor keyboard state", () => {
  it("updates the app shell when the Scene Editor keyboard changes", () => {
    const deps = {
      store: {
        setSceneEditorKeyboardVisible: vi.fn(),
      },
      render: vi.fn(),
    };

    handleSceneEditorKeyboardStateChange(deps, {
      _event: {
        detail: {
          isVisible: true,
        },
      },
    });

    expect(deps.store.setSceneEditorKeyboardVisible).toHaveBeenCalledWith({
      isVisible: true,
    });
    expect(deps.render).toHaveBeenCalledOnce();
  });
});

describe("app route transitions", () => {
  // A project route with the project `ensuredProjectId` already open, on
  // `platform`. `ensureRepository` opens the route's project unless it fails
  // with `openError`.
  const createProjectRouteDeps = ({
    platform,
    ensuredProjectId,
    openError,
  } = {}) => {
    let openProjectId = ensuredProjectId;
    return {
      appService: {
        prepareNavigation: vi.fn(async () => {}),
        getCurrentProjectId: vi.fn(() => "project-1"),
        refreshCurrentProjectEntry: vi.fn(async () => {}),
        getPlatform: vi.fn(() => platform),
        redirect: vi.fn(),
        showAlert: vi.fn(),
        reportError: vi.fn(),
      },
      projectService: {
        getEnsuredProjectId: vi.fn(() => openProjectId),
        ensureRepository: vi.fn(async () => {
          if (openError) throw openError;
          openProjectId = "project-1";
        }),
        releaseProjectRuntime: vi.fn(async () => {
          openProjectId = undefined;
        }),
      },
      store: {
        setCurrentRoute: vi.fn(),
        closeMobileSheet: vi.fn(),
        setRepositoryLoading: vi.fn(),
        setRepositoryLoadingPhase: vi.fn(),
        setRepositoryLoadingProgress: vi.fn(),
      },
      render: vi.fn(),
      i18n: EN_I18N,
    };
  };

  it("keeps the open project on iOS Config, where packs import into it", async () => {
    const deps = createProjectRouteDeps({
      platform: "ios",
      ensuredProjectId: "project-1",
    });

    await createRouteTransitionRunner(deps)({
      path: "/project/config",
      payload: { p: "project-1" },
    });

    // The open project is neither closed nor shown as loading again.
    expect(deps.projectService.releaseProjectRuntime).not.toHaveBeenCalled();
    expect(deps.store.setRepositoryLoading.mock.calls).toEqual([
      [{ isLoading: false }],
      [{ isLoading: false }],
    ]);
    expect(deps.projectService.getEnsuredProjectId()).toBe("project-1");
    expect(deps.appService.redirect).not.toHaveBeenCalled();
  });

  it("opens the project on iOS Config when it is not open yet", async () => {
    const deps = createProjectRouteDeps({ platform: "ios" });
    const onOpenProjectChange = vi.fn();

    await createRouteTransitionRunner(deps, { onOpenProjectChange })({
      path: "/project/config",
      payload: { p: "project-1" },
    });

    expect(deps.projectService.ensureRepository).toHaveBeenCalledOnce();
    expect(deps.projectService.getEnsuredProjectId()).toBe("project-1");
    expect(onOpenProjectChange.mock.calls).toEqual([["project-1"]]);
    expect(deps.appService.redirect).not.toHaveBeenCalled();
  });

  it("keeps iOS Config open when the selected folder does not hold its project", async () => {
    const deps = createProjectRouteDeps({
      platform: "ios",
      openError: new Error(
        "Project folder is unavailable. Reconnect its folder in setup.",
      ),
    });
    const onOpenProjectChange = vi.fn();

    await createRouteTransitionRunner(deps, { onOpenProjectChange })({
      path: "/project/config",
      payload: { p: "project-1" },
    });

    expect(deps.projectService.ensureRepository).toHaveBeenCalledOnce();
    expect(deps.store.setCurrentRoute).toHaveBeenLastCalledWith({
      route: "/project/config",
      payload: { p: "project-1" },
    });
    expect(deps.store.setRepositoryLoading).toHaveBeenLastCalledWith({
      isLoading: false,
    });
    expect(onOpenProjectChange.mock.calls).toEqual([[undefined]]);
    expect(deps.appService.redirect).not.toHaveBeenCalled();
    expect(deps.appService.showAlert).not.toHaveBeenCalled();
    expect(deps.appService.reportError).not.toHaveBeenCalled();
  });

  it.each(["web", "tauri", "android"])(
    "returns to Projects when Config cannot open its project on %s",
    async (platform) => {
      const deps = createProjectRouteDeps({
        platform,
        openError: new Error("Project open failed"),
      });

      await createRouteTransitionRunner(deps)({
        path: "/project/config",
        payload: { p: "project-1" },
      });

      expect(deps.appService.showAlert).toHaveBeenCalledOnce();
      expect(deps.appService.redirect).toHaveBeenCalledWith("/projects");
      expect(deps.store.setCurrentRoute).toHaveBeenLastCalledWith({
        route: "/projects",
        payload: {},
      });
    },
  );

  it("still returns to Projects when another iOS project page cannot open its project", async () => {
    const deps = createProjectRouteDeps({
      platform: "ios",
      openError: new Error("Project open failed"),
    });

    await createRouteTransitionRunner(deps)({
      path: "/project/images",
      payload: { p: "project-1" },
    });

    expect(deps.appService.showAlert).toHaveBeenCalledOnce();
    expect(deps.appService.redirect).toHaveBeenCalledWith("/projects");
  });

  // Mounts the app, which opens the route it starts at. `onRender` runs where
  // the page of that route mounts, and `navigate` right after the app mounts.
  const startApp = async ({ discardInterruptedPick, onRender, navigate }) => {
    const dom = new JSDOM("<!doctype html><body></body>");
    vi.stubGlobal("window", dom.window);
    vi.stubGlobal("document", dom.window.document);
    vi.stubGlobal("Element", dom.window.Element);
    const deps = createProjectRouteDeps({
      platform: "android",
      ensuredProjectId: "project-1",
    });
    Object.assign(deps.appService, {
      getPath: vi.fn(() => "/project/images"),
      getPayload: vi.fn(() => ({ p: "project-1" })),
      getUserConfig: vi.fn(() => undefined),
      setAppCopyProvider: vi.fn(),
      startNews: vi.fn(),
      showAlertWhenIdle: vi.fn(),
      discardInterruptedPick,
    });
    Object.assign(deps.store, {
      setPlatform: vi.fn(),
      setUiConfig: vi.fn(),
      setHelpButtonVisible: vi.fn(),
    });
    deps.projectService.subscribeSkippedDrafts = vi.fn(() => () => {});
    deps.locale = { subscribe: vi.fn(() => () => {}) };
    deps.uiConfig = {};
    deps.subject = new Subject();
    deps.render.mockImplementation(() => onRender?.());
    const cleanup = handleBeforeMount(deps);
    navigate?.(deps);
    await new Promise((resolve) => setTimeout(resolve, 0));
    cleanup();
    dom.window.close();
    return deps;
  };

  it("asks the user to choose again when no page carried on with an interrupted pick", async () => {
    const steps = [];
    const { appService } = await startApp({
      onRender: () => steps.push("render"),
      discardInterruptedPick: vi.fn(async () => {
        steps.push("discard");
        return true;
      }),
    });

    // The page has had its chance to take the pick first.
    expect(steps[0]).toBe("render");
    expect(steps.filter((step) => step === "discard")).toHaveLength(1);
    expect(steps.at(-1)).toBe("discard");
    expect(appService.showAlertWhenIdle.mock.calls).toEqual([
      [{ message: EN_I18N.appPage.pickInterrupted }],
    ]);
  });

  it("leaves an interrupted pick alone until the newest navigation settles", async () => {
    let finishNewest;
    const discardInterruptedPick = vi.fn(async () => true);
    const { appService } = await startApp({
      discardInterruptedPick,
      navigate: (deps) => {
        deps.appService.prepareNavigation.mockImplementation(
          () => new Promise((resolve) => (finishNewest = resolve)),
        );
        deps.subject.dispatch("app.route.request", {
          path: "/project/images",
          payload: { p: "project-1" },
        });
      },
    });

    expect(discardInterruptedPick).not.toHaveBeenCalled();
    finishNewest();
    await vi.waitFor(() =>
      expect(appService.showAlertWhenIdle).toHaveBeenCalledOnce(),
    );
  });

  it.each([
    ["the page took the pick or it was cancelled", vi.fn(async () => false)],
    ["the platform has no interrupted picks", undefined],
  ])("says nothing about a lost pick when %s", async (_label, discard) => {
    const { appService } = await startApp({ discardInterruptedPick: discard });

    expect(appService.showAlertWhenIdle).not.toHaveBeenCalled();
  });

  it("mounts fullscreen Escape protection with localized feedback and cleanup", () => {
    const dom = new JSDOM("<!doctype html><body></body>");
    vi.stubGlobal("window", dom.window);
    vi.stubGlobal("document", dom.window.document);
    vi.stubGlobal("Element", dom.window.Element);
    const appService = {
      getPath: vi.fn(() => "/projects"),
      getPayload: vi.fn(() => ({})),
      getUserConfig: vi.fn(() => undefined),
      getPlatform: vi.fn(() => "tauri"),
      setAppCopyProvider: vi.fn(),
      startNews: vi.fn(),
      setDiscordPresenceDetails: vi.fn(async () => {}),
      showToast: vi.fn(),
    };
    let callbacks;
    const unsubscribe = vi.fn();
    const deps = {
      appService,
      locale: { subscribe: vi.fn(() => () => {}) },
      fullscreenEscapeClient: {
        subscribe: vi.fn((value) => {
          callbacks = value;
          return unsubscribe;
        }),
      },
      i18n: {
        appPage: {
          pressEscapeAgainFullscreen: "Escape confirmation",
          failedExitFullscreen: "Fullscreen request failed",
        },
      },
      store: {
        setPlatform: vi.fn(),
        setUiConfig: vi.fn(),
        setHelpButtonVisible: vi.fn(),
      },
      subject: { dispatch: vi.fn(), pipe: vi.fn(() => NEVER) },
      uiConfig: {},
    };
    const cleanup = handleBeforeMount(deps);
    callbacks.onArmed();
    expect(appService.showToast).toHaveBeenLastCalledWith({
      message: "Escape confirmation",
    });
    deps.i18n.appPage.pressEscapeAgainFullscreen =
      "Updated locale confirmation";
    callbacks.onArmed();
    expect(appService.showToast).toHaveBeenLastCalledWith({
      message: "Updated locale confirmation",
    });
    callbacks.onError();
    expect(appService.showToast).toHaveBeenLastCalledWith({
      message: "Fullscreen request failed",
      status: "error",
    });
    cleanup();
    expect(unsubscribe).toHaveBeenCalledOnce();
    dom.window.close();
  });

  it("applies the saved app language when the app mounts on any page", async () => {
    const dom = new JSDOM("<!doctype html><body></body>");
    vi.stubGlobal("window", dom.window);
    vi.stubGlobal("document", dom.window.document);
    vi.stubGlobal("Element", dom.window.Element);
    const appService = {
      getPath: vi.fn(() => "/project/scenes"),
      getPayload: vi.fn(() => ({ p: "project-1" })),
      getUserConfig: vi.fn((key) => (key === "app.locale" ? "ru" : undefined)),
      getPlatform: vi.fn(() => "web"),
      setAppCopyProvider: vi.fn(),
      startNews: vi.fn(),
      setUserConfig: vi.fn(),
    };
    let currentLocale = "en";
    let finishLoading;
    const loaded = new Promise((resolve) => {
      finishLoading = resolve;
    });
    const locale = {
      available: vi.fn(() => ["en", "ru"]),
      current: vi.fn(() => currentLocale),
      set: vi.fn(async (nextLocale) => {
        await loaded;
        currentLocale = nextLocale;
      }),
      subscribe: vi.fn(() => () => {}),
    };
    const deps = {
      appService,
      locale,
      i18n: { appPage: {} },
      store: {
        setPlatform: vi.fn(),
        setUiConfig: vi.fn(),
        setHelpButtonVisible: vi.fn(),
      },
      subject: { dispatch: vi.fn(), pipe: vi.fn(() => NEVER) },
      uiConfig: {},
    };

    const cleanup = handleBeforeMount(deps);
    await vi.waitFor(() => expect(locale.set).toHaveBeenCalledWith("ru"));
    // An announcement shows once, so the news waits for the language.
    expect(appService.startNews).not.toHaveBeenCalled();
    finishLoading();
    await vi.waitFor(() => expect(appService.startNews).toHaveBeenCalledOnce());

    expect(currentLocale).toBe("ru");
    expect(appService.setUserConfig).not.toHaveBeenCalled();
    cleanup();
    dom.window.close();
  });

  it("keeps the form validation messages in the active locale", () => {
    const dom = new JSDOM("<!doctype html><body></body>");
    vi.stubGlobal("window", dom.window);
    vi.stubGlobal("document", dom.window.document);
    vi.stubGlobal("Element", dom.window.Element);

    let localeListener;
    let i18n = EN_I18N;
    const unsubscribeLocale = vi.fn();
    const appService = {
      getPath: vi.fn(() => "/"),
      getPayload: vi.fn(() => ({})),
      getUserConfig: vi.fn(() => undefined),
      getPlatform: vi.fn(() => "web"),
      setAppCopyProvider: vi.fn(),
      startNews: vi.fn(),
      setFormValidationMessages: vi.fn(),
      setUiMessages: vi.fn(),
    };
    const deps = {
      appService,
      locale: {
        subscribe: vi.fn((listener) => {
          localeListener = listener;
          return unsubscribeLocale;
        }),
      },
      store: {
        setPlatform: vi.fn(),
        setUiConfig: vi.fn(),
        setHelpButtonVisible: vi.fn(),
      },
      subject: {
        dispatch: vi.fn(),
        pipe: vi.fn(() => NEVER),
      },
      uiConfig: {},
    };
    Object.defineProperty(deps, "i18n", { get: () => i18n });

    const cleanup = handleBeforeMount(deps);
    expect(appService.setFormValidationMessages).toHaveBeenLastCalledWith(
      EN_I18N.formValidation,
    );
    expect(appService.setUiMessages).toHaveBeenLastCalledWith(EN_I18N.rtglUi);

    i18n = PT_I18N;
    localeListener("pt");

    expect(appService.setFormValidationMessages).toHaveBeenLastCalledWith(
      PT_I18N.formValidation,
    );
    expect(appService.setUiMessages).toHaveBeenLastCalledWith(PT_I18N.rtglUi);
    expect(PT_I18N.formValidation.required).toBe("Este campo é obrigatório");

    cleanup();
    expect(unsubscribeLocale).toHaveBeenCalledOnce();
    dom.window.close();
  });

  it("updates Discord presence after the active locale changes", () => {
    const dom = new JSDOM("<!doctype html><body></body>");
    vi.stubGlobal("window", dom.window);
    vi.stubGlobal("document", dom.window.document);
    vi.stubGlobal("Element", dom.window.Element);

    let localeListener;
    let presenceDetails = "Making a visual novel";
    const unsubscribeLocale = vi.fn();
    const appService = {
      getPath: vi.fn(() => "/"),
      getPayload: vi.fn(() => ({})),
      getUserConfig: vi.fn(() => undefined),
      getPlatform: vi.fn(() => "tauri"),
      setAppCopyProvider: vi.fn(),
      startNews: vi.fn(),
      setDiscordPresenceDetails: vi.fn(async () => {}),
    };
    const deps = {
      appService,
      locale: {
        subscribe: vi.fn((listener) => {
          localeListener = listener;
          return unsubscribeLocale;
        }),
      },
      store: {
        setPlatform: vi.fn(),
        setUiConfig: vi.fn(),
        setHelpButtonVisible: vi.fn(),
      },
      subject: {
        dispatch: vi.fn(),
        pipe: vi.fn(() => NEVER),
      },
      uiConfig: {},
    };
    Object.defineProperty(deps, "i18n", {
      get: () => ({
        appPage: {
          discordPresenceMakingVisualNovel: presenceDetails,
        },
      }),
    });

    const cleanup = handleBeforeMount(deps);
    expect(appService.setDiscordPresenceDetails).toHaveBeenLastCalledWith({
      details: "Making a visual novel",
    });

    presenceDetails = "正在制作视觉小说";
    localeListener("zh-hans");

    expect(appService.setDiscordPresenceDetails).toHaveBeenLastCalledWith({
      details: "正在制作视觉小说",
    });

    cleanup();
    expect(unsubscribeLocale).toHaveBeenCalledOnce();
  });

  it("awaits page preparation before changing route history", async () => {
    let finishPreparation;
    const appService = {
      prepareNavigation: vi.fn(
        () =>
          new Promise((resolve) => {
            finishPreparation = resolve;
          }),
      ),
      redirect: vi.fn(),
      replace: vi.fn(),
      getCurrentProjectId: vi.fn(() => ""),
      refreshCurrentProjectEntry: vi.fn(async () => {}),
      getPlatform: vi.fn(() => "web"),
    };
    const deps = {
      appService,
      projectService: {
        getEnsuredProjectId: vi.fn(() => undefined),
      },
      store: {
        setCurrentRoute: vi.fn(),
        closeMobileSheet: vi.fn(),
        setRepositoryLoading: vi.fn(),
      },
      render: vi.fn(),
      i18n: {},
    };
    const runRouteTransition = createRouteTransitionRunner(deps);

    const transition = runRouteTransition({
      path: "/projects",
      payload: {},
      historyMode: "push",
    });
    await vi.waitFor(() =>
      expect(appService.prepareNavigation).toHaveBeenCalledOnce(),
    );

    expect(appService.redirect).not.toHaveBeenCalled();
    finishPreparation();
    await transition;
    expect(appService.redirect).toHaveBeenCalledWith(
      "/projects",
      {},
      {
        state: undefined,
      },
    );
  });

  it("does not prepare a route twice when back navigation was prepared", async () => {
    const appService = {
      prepareNavigation: vi.fn(async () => {}),
      redirect: vi.fn(),
      replace: vi.fn(),
      getCurrentProjectId: vi.fn(() => ""),
      refreshCurrentProjectEntry: vi.fn(async () => {}),
      getPlatform: vi.fn(() => "web"),
    };
    const deps = {
      appService,
      projectService: {
        getEnsuredProjectId: vi.fn(() => undefined),
      },
      store: {
        setCurrentRoute: vi.fn(),
        closeMobileSheet: vi.fn(),
        setRepositoryLoading: vi.fn(),
      },
      render: vi.fn(),
      i18n: {},
    };

    await createRouteTransitionRunner(deps)({
      path: "/projects",
      payload: {},
      navigationPrepared: true,
    });

    expect(appService.prepareNavigation).not.toHaveBeenCalled();
  });

  it.each(["/project/appearance", "/project/language", "/project/language/"])(
    "opens Config from the legacy %s link and preserves the project",
    async (path) => {
      const appService = {
        prepareNavigation: vi.fn(async () => {}),
        replace: vi.fn(),
        getCurrentProjectId: vi.fn(() => "project-1"),
        refreshCurrentProjectEntry: vi.fn(async () => {}),
        getPlatform: vi.fn(() => "web"),
      };
      const store = {
        setCurrentRoute: vi.fn(),
        closeMobileSheet: vi.fn(),
        setRepositoryLoading: vi.fn(),
      };

      await createRouteTransitionRunner({
        appService,
        projectService: {
          getEnsuredProjectId: vi.fn(() => "project-1"),
          ensureRepository: vi.fn(async () => {}),
        },
        store,
        render: vi.fn(),
        i18n: {},
      })({ path, payload: { p: "project-1" } });

      expect(appService.replace).toHaveBeenCalledWith(
        "/project/config",
        { p: "project-1" },
        { state: undefined },
      );
      expect(store.setCurrentRoute).toHaveBeenCalledWith({
        route: "/project/config",
        payload: { p: "project-1" },
      });
    },
  );

  it.each(
    [
      "/project/asset-packs",
      "/project/asset-packs/",
      "/project/asset-pack-editor",
      // The old single asset package page leads to the list.
      "/project/asset-package",
      "/project/asset-package///",
    ].flatMap((path) =>
      [undefined, false, true].map((enabled) => ({ path, enabled })),
    ),
  )(
    "gates $path with global preference $enabled",
    async ({ path, enabled }) => {
      const state = createAppState();
      const expectedRoute = enabled
        ? path.startsWith("/project/asset-pack-editor")
          ? "/project/asset-pack-editor"
          : "/project/asset-packs"
        : "/project/config";
      const appService = {
        getUserConfig: vi.fn(() => enabled),
        prepareNavigation: vi.fn(async () => {}),
        replace: vi.fn(),
        getCurrentProjectId: vi.fn(() => "project-1"),
        refreshCurrentProjectEntry: vi.fn(async () => {}),
        getPlatform: vi.fn(() => "web"),
      };
      const store = {
        setCurrentRoute: vi.fn((payload) =>
          setCurrentRoute({ state }, payload),
        ),
        closeMobileSheet: vi.fn(),
        setRepositoryLoading: vi.fn(),
      };
      await createRouteTransitionRunner({
        appService,
        projectService: {
          getEnsuredProjectId: vi.fn(() => "project-1"),
          ensureRepository: vi.fn(async () => {}),
        },
        store,
        render: vi.fn(),
        i18n: {},
      })({ path, payload: { p: "project-1" } });

      expect(appService.prepareNavigation).toHaveBeenCalledWith({
        path: expectedRoute,
        payload: { p: "project-1" },
      });
      expect(store.setCurrentRoute).toHaveBeenCalledWith({
        route: expectedRoute,
        payload: { p: "project-1" },
      });
      expect(selectCurrentRoutePattern({ state })).toBe(expectedRoute);
      if (path !== expectedRoute) {
        expect(appService.replace).toHaveBeenCalledWith(
          expectedRoute,
          { p: "project-1" },
          { state: undefined },
        );
      } else {
        expect(appService.replace).not.toHaveBeenCalled();
      }
    },
  );

  const openProjectWithFailure = async (error, i18n = EN_I18N) => {
    const appService = {
      prepareNavigation: vi.fn(async () => {}),
      redirect: vi.fn(),
      replace: vi.fn(),
      getCurrentProjectId: vi.fn(() => "project-1"),
      refreshCurrentProjectEntry: vi.fn(async () => {}),
      getPlatform: vi.fn(() => "tauri"),
      showAlert: vi.fn(),
      reportError: vi.fn(),
    };
    const deps = {
      appService,
      projectService: {
        ensureRepository: vi.fn(async () => {
          throw error;
        }),
        getEnsuredProjectId: vi.fn(() => undefined),
        releaseProjectRuntime: vi.fn(async () => {}),
      },
      store: {
        setCurrentRoute: vi.fn(),
        closeMobileSheet: vi.fn(),
        setRepositoryLoading: vi.fn(),
        setRepositoryLoadingPhase: vi.fn(),
        setRepositoryLoadingProgress: vi.fn(),
      },
      render: vi.fn(),
      i18n,
    };

    await createRouteTransitionRunner(deps)({
      path: "/project",
      payload: { p: "project-1" },
    });

    return deps;
  };

  it("returns to projects when project route validation fails", async () => {
    const error = new Error(
      "state.story.initialSceneId must reference an existing scene",
    );
    error.code = "state_validation_failed";
    const { appService, store } = await openProjectWithFailure(error);

    expect(appService.reportError).toHaveBeenCalledWith(error, {
      operation: "route.projectOpen",
    });
    expect(appService.showAlert).toHaveBeenCalledWith({
      message:
        "RouteVN Creator couldn't safely open this project because its saved project history is inconsistent.\n\nMake sure you're using the latest version of RouteVN Creator. If the problem continues, contact RouteVN for support.\n\nDetails:\nstate.story.initialSceneId must reference an existing scene",
    });
    expect(appService.redirect).toHaveBeenCalledWith("/projects");
    expect(store.setCurrentRoute).toHaveBeenCalledWith({
      route: "/projects",
      payload: {},
    });
  });

  it("explains a failed project open in the app language", async () => {
    const error = new Error("Cannot read properties of undefined");
    const { appService } = await openProjectWithFailure(error, FR_I18N);

    expect(appService.showAlert).toHaveBeenCalledWith({
      message: `${FR_I18N.appPage.projectOpenFailed}\n${FR_I18N.appPage.latestCreatorVersionHint}\n\n${FR_I18N.appPage.errorDetailsLabel}\nCannot read properties of undefined`,
    });
  });

  const missingDatabaseError = new Error(
    "error returned from database: (code: 14) unable to open database file",
  );
  missingDatabaseError.code = "project_database_missing";

  it.each([
    ["the project database is missing", missingDatabaseError],
    [
      "the database cannot be opened",
      "error returned from database: (code: 14) unable to open database file",
    ],
    [
      "browser storage is full",
      new DOMException("Quota exceeded", "QuotaExceededError"),
    ],
  ])(
    "does not report expected project open failures when %s",
    async (_label, error) => {
      const { appService, store } = await openProjectWithFailure(error);

      expect(appService.reportError).not.toHaveBeenCalled();
      expect(appService.showAlert).toHaveBeenCalledTimes(1);
      expect(appService.redirect).toHaveBeenCalledWith("/projects");
      expect(store.setCurrentRoute).toHaveBeenCalledWith({
        route: "/projects",
        payload: {},
      });
    },
  );

  it("reloads the repository when a same-id local route selects another path", async () => {
    const appService = {
      prepareNavigation: vi.fn(async () => {}),
      getCurrentProjectId: vi.fn(() => "shared-project-id"),
      refreshCurrentProjectEntry: vi.fn(async () => {}),
      getPlatform: vi.fn(() => "tauri"),
    };
    const projectService = {
      ensureRepository: vi.fn(async () => {}),
      getEnsuredProjectId: vi.fn(() => "shared-project-id"),
      getEnsuredProjectPath: vi.fn(() => "/projects/project-one"),
      releaseProjectRuntime: vi.fn(async () => {}),
    };
    const store = {
      setCurrentRoute: vi.fn(),
      closeMobileSheet: vi.fn(),
      setRepositoryLoading: vi.fn(),
      setRepositoryLoadingPhase: vi.fn(),
      setRepositoryLoadingProgress: vi.fn(),
    };
    const onOpenProjectChange = vi.fn();

    await createRouteTransitionRunner(
      {
        appService,
        projectService,
        store,
        render: vi.fn(),
        i18n: {},
      },
      { onOpenProjectChange },
    )({
      path: "/project",
      payload: {
        p: "shared-project-id",
        lp: "/projects/project-two",
      },
      navigationPrepared: true,
    });

    expect(projectService.releaseProjectRuntime).toHaveBeenCalledWith(
      "shared-project-id",
    );
    // The released repository's project closes before the other path opens.
    expect(onOpenProjectChange.mock.calls).toEqual([
      [undefined],
      ["shared-project-id"],
    ]);
    expect(appService.refreshCurrentProjectEntry).toHaveBeenCalledOnce();
    expect(projectService.ensureRepository).toHaveBeenCalledOnce();
    expect(store.setRepositoryLoading).toHaveBeenNthCalledWith(1, {
      isLoading: true,
    });
    expect(store.setRepositoryLoading).toHaveBeenLastCalledWith({
      isLoading: false,
    });
  });

  it("reports the open project once its repository is ready and clears it when released", async () => {
    let routeProjectId = "project-1";
    let ensuredProjectId;
    const appService = {
      prepareNavigation: vi.fn(async () => {}),
      getCurrentProjectId: vi.fn(() => routeProjectId),
      refreshCurrentProjectEntry: vi.fn(async () => {}),
      getPlatform: vi.fn(() => "web"),
    };
    const projectService = {
      ensureRepository: vi.fn(async () => {
        ensuredProjectId = routeProjectId;
      }),
      getEnsuredProjectId: vi.fn(() => ensuredProjectId),
      releaseProjectRuntime: vi.fn(async () => {
        ensuredProjectId = undefined;
      }),
    };
    const onOpenProjectChange = vi.fn();
    const runRouteTransition = createRouteTransitionRunner(
      {
        appService,
        projectService,
        store: {
          setCurrentRoute: vi.fn(),
          closeMobileSheet: vi.fn(),
          setRepositoryLoading: vi.fn(),
          setRepositoryLoadingPhase: vi.fn(),
          setRepositoryLoadingProgress: vi.fn(),
        },
        render: vi.fn(),
        i18n: {},
      },
      { onOpenProjectChange },
    );

    await runRouteTransition({
      path: "/project",
      payload: { p: "project-1" },
      navigationPrepared: true,
    });

    expect(onOpenProjectChange.mock.calls).toEqual([["project-1"]]);

    routeProjectId = "";
    await runRouteTransition({
      path: "/projects",
      payload: {},
      navigationPrepared: true,
    });

    expect(projectService.releaseProjectRuntime).toHaveBeenCalledWith(
      "project-1",
    );
    expect(onOpenProjectChange.mock.calls).toEqual([
      ["project-1"],
      [undefined],
    ]);
  });

  it("opens a project again only after its previous release finishes", async () => {
    // Like the project service, the project counts as ensured until its
    // release has flushed and closed it.
    let routeProjectId = "project-1";
    let ensuredProjectId;
    let finishRelease;
    const appService = {
      prepareNavigation: vi.fn(async () => {}),
      getCurrentProjectId: vi.fn(() => routeProjectId),
      refreshCurrentProjectEntry: vi.fn(async () => {}),
      getPlatform: vi.fn(() => "android"),
    };
    const projectService = {
      ensureRepository: vi.fn(async () => {
        ensuredProjectId = routeProjectId;
      }),
      getEnsuredProjectId: vi.fn(() => ensuredProjectId),
      releaseProjectRuntime: vi.fn(
        () =>
          new Promise((resolve) => {
            finishRelease = () => {
              ensuredProjectId = undefined;
              resolve();
            };
          }),
      ),
    };
    const store = {
      setCurrentRoute: vi.fn(),
      closeMobileSheet: vi.fn(),
      setRepositoryLoading: vi.fn(),
      setRepositoryLoadingPhase: vi.fn(),
      setRepositoryLoadingProgress: vi.fn(),
    };
    const onOpenProjectChange = vi.fn();
    const runRouteTransition = createRouteTransitionRunner(
      {
        appService,
        projectService,
        store,
        render: vi.fn(),
        i18n: {},
      },
      { onOpenProjectChange },
    );

    await runRouteTransition({
      path: "/project",
      payload: { p: "project-1" },
      navigationPrepared: true,
    });

    routeProjectId = "";
    const leaveProject = runRouteTransition({
      path: "/projects",
      payload: {},
      navigationPrepared: true,
    });
    await vi.waitFor(() =>
      expect(projectService.releaseProjectRuntime).toHaveBeenCalledWith(
        "project-1",
      ),
    );

    routeProjectId = "project-1";
    const reopenProject = runRouteTransition({
      path: "/project",
      payload: { p: "project-1" },
      navigationPrepared: true,
    });
    await Promise.resolve();

    // The closing project is not shown as ready, nor ensured again, while
    // its release can still close it.
    expect(store.setRepositoryLoading).toHaveBeenLastCalledWith({
      isLoading: true,
    });
    expect(projectService.ensureRepository).toHaveBeenCalledOnce();
    expect(projectService.releaseProjectRuntime).toHaveBeenCalledOnce();

    finishRelease();
    await Promise.all([leaveProject, reopenProject]);

    expect(projectService.ensureRepository).toHaveBeenCalledTimes(2);
    expect(ensuredProjectId).toBe("project-1");
    expect(store.setRepositoryLoading).toHaveBeenLastCalledWith({
      isLoading: false,
    });
    expect(onOpenProjectChange.mock.calls).toEqual([
      ["project-1"],
      [undefined],
      ["project-1"],
    ]);
  });

  it("prepares browser back navigation without rewriting the popped entry", async () => {
    const currentPath = "/projects";
    const currentPayload = {};
    const calls = [];
    const appService = {
      getPath: vi.fn(() => currentPath),
      getPayload: vi.fn(() => ({ ...currentPayload })),
      prepareNavigation: vi.fn(async () => {
        calls.push(`prepare:${currentPath}:${currentPayload.p}`);
      }),
      acceptCurrentHistoryEntry: vi.fn(),
      showToast: vi.fn(),
    };
    const subject = {
      dispatch: vi.fn(() => calls.push("dispatch")),
    };
    const deps = {
      appService,
      store: {
        selectCurrentRoute: vi.fn(() => "/project/scene-editor"),
        selectCurrentRoutePayload: vi.fn(() => ({
          p: "project-1",
          s: "scene-1",
        })),
      },
      subject,
    };

    await handleWindowPop(deps);

    expect(calls).toEqual(["prepare:/projects:undefined", "dispatch"]);
    expect(subject.dispatch).toHaveBeenCalledWith("app.route.request", {
      path: "/projects",
      payload: {},
      navigationPrepared: true,
      shouldUpdateHistory: false,
    });
  });

  it("restores browser history after current pop preparation fails", async () => {
    const error = new Error("draft flush failed");
    const appService = {
      getPath: vi.fn(() => "/projects"),
      getPayload: vi.fn(() => ({})),
      prepareNavigation: vi.fn(async () => {
        throw error;
      }),
      restoreAfterFailedHistoryPop: vi.fn(),
      showToast: vi.fn(),
    };
    const subject = {
      dispatch: vi.fn(),
    };
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    await handleWindowPop({ appService, i18n: {}, subject });

    expect(appService.restoreAfterFailedHistoryPop).toHaveBeenCalledOnce();
    expect(appService.showToast).toHaveBeenCalledWith({
      title: "Error",
      message: "Could not navigate. Please try again.",
      status: "error",
    });
    expect(subject.dispatch).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("discards stale pop preparation completions", async () => {
    let finishPreparation;
    let isCurrent = true;
    const appService = {
      getPath: vi.fn(() => "/projects"),
      getPayload: vi.fn(() => ({})),
      prepareNavigation: vi.fn(
        () =>
          new Promise((resolve) => {
            finishPreparation = resolve;
          }),
      ),
      showToast: vi.fn(),
    };
    const subject = {
      dispatch: vi.fn(),
    };
    const transition = handleWindowPop(
      { appService, i18n: {}, subject },
      { shouldContinue: () => isCurrent },
    );

    isCurrent = false;
    finishPreparation();
    await transition;

    expect(subject.dispatch).not.toHaveBeenCalled();
  });

  it("routes popstate subject actions through the app transition", async () => {
    const dom = new JSDOM("<!doctype html><body></body>");
    vi.stubGlobal("window", dom.window);
    vi.stubGlobal("document", dom.window.document);
    vi.stubGlobal("Element", dom.window.Element);

    let currentPath = "/project/character-sprites";
    let currentPayload = {
      characterId: "character-1",
      p: "project-1",
    };
    let renderedRoute = currentPath;
    let renderedPayload = { ...currentPayload };
    const subject = new Subject();
    const appService = {
      getCurrentProjectId: vi.fn(() => currentPayload.p ?? ""),
      getHistoryState: vi.fn(() => ({})),
      getPath: vi.fn(() => currentPath),
      getPayload: vi.fn(() => ({ ...currentPayload })),
      getUserConfig: vi.fn(() => undefined),
      getPlatform: vi.fn(() => "web"),
      prepareNavigation: vi.fn(async () => {}),
      refreshCurrentProjectEntry: vi.fn(async () => {}),
      acceptCurrentHistoryEntry: vi.fn(),
      replace: vi.fn((path, payload) => {
        currentPath = path;
        currentPayload = { ...payload };
      }),
      setAppCopyProvider: vi.fn(),
      startNews: vi.fn(),
    };
    const store = {
      closeMobileSheet: vi.fn(),
      selectCurrentRoute: vi.fn(() => renderedRoute),
      selectCurrentRoutePayload: vi.fn(() => ({ ...renderedPayload })),
      setCurrentRoute: vi.fn(({ route, payload }) => {
        renderedRoute = route;
        renderedPayload = { ...payload };
      }),
      setPlatform: vi.fn(),
      setRepositoryLoading: vi.fn(),
      setUiConfig: vi.fn(),
      setHelpButtonVisible: vi.fn(),
    };
    const deps = {
      appService,
      i18n: {},
      locale: { subscribe: vi.fn(() => () => {}) },
      projectService: {
        ensureRepository: vi.fn(async () => {}),
        getEnsuredProjectId: vi.fn(() => "project-1"),
        subscribeSkippedDrafts: vi.fn(() => () => {}),
      },
      render: vi.fn(),
      store,
      subject,
      uiConfig: {},
    };
    const cleanup = handleBeforeMount(deps);
    await vi.waitFor(() =>
      expect(store.setCurrentRoute).toHaveBeenCalledWith({
        route: "/project/character-sprites",
        payload: {
          characterId: "character-1",
          p: "project-1",
        },
      }),
    );

    currentPath = "/project/characters";
    currentPayload = { p: "project-1" };
    subject.dispatch("routePop");

    await vi.waitFor(() =>
      expect(store.setCurrentRoute).toHaveBeenCalledWith({
        route: "/project/characters",
        payload: { p: "project-1" },
      }),
    );

    cleanup();
  });
});

const createDeps = ({
  distribution = "direct",
  status = {
    available: true,
    integrated: false,
    appimagePath: "/home/user/Downloads/routevn-creator_1.7.2_amd64.AppImage",
    installedAppimagePath: "/home/user/Applications/RouteVN-Creator.AppImage",
  },
  installStatus = {
    available: true,
    integrated: true,
    appimagePath: "/home/user/Downloads/routevn-creator_1.7.2_amd64.AppImage",
    installedAppimagePath: "/home/user/Applications/RouteVN-Creator.AppImage",
  },
  shouldInstall = true,
  restartLinuxAppImageFromDesktopIntegration = vi.fn(async () => {}),
} = {}) => {
  const appService = {
    getDistribution: vi.fn(() => distribution),
    getLinuxAppImageDesktopIntegrationStatus: vi.fn(async () => status),
    installLinuxAppImageDesktopIntegration: vi.fn(async () => installStatus),
    showAlert: vi.fn(async () => {}),
    showDialogWhenIdle: vi.fn(async () => shouldInstall),
    showToast: vi.fn(),
    restartLinuxAppImageFromDesktopIntegration,
  };

  return {
    appService,
    i18n: {
      appPage: {
        errorTitle: "Error",
        linuxDesktopIntegrationCancel: "Not Now",
        linuxDesktopIntegrationConfirm: "Add to Applications",
        linuxDesktopIntegrationFailed:
          "Could not add RouteVN Creator to Applications: {message}",
        linuxDesktopIntegrationMessage: "Install launcher?",
        linuxDesktopIntegrationRestartFailed:
          "Installed, but restart failed: {message}",
        linuxDesktopIntegrationTitle: "Add app?",
      },
    },
  };
};

const createNavigationShortcutHarness = () => {
  const dom = new JSDOM("<!doctype html><body></body>");
  vi.stubGlobal("window", dom.window);
  vi.stubGlobal("document", dom.window.document);
  vi.stubGlobal("Element", dom.window.Element);

  const appService = {
    getPath: vi.fn(() => "/project/images"),
    getPayload: vi.fn(() => ({ p: "project-1" })),
    getUserConfig: vi.fn(() => undefined),
    getPlatform: vi.fn(() => "web"),
    isInputFocused: vi.fn(() => true),
    navigate: vi.fn(),
    setAppCopyProvider: vi.fn(),
    startNews: vi.fn(),
  };
  const deps = {
    appService,
    i18n: {},
    locale: { subscribe: vi.fn(() => () => {}) },
    store: {
      setPlatform: vi.fn(),
      setUiConfig: vi.fn(),
      setHelpButtonVisible: vi.fn(),
    },
    subject: {
      dispatch: vi.fn(),
      pipe: vi.fn(() => NEVER),
    },
    uiConfig: {},
  };
  const cleanup = handleBeforeMount(deps);

  return {
    appService,
    cleanup,
    document: dom.window.document,
    KeyboardEvent: dom.window.KeyboardEvent,
  };
};

const navigationShortcutCases = [
  ["pr", "/project"],
  ["i", "/project/images"],
  ["sp", "/project/spritesheets"],
  ["ch", "/project/characters"],
  ["so", "/project/sounds"],
  ["tr", "/project/transforms"],
  ["an", "/project/animations"],
  ["pa", "/project/particles"],
  ["vi", "/project/videos"],
  ["co", "/project/colors"],
  ["f", "/project/fonts"],
  ["ts", "/project/text-styles"],
  ["l", "/project/layouts"],
  ["ct", "/project/controls"],
  ["va", "/project/variables"],
  ["sc", "/project/scenes"],
  ["r", "/project/releases/versions"],
  ["ws", "/project/releases/web-server"],
  ["ab", "/project/about"],
  ["ap", "/project/config"],
  ["sl", "/project/config"],
];

const createKeyboardScope = (harness) => {
  const keyboardScope = harness.document.createElement("div");
  keyboardScope.tabIndex = -1;
  harness.document.body.append(keyboardScope);
  keyboardScope.focus();
  return keyboardScope;
};

const dispatchKeyboardSequence = ({ harness, target, keys }) => {
  for (const key of keys) {
    target.dispatchEvent(
      new harness.KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key,
      }),
    );
  }
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("app project navigation shortcuts", () => {
  it.each(navigationShortcutCases)(
    "navigates with g %s from a focused non-editable keyboard scope",
    (sequence, targetPath) => {
      const harness = createNavigationShortcutHarness();
      const keyboardScope = createKeyboardScope(harness);

      dispatchKeyboardSequence({
        harness,
        target: keyboardScope,
        keys: ["g", ...sequence],
      });

      expect(harness.appService.navigate).toHaveBeenCalledWith(
        targetPath,
        { p: "project-1" },
        { historyMode: "replace" },
      );
      harness.cleanup();
    },
  );

  it("normalizes uppercase shortcut keys", () => {
    const harness = createNavigationShortcutHarness();
    const keyboardScope = createKeyboardScope(harness);

    dispatchKeyboardSequence({
      harness,
      target: keyboardScope,
      keys: ["G", "C", "H"],
    });

    expect(harness.appService.navigate).toHaveBeenCalledWith(
      "/project/characters",
      { p: "project-1" },
      { historyMode: "replace" },
    );
    harness.cleanup();
  });

  it.each([
    ["ch", "/project/characters"],
    ["l", "/project/layouts"],
  ])(
    "resolves g %s before a focused page scope consumes h or l",
    (sequence, targetPath) => {
      const harness = createNavigationShortcutHarness();
      const keyboardScope = createKeyboardScope(harness);
      keyboardScope.addEventListener("keydown", (event) => {
        const key = String(event.key).toLowerCase();
        if (key === "h" || key === "l") {
          event.preventDefault();
          event.stopPropagation();
        }
      });

      dispatchKeyboardSequence({
        harness,
        target: keyboardScope,
        keys: ["g", ...sequence],
      });

      expect(harness.appService.navigate).toHaveBeenCalledWith(
        targetPath,
        { p: "project-1" },
        { historyMode: "replace" },
      );
      harness.cleanup();
    },
  );

  it.each(["p", "h", "c", "o", "y", "v", "t", "s", "n", "a"])(
    "does not retain the legacy g %s shortcut",
    (legacyKey) => {
      const harness = createNavigationShortcutHarness();
      const keyboardScope = createKeyboardScope(harness);

      dispatchKeyboardSequence({
        harness,
        target: keyboardScope,
        keys: ["g", legacyKey],
      });

      expect(harness.appService.navigate).not.toHaveBeenCalled();
      harness.cleanup();
    },
  );

  it("does not navigate while a text input is focused", () => {
    const harness = createNavigationShortcutHarness();
    const input = harness.document.createElement("input");
    harness.document.body.append(input);
    input.focus();

    dispatchKeyboardSequence({
      harness,
      target: input,
      keys: ["g", "c", "h"],
    });

    expect(harness.appService.navigate).not.toHaveBeenCalled();
    harness.cleanup();
  });
});

describe("app Linux AppImage desktop integration", () => {
  it("prompts and installs desktop integration for direct AppImage builds", async () => {
    const deps = createDeps();

    const result = await maybePromptLinuxAppImageDesktopIntegration(deps);

    // Shown once nothing else is open, such as an announcement.
    const [getOptions] = deps.appService.showDialogWhenIdle.mock.calls[0];
    expect(getOptions()).toEqual({
      title: "Add app?",
      message: "Install launcher?",
      confirmText: "Add to Applications",
      cancelText: "Not Now",
    });
    expect(
      deps.appService.installLinuxAppImageDesktopIntegration,
    ).toHaveBeenCalled();
    expect(
      deps.appService.restartLinuxAppImageFromDesktopIntegration,
    ).toHaveBeenCalled();
    expect(deps.appService.showToast).not.toHaveBeenCalled();
    expect(result).toEqual({ skipAutomaticUpdateChecks: true });
  });

  it("does not persist cancellation when the user chooses not now", async () => {
    const deps = createDeps({ shouldInstall: false });

    const result = await maybePromptLinuxAppImageDesktopIntegration(deps);

    expect(deps.appService.showDialogWhenIdle).toHaveBeenCalled();
    expect(
      deps.appService.installLinuxAppImageDesktopIntegration,
    ).not.toHaveBeenCalled();
    expect(
      deps.appService.restartLinuxAppImageFromDesktopIntegration,
    ).not.toHaveBeenCalled();
    expect(result).toEqual({ skipAutomaticUpdateChecks: false });
  });

  it("skips automatic update checks when restart fails after install", async () => {
    const deps = createDeps({
      restartLinuxAppImageFromDesktopIntegration: vi.fn(async () => {
        throw new Error("spawn failed");
      }),
    });

    const result = await maybePromptLinuxAppImageDesktopIntegration(deps);

    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      title: "Error",
      message: "Installed, but restart failed: spawn failed",
      status: "error",
    });
    expect(result).toEqual({ skipAutomaticUpdateChecks: true });
  });

  it("shows an alert when install fails", async () => {
    const deps = createDeps({
      installStatus: undefined,
    });
    deps.appService.installLinuxAppImageDesktopIntegration = vi.fn(async () => {
      throw new Error("copy failed");
    });

    const result = await maybePromptLinuxAppImageDesktopIntegration(deps);

    expect(deps.appService.showAlert).toHaveBeenCalledWith({
      title: "Error",
      message: "Could not add RouteVN Creator to Applications: copy failed",
      status: "error",
    });
    expect(
      deps.appService.restartLinuxAppImageFromDesktopIntegration,
    ).not.toHaveBeenCalled();
    expect(result).toEqual({ skipAutomaticUpdateChecks: false });
  });

  it("does not prompt for Steam builds", async () => {
    const deps = createDeps({ distribution: "steam" });

    const result = await maybePromptLinuxAppImageDesktopIntegration(deps);

    expect(
      deps.appService.getLinuxAppImageDesktopIntegrationStatus,
    ).not.toHaveBeenCalled();
    expect(deps.appService.showDialogWhenIdle).not.toHaveBeenCalled();
    expect(result).toEqual({ skipAutomaticUpdateChecks: false });
  });

  it("does not prompt without restart support", async () => {
    const deps = createDeps();
    deps.appService.restartLinuxAppImageFromDesktopIntegration = undefined;

    const result = await maybePromptLinuxAppImageDesktopIntegration(deps);

    expect(
      deps.appService.getLinuxAppImageDesktopIntegrationStatus,
    ).not.toHaveBeenCalled();
    expect(deps.appService.showDialogWhenIdle).not.toHaveBeenCalled();
    expect(result).toEqual({ skipAutomaticUpdateChecks: false });
  });

  it("skips automatic update checks when a different installed AppImage already exists", async () => {
    const deps = createDeps({
      status: {
        available: true,
        integrated: true,
        appimagePath:
          "/home/user/Downloads/routevn-creator_1.7.2_amd64.AppImage",
        installedAppimagePath:
          "/home/user/Applications/RouteVN-Creator.AppImage",
      },
    });

    const result = await maybePromptLinuxAppImageDesktopIntegration(deps);

    expect(deps.appService.showDialogWhenIdle).not.toHaveBeenCalled();
    expect(result).toEqual({ skipAutomaticUpdateChecks: true });
  });
});
