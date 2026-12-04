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
} from "../../src/pages/controls/controls.store.js";
import { EN_I18N, PT_I18N } from "../support/i18n.js";

const createState = () => {
  const state = createInitialState();
  setItems(
    { state },
    {
      data: {
        items: {
          "control-1": {
            id: "control-1",
            type: "control",
            name: "Control One",
            keyboard: {
              enter: {
                payload: {
                  actions: {
                    rollbackByOffset: { offset: -1 },
                    conditional: { branches: [] },
                    random: {
                      distribution: {
                        type: "weighted",
                        outcomes: [{ weight: 1, actions: {} }],
                      },
                    },
                  },
                },
              },
              space: {
                payload: {
                  actions: {
                    saveSlot: {},
                    loadSlot: {},
                  },
                },
              },
              esc: {
                payload: {
                  actions: {
                    showConfirmDialog: {},
                    hideConfirmDialog: {},
                  },
                },
              },
            },
          },
        },
        tree: [{ id: "control-1" }],
      },
    },
  );
  setSelectedItemId({ state }, { itemId: "control-1" });
  return state;
};

const getActionLabels = (i18n) =>
  Object.fromEntries(
    selectViewData({
      state: createState(),
      props: {},
      i18n,
    }).keydownKeyboardItems.map((item) => [item.key, item.actionLabel]),
  );

describe("controls.store", () => {
  it("names every keyboard action, not by its id", () => {
    expect(getActionLabels(EN_I18N)).toEqual({
      enter: "Rollback, Conditional, Random",
      space: "Save Slot, Load Slot",
      esc: "Show Confirm Dialog, Hide Confirm Dialog",
    });
    expect(getActionLabels(PT_I18N)).toEqual({
      enter: "Retroceder, Condicional, Aleatório",
      space: "Guardar no slot, Carregar do slot",
      esc: "Mostrar janela de confirmação, Ocultar janela de confirmação",
    });
  });

  it("ends the detail panel with where the control is used", () => {
    const viewData = selectViewData({
      state: createState(),
      props: {},
      i18n: EN_I18N,
    });

    expect(viewData.detailFields.at(-1)).toEqual({
      type: "slot",
      slot: "resource-usage",
      label: "",
    });
    // The phone's detail sheet leaves out the keyboard list, not the usage.
    expect(viewData.mobileDetailFields.at(-1)).toMatchObject({
      slot: "resource-usage",
    });
  });

  it("names the control or folder that cannot be deleted", () => {
    const state = createInitialState();
    setItems(
      { state },
      {
        data: {
          items: {
            "folder-1": { id: "folder-1", type: "folder", name: "Inputs" },
            "control-1": {
              id: "control-1",
              type: "control",
              name: "Control One",
              parentId: "folder-1",
            },
          },
          tree: [{ id: "folder-1", children: [{ id: "control-1" }] }],
        },
      },
    );
    setSelectedFolderId({ state }, { folderId: "folder-1" });
    expect(
      selectViewData({ state, props: {}, i18n: EN_I18N }).detailFields.map(
        (field) => field.slot,
      ),
    ).not.toContain("resource-usage");

    openBlockedDeleteDialog({ state }, { itemId: "control-1" });
    expect(selectViewData({ state, props: {}, i18n: EN_I18N })).toMatchObject({
      blockedDeleteItemId: "control-1",
      blockedDeleteItemName: "Control One",
      blockedDeleteFolderId: undefined,
    });

    closeBlockedDeleteDialog({ state });
    openBlockedFolderDeleteDialog({ state }, { folderId: "folder-1" });
    expect(selectViewData({ state, props: {}, i18n: EN_I18N })).toMatchObject({
      blockedDeleteItemId: undefined,
      blockedDeleteFolderId: "folder-1",
      blockedDeleteFolderName: "Inputs",
    });

    closeBlockedDeleteDialog({ state });
    expect(selectViewData({ state, props: {}, i18n: EN_I18N })).toMatchObject({
      blockedDeleteItemId: undefined,
      blockedDeleteFolderId: undefined,
    });
  });
});

it.each([
  [{ resetStoryAtSection: { sectionId: "section-1" } }],
  [{ sectionTransition: { sectionId: "section-1", resetStory: true } }],
  [{ sectionTransition: { sectionId: "section-1" } }],
])("labels all keyboard transitions as Section Transition (%j)", (actions) => {
  const state = createInitialState();
  setItems(
    { state },
    {
      data: {
        items: {
          "control-1": {
            id: "control-1",
            type: "control",
            name: "Control One",
            keyboard: { enter: { payload: { actions } } },
          },
        },
        tree: [{ id: "control-1" }],
      },
    },
  );
  setSelectedItemId({ state }, { itemId: "control-1" });
  const view = selectViewData({ state, props: {}, i18n: PT_I18N });
  expect(view.keydownKeyboardItems[0].actionLabel).toBe(
    PT_I18N.resourcePages.actionSectionTransition,
  );
});
