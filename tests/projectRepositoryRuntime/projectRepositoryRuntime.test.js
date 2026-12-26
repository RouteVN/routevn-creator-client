import { describe, expect, it, vi } from "vitest";
import {
  createProjectRepository,
  createProjectCreateRepositoryEvent,
  createRepositoryCommandEvent,
  initialProjectData,
} from "../../src/deps/services/shared/projectRepository.js";
import {
  createProjectRepositoryRuntime,
  replayEventsToRepositoryState,
} from "../../src/deps/services/shared/projectRepositoryRuntime.js";
import {
  MAIN_VIEW_NAME,
  SCENE_OVERVIEW_VIEW_NAME,
  SCENE_TEXT_STATS_VIEW_NAME,
  SCENE_TEXT_STATS_VIEW_VERSION,
  createMainProjectionState,
} from "../../src/deps/services/shared/projectRepositoryViews/shared.js";
import {
  mainScenePartitionFor,
  scenePartitionFor,
} from "../../src/deps/services/shared/collab/partitions.js";
import { COMMAND_TYPES } from "../../src/internal/project/commands.js";
import { createParticlePreset } from "../../src/pages/particles/support/particlePresets.js";

const createBatchedReducer = (reduceEventToState) => {
  return ({ repositoryState, events }) => {
    let nextState = repositoryState;

    for (const event of events) {
      const reducedState = reduceEventToState({
        repositoryState: nextState,
        event,
      });
      if (reducedState !== undefined) {
        nextState = reducedState;
      }
    }

    return nextState;
  };
};

const createBatchedReducerWithCommandIndex = (reduceEventToState) => {
  return ({ repositoryState, events }) => {
    let nextState = repositoryState;

    for (let index = 0; index < events.length; index += 1) {
      try {
        const reducedState = reduceEventToState({
          repositoryState: nextState,
          event: events[index],
        });
        if (reducedState !== undefined) {
          nextState = reducedState;
        }
      } catch (error) {
        error.details = {
          ...(error?.details && typeof error.details === "object"
            ? error.details
            : {}),
          commandIndex: index,
        };
        throw error;
      }
    }

    return nextState;
  };
};

const createFileReplayReducer = () => {
  return ({ repositoryState, event }) => {
    if (event?.type !== "file.create") {
      return repositoryState;
    }

    const fileId = event?.payload?.fileId;
    const fileData = event?.payload?.data ?? {};

    if (repositoryState?.files?.items?.[fileId]) {
      const error = new Error("payload.fileId must not already exist");
      error.code = "validation_failed";
      throw error;
    }

    const nextState = structuredClone(repositoryState);
    nextState.files.items[fileId] = {
      id: fileId,
      mimeType: fileData.mimeType,
      size: fileData.size,
      sha256: fileData.sha256,
    };
    nextState.files.tree.push({ id: fileId });
    return nextState;
  };
};

const createImageReplayReducer = () => {
  return ({ repositoryState, event }) => {
    if (event?.type !== "image.create") {
      return repositoryState;
    }

    const imageId = event?.payload?.imageId;
    const imageData = event?.payload?.data ?? {};

    if (repositoryState?.images?.items?.[imageId]) {
      const error = new Error("payload.imageId must not already exist");
      error.code = "validation_failed";
      throw error;
    }

    const nextState = structuredClone(repositoryState);
    nextState.images.items[imageId] = {
      id: imageId,
      ...imageData,
    };
    nextState.images.tree.push({ id: imageId });
    return nextState;
  };
};

const createFileCreateEvent = ({ id, fileId }) => ({
  id,
  type: "file.create",
  partition: "m",
  payload: {
    fileId,
    data: {
      mimeType: "image/png",
      size: 123,
      sha256: `hash-${fileId}`,
    },
  },
});

const createInvalidLineCreateEvent = ({ id }) => ({
  id,
  type: "line.create",
  partition: "m",
  payload: {
    sectionId: "missing-section",
  },
});

// Replays file creates and fails every line create.
const createFileReplayReducerWithInvalidLines = () => {
  const reduceFileEventToState = createFileReplayReducer();
  return ({ repositoryState, event }) => {
    if (event?.type === "line.create") {
      const error = new Error(
        "payload.sectionId must reference an existing section",
      );
      error.code = "validation_failed";
      throw error;
    }

    return reduceFileEventToState({ repositoryState, event });
  };
};

const toEventIds = (spy) => spy.mock.calls.map(([{ event }]) => event.id);

const toBatchEventIds = (spy) =>
  spy.mock.calls.map(([{ events }]) => events.map((event) => event.id));

const createSceneRepositoryState = ({
  sceneId = "scene-1",
  sectionId = "section-1",
  lineId,
} = {}) => ({
  project: {
    resolution: {
      width: 1280,
      height: 720,
    },
  },
  story: {
    initialSceneId: sceneId,
  },
  files: {
    items: {},
    tree: [],
  },
  images: {
    items: {},
    tree: [],
  },
  spritesheets: {
    items: {},
    tree: [],
  },
  sounds: {
    items: {},
    tree: [],
  },
  videos: {
    items: {},
    tree: [],
  },
  animations: {
    items: {},
    tree: [],
  },
  particles: {
    items: {},
    tree: [],
  },
  characters: {
    items: {},
    tree: [],
  },
  fonts: {
    items: {},
    tree: [],
  },
  transforms: {
    items: {},
    tree: [],
  },
  colors: {
    items: {},
    tree: [],
  },
  textStyles: {
    items: {},
    tree: [],
  },
  variables: {
    items: {},
    tree: [],
  },
  layouts: {
    items: {},
    tree: [],
  },
  controls: {
    items: {},
    tree: [],
  },
  scenes: {
    items: {
      [sceneId]: {
        id: sceneId,
        type: "scene",
        name: "Scene 1",
        sections: {
          items: {
            [sectionId]: {
              id: sectionId,
              type: "section",
              name: "Section 1",
              lines: {
                items: lineId
                  ? {
                      [lineId]: {
                        id: lineId,
                        actions: {},
                      },
                    }
                  : {},
                tree: lineId ? [{ id: lineId }] : [],
              },
            },
          },
          tree: [{ id: sectionId }],
        },
      },
    },
    tree: [{ id: sceneId }],
  },
});

const createSceneProjectionReducer = () => {
  return ({ repositoryState, event }) => {
    if (event?.type === "project.create") {
      return structuredClone(event.payload.state);
    }

    if (event?.type === "section.create") {
      const nextState = structuredClone(repositoryState);
      const scene = nextState?.scenes?.items?.["scene-1"];
      const sectionId = event?.payload?.sectionId;
      if (!scene || typeof sectionId !== "string" || sectionId.length === 0) {
        throw new Error("payload.sceneId must reference an existing scene");
      }

      if (scene.sections.items[sectionId]) {
        throw new Error("payload.sectionId must not already exist");
      }

      scene.sections.items[sectionId] = {
        id: sectionId,
        type: "section",
        name: event?.payload?.data?.name || "Section",
        lines: {
          items: {},
          tree: [],
        },
      };
      scene.sections.tree.splice(Number(event?.payload?.index) || 0, 0, {
        id: sectionId,
      });
      return nextState;
    }

    if (event?.type === "line.create") {
      const nextState = structuredClone(repositoryState);
      const scene = nextState?.scenes?.items?.["scene-1"];
      const sectionId = event?.payload?.sectionId;
      const section = scene?.sections?.items?.[sectionId];
      const line = event?.payload?.lines?.[0];
      if (!section || !line?.lineId) {
        throw new Error("payload.sectionId must reference an existing section");
      }

      if (section.lines.items[line.lineId]) {
        throw new Error("payload.lines.lineId must not already exist");
      }

      section.lines.items[line.lineId] = {
        id: line.lineId,
        ...line.data,
      };
      section.lines.tree.push({
        id: line.lineId,
      });
      return nextState;
    }

    return repositoryState;
  };
};

describe("projectRepositoryRuntime replay diagnostics", () => {
  it("attaches failing event details when historical replay throws", () => {
    const events = [
      {
        id: "event-1",
        type: "scene.create",
        partition: "m",
        payload: {
          sceneId: "scene-1",
        },
      },
      {
        id: "event-2",
        type: "line.create",
        partition: "s:scene-1",
        payload: {
          sectionId: "missing-section",
        },
      },
    ];

    let error;

    try {
      replayEventsToRepositoryState({
        events,
        untilEventIndex: events.length,
        createInitialState: () => ({
          appliedEventIds: [],
        }),
        reduceEventToState: ({ repositoryState, event }) => {
          if (event.id === "event-2") {
            const replayFailure = new Error(
              "payload.sectionId must reference an existing section",
            );

            replayFailure.code = "validation_failed";
            replayFailure.details = {
              sectionId: "missing-section",
            };
            throw replayFailure;
          }

          return {
            ...repositoryState,
            appliedEventIds: [...repositoryState.appliedEventIds, event.id],
          };
        },
      });
    } catch (caughtError) {
      error = caughtError;
    }

    expect(error).toBeInstanceOf(Error);
    expect(error?.name).toBe("ProjectRepositoryReplayError");
    expect(error?.code).toBe("validation_failed");
    expect(error?.message).toBe(
      "payload.sectionId must reference an existing section",
    );
    expect(error?.details?.sectionId).toBe("missing-section");
    expect(error?.details?.replay).toMatchObject({
      targetEventCount: 2,
      failedEventArrayIndex: 1,
      failedEventOffset: 2,
      failedEvent: {
        arrayIndex: 1,
        eventOffset: 2,
        id: "event-2",
        type: "line.create",
        partition: "s:scene-1",
        payload: {
          sectionId: "missing-section",
        },
      },
    });
    expect(error?.details?.replay?.nearbyEvents).toHaveLength(2);
    expect(error?.cause?.message).toBe(
      "payload.sectionId must reference an existing section",
    );
  });

  it("attaches failing event details when batched historical replay throws", () => {
    const events = [
      {
        id: "event-1",
        type: "scene.create",
        partition: "m",
        payload: {
          sceneId: "scene-1",
        },
      },
      {
        id: "event-2",
        type: "line.create",
        partition: "s:scene-1",
        payload: {
          sectionId: "missing-section",
        },
      },
    ];

    let error;

    try {
      replayEventsToRepositoryState({
        events,
        untilEventIndex: events.length,
        createInitialState: () => ({
          appliedEventIds: [],
        }),
        reduceEventToState: () => {
          throw new Error("reduceEventToState should not be used");
        },
        reduceEventsToState: () => {
          const replayFailure = new Error(
            "payload.sectionId must reference an existing section",
          );

          replayFailure.code = "validation_failed";
          replayFailure.details = {
            sectionId: "missing-section",
            commandIndex: 1,
          };
          throw replayFailure;
        },
      });
    } catch (caughtError) {
      error = caughtError;
    }

    expect(error).toBeInstanceOf(Error);
    expect(error?.name).toBe("ProjectRepositoryReplayError");
    expect(error?.code).toBe("validation_failed");
    expect(error?.details?.sectionId).toBe("missing-section");
    expect(error?.details?.commandIndex).toBe(1);
    expect(error?.details?.replay).toMatchObject({
      targetEventCount: 2,
      failedEventArrayIndex: 1,
      failedEventOffset: 2,
      failedEvent: {
        id: "event-2",
        type: "line.create",
        partition: "s:scene-1",
      },
    });
  });

  it("recovers identical duplicate file.create events during batched historical replay", () => {
    const reduceEventToState = createFileReplayReducer();
    const events = [
      {
        id: "event-1",
        type: "file.create",
        partition: "m",
        payload: {
          fileId: "file-1",
          data: {
            mimeType: "image/png",
            size: 123,
            sha256: "hash-1",
          },
        },
      },
      {
        id: "event-2",
        type: "file.create",
        partition: "m",
        payload: {
          fileId: "file-1",
          data: {
            mimeType: "image/png",
            size: 123,
            sha256: "hash-1",
          },
        },
      },
    ];

    const state = replayEventsToRepositoryState({
      events,
      untilEventIndex: events.length,
      createInitialState: () => structuredClone(initialProjectData),
      reduceEventToState,
      reduceEventsToState:
        createBatchedReducerWithCommandIndex(reduceEventToState),
    });

    expect(state.files.items["file-1"]).toEqual({
      id: "file-1",
      mimeType: "image/png",
      size: 123,
      sha256: "hash-1",
    });
    expect(state.files.tree).toEqual([{ id: "file-1" }]);
  });

  it("recovers duplicate file.create events when batched replay omits command index", () => {
    const reduceEventToState = createFileReplayReducer();
    const events = [
      {
        id: "event-1",
        type: "file.create",
        partition: "m",
        payload: {
          fileId: "file-1",
          data: {
            mimeType: "image/png",
            size: 123,
            sha256: "hash-1",
          },
        },
      },
      {
        id: "event-2",
        type: "file.create",
        partition: "m",
        payload: {
          fileId: "file-1",
          data: {
            mimeType: "image/png",
            size: 123,
            sha256: "hash-1",
          },
        },
      },
    ];

    const state = replayEventsToRepositoryState({
      events,
      untilEventIndex: events.length,
      createInitialState: () => structuredClone(initialProjectData),
      reduceEventToState,
      reduceEventsToState: createBatchedReducer(reduceEventToState),
    });

    expect(state.files.items["file-1"]).toEqual({
      id: "file-1",
      mimeType: "image/png",
      size: 123,
      sha256: "hash-1",
    });
    expect(state.files.tree).toEqual([{ id: "file-1" }]);
  });

  it("recovers duplicate file.create events with compatible legacy file metadata", () => {
    const reduceFileEventToState = createFileReplayReducer();
    const snapshotState = structuredClone(initialProjectData);
    snapshotState.files.items["file-1"] = {
      id: "file-1",
      mimeType: "image/png",
    };
    snapshotState.files.tree = [{ id: "file-1" }];
    const reduceEventToState = ({ repositoryState, event }) => {
      if (event?.type === "project.create") {
        return structuredClone(event.payload.state);
      }

      return reduceFileEventToState({ repositoryState, event });
    };
    const events = [
      {
        id: "event-1",
        type: "project.create",
        partition: "m",
        payload: {
          state: snapshotState,
        },
      },
      {
        id: "event-2",
        type: "file.create",
        partition: "m",
        payload: {
          fileId: "file-1",
          data: {
            mimeType: "image/png",
            size: 123,
            sha256: "hash-1",
          },
        },
      },
    ];

    const state = replayEventsToRepositoryState({
      events,
      untilEventIndex: events.length,
      createInitialState: () => structuredClone(initialProjectData),
      reduceEventToState,
      reduceEventsToState:
        createBatchedReducerWithCommandIndex(reduceEventToState),
    });

    expect(state.files.items["file-1"]).toEqual({
      id: "file-1",
      mimeType: "image/png",
    });
    expect(state.files.tree).toEqual([{ id: "file-1" }]);
  });

  it("recovers identical duplicate image.create events during batched historical replay", () => {
    const reduceEventToState = createImageReplayReducer();
    const events = [
      {
        id: "event-1",
        type: "image.create",
        partition: "m",
        payload: {
          imageId: "image-1",
          data: {
            type: "image",
            name: "Background",
            width: 1280,
            height: 720,
            fileId: "file-1",
            thumbnailFileId: "file-2",
          },
        },
      },
      {
        id: "event-2",
        type: "image.create",
        partition: "m",
        payload: {
          imageId: "image-1",
          data: {
            type: "image",
            name: "Background",
            width: 1280,
            height: 720,
            fileId: "file-1",
            thumbnailFileId: "file-2",
          },
        },
      },
    ];

    const state = replayEventsToRepositoryState({
      events,
      untilEventIndex: events.length,
      createInitialState: () => structuredClone(initialProjectData),
      reduceEventToState,
      reduceEventsToState:
        createBatchedReducerWithCommandIndex(reduceEventToState),
    });

    expect(state.images.items["image-1"]).toEqual({
      id: "image-1",
      type: "image",
      name: "Background",
      width: 1280,
      height: 720,
      fileId: "file-1",
      thumbnailFileId: "file-2",
    });
    expect(state.images.tree).toEqual([{ id: "image-1" }]);
  });

  it("replays only a duplicate file.create on its own during batched historical replay", () => {
    const reduceFileEventToState = createFileReplayReducer();
    const reduceEventToState = vi.fn(reduceFileEventToState);
    const reduceEventsToState = vi.fn(
      createBatchedReducerWithCommandIndex(reduceFileEventToState),
    );
    const events = [
      createFileCreateEvent({ id: "event-1", fileId: "file-1" }),
      createFileCreateEvent({ id: "event-2", fileId: "file-2" }),
      createFileCreateEvent({ id: "event-3", fileId: "file-1" }),
      createFileCreateEvent({ id: "event-4", fileId: "file-3" }),
      createFileCreateEvent({ id: "event-5", fileId: "file-4" }),
    ];

    const state = replayEventsToRepositoryState({
      events,
      untilEventIndex: events.length,
      createInitialState: () => structuredClone(initialProjectData),
      reduceEventToState,
      reduceEventsToState,
    });

    expect(state.files.tree).toEqual([
      { id: "file-1" },
      { id: "file-2" },
      { id: "file-3" },
      { id: "file-4" },
    ]);
    expect(toEventIds(reduceEventToState)).toEqual(["event-3"]);
    expect(toBatchEventIds(reduceEventsToState)).toEqual([
      ["event-1", "event-2", "event-3", "event-4", "event-5"],
      ["event-1", "event-2"],
      ["event-4", "event-5"],
    ]);
  });

  it("reports a failure after a skipped duplicate file.create by its history index", () => {
    const reduceFileEventToState = createFileReplayReducerWithInvalidLines();
    const reduceEventToState = vi.fn(reduceFileEventToState);
    const events = [
      createFileCreateEvent({ id: "event-1", fileId: "file-1" }),
      createFileCreateEvent({ id: "event-2", fileId: "file-1" }),
      createFileCreateEvent({ id: "event-3", fileId: "file-2" }),
      createInvalidLineCreateEvent({ id: "event-4" }),
      createFileCreateEvent({ id: "event-5", fileId: "file-3" }),
    ];

    let error;
    try {
      replayEventsToRepositoryState({
        events,
        untilEventIndex: events.length,
        createInitialState: () => structuredClone(initialProjectData),
        reduceEventToState,
        reduceEventsToState: createBatchedReducerWithCommandIndex(
          reduceFileEventToState,
        ),
      });
    } catch (caughtError) {
      error = caughtError;
    }

    expect(error?.name).toBe("ProjectRepositoryReplayError");
    expect(error?.message).toBe(
      "payload.sectionId must reference an existing section",
    );
    expect(error?.details?.replay).toMatchObject({
      targetEventCount: 5,
      failedEventArrayIndex: 3,
      failedEventOffset: 4,
      failedEvent: {
        arrayIndex: 3,
        id: "event-4",
        type: "line.create",
      },
    });
    expect(toEventIds(reduceEventToState)).toEqual(["event-2", "event-4"]);
  });

  it("replays one event at a time when batched replay omits the index of a duplicate file.create", () => {
    const reduceFileEventToState = createFileReplayReducer();
    const reduceEventToState = vi.fn(reduceFileEventToState);
    const events = [
      createFileCreateEvent({ id: "event-1", fileId: "file-1" }),
      createFileCreateEvent({ id: "event-2", fileId: "file-1" }),
      createFileCreateEvent({ id: "event-3", fileId: "file-2" }),
    ];

    const state = replayEventsToRepositoryState({
      events,
      untilEventIndex: events.length,
      createInitialState: () => structuredClone(initialProjectData),
      reduceEventToState,
      reduceEventsToState: createBatchedReducer(reduceFileEventToState),
    });

    expect(state.files.tree).toEqual([{ id: "file-1" }, { id: "file-2" }]);
    expect(toEventIds(reduceEventToState)).toEqual([
      "event-1",
      "event-2",
      "event-3",
    ]);
  });

  it("reports initial main hydration progress while replaying checkpoint gaps", async () => {
    const events = Array.from({ length: 300 }, (_, index) => ({
      id: `event-${index + 1}`,
      type: "resource.update",
      partition: "m",
      payload: {
        index,
      },
    }));
    const progressUpdates = [];

    const reduceEventToState = ({ repositoryState, event }) => ({
      appliedCount:
        Number(repositoryState?.appliedCount || 0) +
        (Number.isFinite(event?.payload?.index) ? 1 : 0),
    });

    const repository = await createProjectRepositoryRuntime({
      projectId: "project-1",
      store: {
        loadMaterializedViewCheckpoint: async () => ({
          viewName: "project_repository_main_state",
          viewVersion: "1",
          partition: "m",
          lastCommittedId: 0,
          value: {
            appliedCount: 0,
          },
        }),
        saveMaterializedViewCheckpoint: async () => {},
        deleteMaterializedViewCheckpoint: async () => {},
      },
      events,
      createInitialState: () => ({
        appliedCount: 0,
      }),
      reduceEventToState,
      reduceEventsToState: createBatchedReducer(reduceEventToState),
      onHydrationProgress: (progress) => {
        progressUpdates.push(progress);
      },
    });

    expect(repository.getState()).toEqual({
      appliedCount: 300,
    });
    expect(progressUpdates[0]).toEqual({
      current: 0,
      total: 300,
    });
    expect(progressUpdates).toContainEqual({
      current: 256,
      total: 300,
    });
    expect(progressUpdates.at(-1)).toEqual({
      current: 300,
      total: 300,
    });
  });

  it("boots from a current main checkpoint without loading full history", async () => {
    const loadEvents = vi.fn(async () => [
      {
        id: "event-1",
        type: "resource.update",
        partition: "m",
        payload: {
          index: 1,
        },
      },
    ]);

    const reduceEventToState = ({ repositoryState, event }) => ({
      appliedCount:
        Number(repositoryState?.appliedCount || 0) +
        (Number.isFinite(event?.payload?.index) ? 1 : 0),
    });

    const repository = await createProjectRepositoryRuntime({
      projectId: "project-1",
      store: {
        loadMaterializedViewCheckpoint: async () => ({
          viewName: "project_repository_main_state",
          viewVersion: "1",
          partition: "m",
          lastCommittedId: 1,
          value: {
            appliedCount: 1,
          },
        }),
        saveMaterializedViewCheckpoint: async () => {},
        deleteMaterializedViewCheckpoint: async () => {},
      },
      initialRevision: 1,
      loadEvents,
      createInitialState: () => ({
        appliedCount: 0,
      }),
      reduceEventToState,
      reduceEventsToState: createBatchedReducer(reduceEventToState),
    });

    expect(repository.getState()).toEqual({
      appliedCount: 1,
    });
    expect(loadEvents).not.toHaveBeenCalled();

    const events = await repository.loadEvents();

    expect(loadEvents).toHaveBeenCalledTimes(1);
    expect(events).toHaveLength(1);
    expect(repository.getState(1)).toEqual({
      appliedCount: 1,
    });
  });

  it("rehydrates the main state from committed batches without loading full history when no drafts exist", async () => {
    const committedEvents = Array.from({ length: 300 }, (_, index) => ({
      id: `event-${index + 1}`,
      committedId: index + 1,
      type: "resource.update",
      partition: "m",
      payload: {
        index,
      },
    }));
    const loadEvents = vi.fn(async () => committedEvents);
    const listCommittedAfter = vi.fn(
      async ({ sinceCommittedId = 0, limit }) => {
        const startIndex = Math.max(0, Number(sinceCommittedId) || 0);
        const normalizedLimit =
          Number.isInteger(limit) && limit > 0 ? limit : committedEvents.length;
        return committedEvents
          .slice(startIndex, startIndex + normalizedLimit)
          .map((event) => structuredClone(event));
      },
    );

    const reduceEventToState = ({ repositoryState, event }) => ({
      appliedCount:
        Number(repositoryState?.appliedCount || 0) +
        (Number.isFinite(event?.payload?.index) ? 1 : 0),
    });

    const repository = await createProjectRepositoryRuntime({
      projectId: "project-1",
      store: {
        listCommittedAfter,
        loadMaterializedViewCheckpoint: async () => ({
          viewName: "project_repository_main_state",
          viewVersion: "1",
          partition: "m",
          lastCommittedId: 0,
          value: {
            appliedCount: 0,
          },
        }),
        saveMaterializedViewCheckpoint: async () => {},
        deleteMaterializedViewCheckpoint: async () => {},
      },
      initialRevision: committedEvents.length,
      historyStats: {
        committedCount: committedEvents.length,
        latestCommittedId: committedEvents.length,
        draftCount: 0,
        latestDraftClock: 0,
      },
      loadEvents,
      createInitialState: () => ({
        appliedCount: 0,
      }),
      reduceEventToState,
      reduceEventsToState: createBatchedReducer(reduceEventToState),
    });

    expect(repository.getState()).toEqual({
      appliedCount: 300,
    });
    expect(loadEvents).not.toHaveBeenCalled();
    expect(listCommittedAfter).toHaveBeenCalled();
  });

  it("loads historical snapshots from committed batches without loading full history when no drafts exist", async () => {
    const committedEvents = Array.from({ length: 4 }, (_, index) => ({
      id: `event-${index + 1}`,
      committedId: index + 1,
      type: "resource.update",
      partition: "m",
      payload: {
        index,
      },
    }));
    const loadEvents = vi.fn(async () => committedEvents);
    const listCommittedAfter = vi.fn(
      async ({ sinceCommittedId = 0, limit } = {}) => {
        const startIndex = Math.max(0, Number(sinceCommittedId) || 0);
        const normalizedLimit =
          Number.isInteger(limit) && limit > 0 ? limit : committedEvents.length;
        return committedEvents
          .slice(startIndex, startIndex + normalizedLimit)
          .map((event) => structuredClone(event));
      },
    );

    const reduceEventToState = ({ repositoryState, event }) => ({
      appliedIds: [...(repositoryState?.appliedIds || []), event.id],
    });

    const repository = await createProjectRepositoryRuntime({
      projectId: "project-1",
      store: {
        listCommittedAfter,
        loadMaterializedViewCheckpoint: async () => ({
          viewName: "project_repository_main_state",
          viewVersion: "1",
          partition: "m",
          lastCommittedId: 0,
          value: {
            appliedIds: [],
          },
        }),
        saveMaterializedViewCheckpoint: async () => {},
        deleteMaterializedViewCheckpoint: async () => {},
      },
      initialRevision: committedEvents.length,
      historyStats: {
        committedCount: committedEvents.length,
        latestCommittedId: committedEvents.length,
        draftCount: 0,
        latestDraftClock: 0,
      },
      loadEvents,
      createInitialState: () => ({
        appliedIds: [],
      }),
      reduceEventToState,
      reduceEventsToState: createBatchedReducer(reduceEventToState),
    });

    await expect(repository.loadState(2)).resolves.toEqual({
      appliedIds: ["event-1", "event-2"],
    });

    expect(loadEvents).not.toHaveBeenCalled();
    expect(listCommittedAfter).toHaveBeenCalled();
  });

  it("recovers duplicate file.create events while loading historical snapshots from committed batches", async () => {
    const committedEvents = [
      {
        id: "event-1",
        committedId: 1,
        type: "file.create",
        partition: "m",
        payload: {
          fileId: "file-1",
          data: {
            mimeType: "image/png",
            size: 123,
            sha256: "hash-1",
          },
        },
      },
      {
        id: "event-2",
        committedId: 2,
        type: "file.create",
        partition: "m",
        payload: {
          fileId: "file-1",
          data: {
            mimeType: "image/png",
            size: 123,
            sha256: "hash-1",
          },
        },
      },
    ];
    const loadEvents = vi.fn(async () => committedEvents);
    const listCommittedAfter = vi.fn(
      async ({ sinceCommittedId = 0, limit } = {}) => {
        const startIndex = Math.max(0, Number(sinceCommittedId) || 0);
        const normalizedLimit =
          Number.isInteger(limit) && limit > 0 ? limit : committedEvents.length;
        return committedEvents
          .slice(startIndex, startIndex + normalizedLimit)
          .map((event) => structuredClone(event));
      },
    );
    const reduceEventToState = createFileReplayReducer();
    const checkpointState = structuredClone(initialProjectData);
    checkpointState.files.items["file-1"] = {
      id: "file-1",
      mimeType: "image/png",
      size: 123,
      sha256: "hash-1",
    };
    checkpointState.files.tree = [{ id: "file-1" }];

    const repository = await createProjectRepositoryRuntime({
      projectId: "project-1",
      store: {
        listCommittedAfter,
        loadMaterializedViewCheckpoint: async () => ({
          viewName: "project_repository_main_state",
          viewVersion: "1",
          partition: "m",
          lastCommittedId: committedEvents.length,
          value: createMainProjectionState(checkpointState),
          meta: {
            historyStats: {
              committedCount: committedEvents.length,
              latestCommittedId: committedEvents.length,
              draftCount: 0,
              latestDraftClock: 0,
            },
          },
        }),
        saveMaterializedViewCheckpoint: async () => {},
        deleteMaterializedViewCheckpoint: async () => {},
      },
      initialRevision: committedEvents.length,
      historyStats: {
        committedCount: committedEvents.length,
        latestCommittedId: committedEvents.length,
        draftCount: 0,
        latestDraftClock: 0,
      },
      loadEvents,
      createInitialState: () => structuredClone(initialProjectData),
      reduceEventToState,
      reduceEventsToState:
        createBatchedReducerWithCommandIndex(reduceEventToState),
    });

    await expect(repository.loadState(2)).resolves.toMatchObject({
      files: {
        items: {
          "file-1": {
            id: "file-1",
            mimeType: "image/png",
            size: 123,
            sha256: "hash-1",
          },
        },
        tree: [{ id: "file-1" }],
      },
    });

    expect(loadEvents).not.toHaveBeenCalled();
    expect(listCommittedAfter).toHaveBeenCalled();
  });

  it("replays only a duplicate file.create on its own in a later committed batch", async () => {
    // The first batch of committed history holds only events that do not
    // change files.
    const fillerEvents = Array.from({ length: 256 }, (_, index) => ({
      id: `filler-${index + 1}`,
      type: "story.update",
      partition: "m",
      payload: {},
    }));
    const committedEvents = [
      ...fillerEvents,
      createFileCreateEvent({ id: "event-1", fileId: "file-1" }),
      createFileCreateEvent({ id: "event-2", fileId: "file-1" }),
      createFileCreateEvent({ id: "event-3", fileId: "file-2" }),
      createInvalidLineCreateEvent({ id: "event-4" }),
    ].map((event, index) => ({
      ...event,
      committedId: index + 1,
    }));
    const listCommittedAfter = vi.fn(
      async ({ sinceCommittedId = 0, limit } = {}) => {
        const startIndex = Math.max(0, Number(sinceCommittedId) || 0);
        return committedEvents
          .slice(startIndex, startIndex + limit)
          .map((event) => structuredClone(event));
      },
    );
    const loadEvents = vi.fn(async () => committedEvents);
    const reduceFileEventToState = createFileReplayReducerWithInvalidLines();
    const reduceEventToState = vi.fn(reduceFileEventToState);
    const historyStats = {
      committedCount: committedEvents.length,
      latestCommittedId: committedEvents.length,
      draftCount: 0,
      latestDraftClock: 0,
    };

    const repository = await createProjectRepositoryRuntime({
      projectId: "project-1",
      store: {
        listCommittedAfter,
        loadMaterializedViewCheckpoint: async () => ({
          viewName: "project_repository_main_state",
          viewVersion: "1",
          partition: "m",
          lastCommittedId: committedEvents.length,
          value: createMainProjectionState(structuredClone(initialProjectData)),
          meta: {
            historyStats,
          },
        }),
        saveMaterializedViewCheckpoint: async () => {},
        deleteMaterializedViewCheckpoint: async () => {},
      },
      initialRevision: committedEvents.length,
      historyStats,
      loadEvents,
      createInitialState: () => structuredClone(initialProjectData),
      reduceEventToState,
      reduceEventsToState: createBatchedReducerWithCommandIndex(
        reduceFileEventToState,
      ),
    });
    reduceEventToState.mockClear();

    const state = await repository.loadState(committedEvents.length - 1);
    expect(state.files.tree).toEqual([{ id: "file-1" }, { id: "file-2" }]);
    expect(toEventIds(reduceEventToState)).toEqual(["event-2"]);

    reduceEventToState.mockClear();
    let error;
    try {
      await repository.loadState(committedEvents.length);
    } catch (caughtError) {
      error = caughtError;
    }

    expect(error?.name).toBe("ProjectRepositoryReplayError");
    expect(error?.details?.replay).toMatchObject({
      targetEventCount: committedEvents.length,
      failedEventArrayIndex: committedEvents.length - 1,
      failedEvent: {
        arrayIndex: committedEvents.length - 1,
        id: "event-4",
      },
    });
    expect(toEventIds(reduceEventToState)).toEqual(["event-2", "event-4"]);
    expect(loadEvents).not.toHaveBeenCalled();
  });

  it("loads full history before appending new events on a checkpoint-backed repository", async () => {
    const initialEvents = [
      {
        id: "event-1",
        type: "resource.update",
        partition: "m",
        payload: {
          index: 1,
        },
      },
    ];
    const loadEvents = vi.fn(async () => structuredClone(initialEvents));

    const reduceEventToState = ({ repositoryState, event }) => ({
      appliedCount:
        Number(repositoryState?.appliedCount || 0) +
        (Number.isFinite(event?.payload?.index) ? 1 : 0),
    });

    const repository = await createProjectRepositoryRuntime({
      projectId: "project-1",
      store: {
        appendEvent: vi.fn(async () => {}),
        loadMaterializedViewCheckpoint: async () => ({
          viewName: "project_repository_main_state",
          viewVersion: "1",
          partition: "m",
          lastCommittedId: 1,
          value: {
            appliedCount: 1,
          },
        }),
        saveMaterializedViewCheckpoint: async () => {},
        deleteMaterializedViewCheckpoint: async () => {},
      },
      initialRevision: 1,
      loadEvents,
      createInitialState: () => ({
        appliedCount: 0,
      }),
      reduceEventToState,
      reduceEventsToState: createBatchedReducer(reduceEventToState),
    });

    await repository.addEvent({
      id: "event-2",
      type: "resource.update",
      partition: "m",
      payload: {
        index: 2,
      },
    });

    expect(loadEvents).toHaveBeenCalledTimes(1);
    expect(repository.getRevision()).toBe(2);
    await expect(repository.loadEvents()).resolves.toHaveLength(2);
    expect(repository.getState()).toEqual({
      appliedCount: 2,
    });
  });

  it("applies a thumbnail file and particle after a checkpoint cursor exceeds replayed history", async () => {
    const projectId = "project-1";
    const bootstrapEvent = createProjectCreateRepositoryEvent({
      projectId,
      state: initialProjectData,
      commandId: "project-create-1",
      clientTs: 1,
    });
    const loadEvents = vi.fn(async () => [structuredClone(bootstrapEvent)]);
    const savedMainCheckpoints = [];
    const repository = await createProjectRepository({
      projectId,
      store: {
        loadMaterializedViewCheckpoint: async () => ({
          viewName: MAIN_VIEW_NAME,
          viewVersion: "1",
          partition: "m",
          lastCommittedId: 2,
          value: createMainProjectionState(initialProjectData),
        }),
        saveMaterializedViewCheckpoint: async (checkpoint) => {
          savedMainCheckpoints.push(structuredClone(checkpoint));
        },
        deleteMaterializedViewCheckpoint: async () => {},
      },
      initialRevision: 2,
      historyStats: {
        committedCount: 1,
        latestCommittedId: 1,
        draftCount: 1,
        latestDraftClock: 1,
      },
      loadEvents,
    });
    const createEvent = ({ id, type, payload, clientTs }) =>
      createRepositoryCommandEvent({
        command: {
          id,
          projectId,
          partition: "m",
          type,
          payload,
          actor: {
            userId: "user-1",
            clientId: "client-1",
          },
          clientTs,
        },
      });

    await repository.addEvent(
      createEvent({
        id: "file-create-1",
        type: COMMAND_TYPES.FILE_CREATE,
        payload: {
          fileId: "particle-thumbnail-1",
          data: {
            mimeType: "image/webp",
            size: 123,
            sha256: "particle-thumbnail-sha256",
          },
        },
        clientTs: 2,
      }),
    );

    expect(repository.getState().files.items["particle-thumbnail-1"]).toEqual({
      id: "particle-thumbnail-1",
      mimeType: "image/webp",
      size: 123,
      sha256: "particle-thumbnail-sha256",
    });
    const versionRevision = repository.getRevision();
    expect(versionRevision).toBe(3);

    const particleData = createParticlePreset({ presetId: "snow" });
    particleData.thumbnailFileId = "particle-thumbnail-1";
    await expect(
      repository.addEvent(
        createEvent({
          id: "particle-create-1",
          type: COMMAND_TYPES.PARTICLE_CREATE,
          payload: {
            particleId: "particle-1",
            data: particleData,
            parentId: null,
            index: 0,
          },
          clientTs: 3,
        }),
      ),
    ).resolves.toBeUndefined();

    expect(repository.getState().particles.items["particle-1"]).toMatchObject({
      id: "particle-1",
      thumbnailFileId: "particle-thumbnail-1",
    });
    const versionState = await repository.loadState(versionRevision);
    expect(versionState).toMatchObject({
      files: {
        items: {
          "particle-thumbnail-1": {
            id: "particle-thumbnail-1",
          },
        },
      },
    });
    expect(versionState.particles.items["particle-1"]).toBeUndefined();
    expect(
      repository.getState(versionRevision).particles.items["particle-1"],
    ).toBeUndefined();
    expect(repository.getRevision()).toBe(4);
    expect(loadEvents).toHaveBeenCalledTimes(1);
    await expect(repository.loadEvents()).resolves.toHaveLength(3);

    await repository.flushMainCheckpoint();

    expect(savedMainCheckpoints.at(-1)).toMatchObject({
      lastCommittedId: 4,
      value: {
        files: {
          items: {
            "particle-thumbnail-1": {
              id: "particle-thumbnail-1",
            },
          },
        },
        particles: {
          items: {
            "particle-1": {
              id: "particle-1",
              thumbnailFileId: "particle-thumbnail-1",
            },
          },
        },
      },
    });
  });

  it("does not list a saved draft twice when appending loads history", async () => {
    const savedMainCheckpoints = [];
    const reduceEventToState = ({ repositoryState, event }) => ({
      appliedIds: [...(repositoryState?.appliedIds || []), event.id],
    });
    // The draft is saved before it is appended, so the history loaded on
    // demand already holds it.
    const loadEvents = vi.fn(async () => [
      { id: "event-1", type: "resource.update", partition: "m", payload: {} },
      { id: "event-2", type: "resource.update", partition: "m", payload: {} },
      { id: "event-3", type: "resource.update", partition: "m", payload: {} },
    ]);
    const repository = await createProjectRepositoryRuntime({
      projectId: "project-1",
      store: {
        loadMaterializedViewCheckpoint: async () => ({
          viewName: MAIN_VIEW_NAME,
          viewVersion: "1",
          partition: "m",
          lastCommittedId: 1,
          value: {
            appliedIds: ["event-1"],
          },
        }),
        saveMaterializedViewCheckpoint: async (checkpoint) => {
          savedMainCheckpoints.push(structuredClone(checkpoint));
        },
        deleteMaterializedViewCheckpoint: async () => {},
      },
      initialRevision: 1,
      loadEvents,
      createInitialState: () => ({
        appliedIds: [],
      }),
      reduceEventToState,
      reduceEventsToState: createBatchedReducer(reduceEventToState),
    });

    await repository.addEvents([
      { id: "event-2", type: "resource.update", partition: "m", payload: {} },
      { id: "event-3", type: "resource.update", partition: "m", payload: {} },
    ]);

    expect(repository.getRevision()).toBe(3);
    expect((await repository.loadEvents()).map((event) => event.id)).toEqual([
      "event-1",
      "event-2",
      "event-3",
    ]);
    expect(repository.getState()).toEqual({
      appliedIds: ["event-1", "event-2", "event-3"],
    });

    await repository.flushMainCheckpoint();

    expect(savedMainCheckpoints.at(-1)).toMatchObject({
      lastCommittedId: 3,
    });
  });

  it("applies a saved draft once when the checkpoint revision is past loaded history", async () => {
    const reduceEventToState = ({ repositoryState, event }) => ({
      appliedIds: [...(repositoryState?.appliedIds || []), event.id],
    });
    const repository = await createProjectRepositoryRuntime({
      projectId: "project-1",
      store: {
        loadMaterializedViewCheckpoint: async () => ({
          viewName: MAIN_VIEW_NAME,
          viewVersion: "1",
          partition: "m",
          lastCommittedId: 5,
          value: {
            appliedIds: ["event-1"],
          },
        }),
        saveMaterializedViewCheckpoint: async () => {},
        deleteMaterializedViewCheckpoint: async () => {},
      },
      initialRevision: 5,
      loadEvents: async () => [
        { id: "event-1", type: "resource.update", partition: "m", payload: {} },
        { id: "event-2", type: "resource.update", partition: "m", payload: {} },
      ],
      createInitialState: () => ({
        appliedIds: [],
      }),
      reduceEventToState,
      reduceEventsToState: createBatchedReducer(reduceEventToState),
    });

    await repository.addEvent({
      id: "event-2",
      type: "resource.update",
      partition: "m",
      payload: {},
    });

    expect(repository.getState()).toEqual({
      appliedIds: ["event-1", "event-2"],
    });
    await expect(repository.loadEvents()).resolves.toHaveLength(2);
  });

  it("keeps batch event revisions ahead of a checkpoint cursor after filtered history", async () => {
    const loadEvents = vi.fn(async () => [
      {
        id: "event-1",
        type: "resource.update",
        partition: "m",
        payload: {},
      },
    ]);
    const savedMainCheckpoints = [];
    const reduceEventToState = ({ repositoryState, event }) => ({
      appliedIds: [...(repositoryState?.appliedIds || []), event.id],
    });
    const repository = await createProjectRepositoryRuntime({
      projectId: "project-1",
      store: {
        loadMaterializedViewCheckpoint: async () => ({
          viewName: MAIN_VIEW_NAME,
          viewVersion: "1",
          partition: "m",
          lastCommittedId: 3,
          value: {
            appliedIds: ["event-1"],
          },
        }),
        saveMaterializedViewCheckpoint: async (checkpoint) => {
          savedMainCheckpoints.push(structuredClone(checkpoint));
        },
        deleteMaterializedViewCheckpoint: async () => {},
      },
      initialRevision: 3,
      historyStats: {
        committedCount: 1,
        latestCommittedId: 1,
        draftCount: 2,
        latestDraftClock: 2,
      },
      loadEvents,
      createInitialState: () => ({
        appliedIds: [],
      }),
      reduceEventToState,
      reduceEventsToState: createBatchedReducer(reduceEventToState),
    });

    await repository.addEvents([
      {
        id: "event-2",
        type: "resource.update",
        partition: "m",
        payload: {},
      },
      {
        id: "event-3",
        type: "resource.update",
        partition: "m",
        payload: {},
      },
    ]);

    expect(repository.getState()).toEqual({
      appliedIds: ["event-1", "event-2", "event-3"],
    });
    expect(repository.getRevision()).toBe(5);
    expect(loadEvents).toHaveBeenCalledTimes(1);
    await expect(repository.loadEvents()).resolves.toHaveLength(3);
    await expect(repository.loadState(4)).resolves.toEqual({
      appliedIds: ["event-1", "event-2"],
    });

    await repository.flushMainCheckpoint();

    expect(savedMainCheckpoints.at(-1)).toMatchObject({
      lastCommittedId: 5,
      value: {
        appliedIds: ["event-1", "event-2", "event-3"],
      },
    });
  });

  it("rebuilds a stale scene overview from paged committed history on a checkpoint-backed repository", async () => {
    const sceneId = "scene-1";
    const mainState = {
      project: {
        resolution: {
          width: 1280,
          height: 720,
        },
      },
      story: {
        initialSceneId: sceneId,
      },
      files: {
        items: {},
        tree: [],
      },
      images: {
        items: {},
        tree: [],
      },
      spritesheets: {
        items: {},
        tree: [],
      },
      sounds: {
        items: {},
        tree: [],
      },
      videos: {
        items: {},
        tree: [],
      },
      animations: {
        items: {},
        tree: [],
      },
      particles: {
        items: {},
        tree: [],
      },
      characters: {
        items: {},
        tree: [],
      },
      fonts: {
        items: {},
        tree: [],
      },
      transforms: {
        items: {},
        tree: [],
      },
      colors: {
        items: {},
        tree: [],
      },
      textStyles: {
        items: {},
        tree: [],
      },
      variables: {
        items: {},
        tree: [],
      },
      layouts: {
        items: {},
        tree: [],
      },
      controls: {
        items: {},
        tree: [],
      },
      scenes: {
        items: {
          [sceneId]: {
            id: sceneId,
            type: "scene",
            name: "Fresh Scene",
            position: {
              x: 10,
              y: 20,
            },
            sections: {
              items: {},
              tree: [],
            },
          },
        },
        tree: [{ id: sceneId }],
      },
    };
    const irrelevantTailEvents = Array.from({ length: 500 }, (_, index) => ({
      id: `image-create-${index + 1}`,
      committedId: 205 + index * 2,
      type: "image.create",
      partition: "m",
      payload: {
        imageId: `image-${index + 1}`,
        data: {
          fileId: `file-${index + 1}`,
        },
      },
    }));
    const committedEvents = [
      {
        id: "event-1",
        committedId: 101,
        type: "project.create",
        partition: "m",
        payload: {
          state: structuredClone(mainState),
        },
      },
      ...irrelevantTailEvents,
      {
        id: "event-502",
        committedId: 5000,
        type: "line.update",
        partition: scenePartitionFor(sceneId),
        payload: {
          lineId: "line-1",
          data: {},
        },
      },
    ];
    const loadEvents = vi.fn(async () => structuredClone(committedEvents));
    const listCommittedAfter = vi.fn(
      async ({ sinceCommittedId = 0, limit } = {}) => {
        const normalizedLimit =
          Number.isInteger(limit) && limit > 0 ? limit : committedEvents.length;
        return committedEvents
          .filter((event) => event.committedId > Number(sinceCommittedId || 0))
          .slice(0, normalizedLimit)
          .map((event) => structuredClone(event));
      },
    );

    const reduceEventToState = ({ repositoryState }) => repositoryState;

    const repository = await createProjectRepositoryRuntime({
      projectId: "project-1",
      store: {
        listCommittedAfter,
        loadMaterializedViewCheckpoint: async ({ viewName, partition }) => {
          if (viewName === MAIN_VIEW_NAME && partition === "m") {
            return {
              viewName,
              viewVersion: "1",
              partition,
              lastCommittedId: committedEvents.length,
              value: structuredClone(mainState),
            };
          }

          if (
            viewName === SCENE_OVERVIEW_VIEW_NAME &&
            partition === scenePartitionFor(sceneId)
          ) {
            return {
              viewName,
              viewVersion: "1",
              partition,
              lastCommittedId: 1,
              value: {
                sceneId,
                name: "Stale Scene",
                position: {
                  x: 0,
                  y: 0,
                },
                outgoingSceneIds: [],
                sections: [],
              },
              meta: {
                historyStats: {
                  committedCount: 1,
                  latestCommittedId: 101,
                  draftCount: 0,
                  latestDraftClock: 0,
                },
              },
            };
          }

          return undefined;
        },
        saveMaterializedViewCheckpoint: async () => {},
        deleteMaterializedViewCheckpoint: async () => {},
      },
      initialRevision: committedEvents.length,
      historyStats: {
        committedCount: committedEvents.length,
        latestCommittedId: 5000,
        draftCount: 0,
        latestDraftClock: 0,
      },
      loadEvents,
      createInitialState: () => ({
        appliedCount: 0,
      }),
      reduceEventToState,
      reduceEventsToState: createBatchedReducer(reduceEventToState),
    });

    listCommittedAfter.mockClear();

    const overview = await repository.getSceneOverview(sceneId);

    expect(loadEvents).not.toHaveBeenCalled();
    expect(listCommittedAfter).toHaveBeenCalled();
    expect(listCommittedAfter).toHaveBeenCalledWith({
      sinceCommittedId: 4499,
      limit: 501,
    });
    expect(overview).toMatchObject({
      sceneId,
      name: "Fresh Scene",
    });
  });

  it("loads fresh scene overviews from committed and draft tails without hydrating full history", async () => {
    const sceneIds = ["scene-1", "scene-2"];
    const mainState = {
      project: {},
      story: {
        initialSceneId: "scene-1",
      },
      layouts: {
        items: {},
        tree: [],
      },
      controls: {
        items: {},
        tree: [],
      },
      scenes: {
        items: Object.fromEntries(
          sceneIds.map((sceneId, index) => [
            sceneId,
            {
              id: sceneId,
              type: "scene",
              name: `Scene ${index + 1}`,
              position: {
                x: index * 100,
                y: 0,
              },
              sections: {
                items: {},
                tree: [],
              },
            },
          ]),
        ),
        tree: sceneIds.map((sceneId) => ({ id: sceneId })),
      },
    };
    const committedEvents = [
      createProjectCreateRepositoryEvent({
        projectId: "project-1",
        state: mainState,
      }),
      {
        id: "image-create-1",
        projectId: "project-1",
        partition: "m",
        type: "image.create",
        schemaVersion: 1,
        payload: {
          imageId: "image-1",
          data: {
            fileId: "file-1",
          },
        },
      },
    ].map((event, index) => ({
      ...structuredClone(event),
      committedId: index + 1,
    }));
    const draftEvents = [
      {
        id: "draft-image-create-1",
        draftClock: 1,
        projectId: "project-1",
        partition: "m",
        type: "image.create",
        schemaVersion: 1,
        payload: {
          imageId: "image-2",
          data: {
            fileId: "file-2",
          },
        },
      },
    ];
    const historyLength = committedEvents.length + draftEvents.length;
    const currentHistoryStats = {
      committedCount: committedEvents.length,
      latestCommittedId: committedEvents.length,
      draftCount: draftEvents.length,
      latestDraftClock: 1,
    };
    const checkpoints = Object.fromEntries(
      sceneIds.map((sceneId) => {
        const partition = scenePartitionFor(sceneId);
        return [
          partition,
          {
            viewName: SCENE_OVERVIEW_VIEW_NAME,
            viewVersion: "1",
            partition,
            lastCommittedId: 1,
            value: {
              sceneId,
              name: mainState.scenes.items[sceneId].name,
              position: structuredClone(
                mainState.scenes.items[sceneId].position,
              ),
              outgoingSceneIds: [],
              sections: [],
            },
            meta: {
              historyStats: structuredClone(currentHistoryStats),
            },
          },
        ];
      }),
    );
    const loadEvents = vi.fn(async () => structuredClone(committedEvents));
    const listCommittedAfter = vi.fn(
      async ({ sinceCommittedId = 0, limit } = {}) => {
        const startIndex = Math.max(0, Number(sinceCommittedId) || 0);
        const normalizedLimit =
          Number.isInteger(limit) && limit > 0 ? limit : committedEvents.length;
        return committedEvents
          .slice(startIndex, startIndex + normalizedLimit)
          .map((event) => structuredClone(event));
      },
    );
    const listDraftsOrdered = vi.fn(async () => structuredClone(draftEvents));
    const saveMaterializedViewCheckpoint = vi.fn(async () => {});
    const reduceEventToState = ({ repositoryState, event }) =>
      event?.payload?.state
        ? structuredClone(event.payload.state)
        : repositoryState;

    const repository = await createProjectRepositoryRuntime({
      projectId: "project-1",
      store: {
        listCommittedAfter,
        listDraftsOrdered,
        loadMaterializedViewCheckpoint: async ({ viewName, partition }) => {
          if (viewName === MAIN_VIEW_NAME && partition === "m") {
            return {
              viewName,
              viewVersion: "1",
              partition,
              lastCommittedId: historyLength,
              value: structuredClone(mainState),
            };
          }

          return checkpoints[partition];
        },
        loadMaterializedViewCheckpoints: async ({ partitions }) =>
          partitions
            .map((partition) => checkpoints[partition])
            .filter(Boolean)
            .map((checkpoint) => structuredClone(checkpoint)),
        saveMaterializedViewCheckpoint,
        deleteMaterializedViewCheckpoint: async () => {},
      },
      initialRevision: historyLength,
      historyStats: currentHistoryStats,
      loadEvents,
      createInitialState: () => ({
        scenes: {
          items: {},
          tree: [],
        },
      }),
      reduceEventToState,
      reduceEventsToState: createBatchedReducer(reduceEventToState),
    });

    listCommittedAfter.mockClear();

    const overviews = await repository.loadSceneOverviews({ sceneIds });

    expect(Object.keys(overviews)).toEqual(sceneIds);
    expect(loadEvents).not.toHaveBeenCalled();
    expect(listCommittedAfter).toHaveBeenCalledTimes(1);
    expect(
      listCommittedAfter.mock.calls.map(([call]) => call.sinceCommittedId),
    ).toEqual([1]);
    expect(listDraftsOrdered).toHaveBeenCalledTimes(1);
    expect(saveMaterializedViewCheckpoint).not.toHaveBeenCalled();

    listCommittedAfter.mockClear();
    listDraftsOrdered.mockClear();

    await repository.loadSceneOverviews({ sceneIds });

    expect(listCommittedAfter).not.toHaveBeenCalled();
    expect(listDraftsOrdered).not.toHaveBeenCalled();
    expect(loadEvents).not.toHaveBeenCalled();
  });

  it("reads live history stats when loading cached scene text stats", async () => {
    const sceneId = "scene-1";
    const repositoryState = createSceneRepositoryState({ sceneId });
    const partition = scenePartitionFor(sceneId);
    const textStats = {
      lineCount: 2,
      wordCount: 8,
      characterCount: 32,
      language: "en",
    };
    const initialHistoryStats = {
      committedCount: 0,
      latestCommittedId: 0,
      draftCount: 1,
      latestDraftClock: 1,
    };
    const liveHistoryStats = {
      ...initialHistoryStats,
      latestDraftClock: 2,
    };
    const deleteMaterializedViewCheckpoint = vi.fn(async () => {});
    const getRepositoryHistoryStats = vi.fn(async () =>
      structuredClone(liveHistoryStats),
    );
    const repository = await createProjectRepositoryRuntime({
      projectId: "project-1",
      store: {
        getRepositoryHistoryStats,
        listCommittedAfter: async () => [],
        loadMaterializedViewCheckpoint: async ({ viewName, partition }) => {
          if (viewName === MAIN_VIEW_NAME && partition === "m") {
            return {
              viewName,
              viewVersion: "1",
              partition,
              lastCommittedId: 0,
              value: createMainProjectionState(repositoryState),
            };
          }

          return undefined;
        },
        loadMaterializedViewCheckpoints: async ({ viewName, partitions }) => {
          if (
            viewName !== SCENE_TEXT_STATS_VIEW_NAME ||
            !partitions.includes(partition)
          ) {
            return [];
          }

          return [
            {
              viewName,
              viewVersion: SCENE_TEXT_STATS_VIEW_VERSION,
              partition,
              lastCommittedId: 0,
              value: structuredClone(textStats),
              meta: {
                historyStats: structuredClone(liveHistoryStats),
              },
            },
          ];
        },
        saveMaterializedViewCheckpoint: async () => {},
        deleteMaterializedViewCheckpoint,
      },
      events: [],
      initialRevision: 0,
      historyStats: initialHistoryStats,
      createInitialState: () => structuredClone(repositoryState),
      reduceEventToState: ({ repositoryState: currentState }) => currentState,
      reduceEventsToState: ({ repositoryState: currentState }) => currentState,
    });

    await expect(
      repository.loadSceneTextStats({ sceneIds: [sceneId] }),
    ).resolves.toEqual({
      [sceneId]: textStats,
    });
    expect(getRepositoryHistoryStats).toHaveBeenCalledTimes(1);
    expect(deleteMaterializedViewCheckpoint).not.toHaveBeenCalled();
  });

  it("pages committed history when activating a scene on a checkpoint-backed repository without drafts", async () => {
    const sceneId = "scene-1";
    const sectionId = "section-1";
    const lineId = "line-1";
    const fullRepositoryState = {
      project: {
        resolution: {
          width: 1280,
          height: 720,
        },
      },
      story: {
        initialSceneId: sceneId,
      },
      files: {
        items: {},
        tree: [],
      },
      images: {
        items: {},
        tree: [],
      },
      spritesheets: {
        items: {},
        tree: [],
      },
      sounds: {
        items: {},
        tree: [],
      },
      videos: {
        items: {},
        tree: [],
      },
      animations: {
        items: {},
        tree: [],
      },
      particles: {
        items: {},
        tree: [],
      },
      characters: {
        items: {},
        tree: [],
      },
      fonts: {
        items: {},
        tree: [],
      },
      transforms: {
        items: {},
        tree: [],
      },
      colors: {
        items: {},
        tree: [],
      },
      textStyles: {
        items: {},
        tree: [],
      },
      variables: {
        items: {},
        tree: [],
      },
      layouts: {
        items: {},
        tree: [],
      },
      controls: {
        items: {},
        tree: [],
      },
      scenes: {
        items: {
          [sceneId]: {
            id: sceneId,
            type: "scene",
            name: "Projected Scene",
            position: {
              x: 10,
              y: 20,
            },
            sections: {
              items: {
                [sectionId]: {
                  id: sectionId,
                  type: "section",
                  name: "Section 1",
                  lines: {
                    items: {
                      [lineId]: {
                        id: lineId,
                        actions: {},
                      },
                    },
                    tree: [{ id: lineId }],
                  },
                },
              },
              tree: [{ id: sectionId }],
            },
          },
        },
        tree: [{ id: sceneId }],
      },
    };
    const committedEvents = [
      createProjectCreateRepositoryEvent({
        projectId: "project-1",
        state: fullRepositoryState,
      }),
    ].map((event, index) => ({
      ...structuredClone(event),
      committedId: index + 1,
    }));
    const loadEvents = vi.fn(async () => structuredClone(committedEvents));
    const listCommittedAfter = vi.fn(
      async ({ sinceCommittedId = 0, limit } = {}) => {
        const startIndex = Math.max(0, Number(sinceCommittedId) || 0);
        const normalizedLimit =
          Number.isInteger(limit) && limit > 0 ? limit : committedEvents.length;
        return committedEvents
          .slice(startIndex, startIndex + normalizedLimit)
          .map((event) => structuredClone(event));
      },
    );

    const reduceEventToState = ({ repositoryState, event }) =>
      event?.payload?.state
        ? structuredClone(event.payload.state)
        : repositoryState;

    const repository = await createProjectRepositoryRuntime({
      projectId: "project-1",
      store: {
        listCommittedAfter,
        loadMaterializedViewCheckpoint: async ({ viewName, partition }) => {
          if (viewName === MAIN_VIEW_NAME && partition === "m") {
            return {
              viewName,
              viewVersion: "1",
              partition,
              lastCommittedId: 1,
              value: createMainProjectionState(fullRepositoryState),
            };
          }

          return undefined;
        },
        saveMaterializedViewCheckpoint: async () => {},
        deleteMaterializedViewCheckpoint: async () => {},
      },
      initialRevision: committedEvents.length,
      historyStats: {
        committedCount: committedEvents.length,
        latestCommittedId: committedEvents.length,
        draftCount: 0,
        latestDraftClock: 0,
      },
      loadEvents,
      createInitialState: () => ({
        scenes: {
          items: {},
          tree: [],
        },
      }),
      reduceEventToState,
      reduceEventsToState: createBatchedReducer(reduceEventToState),
    });

    await repository.setActiveSceneId(sceneId);

    expect(loadEvents).not.toHaveBeenCalled();
    expect(listCommittedAfter).toHaveBeenCalled();
    expect(
      repository.getState().scenes.items[sceneId].sections.items[sectionId]
        .lines.items[lineId],
    ).toMatchObject({
      id: lineId,
    });
  });

  it.each([
    { reason: "another scene", lastSceneId: "scene-3" },
    { reason: "the scene already active", lastSceneId: "scene-1" },
  ])(
    "keeps $reason active when it was asked for while a scene still loaded",
    async ({ lastSceneId }) => {
      const sceneIds = ["scene-1", "scene-2", "scene-3"];
      const states = sceneIds.map((sceneId, index) =>
        createSceneRepositoryState({
          sceneId,
          sectionId: `section-${index + 1}`,
          lineId: `line-${index + 1}`,
        }),
      );
      const [fullRepositoryState] = states;
      fullRepositoryState.scenes = {
        items: Object.assign({}, ...states.map(({ scenes }) => scenes.items)),
        tree: sceneIds.map((id) => ({ id })),
      };
      const committedEvents = [
        {
          ...createProjectCreateRepositoryEvent({
            projectId: "project-1",
            state: fullRepositoryState,
          }),
          committedId: 1,
        },
      ];
      let finishSceneTwoLoad;
      const sceneTwoLoad = new Promise((resolve) => {
        finishSceneTwoLoad = resolve;
      });
      const reduceEventToState = ({ repositoryState, event }) =>
        event?.payload?.state
          ? structuredClone(event.payload.state)
          : repositoryState;
      const repository = await createProjectRepositoryRuntime({
        projectId: "project-1",
        store: {
          listCommittedAfter: async ({ sinceCommittedId = 0 } = {}) =>
            structuredClone(committedEvents.slice(sinceCommittedId)),
          loadMaterializedViewCheckpoint: async ({ viewName, partition }) => {
            if (partition === scenePartitionFor("scene-2")) {
              await sceneTwoLoad;
            }
            if (viewName === MAIN_VIEW_NAME && partition === "m") {
              return {
                viewName,
                viewVersion: "1",
                partition,
                lastCommittedId: 1,
                value: createMainProjectionState(fullRepositoryState),
              };
            }
            return undefined;
          },
          saveMaterializedViewCheckpoint: async () => {},
          deleteMaterializedViewCheckpoint: async () => {},
        },
        initialRevision: 1,
        historyStats: {
          committedCount: 1,
          latestCommittedId: 1,
          draftCount: 0,
          latestDraftClock: 0,
        },
        loadEvents: async () => structuredClone(committedEvents),
        createInitialState: () => ({ scenes: { items: {}, tree: [] } }),
        reduceEventToState,
        reduceEventsToState: createBatchedReducer(reduceEventToState),
      });
      // Only the active scene has its lines.
      const getSceneIdsWithLines = () =>
        Object.values(repository.getState().scenes.items)
          .filter((scene) =>
            Object.values(scene.sections.items).some(
              (section) => Object.keys(section.lines?.items ?? {}).length > 0,
            ),
          )
          .map(({ id }) => id);

      await repository.setActiveSceneId("scene-1");
      const replacedLoad = repository.setActiveSceneId("scene-2");
      await repository.setActiveSceneId(lastSceneId);
      expect(getSceneIdsWithLines()).toEqual([lastSceneId]);

      finishSceneTwoLoad();
      await replacedLoad;
      expect(getSceneIdsWithLines()).toEqual([lastSceneId]);
    },
  );

  it("normalizes polluted main checkpoints before loading a scene projection", async () => {
    const sceneId = "scene-1";
    const sectionId = "section-1";
    const lineId = "line-1";
    const initialState = createSceneRepositoryState({
      sceneId,
      sectionId,
    });
    const pollutedMainCheckpoint = createSceneRepositoryState({
      sceneId,
      sectionId,
      lineId,
    });
    const committedEvents = [
      createProjectCreateRepositoryEvent({
        projectId: "project-1",
        state: initialState,
      }),
      {
        id: "line-create-1",
        projectId: "project-1",
        type: "line.create",
        partition: scenePartitionFor(sceneId),
        payload: {
          sectionId,
          lines: [
            {
              lineId,
              data: {
                actions: {},
              },
            },
          ],
          index: 0,
        },
      },
    ].map((event, index) => ({
      ...structuredClone(event),
      committedId: index + 1,
    }));
    const listCommittedAfter = vi.fn(
      async ({ sinceCommittedId = 0, limit } = {}) => {
        const startIndex = Math.max(0, Number(sinceCommittedId) || 0);
        const normalizedLimit =
          Number.isInteger(limit) && limit > 0 ? limit : committedEvents.length;
        return committedEvents
          .slice(startIndex, startIndex + normalizedLimit)
          .map((event) => structuredClone(event));
      },
    );
    const reduceEventToState = createSceneProjectionReducer();

    const repository = await createProjectRepositoryRuntime({
      projectId: "project-1",
      store: {
        listCommittedAfter,
        loadMaterializedViewCheckpoint: async ({ viewName, partition }) => {
          if (viewName === MAIN_VIEW_NAME && partition === "m") {
            return {
              viewName,
              viewVersion: "1",
              partition,
              lastCommittedId: committedEvents.length,
              value: pollutedMainCheckpoint,
            };
          }

          return undefined;
        },
        saveMaterializedViewCheckpoint: async () => {},
        deleteMaterializedViewCheckpoint: async () => {},
      },
      initialRevision: committedEvents.length,
      historyStats: {
        committedCount: committedEvents.length,
        latestCommittedId: committedEvents.length,
        draftCount: 0,
        latestDraftClock: 0,
      },
      loadEvents: vi.fn(async () => structuredClone(committedEvents)),
      createInitialState: () => ({
        scenes: {
          items: {},
          tree: [],
        },
      }),
      reduceEventToState,
      reduceEventsToState: createBatchedReducer(reduceEventToState),
    });

    await expect(repository.setActiveSceneId(sceneId)).resolves.toBeUndefined();
    expect(
      repository.getState().scenes.items[sceneId].sections.items[sectionId]
        .lines.items[lineId],
    ).toMatchObject({
      id: lineId,
    });
  });

  it("flushes a stripped main checkpoint even when an active scene is loaded", async () => {
    const sceneId = "scene-1";
    const sectionId = "section-1";
    const lineId = "line-1";
    const fullRepositoryState = createSceneRepositoryState({
      sceneId,
      sectionId,
      lineId,
    });
    const mainCheckpointSaveCalls = [];
    const committedEvents = [
      createProjectCreateRepositoryEvent({
        projectId: "project-1",
        state: fullRepositoryState,
      }),
    ].map((event, index) => ({
      ...structuredClone(event),
      committedId: index + 1,
    }));
    const listCommittedAfter = vi.fn(
      async ({ sinceCommittedId = 0, limit } = {}) => {
        const startIndex = Math.max(0, Number(sinceCommittedId) || 0);
        const normalizedLimit =
          Number.isInteger(limit) && limit > 0 ? limit : committedEvents.length;
        return committedEvents
          .slice(startIndex, startIndex + normalizedLimit)
          .map((event) => structuredClone(event));
      },
    );
    const reduceEventToState = createSceneProjectionReducer();

    const repository = await createProjectRepositoryRuntime({
      projectId: "project-1",
      store: {
        listCommittedAfter,
        loadMaterializedViewCheckpoint: async ({ viewName, partition }) => {
          if (viewName === MAIN_VIEW_NAME && partition === "m") {
            return {
              viewName,
              viewVersion: "1",
              partition,
              lastCommittedId: committedEvents.length,
              value: createMainProjectionState(fullRepositoryState),
            };
          }

          return undefined;
        },
        saveMaterializedViewCheckpoint: async (checkpoint) => {
          if (
            checkpoint?.viewName === MAIN_VIEW_NAME &&
            checkpoint?.partition === "m"
          ) {
            mainCheckpointSaveCalls.push(structuredClone(checkpoint));
          }
        },
        deleteMaterializedViewCheckpoint: async () => {},
      },
      initialRevision: committedEvents.length,
      historyStats: {
        committedCount: committedEvents.length,
        latestCommittedId: committedEvents.length,
        draftCount: 0,
        latestDraftClock: 0,
      },
      loadEvents: vi.fn(async () => structuredClone(committedEvents)),
      createInitialState: () => ({
        scenes: {
          items: {},
          tree: [],
        },
      }),
      reduceEventToState,
      reduceEventsToState: createBatchedReducer(reduceEventToState),
    });

    await repository.setActiveSceneId(sceneId);
    await repository.flushMainCheckpoint();

    expect(mainCheckpointSaveCalls).not.toHaveLength(0);
    expect(
      mainCheckpointSaveCalls.at(-1)?.value?.scenes?.items?.[sceneId]?.sections
        ?.items?.[sectionId]?.lines?.items?.[lineId],
    ).toBeUndefined();
  });

  it("adopts main-scene section changes without replaying section.create twice", async () => {
    const sceneId = "scene-1";
    const sectionId = "section-1";
    const nextSectionId = "section-2";
    const initialState = createSceneRepositoryState({
      sceneId,
      sectionId,
    });
    const reduceEventToState = createSceneProjectionReducer();

    const repository = await createProjectRepositoryRuntime({
      projectId: "project-1",
      store: {
        loadMaterializedViewCheckpoint: async ({ viewName, partition }) => {
          if (viewName === MAIN_VIEW_NAME && partition === "m") {
            return {
              viewName,
              viewVersion: "1",
              partition,
              lastCommittedId: 1,
              value: createMainProjectionState(initialState),
            };
          }

          return undefined;
        },
        saveMaterializedViewCheckpoint: async () => {},
        deleteMaterializedViewCheckpoint: async () => {},
      },
      events: [
        createProjectCreateRepositoryEvent({
          projectId: "project-1",
          state: initialState,
        }),
      ],
      createInitialState: () => ({
        scenes: {
          items: {},
          tree: [],
        },
      }),
      reduceEventToState,
      reduceEventsToState: createBatchedReducer(reduceEventToState),
    });

    await repository.setActiveSceneId(sceneId);
    await expect(
      repository.addEvent({
        id: "section-create-2",
        projectId: "project-1",
        type: "section.create",
        partition: mainScenePartitionFor(sceneId),
        payload: {
          sceneId,
          sectionId: nextSectionId,
          parentId: null,
          index: 1,
          data: {
            name: "Section 2",
          },
        },
      }),
    ).resolves.toBeUndefined();

    expect(
      repository.getState().scenes.items[sceneId].sections.items[nextSectionId],
    ).toMatchObject({
      id: nextSectionId,
      name: "Section 2",
    });
  });

  it("keeps a line moved out of a section that the same batch deletes in the open scene", async () => {
    const projectId = "project-1";
    const sceneId = "scene-1";
    const initialState = structuredClone(initialProjectData);
    initialState.story.initialSceneId = sceneId;
    initialState.scenes = {
      items: {
        [sceneId]: {
          id: sceneId,
          type: "scene",
          name: "Scene 1",
          sections: {
            items: {
              "section-1": {
                id: "section-1",
                name: "Section 1",
                lines: {
                  items: {
                    "line-1": {
                      id: "line-1",
                      actions: {},
                    },
                  },
                  tree: [{ id: "line-1" }],
                },
              },
            },
            tree: [{ id: "section-1" }],
          },
        },
      },
      tree: [{ id: sceneId }],
    };
    const checkpoints = new Map();
    const repository = await createProjectRepository({
      projectId,
      store: {
        loadMaterializedViewCheckpoint: async ({ viewName, partition }) =>
          checkpoints.get(`${viewName}:${partition}`),
        saveMaterializedViewCheckpoint: async (checkpoint) => {
          checkpoints.set(
            `${checkpoint.viewName}:${checkpoint.partition}`,
            structuredClone(checkpoint),
          );
        },
        deleteMaterializedViewCheckpoint: async ({ viewName, partition }) => {
          checkpoints.delete(`${viewName}:${partition}`);
        },
      },
      events: [
        createProjectCreateRepositoryEvent({
          projectId,
          state: initialState,
        }),
      ],
    });
    const createEvent = ({ id, partition, type, payload }) =>
      createRepositoryCommandEvent({
        command: {
          id,
          projectId,
          partition,
          type,
          payload,
          actor: {
            userId: "user-1",
            clientId: "client-2",
          },
          clientTs: 1,
          schemaVersion: 1,
        },
      });

    await repository.setActiveSceneId(sceneId);
    await repository.addEvents([
      createEvent({
        id: "create-section-2",
        partition: mainScenePartitionFor(sceneId),
        type: COMMAND_TYPES.SECTION_CREATE,
        payload: {
          sceneId,
          sectionId: "section-2",
          parentId: null,
          position: "last",
          data: {
            name: "Section 2",
          },
        },
      }),
      createEvent({
        id: "move-line",
        partition: scenePartitionFor(sceneId),
        type: COMMAND_TYPES.LINE_MOVE,
        payload: {
          lineId: "line-1",
          toSectionId: "section-2",
          position: "last",
        },
      }),
      createEvent({
        id: "delete-section-1",
        partition: mainScenePartitionFor(sceneId),
        type: COMMAND_TYPES.SECTION_DELETE,
        payload: {
          sectionIds: ["section-1"],
        },
      }),
    ]);

    const sections = repository.getState().scenes.items[sceneId].sections;
    expect(Object.keys(sections.items)).toEqual(["section-2"]);
    expect(
      sections.items["section-2"].lines.tree.map((line) => line.id),
    ).toEqual(["line-1"]);
  });
});
