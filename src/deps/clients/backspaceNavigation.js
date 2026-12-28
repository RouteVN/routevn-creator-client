const LISTENER_OPTIONS = { capture: true };

const INPUT_TYPES_WITHOUT_TEXT = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

const hasEditableText = (element) => {
  if (element?.isContentEditable) {
    return true;
  }

  const isTextField =
    element?.localName === "textarea" ||
    (element?.localName === "input" &&
      !INPUT_TYPES_WITHOUT_TEXT.has(element.type));
  return isTextField && !element.readOnly && !element.disabled;
};

// WebKit, the engine of the macOS and iOS apps, goes back a page on Backspace
// when no text field has the focus, and forward on Shift+Backspace. The page
// then closes and loses what isn't saved.
//
// The document gets the key before an element that stops it, and after the
// scene editor's own listener on the window, which skips a prevented key.
export const setupBackspaceNavigationGuard = ({ target = document } = {}) => {
  const preventBackspaceNavigation = (event) => {
    if (
      event.key === "Backspace" &&
      !hasEditableText(event.composedPath()[0])
    ) {
      event.preventDefault();
    }
  };

  target.addEventListener(
    "keydown",
    preventBackspaceNavigation,
    LISTENER_OPTIONS,
  );

  return () => {
    target.removeEventListener(
      "keydown",
      preventBackspaceNavigation,
      LISTENER_OPTIONS,
    );
  };
};
