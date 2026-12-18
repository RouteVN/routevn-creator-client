import { isTouchUiConfig } from "../../internal/ui/resourcePages/mobileResourcePage.js";

export const createInitialState = () => ({
  src: undefined,
  kind: "image",
  loading: false,
  loadRequested: false,
  operationId: undefined,
  isTouchMode: false,
});

// Touch screens get the player's compact controls, as on the Sounds page.
export const setUiConfig = ({ state }, { uiConfig } = {}) => {
  state.isTouchMode = isTouchUiConfig(uiConfig);
};

export const startLoading = ({ state }, { operationId } = {}) => {
  state.src = undefined;
  state.kind = "image";
  state.loading = true;
  state.loadRequested = true;
  state.operationId = operationId;
};

export const setPreview = ({ state }, { src, kind, operationId } = {}) => {
  if (state.operationId !== operationId) return;
  state.src = src;
  state.kind = kind;
  state.loading = false;
  state.operationId = undefined;
};

export const setLoadFailed = ({ state }, { operationId } = {}) => {
  if (state.operationId !== operationId) return;
  state.loading = false;
  state.operationId = undefined;
};

export const cancelLoading = ({ state }) => {
  state.loading = false;
  state.operationId = undefined;
};

export const selectSrc = ({ state }) => state.src;
export const selectKind = ({ state }) => state.kind;
export const selectLoadRequested = ({ state }) => state.loadRequested;
export const selectOperationId = ({ state }) => state.operationId;

export const selectViewData = ({ state, props, i18n }) => ({
  src: state.src,
  kind: state.kind,
  loading: state.loading,
  label: props.label ?? "",
  paused: props.paused === true,
  hover: props.hover === true,
  bar: props.bar === true,
  mobileLayout: state.isTouchMode,
  loadingLabel: i18n.audioPlayerPage.loadingLabel,
});
