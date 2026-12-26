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

export const handleClickVisualNovelIcon = (deps, payload) => {
  const { appService, store, render } = deps;
  const { currentTarget } = payload._event;
  const rect = currentTarget.getBoundingClientRect();
  store.openVisualNovelMenu({
    id: currentTarget.dataset.id,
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
