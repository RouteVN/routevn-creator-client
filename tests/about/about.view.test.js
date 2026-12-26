import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import yaml from "js-yaml";
import { parseAndRender } from "jempl";
import {
  createInitialState,
  selectViewData,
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
  const render = ({ uiConfig, i18n = EN_I18N }) => {
    const state = createInitialState();
    setUiConfig({ state }, { uiConfig });
    return renderViewYaml(
      "src/pages/about/about.view.yaml",
      selectViewData({ state, i18n }),
    );
  };
  const pointer = { id: "normal", inputMode: "pointer" };
  const touch = { id: "touch", inputMode: "touch" };

  it.each([
    ["pointer", pointer],
    ["touch", touch],
  ])(
    "shows a card for each visual novel after everything else, for %s",
    (_, uiConfig) => {
      const [before, section] = render({ uiConfig }).split(
        "Visual Novels by RouteVN",
      );

      expect(before).toContain("Contact Us");
      expect(before).toContain("Telegram");
      expect(
        [...section.matchAll(/ data-id="([^"]+)"/g)].map(([, id]) => id),
      ).toEqual(["makkuro", "masshiro"]);
      // Each card shows the icon, then the title, which also names the button.
      expect(section).toMatch(
        /<button[^>]*data-id="makkuro"[^>]*><img[^>]*makkuros-guide-to-routevn-icon[^>]*><rtgl-text[^>]*>Makkuro&#39;s Guide to RouteVN<\/rtgl-text><\/button>/,
      );
      expect(section).toMatch(
        /<button[^>]*data-id="masshiro"[^>]*><img[^>]*masshiros-guide-to-routevn-icon[^>]*><rtgl-text[^>]*>Masshiro&#39;s Guide to RouteVN<\/rtgl-text><\/button>/,
      );
    },
  );

  it("offers the destinations only after a click", () => {
    const html = render({ uiConfig: pointer });

    expect(html).not.toContain("RouteVN Reader");
    expect(html).not.toContain("Google Play");
    expect(html).not.toContain("App Store");
  });

  it("uses icons that ship with the app", () => {
    const html = render({ uiConfig: pointer });
    const { visualNovels } = selectViewData({
      state: createInitialState(),
      i18n: EN_I18N,
    });

    visualNovels.forEach(({ iconUrl }) => {
      expect(html).toContain(`src="${iconUrl}"`);
      expect(
        existsSync(new URL(`../../static${iconUrl}`, import.meta.url)),
      ).toBe(true);
    });
  });

  it("translates the section title", () => {
    expect(render({ uiConfig: touch, i18n: AR_I18N })).toContain(
      AR_I18N.aboutPage.visualNovelsTitle,
    );
  });
});
