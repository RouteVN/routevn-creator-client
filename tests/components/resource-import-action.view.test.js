import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createInitialState,
  selectViewData,
} from "../../src/components/resourceImportAction/resourceImportAction.store.js";
import { renderedElementIds, renderViewYaml } from "../support/renderView.js";

const VIEW_PATH =
  "src/components/resourceImportAction/resourceImportAction.view.yaml";

const renderToolbarAction = (props) =>
  renderViewYaml(
    VIEW_PATH,
    selectViewData({ state: createInitialState(), props, i18n: {} }),
  );

describe("resourceImportAction.view", () => {
  it("shows only the Asset Store button when the page has no other actions", () => {
    const html = renderToolbarAction({});

    expect(renderedElementIds(html)).toEqual(["storeButton", "importDialog"]);
    expect(html).toContain('pre="store"');
    expect(html).toContain('aria-label="Asset Store"');
    expect(html).toContain('aria-haspopup="dialog"');
  });

  // On wide layouts the Asset Store button comes after Zoom and Filter. On
  // narrow layouts those move into the three-dot menu, so the button comes
  // after the menu and stays at the trailing end on both.
  it("puts the Asset Store button after the three-dot menu", () => {
    const html = renderToolbarAction({
      additionalMenuItems: [
        { label: "Zoom", type: "item", value: "zoom" },
        { label: "Filter", type: "item", value: "filter" },
      ],
    });

    expect(renderedElementIds(html)).toEqual([
      "menuButton",
      "storeButton",
      "menu",
      "importDialog",
    ]);
    expect(html).toContain('pre="ellipsis"');
    expect(html).toContain('aria-haspopup="menu"');
  });

  it("shows only the three-dot menu when the Asset Store is turned off", () => {
    const html = renderToolbarAction({
      showImport: false,
      additionalMenuItems: [{ label: "Filter", type: "item", value: "filter" }],
    });

    expect(renderedElementIds(html)).toEqual([
      "menuButton",
      "menu",
      "importDialog",
    ]);
  });

  it("ships the storefront icon the button uses", () => {
    expect(existsSync(new URL("../../svg/store.svg", import.meta.url))).toBe(
      true,
    );
  });
});
