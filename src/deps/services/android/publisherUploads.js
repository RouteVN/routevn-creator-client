import { generateId } from "../../../internal/id.js";
import { normalizeExportFileEntries } from "../shared/projectExportService.js";

// A failed native call's message is `<code>: <detail>`; the code
// (`buildFailed`, `tooLarge`, `uploadFailed`, `cancelled`) goes on the error,
// as the desktop app's does.
const publisherUploadError = (rejection) => {
  const text = String(rejection?.message ?? rejection);
  const separator = text.indexOf(": ");
  const error = new Error(separator === -1 ? text : text.slice(separator + 2));
  error.name = "PublisherUploadError";
  error.code = separator === -1 ? undefined : text.slice(0, separator);
  return error;
};

// Building and uploading a build for RouteVN Publisher on the Android app.
// Native code writes the build to the app's cache folder, copying each
// project file from disk, reads its size and SHA-256, and POSTs it from disk,
// so a build of up to 2 GB never passes through the webview. Progress comes
// through `progressClient`, tagged with the call's exportId.
export const createAndroidPublisherUploads = ({
  callBridge,
  progressClient,
  resolveProjectId,
  assertSafeFileId,
  encodeBase64,
}) => {
  const callWithProgress = async (method, payload, onProgress) => {
    const exportId = generateId();
    const unsubscribe = progressClient.subscribe({ exportId, onProgress });
    try {
      return await callBridge(method, { exportId, ...payload });
    } catch (rejection) {
      throw publisherUploadError(rejection);
    } finally {
      unsubscribe();
    }
  };

  // The Web export's package.bin (`kind: "package"`) or its whole ZIP
  // (`kind: "zip"`). Resolves to `{ path, sizeBytes, sha256 }`.
  const createPublisherBuild = ({
    kind,
    projectData,
    fileEntries,
    staticFiles,
    options = {},
    getCurrentReference,
  }) => {
    const payload = {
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
    for (const key of [
      "indexHtml",
      "mainJs",
      "manifestJson",
      "webIconFileId",
    ]) {
      if (staticFiles?.[key]) {
        payload[key] = staticFiles[key];
      }
    }
    return callWithProgress(
      "createPublisherBuild",
      payload,
      options.onProgress,
    );
  };

  // A ZIP entry as native code writes it: a project file by its id, bytes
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
  }) => {
    const payload = {
      projectId: resolveProjectId(getCurrentReference()),
      entries: entries.map(toNativeZipEntry),
    };
    return callWithProgress("createPublisherZipBuild", payload, onProgress);
  };

  // The size and SHA-256 of each project file in `fileIds`. Progress is
  // `{ current, total }` in bytes read. Resolves to `[{ sizeBytes, sha256 }]`.
  const digestProjectFiles = async ({
    fileIds,
    onProgress,
    getCurrentReference,
  }) => {
    const payload = {
      projectId: resolveProjectId(getCurrentReference()),
      fileIds: fileIds.map(assertSafeFileId),
    };
    return callWithProgress("digestPublisherBuildFiles", payload, onProgress);
  };

  // POSTs a build to a prepared upload's signed form. Progress is
  // `{ current, total }` in bytes of the build sent.
  const uploadPublisherBuild = async ({ path, upload, onProgress }) => {
    await callWithProgress(
      "uploadPublisherBuild",
      { path, url: upload.url, fields: Object.entries(upload.fields) },
      onProgress,
    );
  };

  const cancelPublisherUpload = async () => {
    await callBridge("cancelPublisherUpload", {});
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
