import { normalizeExportFileMimeType } from "../bundleRuntimeAssets.js";
import {
  buildFilteredStateForExport,
  collectUsedResourcesForExport,
  constructProjectData,
} from "../project/projection.js";
import { createBundleInstructions } from "../../deps/services/shared/projectExportService.js";

// A native export's title: its platform's application name, or else the
// project's name.
export const getProjectExportTitle = ({
  projectInfo,
  applicationInfo,
} = {}) => {
  return (
    applicationInfo?.applicationName?.trim() || projectInfo?.name?.trim?.()
  );
};

// A version's project as an export takes it: the bundle instructions at the
// version's point in history, and the files they use. The Web export names
// the project with the Web platform details and uses the project's icon;
// native exports use their platform's details. An upload to RouteVN
// Publisher passes no platform, so the project's own name, icon and save
// namespace name it.
export const createVersionExportData = async ({
  appService,
  applicationInfo,
  platform,
  projectService,
  version,
} = {}) => {
  const projectInfo = await projectService.getCurrentProjectInfo();
  const repositoryState = await projectService.loadRepositoryState(
    version?.actionIndex,
  );
  const usage = collectUsedResourcesForExport(repositoryState);
  const filteredState = buildFilteredStateForExport(repositoryState, usage);
  const constructedProjectData = constructProjectData(filteredState);
  const fileEntries = usage.fileIds.map((fileId) => {
    const fileRecord = filteredState.files?.items?.[fileId];
    const normalizedMimeType = normalizeExportFileMimeType({
      mimeType: fileRecord?.mimeType,
      assetType: fileRecord?.type,
    });
    const entry = {
      fileId,
    };

    if (normalizedMimeType) {
      entry.mimeType = normalizedMimeType;
    }

    return entry;
  });

  const usesProjectIcon = platform === "web";
  const iconFileId = usesProjectIcon
    ? projectInfo.iconFileId
    : (applicationInfo?.iconFileId ?? projectInfo.iconFileId);
  if (iconFileId && !fileEntries.some((entry) => entry.fileId === iconFileId)) {
    fileEntries.push({
      fileId: iconFileId,
      mimeType: "image/png",
    });
  }

  const projectMetadata = {
    namespace:
      platform === "web"
        ? applicationInfo.applicationIdentifier
        : projectInfo.namespace,
    title:
      platform === "web"
        ? applicationInfo.applicationName.trim()
        : getProjectExportTitle({ projectInfo, applicationInfo }),
    iconFileId,
  };
  const transformedData = createBundleInstructions({
    projectData: constructedProjectData,
    bundler: {
      appVersion: appService.getAppVersion(),
    },
    project: projectMetadata,
  });

  return {
    projectInfo,
    transformedData,
    fileEntries,
  };
};
