import { EDITOR_CARET_TEXT } from "../internal/ui/sceneEditorLexical/contentModel.js";
import {
  isAndroidKeyboard,
  isImeProcessKeyboardEvent,
} from "./lexicalKeyboard.js";
import { getSelectionRange } from "./lexicalRichTextShared.js";
import { setSelectionFromRange } from "./lexicalSceneDocumentSelection.js";

// The keyboard's two inputs came 5 to 20 ms apart on a fast tablet.
const NEXT_INPUT_MAX_DELAY_MS = 100;
const NEWLINE_INPUT_TYPES = new Set(["insertParagraph", "insertLineBreak"]);

const isPunctuationInput = ({ inputType, data }) =>
  inputType === "insertText" && /^[\p{P}\p{S}]/u.test(data ?? "");

const isCaretTextRange = (range) =>
  range?.startContainer.nodeType === Node.TEXT_NODE &&
  range.startContainer === range.endContainer &&
  range.startContainer.data.slice(range.startOffset, range.endOffset) ===
    EDITOR_CARET_TEXT;

// After a delete, Android's WebView before version 147 puts the caret back at the
// offset of the deleted character, also when the page deleted a whole variable.
// When that is in another variable, the keyboard closes at once. So variables are
// editable until the browser has done that, and then the caret goes to its place.
const keepCaretAfterDelete = (editorElement, event) => {
  let references = [];
  let timerId;
  const stop = () => {
    observer.disconnect();
    clearTimeout(timerId);
    for (const reference of references) {
      reference.contentEditable = "false";
    }
    references = [];
  };
  // Runs when the page has deleted, before the browser goes on.
  const observer = new MutationObserver(() => {
    observer.disconnect();
    const caret = getSelectionRange(editorElement);
    if (!event.defaultPrevented || !caret) {
      return;
    }

    references = editorElement.querySelectorAll('[contenteditable="false"]');
    for (const reference of references) {
      reference.contentEditable = "inherit";
    }
    timerId = setTimeout(() => {
      stop();
      const range = getSelectionRange(editorElement);
      if (
        range?.startContainer !== caret.startContainer ||
        range.startOffset !== caret.startOffset
      ) {
        setSelectionFromRange(editorElement, caret);
      }
    }, 0);
  });
  observer.observe(editorElement, {
    characterData: true,
    childList: true,
    subtree: true,
  });
  return stop;
};

// SwiftKey takes the invisible character in front of the caret for a space. It
// deletes it before a punctuation mark, and before Return at the end of the
// text. That input looks the same as Backspace, which deletes the variable or
// the empty line there. Only what follows at once tells them apart, so the editor
// deletes, and Return or a punctuation mark first takes that back.
//
// `save` returns what `restore` needs for that. `settle` is called when the
// delete stays. Create this before the editor adds its own listeners.
export const createSpaceDeleteGuard = ({
  editorElement,
  save,
  restore,
  settle,
}) => {
  let pending;

  const drop = () => {
    clearTimeout(pending?.timerId);
    pending?.stopKeepingCaret();
    pending = undefined;
  };

  const end = ({ isTakenBack = false } = {}) => {
    if (!pending) {
      return;
    }

    const { saved } = pending;
    drop();
    if (isTakenBack) {
      restore(saved);
    } else {
      settle?.();
    }
  };

  const handleKeyDown = (event) => {
    // The input that follows such a key tells what the keyboard does.
    if (!isImeProcessKeyboardEvent(event)) {
      end({ isTakenBack: event.key === "Enter" });
    }
  };

  const handleBeforeInput = (event) => {
    if (pending) {
      const isTakenBack =
        NEWLINE_INPUT_TYPES.has(event.inputType) || isPunctuationInput(event);
      end({ isTakenBack });
      if (isTakenBack) {
        // The browser took the place of this input from the shorter text.
        event.getTargetRanges = () => [];
      }
    }
    if (
      !isAndroidKeyboard() ||
      event.inputType !== "deleteContentBackward" ||
      event.isComposing ||
      !event.composedPath().includes(editorElement)
    ) {
      return;
    }

    // Android's WebView gives no target range. It selects the text instead.
    const range =
      event.getTargetRanges()[0] ?? getSelectionRange(editorElement);
    if (isCaretTextRange(range)) {
      pending = {
        saved: save(),
        timerId: setTimeout(end, NEXT_INPUT_MAX_DELAY_MS),
        stopKeepingCaret: keepCaretAfterDelete(editorElement, event),
      };
    }
  };

  const handleBlur = () => end();

  window.addEventListener("keydown", handleKeyDown, true);
  window.addEventListener("beforeinput", handleBeforeInput, true);
  editorElement.addEventListener("blur", handleBlur, true);

  return {
    isPending: () => pending !== undefined,
    // For new text from the page. The saved text would later replace it.
    takeBack: () => end({ isTakenBack: true }),
    drop,
    remove() {
      drop();
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("beforeinput", handleBeforeInput, true);
      editorElement.removeEventListener("blur", handleBlur, true);
    },
  };
};
