const collectStrings = (value, onString) => {
  if (typeof value === "string") {
    onString(value);
    return;
  }
  if (!value || typeof value !== "object") {
    return;
  }
  for (const child of Object.values(value)) {
    collectStrings(child, onString);
  }
};

// Route Graphics does not report the end of a transition that carries on over
// several states or repeats without end, so nobody knows when it stops drawing
// the picture it leaves.
const hasUnreportedTransition = (renderState) =>
  (renderState?.animations ?? []).some(
    ({ type, playback } = {}) =>
      type === "transition" &&
      (playback?.continuity === "persistent" || playback?.loop === true),
  );

// The files of the pictures freed last stay, up to this many bytes, so that a
// quick return to one of them only has to decode it. On a slow device reading a
// file from storage and checking it takes longer than that. The limit is half
// of what one loaded 4K picture takes, and holds about ten of them as files.
const FREED_SOURCE_LIMIT_BYTES = 32 * 1024 * 1024;

// Decides which of the pictures and videos loaded for a canvas can be freed.
// Those that are not needed now stay loaded, for a quick return to them, until
// everything loaded takes more than `limitBytes` of pixels. Then the ones used
// longest ago go first. One that an owner says it needs, or that the canvas
// can still be drawing, is never freed, even past the limit.
export const createPictureMemory = ({ limitBytes }) => {
  const neededByOwner = new Map();
  // Drawn by the last state, or by one before it whose animations can still
  // be running.
  let shown = new Set();
  let lastState;
  const lastUses = new Map();
  let useCount = 0;
  // Those freed last are at the end.
  const freedSources = new Map();

  const markUsed = (key) => {
    useCount += 1;
    lastUses.set(key, useCount);
  };

  const collectShown = (isPicture) => {
    collectStrings(lastState, (value) => {
      if (isPicture(value)) {
        shown.add(value);
        markUsed(value);
      }
    });
  };

  return {
    // Replaces what `owner` needs. No keys means it needs nothing any more.
    setNeeded: (owner, keys = []) => {
      const needed = new Set(keys);
      if (needed.size === 0) {
        neededByOwner.delete(owner);
        return;
      }
      neededByOwner.set(owner, needed);
      needed.forEach(markUsed);
    },

    // Whether an owner needs it now.
    isNeeded: (key) =>
      [...neededByOwner.values()].some((keys) => keys.has(key)),

    // Call before the state is drawn: a state without animations completes
    // while it is drawn.
    stateDrawn: (renderState, isPicture) => {
      lastState = renderState;
      collectShown(isPicture);
    },

    // The animations of the last state are over, and with them those of the
    // states before it.
    stateCompleted: (isPicture) => {
      if (hasUnreportedTransition(lastState)) {
        return;
      }
      shown = new Set();
      collectShown(isPicture);
    },

    // `source` holds the picture's file: `{ buffer, type }`.
    keepFreedSource: (key, source) => {
      freedSources.delete(key);
      freedSources.set(key, source);
      let total = 0;
      for (const { buffer } of freedSources.values()) {
        total += buffer.byteLength;
      }
      for (const [oldestKey, { buffer }] of freedSources) {
        if (total <= FREED_SOURCE_LIMIT_BYTES) {
          break;
        }
        total -= buffer.byteLength;
        freedSources.delete(oldestKey);
      }
    },

    getFreedSource: (key) => freedSources.get(key),

    // `sizes` holds the bytes of every loaded picture, by key.
    selectFreeable: (sizes) => {
      let total = 0;
      for (const size of sizes.values()) {
        total += size;
      }
      const needed = new Set(shown);
      for (const keys of neededByOwner.values()) {
        keys.forEach((key) => needed.add(key));
      }
      const unneeded = [...sizes.keys()]
        .filter((key) => !needed.has(key))
        .sort((a, b) => (lastUses.get(a) ?? 0) - (lastUses.get(b) ?? 0));

      const freeable = [];
      for (const key of unneeded) {
        if (total <= limitBytes) {
          break;
        }
        total -= sizes.get(key);
        freeable.push(key);
        lastUses.delete(key);
      }
      return freeable;
    },
  };
};
