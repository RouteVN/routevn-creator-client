import { isStorageFullError } from "../../../internal/storageFullError.js";
import {
  AssetImportPlanError,
  createAssetImportPlan,
  nameDependencyFolders,
  rewriteAssetImportPlanReferences,
  USE_PACK_DEPENDENCY,
} from "../../../internal/assetImportPlan.js";
import { isAssetPackageFileMimeTypeAllowed } from "../../../internal/assetPackageResources.js";
import {
  createImportPackageClient,
  ImportPackageClientError,
  resolveImportUrl,
} from "../../clients/importPackageClient.js";

const PREVIEW_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);
const PREVIEW_VIDEO_MIME_TYPES = new Set(["video/mp4", "video/webm"]);

const createFile = ({ bytes, name, mimeType }) => {
  const blob = new Blob([bytes], { type: mimeType });
  if (typeof File === "function") {
    return new File([blob], name, { type: mimeType });
  }
  Object.defineProperty(blob, "name", { value: name });
  return blob;
};

const getFileName = (descriptor, sourceId) => {
  if (descriptor.name) return descriptor.name;
  const sourceUrl = descriptor.source?.url ?? descriptor.url;
  try {
    return (
      new URL(sourceUrl, "https://import.invalid/").pathname
        .split("/")
        .filter(Boolean)
        .pop() || sourceId
    );
  } catch {
    return sourceId;
  }
};

const toErrorResult = (error) => {
  if (error?.commitOutcome === "unknown") {
    return {
      valid: false,
      error: {
        code: "commit_outcome_unknown",
        message:
          "The import may have been saved, but confirmation was interrupted. Wait for project sync, then retry safely.",
        retryable: true,
      },
    };
  }
  if (isStorageFullError(error)) {
    return {
      valid: false,
      error: {
        code: "storageFull",
        message: "Not enough storage space for the selected files.",
        retryable: true,
      },
    };
  }
  if (
    error instanceof ImportPackageClientError ||
    error instanceof AssetImportPlanError
  ) {
    return {
      valid: false,
      error: {
        code: error.code,
        message: error.message,
        retryable: error.retryable === true,
        path: error.path,
        resourceId: error.resourceId,
        details: error.details,
      },
    };
  }
  return {
    valid: false,
    error: {
      code: "import_failed",
      message: "The package could not be imported.",
      retryable: true,
    },
  };
};

const fail = (code, message, options) => {
  throw new AssetImportPlanError(code, message, options);
};

const emitProgress = (onProgress, progress) => {
  try {
    onProgress?.(structuredClone(progress));
  } catch {
    // Import success must not depend on progress/observability consumers.
  }
};

// A dependency the importer chose one of the project's resources for.
const isReplacement = (choice) =>
  typeof choice === "string" && choice !== "" && choice !== USE_PACK_DEPENDENCY;

const selectPlanResources = ({
  plan,
  selectedResourceIds,
  dependencyReplacements = {},
}) => {
  const selectedIds = new Set(
    selectedResourceIds ?? plan.resources.map((resource) => resource.sourceId),
  );
  const resourceBySourceId = new Map(
    plan.resources.map((resource) => [resource.sourceId, resource]),
  );
  const pendingSourceIds = [...selectedIds];
  while (pendingSourceIds.length > 0) {
    const sourceId = pendingSourceIds.pop();
    const resource = resourceBySourceId.get(sourceId);
    for (const dependencySourceId of resource?.dependencySourceIds ?? []) {
      if (!selectedIds.has(dependencySourceId)) {
        selectedIds.add(dependencySourceId);
        pendingSourceIds.push(dependencySourceId);
      }
    }
  }
  const selectedPicks = plan.resources.filter((resource) =>
    selectedIds.has(resource.sourceId),
  );
  // A v2 package's dependencies come along with the picks that use them,
  // except those the importer replaced with their own, and what only those
  // use.
  const dependencyBySourceId = new Map(
    (plan.dependencies ?? []).map((resource) => [resource.sourceId, resource]),
  );
  const dependencySourceIds = new Set();
  const pendingDependencySourceIds = selectedPicks.flatMap(
    (resource) =>
      resource.directPackageDependencySourceIds ??
      resource.packageDependencySourceIds ??
      [],
  );
  while (pendingDependencySourceIds.length > 0) {
    const sourceId = pendingDependencySourceIds.pop();
    const dependency = dependencyBySourceId.get(sourceId);
    if (
      !dependency ||
      dependencySourceIds.has(sourceId) ||
      isReplacement(dependencyReplacements[sourceId])
    ) {
      continue;
    }
    dependencySourceIds.add(sourceId);
    pendingDependencySourceIds.push(...(dependency.dependencySourceIds ?? []));
  }
  return [
    ...selectedPicks,
    ...(plan.dependencies ?? []).filter((resource) =>
      dependencySourceIds.has(resource.sourceId),
    ),
  ];
};

const selectPackageEntries = ({
  plan,
  selectedResources,
  rewrittenResources = selectedResources,
}) => {
  const entryBySourceId = new Map(
    plan.entries.map((entry) => [entry.sourceId, entry]),
  );
  const requiredSourceIds = new Set();
  for (const resource of selectedResources) {
    let entry = entryBySourceId.get(resource.sourceId);
    while (entry) {
      requiredSourceIds.add(entry.sourceId);
      entry = entry.parentSourceId
        ? entryBySourceId.get(entry.parentSourceId)
        : undefined;
    }
  }
  const rewrittenByDestinationId = new Map(
    rewrittenResources.map((resource) => [resource.destinationId, resource]),
  );
  return plan.entries
    .filter((entry) => requiredSourceIds.has(entry.sourceId))
    .map((entry) => ({
      ...entry,
      data:
        rewrittenByDestinationId.get(entry.destinationId)?.data ?? entry.data,
    }));
};

const getCommittedPlanResult = ({
  plan,
  selectedResources,
  repositoryState,
}) => {
  if (selectedResources.length === 0) return undefined;
  const entries = selectPackageEntries({ plan, selectedResources });
  if (
    entries.length === 0 ||
    entries.some(
      (entry) =>
        repositoryState?.[entry.resourceType]?.items?.[entry.destinationId]
          ?.type !== entry.data.type,
    )
  ) {
    return undefined;
  }
  return {
    valid: true,
    planId: plan.planId,
    commandIds: [],
    importedCount: selectedResources.length,
    recoveredFromPreviousCommit: true,
  };
};

const validateReviewChoices = ({
  selectedResources,
  resourceNames,
  resourceDescriptions,
}) => {
  if (selectedResources.length === 0) {
    fail("no_resources_selected", "Select at least one resource to import.");
  }
  for (const resource of selectedResources) {
    const name = resourceNames[resource.sourceId] ?? resource.name;
    if (typeof name !== "string" || name.trim().length === 0) {
      fail(
        "resource_name_required",
        "Imported resource names cannot be empty.",
        { resourceId: resource.sourceId },
      );
    }
    const description =
      resourceDescriptions[resource.sourceId] ?? resource.description;
    if (typeof description !== "string") {
      fail(
        "resource_description_invalid",
        "Imported resource descriptions must be text.",
        { resourceId: resource.sourceId },
      );
    }
  }
};

// Each dependency the selection imports was chosen: the package's own, or a
// resource the project has of the same type, and a layout of the same layout
// type.
const validateDependencyReplacements = ({
  plan,
  selectedResources,
  dependencyReplacements,
  repositoryState,
}) => {
  const unchosen = selectedResources.find(
    (resource) =>
      resource.dependency &&
      dependencyReplacements?.[resource.sourceId] !== USE_PACK_DEPENDENCY,
  );
  if (unchosen) {
    fail(
      "dependency_choice_required",
      "Choose the package's or one of your own resources for each dependency.",
      { resourceId: unchosen.sourceId },
    );
  }
  const dependencyBySourceId = new Map(
    (plan.dependencies ?? []).map((resource) => [resource.sourceId, resource]),
  );
  for (const [sourceId, targetId] of Object.entries(
    dependencyReplacements ?? {},
  )) {
    if (!isReplacement(targetId)) continue;
    const dependency = dependencyBySourceId.get(sourceId);
    const target =
      repositoryState?.[dependency?.resourceType]?.items?.[targetId];
    if (
      !dependency ||
      target?.type !== dependency.type ||
      (dependency.resourceType === "layouts" &&
        target.layoutType !== dependency.data.layoutType)
    ) {
      fail(
        "dependency_replacement_missing",
        "A resource chosen to replace a dependency no longer exists, or is of another kind.",
        { resourceId: sourceId },
      );
    }
  }
};

// The project ids that replace the dependencies the importer replaced, by the
// ids the package's resources point at them with.
const createReplacementIdMap = ({ plan, dependencyReplacements }) =>
  new Map(
    (plan.dependencies ?? [])
      .filter((resource) =>
        isReplacement(dependencyReplacements?.[resource.sourceId]),
      )
      .map((resource) => [
        resource.destinationId,
        dependencyReplacements[resource.sourceId],
      ]),
  );

// Each link the selection uses was set, to a section, scene or layout the
// project still has, of the link's kind, and a layout of the link's layout
// type.
const validateLinkTargets = ({
  plan,
  selectedResources,
  linkTargets,
  repositoryState,
}) => {
  const unsetLinkId = selectedResources
    .flatMap((resource) => resource.linkIds ?? [])
    .find((linkId) => !linkTargets?.[linkId]);
  if (unsetLinkId) {
    fail("link_target_required", "Choose where each link goes.", {
      resourceId: unsetLinkId,
    });
  }
  const linkById = new Map((plan.links ?? []).map((link) => [link.id, link]));
  const scenes = Object.entries(repositoryState?.scenes?.items ?? {}).filter(
    ([, item]) => item?.type === "scene",
  );
  const targetExists = {
    section: (targetId) =>
      scenes.some(([, scene]) => scene.sections?.items?.[targetId]),
    scene: (targetId) => scenes.some(([sceneId]) => sceneId === targetId),
    layout: (targetId, link) => {
      const layout = repositoryState?.layouts?.items?.[targetId];
      return (
        layout?.type === "layout" &&
        (link.layoutType === undefined || layout.layoutType === link.layoutType)
      );
    },
  };
  for (const [linkId, targetId] of Object.entries(linkTargets ?? {})) {
    if (!targetId) continue;
    const link = linkById.get(linkId);
    if (!link || !targetExists[link.kind]?.(targetId, link)) {
      fail(
        "link_target_missing",
        "A section, scene or layout chosen for a link no longer exists.",
        { resourceId: linkId },
      );
    }
  }
};

const assertFileMimeTypes = ({ filePlan, mimeType }) => {
  for (const validationKind of filePlan.validationKinds ?? []) {
    if (!isAssetPackageFileMimeTypeAllowed({ validationKind, mimeType })) {
      throw new ImportPackageClientError(
        "file_type_unsupported",
        "A package file has an unsupported type.",
      );
    }
  }
};

const getNeededFiles = ({ plan, selectedResources }) =>
  plan.files.filter((file) =>
    selectedResources.some((resource) =>
      resource.fileDestinationIds.includes(file.destinationId),
    ),
  );

const checkImportActive = (operation) => {
  if (operation.downloadError) throw operation.downloadError;
  if (operation.controller.signal.aborted)
    fail("cancelled", "Import cancelled.");
};

// Charge each file to the window from the start of its read through staging.
// Unknown sizes and large files occupy the window alone, even next to empty files.
async function* readImportFiles({
  files,
  source,
  previews,
  limits,
  operation,
}) {
  const { controller } = operation;
  const { signal } = controller;
  const concurrency = source.local
    ? 1
    : Math.max(1, limits.downloadConcurrency ?? 1);
  const pending = [];
  let next = 0;
  const budget = limits.prefetchBytes ?? 0;
  let remaining = budget;
  const read = async ({ sourceId, descriptor }) => {
    try {
      return await source.readFile({ descriptor, fileId: sourceId, signal });
    } catch (error) {
      // Observe failures immediately, even if an earlier file is still
      // being validated. Preserve the first error when cancelling siblings.
      if (!signal.aborted) {
        operation.downloadError = error;
        controller.abort();
      }
    }
  };
  try {
    for (const filePlan of files) {
      checkImportActive(operation);
      while (
        next < files.length &&
        pending.length < concurrency &&
        !signal.aborted
      ) {
        const file = files[next];
        const cached = previews?.get(file.sourceId)?.download;
        const size = cached?.byteLength ?? file.descriptor.size;
        const cost = Number.isSafeInteger(size) ? size : budget + 1;
        if (pending.length && cost > remaining) break;
        pending.push({ cost, download: cached ?? read(file) });
        remaining -= cost;
        next++;
      }
      const { download, cost } = pending.shift();
      const result = await download;
      checkImportActive(operation);
      yield { filePlan, download: result };
      remaining += cost;
    }
  } finally {
    // A validation, storage or size error can leave later reads in flight.
    if (pending.length) {
      controller.abort();
      await Promise.all(pending.map((item) => item.download));
    }
  }
}

export const createResourcePackageImportService = ({
  idGenerator,
  getCurrentProjectId,
  getRepositoryState,
  assetService,
  commandApi,
  importClient = createImportPackageClient(),
  logEvent = () => {},
} = {}) => {
  const plans = new Map();
  // Each plan's package source, which reads the files the plan lists.
  const sources = new Map();
  const operations = new Map();
  // Each plan's previews, `{ downloadedBytes, files }`: `files` maps a
  // package file id to its `{ preview, download }`, and import reuses the
  // download.
  const previewDownloadsByPlan = new Map();

  const beginOperation = (operationId) => {
    const id = operationId ?? idGenerator();
    if (operations.has(id)) {
      fail(
        "operation_in_progress",
        "This import operation is already running.",
      );
    }
    const controller = new AbortController();
    operations.set(id, controller);
    return { id, controller };
  };
  const endOperation = (id) => operations.delete(id);
  const deletePlan = (planId) => {
    plans.delete(planId);
    sources.delete(planId);
    previewDownloadsByPlan.delete(planId);
  };
  const recordEvent = (event, details = {}) => {
    try {
      logEvent(event, structuredClone(details));
    } catch {
      // Observability delivery cannot affect import behavior.
    }
  };

  return {
    // Whether a link typed by the user can be imported from: a well-formed
    // HTTPS URL, or an HTTP one on this device. Nothing is requested.
    validateResourceImportUrl({ url } = {}) {
      try {
        resolveImportUrl(url);
        return { valid: true };
      } catch (error) {
        return toErrorResult(error);
      }
    },

    // The package's source, as importPackageClient.openPackage takes it:
    // `url` is a manifest whose files resolve against it; `zip` is a package
    // ZIP, published (`{url, size, directoryOffset, directorySize}`), on any
    // server (`{url}`) or a file on this device (`{file}`); `link` is a URL
    // to either a ZIP or a manifest; `assetPack` is an asset store pack,
    // whose import reads its signed package ZIP.
    // A v2 package's dependencies go into folders named
    // `dependencyFolderName`, which the asset store sets to the pack's title.
    // Without it they are named after the package, by its manifest, or else
    // `fallbackDependencyFolderName`, such as a package file's name.
    async createResourceImportPlan({
      url,
      zip,
      link,
      assetPack,
      operationId,
      dependencyFolderName,
      fallbackDependencyFolderName,
    } = {}) {
      let operation;
      try {
        recordEvent("plan.started");
        operation = beginOperation(operationId);
        const source = importClient.openPackage({ url, zip, link, assetPack });
        const { manifest, manifestUrl } = await source.readManifest({
          signal: operation.controller.signal,
        });
        const plan = createAssetImportPlan({
          manifest,
          manifestUrl,
          projectId: getCurrentProjectId?.(),
          repositoryState: getRepositoryState(),
          createId: idGenerator,
          dependencyFolderName,
          fallbackDependencyFolderName,
        });
        plans.set(plan.planId, plan);
        sources.set(plan.planId, source);
        recordEvent("plan.completed", {
          planId: plan.planId,
          resourceCount: plan.resources.length,
          fileCount: plan.files.length,
          knownDownloadBytes: plan.knownDownloadBytes,
        });
        return { valid: true, plan };
      } catch (error) {
        recordEvent("plan.failed", {
          code: error?.code ?? "import_failed",
        });
        return toErrorResult(error);
      } finally {
        if (operation) endOperation(operation.id);
      }
    },

    async loadResourceImportPreview({
      planId,
      sourceFileId,
      operationId,
    } = {}) {
      let operation;
      try {
        const plan = plans.get(planId);
        if (!plan) {
          fail(
            "plan_expired",
            "This import review has expired. Load the package again.",
          );
        }
        const previewFile = plan.previewFiles.find(
          (file) => file.sourceId === sourceFileId,
        );
        if (!previewFile) {
          fail("preview_unavailable", "This package preview is unavailable.", {
            resourceId: sourceFileId,
          });
        }
        const mimeType = previewFile.descriptor.mimeType.toLowerCase();
        const isAudio = isAssetPackageFileMimeTypeAllowed({
          validationKind: "audio",
          mimeType,
        });
        if (
          !PREVIEW_IMAGE_MIME_TYPES.has(mimeType) &&
          !PREVIEW_VIDEO_MIME_TYPES.has(mimeType) &&
          !isAudio
        ) {
          fail(
            "preview_type_unsupported",
            "A package preview must be a JPEG, PNG, WebP, MP4, or WebM file.",
            { resourceId: sourceFileId },
          );
        }

        let previewState = previewDownloadsByPlan.get(planId);
        if (!previewState) {
          previewState = { downloadedBytes: 0, files: new Map() };
          previewDownloadsByPlan.set(planId, previewState);
        }
        const cached = previewState.files.get(sourceFileId);
        if (cached) {
          return { valid: true, preview: cached.preview };
        }

        operation = beginOperation(operationId);
        const download = await sources.get(planId).readFile({
          descriptor: previewFile.descriptor,
          fileId: sourceFileId,
          signal: operation.controller.signal,
        });
        // A plan's previews together stay within the total download limit,
        // so they cannot hold memory without bound. They are counted apart
        // from what an import downloads.
        if (
          previewState.downloadedBytes + download.byteLength >
          importClient.limits.totalBytes
        ) {
          throw new ImportPackageClientError(
            "download_too_large",
            "The package exceeds the total download limit.",
          );
        }
        const preview = {
          sourceFileId,
          bytes: download.bytes,
          mimeType,
          kind: isAudio
            ? "audio"
            : PREVIEW_VIDEO_MIME_TYPES.has(mimeType)
              ? "video"
              : "image",
        };
        previewState.downloadedBytes += download.byteLength;
        previewState.files.set(sourceFileId, { preview, download });
        return { valid: true, preview };
      } catch (error) {
        return toErrorResult(error);
      } finally {
        if (operation) endOperation(operation.id);
      }
    },

    validateResourceImportPlan({
      planId,
      selectedResourceIds,
      resourceNames = {},
      resourceDescriptions = {},
      linkTargets = {},
      dependencyReplacements = {},
    } = {}) {
      try {
        const plan = plans.get(planId);
        if (!plan) {
          fail(
            "plan_expired",
            "This import review has expired. Load the package again.",
          );
        }
        const selectedResources = selectPlanResources({
          plan,
          selectedResourceIds,
          dependencyReplacements,
        });
        validateReviewChoices({
          selectedResources,
          resourceNames,
          resourceDescriptions,
        });
        validateLinkTargets({
          plan,
          selectedResources,
          linkTargets,
          repositoryState: getRepositoryState(),
        });
        validateDependencyReplacements({
          plan,
          selectedResources,
          dependencyReplacements,
          repositoryState: getRepositoryState(),
        });
        return { valid: true };
      } catch (error) {
        return toErrorResult(error);
      }
    },

    async executeResourceImportPlan({
      planId,
      operationId,
      selectedResourceIds,
      resourceNames = {},
      resourceDescriptions = {},
      linkTargets = {},
      dependencyReplacements = {},
      onProgress,
    } = {}) {
      let operation;
      const stagedFileIds = new Set();
      let stagingStarted = false;
      let committed = false;
      let preserveStagedFiles = false;
      let planForCleanup;
      let selectedResourcesForCleanup = [];
      try {
        const plan = plans.get(planId);
        if (!plan) {
          fail(
            "plan_expired",
            "This import review has expired. Load the package again.",
          );
        }
        planForCleanup = plan;
        // Discarding the plan while it imports leaves this import as it is.
        const source = sources.get(planId);
        const previewFiles = previewDownloadsByPlan.get(planId)?.files;
        if (
          plan.projectId !== undefined &&
          getCurrentProjectId?.() !== plan.projectId
        ) {
          fail(
            "project_changed",
            "The project changed while the import was open. Review the import again.",
          );
        }
        operation = beginOperation(operationId);
        recordEvent("execution.started", { planId });
        const selectedResources = selectPlanResources({
          plan,
          selectedResourceIds,
          dependencyReplacements,
        });
        selectedResourcesForCleanup = selectedResources;
        validateReviewChoices({
          selectedResources,
          resourceNames,
          resourceDescriptions,
        });
        validateLinkTargets({
          plan,
          selectedResources,
          linkTargets,
          repositoryState: getRepositoryState(),
        });
        validateDependencyReplacements({
          plan,
          selectedResources,
          dependencyReplacements,
          repositoryState: getRepositoryState(),
        });

        const previousCommit = getCommittedPlanResult({
          plan,
          selectedResources,
          repositoryState: getRepositoryState(),
        });
        if (previousCommit) {
          deletePlan(planId);
          committed = true;
          assetService.finalizeResourceImportFiles?.({ planId });
          recordEvent("execution.recovered", {
            planId,
            resourceCount: selectedResources.length,
          });
          return previousCommit;
        }

        const neededFiles = getNeededFiles({ plan, selectedResources });
        const { signal } = operation.controller;
        const knownBytes = neededFiles.reduce(
          (sum, { descriptor }) => sum + (descriptor.size ?? 0),
          0,
        );
        const limit =
          importClient.limits.selectionBytes ?? importClient.limits.totalBytes;
        const checkSize = (bytes) => {
          if (bytes > limit)
            fail(
              "download_too_large",
              "The package exceeds the total download limit.",
            );
        };
        checkSize(knownBytes);
        const available = await assetService.getAvailableImportBytes?.({
          projectId: plan.projectId,
        });
        const checkStorage = (bytes) => {
          if (Number.isFinite(available) && bytes > available) {
            fail(
              "storageFull",
              "Not enough storage space for the selected files.",
              { retryable: true },
            );
          }
        };
        checkStorage(knownBytes);
        checkImportActive(operation);
        emitProgress(onProgress, {
          phase: "downloading",
          completed: 0,
          total: neededFiles.length,
        });
        const fileSource = (await source.openImport?.({ signal })) ?? source;
        // Keep only ids and records between files. Both downloads and stage
        // results contain the original media, which can be very large.
        let downloadedBytes = 0;
        const actualFileIds = new Map();
        const fileRecords = [];
        const fileCommandIds = {};
        let completedStages = 0;
        for await (const { filePlan, download } of readImportFiles({
          files: neededFiles,
          source: fileSource,
          previews: previewFiles,
          limits: importClient.limits,
          operation,
        })) {
          downloadedBytes += download.byteLength;
          checkSize(downloadedBytes);
          checkStorage(downloadedBytes);
          const mimeType = filePlan.descriptor.mimeType ?? download.contentType;
          assertFileMimeTypes({ filePlan, mimeType });
          const file = createFile({
            bytes: download.bytes,
            name: getFileName(filePlan.descriptor, filePlan.sourceId),
            mimeType,
          });
          for (const validationKind of filePlan.validationKinds ?? []) {
            try {
              await assetService.validateResourceImportFile({
                file,
                validationKind,
                bytes: download.bytes,
                signal,
              });
            } catch (error) {
              checkImportActive(operation);
              throw new ImportPackageClientError(
                "file_type_unsupported",
                "A package file has an unsupported type.",
                { details: { cause: error.message } },
              );
            }
            checkImportActive(operation);
          }
          stagingStarted = true;
          const stageResult = await assetService.stageResourceImportFile({
            planId: plan.planId,
            projectId: plan.projectId,
            file,
            bytes: download.bytes,
            fileId: filePlan.destinationId,
            processImage: false,
          });
          actualFileIds.set(filePlan.destinationId, stageResult.fileId);
          for (const record of stageResult.fileRecords ?? []) {
            stagedFileIds.add(record.id);
            fileRecords.push(record);
          }
          fileCommandIds[filePlan.destinationId] = filePlan.commandId;
          completedStages += 1;
          emitProgress(onProgress, {
            phase: "processing",
            completed: completedStages,
            downloadedBytes,
            total: neededFiles.length,
          });
        }

        checkImportActive(operation);
        const rewrittenResources = rewriteAssetImportPlanReferences({
          resources: selectedResources,
          resourceNames,
          resourceDescriptions,
          fileIdMap: actualFileIds,
          linkTargets,
          resourceIdMap: createReplacementIdMap({
            plan,
            dependencyReplacements,
          }),
          repositoryState: getRepositoryState(),
        });
        emitProgress(onProgress, {
          phase: "committing",
          completed: 0,
          total: 1,
        });
        checkImportActive(operation);
        let commitResult;
        try {
          commitResult = await commandApi.commitAssetImportPackage({
            planId: plan.planId,
            projectId: plan.projectId,
            fileRecords,
            fileCommandIds,
            entries: nameDependencyFolders({
              entries: selectPackageEntries({
                plan,
                selectedResources,
                rewrittenResources,
              }),
              baseName: plan.dependencyFolderBaseName,
              repositoryState: getRepositoryState(),
            }),
          });
        } catch (error) {
          if (error?.commitOutcome === "unknown") {
            preserveStagedFiles = true;
          }
          throw error;
        }
        if (commitResult?.valid === false) {
          const recoveredCommit = getCommittedPlanResult({
            plan,
            selectedResources,
            repositoryState: getRepositoryState(),
          });
          if (recoveredCommit) {
            deletePlan(planId);
            committed = true;
            assetService.finalizeResourceImportFiles?.({ planId });
            recordEvent("execution.recovered", {
              planId,
              resourceCount: selectedResources.length,
            });
            return recoveredCommit;
          }
          recordEvent("execution.failed", {
            planId,
            code: commitResult.error?.code ?? "import_failed",
          });
          return commitResult;
        }

        committed = true;
        assetService.finalizeResourceImportFiles?.({ planId });
        deletePlan(planId);
        emitProgress(onProgress, {
          phase: "complete",
          completed: 1,
          total: 1,
        });
        recordEvent("execution.completed", {
          planId,
          resourceCount: rewrittenResources.length,
          downloadedBytes,
        });
        return {
          ...commitResult,
          importedCount: rewrittenResources.length,
        };
      } catch (error) {
        recordEvent("execution.failed", {
          planId,
          code:
            error?.commitOutcome === "unknown"
              ? "commit_outcome_unknown"
              : (error?.code ?? "import_failed"),
        });
        return toErrorResult(error);
      } finally {
        let committedDuringCleanup;
        if (!committed && planForCleanup) {
          try {
            committedDuringCleanup = getCommittedPlanResult({
              plan: planForCleanup,
              selectedResources: selectedResourcesForCleanup,
              repositoryState: getRepositoryState(),
            });
          } catch {
            // Cleanup still uses the plan's captured project reference.
          }
        }
        if (committedDuringCleanup) {
          preserveStagedFiles = true;
        }
        if (
          !committed &&
          !preserveStagedFiles &&
          (stagingStarted || stagedFileIds.size > 0)
        ) {
          try {
            recordEvent("cleanup.started", {
              planId,
              fileCount: stagedFileIds.size,
            });
            await assetService.discardResourceImportFiles({
              planId,
              fileIds: [...stagedFileIds],
            });
            recordEvent("cleanup.completed", {
              planId,
              fileCount: stagedFileIds.size,
            });
          } catch {
            recordEvent("cleanup.failed", {
              planId,
              fileCount: stagedFileIds.size,
            });
            // The project has no visible references to retained staged blobs.
          }
        }
        if (operation) endOperation(operation.id);
      }
    },

    // Frees a plan the user left without importing it, with the previews read
    // for it. A plan already imported, or unknown, is left as it is. Staged
    // files are kept: a plan has them only when its commit's outcome is
    // unknown, when they may belong to the committed resources.
    discardResourceImportPlan({ planId } = {}) {
      if (!plans.has(planId)) return { discarded: false };
      deletePlan(planId);
      assetService.finalizeResourceImportFiles?.({ planId });
      recordEvent("plan.discarded", { planId });
      return { discarded: true };
    },

    cancelResourceImport({ operationId } = {}) {
      const controller = operations.get(operationId);
      if (!controller) return { cancelled: false };
      controller.abort();
      recordEvent("execution.cancelled", { operationId });
      return { cancelled: true };
    },
  };
};
