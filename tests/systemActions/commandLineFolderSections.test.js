import { describe, expect, it } from "vitest";
import * as systemActionsStore from "../../src/components/systemActions/systemActions.store.js";
import * as backgroundStore from "../../src/components/commandLineBackground/commandLineBackground.store.js";
import * as bgmStore from "../../src/components/commandLineBgm/commandLineBgm.store.js";
import * as charactersStore from "../../src/components/commandLineCharacters/commandLineCharacters.store.js";
import * as choicesStore from "../../src/components/commandLineChoices/commandLineChoices.store.js";
import * as conditionalStore from "../../src/components/commandLineConditional/commandLineConditional.store.js";
import * as controlStore from "../../src/components/commandLineControl/commandLineControl.store.js";
import * as dialogueBoxStore from "../../src/components/commandLineDialogueBox/commandLineDialogueBox.store.js";
import * as inputStore from "../../src/components/commandLineInput/commandLineInput.store.js";
import * as screenStore from "../../src/components/commandLineScreen/commandLineScreen.store.js";
import * as sectionTransitionStore from "../../src/components/commandLineSectionTransition/commandLineSectionTransition.store.js";
import * as showConfirmDialogStore from "../../src/components/commandLineShowConfirmDialog/commandLineShowConfirmDialog.store.js";
import * as updateVariableStore from "../../src/components/commandLineUpdateVariable/commandLineUpdateVariable.store.js";
import * as visualStore from "../../src/components/commandLineVisual/commandLineVisual.store.js";
import { EN_I18N } from "../support/i18n.js";

// A project whose resources sit both outside folders and in nested folders.
// Each list puts a folder before an item outside folders, so the order of the
// options cannot simply follow the tree.
const collection = (items, tree) => ({ items, tree });
const folder = (name) => ({ type: "folder", name });

const layouts = collection(
  {
    dialogue: folder("Dialogue"),
    adv: { type: "layout", name: "ADV Box", layoutType: "dialogue-adv" },
    nvl: { type: "layout", name: "NVL Page", layoutType: "dialogue-nvl" },
    menus: folder("Menus"),
    menuChoices: { type: "layout", name: "Menu Choices", layoutType: "choice" },
    prompts: folder("Prompts"),
    quitPrompt: {
      type: "layout",
      name: "Quit Prompt",
      layoutType: "confirmDialog",
    },
    nameEntry: {
      type: "layout",
      name: "Name Entry",
      layoutType: "input",
      elements: collection(
        {
          nameInput: { type: "input", name: "Name", field: "name" },
        },
        [{ id: "nameInput" }],
      ),
    },
    choices: { type: "layout", name: "Choices", layoutType: "choice" },
    profile: {
      type: "layout",
      name: "Profile",
      layoutType: "input",
      elements: collection({}, []),
    },
  },
  [
    { id: "dialogue", children: [{ id: "adv" }, { id: "nvl" }] },
    {
      id: "menus",
      children: [
        {
          id: "prompts",
          children: [{ id: "quitPrompt" }, { id: "nameEntry" }],
        },
        { id: "menuChoices" },
      ],
    },
    { id: "choices" },
    { id: "profile" },
  ],
);

const controls = collection(
  {
    gameplay: folder("Gameplay"),
    skipKeys: { type: "control", name: "Skip Keys" },
    mainControls: { type: "control", name: "Main Controls" },
  },
  [{ id: "gameplay", children: [{ id: "skipKeys" }] }, { id: "mainControls" }],
);

const transforms = collection(
  {
    positions: folder("Positions"),
    left: { type: "transform", name: "Left" },
    right: { type: "transform", name: "Right" },
    center: { type: "transform", name: "Center" },
  },
  [
    { id: "positions", children: [{ id: "left" }, { id: "right" }] },
    { id: "center" },
  ],
);

const animations = collection(
  {
    fades: folder("Fades"),
    fadeIn: {
      type: "animation",
      name: "Fade In",
      animation: { type: "transition" },
    },
    pulse: { type: "animation", name: "Pulse", animation: { type: "update" } },
    wipe: {
      type: "animation",
      name: "Wipe",
      animation: { type: "transition" },
    },
    shake: { type: "animation", name: "Shake", animation: { type: "update" } },
  },
  [
    { id: "fades", children: [{ id: "fadeIn" }, { id: "pulse" }] },
    { id: "wipe" },
    { id: "shake" },
  ],
);

const colors = collection(
  {
    night: folder("Night"),
    navy: { type: "color", name: "Navy" },
    white: { type: "color", name: "White" },
  },
  [{ id: "night", children: [{ id: "navy" }] }, { id: "white" }],
);

const scenes = collection(
  {
    chapterOne: folder("Chapter 1"),
    forest: {
      type: "scene",
      name: "Forest",
      sections: collection({ start: { name: "Start" } }, [{ id: "start" }]),
    },
    prologue: {
      type: "scene",
      name: "Prologue",
      sections: collection({ opening: { name: "Opening" } }, [
        { id: "opening" },
      ]),
    },
  },
  [{ id: "chapterOne", children: [{ id: "forest" }] }, { id: "prologue" }],
);

const variables = collection(
  {
    player: folder("Player"),
    playerName: { type: "variable", name: "Name", variableType: "string" },
    stats: folder("Stats"),
    score: { type: "variable", name: "Score", variableType: "number" },
    title: { type: "variable", name: "Title", variableType: "string" },
  },
  [
    {
      id: "player",
      children: [
        { id: "playerName" },
        { id: "stats", children: [{ id: "score" }] },
      ],
    },
    { id: "title" },
  ],
);

const audioEffects = collection(
  {
    fadesFolder: folder("Fades"),
    crossfade: {
      type: "audioEffect",
      name: "Crossfade",
      audioEffect: { type: "transition" },
    },
    duck: {
      type: "audioEffect",
      name: "Duck",
      audioEffect: { type: "update" },
    },
  },
  [{ id: "fadesFolder", children: [{ id: "crossfade" }] }, { id: "duck" }],
);

const TRANSFORM_OPTIONS = [
  { value: "center", label: "Center" },
  { type: "section", label: "Positions" },
  { value: "left", label: "Left" },
  { value: "right", label: "Right" },
];

const ANIMATION_OPTIONS = [
  { value: "wipe", label: "Wipe", suffixText: "Transition" },
  { value: "shake", label: "Shake", suffixText: "Update" },
  { type: "section", label: "Fades" },
  { value: "fadeIn", label: "Fade In", suffixText: "Transition" },
  { value: "pulse", label: "Pulse", suffixText: "Update" },
];

const TRANSITION_ANIMATION_OPTIONS = [
  { value: "wipe", label: "Wipe" },
  { type: "section", label: "Fades" },
  { value: "fadeIn", label: "Fade In" },
];

const SCENE_OPTIONS = [
  { value: "prologue", label: "Prologue" },
  { type: "section", label: "Chapter 1" },
  { value: "forest", label: "Forest" },
];

const findField = (fields, name) => {
  for (const field of fields) {
    if (field.name === name) {
      return field;
    }
    const nestedField = findField(field.fields ?? [], name);
    if (nestedField) {
      return nestedField;
    }
  }
  return undefined;
};

// The layout and control lists the actions panel hands its command lines.
const selectPanelProps = () => {
  const state = systemActionsStore.createInitialState();
  systemActionsStore.setRepositoryState(
    { state },
    { repositoryState: { layouts, controls, transforms, animations } },
  );
  return systemActionsStore.selectViewData({
    state,
    props: {},
    i18n: EN_I18N,
  });
};

describe("command line resource selects", () => {
  it("passes each layout and control with its folder to the command lines", () => {
    const panel = selectPanelProps();

    expect(
      panel.choiceLayouts.map((layout) => [layout.id, layout.folderLabel]),
    ).toEqual([
      ["choices", undefined],
      ["menuChoices", "Menus"],
    ]);
    expect(
      panel.inputLayouts.map((layout) => [layout.id, layout.folderLabel]),
    ).toEqual([
      ["profile", undefined],
      ["nameEntry", "Menus > Prompts"],
    ]);
    expect(
      panel.controlLayouts.map((control) => [control.id, control.folderLabel]),
    ).toEqual([
      ["mainControls", undefined],
      ["skipKeys", "Gameplay"],
    ]);
  });

  it("splits the Choices layouts and scenes into folder sections", () => {
    const panel = selectPanelProps();
    const state = choicesStore.createInitialState();
    choicesStore.setScenes({ state }, { scenes });
    choicesStore.setAnimations({ state }, { animations });

    const viewData = choicesStore.selectViewData({
      state,
      props: { layouts: panel.choiceLayouts },
      i18n: EN_I18N,
    });

    expect(viewData.context.resourceOptions).toEqual([
      { value: "choices", label: "Choices" },
      { type: "section", label: "Menus" },
      { value: "menuChoices", label: "Menu Choices" },
    ]);
    expect(viewData.editFormContext.scenes).toEqual(SCENE_OPTIONS);
    expect(viewData.editFormContext.transitionAnimationOptions).toEqual(
      TRANSITION_ANIMATION_OPTIONS,
    );
  });

  it("splits the Input layouts and field variables into folder sections", () => {
    const panel = selectPanelProps();
    const state = inputStore.createInitialState();
    inputStore.setRepositoryData({ state }, { variables });
    inputStore.hydrateForm(
      { state },
      {
        layouts: panel.inputLayouts,
        layoutsData: layouts,
        form: { resourceId: "nameEntry" },
      },
    );

    const viewData = inputStore.selectViewData({
      state,
      props: { layouts: panel.inputLayouts },
      i18n: EN_I18N,
    });

    expect(viewData.context.layoutOptions).toEqual([
      { value: "profile", label: "Profile" },
      { type: "section", label: "Menus > Prompts" },
      { value: "nameEntry", label: "Name Entry" },
    ]);
    expect(viewData.fieldVariableOptions).toEqual([
      { value: "title", label: "Title", suffixText: "string" },
      { type: "section", label: "Player" },
      { value: "playerName", label: "Name", suffixText: "string" },
    ]);
  });

  it("splits the Control controls into folder sections", () => {
    const panel = selectPanelProps();

    const viewData = controlStore.selectViewData({
      state: controlStore.createInitialState(),
      props: { controls: panel.controlLayouts },
      i18n: EN_I18N,
    });

    expect(findField(viewData.form.fields, "resourceId").options).toEqual([
      { value: "mainControls", label: "Main Controls" },
      { type: "section", label: "Gameplay" },
      { value: "skipKeys", label: "Skip Keys" },
    ]);
  });

  it("picks the first confirm dialog layout, not its folder, by default", () => {
    const panel = selectPanelProps();

    const viewData = showConfirmDialogStore.selectViewData({
      state: showConfirmDialogStore.createInitialState(),
      props: { layouts: panel.confirmDialogLayouts },
      i18n: EN_I18N,
    });

    expect(viewData.context.layoutOptions).toEqual([
      { type: "section", label: "Menus > Prompts" },
      { value: "quitPrompt", label: "Quit Prompt" },
    ]);
    expect(viewData.defaultValues.resourceId).toBe("quitPrompt");
  });

  it("splits the Dialogue Box layouts, transforms and animations into folder sections", () => {
    const panel = selectPanelProps();
    const state = dialogueBoxStore.createInitialState();
    dialogueBoxStore.setCharacterSpriteEnabled({ state }, { enabled: true });
    dialogueBoxStore.setSpriteAnimationMode({ state }, { mode: "update" });

    const viewData = dialogueBoxStore.selectViewData({
      state,
      props: {
        layouts: panel.dialogueLayouts,
        characters: [],
        transforms: panel.transforms,
        animations: panel.animations,
      },
      i18n: EN_I18N,
    });

    expect(findField(viewData.form.fields, "resourceId").options).toEqual([
      { type: "section", label: "Dialogue" },
      { value: "adv", label: "ADV Box", suffixText: "ADV" },
      { value: "nvl", label: "NVL Page", suffixText: "NVL" },
    ]);
    // With every layout in a folder, the first layout is still the default.
    expect(viewData.defaultValues.resourceId).toBe("adv");
    expect(
      findField(viewData.form.fields, "spriteTransformId").options,
    ).toEqual(TRANSFORM_OPTIONS);
    expect(
      findField(viewData.form.fields, "spriteAnimationId").options,
    ).toEqual(ANIMATION_OPTIONS);
  });

  it("splits the Background transforms, animations and colors into folder sections", () => {
    const state = backgroundStore.createInitialState();
    backgroundStore.setRepositoryState(
      { state },
      { transforms, animations, colors },
    );
    backgroundStore.showBackgroundColorOption({ state });

    const fields = backgroundStore.selectViewData({ state, i18n: EN_I18N })
      .dialogueForm.form.fields;

    expect(findField(fields, "transformId").options).toEqual(TRANSFORM_OPTIONS);
    expect(findField(fields, "animationId").options).toEqual(ANIMATION_OPTIONS);
    expect(findField(fields, "colorId").options).toEqual([
      { value: "white", label: "White" },
      { type: "section", label: "Night" },
      { value: "navy", label: "Navy" },
    ]);
  });

  it("splits the Characters transforms and animations into folder sections", () => {
    const state = charactersStore.createInitialState();
    charactersStore.setTransforms({ state }, { transforms });
    charactersStore.setAnimations({ state }, { animations });

    const viewData = charactersStore.selectViewData({
      state,
      props: {},
      i18n: EN_I18N,
    });

    expect(viewData.defaultValues.transformOptions).toEqual(TRANSFORM_OPTIONS);
    expect(viewData.defaultValues.animationOptions).toEqual(ANIMATION_OPTIONS);
    // The transform menu of the add button lists them the same way.
    expect(
      charactersStore.selectAddCharacterTransformDropdownItems({ state }),
    ).toEqual([
      { type: "item", label: "Center", value: "center", transformId: "center" },
      { type: "section", label: "Positions" },
      { type: "item", label: "Left", value: "left", transformId: "left" },
      { type: "item", label: "Right", value: "right", transformId: "right" },
    ]);
  });

  it("splits the Visual transforms and animations into folder sections", () => {
    const state = visualStore.createInitialState();
    visualStore.setImages(
      { state },
      {
        images: collection(
          { forest: { type: "image", name: "Forest", fileId: "forest.png" } },
          [{ id: "forest" }],
        ),
      },
    );
    visualStore.setTransforms({ state }, { transforms });
    visualStore.setAnimations({ state }, { animations });
    visualStore.setExistingVisuals(
      { state },
      {
        visuals: [
          { id: "visual-1", resourceId: "forest", resourceType: "image" },
        ],
      },
    );

    const viewData = visualStore.selectViewData({ state, i18n: EN_I18N });

    expect(viewData.transformOptions).toEqual(TRANSFORM_OPTIONS);
    expect(viewData.animationOptions).toEqual(ANIMATION_OPTIONS);
    // A visual without a transform is not labelled with a folder's name.
    expect(viewData.visualListItems[0].details).toContainEqual({
      label: "Transform",
      value: "Screen Center",
    });
  });

  it("splits the Section Transition scenes and animations into folder sections", () => {
    const state = sectionTransitionStore.createInitialState();
    sectionTransitionStore.setScenes({ state }, { scenes });
    sectionTransitionStore.setAnimations({ state }, { animations });

    const viewData = sectionTransitionStore.selectViewData({
      state,
      props: {},
      i18n: EN_I18N,
    });

    expect(viewData.context.sceneOptions).toEqual(SCENE_OPTIONS);
    expect(viewData.context.transitionAnimationOptions).toEqual(
      TRANSITION_ANIMATION_OPTIONS,
    );
  });

  it("splits the Screen transition animations into folder sections", () => {
    const state = screenStore.createInitialState();
    screenStore.setAnimations({ state }, { animations });

    const viewData = screenStore.selectViewData({
      state,
      props: {},
      i18n: EN_I18N,
    });

    expect(viewData.context.transitionAnimationOptions).toEqual([
      { value: "wipe", label: "Wipe", suffixText: "Transition" },
      { type: "section", label: "Fades" },
      { value: "fadeIn", label: "Fade In", suffixText: "Transition" },
    ]);
  });

  it("splits the Conditional and Update Variable variables into folder sections", () => {
    const conditionalState = conditionalStore.createInitialState();
    conditionalStore.setVariablesData(
      { state: conditionalState },
      { variables },
    );
    const updateVariableState = updateVariableStore.createInitialState();
    updateVariableStore.setVariablesData(
      { state: updateVariableState },
      { variables },
    );

    const variableOptions = [
      { value: "title", label: "Title", suffixText: "string" },
      { type: "section", label: "Player" },
      { value: "playerName", label: "Name", suffixText: "string" },
      { type: "section", label: "Player > Stats" },
      { value: "score", label: "Score", suffixText: "number" },
    ];
    expect(
      conditionalStore.selectViewData({
        state: conditionalState,
        props: {},
        i18n: EN_I18N,
      }).variableOptions,
    ).toEqual(variableOptions);
    expect(
      updateVariableStore.selectViewData({
        state: updateVariableState,
        i18n: EN_I18N,
      }).variableOptions,
    ).toEqual(variableOptions);
  });

  it("splits the BGM audio effects into folder sections", () => {
    const state = bgmStore.createInitialState();
    bgmStore.setRepositoryState({ state }, { audioEffects });

    const fields = bgmStore.selectViewData({ state, i18n: EN_I18N }).channelForm
      .fields;

    expect(findField(fields, "audioEffectId").options).toEqual([
      { value: "duck", label: "Duck", suffixText: "Update" },
      { type: "section", label: "Fades" },
      { value: "crossfade", label: "Crossfade", suffixText: "Transition" },
    ]);
  });
});
