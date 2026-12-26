export const createInitialState = () => ({ isTouchMode: false });

export const setUiConfig = ({ state }, { uiConfig } = {}) => {
  state.isTouchMode =
    uiConfig?.id === "touch" || uiConfig?.inputMode === "touch";
};

export const selectViewData = ({ state }) => ({
  resourceCategory: "settings",
  selectedResourceId: "news",
  showExplorerPanel: !state.isTouchMode,
});
