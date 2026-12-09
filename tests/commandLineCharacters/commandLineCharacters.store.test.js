import { describe, expect, it } from "vitest";
import {
  addCharacter,
  createInitialState,
  moveCharacter,
  removeCharacterFlipOption,
  removeCharacterShaderAdjustmentOption,
  selectCharacterFlipOptionEnabled,
  selectViewData,
  setAnimations,
  setExistingCharacters,
  setItems,
  setMode,
  setUiConfig,
  setSelectedCharacterIndex,
  setSelectedSpriteGroupId,
  setTransforms,
  showAddCharacterTransformDropdownMenu,
  showCharacterFlipOption,
  showDropdownMenu,
  updateCharacterBlurEnabled,
  updateCharacterBlurField,
  updateCharacterCustomTransform,
  updateCharacterCustomTransformEnabled,
  updateCharacterOpacity,
  updateCharacterShaderAdjustment,
} from "../../src/components/commandLineCharacters/commandLineCharacters.store.js";
import { COMMAND_LINE_SHADER_ADJUSTMENTS } from "../../src/internal/commandLineShaderAdjustments.js";
import { EN_I18N, FR_I18N, PT_I18N } from "../support/i18n.js";
import { renderViewYaml } from "../support/renderView.js";

const COMMAND_LINE_CHARACTERS_VIEW =
  "src/components/commandLineCharacters/commandLineCharacters.view.yaml";

const createSpriteSelectState = () => {
  const state = createInitialState();

  setItems(
    { state },
    {
      items: {
        items: {
          "character-hero": {
            id: "character-hero",
            type: "character",
            name: "Hero",
            spriteGroups: [
              {
                id: "body",
                name: "Body",
                tags: [],
              },
              {
                id: "face",
                name: "Face",
                tags: ["tag-face"],
              },
            ],
            sprites: {
              items: {
                "folder-variants": {
                  id: "folder-variants",
                  type: "folder",
                  name: "Variants",
                },
                "sprite-face": {
                  id: "sprite-face",
                  type: "image",
                  name: "Smile",
                  fileId: "file-face",
                  tagIds: ["tag-face"],
                },
                "sprite-body": {
                  id: "sprite-body",
                  type: "image",
                  name: "Body A",
                  fileId: "file-body",
                  tagIds: ["tag-body"],
                },
                "sprite-untagged": {
                  id: "sprite-untagged",
                  type: "image",
                  name: "Fallback",
                  fileId: "file-untagged",
                },
              },
              tree: [
                {
                  id: "folder-variants",
                  children: [{ id: "sprite-face" }, { id: "sprite-body" }],
                },
                { id: "sprite-untagged" },
              ],
            },
          },
        },
        tree: [{ id: "character-hero" }],
      },
    },
  );
  setExistingCharacters(
    { state },
    {
      characters: [
        {
          id: "character-hero",
          sprites: [],
        },
      ],
    },
  );
  setMode({ state }, { mode: "sprite-select" });
  setSelectedCharacterIndex({ state }, { index: 0 });

  return state;
};

describe("commandLineCharacters.store sprite group filtering", () => {
  it("exposes a single clearable animation option list with type suffix text", () => {
    const state = createInitialState();

    setItems(
      { state },
      {
        items: {
          items: {
            "character-hero": {
              id: "character-hero",
              type: "character",
              name: "Hero",
            },
          },
          tree: [{ id: "character-hero" }],
        },
      },
    );
    setTransforms(
      { state },
      {
        transforms: {
          items: {
            "character-center": {
              id: "character-center",
              type: "transform",
              name: "Center",
            },
          },
          tree: [{ id: "character-center" }],
        },
      },
    );
    setAnimations(
      { state },
      {
        animations: {
          items: {
            "character-idle": {
              id: "character-idle",
              type: "animation",
              name: "Idle",
              animation: {
                type: "update",
              },
            },
            "character-enter": {
              id: "character-enter",
              type: "animation",
              name: "Enter",
              animation: {
                type: "transition",
              },
            },
          },
          tree: [{ id: "character-idle" }, { id: "character-enter" }],
        },
      },
    );
    setExistingCharacters(
      { state },
      {
        characters: [
          {
            id: "character-hero",
            animations: {
              resourceId: "character-enter",
            },
          },
        ],
      },
    );

    const viewData = selectViewData({ state, i18n: EN_I18N });

    expect(viewData.defaultValues.characters[0]).toMatchObject({
      id: "character-hero",
      animationMode: "transition",
      animationId: "character-enter",
    });
    expect(viewData.defaultValues.animationOptions).toEqual([
      {
        value: "character-idle",
        label: "Idle",
        suffixText: "Update",
      },
      {
        value: "character-enter",
        label: "Enter",
        suffixText: "Transition",
      },
    ]);
  });

  it("orders sprite group tabs with the top preview layer first", () => {
    const state = createSpriteSelectState();

    const viewData = selectViewData({ state, i18n: EN_I18N });

    expect(viewData.spriteSelectionTabs).toEqual([
      {
        id: "face",
        label: "Face",
      },
      {
        id: "body",
        label: "Body",
      },
    ]);
    expect(viewData.selectedSpriteGroupId).toBe("face");
    expect(viewData.selectedSpriteGroupName).toBe("Face");
  });

  it("offers None in the sprite picker only for a character with sprite groups", () => {
    const groupedHtml = renderViewYaml(
      COMMAND_LINE_CHARACTERS_VIEW,
      selectViewData({ state: createSpriteSelectState(), i18n: EN_I18N }),
    );
    expect(groupedHtml).toContain('id="spriteGroupTabs"');
    expect(groupedHtml).toContain('id="noneSprite"');
    expect(groupedHtml).toContain('aria-pressed="true"');

    const plainState = createInitialState();
    setItems(
      { state: plainState },
      {
        items: {
          items: {
            "character-one": {
              id: "character-one",
              type: "character",
              name: "Character One",
              sprites: {
                items: {
                  "sprite-one": {
                    id: "sprite-one",
                    type: "image",
                    name: "Sprite One",
                    fileId: "file-one",
                  },
                },
                tree: [{ id: "sprite-one" }],
              },
            },
          },
          tree: [{ id: "character-one" }],
        },
      },
    );
    setExistingCharacters(
      { state: plainState },
      { characters: [{ id: "character-one", sprites: [] }] },
    );
    setMode({ state: plainState }, { mode: "sprite-select" });
    setSelectedCharacterIndex({ state: plainState }, { index: 0 });

    const plainHtml = renderViewYaml(
      COMMAND_LINE_CHARACTERS_VIEW,
      selectViewData({ state: plainState, i18n: EN_I18N }),
    );
    expect(plainHtml).not.toContain('id="spriteGroupTabs"');
    expect(plainHtml).not.toContain('id="noneSprite"');
    expect(plainHtml).toContain('data-sprite-id="sprite-one"');
  });

  it("exposes current-mode sprite group boxes for multipart characters", () => {
    const state = createSpriteSelectState();

    setMode({ state }, { mode: "current" });

    const viewData = selectViewData({ state, i18n: EN_I18N });

    expect(viewData.defaultValues.characters[0].showSpriteGroupBoxes).toBe(
      true,
    );
    expect(viewData.defaultValues.characters[0].spriteGroupBoxes).toEqual([
      {
        id: "face",
        name: "Face",
        selectedSpriteId: undefined,
        selectedSpriteName: "No sprite",
        hasSelection: false,
        backgroundColor: "bg",
      },
      {
        id: "body",
        name: "Body",
        selectedSpriteId: undefined,
        selectedSpriteName: "No sprite",
        hasSelection: false,
        backgroundColor: "bg",
      },
    ]);
  });

  it("displays selected characters in reverse order while preserving source indices", () => {
    const state = createInitialState();

    setItems(
      { state },
      {
        items: {
          items: {
            "character-hero": {
              id: "character-hero",
              type: "character",
              name: "Hero",
            },
            "character-rival": {
              id: "character-rival",
              type: "character",
              name: "Rival",
            },
          },
          tree: [{ id: "character-hero" }, { id: "character-rival" }],
        },
      },
    );
    setExistingCharacters(
      { state },
      {
        characters: [
          {
            id: "character-hero",
          },
          {
            id: "character-rival",
          },
        ],
      },
    );

    const viewData = selectViewData({ state, i18n: EN_I18N });

    expect(
      viewData.selectedCharacters.map((character) => character.id),
    ).toEqual(["character-hero", "character-rival"]);
    expect(
      viewData.defaultValues.characters.map((character) => ({
        id: character.id,
        characterIndex: character.characterIndex,
      })),
    ).toEqual([
      {
        id: "character-rival",
        characterIndex: 1,
      },
      {
        id: "character-hero",
        characterIndex: 0,
      },
    ]);

    showDropdownMenu(
      { state },
      {
        position: { x: 10, y: 20 },
        characterIndex: 0,
      },
    );
    expect(state.dropdownMenu.items).toEqual([
      { label: "Move Up", type: "item", value: "move-up" },
      { label: "Delete", type: "item", value: "delete" },
    ]);

    moveCharacter({ state }, { index: 0, offset: 1 });
    expect(state.selectedCharacters.map((character) => character.id)).toEqual([
      "character-rival",
      "character-hero",
    ]);
    expect(
      selectViewData({ state, i18n: EN_I18N }).defaultValues.characters.map(
        (character) => ({
          id: character.id,
          characterIndex: character.characterIndex,
        }),
      ),
    ).toEqual([
      {
        id: "character-hero",
        characterIndex: 1,
      },
      {
        id: "character-rival",
        characterIndex: 0,
      },
    ]);
  });

  it("adds a new character at the bottom of the displayed character list", () => {
    const state = createInitialState();

    setItems(
      { state },
      {
        items: {
          items: {
            hero: { id: "hero", type: "character", name: "Hero" },
            rival: { id: "rival", type: "character", name: "Rival" },
            newcomer: {
              id: "newcomer",
              type: "character",
              name: "Newcomer",
            },
          },
          tree: [{ id: "hero" }, { id: "rival" }, { id: "newcomer" }],
        },
      },
    );
    setExistingCharacters(
      { state },
      { characters: [{ id: "hero" }, { id: "rival" }] },
    );

    addCharacter({ state }, { id: "newcomer" });

    expect(state.selectedCharacters.map((character) => character.id)).toEqual([
      "newcomer",
      "hero",
      "rival",
    ]);
    expect(
      selectViewData({ state, i18n: EN_I18N }).defaultValues.characters.map(
        (character) => character.id,
      ),
    ).toEqual(["rival", "hero", "newcomer"]);
  });

  it("normalizes character opacity and blur controls", () => {
    const state = createInitialState();

    setItems(
      { state },
      {
        items: {
          items: {
            "character-hero": {
              id: "character-hero",
              type: "character",
              name: "Hero",
            },
          },
          tree: [{ id: "character-hero" }],
        },
      },
    );
    setExistingCharacters(
      { state },
      {
        characters: [
          {
            id: "character-hero",
            opacity: "0.6",
            blur: {
              x: "7",
              y: "8",
              quality: "4",
              kernelSize: 12,
              repeatEdgePixels: "false",
            },
          },
        ],
      },
    );

    let selectedCharacter = state.selectedCharacters[0];
    expect(selectedCharacter.opacity).toBe(0.6);
    expect(selectedCharacter.blur).toEqual({
      x: 7,
      y: 8,
      quality: 4,
      kernelSize: 11,
      repeatEdgePixels: false,
    });

    let viewData = selectViewData({ state, i18n: EN_I18N });
    expect(viewData.defaultValues.characters[0]).toMatchObject({
      opacity: 0.6,
      blurEnabled: true,
      blur: {
        x: 7,
        y: 8,
        quality: 4,
        kernelSize: 11,
        repeatEdgePixels: false,
      },
    });
    expect(viewData.defaultValues.blurRepeatEdgeOptions).toEqual([
      { value: false, label: "No" },
      { value: true, label: "Yes" },
    ]);

    updateCharacterOpacity({ state }, { index: 0, opacity: "-1" });
    expect(state.selectedCharacters[0].opacity).toBe(0);

    updateCharacterBlurEnabled({ state }, { index: 0, enabled: false });
    expect(state.selectedCharacters[0].blur).toBeNull();

    updateCharacterBlurEnabled({ state }, { index: 0, enabled: true });
    updateCharacterBlurField(
      { state },
      {
        index: 0,
        fieldName: "repeatEdgePixels",
        value: false,
      },
    );

    selectedCharacter = state.selectedCharacters[0];
    expect(selectedCharacter.blur).toEqual({
      x: 6,
      y: 9,
      quality: 3,
      kernelSize: 9,
      repeatEdgePixels: false,
    });

    viewData = selectViewData({ state, i18n: EN_I18N });
    expect(viewData.defaultValues.characters[0]).toMatchObject({
      opacity: 0,
      blurEnabled: true,
      blur: selectedCharacter.blur,
    });
  });

  it("manages header-only flips independently for duplicate character resources", () => {
    const state = createInitialState();
    setItems(
      { state },
      {
        items: {
          items: {
            "character-hero": {
              id: "character-hero",
              type: "character",
              name: "Hero",
            },
          },
          tree: [{ id: "character-hero" }],
        },
      },
    );
    setExistingCharacters(
      { state },
      {
        characters: [{ id: "character-hero" }, { id: "character-hero" }],
      },
    );

    showCharacterFlipOption({ state }, { index: 0, optionId: "flip-x" });
    showCharacterFlipOption({ state }, { index: 1, optionId: "flip-y" });

    expect(state.selectedCharacters[0]).toMatchObject({ flipX: true });
    expect(state.selectedCharacters[0].flipY).toBeUndefined();
    expect(state.selectedCharacters[1]).toMatchObject({ flipY: true });
    expect(state.selectedCharacters[1].flipX).toBeUndefined();
    expect(
      selectCharacterFlipOptionEnabled(
        { state },
        { index: 1, optionId: "flip-y" },
      ),
    ).toBe(true);

    const viewData = selectViewData({ state, i18n: EN_I18N });
    expect(
      viewData.form.fields.map((section) =>
        section.fields.find((field) => field.id?.includes("flip-")),
      ),
    ).toEqual([
      expect.objectContaining({
        id: "character-1-flip-y",
        label: "Flip Y",
        action: expect.objectContaining({ id: "remove" }),
        fields: [],
      }),
      expect.objectContaining({
        id: "character-0-flip-x",
        label: "Flip X",
        action: expect.objectContaining({ id: "remove" }),
        fields: [],
      }),
    ]);

    removeCharacterFlipOption({ state }, { index: 0, optionId: "flip-x" });
    expect(state.selectedCharacters[0].flipX).toBe(false);
    expect(state.selectedCharacters[1].flipY).toBe(true);
    expect(
      selectCharacterFlipOptionEnabled(
        { state },
        { index: 0, optionId: "flip-x" },
      ),
    ).toBe(false);
  });

  it("manages canonically ordered shader adjustments for each character", () => {
    const state = createInitialState();
    const customFilter = {
      id: "customFilter",
      type: "shader",
      parameters: { strength: 0.5 },
      source: {},
    };
    setItems(
      { state },
      {
        items: {
          items: {
            "character-hero": {
              id: "character-hero",
              type: "character",
              name: "Hero",
            },
          },
          tree: [{ id: "character-hero" }],
        },
      },
    );
    setExistingCharacters(
      { state },
      {
        characters: [
          {
            id: "character-hero",
            filters: [customFilter],
          },
        ],
      },
    );

    for (const adjustment of [...COMMAND_LINE_SHADER_ADJUSTMENTS].reverse()) {
      updateCharacterShaderAdjustment(
        { state },
        {
          index: 0,
          adjustmentId: adjustment.id,
          value: adjustment.defaultValue,
        },
      );
    }

    const character = state.selectedCharacters[0];
    expect(character.filters.map((filter) => filter.id)).toEqual([
      customFilter.id,
      ...COMMAND_LINE_SHADER_ADJUSTMENTS.map(
        (adjustment) => adjustment.filterId,
      ),
    ]);

    let viewData = selectViewData({ state, i18n: EN_I18N });
    expect(
      viewData.defaultValues.characters[0].shaderAdjustments.every(
        (adjustment) => adjustment.enabled,
      ),
    ).toBe(true);
    expect(
      viewData.form.fields[0].fields
        .filter((field) => field.type === "section")
        .map((field) => field.id),
    ).toEqual(
      COMMAND_LINE_SHADER_ADJUSTMENTS.map(
        (adjustment) => `character-0-${adjustment.id}`,
      ),
    );
    expect(viewData.form.fields[0].action).toMatchObject({ id: "add" });

    removeCharacterShaderAdjustmentOption(
      { state },
      { index: 0, adjustmentId: "saturation" },
    );
    viewData = selectViewData({ state, i18n: EN_I18N });
    expect(
      viewData.defaultValues.characters[0].shaderAdjustments.find(
        (adjustment) => adjustment.id === "saturation",
      ).enabled,
    ).toBe(false);
    expect(character.filters.map((filter) => filter.id)).not.toContain(
      "backgroundSaturation",
    );
  });

  it("builds stacked preview file ids for multipart characters in group order", () => {
    const state = createSpriteSelectState();

    setExistingCharacters(
      { state },
      {
        characters: [
          {
            id: "character-hero",
            sprites: [
              {
                id: "body",
                resourceId: "sprite-body",
              },
              {
                id: "face",
                resourceId: "sprite-face",
              },
            ],
          },
        ],
      },
    );
    setMode({ state }, { mode: "current" });

    const viewData = selectViewData({ state, i18n: EN_I18N });

    expect(viewData.defaultValues.characters[0].spritePreviewFileIds).toEqual([
      "file-body",
      "file-face",
    ]);
    expect(
      viewData.defaultValues.characters[0].spriteGroupBoxes.map(
        (spriteGroupBox) => spriteGroupBox.backgroundColor,
      ),
    ).toEqual(["mu", "mu"]);
  });

  it("exposes spritesheet sprites for selection and current previews", () => {
    const state = createInitialState();

    setItems(
      { state },
      {
        items: {
          items: {
            "character-hero": {
              id: "character-hero",
              type: "character",
              name: "Hero",
              spriteGroups: [
                {
                  id: "expression",
                  name: "Expression",
                  tags: ["tag-expression"],
                },
              ],
              sprites: {
                items: {
                  "folder-expressions": {
                    id: "folder-expressions",
                    type: "folder",
                    name: "Expressions",
                  },
                  "sprite-expression-sheet": {
                    id: "sprite-expression-sheet",
                    type: "spritesheet",
                    name: "Expression Sheet",
                    fileId: "file-expression-sheet",
                    tagIds: ["tag-expression"],
                  },
                  "sprite-body": {
                    id: "sprite-body",
                    type: "image",
                    name: "Body",
                    fileId: "file-body",
                  },
                },
                tree: [
                  {
                    id: "folder-expressions",
                    children: [
                      { id: "sprite-expression-sheet" },
                      { id: "sprite-body" },
                    ],
                  },
                ],
              },
            },
          },
          tree: [{ id: "character-hero" }],
        },
      },
    );
    setExistingCharacters(
      { state },
      {
        characters: [
          {
            id: "character-hero",
            sprites: [
              {
                id: "expression",
                resourceId: "sprite-expression-sheet",
              },
            ],
          },
        ],
      },
    );

    let viewData = selectViewData({ state, i18n: EN_I18N });
    expect(viewData.defaultValues.characters[0]).toMatchObject({
      hasSpritePreview: true,
      spritePreviewFileIds: ["file-expression-sheet"],
      spritePreviewLayers: [
        {
          kind: "spritesheet",
          itemId: "sprite-expression-sheet",
          fileId: "file-expression-sheet",
          previewKey:
            "spritesheet:sprite-expression-sheet:file-expression-sheet:::",
        },
      ],
    });
    expect(viewData.defaultValues.characters[0].spriteGroupBoxes).toEqual([
      {
        id: "expression",
        name: "Expression",
        selectedSpriteId: "sprite-expression-sheet",
        selectedSpriteName: "Expression Sheet",
        hasSelection: true,
        backgroundColor: "mu",
      },
    ]);

    setMode({ state }, { mode: "sprite-select" });
    setSelectedCharacterIndex({ state }, { index: 0 });
    setSelectedSpriteGroupId({ state }, { spriteGroupId: "expression" });

    viewData = selectViewData({ state, i18n: EN_I18N });
    expect(viewData.spriteGroups).toHaveLength(1);
    expect(viewData.spriteGroups[0].children).toEqual([
      expect.objectContaining({
        id: "sprite-expression-sheet",
        type: "spritesheet",
        previewKind: "spritesheet",
        previewFileId: "file-expression-sheet",
        previewKey:
          "spritesheet:sprite-expression-sheet:file-expression-sheet:::",
      }),
    ]);
    expect(viewData.spriteItems.map((item) => item.id)).toEqual([
      "folder-expressions",
    ]);
  });

  it("filters sprites by the selected sprite group tags", () => {
    const state = createSpriteSelectState();
    setSelectedSpriteGroupId({ state }, { spriteGroupId: "face" });

    const viewData = selectViewData({ state, i18n: EN_I18N });

    expect(viewData.spriteItems.map((item) => item.id)).toEqual([
      "folder-variants",
    ]);
    expect(viewData.spriteGroups).toHaveLength(1);
    expect(viewData.spriteGroups[0].children.map((item) => item.id)).toEqual([
      "sprite-face",
    ]);
  });

  it("does not filter sprites when the selected sprite group has no tags", () => {
    const state = createSpriteSelectState();
    setSelectedSpriteGroupId({ state }, { spriteGroupId: "body" });

    const viewData = selectViewData({ state, i18n: EN_I18N });
    const visibleSpriteIds = viewData.spriteGroups.flatMap((group) =>
      group.children.map((item) => item.id),
    );

    expect(visibleSpriteIds).toEqual([
      "sprite-untagged",
      "sprite-face",
      "sprite-body",
    ]);
    expect(viewData.spriteItems).toHaveLength(2);
  });
});

describe("commandLineCharacters.store custom transforms", () => {
  it("copies the selected predefined transform into character custom transform fields", () => {
    const state = createInitialState();
    setItems(
      { state },
      {
        items: {
          items: {
            "character-hero": {
              id: "character-hero",
              type: "character",
              name: "Hero",
            },
          },
          tree: [{ id: "character-hero" }],
        },
      },
    );
    setTransforms(
      { state },
      {
        transforms: {
          items: {
            "character-center": {
              id: "character-center",
              type: "transform",
              name: "Center",
              x: 960,
              y: 540,
              scaleX: 1,
              scaleY: 1,
              rotation: 0,
              anchorX: 0.5,
              anchorY: 0.5,
              originX: 100,
              originY: 80,
            },
          },
          tree: [{ id: "character-center" }],
        },
      },
    );
    setExistingCharacters(
      { state },
      {
        characters: [
          {
            id: "character-hero",
            transformId: "character-center",
            sprites: [],
          },
        ],
      },
    );

    updateCharacterCustomTransformEnabled(
      { state },
      {
        index: 0,
        enabled: true,
      },
    );
    updateCharacterCustomTransform(
      { state },
      {
        index: 0,
        transform: {
          x: 980,
          y: 560,
          scaleX: 1.25,
          scaleY: 1.25,
          rotation: 5,
          anchorX: 0.5,
          anchorY: 0.5,
          originX: 100,
          originY: 80,
        },
      },
    );

    expect(
      selectViewData({ state, i18n: EN_I18N }).defaultValues.characters[0],
    ).toMatchObject({
      transformId: "character-center",
      customTransform: true,
      x: 980,
      y: 560,
      scaleX: 1.25,
      scaleY: 1.25,
      customTransformDetails: expect.arrayContaining([
        { label: "Position", value: "980, 560" },
        { label: "Scale", value: "1.25 x 1.25" },
      ]),
    });
    expect(
      selectViewData({
        state,
        i18n: FR_I18N,
      }).defaultValues.characters[0].customTransformDetails.map(
        (item) => item.value,
      ),
    ).toEqual(["980\u202f; 560", "1,25\u00a0×\u00a01,25"]);
  });
});

describe("commandLineCharacters.store mobile resource selectors", () => {
  it("fills each row with 16:9 cards, without the folder list in touch mode", () => {
    const state = createInitialState();
    setUiConfig({ state }, { uiConfig: { inputMode: "touch" } });

    const viewData = selectViewData({ state, i18n: EN_I18N });

    expect(viewData.showResourceSelectorFileExplorer).toBe(false);
    // Two a row in the iPad's panel, more where there is room.
    expect(viewData.resourceSelectorGridStyle).toContain(
      "grid-template-columns: repeat(auto-fill, minmax(min(100%, max(120px, min(180px, calc((100% - var(--spacing-lg)) / 2)))), 1fr))",
    );
    expect(viewData.resourceSelectorItemStyle).toContain("width: 100%");
    expect(viewData.resourceSelectorCardStyle).toContain("width: 100%");
    expect(viewData.characterSelectorPreviewStyle).toBe(
      "width: 100%; aspect-ratio: 16 / 9;",
    );
  });

  it("keeps the folder list outside touch mode", () => {
    const viewData = selectViewData({
      state: createInitialState(),
      i18n: EN_I18N,
    });

    expect(viewData.showResourceSelectorFileExplorer).toBe(true);
    expect(viewData.resourceSelectorGridStyle).toContain(
      "repeat(auto-fill, minmax(min(100%, max(120px, min(180px, calc((100% - var(--spacing-lg)) / 2)))), 1fr))",
    );
    expect(viewData.characterSelectorPreviewStyle).toBe(
      "width: 100%; aspect-ratio: 16 / 9;",
    );
  });
});

describe("commandLineCharacters.store fallback names", () => {
  it("names sprite groups without a name by their position in the active locale", () => {
    const state = createInitialState();
    setItems(
      { state },
      {
        items: {
          items: {
            "character-one": {
              id: "character-one",
              type: "character",
              name: "Character One",
              spriteGroups: [{ id: "body" }, { id: "face", name: "Face" }],
              sprites: { items: {}, tree: [] },
            },
          },
          tree: [{ id: "character-one" }],
        },
      },
    );
    setExistingCharacters(
      { state },
      { characters: [{ id: "character-one", sprites: [] }] },
    );
    setSelectedCharacterIndex({ state }, { index: 0 });

    const currentViewData = selectViewData({ state, i18n: PT_I18N });
    expect(
      currentViewData.defaultValues.characters[0].spriteGroupBoxes.map(
        (group) => group.name,
      ),
    ).toEqual(["Face", "Grupo 1"]);

    setMode({ state }, { mode: "sprite-select" });
    expect(
      selectViewData({ state, i18n: PT_I18N }).spriteSelectionTabs,
    ).toEqual([
      { id: "face", label: "Face" },
      { id: "body", label: "Grupo 1" },
    ]);
    expect(
      selectViewData({ state, i18n: EN_I18N }).spriteSelectionTabs[1].label,
    ).toBe("Group 1");
  });

  it("names a transform without a name in the active locale", () => {
    const state = createInitialState();
    setTransforms(
      { state },
      {
        transforms: {
          items: {
            "transform-1": { id: "transform-1", type: "transform" },
          },
          tree: [{ id: "transform-1" }],
        },
      },
    );
    showAddCharacterTransformDropdownMenu(
      { state },
      { position: { x: 0, y: 0 } },
    );

    expect(
      selectViewData({ state, i18n: PT_I18N }).dropdownMenu.items[0].label,
    ).toBe("Transformação sem nome");
    expect(
      selectViewData({ state, i18n: EN_I18N }).dropdownMenu.items[0].label,
    ).toBe("Unnamed Transform");
  });
});
