import { createProjectServiceCore } from "../shared/projectServiceCore.js";
import { createAndroidProjectServiceAdapters } from "./projectServiceAdapters.js";
import { callAndroidBridge } from "../../clients/android/bridge.js";
import { generateId } from "../../../internal/id.js";

const ENABLE_VERBOSE_COLLAB_LOGS = false;
const ANDROID_PROJECT_EXPORT_CALLBACK = "__routeVNAndroidProjectExportResult";

let nextAndroidProjectExportRequestId = 1;
const pendingAndroidProjectExports = new Map();

const createAndroidProjectExportRequestId = () => {
  const requestId = `export-${nextAndroidProjectExportRequestId}`;
  nextAndroidProjectExportRequestId += 1;
  return requestId;
};

const ensureAndroidProjectExportCallback = () => {
  window[ANDROID_PROJECT_EXPORT_CALLBACK] = (result = {}) => {
    const requestId = result.requestId;
    const pending = pendingAndroidProjectExports.get(requestId);
    if (!pending) {
      return;
    }

    pendingAndroidProjectExports.delete(requestId);
    if (result.error) {
      pending.reject(
        new Error(result.error.message || "Failed to export project."),
      );
      return;
    }

    pending.resolve(result.export ?? null);
  };
};

const requestNativeAndroidProjectExport = ({ projectId, uri }) => {
  const requestId = createAndroidProjectExportRequestId();
  ensureAndroidProjectExportCallback();

  return new Promise((resolve, reject) => {
    pendingAndroidProjectExports.set(requestId, { resolve, reject });

    void Promise.resolve(
      callAndroidBridge("exportProjectZip", {
        requestId,
        projectId,
        uri,
      }),
    ).catch((error) => {
      pendingAndroidProjectExports.delete(requestId);
      reject(error);
    });
  });
};

export const createProjectService = ({
  router,
  db,
  filePicker,
  creatorVersion,
  errorTracker,
}) => {
  const collabLog = (level, message, meta = {}) => {
    if (!ENABLE_VERBOSE_COLLAB_LOGS && level !== "warn" && level !== "error") {
      return;
    }

    const fn =
      level === "error"
        ? console.error.bind(console)
        : level === "warn"
          ? console.warn.bind(console)
          : console.debug.bind(console);
    fn(`[routevn.collab.android] ${message}`, meta);
  };

  const { storageAdapter, fileAdapter, collabAdapter } =
    createAndroidProjectServiceAdapters({ collabLog, creatorVersion });

  const projectService = createProjectServiceCore({
    router,
    db,
    filePicker,
    idGenerator: generateId,
    now: () => Date.now(),
    collabLog,
    creatorVersion,
    storageAdapter,
    fileAdapter,
    collabAdapter,
    errorTracker,
  });

  return {
    ...projectService,

    // Saves the project as a zip to `uri`, a document from the save file
    // picker. Native code deletes the document when the export fails; until it
    // takes the document over, a failure here removes it instead.
    async exportProjectZip({ projectId, uri } = {}) {
      const targetProjectId = projectId || projectService.getEnsuredProjectId();
      try {
        if (!targetProjectId) {
          throw new Error("No project selected.");
        }
        await projectService.releaseProjectRuntime(targetProjectId);
        return await requestNativeAndroidProjectExport({
          projectId: targetProjectId,
          uri,
        });
      } catch (error) {
        try {
          await callAndroidBridge("discardPendingSaveDocument", { uri });
        } catch (discardError) {
          console.error(
            "Failed to remove the unused project zip:",
            discardError,
          );
        }
        throw error;
      } finally {
        try {
          await projectService.ensureRepository();
        } catch {
          // The page can recover on the next project operation.
        }
      }
    },
  };
};
