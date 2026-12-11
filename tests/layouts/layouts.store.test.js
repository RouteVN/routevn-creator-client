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
} from "../../src/pages/layouts/layouts.store.js";
import { EN_I18N } from "../support/i18n.js";

const layoutsData = {
  items: {
    "folder-1": { id: "folder-1", type: "folder", name: "Menus" },
    "layout-1": {
      id: "layout-1",
      type: "layout",
      name: "Layout One",
      layoutType: "general",
      description: "Title screen.",
      parentId: "folder-1",
    },
  },
  tree: [{ id: "folder-1", children: [{ id: "layout-1" }] }],
};

describe("layouts.store", () => {
  it("labels the detail action as Layout Editor", () => {
    const state = createInitialState();

    const viewData = selectViewData({ state, i18n: EN_I18N });

    expect(viewData.openLayoutEditorButton).toBe("Layout Editor");
  });

  it("uses a select for layout type selection", () => {
    const state = createInitialState();

    const viewData = selectViewData({ state, i18n: EN_I18N });
    const layoutTypeField = viewData.layoutForm.fields.find(
      (field) => field.name === "layoutType",
    );

    expect(layoutTypeField.type).toBe("select");
    expect(layoutTypeField.options).toContainEqual({
      value: "input",
      label: "Input",
    });
  });

  it("uses segmented controls for fragment selection in create and edit forms", () => {
    const state = createInitialState();

    const viewData = selectViewData({ state, i18n: EN_I18N });
    const createFragmentField = viewData.layoutForm.fields.find(
      (field) => field.name === "isFragment",
    );
    const editFragmentField = viewData.editForm.fields.find(
      (field) => field.name === "isFragment",
    );

    expect(createFragmentField).toMatchObject({
      type: "segmented-control",
      clearable: false,
      options: [
        { value: false, label: "No" },
        { value: true, label: "Yes" },
      ],
    });
    expect(editFragmentField).toMatchObject({
      type: "segmented-control",
      clearable: false,
      options: [
        { value: false, label: "No" },
        { value: true, label: "Yes" },
      ],
    });
    expect(viewData.layoutFormDefaults.isFragment).toBe(false);
    expect(viewData.editDefaultValues.isFragment).toBe(false);
  });

  it("shows fragment layouts with a trailing fragment icon instead of fragment text", () => {
    const state = createInitialState();

    setItems(
      { state },
      {
        data: {
          items: {
            folder1: {
              id: "folder1",
              type: "folder",
              name: "UI",
            },
            layout1: {
              id: "layout1",
              type: "layout",
              name: "Save Screen",
              layoutType: "save-load",
              isFragment: true,
              parentId: "folder1",
            },
          },
          tree: [
            {
              id: "folder1",
              children: [{ id: "layout1" }],
            },
          ],
        },
      },
    );

    const viewData = selectViewData({ state, i18n: EN_I18N });
    const item = viewData.catalogGroups[0].children[0];

    expect(item.typeInfo).toBe("Save / Load");
    expect(item.typeInfoSvg).toBe("fragment");
  });

  it("marks catalog groups that contain child folders", () => {
    const state = createInitialState();

    setItems(
      { state },
      {
        data: {
          items: {
            parentFolder: {
              id: "parentFolder",
              type: "folder",
              name: "Parent",
            },
            childFolder: {
              id: "childFolder",
              type: "folder",
              name: "Child",
            },
          },
          tree: [
            {
              id: "parentFolder",
              children: [{ id: "childFolder" }],
            },
          ],
        },
      },
    );

    const viewData = selectViewData({ state, i18n: EN_I18N });
    const parentGroup = viewData.catalogGroups.find(
      (group) => group.id === "parentFolder",
    );
    const childGroup = viewData.catalogGroups.find(
      (group) => group.id === "childFolder",
    );

    expect(parentGroup).toEqual(
      expect.objectContaining({
        hasChildren: false,
        hasChildFolders: true,
      }),
    );
    expect(childGroup).toEqual(
      expect.objectContaining({
        hasChildren: false,
        hasChildFolders: false,
      }),
    );
  });

  it("ends the detail panel with where the layout is used", () => {
    const state = createInitialState();
    setItems({ state }, { data: layoutsData });
    setSelectedItemId({ state }, { itemId: "layout-1" });

    const viewData = selectViewData({ state, i18n: EN_I18N });

    expect(viewData.detailFields.at(-1)).toEqual({
      type: "slot",
      slot: "resource-usage",
      label: "",
    });
    expect(viewData.mobileDetailFields.at(-1)).toMatchObject({
      slot: "resource-usage",
    });
  });

  it("shows no usage list for a folder", () => {
    const state = createInitialState();
    setItems({ state }, { data: layoutsData });
    setSelectedFolderId({ state }, { folderId: "folder-1" });

    const viewData = selectViewData({ state, i18n: EN_I18N });

    expect(viewData.detailFields.map((field) => field.slot)).not.toContain(
      "resource-usage",
    );
  });

  it("names the layout or folder that cannot be deleted", () => {
    const state = createInitialState();
    setItems({ state }, { data: layoutsData });

    openBlockedDeleteDialog({ state }, { itemId: "layout-1" });
    expect(selectViewData({ state, i18n: EN_I18N })).toMatchObject({
      blockedDeleteItemId: "layout-1",
      blockedDeleteItemName: "Layout One",
      blockedDeleteFolderId: undefined,
    });

    closeBlockedDeleteDialog({ state });
    openBlockedFolderDeleteDialog({ state }, { folderId: "folder-1" });
    expect(selectViewData({ state, i18n: EN_I18N })).toMatchObject({
      blockedDeleteItemId: undefined,
      blockedDeleteFolderId: "folder-1",
      blockedDeleteFolderName: "Menus",
    });

    closeBlockedDeleteDialog({ state });
    expect(selectViewData({ state, i18n: EN_I18N })).toMatchObject({
      blockedDeleteItemId: undefined,
      blockedDeleteFolderId: undefined,
    });
  });
});
