import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import yaml from "js-yaml";
import { parseAndRender } from "jempl";
import {
  createInitialState,
  selectViewData,
  setPlatform,
  setUiConfig,
} from "../../src/pages/about/about.store.js";
import { resolveUpdatesEnabled } from "../../src/internal/updates.js";
import { AR_I18N, EN_I18N } from "../support/i18n.js";
import { renderViewYaml } from "../support/renderView.js";

const view = yaml.load(
  readFileSync(
    new URL("../../src/pages/about/about.view.yaml", import.meta.url),
    "utf8",
  ),
);

describe("About update capability", () => {
  it.each([
    { platform: "android", supported: true, visible: true },
    { platform: "android", supported: false, visible: false },
    { platform: "tauri", supported: true, visible: true },
    {
      platform: "tauri",
      supported: true,
      updatesEnabled: false,
      visible: false,
    },
    { platform: "web", supported: true, visible: false },
  ])(
    "renders update controls for $platform with support $supported and override $updatesEnabled",
    ({ platform, supported, updatesEnabled, visible }) => {
      const state = createInitialState();
      state.platform = platform;
      state.isTouchMode = platform === "android";
      state.updatesEnabled = resolveUpdatesEnabled({
        appService: { getPlatform: () => platform },
        updaterService: { isSupported: () => supported },
        updatesEnabled,
      });
      const template = JSON.stringify(
        parseAndRender(view.template, selectViewData({ state, i18n: EN_I18N })),
      );
      expect(template.includes("#checkUpdateButton")).toBe(visible);
    },
  );
});

describe("About visual novels", () => {
  const render = ({ platform, uiConfig, i18n = EN_I18N }) => {
    const state = createInitialState();
    setPlatform({ state }, { platform });
    setUiConfig({ state }, { uiConfig });
    const viewData = selectViewData({ state, i18n });
    return {
      viewData,
      html: renderViewYaml("src/pages/about/about.view.yaml", viewData),
    };
  };
  const linkIds = (html) =>
    [...html.matchAll(/data-id="((?:makkuro|masshiro)-[^"]+)"/g)].map(
      ([, id]) => id,
    );
  const pointer = { id: "normal", inputMode: "pointer" };
  const touch = { id: "touch", inputMode: "touch" };

  // The phone apps link to their own store only.
  it.each([
    ["web", pointer, ["reader", "google-play", "app-store"]],
    ["web", touch, ["reader", "google-play", "app-store"]],
    ["tauri", pointer, ["reader", "google-play", "app-store"]],
    ["android", touch, ["reader", "google-play"]],
    ["ios", touch, ["reader", "app-store"]],
  ])("offers the links for %s", (platform, uiConfig, destinations) => {
    const { html } = render({ platform, uiConfig });

    expect(linkIds(html)).toEqual([
      ...destinations.map((destination) => `makkuro-${destination}`),
      ...destinations.map((destination) => `masshiro-${destination}`),
    ]);
    expect(html.includes("Google Play")).toBe(
      destinations.includes("google-play"),
    );
    expect(html.includes("App Store")).toBe(destinations.includes("app-store"));
  });

  it("shows each visual novel's title and a cover that ships with the app", () => {
    const { viewData, html } = render({ platform: "web", uiConfig: pointer });

    expect(html).toContain("Visual Novels by RouteVN");
    expect(viewData.visualNovels.map(({ title }) => title)).toEqual([
      "Makkuro's Guide to RouteVN",
      "Masshiro's Guide to RouteVN",
    ]);
    viewData.visualNovels.forEach(({ coverUrl }) => {
      expect(html).toContain(`src="${coverUrl}"`);
      expect(
        existsSync(new URL(`../../static${coverUrl}`, import.meta.url)),
      ).toBe(true);
    });
  });

  it("translates the section title and keeps the brand names", () => {
    const { html } = render({
      platform: "web",
      uiConfig: touch,
      i18n: AR_I18N,
    });

    expect(html).toContain(AR_I18N.aboutPage.visualNovelsTitle);
    expect(html).toContain("RouteVN Reader");
  });
});
