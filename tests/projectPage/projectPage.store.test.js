import { describe, expect, it } from "vitest";
import {
  closePublisherUpload,
  createInitialState,
  openEditDialog,
  openPublisherUpload,
  selectProjectAnalyticsRequestId,
  selectViewData,
  setCurrentProject,
  setProjectAnalytics,
  setProjectAnalyticsRequestId,
  setSceneTextAnalyticsStatus,
  setUiConfig,
} from "../../src/pages/project/project.store.js";
import { EN_I18N, FR_I18N } from "../support/i18n.js";

describe("project page store", () => {
  it("opens the upload dialog with the project's name and description, which name its template", () => {
    const state = createInitialState();
    setCurrentProject(
      { state },
      { project: { name: "Project One", description: "A starter story." } },
    );
    expect(selectViewData({ state, i18n: EN_I18N }).isPublisherUploadOpen).toBe(
      false,
    );

    openPublisherUpload({ state });
    let viewData = selectViewData({ state, i18n: EN_I18N });
    expect(viewData.isPublisherUploadOpen).toBe(true);
    expect(viewData.publisherUploadTemplate).toEqual({
      name: "Project One",
      description: "A starter story.",
    });

    closePublisherUpload({ state });
    viewData = selectViewData({ state, i18n: EN_I18N });
    expect(viewData.isPublisherUploadOpen).toBe(false);
  });

  it("uses two full-width resource columns only in touch mode", () => {
    const state = createInitialState();

    const desktopViewData = selectViewData({ state, i18n: EN_I18N });
    expect(desktopViewData.resourceGridStyle).toBe("");
    expect(desktopViewData.resourceCardStyle).toContain("max-width: 128px");

    setUiConfig({ state }, { uiConfig: { id: "touch" } });

    const mobileViewData = selectViewData({ state, i18n: EN_I18N });
    expect(mobileViewData.resourceGridStyle).toContain(
      "grid-template-columns: repeat(2, minmax(0, 1fr))",
    );
    expect(mobileViewData.resourceCardStyle).toContain("width: 100%");
    expect(mobileViewData.resourceCardStyle).toContain("min-width: 0");
  });

  it("tracks the latest project analytics request", () => {
    const state = createInitialState();

    expect(selectProjectAnalyticsRequestId({ state })).toBe(0);
    setProjectAnalyticsRequestId({ state }, { requestId: 2 });
    expect(selectProjectAnalyticsRequestId({ state })).toBe(2);
  });

  it("loads until the first analytics snapshot, including an empty project", () => {
    const state = createInitialState();

    expect(selectViewData({ state, i18n: EN_I18N }).isSceneTextLoading).toBe(
      true,
    );

    setProjectAnalytics({ state }, { analytics: { scenes: [] } });
    setSceneTextAnalyticsStatus({ state }, { status: "ready" });

    const viewData = selectViewData({ state, i18n: EN_I18N });
    expect(viewData.isSceneTextLoading).toBe(false);
    expect(viewData.hasSceneTextError).toBe(false);
    expect(viewData.sceneCount).toBe("0");
  });

  it("writes the resolution as the locale does", () => {
    const state = createInitialState();
    setCurrentProject(
      { state },
      {
        project: {
          name: "Project One",
          resolution: { width: 1920, height: 1080 },
        },
      },
    );
    const resolution = (i18n) =>
      selectViewData({ state, i18n }).detailFields.at(-1).value;

    expect(resolution(EN_I18N)).toBe("1920 × 1080");
    expect(resolution(FR_I18N)).toBe("1920\u00a0×\u00a01080");
  });

  it("shows project language in detail and the edit form", () => {
    const state = createInitialState();
    setCurrentProject(
      { state },
      {
        project: {
          name: "Project One",
          description: "Project description",
          language: "ja",
          resolution: { width: 1920, height: 1080 },
        },
      },
    );
    openEditDialog({ state });

    const viewData = selectViewData({ state, i18n: EN_I18N });
    const languageDetail = viewData.detailFields.find(
      (field) => field.label === "Project Language",
    );
    const languageField = viewData.editForm.fields.find(
      (field) => field.name === "language",
    );

    expect(languageDetail).toEqual({
      type: "slot",
      slot: "project-language",
      label: "Project Language",
    });
    expect(viewData.projectLanguage).toBe("Japanese");
    expect(languageField).toEqual({
      name: "language",
      type: "select",
      label: "Project Language",
      description:
        "This language determines whether writing goals use word or character counts.",
      required: true,
      clearable: false,
      searchable: true,
      searchPlaceholder: "Search languages...",
      emptySearchLabel: "No languages found",
      options: [
        { value: "en", label: "English", suffixText: "en" },
        { value: "es", label: "Spanish", suffixText: "es" },
        { value: "pt", label: "Portuguese", suffixText: "pt" },
        { value: "ru", label: "Russian", suffixText: "ru" },
        { value: "ja", label: "Japanese", suffixText: "ja" },
        {
          value: "zh-Hans",
          label: "Chinese - Simplified",
          suffixText: "zh-Hans",
        },
        {
          value: "zh-Hant",
          label: "Chinese - Traditional",
          suffixText: "zh-Hant",
        },
        { value: "ko", label: "Korean", suffixText: "ko" },
        { value: "fr", label: "French", suffixText: "fr" },
        { value: "it", label: "Italian", suffixText: "it" },
        { value: "ar", label: "Arabic", suffixText: "ar" },
        { value: "uk", label: "Ukrainian", suffixText: "uk" },
        { value: "bn", label: "Bangla/Bengali", suffixText: "bn" },
        { value: "hi", label: "Hindi", suffixText: "hi" },
        { value: "ur", label: "Urdu", suffixText: "ur" },
        { value: "id", label: "Indonesian", suffixText: "id" },
        { value: "ms", label: "Malaysian", suffixText: "ms" },
        { value: "th", label: "Thai", suffixText: "th" },
        { value: "vi", label: "Vietnamese", suffixText: "vi" },
        { value: "fil", label: "Filipino", suffixText: "fil" },
        { value: "de", label: "German", suffixText: "de" },
        { value: "mr", label: "Marathi", suffixText: "mr" },
        { value: "te", label: "Telugu", suffixText: "te" },
        { value: "tr", label: "Turkish", suffixText: "tr" },
        { value: "ta", label: "Tamil", suffixText: "ta" },
        { value: "fa", label: "Persian/Farsi", suffixText: "fa" },
        { value: "sw", label: "Swahili", suffixText: "sw" },
        { value: "ha", label: "Hausa", suffixText: "ha" },
        {
          value: "pa-Guru",
          label: "Punjabi - Gurmukhi",
          suffixText: "pa-Guru",
        },
        { value: "gu", label: "Gujarati", suffixText: "gu" },
        { value: "pl", label: "Polish", suffixText: "pl" },
        { value: "nl", label: "Dutch", suffixText: "nl" },
      ],
    });
    expect(viewData.editDefaultValues.language).toBe("ja");
  });

  it("formats localized resource and scene analytics", () => {
    const state = createInitialState();
    setProjectAnalytics(
      { state },
      {
        analytics: {
          resourceGroups: [
            {
              key: "assets",
              resources: [
                { key: "images", count: 12 },
                { key: "characters", count: 1 },
              ],
            },
          ],
          characterResources: [
            {
              id: "character-1",
              name: "Hero",
              spriteCount: 6,
            },
          ],
          scenes: [
            {
              id: "scene-1",
              name: "Opening",
              textStats: {
                lineCount: 42,
                wordCount: 1_234,
                characterCount: 5_678,
                language: "en",
              },
            },
          ],
        },
      },
    );
    setSceneTextAnalyticsStatus({ state }, { status: "ready" });

    const viewData = selectViewData({ state, i18n: EN_I18N });

    expect(viewData.resourceGroups).toEqual([
      {
        key: "assets",
        label: "Assets",
        resources: [
          { key: "images", label: "Images", count: "12" },
          { key: "characters", label: "Characters", count: "1" },
        ],
      },
    ]);
    expect(viewData.characterResources).toEqual([
      {
        id: "character-1",
        name: "Hero",
        spriteCount: "6",
      },
    ]);
    expect(viewData.sceneTextStats).toEqual([
      {
        id: "scene-1",
        name: "Opening",
        lineCount: "42",
        textCount: "1,234",
      },
    ]);
    expect(viewData.sceneLineCountLabel).toBe("Lines");
    expect(viewData.sceneTextCountLabel).toBe("Words");
    expect(viewData.sceneCount).toBe("1");
    expect(viewData.sceneCountLabel).toBe("Scenes");
    expect(viewData.totalLineCount).toBe("42");
    expect(viewData.totalTextCount).toBe("1,234");
    expect(viewData.isSceneTextLoading).toBe(false);

    setCurrentProject(
      { state },
      {
        project: {
          language: "ja",
        },
      },
    );

    const staleLanguageViewData = selectViewData({ state, i18n: EN_I18N });

    expect(staleLanguageViewData.sceneTextStats).toEqual([]);
    expect(staleLanguageViewData.sceneCount).toBe("1");
    expect(staleLanguageViewData.isSceneTextLoading).toBe(true);

    setProjectAnalytics(
      { state },
      {
        analytics: {
          scenes: [
            {
              id: "scene-1",
              name: "Opening",
              textStats: {
                lineCount: 56,
                wordCount: 1_234,
                characterCount: 5_678,
                language: "ja",
              },
            },
          ],
        },
      },
    );

    const japaneseViewData = selectViewData({ state, i18n: EN_I18N });

    expect(japaneseViewData.sceneTextStats[0].lineCount).toBe("56");
    expect(japaneseViewData.sceneTextStats[0].textCount).toBe("5,678");
    expect(japaneseViewData.totalLineCount).toBe("56");
    expect(japaneseViewData.sceneTextCountLabel).toBe("Characters");
    expect(japaneseViewData.totalTextCount).toBe("5,678");
    expect(japaneseViewData.isSceneTextLoading).toBe(false);
  });

  it("keeps loading while scene text statistics are missing", () => {
    const state = createInitialState();
    setProjectAnalytics(
      { state },
      {
        analytics: {
          scenes: [
            {
              id: "scene-1",
              name: "Opening",
              textStats: undefined,
            },
          ],
        },
      },
    );

    const viewData = selectViewData({ state, i18n: EN_I18N });

    expect(viewData.sceneCount).toBe("1");
    expect(viewData.sceneTextStats).toEqual([]);
    expect(viewData.totalTextCount).toBe("0");
    expect(viewData.isSceneTextLoading).toBe(true);
  });

  it("stops loading when scene text analytics reach an error state", () => {
    const state = createInitialState();
    setProjectAnalytics(
      { state },
      {
        analytics: {
          scenes: [
            {
              id: "scene-1",
              name: "Opening",
              textStats: undefined,
            },
          ],
        },
      },
    );
    setSceneTextAnalyticsStatus({ state }, { status: "error" });

    const viewData = selectViewData({ state, i18n: EN_I18N });

    expect(viewData.isSceneTextLoading).toBe(false);
    expect(viewData.hasSceneTextError).toBe(true);
    expect(viewData.sceneTextStats).toEqual([]);
  });
});
