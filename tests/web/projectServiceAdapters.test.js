import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  createInsiemeWebStoreAdapter: vi.fn(),
  initializeProject: vi.fn(),
  readProjectAppValue: vi.fn(),
  listIndexedDbDatabaseNames: vi.fn(),
  createProjectCollabService: vi.fn(),
  createPersistedInMemoryClientStore: vi.fn(),
  loadCommittedCursor: vi.fn(),
  saveCommittedCursor: vi.fn(),
  clearCommittedCursor: vi.fn(),
  createWebSocketTransport: vi.fn(),
  applyCommandToRepository: vi.fn(),
  assertSupportedProjectState: vi.fn(),
}));

vi.mock("../../src/deps/clients/web/webRepositoryAdapter.js", () => ({
  createInsiemeWebStoreAdapter: mocked.createInsiemeWebStoreAdapter,
  initializeProject: mocked.initializeProject,
  readProjectAppValue: mocked.readProjectAppValue,
}));

vi.mock("../../src/deps/clients/web/indexedDb.js", () => ({
  listIndexedDbDatabaseNames: mocked.listIndexedDbDatabaseNames,
}));

vi.mock(
  "../../src/deps/services/shared/collab/createProjectCollabService.js",
  () => ({
    createProjectCollabService: mocked.createProjectCollabService,
  }),
);

vi.mock("../../src/deps/services/web/collabClientStore.js", () => ({
  createPersistedInMemoryClientStore: mocked.createPersistedInMemoryClientStore,
}));

vi.mock("../../src/deps/services/web/collabCommittedCursorStore.js", () => ({
  clearCommittedCursor: mocked.clearCommittedCursor,
  loadCommittedCursor: mocked.loadCommittedCursor,
  saveCommittedCursor: mocked.saveCommittedCursor,
}));

vi.mock(
  "../../src/deps/services/web/collab/createWebSocketTransport.js",
  () => ({
    createWebSocketTransport: mocked.createWebSocketTransport,
  }),
);

vi.mock("../../src/deps/services/shared/projectRepository.js", async () => {
  const actual = await vi.importActual(
    "../../src/deps/services/shared/projectRepository.js",
  );

  return {
    ...actual,
    applyCommandToRepository: mocked.applyCommandToRepository,
    assertSupportedProjectState: mocked.assertSupportedProjectState,
  };
});

import {
  createProjectCreateRepositoryEvent,
  initialProjectData,
} from "../../src/deps/services/shared/projectRepository.js";
import { createWebProjectServiceAdapters } from "../../src/deps/services/web/projectServiceAdapters.js";

const createSessionMock = () => ({
  start: vi.fn(async () => {}),
  stop: vi.fn(async () => {}),
  submitEvent: vi.fn(async () => {}),
  syncNow: vi.fn(async () => {}),
  flushDrafts: vi.fn(async () => {}),
  getActor: vi.fn(() => ({
    userId: "user-1",
    clientId: "client-1",
  })),
  setOnlineTransport: vi.fn(async () => {}),
});

const createRemoteSceneCreateCommand = ({ schemaVersion = 1 } = {}) => ({
  id: "cmd-scene-1",
  partition: "m",
  projectId: "project-1",
  actor: {
    userId: "user-2",
    clientId: "client-2",
  },
  clientTs: 1,
  schemaVersion,
  type: "scene.create",
  payload: {
    sceneId: "scene-1",
    data: {
      name: "Scene 1",
    },
  },
});

describe("web project service adapters", () => {
  beforeEach(() => {
    mocked.createInsiemeWebStoreAdapter.mockReset();
    mocked.initializeProject.mockReset();
    mocked.readProjectAppValue.mockReset();
    mocked.listIndexedDbDatabaseNames.mockReset();
    mocked.createProjectCollabService.mockReset();
    mocked.createPersistedInMemoryClientStore.mockReset();
    mocked.loadCommittedCursor.mockReset();
    mocked.saveCommittedCursor.mockReset();
    mocked.clearCommittedCursor.mockReset();
    mocked.createWebSocketTransport.mockReset();
    mocked.applyCommandToRepository.mockReset();
    mocked.assertSupportedProjectState.mockReset();

    mocked.createPersistedInMemoryClientStore.mockResolvedValue({
      close: vi.fn(async () => {}),
    });
    mocked.listIndexedDbDatabaseNames.mockResolvedValue(new Set());
    mocked.loadCommittedCursor.mockResolvedValue(0);
    mocked.createWebSocketTransport.mockReturnValue({
      kind: "transport",
    });
  });

  it("estimates remaining project storage from the browser quota", async () => {
    const { fileAdapter } = createWebProjectServiceAdapters({
      collabLog: vi.fn(),
      creatorVersion: 1,
    });
    vi.stubGlobal("navigator", {
      storage: { estimate: async () => ({ quota: 1000, usage: 250 }) },
    });
    try {
      expect(await fileAdapter.getAvailableImportBytes()).toBe(750);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("replays repository history from the project store adapter without forcing repository history load", async () => {
    const repositoryEvent = createProjectCreateRepositoryEvent({
      projectId: "project-1",
      state: initialProjectData,
    });
    const repository = {
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const adapter = {
      listCommittedAfter: vi.fn(async () => [structuredClone(repositoryEvent)]),
      listDraftsOrdered: vi.fn(async () => []),
      getCursor: vi.fn(async () => 0),
      app: {
        get: vi.fn(async () => undefined),
        set: vi.fn(async () => {}),
      },
    };
    const session = createSessionMock();
    mocked.createProjectCollabService.mockReturnValue(session);

    const { collabAdapter } = createWebProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });

    const createdSession = await collabAdapter.createSessionForProject({
      projectId: "project-1",
      token: "token-1",
      userId: "user-1",
      clientId: "client-1",
      endpointUrl: "ws://localhost:1234",
      mode: "explicit",
      getRepositoryByProject: async () => repository,
      getStoreByProject: async () => adapter,
      getProjectInfoByProjectId: async () => ({
        name: "Project 1",
        description: "",
      }),
    });

    expect(adapter.listCommittedAfter).toHaveBeenCalledTimes(1);
    expect(session.submitEvent).toHaveBeenCalledTimes(1);
    expect(session.flushDrafts).toHaveBeenCalledTimes(1);
    expect(session.syncNow).toHaveBeenCalledTimes(2);
    expect(createdSession.hasCompletedInitialRemoteSync()).toBe(true);
  });

  it("does not mark initial remote sync complete when synchronization fails", async () => {
    const repository = {
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const adapter = {
      listCommittedAfter: vi.fn(async () => []),
      listDraftsOrdered: vi.fn(async () => []),
      getCursor: vi.fn(async () => 0),
      app: {
        get: vi.fn(async () => undefined),
        set: vi.fn(async () => {}),
      },
    };
    const session = createSessionMock();
    session.syncNow.mockRejectedValue(new Error("sync failed"));
    mocked.createProjectCollabService.mockReturnValue(session);

    const { collabAdapter } = createWebProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });

    const createdSession = await collabAdapter.createSessionForProject({
      projectId: "project-1",
      token: "token-1",
      userId: "user-1",
      clientId: "client-1",
      endpointUrl: "ws://localhost:1234",
      mode: "explicit",
      getRepositoryByProject: async () => repository,
      getStoreByProject: async () => adapter,
      getProjectInfoByProjectId: async () => ({
        name: "Project 1",
        description: "",
      }),
    });

    expect(createdSession.hasCompletedInitialRemoteSync()).toBe(false);
  });

  it("rejects distribution ZIP export outside the Tauri app", async () => {
    const { fileAdapter } = createWebProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });

    await expect(fileAdapter.promptDistributionZipPath()).rejects.toThrow(
      "Distribution ZIP export is only supported",
    );
    await expect(fileAdapter.createDistributionZipStreamed()).rejects.toThrow(
      "Distribution ZIP export is only supported",
    );
  });

  it.each([
    ["repository", new Set(["project-1"])],
    ["collaboration", new Set(["routevn-collab-client:2:project-1"])],
    ["legacy collaboration", new Set(["routevn-collab-client:1:project-1"])],
  ])(
    "rejects existing %s browser storage before initialization",
    async (_, databaseNames) => {
      mocked.listIndexedDbDatabaseNames.mockResolvedValue(databaseNames);
      const { storageAdapter } = createWebProjectServiceAdapters({
        collabLog: () => {},
        creatorVersion: 2,
      });

      await expect(
        storageAdapter.initializeProject({
          projectId: "project-1",
          template: "blank",
          projectInfo: {
            id: "project-1",
            name: "Project One",
          },
          projectResolution: {
            width: 1280,
            height: 720,
          },
        }),
      ).rejects.toThrow(
        "Project storage is not empty. New project initialization requires empty storage.",
      );

      expect(mocked.createPersistedInMemoryClientStore).not.toHaveBeenCalled();
      expect(mocked.initializeProject).not.toHaveBeenCalled();
    },
  );

  it("rejects an existing in-memory collaboration store before initialization", async () => {
    const { storageAdapter } = createWebProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });
    await storageAdapter.createStore({
      reference: {
        projectId: "project-1",
      },
    });

    await expect(
      storageAdapter.initializeProject({
        projectId: "project-1",
        template: "blank",
        projectInfo: {
          id: "project-1",
          name: "Project One",
        },
        projectResolution: {
          width: 1280,
          height: 720,
        },
      }),
    ).rejects.toThrow(
      "Project storage is not empty. New project initialization requires empty storage.",
    );

    expect(mocked.createPersistedInMemoryClientStore).toHaveBeenCalledTimes(1);
    expect(mocked.initializeProject).not.toHaveBeenCalled();
  });

  it("initializes browser projects only after confirming storage is unused", async () => {
    const rawClientStore = {
      close: vi.fn(async () => {}),
    };
    mocked.createPersistedInMemoryClientStore.mockResolvedValue(rawClientStore);
    const { storageAdapter } = createWebProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });
    const payload = {
      projectId: "project-1",
      template: "blank",
      projectInfo: {
        id: "project-1",
        name: "Project One",
      },
      projectResolution: {
        width: 1280,
        height: 720,
      },
    };

    await storageAdapter.initializeProject(payload);

    expect(mocked.listIndexedDbDatabaseNames).toHaveBeenCalledTimes(1);
    expect(mocked.createPersistedInMemoryClientStore).toHaveBeenCalledWith({
      projectId: "project-1",
      logger: expect.any(Function),
    });
    expect(mocked.initializeProject).toHaveBeenCalledWith({
      ...payload,
      creatorVersion: 2,
      rawClientStore,
    });
  });

  it("persists a projection gap for incompatible remote commands", async () => {
    const repository = {
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const adapter = {
      listCommittedAfter: vi.fn(async () => []),
      listDraftsOrdered: vi.fn(async () => []),
      getCursor: vi.fn(async () => 0),
      app: {
        get: vi.fn(async () => undefined),
        set: vi.fn(async () => {}),
        remove: vi.fn(async () => {}),
      },
    };
    const session = createSessionMock();
    mocked.createProjectCollabService.mockReturnValue(session);

    const { collabAdapter } = createWebProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });

    await collabAdapter.createSessionForProject({
      projectId: "project-1",
      token: "token-1",
      userId: "user-1",
      clientId: "client-1",
      mode: "explicit",
      getRepositoryByProject: async () => repository,
      getStoreByProject: async () => adapter,
    });

    const collabConfig = mocked.createProjectCollabService.mock.calls[0][0];
    await collabConfig.onCommittedCommand({
      command: createRemoteSceneCreateCommand({ schemaVersion: 2 }),
      committedEvent: {
        id: "evt-2",
        committedId: 2,
      },
      sourceType: "remote",
      isFromCurrentActor: false,
    });

    expect(mocked.applyCommandToRepository).not.toHaveBeenCalled();
    expect(adapter.app.set).toHaveBeenCalledWith(
      "projectorGap",
      expect.objectContaining({
        commandType: "scene.create",
        remoteSchemaVersion: 2,
        supportedSchemaVersion: 1,
      }),
    );
    expect(adapter.app.remove).not.toHaveBeenCalled();
    expect(mocked.saveCommittedCursor).not.toHaveBeenCalled();
  });

  it("applies compatible remote commands and clears projection-gap state", async () => {
    const repository = {
      getState: vi.fn(() => structuredClone(initialProjectData)),
    };
    const adapter = {
      listCommittedAfter: vi.fn(async () => []),
      listDraftsOrdered: vi.fn(async () => []),
      getCursor: vi.fn(async () => 0),
      app: {
        get: vi.fn(async () => undefined),
        set: vi.fn(async () => {}),
        remove: vi.fn(async () => {}),
      },
    };
    const session = createSessionMock();
    mocked.createProjectCollabService.mockReturnValue(session);
    mocked.applyCommandToRepository.mockResolvedValue({
      events: [{ id: "evt-local-1" }],
      mode: "single",
    });

    const { collabAdapter } = createWebProjectServiceAdapters({
      collabLog: () => {},
      creatorVersion: 2,
    });

    await collabAdapter.createSessionForProject({
      projectId: "project-1",
      token: "token-1",
      userId: "user-1",
      clientId: "client-1",
      mode: "explicit",
      getRepositoryByProject: async () => repository,
      getStoreByProject: async () => adapter,
    });

    const command = createRemoteSceneCreateCommand();
    const collabConfig = mocked.createProjectCollabService.mock.calls[0][0];
    await collabConfig.onCommittedCommand({
      command,
      committedEvent: {
        id: "evt-3",
        committedId: 3,
      },
      sourceType: "remote",
      isFromCurrentActor: false,
    });

    expect(mocked.applyCommandToRepository).toHaveBeenCalledWith({
      repository,
      command,
      projectId: "project-1",
    });
    expect(mocked.saveCommittedCursor).toHaveBeenCalledWith({
      adapter,
      projectId: "project-1",
      cursor: 3,
    });
    expect(adapter.app.remove).toHaveBeenCalledWith("projectorGap");
  });
});
