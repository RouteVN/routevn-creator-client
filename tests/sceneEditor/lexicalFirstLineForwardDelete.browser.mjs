// Delete in a first line that has no text keeps that line and its actions,
// and brings the next line's text into it, as Delete does at the end of any
// line. Lexical removes a line whose text was all deleted, and the next line
// takes its place.
import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { createSceneEditorBrowserFixture } from "../support/sceneEditorBrowser.js";

const pressTimes = async (page, key, times) => {
  for (let i = 0; i < times; i++) await page.keyboard.press(key);
};

// The ways a first line ends up with no text.
const EMPTY_FIRST_LINES = [
  { name: "a first line created empty", first: [] },
  {
    name: "a first line emptied with Backspace",
    first: [{ text: "Hello" }],
    cursorPosition: 5,
    empty: (page) => pressTimes(page, "Backspace", 5),
  },
  {
    name: "a first line emptied with Delete",
    first: [{ text: "Hello" }],
    empty: (page) => pressTimes(page, "Delete", 5),
  },
  {
    name: "a first line emptied by deleting its selected text",
    first: [{ text: "Hello" }],
    cursorPosition: 5,
    empty: async (page) => {
      await page.keyboard.down("Shift");
      await pressTimes(page, "ArrowLeft", 5);
      await page.keyboard.up("Shift");
      await page.keyboard.press("Backspace");
    },
  },
];

const input = (inputType) => (page) =>
  page.evaluate((inputType) => {
    window.owner.refs.editor.dispatchEvent(
      new InputEvent("beforeinput", {
        inputType,
        bubbles: true,
        cancelable: true,
        composed: true,
      }),
    );
  }, inputType);

// A key press as from a hardware keyboard, and the delete input a browser or
// a keyboard app sends instead.
const FORWARD_DELETES = {
  "the Delete key": (page) => page.keyboard.press("Delete"),
  "a forward delete input": input("deleteContentForward"),
};

const LINE_1 = { id: "line-1", control: "control-1", layout: "layout-1" };
const LINE_2 = { id: "line-2", background: "background-2" };
const LINE_3 = { id: "line-3" };

// The steps of a scenario: what the delete is pressed on, and the lines after
// each press.
const SCENARIOS = [
  ...EMPTY_FIRST_LINES.map((emptyFirstLine) => ({
    ...emptyFirstLine,
    second: "Second",
    steps: [
      [
        { ...LINE_1, text: "Second" },
        { ...LINE_3, text: "Third" },
      ],
      [
        { ...LINE_1, text: "econd" },
        { ...LINE_3, text: "Third" },
      ],
    ],
    typed: "Xecond",
  })),
  {
    name: "an emptied first line above an empty line",
    first: [{ text: "Hello" }],
    cursorPosition: 5,
    empty: (page) => pressTimes(page, "Backspace", 5),
    second: "",
    steps: [
      [
        { ...LINE_1, text: "" },
        { ...LINE_3, text: "Third" },
      ],
      [{ ...LINE_1, text: "Third" }],
    ],
    typed: "XThird",
  },
  {
    name: "holding Delete from the start of the first line's text",
    first: [{ text: "Hi" }],
    second: "Second",
    steps: [
      [
        { ...LINE_1, text: "i" },
        { ...LINE_2, text: "Second" },
        { ...LINE_3, text: "Third" },
      ],
      [
        { ...LINE_1, text: "" },
        { ...LINE_2, text: "Second" },
        { ...LINE_3, text: "Third" },
      ],
      [
        { ...LINE_1, text: "Second" },
        { ...LINE_3, text: "Third" },
      ],
    ],
    typed: "XSecond",
  },
  {
    name: "an emptied line that is the only line",
    first: [{ text: "Hello" }],
    cursorPosition: 5,
    empty: (page) => pressTimes(page, "Backspace", 5),
    onlyLine: true,
    steps: [[{ ...LINE_1, text: "" }], [{ ...LINE_1, text: "" }]],
    typed: "X",
  },
];

// Deleting a word or up to the line's end is left to Lexical. It keeps the
// first line as well.
const LEXICAL_FORWARD_DELETES = [
  "deleteWordForward",
  "deleteSoftLineForward",
  "deleteHardLineForward",
];

const openEditor = async (fixture, browser, scenario) => {
  const { page, errors } = await fixture.newPage(browser);
  const { first, second, onlyLine, cursorPosition } = scenario;
  await page.evaluate(
    (scenario) => {
      window.owner.lines = [
        {
          id: "line-1",
          actions: {
            control: { resourceId: "control-1", resourceType: "control" },
            dialogue: {
              ui: { resourceId: "layout-1" },
              mode: "adv",
              content: scenario.first,
            },
          },
        },
        ...(scenario.onlyLine
          ? []
          : [
              {
                id: "line-2",
                actions: {
                  background: { resourceId: "background-2" },
                  dialogue: {
                    content: scenario.second ? [{ text: scenario.second }] : [],
                  },
                },
              },
              {
                id: "line-3",
                actions: { dialogue: { content: [{ text: "Third" }] } },
              },
            ]),
      ];
      // The lines the page is told to save.
      window.reportedLines = undefined;
      window.owner.addEventListener("scene-lines-changed", (event) => {
        window.reportedLines = event.detail.lines.map((line) => line.id);
      });
      window.owner.enterTextMode({
        lineId: "line-1",
        cursorPosition: scenario.cursorPosition ?? 0,
      });
    },
    { first, second, onlyLine, cursorPosition },
  );
  await page.waitForTimeout(50);
  await scenario.empty?.(page);
  await page.waitForTimeout(50);
  return { page, errors };
};

const readLines = (page) =>
  page.evaluate(() =>
    window.owner.getLinesSnapshot().map((line) => {
      const { control, background, dialogue } = line.actions;
      const described = {
        id: line.id,
        text: dialogue.content.map((item) => item.text).join(""),
      };
      if (control) described.control = control.resourceId;
      if (dialogue.ui) described.layout = dialogue.ui.resourceId;
      if (background) described.background = background.resourceId;
      return described;
    }),
  );

const fixture = await createSceneEditorBrowserFixture();
try {
  for (const [name, engine] of Object.entries({ chromium, webkit })) {
    const browser = await engine.launch({ headless: true });
    try {
      for (const [deleteName, deleteForward] of Object.entries(
        FORWARD_DELETES,
      )) {
        for (const scenario of SCENARIOS) {
          const label = `${name}: ${deleteName}, ${scenario.name}`;
          const { page, errors } = await openEditor(fixture, browser, scenario);
          for (const [index, expectedLines] of scenario.steps.entries()) {
            const linesBefore = (await readLines(page)).length;
            await deleteForward(page);
            await page.waitForTimeout(40);
            const stepLabel = `${label}: press ${index + 1}`;
            assert.deepEqual(await readLines(page), expectedLines, stepLabel);
            if (expectedLines.length < linesBefore) {
              assert.deepEqual(
                await page.evaluate(() => window.reportedLines),
                expectedLines.map((line) => line.id),
                `${stepLabel}: lines reported to the page`,
              );
            }
            assert.deepEqual(
              await page.evaluate(() =>
                window.owner.getNativeLineSelectionContext(),
              ),
              { lineId: "line-1", start: 0, end: 0 },
              `${stepLabel}: caret`,
            );
          }
          await page.keyboard.type("X");
          await page.waitForTimeout(40);
          assert.deepEqual(
            (await readLines(page))[0],
            { ...LINE_1, text: scenario.typed },
            `${label}: typing`,
          );
          assert.deepEqual(errors, [], label);
          console.log(`${label}: passed`);
          await page.close();
        }
      }

      for (const inputType of LEXICAL_FORWARD_DELETES) {
        for (const emptyFirstLine of EMPTY_FIRST_LINES) {
          const label = `${name}: ${inputType}, ${emptyFirstLine.name}`;
          const { page, errors } = await openEditor(fixture, browser, {
            ...emptyFirstLine,
            second: "Second",
          });
          for (let press = 1; press <= 2; press++) {
            await input(inputType)(page);
            await page.waitForTimeout(40);
            const [firstLine] = await readLines(page);
            assert.deepEqual(
              { ...firstLine, text: undefined },
              { ...LINE_1, text: undefined },
              `${label}: press ${press}`,
            );
          }
          assert.deepEqual(errors, [], label);
          console.log(`${label}: passed`);
          await page.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await fixture.close();
}
