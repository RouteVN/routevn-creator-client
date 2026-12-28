export const isTouchInputMode = () =>
  document.documentElement.dataset.rvnInputMode === "touch";

// A key that an input method takes for itself.
export const isImeProcessKeyboardEvent = (event) => {
  return event?.keyCode === 229 || event?.which === 229;
};

// Chromium, Android WebView included, sends the keys of a composing keyboard as
// process keys and sends insertText only once it has no composition left. The
// lost-composition checks rely on that order; other engines keep Lexical's own
// handling.
export const isChromiumEngine = () => /Chrome\//.test(navigator.userAgent);

// The iOS keyboard keeps its own copy of the word being typed, and sends its
// edit as a beforeinput a few milliseconds after the keydown. An edit made from
// the keydown leaves that copy out of date, and a keyboard that rewrites
// letters (Vietnamese, Korean, autocorrect) then deletes and inserts the wrong
// ones. Its keys are left to the beforeinput, which the editor handles.
export const isIOSKeyboard = () => isTouchInputMode() && !isChromiumEngine();

export const isAndroidKeyboard = () => isTouchInputMode() && isChromiumEngine();
