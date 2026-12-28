// TXT-B021: replay software-keyboard (IME) input through Chromium's
// own IME path, so the browser keeps a real composition, fires its events and
// applies its default edits. Input.imeSetComposition with a replacement range
// models Android's setComposingRegion + setComposingText, Input.insertText
// models commitText, and raw key events model a keyboard's key presses.
// TXT-B026: a composing region set over existing text without changing it, and
// the edit that follows, use the event order recorded on Android.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import {
  createSceneEditorBrowserFixture,
  expectAndroidDelete,
  waitForEditor,
} from "../support/sceneEditorBrowser.js";

const USER_AGENTS = {
  // Android System WebView also matches Lexical's Safari check.
  "Android WebView":
    "Mozilla/5.0 (Linux; Android 16; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36",
  "desktop Chromium": undefined,
};

const PROCESS_KEY = { windowsVirtualKeyCode: 229, key: "Unidentified" };
const BACKSPACE_KEY = {
  windowsVirtualKeyCode: 8,
  key: "Backspace",
  code: "Backspace",
};

const ENTER_KEY = { windowsVirtualKeyCode: 13, key: "Enter", code: "Enter" };
const DELETE_KEY = {
  windowsVirtualKeyCode: 46,
  key: "Delete",
  code: "Delete",
};

const BOLD = { textStyle: { fontWeight: "bold" } };
const VARIABLE = { reference: { resourceId: "playerName" } };

const pause = (page) => waitForEditor(page, 25);

async function openEditor(
  browser,
  userAgent,
  {
    lines,
    lineIndex,
    cursorPosition = -1,
    inputMode = "touch",
    build = "development",
  },
) {
  const { page, errors } = await fixtures[build].newPage({
    newPage: () => browser.newPage({ userAgent, hasTouch: true }),
  });
  const cdp = await page.context().newCDPSession(page);
  await page.evaluate(
    ({ lines, lineIndex, cursorPosition, inputMode }) => {
      document.documentElement.dataset.rvnInputMode = inputMode;
      const owner = window.owner;
      owner.lines = lines.map((line, index) => ({
        id: `line-${index + 1}`,
        actions: {
          dialogue: {
            content: typeof line === "string" ? [{ text: line }] : line,
          },
        },
      }));
      window.changedLines = [];
      window.lineChanges = [];
      owner.addEventListener("scene-lines-changed", (event) => {
        window.changedLines = event.detail.lines;
        window.lineChanges.push(event.detail.lines);
        // Like the page, hand the reported lines straight back.
        owner.lines = event.detail.lines;
      });
      window.compositionStarts = [];
      owner.refs.editor.addEventListener("compositionstart", (event) => {
        window.compositionStarts.push(event.data);
      });
      // Input.imeSetComposition starts its own composition. Android had already
      // started it with the region, and selects the region for the edit.
      window.addEventListener(
        "compositionstart",
        (event) => {
          const range = window.composingRegion;
          if (!event.isTrusted || !range) {
            return;
          }
          event.stopImmediatePropagation();
          window.composingRegion = undefined;
          owner.refs.editor
            .getRootNode()
            .getSelection()
            .setBaseAndExtent(
              range.startContainer,
              range.startOffset,
              range.endContainer,
              range.endOffset,
            );
        },
        true,
      );
      owner.enterTextMode({ lineId: `line-${lineIndex + 1}`, cursorPosition });
    },
    { lines, lineIndex, cursorPosition, inputMode },
  );
  await waitForEditor(page, 80);
  // Android closes its keyboard when the page has no selection in editable
  // text, even for a moment.
  await page.evaluate(() => {
    window.lostSelections = [];
    const { removeAllRanges, setBaseAndExtent } = Selection.prototype;
    Selection.prototype.removeAllRanges = function () {
      window.lostSelections.push("removed");
      return removeAllRanges.call(this);
    };
    Selection.prototype.setBaseAndExtent = function (node, ...rest) {
      const element =
        node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
      // The browser does not count an element without a box as editable.
      if (!element.isContentEditable || !element.checkVisibility()) {
        window.lostSelections.push("not editable");
      }
      return setBaseAndExtent.call(this, node, ...rest);
    };
  });

  const pressKey = async (key) => {
    await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...key });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
  };
  return {
    page,
    errors,
    // A keyboard that composes sends a process key, then its composing text.
    // `region` replaces existing text, like setComposingRegion.
    async compose(text, region = {}) {
      await cdp.send("Input.dispatchKeyEvent", {
        type: "rawKeyDown",
        ...PROCESS_KEY,
      });
      await cdp.send("Input.imeSetComposition", {
        text,
        selectionStart: text.length,
        selectionEnd: text.length,
        ...region,
      });
      await cdp.send("Input.dispatchKeyEvent", {
        type: "keyUp",
        ...PROCESS_KEY,
      });
      await pause(page);
    },
    // setComposingRegion from [line, offset] to [line, offset]. The browser
    // reports a composition start without text and leaves the page alone. It
    // then ignores a region that starts or ends in a variable, and the next edit
    // goes to the caret.
    // `startsNode` picks the start of the next text node over the end of the
    // one before it.
    async setComposingRegion(
      start,
      end,
      { afterKey = false, startsNode = false } = {},
    ) {
      await page.evaluate(
        ({ start, end, afterKey, startsNode }) => {
          const { editor } = window.owner.refs;
          const findPoint = ([lineIndex, offset], skipsNodeEnd) => {
            const walker = document.createTreeWalker(
              editor.children[lineIndex],
              NodeFilter.SHOW_TEXT,
            );
            let remaining = offset;
            while (walker.nextNode()) {
              const { length } = walker.currentNode;
              if (skipsNodeEnd ? remaining < length : remaining <= length) {
                return [walker.currentNode, remaining];
              }
              remaining -= length;
            }
            throw new Error(`No text at ${lineIndex}:${offset}`);
          };
          const range = document.createRange();
          range.setStart(...findPoint(start, startsNode));
          range.setEnd(...findPoint(end, false));
          const isIgnored = [range.startContainer, range.endContainer].some(
            (textNode) => !textNode.parentElement.isContentEditable,
          );
          window.composingRegion = isIgnored ? undefined : range;
          const options = { bubbles: true, composed: true };
          if (afterKey) {
            editor.dispatchEvent(
              new KeyboardEvent("keydown", {
                ...options,
                key: "Unidentified",
                keyCode: 229,
                cancelable: true,
              }),
            );
          }
          editor.dispatchEvent(
            new CompositionEvent("compositionstart", { ...options, data: "" }),
          );
          if (isIgnored) {
            return;
          }
          editor.dispatchEvent(
            new CompositionEvent("compositionupdate", {
              ...options,
              data: range.toString(),
            }),
          );
        },
        { start, end, afterKey, startsNode },
      );
      await pause(page);
    },
    // finishComposingText on a region that did not change.
    async finishComposingRegion() {
      await this.finishComposing(
        await page.evaluate(() => window.composingRegion.toString()),
      );
    },
    async finishComposing(data) {
      await page.evaluate((data) => {
        window.composingRegion = undefined;
        window.owner.refs.editor.dispatchEvent(
          new CompositionEvent("compositionend", {
            bubbles: true,
            composed: true,
            data,
          }),
        );
      }, data);
      await pause(page);
    },
    // Selects from [line, offset] to [line, offset], like setSelection.
    async select(start, end) {
      await page.evaluate(
        ({ start, end }) => {
          const { editor } = window.owner.refs;
          const textNode = (index) => {
            return document
              .createTreeWalker(editor.children[index], NodeFilter.SHOW_TEXT)
              .nextNode();
          };
          editor
            .getRootNode()
            .getSelection()
            .setBaseAndExtent(
              textNode(start[0]),
              start[1],
              textNode(end[0]),
              end[1],
            );
        },
        { start, end },
      );
      await pause(page);
    },
    async paste(text) {
      await page.evaluate((text) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData("text/plain", text);
        window.owner.refs.editor.dispatchEvent(
          new ClipboardEvent("paste", {
            clipboardData,
            bubbles: true,
            cancelable: true,
            composed: true,
          }),
        );
      }, text);
      await pause(page);
    },
    async tapLine(index) {
      const { x, y } = await page.evaluate((index) => {
        const line = window.owner.refs.editor.children[index];
        const { left, top, height } = line.getBoundingClientRect();
        return { x: left + 60, y: top + height / 2 };
      }, index);
      await page.touchscreen.tap(x, y);
      await waitForEditor(page, 80);
    },
    // Where the keyboard sees the start of the selection. It also counts
    // invisible characters.
    readKeyboardOffset() {
      return page.evaluate(() => {
        const { editor } = window.owner.refs;
        const { startContainer, startOffset } = editor
          .getRootNode()
          .getSelection()
          .getRangeAt(0);
        const line = [...editor.children].findIndex((element) =>
          element.contains(startContainer),
        );
        const range = document.createRange();
        range.setStart(editor.children[line], 0);
        range.setEnd(startContainer, startOffset);
        return { line, offset: range.toString().length };
      });
    },
    // A keyboard that inserts each letter at once and marks the whole word only
    // to correct it. It counts from the caret it saw before the first letter.
    async typeAndCorrect(word, correctedWord, knownOffset) {
      const { line, offset: caretOffset } = await this.readKeyboardOffset();
      const offset = knownOffset ?? caretOffset;
      for (const letter of word) {
        await this.commitText(letter);
      }
      const length = await page.evaluate(
        (line) => window.owner.refs.editor.children[line].textContent.length,
        line,
      );
      await this.setComposingRegion(
        [line, offset],
        [line, Math.min(offset + word.length, length)],
        { afterKey: true, startsNode: true },
      );
      await this.compose(correctedWord);
      await this.commitText(correctedWord);
      await this.commitText(" ");
    },
    // Android tells a keyboard about the caret only when its place changes. An
    // invisible character in place of the deleted letter leaves it where it was,
    // so the keyboard goes on from where it expected the caret. Returns where
    // the keyboard takes the caret to be.
    async deleteAndCount(action, length) {
      const before = await this.readKeyboardOffset();
      await this[action](length);
      const after = await this.readKeyboardOffset();
      return after.line === before.line && after.offset === before.offset
        ? before.offset - 1
        : after.offset;
    },
    // Edits that the keyboard sends without waiting for the page. A text with
    // `isComposing` is composed, another one is committed.
    async sendTogether(edits) {
      await Promise.all(
        edits.map(({ text, isComposing }) =>
          isComposing
            ? cdp.send("Input.imeSetComposition", {
                text,
                selectionStart: text.length,
                selectionEnd: text.length,
              })
            : cdp.send("Input.insertText", { text }),
        ),
      );
      await pause(page);
    },
    async openVariableMenu() {
      await page.evaluate(() => {
        window.owner.mentionTargets = [{ id: "score", label: "score" }];
      });
      await this.commitText("/");
      assert.equal(
        await page.evaluate(() => window.owner.state.mentionMenu.isOpen),
        true,
      );
    },
    // `event` is "item-click" or "close".
    async closeVariableMenu(event) {
      await page.evaluate((event) => {
        window.owner.refs.mentionMenu.dispatchEvent(
          new CustomEvent(event, { detail: { index: 0 } }),
        );
      }, event);
      await waitForEditor(page, 80);
    },
    readContent(index) {
      return page.evaluate(
        (index) =>
          window.owner.getLinesSnapshot()[index].actions.dialogue.content,
        index,
      );
    },
    // The editor allows a keyboard only a moment to notice a change. A slow
    // computer can need longer between two edits.
    async stopClock() {
      await page.evaluate(() => {
        const now = window.owner.getNow();
        window.owner.getNow = () => now;
      });
    },
    readLineIds() {
      return page.evaluate(() =>
        window.owner.getLinesSnapshot().map((line) => line.id),
      );
    },
    // Commits the composition, or inserts text when nothing is composing.
    async commitText(text) {
      await cdp.send("Input.insertText", { text });
      await pause(page);
    },
    async backspace() {
      await pressKey(BACKSPACE_KEY);
      await pause(page);
    },
    // An input without a key, as software keyboards send it.
    async sendInput(inputType) {
      await page.evaluate(
        (type) =>
          window.owner.refs.editor.dispatchEvent(
            new InputEvent("beforeinput", {
              inputType: type,
              bubbles: true,
              cancelable: true,
              composed: true,
            }),
          ),
        inputType,
      );
      await pause(page);
    },
    async deleteWithKeyboard() {
      await this.sendInput("deleteContentBackward");
    },
    // deleteSurroundingText. `next` is what the keyboard sends right after it.
    async deleteSurroundingText(length = 1, next, webView) {
      const { line, offset } = await this.readKeyboardOffset();
      const end = (await this.lineOffset(line)) + offset;
      await this.expectDelete(end - length, next, webView);
      await this.compose("", {
        replacementStart: end - length,
        replacementEnd: end,
      });
    },
    async expectDelete(offset, next, webView) {
      await expectAndroidDelete(page, { offset, next, ...webView });
    },
    // SwiftKey's Return at the end of the text. It takes the invisible character
    // in front of the caret for a space and deletes it before it sends the key.
    async deleteAndReturn() {
      await this.deleteSurroundingText(1, { key: "Enter", keyCode: 13 });
    },
    // Keyboards read the line's text and go on with the word in front of the
    // caret. One composes it with each letter. Another inserts the letters, and
    // then writes the whole word again to correct it.
    async continueWord(letters, { isComposed }) {
      const markWord = async () => {
        const { line, offset } = await this.readKeyboardOffset();
        const word = await page.evaluate(
          ({ line, offset }) =>
            window.owner.refs.editor.children[line].textContent
              .slice(0, offset)
              .match(/\p{L}*$/u)[0],
          { line, offset },
        );
        if (word) {
          await this.setComposingRegion(
            [line, offset - word.length],
            [line, offset],
            { afterKey: true, startsNode: true },
          );
        }
        return word;
      };
      let word;
      if (isComposed) {
        word = await markWord();
        for (const letter of letters) {
          word += letter;
          await this.compose(word);
        }
      } else {
        for (const letter of letters) {
          await this.commitText(letter);
        }
        word = await markWord();
        await this.compose(word);
      }
      await this.commitText(word);
      await this.commitText(" ");
    },
    async pressReturn() {
      await pressKey(ENTER_KEY);
      await pause(page);
    },
    async deleteForward() {
      await pressKey(DELETE_KEY);
      await pause(page);
    },
    // Chromium's IME offsets count two characters between paragraphs.
    lineOffset(index) {
      return page.evaluate(
        (index) =>
          [...window.owner.refs.editor.children]
            .slice(0, index)
            .reduce((offset, line) => offset + line.textContent.length + 2, 0),
        index,
      );
    },
    lastCompositionStart() {
      return page.evaluate(() => window.compositionStarts.at(-1));
    },
    read() {
      return page.evaluate(() => {
        const textOf = (line) =>
          line.actions.dialogue.content
            .map((item) => item.text ?? item.reference.resourceId)
            .join("");
        const lines = window.owner.getLinesSnapshot();
        const caret = window.owner.getNativeLineSelectionContext();
        return {
          dom: [...window.owner.refs.editor.children].map((line) =>
            line.textContent.replaceAll("\u200b", ""),
          ),
          lines: lines.map(textOf),
          changed: window.changedLines.map(textOf),
          isComposing: window.owner.isComposing,
          lostSelections: window.lostSelections,
          caret: {
            line: lines.findIndex((line) => line.id === caret?.lineId),
            start: caret?.start,
            end: caret?.end,
          },
        };
      });
    },
  };
}

async function assertComposedLines(editor, expected, label) {
  const { lines } = await editor.read();
  assert.deepEqual(lines, expected, `${label}: while composing`);
}

// textContent leaves out soft line breaks.
const getDomText = (text) => text.replaceAll("\n", "");

// The DOM, the editor's lines and the last reported change agree, nothing is
// composing, and the next keyboard character lands at the expected caret.
async function assertCommitted(editor, expected, caret, label) {
  const { dom, lines, changed, isComposing, lostSelections } =
    await editor.read();
  assert.deepEqual(
    { dom, lines, changed, isComposing, lostSelections },
    {
      dom: expected.map(getDomText),
      lines: expected,
      changed: expected,
      isComposing: false,
      lostSelections: [],
    },
    label,
  );
  await editor.commitText("!");
  const typed = expected.map((text, index) =>
    index === caret.line
      ? `${text.slice(0, caret.offset)}!${text.slice(caret.offset)}`
      : text,
  );
  const after = await editor.read();
  assert.deepEqual(
    {
      dom: after.dom,
      lines: after.lines,
      changed: after.changed,
      caret: after.caret,
    },
    {
      dom: typed.map(getDomText),
      lines: typed,
      changed: typed,
      caret: {
        line: caret.line,
        start: caret.offset + 1,
        end: caret.offset + 1,
      },
    },
    `${label}: next character`,
  );
  assert.deepEqual(editor.errors, [], `${label}: page errors`);
}

const appendText = (content, text) => {
  const last = content.at(-1);
  return last && !last.textStyle && !last.furigana
    ? [...content.slice(0, -1), { ...last, text: last.text + text }]
    : [...content, { text }];
};

// The updates that each input method sends for one word.
const COMPOSING_UPDATES = {
  Japanese: ["k", "か", "かn", "かんj", "かんじ", "漢字"],
  Chinese: ["n", "ni", "ni h", "ni ha", "ni hao", "你好"],
  Korean: ["ㅎ", "하", "한"],
  Vietnamese: ["d", "đ", "đi"],
};

// New letters at the start of a text node, after another node of the line.
const COMPOSING_PLACES = {
  "after a soft line break": {
    content: [{ text: "one\n" }],
    readExpected: (text) => [{ text: `one\n${text}` }],
  },
  "after bold text": {
    content: [{ ...BOLD, text: "one" }],
    readExpected: (text) => [{ ...BOLD, text: "one" }, { text }],
  },
};

const COMPOSING_SCENARIOS = ["pointer", "touch"].flatMap((inputMode) =>
  Object.entries(COMPOSING_PLACES).flatMap(
    ([place, { content, readExpected }]) =>
      Object.entries(COMPOSING_UPDATES).map(([language, updates]) => ({
        name: `${language} input method ${place} (${inputMode})`,
        inputMode,
        lines: [content, "delta"],
        lineIndex: 0,
        async run(editor) {
          for (const update of updates) {
            await editor.compose(update);
          }
          await editor.commitText(updates.at(-1));
          const expected = readExpected(updates.at(-1));
          assert.deepEqual(await editor.readContent(0), expected);
          const line = expected.map(({ text }) => text).join("");
          return {
            lines: [line, "delta"],
            caret: { line: 0, offset: line.length },
          };
        },
      })),
  ),
);

// A word that is already there, and what its input method converts it to.
const CONVERTED_WORDS = {
  Japanese: ["漢字", "幹事", "監事", "感じ"],
  Chinese: ["你好", "拟好", "你号", "尼好"],
  Korean: ["한국", "韓國", "韓国", "寒国"],
};

const CONVERSIONS = {
  "converts it twice": ([, first, second]) => [first, second],
  "converts it three times": ([, ...conversions]) => conversions,
  "cancels the conversion": ([word, first, second]) => [first, second, word],
  "deletes it after two conversions": ([, first, second]) => [
    first,
    second,
    "",
  ],
};

const CONVERTED_PLACES = {
  "at the start of a line": [],
  "after bold text": [{ ...BOLD, text: "one" }],
  "after furigana": [{ text: "one", furigana: { text: "x" } }],
  "after a soft line break": [{ text: "one\n" }],
};

// An Android keyboard marks the word first. A desktop input method replaces it
// with its first conversion. On desktop, a word deleted after formatted text
// leaves the caret inside the text that follows, so that case is not covered.
const CONVERTING_SCENARIOS = ["touch", "pointer"].flatMap((inputMode) =>
  Object.entries(CONVERTED_PLACES).flatMap(([place, before]) =>
    Object.entries(CONVERTED_WORDS).flatMap(([language, words]) =>
      Object.entries(CONVERSIONS).flatMap(([action, getUpdates]) => {
        const [word] = words;
        const updates = getUpdates(words);
        const isAfterFormattedText = Object.keys(before[0] ?? {}).length > 1;
        if (
          inputMode === "pointer" &&
          isAfterFormattedText &&
          !updates.at(-1)
        ) {
          return [];
        }
        const start = before.map(({ text }) => text).join("").length;
        const getContent = (text) => appendText(before, `${text} end`);
        return {
          name: `${language} input method marks a word ${place} and ${action} (${inputMode})`,
          agentName:
            inputMode === "touch" ? "Android WebView" : "desktop Chromium",
          inputMode,
          lines: ["alpha", getContent(word), "delta"],
          lineIndex: 1,
          cursorPosition: start + word.length,
          async run(editor) {
            let region;
            if (inputMode === "touch") {
              // Offsets of a region leave out soft line breaks.
              const offset = getDomText(
                before.map((item) => item.text).join(""),
              ).length;
              await editor.setComposingRegion(
                [1, offset],
                [1, offset + word.length],
                { startsNode: true },
              );
            } else {
              const replacementStart = (await editor.lineOffset(1)) + start;
              region = {
                replacementStart,
                replacementEnd: replacementStart + word.length,
              };
            }
            for (const update of updates) {
              await editor.compose(update, region);
              region = undefined;
            }
            const text = updates.at(-1);
            if (text) {
              await editor.commitText(text);
            }
            const expected = getContent(text);
            assert.deepEqual(await editor.readContent(1), expected);
            return {
              lines: [
                "alpha",
                expected.map((item) => item.text).join(""),
                "delta",
              ],
              caret: { line: 1, offset: start + text.length },
            };
          },
        };
      }),
    ),
  ),
);

const SCENARIOS = [
  ...COMPOSING_SCENARIOS,
  ...CONVERTING_SCENARIOS,
  {
    name: "Backspace keys while the keyboard shortens its composing word",
    lines: ["alpha", "beta gamma"],
    lineIndex: 1,
    async run(editor) {
      const start = (await editor.lineOffset(1)) + "beta ".length;
      await editor.compose("gamma", {
        replacementStart: start,
        replacementEnd: start + "gamma".length,
      });
      assert.equal(await editor.lastCompositionStart(), "gamma");
      for (const word of ["gamm", "gam", "ga"]) {
        await editor.backspace();
        await assertComposedLines(
          editor,
          ["alpha", `beta ${word}`],
          `Backspace to ${word}`,
        );
        await editor.compose(word);
        await assertComposedLines(
          editor,
          ["alpha", `beta ${word}`],
          `composing ${word}`,
        );
      }
      await editor.commitText("ga");
      return { lines: ["alpha", "beta ga"], caret: { line: 1, offset: 7 } };
    },
  },
  {
    name: "Backspace key while the whole line is the composing region",
    lines: ["alpha", "beta gamma"],
    lineIndex: 1,
    async run(editor) {
      const start = await editor.lineOffset(1);
      await editor.compose("beta gamma", {
        replacementStart: start,
        replacementEnd: start + "beta gamma".length,
      });
      assert.equal(await editor.lastCompositionStart(), "beta gamma");
      await editor.backspace();
      await assertComposedLines(editor, ["alpha", "beta gamm"], "Backspace");
      await editor.compose("beta gamm");
      await editor.compose("beta gam");
      await assertComposedLines(editor, ["alpha", "beta gam"], "shortened");
      await editor.commitText("beta gam");
      return { lines: ["alpha", "beta gam"], caret: { line: 1, offset: 8 } };
    },
  },
  {
    name: "deleteContentBackward beforeinput without a key while composing",
    lines: ["alpha", "beta gamma"],
    lineIndex: 1,
    async run(editor) {
      await editor.commitText(" ");
      for (const text of ["w", "wo", "wor", "word"]) {
        await editor.compose(text);
      }
      // Stands in for deleteSurroundingText from a composing keyboard.
      await editor.page.evaluate(() => {
        window.owner.refs.editor.dispatchEvent(
          new InputEvent("beforeinput", {
            inputType: "deleteContentBackward",
            bubbles: true,
            cancelable: true,
            composed: true,
          }),
        );
      });
      await pause(editor.page);
      await editor.compose("wor");
      await assertComposedLines(editor, ["alpha", "beta gamma wor"], "wor");
      await editor.commitText("wor");
      return {
        lines: ["alpha", "beta gamma wor"],
        caret: { line: 1, offset: 14 },
      };
    },
  },
  {
    name: "a keyboard toolbar arrow while composing leaves the composition alone",
    lines: ["alpha", "beta gamma"],
    lineIndex: 1,
    async run(editor) {
      await editor.commitText(" ");
      for (const text of ["w", "wo", "wor"]) {
        await editor.compose(text);
      }
      // The scene editor's keyboard toolbar sends its arrows as keys made by
      // the page, which say nothing about the keyboard's composition.
      await editor.page.evaluate(() => {
        window.owner.refs.editor.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "ArrowRight",
            code: "ArrowRight",
            bubbles: true,
            cancelable: true,
            composed: true,
          }),
        );
      });
      await pause(editor.page);
      await editor.compose("word");
      await assertComposedLines(editor, ["alpha", "beta gamma word"], "word");
      await editor.commitText("word");
      return {
        lines: ["alpha", "beta gamma word"],
        caret: { line: 1, offset: 15 },
      };
    },
  },
  {
    name: "Backspace key while composing, then the keyboard commits",
    lines: ["alpha", "beta gamma"],
    lineIndex: 1,
    async run(editor) {
      await editor.commitText(" ");
      for (const text of ["w", "wo", "wor"]) {
        await editor.compose(text);
      }
      await editor.backspace();
      await assertComposedLines(editor, ["alpha", "beta gamma wo"], "deleted");
      await editor.commitText("wo");
      assert.equal((await editor.read()).isComposing, false);
      await editor.backspace();
      return {
        lines: ["alpha", "beta gamma w"],
        caret: { line: 1, offset: 12 },
      };
    },
  },
  {
    name: "Backspace keys delete the whole composing word, then keep deleting",
    lines: ["alpha", "beta gamma"],
    lineIndex: 1,
    async run(editor) {
      await editor.commitText(" ");
      await editor.compose("w");
      await editor.backspace();
      await assertComposedLines(editor, ["alpha", "beta gamma "], "emptied");
      await editor.backspace();
      return { lines: ["alpha", "beta gamma"], caret: { line: 1, offset: 10 } };
    },
  },
  {
    name: "Backspace keys empty a composed line, then join it to the previous",
    lines: ["alpha", "", "gamma"],
    lineIndex: 1,
    cursorPosition: 0,
    async run(editor) {
      await editor.compose("x");
      await editor.backspace();
      await assertComposedLines(editor, ["alpha", "", "gamma"], "emptied");
      await editor.backspace();
      return { lines: ["alpha", "gamma"], caret: { line: 0, offset: 5 } };
    },
  },
  {
    name: "composing text replaced underneath, then the keyboard commits a space",
    lines: ["alpha", "beta gamma"],
    lineIndex: 1,
    async run(editor) {
      await editor.commitText(" ");
      for (const text of ["w", "wo", "wor"]) {
        await editor.compose(text);
      }
      // A new line order reloads the editor and drops the composition
      // without a compositionend.
      await editor.page.evaluate(() => {
        window.owner.lines = [
          ...window.owner.lines,
          { id: "line-3", actions: { dialogue: { content: [{ text: "" }] } } },
        ];
      });
      await waitForEditor(editor.page, 80);
      await editor.commitText(" ");
      return {
        lines: ["alpha", "beta gamma wor ", ""],
        caret: { line: 1, offset: 15 },
      };
    },
  },
  {
    name: "composing text replaced underneath, then a Backspace key",
    lines: ["alpha", "beta gamma"],
    lineIndex: 1,
    async run(editor) {
      await editor.commitText(" ");
      for (const text of ["w", "wo", "wor"]) {
        await editor.compose(text);
      }
      await editor.page.evaluate(() => {
        window.owner.lines = [
          ...window.owner.lines,
          { id: "line-3", actions: { dialogue: { content: [{ text: "" }] } } },
        ];
      });
      await waitForEditor(editor.page, 80);
      await editor.backspace();
      return {
        lines: ["alpha", "beta gamma wo", ""],
        caret: { line: 1, offset: 13 },
      };
    },
  },
  {
    name: "Backspace key at the start of a composing word joins the lines once",
    lines: ["alpha", "beta gamma"],
    lineIndex: 1,
    cursorPosition: 0,
    async run(editor) {
      const start = await editor.lineOffset(1);
      await editor.compose("beta", {
        replacementStart: start,
        replacementEnd: start + "beta".length,
        selectionStart: 0,
        selectionEnd: 0,
      });
      assert.equal(await editor.lastCompositionStart(), "beta");
      // The join rebuilds the line and with it the composing text, so the
      // keyboard continues without a composition.
      await editor.backspace();
      return { lines: ["alphabeta gamma"], caret: { line: 0, offset: 5 } };
    },
  },
  {
    name: "composing keyboard: compose, commit, then a space",
    lines: ["alpha", "beta gamma"],
    lineIndex: 1,
    async run(editor) {
      await editor.commitText(" ");
      for (const text of ["w", "wo", "wor", "word"]) {
        await editor.compose(text);
      }
      await editor.commitText("word");
      await editor.commitText(" ");
      return {
        lines: ["alpha", "beta gamma word "],
        caret: { line: 1, offset: 16 },
      };
    },
  },
  {
    name: "keyboard re-composes an existing word and commits",
    lines: ["alpha", "beta gamma"],
    lineIndex: 1,
    async run(editor) {
      const start = (await editor.lineOffset(1)) + "beta ".length;
      await editor.compose("Gamma", {
        replacementStart: start,
        replacementEnd: start + "gamma".length,
      });
      assert.equal(await editor.lastCompositionStart(), "gamma");
      await editor.commitText("Gamma");
      return { lines: ["alpha", "beta Gamma"], caret: { line: 1, offset: 10 } };
    },
  },
  {
    name: "LatinIME-style keyboard shortens its word on Backspace (keyCode 229)",
    lines: ["alpha", "beta gamma"],
    lineIndex: 1,
    async run(editor) {
      await editor.commitText(" ");
      for (const text of ["w", "wo", "wor", "word", "wor", "wo"]) {
        await editor.compose(text);
      }
      await assertComposedLines(editor, ["alpha", "beta gamma wo"], "wo");
      await editor.commitText("wo");
      await editor.commitText(" ");
      return {
        lines: ["alpha", "beta gamma wo "],
        caret: { line: 1, offset: 14 },
      };
    },
  },
  {
    name: "desktop IME edits its composition with Backspace (keyCode 229)",
    lines: ["alpha", "beta gamma"],
    lineIndex: 1,
    inputMode: "pointer",
    async run(editor) {
      for (const text of ["に", "にほ", "にほん", "にほ", "にほん"]) {
        await editor.compose(text);
      }
      await assertComposedLines(
        editor,
        ["alpha", "beta gammaにほん"],
        "にほん",
      );
      await editor.commitText("日本");
      return {
        lines: ["alpha", "beta gamma日本"],
        caret: { line: 1, offset: 12 },
      };
    },
  },
  {
    name: "Enter after a committed composition starts a new line",
    lines: ["alpha", "beta gamma"],
    lineIndex: 1,
    async run(editor) {
      await editor.commitText(" ");
      for (const text of ["w", "wo", "wor", "word"]) {
        await editor.compose(text);
      }
      await editor.commitText("word");
      await editor.page.keyboard.press("Enter");
      await waitForEditor(editor.page, 80);
      return {
        lines: ["alpha", "beta gamma word", ""],
        caret: { line: 2, offset: 0 },
      };
    },
  },
  {
    name: "keyboard sends the lines up to the caret back again and again",
    lines: ["первая", "вторая строка", "третья"],
    lineIndex: 1,
    async run(editor) {
      for (let count = 0; count < 3; count += 1) {
        await editor.setComposingRegion([0, 0], [1, 13]);
        await editor.compose("первая\n\nвторая строка");
      }
      assert.deepEqual((await editor.read()).lines, [
        "первая",
        "вторая строка",
        "третья",
      ]);
      // Then one letter less, twice in a row, as for a held Backspace.
      await editor.setComposingRegion([0, 0], [1, 13]);
      await editor.compose("первая\n\nвторая строк");
      await editor.compose("первая\n\nвторая стро");
      assert.deepEqual(await editor.readLineIds(), [
        "line-1",
        "line-2",
        "line-3",
      ]);
      return {
        lines: ["первая", "вторая стро", "третья"],
        caret: { line: 1, offset: 11 },
      };
    },
  },
  {
    name: "keyboard rewrites a word in the line above and deletes a letter",
    lines: ["alpha", [{ text: "beta " }, { ...BOLD, text: "gamma" }], "delta"],
    lineIndex: 1,
    async run(editor) {
      await editor.setComposingRegion([0, 0], [1, 10]);
      await editor.compose("Alpha\nbeta gamm");
      assert.deepEqual(await editor.readContent(1), [
        { text: "beta " },
        { ...BOLD, text: "gamm" },
      ]);
      return {
        lines: ["Alpha", "beta gamm", "delta"],
        caret: { line: 1, offset: 9 },
      };
    },
  },
  {
    name: "keyboard replaces every line with its own text",
    lines: ["alpha", "beta gamma", "delta"],
    lineIndex: 1,
    async run(editor) {
      await editor.select([0, 0], [2, 5]);
      await editor.commitText("alpha\n\nbeta gamma\n\ndelta");
      assert.deepEqual(await editor.readLineIds(), [
        "line-1",
        "line-2",
        "line-3",
      ]);
      // Report a change, so that the last reported lines can be compared.
      await editor.commitText("s");
      return {
        lines: ["alpha", "beta gamma", "deltas"],
        caret: { line: 2, offset: 6 },
      };
    },
  },
  ...Object.entries(CONVERTED_WORDS).map(([language, words]) => ({
    name: `${language} keyboard sends the lines back with other words`,
    lines: ["alpha", words[0], "delta"],
    lineIndex: 1,
    async run(editor) {
      await editor.setComposingRegion([0, 0], [1, words[0].length]);
      for (const word of words.slice(1)) {
        await editor.compose(`alpha\n\n${word}`);
      }
      assert.deepEqual(await editor.readLineIds(), [
        "line-1",
        "line-2",
        "line-3",
      ]);
      return {
        lines: ["alpha", words.at(-1), "delta"],
        caret: { line: 1, offset: words.at(-1).length },
      };
    },
  })),
  // The browser ignores the region then and inserts the text at the caret.
  ...[
    {
      place: "start with a variable",
      lines: [[VARIABLE, { text: ", hello" }], "Second line", "Third lin"],
      variable: [0, 0],
      end: [2, 9],
      rows: ["playerName, hello", "Second line", "Third lin"],
    },
    {
      place: "end with a variable",
      lines: ["First line", [{ text: "Say hi to " }, VARIABLE], "Third"],
      variable: [1, 1],
      end: [1, 20],
      rows: ["First line", "Say hi to playerName"],
    },
  ].flatMap(({ place, lines, variable, end, rows }) =>
    [true, false].map((isComposing) => ({
      name: `keyboard ${isComposing ? "composes" : "commits"} lines that ${place} again and again`,
      lines,
      lineIndex: end[0],
      cursorPosition: end[1],
      async run(editor) {
        const text = rows.join("\n\n");
        let sentText = text;
        for (const letter of ["", "s", "t"]) {
          await editor.setComposingRegion(
            [0, 0],
            [end[0], end[1] + sentText.length - text.length],
          );
          sentText += letter;
          if (isComposing) {
            await editor.compose(sentText);
          }
          await editor.commitText(sentText);
        }
        assert.deepEqual(await editor.readLineIds(), [
          "line-1",
          "line-2",
          "line-3",
        ]);
        const [line, item] = variable;
        assert.deepEqual((await editor.readContent(line))[item], VARIABLE);
        const { lines: texts } = await editor.read();
        return {
          lines: texts.map((lineText, index) =>
            index < rows.length
              ? `${rows[index]}${index === end[0] ? "st" : ""}`
              : lineText,
          ),
          caret: { line: end[0], offset: end[1] + 2 },
        };
      },
    })),
  ),
  {
    name: "keyboard commits the lines long after it composed them",
    lines: ["alpha", "beta gamma", "delta"],
    lineIndex: 1,
    async run(editor) {
      await editor.setComposingRegion([0, 0], [1, 10]);
      await editor.compose("alpha\n\nbeta gamm");
      // As in a busy app, or when the user pauses.
      await editor.page.waitForTimeout(1500);
      await editor.commitText("alpha\n\nbeta gamm");
      assert.deepEqual(await editor.readLineIds(), [
        "line-1",
        "line-2",
        "line-3",
      ]);
      return {
        lines: ["alpha", "beta gamm", "delta"],
        caret: { line: 1, offset: 9 },
      };
    },
  },
  {
    name: "keyboard sends lines back while it composes a word",
    lines: [[VARIABLE, { text: ", hello" }], "Second line", "Third "],
    lineIndex: 2,
    async run(editor) {
      await editor.compose("wor");
      // The browser ignores the region for these lines without any event.
      const text = "playerName, hello\n\nSecond line\n\nThird wor";
      await editor.compose(text);
      await editor.compose(`${text}d`);
      await editor.commitText(`${text}d`);
      assert.deepEqual((await editor.readContent(0))[0], VARIABLE);
      return {
        lines: ["playerName, hello", "Second line", "Third word"],
        caret: { line: 2, offset: 10 },
      };
    },
  },
  // Nothing was marked before, so this is not text that comes back.
  {
    name: "keyboard pastes text that is like the lines above",
    lines: ["Yes", "No"],
    lineIndex: 1,
    async run(editor) {
      const pastedTexts = ["Yes\n\nNo", "Yes\n\nNo", "Yes\n\nMaybe", "Yes\nNo"];
      for (const text of pastedTexts) {
        await editor.commitText(text);
      }
      // The page shows soft line breaks once it has loaded the lines.
      await editor.page.evaluate(() => window.owner.hardRefresh());
      await waitForEditor(editor.page, 80);
      const line = `No${pastedTexts.join("")}`;
      return {
        lines: ["Yes", line],
        caret: { line: 1, offset: line.length },
      };
    },
  },
  {
    name: "keyboard leaves out an empty line between two lines",
    lines: ["alpha", "", "beta", "delta"],
    lineIndex: 2,
    async run(editor) {
      await editor.setComposingRegion([0, 0], [2, 4]);
      await editor.compose("alpha beta");
      await editor.commitText("alpha beta");
      assert.deepEqual(await editor.readLineIds(), [
        "line-1",
        "line-2",
        "line-3",
        "line-4",
      ]);
      // Report a change, so that the last reported lines can be compared.
      await editor.commitText("s");
      return {
        lines: ["alpha", "", "betas", "delta"],
        caret: { line: 2, offset: 5 },
      };
    },
  },
  {
    name: "keyboard joins two lines by rewriting them",
    lines: ["alpha", "beta gamma", "delta"],
    lineIndex: 1,
    async run(editor) {
      await editor.setComposingRegion([0, 0], [1, 4]);
      await editor.compose("alpha beta");
      await editor.commitText("alpha beta");
      return {
        lines: ["alpha beta gamma", "delta"],
        caret: { line: 0, offset: 10 },
      };
    },
  },
  {
    name: "Backspace, then the keyboard only marks the word before the caret",
    lines: ["alpha", "beta gamma"],
    lineIndex: 1,
    async run(editor) {
      for (const length of [9, 8]) {
        await editor.backspace();
        await editor.setComposingRegion([1, 5], [1, length], {
          afterKey: true,
        });
        await editor.finishComposingRegion();
      }
      return { lines: ["alpha", "beta gam"], caret: { line: 1, offset: 8 } };
    },
  },
  {
    name: "keyboard marks a word, then shortens it",
    lines: ["alpha", "beta gamma"],
    lineIndex: 1,
    async run(editor) {
      await editor.setComposingRegion([1, 5], [1, 10], { afterKey: true });
      await editor.compose("gamm");
      await editor.compose("gam");
      await assertComposedLines(editor, ["alpha", "beta gam"], "shortened");
      await editor.commitText("gam");
      return { lines: ["alpha", "beta gam"], caret: { line: 1, offset: 8 } };
    },
  },
  {
    name: "keyboard marks a word, then deletes with keys and shortens its word",
    lines: ["alpha", "beta gamma"],
    lineIndex: 1,
    async run(editor) {
      await editor.setComposingRegion([1, 5], [1, 10], { afterKey: true });
      // The browser has a composition on Android, so it reports the key as
      // composing, deletes the character itself and keeps the composition.
      const isLeftToBrowser = await editor.page.evaluate(() => {
        const didNotCancel = window.owner.refs.editor.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Backspace",
            code: "Backspace",
            keyCode: 8,
            isComposing: true,
            bubbles: true,
            cancelable: true,
            composed: true,
          }),
        );
        document.execCommand("delete");
        return didNotCancel;
      });
      assert.equal(isLeftToBrowser, true);
      await pause(editor.page);
      await assertComposedLines(editor, ["alpha", "beta gamm"], "deleted");
      await editor.compose("gamm");
      await editor.compose("gam");
      await editor.commitText("gam");
      return { lines: ["alpha", "beta gam"], caret: { line: 1, offset: 8 } };
    },
  },
  {
    name: "keyboard shortens a bold word after plain text",
    lines: ["alpha", [{ text: "beta " }, { ...BOLD, text: "gamma" }]],
    lineIndex: 1,
    async run(editor) {
      await editor.setComposingRegion([1, 5], [1, 10], { afterKey: true });
      await editor.compose("gamm");
      await editor.compose("gam");
      await editor.commitText("gam");
      assert.deepEqual(await editor.readContent(1), [
        { text: "beta " },
        { ...BOLD, text: "gam" },
      ]);
      return { lines: ["alpha", "beta gam"], caret: { line: 1, offset: 8 } };
    },
  },
  {
    name: "keyboard replaces a bold word after plain text",
    lines: ["alpha", [{ text: "beta " }, { ...BOLD, text: "gamma" }]],
    lineIndex: 1,
    async run(editor) {
      await editor.setComposingRegion([1, 5], [1, 10], { afterKey: true });
      await editor.compose("Delta");
      await editor.commitText("Delta");
      assert.deepEqual(await editor.readContent(1), [
        { text: "beta " },
        { ...BOLD, text: "Delta" },
      ]);
      return { lines: ["alpha", "beta Delta"], caret: { line: 1, offset: 10 } };
    },
  },
  {
    name: "keyboard marks the first letter of a bold word, then deletes it",
    lines: ["alpha", [{ text: "beta " }, { ...BOLD, text: "gamma" }]],
    lineIndex: 1,
    cursorPosition: 6,
    async run(editor) {
      await editor.setComposingRegion([1, 5], [1, 6], { afterKey: true });
      await editor.backspace();
      return { lines: ["alpha", "beta amma"], caret: { line: 1, offset: 5 } };
    },
  },
  {
    name: "keyboard shortens a word that is partly bold",
    lines: [
      "alpha",
      [{ text: "beta " }, { ...BOLD, text: "gam" }, { text: "ma" }],
    ],
    lineIndex: 1,
    async run(editor) {
      await editor.stopClock();
      await editor.setComposingRegion([1, 5], [1, 10], { afterKey: true });
      await editor.compose("gamm");
      await editor.backspace();
      await editor.compose("gam");
      await editor.compose("ga");
      assert.deepEqual(await editor.readContent(1), [
        { text: "beta " },
        { ...BOLD, text: "ga" },
      ]);
      return { lines: ["alpha", "beta ga"], caret: { line: 1, offset: 7 } };
    },
  },
  {
    name: "keyboard without composition: letters, then Backspace keys",
    lines: ["alpha", "beta gamma"],
    lineIndex: 1,
    async run(editor) {
      for (const letter of " xyz") {
        await editor.commitText(letter);
      }
      await editor.backspace();
      await editor.backspace();
      return {
        lines: ["alpha", "beta gamma x"],
        caret: { line: 1, offset: 12 },
      };
    },
  },
  // Recorded after Select all: the keyboard marks the selected text, then each
  // composing update replaces it.
  ...[
    { name: "every line", start: [0, 0], end: [2, 5], word: "New", rest: [] },
    {
      name: "every line, from the same first letter",
      start: [0, 0],
      end: [2, 5],
      word: "Fir",
      rest: [],
    },
    {
      name: "every line in Japanese",
      start: [0, 0],
      end: [2, 5],
      word: "ねを",
      updates: ["n", "ね", "ねw", "ねを"],
      rest: [],
    },
    {
      name: "an empty line and a letter",
      lines: ["", "Second", "Third"],
      start: [0, 0],
      end: [1, 1],
      word: "ok",
      after: "econd",
      rest: ["Third"],
    },
    {
      name: "a part of two lines",
      start: [0, 6],
      end: [1, 7],
      word: "xyz",
      before: "First ",
      after: "line there",
      rest: ["Third"],
    },
  ].map(
    ({
      name,
      lines = ["First line here", "Second line there", "Third"],
      start,
      end,
      word,
      updates = [...word].map((_, index) => word.slice(0, index + 1)),
      before = "",
      after = "",
      rest,
    }) => ({
      name: `keyboard types a word over ${name}`,
      agentName: "Android WebView",
      lines,
      lineIndex: 1,
      async run(editor) {
        await editor.select(start, end);
        await editor.setComposingRegion(start, end, { afterKey: true });
        for (const update of updates) {
          await editor.compose(update);
          await assertComposedLines(
            editor,
            [`${before}${update}${after}`, ...rest],
            update,
          );
        }
        await editor.commitText(word);
        assert.equal((await editor.readLineIds())[0], "line-1");
        return {
          lines: [`${before}${word}${after}`, ...rest],
          caret: { line: 0, offset: before.length + word.length },
        };
      },
    }),
  ),
  // Recorded from a keyboard that inserts letters and later corrects the word.
  ...[
    { name: "a tapped empty line", lines: ["One", "", "Three"], tap: true },
    { name: "a tapped empty first line", lines: ["", "Two"], tap: true },
    { name: "a loaded empty line", lines: ["One", "", "Three"], lineIndex: 1 },
    {
      name: "a line whose text was deleted",
      lines: ["One", "ab", "Three"],
      lineIndex: 1,
      async before(editor) {
        await editor.backspace();
        await editor.backspace();
      },
      knownOffset: 0,
    },
    {
      name: "an empty line reached with Down",
      lines: ["One", "", "Three"],
      lineIndex: 0,
      targetIndex: 1,
      async before(editor) {
        await editor.page.keyboard.press("ArrowDown");
        await waitForEditor(editor.page, 80);
      },
    },
    {
      name: "a new line",
      lines: ["One", "Three"],
      lineIndex: 0,
      targetIndex: 1,
      insertsLine: true,
      async before(editor) {
        await editor.page.keyboard.press("Enter");
        await waitForEditor(editor.page, 80);
      },
    },
    {
      name: "the end of a line after a variable",
      lines: ["One", [{ text: "Hi " }, VARIABLE], "Three"],
      lineIndex: 1,
      prefix: "Hi playerName",
    },
  ].map(
    ({
      name,
      lines,
      tap = false,
      lineIndex = tap ? lines.length - 1 : 0,
      targetIndex = tap ? lines.indexOf("") : lineIndex,
      insertsLine = false,
      prefix = "",
      knownOffset,
      before,
    }) => ({
      name: `keyboard corrects the first word in ${name}`,
      agentName: "Android WebView",
      lines,
      lineIndex,
      async run(editor) {
        if (tap) {
          await editor.tapLine(targetIndex);
        }
        await before?.(editor);
        await editor.typeAndCorrect("Helo", "Help", knownOffset);
        await editor.typeAndCorrect("wrld", "world");
        const text = `${prefix}Help world `;
        const expected = [...lines];
        expected.splice(targetIndex, insertsLine ? 0 : 1, text);
        return {
          lines: expected,
          caret: { line: targetIndex, offset: text.length },
        };
      },
    }),
  ),
  ...[true, false].map((isMarked) => ({
    name: `selecting every line while a word is ${isMarked ? "marked" : "composed"}`,
    agentName: "Android WebView",
    lines: ["First line here", "Second line there", "Third"],
    lineIndex: 1,
    async run(editor) {
      if (isMarked) {
        await editor.setComposingRegion([1, 12], [1, 17]);
      } else {
        await editor.compose("x");
        await editor.compose("xy");
      }
      await editor.page.evaluate((isComposing) => {
        for (const key of ["Control", "a"]) {
          window.owner.refs.editor.dispatchEvent(
            new KeyboardEvent("keydown", {
              key,
              isComposing,
              ctrlKey: true,
              bubbles: true,
              composed: true,
            }),
          );
        }
      }, isMarked);
      await editor.select([0, 0], [2, 5]);
      await editor.finishComposing(isMarked ? "there" : "xy");
      for (const text of ["ね", "ねw"]) {
        await editor.compose(text);
      }
      await editor.commitText("ねw");
      return { lines: ["ねw"], caret: { line: 0, offset: 2 } };
    },
  })),
  {
    name: "selecting back to the line above while a word is composed",
    agentName: "Android WebView",
    lines: ["First line here", "Second line ", "Third"],
    lineIndex: 1,
    async run(editor) {
      await editor.compose("t");
      await editor.compose("there");
      await editor.page.keyboard.press("Shift+ArrowUp");
      await editor.finishComposing("there");
      await editor.compose("か");
      await editor.compose("可");
      await editor.commitText("可");
      return {
        lines: ["First line here可", "Third"],
        caret: { line: 0, offset: 16 },
      };
    },
  },
  {
    name: "Down keeps its column across an empty line while a word is marked",
    agentName: "Android WebView",
    lines: ["One two three", "", "One two three"],
    lineIndex: 0,
    async run(editor) {
      await editor.setComposingRegion([0, 8], [0, 13]);
      await editor.page.evaluate(() => {
        const { editor } = window.owner.refs;
        const selection = editor.getRootNode().getSelection();
        for (const [key, ...move] of [
          ["ArrowLeft", "backward", "character"],
          ["ArrowRight", "forward", "character"],
          ["ArrowDown", "forward", "line"],
        ]) {
          editor.dispatchEvent(
            new KeyboardEvent("keydown", {
              key,
              isComposing: true,
              bubbles: true,
              composed: true,
            }),
          );
          selection.modify("move", ...move);
        }
      });
      await editor.finishComposing("three");
      await pause(editor.page);
      await editor.page.keyboard.press("ArrowDown");
      await editor.commitText("x");
      return {
        lines: ["One two three", "", "One two threex"],
        caret: { line: 2, offset: 14 },
      };
    },
  },
  {
    // The mark ends before the page hears about the moved caret.
    name: "moving the caret while a word is marked",
    agentName: "Android WebView",
    lines: ["First line here", "Second line there", "Third"],
    lineIndex: 0,
    async run(editor) {
      await editor.setComposingRegion([0, 11], [0, 15]);
      await editor.page.evaluate(() => {
        const { editor } = window.owner.refs;
        editor.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "ArrowDown",
            isComposing: true,
            bubbles: true,
            composed: true,
          }),
        );
        const text = editor.children[1].querySelector(
          "span[data-lexical-text]",
        ).firstChild;
        editor.getRootNode().getSelection().setPosition(text, 6);
        window.composingRegion = undefined;
        editor.dispatchEvent(
          new CompositionEvent("compositionend", {
            bubbles: true,
            composed: true,
            data: "here",
          }),
        );
      });
      await pause(editor.page);
      await editor.commitText("x");
      return {
        lines: ["First line here", "Secondx line there", "Third"],
        caret: { line: 1, offset: 7 },
      };
    },
  },
  ...[
    { name: "a letter and a line break", start: [0, 2], text: "Onok" },
    { name: "a line break", start: [0, 3], text: "Oneok" },
  ].map(({ name, start, text }) => ({
    name: `keyboard types a word over ${name} selected backward`,
    agentName: "Android WebView",
    lines: ["One", "", "Three"],
    lineIndex: 1,
    async run(editor) {
      await editor.select(start, [1, 0]);
      await editor.page.evaluate(() => {
        const selection = window.owner.refs.editor.getRootNode().getSelection();
        const { startContainer, startOffset, endContainer, endOffset } =
          selection.getRangeAt(0);
        selection.setBaseAndExtent(
          endContainer,
          endOffset,
          startContainer,
          startOffset,
        );
      });
      await pause(editor.page);
      await editor.compose("o");
      await editor.compose("ok");
      await editor.commitText("ok");
      return {
        lines: [text, "Three"],
        caret: { line: 0, offset: text.length },
      };
    },
  })),
  {
    name: "keyboard replaces a selection made with Shift+Right from an empty line",
    agentName: "Android WebView",
    lines: ["One", "", "Three"],
    lineIndex: 0,
    async run(editor) {
      await editor.tapLine(1);
      await editor.page.keyboard.press("Shift+ArrowRight");
      await editor.page.keyboard.press("Shift+ArrowRight");
      await pause(editor.page);
      const selectionStart = await editor.readKeyboardOffset();
      await editor.deleteWithKeyboard();
      assert.deepEqual(await editor.readKeyboardOffset(), selectionStart);
      await editor.typeAndCorrect("Oj", "OK");
      return { lines: ["One", "OK hree"], caret: { line: 1, offset: 3 } };
    },
  },
  {
    // In front of the invisible character, a keyboard takes the caret to be
    // inside a word and stops correcting the words typed there.
    name: "a tap leaves the caret behind the empty line's invisible character",
    agentName: "Android WebView",
    lines: ["One", "", "Three"],
    lineIndex: 0,
    async run(editor) {
      await editor.tapLine(1);
      assert.deepEqual(await editor.readKeyboardOffset(), {
        line: 1,
        offset: 1,
      });
      await editor.typeAndCorrect("Teh", "The");
      return { lines: ["One", "The ", "Three"], caret: { line: 1, offset: 4 } };
    },
  },
  // A keyboard that deleted the last text of a line does not know the invisible
  // character that the editor puts there, so it goes with the next insertion.
  ...[
    { name: "the last letter", lines: ["a", "Two"] },
    { name: "in an empty first line", lines: ["", "Two"] },
    {
      name: "with a key in an empty first line",
      lines: ["", "Two"],
      hasKey: true,
    },
    { name: "a letter it just composed", lines: ["", "Two"], word: "k" },
  ].flatMap(({ name, lines, word, hasKey = false }) =>
    ["composes", "inserts and corrects"].map((action) => ({
      name: `keyboard deletes ${name}, then ${action} a word`,
      agentName: "Android WebView",
      lines,
      lineIndex: 1,
      async run(editor) {
        await editor.tapLine(0);
        if (word) {
          await editor.compose(word);
          await editor.commitText(word);
        }
        await (hasKey ? editor.backspace() : editor.deleteWithKeyboard());
        if (action === "composes") {
          await editor.compose("T");
          await editor.compose("The");
          await editor.commitText("The");
          await editor.commitText(" ");
        } else {
          await editor.typeAndCorrect("Teh", "The", 0);
        }
        assert.deepEqual(await editor.readKeyboardOffset(), {
          line: 0,
          offset: 4,
        });
        return { lines: ["The ", "Two"], caret: { line: 0, offset: 4 } };
      },
    })),
  ),
  // The keyboard reads the text again after a selection is gone.
  ...["key", "input"].map((source) => ({
    name: `keyboard deletes a selection of all lines with a delete ${source}, then inserts and corrects a word`,
    agentName: "Android WebView",
    lines: ["One", "Two"],
    lineIndex: 1,
    async run(editor) {
      await editor.select([0, 0], [1, 3]);
      await (source === "key"
        ? editor.backspace()
        : editor.deleteWithKeyboard());
      await editor.typeAndCorrect("Helo", "Help");
      return { lines: ["Help "], caret: { line: 0, offset: 5 } };
    },
  })),
  {
    name: "keyboard empties a line, adds a line, then inserts and corrects a word",
    agentName: "Android WebView",
    lines: ["One", "", "Three"],
    lineIndex: 0,
    async run(editor) {
      await editor.tapLine(1);
      await editor.commitText("k");
      await editor.deleteWithKeyboard();
      await editor.sendInput("insertParagraph");
      await editor.typeAndCorrect("Helo", "Help");
      return {
        lines: ["One", "", "Help ", "Three"],
        caret: { line: 2, offset: 5 },
      };
    },
  },
  {
    name: "Backspace, letters and Delete in tapped empty lines",
    agentName: "Android WebView",
    lines: ["One", "", "", "Four"],
    lineIndex: 0,
    async run(editor) {
      await editor.tapLine(2);
      await editor.backspace();
      await editor.commitText("a");
      await editor.backspace();
      await editor.tapLine(0);
      await editor.tapLine(1);
      await editor.deleteForward();
      return { lines: ["One", "Four"], caret: { line: 1, offset: 0 } };
    },
  },
  {
    name: "letters inside and over a word composed in an empty line",
    agentName: "Android WebView",
    lines: ["One", "", "Three"],
    lineIndex: 1,
    async run(editor) {
      for (const text of ["w", "wo", "wor"]) {
        await editor.compose(text);
      }
      await editor.commitText("wor");
      await editor.page.keyboard.press("ArrowLeft");
      await editor.commitText("a");
      await editor.page.keyboard.press("Shift+ArrowLeft");
      await editor.page.keyboard.press("Shift+ArrowLeft");
      await pause(editor.page);
      await editor.commitText("e");
      return { lines: ["One", "wer", "Three"], caret: { line: 1, offset: 2 } };
    },
  },
  ...[
    {
      name: "an empty line reached with Down",
      line: "",
      lineIndex: 0,
      async before(editor) {
        await editor.page.keyboard.press("ArrowDown");
        await pause(editor.page);
      },
    },
    {
      name: "the end of a line after a variable",
      line: [{ text: "Hi " }, VARIABLE],
      prefix: "Hi playerName",
    },
  ].flatMap(({ name, line, lineIndex = 1, prefix = "", before }) => [
    {
      name: `the variable menu opens in ${name}`,
      agentName: "Android WebView",
      lines: ["One", line, "Three"],
      lineIndex,
      async run(editor) {
        await editor.page.evaluate(() => {
          window.owner.mentionTargets = [{ id: "score", label: "score" }];
        });
        await before?.(editor);
        await editor.commitText("/");
        assert.equal(
          await editor.page.evaluate(
            () => window.owner.refs.mentionMenu.open === true,
          ),
          true,
          "the variable menu is open",
        );
        await editor.page.evaluate(() => {
          window.owner.refs.mentionMenu.dispatchEvent(
            new CustomEvent("item-click", { detail: { index: 0 } }),
          );
        });
        await pause(editor.page);
        await editor.commitText("ok");
        const text = `${prefix}score ok`;
        return {
          lines: ["One", text, "Three"],
          caret: { line: 1, offset: text.length },
        };
      },
    },
    {
      name: `text copied from ${name} has no invisible characters`,
      agentName: "Android WebView",
      lines: ["One", line, "Three"],
      lineIndex,
      async run(editor) {
        await before?.(editor);
        await editor.commitText("a");
        await editor.commitText("b");
        await editor.select([0, 0], [2, 5]);
        const copied = await editor.page.evaluate(() => {
          const clipboardData = new DataTransfer();
          window.owner.refs.editor.dispatchEvent(
            new ClipboardEvent("copy", {
              clipboardData,
              bubbles: true,
              cancelable: true,
              composed: true,
            }),
          );
          return Object.fromEntries(
            [...clipboardData.types].map((type) => [
              type,
              clipboardData.getData(type),
            ]),
          );
        });
        const lines = ["One", `${prefix}ab`, "Three"];
        assert.equal(copied["text/plain"], lines.join("\n"));
        assert.ok(copied["application/x-lexical-editor"]);
        for (const [type, text] of Object.entries(copied)) {
          assert.ok(!text.includes("\u200b"), `${type}: ${text}`);
        }
        await editor.commitText("c");
        return { lines: ["c"], caret: { line: 0, offset: 1 } };
      },
    },
  ]),
  ...[false, true].map((isSelected) => ({
    name: `Backspace deletes a ${isSelected ? "selected " : ""}letter and keeps the variable before it`,
    agentName: "Android WebView",
    lines: ["One", [VARIABLE, { text: "cd" }], "Three"],
    lineIndex: 1,
    async run(editor) {
      await editor.page.keyboard.press("ArrowLeft");
      if (isSelected) {
        await editor.page.keyboard.press("Shift+ArrowLeft");
      }
      await editor.page.keyboard.press("Backspace");
      await pause(editor.page);
      return {
        lines: ["One", "playerNamed", "Three"],
        caret: { line: 1, offset: 10 },
      };
    },
  })),
  // The keyboard stays open only while the caret is in editable text.
  ...[
    {
      name: "a variable at the line end",
      line: [{ text: "Hi " }, VARIABLE],
      text: "Hi ",
    },
    {
      name: "a variable and the space before it",
      line: [{ text: "Hi " }, VARIABLE],
      presses: 2,
      text: "Hi",
    },
    { name: "the only variable of a line", line: [VARIABLE], text: "" },
    {
      name: "one of two variables",
      line: [VARIABLE, VARIABLE],
      text: "playerName",
    },
    {
      name: "a letter behind a variable at the line end",
      line: [{ text: "Hi " }, VARIABLE, { text: "a" }],
      text: "Hi playerName",
    },
    {
      name: "the variable before typed text",
      line: [{ text: "Hi " }, VARIABLE],
      typed: "ab",
      presses: 2,
      text: "Hiab",
      offset: 2,
    },
    {
      name: "only the vowel mark of a Thai letter",
      line: [VARIABLE, { text: "\u0e01\u0e34" }],
      text: "playerName\u0e01",
    },
  ].map(({ name, line, typed = "", presses = 1, text, offset }) => ({
    name: `the Backspace key deletes ${name}`,
    agentName: "Android WebView",
    lines: ["One", line, "Three"],
    lineIndex: 1,
    async run(editor) {
      for (const letter of typed) {
        await editor.commitText(letter);
      }
      for (let step = 0; step < typed.length; step += 1) {
        await editor.page.keyboard.press("ArrowLeft");
        await pause(editor.page);
      }
      for (let press = 0; press < presses; press += 1) {
        await editor.backspace();
      }
      return {
        lines: ["One", text, "Three"],
        caret: { line: 1, offset: offset ?? text.length },
      };
    },
  })),
  ...["backspace", "deleteWithKeyboard", "deleteSurroundingText"].flatMap(
    (action) =>
      [
        {
          name: "a letter behind a variable",
          line: [{ text: "Hi " }, VARIABLE, { text: "a" }],
          prefix: "Hi playerName",
        },
        // The invisible character was there before the letter, so the keyboard
        // knows it.
        {
          name: "a letter it just typed behind a variable",
          line: [{ text: "Hi " }, VARIABLE],
          typed: "x",
          prefix: "Hi playerName",
        },
        // A delete input for the second letter also deletes the invisible
        // character, so the keyboard does not know the next one.
        {
          name: "a word it just typed behind a variable",
          line: [{ text: "Hi " }, VARIABLE],
          typed: "xyz",
          prefix: "Hi playerName",
        },
        // An emoji takes two positions, so the caret moves.
        {
          name: "an emoji behind a variable",
          line: [{ text: "Hi " }, VARIABLE, { text: "\u{1F600}" }],
          length: 2,
          prefix: "Hi playerName",
        },
        { name: "the only letter of a line", line: "a", prefix: "" },
        // The caret goes to the end of the line before, which is also empty.
        {
          name: "an empty line behind another",
          line: "",
          rest: [""],
          prefix: "",
        },
        {
          name: "a variable behind text",
          line: [{ text: "Hi " }, VARIABLE],
          prefix: "Hi ",
        },
        {
          name: "one of two variables",
          line: [VARIABLE, VARIABLE],
          prefix: "playerName",
        },
        { name: "the only variable of a line", line: [VARIABLE], prefix: "" },
        {
          name: "the empty line below a variable",
          line: [{ text: "Hi " }, VARIABLE],
          rest: [""],
          prefix: "Hi playerName",
        },
      ].map(({ name, line, rest = [], typed = "", length, prefix }) => ({
        name: `keyboard deletes ${name}, then corrects a word (${action})`,
        agentName: "Android WebView",
        lines: ["One", line, ...rest],
        lineIndex: 1 + rest.length,
        async run(editor) {
          for (const letter of typed) {
            await editor.commitText(letter);
          }
          for (let step = 1; step < typed.length; step += 1) {
            await editor[action]();
          }
          const knownOffset = await editor.deleteAndCount(action, length);
          await editor.typeAndCorrect("Helo", "Help", knownOffset);
          await editor.typeAndCorrect("wrld", "world");
          const text = `${prefix}Help world `;
          return {
            lines: ["One", text],
            caret: { line: 1, offset: text.length },
          };
        },
      })),
  ),
  // For the keyboard, a variable is the name on its chip.
  ...[true, false].flatMap((isComposed) =>
    [
      { place: "at the line end", rest: "" },
      { place: "in front of other text", rest: " and more" },
    ].flatMap(({ place, rest }) =>
      [
        undefined,
        "backspace",
        "deleteWithKeyboard",
        "deleteSurroundingText",
      ].map((action) => ({
        name: `keyboard ${isComposed ? "composes" : "inserts and corrects"} a word right behind a variable ${place} (${action ?? "nothing deleted"})`,
        agentName: "Android WebView",
        lines: [
          [
            { text: "Hi " },
            VARIABLE,
            ...(action || rest
              ? [{ text: `${action ? "c" : ""}${rest}` }]
              : []),
          ],
        ],
        lineIndex: 0,
        cursorPosition: `Hi playerName${action ? "c" : ""}`.length,
        async run(editor) {
          if (action) {
            await editor[action]();
          }
          await editor.continueWord("world", { isComposed });
          return {
            lines: [`Hi playerNameworld ${rest}`],
            caret: { line: 0, offset: "Hi playerNameworld ".length },
          };
        },
      })),
    ),
  ),
  ...["development", "production"].flatMap((build) =>
    [
      {
        name: "a variable",
        line: [{ text: "Hi " }, VARIABLE],
        text: "Hi playerName",
        shorter: ["One", "Hi "],
      },
      { name: "an empty line", line: "", text: "", shorter: ["One"] },
    ].flatMap(({ name, line, text, shorter }) => [
      {
        name: `Return deletes an invisible character behind ${name} first (${build})`,
        agentName: "Android WebView",
        lines: ["One", line],
        lineIndex: 1,
        build,
        async run(editor) {
          await editor.deleteAndReturn();
          await editor.commitText("Two");
          // The page saves each change and keeps an Undo step for it.
          assert.ok(
            await editor.page.evaluate(
              (content) =>
                window.lineChanges.every(
                  (lines) =>
                    lines[1]?.id === "line-2" &&
                    JSON.stringify(lines[1].actions.dialogue.content) ===
                      content,
                ),
              JSON.stringify(
                typeof line === "string" ? [{ text: line }] : line,
              ),
            ),
            `${name}: no change without it is reported`,
          );
          return {
            lines: ["One", text, "Two"],
            caret: { line: 2, offset: 3 },
          };
        },
      },
      {
        name: `Backspace behind ${name}, then Return (${build})`,
        agentName: "Android WebView",
        lines: ["One", line],
        lineIndex: 1,
        build,
        async run(editor) {
          await editor.deleteSurroundingText();
          await waitForEditor(editor.page, 110);
          await editor.pressReturn();
          await editor.commitText("Two");
          return {
            lines: [...shorter, "Two"],
            caret: { line: shorter.length, offset: 3 },
          };
        },
      },
    ]),
  ),
  // SwiftKey also deletes a space in front of a punctuation mark.
  ...["development", "production"].flatMap((build) =>
    [".", "?!", "。"].flatMap((text) =>
      [
        { name: "at the line end", rest: "" },
        { name: "in front of other text", rest: " and more" },
      ].map(({ name, rest }) => ({
        name: `"${text}" deletes an invisible character behind a variable ${name} first (${build})`,
        agentName: "Android WebView",
        lines: [[{ text: "Hi " }, VARIABLE, ...(rest ? [{ text: rest }] : [])]],
        lineIndex: 0,
        cursorPosition: "Hi playerName".length,
        build,
        async run(editor) {
          await editor.deleteSurroundingText(1, { text });
          await waitForEditor(editor.page, 40);
          await editor.commitText(" ok");
          return {
            lines: [`Hi playerName${text} ok${rest}`],
            caret: { line: 0, offset: `Hi playerName${text} ok`.length },
          };
        },
      })),
    ),
  ),
  {
    name: "keyboard deletes one of two variables, then the other one",
    agentName: "Android WebView",
    lines: [[VARIABLE, VARIABLE]],
    lineIndex: 0,
    async run(editor) {
      await editor.deleteSurroundingText();
      const { dom } = await editor.read();
      assert.deepEqual(dom, ["playerName"]);
      assert.equal(
        await editor.page.evaluate(() => window.isCaretLost),
        false,
        "Android keeps the keyboard open",
      );
      await editor.deleteSurroundingText();
      await editor.commitText("x");
      return { lines: ["x"], caret: { line: 0, offset: 1 } };
    },
  },
  ...[
    { name: "behind text", start: "Hi " },
    { name: "at the line start", start: "" },
  ].map(({ name, start }) => ({
    name: `keyboard deletes a variable ${name} with its invisible character`,
    agentName: "Android WebView",
    lines: [
      [...(start ? [{ text: start }] : []), VARIABLE, { text: "and more" }],
    ],
    lineIndex: 0,
    cursorPosition: `${start}playerName`.length,
    async run(editor) {
      await editor.deleteSurroundingText();
      await waitForEditor(editor.page, 110);
      const text = await editor.page.evaluate(
        () => window.owner.refs.editor.children[0].textContent,
      );
      assert.equal(text, `${start}and more`);
      await editor.commitText("x");
      return {
        lines: [`${start}xand more`],
        caret: { line: 0, offset: start.length + 1 },
      };
    },
  })),
  {
    name: "keyboard types behind a variable after a tap there",
    agentName: "Android WebView",
    lines: ["One", [{ text: "Hi " }, VARIABLE, { text: " and more" }]],
    lineIndex: 0,
    async run(editor) {
      const { page } = editor;
      const chip = await page.locator(".mention-chip").boundingBox();
      await page.touchscreen.tap(
        chip.x + chip.width + 1,
        chip.y + chip.height / 2,
      );
      await waitForEditor(page, 40);
      const changeCount = await page.evaluate(() => window.lineChanges.length);
      assert.equal(changeCount, 0, "a tap changes no line");
      await editor.deleteSurroundingText(1, { text: "." });
      await waitForEditor(page, 40);
      await editor.commitText("k");
      return {
        lines: ["One", "Hi playerName.k and more"],
        caret: { line: 1, offset: "Hi playerName.k".length },
      };
    },
  },
  // The place of the deleted character can be in another variable by then.
  ...[
    { name: "another variable", rest: [{ text: " " }, VARIABLE] },
    { name: "a longer text", rest: [{ text: " and more and more" }] },
  ].flatMap(({ name, rest }) => {
    const restText = rest.map(({ text }) => text ?? "playerName").join("");
    return [
      { action: "types a point behind", next: { text: "." }, text: "." },
      { action: "deletes", next: undefined, text: undefined },
    ]
      .flatMap((step) =>
        [false, true].map((isNewWebView) => ({ ...step, isNewWebView })),
      )
      .map(({ action, next, text, isNewWebView }) => ({
        name: `keyboard ${action} a variable in front of ${name}${isNewWebView ? ", new WebView" : ""}`,
        agentName: "Android WebView",
        lines: [[{ text: "Hi " }, VARIABLE, ...rest], [VARIABLE]],
        lineIndex: 0,
        cursorPosition: "Hi playerName".length,
        async run(editor) {
          await editor.deleteSurroundingText(1, next, { isNewWebView });
          await waitForEditor(editor.page, 110);
          await editor.commitText("x");
          const start = text ? `Hi playerName${text}x` : "Hi x";
          return {
            lines: [`${start}${restText}`, "playerName"],
            caret: { line: 0, offset: start.length },
          };
        },
      }));
  }),
  // The caret has no text beside the variable then.
  ...[
    { name: "in front of a variable", before: [] },
    { name: "between two variables", before: [VARIABLE] },
  ].flatMap(({ name, before }) =>
    [false, true].map((isNewWebView) => ({
      name: `keyboard deletes the only letter ${name}${isNewWebView ? ", new WebView" : ""}`,
      agentName: "Android WebView",
      lines: ["One", [...before, { text: "a" }, VARIABLE]],
      lineIndex: 1,
      cursorPosition: before.length * "playerName".length + 1,
      async run(editor) {
        await editor.deleteSurroundingText(1, undefined, { isNewWebView });
        await waitForEditor(editor.page, 110);
        const isCaretLost = await editor.page.evaluate(
          () => window.isCaretLost,
        );
        assert.equal(isCaretLost, false);
        await editor.commitText("x");
        const start = before.length > 0 ? "playerNamex" : "x";
        return {
          lines: ["One", `${start}playerName`],
          caret: { line: 1, offset: start.length },
        };
      },
    })),
  ),
  {
    name: "keyboard deletes a variable and types while the page is busy",
    agentName: "Android WebView",
    lines: ["One", [{ text: "Hi " }, VARIABLE, { text: " " }, VARIABLE]],
    lineIndex: 1,
    cursorPosition: "Hi playerName".length,
    async run(editor) {
      await editor.deleteSurroundingText(
        1,
        { text: "x" },
        { isPageBusy: true },
      );
      await waitForEditor(editor.page, 110);
      return {
        lines: ["One", "Hi x playerName"],
        caret: { line: 1, offset: 4 },
      };
    },
  },
  {
    name: "keyboard deletes the only letter, then the editor loses the focus at once",
    agentName: "Android WebView",
    lines: ["One", [{ text: "a" }, VARIABLE]],
    lineIndex: 1,
    cursorPosition: 1,
    async run(editor) {
      await editor.deleteSurroundingText(1, "blur", { isPageBusy: true });
      await waitForEditor(editor.page, 110);
      const isFocused = await editor.page.evaluate(() => {
        const { editor } = window.owner.refs;
        return editor.getRootNode().activeElement === editor;
      });
      assert.equal(isFocused, false);
      await editor.tapLine(0);
      await editor.commitText("x");
      return {
        lines: ["Onex", "playerName"],
        caret: { line: 0, offset: 4 },
      };
    },
  },
  // Another editor of the project adds a line, or changes this one, before the
  // Return that takes the delete back.
  ...[
    { name: "a new line", isNew: true },
    { name: "a new line at once", isNew: true, isPageBusy: true },
    { name: "a change of the line's actions", isNew: false },
  ].map(({ name, isNew, isPageBusy }) => ({
    name: `Return deletes an invisible character, then ${name} arrives`,
    agentName: "Android WebView",
    lines: ["One", [{ text: "Hi " }, VARIABLE]],
    lineIndex: 1,
    async run(editor) {
      const lines = await editor.page.evaluate(() => window.owner.lines);
      const [first, second] = lines;
      const background = { resourceId: "sky" };
      const nextLines = isNew
        ? [
            {
              id: "remote",
              actions: { dialogue: { content: [{ text: "New" }] } },
            },
            ...lines,
          ]
        : [first, { ...second, actions: { ...second.actions, background } }];
      await editor.deleteSurroundingText(
        1,
        [{ set: { lines: nextLines } }, { key: "Enter", keyCode: 13 }],
        { isPageBusy },
      );
      await waitForEditor(editor.page, 110);
      await editor.commitText("Two");
      const { snapshot, reports } = await editor.page.evaluate(() => ({
        snapshot: window.linesSnapshot,
        reports: window.lineChanges,
      }));
      assert.deepEqual(snapshot, lines, "autosave sees no deletion");
      assert.ok(reports.length > 0);
      for (const report of reports) {
        const hiLine = report.find(({ id }) => id === "line-2");
        assert.deepEqual(hiLine.actions.dialogue, second.actions.dialogue);
        if (isNew) {
          assert.equal(report[0].id, "remote");
        } else {
          assert.deepEqual(hiLine.actions.background, background);
        }
      }
      const texts = [...(isNew ? ["New"] : []), "One", "Hi playerName", "Two"];
      return { lines: texts, caret: { line: texts.length - 1, offset: 3 } };
    },
  })),
  {
    name: "Return deletes an invisible character, then the names of variables arrive",
    agentName: "Android WebView",
    lines: [[VARIABLE], [{ text: "Hi " }, VARIABLE]],
    lineIndex: 1,
    async run(editor) {
      const mentionTargets = [{ id: "playerName", label: "playerName" }];
      await editor.deleteSurroundingText(1, [
        { set: { mentionTargets } },
        { key: "Enter", keyCode: 13 },
      ]);
      await waitForEditor(editor.page, 110);
      await editor.commitText("Two");
      return {
        lines: ["playerName", "Hi playerName", "Two"],
        caret: { line: 2, offset: 3 },
      };
    },
  },
  {
    name: "Return deletes an invisible character, then Undo replaces the lines",
    agentName: "Android WebView",
    lines: ["One", [{ text: "Hi " }, VARIABLE]],
    lineIndex: 1,
    async run(editor) {
      const [first, second] = await editor.page.evaluate(
        () => window.owner.lines,
      );
      const dialogue = { content: [{ text: "Undone" }] };
      await editor.deleteSurroundingText(1, [
        { undoneLines: [first, { ...second, actions: { dialogue } }] },
        { key: "Enter", keyCode: 13 },
      ]);
      await waitForEditor(editor.page, 110);
      await editor.commitText("Two");
      return {
        lines: ["One", "Und", "Twoone"],
        caret: { line: 2, offset: 3 },
      };
    },
  },
  {
    name: "Backspace deletes a variable, then the page changes the line's actions",
    agentName: "Android WebView",
    lines: ["One", [{ text: "Hi " }, VARIABLE]],
    lineIndex: 1,
    async run(editor) {
      const [first, second] = await editor.page.evaluate(
        () => window.owner.lines,
      );
      const background = { resourceId: "sky" };
      const changed = {
        ...second,
        actions: { ...second.actions, background },
      };
      await editor.deleteSurroundingText(1, {
        set: { lines: [first, changed] },
      });
      await waitForEditor(editor.page, 110);
      const reports = await editor.page.evaluate(() => window.lineChanges);
      assert.equal(reports.length, 1);
      assert.deepEqual(reports[0][1].actions, {
        ...second.actions,
        dialogue: { ...second.actions.dialogue, content: [{ text: "Hi " }] },
        background,
      });
      return { lines: ["One", "Hi "], caret: { line: 1, offset: 3 } };
    },
  },
  {
    name: "the Backspace key deletes a variable just before Return",
    agentName: "Android WebView",
    lines: ["One", [{ text: "Hi " }, VARIABLE]],
    lineIndex: 1,
    async run(editor) {
      await Promise.all([editor.backspace(), editor.pressReturn()]);
      await editor.commitText("Two");
      return { lines: ["One", "Hi ", "Two"], caret: { line: 2, offset: 3 } };
    },
  },
  // The editor reports such a delete a moment later. No edit may overtake it.
  {
    name: "keyboard deletes a variable and types a letter at once",
    agentName: "Android WebView",
    lines: ["One", [{ text: "Hi " }, VARIABLE]],
    lineIndex: 1,
    async run(editor) {
      await editor.deleteSurroundingText();
      await editor.commitText("y");
      await editor.commitText("o");
      return { lines: ["One", "Hi yo"], caret: { line: 1, offset: 5 } };
    },
  },
  {
    name: "keyboard deletes a variable and the text before it without a pause",
    agentName: "Android WebView",
    lines: ["One", [{ text: "Hi " }, VARIABLE]],
    lineIndex: 1,
    async run(editor) {
      await editor.deleteSurroundingText();
      await editor.deleteWithKeyboard();
      await editor.deleteWithKeyboard();
      return { lines: ["One", "H"], caret: { line: 1, offset: 1 } };
    },
  },
  {
    name: "keyboard deletes a variable just before the editor loses the focus",
    agentName: "Android WebView",
    lines: ["One", [{ text: "Hi " }, VARIABLE]],
    lineIndex: 1,
    async run(editor) {
      await editor.deleteSurroundingText(1, "blur");
      await waitForEditor(editor.page, 110);
      const { changed } = await editor.read();
      assert.deepEqual(changed, ["One", "Hi "]);
      await editor.page.evaluate(() => {
        window.owner.enterTextMode({ lineId: "line-2", cursorPosition: -1 });
      });
      await editor.commitText("x");
      return { lines: ["One", "Hi x"], caret: { line: 1, offset: 4 } };
    },
  },
  {
    name: "keyboard deletes a variable just before a tap on another line",
    agentName: "Android WebView",
    lines: ["One", [{ text: "Hi " }, VARIABLE]],
    lineIndex: 1,
    async run(editor) {
      await editor.deleteSurroundingText();
      await editor.tapLine(0);
      await editor.commitText("x");
      return { lines: ["Onex", "Hi "], caret: { line: 0, offset: 4 } };
    },
  },
  // The keyboard is told when the caret goes to another place, and reads the text
  // again when the editor gets the focus. It then counts the invisible character.
  ...[
    { name: "the caret goes to another line", lineIndex: 0 },
    { name: "the caret goes away and comes back", caret: [1, 2] },
    { name: "the editor gets the focus back", isBlurred: true },
  ].map(({ name, lineIndex = 1, caret, isBlurred = false }) => ({
    name: `keyboard deletes a letter, ${name}, then it corrects a word`,
    agentName: "Android WebView",
    lines: [
      "a",
      [{ text: "Hi " }, VARIABLE, ...(lineIndex === 1 ? [{ text: "a" }] : [])],
    ],
    lineIndex,
    async run(editor) {
      await editor.deleteWithKeyboard();
      if (caret) {
        await editor.select(caret, caret);
      }
      await editor.page.evaluate((isBlurred) => {
        if (isBlurred) {
          window.owner.blurEditor();
        }
        window.owner.enterTextMode({ lineId: "line-2", cursorPosition: -1 });
      }, isBlurred);
      await waitForEditor(editor.page, 80);
      await editor.typeAndCorrect("Helo", "Help");
      const text = "Hi playerNameHelp ";
      return {
        lines: [lineIndex === 1 ? "a" : "", text],
        caret: { line: 1, offset: text.length },
      };
    },
  })),
  {
    name: "letters typed after a rewritten, partly bold word stay bold",
    agentName: "Android WebView",
    lines: ["One", [{ text: "Plain bo" }, { text: "ld", ...BOLD }], "Three"],
    lineIndex: 1,
    async run(editor) {
      await editor.setComposingRegion([1, 6], [1, 10]);
      await editor.compose("bolde");
      await pause(editor.page);
      await editor.compose("r");
      await editor.commitText("r");
      assert.deepEqual(await editor.readContent(1), [
        { text: "Plain bo" },
        { text: "lder", ...BOLD },
      ]);
      return {
        lines: ["One", "Plain bolder", "Three"],
        caret: { line: 1, offset: 12 },
      };
    },
  },
  {
    name: "deleting the variable before typed text",
    agentName: "Android WebView",
    lines: ["One", [{ text: "Hi " }, VARIABLE], "Three"],
    lineIndex: 1,
    async run(editor) {
      await editor.commitText("a");
      await editor.commitText("b");
      await editor.page.keyboard.press("ArrowLeft");
      await editor.page.keyboard.press("ArrowLeft");
      await editor.backspace();
      await editor.commitText("c");
      return {
        lines: ["One", "Hi cab", "Three"],
        caret: { line: 1, offset: 4 },
      };
    },
  },
  // The word that a keyboard composes must not end up in the variable's name.
  ...[
    { name: "in plain text", line: "One two", cursorPosition: 4 },
    {
      name: "between a variable and text",
      line: [{ text: "Hi " }, VARIABLE, { text: " there" }],
      cursorPosition: 13,
    },
    {
      name: "between a variable and bold text",
      line: [{ text: "Hi " }, VARIABLE, { text: "there", ...BOLD }],
      cursorPosition: 13,
    },
    {
      name: "before a variable at the line start",
      line: [VARIABLE, { text: " there" }],
      cursorPosition: 0,
    },
    {
      name: "between two variables",
      line: [VARIABLE, VARIABLE, { text: "x" }],
      cursorPosition: 10,
    },
    {
      name: "after a variable at the line end",
      line: [{ text: "Hi " }, VARIABLE],
      cursorPosition: 13,
    },
  ].map(({ name, line, cursorPosition }) => ({
    name: `composing words ${name}`,
    agentName: "Android WebView",
    build: "production",
    lines: ["Top", line, "Three"],
    lineIndex: 1,
    cursorPosition,
    async run(editor) {
      const [, text] = (await editor.read()).lines;
      for (const word of ["new", "word"]) {
        for (let length = 1; length <= word.length; length += 1) {
          await editor.compose(word.slice(0, length));
        }
        await editor.commitText(word);
        await editor.commitText(" ");
      }
      return {
        lines: [
          "Top",
          `${text.slice(0, cursorPosition)}new word ${text.slice(cursorPosition)}`,
          "Three",
        ],
        caret: { line: 1, offset: cursorPosition + 9 },
      };
    },
  })),
  {
    name: "composing a word after a variable from the menu",
    agentName: "Android WebView",
    build: "production",
    lines: ["Top", "Hi , welcome", "Three"],
    lineIndex: 1,
    cursorPosition: 3,
    async run(editor) {
      await editor.openVariableMenu();
      await editor.closeVariableMenu("item-click");
      await editor.compose("n");
      await editor.compose("new");
      await editor.commitText("new");
      return {
        lines: ["Top", "Hi scorenew, welcome", "Three"],
        caret: { line: 1, offset: 11 },
      };
    },
  },
  // The next edit can arrive before the browser is done with a rewrite.
  ...[
    {
      name: "a space",
      edits: [{ text: " " }],
      line: "beta gamm ",
    },
    {
      name: "another rewrite",
      edits: [{ text: "alpha\n\nbeta gam", isComposing: true }],
      line: "beta gam",
    },
    {
      name: "another rewrite, its text and a space",
      edits: [
        { text: "alpha\n\nbeta gam", isComposing: true },
        { text: "alpha\n\nbeta gam" },
        { text: " " },
      ],
      line: "beta gam ",
    },
    {
      name: "a new word",
      edits: [{ text: "xy", isComposing: true }, { text: "xy" }],
      line: "beta gammxy",
    },
  ].flatMap(({ name, edits, line }) =>
    ["development", "production"].map((build) => ({
      name: `keyboard rewrites two lines and sends ${name} at once (${build})`,
      agentName: "Android WebView",
      build,
      lines: ["alpha", "beta gamma", "delta"],
      lineIndex: 1,
      async run(editor) {
        await editor.setComposingRegion([0, 0], [1, 10]);
        await editor.sendTogether([
          { text: "alpha\n\nbeta gamm", isComposing: true },
          ...edits,
        ]);
        assert.deepEqual(await editor.readLineIds(), [
          "line-1",
          "line-2",
          "line-3",
        ]);
        return {
          lines: ["alpha", line, "delta"],
          caret: { line: 1, offset: line.length },
        };
      },
    })),
  ),
  ...["First\nSecond\n", "First\nSecond", "First\n\nSecond"].map((text) => ({
    name: `keyboard deletes the last line's text: ${JSON.stringify(text)}`,
    agentName: "Android WebView",
    lines: ["First", [{ text: "Second", ...BOLD }], "x"],
    lineIndex: 2,
    async run(editor) {
      await editor.setComposingRegion([0, 0], [2, 1]);
      await editor.compose(text);
      assert.deepEqual(await editor.readLineIds(), [
        "line-1",
        "line-2",
        "line-3",
      ]);
      assert.deepEqual(await editor.readContent(1), [
        { text: "Second", ...BOLD },
      ]);
      return {
        lines: ["First", "Second", ""],
        caret: { line: 2, offset: 0 },
      };
    },
  })),
  ...[
    { name: "with a capital letter", text: "PlayerName\u200b is here" },
    { name: "with a correction", text: "Player nome\u200b is here" },
    { name: "and deletes a letter", text: "PlayerName\u200b is her" },
  ].map(({ name, text }) => ({
    name: `keyboard writes a variable's name ${name}`,
    agentName: "Android WebView",
    lines: ["One", [VARIABLE, { text: " is here" }], "Three"],
    lineIndex: 1,
    async run(editor) {
      await editor.setComposingRegion([0, 0], [1, 19]);
      await editor.compose(`One\n\n${text}`);
      await editor.commitText("!");
      const nextText = `${text.slice(text.indexOf(" is"))}!`;
      assert.deepEqual(await editor.readContent(1), [
        VARIABLE,
        { text: nextText },
      ]);
      return {
        lines: ["One", `playerName${nextText}`, "Three"],
        caret: { line: 1, offset: 10 + nextText.length },
      };
    },
  })),
  // The keyboard deletes the word it composes with an empty composition. The
  // caret must stay there.
  ...[
    {
      name: "between a variable and text",
      line: [{ text: "Hi " }, VARIABLE, { text: " there" }],
      cursorPosition: 13,
    },
    {
      name: "between a variable and bold text",
      line: [{ text: "Hi " }, VARIABLE, { text: "there", ...BOLD }],
      cursorPosition: 13,
    },
    {
      name: "between two variables",
      line: [VARIABLE, VARIABLE, { text: "x" }],
      cursorPosition: 10,
    },
  ].map(({ name, line, cursorPosition }) => ({
    name: `deleting the word composed ${name}`,
    agentName: "Android WebView",
    build: "production",
    lines: ["Top", line, "Three"],
    lineIndex: 1,
    cursorPosition,
    async run(editor) {
      const [, text] = (await editor.read()).lines;
      for (const word of ["k", "kk", "k", ""]) {
        await editor.compose(word);
      }
      await editor.commitText("!");
      return {
        lines: [
          "Top",
          `${text.slice(0, cursorPosition)}!${text.slice(cursorPosition)}`,
          "Three",
        ],
        caret: { line: 1, offset: cursorPosition + 1 },
      };
    },
  })),
  {
    name: "keyboard deletes the space after a variable",
    agentName: "Android WebView",
    lines: ["One", [{ text: "x" }, VARIABLE, { text: " there" }], "Three"],
    lineIndex: 1,
    cursorPosition: 12,
    async run(editor) {
      await editor.setComposingRegion([1, 0], [1, 13]);
      await editor.compose("xplayerName\u200b");
      await editor.commitText("!");
      return {
        lines: ["One", "xplayerName!there", "Three"],
        caret: { line: 1, offset: 12 },
      };
    },
  },
  {
    name: "a new word that starts like the text the keyboard rewrote",
    agentName: "Android WebView",
    lines: ["alpha", "beta x", "Three"],
    lineIndex: 1,
    async run(editor) {
      await editor.setComposingRegion([0, 0], [1, 6]);
      await editor.compose("alpha\n\nbeta ");
      await editor.compose("alpha");
      await editor.commitText("alpha");
      return {
        lines: ["alpha", "beta alpha", "Three"],
        caret: { line: 1, offset: 10 },
      };
    },
  },
  // The word follows the line's invisible character, so the caret inside the word
  // is one place further in the page than in the text.
  ...["touch", "pointer"].flatMap((inputMode) =>
    [
      {
        action: "typing",
        async run(editor) {
          await editor.commitText("x");
          return { lines: ["abxcd"], offset: 3 };
        },
      },
      {
        action: "typing over a selection",
        async run(editor) {
          await editor.page.keyboard.press("Shift+ArrowRight");
          await editor.commitText("x");
          return { lines: ["abxd"], offset: 3 };
        },
      },
      {
        action: "pasting two lines",
        async run(editor) {
          await editor.paste("x\ny");
          return { lines: ["abx", "ycd"], offset: 1 };
        },
      },
      {
        action: "reloading the lines, then typing",
        async run(editor) {
          await editor.page.evaluate(() => window.owner.hardRefresh());
          await waitForEditor(editor.page, 80);
          await editor.commitText("x");
          return { lines: ["abxcd"], offset: 3 };
        },
      },
    ].flatMap(({ action, run }) =>
      [true, false].map((isComposing) => ({
        name: `${action} inside a word that was ${isComposing ? "composed" : "typed"} in an empty line (${inputMode})`,
        inputMode,
        lines: ["One", "", "Three"],
        lineIndex: 1,
        async run(editor) {
          await editor.tapLine(1);
          if (isComposing) {
            await editor.compose("ab");
            await editor.compose("abcd");
            await editor.commitText("abcd");
          } else {
            for (const letter of "abcd") {
              await editor.commitText(letter);
            }
          }
          await editor.page.keyboard.press("ArrowLeft");
          await editor.page.keyboard.press("ArrowLeft");
          await pause(editor.page);
          const { lines, offset } = await run(editor);
          return {
            lines: ["One", ...lines, "Three"],
            caret: { line: lines.length, offset },
          };
        },
      })),
    ),
  ),
  // Down leaves the caret behind the line's invisible character, so the letters
  // follow it.
  {
    name: "closing the variable menu in a line with an invisible character",
    agentName: "Android WebView",
    lines: ["One", "", "Three"],
    lineIndex: 0,
    async run(editor) {
      await editor.page.keyboard.press("ArrowDown");
      await pause(editor.page);
      for (const letter of "ab xy") {
        await editor.commitText(letter);
      }
      await editor.page.keyboard.press("ArrowLeft");
      await editor.page.keyboard.press("ArrowLeft");
      await editor.openVariableMenu();
      await editor.closeVariableMenu("close");
      await editor.commitText("!");
      return {
        lines: ["One", "ab /!xy", "Three"],
        caret: { line: 1, offset: 5 },
      };
    },
  },
  {
    name: "Delete before a variable in a line with an invisible character",
    agentName: "Android WebView",
    lines: ["One", "", "Three"],
    lineIndex: 0,
    async run(editor) {
      await editor.page.keyboard.press("ArrowDown");
      await pause(editor.page);
      for (const letter of "ab ") {
        await editor.commitText(letter);
      }
      await editor.openVariableMenu();
      await editor.closeVariableMenu("item-click");
      await editor.page.keyboard.press("Home");
      for (let step = 0; step < 3; step += 1) {
        await editor.page.keyboard.press("ArrowRight");
        await pause(editor.page);
      }
      await editor.commitText("c");
      await editor.page.keyboard.press("ArrowLeft");
      await editor.deleteForward();
      return {
        lines: ["One", "ab score ", "Three"],
        caret: { line: 1, offset: 3 },
      };
    },
  },
];

const fixtures = {
  development: await createSceneEditorBrowserFixture(),
  production: await createSceneEditorBrowserFixture({ isProduction: true }),
};
try {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const [agentName, userAgent] of Object.entries(USER_AGENTS)) {
      for (const scenario of SCENARIOS) {
        if (scenario.agentName && scenario.agentName !== agentName) {
          continue;
        }
        const editor = await openEditor(browser, userAgent, scenario);
        const label = `${agentName}: ${scenario.name}`;
        const { lines, caret } = await scenario.run(editor);
        await assertCommitted(editor, lines, caret, label);
        console.log(`${label} passed`);
        await editor.page.close();
      }
    }
  } finally {
    await browser.close();
  }
} finally {
  await fixtures.development.close();
  await fixtures.production.close();
}
