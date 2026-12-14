import {
  assetSizeAlert,
  filterAssetFilesBySize,
  MAX_ASSET_FILE_BYTES,
} from "../../../internal/assetFileSize.js";
import {
  validateIconDimensions,
  validateImageAspectRatio,
  validateImageMinimumDimensions,
} from "../../clients/web/fileProcessors.js";

// The `appPage` catalog key that words each validation failure, with the
// English text used before the app catalog is available.
const VALIDATION_MESSAGES = {
  "image-unreadable": [
    "filePickerImageUnreadable",
    "Unable to read image dimensions.",
  ],
  "image-not-square": [
    "filePickerImageNotSquare",
    "Image must be square. Current size: {width} × {height}.",
  ],
  "image-too-small": [
    "filePickerImageTooSmall",
    "Image size must be at least {minWidth} × {minHeight} pixels. Current size: {width} × {height}.",
  ],
  "image-wrong-aspect-ratio": [
    "filePickerImageWrongAspectRatio",
    "Image must have the same aspect ratio as {expectedWidth} × {expectedHeight}. Current size: {width} × {height}.",
  ],
};

const formatValidationMessage = ({ code, values = {} }, copy) => {
  const [key, fallback] = VALIDATION_MESSAGES[code];
  return (copy[key] ?? fallback).replace(/\{(\w+)\}/g, (_, name) =>
    String(values[name]),
  );
};

const runFileValidation = async ({ file, validation } = {}) => {
  if (!file || !validation || typeof validation !== "object") {
    return { isValid: true };
  }

  if (validation.type === "square") {
    return validateIconDimensions(file);
  }

  if (validation.type === "image-min-size") {
    return validateImageMinimumDimensions(file, {
      minWidth: validation.minWidth ?? 1,
      minHeight: validation.minHeight ?? 1,
    });
  }

  if (validation.type === "image-aspect-ratio") {
    return validateImageAspectRatio(file, {
      width: validation.width,
      height: validation.height,
    });
  }

  return { isValid: true };
};

const validatePickedFiles = async ({ files, validations } = {}) => {
  const fileList = Array.isArray(files) ? files : [];
  const validationList = Array.isArray(validations) ? validations : [];

  for (const file of fileList) {
    for (const validation of validationList) {
      const result = await runFileValidation({ file, validation });
      if (!result.isValid) {
        return result;
      }
    }
  }

  return { isValid: true };
};

const attachUploadState = ({ file, uploadResult } = {}) => {
  if (!file) {
    return file;
  }

  const isSuccessful = Boolean(uploadResult);
  try {
    file.uploadSucessful = isSuccessful;
    file.uploadSuccessful = isSuccessful;
    file.uploadResult = uploadResult ?? null;
  } catch {
    // Ignore if File object cannot be extended in this runtime.
  }

  return file;
};

export const createFileSelectionService = ({
  globalUI,
  filePicker,
  projectService,
  platformAdapter,
  getAppCopy,
}) => {
  return {
    async pickFiles(options = {}) {
      const multiple = options.multiple ?? false;
      const upload = options.upload ?? false;
      const validations = Array.isArray(options.validations)
        ? options.validations
        : [];

      const pickerOptions = { ...options };
      const filterSelection = (files) =>
        filterAssetFilesBySize(
          files,
          (rejected) => {
            globalUI.showAlert(assetSizeAlert(rejected, getAppCopy()));
          },
          options.requireAllFiles,
        );
      if (options.purpose !== "archive") {
        pickerOptions.maxFileBytes = MAX_ASSET_FILE_BYTES;
        // Mobile pickers can validate native descriptors before reading any blobs.
        pickerOptions.filterSelection = filterSelection;
      }

      const selection = await platformAdapter.selectFiles({
        options: pickerOptions,
        multiple,
        filePicker,
      });

      const selected = Array.isArray(selection)
        ? selection
        : selection
          ? [selection]
          : [];

      const files =
        options.purpose === "archive" ? selected : filterSelection(selected);
      if (files.length === 0) {
        return multiple ? [] : null;
      }

      const filesToValidate = multiple ? files : files.slice(0, 1);
      const validationResult = await validatePickedFiles({
        files: filesToValidate,
        validations,
      });

      if (!validationResult.isValid) {
        const copy = getAppCopy();
        globalUI.showAlert({
          message: formatValidationMessage(validationResult, copy),
          title: copy.errorTitle ?? "Error",
        });
        return multiple ? [] : null;
      }

      if (!upload) {
        return multiple ? files : files[0] || null;
      }

      const uploadResults = await projectService.uploadFiles(filesToValidate);
      if (multiple) {
        return files.map((file) => {
          const uploadResult =
            uploadResults.find((item) => item.file === file) || null;
          return attachUploadState({ file, uploadResult });
        });
      }

      const file = files[0] || null;
      const uploadResult =
        uploadResults.find((item) => item.file === file) ||
        uploadResults[0] ||
        null;
      return attachUploadState({ file, uploadResult });
    },
  };
};
