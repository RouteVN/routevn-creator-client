// The text an exported game shows in the language of the person playing it.
import messagesByLocale from "virtual:player-messages";
import { getDeviceLanguages } from "../src/deps/clients/deviceLanguages.js";
import {
  DEFAULT_APP_LOCALE,
  toAppLocale,
} from "../src/internal/ui/appLocale.js";

export const getPlayerMessages = (navigator) => {
  const locale =
    getDeviceLanguages(navigator)
      .map(toAppLocale)
      .find((candidate) => Object.hasOwn(messagesByLocale, candidate)) ??
    DEFAULT_APP_LOCALE;
  return { locale, ...messagesByLocale[locale] };
};
