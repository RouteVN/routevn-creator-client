import { withErrorDetails } from "../errorDetails.js";
import { toProjectExportFileName } from "../projectExportFileName.js";
import { formatI18nCopy } from "./i18nCopy.js";

// Android and iOS keep local projects in app storage, out of the user's
// reach, so Export source saves one as a zip of its source folder, which
// project import accepts. The desktop app keeps a project in a folder the
// user chose, and the web app has no project folder to export.
export const canExportProjectSource = (platform) =>
  platform === "android" || platform === "ios";

// The Export source item of a project's menu, on the Project page and in the
// Projects list.
export const createExportSourceMenuItem = (i18n) => ({
  label: i18n.projectPage.exportProject,
  type: "item",
  value: "export",
});

const showExportProgressDialog = ({ appService, copy }) =>
  appService.showProgressDialog({
    title: copy.exportingProject,
    progress: {},
  });

/**
 * Saves the local project `projectId` as a zip where the user chooses, then
 * says where it went. The project need not be open: native code reads it from
 * app storage. `projectName` names the suggested file. `showProgress` shows
 * that the export is running and returns `{ close }`; without it a progress
 * dialog shows.
 */
export const exportProjectSource = async ({
  appService,
  projectService,
  i18n,
  projectId,
  projectName,
  showProgress,
}) => {
  const copy = i18n.projectPage;

  let uri;
  try {
    uri = await appService.saveFilePicker({
      title: copy.selectExportFolderTitle,
      defaultPath: toProjectExportFileName(projectName, new Date()),
      filters: [{ name: copy.zipFileTypeName, extensions: ["zip"] }],
      mimeType: "application/zip",
    });
  } catch {
    appService.showAlert({
      message: copy.failedSelectExportFolder,
      title: copy.errorTitle,
    });
    return;
  }

  if (!uri) {
    return;
  }

  const progress = showProgress
    ? showProgress()
    : showExportProgressDialog({ appService, copy });

  let result;
  try {
    result = await projectService.exportProjectZip({ projectId, uri });
  } catch (error) {
    progress.close();
    await appService.showAlert({
      message: withErrorDetails(
        copy.failedExportProject,
        error,
        copy.errorDetailsLabel,
      ),
      title: copy.errorTitle,
    });
    return;
  }

  progress.close();
  await appService.showAlert({
    message: formatI18nCopy(copy.exportedProjectMessage, {
      projectName: result.name,
    }),
    title: copy.exportCompleteTitle,
  });
};
