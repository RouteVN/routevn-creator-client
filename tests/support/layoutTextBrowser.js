import assert from "node:assert/strict";
import {
  createSceneEditorBrowserFixture,
  waitForEditor,
} from "./sceneEditorBrowser.js";

// Layout text is written as "LOAD {name}": a text, then the variable that shows
// the player's name.
const VARIABLES = {
  "{name}": { id: "playerName", label: "Player Name" },
  "{score}": { id: "score", label: "Score" },
};

const parseText = (text) =>
  text
    .split(/(\{\w+\})/)
    .filter(Boolean)
    .map((part) =>
      VARIABLES[part]
        ? { reference: { resourceId: VARIABLES[part].id } }
        : { text: part },
    );

const formatContent = (content) =>
  content
    .map(({ text, reference }) =>
      reference
        ? Object.keys(VARIABLES).find(
            (name) => VARIABLES[name].id === reference.resourceId,
          )
        : text,
    )
    .join("");

export const createLayoutTextFixture = () =>
  createSceneEditorBrowserFixture({
    entryPoint: "src/primitives/lexicalLayoutTextEditor.js",
    className: "LexicalLayoutTextEditorElement",
    tagName: "rvn-lexical-layout-text-editor",
    isProduction: true,
  });

// Opens one page for all texts. After 63 pages, a WebKit browser opens no more.
export async function openLayoutTextPage(
  fixture,
  browser,
  { inputMode = "pointer", ...contextOptions } = {},
) {
  const { page, errors } = await fixture.newPage({
    newPage: () =>
      browser.newPage({
        viewport: { width: 900, height: 500 },
        ...contextOptions,
      }),
  });

  return {
    page,
    // Opens a new field that has its text from the start, as the dialog does.
    async loadText(text) {
      errors.length = 0;
      await page.reload();
      await page.waitForFunction(() => window.owner?.editor);
      await page.evaluate(
        ({ content, inputMode, mentionTargets }) => {
          document.documentElement.dataset.rvnInputMode = inputMode;
          const field = document.createElement(window.owner.localName);
          field.mentionTargets = mentionTargets;
          field.content = content;
          window.changes = [];
          field.addEventListener("content-change", (event) => {
            window.changes.push(JSON.stringify(event.detail));
          });
          window.owner.replaceWith(field);
          window.owner = field;
        },
        {
          content: parseText(text),
          inputMode,
          mentionTargets: Object.values(VARIABLES),
        },
      );
      await waitForEditor(page, 60);
    },
    // What is saved, what the page shows and what the field reported must agree,
    // and must never have the field's invisible character. On the page, that is
    // only beside a variable, and only once in each place.
    async expectText(expected, label) {
      await waitForEditor(page, 60);
      const result = await page.evaluate(() => {
        const { owner, changes } = window;
        const isVariable = (node) => node?.matches(".mention-chip") === true;
        const texts = [
          ...owner.refs.editor.querySelectorAll("span:not(.mention-chip)"),
        ];
        return {
          saved: owner.getContent(),
          shown: owner.readContentFromDom(),
          paragraphs: owner.refs.editor.children.length,
          reportsInvisibleText: changes.join().includes("\u200b"),
          leftovers: texts.filter(
            ({ textContent, previousSibling, nextSibling }) =>
              textContent.includes("\u200b\u200b") ||
              (textContent.includes("\u200b") &&
                !isVariable(previousSibling) &&
                !isVariable(nextSibling)),
          ).length,
        };
      });
      assert.deepEqual(
        {
          ...result,
          saved: formatContent(result.saved),
          shown: formatContent(result.shown),
          errors,
        },
        {
          saved: expected,
          shown: expected,
          paragraphs: 1,
          reportsInvisibleText: false,
          leftovers: 0,
          errors: [],
        },
        label,
      );
    },
  };
}

// The place of a character in the text, where a variable has the length of the
// name it shows and a row's end takes one place.
export async function placeCaret(page, offset) {
  await page.evaluate((offset) => {
    window.owner.restoreNativeCaretAtContentOffset(offset);
  }, offset);
  await waitForEditor(page, 30);
}
