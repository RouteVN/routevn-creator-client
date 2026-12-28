import {
  $addUpdateTag,
  $createLineBreakNode,
  $createParagraphNode,
  $createTextNode,
  $getNearestNodeFromDOMNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $hasUpdateTag,
  $isElementNode,
  $isLineBreakNode,
  $isRangeSelection,
  $isTextNode,
  $setCompositionKey,
  $setSelection,
  COMMAND_PRIORITY_HIGH,
  COPY_COMMAND,
  CUT_COMMAND,
  FORMAT_TEXT_COMMAND,
  INSERT_LINE_BREAK_COMMAND,
  KEY_BACKSPACE_COMMAND,
  KEY_DELETE_COMMAND,
  KEY_DOWN_COMMAND,
  KEY_ENTER_COMMAND,
  KEY_ESCAPE_COMMAND,
  PASTE_COMMAND,
  ParagraphNode,
  SELECTION_CHANGE_COMMAND,
  SELECTION_INSERT_CLIPBOARD_NODES_COMMAND,
  TabNode,
  TextNode,
  createEditor,
} from "lexical";
import { registerRichText } from "@lexical/rich-text";
import { createEmptyHistoryState, registerHistory } from "@lexical/history";
import {
  $getClipboardDataFromSelection,
  setLexicalClipboardDataTransfer,
} from "@lexical/clipboard";
import { mergeRegister } from "@lexical/utils";
import { EDITOR_CARET_TEXT } from "../internal/ui/sceneEditorLexical/contentModel.js";
import {
  $createMentionNode,
  $isMentionNode,
  LEXICAL_EDITOR_THEME,
  MentionNode,
  createNodesFromContent as createLexicalNodesFromContent,
  createSnapshotFromEditorState,
  filterMentionSuggestions,
  getSelectionRange,
  patchDocumentActiveElement,
  patchDocumentGetSelection,
  patchWindowGetSelection,
  unpatchDocumentActiveElement,
  unpatchDocumentGetSelection,
  unpatchWindowGetSelection,
  registerAndroidCaretBehindReference,
} from "./lexicalRichTextShared.js";
import {
  createCollapsedRangeAtPosition,
  applySelectionToLineNode,
  getLexicalOffsetBeforeNode,
  getLexicalTextLength,
  setSelectionFromRange,
  walkTextUnits,
} from "./lexicalSceneDocumentSelection.js";
import {
  isAndroidKeyboard,
  isImeProcessKeyboardEvent,
  isIOSKeyboard,
  isTouchInputMode,
} from "./lexicalKeyboard.js";
import { createSpaceDeleteGuard } from "./lexicalSpaceDelete.js";
import {
  $moveCaretOutOfReference,
  $removeInvisibleCharacters,
  $removeReference,
  getAdjacentReferenceNodeForCollapsedSelection,
  getReferenceElementFromContextEvent,
  getReferenceSelectionInfo,
  isCollapsedReferenceCaretMovingIntoNode,
  placeCaretAroundReferenceNode,
  selectReferenceNodeAsElement as selectLexicalReferenceNodeAsElement,
} from "./lexicalSceneDocumentReferences.js";
import {
  normalizeLayoutTextContent,
  getLayoutTextDisplayText,
  getLayoutTextReferenceResourceId,
} from "../internal/layoutTextContent.js";

export const LEXICAL_LAYOUT_TEXT_EDITOR_TAG_NAME =
  "rvn-lexical-layout-text-editor";

// The variable menu's text. The owning component passes it in the app's
// language as `menuLabels`; `variableTypes` names each variable type, and a
// type it leaves out shows as it is stored.
const DEFAULT_MENU_LABELS = Object.freeze({
  noVariables: "No variables",
  variableTypes: Object.freeze({}),
});

const createClosedMentionMenuState = () => ({
  isOpen: false,
  query: "",
  items: [],
  highlightedIndex: 0,
  nodeKey: undefined,
  startOffset: 0,
  endOffset: 0,
  left: 0,
  top: 0,
});

const TYPED_SLASH_MENTION_TRIGGER_WINDOW_MS = 1000;
const isSlashText = (value) => String(value ?? "") === "/";

const withoutCaretText = (value) =>
  String(value ?? "").replaceAll(EDITOR_CARET_TEXT, "");

// Letters of the scripts that are written from right to left.
const RIGHT_TO_LEFT_LETTER = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;

// Spaces between a variable and the caret. A line break is not one of them.
const isSpacing = (value) => /^[^\S\n]*$/.test(withoutCaretText(value));

// WebKit's own insertions that Lexical would miss inside a shadow root.
const INSERTIONS_HIDDEN_FROM_LEXICAL = new Set([
  "insertFromComposition",
  "insertFromDrop",
  "insertFromPaste",
  "insertLineBreak",
  "insertParagraph",
  "insertReplacementText",
]);

const LINE_BREAK_INPUT_TYPES = new Set(["insertLineBreak", "insertParagraph"]);

// Such a key is not for the text or the caret. WebKit sends the one that ends a
// composition after it, without isComposing.
const isInputMethodKey = (event) =>
  event.isComposing || isImeProcessKeyboardEvent(event);

const isTypedTextInput = (inputType) =>
  inputType === "insertText" || inputType === "insertReplacementText";
const graphemeSegmenter = new Intl.Segmenter(undefined, {
  granularity: "grapheme",
});

const isSingleGrapheme = (value) => {
  const segments = graphemeSegmenter
    .segment(String(value ?? ""))
    [Symbol.iterator]();
  return !segments.next().done && segments.next().done;
};

const getMentionTriggerMatchFromBeforeCaret = ({
  beforeCaret,
  caretRect,
  source = "dom",
} = {}) => {
  const text = String(beforeCaret ?? "");
  const match = text.match(/(?:^|\s)\/([a-z0-9._-]*)$/i);

  if (!match) {
    return undefined;
  }

  const query = match[1] ?? "";
  const startOffset = text.lastIndexOf(`/${query}`);
  if (startOffset === -1) {
    return undefined;
  }

  return {
    source,
    startOffset,
    endOffset: text.length,
    query,
    caretRect,
  };
};

const normalizeMentionLabel = (value) => {
  return String(value ?? "")
    .trim()
    .replace(/^[@/]+/, "");
};

const normalizeMentionTarget = (target = {}) => {
  const label = normalizeMentionLabel(target.label ?? target.name ?? target.id);
  if (!label) {
    return undefined;
  }

  const mentionTarget = {
    id: String(target.id ?? label),
    label,
  };

  if (typeof target.variableType === "string" && target.variableType) {
    mentionTarget.variableType = target.variableType;
  }

  return mentionTarget;
};

const normalizeMentionTargets = (targets = []) => {
  return (Array.isArray(targets) ? targets : [])
    .map((target) => normalizeMentionTarget(target))
    .filter(Boolean);
};

const areJsonEqual = (left, right) => {
  return JSON.stringify(left) === JSON.stringify(right);
};

// Layout text is plain text and variables, so text, tab and variable nodes
// drop any format or style they get from a shortcut, a paste, a drop or
// loaded content.
const $clearTextFormatting = (node) => {
  if (node.getFormat() !== 0) {
    node.setFormat(0);
  }

  if (node.getStyle() !== "") {
    node.setStyle("");
  }
};

// The far side of an invisible character that is next to a place on the page, in
// one direction.
const getPlacePastCaretText = (container, offset, direction) => {
  let textNode = container;
  let start = offset;
  if (container.nodeType !== Node.TEXT_NODE) {
    textNode = container.childNodes[direction < 0 ? offset - 1 : offset];
    while (textNode?.firstChild) {
      textNode = direction < 0 ? textNode.lastChild : textNode.firstChild;
    }
    start = direction < 0 ? textNode?.length : 0;
  }
  const end = start + direction;
  return textNode?.data?.[Math.min(start, end)] === EDITOR_CARET_TEXT
    ? { textNode, offset: end }
    : undefined;
};

const isBesideCaretText = (container, offset) =>
  [-1, 1].some((direction) =>
    getPlacePastCaretText(container, offset, direction),
  );

const isBehindReferenceElement = (textNode) =>
  textNode.parentElement.previousSibling?.matches?.(".mention-chip") === true;

// The variable that a selection covers, with no other text.
const $getCoveredReference = (selection) => {
  if (!$isRangeSelection(selection)) {
    return undefined;
  }

  const references = selection.getNodes().filter($isMentionNode);
  const text = withoutCaretText(selection.getTextContent());
  return references.length === 1 && text === references[0].getTextContent()
    ? references[0]
    : undefined;
};

// The ends of the selection that are places in one node.
const $getSelectionPoints = (node) => {
  const selection = $getSelection();
  return $isRangeSelection(selection)
    ? [selection.anchor, selection.focus].filter(
        ({ key }) => key === node.getKey(),
      )
    : [];
};

const isCaretPlace = (node) => $isTextNode(node) && !$isMentionNode(node);

// Lexical takes the place beside a variable, where a selection starts or ends,
// for one inside it. When it puts that selection back into the page, Chromium
// drops it.
const $moveSelectionOutOfReferences = (selection) => {
  for (const point of [selection.anchor, selection.focus]) {
    const node = point.getNode();
    const isBehind = point.offset > 0;
    const sibling = isBehind
      ? node.getNextSibling()
      : node.getPreviousSibling();
    if ($isMentionNode(node) && isCaretPlace(sibling)) {
      const offset = isBehind ? 0 : sibling.getTextContentSize();
      point.set(sibling.getKey(), offset, "text");
    }
  }
};

// The browser has no place for the caret beside a variable without text there:
// at the start or end of a row, and between two variables. It puts the caret
// somewhere else, where letters are lost or go to the start of the text. An
// invisible character gives the caret a place, as in the scene editor. It is not
// part of the saved text.
const $keepCaretPlacesBesideReference = (node) => {
  if (!isCaretPlace(node.getPreviousSibling())) {
    node.insertBefore($createTextNode(EDITOR_CARET_TEXT));
  }
  if (!isCaretPlace(node.getNextSibling())) {
    node.insertAfter($createTextNode(EDITOR_CARET_TEXT));
  }
  $moveCaretOutOfReference(node);
};

// An invisible character that is no longer beside a variable, or a second one
// where two rows were joined, would take a key press of its own. So would one in
// pasted text. In typed text it stays, because a keyboard may still write there.
const $dropUnneededCaretText = (node) => {
  const text = node.getTextContent();
  const visibleText = withoutCaretText(text);
  const isBesideReference =
    $isMentionNode(node.getPreviousSibling()) ||
    $isMentionNode(node.getNextSibling());
  const caretText =
    isBesideReference &&
    text.startsWith(EDITOR_CARET_TEXT) &&
    !(visibleText && $hasUpdateTag("paste"))
      ? EDITOR_CARET_TEXT
      : "";
  const neededText = caretText + visibleText;
  if (text === neededText) {
    return;
  }

  for (const point of $getSelectionPoints(node)) {
    const textBefore = text.slice(0, point.offset);
    const start = textBefore ? caretText.length : 0;
    point.set(
      point.key,
      start + withoutCaretText(textBefore).length,
      point.type,
    );
  }
  node.setTextContent(neededText);
};

// Layout text is one paragraph with line breaks. Pasted plain text, and Return
// on some software keyboards, start new paragraphs. Saving would join their
// rows.
const $joinWithPreviousParagraph = (paragraph) => {
  const previousParagraph = paragraph.getPreviousSibling();
  if (!$isElementNode(previousParagraph)) {
    return;
  }

  // In an empty row, the caret is a place in the paragraph and moves with it.
  const start = previousParagraph.getChildrenSize() + 1;
  for (const point of $getSelectionPoints(paragraph)) {
    point.set(previousParagraph.getKey(), start + point.offset, point.type);
  }
  previousParagraph.append($createLineBreakNode(), ...paragraph.getChildren());
  paragraph.remove();
};

// Rows from the field itself or from a web page come as nodes. Lexical would put
// the caret behind the text that follows an empty last paragraph.
const $insertPastedRows = ({ nodes, selection }) => {
  const rows = [];
  let isRowOpen = false;
  for (const node of nodes) {
    const isParagraph = $isElementNode(node) && !node.isInline();
    if (isParagraph || !isRowOpen) {
      rows.push([]);
    }
    rows.at(-1).push(...(isParagraph ? node.getChildren() : [node]));
    isRowOpen = !isParagraph;
  }

  // Between the paragraphs of a web page, a last line break only ends its row.
  // An empty row alone is a line break.
  const isSingleRow = rows.length === 1;
  const isEmptyRow = isSingleRow && rows[0].length === 0;
  selection.insertNodes(
    rows.flatMap((row, index) => [
      ...(index > 0 || isEmptyRow ? [$createLineBreakNode()] : []),
      ...(!isSingleRow && $isLineBreakNode(row.at(-1))
        ? row.slice(0, -1)
        : row),
    ]),
  );
  return true;
};

const $removeSelectedText = () => {
  $getSelection()?.removeText();
  return true;
};

// At an invisible character, Backspace and Delete take what is beside it.
const $deleteBesideCaretText = (direction) => {
  const selection = $getSelection();
  const node = $isRangeSelection(selection)
    ? selection.anchor.getNode()
    : undefined;
  if (
    direction === 0 ||
    !selection?.isCollapsed() ||
    node?.getTextContent() !== EDITOR_CARET_TEXT
  ) {
    return false;
  }

  const sibling =
    direction < 0 ? node.getPreviousSibling() : node.getNextSibling();
  if ($isMentionNode(sibling)) {
    $removeReference(sibling);
  } else {
    sibling?.remove();
  }
  return true;
};

const getDeleteDirection = (inputType) =>
  inputType.endsWith("Backward") ? -1 : inputType.endsWith("Forward") ? 1 : 0;

const createShell = () => {
  const shell = document.createElement("div");
  shell.className = "rvn-layout-text-editor-shell";
  shell.innerHTML = `
    <style>
      .rvn-layout-text-editor-shell {
        display: block;
        width: 100%;
      }

      .rvn-layout-text-editor-surface {
        width: 100%;
        min-height: 220px;
        border: 1px solid var(--border);
        border-radius: var(--border-radius-md);
        background: var(--background);
        color: var(--foreground);
        box-sizing: border-box;
      }

      .rvn-layout-text-editor {
        min-height: 220px;
        padding: 12px;
        box-sizing: border-box;
        outline: none;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
        font-size: 14px;
        line-height: 1.5;
      }

      .rvn-layout-text-editor:focus {
        outline: 2px solid var(--accent);
        outline-offset: -2px;
      }

      .rvn-layout-text-editor[data-rvn-reference-selection-active="true"] {
        caret-color: transparent;
      }

      .rvn-layout-text-editor[data-rvn-reference-selection-active="true"]::selection,
      .rvn-layout-text-editor[data-rvn-reference-selection-active="true"] *::selection {
        background: transparent;
        color: inherit;
      }

      rvn-lexical-layout-text-editor .mention-chip,
      .rvn-layout-text-editor .mention-chip {
        display: inline-flex;
        align-items: center;
        max-width: 100%;
        min-height: 20px;
        margin-inline: 1px;
        padding: 0 8px;
        box-sizing: border-box;
        border: 1px solid var(--border);
        border-radius: var(--tag-border-radius, 9999px);
        background: var(--muted);
        color: var(--muted-foreground);
        font-size: 0.88em;
        font-weight: 500;
        line-height: 1.35;
        vertical-align: baseline;
        white-space: nowrap;
        cursor: default;
        user-select: none;
        -webkit-user-select: none;
      }

      rvn-lexical-layout-text-editor .mention-chip[data-rvn-reference-selected="true"],
      .rvn-layout-text-editor .mention-chip[data-rvn-reference-selected="true"] {
        border-color: var(--accent);
        background: var(--accent);
        color: var(--accent-foreground);
      }
    </style>
    <div id="surface" class="rvn-layout-text-editor-surface">
      <div
        id="editor"
        class="rvn-layout-text-editor"
        role="textbox"
        aria-multiline="true"
      ></div>
    </div>
    <rtgl-dropdown-menu id="mentionMenu"></rtgl-dropdown-menu>
  `;
  return shell;
};

export class LexicalLayoutTextEditorElement extends HTMLElement {
  constructor() {
    super();

    this.state = {
      content: normalizeLayoutTextContent([]),
      mentionTargets: [],
      mentionMenu: createClosedMentionMenuState(),
    };
    this.refs = {};
    this.menuLabelsValue = undefined;
    this.isInitialized = false;
    this.isApplyingExternalContent = false;
    this.isEditorFocused = false;
    this.pendingTypedSlashMentionTrigger = undefined;
    this.mentionMenuOpenFallbackTimerId = undefined;
    this.selectedReferenceNodeKey = undefined;
    this.hiddenComposition = undefined;
    this.didPatchActiveElement = false;
    this.didPatchDocumentSelection = false;
    this.didPatchWindowSelection = false;

    this.editor = createEditor({
      namespace: "routevn-lexical-layout-text-editor",
      nodes: [MentionNode],
      onError: () => undefined,
      theme: LEXICAL_EDITOR_THEME,
    });
    this.unregister = undefined;

    this.handleEditorFocus = this.handleEditorFocus.bind(this);
    this.handleEditorBlur = this.handleEditorBlur.bind(this);
    this.handleEditorBeforeInput = this.handleEditorBeforeInput.bind(this);
    this.handleEditorInput = this.handleEditorInput.bind(this);
    this.usePageText = this.usePageText.bind(this);
    this.handleCompositionStart = this.handleCompositionStart.bind(this);
    this.handleCompositionEnd = this.handleCompositionEnd.bind(this);
    this.handleEditorKeyDown = this.handleEditorKeyDown.bind(this);
    this.handleEditorMouseDown = this.handleEditorMouseDown.bind(this);
    this.handleReferenceDragEvent = this.handleReferenceDragEvent.bind(this);
    this.handleMentionMenuMouseDown =
      this.handleMentionMenuMouseDown.bind(this);
    this.handleMentionMenuItemClick =
      this.handleMentionMenuItemClick.bind(this);
    this.handleMentionMenuClose = this.handleMentionMenuClose.bind(this);
    this.handleMentionMenuKeyDown = this.handleMentionMenuKeyDown.bind(this);
  }

  connectedCallback() {
    if (!this.isInitialized) {
      this.append(createShell());
      this.refs = {
        editor: this.querySelector("#editor"),
        mentionMenu: this.querySelector("#mentionMenu"),
        surface: this.querySelector("#surface"),
      };
      this.isInitialized = true;
    }

    this.style.display = "block";
    this.style.width = "100%";
    this.style.minWidth = "min(280px, calc(100vw - 64px))";
    this.style.boxSizing = "border-box";
    this.didPatchActiveElement = patchDocumentActiveElement(document);
    this.didPatchDocumentSelection = patchDocumentGetSelection(document);
    this.didPatchWindowSelection = patchWindowGetSelection(window);
    this.refs.editor.contentEditable = "true";
    this.refs.editor.setAttribute("contenteditable", "true");
    this.refs.editor.spellcheck = true;
    this.refs.mentionMenu.items = [];
    this.refs.mentionMenu.open = false;
    this.refs.mentionMenu.place = "bs";
    this.refs.mentionMenu.w = "260";
    this.refs.mentionMenu.h = "240";
    this.historyState = createEmptyHistoryState();
    this.spaceDeleteGuard = createSpaceDeleteGuard({
      editorElement: this.refs.editor,
      save: () => this.saveBeforeSpaceDelete(),
      restore: (saved) => this.restoreBeforeSpaceDelete(saved),
    });
    this.refs.editor.addEventListener(
      "beforeinput",
      this.handleEditorBeforeInput,
      true,
    );
    this.refs.editor.addEventListener("cut", this.usePageText, true);
    this.refs.editor.addEventListener("paste", this.usePageText, true);
    this.editor.setRootElement(this.refs.editor);

    this.unregister = mergeRegister(
      registerRichText(this.editor),
      registerHistory(this.editor, this.historyState, 300),
      this.editor.registerNodeTransform(TextNode, $clearTextFormatting),
      this.editor.registerNodeTransform(TabNode, $clearTextFormatting),
      this.editor.registerNodeTransform(MentionNode, $clearTextFormatting),
      this.editor.registerNodeTransform(
        MentionNode,
        $keepCaretPlacesBesideReference,
      ),
      this.editor.registerNodeTransform(TextNode, (node) => {
        if (!this.hiddenComposition) {
          $dropUnneededCaretText(node);
        } else if (this.hiddenComposition.hasUndoStep) {
          $addUpdateTag("history-merge");
        }
      }),
      registerAndroidCaretBehindReference(this.editor),
      this.editor.registerNodeTransform(
        ParagraphNode,
        $joinWithPreviousParagraph,
      ),
      // Formatting shortcuts do nothing, so they leave no empty undo step.
      this.editor.registerCommand(
        FORMAT_TEXT_COMMAND,
        () => true,
        COMMAND_PRIORITY_HIGH,
      ),
      this.editor.registerUpdateListener(
        ({ editorState, dirtyElements, dirtyLeaves, tags }) => {
          this.syncFromEditorState(editorState);
          if (this.hiddenComposition && dirtyLeaves.size > 0) {
            this.hiddenComposition.hasUndoStep = true;
          }
          if (tags.has("historic") && dirtyElements.size > 0) {
            this.restoreSelection(editorState);
          }
        },
      ),
      this.editor.registerCommand(
        SELECTION_CHANGE_COMMAND,
        () => this.$keepCaretBesideReference(),
        COMMAND_PRIORITY_HIGH,
      ),
      this.editor.registerCommand(
        KEY_DOWN_COMMAND,
        (event) => {
          this.passCaretText(event);
          return this.leaveKeyToPageInput(event);
        },
        COMMAND_PRIORITY_HIGH,
      ),
      this.editor.registerCommand(
        KEY_BACKSPACE_COMMAND,
        (event) => this.$handleReferenceDeleteKey(event, -1),
        COMMAND_PRIORITY_HIGH,
      ),
      this.editor.registerCommand(
        KEY_DELETE_COMMAND,
        (event) => this.$handleReferenceDeleteKey(event, 1),
        COMMAND_PRIORITY_HIGH,
      ),
      this.editor.registerCommand(
        COPY_COMMAND,
        (event) => this.$handleCopy(event),
        COMMAND_PRIORITY_HIGH,
      ),
      this.editor.registerCommand(
        CUT_COMMAND,
        (event) => this.$handleCopy(event) && $removeSelectedText(),
        COMMAND_PRIORITY_HIGH,
      ),
      this.editor.registerCommand(
        PASTE_COMMAND,
        () => {
          this.clearSelectedReferenceNodeKey();
          this.$usePageSelection();
          return this.$keepCaretBesideReference();
        },
        COMMAND_PRIORITY_HIGH,
      ),
      this.editor.registerCommand(
        SELECTION_INSERT_CLIPBOARD_NODES_COMMAND,
        $insertPastedRows,
        COMMAND_PRIORITY_HIGH,
      ),
      this.editor.registerCommand(
        KEY_ENTER_COMMAND,
        (event) => {
          event?.preventDefault?.();
          event?.stopPropagation?.();
          this.editor.dispatchCommand(INSERT_LINE_BREAK_COMMAND, false);
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      this.editor.registerCommand(
        KEY_ESCAPE_COMMAND,
        (event) => {
          if (!this.state.mentionMenu.isOpen) {
            return false;
          }

          event?.preventDefault?.();
          event?.stopPropagation?.();
          this.closeMentionMenu();
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    );

    this.refs.editor.addEventListener("focus", this.handleEditorFocus);
    this.refs.editor.addEventListener("blur", this.handleEditorBlur);
    this.refs.editor.addEventListener("input", this.handleEditorInput);
    this.refs.editor.addEventListener(
      "compositionstart",
      this.handleCompositionStart,
    );
    this.refs.editor.addEventListener(
      "compositionend",
      this.handleCompositionEnd,
    );
    this.refs.editor.addEventListener("keydown", this.handleEditorKeyDown);
    this.refs.editor.addEventListener("mousedown", this.handleEditorMouseDown);
    this.refs.editor.addEventListener(
      "dragstart",
      this.handleReferenceDragEvent,
    );
    this.refs.editor.addEventListener(
      "dragenter",
      this.handleReferenceDragEvent,
    );
    this.refs.editor.addEventListener(
      "dragover",
      this.handleReferenceDragEvent,
    );
    this.refs.editor.addEventListener("drop", this.handleReferenceDragEvent);
    this.refs.mentionMenu.addEventListener(
      "mousedown",
      this.handleMentionMenuMouseDown,
    );
    this.refs.mentionMenu.addEventListener(
      "item-click",
      this.handleMentionMenuItemClick,
    );
    this.refs.mentionMenu.addEventListener(
      "close",
      this.handleMentionMenuClose,
    );
    this.refs.mentionMenu.addEventListener(
      "keydown",
      this.handleMentionMenuKeyDown,
    );

    this.loadContent(this.state.content);
    requestAnimationFrame(() => {
      if (this.isConnected) {
        this.focusEditor();
      }
    });
  }

  disconnectedCallback() {
    this.spaceDeleteGuard?.remove();
    this.refs.editor?.removeEventListener("focus", this.handleEditorFocus);
    this.refs.editor?.removeEventListener("blur", this.handleEditorBlur);
    this.refs.editor?.removeEventListener(
      "beforeinput",
      this.handleEditorBeforeInput,
      true,
    );
    this.refs.editor?.removeEventListener("cut", this.usePageText, true);
    this.refs.editor?.removeEventListener("paste", this.usePageText, true);
    this.refs.editor?.removeEventListener("input", this.handleEditorInput);
    this.refs.editor?.removeEventListener(
      "compositionstart",
      this.handleCompositionStart,
    );
    this.refs.editor?.removeEventListener(
      "compositionend",
      this.handleCompositionEnd,
    );
    this.refs.editor?.removeEventListener("keydown", this.handleEditorKeyDown);
    this.refs.editor?.removeEventListener(
      "mousedown",
      this.handleEditorMouseDown,
    );
    this.refs.editor?.removeEventListener(
      "dragstart",
      this.handleReferenceDragEvent,
    );
    this.refs.editor?.removeEventListener(
      "dragenter",
      this.handleReferenceDragEvent,
    );
    this.refs.editor?.removeEventListener(
      "dragover",
      this.handleReferenceDragEvent,
    );
    this.refs.editor?.removeEventListener(
      "drop",
      this.handleReferenceDragEvent,
    );
    this.refs.mentionMenu?.removeEventListener(
      "mousedown",
      this.handleMentionMenuMouseDown,
    );
    this.refs.mentionMenu?.removeEventListener(
      "item-click",
      this.handleMentionMenuItemClick,
    );
    this.refs.mentionMenu?.removeEventListener(
      "close",
      this.handleMentionMenuClose,
    );
    this.refs.mentionMenu?.removeEventListener(
      "keydown",
      this.handleMentionMenuKeyDown,
    );

    this.unregister?.();
    this.unregister = undefined;
    this.hiddenComposition = undefined;
    this.clearMentionMenuOpenFallback();
    this.editor.setRootElement(null);

    if (this.didPatchActiveElement) {
      unpatchDocumentActiveElement(document);
      this.didPatchActiveElement = false;
    }

    if (this.didPatchDocumentSelection) {
      unpatchDocumentGetSelection(document);
      this.didPatchDocumentSelection = false;
    }

    if (this.didPatchWindowSelection) {
      unpatchWindowGetSelection(window);
      this.didPatchWindowSelection = false;
    }
  }

  set content(value) {
    const nextContent = normalizeLayoutTextContent(value);
    if (areJsonEqual(this.state.content, nextContent)) {
      return;
    }

    this.state.content = nextContent;
    if (this.isConnected && this.refs.editor) {
      this.loadContent(nextContent);
    }
  }

  get content() {
    return normalizeLayoutTextContent(this.state.content);
  }

  set mentionTargets(value) {
    const nextMentionTargets = normalizeMentionTargets(value);
    if (areJsonEqual(this.state.mentionTargets, nextMentionTargets)) {
      return;
    }

    this.state.mentionTargets = nextMentionTargets;
    if (this.isConnected && this.refs.editor) {
      this.loadContent(this.state.content);
    }
  }

  get mentionTargets() {
    return normalizeMentionTargets(this.state.mentionTargets);
  }

  set menuLabels(value) {
    if (areJsonEqual(this.menuLabelsValue, value)) {
      return;
    }

    this.menuLabelsValue = value;
    if (this.state.mentionMenu.isOpen) {
      this.renderMentionMenu();
    }
  }

  get menuLabels() {
    return {
      noVariables:
        this.menuLabelsValue?.noVariables ?? DEFAULT_MENU_LABELS.noVariables,
      variableTypes:
        this.menuLabelsValue?.variableTypes ??
        DEFAULT_MENU_LABELS.variableTypes,
    };
  }

  getContent() {
    if (this.isConnected && this.refs.editor) {
      return normalizeLayoutTextContent(this.readSnapshot().content);
    }

    return normalizeLayoutTextContent(this.state.content);
  }

  focusEditor() {
    this.editor.focus(
      () => {
        this.refs.editor?.focus?.({ preventScroll: true });
      },
      { preventScroll: true },
    );
  }

  getReferenceElementByNodeKey(nodeKey) {
    if (!nodeKey) {
      return undefined;
    }

    return Array.from(
      this.refs.editor?.querySelectorAll?.("[data-rvn-reference-key]") ?? [],
    ).find((element) => element.dataset.rvnReferenceKey === nodeKey);
  }

  hasReferenceNodeKey(nodeKey) {
    if (!nodeKey) {
      return false;
    }

    return this.editor.getEditorState().read(() => {
      return $isMentionNode($getNodeByKey(nodeKey));
    });
  }

  collapseNativeSelectionAfterReference(nodeKey) {
    const referenceElement = this.getReferenceElementByNodeKey(nodeKey);
    if (!referenceElement) {
      return;
    }

    const range = document.createRange();
    range.setStartAfter(referenceElement);
    range.collapse(true);
    setSelectionFromRange(this.refs.editor, range);
  }

  updateReferenceSelectionMarkers() {
    const editorElement = this.refs.editor;
    if (!editorElement) {
      return;
    }

    if (
      this.selectedReferenceNodeKey &&
      !this.hasReferenceNodeKey(this.selectedReferenceNodeKey)
    ) {
      this.selectedReferenceNodeKey = undefined;
    }

    if (this.selectedReferenceNodeKey) {
      editorElement.dataset.rvnReferenceSelectionActive = "true";
      this.collapseNativeSelectionAfterReference(this.selectedReferenceNodeKey);
    } else {
      delete editorElement.dataset.rvnReferenceSelectionActive;
    }

    for (const element of editorElement.querySelectorAll(".mention-chip")) {
      if (element.dataset.rvnReferenceKey === this.selectedReferenceNodeKey) {
        element.dataset.rvnReferenceSelected = "true";
      } else {
        delete element.dataset.rvnReferenceSelected;
      }
    }
  }

  clearSelectedReferenceNodeKey() {
    if (!this.selectedReferenceNodeKey) {
      return;
    }

    this.selectedReferenceNodeKey = undefined;
    this.updateReferenceSelectionMarkers();
  }

  selectReferenceNodeAsElement(node) {
    this.selectedReferenceNodeKey = node.getKey();
    selectLexicalReferenceNodeAsElement(node);
  }

  selectReferenceByNodeKey(nodeKey) {
    if (!nodeKey) {
      return;
    }

    this.editor.update(
      () => {
        const node = $getNodeByKey(nodeKey);
        if ($isMentionNode(node)) {
          this.selectReferenceNodeAsElement(node);
        }
      },
      { discrete: true },
    );
    this.updateReferenceSelectionMarkers();
  }

  // Undo brings back the selection too. One of a variable is a highlight. A place
  // that Lexical took for one inside a variable goes beside it again, or Chromium
  // would drop it.
  restoreSelection(editorState) {
    const { selection, reference } = editorState.read(() => ({
      selection: $getSelection()?.clone() ?? null,
      reference: $getCoveredReference($getSelection()),
    }));
    if (reference) {
      this.selectedReferenceNodeKey = reference.getKey();
      this.updateReferenceSelectionMarkers();
      return;
    }

    this.editor.update(
      () => {
        $setSelection(selection);
        this.$keepCaretBesideReference();
      },
      { discrete: true },
    );
  }

  isFinalVisibleReferenceNode(node) {
    if (!$isMentionNode(node)) {
      return false;
    }

    const rootNode = $getRoot();
    let lastMentionNode;
    let hasTrailingText = false;

    const visit = (currentNode) => {
      if ($isMentionNode(currentNode)) {
        lastMentionNode = currentNode;
        hasTrailingText = false;
        return;
      }

      if ($isElementNode(currentNode)) {
        for (const childNode of currentNode.getChildren()) {
          visit(childNode);
        }
        return;
      }

      if (lastMentionNode && getLexicalTextLength(currentNode) > 0) {
        hasTrailingText = true;
      }
    };

    visit(rootNode);
    return !hasTrailingText && lastMentionNode?.getKey() === node.getKey();
  }

  // Lexical also adds a <br> to show an empty last row. It is not in the text.
  isTextLineBreak(element) {
    return this.editor
      .getEditorState()
      .read(() => $isLineBreakNode($getNearestNodeFromDOMNode(element)), {
        editor: this.editor,
      });
  }

  // The text in front of a point of the page, as long as Lexical counts it: a
  // line break takes one place, an invisible character none. Spaces stand for
  // the name of a variable, so that "/" opens the menu right behind it too.
  getTextBeforeDomPoint(container, offset) {
    if (!container || !this.refs.editor.contains(container)) {
      return undefined;
    }

    const range = document.createRange();
    range.selectNodeContents(this.refs.editor);
    range.setEnd(container, offset);
    let text = "";
    walkTextUnits(this.refs.editor, ({ node, type }) => {
      if (!range.intersectsNode(node)) {
        return true;
      }

      if (type === "line-break") {
        text += this.isTextLineBreak(node) ? "\n" : "";
        return false;
      }

      const unitRange = document.createRange();
      unitRange.selectNodeContents(node);
      if (node.contains(container)) {
        unitRange.setEnd(container, offset);
      }
      const unitText = withoutCaretText(unitRange.toString());
      text += type === "reference" ? " ".repeat(unitText.length) : unitText;
      return false;
    });
    return text;
  }

  getDomTextOffsetFromPoint(container, offset) {
    return this.getTextBeforeDomPoint(container, offset)?.length;
  }

  saveBeforeSpaceDelete() {
    return {
      editorState: this.editor.getEditorState(),
      offset: this.getNativeSelectionTextRange()?.start,
      historyEntry: this.historyState.current,
      undoCount: this.historyState.undoStack.length,
    };
  }

  // Undo must not bring back the text without the variable either.
  restoreBeforeSpaceDelete({ editorState, offset, historyEntry, undoCount }) {
    this.editor.setEditorState(editorState, { tag: "historic" });
    this.historyState.current = historyEntry;
    this.historyState.undoStack.length = undoCount;
    this.restoreNativeCaretAtContentOffset(offset);
  }

  // The part of the text that an input replaces or deletes.
  getInputTextRange(event) {
    const targetRange = event.getTargetRanges?.()[0];
    const start = this.getDomTextOffsetFromPoint(
      targetRange?.startContainer,
      targetRange?.startOffset,
    );
    const end = this.getDomTextOffsetFromPoint(
      targetRange?.endContainer,
      targetRange?.endOffset,
    );
    return start === undefined || end === undefined
      ? undefined
      : { start, end };
  }

  // WebKit doesn't tell Lexical the selection inside the dialog's shadow root.
  // Lexical then drops an edit, or leaves it to the browser and goes on with
  // the text from before it. There, the field makes these edits itself. In
  // Firefox, the window has the selection inside a shadow root, so Lexical works.
  isSelectionHiddenFromLexical() {
    const root = this.refs.editor.getRootNode();
    return (
      root instanceof ShadowRoot &&
      typeof root.getSelection !== "function" &&
      !root.contains(window.getSelection()?.anchorNode ?? null)
    );
  }

  // Lexical would cancel these keys without doing anything. The input that the
  // browser sends next says what to change.
  leaveKeyToPageInput(event) {
    if (
      !this.isSelectionHiddenFromLexical() ||
      !["Backspace", "Delete", "Enter"].includes(event.key)
    ) {
      return false;
    }

    // The dialog must not take Enter for its own.
    if (event.key === "Enter") {
      event.stopPropagation();
    }
    return true;
  }

  // Lexical puts this selection back into the page. With Shift, the end that
  // moves must stay the one that was moved before.
  $usePageSelection(selection = this.getNativeSelectionTextRange()) {
    if (selection && this.isSelectionHiddenFromLexical()) {
      const { start, end, isBackward } = selection;
      applySelectionToLineNode(
        $getRoot(),
        isBackward ? { start: end, end: start } : { start, end },
      );
    }
  }

  // An input method in WebKit writes into the page by itself. Lexical ignores
  // that for a moment after each committed word. What the page shows is what the
  // user typed. Undo brings back the selection from before an edit, so Lexical
  // has to know it first.
  usePageText() {
    if (!this.isSelectionHiddenFromLexical()) {
      return;
    }

    const pageContent = this.readContentFromDom();
    const pageSelection = this.getNativeSelectionTextRange();
    if (!areJsonEqual(pageContent, this.getContent())) {
      this.loadContent(pageContent);
    }
    this.editor.update(() => this.$usePageSelection(pageSelection), {
      discrete: true,
    });
  }

  // An input method needs a text to write into, and the same text until it is
  // done. Lexical sees to that in other browsers. In WebKit's shadow root it
  // would take composed text in an empty row out of the page, and put back a
  // variable or a whole text that the composed text replaced.
  handleCompositionStart() {
    // Composed text goes behind a highlighted variable too.
    this.clearSelectedReferenceNodeKey();
    if (!this.isSelectionHiddenFromLexical()) {
      return;
    }

    const range = getSelectionRange(this.refs.editor);
    const isInText =
      range?.collapsed && range.startContainer.nodeType === Node.TEXT_NODE;
    this.usePageText();
    this.hiddenComposition = { hasUndoStep: false };
    if (!isInText) {
      this.editor.update(
        () => {
          // During this event, Lexical drops the selection it was just told.
          this.$usePageSelection();
          $getSelection()?.insertText(EDITOR_CARET_TEXT);
        },
        { discrete: true },
      );
    }

    // As long as Lexical knows the selection, it sets that in the page after
    // each step. WebKit then starts over there and leaves the last step in the
    // text. Undo still brings the selection back.
    this.editor.update(() => $setSelection(null), { discrete: true });
  }

  handleCompositionEnd() {
    this.hiddenComposition = undefined;
  }

  // Leaves out the invisible character behind a variable, which must not get
  // into other text.
  $handleCopy(event) {
    if (!event?.clipboardData) {
      return false;
    }

    this.$usePageSelection();
    const selection = $getSelection();
    // Lexical would empty the clipboard when nothing is selected, and the browser
    // would copy an invisible character.
    if (!withoutCaretText(selection?.getTextContent())) {
      const range = getSelectionRange(this.refs.editor);
      if (range) {
        this.placePageCaret(range.startContainer, range.startOffset);
      }
      return true;
    }

    event.preventDefault();
    const data = $getClipboardDataFromSelection(selection);
    for (const type of Object.keys(data)) {
      data[type] = withoutCaretText(data[type]);
    }
    setLexicalClipboardDataTransfer(event.clipboardData, data);
    return true;
  }

  getReferenceNodeAroundContentOffset(rootNode, targetOffset, direction) {
    const offsetValue = Number(targetOffset);
    if (!Number.isFinite(offsetValue)) {
      return undefined;
    }

    let offset = 0;
    let referenceNode;
    let previousReferenceNode;
    const visit = (node) => {
      if (referenceNode) {
        return;
      }

      if ($isMentionNode(node)) {
        const startOffset = offset;
        const endOffset = startOffset + node.getTextContent().length;
        offset = endOffset;
        const isBeforeOrInside =
          direction > 0 &&
          offsetValue >= startOffset &&
          offsetValue < endOffset;
        const isAfterOrInside =
          direction < 0 &&
          offsetValue > startOffset &&
          offsetValue <= endOffset;
        if (isBeforeOrInside || isAfterOrInside) {
          referenceNode = node;
        }
        previousReferenceNode = node;
        return;
      }

      if ($isElementNode(node)) {
        for (const childNode of node.getChildren()) {
          visit(childNode);
          if (referenceNode) {
            return;
          }
        }
        return;
      }

      const text = withoutCaretText(node.getTextContent());
      const textStart = offset;
      const textEnd = textStart + text.length;
      if (
        direction < 0 &&
        previousReferenceNode &&
        offsetValue > textStart &&
        offsetValue <= textEnd &&
        isSpacing(text.slice(0, offsetValue - textStart))
      ) {
        referenceNode = previousReferenceNode;
        return;
      }
      if (!isSpacing(text)) {
        previousReferenceNode = undefined;
      }
      offset = textEnd;
    };

    visit(rootNode);
    return referenceNode;
  }

  getReferenceNodeIntersectingContentRange(rootNode, startOffset, endOffset) {
    const startValue = Number(startOffset);
    const endValue = Number(endOffset);
    if (!Number.isFinite(startValue) || !Number.isFinite(endValue)) {
      return undefined;
    }

    const rangeStart = Math.min(startValue, endValue);
    const rangeEnd = Math.max(startValue, endValue);
    if (rangeStart === rangeEnd) {
      return undefined;
    }

    let offset = 0;
    let referenceNode;
    const visit = (node) => {
      if (referenceNode) {
        return;
      }

      if ($isMentionNode(node)) {
        const mentionStart = offset;
        const mentionEnd = mentionStart + node.getTextContent().length;
        offset = mentionEnd;
        if (rangeEnd > mentionStart && rangeStart < mentionEnd) {
          referenceNode = node;
        }
        return;
      }

      if ($isElementNode(node)) {
        for (const childNode of node.getChildren()) {
          visit(childNode);
          if (referenceNode) {
            return;
          }
        }
        return;
      }

      offset += getLexicalTextLength(node);
    };

    visit(rootNode);
    return referenceNode;
  }

  restoreNativeCaretAtContentOffset(targetOffset) {
    const numericTargetOffset = Number(targetOffset);
    if (!Number.isFinite(numericTargetOffset) || !this.refs.editor) {
      return;
    }

    const { range } = createCollapsedRangeAtPosition(
      this.refs.editor,
      numericTargetOffset,
    );
    setSelectionFromRange(this.refs.editor, range);
  }

  resolveReferenceLabel(resourceId) {
    const mentionTarget = this.state.mentionTargets.find(
      (target) => target.id === resourceId,
    );
    return mentionTarget?.label ?? resourceId;
  }

  loadContent(content) {
    this.spaceDeleteGuard?.drop();
    const nextContent = normalizeLayoutTextContent(content);
    this.state.content = nextContent;
    this.isApplyingExternalContent = true;

    this.editor.update(
      () => {
        const root = $getRoot();
        const paragraph = $createParagraphNode();
        const nodes = createLexicalNodesFromContent(nextContent, {
          resolveReferenceLabel: (resourceId) =>
            this.resolveReferenceLabel(resourceId),
        });

        root.clear();
        if (nodes.length > 0) {
          paragraph.append(...nodes);
        } else {
          paragraph.append($createTextNode(""));
        }
        root.append(paragraph);
        paragraph.selectEnd();
      },
      { discrete: true },
    );

    this.isApplyingExternalContent = false;
    this.clearSelectedReferenceNodeKey();
    this.closeMentionMenu("load-content");
  }

  readSnapshot(editorState = this.editor.getEditorState()) {
    return createSnapshotFromEditorState(editorState);
  }

  readContentFromDom() {
    const content = [];
    const appendText = (text) => {
      const normalizedText = String(text ?? "").replace(/\r\n?/g, "\n");
      if (!normalizedText) {
        return;
      }

      const previousItem = content[content.length - 1];
      if (previousItem && !previousItem.reference) {
        previousItem.text += normalizedText;
        return;
      }

      content.push({ text: normalizedText });
    };
    const walk = (node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        appendText(node.textContent);
        return;
      }

      if (node.nodeType !== Node.ELEMENT_NODE) {
        return;
      }

      const element = node;
      const resourceId = element.dataset?.rvnReferenceResourceId;
      if (resourceId) {
        content.push({
          reference: {
            resourceId,
          },
        });
        return;
      }

      if (element.tagName === "BR") {
        if (this.isTextLineBreak(element)) {
          appendText("\n");
        }
        return;
      }

      for (const childNode of element.childNodes) {
        walk(childNode);
      }
    };

    for (const childNode of this.refs.editor.childNodes) {
      walk(childNode);
    }

    return normalizeLayoutTextContent(content);
  }

  getContentItemDisplayText(item = {}) {
    const resourceId = getLayoutTextReferenceResourceId(item);
    return resourceId ? this.resolveReferenceLabel(resourceId) : item.text;
  }

  createMentionContentItem(mention = {}) {
    return {
      reference: {
        resourceId: mention.id,
      },
    };
  }

  replaceContentRangeWithMention(content, triggerState = {}, mention = {}) {
    const startOffset = Number(triggerState.startOffset);
    const endOffset = Number(triggerState.endOffset);
    if (!Number.isFinite(startOffset) || !Number.isFinite(endOffset)) {
      return normalizeLayoutTextContent(content);
    }

    const normalizedContent = normalizeLayoutTextContent(content);
    const nextContent = [];
    const textAfterRange = normalizedContent
      .map((item) => this.getContentItemDisplayText(item) ?? "")
      .join("")
      .slice(endOffset);
    const shouldAddSpacer = !/^[\s,.!?;:]/.test(textAfterRange);
    let offset = 0;
    let inserted = false;
    const insertMention = () => {
      if (inserted) {
        return;
      }

      nextContent.push(this.createMentionContentItem(mention));
      if (shouldAddSpacer) {
        nextContent.push({ text: " " });
      }
      inserted = true;
    };

    for (const item of normalizedContent) {
      const displayText = this.getContentItemDisplayText(item) ?? "";
      const itemStart = offset;
      const itemEnd = itemStart + displayText.length;
      offset = itemEnd;

      if (itemEnd <= startOffset) {
        nextContent.push(item);
        continue;
      }

      if (itemStart >= endOffset) {
        insertMention();
        nextContent.push(item);
        continue;
      }

      const resourceId = getLayoutTextReferenceResourceId(item);
      if (resourceId) {
        insertMention();
        continue;
      }

      const text = item.text ?? "";
      const prefixLength = Math.max(0, startOffset - itemStart);
      const suffixStart = Math.max(0, endOffset - itemStart);
      const prefixText = text.slice(0, prefixLength);
      const suffixText = text.slice(suffixStart);

      if (prefixText) {
        nextContent.push({ text: prefixText });
      }
      insertMention();
      if (suffixText) {
        nextContent.push({ text: suffixText });
      }
    }

    insertMention();
    return normalizeLayoutTextContent(nextContent);
  }

  syncStateFromDom() {
    const content = this.readContentFromDom();
    this.state.content = content;
    return content;
  }

  shouldPreserveOpenMentionMenuDuringFocusTransfer() {
    return this.state.mentionMenu.isOpen === true && !this.isEditorFocused;
  }

  syncFromEditorState(editorState) {
    const snapshot = this.readSnapshot(editorState);
    const nextContent = normalizeLayoutTextContent(snapshot.content);
    this.state.content = nextContent;

    if (!this.isApplyingExternalContent) {
      this.dispatchEvent(
        new CustomEvent("content-change", {
          detail: {
            content: this.getContent(),
            plainText: getLayoutTextDisplayText(this.getContent()),
          },
          bubbles: true,
        }),
      );
    }

    if (snapshot.mentionTrigger && !this.isApplyingExternalContent) {
      const openReason = this.getMentionTriggerOpenReason(
        snapshot.mentionTrigger,
      );

      if (!openReason) {
        if (this.shouldPreserveOpenMentionMenuDuringFocusTransfer()) {
          return;
        }

        this.closeMentionMenu("mention-trigger-without-open-reason");
        return;
      }

      this.openMentionMenuForTrigger(snapshot.mentionTrigger);
      return;
    }

    if (this.shouldPreserveOpenMentionMenuDuringFocusTransfer()) {
      return;
    }

    this.closeMentionMenu("no-mention-trigger");
  }

  getNow() {
    return Date.now();
  }

  armMentionMenuOpenFromTypedSlash({
    source = "input",
    domEndOffset,
    caretRect,
  } = {}) {
    this.pendingTypedSlashMentionTrigger = {
      source,
      until: this.getNow() + TYPED_SLASH_MENTION_TRIGGER_WINDOW_MS,
      domEndOffset,
      caretRect,
    };
    this.queueMentionMenuOpenFallback();
  }

  clearMentionMenuOpenFallback() {
    if (this.mentionMenuOpenFallbackTimerId === undefined) {
      return;
    }

    clearTimeout(this.mentionMenuOpenFallbackTimerId);
    this.mentionMenuOpenFallbackTimerId = undefined;
  }

  queueMentionMenuOpenFallback() {
    this.clearMentionMenuOpenFallback();
    this.mentionMenuOpenFallbackTimerId = setTimeout(() => {
      this.mentionMenuOpenFallbackTimerId = undefined;
      if (!this.isConnected || this.isApplyingExternalContent) {
        return;
      }

      this.openMentionMenuFromCurrentSelection();
    }, 0);
  }

  isOpenMentionTriggerContinuation(trigger = {}) {
    const menu = this.state.mentionMenu;
    if (menu?.isOpen !== true) {
      return false;
    }

    if (menu.source === "dom") {
      return true;
    }

    return (
      menu.nodeKey === trigger.nodeKey &&
      menu.startOffset === trigger.startOffset
    );
  }

  consumeTypedSlashMentionTriggerOpen(trigger = {}) {
    const pendingTrigger = this.pendingTypedSlashMentionTrigger;
    if (!pendingTrigger) {
      return undefined;
    }

    if (this.getNow() > pendingTrigger.until) {
      this.pendingTypedSlashMentionTrigger = undefined;
      return undefined;
    }

    if (trigger.query !== "" || trigger.endOffset !== trigger.startOffset + 1) {
      return undefined;
    }

    this.pendingTypedSlashMentionTrigger = undefined;
    return pendingTrigger.source;
  }

  getMentionTriggerOpenReason(trigger = {}) {
    if (this.isOpenMentionTriggerContinuation(trigger)) {
      return "continuation";
    }

    return this.consumeTypedSlashMentionTriggerOpen(trigger);
  }

  openMentionMenuFromCurrentSelection() {
    const snapshot = this.readSnapshot();
    const snapshotMentionTrigger = snapshot.mentionTrigger;
    const nativeMentionTrigger = this.getNativeMentionTriggerMatch();
    const domMentionTrigger = this.getDomTextMentionTriggerMatch();
    const mentionTrigger =
      snapshotMentionTrigger ?? nativeMentionTrigger ?? domMentionTrigger;
    if (!mentionTrigger) {
      return false;
    }

    this.pendingTypedSlashMentionTrigger = undefined;
    this.openMentionMenuForTrigger(mentionTrigger);
    return true;
  }

  getDomTextMentionTriggerMatch() {
    const text =
      this.getTextBeforeDomPoint(
        this.refs.editor,
        this.refs.editor?.childNodes.length,
      ) ?? "";
    const selectionTextOffset = this.getNativeSelectionTextOffset();
    const pendingDomEndOffset =
      this.pendingTypedSlashMentionTrigger?.domEndOffset;
    const endOffset = Math.max(
      0,
      Math.min(
        selectionTextOffset?.offset ?? pendingDomEndOffset ?? text.length,
        text.length,
      ),
    );
    const beforeCaret = text.slice(0, endOffset);
    const match = getMentionTriggerMatchFromBeforeCaret({
      source: "dom",
      beforeCaret,
      caretRect:
        selectionTextOffset?.caretRect ??
        this.pendingTypedSlashMentionTrigger?.caretRect ??
        this.getDomTextOffsetRect(endOffset),
    });

    return match;
  }

  getNativeMentionTriggerMatch() {
    const range = getSelectionRange(this.refs.editor);
    if (!range || !range.collapsed) {
      return undefined;
    }

    const beforeCaret = this.getTextBeforeDomPoint(
      range.endContainer,
      range.endOffset,
    );
    const match = getMentionTriggerMatchFromBeforeCaret({
      source: "dom",
      beforeCaret,
      caretRect: this.getRangeRect(range),
    });

    return match;
  }

  getNativeSelectionTextOffset() {
    const range = getSelectionRange(this.refs.editor);
    if (!range || !range.collapsed) {
      return undefined;
    }

    return {
      offset: this.getDomTextOffsetFromPoint(
        range.endContainer,
        range.endOffset,
      ),
      caretRect: this.getRangeRect(range),
    };
  }

  getNativeSelectionTextRange() {
    const range = getSelectionRange(this.refs.editor);
    if (!range) {
      return undefined;
    }

    return {
      start: this.getDomTextOffsetFromPoint(
        range.startContainer,
        range.startOffset,
      ),
      end: this.getDomTextOffsetFromPoint(range.endContainer, range.endOffset),
      collapsed: range.collapsed,
      isBackward: window.getSelection()?.direction === "backward",
      caretRect: this.getRangeRect(range),
    };
  }

  insertPlainText(text, { nativeSelection, endComposition = false } = {}) {
    const nextText = String(text ?? "").replace(/\r\n?/g, "\n");
    if (!nextText) {
      return false;
    }

    // Text goes behind a highlighted variable, which the next Backspace must
    // not delete instead. Not every input has a key that ends the highlight.
    this.clearSelectedReferenceNodeKey();

    // An Android keyboard counts the invisible characters it knows. It knows the
    // one in front of the caret, so there that one stays.
    const keepsCaretText =
      isAndroidKeyboard() && this.getCaretRangeInCaretText()?.startOffset !== 0;
    let didInsert = false;
    this.editor.update(
      () => {
        if (endComposition) {
          $setCompositionKey(null);
        }

        const root = $getRoot();
        if (nativeSelection) {
          applySelectionToLineNode(root, nativeSelection);
        }

        let selection = $getSelection();
        if (!$isRangeSelection(selection)) {
          root.selectEnd();
          selection = $getSelection();
        }

        if (!$isRangeSelection(selection)) {
          return;
        }

        if (!keepsCaretText) {
          $removeInvisibleCharacters(selection);
        }

        if (nextText.includes("\n")) {
          selection.insertRawText(nextText);
        } else {
          selection.insertText(nextText);
        }
        didInsert = true;
      },
      { discrete: true },
    );

    return didInsert;
  }

  handleControlledTextInput(event) {
    const isSelectionHidden = this.isSelectionHiddenFromLexical();
    const isHiddenFromLexical =
      isSelectionHidden && INSERTIONS_HIDDEN_FROM_LEXICAL.has(event.inputType);
    if (
      event.defaultPrevented ||
      (!isHiddenFromLexical &&
        (event.isComposing || !isTypedTextInput(event.inputType)))
    ) {
      return false;
    }

    let inputText = String(event.data ?? "");
    if (isHiddenFromLexical && !inputText) {
      inputText = LINE_BREAK_INPUT_TYPES.has(event.inputType)
        ? "\n"
        : (event.dataTransfer?.getData("text/plain") ?? "");
    }
    if (!inputText) {
      return false;
    }

    const nativeSelection =
      (isHiddenFromLexical ? this.getInputTextRange(event) : undefined) ??
      this.getNativeSelectionTextRange();
    this.usePageText();
    event.preventDefault();
    event.stopPropagation?.();
    event.stopImmediatePropagation?.();

    if (isSlashText(inputText)) {
      this.armMentionMenuOpenFromTypedSlash({
        source: "beforeinput",
        domEndOffset:
          nativeSelection?.start === undefined
            ? undefined
            : nativeSelection.start + inputText.length,
        caretRect: nativeSelection?.caretRect,
      });
    }

    return this.insertPlainText(inputText, {
      nativeSelection,
      endComposition: isHiddenFromLexical,
    });
  }

  // On Android, Lexical lets the browser delete. It follows a change inside a
  // text, but puts back a text or a line break that the browser removed. Right
  // behind a variable, the caret needs an invisible character at once.
  canBrowserDelete(event) {
    const range =
      event.getTargetRanges?.()[0] ?? getSelectionRange(this.refs.editor);
    if (
      !isAndroidKeyboard() ||
      event.isComposing ||
      !range ||
      range.collapsed
    ) {
      return true;
    }

    const { startContainer, startOffset, endContainer, endOffset } = range;
    if (
      startContainer !== endContainer ||
      startContainer.nodeType !== Node.TEXT_NODE
    ) {
      return false;
    }

    const textBefore = withoutCaretText(
      startContainer.data.slice(0, startOffset),
    );
    const textAfter = withoutCaretText(startContainer.data.slice(endOffset));
    return (
      textBefore !== "" ||
      (textAfter !== "" && !isBehindReferenceElement(startContainer))
    );
  }

  handleControlledDelete(event) {
    const isSelectionHidden = this.isSelectionHiddenFromLexical();
    if (
      event.defaultPrevented ||
      !event.inputType.startsWith("delete") ||
      event.inputType === "deleteCompositionText" ||
      (!isSelectionHidden && this.canBrowserDelete(event))
    ) {
      return false;
    }

    const range =
      this.getInputTextRange(event) ?? this.getNativeSelectionTextRange();
    if (!range) {
      return false;
    }

    event.preventDefault();
    event.stopPropagation?.();
    event.stopImmediatePropagation?.();
    this.usePageText();
    this.editor.update(
      () => {
        applySelectionToLineNode($getRoot(), range);
        if (!$deleteBesideCaretText(getDeleteDirection(event.inputType))) {
          $removeSelectedText();
        }
      },
      { discrete: true },
    );
    // An Android keyboard expects the caret where the deleted text was, and is
    // told only about another place. In front of a variable, it doesn't know the
    // invisible character that is there now. Behind one, it always sees one.
    const caretRange = isAndroidKeyboard()
      ? this.getCaretRangeInCaretText()
      : undefined;
    if (caretRange && !isBehindReferenceElement(caretRange.startContainer)) {
      this.placePageCaret(caretRange.startContainer, 0);
    }
    return true;
  }

  openMentionMenuForTrigger(trigger = {}) {
    const items = filterMentionSuggestions(
      trigger.query,
      this.state.mentionTargets,
    );
    const position = this.getMentionMenuPosition(trigger);

    this.state.mentionMenu = {
      isOpen: true,
      source: trigger.source,
      query: trigger.query,
      items,
      highlightedIndex: 0,
      nodeKey: trigger.nodeKey,
      startOffset: trigger.startOffset,
      endOffset: trigger.endOffset,
      left: position.left,
      top: position.top,
    };
    this.renderMentionMenu();
  }

  getRangeRect(range) {
    const rect = range?.getBoundingClientRect?.();
    if (rect && rect.width + rect.height > 0) {
      return {
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      };
    }

    const rects = range?.getClientRects?.();
    const lastRect = rects?.length ? rects[rects.length - 1] : undefined;
    if (!lastRect) {
      return undefined;
    }

    return {
      left: lastRect.left,
      right: lastRect.right,
      top: lastRect.top,
      bottom: lastRect.bottom,
      width: lastRect.width,
      height: lastRect.height,
    };
  }

  getDomTextOffsetRect(targetOffset) {
    const numericTargetOffset = Number(targetOffset);
    if (!Number.isFinite(numericTargetOffset)) {
      return undefined;
    }

    const { range } = createCollapsedRangeAtPosition(
      this.refs.editor,
      numericTargetOffset,
    );
    return this.getRangeRect(range);
  }

  getMentionMenuPosition(trigger = {}) {
    const surfaceRect = this.refs.surface.getBoundingClientRect();
    const range = getSelectionRange(this.refs.editor);
    const rect = trigger.caretRect ?? this.getRangeRect(range);
    const fallbackRect = this.refs.editor.getBoundingClientRect();
    const anchorRect =
      rect && rect.width + rect.height > 0 ? rect : fallbackRect;
    const maxLeft = Math.max(12, surfaceRect.width - 292);

    return {
      left:
        surfaceRect.left +
        Math.max(12, Math.min(maxLeft, anchorRect.left - surfaceRect.left)),
      top: Math.max(surfaceRect.top + 18, anchorRect.bottom + 8),
    };
  }

  getMentionMenuPopover() {
    return this.refs.mentionMenu?.shadowRoot?.querySelector?.("rtgl-popover");
  }

  syncMentionMenuPopover() {
    const popover = this.getMentionMenuPopover();
    if (popover?.hasAttribute("no-overlay")) {
      popover.removeAttribute("no-overlay");
    }

    const dialog = popover?.shadowRoot?.querySelector?.("dialog");
    if (dialog && dialog.getAttribute("tabindex") !== "-1") {
      dialog.setAttribute("tabindex", "-1");
    }
  }

  renderMentionMenu() {
    const menu = this.refs.mentionMenu;
    if (!menu) {
      return;
    }

    const mentionItems = this.state.mentionMenu.items ?? [];
    if (!this.state.mentionMenu.isOpen) {
      menu.items = [];
      menu.open = false;
      menu.render?.();
      return;
    }

    const { noVariables, variableTypes } = this.menuLabels;
    menu.items =
      mentionItems.length > 0
        ? mentionItems.map((item, index) => ({
            id: item.id,
            key: item.id,
            type: "item",
            label: item.label,
            suffixText:
              variableTypes[item.variableType] ?? item.variableType ?? "",
            selected: index === this.state.mentionMenu.highlightedIndex,
          }))
        : [
            {
              id: "no-variables",
              key: "no-variables",
              type: "item",
              label: noVariables,
              disabled: true,
            },
          ];
    const hasPopover = Boolean(this.getMentionMenuPopover());
    menu.x = String(this.state.mentionMenu.left);
    menu.y = String(this.state.mentionMenu.top);
    menu.place = "bs";
    menu.w = "260";
    menu.h = "240";
    if (!hasPopover) {
      menu.open = false;
      menu.render?.();
      this.syncMentionMenuPopover();
    }
    menu.open = true;
    menu.render?.();
    this.syncMentionMenuPopover();
  }

  closeMentionMenu(_reason = "close") {
    this.state.mentionMenu = createClosedMentionMenuState();
    if (this.refs.mentionMenu) {
      this.refs.mentionMenu.items = [];
      this.refs.mentionMenu.open = false;
      this.refs.mentionMenu.render?.();
    }
  }

  selectMentionByIndex(index) {
    const mention = this.state.mentionMenu.items[index];
    if (!mention) {
      return;
    }

    const triggerState = { ...this.state.mentionMenu };
    this.closeMentionMenu("select-mention");

    if (triggerState.source === "dom") {
      const previousContent = this.readContentFromDom();
      const content = this.replaceContentRangeWithMention(
        previousContent,
        triggerState,
        mention,
      );
      const getDisplayLength = (items) =>
        items.map((item) => this.getContentItemDisplayText(item)).join("")
          .length;
      const caretOffset =
        triggerState.endOffset +
        getDisplayLength(content) -
        getDisplayLength(previousContent);
      this.loadContent(content);
      // Lexical's own focus would put the caret at the end of the text.
      this.refs.editor.focus({ preventScroll: true });
      this.restoreNativeCaretAtContentOffset(caretOffset);
      this.clearSelectedReferenceNodeKey();
      return;
    }

    this.editor.update(
      () => {
        const queryNode = $getNodeByKey(triggerState.nodeKey);
        if (!$isTextNode(queryNode) || $isMentionNode(queryNode)) {
          return;
        }

        const textLength = queryNode.getTextContent().length;
        const startOffset = Math.max(
          0,
          Math.min(textLength, triggerState.startOffset),
        );
        const endOffset = Math.max(
          startOffset,
          Math.min(textLength, triggerState.endOffset),
        );
        let replaceNode = queryNode;

        if (startOffset > 0 && endOffset < textLength) {
          const splitNodes = queryNode.splitText(startOffset, endOffset);
          replaceNode = splitNodes[1];
        } else if (startOffset > 0) {
          const splitNodes = queryNode.splitText(startOffset);
          replaceNode = splitNodes[1];
        } else if (endOffset < textLength) {
          const splitNodes = queryNode.splitText(endOffset);
          replaceNode = splitNodes[0];
        }

        const mentionNode = $createMentionNode({
          resourceId: mention.id,
          label: mention.label,
        });
        replaceNode.replace(mentionNode);

        const nextSibling = mentionNode.getNextSibling();
        const nextText = $isTextNode(nextSibling)
          ? nextSibling.getTextContent()
          : "";
        const shouldAddSpacer = !/^[\s,.!?;:]/.test(nextText);
        if (shouldAddSpacer) {
          const spacerNode = $createTextNode(" ");
          mentionNode.insertAfter(spacerNode);
          spacerNode.selectEnd();
          return;
        }

        if ($isTextNode(nextSibling)) {
          nextSibling.select(0, 0);
          return;
        }

        mentionNode.selectEnd();
      },
      { discrete: true },
    );

    this.focusEditor();
    this.clearSelectedReferenceNodeKey();
  }

  // -1 is toward the start of the text and 1 toward its end. In a text with
  // right-to-left words, only the browser knows which way a key goes.
  getArrowKeyDirection({ key }) {
    if (key !== "ArrowLeft" && key !== "ArrowRight") {
      return 0;
    }

    if (RIGHT_TO_LEFT_LETTER.test(this.refs.editor.textContent)) {
      return this.getPageMoveDirection(key);
    }

    return key === "ArrowLeft" ? -1 : 1;
  }

  // Lets the browser move the caret, and puts it back.
  getPageMoveDirection(key) {
    const range = getSelectionRange(this.refs.editor)?.cloneRange();
    if (!range?.collapsed) {
      return 0;
    }

    const start = this.getNativeSelectionTextOffset().offset;
    let end = start;
    // The first step can be one past an invisible character.
    for (let step = 0; step < 2 && end === start; step += 1) {
      this.modifyPageSelection("move", key);
      end = this.getNativeSelectionTextOffset()?.offset ?? start;
    }
    setSelectionFromRange(this.refs.editor, range);
    return Math.sign(end - start);
  }

  handleReferenceArrowNavigation(event) {
    const direction = this.getArrowKeyDirection(event);
    if (
      direction === 0 ||
      event.isComposing ||
      event.shiftKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey
    ) {
      return false;
    }

    const nativeSelectionTextOffset = this.getNativeSelectionTextOffset();
    let didHandle = false;
    let caretRestoreOffset;
    let nextSelectedReferenceNodeKey = this.selectedReferenceNodeKey;
    this.editor.update(
      () => {
        const placeCaretAroundReference = (referenceNode) => {
          const referenceOffset = getLexicalOffsetBeforeNode(
            $getRoot(),
            referenceNode.getKey(),
          );
          caretRestoreOffset = referenceOffset.found
            ? referenceOffset.offset +
              (direction > 0 ? getLexicalTextLength(referenceNode) : 0)
            : undefined;
          placeCaretAroundReferenceNode(referenceNode, direction);
        };
        const selectedReferenceNode = this.selectedReferenceNodeKey
          ? $getNodeByKey(this.selectedReferenceNodeKey)
          : undefined;
        const handleNativeFallback = () => {
          const nativeReference = this.getReferenceNodeAroundContentOffset(
            $getRoot(),
            nativeSelectionTextOffset?.offset,
            direction,
          );
          if (!nativeReference) {
            return false;
          }

          if (
            direction > 0 &&
            this.isFinalVisibleReferenceNode(nativeReference)
          ) {
            placeCaretAroundReference(nativeReference);
            nextSelectedReferenceNodeKey = undefined;
            didHandle = true;
            return true;
          }

          this.selectReferenceNodeAsElement(nativeReference);
          nextSelectedReferenceNodeKey = nativeReference.getKey();
          didHandle = true;
          return true;
        };
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) {
          if ($isMentionNode(selectedReferenceNode)) {
            placeCaretAroundReference(selectedReferenceNode);
            nextSelectedReferenceNodeKey = undefined;
            didHandle = true;
            return;
          }
          handleNativeFallback();
          return;
        }

        const referenceSelection = getReferenceSelectionInfo(selection);
        if (referenceSelection?.node) {
          const isSelectedReference =
            this.selectedReferenceNodeKey === referenceSelection.node.getKey();
          if (referenceSelection.isWhole || isSelectedReference) {
            placeCaretAroundReference(referenceSelection.node);
            nextSelectedReferenceNodeKey = undefined;
          } else if (
            referenceSelection.isCollapsed &&
            !isCollapsedReferenceCaretMovingIntoNode(
              selection,
              referenceSelection.node,
              direction,
            )
          ) {
            nextSelectedReferenceNodeKey = undefined;
            return;
          } else {
            this.selectReferenceNodeAsElement(referenceSelection.node);
            nextSelectedReferenceNodeKey = referenceSelection.node.getKey();
          }
          didHandle = true;
          return;
        }

        if ($isMentionNode(selectedReferenceNode)) {
          placeCaretAroundReference(selectedReferenceNode);
          nextSelectedReferenceNodeKey = undefined;
          didHandle = true;
          return;
        }

        const adjacentReference = getAdjacentReferenceNodeForCollapsedSelection(
          selection,
          direction,
        );
        const nativeReference =
          adjacentReference ??
          this.getReferenceNodeAroundContentOffset(
            $getRoot(),
            nativeSelectionTextOffset?.offset,
            direction,
          );
        if (!nativeReference) {
          return;
        }

        if (
          nativeReference === adjacentReference &&
          direction > 0 &&
          this.isFinalVisibleReferenceNode(nativeReference)
        ) {
          placeCaretAroundReference(nativeReference);
          nextSelectedReferenceNodeKey = undefined;
          didHandle = true;
          return;
        }

        this.selectReferenceNodeAsElement(nativeReference);
        nextSelectedReferenceNodeKey = nativeReference.getKey();
        didHandle = true;
      },
      { discrete: true },
    );

    if (!didHandle) {
      return false;
    }

    event.preventDefault();
    event.stopPropagation();
    this.selectedReferenceNodeKey = nextSelectedReferenceNodeKey;
    this.updateReferenceSelectionMarkers();
    this.restoreNativeCaretAtContentOffset(caretRestoreOffset);
    return true;
  }

  getReferenceDeleteDirection(event = {}) {
    if (
      event.key === "Backspace" ||
      event.inputType === "deleteContentBackward"
    ) {
      return -1;
    }

    if (event.key === "Delete" || event.inputType === "deleteContentForward") {
      return 1;
    }

    return 0;
  }

  // Lexical's own Backspace would delete only the invisible character behind a
  // variable. A highlighted variable is what either key deletes.
  $handleReferenceDeleteKey(event, direction) {
    const referenceNode =
      (this.selectedReferenceNodeKey
        ? $getNodeByKey(this.selectedReferenceNodeKey)
        : undefined) ??
      getAdjacentReferenceNodeForCollapsedSelection($getSelection(), direction);
    if (!$isMentionNode(referenceNode)) {
      return false;
    }

    event.preventDefault();
    this.selectedReferenceNodeKey = undefined;
    $removeReference(referenceNode);
    return true;
  }

  handleReferenceDelete(event) {
    const direction = this.getReferenceDeleteDirection(event);
    if (
      direction === 0 ||
      event.isComposing ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey
    ) {
      return false;
    }

    // A selection is deleted as text, with the variables in it. An Android
    // keyboard selects what it is about to delete, which can be only the
    // invisible character.
    const nativeSelection = this.getNativeSelectionTextRange();
    if (
      !this.selectedReferenceNodeKey &&
      nativeSelection &&
      nativeSelection.start !== nativeSelection.end
    ) {
      return false;
    }

    const targetRange = this.getInputTextRange(event);
    const caretOffset =
      nativeSelection?.start ??
      (direction < 0 ? targetRange?.end : targetRange?.start) ??
      this.keyDownCaretOffset;
    // Undo then puts the caret back in its place.
    this.usePageText();
    let didHandle = false;
    let caretRestoreOffset;
    this.editor.update(
      () => {
        const selectedReferenceCandidate = this.selectedReferenceNodeKey
          ? $getNodeByKey(this.selectedReferenceNodeKey)
          : undefined;
        const selectedReferenceNode = $isMentionNode(selectedReferenceCandidate)
          ? selectedReferenceCandidate
          : undefined;
        const selection = $getSelection();
        const referenceSelection = getReferenceSelectionInfo(selection);
        const wholeSelectedReferenceNode =
          referenceSelection?.isWhole === true
            ? referenceSelection.node
            : undefined;
        const referenceNodeToRemove =
          selectedReferenceNode ?? wholeSelectedReferenceNode;

        if ($isMentionNode(referenceNodeToRemove)) {
          const referenceOffset = getLexicalOffsetBeforeNode(
            $getRoot(),
            referenceNodeToRemove.getKey(),
          );
          caretRestoreOffset = referenceOffset.found
            ? referenceOffset.offset
            : undefined;
          $removeReference(referenceNodeToRemove);
          this.selectedReferenceNodeKey = undefined;
          didHandle = true;
          return;
        }

        const referenceNode = this.getReferenceNodeIntersectingContentRange(
          $getRoot(),
          caretOffset,
          caretOffset + direction,
        );
        if (!referenceNode) {
          return;
        }

        // The next key would end a highlight on a touch screen. There, Backspace
        // deletes the variable at once.
        if (direction < 0 && isTouchInputMode()) {
          caretRestoreOffset =
            caretOffset - getLexicalTextLength(referenceNode);
          $removeReference(referenceNode);
        } else {
          this.selectReferenceNodeAsElement(referenceNode);
        }
        didHandle = true;
      },
      { discrete: true },
    );

    if (!didHandle) {
      return false;
    }

    event.preventDefault();
    event.stopPropagation();
    this.updateReferenceSelectionMarkers();
    this.restoreNativeCaretAtContentOffset(caretRestoreOffset);
    return true;
  }

  handleReferenceBackspace(event) {
    return this.handleReferenceDelete(event);
  }

  handleFinalPlainTextDelete(event) {
    const direction = this.getReferenceDeleteDirection(event);
    if (
      direction === 0 ||
      event.isComposing ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey
    ) {
      return false;
    }

    const content = normalizeLayoutTextContent(this.state.content);
    const item = content[0];
    if (
      content.length !== 1 ||
      getLayoutTextReferenceResourceId(item) ||
      !isSingleGrapheme(item.text)
    ) {
      return false;
    }

    const textLength = (item.text ?? "").length;
    const nativeSelection = this.getNativeSelectionTextRange();
    let shouldDelete = nativeSelection
      ? (!nativeSelection.collapsed &&
          nativeSelection.start === 0 &&
          nativeSelection.end === textLength) ||
        (nativeSelection.collapsed &&
          ((direction < 0 && nativeSelection.start === textLength) ||
            (direction > 0 && nativeSelection.start === 0)))
      : false;

    if (!nativeSelection) {
      shouldDelete = this.editor.getEditorState().read(() => {
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) {
          return false;
        }

        if (!selection.isCollapsed()) {
          return true;
        }

        const { anchor } = selection;
        if (anchor.type === "text") {
          return direction < 0
            ? anchor.offset === textLength
            : anchor.offset === 0;
        }

        return direction < 0 ? anchor.offset > 0 : anchor.offset === 0;
      });
    }

    if (!shouldDelete) {
      return false;
    }

    event.preventDefault();
    event.stopPropagation?.();
    event.stopImmediatePropagation?.();
    this.usePageText();
    this.editor.update(
      () => {
        const root = $getRoot();
        const paragraph = $createParagraphNode();
        paragraph.append($createTextNode(""));
        root.clear();
        root.append(paragraph);
        paragraph.selectStart();
      },
      { discrete: true },
    );
    this.state.content = normalizeLayoutTextContent([]);
    this.clearSelectedReferenceNodeKey();
    this.closeMentionMenu("final-plain-text-delete");
    return true;
  }

  handleEditorFocus() {
    this.isEditorFocused = true;
  }

  handleEditorBlur() {
    this.isEditorFocused = false;
    this.clearSelectedReferenceNodeKey();
  }

  handleEditorBeforeInput(event) {
    // Layout text is plain, so formatting input does nothing. In WebKit,
    // Lexical sees no selection inside the dialog's shadow root and would
    // leave the input to the browser, which restyles the text itself. Lexical
    // then rebuilds the text from the changed node and drops the rest.
    if (event.inputType.startsWith("format")) {
      event.preventDefault();
      return;
    }

    if (
      event.inputType === "deleteContentBackward" ||
      event.inputType === "deleteContentForward"
    ) {
      if (
        this.handleReferenceDelete(event) ||
        this.handleFinalPlainTextDelete(event)
      ) {
        return;
      }
    }

    if (!this.handleControlledDelete(event)) {
      this.handleControlledTextInput(event);
    }
  }

  handleEditorInput(event) {
    this.syncStateFromDom({
      source: event.inputType,
    });

    if (this.selectedReferenceNodeKey) {
      this.updateReferenceSelectionMarkers();
    }

    if (
      (event.inputType === "insertText" ||
        event.inputType === "insertReplacementText") &&
      isSlashText(event.data)
    ) {
      const selectionTextOffset = this.getNativeSelectionTextOffset();
      this.armMentionMenuOpenFromTypedSlash({
        source: "input",
        domEndOffset:
          selectionTextOffset?.offset ??
          this.pendingTypedSlashMentionTrigger?.domEndOffset,
        caretRect:
          selectionTextOffset?.caretRect ??
          this.pendingTypedSlashMentionTrigger?.caretRect,
      });
      this.openMentionMenuFromCurrentSelection();
      return;
    }

    if (
      this.state.mentionMenu.isOpen &&
      (event.inputType === "insertText" ||
        event.inputType === "insertReplacementText" ||
        event.inputType === "deleteContentBackward" ||
        event.inputType === "deleteContentForward")
    ) {
      const didOpen = this.openMentionMenuFromCurrentSelection();
      if (!didOpen) {
        this.closeMentionMenu("input-no-mention-trigger");
      }
    }
  }

  getCaretRangeInCaretText() {
    const range = getSelectionRange(this.refs.editor);
    return range?.collapsed && range.startContainer.data === EDITOR_CARET_TEXT
      ? range
      : undefined;
  }

  // Lexical takes a caret beside a variable for one inside it, and sometimes
  // moves the page's caret there.
  $keepCaretBesideReference() {
    const selection = $getSelection();
    if (!$isRangeSelection(selection)) {
      return false;
    }

    if (!selection.isCollapsed()) {
      $moveSelectionOutOfReferences(selection);
      return false;
    }

    const node = selection.anchor.getNode();
    if (!$isMentionNode(node)) {
      return false;
    }

    const caretTextOffset = this.getCaretRangeInCaretText()?.startOffset;
    $moveCaretOutOfReference(node);
    if (caretTextOffset === 0) {
      const { anchor, focus } = $getSelection();
      anchor.set(anchor.key, 0, "text");
      focus.set(anchor.key, 0, "text");
    }
    return false;
  }

  placePageCaret(container, offset) {
    const range = document.createRange();
    range.setStart(container, offset);
    setSelectionFromRange(this.refs.editor, range);
  }

  modifyPageSelection(alter, key) {
    const root = this.refs.editor.getRootNode();
    const selection = root.getSelection?.() ?? window.getSelection();
    const side = key === "ArrowLeft" ? "left" : "right";
    selection.modify(alter, side, "character");
  }

  // An invisible character takes no key press of its own. A selection of it
  // alone counts as none, and the caret starts on its far side. A highlighted
  // variable takes the key itself. On an iPad, Delete needs something behind the
  // caret to send its input.
  passCaretText(event) {
    if (isInputMethodKey(event) || this.selectedReferenceNodeKey) {
      return;
    }

    const direction =
      this.getArrowKeyDirection(event) ||
      this.getReferenceDeleteDirection(event);
    const range = getSelectionRange(this.refs.editor);
    const selectedText = this.getNativeSelectionTextRange();
    if (direction === 0 || !range || selectedText.start !== selectedText.end) {
      return;
    }

    const place =
      direction < 0
        ? getPlacePastCaretText(range.endContainer, range.endOffset, direction)
        : getPlacePastCaretText(
            range.startContainer,
            range.startOffset,
            direction,
          );
    if (place) {
      this.placePageCaret(place.textNode, place.offset);
    }
  }

  // Shift and an arrow key would also stop there. The browser knows which end of
  // the selection moves. When its first step only passes the invisible
  // character, the key itself does the next one.
  selectPastCaretText(event) {
    const range = getSelectionRange(this.refs.editor);
    if (
      !event.shiftKey ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      !["ArrowLeft", "ArrowRight"].includes(event.key) ||
      !range ||
      (!isBesideCaretText(range.startContainer, range.startOffset) &&
        !isBesideCaretText(range.endContainer, range.endOffset))
    ) {
      return;
    }

    const { start, end } = this.getNativeSelectionTextRange();
    this.modifyPageSelection("extend", event.key);
    const nextRange = this.getNativeSelectionTextRange();
    if (nextRange?.start !== start || nextRange.end !== end) {
      event.preventDefault();
    }
  }

  handleEditorKeyDown(event) {
    // On Android, Chromium drops the page's selection before the input that
    // deletes a variable. The key before it still has the caret.
    this.keyDownCaretOffset = isAndroidKeyboard()
      ? this.getNativeSelectionTextOffset()?.offset
      : undefined;

    if (!isInputMethodKey(event)) {
      this.selectPastCaretText(event);
      if (this.handleReferenceArrowNavigation(event)) {
        return;
      }

      // Lexical has already deleted something when the key is prevented. An iOS
      // keyboard's keys are left to the beforeinput.
      if (
        !event.defaultPrevented &&
        !isIOSKeyboard() &&
        (this.handleReferenceDelete(event) ||
          this.handleFinalPlainTextDelete(event))
      ) {
        return;
      }
    }

    if (
      isSlashText(event.key) &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      const selectionTextOffset = this.getNativeSelectionTextOffset();
      this.armMentionMenuOpenFromTypedSlash({
        source: "keydown",
        domEndOffset:
          selectionTextOffset?.offset === undefined
            ? undefined
            : selectionTextOffset.offset + 1,
        caretRect: selectionTextOffset?.caretRect,
      });
    } else if (
      event.key !== "Backspace" &&
      event.key !== "Delete" &&
      !this.state.mentionMenu.isOpen
    ) {
      this.clearSelectedReferenceNodeKey();
    }

    if (!this.state.mentionMenu.isOpen) {
      return;
    }

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const itemCount = this.state.mentionMenu.items.length;
      if (itemCount === 0) {
        return;
      }
      const delta = event.key === "ArrowDown" ? 1 : -1;
      this.state.mentionMenu.highlightedIndex =
        (this.state.mentionMenu.highlightedIndex + delta + itemCount) %
        itemCount;
      this.renderMentionMenu();
      return;
    }

    if (event.key === "Enter" || event.key === "Tab") {
      event.preventDefault();
      this.selectMentionByIndex(this.state.mentionMenu.highlightedIndex);
    }
  }

  handleEditorMouseDown(event) {
    if (event.button !== 0) {
      return;
    }

    const referenceElement = getReferenceElementFromContextEvent(
      event,
      this.refs.editor,
    );
    if (!referenceElement) {
      this.clearSelectedReferenceNodeKey();
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    this.focusEditor();
    this.selectReferenceByNodeKey(referenceElement.dataset.rvnReferenceKey);
  }

  handleReferenceDragEvent(event) {
    // Text dragged within the field was taken out of its place and then lost.
    if (
      event.type !== "dragstart" &&
      !getReferenceElementFromContextEvent(event, this.refs.editor)
    ) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
  }

  handleMentionMenuMouseDown(event) {
    event.preventDefault();
  }

  handleMentionMenuItemClick(event) {
    const itemId =
      event.detail?.item?.key ??
      event.detail?.item?.id ??
      event.detail?.key ??
      event.detail?.id;
    const index = this.state.mentionMenu.items.findIndex(
      (item) => item.id === itemId,
    );
    this.selectMentionByIndex(index);
  }

  handleMentionMenuClose() {
    const { isOpen, source, endOffset } = this.state.mentionMenu;
    this.closeMentionMenu("dropdown-close-event");
    // WebKit puts the caret at the start when the menu gives the focus back.
    if (isOpen && source === "dom") {
      this.restoreNativeCaretAtContentOffset(endOffset);
    }
  }

  // The open menu has the focus, so the text doesn't get this key. Backspace
  // closes the menu and deletes the character before the caret, first the "/".
  handleMentionMenuKeyDown(event) {
    const { isOpen, source, nodeKey, endOffset } = this.state.mentionMenu;
    if (event.key !== "Backspace" || !isOpen) {
      return;
    }

    event.preventDefault();
    this.handleMentionMenuClose();
    this.usePageText();
    this.editor.update(
      () => {
        const start = endOffset - 1;
        if (source === "dom") {
          applySelectionToLineNode($getRoot(), { start, end: endOffset });
        } else {
          $getNodeByKey(nodeKey)?.select(start, endOffset);
        }
        $removeSelectedText();
      },
      { discrete: true },
    );
  }
}
