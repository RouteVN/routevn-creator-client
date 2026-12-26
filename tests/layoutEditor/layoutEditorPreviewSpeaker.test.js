import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  handleBeforeMount,
  handleDialogueFormChange,
} from "../../src/components/layoutEditorPreview/layoutEditorPreview.handlers.js";
import * as storeModule from "../../src/components/layoutEditorPreview/layoutEditorPreview.store.js";
import { createSavedLayoutPreviewData } from "../../src/internal/layoutEditorPreview/layoutEditorPreviewValues.js";
import { EN_I18N, JA_I18N } from "../support/i18n.js";

vi.mock("../../src/internal/ui/characterAvatarOptions.js", () => ({
  subscribeCharacterAvatarOptions: () => () => {},
}));

const EMPTY_COLLECTION = { items: {}, tree: [] };
const defaultTemplate = JSON.parse(
  readFileSync(
    new URL("../../static/templates/default/repository.json", import.meta.url),
    "utf8",
  ),
);

const createCharactersData = (names) => ({
  items: Object.fromEntries(
    Object.entries(names).map(([id, name]) => [
      id,
      { id, type: "character", name },
    ]),
  ),
  tree: Object.keys(names).map((id) => ({ id })),
});

const CHARACTERS = createCharactersData({
  "character-1": "Aki",
  "character-2": "Мина",
  "character-3": "美咲",
});

const createLayoutState = ({
  layoutType = "dialogue-adv",
  elements = EMPTY_COLLECTION,
} = {}) => ({ id: "layout-1", layoutType, elements });

// The Preview as the layout editor opens it with a layout's saved data.
const openPreview = ({
  previewData = {},
  charactersData = CHARACTERS,
  layoutState = createLayoutState(),
  layoutsData = EMPTY_COLLECTION,
  i18n = EN_I18N,
} = {}) => {
  const state = storeModule.createInitialState();
  const store = Object.fromEntries(
    Object.entries(storeModule)
      .filter(([, storeFunction]) => typeof storeFunction === "function")
      .map(([name, storeFunction]) => [
        name,
        (payload) => storeFunction({ state, i18n }, payload),
      ]),
  );
  store.setRepositoryState({
    repositoryState: {
      layouts: layoutsData,
      images: EMPTY_COLLECTION,
      variables: EMPTY_COLLECTION,
      characters: charactersData,
    },
  });
  const deps = {
    props: { layoutState, initialPreviewData: previewData, charactersData },
    store,
    refs: { dialogueForm: { setValues: vi.fn() } },
    render: vi.fn(),
    dispatchEvent: vi.fn(),
  };
  handleBeforeMount(deps);
  const change = (name, value) =>
    handleDialogueFormChange(deps, { _event: { detail: { name, value } } });
  return {
    formValues: deps.refs.dialogueForm.setValues,
    pickSpeaker: (characterId) => change("dialogue-character-id", characterId),
    turnOnCustomName: () => change("dialogue-custom-character-name", true),
    typeCustomName: (name) => {
      change("dialogue-custom-character-name", true);
      change("dialogue-character-name", name);
    },
    // What the page saves, as it comes back from storage.
    save: () => JSON.parse(JSON.stringify(store.selectPreviewData())),
    getShownName: () => store.selectPreviewData().dialogue.character.name,
    hasCustomName: () =>
      store.selectDialogueDefaultValues()["dialogue-custom-character-name"],
  };
};

// Preview data as it was saved before `customCharacterName`.
const createOlderPreviewData = ({ characterId = "", name }) => ({
  dialogue: {
    characterId,
    character: { name },
    content: [{ text: "Hello" }],
  },
});

const SPEAKER_CONDITION_ELEMENTS = {
  items: {
    badge: {
      id: "badge",
      type: "container",
      $when: 'dialogue.characterId == "character-1"',
    },
  },
  tree: [{ id: "badge" }],
};

describe("layout editor preview speaker", () => {
  it("fills the custom name with the speaker's name when it is turned on", () => {
    const preview = openPreview();
    preview.pickSpeaker("character-1");
    expect(preview.formValues).not.toHaveBeenCalled();

    preview.turnOnCustomName();

    expect(preview.formValues).toHaveBeenCalledExactlyOnceWith({
      values: { "dialogue-character-name": "Aki" },
    });
    expect(preview.getShownName()).toBe("Aki");
  });

  it("names the speaker picked in the default template's layouts", () => {
    const layouts = Object.values(defaultTemplate.layouts.items).filter(
      (layout) => layout.layoutType === "dialogue-adv",
    );
    expect(layouts.length).toBeGreaterThan(0);

    for (const layout of layouts) {
      const preview = openPreview({ previewData: layout.preview });
      expect(preview.hasCustomName()).toBe(false);
      expect(preview.getShownName()).toBe("Character");

      preview.pickSpeaker("character-1");
      expect(preview.getShownName()).toBe("Aki");
      preview.pickSpeaker("character-2");
      expect(preview.getShownName()).toBe("Мина");
    }
  });

  it.each([
    ["an ADV layout", createLayoutState()],
    [
      "a general layout",
      createLayoutState({
        layoutType: "general",
        elements: SPEAKER_CONDITION_ELEMENTS,
      }),
    ],
    [
      "a choice layout",
      createLayoutState({
        layoutType: "choice",
        elements: SPEAKER_CONDITION_ELEMENTS,
      }),
    ],
    [
      "a layout that shows an ADV layout",
      createLayoutState({
        layoutType: "general",
        elements: {
          items: {
            fragment: {
              id: "fragment",
              type: "fragment-ref",
              fragmentLayoutId: "layout-2",
            },
          },
          tree: [{ id: "fragment" }],
        },
      }),
    ],
  ])(
    "keeps following the speaker after %s is reopened",
    (_name, layoutState) => {
      const layoutsData = {
        items: {
          "layout-2": {
            id: "layout-2",
            type: "layout",
            layoutType: "dialogue-adv",
            isFragment: true,
            elements: {
              items: { name: { id: "name", type: "text-ref-character-name" } },
              tree: [{ id: "name" }],
            },
          },
        },
        tree: [{ id: "layout-2" }],
      };
      const options = { layoutState, layoutsData };
      const first = openPreview({
        ...options,
        previewData: createOlderPreviewData({ name: "Character" }),
      });
      first.pickSpeaker("character-1");

      const second = openPreview({ ...options, previewData: first.save() });
      expect(second.hasCustomName()).toBe(false);
      expect(second.getShownName()).toBe("Aki");
      second.pickSpeaker("character-3");
      expect(second.getShownName()).toBe("美咲");
    },
  );

  it.each([
    ["a name of its own", "Boss"],
    ["the sample name", "Character"],
    ["the speaker's name", "Aki"],
    ["no name", ""],
  ])("keeps a custom name after reopening: %s", (_name, customName) => {
    const first = openPreview();
    first.pickSpeaker("character-1");
    first.typeCustomName(customName);

    const second = openPreview({ previewData: first.save() });
    expect(second.hasCustomName()).toBe(true);
    second.pickSpeaker("character-2");
    expect(second.getShownName()).toBe(customName);
  });

  it("shows the speaker's new name after the character was renamed", () => {
    const first = openPreview();
    first.pickSpeaker("character-1");

    const second = openPreview({
      previewData: first.save(),
      charactersData: createCharactersData({ "character-1": "Akira" }),
    });
    expect(second.hasCustomName()).toBe(false);
    expect(second.getShownName()).toBe("Akira");
  });

  it("keeps the saved name while its character is missing", () => {
    const first = openPreview();
    first.pickSpeaker("character-1");

    const second = openPreview({
      previewData: first.save(),
      charactersData: EMPTY_COLLECTION,
    });
    expect(second.getShownName()).toBe("Aki");
  });

  describe("with data saved before it held whether the name is custom", () => {
    it.each(["Character", "キャラクター", "Персонаж", "角色", "الشخصية"])(
      "follows the speaker when the saved name is the sample name %s",
      (name) => {
        for (const i18n of [EN_I18N, JA_I18N]) {
          const preview = openPreview({
            previewData: createOlderPreviewData({ name }),
            i18n,
          });
          expect(preview.hasCustomName()).toBe(false);
          expect(preview.getShownName()).toBe(name);
          preview.pickSpeaker("character-2");
          expect(preview.getShownName()).toBe("Мина");
        }
      },
    );

    it("names the speaker saved under the sample name", () => {
      const preview = openPreview({
        previewData: createOlderPreviewData({
          characterId: "character-3",
          name: "Character",
        }),
      });
      expect(preview.hasCustomName()).toBe(false);
      expect(preview.getShownName()).toBe("美咲");
    });

    it("follows the speaker when the saved name is the speaker's own", () => {
      const preview = openPreview({
        previewData: createOlderPreviewData({
          characterId: "character-2",
          name: "Мина",
        }),
      });
      expect(preview.hasCustomName()).toBe(false);
      preview.pickSpeaker("character-1");
      expect(preview.getShownName()).toBe("Aki");
    });

    it.each([[undefined], ["character-1"], ["character-gone"]])(
      "keeps any other name as a custom one (speaker %s)",
      (characterId) => {
        const preview = openPreview({
          previewData: createOlderPreviewData({ characterId, name: "Boss" }),
        });
        expect(preview.hasCustomName()).toBe(true);
        preview.pickSpeaker("character-2");
        expect(preview.getShownName()).toBe("Boss");
      },
    );
  });

  it("draws a layout's thumbnail with the name the Preview shows", () => {
    const draw = (previewData) =>
      createSavedLayoutPreviewData({
        layoutState: createLayoutState(),
        repositoryState: {
          layouts: EMPTY_COLLECTION,
          images: EMPTY_COLLECTION,
          variables: EMPTY_COLLECTION,
          characters: CHARACTERS,
        },
        previewData,
      }).dialogue.character.name;

    expect(
      draw(
        createOlderPreviewData({
          characterId: "character-1",
          name: "Character",
        }),
      ),
    ).toBe("Aki");
    expect(
      draw(
        createOlderPreviewData({ characterId: "character-1", name: "Boss" }),
      ),
    ).toBe("Boss");
  });
});
