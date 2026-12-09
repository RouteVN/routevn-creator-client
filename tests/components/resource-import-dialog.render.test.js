// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { createComponent } from "@rettangoli/fe";
import yaml from "js-yaml";
import { parse } from "jempl";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import * as handlers from "../../src/components/resource-import-dialog/resource-import-dialog.handlers.js";
import * as store from "../../src/components/resource-import-dialog/resource-import-dialog.store.js";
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

// Tests set the asset store calls they need on these.
const appService = {};
const projectService = {
  cancelResourceImport() {},
  discardResourceImportPlan() {},
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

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
      subject: new Subject(),
      projectService,
    },
  );
  customElements.define(
    "rvn-resource-import-dialog-render-test",
    ResourceImportDialog,
  );
});

afterEach(() => {
  for (const key of Object.keys(appService)) delete appService[key];
  delete projectService.createResourceImportPlan;
});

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
    expect(cards[0].getAttribute("aria-label")).toBe("Open Pack One");
    expect(cards[0].textContent).toContain("Creator One");
    // The summary sits under the title, at most two lines; a pack without
    // one shows only its title there.
    const texts = (card) =>
      [...card.querySelectorAll("rtgl-text")].map((text) =>
        text.textContent.trim(),
      );
    expect(texts(cards[0]).slice(0, 3)).toEqual([
      "Pack One",
      "Forest backgrounds for every season.",
      "Creator One",
    ]);
    expect(
      [...cards[0].querySelectorAll("rtgl-text")][1].getAttribute("style"),
    ).toContain("-webkit-line-clamp: 2");
    expect(texts(cards[1]).slice(0, 2)).toEqual([
      "Coverless Pack",
      "Creator One",
    ]);
    // A card shows no asset count.
    expect(texts(cards[0])).toHaveLength(3);
    expect(cards[0].textContent).not.toContain("42");
    expect(cards[0].querySelector("[role=listitem]")).toBeNull();
    expect(cards[1].textContent).not.toContain("3 assets");
    expect(
      cards[0].querySelector(
        'rtgl-image[src="https://files.example/cover.png"]',
      ),
    ).not.toBeNull();
    expect(cards[1].querySelector("rtgl-image")).toBeNull();
    expect(
      dialog.shadowRoot.querySelector("#loadMorePacksButton"),
    ).not.toBeNull();
    expect(dialog.shadowRoot.querySelector("rtgl-form")).toBeNull();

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
  const openPack = async ({ licenseLabels, license } = {}) => {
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
    // Without a summary or notes, nothing follows the name.
    expect(license.querySelector("#packLicenseSummary")).toBeNull();
    expect(license.querySelector("#packLicenseNotes")).toBeNull();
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

  // A license with every code in its name, a summary line for each, and a
  // note about the last one.
  const licenseWithNotes = {
    name: "RouteVN Asset License 1.0 (NC, NM, CR, NS, CI)",
    url: "https://routevn.com/en/agreement/asset-license/1-0/",
    summary: [
      { label: "Commercial use", value: "Not allowed" },
      { label: "Modifications", value: "Not allowed" },
      { label: "Credit", value: "Required" },
      { label: "Sexual content", value: "Not allowed" },
      { label: "Content identification", value: "Claims" },
    ],
    notes: [
      "The publisher may claim videos and streams that use these assets through systems such as YouTube Content ID. A claim may take ad revenue or mute the music. It may not block or take down a video.",
    ],
  };

  // The texts of the notes under a License row, in order.
  const noteTexts = (license) =>
    [...license.querySelectorAll("#packLicenseNotes > rtgl-text")].map((text) =>
      text.textContent.trim(),
    );

  it("shows a license's notes under its five summary lines, each a paragraph as the store wrote it", async () => {
    projectService.createResourceImportPlan = vi.fn(
      () => new Promise(() => {}),
    );

    const dialog = await openPack({
      licenseLabels: {
        ...licenseWithNotes,
        // A note that is not a text is left out.
        notes: [...licenseWithNotes.notes, 1, "Second <b>note</b>."],
      },
      // Whatever the license's type.
      license: { type: "CC-BY-4.0" },
    });
    const license = dialog.shadowRoot.querySelector("#packLicense");
    // The whole name, every line, then the notes.
    expect(licenseTexts(dialog)).toEqual([
      "License",
      "RouteVN Asset License 1.0 (NC, NM, CR, NS, CI)",
      "Commercial use",
      "Not allowed",
      "Modifications",
      "Not allowed",
      "Credit",
      "Required",
      "Sexual content",
      "Not allowed",
      "Content identification",
      "Claims",
      licenseWithNotes.notes[0],
      "Second <b>note</b>.",
    ]);
    const summary = license.querySelector("#packLicenseSummary");
    expect(summary.querySelectorAll(":scope > rtgl-view")).toHaveLength(5);
    const notes = license.querySelector("#packLicenseNotes");
    expect(noteTexts(license)).toEqual([
      licenseWithNotes.notes[0],
      "Second <b>note</b>.",
    ]);
    // Text, never markup.
    expect(notes.querySelector("b")).toBeNull();
    // Under the summary and above Import.
    expect(summary.nextElementSibling).toBe(notes);
    expect(
      notes.compareDocumentPosition(
        dialog.shadowRoot.querySelector("#packImportButton"),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(notes.getAttribute("role")).toBe("note");
    // Small, in the text color of the values above, not muted and not an
    // alert color, and a long word wraps inside the panel.
    for (const text of notes.querySelectorAll("rtgl-text")) {
      expect(text.getAttribute("s")).toBe("sm");
      expect(text.getAttribute("c")).toBeNull();
      expect(text.getAttribute("style")).toContain("overflow-wrap: anywhere");
    }
    dialog.remove();
  });

  it("shows a license's notes directly under its name when it has no summary", async () => {
    projectService.createResourceImportPlan = vi.fn(
      () => new Promise(() => {}),
    );

    const linked = await openPack({
      licenseLabels: {
        name: "License Two",
        url: "https://routevn.com/licenses/license-two",
        notes: ["Note one.", "Note two."],
      },
    });
    const linkedLicense = linked.shadowRoot.querySelector("#packLicense");
    expect(licenseTexts(linked)).toEqual([
      "License",
      "License Two",
      "Note one.",
      "Note two.",
    ]);
    expect(linkedLicense.querySelector("#packLicenseSummary")).toBeNull();
    expect(
      linkedLicense.querySelector("#packLicenseNotes").previousElementSibling,
    ).toBe(linkedLicense.querySelector("#packLicenseLink"));
    // A note is not part of the link.
    expect(
      linkedLicense.querySelector("#packLicenseLink").textContent.trim(),
    ).toBe("License Two");
    linked.remove();

    // The same under a name that opens nothing.
    const plain = await openPack({
      licenseLabels: { name: "License One", notes: ["Note one."] },
    });
    expect(licenseTexts(plain)).toEqual([
      "License",
      "License One",
      "Note one.",
    ]);
    expect(noteTexts(plain.shadowRoot.querySelector("#packLicense"))).toEqual([
      "Note one.",
    ]);
    plain.remove();
  });

  it("shows no notes for a license that has none", async () => {
    projectService.createResourceImportPlan = vi.fn(
      () => new Promise(() => {}),
    );

    for (const answer of [
      // A summary alone.
      {
        licenseLabels: {
          name: "License Two",
          summary: [{ label: "Content identification", value: "No claims" }],
        },
      },
      // Notes that can't be shown.
      { licenseLabels: { name: "License Two", notes: ["", 1, null] } },
      { licenseLabels: { name: "License Two", notes: "Note one." } },
      // An older store's license, whatever its data carries.
      { license: { type: "CC-BY-4.0", notes: ["Note one."] } },
    ]) {
      const dialog = await openPack(answer);
      const license = dialog.shadowRoot.querySelector("#packLicense");
      expect(license).not.toBeNull();
      expect(license.querySelector("#packLicenseNotes")).toBeNull();
      expect(license.textContent).not.toContain("Note one.");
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
