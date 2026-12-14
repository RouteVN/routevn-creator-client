import { callAndroidBridge, uint8ArrayToBase64 } from "./bridge.js";

const ANDROID_FILE_PICKER_INPUT_ID = "routevnAndroidFilePickerInput";
const ANDROID_FILE_PICKER_CALLBACK = "__routeVNAndroidFilePickerResult";
const ANDROID_SAVE_FILE_PICKER_CALLBACK = "__routeVNAndroidSaveFileResult";
const ANDROID_FOLDER_PICKER_CALLBACK = "__routeVNAndroidFolderPickerResult";
const ANDROID_ARCHIVE_PICKER_CALLBACK = "__routeVNAndroidArchivePickerResult";

let nextAndroidFilePickerRequestId = 1;
let nextAndroidSaveFilePickerRequestId = 1;
let nextAndroidFolderPickerRequestId = 1;
let nextAndroidArchivePickerRequestId = 1;
const pendingAndroidFilePickers = new Map();
const pendingAndroidSaveFilePickers = new Map();
const pendingAndroidFolderPickers = new Map();
const pendingAndroidArchivePickers = new Map();

const isTruthyFlag = (value) => {
  if (typeof value === "boolean") {
    return value;
  }

  if (typeof value === "number") {
    return value !== 0;
  }

  const normalizedValue = String(value ?? "")
    .trim()
    .toLowerCase();

  return ["1", "true", "yes", "on"].includes(normalizedValue);
};

const isVtMode = () => {
  return (
    typeof window !== "undefined" &&
    isTruthyFlag(window.RTGL_VT_RESET_APP_STATE)
  );
};

const resolveAccept = (options = {}) => {
  if (typeof options.accept === "string" && options.accept.trim()) {
    return options.accept.trim();
  }

  if (Array.isArray(options.filters) && options.filters.length > 0) {
    return options.filters
      .flatMap((filter) => {
        return (filter.extensions ?? []).map((extension) => `.${extension}`);
      })
      .join(",");
  }

  return "";
};

const toUint8Array = (value) => {
  if (value instanceof Uint8Array) {
    return value;
  }

  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }

  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }

  return undefined;
};

const readBlobBytes = async (blob) => {
  if (typeof blob?.arrayBuffer === "function") {
    return new Uint8Array(await blob.arrayBuffer());
  }

  const FileReaderCtor = globalThis.FileReader ?? globalThis.window?.FileReader;
  if (!FileReaderCtor) {
    throw new Error("Blob reading is not supported.");
  }

  return await new Promise((resolve, reject) => {
    const reader = new FileReaderCtor();
    reader.onload = () => {
      resolve(new Uint8Array(reader.result));
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error("Failed to read blob."));
    };
    reader.readAsArrayBuffer(blob);
  });
};

const createFileFromBytes = ({ file, bytes }) => {
  const name = file?.name || "selected-file";
  const options = {
    type: file?.type || "application/octet-stream",
    lastModified: file?.lastModified || Date.now(),
  };

  try {
    return new File([bytes], name, options);
  } catch {
    const blob = new Blob([bytes], { type: options.type });
    Object.defineProperty(blob, "name", {
      value: name,
      writable: false,
    });
    Object.defineProperty(blob, "lastModified", {
      value: options.lastModified,
      writable: false,
    });
    return blob;
  }
};

const createFileFromBlob = ({ descriptor, blob }) => {
  const name = descriptor?.name || "selected-file";
  const options = {
    type: descriptor?.type || blob?.type || "application/octet-stream",
    lastModified: Date.now(),
  };

  try {
    return new File([blob], name, options);
  } catch {
    const fallbackBlob = new Blob([blob], { type: options.type });
    Object.defineProperty(fallbackBlob, "name", {
      value: name,
      writable: false,
    });
    Object.defineProperty(fallbackBlob, "lastModified", {
      value: options.lastModified,
      writable: false,
    });
    return fallbackBlob;
  }
};

const clonePickedFile = async (file) => {
  const bytes = await file.arrayBuffer();
  return createFileFromBytes({ file, bytes });
};

const clonePickedFiles = async (files) => {
  const clonedFiles = [];
  for (const file of files) {
    clonedFiles.push(await clonePickedFile(file));
  }
  return clonedFiles;
};

const createAndroidFilePickerRequestId = () => {
  const requestId = `picker-${nextAndroidFilePickerRequestId}`;
  nextAndroidFilePickerRequestId += 1;
  return requestId;
};

const createAndroidSaveFilePickerRequestId = () => {
  const requestId = `save-${nextAndroidSaveFilePickerRequestId}`;
  nextAndroidSaveFilePickerRequestId += 1;
  return requestId;
};

const createAndroidFolderPickerRequestId = () => {
  const requestId = `folder-${nextAndroidFolderPickerRequestId}`;
  nextAndroidFolderPickerRequestId += 1;
  return requestId;
};

const createAndroidArchivePickerRequestId = () => {
  const requestId = `archive-${nextAndroidArchivePickerRequestId}`;
  nextAndroidArchivePickerRequestId += 1;
  return requestId;
};

const resolveSaveFilename = (options = {}) => {
  return options.defaultPath || options.filename || "download";
};

const resolveSaveMimeType = (options = {}) => {
  return options.mimeType || "application/octet-stream";
};

const ensureAndroidFilePickerCallback = () => {
  window[ANDROID_FILE_PICKER_CALLBACK] = (result = {}) => {
    const requestId = result.requestId;
    const pending = pendingAndroidFilePickers.get(requestId);
    if (!pending) {
      return;
    }

    pendingAndroidFilePickers.delete(requestId);
    if (result.error) {
      pending.reject(
        new Error(result.error.message || "Failed to select files."),
      );
      return;
    }

    pending.resolve(result.files ?? []);
  };
};

const ensureAndroidSaveFilePickerCallback = () => {
  window[ANDROID_SAVE_FILE_PICKER_CALLBACK] = (result = {}) => {
    const requestId = result.requestId;
    const pending = pendingAndroidSaveFilePickers.get(requestId);
    if (!pending) {
      return;
    }

    pendingAndroidSaveFilePickers.delete(requestId);
    if (result.error) {
      pending.reject(
        new Error(result.error.message || "Failed to select save location."),
      );
      return;
    }

    pending.resolve(result.uri ?? null);
  };
};

const ensureAndroidFolderPickerCallback = () => {
  window[ANDROID_FOLDER_PICKER_CALLBACK] = (result = {}) => {
    const requestId = result.requestId;
    const pending = pendingAndroidFolderPickers.get(requestId);
    if (!pending) {
      return;
    }

    pendingAndroidFolderPickers.delete(requestId);
    if (result.error) {
      pending.reject(
        new Error(result.error.message || "Failed to select folder."),
      );
      return;
    }

    pending.resolve(result.folder ?? null);
  };
};

const ensureAndroidArchivePickerCallback = () => {
  window[ANDROID_ARCHIVE_PICKER_CALLBACK] = (result = {}) => {
    const requestId = result.requestId;
    const pending = pendingAndroidArchivePickers.get(requestId);
    if (!pending) {
      return;
    }

    pendingAndroidArchivePickers.delete(requestId);
    if (result.error) {
      pending.reject(
        new Error(result.error.message || "Failed to select archive."),
      );
      return;
    }

    pending.resolve(result.archive ?? null);
  };
};

const requestNativeAndroidFilePicker = (options = {}) => {
  const requestId = createAndroidFilePickerRequestId();
  ensureAndroidFilePickerCallback();

  return new Promise((resolve, reject) => {
    pendingAndroidFilePickers.set(requestId, { resolve, reject });

    void Promise.resolve(
      callAndroidBridge("openFilePicker", {
        requestId,
        multiple: options.multiple ?? false,
        accept: resolveAccept(options),
        maxFileBytes: options.maxFileBytes,
        source: options.source ?? "files",
      }),
    ).catch((error) => {
      pendingAndroidFilePickers.delete(requestId);
      reject(error);
    });
  });
};

const requestNativeAndroidFolderPicker = (options = {}) => {
  if (isVtMode()) {
    return Promise.resolve(null);
  }

  const requestId = createAndroidFolderPickerRequestId();
  ensureAndroidFolderPickerCallback();

  return new Promise((resolve, reject) => {
    pendingAndroidFolderPickers.set(requestId, { resolve, reject });

    void Promise.resolve(
      callAndroidBridge("openFolderPicker", {
        requestId,
        title: options.title || "Select Folder",
        writable: options.writable === true,
        startInDocuments: options.startInDocuments === true,
      }),
    ).catch((error) => {
      pendingAndroidFolderPickers.delete(requestId);
      reject(error);
    });
  });
};

const requestNativeAndroidArchivePicker = (options = {}) => {
  if (isVtMode()) {
    return Promise.resolve(null);
  }

  const requestId = createAndroidArchivePickerRequestId();
  ensureAndroidArchivePickerCallback();

  return new Promise((resolve, reject) => {
    pendingAndroidArchivePickers.set(requestId, { resolve, reject });

    void Promise.resolve(
      callAndroidBridge("openArchivePicker", {
        requestId,
        title: options.title || "Select Zip File",
      }),
    ).catch((error) => {
      pendingAndroidArchivePickers.delete(requestId);
      reject(error);
    });
  });
};

const requestNativeAndroidSaveFilePicker = (options = {}) => {
  if (isVtMode()) {
    return Promise.resolve(resolveSaveFilename(options));
  }

  const requestId = createAndroidSaveFilePickerRequestId();
  ensureAndroidSaveFilePickerCallback();

  return new Promise((resolve, reject) => {
    pendingAndroidSaveFilePickers.set(requestId, { resolve, reject });

    void Promise.resolve(
      callAndroidBridge("openSaveFilePicker", {
        requestId,
        filename: resolveSaveFilename(options),
        mimeType: resolveSaveMimeType(options),
      }),
    ).catch((error) => {
      pendingAndroidSaveFilePickers.delete(requestId);
      reject(error);
    });
  });
};

const readNativePickedFile = async (descriptor) => {
  const response = await fetch(descriptor.url, { cache: "no-store" });
  if (!response.ok) {
    throw new Error("Failed to read selected file.");
  }

  const blob = await response.blob();
  return createFileFromBlob({ descriptor, blob });
};

const resolvePickerRequestId = (descriptor = {}) => {
  if (typeof descriptor.requestId === "string" && descriptor.requestId) {
    return descriptor.requestId;
  }

  const match = String(descriptor.url ?? "").match(
    /\/android-files\/picker\/([^/]+)\//,
  );
  return match?.[1];
};

const cleanupNativePickedFiles = async (descriptors = []) => {
  const requestIds = new Set();
  for (const descriptor of descriptors) {
    const requestId = resolvePickerRequestId(descriptor);
    if (requestId) {
      requestIds.add(requestId);
    }
  }

  for (const requestId of requestIds) {
    try {
      await callAndroidBridge("deletePickerRequest", { requestId });
    } catch (error) {
      console.warn("[android.filePicker] Failed to clean picker files", {
        requestId,
        error: error?.message || "unknown",
      });
    }
  }
};

const readNativePickedFiles = async (descriptors, filterSelection) => {
  const files = [];
  try {
    const selected = filterSelection
      ? filterSelection(descriptors)
      : descriptors;
    for (const descriptor of selected) {
      files.push(await readNativePickedFile(descriptor));
    }
  } finally {
    await cleanupNativePickedFiles(descriptors);
  }
  return files;
};

const openNativeFilePicker = async (options = {}) => {
  const descriptors = await requestNativeAndroidFilePicker(options);
  const files = await readNativePickedFiles(
    descriptors,
    options.filterSelection,
  );
  return options.multiple ? files : files[0] || null;
};

const openInputFilePicker = async (options = {}) => {
  return new Promise((resolve, reject) => {
    document.getElementById(ANDROID_FILE_PICKER_INPUT_ID)?.remove();

    const input = document.createElement("input");
    input.type = "file";
    input.multiple = options.multiple ?? false;
    input.id = ANDROID_FILE_PICKER_INPUT_ID;
    input.accept = resolveAccept(options);
    input.style.display = "none";

    const cleanup = () => {
      if (document.body.contains(input)) {
        document.body.removeChild(input);
      }
    };

    input.onchange = async (event) => {
      const files = event.target.files ? Array.from(event.target.files) : [];

      try {
        const selected = options.filterSelection
          ? options.filterSelection(files)
          : files;
        const clonedFiles = await clonePickedFiles(selected);
        resolve(options.multiple ? clonedFiles : clonedFiles[0] || null);
      } catch (error) {
        reject(error);
      } finally {
        cleanup();
      }
    };

    input.oncancel = () => {
      cleanup();
      resolve(options.multiple ? [] : null);
    };

    document.body.appendChild(input);
    try {
      input.click();
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
};

export const createAndroidFilePicker = () => {
  return {
    async openFolderPicker(options = {}) {
      return requestNativeAndroidFolderPicker(options);
    },

    async openArchivePicker(options = {}) {
      return requestNativeAndroidArchivePicker(options);
    },

    async openFilePicker(options = {}) {
      if (isVtMode()) {
        return openInputFilePicker(options);
      }

      return openNativeFilePicker(options);
    },

    async saveFilePicker(blobOrOptions, maybeFilename) {
      if (blobOrOptions instanceof Blob) {
        const bytes = await readBlobBytes(blobOrOptions);
        return callAndroidBridge("writeDownloadFile", {
          filename: maybeFilename || "download",
          mimeType: blobOrOptions.type || "application/octet-stream",
          base64: uint8ArrayToBase64(bytes),
        });
      }

      const filename = resolveSaveFilename(blobOrOptions);
      const bytes = toUint8Array(blobOrOptions?.bytes);
      if (!bytes) {
        return requestNativeAndroidSaveFilePicker(blobOrOptions);
      }

      if (blobOrOptions?.uri) {
        return callAndroidBridge("writeFileToUri", {
          uri: blobOrOptions.uri,
          mimeType: resolveSaveMimeType(blobOrOptions),
          base64: uint8ArrayToBase64(bytes),
        });
      }

      return callAndroidBridge("writeDownloadFile", {
        filename,
        mimeType: blobOrOptions?.mimeType || "application/octet-stream",
        base64: uint8ArrayToBase64(bytes),
      });
    },

    async writeFile(targetUri, blob) {
      const bytes = await readBlobBytes(blob);
      const result = await callAndroidBridge("writeFileToUri", {
        uri: targetUri,
        mimeType: blob.type || "application/octet-stream",
        base64: uint8ArrayToBase64(bytes),
      });
      return result ?? targetUri;
    },
  };
};
