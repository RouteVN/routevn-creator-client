import { describe, expect, it } from "vitest";
import {
  clearPressedMobileTabId,
  createInitialState,
  openMobileSheet,
  selectCurrentRoute,
  selectCurrentRoutePayload,
  selectViewData,
  setCurrentRoute,
  setPlatform,
  setPressedMobileTabId,
  setRepositoryLoading,
  setRepositoryLoadingPhase,
  setRepositoryLoadingProgress,
  setSceneEditorKeyboardVisible,
  setUiConfig,
} from "../../src/pages/app/app.store.js";
import { EN_I18N, FR_I18N } from "../support/i18n.js";

describe("app.store route context", () => {
  it.each(["web", "tauri", "android", "ios"])(
    "waits for startup routing before rendering a page or navigation on %s",
    (platform) => {
      const state = createInitialState();
      setPlatform({ state }, { platform });
      setUiConfig(
        { state },
        {
          uiConfig: {
            id:
              platform === "ios" || platform === "android"
                ? "touch"
                : "desktop",
          },
        },
      );

      expect(selectViewData({ state })).toMatchObject({
        currentRoutePattern: undefined,
        showSidebar: false,
        showMobileTabBar: false,
        showHelpButton: false,
      });

      setCurrentRoute({ state }, { route: "/projects", payload: {} });
      expect(selectViewData({ state }).currentRoutePattern).toBe("/projects");
    },
  );

  it("stores the rendered route payload for navigation preparation", () => {
    const state = createInitialState();

    setCurrentRoute(
      { state },
      {
        route: "/project/scene-editor",
        payload: { p: "project-1", s: "scene-1" },
      },
    );

    expect(selectCurrentRoute({ state })).toBe("/project/scene-editor");
    expect(selectCurrentRoutePayload({ state })).toEqual({
      p: "project-1",
      s: "scene-1",
    });
  });
});

const selectMobileTab = ({ state, tabId }) => {
  return selectViewData({ state }).mobileTabBarItems.find(
    (item) => item.id === tabId,
  );
};

describe("app.store repository loading progress", () => {
  it("resolves the variables resource route", () => {
    const state = createInitialState();
    state.currentRoute = "/project/variables";

    expect(selectViewData({ state }).currentRoutePattern).toBe(
      "/project/variables",
    );
  });

  it.each(["/project/config", "/project/news"])(
    "resolves %s and selects the mobile Settings tab",
    (route) => {
      const state = createInitialState();
      state.currentRoute = route;
      setUiConfig({ state }, { uiConfig: { id: "touch" } });
      expect(selectViewData({ state }).currentRoutePattern).toBe(route);
      expect(selectMobileTab({ state, tabId: "settings" }).color).toBe("white");
    },
  );

  it("resolves the asset pack release routes", () => {
    const state = createInitialState();
    for (const route of [
      "/project/asset-packs",
      "/project/asset-pack-editor",
    ]) {
      state.currentRoute = route;
      expect(selectViewData({ state }).currentRoutePattern).toBe(route);
    }
  });

  it("resolves the platform details route", () => {
    const state = createInitialState();
    state.currentRoute = "/project/releases/platform-details";

    expect(selectViewData({ state }).currentRoutePattern).toBe(
      "/project/releases/platform-details",
    );
  });

  it("derives a percentage-based loading message and bar width", () => {
    const state = createInitialState();

    setRepositoryLoading({ state }, { isLoading: true });
    setRepositoryLoadingPhase(
      { state },
      {
        phase: "Building project state...",
      },
    );
    setRepositoryLoadingProgress(
      { state },
      {
        current: 128,
        total: 256,
      },
    );

    expect(selectViewData({ state })).toMatchObject({
      isRepositoryLoading: true,
      hasRepositoryLoadingProgress: true,
      repositoryLoadingProgressPercent: 50,
      repositoryLoadingProgressWidth: "50%",
      repositoryLoadingStatusText: "Loading project... 50%",
    });
    // The catalog places the percentage and its sign.
    expect(
      selectViewData({ state, i18n: EN_I18N }).repositoryLoadingStatusText,
    ).toBe("Loading project... 50%");
    expect(
      selectViewData({ state, i18n: FR_I18N }).repositoryLoadingStatusText,
    ).toBe("Chargement du projet… 50 %");
  });

  it("keeps a stable loading message before progress exists", () => {
    const state = createInitialState();

    setRepositoryLoading({ state }, { isLoading: true });
    setRepositoryLoadingPhase(
      { state },
      {
        phase: "Opening project database...",
      },
    );

    expect(selectViewData({ state })).toMatchObject({
      isRepositoryLoading: true,
      hasRepositoryLoadingProgress: false,
      repositoryLoadingStatusText: "Loading project...",
    });
  });

  it("clamps loading progress to the reported total", () => {
    const state = createInitialState();

    setRepositoryLoading({ state }, { isLoading: true });
    setRepositoryLoadingProgress(
      { state },
      {
        current: 600,
        total: 512,
      },
    );

    expect(state.repositoryLoadingCurrent).toBe(512);
    expect(state.repositoryLoadingTotal).toBe(512);
    expect(selectViewData({ state }).repositoryLoadingProgressPercent).toBe(
      100,
    );
  });

  it("keeps 100% progress when a later phase clears progress values", () => {
    const state = createInitialState();

    setRepositoryLoading({ state }, { isLoading: true });
    setRepositoryLoadingProgress(
      { state },
      {
        current: 512,
        total: 512,
      },
    );
    setRepositoryLoadingProgress(
      { state },
      {
        current: 0,
        total: 0,
      },
    );

    expect(state.repositoryLoadingCurrent).toBe(512);
    expect(state.repositoryLoadingTotal).toBe(512);
    expect(selectViewData({ state })).toMatchObject({
      hasRepositoryLoadingProgress: true,
      repositoryLoadingProgressPercent: 100,
      repositoryLoadingStatusText: "Loading project... 100%",
    });
  });
});

describe("app.store mobile tab active state", () => {
  it("highlights the assets tab on resource routes", () => {
    const state = createInitialState();
    state.currentRoute = "/project/images";

    expect(selectMobileTab({ state, tabId: "assets" }).color).toBe("white");
    expect(selectMobileTab({ state, tabId: "scene-map" }).color).toBe("mu-fg");
  });

  it("highlights the scene map tab on scene routes", () => {
    const state = createInitialState();
    state.currentRoute = "/project/scene-editor";

    expect(selectMobileTab({ state, tabId: "scene-map" }).color).toBe("white");
    expect(selectMobileTab({ state, tabId: "assets" }).color).toBe("mu-fg");
  });

  it("highlights the release tab on release routes", () => {
    const state = createInitialState();
    state.currentRoute = "/project/releases/versions";

    expect(selectMobileTab({ state, tabId: "release" }).color).toBe("white");
    expect(selectMobileTab({ state, tabId: "assets" }).color).toBe("mu-fg");
  });

  it("highlights the release tab on the asset pack routes", () => {
    const state = createInitialState();
    for (const route of [
      "/project/asset-packs",
      "/project/asset-pack-editor",
    ]) {
      state.currentRoute = route;
      expect(selectMobileTab({ state, tabId: "release" }).color).toBe("white");
      expect(selectMobileTab({ state, tabId: "assets" }).color).toBe("mu-fg");
    }
  });

  it("highlights the open mobile sheet tab over the current route", () => {
    const state = createInitialState();
    state.currentRoute = "/project/images";

    openMobileSheet({ state }, { variant: "release" });

    expect(selectMobileTab({ state, tabId: "release" }).color).toBe("white");
    expect(selectMobileTab({ state, tabId: "assets" }).color).toBe("mu-fg");
  });

  it("uses the accent background only for the currently pressed tab", () => {
    const state = createInitialState();
    state.currentRoute = "/project/images";

    setPressedMobileTabId({ state }, { tabId: "release" });

    expect(selectMobileTab({ state, tabId: "release" })).toMatchObject({
      backgroundColor: "ac",
      color: "white",
    });
    expect(selectMobileTab({ state, tabId: "assets" })).toMatchObject({
      backgroundColor: "bg",
      color: "white",
    });

    clearPressedMobileTabId({ state });

    expect(
      selectViewData({ state }).mobileTabBarItems.every(
        (item) => item.backgroundColor === "bg",
      ),
    ).toBe(true);
  });

  it("replaces the scene editor tabs while the mobile keyboard is visible", () => {
    const state = createInitialState();
    setUiConfig({ state }, { uiConfig: { id: "touch", inputMode: "touch" } });
    setCurrentRoute(
      { state },
      {
        route: "/project/scene-editor",
        payload: { p: "project-1", s: "scene-1" },
      },
    );

    setSceneEditorKeyboardVisible({ state }, { isVisible: true });

    expect(selectViewData({ state }).showMobileTabBar).toBe(false);

    setSceneEditorKeyboardVisible({ state }, { isVisible: false });

    expect(selectViewData({ state }).showMobileTabBar).toBe(true);
  });

  it("clears scene editor keyboard state when navigating away", () => {
    const state = createInitialState();
    setSceneEditorKeyboardVisible({ state }, { isVisible: true });

    setCurrentRoute(
      { state },
      { route: "/project/scenes", payload: { p: "project-1" } },
    );

    expect(state.isSceneEditorKeyboardVisible).toBe(false);
  });

  it.each(["ios", "android", "web"])(
    "preserves hidden iOS tab styles without changing %s keyboard layout",
    (platform) => {
      const state = createInitialState();
      setPlatform({ state }, { platform });
      setUiConfig({ state }, { uiConfig: { id: "touch", inputMode: "touch" } });
      setCurrentRoute({ state }, { route: "/project/scene-editor" });

      setSceneEditorKeyboardVisible({ state }, { isVisible: true });
      expect(selectViewData({ state })).toMatchObject({
        showMobileTabBar: false,
        mountMobileTabBar: platform === "ios",
        mobileTabBarDisplayStyle: "display: none;",
        contentHeight: "100%",
      });

      setSceneEditorKeyboardVisible({ state }, { isVisible: false });
      expect(selectViewData({ state })).toMatchObject({
        showMobileTabBar: true,
        mountMobileTabBar: true,
        mobileTabBarDisplayStyle: "",
        contentHeight: "calc(var(--rvn-app-viewport-height, 100vh) - 64px)",
      });

      setCurrentRoute({ state }, { route: "/projects" });
      expect(selectViewData({ state }).mountMobileTabBar).toBe(false);
    },
  );
});

describe("app.store floating help button", () => {
  it("omits the tab bar offset on Projects while keeping platform-specific touch spacing", () => {
    const androidState = createInitialState();
    setCurrentRoute({ state: androidState }, { route: "/projects" });
    setPlatform({ state: androidState }, { platform: "android" });
    setUiConfig(
      { state: androidState },
      { uiConfig: { id: "touch", inputMode: "touch" } },
    );

    const iosState = createInitialState();
    setCurrentRoute({ state: iosState }, { route: "/projects" });
    setPlatform({ state: iosState }, { platform: "ios" });
    setUiConfig(
      { state: iosState },
      { uiConfig: { id: "touch", inputMode: "touch" } },
    );

    expect(selectViewData({ state: androidState }).helpButtonBottom).toBe(
      "28px",
    );
    expect(selectViewData({ state: iosState }).helpButtonBottom).toBe("64px");
  });

  it("raises the Android and iOS touch help button only on the scene editor", () => {
    const androidState = createInitialState();
    setPlatform({ state: androidState }, { platform: "android" });
    setUiConfig(
      { state: androidState },
      { uiConfig: { id: "touch", inputMode: "touch" } },
    );
    setCurrentRoute(
      { state: androidState },
      {
        route: "/project/scene-editor",
        payload: { p: "project-1", s: "scene-1" },
      },
    );

    expect(selectViewData({ state: androidState }).helpButtonBottom).toBe(
      "140px",
    );

    setCurrentRoute(
      { state: androidState },
      { route: "/project/scenes", payload: { p: "project-1" } },
    );

    expect(selectViewData({ state: androidState }).helpButtonBottom).toBe(
      "92px",
    );

    const iosState = createInitialState();
    setPlatform({ state: iosState }, { platform: "ios" });
    setUiConfig(
      { state: iosState },
      { uiConfig: { id: "touch", inputMode: "touch" } },
    );
    setCurrentRoute(
      { state: iosState },
      {
        route: "/project/scene-editor",
        payload: { p: "project-1", s: "scene-1" },
      },
    );

    expect(selectViewData({ state: iosState }).helpButtonBottom).toBe("176px");

    const desktopState = createInitialState();
    setPlatform({ state: desktopState }, { platform: "android" });
    setCurrentRoute(
      { state: desktopState },
      {
        route: "/project/scene-editor",
        payload: { p: "project-1", s: "scene-1" },
      },
    );

    expect(selectViewData({ state: desktopState }).helpButtonBottom).toBe(
      "24px",
    );
  });
});
