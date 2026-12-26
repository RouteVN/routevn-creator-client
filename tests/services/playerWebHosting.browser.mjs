// Plays a generated story in the built player inside a page of another site,
// the way game hosting sites show it, while the connection fails and while the
// browser refuses to store saves. Run `bun run build:bundle` first. Uses
// isolated browser profiles and a local fixture; no user projects change.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { chromium, firefox, webkit } from "playwright";
import {
  createBundle,
  createBundleInstructions,
  createBundlePlayerIndexHtml,
} from "../../src/deps/services/shared/projectExportService.js";
import { createPng, createWav } from "./playerMediaFixtures.mjs";

const WIDTH = 640;
const HEIGHT = 360;
const PICTURE_COLORS = [
  [200, 30, 30],
  [30, 200, 30],
  [30, 30, 200],
  [200, 200, 30],
];
// The third line also starts music.
const MUSIC_LINE = 3;

const assets = {
  "file-sound": { mime: "audio/wav", buffer: createWav() },
};
const images = {};
PICTURE_COLORS.forEach((color, index) => {
  const number = index + 1;
  assets[`file-${number}`] = {
    mime: "image/png",
    buffer: createPng(color, WIDTH, HEIGHT),
  };
  images[`image-${number}`] = {
    fileId: `file-${number}`,
    fileType: "image/png",
    width: WIDTH,
    height: HEIGHT,
  };
});
const lines = PICTURE_COLORS.map((_, index) => {
  const number = index + 1;
  const actions = {
    background: { resourceId: `image-${number}`, resourceType: "image" },
  };
  if (number === 1) {
    actions.control = { resourceId: "control-1", resourceType: "control" };
  }
  if (number === MUSIC_LINE) {
    actions.bgm = {
      sounds: [
        {
          id: "sound-1",
          resourceId: "sound-1",
          loop: true,
          volume: 100,
          startDelayMs: 0,
        },
      ],
    };
  }
  return { id: `line-${number}`, actions };
});
// A tap goes to the next line, S saves, and L loads.
const projectData = {
  screen: { width: WIDTH, height: HEIGHT, backgroundColor: "#000000" },
  resources: {
    images,
    sounds: { "sound-1": { fileId: "file-sound", fileType: "audio/wav" } },
    controls: {
      "control-1": {
        id: "control-1",
        name: "Control",
        keyboard: {
          s: { payload: { actions: { saveSlot: { slotId: 1 } } } },
          l: { payload: { actions: { loadSlot: { slotId: 1 } } } },
        },
        elements: [
          {
            id: "tap-area",
            type: "rect",
            x: 0,
            y: 0,
            width: WIDTH,
            height: HEIGHT,
            click: { payload: { actions: { nextLine: {} } } },
          },
        ],
      },
    },
  },
  story: {
    initialSceneId: "scene-1",
    scenes: {
      "scene-1": {
        name: "Scene One",
        initialSectionId: "section-1",
        sections: { "section-1": { name: "Section One", lines } },
      },
    },
  },
};

const bundle = await createBundle(
  createBundleInstructions({
    projectData,
    bundler: { appVersion: "test" },
    project: { namespace: "project-one", title: "Project One" },
  }),
  assets,
);
const manifestLength = new DataView(bundle.buffer).getUint32(1, false);
const manifest = JSON.parse(
  new TextDecoder().decode(bundle.subarray(16, 16 + manifestLength)),
);
const fileIdByRangeStart = new Map(
  Object.entries(manifest.assets).map(([fileId, { chunks }]) => [
    16 + manifestLength + manifest.chunks[chunks[0]].start,
    fileId,
  ]),
);
const mainJs = await readFile(
  new URL("../../static/bundle/main.js", import.meta.url),
);
const indexHtml = createBundlePlayerIndexHtml({ title: "Project One" });

// Returns how a package read fails, or nothing when it works. `fileId` is
// missing for the parts that are read before any picture.
let getFailure = () => undefined;
let readCounts = new Map();
const failures = {
  dropped: (response) => response.socket.destroy(),
  unavailable: (response) => response.writeHead(503).end(),
  missing: (response) => response.writeHead(404).end(),
  truncated: (response, headers, body) => {
    response.writeHead(206, { ...headers, "content-length": body.length });
    response.write(body.subarray(0, body.length / 2));
    setTimeout(() => response.socket.destroy(), 20);
  },
};

const server = createServer((request, response) => {
  const { pathname, searchParams } = new URL(request.url, "http://localhost");
  // Hosts that sandbox a game make it its own origin, even to its own files.
  response.setHeader("access-control-allow-origin", "*");
  if (pathname === "/main.js") {
    response.writeHead(200, { "content-type": "text/javascript" });
    response.end(mainJs);
    return;
  }
  if (pathname === "/package.bin") {
    if (request.method === "OPTIONS") {
      response.writeHead(204, { "access-control-allow-headers": "range" });
      response.end();
      return;
    }
    const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range);
    const readCount = (readCounts.get(start) ?? 0) + 1;
    readCounts.set(start, readCount);
    const headers = {
      "cache-control": "no-store",
      "content-range": `bytes ${start}-${end}/${bundle.length}`,
    };
    const body = bundle.subarray(Number(start), Number(end) + 1);
    const failure = getFailure({
      fileId: fileIdByRangeStart.get(Number(start)),
      readCount,
    });
    if (failure) {
      failures[failure](response, headers, body);
      return;
    }
    response.writeHead(206, headers);
    response.end(body);
    return;
  }
  response.writeHead(200, { "content-type": "text/html" });
  if (pathname === "/host") {
    const sandbox = searchParams.has("sandbox")
      ? 'sandbox="allow-scripts"'
      : "";
    response.end(
      `<!doctype html><body style="margin: 0"><iframe ${sandbox} allow="autoplay" style="border: 0" width="${WIDTH}" height="${HEIGHT}" src="${gameOrigin}"></iframe>`,
    );
    return;
  }
  response.end(indexHtml);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const gameOrigin = `http://127.0.0.1:${port}`;
const hostUrl = `http://localhost:${port}/host`;

const until = async (description, check, timeoutMs = 20_000) => {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await check();
    if (last === true) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail(`Timed out waiting for ${description}; last saw ${last}`);
};

const openGame = async (context, url = hostUrl) => {
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(url);
  const game = page.frameLocator("iframe");

  const readShownColor = async () => {
    const screenshot = await page.screenshot({
      clip: { x: WIDTH / 2, y: HEIGHT / 2, width: 4, height: 4 },
    });
    return page.evaluate(async (base64) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes]));
      const canvas = new OffscreenCanvas(4, 4);
      const canvasContext = canvas.getContext("2d");
      canvasContext.drawImage(bitmap, 0, 0);
      return Array.from(
        canvasContext.getImageData(1, 1, 1, 1).data.slice(0, 3),
      );
    }, screenshot.toString("base64"));
  };
  const tap = () => page.mouse.click(WIDTH / 2, HEIGHT / 2);

  return {
    page,
    game,
    tap,
    errorScreen: game.locator("#loading.error"),
    retryButton: game.locator(".loading-error-retry"),
    notice: game.locator(".player-notice"),
    start: async () => {
      await game.locator("#loading.ready").waitFor();
      await tap();
    },
    waitForLine: (number) =>
      until(`line ${number}`, async () => {
        const shown = await readShownColor();
        const color = PICTURE_COLORS[number - 1];
        return (
          color.every((value, i) => Math.abs(value - shown[i]) <= 6) ||
          `color ${shown}`
        );
      }),
    // Saves on the second line, goes on, and loads the save.
    saveAndLoad: async function () {
      await tap();
      await this.waitForLine(2);
      await page.keyboard.press("s");
      // Saving also makes a thumbnail of the screen.
      await page.waitForTimeout(1500);
      await tap();
      await this.waitForLine(3);
      await page.keyboard.press("l");
      await this.waitForLine(2);
    },
    assertRunning: async function () {
      assert.deepEqual(pageErrors, []);
      assert.equal(await this.errorScreen.count(), 0);
    },
  };
};

const readStoredSaves = (page) =>
  page.frames()[1].evaluate(async () => {
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open("route-engine");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const records = await new Promise((resolve, reject) => {
      const request = database
        .transaction("projectPersistence")
        .objectStore("projectPersistence")
        .getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    database.close();
    return JSON.stringify(records.map(({ saveSlots }) => saveSlots));
  });

const scenarios = {
  "a package that is missing": async (context) => {
    getFailure = () => "missing";
    const player = await openGame(context);
    await player.errorScreen.waitFor({ timeout: 5000 });
    assert.equal(await player.retryButton.count(), 0);
    assert.deepEqual(Array.from(readCounts.values()), [1]);
  },

  "reads that fail and then work": async (context) => {
    const kinds = ["unavailable", "truncated"];
    getFailure = ({ readCount }) => kinds[readCount - 1];
    const player = await openGame(context);
    await player.start();
    for (const number of [1, 2, 3, 4]) {
      await player.waitForLine(number);
      await player.assertRunning();
      await player.tap();
    }
  },

  "a connection that stays down and comes back": async (context) => {
    let connected = false;
    getFailure = ({ fileId }) =>
      !connected && fileId && fileId !== "file-1" ? "dropped" : undefined;
    const player = await openGame(context);
    await player.start();
    await player.waitForLine(1);

    // Loading ahead gives up here, and the scene on screen goes on.
    await player.page.waitForTimeout(17_000);
    await player.waitForLine(1);
    await player.assertRunning();

    await player.tap();
    await player.retryButton.waitFor({ timeout: 40_000 });
    await player.retryButton.click();
    await player.game
      .locator('.loading-error-retry[aria-disabled="true"]')
      .waitFor();
    connected = true;
    await player.waitForLine(2);
    await player.assertRunning();
    await player.tap();
    await player.waitForLine(3);
  },

  "a sandboxed frame without storage": async (context) => {
    const player = await openGame(context, `${hostUrl}?sandbox`);
    await player.start();
    await player.saveAndLoad();
    await player.assertRunning();
    assert.equal(await player.notice.count(), 1);
    await player.notice.waitFor({ state: "detached", timeout: 15_000 });
  },

  "storage that stops taking saves": async (context) => {
    let player = await openGame(context);
    await player.start();
    await player.saveAndLoad();
    assert.equal(await player.notice.count(), 0);
    const storedSaves = await readStoredSaves(player.page);
    assert.match(storedSaves, /line-2/);
    await player.page.close();

    await context.addInitScript(() => {
      const { put } = IDBObjectStore.prototype;
      IDBObjectStore.prototype.put = function (...args) {
        const request = put.apply(this, args);
        this.transaction.abort();
        return request;
      };
    });
    player = await openGame(context);
    await player.start();
    await player.waitForLine(1);
    await player.page.keyboard.press("s");
    await player.notice.waitFor();
    await player.tap();
    await player.waitForLine(2);
    await player.page.keyboard.press("l");
    await player.waitForLine(1);
    await player.assertRunning();
    assert.equal(await player.notice.count(), 1);
    await player.notice.waitFor({ state: "detached", timeout: 15_000 });
    await player.page.keyboard.press("s");
    await player.notice.waitFor();
    assert.equal(await readStoredSaves(player.page), storedSaves);
  },

  "saves that cannot be read": async (context) => {
    let player = await openGame(context);
    await player.start();
    await player.saveAndLoad();
    const storedSaves = await readStoredSaves(player.page);
    await player.page.close();

    await context.addInitScript(() => {
      IDBObjectStore.prototype.get = () => {
        throw new DOMException("Internal error", "UnknownError");
      };
    });
    player = await openGame(context);
    await player.start();
    await player.saveAndLoad();
    assert.equal(await player.notice.count(), 1);
    assert.equal(await readStoredSaves(player.page), storedSaves);
  },
};

// `BROWSER=firefox` runs one browser. Firefox is not in the default set
// because the other player tests do not install it.
const browsers = { chromium, webkit, firefox };
const names = process.env.BROWSER
  ? [process.env.BROWSER]
  : ["chromium", "webkit"];
try {
  for (const name of names) {
    const browser = await browsers[name].launch({ headless: true });
    try {
      for (const [scenario, play] of Object.entries(scenarios)) {
        getFailure = () => undefined;
        readCounts = new Map();
        const context = await browser.newContext({
          viewport: { width: WIDTH, height: HEIGHT },
        });
        try {
          await play(context);
        } catch (error) {
          throw new Error(`${name}: ${scenario} failed`, { cause: error });
        } finally {
          await context.close();
        }
        console.log(`${name}: ${scenario} passed`);
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  });
}
