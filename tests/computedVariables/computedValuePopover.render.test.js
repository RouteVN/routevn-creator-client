// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { createComponent, createI18nRuntime } from "@rettangoli/fe";
import yaml from "js-yaml";
import { parse } from "jempl";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import * as groupHandlers from "../../src/components/groupVariablesView/groupVariablesView.handlers.js";
import * as groupMethods from "../../src/components/groupVariablesView/groupVariablesView.methods.js";
import * as groupStore from "../../src/components/groupVariablesView/groupVariablesView.store.js";
import * as blockHandlers from "../../src/components/computedOperationBlock/computedOperationBlock.handlers.js";
import * as blockStore from "../../src/components/computedOperationBlock/computedOperationBlock.store.js";
import * as popoverHandlers from "../../src/components/computedValueOperandPopover/computedValueOperandPopover.handlers.js";
import * as popoverStore from "../../src/components/computedValueOperandPopover/computedValueOperandPopover.store.js";

// The variables page's computed dialog, its operation blocks and the value
// popover, mounted with the real runtime. The popover gets its props from a
// parent render, the same update path as in the app.

const EN_I18N = yaml.load(readFileSync("src/i18n/en.yaml", "utf8"));
const i18nRuntime = createI18nRuntime({
  defaultLocale: "en",
  locales: ["en"],
  initialCatalogs: { en: EN_I18N },
});

const readYaml = (path) =>
  yaml.load(readFileSync(new URL(path, import.meta.url), "utf8"));

const loadComponentFiles = (name) => {
  const view = readYaml(`../../src/components/${name}/${name}.view.yaml`);
  view.template = parse(view.template);
  return {
    view,
    schema: readYaml(`../../src/components/${name}/${name}.schema.yaml`),
  };
};

const deps = {
  appService: {
    getDocumentDirection: () => "ltr",
    showToast: vi.fn(),
  },
  __rtglI18nRuntime: i18nRuntime,
};

const nextFrame = () =>
  new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });

// A parent render reaches its child components one frame later.
const settle = async () => {
  await nextFrame();
  await nextFrame();
};

const flatGroups = [
  {
    id: "folder",
    fullLabel: "Variables",
    children: [
      {
        id: "playerName",
        type: "variable",
        name: "playerName",
        scope: "context",
        variableType: "string",
        default: "",
      },
      {
        id: "hasKey",
        type: "variable",
        name: "hasKey",
        scope: "context",
        variableType: "boolean",
        default: false,
      },
      {
        id: "greeting",
        type: "variable",
        name: "greeting",
        variableType: "string",
        computed: {
          branches: [
            {
              when: { eq: [{ var: "variables.playerName" }, "Alice"] },
              value: "Hi Alice",
            },
          ],
          default: { value: "Hello" },
        },
      },
    ],
  },
];

beforeAll(() => {
  globalThis.CSSStyleSheet = class CSSStyleSheet {
    replaceSync() {}
  };
  // The Rettangoli UI menu is not loaded here. The dialog closes the operand
  // menu through its popover, and the test plays the menu's item-click.
  customElements.define(
    "rtgl-dropdown-menu",
    class extends HTMLElement {
      constructor() {
        super();
        this.attachShadow({ mode: "open" }).innerHTML =
          "<rtgl-popover></rtgl-popover>";
      }
    },
  );
  customElements.define(
    "rvn-computed-value-operand-popover",
    createComponent(
      {
        handlers: popoverHandlers,
        store: popoverStore,
        ...loadComponentFiles("computedValueOperandPopover"),
      },
      deps,
    ),
  );
  customElements.define(
    "rvn-computed-operation-block",
    createComponent(
      {
        handlers: blockHandlers,
        store: blockStore,
        ...loadComponentFiles("computedOperationBlock"),
      },
      deps,
    ),
  );
  customElements.define(
    "rvn-group-variables-view",
    createComponent(
      {
        handlers: groupHandlers,
        methods: groupMethods,
        store: groupStore,
        ...loadComponentFiles("groupVariablesView"),
      },
      deps,
    ),
  );
});

afterEach(() => {
  document.body.replaceChildren();
});

const mountComputedDialog = async () => {
  const view = document.createElement("rvn-group-variables-view");
  view.flatGroups = flatGroups;
  document.body.append(view);
  await settle();
  view.openEditDialog({ itemId: "greeting" });
  await settle();
  return view;
};

const query = (view, selector) => view.shadowRoot.querySelector(selector);

const operationBlock = (view, id) => query(view, `#${id}`).shadowRoot;

const chooseOperandSource = async (view, value) => {
  query(view, "#operandSourceMenu").dispatchEvent(
    new CustomEvent("item-click", { detail: { item: { value } } }),
  );
  await settle();
};

const clickAddOperand = async (view, blockId) => {
  operationBlock(view, blockId).querySelector("#addOperandButton").click();
  await settle();
};

const valuePopover = (view) => query(view, "#operationValuePopover");

const isShown = (element) =>
  element.parentElement.getAttribute("style") !== "display: none;";

// What the person sees in the value popover.
const readValuePopover = (view) => {
  const root = valuePopover(view).shadowRoot;
  const typeSelect = root.querySelector("#valueTypeSelect");
  const numberInput = root.querySelector("#numberValueInput");
  const stringInput = root.querySelector("#stringValueInput");
  const booleanInput = root.querySelector("#booleanValueInput");
  const shown = {};
  if (isShown(typeSelect)) {
    shown.valueType = typeSelect.selectedValue;
    shown.valueTypeOptions = typeSelect.options.map((option) => option.value);
  }
  if (isShown(numberInput)) {
    shown.numberInput = numberInput.getAttribute("value");
  }
  if (isShown(stringInput)) {
    shown.stringInput = stringInput.getAttribute("value");
  }
  if (isShown(booleanInput)) {
    shown.booleanInput = booleanInput.selectedValue;
  }
  return shown;
};

const enterValue = async (view, inputId, eventType, value) => {
  const root = valuePopover(view).shadowRoot;
  root
    .querySelector(`#${inputId}`)
    .dispatchEvent(new CustomEvent(eventType, { detail: { value } }));
  root.querySelector("#valueSubmit").click();
  await settle();
};

describe("computed variable value popover", () => {
  it("shows the input for each operand's type the first time it opens", async () => {
    const view = await mountComputedDialog();

    // Edit the String value of "playerName = Alice".
    operationBlock(view, "conditionalOperationBlockCondition0")
      .querySelector("#valueOperand1")
      .click();
    await settle();
    expect(valuePopover(view).hasAttribute("open")).toBe(true);
    expect(readValuePopover(view)).toEqual({ stringInput: "Alice" });

    await enterValue(view, "stringValueInput", "value-input", "Bob");
    expect(valuePopover(view).hasAttribute("open")).toBe(false);

    // A second branch compares the Boolean "hasKey" with a value.
    query(view, "#addConditionalBranchButton").click();
    await settle();
    query(view, "#addConditionalNodeCondition1").click();
    await settle();
    await chooseOperandSource(view, "equal");
    await clickAddOperand(view, "conditionalOperationBlockCondition1");
    await chooseOperandSource(view, "variables.hasKey");
    await clickAddOperand(view, "conditionalOperationBlockCondition1");
    await chooseOperandSource(view, "value");
    expect(valuePopover(view).hasAttribute("open")).toBe(true);
    expect(readValuePopover(view)).toEqual({ booleanInput: "false" });

    await enterValue(view, "booleanValueInput", "value-change", "true");

    // The branch's String result.
    query(view, "#addConditionalNodeResult1").click();
    await settle();
    await chooseOperandSource(view, "value");
    expect(readValuePopover(view)).toEqual({ stringInput: "" });

    await enterValue(view, "stringValueInput", "value-input", "Has key");

    expect(view.store.selectDefaultValues().computed).toEqual({
      branches: [
        {
          when: { eq: [{ var: "variables.playerName" }, "Bob"] },
          value: "Hi Alice",
        },
        {
          when: { eq: [{ var: "variables.hasKey" }, true] },
          expr: "Has key",
        },
      ],
      default: { value: "Hello" },
    });

    // Equal with no operands yet takes any type, and starts at Number.
    query(view, "#addConditionalBranchButton").click();
    await settle();
    query(view, "#addConditionalNodeCondition2").click();
    await settle();
    await chooseOperandSource(view, "equal");
    await clickAddOperand(view, "conditionalOperationBlockCondition2");
    await chooseOperandSource(view, "value");
    expect(readValuePopover(view)).toEqual({
      valueType: "number",
      valueTypeOptions: ["number", "string", "boolean"],
      numberInput: "0",
    });
  });

  it("shows the clicked value when editing after another value", async () => {
    const view = await mountComputedDialog();

    // Fill in the Otherwise result first.
    query(view, "#conditionalValueDefault").click();
    await settle();
    expect(readValuePopover(view)).toEqual({ stringInput: "Hello" });
    await enterValue(view, "stringValueInput", "value-input", "Welcome");

    operationBlock(view, "conditionalOperationBlockCondition0")
      .querySelector("#valueOperand1")
      .click();
    await settle();
    expect(readValuePopover(view)).toEqual({ stringInput: "Alice" });
  });
});
