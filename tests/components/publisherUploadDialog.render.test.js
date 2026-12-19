// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { createComponent, createI18nRuntime } from "@rettangoli/fe";
import { RettangoliText } from "@rettangoli/ui";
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
  // Keeps each sheet's text, so a test can read the component's styles.
  globalThis.CSSStyleSheet = class CSSStyleSheet {
    replaceSync(text) {
      this.text = text;
    }
  };
  // The app's rtgl-text, which resets some inline styles as it connects.
  customElements.define("rtgl-text", RettangoliText({}));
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

// Where RouteVN says a Visual Novel Store code's build goes.
const prepared = () => ({
  publicationType: "VISUAL_NOVEL_STORE",
  publicationName: "Story One",
  versionName: "0.2.0",
  storageKey: "Xk4bP9sLq2Wm7TzA",
  upload: { url: "https://uploads.example/", fields: {} },
  expiresAt: 1796644800000,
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

// A property's value on an element in the dialog: its inline style, else
// the last rule of the dialog's own styles that matches it.
const resolvedStyle = (dialog, element, property) => {
  const inline = element.style.getPropertyValue(property);
  if (inline) return inline;
  const style = document.createElement("style");
  style.textContent = dialog.shadowRoot.adoptedStyleSheets
    .map((sheet) => sheet.text)
    .join("\n");
  document.head.append(style);
  // :host rules style the dialog itself, not what is inside it.
  const rules = [...style.sheet.cssRules].filter(
    (rule) =>
      rule.selectorText &&
      !rule.selectorText.includes(":host") &&
      element.matches(rule.selectorText),
  );
  style.remove();
  return rules
    .map((rule) => rule.style.getPropertyValue(property))
    .findLast(Boolean);
};

const typeCode = (dialog, value) => {
  dialog.shadowRoot
    .querySelector("#codeInput")
    .dispatchEvent(new CustomEvent("value-input", { detail: { value } }));
};

describe("publisher upload dialog rendering", () => {
  it("asks for the code with RouteVN Publisher as a link and no example code", () => {
    const dialog = openDialog();
    const link = dialog.shadowRoot.querySelector("#publisherLink");

    expect(link.textContent).toBe("RouteVN Publisher");
    expect(link.getAttribute("role")).toBe("link");
    expect(link.getAttribute("style")).toContain("text-decoration: underline");
    expect(link.parentElement.textContent).toBe(
      "Paste the upload code from RouteVN Publisher.",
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

  it("keeps Continue disabled until a code is typed, and Checking Code disabled", async () => {
    let answer;
    appService.prepareBuildUpload = vi.fn(
      () => new Promise((resolve) => (answer = resolve)),
    );
    const dialog = openDialog();
    const continueButton = () =>
      dialog.shadowRoot.querySelector("#continueButton");

    expect(continueButton().hasAttribute("disabled")).toBe(true);
    typeCode(dialog, "k7qm-4xrt");
    expect(continueButton().hasAttribute("disabled")).toBe(false);
    typeCode(dialog, "   ");
    expect(continueButton().hasAttribute("disabled")).toBe(true);

    typeCode(dialog, "k7qm-4xrt");
    continueButton().click();
    await vi.waitFor(() =>
      expect(appService.prepareBuildUpload).toHaveBeenCalledTimes(1),
    );
    const buttons = [...dialog.shadowRoot.querySelectorAll("rtgl-button")];
    expect(
      buttons.map((button) => [
        button.textContent,
        button.hasAttribute("disabled"),
      ]),
    ).toEqual([
      ["Cancel", false],
      ["Checking Code…", true],
    ]);

    answer(prepared());
    await vi.waitFor(() =>
      expect(dialog.shadowRoot.querySelector("#uploadButton")).not.toBeNull(),
    );
    delete appService.prepareBuildUpload;
    dialog.remove();
  });

  it("keeps an edited code on screen when the previous code check returns", async () => {
    const pending = Promise.withResolvers();
    appService.prepareBuildUpload = vi.fn(() => pending.promise);
    const dialog = openDialog();
    typeCode(dialog, "K7QM4XRT");
    dialog.shadowRoot.querySelector("#continueButton").click();
    await vi.waitFor(() =>
      expect(appService.prepareBuildUpload).toHaveBeenCalledOnce(),
    );

    typeCode(dialog, "BBBBBBBB");
    pending.resolve(prepared());
    await pending.promise;
    expect(dialog.shadowRoot.querySelector("#uploadButton")).toBeNull();
    expect(
      dialog.shadowRoot.querySelector("#codeInput").getAttribute("value"),
    ).toBe("BBBBBBBB");
    expect(
      dialog.shadowRoot
        .querySelector("#continueButton")
        .hasAttribute("disabled"),
    ).toBe(false);
    delete appService.prepareBuildUpload;
    dialog.remove();
  });

  it("keeps the link where the language names RouteVN Publisher", async () => {
    await i18nRuntime.set("ja");
    const dialog = openDialog();
    const link = dialog.shadowRoot.querySelector("#publisherLink");

    expect(link.textContent).toBe("RouteVN Publisher");
    expect(link.parentElement.textContent).toBe(
      "RouteVN Publisherで取得したアップロードコードを貼り付けてください。",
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

  it("shows where the build goes with only Cancel and Upload", async () => {
    const dialog = openDialog();
    dialog.store.setPrepared({ code: "K7QM4XRT", prepared: prepared() });
    dialog.render();
    const text = dialog.shadowRoot.textContent;

    expect(text).toContain("Story One");
    expect(text).toContain("0.2.0");
    expect(text).not.toContain("Listing");
    expect(text).not.toContain("Creator sends");
    expect(text).not.toContain("package.bin");
    expect(text).not.toContain("replaces");
    expect(dialog.shadowRoot.querySelector("#differentCodeButton")).toBeNull();
    expect(dialog.shadowRoot.querySelector("#uploadButton")).not.toBeNull();

    const closed = vi.fn();
    dialog.addEventListener("close", closed);
    dialog.shadowRoot.querySelector("#cancelButton").click();
    await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
    dialog.remove();
  });

  it("shows the check's note on the step's line, and no note about closing", () => {
    const dialog = openDialog();
    dialog.store.setPrepared({ code: "K7QM4XRT", prepared: prepared() });
    dialog.store.startRun({ runId: "run-1" });
    dialog.store.setStage({ stage: "check" });
    dialog.render();
    const row = dialog.shadowRoot.querySelector(
      "[role='listitem']:nth-child(3)",
    );
    const texts = [...row.children].filter(
      (child) => child.tagName === "RTGL-TEXT",
    );

    expect(row.getAttribute("d")).toBe("h");
    expect(row.getAttribute("av")).toBe("c");
    expect(texts.map((text) => text.textContent)).toEqual([
      "Check",
      "RouteVN checks the build. This can take a few minutes.",
    ]);
    expect(texts[1].getAttribute("style")).toContain("margin-left: auto");
    // "Check" keeps its width beside the long note: it is not squeezed
    // onto two lines.
    expect(resolvedStyle(dialog, texts[0], "flex-shrink")).toBe("0");
    // The dialog can be closed during the check, without a note saying so.
    expect(dialog.shadowRoot.textContent).not.toContain("You can close this");
    expect(dialog.shadowRoot.querySelector("#closeButton")).not.toBeNull();
    dialog.remove();
  });

  it("says the upload was successful, with a quiet note to continue in RouteVN Publisher", () => {
    const dialog = openDialog();
    dialog.store.setPrepared({ code: "K7QM4XRT", prepared: prepared() });
    dialog.store.startRun({ runId: "run-1" });
    dialog.store.finishRun();
    dialog.render();
    const status = dialog.shadowRoot.querySelector("[role='status']");

    const [title, note] = status.children;
    expect(title.textContent).toBe("Upload successful");
    expect(note.textContent).toBe("Continue in RouteVN Publisher.");
    expect(note.getAttribute("s")).toBe("sm");
    expect(note.getAttribute("c")).toBe("mu-fg");
    expect(dialog.shadowRoot.textContent).not.toContain("has its build");
    // Close is the only button.
    expect(
      [...dialog.shadowRoot.querySelectorAll("rtgl-button")].map(
        (button) => button.id,
      ),
    ).toEqual(["closeButton"]);

    // The note is plain text: nothing in it is a link.
    expect(note.querySelector("[role='link'], span")).toBeNull();
    note.click();
    expect(appService.openUrl).not.toHaveBeenCalled();
    dialog.remove();
  });
});
