import { describe, expect, it } from "vitest";
import {
  closeBlockedDeleteDialog,
  createInitialState,
  openBlockedDeleteDialog,
  openBlockedFolderDeleteDialog,
  selectViewData,
  setItems,
  setSelectedItemId,
} from "../../src/pages/audioEffects/audioEffects.store.js";
import { EN_I18N, JA_I18N, ZH_HANS_I18N } from "../support/i18n.js";

describe("audioEffects.store", () => {
  it("summarizes transition and update definitions in the catalog", () => {
    const state = createInitialState();
    setItems(
      { state },
      {
        data: {
          items: {
            crossfade: {
              id: "crossfade",
              type: "audioEffect",
              name: "Crossfade",
              audioEffect: {
                type: "transition",
                prev: {
                  volume: { keyframes: [{ value: 0, duration: 600 }] },
                },
                next: {
                  volume: {
                    initialValue: 0,
                    keyframes: [{ value: 100, duration: 900 }],
                  },
                },
              },
            },
            smooth: {
              id: "smooth",
              type: "audioEffect",
              name: "Smooth",
              audioEffect: {
                type: "update",
                tween: {
                  volume: {
                    initialValue: 72,
                    keyframes: [{ startValue: 61, value: 50, duration: 300 }],
                  },
                  playbackRate: { keyframes: [] },
                },
              },
            },
          },
          tree: [{ id: "crossfade" }, { id: "smooth" }],
        },
      },
    );
    setSelectedItemId({ state }, { itemId: "crossfade" });

    const viewData = selectViewData({ state, i18n: EN_I18N });
    const catalogItems = viewData.catalogGroups.flatMap(
      (group) => group.children,
    );
    expect(catalogItems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "crossfade",
          cardKind: "animation",
          animationType: "transition",
          audioEffectTypeLabel: "Transition",
          transitionTimelineDuration: 900,
          transitionOutgoingLabel: "Outgoing",
          transitionIncomingLabel: "Incoming",
          maskTimelineRows: [],
          maskTimelineDefaultValues: {},
          prevProperties: {
            volume: {
              label: "Volume",
              initialValue: undefined,
              keyframes: [expect.objectContaining({ duration: 600, value: 0 })],
            },
          },
          nextProperties: {
            volume: {
              label: "Volume",
              initialValue: 0,
              keyframes: [
                expect.objectContaining({ duration: 900, value: 100 }),
              ],
            },
          },
          summary: "Outgoing: Volume · 600ms · Incoming: Volume · 900ms",
        }),
        expect.objectContaining({
          id: "smooth",
          cardKind: "animation",
          animationType: "update",
          audioEffectTypeLabel: "Update",
          updateProperties: {
            volume: expect.objectContaining({
              label: "Volume",
              initialValue: 72,
            }),
            playbackRate: expect.objectContaining({ label: "Playback Rate" }),
          },
          summary: "Volume, Playback Rate",
        }),
      ]),
    );
    expect(viewData).toMatchObject({
      selectedAudioEffectTypeLabel: "Transition",
      selectedAudioEffectSummary:
        "Outgoing: Volume · 600ms · Incoming: Volume · 900ms",
      selectedResourceId: "audioEffects",
      resourceCategory: "animatedAssets",
      openButton: "Open",
    });
    expect(viewData.itemContextMenuItems[0]).toMatchObject({
      label: "Open",
      value: "edit-item",
    });
    expect(viewData.addForm).not.toHaveProperty("sticky");
    expect(viewData.addForm.actions).toEqual({
      buttons: [
        {
          id: "submit",
          variant: "pr",
          validate: true,
          label: "Create",
        },
      ],
    });
    expect(viewData.editForm).not.toHaveProperty("sticky");
    expect(viewData.editForm.actions).toEqual({
      buttons: [
        {
          id: "submit",
          variant: "pr",
          validate: true,
          label: "Update",
        },
      ],
    });
    expect(viewData).toMatchObject({
      isEditDialogOpen: false,
      editDefaultValues: { name: "", description: "", tagIds: [] },
    });
  });

  it.each([
    [EN_I18N, "Continue", "Create"],
    [JA_I18N, "続ける", "作成"],
    [ZH_HANS_I18N, "继续", "创建"],
  ])(
    "provides the page-specific create labels in every catalog",
    (i18n, animationLabel, audioEffectLabel) => {
      expect(i18n.animationsPage.continueButton).toBe(animationLabel);
      expect(i18n.audioEffectsPage.createButton).toBe(audioEffectLabel);
    },
  );

  it("names the audio effect or folder that cannot be deleted", () => {
    const state = createInitialState();
    setItems(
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

    openBlockedDeleteDialog({ state }, { itemId: "effect-1" });
    expect(selectViewData({ state, i18n: EN_I18N })).toMatchObject({
      blockedDeleteItemId: "effect-1",
      blockedDeleteItemName: "Effect One",
      blockedDeleteFolderId: undefined,
    });

    closeBlockedDeleteDialog({ state });
    openBlockedFolderDeleteDialog({ state }, { folderId: "folder-1" });
    expect(selectViewData({ state, i18n: EN_I18N })).toMatchObject({
      blockedDeleteItemId: undefined,
      blockedDeleteFolderId: "folder-1",
      blockedDeleteFolderName: "Folder One",
    });

    closeBlockedDeleteDialog({ state });
    expect(selectViewData({ state, i18n: EN_I18N })).toMatchObject({
      blockedDeleteItemId: undefined,
      blockedDeleteFolderId: undefined,
    });
  });
});
