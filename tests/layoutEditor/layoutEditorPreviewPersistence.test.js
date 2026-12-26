import { describe, expect, it } from "vitest";
import {
  createInitialState as createLayoutEditorState,
  setPreviewData as setLayoutEditorPreviewData,
  syncRepositoryState as syncLayoutEditorRepositoryState,
} from "../../src/pages/layoutEditor/layoutEditor.store.js";
import {
  createInitialState as createPreviewComponentState,
  hydratePreviewState,
  selectPreviewData,
  setDialogueDefaultValue,
  setLayoutState,
  setRepositoryState,
} from "../../src/components/layoutEditorPreview/layoutEditorPreview.store.js";
import { EN_I18N } from "../support/i18n.js";

const EMPTY_COLLECTION = {
  items: {},
  tree: [],
};

describe("layoutEditor preview persistence", () => {
  it("hydrates persisted preview data back into the preview component state", () => {
    const state = createPreviewComponentState();
    const persistedPreviewData = {
      backgroundImageId: "image-preview",
      variables: {
        score: 7,
      },
      form: {
        values: {
          name: "Ada",
          code: "B42",
        },
      },
      runtime: {
        dialogueTextSpeed: 25,
        autoMode: true,
        skipMode: false,
        isLineCompleted: true,
      },
      dialogue: {
        characterId: "character-1",
        character: {
          name: "Aki",
        },
        content: [{ text: "Saved dialogue preview" }],
      },
      historyDialogue: [],
      choice: {
        items: [],
      },
      saveSlots: [],
    };

    setLayoutState(
      { state },
      {
        layoutState: {
          id: "layout-dialogue",
          layoutType: "dialogue-adv",
          elements: EMPTY_COLLECTION,
        },
      },
    );
    setRepositoryState(
      { state },
      {
        repositoryState: {
          layouts: EMPTY_COLLECTION,
          images: EMPTY_COLLECTION,
          variables: {
            items: {
              score: {
                id: "score",
                type: "variable",
                variableType: "number",
                name: "Score",
                value: 0,
              },
            },
            tree: [],
          },
        },
      },
    );

    hydratePreviewState(
      { state, i18n: EN_I18N },
      {
        previewData: persistedPreviewData,
        charactersData: {
          items: { "character-1": { id: "character-1", name: "Aki" } },
          tree: [{ id: "character-1" }],
        },
      },
    );

    expect(state.dialogueDefaultValues).toMatchObject({
      "dialogue-character-id": "character-1",
      "dialogue-custom-character-name": false,
      "dialogue-character-name": "Aki",
      "dialogue-content": "Saved dialogue preview",
    });
    expect(state.previewVariableValues).toMatchObject({
      "variables.score": 7,
    });
    expect(state.previewInputFieldValues).toEqual({
      name: "Ada",
      code: "B42",
    });
    expect(selectPreviewData({ state, i18n: EN_I18N })).toMatchObject({
      backgroundImageId: "image-preview",
      runtime: {
        dialogueTextSpeed: 25,
        autoMode: true,
        skipMode: false,
        isLineCompleted: true,
      },
      dialogue: {
        characterId: "character-1",
        character: {
          name: "Aki",
        },
        content: [{ text: "Saved dialogue preview" }],
      },
    });
  });

  it("applies dialogue runtime toggles after hydrating persisted preview data", () => {
    const state = createPreviewComponentState();
    setLayoutState(
      { state },
      {
        layoutState: {
          id: "layout-dialogue",
          layoutType: "dialogue-adv",
          elements: EMPTY_COLLECTION,
        },
      },
    );
    setRepositoryState(
      { state },
      {
        repositoryState: {
          layouts: EMPTY_COLLECTION,
          images: EMPTY_COLLECTION,
          variables: EMPTY_COLLECTION,
        },
      },
    );
    hydratePreviewState(
      { state, i18n: EN_I18N },
      {
        previewData: {
          runtime: {
            skipMode: false,
          },
          dialogue: {
            content: [{ text: "Saved dialogue preview" }],
          },
        },
      },
    );

    setDialogueDefaultValue(
      { state },
      {
        name: "dialogue-skip-mode",
        fieldValue: true,
      },
    );

    expect(selectPreviewData({ state, i18n: EN_I18N }).runtime.skipMode).toBe(
      true,
    );
  });

  it("keeps runtime overrides for previews without dialogue data", () => {
    const state = createPreviewComponentState();

    hydratePreviewState(
      { state, i18n: EN_I18N },
      {
        previewData: {
          runtime: {
            skipMode: true,
          },
        },
      },
    );

    expect(state.previewVariableValues["runtime.skipMode"]).toBe(true);
  });

  it("loads persisted preview data but preserves unsaved local preview edits on refresh", () => {
    const state = createLayoutEditorState();

    syncLayoutEditorRepositoryState(
      { state },
      {
        projectResolution: {
          width: 1280,
          height: 720,
        },
        layoutId: "layout-1",
        resourceType: "layouts",
        layout: {
          id: "layout-1",
          type: "layout",
          name: "Layout",
          layoutType: "general",
          elements: EMPTY_COLLECTION,
        },
        persistedPreviewData: {
          backgroundImageId: "image-a",
        },
        layoutData: EMPTY_COLLECTION,
        images: EMPTY_COLLECTION,
        spritesheetsData: EMPTY_COLLECTION,
        particlesData: EMPTY_COLLECTION,
        layoutsData: EMPTY_COLLECTION,
        textStylesData: EMPTY_COLLECTION,
        colorsData: EMPTY_COLLECTION,
        fontsData: EMPTY_COLLECTION,
        variablesData: EMPTY_COLLECTION,
      },
    );

    expect(state.previewData).toEqual({
      backgroundImageId: "image-a",
    });
    expect(state.initialPreviewData).toEqual({
      backgroundImageId: "image-a",
    });

    setLayoutEditorPreviewData(
      { state },
      {
        previewData: {
          backgroundImageId: "image-local",
        },
      },
    );

    syncLayoutEditorRepositoryState(
      { state },
      {
        projectResolution: {
          width: 1280,
          height: 720,
        },
        layoutId: "layout-1",
        resourceType: "layouts",
        layout: {
          id: "layout-1",
          type: "layout",
          name: "Layout",
          layoutType: "general",
          elements: EMPTY_COLLECTION,
        },
        persistedPreviewData: {
          backgroundImageId: "image-remote",
        },
        layoutData: EMPTY_COLLECTION,
        images: EMPTY_COLLECTION,
        spritesheetsData: EMPTY_COLLECTION,
        particlesData: EMPTY_COLLECTION,
        layoutsData: EMPTY_COLLECTION,
        textStylesData: EMPTY_COLLECTION,
        colorsData: EMPTY_COLLECTION,
        fontsData: EMPTY_COLLECTION,
        variablesData: EMPTY_COLLECTION,
      },
    );

    expect(state.previewData).toEqual({
      backgroundImageId: "image-local",
    });
    expect(state.initialPreviewData).toEqual({
      backgroundImageId: "image-a",
    });
    expect(state.persistedPreviewData).toEqual({
      backgroundImageId: "image-remote",
    });
  });
});
