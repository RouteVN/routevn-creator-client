// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { createComponent, createI18nRuntime } from "@rettangoli/fe";
import yaml from "js-yaml";
import { parse } from "jempl";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import * as handlers from "../../src/components/resource-import-dialog/resource-import-dialog.handlers.js";
import * as store from "../../src/components/resource-import-dialog/resource-import-dialog.store.js";
import { createAssetStoreClient } from "../../src/deps/clients/assetStoreClient.js";
import Subject from "../../src/deps/subject.js";

const readYaml = (path) =>
  yaml.load(readFileSync(new URL(path, import.meta.url), "utf8"));

// The dialog reads its text from the i18n runtime the app sets up.
const i18nRuntime = createI18nRuntime({
  defaultLocale: "en",
  locales: ["en"],
  initialCatalogs: { en: readYaml("../../src/i18n/en.yaml") },
});

const view = readYaml(
  "../../src/components/resource-import-dialog/resource-import-dialog.view.yaml",
);
view.template = parse(view.template);
const schema = readYaml(
  "../../src/components/resource-import-dialog/resource-import-dialog.schema.yaml",
);

// Tests set the asset store calls they need on this.
const appService = {};
const projectService = {
  cancelResourceImport() {},
  discardResourceImportPlan() {},
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const creator = { id: "creator-1", name: "Creator One" };
const card = (id, title) => ({
  id,
  title,
  summary: "",
  assetCounts: [{ assetType: "IMAGES", count: 2 }],
  assetCount: 2,
  categories: [],
  creator,
});

beforeAll(() => {
  globalThis.CSSStyleSheet = class CSSStyleSheet {
    replaceSync() {}
  };
  customElements.define(
    "rvn-resource-import-dialog-categories-test",
    createComponent(
      { handlers, schema, store, view },
      {
        appService,
        projectService,
        subject: new Subject(),
        browserEventsClient: { getViewportWidth: () => 1280 },
        __rtglI18nRuntime: i18nRuntime,
      },
    ),
  );
});

afterEach(() => {
  for (const key of Object.keys(appService)) delete appService[key];
  delete projectService.createResourceImportPlan;
  document.body.replaceChildren();
});

// The store list after its first page, offering `availableCategories`.
const showCatalog = ({ packs, availableCategories }) => {
  const dialog = document.createElement(
    "rvn-resource-import-dialog-categories-test",
  );
  document.body.append(dialog);
  dialog.store.startCatalogLoad({ requestId: "request-1" });
  dialog.store.setCatalogPage({ packs, availableCategories });
  dialog.render();
  return dialog;
};

// Each chip in `container` as its label and whether it is pressed.
const readChips = (container) =>
  [...container.querySelectorAll("button.categoryChip")].map((chip) => ({
    label: chip.textContent.trim(),
    pressed: chip.getAttribute("aria-pressed"),
    check: chip.querySelector("rtgl-tag").getAttribute("pre"),
  }));

describe("resource-import-dialog categories", () => {
  it("offers a chip for each category the store's packs carry, in the side panel and in the phone row", () => {
    const dialog = showCatalog({
      packs: [card("pack-1", "Pack One")],
      availableCategories: ["backgrounds", "itemsProps", "backgroundMusic"],
    });
    const root = dialog.shadowRoot;

    const panel = root.querySelector("#storeCategories");
    expect(panel.getAttribute("role")).toBe("group");
    expect(panel.getAttribute("aria-label")).toBe("Categories");
    expect(panel.textContent).toContain("Categories");
    const unpressed = [
      { label: "Backgrounds", pressed: "false", check: null },
      { label: "Items & Props", pressed: "false", check: null },
      { label: "Background Music", pressed: "false", check: null },
    ];
    expect(readChips(panel)).toEqual(unpressed);
    // Each chip is a button, so Tab reaches it and Enter or Space presses it.
    for (const chip of panel.querySelectorAll("button.categoryChip")) {
      expect(chip.getAttribute("type")).toBe("button");
    }

    // Phones show the same chips in a row under the header instead.
    const row = root.querySelector("#storeCategoryRow");
    expect(row.hasAttribute("hide")).toBe(true);
    expect(row.hasAttribute("md-show")).toBe(true);
    expect(row.hasAttribute("sh")).toBe(true);
    expect(row.getAttribute("aria-label")).toBe("Categories");
    expect(readChips(row)).toEqual(unpressed);
  });

  it("shows no chips when the store's packs carry no categories", () => {
    const dialog = showCatalog({
      packs: [card("pack-1", "Pack One")],
      availableCategories: [],
    });

    expect(dialog.shadowRoot.querySelector("#storeCategories")).toBeNull();
    expect(dialog.shadowRoot.querySelector("#storeCategoryRow")).toBeNull();
    expect(dialog.shadowRoot.querySelector("button.categoryChip")).toBeNull();
    expect(dialog.shadowRoot.querySelector("[data-pack-id]")).not.toBeNull();
  });

  it("loads the packs of a chip's category when it is pressed, and shows it pressed, with a check", async () => {
    const offered = ["backgrounds", "characters", "voice"];
    appService.listAssetStorePacks = vi.fn(async () => ({
      packs: [card("pack-2", "Pack Two")],
      availableCategories: offered,
    }));
    const dialog = showCatalog({
      packs: [card("pack-1", "Pack One")],
      availableCategories: offered,
    });
    const root = dialog.shadowRoot;

    root.querySelector("#storeCategoryChip1").click();
    expect(appService.listAssetStorePacks).toHaveBeenCalledWith({
      cursor: undefined,
      query: "",
      categories: ["characters"],
    });
    await settle();

    expect(
      [...root.querySelectorAll("[data-pack-id]")].map(
        (packCard) => packCard.dataset.packId,
      ),
    ).toEqual(["pack-2"]);
    const pressed = [
      { label: "Backgrounds", pressed: "false", check: null },
      { label: "Characters", pressed: "true", check: "check" },
      { label: "Voice", pressed: "false", check: null },
    ];
    expect(readChips(root.querySelector("#storeCategories"))).toEqual(pressed);
    expect(readChips(root.querySelector("#storeCategoryRow"))).toEqual(pressed);

    // The phone row's chip works the same: Voice joins the choice.
    root.querySelector("#storeCategoryRowChip2").click();
    expect(appService.listAssetStorePacks).toHaveBeenLastCalledWith({
      cursor: undefined,
      query: "",
      categories: ["characters", "voice"],
    });
  });

  it("says when no pack is in the chosen categories, and Clear Categories shows every pack again", async () => {
    const offered = ["backgrounds", "voice"];
    appService.listAssetStorePacks = vi.fn(async () => ({
      packs: [],
      availableCategories: offered,
    }));
    const dialog = showCatalog({
      packs: [card("pack-1", "Pack One")],
      availableCategories: offered,
    });
    const root = dialog.shadowRoot;

    root.querySelector("#storeCategoryChip1").click();
    await settle();

    const noResults = root.querySelector("#storeNoResults");
    expect(noResults.textContent).toContain(
      "No asset packs match the selected categories.",
    );
    const clearButton = root.querySelector("#storeCategoriesClearButton");
    expect(clearButton.textContent.trim()).toBe("Clear Categories");

    appService.listAssetStorePacks.mockResolvedValueOnce({
      packs: [card("pack-1", "Pack One")],
      availableCategories: offered,
    });
    clearButton.click();
    expect(appService.listAssetStorePacks).toHaveBeenLastCalledWith({
      cursor: undefined,
      query: "",
      categories: [],
    });
    await settle();
    expect(root.querySelector("#storeNoResults")).toBeNull();
    expect(root.querySelector("[data-pack-id]")).not.toBeNull();
    expect(
      readChips(root.querySelector("#storeCategories")).map(
        (chip) => chip.pressed,
      ),
    ).toEqual(["false", "false"]);
  });

  it("shows a pack's categories in its info, as the store client reads them, and none for a pack without", async () => {
    // The asset store answers Pack One's details with its categories, one
    // the app does not know among them, and Pack Two's with none.
    const categoriesById = {
      "pack-1": ["soundEffects", "laterCategory", "backgrounds"],
    };
    const assetStore = createAssetStoreClient({
      url: "http://127.0.0.1:3100/asset-store/rpc",
      fetchImpl: async (url, { body }) => {
        const { id, params } = JSON.parse(body);
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id,
            result: {
              assetPack: {
                id: params.assetPackId,
                data: {
                  title: params.assetPackId,
                  pricing: { type: "FREE" },
                  assetCounts: { IMAGES: 2 },
                  categories: categoriesById[params.assetPackId],
                },
              },
              creator,
              files: [],
              manifest: { schema: "routevn.import-pack.v3" },
              mediaFiles: [],
            },
          }),
        );
      },
    });
    appService.getAssetStorePack = ({ assetPackId }) =>
      assetStore.getAssetPackById({ assetPackId });
    projectService.createResourceImportPlan = vi.fn(
      () => new Promise(() => {}),
    );
    const dialog = showCatalog({
      packs: [card("pack-1", "Pack One"), card("pack-2", "Pack Two")],
      availableCategories: ["backgrounds"],
    });
    const root = dialog.shadowRoot;

    root
      .querySelector('[data-pack-id="pack-1"]')
      .dispatchEvent(
        new MouseEvent("click", { bubbles: true, composed: true }),
      );
    // The card carries no categories, so the row waits for the details.
    expect(root.querySelector("#packCategories")).toBeNull();
    await settle();

    const categories = root.querySelector("#packInfo #packCategories");
    expect(
      [...categories.querySelectorAll("rtgl-text")].map((text) =>
        text.textContent.trim(),
      ),
    ).toEqual(["Categories", "Backgrounds, Sound Effects"]);

    root
      .querySelector("#packBackButton")
      .dispatchEvent(
        new MouseEvent("click", { bubbles: true, composed: true }),
      );
    root
      .querySelector('[data-pack-id="pack-2"]')
      .dispatchEvent(
        new MouseEvent("click", { bubbles: true, composed: true }),
      );
    await settle();

    expect(root.querySelector("#packInfo")).not.toBeNull();
    expect(root.querySelector("#packCategories")).toBeNull();
  });
});
