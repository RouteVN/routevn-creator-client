import { generateId } from "../../../internal/id.js";
import { normalizeWindowsExecutableMetadata } from "../../../internal/windowsExport.js";
import { normalizeExportFileEntries } from "./projectExportService.js";

// Android names a saved document after this type's extension unless the type
// is this generic one, so the file keeps the .exe name it was given.
export const WINDOWS_EXECUTABLE_MIME_TYPE = "application/octet-stream";

const UNAVAILABLE = {
  portableExecutable: false,
  installer: false,
  templateAvailable: false,
  installerHostSupported: false,
  installerToolAvailable: false,
};

// Windows export on the Android and iOS Creator apps. Both hosts run the
// Rust exporter behind the bridge with the Windows player template bundled
// in the app, and stream export progress through `progressClient`. They make
// the portable executable only: building an installer needs Windows tools.
export const createMobileWindowsExport = ({
  callBridge,
  progressClient,
  resolveProjectId,
  assertSafeFileId,
}) => {
  const getWindowsExportAvailability = async () => {
    let result;
    try {
      result = await callBridge("getWindowsExportAvailability", {});
    } catch {
      return UNAVAILABLE;
    }
    const available = result?.available === true;
    return {
      ...UNAVAILABLE,
      portableExecutable: available,
      templateAvailable: available,
    };
  };

  const promptWindowsExecutablePath = ({ exeName, options = {}, filePicker }) =>
    filePicker.saveFilePicker({
      title: options.title || "Save Windows Executable",
      defaultPath: `${exeName}.exe`,
      filters: [
        {
          name: options.fileTypeName ?? "Windows Executable",
          extensions: ["exe"],
        },
      ],
      mimeType: WINDOWS_EXECUTABLE_MIME_TYPE,
    });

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
    const exportId = generateId();
    const payload = {
      projectId: resolveProjectId(getCurrentReference()),
      uri: outputPath,
      exportId,
      fileEntries: normalizeExportFileEntries(fileEntries).map((fileEntry) => {
        const entry = { id: assertSafeFileId(fileEntry.id) };
        if (fileEntry.mimeType) {
          entry.mimeType = fileEntry.mimeType;
        }
        return entry;
      }),
      instructionsJson: JSON.stringify(projectData),
      title: metadata.title,
      version: metadata.version,
      applicationIdentifier: metadata.applicationIdentifier,
      iconFileId: assertSafeFileId(metadata.iconFileId),
    };
    for (const key of ["publisher", "description", "copyright"]) {
      if (metadata[key]) {
        payload[key] = metadata[key];
      }
    }

    const unsubscribe = progressClient.subscribe({
      exportId,
      onProgress: options.onProgress,
    });
    try {
      const result = await callBridge("exportWindowsExecutableToUri", payload);
      return { ...result, outputPath: result?.uri ?? outputPath };
    } finally {
      unsubscribe();
    }
  };

  return {
    getWindowsExportAvailability,
    promptWindowsExecutablePath,
    createWindowsPortableExecutableToPath,
  };
};
