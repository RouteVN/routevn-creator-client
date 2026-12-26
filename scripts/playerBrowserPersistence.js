// Saves a web export's progress in the browser's storage, and lets the game
// play without it. Browsers can refuse storage, most often to a game shown
// inside another site's page, and storage can be full or stop working while
// the game runs.

// Some browsers leave a request for storage unanswered.
export const LOAD_TIMEOUT_MS = 10_000;

const createEmptyState = () => ({
  saveSlots: {},
  globalDeviceVariables: {},
  globalAccountVariables: {},
  globalRuntime: {},
  accountViewedRegistry: {},
});

const withTimeout = async (promise, timeoutMs) => {
  let timer;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(
        new Error(
          `Browser storage did not answer in ${timeoutMs / 1000} seconds.`,
        ),
      );
    }, timeoutMs);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
};

export const createPlayerBrowserPersistence = ({
  createPersistence,
  onLoadFailed,
  onProgressNotKept,
  loadTimeoutMs = LOAD_TIMEOUT_MS,
}) => {
  let persistence;

  // A browser can close the connection to its storage, for example while the
  // game is in the background, and nothing works on a closed one. Every
  // operation gives the same result when it runs twice.
  const run = async (operation) => {
    try {
      persistence ??= createPersistence();
      return await operation(persistence);
    } catch {
      persistence = undefined;
      persistence = createPersistence();
      return await operation(persistence);
    }
  };

  // Each new line of the story writes how far the player has read. Reporting
  // every one of those while storage keeps failing would never end, so they
  // report the first failure only. A save the player made is always reported,
  // because its slot looks saved.
  let canWrite = true;
  let isFailing = false;
  const write = async (operation, { isPlayerSave = false } = {}) => {
    if (!canWrite) {
      if (isPlayerSave) {
        onProgressNotKept();
      }
      return;
    }

    try {
      await run(operation);
      isFailing = false;
    } catch (error) {
      if (isPlayerSave || !isFailing) {
        onProgressNotKept();
      }
      isFailing = true;
      throw error;
    }
  };

  return {
    async load() {
      try {
        return await withTimeout(
          run((storage) => storage.load()),
          loadTimeoutMs,
        );
      } catch (error) {
        // Saving writes every save slot at once, so it would replace the
        // slots that could not be read. The engine keeps the progress of this
        // visit in memory, and saving and loading work from there.
        canWrite = false;
        onLoadFailed(error);
        onProgressNotKept();
        return createEmptyState();
      }
    },
    clear: () => write((storage) => storage.clear()),
    saveSlots: (value) =>
      write((storage) => storage.saveSlots(value), { isPlayerSave: true }),
    saveGlobalDeviceVariables: (value) =>
      write((storage) => storage.saveGlobalDeviceVariables(value)),
    saveGlobalAccountVariables: (value) =>
      write((storage) => storage.saveGlobalAccountVariables(value)),
    saveGlobalRuntime: (value) =>
      write((storage) => storage.saveGlobalRuntime(value)),
    applyScopedDataUpdates: (updates) =>
      write((storage) => storage.applyScopedDataUpdates(updates)),
  };
};
