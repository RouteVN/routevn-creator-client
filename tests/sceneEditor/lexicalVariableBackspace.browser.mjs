// In touch editing, a software keyboard's delete input removes the variable
// before the caret at once. On Android, Chromium closes the keyboard when a
// delete leaves the caret after a variable, and the tap that opens it again
// would drop a selected variable, so a select-then-delete Backspace never
// removed it. Chromium also clears the page selection before that input, so
// the editor uses the caret from the keyboard's key (keyCode 229).
//
// Deleting the text beside a variable leaves the caret beside it, also with
// the Backspace and Delete keys and with cut. Lexical would put the caret into
// the variable, where the browser loses it, and the next letter would land at
// the line start.
import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import {
  createSceneEditorBrowserFixture,
  waitForEditor,
} from "../support/sceneEditorBrowser.js";

const chip = { reference: { resourceId: "playerName" } };
const SCENARIOS = [
  {
    name: "a caret after a variable at the line end",
    content: [{ text: "Hello " }, chip],
    deletes: ["Hello "],
    caret: 6,
    typed: "Hello X",
  },
  {
    name: "a caret after the space that follows a variable",
    content: [{ text: "Hello " }, chip, { text: " " }],
    deletes: ["Hello {playerName}", "Hello "],
    caret: 6,
    typed: "Hello X",
  },
  {
    name: "a caret after a variable before more text",
    content: [{ text: "Hello " }, chip, { text: ", welcome" }],
    cursorPosition: 17,
    deletes: ["Hello , welcome"],
    caret: 6,
    typed: "Hello X, welcome",
  },
  {
    name: "a caret before a variable",
    content: [{ text: "Hello " }, chip],
    cursorPosition: 6,
    deletes: ["Hello{playerName}"],
    caret: 5,
    typed: "HelloX{playerName}",
  },
  {
    name: "the keyboard's key, with no page selection at the input",
    content: [{ text: "Hello " }, chip, { text: ", welcome" }],
    cursorPosition: 17,
    imeKey: true,
    deletes: ["Hello , welcome"],
    caret: 6,
    typed: "Hello X, welcome",
  },
  {
    name: "a tapped variable",
    content: [{ text: "Hello " }, chip, { text: ", welcome" }],
    tapChip: true,
    imeKey: true,
    deletes: ["Hello , welcome"],
    caret: 6,
    typed: "Hello X, welcome",
  },
  {
    name: "a tapped variable, without the keyboard's key",
    content: [{ text: "Hello " }, chip, { text: ", welcome" }],
    tapChip: true,
    deletes: ["Hello , welcome"],
    caret: 6,
    typed: "Hello X, welcome",
  },
  {
    // In WebKit, the key only closes the menu.
    name: "the Backspace key while the variable's menu is open",
    engine: "chromium",
    inputMode: "pointer",
    content: [{ text: "Hello " }, chip, { text: ", welcome" }],
    tapChip: true,
    button: "right",
    source: "key",
    deletes: ["Hello , welcome"],
    caret: 6,
    typed: "Hello X, welcome",
  },
  {
    name: "a selection across a variable",
    content: [{ text: "Hello " }, chip, { text: ", welcome" }],
    select: { startText: "Hello ", start: 3, endText: ", welcome", end: 1 },
    deletes: ["Hel welcome"],
    caret: 3,
    typed: "HelX welcome",
  },
  {
    name: "the Backspace key, as from a hardware keyboard",
    content: [{ text: "Hello " }, chip, { text: ", welcome" }],
    cursorPosition: 17,
    source: "key",
    deletes: ["Hello , welcome"],
    caret: 6,
    typed: "Hello X, welcome",
  },
  {
    name: "the Backspace key after a variable at the line end",
    content: [{ text: "Hello " }, chip],
    source: "key",
    deletes: ["Hello ", "Hello", "Hell"],
    caret: 4,
    typed: "HellX",
  },
  {
    name: "the Backspace key in a line with only a variable",
    content: [chip],
    source: "key",
    deletes: [""],
    caret: 0,
    typed: "X",
  },
  {
    name: "the Backspace key after two variables",
    content: [chip, chip, { text: ", welcome" }],
    cursorPosition: 22,
    source: "key",
    deletes: ["{playerName}, welcome", ", welcome"],
    caret: 0,
    typed: "X, welcome",
  },
  {
    name: "the Backspace key after a variable in a new row",
    content: [{ text: "Hello\n" }, chip, { text: ", welcome" }],
    cursorPosition: 17,
    source: "key",
    deletes: ["Hello\n, welcome", "Hello, welcome"],
    caret: 5,
    typed: "HelloX, welcome",
  },
  {
    name: "the Backspace key at the start of the row after a variable",
    content: [chip, { text: "\nwelcome" }],
    cursorPosition: 12,
    source: "key",
    deletes: ["{playerName}welcome", "welcome"],
    caret: 0,
    typed: "Xwelcome",
  },
  // With a mouse, the first delete selects the variable and the next removes
  // it.
  {
    name: "a delete input with a mouse",
    inputMode: "pointer",
    content: [{ text: "Hello " }, chip, { text: ", welcome" }],
    cursorPosition: 17,
    deletes: ["Hello {playerName}, welcome", "Hello , welcome"],
    caret: 6,
    typed: "Hello X, welcome",
  },
  {
    name: "the Backspace key with a mouse at the line end",
    inputMode: "pointer",
    content: [{ text: "Hello " }, chip],
    source: "key",
    deletes: ["Hello {playerName}", "Hello ", "Hello"],
    caret: 5,
    typed: "HelloX",
  },
  {
    name: "the Backspace key with a mouse at the end of a new row",
    inputMode: "pointer",
    content: [{ text: "Hello\n" }, chip],
    source: "key",
    deletes: ["Hello\n{playerName}", "Hello\n"],
    caret: 6,
    typed: "Hello\nX",
  },
  // No browser places a caret between a soft line break and a variable, so the
  // letter lands behind the variable.
  {
    name: "a soft line break in front of a variable",
    inputMode: "pointer",
    content: [{ text: "Hello " }, chip, { text: ", welcome" }],
    cursorPosition: 6,
    source: "key",
    key: "Shift+Enter",
    deletes: ["Hello \n{playerName}, welcome"],
    typed: "Hello \n{playerName}X, welcome",
  },
  // Deleting the text beside a variable keeps the variable and the caret.
  ...["touch", "pointer"].flatMap((inputMode) =>
    [
      {
        name: "Backspace after a letter behind a variable",
        content: [{ text: "Hello " }, chip, { text: "a" }],
      },
      {
        name: "Backspace after a letter in front of more bold text",
        content: [
          { text: "Hello " },
          chip,
          { text: "a" },
          { text: "bold", textStyle: { fontWeight: "bold" } },
        ],
        cursorPosition: 18,
        after: "bold",
      },
      {
        name: "Backspace after a letter between two variables",
        content: [{ text: "Hello " }, chip, { text: "a" }, chip],
        cursorPosition: 18,
        after: "{playerName}",
      },
      {
        name: "Delete before the only letter behind a variable, then again",
        content: [{ text: "Hello " }, chip, { text: "a" }],
        cursorPosition: 17,
        key: "Delete",
        deletes: Array(3).fill("Hello {playerName}"),
      },
      ...["Backspace", "Delete", "ControlOrMeta+x"].map((key) => ({
        name: `${key} with the text behind a variable selected`,
        content: [{ text: "Hello " }, chip, { text: "abc" }],
        select: { startText: "abc", start: 0, endText: "abc", end: 3 },
        key,
      })),
    ].map(({ name, after = "", ...scenario }) => ({
      name: `${name} (${inputMode})`,
      inputMode,
      source: "key",
      deletes: [`Hello {playerName}${after}`],
      caret: 17,
      typed: `Hello {playerName}X${after}`,
      ...scenario,
    })),
  ),
  ...["touch", "pointer"].map((inputMode) => ({
    name: `Delete before the only letter in front of a variable (${inputMode})`,
    inputMode,
    content: [{ text: "a" }, chip],
    cursorPosition: 0,
    source: "key",
    key: "Delete",
    deletes: ["{playerName}"],
    caret: 0,
    typed: "X{playerName}",
  })),
];

const fixture = await createSceneEditorBrowserFixture();
try {
  for (const [name, engine] of Object.entries({ chromium, webkit })) {
    const browser = await engine.launch({ headless: true });
    try {
      for (const scenario of SCENARIOS) {
        if (scenario.engine && scenario.engine !== name) {
          continue;
        }
        const label = `${name}: ${scenario.name}`;
        const { page, errors } = await fixture.newPage(browser);
        await page.evaluate((scenario) => {
          document.documentElement.dataset.rvnInputMode =
            scenario.inputMode ?? "touch";
          window.owner.mentionTargets = [
            { id: "playerName", label: "Player Name" },
          ];
          window.owner.lines = [
            {
              id: "line-1",
              actions: { dialogue: { content: scenario.content } },
            },
          ];
          window.owner.enterTextMode({
            lineId: "line-1",
            cursorPosition: scenario.cursorPosition ?? -1,
          });
        }, scenario);
        await waitForEditor(page, 50);
        if (scenario.tapChip) {
          const point = await page.evaluate(() => {
            const rect = window.owner.refs.editor
              .querySelector("[data-rvn-reference-key]")
              .getBoundingClientRect();
            return {
              x: rect.left + rect.width / 2,
              y: rect.top + rect.height / 2,
            };
          });
          await page.mouse.click(point.x, point.y, { button: scenario.button });
          await waitForEditor(page, 50);
        }
        if (scenario.select) {
          await page.evaluate(({ startText, start, endText, end }) => {
            const editor = window.owner.refs.editor;
            const findText = (data) => {
              const walker = document.createTreeWalker(
                editor,
                NodeFilter.SHOW_TEXT,
              );
              for (
                let node = walker.nextNode();
                node;
                node = walker.nextNode()
              ) {
                if (node.data === data) return node;
              }
              throw new Error(`No text node ${data}`);
            };
            getSelection().setBaseAndExtent(
              findText(startText),
              start,
              findText(endText),
              end,
            );
          }, scenario.select);
          await waitForEditor(page, 50);
        }
        const text = () =>
          page.evaluate(() =>
            window.owner
              .getLinesSnapshot()[0]
              .actions.dialogue.content.map(
                (item) => item.text ?? `{${item.reference.resourceId}}`,
              )
              .join(""),
          );
        for (const [index, expected] of scenario.deletes.entries()) {
          if (scenario.source === "key") {
            await page.keyboard.press(scenario.key ?? "Backspace");
            await waitForEditor(page, 32);
            assert.equal(
              await text(),
              expected,
              `${label}: delete ${index + 1}`,
            );
            continue;
          }
          await page.evaluate((imeKey) => {
            const editor = window.owner.refs.editor;
            if (imeKey) {
              const keydown = new KeyboardEvent("keydown", {
                key: "Unidentified",
                bubbles: true,
                cancelable: true,
                composed: true,
              });
              Object.defineProperty(keydown, "keyCode", { value: 229 });
              editor.dispatchEvent(keydown);
              // Chromium on Android clears the selection before the input.
              getSelection().removeAllRanges();
            }
            editor.dispatchEvent(
              new InputEvent("beforeinput", {
                inputType: "deleteContentBackward",
                bubbles: true,
                cancelable: true,
                composed: true,
              }),
            );
          }, scenario.imeKey ?? false);
          await waitForEditor(page, 32);
          assert.equal(await text(), expected, `${label}: delete ${index + 1}`);
        }
        await waitForEditor(page, 50);
        const caret = scenario.caret;
        if (caret !== undefined) {
          assert.deepEqual(
            await page.evaluate(() =>
              window.owner.getNativeLineSelectionContext(),
            ),
            { lineId: "line-1", start: caret, end: caret },
            `${label}: caret`,
          );
        }
        await page.keyboard.type("X");
        await waitForEditor(page, 32);
        assert.equal(await text(), scenario.typed, `${label}: typing`);
        assert.deepEqual(errors, [], label);
        console.log(`${label}: passed`);
        await page.close();
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await fixture.close();
}
