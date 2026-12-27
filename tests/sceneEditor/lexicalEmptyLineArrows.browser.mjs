// TXT-003: an empty line holds one invisible character. One arrow key, or one
// press of the keyboard toolbar's arrows, leaves the line in either direction.
import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { createSceneEditorBrowserFixture } from "../support/sceneEditorBrowser.js";

const ARABIC = ["سلام", "مرحبا"];
const VARIABLE = { reference: { resourceId: "playerName" } };

// `|` is where the caret lands after the keys. The case then types there.
const KEY_CASES = [
  {
    name: "Return, Left",
    lines: ["abc"],
    keys: ["Enter", "ArrowLeft"],
    expected: ["abc|", ""],
  },
  {
    name: "Return, Right",
    lines: ["abc", "de"],
    keys: ["Enter", "ArrowRight"],
    expected: ["abc", "", "|de"],
  },
  {
    name: "Return, Shift+Left",
    lines: ["abc"],
    keys: ["Enter", "Shift+ArrowLeft"],
    expected: ["abc|"],
  },
  {
    // The variable is not selected, so it stays.
    name: "empty line after a variable, Shift+Left, Backspace",
    lines: [[VARIABLE], ""],
    lineIndex: 1,
    keys: ["Shift+ArrowLeft", "Backspace"],
    expected: ["{playerName}|"],
  },
  {
    name: "Return after a variable, Shift+Left, Backspace",
    lines: [[{ text: "Hi " }, VARIABLE]],
    keys: ["Enter", "Shift+ArrowLeft", "Backspace"],
    expected: ["Hi {playerName}|"],
  },
  {
    name: "loaded empty line, Left",
    lines: ["abc", ""],
    lineIndex: 1,
    keys: ["ArrowLeft"],
    expected: ["abc|", ""],
  },
  {
    name: "loaded empty line, Right",
    lines: ["", "abc"],
    keys: ["ArrowRight"],
    expected: ["", "|abc"],
  },
  {
    name: "two empty lines, Left",
    lines: ["abc", "", "", "de"],
    lineIndex: 3,
    cursorPosition: 0,
    keys: ["ArrowLeft", "ArrowLeft", "ArrowLeft"],
    expected: ["abc|", "", "", "de"],
  },
  {
    name: "two empty lines, Right",
    lines: ["abc", "", "", "de"],
    keys: ["ArrowRight", "ArrowRight", "ArrowRight"],
    expected: ["abc", "", "", "|de"],
  },
  {
    name: "Down to an empty line and Up keep the column",
    lines: ["abc", "", "de"],
    keys: ["ArrowDown", "ArrowUp"],
    expected: ["abc|", "", "de"],
  },
  {
    name: "right to left: Return, Right",
    direction: "rtl",
    lines: ARABIC,
    keys: ["Enter", "ArrowRight"],
    expected: [`${ARABIC[0]}|`, "", ARABIC[1]],
  },
  {
    name: "right to left: Return, Left",
    direction: "rtl",
    lines: ARABIC,
    keys: ["Enter", "ArrowLeft"],
    expected: [ARABIC[0], "", `|${ARABIC[1]}`],
  },
];

// Option+Up and Option+Down move by paragraph only in the engines' macOS builds.
const MACOS_KEY_CASES = [
  {
    name: "Return, Option+Up",
    lines: ["abc"],
    keys: ["Enter", "Alt+ArrowUp"],
    expected: ["|abc", ""],
  },
  {
    name: "loaded empty line, Option+Down",
    lines: ["", "abc"],
    keys: ["Alt+ArrowDown"],
    expected: ["", "abc|"],
  },
];

// The toolbar's left arrow moves backward in the text in both directions.
const TOOLBAR_CASES = [
  {
    name: "Return, toolbar left",
    lines: ["abc"],
    keys: ["Enter", "arrow-left"],
    expected: ["abc|", ""],
  },
  {
    name: "Return, toolbar right",
    lines: ["abc", "de"],
    keys: ["Enter", "arrow-right"],
    expected: ["abc", "", "|de"],
  },
  {
    name: "right to left: Return, toolbar left",
    direction: "rtl",
    lines: ARABIC,
    keys: ["Enter", "arrow-left"],
    expected: [`${ARABIC[0]}|`, "", ARABIC[1]],
  },
];

// iOS 16 has no `getComposedRanges`, so the page cannot read the caret.
const HIDDEN_CARET_CASES = [
  {
    name: "hidden caret: Return, Left",
    isCaretHidden: true,
    lines: ["abc"],
    keys: ["Enter", "ArrowLeft"],
    expected: ["abc|", ""],
  },
];

const pressToolbarArrow = (page, actionId) =>
  page.evaluate((actionId) => {
    const { handleToolbarItemPointerDown, handleToolbarItemPointerUp } =
      window.fixtureModule;
    let repeatState;
    const deps = {
      render: () => {},
      store: {
        clearArrowRepeatState: () => {
          repeatState = undefined;
        },
        clearPressedActionId: () => {},
        selectArrowRepeatState: () => repeatState,
        selectPressedActionId: () => undefined,
        setArrowRepeatState: (nextState) => {
          repeatState = nextState;
        },
        setPressedActionId: () => {},
      },
    };
    const payload = {
      _event: {
        currentTarget: { dataset: { actionId } },
        preventDefault: () => {},
        stopPropagation: () => {},
      },
    };
    handleToolbarItemPointerDown(deps, payload);
    handleToolbarItemPointerUp(deps, payload);
  }, actionId);

const runCase = async (browser, label, mode, scenario) => {
  const { page, errors } = await fixture.newPage(browser);
  await page.evaluate(
    ({ mode, scenario }) => {
      document.documentElement.dataset.rvnInputMode = mode;
      document.documentElement.dir = scenario.direction ?? "ltr";
      if (scenario.isCaretHidden) {
        delete Selection.prototype.getComposedRanges;
      }
      window.owner.lines = scenario.lines.map((line, index) => ({
        id: `line-${index + 1}`,
        actions: {
          dialogue: {
            content: typeof line === "string" ? [{ text: line }] : line,
          },
        },
      }));
      window.owner.enterTextMode({
        lineId: `line-${(scenario.lineIndex ?? 0) + 1}`,
        cursorPosition: scenario.cursorPosition ?? -1,
      });
    },
    { mode, scenario },
  );
  await page.waitForTimeout(50);
  for (const key of scenario.keys) {
    if (key.startsWith("arrow-")) {
      await pressToolbarArrow(page, key);
    } else {
      await page.keyboard.press(key);
    }
    await page.waitForTimeout(50);
  }
  await page.keyboard.type("x");
  await page.waitForTimeout(50);
  await page.keyboard.type("y");
  await page.waitForTimeout(50);
  const text = await page.evaluate(() =>
    window.owner
      .getLinesSnapshot()
      .map((line) =>
        line.actions.dialogue.content
          .map((item) =>
            item.reference ? `{${item.reference.resourceId}}` : item.text,
          )
          .join(""),
      ),
  );
  assert.deepEqual(
    text,
    scenario.expected.map((line) => line.replace("|", "xy")),
    label,
  );
  assert.deepEqual(errors, [], label);
  await page.close();
  console.log(`${label}: passed`);
};

const fixture = await createSceneEditorBrowserFixture({
  entryPoint: "tests/support/sceneEditorKeyboardToolbar.entry.js",
});
try {
  for (const [engineName, engine] of Object.entries({ chromium, webkit })) {
    const browser = await engine.launch({ headless: true });
    try {
      for (const mode of ["touch", "pointer"]) {
        for (const scenario of [
          ...KEY_CASES,
          ...(process.platform === "darwin" ? MACOS_KEY_CASES : []),
          ...(mode === "touch" ? TOOLBAR_CASES : []),
          ...(mode === "touch" && engineName === "webkit"
            ? HIDDEN_CARET_CASES
            : []),
        ]) {
          await runCase(
            browser,
            `${engineName}: ${mode} ${scenario.name}`,
            mode,
            scenario,
          );
        }
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await fixture.close();
}
