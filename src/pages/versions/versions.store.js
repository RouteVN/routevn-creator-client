import { canUploadToPublisher } from "../../internal/uploadCode.js";
import { ANDROID_EXPORT_RELEASED } from "../../internal/androidExport.js";
import { formatDate } from "../../internal/dates.js";
import { IOS_EXPORT_RELEASED } from "../../internal/iosExport.js";
import { formatI18nCopy } from "../../internal/ui/i18nCopy.js";
import {
  buildMobileResourcePageViewData,
  buildTabletLandscapeContentColumnStyle,
  createMobileResourcePageState,
  setMobileResourcePageUiConfigState,
  setMobileResourcePageWindowMetricsState,
} from "../../internal/ui/resourcePages/mobileResourcePage.js";
import { selectVersionsPageCopy } from "./support/versionsPageCopy.js";

const findVersionById = (versions, versionId) => {
  if (!versionId) {
    return undefined;
  }

  return (Array.isArray(versions) ? versions : []).find(
    (version) => version.id === versionId,
  );
};

const getVersionDescription = (version) => {
  return version?.description ?? version?.notes ?? "";
};

const createVersionForm = ({ isEditing, copy = {} } = {}) => ({
  title: isEditing
    ? (copy.editVersionTitle ?? "Edit Version")
    : (copy.createVersionTitle ?? "New Version"),
  fields: [
    {
      name: "name",
      type: "input-text",
      label: copy.nameLabel ?? "Name",
      description:
        copy.nameDescription ??
        "Version name can be anything, but it is recommended you use an incremental numbering system (for example 1.0.0).",
      required: true,
    },
    {
      name: "description",
      type: "input-textarea",
      label: copy.descriptionLabel ?? "Description",
    },
  ],
  actions: {
    buttons: [
      {
        id: "submit",
        variant: "pr",
        validate: true,
        label: isEditing
          ? (copy.updateVersionButton ?? "Update")
          : (copy.createVersionButton ?? "New Version"),
      },
    ],
  },
});

const createDropdownMenuItems = (copy = {}) => [
  { label: copy.editMenuItem ?? "Edit", type: "item", value: "edit" },
  { label: copy.deleteMenuItem ?? "Delete", type: "item", value: "delete" },
];

const formatConfirmationValue = (value) => String(value ?? "").trim();

// A Windows export that also offers the installer names neither format.
const getExportConfirmationTitle = (exportType, copy, offersInstaller) => {
  if (exportType === "windows-executable") {
    if (offersInstaller) return copy.confirmWindowsExportTitle;
    return (
      copy.confirmWindowsExecutableExportTitle ?? "Confirm Windows EXE Export"
    );
  }
  if (exportType === "macos-application") {
    return copy.confirmMacosExportTitle ?? "Confirm macOS App Export";
  }
  if (exportType === "android-apk") return copy.confirmAndroidExportTitle;
  if (exportType === "ios-application") return copy.confirmIosExportTitle;
  return copy.confirmWebExportTitle ?? "Confirm Web Export";
};

const getExportConfirmationButtonLabel = (exportType, copy) => {
  if (exportType === "windows-executable") {
    return copy.exportWindowsExecutableButton ?? "Export Windows EXE (Beta)";
  }
  if (exportType === "macos-application") {
    return copy.exportMacosApplicationButton ?? "Export macOS App (Beta)";
  }
  if (exportType === "android-apk") return copy.exportAndroidButton;
  if (exportType === "ios-application") return copy.exportIosApplicationButton;
  return copy.exportWebButton ?? "Export Web";
};

const NOTARIZED = "formValues.signing == 'notarized'";
const NOT_NOTARIZED = "formValues.signing != 'notarized'";

// The team that signs a notarized game. Xcode is only checked once Notarized
// is chosen, so the teams may not be known yet.
const createMacosTeamField = (copy, { status, teams }) => {
  const field =
    status === "ready"
      ? createAppleTeamField(copy, teams)
      : { type: "read-only-text", content: copy.macosCheckingXcode };
  field.$when = NOTARIZED;
  return field;
};

const createMacosExportForm = (copy, notarization) => ({
  fields: [
    {
      type: "row",
      fields: [
        {
          name: "version",
          type: "input-text",
          label: copy.macosExportVersionLabel ?? "Version",
          tooltip: {
            content:
              copy.macosExportVersionDescription ??
              "Version shown in Finder and About. Use three numeric components, for example 1.2.0",
          },
          required: true,
        },
        {
          name: "buildNumber",
          type: "input-text",
          label: copy.macosExportBuildNumberLabel ?? "Build Number",
          tooltip: {
            content:
              copy.macosExportBuildNumberDescription ??
              "Positive integer identifying this build. Enter it manually for each export.",
          },
          required: true,
        },
      ],
    },
    {
      name: "signing",
      type: "segmented-control",
      label: copy.androidSigningLabel,
      tooltip: { content: copy.macosSigningDescription },
      clearable: false,
      options: [
        { value: "unnotarized", label: copy.macosNotNotarizedOption },
        { value: "notarized", label: copy.macosNotarizedOption },
      ],
    },
    {
      $when: NOT_NOTARIZED,
      type: "read-only-text",
      content: copy.macosNotNotarizedNotice,
    },
    {
      $when: NOTARIZED,
      type: "read-only-text",
      content: copy.macosNotarizedNotice,
    },
    createMacosTeamField(copy, notarization),
  ],
  actions: {
    layout: "",
    buttons: [
      {
        id: "submit",
        variant: "pr",
        validate: true,
        label: copy.exportMacosApplicationButton ?? "Export macOS App (Beta)",
      },
    ],
  },
});

// Rettangoli forms evaluate `$when` against the current values as
// `formValues`. Without a Format field, the export is an APK.
const APK = "formValues.format != 'aab'";
const BUNDLE = "formValues.format == 'aab'";

// APK or App Bundle, for a host that signs and has the bundle template. A
// bundle is for Google Play, which needs it signed with the upload key.
const createAndroidFormatField = (copy) => ({
  name: "format",
  type: "segmented-control",
  label: copy.androidFormatLabel,
  tooltip: { content: copy.androidFormatTooltip },
  clearable: false,
  options: [
    { value: "apk", label: copy.androidApkFormatOption },
    { value: "aab", label: copy.androidBundleFormatOption },
  ],
});

// Signed or Unsigned for an APK, on a host that can sign. The key is the
// project's; a game without one gets a new key at its first signed export.
const getAndroidSigningNotice = (copy, signing) => {
  if (signing.currentKey) return copy.androidSignedWithKeyNotice;
  if (signing.currentKeyUnusable) return copy.androidSigningKeyUnusable;
  return copy.androidNewKeyNotice;
};

const createAndroidSigningFields = (copy, signing) => [
  {
    $when: APK,
    name: "signing",
    type: "segmented-control",
    label: copy.androidSigningLabel,
    tooltip: { content: copy.androidSigningTooltip },
    clearable: false,
    options: [
      { value: "signed", label: copy.androidSignedOption },
      { value: "unsigned", label: copy.androidUnsignedOption },
    ],
  },
  {
    $when: `${APK} && formValues.signing == 'unsigned'`,
    type: "read-only-text",
    content: copy.androidUnsignedApkNotice,
  },
  {
    $when: BUNDLE,
    type: "read-only-text",
    content: copy.androidBundleNotice,
  },
  {
    $when: `${BUNDLE} || formValues.signing == 'signed'`,
    type: "read-only-text",
    content: getAndroidSigningNotice(copy, signing),
  },
];

const createAndroidExportForm = (copy, signing, canExportBundle) => {
  const fields = [
    {
      type: "row",
      fields: [
        {
          name: "version",
          type: "input-text",
          label: copy.androidExportVersionLabel,
          tooltip: { content: copy.androidExportVersionDescription },
          required: true,
        },
        {
          name: "buildNumber",
          type: "input-text",
          label: copy.androidExportBuildNumberLabel,
          tooltip: { content: copy.androidExportBuildNumberDescription },
          required: true,
        },
      ],
    },
  ];
  if (signing.supported) {
    if (canExportBundle) fields.push(createAndroidFormatField(copy));
    fields.push(...createAndroidSigningFields(copy, signing));
  }
  return {
    fields,
    actions: {
      layout: "",
      buttons: [
        {
          id: "submit",
          variant: "pr",
          validate: true,
          label: copy.exportAndroidButton,
        },
      ],
    },
  };
};

const APP_STORE = "formValues.distribution == 'appStore'";
const DEVELOPMENT = "formValues.distribution == 'development'";

// The team Xcode signs with: one of the teams from Xcode's accounts, or a
// typed team ID when Xcode lists none.
const createAppleTeamField = (copy, teams) => {
  if (teams.length === 0) {
    return {
      name: "teamId",
      type: "input-text",
      label: copy.iosTeamIdLabel,
      tooltip: { content: copy.iosTeamIdDescription },
      required: true,
    };
  }
  return {
    name: "teamId",
    type: "select",
    label: copy.iosTeamLabel,
    tooltip: { content: copy.iosTeamDescription },
    clearable: false,
    required: true,
    options: teams.map((team) => ({
      value: team.id,
      label: formatI18nCopy(
        team.free ? copy.iosPersonalTeamOption : copy.iosTeamOption,
        { name: team.name, id: team.id },
      ),
    })),
  };
};

// The teams come from Xcode's accounts and the devices from the connected
// iPhones and iPads, read when the dialog opens.
const createIosExportForm = (copy, { teams, devices }) => ({
  fields: [
    {
      type: "row",
      fields: [
        {
          name: "version",
          type: "input-text",
          label: copy.iosExportVersionLabel,
          tooltip: { content: copy.iosExportVersionDescription },
          required: true,
        },
        {
          name: "buildNumber",
          type: "input-text",
          label: copy.iosExportBuildNumberLabel,
          tooltip: { content: copy.iosExportBuildNumberDescription },
          required: true,
        },
      ],
    },
    createAppleTeamField(copy, teams),
    {
      name: "distribution",
      type: "segmented-control",
      label: copy.iosDistributionLabel,
      clearable: false,
      options: [
        { value: "appStore", label: copy.iosAppStoreOption },
        { value: "development", label: copy.iosDevelopmentOption },
      ],
    },
    {
      $when: APP_STORE,
      type: "read-only-text",
      content: copy.iosAppStoreNotice,
    },
    {
      $when: APP_STORE,
      name: "upload",
      type: "checkbox",
      content: copy.iosUploadLabel,
    },
    {
      $when: DEVELOPMENT,
      type: "read-only-text",
      content: copy.iosDevelopmentNotice,
    },
    {
      $when: DEVELOPMENT,
      name: "deviceId",
      type: "select",
      label: copy.iosInstallOnLabel,
      tooltip: { content: copy.iosInstallOnDescription },
      // The form drops the value while App Store is chosen, so no choice
      // means not installing.
      placeholder: copy.iosDontInstallOption,
      clearable: false,
      options: [
        { value: "none", label: copy.iosDontInstallOption },
        ...devices.map((device) => ({
          value: device.id,
          label: device.model
            ? `${device.name} · ${device.model}`
            : device.name,
        })),
      ],
    },
  ],
  actions: {
    layout: "",
    buttons: [
      {
        id: "submit",
        variant: "pr",
        validate: true,
        label: copy.exportIosApplicationButton,
      },
    ],
  },
});

const buildExportConfirmationFields = (
  confirmation,
  copy,
  platformDetailsCopy,
) => {
  const applicationInfo = confirmation.applicationInfo ?? {};
  const fields = [
    {
      type: "text",
      label: copy.releaseVersionLabel ?? "Release Version",
      value: formatConfirmationValue(confirmation.versionName),
    },
    {
      type: "text",
      label: platformDetailsCopy.applicationNameLabel ?? "Application Name",
      value: formatConfirmationValue(applicationInfo.applicationName),
    },
    {
      type: "slot",
      slot: "export-confirmation-icon",
      label: platformDetailsCopy.iconLabel ?? "Icon",
    },
  ];

  fields.push({
    type: "text",
    label:
      confirmation.platform === "macos" || confirmation.platform === "ios"
        ? (platformDetailsCopy.macosApplicationIdentifierLabel ??
          "Bundle Identifier")
        : (platformDetailsCopy.applicationIdentifierLabel ??
          "Application Identifier"),
    value: formatConfirmationValue(applicationInfo.applicationIdentifier),
  });

  // TODO: Restore optional Windows release metadata in export confirmation.
  // if (confirmation.platform === "windows") {
  //   fields.push(
  //     {
  //       type: "text",
  //       label:
  //         platformDetailsCopy.windowsPublisherLabel ?? "Company / Publisher",
  //       value: formatConfirmationValue(applicationInfo.publisher),
  //     },
  //     {
  //       type: "text",
  //       label: platformDetailsCopy.descriptionLabel ?? "Description",
  //       value: formatConfirmationValue(applicationInfo.description),
  //     },
  //     {
  //       type: "text",
  //       label: platformDetailsCopy.copyrightLabel ?? "Copyright",
  //       value: formatConfirmationValue(applicationInfo.copyright),
  //     },
  //   );
  // }

  return fields;
};

export const createInitialState = () => ({
  isVersionsLoading: true,
  versions: [],
  selectedItemId: undefined,
  platform: "web",
  visualTestMode: false,
  windowsExportAvailability: {
    portableExecutable: false,
    installer: false,
    templateAvailable: false,
    installerHostSupported: false,
    installerToolAvailable: false,
  },
  androidExportAvailability: { available: false, bundleAvailable: false },
  // The open Android export's signing state: whether this host signs, and
  // the fingerprint of the project's current key, if it has one.
  // `currentKeyUnusable` is set when the project has keys but no current
  // key this Creator can sign with.
  androidSigning: {
    supported: false,
    currentKey: undefined,
    currentKeyUnusable: false,
  },
  // The Build Number of the project's last Android export under the open
  // export's application ID, when there was one.
  androidLastBuildNumber: undefined,
  macosExportAvailability: {
    application: false,
    templateAvailable: false,
    hostSupported: false,
  },
  // The open macOS export's signing choice, and what a notarized export
  // needs from Xcode: `status` is `idle` until Notarized is chosen, then
  // `loading`, then `ready` with the Apple teams that can notarize.
  macosNotarization: { signing: "unnotarized", status: "idle", teams: [] },
  // The project's games that Apple has and that are not saved yet.
  pendingMacosNotarizations: [],
  iosExportAvailability: { available: false },
  // The open iOS export's choices: the Apple teams signed in to Xcode and
  // the connected devices.
  iosExportOptions: { teams: [], devices: [] },
  // Set while an export runs its checks before its dialog opens.
  exportConfirmationPending: false,
  ...createMobileResourcePageState(),
  isVersionDialogOpen: false,
  editingVersionId: undefined,
  dropdownMenu: {
    isOpen: false,
    x: 0,
    y: 0,
    targetVersionId: undefined,
    items: [],
  },
  // The dialog that offers the platforms a version can be exported for.
  exportOptions: {
    isOpen: false,
    versionId: undefined,
  },
  exportConfirmation: {
    isOpen: false,
    exportType: undefined,
    platform: undefined,
    versionId: undefined,
    versionName: "",
    applicationInfo: undefined,
  },
  platformDetailsDialog: {
    isOpen: false,
    exportType: undefined,
    platform: undefined,
    versionId: undefined,
    applicationInfo: undefined,
  },
  // Uploading a version to RouteVN Publisher with an upload code.
  publisherUpload: {
    isOpen: false,
    version: undefined,
    applicationInfo: undefined,
  },
});

export const openPublisherUpload = (
  { state },
  { version, applicationInfo } = {},
) => {
  state.publisherUpload.isOpen = true;
  state.publisherUpload.version = version;
  state.publisherUpload.applicationInfo = applicationInfo;
};

export const closePublisherUpload = ({ state }) => {
  state.publisherUpload.isOpen = false;
};

export const openDropdownMenu = ({ state, i18n }, { x, y, versionId } = {}) => {
  const copy = selectVersionsPageCopy(i18n);
  state.dropdownMenu.isOpen = true;
  state.dropdownMenu.x = x;
  state.dropdownMenu.y = y;
  state.dropdownMenu.targetVersionId = versionId;
  state.dropdownMenu.items = createDropdownMenuItems(copy);
};

export const closeDropdownMenu = ({ state }, _payload = {}) => {
  state.dropdownMenu.isOpen = false;
  state.dropdownMenu.x = 0;
  state.dropdownMenu.y = 0;
  state.dropdownMenu.targetVersionId = undefined;
  state.dropdownMenu.items = [];
};

export const setSelectedItemId = ({ state }, { itemId } = {}) => {
  state.selectedItemId = itemId;
};

export const setAppWindowMetrics = ({ state }, { width, height } = {}) => {
  setMobileResourcePageWindowMetricsState(state, { width, height });
};

export const setUiConfig = ({ state }, { uiConfig } = {}) => {
  setMobileResourcePageUiConfigState(state, {
    uiConfig,
    clearSearchOnTouch: false,
  });
};

export const setPlatform = ({ state }, { platform } = {}) => {
  state.platform = platform ?? "web";
};

export const setVisualTestMode = ({ state }, { enabled } = {}) => {
  state.visualTestMode = !!enabled;
};

export const setWindowsExportAvailability = (
  { state },
  { availability } = {},
) => {
  state.windowsExportAvailability.portableExecutable =
    !!availability?.portableExecutable;
  state.windowsExportAvailability.installer = !!availability?.installer;
  state.windowsExportAvailability.templateAvailable =
    !!availability?.templateAvailable;
  state.windowsExportAvailability.installerHostSupported =
    !!availability?.installerHostSupported;
  state.windowsExportAvailability.installerToolAvailable =
    !!availability?.installerToolAvailable;
};

export const setAndroidExportAvailability = (
  { state },
  { availability } = {},
) => {
  state.androidExportAvailability.available = !!availability?.available;
  state.androidExportAvailability.bundleAvailable =
    !!availability?.available && !!availability?.bundleAvailable;
};

// Whether the open Android export can make an App Bundle: the host signs
// and has the bundle template.
export const selectCanExportAndroidBundle = ({ state }) =>
  state.androidSigning.supported &&
  state.androidExportAvailability.bundleAvailable;

export const setAndroidSigningStatus = (
  { state },
  { supported, currentKey, currentKeyUnusable } = {},
) => {
  state.androidSigning.supported = !!supported;
  state.androidSigning.currentKey = currentKey;
  state.androidSigning.currentKeyUnusable = !!currentKeyUnusable;
};

export const setAndroidLastBuildNumber = ({ state }, { buildNumber } = {}) => {
  state.androidLastBuildNumber = buildNumber;
};

export const selectAndroidLastBuildNumber = ({ state }) =>
  state.androidLastBuildNumber;

export const selectAndroidSigningStatus = ({ state }) => ({
  supported: state.androidSigning.supported,
  currentKey: state.androidSigning.currentKey,
  currentKeyUnusable: state.androidSigning.currentKeyUnusable,
});

export const setMacosExportAvailability = (
  { state },
  { availability } = {},
) => {
  state.macosExportAvailability.application = !!availability?.application;
  state.macosExportAvailability.templateAvailable =
    !!availability?.templateAvailable;
  state.macosExportAvailability.hostSupported = !!availability?.hostSupported;
};

export const resetMacosNotarization = ({ state }, _payload = {}) => {
  state.macosNotarization.signing = "unnotarized";
  state.macosNotarization.status = "idle";
  state.macosNotarization.teams = [];
};

export const setMacosSigning = ({ state }, { signing } = {}) => {
  state.macosNotarization.signing = signing;
};

export const setMacosNotarizationOptions = (
  { state },
  { status, teams } = {},
) => {
  state.macosNotarization.status = status;
  state.macosNotarization.teams = teams ?? [];
};

export const selectMacosNotarization = ({ state }) => state.macosNotarization;

export const setPendingMacosNotarizations = (
  { state },
  { notarizations } = {},
) => {
  state.pendingMacosNotarizations = notarizations;
};

export const selectPendingMacosNotarization = ({ state }, notarizationId) =>
  state.pendingMacosNotarizations.find(({ id }) => id === notarizationId);

export const setIosExportAvailability = ({ state }, { availability } = {}) => {
  state.iosExportAvailability.available = !!availability?.available;
};

export const setIosExportOptions = ({ state }, { teams, devices } = {}) => {
  state.iosExportOptions.teams = teams ?? [];
  state.iosExportOptions.devices = devices ?? [];
};

export const selectIosExportOptions = ({ state }) => state.iosExportOptions;

export const setExportConfirmationPending = ({ state }, { pending } = {}) => {
  state.exportConfirmationPending = pending;
};

export const selectExportConfirmationPending = ({ state }) =>
  state.exportConfirmationPending;

export const openVersionDialog = ({ state }, { versionId } = {}) => {
  state.isVersionDialogOpen = true;
  state.editingVersionId = versionId;
};

export const closeVersionDialog = ({ state }, _payload = {}) => {
  state.isVersionDialogOpen = false;
  state.editingVersionId = undefined;
};

export const openExportOptions = ({ state }, { versionId } = {}) => {
  state.exportOptions.isOpen = true;
  state.exportOptions.versionId = versionId;
};

export const closeExportOptions = ({ state }, _payload = {}) => {
  state.exportOptions.isOpen = false;
  state.exportOptions.versionId = undefined;
};

export const openExportConfirmation = (
  { state },
  { exportType, platform, versionId, versionName, applicationInfo } = {},
) => {
  state.exportConfirmation.isOpen = true;
  state.exportConfirmation.exportType = exportType;
  state.exportConfirmation.platform = platform;
  state.exportConfirmation.versionId = versionId;
  state.exportConfirmation.versionName = versionName ?? "";
  state.exportConfirmation.applicationInfo = applicationInfo;
};

export const closeExportConfirmation = ({ state }, _payload = {}) => {
  state.exportConfirmation.isOpen = false;
  state.exportConfirmation.exportType = undefined;
  state.exportConfirmation.platform = undefined;
  state.exportConfirmation.versionId = undefined;
  state.exportConfirmation.versionName = "";
  state.exportConfirmation.applicationInfo = undefined;
};

export const openPlatformDetailsDialog = (
  { state },
  { exportType, platform, versionId, applicationInfo } = {},
) => {
  state.platformDetailsDialog.isOpen = true;
  state.platformDetailsDialog.exportType = exportType;
  state.platformDetailsDialog.platform = platform;
  state.platformDetailsDialog.versionId = versionId;
  state.platformDetailsDialog.applicationInfo = applicationInfo;
};

export const closePlatformDetailsDialog = ({ state }, _payload = {}) => {
  state.platformDetailsDialog.isOpen = false;
  state.platformDetailsDialog.exportType = undefined;
  state.platformDetailsDialog.platform = undefined;
  state.platformDetailsDialog.versionId = undefined;
  state.platformDetailsDialog.applicationInfo = undefined;
};

export const selectPlatformDetailsDialog = ({ state }) => {
  return {
    exportType: state.platformDetailsDialog.exportType,
    platform: state.platformDetailsDialog.platform,
    versionId: state.platformDetailsDialog.versionId,
  };
};

export const selectDropdownMenuTargetVersionId = ({ state }) => {
  return state.dropdownMenu.targetVersionId;
};

export const selectSelectedItemId = ({ state }) => {
  return state.selectedItemId;
};

export const selectEditingVersionId = ({ state }) => {
  return state.editingVersionId;
};

export const selectExportConfirmation = ({ state }) => {
  return {
    exportType: state.exportConfirmation.exportType,
    platform: state.exportConfirmation.platform,
    versionId: state.exportConfirmation.versionId,
    versionName: state.exportConfirmation.versionName,
    applicationInfo: state.exportConfirmation.applicationInfo,
  };
};

export const selectVersions = ({ state }) => {
  return state.versions;
};

export const selectVersion = ({ state }, versionId) => {
  return findVersionById(state.versions, versionId);
};

export const selectViewData = ({ state, i18n }) => {
  const copy = selectVersionsPageCopy(i18n);
  const platformDetailsCopy = i18n?.platformDetailsPage ?? {};
  const dateTimeCopy = i18n?.dateTime;
  const selectedVersion = findVersionById(state.versions, state.selectedItemId);
  const isEditing = !!state.editingVersionId;
  const detailDescription = getVersionDescription(selectedVersion);

  const detailFields = selectedVersion
    ? [
        ...(detailDescription
          ? [
              {
                type: "description",
                value: detailDescription,
              },
            ]
          : []),
        {
          type: "text",
          label: copy.actionLabel ?? "Action",
          value:
            selectedVersion.actionIndex === undefined
              ? ""
              : String(selectedVersion.actionIndex),
        },
        {
          type: "text",
          label: copy.createdLabel ?? "Created",
          value: formatDate(selectedVersion.createdAt, dateTimeCopy),
        },
        {
          type: "slot",
          slot: "actions",
          label: copy.actionsLabel ?? "Actions",
        },
      ]
    : [];

  const versions = (state.versions ?? []).map((version) => {
    const isSelected = version.id === state.selectedItemId;

    return {
      ...version,
      description: getVersionDescription(version),
      formattedCreatedAt: formatDate(version.createdAt, dateTimeCopy),
      actionSummary: formatI18nCopy(
        copy.actionSummaryTemplate ?? "Action {actionIndex} • {createdAt}",
        {
          actionIndex: version.actionIndex,
          createdAt: formatDate(version.createdAt, dateTimeCopy),
        },
      ),
      itemBorderColor: isSelected ? "pr" : "bo",
      itemHoverBorderColor: isSelected ? "pr" : "ac",
    };
  });

  const canExportAndroidApk =
    ANDROID_EXPORT_RELEASED &&
    state.platform !== "web" &&
    state.androidExportAvailability.available;
  const canExportIosApplication =
    IOS_EXPORT_RELEASED &&
    state.platform === "tauri" &&
    state.iosExportAvailability.available;
  // Desktop always offers the executable and reports a missing template when
  // the export starts; the Android and iOS apps offer it once their bundled
  // template checks out. Only desktop builds the installer.
  const canExportWindowsExecutable =
    state.platform === "tauri" ||
    (state.platform !== "web" &&
      state.windowsExportAvailability.portableExecutable);
  const canExportWindowsInstaller =
    state.platform === "tauri" && state.windowsExportAvailability.installer;
  const canExportMacosApplication =
    (state.platform === "tauri" &&
      state.macosExportAvailability.hostSupported) ||
    state.visualTestMode;
  const pendingMacosNotarization = state.pendingMacosNotarizations.find(
    ({ versionId }) => versionId === state.selectedItemId,
  );
  const offersWindowsInstaller =
    state.exportConfirmation.exportType === "windows-executable" &&
    canExportWindowsInstaller;

  // The platforms this host can export for, in the order the dialog shows.
  // Every export except RouteVN Publisher and Web is in beta, and its box
  // says so.
  const exportOptions = [];
  // The Web export can go to a draft in RouteVN Publisher with an upload
  // code, on the platforms that build and send it from disk. It comes first.
  if (canUploadToPublisher(state.platform)) {
    exportOptions.push({
      id: "publisher",
      image: "/public/routevn-publisher-icon.png",
      label: copy.exportPublisherOptionLabel,
    });
  }
  exportOptions.push({
    id: "web",
    icon: "website",
    label: platformDetailsCopy.webTabLabel,
  });
  if (canExportWindowsExecutable) {
    exportOptions.push({
      id: "windows",
      beta: true,
      icon: "windows",
      label: platformDetailsCopy.windowsTabLabel,
    });
  }
  if (canExportMacosApplication) {
    exportOptions.push({
      id: "macos",
      beta: true,
      icon: "apple",
      label: platformDetailsCopy.macosTabLabel,
    });
  }
  if (canExportAndroidApk) {
    exportOptions.push({
      id: "android",
      beta: true,
      icon: "android",
      label: platformDetailsCopy.androidTabLabel,
    });
  }
  if (canExportIosApplication) {
    exportOptions.push({
      id: "ios",
      beta: true,
      icon: "apple",
      label: copy.exportIosOptionLabel,
    });
  }

  return {
    isVersionsLoading: state.isVersionsLoading,
    versions,
    selectedItemId: state.selectedItemId,
    selectedItemName: selectedVersion?.name ?? "",
    detailFields,
    // Tablet landscape centers the version list in the Projects, About,
    // and Config column width; the header keeps the full width.
    versionListStyle: buildTabletLandscapeContentColumnStyle(state, {
      minGutter: "var(--spacing-md)",
    }),
    ...buildMobileResourcePageViewData({
      state,
      detailFields,
    }),
    isVersionDialogOpen: state.isVersionDialogOpen,
    versionForm: createVersionForm({ isEditing, copy }),
    dropdownMenu: state.dropdownMenu,
    isExportConfirmationOpen: state.exportConfirmation.isOpen,
    isPlatformDetailsDialogOpen: state.platformDetailsDialog.isOpen,
    platformDetailsDialogApplicationInfo:
      state.platformDetailsDialog.applicationInfo,
    platformDetailsDialogPlatform: state.platformDetailsDialog.platform,
    isPublisherUploadOpen: state.publisherUpload.isOpen,
    publisherUploadVersion: state.publisherUpload.version,
    publisherUploadApplicationInfo: state.publisherUpload.applicationInfo,
    isExportOptionsOpen: state.exportOptions.isOpen,
    exportOptionsVersionId: state.exportOptions.versionId,
    exportOptions,
    exportButton: copy.exportButton,
    exportOptionBetaLabel: copy.exportOptionBetaLabel,
    exportOptionsTitle: copy.exportOptionsTitle,
    exportConfirmationTitle: getExportConfirmationTitle(
      state.exportConfirmation.exportType,
      copy,
      offersWindowsInstaller,
    ),
    showWindowsInstallerButton: offersWindowsInstaller,
    exportConfirmationMessage:
      copy.exportConfirmationMessage ??
      "Review the build information before exporting.",
    exportConfirmationFields: state.exportConfirmation.isOpen
      ? buildExportConfirmationFields(
          state.exportConfirmation,
          copy,
          platformDetailsCopy,
        )
      : [],
    exportConfirmationIconFileId:
      state.exportConfirmation.applicationInfo?.iconFileId,
    exportConfirmationConfirmLabel: getExportConfirmationButtonLabel(
      state.exportConfirmation.exportType,
      copy,
    ),
    showAndroidExportForm:
      state.exportConfirmation.exportType === "android-apk",
    androidExportForm: createAndroidExportForm(
      copy,
      state.androidSigning,
      selectCanExportAndroidBundle({ state }),
    ),
    // A host that signs shows this notice in the form, for Unsigned only.
    showAndroidUnsignedNotice: !state.androidSigning.supported,
    androidUnsignedApkNotice: copy.androidUnsignedApkNotice,

    canExportAndroidApk,
    showMacosExportForm:
      state.exportConfirmation.exportType === "macos-application",
    macosExportForm: createMacosExportForm(copy, state.macosNotarization),
    pendingMacosNotarizationId: pendingMacosNotarization?.id,
    finishMacosExportButton: copy.macosFinishExportButton,
    showIosExportForm:
      state.exportConfirmation.exportType === "ios-application",
    iosExportForm: createIosExportForm(copy, state.iosExportOptions),
    canExportIosApplication,
    exportConfirmationKey: `${state.exportConfirmation.exportType ?? "none"}-${state.exportConfirmation.versionId ?? "none"}`,
    title: copy.title ?? "Versions",
    createButton: copy.createButton ?? "New Version",
    loadingMessage: copy.loadingMessage ?? "Loading...",
    noVersionsMessage: copy.noVersionsMessage ?? "No versions",
    exportWindowsInstallerButton:
      copy.exportWindowsInstallerButton ?? "Export Windows Installer (Beta)",
    canExportWindowsExecutable,
    canExportWindowsInstaller,
    canExportMacosApplication,
    noSelectionLabel: copy.noSelectionLabel ?? "No selection",
    resourceCategory: "releases",
    resourceType: "versions",
    selectedResourceId: "versions",
  };
};

export const setVersions = ({ state }, { versions } = {}) => {
  state.versions = Array.isArray(versions) ? versions : [];
  state.isVersionsLoading = false;

  if (!findVersionById(state.versions, state.selectedItemId)) {
    state.selectedItemId = undefined;
  }

  if (!findVersionById(state.versions, state.editingVersionId)) {
    state.editingVersionId = undefined;
  }
};

export const setVersionsLoading = ({ state }, { loading } = {}) => {
  state.isVersionsLoading = loading;
};

export const addVersion = ({ state }, { version } = {}) => {
  state.versions = [version, ...state.versions];
};

export const updateVersion = ({ state }, { version } = {}) => {
  if (!version?.id) {
    return;
  }

  state.versions = state.versions.map((currentVersion) =>
    currentVersion.id === version.id ? version : currentVersion,
  );
};

export const deleteVersion = ({ state }, { versionId } = {}) => {
  state.versions = state.versions.filter((version) => version.id !== versionId);

  if (state.selectedItemId === versionId) {
    state.selectedItemId = undefined;
  }

  if (state.editingVersionId === versionId) {
    state.editingVersionId = undefined;
  }
};
