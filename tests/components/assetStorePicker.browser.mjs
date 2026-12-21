// Run with node after bun run build:web and starting python3 vt/serve.py.
import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";

const capture = async (page, name) => {
  const output = process.env.ASSET_STORE_SCREENSHOTS;
  if (!output) return;
  const engine = page.context().browser().browserType().name();
  await page.screenshot({
    animations: "disabled",
    path: `${output}/${engine}-${name}.png`,
  });
};

const openStore = async (browser, phone, single = false) => {
  const page = await browser.newPage({
    viewport: phone
      ? { width: 360, height: 780 }
      : { width: 1280, height: 800 },
    locale: phone ? "ar" : "en",
    hasTouch: phone,
    isMobile: phone,
  });
  page.setDefaultTimeout(10000);
  await page.addInitScript(() => {
    window.RTGL_VT_RESET_APP_STATE = true;
  });
  const url = new URL("http://127.0.0.1:3001/projects?vt-store=1");
  if (single) url.searchParams.set("vt-store-single", "1");
  if (phone) url.searchParams.set("vt-input-mode", "touch");
  await page.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === url.origin)
      return route.continue();
    return route.abort();
  });
  await page.goto(url.href);
  if (phone) {
    await page.locator("#languageSuggestion #switchButton").tap();
    await page.locator("html[lang=ar][dir=rtl]").waitFor();
    await page.locator("#mobileCreateMenuButton").tap();
    await page
      .locator("#mobileActionMenu [role='menuitem']")
      .getByText("إنشاء مشروع", { exact: true })
      .tap();
  } else {
    await page.getByTestId("create-project-button").click();
  }
  const activate = (locator) => (phone ? locator.tap() : locator.click());
  await page
    .locator("#createProjectForm rtgl-input[data-field-name='name'] input")
    .fill("Project One");
  await activate(
    page.locator("#createProjectForm rtgl-button[data-action-id='submit']"),
  );
  const project = page.locator("#projectItem0");
  await project.waitFor({ timeout: 30000 });
  await activate(project);
  if (phone) {
    await page.locator("#mobileTabItem0").tap();
    await page.locator("rvn-mobile-sidebar [data-item-id='images']").tap();
  } else {
    await page.locator("#projectTitle").waitFor();
    await page.keyboard.press("g");
    await page.keyboard.press("i");
  }
  await activate(
    page.locator("rvn-images rvn-resource-import-action #storeButton"),
  );
  const firstPack = single ? "music" : "mixed";
  await page.locator(`[data-pack-id='${firstPack}']`).waitFor();
  return page;
};

const expectInGrid = async (tile) => {
  await tile.waitFor();
  assert.ok(
    await tile.evaluate((element) => {
      const grid = element.parentElement.getBoundingClientRect();
      const button = element.getBoundingClientRect();
      return (
        button.top >= grid.top - 1 &&
        button.bottom <= Math.min(grid.bottom + 1, window.innerHeight)
      );
    }),
    "Focused category must be fully visible inside the scrollable grid",
  );
};

const expectSoundEffects = async (page, label) => {
  await page.locator("#categoryPicker").waitFor({ state: "hidden" });
  await page.locator("#categoryButton:focus").waitFor();
  assert.deepEqual(
    await page.locator("#categoryButton rtgl-tag").allTextContents(),
    [label],
  );
  await page.locator("[data-pack-id='mixed']").waitFor();
  await page.locator("[data-pack-id='untagged']").waitFor({ state: "hidden" });
};

const keyboardPicker = async (page) => {
  await page.setViewportSize({ width: 1024, height: 320 });
  const opener = page.locator("#categoryButton");
  await page
    .getByRole("dialog", { name: "Asset Store", exact: true })
    .waitFor();
  await opener.press("Enter");
  await page
    .getByRole("dialog", { name: "Filter by category", exact: true })
    .waitFor();
  const picker = page.locator("#categoryPicker");
  const selected = picker.locator("[aria-pressed=true]:focus");
  assert.equal((await selected.innerText()).trim(), "Backgrounds");
  await page.keyboard.press("Escape");
  await picker.waitFor({ state: "hidden" });
  await page.locator("#categoryButton:focus").waitFor();
  await opener.click();
  await selected.waitFor();
  const isWebKit = page.context().browser().browserType() === webkit;
  // Option+Tab includes buttons in macOS WebKit keyboard navigation.
  const tab = isWebKit ? "Alt+Tab" : "Tab";
  await page.keyboard.press("Shift+" + tab);
  await picker.locator("#categoryClose:focus").waitFor();
  await page.keyboard.press("Shift+" + tab);
  await picker.locator("#categoryToggle:focus").waitFor();
  await page.keyboard.press("Space");
  assert.equal(await picker.locator("#categoryApply").isDisabled(), true);
  for (let i = 0; i < 7; i++) await page.keyboard.press(tab);
  await expectInGrid(picker.locator("[data-category=soundEffects]:focus"));
  await page.keyboard.press("Space");
  await page.keyboard.press(tab);
  await picker.locator("#categoryApply:focus").waitFor();
  await page.keyboard.press("Enter");
  await expectSoundEffects(page, "Sound Effects");
  await page.keyboard.press("Enter");
  await expectInGrid(
    picker.locator("[data-category=soundEffects][aria-pressed=true]:focus"),
  );
  await capture(page, "selected");
  await page.keyboard.press("Escape");
  // Choosing every category lifts the filter.
  await page.locator("#categoryButton:focus").press("Enter");
  await picker.locator("#categoryToggle").click();
  await picker.locator("#categoryApply").click();
  await page.locator("#categoryButton:focus").waitFor();
  await page.locator("[data-pack-id=untagged]").waitFor();
  await page.locator("[data-pack-id=mixed]").press("Enter");
  await page.locator("#packHeading:focus").waitFor();
  await page.locator("#packBackButton").click();
  await page.locator("[data-pack-id=mixed]:focus").waitFor();
  await page.locator("#storeSearchInput").fill("zzzz");
  await page.locator("#storeSearchClearButton").click();
  await page.locator("#storeSearchInput:focus").waitFor();
};

const touchPicker = async (page) => {
  await page.setViewportSize({ width: 360, height: 420 });
  await page.locator("#storeSearchInput").waitFor();
  const opener = page.locator("#categoryButton");
  await opener.tap();
  const picker = page.locator("#categoryPicker");
  const tiles = picker.locator("[data-category]");
  await tiles.first().waitFor();
  assert.equal(await tiles.count(), 6);
  assert.equal(
    (await picker.locator("[data-category=soundEffects]").innerText()).trim(),
    "المؤثرات الصوتية",
  );
  const boxes = await tiles.evaluateAll((buttons) =>
    buttons.map((button) => {
      const { x, y } = button.getBoundingClientRect();
      return {
        x,
        y,
        fits:
          button.scrollWidth <= button.clientWidth &&
          button.scrollHeight <= button.clientHeight,
      };
    }),
  );
  assert.ok(
    boxes.every((box) => box.fits),
    "Translated category names must fit their tiles",
  );
  assert.ok(
    boxes[0].x > boxes[1].x &&
      boxes[1].x > boxes[2].x &&
      boxes[2].y < boxes[3].y,
  );
  await capture(page, "rtl");
  await picker.locator("#categoryToggle").tap();
  await picker.locator("[data-category=soundEffects]").tap();
  await picker.locator("#categoryApply").tap();
  await expectSoundEffects(page, "المؤثرات الصوتية");
  await opener.tap();
  await expectInGrid(
    picker.locator("[data-category=soundEffects][aria-pressed=true]:focus"),
  );
  await capture(page, "rtl-selected");
  await page.setViewportSize({ width: 320, height: 568 });
  await tiles.evaluateAll((list) =>
    list.forEach((tile) => (tile.style.fontSize = "26px")),
  );
  assert.ok(
    await tiles.evaluateAll((list) =>
      list.every(
        (tile) =>
          tile.scrollWidth <= tile.clientWidth + 1 &&
          tile.scrollHeight <= tile.clientHeight + 1,
      ),
    ),
    "Enlarged labels must fit their tiles",
  );
  await picker.locator("#categoryClose").tap();
  await expectSoundEffects(page, "المؤثرات الصوتية");
  await page.locator("#categoryButton").tap();
  await picker.locator("#categoryToggle").tap();
  await picker.locator("#categoryApply").tap();
  await page.locator("[data-pack-id='untagged']").waitFor();
};

const singleCategoryPicker = async (page, phone) => {
  const activate = (button) => (phone ? button.tap() : button.press("Enter"));
  const untagged = page.locator("[data-pack-id='untagged']");
  await untagged.waitFor();
  for (const checked of [false, true]) {
    await activate(page.locator("#categoryButton"));
    const tile = page.locator(
      `#categoryPicker [data-category='backgroundMusic'][aria-pressed='${checked}']:focus`,
    );
    await expectInGrid(tile);
    assert.equal(await page.locator("#categoryToggle").count(), 0);
    await activate(tile);
    await activate(page.locator("#categoryApply:enabled"));
    await page.locator("#categoryPicker").waitFor({ state: "hidden" });
    await page.locator("[data-pack-id='music']").waitFor();
    await untagged.waitFor({ state: checked ? "visible" : "hidden" });
  }
};

for (const engine of [chromium, webkit]) {
  const browser = await engine.launch();
  try {
    for (const phone of [false, true]) {
      const page = await openStore(browser, phone);
      await (phone ? touchPicker(page) : keyboardPicker(page));
      await page.close();
      const single = await openStore(browser, phone, true);
      await singleCategoryPicker(single, phone);
      await single.close();
      console.log(
        engine.name(),
        phone ? "RTL touch picker passed" : "keyboard picker passed",
      );
    }
  } finally {
    await browser.close();
  }
}
