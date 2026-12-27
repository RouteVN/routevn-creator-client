// Plays a generated story in the built player and checks that the next
// picture and voice are loaded before the player taps to it, and that both are
// freed and loaded again past their limits. Run `bun run build:bundle`
// first. Uses isolated browser profiles and a local fixture; no user projects
// change.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { chromium, webkit } from "playwright";
import {
  createBundle,
  createBundleInstructions,
} from "../../src/deps/services/shared/projectExportService.js";
import {
  MAX_LOADED_IMAGE_BYTES,
  MAX_LOADED_SOUND_BYTES,
} from "../../scripts/playerAssetLookahead.js";
import { createPng, createWav } from "./playerMediaFixtures.mjs";

const WIDTH = 1920;
const HEIGHT = 1080;
// The project lists every picture as 3840x2160, and the player counts that
// listed size against its limit. The files are smaller so the test stays
// fast.
const LISTED_WIDTH = 3840;
const LISTED_HEIGHT = 2160;
const PICTURE_BYTES = LISTED_WIDTH * LISTED_HEIGHT * 4;
// Half of the limit is planned ahead: the shown picture and this many of the
// pictures after it.
const PLANNED_AHEAD_COUNT =
  Math.floor(MAX_LOADED_IMAGE_BYTES / 2 / PICTURE_BYTES) - 1;
// The story holds more than the player keeps loaded, so it has to free
// pictures it has passed.
const PICTURE_COUNT = Math.ceil(MAX_LOADED_IMAGE_BYTES / PICTURE_BYTES) + 4;
// Every picture line also has a voice. The project lists each voice as this
// long, and the player counts it as stereo at 48 kHz: long enough that the
// voices of a round pass the sound limit, short enough that the planned lines'
// voices and the music fit in half of it. The files are one second long.
const DECODED_SOUND_BYTES_PER_SECOND = 48_000 * 2 * 4;
const VOICE_SECONDS = Math.floor(
  (MAX_LOADED_SOUND_BYTES / 2 - 1024 * 1024) /
    (PLANNED_AHEAD_COUNT + 1) /
    DECODED_SOUND_BYTES_PER_SECOND,
);
assert.ok(
  PICTURE_COUNT * VOICE_SECONDS * DECODED_SOUND_BYTES_PER_SECOND >
    MAX_LOADED_SOUND_BYTES,
  "The voices of a round must pass the sound limit",
);

const pictures = Array.from({ length: PICTURE_COUNT }, (_, index) => ({
  imageId: `image-${index + 1}`,
  fileId: `file-${index + 1}`,
  // Far enough apart to tell the pictures apart in a screenshot.
  color: [
    30 + (index % 6) * 40,
    30 + (Math.floor(index / 6) % 6) * 40,
    30 + Math.floor(index / 36) * 40,
  ],
}));
const assets = {};
const images = {};
for (const { imageId, fileId, color } of pictures) {
  assets[fileId] = {
    mime: "image/png",
    buffer: createPng(color, WIDTH, HEIGHT),
  };
  images[imageId] = {
    fileId,
    fileType: "image/png",
    width: LISTED_WIDTH,
    height: LISTED_HEIGHT,
  };
}

const voices = {};
for (const [index, picture] of pictures.entries()) {
  picture.voiceId = `voice-${index + 1}`;
  picture.voiceFileId = `file-voice-${index + 1}`;
  // Each voice has its own bytes, so the package does not share them.
  assets[picture.voiceFileId] = {
    mime: "audio/wav",
    buffer: createWav(index + 1),
  };
  voices[picture.voiceId] = {
    fileId: picture.voiceFileId,
    fileType: "audio/wav",
    duration: VOICE_SECONDS,
  };
}

const SOUND_FILE_ID = "file-sound";
assets[SOUND_FILE_ID] = { mime: "audio/wav", buffer: createWav() };

// The first section shows this many pictures and then jumps to the second.
const FIRST_SECTION_PICTURE_COUNT = 3;
const pictureLines = pictures.map(({ imageId, voiceId }, index) => {
  const actions = {
    background: { resourceId: imageId, resourceType: "image" },
    voice: { resourceId: voiceId },
  };
  // Each section sets the control that listens for taps on its first line.
  if (index === 0 || index === FIRST_SECTION_PICTURE_COUNT) {
    actions.control = { resourceId: "control-1", resourceType: "control" };
  }
  // The first line of the second section starts music.
  if (index === FIRST_SECTION_PICTURE_COUNT) {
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
  return { id: `line-${index + 1}`, actions };
});
const jumpLine = (id, sectionId) => ({
  id,
  actions: { sectionTransition: { sceneId: "scene-1", sectionId } },
});

// Two sections that show a new picture on every line. Each ends in a jump to
// the other, so the story never ends and every plan crosses a jump.
const projectData = {
  screen: { width: WIDTH, height: HEIGHT, backgroundColor: "#000000" },
  resources: {
    images,
    sounds: {
      "sound-1": { fileId: SOUND_FILE_ID, fileType: "audio/wav" },
    },
    voices: { "scene-1": voices },
    controls: {
      "control-1": {
        id: "control-1",
        name: "Control",
        keyboard: { ctrl: { actions: { startSkipMode: {} } } },
        keyup: { ctrl: { actions: { stopSkipMode: {} } } },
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
        sections: {
          "section-1": {
            name: "Section One",
            lines: [
              ...pictureLines.slice(0, FIRST_SECTION_PICTURE_COUNT),
              jumpLine("line-jump-1", "section-2"),
            ],
          },
          "section-2": {
            name: "Section Two",
            lines: [
              ...pictureLines.slice(FIRST_SECTION_PICTURE_COUNT),
              jumpLine("line-jump-2", "section-1"),
            ],
          },
        },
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
  [
    ...pictures.flatMap(({ fileId, voiceFileId }) => [fileId, voiceFileId]),
    SOUND_FILE_ID,
  ].map((fileId) => [
    16 +
      manifestLength +
      manifest.chunks[manifest.assets[fileId].chunks[0]].start,
    fileId,
  ]),
);

const playerDir = new URL(
  process.env.PLAYER_DIR ?? "../../static/bundle/",
  import.meta.url,
);
const indexHtml = await readFile(new URL("index.html", playerDir));
const mainJs = await readFile(new URL("main.js", playerDir));

// Counts how often each file is read, and can stop answering reads.
let readCounts = new Map();
let holdReads = false;
let heldReads = [];
const server = createServer((request, response) => {
  if (request.url === "/main.js") {
    response.writeHead(200, { "content-type": "text/javascript" });
    response.end(mainJs);
    return;
  }
  if (request.url === "/package.bin") {
    const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range);
    const fileId = fileIdByRangeStart.get(Number(start));
    const send = () => {
      response.writeHead(206, {
        "cache-control": "no-store",
        "content-range": `bytes ${start}-${end}/${bundle.length}`,
      });
      response.end(bundle.subarray(Number(start), Number(end) + 1));
      if (fileId) {
        readCounts.set(fileId, (readCounts.get(fileId) ?? 0) + 1);
      }
    };
    if (holdReads) heldReads.push(send);
    else send();
    return;
  }
  response.writeHead(200, { "content-type": "text/html" });
  response.end(indexHtml);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

const totalReads = () =>
  Array.from(readCounts.values()).reduce((sum, count) => sum + count, 0);

// How long a wait allows for one picture to be read and shown.
const PICTURE_WAIT_MS = 20_000;

const until = async (description, check, timeoutMs = PICTURE_WAIT_MS) => {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await check();
    if (last === true) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail(`Timed out waiting for ${description}; last saw ${last}`);
};

try {
  for (const [name, engine] of Object.entries({ chromium, webkit })) {
    if (process.env.BROWSER && process.env.BROWSER !== name) continue;
    readCounts = new Map();
    holdReads = false;
    heldReads = [];
    const browser = await engine.launch({ headless: true });
    try {
      const page = await browser.newPage({
        viewport: { width: 640, height: 360 },
      });
      const pageErrors = [];
      page.on("pageerror", (error) => pageErrors.push(error.message));
      // The graphics engine warns when a sound it is asked to play is not
      // loaded.
      const missingSounds = [];
      page.on("console", (message) => {
        if (message.text().includes("asset not found")) {
          missingSounds.push(message.text());
        }
      });

      const readShownColor = async () => {
        const screenshot = await page.screenshot({
          clip: { x: 318, y: 178, width: 4, height: 4 },
        });
        return page.evaluate(async (base64) => {
          const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
          const bitmap = await createImageBitmap(new Blob([bytes]));
          const canvas = new OffscreenCanvas(4, 4);
          const context = canvas.getContext("2d");
          context.drawImage(bitmap, 0, 0);
          return Array.from(context.getImageData(1, 1, 1, 1).data.slice(0, 3));
        }, screenshot.toString("base64"));
      };
      const showsPicture = async (index) => {
        const shown = await readShownColor();
        const { color } = pictures[index];
        return (
          color.every((value, i) => Math.abs(value - shown[i]) <= 6) ||
          `color ${shown}, expected ${color}`
        );
      };
      const tap = () => page.mouse.click(320, 180);
      const assertPlayerRunning = async () => {
        assert.deepEqual(pageErrors, []);
        assert.deepEqual(missingSounds, []);
        assert.equal(await page.locator("#loading.error").count(), 0);
      };
      // Screens that waited for their pictures are drawn in order, so the
      // picture can still change after the taps stop.
      const waitForScreenToSettle = async (description) => {
        let lastColor = "";
        let unchangedSince = Date.now();
        await until(
          description,
          async () => {
            const color = (await readShownColor()).join();
            if (color !== lastColor) {
              lastColor = color;
              unchangedSince = Date.now();
            }
            return Date.now() - unchangedSince > 2000 || color;
          },
          120_000,
        );
      };

      await page.goto(origin);
      await page.locator("#loading.ready").waitFor();
      await tap();
      await until("the first picture", () => showsPicture(0));

      // The pictures after the first load without a tap. Half of the limit is
      // planned ahead: the shown picture and the ones after it that fit, with
      // their voices. Most of those are behind the jump to the second
      // section, and so is the music.
      const plannedAhead = Array.from(
        { length: PLANNED_AHEAD_COUNT },
        (_, index) => index + 1,
      );
      // They are read one after another, so the wait allows the time of one
      // picture for each of them.
      const plannedFileIds = [
        ...plannedAhead.flatMap((index) => [
          pictures[index].fileId,
          pictures[index].voiceFileId,
        ]),
        SOUND_FILE_ID,
      ];
      await until(
        "the next pictures, their voices and the music to be read",
        () => {
          const unread = plannedFileIds.filter(
            (fileId) => !readCounts.has(fileId),
          );
          return unread.length === 0 || `unread: ${unread.join(", ")}`;
        },
        plannedFileIds.length * PICTURE_WAIT_MS,
      );
      assert.equal(
        readCounts.has(pictures[PLANNED_AHEAD_COUNT + 1].fileId),
        false,
      );

      // With package reads unanswered, a tap can only show a line whose
      // picture and voice are already loaded.
      holdReads = true;
      for (const index of plannedAhead) {
        await tap();
        await until(`picture ${index + 1} with reads on hold`, () =>
          showsPicture(index),
        );
      }
      holdReads = false;
      heldReads.splice(0).forEach((send) => send());

      // Tapping faster than pictures load still leaves a working player.
      for (let count = 0; count < 12; count++) {
        await tap();
        await page.waitForTimeout(30);
      }
      await waitForScreenToSettle("the screen to settle after fast taps");
      await assertPlayerRunning();
      const shown = await readShownColor();
      let position = pictures.findIndex(({ color }) =>
        color.every((value, i) => Math.abs(value - shown[i]) <= 6),
      );
      assert.notEqual(position, -1, `Unknown picture color ${shown}`);

      // Two more rounds of the story. More pictures and voices pass than stay
      // loaded, so each one is freed, read again, and still shown or played.
      for (let count = 0; count < PICTURE_COUNT * 2; count++) {
        position = (position + 1) % PICTURE_COUNT;
        await tap();
        await until(`picture ${position + 1} after it was freed`, () =>
          showsPicture(position),
        );
      }
      await assertPlayerRunning();
      for (const fileId of pictures.flatMap((picture) => [
        picture.fileId,
        picture.voiceFileId,
      ])) {
        assert.ok(
          readCounts.get(fileId) >= 2,
          `${fileId} was read ${readCounts.get(fileId)} time(s), so it was never freed`,
        );
      }
      // The music plays on every screen once started, so it is never freed
      // and is read once.
      assert.equal(readCounts.get(SOUND_FILE_ID), 1);

      // Skip mode runs through the lines already read, faster than pictures
      // load, and past the memory limit.
      const readsBeforeSkip = totalReads();
      await page.keyboard.down("Control");
      await page.waitForTimeout(8000);
      await page.keyboard.up("Control");
      await waitForScreenToSettle("the screen to settle after skip mode");
      await assertPlayerRunning();
      assert.ok(
        totalReads() > readsBeforeSkip,
        "Skip mode did not move past the pictures that were loaded",
      );

      // The story continues in order from wherever skip mode stopped.
      const shownAfterSkip = await readShownColor();
      position = pictures.findIndex(({ color }) =>
        color.every((value, i) => Math.abs(value - shownAfterSkip[i]) <= 6),
      );
      assert.notEqual(position, -1, `Unknown picture color ${shownAfterSkip}`);
      for (let count = 0; count < 3; count++) {
        position = (position + 1) % PICTURE_COUNT;
        await tap();
        await until(`picture ${position + 1} after skip mode`, () =>
          showsPicture(position),
        );
      }
      await assertPlayerRunning();
      console.log(
        `${name}: preload, fast taps, freeing pictures and voices, and skip mode passed`,
      );
    } finally {
      await browser.close();
    }
  }
} finally {
  await new Promise((resolve) => server.close(resolve));
}
