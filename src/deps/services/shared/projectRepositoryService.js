import { normalizeAndroidBackgroundColor } from "../../../internal/androidExport.js";
import { normalizeWebScreenFadeDuration } from "../../../internal/webExport.js";
import {
  assertSupportedProjectState,
  createProjectRepository,
} from "./projectRepository.js";
import { getOrCreateLocked } from "./getOrCreateLocked.js";
import { generateId as generateBaseId } from "../../../internal/id.js";
import {
  MAIN_PARTITION,
  MAIN_VIEW_NAME,
  MAIN_VIEW_VERSION,
  SKIPPED_DRAFTS_VIEW_NAME,
} from "./projectRepositoryViews/shared.js";
import { normalizeRepositoryStateWithCreatorModel } from "../../../internal/creatorModelAdapter.js";
import { loadProjectionGap } from "./collab/projectionGapState.js";
import { loadRepositoryEventsFromClientStore } from "./collab/clientStoreHistory.js";
import { UNSUPPORTED_PROJECT_STORE_FORMAT_MESSAGE } from "../../../internal/projectOpenErrors.js";
import { createNativeApplicationIdentifier } from "../../../internal/nativeApplicationIdentifier.js";
import { getLocalProjectPathFromPayload } from "../../../internal/localProjectRoute.js";
import { normalizeProjectLanguage } from "../../../internal/projectLanguage.js";
import {
  cloneValidAssetPackage,
  normalizeAssetPackage,
} from "../../../internal/assetPackageResources.js";

const flushRepositoryMainCheckpoint = async (repository) => {
  await repository.flushMainCheckpoint();
};

const flushRepositoryForRelease = async (repository) => {
  await repository.flushMaterializedViews();
};

const discardReusableMainCheckpoint = async (store) => {
  await store.deleteMaterializedViewCheckpoint({
    viewName: MAIN_VIEW_NAME,
    partition: MAIN_PARTITION,
  });
};

// Keep the old main checkpoint until replay has validated. An unfinished
// skipped-draft record must stay unfinished until the new main state is saved.
const createRecoveryStore = (store) => {
  let mainCheckpoint;
  let finishedDraftRecord;
  let recovering = true;
  let recoveryWriteError;
  const isMain = (key) =>
    key.viewName === MAIN_VIEW_NAME && key.partition === MAIN_PARTITION;
  return {
    store: {
      ...store,
      loadMaterializedViewCheckpoint: (key) =>
        recovering && isMain(key)
          ? Promise.resolve(mainCheckpoint)
          : store.loadMaterializedViewCheckpoint(key),
      saveMaterializedViewCheckpoint: async (checkpoint) => {
        if (recovering && isMain(checkpoint)) {
          mainCheckpoint = checkpoint;
        } else if (
          recovering &&
          checkpoint.viewName === SKIPPED_DRAFTS_VIEW_NAME &&
          checkpoint.value.rebuilt
        ) {
          finishedDraftRecord = checkpoint;
        } else {
          try {
            await store.saveMaterializedViewCheckpoint(checkpoint);
          } catch (error) {
            if (recovering) recoveryWriteError ??= error;
            throw error;
          }
        }
      },
      deleteMaterializedViewCheckpoint: async (key) => {
        if (recovering && isMain(key)) {
          mainCheckpoint = undefined;
        } else if (recovering && key.viewName === SKIPPED_DRAFTS_VIEW_NAME) {
          finishedDraftRecord = key;
        } else {
          try {
            await store.deleteMaterializedViewCheckpoint(key);
          } catch (error) {
            if (recovering) recoveryWriteError ??= error;
            throw error;
          }
        }
      },
    },
    commit: async () => {
      if (recoveryWriteError) throw recoveryWriteError;
      if (mainCheckpoint) {
        await store.saveMaterializedViewCheckpoint(mainCheckpoint);
      }
      if (finishedDraftRecord) {
        try {
          if (finishedDraftRecord.value) {
            await store.saveMaterializedViewCheckpoint(finishedDraftRecord);
          } else {
            await store.deleteMaterializedViewCheckpoint(finishedDraftRecord);
          }
        } catch (error) {
          console.warn(
            "Failed to finish skipped-draft checkpoint recovery",
            error,
          );
        }
      }
      recovering = false;
    },
  };
};

const summarizeCheckpointValue = (value = {}) => {
  const counts = {};
  for (const [key, entry] of Object.entries(value || {})) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      continue;
    }
    if (!entry.items || typeof entry.items !== "object") {
      continue;
    }
    counts[key] = Object.keys(entry.items).length;
  }
  return counts;
};

export const createProjectRepositoryService = ({
  router,
  db,
  creatorVersion,
  idGenerator = generateBaseId,
  storageAdapter,
  collabAdapter,
}) => {
  const CURRENT_CREATOR_VERSION = creatorVersion;
  const CREATOR_VERSION_KEY = "creatorVersion";
  const PROJECT_INFO_KEY = "projectInfo";
  const ASSET_PACKAGE_KEY = "assetPackage";
  // The project's signing keys. A separate key, not a field of
  // platformDetails.android: released Creator versions drop Platform Details
  // fields they do not know when they save. The project app store stays in
  // the project database; it is not part of the shared project state.
  const ANDROID_SIGNING_KEY = "androidSigning";
  // The Build Number of the project's last Android export, so the next export
  // can start above it. A separate key for the same reason.
  const ANDROID_LAST_EXPORT_KEY = "androidLastExport";
  const PLATFORM_DETAILS_KEYS = {
    web: "platformDetails.web",
    windows: "platformDetails.windows",
    macos: "platformDetails.macos",
    android: "platformDetails.android",
    ios: "platformDetails.ios",
  };
  // Taken from a patch as given: optional images stay undefined when unset,
  // and fade durations are normalized with the rest of the record.
  const RAW_PLATFORM_DETAILS_PATCH_KEYS = [
    "adaptiveIconFileId",
    "splashIconFileId",
    "loadingBackgroundFileId",
    "startBackgroundFileId",
    "loadingFadeDuration",
    "startFadeDuration",
  ];
  const LEGACY_PLATFORM_DETAILS_KEYS = {
    web: "releaseInfo.web",
    windows: "releaseInfo.windows",
    macos: "releaseInfo.macos",
  };
  const repositoriesByCacheKey = new Map();
  const storesByCacheKey = new Map();
  const storesByProject = new Map();
  const referencesByProject = new Map();
  const storeLocksByCacheKey = new Map();
  const repositoryLocksByCacheKey = new Map();

  let currentRepository;
  let currentProjectId;
  let currentStore;
  let currentReference;

  const generateId = () => idGenerator();

  const createIncompatibleProjectVersionError = (projectVersion) => {
    const displayedProjectVersion =
      Number.isFinite(projectVersion) && projectVersion > 0
        ? String(projectVersion)
        : "0";

    return new Error(
      `You're trying to open an incompatible project with version ${displayedProjectVersion} using RouteVN Creator project format ${CURRENT_CREATOR_VERSION}. For assistance, please reach out to RouteVN staff for support.`,
    );
  };

  const createIncompatibleProjectionGapError = (projectionGap = {}) => {
    const commandType =
      typeof projectionGap?.commandType === "string" &&
      projectionGap.commandType.length > 0
        ? projectionGap.commandType
        : "unknown";
    const remoteSchemaVersion = Number(projectionGap?.remoteSchemaVersion);
    const supportedSchemaVersion = Number(
      projectionGap?.supportedSchemaVersion,
    );
    const hasSchemaVersions =
      Number.isFinite(remoteSchemaVersion) &&
      remoteSchemaVersion > 0 &&
      Number.isFinite(supportedSchemaVersion) &&
      supportedSchemaVersion > 0;
    const detailMessage =
      typeof projectionGap?.message === "string" &&
      projectionGap.message.length > 0
        ? projectionGap.message
        : undefined;

    let message =
      "This project contains committed changes that this RouteVN Creator build cannot project safely. Update RouteVN Creator before opening the project.";

    if (hasSchemaVersions) {
      message += ` Last incompatible command '${commandType}' uses schemaVersion ${remoteSchemaVersion}, while this client supports ${supportedSchemaVersion}.`;
    } else {
      message += ` Last incompatible command '${commandType}'.`;
    }

    if (detailMessage) {
      message += ` ${detailMessage}`;
    }

    const error = new Error(message);
    error.name = "ProjectProjectionGapIncompatibleError";
    error.code = "project_projection_gap_incompatible";
    error.details = {
      projectionGap: structuredClone(projectionGap),
    };
    return error;
  };

  const createUnsupportedProjectStoreFormatError = (error) => {
    const nextError = new Error(UNSUPPORTED_PROJECT_STORE_FORMAT_MESSAGE);
    nextError.name = "ProjectStoreFormatUnsupportedError";
    nextError.code = "project_store_format_unsupported";
    if (error?.details && typeof error.details === "object") {
      nextError.details = structuredClone(error.details);
    }
    nextError.cause = error;
    return nextError;
  };

  const normalizeProjectInfo = (projectInfo) => ({
    id: projectInfo?.id ?? "",
    namespace: projectInfo?.namespace ?? "",
    nativeApplicationIdentifier: projectInfo?.nativeApplicationIdentifier ?? "",
    name: projectInfo?.name ?? "",
    description: projectInfo?.description ?? "",
    language: normalizeProjectLanguage(projectInfo?.language),
    iconFileId: projectInfo?.iconFileId ?? null,
  });

  const hasStoredPlatformDetails = (platformDetails) => {
    if (
      !platformDetails ||
      typeof platformDetails !== "object" ||
      Array.isArray(platformDetails)
    ) {
      return false;
    }

    return (
      Object.hasOwn(platformDetails, "applicationName") ||
      Object.hasOwn(platformDetails, "iconFileId") ||
      Object.hasOwn(platformDetails, "applicationIdentifier")
    );
  };

  const getPlatformDetailsKey = (platform) => {
    const key = PLATFORM_DETAILS_KEYS[platform];
    if (!key) {
      throw new Error(`Unsupported release platform '${platform}'`);
    }
    return key;
  };

  const createPlatformDetails = (platform, sourceInfo) => {
    const platformDetails = {
      applicationName: sourceInfo?.applicationName ?? "",
      applicationIdentifier: sourceInfo?.applicationIdentifier ?? "",
    };

    // TODO: Add a Web-specific icon back when Web export no longer uses the
    // project-owned icon.
    if (platform !== "web") {
      platformDetails.iconFileId = sourceInfo?.iconFileId ?? null;
    }

    if (platform === "web") {
      platformDetails.loadingBackgroundFileId =
        sourceInfo?.loadingBackgroundFileId;
      platformDetails.startBackgroundFileId = sourceInfo?.startBackgroundFileId;
      platformDetails.loadingFadeDuration = normalizeWebScreenFadeDuration(
        sourceInfo?.loadingFadeDuration,
      );
      platformDetails.startFadeDuration = normalizeWebScreenFadeDuration(
        sourceInfo?.startFadeDuration,
      );
    }

    if (platform === "android") {
      platformDetails.iconFileId = sourceInfo?.iconFileId ?? undefined;
      platformDetails.adaptiveIconFileId = sourceInfo?.adaptiveIconFileId;
      platformDetails.splashIconFileId = sourceInfo?.splashIconFileId;
      platformDetails.iconBackgroundColor = normalizeAndroidBackgroundColor(
        sourceInfo?.iconBackgroundColor ?? "#FFFFFF",
      );
      platformDetails.splashBackgroundColor = normalizeAndroidBackgroundColor(
        sourceInfo?.splashBackgroundColor ?? "#000000",
      );
    }

    if (platform === "windows") {
      platformDetails.publisher = "";
      platformDetails.description = "";
      platformDetails.copyright = "";
    }

    // The Apple team the last iOS export, or the last notarized macOS export,
    // used. The export dialog sets it.
    if (platform === "ios" || platform === "macos") {
      platformDetails.teamId = sourceInfo?.teamId ?? "";
    }

    return platformDetails;
  };

  const normalizePlatformDetails = (platform, platformDetails) => {
    const normalized = createPlatformDetails(platform, platformDetails);

    if (platform === "windows") {
      normalized.publisher = platformDetails?.publisher ?? "";
      normalized.description = platformDetails?.description ?? "";
      normalized.copyright = platformDetails?.copyright ?? "";
    }

    if (platform === "macos") {
      for (const field of [
        "applicationVersion",
        "publisher",
        "description",
        "copyright",
        "category",
      ]) {
        if (Object.hasOwn(platformDetails, field)) {
          normalized[field] = platformDetails[field];
        }
      }
    }

    return normalized;
  };

  const ensureProjectInfoIdentity = (
    projectInfo,
    { fallbackProjectId } = {},
  ) => {
    const normalizedProjectInfo = normalizeProjectInfo(projectInfo);
    const isComplete =
      normalizedProjectInfo.id &&
      normalizedProjectInfo.namespace &&
      normalizedProjectInfo.nativeApplicationIdentifier;

    if (isComplete) {
      return {
        projectInfo: normalizedProjectInfo,
        changed: false,
      };
    }

    const nextProjectInfo = normalizeProjectInfo(normalizedProjectInfo);
    nextProjectInfo.id =
      normalizedProjectInfo.id || fallbackProjectId || generateId();
    nextProjectInfo.namespace = normalizedProjectInfo.namespace || generateId();
    nextProjectInfo.nativeApplicationIdentifier =
      normalizedProjectInfo.nativeApplicationIdentifier ||
      createNativeApplicationIdentifier({ idGenerator: generateId });

    return {
      projectInfo: nextProjectInfo,
      changed: true,
    };
  };

  const mergeProjectInfo = (currentProjectInfo, patch = {}) => {
    const nextProjectInfo = {
      ...currentProjectInfo,
    };

    if (Object.hasOwn(patch, "name")) {
      nextProjectInfo.name = patch.name ?? "";
    }

    if (Object.hasOwn(patch, "description")) {
      nextProjectInfo.description = patch.description ?? "";
    }

    if (Object.hasOwn(patch, "language")) {
      nextProjectInfo.language = normalizeProjectLanguage(patch.language);
    }

    if (Object.hasOwn(patch, "iconFileId")) {
      nextProjectInfo.iconFileId = patch.iconFileId ?? null;
    }

    if (Object.hasOwn(patch, "id")) {
      nextProjectInfo.id = patch.id ?? "";
    }

    if (Object.hasOwn(patch, "namespace")) {
      nextProjectInfo.namespace = patch.namespace ?? "";
    }

    if (Object.hasOwn(patch, "nativeApplicationIdentifier")) {
      nextProjectInfo.nativeApplicationIdentifier =
        patch.nativeApplicationIdentifier ?? "";
    }

    return normalizeProjectInfo(nextProjectInfo);
  };

  const mergePlatformDetails = (
    platform,
    currentPlatformDetails,
    patch = {},
  ) => {
    const nextPlatformDetails = normalizePlatformDetails(
      platform,
      currentPlatformDetails,
    );

    for (const key of Object.keys(nextPlatformDetails)) {
      if (!Object.hasOwn(patch, key)) {
        continue;
      }
      if (RAW_PLATFORM_DETAILS_PATCH_KEYS.includes(key)) {
        nextPlatformDetails[key] = patch[key];
      } else {
        nextPlatformDetails[key] =
          key === "iconFileId" ? (patch[key] ?? null) : (patch[key] ?? "");
      }
    }

    return normalizePlatformDetails(platform, nextPlatformDetails);
  };

  const getCurrentProjectId = () => {
    return router.getPayload()?.p;
  };

  const getCurrentProjectPath = () => {
    return getLocalProjectPathFromPayload(router.getPayload());
  };

  const getEnsuredProjectId = () => {
    return currentProjectId;
  };

  const getEnsuredProjectPath = () => {
    return currentReference?.projectPath ?? "";
  };

  // The repository of the project that is open, whatever the route names: a
  // route leaves a project before the project is closed.
  const getEnsuredRepository = () => {
    return currentRepository;
  };

  const emitRepositoryLoadStage = (onLoadStage, payload = {}) => {
    if (typeof onLoadStage !== "function") {
      return;
    }

    onLoadStage(structuredClone(payload));
  };

  const isClosedPoolError = (error) =>
    String(error?.message || "")
      .toLowerCase()
      .includes("closed pool");

  const evictCachedReference = async (reference) => {
    const cacheKey = reference?.cacheKey;
    if (!cacheKey) {
      return;
    }

    repositoriesByCacheKey.delete(cacheKey);
    storesByCacheKey.delete(cacheKey);
    repositoryLocksByCacheKey.delete(cacheKey);
    storeLocksByCacheKey.delete(cacheKey);

    for (const [projectId, cachedReference] of referencesByProject.entries()) {
      if (cachedReference?.cacheKey !== cacheKey) {
        continue;
      }
      referencesByProject.delete(projectId);
      storesByProject.delete(projectId);
    }

    if (currentReference?.cacheKey === cacheKey) {
      currentRepository = undefined;
      currentProjectId = undefined;
      currentStore = undefined;
      currentReference = undefined;
    }

    await storageAdapter.evictStoreByReference({ reference });
  };

  const releaseRepositoryByReference = async (reference) => {
    const cacheKey = reference?.cacheKey;
    if (!cacheKey) {
      return;
    }

    const repository = repositoriesByCacheKey.get(cacheKey);
    if (repository) {
      try {
        await flushRepositoryForRelease(repository);
      } catch {}
    }

    const store =
      storesByCacheKey.get(cacheKey) ||
      (currentReference?.cacheKey === cacheKey ? currentStore : undefined);
    if (store && typeof store.close === "function") {
      try {
        await store.close();
      } catch {}
    }

    await evictCachedReference(reference);
  };

  const releaseCurrentRepository = async () => {
    if (!currentReference) {
      return;
    }

    await releaseRepositoryByReference(currentReference);
  };

  const releaseRepositoryByProjectId = async (projectId) => {
    if (!projectId) {
      return;
    }

    const reference =
      referencesByProject.get(projectId) ||
      (currentProjectId === projectId ? currentReference : undefined);

    if (!reference) {
      return;
    }

    await releaseRepositoryByReference(reference);
  };

  // Releases everything cached for the project folder at `projectPath`, even
  // one that was only read and never registered, so the folder can be removed.
  const releaseRepositoryByPath = async (projectPath) => {
    await releaseRepositoryByReference(
      await resolveProjectReferenceByPath(projectPath),
    );
  };

  const withRecoveredStore = async (reference, run) => {
    let hasRetriedClosedPool = false;

    while (true) {
      const store = await getStoreByReference(reference);

      try {
        return await run(store);
      } catch (error) {
        if (hasRetriedClosedPool || !isClosedPoolError(error)) {
          throw error;
        }

        hasRetriedClosedPool = true;
        await evictCachedReference(reference);
      }
    }
  };

  const loadReusableMainCheckpoint = async ({
    store,
    cacheKey,
    onLoadStage,
  } = {}) => {
    emitRepositoryLoadStage(onLoadStage, {
      stage: "load_main_checkpoint",
      label: "Loading project state checkpoint...",
      cacheKey,
    });
    const checkpoint = await store.loadMaterializedViewCheckpoint({
      viewName: MAIN_VIEW_NAME,
      partition: MAIN_PARTITION,
    });

    if (
      !checkpoint ||
      checkpoint.viewVersion !== MAIN_VIEW_VERSION ||
      !Number.isFinite(Number(checkpoint?.lastCommittedId))
    ) {
      return undefined;
    }

    const currentHistoryStats = await store.getRepositoryHistoryStats();
    const currentHistoryLength =
      Number(currentHistoryStats?.committedCount || 0) +
      Number(currentHistoryStats?.draftCount || 0);
    const checkpointRevision = Math.max(
      0,
      Math.floor(Number(checkpoint.lastCommittedId) || 0),
    );
    const checkpointHistoryStats = checkpoint?.meta?.historyStats;
    const hasCheckpointHistoryStats =
      checkpointHistoryStats &&
      typeof checkpointHistoryStats === "object" &&
      !Array.isArray(checkpointHistoryStats);
    if (hasCheckpointHistoryStats) {
      if (
        !store.isRepositoryHistoryStatsEqual(
          checkpointHistoryStats,
          currentHistoryStats,
        )
      ) {
        console.warn("Discarding stale project repository checkpoint", {
          cacheKey,
          checkpointRevision: Math.max(
            0,
            Math.floor(Number(checkpoint.lastCommittedId) || 0),
          ),
          checkpointHistoryStats,
          currentHistoryStats,
          checkpointValueCounts: summarizeCheckpointValue(checkpoint.value),
        });
        await discardReusableMainCheckpoint(store);
        return undefined;
      }
    } else {
      if (checkpointRevision !== currentHistoryLength) {
        console.warn(
          "Discarding project repository checkpoint without matching history length",
          {
            cacheKey,
            checkpointRevision,
            currentHistoryStats,
            currentHistoryLength,
            checkpointValueCounts: summarizeCheckpointValue(checkpoint.value),
          },
        );
        await discardReusableMainCheckpoint(store);
        return undefined;
      }
    }

    let checkpointStateValid = true;
    if (
      !hasCheckpointHistoryStats ||
      checkpointRevision > currentHistoryLength
    ) {
      try {
        assertSupportedProjectState(
          normalizeRepositoryStateWithCreatorModel(
            structuredClone(checkpoint.value),
          ),
        );
      } catch {
        checkpointStateValid = false;
      }
    }

    if (!hasCheckpointHistoryStats) {
      emitRepositoryLoadStage(onLoadStage, {
        stage: "backfill_main_checkpoint_metadata",
        label: "Updating project state checkpoint...",
        cacheKey,
        revision: checkpointRevision,
      });
      if (checkpointStateValid) {
        await store.saveMaterializedViewCheckpoint({
          viewName: MAIN_VIEW_NAME,
          partition: MAIN_PARTITION,
          viewVersion: checkpoint.viewVersion,
          lastCommittedId: checkpointRevision,
          value: checkpoint.value,
          updatedAt: checkpoint.updatedAt || Date.now(),
        });
      }
    }

    // Older versions could save a revision past the history length when an
    // edit loaded history on demand, and every later session kept counting
    // from it. The checkpoint still matches its history, so keep its state
    // and correct its revision to the history length that events are
    // numbered by.
    if (checkpointStateValid && checkpointRevision > currentHistoryLength) {
      console.warn(
        "Correcting project repository checkpoint revision past its history",
        {
          cacheKey,
          checkpointRevision,
          currentHistoryLength,
        },
      );
      await store.saveMaterializedViewCheckpoint({
        viewName: MAIN_VIEW_NAME,
        partition: MAIN_PARTITION,
        viewVersion: checkpoint.viewVersion,
        lastCommittedId: currentHistoryLength,
        value: checkpoint.value,
        updatedAt: checkpoint.updatedAt || Date.now(),
      });
    }

    return {
      checkpoint,
      currentHistoryStats,
      initialRevision: Math.min(checkpointRevision, currentHistoryLength),
    };
  };

  const getCurrentRepositoryHistoryStats = async (store) => {
    const currentHistoryStats = await store.getRepositoryHistoryStats();
    const committedCount = Number(currentHistoryStats?.committedCount) || 0;
    const draftCount = Number(currentHistoryStats?.draftCount) || 0;

    return {
      currentHistoryStats,
      historyLength: Math.max(0, committedCount + draftCount),
    };
  };

  const syncProjectEntryProjectInfo = async (
    projectId,
    projectInfo,
    projectPath,
  ) => {
    if (!db || typeof db.get !== "function" || typeof db.set !== "function") {
      return;
    }

    const entries = (await db.get("projectEntries")) || [];
    if (!Array.isArray(entries)) {
      return;
    }

    const entryIndex = projectPath
      ? entries.findIndex((entry) => entry?.projectPath === projectPath)
      : entries.findIndex((entry) => entry?.id === projectId);
    if (entryIndex < 0) {
      return;
    }

    entries[entryIndex] = {
      ...entries[entryIndex],
      name: projectInfo.name,
      description: projectInfo.description,
      language: normalizeProjectLanguage(projectInfo.language),
      iconFileId: projectInfo.iconFileId,
    };
    await db.set("projectEntries", entries);
  };

  const normalizeReference = (reference, projectId) => {
    if (!reference || typeof reference !== "object") {
      throw new Error(`Project reference not found for '${projectId}'`);
    }

    return {
      ...reference,
      projectId,
      cacheKey: reference.cacheKey || projectId,
      repositoryProjectId: reference.repositoryProjectId || projectId,
    };
  };

  const bindProjectReferenceToProjectId = (pathReference, projectId) => {
    return {
      ...pathReference,
      projectId,
      repositoryProjectId: projectId,
    };
  };

  const resolveProjectReferenceByProjectId = async (projectId) => {
    if (!projectId) {
      throw new Error("projectId is required");
    }

    const cached = referencesByProject.get(projectId);
    if (cached) {
      return cached;
    }

    const reference = normalizeReference(
      await storageAdapter.resolveProjectReferenceByProjectId({
        db,
        projectId,
      }),
      projectId,
    );
    referencesByProject.set(projectId, reference);
    return reference;
  };

  const getStoreByReference = async (reference) => {
    return getOrCreateLocked({
      cache: storesByCacheKey,
      locks: storeLocksByCacheKey,
      key: reference.cacheKey,
      create: async () => {
        await ensureCompatibleCreatorVersionForReference(reference);
        let store;
        try {
          store = await storageAdapter.createStore({ reference, db });
        } catch (error) {
          if (error?.code === "project_store_format_unsupported") {
            throw createUnsupportedProjectStoreFormatError(error);
          }
          throw error;
        }
        if (reference.projectId) {
          storesByProject.set(reference.projectId, store);
          referencesByProject.set(reference.projectId, reference);
        }
        return store;
      },
    });
  };

  const getStoreByProject = async (projectId) => {
    const reference = await resolveProjectReferenceByProjectId(projectId);
    const store = await getStoreByReference(reference);
    storesByProject.set(projectId, store);
    return store;
  };

  const assertProjectPathSupport = () => {
    if (!storageAdapter.resolveProjectReferenceByPath) {
      throw new Error(
        "Project path operations are not supported on this platform.",
      );
    }
  };

  const resolveProjectReferenceByPath = async (projectPath) => {
    assertProjectPathSupport();
    return normalizeReference(
      await storageAdapter.resolveProjectReferenceByPath({
        projectPath,
      }),
      projectPath,
    );
  };

  const resolveCurrentProjectReference = async (projectId) => {
    const projectPath = getCurrentProjectPath();
    if (!projectPath) {
      return resolveProjectReferenceByProjectId(projectId);
    }

    const cachedReference = referencesByProject.get(projectId);
    if (cachedReference?.projectPath === projectPath) {
      return cachedReference;
    }

    const entries = await db.get("projectEntries");
    const selectedEntry = Array.isArray(entries)
      ? entries.find(
          (entry) =>
            entry?.id === projectId && entry?.projectPath === projectPath,
        )
      : undefined;
    if (!selectedEntry) {
      throw new Error(
        `Selected local project path is not registered for '${projectId}'`,
      );
    }

    const pathReference = await resolveProjectReferenceByPath(projectPath);
    const reference = bindProjectReferenceToProjectId(pathReference, projectId);
    referencesByProject.set(projectId, reference);
    return reference;
  };

  const getStoreByPath = async (projectPath) => {
    const reference = await resolveProjectReferenceByPath(projectPath);
    return getStoreByReference(reference);
  };

  const readCreatorVersionFromStore = async (store) => {
    const storedCreatorVersion = await store.app.get(CREATOR_VERSION_KEY);
    if (!Number.isFinite(storedCreatorVersion)) {
      return undefined;
    }

    return storedCreatorVersion;
  };

  const readCreatorVersionFromReference = async (reference) => {
    const storedCreatorVersion =
      await storageAdapter.readCreatorVersionByReference({
        reference,
        db,
      });
    if (!Number.isFinite(storedCreatorVersion)) {
      return undefined;
    }

    return storedCreatorVersion;
  };

  const ensureCompatibleCreatorVersion = async (store) => {
    const creatorVersion = await readCreatorVersionFromStore(store);

    if (creatorVersion !== CURRENT_CREATOR_VERSION) {
      throw createIncompatibleProjectVersionError(creatorVersion);
    }

    return creatorVersion;
  };

  const ensureCompatibleCreatorVersionForReference = async (reference) => {
    const creatorVersion = await readCreatorVersionFromReference(reference);

    if (
      creatorVersion !== undefined &&
      creatorVersion !== CURRENT_CREATOR_VERSION
    ) {
      throw createIncompatibleProjectVersionError(creatorVersion);
    }
  };

  const ensureProjectionGapCompatible = async (store) => {
    const projectionGap = await loadProjectionGap(store);
    if (projectionGap) {
      throw createIncompatibleProjectionGapError(projectionGap);
    }

    return undefined;
  };

  const ensureStoreOpenCompatible = async (store) => {
    await ensureCompatibleCreatorVersion(store);
    await ensureProjectionGapCompatible(store);
  };

  const readProjectInfoFromStore = async (
    store,
    { fallbackProjectId } = {},
  ) => {
    const storedProjectInfo = await store.app.get(PROJECT_INFO_KEY);
    const ensuredProjectInfo = ensureProjectInfoIdentity(storedProjectInfo, {
      fallbackProjectId,
    });
    if (ensuredProjectInfo.changed) {
      await store.app.set(PROJECT_INFO_KEY, ensuredProjectInfo.projectInfo);
    }
    return ensuredProjectInfo.projectInfo;
  };

  const readPlatformDetailsFromStore = async (store, platform) => {
    const key = getPlatformDetailsKey(platform);
    let storedPlatformDetails = await store.app.get(key);
    let shouldPersist = false;

    if (
      !hasStoredPlatformDetails(storedPlatformDetails) &&
      LEGACY_PLATFORM_DETAILS_KEYS[platform]
    ) {
      storedPlatformDetails = await store.app.get(
        LEGACY_PLATFORM_DETAILS_KEYS[platform],
      );
      shouldPersist = hasStoredPlatformDetails(storedPlatformDetails);
    }

    if (!hasStoredPlatformDetails(storedPlatformDetails)) {
      return undefined;
    }

    const platformDetails = normalizePlatformDetails(
      platform,
      storedPlatformDetails,
    );

    if (
      platform === "web" &&
      !Object.hasOwn(storedPlatformDetails, "applicationIdentifier")
    ) {
      const projectInfo = await readProjectInfoFromStore(store);
      platformDetails.applicationIdentifier = projectInfo.namespace;
      shouldPersist = true;
    }

    if (
      platform === "web" &&
      (Object.hasOwn(storedPlatformDetails, "shortName") ||
        Object.hasOwn(storedPlatformDetails, "description") ||
        Object.hasOwn(storedPlatformDetails, "themeColorId") ||
        Object.hasOwn(storedPlatformDetails, "backgroundColorId") ||
        Object.hasOwn(storedPlatformDetails, "iconFileId"))
    ) {
      shouldPersist = true;
    }

    if (shouldPersist) {
      await store.app.set(key, platformDetails);
    }

    return platformDetails;
  };

  const syncMissingMacosPlatformDetailsIcon = async ({
    store,
    projectInfo,
  }) => {
    if (!projectInfo.iconFileId) {
      return;
    }

    const platform = "macos";
    const key = getPlatformDetailsKey(platform);
    const platformDetails = await readPlatformDetailsFromStore(store, platform);
    if (!platformDetails || platformDetails.iconFileId) {
      return;
    }

    platformDetails.iconFileId = projectInfo.iconFileId;
    await store.app.set(key, platformDetails);
  };

  const writeProjectInfoToStore = async ({
    store,
    projectId,
    projectPath,
    patch,
  }) => {
    const currentProjectInfo = await readProjectInfoFromStore(store, {
      fallbackProjectId: projectId,
    });
    const nextProjectInfo = mergeProjectInfo(currentProjectInfo, patch);

    await store.app.set(PROJECT_INFO_KEY, nextProjectInfo);

    if (Object.hasOwn(patch, "iconFileId")) {
      await syncMissingMacosPlatformDetailsIcon({
        store,
        projectInfo: nextProjectInfo,
      });
    }

    if (projectId) {
      await syncProjectEntryProjectInfo(
        projectId,
        nextProjectInfo,
        projectPath,
      );
    }

    return nextProjectInfo;
  };

  const getProjectInfoByProjectId = async (projectId) => {
    const store = await getStoreByProject(projectId);
    await ensureCompatibleCreatorVersion(store);
    return readProjectInfoFromStore(store, { fallbackProjectId: projectId });
  };

  const ensureProjectCompatibleByProjectId = async (projectId) => {
    const store = await getStoreByProject(projectId);
    await ensureStoreOpenCompatible(store);
  };

  const updateProjectInfoByProjectId = async (projectId, patch) => {
    const store = await getStoreByProject(projectId);
    await ensureStoreOpenCompatible(store);
    return writeProjectInfoToStore({
      store,
      projectId,
      projectPath: referencesByProject.get(projectId)?.projectPath,
      patch,
    });
  };

  const getCurrentProjectInfo = async () => {
    const projectId = getCurrentProjectId();
    if (!projectId) {
      throw new Error("No project selected (missing ?p= in URL)");
    }

    return getProjectInfoByProjectId(projectId);
  };

  const updateCurrentProjectInfo = async (patch) => {
    const projectId = getCurrentProjectId();
    if (!projectId) {
      throw new Error("No project selected (missing ?p= in URL)");
    }

    return updateProjectInfoByProjectId(projectId, patch);
  };

  const getAssetPackageByProjectId = async (projectId) => {
    const store = await getStoreByProject(projectId);
    await ensureCompatibleCreatorVersion(store);
    const assetPackage = await store.app.get(ASSET_PACKAGE_KEY);
    return assetPackage === undefined
      ? normalizeAssetPackage()
      : cloneValidAssetPackage(assetPackage);
  };

  const updateAssetPackageByProjectId = async (projectId, assetPackage) => {
    const store = await getStoreByProject(projectId);
    await ensureStoreOpenCompatible(store);
    const validatedAssetPackage = cloneValidAssetPackage(assetPackage);
    await store.app.set(ASSET_PACKAGE_KEY, validatedAssetPackage);
    return validatedAssetPackage;
  };

  const getCurrentAssetPackage = async () => {
    const projectId = getCurrentProjectId();
    if (!projectId) {
      throw new Error("No project selected (missing ?p= in URL)");
    }

    return getAssetPackageByProjectId(projectId);
  };

  const updateCurrentAssetPackage = async (assetPackage) => {
    const projectId = getCurrentProjectId();
    if (!projectId) {
      throw new Error("No project selected (missing ?p= in URL)");
    }

    return updateAssetPackageByProjectId(projectId, assetPackage);
  };

  // The stored `androidSigning` record as written, including entries this
  // version cannot read; callers decide which keys are usable.
  const getAndroidSigningByProjectId = async (projectId) => {
    const store = await getStoreByProject(projectId);
    await ensureCompatibleCreatorVersion(store);
    return await store.app.get(ANDROID_SIGNING_KEY);
  };

  const setAndroidSigningByProjectId = async (projectId, signing) => {
    const store = await getStoreByProject(projectId);
    await ensureStoreOpenCompatible(store);
    await store.app.set(ANDROID_SIGNING_KEY, signing);
  };

  const getAndroidLastExportByProjectId = async (projectId) => {
    const store = await getStoreByProject(projectId);
    await ensureCompatibleCreatorVersion(store);
    return await store.app.get(ANDROID_LAST_EXPORT_KEY);
  };

  const setAndroidLastExportByProjectId = async (projectId, lastExport) => {
    const store = await getStoreByProject(projectId);
    await ensureStoreOpenCompatible(store);
    await store.app.set(ANDROID_LAST_EXPORT_KEY, lastExport);
  };

  const getPlatformDetailsByProjectId = async (projectId, platform) => {
    const store = await getStoreByProject(projectId);
    await ensureCompatibleCreatorVersion(store);
    return readPlatformDetailsFromStore(store, platform);
  };

  const getPlatformDetailsDefaultsByProjectId = async (projectId, platform) => {
    const store = await getStoreByProject(projectId);
    await ensureCompatibleCreatorVersion(store);
    const projectInfo = await readProjectInfoFromStore(store, {
      fallbackProjectId: projectId,
    });
    return createPlatformDetails(platform, {
      applicationName: projectInfo.name,
      iconFileId: platform === "windows" ? null : projectInfo.iconFileId,
    });
  };

  const createPlatformDetailsByProjectId = async (
    projectId,
    platform,
    patch,
  ) => {
    const store = await getStoreByProject(projectId);
    await ensureStoreOpenCompatible(store);
    const existingPlatformDetails = await readPlatformDetailsFromStore(
      store,
      platform,
    );
    if (existingPlatformDetails) {
      throw new Error(`Platform details for '${platform}' already exist`);
    }

    const projectInfo = await readProjectInfoFromStore(store, {
      fallbackProjectId: projectId,
    });
    const defaults = createPlatformDetails(platform, {
      applicationName: projectInfo.name,
      iconFileId: platform === "windows" ? null : projectInfo.iconFileId,
    });
    const platformDetails = mergePlatformDetails(platform, defaults, patch);
    await store.app.set(getPlatformDetailsKey(platform), platformDetails);
    return platformDetails;
  };

  const updatePlatformDetailsByProjectId = async (
    projectId,
    platform,
    patch,
  ) => {
    const store = await getStoreByProject(projectId);
    await ensureStoreOpenCompatible(store);
    const currentPlatformDetails = await readPlatformDetailsFromStore(
      store,
      platform,
    );
    if (!currentPlatformDetails) {
      throw new Error(`Platform details for '${platform}' do not exist`);
    }
    const nextPlatformDetails = mergePlatformDetails(
      platform,
      currentPlatformDetails,
      patch,
    );
    await store.app.set(getPlatformDetailsKey(platform), nextPlatformDetails);
    return nextPlatformDetails;
  };

  const getCurrentPlatformDetails = async (platform) => {
    const projectId = getCurrentProjectId();
    if (!projectId) {
      throw new Error("No project selected (missing ?p= in URL)");
    }

    return getPlatformDetailsByProjectId(projectId, platform);
  };

  const getCurrentPlatformDetailsDefaults = async (platform) => {
    const projectId = getCurrentProjectId();
    if (!projectId) {
      throw new Error("No project selected (missing ?p= in URL)");
    }

    return getPlatformDetailsDefaultsByProjectId(projectId, platform);
  };

  const createCurrentPlatformDetails = async (platform, patch) => {
    const projectId = getCurrentProjectId();
    if (!projectId) {
      throw new Error("No project selected (missing ?p= in URL)");
    }

    return createPlatformDetailsByProjectId(projectId, platform, patch);
  };

  const updateCurrentPlatformDetails = async (platform, patch) => {
    const projectId = getCurrentProjectId();
    if (!projectId) {
      throw new Error("No project selected (missing ?p= in URL)");
    }

    return updatePlatformDetailsByProjectId(projectId, platform, patch);
  };

  const getRepositoryByReference = async (
    reference,
    { onHydrationProgress, onLoadStage, onEventLoadProgress } = {},
  ) => {
    if (
      !repositoriesByCacheKey.has(reference.cacheKey) &&
      repositoryLocksByCacheKey.has(reference.cacheKey)
    ) {
      emitRepositoryLoadStage(onLoadStage, {
        stage: "wait_repository_creation_lock",
        label: "Waiting for another repository load...",
        cacheKey: reference.cacheKey,
      });
    }

    return getOrCreateLocked({
      cache: repositoriesByCacheKey,
      locks: repositoryLocksByCacheKey,
      key: reference.cacheKey,
      create: async () => {
        emitRepositoryLoadStage(onLoadStage, {
          stage: "open_project_store",
          label: "Opening project database...",
          cacheKey: reference.cacheKey,
        });
        let repositoryResult = await withRecoveredStore(
          reference,
          async (store) => {
            await ensureStoreOpenCompatible(store);
            let events;
            let initialRevision;
            let currentHistoryStats;
            const reusableMainCheckpoint = await loadReusableMainCheckpoint({
              store,
              cacheKey: reference.cacheKey,
              onLoadStage,
            });

            if (reusableMainCheckpoint) {
              initialRevision = reusableMainCheckpoint.initialRevision;
              currentHistoryStats = reusableMainCheckpoint.currentHistoryStats;
              emitRepositoryLoadStage(onLoadStage, {
                stage: "reuse_main_checkpoint",
                label: "Using project state checkpoint...",
                cacheKey: reference.cacheKey,
                revision: initialRevision,
              });
            } else {
              emitRepositoryLoadStage(onLoadStage, {
                stage: "read_project_history_stats",
                label: "Reading project history...",
                cacheKey: reference.cacheKey,
              });
              const history = await getCurrentRepositoryHistoryStats(store);
              currentHistoryStats = history.currentHistoryStats;
              initialRevision = history.historyLength;
              emitRepositoryLoadStage(onLoadStage, {
                stage: "project_history_ready",
                label: "Reading project history...",
                cacheKey: reference.cacheKey,
                eventCount: initialRevision,
              });
            }

            emitRepositoryLoadStage(onLoadStage, {
              stage: "prepare_project_events",
              label: "Preparing project events...",
              cacheKey: reference.cacheKey,
              eventCount: initialRevision || 0,
            });
            const nextEvents = await collabAdapter.beforeCreateRepository({
              projectId: reference.projectId,
              reference,
              store,
              historyStats: currentHistoryStats,
              initialRevision,
              events,
            });
            if (Array.isArray(nextEvents)) {
              events = nextEvents;
            }

            emitRepositoryLoadStage(onLoadStage, {
              stage: "build_repository_state",
              label: "Building project state...",
              cacheKey: reference.cacheKey,
              eventCount: Array.isArray(events)
                ? events.length
                : initialRevision,
            });
            let validationError;
            const openRepository = async (
              repositoryStore,
              recovery = false,
            ) => {
              let committedCount = 0;
              let latestCommittedId = 0;
              let draftCount = 0;
              const historyStore = recovery
                ? {
                    ...repositoryStore,
                    listCommittedAfter: async (options) => {
                      const batch =
                        await repositoryStore.listCommittedAfter(options);
                      committedCount += batch.length;
                      if (batch.length)
                        latestCommittedId = Number(batch.at(-1).committedId);
                      return batch;
                    },
                    listDraftsOrdered: async () => {
                      const drafts = await repositoryStore.listDraftsOrdered();
                      draftCount = drafts.length;
                      return drafts;
                    },
                  }
                : repositoryStore;
              const repository = await createProjectRepository({
                projectId: reference.repositoryProjectId,
                store: repositoryStore,
                events: recovery ? undefined : events,
                historyLoaded: recovery ? false : Array.isArray(events),
                initialRevision: recovery
                  ? Number(currentHistoryStats?.committedCount ?? 0) +
                    Number(currentHistoryStats?.draftCount ?? 0)
                  : initialRevision,
                historyStats: currentHistoryStats,
                loadEvents: async ({ onSkippedDraft } = {}) => {
                  const loaded = await loadRepositoryEventsFromClientStore({
                    store: historyStore,
                    projectId: reference.repositoryProjectId,
                    onProgress: onEventLoadProgress,
                    onSkippedDraft,
                  });
                  if (
                    recovery &&
                    (loaded[0]?.type !== "project.create" ||
                      committedCount !==
                        Number(currentHistoryStats.committedCount) ||
                      latestCommittedId !==
                        Number(currentHistoryStats.latestCommittedId) ||
                      draftCount !== Number(currentHistoryStats.draftCount))
                  ) {
                    throw new Error(
                      "Project history changed during checkpoint recovery",
                    );
                  }
                  return loaded;
                },
                onHydrationProgress,
                forceHistoryLoad: recovery,
                onInitialStateValidationError: (error) => {
                  validationError = error;
                },
              });
              emitRepositoryLoadStage(onLoadStage, {
                stage: "validate_repository_state",
                label: "Validating project state...",
                cacheKey: reference.cacheKey,
              });
              try {
                assertSupportedProjectState(repository.getState());
              } catch (error) {
                validationError = error;
                throw error;
              }
              return repository;
            };
            let repository;
            let recovered = false;
            try {
              repository = await openRepository(store);
            } catch (error) {
              if (error !== validationError || !reusableMainCheckpoint) {
                throw error;
              }
              let firstEvent;
              try {
                const firstCommitted = await store.listCommittedAfter({
                  sinceCommittedId: 0,
                  limit: 1,
                });
                firstEvent =
                  firstCommitted[0] ?? (await store.listDraftsOrdered())[0];
              } catch {
                throw error;
              }
              if (firstEvent?.type !== "project.create") {
                throw error;
              }
              console.warn(
                "Rebuilding project state from history after checkpoint validation failed",
              );
              const recovery = createRecoveryStore(store);
              try {
                currentHistoryStats = await store.getRepositoryHistoryStats();
                repository = await openRepository(recovery.store, true);
                await flushRepositoryMainCheckpoint(repository);
                const beforeCommitStats =
                  await store.getRepositoryHistoryStats();
                if (
                  !store.isRepositoryHistoryStatsEqual(
                    currentHistoryStats,
                    beforeCommitStats,
                  )
                ) {
                  throw new Error(
                    "Project history changed during checkpoint recovery",
                  );
                }
                await recovery.commit();
                // The store stamps the checkpoint with the history it reads
                // while saving. If that changed, the stamp may include events
                // the rebuilt state does not, so drop the checkpoint and fail
                // this open; the next one rebuilds from the full history.
                const afterCommitStats =
                  await store.getRepositoryHistoryStats();
                if (
                  !store.isRepositoryHistoryStatsEqual(
                    currentHistoryStats,
                    afterCommitStats,
                  )
                ) {
                  console.warn(
                    "Discarding recovered project repository checkpoint after history changed",
                  );
                  await discardReusableMainCheckpoint(store);
                  throw new Error(
                    "Project history changed during checkpoint recovery",
                  );
                }
                recovered = true;
              } catch {
                throw error;
              }
            }

            if (reference.projectId) {
              storesByProject.set(reference.projectId, store);
              referencesByProject.set(reference.projectId, reference);
            }

            emitRepositoryLoadStage(onLoadStage, {
              stage: "finalize_repository",
              label: "Finalizing project repository...",
              cacheKey: reference.cacheKey,
            });
            await collabAdapter.afterCreateRepository({
              projectId: reference.projectId,
              reference,
              store,
              repository,
            });

            try {
              // A recovery has just saved the main checkpoint.
              if (!recovered) {
                await flushRepositoryMainCheckpoint(repository);
              }
            } catch (error) {
              console.warn("Failed to flush project repository checkpoint", {
                cacheKey: reference.cacheKey,
                error: error?.message || String(error),
              });
            }

            return {
              repository,
            };
          },
        );

        return repositoryResult.repository;
      },
    });
  };

  const getRepositoryByProject = async (
    projectId,
    { onHydrationProgress, onLoadStage, onEventLoadProgress } = {},
  ) => {
    const reference = await resolveProjectReferenceByProjectId(projectId);
    return getRepositoryByReference(reference, {
      onHydrationProgress,
      onLoadStage,
      onEventLoadProgress,
    });
  };

  const getRepositoryByPath = async (projectPath) => {
    const reference = await resolveProjectReferenceByPath(projectPath);
    return getRepositoryByReference(reference);
  };

  const ensureProjectCompatibleByPath = async (projectPath, projectId) => {
    const pathReference = await resolveProjectReferenceByPath(projectPath);
    const reference = projectId
      ? bindProjectReferenceToProjectId(pathReference, projectId)
      : pathReference;
    await ensureCompatibleCreatorVersionForReference(reference);
    const store = await getStoreByReference(reference);
    await ensureStoreOpenCompatible(store);
    if (projectId) {
      referencesByProject.set(projectId, reference);
      storesByProject.set(projectId, store);
    }
  };

  const getProjectInfoByPath = async (projectPath) => {
    const reference = await resolveProjectReferenceByPath(projectPath);
    await ensureCompatibleCreatorVersionForReference(reference);
    const storedProjectInfo = await storageAdapter.readProjectInfoByReference({
      reference,
      db,
    });
    const ensuredProjectInfo = ensureProjectInfoIdentity(storedProjectInfo);

    if (ensuredProjectInfo.changed) {
      await storageAdapter.writeProjectInfoByReference({
        reference,
        db,
        projectInfo: ensuredProjectInfo.projectInfo,
      });
    }

    return ensuredProjectInfo.projectInfo;
  };

  const updateProjectInfoByPath = async (projectPath, patch) => {
    const store = await getStoreByPath(projectPath);
    await ensureStoreOpenCompatible(store);
    return writeProjectInfoToStore({
      store,
      patch,
    });
  };

  const ensureRepository = async ({
    onHydrationProgress,
    onLoadStage,
    onEventLoadProgress,
  } = {}) => {
    const projectId = getCurrentProjectId();
    if (!projectId) {
      throw new Error("No project selected (missing ?p= in URL)");
    }

    const projectPath = getCurrentProjectPath();
    const isCurrentReferenceSelected =
      !projectPath || currentReference?.projectPath === projectPath;
    if (
      currentProjectId === projectId &&
      currentRepository &&
      currentStore &&
      currentReference &&
      isCurrentReferenceSelected
    ) {
      assertSupportedProjectState(currentRepository.getState());
      return currentRepository;
    }

    emitRepositoryLoadStage(onLoadStage, {
      stage: "resolve_project_reference",
      label: "Resolving project reference...",
      projectId,
    });
    const reference = await resolveCurrentProjectReference(projectId);
    const repository = await getRepositoryByReference(reference, {
      onHydrationProgress,
      onLoadStage,
      onEventLoadProgress,
    });
    const store = await getStoreByReference(reference);

    currentProjectId = projectId;
    currentRepository = repository;
    currentStore = store;
    currentReference = reference;
    emitRepositoryLoadStage(onLoadStage, {
      stage: "read_project_metadata",
      label: "Reading project metadata...",
      projectId,
      cacheKey: reference.cacheKey,
    });
    const projectInfo = await readProjectInfoFromStore(store, {
      fallbackProjectId: projectId,
    });
    emitRepositoryLoadStage(onLoadStage, {
      stage: "sync_project_entry",
      label: "Syncing project entry...",
      projectId,
      cacheKey: reference.cacheKey,
    });
    await syncProjectEntryProjectInfo(
      projectId,
      projectInfo,
      reference.projectPath,
    );
    emitRepositoryLoadStage(onLoadStage, {
      stage: "repository_ready",
      label: "Project ready.",
      projectId,
      cacheKey: reference.cacheKey,
    });

    return repository;
  };

  const getEnsuredRepositoryForSubscription = (projectId) => {
    const targetProjectId = projectId || getCurrentProjectId();
    if (!targetProjectId) {
      throw new Error("No project selected (missing ?p= in URL)");
    }

    const projectPath = getCurrentProjectPath();
    const isCurrentReferenceSelected =
      !projectPath || currentReference?.projectPath === projectPath;
    let repository =
      targetProjectId === currentProjectId && isCurrentReferenceSelected
        ? currentRepository
        : undefined;

    if (!repository) {
      const reference = referencesByProject.get(targetProjectId);
      if (reference) {
        repository = repositoriesByCacheKey.get(reference.cacheKey);
      }
    }

    if (!repository) {
      throw new Error(
        "Repository not initialized. App must ensure it before subscribing.",
      );
    }

    return repository;
  };

  const subscribeProjectState = (
    listener,
    { projectId, emitCurrent = true } = {},
  ) => {
    return getEnsuredRepositoryForSubscription(projectId).subscribe(listener, {
      emitCurrent,
    });
  };

  // The project's history loads on demand, after the project opens. Each time
  // a load leaves out local drafts, `listener` receives them.
  const subscribeSkippedDrafts = (
    listener,
    { projectId, emitCurrent = true } = {},
  ) => {
    return getEnsuredRepositoryForSubscription(
      projectId,
    ).subscribeSkippedDrafts(listener, { emitCurrent });
  };

  const getCachedRepository = () => {
    const projectId = getCurrentProjectId();
    const projectPath = getCurrentProjectPath();
    if (
      !currentRepository ||
      currentProjectId !== projectId ||
      (projectPath && currentReference?.projectPath !== projectPath)
    ) {
      throw new Error(
        "Repository not initialized. Call ensureRepository() first.",
      );
    }
    return currentRepository;
  };

  const getCachedStore = () => {
    const projectId = getCurrentProjectId();
    const projectPath = getCurrentProjectPath();
    if (
      !currentStore ||
      currentProjectId !== projectId ||
      (projectPath && currentReference?.projectPath !== projectPath)
    ) {
      throw new Error(
        "Adapter not initialized. Call ensureRepository() first.",
      );
    }
    return currentStore;
  };

  const getCachedReference = () => {
    const projectId = getCurrentProjectId();
    const projectPath = getCurrentProjectPath();
    if (
      !currentReference ||
      currentProjectId !== projectId ||
      (projectPath && currentReference.projectPath !== projectPath)
    ) {
      throw new Error(
        "Project reference not initialized. Call ensureRepository() first.",
      );
    }
    return currentReference;
  };

  const getProjectCacheKey = (projectId) => {
    const selectedProjectPath =
      projectId === getCurrentProjectId() ? getCurrentProjectPath() : "";
    if (selectedProjectPath) {
      const selectedReference =
        currentReference?.projectPath === selectedProjectPath
          ? currentReference
          : referencesByProject.get(projectId);
      return selectedReference?.projectPath === selectedProjectPath
        ? selectedReference.cacheKey
        : selectedProjectPath;
    }

    const reference =
      currentProjectId === projectId
        ? currentReference
        : referencesByProject.get(projectId);
    return reference?.cacheKey ?? projectId;
  };

  return {
    getCurrentProjectId,
    getEnsuredProjectId,
    getEnsuredProjectPath,
    getEnsuredRepository,
    getProjectCacheKey,
    ensureProjectCompatibleByProjectId,
    getProjectInfoByProjectId,
    getCurrentProjectInfo,
    updateCurrentProjectInfo,
    updateProjectInfoByProjectId,
    getCurrentAssetPackage,
    updateCurrentAssetPackage,
    getAssetPackageByProjectId,
    updateAssetPackageByProjectId,
    getAndroidSigningByProjectId,
    setAndroidSigningByProjectId,
    getAndroidLastExportByProjectId,
    setAndroidLastExportByProjectId,
    getCurrentPlatformDetails,
    getCurrentPlatformDetailsDefaults,
    createCurrentPlatformDetails,
    updateCurrentPlatformDetails,
    getPlatformDetailsByProjectId,
    getPlatformDetailsDefaultsByProjectId,
    createPlatformDetailsByProjectId,
    updatePlatformDetailsByProjectId,
    resolveProjectReferenceByProjectId,
    getStoreByProject,
    getStoreByProjectSync(projectId) {
      return storesByProject.get(projectId);
    },
    getCurrentRepository: ensureRepository,
    releaseCurrentRepository,
    getCachedRepository,
    getCachedStore,
    getCachedReference,
    async getRepository() {
      return ensureRepository();
    },
    async getRepositoryById(projectId) {
      return getRepositoryByProject(projectId);
    },
    getRepositoryByProject,
    getAdapterById(projectId) {
      return storesByProject.get(projectId);
    },
    async releaseRepositoryByProjectId(projectId) {
      return releaseRepositoryByProjectId(projectId);
    },
    async releaseRepositoryByPath(projectPath) {
      return releaseRepositoryByPath(projectPath);
    },
    async ensureRepository(options) {
      return ensureRepository(options);
    },
    subscribeProjectState(listener, options) {
      return subscribeProjectState(listener, options);
    },
    subscribeSkippedDrafts(listener, options) {
      return subscribeSkippedDrafts(listener, options);
    },
    async getRepositoryByPath(projectPath) {
      return getRepositoryByPath(projectPath);
    },
    async ensureProjectCompatibleByPath(projectPath, projectId) {
      return ensureProjectCompatibleByPath(projectPath, projectId);
    },
    async getProjectInfoByPath(projectPath) {
      return getProjectInfoByPath(projectPath);
    },
    async updateProjectInfoByPath(projectPath, patch) {
      return updateProjectInfoByPath(projectPath, patch);
    },
  };
};
