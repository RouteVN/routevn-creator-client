import {
  copyProjectTemplateFiles,
  loadProjectTemplate,
} from "./projectTemplateSource.js";
import {
  assertSupportedProjectState,
  createProjectCreateRepositoryEvent,
} from "../../services/shared/projectRepository.js";
import {
  areRepositoryHistoryStatsEqual,
  getRepositoryHistoryLength,
  loadCommittedEventsFromClientStore,
  loadDraftEventsFromClientStore,
  normalizeRepositoryHistoryStats,
  toBootstrappedCommittedEvent,
} from "../../services/shared/collab/clientStoreHistory.js";
import {
  createMainProjectionState,
  MAIN_PARTITION,
  MAIN_VIEW_NAME,
  MAIN_VIEW_VERSION,
} from "../../services/shared/projectRepositoryViews/shared.js";
import { normalizeProjectLanguage } from "../../../internal/projectLanguage.js";

// Insieme-compatible Web IndexedDB Store Adapter

const REPOSITORY_DB_VERSION = 4;
const MATERIALIZED_VIEW_STORE = "materialized_view_state";
const PROJECT_INFO_KEY = "projectInfo";

const createUnsupportedProjectStoreFormatError = ({
  projectId,
  reason,
  details,
} = {}) => {
  const error = new Error("Unsupported project store format");
  error.code = "project_store_format_unsupported";
  error.details = {
    projectId,
    reason,
    ...(details && typeof details === "object" ? structuredClone(details) : {}),
  };
  return error;
};

const normalizeProjectInfo = (projectInfo = {}) => ({
  id: projectInfo.id ?? "",
  namespace: projectInfo.namespace ?? "",
  nativeApplicationIdentifier: projectInfo.nativeApplicationIdentifier ?? "",
  name: projectInfo.name ?? "",
  description: projectInfo.description ?? "",
  language: normalizeProjectLanguage(projectInfo.language),
  iconFileId: projectInfo.iconFileId ?? null,
});

const openIDB = (name, version, upgradeCallback) => {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, version);
    request.onupgradeneeded = upgradeCallback;
    request.onsuccess = (event) => resolve(event.target.result);
    request.onerror = (event) => reject(event.target.error);
  });
};

const readProjectAppValueFromDb = async (db, key) => {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("app", "readonly");
    const store = transaction.objectStore("app");
    const request = store.get(key);
    request.onsuccess = (event) => {
      const result = event.target.result;
      if (!result?.value) {
        resolve(undefined);
        return;
      }

      try {
        resolve(JSON.parse(result.value));
      } catch {
        resolve(result.value);
      }
    };
    request.onerror = (event) => reject(event.target.error);
  });
};

export const readProjectAppValue = async ({ projectId, key }) => {
  const db = await openIDB(projectId, REPOSITORY_DB_VERSION);

  try {
    return await readProjectAppValueFromDb(db, key);
  } catch (error) {
    const message = String(error?.message || "").toLowerCase();
    if (message.includes("object store") || message.includes("not found")) {
      return undefined;
    }

    throw error;
  } finally {
    db.close();
  }
};

const loadHistoryFromClientStore = async (rawClientStore) => {
  const committedEvents =
    await loadCommittedEventsFromClientStore(rawClientStore);
  const draftEvents = await loadDraftEventsFromClientStore(rawClientStore);

  const latestCommittedId = Number(committedEvents.at(-1)?.committedId) || 0;
  const latestDraftClock = Number(draftEvents.at(-1)?.draftClock) || 0;

  return {
    eventIds: [...committedEvents, ...draftEvents].map(({ id }) => id),
    historyStats: normalizeRepositoryHistoryStats({
      committedCount: committedEvents.length,
      latestCommittedId,
      draftCount: draftEvents.length,
      latestDraftClock,
    }),
  };
};

/**
 * Initialize a new project with IndexedDB.
 */
export const initializeProject = async ({
  projectId,
  template,
  projectInfo,
  projectResolution,
  creatorVersion,
  rawClientStore,
}) => {
  if (!template) {
    throw new Error("Template is required for project initialization");
  }

  // Initialize database
  const adapter = await createInsiemeWebStoreAdapter(projectId, {
    rawClientStore,
  });

  const { templateData, files } = await loadProjectTemplate({
    template,
    language: projectInfo?.language,
    projectResolution,
  });

  // Copy template files to project's IndexedDB
  await copyProjectTemplateFiles({
    files,
    saveFile: ({ fileId, mimeType, bytes }) =>
      adapter.setFile(fileId, new Blob([bytes], { type: mimeType })),
  });

  assertSupportedProjectState(templateData);

  const initialClientTs = Date.now();
  const initialEvent = createProjectCreateRepositoryEvent({
    projectId,
    state: templateData,
    clientTs: initialClientTs,
  });
  if (typeof rawClientStore.applyCommittedBatch !== "function") {
    throw new Error(
      "rawClientStore.applyCommittedBatch is required for web project initialization",
    );
  }
  await rawClientStore.applyCommittedBatch({
    events: [toBootstrappedCommittedEvent(initialEvent, 0)],
  });
  await adapter.saveMaterializedViewCheckpoint({
    viewName: MAIN_VIEW_NAME,
    partition: MAIN_PARTITION,
    viewVersion: MAIN_VIEW_VERSION,
    lastCommittedId: 1,
    value: createMainProjectionState(templateData),
    updatedAt: Date.now(),
  });

  await adapter.app.set("creatorVersion", creatorVersion);
  await adapter.app.set(PROJECT_INFO_KEY, normalizeProjectInfo(projectInfo));
};

/**
 * Creates an Insieme-compatible store adapter using IndexedDB for a specific project.
 * @param {string} projectId - Required project ID to create a unique database.
 */
export const createInsiemeWebStoreAdapter = async (
  projectId,
  { rawClientStore } = {},
) => {
  if (!projectId) {
    throw new Error(
      "Project ID is required. Database must be stored per project.",
    );
  }
  if (!rawClientStore) {
    throw new Error(
      "rawClientStore is required for the web repository adapter",
    );
  }

  let unsupportedLegacyStoreFormatError;

  const db = await openIDB(projectId, REPOSITORY_DB_VERSION, (event) => {
    const idb = event.target.result;
    const previousVersion = Number(event.oldVersion) || 0;
    const hasLegacyEventsStore = idb.objectStoreNames.contains("events");

    if (
      previousVersion > 0 &&
      previousVersion < REPOSITORY_DB_VERSION &&
      hasLegacyEventsStore
    ) {
      unsupportedLegacyStoreFormatError =
        createUnsupportedProjectStoreFormatError({
          projectId,
          reason: "legacy_web_events_store_unsupported",
          details: {
            legacyDbVersion: previousVersion,
          },
        });
      return;
    }

    if (previousVersion > 0 && previousVersion < REPOSITORY_DB_VERSION) {
      if (idb.objectStoreNames.contains(MATERIALIZED_VIEW_STORE)) {
        idb.deleteObjectStore(MATERIALIZED_VIEW_STORE);
      }
    }

    if (!idb.objectStoreNames.contains("app")) {
      idb.createObjectStore("app", { keyPath: "key" });
    }
    if (!idb.objectStoreNames.contains("files")) {
      idb.createObjectStore("files", { keyPath: "id" });
    }
    if (!idb.objectStoreNames.contains(MATERIALIZED_VIEW_STORE)) {
      idb.createObjectStore(MATERIALIZED_VIEW_STORE, {
        keyPath: ["viewName", "partition"],
      });
    }
  });

  if (unsupportedLegacyStoreFormatError) {
    db.close();
    throw unsupportedLegacyStoreFormatError;
  }

  // Another tab can have the same project open and save to the same database.
  // This tab does not get those changes until the project is opened again. The
  // events it has are those in the database when it opened the project, and
  // those it wrote since.
  let openedEventIds;
  // How far this tab has every event of the history.
  let completeUntil;

  const loadHistory = async () => {
    const { eventIds, historyStats } =
      await loadHistoryFromClientStore(rawClientStore);
    openedEventIds ??= new Set(eventIds);
    const hasEveryEvent = eventIds.every(
      (id) => openedEventIds.has(id) || rawClientStore.writtenEventIds.has(id),
    );
    if (hasEveryEvent) {
      completeUntil = {
        committedId: historyStats.latestCommittedId,
        // Counts on after its drafts are committed.
        draftClock: Math.max(
          completeUntil?.draftClock ?? 0,
          historyStats.latestDraftClock,
        ),
      };
    }
    return { historyStats, hasEveryEvent };
  };

  // A checkpoint with events this tab does not have counts revisions in
  // another order, so this tab could not tell which of its own it lacks.
  const canReadCheckpoint = ({ meta }) =>
    !completeUntil ||
    !meta?.historyStats ||
    (meta.historyStats.latestCommittedId <= completeUntil.committedId &&
      meta.historyStats.latestDraftClock <= completeUntil.draftClock);

  return {
    // Insieme store interface
    async listCommittedAfter({ sinceCommittedId, limit } = {}) {
      const committed = await rawClientStore.listCommittedAfter({
        sinceCommittedId,
        limit,
      });
      return Array.isArray(committed) ? committed : [];
    },

    async listDraftsOrdered() {
      const drafts = await rawClientStore.listDraftsOrdered();
      return Array.isArray(drafts) ? drafts : [];
    },

    async getCursor() {
      return Number(await rawClientStore.getCursor()) || 0;
    },

    async applySubmitResult(payload) {
      if (typeof rawClientStore.applySubmitResult !== "function") {
        return undefined;
      }

      return rawClientStore.applySubmitResult(payload);
    },

    async applyCommittedBatch(payload) {
      if (typeof rawClientStore.applyCommittedBatch !== "function") {
        return undefined;
      }

      return rawClientStore.applyCommittedBatch(payload);
    },

    async loadMaterializedViewCheckpoint({ viewName, partition }) {
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(MATERIALIZED_VIEW_STORE, "readonly");
        const store = transaction.objectStore(MATERIALIZED_VIEW_STORE);
        const request = store.get([viewName, partition]);
        request.onsuccess = (event) => {
          const row = event.target.result;
          if (!row || !canReadCheckpoint(row)) {
            resolve(undefined);
            return;
          }
          resolve({
            viewVersion: row.viewVersion,
            lastCommittedId: Number(row.lastCommittedId) || 0,
            value: structuredClone(row.value),
            meta:
              row.meta && typeof row.meta === "object"
                ? structuredClone(row.meta)
                : undefined,
            updatedAt: Number(row.updatedAt) || 0,
          });
        };
        request.onerror = (event) => reject(event.target.error);
      });
    },

    async loadMaterializedViewCheckpoints({ viewName, partitions = [] }) {
      const normalizedPartitions = (partitions || []).filter(
        (partition) => typeof partition === "string" && partition.length > 0,
      );
      if (normalizedPartitions.length === 0) {
        return [];
      }

      return new Promise((resolve, reject) => {
        const transaction = db.transaction(MATERIALIZED_VIEW_STORE, "readonly");
        const store = transaction.objectStore(MATERIALIZED_VIEW_STORE);
        const requests = normalizedPartitions.map(
          (partition) =>
            new Promise((innerResolve, innerReject) => {
              const request = store.get([viewName, partition]);
              request.onsuccess = (event) => {
                const row = event.target.result;
                if (!row || !canReadCheckpoint(row)) {
                  innerResolve(undefined);
                  return;
                }
                innerResolve({
                  partition,
                  viewVersion: row.viewVersion,
                  lastCommittedId: Number(row.lastCommittedId) || 0,
                  value: structuredClone(row.value),
                  meta:
                    row.meta && typeof row.meta === "object"
                      ? structuredClone(row.meta)
                      : undefined,
                  updatedAt: Number(row.updatedAt) || 0,
                });
              };
              request.onerror = (event) => innerReject(event.target.error);
            }),
        );

        Promise.all(requests)
          .then((rows) => resolve(rows.filter(Boolean)))
          .catch(reject);
      });
    },

    async saveMaterializedViewCheckpoint({
      viewName,
      partition,
      viewVersion,
      lastCommittedId,
      value,
      meta,
      updatedAt,
    }) {
      const { historyStats, hasEveryEvent } = await loadHistory();
      // A checkpoint counts as the whole history when the project opens, so
      // one without another tab's changes would hide them. The project is then
      // rebuilt from its history, which has the changes of both.
      if (!hasEveryEvent) {
        return;
      }

      const checkpointMeta = {
        ...(meta && typeof meta === "object" && !Array.isArray(meta)
          ? structuredClone(meta)
          : {}),
        historyStats,
      };

      return new Promise((resolve, reject) => {
        const transaction = db.transaction(
          MATERIALIZED_VIEW_STORE,
          "readwrite",
        );
        const store = transaction.objectStore(MATERIALIZED_VIEW_STORE);
        const request = store.put({
          viewName,
          partition,
          viewVersion,
          lastCommittedId,
          value: structuredClone(value),
          meta: structuredClone(checkpointMeta),
          updatedAt,
        });
        request.onsuccess = () => resolve();
        request.onerror = (event) => reject(event.target.error);
      });
    },

    async deleteMaterializedViewCheckpoint({ viewName, partition }) {
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(
          MATERIALIZED_VIEW_STORE,
          "readwrite",
        );
        const store = transaction.objectStore(MATERIALIZED_VIEW_STORE);
        const request = store.delete([viewName, partition]);
        request.onsuccess = () => resolve();
        request.onerror = (event) => reject(event.target.error);
      });
    },

    async clearMaterializedViewCheckpoints() {
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(
          MATERIALIZED_VIEW_STORE,
          "readwrite",
        );
        const store = transaction.objectStore(MATERIALIZED_VIEW_STORE);
        const request = store.clear();
        request.onsuccess = () => resolve();
        request.onerror = (event) => reject(event.target.error);
      });
    },

    async getRepositoryHistoryStats() {
      return (await loadHistory()).historyStats;
    },

    isRepositoryHistoryStatsEqual(left, right) {
      return areRepositoryHistoryStatsEqual(left, right);
    },

    getRepositoryHistoryLength(stats) {
      return getRepositoryHistoryLength(stats);
    },

    // App-specific key-value store for project info
    app: {
      get: async (key) => {
        return new Promise((resolve, reject) => {
          const transaction = db.transaction("app", "readonly");
          const store = transaction.objectStore("app");
          const request = store.get(key);
          request.onsuccess = (event) => {
            const result = event.target.result;
            if (result && result.value) {
              try {
                resolve(JSON.parse(result.value));
              } catch {
                resolve(result.value);
              }
            } else {
              resolve(null);
            }
          };
          request.onerror = (event) => reject(event.target.error);
        });
      },
      set: async (key, value) => {
        return new Promise((resolve, reject) => {
          const transaction = db.transaction("app", "readwrite");
          const store = transaction.objectStore("app");
          const jsonValue = JSON.stringify(value);
          const request = store.put({ key, value: jsonValue });
          request.onsuccess = () => resolve();
          request.onerror = (event) => reject(event.target.error);
        });
      },
      remove: async (key) => {
        return new Promise((resolve, reject) => {
          const transaction = db.transaction("app", "readwrite");
          const store = transaction.objectStore("app");
          const request = store.delete(key);
          request.onsuccess = () => resolve();
          request.onerror = (event) => reject(event.target.error);
        });
      },
    },

    async getFile(id) {
      return new Promise((resolve, reject) => {
        const transaction = db.transaction("files", "readonly");
        const store = transaction.objectStore("files");
        const request = store.get(id);
        request.onsuccess = (event) => {
          resolve(event.target.result?.data); // data is the Blob
        };
        request.onerror = (event) => reject(event.target.error);
      });
    },

    async setFile(id, data) {
      return new Promise((resolve, reject) => {
        const transaction = db.transaction("files", "readwrite");
        const store = transaction.objectStore("files");
        const request = store.put({ id, data });
        request.onsuccess = () => resolve();
        request.onerror = (event) => reject(event.target.error);
      });
    },

    async deleteFile(id) {
      return new Promise((resolve, reject) => {
        const transaction = db.transaction("files", "readwrite");
        const store = transaction.objectStore("files");
        const request = store.delete(id);
        request.onsuccess = () => resolve();
        request.onerror = (event) => reject(event.target.error);
      });
    },
  };
};
