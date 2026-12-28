import {
  $createParagraphNode,
  $createTextNode,
  $getNearestNodeFromDOMNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isLineBreakNode,
  $isRangeSelection,
  $isTextNode,
  $setCompositionKey,
  $setSelection,
  COMMAND_PRIORITY_CRITICAL,
  COMMAND_PRIORITY_HIGH,
  CONTROLLED_TEXT_INSERTION_COMMAND,
  CUT_COMMAND,
  DELETE_CHARACTER_COMMAND,
  FORMAT_TEXT_COMMAND,
  KEY_ENTER_COMMAND,
  KEY_ESCAPE_COMMAND,
  PASTE_COMMAND,
  REDO_COMMAND,
  UNDO_COMMAND,
  createEditor,
  setDOMUnmanaged,
} from "lexical";
import {
  $getSelectionStyleValueForProperty,
  $patchStyleText,
} from "@lexical/selection";
import { registerRichText } from "@lexical/rich-text";
import {
  $getClipboardDataFromSelection,
  setLexicalClipboardDataTransfer,
} from "@lexical/clipboard";
import { createEmptyHistoryState, registerHistory } from "@lexical/history";
import { mergeRegister } from "@lexical/utils";
import { generateId } from "../internal/id.js";
import {
  createSceneEditorTimingTraceId,
  emitSceneEditorTiming,
  getSceneEditorTimingDurationMs,
  getSceneEditorTimingNow,
} from "../internal/ui/sceneEditor/sceneEditorTiming.js";
import {
  areSceneEditorLinesEqual,
  cloneSceneEditorLine,
  cloneSceneEditorLines,
} from "../internal/ui/sceneEditorLexical/draftSection.js";
import {
  ACCENT_FILL,
  EDITOR_CARET_TEXT,
  appendContentArrays,
  areContentsEqual,
  createEmptyContent,
  ensureContentArray,
  getContentLength,
  getLineDialogueContent,
  getPlainTextFromContent,
  getPreviousGraphemeOffset,
  mergeAdjacentContentItems,
  normalizeSingleLineText,
  setLineDialogueContent,
  splitContentRange,
} from "../internal/ui/sceneEditorLexical/contentModel.js";
import {
  findRepeatedTextStart,
  getKeyboardRewriteEdits,
  isKeyboardRewriteContinuation,
} from "../internal/ui/sceneEditorLexical/keyboardRewrite.js";
import {
  $createMentionNode,
  $isMentionNode,
  FURIGANA_TEXT_PROPERTY,
  FURIGANA_TEXT_STYLE_ID_PROPERTY,
  LEXICAL_EDITOR_THEME,
  MentionNode,
  applyFuriganaToNode,
  applyTextStyleIdToNode,
  collectContentItemsFromNode,
  createNodesFromContent as createLexicalNodesFromContent,
  filterMentionSuggestions,
  getFuriganaFromNode,
  getSelectionRange,
  getSelectionOffsets,
  getTextStyleIdFromNode,
  patchDocumentActiveElement,
  patchDocumentGetSelection,
  removeFuriganaFromNode,
  removeTextStyleIdFromNode,
  patchWindowGetSelection,
  unpatchDocumentActiveElement,
  unpatchDocumentGetSelection,
  unpatchWindowGetSelection,
} from "./lexicalRichTextShared.js";
import {
  applySelectionToLineNode,
  applySelectionToLineRange,
  clearSelectionTextFormatting,
  createCollapsedRangeAtPosition,
  getLexicalOffsetBeforeNode,
  getLexicalTextLength,
  getLogicalTextLength,
  setSelectionFromRange,
} from "./lexicalSceneDocumentSelection.js";
import {
  getAdjacentReferenceNodeInfoForCollapsedSelection,
  getReferenceElementFromContextEvent,
  getReferenceRichTextStateFromNode,
  getReferenceSelectionInfo,
  getReferenceSnapshotFromMentionNode,
  getTextStyleSegmentElementFromContextEvent,
  isCollapsedReferenceCaretMovingIntoNode,
  placeCaretAroundReferenceNode,
  selectReferenceNodeAsElement,
} from "./lexicalSceneDocumentReferences.js";

const DEFAULT_PLACEHOLDER = "";
// English defaults for the context and variable menus. The owning component
// passes localized labels through the `menuLabels` property. `variableTypes`
// maps a variable type to the text shown after the variable name; a type
// without a label shows as is.
const DEFAULT_MENU_LABELS = Object.freeze({
  changeVariable: "Change variable",
  removeVariable: "Remove variable",
  addTextStyle: "Add text style",
  editTextStyle: "Edit text style",
  removeTextStyle: "Remove text style",
  addRubyText: "Add ruby text",
  editRubyText: "Edit ruby text",
  removeRubyText: "Remove ruby text",
  noVariables: "No variables",
  noTextStyles: "No text styles",
  variableTypes: Object.freeze({}),
});
const LEFT_GUTTER_WIDTH_WITH_NUMBERS = 60;
const LEFT_GUTTER_WIDTH_WITHOUT_NUMBERS = 26;
const DEFAULT_RIGHT_GUTTER_WIDTH = 24;
const MIN_EDITOR_TEXT_WIDTH = 160;
const BLOCK_ROW_BACKGROUND = "var(--muted)";
const DELETE_SHORTCUT_TIMEOUT_MS = 1200;
const TEXT_INPUT_FALLBACK_MAX_AGE_MS = 1000;
const TEXT_INPUT_FALLBACK_DUPLICATE_MAX_AGE_MS = 250;
const TYPED_SLASH_MENTION_TRIGGER_WINDOW_MS = 1000;
const PROGRAMMATIC_FOCUS_BLUR_SUPPRESS_MS = 750;
// Long enough for a slow page to work through edits a keyboard sent together.
const KEYBOARD_REWRITE_CONTINUATION_MS = 1000;
const VERTICAL_NAVIGATION_SELECTION_SYNC_FRAMES = 4;
const EDITOR_FONT_SIZE_VALUES = {
  xs: "13px",
  sm: "14px",
  md: "16px",
  lg: "18px",
  xl: "20px",
};
const DEFAULT_EDITOR_FONT_SIZE = "md";

const isTouchInputMode = () =>
  document.documentElement.dataset.rvnInputMode === "touch";

// Chromium, Android WebView included, sends the keys of a composing keyboard as
// process keys and sends insertText only once it has no composition left. The
// lost-composition checks rely on that order; other engines keep Lexical's own
// handling.
const isChromiumEngine = () => /Chrome\//.test(navigator.userAgent);

// The iOS keyboard keeps its own copy of the word being typed, and sends its
// edit as a beforeinput a few milliseconds after the keydown. An edit made from
// the keydown leaves that copy out of date, and a keyboard that rewrites
// letters (Vietnamese, Korean, autocorrect) then deletes and inserts the wrong
// ones. Its keys are left to the beforeinput, which the editor handles.
const isIOSKeyboard = () => isTouchInputMode() && !isChromiumEngine();

const isAndroidKeyboard = () => isTouchInputMode() && isChromiumEngine();

// A variable is a text node too, but the user cannot edit its name.
const $isEditableText = (node) => $isTextNode(node) && node.isSimpleText();

// Takes the invisible characters out of the text at the caret. They can also be
// in front of the caret, so both ends of the selection keep their place between
// the letters.
const $removeInvisibleCharacters = (selection) => {
  const node = selection.anchor.getNode();
  const text = node.getTextContent();
  if (!$isTextNode(node) || !text.includes(EDITOR_CARET_TEXT)) {
    return;
  }

  for (const point of [selection.anchor, selection.focus]) {
    if (point.key === node.getKey()) {
      const textBefore = text.slice(0, point.offset);
      point.set(point.key, getLogicalTextLength(textBefore), "text");
    }
  }
  node.setTextContent(text.replaceAll(EDITOR_CARET_TEXT, ""));
};

// New letters then keep the formatting of the text at the caret.
const $useFormattingOfAnchor = (selection) => {
  const anchorNode = selection.anchor.getNode();
  if ($isEditableText(anchorNode)) {
    selection.format = anchorNode.getFormat();
    selection.setStyle(anchorNode.getStyle());
  }
};

const KEYS_WITHOUT_EDIT = new Set([
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "Shift",
  "Control",
  "Alt",
  "Meta",
]);

// At the start of such a text node, the browser puts the caret and inserted
// text at the end of the node before it.
const hasNodeBeforeInLine = (textNode) =>
  Boolean(
    textNode.parentElement?.closest("[data-lexical-text]")?.previousSibling,
  );

const normalizeEditorFontSize = (fontSize) =>
  EDITOR_FONT_SIZE_VALUES[fontSize] ? fontSize : DEFAULT_EDITOR_FONT_SIZE;

const isSectionEditorSelectedLineIdBindingFallback = (value) => {
  return /^sectionEditorItems\[\d+\]\.selectedLineId$/.test(
    String(value ?? ""),
  );
};

const isSlashText = (value) => {
  return String(value ?? "") === "/";
};

const isArrowKeyEvent = (event) => {
  const key = String(event?.key ?? "");
  return (
    key === "ArrowLeft" ||
    key === "ArrowRight" ||
    key === "ArrowUp" ||
    key === "ArrowDown"
  );
};

const areNativeLineSelectionContextsEqual = (first, second) => {
  if (!first || !second) {
    return first === second;
  }

  return (
    first.lineId === second.lineId &&
    first.start === second.start &&
    first.end === second.end
  );
};

const MOBILE_KEYBOARD_TOOLBAR_HEIGHT_PX = 48;

const getViewportObscuredBottomInset = () => {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return 0;
  }

  const layoutHeight =
    window.innerHeight || document.documentElement?.clientHeight || 0;
  const virtualKeyboardRect =
    typeof navigator !== "undefined"
      ? navigator.virtualKeyboard?.boundingRect
      : undefined;
  const virtualKeyboardHeight = Number(virtualKeyboardRect?.height) || 0;
  if (virtualKeyboardHeight > 0) {
    return Math.min(virtualKeyboardHeight, layoutHeight);
  }

  const viewport = window.visualViewport;
  if (!viewport) {
    return 0;
  }

  const viewportBottom = Number(viewport.offsetTop) + Number(viewport.height);
  return Number.isFinite(viewportBottom)
    ? Math.max(0, layoutHeight - viewportBottom)
    : 0;
};

const getParentElementAcrossShadowRoot = (element) => {
  if (element?.parentElement) {
    return element.parentElement;
  }

  const root = element?.getRootNode?.();
  if (typeof ShadowRoot !== "undefined" && root instanceof ShadowRoot) {
    return root.host;
  }

  return undefined;
};

const isScrollableElement = (element) => {
  if (
    !element ||
    element === document.body ||
    element === document.documentElement
  ) {
    return false;
  }

  const overflowY = window.getComputedStyle(element).overflowY;
  const canScrollY =
    overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay";

  return canScrollY && element.scrollHeight > element.clientHeight + 1;
};

const getNearestScrollableElement = (element) => {
  let current = getParentElementAcrossShadowRoot(element);

  while (current) {
    if (isScrollableElement(current)) {
      return current;
    }

    current = getParentElementAcrossShadowRoot(current);
  }

  return undefined;
};

const getScrollMarginValue = (element, property) => {
  const value = Number.parseFloat(window.getComputedStyle(element)[property]);
  return Number.isFinite(value) ? value : 0;
};

const scrollElementIntoNearestScrollableView = (
  element,
  { behavior = "auto", block = "nearest" } = {},
) => {
  if (!element || typeof window === "undefined") {
    return;
  }

  const scrollContainer = getNearestScrollableElement(element);
  if (!scrollContainer) {
    return;
  }

  const elementRect = element.getBoundingClientRect();
  const containerRect = scrollContainer.getBoundingClientRect();
  const marginTop = getScrollMarginValue(element, "scrollMarginTop");
  const marginBottom = getScrollMarginValue(element, "scrollMarginBottom");
  const paddingTop = getScrollMarginValue(scrollContainer, "scrollPaddingTop");
  const paddingBottom = getScrollMarginValue(
    scrollContainer,
    "scrollPaddingBottom",
  );
  const visibleTop = containerRect.top + paddingTop;
  const visibleBottom = containerRect.bottom - paddingBottom;
  const topDelta = elementRect.top - visibleTop - marginTop;
  const bottomDelta = elementRect.bottom - visibleBottom + marginBottom;
  let nextScrollTop = scrollContainer.scrollTop;

  if (block === "start") {
    nextScrollTop += topDelta;
  } else if (block === "end") {
    nextScrollTop += bottomDelta;
  } else if (block === "center") {
    nextScrollTop +=
      elementRect.top -
      visibleTop -
      (visibleBottom - visibleTop - elementRect.height) / 2;
  } else if (topDelta < 0) {
    nextScrollTop += topDelta;
  } else if (bottomDelta > 0) {
    nextScrollTop += bottomDelta;
  } else {
    return;
  }

  scrollContainer.scrollTo({
    top: Math.max(0, nextScrollTop),
    behavior,
  });
};

const isUsableClientRect = (rect) => {
  if (!rect) {
    return false;
  }

  const top = Number(rect.top);
  const right = Number(rect.right);
  const bottom = Number(rect.bottom);
  const left = Number(rect.left);

  if (
    !Number.isFinite(top) ||
    !Number.isFinite(right) ||
    !Number.isFinite(bottom) ||
    !Number.isFinite(left)
  ) {
    return false;
  }

  return (
    rect.width > 0 ||
    rect.height > 0 ||
    top !== 0 ||
    right !== 0 ||
    bottom !== 0 ||
    left !== 0
  );
};

const scrollRectIntoNearestScrollableView = (
  anchorElement,
  targetRect,
  {
    behavior = "auto",
    block = "nearest",
    paddingTop = 8,
    paddingBottom = 80,
  } = {},
) => {
  if (
    !anchorElement ||
    !isUsableClientRect(targetRect) ||
    typeof window === "undefined"
  ) {
    return false;
  }

  const scrollContainer = getNearestScrollableElement(anchorElement);
  if (!scrollContainer) {
    return false;
  }

  const containerRect = scrollContainer.getBoundingClientRect();
  const topDelta = targetRect.top - containerRect.top - paddingTop;
  const bottomDelta = targetRect.bottom - containerRect.bottom + paddingBottom;
  let nextScrollTop = scrollContainer.scrollTop;

  if (block === "start") {
    nextScrollTop += topDelta;
  } else if (block === "end") {
    nextScrollTop += bottomDelta;
  } else if (block === "center") {
    nextScrollTop +=
      targetRect.top -
      containerRect.top -
      (containerRect.height - targetRect.height) / 2;
  } else if (topDelta < 0) {
    nextScrollTop += topDelta;
  } else if (bottomDelta > 0) {
    nextScrollTop += bottomDelta;
  } else {
    return true;
  }

  scrollContainer.scrollTo({
    top: Math.max(0, nextScrollTop),
    behavior,
  });
  return true;
};

const doesContentEndWithReference = (content = []) => {
  const items = mergeAdjacentContentItems(content);
  return items.at(-1)?.reference !== undefined;
};

const areRenderedMentionMenuItemsEqual = (
  currentItems = [],
  nextItems = [],
) => {
  if (currentItems.length !== nextItems.length) {
    return false;
  }

  return currentItems.every((currentItem, index) => {
    const nextItem = nextItems[index];
    return (
      currentItem?.id === nextItem?.id &&
      currentItem?.type === nextItem?.type &&
      currentItem?.label === nextItem?.label &&
      currentItem?.suffixText === nextItem?.suffixText
    );
  });
};

const getMentionTriggerFromTextNode = (
  anchorNode,
  anchorOffset,
  { source = "lexical" } = {},
) => {
  if (!$isTextNode(anchorNode) || $isMentionNode(anchorNode)) {
    return undefined;
  }

  const text = anchorNode.getTextContent();
  const offset = Math.max(
    0,
    Math.min(
      Number(anchorOffset) || 0,
      anchorNode.getTextContentSize?.() ?? text.length,
    ),
  );
  const beforeCaret = text.slice(0, offset);
  // An invisible character can be before the text that the user typed.
  const match = beforeCaret
    .replaceAll(EDITOR_CARET_TEXT, " ")
    .match(/(?:^|\s)\/([a-z0-9._-]*)$/i);
  if (!match) {
    return undefined;
  }

  const query = match[1] ?? "";
  const startOffset = beforeCaret.lastIndexOf(`/${query}`);
  if (startOffset === -1) {
    return undefined;
  }

  return {
    nodeKey: anchorNode.getKey(),
    startOffset,
    endOffset: offset,
    query,
    source,
  };
};

const normalizeMentionTarget = (target = {}) => {
  const label = String(target.label ?? "")
    .trim()
    .replace(/^[@/]+/, "");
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
  const result = [];
  const seenIds = new Set();

  for (const target of Array.isArray(targets) ? targets : []) {
    const mentionTarget = normalizeMentionTarget(target);
    if (!mentionTarget || seenIds.has(mentionTarget.id)) {
      continue;
    }

    seenIds.add(mentionTarget.id);
    result.push(mentionTarget);
  }

  return result;
};

const areMentionTargetsEqual = (leftTargets = [], rightTargets = []) => {
  if (leftTargets.length !== rightTargets.length) {
    return false;
  }

  for (let index = 0; index < leftTargets.length; index += 1) {
    const left = leftTargets[index];
    const right = rightTargets[index];
    if (
      left?.id !== right?.id ||
      left?.label !== right?.label ||
      left?.variableType !== right?.variableType
    ) {
      return false;
    }
  }

  return true;
};

const hasReferenceContent = (lines = []) => {
  return cloneSceneEditorLines(lines).some((line) => {
    return getLineDialogueContent(line).some((item) => {
      return item?.reference || item?.mention;
    });
  });
};

const STYLES = `
  rvn-lexical-scene-document-editor {
    display: block;
    width: 100%;
    --left-gutter-width: ${LEFT_GUTTER_WIDTH_WITH_NUMBERS}px;
    --right-gutter-width: ${DEFAULT_RIGHT_GUTTER_WIDTH}px;
    --editor-inline-padding: 0px;
    --editor-top-padding: 0px;
    --scene-document-editor-font-size: ${EDITOR_FONT_SIZE_VALUES[DEFAULT_EDITOR_FONT_SIZE]};
  }

  rvn-lexical-scene-document-editor * {
    box-sizing: border-box;
    -webkit-user-drag: none;
  }

  .surface {
    position: relative;
    width: 100%;
    min-width: 0;
    max-width: 100%;
    outline: none;
  }

  .editor {
    min-width: 0;
    width: 100%;
    max-width: 100%;
    outline: none;
    border: 0;
    border-radius: 0;
    background: transparent;
    color: var(--foreground);
    font-family: inherit;
    font-size: var(--scene-document-editor-font-size);
    font-weight: 400;
    line-height: 1.5;
    padding-block: 0;
    padding-inline: calc(var(--left-gutter-width) + var(--editor-inline-padding))
      0;
    white-space: pre-wrap;
    word-break: break-word;
    overflow-wrap: anywhere;
    caret-color: var(--primary);
  }

  .editor[data-rvn-reference-selection-active="true"] {
    caret-color: transparent;
  }

  .editor[data-rvn-reference-selection-active="true"]::selection,
  .editor[data-rvn-reference-selection-active="true"] *::selection {
    background: transparent;
    color: inherit;
  }

  .editor:focus {
    border: 0;
    box-shadow: none;
  }

  /* Lexical sets dir on each line from its first letter. The editor's dir
     comes from the project language instead, so every line follows it, even
     one that starts with a name in another script. */
  .editor,
  .editor-paragraph {
    direction: inherit;
  }

  .editor-paragraph {
    position: relative;
    margin: 0;
    min-width: 0;
    max-width: 100%;
    min-height: 24px;
    padding: 0;
    border-radius: 0;
    overflow-wrap: anywhere;
  }

  .editor-paragraph[data-selected="true"][data-mode="block"] {
    background: ${BLOCK_ROW_BACKGROUND};
  }

  /* A touch hold on the selected block opens its line menu. Without text to
     select there, iOS does not focus the editor and raise the keyboard. */
  .editor[data-long-press-menu="true"] .editor-paragraph[data-selected="true"] {
    user-select: none;
    -webkit-user-select: none;
  }

  .gutter {
    position: absolute;
    top: 0;
    bottom: 0;
    z-index: 1;
    pointer-events: none;
  }

  /* The left gutter is at the inline start and the right gutter at the inline
     end, so they swap sides under right-to-left layouts. */
  .gutter-left {
    inset-inline-start: 0;
    width: var(--left-gutter-width);
    pointer-events: auto;
    /* The tap listener is on the whole gutter, so WebKit's tap highlight
       would flash every line number. The tapped row shows its selection. */
    -webkit-tap-highlight-color: transparent;
  }

  .gutter-right {
    inset-inline-end: 0;
    width: var(--right-gutter-width);
  }

  .gutter-row {
    position: absolute;
    display: flex;
    align-items: flex-start;
    gap: 8px;
    min-height: 24px;
    border-radius: 0;
  }

  .gutter-left .gutter-row {
    width: 100%;
    gap: 0;
    justify-content: flex-start;
    cursor: pointer;
    user-select: none;
    -webkit-user-select: none;
    pointer-events: auto;
  }

  .gutter-right .gutter-row {
    inset-inline-end: 0;
    width: max-content;
    max-width: none;
    justify-content: flex-end;
    padding-inline: 0;
  }

  .gutter-right .gutter-row[data-constrained="true"] {
    width: var(--line-right-gutter-width);
    max-width: var(--line-right-gutter-width);
    overflow: hidden;
  }

  .gutter-row[data-selected="true"] .line-number {
    color: var(--muted-foreground);
  }

  .gutter-row[data-selected="true"][data-mode="block"] {
    background: ${BLOCK_ROW_BACKGROUND};
  }

  .line-number {
    align-self: flex-start;
    width: 32px;
    color: var(--muted-foreground);
    font-size: var(--scene-document-editor-font-size);
    font-weight: 400;
    line-height: 1.5;
    text-align: end;
    margin-inline-end: 2px;
  }

  .speaker-slot {
    width: 24px;
    min-width: 24px;
    height: 24px;
    border-radius: 999px;
    overflow: hidden;
    margin-inline-end: 2px;
    background: transparent;
    cursor: pointer;
    pointer-events: auto;
    user-select: none;
    -webkit-user-select: none;
  }

  .speaker-slot rvn-file-image {
    display: block;
  }

  .preview-items {
    display: inline-flex;
    flex-wrap: nowrap;
    align-items: flex-start;
    justify-content: flex-end;
    gap: 8px;
    min-width: 0;
    width: max-content;
    max-width: none;
  }

  rvn-lexical-scene-document-editor[data-compact-previews="true"] .preview-items {
    align-items: center;
    gap: 4px;
    min-height: 24px;
  }

  .gutter-right .gutter-row[data-constrained="true"] .preview-items {
    display: flex;
    width: 100%;
    max-width: 100%;
  }

  .preview-item {
    display: inline-flex;
    align-items: flex-start;
    flex-wrap: nowrap;
    flex-shrink: 0;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
    min-height: 24px;
  }

  rvn-lexical-scene-document-editor[data-compact-previews="true"] .preview-item {
    align-items: center;
    gap: 4px;
    min-height: 16px;
  }

  .preview-overflow {
    flex: 0 0 auto;
    color: var(--muted-foreground);
    font-size: 12px;
    line-height: 24px;
    white-space: nowrap;
    text-align: end;
  }

  .preview-item[hidden], .preview-overflow[hidden] {
    display: none;
  }

  .preview-item[data-overlay="true"] {
    position: relative;
  }

  .preview-thumb {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    overflow: hidden;
    background: transparent;
    color: inherit;
  }

  .preview-thumb[data-round="true"] {
    border-radius: 999px;
  }

  .preview-thumb[data-size="bg"],
  .preview-thumb[data-size="visual"] {
    width: 36px;
    height: 24px;
  }

  .preview-thumb[data-size="sprite"] {
    width: 20px;
    height: 24px;
  }

  rvn-lexical-scene-document-editor[data-compact-previews="true"]
    .preview-thumb[data-size="bg"],
  rvn-lexical-scene-document-editor[data-compact-previews="true"]
    .preview-thumb[data-size="visual"] {
    width: 24px;
    height: 16px;
  }

  rvn-lexical-scene-document-editor[data-compact-previews="true"]
    .preview-thumb[data-size="sprite"] {
    width: 14px;
    height: 16px;
  }

  .preview-thumb[data-size="icon"] {
    width: 24px;
    height: 24px;
  }

  rvn-lexical-scene-document-editor[data-compact-previews="true"]
    .preview-thumb[data-size="icon"] {
    width: 16px;
    height: 16px;
  }

  .preview-color-swatch {
    position: relative;
    display: inline-flex;
    width: 28px;
    height: 18px;
    align-self: center;
    flex-shrink: 0;
    overflow: hidden;
    border: 1px solid var(--border);
    background: transparent;
  }

  .preview-image-stack {
    display: flex;
    flex-wrap: nowrap;
    flex-shrink: 0;
    align-items: center;
    gap: 4px;
    min-width: 0;
    max-width: 100%;
  }

  .preview-image-stack rvn-stacked-file-images {
    display: block;
    flex-shrink: 0;
  }

  rvn-lexical-scene-document-editor[data-compact-previews="true"]
    .preview-image-stack {
    gap: 2px;
  }

  .preview-group-delete-overlay {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    color: var(--error);
  }

  .preview-thumb rvn-file-image {
    display: block;
  }

  .preview-placeholder {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
  }

  .preview-delete-overlay {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    color: var(--error);
  }

  .preview-dialogue-item {
    align-items: center;
  }

  .preview-icon-delete-mark {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--foreground);
    pointer-events: none;
  }

  .surface[data-mode="block"] .editor {
    caret-color: transparent;
  }

  .text-bold {
    font-weight: inherit;
  }

  .text-italic {
    font-style: normal;
  }

  .text-underline {
    text-decoration: none;
  }

  .editor [style*="color"] {
    color: inherit !important;
  }

  .editor [style*="--rvn-text-style-id"]:not(.mention-chip) {
    display: inline;
    margin-inline: 0.5px;
    padding-inline: 0.5px;
    color: inherit;
    text-decoration-line: underline;
    text-decoration-color: var(--foreground);
    text-decoration-thickness: 1px;
    text-underline-offset: 4px;
    text-decoration-skip-ink: none;
  }

  .editor [style*="--rvn-furigana-text"]:not(.mention-chip) {
    display: inline;
    margin-inline: 0.5px;
    padding-inline: 0.5px;
    color: inherit;
    text-decoration-line: underline;
    text-decoration-style: dotted;
    text-decoration-color: var(--foreground);
    text-decoration-thickness: 1px;
    text-underline-offset: 4px;
    text-decoration-skip-ink: none;
  }

  .mention-chip {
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
    white-space: nowrap;
    vertical-align: baseline;
    cursor: default;
    user-select: none;
    -webkit-user-select: none;
  }

  .mention-chip[data-rvn-reference-selected="true"] {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--accent-foreground);
  }

  .placeholder {
    position: absolute;
    inset-inline-start: calc(
      var(--left-gutter-width) + var(--editor-inline-padding)
    );
    top: 4px;
    color: var(--muted-foreground);
    pointer-events: none;
    user-select: none;
  }

  .placeholder[hidden] {
    display: none;
  }

  .discarded-input {
    position: absolute;
    opacity: 0;
  }

`;

const createClosedMentionMenuState = () => ({
  isOpen: false,
  query: "",
  items: [],
  highlightedIndex: 0,
  left: 12,
  top: 18,
  nodeKey: "",
  startOffset: 0,
  endOffset: 0,
});

const isShortcutDigit = (key) => {
  return /^[0-9]$/.test(String(key || ""));
};

const isPlainShortcutKey = (event, key) => {
  return (
    String(event?.key || "").toLowerCase() === key &&
    !event?.ctrlKey &&
    !event?.metaKey &&
    !event?.altKey &&
    !event?.shiftKey
  );
};

const isPlainSpaceKey = (event) => {
  return (
    !event?.ctrlKey &&
    !event?.metaKey &&
    !event?.altKey &&
    !event?.isComposing &&
    (event?.key === " " || event?.key === "Spacebar" || event?.code === "Space")
  );
};

const isImeProcessKeyboardEvent = (event) => {
  return event?.keyCode === 229 || event?.which === 229;
};

// Deletions that can arrive while a keyboard is still composing a word, from
// a Backspace/Delete key or Android's deleteSurroundingText.
const COMPOSITION_DELETE_INPUT_TYPES = new Set([
  "deleteContentBackward",
  "deleteContentForward",
  "deleteWordBackward",
  "deleteWordForward",
  "deleteSoftLineBackward",
  "deleteSoftLineForward",
  "deleteHardLineBackward",
  "deleteHardLineForward",
]);

// The formats a browser's formatting controls, such as the iPad keyboard's
// B/I/U buttons, can apply to dialogue.
const TEXT_FORMAT_BY_INPUT_TYPE = new Map([
  ["formatBold", "bold"],
  ["formatItalic", "italic"],
  ["formatUnderline", "underline"],
]);

const getEventTimestamp = (event) => {
  const timestamp = Number(event?.timeStamp);
  // iPadOS 17 software-keyboard events can report 0. Use the page clock
  // so the fallback timestamp can be compared with beforeinput.
  if (timestamp === 0) {
    return performance.now();
  }
  return Number.isFinite(timestamp) ? timestamp : undefined;
};

// Whether an input belongs to the key recorded at pending.timeStamp: it came
// after the key, within TEXT_INPUT_FALLBACK_MAX_AGE_MS.
const isEventWithinKeyInputWindow = (event, pending) => {
  const eventTimestamp = getEventTimestamp(event);
  if (eventTimestamp === undefined || pending.timeStamp === undefined) {
    return true;
  }
  const elapsed = eventTimestamp - pending.timeStamp;
  return elapsed >= 0 && elapsed <= TEXT_INPUT_FALLBACK_MAX_AGE_MS;
};

const getPrintableKeyText = (event) => {
  // WebKit can deliver an IME confirmation key after compositionend, when
  // isComposing is false but keyCode/which still marks it as a process key.
  if (
    event?.ctrlKey ||
    event?.metaKey ||
    event?.isComposing ||
    isImeProcessKeyboardEvent(event) ||
    event?.defaultPrevented
  ) {
    return undefined;
  }

  const key = String(event?.key ?? "");
  return [...key].length === 1 ? key : undefined;
};

const isInvisibleLineBoundarySelectionText = (text = "") => {
  const normalizedText = text
    .replaceAll(EDITOR_CARET_TEXT, "")
    .replaceAll("\r\n", "\n")
    .replaceAll("\r", "\n");
  const lineBreakCount = [...normalizedText].filter((character) => {
    return character === "\n";
  }).length;
  return normalizedText.replaceAll("\n", "") === "" && lineBreakCount <= 1;
};

const getTrailingWordSelectionRange = (text = "") => {
  const visibleText = text.replaceAll(EDITOR_CARET_TEXT, "");
  let end = visibleText.length;
  while (end > 0 && /\s/u.test(visibleText[end - 1])) {
    end -= 1;
  }

  if (end <= 0) {
    return { start: 0, end: 0 };
  }

  if (typeof Intl?.Segmenter === "function") {
    const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });
    let lastWordSegment;
    for (const segment of segmenter.segment(visibleText.slice(0, end))) {
      if (segment.isWordLike) {
        lastWordSegment = segment;
      }
    }

    if (lastWordSegment) {
      return {
        start: lastWordSegment.index,
        end: lastWordSegment.index + lastWordSegment.segment.length,
      };
    }
  }

  let start = end;
  while (start > 0 && !/\s/u.test(visibleText[start - 1])) {
    start -= 1;
  }

  return { start, end };
};

const isBlockModeNativeEditorKey = (event) => {
  if (event?.isComposing || event?.ctrlKey || event?.metaKey || event?.altKey) {
    return false;
  }

  const key = String(event?.key ?? "");
  return (
    Boolean(getPrintableKeyText(event)) ||
    key === "Backspace" ||
    key === "Delete" ||
    key === "Enter" ||
    key === "Tab" ||
    key === "ArrowLeft" ||
    key === "ArrowRight" ||
    key === "ArrowUp" ||
    key === "ArrowDown" ||
    key === "Home" ||
    key === "End" ||
    key === "PageUp" ||
    key === "PageDown"
  );
};

const containsDomNode = (container, node) => {
  if (!container?.contains || !node) {
    return false;
  }

  const nodeConstructor = globalThis.Node;
  if (
    typeof nodeConstructor === "function" &&
    !(node instanceof nodeConstructor)
  ) {
    return false;
  }

  return container.contains(node);
};

const isEditorOrSurfaceEventTarget = ({
  activeElement,
  event,
  editorElement,
  surfaceElement,
}) => {
  const eventPath = event?.composedPath?.() ?? [];
  const target = event?.target;
  return (
    activeElement === editorElement ||
    activeElement === surfaceElement ||
    containsDomNode(editorElement, activeElement) ||
    containsDomNode(surfaceElement, activeElement) ||
    target === editorElement ||
    target === surfaceElement ||
    containsDomNode(editorElement, target) ||
    containsDomNode(surfaceElement, target) ||
    eventPath.includes(editorElement) ||
    eventPath.includes(surfaceElement)
  );
};

const getElementDebugLabel = (element) => {
  if (!element) {
    return "";
  }

  if (element.nodeType === 3) {
    return "#text";
  }

  const elementConstructor = globalThis.Element;
  if (
    typeof elementConstructor !== "function" ||
    !(element instanceof elementConstructor)
  ) {
    return String(element.nodeName || typeof element);
  }

  const tagName = element.tagName?.toLowerCase?.() || "element";
  const id = element.id ? `#${element.id}` : "";
  const contentEditable = element.isContentEditable ? "[contenteditable]" : "";

  return `${tagName}${id}${contentEditable}`;
};

const createNewLineActions = () => {
  return {
    dialogue: {
      content: createEmptyContent(),
    },
  };
};

const toFiniteTimestamp = (value, fallback = 0) => {
  return Number.isFinite(value) ? value : fallback;
};

const haveSameLineOrder = (leftLines = [], rightLines = []) => {
  if (leftLines.length !== rightLines.length) {
    return false;
  }

  for (let index = 0; index < leftLines.length; index += 1) {
    if (leftLines[index]?.id !== rightLines[index]?.id) {
      return false;
    }
  }

  return true;
};

const createLineMeta = (line = {}) => {
  const nextLine = cloneSceneEditorLine(line);

  nextLine.id =
    typeof nextLine?.id === "string" && nextLine.id.length > 0
      ? nextLine.id
      : generateId();
  nextLine.actions = structuredClone(nextLine?.actions || {});
  nextLine.createdAt = toFiniteTimestamp(nextLine?.createdAt, 0);
  nextLine.updatedAt = toFiniteTimestamp(
    nextLine?.updatedAt,
    nextLine.createdAt,
  );

  return nextLine;
};

const createNewLineMeta = (templateMeta = {}) => {
  return {
    id: generateId(),
    sectionId: templateMeta?.sectionId,
    createdAt: toFiniteTimestamp(templateMeta?.createdAt, 0),
    updatedAt: toFiniteTimestamp(
      templateMeta?.updatedAt,
      toFiniteTimestamp(templateMeta?.createdAt, 0),
    ),
    actions: createNewLineActions(),
  };
};

const createShell = () => {
  const template = document.createElement("template");
  template.innerHTML = `
    <style>${STYLES}</style>
    <div class="surface" id="surface" tabindex="0">
      <div class="gutter gutter-left" id="leftGutter"></div>
      <div class="gutter gutter-right" id="rightGutter"></div>
      <div class="placeholder" id="placeholder"></div>
      <div
        id="editor"
        class="editor"
        contenteditable="true"
        draggable="false"
        role="textbox"
        aria-multiline="true"
      ></div>
      <rtgl-dropdown-menu id="mentionMenu"></rtgl-dropdown-menu>
      <rtgl-dropdown-menu id="selectionMenu"></rtgl-dropdown-menu>
    </div>
  `;

  return template.content.cloneNode(true);
};

export const LEXICAL_SCENE_DOCUMENT_EDITOR_TAG_NAME =
  "rvn-lexical-scene-document-editor";

// Removes a variable and leaves the caret in its place.
const $removeReference = (node) => {
  const parentNode = node.getParent();
  const referenceIndex = node.getIndexWithinParent();
  const previousNode = node.getPreviousSibling();
  const nextNode = node.getNextSibling();
  node.remove();

  if ($isTextNode(previousNode) && !$isMentionNode(previousNode)) {
    // The invisible character only held the caret behind the variable. If it
    // stayed behind the text, the next Backspace would delete nothing else.
    if (nextNode?.getTextContent() === EDITOR_CARET_TEXT) {
      nextNode.remove();
    }
    // Lexical joins the text on both sides. A caret between the two would end
    // up after the joined text.
    previousNode.select();
  } else if ($isElementNode(parentNode)) {
    const caretIndex = Math.min(referenceIndex, parentNode.getChildrenSize());
    parentNode.select(caretIndex, caretIndex);
  }
};

// Lexical moves the caret into a variable when the text beside it is deleted.
// Browsers show no caret there, and the next letter lands at the line start or
// is lost. Keeps the caret beside the variable, as when a line is loaded.
const $moveCaretOutOfReference = (node) => {
  const selection = $getSelection();
  if (
    !$isRangeSelection(selection) ||
    !selection.isCollapsed() ||
    selection.anchor.key !== node.getKey()
  ) {
    return;
  }

  const lineNode = node.getParentOrThrow();
  let { offset } = getLexicalOffsetBeforeNode(lineNode, node.getKey());
  if (selection.anchor.offset > 0) {
    offset += getLexicalTextLength(node);
    if (!node.getNextSibling()) {
      node.insertAfter($createTextNode(EDITOR_CARET_TEXT));
    }
  }
  applySelectionToLineNode(lineNode, { start: offset, end: offset });
};

export class LexicalSceneDocumentEditorElement extends HTMLElement {
  constructor() {
    super();

    this.state = {
      lines: [],
      lineDecorations: [],
      textStyles: [],
      selectedLineId: undefined,
      selectionActive: true,
      hasPreviousSectionLine: false,
      hasNextSectionLine: false,
      showLineNumbers: true,
      fontSize: DEFAULT_EDITOR_FONT_SIZE,
      compactPreviews: false,
      mode: "block",
      plainText: "",
      mentionTargets: [],
      activeFormats: {
        bold: false,
        italic: false,
        underline: false,
        accent: false,
      },
      mentionMenu: createClosedMentionMenuState(),
      placeholder: DEFAULT_PLACEHOLDER,
      menuLabels: DEFAULT_MENU_LABELS,
    };

    this.refs = {};
    this.isInitialized = false;
    this.isApplyingExternalLines = false;
    this.isEditorFocused = false;
    this.isComposing = false;
    this.isUneditedComposition = false;
    this.isSelectionComposition = false;
    this.isTextBackspace = false;
    this.isAfterKeyboardDelete = false;
    this.loneCharacterLine = undefined;
    this.isLineEmptiedByKeyboard = false;
    this.lastKeyboardRewrite = undefined;
    this.discardedInput = undefined;
    this.didPatchActiveElement = false;
    this.didPatchDocumentSelection = false;
    this.didPatchWindowSelection = false;
    this.renderFrame = 0;
    this.lineMetaByKey = new Map();
    this.lineKeyById = new Map();
    this.pendingChangeReason = "text";
    this.pendingSelectionSnapshot = undefined;
    this.selectionMenuIsOpen = false;
    this.referenceMenuTarget = undefined;
    this.selectedReferenceNodeKey = undefined;
    this.furiganaDialogIsPending = false;
    this.selectionMenuPosition = { x: "0", y: "0" };
    this.rightGutterWidth = DEFAULT_RIGHT_GUTTER_WIDTH;
    this.leftGutterRowsByLineId = new Map();
    this.rightGutterRowsByLineId = new Map();
    this.pendingNewlineBeforeInput = undefined;
    this.pendingTextInputFallback = undefined;
    this.pendingTextInputFallbackTimerId = undefined;
    this.lastCommittedTextInputFallback = undefined;
    this.pendingFocusTarget = undefined;
    this.pendingHandledBackspaceKeyDown = undefined;
    this.pendingImeKeyDown = undefined;
    this.programmaticFocusRestoreUntil = 0;
    this.lastProgrammaticFocusTarget = undefined;
    this.focusRestoreSequenceId = 0;
    this.isPointerDownInsideEditor = false;
    this.pointerDownInsideEditorTimerId = undefined;
    this.pendingPointerFallbackSelection = undefined;
    this.pendingBlockContextMenuSelectedLineId = undefined;
    this.pendingDefaultContextMenuLineId = undefined;
    this.verticalNavigationSelectionSyncId = 0;
    this.pendingVerticalNavigationSelectionSync = undefined;
    this.mentionMenuFocusRestoreTimerId = undefined;
    this.dismissedMentionTrigger = undefined;
    this.dismissedMentionTriggerScope = undefined;
    this.pendingTypedSlashMentionTrigger = undefined;
    this.pendingHandledPasteBeforeInput = false;

    this.editor = createEditor({
      namespace: "routevn-lexical-scene-document-editor",
      nodes: [MentionNode],
      onError: () => undefined,
      theme: LEXICAL_EDITOR_THEME,
    });

    this.unregister = undefined;
    this.awaitingCharacterShortcut = false;
    this.awaitingDeleteShortcut = false;
    this.deleteShortcutTimerId = undefined;

    this.handleSurfaceKeyDown = this.handleSurfaceKeyDown.bind(this);
    this.handleNativeFocus = this.handleNativeFocus.bind(this);
    this.handleNativeBlur = this.handleNativeBlur.bind(this);
    this.handleDocumentPointerDown = this.handleDocumentPointerDown.bind(this);
    this.handleDocumentSelectionChange =
      this.handleDocumentSelectionChange.bind(this);
    this.handleNativeKeyDown = this.handleNativeKeyDown.bind(this);
    this.handleNativeBeforeInput = this.handleNativeBeforeInput.bind(this);
    this.handleNativeInput = this.handleNativeInput.bind(this);
    this.handleWindowKeyDownCapture =
      this.handleWindowKeyDownCapture.bind(this);
    this.handleNativeCopy = this.handleNativeCopy.bind(this);
    this.handleNativeDragEvent = this.handleNativeDragEvent.bind(this);
    this.handleNativeMouseDown = this.handleNativeMouseDown.bind(this);
    this.handleNativeMouseUp = this.handleNativeMouseUp.bind(this);
    this.handleLeftGutterMouseDown = this.handleLeftGutterMouseDown.bind(this);
    this.handleNativeContextMenu = this.handleNativeContextMenu.bind(this);
    this.handleCompositionStartCapture =
      this.handleCompositionStartCapture.bind(this);
    this.handleCompositionEndCapture =
      this.handleCompositionEndCapture.bind(this);
    this.handleCompositionStart = this.handleCompositionStart.bind(this);
    this.handleCompositionEnd = this.handleCompositionEnd.bind(this);
    this.handleMentionMenuMouseDown =
      this.handleMentionMenuMouseDown.bind(this);
    this.handleMentionMenuItemClick =
      this.handleMentionMenuItemClick.bind(this);
    this.handleMentionMenuClose = this.handleMentionMenuClose.bind(this);
    this.handleMentionMenuKeyDown = this.handleMentionMenuKeyDown.bind(this);
    this.handleSelectionMenuMouseDown =
      this.handleSelectionMenuMouseDown.bind(this);
    this.handleSelectionMenuItemClick =
      this.handleSelectionMenuItemClick.bind(this);
    this.handleSelectionMenuClose = this.handleSelectionMenuClose.bind(this);
  }

  connectedCallback() {
    if (!this.isInitialized) {
      this.append(createShell());
      this.refs = {
        surface: this.querySelector("#surface"),
        editor: this.querySelector("#editor"),
        leftGutter: this.querySelector("#leftGutter"),
        placeholder: this.querySelector("#placeholder"),
        mentionMenu: this.querySelector("#mentionMenu"),
        selectionMenu: this.querySelector("#selectionMenu"),
        rightGutter: this.querySelector("#rightGutter"),
      };
      this.isInitialized = true;
    }

    this.style.display = "block";
    this.style.width = "100%";
    this.refs.surface.tabIndex = 0;
    this.didPatchActiveElement = patchDocumentActiveElement(document);
    this.didPatchDocumentSelection = patchDocumentGetSelection(document);
    this.didPatchWindowSelection = patchWindowGetSelection(window);
    this.refs.editor.spellcheck = false;
    this.refs.editor.contentEditable = "true";
    this.refs.editor.setAttribute("contenteditable", "true");
    this.refs.selectionMenu.items = [];
    this.refs.selectionMenu.open = false;
    this.refs.selectionMenu.place = "bs";
    this.refs.mentionMenu.items = [];
    this.refs.mentionMenu.open = false;
    this.refs.mentionMenu.place = "bs";
    this.refs.mentionMenu.w = "260";
    this.refs.mentionMenu.h = "240";
    this.refs.mentionMenu.render?.();
    this.syncMentionMenuPopover();
    this.editor.setRootElement(this.refs.editor);

    this.unregister = mergeRegister(
      registerRichText(this.editor),
      registerHistory(this.editor, createEmptyHistoryState(), 300),
      this.editor.registerUpdateListener(({ editorState }) => {
        this.syncFromEditorState(editorState);
      }),
      this.editor.registerNodeTransform(MentionNode, $moveCaretOutOfReference),
      this.editor.registerCommand(
        UNDO_COMMAND,
        () => true,
        COMMAND_PRIORITY_CRITICAL,
      ),
      this.editor.registerCommand(
        REDO_COMMAND,
        () => true,
        COMMAND_PRIORITY_CRITICAL,
      ),
      this.editor.registerCommand(
        KEY_ENTER_COMMAND,
        (event) => this.handleLexicalEnterCommand(event),
        COMMAND_PRIORITY_HIGH,
      ),
      this.editor.registerCommand(
        FORMAT_TEXT_COMMAND,
        () => {
          // In WebKit the page selection inside the shadow root reads as a
          // point outside the editor, so Lexical's own selection is missing
          // or stale. Format the range selected on the page instead.
          if (this.refs.editor.contains(window.getSelection()?.anchorNode)) {
            return false;
          }
          const nativeLineRangeSelection =
            this.getNativeLineRangeSelectionContext();
          if (nativeLineRangeSelection) {
            this.applyNativeLineSelection({
              nativeSelection: this.getNativeLineSelectionContext(),
              nativeLineRangeSelection,
            });
          }
          // Rich text formats the selection.
          return false;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      this.editor.registerCommand(
        DELETE_CHARACTER_COMMAND,
        (isBackward) =>
          isBackward
            ? this.deleteBackwardFromFirstLineStart()
            : this.deleteForwardFromEmptyFirstLine(),
        COMMAND_PRIORITY_HIGH,
      ),
      this.editor.registerCommand(
        KEY_ESCAPE_COMMAND,
        (event) => {
          if (!this.state.mentionMenu.isOpen) {
            return false;
          }

          event?.preventDefault?.();
          this.handleMentionMenuClose();
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      this.editor.registerCommand(
        CUT_COMMAND,
        (event) => {
          if (this.state.mode !== "text-editor" || !event?.clipboardData) {
            return false;
          }
          const nativeSelection = this.getNativeLineSelectionContext();
          const nativeLineRangeSelection =
            this.getNativeLineRangeSelectionContext();
          this.applyNativeLineSelection({
            nativeSelection,
            nativeLineRangeSelection,
          });
          const selection = $getSelection();
          if (!$isRangeSelection(selection) || selection.isCollapsed()) {
            return false;
          }
          // Write the resolved selection synchronously while the cut event's
          // clipboard is writable. Only remove text after copying succeeds.
          setLexicalClipboardDataTransfer(
            event.clipboardData,
            $getClipboardDataFromSelection(selection),
          );
          event.preventDefault();
          this.removeSelectedText({
            nativeSelection,
            nativeLineRangeSelection,
          });
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      this.editor.registerCommand(
        PASTE_COMMAND,
        (event) => {
          event?.preventDefault?.();
          event?.stopPropagation?.();
          event?.stopImmediatePropagation?.();
          this.handlePasteEvent(event);
          this.pendingHandledPasteBeforeInput = true;
          requestAnimationFrame(() => {
            this.pendingHandledPasteBeforeInput = false;
          });
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    );

    this.refs.editor.addEventListener("focus", this.handleNativeFocus);
    this.refs.editor.addEventListener("blur", this.handleNativeBlur);
    document.addEventListener(
      "pointerdown",
      this.handleDocumentPointerDown,
      true,
    );
    document.addEventListener(
      "selectionchange",
      this.handleDocumentSelectionChange,
    );
    this.refs.editor.addEventListener("keydown", this.handleNativeKeyDown);
    this.refs.editor.addEventListener("input", this.handleNativeInput, true);
    window.addEventListener("keydown", this.handleWindowKeyDownCapture, true);
    this.refs.editor.addEventListener(
      "mousedown",
      this.handleNativeMouseDown,
      true,
    );
    this.refs.editor.addEventListener("mouseup", this.handleNativeMouseUp);
    this.refs.editor.addEventListener("copy", this.handleNativeCopy);
    this.refs.editor.addEventListener("cut", this.handleNativeCopy);
    this.refs.leftGutter.addEventListener(
      "mousedown",
      this.handleLeftGutterMouseDown,
      true,
    );
    this.refs.editor.addEventListener("dragstart", this.handleNativeDragEvent);
    this.refs.editor.addEventListener("dragenter", this.handleNativeDragEvent);
    this.refs.editor.addEventListener("dragover", this.handleNativeDragEvent);
    this.refs.editor.addEventListener("drop", this.handleNativeDragEvent);
    this.refs.editor.addEventListener(
      "contextmenu",
      this.handleNativeContextMenu,
    );
    this.refs.surface.addEventListener("keydown", this.handleSurfaceKeyDown);
    this.refs.editor.addEventListener(
      "beforeinput",
      this.handleNativeBeforeInput,
      true,
    );
    this.refs.editor.addEventListener(
      "compositionstart",
      this.handleCompositionStartCapture,
      true,
    );
    this.refs.editor.addEventListener(
      "compositionend",
      this.handleCompositionEndCapture,
      true,
    );
    this.refs.editor.addEventListener(
      "compositionstart",
      this.handleCompositionStart,
    );
    this.refs.editor.addEventListener(
      "compositionend",
      this.handleCompositionEnd,
    );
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
    this.refs.selectionMenu.addEventListener(
      "mousedown",
      this.handleSelectionMenuMouseDown,
    );
    this.refs.selectionMenu.addEventListener(
      "item-click",
      this.handleSelectionMenuItemClick,
    );
    this.refs.selectionMenu.addEventListener(
      "close",
      this.handleSelectionMenuClose,
    );

    this.loadLines(this.state.lines, { emitChange: false });
    this.scheduleRender();
  }

  disconnectedCallback() {
    if (this.renderFrame) {
      cancelAnimationFrame(this.renderFrame);
      this.renderFrame = 0;
    }

    this.refs.editor?.removeEventListener("focus", this.handleNativeFocus);
    this.refs.editor?.removeEventListener("blur", this.handleNativeBlur);
    document.removeEventListener(
      "pointerdown",
      this.handleDocumentPointerDown,
      true,
    );
    document.removeEventListener(
      "selectionchange",
      this.handleDocumentSelectionChange,
    );
    this.refs.editor?.removeEventListener("keydown", this.handleNativeKeyDown);
    this.refs.editor?.removeEventListener(
      "input",
      this.handleNativeInput,
      true,
    );
    window.removeEventListener(
      "keydown",
      this.handleWindowKeyDownCapture,
      true,
    );
    this.refs.editor?.removeEventListener(
      "mousedown",
      this.handleNativeMouseDown,
      true,
    );
    this.refs.editor?.removeEventListener("mouseup", this.handleNativeMouseUp);
    this.refs.editor?.removeEventListener("copy", this.handleNativeCopy);
    this.refs.editor?.removeEventListener("cut", this.handleNativeCopy);
    this.refs.leftGutter?.removeEventListener(
      "mousedown",
      this.handleLeftGutterMouseDown,
      true,
    );
    this.refs.editor?.removeEventListener(
      "dragstart",
      this.handleNativeDragEvent,
    );
    this.refs.editor?.removeEventListener(
      "dragenter",
      this.handleNativeDragEvent,
    );
    this.refs.editor?.removeEventListener(
      "dragover",
      this.handleNativeDragEvent,
    );
    this.refs.editor?.removeEventListener("drop", this.handleNativeDragEvent);
    this.refs.editor?.removeEventListener(
      "contextmenu",
      this.handleNativeContextMenu,
    );
    this.refs.surface?.removeEventListener(
      "keydown",
      this.handleSurfaceKeyDown,
    );
    this.refs.editor?.removeEventListener(
      "beforeinput",
      this.handleNativeBeforeInput,
      true,
    );
    this.refs.editor?.removeEventListener(
      "compositionstart",
      this.handleCompositionStartCapture,
      true,
    );
    this.refs.editor?.removeEventListener(
      "compositionend",
      this.handleCompositionEndCapture,
      true,
    );
    this.refs.editor?.removeEventListener(
      "compositionstart",
      this.handleCompositionStart,
    );
    this.refs.editor?.removeEventListener(
      "compositionend",
      this.handleCompositionEnd,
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
    this.refs.selectionMenu?.removeEventListener(
      "mousedown",
      this.handleSelectionMenuMouseDown,
    );
    this.refs.selectionMenu?.removeEventListener(
      "item-click",
      this.handleSelectionMenuItemClick,
    );
    this.refs.selectionMenu?.removeEventListener(
      "close",
      this.handleSelectionMenuClose,
    );

    this.unregister?.();
    this.unregister = undefined;
    this.editor.setRootElement(null);
    this.awaitingCharacterShortcut = false;
    this.clearDeleteShortcutState();
    this.clearPendingTextInputFallback();
    this.clearPendingHandledBackspaceKeyDown();
    this.clearMentionMenuFocusRestore();
    this.lastKeyboardRewrite = undefined;
    this.discardedInput = undefined;
    this.pendingFocusTarget = undefined;
    this.pendingVerticalNavigationSelectionSync = undefined;
    this.verticalNavigationSelectionSyncId += 1;
    this.clearPointerDownInsideEditor();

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

  set lines(value) {
    const nextLines = cloneSceneEditorLines(value);
    if (areSceneEditorLinesEqual(this.state.lines, nextLines)) {
      return;
    }

    if (!this.isConnected || !this.refs.editor) {
      this.state.lines = nextLines;
      return;
    }

    if (
      (this.isEditorFocused || this.isComposing) &&
      haveSameLineOrder(this.state.lines, nextLines)
    ) {
      this.mergeExternalLineMetadata(nextLines);
      return;
    }

    this.loadLines(nextLines, {
      emitChange: false,
      restoreSelection: this.getCurrentSelectionSnapshot(),
    });
  }

  get lines() {
    return cloneSceneEditorLines(this.state.lines);
  }

  set lineDecorations(value) {
    this.state.lineDecorations = Array.isArray(value) ? value : [];
    if (!this.isConnected || !this.refs.editor) {
      return;
    }
    this.scheduleRender();
  }

  get lineDecorations() {
    return this.state.lineDecorations;
  }

  set textStyles(value) {
    this.state.textStyles = Array.isArray(value) ? value : [];
  }

  get textStyles() {
    return this.state.textStyles;
  }

  set mentionTargets(value) {
    const nextMentionTargets = normalizeMentionTargets(value);
    if (areMentionTargetsEqual(this.state.mentionTargets, nextMentionTargets)) {
      return;
    }

    this.state.mentionTargets = nextMentionTargets;
    this.refreshReferenceLabels();
  }

  get mentionTargets() {
    return normalizeMentionTargets(this.state.mentionTargets);
  }

  // Menus read these labels when they open, so new labels apply to the next
  // menu that opens.
  set menuLabels(value) {
    const menuLabels = {};
    for (const [key, defaultLabel] of Object.entries(DEFAULT_MENU_LABELS)) {
      menuLabels[key] = value?.[key] ?? defaultLabel;
    }
    this.state.menuLabels = menuLabels;
  }

  get menuLabels() {
    return this.state.menuLabels;
  }

  getVariableTypeLabel(variableType) {
    if (!variableType) {
      return "";
    }

    return this.state.menuLabels.variableTypes[variableType] ?? variableType;
  }

  set selectedLineId(value) {
    const nextSelectedLineId =
      typeof value === "string" &&
      value.length > 0 &&
      !isSectionEditorSelectedLineIdBindingFallback(value)
        ? value
        : undefined;
    const previousSelectedLineId = this.state.selectedLineId;
    if (previousSelectedLineId !== nextSelectedLineId) {
      this.invalidatePendingFocusRestore();
    }
    this.state.selectedLineId = nextSelectedLineId;

    if (!nextSelectedLineId) {
      this.isEditorFocused = false;
      this.lastProgrammaticFocusTarget = undefined;
      this.pendingFocusTarget = undefined;
      this.programmaticFocusRestoreUntil = 0;
      this.pendingSelectionSnapshot = undefined;
      this.hideSelectionPopover();
      this.closeMentionMenu();
    }

    if (!this.isConnected || !this.refs.editor) {
      return;
    }

    if (!nextSelectedLineId) {
      this.applyModeState("block");
    }

    this.scheduleRender();
  }

  get selectedLineId() {
    return this.state.selectedLineId;
  }

  set selectionActive(value) {
    const nextSelectionActive = value !== false && value !== "false";
    if (this.state.selectionActive === nextSelectionActive) {
      return;
    }

    this.state.selectionActive = nextSelectionActive;
    if (!nextSelectionActive) {
      this.isEditorFocused = false;
      this.lastProgrammaticFocusTarget = undefined;
      this.pendingFocusTarget = undefined;
      this.programmaticFocusRestoreUntil = 0;
      this.pendingSelectionSnapshot = undefined;
      this.invalidatePendingFocusRestore();
      this.applyModeState("block");
      this.clearRenderedSelectionState();
      this.hideSelectionPopover();
      this.closeMentionMenu();
    }

    if (!this.isConnected || !this.refs.editor) {
      return;
    }

    this.scheduleRender();
  }

  get selectionActive() {
    return this.state.selectionActive !== false;
  }

  set hasPreviousSectionLine(value) {
    this.state.hasPreviousSectionLine = value === true || value === "true";
  }

  get hasPreviousSectionLine() {
    return this.state.hasPreviousSectionLine === true;
  }

  set hasNextSectionLine(value) {
    this.state.hasNextSectionLine = value === true || value === "true";
  }

  get hasNextSectionLine() {
    return this.state.hasNextSectionLine === true;
  }

  set showLineNumbers(value) {
    this.state.showLineNumbers = value !== false;
    if (!this.isConnected || !this.refs.editor) {
      return;
    }
    this.scheduleRender();
  }

  get showLineNumbers() {
    return this.state.showLineNumbers;
  }

  set fontSize(value) {
    this.state.fontSize = normalizeEditorFontSize(value);
    if (!this.isConnected || !this.refs.editor) {
      return;
    }
    this.scheduleRender();
  }

  get fontSize() {
    return this.state.fontSize;
  }

  set compactPreviews(value) {
    const compactPreviews = value === true || value === "true";
    if (this.state.compactPreviews === compactPreviews) {
      return;
    }

    this.state.compactPreviews = compactPreviews;
    this.dataset.compactPreviews = String(compactPreviews);
    for (const row of this.rightGutterRowsByLineId.values()) {
      row.removeAttribute("data-signature");
    }
    if (!this.isConnected || !this.refs.editor) {
      return;
    }
    this.scheduleRender();
  }

  get compactPreviews() {
    return this.state.compactPreviews === true;
  }

  setMode(mode) {
    const nextMode = mode === "text-editor" ? "text-editor" : "block";
    this.applyModeState(nextMode);

    if (this.state.mode !== "block") {
      this.awaitingCharacterShortcut = false;
      this.clearDeleteShortcutState();
    }

    this.scheduleRender();
  }

  applyModeState(mode) {
    const nextMode = mode === "text-editor" ? "text-editor" : "block";
    this.state.mode = nextMode;
    this.dataset.mode = nextMode;
    if (this.refs.surface) {
      this.refs.surface.dataset.mode = nextMode;
    }
    if (this.refs.editor) {
      this.refs.editor.dataset.mode = nextMode;
      this.refs.editor.dataset.longPressMenu = String(nextMode === "block");
    }
  }

  focus(options = {}) {
    this.refs.editor?.focus(options);
  }

  getLineElement(lineId) {
    return this.editor.getElementByKey(this.lineKeyById.get(lineId));
  }

  restoreLineSelection(payload = {}) {
    const { lineId, cursorPosition } = payload;
    const lineKey = this.lineKeyById.get(lineId);
    if (!lineKey) {
      return false;
    }

    const lineElement = this.editor.getElementByKey(lineKey);
    if (!lineElement || !this.refs?.editor) {
      return false;
    }

    const targetPosition =
      typeof cursorPosition === "number"
        ? cursorPosition < 0
          ? this.getLineVisibleTextLength(lineElement)
          : cursorPosition
        : this.getLineVisibleTextLength(lineElement);

    const { range, actualPosition } = createCollapsedRangeAtPosition(
      lineElement,
      targetPosition,
    );
    this.editor.update(
      () => {
        const lineNode = $getNodeByKey(lineKey);
        if (!lineNode) {
          return;
        }

        applySelectionToLineNode(lineNode, {
          lineId,
          start: actualPosition,
          end: actualPosition,
        });
      },
      { discrete: true },
    );
    setSelectionFromRange(this.refs.editor, range);
    scrollElementIntoNearestScrollableView(lineElement, {
      behavior: "auto",
      block: "nearest",
    });
    return true;
  }

  focusLine(payload = {}) {
    const { lineId, cursorPosition } = payload;
    const lineKey = this.lineKeyById.get(lineId);
    if (!lineKey) {
      return false;
    }

    this.state.selectedLineId = lineId;
    this.isEditorFocused = true;
    this.applyModeState("text-editor");
    this.awaitingCharacterShortcut = false;
    this.clearDeleteShortcutState();
    this.markProgrammaticFocusRestore({
      lineId,
      cursorPosition,
    });
    this.focus({ preventScroll: true });
    const didRestoreSelection = this.restoreLineSelection(payload);
    if (!didRestoreSelection) {
      return false;
    }

    this.markProgrammaticFocusRestore({
      lineId,
      cursorPosition,
    });
    this.restoreLineSelectionAfterLexicalFocus(payload);
    return true;
  }

  restoreLineSelectionAfterLexicalFocus(payload = {}) {
    const focusRestoreSequenceId = this.advanceFocusRestoreSequence();
    this.markProgrammaticFocusRestore(payload);
    const restoreSelection = () => {
      if (!this.isConnected) {
        return;
      }

      if (this.focusRestoreSequenceId !== focusRestoreSequenceId) {
        return;
      }

      if (
        this.state &&
        (this.state.selectedLineId !== payload.lineId ||
          this.state.mode !== "text-editor" ||
          this.isEditorFocused !== true)
      ) {
        return;
      }

      const nativeSelection = this.getNativeLineSelectionContext();
      if (this.shouldSkipAsyncLineSelectionRestore(payload, nativeSelection)) {
        return;
      }

      this.markProgrammaticFocusRestore(payload);
      if (!this.isEditorActiveElement()) {
        this.focus({ preventScroll: true });
      }
      this.restoreLineSelection(payload);
    };

    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(restoreSelection);
      return;
    }

    queueMicrotask(restoreSelection);
  }

  shouldSkipAsyncLineSelectionRestore(payload = {}, nativeSelection) {
    if (payload.forceRestore === true) {
      return false;
    }

    if (!nativeSelection?.lineId) {
      return false;
    }

    if (nativeSelection.lineId !== payload.lineId) {
      return true;
    }

    if (
      nativeSelection.start !== nativeSelection.end ||
      typeof nativeSelection.start !== "number" ||
      typeof payload.cursorPosition !== "number" ||
      payload.cursorPosition < 0
    ) {
      return false;
    }

    return nativeSelection.start !== payload.cursorPosition;
  }

  focusContainer({ scrollLine = true } = {}) {
    if (this.state.selectionActive === false) {
      return;
    }

    const selectedLineId = this.state.selectedLineId || this.state.lines[0]?.id;
    this.enterBlockMode({
      focusSurface: true,
      lineId: selectedLineId,
      emitSelectionChange: false,
      scrollLine,
    });
  }

  blurEditor({ lineId = this.state.selectedLineId } = {}) {
    this.cancelFocusRecovery();
    this.refs?.editor?.blur?.();
    this.refs?.surface?.blur?.();
    this.blur?.();
    this.isEditorFocused = false;
    this.hideSelectionPopover();
    this.closeMentionMenu({
      dismissCurrentTrigger: this.state.mentionMenu?.isOpen === true,
    });
    this.pendingSelectionSnapshot = undefined;
    this.enterBlockMode({
      focusSurface: false,
      emitSelectionChange: false,
      lineId,
      scrollLine: false,
    });
  }

  scrollLineIntoView({ lineId, behavior = "auto", block = "nearest" } = {}) {
    const lineKey = this.lineKeyById.get(lineId);
    const lineElement = lineKey
      ? this.editor.getElementByKey(lineKey)
      : undefined;
    scrollElementIntoNearestScrollableView(lineElement, {
      behavior,
      block,
    });
  }

  revealCurrentSelection({ behavior = "auto", direction } = {}) {
    const range = getSelectionRange(this.refs?.editor);
    const nativeSelection = this.getNativeLineSelectionContext(range);
    const lineKey = nativeSelection?.lineId
      ? this.lineKeyById.get(nativeSelection.lineId)
      : undefined;
    const lineElement = lineKey
      ? this.editor.getElementByKey(lineKey)
      : undefined;
    const rangeRect = range?.getBoundingClientRect?.();
    const lineRect = lineElement?.getBoundingClientRect?.();
    const targetRect = isUsableClientRect(rangeRect) ? rangeRect : lineRect;
    const anchorElement = lineElement ?? this.refs?.editor;
    const lineHeight = Math.max(0, Number(lineRect?.height) || 0);
    return this.revealSelectionRect({
      rect: targetRect,
      anchorElement,
      lineHeight,
      behavior,
      direction,
    });
  }

  syncSelectionFromCaretRect({ rect } = {}) {
    if (
      this.state.selectionActive === false ||
      this.state.mode !== "text-editor" ||
      !isUsableClientRect(rect)
    ) {
      return undefined;
    }

    const caretY = (rect.top + rect.bottom) / 2;
    for (const line of this.state.lines) {
      const lineKey = this.lineKeyById.get(line.id);
      const lineElement = this.editor.getElementByKey(lineKey);
      const lineRect = lineElement?.getBoundingClientRect();
      if (!lineRect || caretY < lineRect.top || caretY > lineRect.bottom) {
        continue;
      }

      if (line.id !== this.state.selectedLineId) {
        this.state.selectedLineId = line.id;
        this.scheduleRender();
        this.dispatchSelectedLineChanged(line.id, {
          mode: "text-editor",
          isCollapsed: true,
        });
      }

      // Keep coordinates relative to the line so scrolling cannot look like
      // native arrow movement. Reading this context never moves the caret.
      return {
        lineId: line.id,
        x: rect.left - lineRect.left,
        y: rect.top - lineRect.top,
      };
    }
    return undefined;
  }

  revealSelectionRect({
    rect,
    anchorElement = this.refs?.editor,
    lineHeight = rect?.height ?? 0,
    behavior = "auto",
    direction,
  } = {}) {
    const paddingTop =
      direction === "up" ? 12 + Math.round(lineHeight * 1.5) : 12;
    const obscuredBottomInset = getViewportObscuredBottomInset();
    const keyboardToolbarInset =
      obscuredBottomInset > 0 ? MOBILE_KEYBOARD_TOOLBAR_HEIGHT_PX : 0;
    const paddingBottom =
      direction === "down"
        ? Math.max(
            112,
            obscuredBottomInset +
              keyboardToolbarInset +
              12 +
              Math.round(lineHeight * 0.5),
          )
        : 112;

    return scrollRectIntoNearestScrollableView(anchorElement, rect, {
      behavior,
      block: "nearest",
      paddingTop,
      paddingBottom,
    });
  }

  hardRefresh() {
    this.loadLines(this.state.lines, {
      emitChange: false,
      restoreSelection: this.getCurrentSelectionSnapshot(),
    });
  }

  // Shows `lines` as given, also while the editor is focused, where setting
  // `lines` keeps the editor's own text. Used for undo and redo, so it reports
  // no change and drops pending focus restores from earlier edits. With
  // `lineId`, selects that line, and when focused for typing, puts the caret
  // at `cursorPosition` (the end when undefined).
  replaceLines(lines, { lineId, cursorPosition } = {}) {
    const nextLines = cloneSceneEditorLines(lines);
    if (!this.isConnected || !this.refs.editor) {
      this.state.lines = nextLines;
      return;
    }

    this.cancelFocusRecovery();
    this.hideSelectionPopover();
    this.closeMentionMenu();
    const isTyping =
      this.isEditorFocused === true && this.state.mode === "text-editor";
    this.loadLines(nextLines, {
      emitChange: false,
      restoreSelection: lineId
        ? { lineId, start: 0, end: 0 }
        : this.getCurrentSelectionSnapshot(),
    });
    // The load has applied, so the next keystroke is the user's and must be
    // reported, not kept quiet until the next frame.
    this.isApplyingExternalLines = false;
    if (!lineId) {
      return;
    }

    this.state.selectedLineId = lineId;
    if (isTyping) {
      this.restoreLineSelection({ lineId, cursorPosition });
      return;
    }
    this.scrollLineIntoView({ lineId });
    this.scheduleRender();
  }

  applyTextFormat(format) {
    if (format === "bold" || format === "italic" || format === "underline") {
      this.editor.update(
        () => {
          const selection = $getSelection();
          if (!$isRangeSelection(selection)) {
            return;
          }

          selection.formatText(format);
        },
        { discrete: true },
      );
      this.focus({ preventScroll: true });
      return;
    }

    if (format === "accent") {
      this.editor.update(
        () => {
          const selection = $getSelection();
          if (!$isRangeSelection(selection)) {
            return;
          }

          const currentColor = $getSelectionStyleValueForProperty(
            selection,
            "color",
            "",
          );

          $patchStyleText(selection, {
            color: currentColor === ACCENT_FILL ? null : ACCENT_FILL,
          });
        },
        { discrete: true },
      );
      this.focus({ preventScroll: true });
    }
  }

  enterBlockMode({
    focusSurface = true,
    lineId = this.state.selectedLineId || this.state.lines[0]?.id,
    emitSelectionChange = false,
    scrollLine = true,
  } = {}) {
    this.invalidatePendingFocusRestore();
    this.clearPendingTextInputFallback();
    this.lastProgrammaticFocusTarget = undefined;
    this.programmaticFocusRestoreUntil = 0;
    this.clearSelectedReferenceNodeKey();

    if (lineId) {
      this.state.selectedLineId = lineId;
      if (scrollLine) {
        this.scrollLineIntoView({ lineId, behavior: "instant" });
      }
    }

    this.setMode("block");

    if (emitSelectionChange && lineId) {
      this.dispatchSelectedLineChanged(lineId, {
        cursorPosition: undefined,
        isCollapsed: false,
        mode: "block",
      });
    }

    if (focusSurface) {
      requestAnimationFrame(() => {
        if (
          !this.isConnected ||
          this.state.selectionActive === false ||
          this.state.mode !== "block"
        ) {
          return;
        }

        this.applyModeState("block");
        this.isEditorFocused = false;
        this.refs.editor?.blur?.();
        this.refs.surface?.focus?.({ preventScroll: true });
      });
    }
  }

  enterTextMode({ lineId, cursorPosition } = {}) {
    if (!lineId) {
      return;
    }

    const target = {
      lineId,
      cursorPosition,
    };
    this.state.selectedLineId = lineId;
    this.isEditorFocused = true;
    this.applyModeState("text-editor");
    this.awaitingCharacterShortcut = false;
    this.clearDeleteShortcutState();
    this.markProgrammaticFocusRestore(target);
    this.focus({ preventScroll: true });

    this.restoreLineSelection(target);
    this.restoreLineSelectionAfterLexicalFocus(target);
    const focusRestoreSequenceId = this.focusRestoreSequenceId;

    requestAnimationFrame(() => {
      if (
        !this.isConnected ||
        this.focusRestoreSequenceId !== focusRestoreSequenceId ||
        this.state.mode !== "text-editor" ||
        this.state.selectedLineId !== lineId
      ) {
        return;
      }

      this.restoreTextEditorFocusState();
      this.markProgrammaticFocusRestore(target);
      if (!this.isEditorActiveElement()) {
        this.focus({ preventScroll: true });
      }
      this.restoreLineSelection(target);
      this.scheduleRender();
      this.dispatchSelectedLineChanged(lineId, {
        cursorPosition: cursorPosition >= 0 ? cursorPosition : undefined,
        isCollapsed: true,
        mode: "text-editor",
      });
    });

    this.scheduleRender();
  }

  moveBlockSelection(delta = 0) {
    const lines = this.state.lines;
    if (lines.length === 0) {
      return;
    }

    const currentIndex = Math.max(
      0,
      lines.findIndex((line) => line.id === this.state.selectedLineId),
    );
    const nextIndex = Math.min(
      lines.length - 1,
      Math.max(0, currentIndex + delta),
    );
    const nextLineId = lines[nextIndex]?.id;
    const navigationDirection =
      delta > 0 ? "down" : delta < 0 ? "up" : undefined;
    const isBoundaryNavigation = delta !== 0 && nextIndex === currentIndex;

    if (!nextLineId) {
      return;
    }

    const selectionDetail = {
      cursorPosition: undefined,
      isCollapsed: false,
      mode: "block",
    };
    if (navigationDirection) {
      selectionDetail.navigationDirection = navigationDirection;
    }
    if (isBoundaryNavigation) {
      selectionDetail.isBoundaryNavigation = true;
    }

    this.state.selectedLineId = nextLineId;
    this.scheduleRender();
    this.scrollLineIntoView({ lineId: nextLineId, behavior: "instant" });
    this.dispatchSelectedLineChanged(nextLineId, selectionDetail);
  }

  dispatchShortcutEvent(eventName, detail = {}) {
    this.dispatchEvent(
      new CustomEvent(eventName, {
        detail,
        bubbles: true,
      }),
    );
  }

  clearDeleteShortcutState() {
    this.awaitingDeleteShortcut = false;

    if (this.deleteShortcutTimerId !== undefined) {
      clearTimeout(this.deleteShortcutTimerId);
      this.deleteShortcutTimerId = undefined;
    }
  }

  armDeleteShortcutState() {
    this.clearDeleteShortcutState();
    this.awaitingDeleteShortcut = true;
    this.deleteShortcutTimerId = setTimeout(() => {
      this.clearDeleteShortcutState();
    }, DELETE_SHORTCUT_TIMEOUT_MS);
  }

  canDispatchDomEvents() {
    try {
      return (
        this.isConnected === true && typeof this.dispatchEvent === "function"
      );
    } catch {
      return false;
    }
  }

  getNativeSelectionDebug() {
    const range = getSelectionRange(this.refs?.editor);
    if (!range) {
      return {
        hasRange: false,
      };
    }

    const lineElement = this.getLineElementFromRangePoint(
      range.startContainer,
      range.startOffset,
    );
    const lineOffset = this.getLineOffsetFromRange(lineElement, range);

    return {
      hasRange: true,
      collapsed: range.collapsed,
      startContainer: getElementDebugLabel(range.startContainer),
      startOffset: range.startOffset,
      endContainer: getElementDebugLabel(range.endContainer),
      endOffset: range.endOffset,
      lineId: this.getLineIdFromLineElement(lineElement),
      lineOffset,
      text: range.toString(),
    };
  }

  getLexicalSelectionDebug(selection) {
    if (!selection) {
      return {
        hasSelection: false,
      };
    }

    if (!$isRangeSelection(selection)) {
      return {
        hasSelection: true,
        isRangeSelection: false,
      };
    }

    const anchorNode = selection.anchor.getNode();
    const focusNode = selection.focus.getNode();
    const lineNode = this.getLineNodeFromSelection(selection);
    const lineMeta = this.lineMetaByKey.get(lineNode?.getKey());

    return {
      hasSelection: true,
      isRangeSelection: true,
      isCollapsed: selection.isCollapsed(),
      anchorKey: selection.anchor.key,
      anchorOffset: selection.anchor.offset,
      anchorType: selection.anchor.type,
      anchorNodeType: anchorNode?.getType?.(),
      anchorText: $isTextNode(anchorNode)
        ? anchorNode.getTextContent()
        : undefined,
      focusKey: selection.focus.key,
      focusOffset: selection.focus.offset,
      focusType: selection.focus.type,
      focusNodeType: focusNode?.getType?.(),
      lineKey: lineNode?.getKey?.(),
      lineId: lineMeta?.id,
      lineText: lineNode?.getTextContent?.(),
      lineSelection: lineNode
        ? getSelectionOffsets(lineNode, selection)
        : undefined,
    };
  }

  markPointerDownInsideEditor() {
    this.clearPointerDownInsideEditor();
    this.isPointerDownInsideEditor = true;
    this.pointerDownInsideEditorTimerId = setTimeout(() => {
      this.clearPointerDownInsideEditor();
    }, 1000);
  }

  clearPointerDownInsideEditor() {
    this.isPointerDownInsideEditor = false;
    this.pendingPointerFallbackSelection = undefined;

    if (this.pointerDownInsideEditorTimerId !== undefined) {
      clearTimeout(this.pointerDownInsideEditorTimerId);
      this.pointerDownInsideEditorTimerId = undefined;
    }
  }

  handleBlockModeCharacterShortcut(event, lineId) {
    if (this.awaitingCharacterShortcut) {
      this.awaitingCharacterShortcut = false;
      event.preventDefault();
      event.stopPropagation();

      if (!isShortcutDigit(event.key) || !lineId) {
        return true;
      }

      this.dispatchShortcutEvent("dialogue-character-shortcut", {
        lineId,
        shortcut: event.key,
      });
      return true;
    }

    if (!isPlainShortcutKey(event, "c")) {
      return false;
    }

    this.awaitingCharacterShortcut = true;
    event.preventDefault();
    event.stopPropagation();
    return true;
  }

  handleBlockModeDeleteShortcut(event, lineId) {
    const isDeleteShortcutKey = isPlainShortcutKey(event, "d");

    if (this.awaitingDeleteShortcut) {
      this.clearDeleteShortcutState();

      if (!isDeleteShortcutKey) {
        return false;
      }

      event.preventDefault();
      event.stopPropagation();

      if (!lineId) {
        return true;
      }

      this.dispatchShortcutEvent("delete-line-shortcut", {
        lineId,
      });
      return true;
    }

    if (!isDeleteShortcutKey) {
      return false;
    }

    this.armDeleteShortcutState();
    event.preventDefault();
    event.stopPropagation();
    return true;
  }

  handleNativeFocus() {
    this.isEditorFocused = true;
    // The keyboard reads the text again, with its invisible characters.
    this.isAfterKeyboardDelete = false;

    if (this.state.mode === "block" && !this.isPointerDownInsideEditor) {
      this.applyModeState("block");
      return;
    }

    this.restoreTextEditorFocusState();
  }

  handleNativeBlur(event) {
    const relatedTarget = event?.relatedTarget;
    if (
      relatedTarget &&
      relatedTarget !== document.body &&
      relatedTarget !== document.documentElement &&
      !this.refs.editor.contains(relatedTarget)
    ) {
      this.cancelFocusRecovery();
    }

    if (this.isEditorActiveElement()) {
      this.restoreEditorFocusState();
      this.restoreLastProgrammaticFocusTarget();
      return;
    }

    if (this.shouldRestoreProgrammaticBodyBlur(event)) {
      this.restoreTextEditorFocusState();
      this.restoreLastProgrammaticFocusTarget();
      return;
    }

    if (this.isPointerDownInsideEditor) {
      setTimeout(() => {
        this.clearPointerDownInsideEditor();
        if (!this.isConnected) {
          return;
        }

        this.isEditorFocused = true;
        this.setMode("text-editor");
        this.focus({ preventScroll: true });

        const range = getSelectionRange(this.refs.editor);
        const lineId = this.getLineIdFromRange(range);
        if (lineId) {
          this.state.selectedLineId = lineId;
          this.scheduleRender();
        }
      }, 0);
      return;
    }

    if (this.selectionMenuIsOpen || this.furiganaDialogIsPending) {
      return;
    }

    if (this.state.mentionMenu?.isOpen) {
      const relatedTarget = event?.relatedTarget;
      if (this.isMentionMenuFocusTarget(relatedTarget)) {
        this.refs.mentionMenu.open = true;
        this.syncMentionMenuPopover();
        return;
      }
    }

    if (this.state.mentionMenu?.isOpen && this.hasActiveMentionTrigger()) {
      setTimeout(() => {
        if (!this.isConnected || !this.state.mentionMenu.isOpen) {
          return;
        }

        if (this.refs.editor?.contains(document.activeElement)) {
          return;
        }

        if (this.isMentionMenuFocusTarget(document.activeElement)) {
          this.syncMentionMenuPopover();
          return;
        }

        this.commitNativeBlur(event);
      }, 0);
      return;
    }

    this.commitNativeBlur(event);
  }

  commitNativeBlur(event) {
    if (this.isEditorActiveElement()) {
      this.restoreEditorFocusState();
      this.restoreLastProgrammaticFocusTarget();
      return;
    }

    if (this.shouldRestoreProgrammaticBodyBlur(event)) {
      this.restoreTextEditorFocusState();
      this.restoreLastProgrammaticFocusTarget();
      return;
    }

    this.cancelFocusRecovery();
    this.isEditorFocused = false;
    this.hideSelectionPopover();
    this.closeMentionMenu({
      dismissCurrentTrigger: this.state.mentionMenu?.isOpen === true,
    });
    this.pendingSelectionSnapshot = undefined;
    this.enterBlockMode({
      focusSurface: false,
      emitSelectionChange: false,
      lineId: this.state.selectedLineId,
      // Blur can fire while section editors mount. Sync block state without
      // scrolling, so scene entry stays pinned to the target section start.
      scrollLine: false,
    });
    this.dispatchEvent(
      new CustomEvent("editor-blur", {
        detail: {},
        bubbles: true,
      }),
    );
  }

  getActiveElement() {
    const root = this.refs?.editor?.getRootNode?.();
    return (
      root?.activeElement ||
      (typeof document === "undefined" ? undefined : document.activeElement)
    );
  }

  isEditorActiveElement() {
    const editorElement = this.refs?.editor;
    const activeElement = this.getActiveElement();
    return (
      activeElement === editorElement || editorElement?.contains(activeElement)
    );
  }

  isBodyActiveElement() {
    const activeElement = this.getActiveElement();
    return (
      activeElement === document.body ||
      activeElement === document.documentElement
    );
  }

  shouldRestoreProgrammaticBodyBlur(event) {
    return (
      this.state.mode === "text-editor" &&
      this.lastProgrammaticFocusTarget?.lineId &&
      this.isWithinProgrammaticFocusRestoreWindow() &&
      (!event?.relatedTarget ||
        event.relatedTarget === document.body ||
        event.relatedTarget === document.documentElement) &&
      this.isBodyActiveElement()
    );
  }

  // A keyboard that deleted the last text of a line, or behind a variable, does
  // not know the invisible character that the editor put there. Notes that when
  // the next text starts.
  noteKeyboardInput(event, inputType, imeKeyDown) {
    if (!isAndroidKeyboard()) {
      return;
    }

    // The keyboard reads the new line again, with its invisible character.
    if (inputType === "insertParagraph" || inputType === "insertLineBreak") {
      this.isAfterKeyboardDelete = false;
      this.isLineEmptiedByKeyboard = false;
      return;
    }

    // A keyboard also deletes a word by replacing it with nothing.
    const isDelete =
      COMPOSITION_DELETE_INPUT_TYPES.has(inputType) ||
      (inputType === "insertCompositionText" && !event.data);
    if (isDelete || this.isAfterKeyboardDelete) {
      const textNode = getSelectionRange(this.refs.editor)?.startContainer;
      this.isLineEmptiedByKeyboard =
        !isDelete &&
        textNode?.nodeType === Node.TEXT_NODE &&
        textNode.data === EDITOR_CARET_TEXT &&
        (this.loneCharacterLine !== undefined ||
          !hasNodeBeforeInLine(textNode));
    }
    if (isDelete) {
      // The browser selects a letter before it sends the keyboard's delete
      // input. Only the key before that input still shows the caret.
      this.loneCharacterLine = imeKeyDown
        ? imeKeyDown.loneCharacterLine
        : this.getLoneCharacterLine();
    }
    this.isAfterKeyboardDelete =
      isDelete &&
      (this.loneCharacterLine !== undefined || !this.hasNativeSelectedText());
  }

  // Android reports the caret only when its position changes. When a keyboard
  // deletes the only character of a text node, an invisible one takes its place,
  // and the keyboard is not told. Returns the line if the caret is at such a
  // character.
  getLoneCharacterLine() {
    const range = getSelectionRange(this.refs.editor);
    return range?.collapsed && range.startContainer.length === 1
      ? this.getLineElementFromRangePoint(range.startContainer)
      : undefined;
  }

  // The keyboard is told when the caret goes to another place. It then also
  // counts the invisible characters there.
  handleDocumentSelectionChange() {
    if (!this.isAfterKeyboardDelete) {
      return;
    }

    const textNode = getSelectionRange(this.refs.editor)?.startContainer;
    if (
      textNode?.nodeType === Node.TEXT_NODE &&
      (textNode.data !== EDITOR_CARET_TEXT ||
        this.loneCharacterLine?.contains(textNode) === false)
    ) {
      this.isAfterKeyboardDelete = false;
    }
  }

  // After deleting a selection, the keyboard reads the text again. It then also
  // counts the invisible character.
  hasNativeSelectedText() {
    return getSelectionRange(this.refs.editor)?.collapsed === false;
  }

  // Lexical has filled the clipboard by now, including invisible characters
  // that the editor keeps in the text for Android keyboards.
  handleNativeCopy({ clipboardData }) {
    if (!isAndroidKeyboard()) {
      return;
    }

    for (const type of clipboardData?.types ?? []) {
      const text = clipboardData.getData(type);
      if (text.includes(EDITOR_CARET_TEXT)) {
        clipboardData.setData(type, text.replaceAll(EDITOR_CARET_TEXT, ""));
      }
    }
  }

  handleDocumentPointerDown(event) {
    this.isAfterKeyboardDelete = false;
    this.isLineEmptiedByKeyboard = false;
    if (event.button !== 0) {
      return;
    }

    // A new gesture owns the caret, including inside this editor. On iOS,
    // pointerdown precedes compatibility mousedown and native selection can
    // be hidden by shadow roots, so cancel recovery before either can race it.
    this.cancelFocusRecovery();
  }

  cancelFocusRecovery() {
    this.lastProgrammaticFocusTarget = undefined;
    this.programmaticFocusRestoreUntil = 0;
    this.clearPointerDownInsideEditor();
    this.invalidatePendingFocusRestore();
  }

  restoreEditorFocusState() {
    this.isEditorFocused = true;
    this.applyModeState(this.state.mode);
  }

  restoreTextEditorFocusState() {
    this.isEditorFocused = true;
    this.applyModeState("text-editor");
  }

  getNow() {
    return typeof globalThis.performance?.now === "function"
      ? globalThis.performance.now()
      : Date.now();
  }

  markProgrammaticFocusRestore(focusTarget = {}) {
    this.lastProgrammaticFocusTarget = focusTarget?.lineId
      ? {
          lineId: focusTarget.lineId,
          cursorPosition: focusTarget.cursorPosition,
        }
      : undefined;
    this.programmaticFocusRestoreUntil =
      this.getNow() + PROGRAMMATIC_FOCUS_BLUR_SUPPRESS_MS;
  }

  isWithinProgrammaticFocusRestoreWindow() {
    return this.getNow() <= this.programmaticFocusRestoreUntil;
  }

  advanceFocusRestoreSequence() {
    this.focusRestoreSequenceId = (this.focusRestoreSequenceId ?? 0) + 1;
    return this.focusRestoreSequenceId;
  }

  invalidatePendingFocusRestore() {
    return this.advanceFocusRestoreSequence();
  }

  restoreLastProgrammaticFocusTarget() {
    const focusTarget = this.lastProgrammaticFocusTarget;
    const focusRestoreSequenceId = this.focusRestoreSequenceId;
    if (!focusTarget?.lineId || typeof requestAnimationFrame !== "function") {
      return;
    }

    requestAnimationFrame(() => {
      if (!this.isConnected) {
        return;
      }

      if (
        this.lastProgrammaticFocusTarget !== focusTarget ||
        this.focusRestoreSequenceId !== focusRestoreSequenceId
      ) {
        return;
      }

      if (!this.hasLine(focusTarget.lineId)) {
        this.lastProgrammaticFocusTarget = undefined;
        this.programmaticFocusRestoreUntil = 0;
        return;
      }

      this.focusLine(focusTarget);
    });
  }

  suppressBlockModeNativeEditorKey(event) {
    if (!isBlockModeNativeEditorKey(event)) {
      return false;
    }

    event.preventDefault?.();
    event.stopPropagation?.();
    event.stopImmediatePropagation?.();
    return true;
  }

  handleLexicalEnterCommand(event) {
    if (event?.isComposing || this.isComposing) {
      return false;
    }

    // macOS WebKit can queue the Enter keydown that confirms an IME choice
    // until after compositionend. Its composition flags are false by then,
    // but keyCode/which 229 still identifies it as an IME process event.
    if (isImeProcessKeyboardEvent(event)) {
      event?.preventDefault?.();
      event?.stopPropagation?.();
      return true;
    }

    // The newline beforeinput splits the line. Consume the command so
    // lower-priority handlers cannot cancel it.
    if (isIOSKeyboard()) {
      return true;
    }

    // Touch Return always creates a scene line. In particular, iOS automatic
    // capitalization can mark a software Return as shifted.
    const isSoftLineBreak = event?.shiftKey && !isTouchInputMode();
    const pendingNewline = {
      inputType: isSoftLineBreak ? "insertLineBreak" : "insertParagraph",
      handled: false,
    };
    this.pendingNewlineBeforeInput = pendingNewline;
    requestAnimationFrame(() => {
      if (this.pendingNewlineBeforeInput === pendingNewline) {
        this.pendingNewlineBeforeInput = undefined;
      }
    });

    // A keyboard may supply the first usable caret in beforeinput. Do not
    // cancel that native edit or mark it handled before we can locate it.
    if (
      !this.getLineSelectionContext({ preferNative: true }) &&
      !this.getNativeLineRangeSelectionContext()?.isMultiLine
    ) {
      // Consume the command so lower-priority handlers cannot cancel the
      // browser's beforeinput fallback either.
      return true;
    }

    event?.preventDefault?.();
    event?.stopPropagation?.();
    pendingNewline.handled = true;
    if (isSoftLineBreak) {
      this.insertSoftLineBreak();
    } else {
      this.splitCurrentLine();
    }
    return true;
  }

  handleTextModeWindowBackspace(event) {
    if (
      event.key !== "Backspace" ||
      this.state.mode !== "text-editor" ||
      this.isComposing ||
      event?.isComposing ||
      isImeProcessKeyboardEvent(event) ||
      event?.defaultPrevented ||
      event?.ctrlKey ||
      event?.metaKey ||
      event?.altKey
    ) {
      return false;
    }

    const isTextModeTarget = isEditorOrSurfaceEventTarget({
      activeElement: this.getActiveElement(),
      event,
      editorElement: this.refs.editor,
      surfaceElement: this.refs.surface,
    });
    if (!isTextModeTarget) {
      return false;
    }

    const nativeSelection = this.getNativeLineSelectionContext();
    if (!nativeSelection?.lineId) {
      return false;
    }

    if (nativeSelection.start === 0 && nativeSelection.end === 0) {
      // Empty lines contain an invisible caret anchor. Lexical's default
      // Backspace deletes that anchor first, making the first press look lost.
      // Merge at the logical line start before its character deletion runs.
      const context =
        this.getLineSelectionContextFromLineSelection(nativeSelection);
      this.invalidatePendingFocusRestore();
      if (!this.mergeCurrentLineBackward({ context, nativeSelection })) {
        return false;
      }
    } else if (
      (isAndroidKeyboard() && !this.isTextBackspace) ||
      (isChromiumEngine() && this.selectedReferenceNodeKey)
    ) {
      // Behind a variable, Lexical's Backspace also deletes only the invisible
      // character, or deletes the soft line break before the variable with it.
      this.hideSelectionPopover();
      this.invalidatePendingFocusRestore();
      if (!this.handleBackspaceDelete({ nativeSelection })) {
        return false;
      }
    } else {
      return false;
    }

    this.clearPendingTextInputFallback();
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation?.();
    this.markHandledBackspaceKeyDown(event);
    return true;
  }

  handleNativeKeyDown(event) {
    this.hideSelectionPopover();
    const key = String(event.key ?? "").toLowerCase();

    if (
      (event.ctrlKey || event.metaKey) &&
      !event.altKey &&
      !event.isComposing &&
      (key === "z" || key === "y")
    ) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
      return;
    }

    if (this.state?.mode === "block") {
      const didHandleBlockKey = this.handleSurfaceKeyDown(event);
      if (!didHandleBlockKey) {
        this.suppressBlockModeNativeEditorKey(event);
      }
      return;
    }

    // A delete that follows belongs to this key, not to an earlier Backspace
    // that was handled from its keydown.
    this.clearPendingHandledBackspaceKeyDown();

    if (isArrowKeyEvent(event) || event.key === "Home" || event.key === "End") {
      this.invalidatePendingFocusRestore();
    }

    if (this.handleImmediateTextModeVerticalBoundaryNavigation(event)) {
      return;
    }

    this.scheduleNativeSelectionLineSyncAfterVerticalNavigation(event);
    if (this.state?.mentionMenu?.isOpen && isArrowKeyEvent(event)) {
      this.closeMentionMenu({ dismissCurrentTrigger: true });
    }
    this.updatePendingTextInputFallback(event);
    this.updatePendingImeKeyDown(event);

    if (this.handleReferenceArrowNavigation(event)) {
      return;
    }

    // Up and Down leave an empty line from either side of its invisible
    // character. Placing the caret would make them lose their column.
    if (
      (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
      (!event.shiftKey || isAndroidKeyboard()) &&
      !event.isComposing &&
      !this.isComposing
    ) {
      // Left moves toward the end in right-to-left lines.
      const startKey = this.isRightToLeft() ? "ArrowRight" : "ArrowLeft";
      this.prepareEmptyLineCaretMove(
        event.key === startKey ? "backward" : "forward",
        { isSelecting: event.shiftKey },
      );
    }

    if (
      event.key !== "ArrowLeft" &&
      event.key !== "ArrowRight" &&
      event.key !== "Backspace"
    ) {
      this.clearSelectedReferenceNodeKey();
    }

    if (event.key === "Escape" && !event.isComposing) {
      if (this.state.mentionMenu.isOpen) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      this.enterBlockMode({
        focusSurface: true,
        lineId: this.state.selectedLineId || this.getSelectedLineIdSnapshot(),
        emitSelectionChange: true,
      });
      return;
    }

    if (
      event.key === "Backspace" &&
      !event.isComposing &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      this.invalidatePendingFocusRestore();

      if (
        isIOSKeyboard() &&
        !event.defaultPrevented &&
        this.isTextNodeDeletion(event, "deleteContentBackward")
      ) {
        // Keep Lexical from cancelling the delete beforeinput.
        event.stopImmediatePropagation?.();
        return;
      }

      const nativeSelection = this.getNativeLineSelectionContext();
      const nativeLineRangeSelection = nativeSelection?.lineId
        ? undefined
        : this.getNativeLineRangeSelectionContext();
      if (!nativeSelection?.lineId && !nativeLineRangeSelection?.isMultiLine) {
        return;
      }

      if (event.defaultPrevented) {
        // Lexical has deleted the selection or a letter by now. The variable
        // that is now before the caret stays.
        if (this.isTextBackspace && !this.selectedReferenceNodeKey) {
          return;
        }

        const didHandleDefaultPreventedReference =
          nativeSelection?.lineId || this.selectedReferenceNodeKey
            ? this.handleBackspaceReferenceDelete({
                lineId: nativeSelection?.lineId,
                start: nativeSelection?.start,
                end: nativeSelection?.end,
              })
            : false;
        if (didHandleDefaultPreventedReference) {
          event.stopPropagation();
          event.stopImmediatePropagation?.();
          this.markHandledBackspaceKeyDown(event);
        }
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
      const didHandle = this.handleBackspaceDelete({
        nativeSelection,
        nativeLineRangeSelection,
      });
      if (didHandle) {
        this.markHandledBackspaceKeyDown(event);
      }
    }
  }

  handleNativeInput(event) {
    this.clearPendingTextInputFallback();
    // The browser reports each row of a discarded text.
    if (this.discardedInput && event.inputType === "insertCompositionText") {
      event.stopImmediatePropagation();
      this.removeDiscardedInput();
    }
  }

  getTextModeVerticalNavigationDirection(event) {
    return event.key === "ArrowUp"
      ? "up"
      : event.key === "ArrowDown"
        ? "down"
        : undefined;
  }

  hasAdjacentSectionLineForVerticalNavigation(direction) {
    return direction === "up"
      ? this.state.hasPreviousSectionLine === true
      : this.state.hasNextSectionLine === true;
  }

  handleImmediateTextModeVerticalBoundaryNavigation(event) {
    const navigationDirection =
      this.getTextModeVerticalNavigationDirection(event);
    if (
      this.state?.mode !== "text-editor" ||
      event.isComposing ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      !navigationDirection ||
      !this.hasAdjacentSectionLineForVerticalNavigation(navigationDirection)
    ) {
      return false;
    }

    const nativeSelection = this.getNativeLineSelectionContext();
    // A cached selected line is not evidence that the live caret is still at
    // a section boundary (older iOS can hide its selection after an arrow).
    const lineId = nativeSelection?.lineId;
    if (
      !this.isTextModeVerticalNavigationBoundary(lineId, navigationDirection)
    ) {
      return false;
    }

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation?.();
    if (this.state?.mentionMenu?.isOpen && isArrowKeyEvent(event)) {
      this.closeMentionMenu({ dismissCurrentTrigger: true });
    }
    this.dispatchTextModeVerticalBoundaryNavigation({
      lineId,
      nativeSelection,
      direction: navigationDirection,
    });
    return true;
  }

  scheduleNativeSelectionLineSyncAfterVerticalNavigation(event) {
    const navigationDirection =
      this.getTextModeVerticalNavigationDirection(event);
    if (
      this.state?.mode !== "text-editor" ||
      event.isComposing ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      !navigationDirection ||
      typeof requestAnimationFrame !== "function"
    ) {
      return;
    }

    const initialNativeSelection = this.getNativeLineSelectionContext();
    const pendingSync = this.pendingVerticalNavigationSelectionSync;
    if (
      pendingSync?.direction === navigationDirection &&
      pendingSync.selectedLineId === this.state.selectedLineId &&
      areNativeLineSelectionContextsEqual(
        pendingSync.initialNativeSelection,
        initialNativeSelection,
      )
    ) {
      return;
    }

    const syncId = (this.verticalNavigationSelectionSyncId ?? 0) + 1;
    this.verticalNavigationSelectionSyncId = syncId;
    this.pendingVerticalNavigationSelectionSync = {
      syncId,
      direction: navigationDirection,
      selectedLineId: this.state.selectedLineId,
      initialNativeSelection,
    };
    const clearPendingSync = () => {
      if (this.pendingVerticalNavigationSelectionSync?.syncId === syncId) {
        this.pendingVerticalNavigationSelectionSync = undefined;
      }
    };
    const syncNativeSelectionLine = (framesRemaining) => {
      requestAnimationFrame(() => {
        if (this.verticalNavigationSelectionSyncId !== syncId) {
          return;
        }

        if (!this.isConnected || this.state?.mode !== "text-editor") {
          clearPendingSync();
          return;
        }

        const nativeSelection = this.getNativeLineSelectionContext();
        const lineId = nativeSelection?.lineId;
        if (!lineId || lineId === this.state.selectedLineId) {
          const didMoveNativeSelection =
            lineId &&
            (!initialNativeSelection ||
              initialNativeSelection.lineId !== lineId ||
              nativeSelection.start !== initialNativeSelection.start ||
              nativeSelection.end !== initialNativeSelection.end);
          // Lexical may have already synchronized selectedLineId before this
          // frame. Arriving at an edge line is still movement, not a request
          // to cross into the next section.
          if (didMoveNativeSelection) {
            this.revealCurrentSelection({
              behavior: "auto",
              direction: navigationDirection,
            });
            clearPendingSync();
            return;
          }

          if (framesRemaining > 1) {
            syncNativeSelectionLine(framesRemaining - 1);
            return;
          }

          this.dispatchTextModeVerticalBoundaryNavigation({
            lineId,
            nativeSelection,
            direction: navigationDirection,
          });
          clearPendingSync();
          return;
        }

        this.state.selectedLineId = lineId;
        this.scheduleRender();
        this.dispatchSelectedLineChanged(lineId, {
          cursorPosition: nativeSelection.start,
          isCollapsed: nativeSelection.start === nativeSelection.end,
          mode: "text-editor",
        });
        this.revealCurrentSelection({
          behavior: "auto",
          direction: navigationDirection,
        });
        clearPendingSync();
      });
    };

    syncNativeSelectionLine(VERTICAL_NAVIGATION_SELECTION_SYNC_FRAMES);
  }

  dispatchTextModeVerticalBoundaryNavigation({
    lineId,
    nativeSelection,
    direction,
  } = {}) {
    if (!this.isTextModeVerticalNavigationBoundary(lineId, direction)) {
      return false;
    }

    this.dispatchSelectedLineChanged(lineId, {
      cursorPosition: nativeSelection?.start,
      isCollapsed: nativeSelection?.start === nativeSelection?.end,
      mode: "text-editor",
      navigationDirection: direction,
      isBoundaryNavigation: true,
    });
    return true;
  }

  isTextModeVerticalNavigationBoundary(lineId, direction) {
    return this.getTextModeVerticalNavigationBoundaryInfo(lineId, direction)
      .isBoundary;
  }

  getTextModeVerticalNavigationBoundaryInfo(lineId, direction) {
    if (!lineId || (direction !== "up" && direction !== "down")) {
      return {
        isBoundary: false,
        lineIndex: -1,
        lineCount: 0,
      };
    }

    const lines = Array.isArray(this.state?.lines) ? this.state.lines : [];
    const lineIndex = lines.findIndex((line) => line?.id === lineId);
    if (lineIndex < 0) {
      return {
        isBoundary: false,
        lineIndex,
        lineCount: lines.length,
        firstLineId: lines[0]?.id,
        lastLineId: lines.at(-1)?.id,
      };
    }

    return {
      isBoundary:
        direction === "up" ? lineIndex === 0 : lineIndex === lines.length - 1,
      lineIndex,
      lineCount: lines.length,
      firstLineId: lines[0]?.id,
      lastLineId: lines.at(-1)?.id,
    };
  }

  handleWindowKeyDownCapture(event) {
    this.isTextBackspace =
      event.key === "Backspace" &&
      isAndroidKeyboard() &&
      this.hasTextToBackspace();
    if (!isImeProcessKeyboardEvent(event)) {
      // Some keyboards send this key instead of a delete input.
      this.isAfterKeyboardDelete =
        event.key === "Backspace" && !this.hasNativeSelectedText();
      this.loneCharacterLine =
        event.key === "Backspace" ? this.getLoneCharacterLine() : undefined;
      this.isLineEmptiedByKeyboard = false;
    }

    if (this.state.selectionActive === false) {
      return;
    }

    // A key the keyboard did not process, sent while the browser reports no
    // composition, shows that the editor's composition was lost. A key sent by
    // the page, such as a keyboard toolbar arrow, says nothing about it.
    if (
      this.isComposing &&
      event.isTrusted &&
      isChromiumEngine() &&
      !event.isComposing &&
      !isImeProcessKeyboardEvent(event) &&
      isEditorOrSurfaceEventTarget({
        activeElement: this.getActiveElement(),
        event,
        editorElement: this.refs.editor,
        surfaceElement: this.refs.surface,
      })
    ) {
      this.endLostComposition();
    }

    // Delete and a move to the next paragraph leave an empty line only from
    // behind the invisible character.
    if (
      isAndroidKeyboard() &&
      !this.isComposing &&
      (event.key === "Delete" ||
        (event.key === "ArrowDown" && (event.ctrlKey || event.altKey)))
    ) {
      this.prepareEmptyLineCaretMove("forward");
    }

    // Lexical leaves a key to the browser only while it is composing itself.
    // The end of its composition places the caret again, so a key that only
    // moves the caret would lose its column.
    if (
      this.isUneditedComposition &&
      !KEYS_WITHOUT_EDIT.has(event.key) &&
      event.isComposing &&
      !isImeProcessKeyboardEvent(event)
    ) {
      this.prepareCompositionEdit({ isInsertion: false });
    }

    if (this.handleTextModeWindowBackspace(event)) {
      return;
    }

    if (this.handleTextModeWindowEscape(event)) {
      return;
    }

    if (this.handleBlockModeWindowShortcut(event)) {
      return;
    }

    if (this.handleBlockModeWindowArrowNavigation(event)) {
      return;
    }

    this.handleBlockModeWindowEnter(event);
  }

  handleTextModeWindowEscape(event) {
    if (
      event.defaultPrevented ||
      event.key !== "Escape" ||
      event.isComposing ||
      this.state.mode !== "text-editor"
    ) {
      return false;
    }

    const isTextModeTarget = isEditorOrSurfaceEventTarget({
      activeElement: this.getActiveElement(),
      event,
      editorElement: this.refs.editor,
      surfaceElement: this.refs.surface,
    });
    if (!isTextModeTarget) {
      return false;
    }

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation?.();
    this.hideSelectionPopover();

    if (this.state.mentionMenu.isOpen) {
      this.handleMentionMenuClose();
      return true;
    }

    this.enterBlockMode({
      focusSurface: true,
      lineId: this.state.selectedLineId || this.getSelectedLineIdSnapshot(),
      emitSelectionChange: true,
    });
    return true;
  }

  handleBlockModeWindowShortcut(event) {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      this.state.mode !== "block"
    ) {
      return false;
    }

    const activeElement = this.getActiveElement();
    const target = event.target;
    const isDocumentKeyTarget =
      (activeElement === document.body ||
        activeElement === document.documentElement ||
        activeElement === this) &&
      (target === document.body ||
        target === document.documentElement ||
        target === document ||
        target === window ||
        target === this);
    const isEditorKeyTarget = isEditorOrSurfaceEventTarget({
      activeElement,
      event,
      editorElement: this.refs.editor,
      surfaceElement: this.refs.surface,
    });

    if (!isDocumentKeyTarget && !isEditorKeyTarget) {
      return false;
    }

    const didHandle = this.handleSurfaceKeyDown(event);
    if (!didHandle) {
      return false;
    }

    event.stopImmediatePropagation?.();
    return true;
  }

  handleBlockModeWindowArrowNavigation(event) {
    const navigationDelta = (() => {
      if (event.key === "ArrowUp" || event.key === "k" || event.key === "K") {
        return -1;
      }

      if (event.key === "ArrowDown" || event.key === "j" || event.key === "J") {
        return 1;
      }

      return undefined;
    })();

    if (
      event.defaultPrevented ||
      navigationDelta === undefined ||
      event.isComposing ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      this.state.mode !== "block"
    ) {
      return false;
    }

    const activeElement = this.getActiveElement();
    const target = event.target;
    const isBodyKeyTarget =
      (activeElement === document.body ||
        activeElement === document.documentElement) &&
      (target === document.body || target === document.documentElement);
    // Selection changes before the next frame transfers focus between sections.
    // Route repeated arrows from the old surface to the selected section.
    const isInactiveSectionKeyTarget = (event.composedPath?.() ?? []).some(
      (element) =>
        element instanceof LexicalSceneDocumentEditorElement &&
        element !== this &&
        element.selectionActive === false,
    );
    if (!isBodyKeyTarget && !isInactiveSectionKeyTarget) {
      return false;
    }

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation?.();
    if (isInactiveSectionKeyTarget) {
      this.refs.surface.focus({ preventScroll: true });
    }
    this.moveBlockSelection(navigationDelta);
    return true;
  }

  handleBlockModeWindowEnter(event) {
    if (
      event.defaultPrevented ||
      event.key !== "Enter" ||
      event.isComposing ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      this.state.mode !== "block"
    ) {
      return false;
    }

    const isBlockModeTarget = isEditorOrSurfaceEventTarget({
      activeElement: this.getActiveElement(),
      event,
      editorElement: this.refs.editor,
      surfaceElement: this.refs.surface,
    });
    if (!isBlockModeTarget) {
      return false;
    }

    const currentLineId = this.state.selectedLineId || this.state.lines[0]?.id;
    if (!currentLineId) {
      return false;
    }

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation?.();
    this.enterTextMode({
      lineId: currentLineId,
      cursorPosition: -1,
    });
    return true;
  }

  clearPendingTextInputFallback() {
    if (this.pendingTextInputFallbackTimerId !== undefined) {
      clearTimeout(this.pendingTextInputFallbackTimerId);
      this.pendingTextInputFallbackTimerId = undefined;
    }
    this.pendingTextInputFallback = undefined;
  }

  updatePendingTextInputFallback(event) {
    const text = getPrintableKeyText(event);
    this.clearPendingTextInputFallback();
    this.lastCommittedTextInputFallback = undefined;
    this.pendingTextInputFallback = text
      ? {
          text,
          timeStamp: getEventTimestamp(event),
          nativeSelection: this.getNativeLineSelectionContext(),
        }
      : undefined;

    // The iOS keyboard's edit can differ from the key: a Vietnamese keyboard
    // answers `s` after `u` by deleting `u` and inserting `ú`. It would delete
    // an `s` inserted here first and leave the `u`.
    if (
      !this.pendingTextInputFallback?.text ||
      isIOSKeyboard() ||
      this.state?.mode !== "text-editor" ||
      !this.isEditorActiveElement()
    ) {
      return;
    }

    this.pendingTextInputFallbackTimerId = setTimeout(() => {
      this.pendingTextInputFallbackTimerId = undefined;
      const fallback = this.pendingTextInputFallback;
      this.pendingTextInputFallback = undefined;
      if (
        !fallback?.text ||
        !this.isConnected ||
        this.state?.mode !== "text-editor" ||
        !this.isEditorActiveElement()
      ) {
        return;
      }

      if (isSlashText(fallback.text)) {
        this.armMentionMenuOpenFromTypedSlash({
          source: "keydown-fallback",
        });
      }
      const didInsert = fallback.nativeSelection
        ? this.insertPlainText(fallback.text, {
            nativeSelection: fallback.nativeSelection,
          })
        : this.insertPlainText(fallback.text);
      // On iOS 16 the caret inside the shadow root cannot be read, so nothing
      // is inserted here. The beforeinput that follows carries its own target
      // range and must not be skipped as a duplicate of this fallback.
      if (didInsert) {
        this.lastCommittedTextInputFallback = fallback;
      }
    }, 0);
  }

  shouldSkipCommittedTextInputFallback(event) {
    const fallback = this.lastCommittedTextInputFallback;
    if (this.pendingTextInputFallback?.text || !fallback?.text) {
      return false;
    }

    const eventTimestamp = getEventTimestamp(event);
    if (eventTimestamp !== undefined && fallback.timeStamp !== undefined) {
      const elapsed = eventTimestamp - fallback.timeStamp;
      if (elapsed < 0 || elapsed > TEXT_INPUT_FALLBACK_DUPLICATE_MAX_AGE_MS) {
        return false;
      }
    } else {
      return false;
    }

    if (typeof event?.data === "string" && event.data.length > 0) {
      return event.data === fallback.text;
    }

    return true;
  }

  consumePendingTextInputFallback(event) {
    const fallback = this.pendingTextInputFallback;
    this.pendingTextInputFallback = undefined;

    if (!fallback?.text) {
      return undefined;
    }

    const eventTimestamp = getEventTimestamp(event);
    if (
      eventTimestamp !== undefined &&
      fallback.timeStamp !== undefined &&
      eventTimestamp - fallback.timeStamp > TEXT_INPUT_FALLBACK_MAX_AGE_MS
    ) {
      return undefined;
    }

    return fallback.text;
  }

  getPendingTextInputFallbackNativeSelection(event, inputText) {
    const fallback = this.pendingTextInputFallback;
    if (!fallback?.nativeSelection || !fallback.text) {
      return undefined;
    }

    if (inputText && inputText !== fallback.text) {
      return undefined;
    }

    return isEventWithinKeyInputWindow(event, fallback)
      ? fallback.nativeSelection
      : undefined;
  }

  resolveBeforeInputText(event, { allowKeyFallback = true } = {}) {
    if (typeof event?.data === "string" && event.data.length > 0) {
      this.clearPendingTextInputFallback();
      return event.data;
    }

    const dataTransferText = event?.dataTransfer?.getData?.("text/plain");
    if (typeof dataTransferText === "string" && dataTransferText.length > 0) {
      this.clearPendingTextInputFallback();
      return dataTransferText;
    }

    if (allowKeyFallback) {
      return this.consumePendingTextInputFallback(event);
    }

    this.clearPendingTextInputFallback();
    return undefined;
  }

  // A software keyboard's key arrives as keyCode 229 before its input. On
  // Android, Chromium clears the page selection before a delete input when the
  // caret follows a variable, so the input carries no caret. Keep the caret and
  // the selected variable from the key for that input.
  updatePendingImeKeyDown(event) {
    this.pendingImeKeyDown = isImeProcessKeyboardEvent(event)
      ? {
          timeStamp: getEventTimestamp(event),
          nativeSelection: this.getNativeLineSelectionContext(),
          selectedReferenceNodeKey: this.selectedReferenceNodeKey,
          loneCharacterLine: this.getLoneCharacterLine(),
        }
      : undefined;
  }

  consumePendingImeKeyDown(event) {
    const pending = this.pendingImeKeyDown;
    this.pendingImeKeyDown = undefined;
    return pending && isEventWithinKeyInputWindow(event, pending)
      ? pending
      : undefined;
  }

  markHandledBackspaceKeyDown(event) {
    this.pendingHandledBackspaceKeyDown = {
      timeStamp: getEventTimestamp(event),
    };
  }

  clearPendingHandledBackspaceKeyDown() {
    this.pendingHandledBackspaceKeyDown = undefined;
  }

  consumeHandledBackspaceKeyDown(event) {
    const pending = this.pendingHandledBackspaceKeyDown;
    if (!pending) {
      return false;
    }

    const eventTimestamp = getEventTimestamp(event);
    const shouldConsume =
      eventTimestamp === undefined ||
      pending.timeStamp === undefined ||
      (eventTimestamp >= pending.timeStamp &&
        eventTimestamp - pending.timeStamp <= TEXT_INPUT_FALLBACK_MAX_AGE_MS);

    if (shouldConsume || eventTimestamp === undefined) {
      this.clearPendingHandledBackspaceKeyDown();
    } else if (
      eventTimestamp !== undefined &&
      pending.timeStamp !== undefined &&
      eventTimestamp - pending.timeStamp > TEXT_INPUT_FALLBACK_MAX_AGE_MS
    ) {
      this.clearPendingHandledBackspaceKeyDown();
    }

    return shouldConsume;
  }

  handleNativeMouseDown(event) {
    if (event.button !== 0) {
      if (event.button === 2 && this.state.mode === "block") {
        this.pendingBlockContextMenuSelectedLineId = this.state.selectedLineId;
        const lineElement = this.getLineElementFromEvent(event);
        const lineId = this.getLineIdFromLineElement(lineElement);
        if (lineId && lineId !== this.state.selectedLineId) {
          this.pendingDefaultContextMenuLineId = lineId;
          this.hideSelectionPopover();
          this.closeMentionMenu();
          this.enterTextMode({
            lineId,
            cursorPosition: this.getLineOffsetFromPointerEvent(
              event,
              lineElement,
            ),
          });
          return;
        }

        event.preventDefault?.();
      }
      return;
    }

    this.cancelFocusRecovery();
    this.markPointerDownInsideEditor();

    const referenceSnapshot = this.getReferenceSnapshotFromContextEvent(event);
    if (
      referenceSnapshot === undefined &&
      this.suppressNativeLineBoundaryDoubleClick(event)
    ) {
      return;
    }
    if (
      referenceSnapshot === undefined &&
      this.enterTextModeFromBlockModePointer(event)
    ) {
      return;
    }

    this.pendingPointerFallbackSelection =
      referenceSnapshot === undefined
        ? this.createPointerFallbackSelection(event)
        : undefined;
    if (!referenceSnapshot) {
      this.clearSelectedReferenceNodeKey();
      return;
    }

    const shouldActivateReferenceLine = this.state.mode === "block";
    const referenceLineElement = shouldActivateReferenceLine
      ? this.getLineElementFromEvent(event)
      : undefined;
    const referenceLineId = shouldActivateReferenceLine
      ? this.getLineIdFromLineElement(referenceLineElement)
      : undefined;
    const referenceCursorPosition = referenceLineId
      ? this.getLineOffsetFromPointerEvent(event, referenceLineElement)
      : undefined;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation?.();
    this.hideSelectionPopover();
    this.closeMentionMenu();
    this.setMode("text-editor");
    this.focus({ preventScroll: true });
    this.selectReferenceByNodeKey(referenceSnapshot.nodeKey);
    if (referenceLineId) {
      this.state.selectedLineId = referenceLineId;
      this.dispatchSelectedLineChanged(referenceLineId, {
        cursorPosition:
          referenceCursorPosition >= 0 ? referenceCursorPosition : undefined,
        isCollapsed: false,
        mode: "text-editor",
      });
    }
    requestAnimationFrame(() => {
      if (!this.isConnected) {
        return;
      }

      this.selectReferenceByNodeKey(referenceSnapshot.nodeKey);
    });
  }

  handleLeftGutterMouseDown(event) {
    if (event.button !== 0) {
      return;
    }

    const row = this.getLeftGutterRowFromEvent(event);
    const lineId = row?.dataset?.lineId;
    if (!lineId || !this.hasLine(lineId)) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation?.();
    this.clearPointerDownInsideEditor();
    this.pendingPointerFallbackSelection = undefined;
    this.awaitingCharacterShortcut = false;
    this.clearDeleteShortcutState();
    this.hideSelectionPopover();
    this.closeMentionMenu();
    this.enterBlockMode({
      focusSurface: true,
      lineId,
      emitSelectionChange: true,
    });
  }

  getLeftGutterRowFromEvent(event) {
    const path =
      typeof event.composedPath === "function" ? event.composedPath() : [];
    const candidates = path.length > 0 ? path : [event.target];

    for (const candidate of candidates) {
      const element =
        candidate?.nodeType === Node.TEXT_NODE
          ? candidate.parentElement
          : candidate;
      const row = element?.classList?.contains("gutter-row")
        ? element
        : element?.closest?.(".gutter-row");

      if (row && this.refs.leftGutter?.contains(row)) {
        return row;
      }
    }

    return undefined;
  }

  enterTextModeFromBlockModePointer(event) {
    if (this.state.mode !== "block") {
      return false;
    }

    const lineElement = this.getLineElementFromEvent(event);
    const lineId = this.getLineIdFromLineElement(lineElement);
    if (!lineId) {
      return false;
    }

    const cursorPosition = this.getLineOffsetFromPointerEvent(
      event,
      lineElement,
    );
    this.pendingPointerFallbackSelection = undefined;
    this.clearSelectedReferenceNodeKey();
    this.hideSelectionPopover();
    this.closeMentionMenu();
    this.state.selectedLineId = lineId;
    this.isEditorFocused = true;
    this.applyModeState("text-editor");
    this.awaitingCharacterShortcut = false;
    this.clearDeleteShortcutState();
    this.scheduleRender();
    this.dispatchSelectedLineChanged(lineId, {
      cursorPosition: cursorPosition >= 0 ? cursorPosition : undefined,
      isCollapsed: true,
      mode: "text-editor",
    });
    return true;
  }

  suppressNativeLineBoundaryDoubleClick(event) {
    if (event.detail < 2) {
      return false;
    }

    const lineElement = this.getLineElementFromEvent(event);
    const lineId = this.getLineIdFromLineElement(lineElement);
    if (!lineId) {
      return false;
    }

    const lineOrder = this.getEditorLineOrder();
    const lineIndex = lineOrder.findIndex((line) => {
      return line.lineId === lineId;
    });
    if (lineIndex < 0 || lineIndex >= lineOrder.length - 1) {
      return false;
    }

    const pointerOffset = this.getLineOffsetFromPointerEvent(
      event,
      lineElement,
    );
    const visibleText = this.getLineVisibleText(lineElement);
    const visibleTextLength = visibleText.length;
    const isResolvedBoundaryClick =
      typeof pointerOffset === "number" &&
      pointerOffset >= 0 &&
      pointerOffset >= visibleTextLength;
    const isUnresolvedTrailingBoundaryClick =
      pointerOffset === -1 &&
      this.isPointerInTrailingLineBoundary(event, lineElement);
    if (!isResolvedBoundaryClick && !isUnresolvedTrailingBoundaryClick) {
      return false;
    }

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation?.();
    this.pendingPointerFallbackSelection = undefined;
    this.clearSelectedReferenceNodeKey();
    this.hideSelectionPopover();
    this.closeMentionMenu();
    this.setMode("text-editor");

    const selectionRange =
      event.detail >= 3
        ? {
            start: 0,
            end: visibleTextLength,
          }
        : getTrailingWordSelectionRange(visibleText);
    const isCollapsedSelection = selectionRange.start === selectionRange.end;
    const didLineChange = this.state.selectedLineId !== lineId;
    this.state.selectedLineId = lineId;
    if (isCollapsedSelection) {
      this.focusLine({
        lineId,
        cursorPosition: -1,
      });
    } else {
      this.selectLineTextRange({
        lineId,
        lineElement,
        start: selectionRange.start,
        end: selectionRange.end,
      });
    }
    this.scheduleRender();

    if (didLineChange) {
      this.dispatchSelectedLineChanged(lineId, {
        cursorPosition: undefined,
        isCollapsed: isCollapsedSelection,
        mode: "text-editor",
      });
    }

    return true;
  }

  selectLineTextRange(payload = {}) {
    const { lineId, lineElement, start, end } = payload;
    const lineKey = this.lineKeyById.get(lineId);
    if (!lineKey || !lineElement || !this.refs?.editor) {
      return false;
    }

    const visibleTextLength = this.getLineVisibleTextLength(lineElement);
    const selectionStart = Math.max(0, Math.min(start ?? 0, visibleTextLength));
    const selectionEnd = Math.max(
      selectionStart,
      Math.min(end ?? selectionStart, visibleTextLength),
    );
    const { range: startRange } = createCollapsedRangeAtPosition(
      lineElement,
      selectionStart,
    );
    const { range: endRange } = createCollapsedRangeAtPosition(
      lineElement,
      selectionEnd,
    );
    const range = document.createRange();
    range.setStart(startRange.startContainer, startRange.startOffset);
    range.setEnd(endRange.startContainer, endRange.startOffset);

    this.editor.update(
      () => {
        const lineNode = $getNodeByKey(lineKey);
        if (!lineNode) {
          return;
        }

        applySelectionToLineNode(lineNode, {
          lineId,
          start: selectionStart,
          end: selectionEnd,
        });
      },
      { discrete: true },
    );

    const didSetNativeSelection = setSelectionFromRange(
      this.refs.editor,
      range,
    );
    return didSetNativeSelection;
  }

  handleNativeMouseUp(event) {
    if (typeof event?.button === "number" && event.button !== 0) {
      return;
    }

    setTimeout(() => {
      this.clearPointerDownInsideEditor();
    }, 0);

    const range = getSelectionRange(this.refs.editor);
    if (this.normalizeInvisibleLineBoundarySelection(range)) {
      return;
    }
    requestAnimationFrame(() => {
      if (!this.isConnected) {
        return;
      }

      this.normalizeInvisibleLineBoundarySelection();
    });

    let lineId = this.getLineIdFromRange(range);
    const fallbackSelection =
      this.pendingPointerFallbackSelection ||
      this.createPointerFallbackSelection(event);
    if (!lineId && this.refs.editor?.contains(event?.target)) {
      const didRestoreFallback =
        this.restorePointerFallbackSelection(fallbackSelection);
      if (!didRestoreFallback) {
        this.setMode("text-editor");
        if (!this.isEditorActiveElement()) {
          this.focus({ preventScroll: true });
        }
      }
      // Older WebKit hides native selections inside shadow roots. The
      // clicked line is still known even when the caret offset is not.
      lineId = fallbackSelection?.lineId;
    }
    if (!lineId) {
      this.scheduleRender();
      return;
    }

    const didLineChange = this.state.selectedLineId !== lineId;
    this.state.selectedLineId = lineId;
    this.scheduleRender();
    this.schedulePointerFallbackSelectionValidation(fallbackSelection);

    if (didLineChange) {
      this.dispatchSelectedLineChanged(lineId, {
        cursorPosition: undefined,
        isCollapsed: false,
        mode: "text-editor",
      });
    }
  }

  normalizeInvisibleLineBoundarySelection(
    range = getSelectionRange(this.refs?.editor),
  ) {
    if (!range || range.collapsed) {
      return false;
    }

    const selectedText = range.toString();
    if (!isInvisibleLineBoundarySelectionText(selectedText)) {
      return false;
    }

    const startLineElement = this.getLineElementFromRangePoint(
      range.startContainer,
      range.startOffset,
    );
    const endLineElement = this.getLineElementFromRangePoint(
      range.endContainer,
      range.endOffset,
    );
    if (!startLineElement || !endLineElement) {
      return false;
    }

    const startLineId = this.getLineIdFromLineElement(startLineElement);
    const endLineId = this.getLineIdFromLineElement(endLineElement);
    if (!startLineId || !endLineId) {
      return false;
    }

    if (startLineId !== endLineId) {
      const lineOrder = this.getEditorLineOrder();
      const startIndex = lineOrder.findIndex((line) => {
        return line.lineId === startLineId;
      });
      const endIndex = lineOrder.findIndex((line) => {
        return line.lineId === endLineId;
      });

      if (startIndex < 0 || endIndex !== startIndex + 1) {
        return false;
      }
    }

    const didLineChange = this.state.selectedLineId !== startLineId;
    this.state.selectedLineId = startLineId;
    const didRestore = this.restoreLineSelection({
      lineId: startLineId,
      cursorPosition: -1,
    });
    this.scheduleRender();

    if (didLineChange) {
      this.dispatchSelectedLineChanged(startLineId, {
        cursorPosition: undefined,
        isCollapsed: true,
        mode: "text-editor",
      });
    }

    return didRestore;
  }

  handleNativeDragEvent(event) {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation?.();

    if (event.dataTransfer) {
      try {
        event.dataTransfer.dropEffect = "none";
        event.dataTransfer.effectAllowed = "none";
      } catch {
        // Some browsers restrict DataTransfer writes outside dragstart.
      }
    }
  }

  handleNativeContextMenu(event) {
    if (this.pendingDefaultContextMenuLineId) {
      this.pendingDefaultContextMenuLineId = undefined;
      this.dispatchShortcutEvent("line-context-menu-dismiss", {});
      return;
    }

    if (this.state.mode === "block") {
      this.handleBlockModeContextMenu(event);
      return;
    }

    // Touch editing keeps the native selection/copy menu. Opening our rich-text
    // menu would cancel that gesture and can replace the selected range.
    if (isTouchInputMode()) {
      return;
    }

    const referenceSnapshot = this.getReferenceSnapshotFromContextEvent(event);
    if (referenceSnapshot) {
      event.preventDefault();
      event.stopPropagation();
      this.showReferencePopover(event, referenceSnapshot);
      return;
    }

    const range = getSelectionRange(this.refs.editor);
    if (
      range &&
      !range.collapsed &&
      this.isContextMenuEventInsideRange(event, range)
    ) {
      event.preventDefault();
      event.stopPropagation();
      this.showSelectionPopover(event);
      return;
    }

    const segmentSnapshot =
      this.getTextStyleSegmentSnapshotFromContextEvent(event);
    if (segmentSnapshot) {
      event.preventDefault();
      event.stopPropagation();
      this.selectSnapshot(segmentSnapshot);
      this.showSelectionPopover(event, {
        selectionSnapshot: segmentSnapshot,
      });
      return;
    }

    if (!range || range.collapsed) {
      this.hideSelectionPopover();
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    this.showSelectionPopover(event);
  }

  handleBlockModeContextMenu(event) {
    if (this.state.mode !== "block") {
      return false;
    }

    const selectedLineId =
      this.pendingBlockContextMenuSelectedLineId ?? this.state.selectedLineId;
    this.pendingBlockContextMenuSelectedLineId = undefined;

    const lineElement = this.getLineElementFromEvent(event);
    const lineId = this.getLineIdFromLineElement(lineElement);
    if (!lineId || lineId !== selectedLineId) {
      this.hideSelectionPopover();
      this.closeMentionMenu();
      this.dispatchShortcutEvent("line-context-menu-dismiss", {});
      return false;
    }

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation?.();
    this.hideSelectionPopover();
    this.closeMentionMenu();
    this.enterBlockMode({
      focusSurface: true,
      lineId,
      emitSelectionChange: true,
    });
    this.dispatchShortcutEvent("line-context-menu-request", {
      lineId,
      position: {
        x: event.clientX ?? 0,
        y: event.clientY ?? 0,
      },
    });
    return true;
  }

  isContextMenuEventInsideRange(event, range) {
    const target = event.composedPath?.()[0] ?? event.target;
    const node =
      target?.nodeType === Node.TEXT_NODE ? target : target?.closest?.("*");
    if (!node || !this.refs.editor?.contains(node)) {
      return false;
    }

    try {
      return range.intersectsNode(node);
    } catch {
      return false;
    }
  }

  getTextStyleSegmentSnapshotFromContextEvent(event) {
    const element = getTextStyleSegmentElementFromContextEvent(
      event,
      this.refs.editor,
    );
    if (!element) {
      return undefined;
    }

    return this.getTextStyleSegmentSnapshotFromElement(element);
  }

  getTextStyleSegmentSnapshotFromElement(element) {
    return this.editor.read(() => {
      const node = $getNearestNodeFromDOMNode(element);
      if (!$isTextNode(node) || $isMentionNode(node)) {
        return undefined;
      }

      const style = node.getStyle();
      const hasTextStyleId = /(?:^|;)\s*--rvn-text-style-id\s*:/.test(style);
      const hasFurigana = /(?:^|;)\s*--rvn-furigana-text\s*:/.test(style);
      if (!hasTextStyleId && !hasFurigana) {
        return undefined;
      }

      const root = $getRoot();
      let lineNode = node;
      while (lineNode?.getParent?.() && lineNode.getParent() !== root) {
        lineNode = lineNode.getParent();
      }

      if (!lineNode || lineNode === root || lineNode.getParent?.() !== root) {
        return undefined;
      }

      const lineMeta = this.lineMetaByKey.get(lineNode.getKey());
      if (!lineMeta) {
        return undefined;
      }

      const result = getLexicalOffsetBeforeNode(lineNode, node.getKey());
      if (!result.found) {
        return undefined;
      }

      const start = result.offset;
      return {
        lineId: lineMeta.id,
        start,
        end: start + getLexicalTextLength(node),
      };
    });
  }

  getReferenceSnapshotFromContextEvent(event) {
    const element = getReferenceElementFromContextEvent(
      event,
      this.refs.editor,
    );
    if (!element) {
      return undefined;
    }

    return this.getReferenceSnapshotFromElement(element);
  }

  getReferenceSnapshotFromElement(element) {
    return this.editor.read(() => {
      const node = $getNearestNodeFromDOMNode(element);
      if (!$isMentionNode(node)) {
        return undefined;
      }

      return getReferenceSnapshotFromMentionNode(node);
    });
  }

  getReferenceRichTextState(nodeKey) {
    if (!nodeKey) {
      return {
        textStyleId: undefined,
        furigana: undefined,
      };
    }

    return this.editor.getEditorState().read(() => {
      return getReferenceRichTextStateFromNode($getNodeByKey(nodeKey));
    });
  }

  getReferenceElementFromNativeRange(nativeRange, direction) {
    if (
      !nativeRange?.collapsed ||
      typeof Node === "undefined" ||
      typeof Element === "undefined"
    ) {
      return undefined;
    }

    const getMentionElement = (node) => {
      const element =
        node?.nodeType === Node.TEXT_NODE ? node.parentElement : node;
      if (!(element instanceof Element)) {
        return undefined;
      }

      const mentionElement = element.closest?.(".mention-chip");
      if (mentionElement && this.refs?.editor?.contains?.(mentionElement)) {
        return mentionElement;
      }

      return undefined;
    };

    const directMentionElement = getMentionElement(nativeRange.startContainer);
    if (directMentionElement) {
      return directMentionElement;
    }

    let candidateNode;
    if (nativeRange.startContainer.nodeType === Node.TEXT_NODE) {
      const textLength = nativeRange.startContainer.textContent?.length ?? 0;
      if (direction > 0 && nativeRange.startOffset < textLength) {
        return undefined;
      }
      if (direction < 0 && nativeRange.startOffset > 0) {
        return undefined;
      }

      candidateNode =
        direction > 0
          ? nativeRange.startContainer.nextSibling
          : nativeRange.startContainer.previousSibling;
    } else {
      candidateNode =
        direction > 0
          ? nativeRange.startContainer.childNodes?.[nativeRange.startOffset]
          : nativeRange.startContainer.childNodes?.[
              nativeRange.startOffset - 1
            ];
    }

    return getMentionElement(candidateNode);
  }

  getNativeReferenceArrowFallbackInfo(
    nativeSelection,
    direction,
    { nativeRange } = {},
  ) {
    if (
      !nativeSelection?.lineId ||
      nativeSelection.start !== nativeSelection.end ||
      typeof nativeSelection.start !== "number"
    ) {
      return undefined;
    }

    const lineKey = this.lineKeyById.get(nativeSelection.lineId);
    const lineNode = lineKey ? $getNodeByKey(lineKey) : undefined;
    if (!lineNode) {
      return undefined;
    }

    const content = this.serializeLineContent(lineNode);
    const lineLength = getContentLength(content);
    const offset = Math.max(0, Math.min(nativeSelection.start, lineLength));
    const mentionNodes = this.getMentionNodesInLine(lineNode);
    const domReferenceNodeKey = this.getReferenceElementFromNativeRange(
      nativeRange,
      direction,
    )?.dataset?.rvnReferenceKey;
    let consumed = 0;
    let referenceIndex = 0;

    for (const item of ensureContentArray(content)) {
      const itemLength = getPlainTextFromContent([item]).length;
      const itemStart = consumed;
      const itemEnd = consumed + itemLength;
      consumed = itemEnd;

      if (!item?.reference) {
        continue;
      }

      const mentionNode = mentionNodes[referenceIndex];
      referenceIndex += 1;
      if (!$isMentionNode(mentionNode)) {
        continue;
      }

      const matchesDomReference = mentionNode.getKey() === domReferenceNodeKey;
      const isFinalReference = itemEnd === lineLength;
      const isInsideReference = offset > itemStart && offset < itemEnd;
      const isAfterReference =
        direction < 0 && (offset === itemEnd || matchesDomReference);
      const isBeforeReference =
        direction > 0 &&
        (offset === itemStart || isInsideReference || matchesDomReference);
      if (!isAfterReference && !isBeforeReference) {
        continue;
      }

      return {
        node: mentionNode,
        lineId: nativeSelection.lineId,
        offset,
        itemStart,
        itemEnd,
        lineLength,
        isFinalReference,
        matchesDomReference,
        isInsideReference,
        shouldMoveAcross:
          isFinalReference &&
          ((direction < 0 && offset === lineLength) ||
            (direction > 0 &&
              (offset === itemStart ||
                isInsideReference ||
                matchesDomReference))),
      };
    }

    return undefined;
  }

  isFinalVisibleReferenceNode(node) {
    if (!$isMentionNode(node)) {
      return false;
    }

    const lineNode = node.getParent();
    if (!lineNode) {
      return false;
    }

    const content = this.serializeLineContent(lineNode);
    const contentItems = mergeAdjacentContentItems(content);
    if (!contentItems.at(-1)?.reference) {
      return false;
    }

    const mentionNodes = this.getMentionNodesInLine(lineNode);
    return mentionNodes.at(-1)?.getKey() === node.getKey();
  }

  selectReferenceNodeAsElement(node) {
    this.selectedReferenceNodeKey = node.getKey();
    selectReferenceNodeAsElement(node);
  }

  // Lines follow the editor's direction, which comes from the project
  // language.
  isRightToLeft() {
    const editorElement = this.refs?.editor;
    return (
      editorElement !== undefined &&
      getComputedStyle(editorElement).direction === "rtl"
    );
  }

  // An empty line holds one invisible character, and the browser counts it as
  // a step. Before the caret moves "backward" or "forward" in the text, put it
  // on that side of the character, so that one move leaves the line. Android
  // keyboards can leave the character in a line that has text.
  prepareEmptyLineCaretMove(direction, { isSelecting = false } = {}) {
    const range = getSelectionRange(this.refs?.editor);
    const textNode = range?.startContainer;
    if (
      !range?.collapsed ||
      textNode.nodeType !== Node.TEXT_NODE ||
      (!isAndroidKeyboard() &&
        this.getLineElementFromRangePoint(textNode)?.textContent !==
          EDITOR_CARET_TEXT)
    ) {
      return;
    }

    // A selection from an empty line starts in front of the character. Text
    // typed over it then starts where the keyboard expects.
    const isSelectingForward = isSelecting && direction === "forward";
    const isEmptyLine =
      textNode.data === EDITOR_CARET_TEXT && !hasNodeBeforeInLine(textNode);
    const startOffset =
      isSelectingForward && isEmptyLine ? 0 : range.startOffset;
    const offset = startOffset + (direction === "backward" ? -1 : 1);
    if (textNode.data[Math.min(startOffset, offset)] !== EDITOR_CARET_TEXT) {
      return;
    }

    const nextRange = document.createRange();
    nextRange.setStart(textNode, offset);
    if (
      isSelectingForward &&
      (startOffset > 0 || !hasNodeBeforeInLine(textNode))
    ) {
      nextRange.setStart(textNode, startOffset);
      nextRange.setEnd(textNode, offset);
    }
    setSelectionFromRange(this.refs.editor, nextRange);
  }

  handleReferenceArrowNavigation(event) {
    // -1 moves toward the start of the line and 1 toward its end, so Left
    // moves toward the end in right-to-left lines.
    const startKey = this.isRightToLeft() ? "ArrowRight" : "ArrowLeft";
    const endKey = startKey === "ArrowLeft" ? "ArrowRight" : "ArrowLeft";
    const direction =
      event.key === startKey ? -1 : event.key === endKey ? 1 : 0;
    if (
      direction === 0 ||
      event.isComposing ||
      this.isComposing ||
      event.shiftKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey
    ) {
      return false;
    }

    const nativeRange =
      this.refs?.editor &&
      typeof window !== "undefined" &&
      typeof ShadowRoot !== "undefined"
        ? getSelectionRange(this.refs.editor)
        : undefined;
    const nativeSelection = this.getNativeLineSelectionContext(nativeRange);

    let didHandle = false;
    let nextSelectedReferenceNodeKey = this.selectedReferenceNodeKey;
    this.editor.update(
      () => {
        const selectedReferenceNode = this.selectedReferenceNodeKey
          ? $getNodeByKey(this.selectedReferenceNodeKey)
          : undefined;
        const handleNativeFallback = () => {
          const nativeFallbackInfo = this.getNativeReferenceArrowFallbackInfo(
            nativeSelection,
            direction,
            {
              nativeRange,
            },
          );
          if (!nativeFallbackInfo?.node) {
            return false;
          }

          if (nativeFallbackInfo.shouldMoveAcross) {
            placeCaretAroundReferenceNode(nativeFallbackInfo.node, direction);
            nextSelectedReferenceNodeKey = undefined;
            didHandle = true;
            return true;
          }

          this.selectReferenceNodeAsElement(nativeFallbackInfo.node);
          nextSelectedReferenceNodeKey = nativeFallbackInfo.node.getKey();
          didHandle = true;
          return true;
        };
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) {
          if ($isMentionNode(selectedReferenceNode)) {
            placeCaretAroundReferenceNode(selectedReferenceNode, direction);
            nextSelectedReferenceNodeKey = undefined;
            didHandle = true;
          }
          if (didHandle || handleNativeFallback()) {
            return;
          }
          return;
        }

        const referenceSelection = getReferenceSelectionInfo(selection);
        if (referenceSelection?.node) {
          const isSelectedReference =
            this.selectedReferenceNodeKey === referenceSelection.node.getKey();
          if (referenceSelection.isWhole || isSelectedReference) {
            placeCaretAroundReferenceNode(referenceSelection.node, direction);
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
          placeCaretAroundReferenceNode(selectedReferenceNode, direction);
          nextSelectedReferenceNodeKey = undefined;
          didHandle = true;
          return;
        }

        const adjacentReferenceInfo =
          getAdjacentReferenceNodeInfoForCollapsedSelection(
            selection,
            direction,
          );
        const adjacentReference = adjacentReferenceInfo?.node;
        if (!adjacentReference) {
          if (handleNativeFallback()) {
            return;
          }

          return;
        }

        if (adjacentReferenceInfo.skippedZeroLengthText && direction < 0) {
          placeCaretAroundReferenceNode(adjacentReference, direction);
          nextSelectedReferenceNodeKey = undefined;
          didHandle = true;
          return;
        }

        if (
          direction > 0 &&
          this.isFinalVisibleReferenceNode(adjacentReference)
        ) {
          placeCaretAroundReferenceNode(adjacentReference, direction);
          nextSelectedReferenceNodeKey = undefined;
          didHandle = true;
          return;
        }

        this.selectReferenceNodeAsElement(adjacentReference);
        nextSelectedReferenceNodeKey = adjacentReference.getKey();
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
    return true;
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
          this.selectedReferenceNodeKey = nodeKey;
        }
      },
      { discrete: true },
    );
    this.updateReferenceSelectionMarkers();
  }

  showReferencePopover(event, referenceSnapshot) {
    const menu = this.refs.selectionMenu;
    if (!menu || !referenceSnapshot?.nodeKey) {
      return;
    }

    this.selectionMenuIsOpen = true;
    this.pendingSelectionSnapshot = undefined;
    this.referenceMenuTarget = referenceSnapshot;
    this.selectionMenuPosition = {
      x: String(event.clientX),
      y: String(event.clientY),
    };

    this.selectReferenceByNodeKey(referenceSnapshot.nodeKey);

    const richTextState = this.getReferenceRichTextState(
      referenceSnapshot.nodeKey,
    );
    const { changeVariable, removeVariable } = this.state.menuLabels;
    menu.items = [
      {
        id: "change-reference",
        type: "item",
        label: changeVariable,
      },
      {
        id: "remove-reference",
        type: "item",
        label: removeVariable,
      },
      ...this.getRichTextMenuItems(richTextState),
    ];

    menu.x = this.selectionMenuPosition.x;
    menu.y = this.selectionMenuPosition.y;
    menu.place = "bs";
    menu.open = true;
    menu.render?.();
  }

  getReferenceVariableMenuItems() {
    if (this.state.mentionTargets.length === 0) {
      return [
        {
          id: "no-reference-targets",
          type: "item",
          label: this.state.menuLabels.noVariables,
          disabled: true,
        },
      ];
    }

    return this.state.mentionTargets.map((target) => ({
      id: `reference:${target.id}`,
      type: "item",
      label: target.label,
      suffixText: this.getVariableTypeLabel(target.variableType),
      referenceResourceId: target.id,
    }));
  }

  showReferenceVariableSelectionMenu() {
    const menu = this.refs.selectionMenu;
    if (!menu || !this.referenceMenuTarget?.nodeKey) {
      this.hideSelectionPopover();
      return;
    }

    menu.items = this.getReferenceVariableMenuItems();
    menu.x = this.selectionMenuPosition.x;
    menu.y = this.selectionMenuPosition.y;
    menu.place = "bs";
    menu.open = true;
    menu.render?.();
  }

  replaceReferenceNode(nodeKey, resourceId) {
    if (!nodeKey || !resourceId) {
      return;
    }

    this.pendingChangeReason = "text";
    this.editor.update(
      () => {
        const node = $getNodeByKey(nodeKey);
        if (!$isMentionNode(node)) {
          return;
        }

        const currentTextStyleId = getTextStyleIdFromNode(node);
        const currentFurigana = getFuriganaFromNode(node);
        const replacementNode = $createMentionNode({
          resourceId,
          label: this.getReferenceLabel(resourceId),
        });
        applyTextStyleIdToNode(replacementNode, currentTextStyleId);
        applyFuriganaToNode(replacementNode, currentFurigana);
        node.replace(replacementNode);
        this.selectReferenceNodeAsElement(replacementNode);
      },
      { discrete: true },
    );
  }

  applyTextStyleIdToReference(nodeKey, textStyleId) {
    if (!nodeKey || !textStyleId) {
      return;
    }

    this.pendingChangeReason = "text";
    this.editor.update(
      () => {
        const node = $getNodeByKey(nodeKey);
        if (!$isMentionNode(node)) {
          return;
        }

        applyTextStyleIdToNode(node, textStyleId);
        this.selectReferenceNodeAsElement(node);
      },
      { discrete: true },
    );
  }

  removeTextStyleIdFromReference(nodeKey) {
    if (!nodeKey) {
      return;
    }

    this.pendingChangeReason = "text";
    this.editor.update(
      () => {
        const node = $getNodeByKey(nodeKey);
        if (!$isMentionNode(node)) {
          return;
        }

        removeTextStyleIdFromNode(node);
        this.selectReferenceNodeAsElement(node);
      },
      { discrete: true },
    );
  }

  applyFuriganaToReference(nodeKey, furigana) {
    if (!nodeKey) {
      return;
    }

    this.pendingChangeReason = "text";
    this.editor.update(
      () => {
        const node = $getNodeByKey(nodeKey);
        if (!$isMentionNode(node)) {
          return;
        }

        applyFuriganaToNode(node, furigana);
        this.selectReferenceNodeAsElement(node);
      },
      { discrete: true },
    );
  }

  removeFuriganaFromReference(nodeKey) {
    if (!nodeKey) {
      return;
    }

    this.pendingChangeReason = "text";
    this.editor.update(
      () => {
        const node = $getNodeByKey(nodeKey);
        if (!$isMentionNode(node)) {
          return;
        }

        removeFuriganaFromNode(node);
        this.selectReferenceNodeAsElement(node);
      },
      { discrete: true },
    );
  }

  removeReferenceNode(nodeKey) {
    if (!nodeKey) {
      return;
    }

    this.pendingChangeReason = "text";
    this.editor.update(
      () => {
        const node = $getNodeByKey(nodeKey);
        if (!$isMentionNode(node)) {
          return;
        }

        $removeReference(node);
      },
      { discrete: true },
    );
    if (this.selectedReferenceNodeKey === nodeKey) {
      this.clearSelectedReferenceNodeKey();
    }
  }

  hasReferenceNodeKey(nodeKey) {
    if (!nodeKey) {
      return false;
    }

    return this.editor.getEditorState().read(() => {
      return $isMentionNode($getNodeByKey(nodeKey));
    });
  }

  clearSelectedReferenceNodeKey() {
    if (!this.selectedReferenceNodeKey) {
      return;
    }

    this.selectedReferenceNodeKey = undefined;
    this.updateReferenceSelectionMarkers();
  }

  getReferenceElementByNodeKey(nodeKey) {
    if (!nodeKey || !this.refs?.editor) {
      return undefined;
    }

    for (const element of this.refs.editor.querySelectorAll(
      "[data-rvn-reference-key]",
    )) {
      if (element.dataset.rvnReferenceKey === nodeKey) {
        return element;
      }
    }

    return undefined;
  }

  collapseNativeSelectionAfterReference(nodeKey) {
    const element = this.getReferenceElementByNodeKey(nodeKey);
    const parentNode = element?.parentNode;
    if (!parentNode || typeof document === "undefined") {
      return false;
    }

    const childIndex = Array.from(parentNode.childNodes).indexOf(element);
    if (childIndex === -1) {
      return false;
    }

    const selectionOffset = Math.min(
      childIndex + 1,
      parentNode.childNodes.length,
    );
    const currentRange = getSelectionRange(this.refs.editor);
    if (
      currentRange?.collapsed &&
      currentRange.startContainer === parentNode &&
      currentRange.startOffset === selectionOffset
    ) {
      return true;
    }

    const range = document.createRange();
    range.setStart(parentNode, selectionOffset);
    range.collapse(true);
    return setSelectionFromRange(this.refs.editor, range);
  }

  updateReferenceSelectionMarkers() {
    if (!this.refs.editor) {
      return;
    }

    let selectedKey = this.selectedReferenceNodeKey;
    if (selectedKey && !this.hasReferenceNodeKey(selectedKey)) {
      selectedKey = undefined;
      this.selectedReferenceNodeKey = undefined;
    }

    if (selectedKey) {
      this.refs.editor.dataset.rvnReferenceSelectionActive = "true";
    } else {
      delete this.refs.editor.dataset.rvnReferenceSelectionActive;
    }

    for (const element of this.refs.editor.querySelectorAll(
      "[data-rvn-reference-key]",
    )) {
      if (element.dataset.rvnReferenceKey === selectedKey) {
        element.dataset.rvnReferenceSelected = "true";
      } else {
        delete element.dataset.rvnReferenceSelected;
      }
    }

    if (selectedKey) {
      this.collapseNativeSelectionAfterReference(selectedKey);
    }
  }

  handleSurfaceKeyDown(event) {
    this.hideSelectionPopover();

    if (this.state.selectionActive === false || this.state.mode !== "block") {
      return false;
    }

    if (isPlainSpaceKey(event)) {
      event.preventDefault();
      event.stopPropagation();
      return true;
    }

    const currentLineId = this.state.selectedLineId || this.state.lines[0]?.id;
    if (!currentLineId && this.state.lines.length === 0) {
      return false;
    }

    if (this.handleBlockModeCharacterShortcut(event, currentLineId)) {
      return true;
    }

    if (this.handleBlockModeDeleteShortcut(event, currentLineId)) {
      return true;
    }

    let key = event.key;
    if (event.shiftKey && event.code === "KeyI") {
      key = "Shift+I";
    } else if (event.shiftKey && event.code === "KeyA") {
      key = "Shift+A";
    } else if (event.altKey && event.code === "KeyJ") {
      key = "Alt+J";
    } else if (event.altKey && event.code === "KeyK") {
      key = "Alt+K";
    } else if (event.altKey && event.code === "ArrowDown") {
      key = "Alt+ArrowDown";
    } else if (event.altKey && event.code === "ArrowUp") {
      key = "Alt+ArrowUp";
    }

    const hasModifierKey = event.ctrlKey || event.metaKey || event.altKey;
    if (!hasModifierKey) {
      if (key === "j" || key === "J") {
        key = "ArrowDown";
      } else if (key === "k" || key === "K") {
        key = "ArrowUp";
      }
    }

    switch (key) {
      case "ArrowUp":
        event.preventDefault();
        event.stopPropagation();
        this.moveBlockSelection(-1);
        return true;
      case "ArrowDown":
        event.preventDefault();
        event.stopPropagation();
        this.moveBlockSelection(1);
        return true;
      case "Enter":
        event.preventDefault();
        event.stopPropagation();
        this.enterTextMode({
          lineId: currentLineId,
          cursorPosition: -1,
        });
        return true;
      case "i":
      case "Shift+I":
        event.preventDefault();
        event.stopPropagation();
        this.enterTextMode({
          lineId: currentLineId,
          cursorPosition: 0,
        });
        return true;
      case "Shift+A":
        event.preventDefault();
        event.stopPropagation();
        this.enterTextMode({
          lineId: currentLineId,
          cursorPosition: -1,
        });
        return true;
      case "o":
        event.preventDefault();
        event.stopPropagation();
        this.dispatchShortcutEvent("newLine", {
          lineId: currentLineId || null,
          position: "after",
        });
        return true;
      case "O":
        event.preventDefault();
        event.stopPropagation();
        this.dispatchShortcutEvent("newLine", {
          lineId: currentLineId || null,
          position: "before",
        });
        return true;
      case "p":
      case "P":
        event.preventDefault();
        event.stopPropagation();
        this.dispatchShortcutEvent("preview-shortcut", {});
        return true;
      case "Alt+J":
      case "Alt+ArrowDown":
        event.preventDefault();
        event.stopPropagation();
        if (currentLineId) {
          this.dispatchShortcutEvent("swapLine", {
            lineId: currentLineId,
            direction: "down",
          });
        }
        return true;
      case "Alt+K":
      case "Alt+ArrowUp":
        event.preventDefault();
        event.stopPropagation();
        if (currentLineId) {
          this.dispatchShortcutEvent("swapLine", {
            lineId: currentLineId,
            direction: "up",
          });
        }
        return true;
      default:
        return false;
    }
  }

  handleNativeBeforeInput(event) {
    this.hideSelectionPopover();
    const inputType = String(event.inputType ?? "");
    const imeKeyDown = this.consumePendingImeKeyDown(event);
    this.noteKeyboardInput(event, inputType, imeKeyDown);
    const isAfterMarking = this.isUneditedComposition;
    this.isUneditedComposition = false;
    this.removeDiscardedInput();
    this.discardedInput = undefined;

    if (this.state?.mode === "block") {
      this.clearPendingTextInputFallback();
      event.preventDefault?.();
      event.stopPropagation?.();
      event.stopImmediatePropagation?.();
      return;
    }

    if (event.defaultPrevented) {
      this.clearPendingTextInputFallback();
      return;
    }

    // WebKit reports no selection inside the editor's shadow root, so Lexical
    // leaves a format input to the browser. The browser restyles the line
    // itself, and Lexical then rebuilds it from the changed text node, which
    // drops the text before the selection. Format through the editor instead.
    if (inputType.startsWith("format")) {
      this.clearPendingTextInputFallback();
      event.preventDefault();
      event.stopPropagation?.();
      event.stopImmediatePropagation?.();
      const format = TEXT_FORMAT_BY_INPUT_TYPE.get(inputType);
      if (format) {
        this.editor.dispatchCommand(FORMAT_TEXT_COMMAND, format);
      }
      return;
    }

    // Linux and macOS WebKit can apply an IME commit to the contenteditable
    // DOM without updating Lexical's editor state. The next controlled input
    // then reconciles from stale state and removes the committed characters.
    // End Lexical composition before inserting so its range selection advances
    // past the committed text instead of retaining composing-node semantics.
    if (inputType === "insertFromComposition") {
      const inputText = this.resolveBeforeInputText(event, {
        allowKeyFallback: false,
      });
      if (inputText === undefined) {
        return;
      }

      this.clearSelectedReferenceNodeKey();
      event.preventDefault();
      event.stopPropagation?.();
      event.stopImmediatePropagation?.();
      const nativeSelection = this.getInputLineSelectionContext(event);
      this.insertPlainText(inputText, {
        nativeSelection,
        endComposition: true,
        nativeLineRangeSelection: this.getNativeLineRangeSelectionContext(
          event.getTargetRanges?.()[0],
        ),
      });
      return;
    }

    if (this.handleKeyboardRewrite(event, { inputType, isAfterMarking })) {
      return;
    }

    if (isAndroidKeyboard() && inputType === "insertCompositionText") {
      this.prepareCompositionEdit({ isInsertion: true });
    }

    // Chromium sends insertText only when it has no composition, so the
    // keyboard's composition was lost without a compositionend. The insertion
    // below ends Lexical's composition once it has read the target range.
    const isLostComposition =
      this.isComposing &&
      isChromiumEngine() &&
      !event.isComposing &&
      inputType === "insertText";
    if (isLostComposition) {
      this.handleCompositionEnd();
    }

    const isCompositionDelete =
      this.isComposing && COMPOSITION_DELETE_INPUT_TYPES.has(inputType);
    if (isCompositionDelete && this.isTextNodeDeletion(event, inputType)) {
      // Lexical ends its composition for a delete and rewrites the text node.
      // That drops the browser's composition without a compositionend, and
      // the keyboard's next update inserted its word again. The browser's own
      // delete shrinks the composition with the text, and Lexical reads the
      // result from the input event.
      this.clearPendingTextInputFallback();
      event.stopImmediatePropagation?.();
      if (isAndroidKeyboard()) {
        this.prepareCompositionEdit({ isInsertion: false });
      }
      return;
    }

    if (!isCompositionDelete && (event.isComposing || this.isComposing)) {
      this.clearPendingTextInputFallback();
      return;
    }

    // Other deletes during a composition, such as joining lines, rebuild the
    // line below. That ends the composition when it replaced the composing
    // text node.
    const composingTextNode = isCompositionDelete
      ? getSelectionRange(this.refs.editor)?.startContainer
      : undefined;

    // A delete input removes the selected variable, so it must not clear it.
    if (inputType !== "deleteContentBackward") {
      this.clearSelectedReferenceNodeKey();
    }

    if (inputType === "historyUndo" || inputType === "historyRedo") {
      this.clearPendingTextInputFallback();
      event.preventDefault();
      event.stopPropagation?.();
      event.stopImmediatePropagation?.();
      return;
    }

    if (
      inputType === "insertFromPaste" ||
      inputType === "insertFromPasteAsQuotation"
    ) {
      this.clearPendingTextInputFallback();
      event.preventDefault();
      event.stopPropagation?.();
      event.stopImmediatePropagation?.();

      if (this.pendingHandledPasteBeforeInput) {
        this.pendingHandledPasteBeforeInput = false;
        return;
      }

      const pastedText =
        event.dataTransfer?.getData?.("text/plain") ?? event.data ?? "";
      if (pastedText) {
        this.handlePasteEvent(event);
      }
      return;
    }

    if (inputType === "insertParagraph" || inputType === "insertLineBreak") {
      this.clearPendingTextInputFallback();
      event.preventDefault();
      event.stopPropagation?.();
      event.stopImmediatePropagation?.();
      // WebKit can report Shift+Enter as insertParagraph. Preserve the key's
      // intent, and consume this event only if that command performed the edit.
      const pendingNewline = this.pendingNewlineBeforeInput;
      this.pendingNewlineBeforeInput = undefined;
      if (pendingNewline?.handled) {
        return;
      }

      const newlineInputType = pendingNewline?.inputType ?? inputType;
      if (isTouchInputMode() || newlineInputType === "insertParagraph") {
        this.splitCurrentLine({ nativeRange: event.getTargetRanges?.()[0] });
      } else {
        this.insertSoftLineBreak({
          nativeSelection: this.getInputLineSelectionContext(event),
          nativeLineRangeSelection: this.getNativeLineRangeSelectionContext(
            event.getTargetRanges?.()[0],
          ),
        });
      }
      return;
    }

    if (inputType === "insertText" || inputType === "insertReplacementText") {
      const fallbackNativeSelection =
        this.getPendingTextInputFallbackNativeSelection(event, event?.data);
      if (this.shouldSkipCommittedTextInputFallback(event)) {
        this.lastCommittedTextInputFallback = undefined;
        event.preventDefault();
        event.stopPropagation?.();
        event.stopImmediatePropagation?.();
        // No insertion follows to end Lexical's composition.
        if (isLostComposition) {
          this.endLostComposition();
        }
        return;
      }

      const inputText = this.resolveBeforeInputText(event, {
        allowKeyFallback: inputType === "insertText",
      });
      if (inputText === undefined) {
        if (isLostComposition) {
          this.endLostComposition();
        }
        return;
      }

      this.lastCommittedTextInputFallback = undefined;
      event.preventDefault();
      event.stopPropagation?.();
      event.stopImmediatePropagation?.();
      const nativeSelection =
        this.getInputLineSelectionContext(event) ?? fallbackNativeSelection;
      if (isSlashText(inputText)) {
        this.armMentionMenuOpenFromTypedSlash({
          source: "beforeinput",
        });
      }
      this.insertPlainText(inputText, {
        nativeSelection,
        nativeLineRangeSelection: this.getNativeLineRangeSelectionContext(
          event.getTargetRanges?.()[0],
        ),
        endComposition: isLostComposition,
      });
      return;
    }

    // iOS deletes whole words once its delete key has been held for a while.
    if (
      inputType === "deleteContentBackward" ||
      (inputType === "deleteWordBackward" && isIOSKeyboard())
    ) {
      this.invalidatePendingFocusRestore();
      this.clearPendingTextInputFallback();
      event.preventDefault();
      event.stopPropagation?.();
      event.stopImmediatePropagation?.();

      const didConsumeHandledKeyDown =
        this.consumeHandledBackspaceKeyDown(event);
      if (didConsumeHandledKeyDown) {
        return;
      }

      // The key cleared the selected variable before this input arrived.
      if (imeKeyDown?.selectedReferenceNodeKey) {
        this.selectedReferenceNodeKey = imeKeyDown.selectedReferenceNodeKey;
      }
      const nativeSelection =
        this.getInputLineSelectionContext(event) ?? imeKeyDown?.nativeSelection;
      const didHandle = this.handleBackspaceDelete({
        nativeSelection,
        nativeLineRangeSelection: this.getNativeLineRangeSelectionContext(
          event.getTargetRanges?.()[0],
        ),
      });
      if (!didHandle) {
        this.deleteCharacterBackward({ nativeSelection });
      }
      if (composingTextNode?.isConnected === false) {
        this.endLostComposition();
      }
      return;
    }

    if (inputType === "deleteContentForward") {
      this.clearPendingTextInputFallback();
      event.preventDefault();
      event.stopPropagation?.();
      event.stopImmediatePropagation?.();
      this.deleteCharacterForward({
        nativeSelection: this.getInputLineSelectionContext(event),
        nativeLineRangeSelection: this.getNativeLineRangeSelectionContext(
          event.getTargetRanges?.()[0],
        ),
      });
      if (composingTextNode?.isConnected === false) {
        this.endLostComposition();
      }
      return;
    }

    if (inputType === "insertFromDrop" || inputType === "deleteByDrag") {
      this.clearPendingTextInputFallback();
      event.preventDefault();
      event.stopPropagation?.();
      event.stopImmediatePropagation?.();
      return;
    }

    if (inputType === "deleteByCut") {
      this.clearPendingTextInputFallback();
      event.preventDefault();
      event.stopPropagation?.();
      event.stopImmediatePropagation?.();
      this.removeSelectedText({
        nativeSelection: this.getInputLineSelectionContext(event),
        nativeLineRangeSelection: this.getNativeLineRangeSelectionContext(
          event.getTargetRanges?.()[0],
        ),
      });
      return;
    }
  }

  // A keyboard can replace text that spans several scene lines, or several text
  // nodes of one line, while it checks the spelling or deletes. The browser
  // merges such text into one node. Lexical adopts the merged text and also
  // puts the replaced nodes back, so everything above the caret appeared again
  // below it. Apply only the characters that the keyboard changed instead.
  handleKeyboardRewrite(event, { inputType, isAfterMarking }) {
    if (
      !isChromiumEngine() ||
      (inputType !== "insertCompositionText" && inputType !== "insertText")
    ) {
      return false;
    }

    const text = String(event.data ?? "")
      .replaceAll(EDITOR_CARET_TEXT, "")
      .replace(/\r\n?/g, "\n");
    // Chromium sends insertText only when it has no composition. When a keyboard
    // has just marked text, the browser ignored that. The keyboard can also
    // commit text late that the editor has already rewritten. Otherwise the user
    // can be pasting text that is the same as the lines above.
    const isSentBack =
      inputType === "insertText"
        ? (isAfterMarking || this.lastKeyboardRewrite !== undefined) &&
          text.includes("\n\n")
        : text.includes("\n");
    const rewriteRange =
      this.getKeyboardRewriteRange(text, inputType) ??
      (isSentBack ? this.getRepeatedTextRange(text) : undefined);
    // A word typed over a selection also replaces its line breaks.
    const replacesLineBreaks =
      this.isSelectionComposition && !text.includes("\n");
    this.isSelectionComposition = false;
    this.lastKeyboardRewrite = undefined;
    if (!rewriteRange) {
      return false;
    }

    this.invalidatePendingFocusRestore();
    this.clearPendingTextInputFallback();
    this.clearSelectedReferenceNodeKey();
    event.preventDefault();
    event.stopPropagation?.();
    event.stopImmediatePropagation?.();

    const caret = this.applyKeyboardRewrite(rewriteRange, text, {
      replacesLineBreaks,
    });
    if (!event.cancelable && this.selectKeyboardRewriteText(caret, text)) {
      // The browser replaces the text with itself and goes on composing it.
      this.prepareCompositionEdit({ isInsertion: true });
      return true;
    }

    if (this.isComposing) {
      this.handleCompositionEnd();
    }
    if (event.cancelable) {
      this.restoreKeyboardRewriteCaret(caret);
    } else {
      this.discardBrowserInput(caret);
    }

    this.lastKeyboardRewrite = {
      text,
      time: this.getNow(),
      range: {
        ...rewriteRange,
        endLineId: caret.lineId,
        endOffset: caret.cursorPosition,
      },
    };
    return true;
  }

  // Selects the text before the caret, when one text node holds all of it.
  selectKeyboardRewriteText(caret, text) {
    const { range } = createCollapsedRangeAtPosition(
      this.getLineElement(caret.lineId),
      caret.cursorPosition,
    );
    const { startContainer, startOffset } = range;
    const start = startOffset - text.length;
    if (
      !text ||
      startContainer.nodeType !== Node.TEXT_NODE ||
      start < (hasNodeBeforeInLine(startContainer) ? 1 : 0) ||
      startContainer.data.slice(start, startOffset) !== text
    ) {
      return false;
    }

    range.setStart(startContainer, start);
    return setSelectionFromRange(this.refs.editor, range);
  }

  getKeyboardRewriteRange(text, inputType) {
    const nativeRange = getSelectionRange(this.refs.editor);
    if (!nativeRange) {
      return undefined;
    }

    // A keyboard that has not noticed the end of its composition continues from
    // the text it sent. It may have deleted characters before the caret since.
    if (nativeRange.collapsed) {
      const {
        time,
        text: previousText,
        range,
      } = this.lastKeyboardRewrite ?? {};
      const caret = this.getNativeLineSelectionContext(nativeRange);
      return range &&
        this.getNow() - time <= KEYBOARD_REWRITE_CONTINUATION_MS &&
        caret?.lineId === range.endLineId &&
        caret.start <= range.endOffset &&
        (range.startLineId !== range.endLineId ||
          caret.start >= range.startOffset) &&
        isKeyboardRewriteContinuation(previousText, text)
        ? { ...range, endOffset: caret.start }
        : undefined;
    }

    const { startContainer, startOffset, endContainer } = nativeRange;
    if (
      startContainer === endContainer &&
      startContainer.nodeType === Node.TEXT_NODE
    ) {
      // The browser keeps the text in its node. A rewrite would end the
      // composition, and an input method may convert the same word again. When
      // the keyboard deletes the whole word, nothing is left to convert. After
      // another node, the browser then moves the caret into that node, while
      // Lexical keeps a selection as long as the word, and the next letter
      // replaced the text that followed.
      if (
        text ||
        startOffset > 0 ||
        !isAndroidKeyboard() ||
        !hasNodeBeforeInLine(startContainer)
      ) {
        return undefined;
      }
    }

    const context = this.getNativeLineRangeSelectionContext(nativeRange);
    // Lexical handles a plain insertion over a selection. Only text with line
    // breaks has to be matched to the scene lines.
    if (
      !context ||
      (inputType === "insertText" &&
        !(context.isMultiLine && text.includes("\n")))
    ) {
      return undefined;
    }

    return {
      startLineId: context.startLineId,
      startOffset: context.startOffset,
      endLineId: context.endLineId,
      endOffset: context.endOffset,
    };
  }

  // The browser ignores a composing region that starts or ends in a variable. It
  // then inserts the keyboard's text for that region at the caret or in place of
  // the composing word, below the same lines.
  getRepeatedTextRange(text) {
    const caretRange = getSelectionRange(this.refs.editor)?.cloneRange();
    caretRange?.collapse(false);
    const caret = caretRange && this.getNativeLineSelectionContext(caretRange);
    if (!caret || !isAndroidKeyboard()) {
      return undefined;
    }

    return this.editor.getEditorState().read(() => {
      const lineNodes = $getRoot().getChildren();
      const lineKey = this.lineKeyById.get(caret.lineId);
      const lineIndex = lineNodes.findIndex(
        (lineNode) => lineNode.getKey() === lineKey,
      );
      const start = findRepeatedTextStart({
        contents: lineNodes
          .slice(0, lineIndex + 1)
          .map((lineNode) => this.serializeLineContent(lineNode)),
        endOffset: caret.start,
        text,
      });
      const startLineKey = lineNodes[start?.lineIndex]?.getKey();
      return startLineKey
        ? {
            startLineId: this.lineMetaByKey.get(startLineKey).id,
            startOffset: start.offset,
            endLineId: caret.lineId,
            endOffset: caret.start,
          }
        : undefined;
    });
  }

  // Returns the caret position after the rewritten text.
  applyKeyboardRewrite(
    { startLineId, startOffset, endLineId, endOffset },
    text,
    { replacesLineBreaks },
  ) {
    const previousLineId = this.state.selectedLineId;
    const caret = { lineId: endLineId, cursorPosition: endOffset };

    this.editor.update(
      () => {
        $setCompositionKey(null);
        const lineNodes = [];
        let lineNode = $getNodeByKey(this.lineKeyById.get(startLineId));
        const endLineKey = this.lineKeyById.get(endLineId);
        while (lineNode) {
          lineNodes.push(lineNode);
          if (lineNode.getKey() === endLineKey) {
            break;
          }
          lineNode = lineNode.getNextSibling();
        }

        const edits = replacesLineBreaks
          ? [
              {
                startIndex: 0,
                start: startOffset,
                endIndex: lineNodes.length - 1,
                end: endOffset,
                rows: [text],
              },
            ]
          : getKeyboardRewriteEdits({
              contents: lineNodes.map((node) =>
                this.serializeLineContent(node),
              ),
              startOffset,
              endOffset,
              text,
            });
        // From the last edit to the first, so that earlier offsets stay valid.
        for (const { startIndex, endIndex, ...edit } of edits.reverse()) {
          this.applyKeyboardRewriteEdit({
            ...edit,
            startLineNode: lineNodes[startIndex],
            endLineNode: lineNodes[endIndex],
            caret,
          });
        }

        applySelectionToLineNode(
          $getNodeByKey(this.lineKeyById.get(caret.lineId)),
          { start: caret.cursorPosition },
        );
        this.state.selectedLineId = caret.lineId;
      },
      { discrete: true },
    );

    if (previousLineId !== caret.lineId) {
      this.scheduleRender();
      if (this.canDispatchDomEvents()) {
        this.dispatchSelectedLineChanged(caret.lineId, {
          cursorPosition: caret.cursorPosition,
          isCollapsed: true,
          mode: "text-editor",
        });
      }
    }
    return caret;
  }

  applyKeyboardRewriteEdit({
    startLineNode,
    start,
    endLineNode,
    end,
    rows,
    caret,
  }) {
    const isSameLine = startLineNode.is(endLineNode);
    const { before, middle } = splitContentRange(
      this.serializeLineContent(startLineNode),
      start,
      isSameLine ? end : Infinity,
    );
    const { after } = splitContentRange(
      this.serializeLineContent(endLineNode),
      end,
    );
    // Changed characters keep the formatting of the text they replace, or of
    // the text next to them.
    const formattedItem = [middle[0], before.at(-1), after[0]].find(
      (item) => item?.text,
    );
    const contents = rows.map((row) => [{ ...formattedItem, text: row }]);
    contents[0] = appendContentArrays(before, contents[0]);
    contents[contents.length - 1] = appendContentArrays(contents.at(-1), after);

    const isCaretInEndLine =
      this.lineKeyById.get(caret.lineId) === endLineNode.getKey();
    const lineMeta = this.lineMetaByKey.get(startLineNode.getKey());
    if (!isSameLine) {
      this.removeLineNodesAfterStartThroughEnd({
        startLineNode,
        endLineKey: endLineNode.getKey(),
      });
    }
    if (!isSameLine || rows.length > 1) {
      this.pendingChangeReason = "structure";
    }

    // New lines at the start of a line go before it, so that the text of the
    // line stays in its line.
    const lineIndex = start === 0 ? rows.length - 1 : 0;
    let lineNode = startLineNode;
    contents.forEach((content, index) => {
      if (index < lineIndex) {
        lineNode = startLineNode.insertBefore($createParagraphNode());
      } else if (index > lineIndex) {
        lineNode = lineNode.insertAfter($createParagraphNode());
      } else {
        lineNode = startLineNode;
      }
      if (!this.lineMetaByKey.has(lineNode.getKey())) {
        const nextLineMeta = createNewLineMeta(lineMeta);
        this.lineMetaByKey.set(lineNode.getKey(), nextLineMeta);
        this.lineKeyById.set(nextLineMeta.id, lineNode.getKey());
      }
      lineNode.clear();
      this.appendParagraphContent(lineNode, content);
    });

    if (isCaretInEndLine) {
      caret.lineId = this.lineMetaByKey.get(lineNode.getKey()).id;
      caret.cursorPosition +=
        (rows.length === 1 ? start : 0) + rows.at(-1).length - end;
    }
  }

  restoreKeyboardRewriteCaret(caret) {
    if (
      !this.isConnected ||
      this.state.mode !== "text-editor" ||
      !this.isEditorActiveElement()
    ) {
      return;
    }

    this.restoreLineSelection(caret);
    this.editor.update(
      () => {
        const selection = $getSelection();
        if ($isRangeSelection(selection)) {
          $useFormattingOfAnchor(selection);
        }
      },
      { discrete: true },
    );
  }

  // A composition input cannot be cancelled. The browser inserts its text at
  // the selection, so give it a place in the editor that is not a scene line.
  // The input event removes it before the keyboard's next edit.
  discardBrowserInput(caret) {
    const element = document.createElement("div");
    element.className = "discarded-input";
    element.append(document.createElement("div"));
    element.firstChild.textContent = EDITOR_CARET_TEXT;
    setDOMUnmanaged(element);
    this.getLineElement(caret.lineId).after(element);
    // Lexical removes an element that it does not know, unless it updates the
    // page itself first.
    this.restoreKeyboardRewriteCaret(caret);
    this.discardedInput = { element, caret };

    const range = document.createRange();
    range.setStart(element.firstChild.firstChild, 1);
    setSelectionFromRange(this.refs.editor, range);
    setTimeout(() => this.removeDiscardedInput(), 0);
  }

  removeDiscardedInput() {
    const { element, caret } = this.discardedInput ?? {};
    if (element?.isConnected) {
      element.remove();
      this.restoreKeyboardRewriteCaret(caret);
    }
  }

  // Whether text is selected, or a visible character is before the caret.
  hasTextToBackspace() {
    const range = getSelectionRange(this.refs.editor);
    if (range?.collapsed !== true) {
      return Boolean(range);
    }

    const { startContainer, startOffset } = range;
    return (
      startContainer.nodeType === Node.TEXT_NODE &&
      startContainer.parentElement?.isContentEditable === true &&
      startOffset > 0 &&
      startContainer.data[startOffset - 1] !== EDITOR_CARET_TEXT
    );
  }

  // Whether the browser's deletion stays inside the editable text node that
  // holds the caret: the event's target range, or the character next to a
  // collapsed caret when no range is given. The invisible line placeholder is
  // left to the editor, and so is the first character after another node in
  // Chromium.
  isTextNodeDeletion(event, inputType) {
    const caretRange = getSelectionRange(this.refs.editor);
    const targetRange = event.getTargetRanges?.()[0];
    let textNode;
    let start;
    let end;
    if (targetRange) {
      if (targetRange.startContainer !== targetRange.endContainer) {
        return false;
      }
      textNode = targetRange.startContainer;
      start = targetRange.startOffset;
      end = targetRange.endOffset;
    } else {
      if (!caretRange?.collapsed || !inputType.startsWith("deleteContent")) {
        return false;
      }
      textNode = caretRange.startContainer;
      start =
        inputType === "deleteContentBackward"
          ? caretRange.startOffset - 1
          : caretRange.startOffset;
      end = start + 1;
    }

    return (
      textNode?.nodeType === Node.TEXT_NODE &&
      textNode === caretRange?.startContainer &&
      this.refs.editor.contains(textNode) &&
      textNode.parentElement?.isContentEditable === true &&
      start >= (isChromiumEngine() && hasNodeBeforeInLine(textNode) ? 1 : 0) &&
      start < end &&
      end <= textNode.length &&
      !textNode.data.slice(start, end).includes(EDITOR_CARET_TEXT)
    );
  }

  // Ends composition state when the browser shows that it has no composition
  // left but compositionend never came, for example after the composing text
  // was replaced underneath the keyboard. Otherwise later input would bypass
  // the editor, and the page would keep blocking undo for a composition.
  endLostComposition() {
    if (this.editor.isComposing()) {
      this.editor.update(
        () => {
          $setCompositionKey(null);
        },
        { discrete: true },
      );
    }
    this.handleCompositionEnd();
  }

  // Lexical answers a composition start by inserting a character for the first
  // typed letter to replace. An Android keyboard also starts a composition on a
  // word that is already there, for example after each Backspace. Nothing
  // replaced the character then, and it stayed in the text. Leave the text
  // alone until the keyboard changes it.
  handleCompositionStartCapture(event) {
    // A composition that replaces a selection carries the selected text.
    this.isUneditedComposition = isAndroidKeyboard() && !event.data;
    const range = isAndroidKeyboard()
      ? getSelectionRange(this.refs.editor)
      : undefined;
    this.isSelectionComposition =
      this.isUneditedComposition && range?.collapsed === false;
    if (range?.collapsed === false && !this.isUneditedComposition) {
      // Lexical keeps its placeholder in front of the typed text when the user
      // selected backward. A new selection of the same range is forward.
      setSelectionFromRange(this.refs.editor, range.cloneRange());
    }
    if (this.isUneditedComposition) {
      event.stopImmediatePropagation();
      this.handleCompositionStart();
    }
  }

  // Lexical's composition start, delayed until the keyboard changes the text.
  prepareCompositionEdit({ isInsertion }) {
    this.editor.update(
      () => {
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) {
          return;
        }

        const { anchor } = selection;
        const anchorNode = anchor.getNode();
        $setCompositionKey(anchor.key);
        const isInMatchingText =
          $isEditableText(anchorNode) &&
          anchorNode.getFormat() === selection.format &&
          anchorNode.getStyle() === selection.style;
        if (isInMatchingText) {
          return;
        }

        if (isInsertion && selection.isCollapsed()) {
          this.editor.dispatchCommand(
            CONTROLLED_TEXT_INSERTION_COMMAND,
            EDITOR_CARET_TEXT,
          );
          return;
        }

        // A changed word keeps its formatting. After the editor itself placed
        // the caret, the selection can have other formatting than the text.
        // Lexical then inserts the text again or ignores the deletion.
        $useFormattingOfAnchor(selection);
      },
      { discrete: true },
    );
  }

  handleCompositionEndCapture(event) {
    // The editor has already applied the text and ended the composition.
    if (this.discardedInput?.element.isConnected) {
      event.stopImmediatePropagation();
      return;
    }

    // The user can move the caret while a word is marked, or select other text
    // while a word is marked or composed. Lexical would put the selection back
    // on the word.
    const range = isAndroidKeyboard()
      ? getSelectionRange(this.refs.editor)
      : undefined;
    if (!this.isUneditedComposition && range?.collapsed !== false) {
      return;
    }

    const selection = range
      ? this.refs.editor.getRootNode().getSelection()
      : undefined;
    const { anchorNode, anchorOffset, focusNode, focusOffset } =
      selection ?? {};
    this.isUneditedComposition = false;
    event.stopImmediatePropagation();
    this.endLostComposition();
    if (
      selection &&
      (selection.anchorNode !== anchorNode ||
        selection.anchorOffset !== anchorOffset ||
        selection.focusNode !== focusNode ||
        selection.focusOffset !== focusOffset)
    ) {
      // The end of the composition can shorten the text of its line.
      const clampOffset = (node, offset) =>
        Math.min(offset, node.length ?? node.childNodes.length);
      selection.setBaseAndExtent(
        anchorNode,
        clampOffset(anchorNode, anchorOffset),
        focusNode,
        clampOffset(focusNode, focusOffset),
      );
    }
  }

  handleCompositionStart() {
    this.invalidatePendingFocusRestore();
    this.isComposing = true;
    this.hideSelectionPopover();
    this.dispatchEvent(
      new CustomEvent("composition-state-changed", {
        detail: {
          isComposing: true,
        },
        bubbles: true,
      }),
    );
  }

  handleCompositionEnd() {
    this.isComposing = false;
    this.dispatchEvent(
      new CustomEvent("composition-state-changed", {
        detail: {
          isComposing: false,
        },
        bubbles: true,
      }),
    );
  }

  handleMentionMenuMouseDown(event) {
    event.preventDefault();
    event.stopPropagation();
  }

  handleMentionMenuItemClick(event) {
    const index = Number(event.detail?.index);
    if (!Number.isInteger(index)) {
      return;
    }

    this.selectMentionByIndex(index);
  }

  handleMentionMenuClose() {
    if (!this.state.mentionMenu.isOpen) {
      return;
    }

    const activeTriggerState = this.getActiveMentionTriggerState();
    const triggerState = activeTriggerState ?? { ...this.state.mentionMenu };

    this.dismissMentionTrigger(triggerState);
    this.closeMentionMenu();
    this.restoreMentionTriggerSelection(triggerState);
  }

  // The open menu has the focus, so the text doesn't get this key. Backspace
  // closes the menu and deletes the character before the caret, first the "/".
  handleMentionMenuKeyDown(event) {
    if (event.key !== "Backspace" || !this.state.mentionMenu.isOpen) {
      return;
    }

    event.preventDefault();
    const nativeSelection = this.getMentionTriggerSelectionSnapshot(
      this.getActiveMentionTriggerState() ?? this.state.mentionMenu,
    );
    this.handleMentionMenuClose();
    if (nativeSelection) {
      this.handleBackspaceDelete({ nativeSelection });
    }
  }

  applyTextStyleIdToSelection(textStyleId) {
    if (!textStyleId) {
      return;
    }

    if (this.referenceMenuTarget?.nodeKey) {
      this.applyTextStyleIdToReference(
        this.referenceMenuTarget.nodeKey,
        textStyleId,
      );
      this.clearPendingRichTextSelection();
      return;
    }

    this.pendingChangeReason = "text";
    this.editor.update(
      () => {
        this.restorePendingSelectionSnapshot();
        const selection = $getSelection();
        if (!$isRangeSelection(selection) || selection.isCollapsed()) {
          return;
        }

        $patchStyleText(selection, {
          "--rvn-text-style-id": textStyleId,
        });
      },
      { discrete: true },
    );
    this.pendingSelectionSnapshot = undefined;
  }

  removeTextStyleIdFromSelection() {
    if (this.referenceMenuTarget?.nodeKey) {
      this.removeTextStyleIdFromReference(this.referenceMenuTarget.nodeKey);
      this.clearPendingRichTextSelection();
      return;
    }

    this.pendingChangeReason = "text";
    this.editor.update(
      () => {
        this.restorePendingSelectionSnapshot();
        const selection = $getSelection();
        if (!$isRangeSelection(selection) || selection.isCollapsed()) {
          return;
        }

        $patchStyleText(selection, {
          "--rvn-text-style-id": null,
        });
      },
      { discrete: true },
    );
    this.pendingSelectionSnapshot = undefined;
  }

  applyFuriganaToSelection({ text, textStyleId } = {}) {
    const furiganaText = normalizeSingleLineText(text).trim();
    if (!furiganaText || !textStyleId) {
      return;
    }

    if (this.referenceMenuTarget?.nodeKey) {
      this.applyFuriganaToReference(this.referenceMenuTarget.nodeKey, {
        text: furiganaText,
        textStyleId,
      });
      this.clearPendingRichTextSelection();
      return;
    }

    this.pendingChangeReason = "text";
    this.editor.update(
      () => {
        this.restorePendingSelectionSnapshot();
        const selection = $getSelection();
        if (!$isRangeSelection(selection) || selection.isCollapsed()) {
          return;
        }

        $patchStyleText(selection, {
          [FURIGANA_TEXT_PROPERTY]: encodeURIComponent(furiganaText),
          [FURIGANA_TEXT_STYLE_ID_PROPERTY]: encodeURIComponent(textStyleId),
        });
      },
      { discrete: true },
    );

    this.clearPendingRichTextSelection();
  }

  removeFuriganaFromSelection() {
    if (this.referenceMenuTarget?.nodeKey) {
      this.removeFuriganaFromReference(this.referenceMenuTarget.nodeKey);
      this.clearPendingRichTextSelection();
      return;
    }

    this.pendingChangeReason = "text";
    this.editor.update(
      () => {
        this.restorePendingSelectionSnapshot();
        const selection = $getSelection();
        if (!$isRangeSelection(selection) || selection.isCollapsed()) {
          return;
        }

        $patchStyleText(selection, {
          [FURIGANA_TEXT_PROPERTY]: null,
          [FURIGANA_TEXT_STYLE_ID_PROPERTY]: null,
        });
      },
      { discrete: true },
    );

    this.clearPendingRichTextSelection();
  }

  clearPendingRichTextSelection() {
    this.furiganaDialogIsPending = false;
    this.pendingSelectionSnapshot = undefined;
    this.referenceMenuTarget = undefined;
    this.selectionMenuIsOpen = false;

    if (this.refs.selectionMenu) {
      this.refs.selectionMenu.open = false;
      this.refs.selectionMenu.render?.();
    }
  }

  restorePendingSelectionSnapshot() {
    const snapshot = this.pendingSelectionSnapshot;
    if (!snapshot?.lineId) {
      return;
    }

    const lineKey = this.lineKeyById.get(snapshot.lineId);
    const lineNode = lineKey ? $getNodeByKey(lineKey) : undefined;
    if (!lineNode) {
      return;
    }

    applySelectionToLineNode(lineNode, snapshot);
  }

  selectSnapshot(snapshot) {
    if (!snapshot?.lineId) {
      return;
    }

    this.editor.update(
      () => {
        const lineKey = this.lineKeyById.get(snapshot.lineId);
        const lineNode = lineKey ? $getNodeByKey(lineKey) : undefined;
        if (!lineNode) {
          return;
        }

        applySelectionToLineNode(lineNode, snapshot);
      },
      { discrete: true },
    );
  }

  getRichTextStateForSelectionSnapshot(snapshot) {
    const richTextState = {
      textStyleId: undefined,
      furigana: undefined,
    };
    if (!snapshot?.lineId || snapshot.start === snapshot.end) {
      return richTextState;
    }

    return this.editor.getEditorState().read(() => {
      const lineKey = this.lineKeyById.get(snapshot.lineId);
      const lineNode = lineKey ? $getNodeByKey(lineKey) : undefined;
      if (!lineNode) {
        return richTextState;
      }

      let offset = 0;
      const collectRichTextState = (node) => {
        if ($isElementNode(node)) {
          for (const childNode of node.getChildren()) {
            collectRichTextState(childNode);
          }

          return;
        }

        const length = getLexicalTextLength(node);
        const start = offset;
        const end = offset + length;
        offset = end;

        if (end <= snapshot.start || start >= snapshot.end) {
          return;
        }

        if (!$isTextNode(node) || $isMentionNode(node)) {
          return;
        }

        richTextState.textStyleId ??= getTextStyleIdFromNode(node);
        richTextState.furigana ??= getFuriganaFromNode(node);
      };

      collectRichTextState(lineNode);
      return richTextState;
    });
  }

  getRichTextMenuItems(richTextState = {}) {
    const {
      addTextStyle,
      editTextStyle,
      removeTextStyle,
      addRubyText,
      editRubyText,
      removeRubyText,
    } = this.state.menuLabels;
    const hasTextStyle = !!richTextState.textStyleId;
    const hasFurigana = !!richTextState.furigana;
    const items = [
      {
        id: hasTextStyle ? "edit-text-style" : "add-text-style",
        type: "item",
        label: hasTextStyle ? editTextStyle : addTextStyle,
      },
      {
        id: hasFurigana ? "edit-furigana" : "add-furigana",
        type: "item",
        label: hasFurigana ? editRubyText : addRubyText,
      },
    ];

    if (hasTextStyle) {
      items.push({
        id: "remove-text-style",
        type: "item",
        label: removeTextStyle,
      });
    }

    if (hasFurigana) {
      items.push({
        id: "remove-furigana",
        type: "item",
        label: removeRubyText,
      });
    }

    return items;
  }

  getTextStyleMenuItems() {
    if (this.state.textStyles.length === 0) {
      return [
        {
          id: "no-text-styles",
          type: "item",
          label: this.state.menuLabels.noTextStyles,
          disabled: true,
        },
      ];
    }

    return this.state.textStyles.map((textStyle) => ({
      id: `text-style:${textStyle.id}`,
      type: "item",
      label: textStyle.name || textStyle.id,
      textStyleId: textStyle.id,
    }));
  }

  showTextStyleSelectionMenu() {
    const menu = this.refs.selectionMenu;
    if (!menu) {
      return;
    }

    menu.items = this.getTextStyleMenuItems();
    menu.x = this.selectionMenuPosition.x;
    menu.y = this.selectionMenuPosition.y;
    menu.place = "bs";
    menu.open = true;
    menu.render?.();
  }

  showSelectionPopover(event, { selectionSnapshot } = {}) {
    const menu = this.refs.selectionMenu;
    if (!menu) {
      return;
    }

    this.selectionMenuIsOpen = true;
    this.referenceMenuTarget = undefined;
    // WebKit can update the native range before Lexical's selection catches up.
    this.pendingSelectionSnapshot =
      selectionSnapshot ??
      this.getNativeLineSelectionContext() ??
      this.getCurrentSelectionSnapshot();

    const richTextState = this.getRichTextStateForSelectionSnapshot(
      this.pendingSelectionSnapshot,
    );

    this.selectionMenuPosition = {
      x: String(event.clientX),
      y: String(event.clientY),
    };

    menu.items = this.getRichTextMenuItems(richTextState);
    menu.x = this.selectionMenuPosition.x;
    menu.y = this.selectionMenuPosition.y;
    menu.place = "bs";
    menu.open = true;
    menu.render?.();
  }

  handleSelectionMenuMouseDown(event) {
    event.preventDefault();
    event.stopPropagation();
  }

  handleSelectionMenuItemClick(event) {
    const item = event.detail?.item || {};
    const action = event.detail?.id ?? item.id;

    if (action === "change-reference") {
      this.showReferenceVariableSelectionMenu();
      return;
    }

    if (item.referenceResourceId) {
      const nodeKey = this.referenceMenuTarget?.nodeKey;
      this.replaceReferenceNode(nodeKey, item.referenceResourceId);
      this.hideSelectionPopover();
      this.focus({ preventScroll: true });
      return;
    }

    if (action === "remove-reference") {
      const nodeKey = this.referenceMenuTarget?.nodeKey;
      this.removeReferenceNode(nodeKey);
      this.hideSelectionPopover();
      this.focus({ preventScroll: true });
      return;
    }

    if (action === "add-text-style" || action === "edit-text-style") {
      this.showTextStyleSelectionMenu();
      return;
    }

    if (action === "add-furigana" || action === "edit-furigana") {
      this.requestFuriganaDialog();
      return;
    }

    if (item.textStyleId) {
      this.applyTextStyleIdToSelection(item.textStyleId);
    }

    if (action === "remove-text-style") {
      this.removeTextStyleIdFromSelection();
    }

    if (action === "remove-furigana") {
      this.removeFuriganaFromSelection();
    }

    this.hideSelectionPopover();
    this.focus({ preventScroll: true });
  }

  handleSelectionMenuClose() {
    if (this.furiganaDialogIsPending) {
      if (this.refs.selectionMenu) {
        this.refs.selectionMenu.open = false;
        this.refs.selectionMenu.render?.();
      }
      return;
    }

    this.hideSelectionPopover();
  }

  requestFuriganaDialog() {
    if (this.referenceMenuTarget?.nodeKey) {
      this.requestReferenceFuriganaDialog();
      return;
    }

    const snapshot =
      this.pendingSelectionSnapshot ?? this.getCurrentSelectionSnapshot();
    if (!snapshot || snapshot.start === snapshot.end) {
      this.hideSelectionPopover();
      return;
    }

    this.pendingSelectionSnapshot = snapshot;
    this.furiganaDialogIsPending = true;
    this.selectionMenuIsOpen = false;

    if (this.refs.selectionMenu) {
      this.refs.selectionMenu.open = false;
      this.refs.selectionMenu.render?.();
    }

    const furigana =
      this.getRichTextStateForSelectionSnapshot(snapshot).furigana ?? {};
    this.dispatchEvent(
      new CustomEvent("furigana-dialog-request", {
        detail: {
          furigana,
          defaultTextStyleId:
            furigana.textStyleId ?? this.state.textStyles[0]?.id ?? "",
          textStyles: this.state.textStyles,
        },
        bubbles: true,
      }),
    );
  }

  requestReferenceFuriganaDialog() {
    const nodeKey = this.referenceMenuTarget?.nodeKey;
    if (!nodeKey) {
      this.hideSelectionPopover();
      return;
    }

    this.furiganaDialogIsPending = true;
    this.selectionMenuIsOpen = false;

    if (this.refs.selectionMenu) {
      this.refs.selectionMenu.open = false;
      this.refs.selectionMenu.render?.();
    }

    const richTextState = this.getReferenceRichTextState(nodeKey);
    const furigana = richTextState.furigana ?? {};
    this.dispatchEvent(
      new CustomEvent("furigana-dialog-request", {
        detail: {
          furigana,
          defaultTextStyleId:
            furigana.textStyleId ?? this.state.textStyles[0]?.id ?? "",
          textStyles: this.state.textStyles,
        },
        bubbles: true,
      }),
    );
  }

  hideSelectionPopover() {
    this.selectionMenuIsOpen = false;
    this.pendingSelectionSnapshot = undefined;
    this.referenceMenuTarget = undefined;
    this.furiganaDialogIsPending = false;

    if (this.refs.selectionMenu) {
      this.refs.selectionMenu.open = false;
      this.refs.selectionMenu.render?.();
    }
  }

  getLineSelectionContext({ preferNative = false, nativeRange } = {}) {
    const nativeContext = preferNative
      ? this.getLineSelectionContextFromNative(nativeRange)
      : undefined;
    if (nativeContext) {
      return nativeContext;
    }

    const lexicalContext = this.editor.getEditorState().read(() => {
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) {
        return undefined;
      }

      const lineNode = this.getLineNodeFromSelection(selection);
      if (!lineNode) {
        return undefined;
      }

      const lineMeta = this.lineMetaByKey.get(lineNode.getKey());
      if (!lineMeta) {
        return undefined;
      }

      return {
        lineKey: lineNode.getKey(),
        lineId: lineMeta.id,
        selection: getSelectionOffsets(lineNode, selection),
        lineContent: this.serializeLineContent(lineNode),
      };
    });

    return (
      lexicalContext ?? this.getLineSelectionContextFromNative(nativeRange)
    );
  }

  getLineSelectionContextFromNative(nativeRange) {
    const nativeSelection = this.getNativeLineSelectionContext(nativeRange);
    return this.getLineSelectionContextFromLineSelection(nativeSelection);
  }

  getLineSelectionContextFromLineSelection(lineSelection) {
    if (!lineSelection?.lineId) {
      return undefined;
    }

    const selectionStart = lineSelection.start ?? lineSelection.offset;
    const selectionEnd =
      lineSelection.end ?? lineSelection.start ?? lineSelection.offset;
    if (
      typeof selectionStart !== "number" ||
      typeof selectionEnd !== "number"
    ) {
      return undefined;
    }

    const nativeSelection = {
      lineId: lineSelection.lineId,
      start: selectionStart,
      end: selectionEnd,
    };
    if (!nativeSelection?.lineId) {
      return undefined;
    }

    const lineKey = this.lineKeyById.get(nativeSelection.lineId);
    if (!lineKey) {
      return undefined;
    }

    return this.editor.getEditorState().read(() => {
      const lineNode = $getNodeByKey(lineKey);
      const lineMeta = this.lineMetaByKey.get(lineKey);
      if (!lineNode || !lineMeta) {
        return undefined;
      }

      return {
        lineKey,
        lineId: lineMeta.id,
        selection: {
          start: nativeSelection.start,
          end: nativeSelection.end,
        },
        lineContent: this.serializeLineContent(lineNode),
      };
    });
  }

  getLineNodeFromSelection(selection) {
    if (!$isRangeSelection(selection)) {
      return undefined;
    }

    const root = $getRoot();
    let node = selection.anchor.getNode();
    if (node === root) {
      return undefined;
    }

    while (node?.getParent?.() && node.getParent() !== root) {
      node = node.getParent();
    }

    if (!node || node === root || node.getParent?.() !== root) {
      return undefined;
    }

    return node;
  }

  getCurrentSelectionSnapshot() {
    const context = this.getLineSelectionContext();
    if (context) {
      return {
        lineId: context.lineId,
        start: context.selection.start,
        end: context.selection.end,
      };
    }

    const lineId = this.state.selectedLineId || this.state.lines[0]?.id;
    if (!lineId) {
      return undefined;
    }

    return {
      lineId,
      start: 0,
      end: 0,
    };
  }

  mergeExternalLineMetadata(nextLines = []) {
    const externalLinesById = new Map();
    for (const line of cloneSceneEditorLines(nextLines)) {
      if (line?.id) {
        externalLinesById.set(line.id, line);
      }
    }

    const mergedLines = cloneSceneEditorLines(this.state.lines).map((line) => {
      const externalLine = externalLinesById.get(line.id);
      if (!externalLine) {
        return line;
      }

      const mergedLine = cloneSceneEditorLine(externalLine);
      setLineDialogueContent(mergedLine, getLineDialogueContent(line));
      return mergedLine;
    });

    this.state.lines = mergedLines;

    for (const line of mergedLines) {
      const lineKey = this.lineKeyById.get(line.id);
      if (!lineKey) {
        continue;
      }

      this.lineMetaByKey.set(lineKey, createLineMeta(line));
    }

    this.scheduleRender();
  }

  serializeLineContent(lineNode) {
    const content = [];
    collectContentItemsFromNode(lineNode, content);
    return ensureContentArray(content);
  }

  reconcileLineMetaMap(editorState = this.editor.getEditorState()) {
    editorState.read(() => {
      const root = $getRoot();
      const nextMetaByKey = new Map();
      const nextLineKeyById = new Map();

      for (const childNode of root.getChildren()) {
        const childKey = childNode.getKey();
        let lineMeta = this.lineMetaByKey.get(childKey);
        if (!lineMeta) {
          const previousSibling = childNode.getPreviousSibling();
          const nextSibling = childNode.getNextSibling();
          const previousMeta = previousSibling
            ? nextMetaByKey.get(previousSibling.getKey()) ||
              this.lineMetaByKey.get(previousSibling.getKey())
            : undefined;
          const nextMeta = nextSibling
            ? this.lineMetaByKey.get(nextSibling.getKey())
            : undefined;
          const templateMeta = previousMeta || nextMeta;

          lineMeta = createNewLineMeta(templateMeta);
        }

        nextMetaByKey.set(childKey, lineMeta);
        nextLineKeyById.set(lineMeta.id, childKey);
      }

      this.lineMetaByKey = nextMetaByKey;
      this.lineKeyById = nextLineKeyById;
    });
  }

  readEditorSnapshot(editorState = this.editor.getEditorState()) {
    this.reconcileLineMetaMap(editorState);
    return editorState.read(() => {
      const root = $getRoot();
      const selection = $getSelection();
      const lines = [];
      let selectedLineId = this.state.selectedLineId;

      for (const childNode of root.getChildren()) {
        const lineMeta = this.lineMetaByKey.get(childNode.getKey());
        if (!lineMeta) {
          continue;
        }

        lines.push(this.createPersistableLine(lineMeta, childNode));
      }

      let lexicalSelectedLineId;
      if ($isRangeSelection(selection)) {
        const selectedLineNode = this.getLineNodeFromSelection(selection);
        lexicalSelectedLineId = this.lineMetaByKey.get(
          selectedLineNode?.getKey(),
        )?.id;
      }
      selectedLineId = lexicalSelectedLineId ?? selectedLineId;

      const activeFormats = {
        bold: $isRangeSelection(selection)
          ? selection.hasFormat("bold")
          : false,
        italic: $isRangeSelection(selection)
          ? selection.hasFormat("italic")
          : false,
        underline: $isRangeSelection(selection)
          ? selection.hasFormat("underline")
          : false,
        accent:
          $isRangeSelection(selection) &&
          $getSelectionStyleValueForProperty(selection, "color", "") ===
            ACCENT_FILL,
      };
      const lexicalMentionTrigger = $isRangeSelection(selection)
        ? getMentionTriggerFromTextNode(
            selection.anchor.getNode(),
            selection.anchor.offset,
            { source: "lexical" },
          )
        : undefined;
      const mentionTrigger = lexicalMentionTrigger
        ? {
            ...lexicalMentionTrigger,
            lineId: selectedLineId,
          }
        : undefined;

      return {
        lines,
        selectedLineId,
        activeFormats,
        mentionTrigger,
      };
    });
  }

  getLinesSnapshot() {
    return cloneSceneEditorLines(this.readEditorSnapshot().lines);
  }

  hasLine(lineId) {
    return this.lineKeyById.has(lineId);
  }

  getSelectedLineIdSnapshot() {
    // In block mode the highlighted line is the selection. Lexical's range
    // selection is only the text caret and can still be on an earlier line.
    if (this.state.mode === "block" && this.state.selectedLineId) {
      return this.state.selectedLineId;
    }

    return this.readEditorSnapshot().selectedLineId;
  }

  createPersistableLine(lineMeta, lineNode) {
    const line = createLineMeta(lineMeta);
    setLineDialogueContent(line, this.serializeLineContent(lineNode));
    return line;
  }

  getReferenceLabel(resourceId) {
    const target = this.state.mentionTargets.find(
      (item) => item.id === resourceId,
    );
    return target?.label ?? resourceId;
  }

  refreshReferenceLabels() {
    if (!this.isConnected || !this.refs.editor || this.isComposing) {
      return;
    }

    const lines = this.readEditorSnapshot().lines;
    if (!hasReferenceContent(lines)) {
      return;
    }

    this.loadLines(lines, {
      emitChange: false,
      restoreSelection: this.getCurrentSelectionSnapshot(),
    });
  }

  createNodesFromContent(content) {
    return createLexicalNodesFromContent(content, {
      resolveReferenceLabel: (resourceId) => this.getReferenceLabel(resourceId),
    });
  }

  appendParagraphContent(lineNode, content) {
    const nodes = this.createNodesFromContent(content);
    if (nodes.length > 0) {
      lineNode.append(...nodes);
      if (doesContentEndWithReference(content)) {
        lineNode.append($createTextNode(EDITOR_CARET_TEXT));
      }
      return;
    }

    lineNode.append($createTextNode(EDITOR_CARET_TEXT));
  }

  loadLines(lines, { emitChange = false, restoreSelection } = {}) {
    const nextLines = cloneSceneEditorLines(lines);
    this.isApplyingExternalLines = emitChange !== true;
    // Loading a scene must not open the software keyboard. Keep the logical
    // line selection without moving the browser caret into the editor.
    const preventFocus = isTouchInputMode() && !this.isEditorActiveElement();

    this.editor.update(
      () => {
        // Rebuilding replaces any composing text, so the browser's composition
        // ends without a compositionend. A composition key left on a new node
        // would keep Lexical's selection from following later taps.
        $setCompositionKey(null);
        const root = $getRoot();
        root.clear();
        this.lineMetaByKey.clear();
        this.lineKeyById.clear();

        const workingLines =
          nextLines.length > 0
            ? nextLines
            : [
                {
                  id: generateId(),
                  sectionId: undefined,
                  actions: {
                    dialogue: {
                      content: createEmptyContent(),
                    },
                  },
                },
              ];

        const targetLineId =
          restoreSelection?.lineId ||
          this.state.selectedLineId ||
          workingLines[0]?.id;
        let targetLineNode;

        for (const line of workingLines) {
          const paragraphNode = $createParagraphNode();
          this.appendParagraphContent(
            paragraphNode,
            getLineDialogueContent(line),
          );
          root.append(paragraphNode);

          const meta = createLineMeta(line);
          this.lineMetaByKey.set(paragraphNode.getKey(), meta);
          this.lineKeyById.set(meta.id, paragraphNode.getKey());

          if (meta.id === targetLineId) {
            targetLineNode = paragraphNode;
          }
        }

        if (targetLineNode) {
          applySelectionToLineNode(targetLineNode, {
            lineId: targetLineId,
            start: restoreSelection?.start ?? 0,
            end: restoreSelection?.end ?? restoreSelection?.start ?? 0,
          });
        }
      },
      {
        discrete: true,
        tag: preventFocus ? "skip-dom-selection" : undefined,
      },
    );

    requestAnimationFrame(() => {
      this.isApplyingExternalLines = false;
    });
  }

  splitCurrentLine({ nativeRange } = {}) {
    this.invalidatePendingFocusRestore();
    const rangeContext = this.getNativeLineRangeSelectionContext(nativeRange);
    if (rangeContext?.isMultiLine) {
      this.replaceNativeLineRangeSelectionWithParagraphBreak(rangeContext);
      return;
    }

    const context = this.getLineSelectionContext({
      preferNative: true,
      nativeRange,
    });
    if (!context) {
      return;
    }

    const lineMeta = this.lineMetaByKey.get(context.lineKey);
    if (!lineMeta) {
      return;
    }

    const { before, after } = splitContentRange(
      context.lineContent,
      context.selection.start,
      context.selection.end,
    );
    const newLineId = generateId();
    this.pendingChangeReason = "structure";
    this.pendingFocusTarget = {
      lineId: newLineId,
      cursorPosition: 0,
    };
    if (isIOSKeyboard()) {
      // A letter can arrive before the page restores the caret, which would
      // then move back in front of it. The split already placed it.
      this.pendingFocusTarget.skipPageRestore = true;
    }
    let didSplit = false;

    this.editor.update(
      () => {
        const lineNode = $getNodeByKey(context.lineKey);
        if (!lineNode) {
          return;
        }

        lineNode.clear();
        this.appendParagraphContent(lineNode, before);

        const nextLineNode = $createParagraphNode();
        this.appendParagraphContent(nextLineNode, after);
        lineNode.insertAfter(nextLineNode);

        this.lineMetaByKey.set(nextLineNode.getKey(), {
          ...createNewLineMeta(lineMeta),
          id: newLineId,
        });
        this.lineKeyById.set(newLineId, nextLineNode.getKey());
        nextLineNode.selectStart();
        didSplit = true;

        const selection = $getSelection();
        if ($isRangeSelection(selection) && getContentLength(after) === 0) {
          clearSelectionTextFormatting(selection);
        }
      },
      { discrete: true },
    );

    if (!didSplit) {
      this.pendingFocusTarget = undefined;
      this.pendingChangeReason = "text";
      return;
    }

    this.state.selectedLineId = newLineId;
    this.scheduleRender();
    if (this.canDispatchDomEvents()) {
      this.dispatchSelectedLineChanged(newLineId, {
        cursorPosition: 0,
        isCollapsed: true,
        mode: "text-editor",
      });
    }

    const focusRestoreSequenceId = this.focusRestoreSequenceId;
    requestAnimationFrame(() => {
      if (this.focusRestoreSequenceId !== focusRestoreSequenceId) {
        return;
      }

      if (isIOSKeyboard()) {
        this.scrollLineIntoView({ lineId: newLineId });
        return;
      }

      const nextLineKey = this.lineKeyById.get(newLineId);
      if (!nextLineKey) {
        return;
      }

      this.editor.update(
        () => {
          const nextLineNode = $getNodeByKey(nextLineKey);
          nextLineNode?.selectStart();

          const selection = $getSelection();
          if (
            nextLineNode &&
            $isRangeSelection(selection) &&
            getContentLength(this.serializeLineContent(nextLineNode)) === 0
          ) {
            clearSelectionTextFormatting(selection);
          }
        },
        { discrete: true },
      );

      this.scrollLineIntoView({
        lineId: newLineId,
      });
      const didFocus = this.focusLine({
        lineId: newLineId,
        cursorPosition: 0,
      });
      this.state.selectedLineId = newLineId;
      this.scheduleRender();
      if (didFocus && this.canDispatchDomEvents()) {
        this.dispatchSelectedLineChanged(newLineId, {
          cursorPosition: 0,
          isCollapsed: true,
          mode: "text-editor",
        });
      }
    });
  }

  replaceNativeLineRangeSelectionWithParagraphBreak(rangeContext = {}) {
    if (!rangeContext?.isMultiLine) {
      return false;
    }

    const startLineKey = rangeContext.startLineKey;
    const endLineKey = rangeContext.endLineKey;
    const startLineMeta = this.lineMetaByKey.get(startLineKey);
    if (!startLineMeta || !endLineKey) {
      return false;
    }

    const newLineId = generateId();
    this.pendingChangeReason = "structure";
    this.pendingFocusTarget = {
      lineId: newLineId,
      cursorPosition: 0,
    };
    if (isIOSKeyboard()) {
      this.pendingFocusTarget.skipPageRestore = true;
    }
    let didReplace = false;

    this.editor.update(
      () => {
        const startLineNode = $getNodeByKey(startLineKey);
        const endLineNode = $getNodeByKey(endLineKey);
        if (!startLineNode || !endLineNode) {
          return;
        }

        const startContent = this.serializeLineContent(startLineNode);
        const endContent = this.serializeLineContent(endLineNode);
        const { before } = splitContentRange(
          startContent,
          rangeContext.startOffset,
          rangeContext.startOffset,
        );
        const { after } = splitContentRange(
          endContent,
          rangeContext.endOffset,
          rangeContext.endOffset,
        );

        startLineNode.clear();
        this.appendParagraphContent(startLineNode, before);
        this.removeLineNodesAfterStartThroughEnd({
          startLineNode,
          endLineKey,
        });

        const nextLineNode = $createParagraphNode();
        this.appendParagraphContent(nextLineNode, after);
        startLineNode.insertAfter(nextLineNode);

        this.lineMetaByKey.set(nextLineNode.getKey(), {
          ...createNewLineMeta(startLineMeta),
          id: newLineId,
        });
        this.lineKeyById.set(newLineId, nextLineNode.getKey());
        nextLineNode.selectStart();
        didReplace = true;

        const selection = $getSelection();
        if ($isRangeSelection(selection) && getContentLength(after) === 0) {
          clearSelectionTextFormatting(selection);
        }
      },
      { discrete: true },
    );

    if (!didReplace) {
      this.pendingFocusTarget = undefined;
      this.pendingChangeReason = "text";
      return false;
    }

    this.state.selectedLineId = newLineId;
    this.scheduleRender();
    if (this.canDispatchDomEvents()) {
      this.dispatchSelectedLineChanged(newLineId, {
        cursorPosition: 0,
        isCollapsed: true,
        mode: "text-editor",
      });
    }

    if (isIOSKeyboard()) {
      return true;
    }

    requestAnimationFrame(() => {
      this.focusLine({
        lineId: newLineId,
        cursorPosition: 0,
      });
    });

    return true;
  }

  // Backspace from the start of the first line. Lexical removes that line,
  // actions included, when the caret finds it empty or starting with spaces,
  // or when deleting a selection leaves it empty. Keep the line: a caret there
  // has nothing before it, and a selection loses only its text. Runs inside an
  // editor update.
  deleteBackwardFromFirstLineStart() {
    const nativeSelection = this.getNativeLineSelectionContext();
    const nativeLineRangeSelection = nativeSelection?.lineId
      ? undefined
      : this.getNativeLineRangeSelectionContext();
    const start = nativeLineRangeSelection
      ? {
          lineId: nativeLineRangeSelection.startLineId,
          offset: nativeLineRangeSelection.startOffset,
        }
      : { lineId: nativeSelection?.lineId, offset: nativeSelection?.start };
    const lineNode = $getNodeByKey(this.lineKeyById.get(start.lineId));
    if (start.offset !== 0 || !lineNode || lineNode.getPreviousSibling()) {
      return false;
    }

    if (!nativeLineRangeSelection && nativeSelection.end === 0) {
      return true;
    }

    if (nativeLineRangeSelection?.isMultiLine) {
      this.pendingChangeReason = "structure";
    }
    this.applyNativeLineSelection({
      nativeSelection,
      nativeLineRangeSelection,
    });
    const selection = $getSelection();
    if ($isRangeSelection(selection)) {
      selection.removeText();
    }
    return true;
  }

  // Delete in a first line that has no text. Lexical removes a line left
  // without a text node, which is how deleting all of a line's text leaves
  // it, and the next line takes its place, so the first line's actions are
  // lost. Keep the line and bring the next line's text into it, as Delete does
  // at the end of any other line. Runs inside an editor update.
  deleteForwardFromEmptyFirstLine() {
    const selection = $getSelection();
    if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
      return false;
    }

    const lineNode = this.getLineNodeFromSelection(selection);
    const lineMeta = lineNode
      ? this.lineMetaByKey.get(lineNode.getKey())
      : undefined;
    const nextLineNode = lineNode?.getNextSibling();
    if (
      !lineMeta ||
      !nextLineNode ||
      lineNode.getPreviousSibling() ||
      getContentLength(this.serializeLineContent(lineNode)) > 0
    ) {
      return false;
    }

    const nextLineKey = nextLineNode.getKey();
    const nextLineMeta = this.lineMetaByKey.get(nextLineKey);
    this.pendingChangeReason = "structure";
    lineNode.clear();
    this.appendParagraphContent(
      lineNode,
      this.serializeLineContent(nextLineNode),
    );
    nextLineNode.remove();
    this.lineMetaByKey.delete(nextLineKey);
    if (nextLineMeta) {
      this.lineKeyById.delete(nextLineMeta.id);
    }
    applySelectionToLineNode(lineNode, {
      lineId: lineMeta.id,
      start: 0,
      end: 0,
    });
    return true;
  }

  mergeCurrentLineBackward({ context, nativeSelection } = {}) {
    context = context ?? this.getLineSelectionContext();
    if (
      !context ||
      context.selection.start !== 0 ||
      context.selection.end !== 0
    ) {
      return false;
    }

    if (this.isNativeSelectionAfterLineStart(context, nativeSelection)) {
      return false;
    }

    const currentLineKey = context.lineKey;
    const currentMeta = this.lineMetaByKey.get(currentLineKey);
    if (!currentMeta) {
      return false;
    }

    let previousLineId;
    let cursorPosition = 0;
    this.pendingChangeReason = "structure";
    let didMerge = false;

    this.editor.update(
      () => {
        const currentLineNode = $getNodeByKey(currentLineKey);
        const previousLineNode = currentLineNode?.getPreviousSibling();
        if (!currentLineNode || !previousLineNode) {
          return;
        }

        const previousMeta = this.lineMetaByKey.get(previousLineNode.getKey());
        if (!previousMeta) {
          return;
        }

        previousLineId = previousMeta.id;
        const previousContent = this.serializeLineContent(previousLineNode);
        const mergedContent = appendContentArrays(
          previousContent,
          this.serializeLineContent(currentLineNode),
        );
        cursorPosition = getContentLength(previousContent);

        previousLineNode.clear();
        this.appendParagraphContent(previousLineNode, mergedContent);
        currentLineNode.remove();
        this.lineMetaByKey.delete(currentLineKey);
        this.lineKeyById.delete(currentMeta.id);
        applySelectionToLineNode(previousLineNode, {
          lineId: previousLineId,
          start: cursorPosition,
          end: cursorPosition,
        });
        this.pendingFocusTarget = {
          lineId: previousLineId,
          cursorPosition,
          skipPageRestore: true,
        };
        didMerge = true;
      },
      { discrete: true },
    );

    if (didMerge && previousLineId) {
      this.state.selectedLineId = previousLineId;
      this.scheduleRender();
      if (this.canDispatchDomEvents()) {
        this.dispatchSelectedLineChanged(previousLineId, {
          cursorPosition,
          isCollapsed: true,
          mode: "text-editor",
        });
      }
      this.scheduleFocusTargetRestore({
        lineId: previousLineId,
        cursorPosition,
        skipPageRestore: true,
      });
    }

    return didMerge;
  }

  removeLineNodesAfterStartThroughEnd({ startLineNode, endLineKey } = {}) {
    let lineNode = startLineNode?.getNextSibling?.();

    while (lineNode) {
      const nextLineNode = lineNode.getNextSibling();
      const lineKey = lineNode.getKey();
      const lineMeta = this.lineMetaByKey.get(lineKey);

      this.lineMetaByKey.delete(lineKey);
      if (lineMeta?.id) {
        this.lineKeyById.delete(lineMeta.id);
      }
      lineNode.remove();

      if (lineKey === endLineKey) {
        break;
      }

      lineNode = nextLineNode;
    }
  }

  deleteNativeLineRangeSelection(rangeContext = {}) {
    if (!rangeContext?.isMultiLine) {
      return false;
    }

    const startLineKey = rangeContext.startLineKey;
    const endLineKey = rangeContext.endLineKey;
    let didDelete = false;

    this.pendingChangeReason = "structure";
    this.pendingFocusTarget = {
      lineId: rangeContext.startLineId,
      cursorPosition: rangeContext.startOffset,
      skipPageRestore: true,
    };

    this.editor.update(
      () => {
        const startLineNode = $getNodeByKey(startLineKey);
        const endLineNode = $getNodeByKey(endLineKey);
        if (!startLineNode || !endLineNode) {
          return;
        }

        const startContent = this.serializeLineContent(startLineNode);
        const endContent = this.serializeLineContent(endLineNode);
        const { before } = splitContentRange(
          startContent,
          rangeContext.startOffset,
          rangeContext.startOffset,
        );
        const { after } = splitContentRange(
          endContent,
          rangeContext.endOffset,
          rangeContext.endOffset,
        );
        const mergedContent = appendContentArrays(before, after);

        startLineNode.clear();
        this.appendParagraphContent(startLineNode, mergedContent);
        this.removeLineNodesAfterStartThroughEnd({
          startLineNode,
          endLineKey,
        });
        applySelectionToLineNode(startLineNode, {
          lineId: rangeContext.startLineId,
          start: rangeContext.startOffset,
          end: rangeContext.startOffset,
        });
        didDelete = true;
      },
      { discrete: true },
    );

    if (!didDelete) {
      this.pendingFocusTarget = undefined;
      this.pendingChangeReason = "text";
      return false;
    }

    this.state.selectedLineId = rangeContext.startLineId;
    this.scheduleRender();
    if (this.canDispatchDomEvents()) {
      this.dispatchSelectedLineChanged(rangeContext.startLineId, {
        cursorPosition: rangeContext.startOffset,
        isCollapsed: true,
        mode: "text-editor",
      });
    }
    this.scheduleFocusTargetRestore({
      lineId: rangeContext.startLineId,
      cursorPosition: rangeContext.startOffset,
      skipPageRestore: true,
    });

    return true;
  }

  handlePasteEvent(event) {
    this.invalidatePendingFocusRestore();
    const pastedText =
      event.clipboardData?.getData("text/plain") ??
      event.dataTransfer?.getData("text/plain") ??
      event.data ??
      "";
    const normalizedLines = pastedText.replace(/\r\n?/g, "\n").split("\n");
    const nativeRange = event.getTargetRanges?.()[0];
    const nativeSelection = this.getNativeLineSelectionContext(nativeRange);
    const nativeLineRangeSelection =
      this.getNativeLineRangeSelectionContext(nativeRange);

    if (normalizedLines.length <= 1) {
      this.insertPlainText(pastedText, {
        nativeSelection,
        nativeLineRangeSelection,
      });
      return;
    }

    this.editor.update(
      () => {
        this.applyNativeLineSelection({
          nativeSelection,
          nativeLineRangeSelection,
        });
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) {
          return;
        }
        // Let the range replacement remove every selected scene line first.
        // The remaining suffix belongs after the final pasted paragraph.
        selection.insertText(normalizedLines[0]);
        const currentLineNode = this.getLineNodeFromSelection(selection);
        const lineMeta = this.lineMetaByKey.get(currentLineNode.getKey());
        const offsets = getSelectionOffsets(currentLineNode, selection);
        const { before, after } = splitContentRange(
          this.serializeLineContent(currentLineNode),
          offsets.start,
          offsets.end,
        );
        currentLineNode.clear();
        this.appendParagraphContent(currentLineNode, before);
        this.pendingChangeReason = "structure";

        let insertAfterNode = currentLineNode;
        for (let index = 1; index < normalizedLines.length; index += 1) {
          const isLastLine = index === normalizedLines.length - 1;
          const nextLineNode = $createParagraphNode();
          const pastedContent = ensureContentArray([
            { text: normalizedLines[index] },
          ]);
          this.appendParagraphContent(
            nextLineNode,
            isLastLine
              ? appendContentArrays(pastedContent, after)
              : pastedContent,
          );
          insertAfterNode.insertAfter(nextLineNode);
          insertAfterNode = nextLineNode;
          const nextLineMeta = createNewLineMeta(lineMeta);
          this.lineMetaByKey.set(nextLineNode.getKey(), nextLineMeta);
          this.lineKeyById.set(nextLineMeta.id, nextLineNode.getKey());
          if (isLastLine) {
            // Before the pre-existing suffix, never at the end of the whole line.
            applySelectionToLineNode(nextLineNode, {
              start: getContentLength(pastedContent),
            });
            this.state.selectedLineId = nextLineMeta.id;
          }
        }
      },
      { discrete: true },
    );
  }

  applyNativeLineSelection({ nativeSelection, nativeLineRangeSelection } = {}) {
    if (nativeLineRangeSelection?.isMultiLine) {
      const start = $getNodeByKey(nativeLineRangeSelection.startLineKey);
      const end = $getNodeByKey(nativeLineRangeSelection.endLineKey);
      if (start && end) {
        applySelectionToLineRange(start, end, {
          start: nativeLineRangeSelection.startOffset,
          end: nativeLineRangeSelection.endOffset,
        });
      }
      return;
    }
    const key = this.lineKeyById.get(nativeSelection?.lineId);
    const line = key ? $getNodeByKey(key) : undefined;
    if (line) {
      applySelectionToLineNode(line, nativeSelection);
    }
  }

  insertPlainText(
    text,
    {
      nativeSelection = this.getNativeLineSelectionContext(),
      // A resolved single-line target includes collapsed carets. Only read the
      // live cross-line selection when no single-line target was resolved.
      nativeLineRangeSelection = nativeSelection?.lineId
        ? undefined
        : this.getNativeLineRangeSelectionContext(),
      endComposition = false,
    } = {},
  ) {
    // A delayed Backspace caret recovery must not rewind subsequent input.
    this.invalidatePendingFocusRestore();
    const nextText = String(text ?? "").replace(/\r\n?/g, "\n");
    let didInsert = false;
    this.editor.update(
      () => {
        if (endComposition) {
          $setCompositionKey(null);
        }

        this.applyNativeLineSelection({
          nativeSelection,
          nativeLineRangeSelection,
        });
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) {
          return;
        }
        if (nativeLineRangeSelection?.isMultiLine) {
          this.pendingChangeReason = "structure";
        }

        this.clearEmptyLineInsertionFormatting(selection);

        if (
          $isTextNode(selection.anchor.getNode()) &&
          !this.prepareAndroidInsertion(selection)
        ) {
          $removeInvisibleCharacters(selection);
        }

        selection.insertText(nextText);
        didInsert = true;
      },
      { discrete: true },
    );
    return didInsert;
  }

  // An Android keyboard has already counted an invisible character that is
  // before the caret. Without it, the keyboard's next correction would miss the
  // first letter of the word, so only the ones after the caret go. Returns
  // whether the selection is ready for the insertion.
  prepareAndroidInsertion(selection) {
    if (!isAndroidKeyboard()) {
      return false;
    }
    if (!selection.isCollapsed()) {
      return true;
    }
    if (this.isLineEmptiedByKeyboard) {
      this.isLineEmptiedByKeyboard = false;
      return false;
    }

    const { anchor, focus } = selection;
    const anchorNode = anchor.getNode();
    const text = anchorNode.getTextContent();
    const range = getSelectionRange(this.refs.editor);
    const textNode = this.editor.getElementByKey(anchor.key)?.firstChild;
    if (
      !range?.collapsed ||
      range.startContainer !== textNode ||
      textNode.data !== text
    ) {
      return false;
    }

    const offset = range.startOffset;
    const removeInvisible = (value) => value.replaceAll(EDITOR_CARET_TEXT, "");
    if (
      removeInvisible(text.slice(0, offset)) !==
      removeInvisible(text.slice(0, anchor.offset))
    ) {
      return false;
    }

    anchorNode.setTextContent(
      text.slice(0, offset) + removeInvisible(text.slice(offset)),
    );
    anchor.set(anchor.key, offset, "text");
    focus.set(anchor.key, offset, "text");
    return true;
  }

  clearEmptyLineInsertionFormatting(selection) {
    if (!selection.isCollapsed()) {
      return;
    }

    const lineNode = this.getLineNodeFromSelection(selection);
    if (
      !lineNode ||
      getContentLength(this.serializeLineContent(lineNode)) !== 0
    ) {
      return;
    }

    clearSelectionTextFormatting(selection);
  }

  insertSoftLineBreak({
    nativeSelection = this.getNativeLineSelectionContext(),
    nativeLineRangeSelection = nativeSelection?.lineId
      ? undefined
      : this.getNativeLineRangeSelectionContext(),
  } = {}) {
    this.invalidatePendingFocusRestore();
    const previousSelection = this.editor.getEditorState().read(() => {
      const selection = $getSelection();
      return $isRangeSelection(selection) ? selection.clone() : undefined;
    });
    this.editor.update(
      () => {
        this.applyNativeLineSelection({
          nativeSelection,
          nativeLineRangeSelection,
        });
        if (nativeLineRangeSelection?.isMultiLine) {
          this.pendingChangeReason = "structure";
        }

        // A fresh update can lose the cached selection when WebKit has no DOM
        // range. Keep that fallback only when no current range was resolved.
        let selection = $getSelection();
        if (!$isRangeSelection(selection) && previousSelection) {
          $setSelection(previousSelection);
          selection = previousSelection;
        }
        if (!$isRangeSelection(selection)) {
          return;
        }

        $removeInvisibleCharacters(selection);

        selection.insertLineBreak(false);
      },
      { discrete: true },
    );
  }

  getLineNodeFromNode(node) {
    const root = $getRoot();
    let lineNode = node;

    while (lineNode?.getParent?.() && lineNode.getParent() !== root) {
      lineNode = lineNode.getParent();
    }

    if (!lineNode || lineNode === root || lineNode.getParent?.() !== root) {
      return undefined;
    }

    return lineNode;
  }

  getMentionNodesInLine(lineNode) {
    const mentionNodes = [];

    const visitNode = (node) => {
      if ($isMentionNode(node)) {
        mentionNodes.push(node);
        return;
      }

      if (!$isElementNode(node)) {
        return;
      }

      for (const childNode of node.getChildren()) {
        visitNode(childNode);
      }
    };

    if (lineNode) {
      visitNode(lineNode);
    }

    return mentionNodes;
  }

  getReferenceNodeFromSerializedContentRange(lineNode, start, end = start) {
    if (!lineNode) {
      return undefined;
    }

    const content = this.serializeLineContent(lineNode);
    const lineLength = getContentLength(content);
    const rangeStart = Math.min(Math.max(0, Number(start) || 0), lineLength);
    const rangeEnd = Math.min(
      Math.max(rangeStart, Number(end) || 0),
      lineLength,
    );
    const isCollapsed = rangeStart === rangeEnd;
    const mentionNodes = this.getMentionNodesInLine(lineNode);
    let consumed = 0;
    let referenceIndex = 0;

    for (const item of ensureContentArray(content)) {
      const itemLength = getPlainTextFromContent([item]).length;
      const itemStart = consumed;
      const itemEnd = consumed + itemLength;
      consumed = itemEnd;

      if (!item?.reference) {
        continue;
      }

      const mentionNode = mentionNodes[referenceIndex];
      referenceIndex += 1;
      const isInsideReference =
        isCollapsed && rangeStart > itemStart && rangeStart <= itemEnd;
      const intersectsReference =
        !isCollapsed && rangeStart < itemEnd && rangeEnd > itemStart;
      if (isInsideReference || intersectsReference) {
        return mentionNode;
      }
    }

    return undefined;
  }

  getReferenceNodeBeforeLineOffset(lineNode, offset) {
    return this.getReferenceNodeFromSerializedContentRange(
      lineNode,
      offset,
      offset,
    );
  }

  getReferenceNodeIntersectingLineRange(lineNode, start, end = start) {
    return this.getReferenceNodeFromSerializedContentRange(
      lineNode,
      start,
      end,
    );
  }

  removeReferenceNodeFromBackspace(
    node,
    fallbackLineId,
    fallbackCursorPosition,
  ) {
    const lineNode = this.getLineNodeFromNode(node);
    const lineMeta = lineNode
      ? this.lineMetaByKey.get(lineNode.getKey())
      : undefined;
    const lineId = lineMeta?.id ?? fallbackLineId;
    const offsetResult =
      lineNode && node?.getKey
        ? getLexicalOffsetBeforeNode(lineNode, node.getKey())
        : undefined;
    const cursorPosition = offsetResult?.found
      ? offsetResult.offset
      : Math.max(0, Number(fallbackCursorPosition) || 0);

    this.pendingChangeReason = "text";
    $removeReference(node);
    // The caret moved further than the keyboard expected, so it reads the text
    // again, with its invisible character.
    this.isAfterKeyboardDelete = false;

    if (this.state && lineId) {
      this.state.selectedLineId = lineId;
    }
    this.selectedReferenceNodeKey = undefined;
    this.pendingFocusTarget = lineId
      ? {
          lineId,
          cursorPosition,
        }
      : undefined;

    return {
      lineId,
      cursorPosition,
    };
  }

  handleBackspaceReferenceDelete({ lineId, start, end } = {}) {
    let didHandle = false;
    let focusTarget;

    this.editor.update(
      () => {
        const selection = $getSelection();
        const referenceSelection = getReferenceSelectionInfo(selection);
        const selectedReferenceCandidate = this.selectedReferenceNodeKey
          ? $getNodeByKey(this.selectedReferenceNodeKey)
          : undefined;
        let selectedReferenceNode = $isMentionNode(selectedReferenceCandidate)
          ? selectedReferenceCandidate
          : undefined;
        if (selectedReferenceNode) {
          const selectedReferenceLineNode = this.getLineNodeFromNode(
            selectedReferenceNode,
          );
          const selectedReferenceLineId = selectedReferenceLineNode
            ? this.lineMetaByKey.get(selectedReferenceLineNode.getKey())?.id
            : undefined;
          if (
            lineId &&
            selectedReferenceLineId &&
            selectedReferenceLineId !== lineId
          ) {
            selectedReferenceNode = undefined;
            this.selectedReferenceNodeKey = undefined;
          }
        }

        const wholeSelectedReferenceNode =
          referenceSelection?.isWhole === true
            ? referenceSelection.node
            : undefined;
        const referenceNodeToRemove =
          selectedReferenceNode ?? wholeSelectedReferenceNode;

        if ($isMentionNode(referenceNodeToRemove)) {
          const referenceLineNode = this.getLineNodeFromNode(
            referenceNodeToRemove,
          );
          const referenceLineId = referenceLineNode
            ? this.lineMetaByKey.get(referenceLineNode.getKey())?.id
            : undefined;
          if (lineId && referenceLineId && referenceLineId !== lineId) {
            return;
          }

          focusTarget = this.removeReferenceNodeFromBackspace(
            referenceNodeToRemove,
            lineId,
            start,
          );
          didHandle = true;
          return;
        }

        const lineKey = lineId ? this.lineKeyById.get(lineId) : undefined;
        const lineNode = lineKey ? $getNodeByKey(lineKey) : undefined;

        // On Android, Chromium closes the software keyboard when a delete
        // leaves the caret after a variable, and the tap that opens it again
        // drops a selected variable. Touch editing therefore removes the
        // variable before the caret at once, and leaves a selection with
        // variables in it to be deleted as text.
        if (lineId && isTouchInputMode()) {
          const referenceNode =
            start === end && start > 0
              ? this.getReferenceNodeBeforeLineOffset(lineNode, start)
              : undefined;
          if ($isMentionNode(referenceNode)) {
            focusTarget = this.removeReferenceNodeFromBackspace(
              referenceNode,
              lineId,
              start,
            );
            didHandle = true;
          }
          return;
        }

        // A caret at the line start has no chip before it, even when Lexical
        // places it at the start of a chip.
        const isCaretAtLineStart = start === end && start <= 0;
        if (referenceSelection?.node && !(lineId && isCaretAtLineStart)) {
          this.selectReferenceNodeAsElement(referenceSelection.node);
          didHandle = true;
          return;
        }

        if (!lineId || isCaretAtLineStart) {
          return;
        }

        const referenceNode =
          this.getReferenceNodeIntersectingLineRange(lineNode, start, end) ??
          (start === end
            ? this.getReferenceNodeBeforeLineOffset(lineNode, start)
            : undefined);
        if (!$isMentionNode(referenceNode)) {
          return;
        }

        this.selectReferenceNodeAsElement(referenceNode);
        didHandle = true;
      },
      { discrete: true },
    );

    if (!didHandle) {
      return false;
    }

    if (this.state && lineId) {
      this.state.selectedLineId = lineId;
    }
    this.updateReferenceSelectionMarkers();
    if (typeof requestAnimationFrame === "function") {
      this.scheduleRender();
      if (focusTarget?.lineId) {
        this.scheduleFocusTargetRestore(focusTarget);
      }
    }

    return true;
  }

  getLineContentLength(lineId) {
    if (!lineId || typeof this.editor?.getEditorState !== "function") {
      return undefined;
    }

    return this.editor.getEditorState().read(() => {
      const lineKey = this.lineKeyById.get(lineId);
      const lineNode = lineKey ? $getNodeByKey(lineKey) : undefined;
      if (!lineNode) {
        return undefined;
      }

      return getContentLength(this.serializeLineContent(lineNode));
    });
  }

  handleBackspaceDelete({
    nativeSelection = this.getNativeLineSelectionContext(),
    nativeLineRangeSelection,
  } = {}) {
    const resolvedLineRangeSelection =
      nativeLineRangeSelection ??
      (!nativeSelection?.lineId
        ? this.getNativeLineRangeSelectionContext()
        : undefined);

    if (resolvedLineRangeSelection?.isMultiLine) {
      return this.deleteNativeLineRangeSelection(resolvedLineRangeSelection);
    }
    if (!nativeSelection?.lineId) {
      return false;
    }

    const selectionStart = nativeSelection.start ?? nativeSelection.offset;
    const selectionEnd =
      nativeSelection.end ?? nativeSelection.start ?? nativeSelection.offset;
    if (
      typeof selectionStart !== "number" ||
      typeof selectionEnd !== "number"
    ) {
      return false;
    }

    const lineContentLength = this.getLineContentLength(nativeSelection.lineId);
    const normalizedSelectionStart =
      typeof lineContentLength === "number"
        ? Math.min(Math.max(0, selectionStart), lineContentLength)
        : selectionStart;
    const normalizedSelectionEnd =
      typeof lineContentLength === "number"
        ? Math.min(Math.max(0, selectionEnd), lineContentLength)
        : selectionEnd;
    const start = Math.min(normalizedSelectionStart, normalizedSelectionEnd);
    const end = Math.max(normalizedSelectionStart, normalizedSelectionEnd);

    if (
      this.handleBackspaceReferenceDelete({
        lineId: nativeSelection.lineId,
        start,
        end,
      })
    ) {
      return true;
    }

    if (start !== end) {
      return this.deleteNativeLineContentRange({
        lineId: nativeSelection.lineId,
        start,
        end,
      });
    }

    if (start > 0) {
      const deleteStart = this.editor.getEditorState().read(() => {
        const line = $getNodeByKey(
          this.lineKeyById.get(nativeSelection.lineId),
        );
        return getPreviousGraphemeOffset(
          getPlainTextFromContent(this.serializeLineContent(line)),
          start,
        );
      });
      if (
        this.handleBackspaceReferenceDelete({
          lineId: nativeSelection.lineId,
          start: deleteStart,
          end: start,
        })
      ) {
        return true;
      }

      return this.deleteNativeLineContentRange({
        lineId: nativeSelection.lineId,
        start: deleteStart,
        end: start,
      });
    }

    const context = this.getLineSelectionContextFromLineSelection({
      lineId: nativeSelection.lineId,
      start: 0,
      end: 0,
    });
    return this.mergeCurrentLineBackward({
      context,
      nativeSelection: {
        lineId: nativeSelection.lineId,
        offset: 0,
      },
    });
  }

  deleteNativeLineContentRange({ lineId, start, end } = {}) {
    if (!lineId) {
      return false;
    }

    const lineKey = this.lineKeyById.get(lineId);
    if (!lineKey) {
      return false;
    }

    let didDelete = false;
    const cursorPosition = Math.max(0, Number(start) || 0);
    const focusTarget = {
      lineId,
      cursorPosition,
    };
    this.editor.update(
      () => {
        const lineNode = $getNodeByKey(lineKey);
        const lineMeta = lineNode
          ? this.lineMetaByKey.get(lineNode.getKey())
          : undefined;
        if (!lineNode || !lineMeta) {
          return;
        }

        this.deleteLineContentRange(lineNode, lineMeta, start, end);
        didDelete = true;
      },
      { discrete: true },
    );

    if (didDelete) {
      if (this.state) {
        this.state.selectedLineId = lineId;
      }
      if (typeof requestAnimationFrame === "function") {
        this.scheduleRender();
        this.scheduleFocusTargetRestore(focusTarget);
      }
    }

    return didDelete;
  }

  scheduleFocusTargetRestore(focusTarget = {}) {
    if (!focusTarget?.lineId || typeof requestAnimationFrame !== "function") {
      return;
    }

    const lineFocusTarget = {
      lineId: focusTarget.lineId,
      cursorPosition: focusTarget.cursorPosition,
    };
    const focusRestoreSequenceId = this.advanceFocusRestoreSequence();

    requestAnimationFrame(() => {
      if (this.focusRestoreSequenceId !== focusRestoreSequenceId) {
        return;
      }

      if (this.isEditorActiveElement() && this.state.mode === "text-editor") {
        this.restoreTextEditorFocusState();
        this.markProgrammaticFocusRestore(lineFocusTarget);
        this.restoreLineSelection(lineFocusTarget);
        return;
      }

      this.focusLine(lineFocusTarget);
    });
  }

  deleteCharacterBackward({
    nativeSelection = this.getNativeLineSelectionContext(),
  } = {}) {
    this.editor.update(
      () => {
        const nativeLineKey = nativeSelection?.lineId
          ? this.lineKeyById?.get(nativeSelection.lineId)
          : undefined;
        const nativeLineNode = nativeLineKey
          ? $getNodeByKey(nativeLineKey)
          : undefined;
        if (nativeLineNode) {
          applySelectionToLineNode(nativeLineNode, {
            lineId: nativeSelection.lineId,
            start: nativeSelection.start ?? nativeSelection.offset,
            end:
              nativeSelection.end ??
              nativeSelection.start ??
              nativeSelection.offset,
          });
        }

        let selection = $getSelection();
        if (!$isRangeSelection(selection)) {
          return;
        }

        if (selection.isCollapsed()) {
          selection = $getSelection();
          if (!$isRangeSelection(selection)) {
            return;
          }

          const selectionLineNode = this.getLineNodeFromSelection(selection);
          const lineNode = nativeLineNode ?? selectionLineNode;
          const lineMeta = lineNode
            ? this.lineMetaByKey.get(lineNode.getKey())
            : undefined;
          const nativeLineSelection =
            nativeSelection?.lineId === lineMeta?.id
              ? {
                  start: nativeSelection.start ?? nativeSelection.offset,
                  end:
                    nativeSelection.end ??
                    nativeSelection.start ??
                    nativeSelection.offset,
                }
              : undefined;
          const lineSelection =
            lineNode && nativeLineSelection
              ? nativeLineSelection
              : lineNode && lineNode === selectionLineNode
                ? getSelectionOffsets(lineNode, selection)
                : undefined;
          const lineContent = lineNode
            ? this.serializeLineContent(lineNode)
            : undefined;
          const lineText =
            getPlainTextFromContent(lineContent) ||
            lineNode?.getTextContent() ||
            "";
          const nativeCursorOffset =
            nativeSelection?.offset ?? nativeSelection?.start;

          if (
            lineNode &&
            lineMeta &&
            lineSelection?.start === lineSelection?.end &&
            lineSelection.start === 1 &&
            /^\s/.test(lineText)
          ) {
            this.deleteLineContentRange(lineNode, lineMeta, 0, 1);
            return;
          }

          if (
            lineNode &&
            lineMeta &&
            lineSelection?.start === lineSelection?.end &&
            nativeSelection?.lineId === lineMeta.id &&
            nativeCursorOffset > 0
          ) {
            this.deleteLineContentBackwardAtOffset(
              lineNode,
              lineMeta,
              nativeCursorOffset,
            );
            return;
          }

          if (
            lineNode &&
            lineMeta &&
            lineSelection?.start === 0 &&
            lineSelection.end === 0
          ) {
            return;
          }

          selection.deleteCharacter(true);
          return;
        }

        selection.removeText();
      },
      { discrete: true },
    );
  }

  deleteLineContentBackwardAtOffset(lineNode, lineMeta, offset) {
    const deleteEnd = Math.max(0, Number(offset) || 0);
    const deleteStart = getPreviousGraphemeOffset(
      getPlainTextFromContent(this.serializeLineContent(lineNode)),
      deleteEnd,
    );
    this.deleteLineContentRange(lineNode, lineMeta, deleteStart, deleteEnd);
  }

  deleteLineContentRange(lineNode, lineMeta, start, end) {
    const deleteStart = Math.max(0, Number(start) || 0);
    const deleteEnd = Math.max(deleteStart, Number(end) || 0);
    const { before, after } = splitContentRange(
      this.serializeLineContent(lineNode),
      deleteStart,
      deleteEnd,
    );

    lineNode.clear();
    this.appendParagraphContent(lineNode, appendContentArrays(before, after));
    applySelectionToLineNode(lineNode, {
      lineId: lineMeta.id,
      start: deleteStart,
      end: deleteStart,
    });
    this.pendingFocusTarget = {
      lineId: lineMeta.id,
      cursorPosition: deleteStart,
    };
    if (this.state) {
      this.state.selectedLineId = lineMeta.id;
    }
  }

  deleteCharacterForward({
    nativeSelection = this.getNativeLineSelectionContext(),
    nativeLineRangeSelection = nativeSelection?.lineId
      ? undefined
      : this.getNativeLineRangeSelectionContext(),
  } = {}) {
    this.invalidatePendingFocusRestore();
    if (nativeLineRangeSelection?.isMultiLine) {
      this.deleteNativeLineRangeSelection(nativeLineRangeSelection);
      return;
    }

    this.editor.update(
      () => {
        const lineKey = this.lineKeyById.get(nativeSelection?.lineId);
        const lineNode = lineKey ? $getNodeByKey(lineKey) : undefined;
        if (lineNode) {
          applySelectionToLineNode(lineNode, nativeSelection);
        }

        const selection = $getSelection();
        if (!$isRangeSelection(selection)) {
          return;
        }

        if (selection.isCollapsed()) {
          if (this.deleteForwardFromEmptyFirstLine()) {
            return;
          }

          // Extend from the resolved target, not a stale DOM selection. Read
          // the resulting composed range because WebKit's getRangeAt() can
          // hide a selection inside our nested shadow roots from Lexical.
          const lineElement = lineNode
            ? this.editor.getElementByKey(lineNode.getKey())
            : undefined;
          if (lineElement) {
            const { range } = createCollapsedRangeAtPosition(
              lineElement,
              nativeSelection.start,
            );
            setSelectionFromRange(this.refs.editor, range);
            window.getSelection().modify("extend", "forward", "character");
            const deletionRange = this.getNativeLineRangeSelectionContext();
            this.applyNativeLineSelection({
              nativeSelection: this.getNativeLineSelectionContext(),
              nativeLineRangeSelection: deletionRange,
            });
            if (deletionRange?.isMultiLine) {
              this.pendingChangeReason = "structure";
            }
            $getSelection().removeText();
            return;
          }
          selection.deleteCharacter(false);
          return;
        }

        selection.removeText();
      },
      { discrete: true },
    );
  }

  removeSelectedText({
    nativeSelection = this.getNativeLineSelectionContext(),
    nativeLineRangeSelection = nativeSelection?.lineId
      ? undefined
      : this.getNativeLineRangeSelectionContext(),
  } = {}) {
    this.invalidatePendingFocusRestore();
    this.editor.update(
      () => {
        this.applyNativeLineSelection({
          nativeSelection,
          nativeLineRangeSelection,
        });
        if (nativeLineRangeSelection?.isMultiLine) {
          this.pendingChangeReason = "structure";
        }
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) {
          return;
        }

        selection.removeText();
      },
      { discrete: true },
    );
  }

  closeMentionMenu({
    shouldRender = false,
    dismissCurrentTrigger = false,
  } = {}) {
    if (dismissCurrentTrigger) {
      this.dismissCurrentMentionTrigger();
    }
    this.pendingTypedSlashMentionTrigger = undefined;
    this.clearMentionMenuFocusRestore();
    this.state.mentionMenu = createClosedMentionMenuState();

    if (this.refs.mentionMenu) {
      this.refs.mentionMenu.items = [];
      this.refs.mentionMenu.open = false;
      this.refs.mentionMenu.render?.();
    } else if (shouldRender) {
      this.renderMentionMenu();
    }
  }

  hasActiveMentionTrigger() {
    if (!this.isEditorFocused) {
      return false;
    }

    try {
      return Boolean(this.readEditorSnapshot().mentionTrigger);
    } catch {
      return false;
    }
  }

  shouldPreserveMentionMenuAfterSelectionLoss() {
    if (!this.state.mentionMenu.isOpen || !this.isEditorFocused) {
      return false;
    }

    return this.isMentionMenuFocusTarget(document.activeElement);
  }

  shouldPreserveMentionMenuUntilFirstRender(editorState) {
    const menuState = this.state.mentionMenu;
    if (
      !menuState?.isOpen ||
      this.refs.mentionMenu?.open === true ||
      !this.isEditorFocused ||
      !menuState.nodeKey
    ) {
      return false;
    }

    try {
      return editorState.read(() => {
        const node = $getNodeByKey(menuState.nodeKey);
        const trigger = getMentionTriggerFromTextNode(
          node,
          menuState.endOffset,
          { source: "pending-menu-render" },
        );

        return (
          trigger?.nodeKey === menuState.nodeKey &&
          trigger.startOffset === menuState.startOffset &&
          trigger.endOffset === menuState.endOffset &&
          trigger.query === menuState.query
        );
      });
    } catch {
      return false;
    }
  }

  getMentionTriggerSelectionSnapshot(triggerState = {}) {
    if (!triggerState.nodeKey || !this.editor) {
      return undefined;
    }

    return this.editor.getEditorState().read(() => {
      const node = $getNodeByKey(triggerState.nodeKey);
      if (!$isTextNode(node) || $isMentionNode(node)) {
        return undefined;
      }

      const root = $getRoot();
      let lineNode = node;
      while (lineNode?.getParent?.() && lineNode.getParent() !== root) {
        lineNode = lineNode.getParent();
      }

      if (!lineNode || lineNode === root || lineNode.getParent?.() !== root) {
        return undefined;
      }

      const lineMeta = this.lineMetaByKey.get(lineNode.getKey());
      if (!lineMeta) {
        return undefined;
      }

      const result = getLexicalOffsetBeforeNode(lineNode, node.getKey());
      if (!result.found) {
        return undefined;
      }

      const textBeforeCaret = node
        .getTextContent()
        .slice(0, Math.max(0, Number(triggerState.endOffset) || 0));
      const offset = result.offset + getLogicalTextLength(textBeforeCaret);
      return {
        lineId: lineMeta.id,
        start: offset,
        end: offset,
      };
    });
  }

  restoreMentionTriggerSelection(triggerState = {}) {
    const snapshot = this.getMentionTriggerSelectionSnapshot(triggerState);
    if (snapshot?.lineId) {
      const focusTarget = {
        lineId: snapshot.lineId,
        cursorPosition: snapshot.start,
        forceRestore: true,
      };
      this.state.selectedLineId = snapshot.lineId;
      this.isEditorFocused = true;
      this.applyModeState("text-editor");
      this.markProgrammaticFocusRestore(focusTarget);
      this.focus({ preventScroll: true });
      this.restoreLineSelection(snapshot);
      this.restoreLineSelectionAfterLexicalFocus(focusTarget);
      this.scheduleRender();
      return true;
    }

    if (!triggerState.lineId) {
      return false;
    }

    return this.focusLine({
      lineId: triggerState.lineId,
      cursorPosition: Number.isFinite(triggerState.endOffset)
        ? triggerState.endOffset
        : undefined,
    });
  }

  getActiveMentionTriggerState() {
    try {
      const mentionTrigger = this.readEditorSnapshot().mentionTrigger;
      return mentionTrigger
        ? {
            ...this.state.mentionMenu,
            ...mentionTrigger,
          }
        : undefined;
    } catch {
      return undefined;
    }
  }

  getMentionTriggerSignature(trigger = {}) {
    if (!trigger.nodeKey) {
      return undefined;
    }

    const signature = {
      nodeKey: trigger.nodeKey,
      startOffset: trigger.startOffset,
      endOffset: trigger.endOffset,
      query: trigger.query ?? "",
    };
    if (trigger.lineId) {
      signature.lineId = trigger.lineId;
    }
    return signature;
  }

  dismissMentionTrigger(trigger = {}) {
    const signature = this.getMentionTriggerSignature(trigger);
    if (signature) {
      this.dismissedMentionTrigger = signature;
      this.dismissedMentionTriggerScope = {
        nodeKey: signature.nodeKey,
        query: signature.query,
        until: this.getNow() + PROGRAMMATIC_FOCUS_BLUR_SUPPRESS_MS,
      };
    }
  }

  dismissCurrentMentionTrigger() {
    this.dismissMentionTrigger(this.state.mentionMenu);
  }

  armMentionMenuOpenFromTypedSlash({ source = "input" } = {}) {
    this.pendingTypedSlashMentionTrigger = {
      source,
      until: this.getNow() + TYPED_SLASH_MENTION_TRIGGER_WINDOW_MS,
    };
    this.dismissedMentionTrigger = undefined;
    this.dismissedMentionTriggerScope = undefined;
  }

  isSameMentionTriggerRoot(left = {}, right = {}) {
    if (!left.nodeKey || !right.nodeKey) {
      return false;
    }

    return (
      left.nodeKey === right.nodeKey &&
      left.lineId === right.lineId &&
      left.startOffset === right.startOffset
    );
  }

  isOpenMentionTriggerContinuation(trigger = {}) {
    return (
      this.state.mentionMenu?.isOpen === true &&
      this.isSameMentionTriggerRoot(trigger, this.state.mentionMenu)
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

    const typedSlashSource = this.consumeTypedSlashMentionTriggerOpen(trigger);
    if (typedSlashSource) {
      return typedSlashSource;
    }

    return undefined;
  }

  isDismissedMentionTrigger(trigger = {}) {
    const signature = this.getMentionTriggerSignature(trigger);
    const dismissed = this.dismissedMentionTrigger;
    const isExactDismissed = Boolean(
      signature &&
        dismissed &&
        signature.nodeKey === dismissed.nodeKey &&
        signature.lineId === dismissed.lineId &&
        signature.startOffset === dismissed.startOffset &&
        signature.endOffset === dismissed.endOffset &&
        signature.query === dismissed.query,
    );
    if (isExactDismissed) {
      return true;
    }

    const scope = this.dismissedMentionTriggerScope;
    if (!signature || !scope) {
      return false;
    }

    if (this.getNow() > scope.until) {
      this.dismissedMentionTriggerScope = undefined;
      return false;
    }

    return (
      signature.nodeKey === scope.nodeKey && signature.query === scope.query
    );
  }

  clearMentionMenuFocusRestore() {
    if (this.mentionMenuFocusRestoreTimerId !== undefined) {
      clearTimeout(this.mentionMenuFocusRestoreTimerId);
      this.mentionMenuFocusRestoreTimerId = undefined;
    }
  }

  isMentionMenuFocusTarget(element) {
    if (!element) {
      return false;
    }

    if (element === this.refs.mentionMenu) {
      return true;
    }

    if (this.refs.mentionMenu?.contains?.(element)) {
      return true;
    }

    if (this.refs.mentionMenu?.shadowRoot?.contains?.(element)) {
      return true;
    }

    const popover =
      this.refs.mentionMenu?.shadowRoot?.querySelector?.("rtgl-popover");
    const popoverDialog = popover?.shadowRoot?.querySelector?.("dialog");
    return Boolean(
      element === popover ||
        element === popoverDialog ||
        popover?.contains?.(element) ||
        popover?.shadowRoot?.contains?.(element) ||
        (this.refs.mentionMenu?.open === true &&
          element.tagName === "DIALOG" &&
          element.querySelector?.(".popover-container")),
    );
  }

  getMentionMenuPopover() {
    return this.refs.mentionMenu?.shadowRoot?.querySelector?.("rtgl-popover");
  }

  getMentionMenuPositionForTrigger(trigger = {}) {
    const surfaceRect = this.refs.surface.getBoundingClientRect();
    const editorRect = this.refs.editor.getBoundingClientRect();
    const maxLeft = Math.max(12, surfaceRect.width - 292);
    const lineKey = trigger.lineId
      ? this.lineKeyById.get(trigger.lineId)
      : undefined;
    const lineElement = lineKey
      ? this.editor.getElementByKey(lineKey)
      : undefined;
    const triggerText = this.editor.getElementByKey(
      trigger.nodeKey,
    )?.textContent;
    const triggerRange =
      lineElement && triggerText
        ? createCollapsedRangeAtPosition(
            lineElement,
            getLogicalTextLength(triggerText.slice(0, trigger.endOffset)),
          ).range
        : undefined;
    const triggerRect =
      triggerRange?.getBoundingClientRect?.() ??
      lineElement?.getBoundingClientRect?.() ??
      editorRect;

    return {
      left:
        surfaceRect.left +
        Math.max(12, Math.min(maxLeft, triggerRect.left - surfaceRect.left)),
      top:
        surfaceRect.top +
        Math.max(18, triggerRect.bottom - surfaceRect.top + 12),
    };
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

  selectMentionByIndex(index) {
    const mention = this.state.mentionMenu.items[index];
    if (!mention) {
      return;
    }

    const triggerState = { ...this.state.mentionMenu };
    this.closeMentionMenu();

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

    this.focus({ preventScroll: true });
  }

  syncFromEditorState(editorState) {
    const traceId = createSceneEditorTimingTraceId("lexical-update");
    const updateStartedAt = getSceneEditorTimingNow();
    const snapshotStartedAt = getSceneEditorTimingNow();
    const snapshot = this.readEditorSnapshot(editorState);
    const snapshotDurationMs =
      getSceneEditorTimingDurationMs(snapshotStartedAt);
    const changeReason = this.pendingChangeReason;

    const ownsFocus = this.isEditorFocused === true;
    const previousLines = this.state.lines;
    const previousSelectedLineId = this.state.selectedLineId;
    const cloneStartedAt = getSceneEditorTimingNow();
    this.state.lines = cloneSceneEditorLines(snapshot.lines);
    const cloneDurationMs = getSceneEditorTimingDurationMs(cloneStartedAt);
    this.state.selectedLineId =
      this.state.mode === "block" || !ownsFocus
        ? previousSelectedLineId
        : snapshot.selectedLineId;
    this.state.activeFormats = snapshot.activeFormats;
    const plainTextStartedAt = getSceneEditorTimingNow();
    this.state.plainText = snapshot.lines
      .map((line) => getPlainTextFromContent(getLineDialogueContent(line)))
      .join("\n");
    const plainTextDurationMs =
      getSceneEditorTimingDurationMs(plainTextStartedAt);

    const mentionStartedAt = getSceneEditorTimingNow();
    if (snapshot.mentionTrigger) {
      const openReason = this.getMentionTriggerOpenReason(
        snapshot.mentionTrigger,
      );

      if (!openReason) {
        if (
          this.state.mentionMenu?.isOpen === true &&
          !this.shouldPreserveMentionMenuAfterSelectionLoss()
        ) {
          this.closeMentionMenu({
            dismissCurrentTrigger: true,
          });
        } else if (this.state.mentionMenu?.isOpen === true) {
          this.refs.mentionMenu.open = true;
          this.syncMentionMenuPopover();
        } else {
          this.closeMentionMenu();
        }
      } else if (
        openReason !== "continuation" &&
        this.isDismissedMentionTrigger(snapshot.mentionTrigger)
      ) {
        this.closeMentionMenu();
      } else {
        if (openReason !== "continuation") {
          this.dismissedMentionTrigger = undefined;
          this.dismissedMentionTriggerScope = undefined;
        }
        const items = filterMentionSuggestions(
          snapshot.mentionTrigger.query,
          this.state.mentionTargets,
        );
        this.state.mentionMenu = {
          isOpen: true,
          query: snapshot.mentionTrigger.query,
          items,
          highlightedIndex: 0,
          left: 12,
          top: 18,
          nodeKey: snapshot.mentionTrigger.nodeKey,
          lineId: snapshot.mentionTrigger.lineId,
          startOffset: snapshot.mentionTrigger.startOffset,
          endOffset: snapshot.mentionTrigger.endOffset,
        };

        const position = this.getMentionMenuPositionForTrigger(
          snapshot.mentionTrigger,
        );
        this.state.mentionMenu.left = position.left;
        this.state.mentionMenu.top = position.top;
      }
    }

    if (!snapshot.mentionTrigger) {
      if (this.shouldPreserveMentionMenuUntilFirstRender(editorState)) {
        this.syncMentionMenuPopover();
      } else if (this.shouldPreserveMentionMenuAfterSelectionLoss()) {
        this.refs.mentionMenu.open = true;
        this.syncMentionMenuPopover();
      } else {
        this.closeMentionMenu();
      }
    }
    const mentionDurationMs = getSceneEditorTimingDurationMs(mentionStartedAt);

    this.scheduleRender();

    const diffStartedAt = getSceneEditorTimingNow();
    const didLinesChange =
      previousLines.length !== this.state.lines.length ||
      previousLines.some((line, index) => {
        const nextLine = this.state.lines[index];
        return (
          line?.id !== nextLine?.id ||
          !areContentsEqual(
            getLineDialogueContent(line),
            getLineDialogueContent(nextLine),
          ) ||
          JSON.stringify(line?.actions || {}) !==
            JSON.stringify(nextLine?.actions || {})
        );
      });
    const diffDurationMs = getSceneEditorTimingDurationMs(diffStartedAt);

    const focusTarget = this.pendingFocusTarget;
    let dispatchDurationMs = 0;
    if (didLinesChange && !this.isApplyingExternalLines && ownsFocus) {
      const dispatchStartedAt = getSceneEditorTimingNow();
      const detail = {
        lines: cloneSceneEditorLines(this.state.lines),
        selectedLineId: this.state.selectedLineId,
        reason: this.pendingChangeReason,
        traceId,
      };
      if (focusTarget?.lineId) {
        detail.focusTarget = focusTarget;
      }
      this.dispatchEvent(
        new CustomEvent("scene-lines-changed", {
          detail,
          bubbles: true,
        }),
      );
      dispatchDurationMs = getSceneEditorTimingDurationMs(dispatchStartedAt);
    }
    if (focusTarget) {
      this.pendingFocusTarget = undefined;
    }

    if (previousSelectedLineId !== this.state.selectedLineId) {
      this.dispatchSelectedLineChanged(this.state.selectedLineId);
    }

    this.pendingChangeReason = "text";
    emitSceneEditorTiming("lexical.update", {
      traceId,
      durationMs: getSceneEditorTimingDurationMs(updateStartedAt),
      snapshotDurationMs,
      cloneDurationMs,
      plainTextDurationMs,
      mentionDurationMs,
      diffDurationMs,
      dispatchDurationMs,
      lineCount: this.state.lines.length,
      previousLineCount: previousLines.length,
      didLinesChange,
      didDispatchLinesChange:
        didLinesChange && !this.isApplyingExternalLines && ownsFocus,
      ownsFocus,
      isComposing: this.isComposing === true,
      mode: this.state.mode,
      reason: changeReason,
      selectedLineId: this.state.selectedLineId,
      mentionOpen: this.state.mentionMenu?.isOpen === true,
    });
  }

  dispatchSelectedLineChanged(lineId, detailOverride) {
    if (!lineId) {
      return;
    }

    const selectionDetail =
      detailOverride ||
      this.editor.getEditorState().read(() => {
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) {
          return undefined;
        }

        const selectedLineNode = this.getLineNodeFromSelection(selection);
        if (!selectedLineNode) {
          return undefined;
        }

        const selectedLineId = this.lineMetaByKey.get(
          selectedLineNode.getKey(),
        )?.id;
        if (selectedLineId !== lineId) {
          return undefined;
        }

        const lineSelection = getSelectionOffsets(selectedLineNode, selection);
        return {
          cursorPosition: lineSelection.start,
          isCollapsed: lineSelection.start === lineSelection.end,
          mode: "text-editor",
        };
      });

    const detail = {
      lineId,
      cursorPosition: selectionDetail?.cursorPosition,
      isCollapsed: selectionDetail?.isCollapsed === true,
      mode: selectionDetail?.mode || this.state.mode,
    };
    if (selectionDetail?.navigationDirection) {
      detail.navigationDirection = selectionDetail.navigationDirection;
    }
    if (selectionDetail?.isBoundaryNavigation === true) {
      detail.isBoundaryNavigation = true;
    }

    this.dispatchEvent(
      new CustomEvent("selected-line-changed", {
        detail,
        bubbles: true,
      }),
    );
  }

  scheduleRender() {
    if (this.renderFrame) {
      return;
    }

    this.renderFrame = requestAnimationFrame(() => {
      this.renderFrame = 0;
      this.render();
    });
  }

  render() {
    this.dataset.showLineNumbers = this.state.showLineNumbers
      ? "true"
      : "false";
    this.dataset.mode = this.state.mode;
    this.dataset.compactPreviews = String(this.state.compactPreviews);
    this.refs.surface.dataset.mode = this.state.mode;
    this.refs.editor.dataset.mode = this.state.mode;
    this.refs.editor.dataset.longPressMenu = String(
      this.state.mode === "block",
    );
    this.style.setProperty(
      "--left-gutter-width",
      `${this.state.showLineNumbers ? LEFT_GUTTER_WIDTH_WITH_NUMBERS : LEFT_GUTTER_WIDTH_WITHOUT_NUMBERS}px`,
    );
    this.style.setProperty(
      "--right-gutter-width",
      `${this.rightGutterWidth}px`,
    );
    this.style.setProperty(
      "--scene-document-editor-font-size",
      EDITOR_FONT_SIZE_VALUES[this.state.fontSize],
    );
    this.refs.placeholder.hidden = this.state.plainText.length > 0;
    this.refs.placeholder.textContent = this.state.placeholder;
    this.renderGutters();
    this.renderMentionMenu();
    this.updateReferenceSelectionMarkers();
  }

  clearRenderedSelectionState() {
    this.refs?.editor
      ?.querySelectorAll?.('.editor-paragraph[data-selected="true"]')
      ?.forEach((lineElement) => {
        lineElement.dataset.selected = "false";
      });

    this.refs?.leftGutter
      ?.querySelectorAll?.('.gutter-row[data-selected="true"]')
      ?.forEach((row) => {
        row.dataset.selected = "false";
      });

    this.refs?.rightGutter
      ?.querySelectorAll?.('.gutter-row[data-selected="true"]')
      ?.forEach((row) => {
        row.dataset.selected = "false";
      });
  }

  renderGutters() {
    const renderStartedAt = getSceneEditorTimingNow();
    const lineDecorationsById = new Map();

    for (const lineDecoration of this.state.lineDecorations) {
      if (!lineDecoration?.id) {
        continue;
      }

      lineDecorationsById.set(lineDecoration.id, lineDecoration);
    }

    let layoutReadCount = 0;
    let measuredLineCount = 0;
    let previewRowsCreated = 0;
    let rightGutterMeasurementCount = 0;
    let rowReplaceCount = 0;
    const surfaceRect = this.refs.surface.getBoundingClientRect();
    layoutReadCount += 1;
    const maxRightGutterWidth = this.getMaxRightGutterWidth();
    layoutReadCount += 1;
    let maxLineRightGutterWidth = DEFAULT_RIGHT_GUTTER_WIDTH;
    let shouldRenderAgain = false;
    const seenLeftRows = new Set();
    const seenRightRows = new Set();

    this.state.lines.forEach((line, index) => {
      const lineKey = this.lineKeyById.get(line.id);
      const lineElement = lineKey
        ? this.editor.getElementByKey(lineKey)
        : undefined;
      if (!lineElement) {
        return;
      }

      const lineDecoration = lineDecorationsById.get(line.id) || {};
      const lineRect = lineElement.getBoundingClientRect();
      layoutReadCount += 1;
      measuredLineCount += 1;
      const top = Math.max(0, lineRect.top - surfaceRect.top);
      const height = Math.max(24, lineRect.height);
      const isSelected =
        this.state.selectionActive !== false &&
        line.id === this.state.selectedLineId;
      lineElement.dataset.selected = String(isSelected);
      lineElement.dataset.mode = this.state.mode;
      const leftRow = this.getOrCreateGutterRow(
        this.leftGutterRowsByLineId,
        this.refs.leftGutter,
        line.id,
      );
      this.updateGutterRowLayout(leftRow, {
        top,
        height,
        isSelected,
      });
      if (this.updateLeftGutterRow(leftRow, lineDecoration, index)) {
        rowReplaceCount += 1;
      }
      seenLeftRows.add(line.id);

      const previewItems = this.createPreviewItems(lineDecoration);
      if (previewItems.childNodes.length === 0) {
        this.removeGutterRow(this.rightGutterRowsByLineId, line.id);
        shouldRenderAgain =
          this.setLineRightGutterWidth(lineElement, 0) || shouldRenderAgain;
        return;
      }

      const rightRow = this.getOrCreateGutterRow(
        this.rightGutterRowsByLineId,
        this.refs.rightGutter,
        line.id,
      );
      this.updateGutterRowLayout(rightRow, {
        top,
        height,
        isSelected,
      });
      previewRowsCreated += 1;
      if (this.updateRightGutterRow(rightRow, lineDecoration, previewItems)) {
        rowReplaceCount += 1;
      }
      const lineRightGutter = this.syncLineRightGutterWidth(
        lineElement,
        rightRow,
        maxRightGutterWidth,
      );
      layoutReadCount += 1;
      rightGutterMeasurementCount += 1;
      maxLineRightGutterWidth = Math.max(
        maxLineRightGutterWidth,
        lineRightGutter.width,
      );
      shouldRenderAgain =
        lineRightGutter.didUpdateLinePadding || shouldRenderAgain;
      seenRightRows.add(line.id);
    });

    this.removeStaleGutterRows(this.leftGutterRowsByLineId, seenLeftRows);
    this.removeStaleGutterRows(this.rightGutterRowsByLineId, seenRightRows);
    shouldRenderAgain =
      this.syncRightGutterWidth(maxLineRightGutterWidth) || shouldRenderAgain;

    if (shouldRenderAgain) {
      this.scheduleRender();
    }

    emitSceneEditorTiming("lexical.gutters", {
      durationMs: getSceneEditorTimingDurationMs(renderStartedAt),
      lineCount: this.state.lines.length,
      decorationCount: this.state.lineDecorations.length,
      measuredLineCount,
      layoutReadCount,
      previewRowsCreated,
      rightGutterMeasurementCount,
      rowReplaceCount,
      shouldRenderAgain,
      showLineNumbers: this.state.showLineNumbers,
      selectedLineId: this.state.selectedLineId,
      mode: this.state.mode,
    });
  }

  getOrCreateGutterRow(map, container, lineId) {
    let row = map.get(lineId);
    if (row) {
      return row;
    }

    row = document.createElement("div");
    row.className = "gutter-row";
    row.dataset.lineId = lineId;
    container.append(row);
    map.set(lineId, row);
    return row;
  }

  updateGutterRowLayout(row, { top, height, isSelected } = {}) {
    row.dataset.selected = String(isSelected);
    row.dataset.mode = this.state.mode;
    row.style.top = `${top}px`;
    row.style.minHeight = `${height}px`;
  }

  updateLeftGutterRow(row, lineDecoration = {}, index = 0) {
    const signature = JSON.stringify({
      showLineNumbers: this.state.showLineNumbers,
      lineNumber: lineDecoration.lineNumber ?? index + 1,
      characterFileId: lineDecoration.characterFileId || "",
    });

    if (row.dataset.signature === signature) {
      return false;
    }

    row.dataset.signature = signature;
    row.replaceChildren();

    if (this.state.showLineNumbers) {
      const lineNumber = document.createElement("div");
      lineNumber.className = "line-number";
      lineNumber.textContent = String(lineDecoration.lineNumber ?? index + 1);
      row.append(lineNumber);
    }

    row.append(this.createSpeakerSlot(lineDecoration));
    return true;
  }

  updateRightGutterRow(row, lineDecoration = {}, previewItems) {
    const signature = this.buildRightGutterSignature(lineDecoration);
    if (row.dataset.signature === signature) {
      return false;
    }

    row.dataset.signature = signature;
    row.replaceChildren(previewItems);
    return true;
  }

  buildRightGutterSignature(lineDecoration = {}) {
    return JSON.stringify({
      background: lineDecoration.background,
      characterSprites: lineDecoration.characterSprites,
      dialogueSprite: lineDecoration.dialogueSprite,
      visual: lineDecoration.visual,
      screenTransition: Boolean(lineDecoration.screenTransition),
      sectionTransition: Boolean(lineDecoration.sectionTransition),
      sectionTransitionLabel: lineDecoration.sectionTransitionLabel,
      hasDialogueLayout: Boolean(lineDecoration.hasDialogueLayout),
      dialogueChangeType: lineDecoration.dialogueChangeType,
      hasControl: Boolean(lineDecoration.hasControl),
      controlChangeType: lineDecoration.controlChangeType,
      bgm: lineDecoration.bgm,
      hasVoice: Boolean(lineDecoration.hasVoice),
      voiceChangeType: lineDecoration.voiceChangeType,
      hasSfx: Boolean(lineDecoration.hasSfx),
      sfxChangeType: lineDecoration.sfxChangeType,
      hasChoices: Boolean(lineDecoration.hasChoices),
      hasConditional: Boolean(lineDecoration.hasConditional),
      hasRandom: Boolean(lineDecoration.hasRandom),
      hasUpdateVariable: Boolean(lineDecoration.hasUpdateVariable),
      hasInput: Boolean(lineDecoration.hasInput),
      hasSetNextLineConfig: Boolean(lineDecoration.hasSetNextLineConfig),
      setNextLineConfigChangeType: lineDecoration.setNextLineConfigChangeType,
    });
  }

  removeGutterRow(map, lineId) {
    const row = map.get(lineId);
    if (!row) {
      return;
    }

    row.remove();
    map.delete(lineId);
  }

  removeStaleGutterRows(map, seenLineIds) {
    for (const [lineId, row] of map.entries()) {
      if (seenLineIds.has(lineId)) {
        continue;
      }

      row.remove();
      map.delete(lineId);
    }
  }

  getMaxRightGutterWidth() {
    const surfaceWidth = this.refs.surface.getBoundingClientRect().width;
    const leftGutterWidth = this.state.showLineNumbers
      ? LEFT_GUTTER_WIDTH_WITH_NUMBERS
      : LEFT_GUTTER_WIDTH_WITHOUT_NUMBERS;

    return Math.max(
      DEFAULT_RIGHT_GUTTER_WIDTH,
      surfaceWidth - leftGutterWidth - MIN_EDITOR_TEXT_WIDTH,
    );
  }

  syncLineRightGutterWidth(lineElement, rightRow, maxRightGutterWidth) {
    rightRow.removeAttribute("data-constrained");

    const previewItems = rightRow.firstElementChild;
    const overflow = previewItems.querySelector(".preview-overflow");
    const items = Array.from(previewItems.children).filter(
      (item) => item !== overflow,
    );
    items.forEach((item) => {
      item.hidden = false;
    });
    overflow.hidden = true;

    const previewRect = previewItems.getBoundingClientRect();
    const measuredNaturalWidth = Math.max(
      Math.ceil(previewRect.width),
      Math.ceil(previewItems.scrollWidth),
    );
    const isConstrained = measuredNaturalWidth > maxRightGutterWidth;
    const lineRightGutterWidth = Math.min(
      maxRightGutterWidth,
      Math.max(DEFAULT_RIGHT_GUTTER_WIDTH, measuredNaturalWidth),
    );

    if (isConstrained) {
      const previewStyle = getComputedStyle(previewItems);
      const gap = Number.parseFloat(previewStyle.columnGap);
      // Items run from the gutter's inline start: the left edge, or the right
      // edge under right-to-left layouts.
      const isRtl = previewStyle.direction === "rtl";
      const itemRightEdges = items.map((item) => {
        const itemRect = item.getBoundingClientRect();
        return isRtl
          ? previewRect.right - itemRect.left
          : itemRect.right - previewRect.left;
      });
      overflow.textContent = `+${items.length}`;
      overflow.hidden = false;
      const overflowWidth = Math.ceil(overflow.getBoundingClientRect().width);
      const availableWidth = lineRightGutterWidth - overflowWidth - gap;
      const firstHiddenIndex = itemRightEdges.findIndex(
        (rightEdge) => rightEdge > availableWidth,
      );
      const hiddenItems = items.slice(firstHiddenIndex);
      hiddenItems.forEach((item) => {
        item.hidden = true;
      });
      overflow.textContent = `+${hiddenItems.length}`;
    }

    rightRow.dataset.constrained = String(isConstrained);
    rightRow.style.setProperty(
      "--line-right-gutter-width",
      `${lineRightGutterWidth}px`,
    );
    const didUpdateLinePadding = this.setLineRightGutterWidth(
      lineElement,
      lineRightGutterWidth,
    );

    return {
      width: lineRightGutterWidth,
      didUpdateLinePadding,
    };
  }

  setLineRightGutterWidth(lineElement, width) {
    const nextWidth = Math.max(0, Math.ceil(Number(width) || 0));
    const nextPadding = `${nextWidth}px`;
    // The previews sit at the inline end, on the left in right-to-left
    // projects.
    if (lineElement.style.paddingInlineEnd === nextPadding) {
      return false;
    }

    lineElement.style.paddingInlineEnd = nextPadding;
    return true;
  }

  syncRightGutterWidth(nextWidth = DEFAULT_RIGHT_GUTTER_WIDTH) {
    const normalizedWidth = Math.max(
      DEFAULT_RIGHT_GUTTER_WIDTH,
      Math.ceil(Number(nextWidth) || 0),
    );

    if (Math.abs(normalizedWidth - this.rightGutterWidth) < 1) {
      return false;
    }

    this.rightGutterWidth = normalizedWidth;
    this.style.setProperty("--right-gutter-width", `${normalizedWidth}px`);
    return true;
  }

  createSpeakerSlot(lineDecoration = {}) {
    const slot = document.createElement("div");
    slot.className = "speaker-slot";

    if (!lineDecoration.characterFileId) {
      return slot;
    }

    slot.append(
      this.createFileImage({
        fileId: lineDecoration.characterFileId,
        width: 24,
        height: 24,
        borderRadius: "f",
      }),
    );
    return slot;
  }

  getLineElementFromEvent(event) {
    const target = event?.composedPath?.()[0] ?? event?.target;
    const element =
      target?.nodeType === Node.TEXT_NODE ? target.parentElement : target;
    return element?.closest?.(".editor-paragraph");
  }

  getLineIdFromLineElement(lineElement) {
    if (!lineElement) {
      return undefined;
    }

    for (const [lineKey, lineMeta] of this.lineMetaByKey.entries()) {
      if (this.editor.getElementByKey(lineKey) === lineElement) {
        return lineMeta?.id;
      }
    }

    return undefined;
  }

  getCaretRangeFromPointerEvent(event, lineElement) {
    if (!event || !lineElement) {
      return undefined;
    }

    const root = lineElement.getRootNode?.();
    const createRangeFromCaretPosition = (position) => {
      if (!position?.offsetNode) {
        return undefined;
      }

      const range = document.createRange();
      range.setStart(position.offsetNode, position.offset);
      range.collapse(true);
      return range;
    };

    if (typeof document.caretPositionFromPoint === "function") {
      try {
        const position =
          root instanceof ShadowRoot
            ? document.caretPositionFromPoint(event.clientX, event.clientY, {
                shadowRoots: [root],
              })
            : document.caretPositionFromPoint(event.clientX, event.clientY);
        const range = createRangeFromCaretPosition(position);
        if (range) {
          return range;
        }
      } catch {
        try {
          const position = document.caretPositionFromPoint(
            event.clientX,
            event.clientY,
          );
          const range = createRangeFromCaretPosition(position);
          if (range) {
            return range;
          }
        } catch {
          // Fall through to the legacy API.
        }
      }
    }

    if (typeof document.caretRangeFromPoint !== "function") {
      return undefined;
    }

    try {
      return document.caretRangeFromPoint(event.clientX, event.clientY);
    } catch {
      return undefined;
    }
  }

  getLineOffsetFromRange(lineElement, range) {
    if (
      !lineElement ||
      !range?.startContainer ||
      (range.startContainer !== lineElement &&
        !lineElement.contains(range.startContainer))
    ) {
      return undefined;
    }

    try {
      const prefixRange = document.createRange();
      prefixRange.selectNodeContents(lineElement);
      prefixRange.setEnd(range.startContainer, range.startOffset);
      // Range.toString() omits <br>, but each Lexical line break occupies one
      // content offset. Ignore the browser caret placeholder at paragraph end.
      const lineBreakCount = this.editor.getEditorState().read(
        () => {
          let count = 0;
          for (const lineBreak of lineElement.querySelectorAll("br")) {
            if (
              prefixRange.intersectsNode(lineBreak) &&
              $isLineBreakNode($getNearestNodeFromDOMNode(lineBreak))
            ) {
              count += 1;
            }
          }
          return count;
        },
        { editor: this.editor },
      );
      return (
        prefixRange.toString().replaceAll(EDITOR_CARET_TEXT, "").length +
        lineBreakCount
      );
    } catch {
      return undefined;
    }
  }

  getLineOffsetFromPointerEvent(event, lineElement) {
    const caretRange = this.getCaretRangeFromPointerEvent(event, lineElement);
    const caretOffset = this.getLineOffsetFromRange(lineElement, caretRange);
    if (typeof caretOffset === "number") {
      return caretOffset;
    }

    if ((lineElement?.textContent?.length ?? 0) === 0) {
      return 0;
    }

    return -1;
  }

  isPointerInTrailingLineBoundary(event, lineElement) {
    const clientX = Number(event?.clientX);
    const clientY = Number(event?.clientY);
    if (
      !lineElement ||
      !Number.isFinite(clientX) ||
      !Number.isFinite(clientY)
    ) {
      return false;
    }

    const range = document.createRange();
    try {
      range.selectNodeContents(lineElement);
    } catch {
      return false;
    }

    const rects = Array.from(range.getClientRects?.() ?? []).filter((rect) => {
      return rect.width > 0 || rect.height > 0;
    });
    const trailingRect = rects.at(-1);
    if (!trailingRect) {
      return false;
    }

    const lineRect = lineElement.getBoundingClientRect?.();
    if (!lineRect) {
      return false;
    }

    const verticalTolerance = 2;
    // A right-to-left line ends on the left.
    const isRtlLine = getComputedStyle(lineElement).direction === "rtl";
    const isPastLineEnd = isRtlLine
      ? clientX <= trailingRect.left && clientX >= lineRect.left
      : clientX >= trailingRect.right && clientX <= lineRect.right;
    return (
      clientY >= trailingRect.top - verticalTolerance &&
      clientY <= trailingRect.bottom + verticalTolerance &&
      isPastLineEnd
    );
  }

  getLineVisibleText(lineElement) {
    return this.editor.getEditorState().read(
      () => {
        // Use the same logical units as pointer offsets and selection ranges:
        // real soft breaks count, DOM caret placeholders and anchors do not.
        const lineNode = $getNearestNodeFromDOMNode(lineElement);
        return lineNode.getTextContent().replaceAll(EDITOR_CARET_TEXT, "");
      },
      { editor: this.editor },
    );
  }

  getLineVisibleTextLength(lineElement) {
    return this.getLineVisibleText(lineElement).length;
  }

  getNativeCollapsedLineSelectionContext() {
    const selection = this.getNativeLineSelectionContext();
    if (
      selection?.lineId &&
      selection.start === selection.end &&
      typeof selection.start === "number"
    ) {
      return {
        lineId: selection.lineId,
        offset: selection.start,
      };
    }

    return undefined;
  }

  createNativeSelectionRange(rangeLike) {
    if (!rangeLike?.startContainer || !rangeLike?.endContainer) {
      return undefined;
    }

    if (
      !this.refs?.editor?.contains?.(rangeLike.startContainer) ||
      !this.refs?.editor?.contains?.(rangeLike.endContainer)
    ) {
      return undefined;
    }

    const range = document.createRange();
    try {
      range.setStart(rangeLike.startContainer, rangeLike.startOffset);
      range.setEnd(rangeLike.endContainer, rangeLike.endOffset);
    } catch {
      return undefined;
    }

    return range;
  }

  getLineSelectionContextFromRange(rangeLike) {
    const range = this.createNativeSelectionRange(rangeLike);
    if (!range) {
      return undefined;
    }

    if (!range.collapsed) {
      const startLineElement = this.getLineElementFromRangePoint(
        range.startContainer,
        range.startOffset,
      );
      const endLineElement = this.getLineElementFromRangePoint(
        range.endContainer,
        range.endOffset,
      );
      const startLineId = this.getLineIdFromLineElement(startLineElement);
      const endLineId = this.getLineIdFromLineElement(endLineElement);
      const startOffset = this.getLineOffsetFromRange(startLineElement, range);
      const endRange = document.createRange();

      try {
        endRange.setStart(range.endContainer, range.endOffset);
        endRange.setEnd(range.endContainer, range.endOffset);
      } catch {
        return undefined;
      }

      const endOffset = this.getLineOffsetFromRange(endLineElement, endRange);
      if (
        !startLineId ||
        startLineId !== endLineId ||
        typeof startOffset !== "number" ||
        typeof endOffset !== "number"
      ) {
        return undefined;
      }

      return {
        lineId: startLineId,
        start: Math.min(startOffset, endOffset),
        end: Math.max(startOffset, endOffset),
      };
    }

    const lineElement = this.getLineElementFromRangePoint(
      range.startContainer,
      range.startOffset,
    );
    const lineId = this.getLineIdFromLineElement(lineElement);
    const offset = this.getLineOffsetFromRange(lineElement, range);

    if (!lineId || typeof offset !== "number") {
      return undefined;
    }

    return {
      lineId,
      start: offset,
      end: offset,
    };
  }

  getNativeLineSelectionContext(rangeLike) {
    if (
      !rangeLike &&
      (!this.refs?.editor ||
        typeof window === "undefined" ||
        typeof document === "undefined" ||
        typeof ShadowRoot === "undefined")
    ) {
      return undefined;
    }

    return this.getLineSelectionContextFromRange(
      rangeLike ?? getSelectionRange(this.refs?.editor),
    );
  }

  getBeforeInputLineSelectionContext(event) {
    const targetRange = event?.getTargetRanges?.()?.[0];
    if (!targetRange) {
      return undefined;
    }

    return this.getLineSelectionContextFromRange(targetRange);
  }

  getInputLineSelectionContext(event) {
    return (
      this.getBeforeInputLineSelectionContext(event) ??
      this.getNativeLineSelectionContext()
    );
  }

  getNativeLineRangeSelectionContext(rangeLike) {
    const range = rangeLike
      ? this.createNativeSelectionRange(rangeLike)
      : getSelectionRange(this.refs?.editor);
    if (!range || range.collapsed) {
      return undefined;
    }

    const startLineElement = this.getLineElementFromRangePoint(
      range.startContainer,
      range.startOffset,
    );
    const endLineElement = this.getLineElementFromRangePoint(
      range.endContainer,
      range.endOffset,
    );
    const startLineId = this.getLineIdFromLineElement(startLineElement);
    const endLineId = this.getLineIdFromLineElement(endLineElement);
    const startLineKey = startLineId
      ? this.lineKeyById.get(startLineId)
      : undefined;
    const endLineKey = endLineId ? this.lineKeyById.get(endLineId) : undefined;
    const startOffset = this.getLineOffsetFromRange(startLineElement, range);
    const endRange = document.createRange();

    try {
      endRange.setStart(range.endContainer, range.endOffset);
      endRange.setEnd(range.endContainer, range.endOffset);
    } catch {
      return undefined;
    }

    const endOffset = this.getLineOffsetFromRange(endLineElement, endRange);
    if (
      !startLineId ||
      !endLineId ||
      !startLineKey ||
      !endLineKey ||
      typeof startOffset !== "number" ||
      typeof endOffset !== "number"
    ) {
      return undefined;
    }

    const lineOrder = this.getEditorLineOrder();
    const startIndex = lineOrder.findIndex((line) => {
      return line.lineKey === startLineKey;
    });
    const endIndex = lineOrder.findIndex((line) => {
      return line.lineKey === endLineKey;
    });
    if (startIndex < 0 || endIndex < 0 || startIndex > endIndex) {
      return undefined;
    }

    return {
      startLineId,
      endLineId,
      startLineKey,
      endLineKey,
      startOffset,
      endOffset,
      startIndex,
      endIndex,
      isMultiLine: startLineId !== endLineId,
    };
  }

  getEditorLineOrder() {
    return this.editor.getEditorState().read(() => {
      return $getRoot()
        .getChildren()
        .map((lineNode, index) => {
          const lineKey = lineNode.getKey();
          const lineMeta = this.lineMetaByKey.get(lineKey);
          return {
            index,
            lineKey,
            lineId: lineMeta?.id,
          };
        })
        .filter((line) => line.lineId);
    });
  }

  isNativeSelectionAfterLineStart(context, nativeSelection) {
    const nativeOffset = nativeSelection?.offset ?? nativeSelection?.start;
    return nativeSelection?.lineId === context?.lineId && nativeOffset > 0;
  }

  createPointerFallbackSelection(event) {
    const lineElement = this.getLineElementFromEvent(event);
    const lineId = this.getLineIdFromLineElement(lineElement);
    if (!lineId) {
      return undefined;
    }

    return {
      lineId,
      cursorPosition: this.getLineOffsetFromPointerEvent(event, lineElement),
    };
  }

  restorePointerFallbackSelection(fallbackSelection) {
    if (
      !fallbackSelection?.lineId ||
      !(fallbackSelection.cursorPosition >= 0)
    ) {
      // -1 means hit testing could not see into the shadow root, not that
      // the user tapped the line end. Preserve WebKit's native caret.
      return false;
    }

    this.setMode("text-editor");
    this.state.selectedLineId = fallbackSelection.lineId;
    const didFocus = this.focusLine({
      lineId: fallbackSelection.lineId,
      cursorPosition: fallbackSelection.cursorPosition,
    });

    if (!didFocus) {
      return false;
    }

    this.scheduleRender();
    this.dispatchSelectedLineChanged(fallbackSelection.lineId, {
      cursorPosition: fallbackSelection.cursorPosition,
      isCollapsed: true,
      mode: "text-editor",
    });
    return true;
  }

  schedulePointerFallbackSelectionValidation(fallbackSelection) {
    if (
      !fallbackSelection?.lineId ||
      !(fallbackSelection.cursorPosition >= 0)
    ) {
      return;
    }

    const focusRestoreSequenceId = this.focusRestoreSequenceId;
    setTimeout(() => {
      if (
        !this.isConnected ||
        !this.isEditorFocused ||
        this.focusRestoreSequenceId !== focusRestoreSequenceId
      ) {
        return;
      }

      const range = getSelectionRange(this.refs.editor);
      const lineId = this.getLineIdFromRange(range);
      if (lineId) {
        return;
      }

      this.restorePointerFallbackSelection(fallbackSelection);
    }, 0);
  }

  getLineElementFromRangePoint(container, offset) {
    const element =
      container?.nodeType === Node.TEXT_NODE
        ? container.parentElement
        : container;
    const directLineElement = element?.closest?.(".editor-paragraph");
    if (directLineElement) {
      return directLineElement;
    }

    if (container !== this.refs.editor) {
      return undefined;
    }

    const childNodes = Array.from(container.childNodes);
    const candidates = [
      childNodes[offset],
      childNodes[offset - 1],
      childNodes[offset + 1],
    ];

    for (const candidate of candidates) {
      const candidateElement =
        candidate?.nodeType === Node.TEXT_NODE
          ? candidate.parentElement
          : candidate;
      const lineElement = candidateElement?.closest?.(".editor-paragraph");
      if (lineElement) {
        return lineElement;
      }
    }

    return undefined;
  }

  getLineIdFromRange(range) {
    if (!range?.startContainer) {
      return undefined;
    }

    const lineElement = this.getLineElementFromRangePoint(
      range.startContainer,
      range.startOffset,
    );

    if (!lineElement) {
      return undefined;
    }

    return this.getLineIdFromLineElement(lineElement);
  }

  createPreviewItems(lineDecoration = {}) {
    const container = document.createElement("div");
    container.className = "preview-items";

    if (lineDecoration.background) {
      const item = document.createElement("div");
      item.className = "preview-item";
      const resourceIsDelete =
        (lineDecoration.background.resourceChangeType ??
          lineDecoration.background.changeType) === "delete";
      const colorIsDelete =
        (lineDecoration.background.colorChangeType ??
          lineDecoration.background.changeType) === "delete";

      if (lineDecoration.background.colorHex) {
        item.append(
          this.createColorSwatch({
            colorHex: lineDecoration.background.colorHex,
            colorName: lineDecoration.background.colorName,
            isDelete: colorIsDelete,
          }),
        );
      }

      if (
        lineDecoration.background.fileId ||
        !lineDecoration.background.colorHex
      ) {
        item.append(
          this.createMediaThumb({
            fileId: lineDecoration.background.fileId,
            placeholderIcon: "image",
            size: "bg",
            isDelete: resourceIsDelete,
          }),
        );
      }

      container.append(item);
    }

    if (lineDecoration.characterSprites) {
      const item = document.createElement("div");
      item.className = "preview-item";
      item.dataset.overlay = "true";
      const stack = document.createElement("div");
      stack.className = "preview-image-stack";
      const sprites = Array.isArray(lineDecoration.characterSprites.items)
        ? lineDecoration.characterSprites.items
        : [];

      if (sprites.length > 0) {
        for (const sprite of sprites) {
          stack.append(this.createCharacterSpritePreview(sprite));
        }
      } else {
        stack.append(
          this.createMediaThumb({
            placeholderIcon: "character",
            size: "bg",
          }),
        );
      }

      item.append(stack);
      if (lineDecoration.characterSprites.changeType === "delete") {
        item.append(this.createPreviewGroupDeleteOverlay());
      }
      container.append(item);
    }

    if (lineDecoration.dialogueSprite) {
      const item = document.createElement("div");
      item.className = "preview-item";
      item.dataset.overlay = "true";
      const stack = document.createElement("div");
      stack.className = "preview-image-stack";
      stack.append(
        this.createCharacterSpritePreview(lineDecoration.dialogueSprite),
      );
      item.append(stack);
      if (lineDecoration.dialogueSprite.changeType === "delete") {
        item.append(this.createPreviewGroupDeleteOverlay());
      }
      container.append(item);
    }

    if (lineDecoration.visual) {
      const item = document.createElement("div");
      item.className = "preview-item";
      item.dataset.overlay = "true";
      const stack = document.createElement("div");
      stack.className = "preview-image-stack";
      const visuals = Array.isArray(lineDecoration.visual.items)
        ? lineDecoration.visual.items
        : [];

      if (visuals.length > 0) {
        for (const visual of visuals) {
          stack.append(
            this.createMediaThumb({
              fileId: visual.fileId,
              placeholderIcon: "stacked-images",
              size: "visual",
            }),
          );
        }
      } else {
        stack.append(
          this.createMediaThumb({
            placeholderIcon: "stacked-images",
            size: "visual",
          }),
        );
      }

      item.append(stack);
      if (lineDecoration.visual.changeType === "delete") {
        item.append(this.createPreviewGroupDeleteOverlay());
      }
      container.append(item);
    }

    if (lineDecoration.screenTransition) {
      container.append(
        this.createIconPreview({
          icon: "screen",
        }),
      );
    }

    if (lineDecoration.sectionTransition) {
      container.append(
        this.createIconPreview({
          icon: "transition",
          label: lineDecoration.sectionTransitionLabel,
        }),
      );
    }

    if (lineDecoration.hasDialogueLayout) {
      const item = document.createElement("div");
      item.className = "preview-item preview-dialogue-item";
      item.append(
        this.createIconPreview({
          icon: "dialogue",
          isDelete: lineDecoration.dialogueChangeType === "delete",
          deleteDisplay: "mark",
        }),
      );
      container.append(item);
    }

    if (lineDecoration.hasControl) {
      container.append(
        this.createIconPreview({
          icon: "control",
          isDelete: lineDecoration.controlChangeType === "delete",
        }),
      );
    }

    if (lineDecoration.bgm) {
      container.append(
        this.createIconPreview({
          icon: "music",
          isDelete: lineDecoration.bgm.changeType === "delete",
        }),
      );
    }

    if (lineDecoration.hasVoice) {
      container.append(
        this.createIconPreview({
          icon: "microphone",
          isDelete: lineDecoration.voiceChangeType === "delete",
        }),
      );
    }

    if (lineDecoration.hasSfx) {
      container.append(
        this.createIconPreview({
          icon: "audio",
          isDelete: lineDecoration.sfxChangeType === "delete",
        }),
      );
    }

    if (lineDecoration.hasChoices) {
      container.append(
        this.createIconPreview({
          icon: "choices",
        }),
      );
    }

    if (lineDecoration.hasConditional) {
      container.append(
        this.createIconPreview({
          icon: "settings",
        }),
      );
    }

    if (lineDecoration.hasRandom) {
      container.append(
        this.createIconPreview({
          icon: "random",
        }),
      );
    }

    if (lineDecoration.hasUpdateVariable) {
      container.append(
        this.createIconPreview({
          icon: "variable",
        }),
      );
    }

    if (lineDecoration.hasInput) {
      container.append(
        this.createIconPreview({
          icon: "input",
        }),
      );
    }

    if (lineDecoration.hasSetNextLineConfig) {
      container.append(
        this.createIconPreview({
          icon: "settings",
          isDelete: lineDecoration.setNextLineConfigChangeType === "delete",
        }),
      );
    }

    if (container.childNodes.length > 0) {
      const overflow = document.createElement("span");
      overflow.className = "preview-overflow";
      overflow.hidden = true;
      overflow.setAttribute("aria-hidden", "true");
      container.append(overflow);
    }

    return container;
  }

  createMediaPreview({
    fileId,
    placeholderIcon,
    size = "bg",
    isDelete = false,
  } = {}) {
    const item = document.createElement("div");
    item.className = "preview-item";
    item.append(
      this.createMediaThumb({
        fileId,
        placeholderIcon,
        size,
        isDelete,
      }),
    );
    return item;
  }

  createMediaThumb({
    fileId,
    placeholderIcon,
    size = "bg",
    borderRadius = "false",
    isDelete = false,
  } = {}) {
    const compactPreviews = this.state?.compactPreviews === true;
    let previewWidth = size === "sprite" ? 20 : 36;
    let previewHeight = 24;
    if (compactPreviews) {
      previewWidth = size === "sprite" ? 14 : 24;
      previewHeight = 16;
    }
    const thumb = document.createElement("div");
    thumb.className = "preview-thumb";
    thumb.dataset.size = size;
    thumb.dataset.round = borderRadius;

    if (fileId) {
      thumb.append(
        this.createFileImage({
          fileId,
          width: previewWidth,
          height: previewHeight,
          borderRadius: borderRadius === "true" ? "f" : undefined,
        }),
      );
    } else if (placeholderIcon) {
      const placeholder = document.createElement("div");
      placeholder.className = "preview-placeholder";
      placeholder.append(this.createSvgIcon(placeholderIcon, previewHeight));
      thumb.append(placeholder);
    }

    if (isDelete) {
      thumb.append(this.createDeleteOverlay());
    }

    return thumb;
  }

  createCharacterSpritePreview(sprite = {}) {
    const compactPreviews = this.state?.compactPreviews === true;
    const layers = Array.isArray(sprite.spritePreviewLayers)
      ? sprite.spritePreviewLayers
      : [];
    const fallbackFileIds =
      layers.length === 0 && Array.isArray(sprite.spriteFileIds)
        ? sprite.spriteFileIds
        : [];
    const previewLayers =
      layers.length > 0
        ? layers
        : fallbackFileIds
            .filter((fileId) => typeof fileId === "string" && fileId)
            .map((fileId, index) => ({
              kind: "image",
              fileId,
              previewKey: `line-character-sprite:${index}:${fileId}`,
            }));

    if (previewLayers.length === 0 && sprite.fileId) {
      previewLayers.push({
        kind: "image",
        fileId: sprite.fileId,
        previewKey: `line-character-sprite:${sprite.fileId}`,
      });
    }

    if (previewLayers.length === 0) {
      return this.createMediaThumb({
        placeholderIcon: "character",
        size: "sprite",
      });
    }

    const preview = document.createElement("rvn-stacked-file-images");
    preview.layers = previewLayers;
    preview.w = compactPreviews ? "14" : "20";
    preview.h = compactPreviews ? "16" : "24";
    preview.br = sprite.spritePreviewBr ?? "none";
    preview.spritesheetBr = "none";
    preview.spritesheetCheckerCellSize = "4";
    preview.showSpritesheetCheckerboard = false;

    return preview;
  }

  createColorSwatch({ colorHex, colorName, isDelete = false } = {}) {
    const swatch = document.createElement("div");
    swatch.className = "preview-color-swatch";
    swatch.style.backgroundColor = colorHex;
    if (colorName) {
      swatch.title = colorName;
    }
    if (isDelete) {
      swatch.append(this.createDeleteOverlay());
    }
    return swatch;
  }

  createIconPreview({
    icon,
    label,
    isDelete = false,
    deleteDisplay = "overlay",
  } = {}) {
    const item = document.createElement("div");
    item.className = "preview-item";
    if (label) {
      item.title = label;
      item.setAttribute("aria-label", label);
    }
    const thumb = document.createElement("div");
    thumb.className = "preview-thumb";
    thumb.dataset.size = "icon";
    thumb.append(
      this.createSvgIcon(icon, this.state?.compactPreviews ? 16 : 24),
    );

    if (isDelete) {
      thumb.append(
        deleteDisplay === "mark"
          ? this.createIconDeleteMark()
          : this.createDeleteOverlay(),
      );
    }

    item.append(thumb);
    return item;
  }

  createIconDeleteMark() {
    const mark = document.createElement("div");
    mark.className = "preview-icon-delete-mark";
    mark.append(this.createSvgIcon("x", this.state?.compactPreviews ? 16 : 20));
    return mark;
  }

  createDeleteOverlay() {
    const overlay = document.createElement("div");
    overlay.className = "preview-delete-overlay";
    overlay.append(
      this.createSvgIcon("x", this.state?.compactPreviews ? 12 : 16, "er"),
    );
    return overlay;
  }

  createPreviewGroupDeleteOverlay() {
    const overlay = document.createElement("div");
    overlay.className = "preview-group-delete-overlay";
    overlay.append(
      this.createSvgIcon("x", this.state?.compactPreviews ? 12 : 16, "er"),
    );
    return overlay;
  }

  createSvgIcon(iconName, size = 24, color) {
    const icon = document.createElement("rtgl-svg");
    icon.setAttribute("svg", iconName);
    icon.setAttribute("wh", String(size));
    if (color) {
      icon.setAttribute("c", color);
    }

    return icon;
  }

  createFileImage({ fileId, width, height, borderRadius } = {}) {
    const image = document.createElement("rvn-file-image");
    image.setAttribute("fileId", fileId);
    image.setAttribute("w", String(width));
    image.setAttribute("h", String(height));
    if (borderRadius) {
      image.setAttribute("br", borderRadius);
    }

    return image;
  }

  renderMentionMenu() {
    const menuState = this.state.mentionMenu;
    const menu = this.refs.mentionMenu;
    if (!menu) {
      return;
    }

    const mentionItems = menuState.items ?? [];
    if (!menuState.isOpen || mentionItems.length === 0) {
      if (menu.open !== true && (menu.items?.length ?? 0) === 0) {
        return;
      }
      menu.items = [];
      menu.open = false;
      menu.render?.();
      return;
    }

    const nextItems = mentionItems.map((item) => ({
      id: `mention:${item.id}`,
      type: "item",
      label: item.label,
      suffixText: this.getVariableTypeLabel(item.variableType),
    }));
    const nextX = String(menuState.left);
    const nextY = String(menuState.top);
    const nextPlace = "bs";
    const nextWidth = "260";
    const nextHeight = "240";
    const hasPopover = Boolean(this.getMentionMenuPopover());
    const needsRender =
      menu.open !== true ||
      menu.x !== nextX ||
      menu.y !== nextY ||
      menu.place !== nextPlace ||
      menu.w !== nextWidth ||
      menu.h !== nextHeight ||
      !areRenderedMentionMenuItemsEqual(menu.items, nextItems) ||
      !hasPopover;

    if (!needsRender) {
      this.syncMentionMenuPopover();
      return;
    }

    menu.items = nextItems;
    menu.x = nextX;
    menu.y = nextY;
    menu.place = nextPlace;
    menu.w = nextWidth;
    menu.h = nextHeight;
    if (!hasPopover) {
      menu.open = false;
      menu.render?.();
      this.syncMentionMenuPopover();
    }
    menu.open = true;
    menu.render?.();
    this.syncMentionMenuPopover();
  }
}
