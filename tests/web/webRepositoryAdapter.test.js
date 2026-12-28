import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  getTemplateFiles: vi.fn(),
  loadTemplate: vi.fn(),
  resolveProjectResolutionForWrite: vi.fn(),
  scaleTemplateProjectStateForResolution: vi.fn(),
}));

vi.mock("../../src/deps/clients/web/templateLoader.js", () => ({
  getTemplateFiles: mocked.getTemplateFiles,
  loadTemplate: mocked.loadTemplate,
}));

vi.mock("../../src/internal/projectResolution.js", () => ({
  DEFAULT_PROJECT_RESOLUTION: {
    width: 1280,
    height: 720,
  },
  requireProjectResolution: vi.fn(),
  resolveProjectResolutionForWrite: mocked.resolveProjectResolutionForWrite,
  scaleTemplateProjectStateForResolution:
    mocked.scaleTemplateProjectStateForResolution,
}));

import {
  createProjectCreateRepositoryEvent,
  createProjectRepository,
  initialProjectData,
} from "../../src/deps/services/shared/projectRepository.js";
import { loadRepositoryEventsFromClientStore } from "../../src/deps/services/shared/collab/clientStoreHistory.js";
import { COMMAND_EVENT_MODEL } from "../../src/internal/project/commands.js";
import { expectInitializedProjectStorageContract } from "../support/projectInitializationContract.js";
import {
  createInsiemeWebStoreAdapter,
  initializeProject,
  readProjectAppValue,
} from "../../src/deps/clients/web/webRepositoryAdapter.js";

const createObjectStoreNames = (stores) => ({
  contains(name) {
    return stores.has(name);
  },
  [Symbol.iterator]: function* iterator() {
    yield* stores.keys();
  },
});

const createIndexedDbStub = () => {
  const databases = new Map();

  const makeRequest = (executor) => {
    const request = {
      onsuccess: undefined,
      onerror: undefined,
      onupgradeneeded: undefined,
      onblocked: undefined,
      result: undefined,
      error: undefined,
    };

    queueMicrotask(() => {
      executor(request);
    });

    return request;
  };

  const getStoreKey = (storeState, value) => {
    if (Array.isArray(storeState.keyPath)) {
      return JSON.stringify(storeState.keyPath.map((key) => value?.[key]));
    }
    return value?.[storeState.keyPath];
  };

  const createDbHandle = (dbState) => ({
    get objectStoreNames() {
      return createObjectStoreNames(dbState.stores);
    },
    createObjectStore(name, options = {}) {
      if (!dbState.stores.has(name)) {
        dbState.stores.set(name, {
          keyPath: options.keyPath ?? "id",
          records: new Map(),
        });
      }
    },
    deleteObjectStore(name) {
      dbState.stores.delete(name);
    },
    transaction(storeName) {
      const storeState = dbState.stores.get(storeName);
      if (!storeState) {
        throw new Error(`Unknown object store '${storeName}'`);
      }

      return {
        objectStore() {
          return {
            get(key) {
              return makeRequest((request) => {
                request.result = structuredClone(
                  storeState.records.get(
                    Array.isArray(storeState.keyPath)
                      ? JSON.stringify(key)
                      : key,
                  ),
                );
                request.onsuccess?.({ target: request });
              });
            },
            put(value) {
              return makeRequest((request) => {
                const key = getStoreKey(storeState, value);
                storeState.records.set(key, structuredClone(value));
                request.result = key;
                request.onsuccess?.({ target: request });
              });
            },
            delete(key) {
              return makeRequest((request) => {
                storeState.records.delete(
                  Array.isArray(storeState.keyPath) ? JSON.stringify(key) : key,
                );
                request.result = undefined;
                request.onsuccess?.({ target: request });
              });
            },
            clear() {
              return makeRequest((request) => {
                storeState.records.clear();
                request.result = undefined;
                request.onsuccess?.({ target: request });
              });
            },
          };
        },
      };
    },
    close() {},
  });

  return {
    open(name, version) {
      return makeRequest((request) => {
        const previousState = databases.get(name);
        const previousVersion = previousState?.version ?? 0;
        const resolvedVersion =
          Number.isFinite(Number(version)) && Number(version) > 0
            ? Number(version)
            : previousVersion || 1;

        let dbState = previousState;
        const shouldUpgrade = !dbState || resolvedVersion > previousVersion;
        if (!dbState) {
          dbState = {
            name,
            version: resolvedVersion,
            stores: new Map(),
          };
          databases.set(name, dbState);
        }

        const dbHandle = createDbHandle(dbState);
        request.result = dbHandle;

        if (shouldUpgrade) {
          dbState.version = resolvedVersion;
          request.onupgradeneeded?.({
            oldVersion: previousVersion,
            target: {
              result: dbHandle,
            },
          });
        }

        request.onsuccess?.({
          target: {
            result: dbHandle,
          },
        });
      });
    },
    deleteDatabase(name) {
      return makeRequest((request) => {
        databases.delete(name);
        request.result = undefined;
        request.onsuccess?.({ target: request });
      });
    },
  };
};

const deleteDatabase = async (name) =>
  new Promise((resolve) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });

const openDatabase = async (name, version) =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(name, version);
    request.onsuccess = (event) => resolve(event.target.result);
    request.onerror = (event) => reject(event.target.error);
  });

const createLegacyEventsDatabase = async (name) =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains("events")) {
        db.createObjectStore("events", {
          keyPath: "id",
          autoIncrement: true,
        });
      }
    };
    request.onsuccess = (event) => {
      event.target.result.close();
      resolve();
    };
    request.onerror = (event) => reject(event.target.error);
  });

const createRawClientStoreStub = ({
  committed = [],
  drafts = [],
  cursor = 0,
} = {}) => {
  const state = {
    committed: committed.map((event) => structuredClone(event)),
    drafts: drafts.map((event) => structuredClone(event)),
    cursor,
    submitResults: [],
  };

  return {
    writtenEventIds: new Set(),
    async listCommittedAfter({ sinceCommittedId = 0, limit } = {}) {
      const startIndex = Math.max(0, Number(sinceCommittedId) || 0);
      const normalizedLimit =
        Number.isInteger(limit) && limit > 0 ? limit : state.committed.length;
      return state.committed
        .slice(startIndex, startIndex + normalizedLimit)
        .map((event) => structuredClone(event));
    },
    async listDraftsOrdered() {
      return state.drafts.map((event) => structuredClone(event));
    },
    async getCursor() {
      return state.cursor;
    },
    async insertDraft(draft) {
      state.drafts.push({
        draftClock: state.drafts.length + 1,
        ...structuredClone(draft),
      });
    },
    async applyCommittedBatch({ events, nextCursor }) {
      state.committed = (events || []).map((event) => structuredClone(event));
      if (nextCursor !== undefined) {
        state.cursor = Number(nextCursor) || 0;
      }
    },
    async applySubmitResult({ result }) {
      state.submitResults.push(structuredClone(result));
    },
    getState() {
      return structuredClone(state);
    },
  };
};

describe("webRepositoryAdapter", () => {
  beforeEach(async () => {
    globalThis.indexedDB = createIndexedDbStub();
    mocked.getTemplateFiles.mockReset();
    mocked.loadTemplate.mockReset();
    mocked.resolveProjectResolutionForWrite.mockReset();
    mocked.scaleTemplateProjectStateForResolution.mockReset();

    await deleteDatabase("web-adapter-project");
    await deleteDatabase("web-init-project");
    await deleteDatabase("web-template-file-project");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reads repository events from the browser client store and removes the legacy events store", async () => {
    const projectId = "web-adapter-project";
    const committedEvent = {
      ...createProjectCreateRepositoryEvent({
        projectId,
        state: initialProjectData,
      }),
      committedId: 1,
      clientTs: 100,
      serverTs: 100,
    };
    const rawClientStore = createRawClientStoreStub({
      committed: [committedEvent],
      cursor: 1,
    });

    const adapter = await createInsiemeWebStoreAdapter(projectId, {
      rawClientStore,
    });

    await expect(
      loadRepositoryEventsFromClientStore({
        store: adapter,
        projectId,
      }),
    ).resolves.toEqual([
      expect.objectContaining({
        projectId,
        type: "project.create",
      }),
    ]);

    const db = await openDatabase(projectId, 4);
    expect([...db.objectStoreNames]).not.toContain("events");
    db.close();
  });

  it("rejects legacy browser projects that still store repository history in the events store", async () => {
    const projectId = "web-legacy-events-project";
    await createLegacyEventsDatabase(projectId);

    await expect(
      createInsiemeWebStoreAdapter(projectId, {
        rawClientStore: createRawClientStoreStub(),
      }),
    ).rejects.toMatchObject({
      code: "project_store_format_unsupported",
      details: expect.objectContaining({
        projectId,
        reason: "legacy_web_events_store_unsupported",
      }),
    });

    const db = await openDatabase(projectId);
    expect([...db.objectStoreNames]).toContain("events");
    db.close();
  });

  it("initializes project history by seeding bootstrap state into committed history for offline projects", async () => {
    const projectId = "web-init-project";
    const rawClientStore = createRawClientStoreStub();

    mocked.getTemplateFiles.mockResolvedValue([]);
    mocked.loadTemplate.mockResolvedValue(structuredClone(initialProjectData));
    mocked.resolveProjectResolutionForWrite.mockReturnValue(
      structuredClone(initialProjectData.project.resolution),
    );
    mocked.scaleTemplateProjectStateForResolution.mockImplementation(
      (templateData) => templateData,
    );

    await initializeProject({
      projectId,
      template: "blank",
      projectInfo: {
        id: projectId,
        name: "Browser Project",
        language: "ja",
      },
      projectResolution: initialProjectData.project.resolution,
      creatorVersion: 21,
      rawClientStore,
    });

    expect(rawClientStore.getState().committed).toEqual([
      expect.objectContaining({
        projectId,
        type: "project.create",
      }),
    ]);
    expect(rawClientStore.getState().drafts).toEqual([]);
    expect(rawClientStore.getState().cursor).toBe(0);

    const adapter = await createInsiemeWebStoreAdapter(projectId, {
      rawClientStore,
    });
    await expect(
      loadRepositoryEventsFromClientStore({
        store: adapter,
        projectId,
      }),
    ).resolves.toEqual([
      expect.objectContaining({
        projectId,
        type: "project.create",
      }),
    ]);
    const historyStats = await adapter.getRepositoryHistoryStats();
    expect(historyStats).toEqual({
      committedCount: 1,
      latestCommittedId: 1,
      draftCount: 0,
      latestDraftClock: 0,
    });
    const checkpoint = await adapter.loadMaterializedViewCheckpoint({
      viewName: "project_repository_main_state",
      partition: "m",
    });
    const storedCreatorVersion = await adapter.app.get("creatorVersion");
    const storedProjectInfo = await adapter.app.get("projectInfo");

    expectInitializedProjectStorageContract({
      projectId,
      creatorVersion: 21,
      templateState: initialProjectData,
      expectedProjectInfo: {
        id: projectId,
        namespace: "",
        name: "Browser Project",
        description: "",
        language: "ja",
        iconFileId: null,
      },
      draftEvents: rawClientStore.getState().drafts,
      committedEvents: rawClientStore.getState().committed,
      bootstrapEventLocation: "committed",
      checkpoint,
      storedCreatorVersion,
      storedProjectInfo,
      expectedHistoryStats: historyStats,
    });
    await expect(
      readProjectAppValue({
        projectId,
        key: "creatorVersion",
      }),
    ).resolves.toBe(21);
  });

  it("creates a project from a downloaded store template, with its own files and resolution", async () => {
    const projectId = "web-store-template-project";
    const rawClientStore = createRawClientStoreStub();
    const repository = structuredClone(initialProjectData);
    repository.project.resolution = { width: 1280, height: 720 };
    repository.files = {
      items: {
        "image-file-id": {
          id: "image-file-id",
          type: "image",
          mimeType: "image/png",
          size: 3,
          sha256: "a".repeat(64),
        },
      },
      tree: [{ id: "image-file-id" }],
    };

    await initializeProject({
      projectId,
      template: {
        id: "Tp1TemplateOne01",
        repository,
        files: [
          {
            fileId: "image-file-id",
            mimeType: "image/png",
            bytes: new Uint8Array([1, 2, 3]),
          },
        ],
      },
      projectInfo: { id: projectId, name: "Browser Project" },
      creatorVersion: 21,
      rawClientStore,
    });

    expect(mocked.loadTemplate).not.toHaveBeenCalled();
    expect(
      mocked.scaleTemplateProjectStateForResolution,
    ).not.toHaveBeenCalled();
    const [createEvent] = rawClientStore.getState().committed;
    expect(createEvent.payload.state.project.resolution).toEqual({
      width: 1280,
      height: 720,
    });
    const adapter = await createInsiemeWebStoreAdapter(projectId, {
      rawClientStore,
    });
    const storedImage = await adapter.getFile("image-file-id");
    expect(storedImage.type).toBe("image/png");
    expect(new Uint8Array(await storedImage.arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3]),
    );
  });

  it("copies extensionless template assets without requesting Vite raw modules", async () => {
    const projectId = "web-template-file-project";
    const rawClientStore = createRawClientStoreStub();
    const templateState = structuredClone(initialProjectData);
    templateState.files = {
      items: {
        "font-file-id": {
          id: "font-file-id",
          type: "font",
          mimeType: "font/ttf",
          size: 4,
          sha256: "font-sha",
        },
      },
      tree: [{ id: "font-file-id" }],
    };
    const sourceBlob = new Blob([new Uint8Array([0, 1, 0, 0])], {
      type: "application/octet-stream",
    });
    const fetchTemplateFile = vi.fn(async () => ({
      ok: true,
      blob: async () => sourceBlob,
    }));
    vi.stubGlobal("fetch", fetchTemplateFile);

    mocked.getTemplateFiles.mockResolvedValue(["font-file-id"]);
    mocked.loadTemplate.mockResolvedValue(templateState);
    mocked.resolveProjectResolutionForWrite.mockReturnValue(
      structuredClone(templateState.project.resolution),
    );
    mocked.scaleTemplateProjectStateForResolution.mockImplementation(
      (templateData) => templateData,
    );

    await initializeProject({
      projectId,
      template: "blank",
      projectInfo: {
        id: projectId,
        name: "Browser Project",
      },
      projectResolution: templateState.project.resolution,
      creatorVersion: 21,
      rawClientStore,
    });

    expect(fetchTemplateFile).toHaveBeenCalledWith(
      "/templates/blank/files/font-file-id",
    );
    const adapter = await createInsiemeWebStoreAdapter(projectId, {
      rawClientStore,
    });
    const storedFont = await adapter.getFile("font-file-id");
    expect(storedFont.type).toBe("font/ttf");
    expect(new Uint8Array(await storedFont.arrayBuffer())).toEqual(
      new Uint8Array(await sourceBlob.arrayBuffer()),
    );
  });

  it("can replay an initialized project from history after checkpoint loss and later local edits", async () => {
    const projectId = "web-replay-after-checkpoint-loss";
    const folderId = "variables-folder-1";
    const variableId = "variable-1";
    const rawClientStore = createRawClientStoreStub();
    const templateState = structuredClone(initialProjectData);
    templateState.variables = {
      items: {
        [folderId]: {
          id: folderId,
          type: "folder",
          name: "Default",
        },
      },
      tree: [{ id: folderId }],
    };

    mocked.getTemplateFiles.mockResolvedValue([]);
    mocked.loadTemplate.mockResolvedValue(templateState);
    mocked.resolveProjectResolutionForWrite.mockReturnValue(
      structuredClone(templateState.project.resolution),
    );
    mocked.scaleTemplateProjectStateForResolution.mockImplementation(
      (templateData) => templateData,
    );

    await initializeProject({
      projectId,
      template: "blank",
      projectInfo: {
        id: projectId,
        name: "Browser Project",
      },
      projectResolution: templateState.project.resolution,
      creatorVersion: 21,
      rawClientStore,
    });

    await rawClientStore.insertDraft({
      id: "draft-variable-create",
      partition: "m",
      projectId,
      type: "variable.create",
      schemaVersion: COMMAND_EVENT_MODEL.schemaVersion,
      payload: {
        variableId,
        data: {
          type: "variable",
          name: "Score",
          scope: "context",
          variableType: "number",
          default: 0,
          value: 0,
        },
        parentId: folderId,
        index: 0,
      },
      clientTs: 2,
      createdAt: 2,
    });

    const adapter = await createInsiemeWebStoreAdapter(projectId, {
      rawClientStore,
    });
    await adapter.clearMaterializedViewCheckpoints();
    const historyStats = await adapter.getRepositoryHistoryStats();

    const repository = await createProjectRepository({
      projectId,
      store: adapter,
      initialRevision:
        Number(historyStats.committedCount) + Number(historyStats.draftCount),
      historyStats,
      loadEvents: () =>
        loadRepositoryEventsFromClientStore({
          store: adapter,
          projectId,
        }),
    });

    expect(repository.getState().variables.items[folderId]).toMatchObject({
      type: "folder",
      name: "Default",
    });
    expect(repository.getState().variables.items[variableId]).toMatchObject({
      type: "variable",
      name: "Score",
    });
  });

  describe("with the project open in two tabs", () => {
    const projectId = "web-two-tabs";
    const view = { viewName: "scene", partition: "s:1" };
    const checkpoint = (value, partition = view.partition) => ({
      ...view,
      partition,
      viewVersion: "1",
      lastCommittedId: 1,
      value,
      updatedAt: 1,
    });

    // Both tabs write to one database, and each knows what it wrote itself.
    const openTabs = async () => {
      const database = createRawClientStoreStub({
        committed: [{ id: "created", committedId: 1 }],
      });
      const openTab = async () => {
        const writtenEventIds = new Set();
        const adapter = await createInsiemeWebStoreAdapter(projectId, {
          rawClientStore: { ...database, writtenEventIds },
        });
        await adapter.getRepositoryHistoryStats();
        return {
          ...adapter,
          write: async (id) => {
            writtenEventIds.add(id);
            await database.insertDraft({ id });
          },
        };
      };
      return { openTab, first: await openTab(), second: await openTab() };
    };

    it("saves no checkpoint that lacks the other tab's changes", async () => {
      const { openTab, first, second } = await openTabs();
      await first.write("first-1");
      await first.saveMaterializedViewCheckpoint(checkpoint("first"));

      await second.write("second-1");
      await second.saveMaterializedViewCheckpoint(checkpoint("second"));
      await first.write("first-2");
      await first.saveMaterializedViewCheckpoint(checkpoint("first again"));

      // The one kept is from before the tabs differed, and says so.
      const reopened = await openTab();
      await expect(
        reopened.loadMaterializedViewCheckpoint(view),
      ).resolves.toMatchObject({
        value: "first",
        meta: { historyStats: { draftCount: 1, latestDraftClock: 1 } },
      });

      // A tab opened now has every change, and saves again.
      await reopened.saveMaterializedViewCheckpoint(checkpoint("all"));
      await expect(
        (await openTab()).loadMaterializedViewCheckpoint(view),
      ).resolves.toMatchObject({
        value: "all",
        meta: { historyStats: { draftCount: 3, latestDraftClock: 3 } },
      });
    });

    it("reads no checkpoint with changes this tab does not have", async () => {
      const { first, second } = await openTabs();
      await first.saveMaterializedViewCheckpoint(checkpoint("shared", "s:2"));
      await first.write("first-1");
      await first.saveMaterializedViewCheckpoint(checkpoint("first"));

      await expect(
        second.loadMaterializedViewCheckpoint(view),
      ).resolves.toBeUndefined();
      await expect(
        second.loadMaterializedViewCheckpoints({
          viewName: view.viewName,
          partitions: ["s:1", "s:2"],
        }),
      ).resolves.toEqual([expect.objectContaining({ value: "shared" })]);
      await expect(
        first.loadMaterializedViewCheckpoint(view),
      ).resolves.toMatchObject({ value: "first" });
    });

    it("still reads its checkpoints once its drafts are committed", async () => {
      const database = createRawClientStoreStub({
        committed: [{ id: "created", committedId: 1 }],
        drafts: [{ id: "draft-1", draftClock: 1 }],
      });
      const adapter = await createInsiemeWebStoreAdapter(projectId, {
        rawClientStore: database,
      });
      await adapter.saveMaterializedViewCheckpoint(checkpoint("draft"));

      database.listDraftsOrdered = async () => [];
      await database.applyCommittedBatch({
        events: [
          { id: "created", committedId: 1 },
          { id: "draft-1", committedId: 2 },
        ],
      });
      await adapter.getRepositoryHistoryStats();
      await expect(
        adapter.loadMaterializedViewCheckpoint(view),
      ).resolves.toMatchObject({ value: "draft" });
    });
  });

  it("ignores invalid local drafts without deleting them during project load", async () => {
    const projectId = "web-invalid-draft-project";
    const committedEvent = {
      ...createProjectCreateRepositoryEvent({
        projectId,
        state: initialProjectData,
      }),
      committedId: 1,
      clientTs: 100,
      serverTs: 100,
    };
    const committedTagCreate = {
      id: "tag-committed-1",
      partition: "r:images",
      projectId,
      type: "tag.create",
      schemaVersion: COMMAND_EVENT_MODEL.schemaVersion,
      payload: {
        scopeKey: "images",
        tagId: "image-tag-1",
        data: {
          type: "tag",
          name: "Background",
        },
      },
      clientTs: 110,
      serverTs: 110,
      committedId: 2,
    };
    const duplicateDraft = {
      id: "tag-draft-duplicate",
      partition: "r:images",
      projectId,
      type: "tag.create",
      schemaVersion: COMMAND_EVENT_MODEL.schemaVersion,
      payload: {
        scopeKey: "images",
        tagId: "image-tag-2",
        data: {
          type: "tag",
          name: "Background",
        },
      },
      clientTs: 120,
      createdAt: 120,
    };
    const validDraft = {
      ...duplicateDraft,
      id: "tag-draft-valid",
      payload: {
        ...duplicateDraft.payload,
        tagId: "image-tag-3",
        data: {
          type: "tag",
          name: "Foreground",
        },
      },
      clientTs: 130,
      createdAt: 130,
    };
    const rawClientStore = createRawClientStoreStub({
      committed: [committedEvent, committedTagCreate],
      drafts: [duplicateDraft, validDraft],
      cursor: 2,
    });
    const adapter = await createInsiemeWebStoreAdapter(projectId, {
      rawClientStore,
    });

    await expect(
      loadRepositoryEventsFromClientStore({
        store: adapter,
        projectId,
      }),
    ).resolves.toEqual([
      expect.objectContaining({
        type: "project.create",
        repositoryRevision: 1,
      }),
      expect.objectContaining({
        type: "tag.create",
        id: "tag-committed-1",
        repositoryRevision: 2,
      }),
      expect.objectContaining({
        type: "tag.create",
        id: "tag-draft-valid",
        repositoryRevision: 4,
      }),
    ]);

    expect(rawClientStore.getState().submitResults).toEqual([]);
  });
});
