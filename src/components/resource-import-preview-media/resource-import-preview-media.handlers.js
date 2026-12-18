import { withErrorDetails } from "../../internal/errorDetails.js";
import { generateId } from "../../internal/id.js";

const revokePreviewUrl = (store) => {
  const src = store.selectSrc();
  if (src) URL.revokeObjectURL(src);
};

export const handleBeforeMount = (deps) => {
  const { projectService, audioService, store, uiConfig } = deps;
  store.setUiConfig({ uiConfig });
  return () => {
    const operationId = store.selectOperationId();
    if (operationId) {
      projectService.cancelResourceImport({ operationId });
    }
    store.cancelLoading();
    // Another player, such as the Sounds page's, can keep the audio service
    // open; a sound still stops with its preview.
    if (store.selectKind() === "audio") audioService.stop();
    revokePreviewUrl(store);
  };
};

// A sound the bar cannot read says why, and the bar closes, as the player's
// close button closes it.
const closeFailedBar = (deps, error) => {
  const { appService, dispatchEvent, i18n } = deps;
  const copy = i18n.audioPlayerPage;
  appService.showAlertWhenIdle({
    title: copy.errorTitle,
    message: withErrorDetails(
      copy.failedPlayback,
      error,
      copy.errorDetailsLabel,
    ),
  });
  dispatchEvent(
    new CustomEvent("audio-player-close", { bubbles: true, composed: true }),
  );
};

const loadPreview = async (deps) => {
  const { projectService, props, store, render } = deps;
  if (store.selectLoadRequested()) return;
  const operationId = generateId();
  store.startLoading({ operationId });
  render();
  const result = await projectService.loadResourceImportPreview({
    planId: props.planId,
    sourceFileId: props.sourceFileId,
    operationId,
  });
  if (store.selectOperationId() !== operationId) return;
  if (result.valid === false) {
    store.setLoadFailed({ operationId });
    render();
    if (props.bar === true) closeFailedBar(deps, result.error);
    return;
  }
  const previewUrl = URL.createObjectURL(
    new Blob([result.preview.bytes], { type: result.preview.mimeType }),
  );
  revokePreviewUrl(store);
  store.setPreview({
    src: previewUrl,
    kind: result.preview.kind,
    operationId,
  });
  render();
};

export const handleAfterMount = async (deps) => {
  if (deps.props.lazy === true) return;
  await loadPreview(deps);
};

export const handleVisible = async (deps) => {
  await loadPreview(deps);
};
