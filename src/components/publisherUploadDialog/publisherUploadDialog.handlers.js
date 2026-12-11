import { describeError } from "../../internal/errorDetails.js";
import { generateId } from "../../internal/id.js";
import {
  isUploadFormExpiring,
  normalizeUploadCode,
} from "../../internal/uploadCode.js";
import { createVersionExportData } from "../../internal/ui/versionExportData.js";

// Why a run failed, as the store names it. The build and upload reject with
// a `code` from the desktop app.
const failureFor = (error, stage) => {
  if (error?.name === "CreatorUploadError") return { reason: error.reason };
  if (error?.code === "tooLarge") return { reason: "tooLarge" };
  if (stage === "upload") return { reason: "uploadDropped" };
  return { reason: "buildFailed", details: describeError(error) };
};

const discardBuild = async ({ projectService, store }) => {
  const build = store.selectBuild();
  if (!build) return;
  store.clearBuild();
  try {
    await projectService.discardPublisherBuild({ path: build.path });
  } catch {
    // The temporary folder is cleared by the system.
  }
};

const prepareAgain = async ({ appService, store }) => {
  const prepared = await appService.prepareBuildUpload({
    code: store.selectCode(),
    publicationTypes: store.selectPublicationTypes(),
  });
  store.replacePrepared({ prepared });
  return prepared;
};

const buildVersion = async (deps, { isCurrent }) => {
  const { appService, projectService, store, render } = deps;
  const applicationInfo = store.selectApplicationInfo();
  const { transformedData, fileEntries } = await createVersionExportData({
    appService,
    applicationInfo,
    platform: "web",
    projectService,
    version: store.selectVersion(),
  });
  return projectService.createPublisherBuild(transformedData, fileEntries, {
    kind: store.selectBuildKind(),
    // Packing the story's files is the long part of a build.
    onProgress: ({ phase, current, total }) => {
      if (!isCurrent() || phase !== "writePackage") return;
      store.setProgress({ current, total });
      render();
    },
    webScreens: {
      loadingBackgroundFileId: applicationInfo.loadingBackgroundFileId,
      startBackgroundFileId: applicationInfo.startBackgroundFileId,
      loadingFadeDuration: applicationInfo.loadingFadeDuration,
      startFadeDuration: applicationInfo.startFadeDuration,
    },
  });
};

const buildProjectTemplate = (deps, { isCurrent }) => {
  const { projectService, store, render } = deps;
  const { name, description } = store.selectProjectTemplate();
  return projectService.createProjectTemplatePublisherBuild({
    name,
    description,
    // Reading the project's files is the long part of a template.
    onProgress: ({ current, total }) => {
      if (!isCurrent()) return;
      store.setProgress({ current, total });
      render();
    },
  });
};

const createBuild = (deps, { isCurrent }) => {
  const { projectService, store } = deps;
  const buildKind = store.selectBuildKind();
  if (buildKind === "assetPack") {
    return projectService.createAssetPackPublisherBuild({
      assetPackId: store.selectAssetPackId(),
    });
  }
  if (buildKind === "projectTemplate") {
    return buildProjectTemplate(deps, { isCurrent });
  }
  return buildVersion(deps, { isCurrent });
};

// Builds the version, asset pack or project template (or reuses the build a
// failed run left), uploads it and waits for RouteVN's check. A retry
// prepares a new upload first (`retry`). Cancelling or closing ends the run,
// and its late results are dropped.
const runUpload = async (deps, { retry = false } = {}) => {
  const { appService, projectService, store, render } = deps;
  const runId = generateId();
  const isCurrent = () => store.selectRunId() === runId;
  store.startRun({ runId });
  render();
  try {
    let prepared = retry ? await prepareAgain(deps) : store.selectPrepared();
    let build = store.selectBuild();
    if (!build) {
      build = await createBuild(deps, { isCurrent });
      if (!isCurrent()) {
        await projectService.discardPublisherBuild({ path: build.path });
        return;
      }
      store.setBuild({ build });
    }
    if (!isCurrent()) return;
    if (isUploadFormExpiring(prepared, Date.now())) {
      prepared = await prepareAgain(deps);
      if (!isCurrent()) return;
    }
    store.setStage({ stage: "upload" });
    render();
    await projectService.uploadPublisherBuild({
      path: build.path,
      upload: prepared.upload,
      onProgress: ({ current, total }) => {
        if (!isCurrent()) return;
        store.setProgress({ current, total });
        render();
      },
    });
    if (!isCurrent()) return;
    store.setStage({ stage: "check" });
    render();
    const result = await appService.waitForBuildCheck({
      code: store.selectCode(),
      storageKey: prepared.storageKey,
      sizeBytes: build.sizeBytes,
      sha256: build.sha256,
      isCancelled: () => !isCurrent(),
    });
    if (!isCurrent()) return;
    if (result.status === "DONE") {
      await discardBuild(deps);
      store.finishRun();
    } else {
      store.failRun({
        reason: "rejected",
        rejectionCode: result.rejectionCode,
      });
    }
  } catch (error) {
    if (!isCurrent()) return;
    store.failRun(failureFor(error, store.selectStage()));
  }
  render();
};

// Cancel, Close and the dialog's own close all end any run and close it.
// An upload being sent is stopped; the check goes on without the dialog.
const closeDialog = async (deps) => {
  const { dispatchEvent, projectService, store } = deps;
  const sending =
    store.selectRunId() !== undefined && store.selectStage() === "upload";
  store.endRun();
  if (sending) {
    await projectService.cancelPublisherUpload();
  }
  await discardBuild(deps);
  dispatchEvent(new CustomEvent("close"));
};

export const handleBeforeMount = (deps) => {
  const { store, props } = deps;
  store.syncFromProps({ props });
};

export const handleOnUpdate = (deps, payload) => {
  const { store, render } = deps;
  const { newProps } = payload;
  store.syncFromProps({ props: newProps });
  render();
};

export const handleCodeInput = (deps, payload) => {
  const { store, render } = deps;
  const { value } = payload._event.detail;
  store.setCodeInput({ value });
  render();
};

export const handleContinueClick = async (deps) => {
  const { appService, store, render } = deps;
  // Enter and Continue both land here; a code is prepared once.
  if (store.selectPreparing()) return;
  const code = normalizeUploadCode(store.selectCodeInput());
  if (!code) {
    store.showCodeError({ reason: "codeFormat" });
    render();
    return;
  }
  store.startPrepare();
  render();
  try {
    const prepared = await appService.prepareBuildUpload({
      code,
      publicationTypes: store.selectPublicationTypes(),
    });
    store.setPrepared({ code, prepared });
  } catch (error) {
    store.showCodeError({
      reason: error.reason ?? "unavailable",
      publicationType: error.publicationType,
    });
  }
  render();
};

export const handleCodeKeyDown = (deps, payload) => {
  if (payload._event.key !== "Enter") return undefined;
  return handleContinueClick(deps);
};

export const handleUploadClick = (deps) => runUpload(deps);

export const handleRetryClick = (deps) => runUpload(deps, { retry: true });

// A new code may be for another listing, which takes another file.
export const handleDifferentCodeClick = async (deps) => {
  const { store, render } = deps;
  await discardBuild(deps);
  store.backToCode();
  render();
};

export const handleCancelClick = closeDialog;

export const handleCloseClick = closeDialog;

export const handleDialogClose = closeDialog;

// After an upload, RouteVN Publisher opens in the system browser to go on
// with the draft there, and the dialog closes.
export const handleOpenPublisherClick = async (deps, payload) => {
  const { appService } = deps;
  appService.openUrl(payload._event.currentTarget.dataset.url);
  await closeDialog(deps);
};

// RouteVN Publisher and its documentation open in the system browser.
export const handleLinkClick = (deps, payload) => {
  const { appService } = deps;
  appService.openUrl(payload._event.currentTarget.dataset.url);
};

// Enter opens a link once; holding Enter down does not open it again.
export const handleLinkKeyDown = (deps, payload) => {
  const { appService } = deps;
  const { _event } = payload;
  if (_event.key !== "Enter") return;
  _event.preventDefault();
  if (_event.repeat) return;
  appService.openUrl(_event.currentTarget.dataset.url);
};
