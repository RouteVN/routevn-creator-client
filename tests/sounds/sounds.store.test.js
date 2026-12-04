import { describe, expect, it } from "vitest";
import { EN_I18N } from "../support/i18n.js";
import {
  closeBlockedDeleteDialog,
  closeMobileDeleteDialog,
  createInitialState,
  openBlockedDeleteDialog,
  openBlockedFolderDeleteDialog,
  openMobileDeleteDialog,
  selectMobileDeleteDialogItemId,
  selectViewData,
  setItems,
  setSelectedFolderId,
  setSelectedItemId,
  setUiConfig,
  updateAudioPlayerLeft,
  updateAudioPlayerRight,
} from "../../src/pages/sounds/sounds.store.js";

const createContext = () => ({
  state: createInitialState(),
  i18n: {
    resourcePages: {},
    soundsPage: {
      title: "Sounds",
      deleteButton: "Delete",
      deleteMessage: "Delete {itemName}? This cannot be undone.",
      deleteTargetFallback: "this sound",
      deleteTargetName: '"{name}"',
      deleteTitle: "Delete Sound",
    },
  },
});

describe("sounds store mobile delete dialog", () => {
  it("tracks the selected sound for delete confirmation", () => {
    const context = createContext();

    setItems(context, {
      data: {
        tree: [{ id: "sound-1" }],
        items: {
          "sound-1": {
            id: "sound-1",
            type: "sound",
            name: "Theme",
          },
        },
      },
    });

    openMobileDeleteDialog(context, {
      itemId: "sound-1",
    });

    const viewData = selectViewData(context);
    expect(viewData.mobileDeleteDialogOpen).toBe(true);
    expect(viewData.mobileDeleteDialogTitle).toBe("Delete Sound");
    expect(viewData.mobileDeleteDialogMessage).toBe(
      'Delete "Theme"? This cannot be undone.',
    );
    expect(viewData.mobileDeleteDialogConfirmLabel).toBe("Delete");
    expect(selectMobileDeleteDialogItemId(context)).toBe("sound-1");

    closeMobileDeleteDialog(context);

    expect(selectMobileDeleteDialogItemId(context)).toBeUndefined();
    expect(selectViewData(context).mobileDeleteDialogOpen).toBe(false);
  });
});

describe("sounds store usage", () => {
  const createSoundsContext = () => {
    const context = { state: createInitialState(), i18n: EN_I18N };
    setItems(context, {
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
    return context;
  };

  it("ends the detail panel with where the sound is used", () => {
    const context = createSoundsContext();
    setSelectedItemId(context, { itemId: "sound-1" });

    const viewData = selectViewData(context);

    expect(viewData.detailFields.at(-1)).toEqual({
      type: "slot",
      slot: "resource-usage",
      label: "",
    });
    expect(viewData.mobileDetailFields.at(-1)).toMatchObject({
      slot: "resource-usage",
    });
  });

  it("does not list usage for a folder", () => {
    const context = createSoundsContext();
    setSelectedFolderId(context, { folderId: "folder-1" });

    const { detailFields } = selectViewData(context);

    expect(detailFields.length).toBeGreaterThan(0);
    expect(detailFields).not.toContainEqual(
      expect.objectContaining({ slot: "resource-usage" }),
    );
  });

  it("names the sound or folder that cannot be deleted", () => {
    const context = createSoundsContext();

    openBlockedDeleteDialog(context, { itemId: "sound-1" });
    expect(selectViewData(context)).toMatchObject({
      blockedDeleteItemId: "sound-1",
      blockedDeleteItemName: "Sound One",
      blockedDeleteFolderId: undefined,
    });

    closeBlockedDeleteDialog(context);
    openBlockedFolderDeleteDialog(context, { folderId: "folder-1" });
    expect(selectViewData(context)).toMatchObject({
      blockedDeleteItemId: undefined,
      blockedDeleteFolderId: "folder-1",
      blockedDeleteFolderName: "Folder One",
    });

    closeBlockedDeleteDialog(context);
    expect(selectViewData(context)).toMatchObject({
      blockedDeleteItemId: undefined,
      blockedDeleteFolderId: undefined,
    });
  });
});

describe("sounds store audio player layout", () => {
  it("uses desktop panel offsets outside touch mode and full width in touch mode", () => {
    const context = createContext();

    updateAudioPlayerLeft(context, { width: 300 });
    updateAudioPlayerRight(context, { width: 270 });

    expect(selectViewData(context).audioPlayerLeft).toBe(364);
    expect(selectViewData(context).audioPlayerRight).toBe(270);
    expect(selectViewData(context).audioPlayerBottom).toBe("0px");

    setUiConfig(context, {
      uiConfig: {
        id: "touch",
      },
    });

    expect(selectViewData(context).audioPlayerLeft).toBe(0);
    expect(selectViewData(context).audioPlayerRight).toBe(0);
    expect(selectViewData(context).audioPlayerBottom).toBe(
      "calc(64px + env(safe-area-inset-bottom))",
    );
  });
});
