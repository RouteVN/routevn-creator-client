import { describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({ store: undefined }));
vi.mock("insieme/client", () => ({
  createIndexedDbClientStore: () => mocked.store,
}));

import { createPersistedInMemoryClientStore } from "../../src/deps/services/web/collabClientStore.js";

describe("web collab client store", () => {
  it("lists every event it writes before the event is in the database", async () => {
    let store;
    const listedAtWrite = [];
    const write = (events) =>
      listedAtWrite.push(events.map(({ id }) => store.writtenEventIds.has(id)));
    mocked.store = {
      init: vi.fn(),
      insertDraft: vi.fn(async (event) => write([event])),
      insertDrafts: vi.fn(async (events) => write(events)),
      applyCommittedBatch: vi.fn(async ({ events }) => write(events)),
      getCursor: vi.fn(async () => 7),
    };
    store = await createPersistedInMemoryClientStore({ projectId: "p" });

    await store.insertDraft({ id: "a" });
    await store.insertDrafts([{ id: "b" }, { id: "c" }]);
    await store.applyCommittedBatch({ events: [{ id: "d" }], nextCursor: 1 });

    expect(listedAtWrite).toEqual([[true], [true, true], [true]]);
    expect([...store.writtenEventIds]).toEqual(["a", "b", "c", "d"]);
    expect(mocked.store.applyCommittedBatch).toHaveBeenCalledWith({
      events: [{ id: "d" }],
      nextCursor: 1,
    });
    await expect(store.getCursor()).resolves.toBe(7);
  });
});
