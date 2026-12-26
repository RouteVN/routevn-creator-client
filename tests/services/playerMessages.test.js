import { describe, expect, it } from "vitest";
import { getPlayerMessages } from "../../scripts/playerMessages.js";
import { APP_LOCALE_OPTIONS } from "../../src/internal/ui/appLocale.js";

describe("player messages", () => {
  it.each([
    [["ja-JP", "en-US"], "ja"],
    [["zh-TW"], "zh-hant"],
    [["zh-CN"], "zh-hans"],
    [["pt-BR"], "pt"],
    [["ar-EG"], "ar"],
    // The first language the app has.
    [["de-DE", "fr-FR", "en-US"], "fr"],
    [["de-DE"], "en"],
    [[], "en"],
  ])("shows %j in %s", (languages, locale) => {
    expect(getPlayerMessages({ languages }).locale).toBe(locale);
  });

  it("has every text in every app language", () => {
    const english = getPlayerMessages({ languages: ["en"] });
    expect(english.retryButton).toBe("Try Again");
    for (const { value } of APP_LOCALE_OPTIONS) {
      const messages = getPlayerMessages({ languages: [value] });
      expect(messages.locale).toBe(value);
      expect(Object.keys(messages)).toEqual(Object.keys(english));
      expect(Object.values(messages).every(Boolean)).toBe(true);
    }
  });
});
