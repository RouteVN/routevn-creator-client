// Run against the existing web watch server. Reloads and closes the scene
// editor right after typing, in a project made from the default template in
// isolated browser storage.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = process.env.SCENE_EDITOR_TEST_ORIGIN ?? "http://127.0.0.1:3001";
const PROLOGUE_ID = "LL8EUke6dL2V";

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 1000, height: 700 },
});
const errors = [];

// The browser's question is answered with the next of `answers`.
const openPage = async (answers) => {
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("dialog", async (dialog) => {
    assert.equal(dialog.type(), "beforeunload");
    const answer = answers.shift();
    assert.ok(answer, "the browser asked although nothing was unsaved");
    await dialog[answer === "stay" ? "dismiss" : "accept"]();
  });
  return page;
};
const editorOf = (page) => page.locator("rvn-scene-editor-lexical");
const firstLineOf = (page) => page.locator(".editor-paragraph").first();
const waitForScene = async (page) => {
  await firstLineOf(page).waitFor();
  await page.locator("#scenePageLoading").waitFor({ state: "detached" });
};
const readFirstLine = async (page) =>
  (await firstLineOf(page).innerText()).replaceAll("\u200b", "").trim();
const waitUntilSaved = async (page, text) =>
  page.waitForFunction(
    ([element, expected]) => {
      const { appService, projectService, store } = element.deps;
      const scene =
        projectService.getRepositoryState().scenes.items[store.selectSceneId()];
      return (
        JSON.stringify(scene).includes(`"${expected}"`) &&
        !appService.hasUnsavedChanges()
      );
    },
    [await editorOf(page).elementHandle(), text],
  );

try {
  const answers = [];
  const page = await openPage(answers);
  await page.goto(`${origin}/projects`);
  await page.locator('[data-testid="create-project-button"]').click();
  await page
    .locator('#createProjectForm rtgl-input[data-field-name="name"] input')
    .fill("Project One");
  await page
    .locator('#createProjectForm rtgl-button[data-action-id="submit"]')
    .click();
  await page.locator("#projectItem0").click();
  await page.locator("rvn-project").evaluate(({ deps }, sceneId) => {
    const { p } = deps.appService.getPayload();
    deps.appService.navigate("/project/scene-editor", { p, s: sceneId });
  }, PROLOGUE_ID);
  await waitForScene(page);

  // Nothing typed, only a line selected: the browser does not ask.
  await firstLineOf(page).click();
  await page.reload();
  await waitForScene(page);
  console.log("reload without typing asks nothing: PASS");

  // Staying saves the text at once, so the next reload does not ask.
  await firstLineOf(page).click();
  await page.keyboard.type("Hello");
  answers.push("stay");
  await page.reload({ timeout: 1500 }).catch(() => {});
  assert.deepEqual(answers, [], "the browser asked before reloading");
  await waitUntilSaved(page, "Hello");
  await page.reload();
  await waitForScene(page);
  assert.equal(await readFirstLine(page), "Hello");
  console.log("reload while typing asks, and staying saves: PASS");

  // Leaving anyway keeps what was saved before.
  await firstLineOf(page).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" again");
  answers.push("leave");
  await page.reload();
  await waitForScene(page);
  assert.deepEqual(answers, []);
  assert.match(await readFirstLine(page), /^Hello( again)?$/);
  console.log("leaving anyway keeps the saved text: PASS");

  // Closing the tab asks too.
  await firstLineOf(page).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" closed");
  const url = page.url();
  const text = await readFirstLine(page);
  answers.push("stay");
  await page.close({ runBeforeUnload: true });
  await waitUntilSaved(page, text);
  assert.deepEqual(answers, [], "the browser asked before closing");
  const closed = page.waitForEvent("close");
  await page.close({ runBeforeUnload: true });
  await closed;
  const nextPage = await openPage([]);
  await nextPage.goto(url);
  await waitForScene(nextPage);
  assert.equal(await readFirstLine(nextPage), text);
  console.log("closing the tab while typing asks, and staying saves: PASS");

  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
