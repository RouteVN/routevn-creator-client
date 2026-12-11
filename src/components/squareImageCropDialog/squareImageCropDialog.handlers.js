const propsChanged = (oldProps = {}, newProps = {}) => {
  return (
    oldProps.open !== newProps.open ||
    oldProps.file !== newProps.file ||
    oldProps.outputSize !== newProps.outputSize ||
    oldProps.guideCircle !== newProps.guideCircle ||
    oldProps.title !== newProps.title ||
    oldProps.description !== newProps.description ||
    oldProps.confirmLabel !== newProps.confirmLabel
  );
};

export const handleBeforeMount = (deps) => {
  const { store, props } = deps;
  store.syncFromProps({ props });
};

export const handleOnUpdate = (deps, payload = {}) => {
  const { store, render } = deps;
  const oldProps = payload.oldProps ?? {};
  const newProps = payload.newProps ?? {};

  if (!propsChanged(oldProps, newProps)) {
    return;
  }

  store.syncFromProps({ props: newProps });
  render();
};

export const handleDialogClose = ({ dispatchEvent }) => {
  dispatchEvent(
    new CustomEvent("close", {
      bubbles: true,
      composed: true,
    }),
  );
};

export const handleCropperReadyStateChanged = (deps, payload) => {
  const { store, render } = deps;
  const isReady = payload._event.detail?.isReady === true;

  if (store.selectIsCropReady() === isReady) {
    return;
  }

  store.setCropReady({ isReady });
  render();
};

export const handleConfirmClick = ({ dispatchEvent, store }) => {
  if (!store.selectIsCropReady()) {
    return;
  }

  dispatchEvent(
    new CustomEvent("confirm", {
      bubbles: true,
      composed: true,
    }),
  );
};

export const handleGetCroppedFile = async ({ refs }) => {
  return refs.cropper?.getCroppedFile?.();
};
