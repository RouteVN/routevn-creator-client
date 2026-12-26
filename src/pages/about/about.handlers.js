import { mountMobileResourceWindowLayout } from "../../internal/ui/resourcePages/mobileResourcePage.js";
import {
  ROUTEVN_CONTACT_URL,
  ROUTEVN_CREATOR_APP_STORE_URL,
} from "../../internal/routevnUrls.js";
import { getInlineStartX } from "../../internal/textDirection.js";
import { resolveUpdatesEnabled } from "../../internal/updates.js";

export const handleBeforeMount = (deps) => {
  const { appService, store, uiConfig } = deps;
  const platform = appService.getPlatform();

  store.setUiConfig({ uiConfig });
  store.setUpdatesEnabled({
    updatesEnabled: platform === "ios" || resolveUpdatesEnabled(deps),
  });
  const appVersion = appService.getAppVersion();
  if (appVersion) {
    store.setAppVersion({ version: appVersion });
  }

  store.setPlatform({ platform });
  return mountMobileResourceWindowLayout(deps);
};

export const handleDataChanged = () => {
  // Handle file explorer data changes
};

export const handleCheckForUpdates = async (deps) => {
  const { appService, updaterService, i18n, store, render } = deps;
  if (appService.getPlatform() === "ios" && !updaterService) {
    await appService.openUrl(ROUTEVN_CREATOR_APP_STORE_URL);
    return;
  }

  if (!resolveUpdatesEnabled(deps) || !updaterService) {
    store.setUpdatesEnabled({ updatesEnabled: false });
    render();
    return;
  }

  // Check for updates with UI feedback
  await updaterService.checkForUpdates(false, { copy: i18n?.appPage ?? {} });
  store.setUpdatesEnabled({ updatesEnabled: resolveUpdatesEnabled(deps) });
  render();
};

export const handleClickSocialButton = async (deps, payload) => {
  const { appService, store } = deps;
  const { _event } = payload;
  const id = _event.currentTarget?.dataset?.id;
  const social = store.selectSocial({ id });
  appService.openUrl(social.href);
};

export const handleClickChatSupportButton = (deps, payload) => {
  const { appService, store } = deps;
  const { id } = payload._event.currentTarget.dataset;
  const chat = store.selectChatSupport({ id });
  appService.openUrl(chat.href);
};

// Touch layouts ask in a dialog, like the choice between Gallery and File
// picker on Android. Desktop opens a menu under the card.
const openVisualNovelDialog = async ({ appService, store }, { id }) => {
  const { title, destinations } = store.selectVisualNovel({ id });
  const result = await appService.showFormDialog({
    size: "sm",
    form: {
      title,
      fields: [],
      actions: {
        layout: "vertical",
        buttons: destinations.map((destination) => ({
          id: destination.id,
          label: destination.label,
          pre: destination.icon,
          variant: "se",
        })),
      },
    },
  });
  const destination = destinations.find((item) => item.id === result?.actionId);
  if (destination) {
    appService.openUrl(destination.href);
  }
};

export const handleClickVisualNovelCard = async (deps, payload) => {
  const { appService, store, render } = deps;
  const { currentTarget } = payload._event;
  const { id } = currentTarget.dataset;

  if (store.selectIsTouchMode()) {
    await openVisualNovelDialog({ appService, store }, { id });
    return;
  }

  const rect = currentTarget.getBoundingClientRect();
  store.openVisualNovelMenu({
    id,
    x: getInlineStartX(rect, appService.getDocumentDirection()),
    y: rect.bottom,
  });
  render();
};

export const handleVisualNovelMenuClose = (deps) => {
  const { store, render } = deps;
  store.closeVisualNovelMenu();
  render();
};

export const handleVisualNovelMenuItemClick = (deps, payload) => {
  const { appService, store, render } = deps;
  const { item } = payload._event.detail;
  store.closeVisualNovelMenu();
  render();
  appService.openUrl(item.value);
};

export const handleClickContactButton = (deps) => {
  const { appService } = deps;
  appService.openUrl(ROUTEVN_CONTACT_URL);
};
