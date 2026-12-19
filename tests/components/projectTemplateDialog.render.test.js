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

// The room the repository's scrolling pages leave under their last item: a
// 240 px view that does not shrink, last in its scrolling view.
const expectBottomSpacer = (spacer) => {
  expect(spacer).not.toBeNull();
  expect(spacer.getAttribute("h")).toBe("240");
  expect(spacer.getAttribute("aria-hidden")).toBe("true");
  expect(spacer.getAttribute("style")).toContain("flex: 0 0 240px");
  expect(spacer.nextElementSibling).toBeNull();
};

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
    // The store has more, so the list ends in the loading row and its
    // trigger, not a button.
    expect(dialog.shadowRoot.querySelector("#moreTemplatesRow")).not.toBeNull();
    expect(
      dialog.shadowRoot.querySelector("#loadMoreTemplatesTrigger2"),
    ).not.toBeNull();
    expect(
      dialog.shadowRoot.querySelector("#loadMoreTemplatesButton"),
    ).toBeNull();
    dialog.remove();
  });

  it("loads the next page when the end of the list comes into view, showing a spinner while it loads", async () => {
    const pages = [];
    templateAppService.listProjectTemplates = vi.fn(
      () =>
        new Promise((resolve, reject) => {
          pages.push({ resolve, reject });
        }),
    );
    const dialog = document.createElement(
      "rvn-project-template-dialog-render-test",
    );
    document.body.append(dialog);
    dialog.store.startCatalogLoad({ requestId: "request-1" });
    dialog.store.setCatalogPage({
      templates: [card("one"), card("two")],
      nextCursor: "2",
    });
    dialog.render();
    const query = (selector) => dialog.shadowRoot.querySelector(selector);
    const templateIds = () =>
      [...dialog.shadowRoot.querySelectorAll("[data-template-id]")].map(
        (element) => element.dataset.templateId,
      );
    const row = () => query("#moreTemplatesRow");
    const trigger = () => query("rvn-visibility-observer");

    // The row under the cards shows the spinner and the loading label, and
    // holds the trigger.
    expect(row().getAttribute("role")).toBe("status");
    expect(row().querySelector(".loadingSpinner")).not.toBeNull();
    expect(row().textContent).toContain("Loading templates");
    expect(trigger().id).toBe("loadMoreTemplatesTrigger2");
    expect(trigger().closest(".loadMoreTrigger")).not.toBeNull();
    // Room under the row, so the list scrolls its end clear of the
    // dialog's bottom edge.
    expect(row().nextElementSibling).toBe(query("#templateListBottomSpacer"));
    expectBottomSpacer(query("#templateListBottomSpacer"));
    expect(query("#templateListBottomSpacer").parentElement.id).toBe(
      "templateListScroll",
    );

    trigger().dispatchEvent(new CustomEvent("visible"));

    expect(templateAppService.listProjectTemplates).toHaveBeenCalledWith({
      cursor: "2",
    });
    // While the page loads, the spinner stays and the trigger is gone.
    expect(row().querySelector(".loadingSpinner")).not.toBeNull();
    expect(trigger()).toBeNull();

    pages[0].resolve({ templates: [card("three")], nextCursor: "3" });
    await new Promise((resolve) => setTimeout(resolve, 0));

    // A new trigger, for the page after.
    expect(templateIds()).toEqual(["default", "one", "two", "three"]);
    expect(trigger().id).toBe("loadMoreTemplatesTrigger3");

    // A page that fails stops the loading: Try Again shows, with no row.
    trigger().dispatchEvent(new CustomEvent("visible"));
    pages[1].reject(new Error("offline"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(row()).toBeNull();
    expect(query("#catalogRetryButton")).not.toBeNull();

    query("#catalogRetryButton").dispatchEvent(
      new MouseEvent("click", { bubbles: true, composed: true }),
    );
    expect(templateAppService.listProjectTemplates).toHaveBeenLastCalledWith({
      cursor: "3",
    });
    pages[2].resolve({ templates: [card("four")] });
    await new Promise((resolve) => setTimeout(resolve, 0));

    // The last page ends the list, with the room under it.
    expect(templateIds()).toEqual(["default", "one", "two", "three", "four"]);
    expect(row()).toBeNull();
    expect(query("#templateGrid").nextElementSibling).toBe(
      query("#templateListBottomSpacer"),
    );
    expectBottomSpacer(query("#templateListBottomSpacer"));
    expect(templateAppService.listProjectTemplates).toHaveBeenCalledTimes(3);

    delete templateAppService.listProjectTemplates;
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
    expect(license.querySelector("#templateLicenseSummary")).toBeNull();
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

  // A summary line's row as a license without hints has it: the label on the
  // left, muted, and the value at the right edge.
  const rowMarkup = ({ label, value }) =>
    `<rtgl-view d="h" w="f" g="sm" wrap=""><rtgl-text s="sm" c="mu-fg" w="1fg">${label}</rtgl-text><rtgl-text s="sm">${value}</rtgl-text></rtgl-view>`;

  const claimsHint =
    "The publisher may claim videos and streams that use these assets through systems such as YouTube Content ID. A claim may take ad revenue or mute the music. It may not block or take down a video.";
  const creditHint = "Name the publisher where your credits show.";
  const hintedLicense = {
    name: "RouteVN Asset License 1.0 (NC, NM, CR, NS, CI)",
    url: "https://routevn.com/en/agreement/asset-license/1-0/",
    summary: [
      { label: "Commercial use", value: "Not allowed" },
      // A hint that is not a text of 1 to 500 characters is left out, and
      // its line still shows.
      { label: "Modifications", value: "Not allowed", hint: "x".repeat(501) },
      { label: "Credit", value: "Required", hint: creditHint },
      { label: "Sexual content", value: "Not allowed", hint: 1 },
      { label: "Content identification", value: "Claims", hint: claimsHint },
    ],
  };

  // The question marks of a License row's summary lines, in order.
  const hintMarks = (dialog) => [
    ...dialog.shadowRoot.querySelectorAll("#templateLicenseSummary button"),
  ];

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

  it("puts a question mark after the label of a template license line that has a hint, and on no other line", async () => {
    const lines = hintedLicense.summary;
    const dialog = await openDetail({
      licenseLabels: hintedLicense,
      // Whatever the license's type.
      license: { type: "CC0-1.0" },
    });
    const license = dialog.shadowRoot.querySelector("#templateLicense");
    // The whole name, then every line's label and value. No hint is among
    // the page's texts.
    expect(texts(license)).toEqual([
      "License",
      "RouteVN Asset License 1.0 (NC, NM, CR, NS, CI)",
      ...lines.flatMap(({ label, value }) => [label, value]),
    ]);
    expect(dialog.shadowRoot.textContent).not.toContain(creditHint);
    expect(dialog.shadowRoot.textContent).not.toContain(claimsHint);
    const summary = license.querySelector("#templateLicenseSummary");
    const rows = [...summary.children];
    // One row a line, with nothing under a row and nothing after the last.
    expect(rows).toHaveLength(5);
    expect(summary.nextElementSibling).toBeNull();
    // A line without a hint has the row it has in a license without hints.
    for (const index of [0, 1, 3]) {
      expect(rows[index].outerHTML).toBe(rowMarkup(lines[index]));
    }
    const marks = hintMarks(dialog);
    expect(marks).toHaveLength(2);
    for (const [mark, index] of [
      [marks[0], 2],
      [marks[1], 4],
    ]) {
      const line = lines[index];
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

  it("shows a template license's hint in a tooltip while the pointer is on its question mark or it has focus", async () => {
    const dialog = await openDetail({ licenseLabels: hintedLicense });
    const license = dialog.shadowRoot.querySelector("#templateLicense");
    const [creditMark, claimsMark] = hintMarks(dialog);
    const tooltip = dialog.shadowRoot.querySelector("rtgl-tooltip");

    pointerEnters(claimsMark);
    expect(shownHint(dialog)).toBe(claimsHint);
    // Only in the tooltip: the License row stays as it was.
    expect(texts(license)).toHaveLength(12);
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

    // A tap that neither moves the pointer onto the question mark nor
    // focuses it still clicks it, and a press anywhere else hides the hint.
    clickAt(claimsMark);
    pressAt(claimsMark);
    expect(shownHint(dialog)).toBe(claimsHint);
    pressAt(dialog.shadowRoot.querySelector("#templateAbout"));
    expect(shownHint(dialog)).toBeUndefined();

    // It opens centered above a question mark low in the window, and below
    // one high in it.
    const placeMarkAt = (top) => {
      claimsMark.getBoundingClientRect = () => ({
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
    const low = window.innerHeight - 100;
    placeMarkAt(low);
    pointerEnters(claimsMark);
    expect(position()).toEqual(["t", "908", String(low - 8)]);
    placeMarkAt(100);
    pointerEnters(claimsMark);
    expect(position()).toEqual(["b", "908", "124"]);
    dialog.remove();
  });

  it("keeps a template license's hint open when its own tooltip takes focus from its question mark", async () => {
    const dialog = await openDetail({ licenseLabels: hintedLicense });
    const [, mark] = hintMarks(dialog);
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
    focusGoesTo(dialog.shadowRoot.querySelector("#templateAbout"));
    expect(shownHint(dialog)).toBeUndefined();
    pointerEnters(mark);
    expect(shownHint(dialog)).toBe(claimsHint);
    focusGoesTo(null);
    expect(shownHint(dialog)).toBeUndefined();
    expect(focus).toHaveBeenCalledTimes(1);
    dialog.remove();
  });

  it("gives a template license's hint to its question mark and its tooltip as text, never markup", async () => {
    const hint =
      'Say "yes" & \'no\' to <b>bold</b> text, ${line.value} and ?open x=1 place="b".';
    const dialog = await openDetail({
      licenseLabels: {
        name: "License Three",
        summary: [{ label: "Credit", value: "Required", hint }],
      },
    });
    const marks = hintMarks(dialog);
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
    expect(texts(dialog.shadowRoot.querySelector("#templateLicense"))).toEqual([
      "License",
      "License Three",
      "Credit",
      "Required",
    ]);
    dialog.remove();
  });

  it("closes an open hint when its template's page is left, and shows none on coming back", async () => {
    const dialog = await openDetail({ licenseLabels: hintedLicense });
    const find = (selector) => dialog.shadowRoot.querySelector(selector);
    // The pointer stays on the question mark from here on, as it does when
    // the keyboard leaves the page, so no mouseleave closes the hint.
    const pointAtMark = () => {
      pointerEnters(hintMarks(dialog)[1]);
      expect(shownHint(dialog)).toBe(claimsHint);
    };

    // Back to the list, and into the template again.
    pointAtMark();
    clickAt(find("#detailBackButton"));
    expect(find("#templateInfo")).toBeNull();
    expect(find("rtgl-tooltip")).toBeNull();
    clickAt(find('[data-template-id="one"]'));
    // Not on the page as it opens, and not once its license shows again.
    expect(find("#templateInfo")).not.toBeNull();
    expect(shownHint(dialog)).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(find("#templateLicenseSummary")).not.toBeNull();
    expect(shownHint(dialog)).toBeUndefined();

    // The dialog closing.
    pointAtMark();
    dialog.store.syncFromProps({ props: { open: false } });
    dialog.render();
    expect(shownHint(dialog)).toBeUndefined();
    dialog.remove();
  });

  it("shows a template license without hints as before, whatever else the store sends with it", async () => {
    const lines = [
      { label: "Commercial use", value: "Allowed" },
      { label: "Content identification", value: "No claims" },
    ];
    for (const more of [
      {},
      // Only a line has a hint, and the app reads no `notes`.
      { hint: "Hint one.", notes: ["Hint one."] },
    ]) {
      const dialog = await openDetail({
        licenseLabels: { name: "License Three", summary: lines, ...more },
      });
      const license = dialog.shadowRoot.querySelector("#templateLicense");
      expect(texts(license)).toEqual([
        "License",
        "License Three",
        "Commercial use",
        "Allowed",
        "Content identification",
        "No claims",
      ]);
      // The summary is its lines' rows and nothing more, and it ends the
      // License row.
      const summary = license.querySelector("#templateLicenseSummary");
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
          name: "License Three",
          hint: "Hint one.",
          notes: ["Hint one."],
        },
      },
      {
        license: {
          type: "CC0-1.0",
          summary: [{ label: "Credit", value: "Required", hint: "Hint one." }],
          hint: "Hint one.",
          notes: ["Hint one."],
        },
      },
    ]) {
      const dialog = await openDetail(answer);
      const license = dialog.shadowRoot.querySelector("#templateLicense");
      expect(texts(license)).toHaveLength(2);
      expect(license.querySelector("#templateLicenseSummary")).toBeNull();
      expect(license.querySelector("button")).toBeNull();
      expect(dialog.shadowRoot.innerHTML).not.toContain("Hint one.");
      dialog.remove();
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
