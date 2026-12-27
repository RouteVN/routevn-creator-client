import { DEFAULT_APP_THEME, normalizeTheme } from "../../internal/theme.js";
import { APP_LOCALE_SELECT_OPTIONS } from "../../internal/ui/appLocale.js";
import { createBundledProjectTemplate } from "../../internal/projectTemplates.js";
import {
  formatProjectsPageCopy,
  selectProjectsPageCopy,
} from "./support/projectsPageCopy.js";

const selectLocalProjectKey = (project) => {
  return project?.projectPath ? project.projectPath : project?.id;
};

const createLocalProjectItemId = (project, index) => {
  if (!project?.projectPath) {
    return `projectItem${index}`;
  }

  let encodedPath = "";
  for (let i = 0; i < project.projectPath.length; i += 1) {
    encodedPath += project.projectPath
      .charCodeAt(i)
      .toString(16)
      .padStart(4, "0");
  }
  return `projectItem${encodedPath}`;
};

const encodeProjectPathAttribute = (projectPath) => {
  return projectPath ? encodeURIComponent(projectPath) : "";
};

export const createInitialState = () => ({
  isTouchMode: false,
  localTitle: "",
  cloudTitle: "",
  showCloudProjects: false,
  loginButtonText: "",
  createButtonText: "",
  createCloudButtonText: "",
  openButtonText: "",
  isLoggedIn: false,
  userEmail: "",
  userName: "",
  userDisplayColor: "#E2E8F0",
  userAvatar: "",
  avatarInitial: "U",
  isProjectsLoading: true,
  // While a chosen project is checked, just before the page leaves for it.
  isOpeningProject: false,
  // How many things the user started are running, such as an import whose
  // system file picker is open.
  runningTaskCount: 0,
  projects: [],
  cloudProjects: [],
  platform: "tauri",
  appVersion: "",
  currentLocale: "en",
  currentTheme: DEFAULT_APP_THEME,

  newsDialog: {
    isOpen: false,
    // The post it opens on, or undefined for the list.
    postId: undefined,
  },

  profileMenu: {
    isOpen: false,
    x: 0,
    y: 0,
    items: [],
  },

  mobileActionMenu: {
    isOpen: false,
    x: 0,
    y: 0,
    items: [],
  },

  importSourceMenu: {
    isOpen: false,
    x: 0,
    y: 0,
    items: [],
  },

  urlImportDialog: {
    isOpen: false,
    formKey: 0,
    defaultValues: {
      url: "",
    },
    destinationFolder: undefined,
    destinationError: undefined,
  },

  zipImportDialog: {
    isOpen: false,
    formKey: 0,
    archive: undefined,
    archiveError: undefined,
    destinationFolder: undefined,
    destinationError: undefined,
  },

  appVersionMenu: {
    isOpen: false,
    x: 0,
    y: 0,
    items: [],
  },

  languageDialog: {
    isOpen: false,
    formKey: 0,
    defaultValues: {
      locale: "en",
    },
  },

  appearanceDialog: {
    isOpen: false,
    formKey: 0,
    defaultValues: {
      theme: DEFAULT_APP_THEME,
    },
  },

  profileDialog: {
    isOpen: false,
    formKey: 0,
    defaultValues: {
      displayName: "",
      displayColor: "#E2E8F0",
      avatar: "",
    },
  },

  settingsDialog: {
    isOpen: false,
    formKey: 0,
    defaultValues: {
      email: "",
    },
  },

  dropdownMenu: {
    isOpen: false,
    x: 0,
    y: 0,
    targetScope: "local",
    targetProjectId: null,
    targetProjectPath: "",
    items: [],
  },

  deleteDialog: {
    isOpen: false,
    projectId: null,
    projectPath: "",
    projectName: "",
    confirmationText: "",
  },

  // Change in the Create Project form opens the templates over it.
  templateDialog: {
    isOpen: false,
  },

  createDialog: {
    isOpen: false,
    formKey: 0,
    defaultValues: {},
    template: createBundledProjectTemplate(),
  },

  cloudCreateDialog: {
    isOpen: false,
    formKey: 0,
    defaultValues: {
      name: "",
      description: "",
    },
  },

  addMemberDialog: {
    isOpen: false,
    projectId: null,
    projectName: "",
    formKey: 0,
    defaultValues: {
      email: "",
    },
  },
});

export const setProjects = ({ state }, { projects } = {}) => {
  state.projects = projects;
  state.isProjectsLoading = false;
};

export const setProjectsLoading = ({ state }, { loading } = {}) => {
  state.isProjectsLoading = loading;
};

export const addProject = ({ state }, { project } = {}) => {
  const projectKey = selectLocalProjectKey(project);
  if (!projectKey) {
    return;
  }

  const existingIndex = state.projects.findIndex(
    (entry) => selectLocalProjectKey(entry) === projectKey,
  );
  if (existingIndex === -1) {
    state.projects.push(project);
    return;
  }

  state.projects[existingIndex] = project;
};

export const setCloudProjects = ({ state }, { projects } = {}) => {
  state.cloudProjects = Array.isArray(projects) ? projects : [];
};

export const openNewsDialog = ({ state }, { postId } = {}) => {
  state.newsDialog.isOpen = true;
  state.newsDialog.postId = postId;
};

export const closeNewsDialog = ({ state }) => {
  state.newsDialog.isOpen = false;
};

export const setOpeningProject = ({ state }, { isOpening } = {}) => {
  state.isOpeningProject = isOpening;
};

export const startTask = ({ state }) => {
  state.runningTaskCount += 1;
};

export const endTask = ({ state }) => {
  state.runningTaskCount -= 1;
};

// Whether the page shows a dialog or menu, does what the user started, or is
// about to leave for a project.
export const selectIsBusy = ({ state }) =>
  state.isOpeningProject ||
  state.runningTaskCount > 0 ||
  Object.values(state).some((value) => value?.isOpen === true);

export const setUiConfig = ({ state }, { uiConfig } = {}) => {
  state.isTouchMode =
    uiConfig?.id === "touch" || uiConfig?.inputMode === "touch";
};

export const addCloudProject = ({ state }, { project } = {}) => {
  if (!project) {
    return;
  }
  state.cloudProjects.unshift(project);
};

export const setPlatform = ({ state }, { platform } = {}) => {
  state.platform = platform;
};

export const setAppVersion = ({ state }, { version } = {}) => {
  state.appVersion = version ?? "";
};

export const setCurrentLocale = ({ state }, { locale } = {}) => {
  state.currentLocale = locale ?? "en";
};

export const setCurrentTheme = ({ state }, { theme } = {}) => {
  state.currentTheme = normalizeTheme(theme);
};

export const setAuthUser = ({ state }, { user } = {}) => {
  const name = user?.name?.trim?.() || "";
  const email = user?.email?.trim?.() || "";
  const displayColor = user?.displayColor || "#E2E8F0";
  const avatar = user?.avatar?.trim?.() || "";
  const initialSource = name || email || "U";

  state.isLoggedIn = Boolean(email);
  state.userName = name;
  state.userEmail = email;
  state.userDisplayColor = displayColor;
  state.userAvatar = avatar;
  state.avatarInitial = initialSource[0].toUpperCase();
};

export const removeProject = ({ state }, { projectId, projectPath } = {}) => {
  state.projects = state.projects.filter((project) => {
    if (projectPath) {
      return project?.projectPath !== projectPath;
    }

    if (projectId && project?.id === projectId) {
      return false;
    }

    return true;
  });
};

export const openProfileMenu = ({ state }, { x, y, items } = {}) => {
  state.profileMenu.isOpen = true;
  state.profileMenu.x = x;
  state.profileMenu.y = y;
  state.profileMenu.items = items ?? [];
};

export const closeProfileMenu = ({ state }, _payload = {}) => {
  state.profileMenu.isOpen = false;
  state.profileMenu.x = 0;
  state.profileMenu.y = 0;
  state.profileMenu.items = [];
};

export const openProfileDialog = ({ state }, _payload = {}) => {
  state.profileDialog.isOpen = true;
  state.profileDialog.formKey += 1;
  state.profileDialog.defaultValues = {
    displayName: state.userName || "",
    displayColor: state.userDisplayColor || "#E2E8F0",
    avatar: state.userAvatar || "",
  };
};

export const closeProfileDialog = ({ state }, _payload = {}) => {
  state.profileDialog.isOpen = false;
};

export const selectIsProfileMenuOpen = ({ state }) => {
  return Boolean(state.profileMenu?.isOpen);
};

export const openMobileActionMenu = ({ state }, { x, y, items } = {}) => {
  state.mobileActionMenu.isOpen = true;
  state.mobileActionMenu.x = x;
  state.mobileActionMenu.y = y;
  state.mobileActionMenu.items = items ?? [];
};

export const closeMobileActionMenu = ({ state }, _payload = {}) => {
  state.mobileActionMenu.isOpen = false;
  state.mobileActionMenu.x = 0;
  state.mobileActionMenu.y = 0;
  state.mobileActionMenu.items = [];
};

export const selectIsMobileActionMenuOpen = ({ state }) => {
  return Boolean(state.mobileActionMenu?.isOpen);
};

export const openImportSourceMenu = ({ state }, { x, y, items } = {}) => {
  state.importSourceMenu.isOpen = true;
  state.importSourceMenu.x = x;
  state.importSourceMenu.y = y;
  state.importSourceMenu.items = Array.isArray(items) ? items : [];
};

export const closeImportSourceMenu = ({ state }, _payload = {}) => {
  state.importSourceMenu.isOpen = false;
  state.importSourceMenu.x = 0;
  state.importSourceMenu.y = 0;
  state.importSourceMenu.items = [];
};

export const selectIsImportSourceMenuOpen = ({ state }) => {
  return Boolean(state.importSourceMenu?.isOpen);
};

export const openUrlImportDialog = ({ state }, _payload = {}) => {
  state.urlImportDialog.isOpen = true;
  state.urlImportDialog.formKey += 1;
  state.urlImportDialog.defaultValues = {
    url: "",
  };
  state.urlImportDialog.destinationFolder = undefined;
  state.urlImportDialog.destinationError = undefined;
};

export const closeUrlImportDialog = ({ state }, _payload = {}) => {
  state.urlImportDialog.isOpen = false;
};

export const selectIsUrlImportDialogOpen = ({ state }) => {
  return Boolean(state.urlImportDialog?.isOpen);
};

export const setUrlImportDestinationFolder = ({ state }, { folder } = {}) => {
  state.urlImportDialog.destinationFolder = folder;
  state.urlImportDialog.destinationError = undefined;
};

export const setUrlImportDestinationError = ({ state }, { message } = {}) => {
  state.urlImportDialog.destinationError = message;
};

export const selectUrlImportDestinationFolder = ({ state }) => {
  return state.urlImportDialog.destinationFolder;
};

export const openZipImportDialog = ({ state }, _payload = {}) => {
  state.zipImportDialog.isOpen = true;
  state.zipImportDialog.formKey += 1;
  state.zipImportDialog.archive = undefined;
  state.zipImportDialog.archiveError = undefined;
  state.zipImportDialog.destinationFolder = undefined;
  state.zipImportDialog.destinationError = undefined;
};

export const closeZipImportDialog = ({ state }, _payload = {}) => {
  state.zipImportDialog.isOpen = false;
};

export const selectIsZipImportDialogOpen = ({ state }) => {
  return state.zipImportDialog.isOpen;
};

export const setZipImportArchive = ({ state }, { archive } = {}) => {
  state.zipImportDialog.archive = archive;
  state.zipImportDialog.archiveError = undefined;
};

export const setZipImportDestinationFolder = ({ state }, { folder } = {}) => {
  state.zipImportDialog.destinationFolder = folder;
  state.zipImportDialog.destinationError = undefined;
};

export const setZipImportErrors = (
  { state },
  { archiveError, destinationError } = {},
) => {
  state.zipImportDialog.archiveError = archiveError;
  state.zipImportDialog.destinationError = destinationError;
};

export const selectZipImportArchive = ({ state }) => {
  return state.zipImportDialog.archive;
};

export const selectZipImportDestinationFolder = ({ state }) => {
  return state.zipImportDialog.destinationFolder;
};

export const openAppVersionMenu = ({ state }, { x, y, items } = {}) => {
  state.appVersionMenu.isOpen = true;
  state.appVersionMenu.x = x;
  state.appVersionMenu.y = y;
  state.appVersionMenu.items = items ?? [];
};

export const closeAppVersionMenu = ({ state }, _payload = {}) => {
  state.appVersionMenu.isOpen = false;
  state.appVersionMenu.x = 0;
  state.appVersionMenu.y = 0;
  state.appVersionMenu.items = [];
};

export const selectIsAppVersionMenuOpen = ({ state }) => {
  return Boolean(state.appVersionMenu?.isOpen);
};

export const openLanguageDialog = ({ state }, { locale } = {}) => {
  state.languageDialog.isOpen = true;
  state.languageDialog.formKey += 1;
  state.languageDialog.defaultValues = {
    locale: locale ?? state.currentLocale ?? "en",
  };
};

export const closeLanguageDialog = ({ state }, _payload = {}) => {
  state.languageDialog.isOpen = false;
};

export const selectIsLanguageDialogOpen = ({ state }) => {
  return Boolean(state.languageDialog?.isOpen);
};

export const openAppearanceDialog = ({ state }, { theme } = {}) => {
  state.appearanceDialog.isOpen = true;
  state.appearanceDialog.formKey += 1;
  state.appearanceDialog.defaultValues = {
    theme: normalizeTheme(theme ?? state.currentTheme),
  };
};

export const closeAppearanceDialog = ({ state }, _payload = {}) => {
  state.appearanceDialog.isOpen = false;
};

export const selectIsAppearanceDialogOpen = ({ state }) => {
  return Boolean(state.appearanceDialog?.isOpen);
};

export const selectIsProfileDialogOpen = ({ state }) => {
  return Boolean(state.profileDialog?.isOpen);
};

export const openSettingsDialog = ({ state }, _payload = {}) => {
  state.settingsDialog.isOpen = true;
  state.settingsDialog.formKey += 1;
  state.settingsDialog.defaultValues = {
    email: state.userEmail || "",
  };
};

export const closeSettingsDialog = ({ state }, _payload = {}) => {
  state.settingsDialog.isOpen = false;
};

export const selectIsSettingsDialogOpen = ({ state }) => {
  return Boolean(state.settingsDialog?.isOpen);
};

export const selectProjects = ({ state }) => {
  return state.projects;
};

export const selectCloudProjects = ({ state }) => {
  return state.cloudProjects;
};

export const selectShowCloudProjects = ({ state }) => {
  return Boolean(state.showCloudProjects);
};

export const openCloudCreateDialog = ({ state }, _payload = {}) => {
  state.cloudCreateDialog.isOpen = true;
  state.cloudCreateDialog.formKey += 1;
  state.cloudCreateDialog.defaultValues = {
    name: "",
    description: "",
  };
};

export const closeCloudCreateDialog = ({ state }, _payload = {}) => {
  state.cloudCreateDialog.isOpen = false;
};

export const selectIsCloudCreateDialogOpen = ({ state }) => {
  return Boolean(state.cloudCreateDialog?.isOpen);
};

export const selectDropdownMenuTargetProjectId = ({ state }) => {
  return state.dropdownMenu.targetProjectId;
};

export const selectDropdownMenuTargetProjectPath = ({ state }) => {
  return state.dropdownMenu.targetProjectPath || "";
};

export const selectDropdownMenuTargetScope = ({ state }) => {
  return state.dropdownMenu.targetScope || "local";
};

export const selectIsProjectDropdownMenuOpen = ({ state }) => {
  return Boolean(state.dropdownMenu?.isOpen);
};

export const openDropdownMenu = (
  { state },
  { x, y, scope = "local", projectId, projectPath, items } = {},
) => {
  state.dropdownMenu.isOpen = true;
  state.dropdownMenu.x = x;
  state.dropdownMenu.y = y;
  state.dropdownMenu.targetScope = scope;
  state.dropdownMenu.targetProjectId = projectId;
  state.dropdownMenu.targetProjectPath = projectPath ?? "";
  state.dropdownMenu.items = Array.isArray(items) ? items : [];
};

export const closeDropdownMenu = ({ state }, _payload = {}) => {
  state.dropdownMenu.isOpen = false;
  state.dropdownMenu.x = 0;
  state.dropdownMenu.y = 0;
  state.dropdownMenu.targetScope = "local";
  state.dropdownMenu.targetProjectId = null;
  state.dropdownMenu.targetProjectPath = "";
  state.dropdownMenu.items = [];
};

export const openDeleteDialog = (
  { state },
  { projectId, projectPath, projectName = "" } = {},
) => {
  state.deleteDialog.isOpen = true;
  state.deleteDialog.projectId = projectId || null;
  state.deleteDialog.projectPath = projectPath ?? "";
  state.deleteDialog.projectName = projectName;
  state.deleteDialog.confirmationText = "";
};

export const closeDeleteDialog = ({ state }, _payload = {}) => {
  state.deleteDialog.isOpen = false;
  state.deleteDialog.projectId = null;
  state.deleteDialog.projectPath = "";
  state.deleteDialog.projectName = "";
  state.deleteDialog.confirmationText = "";
};

export const setDeleteDialogConfirmationText = (
  { state },
  { confirmationText } = {},
) => {
  state.deleteDialog.confirmationText = confirmationText ?? "";
};

export const selectDeleteDialogProjectId = ({ state }) => {
  return state.deleteDialog.projectId;
};

export const selectDeleteDialogProjectPath = ({ state }) => {
  return state.deleteDialog.projectPath || "";
};

export const selectDeleteDialogConfirmationText = ({ state }) => {
  return state.deleteDialog.confirmationText;
};

export const selectIsDeleteDialogOpen = ({ state }) => {
  return Boolean(state.deleteDialog?.isOpen);
};

export const openTemplateDialog = ({ state }, _payload = {}) => {
  state.templateDialog.isOpen = true;
};

export const closeTemplateDialog = ({ state }, _payload = {}) => {
  state.templateDialog.isOpen = false;
};

export const selectIsTemplateDialogOpen = ({ state }) => {
  return state.templateDialog.isOpen;
};

// A new form starts from the bundled template.
export const openCreateDialog = ({ state }, _payload = {}) => {
  state.createDialog.isOpen = true;
  state.createDialog.formKey += 1;
  state.createDialog.defaultValues = {};
  state.createDialog.template = createBundledProjectTemplate();
};

// The form again, with what was typed and the template chosen, after its
// template failed to download, so Create can be tried again.
export const reopenCreateDialog = ({ state }, { values, template } = {}) => {
  state.createDialog.isOpen = true;
  state.createDialog.formKey += 1;
  state.createDialog.defaultValues = values;
  state.createDialog.template = template;
};

// Choosing another template while the form is open keeps what is typed.
export const setCreateDialogTemplate = ({ state }, { template } = {}) => {
  state.createDialog.template = template;
};

export const closeCreateDialog = ({ state }, _payload = {}) => {
  state.createDialog.isOpen = false;
};

export const selectIsCreateDialogOpen = ({ state }) => {
  return Boolean(state.createDialog?.isOpen);
};

export const openAddMemberDialog = (
  { state },
  { projectId, projectName = "" } = {},
) => {
  state.addMemberDialog.isOpen = true;
  state.addMemberDialog.projectId = projectId || null;
  state.addMemberDialog.projectName = projectName;
  state.addMemberDialog.formKey += 1;
  state.addMemberDialog.defaultValues = {
    email: "",
  };
};

export const closeAddMemberDialog = ({ state }, _payload = {}) => {
  state.addMemberDialog.isOpen = false;
  state.addMemberDialog.projectId = null;
  state.addMemberDialog.projectName = "";
};

export const selectAddMemberDialogProjectId = ({ state }) => {
  return state.addMemberDialog.projectId;
};

export const selectIsAddMemberDialogOpen = ({ state }) => {
  return Boolean(state.addMemberDialog?.isOpen);
};

export const selectViewData = ({ state, i18n }) => {
  const copy = selectProjectsPageCopy(i18n);
  const isAndroidProjectDelete = state.platform === "android";
  const deleteDialogProjectName = state.deleteDialog.projectName
    ? formatProjectsPageCopy(copy.removeProjectTargetName, {
        projectName: state.deleteDialog.projectName,
      })
    : copy.removeProjectTargetFallback;
  const profileDisplayName =
    state.userName || state.userEmail || copy.profileDefaultName;
  const avatarImageSrc =
    state.userAvatar || "/public/project_logo_placeholder.png";
  const profileDialogForm = {
    title: copy.editProfileTitle,
    fields: [
      {
        name: "displayName",
        type: "input-text",
        label: copy.displayNameLabel,
      },
      {
        name: "displayColor",
        type: "color-picker",
        label: copy.displayColorLabel,
      },
      {
        name: "avatar",
        type: "input-text",
        label: copy.avatarLabel,
      },
    ],
    actions: {
      buttons: [
        {
          id: "cancel",
          variant: "se",
          label: copy.cancelButton,
        },
        {
          id: "save",
          variant: "pr",
          label: copy.saveButton,
          type: "submit",
          validate: true,
        },
      ],
    },
  };
  const settingsDialogForm = {
    title: copy.settingsTitle,
    fields: [
      {
        name: "email",
        type: "input-text",
        label: copy.emailLabel,
        required: true,
        validations: [
          {
            rule: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
            message: copy.validEmailMessage,
          },
        ],
      },
    ],
    actions: {
      buttons: [
        {
          id: "cancel",
          variant: "se",
          label: copy.cancelButton,
        },
        {
          id: "save",
          variant: "pr",
          label: copy.saveButton,
          type: "submit",
          validate: true,
        },
      ],
    },
  };
  const cloudCreateForm = {
    title: copy.createCloudProjectTitle,
    fields: [
      {
        name: "name",
        type: "input-text",
        label: copy.projectNameLabel,
        required: true,
        validations: [
          {
            rule: /^.+$/,
            message: copy.projectNameRequiredMessage,
          },
        ],
      },
      {
        name: "description",
        type: "input-text",
        label: copy.descriptionLabel,
        description: copy.optionalLabel,
      },
    ],
    actions: {
      buttons: [
        {
          id: "cancel",
          variant: "se",
          label: copy.cancelButton,
        },
        {
          id: "create-cloud",
          variant: "pr",
          label: copy.createProjectMenuItem,
          type: "submit",
          validate: true,
        },
      ],
    },
  };
  const addMemberDialogTitle = state.addMemberDialog.projectName
    ? formatProjectsPageCopy(copy.addMemberTitleWithProject, {
        projectName: state.addMemberDialog.projectName,
      })
    : copy.addMemberTitle;
  const addMemberForm = {
    title: addMemberDialogTitle,
    fields: [
      {
        name: "email",
        type: "input-text",
        label: copy.emailLabel,
        required: true,
        validations: [
          {
            rule: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
            message: copy.validEmailMessage,
          },
        ],
      },
    ],
    actions: {
      buttons: [
        {
          id: "cancel",
          variant: "se",
          label: copy.cancelButton,
        },
        {
          id: "submit-add-member",
          variant: "pr",
          label: copy.submitButton,
          type: "submit",
          validate: true,
        },
      ],
    },
  };
  const urlImportFields = [
    {
      name: "url",
      type: "input-text",
      label: copy.importUrlLabel,
      description: copy.importUrlDescription,
      required: true,
      validations: [
        {
          rule: /^.+$/,
          message: copy.importUrlRequiredMessage,
        },
      ],
    },
  ];
  // Desktop saves a zip or URL import directly in an empty folder chosen in
  // the import dialog. Mobile imports into app storage, so it has no
  // destination.
  const createImportDestinationField = (slot) => ({
    name: "destinationFolder",
    type: "slot",
    slot,
    label: copy.importDestinationLabel,
    description: copy.importDestinationDescription,
    required: true,
  });
  if (state.platform === "tauri") {
    urlImportFields.push(
      createImportDestinationField("url-import-destination"),
    );
  }
  const urlImportForm = {
    title: copy.importFromUrlTitle,
    fields: urlImportFields,
    actions: {
      buttons: [
        {
          id: "import-url",
          variant: "pr",
          label: copy.importUrlSubmitButton,
          type: "submit",
          validate: true,
        },
      ],
    },
  };
  // Desktop only: Android and iOS pick a zip straight from "From local".
  const zipImportForm = {
    title: copy.importFromZipTitle,
    fields: [
      {
        name: "archive",
        type: "slot",
        slot: "zip-import-archive",
        label: copy.importZipLabel,
        description: copy.importZipDescription,
        required: true,
      },
      createImportDestinationField("zip-import-destination"),
    ],
    actions: {
      buttons: [
        {
          id: "import-zip",
          variant: "pr",
          label: copy.importButton,
          type: "submit",
          validate: true,
        },
      ],
    },
  };
  const languageForm = {
    title: copy.languageTitle,
    fields: [
      {
        name: "locale",
        type: "select",
        label: copy.languageLabel,
        required: true,
        clearable: false,
        options: APP_LOCALE_SELECT_OPTIONS,
      },
    ],
    actions: {
      buttons: [
        {
          id: "save-language",
          variant: "pr",
          label: copy.saveButton,
          type: "submit",
          validate: true,
        },
      ],
    },
  };
  const appearanceForm = {
    title: copy.appearanceTitle,
    fields: [
      {
        name: "theme",
        type: "select",
        label: copy.themeLabel,
        required: true,
        clearable: false,
        options: [
          {
            value: "dark",
            label: copy.darkThemeName,
          },
          {
            value: "black",
            label: copy.blackThemeName,
          },
          {
            value: "light",
            label: copy.lightThemeName,
          },
          {
            value: "catppuccin-mocha",
            label: copy.catppuccinMochaThemeName,
          },
        ],
      },
    ],
    actions: {
      buttons: [
        {
          id: "save-appearance",
          variant: "pr",
          label: copy.saveButton,
          type: "submit",
          validate: true,
        },
      ],
    },
  };

  const localProjects = Array.isArray(state.projects)
    ? state.projects.map((project, index) => {
        const pathParts =
          project.projectFileDisplayPath?.split(" / ").slice(0, -1) ?? [];
        return {
          ...project,
          // Services leave an unnamed project's name empty.
          name: project.name || copy.untitledProject,
          itemId: createLocalProjectItemId(project, index),
          encodedProjectPath: encodeProjectPathAttribute(project.projectPath),
          projectFileDisplayPrefix: pathParts.slice(0, -1).join("/"),
          projectFileDisplaySuffix: pathParts.at(-1),
        };
      })
    : [];
  const cloudProjects = Array.isArray(state.cloudProjects)
    ? state.cloudProjects
    : [];
  const hasLocalProjects = localProjects.length > 0;
  const hasCloudProjects = cloudProjects.length > 0;
  const showCloudLoginHint = !state.isLoggedIn;
  const isDesktopProjectLayout =
    !state.isTouchMode &&
    state.platform !== "android" &&
    state.platform !== "ios";

  return {
    ...state,
    projects: localProjects,
    useDefaultProjectsScroll: state.platform !== "ios",
    localTitle: copy.title,
    cloudTitle: copy.cloudTitle,
    loginButtonText: copy.loginButton,
    createButtonText: copy.createButton,
    createCloudButtonText: copy.createCloudButton,
    openButtonText: copy.importButton,
    profileDisplayName,
    avatarImageSrc,
    navbarContentWidth: isDesktopProjectLayout ? "640" : "f",
    showMobileProjectActions: Boolean(state.isTouchMode),
    showProjectAccountActions: Boolean(
      state.showCloudProjects && !state.isTouchMode,
    ),
    isAndroidProjectDelete,
    deleteDialogTitle: isAndroidProjectDelete
      ? copy.deleteProjectTitle
      : copy.removeProjectTitle,
    deleteDialogMessage: formatProjectsPageCopy(
      isAndroidProjectDelete
        ? copy.deleteProjectWarning
        : copy.removeProjectMessage,
      {
        projectName: deleteDialogProjectName,
      },
    ),
    deleteDialogConfirmationLabel: copy.deleteProjectConfirmationLabel,
    deleteDialogConfirmationPlaceholder:
      copy.deleteProjectConfirmationPlaceholder,
    deleteDialogConfirmDisabled:
      isAndroidProjectDelete &&
      state.deleteDialog.confirmationText !==
        copy.deleteProjectConfirmationWord,
    deleteDialogConfirmLabel: isAndroidProjectDelete
      ? copy.deleteButton
      : copy.removeButton,
    hasLocalProjects,
    loadingMessage: copy.loadingMessage,
    localEmptyMessage:
      state.isProjectsLoading || hasLocalProjects ? "" : copy.localEmptyTitle,
    localEmptySubMessage:
      state.isProjectsLoading || hasLocalProjects
        ? ""
        : copy.localEmptyDescription,
    hasCloudProjects,
    showCloudLoginHint,
    cloudEmptyMessage: showCloudLoginHint
      ? copy.cloudLoginTitle
      : hasCloudProjects
        ? ""
        : copy.cloudEmptyTitle,
    cloudEmptySubMessage: showCloudLoginHint
      ? copy.cloudLoginDescription
      : hasCloudProjects
        ? ""
        : copy.cloudEmptyDescription,
    cloudCreateForm,
    addMemberForm,
    urlImportForm,
    urlImportDestinationDisplay:
      state.urlImportDialog.destinationFolder ?? copy.noFolderSelected,
    zipImportForm,
    zipImportArchiveDisplay:
      state.zipImportDialog.archive?.uri ?? copy.noFileSelected,
    zipImportDestinationDisplay:
      state.zipImportDialog.destinationFolder ?? copy.noFolderSelected,
    noFolderSelectedLabel: copy.noFolderSelected,
    noFileSelectedLabel: copy.noFileSelected,
    browseButtonLabel: copy.browseButton,
    languageForm,
    appearanceForm,
    profileDialogForm,
    settingsDialogForm,
  };
};
