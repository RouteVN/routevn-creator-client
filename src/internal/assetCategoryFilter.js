// The categories the picker offers, under the app's own resource names.
// Fonts and videos stay labels on packs only while their pages offer no
// Asset Store, and UI & icons and voice while they are held back.
export const CATEGORY_SECTIONS = Object.freeze([
  {
    id: "images",
    categories: ["backgrounds", "characters", "itemsProps"],
  },
  {
    id: "sounds",
    categories: ["backgroundMusic", "soundEffects", "ambience"],
  },
  { id: "animations", categories: ["animations", "particles", "transitions"] },
]);

const publicOrder = CATEGORY_SECTIONS.flatMap(({ categories }) => categories);

const sectionCategories = (id) =>
  CATEGORY_SECTIONS.find((section) => section.id === id).categories;

// Opened from a resource page, the store picks the categories that page
// uses. Pages without a matching category open unfiltered.
const defaults = new Map([
  ["images", ["backgrounds", "itemsProps"]],
  ["sounds", sectionCategories("sounds")],
  ["characters", ["characters"]],
  ["characterSprites", ["characters"]],
  ["animations", ["animations"]],
  ["particles", ["particles"]],
]);

export const initialCategories = (context) => {
  const ids = defaults.get(context);
  return ids ? [...ids] : undefined;
};

export const stockedCategories = (ids) =>
  publicOrder.filter((id) => ids.includes(id));

// With one tile, checked filters and unchecked includes unassigned packs.
// With multiple tiles, selecting every tile includes unassigned packs.
export const appliedCategories = (available, selected = []) => {
  const ids = available.filter((id) => selected.includes(id));
  if (ids.length && (available.length === 1 || ids.length < available.length))
    return ids;
};

export const sameCategories = (left, right) =>
  left === right ||
  (left?.length === right?.length && left.every((id, i) => id === right[i]));
