// Run against the existing web watch server. Edits one scene in two tabs, in a
// project made from the default template in isolated browser storage.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = process.env.SCENE_EDITOR_TEST_ORIGIN ?? "http://127.0.0.1:3001";
const PROLOGUE_ID = "LL8EUke6dL2V";
const SPLASH_ID = "8XJkurKMy7ne";

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 1000, height: 700 },
});
const errors = [];

const openPage = async (url) => {
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(url);
  return page;
};
const waitForScene = async (page) => {
  await page.locator(".editor-paragraph").first().waitFor();
  await page.locator("#scenePageLoading").waitFor({ state: "detached" });
};
const openScene = async (page, sceneId, from) => {
  await page.locator(from).evaluate(({ deps }, s) => {
    const { p } = deps.appService.getPayload();
    deps.appService.navigate("/project/scene-editor", { p, s });
  }, sceneId);
  await page.waitForURL((url) => url.searchParams.get("s") === sceneId);
  await waitForScene(page);
};
const readLines = async (page) =>
  (await page.locator(".editor-paragraph").allInnerTexts()).map((text) =>
    text.replaceAll("\u200b", "").trim(),
  );
// The project has a line's text once it is in the browser's storage.
const typeAndSave = async (page, lineIndex, text) => {
  await page.locator(".editor-paragraph").nth(lineIndex).click();
  await page.keyboard.type(text);
  await page.waitForFunction(
    ([element, expected]) => {
      const { projectService, store } = element.deps;
      const scene =
        projectService.getRepositoryState().scenes.items[store.selectSceneId()];
      return JSON.stringify(scene).includes(`"${expected}"`);
    },
    [await page.locator("rvn-scene-editor-lexical").elementHandle(), text],
  );
};
const reload = async (page) => {
  await page.reload();
  await waitForScene(page);
};

try {
  const first = await openPage(`${origin}/projects`);
  await first.locator('[data-testid="create-project-button"]').click();
  await first
    .locator('#createProjectForm rtgl-input[data-field-name="name"] input')
    .fill("Project One");
  await first
    .locator('#createProjectForm rtgl-button[data-action-id="submit"]')
    .click();
  await first.locator("#projectItem0").click();
  await openScene(first, PROLOGUE_ID, "rvn-project");
  const second = await openPage(first.url());
  await waitForScene(second);

  await typeAndSave(first, 0, "First tab");
  await typeAndSave(second, 3, "Second tab");
  await typeAndSave(first, 1, "First again");

  // A tab does not get the other's text, and must not lose its own.
  await openScene(first, SPLASH_ID, "rvn-scene-editor-lexical");
  await openScene(first, PROLOGUE_ID, "rvn-scene-editor-lexical");
  assert.deepEqual((await readLines(first)).slice(0, 2), [
    "First tab",
    "First again",
  ]);
  console.log("a tab keeps its own text when its scene is opened again: PASS");

  const expected = ["First tab", "First again", "", "Second tab", ""];
  for (const page of [first, second, first]) {
    await reload(page);
    assert.deepEqual(await readLines(page), expected);
  }
  console.log("a reload shows the text of both tabs: PASS");

  // The tabs have the same lines now, and differ again.
  await typeAndSave(second, 4, "Second again");
  await typeAndSave(first, 2, "First last");
  await reload(second);
  assert.deepEqual(await readLines(second), [
    "First tab",
    "First again",
    "First last",
    "Second tab",
    "Second again",
  ]);
  console.log("text saved after a reload is kept too: PASS");

  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
