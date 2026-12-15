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

// The unrestricted request also returns packs with no assignments.
export const appliedCategories = (available, selected = available) => {
  const ids = available.filter((id) => selected.includes(id));
  if (ids.length && ids.length < available.length) return ids;
};

export const sameCategories = (left, right) =>
  left === right ||
  (left?.length === right?.length && left.every((id, i) => id === right[i]));
