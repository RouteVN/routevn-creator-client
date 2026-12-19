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

const availableCategories = [
  "characters",
  "backgroundMusic",
  "soundEffects",
  "visualEffects",
];
// The list loads its next page once the loading row under its cards nears
// the view.
const loadNextPage = async (find) => {
  const trigger = () => find("#morePacksRow rvn-visibility-observer");
  await vi.waitFor(() => expect(trigger()).not.toBeNull());
  trigger().dispatchEvent(new CustomEvent("visible"));
};
const pickOnly = (find, category) => {
  find("#categoryToggle").click();
  find(`[data-category="${category}"]`).click();
  find("#categoryApply").click();
};

describe("Asset Store from the resource toolbar", () => {
  it("applies a stocked subset once, discards a draft and restores unrestricted results", async () => {
    const list = (appService.listAssetStorePacks = vi.fn().mockResolvedValue({
      availableCategories: [
        "soundEffects",
        "characters",
        "backgroundMusic",
        "illustrations",
      ],
      packs: [pack("mixed")],
    }));
    const { find, root } = await openStore();
    await settle();
    expect(find("#categoryHeading")).toBeNull();
    find("#categoryButton").click();
    const checked = () =>
      [...root.querySelectorAll("[data-category][aria-pressed=true]")].map(
        (tile) => tile.dataset.category,
      );
    expect(checked()).toEqual([
      "characters",
      "backgroundMusic",
      "soundEffects",
    ]);
    expect(find("#categoryToggle").textContent).toBe("Deselect All");
    find("#categoryToggle").click();
    expect(find("#categoryApply").disabled).toBe(true);
    find('[data-category="soundEffects"]').click();
    find('[data-category="backgroundMusic"]').click();
    expect(list).toHaveBeenCalledTimes(1);
    find("#categoryApply").click();
    await settle();
    expect(list).toHaveBeenLastCalledWith({
      categories: ["backgroundMusic", "soundEffects"],
      query: "",
      cursor: undefined,
    });
    expect(find("#categoryHeading").textContent).toBe("2 categories");
    find("#categoryButton").click();
    find("#categoryToggle").click();
    find("#categoryClose").click();
    find("#categoryButton").click();
    expect(checked()).toEqual(["backgroundMusic", "soundEffects"]);
    find("#categoryToggle").click();
    find("#categoryApply").click();
    await settle();
    expect(list).toHaveBeenCalledTimes(3);
    expect(list).toHaveBeenLastCalledWith({
      categories: undefined,
      query: "",
      cursor: undefined,
    });
  });

  it("keeps the sole stocked category as a default and lets users clear and reapply it", async () => {
    const list = (appService.listAssetStorePacks = vi.fn(({ categories }) => ({
      availableCategories: ["characters"],
      packs: categories ? [pack("sprites")] : [pack("sprites"), pack("legacy")],
    })));
    const { find, root } = await openStore(resourceAction("characters", false));
    await settle();
    expect(list).toHaveBeenCalledTimes(1);
    expect(find("[data-pack-id=legacy]")).toBeNull();
    const tile = () => find('[data-category="characters"]');
    find("#categoryButton").click();
    expect(find("#categoryToggle")).toBeNull();
    expect(tile().getAttribute("aria-pressed")).toBe("true");
    expect(find(".pickerFooter").textContent).toContain("1 selected");
    tile().click();
    expect(find("#categoryApply").disabled).toBe(false);
    expect(find(".pickerFooter").textContent).toContain(
      "Includes uncategorized packs.",
    );
    find("#categoryApply").click();
    await settle();
    expect(find("[data-pack-id=legacy]")).not.toBeNull();
    expect(find("#categoryHeading")).toBeNull();

    find("#categoryButton").click();
    expect(root.activeElement).toBe(tile());
    expect(tile().getAttribute("aria-pressed")).toBe("false");
    tile().click();
    find("#categoryApply").click();
    await settle();
    expect(list).toHaveBeenLastCalledWith({
      categories: ["characters"],
      cursor: undefined,
      query: "",
    });
    expect(find("[data-pack-id=legacy]")).toBeNull();
    expect(find("[data-pack-id=sprites]")).not.toBeNull();
  });

  it("falls back when the default has no live offers and hides an empty picker", async () => {
    const list = (appService.listAssetStorePacks = vi
      .fn()
      .mockResolvedValueOnce({ packs: [], availableCategories: [] })
      .mockResolvedValueOnce({
        packs: [pack("legacy")],
        availableCategories: [],
      }));
    const { find } = await openStore(resourceAction("characters", false));
    await settle();
    expect(list).toHaveBeenLastCalledWith({
      categories: undefined,
      cursor: undefined,
      query: "",
    });
    expect(find("#categoryButton")).toBeNull();
    expect(find('[data-pack-id="legacy"]')).not.toBeNull();
    expect(find("#catalogStatus").textContent).toContain("1");
  });
  it("can clear a default before the inventory request completes", async () => {
    let finish;
    const list = (appService.listAssetStorePacks = vi
      .fn()
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      )
      .mockResolvedValue({ packs: [pack("all")], availableCategories: [] }));
    const { find, root } = await openStore(resourceAction("characters", false));
    find("#categoryClear").click();
    await settle();
    finish({ packs: [pack("stale")], availableCategories });
    await settle();
    expect(root.activeElement).toBe(find("#storeSearchInput"));
    expect(find("#categoryHeading")).toBeNull();
    expect(find("[data-pack-id=all]")).not.toBeNull();
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("keeps the draft stable and reconciles new inventory on dismissal", async () => {
    let finish;
    appService.listAssetStorePacks = vi
      .fn()
      .mockResolvedValueOnce({ packs: [pack("first")], availableCategories })
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
    const { find, root } = await openStore();
    await settle();
    const input = find("#storeSearchInput");
    input.value = "sound";
    input.dispatchEvent(new Event("input"));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    find("#categoryButton").click();
    finish({ packs: [pack("second")], availableCategories: [] });
    await settle();
    expect(find("[data-category=soundEffects]")).not.toBeNull();
    find("#categoryClose").click();
    expect(root.activeElement).toBe(input);
    expect(find("#categoryButton")).toBeNull();
    expect(find("[data-pack-id=second]")).not.toBeNull();
    expect(input.value).toBe("sound");
  });

  it.each([
    ["characters", "characters", "Characters"],
    ["characterSprites", "characters", "Characters"],
    ["animations", "visualEffects", "Animation & Effects"],
    ["particles", "visualEffects", "Animation & Effects"],
    ...[
      "fonts",
      "videos",
      "layouts",
      "sounds",
      "images",
      "spritesheets",
      "textStyles",
      "colors",
      "transforms",
      "variables",
      "other",
      undefined,
    ].map((page) => [page, undefined, undefined]),
  ])(
    "opens from %s with the matching first page",
    async (page, category, label) => {
      const list = (appService.listAssetStorePacks = vi.fn(
        async ({ categories }) => ({
          availableCategories,
          packs: [pack(categories?.[0] ?? "everything")],
        }),
      ));
      for (const mobile of [false, true]) {
        list.mockClear();
        const { find } = await openStore(resourceAction(page, mobile));
        await settle();
        expect(find("#categoryHeading")?.textContent).toBe(label);
        expect(list).toHaveBeenCalledExactlyOnceWith({
          categories: category ? [category] : undefined,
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
      .mockResolvedValueOnce({ availableCategories, packs: [] })
      .mockResolvedValueOnce({
        availableCategories,
        packs: [pack("all")],
        nextCursor: "more",
      })
      .mockReturnValueOnce(late)
      .mockResolvedValueOnce({ availableCategories, packs: [pack("video")] }));
    const action = resourceAction("characters", false);
    const { find } = await openStore(action);
    await settle();
    find("#categoryClear").click();
    await settle();
    expect(find("#categoryHeading")).toBeNull();
    const input = find("#storeSearchInput");
    input.value = "waves";
    input.dispatchEvent(new Event("input"));
    find("#categoryButton").click();
    pickOnly(find, "backgroundMusic");
    expect(list).toHaveBeenLastCalledWith({
      query: "waves",
      categories: ["backgroundMusic"],
      cursor: undefined,
    });
    action.storeContext = "animations";
    await settle();
    expect(find("#categoryHeading").textContent).toBe("Background Music");
    find("#dialogCloseButton").click();
    await settle();
    await vi.waitFor(() => expect(find("#dialog[open]")).toBeNull());
    const fresh = await openStore(action);
    finish({ packs: [pack("late")], nextCursor: "old" });
    await settle();
    expect(list).toHaveBeenCalledTimes(4);
    expect(list).toHaveBeenLastCalledWith({
      query: "",
      categories: ["visualEffects"],
      cursor: undefined,
    });
    expect(fresh.find("#categoryHeading").textContent).toBe(
      "Animation & Effects",
    );
    expect(fresh.find("#storeSearchInput").value).toBe("");
    expect(fresh.find("[data-pack-id]").dataset.packId).toBe("video");
    expect(fresh.find("#morePacksRow")).toBeNull();
  });

  it("reopens the same toolbar at the top of its default first page", async () => {
    const list = (appService.listAssetStorePacks = vi
      .fn()
      .mockResolvedValueOnce({ availableCategories, packs: [pack("font")] })
      .mockResolvedValueOnce({
        availableCategories,
        packs: [pack("old")],
        nextCursor: "more",
      })
      .mockResolvedValueOnce({
        availableCategories,
        packs: [pack("later")],
        nextCursor: "last",
      })
      .mockResolvedValueOnce({ availableCategories, packs: [pack("fresh")] }));
    const action = resourceAction("characters", true);
    const { find } = await openStore(action);
    find("#categoryClear").click();
    await loadNextPage(find);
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
      categories: ["characters"],
      cursor: undefined,
    });
    expect(fresh.find("#categoryHeading").textContent).toBe("Characters");
    expect(fresh.find("#catalogScroll").scrollTop).toBe(0);
    expect(fresh.find("#morePacksRow")).toBeNull();
    expect(fresh.find('[data-pack-id="later"]')).toBeNull();
  });

  it("shows the current category, keeps focus and loaded pages on dismissal or reselect", async () => {
    const list = (appService.listAssetStorePacks = vi
      .fn()
      .mockResolvedValueOnce({ availableCategories, packs: [pack("old")] })
      .mockResolvedValueOnce({
        availableCategories,
        packs: [pack("one")],
        nextCursor: "next",
      })
      .mockResolvedValueOnce({ availableCategories, packs: [pack("two")] }));
    const { find, root } = await openStore();
    const open = () => find("#categoryButton").click();
    open();
    expect(
      [...root.querySelectorAll("[data-category]")].map((button) =>
        button.textContent.trim(),
      ),
    ).toEqual([
      "Characters",
      "Animation & Effects",
      "Background Music",
      "Sound Effects",
    ]);
    const selected = () => find('[data-category][aria-pressed="true"]');
    expect(selected().textContent.trim()).toBe("Characters");
    expect(root.activeElement).toBe(selected());
    pickOnly(find, "soundEffects");
    await vi.waitFor(() => expect(find('[data-pack-id="one"]')).not.toBeNull());
    expect(root.activeElement).toBe(find("#categoryButton"));
    expect(find("#categoryPicker[open]")).toBeNull();
    expect(find("#categoryHeading").textContent).toBe("Sound Effects");
    await loadNextPage(find);
    await vi.waitFor(() => expect(find('[data-pack-id="two"]')).not.toBeNull());
    for (const dismiss of [
      () => find("#categoryClose").click(),
      () =>
        find("#categoryPicker").dispatchEvent(
          new CustomEvent("close", { bubbles: true }),
        ),
      () => find("#categoryApply").click(),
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
      .mockResolvedValue({ availableCategories, packs: [] }));
    const { find } = await openStore();
    const input = find("#storeSearchInput");
    expect(input.maxLength).toBe(100);
    input.value = "  waves ";
    input.dispatchEvent(new Event("input"));
    find("#categoryButton").click();
    pickOnly(find, "backgroundMusic");
    await settle();
    expect(find("#catalogScroll").textContent).toContain(
      "No asset packs match your search.",
    );
    expect(find("#storeSearchClearButton").textContent).toBe("Clear Search");
    find("#storeSearchClearButton").click();
    await settle();
    expect(list).toHaveBeenLastCalledWith({
      categories: ["backgroundMusic"],
      query: "",
      cursor: undefined,
    });
    expect(input.value).toBe("");
    expect(input.getRootNode().activeElement).toBe(input);
    expect(find("#catalogScroll").textContent).toContain(
      "No packs in Background Music yet.",
    );
    find("#categoryClear").click();
    await settle();
    expect(find("#catalogScroll").textContent).toContain(
      "No asset packs are available yet.",
    );
    expect(find("#categoryClear")).toBeNull();
  });

  it("retries a failed continuation under the same criteria without repeating cards", async () => {
    const list = (appService.listAssetStorePacks = vi
      .fn()
      .mockResolvedValueOnce({ availableCategories, packs: [] })
      .mockResolvedValueOnce({
        availableCategories,
        packs: [pack("one")],
        nextCursor: "next",
      })
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({
        availableCategories,
        packs: [pack("one"), pack("two")],
      }));
    const { find, root } = await openStore();
    const input = find("#storeSearchInput");
    input.value = "  steps ";
    input.dispatchEvent(new Event("input"));
    find("#categoryButton").click();
    pickOnly(find, "soundEffects");
    await settle();
    await loadNextPage(find);
    await settle();
    expect(find('[data-pack-id="one"]')).not.toBeNull();
    expect(find("#catalogRetryButton").textContent).toBe("Try Again");
    find("#catalogRetryButton").click();
    await settle();
    expect(list).toHaveBeenLastCalledWith({
      query: "steps",
      categories: ["soundEffects"],
      cursor: "next",
    });
    expect(
      [...root.querySelectorAll("[data-pack-id]")].map(
        (card) => card.dataset.packId,
      ),
    ).toEqual(["one", "two"]);
  });

  it("keeps labels in pack details only and restores the originating card", async () => {
    const mixed = pack("mixed");
    const details = {
      ...mixed,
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
      .mockResolvedValueOnce({ availableCategories, packs: [legacy] })
      .mockResolvedValueOnce({ availableCategories, packs: [mixed] }));
    appService.getAssetStorePack = vi.fn(async ({ assetPackId }) => ({
      ...(assetPackId === "legacy" ? legacy : details),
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
    pickOnly(find, "soundEffects");
    await settle();
    expect(find("#packGrid .cardCategories")).toBeNull();
    expect(find("#packGrid .cardSummary")).toBeNull();
    expect(find("#packGrid [data-pack-id]").getAttribute("aria-label")).toBe(
      "Open mixed, Creator One",
    );
    find("#packGrid [data-pack-id]").click();
    await settle();
    expect(root.activeElement).toBe(find("#packHeading"));
    expect(appService.getAssetStorePack).toHaveBeenCalledWith({
      assetPackId: "mixed",
    });
    expect(labels("#packCategories rtgl-tag")).toEqual([
      "Backgrounds",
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
      requestId: expect.any(String),
    });
    expect(find("#creatorPackGrid .cardCategories")).toBeNull();
    expect(root.activeElement).toBe(find("#creatorScroll"));
    find("#creatorScroll").scrollTop = 820;
    find('#creatorPackGrid [data-pack-id="legacy"]').click();
    await settle();
    expect(find("#packCategories")).toBeNull();
    find("#packBackButton").click();
    expect(find("#creatorScroll").scrollTop).toBe(820);
    expect(root.activeElement).toBe(
      find('#creatorPackGrid [data-pack-id="legacy"]'),
    );
    find("#creatorBackButton").click();
    await settle();
    expect(find("#packCategories").textContent).toContain("Sound Effects");
    find("#packImportButton").click();
    expect(sky().getAttribute("aria-pressed")).toBe("true");
    find("#selectionBackButton").click();
    find("#packBackButton").click();
    expect(find("#categoryHeading").textContent).toBe("Sound Effects");
    expect(list).toHaveBeenCalledTimes(2);
    expect(root.activeElement).toBe(find('[data-pack-id="mixed"]'));
  });
});
