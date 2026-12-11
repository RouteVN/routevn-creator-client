import { describe, expect, it } from "vitest";
import {
  addPendingUploads,
  cacheFontInfo,
  closeBlockedDeleteDialog,
  createInitialState,
  openBlockedDeleteDialog,
  openBlockedFolderDeleteDialog,
  selectViewData,
  setItems,
  setSelectedItemId,
  updatePendingUpload,
} from "../../src/pages/fonts/fonts.store.js";
import { EN_I18N } from "../support/i18n.js";

describe("fonts store pending uploads", () => {
  it("can attach the created font id to a pending upload", () => {
    const state = createInitialState();

    addPendingUploads(
      { state },
      {
        items: [
          {
            id: "pending-font-1",
            parentId: "folder-1",
            name: "Inter",
          },
        ],
      },
    );
    updatePendingUpload(
      { state },
      {
        itemId: "pending-font-1",
        updates: {
          resolvedItemId: "font-1",
        },
      },
    );

    expect(state.pendingUploads).toEqual([
      {
        id: "pending-font-1",
        parentId: "folder-1",
        name: "Inter",
        resolvedItemId: "font-1",
      },
    ]);
  });
});

describe("fonts store details", () => {
  const selectFontDetailFields = (item, fontInfo) => {
    const context = {
      state: createInitialState(),
      i18n: EN_I18N,
    };
    setItems(context, {
      data: {
        tree: [{ id: "font-1" }],
        items: {
          "font-1": item,
        },
      },
    });
    setSelectedItemId(context, { itemId: "font-1" });
    if (fontInfo) {
      cacheFontInfo(context, {
        itemId: "font-1",
        fontInfo,
      });
    }

    return selectViewData(context).detailFields;
  };

  const baseFont = {
    id: "font-1",
    type: "font",
    name: "Test Font",
    fileId: "file-1",
  };

  it("shows one supported weight for a static font", () => {
    const detailFields = selectFontDetailFields({
      ...baseFont,
      minWeight: 400,
      defaultWeight: 400,
      maxWeight: 400,
    });

    expect(detailFields).toContainEqual({
      type: "text",
      label: "Font Weights",
      value: "400",
    });
  });

  it("shows the supported range for a variable font", () => {
    const detailFields = selectFontDetailFields({
      ...baseFont,
      minWeight: 100,
      defaultWeight: 400,
      maxWeight: 900,
    });

    expect(detailFields).toContainEqual({
      type: "text",
      label: "Font Weights",
      value: "100\u2013900",
    });
  });

  it("shows unknown without exposing removed extracted font metadata", () => {
    const detailFields = selectFontDetailFields(baseFont, {
      itemId: "font-1",
      format: "WOFF2",
      weightClass: "Normal",
      isVariableFont: "No",
      supportsItalics: "No",
      glyphCount: 100,
    });

    expect(detailFields).toContainEqual({
      type: "text",
      label: "Font Weights",
      value: "Unknown",
    });

    expect(detailFields).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "section",
        }),
      ]),
    );
    expect(JSON.stringify(detailFields)).not.toMatch(
      /Metadata|Variable Font|Supports Italics|Glyph Count/,
    );
  });

  it("ends the detail panel with where the font is used", () => {
    const context = { state: createInitialState(), i18n: EN_I18N };
    setItems(context, {
      data: { tree: [{ id: "font-1" }], items: { "font-1": baseFont } },
    });
    setSelectedItemId(context, { itemId: "font-1" });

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

  it("names the font or folder that cannot be deleted", () => {
    const context = { state: createInitialState(), i18n: EN_I18N };
    setItems(context, {
      data: {
        tree: [{ id: "folder-1", children: [{ id: "font-1" }] }],
        items: {
          "folder-1": { id: "folder-1", type: "folder", name: "Folder One" },
          "font-1": { ...baseFont, parentId: "folder-1" },
        },
      },
    });

    openBlockedDeleteDialog(context, { itemId: "font-1" });
    expect(selectViewData(context)).toMatchObject({
      blockedDeleteItemId: "font-1",
      blockedDeleteItemName: "Test Font",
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
