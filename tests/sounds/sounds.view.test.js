import { readFileSync } from "fs";
import yaml from "js-yaml";
import { describe, expect, it } from "vitest";
import { EN_I18N } from "../support/i18n.js";
import { renderViewTree, viewElements } from "../support/renderView.js";
import * as soundsStore from "../../src/pages/sounds/sounds.store.js";

const SOUNDS_VIEW_PATH = "src/pages/sounds/sounds.view.yaml";

// The sounds page rendered after `setup` runs on its store.
const renderSoundsView = (setup) => {
  const context = { state: soundsStore.createInitialState(), i18n: EN_I18N };
  soundsStore.setItems(context, {
    data: {
      tree: [{ id: "folder-1", children: [{ id: "sound-1" }] }],
      items: {
        "folder-1": { id: "folder-1", type: "folder", name: "Folder One" },
        "sound-1": {
          id: "sound-1",
          type: "sound",
          name: "Sound One",
          parentId: "folder-1",
        },
      },
    },
  });
  setup(context);

  return renderViewTree(SOUNDS_VIEW_PATH, soundsStore.selectViewData(context));
};

// The "Used in" lists in `tree`, as the props each one gets.
const selectResourceUsages = (tree) =>
  viewElements(tree)
    .filter((element) => element.sel === "rvn-resource-usage")
    .map((element) => ({ id: element.data.attrs.id, ...element.data.props }));

const findElementById = (tree, id) =>
  viewElements(tree).find((element) => element.data?.attrs?.id === id);

describe("sounds view usage", () => {
  it("lists where the selected sound is used in the detail panel", () => {
    const tree = renderSoundsView((context) => {
      soundsStore.setSelectedItemId(context, { itemId: "sound-1" });
    });

    expect(selectResourceUsages(findElementById(tree, "detailView"))).toEqual([
      expect.objectContaining({
        slot: "resource-usage",
        resourceType: "sounds",
        resourceId: "sound-1",
        resourceName: "Sound One",
      }),
    ]);
  });

  it("lists where the selected sound is used in the mobile detail sheet", () => {
    const tree = renderSoundsView((context) => {
      soundsStore.setUiConfig(context, { uiConfig: { id: "touch" } });
      soundsStore.setSelectedItemId(context, { itemId: "sound-1" });
    });

    expect(
      selectResourceUsages(findElementById(tree, "mobileDetailView")),
    ).toEqual([
      expect.objectContaining({
        slot: "resource-usage",
        resourceType: "sounds",
        resourceId: "sound-1",
        resourceName: "Sound One",
      }),
    ]);
  });

  it("lists no usage for a selected folder", () => {
    const tree = renderSoundsView((context) => {
      soundsStore.setSelectedFolderId(context, { folderId: "folder-1" });
    });

    expect(findElementById(tree, "detailView")).toBeDefined();
    expect(selectResourceUsages(tree)).toEqual([]);
  });

  it("shows why a sound or a folder cannot be deleted", () => {
    expect(
      selectResourceUsages(
        renderSoundsView((context) => {
          soundsStore.openBlockedDeleteDialog(context, { itemId: "sound-1" });
        }),
      ),
    ).toEqual([
      expect.objectContaining({
        id: "blockedDeleteDialog",
        mode: "blocked-delete",
        resourceType: "sounds",
        resourceId: "sound-1",
        resourceName: "Sound One",
      }),
    ]);
    expect(
      selectResourceUsages(
        renderSoundsView((context) => {
          soundsStore.openBlockedFolderDeleteDialog(context, {
            folderId: "folder-1",
          });
        }),
      ),
    ).toEqual([
      expect.objectContaining({
        id: "blockedFolderDeleteDialog",
        mode: "blocked-folder-delete",
        resourceType: "sounds",
        folderId: "folder-1",
        folderName: "Folder One",
      }),
    ]);

    const { refs } = yaml.load(
      readFileSync(new URL(`../../${SOUNDS_VIEW_PATH}`, import.meta.url)),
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

describe("sounds view", () => {
  it("plays sounds from mobile long-press without changing desktop context menus", () => {
    const soundsView = readFileSync(
      new URL("../../src/pages/sounds/sounds.view.yaml", import.meta.url),
      "utf8",
    );

    const mobileBranchStart = soundsView.indexOf("$if showMobileTopTabs");
    const desktopBranchStart = soundsView.indexOf("$else:", mobileBranchStart);
    const desktopBranchEnd = soundsView.indexOf("$if showDetailPanel");
    const mobileBranch = soundsView.slice(
      mobileBranchStart,
      desktopBranchStart,
    );
    const desktopBranch = soundsView.slice(
      desktopBranchStart,
      desktopBranchEnd,
    );

    expect(mobileBranch).not.toContain("preview-on-mobile-context-menu");
    expect(desktopBranch).not.toContain("preview-on-mobile-context-menu");
  });

  it("shows play and delete actions in the mobile detail sheet", () => {
    const soundsView = readFileSync(
      new URL("../../src/pages/sounds/sounds.view.yaml", import.meta.url),
      "utf8",
    );

    const mobileDetailStart = soundsView.indexOf("$if showMobileDetailSheet");
    const editDialogStart = soundsView.indexOf("rtgl-dialog#editDialog");
    const mobileDetailBranch = soundsView.slice(
      mobileDetailStart,
      editDialogStart,
    );

    expect(mobileDetailBranch).toContain("mobileDetailPlayButton");
    expect(mobileDetailBranch).toContain("mobileDetailDeleteButton");
    expect(mobileDetailBranch).toContain("pre=play: ${previewButton}");
    expect(mobileDetailBranch).toContain("pre=trash: ${deleteButton}");

    expect(soundsView).toContain("handler: handleMobileDetailPlayClick");
    expect(soundsView).toContain("handler: handleMobileDetailDeleteClick");
  });

  it("keeps the desktop detail waveform display-only", () => {
    const soundsView = readFileSync(
      new URL("../../src/pages/sounds/sounds.view.yaml", import.meta.url),
      "utf8",
    );
    const detailFrameStyleStart = soundsView.indexOf(
      '".soundDetailPreviewFrame":',
    );
    const detailFrameStyles = soundsView.slice(
      detailFrameStyleStart,
      soundsView.indexOf("\ntemplate:", detailFrameStyleStart),
    );

    expect(detailFrameStyleStart).toBeGreaterThan(-1);
    expect(soundsView).toContain("#detailSoundPreview");
    expect(detailFrameStyles).toContain("width: 100%");
    expect(detailFrameStyles).toContain("aspect-ratio: 16 / 9");
    expect(detailFrameStyles).toContain("cursor: default");
    expect(detailFrameStyles).toContain("pointer-events: none");
    expect(detailFrameStyles).not.toContain("padding:");
    expect(detailFrameStyles).not.toContain("box-shadow:");
    expect(soundsView).toContain(
      'div#detailSoundPreview.soundDetailPreviewFrame slot="sound-waveform"',
    );
    expect(soundsView).toContain(
      "rvn-waveform-visualizer waveformDataFileId=${selectedPreviewFileId} w=f h=f",
    );
    expect(soundsView).not.toContain("detailWaveform:");
    expect(soundsView).not.toContain("detailWaveformPlaceholder");
    expect(soundsView).not.toContain("handler: handleFormExtraEvent");
  });

  it("keeps the edit dialog waveform within the form width", () => {
    const soundsView = readFileSync(
      new URL("../../src/pages/sounds/sounds.view.yaml", import.meta.url),
      "utf8",
    );

    expect(soundsView).toContain(
      'rtgl-view slot="sound-slot" w=f p=sm bw=xs bc=bo br=md cur=pointer style="min-width: 0; max-width: 100%; box-sizing: border-box; overflow: hidden;"',
    );
    expect(soundsView).toContain(
      "rvn-waveform-visualizer#editDialogWaveform waveformDataFileId=${editPreviewFileId} w=f h=110",
    );
    expect(soundsView).not.toContain(
      "rvn-waveform-visualizer#editDialogWaveform waveformDataFileId=${editPreviewFileId} w=400",
    );
  });

  it("shows a confirmation dialog for mobile detail deletes", () => {
    const soundsView = readFileSync(
      new URL("../../src/pages/sounds/sounds.view.yaml", import.meta.url),
      "utf8",
    );

    expect(soundsView).toContain(
      "rtgl-dialog#mobileDeleteDialog ?open=${mobileDeleteDialogOpen}",
    );
    expect(soundsView).toContain("handler: handleMobileDeleteDialogClose");
    expect(soundsView).toContain("handler: handleMobileDeleteDialogCancel");
    expect(soundsView).toContain("handler: handleMobileDeleteDialogConfirm");
    expect(soundsView).toContain("mobileDeleteDialogMessage");
    expect(soundsView).toContain(
      "rtgl-button#mobileDeleteConfirmButton v=pr pre=trash",
    );
  });

  it("sizes the bottom audio player from view data offsets", () => {
    const soundsView = readFileSync(
      new URL("../../src/pages/sounds/sounds.view.yaml", import.meta.url),
      "utf8",
    );

    expect(soundsView).toContain(
      'style="inset-inline-start: ${audioPlayerLeft}px; inset-inline-end: ${audioPlayerRight}px; bottom: ${audioPlayerBottom};"',
    );
    expect(soundsView).toContain(":mobileLayout=${mobileLayout}");
    expect(soundsView).toContain("z=1500");
    expect(soundsView).toContain("bottom: ${audioPlayerBottom};");
  });

  it("passes bottom scroll room to the media grid", () => {
    const soundsView = readFileSync(
      new URL("../../src/pages/sounds/sounds.view.yaml", import.meta.url),
      "utf8",
    );

    expect(soundsView).toContain("scroll-bottom-padding=32vh");
    expect(soundsView).not.toContain(
      ":scrollBottomPadding=${gridScrollBottomPadding}",
    );
  });
});
