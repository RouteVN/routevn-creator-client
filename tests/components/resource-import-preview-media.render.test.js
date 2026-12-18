// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { createComponent, createI18nRuntime } from "@rettangoli/fe";
import yaml from "js-yaml";
import { parse } from "jempl";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import * as handlers from "../../src/components/resource-import-preview-media/resource-import-preview-media.handlers.js";
import * as store from "../../src/components/resource-import-preview-media/resource-import-preview-media.store.js";
import * as playerHandlers from "../../src/components/audioPlayer/audioPlayer.handlers.js";
import * as playerStore from "../../src/components/audioPlayer/audioPlayer.store.js";

const readYaml = (path) =>
  yaml.load(readFileSync(new URL(path, import.meta.url), "utf8"));

const readView = (path) => {
  const view = readYaml(path);
  view.template = parse(view.template);
  return view;
};

const view = readView(
  "../../src/components/resource-import-preview-media/resource-import-preview-media.view.yaml",
);
const schema = readYaml(
  "../../src/components/resource-import-preview-media/resource-import-preview-media.schema.yaml",
);

// Components read their text from the i18n runtime the app sets up.
const i18nRuntime = createI18nRuntime({
  defaultLocale: "en",
  locales: ["en"],
  initialCatalogs: {
    en: yaml.load(readFileSync("src/i18n/en.yaml", "utf8")),
  },
});

const projectService = { cancelResourceImport() {} };
const appService = { showAlertWhenIdle: vi.fn() };
// The app's input mode; tests set a touch screen's.
const uiConfig = { id: "desktop" };
// The audio service, which tells the player when a sound has loaded.
const releaseAudio = vi.fn();
const audioListeners = new Map();
const audioService = {
  acquire: vi.fn(() => releaseAudio),
  on: vi.fn((event, listener) => audioListeners.set(event, listener)),
  off: vi.fn(),
  loadAudio: vi.fn(async () => {
    audioListeners.get("loaded")({ duration: 60 });
    return { duration: 60 };
  }),
  play: vi.fn(async () => {}),
  stop: vi.fn(),
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

const soundPreview = () => ({
  valid: true,
  preview: {
    bytes: new Uint8Array([1, 2, 3]),
    mimeType: "audio/mpeg",
    kind: "audio",
  },
});

const mountMedia = ({ sourceFileId, label, bar = false }) => {
  const media = document.createElement(
    "rvn-resource-import-preview-media-render-test",
  );
  media.setAttribute("planId", "plan-1");
  media.setAttribute("sourceFileId", sourceFileId);
  media.setAttribute("label", label);
  if (bar) media.setAttribute("bar", "");
  document.body.append(media);
  return media;
};

beforeAll(async () => {
  globalThis.CSSStyleSheet = class CSSStyleSheet {
    replaceSync() {}
  };
  // The player stays silent without Web Audio, which jsdom lacks.
  window.AudioContext = class {};
  URL.createObjectURL = vi.fn(() => "blob:sound");
  URL.revokeObjectURL = vi.fn();
  const deps = {
    projectService,
    appService,
    audioService,
    uiConfig,
    __rtglI18nRuntime: i18nRuntime,
  };
  customElements.define(
    "rvn-resource-import-preview-media-render-test",
    createComponent({ handlers, schema, store, view }, deps),
  );
  // The Sounds page's player, as the app has it.
  customElements.define(
    "rvn-audio-player",
    createComponent(
      {
        handlers: playerHandlers,
        store: playerStore,
        view: readView(
          "../../src/components/audioPlayer/audioPlayer.view.yaml",
        ),
        schema: readYaml(
          "../../src/components/audioPlayer/audioPlayer.schema.yaml",
        ),
      },
      deps,
    ),
  );
  await i18nRuntime.set("en");
});

afterEach(() => {
  delete projectService.loadResourceImportPreview;
  uiConfig.id = "desktop";
  vi.clearAllMocks();
});

afterAll(() => {
  delete window.AudioContext;
});

describe("resource-import-preview-media rendering", () => {
  it("plays a sound in a bar: the player's look while it loads, then the Sounds page's player, which starts it", async () => {
    const loaded = deferred();
    projectService.loadResourceImportPreview = vi.fn(() => loaded.promise);
    const media = mountMedia({
      sourceFileId: "file-sound",
      label: "Theme",
      bar: true,
    });
    await settle();

    expect(media.shadowRoot.querySelector("rvn-audio-player")).toBeNull();
    expect(media.shadowRoot.textContent).toContain("Loading audio...");
    expect(media.shadowRoot.querySelector("img")).toBeNull();
    expect(media.shadowRoot.querySelector("rtgl-svg")).toBeNull();

    loaded.resolve(soundPreview());
    await settle();
    await settle();

    const player = media.shadowRoot.querySelector("rvn-audio-player");
    expect(player.getAttribute("src")).toBe("blob:sound");
    expect(audioService.loadAudio).toHaveBeenCalledWith("blob:sound");
    expect(audioService.play).toHaveBeenCalledTimes(1);
    // Only the player, with the sound's name, and no music icon above it.
    expect(media.shadowRoot.querySelector("rtgl-svg[svg='music']")).toBeNull();
    expect(player.shadowRoot.textContent).toContain("Theme");
    // The desktop player's play button sits in its middle.
    expect(
      player.shadowRoot.querySelector("#playPauseBtn").getAttribute("pos"),
    ).toBe("abs");

    media.remove();
    expect(audioService.stop).toHaveBeenCalled();
    expect(releaseAudio).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:sound");
  });

  it("gives a sound's bar the player's compact controls on touch screens, as on the Sounds page", async () => {
    uiConfig.id = "touch";
    projectService.loadResourceImportPreview = vi.fn(async () =>
      soundPreview(),
    );
    const media = mountMedia({
      sourceFileId: "file-sound",
      label: "Theme",
      bar: true,
    });
    await settle();
    await settle();

    // The compact player's play button sits in its row, beside the time.
    const player = media.shadowRoot.querySelector("rvn-audio-player");
    expect(
      player.shadowRoot.querySelector("#playPauseBtn").getAttribute("pos"),
    ).toBe("rel");
    expect(player.shadowRoot.querySelector("#playerCloser")).not.toBeNull();

    media.remove();
  });

  it("says why a sound its bar cannot read failed, and closes the bar", async () => {
    projectService.loadResourceImportPreview = vi.fn(async () => ({
      valid: false,
      error: {
        code: "preview_unavailable",
        message: "This package preview is unavailable.",
      },
    }));
    const closed = vi.fn();
    document.body.addEventListener("audio-player-close", closed);
    const media = mountMedia({
      sourceFileId: "file-sound",
      label: "Theme",
      bar: true,
    });
    await settle();

    expect(closed).toHaveBeenCalledTimes(1);
    expect(appService.showAlertWhenIdle).toHaveBeenCalledWith({
      title: "Error",
      message: expect.stringContaining(
        "Could not play this audio. Please try again.",
      ),
    });
    const { message } = appService.showAlertWhenIdle.mock.calls[0][0];
    expect(message).toContain("Details:");
    expect(message).toContain("This package preview is unavailable.");

    document.body.removeEventListener("audio-player-close", closed);
    media.remove();
  });

  it("leaves a card's preview that cannot be read as an empty frame, without an alert", async () => {
    projectService.loadResourceImportPreview = vi.fn(async () => ({
      valid: false,
      error: { code: "preview_unavailable", message: "Unavailable." },
    }));
    const media = mountMedia({ sourceFileId: "file-image", label: "Forest" });
    await settle();

    expect(appService.showAlertWhenIdle).not.toHaveBeenCalled();
    expect(media.shadowRoot.querySelector("rtgl-svg[svg='image']")).not.toBe(
      null,
    );

    media.remove();
  });

  it("shows a still image on the Images page's transparency grid", async () => {
    projectService.loadResourceImportPreview = vi.fn(async () => ({
      valid: true,
      preview: {
        bytes: new Uint8Array([1, 2, 3]),
        mimeType: "image/png",
        kind: "image",
      },
    }));
    const media = mountMedia({ sourceFileId: "file-image", label: "Forest" });
    await settle();

    const image = media.shadowRoot.querySelector("img");
    expect(image.classList.contains("previewTransparencyGrid")).toBe(true);
    expect(image.getAttribute("style")).toBeNull();
    expect(view.styles[".previewTransparencyGrid"]).toMatchObject({
      "background-color": "#eef2f7",
      "background-size": "12px 12px",
    });

    media.remove();
  });
});
