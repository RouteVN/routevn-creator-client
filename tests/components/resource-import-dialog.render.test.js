// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { createComponent } from "@rettangoli/fe";
import yaml from "js-yaml";
import { parse } from "jempl";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import * as handlers from "../../src/components/resource-import-dialog/resource-import-dialog.handlers.js";
import * as store from "../../src/components/resource-import-dialog/resource-import-dialog.store.js";
import * as sheetHandlers from "../../src/components/mobileSheet/mobileSheet.handlers.js";
import * as sheetStore from "../../src/components/mobileSheet/mobileSheet.store.js";
import { createAssetStoreClient } from "../../src/deps/clients/assetStoreClient.js";
import Subject from "../../src/deps/subject.js";

// A pack's published package, as the store client reads it.
// A pack's package manifest and the URLs of its media, as the store client
// reads them with the pack.
const packContents = {
  manifest: { schema: "routevn.import-pack.v3" },
  mediaFileUrls: {},
};

const readYaml = (path) =>
  yaml.load(readFileSync(new URL(path, import.meta.url), "utf8"));

const view = readYaml(
  "../../src/components/resource-import-dialog/resource-import-dialog.view.yaml",
);
view.template = parse(view.template);
const schema = readYaml(
  "../../src/components/resource-import-dialog/resource-import-dialog.schema.yaml",
);
// The mobile sheet that a character page opens on phones.
const sheetView = readYaml(
  "../../src/components/mobileSheet/mobileSheet.view.yaml",
);
sheetView.template = parse(sheetView.template);
const sheetSchema = readYaml(
  "../../src/components/mobileSheet/mobileSheet.schema.yaml",
);

const createPlan = () => ({
  planId: "plan-1",
  package: {},
  warnings: [],
  resources: [
    ...["One", "Two", "Three", "Four"].map((name, index) => ({
      sourceId: `images:image-${index}`,
      resourceType: "images",
      type: "image",
      name,
    })),
    {
      sourceId: "animations:animation-0",
      resourceType: "animations",
      type: "animation",
      name: "Animation",
    },
  ],
  reviewSections: [
    {
      resourceType: "images",
      items: [
        { kind: "folder", name: "Folder One", depth: 0 },
        {
          kind: "resources",
          sourceIds: ["images:image-0", "images:image-1"],
        },
        { kind: "folder", name: "Folder Two", depth: 0 },
        {
          kind: "resources",
          sourceIds: ["images:image-2", "images:image-3"],
        },
      ],
    },
    {
      resourceType: "animations",
      items: [
        { kind: "folder", name: "Animation Folder", depth: 0 },
        {
          kind: "resources",
          sourceIds: ["animations:animation-0"],
        },
      ],
    },
  ],
});

// A pack with one character, its sprites outside a folder and in one.
const createCharacterPlan = () => ({
  ...createPlan(),
  resources: [
    {
      sourceId: "characters:character-1",
      resourceType: "characters",
      type: "character",
      name: "Character One",
      description: "The lead.",
      previewSourceId: "file-avatar",
      avatarSourceId: "file-avatar",
      spriteCount: 3,
      spriteSections: [
        {
          id: undefined,
          folderNames: [],
          sprites: [
            {
              id: "sprite-plain",
              name: "Plain",
              previewSourceId: "file-plain",
              largePreviewSourceId: "file-plain",
              fileType: "image/png",
            },
          ],
        },
        {
          id: "folder-faces",
          folderNames: ["Faces"],
          sprites: [
            {
              id: "sprite-happy",
              name: "Happy",
              previewSourceId: "file-happy-thumbnail",
              largePreviewSourceId: "file-happy",
              fileType: "image/png",
            },
            {
              id: "sprite-sad",
              name: "Sad",
              previewSourceId: "file-sad",
              largePreviewSourceId: "file-sad",
              fileType: "image/png",
            },
          ],
        },
      ],
    },
  ],
  reviewSections: [
    {
      resourceType: "characters",
      items: [{ kind: "resources", sourceIds: ["characters:character-1"] }],
    },
  ],
});

// Tests set the asset store calls they need on these.
const appService = {};
// Audio starts within a sound card's click.
const audioService = { unlock: vi.fn(async () => {}) };
const projectService = {
  cancelResourceImport() {},
  discardResourceImportPlan() {},
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

// The window's width, which tests set to a phone's.
const viewport = { width: 1280 };
const browserEventsClient = {
  getViewportWidth: () => viewport.width,
};

const creator = {
  id: "creator-1",
  name: "Creator One",
  avatarUrl: "https://files.example/avatar.png",
};

// A store list or creator page card.
const card = (id, title) => ({
  id,
  title,
  assetCounts: [{ assetType: "IMAGES", count: 2 }],
  assetCount: 2,
  coverUrl: `https://files.example/${id}.png`,
  releasedAt: 1786492800000,
  creator,
});

beforeAll(() => {
  globalThis.CSSStyleSheet = class CSSStyleSheet {
    replaceSync() {}
  };
  const ResourceImportDialog = createComponent(
    { handlers, schema, store, view },
    {
      appService,
      audioService,
      browserEventsClient,
      subject: new Subject(),
      projectService,
    },
  );
  customElements.define(
    "rvn-resource-import-dialog-render-test",
    ResourceImportDialog,
  );
  customElements.define(
    "rvn-mobile-sheet",
    createComponent(
      {
        handlers: sheetHandlers,
        schema: sheetSchema,
        store: sheetStore,
        view: sheetView,
      },
      {},
    ),
  );
});

afterEach(() => {
  for (const key of Object.keys(appService)) delete appService[key];
  audioService.unlock.mockClear();
  delete projectService.createResourceImportPlan;
  viewport.width = 1280;
});

// The room the repository's scrolling pages leave under their last item: a
// 240 px view that does not shrink, last in its scrolling view.
const expectBottomSpacer = (spacer) => {
  expect(spacer).not.toBeNull();
  expect(spacer.getAttribute("h")).toBe("240");
  expect(spacer.getAttribute("aria-hidden")).toBe("true");
  expect(spacer.getAttribute("style")).toContain("flex: 0 0 240px");
  expect(spacer.nextElementSibling).toBeNull();
};

describe("resource-import-dialog rendering", () => {
  it("renders store packs as cards with their cover, summary and creator", () => {
    const dialog = document.createElement(
      "rvn-resource-import-dialog-render-test",
    );
    document.body.append(dialog);
    dialog.store.startCatalogLoad({ requestId: "request-1" });
    dialog.store.setCatalogPage({
      packs: [
        {
          id: "pack-1",
          title: "Pack One",
          summary: "Forest backgrounds for every season.",
          assetCounts: [
            { assetType: "IMAGES", count: 40 },
            { assetType: "SOUNDS", count: 2 },
          ],
          assetCount: 42,
          coverUrl: "https://files.example/cover.png",
          creator: {
            id: "creator-1",
            name: "Creator One",
            avatarUrl: "https://files.example/avatar.png",
          },
        },
        {
          id: "pack-2",
          title: "Coverless Pack",
          summary: "",
          assetCounts: [{ assetType: "FONTS", count: 3 }],
          assetCount: 3,
          creator: { id: "creator-1", name: "Creator One" },
        },
      ],
      nextCursor: "cursor-2",
    });
    dialog.render();

    const cards = dialog.shadowRoot.querySelectorAll("[data-pack-id]");
    expect([...cards].map((card) => card.dataset.packId)).toEqual([
      "pack-1",
      "pack-2",
    ]);
    expect(cards[0].getAttribute("aria-label")).toBe(
      "Open Pack One, Creator One",
    );
    expect(cards[0].querySelector(".cardTitle").textContent).toBe("Pack One");
    expect(cards[0].querySelector(".cardSummary").textContent).toBe(
      "Forest backgrounds for every season.",
    );
    expect(cards[0].querySelector(".cardByline").textContent).toContain(
      "Creator One",
    );
    expect(cards[1].querySelector(".cardTitle").textContent).toBe(
      "Coverless Pack",
    );
    expect(cards[1].querySelector(".cardSummary")).toBeNull();
    expect(cards[1].querySelector(".cardByline").textContent).toContain(
      "Creator One",
    );
    expect(cards[0].textContent).not.toContain("42");
    expect(cards[0].querySelector("[role=listitem]")).toBeNull();
    expect(cards[1].textContent).not.toContain("3 assets");
    expect(
      cards[0].querySelector(
        'rtgl-image[src="https://files.example/cover.png"]',
      ),
    ).not.toBeNull();
    expect(cards[1].querySelector("rtgl-image")).toBeNull();
    // The store has more, so the list ends in the loading row and its
    // trigger, not a button.
    expect(dialog.shadowRoot.querySelector("#morePacksRow")).not.toBeNull();
    expect(
      dialog.shadowRoot.querySelector("#loadMorePacksTrigger2"),
    ).not.toBeNull();
    expect(dialog.shadowRoot.querySelector("#loadMorePacksButton")).toBeNull();
    expect(dialog.shadowRoot.querySelector("rtgl-form")).toBeNull();

    dialog.remove();
  });

  it("loads the next page when the end of the list comes into view, with the first page's loading row", async () => {
    const pages = [];
    appService.listAssetStorePacks = vi.fn(
      () =>
        new Promise((resolve, reject) => {
          pages.push({ resolve, reject });
        }),
    );
    const dialog = document.createElement(
      "rvn-resource-import-dialog-render-test",
    );
    document.body.append(dialog);
    const query = (selector) => dialog.shadowRoot.querySelector(selector);
    // The first page loads under the same row as every page after it, text
    // alone, with no room under it.
    dialog.store.startCatalogLoad({ requestId: "request-1" });
    dialog.render();
    const loading = () => [
      ...dialog.shadowRoot.querySelectorAll("#catalogScroll [role=status]"),
    ];
    expect(loading().map((status) => status.id)).toEqual(["morePacksRow"]);
    expect(loading()[0].textContent.trim()).toBe("Loading asset packs");
    expect(loading()[0].children).toHaveLength(1);
    expect(query("#catalogBottomSpacer")).toBeNull();
    dialog.store.setCatalogPage({
      packs: [card("pack-1", "Pack One"), card("pack-2", "Pack Two")],
      nextCursor: "cursor-2",
    });
    dialog.render();
    const packIds = () =>
      [...dialog.shadowRoot.querySelectorAll("[data-pack-id]")].map(
        (element) => element.dataset.packId,
      );
    const row = () => query("#morePacksRow");
    const trigger = () => query("rvn-visibility-observer");

    // The row under the cards shows the loading label alone, and holds the
    // trigger.
    expect(row().getAttribute("role")).toBe("status");
    expect(row().querySelector("[class*=pinner]")).toBeNull();
    expect(row().textContent.trim()).toBe("Loading asset packs");
    expect(trigger().id).toBe("loadMorePacksTrigger2");
    expect(trigger().closest(".loadMoreTrigger")).not.toBeNull();
    expect(appService.listAssetStorePacks).not.toHaveBeenCalled();
    // Room under the row, so the list scrolls its end clear of the panel's
    // bottom edge.
    expect(row().nextElementSibling).toBe(query("#catalogBottomSpacer"));
    expectBottomSpacer(query("#catalogBottomSpacer"));

    trigger().dispatchEvent(new CustomEvent("visible"));

    expect(appService.listAssetStorePacks).toHaveBeenCalledWith({
      cursor: "cursor-2",
      query: "",
    });
    // While the page loads, the row stays and the trigger is gone.
    expect(row().textContent.trim()).toBe("Loading asset packs");
    expect(trigger()).toBeNull();
    expect(packIds()).toEqual(["pack-1", "pack-2"]);

    pages[0].resolve({
      packs: [card("pack-3", "Pack Three")],
      nextCursor: "cursor-3",
    });
    await settle();

    // A new trigger, for the page after.
    expect(packIds()).toEqual(["pack-1", "pack-2", "pack-3"]);
    expect(trigger().id).toBe("loadMorePacksTrigger3");

    // A page that fails stops the loading: Try Again shows, with no row.
    trigger().dispatchEvent(new CustomEvent("visible"));
    pages[1].reject(new Error("offline"));
    await settle();
    expect(row()).toBeNull();
    expect(query("#catalogRetryButton")).not.toBeNull();
    expectBottomSpacer(query("#catalogBottomSpacer"));

    query("#catalogRetryButton").dispatchEvent(
      new MouseEvent("click", { bubbles: true, composed: true }),
    );
    expect(appService.listAssetStorePacks).toHaveBeenLastCalledWith({
      cursor: "cursor-3",
      query: "",
    });
    expect(row().textContent.trim()).toBe("Loading asset packs");
    pages[2].resolve({ packs: [card("pack-4", "Pack Four")] });
    await settle();

    // The last page ends the list, with the room under it.
    expect(packIds()).toEqual(["pack-1", "pack-2", "pack-3", "pack-4"]);
    expect(row()).toBeNull();
    expect(query("#packGrid").nextElementSibling).toBe(
      query("#catalogBottomSpacer"),
    );
    expectBottomSpacer(query("#catalogBottomSpacer"));
    expect(appService.listAssetStorePacks).toHaveBeenCalledTimes(3);

    dialog.remove();
  });

  it("opens a pack from its card, then shows its details' description", async () => {
    let resolveDetails;
    appService.getAssetStorePack = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveDetails = resolve;
        }),
    );
    projectService.createResourceImportPlan = vi.fn(
      () => new Promise(() => {}),
    );
    const dialog = document.createElement(
      "rvn-resource-import-dialog-render-test",
    );
    document.body.append(dialog);
    dialog.store.startCatalogLoad({ requestId: "request-1" });
    dialog.store.setCatalogPage({
      packs: [card("pack-1", "Pack One")],
    });
    dialog.render();

    dialog.shadowRoot
      .querySelector('[data-pack-id="pack-1"]')
      .dispatchEvent(
        new MouseEvent("click", { bubbles: true, composed: true }),
      );
    const packMain = () => dialog.shadowRoot.querySelector("#packMain");
    // The card has no description, so the page opens without one, and a
    // pack has no screenshot gallery.
    expect(packMain()).not.toBeNull();
    expect(packMain().querySelector("rvn-asset-pack-gallery")).toBeNull();
    expect(packMain().textContent).not.toContain("About the pack.");

    resolveDetails({
      ...card("pack-1", "Pack One"),
      summary: "Masks and fades.",
      description: [
        { text: "About the pack." },
        {
          imageUrl: "https://files.example/diagram.png",
          alt: "A diagram",
          width: 800,
          height: 600,
        },
        { text: "• Masks" },
      ],
      versionName: "1.0.0",
      releaseNotes: "Adds masks.\nFixes fades.",
      ...packContents,
    });
    await settle();

    expect(packMain().textContent).toContain("About the pack.");
    expect(packMain().textContent).toContain("• Masks");
    // The summary sits in the pack info under the cover, not by the title.
    const packInfo = dialog.shadowRoot.querySelector("#packInfo");
    expect(packInfo.querySelector("#packSummary").textContent).toBe(
      "Masks and fades.",
    );
    expect(
      dialog.shadowRoot.querySelector("#packBackButton").parentElement
        .textContent,
    ).not.toContain("Masks and fades.");
    const image = packMain().querySelector(
      'rtgl-image[src="https://files.example/diagram.png"]',
    );
    expect(image.getAttribute("alt")).toBe("A diagram");
    expect(image.parentElement.getAttribute("style")).toContain(
      "aspect-ratio: 800 / 600",
    );
    expect(dialog.shadowRoot.querySelector("#packInfo").textContent).toContain(
      "1.0.0",
    );
    // The release notes follow the description.
    const releaseNotes = packMain().querySelector("#packReleaseNotes");
    expect(releaseNotes.textContent).toContain("What's new");
    expect(releaseNotes.textContent).toContain("Adds masks.\nFixes fades.");

    dialog.remove();
  });

  // Opens Pack One from its card. The asset store answers its details with
  // `licenseLabels` beside the pack and `license` in its data, each left out
  // when undefined, and the store client reads them as the app does.
  const openPack = async ({ categories, licenseLabels, license } = {}) => {
    const assetStore = createAssetStoreClient({
      url: "http://127.0.0.1:3100/asset-store/rpc",
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: {
              assetPack: {
                id: "pack-1",
                data: {
                  title: "Pack One",
                  pricing: { type: "FREE" },
                  assetCounts: { IMAGES: 2 },
                  listedAt: 1786492800000,
                  versionName: "1.0.0",
                  lastUpdatedAt: 1786579200000,
                  categories,
                  license,
                },
              },
              creator: { id: creator.id, name: creator.name },
              files: [],
              manifest: packContents.manifest,
              mediaFiles: [],
              licenseLabels,
            },
          }),
        ),
    });
    let details;
    appService.getAssetStorePack = ({ assetPackId }) => {
      details = assetStore.getAssetPackById({ assetPackId });
      return details;
    };
    const dialog = document.createElement(
      "rvn-resource-import-dialog-render-test",
    );
    document.body.append(dialog);
    dialog.store.setCatalogPage({ packs: [card("pack-1", "Pack One")] });
    dialog.render();
    dialog.shadowRoot
      .querySelector('[data-pack-id="pack-1"]')
      .dispatchEvent(
        new MouseEvent("click", { bubbles: true, composed: true }),
      );
    await details;
    await settle();
    return dialog;
  };

  it("shows specific pack labels and hides the section when only an unknown label remains", async () => {
    projectService.createResourceImportPlan = () => new Promise(() => {});
    for (const [categories, labels] of [
      [
        ["soundEffects", "backgroundMusic"],
        ["Background Music", "Sound Effects"],
      ],
      [["soundEffects"], ["Sound Effects"]],
      [["future"], []],
      [["future", "itemsProps"], ["Items & Props"]],
      [["future", "particles"], ["Particles"]],
      [[], []],
      [undefined, []],
    ]) {
      const dialog = await openPack({ categories });
      const info = dialog.shadowRoot.querySelector("#packInfo");
      expect(info.textContent).toContain("1.0.0");
      expect(info.textContent.includes("Categories")).toBe(labels.length > 0);
      expect(
        [...info.querySelectorAll("#packCategories rtgl-tag")].map(
          (tag) => tag.textContent,
        ),
      ).toEqual(labels);
      dialog.remove();
    }
  });

  // The License row's texts, in order.
  const licenseTexts = (dialog) =>
    [...dialog.shadowRoot.querySelectorAll("#packLicense rtgl-text")].map(
      (text) => text.textContent.trim(),
    );

  it("shows a pack's license by the labels the store sends, under its dates, and opens its page", async () => {
    appService.openUrl = vi.fn();
    projectService.createResourceImportPlan = vi.fn(
      () => new Promise(() => {}),
    );

    const dialog = await openPack({
      licenseLabels: {
        name: "CC BY 4.0",
        url: "https://creativecommons.org/licenses/by/4.0/legalcode",
      },
      license: { type: "CC-BY-4.0" },
    });
    const packInfo = dialog.shadowRoot.querySelector("#packInfo");
    const license = packInfo.querySelector("#packLicense");
    expect(licenseTexts(dialog)).toEqual(["License", "CC BY 4.0"]);
    // Without a summary, nothing follows the name.
    expect(license.querySelector("#packLicenseSummary")).toBeNull();
    // It follows the last update and comes before Import.
    expect(packInfo.textContent.indexOf("Last updated")).toBeLessThan(
      packInfo.textContent.indexOf("License"),
    );
    expect(
      license.compareDocumentPosition(
        packInfo.querySelector("#packImportButton"),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const link = license.querySelector("#packLicenseLink");
    expect(link.getAttribute("role")).toBe("link");
    expect(link.textContent.trim()).toBe("CC BY 4.0");
    // Underlined, so it reads as a link.
    expect(link.querySelector("rtgl-text").style.textDecoration).toBe(
      "underline",
    );

    link.dispatchEvent(
      new MouseEvent("click", { bubbles: true, composed: true }),
    );
    expect(appService.openUrl).toHaveBeenCalledWith(
      "https://creativecommons.org/licenses/by/4.0/legalcode",
    );
    link.dispatchEvent(
      new KeyboardEvent("keydown", { key: " ", bubbles: true }),
    );
    expect(appService.openUrl).toHaveBeenCalledTimes(1);
    link.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    expect(appService.openUrl).toHaveBeenCalledTimes(2);
    // Holding Enter down opens it only once.
    link.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        repeat: true,
        bubbles: true,
      }),
    );
    expect(appService.openUrl).toHaveBeenCalledTimes(2);
    dialog.remove();
  });

  it("lists a license's summary under its name, each line as the store wrote it", async () => {
    appService.openUrl = vi.fn();
    projectService.createResourceImportPlan = vi.fn(
      () => new Promise(() => {}),
    );

    const dialog = await openPack({
      licenseLabels: {
        name: "License Two",
        url: "https://routevn.com/licenses/license-two",
        summary: [
          { label: "Commercial use", value: "Allowed" },
          { label: "Credit", value: 1 },
          { label: "Credit", value: "Not required" },
        ],
      },
    });
    const license = dialog.shadowRoot.querySelector("#packLicense");
    // A line that is not two texts is left out.
    expect(licenseTexts(dialog)).toEqual([
      "License",
      "License Two",
      "Commercial use",
      "Allowed",
      "Credit",
      "Not required",
    ]);
    // One line each, its label muted as the panel's labels are.
    const lines = license.querySelectorAll("#packLicenseSummary > rtgl-view");
    expect(
      [...lines].map((line) =>
        [...line.querySelectorAll("rtgl-text")].map((text) => [
          text.textContent.trim(),
          text.getAttribute("c"),
        ]),
      ),
    ).toEqual([
      [
        ["Commercial use", "mu-fg"],
        ["Allowed", null],
      ],
      [
        ["Credit", "mu-fg"],
        ["Not required", null],
      ],
    ]);
    // A RouteVN page opens as a Creative Commons one does.
    license
      .querySelector("#packLicenseLink")
      .dispatchEvent(
        new MouseEvent("click", { bubbles: true, composed: true }),
      );
    expect(appService.openUrl).toHaveBeenCalledWith(
      "https://routevn.com/licenses/license-two",
    );
    dialog.remove();

    // A page on another site is left out, and the name shows alone.
    const elsewhere = await openPack({
      licenseLabels: {
        name: "License One",
        url: "https://example.com/license",
      },
    });
    expect(licenseTexts(elsewhere)).toEqual(["License", "License One"]);
    expect(elsewhere.shadowRoot.querySelector("#packLicenseLink")).toBeNull();
    elsewhere.remove();
  });

  // A license with every code in its name and a summary line for each, the
  // last with a hint about it.
  const claimsHint =
    "The publisher may claim videos and streams that use these assets through systems such as YouTube Content ID. A claim may take ad revenue or mute the music. It may not block or take down a video.";
  const licenseWithHint = {
    name: "RouteVN Asset License 1.0 (NC, NM, CR, NS, CI)",
    url: "https://routevn.com/en/agreement/asset-license/1-0/",
    summary: [
      { label: "Commercial use", value: "Not allowed" },
      { label: "Modifications", value: "Not allowed" },
      { label: "Credit", value: "Required" },
      { label: "Sexual content", value: "Not allowed" },
      { label: "Content identification", value: "Claims", hint: claimsHint },
    ],
  };
  // The same license with a second hint, on a line that others follow.
  const creditHint = "Name the publisher where your credits show.";
  const twoHintLines = licenseWithHint.summary.map((line) =>
    line.label === "Credit" ? { ...line, hint: creditHint } : line,
  );
  const licenseWithTwoHints = { ...licenseWithHint, summary: twoHintLines };

  // A summary line's row as a license without hints has it: the label on the
  // left, muted, and the value at the right edge.
  const rowMarkup = ({ label, value }) =>
    `<rtgl-view d="h" w="f" g="sm" wrap=""><rtgl-text s="sm" c="mu-fg" w="1fg">${label}</rtgl-text><rtgl-text s="sm">${value}</rtgl-text></rtgl-view>`;

  // A License row's summary, with its lines' rows and their question marks,
  // in order.
  const summaryOf = (dialog) => {
    const summary = dialog.shadowRoot.querySelector("#packLicenseSummary");
    return {
      summary,
      rows: [...summary.children],
      marks: [...summary.querySelectorAll("button")],
    };
  };

  // The hint on screen: the text of the page's tooltip while it is open.
  const shownHint = (dialog) => {
    const tooltip = dialog.shadowRoot.querySelector("rtgl-tooltip");
    return tooltip?.hasAttribute("open")
      ? tooltip.getAttribute("content")
      : undefined;
  };

  const pointerEnters = (element) =>
    element.dispatchEvent(new MouseEvent("mouseenter"));
  const pointerLeaves = (element) =>
    element.dispatchEvent(new MouseEvent("mouseleave"));
  const pressAt = (element) =>
    element.dispatchEvent(
      new MouseEvent("pointerdown", { bubbles: true, composed: true }),
    );
  const clickAt = (element) =>
    element.dispatchEvent(
      new MouseEvent("click", { bubbles: true, composed: true }),
    );

  it("puts a question mark after the label of a summary line that has a hint, and on no other line", async () => {
    projectService.createResourceImportPlan = vi.fn(
      () => new Promise(() => {}),
    );

    const dialog = await openPack({
      licenseLabels: licenseWithTwoHints,
      // Whatever the license's type.
      license: { type: "CC-BY-4.0" },
    });
    // The whole name, then every line's label and value. No hint is among
    // the page's texts.
    expect(licenseTexts(dialog)).toEqual([
      "License",
      "RouteVN Asset License 1.0 (NC, NM, CR, NS, CI)",
      ...twoHintLines.flatMap(({ label, value }) => [label, value]),
    ]);
    expect(dialog.shadowRoot.textContent).not.toContain(creditHint);
    expect(dialog.shadowRoot.textContent).not.toContain(claimsHint);
    const { summary, rows, marks } = summaryOf(dialog);
    // One row a line, with nothing under a row and nothing after the last.
    expect(rows).toHaveLength(5);
    expect(summary.nextElementSibling).toBeNull();
    // A line without a hint has the row it has in a license without hints.
    for (const index of [0, 1, 3]) {
      expect(rows[index].outerHTML).toBe(rowMarkup(twoHintLines[index]));
    }
    expect(marks).toHaveLength(2);
    for (const [mark, index] of [
      [marks[0], 2],
      [marks[1], 4],
    ]) {
      const line = twoHintLines[index];
      const row = rows[index];
      // The row itself is any line's row.
      expect(row.cloneNode(false).outerHTML).toBe(
        '<rtgl-view d="h" w="f" g="sm" wrap=""></rtgl-view>',
      );
      // The label, the question mark, then the value.
      expect(
        [...row.querySelectorAll("rtgl-text, button")].map((element) =>
          element.textContent.trim(),
        ),
      ).toEqual([line.label, "?", line.value]);
      const [label, value] = row.querySelectorAll("rtgl-text");
      // The question mark comes right after the label's text: the two
      // together take the room a label alone takes on another line, so the
      // value still ends the row at the right edge.
      expect(label.outerHTML).toBe(
        `<rtgl-text s="sm" c="mu-fg">${line.label}</rtgl-text>`,
      );
      expect(mark.previousElementSibling).toBe(label);
      expect(mark.nextElementSibling).toBeNull();
      expect(mark.parentElement.getAttribute("w")).toBe("1fg");
      expect(mark.parentElement.parentElement).toBe(row);
      expect(row.children).toHaveLength(2);
      expect(row.lastElementChild).toBe(value);
      expect(value.outerHTML).toBe(
        `<rtgl-text s="sm">${line.value}</rtgl-text>`,
      );
      // A button, so the keyboard reaches it, named by its hint.
      expect(mark.localName).toBe("button");
      expect(mark.type).toBe("button");
      expect(mark.getAttribute("aria-label")).toBe(line.hint);
    }
    // No hint shows before a question mark is pointed at or focused.
    expect(dialog.shadowRoot.querySelectorAll("rtgl-tooltip")).toHaveLength(1);
    expect(shownHint(dialog)).toBeUndefined();
    dialog.remove();
  });

  it("shows a hint in a tooltip while the pointer is on its question mark or it has focus", async () => {
    projectService.createResourceImportPlan = vi.fn(
      () => new Promise(() => {}),
    );

    const dialog = await openPack({ licenseLabels: licenseWithTwoHints });
    const [creditMark, claimsMark] = summaryOf(dialog).marks;

    pointerEnters(claimsMark);
    expect(shownHint(dialog)).toBe(claimsHint);
    // Only in the tooltip: the License row stays as it was.
    expect(licenseTexts(dialog)).toHaveLength(12);
    expect(summaryOf(dialog).rows).toHaveLength(5);
    pointerLeaves(claimsMark);
    expect(shownHint(dialog)).toBeUndefined();

    // Keyboard focus shows a hint as the pointer does.
    creditMark.focus();
    expect(dialog.shadowRoot.activeElement).toBe(creditMark);
    expect(shownHint(dialog)).toBe(creditHint);
    creditMark.blur();
    expect(shownHint(dialog)).toBeUndefined();

    // The one tooltip shows the hint of the question mark pointed at last.
    pointerEnters(creditMark);
    pointerEnters(claimsMark);
    expect(shownHint(dialog)).toBe(claimsHint);
    expect(dialog.shadowRoot.querySelectorAll("rtgl-tooltip")).toHaveLength(1);
    pointerLeaves(claimsMark);
    expect(shownHint(dialog)).toBeUndefined();
    dialog.remove();
  });

  it("opens a hint above a question mark low in the window and below one high in it", async () => {
    projectService.createResourceImportPlan = vi.fn(
      () => new Promise(() => {}),
    );

    const dialog = await openPack({ licenseLabels: licenseWithHint });
    const [mark] = summaryOf(dialog).marks;
    const tooltip = dialog.shadowRoot.querySelector("rtgl-tooltip");
    const placeMarkAt = (top) => {
      mark.getBoundingClientRect = () => ({
        left: 900,
        right: 916,
        width: 16,
        top,
        bottom: top + 16,
        height: 16,
      });
    };
    const position = () =>
      ["place", "x", "y"].map((name) => tooltip.getAttribute(name));

    // Centered on the question mark, a little away from it.
    const low = window.innerHeight - 100;
    placeMarkAt(low);
    pointerEnters(mark);
    expect(position()).toEqual(["t", "908", String(low - 8)]);
    pointerLeaves(mark);

    placeMarkAt(100);
    mark.focus();
    expect(position()).toEqual(["b", "908", "124"]);
    expect(shownHint(dialog)).toBe(claimsHint);
    dialog.remove();
  });

  it("shows a hint when its question mark is tapped and hides it at a press anywhere else", async () => {
    projectService.createResourceImportPlan = vi.fn(
      () => new Promise(() => {}),
    );

    const dialog = await openPack({ licenseLabels: licenseWithHint });
    const [mark] = summaryOf(dialog).marks;

    // A tap that neither moves the pointer onto the question mark nor
    // focuses it still clicks it.
    clickAt(mark);
    expect(shownHint(dialog)).toBe(claimsHint);
    // Another tap on it leaves its hint open, from its press on.
    pressAt(mark);
    expect(shownHint(dialog)).toBe(claimsHint);
    clickAt(mark);
    expect(shownHint(dialog)).toBe(claimsHint);
    pressAt(dialog.shadowRoot.querySelector("#packMain"));
    expect(shownHint(dialog)).toBeUndefined();

    // Also a press on the page's own panel, beside the question mark.
    clickAt(mark);
    pressAt(mark.parentElement);
    expect(shownHint(dialog)).toBeUndefined();
    dialog.remove();
  });

  it("keeps a hint open when its own tooltip takes focus from its question mark", async () => {
    projectService.createResourceImportPlan = vi.fn(
      () => new Promise(() => {}),
    );

    const dialog = await openPack({ licenseLabels: licenseWithHint });
    const [mark] = summaryOf(dialog).marks;
    const tooltip = dialog.shadowRoot.querySelector("rtgl-tooltip");
    const focusGoesTo = (element) =>
      mark.dispatchEvent(new FocusEvent("blur", { relatedTarget: element }));

    // A browser moves focus into the tooltip as it opens, a moment after a
    // tap or the Tab key focused the question mark. The question mark takes
    // focus back, without scrolling to it, and its hint stays.
    mark.focus();
    expect(shownHint(dialog)).toBe(claimsHint);
    const focus = vi.spyOn(mark, "focus");
    focusGoesTo(tooltip);
    expect(focus).toHaveBeenCalledTimes(1);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(shownHint(dialog)).toBe(claimsHint);

    // Focus that goes anywhere else, or nowhere, closes it and stays there.
    focusGoesTo(dialog.shadowRoot.querySelector("#packImportButton"));
    expect(shownHint(dialog)).toBeUndefined();
    pointerEnters(mark);
    expect(shownHint(dialog)).toBe(claimsHint);
    focusGoesTo(null);
    expect(shownHint(dialog)).toBeUndefined();
    expect(focus).toHaveBeenCalledTimes(1);
    dialog.remove();
  });

  it("gives a hint to its question mark and its tooltip as text, never markup", async () => {
    projectService.createResourceImportPlan = vi.fn(
      () => new Promise(() => {}),
    );

    const hint =
      'Say "yes" & \'no\' to <b>bold</b> text, ${line.value} and ?open x=1 place="b".';
    const dialog = await openPack({
      licenseLabels: {
        name: "License Two",
        summary: [{ label: "Credit", value: "Required", hint }],
      },
    });
    const { rows, marks } = summaryOf(dialog);
    expect(marks).toHaveLength(1);
    const [mark] = marks;
    // The whole hint is the question mark's name, and makes nothing else
    // of it.
    expect(mark.getAttribute("aria-label")).toBe(hint);
    expect([...mark.attributes].map(({ name }) => name).sort()).toEqual([
      "aria-label",
      "class",
      "data-tooltip",
      "id",
      "type",
    ]);
    expect(mark.type).toBe("button");
    expect(mark.textContent).toBe("?");
    expect(mark.children).toHaveLength(0);

    pointerEnters(mark);
    const tooltip = dialog.shadowRoot.querySelector("rtgl-tooltip");
    // The tooltip takes the hint as its text, and nothing else from it.
    expect(tooltip.getAttribute("content")).toBe(hint);
    expect([...tooltip.attributes].map(({ name }) => name).sort()).toEqual([
      "content",
      "open",
      "place",
      "x",
      "y",
    ]);
    expect(tooltip.childNodes).toHaveLength(0);
    expect(dialog.shadowRoot.querySelector("b")).toBeNull();
    expect(licenseTexts(dialog)).toEqual([
      "License",
      "License Two",
      "Credit",
      "Required",
    ]);
    expect(rows).toHaveLength(1);
    dialog.remove();
  });

  it("puts no question mark on a line whose hint can't be shown, and keeps the line", async () => {
    projectService.createResourceImportPlan = vi.fn(
      () => new Promise(() => {}),
    );

    const lines = [
      { label: "Line one", value: "A number", hint: 1 },
      { label: "Line two", value: "Empty", hint: "" },
      { label: "Line three", value: "501 characters", hint: "x".repeat(501) },
      { label: "Line four", value: "500 characters", hint: "y".repeat(500) },
      { label: "Line five", value: "A list", hint: ["Hint one."] },
    ];
    const dialog = await openPack({
      licenseLabels: { name: "License Two", summary: lines },
    });
    expect(licenseTexts(dialog)).toEqual([
      "License",
      "License Two",
      ...lines.flatMap(({ label, value }) => [label, value]),
    ]);
    const { rows, marks } = summaryOf(dialog);
    expect(rows).toHaveLength(5);
    for (const index of [0, 1, 2, 4]) {
      expect(rows[index].outerHTML).toBe(rowMarkup(lines[index]));
    }
    // The longest hint a line may have shows whole.
    expect(marks).toHaveLength(1);
    expect(rows[3].contains(marks[0])).toBe(true);
    pointerEnters(marks[0]);
    expect(shownHint(dialog)).toBe("y".repeat(500));
    dialog.remove();
  });

  it("closes an open hint when its pack page is left or covered, and shows none on coming back", async () => {
    appService.getAssetStoreCreator = vi.fn(async () => ({
      creator,
      packs: [card("pack-1", "Pack One")],
    }));
    projectService.createResourceImportPlan = vi.fn(async () => ({
      valid: true,
      plan: createPlan(),
    }));

    const dialog = await openPack({ licenseLabels: licenseWithHint });
    await settle();
    const find = (selector) => dialog.shadowRoot.querySelector(selector);
    // The pointer stays on the question mark from here on, as it does when
    // the keyboard leaves the page, so no mouseleave closes the hint.
    const pointAtMark = () => {
      pointerEnters(summaryOf(dialog).marks[0]);
      expect(shownHint(dialog)).toBe(claimsHint);
    };
    const expectPackPageWithoutHint = () => {
      expect(find("#packLicenseSummary")).not.toBeNull();
      expect(shownHint(dialog)).toBeUndefined();
    };
    const expectOtherPageWithoutHint = () => {
      expect(find("#packInfo")).toBeNull();
      expect(find("rtgl-tooltip")).toBeNull();
    };

    // On to the creator's page and back, twice: the page loads the first
    // time and opens again as it was the second.
    for (const visit of [1, 2]) {
      pointAtMark();
      clickAt(find("#packCreatorButton"));
      await settle();
      expect(appService.getAssetStoreCreator).toHaveBeenCalledTimes(1);
      expect(find("#creatorPackGrid"), `visit ${visit}`).not.toBeNull();
      expectOtherPageWithoutHint();
      clickAt(find("#creatorBackButton"));
      expectPackPageWithoutHint();
    }

    // On to choosing what to import and back.
    pointAtMark();
    clickAt(find("#packImportButton"));
    expect(find("#selectionBackButton")).not.toBeNull();
    expectOtherPageWithoutHint();
    clickAt(find("#selectionBackButton"));
    expectPackPageWithoutHint();

    // Under an asset's full-screen preview.
    pointAtMark();
    clickAt(find("[data-asset-source-id]"));
    expect(find("#assetPreviewDialog")).not.toBeNull();
    expectPackPageWithoutHint();

    // Back to the store list, and into the pack again.
    pointAtMark();
    clickAt(find("#packBackButton"));
    expectOtherPageWithoutHint();
    clickAt(find('[data-pack-id="pack-1"]'));
    await settle();
    await settle();
    expectPackPageWithoutHint();

    // The dialog closing.
    pointAtMark();
    dialog.store.syncFromProps({ props: { open: false } });
    dialog.render();
    expect(shownHint(dialog)).toBeUndefined();
    dialog.remove();
  });

  it("shows a license without hints as before, whatever else the store sends with it", async () => {
    projectService.createResourceImportPlan = vi.fn(
      () => new Promise(() => {}),
    );

    const lines = licenseWithHint.summary.map(({ label, value }) => ({
      label,
      value,
    }));
    for (const more of [
      {},
      // Only a line has a hint, and the app reads no `notes`.
      { hint: "Hint one.", notes: ["Hint one."] },
    ]) {
      const dialog = await openPack({
        licenseLabels: { ...licenseWithHint, summary: lines, ...more },
      });
      expect(licenseTexts(dialog)).toEqual([
        "License",
        "RouteVN Asset License 1.0 (NC, NM, CR, NS, CI)",
        ...lines.flatMap(({ label, value }) => [label, value]),
      ]);
      // The summary is its lines' rows and nothing more, and it ends the
      // License row.
      const { summary } = summaryOf(dialog);
      expect(summary.innerHTML).toBe(lines.map(rowMarkup).join(""));
      expect(summary.nextElementSibling).toBeNull();
      expect(shownHint(dialog)).toBeUndefined();
      dialog.remove();
    }

    // Without lines there is nothing to hint at: not for a license with
    // no summary, and not for one from an older store, whatever its data
    // carries.
    for (const answer of [
      {
        licenseLabels: {
          name: "License Two",
          hint: "Hint one.",
          notes: ["Hint one."],
        },
      },
      {
        license: {
          type: "CC-BY-4.0",
          summary: [{ label: "Credit", value: "Required", hint: "Hint one." }],
          hint: "Hint one.",
          notes: ["Hint one."],
        },
      },
    ]) {
      const dialog = await openPack(answer);
      const license = dialog.shadowRoot.querySelector("#packLicense");
      expect(licenseTexts(dialog)).toHaveLength(2);
      expect(license.querySelector("#packLicenseSummary")).toBeNull();
      expect(license.querySelector("button")).toBeNull();
      expect(dialog.shadowRoot.innerHTML).not.toContain("Hint one.");
      dialog.remove();
    }
  });

  it("shows no License row when the store's labels say there is none", async () => {
    projectService.createResourceImportPlan = vi.fn(
      () => new Promise(() => {}),
    );

    // Not even for a license type the app knows.
    for (const answer of [
      { licenseLabels: null, license: { type: "CC-BY-4.0" } },
      { licenseLabels: null },
      {},
    ]) {
      const dialog = await openPack(answer);
      const packInfo = dialog.shadowRoot.querySelector("#packInfo");
      expect(packInfo.textContent).toContain("1.0.0");
      expect(packInfo.querySelector("#packLicense")).toBeNull();
      expect(packInfo.textContent).not.toContain("License");
      dialog.remove();
    }
  });

  it("shows a license from an older store, which sends no labels, by its data", async () => {
    appService.openUrl = vi.fn();
    projectService.createResourceImportPlan = vi.fn(
      () => new Promise(() => {}),
    );

    // A license the app knows, by type alone, links its page.
    const known = await openPack({ license: { type: "CC-BY-4.0" } });
    expect(licenseTexts(known)).toEqual(["License", "CC BY 4.0"]);
    known.shadowRoot
      .querySelector("#packLicenseLink")
      .dispatchEvent(
        new MouseEvent("click", { bubbles: true, composed: true }),
      );
    expect(appService.openUrl).toHaveBeenCalledWith(
      "https://creativecommons.org/licenses/by/4.0/",
    );
    known.remove();

    // Another shows its identifier, with no link.
    const unknown = await openPack({ license: { type: "CC-BY-SA-4.0" } });
    expect(licenseTexts(unknown)).toEqual(["License", "CC-BY-SA-4.0"]);
    expect(unknown.shadowRoot.querySelector("#packLicenseLink")).toBeNull();
    // A name that opens nothing is not underlined.
    for (const text of unknown.shadowRoot.querySelectorAll(
      "#packLicense rtgl-text",
    )) {
      expect(text.style.textDecoration).toBe("");
    }
    unknown.remove();

    // The name and page the license carries, and never a Custom license's
    // terms.
    const custom = await openPack({
      license: {
        type: "CUSTOM",
        name: "Custom license",
        text: "You may use these assets in visual novels.\n\nNo NFTs.",
      },
    });
    expect(licenseTexts(custom)).toEqual(["License", "Custom license"]);
    expect(custom.shadowRoot.querySelector("#packLicenseLink")).toBeNull();
    expect(custom.shadowRoot.textContent).not.toContain("No NFTs.");
    custom.remove();
  });

  it("previews a color as a swatch of its value, on its card and full screen", () => {
    const dialog = document.createElement(
      "rvn-resource-import-dialog-render-test",
    );
    document.body.append(dialog);
    const pack = {
      ...card("pack-1", "Pack One"),
      assetCounts: [
        { assetType: "IMAGES", count: 2 },
        { assetType: "COLORS", count: 1 },
      ],
      description: [],
    };
    dialog.store.startOpeningPack({ operationId: "operation-1", pack });
    dialog.store.setPackDetails({ pack });
    dialog.store.setPackPage({
      plan: {
        ...createPlan(),
        resources: [
          {
            sourceId: "colors:color-0",
            resourceType: "colors",
            type: "color",
            name: "Highlight",
            colorHex: "#FFD84D",
          },
        ],
        reviewSections: [
          {
            resourceType: "colors",
            items: [{ kind: "resources", sourceIds: ["colors:color-0"] }],
          },
        ],
      },
    });
    dialog.render();

    const colorCard = dialog.shadowRoot.querySelector(
      '[data-asset-source-id="colors:color-0"]',
    );
    expect(colorCard.querySelector("rtgl-svg")).toBeNull();
    expect(
      colorCard.querySelector('[style*="background-color: #FFD84D"]'),
    ).not.toBeNull();
    expect(colorCard.textContent).toContain("Highlight");
    expect(colorCard.textContent).toContain("#FFD84D");

    colorCard.dispatchEvent(
      new MouseEvent("click", { bubbles: true, composed: true }),
    );
    const swatch = dialog.shadowRoot.querySelector("#assetPreviewSwatch");
    expect(swatch.getAttribute("style")).toContain("background-color: #FFD84D");
    const preview = dialog.shadowRoot.querySelector("#assetPreviewOverlay");
    expect(preview.textContent).toContain("Highlight");
    expect(preview.textContent).toContain("#FFD84D");

    dialog.remove();
  });

  it("plays a sound's card in a bar at the bottom of the pack page instead of full screen, which its player's close button or Escape closes", () => {
    // Web Audio, which jsdom lacks.
    window.AudioContext = class {};
    const dialog = document.createElement(
      "rvn-resource-import-dialog-render-test",
    );
    document.body.append(dialog);
    const cancelled = vi.fn();
    dialog.addEventListener("import-cancelled", cancelled);
    const pack = { ...card("pack-1", "Pack One"), description: [] };
    dialog.store.startOpeningPack({ operationId: "operation-1", pack });
    dialog.store.setPackDetails({ pack });
    const plan = {
      ...createPlan(),
      resources: ["One", "Two"].map((name, index) => ({
        sourceId: `sounds:sound-${index + 1}`,
        resourceType: "sounds",
        type: "sound",
        name: `Theme ${name}`,
        largePreviewSourceId: `file-sound-${index + 1}`,
      })),
      reviewSections: [
        {
          resourceType: "sounds",
          items: [
            {
              kind: "resources",
              sourceIds: ["sounds:sound-1", "sounds:sound-2"],
            },
          ],
        },
      ],
    };
    dialog.store.setPackPage({ plan });
    dialog.render();
    const root = dialog.shadowRoot;
    const clickCard = (sourceId) =>
      root
        .querySelector(`[data-asset-source-id="${sourceId}"]`)
        .dispatchEvent(
          new MouseEvent("click", { bubbles: true, composed: true }),
        );
    const bar = () => root.querySelector("#packSoundBar");
    const barMedia = () =>
      bar().querySelector("rvn-resource-import-preview-media");
    expect(bar()).toBeNull();

    // The sound plays in a bar under the page, as on the Sounds page, and
    // nothing opens over the page.
    clickCard("sounds:sound-1");
    expect(root.querySelector("#assetPreviewOverlay")).toBeNull();
    expect(bar().parentElement).toBe(root.querySelector("#dialogContent"));
    expect(bar().previousElementSibling).toBe(
      root.querySelector("#packScroll"),
    );
    expect(barMedia().hasAttribute("bar")).toBe(true);
    expect(barMedia().getAttribute("planId")).toBe("plan-1");
    expect(barMedia().getAttribute("sourceFileId")).toBe("file-sound-1");
    expect(barMedia().getAttribute("label")).toBe("Theme One");
    expect(audioService.unlock).toHaveBeenCalledTimes(1);

    // Another sound's card plays that one in its place, in a new player
    // that reads its file.
    const firstMedia = barMedia();
    clickCard("sounds:sound-2");
    expect(root.querySelectorAll("#packSoundBar")).toHaveLength(1);
    expect(barMedia()).not.toBe(firstMedia);
    expect(firstMedia.isConnected).toBe(false);
    expect(barMedia().getAttribute("sourceFileId")).toBe("file-sound-2");
    expect(barMedia().getAttribute("label")).toBe("Theme Two");

    // The player's close button closes the bar, and only it.
    barMedia().dispatchEvent(
      new CustomEvent("audio-player-close", { bubbles: true, composed: true }),
    );
    expect(bar()).toBeNull();
    expect(root.querySelector("#packScroll")).not.toBeNull();
    expect(cancelled).not.toHaveBeenCalled();

    // Escape closes the bar before the store.
    clickCard("sounds:sound-1");
    root.querySelector("#dialog").dispatchEvent(new CustomEvent("close"));
    expect(bar()).toBeNull();
    expect(root.querySelector("#packScroll")).not.toBeNull();
    expect(cancelled).not.toHaveBeenCalled();
    root.querySelector("#dialog").dispatchEvent(new CustomEvent("close"));
    expect(cancelled).toHaveBeenCalledTimes(1);

    // The close button, in view above the bar, closes the store at once.
    cancelled.mockClear();
    dialog.store.syncFromProps({ props: { open: true }, reset: true });
    dialog.store.startOpeningPack({ operationId: "operation-2", pack });
    dialog.store.setPackDetails({ pack });
    dialog.store.setPackPage({ plan });
    dialog.render();
    clickCard("sounds:sound-1");
    expect(bar()).not.toBeNull();
    root
      .querySelector("#dialogCloseButton")
      .dispatchEvent(
        new MouseEvent("click", { bubbles: true, composed: true }),
      );
    expect(cancelled).toHaveBeenCalledTimes(1);

    dialog.remove();
    delete window.AudioContext;
  });

  it("opens a character's page from its card, without an explorer and no wider than the pack page: sprites by folder, and the picked one's details", () => {
    const dialog = document.createElement(
      "rvn-resource-import-dialog-render-test",
    );
    document.body.append(dialog);
    const pack = { ...card("pack-1", "Pack One"), description: [] };
    dialog.store.startOpeningPack({ operationId: "operation-1", pack });
    dialog.store.setPackDetails({ pack });
    dialog.store.setPackPage({ plan: createCharacterPlan() });
    dialog.render();
    const root = dialog.shadowRoot;
    const click = (element) =>
      element.dispatchEvent(
        new MouseEvent("click", { bubbles: true, composed: true }),
      );

    // The card shows the avatar and counts the sprites under the name.
    const characterCard = root.querySelector(
      '[data-asset-source-id="characters:character-1"]',
    );
    expect(
      characterCard
        .querySelector("rvn-resource-import-preview-media")
        .getAttribute("sourceFileId"),
    ).toBe("file-avatar");
    expect(characterCard.textContent).toContain("3 sprites");

    // It opens a page of its own, in place of the pack page: Back and the
    // name over the sprites, and the details beside them. There is no file
    // explorer, and the page is no wider than the pack page's content.
    click(characterCard);
    expect(root.querySelector("#packMain")).toBeNull();
    expect(root.querySelector("#assetPreviewOverlay")).toBeNull();
    const header = root.querySelector("#characterHeader");
    expect(header.querySelector("#characterBackButton")).not.toBeNull();
    expect(header.textContent.trim()).toBe("Character One");
    expect(root.querySelector("rvn-base-file-explorer")).toBeNull();
    const page = root.querySelector("#characterPage");
    expect(page.getAttribute("style")).toContain("max-width: 1200px");
    expect(page.querySelector("#characterHeader")).toBe(header);
    expect(page.querySelector("#characterDetailPanel")).not.toBeNull();
    const sprites = root.querySelector("#characterSprites");
    expect(sprites.textContent).toContain("The lead.");

    // The sprites outside a folder first, under "Sprites", then the folder's.
    const groupLabels = () =>
      [...sprites.querySelectorAll("[data-group-id]")].map((toggle) =>
        toggle.textContent.trim(),
      );
    expect(groupLabels()).toEqual(["Sprites", "Faces"]);
    const spriteCards = () => [...sprites.querySelectorAll("[data-sprite-id]")];
    expect(spriteCards().map((sprite) => sprite.textContent.trim())).toEqual([
      "Plain",
      "Happy",
      "Sad",
    ]);
    expect(
      spriteCards().map((sprite) =>
        sprite
          .querySelector("rvn-resource-import-preview-media")
          .getAttribute("sourceFileId"),
      ),
    ).toEqual(["file-plain", "file-happy-thumbnail", "file-sad"]);

    // The details show the first sprite's image, name and file.
    const details = () => root.querySelector("#characterDetailPanel");
    const detailFile = () =>
      details()
        .querySelector(
          ".characterDetailPreview rvn-resource-import-preview-media",
        )
        .getAttribute("sourceFileId");
    expect(detailFile()).toBe("file-plain");
    expect(details().textContent).toContain("Plain");
    expect(root.querySelector("#characterDetail").fields).toEqual([
      { type: "slot", slot: "sprite-preview", label: "" },
      { type: "text", label: "File Type", value: "image/png" },
    ]);
    expect(
      root
        .querySelector('[data-sprite-id="sprite-plain"]')
        .getAttribute("aria-current"),
    ).toBe("true");

    // A sprite's card picks it, and mounts a new preview that reads its
    // file.
    const firstPreview = details().querySelector(
      "rvn-resource-import-preview-media",
    );
    click(root.querySelector('[data-sprite-id="sprite-happy"]'));
    expect(
      details().querySelector("rvn-resource-import-preview-media"),
    ).not.toBe(firstPreview);
    expect(detailFile()).toBe("file-happy");
    expect(details().textContent).toContain("Happy");
    expect(
      root
        .querySelector('[data-sprite-id="sprite-plain"]')
        .getAttribute("aria-current"),
    ).toBe("false");

    click(root.querySelector('[data-sprite-id="sprite-sad"]'));
    expect(detailFile()).toBe("file-sad");
    // The details are beside the sprites, so no sheet opens.
    expect(root.querySelector("#characterSheet")).toBeNull();

    // A folder's header collapses its group, and opens it again.
    const facesToggle = () =>
      sprites.querySelector('[data-group-id="folder-faces"]');
    click(facesToggle());
    expect(facesToggle().getAttribute("aria-expanded")).toBe("false");
    expect(spriteCards().map((sprite) => sprite.dataset.spriteId)).toEqual([
      "sprite-plain",
    ]);
    click(facesToggle());
    expect(facesToggle().getAttribute("aria-expanded")).toBe("true");
    expect(spriteCards()).toHaveLength(3);

    // Back returns to the pack page.
    click(root.querySelector("#characterBackButton"));
    expect(root.querySelector("#characterSprites")).toBeNull();
    expect(root.querySelector("#packMain")).not.toBeNull();

    dialog.remove();
  });

  it("opens a sprite's details in a sheet on phones, which a tap outside or Back closes", () => {
    viewport.width = 390;
    const dialog = document.createElement(
      "rvn-resource-import-dialog-render-test",
    );
    document.body.append(dialog);
    const cancelled = vi.fn();
    dialog.addEventListener("import-cancelled", cancelled);
    const pack = { ...card("pack-1", "Pack One"), description: [] };
    dialog.store.startOpeningPack({ operationId: "operation-1", pack });
    dialog.store.setPackDetails({ pack });
    dialog.store.setPackPage({ plan: createCharacterPlan() });
    dialog.render();
    const root = dialog.shadowRoot;
    const click = (element) =>
      element.dispatchEvent(
        new MouseEvent("click", { bubbles: true, composed: true }),
      );
    click(
      root.querySelector('[data-asset-source-id="characters:character-1"]'),
    );

    // The page opens on the sprites alone: no sheet and no picture above
    // them. The details panel, hidden on phones by the styles, loads its
    // preview only when seen.
    expect(root.querySelector("#characterSheet")).toBeNull();
    expect(root.querySelector("#characterMobilePreview")).toBeNull();
    expect(
      root
        .querySelector(
          "#characterDetailPanel rvn-resource-import-preview-media",
        )
        .hasAttribute("lazy"),
    ).toBe(true);

    // A sprite's card opens its details in a sheet: its name, its image
    // and its file.
    const sheet = () => root.querySelector("#characterSheet");
    const sheetFile = () =>
      sheet()
        .querySelector("rvn-resource-import-preview-media")
        .getAttribute("sourceFileId");
    click(root.querySelector('[data-sprite-id="sprite-happy"]'));
    expect(sheet().hasAttribute("open")).toBe(true);
    expect(sheet().textContent).toContain("Happy");
    expect(sheetFile()).toBe("file-happy");
    expect(root.querySelector("#characterSheetDetail").fields).toEqual([
      { type: "slot", slot: "sprite-preview", label: "" },
      { type: "text", label: "File Type", value: "image/png" },
    ]);
    expect(
      root
        .querySelector('[data-sprite-id="sprite-happy"]')
        .getAttribute("aria-current"),
    ).toBe("true");

    // A tap outside the sheet closes it, and only it: its close event does
    // not reach the dialog's.
    click(sheet().shadowRoot.querySelector("#overlay"));
    expect(sheet()).toBeNull();
    expect(root.querySelector("#characterSprites")).not.toBeNull();
    expect(cancelled).not.toHaveBeenCalled();

    // Back closes the sheet, and leaves the store open on the page.
    click(root.querySelector('[data-sprite-id="sprite-sad"]'));
    expect(sheetFile()).toBe("file-sad");
    root.querySelector("#dialog").dispatchEvent(new CustomEvent("close"));
    expect(sheet()).toBeNull();
    expect(root.querySelector("#characterSprites")).not.toBeNull();
    expect(cancelled).not.toHaveBeenCalled();

    // With the sheet closed, Back closes the store.
    root.querySelector("#dialog").dispatchEvent(new CustomEvent("close"));
    expect(cancelled).toHaveBeenCalledTimes(1);

    dialog.remove();
  });

  it("shows a character card's first sprite when it has no avatar", () => {
    const dialog = document.createElement(
      "rvn-resource-import-dialog-render-test",
    );
    document.body.append(dialog);
    dialog.store.setPlan({
      plan: {
        ...createPlan(),
        resources: [
          {
            sourceId: "characters:character-1",
            resourceType: "characters",
            type: "character",
            name: "Character One",
            previewSourceId: "file-plain",
            spriteCount: 1,
            spriteSections: [
              {
                folderNames: [],
                sprites: [
                  {
                    id: "sprite-plain",
                    name: "Plain",
                    previewSourceId: "file-plain",
                    largePreviewSourceId: "file-plain",
                  },
                ],
              },
            ],
          },
        ],
        reviewSections: [
          {
            resourceType: "characters",
            items: [
              { kind: "resources", sourceIds: ["characters:character-1"] },
            ],
          },
        ],
      },
    });
    dialog.render();

    // Choose Resources counts the sprites too.
    const selectionCard = dialog.shadowRoot.querySelector(
      '[data-resource-source-id="characters:character-1"]',
    );
    expect(
      selectionCard
        .querySelector("rvn-resource-import-preview-media")
        .getAttribute("sourceFileId"),
    ).toBe("file-plain");
    expect(selectionCard.textContent).toContain("1 sprite");

    dialog.remove();
  });

  it("keeps profile cards visible while loading and retrying an older page", async () => {
    let fail;
    const deferred = new Promise((_resolve, reject) => {
      fail = reject;
    });
    const first = card("pack-1", "Pack One");
    appService.getAssetStoreCreator = vi
      .fn()
      .mockResolvedValueOnce({ creator, packs: [first], nextCursor: "older" })
      .mockReturnValueOnce(deferred)
      .mockResolvedValueOnce({
        creator,
        packs: [first, card("pack-2", "Pack Two")],
      });
    projectService.createResourceImportPlan = vi.fn(async () => ({
      valid: true,
      plan: createPlan(),
    }));
    const dialog = await openPack({});
    const find = (selector) => dialog.shadowRoot.querySelector(selector);
    const ids = () =>
      [
        ...dialog.shadowRoot.querySelectorAll(
          "#creatorPackGrid [data-pack-id]",
        ),
      ].map((item) => item.dataset.packId);
    clickAt(find("#packCreatorButton"));
    await settle();
    expect(ids()).toEqual(["pack-1"]);
    expect(find('[role="status"]').textContent).toContain(
      "Loading asset packs",
    );
    fail(
      Object.assign(new Error("network"), { code: "asset_store_unavailable" }),
    );
    await settle();
    expect(ids()).toEqual(["pack-1"]);
    expect(find('[role="alert"]').textContent).toContain(
      "Could not load more packs.",
    );
    clickAt(find("#creatorRetryButton"));
    await settle();
    expect(ids()).toEqual(["pack-1", "pack-2"]);
    expect(find("#creatorRetryButton")).toBeNull();
    expect(
      appService.getAssetStoreCreator.mock.calls.map(
        ([request]) => request.cursor,
      ),
    ).toEqual([undefined, "older", "older"]);
    dialog.remove();
  });

  it("renders a creator page's profile and packs from one request", async () => {
    appService.listAssetStorePacks = vi.fn();
    appService.getAssetStoreCreator = vi.fn(async () => ({
      creator: {
        ...creator,
        description: ["Makes transitions."],
        links: [{ label: "X", url: "https://x.example/creator" }],
      },
      packs: [card("pack-1", "Pack One"), card("pack-2", "Pack Two")],
    }));
    const dialog = document.createElement(
      "rvn-resource-import-dialog-render-test",
    );
    document.body.append(dialog);
    dialog.store.startOpeningPack({
      operationId: "operation-1",
      pack: card("pack-1", "Pack One"),
    });
    dialog.render();

    dialog.shadowRoot
      .querySelector("#packCreatorButton")
      .dispatchEvent(
        new MouseEvent("click", { bubbles: true, composed: true }),
      );
    await settle();

    expect(appService.getAssetStoreCreator).toHaveBeenCalledTimes(1);
    expect(appService.getAssetStoreCreator).toHaveBeenCalledWith({
      creatorId: "creator-1",
      requestId: expect.any(String),
    });
    expect(appService.listAssetStorePacks).not.toHaveBeenCalled();
    expect(dialog.shadowRoot.textContent).toContain("Makes transitions.");
    const cards = dialog.shadowRoot.querySelectorAll(
      "#creatorPackGrid [data-pack-id]",
    );
    expect([...cards].map((item) => item.dataset.packId)).toEqual([
      "pack-1",
      "pack-2",
    ]);
    expect(cards[1].textContent).toContain("Pack Two");
    expect(cards[1].textContent).toContain("Creator One");
    expect(dialog.shadowRoot.querySelector("#creatorLinks")).not.toBeNull();
    // Room under the packs, so the page scrolls them clear of the bottom.
    expectBottomSpacer(dialog.shadowRoot.querySelector("#creatorBottomSpacer"));

    dialog.remove();
  });

  it("opens and counts the creator's link that is clicked, by its exact URL", async () => {
    const urls = [
      "https://studio.example",
      "https://shop.studio.example/?ref=app&lang=ja#news",
    ];
    appService.openUrl = vi.fn();
    appService.recordAssetStoreCreatorLinkClick = vi.fn(async () => {});
    appService.getAssetStoreCreator = vi.fn(async () => ({
      creator: {
        ...creator,
        description: [],
        links: urls.map((url) => ({ label: "Website", url })),
      },
      packs: [],
    }));
    const dialog = document.createElement(
      "rvn-resource-import-dialog-render-test",
    );
    document.body.append(dialog);
    dialog.store.startOpeningPack({
      operationId: "operation-1",
      pack: card("pack-1", "Pack One"),
    });
    dialog.render();
    const click = (target) =>
      target.dispatchEvent(
        new MouseEvent("click", { bubbles: true, composed: true }),
      );
    click(dialog.shadowRoot.querySelector("#packCreatorButton"));
    await settle();

    const links = dialog.shadowRoot.querySelectorAll(
      "#creatorLinks rtgl-button",
    );
    expect(links).toHaveLength(2);
    // The gap between the links opens and counts nothing.
    click(dialog.shadowRoot.querySelector("#creatorLinks"));
    click(links[1]);
    click(links[0]);

    expect(appService.openUrl.mock.calls).toEqual([[urls[1]], [urls[0]]]);
    expect(appService.recordAssetStoreCreatorLinkClick.mock.calls).toEqual([
      [{ creatorId: "creator-1", url: urls[1] }],
      [{ creatorId: "creator-1", url: urls[0] }],
    ]);
    dialog.remove();
  });

  it("draws a muted frame, and no image, for a missing cover or avatar", () => {
    const dialog = document.createElement(
      "rvn-resource-import-dialog-render-test",
    );
    document.body.append(dialog);
    const noAvatar = { id: "creator-1", name: "Creator One" };
    const pack = {
      ...card("pack-1", "Pack One"),
      coverUrl: undefined,
      creator: noAvatar,
      description: [],
    };
    const coverFrame = (root) =>
      root.querySelector('rtgl-view[bgc=mu][style*="aspect-ratio: 16 / 9"]');

    dialog.store.startCatalogLoad({ requestId: "request-1" });
    dialog.store.setCatalogPage({ packs: [pack] });
    dialog.render();
    const storeCard = dialog.shadowRoot.querySelector(
      "#packGrid [data-pack-id]",
    );
    expect(coverFrame(storeCard)).not.toBeNull();
    expect(storeCard.querySelector("rtgl-image")).toBeNull();

    dialog.store.startOpeningPack({ operationId: "operation-1", pack });
    dialog.store.setPackDetails({ pack });
    dialog.render();
    const packInfo = dialog.shadowRoot.querySelector("#packInfo");
    expect(coverFrame(packInfo)).not.toBeNull();
    expect(packInfo.querySelector("rtgl-image")).toBeNull();

    dialog.store.startCreatorLoad({
      requestId: "request-2",
      creatorId: "creator-1",
    });
    dialog.store.setCreatorPage({
      profile: { ...noAvatar, description: [], links: [] },
      packs: [pack],
    });
    dialog.render();
    expect(
      dialog.shadowRoot.querySelector("rtgl-view[w='96'][h='96'][bgc=mu]"),
    ).not.toBeNull();
    const creatorCard = dialog.shadowRoot.querySelector(
      "#creatorPackGrid [data-pack-id]",
    );
    expect(coverFrame(creatorCard)).not.toBeNull();
    expect(dialog.shadowRoot.querySelector("rtgl-image")).toBeNull();

    dialog.remove();
  });

  it("updates only clicked cards across folder groups and sections", () => {
    const dialog = document.createElement(
      "rvn-resource-import-dialog-render-test",
    );
    document.body.append(dialog);
    dialog.store.setPlan({ plan: createPlan() });
    dialog.render();

    const card = dialog.shadowRoot.querySelector('[data-resource-index="3"]');
    card.dispatchEvent(
      new MouseEvent("click", { bubbles: true, composed: true }),
    );
    dialog.shadowRoot
      .querySelector('[data-resource-index="4"]')
      .dispatchEvent(
        new MouseEvent("click", { bubbles: true, composed: true }),
      );

    // Nothing starts selected, so the clicked cards alone are.
    expect(dialog.store.selectReviewValues()).toMatchObject({
      resource_0_include: false,
      resource_1_include: false,
      resource_2_include: false,
      resource_3_include: true,
      resource_4_include: true,
    });
    expect(
      dialog.shadowRoot
        .querySelector('[data-resource-index="3"]')
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      dialog.shadowRoot
        .querySelector('[data-resource-index="1"]')
        .getAttribute("aria-pressed"),
    ).toBe("false");
    expect(
      dialog.shadowRoot
        .querySelector('[data-resource-index="4"]')
        .getAttribute("aria-pressed"),
    ).toBe("true");

    dialog.remove();
  });

  it("keeps keyboard focus on a card after toggling it", () => {
    const dialog = document.createElement(
      "rvn-resource-import-dialog-render-test",
    );
    document.body.append(dialog);
    dialog.store.setPlan({ plan: createPlan() });
    dialog.render();

    const card = dialog.shadowRoot.querySelector('[data-resource-index="3"]');
    card.focus();
    card.dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        composed: true,
        key: " ",
      }),
    );

    const renderedCard = dialog.shadowRoot.querySelector(
      '[data-resource-index="3"]',
    );
    expect(renderedCard).toBe(card);
    expect(dialog.shadowRoot.activeElement).toBe(card);
    expect(renderedCard.getAttribute("aria-pressed")).toBe("true");

    dialog.remove();
  });

  it("asks for a package URL in a dialog opened on a URL, and reads it on Import", async () => {
    projectService.validateResourceImportUrl = vi.fn(() => ({ valid: true }));
    projectService.createResourceImportPlan = vi.fn(
      () => new Promise(() => {}),
    );
    const dialog = document.createElement(
      "rvn-resource-import-dialog-render-test",
    );
    document.body.append(dialog);
    dialog.store.syncFromProps({ props: { open: true, source: "url" } });
    dialog.render();

    const form = dialog.shadowRoot.querySelector("rtgl-form#urlForm");
    expect(form).not.toBeNull();
    expect(form.form.fields[0]).toMatchObject({
      name: "url",
      label: "Package URL",
    });
    expect(form.defaultValues).toEqual({ url: "" });
    expect(dialog.shadowRoot.querySelector("#packGrid")).toBeNull();
    expect(dialog.shadowRoot.querySelector("#storeSearchInput")).toBeNull();
    expect(dialog.shadowRoot.textContent).toContain("Import from URL");

    form.dispatchEvent(
      new CustomEvent("form-action", {
        bubbles: true,
        detail: {
          actionId: "import-url",
          values: { url: "https://assets.example/pack.zip" },
          valid: true,
        },
      }),
    );
    await settle();

    expect(projectService.createResourceImportPlan).toHaveBeenCalledWith(
      expect.objectContaining({ link: "https://assets.example/pack.zip" }),
    );
    // The package is being read: the form gives way to a status with Cancel.
    expect(dialog.shadowRoot.querySelector("rtgl-form#urlForm")).toBeNull();
    const status = dialog.shadowRoot.querySelector('[role="status"]');
    expect(status.textContent).toContain("Reading the asset package");

    dialog.shadowRoot
      .querySelector("#cancelLoadingButton")
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));

    const formAgain = dialog.shadowRoot.querySelector("rtgl-form#urlForm");
    expect(formAgain.defaultValues).toEqual({
      url: "https://assets.example/pack.zip",
    });
    expect(dialog.shadowRoot.querySelector("#cancelLoadingButton")).toBeNull();

    delete projectService.validateResourceImportUrl;
    dialog.remove();
  });

  it("shows why a package URL failed above the form", () => {
    const dialog = document.createElement(
      "rvn-resource-import-dialog-render-test",
    );
    document.body.append(dialog);
    dialog.store.syncFromProps({ props: { open: true, source: "url" } });
    dialog.store.openUrlStep({
      error: { message: "This link is not an asset package." },
      url: "https://assets.example/page",
    });
    dialog.render();

    expect(
      dialog.shadowRoot.querySelector('[role="alert"]').textContent,
    ).toContain("This link is not an asset package.");
    expect(
      dialog.shadowRoot.querySelector("rtgl-form#urlForm").defaultValues,
    ).toEqual({ url: "https://assets.example/page" });

    dialog.remove();
  });

  it("opens a zip file's package on its selection, under the file's name", () => {
    const dialog = document.createElement(
      "rvn-resource-import-dialog-render-test",
    );
    document.body.append(dialog);
    dialog.store.syncFromProps({ props: { open: true, source: "zip" } });
    dialog.store.startLoadingPackage({
      operationId: "operation-1",
      sourceName: "Pack One",
    });
    dialog.render();
    expect(dialog.shadowRoot.querySelector("#cancelLoadingButton")).not.toBe(
      null,
    );
    expect(
      dialog.shadowRoot.querySelector("rtgl-form#workflowForm"),
    ).toBeNull();

    dialog.store.setPlan({ plan: createPlan() });
    dialog.render();

    expect(dialog.shadowRoot.textContent).toContain("Import from Zip File");
    expect(dialog.shadowRoot.textContent).toContain("Pack One");
    expect(dialog.shadowRoot.querySelector("#selectionBackButton")).not.toBe(
      null,
    );
    expect(
      dialog.shadowRoot.querySelectorAll("[data-resource-index]"),
    ).toHaveLength(5);
    expect(dialog.shadowRoot.querySelector("#cancelLoadingButton")).toBeNull();

    dialog.remove();
  });
});
