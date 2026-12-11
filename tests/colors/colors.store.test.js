import { describe, expect, it } from "vitest";
import {
  closeBlockedDeleteDialog,
  createInitialState,
  openBlockedDeleteDialog,
  openBlockedFolderDeleteDialog,
  selectViewData,
  setItems,
  setSelectedFolderId,
  setSelectedItemId,
} from "../../src/pages/colors/colors.store.js";
import { EN_I18N } from "../support/i18n.js";

const createState = () => {
  const state = createInitialState();
  setItems(
    { state },
    {
      data: {
        items: {
          "folder-1": { id: "folder-1", type: "folder", name: "Folder One" },
          "color-1": {
            id: "color-1",
            type: "color",
            name: "Color One",
            hex: "#336699",
          },
        },
        tree: [{ id: "folder-1", children: [{ id: "color-1" }] }],
      },
    },
  );
  return state;
};

describe("colors.store", () => {
  it("exposes the mobile edit button label", () => {
    const state = createInitialState();
    const viewData = selectViewData({ state, i18n: EN_I18N });

    expect(viewData.editButton).toBe("Edit");
  });

  it("ends the detail panel with where the color is used", () => {
    const state = createState();
    setSelectedItemId({ state }, { itemId: "color-1" });

    const viewData = selectViewData({ state, i18n: EN_I18N });

    expect(viewData.detailFields.at(-1)).toEqual({
      type: "slot",
      slot: "resource-usage",
      label: "",
    });
    // The phone sheet has no color preview, but lists where it is used.
    expect(viewData.mobileDetailFields.map((field) => field.slot)).toEqual([
      undefined,
      "color-tags",
      undefined,
      undefined,
      "resource-usage",
    ]);
  });

  it("does not list where a folder is used", () => {
    const state = createState();
    setSelectedFolderId({ state }, { folderId: "folder-1" });

    const viewData = selectViewData({ state, i18n: EN_I18N });

    expect(viewData.detailFields.map((field) => field.slot)).not.toContain(
      "resource-usage",
    );
  });

  it("names the color or folder that cannot be deleted", () => {
    const state = createState();

    openBlockedDeleteDialog({ state }, { itemId: "color-1" });
    expect(selectViewData({ state, i18n: EN_I18N })).toMatchObject({
      blockedDeleteItemId: "color-1",
      blockedDeleteItemName: "Color One",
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
