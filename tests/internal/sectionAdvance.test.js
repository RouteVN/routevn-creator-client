import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  addMissingControl,
  canChangeLaterSections,
  canLayoutLeaveSection,
  findSectionsWithoutControl,
  isLastStop,
  isPlayerHeldAtLine,
  keepControlOnFirstLine,
} from "../../src/internal/sectionAdvance.js";
import { constructProjectData } from "../../src/internal/project/projection.js";

const defaultProject = JSON.parse(
  readFileSync(
    new URL("../../static/templates/default/repository.json", import.meta.url),
    "utf8",
  ),
);

const readSections = (scene) =>
  Object.values(scene.sections?.items ?? {}).map((item) => ({
    ...item,
    lines: item.lines.tree.map(({ id }) => item.lines.items[id]),
  }));

const click = (actions) => ({ click: { payload: { actions } } });
const layoutWith = (element) => ({
  type: "layout",
  elements: {
    items: { element: { id: "element", type: "rect", ...element } },
    tree: [{ id: "element" }],
  },
});

const controls = {
  folder: { id: "folder", type: "folder" },
  menuKeys: {
    id: "menuKeys",
    type: "control",
    elements: layoutWith(click({ pushOverlay: { resourceId: "menu" } }))
      .elements,
  },
  tapToContinue: {
    id: "tapToContinue",
    type: "control",
    elements: layoutWith(click({ nextLine: {} })).elements,
  },
  tapForAuto: {
    id: "tapForAuto",
    type: "control",
    elements: layoutWith(click({ toggleAutoMode: {} })).elements,
  },
  keyForSkip: {
    id: "keyForSkip",
    type: "control",
    keyboard: { ctrl: { payload: { actions: { startSkipMode: {} } } } },
    elements: layoutWith({}).elements,
  },
};
const layouts = {
  plainDialogue: layoutWith({}),
  dialogueWithMenu: layoutWith({ fragmentLayoutId: "quickMenu" }),
  quickMenu: layoutWith(click({ toggleAutoMode: {} })),
  dialogueWithNext: layoutWith({ fragmentLayoutId: "nextButton" }),
  nextButton: layoutWith(click({ nextLine: {} })),
  dialogueWithBack: layoutWith(click({ rollbackByOffset: { offset: -1 } })),
  dialogueWithExit: layoutWith(click({ sectionTransition: {} })),
  title: layoutWith(click({ sectionTransition: { sectionId: "section-2" } })),
  picture: layoutWith({}),
};

const control = (resourceId) => ({ resourceId, resourceType: "control" });
const choice = (...optionActions) => ({
  choice: {
    resourceId: "choice",
    items: optionActions.map((actions, index) => ({
      id: `option-${index}`,
      events: click(actions),
    })),
  },
});
const dialogue = (resourceId) => ({ ui: { resourceId }, content: [] });
const section = (id, ...lineActions) => ({
  id,
  lines: lineActions.map((actions, index) => ({
    id: `${id}-line-${index + 1}`,
    actions,
  })),
});
const find = (...sections) =>
  findSectionsWithoutControl({ sections, controls, layouts });

describe("findSectionsWithoutControl", () => {
  it.each([
    ["no Control at all", {}],
    ["a Control that was cleared", { control: {} }],
    ["a Control that no longer exists", { control: control("deleted") }],
    [
      "a dialogue box with menu buttons only",
      { dialogue: dialogue("dialogueWithMenu") },
    ],
    [
      "a picture layout as background",
      { background: { resourceId: "picture" } },
    ],
  ])("reports a section with %s", (_name, firstLine) => {
    expect(find(section("s", firstLine, {}))).toEqual({
      s: {
        reason: "missing",
        lineNumber: 1,
        lineId: "s-line-1",
        controlId: "tapToContinue",
      },
    });
  });

  it("reports a Control that never goes to the next line, on the line that sets it", () => {
    expect(
      find(
        section(
          "s",
          { control: control("tapToContinue") },
          { control: control("menuKeys") },
          {},
        ),
      ),
    ).toEqual({
      s: {
        reason: "unusable",
        lineNumber: 2,
        lineId: "s-line-2",
        controlId: "tapToContinue",
      },
    });
  });

  it("reports a Control that only starts Skip mode with a key", () => {
    expect(
      find(section("s", { control: control("keyForSkip") }, {})).s,
    ).toMatchObject({ reason: "unusable", controlId: "tapToContinue" });
  });

  it("reports the first line without the Control that a later line removed", () => {
    expect(
      find(
        section(
          "s",
          { control: control("tapToContinue") },
          { control: {}, choice: { resourceId: "choice" } },
          {},
          {},
        ),
      ),
    ).toEqual({
      s: {
        reason: "removed",
        lineNumber: 3,
        lineId: "s-line-3",
        controlId: "tapToContinue",
      },
    });
  });

  it("offers no Control when the project has none that goes to the next line", () => {
    const result = findSectionsWithoutControl({
      sections: [section("s", {}, {})],
      controls: { menuKeys: controls.menuKeys },
      layouts,
    });
    expect(result.s.controlId).toBeUndefined();
  });

  const auto = { auto: { enabled: true, delay: 500 } };
  const manualOff = { manual: { enabled: false } };
  it.each([
    ["a Control", [{ control: control("tapToContinue") }, {}, {}]],
    ["one line", [{}]],
    ["no lines", []],
    ["automatic advance", [{ setNextLineConfig: auto }, {}, {}]],
    ["manual advance turned off", [{ setNextLineConfig: manualOff }, {}, {}]],
    ["a choice", [{ choice: { resourceId: "choice" } }, {}]],
    ["an Input", [{ form: { resourceId: "input" } }, {}]],
    ["a transition", [{ sectionTransition: { sectionId: "x" } }, {}, {}]],
    [
      "a conditional transition",
      [
        {
          conditional: {
            branches: [{ actions: { sectionTransition: { sectionId: "x" } } }],
          },
        },
        {},
      ],
    ],
    [
      "a Control that a condition sets",
      [
        {
          conditional: {
            branches: [{ actions: { control: control("tapToContinue") } }],
          },
        },
        {},
      ],
    ],
    [
      "a condition that always leads to another section",
      [
        {
          conditional: {
            branches: [
              { when: { var: "x" }, actions: { sectionTransition: {} } },
              { actions: { sectionTransition: {} } },
            ],
          },
        },
        {},
        {},
      ],
    ],
    [
      "a condition that may lead to another section",
      [
        {
          conditional: {
            branches: [
              { when: { var: "x" }, actions: { sectionTransition: {} } },
            ],
          },
        },
        {},
        {},
      ],
    ],
    [
      "random transitions",
      [
        {
          random: {
            distribution: {
              outcomes: [{ actions: { sectionTransition: {} } }],
            },
          },
        },
        {},
        {},
      ],
    ],
    [
      "a choice whose options all lead to another section",
      [choice({ sectionTransition: {} }, { sectionTransition: {} }), {}, {}],
    ],
    [
      "a choice with an option that starts Auto mode",
      [choice({ toggleAutoMode: {} }, {}), {}, {}],
    ],
    [
      "a title screen that a later line takes away",
      [
        { background: { resourceId: "title" } },
        { background: { resourceId: "picture" } },
        {},
      ],
    ],
    [
      "a Control that starts Auto mode when tapped",
      [{ control: control("tapForAuto") }, {}, {}],
    ],
    ["Auto mode", [{ toggleAutoMode: {} }, {}, {}]],
    ["an overlay", [{ pushOverlay: { resourceId: "menu" } }, {}]],
    [
      "a next button in its dialogue box",
      [{ dialogue: dialogue("dialogueWithNext") }, {}, {}],
    ],
    [
      "a title screen as background",
      [{ background: { resourceId: "title" } }, {}],
    ],
    [
      "a title screen as visual",
      [{ visual: { items: [{ resourceId: "title" }] } }, {}],
    ],
  ])("does not report a section with %s", (_name, lineActions) => {
    expect(find(section("s", ...lineActions))).toEqual({});
  });

  it("goes back to manual advance after a line's own automatic advance", () => {
    const actions = { setNextLineConfig: { ...auto, applyMode: "singleLine" } };
    expect(find(section("s", actions, {}, {})).s.lineNumber).toBe(2);
  });

  it("reports a line after a choice with an option that stays in the section", () => {
    const actions = choice({ sectionTransition: {} }, { nextLine: {} });
    expect(find(section("s", actions, {}, {})).s.lineNumber).toBe(2);
  });

  it("reports lines before one that leads to another section", () => {
    const conditional = {
      branches: [{ actions: { sectionTransition: {} } }],
    };
    expect(find(section("s", {}, { conditional }, {})).s.lineNumber).toBe(1);
  });

  it("does not report other sections once one turns automatic advance on for them", () => {
    expect(
      find(section("a", { setNextLineConfig: auto }, {}), section("b", {}, {})),
    ).toEqual({});
  });

  it("does not report any scene of the default project", () => {
    for (const scene of Object.values(defaultProject.scenes.items)) {
      expect(
        findSectionsWithoutControl({
          sections: readSections(scene),
          controls: defaultProject.controls.items,
          layouts: defaultProject.layouts.items,
        }),
      ).toEqual({});
    }
  });
});

describe("canChangeLaterSections", () => {
  const check = (...lineActions) =>
    canChangeLaterSections({
      sections: [section("a", {}, {}), section("b", ...lineActions)],
      controls,
      layouts,
    });
  const auto = { auto: { enabled: true, delay: 500 } };
  const manual = { auto: { enabled: false }, manual: { enabled: true } };

  it.each([
    ["leaves automatic advance on", [{ setNextLineConfig: auto }, {}]],
    [
      "can be left while automatic advance is on",
      [
        { setNextLineConfig: auto },
        choice({ sectionTransition: {} }, {}),
        { setNextLineConfig: manual },
      ],
    ],
    [
      "has a button to another section while automatic advance is on",
      [
        { dialogue: dialogue("dialogueWithExit"), setNextLineConfig: auto },
        { setNextLineConfig: manual },
      ],
    ],
    ["turns Auto mode on", [{ toggleAutoMode: {} }, {}]],
    [
      "may turn Auto mode on",
      [{ conditional: { branches: [{ actions: { toggleAutoMode: {} } }] } }],
    ],
    ["opens an overlay", [{ pushOverlay: { resourceId: "menu" } }]],
    [
      "continues only by a Control that starts Auto mode",
      [{ control: control("tapForAuto") }, {}],
    ],
  ])("is true when a section %s", (_name, lineActions) => {
    expect(check(...lineActions)).toBe(true);
  });

  it.each([
    ["has nothing but text", [{}]],
    ["has a Control", [{ control: control("tapToContinue") }, {}]],
    [
      "has a dialogue box with an Auto button",
      [{ dialogue: dialogue("dialogueWithMenu") }, {}],
    ],
    [
      "turns automatic advance off again, under a dialogue box with a Back button",
      [
        {
          dialogue: dialogue("dialogueWithBack"),
          setNextLineConfig: auto,
        },
        {},
        { setNextLineConfig: manual, sectionTransition: {} },
      ],
    ],
    [
      "advances one line by itself",
      [{ setNextLineConfig: { ...auto, applyMode: "singleLine" } }],
    ],
    [
      "may set a Control, which later sections do not get",
      [
        {
          conditional: {
            branches: [{ actions: { control: control("tapToContinue") } }],
          },
        },
      ],
    ],
  ])("is false when a section %s", (_name, lineActions) => {
    expect(check(...lineActions)).toBe(false);
  });

  it("is false for the default project, so that its scenes can get a notice", () => {
    const sections = Object.values(defaultProject.scenes.items).flatMap(
      readSections,
    );
    expect(sections.length).toBeGreaterThan(2);
    expect(
      canChangeLaterSections({
        sections,
        controls: defaultProject.controls.items,
        layouts: defaultProject.layouts.items,
      }),
    ).toBe(false);
  });
});

describe("isPlayerHeldAtLine", () => {
  // The project as Route Engine gets it, without the Prologue's Control.
  const project = structuredClone(defaultProject);
  project.project = {
    ...project.project,
    resolution: { width: 1920, height: 1080 },
  };
  const prologue = Object.values(project.scenes.items).find(
    (scene) => scene.name === "Prologue",
  );
  const [prologueSection] = Object.values(prologue.sections.items);
  const [firstLineId, secondLineId] = prologueSection.lines.tree.map(
    ({ id }) => id,
  );
  const lastLineId = prologueSection.lines.tree.at(-1).id;
  const readProjectData = () => {
    const { story, resources } = constructProjectData(project, {
      initialSceneId: prologue.id,
    });
    return {
      lines: story.scenes[prologue.id].sections[prologueSection.id].lines,
      controls: resources.controls,
      layouts: resources.layouts,
    };
  };

  it("tells whether the engine's project data leads on from a line", () => {
    const withControl = readProjectData();
    delete prologueSection.lines.items[firstLineId].actions.control;
    const withoutControl = readProjectData();

    const check = (data, lineId, nextLineConfig) =>
      isPlayerHeldAtLine({ ...data, lineId, nextLineConfig });
    expect(check(withControl, secondLineId)).toBe(false);
    expect(check(withoutControl, secondLineId)).toBe(true);
    // Nothing follows the last line.
    expect(check(withoutControl, lastLineId)).toBe(false);
    // A Control that starts Auto mode when tapped.
    expect(
      isPlayerHeldAtLine({
        ...section("s", { control: control("tapForAuto") }, {}),
        lineId: "s-line-1",
        controls,
        layouts,
      }),
    ).toBe(false);
    // Set by a line of an earlier scene.
    expect(
      check(withoutControl, secondLineId, { auto: { enabled: true } }),
    ).toBe(false);
    expect(
      check(withoutControl, secondLineId, { manual: { enabled: false } }),
    ).toBe(false);
  });
});

describe("addMissingControl", () => {
  const add = (actions, options = { controls, layouts }) =>
    addMissingControl(actions, options).control;

  it("adds the first Control that goes to the next line", () => {
    expect(add({})).toEqual(control("tapToContinue"));
    expect(add({ control: control("deleted") })).toEqual(
      control("tapToContinue"),
    );
  });

  it("adds the first Control when none goes to the next line", () => {
    const { tapToContinue: _tapToContinue, ...others } = controls;
    expect(add({}, { controls: others, layouts })).toEqual(control("menuKeys"));
  });

  it("keeps the Control the line has, and adds none without one in the project", () => {
    expect(add({ control: control("menuKeys") })).toEqual(control("menuKeys"));
    expect(add({}, {})).toBeUndefined();
  });
});

describe("keepControlOnFirstLine", () => {
  const lines = (...items) =>
    items.map(([id, actions]) => ({ id, actions: { ...actions } }));

  it("moves the Control to the new first line", () => {
    const nextLines = lines(["new", {}], ["old", { control: control("a") }]);
    expect(keepControlOnFirstLine("old", nextLines)).toEqual(["new", "old"]);
    expect(nextLines).toEqual(
      lines(["new", { control: control("a") }], ["old", {}]),
    );
  });

  it.each([
    [
      "the first line stays",
      [
        ["old", { control: control("a") }],
        ["b", {}],
      ],
    ],
    [
      "the new first line has its own",
      [
        ["b", { control: control("b") }],
        ["old", { control: control("a") }],
      ],
    ],
    [
      "the new first line removes it",
      [
        ["b", { control: {} }],
        ["old", { control: control("a") }],
      ],
    ],
    [
      "there was none",
      [
        ["b", {}],
        ["old", {}],
      ],
    ],
  ])("changes nothing when %s", (_name, items) => {
    const nextLines = lines(...items);
    expect(keepControlOnFirstLine("old", nextLines)).toEqual([]);
    expect(nextLines).toEqual(lines(...items));
  });
});

describe("isLastStop", () => {
  const check = (lines, lineId) =>
    isLastStop({ ...section("s", ...lines), lineId, controls, layouts });

  it("is true only for a section's last line", () => {
    expect(check([{}, {}], "s-line-2")).toBe(true);
    expect(check([{}, {}], "s-line-1")).toBe(false);
    expect(check([], undefined)).toBe(false);
  });

  it("is false when the line, or what it shows, leads to another section", () => {
    expect(
      check([{}, { sectionTransition: { sectionId: "x" } }], "s-line-2"),
    ).toBe(false);
    expect(
      check([{ background: { resourceId: "title" } }, {}], "s-line-2"),
    ).toBe(false);
  });

  it("is false when an earlier line may lead to another section instead", () => {
    const conditional = {
      branches: [{ actions: { sectionTransition: {} } }],
    };
    expect(check([{ conditional }, {}], "s-line-2")).toBe(false);
  });

  it("knows an Input layout that leads to another section", () => {
    expect(canLayoutLeaveSection(layouts.title, layouts)).toBe(true);
    expect(canLayoutLeaveSection(layouts.nextButton, layouts)).toBe(false);
    expect(canLayoutLeaveSection(undefined, layouts)).toBe(false);
  });
});
