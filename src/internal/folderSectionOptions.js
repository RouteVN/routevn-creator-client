import { toFlatGroups, toFlatItems } from "./project/tree.js";

// A resource collection's items in the order its select lists them: the items
// outside folders first, then each folder's own items, folders in tree order.
// An item in a folder carries `folderLabel`, the folder's path, such as
// "Effects > Fades".
export const toFolderedItems = (collection) => {
  const items = toFlatItems(collection).filter(
    (item) => item.type !== "folder" && !item.parentId,
  );
  for (const group of toFlatGroups(collection)) {
    for (const child of group.children) {
      const item = { ...child };
      item.folderLabel = group.fullLabel;
      items.push(item);
    }
  }
  return items;
};

// Select options for items from `toFolderedItems`, kept in that order: a
// section headed by the folder's path comes before each folder's items.
// Filtering the items first leaves out the sections of folders with none.
export const toFolderSectionOptions = (items, toOption) => {
  const options = [];
  let currentFolderId;
  for (const item of items) {
    if (item.folderLabel !== undefined && item.parentId !== currentFolderId) {
      options.push({ type: "section", label: item.folderLabel });
      currentFolderId = item.parentId;
    }
    options.push(toOption(item));
  }
  return options;
};

export const isSectionOption = (option) => option.type === "section";

// The value of the first option that can be picked, skipping section headings.
export const getFirstOptionValue = (options) =>
  options.find((option) => !isSectionOption(option))?.value;
