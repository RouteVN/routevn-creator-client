import { produce } from "immer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EN_I18N } from "../support/i18n.js";
import { encodeGif } from "../support/gifEncoder.js";

// Only the canvas work is replaced: the GIF is read by the app's own service.
vi.mock("../../src/deps/clients/web/imageTexture.js", () => ({
  getMaxTextureSize: vi.fn(() => 4096),
}));

vi.mock("../../src/deps/clients/web/spritesheetCanvas.js", () => ({
  renderSpritesheetImage: vi.fn(async () => new Blob(["sheet"])),
  cropSpritesheetFrames: vi.fn(async () => []),
  readImageSizeFromUrl: vi.fn(async () => ({ width: 16, height: 16 })),
  encodePngFromPixels: vi.fn(async ({ pixels }) => new Blob([pixels])),
}));

const storeModule = await import(
  "../../src/components/spritesheetFramesEditor/spritesheetFramesEditor.store.js"
);
const { handleAddPicturesClick, handleFramesDrop } = await import(
  "../../src/components/spritesheetFramesEditor/spritesheetFramesEditor.handlers.js"
);
const { createSpritesheetFramesService } = await import(
  "../../src/deps/services/shared/spritesheetFramesService.js"
);

// Runs store actions through Immer, as the component store does.
const createStore = () => {
  let state = storeModule.createInitialState();
  const store = {
    get state() {
      return state;
    },
  };
  for (const [name, fn] of Object.entries(storeModule)) {
    if (name === "createInitialState") {
      continue;
    }
    store[name] = name.startsWith("select")
      ? (payload) => fn({ state, i18n: EN_I18N }, payload)
      : (payload) => {
          state = produce(state, (draft) => {
            fn({ state: draft }, payload);
          });
        };
  }
  return store;
};

// A 4-frame walk: 100, 200, 50 and 300 ms.
const createWalkGif = () =>
  new File(
    [
      encodeGif({
        width: 2,
        height: 2,
        palette: [
          [0, 0, 0],
          [255, 0, 0],
          [0, 0, 255],
        ],
        frames: [10, 20, 5, 30].map((delay, index) => ({
          width: 2,
          height: 2,
          indexes: [1, 2, 2, index % 2 ? 1 : 2],
          delay,
        })),
      }),
    ],
    "walk.gif",
    { type: "image/gif" },
  );

const createDeps = ({ pickedFiles = [] } = {}) => ({
  store: createStore(),
  i18n: EN_I18N,
  render: vi.fn(),
  dispatchEvent: vi.fn(),
  appService: {
    pickFiles: vi.fn(async () => pickedFiles),
    showToast: vi.fn(),
  },
  projectService: createSpritesheetFramesService({
    getFileContent: vi.fn(),
    uploadFiles: vi.fn(),
  }),
});

const readClip = (deps) => {
  const { clips, frames } = deps.store.state;
  const namesByKey = new Map(frames.map((frame) => [frame.key, frame.name]));
  return {
    fps: clips[0].fps,
    frames: clips[0].entries.map((entry) => [
      namesByKey.get(entry.frameKey),
      entry.hold,
    ]),
  };
};

describe("spritesheetFramesEditor GIF pictures", () => {
  beforeEach(() => {
    let nextUrl = 0;
    vi.stubGlobal("URL", {
      createObjectURL: vi.fn(() => {
        nextUrl += 1;
        return `blob:${nextUrl}`;
      }),
      revokeObjectURL: vi.fn(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("offers GIFs and adds a picked GIF's frames with their timing", async () => {
    const deps = createDeps({ pickedFiles: [createWalkGif()] });
    deps.store.loadDraft({ frames: [], sourceKind: "pictures" });

    await handleAddPicturesClick(deps);

    expect(deps.appService.pickFiles).toHaveBeenCalledWith({
      accept: ".png,.webp,.jpg,.jpeg,.gif",
      multiple: true,
    });
    expect(deps.appService.showToast).not.toHaveBeenCalled();
    expect(readClip(deps)).toEqual({
      fps: 20,
      frames: [
        ["walk_1", 2],
        ["walk_2", 4],
        ["walk_3", 1],
        ["walk_4", 6],
      ],
    });
    expect(deps.store.selectViewData()).toMatchObject({
      fpsValue: 20,
      frameSizeText: "2 × 2",
    });
  });

  it("adds a dropped GIF's frames after the clip's own, at its FPS", async () => {
    const deps = createDeps();
    deps.store.loadDraft({ frames: [], sourceKind: "pictures" });
    deps.store.addFrames({
      frames: [{ name: "idle", url: "blob:idle", width: 2, height: 2 }],
    });

    await handleFramesDrop(deps, {
      _event: { dataTransfer: { files: [createWalkGif()] } },
    });

    expect(readClip(deps)).toEqual({
      fps: 12,
      frames: [
        ["idle", 1],
        ["walk_1", 1],
        ["walk_2", 2],
        ["walk_3", 1],
        ["walk_4", 4],
      ],
    });
  });
});
