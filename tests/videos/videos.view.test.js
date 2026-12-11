import { readFileSync } from "fs";
import yaml from "js-yaml";
import { describe, expect, it } from "vitest";
import { EN_I18N } from "../support/i18n.js";
import { renderViewTree, viewElements } from "../support/renderView.js";
import * as videosStore from "../../src/pages/videos/videos.store.js";

const VIDEOS_VIEW_PATH = "src/pages/videos/videos.view.yaml";

const createVideosContext = () => {
  const context = { state: videosStore.createInitialState(), i18n: EN_I18N };
  videosStore.setItems(context, {
    data: {
      tree: [{ id: "folder-1", children: [{ id: "video-1" }] }],
      items: {
        "folder-1": { id: "folder-1", type: "folder", name: "Folder One" },
        "video-1": {
          id: "video-1",
          type: "video",
          name: "Video One",
          parentId: "folder-1",
        },
      },
    },
  });
  return context;
};

// The videos page rendered after `setup` runs on its store.
const renderVideosView = (setup) => {
  const context = createVideosContext();
  setup(context);

  return renderViewTree(VIDEOS_VIEW_PATH, videosStore.selectViewData(context));
};

// The "Used in" lists in `tree`, as the props each one gets.
const selectResourceUsages = (tree) =>
  viewElements(tree)
    .filter((element) => element.sel === "rvn-resource-usage")
    .map((element) => ({ id: element.data.attrs.id, ...element.data.props }));

const findElementById = (tree, id) =>
  viewElements(tree).find((element) => element.data?.attrs?.id === id);

describe("videos view usage", () => {
  it("ends the detail fields with where the video is used", () => {
    const context = createVideosContext();
    videosStore.setSelectedItemId(context, { itemId: "video-1" });

    const viewData = videosStore.selectViewData(context);

    expect(viewData.detailFields.at(-1)).toEqual({
      type: "slot",
      slot: "resource-usage",
      label: "",
    });
    expect(viewData.mobileDetailFields.at(-1)).toMatchObject({
      slot: "resource-usage",
    });
  });

  it("lists where the selected video is used in the detail panel", () => {
    const tree = renderVideosView((context) => {
      videosStore.setSelectedItemId(context, { itemId: "video-1" });
    });

    expect(selectResourceUsages(findElementById(tree, "detailView"))).toEqual([
      expect.objectContaining({
        slot: "resource-usage",
        resourceType: "videos",
        resourceId: "video-1",
        resourceName: "Video One",
      }),
    ]);
  });

  it("lists where the selected video is used in the mobile detail sheet", () => {
    const tree = renderVideosView((context) => {
      videosStore.setUiConfig(context, { uiConfig: { id: "touch" } });
      videosStore.setSelectedItemId(context, { itemId: "video-1" });
    });

    expect(
      selectResourceUsages(findElementById(tree, "mobileDetailView")),
    ).toEqual([
      expect.objectContaining({
        slot: "resource-usage",
        resourceType: "videos",
        resourceId: "video-1",
        resourceName: "Video One",
      }),
    ]);
  });

  it("lists no usage for a selected folder", () => {
    const tree = renderVideosView((context) => {
      videosStore.setSelectedFolderId(context, { folderId: "folder-1" });
    });

    expect(findElementById(tree, "detailView")).toBeDefined();
    expect(selectResourceUsages(tree)).toEqual([]);
  });

  it("shows why a video or a folder cannot be deleted", () => {
    expect(
      selectResourceUsages(
        renderVideosView((context) => {
          videosStore.openBlockedDeleteDialog(context, { itemId: "video-1" });
        }),
      ),
    ).toEqual([
      expect.objectContaining({
        id: "blockedDeleteDialog",
        mode: "blocked-delete",
        resourceType: "videos",
        resourceId: "video-1",
        resourceName: "Video One",
      }),
    ]);
    expect(
      selectResourceUsages(
        renderVideosView((context) => {
          videosStore.openBlockedFolderDeleteDialog(context, {
            folderId: "folder-1",
          });
        }),
      ),
    ).toEqual([
      expect.objectContaining({
        id: "blockedFolderDeleteDialog",
        mode: "blocked-folder-delete",
        resourceType: "videos",
        folderId: "folder-1",
        folderName: "Folder One",
      }),
    ]);

    const { refs } = yaml.load(
      readFileSync(new URL(`../../${VIDEOS_VIEW_PATH}`, import.meta.url)),
    );
    for (const refName of [
      "blockedDeleteDialog",
      "blockedFolderDeleteDialog",
    ]) {
      expect(refs[refName].eventListeners.close.handler).toBe(
        "handleBlockedDeleteDialogClose",
      );
    }
  });
});

describe("videos view", () => {
  it("keeps the desktop detail thumbnail borderless and display-only", () => {
    const videosView = readFileSync(
      new URL("../../src/pages/videos/videos.view.yaml", import.meta.url),
      "utf8",
    );
    const detailFrameStyleStart = videosView.indexOf(
      '".videoDetailPreviewFrame":',
    );
    const detailFrameStyles = videosView.slice(
      detailFrameStyleStart,
      videosView.indexOf("\ntemplate:", detailFrameStyleStart),
    );

    expect(detailFrameStyleStart).toBeGreaterThan(-1);
    expect(detailFrameStyles).toContain("width: 100%");
    expect(detailFrameStyles).toContain("aspect-ratio: 16 / 9");
    expect(detailFrameStyles).toContain("pointer-events: none");
    expect(detailFrameStyles).not.toContain("padding:");
    expect(detailFrameStyles).not.toContain("box-shadow:");
    expect(videosView).toContain(
      'div#detailVideoPreview.videoDetailPreviewFrame slot="video-thumbnail-file-id"',
    );
    expect(videosView).toContain(
      "rvn-file-image fileId=${selectedPreviewFileId} w=f h=f",
    );
    expect(videosView).not.toContain("detailThumbnail:");
    expect(videosView).not.toContain("detailThumbnailPlaceholder");
    expect(videosView).not.toContain("handler: handleFormExtraEvent");
  });
});
