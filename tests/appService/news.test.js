import { afterEach, describe, expect, it, vi } from "vitest";
import Subject from "../../src/deps/subject.js";
import { createAppServiceCore } from "../../src/deps/services/shared/appServiceCore.js";
import {
  createDb,
  createFeed,
  createPost,
  settle,
} from "../news/newsHarness.js";

const WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

// The app as each platform starts it, in English unless `uiLanguage` names
// another of its languages.
const startApp = async ({
  platform,
  userAgent,
  appVersion = "1.22.1",
  uiLanguage = "en",
}) => {
  const fetchImpl = vi.fn(async (_url, _request) =>
    Response.json({
      jsonrpc: "2.0",
      id: 1,
      result: { status: "CHANGED", ...createFeed([createPost("one")]) },
    }),
  );
  vi.stubGlobal("fetch", fetchImpl);
  vi.stubGlobal("navigator", { languages: [uiLanguage], userAgent });
  const appService = createAppServiceCore({
    db: createDb(),
    subject: new Subject(),
    projectService: { getEnsuredProjectId: () => undefined },
    router: { getPathName: () => "/projects", getPayload: () => ({}) },
    globalUI: { showToast: vi.fn() },
    appVersion,
    platform,
  });
  appService.setAppLocaleUsageProvider(() => ({
    uiLanguage,
    uiLanguageSource: "selected",
  }));
  await appService.initUserConfig();
  await appService.refreshNews();
  await settle();
  const [url, request] = fetchImpl.mock.calls.at(-1);
  return { appService, params: JSON.parse(request.body).params, url };
};

afterEach(() => vi.unstubAllGlobals());

describe("news in the app service", () => {
  it.each([
    ["tauri", WINDOWS, "windows"],
    ["ios", IPHONE, "ios"],
    ["android", "Mozilla/5.0 (Linux; Android 15)", "android"],
    ["web", WINDOWS, "web"],
  ])("asks for the news of the %s app", async (platform, userAgent, name) => {
    const { appService, params, url } = await startApp({ platform, userAgent });

    expect(url).toMatch(/\/news\/rpc$/);
    expect(params).toEqual({
      client: { platform: name, version: "1.22.1" },
      language: "en",
      knownFeedHash: null,
    });
    expect(appService.getNews().feed.posts).toHaveLength(1);
  });

  it("asks in the app's language", async () => {
    const { params } = await startApp({
      platform: "tauri",
      userAgent: WINDOWS,
      uiLanguage: "zh-hans",
    });
    expect(params.language).toBe("zh-hans");
  });

  it("gets the news for every version in a build without one", async () => {
    const { params } = await startApp({
      platform: "tauri",
      userAgent: WINDOWS,
      appVersion: "dev",
    });
    expect(params.client.version).toBe("0.0.0");
  });
});
