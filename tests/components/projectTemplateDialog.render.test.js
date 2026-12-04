// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { createComponent, createI18nRuntime } from "@rettangoli/fe";
import yaml from "js-yaml";
import { parse } from "jempl";
import { beforeAll, describe, expect, it, vi } from "vitest";
import * as templateHandlers from "../../src/components/projectTemplateDialog/projectTemplateDialog.handlers.js";
import * as templateStore from "../../src/components/projectTemplateDialog/projectTemplateDialog.store.js";
import { createAssetStoreClient } from "../../src/deps/clients/assetStoreClient.js";
import * as createHandlers from "../../src/components/projectCreateDialog/projectCreateDialog.handlers.js";
import * as createStore from "../../src/components/projectCreateDialog/projectCreateDialog.store.js";
import * as createMethods from "../../src/components/projectCreateDialog/projectCreateDialog.methods.js";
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

  // A template's page, its details carrying `license` as the store client
  // reads it.
  const openDetail = (license) => {
    const dialog = document.createElement(
      "rvn-project-template-dialog-render-test",
    );
    document.body.append(dialog);
    dialog.store.openDetail({ requestId: "detail-1", card: card("one") });
    dialog.store.setDetail({
      template: {
        ...card("one"),
        description: [],
        screenshots: [],
        versionName: "1.0.0",
        updatedAt: 1795100000000,
        license,
      },
    });
    dialog.render();
    return dialog;
  };

  it("shows a template's license under its dates and opens its page", () => {
    templateAppService.openUrl = vi.fn();

    const dialog = openDetail({ type: "CC0-1.0" });
    const info = dialog.shadowRoot.querySelector("#templateInfo");
    const license = info.querySelector("#templateLicense");
    expect(texts(license)).toEqual(["License", "CC0 1.0"]);
    expect(info.textContent.indexOf("Last updated")).toBeLessThan(
      info.textContent.indexOf("License"),
    );
    const link = license.querySelector("#templateLicenseLink");
    expect(link.getAttribute("role")).toBe("link");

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
      ["https://creativecommons.org/publicdomain/zero/1.0/"],
      ["https://creativecommons.org/publicdomain/zero/1.0/"],
    ]);
    dialog.remove();

    const unknown = openDetail({ type: "CC-BY-SA-4.0" });
    const unknownLicense = unknown.shadowRoot.querySelector("#templateLicense");
    expect(texts(unknownLicense)).toEqual(["License", "CC-BY-SA-4.0"]);
    expect(unknownLicense.querySelector("#templateLicenseLink")).toBeNull();
    unknown.remove();

    const none = openDetail(undefined);
    expect(none.shadowRoot.querySelector("#templateInfo")).not.toBeNull();
    expect(none.shadowRoot.querySelector("#templateLicense")).toBeNull();
    none.remove();
  });

  it("shows the license name and page the store sends, and a license with terms text by its name alone", () => {
    templateAppService.openUrl = vi.fn();
    templateAppService.showAlert = vi.fn();

    const standard = openDetail({
      type: "CC-BY-4.0",
      name: "CC BY 4.0",
      url: "https://creativecommons.org/licenses/by/4.0/legalcode",
    });
    const link = standard.shadowRoot.querySelector("#templateLicenseLink");
    expect(link.textContent.trim()).toBe("CC BY 4.0");
    link.dispatchEvent(
      new MouseEvent("click", { bubbles: true, composed: true }),
    );
    expect(templateAppService.openUrl).toHaveBeenCalledWith(
      "https://creativecommons.org/licenses/by/4.0/legalcode",
    );
    standard.remove();

    // Terms sent as text are neither shown nor offered to open.
    const custom = openDetail({
      type: "CUSTOM",
      name: "Custom license",
      text: "Use these characters in your visual novels.\nNo NFTs.",
    });
    const license = custom.shadowRoot.querySelector("#templateLicense");
    expect(texts(license)).toEqual(["License", "Custom license"]);
    expect(license.querySelector("#templateLicenseLink")).toBeNull();
    expect(license.querySelector("[role=button]")).toBeNull();
    expect(custom.shadowRoot.textContent).not.toContain("No NFTs.");
    templateAppService.openUrl.mockClear();
    license
      .querySelector("rtgl-text:last-child")
      .dispatchEvent(
        new MouseEvent("click", { bubbles: true, composed: true }),
      );
    expect(templateAppService.showAlert).not.toHaveBeenCalled();
    expect(templateAppService.openUrl).not.toHaveBeenCalled();
    custom.remove();
  });

  // A RouteVN Asset License as the store client reads it.
  const routevnLicense = {
    type: "RouteVN-Asset-1.0",
    name: "RouteVN Asset License 1.0 (NC, CR)",
    url: "https://routevn.com/en/agreement/asset-license/1-0/",
    summary: [
      { label: "Commercial use", value: "Not allowed" },
      { label: "Modifications", value: "Allowed" },
      { label: "Credit", value: "Required" },
      { label: "Sexual content", value: "Allowed" },
    ],
  };
  const routevnLicenseTexts = [
    "License",
    "RouteVN Asset License 1.0 (NC, CR)",
    "Commercial use: Not allowed",
    "Modifications: Allowed",
    "Credit: Required",
    "Sexual content: Allowed",
  ];

  it("shows a license's name with its codes as a link, and a line for each summary item", () => {
    templateAppService.openUrl = vi.fn();

    const dialog = openDetail(routevnLicense);
    const license = dialog.shadowRoot.querySelector("#templateLicense");
    expect(texts(license)).toEqual(routevnLicenseTexts);
    const link = license.querySelector("#templateLicenseLink");
    link.dispatchEvent(
      new MouseEvent("click", { bubbles: true, composed: true }),
    );
    expect(templateAppService.openUrl).toHaveBeenCalledWith(
      "https://routevn.com/en/agreement/asset-license/1-0/",
    );
    // The lines wrap rather than truncate, and each takes its direction from
    // its own text, so English lines read correctly in a right-to-left
    // locale.
    const lines = [
      ...license.querySelectorAll("#templateLicenseSummary rtgl-text"),
    ];
    expect(lines).toHaveLength(4);
    for (const text of [link.querySelector("rtgl-text"), ...lines]) {
      expect(text.hasAttribute("ellipsis")).toBe(false);
      expect(text.getAttribute("dir")).toBe("auto");
    }
    dialog.remove();

    // Without a trusted page the name shows as plain text over its lines.
    const plain = openDetail({ ...routevnLicense, url: undefined });
    const plainLicense = plain.shadowRoot.querySelector("#templateLicense");
    expect(plainLicense.querySelector("#templateLicenseLink")).toBeNull();
    expect(texts(plainLicense)).toEqual(routevnLicenseTexts);
    plain.remove();

    // CC0 1.0 and CC BY 4.0 show nothing under the name.
    for (const [ccLicense, name] of [
      [
        {
          type: "CC0-1.0",
          name: "CC0 1.0",
          url: "https://creativecommons.org/publicdomain/zero/1.0/",
        },
        "CC0 1.0",
      ],
      [{ type: "CC-BY-4.0" }, "CC BY 4.0"],
    ]) {
      const page = openDetail(ccLicense);
      const row = page.shadowRoot.querySelector("#templateLicense");
      expect(texts(row)).toEqual(["License", name]);
      expect(row.querySelector("#templateLicenseSummary")).toBeNull();
      page.remove();
    }
  });

  it("shows a license whose store summary is empty as one without summary lines", async () => {
    // The license as the store client reads it from a template's page.
    const fetchImpl = async (_url, request) =>
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: JSON.parse(request.body).id,
          result: {
            projectTemplate: {
              id: "Tp1TemplateOne01",
              data: {
                title: "Template One",
                resolution: { width: 1920, height: 1080 },
                pricing: { type: "FREE" },
                license: { ...routevnLicense, summary: [] },
              },
            },
            creator,
            files: [],
          },
        }),
        { headers: { "content-type": "application/json" } },
      );
    const client = createAssetStoreClient({
      url: "http://127.0.0.1:3100/asset-store/rpc",
      fetchImpl,
    });
    const { license } = await client.getProjectTemplateById({
      projectTemplateId: "Tp1TemplateOne01",
    });

    const dialog = openDetail(license);
    const row = dialog.shadowRoot.querySelector("#templateLicense");
    expect(texts(row)).toEqual([
      "License",
      "RouteVN Asset License 1.0 (NC, CR)",
    ]);
    expect(row.querySelector("#templateLicenseSummary")).toBeNull();
    dialog.remove();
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
