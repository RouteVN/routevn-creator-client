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

// After a delete, Android's WebView puts the caret at the offset of the deleted
// character. Beside a variable without a text there, that is in the variable's
// name. Before version 147, it does so also when the page deleted a whole
// variable, and the offset can be in the next one. The keyboard closes at once
// then. So variables are editable until the browser has done that, and then the
// caret goes to its place: `finish` does it before the next input.
const keepCaretAfterDelete = (editorElement, event, isCaretTextDeleted) => {
  const references = new Set();
  let caret;
  let timerId;
  const cancel = () => {
    observer.disconnect();
    clearTimeout(timerId);
    caret = undefined;
    for (const reference of references) {
      reference.contentEditable = "false";
    }
    references.clear();
  };
  const finish = () => {
    const keptCaret = caret;
    cancel();
    const range = getSelectionRange(editorElement);
    if (
      keptCaret &&
      (range?.startContainer !== keptCaret.startContainer ||
        range.startOffset !== keptCaret.startOffset)
    ) {
      setSelectionFromRange(editorElement, keptCaret);
    }
  };
  // Runs when the page has deleted, before the browser goes on. The page can
  // update a variable once more until then.
  const observer = new MutationObserver(() => {
    if (!caret) {
      const range = getSelectionRange(editorElement);
      const isOffsetInText =
        !isCaretTextDeleted &&
        range?.startContainer.nodeType === Node.TEXT_NODE;
      if (!event.defaultPrevented || !range || isOffsetInText) {
        observer.disconnect();
        return;
      }

      caret = range;
      timerId = setTimeout(finish, 0);
    }
    for (const reference of editorElement.querySelectorAll(
      '[contenteditable="false"]',
    )) {
      reference.contentEditable = "inherit";
      references.add(reference);
    }
  });
  observer.observe(editorElement, {
    attributeFilter: ["contenteditable"],
    characterData: true,
    childList: true,
    subtree: true,
  });
  return { cancel, finish };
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
  let keptCaret;

  const drop = () => {
    clearTimeout(pending?.timerId);
    pending = undefined;
    keptCaret?.cancel();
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
    // Android sends a key before each input.
    keptCaret?.finish();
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
    const isCaretTextDeleted = isCaretTextRange(range);
    keptCaret = keepCaretAfterDelete(editorElement, event, isCaretTextDeleted);
    if (isCaretTextDeleted) {
      pending = {
        saved: save(),
        timerId: setTimeout(end, NEXT_INPUT_MAX_DELAY_MS),
      };
    }
  };

  const handleBlur = () => {
    keptCaret?.cancel();
    end();
  };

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
