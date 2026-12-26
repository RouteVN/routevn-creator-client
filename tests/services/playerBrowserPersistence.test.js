import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LOAD_TIMEOUT_MS,
  createPlayerBrowserPersistence,
} from "../../scripts/playerBrowserPersistence.js";

const SAVED = { saveSlots: { 1: { slotId: 1 } } };
const WRITES = {
  clear: undefined,
  saveSlots: { 2: { slotId: 2 } },
  saveGlobalDeviceVariables: { hints: true },
  saveGlobalAccountVariables: { ending: true },
  saveGlobalRuntime: { musicVolume: 20 },
  applyScopedDataUpdates: [
    { scope: "device", path: "variables.hints", op: "set", value: true },
  ],
};

const createStorage = (overrides) => {
  const storage = { load: vi.fn(async () => SAVED), ...overrides };
  for (const name of Object.keys(WRITES)) {
    storage[name] ??= vi.fn(async () => {});
  }
  return storage;
};

const setUp = (...storages) => {
  const createPersistence = vi.fn(() => {
    const next = storages.length > 1 ? storages.shift() : storages[0];
    if (next instanceof Error) {
      throw next;
    }
    return next;
  });
  const onLoadFailed = vi.fn();
  const onProgressNotKept = vi.fn();
  return {
    createPersistence,
    onLoadFailed,
    onProgressNotKept,
    persistence: createPlayerBrowserPersistence({
      createPersistence,
      onLoadFailed,
      onProgressNotKept,
    }),
  };
};

describe("player browser persistence", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("loads and saves through the browser's storage", async () => {
    const storage = createStorage();
    const { persistence, createPersistence, onLoadFailed, onProgressNotKept } =
      setUp(storage);

    expect(await persistence.load()).toBe(SAVED);
    for (const [name, value] of Object.entries(WRITES)) {
      await persistence[name](value);
      if (value) {
        expect(storage[name]).toHaveBeenCalledExactlyOnceWith(value);
      }
    }
    expect(createPersistence).toHaveBeenCalledOnce();
    expect(onLoadFailed).not.toHaveBeenCalled();
    expect(onProgressNotKept).not.toHaveBeenCalled();
  });

  it.each([
    ["there is no storage", new Error("IndexedDB is not available")],
    [
      "opening storage fails",
      createStorage({
        load: vi.fn(async () => {
          throw new Error("denied");
        }),
      }),
    ],
  ])("plays with an empty state when %s", async (_case, storage) => {
    const { persistence, onLoadFailed } = setUp(storage);

    expect(await persistence.load()).toEqual({
      saveSlots: {},
      globalDeviceVariables: {},
      globalAccountVariables: {},
      globalRuntime: {},
      accountViewedRegistry: {},
    });
    expect(onLoadFailed).toHaveBeenCalledOnce();
  });

  it("never writes over saves it could not read", async () => {
    const storage = createStorage({
      load: vi.fn(async () => {
        throw new Error("read failed");
      }),
    });
    const { persistence, onProgressNotKept } = setUp(storage);
    await persistence.load();
    expect(onProgressNotKept).toHaveBeenCalledTimes(1);

    for (const [name, value] of Object.entries(WRITES)) {
      await persistence[name](value);
      expect(storage[name]).not.toHaveBeenCalled();
    }
    // The save the player made is reported again, the other writes are not.
    expect(onProgressNotKept).toHaveBeenCalledTimes(2);
  });

  it("does not wait forever for storage", async () => {
    vi.useFakeTimers();
    const storage = createStorage({ load: () => new Promise(() => {}) });
    const { persistence, onLoadFailed } = setUp(storage);
    const load = persistence.load();
    await vi.advanceTimersByTimeAsync(LOAD_TIMEOUT_MS);

    expect((await load).saveSlots).toEqual({});
    await persistence.saveSlots(WRITES.saveSlots);
    expect(onLoadFailed).toHaveBeenCalledOnce();
    expect(storage.saveSlots).not.toHaveBeenCalled();
  });

  it("opens storage again when its connection was closed", async () => {
    const closed = createStorage({
      saveSlots: vi.fn(async () => {
        throw new Error("The database connection is closing.");
      }),
    });
    const reopened = createStorage();
    const { persistence, createPersistence } = setUp(closed, reopened);
    await persistence.load();
    await persistence.saveSlots(WRITES.saveSlots);
    await persistence.saveGlobalRuntime(WRITES.saveGlobalRuntime);

    expect(reopened.saveSlots).toHaveBeenCalledExactlyOnceWith(
      WRITES.saveSlots,
    );
    expect(reopened.saveGlobalRuntime).toHaveBeenCalledOnce();
    expect(createPersistence).toHaveBeenCalledTimes(2);
  });

  it("reports a save that keeps failing, and tries the next one", async () => {
    const full = createStorage({
      saveSlots: vi.fn(async () => {
        throw new Error("QuotaExceededError");
      }),
    });
    const { persistence } = setUp(full);
    await persistence.load();

    await expect(persistence.saveSlots(WRITES.saveSlots)).rejects.toThrow(
      "QuotaExceededError",
    );
    await persistence.saveGlobalRuntime(WRITES.saveGlobalRuntime);
    expect(full.saveGlobalRuntime).toHaveBeenCalledOnce();
  });

  it("reports every failed save, and other failed writes once until storage works again", async () => {
    let isFull = true;
    const write = vi.fn(async () => {
      if (isFull) {
        throw new Error("QuotaExceededError");
      }
    });
    const { persistence, onProgressNotKept } = setUp(
      createStorage({ saveSlots: write, applyScopedDataUpdates: write }),
    );
    await persistence.load();
    const save = () => persistence.saveSlots(WRITES.saveSlots).catch(() => {});
    const readLine = () =>
      persistence
        .applyScopedDataUpdates(WRITES.applyScopedDataUpdates)
        .catch(() => {});

    await readLine();
    await readLine();
    expect(onProgressNotKept).toHaveBeenCalledTimes(1);
    await save();
    await save();
    expect(onProgressNotKept).toHaveBeenCalledTimes(3);

    isFull = false;
    await readLine();
    isFull = true;
    await readLine();
    await readLine();
    expect(onProgressNotKept).toHaveBeenCalledTimes(4);
  });
});
