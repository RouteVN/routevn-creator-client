import { readFileSync } from "node:fs";
import yaml from "js-yaml";
import { describe, expect, it } from "vitest";

// Each locale's word for an image. The "Used in" list and the "Can't delete"
// dialogs show on every resource page, so none of their text may name one.
const IMAGE_WORDS = {
  ar: /صورة/,
  en: /\bimages?\b/i,
  es: /imagen/i,
  fr: /\bimages?\b/i,
  id: /gambar/i,
  it: /immagin/i,
  ja: /画像/,
  ko: /이미지/,
  pl: /obraz/i,
  pt: /imagem/i,
  ru: /изображ/i,
  th: /รูปภาพ/,
  uk: /зображ/i,
  ur: /تصویر/,
  vi: /hình ảnh/i,
  "zh-hans": /图片|图像/,
  "zh-hant": /圖片|圖像/,
};

const loadResourceUsageCopy = (locale) =>
  yaml.load(
    readFileSync(
      new URL(`../../src/i18n/${locale}.yaml`, import.meta.url),
      "utf8",
    ),
  ).resourceUsage;

describe("resourceUsage copy", () => {
  it.each(Object.entries(IMAGE_WORDS))(
    "does not call every resource an image in %s",
    (locale, imageWord) => {
      const copy = loadResourceUsageCopy(locale);

      expect(Object.keys(copy).length).toBeGreaterThan(0);
      const naming = Object.entries(copy).filter(([, text]) =>
        imageWord.test(text),
      );
      expect(naming).toEqual([]);
    },
  );
});
