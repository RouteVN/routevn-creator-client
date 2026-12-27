import {
  getMaxTextureSize,
  assertImageTextureDimensions,
} from "../../clients/web/imageTexture.js";
import {
  runAsyncOperation,
  getAssetTimeoutMs,
} from "../../../internal/asyncOperation.js";
import { Observable } from "rxjs";
import {
  getImageDimensions,
  extractImageThumbnail,
  getVideoDimensions,
  extractWaveformDataFromArrayBuffer,
  extractVideoThumbnail,
  detectFileType,
} from "../../clients/web/fileProcessors.js";
import { processWithConcurrency } from "../../../internal/processWithConcurrency.js";
import {
  detectAudioMimeTypeFromBytes,
  getFileType as getFontFileType,
  normalizeFontFileType,
} from "../../../internal/fileTypes.js";
import { verifyFileIntegrity } from "../../../internal/fileIntegrity.js";
import { nameFromFileName } from "../../../internal/files.js";
import {
  createFontAssetError,
  isFontAssetError,
} from "../../../internal/fontAssetError.js";
import { loadFont } from "./fontLoader.js";
import { computeSha256 } from "../../clients/sha256.js";

const IMAGE_THUMBNAIL_MAX_WIDTH = 320;
const IMAGE_THUMBNAIL_MAX_HEIGHT = 320;
const MAX_PARALLEL_UPLOADS = 1;

const getFileRecordMimeType = ({ file, bytes } = {}) => {
  if (detectFileType(file) === "font") {
    try {
      return getFontFileType({
        file,
        arrayBuffer: bytes,
      });
    } catch {
      return file.type || "application/octet-stream";
    }
  }

  return file.type || "application/octet-stream";
};

const AUDIO_MIME_TYPE_BY_EXTENSION = {
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  wav: "audio/wav",
};

const createUnsupportedAudioError = (cause) => {
  const error = new Error("Only MP3, WAV, and OGG sounds are supported.", {
    cause,
  });
  error.code = "unsupported_audio_format";
  return error;
};

const getNow = () => {
  if (
    typeof performance !== "undefined" &&
    typeof performance.now === "function"
  ) {
    return performance.now();
  }

  return Date.now();
};

const getDurationMs = (startedAt) => Number((getNow() - startedAt).toFixed(2));

const storeMetadata = async ({ data, storeFile, idGenerator }) => {
  const jsonString = JSON.stringify(data, null, 2);
  const jsonBlob = new Blob([jsonString], { type: "application/json" });
  const uniqueName = `metadata_${idGenerator()}.json`;
  Object.defineProperty(jsonBlob, "name", {
    value: uniqueName,
    writable: false,
  });
  return storeFile(jsonBlob);
};

export const createProjectAssetService = ({
  idGenerator,
  fileAdapter,
  getCurrentStore,
  getCurrentReference,
  getStoreByProject,
  resolveFileMetadata,
}) => {
  const resourceImportFileIdsByPlan = new Map();
  const pendingIntegrityChecks = new Map();
  let integrityCheckQueue = Promise.resolve();

  const checkFileIntegrity = (fileId) => {
    const metadata = resolveFileMetadata?.(fileId) ?? {};
    const reference = getCurrentReference?.();
    const store = getCurrentStore?.();
    const key = JSON.stringify([
      reference,
      fileId,
      metadata.sha256,
      metadata.size,
    ]);
    if (pendingIntegrityChecks.has(key)) return pendingIntegrityChecks.get(key);

    // Read one original at a time without decoding it. Capture its project now
    // so queued work cannot follow navigation.
    const check = integrityCheckQueue.then(async () => {
      let content;
      try {
        content = await runAsyncOperation(
          () =>
            fileAdapter.getFileContent({
              fileId,
              fileMetadata: metadata,
              getCurrentReference: () => reference,
              getCurrentStore: () => store,
              getStoreByProject,
            }),
          {
            timeoutMs: getAssetTimeoutMs(metadata),
            label: `Read asset ${fileId}`,
            onLateResolve: (content) => content.revoke?.(),
          },
        );
        return await runAsyncOperation(
          async (signal) => {
            const response = await fetch(content.url, {
              signal,
              cache: "no-store",
            });
            if (!response.ok)
              throw new Error("The image file could not be read.");
            const bytes = await response.arrayBuffer();
            await verifyFileIntegrity(bytes, metadata, computeSha256);
            return { verified: Boolean(metadata.sha256) };
          },
          {
            timeoutMs: getAssetTimeoutMs(metadata),
            label: `Verify asset ${fileId}`,
          },
        );
      } catch (cause) {
        const error = new Error("The image file could not be verified.", {
          cause,
        });
        error.fileId = fileId;
        error.code = cause.code ?? "file_unavailable";
        throw error;
      } finally {
        content?.revoke?.();
        pendingIntegrityChecks.delete(key);
      }
    });
    pendingIntegrityChecks.set(key, check);
    integrityCheckQueue = check.catch(() => {});
    return check;
  };

  const getResourceImportFileEntry = (planId, projectReference) => {
    if (!planId) return undefined;
    let entry = resourceImportFileIdsByPlan.get(planId);
    if (!entry) {
      entry = {
        fileIds: new Set(),
        projectReference: projectReference
          ? { ...projectReference }
          : undefined,
      };
      resourceImportFileIdsByPlan.set(planId, entry);
    }
    return entry;
  };

  const trackResourceImportFileId = (planId, fileId, projectReference) => {
    if (!fileId) return;
    getResourceImportFileEntry(planId, projectReference)?.fileIds.add(fileId);
  };

  const shouldSkipImageThumbnail = (options = {}) =>
    options?.skipImageThumbnail === true;

  const storeRawFile = async ({
    file,
    bytes,
    projectId,
    projectPath,
    targetFileId,
  } = {}) => {
    return fileAdapter.storeFile({
      file,
      bytes,
      projectId,
      projectPath,
      idGenerator: targetFileId ? () => targetFileId : idGenerator,
      getCurrentStore,
      getCurrentReference,
      getStoreByProject,
    });
  };

  const storeFileWithRecord = async ({
    file,
    bytes,
    timings,
    projectId,
    projectPath,
    targetFileId,
    onStoredFileId,
  } = {}) => {
    const fileBytes = bytes ?? (await file.arrayBuffer());
    const [storedResult, hashResult] = await Promise.allSettled([
      (async () => {
        const storeStartedAt = getNow();
        const result = await storeRawFile({
          file,
          bytes: fileBytes,
          projectId,
          projectPath,
          targetFileId,
        });
        onStoredFileId?.(result.fileId);
        if (timings) {
          timings.storeDurationMs = getDurationMs(storeStartedAt);
        }
        return result;
      })(),
      (async () => {
        const hashStartedAt = getNow();
        const result = await computeSha256(fileBytes);
        if (timings) {
          timings.hashDurationMs = getDurationMs(hashStartedAt);
        }
        return result;
      })(),
    ]);
    if (storedResult.status === "rejected") throw storedResult.reason;
    if (hashResult.status === "rejected") throw hashResult.reason;
    const stored = storedResult.value;
    const sha256 = hashResult.value;

    return {
      ...stored,
      fileRecord: {
        id: stored.fileId,
        mimeType: getFileRecordMimeType({
          file,
          bytes: fileBytes,
        }),
        size: file.size,
        sha256,
      },
    };
  };

  const getFileContent = async (
    fileId,
    { verifyImageIntegrity = false, signal } = {},
  ) => {
    const fileMetadata = resolveFileMetadata?.(fileId);
    const payload = {
      fileId,
      getCurrentStore,
      getCurrentReference,
      getStoreByProject,
    };
    if (fileAdapter.requiresFileMetadata === true) {
      payload.fileMetadata = fileMetadata;
    }
    let fontType = normalizeFontFileType({ fileType: fileMetadata?.mimeType });
    let content;
    try {
      content = await runAsyncOperation(
        () => fileAdapter.getFileContent(payload),
        {
          signal,
          timeoutMs: getAssetTimeoutMs(fileMetadata),
          label: `Read asset ${fileId}`,
          onLateResolve: (content) => content.revoke?.(),
        },
      );
      fontType = fontType || normalizeFontFileType({ fileType: content.type });
      if (!fontType) {
        const type = fileMetadata?.mimeType ?? content.type;
        if (verifyImageIntegrity && type?.startsWith("image/")) {
          await checkFileIntegrity(fileId);
        }
        return content;
      }

      // Check the exact bytes we hand to decoders. Fetching the original URL
      // again afterwards would allow a changed file to bypass the check.
      const bytes = await runAsyncOperation(
        async (operationSignal) => {
          const response = await fetch(content.url, {
            signal: operationSignal,
          });
          if (!response.ok)
            throw new Error(`Font read failed (${response.status}).`);
          const bytes = await response.arrayBuffer();
          try {
            await verifyFileIntegrity(bytes, fileMetadata, computeSha256);
          } catch (error) {
            if (error.code === "file_integrity_mismatch") {
              throw createFontAssetError(
                fileId,
                "font_integrity_mismatch",
                error,
              );
            }
            throw error;
          }
          return bytes;
        },
        {
          signal,
          timeoutMs: getAssetTimeoutMs(fileMetadata),
          label: `Verify font ${fileId}`,
        },
      );
      const url = URL.createObjectURL(new Blob([bytes], { type: fontType }));
      return {
        url,
        type: fontType,
        buffer: bytes,
        revoke: () => URL.revokeObjectURL(url),
      };
    } catch (error) {
      if (!fontType) content?.revoke?.();
      if (fontType && !isFontAssetError(error)) {
        throw createFontAssetError(fileId, "font_file_unavailable", error);
      }
      throw error;
    } finally {
      if (fontType) content?.revoke?.();
    }
  };

  const processFile = async (file, options = {}) => {
    const fileType = detectFileType(file);

    if (fileType === "image") {
      const dimensions = await getImageDimensions(file);
      assertImageTextureDimensions(dimensions, getMaxTextureSize());
      const stored = await storeFileWithRecord({
        file,
        projectId: options.projectId,
        projectPath: options.projectPath,
        targetFileId: options.targetFileId,
        onStoredFileId: options.onStoredFileId,
      });

      if (shouldSkipImageThumbnail(options)) {
        return {
          ...stored,
          dimensions,
          type: "image",
          fileRecords: [stored.fileRecord],
        };
      }

      const thumbnailData = await extractImageThumbnail(file, {
        maxWidth: IMAGE_THUMBNAIL_MAX_WIDTH,
        maxHeight: IMAGE_THUMBNAIL_MAX_HEIGHT,
        preferredFormat: "image/webp",
        quality: 0.85,
      });
      const thumbnailResult = await storeFileWithRecord({
        file: thumbnailData.blob,
        projectId: options.projectId,
        projectPath: options.projectPath,
        targetFileId: options.targetThumbnailFileId,
        onStoredFileId: options.onStoredFileId,
      });
      return {
        ...stored,
        thumbnailFileId: thumbnailResult.fileId,
        thumbnailData,
        dimensions,
        type: "image",
        fileRecords: [stored.fileRecord, thumbnailResult.fileRecord],
      };
    }

    if (fileType === "audio") {
      const arrayBuffer = await file.arrayBuffer();
      // Decode before storing so files that cannot play never get in.
      let waveformData;
      try {
        waveformData = await extractWaveformDataFromArrayBuffer(arrayBuffer);
      } catch (cause) {
        throw createUnsupportedAudioError(cause);
      }
      // Native pickers can report OGG as application/octet-stream. Store the
      // type from the file signature, or from the extension when decodable
      // bytes have no known signature (such as an MP3 with leading padding).
      const extension = file.name.split(".").pop().toLowerCase();
      const mimeType =
        detectAudioMimeTypeFromBytes(arrayBuffer) ??
        AUDIO_MIME_TYPE_BY_EXTENSION[extension];
      if (!mimeType) {
        throw createUnsupportedAudioError();
      }

      const stored = await storeFileWithRecord({
        file:
          file.type === mimeType ? file : file.slice(0, file.size, mimeType),
        bytes: arrayBuffer,
        timings: {},
      });

      let waveformDataFileId = null;
      let waveformResult = null;
      if (waveformData) {
        const compressedWaveformData = {
          ...waveformData,
          amplitudes: waveformData.amplitudes.map((value) =>
            Math.round(value * 255),
          ),
        };
        waveformResult = await storeMetadata({
          data: compressedWaveformData,
          storeFile: (metadataFile) =>
            storeFileWithRecord({
              file: metadataFile,
            }),
          idGenerator,
        });
        waveformDataFileId = waveformResult.fileId;
      }

      return {
        ...stored,
        waveformDataFileId,
        waveformData,
        duration: waveformData?.duration,
        type: "audio",
        fileRecords: [
          stored.fileRecord,
          ...(waveformResult ? [waveformResult.fileRecord] : []),
        ],
      };
    }

    if (fileType === "video") {
      const [videoMetadata, thumbnailData] = await Promise.all([
        getVideoDimensions(file),
        (async () => {
          try {
            return await extractVideoThumbnail(file, {
              prepareVideo: fileAdapter.prepareVideoThumbnail,
              timeOffset: 1,
              maxWidth: IMAGE_THUMBNAIL_MAX_WIDTH,
              maxHeight: IMAGE_THUMBNAIL_MAX_HEIGHT,
              format: "image/jpeg",
              quality: 0.8,
            });
          } catch (error) {
            console.warn("[videoUpload] thumbnail.failed", {
              fileName: file.name,
              fileSize: file.size,
              fileType: file.type,
              error: error?.message ?? "Unknown error",
            });
            throw error;
          }
        })(),
      ]);
      const videoResult = await storeFileWithRecord({ file });
      const thumbnailResult = await storeFileWithRecord({
        file: thumbnailData.blob,
      });

      return {
        ...videoResult,
        thumbnailFileId: thumbnailResult.fileId,
        thumbnailData,
        dimensions: videoMetadata
          ? {
              width: videoMetadata.width,
              height: videoMetadata.height,
            }
          : undefined,
        duration: videoMetadata?.duration,
        type: "video",
        fileRecords: [videoResult.fileRecord, thumbnailResult.fileRecord],
      };
    }

    if (fileType === "font") {
      const fontName = nameFromFileName(
        file.name,
        /\.(ttf|otf|woff|woff2|ttc)$/i,
      );
      const fontUrl = URL.createObjectURL(file);

      try {
        await loadFont(fontName, fontUrl, { cache: false });
      } catch (loadError) {
        URL.revokeObjectURL(fontUrl);
        throw new Error(`Invalid font file: ${loadError.message}`);
      }

      try {
        const stored = await storeFileWithRecord({ file });
        return {
          ...stored,
          fontName,
          fontUrl,
          type: "font",
          fileRecords: [stored.fileRecord],
        };
      } catch (error) {
        URL.revokeObjectURL(fontUrl);
        throw error;
      }
    }

    const stored = await storeRawFile({
      file,
      targetFileId: options.targetFileId,
    });
    return {
      ...stored,
      type: "generic",
      fileRecords: [],
    };
  };

  return {
    async validateImageUploadFiles(files) {
      const limit = getMaxTextureSize();
      const accepted = [];
      const rejected = [];
      for (const file of files) {
        const dimensions = await getImageDimensions(file);
        try {
          assertImageTextureDimensions(dimensions, limit);
          accepted.push(file);
        } catch (error) {
          if (error.code !== "image_texture_too_large") throw error;
          rejected.push({ file, width: error.width, height: error.height });
        }
      }
      return { files: accepted, rejected, limit };
    },

    async getAvailableImportBytes({ projectId }) {
      // A missing estimate (including an older native host) must not
      // prevent an import. Writes still report actual storage failures.
      try {
        return await fileAdapter.getAvailableImportBytes?.({
          projectId,
          projectPath: getCurrentReference?.()?.projectPath,
        });
      } catch {
        return undefined;
      }
    },

    async validateResourceImportFile({ file, validationKind, bytes } = {}) {
      if (validationKind === "image") {
        const dimensions = await getImageDimensions(file);
        assertImageTextureDimensions(dimensions, getMaxTextureSize());
        return;
      }
      if (validationKind === "audio") {
        // Packages carry their own waveforms, so a sound is not decoded:
        // a long recording decodes to many times its file size. Its first
        // bytes must still be a supported audio container.
        const header =
          bytes ?? new Uint8Array(await file.slice(0, 16).arrayBuffer());
        if (!detectAudioMimeTypeFromBytes(header)) {
          throw new Error("Unsupported package audio.");
        }
        return;
      }
      if (validationKind === "video") {
        const metadata = await getVideoDimensions(file);
        if (!metadata) {
          throw new Error("Unable to decode video file.");
        }
        return;
      }
      if (validationKind === "font") {
        const bytes = await file.arrayBuffer();
        const fontType = getFontFileType({ file, arrayBuffer: bytes });
        if (!fontType) {
          throw new Error("Unable to identify font file.");
        }
        const fontName = nameFromFileName(file.name, /\.(ttf|otf|woff2)$/i);
        const fontUrl = URL.createObjectURL(file);
        try {
          await loadFont(fontName, fontUrl, { cache: false });
        } finally {
          URL.revokeObjectURL(fontUrl);
        }
        return;
      }
      if (validationKind === "json") {
        JSON.parse(new TextDecoder().decode(await file.arrayBuffer()));
        return;
      }
      throw new Error(`Unsupported import file kind '${validationKind}'.`);
    },

    async storeFile({ file, bytes, targetFileId } = {}) {
      const stored = await storeFileWithRecord({
        file,
        bytes,
        targetFileId,
      });

      return {
        ...stored,
        fileRecords: [stored.fileRecord],
      };
    },

    async storeFileForProject({ projectId, projectPath, file, bytes } = {}) {
      return storeFileWithRecord({
        file,
        bytes,
        projectId,
        projectPath,
      });
    },

    async uploadFiles(files, options = {}) {
      const fileArray = Array.isArray(files) ? files : Array.from(files);
      const results = await processWithConcurrency(
        fileArray,
        async (file) => {
          try {
            const result = await processFile(file, options);
            return {
              success: true,
              file,
              displayName: nameFromFileName(file.name),
              ...result,
            };
          } catch (error) {
            if (
              error.code === "image_texture_too_large" ||
              error.code === "unsupported_audio_format" ||
              fileAdapter.continueOnUploadError === false
            ) {
              throw error;
            }
            console.error(`Failed to upload ${file.name}:`, error);
            return { success: false, file, error: error.message };
          }
        },
        {
          concurrency: MAX_PARALLEL_UPLOADS,
          stopOnError: fileAdapter.continueOnUploadError === false,
        },
      );
      return results.filter((result) => result.success);
    },

    async stageResourceImportFile({
      planId,
      projectId: targetProjectId,
      file,
      bytes,
      fileId,
      thumbnailFileId,
      processImage = false,
    } = {}) {
      const currentProjectReference = planId
        ? getCurrentReference?.()
        : undefined;
      const projectReference = currentProjectReference
        ? { ...currentProjectReference }
        : targetProjectId
          ? {
              projectId: targetProjectId,
              repositoryProjectId: targetProjectId,
            }
          : undefined;
      const projectId =
        targetProjectId ??
        projectReference?.repositoryProjectId ??
        projectReference?.projectId;
      const projectPath = projectReference?.projectPath;
      getResourceImportFileEntry(planId, projectReference);
      if (processImage) {
        const result = await processFile(file, {
          projectId,
          projectPath,
          targetFileId: fileId,
          targetThumbnailFileId: thumbnailFileId,
          onStoredFileId: (storedFileId) =>
            trackResourceImportFileId(planId, storedFileId, projectReference),
        });
        const staged = {
          success: true,
          file,
          displayName: nameFromFileName(file.name),
          ...result,
        };
        for (const record of staged.fileRecords ?? []) {
          trackResourceImportFileId(planId, record.id, projectReference);
        }
        return staged;
      }

      const stored = await storeFileWithRecord({
        file,
        // Native adapters expect an exact ArrayBuffer, never a view into
        // the surrounding archive. Fall back to the file for partial views.
        bytes:
          bytes && bytes.byteLength === bytes.buffer.byteLength
            ? bytes.buffer
            : undefined,
        projectId,
        projectPath,
        targetFileId: fileId,
        onStoredFileId: (storedFileId) =>
          trackResourceImportFileId(planId, storedFileId, projectReference),
      });
      const staged = {
        success: true,
        file,
        displayName: nameFromFileName(file.name),
        ...stored,
        type: "generic",
        fileRecords: [stored.fileRecord],
      };
      trackResourceImportFileId(planId, stored.fileRecord.id, projectReference);
      return staged;
    },

    async discardResourceImportFiles({ planId, fileIds = [] } = {}) {
      const entry = planId
        ? resourceImportFileIdsByPlan.get(planId)
        : undefined;
      const trackedFileIds = [...(entry?.fileIds ?? [])];
      const resolvedFileIds = [...new Set([...fileIds, ...trackedFileIds])];
      if (typeof fileAdapter.deleteStoredFiles !== "function") {
        return { deletedFileIds: [], retainedFileIds: resolvedFileIds };
      }
      await fileAdapter.deleteStoredFiles({
        fileIds: resolvedFileIds,
        projectReference: entry?.projectReference,
        getCurrentStore,
        getCurrentReference,
        getStoreByProject,
      });
      if (planId) resourceImportFileIdsByPlan.delete(planId);
      return { deletedFileIds: resolvedFileIds, retainedFileIds: [] };
    },

    finalizeResourceImportFiles({ planId } = {}) {
      if (planId) resourceImportFileIdsByPlan.delete(planId);
    },

    getFileContent,

    checkFileIntegrity,

    observeFileUrls(fileIds) {
      return new Observable((subscriber) => {
        const contents = [];
        const urls = {};
        const failedFileIds = [];
        const requests = [...new Set(fileIds)].map(async (fileId) => {
          try {
            const content = await getFileContent(fileId);
            if (subscriber.closed) {
              content.revoke?.();
              return;
            }
            contents.push(content);
            urls[fileId] = content.url;
          } catch {
            failedFileIds.push(fileId);
          }
        });
        void Promise.all(requests).then(() => {
          if (!subscriber.closed) subscriber.next({ urls, failedFileIds });
        });
        // Keep the URLs alive until the view switches assets or unmounts.
        return () => {
          for (const content of contents) content.revoke?.();
        };
      });
    },

    async downloadMetadata(fileId) {
      try {
        const content = await getFileContent(fileId);
        const response = await fetch(content.url);
        if (response.ok) {
          const data = await response.json();
          content.revoke?.();
          return data;
        }
        content.revoke?.();
        console.error("Failed to download metadata:", response.statusText);
        return null;
      } catch (error) {
        console.error("Failed to download metadata:", error);
        return null;
      }
    },

    async loadFontFile({ fontName, fileId, fontWeightDescriptor }) {
      if (!fontName || !fileId || fileId === "undefined") {
        throw new Error(
          "Invalid font parameters: fontName and fileId are required.",
        );
      }

      let content;
      try {
        content = await getFileContent(fileId);
        await loadFont(fontName, content.url, {
          weight: fontWeightDescriptor,
        });
        return { success: true };
      } catch (error) {
        console.error("Failed to load font file:", error);
        return { success: false, error: error.message };
      } finally {
        content?.revoke?.();
      }
    },

    detectFileType,
    async getFileByProjectId(projectId, fileId) {
      return fileAdapter.getFileByProjectId({
        projectId,
        fileId,
        getStoreByProject,
      });
    },
  };
};
