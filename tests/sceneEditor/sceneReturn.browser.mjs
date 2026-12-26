// Run against the existing web watch server. Goes to another scene and back
// before that scene has loaded, with the browser's Back and Forward, in a
// project made from the default template in isolated browser storage.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = process.env.SCENE_EDITOR_TEST_ORIGIN ?? "http://127.0.0.1:3001";
const PROLOGUE_ID = "LL8EUke6dL2V";
const SPLASH_SCREEN_ID = "8XJkurKMy7ne";

const browser = await chromium.launch({ headless: true });

for (const { name, viewport, hasTouch } of [
  { name: "wide", viewport: { width: 1440, height: 900 }, hasTouch: false },
  { name: "phone", viewport: { width: 390, height: 844 }, hasTouch: true },
]) {
  const context = await browser.newContext({ viewport, hasTouch });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.setDefaultTimeout(30000);
    await page.addInitScript(() => {
      window.RTGL_VT_RESET_APP_STATE = true;
    });
    await page.goto(`${origin}/projects`);
    if (name === "phone") {
      await page.locator("#mobileCreateMenuButton").click();
      await page
        .locator("#mobileActionMenu [role='menuitem']")
        .filter({ hasText: "Create Project" })
        .click();
    } else {
      await page.locator('[data-testid="create-project-button"]').click();
    }
    await page
      .locator('#createProjectForm rtgl-input[data-field-name="name"] input')
      .fill("Project One");
    await page
      .locator('#createProjectForm rtgl-button[data-action-id="submit"]')
      .click();
    await page.locator("#projectItem0").click();
    const project = page.locator("rvn-project");
    await project.waitFor({ state: "attached" });

    const loading = page.locator("#scenePageLoading");
    const editor = page.locator("rvn-scene-editor-lexical");
    const firstLine = page.locator(".editor-paragraph").first();
    const navigate = (component, sceneId) =>
      component.evaluate(({ deps: { appService } }, s) => {
        const { p } = appService.getPayload();
        appService.navigate("/project/scene-editor", { p, s });
      }, sceneId);
    const readPicture = () =>
      editor.evaluate(({ deps: { graphicsService } }) =>
        graphicsService.extractBase64().catch((error) => error.message),
      );
    // The scene is open, the project has its lines, and the canvas shows it.
    const expectSceneShown = async (sceneId, picture) => {
      await loading.waitFor({ state: "detached" });
      const shown = await editor.evaluate(
        ({ deps: { appService, projectService, store } }) => ({
          sceneId: store.selectSceneId(),
          routeSceneId: appService.getPayload().s,
          sceneIdsWithLines: Object.values(
            projectService.getRepositoryState().scenes.items,
          )
            .filter((scene) =>
              Object.values(scene.sections?.items ?? {}).some(
                (section) => Object.keys(section.lines?.items ?? {}).length > 0,
              ),
            )
            .map((scene) => scene.id),
        }),
      );
      assert.deepEqual(shown, {
        sceneId,
        routeSceneId: sceneId,
        sceneIdsWithLines: [sceneId],
      });
      await page.waitForTimeout(1000);
      assert.equal(await readPicture(), picture, "canvas shows the scene");
    };

    await navigate(project, PROLOGUE_ID);
    await editor.waitFor({ state: "attached" });
    await loading.waitFor({ state: "detached" });
    await page.waitForTimeout(2000);
    const prologuePicture = await readPicture();
    await navigate(editor, SPLASH_SCREEN_ID);
    await page.waitForTimeout(2000);
    const splashPicture = await readPicture();
    assert.notEqual(prologuePicture, splashPicture);

    // Both presses at once, so the first scene never gets to load.
    const goBackAndForward = () =>
      editor.evaluate(async () => {
        const waitForPop = () =>
          new Promise((resolve) =>
            window.addEventListener("popstate", resolve, { once: true }),
          );
        let popped = waitForPop();
        window.history.back();
        await popped;
        popped = waitForPop();
        window.history.forward();
        await popped;
      });
    await goBackAndForward();
    await expectSceneShown(SPLASH_SCREEN_ID, splashPicture);

    await firstLine.click();
    await page.keyboard.type("Hello");
    await goBackAndForward();
    await expectSceneShown(SPLASH_SCREEN_ID, splashPicture);
    assert.match(await firstLine.innerText(), /Hello/);

    await page.goBack();
    await expectSceneShown(PROLOGUE_ID, prologuePicture);
    await page.goForward();
    await expectSceneShown(SPLASH_SCREEN_ID, splashPicture);
    assert.match(await firstLine.innerText(), /Hello/);

    // Back also closes an open preview, which had the graphics.
    await editor.evaluate((element) =>
      element.transformedHandlers.handlePreviewShortcut(),
    );
    await page.locator("rvn-vn-preview").waitFor({ state: "attached" });
    await page.waitForTimeout(1000);
    await page.goBack();
    await page.locator("rvn-vn-preview").waitFor({ state: "detached" });
    await expectSceneShown(PROLOGUE_ID, prologuePicture);

    assert.deepEqual(errors, []);
    console.log(
      `${name}: a scene left and opened again at once is shown: PASS`,
    );
  } finally {
    await context.close();
  }
}
await browser.close();
