import { describe, expect, it } from "vitest";
import {
  findRepeatedTextStart,
  getKeyboardRewriteEdits,
  isKeyboardRewriteContinuation,
} from "../../src/internal/ui/sceneEditorLexical/keyboardRewrite.js";

const VARIABLE = { reference: { resourceId: "playerName" } };

const toContent = (line) =>
  typeof line === "string" ? [{ text: line }] : line;

const getLength = (content) =>
  content.map((item) => item.text ?? item.reference.resourceId).join("").length;

const getEdits = (lines, text, options = {}) => {
  const contents = lines.map(toContent);
  return getKeyboardRewriteEdits({
    contents,
    endOffset: getLength(contents.at(-1)),
    text,
    ...options,
  });
};

// Returns "id:text" for each line, as the editor applies the edits. A variable
// is one letter in the text, so that an edit cannot take a part of it.
const applyEdits = (lines, edits) => {
  const result = lines.map((line, index) => ({
    id: index + 1,
    letters: toContent(line).flatMap((item) =>
      item.reference
        ? [
            "{variable}",
            ...Array(item.reference.resourceId.length - 1).fill(""),
          ]
        : item.text.split(""),
    ),
  }));
  for (const { startIndex, start, endIndex, end, rows } of [
    ...edits,
  ].reverse()) {
    const nextLines = rows.map((row) => ({
      id: "new",
      letters: row.split(""),
    }));
    nextLines[start === 0 ? rows.length - 1 : 0].id = result[startIndex].id;
    nextLines[0].letters.unshift(...result[startIndex].letters.slice(0, start));
    nextLines.at(-1).letters.push(...result[endIndex].letters.slice(end));
    result.splice(startIndex, endIndex - startIndex + 1, ...nextLines);
  }
  return result.map(({ id, letters }) => `${id}:${letters.join("")}`);
};

const rewrite = (lines, text, options) =>
  applyEdits(lines, getEdits(lines, text, options));

describe("getKeyboardRewriteEdits", () => {
  it.each([
    ["the same text", "alpha\n\nbeta gamma"],
    ["single line breaks", "alpha\nbeta gamma"],
    ["extra line breaks around the text", "\nalpha\n\n\nbeta gamma\n"],
  ])("changes nothing for %s", (_name, text) => {
    expect(getEdits(["alpha", "beta gamma"], text)).toEqual([]);
  });

  it("treats a no-break space as the plain space a keyboard sees", () => {
    expect(getEdits(["beta\u00a0gamma"], "beta gamma")).toEqual([]);
  });

  it("keeps empty lines and soft line breaks", () => {
    expect(getEdits(["alpha", "", "one\ntwo"], "alpha\n\none\ntwo")).toEqual(
      [],
    );
  });

  it("changes only the characters that differ, in every line", () => {
    expect(
      getEdits(["one\ntwo", "beta gamma"], "one\ntow\n\nbeta gamm"),
    ).toEqual([
      { startIndex: 0, start: 5, endIndex: 0, end: 7, rows: ["ow"] },
      { startIndex: 1, start: 9, endIndex: 1, end: 10, rows: [""] },
    ]);
  });

  it.each([
    "first\nsecond\n",
    "first\nsecond",
    "first\n\nsecond\n\n",
    "first\n\nsecond",
  ])("empties a line whose text is gone: %j", (text) => {
    expect(rewrite(["first", "second", "x"], text)).toEqual([
      "1:first",
      "2:second",
      "3:",
    ]);
  });

  it.each([
    ["deletes everything", ["alpha", "beta"], "", ["1:", "2:"]],
    ["deletes the first text", ["alpha", "beta"], "beta", ["1:", "2:beta"]],
    [
      "deletes the text of a line between others",
      ["alpha", "beta", "gamma"],
      "alpha\ngamma",
      ["1:alpha", "2:", "3:gamma"],
    ],
    [
      "deletes the last text and changes others",
      ["alpha", "beta", "x"],
      "Alpha\nbet",
      ["1:Alpha", "2:bet", "3:"],
    ],
    [
      "deletes the text after a soft line break",
      ["one\ntwo", "x"],
      "one",
      ["1:one\n", "2:"],
    ],
    ["joins lines", ["alpha", "beta"], "alphabeta", ["1:alphabeta"]],
    [
      "joins lines with a space",
      ["alpha", "beta", "gamma"],
      "alpha beta\n\ngamma",
      ["1:alpha beta", "3:gamma"],
    ],
    ["splits a line", ["alpha beta"], "alpha\nbeta", ["1:alpha", "new:beta"]],
    [
      "adds a line between lines",
      ["alpha", "beta"],
      "alpha\n\ngamma\n\nbeta",
      ["1:alpha", "new:gamma", "2:beta"],
    ],
    [
      "adds a line before the first",
      ["beta"],
      "alpha\n\nbeta",
      ["new:alpha", "1:beta"],
    ],
    [
      "adds lines after the last",
      ["alpha"],
      "alpha\nbeta\ngamma",
      ["1:alpha", "new:beta", "new:gamma"],
    ],
    [
      "fills an empty line between lines",
      ["alpha", "", "gamma"],
      "alpha\n\nbeta\n\ngamma",
      ["1:alpha", "2:beta", "3:gamma"],
    ],
    ["fills the last empty line", ["", ""], "alpha", ["1:", "2:alpha"]],
  ])("%s", (_name, lines, text, expected) => {
    expect(rewrite(lines, text)).toEqual(expected);
  });

  it("leaves the text outside of the range alone", () => {
    expect(
      rewrite(["one two", "three four"], "tow\n\nthre", {
        startOffset: 4,
        endOffset: 5,
      }),
    ).toEqual(["1:one tow", "2:thre four"]);
  });

  it("keeps the formatting on both sides of a joined line break", () => {
    expect(getEdits(["alpha ", "beta"], "alpha beta")).toEqual([
      { startIndex: 0, start: 5, endIndex: 1, end: 0, rows: [" "] },
    ]);
  });

  it.each([
    ["a capital letter", "Hi PlayerName there", "1:Hi {variable} there"],
    ["all capitals", "Hi PLAYERNAME there", "1:Hi {variable} there"],
    ["a correction", "Hi player nome there", "1:Hi {variable} there"],
    ["a shorter name", "Hi playerNa there", "1:Hi {variable} there"],
    ["a letter after it", "Hi playerNames there", "1:Hi {variable}s there"],
    ["text around it", "Ho PlayerName ther", "1:Ho {variable} ther"],
    ["text before it", "Hi x playerName there", "1:Hi x {variable} there"],
    ["the variable gone", "Hi there", "1:Hi there"],
    ["another word", "Hi Bob there", "1:Hi Bob there"],
    [
      "a word before it",
      "Hi people playerName there",
      "1:Hi people {variable} there",
    ],
    ["a new sentence", "Hello people over there", "1:Hello people over there"],
  ])("keeps a variable and its text for %s", (_name, text, expected) => {
    expect(
      rewrite(
        [[{ text: "Hi " }, VARIABLE, { text: " there" }], "beta"],
        `${text}\n\nbeta`,
      ),
    ).toEqual([expected, "2:beta"]);
  });

  // The letters of the name are also in the words before it.
  it.each([
    ["go to ", "go to the ", "town"],
    ["you and then player ", "you and then ", "playerName"],
    ["score my ", "score ", "score"],
  ])("changes the words before a variable: %j to %j", (before, after, id) => {
    const variable = { reference: { resourceId: id } };
    const contents = [[{ text: before }, variable, { text: " now" }]];
    const edits = getKeyboardRewriteEdits({
      contents,
      endOffset: before.length + id.length + 4,
      text: `${after}${id} now`,
    });

    expect(edits).toHaveLength(1);
    const [{ start, end, rows }] = edits;
    expect(end).toBeLessThanOrEqual(before.length);
    expect(before.slice(0, start) + rows[0] + before.slice(end)).toBe(after);
  });

  // The line between them can hold actions, such as a background.
  it("does not join two lines over another line", () => {
    expect(rewrite(["one", "", "two"], "one two")).toEqual([
      "1:one",
      "2:",
      "3:two",
    ]);
  });

  it("keeps variables next to each other", () => {
    expect(
      rewrite([[VARIABLE, VARIABLE, { text: "x" }]], "PlayerNameplayernam"),
    ).toEqual(["1:{variable}{variable}"]);
  });
});

describe("findRepeatedTextStart", () => {
  const LINES = [
    "alpha",
    "",
    [{ text: "say hi to " }, VARIABLE],
    [{ text: "beta gamm" }],
  ];
  const find = (text, lines = LINES) => {
    const contents = lines.map(toContent);
    return findRepeatedTextStart({
      contents,
      endOffset: getLength(contents.at(-1)),
      text,
    });
  };

  it.each([
    ["the same text", "alpha\n\n\n\nsay hi to playerName\n\nbeta gamm"],
    ["a longer word", "alpha\n\n\n\nsay hi to playerName\n\nbeta gamma"],
    ["a corrected line", "alpha\n\n\n\nSo playerName\n\nbeta gamm"],
    ["a corrected first line", "Alpha\n\nsay hi to playerName\n\nbeta gamm"],
    ["a deleted last line", "alpha\n\n\n\nsay hi to playerName\n\n"],
    ["a new line", "alpha\n\nso\n\nsay hi to playerName\n\nbeta gamm"],
  ])("finds the start of %s", (_name, text) => {
    expect(find(text)).toEqual({ lineIndex: 0, offset: 0 });
  });

  it("finds text that starts inside a line", () => {
    expect(find("hi to playerName\n\nbeta gamma")).toEqual({
      lineIndex: 2,
      offset: 4,
    });
  });

  it("takes the lines nearest to the caret", () => {
    expect(find("so\n\nso", ["so", "so", "so"])).toEqual({
      lineIndex: 1,
      offset: 0,
    });
  });

  it.each([
    ["new text", "one\n\ntwo"],
    ["text with only one of the lines", "beta gamm\n\none\n\ntwo"],
    ["two changed lines", "Alpha\n\nsay hi to playerName\n\nbeta gamma"],
    ["two changed lines in a row", "alpha\n\nSo playerName\n\nbeta gamma"],
    ["an unknown first line", "one\n\nsay hi to playerName\n\nbeta gamm"],
    ["line breaks", "\n\n"],
    ["nothing", ""],
  ])("rejects %s", (_name, text) => {
    expect(find(text)).toBeUndefined();
  });
});

describe("isKeyboardRewriteContinuation", () => {
  it.each([
    ["alpha beta", "alpha bet"],
    ["alpha bet", "alpha beta"],
    ["alpha beta gamma", "alpha beta"],
    ["alpha beta", "alpha "],
    ["alpha\n\nbeta", "alpha\n\n"],
    ["alpha\n\nb", "alpha"],
    ["beta", "bet"],
  ])("accepts a changed end: %j, %j", (previousText, text) => {
    expect(isKeyboardRewriteContinuation(previousText, text)).toBe(true);
  });

  it("accepts the same lines with another word in one of them", () => {
    expect(isKeyboardRewriteContinuation("one\n\ntwo", "one\n\nsix")).toBe(
      true,
    );
    expect(isKeyboardRewriteContinuation("one\n\ntwo", "six\n\ntwo")).toBe(
      true,
    );
    expect(isKeyboardRewriteContinuation("one\n\ntwo", "six\n\nten")).toBe(
      false,
    );
  });

  it.each([" ", "a", "gamma"])("rejects new text: %j", (text) => {
    expect(isKeyboardRewriteContinuation("alpha beta", text)).toBe(false);
  });

  it.each([
    ["alpha\n\nbeta ", "alpha"],
    ["alpha\n\nbeta ", "al"],
    ["alpha beta", "alpha"],
  ])("rejects a word that can be a new one: %j, %j", (previousText, text) => {
    expect(isKeyboardRewriteContinuation(previousText, text)).toBe(false);
  });
});
