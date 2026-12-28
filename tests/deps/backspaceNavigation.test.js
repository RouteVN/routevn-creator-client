import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { JSDOM } from "jsdom";
import { setupBackspaceNavigationGuard } from "../../src/deps/clients/backspaceNavigation.js";

describe("Backspace navigation guard", () => {
  let window;
  let document;
  let cleanup;

  beforeEach(() => {
    ({ window } = new JSDOM("<!doctype html><body></body>"));
    ({ document } = window);
    cleanup = setupBackspaceNavigationGuard({ target: document });
  });

  const addElement = (markup, root = document.body) => {
    root.innerHTML = markup;
    return root.firstElementChild;
  };

  const isPrevented = (element, { key = "Backspace", ...init } = {}) => {
    const event = new window.KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      composed: true,
      ...init,
    });
    element.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it("prevents Backspace and Shift+Backspace outside a text field", () => {
    expect(isPrevented(document.body)).toBe(true);
    expect(isPrevented(document.body, { shiftKey: true })).toBe(true);
  });

  it.each([
    "<button>Add</button>",
    "<select><option>One</option></select>",
    '<input type="checkbox">',
    '<input type="range">',
    '<input readonly value="abc">',
    "<textarea readonly>abc</textarea>",
  ])("prevents Backspace on %s", (markup) => {
    expect(isPrevented(addElement(markup))).toBe(true);
  });

  it.each([
    '<input value="abc">',
    '<input type="number" value="1">',
    '<input type="search" value="abc">',
    '<input type="date">',
    "<textarea>abc</textarea>",
  ])("leaves Backspace to %s", (markup) => {
    expect(isPrevented(addElement(markup))).toBe(false);
  });

  it("leaves Backspace to an editable element", () => {
    const element = addElement('<div contenteditable="true">abc</div>');
    // jsdom has no isContentEditable.
    Object.defineProperty(element, "isContentEditable", { value: true });

    expect(isPrevented(element)).toBe(false);
  });

  it("finds the element with the focus inside shadow roots", () => {
    const host = addElement("<div></div>");
    const root = host.attachShadow({ mode: "open" });

    expect(isPrevented(addElement("<button>Add</button>", root))).toBe(true);
    expect(isPrevented(addElement('<input value="abc">', root))).toBe(false);
  });

  it("prevents Backspace on an element that stops its keys", () => {
    const element = addElement('<div tabindex="0">Item</div>');
    element.addEventListener("keydown", (event) => event.stopPropagation());

    expect(isPrevented(element)).toBe(true);
  });

  it("runs after listeners on the window", () => {
    const states = [];
    window.addEventListener(
      "keydown",
      (event) => states.push(event.defaultPrevented),
      true,
    );
    isPrevented(document.body);

    expect(states).toEqual([false]);
  });

  it("leaves other keys alone and stops after cleanup", () => {
    expect(isPrevented(document.body, { key: "Delete" })).toBe(false);
    expect(isPrevented(document.body, { key: "a" })).toBe(false);

    cleanup();
    expect(isPrevented(document.body)).toBe(false);
  });

  it.each(["tauri", "ios", "web"])("is set up in the %s app", (app) => {
    const setup = readFileSync(`src/setup.${app}.js`, "utf8");

    expect(setup).toContain("\nsetupBackspaceNavigationGuard();\n");
  });
});
