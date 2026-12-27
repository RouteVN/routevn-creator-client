// Replays iPad software keyboards. Their edit reaches the page as a beforeinput
// a few milliseconds after the keydown.
//
// TXT-B018: event order and timestamps from iPadOS 17.5. Keyboard events
// reported timeStamp=0, followed by a beforeinput with a positive timestamp.
// TXT-B025: keyboards that rewrite letters, recorded on iPadOS 27.0, and
// Backspace keys that follow each other within a second.
import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { createSceneEditorBrowserFixture } from "../support/sceneEditorBrowser.js";

const CODE_BY_KEY = { " ": "Space", Backspace: "Backspace", Enter: "Enter" };
const KEY_CODE_BY_KEY = { Backspace: 8, Enter: 13 };

// Returns whether the page cancelled the key.
async function keyboardEvent(page, type, key) {
  return page.evaluate(
    ({ type, key, code, keyCode }) => {
      const event = new KeyboardEvent(type, {
        key,
        code,
        keyCode,
        which: keyCode,
        bubbles: true,
        composed: true,
        cancelable: true,
      });
      Object.defineProperty(event, "timeStamp", { value: 0 });
      window.owner.refs.editor.dispatchEvent(event);
      return event.defaultPrevented;
    },
    {
      type,
      key,
      code: CODE_BY_KEY[key] ?? `Key${key.toUpperCase()}`,
      keyCode: KEY_CODE_BY_KEY[key] ?? key.toUpperCase().charCodeAt(0),
    },
  );
}

// The input's target range ends at the caret, which these cases keep at the end
// of the last line, and covers the characters it deletes or replaces.
async function beforeInput(
  page,
  data,
  { inputType = "insertText", replaces = 0 } = {},
) {
  return page.evaluate(
    ({ data, inputType, replaces }) => {
      const root = window.owner.refs.editor;
      const text = [...root.querySelectorAll("p")]
        .at(-1)
        .querySelector("span").lastChild;
      const target = new StaticRange({
        startContainer: text,
        startOffset: text.length - replaces,
        endContainer: text,
        endOffset: text.length,
      });
      // WebKit puts a replacement's text in dataTransfer, not in data.
      const isReplacement = inputType === "insertReplacementText";
      const event = new InputEvent("beforeinput", {
        inputType,
        data: isReplacement ? null : data,
        bubbles: true,
        composed: true,
        cancelable: true,
      });
      if (isReplacement) {
        const dataTransfer = new DataTransfer();
        dataTransfer.setData("text/plain", data);
        Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
      }
      Object.defineProperty(event, "timeStamp", { value: performance.now() });
      Object.defineProperty(event, "getTargetRanges", {
        value: () => [target],
      });
      root.dispatchEvent(event);
      return event.defaultPrevented;
    },
    { data, inputType, replaces },
  );
}

async function assertContentAndCaret(page, lines, label) {
  const actual = await page.evaluate(() => ({
    lines: window.owner
      .getLinesSnapshot()
      .map((line) =>
        line.actions.dialogue.content.map((item) => item.text).join(""),
      ),
    isCaretInLastLine:
      window.owner.getNativeLineSelectionContext()?.lineId ===
      window.owner.getLinesSnapshot().at(-1).id,
    start: window.owner.getNativeLineSelectionContext()?.start,
    end: window.owner.getNativeLineSelectionContext()?.end,
  }));
  const caret = lines.at(-1).length;
  assert.deepEqual(
    actual,
    { lines, isCaretInLastLine: true, start: caret, end: caret },
    label,
  );
}

async function enterEmptyLine(page, mode) {
  await page.evaluate((mode) => {
    document.documentElement.dataset.rvnInputMode = mode;
    window.owner.lines = [
      { id: "line-1", actions: { dialogue: { content: [{ text: "" }] } } },
    ];
    window.owner.enterTextMode({ lineId: "line-1", cursorPosition: 0 });
  }, mode);
  await page.waitForTimeout(50);
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
}

async function assertNativeTypingAndReload(page, lines, label) {
  await page.clock.resume();
  await page.keyboard.type(" X");
  const expected = [...lines.slice(0, -1), `${lines.at(-1)} X`];
  await assertContentAndCaret(
    page,
    expected,
    `${label}: subsequent native typing`,
  );
  const reloaded = await page.evaluate(() => {
    const saved = window.owner.getLinesSnapshot();
    window.owner.loadLines(saved);
    return window.owner
      .getLinesSnapshot()
      .map((line) =>
        line.actions.dialogue.content.map((item) => item.text).join(""),
      );
  });
  assert.deepEqual(
    reloaded,
    expected,
    `${label}: serialized text survives reload`,
  );
}

// WebKit in touch editing is the iOS keyboard, whose edits the editor waits
// for. Elsewhere a printable key inserts at once if no beforeinput came with it.
async function checkDelayedTyping(page, { mode, waitsForInput, label }) {
  await enterEmptyLine(page, mode);

  let expected = "";
  for (const [index, key] of [..."hello hi yay"].entries()) {
    await keyboardEvent(page, "keydown", key);
    // Run timers registered by the key before delivering the matching
    // beforeinput, as observed in the native iPad trace.
    await page.clock.runFor(30);
    await assertContentAndCaret(
      page,
      [waitsForInput ? expected : expected + key],
      `${label}: key ${index}`,
    );
    expected += key;
    assert.equal(await beforeInput(page, key), true);
    await keyboardEvent(page, "keyup", key);
    await assertContentAndCaret(
      page,
      [expected],
      `${label}: delayed input ${index} must insert ${JSON.stringify(key)} once`,
    );
  }

  if (!waitsForInput) {
    // A missing beforeinput must not reserve that letter forever. After the
    // duplicate window expires, a same-letter input without keydown is new.
    await keyboardEvent(page, "keydown", "y");
    await page.clock.runFor(30);
    await keyboardEvent(page, "keyup", "y");
    expected += "y";
    await assertContentAndCaret(
      page,
      [expected],
      `${label}: standalone fallback`,
    );
    await page.clock.runFor(300);
  }
  assert.equal(await beforeInput(page, "y"), true);
  expected += "y";
  await assertContentAndCaret(
    page,
    [expected],
    `${label}: input without a key`,
  );
  await assertNativeTypingAndReload(page, [expected], label);
}

const insert = (data) => ({ data });
const remove = (count) =>
  Array.from({ length: count }, () => ({
    inputType: "deleteContentBackward",
    replaces: 1,
  }));
const removeWord = (length) => ({
  inputType: "deleteWordBackward",
  replaces: length,
});
const replace = (length, data) => ({
  inputType: "insertReplacementText",
  replaces: length,
  data,
});
const letters = (text) => [...text].map((key) => [key, insert(key)]);

// Each key is followed by the edits the iPad keyboard sent for it.
const RECORDED_TYPING = [
  {
    name: "Vietnamese Telex",
    keys: [
      ...letters("Chu"),
      ["s", ...remove(1), insert("ú")],
      ...letters("ng to"),
      ["o", ...remove(1), insert("ô")],
      ...letters("i d"),
      ["d", ...remove(1), insert("đ")],
      ...letters("a"),
      ["x", ...remove(1), insert("ã")],
      ...letters(" nha"),
      ["a", ...remove(1), insert("â")],
      ["j", ...remove(1), insert("ậ")],
      ...letters("n"),
    ],
    lines: ["Chúng tôi đã nhận"],
  },
  {
    name: "Vietnamese Telex, several letters at once",
    keys: [...letters("chuong"), ["w", ...remove(4), insert("ương")]],
    lines: ["chương"],
  },
  {
    name: "Vietnamese Telex, the first letter of a line",
    keys: [...letters("d"), ["d", ...remove(1), insert("đ")], ...letters("i")],
    lines: ["đi"],
  },
  {
    name: "Vietnamese VNI",
    keys: [
      ...letters("chu"),
      ["1", ...remove(1), insert("ú")],
      ...letters("ng to"),
      ["6", ...remove(1), insert("ô")],
      ...letters("i"),
    ],
    lines: ["chúng tôi"],
  },
  {
    // The delete takes the letter off the keyboard's copy of the word, so the
    // tone that follows replaces one letter.
    name: "Vietnamese Telex after a correction",
    keys: [
      ...letters("chuu"),
      ["Backspace", ...remove(1)],
      ["s", ...remove(1), insert("ú")],
    ],
    lines: ["chú"],
  },
  {
    name: "Vietnamese Telex, a new line after a word",
    keys: [
      ...letters("chu"),
      ["Enter", { inputType: "insertParagraph" }],
      ...letters("sa"),
    ],
    lines: ["chu", "sa"],
  },
  {
    name: "Korean",
    keys: [
      ["ㅎ", insert("ㅎ")],
      ["ㅏ", ...remove(1), insert("하")],
      ["ㄴ", ...remove(1), insert("한")],
      ["ㄱ", insert("ㄱ")],
      ["ㅜ", ...remove(1), insert("구")],
      ["ㄱ", ...remove(1), insert("국")],
    ],
    lines: ["한국"],
  },
  {
    name: "Korean, taking back a letter of a syllable",
    keys: [
      ["ㅁ", insert("ㅁ")],
      ["ㅏ", ...remove(1), insert("마")],
      ["ㄹ", ...remove(1), insert("말")],
      ["Backspace", ...remove(1), insert("마")],
    ],
    lines: ["마"],
  },
  {
    name: "English autocorrect",
    keys: [...letters("I saw teh"), [" ", replace(3, "the"), insert(" ")]],
    lines: ["I saw the "],
  },
  {
    name: "English double-space full stop",
    keys: [...letters("Hello "), [" ", replace(1, "."), insert(" ")]],
    lines: ["Hello. "],
  },
  {
    name: "holding the delete key",
    keys: [
      ...letters("my good friend"),
      ["Backspace", ...remove(1)],
      ["Backspace", removeWord(5)],
      ["Backspace", removeWord(5)],
    ],
    lines: ["my "],
  },
];

async function checkRecordedTyping(page, { keys, lines, label }) {
  await enterEmptyLine(page, "touch");
  for (const [index, [key, ...edits]] of keys.entries()) {
    const step = `${label}: key ${index} ${JSON.stringify(key)}`;
    // The keyboard leaves a cancelled key out of its copy of the text.
    assert.equal(
      await keyboardEvent(page, "keydown", key),
      false,
      `${step} must reach the keyboard`,
    );
    await page.clock.runFor(5);
    for (const { data, ...options } of edits) {
      assert.equal(await beforeInput(page, data, options), true, step);
    }
    await keyboardEvent(page, "keyup", key);
    await page.clock.runFor(45);
  }
  await assertContentAndCaret(page, lines, label);
  await assertNativeTypingAndReload(page, lines, label);
}

const BOLD = { textStyle: { fontWeight: "bold" } };
const VARIABLE = { reference: { resourceId: "playerName" } };

async function openLines(page, { lines, lineIndex = 0, cursorPosition = -1 }) {
  await page.evaluate(
    ({ lines, lineIndex, cursorPosition }) => {
      document.documentElement.dataset.rvnInputMode = "touch";
      window.owner.mentionTargets = [{ id: "playerName", label: "Player" }];
      window.owner.lines = lines.map((line, index) => ({
        id: `line-${index + 1}`,
        actions: {
          dialogue: {
            content: typeof line === "string" ? [{ text: line }] : line,
          },
        },
      }));
      window.owner.enterTextMode({
        lineId: `line-${lineIndex + 1}`,
        cursorPosition,
      });
    },
    { lines, lineIndex, cursorPosition },
  );
  // The editor places the caret again in the next frames.
  await page.waitForTimeout(50);
  await page.evaluate(async () => {
    for (let frame = 0; frame < 3; frame += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
  });
}

// Selects from [line, offset] to [line, offset] in lines of plain text.
async function selectText(page, start, end) {
  await page.evaluate(
    ({ start, end }) => {
      const findPoint = ([lineIndex, offset]) => {
        const line = window.owner.refs.editor.children[lineIndex];
        return [
          document.createTreeWalker(line, NodeFilter.SHOW_TEXT).nextNode(),
          offset,
        ];
      };
      getSelection().setBaseAndExtent(...findPoint(start), ...findPoint(end));
    },
    { start, end },
  );
  await page.waitForTimeout(50);
}

// The editor joins lines and deletes selections, variables and line breaks from
// the keydown. Each Backspace after that has to delete a character of its own.
const QUICK_BACKSPACES = [
  {
    name: "after joining two lines",
    lines: ["alpha", "beta"],
    lineIndex: 1,
    cursorPosition: 0,
    presses: 3,
    expected: ["alpbeta"],
    caret: 3,
  },
  {
    name: "after deleting a selected word",
    lines: ["alpha beta"],
    selection: [
      [0, 6],
      [0, 10],
    ],
    presses: 3,
    expected: ["alph"],
    caret: 4,
  },
  {
    name: "after deleting a selection across lines",
    lines: ["alpha", "beta"],
    selection: [
      [0, 2],
      [1, 2],
    ],
    presses: 2,
    expected: ["ata"],
    caret: 1,
  },
  {
    name: "after deleting a variable",
    lines: [[{ text: "Hello" }, VARIABLE, { text: "!" }]],
    cursorPosition: "HelloPlayer".length,
    presses: 3,
    expected: ["Hel!"],
    caret: 3,
  },
  {
    name: "after deleting a soft line break",
    lines: ["one\ntwo"],
    cursorPosition: 4,
    presses: 3,
    expected: ["otwo"],
    caret: 1,
  },
  {
    name: "after deleting the first letter after bold text",
    lines: [[{ ...BOLD, text: "one" }, { text: "d" }]],
    presses: 3,
    expected: ["o"],
    caret: 1,
  },
  {
    name: "held across lines",
    lines: ["alpha", "be", "ga"],
    lineIndex: 2,
    isHeld: true,
    presses: 8,
    expected: ["alp"],
    caret: 3,
  },
];

async function checkQuickBackspaces(
  page,
  { selection, presses, isHeld = false, expected, caret, label, ...options },
) {
  await openLines(page, options);
  if (selection) {
    await selectText(page, ...selection);
  }
  for (let index = 0; index < presses; index += 1) {
    await page.keyboard.down("Backspace");
    if (!isHeld) {
      await page.keyboard.up("Backspace");
    }
    await page.waitForTimeout(isHeld ? 30 : 100);
  }
  await page.keyboard.up("Backspace");
  const actual = await page.evaluate(() => {
    const lines = window.owner.getLinesSnapshot();
    const selection = window.owner.getNativeLineSelectionContext();
    return {
      lines: lines.map((line) =>
        line.actions.dialogue.content
          .map((item) => item.text ?? `{${item.reference.resourceId}}`)
          .join(""),
      ),
      caretLine: lines.findIndex((line) => line.id === selection?.lineId),
      start: selection?.start,
      end: selection?.end,
    };
  });
  assert.deepEqual(
    actual,
    { lines: expected, caretLine: 0, start: caret, end: caret },
    label,
  );
}

// A key can follow before the next frame, so the caret has to be in its place
// at once.
async function checkCaretAfterVariable(page, { isFromMenu = false, label }) {
  await openLines(page, {
    lines: [[{ text: "Hello" }, VARIABLE, { text: "!" }]],
    cursorPosition: "HelloPlayer".length,
  });
  const actual = await page.evaluate((isFromMenu) => {
    const { owner } = window;
    if (isFromMenu) {
      const variable = owner.refs.editor.querySelector(
        "[data-rvn-reference-key]",
      );
      owner.referenceMenuTarget = { nodeKey: variable.dataset.rvnReferenceKey };
      owner.handleSelectionMenuItemClick({
        detail: { id: "remove-reference" },
      });
    } else {
      owner.refs.editor.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Backspace",
          code: "Backspace",
          keyCode: 8,
          bubbles: true,
          composed: true,
          cancelable: true,
        }),
      );
    }
    const { start, end } = owner.getNativeLineSelectionContext();
    return { text: owner.refs.editor.textContent, start, end };
  }, isFromMenu);
  assert.deepEqual(actual, { text: "Hello!", start: 5, end: 5 }, label);
}

// The keyboard has to see this key as well, to delete from its own copy.
async function checkFirstLetterBackspace(page, { lines, label }) {
  await openLines(page, { lines });
  assert.equal(
    await keyboardEvent(page, "keydown", "Backspace"),
    false,
    `${label}: Backspace must reach the keyboard`,
  );
}

const fixture = await createSceneEditorBrowserFixture();
try {
  for (const [name, engine] of Object.entries({ chromium, webkit })) {
    const browser = await engine.launch({ headless: true });
    const run = async (label, check) => {
      const { page, errors } = await fixture.newPage(browser);
      await check(page);
      assert.deepEqual(errors, [], label);
      console.log(`${label}: passed`);
      await page.close();
    };
    try {
      for (const mode of ["touch", "pointer"]) {
        const label = `${name}: ${mode} delayed typing and repeated letters`;
        await run(label, (page) =>
          checkDelayedTyping(page, {
            mode,
            waitsForInput: name === "webkit" && mode === "touch",
            label,
          }),
        );
      }
      for (const { name: position, ...scenario } of QUICK_BACKSPACES) {
        const label = `${name}: quick Backspaces ${position}`;
        await run(label, (page) =>
          checkQuickBackspaces(page, { ...scenario, label }),
        );
      }
      for (const isFromMenu of [false, true]) {
        const label = `${name}: caret after deleting a variable ${isFromMenu ? "from its menu" : "with Backspace"}`;
        await run(label, (page) =>
          checkCaretAfterVariable(page, { isFromMenu, label }),
        );
      }
      if (name !== "webkit") continue;
      for (const [position, line] of Object.entries({
        "bold text": [{ ...BOLD, text: "one" }, { text: "d" }],
        "a soft line break": "one\nd",
      })) {
        const label = `${name}: Backspace on the first letter after ${position}`;
        await run(label, (page) =>
          checkFirstLetterBackspace(page, { lines: [line], label }),
        );
      }
      for (const { name: typing, ...recording } of RECORDED_TYPING) {
        const label = `${name}: ${typing}`;
        await run(label, (page) =>
          checkRecordedTyping(page, { ...recording, label }),
        );
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await fixture.close();
}
