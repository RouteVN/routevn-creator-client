import { createIndexedDbClientStore } from "insieme/client";

const CLIENT_STORE_VERSION = "2";

export const buildClientStoreDbName = (projectId) => {
  return `routevn-collab-client:${CLIENT_STORE_VERSION}:${projectId}`;
};

export const createPersistedInMemoryClientStore = async ({
  projectId,
  materializedViews = [],
  logger = () => {},
}) => {
  const store = createIndexedDbClientStore({
    dbName: buildClientStoreDbName(projectId),
    materializedViews,
  });
  await store.init();

  logger({
    level: "debug",
    event: "collab_client_store_ready",
    projectId,
    dbName: buildClientStoreDbName(projectId),
  });

  // The ids of the events this tab writes. Another tab with the same project
  // open writes to the same database, and this tab does not have its changes.
  // An id is listed before its event can be in the database.
  const writtenEventIds = new Set();
  const listEvents = (events) => {
    for (const { id } of events) {
      writtenEventIds.add(id);
    }
  };

  return {
    ...store,
    writtenEventIds,
    insertDraft: (event) => {
      listEvents([event]);
      return store.insertDraft(event);
    },
    insertDrafts: (events) => {
      listEvents(events);
      return store.insertDrafts(events);
    },
    applyCommittedBatch: (batch) => {
      listEvents(batch.events);
      return store.applyCommittedBatch(batch);
    },
  };
};
