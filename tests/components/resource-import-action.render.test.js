// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { createComponent, createI18nRuntime } from "@rettangoli/fe";
import yaml from "js-yaml";
import { parse } from "jempl";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import * as dialogHandlers from "../../src/components/resource-import-dialog/resource-import-dialog.handlers.js";
import * as dialogStore from "../../src/components/resource-import-dialog/resource-import-dialog.store.js";
import * as actionHandlers from "../../src/components/resourceImportAction/resourceImportAction.handlers.js";
import * as actionStore from "../../src/components/resourceImportAction/resourceImportAction.store.js";
import { renderViewYaml } from "../support/renderView.js";
import Subject from "../../src/deps/subject.js";

const i18nRuntime = createI18nRuntime({
  defaultLocale: "en",
  locales: ["en"],
  initialCatalogs: { en: yaml.load(readFileSync("src/i18n/en.yaml", "utf8")) },
});
const appService = {};
const projectService = {};
const mountComponent = (name, handlers, store, methods) => {
  const read = (type) => {
    const file = `../../src/components/${name}/${name}.${type}.yaml`;
    return yaml.load(readFileSync(new URL(file, import.meta.url), "utf8"));
  };
  const view = read("view");
  view.template = parse(view.template);
  const schema = read("schema");
  customElements.define(
    schema.componentName,
    createComponent(
      { handlers, methods, schema, store, view },
      {
        appService,
        projectService,
        __rtglI18nRuntime: i18nRuntime,
        subject: new Subject(),
      },
    ),
  );
};

beforeAll(async () => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
  globalThis.CSSStyleSheet = class CSSStyleSheet {
    replaceSync() {}
  };
  mountComponent("resource-import-dialog", dialogHandlers, dialogStore);
  mountComponent("resourceImportAction", actionHandlers, actionStore);
  for (const name of [
    "mediaResourcesView",
    "catalogResourcesView",
    "charactersResourcesView",
    "textStyleResourcesView",
    "groupVariablesView",
  ]) {
    const handlers = await import(
      `../../src/components/${name}/${name}.handlers.js`
    );
    const store = await import(`../../src/components/${name}/${name}.store.js`);
    const methods =
      name === "charactersResourcesView"
        ? undefined
        : await import(`../../src/components/${name}/${name}.methods.js`);
    mountComponent(name, handlers, store, methods);
  }
});

afterEach(() => document.body.replaceChildren());

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const resourceAction = (page, showMobileTopTabs) => {
  if (page && page !== "other") {
    const template = document.createElement("template");
    template.innerHTML = renderViewYaml(`src/pages/${page}/${page}.view.yaml`, {
      showMobileTopTabs,
    });
    const toolbar = template.content.querySelector(
      "rvn-media-resources-view,rvn-catalog-resources-view,rvn-characters-resources-view,rvn-text-style-resources-view,rvn-group-variables-view",
    );
    document.body.append(toolbar);
    return toolbar.shadowRoot.querySelector("rvn-resource-import-action");
  }
  const action = document.createElement("rvn-resource-import-action");
  if (page) action.setAttribute("store-context", page);
  document.body.append(action);
  return action;
};
const openStore = async (action = resourceAction()) => {
  action.shadowRoot.querySelector("#storeButton").click();
  const root = action.shadowRoot.querySelector("#importDialog").shadowRoot;
  const find = (selector) => root.querySelector(selector);
  await vi.waitFor(() => expect(find("#dialog[open]")).not.toBeNull());
  return { root, find };
};

const pack = (id) => ({
  id,
  title: id,
  creator: { id: "one", name: "Creator One" },
});

describe("Asset Store from the resource toolbar", () => {
  it.each([
    ["characters", "characters", "Characters"],
    ["characterSprites", "characters", "Characters"],
    ["fonts", "fonts", "Fonts"],
    ["videos", "videos", "Videos"],
    ["layouts", "uiIcons", "UI & Icons"],
    ["animations", "visualEffects", "Visual Effects"],
    ["particles", "visualEffects", "Visual Effects"],
    ...[
      "sounds",
      "images",
      "spritesheets",
      "textStyles",
      "colors",
      "transforms",
      "variables",
      "other",
      undefined,
    ].map((page) => [page, undefined, "All Assets"]),
  ])(
    "opens from %s with the matching first page",
    async (page, category, label) => {
      const list = (appService.listAssetStorePacks = vi.fn(
        async ({ category }) => ({
          packs: [pack(category ?? "everything")],
        }),
      ));
      for (const mobile of [false, true]) {
        list.mockClear();
        const { find } = await openStore(resourceAction(page, mobile));
        await settle();
        expect(find("#categoryHeading").textContent).toBe(label);
        expect(list).toHaveBeenCalledExactlyOnceWith({
          category,
          query: "",
          cursor: undefined,
        });
        expect(find("[data-pack-id]").dataset.packId).toBe(
          category ?? "everything",
        );
        document.body.replaceChildren();
      }
    },
  );

  it("lets an empty default change and ignores an old search after reopening", async () => {
    let finish;
    const late = new Promise((resolve) => {
      finish = resolve;
    });
    const list = (appService.listAssetStorePacks = vi
      .fn()
      .mockResolvedValueOnce({ packs: [] })
      .mockResolvedValueOnce({ packs: [pack("all")], nextCursor: "more" })
      .mockReturnValueOnce(late)
      .mockResolvedValueOnce({ packs: [pack("video")] }));
    const action = resourceAction("fonts", false);
    const { find } = await openStore(action);
    await settle();
    find("#showAllAssets").click();
    await settle();
    expect(find("#categoryHeading").textContent).toBe("All Assets");
    const input = find("#storeSearchInput");
    input.value = "waves";
    input.dispatchEvent(new Event("input"));
    find("#categoryButton").click();
    find('[data-category="ambience"]').click();
    expect(list).toHaveBeenLastCalledWith({
      query: "waves",
      category: "ambience",
      cursor: undefined,
    });
    action.storeContext = "videos";
    await settle();
    expect(find("#categoryHeading").textContent).toBe("Ambience");
    find("#dialogCloseButton").click();
    await settle();
    await vi.waitFor(() => expect(find("#dialog[open]")).toBeNull());
    const fresh = await openStore(action);
    finish({ packs: [pack("late")], nextCursor: "old" });
    await settle();
    expect(list).toHaveBeenCalledTimes(4);
    expect(list).toHaveBeenLastCalledWith({
      query: "",
      category: "videos",
      cursor: undefined,
    });
    expect(fresh.find("#categoryHeading").textContent).toBe("Videos");
    expect(fresh.find("#storeSearchInput").value).toBe("");
    expect(fresh.find("[data-pack-id]").dataset.packId).toBe("video");
    expect(fresh.find("#loadMorePacksButton")).toBeNull();
  });

  it("reopens the same toolbar at the top of its default first page", async () => {
    const list = (appService.listAssetStorePacks = vi
      .fn()
      .mockResolvedValueOnce({ packs: [pack("font")] })
      .mockResolvedValueOnce({ packs: [pack("old")], nextCursor: "more" })
      .mockResolvedValueOnce({ packs: [pack("later")], nextCursor: "last" })
      .mockResolvedValueOnce({ packs: [pack("fresh")] }));
    const action = resourceAction("fonts", true);
    const { find } = await openStore(action);
    find("#categoryClear").click();
    await vi.waitFor(() => expect(find("#loadMorePacksButton")).not.toBeNull());
    find("#loadMorePacksButton").click();
    await vi.waitFor(() =>
      expect(find('[data-pack-id="later"]')).not.toBeNull(),
    );
    find("#catalogScroll").scrollTop = 720;
    find("#dialogCloseButton").click();
    await vi.waitFor(() => expect(find("#dialog[open]")).toBeNull());

    const fresh = await openStore(action);
    await vi.waitFor(() =>
      expect(fresh.find('[data-pack-id="fresh"]')).not.toBeNull(),
    );
    expect(list).toHaveBeenLastCalledWith({
      query: "",
      category: "fonts",
      cursor: undefined,
    });
    expect(fresh.find("#categoryHeading").textContent).toBe("Fonts");
    expect(fresh.find("#catalogScroll").scrollTop).toBe(0);
    expect(fresh.find("#loadMorePacksButton")).toBeNull();
    expect(fresh.find('[data-pack-id="later"]')).toBeNull();
  });

  it("shows the current category, keeps focus and loaded pages on dismissal or reselect", async () => {
    const list = (appService.listAssetStorePacks = vi
      .fn()
      .mockResolvedValueOnce({ packs: [pack("old")] })
      .mockResolvedValueOnce({ packs: [pack("one")], nextCursor: "next" })
      .mockResolvedValueOnce({ packs: [pack("two")] }));
    const { find, root } = await openStore();
    const open = () => find("#categoryButton").click();
    open();
    expect(
      [...root.querySelectorAll("[data-category]")].map((button) =>
        button.textContent.trim(),
      ),
    ).toEqual([
      "All Assets",
      "Backgrounds",
      "Characters",
      "Illustrations",
      "UI & Icons",
      "Fonts",
      "Visual Effects",
      "Videos",
      "Background Music",
      "Sound Effects",
      "Ambience",
      "Voice",
    ]);
    const selected = () => find('[data-category][aria-pressed="true"]');
    expect(selected().textContent.trim()).toBe("All Assets");
    expect(root.activeElement).toBe(selected());
    find('[data-category="soundEffects"]').click();
    await vi.waitFor(() => expect(find('[data-pack-id="one"]')).not.toBeNull());
    expect(root.activeElement).toBe(find("#categoryButton"));
    expect(find("#categoryPicker[open]")).toBeNull();
    expect(find("#categoryHeading").textContent).toBe("Sound Effects");
    find("#loadMorePacksButton").click();
    await vi.waitFor(() => expect(find('[data-pack-id="two"]')).not.toBeNull());
    for (const dismiss of [
      () => find("#categoryClose").click(),
      () =>
        find("#categoryPicker").dispatchEvent(
          new CustomEvent("close", { bubbles: true }),
        ),
      () => selected().click(),
    ]) {
      open();
      expect(selected().textContent.trim()).toBe("Sound Effects");
      expect(root.activeElement).toBe(selected());
      dismiss();
      expect(find("#dialog[open]")).not.toBeNull();
      expect(root.activeElement).toBe(find("#categoryButton"));
      expect(find('[data-pack-id="two"]')).not.toBeNull();
    }
    expect(list).toHaveBeenCalledTimes(3);
  });

  it("recovers from an empty query, category and catalog separately", async () => {
    const list = (appService.listAssetStorePacks = vi
      .fn()
      .mockResolvedValue({ packs: [] }));
    const { find } = await openStore();
    const input = find("#storeSearchInput");
    expect(input.maxLength).toBe(100);
    input.value = "  waves ";
    input.dispatchEvent(new Event("input"));
    find("#categoryButton").click();
    find('[data-category="ambience"]').click();
    await settle();
    expect(find("#catalogScroll").textContent).toContain(
      "No asset packs match your search.",
    );
    expect(find("#storeSearchClearButton").textContent).toBe("Clear Search");
    find("#storeSearchClearButton").click();
    await settle();
    expect(list).toHaveBeenLastCalledWith({
      category: "ambience",
      query: "",
      cursor: undefined,
    });
    expect(input.value).toBe("");
    expect(find("#catalogScroll").textContent).toContain(
      "No packs in Ambience yet.",
    );
    find("#showAllAssets").click();
    await settle();
    expect(find("#catalogScroll").textContent).toContain(
      "No asset packs are available yet.",
    );
    expect(find("#categoryClear")).toBeNull();
  });

  it("retries a failed continuation under the same criteria without repeating cards", async () => {
    const list = (appService.listAssetStorePacks = vi
      .fn()
      .mockResolvedValueOnce({ packs: [] })
      .mockResolvedValueOnce({ packs: [pack("one")], nextCursor: "next" })
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ packs: [pack("one"), pack("two")] }));
    const { find, root } = await openStore();
    const input = find("#storeSearchInput");
    input.value = "  steps ";
    input.dispatchEvent(new Event("input"));
    find("#categoryButton").click();
    find('[data-category="soundEffects"]').click();
    await settle();
    find("#loadMorePacksButton").click();
    await settle();
    expect(find('[data-pack-id="one"]')).not.toBeNull();
    expect(find("#catalogRetryButton").textContent).toBe("Try Again");
    find("#catalogRetryButton").click();
    await settle();
    expect(list).toHaveBeenLastCalledWith({
      query: "steps",
      category: "soundEffects",
      cursor: "next",
    });
    expect(
      [...root.querySelectorAll("[data-pack-id]")].map(
        (card) => card.dataset.packId,
      ),
    ).toEqual(["one", "two"]);
  });

  it("opens a mixed pack by its matching label and keeps the full offer on the pack and creator pages", async () => {
    const mixed = {
      ...pack("mixed"),
      categories: [
        "backgrounds",
        "illustrations",
        "backgroundMusic",
        "soundEffects",
      ],
    };
    const legacy = pack("legacy");
    const list = (appService.listAssetStorePacks = vi
      .fn()
      .mockResolvedValueOnce({ packs: [legacy] })
      .mockResolvedValueOnce({ packs: [mixed] }));
    appService.getAssetStorePack = vi.fn(async ({ assetPackId }) => ({
      ...(assetPackId === "legacy" ? legacy : mixed),
      description: [],
      manifest: { schema: "routevn.import-pack.v3" },
      mediaFileUrls: {},
    }));
    appService.getAssetStoreCreator = vi
      .fn()
      .mockResolvedValue({ creator: mixed.creator, packs: [mixed, legacy] });
    projectService.createResourceImportPlan = vi.fn().mockResolvedValue({
      valid: true,
      plan: {
        planId: "offer",
        package: {},
        resources: [
          {
            sourceId: "images:sky",
            type: "image",
            resourceType: "images",
            previewSourceId: "sky-file",
            name: "Sky",
          },
          {
            sourceId: "sounds:storm",
            type: "sound",
            resourceType: "sounds",
            previewSourceId: "storm-file",
            name: "Storm",
          },
        ],
      },
    });
    projectService.discardResourceImportPlan = vi.fn();

    const { find, root } = await openStore();
    const labels = (selector) =>
      [...root.querySelectorAll(selector)].map((tag) => tag.textContent);
    expect(find('[data-pack-id="legacy"] .cardCategories')).toBeNull();
    find("#categoryButton").click();
    find('[data-category="soundEffects"]').click();
    await settle();
    expect(labels("#packGrid .cardCategories span")).toEqual([
      "Sound Effects",
      "Backgrounds",
      "+2",
    ]);
    find("#packGrid .cardCategories span").click();
    await settle();
    expect(appService.getAssetStorePack).toHaveBeenCalledWith({
      assetPackId: "mixed",
    });
    expect(labels("#packCategories rtgl-tag")).toEqual([
      "Backgrounds",
      "Illustrations",
      "Background Music",
      "Sound Effects",
    ]);
    find('[data-asset-source-id="images:sky"]').click();
    expect(find("#assetPreviewOverlay").textContent).toContain("Sky");
    find("#assetPreviewOverlay").click();
    find("#packImportButton").click();
    const sky = () => find('[data-resource-source-id="images:sky"]');
    expect(sky().getAttribute("aria-pressed")).toBe("false");
    sky().click();
    expect(sky().getAttribute("aria-pressed")).toBe("true");
    find("#selectionBackButton").click();
    find("#packCreatorButton").click();
    await settle();
    expect(appService.getAssetStoreCreator).toHaveBeenCalledWith({
      creatorId: "one",
    });
    expect(labels("#creatorPackGrid .cardCategories span")).toEqual([
      "Backgrounds",
      "Illustrations",
      "+2",
    ]);
    find('#creatorPackGrid [data-pack-id="legacy"]').click();
    await settle();
    expect(find("#packCategories")).toBeNull();
    find("#packBackButton").click();
    find("#creatorBackButton").click();
    await settle();
    expect(find("#packCategories").textContent).toContain("Sound Effects");
    find("#packImportButton").click();
    expect(sky().getAttribute("aria-pressed")).toBe("true");
    find("#selectionBackButton").click();
    find("#packBackButton").click();
    expect(find("#categoryHeading").textContent).toBe("Sound Effects");
    expect(list).toHaveBeenCalledTimes(2);
  });
});
