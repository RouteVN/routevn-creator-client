import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EN_I18N } from "../support/i18n.js";
import * as characterSprites from "../../src/pages/characterSprites/characterSprites.handlers.js";
import * as fonts from "../../src/pages/fonts/fonts.handlers.js";
import * as images from "../../src/pages/images/images.handlers.js";
import * as sounds from "../../src/pages/sounds/sounds.handlers.js";
import * as videos from "../../src/pages/videos/videos.handlers.js";

const PAGES = { images, sounds, videos, fonts, characterSprites };

const createDeps = ({ interruptedPick, files = [] } = {}) => ({
  i18n: EN_I18N,
  appService: {
    getDocumentDirection: () => "ltr",
    getPayload: vi.fn(() => ({ p: "project-1" })),
    takeInterruptedPick: vi.fn((type) =>
      type === "upload" ? interruptedPick : undefined,
    ),
    pickFiles: vi.fn(async () => files),
    registerBeforeNavigation: vi.fn(() => () => {}),
    showAlert: vi.fn(),
    showDropdownMenu: vi.fn(async () => ({ item: { key: "image" } })),
  },
  projectService: {
    prepareResourceUsage: vi.fn(async () => {}),
    validateImageUploadFiles: vi.fn(async (picked) => ({
      files: picked,
      rejected: [],
    })),
    importImageFile: vi.fn(async ({ imageId }) => ({ valid: true, imageId })),
    getState: vi.fn(() => ({ images: { tree: [], items: {} } })),
  },
  store: {
    selectCharacterId: vi.fn(() => "character-1"),
    selectFolderById: vi.fn(({ folderId }) => ({
      id: folderId,
      type: "folder",
    })),
    selectSpriteTreeContainsItem: vi.fn(() => true),
    addPendingUploads: vi.fn(),
    updatePendingUpload: vi.fn(),
    removePendingUploads: vi.fn(),
    setTagsData: vi.fn(),
    setItems: vi.fn(),
    setProjectResolution: vi.fn(),
    setSelectedItemId: vi.fn(),
    setSelectedFolderId: vi.fn(),
  },
  refs: {},
  render: vi.fn(),
});

describe.each(Object.entries(PAGES))(
  "an upload on the %s page that Android interrupted",
  (_name, page) => {
    beforeEach(() => {
      vi.stubGlobal("requestAnimationFrame", (callback) => callback());
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    const pickFrom = async (deps, detail) => {
      await page.handleUploadClick(deps, {
        _event: { currentTarget: undefined, detail },
      });
      return deps.appService.pickFiles.mock.calls[0][0];
    };

    it("carries on in the same folder when the page mounts", async () => {
      // What the page that is gone left with its request.
      const { resume } = await pickFrom(createDeps(), { groupId: "folder-1" });
      expect(resume).toEqual({ type: "upload", groupId: "folder-1" });

      const interruptedPick = { resume };
      const deps = createDeps({ interruptedPick });
      const mounted = page.handleAfterMount(deps);
      // The app drops a pick that was not taken while the page mounted.
      expect(deps.appService.takeInterruptedPick).toHaveBeenCalledOnce();
      await mounted;
      await vi.waitFor(() =>
        expect(deps.appService.pickFiles).toHaveBeenCalledOnce(),
      );

      expect(deps.appService.pickFiles).toHaveBeenCalledWith(
        expect.objectContaining({ resume, interruptedPick, multiple: true }),
      );
      expect(deps.appService.showDropdownMenu).not.toHaveBeenCalled();
    });

    it("picks nothing when there is no interrupted pick", async () => {
      const deps = createDeps();

      await page.handleAfterMount(deps);

      expect(deps.appService.pickFiles).not.toHaveBeenCalled();
    });
  },
);

it("adds the images picked before the interruption to their folder", async () => {
  vi.stubGlobal("requestAnimationFrame", (callback) => callback());
  const file = new File(["image"], "one.png", { type: "image/png" });
  const deps = createDeps({
    interruptedPick: { resume: { type: "upload", groupId: "folder-1" } },
    files: [file],
  });

  await images.handleAfterMount(deps);

  await vi.waitFor(() =>
    expect(deps.projectService.importImageFile).toHaveBeenCalledWith(
      expect.objectContaining({ file, parentId: "folder-1" }),
    ),
  );
  vi.unstubAllGlobals();
});
