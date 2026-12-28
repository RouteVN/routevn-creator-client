import { describe, expect, it } from "vitest";
import createRouteEngine, { resolveLayoutReferences } from "route-engine-js";
import {
  buildFilteredStateForExport,
  collectUsedResourcesForExport,
  constructProjectData,
  getSectionPresentation,
  projectRepositoryStateToDomainState,
} from "../../src/internal/project/projection.js";

const createTreeCollection = (items = {}, tree = []) => ({
  items,
  tree,
});

const createExportRepositoryState = (overrides = {}) => ({
  project: {
    resolution: {
      width: 1920,
      height: 1080,
    },
  },
  story: {
    initialSceneId: "scene-1",
  },
  files: createTreeCollection(),
  images: createTreeCollection(),
  spritesheets: createTreeCollection(),
  videos: createTreeCollection(),
  sounds: createTreeCollection(),
  voices: createTreeCollection(),
  particles: createTreeCollection(),
  animations: createTreeCollection(),
  audioEffects: createTreeCollection(),
  characters: createTreeCollection(),
  fonts: createTreeCollection(),
  colors: createTreeCollection(),
  textStyles: createTreeCollection(),
  layouts: createTreeCollection(),
  controls: createTreeCollection(),
  transforms: createTreeCollection(),
  variables: createTreeCollection(),
  scenes: createTreeCollection(),
  ...overrides,
});

// Route Engine renders a layout's child elements with occurrence ids,
// `@layout/<slot id>--<element id>`, where the slot is the engine container
// that shows the layout, such as `dialogue-container`.
const findRenderElementById = (nodes, elementId) => {
  if (!Array.isArray(nodes)) {
    return undefined;
  }

  for (const node of nodes) {
    if (node?.id === elementId) {
      return node;
    }

    const child = findRenderElementById(node?.children, elementId);
    if (child) {
      return child;
    }
  }

  return undefined;
};

const selectRouteEngineRenderState = (projectData) => {
  const engine = createRouteEngine({
    handlePendingEffects() {},
  });

  engine.init({
    initialState: {
      global: {},
      projectData,
    },
  });

  return engine.selectRenderState();
};

describe("projectRepositoryStateToDomainState", () => {
  it("keeps dialogue cleared when its editable content is preserved", () => {
    const state = projectRepositoryStateToDomainState({
      repositoryState: {
        scenes: createTreeCollection(
          {
            "scene-1": {
              id: "scene-1",
              type: "scene",
              sections: createTreeCollection(
                {
                  "section-1": {
                    id: "section-1",
                    lines: createTreeCollection(
                      {
                        "line-1": {
                          id: "line-1",
                          actions: {
                            dialogue: {
                              clear: true,
                              content: [{ text: "Keep writing" }],
                            },
                          },
                        },
                      },
                      [{ id: "line-1" }],
                    ),
                  },
                },
                [{ id: "section-1" }],
              ),
            },
          },
          [{ id: "scene-1" }],
        ),
      },
      projectId: "project-1",
    });

    expect(state.lines["line-1"].actions.dialogue).toEqual({
      clear: true,
      content: [{ text: "Keep writing" }],
    });
  });
});

describe("constructProjectData", () => {
  it("counts conditional branch targets when determining section presentation", () => {
    const presentation = getSectionPresentation({
      section: {
        id: "section-1",
        lines: createTreeCollection(
          {
            "line-1": {
              id: "line-1",
              actions: {
                conditional: {
                  branches: [
                    {
                      when: "variables.trust >= 70",
                      actions: {
                        sectionTransition: {
                          sceneId: "scene-1",
                          sectionId: "section-2",
                        },
                      },
                    },
                    {
                      actions: {
                        resetStoryAtSection: {
                          sectionId: "section-3",
                        },
                      },
                    },
                  ],
                },
              },
            },
          },
          [{ id: "line-1" }],
        ),
      },
      initialSectionId: "section-1",
      layouts: createTreeCollection(),
      controls: createTreeCollection(),
      menuSceneId: "menu-scene",
    });

    expect(presentation.outgoingCount).toBe(2);
    expect(presentation.isDeadEnd).toBe(false);
  });

  it("counts layout scroll interaction targets when determining section presentation", () => {
    const presentation = getSectionPresentation({
      section: {
        id: "section-1",
        lines: createTreeCollection(
          {
            "line-1": {
              id: "line-1",
              actions: {
                background: {
                  resourceId: "layout-scroll",
                  resourceType: "layout",
                },
              },
            },
          },
          [{ id: "line-1" }],
        ),
      },
      initialSectionId: "section-1",
      layouts: createTreeCollection(
        {
          "layout-scroll": {
            id: "layout-scroll",
            type: "layout",
            elements: {
              items: {
                button: {
                  id: "button",
                  type: "button",
                  scrollDown: {
                    payload: {
                      actions: {
                        sectionTransition: {
                          sectionId: "section-2",
                        },
                      },
                    },
                  },
                },
              },
              tree: [{ id: "button" }],
            },
          },
        },
        [{ id: "layout-scroll" }],
      ),
      controls: createTreeCollection(),
      menuSceneId: "menu-scene",
    });

    expect(presentation.outgoingCount).toBe(1);
    expect(presentation.isDeadEnd).toBe(false);
  });

  it("counts form layout interaction targets when determining section presentation", () => {
    const presentation = getSectionPresentation({
      section: {
        id: "section-1",
        lines: createTreeCollection(
          {
            "line-1": {
              id: "line-1",
              actions: {
                form: {
                  id: "form-profile",
                  resourceId: "layout-input",
                  fields: {
                    name: {
                      variableId: "playerName",
                    },
                  },
                  submitActions: {
                    sectionTransition: {
                      sectionId: "section-2",
                    },
                  },
                },
              },
            },
          },
          [{ id: "line-1" }],
        ),
      },
      initialSectionId: "section-1",
      layouts: createTreeCollection(
        {
          "layout-input": {
            id: "layout-input",
            type: "layout",
            layoutType: "input",
            elements: {
              items: {
                submitButton: {
                  id: "submitButton",
                  type: "container",
                  formRole: "submit",
                },
              },
              tree: [{ id: "submitButton" }],
            },
          },
        },
        [{ id: "layout-input" }],
      ),
      controls: createTreeCollection(),
      menuSceneId: "menu-scene",
    });

    expect(presentation.outgoingCount).toBe(1);
    expect(presentation.isDeadEnd).toBe(false);
  });

  it("projects input layouts so route-engine can bind form fields", () => {
    const projectData = constructProjectData(
      createExportRepositoryState({
        story: {
          initialSceneId: "scene-1",
        },
        variables: createTreeCollection(
          {
            playerName: {
              id: "playerName",
              type: "variable",
              variableType: "string",
              scope: "context",
              default: "",
            },
          },
          [{ id: "playerName" }],
        ),
        layouts: createTreeCollection(
          {
            "profile-form": {
              id: "profile-form",
              type: "layout",
              name: "Profile Form",
              layoutType: "input",
              elements: createTreeCollection(
                {
                  "name-input": {
                    id: "name-input",
                    type: "input",
                    name: "Name Input",
                    field: "name",
                    x: 510,
                    y: 230,
                    width: 330,
                    height: 52,
                    textStyleId: "inputText",
                  },
                  "submit-button": {
                    id: "submit-button",
                    type: "container",
                    name: "Submit Button",
                    direction: "absolute",
                    gapX: 0,
                    gapY: 0,
                    formRole: "submit",
                    x: 510,
                    y: 300,
                    width: 160,
                    height: 52,
                  },
                },
                [{ id: "name-input" }, { id: "submit-button" }],
              ),
            },
          },
          [{ id: "profile-form" }],
        ),
        textStyles: createTreeCollection(
          {
            inputText: {
              id: "inputText",
              type: "textStyle",
              name: "Input Text",
              fontId: "font-1",
              colorId: "color-1",
            },
          },
          [{ id: "inputText" }],
        ),
        fonts: createTreeCollection(
          {
            "font-1": {
              id: "font-1",
              type: "font",
              fileId: "font-file-1",
            },
          },
          [{ id: "font-1" }],
        ),
        colors: createTreeCollection(
          {
            "color-1": {
              id: "color-1",
              type: "color",
              hex: "#ffffff",
            },
          },
          [{ id: "color-1" }],
        ),
        scenes: createTreeCollection(
          {
            "scene-1": {
              id: "scene-1",
              type: "scene",
              name: "Scene 1",
              sections: createTreeCollection(
                {
                  "section-1": {
                    id: "section-1",
                    name: "Section 1",
                    lines: createTreeCollection(
                      {
                        "line-1": {
                          id: "line-1",
                          actions: {
                            form: {
                              id: "form-profile",
                              resourceId: "profile-form",
                              fields: {
                                name: {
                                  variableId: "playerName",
                                  required: true,
                                  trim: true,
                                  placeholder: "Name",
                                },
                              },
                              submitActions: {
                                nextLine: {},
                              },
                            },
                          },
                        },
                      },
                      [{ id: "line-1" }],
                    ),
                  },
                },
                [{ id: "section-1" }],
              ),
            },
          },
          [{ id: "scene-1" }],
        ),
      }),
    );

    expect(
      projectData.resources.layouts["profile-form"].elements[0],
    ).toMatchObject({
      type: "input",
      field: "name",
      textStyleId: "inputText",
    });

    const submitButton = projectData.resources.layouts[
      "profile-form"
    ].elements.find((element) => element.id === "submit-button");
    expect(submitButton).toMatchObject({
      type: "container",
      formRole: "submit",
    });

    const renderState = selectRouteEngineRenderState(projectData);
    const input = findRenderElementById(
      renderState.elements,
      "@layout/form-container--name-input",
    );
    const renderedSubmitButton = findRenderElementById(
      renderState.elements,
      "@layout/form-container--submit-button",
    );

    expect(input).toMatchObject({
      type: "input",
      field: "name",
      placeholder: "Name",
      change: {
        payload: {
          _interactionSource: "form",
          actions: {
            updateFormField: {
              field: "name",
              value: "_event.value",
            },
          },
        },
      },
      submit: {
        payload: {
          _interactionSource: "form",
          actions: {
            submitForm: {
              formKey: "section-1:line-1:form-profile",
              actions: {
                nextLine: {},
              },
            },
          },
        },
      },
    });
    expect(renderedSubmitButton.click.payload).toMatchObject({
      _interactionSource: "form",
      actions: {
        submitForm: {
          formKey: "section-1:line-1:form-profile",
          actions: {
            nextLine: {},
          },
        },
      },
    });
    expect(renderedSubmitButton.click.payload).not.toHaveProperty("_formKey");
    expect(
      renderedSubmitButton.click.payload.actions.submitForm,
    ).not.toHaveProperty("formId");
  });

  it("aligns dialogue mode to nvl when the selected ui layout is dialogue-nvl", () => {
    const projectData = constructProjectData({
      project: {
        resolution: {
          width: 1920,
          height: 1080,
        },
      },
      story: {
        initialSceneId: "scene-1",
      },
      layouts: {
        items: {
          "layout-nvl": {
            id: "layout-nvl",
            type: "layout",
            name: "NVL Layout",
            layoutType: "dialogue-nvl",
            elements: {
              items: {},
              tree: [],
            },
          },
        },
        tree: [{ id: "layout-nvl" }],
      },
      controls: {
        items: {},
        tree: [],
      },
      scenes: {
        items: {
          "scene-1": {
            id: "scene-1",
            type: "scene",
            name: "Scene 1",
            sections: {
              items: {
                "section-1": {
                  id: "section-1",
                  name: "Section 1",
                  lines: {
                    items: {
                      "line-1": {
                        id: "line-1",
                        actions: {
                          dialogue: {
                            mode: "adv",
                            ui: {
                              resourceId: "layout-nvl",
                            },
                          },
                        },
                      },
                    },
                    tree: [{ id: "line-1" }],
                  },
                },
              },
              tree: [{ id: "section-1" }],
            },
          },
        },
        tree: [{ id: "scene-1" }],
      },
    });

    expect(
      projectData.story.scenes["scene-1"].sections["section-1"].lines[0].actions
        .dialogue.mode,
    ).toBe("nvl");
  });

  describe("lines with a dialogue but no text", () => {
    const lineIds = ["said", "boxed", "spoken", "cleared"];
    const createState = (layoutType, mode) =>
      createExportRepositoryState({
        layouts: createTreeCollection(
          {
            box: {
              id: "box",
              type: "layout",
              name: "Box",
              layoutType,
              elements: createTreeCollection(),
            },
          },
          [{ id: "box" }],
        ),
        scenes: createTreeCollection(
          {
            "scene-1": {
              id: "scene-1",
              type: "scene",
              name: "Scene 1",
              sections: createTreeCollection(
                {
                  "section-1": {
                    id: "section-1",
                    name: "Section 1",
                    lines: createTreeCollection(
                      Object.fromEntries(
                        [
                          {
                            mode,
                            ui: { resourceId: "box" },
                            content: [{ text: "Hello" }],
                          },
                          { mode, ui: { resourceId: "box" } },
                          { characterId: "alice" },
                          { clear: true },
                        ].map((dialogue, index) => [
                          lineIds[index],
                          { id: lineIds[index], actions: { dialogue } },
                        ]),
                      ),
                      lineIds.map((id) => ({ id })),
                    ),
                  },
                },
                [{ id: "section-1" }],
              ),
            },
          },
          [{ id: "scene-1" }],
        ),
      });
    const selectDialogueOnLine = (projectData, lineId) => {
      const engine = createRouteEngine({ handlePendingEffects() {} });
      engine.init({ initialState: { global: {}, projectData } });
      engine.handleActions({ jumpToLine: { sectionId: "section-1", lineId } });
      return engine.selectPresentationState().dialogue;
    };

    it("show an empty text, not the text of the line before", () => {
      const state = createState("dialogue-adv", "adv");
      const saved = structuredClone(state);
      const projectData = constructProjectData(state);

      expect(selectDialogueOnLine(projectData, "said").content).toEqual([
        { text: "Hello" },
      ]);
      expect(selectDialogueOnLine(projectData, "boxed").content).toEqual([
        { text: "" },
      ]);
      expect(selectDialogueOnLine(projectData, "spoken").content).toEqual([
        { text: "" },
      ]);
      expect(selectDialogueOnLine(projectData, "cleared")).toBeUndefined();
      expect(state).toEqual(saved);
    });

    it("add no row to an NVL page", () => {
      const projectData = constructProjectData(
        createState("dialogue-nvl", "nvl"),
      );

      for (const lineId of ["said", "boxed", "spoken"]) {
        expect(selectDialogueOnLine(projectData, lineId).lines).toHaveLength(1);
      }
    });
  });

  it("maps dialogue reference segments to jempl variable text for route-engine data", () => {
    const repositoryState = createExportRepositoryState({
      variables: createTreeCollection(
        {
          playerName: {
            id: "playerName",
            type: "variable",
            variableType: "string",
            scope: "context",
            default: "Alice",
          },
          "score-total": {
            id: "score-total",
            type: "variable",
            variableType: "number",
            scope: "context",
            default: 7,
          },
        },
        [{ id: "playerName" }, { id: "score-total" }],
      ),
      layouts: createTreeCollection(
        {
          "dialogue-layout": {
            id: "dialogue-layout",
            type: "layout",
            name: "Dialogue Layout",
            layoutType: "dialogue-adv",
            elements: createTreeCollection(
              {
                "dialogue-text": {
                  id: "dialogue-text",
                  type: "text-revealing-ref-dialogue-content",
                  name: "Dialogue Text",
                  width: 800,
                  height: 160,
                },
              },
              [{ id: "dialogue-text" }],
            ),
          },
        },
        [{ id: "dialogue-layout" }],
      ),
      scenes: createTreeCollection(
        {
          "scene-1": {
            id: "scene-1",
            type: "scene",
            name: "Scene 1",
            sections: createTreeCollection(
              {
                "section-1": {
                  id: "section-1",
                  name: "Section 1",
                  lines: createTreeCollection(
                    {
                      "line-1": {
                        id: "line-1",
                        actions: {
                          dialogue: {
                            ui: {
                              resourceId: "dialogue-layout",
                            },
                            content: [
                              { text: "Hello " },
                              {
                                reference: {
                                  resourceId: "playerName",
                                },
                              },
                              { text: ". Score: " },
                              {
                                reference: {
                                  resourceId: "score-total",
                                },
                              },
                            ],
                          },
                        },
                      },
                    },
                    [{ id: "line-1" }],
                  ),
                },
              },
              [{ id: "section-1" }],
            ),
          },
        },
        [{ id: "scene-1" }],
      ),
    });
    const projectData = constructProjectData(repositoryState);

    const content =
      projectData.story.scenes["scene-1"].sections["section-1"].lines[0].actions
        .dialogue.content;

    expect(content).toEqual([
      { text: "Hello " },
      { text: "${variables.playerName}" },
      { text: ". Score: " },
      { text: '${variables["score-total"]}' },
    ]);
    expect(
      repositoryState.scenes.items["scene-1"].sections.items["section-1"].lines
        .items["line-1"].actions.dialogue.content[1],
    ).toEqual({
      reference: {
        resourceId: "playerName",
      },
    });

    const renderState = selectRouteEngineRenderState(projectData);
    const dialogueText = findRenderElementById(
      renderState.elements,
      "@layout/dialogue-container--dialogue-text",
    );

    expect(dialogueText.content).toEqual([
      { text: "Hello " },
      { text: "Alice" },
      { text: ". Score: " },
      { text: "7" },
    ]);
  });

  it("projects line voice resources grouped by scene for route-engine", () => {
    const repositoryState = createExportRepositoryState({
      files: createTreeCollection(
        {
          "file-voice-1": {
            id: "file-voice-1",
            type: "file",
            mimeType: "audio/ogg",
            size: 123,
          },
        },
        [{ id: "file-voice-1" }],
      ),
      voices: createTreeCollection(
        {
          "voice-1": {
            id: "voice-1",
            type: "voice",
            name: "Line Voice",
            sceneId: "scene-1",
            fileId: "file-voice-1",
            duration: 2.5,
          },
        },
        [{ id: "voice-1" }],
      ),
      scenes: createTreeCollection(
        {
          "scene-1": {
            id: "scene-1",
            type: "scene",
            name: "Scene 1",
            sections: createTreeCollection(
              {
                "section-1": {
                  id: "section-1",
                  name: "Section 1",
                  lines: createTreeCollection(
                    {
                      "line-1": {
                        id: "line-1",
                        actions: {
                          voice: {
                            resourceId: "voice-1",
                          },
                        },
                      },
                    },
                    [{ id: "line-1" }],
                  ),
                },
              },
              [{ id: "section-1" }],
            ),
          },
        },
        [{ id: "scene-1" }],
      ),
    });
    const projectData = constructProjectData(repositoryState);

    expect(projectData.resources.voices).toEqual({
      "scene-1": {
        "voice-1": {
          fileId: "file-voice-1",
          fileType: "audio/ogg",
          duration: 2.5,
        },
      },
    });

    const renderState = selectRouteEngineRenderState(projectData);
    expect(renderState.audio).toContainEqual({
      id: "channel:voice",
      type: "audio-channel",
      volume: 50,
      muted: false,
      pan: 0,
      children: [
        {
          id: "voice:scene-1:default",
          type: "sound",
          src: "file-voice-1",
          volume: 100,
          loop: false,
          startDelayMs: 0,
        },
      ],
    });
  });

  it("projects character nameVariableId for route-engine speaker names", () => {
    const projectData = constructProjectData(
      createExportRepositoryState({
        variables: createTreeCollection(
          {
            playerName: {
              id: "playerName",
              type: "variable",
              variableType: "string",
              scope: "context",
              default: "Ada",
            },
          },
          [{ id: "playerName" }],
        ),
        characters: createTreeCollection(
          {
            hero: {
              id: "hero",
              type: "character",
              name: "Hero",
              nameVariableId: "playerName",
              sprites: createTreeCollection(),
            },
          },
          [{ id: "hero" }],
        ),
        layouts: createTreeCollection(
          {
            "dialogue-layout": {
              id: "dialogue-layout",
              type: "layout",
              name: "Dialogue Layout",
              layoutType: "dialogue-adv",
              elements: createTreeCollection(
                {
                  "dialogue-name": {
                    id: "dialogue-name",
                    type: "text-ref-character-name",
                    name: "Speaker Name",
                    x: 0,
                    y: 0,
                    width: 300,
                    height: 48,
                  },
                  "dialogue-text": {
                    id: "dialogue-text",
                    type: "text-revealing-ref-dialogue-content",
                    name: "Dialogue Text",
                    x: 0,
                    y: 64,
                    width: 800,
                    height: 120,
                  },
                },
                [{ id: "dialogue-name" }, { id: "dialogue-text" }],
              ),
            },
          },
          [{ id: "dialogue-layout" }],
        ),
        scenes: createTreeCollection(
          {
            "scene-1": {
              id: "scene-1",
              type: "scene",
              name: "Scene 1",
              sections: createTreeCollection(
                {
                  "section-1": {
                    id: "section-1",
                    name: "Section 1",
                    lines: createTreeCollection(
                      {
                        "line-1": {
                          id: "line-1",
                          actions: {
                            dialogue: {
                              ui: {
                                resourceId: "dialogue-layout",
                              },
                              characterId: "hero",
                              content: [{ text: "Hello" }],
                            },
                          },
                        },
                      },
                      [{ id: "line-1" }],
                    ),
                  },
                },
                [{ id: "section-1" }],
              ),
            },
          },
          [{ id: "scene-1" }],
        ),
      }),
    );

    expect(projectData.resources.characters.hero.nameVariableId).toBe(
      "playerName",
    );

    const renderState = selectRouteEngineRenderState(projectData);
    const speakerName = findRenderElementById(
      renderState.elements,
      "@layout/dialogue-container--dialogue-name",
    );

    expect(speakerName.content).toBe("Ada");
  });

  it("projects line screen transitions for route-engine rendering", () => {
    const projectData = constructProjectData(
      createExportRepositoryState({
        animations: createTreeCollection(
          {
            "screen-crossfade": {
              id: "screen-crossfade",
              type: "animation",
              name: "Screen Crossfade",
              animation: {
                type: "transition",
                next: {
                  tween: {
                    alpha: {
                      initialValue: 0,
                      keyframes: [
                        {
                          duration: 300,
                          value: 1,
                          easing: "linear",
                        },
                      ],
                    },
                  },
                },
              },
            },
          },
          [{ id: "screen-crossfade" }],
        ),
        scenes: createTreeCollection(
          {
            "scene-1": {
              id: "scene-1",
              type: "scene",
              name: "Scene 1",
              sections: createTreeCollection(
                {
                  "section-1": {
                    id: "section-1",
                    name: "Section 1",
                    lines: createTreeCollection(
                      {
                        "line-1": {
                          id: "line-1",
                          actions: {
                            screen: {
                              animations: {
                                resourceId: "screen-crossfade",
                              },
                            },
                          },
                        },
                      },
                      [{ id: "line-1" }],
                    ),
                  },
                },
                [{ id: "section-1" }],
              ),
            },
          },
          [{ id: "scene-1" }],
        ),
      }),
    );

    expect(
      projectData.story.scenes["scene-1"].sections["section-1"].lines[0].actions
        .screen,
    ).toEqual({
      animations: {
        resourceId: "screen-crossfade",
      },
    });

    const renderState = selectRouteEngineRenderState(projectData);

    expect(renderState.animations).toEqual([
      expect.objectContaining({
        id: "screen-animation-in",
        targetId: "story",
        type: "transition",
      }),
    ]);
  });

  it("projects referenced BGM audio effects into route-engine resources", () => {
    const repositoryState = createExportRepositoryState({
      audioEffects: createTreeCollection(
        {
          crossfade: {
            id: "crossfade",
            type: "audioEffect",
            name: "Crossfade",
            description: "Fade between BGM sources",
            tagIds: ["smooth"],
            audioEffect: {
              type: "transition",
              prev: {
                volume: {
                  initialValue: 90,
                  keyframes: [
                    {
                      value: 0,
                      duration: 600,
                      easing: "easeInOutSine",
                    },
                  ],
                },
              },
              next: {
                volume: {
                  initialValue: 10,
                  keyframes: [
                    {
                      value: 100,
                      duration: 900,
                      easing: "easeInOutSine",
                    },
                  ],
                },
              },
            },
          },
          unused: {
            id: "unused",
            type: "audioEffect",
            name: "Unused",
            audioEffect: {
              type: "update",
              tween: {
                volume: {
                  initialValue: 75,
                  keyframes: [{ startValue: 60, value: 50, duration: 100 }],
                },
              },
            },
          },
        },
        [{ id: "crossfade" }, { id: "unused" }],
      ),
      scenes: createTreeCollection(
        {
          "scene-1": {
            id: "scene-1",
            type: "scene",
            name: "Scene 1",
            initialSectionId: "section-1",
            sections: createTreeCollection(
              {
                "section-1": {
                  id: "section-1",
                  type: "section",
                  name: "Section 1",
                  lines: createTreeCollection(
                    {
                      "line-1": {
                        id: "line-1",
                        actions: {
                          bgm: {
                            sounds: [
                              {
                                id: "main",
                                resourceId: "sound-1",
                                beginEffect: {
                                  resourceId: "crossfade",
                                },
                                endEffect: {
                                  resourceId: "crossfade",
                                },
                              },
                            ],
                          },
                        },
                      },
                    },
                    [{ id: "line-1" }],
                  ),
                },
              },
              [{ id: "section-1" }],
            ),
          },
        },
        [{ id: "scene-1" }],
      ),
    });

    const projectData = constructProjectData(repositoryState);
    expect(projectData.resources.audioEffects).toEqual({
      crossfade: {
        name: "Crossfade",
        type: "transition",
        prev: {
          volume: {
            initialValue: 90,
            keyframes: [{ value: 0, duration: 600, easing: "easeInOutSine" }],
          },
        },
        next: {
          volume: {
            initialValue: 10,
            keyframes: [{ value: 100, duration: 900, easing: "easeInOutSine" }],
          },
        },
      },
      unused: {
        name: "Unused",
        type: "update",
        tween: {
          volume: {
            initialValue: 75,
            keyframes: [{ startValue: 60, value: 50, duration: 100 }],
          },
        },
      },
    });
    expect(
      projectData.story.scenes["scene-1"].sections["section-1"].lines[0].actions
        .bgm,
    ).toEqual({
      sounds: [
        {
          id: "main",
          resourceId: "sound-1",
          beginEffect: { resourceId: "crossfade" },
          endEffect: { resourceId: "crossfade" },
        },
      ],
    });

    const usage = collectUsedResourcesForExport(repositoryState);
    expect(usage.usedIds.audioEffects).toEqual(["crossfade"]);
    const filteredState = buildFilteredStateForExport(repositoryState, usage);
    expect(Object.keys(filteredState.audioEffects.items)).toEqual([
      "crossfade",
    ]);
  });

  it("projects dialogue character sprites with the route-engine 1.9.0 render contract", () => {
    const projectData = constructProjectData(
      createExportRepositoryState({
        characters: createTreeCollection(
          {
            alice: {
              id: "alice",
              type: "character",
              name: "Alice",
              sprites: createTreeCollection(
                {
                  "alice-body": {
                    id: "alice-body",
                    type: "image",
                    name: "Alice Body",
                    fileId: "alice-body-file",
                    width: 320,
                    height: 640,
                  },
                },
                [{ id: "alice-body" }],
              ),
            },
          },
          [{ id: "alice" }],
        ),
        transforms: createTreeCollection(
          {
            "dialogue-left": {
              id: "dialogue-left",
              type: "transform",
              x: 240,
              y: 900,
              anchorX: 0.5,
              anchorY: 1,
              rotation: 0,
              scaleX: 1,
              scaleY: 1,
            },
          },
          [{ id: "dialogue-left" }],
        ),
        animations: createTreeCollection(
          {
            "portrait-in": {
              id: "portrait-in",
              type: "animation",
              animation: {
                type: "transition",
                next: {
                  tween: {
                    alpha: {
                      initialValue: 0,
                      keyframes: [
                        {
                          duration: 500,
                          value: 1,
                          easing: "linear",
                        },
                      ],
                    },
                  },
                },
              },
            },
          },
          [{ id: "portrait-in" }],
        ),
        layouts: createTreeCollection(
          {
            "dialogue-layout": {
              id: "dialogue-layout",
              type: "layout",
              name: "Dialogue Layout",
              layoutType: "dialogue-adv",
              elements: {
                items: {
                  "dialogue-text": {
                    id: "dialogue-text",
                    type: "text-revealing-ref-dialogue-content",
                    name: "Dialogue Text",
                    x: 400,
                    y: 850,
                    width: 800,
                    height: 120,
                  },
                },
                tree: [{ id: "dialogue-text" }],
              },
            },
          },
          [{ id: "dialogue-layout" }],
        ),
        scenes: createTreeCollection(
          {
            "scene-1": {
              id: "scene-1",
              type: "scene",
              name: "Scene 1",
              sections: createTreeCollection(
                {
                  "section-1": {
                    id: "section-1",
                    name: "Section 1",
                    lines: createTreeCollection(
                      {
                        "line-1": {
                          id: "line-1",
                          actions: {
                            dialogue: {
                              mode: "adv",
                              ui: {
                                resourceId: "dialogue-layout",
                              },
                              characterId: "alice",
                              character: {
                                sprite: {
                                  transformId: "dialogue-left",
                                  items: [
                                    {
                                      id: "body",
                                      resourceId: "alice-body",
                                    },
                                  ],
                                  animations: {
                                    resourceId: "portrait-in",
                                  },
                                },
                              },
                              content: [{ text: "Hello" }],
                            },
                          },
                        },
                      },
                      [{ id: "line-1" }],
                    ),
                  },
                },
                [{ id: "section-1" }],
              ),
            },
          },
          [{ id: "scene-1" }],
        ),
      }),
    );

    const dialogue =
      projectData.story.scenes["scene-1"].sections["section-1"].lines[0].actions
        .dialogue;

    expect(dialogue.character.sprite).toEqual({
      transformId: "dialogue-left",
      items: [
        {
          id: "body",
          resourceId: "alice-body",
        },
      ],
      animations: {
        resourceId: "portrait-in",
      },
    });
    expect(projectData.resources.images["alice-body"]).toEqual(
      expect.objectContaining({
        fileId: "alice-body-file",
        width: 320,
        height: 640,
      }),
    );

    const renderState = selectRouteEngineRenderState(projectData);
    const spriteContainer = findRenderElementById(
      renderState.elements,
      "dialogue-character-sprite",
    );

    expect(spriteContainer).toEqual(
      expect.objectContaining({
        id: "dialogue-character-sprite",
        type: "container",
        x: 240,
        y: 900,
        anchorX: 0.5,
        anchorY: 1,
      }),
    );
    expect(spriteContainer.children).toEqual([
      expect.objectContaining({
        id: "dialogue-character-sprite-body",
        type: "sprite",
        src: "alice-body-file",
        width: 320,
        height: 640,
      }),
    ]);
  });

  it("projects character-local spritesheet sprites as route-engine spritesheet resources", () => {
    const atlas = {
      frames: {
        idle0: {
          frame: { x: 0, y: 0, w: 320, h: 640 },
        },
        idle1: {
          frame: { x: 320, y: 0, w: 320, h: 640 },
        },
      },
    };
    const animation = {
      frames: [0, 1],
      fps: 12,
      loop: true,
    };
    const projectData = constructProjectData(
      createExportRepositoryState({
        characters: createTreeCollection(
          {
            alice: {
              id: "alice",
              type: "character",
              name: "Alice",
              sprites: createTreeCollection(
                {
                  "alice-body-sheet": {
                    id: "alice-body-sheet",
                    type: "spritesheet",
                    name: "Alice Body Sheet",
                    fileId: "alice-body-sheet-file",
                    width: 320,
                    height: 640,
                    jsonData: atlas,
                    animations: {
                      idle: animation,
                    },
                  },
                },
                [{ id: "alice-body-sheet" }],
              ),
            },
          },
          [{ id: "alice" }],
        ),
        transforms: createTreeCollection(
          {
            "dialogue-left": {
              id: "dialogue-left",
              type: "transform",
              x: 240,
              y: 900,
              anchorX: 0.5,
              anchorY: 1,
              rotation: 0,
              scaleX: 1,
              scaleY: 1,
            },
          },
          [{ id: "dialogue-left" }],
        ),
        layouts: createTreeCollection(
          {
            "dialogue-layout": {
              id: "dialogue-layout",
              type: "layout",
              name: "Dialogue Layout",
              layoutType: "dialogue-adv",
              elements: {
                items: {
                  "dialogue-text": {
                    id: "dialogue-text",
                    type: "text-revealing-ref-dialogue-content",
                    name: "Dialogue Text",
                    x: 400,
                    y: 850,
                    width: 800,
                    height: 120,
                  },
                },
                tree: [{ id: "dialogue-text" }],
              },
            },
          },
          [{ id: "dialogue-layout" }],
        ),
        scenes: createTreeCollection(
          {
            "scene-1": {
              id: "scene-1",
              type: "scene",
              name: "Scene 1",
              sections: createTreeCollection(
                {
                  "section-1": {
                    id: "section-1",
                    name: "Section 1",
                    lines: createTreeCollection(
                      {
                        "line-1": {
                          id: "line-1",
                          actions: {
                            dialogue: {
                              mode: "adv",
                              ui: {
                                resourceId: "dialogue-layout",
                              },
                              characterId: "alice",
                              character: {
                                sprite: {
                                  transformId: "dialogue-left",
                                  items: [
                                    {
                                      id: "body",
                                      resourceId: "alice-body-sheet",
                                    },
                                  ],
                                },
                              },
                              content: [{ text: "Hello" }],
                            },
                          },
                        },
                      },
                      [{ id: "line-1" }],
                    ),
                  },
                },
                [{ id: "section-1" }],
              ),
            },
          },
          [{ id: "scene-1" }],
        ),
      }),
    );

    expect(projectData.resources.images["alice-body-sheet"]).toBeUndefined();
    expect(projectData.resources.spritesheets["alice-body-sheet"]).toEqual(
      expect.objectContaining({
        fileId: "alice-body-sheet-file",
        width: 320,
        height: 640,
        jsonData: atlas,
        animations: {
          idle: {
            ...animation,
            animationSpeed: 0.2,
          },
        },
      }),
    );

    const renderState = selectRouteEngineRenderState(projectData);
    const spriteContainer = findRenderElementById(
      renderState.elements,
      "dialogue-character-sprite",
    );

    expect(spriteContainer.children).toEqual([
      expect.objectContaining({
        id: "dialogue-character-sprite-body",
        type: "spritesheet-animation",
        src: "alice-body-sheet-file",
        atlas,
        playback: {
          frames: [0, 1],
          animationSpeed: 0.2,
          loop: true,
        },
      }),
    ]);
  });

  it("keeps fragment layouts in filtered export state and expands them", () => {
    const repositoryState = {
      project: {
        resolution: {
          width: 1920,
          height: 1080,
        },
      },
      story: {
        initialSceneId: "scene-1",
      },
      layouts: {
        items: {
          "layout-main": {
            id: "layout-main",
            type: "layout",
            name: "Main Layout",
            layoutType: "normal",
            elements: {
              items: {
                "fragment-ref-1": {
                  id: "fragment-ref-1",
                  type: "fragment-ref",
                  name: "Fragment Ref",
                  x: 0,
                  y: 0,
                  width: 100,
                  height: 100,
                  fragmentLayoutId: "layout-fragment",
                },
              },
              tree: [{ id: "fragment-ref-1" }],
            },
          },
          "layout-fragment": {
            id: "layout-fragment",
            type: "layout",
            name: "Fragment Layout",
            layoutType: "normal",
            isFragment: true,
            elements: {
              items: {
                "fragment-text": {
                  id: "fragment-text",
                  type: "text",
                  name: "Fragment Text",
                  x: 4,
                  y: 8,
                  width: 120,
                  height: 24,
                  text: "Hello from fragment",
                },
              },
              tree: [{ id: "fragment-text" }],
            },
          },
        },
        tree: [{ id: "layout-main" }, { id: "layout-fragment" }],
      },
      controls: {
        items: {},
        tree: [],
      },
      scenes: {
        items: {
          "scene-1": {
            id: "scene-1",
            type: "scene",
            name: "Scene 1",
            sections: {
              items: {
                "section-1": {
                  id: "section-1",
                  name: "Section 1",
                  lines: {
                    items: {
                      "line-1": {
                        id: "line-1",
                        actions: {
                          dialogue: {
                            ui: {
                              resourceId: "layout-main",
                            },
                          },
                        },
                      },
                    },
                    tree: [{ id: "line-1" }],
                  },
                },
              },
              tree: [{ id: "section-1" }],
            },
          },
        },
        tree: [{ id: "scene-1" }],
      },
    };

    const usage = collectUsedResourcesForExport(repositoryState);

    expect(usage.usedIds.layouts).toEqual(
      expect.arrayContaining(["layout-main", "layout-fragment"]),
    );

    const filteredState = buildFilteredStateForExport(repositoryState, usage);
    const projectData = constructProjectData(filteredState);
    const fragmentRef =
      projectData.resources.layouts["layout-main"].elements[0];

    expect(fragmentRef.children).toEqual([
      expect.objectContaining({
        id: "fragment-ref-1--fragment-text",
        type: "text",
        text: "Hello from fragment",
      }),
    ]);
  });

  it("keeps text style effect colors and shadow in export state", () => {
    const repositoryState = {
      project: {
        resolution: {
          width: 1920,
          height: 1080,
        },
      },
      story: {
        initialSceneId: "scene-1",
      },
      colors: {
        items: {
          fill: {
            id: "fill",
            type: "color",
            hex: "#ffffff",
          },
          stroke: {
            id: "stroke",
            type: "color",
            hex: "#112233",
          },
          shadow: {
            id: "shadow",
            type: "color",
            hex: "#445566",
          },
        },
        tree: [{ id: "fill" }, { id: "stroke" }, { id: "shadow" }],
      },
      fonts: {
        items: {
          "font-1": {
            id: "font-1",
            type: "font",
            fileId: "font-file-1",
          },
        },
        tree: [{ id: "font-1" }],
      },
      textStyles: {
        items: {
          "style-1": {
            id: "style-1",
            type: "textStyle",
            name: "Outlined Text",
            fontId: ["font-1"],
            colorId: "fill",
            fontSize: 32,
            lineHeight: 1.2,
            strokeColorId: "stroke",
            strokeWidth: 4,
            shadow: {
              colorId: "shadow",
              alpha: 0.75,
              blur: 6,
              offsetX: -2,
              offsetY: 3,
            },
          },
        },
        tree: [{ id: "style-1" }],
      },
      layouts: {
        items: {
          "layout-main": {
            id: "layout-main",
            type: "layout",
            name: "Main Layout",
            layoutType: "normal",
            elements: {
              items: {
                "text-1": {
                  id: "text-1",
                  type: "text",
                  name: "Preview Text",
                  x: 10,
                  y: 20,
                  width: 300,
                  height: 80,
                  text: "Hello",
                  textStyleId: "style-1",
                },
              },
              tree: [{ id: "text-1" }],
            },
          },
        },
        tree: [{ id: "layout-main" }],
      },
      controls: {
        items: {},
        tree: [],
      },
      scenes: {
        items: {
          "scene-1": {
            id: "scene-1",
            type: "scene",
            name: "Scene 1",
            sections: {
              items: {
                "section-1": {
                  id: "section-1",
                  name: "Section 1",
                  lines: {
                    items: {
                      "line-1": {
                        id: "line-1",
                        actions: {
                          dialogue: {
                            ui: {
                              resourceId: "layout-main",
                            },
                          },
                        },
                      },
                    },
                    tree: [{ id: "line-1" }],
                  },
                },
              },
              tree: [{ id: "section-1" }],
            },
          },
        },
        tree: [{ id: "scene-1" }],
      },
    };

    const usage = collectUsedResourcesForExport(repositoryState);

    expect(usage.usedIds.colors).toEqual(
      expect.arrayContaining(["fill", "stroke", "shadow"]),
    );
    expect(usage.usedIds.fonts).toContain("font-1");

    const filteredState = buildFilteredStateForExport(repositoryState, usage);
    const projectData = constructProjectData(filteredState);
    const resolvedElements = resolveLayoutReferences(
      projectData.resources.layouts["layout-main"].elements,
      {
        resources: projectData.resources,
      },
    );

    expect(projectData.resources.colors.stroke).toEqual({
      hex: "#112233",
    });
    expect(projectData.resources.textStyles["style-1"]).toMatchObject({
      fontId: ["font-1"],
      shadow: {
        colorId: "shadow",
        alpha: 0.75,
        blur: 6,
        offsetX: -2,
        offsetY: 3,
      },
    });
    expect(resolvedElements[0].textStyle).toEqual(
      expect.objectContaining({
        strokeColor: "#112233",
        strokeWidth: 4,
      }),
    );
  });

  it("gives the player the length of each sound", () => {
    const repositoryState = createExportRepositoryState({
      files: createTreeCollection(
        {
          "file-music": {
            id: "file-music",
            type: "file",
            mimeType: "audio/mpeg",
            size: 4_000_000,
          },
        },
        [{ id: "file-music" }],
      ),
      sounds: createTreeCollection(
        {
          "sound-1": {
            id: "sound-1",
            type: "sound",
            name: "Music",
            fileId: "file-music",
            duration: 245.5,
            waveformDataFileId: "file-music-waveform",
          },
        },
        [{ id: "sound-1" }],
      ),
    });

    expect(constructProjectData(repositoryState).resources.sounds).toEqual({
      "sound-1": {
        fileId: "file-music",
        fileType: "audio/mpeg",
        fileSize: 4_000_000,
        duration: 245.5,
      },
    });
  });

  it("keeps sound resources referenced by text reveal sound", () => {
    const repositoryState = createExportRepositoryState({
      sounds: createTreeCollection(
        {
          "sound-reveal": {
            id: "sound-reveal",
            type: "sound",
            name: "Reveal Sound",
            fileId: "file-reveal",
            fileType: "audio/wav",
          },
        },
        [{ id: "sound-reveal" }],
      ),
      layouts: createTreeCollection(
        {
          "layout-main": {
            id: "layout-main",
            type: "layout",
            name: "Main Layout",
            layoutType: "dialogue-adv",
            elements: createTreeCollection(
              {
                "text-reveal": {
                  id: "text-reveal",
                  type: "text-revealing",
                  text: "Hello",
                  x: 0,
                  y: 0,
                  revealSoundId: "sound-reveal",
                },
              },
              [{ id: "text-reveal" }],
            ),
          },
        },
        [{ id: "layout-main" }],
      ),
      scenes: createTreeCollection(
        {
          "scene-1": {
            id: "scene-1",
            type: "scene",
            name: "Scene 1",
            sections: createTreeCollection(
              {
                "section-1": {
                  id: "section-1",
                  name: "Section 1",
                  lines: createTreeCollection(
                    {
                      "line-1": {
                        id: "line-1",
                        actions: {
                          dialogue: {
                            ui: {
                              resourceId: "layout-main",
                            },
                          },
                        },
                      },
                    },
                    [{ id: "line-1" }],
                  ),
                },
              },
              [{ id: "section-1" }],
            ),
          },
        },
        [{ id: "scene-1" }],
      ),
    });

    const usage = collectUsedResourcesForExport(repositoryState);

    expect(usage.usedIds.sounds).toEqual(["sound-reveal"]);
    expect(usage.fileIds).toContain("file-reveal");
  });

  it("drops unreachable scenes and their image assets from export reachability", () => {
    const repositoryState = createExportRepositoryState({
      images: createTreeCollection(
        {
          "image-live": {
            id: "image-live",
            type: "image",
            fileId: "file-live",
            fileType: "image/png",
            fileSize: 111,
          },
          "image-dead": {
            id: "image-dead",
            type: "image",
            fileId: "file-dead",
            fileType: "image/png",
            fileSize: 222,
          },
        },
        [{ id: "image-live" }, { id: "image-dead" }],
      ),
      scenes: createTreeCollection(
        {
          "scene-1": {
            id: "scene-1",
            type: "scene",
            name: "Scene 1",
            initialSectionId: "section-1",
            sections: createTreeCollection(
              {
                "section-1": {
                  id: "section-1",
                  type: "section",
                  name: "Section 1",
                  lines: createTreeCollection(
                    {
                      "line-1": {
                        id: "line-1",
                        actions: {
                          background: {
                            resourceId: "image-live",
                            resourceType: "image",
                          },
                        },
                      },
                    },
                    [{ id: "line-1" }],
                  ),
                },
              },
              [{ id: "section-1" }],
            ),
          },
          "scene-2": {
            id: "scene-2",
            type: "scene",
            name: "Scene 2",
            initialSectionId: "section-2",
            sections: createTreeCollection(
              {
                "section-2": {
                  id: "section-2",
                  type: "section",
                  name: "Section 2",
                  lines: createTreeCollection(
                    {
                      "line-2": {
                        id: "line-2",
                        actions: {
                          background: {
                            resourceId: "image-dead",
                            resourceType: "image",
                          },
                        },
                      },
                    },
                    [{ id: "line-2" }],
                  ),
                },
              },
              [{ id: "section-2" }],
            ),
          },
        },
        [{ id: "scene-1" }, { id: "scene-2" }],
      ),
    });

    const usage = collectUsedResourcesForExport(repositoryState);

    expect(usage.story).toEqual({
      initialSceneId: "scene-1",
      sceneIds: ["scene-1"],
      sectionIds: ["section-1"],
      lineIds: ["line-1"],
    });
    expect(usage.usedIds.images).toEqual(["image-live"]);
    expect(usage.fileIds).toEqual(["file-live"]);

    const filteredState = buildFilteredStateForExport(repositoryState, usage);
    const projectData = constructProjectData(filteredState);

    expect(Object.keys(projectData.story.scenes)).toEqual(["scene-1"]);
    expect(projectData.resources.images).toEqual({
      "image-live": expect.objectContaining({
        fileId: "file-live",
      }),
    });
  });

  it("reaches target scenes through transitions declared inside reachable layouts", () => {
    const repositoryState = createExportRepositoryState({
      images: createTreeCollection(
        {
          "image-target": {
            id: "image-target",
            type: "image",
            fileId: "file-target",
            fileType: "image/png",
            fileSize: 345,
          },
        },
        [{ id: "image-target" }],
      ),
      layouts: createTreeCollection(
        {
          "layout-choice": {
            id: "layout-choice",
            type: "layout",
            name: "Choice Layout",
            layoutType: "normal",
            elements: {
              items: {
                button: {
                  id: "button",
                  type: "button",
                  click: {
                    payload: {
                      actions: {
                        sectionTransition: {
                          sectionId: "section-2",
                        },
                      },
                    },
                  },
                },
              },
              tree: [{ id: "button" }],
            },
          },
        },
        [{ id: "layout-choice" }],
      ),
      scenes: createTreeCollection(
        {
          "scene-1": {
            id: "scene-1",
            type: "scene",
            name: "Scene 1",
            initialSectionId: "section-1",
            sections: createTreeCollection(
              {
                "section-1": {
                  id: "section-1",
                  type: "section",
                  name: "Section 1",
                  lines: createTreeCollection(
                    {
                      "line-1": {
                        id: "line-1",
                        actions: {
                          dialogue: {
                            ui: {
                              resourceId: "layout-choice",
                              resourceType: "layout",
                            },
                          },
                        },
                      },
                    },
                    [{ id: "line-1" }],
                  ),
                },
              },
              [{ id: "section-1" }],
            ),
          },
          "scene-2": {
            id: "scene-2",
            type: "scene",
            name: "Scene 2",
            initialSectionId: "section-2",
            sections: createTreeCollection(
              {
                "section-2": {
                  id: "section-2",
                  type: "section",
                  name: "Section 2",
                  lines: createTreeCollection(
                    {
                      "line-2": {
                        id: "line-2",
                        actions: {
                          background: {
                            resourceId: "image-target",
                            resourceType: "image",
                          },
                        },
                      },
                    },
                    [{ id: "line-2" }],
                  ),
                },
              },
              [{ id: "section-2" }],
            ),
          },
        },
        [{ id: "scene-1" }, { id: "scene-2" }],
      ),
    });

    const usage = collectUsedResourcesForExport(repositoryState);

    expect(usage.story.sceneIds).toEqual(["scene-1", "scene-2"]);
    expect(usage.story.sectionIds).toEqual(["section-1", "section-2"]);
    expect(usage.usedIds.layouts).toEqual(["layout-choice"]);
    expect(usage.usedIds.images).toEqual(["image-target"]);
    expect(usage.fileIds).toEqual(["file-target"]);
  });

  it("keeps the assets of a layout that only a control opens", () => {
    const repositoryState = createExportRepositoryState({
      images: createTreeCollection(
        {
          "image-overlay": {
            id: "image-overlay",
            type: "image",
            fileId: "file-overlay",
            fileType: "image/png",
            fileSize: 345,
          },
        },
        [{ id: "image-overlay" }],
      ),
      layouts: createTreeCollection(
        {
          "layout-overlay": {
            id: "layout-overlay",
            type: "layout",
            name: "Overlay Layout",
            layoutType: "general",
            elements: createTreeCollection(
              {
                picture: {
                  id: "picture",
                  type: "sprite",
                  imageId: "image-overlay",
                },
              },
              [{ id: "picture" }],
            ),
          },
        },
        [{ id: "layout-overlay" }],
      ),
      controls: createTreeCollection(
        {
          "control-1": {
            id: "control-1",
            type: "control",
            name: "Control",
            elements: createTreeCollection(
              {
                "tap-area": {
                  id: "tap-area",
                  type: "rect",
                  click: {
                    payload: {
                      actions: {
                        pushOverlay: { resourceId: "layout-overlay" },
                      },
                    },
                  },
                },
              },
              [{ id: "tap-area" }],
            ),
          },
        },
        [{ id: "control-1" }],
      ),
      scenes: createTreeCollection(
        {
          "scene-1": {
            id: "scene-1",
            type: "scene",
            name: "Scene 1",
            initialSectionId: "section-1",
            sections: createTreeCollection(
              {
                "section-1": {
                  id: "section-1",
                  type: "section",
                  name: "Section 1",
                  lines: createTreeCollection(
                    {
                      "line-1": {
                        id: "line-1",
                        actions: {
                          control: {
                            resourceId: "control-1",
                            resourceType: "control",
                          },
                        },
                      },
                    },
                    [{ id: "line-1" }],
                  ),
                },
              },
              [{ id: "section-1" }],
            ),
          },
        },
        [{ id: "scene-1" }],
      ),
    });

    const usage = collectUsedResourcesForExport(repositoryState);

    expect(usage.usedIds.controls).toEqual(["control-1"]);
    expect(usage.usedIds.layouts).toEqual(["layout-overlay"]);
    expect(usage.usedIds.images).toEqual(["image-overlay"]);
    expect(usage.fileIds).toEqual(["file-overlay"]);

    const projectData = constructProjectData(
      buildFilteredStateForExport(repositoryState, usage),
    );

    expect(projectData.resources.images["image-overlay"]).toMatchObject({
      fileId: "file-overlay",
    });
  });

  it("keeps a layout opened from a layout that only a control opens, without what only their previews use", () => {
    const createImage = (id) => ({
      id,
      type: "image",
      fileId: `file-${id}`,
      fileType: "image/png",
      fileSize: 1,
    });
    const createOpenerElements = (id, layoutId) =>
      createTreeCollection(
        {
          [id]: {
            id,
            type: "rect",
            click: {
              payload: { actions: { pushOverlay: { resourceId: layoutId } } },
            },
          },
        },
        [{ id }],
      );
    const repositoryState = createExportRepositoryState({
      images: createTreeCollection(
        {
          "image-inner": createImage("image-inner"),
        },
        [{ id: "image-inner" }],
      ),
      characters: createTreeCollection(
        {
          "character-preview": {
            id: "character-preview",
            type: "character",
            name: "Preview",
            sprites: createTreeCollection(
              { "sprite-preview": createImage("sprite-preview") },
              [{ id: "sprite-preview" }],
            ),
          },
        },
        [{ id: "character-preview" }],
      ),
      layouts: createTreeCollection(
        {
          "layout-outer": {
            id: "layout-outer",
            type: "layout",
            name: "Outer",
            layoutType: "general",
            elements: createOpenerElements("open-inner", "layout-inner"),
            preview: { dialogue: { characterId: "character-preview" } },
          },
          "layout-inner": {
            id: "layout-inner",
            type: "layout",
            name: "Inner",
            layoutType: "general",
            elements: createTreeCollection(
              {
                picture: {
                  id: "picture",
                  type: "sprite",
                  imageId: "image-inner",
                },
              },
              [{ id: "picture" }],
            ),
          },
        },
        [{ id: "layout-outer" }, { id: "layout-inner" }],
      ),
      controls: createTreeCollection(
        {
          "control-1": {
            id: "control-1",
            type: "control",
            name: "Control",
            elements: createOpenerElements("open-outer", "layout-outer"),
            preview: { dialogue: { characterId: "character-preview" } },
          },
        },
        [{ id: "control-1" }],
      ),
      scenes: createTreeCollection(
        {
          "scene-1": {
            id: "scene-1",
            type: "scene",
            name: "Scene 1",
            initialSectionId: "section-1",
            sections: createTreeCollection(
              {
                "section-1": {
                  id: "section-1",
                  type: "section",
                  name: "Section 1",
                  lines: createTreeCollection(
                    {
                      "line-1": {
                        id: "line-1",
                        actions: {
                          control: {
                            resourceId: "control-1",
                            resourceType: "control",
                          },
                        },
                      },
                    },
                    [{ id: "line-1" }],
                  ),
                },
              },
              [{ id: "section-1" }],
            ),
          },
        },
        [{ id: "scene-1" }],
      ),
    });

    const usage = collectUsedResourcesForExport(repositoryState);

    expect(usage.usedIds.layouts.toSorted()).toEqual([
      "layout-inner",
      "layout-outer",
    ]);
    expect(usage.usedIds.characters).toEqual([]);
    expect(usage.fileIds).toEqual(["file-image-inner"]);
  });

  it("drops unreachable sections inside a reachable scene", () => {
    const repositoryState = createExportRepositoryState({
      images: createTreeCollection(
        {
          "image-live": {
            id: "image-live",
            type: "image",
            fileId: "file-live",
            fileType: "image/png",
            fileSize: 111,
          },
          "image-dead": {
            id: "image-dead",
            type: "image",
            fileId: "file-dead",
            fileType: "image/png",
            fileSize: 222,
          },
        },
        [{ id: "image-live" }, { id: "image-dead" }],
      ),
      scenes: createTreeCollection(
        {
          "scene-1": {
            id: "scene-1",
            type: "scene",
            name: "Scene 1",
            initialSectionId: "section-1",
            sections: createTreeCollection(
              {
                "section-1": {
                  id: "section-1",
                  type: "section",
                  name: "Section 1",
                  lines: createTreeCollection(
                    {
                      "line-1": {
                        id: "line-1",
                        actions: {
                          background: {
                            resourceId: "image-live",
                            resourceType: "image",
                          },
                        },
                      },
                    },
                    [{ id: "line-1" }],
                  ),
                },
                "section-2": {
                  id: "section-2",
                  type: "section",
                  name: "Section 2",
                  lines: createTreeCollection(
                    {
                      "line-2": {
                        id: "line-2",
                        actions: {
                          background: {
                            resourceId: "image-dead",
                            resourceType: "image",
                          },
                        },
                      },
                    },
                    [{ id: "line-2" }],
                  ),
                },
              },
              [{ id: "section-1" }, { id: "section-2" }],
            ),
          },
        },
        [{ id: "scene-1" }],
      ),
    });

    const usage = collectUsedResourcesForExport(repositoryState);

    expect(usage.story.sceneIds).toEqual(["scene-1"]);
    expect(usage.story.sectionIds).toEqual(["section-1"]);
    expect(usage.story.lineIds).toEqual(["line-1"]);
    expect(usage.usedIds.images).toEqual(["image-live"]);

    const filteredState = buildFilteredStateForExport(repositoryState, usage);
    const projectData = constructProjectData(filteredState);

    expect(Object.keys(projectData.story.scenes["scene-1"].sections)).toEqual([
      "section-1",
    ]);
  });
});

it("retains a video used by a reachable layout and reports its usage", async () => {
  const { recursivelyCheckResource } = await import(
    "../../src/internal/project/projection.js"
  );
  const layout = {
    id: "layout-one",
    type: "layout",
    name: "Layout One",
    layoutType: "normal",
    elements: {
      items: {
        node: {
          id: "node",
          type: "video",
          videoId: "video-one",
          width: 640,
          height: 360,
        },
      },
      tree: [{ id: "node" }],
    },
  };
  const state = createExportRepositoryState({
    files: createTreeCollection({
      "file-one": { id: "file-one", mimeType: "video/webm" },
    }),
    videos: createTreeCollection(
      {
        "video-one": {
          id: "video-one",
          type: "video",
          name: "Video One",
          fileId: "file-one",
        },
      },
      [{ id: "video-one" }],
    ),
    layouts: createTreeCollection({ "layout-one": layout }, [
      { id: "layout-one" },
    ]),
    scenes: createTreeCollection(
      {
        "scene-1": {
          id: "scene-1",
          type: "scene",
          sections: {
            items: {
              section: {
                id: "section",
                lines: {
                  items: {
                    line: {
                      id: "line",
                      actions: {
                        dialogue: { ui: { resourceId: "layout-one" } },
                      },
                    },
                  },
                  tree: [{ id: "line" }],
                },
              },
            },
            tree: [{ id: "section" }],
          },
        },
      },
      [{ id: "scene-1" }],
    ),
  });
  const usage = collectUsedResourcesForExport(state);
  expect(usage.usedIds.videos).toContain("video-one");
  const filtered = buildFilteredStateForExport(state, usage);
  expect(filtered.files.items["file-one"]).toBeDefined();
  expect(
    constructProjectData(filtered).resources.layouts["layout-one"].elements[0],
  ).toMatchObject({ type: "video", src: "file-one", fileType: "video/webm" });
  const domain = projectRepositoryStateToDomainState({
    repositoryState: state,
  });
  expect(
    recursivelyCheckResource({
      state: domain,
      itemId: "video-one",
      checkTargets: ["layouts"],
    }).isUsed,
  ).toBe(true);
});
