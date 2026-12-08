import { callIOSBridge, uint8ArrayToBase64 } from "../../clients/ios/bridge.js";
import { assertSafeIOSStorageSegment } from "../../clients/ios/storagePaths.js";
import { createApkExportProgressClient } from "../../clients/apkExportProgress.js";
import { normalizeExportFileEntries } from "../shared/projectExportService.js";
import { assertSafeProjectFileId } from "../../../internal/projectFileIds.js";
import { generateId } from "../../../internal/id.js";

// Native code reports `{ exportId, phase, current, total, elapsedMs }` for
// each publisher build or upload call, by the call's progress ID.
const progressClient = createApkExportProgressClient({
  callbackName: "__routeVNPublisherUploadProgress",
});

// The publisher build and upload calls reject with `<code>: <detail>`, as on
// the desktop app; the code (`buildFailed`, `tooLarge`, `uploadFailed`,
// `cancelled`) goes on the error.
const publisherUploadError = (rejection) => {
  const text = String(rejection?.message ?? rejection);
  const separator = text.indexOf(": ");
  const error = new Error(separator === -1 ? text : text.slice(separator + 2));
  error.name = "PublisherUploadError";
  error.code = separator === -1 ? undefined : text.slice(0, separator);
  return error;
};

const callPublisherBridge = async (method, payload, onProgress) => {
  const progressId = generateId();
  payload.progressId = progressId;
  const unsubscribe = progressClient.subscribe({
    exportId: progressId,
    onProgress,
  });
  try {
    return await callIOSBridge(method, payload);
  } catch (error) {
    throw publisherUploadError(error);
  } finally {
    unsubscribe();
  }
};

const resolveProjectId = (getCurrentReference) => {
  const reference = getCurrentReference();
  return assertSafeIOSStorageSegment(
    reference?.repositoryProjectId ?? reference?.projectId,
    { label: "iOS project id" },
  );
};

// A ZIP entry as native code writes it: a project file by its ID, bytes made
// in memory as base64, or a folder.
const toNativeZipEntry = (entry) => {
  if (entry.fileId !== undefined) {
    return {
      kind: "file",
      name: entry.name,
      fileId: assertSafeProjectFileId(entry.fileId),
    };
  }
  if (entry.bytes !== undefined) {
    return {
      kind: "bytes",
      name: entry.name,
      base64: uint8ArrayToBase64(entry.bytes),
    };
  }
  return { kind: "folder", name: entry.name };
};

// Builds for RouteVN Publisher on iOS. Native code writes each build to the
// app's temporary folder from the project's files on disk, reads its size
// and SHA-256, and POSTs it from disk, so a build of up to 2 GB never passes
// through the webview.
export const createIOSPublisherUpload = () => ({
  // The Web export's package.bin (`kind: "package"`) or its whole ZIP
  // (`kind: "zip"`). Resolves to `{ path, sizeBytes, sha256 }`.
  createPublisherBuild: async ({
    kind,
    projectData,
    fileEntries,
    staticFiles,
    options = {},
    getCurrentReference,
  }) => {
    const payload = {
      kind,
      projectId: resolveProjectId(getCurrentReference),
      fileEntries: normalizeExportFileEntries(fileEntries).map((fileEntry) => {
        const entry = { id: assertSafeProjectFileId(fileEntry.id) };
        if (fileEntry.mimeType) {
          entry.mimeType = fileEntry.mimeType;
        }
        return entry;
      }),
      instructionsJson: JSON.stringify(projectData),
    };
    if (staticFiles?.indexHtml) {
      payload.indexHtml = staticFiles.indexHtml;
    }
    if (staticFiles?.mainJs) {
      payload.mainJs = staticFiles.mainJs;
    }
    if (staticFiles?.manifestJson) {
      payload.manifestJson = staticFiles.manifestJson;
    }
    if (staticFiles?.webIconFileId) {
      payload.webIconFileId = assertSafeProjectFileId(
        staticFiles.webIconFileId,
      );
    }
    return callPublisherBridge(
      "createPublisherBuild",
      payload,
      options.onProgress,
    );
  },

  // Writes a ZIP Creator lists, such as an asset pack's, each project file
  // copied from disk. Progress is `{ current, total }` in bytes written.
  createPublisherZipBuild: async ({
    entries,
    onProgress,
    getCurrentReference,
  }) =>
    callPublisherBridge(
      "createPublisherZipBuild",
      {
        projectId: resolveProjectId(getCurrentReference),
        entries: entries.map(toNativeZipEntry),
      },
      onProgress,
    ),

  // The size and SHA-256 of each project file in `fileIds`, read from disk:
  // `[{ sizeBytes, sha256 }]`. Progress is in bytes read.
  digestProjectFiles: async ({ fileIds, onProgress, getCurrentReference }) =>
    callPublisherBridge(
      "digestPublisherBuildFiles",
      {
        projectId: resolveProjectId(getCurrentReference),
        fileIds: fileIds.map((fileId) => assertSafeProjectFileId(fileId)),
      },
      onProgress,
    ),

  // POSTs a build to a prepared upload's signed form, from disk: the fields
  // in order, then the file. Progress is in bytes of the build sent.
  uploadPublisherBuild: async ({ path, upload, onProgress }) => {
    await callPublisherBridge(
      "uploadPublisherBuild",
      {
        path,
        url: upload.url,
        fields: Object.entries(upload.fields),
      },
      onProgress,
    );
  },

  // Stops the running upload, which then rejects with `cancelled`.
  cancelPublisherUpload: async () => {
    await callIOSBridge("cancelPublisherUpload", {});
  },

  discardPublisherBuild: async ({ path }) => {
    await callIOSBridge("discardPublisherBuild", { path });
  },
});
