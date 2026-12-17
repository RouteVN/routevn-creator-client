// Public choices are intentional. Dormant labels stay readable on older packs.
const publicOrder = [
  "backgrounds",
  "characters",
  "itemsProps",
  "visualEffects",
  "backgroundMusic",
  "soundEffects",
];

const defaults = new Map([
  ["characters", "characters"],
  ["characterSprites", "characters"],
  ["animations", "visualEffects"],
  ["particles", "visualEffects"],
]);

export const initialCategories = (context) => {
  const id = defaults.get(context);
  return id ? [id] : undefined;
};

export const stockedCategories = (ids) =>
  publicOrder.filter((id) => ids.includes(id));

// An older art label does not tell us whether a pack contains props.
export const packDetailCategories = (ids = []) =>
  ids.filter((id) => id !== "illustrations");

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
