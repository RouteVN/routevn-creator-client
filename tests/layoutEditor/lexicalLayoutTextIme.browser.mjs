// Keyboards that compose or rewrite text, around the variables of a layout's
// text. Android's goes through Chromium's own input path. WebKit has none for
// tests, so its events and its own changes to the page are imitated, in the
// order recorded from a Mac input method and from the iPad keyboard.
import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import {
  expectAndroidDelete,
  waitForEditor,
} from "../support/sceneEditorBrowser.js";
import {
  createLayoutTextFixture,
  openLayoutTextPage,
  placeCaret,
} from "../support/layoutTextBrowser.js";

const ANDROID_USER_AGENT =
  "Mozilla/5.0 (Linux; Android 16; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36";
const PROCESS_KEY = { windowsVirtualKeyCode: 229, key: "Unidentified" };
const AFTER_NAME = "LOAD Player Name".length;

const compose = (...texts) => ({ verb: "compose", texts });
// The input method selects the part that it converts next.
const composePart = (part, rest) => ({
  verb: "compose",
  texts: [part + rest],
  partLength: part.length,
});
const commit = (text) => ({ verb: "commit", text });
const correct = (word, correctedWord) => ({
  verb: "correct",
  word,
  correctedWord,
});
const caret = (offset) => ({ verb: "caret", offset });
const key = (name, ...edits) => ({ verb: "key", name, edits });
const UNDO = key("ControlOrMeta+z");
// A key that the input method takes, for example to choose what it converts.
const takenKey = (name) => ({ verb: "takenKey", name });
const SELECT_ALL = { verb: "selectAll" };
const TAP_NAME = { verb: "tapName" };
const UNSEEN_LETTER = { verb: "unseenLetter" };
const DELETE = { verb: "delete" };
const DELETE_WITHOUT_CARET = { verb: "deleteWithoutCaret" };
const RETURN = { verb: "return" };
// SwiftKey's Return at the end of the text. It takes the invisible character in
// front of the caret for a space and deletes it before it sends the key.
// `next` comes right after the delete.
const deleteSurroundingText = (next, isNewWebView) => ({
  verb: "deleteSurroundingText",
  next,
  isNewWebView,
});
const DELETE_AND_RETURN = deleteSurroundingText({ key: "Enter", keyCode: 13 });
const DELETE_SURROUNDING_TEXT = deleteSurroundingText();
const PAUSE = { verb: "pause" };
// The keyboard reads the row and goes on with the word in front of the caret.
const continueWord = (letters) => ({ verb: "continueWord", letters });

// [name, text, steps, expected text]
const ANDROID_CASES = [
  [
    "composed words behind a variable",
    "LOAD {name}",
    [compose("h", "he"), commit("he"), commit(" "), compose("y"), commit("yo")],
    "LOAD {name}he yo",
  ],
  [
    "a composed word at the start of a variable's row",
    "LOAD\n{name}",
    [caret(5), compose("h", "he"), commit("he"), commit(" ")],
    "LOAD\nhe {name}",
  ],
  [
    "a composed word between two variables",
    "{name}{score}",
    [caret("Player Name".length), compose("h", "he"), commit("he")],
    "{name}he{score}",
  ],
  [
    "a composed word over all of the text",
    "{name}\n{score}",
    [SELECT_ALL, compose("h", "he"), commit("he")],
    "he",
  ],
  [
    "a word corrected behind a variable",
    "LOAD {name}",
    [correct("help", "Help"), commit(" ")],
    "LOAD {name}Help ",
  ],
  [
    "a letter deleted behind a variable, a word corrected",
    "LOAD {name}h",
    [DELETE, correct("help", "Help"), commit(" ")],
    "LOAD {name}Help ",
  ],
  [
    "a letter deleted in front of a variable, a word corrected",
    "h{name}",
    [caret(1), DELETE, correct("help", "Help"), commit(" ")],
    "Help {name}",
  ],
  [
    "a row's only letter deleted, a word corrected",
    "LOAD\nh",
    [DELETE, correct("help", "Help"), commit(" ")],
    "LOAD\nHelp ",
  ],
  [
    "a variable and a space deleted",
    "LOAD {name}",
    [DELETE, DELETE, commit("x")],
    "LOADx",
  ],
  // Android can clear the page's selection before it deletes a variable.
  [
    "a variable deleted by an input without a caret",
    "LOAD {name}",
    [DELETE_WITHOUT_CARET],
    "LOAD ",
  ],
  [
    "a row joined with the one above",
    "LOAD\n{name}",
    [caret(5), DELETE, commit("x")],
    "LOADx{name}",
  ],
  ["all of the text deleted", "LOAD {name}", [SELECT_ALL, DELETE], ""],
  // Chromium takes one Undo for each step that comes a moment after the last.
  [
    "a composed word taken back by Undo",
    "LOAD {name} now",
    [caret(AFTER_NAME), compose("he"), commit("he"), UNDO, commit("x")],
    "LOAD {name}x now",
  ],
  [
    "a composed word after a tap on the variable",
    "LOAD {name} now",
    [TAP_NAME, compose("h", "he"), commit("he"), DELETE],
    "LOAD {name}h now",
  ],
  [
    "Return behind a variable",
    "LOAD {name}",
    [RETURN, compose("h"), commit("hi")],
    "LOAD {name}\nhi",
  ],
  [
    "Return behind a variable, after a deleted invisible character",
    "LOAD {name}",
    [DELETE_AND_RETURN, compose("h"), commit("hi")],
    "LOAD {name}\nhi",
  ],
  [
    "Return behind a row's only variable, after a deleted invisible character",
    "LOAD\n{name}",
    [DELETE_AND_RETURN, commit("h"), commit("i")],
    "LOAD\n{name}\nhi",
  ],
  [
    "Backspace behind a variable, then Return",
    "LOAD {name}",
    [DELETE_SURROUNDING_TEXT, PAUSE, key("Enter"), compose("h"), commit("hi")],
    "LOAD \nhi",
  ],
  [
    "Undo after Return behind a variable",
    "LOAD {name}",
    [DELETE_AND_RETURN, UNDO, commit("x")],
    "LOAD {name}x",
  ],
  [
    "Undo of Return behind a variable, then of the edit before it",
    "LOAD {name}",
    [
      caret(4),
      commit("x"),
      caret(AFTER_NAME + 1),
      DELETE_AND_RETURN,
      UNDO,
      UNDO,
    ],
    "LOAD {name}",
  ],
  [
    "Undo after the caret went behind a variable",
    "LOAD {name} and more",
    [caret(4), commit("x"), caret(AFTER_NAME + 1), PAUSE, UNDO],
    "LOAD {name} and more",
  ],
  // SwiftKey also deletes a space in front of a punctuation mark.
  ...[".", "?!", "。"].flatMap((text) =>
    ["", " and more"].map((rest) => [
      `"${text}" behind a variable${rest ? " in front of text" : ""}, after a deleted invisible character`,
      `LOAD {name}${rest}`,
      [
        caret(AFTER_NAME),
        deleteSurroundingText({ text }),
        PAUSE,
        commit(" ok"),
      ],
      `LOAD {name}${text} ok${rest}`,
    ]),
  ),
  // The place of the deleted character can be in another variable by then.
  ...[" {name}", " and more and more"].flatMap((rest) =>
    [false, true].flatMap((isNewWebView) => {
      const end = `${rest}${isNewWebView ? ", new WebView" : ""}`;
      return [
        [
          `"." behind a variable in front of${end}`,
          `LOAD {name}${rest}`,
          [
            caret(AFTER_NAME),
            deleteSurroundingText({ text: "." }, isNewWebView),
            commit("x"),
          ],
          `LOAD {name}.x${rest}`,
        ],
        [
          `a variable deleted in front of${end}`,
          `LOAD {name}${rest}`,
          [
            caret(AFTER_NAME),
            deleteSurroundingText(undefined, isNewWebView),
            commit("x"),
          ],
          `LOAD x${rest}`,
        ],
      ];
    }),
  ),
  [
    "new text from the page after a deleted invisible character",
    "LOAD {name}",
    [
      deleteSurroundingText([
        { set: { content: [{ text: "NEW" }] } },
        { key: "Enter", keyCode: 13 },
      ]),
    ],
    "NEW\n",
  ],
  [
    "one of two variables deleted, then the other one",
    "{name}{name}",
    [DELETE_SURROUNDING_TEXT, DELETE_SURROUNDING_TEXT, commit("x")],
    "x",
  ],
  // For the keyboard, a variable is the name on its chip.
  [
    "a letter deleted behind a variable, then the word there continued",
    "LOAD {name}c",
    [DELETE_SURROUNDING_TEXT, continueWord("world")],
    "LOAD {name}world ",
  ],
  [
    "a letter deleted between a variable and text, then the word continued",
    "LOAD {name}c and more",
    [caret(AFTER_NAME + 1), DELETE_SURROUNDING_TEXT, continueWord("world")],
    "LOAD {name}world  and more",
  ],
  [
    "a letter between a variable and text deleted, then the variable",
    "LOAD {name}c and more",
    [
      caret(AFTER_NAME + 1),
      DELETE_SURROUNDING_TEXT,
      DELETE_SURROUNDING_TEXT,
      commit("x"),
    ],
    "LOAD x and more",
  ],
  [
    "the word right behind a variable continued",
    "LOAD {name} and more",
    [caret(AFTER_NAME), continueWord("world")],
    "LOAD {name}world  and more",
  ],
  [
    "Return in front of another row",
    "{name}\nnext",
    [caret("Player Name".length), RETURN, compose("h"), commit("hi")],
    "{name}\nhi\nnext",
  ],
];

const KANA = [compose("k", "か", "かな", "仮名"), commit("仮名")];
const PINYIN = [compose("n", "ni"), commit("你")];
const ACCENT = [compose("´"), commit("é")];
const SHORTENED = [
  compose("わたしは", "私は"),
  composePart("わたし", "は"),
  takenKey("Shift+ArrowLeft"),
  composePart("私", "は"),
  commit("私は"),
];
const MAC_CASES = [
  [
    "behind a variable",
    "LOAD {name}",
    [...KANA, ...PINYIN, key("a")],
    "LOAD {name}仮名你a",
  ],
  [
    "at the start of a variable's row",
    "LOAD\n{name}",
    [caret(5), ...KANA, ...PINYIN, key("a")],
    "LOAD\n仮名你a{name}",
  ],
  [
    "between two variables",
    "{name}{score}",
    [caret("Player Name".length), ...KANA, key("a")],
    "{name}仮名a{score}",
  ],
  ["in plain text", "LOAD", [...KANA, ...PINYIN, key("a")], "LOAD仮名你a"],
  ["in an empty text", "", [...KANA, ...PINYIN, key("a")], "仮名你a"],
  ["in an empty row", "LOAD\n", [...KANA, key("a")], "LOAD\n仮名a"],
  [
    "accents by a dead key",
    "LOAD {name}",
    [...ACCENT, key("a"), ...ACCENT, key("b")],
    "LOAD {name}éaéb",
  ],
  [
    "over all of the text",
    "{name}\n{score}",
    [SELECT_ALL, ...PINYIN, key("a")],
    "你a",
  ],
  ["over a plain text", "LOAD", [SELECT_ALL, ...PINYIN, key("a")], "你a"],
  [
    "in one row, then a variable deleted in the next",
    "LOAD\n{name}",
    [
      caret(4),
      ...KANA,
      caret("LOAD仮名\nPlayer Name".length),
      key("ArrowLeft"),
      key("Backspace"),
    ],
    "LOAD仮名\n",
  ],
  [
    "after a click on the variable",
    "LOAD {name} now",
    [TAP_NAME, ...PINYIN, ...ACCENT, key("a")],
    "LOAD {name}你éa now",
  ],
  [
    "a phrase shortened behind a variable",
    "LOAD {name}",
    [...SHORTENED, key("a")],
    "LOAD {name}私はa",
  ],
  [
    "a phrase shortened in an empty text",
    "",
    [...SHORTENED, key("a")],
    "私はa",
  ],
  [
    "an arrow key in right-to-left text",
    "שלום ",
    [
      compose("n", "ni"),
      takenKey("ArrowLeft"),
      compose("nii"),
      commit("你"),
      key("a"),
    ],
    "שלום 你a",
  ],
  [
    "taken back with Backspace",
    "a",
    [compose("n"), commit(""), takenKey("Backspace"), key("b")],
    "ab",
  ],
  [
    "taken back with Backspace behind a variable",
    "LOAD {name}",
    [
      compose("n"),
      commit(""),
      takenKey("Backspace"),
      takenKey("Backspace"),
      key("b"),
    ],
    "LOAD {name}b",
  ],
  [
    "a letter that Lexical has not seen, then a key",
    "LOAD {name}",
    [...KANA, UNSEEN_LETTER, key("a")],
    "LOAD {name}仮名na",
  ],
  [
    "given up in an empty row",
    "LOAD\n",
    [compose("n", "ni"), commit(""), key("a")],
    "LOAD\na",
  ],
  [
    "given up before its first letter",
    "LOAD GAME",
    [caret(5), compose(""), commit(""), key("a"), key("b")],
    "LOAD abGAME",
  ],
  [
    "taken back by one Undo",
    "LOAD GAME",
    [caret(5), ...PINYIN, UNDO, key("a")],
    "LOAD aGAME",
  ],
  [
    "taken back by one Undo in an empty row",
    "LOAD\n",
    [...KANA, UNDO, key("a")],
    "LOAD\na",
  ],
  // ArrowLeft ends the selection, which comes back too.
  [
    "over a text, taken back by one Undo",
    "LOAD",
    [
      key("Shift+ArrowLeft"),
      key("Shift+ArrowLeft"),
      ...PINYIN,
      UNDO,
      key("ArrowLeft"),
      key("a"),
    ],
    "LOaAD",
  ],
  [
    "a second word taken back by one Undo",
    "LOAD {name} now",
    [caret(AFTER_NAME), ...KANA, ...PINYIN, UNDO, key("a")],
    "LOAD {name}仮名a now",
  ],
];

const insert = (data) => ({ inputType: "insertText", data });
const replace = (data, replaces) => ({
  inputType: "insertReplacementText",
  data,
  replaces,
});
const REMOVE = { inputType: "deleteContentBackward", replaces: 1 };
const PARAGRAPH = { inputType: "insertParagraph" };
const letters = (text) =>
  [...text].map((letter) => key(letter, insert(letter)));
const VIETNAMESE = [
  ...letters("Chu"),
  key("s", REMOVE, insert("ú")),
  ...letters("n"),
];
const AUTOCORRECTED = [
  ...letters("teh"),
  key(" ", replace("the", 3), insert(" ")),
  ...letters("x"),
];
const IPAD_CASES = [
  [
    "Vietnamese behind a variable",
    "LOAD {name}",
    VIETNAMESE,
    "LOAD {name}Chún",
  ],
  [
    "Vietnamese at the start of a variable's row",
    "LOAD\n{name}",
    [caret(5), ...VIETNAMESE],
    "LOAD\nChún{name}",
  ],
  ["Vietnamese in an empty text", "", VIETNAMESE, "Chún"],
  ["Vietnamese in an empty row", "LOAD\n", VIETNAMESE, "LOAD\nChún"],
  [
    "autocorrect behind a variable",
    "LOAD {name}",
    AUTOCORRECTED,
    "LOAD {name}the x",
  ],
  [
    "Backspace behind a variable",
    "LOAD {name}",
    [key("Backspace", REMOVE), ...letters("x")],
    "LOAD x",
  ],
  [
    "Return behind a variable",
    "LOAD {name}",
    [key("Enter", PARAGRAPH), ...letters("hi")],
    "LOAD {name}\nhi",
  ],
  [
    "a dictated phrase",
    "LOAD {name}\nnext",
    [caret(AFTER_NAME), key("", insert("hello there")), ...letters("x")],
    "LOAD {name}hello therex\nnext",
  ],
  // It has no key that ends the highlight, so Backspace must not delete the
  // variable instead.
  [
    "a dictated phrase after a tap on the variable",
    "LOAD {name}",
    [TAP_NAME, key("", insert("hello")), key("Backspace", REMOVE)],
    "LOAD {name}hell",
  ],
];

const runSharedStep = async (page, step) => {
  if (step.verb === "caret") {
    await placeCaret(page, step.offset);
  } else if (step.verb === "tapName") {
    await page.locator(".mention-chip").first().click();
    await waitForEditor(page, 40);
  } else {
    assert.equal(step.verb, "selectAll");
    await page.keyboard.press("ControlOrMeta+a");
    await waitForEditor(page, 40);
  }
};

const createAndroidKeyboard = async (page) => {
  const cdp = await page.context().newCDPSession(page);
  // The keyboard counts every character in front of the caret, also invisible
  // ones and line breaks.
  const readCaret = () =>
    page.evaluate(() => {
      const { editor } = window.owner.refs;
      const { endContainer, endOffset } = editor
        .getRootNode()
        .getSelection()
        .getRangeAt(0);
      const range = document.createRange();
      range.setStart(editor, 0);
      range.setEnd(endContainer, endOffset);
      const breaks = [...editor.querySelectorAll("br")];
      return (
        range.toString().length +
        breaks.filter((element) => range.intersectsNode(element)).length
      );
    });
  let reportedCaret = await readCaret();
  let knownCaret = reportedCaret;
  let composedText = "";
  // Android tells the keyboard about the caret only when its place changes.
  // Otherwise the keyboard goes on from where it expects the caret.
  const settle = async (expectedCaret) => {
    await waitForEditor(page, 40);
    const caret = await readCaret();
    knownCaret = caret === reportedCaret ? expectedCaret : caret;
    reportedCaret = caret;
  };
  const withProcessKey = async (action) => {
    await cdp.send("Input.dispatchKeyEvent", {
      type: "rawKeyDown",
      ...PROCESS_KEY,
    });
    await action();
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...PROCESS_KEY });
  };
  const writeComposition = (text, region = {}) =>
    withProcessKey(() =>
      cdp.send("Input.imeSetComposition", {
        text,
        selectionStart: text.length,
        selectionEnd: text.length,
        ...region,
      }),
    );
  const insertText = async (text) => {
    await cdp.send("Input.insertText", { text });
    await settle(knownCaret + text.length - composedText.length);
    composedText = "";
  };
  // The browser deletes unless the page cancels the input.
  const sendInput = (inputType, { hasCaret = true } = {}) =>
    withProcessKey(() =>
      page.evaluate(
        ({ inputType, hasCaret }) => {
          const { editor } = window.owner.refs;
          const selection = editor.getRootNode().getSelection();
          if (!hasCaret) {
            selection.removeAllRanges();
            editor.dispatchEvent(
              new InputEvent("beforeinput", {
                inputType,
                bubbles: true,
                cancelable: true,
                composed: true,
              }),
            );
            return;
          }
          const caret = selection.getRangeAt(0).cloneRange();
          const isDelete = inputType === "deleteContentBackward";
          if (isDelete && caret.collapsed) {
            selection.modify("extend", "backward", "character");
          }
          const targetRange = new StaticRange(selection.getRangeAt(0));
          selection.removeAllRanges();
          selection.addRange(caret);
          const event = new InputEvent("beforeinput", {
            inputType,
            bubbles: true,
            cancelable: true,
            composed: true,
          });
          event.getTargetRanges = () => [targetRange];
          // Lexical cancels this input and still expects the browser to delete.
          let isLeftToBrowser = false;
          const noteInput = () => {
            isLeftToBrowser = isDelete;
          };
          editor.addEventListener("beforeinput", noteInput);
          editor.dispatchEvent(event);
          editor.removeEventListener("beforeinput", noteInput);
          if (isLeftToBrowser) {
            document.execCommand("delete");
          }
        },
        { inputType, hasCaret },
      ),
    );

  return async (step) => {
    if (step.verb === "compose") {
      for (const text of step.texts) {
        await writeComposition(text);
        await settle(knownCaret + text.length - composedText.length);
        composedText = text;
      }
    } else if (step.verb === "commit") {
      await insertText(step.text);
    } else if (step.verb === "key") {
      await page.keyboard.press(step.name);
      await settle(knownCaret);
    } else if (step.verb === "correct") {
      // It counts from the caret it saw before the word's first letter.
      const start = knownCaret;
      for (const letter of step.word) {
        await insertText(letter);
      }
      await writeComposition(step.correctedWord, {
        replacementStart: start,
        replacementEnd: start + step.word.length,
      });
      composedText = step.correctedWord;
      await insertText(step.correctedWord);
    } else if (step.verb === "delete") {
      await sendInput("deleteContentBackward");
      await settle(knownCaret - 1);
    } else if (step.verb === "deleteWithoutCaret") {
      await sendInput("deleteContentBackward", { hasCaret: false });
      await waitForEditor(page, 40);
    } else if (step.verb === "return") {
      await sendInput("insertParagraph");
      await settle(knownCaret + 1);
    } else if (step.verb === "pause") {
      await waitForEditor(page, 110);
    } else if (step.verb === "deleteSurroundingText") {
      const target = reportedCaret - 1;
      await expectAndroidDelete(page, {
        offset: target,
        next: step.next,
        isNewWebView: step.isNewWebView,
      });
      await writeComposition("", {
        replacementStart: target,
        replacementEnd: reportedCaret,
      });
      await settle(target);
      assert.equal(await page.evaluate(() => window.isCaretLost), false);
    } else if (step.verb === "continueWord") {
      const { word, isEditable } = await page.evaluate(() => {
        const { editor } = window.owner.refs;
        const caretRange = editor.getRootNode().getSelection().getRangeAt(0);
        const range = document.createRange();
        range.setStart(editor, 0);
        range.setEnd(caretRange.endContainer, caretRange.endOffset);
        const word = range.toString().match(/\p{L}*$/u)[0];
        return {
          word,
          isEditable:
            caretRange.endContainer.nodeType === Node.TEXT_NODE &&
            caretRange.endOffset >= word.length,
        };
      });
      // Android ignores a region that starts in a variable, and the whole word
      // goes to the caret.
      let region =
        word && isEditable
          ? {
              replacementStart: reportedCaret - word.length,
              replacementEnd: reportedCaret,
            }
          : {};
      for (let length = 1; length <= step.letters.length; length += 1) {
        await writeComposition(word + step.letters.slice(0, length), region);
        region = {};
      }
      await insertText(word + step.letters);
      await insertText(" ");
    } else {
      await runSharedStep(page, step);
      reportedCaret = await readCaret();
      knownCaret = reportedCaret;
    }
  };
};

// Runs in the page.
const installWebKitInput = () => {
  const { editor } = window.owner.refs;
  const root = editor.getRootNode();
  const shadowRoots = [root, root.host.getRootNode()];
  const getSelectedRange = () =>
    getSelection().getComposedRanges({ shadowRoots })[0];
  const send = (event, properties = {}) => {
    for (const [name, value] of Object.entries(properties)) {
      Object.defineProperty(event, name, { value });
    }
    return editor.dispatchEvent(event);
  };
  const options = { bubbles: true, composed: true };
  const createInput = (type, init) =>
    new InputEvent(type, { ...options, ...init });
  const createTarget = (replaces = 0) => {
    const { startContainer, startOffset } = getSelectedRange();
    return new StaticRange({
      startContainer,
      startOffset: Math.max(0, startOffset - replaces),
      endContainer: startContainer,
      endOffset: startOffset,
    });
  };

  let composition;
  window.sendKey = (name, isTaken = false) => {
    const key = name.replace("Shift+", "");
    const keyCode = { Backspace: 8, Enter: 13 }[key] ?? 65;
    return send(
      new KeyboardEvent("keydown", {
        ...options,
        key,
        shiftKey: key !== name,
        isComposing: Boolean(composition),
        cancelable: true,
      }),
      { keyCode: isTaken ? 229 : keyCode, timeStamp: 0 },
    );
  };
  // Returns whether the page left the edit to the browser.
  window.sendInput = ({ inputType, data = null, replaces }) => {
    const target = createTarget(replaces);
    const isReplacement = inputType === "insertReplacementText";
    const dataTransfer = new DataTransfer();
    dataTransfer.setData("text/plain", data ?? "");
    return send(
      createInput("beforeinput", {
        inputType,
        data: isReplacement ? null : data,
        cancelable: true,
      }),
      {
        getTargetRanges: () => [target],
        ...(isReplacement ? { dataTransfer } : {}),
      },
    );
  };

  // The browser writes composed text into the page itself, at the caret, and
  // then into the same text for as long as that is in the page. A composition
  // ends early when the page sets or moves its selection.
  for (const name of ["setBaseAndExtent", "modify"]) {
    const change = Selection.prototype[name];
    Selection.prototype[name] = function (...values) {
      composition = undefined;
      return change.apply(this, values);
    };
  }
  const findPlace = () => {
    const { startContainer, startOffset } = getSelectedRange();
    if (startContainer.nodeType === Node.TEXT_NODE) {
      return { node: startContainer, start: startOffset, length: 0 };
    }
    const node = document.createTextNode("");
    startContainer.insertBefore(node, startContainer.childNodes[startOffset]);
    return { node, start: 0, length: 0 };
  };
  // What watches the page for changes runs between two events.
  const runObservers = () => Promise.resolve();
  const write = async (text, inputType, partLength = 0) => {
    const init = { inputType, data: text || null, isComposing: true };
    send(createInput("beforeinput", init));
    if (!composition?.node.isConnected) {
      composition = findPlace();
    }
    const { node, start, length } = composition;
    node.replaceData(start, length, text);
    composition.length = text.length;
    getSelection().collapse(node, start + (partLength ? 0 : text.length));
    getSelection().extend(node, start + (partLength || text.length));
    await runObservers();
    send(createInput("input", init));
  };
  window.composeText = async (text, partLength) => {
    if (!composition) {
      send(new CompositionEvent("compositionstart", { ...options, data: "" }));
      await runObservers();
      composition = findPlace();
    }
    send(new CompositionEvent("compositionupdate", { ...options, data: text }));
    await write(text, "insertCompositionText", partLength);
  };
  // Lexical takes no text from the page right after a textInput event, which
  // WebKit sends with each committed word.
  window.writeUnseenLetter = () => {
    window.dispatchEvent(new Event("textInput"));
    const { node, start } = findPlace();
    node.insertData(start, "n");
    getSelection().collapse(node, start + 1);
  };
  window.commitComposition = async (text) => {
    await write("", "deleteCompositionText");
    if (text) {
      const target = createTarget();
      send(
        createInput("beforeinput", {
          inputType: "insertFromComposition",
          data: text,
          isComposing: true,
          cancelable: true,
        }),
        { getTargetRanges: () => [target] },
      );
    }
    composition = undefined;
    send(new CompositionEvent("compositionend", { ...options, data: text }));
  };
};

const createWebKitKeyboard = async (page, label) => {
  await page.evaluate(installWebKitInput);
  return async (step) => {
    if (step.verb === "compose") {
      for (const text of step.texts) {
        await page.evaluate(
          ([text, partLength]) => window.composeText(text, partLength),
          [text, step.partLength],
        );
        await waitForEditor(page, 20);
        const shownText = await page.evaluate(
          () => window.owner.refs.editor.textContent,
        );
        assert.ok(shownText.includes(text), `${label}: ${text} stays visible`);
      }
    } else if (step.verb === "commit") {
      await page.evaluate((text) => window.commitComposition(text), step.text);
      await waitForEditor(page, 20);
    } else if (step.verb === "unseenLetter") {
      await page.evaluate(() => window.writeUnseenLetter());
    } else if (step.verb === "takenKey") {
      // The Mac's key comes after what the input method did with it.
      await page.evaluate((name) => window.sendKey(name, true), step.name);
      await waitForEditor(page, 20);
    } else if (step.verb === "key" && step.edits.length === 0) {
      await page.keyboard.press(step.name);
      await waitForEditor(page, 20);
    } else if (step.verb === "key") {
      // The iPad's edit comes a moment after its key. A key that the page took
      // would leave the keyboard's own copy of the word out of date.
      if (step.name) {
        assert.ok(
          await page.evaluate((name) => window.sendKey(name), step.name),
          `${label}: ${step.name} is left to the keyboard`,
        );
      }
      await page.waitForTimeout(8);
      for (const edit of step.edits) {
        assert.equal(
          await page.evaluate((edit) => window.sendInput(edit), edit),
          false,
          `${label}: the field makes the edit ${JSON.stringify(edit)}`,
        );
      }
      await waitForEditor(page, 20);
    } else {
      await runSharedStep(page, step);
    }
  };
};

const KEYBOARDS = [
  {
    name: "Android keyboard",
    engine: chromium,
    cases: ANDROID_CASES,
    options: {
      inputMode: "touch",
      hasTouch: true,
      userAgent: ANDROID_USER_AGENT,
    },
    createKeyboard: createAndroidKeyboard,
  },
  {
    name: "Mac input method",
    engine: webkit,
    cases: MAC_CASES,
    options: { inputMode: "pointer" },
    createKeyboard: createWebKitKeyboard,
  },
  {
    name: "iPad keyboard",
    engine: webkit,
    cases: IPAD_CASES,
    options: { inputMode: "touch" },
    createKeyboard: createWebKitKeyboard,
  },
];

const runCases = async (
  { name, engine, cases, options, createKeyboard },
  fixture,
) => {
  const browser = await engine.launch({ headless: true });
  try {
    const { page, loadText, expectText } = await openLayoutTextPage(
      fixture,
      browser,
      options,
    );
    for (const [caseName, text, steps, expected] of cases) {
      const label = `${name}: ${caseName}`;
      await loadText(text);
      const runStep = await createKeyboard(page, label);
      for (const step of steps) {
        await runStep(step);
      }
      await expectText(expected, label);
    }
    console.log(`${name}: ${cases.length} cases passed`);
  } finally {
    await browser.close();
  }
};

const fixture = await createLayoutTextFixture();
try {
  await Promise.all(KEYBOARDS.map((keyboard) => runCases(keyboard, fixture)));
} finally {
  await fixture.close();
}
