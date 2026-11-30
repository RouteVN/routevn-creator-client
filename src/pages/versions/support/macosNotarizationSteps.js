import { isStorageFullError } from "../../../internal/storageFullError.js";

// The notarized macOS export shows the same kind of step list as the iOS
// export. Finishing an export starts at the wait for Apple.

const STEP_BY_PHASE = {
  prepareApplication: "prepare",
  scanAssets: "pack",
  optimizeImages: "pack",
  writePackage: "pack",
  encryptPayload: "pack",
  signApplication: "build",
  submitApplication: "submit",
  waitNotarization: "wait",
  verifyApplication: "save",
  archiveApplication: "save",
  verifyArchive: "save",
  finalizeApplication: "save",
};

const STEP_LABEL_KEYS = {
  prepare: "iosPrepareProjectStep",
  pack: "iosPackGameStep",
  build: "iosBuildAppStep",
  submit: "macosSubmitAppStep",
  wait: "macosWaitForAppleStep",
  save: "macosSaveAppStep",
};

export const MACOS_NOTARIZATION_STEPS = Object.keys(STEP_LABEL_KEYS);
export const MACOS_FINISH_STEPS = ["wait", "save"];

export const getMacosNotarizationStepForPhase = (phase) => STEP_BY_PHASE[phase];

// Each step's label, for the progress dialog.
export const getMacosNotarizationStepLabels = (copy) =>
  Object.fromEntries(
    Object.entries(STEP_LABEL_KEYS).map(([step, key]) => [step, copy[key]]),
  );

// The message for an export failure the exporter could name.
const ERROR_MESSAGE_KEYS = {
  "xcode-unavailable": "macosXcodeNotReady",
  "team-not-signed-in": "macosTeamNotSignedIn",
  "team-cannot-notarize": "macosTeamCannotNotarize",
  "agreement-required": "macosAgreementRequired",
  "submit-failed": "macosSubmitFailed",
  "notarization-rejected": "macosNotarizationRejected",
  "status-unavailable": "macosStatusUnavailable",
  "submission-missing": "macosSubmissionMissing",
  "timed-out": "macosNotarizedExportTimedOut",
};

export const getMacosNotarizationErrorMessage = (error, copy) => {
  if (error?.code === "not-enough-space" || isStorageFullError(error)) {
    return copy.macosExportNotEnoughSpace;
  }
  return (
    copy[ERROR_MESSAGE_KEYS[error?.code]] ?? copy.macosNotarizedExportFailed
  );
};
