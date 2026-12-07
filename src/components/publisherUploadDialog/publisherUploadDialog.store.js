import { formatFileSize } from "../../internal/files.js";
import { formatI18nCopy } from "../../internal/ui/i18nCopy.js";

// Uploading a version to RouteVN Publisher with an upload code, in steps:
// `code` takes the code; `confirm` shows where the build goes; `upload`
// builds, uploads and waits for RouteVN's check; `done` says it worked.

const STAGES = ["build", "upload", "check"];

// What each visual novel listing takes, and how the dialog names it.
const VISUAL_NOVEL_TYPES = {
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
};

// Codes for other kinds of publication are uploaded from elsewhere.
const ELSEWHERE_ERRORS = {
  ASSET_PACK: "assetPackCode",
  PROJECT_TEMPLATE: "projectTemplateCode",
};

// A failure the code itself caused: a new code is needed, not a retry.
const NEW_CODE_REASONS = ["codeNotFound", "codeExpired", "uploadNotFound"];
// A failure no retry fixes: the version's build stays the same.
const isFinal = ({ reason, rejectionCode }) =>
  reason === "tooLarge" ||
  (reason === "rejected" && rejectionCode === "CONTENT_INVALID");

// Why the check refused a build, as Publisher names it.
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
  if (
    rejectionCode === "CONTENT_INVALID" &&
    publicationType === "VISUAL_NOVEL_STORE"
  ) {
    return "buildUnplayableError";
  }
  return REJECTION_KEYS[rejectionCode] ?? "checkFailedError";
};

export const createInitialState = () => ({
  open: false,
  version: undefined,
  applicationInfo: undefined,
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
  if (!opening) return;
  Object.assign(state, createInitialState(), {
    open: true,
    version: props.version,
    applicationInfo: props.applicationInfo,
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

export const showCodeError = ({ state }, { reason }) => {
  state.preparing = false;
  state.error = { reason };
};

// The code's destination. A visual novel's goes to the confirm step; any
// other kind of publication stays on the code step with where to go instead.
export const setPrepared = ({ state }, { code, prepared }) => {
  state.preparing = false;
  const elsewhere = ELSEWHERE_ERRORS[prepared.publicationType];
  if (elsewhere) {
    state.error = { reason: elsewhere };
    return;
  }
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
export const selectBuildKind = ({ state }) =>
  VISUAL_NOVEL_TYPES[state.prepared?.publicationType]?.buildKind;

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
  const type = VISUAL_NOVEL_TYPES[prepared?.publicationType];
  const running = step === "upload" && !error;
  const destinationNames = {
    publication: prepared?.publicationName,
    version: prepared?.versionName,
  };
  return {
    open: state.open,
    copy,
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
