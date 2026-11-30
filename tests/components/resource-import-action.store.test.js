import { describe, expect, it } from "vitest";
import {
  closeImportDialog,
  closeMenu,
  createInitialState,
  openImportDialog,
  openMenu,
  selectViewData,
} from "../../src/components/resourceImportAction/resourceImportAction.store.js";
import { JA_I18N } from "../support/i18n.js";

describe("resourceImportAction.store", () => {
  it("shows the Asset Store button without a three-dot menu when there are no other actions", () => {
    const viewData = selectViewData({ state: createInitialState(), i18n: {} });

    expect(viewData.showStoreButton).toBe(true);
    expect(viewData.storeLabel).toBe("Asset Store");
    expect(viewData.showMenuButton).toBe(false);
    expect(viewData.menu.items).toEqual([]);
  });

  it("labels the button with the store's localized title", () => {
    const viewData = selectViewData({
      state: createInitialState(),
      i18n: JA_I18N,
    });

    expect(viewData.storeLabel).toBe("素材ストア");
  });

  it("opens and closes the three-dot menu with only the page's other actions", () => {
    const state = createInitialState();
    const props = {
      additionalMenuItems: [
        { label: "Zoom", type: "item", value: "zoom" },
        { label: "Filter", type: "item", value: "filter" },
      ],
    };
    openMenu({ state }, { x: 24, y: 48 });

    const viewData = selectViewData({ state, props, i18n: {} });
    expect(viewData.showStoreButton).toBe(true);
    expect(viewData.showMenuButton).toBe(true);
    expect(viewData.menuLabel).toBe("Actions");
    expect(viewData.menu).toEqual({
      isOpen: true,
      x: 24,
      y: 48,
      items: props.additionalMenuItems,
    });

    closeMenu({ state });
    expect(state.menuPosition).toEqual({ x: 0, y: 0 });
    expect(state.isMenuOpen).toBe(false);
  });

  it("opens and closes the pack import dialog", () => {
    const state = createInitialState();
    openImportDialog({ state });
    expect(selectViewData({ state, i18n: {} }).isImportDialogOpen).toBe(true);

    closeImportDialog({ state });
    expect(state.isImportDialogOpen).toBe(false);
  });

  it("hides the Asset Store button when the page hides Import", () => {
    const viewData = selectViewData({
      state: createInitialState(),
      props: {
        showImport: false,
        additionalMenuItems: [{ label: "Zoom", type: "item", value: "zoom" }],
      },
      i18n: {},
    });

    expect(viewData.showStoreButton).toBe(false);
    expect(viewData.showMenuButton).toBe(true);
    expect(viewData.menu.items.map((item) => item.value)).toEqual(["zoom"]);
  });
});
