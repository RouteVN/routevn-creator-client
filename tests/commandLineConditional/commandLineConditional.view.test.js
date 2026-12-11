import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createInitialState,
  selectViewData,
  setBranches,
  setInitiated,
  setMode,
  setTempBranch,
  setVariablesData,
} from "../../src/components/commandLineConditional/commandLineConditional.store.js";
import { EN_I18N } from "../support/i18n.js";
import { renderViewTree, viewElements } from "../support/renderView.js";

const VIEW_PATH =
  "src/components/commandLineConditional/commandLineConditional.view.yaml";

// Whether the rendered element with this id has the disabled attribute.
const isDisabled = (state, id) => {
  const tree = renderViewTree(
    VIEW_PATH,
    selectViewData({ state, i18n: EN_I18N }),
  );
  const element = viewElements(tree).find(
    (node) => node.data?.attrs?.id === id,
  );
  expect(element).toBeDefined();
  return Object.hasOwn(element.data.attrs, "disabled");
};

const createMoodState = () => {
  const state = createInitialState();
  setInitiated({ state });
  setVariablesData(
    { state },
    {
      variables: {
        items: {
          mood: {
            id: "mood",
            name: "Mood",
            type: "variable",
            variableType: "string",
            isEnum: true,
            enumValues: ["happy", "neutral", "sad"],
          },
        },
        tree: [{ id: "mood" }],
      },
    },
  );
  return state;
};

describe("commandLineConditional view", () => {
  it("uses the numeric input primitive for number condition values", () => {
    const view = readFileSync(
      new URL(
        "../../src/components/commandLineConditional/commandLineConditional.view.yaml",
        import.meta.url,
      ),
      "utf8",
    );

    expect(view).toContain("rtgl-input-number#valueInput");
    expect(view).not.toContain("rtgl-input#valueInput type=number");
    expect(view).toContain(
      "rtgl-input-number#oneOfValueInput${i} data-index=${i} w=f",
    );
    expect(view).toContain("rtgl-view w=1fg");
    expect(view).toContain("pre=x");
    expect(view).toContain('style="${oneOfRemoveButtonStyle}"');
    expect(view).not.toContain("pre=trash");
    expect(view).toContain("handler: handleAddOneOfValueClick");
    expect(view).toContain("handler: handleRemoveOneOfValueClick");
    expect(view).toContain("rtgl-view#conditionalBranch${branch.id}");
    expect(view).not.toContain("rtgl-view#conditionalBranch${i}");
    expect(view).toContain("handler: handleBranchContextMenu");
    // Branch rows have no menu button; a right-click opens their menu.
    expect(view).not.toContain("branchMenuButton");
    expect(view).not.toContain("pre=ellipsis");
  });

  it("disables Submit until there is a branch", () => {
    const state = createMoodState();

    expect(isDisabled(state, "submitButton")).toBe(true);
    setBranches(
      { state },
      {
        branches: [
          {
            id: "branch-mood",
            when: { eq: [{ var: "variables.mood" }, "happy"] },
            actions: {},
          },
        ],
      },
    );
    expect(isDisabled(state, "submitButton")).toBe(false);
  });

  it("disables Save Branch until the condition is complete", () => {
    const state = createMoodState();
    setMode({ state }, { mode: "editBranch" });

    expect(isDisabled(state, "saveBranchButton")).toBe(true);
    setTempBranch({ state }, { variableId: "mood", op: "eq", value: "happy" });
    expect(isDisabled(state, "saveBranchButton")).toBe(false);
  });

  it("disables removing the only one-of value", () => {
    const state = createMoodState();
    setMode({ state }, { mode: "editBranch" });
    setTempBranch(
      { state },
      { variableId: "mood", op: "in", value: ["happy"] },
    );

    expect(isDisabled(state, "removeOneOfValueButton0")).toBe(true);
    setTempBranch({ state }, { value: ["happy", "sad"] });
    expect(isDisabled(state, "removeOneOfValueButton0")).toBe(false);
    expect(isDisabled(state, "removeOneOfValueButton1")).toBe(false);
  });
});
