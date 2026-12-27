import {
  clearAuthenticatedSession,
  getAuthenticatedSession,
  getPersistedAuthenticatedUser,
  mapApiUserToAuthUser,
} from "../../deps/services/shared/authSession.js";
import {
  getIncompatibleProjectOpenMessage,
  getProjectOpenErrorMessage,
  isIncompatibleProjectOpenError,
} from "../../internal/projectOpenErrors.js";
import {
  CUSTOM_PROJECT_RESOLUTION_PRESET,
  resolveProjectResolution,
} from "../../internal/projectResolution.js";
import { createProjectRoutePayload } from "../../internal/localProjectRoute.js";
import { withErrorDetails } from "../../internal/errorDetails.js";
import { isProjectFolderNotEmptyError } from "../../internal/projectInitialization.js";
import { parseProjectImportUrl } from "../../internal/projectImportUrl.js";
import { getProjectImportErrorMessage } from "../../internal/projectImportErrors.js";
import { ROUTEVN_CONTACT_URL } from "../../internal/routevnUrls.js";
import { resolveUpdatesEnabled } from "../../internal/updates.js";
import { readTestCrashKind } from "../../internal/testCrashes.js";
import {
  createFileProjectTemplate,
  isBundledProjectTemplate,
  isFileProjectTemplate,
} from "../../internal/projectTemplates.js";
import {
  getProjectTemplateDownloadErrorMessage,
  getProjectTemplateFileErrorMessage,
} from "../../internal/projectTemplateErrors.js";
import { createProjectImportProgressView } from "../../internal/projectImportProgress.js";
import {
  activateAppLocale,
  DEFAULT_APP_LOCALE,
  resolveAppLocale,
} from "../../internal/ui/appLocale.js";
import {
  canExportProjectSource,
  createExportSourceMenuItem,
  exportProjectSource,
} from "../../internal/ui/projectSourceExport.js";
import {
  ensureProjectFolder,
  reconnectProjectFolder,
} from "./support/projectFolderSetupFlow.js";
import { openNewsPost } from "../../internal/ui/newsPosts.js";
import { mountNewsAnnouncement } from "./support/newsAnnouncement.js";
import { selectProjectsPageCopy } from "./support/projectsPageCopy.js";
import {
  getImportDestinationError,
  importProjectArchive,
  importProjectFromFolder,
  importProjectFromLocal,
  importProjectFromUrl,
  pickImportDestinationFolder,
  pickProjectArchive,
  PROJECT_IMPORT_PICK_TYPE,
  resumeProjectImport,
} from "./support/projectImportFlows.js";
import {
  getInlineStartX,
  getInlineEndX,
} from "../../internal/textDirection.js";

const mapCloudProject = (project, copy) => {
  const projectId = project?.id;
  const name = project?.name ?? copy.untitledProject;
  const role = project?.role ?? "member";
  const roleLabel =
    role === "owner"
      ? copy.roleOwner
      : role === "member"
        ? copy.roleMember
        : role;
  const description = project?.data?.description ?? "";
  const memberCount = Array.isArray(project?.members)
    ? project.members.length
    : 0;
  const updated = Number.isFinite(project?.updated) ? project.updated : 0;
  const created = Number.isFinite(project?.created) ? project.created : 0;

  return {
    id: projectId,
    name,
    role: roleLabel,
    description,
    memberCount,
    updated,
    created,
  };
};

const loadCloudProjects = async ({
  appService,
  apiService,
  store,
  authToken,
  copy,
}) => {
  const profile = await apiService.getProfile({ authToken });
  const profileUser = profile?.user;

  if (!profileUser || typeof profileUser !== "object") {
    store.setCloudProjects({ projects: [] });
    return;
  }

  const mappedUser = mapApiUserToAuthUser(profileUser);
  appService.setUserConfig("auth.user", mappedUser);
  store.setAuthUser({ user: mappedUser });

  const mappedCloudProjects = Array.isArray(profileUser.projects)
    ? profileUser.projects.map((project) => mapCloudProject(project, copy))
    : [];
  store.setCloudProjects({ projects: mappedCloudProjects });
};

// Keeps the page busy while `run` does what the user started. It may wait for a
// system file picker, or end in an alert, with no dialog of the page open. A
// big announcement that opened then would be closed unread by that alert.
const runTask = async ({ store }, run) => {
  store.startTask();
  try {
    return await run();
  } finally {
    store.endTask();
  }
};

export const handleAfterMount = async (deps) => {
  const { appService, apiService, store, render, locale } = deps;
  // Taken while the page mounts: the app drops a pick no page has taken by then.
  const interruptedImportPick = appService.takeInterruptedPick?.(
    PROJECT_IMPORT_PICK_TYPE,
  );
  const activeLocale = await activateAppLocale({
    appService,
    localeService: locale,
    locale: resolveAppLocale({ appService, localeService: locale }),
    persist: false,
  });
  store.setCurrentLocale({ locale: activeLocale });
  const copy = selectProjectsPageCopy(deps.i18n);
  const platform = appService.getPlatform();
  const showCloudProjects = store.selectShowCloudProjects();
  store.setPlatform({ platform: platform });
  store.setAppVersion({ version: appService.getAppVersion() });
  const authUser = getPersistedAuthenticatedUser(appService);
  const cloudSession = getAuthenticatedSession(appService);
  store.setAuthUser({ user: authUser });
  store.setCloudProjects({ projects: [] });

  const projectsPromise = appService.loadAllProjects();
  const cloudProjectsPromise =
    showCloudProjects && cloudSession
      ? loadCloudProjects({
          appService,
          apiService,
          store,
          authToken: cloudSession.authToken,
          copy,
        }).catch(() => {
          appService.showAlert({
            message: copy.failedLoadCloudProjects,
          });
        })
      : Promise.resolve();

  try {
    const projects = await projectsPromise;
    store.setProjects({ projects });
  } catch {
    store.setProjectsLoading({ loading: false });
    appService.showToast({
      message: copy.failedLoadProjects,
    });
  }
  await cloudProjectsPromise;
  render();
  await runTask(deps, async () => {
    if (interruptedImportPick) {
      await resumeProjectImport(deps, interruptedImportPick);
    }
    await reconnectProjectFolder(deps);
  });
};

const openNews = ({ store, render }, { postId } = {}) => {
  store.openNewsDialog({ postId });
  render();
};

export const handleNewsButtonClick = (deps) => {
  openNews(deps);
};

export const handleNewsCardOpenPost = (deps, payload) => {
  const { postId } = payload._event.detail;
  openNews(deps, { postId });
};

export const handleNewsDialogClose = ({ store, render }) => {
  store.closeNewsDialog();
  render();
};

export const handleBeforeMount = (deps) => {
  const { appService, props, store, uiConfig } = deps;
  store.setUiConfig({ uiConfig });
  store.setCurrentTheme({
    theme: appService.getTheme(),
  });

  const cachedProjects = appService.getCachedProjects();
  if (cachedProjects !== undefined) {
    store.setProjects({ projects: cachedProjects });
  }

  return mountNewsAnnouncement(deps, {
    isBusy: () => props.isHelpOpen === true || store.selectIsBusy(),
    openPost: ({ postId }) =>
      openNewsPost(
        { appService, openReader: (options) => openNews(deps, options) },
        { postId },
      ),
  });
};

const getProjectIdFromEvent = (event) => {
  return event?.currentTarget?.dataset?.projectId ?? "";
};

const getProjectPathFromEvent = (event) => {
  const encodedProjectPath = event?.currentTarget?.dataset?.projectPath ?? "";
  return encodedProjectPath ? decodeURIComponent(encodedProjectPath) : "";
};

const navigateToProjectRoute = async (
  { appService, projectService, store, i18n },
  { projectId, projectPath, path } = {},
) => {
  const copy = selectProjectsPageCopy(i18n);
  if (!projectId) {
    appService.showAlert({
      message: copy.invalidProjectEntryImportAgain,
    });
    return;
  }

  const projects = store.selectProjects();
  const project = projectPath
    ? projects.find((entry) => entry?.projectPath === projectPath)
    : projects.find((entry) => entry?.id === projectId);

  store.setOpeningProject({ isOpening: true });
  try {
    if (projectPath) {
      await projectService.ensureProjectCompatibleByPath(
        projectPath,
        projectId,
      );
    } else {
      await projectService.ensureProjectCompatibleById(projectId);
    }
  } catch (error) {
    store.setOpeningProject({ isOpening: false });
    if (isIncompatibleProjectOpenError(error)) {
      await appService.showAlert({
        title: copy.incompatibleProjectTitle,
        message: getIncompatibleProjectOpenMessage(error, i18n.appPage),
        status: "error",
      });
      return;
    }

    appService.showAlert({
      message: getProjectOpenErrorMessage(error, i18n.appPage),
    });
    return;
  }

  if (project) {
    appService.setCurrentProjectEntry(project);
  }

  const currentHistoryState = appService.getHistoryState?.() ?? {};
  const historyMode = currentHistoryState.preserveProjectsEntryOnProjectOpen
    ? "push"
    : "replace";
  appService.navigate(
    path,
    createProjectRoutePayload({ projectId, projectPath }),
    { historyMode },
  );
};

const createProjectFromValues = async (deps, values = {}) => {
  const { appService, render, store, i18n } = deps;
  const copy = selectProjectsPageCopy(i18n);
  const platform = appService.getPlatform();

  try {
    const name = values.name ?? "";
    const description = values.description ?? "";
    const language = values.language;
    const iconFile = values.iconFile;
    const template = values.template;
    const isBundledTemplate = isBundledProjectTemplate(template);
    const isFileTemplate = isFileProjectTemplate(template);
    const resolution = values.resolution;
    const resolutionWidth = values.resolutionWidth;
    const resolutionHeight = values.resolutionHeight;
    const projectPath = values.projectPath ?? "";

    if (name === "_TEST_FILE_PERMISSIONS_") {
      window.location.href = "/test-permissions.html";
      return;
    }

    const testCrashKind = readTestCrashKind(name);
    if (testCrashKind && (await appService.triggerTestCrash(testCrashKind))) {
      return;
    }

    if (!name || (platform === "tauri" && !projectPath)) {
      let message = copy.fillRequiredFields;
      if (!name) {
        message = copy.projectNameRequiredAlert;
      } else if (platform === "tauri" && !projectPath) {
        message = copy.projectLocationRequiredAlert;
      }

      appService.showAlert({ message: message });
      return;
    }

    // A store template is made for its own resolution, so none is chosen.
    const projectResolution = isBundledTemplate
      ? resolveProjectResolution({
          preset: resolution,
          width: resolutionWidth,
          height: resolutionHeight,
        })
      : undefined;

    if (isBundledTemplate && !projectResolution) {
      if (resolution === CUSTOM_PROJECT_RESOLUTION_PRESET) {
        if (!resolutionWidth) {
          appService.showAlert({ message: copy.resolutionWidthRequired });
          return;
        }

        if (!resolutionHeight) {
          appService.showAlert({ message: copy.resolutionHeightRequired });
          return;
        }

        appService.showAlert({
          message: copy.resolutionInvalidDimensions,
        });
        return;
      }

      appService.showAlert({ message: copy.projectResolutionInvalid });
      return;
    }

    store.closeCreateDialog();
    render();

    const progressDialog = appService.showProgressDialog({
      title: copy.creatingProjectTitle,
      message: copy.creatingProjectMessage,
      progress: {},
    });

    let newProject;
    let creationError;
    let templateError;
    try {
      await progressDialog.waitForPaint();
      // A store template is downloaded, and a template file read, and
      // checked whole before the project is created, so a template that
      // fails creates nothing.
      let projectTemplate = template.id;
      if (!isBundledTemplate) {
        const onProgress = (event) =>
          progressDialog.update(
            createProjectImportProgressView({
              copy,
              dateTime: i18n.dateTime,
              event,
            }),
          );
        progressDialog.update({
          status: isFileTemplate
            ? copy.importPreparingStatus
            : copy.importConnectingStatus,
          progress: {},
        });
        try {
          projectTemplate = isFileTemplate
            ? await appService.readProjectTemplateFile({
                file: template.file,
                onProgress,
              })
            : await appService.downloadProjectTemplate({
                templateId: template.id,
                onProgress,
              });
          progressDialog.update({
            status: copy.importFinishingStatus,
            progress: {},
          });
        } catch (error) {
          templateError = error;
        }
      }
      if (!templateError) {
        newProject = await appService.createNewProject({
          name,
          description,
          language,
          iconFile,
          projectPath,
          template: projectTemplate,
          projectResolution,
        });
      }
    } catch (error) {
      creationError = error;
    } finally {
      progressDialog.close();
    }

    if (templateError) {
      store.reopenCreateDialog({
        values: { name, description, language, projectPath },
        template,
      });
      render();
      appService.showAlert({
        message: isFileTemplate
          ? getProjectTemplateFileErrorMessage(templateError, copy)
          : getProjectTemplateDownloadErrorMessage(templateError, copy),
      });
      return;
    }

    if (creationError) {
      throw creationError;
    }

    store.addProject({ project: newProject });
    render();
  } catch (error) {
    appService.showAlert({
      message: isProjectFolderNotEmptyError(error)
        ? copy.importDestinationNotEmptyMessage
        : withErrorDetails(
            copy.failedCreateProject,
            error,
            copy.errorDetailsLabel,
          ),
    });
  }
};

export const handleCreateButtonClick = async (deps) => {
  const { store, render } = deps;
  if (!(await runTask(deps, () => ensureProjectFolder(deps)))) return;
  store.openCreateDialog();
  render();
};

export const handleTemplateDialogClose = (deps) => {
  const { store, render } = deps;
  if (!store.selectIsTemplateDialogOpen()) {
    return;
  }
  store.closeTemplateDialog();
  render();
};

// The chosen template becomes the template of the form behind the templates.
export const handleTemplateSelect = (deps, payload) => {
  const { store, render } = deps;
  const { template } = payload._event.detail;
  store.closeTemplateDialog();
  store.setCreateDialogTemplate({ template });
  render();
};

const TEMPLATE_FILE_ACCEPT = ".zip,application/zip";

// Open File in the templates: a template file on this device becomes the
// form's template once its manifest is checked. Its files are read when the
// project is created.
export const handleTemplateFileOpen = async (deps) => {
  const { appService, store, render, i18n } = deps;
  const copy = selectProjectsPageCopy(i18n);
  let file;
  try {
    file = await appService.pickFiles({
      accept: TEMPLATE_FILE_ACCEPT,
      multiple: false,
    });
  } catch {
    appService.showToast({
      message: copy.failedSelectTemplateFile,
      status: "error",
    });
    return;
  }
  if (!file) return;

  let info;
  try {
    info = await appService.readProjectTemplateFileInfo({ file });
  } catch (error) {
    appService.showAlert({
      message: getProjectTemplateFileErrorMessage(error, copy),
    });
    return;
  }
  // The templates may have been closed while the file was read.
  if (!store.selectIsTemplateDialogOpen()) return;
  store.closeTemplateDialog();
  store.setCreateDialogTemplate({
    template: createFileProjectTemplate({ file, ...info }),
  });
  render();
};

// Create opens the form with the bundled template; Change in the form opens
// the templates over it.
export const handleCreateDialogTemplateChange = (deps) => {
  const { store, render } = deps;
  store.openTemplateDialog();
  render();
};

export const handleCreateDialogClose = (deps) => {
  const { store, render } = deps;
  if (!store.selectIsCreateDialogOpen()) {
    return;
  }
  store.closeCreateDialog();
  render();
};

export const handleCreateDialogSubmit = async (deps, payload) => {
  const { values } = payload._event.detail;
  await createProjectFromValues(deps, values);
};

export const handleCloudCreateButtonClick = (deps) => {
  const { appService, store, render, i18n } = deps;
  const copy = selectProjectsPageCopy(i18n);
  const cloudSession = getAuthenticatedSession(appService);
  if (!cloudSession) {
    appService.showAlert({
      message: copy.loginToCreateCloudProject,
    });
    return;
  }

  store.openCloudCreateDialog();
  render();
};

export const handleCloudCreateDialogClose = (deps) => {
  const { store, render } = deps;
  if (!store.selectIsCloudCreateDialogOpen()) {
    return;
  }
  store.closeCloudCreateDialog();
  render();
};

export const handleCloudCreateFormAction = async (deps, payload) => {
  const { appService, apiService, store, render, i18n } = deps;
  const copy = selectProjectsPageCopy(i18n);
  const detail = payload?._event?.detail || {};
  const actionId = detail.actionId;

  if (actionId === "cancel") {
    store.closeCloudCreateDialog();
    render();
    return;
  }

  if (actionId !== "create-cloud") {
    return;
  }

  const cloudSession = getAuthenticatedSession(appService);
  if (!cloudSession) {
    appService.showAlert({
      message: copy.loginToCreateCloudProject,
    });
    return;
  }

  const name = detail?.values?.name?.trim?.() || "";
  const description = detail?.values?.description?.trim?.() || "";
  if (!name) {
    appService.showAlert({ message: copy.projectNameRequiredAlert });
    return;
  }

  try {
    const result = await apiService.createProject({
      authToken: cloudSession.authToken,
      name,
      description,
    });
    const project = mapCloudProject(result?.project, copy);
    if (!project.id) {
      throw new Error("Project was created but response is invalid.");
    }

    store.addCloudProject({ project });
    store.closeCloudCreateDialog();
    render();
  } catch {
    appService.showAlert({
      message: copy.failedCreateCloudProject,
    });
  }
};

// Leaf import actions shared by the desktop Open button menu and the second
// level of the mobile Create menu. Desktop lists a local folder, a local zip
// file and a URL. On Android and iOS, "From local" asks for a folder or a zip
// file; every platform can import from a URL.
const createImportMenuItems = (copy, platform) => {
  if (platform === "tauri") {
    return [
      {
        label: copy.importFromLocalFolderMenuItem,
        type: "item",
        value: "import-folder",
      },
      {
        label: copy.importFromLocalZipMenuItem,
        type: "item",
        value: "import-zip",
      },
      {
        label: copy.importFromUrlMenuItem,
        type: "item",
        value: "import-url",
      },
    ];
  }

  return [
    {
      label: copy.importFromLocalMenuItem,
      type: "item",
      value: "import-local",
    },
    {
      label: copy.importFromUrlMenuItem,
      type: "item",
      value: "import-url",
    },
  ];
};

const runImportMenuAction = async (deps, value) => {
  const { store, render } = deps;
  if (!(await ensureProjectFolder(deps))) return;

  if (value === "import-url") {
    store.openUrlImportDialog();
    render();
    return;
  }

  if (value === "import-zip") {
    store.openZipImportDialog();
    render();
    return;
  }

  if (value === "import-folder") {
    await importProjectFromFolder(deps);
    return;
  }

  if (value === "import-local") {
    await importProjectFromLocal(deps);
  }
};

export const handleOpenButtonClick = (deps, payload) => {
  const { appService, store, render, i18n } = deps;
  const copy = selectProjectsPageCopy(i18n);
  if (appService.getPlatform() !== "tauri") {
    return;
  }

  const rect = payload._event.currentTarget.getBoundingClientRect();
  store.openImportSourceMenu({
    x: getInlineStartX(rect, appService.getDocumentDirection()),
    y: rect.bottom,
    items: createImportMenuItems(copy, appService.getPlatform()),
  });
  render();
};

export const handleImportSourceMenuClose = (deps) => {
  const { store, render } = deps;
  if (!store.selectIsImportSourceMenuOpen()) {
    return;
  }
  store.closeImportSourceMenu();
  render();
};

export const handleImportSourceMenuClickItem = async (deps, payload) => {
  const { store, render } = deps;
  const detail = payload._event.detail;
  const item = detail.item || detail;

  store.closeImportSourceMenu();
  render();

  await runTask(deps, () => runImportMenuAction(deps, item.value));
};

export const handleUrlImportDialogClose = (deps) => {
  const { store, render } = deps;
  if (!store.selectIsUrlImportDialogOpen()) {
    return;
  }
  store.closeUrlImportDialog();
  render();
};

export const handleUrlImportFormAction = async (deps, payload) => {
  const { appService, store, render, i18n } = deps;
  const copy = selectProjectsPageCopy(i18n);
  const detail = payload?._event?.detail || {};
  const actionId = detail.actionId;

  if (actionId !== "import-url") {
    return;
  }

  let url;
  try {
    url = parseProjectImportUrl(detail?.values?.url);
  } catch (error) {
    appService.showAlert({
      message: getProjectImportErrorMessage(error, copy),
    });
    return;
  }

  const destinationFolder = store.selectUrlImportDestinationFolder();
  if (appService.getPlatform() === "tauri") {
    const destinationError = await getImportDestinationError(
      deps,
      destinationFolder,
    );
    if (destinationError) {
      store.setUrlImportDestinationError({ message: destinationError });
      render();
      return;
    }
  }

  store.closeUrlImportDialog();
  render();

  await importProjectFromUrl(deps, { url, destinationFolder });
};

// Desktop URL import: the empty destination folder is picked inside the URL
// dialog. A cancelled pick keeps the previous choice.
export const handleUrlImportBrowseButtonClick = async (deps) => {
  const { store, render } = deps;

  const folder = await pickImportDestinationFolder(deps);
  if (!folder) {
    return;
  }

  store.setUrlImportDestinationFolder({ folder });
  render();
};

export const handleZipImportDialogClose = (deps) => {
  const { store, render } = deps;
  if (!store.selectIsZipImportDialogOpen()) {
    return;
  }
  store.closeZipImportDialog();
  render();
};

// Desktop zip import: the zip file and the empty destination folder are both
// picked inside the zip dialog. A cancelled pick keeps the previous choice.
export const handleZipImportArchiveBrowseButtonClick = async (deps) => {
  const { store, render } = deps;

  const archive = await pickProjectArchive(deps);
  if (!archive?.uri) {
    return;
  }

  store.setZipImportArchive({ archive });
  render();
};

export const handleZipImportDestinationBrowseButtonClick = async (deps) => {
  const { store, render } = deps;

  const folder = await pickImportDestinationFolder(deps);
  if (!folder) {
    return;
  }

  store.setZipImportDestinationFolder({ folder });
  render();
};

export const handleZipImportFormAction = async (deps, payload) => {
  const { store, render, i18n } = deps;
  const copy = selectProjectsPageCopy(i18n);
  const { actionId } = payload._event.detail;

  if (actionId !== "import-zip") {
    return;
  }

  const archive = store.selectZipImportArchive();
  const destinationFolder = store.selectZipImportDestinationFolder();
  const archiveError = archive ? undefined : copy.importZipRequiredMessage;
  const destinationError = await getImportDestinationError(
    deps,
    destinationFolder,
  );
  if (archiveError || destinationError) {
    store.setZipImportErrors({ archiveError, destinationError });
    render();
    return;
  }

  store.closeZipImportDialog();
  render();

  await importProjectArchive(deps, { archive, destinationFolder });
};

export const handleMobileCreateMenuButtonClick = (deps, payload) => {
  const { appService, store, render, i18n } = deps;
  const copy = selectProjectsPageCopy(i18n);
  const rect = payload._event.currentTarget.getBoundingClientRect();
  const platform = appService.getPlatform();
  const canImportProjects =
    platform === "tauri" || platform === "android" || platform === "ios";
  const menuPayload = {
    x: getInlineEndX(rect, appService.getDocumentDirection()),
    y: rect.bottom,
    items: [
      {
        label: copy.createProjectMenuItem,
        type: "item",
        value: "create-project",
      },
      {
        label: copy.importProjectMenuItem,
        type: "item",
        disabled: !canImportProjects,
        items: createImportMenuItems(copy, platform),
      },
    ],
  };

  store.openMobileActionMenu(menuPayload);
  render();
};

export const handleMobileActionMenuClose = (deps) => {
  const { store, render } = deps;
  if (!store.selectIsMobileActionMenuOpen()) {
    return;
  }
  store.closeMobileActionMenu();
  render();
};

export const handleMobileActionMenuClickItem = async (deps, payload) => {
  const { store, render } = deps;
  const detail = payload._event.detail;
  const item = detail.item || detail;

  store.closeMobileActionMenu();

  if (item.value === "create-project") {
    render();
    if (!(await runTask(deps, () => ensureProjectFolder(deps)))) return;
    store.openCreateDialog();
    render();
    return;
  }

  render();
  await runTask(deps, () => runImportMenuAction(deps, item.value));
};

export const handleAppVersionClick = (deps, payload) => {
  const { appService, store, render, i18n } = deps;
  const copy = selectProjectsPageCopy(i18n);
  const rect = payload._event.currentTarget.getBoundingClientRect();
  const items = [];

  if (appService.getPlatform() !== "web" && resolveUpdatesEnabled(deps)) {
    items.push({
      label: copy.checkUpdateMenuItem,
      type: "item",
      value: "check-update",
      icon: "download",
    });
  }

  items.push({
    label: copy.languageMenuItem,
    type: "item",
    value: "language",
    icon: "translate",
  });
  items.push({
    label: copy.appearanceMenuItem,
    type: "item",
    value: "appearance",
    icon: "sun",
  });
  items.push({
    label: copy.contactMenuItem,
    type: "item",
    value: "contact",
    icon: "chat",
  });

  const menuPayload = {
    x: rect.left + rect.width / 2,
    y: rect.top,
    items,
  };

  store.openAppVersionMenu(menuPayload);
  render();
};

export const handleAppVersionMenuClose = (deps) => {
  const { store, render } = deps;
  if (!store.selectIsAppVersionMenuOpen()) {
    return;
  }
  store.closeAppVersionMenu();
  render();
};

export const handleAppVersionMenuClickItem = async (deps, payload) => {
  const { appService, store, render, updaterService, locale, i18n } = deps;
  const detail = payload._event.detail;
  const item = detail.item || detail;

  store.closeAppVersionMenu();

  if (item.value === "contact") {
    appService.openUrl(ROUTEVN_CONTACT_URL);
    render();
    return;
  }

  if (item.value === "language") {
    store.openLanguageDialog({
      locale: resolveAppLocale({ appService, localeService: locale }),
    });
    render();
    return;
  }

  if (item.value === "appearance") {
    store.openAppearanceDialog({
      theme: appService.getTheme(),
    });
    render();
    return;
  }

  render();

  if (
    item.value === "check-update" &&
    appService.getPlatform() !== "web" &&
    resolveUpdatesEnabled(deps) &&
    updaterService
  ) {
    await runTask(deps, () =>
      updaterService.checkForUpdates(false, { copy: i18n?.appPage ?? {} }),
    );
  }
};

// The box under the project list switched the app to the device language.
export const handleLocaleSuggestionChange = (deps, payload) => {
  const { store, render } = deps;
  store.setCurrentLocale({ locale: payload._event.detail.locale });
  render();
};

export const handleLanguageDialogClose = (deps) => {
  const { store, render } = deps;
  if (!store.selectIsLanguageDialogOpen()) {
    return;
  }
  store.closeLanguageDialog();
  render();
};

export const handleLanguageFormAction = async (deps, payload) => {
  const { appService, store, render, i18n, locale } = deps;
  const copy = selectProjectsPageCopy(i18n);
  const detail = payload?._event?.detail || {};
  const actionId = detail.actionId;

  if (actionId !== "save-language") {
    return;
  }

  const selectedLocale = detail?.values?.locale ?? DEFAULT_APP_LOCALE;

  try {
    const activeLocale = await activateAppLocale({
      appService,
      localeService: locale,
      locale: selectedLocale,
    });
    store.setCurrentLocale({ locale: activeLocale });
    store.closeLanguageDialog();
    render();
  } catch {
    appService.showAlert({ message: copy.failedChangeLanguage });
  }
};

export const handleAppearanceDialogClose = (deps) => {
  const { store, render } = deps;
  if (!store.selectIsAppearanceDialogOpen()) {
    return;
  }
  store.closeAppearanceDialog();
  render();
};

export const handleAppearanceFormAction = (deps, payload) => {
  const { appService, store, render, i18n } = deps;
  const copy = selectProjectsPageCopy(i18n);
  const detail = payload?._event?.detail || {};
  const actionId = detail.actionId;

  if (actionId !== "save-appearance") {
    return;
  }

  try {
    const nextTheme = appService.setTheme(detail?.values?.theme);
    store.setCurrentTheme({ theme: nextTheme });
    store.closeAppearanceDialog();
    render();
  } catch {
    appService.showAlert({ message: copy.failedChangeAppearance });
  }
};

export const handleLoginButtonClick = (deps) => {
  const { appService } = deps;
  appService.navigate("/authenticate");
};

export const handleAvatarButtonClick = (deps, payload) => {
  const { store, render, i18n } = deps;
  const copy = selectProjectsPageCopy(i18n);
  const menuPayload = {
    x: payload._event.clientX,
    y: payload._event.clientY,
    items: [
      {
        label: copy.editProfileMenuItem,
        type: "item",
        value: "edit-profile",
      },
      { label: copy.settingsMenuItem, type: "item", value: "settings" },
      { label: copy.logoutMenuItem, type: "item", value: "logout" },
    ],
  };

  store.openProfileMenu(menuPayload);
  render();
};

export const handleProfileDropdownClose = (deps) => {
  const { store, render } = deps;
  if (!store.selectIsProfileMenuOpen()) {
    return;
  }
  store.closeProfileMenu();
  render();
};

export const handleEditProfileDialogClose = (deps) => {
  const { store, render } = deps;
  if (!store.selectIsProfileDialogOpen()) {
    return;
  }
  store.closeProfileDialog();
  render();
};

export const handleSettingsDialogClose = (deps) => {
  const { store, render } = deps;
  if (!store.selectIsSettingsDialogOpen()) {
    return;
  }
  store.closeSettingsDialog();
  render();
};

export const handleProfileFormAction = (deps, payload) => {
  const { store, render, appService, i18n } = deps;
  const copy = selectProjectsPageCopy(i18n);
  const detail = payload?._event?.detail || {};
  const actionId = detail.actionId;

  if (actionId === "cancel") {
    store.closeProfileDialog();
    render();
    return;
  }

  if (actionId !== "save") {
    return;
  }

  const existingUser = appService.getUserConfig("auth.user") || {};
  const email = existingUser?.email?.trim?.() || "";
  if (!email) {
    appService.showAlert({ message: copy.notLoggedIn });
    return;
  }

  const user = {
    email,
    name: detail?.values?.displayName?.trim?.() || "",
    displayColor: detail?.values?.displayColor || "#E2E8F0",
    avatar: detail?.values?.avatar?.trim?.() || "",
  };

  appService.setUserConfig("auth.user", user);
  store.setAuthUser({ user });
  store.closeProfileDialog();
  render();
};

export const handleSettingsFormAction = (deps, payload) => {
  const { store, render, appService, i18n } = deps;
  const copy = selectProjectsPageCopy(i18n);
  const detail = payload?._event?.detail || {};
  const actionId = detail.actionId;

  if (actionId === "cancel") {
    store.closeSettingsDialog();
    render();
    return;
  }

  if (actionId !== "save") {
    return;
  }

  const email = detail?.values?.email?.trim?.() || "";
  if (!email) {
    appService.showAlert({ message: copy.emailRequiredAlert });
    return;
  }

  const existingUser = appService.getUserConfig("auth.user") || {};
  const user = {
    ...existingUser,
    email,
  };

  appService.setUserConfig("auth.user", user);
  store.setAuthUser({ user });
  store.closeSettingsDialog();
  render();
};

export const handleProfileDropdownClickItem = async (deps, payload) => {
  const { store, render, appService, i18n } = deps;
  const copy = selectProjectsPageCopy(i18n);
  const detail = payload._event.detail;
  const item = detail.item || detail;

  store.closeProfileMenu();
  render();

  if (item.value === "edit-profile") {
    store.openProfileDialog();
    render();
    return;
  }

  if (item.value === "settings") {
    store.openSettingsDialog();
    render();
    return;
  }

  if (item.value === "logout") {
    const confirmed = await appService.showDialog({
      title: copy.logoutTitle,
      message: copy.logoutMessage,
      confirmText: copy.logoutConfirm,
      cancelText: copy.cancelButton,
    });

    if (!confirmed) {
      return;
    }

    clearAuthenticatedSession(appService);
    store.setAuthUser({ user: null });
    store.setCloudProjects({ projects: [] });
    render();
  }
};

export const handleProjectsClick = async (deps, payload) => {
  const projectId = getProjectIdFromEvent(payload._event);
  const projectPath = getProjectPathFromEvent(payload._event);
  return navigateToProjectRoute(deps, {
    projectId,
    projectPath,
    path: "/project",
  });
};

const openLocalProjectMenu = (deps, event, { clientX, clientY }) => {
  const { appService, store, render, i18n } = deps;
  const copy = selectProjectsPageCopy(i18n);
  const projectActionLabel =
    appService.getPlatform() === "android"
      ? copy.deleteButton
      : copy.removeButton;
  const projectId = getProjectIdFromEvent(event);
  const projectPath = getProjectPathFromEvent(event);
  if (!projectId) {
    if (!projectPath) {
      appService.showAlert({
        message: copy.invalidProjectEntryRefresh,
      });
      return;
    }

    const menuPayload = {
      x: clientX,
      y: clientY,
      scope: "local",
      projectPath,
      items: [{ label: projectActionLabel, type: "item", value: "delete" }],
    };

    store.openDropdownMenu(menuPayload);
    render();
    return;
  }

  const items = [];
  if (canExportProjectSource(appService.getPlatform())) {
    items.push(createExportSourceMenuItem(i18n));
  }
  items.push({ label: projectActionLabel, type: "item", value: "delete" });

  const menuPayload = {
    x: clientX,
    y: clientY,
    scope: "local",
    projectId: projectId,
    projectPath,
    items,
  };

  store.openDropdownMenu(menuPayload);
  render();
};

export const handleProjectContextMenu = (deps, payload) => {
  const { _event: event } = payload;
  event.preventDefault();
  openLocalProjectMenu(deps, event, event);
};

export const handleProjectLongPress = (deps, payload) => {
  const { _event: event } = payload;
  openLocalProjectMenu(deps, event, event.detail);
};

const openCloudProjectMenu = (deps, event, { clientX, clientY }) => {
  const { appService, store, render, i18n } = deps;
  const copy = selectProjectsPageCopy(i18n);
  const projectId = getProjectIdFromEvent(event);
  if (!projectId) {
    appService.showAlert({
      message: copy.invalidProjectEntryRefresh,
    });
    return;
  }

  const projects = store.selectCloudProjects();
  const project = projects.find((p) => p.id === projectId);
  if (!project) {
    return;
  }

  store.openDropdownMenu({
    x: clientX,
    y: clientY,
    scope: "cloud",
    projectId,
    items: [
      { label: copy.addMemberMenuItem, type: "item", value: "add-member" },
    ],
  });
  render();
};

export const handleCloudProjectContextMenu = (deps, payload) => {
  const { _event: event } = payload;
  event.preventDefault();
  openCloudProjectMenu(deps, event, event);
};

export const handleCloudProjectLongPress = (deps, payload) => {
  const { _event: event } = payload;
  openCloudProjectMenu(deps, event, event.detail);
};

export const handleDropdownMenuClose = (deps) => {
  const { store, render } = deps;
  if (!store.selectIsProjectDropdownMenuOpen()) {
    return;
  }
  store.closeDropdownMenu();
  render();
};

export const handleDeleteDialogClose = (deps) => {
  const { store, render } = deps;
  if (!store.selectIsDeleteDialogOpen()) {
    return;
  }
  store.closeDeleteDialog();
  render();
};

export const handleAddMemberDialogClose = (deps) => {
  const { store, render } = deps;
  if (!store.selectIsAddMemberDialogOpen()) {
    return;
  }
  store.closeAddMemberDialog();
  render();
};

export const handleAddMemberFormAction = async (deps, payload) => {
  const { appService, apiService, store, render, i18n } = deps;
  const copy = selectProjectsPageCopy(i18n);
  const detail = payload?._event?.detail || {};
  const actionId = detail.actionId;

  if (actionId === "cancel") {
    store.closeAddMemberDialog();
    render();
    return;
  }

  if (actionId !== "submit-add-member") {
    return;
  }

  const cloudSession = getAuthenticatedSession(appService);
  if (!cloudSession) {
    appService.showAlert({ message: copy.loginToAddMember });
    return;
  }

  const projectId = store.selectAddMemberDialogProjectId();
  if (!projectId) {
    appService.showAlert({ message: copy.cloudProjectMissing });
    return;
  }

  const email = detail?.values?.email?.trim?.() || "";
  if (!email) {
    appService.showAlert({ message: copy.emailRequiredAlert });
    return;
  }

  try {
    const result = await apiService.addMembers({
      authToken: cloudSession.authToken,
      projectId,
      memberEmails: [email],
    });

    const added = Number(result?.summary?.added || 0);
    const alreadyMember = Number(result?.summary?.alreadyMember || 0);
    const userNotFound = Number(result?.summary?.userNotFound || 0);
    const cannotAddOwner = Number(result?.summary?.cannotAddOwner || 0);

    if (added > 0) {
      appService.showAlert({ message: copy.memberAdded });
    } else if (alreadyMember > 0) {
      appService.showAlert({ message: copy.alreadyMember });
    } else if (userNotFound > 0) {
      appService.showAlert({ message: copy.userNotFound });
    } else if (cannotAddOwner > 0) {
      appService.showAlert({
        message: copy.cannotAddOwner,
      });
    } else {
      appService.showAlert({ message: copy.noMemberAdded });
    }

    await loadCloudProjects({
      appService,
      apiService,
      store,
      authToken: cloudSession.authToken,
      copy,
    });
    store.closeAddMemberDialog();
    render();
  } catch {
    appService.showAlert({
      message: copy.failedAddMember,
    });
  }
};

export const handleDeleteDialogConfirm = async (deps) => {
  const { appService, projectService, store, render, i18n } = deps;
  const copy = selectProjectsPageCopy(i18n);
  const isAndroid = appService.getPlatform() === "android";
  const projectId = store.selectDeleteDialogProjectId();
  const projectPath = store.selectDeleteDialogProjectPath();
  if (
    isAndroid &&
    store.selectDeleteDialogConfirmationText() !==
      copy.deleteProjectConfirmationWord
  ) {
    return;
  }
  if ((isAndroid && !projectId) || (!isAndroid && !projectId && !projectPath)) {
    store.closeDeleteDialog();
    render();
    return;
  }

  if (isAndroid) {
    try {
      await projectService.releaseProjectRuntime(projectId);
      await appService.deleteProject(projectId);
    } catch {
      appService.showAlert({
        message: copy.failedDeleteProject,
      });
      render();
      return;
    }

    store.removeProject({ projectId });
    store.closeDeleteDialog();
    render();

    try {
      await appService.removeProjectEntry(projectId);
    } catch {
      appService.showAlert({
        message: copy.failedRemoveProject,
      });
    }
    return;
  }

  try {
    if (projectId) {
      await projectService.releaseProjectRuntime(projectId);
    }

    if (projectPath) {
      await appService.removeProjectEntryByPath(projectPath);
      store.removeProject({ projectPath });
    } else {
      await appService.removeProjectEntry(projectId);
      store.removeProject({ projectId });
    }
    store.closeDeleteDialog();
  } catch {
    appService.showAlert({
      message: copy.failedRemoveProject,
    });
  }
  render();
};

export const handleDeleteConfirmationInput = (deps, payload) => {
  const { store, render } = deps;
  store.setDeleteDialogConfirmationText({
    confirmationText: payload._event.detail.value,
  });
  render();
};

export const handleDropdownMenuClickItem = async (deps, payload) => {
  const { appService, projectService, store, render, i18n } = deps;
  const detail = payload._event.detail;

  const item = detail.item || detail;
  const targetScope = store.selectDropdownMenuTargetScope();
  const projectId = store.selectDropdownMenuTargetProjectId();
  const projectPath = store.selectDropdownMenuTargetProjectPath();

  if (item.value === "add-member" && targetScope === "cloud") {
    if (!projectId) {
      store.closeDropdownMenu();
      render();
      return;
    }

    const projects = store.selectCloudProjects();
    const project = projects.find((p) => p.id === projectId);
    if (!project) {
      store.closeDropdownMenu();
      render();
      return;
    }

    store.closeDropdownMenu();
    store.openAddMemberDialog({
      projectId,
      projectName: project.name || "",
    });
    render();
    return;
  }

  if (item.value === "export" && targetScope === "local" && projectId) {
    const project = store
      .selectProjects()
      .find((projectItem) => projectItem?.id === projectId);
    store.closeDropdownMenu();
    render();
    await runTask(deps, () =>
      exportProjectSource({
        appService,
        projectService,
        i18n,
        projectId,
        projectName: project?.name,
      }),
    );
    return;
  }

  if (item.value !== "delete") {
    store.closeDropdownMenu();
    render();
    return;
  }

  if (!projectId && !projectPath) {
    store.closeDropdownMenu();
    render();
    return;
  }

  const projects = store.selectProjects();
  const project = projectPath
    ? projects.find((projectItem) => projectItem?.projectPath === projectPath)
    : projects.find((projectItem) => projectItem?.id === projectId);

  store.closeDropdownMenu();
  store.openDeleteDialog({
    projectId: projectId,
    projectPath,
    projectName: project?.name || "",
  });
  render();
};
