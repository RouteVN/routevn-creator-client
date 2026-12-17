export const createInitialState = () => ({
  isMenuOpen: false,
  menuPosition: { x: 0, y: 0 },
  isImportDialogOpen: false,
});

export const openMenu = ({ state }, { x, y } = {}) => {
  state.isMenuOpen = true;
  state.menuPosition.x = x ?? 0;
  state.menuPosition.y = y ?? 0;
};

export const closeMenu = ({ state }) => {
  state.isMenuOpen = false;
  state.menuPosition.x = 0;
  state.menuPosition.y = 0;
};

export const selectMenuPosition = ({ state }) => ({
  x: state.menuPosition.x,
  y: state.menuPosition.y,
});

export const openImportDialog = ({ state }) => {
  state.isImportDialogOpen = true;
};

export const closeImportDialog = ({ state }) => {
  state.isImportDialogOpen = false;
};

export const selectViewData = ({ state, props = {}, i18n = {} }) => {
  const menuItems = props.additionalMenuItems ?? [];

  return {
    storeContext: props.storeContext,
    showStoreButton: props.showImport ?? true,
    storeLabel: i18n.resourceImport?.storeTitle ?? "Asset Store",
    showMenuButton: menuItems.length > 0,
    menuLabel: i18n.resourcePages?.actionsLabel ?? "Actions",
    isImportDialogOpen: state.isImportDialogOpen,
    menu: {
      isOpen: state.isMenuOpen,
      x: state.menuPosition.x,
      y: state.menuPosition.y,
      items: menuItems,
    },
  };
};
