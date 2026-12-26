import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { ROUTEVN_CONTACT_URL } from "../../src/internal/routevnUrls.js";
import {
  handleClickChatSupportButton,
  handleClickContactButton,
  handleClickVisualNovelLink,
  handleCheckForUpdates,
  handleBeforeMount,
} from "../../src/pages/about/about.handlers.js";
import {
  createInitialState,
  selectChatSupport,
  selectViewData,
  selectVisualNovelLink,
} from "../../src/pages/about/about.store.js";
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

    expect(
      [...social, ...chatSupport, ...visualNovels.flatMap(({ links }) => links)]
        .map(({ href }) => href)
        .filter((href) => !isAllowed(href)),
    ).toEqual([]);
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

  it.each([
    ["makkuro-reader", "https://reader.routevn.com/p/OArHavpbFXDV03PR"],
    [
      "makkuro-google-play",
      "https://play.google.com/store/apps/details?id=com.routevn.makkurovn",
    ],
    ["makkuro-app-store", "https://apps.apple.com/app/id6834464149"],
    ["masshiro-reader", "https://reader.routevn.com/p/60wjznCcld1Jt7yy"],
    [
      "masshiro-google-play",
      "https://play.google.com/store/apps/details?id=com.routevn.masshirovn",
    ],
    ["masshiro-app-store", "https://apps.apple.com/app/id6839591679"],
  ])("opens the visual novel link %s", (id, href) => {
    const appService = {
      openUrl: vi.fn(),
    };
    const store = {
      selectVisualNovelLink: (payload) =>
        selectVisualNovelLink({ state: createInitialState() }, payload),
    };

    handleClickVisualNovelLink(
      { appService, store },
      { _event: { currentTarget: { dataset: { id } } } },
    );

    expect(appService.openUrl).toHaveBeenCalledExactlyOnceWith(href);
  });
});
