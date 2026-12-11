import { generateId } from "../../../internal/id.js";
import { normalizeExportFileEntries } from "./projectExportService.js";

// A failed native build or upload rejects with `<code>: <detail>`; the code
// (`buildFailed`, `tooLarge`, `uploadFailed`, `cancelled`) goes on the error.
export const publisherUploadError = (rejection) => {
  const text = String(rejection?.message ?? rejection);
  const separator = text.indexOf(": ");
  const error = new Error(separator === -1 ? text : text.slice(separator + 2));
  error.name = "PublisherUploadError";
  error.code = separator === -1 ? undefined : text.slice(0, separator);
  return error;
};

const STATIC_FILE_KEYS = ["indexHtml", "mainJs", "manifestJson"];

// Building and uploading a build for RouteVN Publisher on the Android and iOS
// apps. Native code writes the build to the app's own folder, copying each
// project file from disk, reads its size and SHA-256, and POSTs it from disk,
// so a build of up to 2 GB never passes through the webview. Only file IDs,
// paths and the small bytes Creator makes cross the bridge.
//
// Each call carries an `exportId`, which tags its progress events. An
// upload's `exportId` is also what Cancel names, so a Cancel that reaches
// native code before the upload has started still stops it.
export const createNativePublisherUploads = ({
  callBridge,
  progressClient,
  resolveProjectId,
  assertSafeFileId,
  encodeBase64,
}) => {
  let runningUploadId;

  const callWithProgress = async (method, payload, onProgress) => {
    const unsubscribe = progressClient.subscribe({
      exportId: payload.exportId,
      onProgress,
    });
    try {
      return await callBridge(method, payload);
    } catch (rejection) {
      throw publisherUploadError(rejection);
    } finally {
      unsubscribe();
    }
  };

  // The Web export's package.bin (`kind: "package"`) or its whole ZIP
  // (`kind: "zip"`). Resolves to `{ path, sizeBytes, sha256 }`.
  const createPublisherBuild = async ({
    kind,
    projectData,
    fileEntries,
    staticFiles,
    options,
    getCurrentReference,
  }) => {
    const payload = {
      exportId: generateId(),
      kind,
      projectId: resolveProjectId(getCurrentReference()),
      fileEntries: normalizeExportFileEntries(fileEntries).map((fileEntry) => {
        const entry = { id: assertSafeFileId(fileEntry.id) };
        if (fileEntry.mimeType) {
          entry.mimeType = fileEntry.mimeType;
        }
        return entry;
      }),
      instructionsJson: JSON.stringify(projectData),
    };
    // Only the Direct Link ZIP carries the player's static files.
    if (staticFiles) {
      for (const key of STATIC_FILE_KEYS) {
        payload[key] = staticFiles[key];
      }
      if (staticFiles.webIconFileId) {
        payload.webIconFileId = assertSafeFileId(staticFiles.webIconFileId);
      }
    }
    return callWithProgress(
      "createPublisherBuild",
      payload,
      options?.onProgress,
    );
  };

  // A ZIP entry as native code writes it: a project file by its ID, bytes
  // made in memory as base64, or a folder.
  const toNativeZipEntry = (entry) => {
    if (entry.fileId !== undefined) {
      return {
        kind: "file",
        name: entry.name,
        fileId: assertSafeFileId(entry.fileId),
      };
    }
    if (entry.bytes !== undefined) {
      return {
        kind: "bytes",
        name: entry.name,
        base64: encodeBase64(entry.bytes),
      };
    }
    return { kind: "folder", name: entry.name };
  };

  // Writes a ZIP Creator lists, such as an asset pack's, as a build. Progress
  // is `{ current, total }` in bytes written. Resolves to
  // `{ path, sizeBytes, sha256 }`.
  const createPublisherZipBuild = async ({
    entries,
    onProgress,
    getCurrentReference,
  }) =>
    callWithProgress(
      "createPublisherZipBuild",
      {
        exportId: generateId(),
        projectId: resolveProjectId(getCurrentReference()),
        entries: entries.map(toNativeZipEntry),
      },
      onProgress,
    );

  // The size and SHA-256 of each project file in `fileIds`. Progress is
  // `{ current, total }` in bytes read. Resolves to `[{ sizeBytes, sha256 }]`.
  const digestProjectFiles = async ({
    fileIds,
    onProgress,
    getCurrentReference,
  }) =>
    callWithProgress(
      "digestPublisherBuildFiles",
      {
        exportId: generateId(),
        projectId: resolveProjectId(getCurrentReference()),
        fileIds: fileIds.map(assertSafeFileId),
      },
      onProgress,
    );

  // POSTs a build to a prepared upload's signed form, from disk: the fields
  // in order, then the file. Progress is `{ current, total }` in bytes of the
  // build sent.
  const uploadPublisherBuild = async ({ path, upload, onProgress }) => {
    const exportId = generateId();
    runningUploadId = exportId;
    try {
      await callWithProgress(
        "uploadPublisherBuild",
        {
          exportId,
          path,
          url: upload.url,
          fields: Object.entries(upload.fields),
        },
        onProgress,
      );
    } finally {
      if (runningUploadId === exportId) {
        runningUploadId = undefined;
      }
    }
  };

  // Stops the running upload, which then rejects with `cancelled`.
  const cancelPublisherUpload = async () => {
    if (runningUploadId === undefined) return;
    await callBridge("cancelPublisherUpload", { exportId: runningUploadId });
  };

  const discardPublisherBuild = async ({ path }) => {
    await callBridge("discardPublisherBuild", { path });
  };

  return {
    createPublisherBuild,
    createPublisherZipBuild,
    digestProjectFiles,
    uploadPublisherBuild,
    cancelPublisherUpload,
    discardPublisherBuild,
  };
};
