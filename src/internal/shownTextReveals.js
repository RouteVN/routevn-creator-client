// A lost graphics context takes the drawn texts with it, so the state on the
// stage is drawn again from an empty stage. Drawn again, a dialogue line
// would type itself out from its first letter, and a phone short of memory
// can lose the context again and again. A line that was on the stage is
// drawn whole instead, and stays whole while later states draw it unchanged.

// Characters a line starts with already shown: more than any line has.
export const SHOWN_TEXT_REVEAL_CHARACTERS = Number.MAX_SAFE_INTEGER;

// What makes a line the same line, whatever it starts with already shown.
const getTextRevealKey = (element) => {
  const line = { ...element };
  delete line.initialRevealedCharacters;
  return JSON.stringify(line);
};

const collectTextReveals = (elements, shown) => {
  for (const element of elements ?? []) {
    if (element.type === "text-revealing") {
      shown.set(element.id, getTextRevealKey(element));
    }
    collectTextReveals(element.children, shown);
  }
};

// The lines of a state that was on the stage, by element id.
export const createShownTextReveals = (renderState) => {
  const shown = new Map();
  collectTextReveals(renderState?.elements, shown);
  return shown;
};

const showTextReveals = (elements, shown, nextShown) => {
  let changed = false;
  const nextElements = elements.map((element) => {
    let nextElement = element;
    if (
      element.type === "text-revealing" &&
      shown.get(element.id) === getTextRevealKey(element)
    ) {
      nextShown.set(element.id, shown.get(element.id));
      nextElement = {
        ...element,
        initialRevealedCharacters: SHOWN_TEXT_REVEAL_CHARACTERS,
      };
    }
    if (Array.isArray(element.children)) {
      const children = showTextReveals(element.children, shown, nextShown);
      if (children !== element.children) {
        nextElement = { ...nextElement, children };
      }
    }
    if (nextElement !== element) {
      changed = true;
    }
    return nextElement;
  });
  return changed ? nextElements : elements;
};

// Draws whole the lines of `renderState` that are still the lines shown. A
// line that changed or is gone is no longer shown, and types itself out
// again when it comes back. Returns the state to draw, the same object when
// it shows no line, and the lines still shown.
export const applyShownTextReveals = (renderState, shown) => {
  const nextShown = new Map();
  if (shown.size === 0 || !Array.isArray(renderState?.elements)) {
    return { renderState, shown: nextShown };
  }
  const elements = showTextReveals(renderState.elements, shown, nextShown);
  if (elements === renderState.elements) {
    return { renderState, shown: nextShown };
  }
  return { renderState: { ...renderState, elements }, shown: nextShown };
};
