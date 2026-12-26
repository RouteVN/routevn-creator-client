// An editor's canvas that shows one picture after another keeps only some of
// them loaded, and draws each one right, in Chromium and WebKit, through the
// app's own graphics service and the real Route Graphics. The page is bundled
// here, so no app server is needed.
//
// It also checks what must not be freed: a picture that a running transition
// leaves, and one that a second canvas in the page still shows. And that many
// changes at once load and draw only the last picture.
//
//   bun run test:graphics-picture-memory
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
const PICTURE_COUNT = 12;
// Three pictures fit.
const LIMIT_BYTES = 3 * WIDTH * HEIGHT * 4;

// Runs in the page. Two canvases, and pictures of one colour each: those with
// an even number come from a blob, as in the web app, the others from an
// address, as in the desktop and mobile apps.
const setUp = async ({ width, height, count, limitBytes }) => {
  const bitmaps = [];
  const createImageBitmap = window.createImageBitmap;
  window.createImageBitmap = async (...args) => {
    const bitmap = await createImageBitmap(...args);
    bitmaps.push(bitmap);
    return bitmap;
  };
  // Those decoded in the page. Chromium decodes some in a worker. A closed
  // bitmap has no size.
  window.countDecodedPictures = () =>
    bitmaps.filter((bitmap) => bitmap.width > 0).length;

  window.renderErrors = [];
  const startCanvas = async (options) => {
    const service = await window.createGraphicsService({
      subject: { dispatch() {} },
      pictureMemoryLimitBytes: limitBytes,
      onRenderError: (error) =>
        window.renderErrors.push(String(error?.message)),
    });
    const host = document.createElement("div");
    host.style.width = `${width}px`;
    host.style.height = `${height}px`;
    document.body.append(host);
    await service.init({ canvas: host, width, height, ...options });
    return service;
  };
  window.editor = await startCanvas({ freeUnusedPictures: true });
  window.otherCanvas = await startCanvas({});

  window.colorOf = (index) => [20 + index * 18, 230 - index * 16, 120];
  const urls = [];
  const blobs = [];
  for (let index = 0; index < count; index += 1) {
    const picture = new OffscreenCanvas(width, height);
    const context = picture.getContext("2d");
    context.fillStyle = `rgb(${window.colorOf(index).join(", ")})`;
    context.fillRect(0, 0, width, height);
    const blob = await picture.convertToBlob({ type: "image/png" });
    blobs.push(blob);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    await window.savePicture(index, btoa(String.fromCharCode(...bytes)));
    urls.push(`https://fixture.test/pictures/${index}.png`);
  }

  window.stateOf = (index, animations = []) => ({
    id: `state-${index}-${animations.length}`,
    elements: [
      {
        id: "picture",
        type: "sprite",
        src: `picture-${index}`,
        x: 0,
        y: 0,
        width,
        height,
      },
    ],
    animations,
  });
  // As the editors do: say what is needed, load it, and draw it.
  window.load = async (service, index, options) => {
    const key = `picture-${index}`;
    service.setNeededAssets({ owner: "editor", fileIds: [key] });
    if (service.hasLoadedAsset(key)) return;
    const url =
      index % 2 === 0 ? URL.createObjectURL(blobs[index]) : urls[index];
    await service.loadAssets({ [key]: { url, type: "image/png" } }, options);
  };
  window.settle = async (service) => {
    await service.loadAssets({});
    await new Promise((resolve) => setTimeout(resolve, 50));
  };
  window.show = async (service, index) => {
    await window.load(service, index);
    await service.render(window.stateOf(index));
    await window.settle(service);
  };
  // The colour in the middle of what the canvas shows.
  window.readColor = async (service) => {
    const frame = await service.extractCanvas();
    const probe = document.createElement("canvas");
    probe.width = frame.width;
    probe.height = frame.height;
    const context = probe.getContext("2d", { willReadFrequently: true });
    context.drawImage(frame, 0, 0);
    return [
      ...context.getImageData(probe.width / 2, probe.height / 2, 1, 1).data,
    ].slice(0, 3);
  };
  window.isShown = async (service, index) => {
    const color = await window.readColor(service);
    return window
      .colorOf(index)
      .every((value, channel) => Math.abs(value - color[channel]) < 8);
  };
};

// Runs in the page. Shows every picture, then the first ones again.
const showEveryPicture = async (count) => {
  const steps = [];
  for (const index of [...Array(count).keys(), 0, 1]) {
    await window.show(window.editor, index);
    steps.push({
      index,
      shown: await window.isShown(window.editor, index),
      loaded: [...Array(count).keys()].filter((picture) =>
        window.pictureCache.has(`picture-${picture}`),
      ).length,
      decoded: window.countDecodedPictures(),
    });
  }
  return steps;
};

// Runs in the page. The other canvas shows a picture that the editor frees.
const shareAPicture = async (count) => {
  await window.show(window.otherCanvas, 3);
  for (const index of [3, ...Array(count).keys()].filter(
    (value, position) => position === 0 || value > 3,
  )) {
    await window.show(window.editor, index);
  }
  // The frame changes, so the picture is drawn anew.
  const state = window.stateOf(3);
  state.elements[0].width -= 1;
  await window.otherCanvas.render(state);
  return {
    freedByEditor: !window.editor.hasLoadedAsset("picture-3"),
    shown: await window.isShown(window.otherCanvas, 3),
  };
};

// Runs in the page. Enough pictures load during a transition to push out the
// one it leaves.
const loadDuringTransition = async () => {
  await window.show(window.editor, 5);
  await window.load(window.editor, 6);
  await window.editor.render(
    window.stateOf(6, [
      {
        id: "fade",
        targetId: "picture",
        type: "transition",
        prev: {
          tween: {
            alpha: {
              initialValue: 1,
              keyframes: [{ duration: 1500, value: 0, easing: "linear" }],
            },
          },
        },
        next: {
          tween: {
            alpha: {
              initialValue: 0,
              keyframes: [{ duration: 1500, value: 1, easing: "linear" }],
            },
          },
        },
      },
    ]),
  );
  for (const index of [7, 8, 9, 10]) {
    await window.load(window.editor, index);
  }
  await window.settle(window.editor);
  const during = window.editor.hasLoadedAsset("picture-5");
  await new Promise((resolve) => setTimeout(resolve, 2000));
  const shown = await window.isShown(window.editor, 6);
  await window.load(window.editor, 11);
  await window.settle(window.editor);
  return {
    during,
    after: window.editor.hasLoadedAsset("picture-5"),
    shown,
  };
};

// Runs in the page. Every other picture is asked for before the first of them is
// loaded, as when an author tries them one right after another. First each one
// is loaded, then only those still needed when their turn comes.
const changeQuickly = async (count) => {
  const loadedPictures = () =>
    [...Array(count).keys()].filter((picture) =>
      window.editor.hasLoadedAsset(`picture-${picture}`),
    );
  const results = [];
  for (const onlyWhileNeeded of [false, true]) {
    for (const index of [0, 1, 2]) {
      await window.show(window.editor, index);
    }
    const loads = [];
    for (let index = 3; index < count; index += 1) {
      loads.push(window.load(window.editor, index, { onlyWhileNeeded }));
    }
    await Promise.all(loads);
    await window.editor.render(window.stateOf(count - 1));
    // Not settle(): its load would bring a freeing of its own.
    await new Promise((resolve) => setTimeout(resolve, 500));
    results.push({
      loaded: loadedPictures(),
      shown: await window.isShown(window.editor, count - 1),
    });
  }
  return results;
};

const runInBrowser = async ({ browserType, fixture }) => {
  const name = browserType.name();
  const browser = await browserType.launch({ headless: true });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(60_000);
    const problems = [];
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") {
        problems.push(message.text().slice(0, 300));
      }
    });
    const pictures = [];
    await page.exposeFunction("savePicture", (index, base64) => {
      pictures[index] = Buffer.from(base64, "base64");
    });
    await page.route("https://fixture.test/**", (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === "/fixture.js") {
        return route.fulfill({ contentType: "text/javascript", body: fixture });
      }
      const pictureIndex = pathname.match(/^\/pictures\/(\d+)\.png$/)?.[1];
      if (pictureIndex) {
        return route.fulfill({
          contentType: "image/png",
          body: pictures[Number(pictureIndex)],
        });
      }
      return route.fulfill({
        contentType: "text/html",
        body: '<script type="module" src="/fixture.js"></script>',
      });
    });
    await page.goto("https://fixture.test/");
    await page.waitForFunction(() => window.createGraphicsService);
    await page.evaluate(setUp, {
      width: WIDTH,
      height: HEIGHT,
      count: PICTURE_COUNT,
      limitBytes: LIMIT_BYTES,
    });

    const steps = await page.evaluate(showEveryPicture, PICTURE_COUNT);
    for (const { index, shown, loaded, decoded } of steps) {
      assert.ok(shown, `${name}: picture ${index} is not on the canvas`);
      assert.ok(
        loaded <= 3 && decoded <= 3,
        `${name}: after picture ${index}, ${loaded} are loaded and ${decoded} decoded`,
      );
    }
    console.log(`ok   ${name}: three of ${PICTURE_COUNT} pictures stay loaded`);

    assert.deepEqual(
      await page.evaluate(shareAPicture, PICTURE_COUNT),
      { freedByEditor: true, shown: true },
      `${name}: a picture two canvases show`,
    );
    console.log(`ok   ${name}: a second canvas keeps the picture it shows`);

    assert.deepEqual(
      await page.evaluate(loadDuringTransition),
      { during: true, after: false, shown: true },
      `${name}: a picture a transition leaves`,
    );
    console.log(`ok   ${name}: a running transition keeps its pictures`);

    // The canvas shows picture 2 until the last one is drawn.
    const last = PICTURE_COUNT - 1;
    assert.deepEqual(
      await page.evaluate(changeQuickly, PICTURE_COUNT),
      [
        { loaded: [2, last - 1, last], shown: true },
        { loaded: [1, 2, last], shown: true },
      ],
      `${name}: quick changes`,
    );
    console.log(`ok   ${name}: quick changes keep and draw the last picture`);

    assert.deepEqual(await page.evaluate(() => window.renderErrors), []);
    assert.deepEqual(problems, [], `${name} page errors`);
  } finally {
    await browser.close();
  }
};

const directory = await mkdtemp(join(tmpdir(), "rvn-graphics-picture-memory-"));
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
  // WebKit's canvas reads back empty on Linux CI.
  const browserTypes =
    process.platform === "darwin" ? [chromium, webkit] : [chromium];
  for (const browserType of browserTypes) {
    await runInBrowser({ browserType, fixture });
  }
  console.log("Graphics picture memory: PASS");
} finally {
  await rm(directory, { recursive: true, force: true });
}
