// WebKit goes back a page on Backspace outside a text field, and forward on
// Shift+Backspace. The real variable menu takes the focus from the scene
// editor, so its Backspace must delete in the text.
// Run with node tests/sceneEditor/backspaceNavigation.browser.mjs.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { chromium, webkit } from "playwright";
import { waitForEditor } from "../support/sceneEditorBrowser.js";

const { outputFiles } = await build({
  stdin: {
    contents: `
      import { setupBackspaceNavigationGuard } from "./src/deps/clients/backspaceNavigation.js";
      import { LexicalSceneDocumentEditorElement } from "./src/primitives/lexicalSceneDocumentEditor.js";
      window.removeGuard = setupBackspaceNavigationGuard();
      customElements.define("rvn-lexical-scene-document-editor", LexicalSceneDocumentEditorElement);
    `,
    resolveDir: process.cwd(),
  },
  bundle: true,
  format: "iife",
  define: { "process.env.NODE_ENV": '"production"' },
  write: false,
  logLevel: "silent",
});
const uiLibrary = await readFile(
  "node_modules/@rettangoli/ui/dist/rettangoli-iife-ui.min.js",
  "utf8",
);
const assets = { "/app.js": outputFiles[0].text, "/ui.js": uiLibrary };
const html = `<!doctype html><script src="/ui.js"></script><script src="/app.js"></script>
<body style="margin:40px"><div id="host"></div></body>`;

// A line is written as "Hi {name}": a text, then the variable that shows the
// player's name. "|" is the caret.
const parseLine = (line) =>
  line
    .replace("|", "")
    .split(/(\{name\})/)
    .filter(Boolean)
    .map((text) =>
      text === "{name}"
        ? { reference: { resourceId: "playerName" } }
        : { text },
    );

const formatLine = (content) =>
  content.map((item) => (item.reference ? "{name}" : item.text)).join("");

const NAME = "Player Name";

// [name, lines, steps, expected lines]. "/" opens the menu and waits for it.
const MENU_CASES = [
  ["an empty line", ["|"], ["/", "Backspace", "type ab"], ["ab"]],
  ["behind a text", ["Hi |"], ["/", "Backspace", "type ab"], ["Hi ab"]],
  ["in a text", ["Hi | now"], ["/", "Backspace", "type ab"], ["Hi ab now"]],
  ["in front of a text", ["|now"], ["/", "Backspace", "type ab"], ["abnow"]],
  [
    "behind a variable",
    ["Hi {name}|"],
    ["/", "Backspace", "type ab"],
    ["Hi {name}ab"],
  ],
  [
    "between a variable and a text",
    ["{name} | now"],
    ["/", "Backspace", "type ab"],
    ["{name} ab now"],
  ],
  [
    "behind a soft line break",
    ["Hi\n|"],
    ["/", "Backspace", "type ab"],
    ["Hi\nab"],
  ],
  [
    "a line between others",
    ["one", "two |", "three"],
    ["/", "Backspace", "type ab"],
    ["one", "two ab", "three"],
  ],
  [
    "after moving in the menu",
    ["Hi |"],
    ["/", "ArrowDown", "Shift+Backspace", "type ab"],
    ["Hi ab"],
  ],
  ["a held key", ["Hi |"], ["/", "hold Backspace", "type ab"], ["Hab"]],
  ["typing on at once", ["Hi | now"], ["/", "burst ab"], ["Hi ab now"]],
  [
    "before the menu has the focus",
    ["Hi |"],
    ["type /", "Backspace", "type ab"],
    ["Hi ab"],
  ],
  [
    "behind letters typed before the menu has the focus",
    ["Hi |"],
    ["fast /sc", "Backspace", "type ab"],
    ["Hi /sab"],
  ],
];

// Opens the app's page with a page before and a page after it.
const openAppPage = async (browser) => {
  const page = await browser.newPage({ viewport: { width: 900, height: 500 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("https://fixture.test/**", (route) => {
    const { pathname } = new URL(route.request().url());
    return route.fulfill({
      contentType: pathname.endsWith(".js") ? "text/javascript" : "text/html",
      body: assets[pathname] ?? (pathname === "/app" ? html : pathname),
    });
  });
  for (const path of ["before", "app", "after"]) {
    await page.goto(`https://fixture.test/${path}`);
  }
  await page.goBack();
  return { page, errors };
};

const assertStays = (page, label) =>
  assert.equal(
    new URL(page.url()).pathname,
    "/app",
    `${label} leaves the page`,
  );

// [name, element with the focus]
const ELEMENTS_WITHOUT_TEXT = [
  ["nothing", "<p>text</p>"],
  ["a button", "<rtgl-button data-focus>Add</rtgl-button>"],
  ["an item", '<rtgl-view data-focus tabindex="0">Item</rtgl-view>'],
  ["a list", "<select data-focus><option>One</option></select>"],
  ["a checkbox", '<input data-focus type="checkbox">'],
  ["a read-only text", '<input data-focus readonly value="abc">'],
  [
    "an element that stops keys",
    '<div data-focus tabindex="0" onkeydown="event.stopPropagation()">Item</div>',
  ],
  [
    "a dialog",
    '<rtgl-dialog open><rtgl-button slot="content" data-focus>OK</rtgl-button></rtgl-dialog>',
  ],
];

const TEXT_FIELDS = [
  ["a text", '<input data-focus value="abc">'],
  ["a number", '<input data-focus type="number" value="123">'],
  ["a long text", "<textarea data-focus>abc</textarea>"],
  ["an editable element", '<div data-focus contenteditable="true">abc</div>'],
  ["a Rettangoli text", '<rtgl-input data-focus value="abc"></rtgl-input>'],
];

const focusElement = async (page, markup) => {
  await page.evaluate((markup) => {
    document.activeElement?.blur?.();
    const host = document.createElement("div");
    document.querySelector("#host").replaceChildren(host);
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = markup;
    window.field = root.querySelector("[data-focus]");
  }, markup);
  await waitForEditor(page, 30);
  await page.evaluate(() => window.field?.focus());
};

const openEditor = async (page, { inputMode, lines }) => {
  const lineIndex = lines.findIndex((line) => line.includes("|"));
  await page.evaluate(
    ({ inputMode, lines, lineIndex, cursorPosition }) => {
      document.documentElement.dataset.rvnInputMode = inputMode;
      const host = document.createElement("div");
      document.querySelector("#host").replaceChildren(host);
      const wrapper = document.createElement("div");
      host.attachShadow({ mode: "open" }).append(wrapper);
      const owner = document.createElement("rvn-lexical-scene-document-editor");
      window.owner = owner;
      window.changes = [];
      owner.mentionTargets = [
        { id: "playerName", label: "Player Name" },
        { id: "score", label: "Score" },
      ];
      owner.addEventListener("scene-lines-changed", (event) => {
        window.changes.push(event.detail.lines);
      });
      wrapper.attachShadow({ mode: "open" }).append(owner);
      owner.lines = lines.map((content, index) => ({
        id: `line-${index}`,
        actions: {
          dialogue: { content },
          background: { resourceId: `background-${index}` },
        },
      }));
      owner.enterTextMode({ lineId: `line-${lineIndex}`, cursorPosition });
    },
    {
      inputMode,
      lines: lines.map(parseLine),
      lineIndex,
      cursorPosition: lines[lineIndex].replace("{name}", NAME).indexOf("|"),
    },
  );
  await waitForEditor(page, 60);
};

const runStep = async (page, step) => {
  if (step === "/" || step.startsWith("fast ")) {
    // The menu takes the focus in a later frame, here behind all letters.
    await page.evaluate(() => {
      window.heldFrames = [];
      window.drawFrame = window.requestAnimationFrame;
      window.requestAnimationFrame = (callback) =>
        window.heldFrames.push(callback);
    });
    await page.keyboard.type(step.replace("fast ", ""));
    await page.evaluate(() => {
      window.requestAnimationFrame = window.drawFrame;
      window.heldFrames.forEach((callback) => requestAnimationFrame(callback));
    });
    await page.waitForFunction(() => {
      const { mentionMenu } = window.owner.refs;
      return mentionMenu.shadowRoot.activeElement?.id.startsWith("option");
    });
  } else if (step.startsWith("type ")) {
    await page.keyboard.type(step.slice(5), { delay: 30 });
  } else if (step.startsWith("burst ")) {
    await page.keyboard.press("Backspace");
    await page.keyboard.type(step.slice(6));
  } else if (step.startsWith("hold ")) {
    // A held key repeats, also after the menu has closed.
    const key = step.slice(5);
    for (let count = 0; count < 3; count += 1) {
      await page.keyboard.down(key);
      await waitForEditor(page, 30);
    }
    await page.keyboard.up(key);
  } else {
    await page.keyboard.press(step);
    await waitForEditor(page, 30);
  }
};

// What the editor holds, what it last reported, and whether typing can go on.
const readEditor = async (page) => {
  const { lines, reported, ...state } = await page.evaluate(() => {
    const { owner, changes } = window;
    const readLines = (lines) =>
      lines.map(({ id, actions }) => ({
        id,
        content: actions.dialogue?.content ?? [],
        background: actions.background?.resourceId,
      }));
    return {
      lines: readLines(owner.lines),
      reported: readLines(changes.at(-1) ?? []),
      isMenuOpen: owner.refs.mentionMenu.open,
      hasFocus: owner.refs.editor.matches(":focus"),
    };
  });
  const format = (lines) =>
    lines.map(({ content, ...line }) => ({
      ...line,
      text: formatLine(content),
    }));
  return { ...state, lines: format(lines), reported: format(reported) };
};

const runEngine = async ([engineName, engine]) => {
  const browser = await engine.launch({ headless: true });
  try {
    const { page, errors } = await openAppPage(browser);
    for (const [name, markup] of ELEMENTS_WITHOUT_TEXT) {
      for (const key of ["Backspace", "Shift+Backspace"]) {
        await focusElement(page, markup);
        await page.keyboard.press(key);
        await waitForEditor(page, 60);
        assertStays(page, `${engineName}: ${key} on ${name}`);
      }
    }
    for (const [name, markup] of TEXT_FIELDS) {
      await focusElement(page, markup);
      // Behind the first character, or behind a text that was selected.
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("Backspace");
      await waitForEditor(page, 30);
      const text = await page.evaluate(() => {
        const { field } = window;
        const input = field.shadowRoot?.querySelector("input") ?? field;
        return input.value ?? input.textContent;
      });
      assert.equal(text.length, 2, `${engineName}: Backspace in ${name}`);
      assertStays(page, `${engineName}: Backspace in ${name}`);
    }

    // With only a line selected, there is no caret and nothing to delete.
    await openEditor(page, { inputMode: "pointer", lines: ["one", "two|"] });
    await runStep(page, "Escape");
    for (const key of ["Backspace", "Shift+Backspace"]) {
      await runStep(page, key);
      assertStays(page, `${engineName}: ${key} on a selected line`);
    }
    const { lines, hasFocus } = await readEditor(page);
    assert.deepEqual(
      { texts: lines.map((line) => line.text), hasFocus },
      { texts: ["one", "two"], hasFocus: false },
      `${engineName}: a selected line`,
    );
    assert.deepEqual(errors, []);
    console.log(`${engineName}: Backspace stays on the page`);

    for (const inputMode of ["pointer", "touch"]) {
      // The Android app has no guard, because Chromium never leaves the page.
      if (engine === chromium && inputMode === "touch") {
        await page.evaluate(() => window.removeGuard());
      }
      for (const [name, lines, steps, expected] of MENU_CASES) {
        const label = `${engineName} ${inputMode}: ${name}`;
        await openEditor(page, { inputMode, lines });
        for (const step of steps) {
          await runStep(page, step);
          assertStays(page, `${label}: ${step}`);
        }
        await waitForEditor(page, 100);
        const expectedLines = expected.map((text, index) => ({
          id: `line-${index}`,
          text,
          background: `background-${index}`,
        }));
        assert.deepEqual(
          await readEditor(page),
          {
            lines: expectedLines,
            reported: expectedLines,
            isMenuOpen: false,
            hasFocus: true,
          },
          label,
        );
        assert.deepEqual(errors, [], label);
      }
      console.log(
        `${engineName} ${inputMode}: ${MENU_CASES.length} menu cases passed`,
      );
    }
  } finally {
    await browser.close();
  }
};

await Promise.all(Object.entries({ chromium, webkit }).map(runEngine));
