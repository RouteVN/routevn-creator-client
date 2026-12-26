import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { ROUTEVN_CONTACT_URL } from "../../src/internal/routevnUrls.js";
import {
  handleClickChatSupportButton,
  handleClickContactButton,
  handleClickVisualNovelIcon,
  handleVisualNovelMenuClose,
  handleVisualNovelMenuItemClick,
  handleCheckForUpdates,
  handleBeforeMount,
} from "../../src/pages/about/about.handlers.js";
import {
  createInitialState,
  selectChatSupport,
  selectViewData,
} from "../../src/pages/about/about.store.js";
import * as aboutStore from "../../src/pages/about/about.store.js";
import { EN_I18N } from "../support/i18n.js";

const defaultCapability = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL("../../src-tauri/capabilities/default.json", import.meta.url),
    ),
    "utf8",
  ),
);

describe("about handlers", () => {
  it.each([true, false])(
    "exposes Android update support %s and runs a manual check",
    async (supported) => {
      const updaterService = {
        isSupported: () => supported,
        checkForUpdates: vi.fn(),
      };
      const store = {
        setUiConfig: vi.fn(),
        setUpdatesEnabled: vi.fn(),
        setAppVersion: vi.fn(),
        setPlatform: vi.fn(),
      };
      const deps = {
        appService: {
          getPlatform: () => "android",
          getAppVersion: () => "1.12.3",
        },
        store,
        render: vi.fn(),
        updaterService,
        i18n: { appPage: { latestVersionMessage: "Current" } },
      };
      handleBeforeMount(deps);
      expect(store.setUpdatesEnabled).toHaveBeenCalledWith({
        updatesEnabled: supported,
      });
      await handleCheckForUpdates(deps);
      if (supported)
        expect(updaterService.checkForUpdates).toHaveBeenCalledWith(false, {
          copy: deps.i18n.appPage,
        });
      else expect(updaterService.checkForUpdates).not.toHaveBeenCalled();
    },
  );

  it("opens the RouteVN contact page", () => {
    const appService = {
      openUrl: vi.fn(),
    };

    handleClickContactButton({ appService });

    expect(appService.openUrl).toHaveBeenCalledWith(ROUTEVN_CONTACT_URL);
  });

  it("allows RouteVN pages through the Tauri opener", () => {
    const openerPermission = defaultCapability.permissions.find(
      (permission) => permission.identifier === "opener:allow-open-url",
    );

    expect(openerPermission.allow).toContainEqual({
      url: "https://routevn.com/*",
    });
    expect(openerPermission.allow).toContainEqual({
      url: "http://localhost:3003/*",
    });
  });

  it("allows every link on the page through the Tauri opener", () => {
    const { allow } = defaultCapability.permissions.find(
      (permission) => permission.identifier === "opener:allow-open-url",
    );
    const isAllowed = (href) =>
      allow.some(({ url }) =>
        url.endsWith("*") ? href.startsWith(url.slice(0, -1)) : href === url,
      );
    const { social, chatSupport, visualNovels } = selectViewData({
      state: createInitialState(),
      i18n: EN_I18N,
    });
    const hrefs = [...social, ...chatSupport].map(({ href }) => href);
    visualNovels.forEach(({ id }) => {
      const state = createInitialState();
      aboutStore.openVisualNovelMenu({ state }, { id, x: 0, y: 0 });
      hrefs.push(
        ...state.visualNovelMenu.items
          .filter(({ type }) => type === "item")
          .map(({ value }) => value),
      );
    });

    expect(hrefs).toHaveLength(social.length + chatSupport.length + 6);
    expect(hrefs.filter((href) => !isAllowed(href))).toEqual([]);
  });

  it("opens the chat support link for the clicked button", () => {
    const appService = {
      openUrl: vi.fn(),
    };
    const store = {
      selectChatSupport: ({ id }) =>
        selectChatSupport({ state: createInitialState() }, { id }),
    };

    handleClickChatSupportButton(
      { appService, store },
      { _event: { currentTarget: { dataset: { id: "telegram" } } } },
    );

    expect(appService.openUrl).toHaveBeenCalledWith("https://t.me/routevn");
  });
});

describe("about visual novel icons", () => {
  const createPage = ({ platform = "web", direction = "ltr" } = {}) => {
    const state = createInitialState();
    aboutStore.setPlatform({ state }, { platform });
    const store = {};
    Object.entries(aboutStore).forEach(([name, fn]) => {
      if (name !== "createInitialState") {
        store[name] = (payload) => fn({ state, i18n: EN_I18N }, payload);
      }
    });
    const deps = {
      store,
      render: vi.fn(),
      appService: {
        openUrl: vi.fn(),
        getDocumentDirection: () => direction,
      },
    };

    return {
      deps,
      menu: () => store.selectViewData().visualNovelMenu,
      clickIcon: (id) =>
        handleClickVisualNovelIcon(deps, {
          _event: {
            currentTarget: {
              dataset: { id },
              getBoundingClientRect: () => ({
                left: 24,
                right: 88,
                top: 500,
                bottom: 564,
              }),
            },
          },
        }),
    };
  };

  // The phone apps offer their own store only.
  it.each([
    ["web", ["RouteVN Reader", "Google Play", "App Store"]],
    ["tauri", ["RouteVN Reader", "Google Play", "App Store"]],
    ["android", ["RouteVN Reader", "Google Play"]],
    ["ios", ["RouteVN Reader", "App Store"]],
  ])("opens a menu with the options for %s", (platform, labels) => {
    const page = createPage({ platform });
    expect(page.menu()).toMatchObject({ isOpen: false, items: [] });

    page.clickIcon("makkuro");

    const [title, ...options] = page.menu().items;
    expect(page.menu().isOpen).toBe(true);
    expect(title).toEqual({
      type: "label",
      label: "Makkuro's Guide to RouteVN",
    });
    expect(options.map(({ type }) => type)).toEqual(labels.map(() => "item"));
    expect(options.map(({ label }) => label)).toEqual(labels);
    expect(page.deps.render).toHaveBeenCalledOnce();
    expect(page.deps.appService.openUrl).not.toHaveBeenCalled();
  });

  it.each([
    [
      "makkuro",
      "RouteVN Reader",
      "https://reader.routevn.com/p/OArHavpbFXDV03PR",
    ],
    [
      "makkuro",
      "Google Play",
      "https://play.google.com/store/apps/details?id=com.routevn.makkurovn",
    ],
    ["makkuro", "App Store", "https://apps.apple.com/app/id6834464149"],
    [
      "masshiro",
      "RouteVN Reader",
      "https://reader.routevn.com/p/60wjznCcld1Jt7yy",
    ],
    [
      "masshiro",
      "Google Play",
      "https://play.google.com/store/apps/details?id=com.routevn.masshirovn",
    ],
    ["masshiro", "App Store", "https://apps.apple.com/app/id6839591679"],
  ])("opens %s in %s and closes the menu", (id, label, href) => {
    const page = createPage();
    page.clickIcon(id);

    handleVisualNovelMenuItemClick(page.deps, {
      _event: {
        detail: {
          item: page.menu().items.find((item) => item.label === label),
        },
      },
    });

    expect(page.deps.appService.openUrl).toHaveBeenCalledExactlyOnceWith(href);
    expect(page.menu().isOpen).toBe(false);
  });

  it("closes the menu without opening anything", () => {
    const page = createPage();
    page.clickIcon("masshiro");

    handleVisualNovelMenuClose(page.deps);

    expect(page.menu()).toMatchObject({ isOpen: false, items: [] });
    expect(page.deps.appService.openUrl).not.toHaveBeenCalled();
  });

  it.each([
    ["ltr", 24],
    ["rtl", 88],
  ])("opens the menu below the icon's inline start in %s", (direction, x) => {
    const page = createPage({ direction });
    page.clickIcon("masshiro");

    expect(page.menu()).toMatchObject({ x, y: 564 });
  });
});
