import { validatePlatformDetails } from "../../../internal/platformDetailsValidation.js";
import { normalizeAndroidBackgroundColor } from "../../../internal/androidExport.js";
import {
  createIosExportCancelledError,
  isValidIosBuildNumber,
  isValidIosVersion,
} from "../../../internal/iosExport.js";
import { isValidAppleTeamId } from "../../../internal/appleTeams.js";
import { createMacosNotarizationCancelledError } from "../../../internal/macosNotarization.js";
import {
  mkdir,
  writeFile,
  readFile,
  readDir,
  exists,
  remove,
} from "@tauri-apps/plugin-fs";
import { join, resolveResource } from "@tauri-apps/api/path";
import { Channel, convertFileSrc, invoke } from "@tauri-apps/api/core";
import { fileTypeFromBuffer } from "file-type";
import JSZip from "jszip";
import {
  copyProjectTemplateFiles,
  loadProjectTemplate,
} from "../../clients/web/projectTemplateSource.js";
import {
  PROJECT_DB_NAME,
  createPersistedTauriProjectStore,
  evictPersistedTauriProjectStoreCache,
} from "./collabClientStore.js";
import { createProjectCollabService } from "../shared/collab/createProjectCollabService.js";
import {
  clearProjectionGap,
  saveProjectionGap,
} from "../shared/collab/projectionGapState.js";
import { commandToSyncEvent } from "../shared/collab/mappers.js";
import { publisherUploadError } from "../shared/nativePublisherUploads.js";
import { generateId } from "../../../internal/id.js";
import {
  createCommittedCommandProjectionTracker,
  createProjectionGap,
  REMOTE_COMMAND_COMPATIBILITY,
} from "../shared/collab/compatibility.js";
import { createWebSocketTransport } from "../web/collab/createWebSocketTransport.js";
import {
  applyCommandToRepository,
  assertSupportedProjectState,
  createProjectCreateRepositoryEvent,
} from "../shared/projectRepository.js";
import {
  createMainProjectionState,
  MAIN_PARTITION,
  MAIN_VIEW_NAME,
  MAIN_VIEW_VERSION,
} from "../shared/projectRepositoryViews/shared.js";
import { toBootstrappedDraftEvent } from "../shared/collab/clientStoreHistory.js";
import {
  SQLITE_BUSY_TIMEOUT_MS,
  withSqliteLockRetry,
} from "../../../internal/sqliteLocking.js";
import { assertSafeProjectFileId } from "../../../internal/projectFileIds.js";
import {
  closeManagedSqliteConnection,
  getManagedSqliteConnection,
} from "../../clients/tauri/sqliteConnectionManager.js";
import { isMacosHost } from "../../clients/tauri/platform.js";
import { normalizeExportFileEntries } from "../shared/projectExportService.js";
import { requireNativeApplicationIdentifier } from "../../../internal/nativeApplicationIdentifier.js";
import { normalizeWindowsExecutableMetadata } from "../../../internal/windowsExport.js";
import { normalizeProjectLanguage } from "../../../internal/projectLanguage.js";
import {
  isValidAndroidVersionCode,
  isValidNativeApplicationVersion,
  isValidMacosBuildNumber,
} from "../../../internal/nativeApplicationVersion.js";
import {
  createSquareCroppedImageFile,
  getImageDimensions,
} from "../../clients/web/fileProcessors.js";
import { createProjectFolderNotEmptyError } from "../../../internal/projectInitialization.js";

const PROJECT_INFO_KEY = "projectInfo";
const CREATOR_VERSION_KEY = "creatorVersion";
const WINDOWS_PLAYER_TEMPLATE_RESOURCE =
  "player-templates/windows/RouteVNPlayerTemplate.exe";
const MACOS_PLAYER_TEMPLATE_RESOURCE =
  "player-templates/macos/RouteVNPlayerTemplate.app.zip";
const IOS_PLAYER_TEMPLATE_RESOURCE =
  "player-templates/ios/RouteVNPlayerTemplate.app.zip";
const WINDOWS_APPLICATION_ICON_SIZE = 256;
const WINDOWS_ICON_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
]);
const MACOS_ICON_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
]);
const VIDEO_EXTENSION_BY_MIME_TYPE = {
  "video/mp4": "mp4",
  "video/x-m4v": "m4v",
  "video/webm": "webm",
  "video/ogg": "ogv",
  "video/quicktime": "mov",
  "video/x-msvideo": "avi",
  "video/x-ms-wmv": "wmv",
  "video/mpeg": "mpeg",
  "video/mp2t": "ts",
  "video/3gpp": "3gp",
  "video/3gpp2": "3g2",
  "video/x-matroska": "mkv",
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

const normalizeMacosApplicationMetadata = ({
  title,
  shortVersion,
  bundleVersion,
  applicationIdentifier,
  publisher,
  description,
  copyright,
  category,
  iconFileId,
}) => {
  const normalizedTitle = title?.trim?.();
  if (!normalizedTitle) {
    throw new Error("Project title is required for macOS application export.");
  }
  if (!isValidNativeApplicationVersion(shortVersion)) {
    throw new Error(
      "The macOS short version must contain three numeric components.",
    );
  }
  if (!isValidMacosBuildNumber(bundleVersion)) {
    throw new Error("The macOS bundle version must be a positive integer.");
  }

  const normalizedIconFileId = iconFileId?.trim?.();
  if (!normalizedIconFileId) {
    throw new Error("Project icon is required for macOS application export.");
  }

  return {
    title: normalizedTitle,
    shortVersion,
    bundleVersion,
    applicationIdentifier: requireNativeApplicationIdentifier(
      applicationIdentifier,
    ),
    publisher: publisher?.trim() || null,
    description: description?.trim() || null,
    copyright: copyright?.trim() || null,
    category: category?.trim() || null,
    iconFileId: normalizedIconFileId,
  };
};

const getMediaServerVideoUrl = ({ projectMediaOrigin, filePath, mimeType }) => {
  if (
    typeof projectMediaOrigin !== "string" ||
    projectMediaOrigin.length === 0 ||
    typeof filePath !== "string" ||
    filePath.length === 0
  ) {
    return undefined;
  }

  const normalizedMimeType =
    typeof mimeType === "string" ? mimeType.toLowerCase() : "";
  const extension = VIDEO_EXTENSION_BY_MIME_TYPE[normalizedMimeType];
  if (!extension) {
    return undefined;
  }

  return `${projectMediaOrigin}/file.${extension}?path=${encodeURIComponent(
    filePath,
  )}`;
};

// Bytes as base64, encoded a chunk at a time so a large entry doesn't
// overflow the call stack.
const bytesToBase64 = (bytes) => {
  const chunkSize = 0x8000;
  let binary = "";
  for (let start = 0; start < bytes.length; start += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(start, start + chunkSize));
  }
  return btoa(binary);
};

const parseStoredAppValue = (value) => {
  if (typeof value !== "string" || value.length === 0) {
    return undefined;
  }

  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
};

const createProjectDatabaseOpenError = () => {
  const error = new Error(
    "error returned from database: (code: 14) unable to open database file",
  );
  error.code = "project_database_missing";
  return error;
};

const createLocalSubmitError = (error) => ({
  code: error?.code || "submit_failed",
  message: error?.message || "Failed to persist local draft",
});

const normalizeLocalDraftCreatedAt = (value) => {
  const numericValue = Number(value);
  if (Number.isFinite(numericValue)) {
    return numericValue;
  }
  return Date.now();
};

const toLocalDraftEvent = (command) => {
  const syncEvent = commandToSyncEvent(command);
  return {
    id: command?.id,
    partition: syncEvent?.partition ?? command?.partition,
    projectId: syncEvent?.projectId ?? command?.projectId,
    ...syncEvent,
    createdAt: normalizeLocalDraftCreatedAt(
      syncEvent?.createdAt ?? command?.clientTs ?? command?.meta?.clientTs,
    ),
  };
};

const createLocalOnlyProjectCollabSession = ({
  actor,
  clientStore,
  logger = () => {},
}) => {
  let lastError;
  let status = "idle";

  const submitDrafts = async (commands = []) => {
    const normalizedCommands = Array.isArray(commands)
      ? commands.filter(Boolean)
      : [];
    if (normalizedCommands.length === 0) {
      return {
        valid: true,
        commandIds: [],
      };
    }

    try {
      const draftEvents = normalizedCommands.map(toLocalDraftEvent);
      if (draftEvents.length === 1) {
        await clientStore.insertDraft(draftEvents[0]);
      } else {
        await clientStore.insertDrafts(draftEvents);
      }
      status = "ready";
      lastError = undefined;
      return {
        valid: true,
        commandIds: normalizedCommands.map((command) => command.id),
      };
    } catch (error) {
      const normalizedError = createLocalSubmitError(error);
      lastError = structuredClone(normalizedError);
      logger({
        event: "local_submit_failed",
        error: normalizedError,
      });
      return {
        valid: false,
        error: normalizedError,
      };
    }
  };

  return {
    async start() {
      status = "ready";
      logger({
        event: "local_session_started",
      });
    },

    async stop() {
      status = "stopped";
      logger({
        event: "local_session_stopped",
      });
    },

    async submitCommand(command) {
      const submitResult = await submitDrafts([command]);
      if (submitResult?.valid === false) {
        return submitResult;
      }

      return {
        valid: true,
        commandId: command.id,
      };
    },

    async submitCommands(commands) {
      return submitDrafts(commands);
    },

    async submitEvent(input) {
      await clientStore.insertDraft({
        ...structuredClone(input),
        createdAt: normalizeLocalDraftCreatedAt(
          input?.createdAt ?? input?.clientTs ?? input?.meta?.clientTs,
        ),
      });
      status = "ready";
    },

    async syncNow() {},

    async flushDrafts() {},

    getStatus() {
      return {
        phase: status,
        transportState: "offline",
      };
    },

    getLastError() {
      if (!lastError) {
        return undefined;
      }
      return structuredClone(lastError);
    },

    clearLastError() {
      lastError = undefined;
    },

    getActor() {
      return structuredClone(actor);
    },

    async setOnlineTransport() {
      logger({
        event: "local_transport_attach_ignored",
      });
    },
  };
};

export const createTauriProjectServiceAdapters = ({
  collabLog,
  creatorVersion,
  projectMediaOrigin,
}) => {
  const filesPathByProjectPath = new Map();
  const fileUrlByCacheKey = new Map();

  const readProjectAppValueByReference = async ({ reference, key }) => {
    const projectPath = reference?.projectPath;
    if (!projectPath || !key) {
      return undefined;
    }

    const dbFilePath = await join(projectPath, PROJECT_DB_NAME);
    if (!(await exists(dbFilePath))) {
      throw createProjectDatabaseOpenError();
    }

    const db = getManagedSqliteConnection({
      dbPath: `sqlite:${dbFilePath}`,
      busyTimeoutMs: SQLITE_BUSY_TIMEOUT_MS,
    });
    await db.init();

    try {
      const rows = await withSqliteLockRetry(() =>
        db.select("SELECT value FROM app_state WHERE key = $1", [key]),
      );
      const row = Array.isArray(rows) ? rows[0] : undefined;
      return parseStoredAppValue(row?.value);
    } catch (error) {
      const message = String(error?.message || "").toLowerCase();
      if (
        message.includes("no such table") ||
        message.includes("no such column")
      ) {
        return undefined;
      }
      throw error;
    }
  };

  const writeProjectAppValueByReference = async ({ reference, key, value }) => {
    const projectPath = reference?.projectPath;
    if (!projectPath || !key) {
      throw new Error("Project reference and app-state key are required.");
    }

    const dbFilePath = await join(projectPath, PROJECT_DB_NAME);
    if (!(await exists(dbFilePath))) {
      throw createProjectDatabaseOpenError();
    }

    const db = getManagedSqliteConnection({
      dbPath: `sqlite:${dbFilePath}`,
      busyTimeoutMs: SQLITE_BUSY_TIMEOUT_MS,
    });
    await db.init();
    await withSqliteLockRetry(() =>
      db.execute(
        "INSERT OR REPLACE INTO app_state (key, value) VALUES ($1, $2)",
        [key, JSON.stringify(value)],
      ),
    );
  };

  // App-state reads and writes open the project database without a store, and
  // that connection stays cached for the path until it is closed here.
  const closeProjectDatabaseConnection = async (reference) => {
    const projectPath = reference?.projectPath;
    if (!projectPath) {
      return;
    }

    const dbFilePath = await join(projectPath, PROJECT_DB_NAME);
    try {
      await closeManagedSqliteConnection({ dbPath: `sqlite:${dbFilePath}` });
    } catch {
      // The connection is dropped from the cache before it closes, so the
      // next read of this path opens the file again even if closing failed.
    }
  };

  const getReferenceFilesPath = async (reference) => {
    const projectPath = reference?.projectPath;
    if (!projectPath) {
      throw new Error("projectPath is required");
    }

    if (filesPathByProjectPath.has(projectPath)) {
      return filesPathByProjectPath.get(projectPath);
    }

    const filesPath = await join(projectPath, "files");
    filesPathByProjectPath.set(projectPath, filesPath);
    return filesPath;
  };

  const getFileUrlCacheKey = (reference, fileId) => {
    const projectKey = reference?.cacheKey ?? reference?.projectPath ?? "";
    return `${projectKey}:${fileId ?? ""}`;
  };

  const resolveReferenceFilePath = async (
    reference,
    fileId,
    { label = "Project file id" } = {},
  ) => {
    const safeFileId = assertSafeProjectFileId(fileId, { label });
    const filesPath = await getReferenceFilesPath(reference);

    return {
      fileId: safeFileId,
      filesPath,
      filePath: await join(filesPath, safeFileId),
    };
  };

  const readWindowsExecutableIconPng = async ({
    iconFileId,
    getCurrentReference,
  }) => {
    const { filePath } = await resolveReferenceFilePath(
      getCurrentReference(),
      iconFileId,
      { label: "Project icon file id" },
    );
    const iconBytes = await readFile(filePath);

    if (!iconBytes?.byteLength) {
      throw new Error("Project icon is required for Windows export.");
    }

    const imageType = await fileTypeFromBuffer(iconBytes).catch(
      () => undefined,
    );
    if (!WINDOWS_ICON_MIME_TYPES.has(imageType?.mime)) {
      throw new Error(
        "Project icon must be a PNG, JPEG, or WebP image for Windows export.",
      );
    }

    const iconBlob = new Blob([iconBytes], { type: imageType.mime });
    const dimensions = await getImageDimensions(iconBlob).catch(
      () => undefined,
    );
    if (
      !Number.isFinite(dimensions?.width) ||
      dimensions.width <= 0 ||
      !Number.isFinite(dimensions?.height) ||
      dimensions.height <= 0
    ) {
      throw new Error("Project icon could not be decoded for Windows export.");
    }

    if (
      imageType.mime === "image/png" &&
      dimensions.width === WINDOWS_APPLICATION_ICON_SIZE &&
      dimensions.height === WINDOWS_APPLICATION_ICON_SIZE
    ) {
      return Array.from(iconBytes);
    }

    const sourceSize = Math.min(dimensions.width, dimensions.height);
    const normalizedIcon = await createSquareCroppedImageFile({
      file: iconBlob,
      sourceX: (dimensions.width - sourceSize) / 2,
      sourceY: (dimensions.height - sourceSize) / 2,
      sourceSize,
      outputSize: WINDOWS_APPLICATION_ICON_SIZE,
    });
    return Array.from(new Uint8Array(await normalizedIcon.arrayBuffer()));
  };

  const readMacosApplicationIconBytes = async ({
    iconFileId,
    getCurrentReference,
  }) => {
    const { filePath } = await resolveReferenceFilePath(
      getCurrentReference(),
      iconFileId,
      { label: "Project icon file id" },
    );
    const iconBytes = await readFile(filePath);
    if (!iconBytes?.byteLength) {
      throw new Error("Project icon is required for macOS application export.");
    }

    const imageType = await fileTypeFromBuffer(iconBytes).catch(
      () => undefined,
    );
    if (!MACOS_ICON_MIME_TYPES.has(imageType?.mime)) {
      throw new Error(
        "Project icon must be a PNG, JPEG, or WebP image for macOS application export.",
      );
    }

    const iconBlob = new Blob([iconBytes], { type: imageType.mime });
    const dimensions = await getImageDimensions(iconBlob).catch(
      () => undefined,
    );
    if (
      !Number.isFinite(dimensions?.width) ||
      dimensions.width <= 0 ||
      !Number.isFinite(dimensions?.height) ||
      dimensions.height <= 0
    ) {
      throw new Error(
        "Project icon could not be decoded for macOS application export.",
      );
    }
    if (dimensions.width !== dimensions.height) {
      throw new Error(
        `Project icon must be square for macOS application export. Current size: ${dimensions.width}x${dimensions.height}.`,
      );
    }

    return Array.from(iconBytes);
  };

  const promptDistributionZipPath = async ({
    zipName,
    options = {},
    filePicker,
  }) => {
    return filePicker.saveFilePicker({
      title: options.title || "Save Distribution ZIP",
      defaultPath: `${zipName}.zip`,
      filters: [
        { name: options.fileTypeName ?? "ZIP Archive", extensions: ["zip"] },
      ],
    });
  };

  const promptWindowsExecutablePath = async ({
    exeName,
    options = {},
    filePicker,
  }) => {
    return filePicker.saveFilePicker({
      title: options.title || "Save Windows Executable",
      defaultPath: `${exeName}.exe`,
      filters: [
        {
          name: options.fileTypeName ?? "Windows Executable",
          extensions: ["exe"],
        },
      ],
    });
  };

  const promptWindowsInstallerPath = async ({
    installerName,
    options = {},
    filePicker,
  }) => {
    return filePicker.saveFilePicker({
      title: options.title || "Save Windows Installer",
      defaultPath: `${installerName} Setup.exe`,
      filters: [
        {
          name: options.fileTypeName ?? "Windows Installer",
          extensions: ["exe"],
        },
      ],
    });
  };

  const promptMacosApplicationPath = async ({
    applicationName,
    options = {},
    filePicker,
  }) => {
    return filePicker.saveFilePicker({
      title: options.title || "Save macOS Application",
      defaultPath: `${applicationName}.app.zip`,
      filters: [
        {
          name: options.fileTypeName ?? "macOS Application Archive",
          extensions: ["zip"],
        },
      ],
    });
  };

  const resolveWindowsPlayerTemplatePath = async (options = {}) => {
    if (options.templatePath) {
      return options.templatePath;
    }

    try {
      return await resolveResource(WINDOWS_PLAYER_TEMPLATE_RESOURCE);
    } catch {
      throw new Error(
        "Windows player template is not bundled with this Creator build.",
      );
    }
  };

  const resolveMacosPlayerTemplatePath = async (options = {}) => {
    if (options.templatePath) {
      return options.templatePath;
    }

    try {
      return await resolveResource(MACOS_PLAYER_TEMPLATE_RESOURCE);
    } catch {
      throw new Error(
        "macOS player template is not bundled with this Creator build.",
      );
    }
  };

  const getWindowsExportAvailability = async ({ options = {} } = {}) => {
    let templateAvailable = false;
    try {
      const templatePath = await resolveWindowsPlayerTemplatePath(options);
      templateAvailable = await exists(templatePath);
    } catch {}

    let hostCapabilities = {
      portableExecutable: false,
      installer: false,
      installerHostSupported: false,
      installerToolAvailable: false,
    };
    try {
      hostCapabilities = await invoke("get_windows_export_host_capabilities");
    } catch {}

    return {
      portableExecutable:
        templateAvailable && !!hostCapabilities?.portableExecutable,
      installer: templateAvailable && !!hostCapabilities?.installer,
      templateAvailable,
      installerHostSupported: !!hostCapabilities?.installerHostSupported,
      installerToolAvailable: !!hostCapabilities?.installerToolAvailable,
    };
  };

  const getMacosExportAvailability = async ({ options = {} } = {}) => {
    let templateAvailable = false;
    let templateCheckError;
    try {
      const templatePath = await resolveMacosPlayerTemplatePath(options);
      templateAvailable = await exists(templatePath);
    } catch (error) {
      templateCheckError = String(error?.message ?? error);
    }

    let hostCapabilities;
    let capabilityCheckError;
    try {
      hostCapabilities = await invoke("get_macos_export_host_capabilities");
    } catch (error) {
      capabilityCheckError = String(error?.message ?? error);
    }

    return {
      application: templateAvailable && !!hostCapabilities?.available,
      templateAvailable,
      templateCheckError,
      hostSupported: hostCapabilities
        ? !!hostCapabilities.hostSupported
        : isMacosHost(),
      dittoAvailable: !!hostCapabilities?.dittoAvailable,
      codesignAvailable: !!hostCapabilities?.codesignAvailable,
      sipsAvailable: !!hostCapabilities?.sipsAvailable,
      iconutilAvailable: !!hostCapabilities?.iconutilAvailable,
      lipoAvailable: !!hostCapabilities?.lipoAvailable,
      capabilityCheckError,
    };
  };

  const collectDistributionAssets = async ({
    fileEntries,
    getCurrentReference,
  }) => {
    const reference = getCurrentReference();
    const filesPath = await join(reference.projectPath, "files");
    const normalizedFileEntries = normalizeExportFileEntries(fileEntries);

    const assets = [];
    for (const fileEntry of normalizedFileEntries) {
      const safeFileId = assertSafeProjectFileId(fileEntry.id);
      const filePath = await join(filesPath, safeFileId);
      const fileExists = await exists(filePath);
      if (!fileExists) {
        console.warn(`Skipping missing file during export: ${safeFileId}`);
        continue;
      }
      assets.push({
        id: safeFileId,
        path: filePath,
        mime: fileEntry.mimeType || "application/octet-stream",
      });
    }

    return assets;
  };

  const createDistributionZipStreamedToPath = async ({
    projectData,
    fileEntries,
    outputPath,
    staticFiles,
    options = {},
    getCurrentReference,
  }) => {
    const assets = await collectDistributionAssets({
      fileEntries,
      getCurrentReference,
    });

    const invokePayload = {
      outputPath,
      assets,
      instructionsJson: JSON.stringify(projectData),
      indexHtml: staticFiles.indexHtml || null,
      mainJs: staticFiles.mainJs || null,
      manifestJson: staticFiles.manifestJson || null,
      webIconFileId: staticFiles.webIconFileId || null,
      usePartFile: options.usePartFile ?? true,
    };
    const progressChannel = new Channel();
    if (options.onProgress) {
      progressChannel.onmessage = options.onProgress;
    }
    invokePayload.onProgress = progressChannel;

    await invoke("create_distribution_zip_streamed", invokePayload);

    return outputPath;
  };

  // A build for RouteVN Publisher, written to the app's temporary folder:
  // the Web export's package.bin (`kind: "package"`) or its whole ZIP
  // (`kind: "zip"`). Resolves to `{ path, sizeBytes, sha256 }`.
  const createPublisherBuild = async ({
    kind,
    projectData,
    fileEntries,
    staticFiles,
    options = {},
    getCurrentReference,
  }) => {
    const assets = await collectDistributionAssets({
      fileEntries,
      getCurrentReference,
    });
    const progressChannel = new Channel();
    if (options.onProgress) {
      progressChannel.onmessage = options.onProgress;
    }
    return invoke("create_publisher_build", {
      kind,
      assets,
      instructionsJson: JSON.stringify(projectData),
      indexHtml: staticFiles?.indexHtml ?? null,
      mainJs: staticFiles?.mainJs ?? null,
      manifestJson: staticFiles?.manifestJson ?? null,
      webIconFileId: staticFiles?.webIconFileId ?? null,
      onProgress: progressChannel,
    }).catch((rejection) => {
      throw publisherUploadError(rejection);
    });
  };

  // A ZIP entry as the desktop app writes it: a project file by its path on
  // disk, bytes made in memory as base64, or a folder.
  const toNativeZipEntry = async (entry, reference) => {
    if (entry.fileId !== undefined) {
      const { filePath } = await resolveReferenceFilePath(
        reference,
        entry.fileId,
      );
      return { kind: "file", name: entry.name, path: filePath };
    }
    if (entry.bytes !== undefined) {
      return {
        kind: "bytes",
        name: entry.name,
        base64: bytesToBase64(entry.bytes),
      };
    }
    return { kind: "folder", name: entry.name };
  };

  // Writes a ZIP Creator lists, such as an asset pack's, as a build in the
  // app's temporary folder, each project file copied from disk. Progress is
  // `{ current, total }` in bytes written. Resolves to
  // `{ path, sizeBytes, sha256 }`.
  const createPublisherZipBuild = async ({
    entries,
    onProgress,
    getCurrentReference,
  }) => {
    const reference = getCurrentReference();
    const nativeEntries = [];
    for (const entry of entries) {
      nativeEntries.push(await toNativeZipEntry(entry, reference));
    }
    const progressChannel = new Channel();
    if (onProgress) {
      progressChannel.onmessage = onProgress;
    }
    return invoke("create_publisher_zip_build", {
      entries: nativeEntries,
      onProgress: progressChannel,
    }).catch((rejection) => {
      throw publisherUploadError(rejection);
    });
  };

  // The size and SHA-256 of each project file in `fileIds`, read from disk.
  // Progress is `{ current, total }` in bytes read. Resolves to
  // `[{ sizeBytes, sha256 }]`.
  const digestProjectFiles = async ({
    fileIds,
    onProgress,
    getCurrentReference,
  }) => {
    const reference = getCurrentReference();
    const paths = [];
    for (const fileId of fileIds) {
      const { filePath } = await resolveReferenceFilePath(reference, fileId);
      paths.push(filePath);
    }
    const progressChannel = new Channel();
    if (onProgress) {
      progressChannel.onmessage = onProgress;
    }
    return invoke("digest_publisher_build_files", {
      paths,
      onProgress: progressChannel,
    }).catch((rejection) => {
      throw publisherUploadError(rejection);
    });
  };

  // The running upload's ID, which Cancel names, so a Cancel that reaches
  // the app before the upload has started still stops it.
  let runningUploadId;

  // POSTs a build to a prepared upload's signed form, from disk. Progress
  // is `{ current, total }` in bytes of the build sent.
  const uploadPublisherBuild = async ({ path, upload, onProgress }) => {
    const progressChannel = new Channel();
    if (onProgress) {
      progressChannel.onmessage = onProgress;
    }
    const uploadId = generateId();
    runningUploadId = uploadId;
    try {
      await invoke("upload_publisher_build", {
        uploadId,
        path,
        url: upload.url,
        fields: Object.entries(upload.fields),
        onProgress: progressChannel,
      });
    } catch (rejection) {
      throw publisherUploadError(rejection);
    } finally {
      if (runningUploadId === uploadId) {
        runningUploadId = undefined;
      }
    }
  };

  const cancelPublisherUpload = async () => {
    if (runningUploadId === undefined) return;
    await invoke("cancel_publisher_upload", { uploadId: runningUploadId });
  };

  const discardPublisherBuild = async ({ path }) => {
    await invoke("discard_publisher_build", { path });
  };

  const createWindowsPortableExecutableToPath = async ({
    projectData,
    fileEntries,
    outputPath,
    title,
    version,
    applicationIdentifier,
    publisher,
    description,
    copyright,
    iconFileId,
    options = {},
    getCurrentReference,
  }) => {
    const metadata = normalizeWindowsExecutableMetadata({
      title,
      version,
      applicationIdentifier,
      publisher,
      description,
      copyright,
      iconFileId,
    });
    // The exporter renders the icon from the project file.
    const { filePath: iconPath } = await resolveReferenceFilePath(
      getCurrentReference(),
      metadata.iconFileId,
      { label: "Project icon file id" },
    );
    const assets = await collectDistributionAssets({
      fileEntries,
      getCurrentReference,
    });
    const templatePath = await resolveWindowsPlayerTemplatePath(options);
    const progressChannel = new Channel();
    if (options.onProgress) {
      progressChannel.onmessage = options.onProgress;
    }
    const result = await invoke("export_windows_portable_executable", {
      templatePath,
      outputPath,
      assets,
      instructionsJson: JSON.stringify(projectData),
      title: metadata.title,
      version: metadata.version,
      applicationIdentifier: metadata.applicationIdentifier,
      publisher: metadata.publisher,
      description: metadata.description,
      copyright: metadata.copyright,
      iconPath,
      onProgress: progressChannel,
    });

    return result;
  };

  const createWindowsInstallerToPath = async ({
    projectData,
    fileEntries,
    outputPath,
    title,
    version,
    applicationIdentifier,
    publisher,
    description,
    copyright,
    iconFileId,
    options = {},
    getCurrentReference,
  }) => {
    const metadata = normalizeWindowsExecutableMetadata({
      title,
      version,
      applicationIdentifier,
      publisher,
      description,
      copyright,
      iconFileId,
    });
    const iconPng = await readWindowsExecutableIconPng({
      iconFileId: metadata.iconFileId,
      getCurrentReference,
    });
    const assets = await collectDistributionAssets({
      fileEntries,
      getCurrentReference,
    });
    const templatePath = await resolveWindowsPlayerTemplatePath(options);

    return invoke("export_windows_installer_from_project", {
      templatePath,
      outputPath,
      assets,
      instructionsJson: JSON.stringify(projectData),
      title: metadata.title,
      version: metadata.version,
      applicationIdentifier: metadata.applicationIdentifier,
      publisher: metadata.publisher,
      description: metadata.description,
      copyright: metadata.copyright,
      iconPng,
      makensisPath: options.makensisPath || null,
    });
  };

  const createMacosApplicationToPath = async ({
    projectData,
    fileEntries,
    outputPath,
    title,
    shortVersion,
    bundleVersion,
    applicationIdentifier,
    publisher,
    description,
    copyright,
    category,
    iconFileId,
    options = {},
    getCurrentReference,
  }) => {
    const metadata = normalizeMacosApplicationMetadata({
      title,
      shortVersion,
      bundleVersion,
      applicationIdentifier,
      publisher,
      description,
      copyright,
      category,
      iconFileId,
    });
    const iconPng = await readMacosApplicationIconBytes({
      iconFileId: metadata.iconFileId,
      getCurrentReference,
    });
    const assets = await collectDistributionAssets({
      fileEntries,
      getCurrentReference,
    });
    const templatePath = await resolveMacosPlayerTemplatePath(options);
    const progressChannel = new Channel();
    if (options.onProgress) {
      progressChannel.onmessage = options.onProgress;
    }
    const result = await invoke("export_macos_application", {
      templatePath,
      outputPath,
      assets,
      instructionsJson: JSON.stringify(projectData),
      title: metadata.title,
      shortVersion: metadata.shortVersion,
      bundleVersion: metadata.bundleVersion,
      applicationIdentifier: metadata.applicationIdentifier,
      publisher: metadata.publisher,
      description: metadata.description,
      copyright: metadata.copyright,
      category: metadata.category,
      iconPng,
      onProgress: progressChannel,
    });
    return result;
  };

  // The Xcode status and the Apple teams that can notarize.
  const getMacosNotarizationRequirements = async () =>
    invoke("get_macos_notarization_requirements");

  // The exporter clears its cancel request when it starts, so a request made
  // while this adapter still collects the export's files is kept here.
  let macosNotarizationCancelRequested = false;

  const cancelMacosNotarization = async () => {
    macosNotarizationCancelRequested = true;
    await invoke("cancel_macos_notarization");
  };

  // Builds the game, has Xcode sign it and send it to Apple, and saves it
  // once Apple approves it. Resolves with `status` `completed`, or `pending`
  // when it stopped waiting for Apple.
  const exportNotarizedMacosApplication = async ({
    projectData,
    fileEntries,
    outputPath,
    projectId,
    versionId,
    title,
    shortVersion,
    bundleVersion,
    applicationIdentifier,
    iconFileId,
    teamId,
    options = {},
    getCurrentReference,
  }) => {
    const metadata = normalizeMacosApplicationMetadata({
      title,
      shortVersion,
      bundleVersion,
      applicationIdentifier,
      iconFileId,
    });
    if (!isValidAppleTeamId(teamId)) {
      throw new Error("Invalid Apple team ID.");
    }
    macosNotarizationCancelRequested = false;
    const iconPng = await readMacosApplicationIconBytes({
      iconFileId: metadata.iconFileId,
      getCurrentReference,
    });
    const assets = await collectDistributionAssets({
      fileEntries,
      getCurrentReference,
    });
    const onProgress = new Channel();
    if (options.onProgress) onProgress.onmessage = options.onProgress;
    const request = {
      templatePath: await resolveMacosPlayerTemplatePath(options),
      outputPath,
      assets,
      instructionsJson: JSON.stringify(projectData),
      iconPng,
      projectId,
      versionId,
      title: metadata.title,
      shortVersion: metadata.shortVersion,
      bundleVersion: metadata.bundleVersion,
      applicationIdentifier: metadata.applicationIdentifier,
      teamId,
    };
    if (macosNotarizationCancelRequested) {
      throw createMacosNotarizationCancelledError();
    }
    return invoke("export_notarized_macos_application", {
      request,
      onProgress,
    });
  };

  // The games Apple has that are not saved yet, of every project.
  const listMacosNotarizations = async () => invoke("list_macos_notarizations");

  // Waits for a game sent to Apple earlier, then saves it. Resolves like
  // exportNotarizedMacosApplication.
  const finishMacosNotarization = async ({ id, outputPath, options = {} }) => {
    const onProgress = new Channel();
    if (options.onProgress) onProgress.onmessage = options.onProgress;
    return invoke("finish_macos_notarization", { id, outputPath, onProgress });
  };

  const ANDROID_PLAYER_TEMPLATES = {
    apk: {
      templatePath: "player-templates/android/RouteVNPlayerTemplate.apk",
      descriptorPath: "player-templates/android/RouteVNPlayerTemplate.json",
    },
    aab: {
      templatePath: "player-templates/android/RouteVNPlayerTemplate.aab",
      descriptorPath: "player-templates/android/RouteVNPlayerTemplate.aab.json",
    },
  };

  const resolveAndroidPlayerTemplatePaths = async (
    options = {},
    format = "apk",
  ) => ({
    templatePath:
      options.templatePath ??
      (await resolveResource(ANDROID_PLAYER_TEMPLATES[format].templatePath)),
    descriptorPath:
      options.descriptorPath ??
      (await resolveResource(ANDROID_PLAYER_TEMPLATES[format].descriptorPath)),
  });

  const getAndroidTemplateCapabilities = async (options, format, command) => {
    const paths = await resolveAndroidPlayerTemplatePaths(options, format);
    const [templateExists, descriptorExists] = await Promise.all([
      exists(paths.templatePath),
      exists(paths.descriptorPath),
    ]);
    if (!templateExists || !descriptorExists) return { available: false };
    return invoke(command, paths);
  };

  // `bundleAvailable` tells whether the App Bundle template is installed
  // too. A failed bundle check leaves APK export available.
  const getAndroidExportAvailability = async ({ options = {} } = {}) => {
    let capabilities;
    try {
      capabilities = await getAndroidTemplateCapabilities(
        options,
        "apk",
        "get_android_export_host_capabilities",
      );
    } catch (error) {
      return { available: false, reason: String(error?.message ?? error) };
    }
    if (!capabilities.available) return capabilities;
    const bundle = await getAndroidTemplateCapabilities(
      {},
      "aab",
      "get_android_bundle_export_capabilities",
    ).catch(() => ({ available: false }));
    return { ...capabilities, bundleAvailable: bundle.available };
  };

  const promptAndroidApkPath = async ({
    defaultFileName,
    options = {},
    filePicker,
  }) =>
    filePicker.saveFilePicker({
      title: options.title ?? "Save Android APK",
      defaultPath: defaultFileName,
      filters: [
        { name: options.fileTypeName ?? "Android APK", extensions: ["apk"] },
      ],
    });

  const promptAndroidBundlePath = async ({
    defaultFileName,
    options = {},
    filePicker,
  }) =>
    filePicker.saveFilePicker({
      title: options.title ?? "Save Android App Bundle",
      defaultPath: defaultFileName,
      filters: [
        {
          name: options.fileTypeName ?? "Android App Bundle",
          extensions: ["aab"],
        },
      ],
    });

  // The exporter request both formats share.
  const createAndroidExportRequest = async ({
    format,
    projectData,
    fileEntries,
    outputPath,
    applicationId,
    applicationName,
    versionName,
    versionCode,
    orientation,
    iconFileId,
    adaptiveIconFileId,
    splashIconFileId,
    iconBackgroundColor,
    splashBackgroundColor,
    options = {},
    getCurrentReference,
  }) => {
    const validation = validatePlatformDetails({
      platform: "android",
      applicationInfo: {
        applicationName,
        applicationIdentifier: applicationId,
        iconFileId,
        iconBackgroundColor,
        splashBackgroundColor,
      },
    });
    if (!validation.valid)
      throw new Error(`Invalid Android platform details: ${validation.code}`);
    if (
      !isValidNativeApplicationVersion(versionName) ||
      !Number.isInteger(versionCode) ||
      !isValidAndroidVersionCode(String(versionCode))
    ) {
      throw new Error("Invalid Android version name or version code.");
    }
    if (orientation !== "portrait" && orientation !== "landscape") {
      throw new Error("Invalid Android export orientation.");
    }
    const paths = await resolveAndroidPlayerTemplatePaths(options, format);
    const { filePath: iconPath } = await resolveReferenceFilePath(
      getCurrentReference(),
      iconFileId,
      { label: "Project icon file id" },
    );
    const assets = await collectDistributionAssets({
      fileEntries,
      getCurrentReference,
    });
    const request = {
      templatePath: paths.templatePath,
      descriptorPath: paths.descriptorPath,
      outputPath,
      assets,
      instructionsJson: JSON.stringify(projectData),
      applicationId,
      applicationName: applicationName.trim(),
      versionName,
      versionCode,
      orientation,
      iconPath,
      iconBackgroundColor: normalizeAndroidBackgroundColor(iconBackgroundColor),
      splashBackgroundColor: normalizeAndroidBackgroundColor(
        splashBackgroundColor,
      ),
    };
    if (adaptiveIconFileId != null) {
      const { filePath } = await resolveReferenceFilePath(
        getCurrentReference(),
        adaptiveIconFileId,
        { label: "Android adaptive icon file id" },
      );
      request.adaptiveIconPath = filePath;
    }
    if (splashIconFileId != null) {
      const { filePath } = await resolveReferenceFilePath(
        getCurrentReference(),
        splashIconFileId,
        { label: "Android splash icon file id" },
      );
      request.splashIconPath = filePath;
    }
    return request;
  };

  const createProgressChannel = (options = {}) => {
    const onProgress = new Channel();
    if (options.onProgress) onProgress.onmessage = options.onProgress;
    return onProgress;
  };

  const createAndroidApkToPath = async (payload) => {
    const request = await createAndroidExportRequest({
      ...payload,
      format: "apk",
    });
    return invoke("export_android_apk", {
      request,
      signingKey: payload.signingKey,
      onProgress: createProgressChannel(payload.options),
    });
  };

  // An App Bundle is always signed: Google Play registers its key as the
  // upload key.
  const createAndroidBundleToPath = async (payload) => {
    if (!payload.signingKey) {
      throw new Error("An Android App Bundle needs a signing key.");
    }
    const request = await createAndroidExportRequest({
      ...payload,
      format: "aab",
    });
    return invoke("export_android_app_bundle", {
      request,
      signingKey: payload.signingKey,
      onProgress: createProgressChannel(payload.options),
    });
  };

  const resolveIosPlayerTemplatePath = async (options = {}) =>
    options.templatePath ?? resolveResource(IOS_PLAYER_TEMPLATE_RESOURCE);

  // iOS export runs only on a Mac; whether Xcode is ready is checked when an
  // export starts (getIosExportRequirements).
  const getIosExportAvailability = async ({ options = {} } = {}) => {
    const hostSupported = isMacosHost();
    let templateAvailable = false;
    if (hostSupported) {
      try {
        templateAvailable = await exists(
          await resolveIosPlayerTemplatePath(options),
        );
      } catch {}
    }
    return {
      available: hostSupported && templateAvailable,
      hostSupported,
      templateAvailable,
    };
  };

  // The Xcode status and the Apple teams signed in to Xcode.
  const getIosExportRequirements = async () =>
    invoke("get_ios_export_requirements");

  const listIosDevices = async () => invoke("list_ios_devices");

  const promptIosApplicationPath = async ({
    defaultFileName,
    options = {},
    filePicker,
  }) =>
    filePicker.saveFilePicker({
      title: options.title ?? "Save iOS App",
      defaultPath: defaultFileName,
      filters: [
        { name: options.fileTypeName ?? "iOS App", extensions: ["ipa"] },
      ],
    });

  // The exporter clears its cancel request when it starts, so a request made
  // while this adapter still collects the export's files is kept here.
  let iosExportCancelRequested = false;

  const cancelIosExport = async () => {
    iosExportCancelRequested = true;
    await invoke("cancel_ios_export");
  };

  // Saves the IPA to `outputPath`, or, for a development build with
  // `installDeviceId`, installs it on that device without saving it.
  const exportIosApplication = async ({
    projectData,
    fileEntries,
    outputPath,
    installDeviceId,
    applicationName,
    bundleIdentifier,
    version,
    buildNumber,
    orientation,
    iconFileId,
    teamId,
    distribution,
    upload,
    options = {},
    getCurrentReference,
  }) => {
    const validation = validatePlatformDetails({
      platform: "ios",
      applicationInfo: {
        applicationName,
        applicationIdentifier: bundleIdentifier,
        iconFileId,
      },
    });
    if (!validation.valid) {
      throw new Error(`Invalid iOS platform details: ${validation.code}`);
    }
    if (!isValidIosVersion(version) || !isValidIosBuildNumber(buildNumber)) {
      throw new Error("Invalid iOS version or build number.");
    }
    if (!isValidAppleTeamId(teamId)) {
      throw new Error("Invalid Apple team ID.");
    }
    iosExportCancelRequested = false;
    const { filePath: iconPath } = await resolveReferenceFilePath(
      getCurrentReference(),
      iconFileId,
      { label: "Project icon file id" },
    );
    const assets = await collectDistributionAssets({
      fileEntries,
      getCurrentReference,
    });
    const onProgress = new Channel();
    if (options.onProgress) onProgress.onmessage = options.onProgress;
    const request = {
      templatePath: await resolveIosPlayerTemplatePath(options),
      outputPath,
      installDeviceId,
      assets,
      instructionsJson: JSON.stringify(projectData),
      applicationName: applicationName.trim(),
      bundleIdentifier,
      version,
      buildNumber,
      orientation,
      iconPath,
      teamId,
      distribution,
      upload: !!upload,
    };
    if (iosExportCancelRequested) throw createIosExportCancelledError();
    return invoke("export_ios_application", { request, onProgress });
  };

  const createAndroidSigningKey = async ({ applicationName, applicationId }) =>
    invoke("create_android_signing_key", { applicationName, applicationId });

  const promptAndroidKeystore = async ({ options = {}, filePicker }) => {
    const path = await filePicker.openFilePicker({
      title: options.title,
      multiple: false,
      filters: [
        {
          name: options.fileTypeName ?? "Keystore",
          extensions: ["p12", "pfx", "keystore", "jks"],
        },
      ],
    });
    if (!path) return undefined;
    return { name: path.split(/[\\/]/).pop(), path };
  };

  const readAndroidKeystore = async ({ keystore, password, alias }) =>
    invoke("read_android_keystore", { path: keystore.path, password, alias });

  const promptAndroidKeyCopyPath = async ({
    defaultFileName,
    options = {},
    filePicker,
  }) =>
    (await filePicker.saveFilePicker({
      title: options.title,
      defaultPath: defaultFileName,
      filters: [
        { name: options.fileTypeName ?? "PKCS #12", extensions: ["p12"] },
      ],
    })) ?? undefined;

  const writeAndroidKeystore = async ({ path, password, alias, key }) =>
    invoke("write_android_keystore", { path, password, alias, key });

  const storageAdapter = {
    resolveProjectReferenceByProjectId: async ({ db, projectId }) => {
      const projects = (await db.get("projectEntries")) || [];
      const project = projects.find((entry) => entry.id === projectId);
      if (!project) {
        throw new Error("project not found");
      }

      return {
        projectPath: project.projectPath,
        cacheKey: project.projectPath,
        repositoryProjectId: projectId,
      };
    },

    resolveProjectReferenceByPath: async ({ projectPath }) => ({
      projectPath,
      cacheKey: projectPath,
      repositoryProjectId: projectPath,
    }),

    readCreatorVersionByReference: async ({ reference }) => {
      const creatorVersion = await readProjectAppValueByReference({
        reference,
        key: CREATOR_VERSION_KEY,
      });
      return Number.isFinite(creatorVersion) ? creatorVersion : 0;
    },

    readProjectInfoByReference: async ({ reference }) => {
      return normalizeProjectInfo(
        await readProjectAppValueByReference({
          reference,
          key: PROJECT_INFO_KEY,
        }),
      );
    },

    writeProjectInfoByReference: async ({ reference, projectInfo }) => {
      await writeProjectAppValueByReference({
        reference,
        key: PROJECT_INFO_KEY,
        value: normalizeProjectInfo(projectInfo),
      });
    },

    createStore: async ({ reference }) => {
      return createPersistedTauriProjectStore({
        projectPath: reference.projectPath,
        projectId: reference.repositoryProjectId,
      });
    },

    evictStoreByReference: async ({ reference }) => {
      await evictPersistedTauriProjectStoreCache({
        projectPath: reference?.projectPath,
      });
      await closeProjectDatabaseConnection(reference);
    },

    initializeProject: async ({
      projectId,
      projectPath,
      template,
      projectInfo,
      projectResolution,
    }) => {
      if (!projectId) {
        throw new Error(
          "projectId is required for Tauri project initialization",
        );
      }

      if (!template) {
        throw new Error("Template is required for project initialization");
      }

      const projectEntries = await readDir(projectPath);
      if (projectEntries.length > 0) {
        throw createProjectFolderNotEmptyError();
      }

      const filesPath = await join(projectPath, "files");
      await mkdir(filesPath, { recursive: true });

      const { templateData, files } = await loadProjectTemplate({
        template,
        language: projectInfo?.language,
        projectResolution,
      });
      await copyProjectTemplateFiles({
        files,
        saveFile: async ({ fileId, bytes }) =>
          writeFile(await join(filesPath, fileId), bytes),
      });

      assertSupportedProjectState(templateData);

      const store = await createPersistedTauriProjectStore({
        projectPath,
        projectId,
      });
      const initialClientTs = Date.now();
      const initialEvent = createProjectCreateRepositoryEvent({
        projectId,
        state: templateData,
        clientTs: initialClientTs,
      });

      await store.insertDraft(toBootstrappedDraftEvent(initialEvent, 0));
      await store.saveMaterializedViewCheckpoint({
        viewName: MAIN_VIEW_NAME,
        partition: MAIN_PARTITION,
        viewVersion: MAIN_VIEW_VERSION,
        lastCommittedId: 1,
        value: createMainProjectionState(templateData),
        updatedAt: Date.now(),
      });

      await store.app.set(CREATOR_VERSION_KEY, creatorVersion);
      await store.app.set(PROJECT_INFO_KEY, normalizeProjectInfo(projectInfo));
    },
  };

  const fileAdapter = {
    continueOnUploadError: false,

    storeFile: async ({
      file,
      bytes,
      projectId: _projectId,
      projectPath,
      idGenerator,
      getCurrentReference,
    }) => {
      const reference = projectPath
        ? {
            projectPath,
            cacheKey: projectPath,
            repositoryProjectId: projectPath,
          }
        : getCurrentReference();
      const fileId = idGenerator();
      const arrayBuffer = bytes ?? (await file.arrayBuffer());
      const uint8Array = new Uint8Array(arrayBuffer);

      const filesPath = await getReferenceFilesPath(reference);
      await mkdir(filesPath, { recursive: true });
      const filePath = await join(filesPath, fileId);

      await writeFile(filePath, uint8Array);

      const fileUrl = convertFileSrc(filePath);
      fileUrlByCacheKey.set(getFileUrlCacheKey(reference, fileId), fileUrl);

      return {
        fileId,
        downloadUrl: fileUrl,
      };
    },

    deleteStoredFiles: async ({
      fileIds,
      projectReference,
      getCurrentReference,
    }) => {
      const reference = projectReference ?? getCurrentReference();
      const filesPath = await getReferenceFilesPath(reference);
      for (const fileId of fileIds) {
        const safeFileId = assertSafeProjectFileId(fileId);
        const filePath = await join(filesPath, safeFileId);
        if (await exists(filePath)) {
          await remove(filePath);
        }
        fileUrlByCacheKey.delete(getFileUrlCacheKey(reference, safeFileId));
      }
    },

    requiresFileMetadata: true,

    getFileContent: async ({ fileId, fileMetadata, getCurrentReference }) => {
      const reference = getCurrentReference();
      const safeFileId = assertSafeProjectFileId(fileId);
      const { filePath } = await resolveReferenceFilePath(
        reference,
        safeFileId,
      );
      if (!(await exists(filePath))) {
        throw new Error(`File not found: ${safeFileId}`);
      }
      const mediaUrl = getMediaServerVideoUrl({
        projectMediaOrigin,
        filePath,
        mimeType: fileMetadata?.mimeType,
      });
      if (mediaUrl) {
        return {
          url: mediaUrl,
          type: fileMetadata.mimeType,
        };
      }

      const cacheKey = getFileUrlCacheKey(reference, safeFileId);
      const cachedUrl = fileUrlByCacheKey.get(cacheKey);
      if (cachedUrl) {
        return { url: cachedUrl };
      }

      const url = convertFileSrc(filePath);
      fileUrlByCacheKey.set(cacheKey, url);
      return { url };
    },

    getFileByProjectId: async () => {
      throw new Error(
        "Reading project files by project id is not supported on this platform.",
      );
    },

    downloadBundle: async ({ bundle, filename, options, filePicker }) => {
      try {
        const selectedPath = await filePicker.saveFilePicker({
          title: options.title || "Save Bundle File",
          defaultPath: filename,
          filters: [{ name: "Visual Novel Bundle", extensions: ["bin"] }],
        });

        if (!selectedPath) {
          return null;
        }

        await writeFile(selectedPath, bundle);
        return selectedPath;
      } catch (error) {
        console.error("Error saving bundle with dialog:", error);
        throw error;
      }
    },

    createDistributionZip: async ({
      bundle,
      zipName,
      options,
      filePicker,
      staticFiles,
    }) => {
      try {
        const zip = new JSZip();
        zip.file("package.bin", bundle);
        if (staticFiles.indexHtml)
          zip.file("index.html", staticFiles.indexHtml);
        if (staticFiles.mainJs) zip.file("main.js", staticFiles.mainJs);
        if (staticFiles.manifestJson)
          zip.file("manifest.webmanifest", staticFiles.manifestJson);

        const zipBlob = await zip.generateAsync({
          type: "uint8array",
          compression: "DEFLATE",
          compressionOptions: {
            level: 6,
          },
        });
        const selectedPath = await filePicker.saveFilePicker({
          title: options.title || "Save Distribution ZIP",
          defaultPath: `${zipName}.zip`,
          filters: [{ name: "ZIP Archive", extensions: ["zip"] }],
        });

        if (!selectedPath) {
          return null;
        }

        await writeFile(selectedPath, zipBlob);
        return selectedPath;
      } catch (error) {
        console.error("Error saving distribution ZIP with dialog:", error);
        throw error;
      }
    },

    createDistributionZipStreamed: async ({
      projectData,
      fileEntries,
      zipName,
      options,
      filePicker,
      staticFiles,
      getCurrentReference,
    }) => {
      try {
        const selectedPath = await promptDistributionZipPath({
          zipName,
          options,
          filePicker,
        });

        if (!selectedPath) {
          return null;
        }

        return createDistributionZipStreamedToPath({
          projectData,
          fileEntries,
          outputPath: selectedPath,
          staticFiles,
          options,
          getCurrentReference,
        });
      } catch (error) {
        console.error(
          "Error saving streamed distribution ZIP with dialog:",
          error,
        );
        throw error;
      }
    },

    promptDistributionZipPath,
    createDistributionZipStreamedToPath,
    createPublisherBuild,
    createPublisherZipBuild,
    digestProjectFiles,
    uploadPublisherBuild,
    cancelPublisherUpload,
    discardPublisherBuild,
    promptWindowsExecutablePath,
    promptWindowsInstallerPath,
    getAndroidExportAvailability,
    promptAndroidApkPath,
    createAndroidApkToPath,
    promptAndroidBundlePath,
    createAndroidBundleToPath,
    createAndroidSigningKey,
    promptAndroidKeystore,
    readAndroidKeystore,
    promptAndroidKeyCopyPath,
    writeAndroidKeystore,
    promptMacosApplicationPath,
    getWindowsExportAvailability,
    getMacosExportAvailability,
    createWindowsPortableExecutableToPath,
    createWindowsInstallerToPath,
    createMacosApplicationToPath,
    getMacosNotarizationRequirements,
    exportNotarizedMacosApplication,
    cancelMacosNotarization,
    listMacosNotarizations,
    finishMacosNotarization,
    getIosExportAvailability,
    getIosExportRequirements,
    listIosDevices,
    promptIosApplicationPath,
    exportIosApplication,
    cancelIosExport,
  };

  const collabAdapter = {
    beforeCreateRepository: async () => {},

    afterCreateRepository: async () => {},

    createTransport: ({ endpointUrl }) =>
      createWebSocketTransport({
        url: endpointUrl,
        label: "routevn.collab.tauri.transport",
      }),

    onEnsureLocalSession: () => {},

    onSessionCleared: () => {},

    onSessionTransportUpdated: () => {},

    createSessionForProject: async ({
      projectId,
      token,
      userId,
      clientId,
      endpointUrl,
      mode,
      getRepositoryByProject,
      getStoreByProject,
    }) => {
      collabLog("info", "create session requested", {
        projectId,
        endpointUrl: endpointUrl || null,
        mode,
        hasToken: Boolean(token),
        userId,
        clientId,
      });

      const repository = await getRepositoryByProject(projectId);
      const state = repository.getState();
      assertSupportedProjectState(state);

      const resolvedProjectId = projectId;
      const repositoryStore = await getStoreByProject(projectId);
      if (mode === "local" && !endpointUrl) {
        const localSession = createLocalOnlyProjectCollabSession({
          actor: {
            userId,
            clientId,
          },
          clientStore: repositoryStore,
          logger: (entry) => {
            collabLog("debug", "local-session", entry);
          },
        });
        await localSession.start();
        collabLog("info", "local-only session started", {
          projectId: resolvedProjectId,
          mode,
        });
        return localSession;
      }

      const projectionTracker = createCommittedCommandProjectionTracker();
      const collabSession = createProjectCollabService({
        projectId: resolvedProjectId,
        token,
        actor: {
          userId,
          clientId,
        },
        clientStore: repositoryStore,
        logger: (entry) => {
          collabLog("debug", "sync-client", entry);
        },
        onCommittedCommand: async ({
          command,
          committedEvent,
          sourceType,
          isFromCurrentActor,
        }) => {
          const { projectionStatus, projectionGap } =
            projectionTracker.resolveCommittedCommand({
              command,
              committedEvent,
              sourceType,
              isFromCurrentActor,
            });

          if (projectionGap) {
            await saveProjectionGap(repositoryStore, projectionGap);
          }
          if (isFromCurrentActor) return;
          if (projectionStatus !== "applied") return;
          try {
            await applyCommandToRepository({
              repository,
              command,
              projectId: resolvedProjectId,
            });
          } catch (error) {
            await saveProjectionGap(
              repositoryStore,
              createProjectionGap({
                command,
                committedEvent,
                compatibility: {
                  status: REMOTE_COMMAND_COMPATIBILITY.INVALID,
                  reason: "creator_model_projection_failed",
                  message: error?.message || "projection failed",
                },
                sourceType,
              }),
            );
            collabLog("warn", "remote command projection failed", {
              projectId: resolvedProjectId,
              sourceType,
              commandType: command?.type || null,
              commandId: command?.id || null,
              committedId: Number.isFinite(Number(committedEvent?.committedId))
                ? Number(committedEvent.committedId)
                : null,
              error: error?.message || "unknown",
            });
            return;
          }
          await clearProjectionGap(repositoryStore);
        },
      });

      await collabSession.start();
      collabLog("info", "session started", {
        projectId: resolvedProjectId,
        mode,
        online: Boolean(endpointUrl),
      });
      if (endpointUrl) {
        collabLog("info", "attaching websocket transport", {
          endpointUrl,
        });
        const transport = createWebSocketTransport({
          url: endpointUrl,
          label: "routevn.collab.tauri.transport",
        });
        await collabSession.setOnlineTransport(transport);
        collabLog("info", "websocket transport attached", {
          endpointUrl,
        });
      }

      return collabSession;
    },
  };

  return {
    storageAdapter,
    fileAdapter,
    collabAdapter,
  };
};
