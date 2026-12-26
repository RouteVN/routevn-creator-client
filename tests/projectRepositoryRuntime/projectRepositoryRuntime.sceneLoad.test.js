import { describe, expect, it } from "vitest";
import {
  createProjectCreateRepositoryEvent,
  createProjectRepository,
  initialProjectData,
} from "../../src/deps/services/shared/projectRepository.js";
import {
  mainScenePartitionFor,
  scenePartitionFor,
} from "../../src/deps/services/shared/collab/partitions.js";
import {
  MAIN_VIEW_NAME,
  MAIN_VIEW_VERSION,
  SCENE_VIEW_NAME,
  createMainProjectionState,
} from "../../src/deps/services/shared/projectRepositoryViews/shared.js";

const projectId = "project-1";
const sceneIds = ["scene-1", "scene-2"];
// The scenes as they are before any test adds to them.
const initialLines = {
  "scene-1": { "scene-1-section": ["scene-1-line"] },
  "scene-2": { "scene-2-section": ["scene-2-line"] },
};

const createState = () => {
  const state = structuredClone(initialProjectData);
  state.story.initialSceneId = sceneIds[0];
  state.scenes = {
    items: Object.fromEntries(
      sceneIds.map((sceneId) => [
        sceneId,
        {
          id: sceneId,
          type: "scene",
          name: sceneId,
          sections: {
            items: {
              [`${sceneId}-section`]: {
                id: `${sceneId}-section`,
                name: "Section",
                lines: {
                  items: {
                    [`${sceneId}-line`]: { id: `${sceneId}-line`, actions: {} },
                  },
                  tree: [{ id: `${sceneId}-line` }],
                },
              },
            },
            tree: [{ id: `${sceneId}-section` }],
          },
        },
      ]),
    ),
    tree: sceneIds.map((id) => ({ id })),
  };
  return state;
};

const createEvent = ({ id, partition, type, payload }) => ({
  id,
  partition,
  projectId,
  userId: "user-1",
  type,
  schemaVersion: 1,
  payload,
  clientTs: 1,
  createdAt: 1,
  meta: {},
});

const createLine = ({
  lineId,
  sceneId = "scene-1",
  sectionId = `${sceneId}-section`,
}) =>
  createEvent({
    id: `create-${lineId}`,
    partition: scenePartitionFor(sceneId),
    type: "line.create",
    payload: {
      sectionId,
      lines: [{ lineId, data: { actions: {} } }],
      position: "last",
    },
  });

const createSection = (sectionId) =>
  createEvent({
    id: `create-${sectionId}`,
    partition: mainScenePartitionFor("scene-1"),
    type: "section.create",
    payload: {
      sceneId: "scene-1",
      sectionId,
      parentId: null,
      position: "last",
      data: { name: "New section" },
    },
  });

// `onSceneCheckpoint` runs before a checkpoint of a scene is read ("load") or
// written ("save"), and holds it up until it resolves. With `isPaged`, the
// repository opens without its history and pages it from the store.
const openRepository = async ({
  onSceneCheckpoint = async () => {},
  isPaged = false,
} = {}) => {
  const state = createState();
  const history = [
    {
      ...createProjectCreateRepositoryEvent({ projectId, state }),
      committedId: 1,
    },
  ];
  const checkpoints = new Map();
  checkpoints.set(`${MAIN_VIEW_NAME}:m`, {
    viewName: MAIN_VIEW_NAME,
    viewVersion: MAIN_VIEW_VERSION,
    partition: "m",
    lastCommittedId: 1,
    value: createMainProjectionState(state),
  });
  const waitForSceneCheckpoint = async (step, { viewName, partition }) => {
    const sceneId = sceneIds.find((id) => scenePartitionFor(id) === partition);
    if (viewName === SCENE_VIEW_NAME && sceneId) {
      await onSceneCheckpoint({ step, sceneId });
    }
  };

  return createProjectRepository({
    projectId,
    store: {
      listCommittedAfter: async ({ sinceCommittedId = 0 } = {}) =>
        structuredClone(history.slice(sinceCommittedId)),
      loadMaterializedViewCheckpoint: async (key) => {
        const checkpoint = structuredClone(
          checkpoints.get(`${key.viewName}:${key.partition}`),
        );
        await waitForSceneCheckpoint("load", key);
        return checkpoint;
      },
      saveMaterializedViewCheckpoint: async (checkpoint) => {
        const savedCheckpoint = structuredClone(checkpoint);
        await waitForSceneCheckpoint("save", checkpoint);
        checkpoints.set(
          `${checkpoint.viewName}:${checkpoint.partition}`,
          savedCheckpoint,
        );
      },
      deleteMaterializedViewCheckpoint: async ({ viewName, partition }) => {
        checkpoints.delete(`${viewName}:${partition}`);
      },
    },
    ...(isPaged
      ? {
          initialRevision: 1,
          historyStats: {
            committedCount: 1,
            latestCommittedId: 1,
            draftCount: 0,
            latestDraftClock: 0,
          },
          loadEvents: async () => structuredClone(history),
        }
      : { events: history }),
  });
};

// Holds up one step until `finish` is called. `started` resolves when the step
// is reached.
const createHold = () => {
  const { promise: started, resolve: start } = Promise.withResolvers();
  const { promise: finished, resolve: finish } = Promise.withResolvers();
  return {
    started,
    finish,
    wait: () => {
      start();
      return finished;
    },
  };
};

// The line ids of each section, by scene. Only the active scene has its lines.
const getLines = (repository) =>
  Object.fromEntries(
    Object.entries(repository.getState().scenes.items).map(
      ([sceneId, { sections }]) => [
        sceneId,
        Object.fromEntries(
          sections.tree.map(({ id }) => [
            id,
            sections.items[id].lines.tree.map((line) => line.id),
          ]),
        ),
      ],
    ),
  );

describe("events added while a scene loads", () => {
  it.each(["load", "save"])(
    "are in the scene when they came during the %s of its checkpoint",
    async (heldStep) => {
      const hold = createHold();
      const repository = await openRepository({
        onSceneCheckpoint: async ({ step, sceneId }) => {
          if (step === heldStep && sceneId === "scene-1") {
            await hold.wait();
          }
        },
      });
      await repository.setActiveSceneId("scene-2");

      const sceneLoad = repository.setActiveSceneId("scene-1");
      await hold.started;
      await repository.addEvent(createLine({ lineId: "added-line" }));
      hold.finish();
      await sceneLoad;

      expect(getLines(repository)["scene-1"]).toEqual({
        "scene-1-section": ["scene-1-line", "added-line"],
      });
    },
  );

  it.each([
    { history: "loaded", isPaged: false, loadCount: 1 },
    { history: "paged", isPaged: true, loadCount: 2 },
  ])(
    "do not make it load on and on with a $history history",
    async ({ isPaged, loadCount }) => {
      const addedLineIds = [];
      let sceneLoadCount = 0;
      let repository;
      repository = await openRepository({
        isPaged,
        onSceneCheckpoint: async ({ step, sceneId }) => {
          if (sceneId !== "scene-1") {
            return;
          }
          if (step === "load") {
            sceneLoadCount += 1;
          }
          // Somebody types at every step, and stops only for a test that would
          // not end.
          if (addedLineIds.length < 40) {
            const lineId = `added-line-${addedLineIds.length + 1}`;
            addedLineIds.push(lineId);
            await repository.addEvent(createLine({ lineId }));
          }
        },
      });
      await repository.setActiveSceneId("scene-2");
      await repository.setActiveSceneId("scene-1");

      expect(sceneLoadCount).toBe(loadCount);
      expect(addedLineIds.length).toBeGreaterThan(1);
      expect(getLines(repository)["scene-1"]).toEqual({
        "scene-1-section": ["scene-1-line", ...addedLineIds],
      });
    },
  );

  it("do not bring back a scene that was replaced while it loaded again", async () => {
    const firstLoad = createHold();
    const secondLoad = createHold();
    const holds = [firstLoad, secondLoad];
    const repository = await openRepository({
      isPaged: true,
      onSceneCheckpoint: async ({ step, sceneId }) => {
        if (step === "load" && sceneId === "scene-1") {
          await holds.shift()?.wait();
        }
      },
    });

    const replacedLoad = repository.setActiveSceneId("scene-1");
    await firstLoad.started;
    // The first added event loads the history, so the scene loads again.
    await repository.addEvent(
      createLine({ lineId: "added-line", sceneId: "scene-2" }),
    );
    firstLoad.finish();
    await secondLoad.started;
    await repository.setActiveSceneId("scene-2");
    secondLoad.finish();
    await replacedLoad;

    expect(getLines(repository)).toEqual({
      "scene-1": { "scene-1-section": [] },
      "scene-2": { "scene-2-section": ["scene-2-line", "added-line"] },
    });
  });

  // One case for each moment the scene can start to load at while a change is
  // applied.
  it.each(Array.from({ length: 30 }, (_, index) => index))(
    "keep a new section's lines when it starts to load %i steps into the change",
    async (stepCount) => {
      const hold = createHold();
      const repository = await openRepository({
        onSceneCheckpoint: async ({ step, sceneId }) => {
          if (step === "load" && sceneId === "scene-1") {
            await hold.wait();
          }
        },
      });
      await repository.setActiveSceneId("scene-2");

      const change = repository.addEvents([
        createSection("new-section"),
        createLine({ lineId: "added-line", sectionId: "new-section" }),
      ]);
      for (let step = 0; step < stepCount; step += 1) {
        await undefined;
      }
      const sceneLoad = repository.setActiveSceneId("scene-1");
      await change;
      hold.finish();
      await sceneLoad;

      const lines = {
        "scene-1-section": ["scene-1-line"],
        "new-section": ["added-line"],
      };
      expect(getLines(repository)["scene-1"]).toEqual(lines);

      // The checkpoint the load saved does not lack them either.
      await repository.setActiveSceneId("scene-2");
      await repository.setActiveSceneId("scene-1");
      expect(getLines(repository)["scene-1"]).toEqual(lines);
    },
  );

  it("do not replace a scene opened while theirs loads", async () => {
    const hold = createHold();
    const repository = await openRepository({
      onSceneCheckpoint: async ({ step, sceneId }) => {
        if (step === "load" && sceneId === "scene-1") {
          await hold.wait();
        }
      },
    });

    // With no scene open, the scene of an added event becomes the active one.
    const change = repository.addEvent(createLine({ lineId: "added-line" }));
    await hold.started;
    await repository.setActiveSceneId("scene-2");
    hold.finish();
    await change;

    expect(getLines(repository)["scene-2"]).toEqual(initialLines["scene-2"]);
  });
});
