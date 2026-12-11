// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { createComponent, createI18nRuntime } from "@rettangoli/fe";
import yaml from "js-yaml";
import { parse } from "jempl";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as dialogHandlers from "../../src/components/publisherUploadDialog/publisherUploadDialog.handlers.js";
import * as dialogStore from "../../src/components/publisherUploadDialog/publisherUploadDialog.store.js";

// Components read their text from the i18n runtime the app sets up.
const catalog = (locale) =>
  yaml.load(readFileSync(`src/i18n/${locale}.yaml`, "utf8"));
const i18nRuntime = createI18nRuntime({
  defaultLocale: "en",
  locales: ["en", "ja"],
  initialCatalogs: { en: catalog("en"), ja: catalog("ja") },
});

const readYaml = (path) =>
  yaml.load(readFileSync(new URL(path, import.meta.url), "utf8"));

const appService = { openUrl: vi.fn() };

beforeAll(() => {
  globalThis.CSSStyleSheet = class CSSStyleSheet {
    replaceSync() {}
  };
  const folder = "../../src/components/publisherUploadDialog";
  const view = readYaml(`${folder}/publisherUploadDialog.view.yaml`);
  view.template = parse(view.template);
  customElements.define(
    "rvn-publisher-upload-dialog-render-test",
    createComponent(
      {
        handlers: dialogHandlers,
        store: dialogStore,
        view,
        schema: readYaml(`${folder}/publisherUploadDialog.schema.yaml`),
      },
      { appService, __rtglI18nRuntime: i18nRuntime },
    ),
  );
});

beforeEach(async () => {
  appService.openUrl.mockClear();
  await i18nRuntime.set("en");
});

const openDialog = () => {
  const dialog = document.createElement(
    "rvn-publisher-upload-dialog-render-test",
  );
  document.body.append(dialog);
  dialog.store.syncFromProps({
    props: { open: true, version: { id: "v1", name: "0.2.0" } },
  });
  dialog.render();
  return dialog;
};

describe("publisher upload dialog rendering", () => {
  it("asks for the code with RouteVN Publisher as a link and no example code", () => {
    const dialog = openDialog();
    const link = dialog.shadowRoot.querySelector("#publisherLink");

    expect(link.textContent).toBe("RouteVN Publisher");
    expect(link.getAttribute("role")).toBe("link");
    expect(link.getAttribute("style")).toContain("text-decoration: underline");
    expect(link.parentElement.textContent).toBe(
      "Paste the upload code from your draft version in RouteVN Publisher.",
    );
    const codeInput = dialog.shadowRoot.querySelector("#codeInput");
    expect(codeInput.hasAttribute("placeholder")).toBe(false);
    expect(dialog.shadowRoot.textContent).not.toContain("30 minutes");
    // The documentation link is a line of its own under the intro.
    const docsLink = dialog.shadowRoot.querySelector("#docsLink");
    expect(docsLink.textContent).toBe("Read documentation");
    expect(docsLink.getAttribute("role")).toBe("link");
    expect(docsLink.parentElement.textContent).toBe("Read documentation");
    expect(docsLink.parentElement.previousElementSibling).toBe(
      link.parentElement,
    );
    dialog.remove();
  });

  it("keeps the link where the language names RouteVN Publisher", async () => {
    await i18nRuntime.set("ja");
    const dialog = openDialog();
    const link = dialog.shadowRoot.querySelector("#publisherLink");

    expect(link.textContent).toBe("RouteVN Publisher");
    expect(link.parentElement.textContent).toBe(
      "RouteVN Publisherの下書きバージョンで取得したアップロードコードを貼り付けてください。",
    );
    dialog.remove();
  });

  it("opens RouteVN Publisher and its documentation in the browser", () => {
    const dialog = openDialog();

    dialog.shadowRoot.querySelector("#publisherLink").click();
    dialog.shadowRoot.querySelector("#docsLink").click();
    dialog.shadowRoot
      .querySelector("#docsLink")
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    dialog.shadowRoot
      .querySelector("#docsLink")
      .dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", repeat: true }),
      );

    expect(appService.openUrl.mock.calls).toEqual([
      ["https://publisher.routevn.com/"],
      ["https://routevn.com/en/publisher/docs/introduction/"],
      ["https://routevn.com/en/publisher/docs/introduction/"],
    ]);
    dialog.remove();
  });

  it("lets the desktop app open both links", () => {
    // The desktop app opens only the addresses its opener permission lists.
    const { permissions } = JSON.parse(
      readFileSync("src-tauri/capabilities/default.json", "utf8"),
    );
    const { allow } = permissions.find(
      (permission) => permission.identifier === "opener:allow-open-url",
    );
    const isAllowed = (href) =>
      allow.some(({ url }) =>
        url.endsWith("*") ? href.startsWith(url.slice(0, -1)) : href === url,
      );
    const dialog = openDialog();
    const links = ["#publisherLink", "#docsLink"].map(
      (selector) => dialog.shadowRoot.querySelector(selector).dataset.url,
    );

    expect(links).toEqual([
      "https://publisher.routevn.com/",
      "https://routevn.com/en/publisher/docs/introduction/",
    ]);
    expect(links.filter((href) => !isAllowed(href))).toEqual([]);
    dialog.remove();
  });
});
