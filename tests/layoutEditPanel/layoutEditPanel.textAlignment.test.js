import { readFileSync } from "node:fs";
import yaml from "js-yaml";
import { describe, expect, it } from "vitest";
import {
  createInitialState,
  selectViewData,
  setValues,
} from "../../src/components/layoutEditPanel/layoutEditPanel.store.js";
import { getConditionalOverrideAttributeOptions } from "../../src/components/layoutEditPanel/support/layoutEditPanelConditionalOverrides.js";
import { getLayoutEditorItemCapabilities } from "../../src/internal/layoutEditorElementRegistry.js";
import { EN_I18N } from "../support/i18n.js";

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

const selectAlignmentItem = ({ itemType, values }) => {
  const state = createInitialState();
  setValues({ state }, { values: { type: itemType, name: "Text", ...values } });

  return selectViewData({
    state,
    props: {
      itemType,
      layoutType: "dialogue-adv",
      resourceType: "layouts",
      layoutsData: EMPTY_TREE,
      charactersData: EMPTY_TREE,
      isInsideSaveLoadSlot: false,
      isInsideDirectedContainer: false,
    },
    constants: LAYOUT_EDIT_PANEL_CONSTANTS,
    i18n: EN_I18N,
  })
    .config.sections.flatMap((section) => section.items)
    .find((item) => item.name === "textStyle.align");
};

describe("layoutEditPanel text alignment", () => {
  it("uses accessible SVG options for left, center, and right alignment", () => {
    const state = createInitialState();
    setValues(
      { state },
      {
        values: {
          type: "text",
          name: "Text",
          textStyle: {
            align: "center",
          },
        },
      },
    );

    const viewData = selectViewData({
      state,
      props: {
        itemType: "text",
        layoutType: "general",
        resourceType: "layouts",
        layoutsData: EMPTY_TREE,
        charactersData: EMPTY_TREE,
        isInsideSaveLoadSlot: false,
        isInsideDirectedContainer: false,
      },
      constants: LAYOUT_EDIT_PANEL_CONSTANTS,
      i18n: EN_I18N,
    });
    const alignmentItem = viewData.config.sections
      .flatMap((section) => section.items)
      .find((item) => item.name === "textStyle.align");

    expect(alignmentItem).toMatchObject({
      type: "segmented-control",
      stacked: true,
      value: "center",
      options: [
        {
          label: "Left",
          svg: "text-align-left",
          ariaLabel: "Left",
          value: "left",
        },
        {
          label: "Center",
          svg: "text-align-center",
          ariaLabel: "Center",
          value: "center",
        },
        {
          label: "Right",
          svg: "text-align-right",
          ariaLabel: "Right",
          value: "right",
        },
      ],
    });
  });

  // The dialogue text of ADV, NVL and history layouts.
  it.each([
    "text-revealing-ref-dialogue-content",
    "text-revealing",
    "text-ref-dialogue-line-content",
    "text-ref-history-line-content",
  ])("offers %s the alignment that normal text has", (itemType) => {
    const values = { textStyle: { align: "right" } };
    const alignmentItem = selectAlignmentItem({ itemType, values });

    expect(alignmentItem).toMatchObject({ value: "right" });
    expect(alignmentItem).toEqual(
      selectAlignmentItem({ itemType: "text", values }),
    );
  });

  it("aligns vertical dialogue content along its columns", () => {
    expect(
      selectAlignmentItem({
        itemType: "text-revealing-ref-dialogue-content",
        values: { writingMode: "vertical-rl", textStyle: { align: "left" } },
      }).options.map(({ label }) => label),
    ).toEqual(["Top", "Center", "Bottom"]);
  });

  it("offers alignment in the conditional overrides of dialogue content", () => {
    const options = getConditionalOverrideAttributeOptions({
      capabilities: getLayoutEditorItemCapabilities(
        "text-revealing-ref-dialogue-content",
      ),
    });

    expect(options.map(({ value }) => value)).toContain("textStyle.align");
  });
});
