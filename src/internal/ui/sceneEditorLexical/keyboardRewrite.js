import { getItemPlainText } from "./contentModel.js";

// A software keyboard sees the scene lines as one text, with a blank line
// between them. Some keyboards replace a range of that text that spans several
// lines, for example to check the spelling or while deleting. These helpers
// work out what such a rewrite changes, so that only those characters change
// and the lines keep their ids, actions and formatting. A row is a piece of
// text without a line break.

// Stands for each letter of a variable's name, so that text never matches a
// part of it.
const VARIABLE_LETTER = "\ufffc";

// Keyboards receive a no-break space as a plain space.
const isSameText = (left, right) => {
  return left === right || left.replaceAll("\u00a0", " ") === right;
};

// Works for two texts and for two lists of texts.
const getChange = (before, after) => {
  const maxLength = Math.min(before.length, after.length);
  let prefix = 0;
  while (prefix < maxLength && isSameText(before[prefix], after[prefix])) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < maxLength - prefix &&
    isSameText(
      before[before.length - 1 - suffix],
      after[after.length - 1 - suffix],
    )
  ) {
    suffix += 1;
  }

  return {
    start: prefix,
    end: before.length - suffix,
    replacement: after.slice(prefix, after.length - suffix),
  };
};

const getChangeSize = (before, after) => {
  const { start, end, replacement } = getChange(before, after);
  return Math.max(end - start, replacement.length);
};

// Pairs the texts of two lists, in order, so that as few letters as possible
// change. Returns for each text of `before` its index in `after`, or undefined
// when it is gone.
const matchTexts = (before, after) => {
  const change = getChange(before, after);
  const removed = before.slice(change.start, change.end);
  const added = change.replacement;
  const costs = Array.from({ length: removed.length + 1 }, () => []);
  const getCosts = (index, nextIndex) => {
    const text = removed[index];
    const nextText = added[nextIndex];
    return [
      text === undefined || nextText === undefined
        ? Infinity
        : getChangeSize(text, nextText) + costs[index + 1][nextIndex + 1],
      text === undefined ? Infinity : text.length + costs[index + 1][nextIndex],
      nextText === undefined
        ? Infinity
        : nextText.length + costs[index][nextIndex + 1],
    ];
  };
  for (let index = removed.length; index >= 0; index -= 1) {
    for (let nextIndex = added.length; nextIndex >= 0; nextIndex -= 1) {
      costs[index][nextIndex] =
        index === removed.length && nextIndex === added.length
          ? 0
          : Math.min(...getCosts(index, nextIndex));
    }
  }

  const matches = before.map((_text, index) => {
    if (index < change.start) {
      return index;
    }
    return index < change.end
      ? undefined
      : index + after.length - before.length;
  });
  let index = 0;
  let nextIndex = 0;
  while (index < removed.length && nextIndex < added.length) {
    const step = getCosts(index, nextIndex).indexOf(costs[index][nextIndex]);
    if (step === 0) {
      matches[change.start + index] = change.start + nextIndex;
    }
    index += step === 2 ? 0 : 1;
    nextIndex += step === 1 ? 0 : 1;
  }
  return matches;
};

// Splits the text of the lines into rows. `text` holds the names of variables.
const getSourceRows = (contents, startOffset, endOffset) => {
  return contents.flatMap((content, lineIndex) => {
    const variables = [];
    let text = "";
    let maskedText = "";
    for (const item of content) {
      const itemText = getItemPlainText(item);
      if (item.reference) {
        variables.push({
          start: text.length,
          end: text.length + itemText.length,
        });
      }
      text += itemText;
      maskedText += item.reference
        ? VARIABLE_LETTER.repeat(itemText.length)
        : itemText;
    }

    const lineStart = lineIndex === 0 ? startOffset : 0;
    const lineEnd = lineIndex === contents.length - 1 ? endOffset : undefined;
    return [...text.slice(lineStart, lineEnd).matchAll(/[^\n]+/g)].map(
      ({ 0: rowText, index }) => {
        const start = lineStart + index;
        const end = start + rowText.length;
        return {
          lineIndex,
          start,
          end,
          text: rowText,
          maskedText: maskedText.slice(start, end),
          variables: variables
            .filter((variable) => variable.start < end && variable.end > start)
            .map((variable) => ({
              start: Math.max(0, variable.start - start),
              end: Math.min(end, variable.end) - start,
            })),
        };
      },
    );
  });
};

const getRows = (text) => text.match(/[^\n]+/g) ?? [];

const ignoreCase = (text) => {
  const lowerText = text.toLowerCase();
  return lowerText.length === text.length ? lowerText : text;
};

// Finds the whole name of a variable in the new text of its row. When it is
// there more than once, the one with the least changed text around it counts.
const findVariableName = (row, variable, nextText, { start, nextStart }) => {
  const name = ignoreCase(row.text.slice(variable.start, variable.end));
  const searchText = ignoreCase(nextText);
  let found;
  let index = searchText.indexOf(name, nextStart);
  while (index >= 0) {
    const end = index + name.length;
    const changeSize =
      getChangeSize(
        row.text.slice(start, variable.start),
        nextText.slice(nextStart, index),
      ) + getChangeSize(row.text.slice(variable.end), nextText.slice(end));
    if (!found || changeSize < found.changeSize) {
      found = { start: index, end, changeSize };
    }
    index = searchText.indexOf(name, index + 1);
  }
  return found;
};

// Finds what a keyboard made of a variable's name when it changed its letters.
const findChangedVariableName = (row, variable, nextText, nextStart) => {
  const name = ignoreCase(row.text.slice(variable.start, variable.end));
  const matches = matchTexts(row.text.split(""), nextText.split("")).slice(
    variable.start,
    variable.end,
  );
  const letters = matches.filter((index) => index >= nextStart);
  if (letters.length === 0) {
    return undefined;
  }

  const start = letters[0];
  const end = letters.at(-1) + 1;
  const nextName = ignoreCase(nextText.slice(start, end));
  const change = getChange(name, nextName);
  const hasSameEdge = change.start > 0 || change.end < name.length;
  // Other words can share a few letters with the name.
  const sameCount = matches.filter(
    (index, offset) =>
      index >= start && nextName[index - start] === name[offset],
  ).length;
  return hasSameEdge && sameCount * 3 >= nextName.length * 2
    ? { start, end }
    : undefined;
};

// A keyboard can also change the letters of a variable's name. The variable
// stays as it is, unless its name is gone.
const getRowEdits = (row, nextText) => {
  const edits = [];
  let start = 0;
  let nextStart = 0;
  const addEdit = (end, nextEnd) => {
    const change = getChange(
      row.maskedText.slice(start, end),
      nextText.slice(nextStart, nextEnd),
    );
    if (change.start < change.end || change.replacement) {
      edits.push({
        startIndex: row.lineIndex,
        start: row.start + start + change.start,
        endIndex: row.lineIndex,
        end: row.start + start + change.end,
        rows: [change.replacement],
      });
    }
  };

  for (const variable of row.variables) {
    const nextVariable =
      findVariableName(row, variable, nextText, { start, nextStart }) ??
      findChangedVariableName(row, variable, nextText, nextStart);
    if (nextVariable) {
      addEdit(variable.start, nextVariable.start);
      start = variable.end;
      nextStart = nextVariable.end;
    }
  }
  addEdit(row.text.length, nextText.length);
  return edits;
};

// When two rows became one, or one became two, only the space between them
// changes. The text on both sides keeps its formatting.
const getSeamEdits = (sourceRows, nextRows) => {
  const change = getChange(
    sourceRows.map((row) => row.text),
    nextRows,
  );
  const removed = sourceRows.slice(change.start, change.end);
  const added = change.replacement;
  if (removed.length * added.length !== 2) {
    return undefined;
  }

  const isJoin = removed.length === 2;
  const [first, second] = isJoin ? removed.map((row) => row.text) : added;
  const whole = isJoin ? added[0] : removed[0].text;
  const start = first.trimEnd();
  const end = second.trimStart();
  const wholeEnd = whole.length - end.length;
  if (
    !start ||
    !end ||
    !isSameText(start, whole.slice(0, start.length)) ||
    !isSameText(end, whole.slice(Math.max(start.length, wholeEnd))) ||
    whole.slice(start.length, wholeEnd).trim()
  ) {
    return undefined;
  }

  // Joining would also remove the lines between them, which can hold actions.
  // One deleted line break never leads here, so the keyboard only left out the
  // empty lines.
  const startIndex = removed[0].lineIndex;
  const endIndex = removed.at(-1).lineIndex;
  if (endIndex - startIndex > 1) {
    return [];
  }

  const secondStart = second.length - end.length;
  return [
    {
      startIndex,
      start: removed[0].start + start.length,
      endIndex,
      end: removed.at(-1).start + (isJoin ? secondStart : wholeEnd),
      rows: isJoin
        ? [whole.slice(start.length, wholeEnd)]
        : [first.slice(start.length), second.slice(0, secondStart)],
    },
  ];
};

/**
 * Returns the edits that turn the text of the lines into the text a keyboard
 * sent for them, in document order. The text goes from `startOffset` in the
 * first line to `endOffset` in the last. An edit replaces the text from `start`
 * in line `startIndex` to `end` in line `endIndex` with `rows`, one row per
 * line.
 *
 * Keyboards add and drop line breaks when they send text back, so only the rows
 * count. A row that is gone leaves its line empty, and a new row fills an empty
 * line. Lines are joined, split or added only when the rows show it. Two lines
 * with another line between them are never joined.
 */
export const getKeyboardRewriteEdits = ({
  contents,
  startOffset = 0,
  endOffset,
  text,
}) => {
  const sourceRows = getSourceRows(contents, startOffset, endOffset);
  const nextRows = getRows(text);
  const seamEdits = getSeamEdits(sourceRows, nextRows);
  if (seamEdits) {
    return seamEdits;
  }

  const matches =
    sourceRows.length === nextRows.length
      ? nextRows.map((_row, index) => index)
      : matchTexts(
          sourceRows.map((row) => row.text),
          nextRows,
        );
  const edits = [];
  let previousRow;
  let nextIndex = 0;
  const addNewRows = (nextLineIndex, endIndex) => {
    const rows = nextRows.slice(nextIndex, endIndex);
    const fills = [];
    const firstLineIndex = previousRow ? previousRow.lineIndex + 1 : 0;
    for (
      let index = nextLineIndex - 1;
      index >= firstLineIndex && rows.length > 0;
      index -= 1
    ) {
      const start = index === 0 ? startOffset : 0;
      fills.unshift({
        startIndex: index,
        start,
        endIndex: index,
        end: start,
        rows: [rows.pop()],
      });
    }
    if (rows.length > 0) {
      const lineIndex = previousRow?.lineIndex ?? 0;
      const offset = previousRow?.end ?? startOffset;
      edits.push({
        startIndex: lineIndex,
        start: offset,
        endIndex: lineIndex,
        end: offset,
        rows: previousRow ? ["", ...rows] : [...rows, ""],
      });
    }
    edits.push(...fills);
  };
  sourceRows.forEach((row, index) => {
    const match = matches[index];
    if (match !== undefined) {
      addNewRows(row.lineIndex, match);
      nextIndex = match + 1;
      previousRow = row;
    }
    edits.push(...getRowEdits(row, nextRows[match] ?? ""));
  });
  addNewRows(contents.length, nextRows.length);
  return edits;
};

// A keyboard that has not yet seen the editor's change continues from the text
// it sent before, for example with one letter less, or with another word in one
// of the lines. A single word can also be a new one, unless only the last letter
// or word of the text before is gone.
export const isKeyboardRewriteContinuation = (previousText, text) => {
  const previousRows = getRows(previousText);
  const rows = getRows(text);
  if (
    rows.length > 1 &&
    rows.length === previousRows.length &&
    rows.some((row, index) => row === previousRows[index])
  ) {
    return true;
  }

  const shorterLength = Math.min(previousText.length, text.length);
  const { start } = getChange(previousText, text);
  return (
    shorterLength > 1 &&
    start >= shorterLength - 1 &&
    (/\s/.test(text.trim()) ||
      /^(\s*\S?|\S*)\s*$/.test(previousText.slice(start)))
  );
};

/**
 * Finds the text that a keyboard sends again although the browser is about to
 * insert it at the caret. The browser ignores a composing region that starts or
 * ends in a variable, so the keyboard's text for that region does not replace
 * it. `contents` ends with the line of the caret, which is at `endOffset`.
 *
 * Returns the index of the line and the offset where the repeated text starts,
 * or undefined when the text is new. One row may differ from its line, be new or
 * be gone.
 */
export const findRepeatedTextStart = ({ contents, endOffset, text }) => {
  const sourceRows = getSourceRows(contents, 0, endOffset);
  const nextRows = getRows(text);
  const firstLength = nextRows[0]?.length ?? 0;
  let found;
  for (const rowCount of [
    nextRows.length,
    nextRows.length + 1,
    nextRows.length - 1,
  ]) {
    if (firstLength === 0 || rowCount < 1 || rowCount > sourceRows.length) {
      continue;
    }

    const rows = sourceRows.slice(-rowCount);
    const texts = rows.map((row) => row.text);
    // The keyboard's text can start inside a line.
    const firstText = texts[0].slice(-firstLength);
    if (isSameText(firstText, nextRows[0])) {
      texts[0] = firstText;
    }

    const { start, end, replacement } = getChange(texts, nextRows);
    const previousRow = texts.slice(start, end).join("\n");
    const nextRow = replacement.join("\n");
    const changeSize = getChangeSize(previousRow, nextRow);
    // Where the text starts is only certain when most of its first row is there.
    const hasStart =
      start > 0 || (end > start && changeSize * 2 <= previousRow.length);
    if (
      end - start < rowCount &&
      Math.max(end - start, replacement.length) <= 1 &&
      (changeSize === 0 || hasStart) &&
      (!found || changeSize < found.changeSize)
    ) {
      found = {
        lineIndex: rows[0].lineIndex,
        offset: rows[0].end - texts[0].length,
        changeSize,
      };
    }
  }
  return found && { lineIndex: found.lineIndex, offset: found.offset };
};
