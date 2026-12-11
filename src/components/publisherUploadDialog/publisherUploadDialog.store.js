import { formatFileSize } from "../../internal/files.js";
import {
  ROUTEVN_PUBLISHER_DOCS_URL,
  ROUTEVN_PUBLISHER_URL,
} from "../../internal/routevnUrls.js";
import { formatI18nCopy } from "../../internal/ui/i18nCopy.js";

// Uploading a version, an asset pack or the project as a template to RouteVN
// Publisher with an upload code, in steps: `code` takes the code; `confirm`
// shows where the build goes; `upload` builds, uploads and waits for
// RouteVN's check; `done` says it worked.

const STAGES = ["build", "upload", "check"];

// What each source can upload, by publication type, and how the dialog names
// it. A version is opened from Versions, an asset pack from its page, and a
// project template from the Project page's Export as template.
const UPLOADS = {
  version: {
    VISUAL_NOVEL_STORE: {
      buildKind: "package",
      listingKey: "visualNovelStoreListing",
      sendsKey: "sendsPackage",
    },
    VISUAL_NOVEL_DIRECT: {
      buildKind: "zip",
      listingKey: "directLinkListing",
      sendsKey: "sendsZip",
    },
  },
  assetPack: {
    ASSET_PACK: {
      buildKind: "assetPack",
      listingKey: "assetPackListing",
      sendsKey: "sendsAssetPack",
    },
  },
  projectTemplate: {
    PROJECT_TEMPLATE: {
      buildKind: "projectTemplate",
      listingKey: "projectTemplateListing",
      sendsKey: "sendsProjectTemplate",
    },
  },
};

// A code for a publication the source can't build is uploaded from
// elsewhere. RouteVN refuses it on prepare, before reserving an upload.
const ELSEWHERE_ERRORS = {
  VISUAL_NOVEL_STORE: "visualNovelCode",
  VISUAL_NOVEL_DIRECT: "visualNovelCode",
  ASSET_PACK: "assetPackCode",
  PROJECT_TEMPLATE: "projectTemplateCode",
};

// A failure the code itself caused: a new code is needed, not a retry.
const NEW_CODE_REASONS = ["codeNotFound", "codeExpired", "uploadNotFound"];
// A failure no retry fixes: the same version, saved picks or project build
// the same file again.
const FINAL_REJECTIONS = ["CONTENT_INVALID", "POLICY_VIOLATION"];
const isFinal = ({ reason, rejectionCode }) =>
  reason === "tooLarge" ||
  (reason === "rejected" && FINAL_REJECTIONS.includes(rejectionCode));

// Why the check refused a build, as Publisher names it: first for the
// publication's kind of file, then for any.
const REJECTION_KEYS_FOR = {
  VISUAL_NOVEL_STORE: { CONTENT_INVALID: "buildUnplayableError" },
  ASSET_PACK: {
    CONTENT_INVALID: "assetPackInvalidError",
    POLICY_VIOLATION: "assetPackOverLimitError",
  },
  PROJECT_TEMPLATE: {
    CONTENT_INVALID: "projectTemplateInvalidError",
    POLICY_VIOLATION: "projectTemplateOverLimitError",
  },
};
const REJECTION_KEYS = {
  OBJECT_MISSING: "fileIncompleteError",
  SIZE_MISMATCH: "fileIncompleteError",
  HASH_MISMATCH: "fileIncompleteError",
  VALIDATION_UNAVAILABLE: "checkUnavailableError",
};

const errorKey = ({ reason, rejectionCode }, publicationType) => {
  if (reason !== "rejected") {
    return reason === "uploadNotFound"
      ? "uploadReplacedError"
      : `${reason}Error`;
  }
  return (
    REJECTION_KEYS_FOR[publicationType]?.[rejectionCode] ??
    REJECTION_KEYS[rejectionCode] ??
    "checkFailedError"
  );
};

// Versions opens the dialog with a version, an asset pack's page with the
// pack's id, and Export as template with the project's name and description.
const sourceOf = (state) => {
  if (state.assetPackId) return "assetPack";
  if (state.projectTemplate) return "projectTemplate";
  return "version";
};
const uploadFor = (state) =>
  UPLOADS[sourceOf(state)][state.prepared?.publicationType];

export const createInitialState = () => ({
  open: false,
  version: undefined,
  applicationInfo: undefined,
  assetPackId: undefined,
  projectTemplate: undefined,
  step: "code",
  codeInput: "",
  code: undefined,
  preparing: false,
  prepared: undefined,
  runId: undefined,
  stage: undefined,
  progress: undefined,
  build: undefined,
  // `{ reason, rejectionCode, details }`; `reason` names the catalog's
  // `<reason>Error` message.
  error: undefined,
});

// Opening the dialog starts over.
export const syncFromProps = ({ state }, { props }) => {
  const opening = props.open && !state.open;
  state.open = props.open ?? false;
  state.version = props.version;
  state.applicationInfo = props.applicationInfo;
  state.assetPackId = props.assetPackId;
  state.projectTemplate = props.projectTemplate;
  if (!opening) return;
  Object.assign(state, createInitialState(), {
    open: true,
    version: props.version,
    applicationInfo: props.applicationInfo,
    assetPackId: props.assetPackId,
    projectTemplate: props.projectTemplate,
  });
};

export const setCodeInput = ({ state }, { value }) => {
  state.codeInput = value;
  state.error = undefined;
};

export const startPrepare = ({ state }) => {
  state.preparing = true;
  state.error = undefined;
};

// A code for another source's publication says where to upload it instead.
export const showCodeError = ({ state }, { reason, publicationType }) => {
  state.preparing = false;
  state.error = {
    reason: reason === "wrongType" ? ELSEWHERE_ERRORS[publicationType] : reason,
  };
};

// The code's destination, a publication the source can build.
export const setPrepared = ({ state }, { code, prepared }) => {
  state.preparing = false;
  state.code = code;
  state.prepared = prepared;
  state.step = "confirm";
  state.error = undefined;
};

// A new upload for the same code, prepared during a run.
export const replacePrepared = ({ state }, { prepared }) => {
  state.prepared = prepared;
};

export const backToCode = ({ state }) => {
  state.step = "code";
  state.codeInput = "";
  state.code = undefined;
  state.prepared = undefined;
  state.error = undefined;
};

export const startRun = ({ state }, { runId }) => {
  state.step = "upload";
  state.runId = runId;
  state.stage = "build";
  state.progress = undefined;
  state.error = undefined;
};

export const setStage = ({ state }, { stage }) => {
  state.stage = stage;
  state.progress = undefined;
};

// The running stage's progress: files packed while building, bytes sent
// while uploading.
export const setProgress = ({ state }, { current, total }) => {
  state.progress = { current, total };
};

export const setBuild = ({ state }, { build }) => {
  state.build = build;
};

export const clearBuild = ({ state }) => {
  state.build = undefined;
};

export const finishRun = ({ state }) => {
  state.step = "done";
  state.runId = undefined;
};

export const failRun = ({ state }, { reason, rejectionCode, details }) => {
  state.runId = undefined;
  state.error = { reason, rejectionCode, details };
};

// Cancelling or closing ends the run; its late results are dropped.
export const endRun = ({ state }) => {
  state.runId = undefined;
};

export const selectCodeInput = ({ state }) => state.codeInput;
export const selectPreparing = ({ state }) => state.preparing;
export const selectCode = ({ state }) => state.code;
export const selectPrepared = ({ state }) => state.prepared;
export const selectRunId = ({ state }) => state.runId;
export const selectStage = ({ state }) => state.stage;
export const selectBuild = ({ state }) => state.build;
export const selectVersion = ({ state }) => state.version;
export const selectApplicationInfo = ({ state }) => state.applicationInfo;
export const selectAssetPackId = ({ state }) => state.assetPackId;
export const selectProjectTemplate = ({ state }) => state.projectTemplate;
// The publications a code may be for, opened from this source.
export const selectPublicationTypes = ({ state }) =>
  Object.keys(UPLOADS[sourceOf(state)]);

export const selectBuildKind = ({ state }) => uploadFor(state)?.buildKind;

const formatProgress = ({ state, i18n }, copy) => {
  const { progress, stage } = state;
  if (stage === "check") return copy.checkDetail;
  if (!progress?.total) return undefined;
  if (stage === "build") {
    const value = Math.floor((progress.current / progress.total) * 100);
    return formatI18nCopy(i18n.dateTime.percent, { value });
  }
  return formatI18nCopy(copy.uploadProgress, {
    sent: formatFileSize(progress.current, i18n.dateTime),
    total: formatFileSize(progress.total, i18n.dateTime),
  });
};

const createSteps = ({ state, i18n }, copy) => {
  const currentIndex = STAGES.indexOf(state.stage);
  const labels = {
    build: copy.buildStep,
    upload: copy.uploadStep,
    check: copy.checkStep,
  };
  return STAGES.map((stage, index) => {
    let stepState = "pending";
    if (index < currentIndex || state.step === "done") stepState = "done";
    if (index === currentIndex && state.step === "upload") {
      stepState = state.error ? "failed" : "active";
    }
    return {
      label: labels[stage],
      labelColor: stepState === "pending" ? "mu-fg" : "fg",
      state: stepState,
      detail:
        stepState === "active"
          ? formatProgress({ state, i18n }, copy)
          : undefined,
    };
  });
};

export const selectViewData = ({ state, i18n }) => {
  const copy = i18n.publisherUploadDialog;
  const { prepared, error, step } = state;
  const type = uploadFor(state);
  const running = step === "upload" && !error;
  const destinationNames = {
    publication: prepared?.publicationName,
    version: prepared?.versionName,
  };
  // The intro names RouteVN Publisher as a link, wherever the language puts
  // it in the sentence.
  const [codeIntroStart, codeIntroEnd] = copy.codeIntro.split("{publisher}");
  return {
    open: state.open,
    copy,
    codeIntroStart,
    codeIntroEnd,
    publisherName: "RouteVN Publisher",
    publisherUrl: ROUTEVN_PUBLISHER_URL,
    docsUrl: ROUTEVN_PUBLISHER_DOCS_URL,
    isCodeStep: step === "code",
    isConfirmStep: step === "confirm",
    isUploadStep: step === "upload",
    isDone: step === "done",
    codeInput: state.codeInput,
    preparing: state.preparing,
    canContinue: state.codeInput.trim() !== "" && !state.preparing,
    destinationRows: type
      ? [
          { label: copy.publicationLabel, value: prepared.publicationName },
          { label: copy.versionLabel, value: prepared.versionName },
          { label: copy.listingLabel, value: copy[type.listingKey] },
          { label: copy.sendsLabel, value: copy[type.sendsKey] },
        ]
      : [],
    destination: formatI18nCopy(copy.destination, destinationNames),
    steps:
      step === "upload" || step === "done"
        ? createSteps({ state, i18n }, copy)
        : [],
    canCancel: running && state.stage !== "check",
    isChecking: running && state.stage === "check",
    errorMessage: error
      ? copy[errorKey(error, prepared?.publicationType)]
      : undefined,
    errorDetails: error?.details,
    isFailed: step === "upload" && error !== undefined,
    canRetry:
      error !== undefined &&
      !NEW_CODE_REASONS.includes(error.reason) &&
      !isFinal(error),
    needsNewCode:
      error !== undefined && NEW_CODE_REASONS.includes(error.reason),
    doneMessage: formatI18nCopy(copy.doneMessage, destinationNames),
  };
};
