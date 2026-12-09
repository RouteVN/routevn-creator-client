// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { createComponent, createI18nRuntime } from "@rettangoli/fe";
import yaml from "js-yaml";
import { parse } from "jempl";
import { beforeAll, describe, expect, it, vi } from "vitest";
import * as templateHandlers from "../../src/components/projectTemplateDialog/projectTemplateDialog.handlers.js";
import * as templateStore from "../../src/components/projectTemplateDialog/projectTemplateDialog.store.js";
import * as createHandlers from "../../src/components/projectCreateDialog/projectCreateDialog.handlers.js";
import * as createStore from "../../src/components/projectCreateDialog/projectCreateDialog.store.js";
import * as createMethods from "../../src/components/projectCreateDialog/projectCreateDialog.methods.js";
import { createAssetStoreClient } from "../../src/deps/clients/assetStoreClient.js";
// Components read their text from the i18n runtime the app sets up.
const EN_I18N = yaml.load(readFileSync("src/i18n/en.yaml", "utf8"));
const i18nRuntime = createI18nRuntime({
  defaultLocale: "en",
  locales: ["en"],
  initialCatalogs: { en: EN_I18N },
});

const readYaml = (path) =>
  yaml.load(readFileSync(new URL(path, import.meta.url), "utf8"));

const loadComponentFiles = (folder, name) => {
  const view = readYaml(`../../src/components/${folder}/${name}.view.yaml`);
  view.template = parse(view.template);
  return {
    view,
    schema: readYaml(`../../src/components/${folder}/${name}.schema.yaml`),
  };
};

const creator = {
  id: "creator-1",
  name: "Creator One",
  avatarUrl: "https://files.example/avatar.png",
};

const card = (id) => ({
  id,
  title: `Template ${id}`,
  summary: "A starter project.",
  coverUrl: `https://files.example/${id}.png`,
  resolution: { width: 1920, height: 1080 },
  languages: ["en"],
  creator,
});

// The template dialog's app service; tests set the calls they need.
const templateAppService = {};

const texts = (element) =>
  [...element.querySelectorAll("rtgl-text")].map((text) =>
    text.textContent.trim(),
  );

beforeAll(() => {
  globalThis.CSSStyleSheet = class CSSStyleSheet {
    replaceSync() {}
  };
  customElements.define(
    "rvn-project-template-dialog-render-test",
    createComponent(
      {
        handlers: templateHandlers,
        store: templateStore,
        ...loadComponentFiles("projectTemplateDialog", "projectTemplateDialog"),
      },
      { appService: templateAppService, __rtglI18nRuntime: i18nRuntime },
    ),
  );
  customElements.define(
    "rvn-project-create-dialog-render-test",
    createComponent(
      {
        handlers: createHandlers,
        store: createStore,
        methods: createMethods,
        ...loadComponentFiles("projectCreateDialog", "projectCreateDialog"),
      },
      { appService: {}, __rtglI18nRuntime: i18nRuntime },
    ),
  );
});

describe("project template dialog rendering", () => {
  it("renders the bundled template first, then the store's cards", () => {
    const dialog = document.createElement(
      "rvn-project-template-dialog-render-test",
    );
    document.body.append(dialog);
    dialog.store.startCatalogLoad({ requestId: "request-1" });
    dialog.render();

    let cards = dialog.shadowRoot.querySelectorAll("[data-template-id]");
    expect([...cards].map((element) => element.dataset.templateId)).toEqual([
      "default",
    ]);
    expect(dialog.shadowRoot.textContent).toContain("Loading templates");

    dialog.store.setCatalogPage({
      templates: [card("one"), card("two")],
      nextCursor: "2",
    });
    dialog.render();

    cards = dialog.shadowRoot.querySelectorAll("[data-template-id]");
    expect([...cards].map((element) => element.dataset.templateId)).toEqual([
      "default",
      "one",
      "two",
    ]);
    expect(cards[0].getAttribute("aria-label")).toBe("Open Default");
    // The bundled template shows its title screen.
    expect(
      cards[0].querySelector('rtgl-image[src="/templates/default/cover.webp"]'),
    ).not.toBeNull();
    expect(texts(cards[1])).toEqual([
      "Template one",
      "A starter project.",
      "Creator One",
    ]);
    expect(
      cards[1].querySelector('rtgl-image[src="https://files.example/one.png"]'),
    ).not.toBeNull();
    expect(
      dialog.shadowRoot.querySelector("#loadMoreTemplatesButton"),
    ).not.toBeNull();
    dialog.remove();
  });

  it("renders a template's page with its screenshots and Use Template", () => {
    const dialog = document.createElement(
      "rvn-project-template-dialog-render-test",
    );
    document.body.append(dialog);
    dialog.store.openDetail({ requestId: "detail-1", card: card("one") });
    dialog.store.setDetail({
      template: {
        ...card("one"),
        description: [{ text: "First paragraph." }],
        screenshots: ["title", "dialogue"].map((name) => ({
          url: `https://files.example/${name}.png`,
          thumbnailUrl: `https://files.example/${name}-small.png`,
        })),
        versionName: "1.0.0",
      },
    });
    dialog.store.setScreenshotIndex({ index: 1 });
    dialog.render();

    const root = dialog.shadowRoot;
    const viewer = root.querySelector("#screenshotViewer");
    expect(viewer.getAttribute("aria-label")).toBe("Screenshot 2");
    expect(
      viewer.querySelector(
        'rtgl-image[src="https://files.example/dialogue.png"]',
      ),
    ).not.toBeNull();
    const thumbnails = root.querySelectorAll("[data-screenshot-index]");
    expect(
      [...thumbnails].map((thumbnail) =>
        thumbnail.getAttribute("aria-current"),
      ),
    ).toEqual([null, "true"]);
    expect(
      [...thumbnails].map((thumbnail) =>
        thumbnail.querySelector("rtgl-image").getAttribute("src"),
      ),
    ).toEqual([
      "https://files.example/title-small.png",
      "https://files.example/dialogue-small.png",
    ]);
    expect(root.querySelector("#previousScreenshotButton")).not.toBeNull();
    expect(root.querySelector("#templateInfo").textContent).toContain("1.0.0");
    expect(root.querySelector("#templateAbout").textContent).toContain(
      "First paragraph.",
    );
    expect(
      root.querySelector("#useTemplateButton").hasAttribute("disabled"),
    ).toBe(false);
    dialog.remove();
  });

  // Opens Template one from its card. The asset store answers its details
  // with `licenseLabels` beside the template and `license` in its data, each
  // left out when undefined, and the store client reads them as the app does.
  const openDetail = async ({ licenseLabels, license } = {}) => {
    const assetStore = createAssetStoreClient({
      url: "http://127.0.0.1:3100/asset-store/rpc",
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: {
              projectTemplate: {
                id: "one",
                data: {
                  title: "Template one",
                  resolution: { width: 1920, height: 1080 },
                  languages: ["en"],
                  pricing: { type: "FREE" },
                  versionName: "1.0.0",
                  lastUpdatedAt: 1795100000000,
                  license,
                },
              },
              creator: { id: creator.id, name: creator.name },
              files: [],
              licenseLabels,
            },
          }),
        ),
    });
    let details;
    templateAppService.getProjectTemplate = ({ templateId }) => {
      details = assetStore.getProjectTemplateById({
        projectTemplateId: templateId,
      });
      return details;
    };
    const dialog = document.createElement(
      "rvn-project-template-dialog-render-test",
    );
    document.body.append(dialog);
    dialog.store.setCatalogPage({ templates: [card("one")], nextCursor: "" });
    dialog.render();
    dialog.shadowRoot
      .querySelector('[data-template-id="one"]')
      .dispatchEvent(
        new MouseEvent("click", { bubbles: true, composed: true }),
      );
    await details;
    await new Promise((resolve) => setTimeout(resolve, 0));
    return dialog;
  };

  it("shows a template's license by the labels the store sends, under its dates, and opens its page", async () => {
    templateAppService.openUrl = vi.fn();

    const dialog = await openDetail({
      licenseLabels: {
        name: "CC0 1.0",
        url: "https://creativecommons.org/publicdomain/zero/1.0/legalcode",
      },
      license: { type: "CC0-1.0" },
    });
    const info = dialog.shadowRoot.querySelector("#templateInfo");
    const license = info.querySelector("#templateLicense");
    expect(texts(license)).toEqual(["License", "CC0 1.0"]);
    // Without a summary or notes, nothing follows the name.
    expect(license.querySelector("#templateLicenseSummary")).toBeNull();
    expect(license.querySelector("#templateLicenseNotes")).toBeNull();
    expect(info.textContent.indexOf("Last updated")).toBeLessThan(
      info.textContent.indexOf("License"),
    );
    const link = license.querySelector("#templateLicenseLink");
    expect(link.getAttribute("role")).toBe("link");
    // Underlined, so it reads as a link.
    expect(link.querySelector("rtgl-text").style.textDecoration).toBe(
      "underline",
    );

    link.dispatchEvent(
      new MouseEvent("click", { bubbles: true, composed: true }),
    );
    link.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    link.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        repeat: true,
        bubbles: true,
      }),
    );
    expect(templateAppService.openUrl.mock.calls).toEqual([
      ["https://creativecommons.org/publicdomain/zero/1.0/legalcode"],
      ["https://creativecommons.org/publicdomain/zero/1.0/legalcode"],
    ]);
    dialog.remove();
  });

  it("lists a template license's summary under its name, each line as the store wrote it", async () => {
    templateAppService.openUrl = vi.fn();

    const dialog = await openDetail({
      licenseLabels: {
        name: "License Three",
        url: "https://routevn.com/licenses/license-three",
        summary: [
          { label: "Commercial use", value: "Allowed" },
          { label: "Credit", value: "x".repeat(81) },
          { label: "Credit", value: "Required" },
        ],
      },
    });
    const license = dialog.shadowRoot.querySelector("#templateLicense");
    expect(texts(license)).toEqual([
      "License",
      "License Three",
      "Commercial use",
      "Allowed",
      "Credit",
      "Required",
    ]);
    const lines = license.querySelectorAll(
      "#templateLicenseSummary > rtgl-view",
    );
    expect([...lines].map((line) => texts(line))).toEqual([
      ["Commercial use", "Allowed"],
      ["Credit", "Required"],
    ]);
    license
      .querySelector("#templateLicenseLink")
      .dispatchEvent(
        new MouseEvent("click", { bubbles: true, composed: true }),
      );
    expect(templateAppService.openUrl).toHaveBeenCalledWith(
      "https://routevn.com/licenses/license-three",
    );
    dialog.remove();

    // A page on another site is left out, and the name shows alone.
    const elsewhere = await openDetail({
      licenseLabels: { name: "License One", url: "https://example.com/" },
    });
    const elsewhereLicense =
      elsewhere.shadowRoot.querySelector("#templateLicense");
    expect(texts(elsewhereLicense)).toEqual(["License", "License One"]);
    expect(elsewhereLicense.querySelector("#templateLicenseLink")).toBeNull();
    elsewhere.remove();
  });

  it("shows a template license's notes under its five summary lines, each a paragraph as the store wrote it", async () => {
    const note =
      "The publisher may claim videos and streams that use these assets through systems such as YouTube Content ID. A claim may take ad revenue or mute the music. It may not block or take down a video.";
    const dialog = await openDetail({
      licenseLabels: {
        name: "RouteVN Asset License 1.0 (NC, NM, CR, NS, CI)",
        url: "https://routevn.com/en/agreement/asset-license/1-0/",
        summary: [
          { label: "Commercial use", value: "Not allowed" },
          { label: "Modifications", value: "Not allowed" },
          { label: "Credit", value: "Required" },
          { label: "Sexual content", value: "Not allowed" },
          { label: "Content identification", value: "Claims" },
        ],
        // A note that is not a text of at most 500 characters is left out.
        notes: [note, "x".repeat(501), "Second <b>note</b>."],
      },
      // Whatever the license's type.
      license: { type: "CC0-1.0" },
    });
    const license = dialog.shadowRoot.querySelector("#templateLicense");
    // The whole name, every line, then the notes.
    expect(texts(license)).toEqual([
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
      note,
      "Second <b>note</b>.",
    ]);
    const summary = license.querySelector("#templateLicenseSummary");
    expect(summary.querySelectorAll(":scope > rtgl-view")).toHaveLength(5);
    const notes = license.querySelector("#templateLicenseNotes");
    expect(
      [...notes.querySelectorAll(":scope > rtgl-text")].map((text) =>
        text.textContent.trim(),
      ),
    ).toEqual([note, "Second <b>note</b>."]);
    // Text, never markup.
    expect(notes.querySelector("b")).toBeNull();
    // Under the summary and above Use Template.
    expect(summary.nextElementSibling).toBe(notes);
    expect(
      notes.compareDocumentPosition(
        dialog.shadowRoot.querySelector("#useTemplateButton"),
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

  it("shows a template license's notes directly under its name when it has no summary, and none for a license without them", async () => {
    const withNotes = await openDetail({
      licenseLabels: {
        name: "License Three",
        url: "https://routevn.com/licenses/license-three",
        notes: ["Note one.", "Note two."],
      },
    });
    const license = withNotes.shadowRoot.querySelector("#templateLicense");
    expect(texts(license)).toEqual([
      "License",
      "License Three",
      "Note one.",
      "Note two.",
    ]);
    expect(license.querySelector("#templateLicenseSummary")).toBeNull();
    expect(
      license.querySelector("#templateLicenseNotes").previousElementSibling,
    ).toBe(license.querySelector("#templateLicenseLink"));
    // A note is not part of the link.
    expect(
      license.querySelector("#templateLicenseLink").textContent.trim(),
    ).toBe("License Three");
    withNotes.remove();

    for (const answer of [
      // A summary alone.
      {
        licenseLabels: {
          name: "License Three",
          summary: [{ label: "Content identification", value: "No claims" }],
        },
      },
      // Notes that can't be shown.
      { licenseLabels: { name: "License Three", notes: ["", 1, null] } },
      { licenseLabels: { name: "License Three", notes: "Note one." } },
      // An older store's license, whatever its data carries.
      { license: { type: "CC0-1.0", notes: ["Note one."] } },
    ]) {
      const none = await openDetail(answer);
      const noneLicense = none.shadowRoot.querySelector("#templateLicense");
      expect(noneLicense).not.toBeNull();
      expect(noneLicense.querySelector("#templateLicenseNotes")).toBeNull();
      expect(noneLicense.textContent).not.toContain("Note one.");
      none.remove();
    }
  });

  it("shows no License row when the store's labels say there is none, and an older store's license by its data", async () => {
    templateAppService.openUrl = vi.fn();

    for (const answer of [
      { licenseLabels: null, license: { type: "CC0-1.0" } },
      {},
    ]) {
      const none = await openDetail(answer);
      expect(none.shadowRoot.querySelector("#templateInfo")).not.toBeNull();
      expect(none.shadowRoot.querySelector("#templateLicense")).toBeNull();
      none.remove();
    }

    const known = await openDetail({ license: { type: "CC0-1.0" } });
    const knownLicense = known.shadowRoot.querySelector("#templateLicense");
    expect(texts(knownLicense)).toEqual(["License", "CC0 1.0"]);
    knownLicense
      .querySelector("#templateLicenseLink")
      .dispatchEvent(
        new MouseEvent("click", { bubbles: true, composed: true }),
      );
    expect(templateAppService.openUrl).toHaveBeenCalledWith(
      "https://creativecommons.org/publicdomain/zero/1.0/",
    );
    known.remove();

    const unknown = await openDetail({ license: { type: "CC-BY-SA-4.0" } });
    const unknownLicense = unknown.shadowRoot.querySelector("#templateLicense");
    expect(texts(unknownLicense)).toEqual(["License", "CC-BY-SA-4.0"]);
    expect(unknownLicense.querySelector("#templateLicenseLink")).toBeNull();
    // A name that opens nothing is not underlined.
    for (const text of unknownLicense.querySelectorAll("rtgl-text")) {
      expect(text.style.textDecoration).toBe("");
    }
    unknown.remove();
  });

  // Reusing the list's scrolling view would open the page as far down as the
  // list was scrolled.
  it("opens a template's page in its own scrolling view", () => {
    const dialog = document.createElement(
      "rvn-project-template-dialog-render-test",
    );
    document.body.append(dialog);
    dialog.store.setCatalogPage({ templates: [card("one")], nextCursor: "" });
    dialog.render();
    const listScroll = dialog.shadowRoot.querySelector("#templateListScroll");
    expect(listScroll).not.toBeNull();

    dialog.store.openDetail({ requestId: "detail-1", card: card("one") });
    dialog.render();

    expect(listScroll.isConnected).toBe(false);
    expect(
      dialog.shadowRoot.querySelector("#templateDetailScroll"),
    ).not.toBeNull();
    dialog.remove();
  });
});

describe("project template dialog Open File", () => {
  it("asks for a template file beside the list, not a template's page", () => {
    const dialog = document.createElement(
      "rvn-project-template-dialog-render-test",
    );
    document.body.append(dialog);
    dialog.store.setCatalogPage({ templates: [card("one")], nextCursor: "" });
    dialog.render();
    const opened = [];
    dialog.addEventListener("template-file-open", (event) =>
      opened.push(event),
    );

    const button = dialog.shadowRoot.querySelector("#openTemplateFileButton");
    expect(button.textContent.trim()).toBe("Open File");
    button.click();
    expect(opened).toHaveLength(1);

    dialog.store.openDetail({ requestId: "detail-1", card: card("one") });
    dialog.render();
    expect(
      dialog.shadowRoot.querySelector("#openTemplateFileButton"),
    ).toBeNull();
    dialog.remove();
  });
});

describe("project create dialog template row", () => {
  // A component keeps its own view in `template`, so the form takes the
  // chosen template as `projectTemplate`.
  it("shows the chosen template and keeps rendering when it changes", async () => {
    const dialog = document.createElement(
      "rvn-project-create-dialog-render-test",
    );
    dialog.platform = "web";
    dialog.projectTemplate = {
      id: "template-one",
      source: "store",
      title: "Template One",
      coverUrl: "https://files.example/template-one.png",
      resolution: { width: 1280, height: 720 },
    };
    document.body.append(dialog);

    const row = () =>
      dialog.shadowRoot.querySelector("[slot=project-template-selector]");
    // The form shows its Resolution field only when told to choose one.
    const choosesResolution = () =>
      dialog.shadowRoot.querySelector("rtgl-form").context.chooseResolution;
    expect(row().textContent).toContain("Template One");
    // A store template is made for one resolution: the row shows it, and the
    // form has none to choose.
    expect(row().textContent).toContain("1280 × 720");
    expect(choosesResolution()).toBe(false);
    expect(
      row().querySelector(
        'rtgl-image[src="https://files.example/template-one.png"]',
      ),
    ).not.toBeNull();
    expect(row().querySelector("#changeTemplateButton").textContent).toBe(
      "Change",
    );

    dialog.projectTemplate = { id: "default", source: "bundled" };
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(row().textContent).toContain("Default");
    expect(row().querySelector("rtgl-image").getAttribute("src")).toBe(
      "/templates/default/cover.webp",
    );
    expect(row().textContent).not.toContain("×");
    expect(choosesResolution()).toBe(true);
    dialog.remove();
  });

  // A template file is made for one resolution, as a store template is, and
  // has no cover.
  it("shows a template file's title and resolution", async () => {
    const dialog = document.createElement(
      "rvn-project-create-dialog-render-test",
    );
    dialog.platform = "web";
    dialog.projectTemplate = {
      id: "file",
      source: "file",
      title: "Night Train",
      resolution: { width: 1280, height: 720 },
      file: new File(["zip"], "night-train.zip"),
    };
    document.body.append(dialog);

    const row = dialog.shadowRoot.querySelector(
      "[slot=project-template-selector]",
    );
    expect(row.textContent).toContain("Night Train");
    expect(row.textContent).toContain("1280 × 720");
    expect(row.querySelector("rtgl-image")).toBeNull();
    expect(row.querySelector("rtgl-svg[svg=image]")).not.toBeNull();
    expect(
      dialog.shadowRoot.querySelector("rtgl-form").context.chooseResolution,
    ).toBe(false);
    dialog.remove();
  });
});
