import {
  $createTextNode,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  $isTextNode,
} from "lexical";
import { EDITOR_CARET_TEXT } from "../internal/ui/sceneEditorLexical/contentModel.js";
import {
  $isMentionNode,
  getFuriganaFromNode,
  getTextStyleIdFromNode,
} from "./lexicalRichTextShared.js";
import {
  applySelectionToLineNode,
  getLexicalOffsetBeforeNode,
  getLexicalTextLength,
  getLogicalTextLength,
} from "./lexicalSceneDocumentSelection.js";

export const REFERENCE_CHIP_SELECTOR =
  '[data-rvn-mention="true"][data-rvn-reference-key]';
export const TEXT_STYLE_SEGMENT_SELECTOR =
  '[style*="--rvn-text-style-id"], [style*="--rvn-furigana-text"]';

const getClosestContainedElementFromContextEvent = (
  event,
  editorElement,
  selector,
) => {
  const path = event.composedPath?.() ?? [];

  for (const target of path) {
    const element =
      target?.nodeType === Node.TEXT_NODE ? target.parentElement : target;
    const matchedElement = element?.closest?.(selector);
    if (matchedElement && editorElement?.contains(matchedElement)) {
      return matchedElement;
    }

    if (target === editorElement) {
      break;
    }
  }

  return undefined;
};

export const getReferenceElementFromContextEvent = (event, editorElement) => {
  return getClosestContainedElementFromContextEvent(
    event,
    editorElement,
    REFERENCE_CHIP_SELECTOR,
  );
};

export const getTextStyleSegmentElementFromContextEvent = (
  event,
  editorElement,
) => {
  return getClosestContainedElementFromContextEvent(
    event,
    editorElement,
    TEXT_STYLE_SEGMENT_SELECTOR,
  );
};

export const getReferenceSnapshotFromMentionNode = (node) => {
  const reference = node.getReferenceData();
  return {
    nodeKey: node.getKey(),
    resourceId: reference.resourceId,
    label: reference.label,
  };
};

export const getReferenceRichTextStateFromNode = (node) => {
  if (!$isMentionNode(node)) {
    return {
      textStyleId: undefined,
      furigana: undefined,
    };
  }

  return {
    textStyleId: getTextStyleIdFromNode(node),
    furigana: getFuriganaFromNode(node),
  };
};

export const getReferenceSelectionInfo = (selection) => {
  if (!$isRangeSelection(selection)) {
    return undefined;
  }

  const points = selection.getStartEndPoints();
  if (!points) {
    return undefined;
  }

  const [startPoint, endPoint] = points;
  if (
    startPoint.type === "element" &&
    endPoint.type === "element" &&
    startPoint.key === endPoint.key &&
    endPoint.offset === startPoint.offset + 1
  ) {
    const parentNode = startPoint.getNode();
    const childNode = $isElementNode(parentNode)
      ? parentNode.getChildAtIndex(startPoint.offset)
      : undefined;
    if ($isMentionNode(childNode)) {
      return {
        node: childNode,
        isCollapsed: false,
        isWhole: true,
      };
    }
  }

  const startNode = startPoint.getNode();
  const endNode = endPoint.getNode();
  if (!$isMentionNode(startNode) || startNode !== endNode) {
    return undefined;
  }

  const textLength = getLexicalTextLength(startNode);
  const isCollapsed = selection.isCollapsed();
  return {
    node: startNode,
    isCollapsed,
    isWhole:
      !isCollapsed && startPoint.offset === 0 && endPoint.offset === textLength,
  };
};

export const selectReferenceNodeAsElement = (node) => {
  const parentNode = node.getParent();
  if (!$isElementNode(parentNode)) {
    node.select(0, getLexicalTextLength(node));
    return;
  }

  const index = node.getIndexWithinParent();
  parentNode.select(index, index + 1);
};

export const placeCaretAroundReferenceNode = (node, direction) => {
  const parentNode = node.getParent();
  if (!$isElementNode(parentNode)) {
    if (direction < 0) {
      node.selectStart();
      return;
    }

    node.selectEnd();
    return;
  }

  const referenceIndex = node.getIndexWithinParent();
  let caretIndex = referenceIndex + (direction > 0 ? 1 : 0);
  const nextSibling = node.getNextSibling();
  if (
    direction > 0 &&
    $isTextNode(nextSibling) &&
    getLexicalTextLength(nextSibling) === 0
  ) {
    caretIndex += 1;
  }
  parentNode.select(caretIndex, caretIndex);
};

export const isCollapsedReferenceCaretMovingIntoNode = (
  selection,
  node,
  direction,
) => {
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
    return false;
  }

  const point = selection.anchor;
  if (point.getNode() !== node) {
    return false;
  }

  const textLength = getLexicalTextLength(node);
  if (point.offset > 0 && point.offset < textLength) {
    return true;
  }

  return (
    (direction > 0 && point.offset <= 0) ||
    (direction < 0 && point.offset >= textLength)
  );
};

export const getAdjacentReferenceNodeInfoForCollapsedSelection = (
  selection,
  direction,
) => {
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
    return undefined;
  }

  const point = selection.anchor;
  const node = point.getNode();
  let candidate;
  let skippedZeroLengthText = false;
  const skipZeroLengthTextCandidate = (candidateNode) => {
    let nextCandidate = candidateNode;
    while (
      $isTextNode(nextCandidate) &&
      getLexicalTextLength(nextCandidate) === 0
    ) {
      skippedZeroLengthText = true;
      nextCandidate =
        direction < 0
          ? nextCandidate.getPreviousSibling()
          : nextCandidate.getNextSibling();
    }

    return nextCandidate;
  };

  if ($isMentionNode(node)) {
    candidate = isCollapsedReferenceCaretMovingIntoNode(
      selection,
      node,
      direction,
    )
      ? node
      : undefined;
  } else if (point.type === "text" && $isTextNode(node)) {
    const text = node.getTextContent();
    const textUntilEdge =
      direction < 0 ? text.slice(0, point.offset) : text.slice(point.offset);
    if (getLexicalTextLength(node) === 0) {
      candidate = skipZeroLengthTextCandidate(node);
    } else if (getLogicalTextLength(textUntilEdge) === 0) {
      candidate =
        direction < 0 ? node.getPreviousSibling() : node.getNextSibling();
    }
  } else if (point.type === "element" && $isElementNode(node)) {
    const childIndex = direction < 0 ? point.offset - 1 : point.offset;
    candidate =
      childIndex >= 0 && childIndex < node.getChildrenSize()
        ? node.getChildAtIndex(childIndex)
        : undefined;
    candidate = skipZeroLengthTextCandidate(candidate);
  }

  if (!$isMentionNode(candidate)) {
    return undefined;
  }

  return {
    node: candidate,
    skippedZeroLengthText,
  };
};

export const getAdjacentReferenceNodeForCollapsedSelection = (
  selection,
  direction,
) => {
  return getAdjacentReferenceNodeInfoForCollapsedSelection(selection, direction)
    ?.node;
};

// Removes a variable and leaves the caret in its place.
export const $removeReference = (node) => {
  const parentNode = node.getParent();
  const referenceIndex = node.getIndexWithinParent();
  const previousNode = node.getPreviousSibling();
  const nextNode = node.getNextSibling();
  node.remove();

  const isBehindText =
    $isTextNode(previousNode) && !$isMentionNode(previousNode);
  // The invisible character only held the caret behind the variable. If it
  // stayed beside other text, a later Backspace would delete nothing else.
  if ($isTextNode(nextNode) && !$isMentionNode(previousNode)) {
    const text = nextNode.getTextContent();
    if (text === EDITOR_CARET_TEXT && isBehindText) {
      nextNode.remove();
    } else if (
      text.startsWith(EDITOR_CARET_TEXT) &&
      text !== EDITOR_CARET_TEXT
    ) {
      nextNode.setTextContent(text.slice(EDITOR_CARET_TEXT.length));
    }
  }

  if (isBehindText) {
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
export const $moveCaretOutOfReference = (node) => {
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

// Takes the invisible characters out of the text at the caret. They can also be
// in front of the caret, so both ends of the selection keep their place between
// the letters.
export const $removeInvisibleCharacters = (selection) => {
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
