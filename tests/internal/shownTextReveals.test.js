import { describe, expect, it } from "vitest";

import {
  SHOWN_TEXT_REVEAL_CHARACTERS,
  applyShownTextReveals,
  createShownTextReveals,
} from "../../src/internal/shownTextReveals.js";

const createLine = (text, overrides = {}) => ({
  id: "dialogue-text",
  type: "text-revealing",
  x: 40,
  y: 800,
  speed: 50,
  content: [{ text }],
  ...overrides,
});

const createState = (line) => ({
  id: "state",
  elements: [
    { id: "background", type: "sprite", src: "background-1" },
    {
      id: "dialogue-box",
      type: "container",
      children: [
        { id: "dialogue-name", type: "text", content: "Speaker" },
        line,
      ],
    },
  ],
  animations: [],
});

const getLine = (renderState) =>
  renderState.elements[1].children.find(
    (element) => element.id === "dialogue-text",
  );

describe("shown text reveals", () => {
  it("draws a line that was on the stage whole, and leaves the rest of the state alone", () => {
    const onStage = createState(createLine("Hello there."));
    const shown = createShownTextReveals(onStage);

    const drawn = applyShownTextReveals(onStage, shown);

    expect(getLine(drawn.renderState)).toEqual({
      ...createLine("Hello there."),
      initialRevealedCharacters: SHOWN_TEXT_REVEAL_CHARACTERS,
    });
    expect(drawn.renderState.elements[0]).toBe(onStage.elements[0]);
    expect(drawn.renderState.elements[1].children[0]).toBe(
      onStage.elements[1].children[0],
    );
    expect(getLine(onStage).initialRevealedCharacters).toBeUndefined();
    expect([...drawn.shown.keys()]).toEqual(["dialogue-text"]);
  });

  it("keeps the line whole in later states that draw it unchanged", () => {
    const onStage = createState(createLine("Hello there."));
    const first = applyShownTextReveals(
      onStage,
      createShownTextReveals(onStage),
    );

    const later = applyShownTextReveals(
      createState(createLine("Hello there.")),
      first.shown,
    );

    expect(getLine(later.renderState).initialRevealedCharacters).toBe(
      SHOWN_TEXT_REVEAL_CHARACTERS,
    );
    expect(later.shown.size).toBe(1);
  });

  it("matches a line already drawn whole, as the state on the stage then is", () => {
    const onStage = createState(createLine("Hello there."));
    const drawn = applyShownTextReveals(
      onStage,
      createShownTextReveals(onStage),
    );

    const shownAgain = createShownTextReveals(drawn.renderState);
    const later = applyShownTextReveals(onStage, shownAgain);

    expect(getLine(later.renderState).initialRevealedCharacters).toBe(
      SHOWN_TEXT_REVEAL_CHARACTERS,
    );
  });

  it("lets the next line type itself out, and forgets the one before", () => {
    const onStage = createState(createLine("Hello there."));
    const shown = createShownTextReveals(onStage);
    const nextState = createState(createLine("The next line."));

    const next = applyShownTextReveals(nextState, shown);

    expect(next.renderState).toBe(nextState);
    expect(next.shown.size).toBe(0);
    const back = applyShownTextReveals(onStage, next.shown);
    expect(back.renderState).toBe(onStage);
  });

  it.each([
    ["speed", { speed: 80 }],
    ["text style", { textStyle: { fontSize: 40 } }],
    ["width", { width: 600 }],
    ["position", { y: 760 }],
    ["anchor", { anchorX: 0.5 }],
    ["indicator", { indicator: { revealing: { src: "arrow" } } }],
  ])(
    "lets a line whose %s changed type itself out, as Route Graphics would",
    (_, change) => {
      const onStage = createState(createLine("Hello there."));
      const shown = createShownTextReveals(onStage);
      const changedState = createState(createLine("Hello there.", change));

      const drawn = applyShownTextReveals(changedState, shown);

      expect(drawn.renderState).toBe(changedState);
      expect(drawn.shown.size).toBe(0);
    },
  );

  it.each([
    ["layer", { zIndex: 4 }],
    ["click action", { click: { payload: { actions: { nextLine: {} } } } }],
    ["its own starting characters", { initialRevealedCharacters: 3 }],
  ])(
    "keeps a line whole when only its %s changed, as Route Graphics would",
    (_, change) => {
      const onStage = createState(createLine("Hello there."));
      const shown = createShownTextReveals(onStage);

      const drawn = applyShownTextReveals(
        createState(createLine("Hello there.", change)),
        shown,
      );

      expect(getLine(drawn.renderState)).toEqual({
        ...createLine("Hello there.", change),
        initialRevealedCharacters: SHOWN_TEXT_REVEAL_CHARACTERS,
      });
      expect(drawn.shown.size).toBe(1);
    },
  );

  it("forgets a line that is not in the state", () => {
    const onStage = createState(createLine("Hello there."));
    const shown = createShownTextReveals(onStage);
    const withoutLine = {
      id: "state",
      elements: [{ id: "background", type: "sprite", src: "background-1" }],
      animations: [],
    };

    const drawn = applyShownTextReveals(withoutLine, shown);

    expect(drawn.renderState).toBe(withoutLine);
    expect(drawn.shown.size).toBe(0);
  });

  it("returns the same state when no line is shown", () => {
    const state = createState(createLine("Hello there."));

    const drawn = applyShownTextReveals(state, new Map());

    expect(drawn.renderState).toBe(state);
    expect(drawn.shown.size).toBe(0);
  });

  it("finds no line in a missing or empty state", () => {
    expect(createShownTextReveals(undefined).size).toBe(0);
    expect(createShownTextReveals({ elements: [] }).size).toBe(0);
  });
});
