import { canUploadToPublisher } from "../../internal/uploadCode.js";
import { mountMobileResourceWindowLayout } from "../../internal/ui/resourcePages/mobileResourcePage.js";
import { requireProjectResolution } from "../../internal/projectResolution.js";
import { requireProjectLanguage } from "../../internal/projectLanguage.js";
import { withErrorDetails } from "../../internal/errorDetails.js";
import {
  checkProjectTemplate,
  exportProjectTemplate,
} from "../../internal/ui/projectTemplateExport.js";
import { createProjectStateStream } from "../../deps/services/shared/projectStateStream.js";
import {
  catchError,
  defer,
  EMPTY,
  firstValueFrom,
  from,
  retry,
  switchMap,
  tap,
  timer,
} from "rxjs";
import {
  formatProjectPageCopy,
  selectProjectPageCopy,
} from "./support/projectPageCopy.js";
import {
  buildProjectAnalytics,
  selectProjectAnalyticsResourceRoute,
} from "./support/projectAnalytics.js";
import { toProjectExportFileName } from "./support/projectExportFileName.js";

const ICON_VALIDATIONS = [
  {
    type: "image-min-size",
    minWidth: 512,
    minHeight: 512,
  },
];
const SCENE_TEXT_ANALYTICS_RETRY_DELAY_MS = 250;
const SCENE_TEXT_ANALYTICS_RETRY_COUNT = 2;

const beginProjectAnalyticsRefresh = (deps, { repositoryState } = {}) => {
  const { store, render } = deps;
  const analytics = buildProjectAnalytics({ repositoryState });
  const sceneIds = analytics.scenes.map((scene) => scene.id);
  const language = store.selectCurrentProject().language;
  const requestId = store.selectProjectAnalyticsRequestId() + 1;

  store.setProjectAnalyticsRequestId({ requestId });
  store.setProjectAnalytics({ analytics });
  store.setSceneTextAnalyticsStatus({
    status: sceneIds.length > 0 ? "loading" : "ready",
  });
  render();

  return {
    analytics,
    language,
    repositoryState,
    requestId,
    sceneIds,
  };
};

const loadProjectAnalytics = async (deps, request) => {
  const { projectService } = deps;

  const sceneTextStatsById = await projectService.ensureSceneTextStats({
    sceneIds: request.sceneIds,
    language: request.language,
  });
  const hasAllSceneTextStats = request.sceneIds.every(
    (sceneId) => sceneTextStatsById[sceneId]?.language === request.language,
  );
  if (!hasAllSceneTextStats) {
    throw new Error("Scene text analytics recalculation is incomplete.");
  }

  return {
    analytics: buildProjectAnalytics({
      repositoryState: request.repositoryState,
      sceneTextStatsById,
    }),
    requestId: request.requestId,
  };
};

const createProjectAnalyticsLoadStream = (deps, request) => {
  const { store } = deps;

  return defer(() => {
    if (store.selectProjectAnalyticsRequestId() !== request.requestId) {
      return EMPTY;
    }

    return from(loadProjectAnalytics(deps, request));
  }).pipe(
    retry({
      count: SCENE_TEXT_ANALYTICS_RETRY_COUNT,
      delay: (_error, retryCount) =>
        timer(SCENE_TEXT_ANALYTICS_RETRY_DELAY_MS * 2 ** (retryCount - 1)),
    }),
  );
};

const completeProjectAnalyticsRefresh = (deps, result) => {
  const { store, render } = deps;
  if (store.selectProjectAnalyticsRequestId() !== result.requestId) {
    return;
  }

  store.setProjectAnalytics({ analytics: result.analytics });
  store.setSceneTextAnalyticsStatus({ status: "ready" });
  render();
};

const failProjectAnalyticsRefresh = (deps, request) => {
  const { store, render } = deps;
  if (store.selectProjectAnalyticsRequestId() !== request.requestId) {
    return false;
  }

  store.setSceneTextAnalyticsStatus({ status: "error" });
  render();
  return true;
};

const createProjectAnalyticsRefreshStream = (deps, { repositoryState }) => {
  const request = beginProjectAnalyticsRefresh(deps, { repositoryState });
  if (request.sceneIds.length === 0) {
    return EMPTY;
  }

  return createProjectAnalyticsLoadStream(deps, request).pipe(
    tap((result) => {
      completeProjectAnalyticsRefresh(deps, result);
    }),
    catchError(() => {
      failProjectAnalyticsRefresh(deps, request);
      return EMPTY;
    }),
  );
};

// Loads the open project's details, then its analytics. The subscription ends
// with the page, so leaving the project while the details load stops the page
// from reading a project that is no longer open.
const createProjectLoadStream = (deps) => {
  const { appService, projectService, store, i18n } = deps;
  const copy = selectProjectPageCopy(i18n);

  return defer(() => projectService.getCurrentProjectInfo()).pipe(
    switchMap((projectInfo) => {
      const repositoryState = projectService.getRepositoryState();
      const projectResolution = requireProjectResolution(
        repositoryState?.project?.resolution,
        copy.projectResolutionLabel,
      );
      store.setCurrentProject({
        project: {
          ...projectInfo,
          resolution: projectResolution,
          source: appService.getCurrentProjectEntry()?.source,
        },
      });
      return createProjectAnalyticsRefreshStream(deps, { repositoryState });
    }),
  );
};

const refreshProjectAnalytics = async (
  deps,
  { repositoryState, showFailureToast = false } = {},
) => {
  const { appService, i18n } = deps;
  const request = beginProjectAnalyticsRefresh(deps, { repositoryState });
  if (request.sceneIds.length === 0) {
    return;
  }

  try {
    const result = await firstValueFrom(
      createProjectAnalyticsLoadStream(deps, request),
      { defaultValue: undefined },
    );
    if (result) {
      completeProjectAnalyticsRefresh(deps, result);
    }
  } catch {
    const isCurrentRequest = failProjectAnalyticsRefresh(deps, request);
    if (isCurrentRequest && showFailureToast) {
      const copy = selectProjectPageCopy(i18n);
      appService.showToast({
        message: copy.failedCalculateSceneTextAnalytics,
      });
    }
  }
};

export const handleBeforeMount = (deps) => {
  const { appService, projectService, store, uiConfig } = deps;
  store.setPlatform({ platform: appService.getPlatform() });
  store.setUiConfig({ uiConfig });
  store.setCurrentProject({
    project: {
      source: appService.getCurrentProjectEntry()?.source,
    },
  });

  const projectLoadSubscription = createProjectLoadStream(deps).subscribe();
  const analyticsSubscription = createProjectStateStream({
    projectService,
    emitCurrent: false,
  })
    .pipe(
      switchMap(({ repositoryState }) =>
        createProjectAnalyticsRefreshStream(deps, { repositoryState }),
      ),
    )
    .subscribe();
  const cleanupWindowLayout = mountMobileResourceWindowLayout(deps);

  return () => {
    store.setProjectAnalyticsRequestId({
      requestId: store.selectProjectAnalyticsRequestId() + 1,
    });
    projectLoadSubscription.unsubscribe();
    analyticsSubscription.unsubscribe();
    cleanupWindowLayout?.();
  };
};

const getActionMenuPosition = (event) => {
  const rect = event.currentTarget?.getBoundingClientRect?.();
  return {
    x: event.clientX || rect?.right || 0,
    y: rect?.bottom || event.clientY || 0,
  };
};

// A local project on Android and iOS can be exported as a zip of its source
// folder, which project import accepts.
const canExportNativeProject = (appService) => {
  const platform = appService.getPlatform();
  return (
    (platform === "android" || platform === "ios") &&
    appService.getCurrentProjectEntry()?.source === "local"
  );
};

const exportCurrentNativeProject = async (deps) => {
  const { appService, projectService, store, render, i18n } = deps;
  const copy = selectProjectPageCopy(i18n);
  const currentProject = appService.getCurrentProjectEntry();
  const projectId = currentProject?.id ?? "";

  if (!canExportNativeProject(appService)) {
    return;
  }

  if (!projectId) {
    appService.showAlert({
      message: copy.noLocalProjectOpen,
      title: copy.warningTitle,
    });
    return;
  }

  let uri;
  try {
    uri = await appService.saveFilePicker({
      title: copy.selectExportFolderTitle,
      defaultPath: toProjectExportFileName(
        store.selectCurrentProject().name,
        new Date(),
      ),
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

  store.setProjectExportLoading({ isLoading: true });
  render();

  try {
    const result = await projectService.exportProjectZip({ projectId, uri });
    store.setProjectExportLoading({ isLoading: false });
    render();
    await appService.showAlert({
      message: formatProjectPageCopy(copy.exportedProjectMessage, {
        projectName: result.name,
      }),
      title: copy.exportCompleteTitle,
    });
  } catch (error) {
    store.setProjectExportLoading({ isLoading: false });
    render();
    await appService.showAlert({
      message: withErrorDetails(
        copy.failedExportProject,
        error,
        copy.errorDetailsLabel,
      ),
      title: copy.errorTitle,
    });
  }
};

export const handleProjectActionsClick = (deps, payload) => {
  const { appService, store, render, i18n } = deps;
  const copy = selectProjectPageCopy(i18n);
  const event = payload._event;
  event.preventDefault();
  event.stopPropagation();

  const items = [];
  if (canExportNativeProject(appService)) {
    items.push({ label: copy.exportProject, type: "item", value: "export" });
  }
  const exportTemplateItem = { label: copy.exportTemplate, type: "item" };
  // The template can also go to a draft in RouteVN Publisher with an upload
  // code, on the platforms that send it from disk.
  if (canUploadToPublisher(appService.getPlatform())) {
    exportTemplateItem.items = [
      {
        label: copy.exportTemplateZipFile,
        type: "item",
        value: "exportTemplate",
      },
      {
        label: copy.exportTemplatePublisher,
        type: "item",
        value: "exportTemplatePublisher",
      },
    ];
  } else {
    exportTemplateItem.value = "exportTemplate";
  }
  items.push(exportTemplateItem);
  store.openProjectActionMenu({ ...getActionMenuPosition(event), items });
  render();
};

export const handleProjectActionMenuClose = (deps) => {
  const { store, render } = deps;
  if (!store.selectIsProjectActionMenuOpen()) {
    return;
  }

  store.closeProjectActionMenu();
  render();
};

// A project a template can't hold is refused, as Export as template refuses
// it, before the upload dialog asks for a code.
const openTemplatePublisherUpload = async (deps) => {
  const { appService, projectService, store, render, i18n } = deps;
  const { name, description } = store.selectCurrentProject();
  const template = await checkProjectTemplate({
    appService,
    projectService,
    i18n,
    name,
    description,
  });
  if (!template) return;
  store.openPublisherUpload();
  render();
};

export const handleProjectActionMenuClickItem = async (deps, payload) => {
  const { store, render } = deps;
  const item = payload._event.detail.item || payload._event.detail;

  store.closeProjectActionMenu();
  render();

  if (item?.value === "export") {
    await exportCurrentNativeProject(deps);
  }
  if (item?.value === "exportTemplate") {
    const { appService, projectService, i18n } = deps;
    const project = store.selectCurrentProject();
    await exportProjectTemplate({
      appService,
      projectService,
      i18n,
      name: project.name,
      description: project.description,
    });
  }
  if (item?.value === "exportTemplatePublisher") {
    await openTemplatePublisherUpload(deps);
  }
};

export const handlePublisherUploadClose = (deps) => {
  const { store, render } = deps;
  store.closePublisherUpload();
  render();
};

export const handleEditButtonClick = (deps) => {
  const { store, render, refs } = deps;
  store.openEditDialog();
  render();

  const { editForm } = refs;
  const editDefaultValues = store.selectEditDefaultValues();
  editForm.reset();
  editForm.setValues({ values: editDefaultValues });
};

export const handleEditDialogClose = (deps) => {
  const { store, render } = deps;
  store.closeEditDialog();
  render();
};

export const handleEditFormAction = async (deps, payload) => {
  const { appService, projectService, store, render, subject, i18n } = deps;
  const copy = selectProjectPageCopy(i18n);
  const { actionId, values } = payload._event.detail;
  if (actionId !== "submit") {
    return;
  }

  const name = values?.name?.trim();
  if (!name) {
    appService.showAlert({
      message: copy.projectNameRequired,
      title: copy.warningTitle,
    });
    return;
  }

  const currentProject = appService.getCurrentProjectEntry();
  if (!currentProject.id || currentProject.source !== "local") {
    store.closeEditDialog();
    render();
    return;
  }

  const patch = {
    name,
    description: values?.description ?? "",
    language: requireProjectLanguage(values?.language),
    iconFileId: store.selectEditIconFileId(),
  };

  const nextProjectInfo = await projectService.updateCurrentProjectInfo(patch);
  appService.updateCachedProject(currentProject.id, nextProjectInfo);

  store.setCurrentProject({
    project: {
      ...store.selectCurrentProject(),
      ...nextProjectInfo,
    },
  });
  store.closeEditDialog();
  subject.dispatch("project-image-update");
  await refreshProjectAnalytics(deps, {
    repositoryState: projectService.getRepositoryState(),
    showFailureToast: true,
  });
};

export const handleSceneTextAnalyticsRetry = async (deps) => {
  const { projectService } = deps;
  await refreshProjectAnalytics(deps, {
    repositoryState: projectService.getRepositoryState(),
    showFailureToast: true,
  });
};

export const handleEditDialogIconClick = async (deps) => {
  const { appService, render, store, i18n } = deps;
  const copy = selectProjectPageCopy(i18n);
  let file;

  try {
    file = await appService.pickFiles({
      accept: "image/*",
      multiple: false,
      validations: ICON_VALIDATIONS,
    });
  } catch {
    appService.showAlert({
      message: copy.failedSelectProjectIcon,
      title: copy.errorTitle,
    });
    return;
  }

  if (!file) {
    return;
  }

  store.openEditIconCropDialog({ file });
  render();
};

export const handleEditIconCropDialogClose = (deps) => {
  const { render, store } = deps;
  if (!store.selectIsEditIconCropDialogOpen()) {
    return;
  }

  store.closeEditIconCropDialog();
  render();
};

export const handleEditIconCropDialogConfirm = async (deps) => {
  const { appService, projectService, refs, render, store, i18n } = deps;
  const copy = selectProjectPageCopy(i18n);

  let croppedFile;
  try {
    croppedFile = await refs.editIconCropDialog?.getCroppedFile?.();
    if (!croppedFile) {
      throw new Error(copy.projectIconCropNotReady);
    }
  } catch {
    appService.showAlert({
      message: copy.failedCropProjectIcon,
      title: copy.errorTitle,
    });
    return;
  }

  let uploadResult;
  try {
    const uploadResults = await projectService.uploadFiles([croppedFile], {
      skipImageThumbnail: true,
    });
    uploadResult = uploadResults?.[0];
  } catch {
    uploadResult = undefined;
  }

  if (!uploadResult?.fileId) {
    appService.showAlert({
      message: copy.failedUploadProjectIcon,
      title: copy.errorTitle,
    });
    return;
  }

  store.setEditIconFileId({ iconFileId: uploadResult.fileId });
  store.closeEditIconCropDialog();
  render();
};

export const handleBackToProjects = async (deps) => {
  const { appService } = deps;
  appService.backToProjects();
};

export const handleBackButtonKeyDown = (deps, payload) => {
  const event = payload._event;
  if (event.key !== "Enter" && event.key !== " ") {
    return;
  }

  event.preventDefault();
  handleBackToProjects(deps);
};

const navigateFromAnalyticsLink = (deps, currentTarget) => {
  const { appService } = deps;
  const { resourceKey, characterId, sceneId } = currentTarget.dataset;
  const currentPayload = appService.getPayload();

  if (resourceKey) {
    const route = selectProjectAnalyticsResourceRoute({ resourceKey });
    if (route) {
      appService.navigate(route, currentPayload);
    }
    return;
  }

  if (characterId) {
    appService.navigate("/project/character-sprites", {
      ...currentPayload,
      characterId,
    });
    return;
  }

  if (sceneId) {
    const nextPayload = {
      ...currentPayload,
      s: sceneId,
    };
    delete nextPayload.sceneId;
    appService.navigate("/project/scene-editor", nextPayload);
  }
};

export const handleAnalyticsLinkClick = (deps, payload) => {
  navigateFromAnalyticsLink(deps, payload._event.currentTarget);
};

export const handleAnalyticsLinkKeyDown = (deps, payload) => {
  const event = payload._event;
  if (event.key !== "Enter" && event.key !== " ") {
    return;
  }

  event.preventDefault();
  navigateFromAnalyticsLink(deps, event.currentTarget);
};
