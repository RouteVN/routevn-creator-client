import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as audioEffectsStore from "../../src/pages/audioEffects/audioEffects.store.js";
import { EN_I18N } from "../support/i18n.js";
import { renderViewTree, viewElements } from "../support/renderView.js";

// The page's view, rendered from its real store with one audio effect in a
// folder, after `setup` has changed the state.
const renderPage = (setup) => {
  const state = audioEffectsStore.createInitialState();
  audioEffectsStore.setItems(
    { state },
    {
      data: {
        items: {
          "folder-1": { id: "folder-1", type: "folder", name: "Folder One" },
          "effect-1": {
            id: "effect-1",
            type: "audioEffect",
            name: "Effect One",
            audioEffect: { type: "update", tween: {} },
          },
        },
        tree: [{ id: "folder-1", children: [{ id: "effect-1" }] }],
      },
    },
  );
  setup(state);
  return renderViewTree(
    "src/pages/audioEffects/audioEffects.view.yaml",
    audioEffectsStore.selectViewData({ state, i18n: EN_I18N }),
  );
};

const findElement = (tree, sel, id) =>
  viewElements(tree).find(
    (node) =>
      node.sel === sel && (id === undefined || node.data?.attrs?.id === id),
  );

const usageElements = (tree) =>
  viewElements(tree).filter((node) => node.sel === "rvn-resource-usage");

describe("audio effects page view", () => {
  it("ends the selected audio effect's detail panel with where it is used", () => {
    const tree = renderPage((state) => {
      audioEffectsStore.setSelectedItemId({ state }, { itemId: "effect-1" });
    });
    const panel = viewElements(tree).find((node) =>
      node.children?.some((child) => child.sel === "rvn-resource-usage"),
    );

    // The list is the last field. Only the space that lets it scroll clear of
    // the help button follows it.
    expect(panel.children.at(-2).sel).toBe("rvn-resource-usage");
    expect(panel.children.at(-1).data.attrs["aria-hidden"]).toBe("true");
    expect(usageElements(tree)).toHaveLength(1);
    expect(usageElements(tree)[0].data.props).toEqual({
      key: "effect-1",
      resourceType: "audioEffects",
      resourceId: "effect-1",
      resourceName: "Effect One",
    });
  });

  it("lists where the audio effect is used in the mobile detail sheet", () => {
    const tree = renderPage((state) => {
      audioEffectsStore.setUiConfig({ state }, { uiConfig: { id: "touch" } });
      audioEffectsStore.setSelectedItemId({ state }, { itemId: "effect-1" });
    });
    const sheet = findElement(tree, "rvn-mobile-sheet", "mobileDetailSheet");

    expect(usageElements(sheet)).toHaveLength(1);
    expect(usageElements(sheet)[0].data.props).toMatchObject({
      resourceType: "audioEffects",
      resourceId: "effect-1",
    });
  });

  it("does not list where a folder is used", () => {
    const tree = renderPage((state) => {
      audioEffectsStore.setSelectedFolderId(
        { state },
        { folderId: "folder-1" },
      );
    });

    expect(usageElements(tree)).toEqual([]);
  });

  it("opens the list of where an audio effect or a folder's audio effects are used when they cannot be deleted", () => {
    const itemTree = renderPage((state) => {
      audioEffectsStore.openBlockedDeleteDialog(
        { state },
        { itemId: "effect-1" },
      );
    });
    expect(
      findElement(itemTree, "rvn-resource-usage", "blockedDeleteDialog").data
        .props,
    ).toMatchObject({
      mode: "blocked-delete",
      resourceType: "audioEffects",
      resourceId: "effect-1",
      resourceName: "Effect One",
    });

    const folderTree = renderPage((state) => {
      audioEffectsStore.openBlockedFolderDeleteDialog(
        { state },
        { folderId: "folder-1" },
      );
    });
    expect(
      findElement(folderTree, "rvn-resource-usage", "blockedFolderDeleteDialog")
        .data.props,
    ).toMatchObject({
      mode: "blocked-folder-delete",
      resourceType: "audioEffects",
      folderId: "folder-1",
      folderName: "Folder One",
    });
    expect(usageElements(renderPage(() => {}))).toEqual([]);
  });
});

describe("audio effects views", () => {
  it("wires catalog CRUD, tags, mobile detail, and editor navigation", () => {
    const view = readFileSync(
      new URL(
        "../../src/pages/audioEffects/audioEffects.view.yaml",
        import.meta.url,
      ),
      "utf8",
    );

    for (const handler of [
      "handleAddAudioEffectClick",
      "handleAudioEffectItemEdit",
      "handleAudioEffectItemDoubleClick",
      "handleItemDuplicate",
      "handleItemDelete",
      "handleEditFormAction",
      "handleDetailTagValueChange",
      "handleFileExplorerTargetChanged",
    ]) {
      expect(view).toContain(`handler: ${handler}`);
    }
    expect(view).toContain("rvn-catalog-resources-view#groupview");
    expect(view).toContain("rtgl-button#mobileDetailOpenButton");
    expect(view).toContain("rtgl-dialog#editDialog");
    expect(view).toContain("rtgl-form#editForm");
    expect(view).toContain("md-layout=fixed-top:");
    expect(view).not.toContain("md-layout=fixed-top p=none");
    expect(view).toContain("slot=content d=v w=f h=f overflow=hidden");
    expect(view).toContain("rtgl-form#editForm");
    expect(view).toContain("w=f h=f");
    expect(view).not.toContain("rtgl-button#editSubmitButton");

    const catalogView = readFileSync(
      new URL(
        "../../src/components/catalogResourcesView/catalogResourcesView.view.yaml",
        import.meta.url,
      ),
      "utf8",
    );
    expect(catalogView).toContain("$elif item.cardKind == 'animation'");
    expect(catalogView).toContain("${item.transitionOutgoingLabel}");
    expect(catalogView).toContain("${item.transitionIncomingLabel}");
    expect(catalogView).toContain("rvn-keyframe-timeline");
  });

  it("keeps transition and update controls on their respective editor paths", () => {
    const view = readFileSync(
      new URL(
        "../../src/pages/audioEffectsEditor/audioEffectsEditor.view.yaml",
        import.meta.url,
      ),
      "utf8",
    );

    expect(view).toContain("$if isTransition");
    expect(view).not.toContain("transitionForm");
    expect(view).toContain("rvn-keyframe-timeline#updateTimeline");
    expect(view).toContain("rvn-keyframe-timeline#transitionRuler");
    expect(view).toContain("rvn-keyframe-timeline#previousTimeline");
    expect(view).toContain("rvn-keyframe-timeline#nextTimeline");
    expect(view).toContain("handler: handleAddKeyframeFromTimeline");
    expect(view).toContain("handler: handleKeyframeDurationChange");
    expect(view).toContain("handler: handlePropertyNameClick");
    expect(view).toContain("rvn-resizable-panel#timelineDetailsPanel");
    expect(view).toContain("rvn-detail-view#selectedKeyframeDetails");
    expect(view).toContain("handler: handleSelectedKeyframeEditClick");
    expect(view).toContain("handler: handleSelectedKeyframeDelayChange");
    expect(view).not.toMatch(/#[^'"\s]*_/);
  });
});
