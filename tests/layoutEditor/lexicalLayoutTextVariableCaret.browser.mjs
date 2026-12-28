// Typing, clicking and deleting around the variables of a layout's text. The
// browser has no place for the caret at the start or end of a row beside a
// variable, or between two variables: letters went to the start of the text, or
// were lost. In WebKit, Lexical can't see the selection in the dialog's shadow
// root, and lost edits in any text.
import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { waitForEditor } from "../support/sceneEditorBrowser.js";
import {
  createLayoutTextFixture,
  openLayoutTextPage,
  placeCaret,
} from "../support/layoutTextBrowser.js";

const AFTER_NAME = "LOAD Player Name".length;
// With this key, Backspace and Delete take a whole word.
const WORD = process.platform === "darwin" ? "Alt" : "Control";

// [name, text, steps, expected text]. An expected text can differ by browser: a
// first Backspace behind a variable highlights it in WebKit with a mouse, and
// typing then goes on behind it.
const CASES = [
  ["just opened", "LOAD {name}", ["type ab"], "LOAD {name}ab"],
  ["click behind it", "LOAD {name}", ["click end", "type ab"], "LOAD {name}ab"],
  [
    "click behind it on a second row",
    "LOAD\n{name}",
    ["click end", "type ab"],
    "LOAD\n{name}ab",
  ],
  [
    "click on it",
    "LOAD {name} now",
    ["click name", "type ab"],
    "LOAD {name}ab now",
  ],
  [
    "click in front of it",
    "LOAD\n{name}",
    ["click front", "type ab"],
    "LOAD\nab{name}",
  ],
  [
    "click behind it at a row's end",
    "LOAD {name}\nnext",
    ["click behind", "type ab"],
    "LOAD {name}ab\nnext",
  ],
  [
    "at a row's end",
    "LOAD {name}\nnext",
    [`caret ${AFTER_NAME}`, "type ab"],
    "LOAD {name}ab\nnext",
  ],
  // The first ArrowLeft highlights the variable, the second one leaves it.
  [
    "arrow keys to its front",
    "LOAD {name}",
    ["ArrowLeft", "ArrowLeft", "type ab"],
    "LOAD ab{name}",
  ],
  [
    "arrow keys to the start of the text",
    "{name}",
    ["ArrowLeft", "ArrowLeft", "type ab"],
    "ab{name}",
  ],
  [
    "arrow keys to the start of a row",
    "LOAD\n{name}",
    ["ArrowLeft", "ArrowLeft", "type ab"],
    "LOAD\nab{name}",
  ],
  [
    "arrow keys between two",
    "{name}{score}",
    ["ArrowLeft", "ArrowLeft", "type ab"],
    "{name}ab{score}",
  ],
  [
    "arrow keys to the row above, after Backspace",
    "LOAD\nh{name}",
    ["caret 6", "Backspace", "ArrowLeft", "type ab"],
    "LOADab\n{name}",
  ],
  [
    "arrow keys to the row below",
    "LOAD {name}\nnext",
    ["caret 5", "ArrowRight", "ArrowRight", "ArrowRight", "type ab"],
    "LOAD {name}\nabnext",
  ],
  // Left moves toward the end there.
  [
    "arrow keys behind it in right-to-left text",
    "مرحبا\n{name}",
    ["caret 6", "ArrowLeft", "type ab"],
    "مرحبا\n{name}ab",
  ],
  [
    "arrow keys to its front in right-to-left text",
    "مرحبا\n{name}",
    ["ArrowRight", "ArrowRight", "type ab"],
    "مرحبا\nab{name}",
  ],
  // Between two Latin words, Right moves toward the end. Chromium goes by the
  // direction of the text there too.
  [
    "arrow keys past it between Latin words in right-to-left text",
    "مرحبا ab {name} cd",
    ["caret 9", "ArrowRight", "ArrowRight", "ArrowRight", "type x"],
    { chromium: "مرحبا xab {name} cd", webkit: "مرحبا ab {name} xcd" },
  ],
  ["Enter behind it", "LOAD {name}", ["Enter", "type ab"], "LOAD {name}\nab"],
  [
    "Enter in front of it",
    "{name}",
    ["caret 0", "Enter", "type a"],
    "\na{name}",
  ],
  ["Enter in plain text", "LOAD", ["Enter", "type a", "Enter"], "LOAD\na\n"],
  [
    "Backspace behind it",
    "LOAD {name}",
    ["Backspace", "type a"],
    { chromium: "LOAD a", webkit: "LOAD {name}a", touch: "LOAD a" },
  ],
  [
    "Backspace twice behind it",
    "LOAD {name}",
    ["Backspace", "Backspace", "type a"],
    { chromium: "LOADa", webkit: "LOAD a", touch: "LOADa" },
  ],
  [
    "Backspace behind a letter",
    "LOAD {name}h",
    ["Backspace", "type a"],
    "LOAD {name}a",
  ],
  [
    "Backspace on a space behind it",
    "LOAD {name} ",
    ["Backspace", "type a"],
    "LOAD {name}a",
  ],
  [
    "Delete on a space in front of it",
    "LOAD {name}",
    ["caret 4", "Delete", "type a"],
    "LOADa{name}",
  ],
  [
    "delete it, then undo",
    "LOAD {name}",
    ["click name", "Backspace", "ControlOrMeta+z", "type a"],
    "LOAD {name}a",
  ],
  [
    "delete it, undo, delete it again",
    "LOAD {name} now",
    [
      "click name",
      "Backspace",
      "ControlOrMeta+z",
      "Backspace",
      "Backspace",
      "type a",
    ],
    { chromium: "LOADa now", webkit: "LOAD a now", touch: "LOADa now" },
  ],
  [
    "delete it behind it, then undo",
    "LOAD {name} now",
    [`caret ${AFTER_NAME}`, "Backspace", "ControlOrMeta+z", "type a"],
    "LOAD {name}a now",
  ],
  [
    "delete it to the end of the text, then undo",
    "LOAD {name}",
    ["caret 5", "Shift+End", "Backspace", "ControlOrMeta+z", "type a"],
    "LOAD {name}a",
  ],
  [
    "delete it with the keyboard's selection, then undo",
    "LOAD {name} now",
    [
      `caret ${AFTER_NAME}`,
      "Shift+ArrowLeft",
      "Backspace",
      "ControlOrMeta+z",
      "type a",
    ],
    "LOAD {name}a now",
  ],
  [
    "delete it with a letter, then undo",
    "LOAD {name} now",
    [
      `caret ${AFTER_NAME}`,
      "Shift+ArrowLeft",
      "Shift+ArrowLeft",
      "Backspace",
      "ControlOrMeta+z",
      "type a",
    ],
    "LOADa now",
  ],
  [
    "undo in plain text",
    "LOAD GAME",
    ["caret 5", "Backspace", "ControlOrMeta+z", "type a"],
    "LOAD aGAME",
  ],
  [
    "undo a letter behind it",
    "LOAD {name} now",
    [`caret ${AFTER_NAME}`, "type x", "ControlOrMeta+z", "type a"],
    "LOAD {name}a now",
  ],
  [
    "undo a row started behind it",
    "LOAD {name} now",
    [`caret ${AFTER_NAME}`, "Enter", "ControlOrMeta+z", "type a"],
    "LOAD {name}a now",
  ],
  [
    "undo a letter over the text behind it",
    "LOAD {name} now",
    [
      `caret ${AFTER_NAME + 1}`,
      "Shift+ArrowLeft",
      "type x",
      "ControlOrMeta+z",
      "type a",
    ],
    "LOAD {name}anow",
  ],
  [
    "undo a letter behind it, redo it",
    "LOAD {name} now",
    [
      `caret ${AFTER_NAME}`,
      "type x",
      "ControlOrMeta+z",
      "ControlOrMeta+Shift+z",
      "type a",
    ],
    "LOAD {name}xa now",
  ],
  [
    "delete it in front of typed text",
    "LOAD {name}",
    ["type ab", "click name", "Backspace", "ArrowRight", "type x"],
    "LOAD axb",
  ],
  [
    "Backspace at the start of its row",
    "LOAD\n{name}",
    ["caret 5", "Backspace", "type a"],
    "LOADa{name}",
  ],
  [
    "Backspace at the start of its row, after a click",
    "LOAD\n{name}",
    ["click front", "Backspace", "type a"],
    "LOADa{name}",
  ],
  [
    "Backspace at the start of its row, after ArrowRight",
    "LOAD\n{name}",
    ["caret 4", "ArrowRight", "Backspace", "type a"],
    "LOADa{name}",
  ],
  [
    "Backspace between the variables of two rows",
    "{name}\n{score}",
    ["caret 12", "Backspace"],
    "{name}{score}",
  ],
  [
    "Backspace back to the row above",
    "LOAD\n{name}",
    ["caret 5", "type ab", "Backspace", "Backspace", "Backspace", "type x"],
    "LOADx{name}",
  ],
  [
    "Backspace at the start of the row below it",
    "LOAD {name}\nnext",
    [`caret ${AFTER_NAME + 1}`, "Backspace", "type a"],
    "LOAD {name}anext",
  ],
  [
    "Delete at the end of its row",
    "LOAD {name}\nnext",
    [`caret ${AFTER_NAME}`, "Delete", "type a"],
    "LOAD {name}anext",
  ],
  [
    "Delete at the end of its row, after a click",
    "LOAD {name}\nnext",
    ["click behind", "Delete", "type a"],
    "LOAD {name}anext",
  ],
  [
    "Delete at the end of its row, after ArrowLeft",
    "LOAD {name}\nnext",
    [`caret ${AFTER_NAME + 1}`, "ArrowLeft", "Delete", "type a"],
    "LOAD {name}anext",
  ],
  [
    "Delete on a highlighted one at the end",
    "LOAD {name}",
    ["ArrowLeft", "Delete", "type a"],
    "LOAD a",
  ],
  [
    "Delete at the end of its row, after ArrowUp",
    "{name}\n{score}px",
    ["ArrowUp", "Delete", "type a"],
    "{name}a{score}px",
  ],
  [
    "Backspace on a selection with it",
    "LOAD {name}",
    ["Shift+ArrowLeft", "Shift+ArrowLeft", "Backspace", "type a"],
    "LOADa",
  ],
  [
    "type over it and typed text",
    "LOAD {name}",
    ["type xy", ...Array(3).fill("Shift+ArrowLeft"), "type a"],
    "LOAD a",
  ],
  [
    "type over a selected one, after a click at the caret",
    "LOAD {name}\nnext",
    [`caret ${AFTER_NAME}`, "click behind", "Shift+ArrowLeft", "type a"],
    "LOAD a\nnext",
  ],
  [
    "Backspace on two selected ones",
    "{name}{score}",
    ["Shift+ArrowLeft", "Shift+ArrowLeft", "Backspace", "type a"],
    "a",
  ],
  [
    "Backspace on two selected ones in two rows",
    "{name}\n{score}",
    [
      "caret 0",
      "Shift+ArrowRight",
      "Shift+ArrowRight",
      "Shift+ArrowRight",
      "Backspace",
      "type a",
    ],
    "a",
  ],
  [
    "Backspace on a smaller selection",
    "{name}{score}",
    [
      "Shift+ArrowLeft",
      "Shift+ArrowLeft",
      "Shift+ArrowRight",
      "Backspace",
      "type a",
    ],
    "{name}a",
  ],
  [
    "delete the word behind it, after selecting it and going back",
    "LOAD\n{name}",
    ["Shift+ArrowLeft", "Shift+ArrowRight", `${WORD}+Backspace`, "type a"],
    "LOAD\na",
  ],
  [
    "delete the next word at the end of its row, after selecting past it",
    "LOAD {name}\nnext",
    ["caret 5", "Shift+ArrowRight", "ArrowRight", `${WORD}+Delete`, "type a"],
    { chromium: "LOAD {name}anext", webkit: "LOAD {name}a" },
  ],
  // The browser then selects only the invisible character.
  [
    "Delete in front of it, after Shift+Home",
    "{name}\nnext",
    ["caret 0", "Shift+Home", "Delete", "type a"],
    { chromium: "a\nnext", webkit: "{name}a\nnext" },
  ],
  [
    "Backspace on a selection in front of pasted text",
    "LOAD {name}",
    [
      "paste one",
      `caret ${AFTER_NAME}`,
      "Shift+ArrowLeft",
      "Shift+ArrowLeft",
      "Backspace",
      "type a",
    ],
    "LOADaone",
  ],
  [
    "Backspace on a selection behind a clicked one",
    "LOAD {name}",
    ["paste one", "click name", "Shift+ArrowRight", "Backspace", "type a"],
    "LOAD {name}ane",
  ],
  [
    "Backspace on a selection in right-to-left text",
    "مرحبا{name}",
    ["Shift+ArrowRight", "Shift+ArrowRight", "Backspace", "type a"],
    "مرحبa",
  ],
  [
    "Backspace on all of the text",
    "LOAD {name}",
    ["ControlOrMeta+a", "Backspace", "type a"],
    "a",
  ],
  [
    "type over all of the text",
    "{name}\n{score}",
    ["ControlOrMeta+a", "type ab"],
    "ab",
  ],
  // A picked variable gets a space behind it.
  [
    "pick a variable in the middle",
    "LOAD GAME",
    ["caret 5", "type /", "Enter", "type ab"],
    "LOAD {name} abGAME",
  ],
  [
    "pick a variable behind another",
    "LOAD {name}",
    ["type /", "Enter", "type ab"],
    "LOAD {name}{name} ab",
  ],
  [
    "close the variable menu",
    "LOAD GAME",
    ["caret 5", "type /", "Escape", "type ab"],
    "LOAD /abGAME",
  ],
  // The menu has the focus, so the text doesn't get this Backspace.
  [
    "Backspace in the variable menu",
    "LOAD GAME",
    ["caret 5", "type /", "Backspace", "type ab"],
    "LOAD abGAME",
  ],
  [
    "Backspace in the variable menu, behind a variable",
    "LOAD\n{name}",
    ["type /", "Backspace", "type ab"],
    "LOAD\n{name}ab",
  ],
  [
    "Backspace after moving in the variable menu",
    "LOAD\n{name} now",
    [`caret ${AFTER_NAME + 1}`, "type /", "ArrowDown", "Backspace", "type ab"],
    "LOAD\n{name} abnow",
  ],
  [
    "undo a Backspace in the variable menu",
    "LOAD GAME",
    ["caret 5", "type /", "Backspace", "ControlOrMeta+z", "type a"],
    "LOAD /aGAME",
  ],
  // The clipboard steps use made-up events and leave the real clipboard alone.
  [
    "paste behind it",
    "LOAD {name}",
    ["paste one", "type a"],
    "LOAD {name}onea",
  ],
  [
    "undo a paste",
    "LOAD {name}",
    ["caret 4", "paste one", "ControlOrMeta+z", "type a"],
    "LOADa {name}",
  ],
  [
    "paste rows",
    "LOAD {name}",
    ["paste one\ntwo", "type a"],
    "LOAD {name}one\ntwoa",
  ],
  [
    "paste a line break first",
    "LOAD {name} now",
    [`caret ${AFTER_NAME}`, "paste \none", "type a"],
    "LOAD {name}\nonea now",
  ],
  [
    "paste a row above another",
    "one\ntwo",
    ["caret 3", "paste p\n", "type a"],
    "onep\na\ntwo",
  ],
  [
    "paste web paragraphs above another row",
    "one\ntwo",
    ["caret 3", "pasteHtml <p>p</p><p>q</p><p><br></p>", "type a"],
    "onep\nq\na\ntwo",
  ],
  [
    "paste web paragraphs with an empty row between",
    "one\ntwo",
    ["caret 3", "pasteHtml <p>p</p><br><p>q</p>", "type a"],
    "onep\n\nqa\ntwo",
  ],
  [
    "paste an empty web paragraph",
    "one\ntwo",
    ["caret 3", "pasteHtml <p><br></p>", "type a"],
    "one\na\ntwo",
  ],
  [
    "paste a web row that ends with a line break",
    "one\ntwo",
    ["caret 3", "pasteHtml p <b>q</b><br>", "type a"],
    "onep q\na\ntwo",
  ],
  [
    "paste a copied one in front of text",
    "{name}one two",
    ["caret 0", "Shift+ArrowRight", "keep", "caret 13", "pasteKept", "type a"],
    "{name}on{name}ae two",
  ],
  [
    "paste a copied one behind another, in front of text",
    "{name}one two",
    ["caret 0", "Shift+ArrowRight", "keep", "caret 11", "pasteKept", "type a"],
    "{name}{name}aone two",
  ],
  [
    "undo a paste of a copied one",
    "{name}one two",
    [
      "caret 0",
      "Shift+ArrowRight",
      "keep",
      "caret 11",
      "pasteKept",
      "ControlOrMeta+z",
      "type a",
    ],
    "{name}aone two",
  ],
  // A paste from the context menu has no key that ends the highlight.
  [
    "paste behind a highlighted one",
    "LOAD {name}",
    ["ArrowLeft", "paste one", "Backspace", "type a"],
    "LOAD {name}ona",
  ],
  [
    "copy all of the text",
    "LOAD {name}",
    ["ControlOrMeta+a", "copy LOAD Player Name", "type a"],
    "a",
  ],
  // The end that moves stays the same.
  [
    "copy a selection made to the left, then make it longer",
    "one two three",
    [
      "caret 7",
      "Shift+ArrowLeft",
      "Shift+ArrowLeft",
      "copy wo",
      "Shift+ArrowLeft",
      "type a",
    ],
    "one a three",
  ],
  [
    "undo over a selection made to the left, then make it longer",
    "one two three",
    [
      "caret 7",
      "Shift+ArrowLeft",
      "Shift+ArrowLeft",
      "type x",
      "ControlOrMeta+z",
      "Shift+ArrowLeft",
      "type a",
    ],
    "one a three",
  ],
  [
    "undo the only letter, deleted while selected",
    "x",
    ["Shift+ArrowLeft", "Backspace", "ControlOrMeta+z", "type a"],
    "a",
  ],
  [
    "Backspace at its row's start in front of pasted text",
    "LOAD\n{name}",
    ["caret 5", "paste one", "caret 5", "Backspace", "type a"],
    "LOADaone{name}",
  ],
  [
    "copy with nothing selected",
    "LOAD {name}",
    ["click name", "copy", "type a"],
    "LOAD {name}a",
  ],
  [
    "copy after Shift+Home in front of it",
    "{name}",
    ["caret 0", "Shift+Home", "copy", "type a"],
    "a{name}",
  ],
  [
    "cut with nothing selected",
    "LOAD {name} now",
    ["click name", "cut", "type a"],
    "LOAD {name}a now",
  ],
  [
    "undo a cut",
    "LOAD {name}",
    ["caret 0", "Shift+ArrowRight", "cut L", "ControlOrMeta+z", "type a"],
    "aOAD {name}",
  ],
  [
    "cut all of the text",
    "LOAD {name}",
    ["ControlOrMeta+a", "cut LOAD Player Name", "type a"],
    "a",
  ],
  ["drag a word", "one two {name}", ["drag 0 4 to end"], "one two {name}"],
];

// Where the text ends on the page, both sides of its first variable, and where
// some letters of its first part are.
const getPlaces = (page, offsets) =>
  page.evaluate((offsets) => {
    const { editor } = window.owner.refs;
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    const getBox = (node, start, end) => {
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, end);
      return range.getBoundingClientRect();
    };
    const getSide = ({ top, height }, x) => ({ x, y: top + height / 2 });
    const boxes = [];
    let letters;
    while (walker.nextNode()) {
      const node = walker.currentNode;
      letters ??= node;
      const chip = node.parentElement.closest(".mention-chip");
      const box = chip
        ? chip.getBoundingClientRect()
        : getBox(node, 0, node.length);
      boxes.push(...(box.width > 0 ? [box] : []));
    }
    const last = boxes.at(-1);
    const name = editor.querySelector(".mention-chip")?.getBoundingClientRect();
    return {
      end: getSide(last, last.right + 3),
      front: name && getSide(name, name.left - 3),
      behind: name && getSide(name, name.right + 3),
      offsets: offsets.map((offset) => {
        const box = getBox(letters, offset, offset + 1);
        return getSide(box, box.left);
      }),
    };
  }, offsets);

const dragSelectedText = async (page, start, end) => {
  const places = await getPlaces(page, [start, end]);
  const [from, to] = places.offsets;
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
  // A second press this soon would be a double click.
  await page.waitForTimeout(600);
  const x = (from.x + to.x) / 2;
  await page.mouse.move(x, from.y);
  await page.mouse.down();
  await page.waitForTimeout(250);
  await page.mouse.move(x + 8, from.y + 3, { steps: 4 });
  await page.mouse.move(places.end.x, places.end.y, { steps: 8 });
  await page.waitForTimeout(80);
  await page.mouse.up();
  await page.waitForTimeout(150);
};

const sendClipboardEvent = (page, type, text, dataType = "text/plain") =>
  page.evaluate(
    ({ type, text, dataType }) => {
      const clipboardData = new DataTransfer();
      if (text) {
        clipboardData.setData(dataType, text);
      }
      window.owner.refs.editor.dispatchEvent(
        new ClipboardEvent(type, {
          clipboardData,
          bubbles: true,
          cancelable: true,
          composed: true,
        }),
      );
      return {
        copied: clipboardData.types.map((type) => clipboardData.getData(type)),
        isCaret: window.owner.getNativeSelectionTextRange()?.collapsed,
      };
    },
    { type, text, dataType },
  );

const runStep = async (page, step, label) => {
  const [, verb, argument] = /^(\S+) ?([^]*)$/.exec(step);
  if (verb === "type") {
    for (const key of argument) {
      await page.keyboard.press(key);
      await waitForEditor(page, 10);
    }
    if (argument === "/") {
      // The menu takes the focus a moment after it opens.
      await page.waitForFunction(() => {
        const { mentionMenu } = window.owner.refs;
        return mentionMenu.shadowRoot.activeElement?.id.startsWith("option");
      });
    }
  } else if (verb === "caret") {
    await placeCaret(page, Number(argument));
  } else if (step === "click name") {
    await page.locator(".mention-chip").first().click();
  } else if (verb === "click") {
    const { [argument]: place } = await getPlaces(page, []);
    await page.mouse.click(place.x, place.y);
  } else if (verb === "drag") {
    const [start, end] = argument.split(" ").map(Number);
    await dragSelectedText(page, start, end);
  } else if (verb === "paste") {
    await sendClipboardEvent(page, verb, argument);
  } else if (verb === "pasteHtml") {
    await sendClipboardEvent(page, "paste", argument, "text/html");
  } else if (verb === "keep" || verb === "pasteKept") {
    // Copies the variable itself, with every type of the clipboard.
    await page.evaluate((isCopy) => {
      if (isCopy) {
        window.keptClipboard = new DataTransfer();
      }
      window.owner.refs.editor.dispatchEvent(
        new ClipboardEvent(isCopy ? "copy" : "paste", {
          clipboardData: window.keptClipboard,
          bubbles: true,
          cancelable: true,
          composed: true,
        }),
      );
    }, verb === "keep");
  } else if (verb === "copy" || verb === "cut") {
    // With nothing selected, the clipboard must keep what it has. The browser
    // copies what is still selected after this event.
    const { copied, isCaret } = await sendClipboardEvent(page, verb);
    assert.equal(copied[0], argument || undefined, `${label}: ${verb}`);
    assert.ok(!copied.join().includes("\u200b"), `${label}: ${verb}`);
    assert.ok(argument || isCaret, `${label}: ${verb} by the browser`);
  } else {
    await page.keyboard.press(step);
  }
  await waitForEditor(page, 40);
};

const runCases = async ([name, engine], inputMode, fixture) => {
  const browser = await engine.launch({ headless: true });
  try {
    const { page, loadText, expectText } = await openLayoutTextPage(
      fixture,
      browser,
      { inputMode },
    );
    for (const [caseName, text, steps, expected] of CASES) {
      const label = `${name} ${inputMode}: ${caseName}`;
      await loadText(text);
      for (const step of steps) {
        await runStep(page, step, label);
      }
      await expectText(
        expected[inputMode] ?? expected[name] ?? expected,
        label,
      );
    }
    console.log(`${name} ${inputMode}: ${CASES.length} cases passed`);
  } finally {
    await browser.close();
  }
};

const fixture = await createLayoutTextFixture();
try {
  await Promise.all(
    Object.entries({ chromium, webkit }).flatMap((engine) =>
      ["pointer", "touch"].map((mode) => runCases(engine, mode, fixture)),
    ),
  );
} finally {
  await fixture.close();
}
