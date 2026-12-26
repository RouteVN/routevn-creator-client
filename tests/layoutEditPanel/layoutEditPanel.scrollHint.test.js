import { readFileSync } from "node:fs";
import yaml from "js-yaml";
import { describe, expect, it, vi } from "vitest";
import {
  createInitialState,
  selectViewData,
  setValues,
  updateValueProperty,
} from "../../src/components/layoutEditPanel/layoutEditPanel.store.js";
import { handleOptionSelected } from "../../src/components/layoutEditPanel/layoutEditPanel.handlers.js";
import { EN_I18N, JA_I18N } from "../support/i18n.js";

const EMPTY_TREE = { items: {}, tree: [] };
const LAYOUT_EDIT_PANEL_CONSTANTS = yaml.load(
  readFileSync(
    new URL(
      "../../src/components/layoutEditPanel/layoutEditPanel.constants.yaml",
      import.meta.url,
    ),
    "utf8",
  ),
);
const HINT =
  "To scroll, use the Vertical direction with a fixed Height, or Horizontal with a fixed Width.";

const createState = (values, itemType = "container") => {
  const state = createInitialState();
  setValues({ state }, { values: { type: itemType, ...values } });
  return state;
};

const selectPanelItems = (state, { itemType = "container", i18n } = {}) =>
  selectViewData({
    i18n: i18n ?? EN_I18N,
    state,
    props: {
      itemType,
      layoutType: "general",
      resourceType: "layouts",
      layoutsData: EMPTY_TREE,
      charactersData: EMPTY_TREE,
      isInsideSaveLoadSlot: false,
      isInsideDirectedContainer: false,
    },
    constants: LAYOUT_EDIT_PANEL_CONSTANTS,
  }).config.sections.flatMap((section) => section.items);

const selectHint = (state, options) =>
  selectPanelItems(state, options).find((item) => item.type === "hint")?.label;

const selectScroll = (state, options) =>
  selectPanelItems(state, options).find((item) => item.name === "scroll");

describe("layoutEditPanel scroll hint", () => {
  it.each([
    ["absolute", { direction: "absolute" }],
    ["no direction", {}],
    ["absolute with sizes of zero", { width: 0, height: 0 }],
    ["vertical with an auto height", { direction: "vertical", width: 400 }],
    ["horizontal with an auto width", { direction: "horizontal", height: 90 }],
  ])("says what Scroll needs: %s", (_name, values) => {
    const state = createState({ ...values, scroll: true });

    expect(selectHint(state)).toBe(HINT);
    expect(selectScroll(state).value).toBe(true);
  });

  it.each([
    ["vertical with a fixed height", { direction: "vertical", height: 300 }],
    ["horizontal with a fixed width", { direction: "horizontal", width: 300 }],
    ["absolute with a size from before", { height: 300 }],
  ])("shows no hint when Scroll can work: %s", (_name, values) => {
    expect(selectHint(createState({ ...values, scroll: true }))).toBe(
      undefined,
    );
  });

  it("shows no hint while Scroll is disabled", () => {
    expect(selectHint(createState({ scroll: false }))).toBe(undefined);
    expect(selectHint(createState({}))).toBe(undefined);
  });

  it("shows no hint for elements without Scroll", () => {
    const state = createState({ scroll: true }, "sprite");

    expect(selectHint(state, { itemType: "sprite" })).toBe(undefined);
  });

  it("follows the panel and keeps Scroll enabled", () => {
    const state = createState({ scroll: false });
    const deps = {
      props: { itemType: "container" },
      store: {
        selectValues: () => state.values,
        updateValueProperty: (payload) =>
          updateValueProperty({ state }, payload),
        closePopoverForm: vi.fn(),
      },
      render: vi.fn(),
      dispatchEvent: vi.fn(),
    };
    const choose = (name, value) =>
      handleOptionSelected(deps, {
        _event: { currentTarget: { dataset: { name } }, detail: { value } },
      });

    choose("scroll", true);
    expect(selectHint(state)).toBe(HINT);

    choose("direction", "vertical");
    expect(selectHint(state)).toBe(HINT);
    expect(state.values.scroll).toBe(true);

    updateValueProperty({ state }, { name: "height", value: 300 });
    expect(selectHint(state)).toBe(undefined);
    expect(state.values.scroll).toBe(true);
  });

  it("is translated", () => {
    expect(selectHint(createState({ scroll: true }), { i18n: JA_I18N })).toBe(
      JA_I18N.layoutEditPanel.scrollHint,
    );
    expect(JA_I18N.layoutEditPanel.scrollHint).not.toBe(HINT);
  });
});
