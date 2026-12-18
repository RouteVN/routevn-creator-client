import { describe, expect, it } from "vitest";
import {
  getFirstOptionValue,
  toFolderedItems,
  toFolderSectionOptions,
} from "../../src/internal/folderSectionOptions.js";

const transforms = {
  items: {
    effects: { type: "folder", name: "Effects" },
    zoom: { type: "transform", name: "Zoom" },
    fades: { type: "folder", name: "Fades" },
    fadeLeft: { type: "transform", name: "Fade Left" },
    left: { type: "transform", name: "Left" },
    empty: { type: "folder", name: "Empty" },
    right: { type: "transform", name: "Right" },
  },
  tree: [
    {
      id: "effects",
      children: [
        { id: "fades", children: [{ id: "fadeLeft" }] },
        { id: "zoom" },
      ],
    },
    { id: "left" },
    { id: "empty", children: [] },
    { id: "right" },
  ],
};

const toOption = (item) => ({ value: item.id, label: item.name });

describe("folderSectionOptions", () => {
  it("lists the items outside folders first, then each folder's items", () => {
    expect(
      toFolderedItems(transforms).map((item) => [item.id, item.folderLabel]),
    ).toEqual([
      ["left", undefined],
      ["right", undefined],
      ["zoom", "Effects"],
      ["fadeLeft", "Effects > Fades"],
    ]);
  });

  it("heads each folder's items with a section named by the folder's path", () => {
    expect(
      toFolderSectionOptions(toFolderedItems(transforms), toOption),
    ).toEqual([
      { value: "left", label: "Left" },
      { value: "right", label: "Right" },
      { type: "section", label: "Effects" },
      { value: "zoom", label: "Zoom" },
      { type: "section", label: "Effects > Fades" },
      { value: "fadeLeft", label: "Fade Left" },
    ]);
  });

  it("leaves out the section of a folder whose items are all filtered out", () => {
    const items = toFolderedItems(transforms).filter(
      (item) => item.id !== "zoom",
    );

    expect(toFolderSectionOptions(items, toOption)).toEqual([
      { value: "left", label: "Left" },
      { value: "right", label: "Right" },
      { type: "section", label: "Effects > Fades" },
      { value: "fadeLeft", label: "Fade Left" },
    ]);
  });

  it("lists items without sections when nothing is in a folder", () => {
    expect(
      toFolderSectionOptions(
        toFolderedItems({
          items: {
            left: { type: "transform", name: "Left" },
            right: { type: "transform", name: "Right" },
          },
          tree: [{ id: "left" }, { id: "right" }],
        }),
        toOption,
      ),
    ).toEqual([
      { value: "left", label: "Left" },
      { value: "right", label: "Right" },
    ]);
  });

  it("finds the first option that can be picked, past a section", () => {
    const options = toFolderSectionOptions(
      toFolderedItems(transforms).filter((item) => item.folderLabel),
      toOption,
    );

    expect(options[0]).toEqual({ type: "section", label: "Effects" });
    expect(getFirstOptionValue(options)).toBe("zoom");
    expect(getFirstOptionValue([])).toBeUndefined();
  });
});
