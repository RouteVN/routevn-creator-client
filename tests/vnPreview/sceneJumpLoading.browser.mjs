// The full-screen preview loads a scene's lines and pictures while the story
// plays the scene before it. This test plays a chain of short scenes in the
// real app faster than they load, by tapping and in Auto mode, and checks
// that the story waits at each jump instead of stopping or going black.
//
// The scenes are created through the project service. Reading scenes and
// files is slowed down the way a slow device slows it.
//
// WebKit is run on macOS only: on Linux CI its canvas reads back empty, which
// leaves no picture to check.
//
// After build:web:  bun run test:preview-scene-loading
// Against a running watch:web:
//   PREVIEW_TEST_ORIGIN=http://127.0.0.1:3001 bun run test:preview-scene-loading
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, webkit } from "playwright";
import { serveStatic } from "../support/staticServer.js";

const server = process.env.PREVIEW_TEST_ORIGIN
  ? undefined
  : await serveStatic("_site");
const origin = process.env.PREVIEW_TEST_ORIGIN ?? server.origin;

// A slow machine plays Auto mode several times slower than a fast one, so the
// story counts as stopped only when no line was entered for this long.
const STALL_TIMEOUT_MS = 120_000;
const STORY_TIMEOUT_MS = 600_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// The colour of the picture that scene number `index` shows.
const sceneColor = (index) => [50 + index * 40, 210 - index * 35, 90];
const isNear = (color, expected) =>
  color.every((value, channel) => Math.abs(value - expected[channel]) < 16);

// Runs in the page, on the project page element. Creates the scenes: each
// shows its own picture, has three lines, and jumps to the next scene on its
// last line.
const buildStory = async (project, { colors }) => {
  const { projectService } = project.deps;
  const repository = await projectService.ensureRepository();
  const state = projectService.getRepositoryState();

  // The dialogue box and the control that advances on a tap come from a line
  // of the starter project.
  let starterActions;
  for (const sceneId of Object.keys(state.scenes.items)) {
    const sceneState = await repository.getContextState({
      sceneIds: [sceneId],
    });
    const sections = sceneState.scenes.items[sceneId].sections?.items ?? {};
    for (const section of Object.values(sections)) {
      for (const line of Object.values(section.lines?.items ?? {})) {
        if (line.actions?.dialogue?.gui && line.actions?.control) {
          starterActions = line.actions;
        }
      }
    }
  }
  if (!starterActions) {
    throw new Error("The starter project has no line with a dialogue box.");
  }

  const scenes = [];
  for (const [index, color] of colors.entries()) {
    const picture = new OffscreenCanvas(1920, 1080);
    const context = picture.getContext("2d");
    context.fillStyle = `rgb(${color.join(", ")})`;
    context.fillRect(0, 0, 1920, 1080);
    const blob = await picture.convertToBlob({ type: "image/png" });
    const imageId = `picture${index}`.padEnd(12, "x");
    const image = await projectService.importImageFile({
      file: new File([blob], `scene-${index + 1}.png`, { type: "image/png" }),
      imageId,
    });
    if (image?.valid === false) {
      throw new Error(`The picture was not imported: ${JSON.stringify(image)}`);
    }

    const scene = await projectService.createSceneWithInitialContent({
      name: `Scene ${index + 1}`,
      sectionName: "Section 1",
      lines: [1, 2, 3].map((number) => {
        const actions = {
          dialogue: {
            content: [{ text: `Scene ${index + 1} line ${number}` }],
          },
        };
        if (number === 1) {
          actions.dialogue.gui = starterActions.dialogue.gui;
          actions.dialogue.mode = "adv";
          actions.control = starterActions.control;
          actions.background = { resourceId: imageId, resourceType: "image" };
        }
        return { data: { actions } };
      }),
    });
    if (scene?.valid === false) {
      throw new Error(`The scene was not created: ${JSON.stringify(scene)}`);
    }
    scenes.push(scene);
  }

  for (const [index, scene] of scenes.entries()) {
    const next = scenes[index + 1];
    if (!next) continue;
    await projectService.updateLineActions({
      lineId: scene.lineIds.at(-1),
      data: {
        sectionTransition: { sceneId: next.sceneId, sectionId: next.sectionId },
      },
    });
  }
  return scenes.map(({ sceneId, sectionId }) => ({ sceneId, sectionId }));
};

// Runs in the page, on the scene editor element. From now on reading a
// scene's lines and reading a file take longer, and alerts are recorded.
const slowDownLoading = async (editor, { sceneDelayMs, fileDelayMs }) => {
  const { projectService, appService } = editor.deps;
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const repository = await projectService.ensureRepository();
  const getContextState = repository.getContextState.bind(repository);
  repository.getContextState = async (options) => {
    await wait(sceneDelayMs);
    return getContextState(options);
  };
  const getFileContent = projectService.getFileContent;
  projectService.getFileContent = async (...args) => {
    await wait(fileDelayMs);
    return getFileContent(...args);
  };
  window.previewAlerts = [];
  for (const name of ["showAlert", "showAlertWhenIdle", "showToast"]) {
    const show = appService[name];
    appService[name] = (...args) => {
      window.previewAlerts.push(String(args[0]?.message ?? args[0]));
      return show(...args);
    };
  }
};

const playStory = async ({ browserType, mode, sceneCount, delays }) => {
  const label = `${browserType.name()} ${mode}`;
  // WebKit only stores imported files in a profile that is kept on disk.
  const profile = await mkdtemp(join(tmpdir(), "rvn-preview-scene-loading-"));
  const context = await browserType.launchPersistentContext(profile, {
    headless: true,
    viewport: { width: 1280, height: 800 },
  });
  try {
    // Nothing leaves the machine.
    await context.route(
      (url) => url.protocol.startsWith("http") && url.origin !== origin,
      (route) => route.abort(),
    );
    const page = context.pages()[0] ?? (await context.newPage());
    page.setDefaultTimeout(60_000);
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.goto(`${origin}/projects`);
    await page.locator('[data-testid="create-project-button"]').click();
    await page
      .locator('#createProjectForm rtgl-input[data-field-name="name"] input')
      .fill("Project One");
    await page
      .locator('#createProjectForm rtgl-button[data-action-id="submit"]')
      .click();
    await page.locator("#projectItem0").click();
    await page.locator("rvn-project").waitFor({ state: "attached" });

    const colors = Array.from({ length: sceneCount }, (_, index) =>
      sceneColor(index),
    );
    const scenes = await page
      .locator("rvn-project")
      .evaluate(buildStory, { colors });
    const sceneNumberOf = new Map(
      scenes.map(({ sectionId }, index) => [sectionId, index + 1]),
    );

    await page.locator("rvn-app").evaluate((app, sceneId) => {
      const { appService } = app.deps;
      appService.navigate("/project/scene-editor", {
        ...appService.getPayload(),
        s: sceneId,
      });
    }, scenes[0].sceneId);
    await page.locator("#scenePageLoading").waitFor({ state: "detached" });
    await page
      .locator('#sectionEditor0 [contenteditable="true"]')
      .waitFor({ state: "visible" });
    await page.evaluate(() => {
      window.enteredSectionIds = [];
      document.addEventListener(
        "current-line-changed",
        (event) => window.enteredSectionIds.push(event.detail.sectionId),
        true,
      );
    });

    await page.locator("#previewButton").click();
    const canvas = page.locator("#vnPreview #canvas canvas");
    await canvas.waitFor({ state: "visible" });
    await page.locator("#previewLoading").waitFor({ state: "detached" });
    const box = await canvas.boundingBox();
    const readColor = async () => {
      const shot = await page.screenshot({
        clip: {
          x: box.x + box.width / 2 - 2,
          y: box.y + box.height / 4,
          width: 4,
          height: 4,
        },
      });
      return page.evaluate(async (base64) => {
        const bytes = Uint8Array.from(atob(base64), (char) =>
          char.charCodeAt(0),
        );
        const picture = await createImageBitmap(new Blob([bytes]));
        const probe = new OffscreenCanvas(4, 4);
        const context = probe.getContext("2d");
        context.drawImage(picture, 0, 0);
        return Array.from(context.getImageData(1, 1, 1, 1).data.slice(0, 3));
      }, shot.toString("base64"));
    };
    const readSceneNumbers = async () =>
      (await page.evaluate(() => window.enteredSectionIds)).map((sectionId) =>
        sceneNumberOf.get(sectionId),
      );

    assert.ok(
      isNear(await readColor(), colors[0]),
      `${label}: the first scene's picture is not shown`,
    );
    await page.locator("rvn-scene-editor-lexical").evaluate(slowDownLoading, {
      sceneDelayMs: delays.scene,
      fileDelayMs: delays.file,
    });
    if (mode === "auto") {
      await page.locator("#vnPreview").evaluate((preview) => {
        preview.deps.graphicsService.engineHandleActions({ startAutoMode: {} });
      });
    }

    // What the canvas shows each time the story has entered another scene.
    const colorOnEntry = new Map();
    let sawLoading = false;
    // When each line was entered, for the message of a story that stopped.
    const lineTimes = [];
    const startedAt = Date.now();
    let lastLineAt = startedAt;
    let sceneNumbers = await readSceneNumbers();
    while (
      sceneNumbers.at(-1) !== sceneCount &&
      Date.now() - lastLineAt < STALL_TIMEOUT_MS &&
      Date.now() - startedAt < STORY_TIMEOUT_MS
    ) {
      if (mode === "tap") {
        await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.4);
      }
      await sleep(100);
      sawLoading ||= (await page.locator("#previewLoading").count()) > 0;
      sceneNumbers = await readSceneNumbers();
      if (sceneNumbers.length > lineTimes.length) {
        lastLineAt = Date.now();
        const seconds = Math.round((lastLineAt - startedAt) / 1000);
        sceneNumbers
          .slice(lineTimes.length)
          .forEach((number) =>
            lineTimes.push(`scene ${number} at ${seconds}s`),
          );
      }
      const sceneNumber = sceneNumbers.at(-1);
      if (!colorOnEntry.has(sceneNumber)) {
        colorOnEntry.set(sceneNumber, await readColor());
      }
    }

    const played = [...new Set(sceneNumbers)].join(" > ");
    assert.equal(
      sceneNumbers.at(-1),
      sceneCount,
      `${label}: the story stopped before the last scene (played ${played}; lines entered: ${lineTimes.join(", ")}; stopped after ${Math.round((Date.now() - startedAt) / 1000)}s)`,
    );
    assert.equal(
      played,
      Array.from({ length: sceneCount }, (_, index) => index + 1).join(" > "),
      `${label}: the scenes were not played in order`,
    );
    for (const [sceneNumber, color] of colorOnEntry) {
      assert.ok(
        isNear(color, colors[sceneNumber - 1]),
        `${label}: scene ${sceneNumber} was entered showing ${color}, not its picture ${colors[sceneNumber - 1]}`,
      );
    }
    if (mode === "tap") {
      assert.ok(sawLoading, `${label}: the wait was not shown as loading`);
    }
    assert.deepEqual(
      await page.evaluate(() => window.previewAlerts),
      [],
      `${label} alerts`,
    );
    assert.deepEqual(pageErrors, [], `${label} page errors`);
    console.log(`ok   ${label}: played ${played}`);
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true });
  }
};

try {
  const browserTypes =
    process.platform === "darwin" ? [chromium, webkit] : [chromium];
  for (const browserType of browserTypes) {
    // Taps arrive faster than a scene loads.
    await playStory({
      browserType,
      mode: "tap",
      sceneCount: 5,
      delays: { scene: 700, file: 400 },
    });
    // Auto mode takes a few seconds for a scene, so a scene takes longer than
    // that to load here.
    await playStory({
      browserType,
      mode: "auto",
      sceneCount: 4,
      delays: { scene: 8000, file: 0 },
    });
  }
  if (!browserTypes.includes(webkit)) {
    console.log("skip webkit: only run on macOS");
  }
  console.log("Preview scene loading: PASS");
} finally {
  server?.close();
}
