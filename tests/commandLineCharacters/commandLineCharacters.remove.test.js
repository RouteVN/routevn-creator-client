import { readFileSync } from "node:fs";
import yaml from "js-yaml";
import { describe, expect, it, vi } from "vitest";
import * as handlerExports from "../../src/components/commandLineCharacters/commandLineCharacters.handlers.js";
import * as storeExports from "../../src/components/commandLineCharacters/commandLineCharacters.store.js";
import { AR_I18N, EN_I18N, FR_I18N } from "../support/i18n.js";
import { renderViewTree, viewElements } from "../support/renderView.js";

const VIEW_PATH =
  "src/components/commandLineCharacters/commandLineCharacters.view.yaml";
const VIEW_REFS = yaml.load(readFileSync(VIEW_PATH, "utf8")).refs;

const createCharacter = (id, name) => ({
  id,
  type: "character",
  name,
  sprites: {
    items: {
      [`${id}-sprite`]: {
        id: `${id}-sprite`,
        type: "image",
        name: "Standing",
        fileId: `${id}-file`,
      },
    },
    tree: [{ id: `${id}-sprite` }],
  },
});

const PROJECT_STATE = {
  characters: {
    items: {
      one: createCharacter("one", "Character One"),
      two: createCharacter("two", "Character Two"),
      three: createCharacter("three", "Character Three"),
    },
    tree: [{ id: "one" }, { id: "two" }, { id: "three" }],
  },
  transforms: { items: {}, tree: [] },
  animations: { items: {}, tree: [] },
};

const createLineCharacter = (id) => ({
  id,
  transformId: "center",
  sprites: [{ id: "base", resourceId: `${id}-sprite` }],
});

// Opens the editor on a line and gives its rendered elements, with the
// handlers the view binds to them.
const openEditor = async ({ uiConfig, i18n = EN_I18N, ...props }) => {
  const state = storeExports.createInitialState();
  const store = Object.fromEntries(
    Object.entries(storeExports).map(([name, action]) => [
      name,
      (payload) => action({ state, i18n }, payload),
    ]),
  );
  const events = [];
  const deps = {
    store,
    props,
    uiConfig,
    i18n,
    render: vi.fn(),
    dispatchEvent: (event) => events.push(event),
    projectService: {
      ensureRepository: async () => {},
      getState: () => PROJECT_STATE,
    },
  };
  const handlers = Object.fromEntries(
    Object.entries(handlerExports).map(([name, handler]) => [
      name,
      (payload) => handler(deps, payload),
    ]),
  );

  handlers.handleBeforeMount();
  await handlers.handleAfterMount();

  const elements = () =>
    viewElements(
      renderViewTree(VIEW_PATH, store.selectViewData(), {
        refs: VIEW_REFS,
        handlers,
      }),
    );
  const removeButtons = () =>
    elements().filter((element) =>
      /^removeCharacter\d+$/.test(element.data?.attrs?.id),
    );

  return {
    events,
    elements,
    removeButtons,
    removeLabels: () =>
      removeButtons().map((button) => button.data.attrs["aria-label"]),
    click: (element, detail = 1) => {
      const { id, ...attrs } = element.data.attrs;
      const dataset = {};
      for (const [name, value] of Object.entries(attrs)) {
        if (name.startsWith("data-")) {
          dataset[name.slice("data-".length)] = String(value);
        }
      }
      element.data.on.click({ currentTarget: { id, dataset }, detail });
    },
  };
};

describe("commandLineCharacters remove button", () => {
  it("shows one for every character, named after it, without sprite groups", async () => {
    const editor = await openEditor({
      character: { items: ["one", "two", "three"].map(createLineCharacter) },
    });

    // The list shows the front character first.
    expect(editor.removeLabels()).toEqual([
      "Remove: Character Three",
      "Remove: Character Two",
      "Remove: Character One",
    ]);
    for (const button of editor.removeButtons()) {
      expect(button.data.attrs).toMatchObject({ pre: "x", v: "gh" });
      expect(button.data.attrs.title).toBe(button.data.attrs["aria-label"]);
    }
  });

  it("removes one character on a double tap, though the next one's button takes its place", async () => {
    const editor = await openEditor({
      character: { items: ["one", "two", "three"].map(createLineCharacter) },
    });

    editor.click(editor.removeButtons()[0], 1);
    editor.click(editor.removeButtons()[0], 2);
    expect(editor.removeLabels()).toEqual([
      "Remove: Character Two",
      "Remove: Character One",
    ]);

    editor.click(editor.removeButtons()[0], 1);
    expect(editor.removeLabels()).toEqual(["Remove: Character One"]);
  });

  it("removes the character it is next to, in the preview and on Submit", async () => {
    const editor = await openEditor({
      character: { items: ["one", "two", "three"].map(createLineCharacter) },
    });

    editor.click(editor.removeButtons()[0]);

    expect(editor.removeLabels()).toEqual([
      "Remove: Character Two",
      "Remove: Character One",
    ]);
    const preview = editor.events.at(-1);
    expect(preview.type).toBe("temporary-presentation-state-change");
    expect(
      preview.detail.presentationState.character.items.map(({ id }) => id),
    ).toEqual(["one", "two"]);

    const submitButton = editor
      .elements()
      .find((element) => element.data?.attrs?.id === "submitButton");
    editor.click(submitButton);
    const submit = editor.events.at(-1);
    expect(submit.type).toBe("submit");
    expect(submit.detail.character.items.map(({ id }) => id)).toEqual([
      "one",
      "two",
    ]);
  });

  it("removes a character that carries over from an earlier line", async () => {
    const editor = await openEditor({
      presentationState: { character: { items: [createLineCharacter("one")] } },
    });
    expect(editor.removeLabels()).toEqual(["Remove: Character One"]);

    editor.click(editor.removeButtons()[0]);
    expect(editor.removeButtons()).toEqual([]);

    editor.click(
      editor
        .elements()
        .find((element) => element.data?.attrs?.id === "submitButton"),
    );
    // An empty list, not a missing one, takes the character off this line.
    expect(editor.events.at(-1).detail).toEqual({ character: { items: [] } });
  });

  // A tap on the card opens the sprite picker, and a hold opens its menu.
  it("sits beside the character's card, not in it", async () => {
    const editor = await openEditor({
      character: { items: ["one", "two"].map(createLineCharacter) },
    });
    const card = editor
      .elements()
      .find((element) => element.data?.attrs?.id === "characterSpriteBox0");

    expect(
      viewElements(card).some((element) =>
        element.data?.attrs?.id?.startsWith("removeCharacter"),
      ),
    ).toBe(false);
    expect(card.data.on.contextmenu).toBeTypeOf("function");
  });

  it("is larger on touch layouts", async () => {
    const character = { items: [createLineCharacter("one")] };
    const desktop = await openEditor({ character });
    const touch = await openEditor({
      character,
      uiConfig: { id: "touch", inputMode: "touch" },
    });

    expect(desktop.removeButtons()[0].data.attrs.s).toBe("md");
    expect(touch.removeButtons()[0].data.attrs.s).toBe("lg");
  });

  it("is named in the app language", async () => {
    const character = { items: [createLineCharacter("one")] };

    expect(
      (await openEditor({ character, i18n: FR_I18N })).removeLabels(),
    ).toEqual(["Retirer\u00a0: Character One"]);
    expect(
      (await openEditor({ character, i18n: AR_I18N })).removeLabels(),
    ).toEqual(["إزالة: Character One"]);
  });
});
