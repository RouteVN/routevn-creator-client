import {
  canActionsNavigate,
  isNavigationActionType,
  isSectionJumpActionType,
} from "./navigationActions.js";

// How the player gets from one line of a section to the next: by the Control,
// by a layout that moves the story on, or by the lines themselves. Controls
// and layouts are given by id, either as the project saves them or as they are
// built for Route Engine.

// Navigation that takes the player back, not on.
const RETURN_ACTION_TYPES = new Set([
  "loadSlot",
  "rollbackByOffset",
  "rollbackToLine",
]);

// Actions that make the lines move on by themselves.
const PLAYBACK_ACTION_TYPES = new Set([
  "startAutoMode",
  "toggleAutoMode",
  "startSkipMode",
  "toggleSkipMode",
]);

// Navigation that can only go to the line after.
const NEXT_LINE_ACTION_TYPES = new Set(["nextLine", "nextLineFromSystem"]);

// The ways to click or tap an element. Keys are not among them.
const POINTER_INTERACTIONS = new Set([
  "click",
  "rightClick",
  "scrollUp",
  "scrollDown",
]);

const isObject = (value) => value !== null && typeof value === "object";

const isAdvanceAction = (actionType) =>
  isNavigationActionType(actionType) && !RETURN_ACTION_TYPES.has(actionType);

const isAdvanceEntry = (key, value) => isAdvanceAction(key) && isObject(value);

const isLeaveSectionEntry = (key, value) =>
  isSectionJumpActionType(key) && isObject(value);

const isJumpAwayEntry = (key, value) =>
  isNavigationActionType(key) &&
  !NEXT_LINE_ACTION_TYPES.has(key) &&
  isObject(value);

const isInteractionEntry = (key, value) =>
  key === "actions" && isObject(value) && Object.keys(value).length > 0;

// An action after which the lines may move on by themselves, or be covered.
const isFlowEntry = (key) =>
  PLAYBACK_ACTION_TYPES.has(key) || key === "pushOverlay";

// Whether a control or layout holds an entry that `test` accepts, at any
// depth, also in the layouts it embeds.
const hasEntry = (value, test, layouts, visitedLayoutIds = new Set()) => {
  if (!isObject(value)) {
    return false;
  }

  return Object.entries(value).some(([key, entry]) => {
    if (key === "fragmentLayoutId") {
      if (visitedLayoutIds.has(entry)) {
        return false;
      }
      visitedLayoutIds.add(entry);
      return hasEntry(layouts[entry], test, layouts, visitedLayoutIds);
    }
    return test(key, entry) || hasEntry(entry, test, layouts, visitedLayoutIds);
  });
};

const isPlaybackEntry = (key) => PLAYBACK_ACTION_TYPES.has(key);

const isPlaybackTapEntry = (key, value) =>
  POINTER_INTERACTIONS.has(key) && hasEntry(value, isPlaybackEntry, {});

const isControl = (control) =>
  isObject(control) && (control.type ?? "control") === "control";

const canControlAdvance = (control, layouts) =>
  isControl(control) && hasEntry(control, isAdvanceEntry, layouts);

// The layouts that the background and the visuals show.
const getSceneryLayouts = ({ background, visual }, layouts) =>
  [
    layouts[background?.resourceId],
    ...(visual?.items ?? []).map(
      (item) => item.layout ?? layouts[item.resourceId],
    ),
  ].filter(Boolean);

// The first control that lets the player continue.
export const findAdvancingControlId = ({ controls = {}, layouts = {} }) =>
  Object.keys(controls).find((controlId) =>
    canControlAdvance(controls[controlId], layouts),
  );

// The control a new section's first line starts with.
export const findDefaultControlId = ({ controls = {}, layouts = {} }) =>
  findAdvancingControlId({ controls, layouts }) ??
  Object.keys(controls).find((controlId) => isControl(controls[controlId]));

// Gives a new section's first line the default control when the line it
// inherits from has none, or the player could not continue in the section.
export const addMissingControl = (
  actions,
  { controls = {}, layouts = {} } = {},
) => {
  const controlId = findDefaultControlId({ controls, layouts });
  if (!controlId || controls[actions.control?.resourceId] !== undefined) {
    return actions;
  }
  return {
    ...actions,
    control: { resourceId: controlId, resourceType: "control" },
  };
};

// The control stays on a section's first line, where the lines after it take
// it from, when an edit puts another line first. Changes `lines` and returns
// the ids of the lines whose actions changed.
export const keepControlOnFirstLine = (previousFirstLineId, lines) => {
  const firstLine = lines[0];
  const previousFirstLine = lines.find(
    (line) => line.id === previousFirstLineId,
  );
  if (
    !previousFirstLine?.actions?.control?.resourceId ||
    previousFirstLine === firstLine ||
    firstLine.actions?.control
  ) {
    return [];
  }

  firstLine.actions = {
    ...firstLine.actions,
    control: previousFirstLine.actions.control,
  };
  delete previousFirstLine.actions.control;
  return [firstLine.id, previousFirstLine.id];
};

const isAutomaticConfig = (config) =>
  config?.auto?.enabled === true || config?.manual?.enabled === false;

const isFlowChangeEntry = (key) =>
  isFlowEntry(key) || key === "setNextLineConfig";

const isControlEntry = (key) => key === "control";

// Whether actions that the line may or may not run have such an entry: a
// condition's branches, random outcomes, and what the player picks.
const hasUncertainEntry = (actions, test) =>
  [
    actions.conditional,
    actions.random,
    actions.choice,
    actions.form,
    actions.showConfirmDialog,
  ].some((action) => hasEntry(action, test, {}));

// Whether the line changes how the lines after it advance in a way that is
// not known here.
const changesFlow = (actions) =>
  Object.keys(actions).some(isFlowEntry) ||
  hasUncertainEntry(actions, isFlowChangeEntry);

// Whether the line may lead elsewhere than to the line after it. A choice does
// when all of its options do.
const mayJumpAway = (actions) => {
  const { choice, ...others } = actions;
  const items = choice?.items ?? [];
  return (
    Object.entries(others).some(([key, value]) =>
      isJumpAwayEntry(key, value),
    ) ||
    hasUncertainEntry(others, isJumpAwayEntry) ||
    (items.length > 0 &&
      items.every((item) => hasEntry(item, isJumpAwayEntry, {})))
  );
};

// What each line shows and how it advances, from the lines up to it.
const readLines = (lines) => {
  let nextLineConfig;
  let shown = {};

  return lines.map((line) => {
    const actions = line.actions ?? {};
    if (nextLineConfig?.applyMode === "singleLine") {
      nextLineConfig = undefined;
    }
    if (actions.setNextLineConfig) {
      nextLineConfig = { ...nextLineConfig, ...actions.setNextLineConfig };
    }

    shown = { ...shown, layout: actions.layout };
    for (const key of ["background", "visual"]) {
      if (actions[key]) {
        shown[key] = actions[key];
      }
    }
    if (actions.dialogue?.clear === true) {
      delete shown.dialogueLayoutId;
    }
    const dialogueUi = actions.dialogue?.ui ?? actions.dialogue?.gui;
    if (dialogueUi?.resourceId) {
      shown.dialogueLayoutId = dialogueUi.resourceId;
    }
    if (actions.control) {
      shown.controlId = actions.control.resourceId;
      shown.controlLineId = line.id;
      shown.lastControlId = shown.controlId ?? shown.lastControlId;
    }
    return { actions, nextLineConfig, shown };
  });
};

const createLineCheck = ({ controls = {}, layouts = {} }) => {
  const results = new Map();
  // The same few controls and layouts show on most lines.
  const check = (resource, test) => {
    if (!resource) {
      return false;
    }
    const resultsByTest = results.get(resource) ?? new Map();
    results.set(resource, resultsByTest);
    if (!resultsByTest.has(test)) {
      resultsByTest.set(test, hasEntry(resource, test, layouts));
    }
    return resultsByTest.get(test);
  };
  const someShown = (shown, test) =>
    check(controls[shown.controlId], test) ||
    check(layouts[shown.dialogueLayoutId], test);
  // One of these that reacts to the player is a menu, such as a title screen.
  const someScenery = (shown, test) =>
    check(layouts[shown.layout?.resourceId], test) ||
    getSceneryLayouts(shown, layouts).some((layout) => check(layout, test));

  const startsPlayback = (shown) =>
    check(controls[shown.controlId], isPlaybackTapEntry);
  // Whether the lines after it are perhaps never reached.
  const canJumpAway = ({ actions, shown }) =>
    mayJumpAway(actions) || someScenery(shown, isJumpAwayEntry);

  // Whether the line, what the player picks, or a button it shows may go to
  // another section.
  const canGoToSection = ({ actions, shown }) =>
    Object.entries(actions).some(([key, value]) =>
      isLeaveSectionEntry(key, value),
    ) ||
    hasUncertainEntry(actions, isLeaveSectionEntry) ||
    someShown(shown, isLeaveSectionEntry) ||
    someScenery(shown, isLeaveSectionEntry);

  return {
    canJumpAway,
    // Whether the player, or the line itself, can get on to the line after
    // it. True when that can't be told.
    canAdvance: ({ actions, nextLineConfig, shown }) =>
      isAutomaticConfig(nextLineConfig) ||
      canActionsNavigate(actions) ||
      Boolean(actions.choice?.resourceId) ||
      Boolean(actions.form?.resourceId) ||
      actions.showConfirmDialog !== undefined ||
      someShown(shown, isAdvanceEntry) ||
      startsPlayback(shown) ||
      someScenery(shown, isInteractionEntry),
    // Whether the line, or something it shows, leads out of the section. An
    // Input's own layout is not looked at.
    canLeaveSection: ({ actions, shown }) =>
      canActionsNavigate(actions) ||
      someShown(shown, isLeaveSectionEntry) ||
      someScenery(shown, isLeaveSectionEntry),
    // Whether the sections after this one may start with a flow it set. A
    // Control does not go along, unlike the Auto mode it was the way to start.
    changesLaterSections: ({ lines = [] }) =>
      readLines(lines).some(
        (line, index) =>
          changesFlow(line.actions) ||
          (startsPlayback(line.shown) &&
            !check(controls[line.shown.controlId], isAdvanceEntry)) ||
          (isAutomaticConfig(line.nextLineConfig) &&
            line.nextLineConfig.applyMode !== "singleLine" &&
            (index === lines.length - 1 || canGoToSection(line))),
      ),
  };
};

// Whether the sections that come after these may start with a flow that one of
// them set, such as automatic advance.
export const canChangeLaterSections = ({
  sections = [],
  controls = {},
  layouts = {},
}) =>
  sections.some(createLineCheck({ controls, layouts }).changesLaterSections);

// The sections of a scene that hold the player at a line because no control
// lets them continue, by section id. A section is left out when that can't be
// told. Each has:
// - `reason`: "missing" when the section has no control, "removed" when a
//   later line took it away, and "unusable" when it does not move the story on
// - `lineNumber`: the line that holds the player, counted from 1
// - `lineId`: the line to give a control, the section's first unless a later
//   one took it away or set it
// - `controlId`: the control to give it, undefined when the project has none
//   that moves the story on
export const findSectionsWithoutControl = ({
  sections = [],
  controls = {},
  layouts = {},
}) => {
  const lineCheck = createLineCheck({ controls, layouts });
  // Whether how the lines after it advance, whether they have a control, or
  // whether they are reached at all can't be told.
  const isUnclear = (line) =>
    changesFlow(line.actions) ||
    hasUncertainEntry(line.actions, isControlEntry) ||
    lineCheck.canJumpAway(line);
  const result = {};

  for (const section of sections) {
    // Nothing comes after the last line, with or without a control.
    const lines = readLines(section.lines ?? []).slice(0, -1);
    const lineIndex = lines.findIndex((line) => !lineCheck.canAdvance(line));
    if (lineIndex < 0 || lines.slice(0, lineIndex + 1).some(isUnclear)) {
      continue;
    }

    const { shown } = lines[lineIndex];
    const problem = {
      reason: "missing",
      lineNumber: lineIndex + 1,
      lineId: section.lines[0].id,
      controlId: findAdvancingControlId({ controls, layouts }),
    };
    if (controls[shown.controlId] !== undefined) {
      problem.reason = "unusable";
      problem.lineId = shown.controlLineId;
    } else if (controls[shown.lastControlId] !== undefined) {
      problem.reason = "removed";
      problem.lineId = section.lines[lineIndex].id;
      if (canControlAdvance(controls[shown.lastControlId], layouts)) {
        problem.controlId = shown.lastControlId;
      }
    }
    result[section.id] = problem;
  }

  // Looked at last, since most scenes have no such section.
  if (Object.keys(result).length > 0) {
    const changingSections = sections.filter(lineCheck.changesLaterSections);
    for (const sectionId of Object.keys(result)) {
      if (changingSections.some(({ id }) => id !== sectionId)) {
        delete result[sectionId];
      }
    }
  }
  return result;
};

// Whether nothing follows this line: it is its section's last, and nothing on
// it leads to another section. An Input there leaves the player stuck, unless
// its layout leads on (see `canLayoutLeaveSection`). False when an earlier line
// may lead elsewhere, since the line is then perhaps never reached.
export const isLastStop = ({ lines = [], lineId, controls, layouts }) => {
  if (lines.length === 0 || lines.at(-1).id !== lineId) {
    return false;
  }
  const lineCheck = createLineCheck({ controls, layouts });
  const earlierLines = readLines(lines);
  const lastLine = earlierLines.pop();
  return (
    !lineCheck.canLeaveSection(lastLine) &&
    !earlierLines.some(lineCheck.canJumpAway)
  );
};

// Whether a layout has an element that leads to another section.
export const canLayoutLeaveSection = (layout, layouts = {}) =>
  hasEntry(layout, isLeaveSectionEntry, layouts);

// Whether the player is held at a line of the running story that has more
// lines after it. `nextLineConfig` is the one the engine has.
export const isPlayerHeldAtLine = ({
  lines = [],
  lineId,
  nextLineConfig,
  controls,
  layouts,
}) => {
  const lineIndex = lines.findIndex((line) => line.id === lineId);
  if (lineIndex < 0 || lineIndex === lines.length - 1) {
    return false;
  }
  const line = readLines(lines.slice(0, lineIndex + 1)).at(-1);
  return !createLineCheck({ controls, layouts }).canAdvance({
    ...line,
    nextLineConfig,
  });
};
