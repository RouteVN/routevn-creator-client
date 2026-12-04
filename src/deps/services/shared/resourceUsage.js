import { collectTransitionMaskImageIds } from "../../../internal/animationMasks.js";
import { collectParticleTextureImageIds } from "../../../internal/particles.js";
import {
  collectComputedVariableReferenceIds,
  collectReferencedResourceIds,
  projectRepositoryStateToDomainState,
  recursivelyCheckResource,
} from "../../../internal/project/projection.js";
import { scenePartitionFor } from "./collab/partitions.js";
import {
  composeRepositoryState,
  isSceneProjectionCheckpointShapeValid,
  loadSceneProjectionCheckpoint,
} from "./projectRepositoryViews/sceneStateView.js";
import {
  SCENE_VIEW_NAME,
  SCENE_VIEW_VERSION,
  stripSceneLinesFromState,
} from "./projectRepositoryViews/shared.js";

const createEmptyUsage = () => ({
  inProps: {},
  isUsed: false,
  count: 0,
});

const mergeUsage = (left = createEmptyUsage(), right = createEmptyUsage()) => {
  const mergedProps = {};

  for (const [targetName, entries] of Object.entries(left?.inProps ?? {})) {
    mergedProps[targetName] = Array.isArray(entries)
      ? structuredClone(entries)
      : [];
  }

  for (const [targetName, entries] of Object.entries(right?.inProps ?? {})) {
    if (!Array.isArray(entries) || entries.length === 0) {
      continue;
    }

    if (!Array.isArray(mergedProps[targetName])) {
      mergedProps[targetName] = [];
    }

    mergedProps[targetName] = mergedProps[targetName].concat(
      structuredClone(entries),
    );
  }

  const count = Object.values(mergedProps).reduce(
    (sum, entries) => sum + entries.length,
    0,
  );

  return {
    inProps: mergedProps,
    isUsed: count > 0,
    count,
  };
};

const toDomainState = ({ repositoryState, projectId }) =>
  projectRepositoryStateToDomainState({
    repositoryState,
    projectId,
  });

const toSceneProjectionFromCurrentState = ({
  currentRepositoryState,
  sceneId,
}) => {
  const scene = currentRepositoryState?.scenes?.items?.[sceneId];
  if (!scene || scene.type === "folder") {
    return undefined;
  }

  return {
    scenes: {
      items: {
        [sceneId]: structuredClone(scene),
      },
    },
  };
};

const loadSceneRepositoryState = async ({
  store,
  sceneId,
  mainRepositoryState,
  currentRepositoryState,
}) => {
  const checkpoint =
    store && typeof store === "object"
      ? await loadSceneProjectionCheckpoint({
          store,
          sceneId,
        })
      : undefined;
  const checkpointValue = checkpoint?.value;
  const sceneProjection = isSceneProjectionCheckpointShapeValid({
    value: checkpointValue,
    sceneId,
  })
    ? checkpointValue
    : toSceneProjectionFromCurrentState({
        currentRepositoryState,
        sceneId,
      });

  if (!sceneProjection) {
    return undefined;
  }

  return composeRepositoryState({
    mainState: mainRepositoryState,
    activeSceneId: sceneId,
    activeSceneState: sceneProjection,
  });
};

const collectSceneDeletionTargetIds = ({ state, sceneId }) => {
  const sceneItems = state?.scenes ?? {};
  const targetIds = [];
  const pendingParentIds = [sceneId];

  while (pendingParentIds.length > 0) {
    const parentId = pendingParentIds.shift();
    const currentScene = sceneItems[parentId];
    if (currentScene && currentScene.type !== "folder") {
      targetIds.push(parentId);
    }

    for (const [childSceneId, scene] of Object.entries(sceneItems)) {
      if (scene?.parentId !== parentId) {
        continue;
      }

      pendingParentIds.push(childSceneId);
    }
  }

  return targetIds;
};

export const checkSceneDeleteUsage = ({
  state,
  sceneOverviewsById = {},
  sceneId,
}) => {
  const targetSceneIds = collectSceneDeletionTargetIds({
    state,
    sceneId,
  });
  if (targetSceneIds.length === 0) {
    return {
      isUsed: false,
      count: 0,
      reasons: [],
    };
  }

  const targetSceneIdSet = new Set(targetSceneIds);
  const reasons = [];
  const initialSceneId = state?.story?.initialSceneId;

  if (targetSceneIdSet.has(initialSceneId)) {
    reasons.push({
      type: "initial-scene",
      sceneId: initialSceneId,
    });
  }

  for (const [sourceSceneId, overview] of Object.entries(sceneOverviewsById)) {
    const outgoingSceneIds = Array.isArray(overview?.outgoingSceneIds)
      ? overview.outgoingSceneIds
      : [];

    for (const outgoingSceneId of outgoingSceneIds) {
      if (!targetSceneIdSet.has(outgoingSceneId)) {
        continue;
      }

      reasons.push({
        type: "incoming-scene-transition",
        sceneId: outgoingSceneId,
        sourceSceneId,
      });
    }
  }

  return {
    isUsed: reasons.length > 0,
    count: reasons.length,
    reasons,
  };
};

export const checkProjectResourceUsage = async ({
  repository,
  store,
  projectId = "unknown-project",
  itemId,
  checkTargets = [],
}) => {
  if (!repository || typeof repository.getState !== "function") {
    return createEmptyUsage();
  }

  const normalizedTargets = Array.isArray(checkTargets)
    ? checkTargets.filter((target) => typeof target === "string")
    : [];
  if (normalizedTargets.length === 0) {
    return createEmptyUsage();
  }

  const currentRepositoryState = repository.getState();
  const mainRepositoryState = stripSceneLinesFromState(currentRepositoryState);
  const nonSceneTargets = normalizedTargets.filter(
    (target) => target !== "scenes",
  );

  let usage = createEmptyUsage();

  if (nonSceneTargets.length > 0) {
    usage = recursivelyCheckResource({
      state: toDomainState({
        repositoryState: mainRepositoryState,
        projectId,
      }),
      itemId,
      checkTargets: nonSceneTargets,
    });

    if (usage.isUsed) {
      return usage;
    }
  }

  if (!normalizedTargets.includes("scenes")) {
    return usage;
  }

  const sceneItems = mainRepositoryState?.scenes?.items ?? {};
  for (const [sceneId, scene] of Object.entries(sceneItems)) {
    if (!scene || scene.type === "folder") {
      continue;
    }

    const sceneRepositoryState = await loadSceneRepositoryState({
      store,
      sceneId,
      mainRepositoryState,
      currentRepositoryState,
    });
    if (!sceneRepositoryState) {
      continue;
    }

    const sceneUsage = recursivelyCheckResource({
      state: toDomainState({
        repositoryState: sceneRepositoryState,
        projectId,
      }),
      itemId,
      checkTargets: ["scenes"],
    });

    usage = mergeUsage(usage, sceneUsage);
    if (usage.isUsed) {
      return usage;
    }
  }

  return usage;
};

// The scenes read in one go, from storage or through the repository. Reading
// them in batches keeps a large project from holding every scene's lines at
// once.
const RESOURCE_USAGE_SCENE_BATCH_SIZE = 20;

// The collections whose items can be used elsewhere, with the type of their
// items. Character sprites live inside their characters and are added apart.
const USAGE_COLLECTION_ITEM_TYPES = {
  images: "image",
  sounds: "sound",
  videos: "video",
  characters: "character",
  transforms: "transform",
  animations: "animation",
  audioEffects: "audioEffect",
  particles: "particle",
  spritesheets: "spritesheet",
  colors: "color",
  fonts: "font",
  textStyles: "textStyle",
  layouts: "layout",
  variables: "variable",
  controls: "control",
};

// The kinds of place that use resources, in the order they are listed.
const USAGE_PLACES = [
  { type: "scene", bucketName: "scenes" },
  { type: "layout", bucketName: "layouts" },
  { type: "control", bucketName: "controls" },
  { type: "textStyle", bucketName: "textStyles" },
  { type: "character", bucketName: "characters" },
  { type: "variable", bucketName: "variables" },
  { type: "animation", bucketName: "animations" },
  { type: "particle", bucketName: "particles" },
];

// The ids of a collection's items: the ones in its tree, in tree order, then
// any item the tree leaves out. `inTreeCount` is how many came from the tree.
const selectOrderedItemIds = (collection) => {
  const items = collection?.items ?? {};
  const orderedIds = [];
  const seenIds = new Set();
  const visit = (nodes) => {
    for (const node of nodes) {
      const id = typeof node === "string" ? node : node?.id;
      if (typeof id !== "string" || seenIds.has(id)) {
        continue;
      }

      seenIds.add(id);
      if (items[id]) {
        orderedIds.push(id);
      }
      if (Array.isArray(node?.children)) {
        visit(node.children);
      }
    }
  };

  if (Array.isArray(collection?.tree)) {
    visit(collection.tree);
  }
  const inTreeCount = orderedIds.length;
  for (const id of Object.keys(items)) {
    if (!seenIds.has(id)) {
      orderedIds.push(id);
    }
  }

  return { orderedIds, inTreeCount };
};

const selectItemIdsOfType = (collection, type) =>
  new Set(
    Object.entries(collection?.items ?? {})
      .filter(([, item]) => item?.type === type)
      .map(([itemId]) => itemId),
  );

const getUsageBucket = (index, resourceId) => {
  let bucket = index.usagesById.get(resourceId);
  if (!bucket) {
    bucket = {};
    for (const { bucketName } of USAGE_PLACES) {
      bucket[bucketName] = [];
    }
    index.usagesById.set(resourceId, bucket);
  }

  return bucket;
};

// The tracked resources that `node` names under the keys of `target`. A
// character sprite brings its character along: deleting the character would
// delete the sprite.
const collectUsedResourceIds = ({ index, node, target, trackedIds }) => {
  const usedIds = collectReferencedResourceIds({
    node,
    target,
    resourceIds: trackedIds,
  });
  // A character added here is visited too, and adds nothing.
  for (const usedId of usedIds) {
    const characterId = index.spriteCharacterIds.get(usedId);
    if (characterId) {
      usedIds.add(characterId);
    }
  }

  return usedIds;
};

// Records the items of one collection that use other resources. An item
// that names itself, such as a layout holding itself, is not listed.
const addCollectionUsages = ({
  index,
  collection,
  bucketName,
  collectUsedIds,
}) => {
  for (const itemId of selectOrderedItemIds(collection).orderedIds) {
    const item = collection.items[itemId];
    if (item.type === "folder") {
      continue;
    }

    for (const usedId of collectUsedIds(item)) {
      if (usedId === itemId) {
        continue;
      }

      getUsageBucket(index, usedId)[bucketName].push({
        id: itemId,
        name: item.name ?? "",
      });
    }
  }
};

const addMainStateUsages = ({ index, repositoryState, trackedIds }) => {
  const imageItems = repositoryState.images?.items ?? {};
  const imageIds = selectItemIdsOfType(repositoryState.images, "image");

  for (const target of ["layouts", "controls", "textStyles"]) {
    addCollectionUsages({
      index,
      collection: repositoryState[target],
      bucketName: target,
      collectUsedIds: (item) =>
        collectUsedResourceIds({ index, node: item, target, trackedIds }),
    });
  }

  // A character can show a variable as its name.
  addCollectionUsages({
    index,
    collection: repositoryState.characters,
    bucketName: "characters",
    collectUsedIds: (item) =>
      trackedIds.has(item.nameVariableId) ? [item.nameVariableId] : [],
  });

  // A computed variable uses the variables its value is worked out from.
  addCollectionUsages({
    index,
    collection: repositoryState.variables,
    bucketName: "variables",
    collectUsedIds: (item) =>
      item.computed === undefined
        ? []
        : collectComputedVariableReferenceIds(item.computed).filter(
            (variableId) => trackedIds.has(variableId),
          ),
  });

  addCollectionUsages({
    index,
    collection: repositoryState.animations,
    bucketName: "animations",
    collectUsedIds: (item) => {
      if (item.type !== "animation" || !item.animation) {
        return [];
      }

      const usedImageIds = collectReferencedResourceIds({
        node: item.animation,
        keys: ["imageId"],
        resourceIds: imageIds,
      });
      for (const imageId of collectTransitionMaskImageIds(
        item.animation.mask,
        imageItems,
      )) {
        if (imageIds.has(imageId)) {
          usedImageIds.add(imageId);
        }
      }

      return usedImageIds;
    },
  });

  addCollectionUsages({
    index,
    collection: repositoryState.particles,
    bucketName: "particles",
    collectUsedIds: (item) =>
      item.type !== "particle"
        ? []
        : new Set(
            collectParticleTextureImageIds(item, imageItems).filter((imageId) =>
              imageIds.has(imageId),
            ),
          ),
  });
};

// Records where one scene uses the tracked resources. `scene` is the scene
// from the main state, which owns its sections. `linesScene` holds the lines.
const addSceneUsages = ({ index, scene, linesScene, trackedIds }) => {
  const usagesByResourceId = new Map();
  // A line is listed once for a resource, with each of its actions that uses
  // the resource. A line's fields and actions are visited one after another,
  // so the line being added to is the last one listed.
  const addUsage = (resourceId, location, actionType) => {
    let usage = usagesByResourceId.get(resourceId);
    if (!usage) {
      usage = { id: scene.id, name: scene.name ?? "", lines: [] };
      usagesByResourceId.set(resourceId, usage);
    }
    if (!location) {
      return;
    }

    let line = usage.lines.at(-1);
    if (line?.lineId !== location.lineId) {
      line = { ...location, actionTypes: [] };
      usage.lines.push(line);
    }
    if (actionType) {
      line.actionTypes.push(actionType);
    }
  };
  const addNodeUsages = (node, location, actionType) => {
    const usedIds = collectUsedResourceIds({
      index,
      node,
      target: "scenes",
      trackedIds,
    });
    // A character action names each character it shows by `id`, which is
    // not a resource key.
    if (actionType === "character") {
      for (const item of node.character?.items ?? []) {
        if (index.characterIds.has(item?.id)) {
          usedIds.add(item.id);
        }
      }
    }
    for (const usedId of usedIds) {
      addUsage(usedId, location, actionType);
    }
  };

  const { sections, ...sceneFields } = scene;
  addNodeUsages(sceneFields);

  for (const sectionId of selectOrderedItemIds(sections).orderedIds) {
    const { lines: _lines, ...sectionFields } = sections.items[sectionId];
    if (sectionFields.type === "folder") {
      continue;
    }
    addNodeUsages(sectionFields);

    const lines = linesScene.sections?.items?.[sectionId]?.lines;
    const { orderedIds: lineIds, inTreeCount } = selectOrderedItemIds(lines);
    lineIds.forEach((lineId, lineIndex) => {
      const { actions, ...lineFields } = lines.items[lineId];
      const location = {
        sectionId,
        sectionName: sectionFields.name ?? "",
        lineId,
      };
      // A line the tree leaves out is not shown in the editor and has no
      // number.
      if (lineIndex < inTreeCount) {
        location.lineNumber = lineIndex + 1;
      }

      addNodeUsages(lineFields, location);
      for (const [actionType, action] of Object.entries(actions ?? {})) {
        addNodeUsages({ [actionType]: action }, location, actionType);
      }
    });
  }

  return usagesByResourceId;
};

const hasSceneLines = (scene) =>
  Object.values(scene?.sections?.items ?? {}).some(
    (section) => Object.keys(section?.lines?.items ?? {}).length > 0,
  );

const loadStoredSceneSnapshots = async ({ store, sceneIds }) => {
  const checkpoints = await store.loadMaterializedViewCheckpoints({
    viewName: SCENE_VIEW_NAME,
    partitions: sceneIds.map(scenePartitionFor),
  });
  const checkpointByPartition = new Map(
    checkpoints
      .filter(Boolean)
      .map((checkpoint) => [checkpoint.partition, checkpoint]),
  );
  const scenesById = new Map();

  for (const sceneId of sceneIds) {
    const checkpoint = checkpointByPartition.get(scenePartitionFor(sceneId));
    if (
      checkpoint?.viewVersion !== SCENE_VIEW_VERSION ||
      !isSceneProjectionCheckpointShapeValid({
        value: checkpoint.value,
        sceneId,
      })
    ) {
      continue;
    }

    const scene = checkpoint.value.scenes.items[sceneId];
    if (scene) {
      scenesById.set(sceneId, scene);
    }
  }

  return scenesById;
};

// Finds every place the project's resources are used: scene lines, layouts,
// controls, text styles, characters, computed variables, animations and
// particles. Look a resource up in the result with `selectResourceUsage`.
//
// The repository state holds the lines of the open scene only, so the other
// scenes' lines come from their stored snapshots, as in
// `checkProjectResourceUsage`. A scene with no usable snapshot is loaded
// through the repository.
export const buildResourceUsageIndex = async ({ repository, store }) => {
  const repositoryState = repository.getState();
  const index = {
    usagesById: new Map(),
    // The character each sprite belongs to.
    spriteCharacterIds: new Map(),
    characterIds: selectItemIdsOfType(repositoryState.characters, "character"),
    // The collections and their folders as they were when the index was
    // built.
    collections: {},
  };
  const trackedIds = new Set();

  for (const [resourceType, itemType] of Object.entries(
    USAGE_COLLECTION_ITEM_TYPES,
  )) {
    index.collections[resourceType] = repositoryState[resourceType];
    for (const itemId of selectItemIdsOfType(
      repositoryState[resourceType],
      itemType,
    )) {
      trackedIds.add(itemId);
    }
  }
  for (const [characterId, character] of Object.entries(
    repositoryState.characters?.items ?? {},
  )) {
    if (character?.type !== "character") {
      continue;
    }

    for (const [spriteId, sprite] of Object.entries(
      character.sprites?.items ?? {},
    )) {
      if (sprite?.type !== "folder") {
        trackedIds.add(spriteId);
        index.spriteCharacterIds.set(spriteId, characterId);
      }
    }
  }

  addMainStateUsages({ index, repositoryState, trackedIds });

  const scenes = repositoryState.scenes;
  const sceneIds = selectOrderedItemIds(scenes).orderedIds.filter(
    (sceneId) => scenes.items[sceneId].type !== "folder",
  );
  const sceneUsagesBySceneId = new Map();
  const unloadedSceneIds = [];
  const addScene = (sceneId, linesScene) => {
    sceneUsagesBySceneId.set(
      sceneId,
      addSceneUsages({
        index,
        scene: scenes.items[sceneId],
        linesScene,
        trackedIds,
      }),
    );
  };

  for (
    let start = 0;
    start < sceneIds.length;
    start += RESOURCE_USAGE_SCENE_BATCH_SIZE
  ) {
    const batchSceneIds = sceneIds.slice(
      start,
      start + RESOURCE_USAGE_SCENE_BATCH_SIZE,
    );
    // The open scene's lines in the repository state are the newest.
    const storedSceneIds = batchSceneIds.filter(
      (sceneId) => !hasSceneLines(scenes.items[sceneId]),
    );
    const storedScenesById =
      storedSceneIds.length > 0
        ? await loadStoredSceneSnapshots({ store, sceneIds: storedSceneIds })
        : new Map();

    for (const sceneId of batchSceneIds) {
      const scene = scenes.items[sceneId];
      if (hasSceneLines(scene)) {
        addScene(sceneId, scene);
        continue;
      }

      const storedScene = storedScenesById.get(sceneId);
      if (storedScene) {
        addScene(sceneId, storedScene);
        continue;
      }

      unloadedSceneIds.push(sceneId);
    }
  }

  // The repository returns the whole project with the lines of the scenes
  // asked for, so these are loaded in batches too.
  for (
    let start = 0;
    start < unloadedSceneIds.length;
    start += RESOURCE_USAGE_SCENE_BATCH_SIZE
  ) {
    const batchSceneIds = unloadedSceneIds.slice(
      start,
      start + RESOURCE_USAGE_SCENE_BATCH_SIZE,
    );
    const loadedState = await repository.getContextState({
      sceneIds: batchSceneIds,
    });
    for (const sceneId of batchSceneIds) {
      const loadedScene = loadedState.scenes?.items?.[sceneId];
      if (loadedScene) {
        addScene(sceneId, loadedScene);
      }
    }
  }

  for (const sceneId of sceneIds) {
    const sceneUsages = sceneUsagesBySceneId.get(sceneId);
    if (!sceneUsages) {
      continue;
    }

    for (const [resourceId, usage] of sceneUsages) {
      getUsageBucket(index, resourceId).scenes.push(usage);
    }
  }

  return index;
};

// The items in a folder and in the folders inside it, in tree order.
export const selectFolderResourceIds = ({ collection, folderId }) => {
  const findFolderNode = (nodes = []) => {
    for (const node of nodes) {
      if (node.id === folderId) {
        return node;
      }

      const folderNode = findFolderNode(node.children);
      if (folderNode) {
        return folderNode;
      }
    }

    return undefined;
  };
  const itemIds = [];
  const visit = (nodes = []) => {
    for (const node of nodes) {
      const item = collection.items[node.id];
      if (item && item.type !== "folder") {
        itemIds.push(node.id);
      }
      visit(node.children);
    }
  };

  visit(findFolderNode(collection?.tree)?.children);
  return itemIds;
};

// A particle that draws with an image only keeps the image from being
// deleted while a scene, layout or control shows the particle, the rule
// `recursivelyCheckResource` applies. Every other place keeps what it uses.
export const keepsResourceFromDelete = (usage) =>
  usage.type !== "particle" || usage.isShown;

const isParticleShown = (index, particleId) => {
  const bucket = index.usagesById.get(particleId);
  return Boolean(
    bucket &&
      (bucket.scenes.length > 0 ||
        bucket.layouts.length > 0 ||
        bucket.controls.length > 0),
  );
};

// Where one resource is used, from an index built by
// `buildResourceUsageIndex`: `usages` lists the places and `blocksDelete`
// tells whether any of them keeps the resource from being deleted.
export const selectResourceUsage = ({ index, resourceId }) => {
  const bucket = index.usagesById.get(resourceId);
  const usages = [];

  if (bucket) {
    for (const { type, bucketName } of USAGE_PLACES) {
      for (const place of bucket[bucketName]) {
        const usage = { type, ...place };
        if (type === "particle") {
          usage.isShown = isParticleShown(index, place.id);
        }
        usages.push(usage);
      }
    }
  }

  return {
    usages: structuredClone(usages),
    blocksDelete: usages.some(keepsResourceFromDelete),
  };
};
