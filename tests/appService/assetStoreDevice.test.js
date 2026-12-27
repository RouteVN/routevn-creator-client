import { afterEach, describe, expect, it, vi } from "vitest";
import Subject from "../../src/deps/subject.js";
import { createAppServiceCore } from "../../src/deps/services/shared/appServiceCore.js";

const DEVICE_ID = "123456789ABC123456789ABC";
const WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

const respond = (result) =>
  new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));

const packResult = {
  assetPack: {
    id: "AsPkPackOne00001",
    data: {
      title: "Pack One",
      pricing: { type: "FREE" },
      assetCounts: { IMAGES: 1 },
    },
  },
  creator: { id: "Cr8rCreatorOne01", name: "Creator One" },
  files: [],
  manifest: { schema: "routevn.import-pack.v3" },
  mediaFiles: [],
};

const downloadResult = {
  versionName: "1.0.0",
  downloadUrl: "https://uploads.example/FiPackPackage001?X-Amz-Signature=abc",
  expiresAt: 1786579800000,
  size: 100,
  directoryOffset: 60,
  directorySize: 40,
};

const templateResult = {
  projectTemplate: {
    id: "Tp1TemplateOne01",
    data: {
      title: "Template One",
      resolution: { width: 1920, height: 1080 },
      pricing: { type: "FREE" },
    },
  },
  creator: { id: "Cr8rCreatorOne01", name: "Creator One" },
  files: [],
};

const RESULTS = {
  "assetStore.listAssetPacks": { items: [], files: [], nextCursor: null },
  "assetStore.getAssetPackDownloadUrl": downloadResult,
  "assetStore.getProjectTemplateById": templateResult,
};

const answer = async (_url, request) =>
  respond(RESULTS[JSON.parse(request.body).method] ?? packResult);

// The app as each platform starts it, with the app database already holding
// the device ID it made for update checks, in English unless `uiLanguage`
// names another of the app's locales.
const startApp = ({ platform, distribution, userAgent, uiLanguage = "en" }) => {
  const fetchImpl = vi.fn(answer);
  vi.stubGlobal("fetch", fetchImpl);
  vi.stubGlobal("navigator", {
    languages: ["ja-JP"],
    language: "ja-JP",
    userAgent,
    maxTouchPoints: platform === "web" ? 5 : 0,
  });
  const values = new Map([["deviceId", DEVICE_ID]]);
  const globalUI = { showToast: vi.fn() };
  const appService = createAppServiceCore({
    db: {
      get: async (key) => values.get(key) ?? null,
      set: async (key, value) => values.set(key, value),
      getOrSet: async (key, value) => {
        if (!values.has(key)) values.set(key, value);
        return values.get(key);
      },
    },
    subject: new Subject(),
    projectService: { getEnsuredProjectId: () => undefined },
    router: { getPathName: () => "/projects", getPayload: () => ({}) },
    globalUI,
    appVersion: "1.22.1",
    platform,
    distribution,
  });
  appService.setAppLocaleUsageProvider(() => ({
    uiLanguage,
    uiLanguageSource: "selected",
  }));
  const sent = () =>
    fetchImpl.mock.calls.map(([, request]) => JSON.parse(request.body).params);
  return { appService, globalUI, sent };
};

afterEach(() => vi.unstubAllGlobals());

describe("asset store views and downloads", () => {
  it.each(["web", "tauri"])(
    "requests a category without a resource type on %s",
    async (platform) => {
      const { appService, sent } = startApp({ platform, userAgent: WINDOWS });
      await appService.listAssetStorePacks({ categories: ["backgroundMusic"] });
      expect(sent()).toMatchObject([
        {
          categories: ["backgroundMusic"],
          assetTypes: null,
          pricingType: "FREE",
        },
      ]);
    },
  );

  it.each(["web", "tauri"])(
    "keeps multiple categories in one search through the %s service",
    async (platform) => {
      const { appService, sent } = startApp({ platform, userAgent: WINDOWS });
      await appService.listAssetStorePacks({
        query: "  Door ",
        categories: ["soundEffects", "itemsProps"],
        cursor: "next",
      });
      expect(sent()).toEqual([
        {
          query: "Door",
          categories: ["itemsProps", "soundEffects"],
          assetTypes: null,
          pricingType: "FREE",
          page: { cursor: "next", limit: 20 },
        },
      ]);
    },
  );

  it("aborts only the profile request whose dialog closed", async () => {
    const { appService, sent } = startApp({
      platform: "web",
      userAgent: WINDOWS,
    });
    const signals = [];
    const creatorId = "Cr8rCreatorOne01";
    const fetchPage = (_url, { signal }) => {
      signals.push(signal);
      return new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
      });
    };
    vi.mocked(fetch).mockImplementation(fetchPage);
    const first = appService.getAssetStoreCreator({
      creatorId,
      requestId: "first",
    });
    const second = appService.getAssetStoreCreator({
      creatorId,
      requestId: "second",
      cursor: "next",
    });
    expect(sent()).toEqual([
      { creatorId },
      { creatorId, page: { cursor: "next", limit: 100 } },
    ]);
    appService.cancelAssetStoreCreator({ requestId: "second" });
    expect(signals[1].aborted).toBe(true);
    expect(signals[0].aborted).toBe(false);
    appService.cancelAssetStoreCreator({ requestId: "first" });
    await expect(second).rejects.toMatchObject({
      code: "asset_store_unavailable",
    });
    await expect(first).rejects.toMatchObject({
      code: "asset_store_unavailable",
    });
  });

  it("names the desktop app, its channel and its version on a pack's view", async () => {
    const { appService, sent } = startApp({
      platform: "tauri",
      distribution: "steam",
      userAgent: WINDOWS,
    });

    await appService.getAssetStorePack({ assetPackId: "AsPkPackOne00001" });

    expect(sent()).toEqual([
      {
        assetPackId: "AsPkPackOne00001",
        language: "en",
        device: {
          id: DEVICE_ID,
          language: "ja",
          uiLanguage: "en",
          os: "windows",
          formFactor: "desktop",
          client: "desktopApp",
          channel: "steam",
          app: "routevn-creator",
          appVersion: "1.22.1",
        },
      },
    ]);
  });

  // The store may send what a page shows, such as its license's labels, in
  // that language.
  it("names the app's language on a pack's and a template's page", async () => {
    const { appService, sent } = startApp({
      platform: "tauri",
      distribution: "direct",
      userAgent: WINDOWS,
      uiLanguage: "zh-hans",
    });

    await appService.getAssetStorePack({ assetPackId: "AsPkPackOne00001" });
    await appService.getProjectTemplate({ templateId: "Tp1TemplateOne01" });
    await appService.getAssetStorePackDownload({
      assetPackId: "AsPkPackOne00001",
      countDownload: true,
    });

    expect(sent().map(({ language }) => language)).toEqual([
      "zh-Hans",
      "zh-Hans",
      undefined,
    ]);
    // The device's facts keep the app's own name for it.
    expect(sent()[0].device.uiLanguage).toBe("zh-hans");
  });

  it("names the web client, with no channel, on a pack's view", async () => {
    const { appService, sent } = startApp({
      platform: "web",
      userAgent: IPHONE,
    });

    await appService.getAssetStorePack({ assetPackId: "AsPkPackOne00001" });

    expect(sent()[0].device).toEqual({
      id: DEVICE_ID,
      language: "ja",
      uiLanguage: "en",
      os: "ios",
      formFactor: "phone",
      client: "web",
      app: "routevn-creator",
      appVersion: "1.22.1",
    });
  });

  it("sends the device when an import starts, which counts one download", async () => {
    const { appService, sent } = startApp({
      platform: "tauri",
      distribution: "direct",
      userAgent: WINDOWS,
    });

    const download = await appService.getAssetStorePackDownload({
      assetPackId: "AsPkPackOne00001",
      countDownload: true,
    });

    expect(download).toMatchObject({ url: downloadResult.downloadUrl });
    expect(sent()).toEqual([
      {
        assetPackId: "AsPkPackOne00001",
        device: {
          id: DEVICE_ID,
          language: "ja",
          uiLanguage: "en",
          os: "windows",
          formFactor: "desktop",
          client: "desktopApp",
          channel: "direct",
          app: "routevn-creator",
          appVersion: "1.22.1",
        },
      },
    ]);
  });

  it.each([
    [
      "the desktop app",
      { platform: "tauri", distribution: "steam", userAgent: WINDOWS },
      {
        os: "windows",
        formFactor: "desktop",
        client: "desktopApp",
        channel: "steam",
      },
    ],
    [
      "the web app",
      { platform: "web", userAgent: IPHONE },
      { os: "ios", formFactor: "phone", client: "web" },
    ],
  ])(
    "counts a click of a creator's link in %s with the facts a view sends",
    async (_app, start, facts) => {
      const { appService, sent } = startApp(start);

      await appService.recordAssetStoreCreatorLinkClick({
        creatorId: "Cr8rCreatorOne01",
        url: "https://studio.example",
      });

      expect(sent()).toEqual([
        {
          creatorId: "Cr8rCreatorOne01",
          url: "https://studio.example",
          device: {
            id: DEVICE_ID,
            language: "ja",
            uiLanguage: "en",
            ...facts,
            app: "routevn-creator",
            appVersion: "1.22.1",
          },
        },
      ]);
    },
  );

  // An older or unreachable store must not get in the way of the link.
  it.each([
    [
      "is offline",
      async () => Promise.reject(new TypeError("Failed to fetch")),
    ],
    [
      "does not know the method",
      async () =>
        new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            error: { code: -32601, message: "Method not found" },
          }),
        ),
    ],
  ])(
    "shows nothing when a click can't be counted: the store %s",
    async (_reason, answerClick) => {
      const { appService, globalUI } = startApp({
        platform: "tauri",
        distribution: "direct",
        userAgent: WINDOWS,
      });
      const fetchImpl = vi.fn(answerClick);
      vi.stubGlobal("fetch", fetchImpl);

      await expect(
        appService.recordAssetStoreCreatorLinkClick({
          creatorId: "Cr8rCreatorOne01",
          url: "https://studio.example",
        }),
      ).resolves.toBeUndefined();

      expect(globalUI.showToast).not.toHaveBeenCalled();
    },
  );

  it("sends no device when an import only needs a fresh package URL", async () => {
    const { appService, sent } = startApp({
      platform: "web",
      userAgent: IPHONE,
    });

    await appService.getAssetStorePackDownload({
      assetPackId: "AsPkPackOne00001",
    });

    expect(sent()).toEqual([{ assetPackId: "AsPkPackOne00001" }]);
  });
});
