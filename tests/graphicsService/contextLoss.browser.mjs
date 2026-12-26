// A canvas that loses its graphics context shows its pictures and texts again
// once the context is back, in Chromium and WebKit, through the app's own
// graphics service and the real Route Graphics. The page is bundled here, so
// no app server is needed.
//
// WebKit draws in a graphics process of its own. The test kills that process,
// as a phone or tablet does when it runs short of memory: the context is
// restored at once, but every picture decoded before has lost its pixels.
// That takes macOS, so WebKit is only run there. On Linux CI its canvas also
// reads back empty before anything is lost, which leaves nothing to compare.
// Chromium loses the context through WEBGL_lose_context, and the test closes
// the decoded pictures, which leaves them without pixels in the same way.
//
// One picture is loaded from a blob, as the web app loads them, and one from
// an address, as the desktop and mobile apps do.
//
// A second run frees both pictures while the canvas still draws them, which
// fails the next frame, and checks that the canvas draws them again.
//
// A third run loads and draws a new picture while the context is lost, as when
// an author opens a scene at that moment. It must show once the context is
// back.
//
// A dialogue line types itself out slowly. Once it has, it must come back
// whole with the pictures, not type itself out again from its first letter.
//
//   bun run test:graphics-context-loss
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, webkit } from "playwright";

const source = process.cwd();
const fixtureEntry = `
import { Assets } from "${source}/node_modules/route-graphics/dist/RouteGraphics.js";
import { createGraphicsService } from "${source}/src/deps/services/graphicsService.js";
window.createGraphicsService = createGraphicsService;
window.pictureCache = Assets.cache;
`;

const WIDTH = 320;
const HEIGHT = 180;
const PICTURE_COLOR = [20, 160, 60];
const LATE_PICTURE_COLOR = [230, 120, 20];
const ADDRESS_PICTURE_COLOR = [200, 40, 160];
const ADDRESS_PICTURE_URL = "https://fixture.test/pictures/lower-half.png";
const TEXT_COLOR = [250, 240, 40];
const LINE_COLOR = [40, 220, 240];
const RESTORE_TIMEOUT_MS = 20_000;

const graphicsProcessIds = () => {
  if (process.platform !== "darwin") return [];
  try {
    return execFileSync("pgrep", ["-f", "WebKit.GPU"], { encoding: "utf8" })
      .split("\n")
      .filter(Boolean);
  } catch {
    // pgrep exits with 1 when nothing matches.
    return [];
  }
};

// Runs in the page. A PNG of one colour, as base64.
const encodePicture = async ({ width, height, color }) => {
  const picture = new OffscreenCanvas(width, height);
  const context = picture.getContext("2d");
  context.fillStyle = `rgb(${color.join(", ")})`;
  context.fillRect(0, 0, width, height);
  const blob = await picture.convertToBlob({ type: "image/png" });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return btoa(String.fromCharCode(...bytes));
};

// Runs in the page. Draws a picture, a second one over its lower half, and a
// line of text over the upper half.
const drawScene = async ({
  width,
  height,
  pictureColor,
  addressPictureUrl,
  textColor,
  lineColor,
}) => {
  window.decodedPictures = [];
  const createImageBitmap = window.createImageBitmap;
  window.createImageBitmap = async (...args) => {
    const picture = await createImageBitmap(...args);
    window.decodedPictures.push(picture);
    return picture;
  };
  window.renderErrors = [];
  const service = await window.createGraphicsService({
    subject: { dispatch() {} },
    onRenderError: (error) => window.renderErrors.push(String(error?.message)),
  });
  const host = document.createElement("div");
  host.style.width = `${width}px`;
  host.style.height = `${height}px`;
  document.body.append(host);
  await service.init({ canvas: host, width, height });

  const picture = new OffscreenCanvas(width, height);
  const context = picture.getContext("2d");
  context.fillStyle = `rgb(${pictureColor.join(", ")})`;
  context.fillRect(0, 0, width, height);
  const blob = await picture.convertToBlob({ type: "image/png" });
  await service.loadAssets({
    "picture-1": { url: URL.createObjectURL(blob), type: "image/png" },
    "picture-2": { url: addressPictureUrl, type: "image/png" },
  });
  window.sceneState = {
    elements: [
      {
        id: "picture",
        type: "sprite",
        src: "picture-1",
        x: 0,
        y: 0,
        width,
        height,
      },
      {
        id: "lower-half",
        type: "sprite",
        src: "picture-2",
        x: 0,
        y: height / 2,
        width,
        height: height / 2,
      },
      {
        id: "line",
        type: "text-revealing",
        x: 0,
        y: 120,
        width,
        // The slowest speed, so the line takes a while to type itself out.
        speed: 0,
        content: [
          {
            text: "MMMMMMMMMM",
            textStyle: {
              fontSize: 24,
              fontWeight: "900",
              fill: `rgb(${lineColor.join(", ")})`,
            },
          },
        ],
      },
      {
        id: "text",
        type: "text",
        content: "MMMMMMMM",
        x: 0,
        y: 0,
        textStyle: {
          fontSize: 72,
          fontWeight: "900",
          fill: `rgb(${textColor.join(", ")})`,
        },
      },
    ],
    animations: [],
  };
  await service.render(window.sceneState);
  window.graphicsService = service;
};

// Runs in the page. What the canvas shows: whether the colours of both
// pictures and of the text are there, and how much of the line.
const readScene = async ({
  pictureColor,
  addressPictureColor,
  textColor,
  lineColor,
}) => {
  const frame = await window.graphicsService.extractCanvas();
  const probe = document.createElement("canvas");
  probe.width = frame.width;
  probe.height = frame.height;
  const context = probe.getContext("2d", { willReadFrequently: true });
  context.drawImage(frame, 0, 0);
  const { data } = context.getImageData(0, 0, probe.width, probe.height);
  const isNear = (offset, color) =>
    color.every(
      (value, channel) => Math.abs(data[offset + channel] - value) < 24,
    );
  let picturePixels = 0;
  let addressPicturePixels = 0;
  let textPixels = 0;
  let linePixels = 0;
  for (let offset = 0; offset < data.length; offset += 4) {
    if (isNear(offset, pictureColor)) picturePixels += 1;
    if (isNear(offset, addressPictureColor)) addressPicturePixels += 1;
    if (isNear(offset, textColor)) textPixels += 1;
    if (isNear(offset, lineColor)) linePixels += 1;
  }
  const pixelCount = probe.width * probe.height;
  return {
    picture: picturePixels > pixelCount / 8,
    addressPicture: addressPicturePixels > pixelCount / 4,
    text: textPixels > 200,
    linePixels,
    decodedPictures: window.decodedPictures.length,
    renderErrors: window.renderErrors,
  };
};

// Runs in the page. What a failed check needs to be understood: the state of
// the graphics context and the colours the canvas does show.
const describeCanvas = async () => {
  const canvas = window.graphicsService.getCanvas();
  const context = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
  const rendererInfo = context?.getExtension("WEBGL_debug_renderer_info");
  const frame = await window.graphicsService.extractCanvas();
  const probe = document.createElement("canvas");
  probe.width = frame.width;
  probe.height = frame.height;
  const probeContext = probe.getContext("2d", { willReadFrequently: true });
  probeContext.drawImage(frame, 0, 0);
  const { data } = probeContext.getImageData(0, 0, probe.width, probe.height);
  const colorCounts = new Map();
  for (let offset = 0; offset < data.length; offset += 4) {
    const color = data.slice(offset, offset + 4).join(",");
    colorCounts.set(color, (colorCounts.get(color) ?? 0) + 1);
  }
  return {
    canvasSize: [canvas.width, canvas.height],
    frameSize: [frame.width, frame.height],
    contextLost: context?.isContextLost(),
    version: context?.getParameter(context.VERSION),
    renderer: rendererInfo
      ? context.getParameter(rendererInfo.UNMASKED_RENDERER_WEBGL)
      : undefined,
    commonColors: [...colorCounts]
      .sort((left, right) => right[1] - left[1])
      .slice(0, 4),
  };
};

// Runs in the page. Loses the context without a graphics process to kill.
const loseContextInPage = async () => {
  const canvas = window.graphicsService.getCanvas();
  const context = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
  const extension = context.getExtension("WEBGL_lose_context");
  const heard = (eventName) =>
    new Promise((resolve) =>
      canvas.addEventListener(eventName, resolve, { once: true }),
    );
  const lost = heard("webglcontextlost");
  extension.loseContext();
  await lost;
  for (const picture of window.decodedPictures) picture.close();
  // A context can only be restored once its loss has been handled.
  await new Promise((resolve) => setTimeout(resolve, 100));
  const restored = heard("webglcontextrestored");
  extension.restoreContext();
  await restored;
};

// Runs in the page. Loads and draws another picture in place of the first while
// the context is lost.
const loadWhileContextIsLost = async ({ width, height, color }) => {
  const canvas = window.graphicsService.getCanvas();
  const context = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
  const extension = context.getExtension("WEBGL_lose_context");
  const lost = new Promise((resolve) =>
    canvas.addEventListener("webglcontextlost", resolve, { once: true }),
  );
  extension.loseContext();
  await lost;

  const picture = new OffscreenCanvas(width, height);
  const picturePen = picture.getContext("2d");
  picturePen.fillStyle = `rgb(${color.join(", ")})`;
  picturePen.fillRect(0, 0, width, height);
  const blob = await picture.convertToBlob({ type: "image/png" });
  let failure;
  try {
    await window.graphicsService.loadAssets({
      "picture-3": { url: URL.createObjectURL(blob), type: "image/png" },
    });
    await window.graphicsService.render({
      ...window.sceneState,
      elements: window.sceneState.elements.map((element) =>
        element.id === "picture" ? { ...element, src: "picture-3" } : element,
      ),
    });
  } catch (error) {
    failure = [error.message, ...(error.errors ?? []).map(String)].join(": ");
  }
  extension.restoreContext();
  return failure;
};

// Runs in the page. Frees both pictures under the canvas, then asks for a
// state that changes the text only, so the frame still draws both pictures.
const releasePicturesAndDraw = async () => {
  for (const key of ["picture-1", "picture-2"]) {
    window.pictureCache.get(key).destroy(true);
  }
  const elements = window.sceneState.elements.map((element) =>
    element.id === "text" ? { ...element, content: "WWWWWWWW" } : element,
  );
  try {
    await window.graphicsService.render({ ...window.sceneState, elements });
  } catch (error) {
    window.renderErrors.push(String(error?.message));
  }
};

const waitForScene = async (page, colors, description, messages) => {
  const deadline = Date.now() + RESTORE_TIMEOUT_MS;
  let scene;
  while (Date.now() < deadline) {
    scene = await page.evaluate(readScene, colors).catch((error) => ({
      error: error.message,
    }));
    if (scene.picture && scene.addressPicture && scene.text) return scene;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const canvas = await page.evaluate(describeCanvas).catch((error) => ({
    error: error.message,
  }));
  assert.fail(`${description}: ${JSON.stringify({ scene, canvas, messages })}`);
};

const COLORS = {
  pictureColor: PICTURE_COLOR,
  addressPictureColor: ADDRESS_PICTURE_COLOR,
  textColor: TEXT_COLOR,
  lineColor: LINE_COLOR,
};

// The line once it has typed itself out: when it has stopped growing.
const waitForWholeLine = async (page, description) => {
  const deadline = Date.now() + RESTORE_TIMEOUT_MS;
  let previous = -1;
  let unchanged = 0;
  while (Date.now() < deadline) {
    const { linePixels } = await page.evaluate(readScene, COLORS);
    unchanged = linePixels > 0 && linePixels === previous ? unchanged + 1 : 0;
    if (unchanged >= 4) return linePixels;
    previous = linePixels;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  assert.fail(`${description}: the line did not finish typing itself out`);
};

// The line came back whole, not typing itself out again.
const assertWholeLine = (scene, wholeLine, description) => {
  assert.ok(
    scene.linePixels >= wholeLine * 0.9,
    `${description}: the line types itself out again (${scene.linePixels} of ${wholeLine} pixels)`,
  );
};

// A page that has drawn the scene, with what it logged and threw.
const openScene = async ({ browser, fixture, name }) => {
  const page = await browser.newPage();
  page.setDefaultTimeout(30_000);
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  // Warnings and errors the page logged, for the message of a failed check.
  const messages = [];
  page.on("console", (message) => {
    if (message.type() === "warning" || message.type() === "error") {
      messages.push(message.text().slice(0, 300));
    }
  });
  let addressPicture;
  await page.route("https://fixture.test/**", (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/fixture.js") {
      return route.fulfill({ contentType: "text/javascript", body: fixture });
    }
    if (pathname === new URL(ADDRESS_PICTURE_URL).pathname) {
      return route.fulfill({
        contentType: "image/png",
        body: addressPicture,
      });
    }
    return route.fulfill({
      contentType: "text/html",
      body: '<script type="module" src="/fixture.js"></script>',
    });
  });
  await page.goto("https://fixture.test/");
  await page.waitForFunction(() => window.createGraphicsService);
  addressPicture = Buffer.from(
    await page.evaluate(encodePicture, {
      width: WIDTH,
      height: HEIGHT / 2,
      color: ADDRESS_PICTURE_COLOR,
    }),
    "base64",
  );

  await page.evaluate(drawScene, {
    width: WIDTH,
    height: HEIGHT,
    addressPictureUrl: ADDRESS_PICTURE_URL,
    ...COLORS,
  });
  const before = await waitForScene(
    page,
    COLORS,
    `${name}: first drawing`,
    messages,
  );
  return { page, pageErrors, messages, before };
};

const runReleasedPictures = async ({ browser, fixture, name }) => {
  const { page, pageErrors, messages, before } = await openScene({
    browser,
    fixture,
    name,
  });

  const wholeLine = await waitForWholeLine(page, name);
  await page.evaluate(releasePicturesAndDraw);

  const after = await waitForScene(
    page,
    COLORS,
    `${name}: the freed pictures were not drawn again`,
    messages,
  );
  assertWholeLine(after, wholeLine, `${name}: freed pictures`);
  assert.ok(
    after.decodedPictures > before.decodedPictures,
    `${name}: the freed picture was not read again`,
  );
  assert.ok(
    messages.some((message) =>
      message.includes("A picture was released under the canvas"),
    ),
    `${name}: the frame did not fail on the freed pictures: ${JSON.stringify(messages)}`,
  );
  assert.deepEqual(after.renderErrors, [], `${name} render errors`);
  assert.deepEqual(pageErrors, [], `${name} page errors`);
  console.log(
    `ok   ${name}: pictures freed under the canvas are drawn again, with the whole line`,
  );
  await page.close();
};

const runLoadWhileContextIsLost = async ({ browser, fixture, name }) => {
  const { page, pageErrors, messages } = await openScene({
    browser,
    fixture,
    name,
  });

  assert.equal(
    await page.evaluate(loadWhileContextIsLost, {
      width: WIDTH,
      height: HEIGHT,
      color: LATE_PICTURE_COLOR,
    }),
    undefined,
    `${name}: a picture did not load while the context was lost`,
  );
  const after = await waitForScene(
    page,
    { ...COLORS, pictureColor: LATE_PICTURE_COLOR },
    `${name}: the picture loaded while the context was lost is not shown`,
    messages,
  );
  assert.deepEqual(after.renderErrors, [], `${name} render errors`);
  assert.deepEqual(pageErrors, [], `${name} page errors`);
  console.log(
    `ok   ${name}: a picture loaded while the context was lost is shown`,
  );
  await page.close();
};

const runInBrowser = async ({ browserType, fixture }) => {
  const name = browserType.name();
  const otherGraphicsProcessIds = new Set(graphicsProcessIds());
  const browser = await browserType.launch({ headless: true });
  try {
    const colors = COLORS;
    const { page, pageErrors, messages, before } = await openScene({
      browser,
      fixture,
      name,
    });

    const wholeLine = await waitForWholeLine(page, name);
    const ownGraphicsProcessIds = graphicsProcessIds().filter(
      (id) => !otherGraphicsProcessIds.has(id),
    );
    const killsGraphicsProcess = name === "webkit";
    if (killsGraphicsProcess) {
      assert.ok(
        ownGraphicsProcessIds.length > 0,
        "webkit: found no graphics process to kill",
      );
      for (const id of ownGraphicsProcessIds) {
        process.kill(Number(id), "SIGKILL");
      }
    } else {
      await page.evaluate(loseContextInPage);
    }

    const after = await waitForScene(
      page,
      colors,
      `${name}: the pictures and the text did not come back`,
      messages,
    );
    assert.ok(
      after.decodedPictures > before.decodedPictures,
      `${name}: the picture was not read again`,
    );
    assertWholeLine(after, wholeLine, name);
    assert.deepEqual(after.renderErrors, [], `${name} render errors`);
    assert.deepEqual(pageErrors, [], `${name} page errors`);
    console.log(
      `ok   ${name}: pictures, text and the whole line are back after ${
        killsGraphicsProcess
          ? "the graphics process was killed"
          : "the context was lost and restored"
      }`,
    );
    await page.close();

    await runReleasedPictures({ browser, fixture, name });
    await runLoadWhileContextIsLost({ browser, fixture, name });
  } finally {
    await browser.close();
  }
};

const directory = await mkdtemp(join(tmpdir(), "rvn-graphics-context-loss-"));
try {
  const entry = join(directory, "entry.js");
  const bundle = join(directory, "fixture.js");
  await writeFile(entry, fixtureEntry);
  execFileSync("bun", [
    "build",
    entry,
    "--target",
    "browser",
    "--outfile",
    bundle,
  ]);
  const fixture = await readFile(bundle, "utf8");
  const browserTypes =
    process.platform === "darwin" ? [chromium, webkit] : [chromium];
  for (const browserType of browserTypes) {
    await runInBrowser({ browserType, fixture });
  }
  if (!browserTypes.includes(webkit)) {
    console.log("skip webkit: its graphics process is only killed on macOS");
  }
  console.log("Graphics context loss: PASS");
} finally {
  await rm(directory, { recursive: true, force: true });
}
