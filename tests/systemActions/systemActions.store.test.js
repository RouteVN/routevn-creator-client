import { describe, expect, it } from "vitest";
import {
  createInitialState,
  selectActionsData,
  selectViewData as selectViewDataBase,
  setAuthoredDialogueWasCleared,
  setMode,
  setUiConfig,
  setRepositoryState,
  updateActions,
} from "../../src/components/systemActions/systemActions.store.js";
import { PRESENTATION_ACTION_CSS_ORDER } from "../../src/internal/presentationActionOrder.js";
import { selectCommandLineCopy } from "../../src/internal/ui/sceneEditor/commandLineCopy.js";
import { FR_I18N, JA_I18N, RU_I18N } from "../support/i18n.js";

const TEST_I18N = {
  resourcePages: {},
  sceneEditorPage: {},
  commandLinePage: {},
};

const selectViewData = (deps) =>
  selectViewDataBase({ ...deps, i18n: TEST_I18N });

describe("systemActions.store", () => {
  it("passes authored dialogue separately from the temporary dialogue preview", () => {
    const state = createInitialState();
    setRepositoryState(
      { state },
      {
        repositoryState: {
          layouts: {
            items: {
              "dialogue-layout": {
                id: "dialogue-layout",
                name: "Dialogue Layout",
              },
            },
          },
        },
      },
    );
    const authoredDialogue = {
      ui: { resourceId: "dialogue-layout" },
      character: { name: "Speaker One" },
    };
    const previewDialogue = {
      ui: { resourceId: "dialogue-layout" },
      character: { name: "Preview Name" },
    };
    updateActions({ state }, { dialogue: authoredDialogue });

    const viewData = selectViewData({
      state,
      props: {
        actionType: "presentation",
        presentationState: { dialogue: previewDialogue },
      },
    });

    expect(viewData.authoredDialogue).toEqual(authoredDialogue);
    expect(viewData.actions.dialogue).toEqual(previewDialogue);
  });

  it("hands the visuals' pictures to the visual panel", async () => {
    const visualSnapshots = { "visual-one": "data:image/png;base64,b25l" };
    const viewData = selectViewData({
      state: createInitialState(),
      props: { actionType: "presentation", visualSnapshots },
    });
    expect(viewData.visualSnapshots).toBe(visualSnapshots);

    const { readFile } = await import("node:fs/promises");
    const view = await readFile(
      new URL(
        "../../src/components/systemActions/systemActions.view.yaml",
        import.meta.url,
      ),
      "utf8",
    );
    expect(
      view
        .split("\n")
        .find((line) =>
          line.includes("rvn-command-line-visual#commandLineVisual"),
        ),
    ).toContain(":visualSnapshots=${visualSnapshots}");
  });

  it("expands the dialog for the dedicated action transform editor", () => {
    const state = createInitialState();
    const viewData = selectViewData({
      state,
      props: {
        dialogVariant: "scene-editor-left",
        backgroundTransformEditor: {
          isOpen: true,
        },
      },
    });

    expect(viewData.actionsDialogFullscreen).toBe(true);
    expect(viewData.actionsDialogFullscreenHorizontalInset).toBe("0px");
    expect(viewData.actionsDialogWidth).toBe("100%");
    expect(viewData.actionsDialogHeight).toBe("100vh");
    expect(viewData.actionsDialogPanelWidth).toBe("100vw");
  });

  it("uses the canonical presentation action order for state cards", () => {
    const state = createInitialState();

    const viewData = selectViewData({
      state,
      props: { actionType: "presentation" },
    });

    expect(viewData.presentationActionOrder).toEqual(
      PRESENTATION_ACTION_CSS_ORDER,
    );
  });

  it("keeps authored system action cards in their existing DOM order", () => {
    const state = createInitialState();

    const viewData = selectViewData({
      state,
      props: { actionType: "system" },
    });

    expect(Object.values(viewData.presentationActionOrder)).toEqual(
      expect.arrayContaining([0]),
    );
    expect(
      Object.values(viewData.presentationActionOrder).every(
        (order) => order === 0,
      ),
    ).toBe(true);
  });

  it("preserves explicit hidden modes for nested action pickers", () => {
    const state = createInitialState();

    const viewData = selectViewData({
      state,
      props: {
        hiddenModes: ["rollbackByOffset"],
      },
    });

    expect(viewData.hiddenModes).toEqual(["rollbackByOffset"]);
  });

  it("follows the catalog's plural rules in action previews", () => {
    const copy = selectCommandLineCopy(FR_I18N);
    const { preview } = selectActionsData({
      state: createInitialState(),
      props: {
        actions: {
          conditional: { branches: [] },
          random: { distribution: { type: "weighted", outcomes: [] } },
          rollbackByOffset: { offset: -1 },
        },
      },
      copy,
      dateTime: FR_I18N.dateTime,
    });

    expect(preview.random.summary).toBe(
      copy.outcomeCount_one.replace("{count}", "0"),
    );
    expect(preview.rollbackByOffset.summary).toBe(
      copy.rollbackLineCount_one.replace("{count}", "1"),
    );
  });

  it("uses every Russian plural form in action previews", () => {
    // Each count here takes a different form under Russian and English rules,
    // so the test fails if a preview drops the catalog's plural rules.
    const fiveActions = {
      nextLine: {},
      toggleAutoMode: {},
      toggleSkipMode: {},
      startSkipMode: {},
      stopSkipMode: {},
    };
    const branch = {
      when: { eq: [{ var: "variables.trust" }, 1] },
      actions: {},
    };
    const { preview } = selectActionsData({
      state: createInitialState(),
      props: {
        actions: {
          conditional: {
            branches: [
              { ...branch, actions: { nextLine: {}, toggleAutoMode: {} } },
              branch,
              branch,
              branch,
              branch,
              { actions: {} },
            ],
          },
          rollbackByOffset: { offset: -5 },
          showConfirmDialog: {
            confirmActions: { nextLine: {} },
            cancelActions: fiveActions,
          },
        },
      },
      copy: selectCommandLineCopy(RU_I18N),
      dateTime: RU_I18N.dateTime,
    });

    expect(preview.conditional.summary).toBe("5 веток + ветка по умолчанию");
    expect(preview.rollbackByOffset.summary).toBe("Откат на 5 строк");
    expect(preview.showConfirmDialog.summary).toBe(
      "При подтверждении: 1 действие, при отмене: 5 действий",
    );
  });

  // 1, 2 and 5 take the Russian one, few and many forms; English rules would
  // pick one, other and other.
  it.each([
    [1, "1 исход"],
    [2, "2 исхода"],
    [5, "5 исходов"],
  ])(
    "follows the Russian plural rules for a random with %s outcome(s)",
    (outcomeCount, summary) => {
      const outcomes = Array.from({ length: outcomeCount }, () => ({
        weight: 1,
        actions: { nextLine: {} },
      }));
      const { preview } = selectActionsData({
        state: createInitialState(),
        props: {
          actions: {
            random: { distribution: { type: "weighted", outcomes } },
          },
        },
        copy: selectCommandLineCopy(RU_I18N),
        dateTime: RU_I18N.dateTime,
      });

      expect(preview.random.summary).toBe(summary);
      expect(preview.random.title).toBe(`Случайный выбор: ${summary}`);
    },
  );

  it("counts each side of a confirm dialog in English", () => {
    const { preview } = selectActionsData({
      state: createInitialState(),
      props: {
        actions: {
          showConfirmDialog: {
            confirmActions: { nextLine: {} },
            cancelActions: {},
          },
        },
      },
    });

    expect(preview.showConfirmDialog.summary).toBe(
      "Confirm: 1 action, Cancel: 0 actions",
    );
  });

  it("preserves and previews update variable actions", () => {
    const state = createInitialState();

    const { actions, preview } = selectActionsData({
      state,
      props: {
        actions: {
          updateVariable: {
            id: "updateVariable1",
            operations: [
              {
                variableId: "score",
                op: "increment",
                value: 2,
              },
            ],
          },
        },
      },
    });

    expect(actions.updateVariable).toEqual({
      id: "updateVariable1",
      operations: [
        {
          variableId: "score",
          op: "increment",
          value: 2,
        },
      ],
    });
    expect(preview.updateVariable).toEqual({
      summary: "score +2",
      operationCount: 1,
    });
  });

  it("preserves and previews explicit skip mode start and stop actions", () => {
    const state = createInitialState();

    const { actions, preview } = selectActionsData({
      state,
      props: {
        actions: {
          startSkipMode: {},
          stopSkipMode: {},
        },
      },
    });

    expect(actions.startSkipMode).toEqual({});
    expect(actions.stopSkipMode).toEqual({});
    expect(preview.startSkipMode).toEqual({});
    expect(preview.stopSkipMode).toEqual({});
  });

  it("preserves and previews conditional actions", () => {
    const state = createInitialState();
    const conditional = {
      branches: [
        {
          when: {
            gte: [{ var: "variables.trust" }, 70],
          },
          actions: {
            nextLine: {},
          },
        },
        {
          actions: {
            sectionTransition: {
              sceneId: "scene-2",
              sectionId: "section-2",
            },
          },
        },
      ],
    };

    const { actions, preview } = selectActionsData({
      state,
      props: {
        actions: {
          conditional,
        },
      },
    });

    expect(actions.conditional).toEqual(conditional);
    expect(preview.conditional).toEqual({
      branchCount: 2,
      summary: "1 branch + default",
      title: "Conditional: 1 branch + default",
    });
  });

  it("preserves and previews random actions", () => {
    const state = createInitialState();
    const random = {
      distribution: {
        type: "weighted",
        outcomes: [
          {
            weight: 70,
            actions: {
              nextLine: {},
              updateVariable: {
                id: "update-1",
                operations: [{ variableId: "variable-1", op: "set", value: 1 }],
              },
            },
          },
          {
            weight: 30,
            actions: {
              sectionTransition: {
                sceneId: "scene-2",
                sectionId: "section-2",
              },
            },
          },
        ],
      },
    };

    const { actions, preview } = selectActionsData({
      state,
      props: {
        actions: {
          random,
        },
      },
    });

    expect(actions.random).toEqual(random);
    expect(preview.random).toEqual({
      outcomeCount: 2,
      summary: "2 outcomes",
      title: "Random: 2 outcomes",
    });
  });

  it("titles a conditional and a random in Japanese", () => {
    const { preview } = selectActionsData({
      state: createInitialState(),
      props: {
        actions: {
          conditional: {
            branches: [{ actions: { nextLine: {} } }],
          },
          random: {
            distribution: {
              type: "weighted",
              outcomes: [
                { weight: 1, actions: { nextLine: {}, toggleAutoMode: {} } },
                { weight: 1, actions: { nextLine: {} } },
              ],
            },
          },
        },
      },
      copy: selectCommandLineCopy(JA_I18N),
      dateTime: JA_I18N.dateTime,
    });

    expect(Object.keys(preview.conditional)).not.toContain("actionsSummary");
    expect(Object.keys(preview.random)).not.toContain("actionsSummary");
    expect(preview.random.title).toBe("ランダム: 2件の結果");
  });

  it("keeps a random action in a form it cannot edit, with no outcomes", () => {
    const state = createInitialState();
    const random = {
      distribution: {
        type: "integer",
        min: 1,
        max: 6,
      },
      variableId: "variable-1",
    };

    const { actions, preview } = selectActionsData({
      state,
      props: {
        actions: {
          random,
        },
      },
    });

    expect(actions.random).toEqual(random);
    expect(preview.random).toEqual({
      outcomeCount: 0,
      summary: "0 outcomes",
      title: "Random: 0 outcomes",
    });
  });

  it("builds resetStoryAtSection preview labels from repository sections", () => {
    const state = createInitialState();

    setRepositoryState(
      { state },
      {
        repositoryState: {
          scenes: {
            items: {
              "scene-1": {
                id: "scene-1",
                type: "scene",
                name: "Opening",
                sections: {
                  items: {
                    "section-2": {
                      id: "section-2",
                      type: "section",
                      name: "Arrival",
                    },
                  },
                  tree: [{ id: "section-2" }],
                },
              },
            },
            tree: [{ id: "scene-1" }],
          },
        },
      },
    );

    const { actions, preview } = selectActionsData({
      state,
      props: {
        actions: {
          resetStoryAtSection: {
            sectionId: "section-2",
          },
        },
      },
    });

    expect(actions.resetStoryAtSection).toEqual({
      sectionId: "section-2",
    });
    expect(preview.resetStoryAtSection).toMatchObject({
      sectionId: "section-2",
      label: "Opening - Arrival",
    });
  });

  it("lists a section transition saved with only its section under that section's scene", () => {
    const state = createInitialState();

    setRepositoryState(
      { state },
      {
        repositoryState: {
          scenes: {
            items: {
              "scene-1": {
                id: "scene-1",
                type: "scene",
                name: "Opening",
                sections: {
                  items: {
                    "section-2": {
                      id: "section-2",
                      type: "section",
                      name: "Arrival",
                    },
                  },
                  tree: [{ id: "section-2" }],
                },
              },
            },
            tree: [{ id: "scene-1" }],
          },
        },
      },
    );
    const select = (currentSceneId) =>
      selectActionsData({
        state,
        props: {
          currentSceneId,
          actions: {
            sectionTransition: { sectionId: "section-2" },
          },
        },
      }).preview.sectionTransition;

    expect(select("scene-2")).toMatchObject({
      label: "Opening - Arrival",
    });
    expect(select("scene-1")).toMatchObject({ label: "Arrival" });
  });

  it("joins a scene and its section with the catalog's separator", () => {
    const state = createInitialState();
    setRepositoryState(
      { state },
      {
        repositoryState: {
          scenes: {
            items: {
              "scene-1": {
                id: "scene-1",
                type: "scene",
                name: "Opening",
                sections: {
                  items: {
                    "section-2": {
                      id: "section-2",
                      type: "section",
                      name: "Arrival",
                    },
                  },
                  tree: [{ id: "section-2" }],
                },
              },
            },
            tree: [{ id: "scene-1" }],
          },
        },
      },
    );
    const copy = selectCommandLineCopy(FR_I18N);

    const { preview } = selectActionsData({
      state,
      props: {
        currentSceneId: "scene-2",
        actions: {
          sectionTransition: { sceneId: "scene-1", sectionId: "section-2" },
          resetStoryAtSection: { sectionId: "section-2" },
        },
      },
      copy,
      dateTime: FR_I18N.dateTime,
    });

    expect(preview.sectionTransition.label).toBe("Opening\u00a0– Arrival");
    expect(preview.resetStoryAtSection.label).toBe("Opening\u00a0– Arrival");
  });

  it("preserves and previews screen transition actions", () => {
    const state = createInitialState();

    setRepositoryState(
      { state },
      {
        repositoryState: {
          animations: {
            items: {
              "screen-crossfade": {
                id: "screen-crossfade",
                type: "animation",
                name: "Screen Crossfade",
              },
            },
            tree: [{ id: "screen-crossfade" }],
          },
        },
      },
    );

    const { actions, preview } = selectActionsData({
      state,
      props: {
        actions: {
          screen: {
            animations: {
              resourceId: "screen-crossfade",
            },
          },
        },
      },
    });

    expect(actions.screen).toEqual({
      animations: {
        resourceId: "screen-crossfade",
      },
    });
    expect(preview.screen).toMatchObject({
      label: "Screen Crossfade",
    });
  });

  it("previews canonical BGM channels from their first clip", () => {
    const state = createInitialState();
    const bgm = {
      loop: true,
      volume: 75,
      sounds: [
        { id: "intro-clip", resourceId: "intro", startDelayMs: 0 },
        { id: "theme-clip", resourceId: "theme", startDelayMs: 2000 },
      ],
    };

    setRepositoryState(
      { state },
      {
        repositoryState: {
          sounds: {
            items: {
              intro: {
                id: "intro",
                type: "sound",
                name: "Intro",
              },
              theme: {
                id: "theme",
                type: "sound",
                name: "Theme",
              },
            },
            tree: [{ id: "intro" }, { id: "theme" }],
          },
        },
      },
    );

    const { actions, preview } = selectActionsData({
      state,
      props: {
        actions: { bgm },
        presentationState: { bgm },
      },
    });

    expect(actions.bgm).toEqual(bgm);
    expect(preview.bgm).toMatchObject({ id: "intro", name: "Intro" });
  });

  it("hides an authored empty BGM action from presentation state", () => {
    const state = createInitialState();
    const bgm = {
      interruption: "immediate",
      loop: true,
      volume: 75,
      sounds: [],
    };

    const { actions, preview } = selectActionsData({
      state,
      props: {
        actions: { bgm },
        presentationState: {
          bgm: {
            sounds: [{ id: "previous-clip", resourceId: "previous" }],
          },
        },
      },
    });

    expect(actions.bgm).toEqual(bgm);
    expect(preview.bgm).toBeUndefined();
  });

  it("preserves authored BGM fields over effective channel state", () => {
    const state = createInitialState();
    const audioEffects = {
      resourceId: "crossfade",
      playback: { speed: 1.5 },
    };

    const { actions } = selectActionsData({
      state,
      props: {
        actions: {
          bgm: {
            sounds: [{ id: "main", resourceId: "authored" }],
            volume: 100,
            audioEffects,
          },
        },
        presentationState: {
          bgm: {
            sounds: [{ id: "main", resourceId: "effective" }],
            volume: 60,
          },
        },
      },
    });

    expect(actions.bgm).toEqual({
      sounds: [{ id: "main", resourceId: "authored" }],
      volume: 100,
      audioEffects,
    });
  });

  it("fills BGM from an earlier line at the level its audio effect left", () => {
    const state = createInitialState();
    setRepositoryState(
      { state },
      {
        repositoryState: {
          sounds: {
            items: {
              theme: { id: "theme", type: "sound", name: "Theme" },
              rain: {
                id: "rain",
                type: "sound",
                name: "Rain",
                playbackRate: 0.5,
              },
            },
            tree: [{ id: "theme" }, { id: "rain" }],
          },
        },
      },
    );
    const presentationBgm = {
      loop: true,
      volume: 80,
      pan: 0.5,
      sounds: [
        { id: "theme-clip", resourceId: "theme", playbackRate: 1.2 },
        { id: "rain-clip", resourceId: "rain" },
      ],
      audioEffectMix: { volume: 25, pan: 0.75, playbackRate: 2 },
    };

    const { actions } = selectActionsData({
      state,
      props: {
        actions: {},
        presentationState: { bgm: presentationBgm },
      },
    });

    expect(actions.bgm).toEqual({
      loop: true,
      volume: 20,
      pan: 1.25,
      sounds: [
        { id: "theme-clip", resourceId: "theme", playbackRate: 2.4 },
        { id: "rain-clip", resourceId: "rain", playbackRate: 1 },
      ],
    });
    expect(presentationBgm.volume).toBe(80);
  });

  it("preserves an empty-object BGM action without a presentation item", () => {
    const state = createInitialState();

    const { actions, preview } = selectActionsData({
      state,
      props: {
        actions: { bgm: {} },
        presentationState: {
          bgm: {
            sounds: [{ id: "previous-clip", resourceId: "previous" }],
          },
        },
      },
    });

    expect(actions.bgm).toEqual({});
    expect(preview.bgm).toBeUndefined();
  });

  it("preserves and previews sounds across canonical SFX channels", () => {
    const state = createInitialState();
    const sfx = {
      channels: [
        {
          id: "Weather",
          volume: 75,
          sounds: [{ id: "rain-clip", resourceId: "rain" }],
        },
        {
          id: "UI",
          volume: 80,
          sounds: [{ id: "confirm-clip", resourceId: "confirm" }],
        },
      ],
    };

    setRepositoryState(
      { state },
      {
        repositoryState: {
          sounds: {
            items: {
              rain: {
                id: "rain",
                type: "sound",
                name: "Rain",
              },
              confirm: {
                id: "confirm",
                type: "sound",
                name: "Confirm",
              },
            },
            tree: [{ id: "rain" }, { id: "confirm" }],
          },
        },
      },
    );

    const { actions, preview } = selectActionsData({
      state,
      props: {
        actions: { sfx },
      },
    });

    expect(actions.sfx).toEqual(sfx);
    expect(preview.sfx).toEqual({ names: "Rain, Confirm" });
  });

  it("surfaces inherited persistent SFX channels from presentation state", () => {
    const state = createInitialState();
    const sfx = {
      channels: [
        {
          id: "Weather",
          applyMode: "persistent",
          sounds: [{ id: "rain-clip", resourceId: "rain" }],
        },
      ],
    };
    setRepositoryState(
      { state },
      {
        repositoryState: {
          sounds: {
            items: {
              rain: { id: "rain", type: "sound", name: "Rain" },
            },
          },
        },
      },
    );

    const { actions, preview } = selectActionsData({
      state,
      props: {
        actions: {},
        presentationState: { sfx },
      },
    });

    expect(actions.sfx).toEqual(sfx);
    expect(preview.sfx).toEqual({ names: "Rain" });
  });

  it("hides an authored SFX stop-all action from presentation state", () => {
    const state = createInitialState();
    const sfx = { channels: [] };

    const { actions, preview } = selectActionsData({
      state,
      props: {
        actionType: "presentation",
        actions: { sfx },
        presentationState: {
          sfx: {
            channels: [
              {
                id: "Weather",
                applyMode: "persistent",
                sounds: [{ id: "rain-clip", resourceId: "rain" }],
              },
            ],
          },
        },
      },
    });

    expect(actions.sfx).toEqual(sfx);
    expect(preview.sfx).toBeUndefined();
  });

  it("preserves and previews voice actions from repository voices", () => {
    const state = createInitialState();

    setRepositoryState(
      { state },
      {
        repositoryState: {
          voices: {
            items: {
              "voice-line-1": {
                id: "voice-line-1",
                type: "voice",
                name: "Aki Line 1",
                fileId: "file-voice-line-1",
              },
            },
            tree: [{ id: "voice-line-1" }],
          },
        },
      },
    );

    const { actions, preview } = selectActionsData({
      state,
      props: {
        actions: {
          voice: {
            resourceId: "voice-line-1",
            volume: 80,
          },
        },
      },
    });

    expect(actions.voice).toEqual({
      resourceId: "voice-line-1",
      volume: 80,
    });
    expect(preview.voice).toMatchObject({
      id: "voice-line-1",
      name: "Aki Line 1",
    });
  });

  it("previews legacy voice actions that reference a file id directly", () => {
    const state = createInitialState();

    setRepositoryState(
      { state },
      {
        repositoryState: {
          files: {
            items: {
              "file-voice-line-1": {
                id: "file-voice-line-1",
                name: "Aki Line 1.ogg",
                mimeType: "audio/ogg",
              },
            },
            tree: [{ id: "file-voice-line-1" }],
          },
        },
      },
    );

    const { actions, preview } = selectActionsData({
      state,
      props: {
        actions: {
          voice: {
            resourceId: "file-voice-line-1",
          },
        },
      },
    });

    expect(actions.voice).toEqual({
      resourceId: "file-voice-line-1",
    });
    expect(preview.voice).toMatchObject({
      id: "file-voice-line-1",
      name: "Aki Line 1.ogg",
      fileId: "file-voice-line-1",
    });
  });

  it("previews the first clip in a canonical Voice channel", () => {
    const state = createInitialState();

    setRepositoryState(
      { state },
      {
        repositoryState: {
          voices: {
            items: {
              "voice-line-1": {
                id: "voice-line-1",
                type: "voice",
                name: "Aki Line 1",
                fileId: "file-voice-line-1",
              },
            },
            tree: [{ id: "voice-line-1" }],
          },
        },
      },
    );

    const { actions, preview } = selectActionsData({
      state,
      props: {
        actions: {
          voice: {
            loop: false,
            volume: 80,
            sounds: [
              {
                id: "clip-1",
                resourceId: "voice-line-1",
                volume: 100,
                startDelayMs: 0,
              },
            ],
          },
        },
      },
    });

    expect(actions.voice.sounds).toHaveLength(1);
    expect(preview.voice).toMatchObject({
      id: "voice-line-1",
      name: "Aki Line 1",
    });
  });

  it("preserves and previews input form actions", () => {
    const state = createInitialState();
    const inputElements = {
      items: {
        nameInput: {
          id: "nameInput",
          type: "input",
          field: "name",
        },
      },
      tree: [{ id: "nameInput" }],
    };

    setRepositoryState(
      { state },
      {
        repositoryState: {
          layouts: {
            items: {
              "profile-form-layout": {
                id: "profile-form-layout",
                type: "layout",
                name: "Profile Form",
                layoutType: "input",
                elements: inputElements,
              },
            },
            tree: [{ id: "profile-form-layout" }],
          },
          variables: {
            items: {
              playerName: {
                id: "playerName",
                type: "variable",
                name: "Player Name",
                variableType: "string",
              },
            },
            tree: [{ id: "playerName" }],
          },
        },
      },
    );

    const form = {
      resourceId: "profile-form-layout",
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
    };

    const { actions, preview } = selectActionsData({
      state,
      props: {
        actions: {
          form,
        },
      },
    });
    const viewData = selectViewData({
      state,
      props: {
        actions: {
          form,
        },
      },
    });

    expect(actions.form).toEqual(form);
    expect(preview.form).toEqual({
      layout: expect.objectContaining({
        id: "profile-form-layout",
        name: "Profile Form",
      }),
      layoutName: "Profile Form",
      fields: [
        {
          field: "name",
          fieldLabel: "name",
          variableId: "playerName",
          variableName: "Player Name",
          summary: "name: Player Name",
        },
      ],
      fieldCount: 1,
      submitActionCount: 1,
    });
    expect(viewData.inputLayouts).toEqual([
      {
        id: "profile-form-layout",
        name: "Profile Form",
        layoutType: "input",
        parentId: null,
        folderLabel: undefined,
        elements: inputElements,
      },
    ]);
  });

  it("uses input layout field labels in the input action preview", () => {
    const state = createInitialState();

    setRepositoryState(
      { state },
      {
        repositoryState: {
          layouts: {
            items: {
              "profile-form-layout": {
                id: "profile-form-layout",
                type: "layout",
                name: "Profile Form",
                layoutType: "input",
                elements: {
                  items: {
                    nameInput: {
                      id: "nameInput",
                      type: "input",
                      field: "name",
                      name: "Name",
                    },
                    ageInput: {
                      id: "ageInput",
                      type: "input",
                      field: "age",
                      name: "Age",
                    },
                  },
                  tree: [{ id: "nameInput" }, { id: "ageInput" }],
                },
              },
            },
            tree: [{ id: "profile-form-layout" }],
          },
          variables: {
            items: {
              playerName: {
                id: "playerName",
                type: "variable",
                name: "fe",
                variableType: "string",
              },
              playerAge: {
                id: "playerAge",
                type: "variable",
                name: "age2",
                variableType: "string",
              },
            },
            tree: [{ id: "playerName" }, { id: "playerAge" }],
          },
        },
      },
    );

    const { preview } = selectActionsData({
      state,
      props: {
        actions: {
          form: {
            resourceId: "profile-form-layout",
            fields: {
              name: {
                variableId: "playerName",
              },
              age: {
                variableId: "playerAge",
              },
            },
          },
        },
      },
    });

    expect(preview.form.fields).toEqual([
      expect.objectContaining({
        field: "name",
        fieldLabel: "Name",
        variableName: "fe",
        summary: "Name: fe",
      }),
      expect.objectContaining({
        field: "age",
        fieldLabel: "Age",
        variableName: "age2",
        summary: "Age: age2",
      }),
    ]);
  });

  it("previews screen actions that only set opacity or blur", () => {
    const state = createInitialState();

    const { actions, preview } = selectActionsData({
      state,
      props: {
        actions: {
          screen: {
            opacity: 0.5,
            blur: {
              x: 6,
              y: 9,
              quality: 3,
              kernelSize: 9,
              repeatEdgePixels: true,
            },
          },
        },
      },
    });

    expect(actions.screen).toEqual({
      opacity: 0.5,
      blur: {
        x: 6,
        y: 9,
        quality: 3,
        kernelSize: 9,
        repeatEdgePixels: true,
      },
    });
    expect(preview.screen).toMatchObject({
      label: "Screen",
    });
  });

  it("previews screen blur clear actions", () => {
    const state = createInitialState();

    const { actions, preview } = selectActionsData({
      state,
      props: {
        actions: {
          screen: {
            blur: null,
          },
        },
      },
    });

    expect(actions.screen).toEqual({
      blur: null,
    });
    expect(preview.screen).toMatchObject({
      label: "Screen",
    });
  });

  it("previews background appearance-only actions against current background", () => {
    const state = createInitialState();

    setRepositoryState(
      { state },
      {
        repositoryState: {
          images: {
            items: {
              "bg-school": {
                id: "bg-school",
                type: "image",
                name: "School",
                fileId: "file-school",
              },
            },
            tree: [{ id: "bg-school" }],
          },
        },
      },
    );

    const { actions, preview } = selectActionsData({
      state,
      props: {
        actions: {
          background: {
            blur: null,
          },
        },
        presentationState: {
          background: {
            resourceId: "bg-school",
          },
        },
      },
    });

    expect(actions.background).toEqual({
      resourceId: "bg-school",
      blur: null,
    });
    expect(preview.background).toMatchObject({
      id: "bg-school",
      name: "School",
      type: "image",
    });
  });

  it("previews spritesheet backgrounds and visuals with their selected animations", () => {
    const state = createInitialState();
    const atlas = {
      frames: {
        "idle-0": {
          frame: { x: 0, y: 0, w: 64, h: 64 },
        },
      },
    };
    const animation = {
      frames: ["idle-0"],
      fps: 12,
    };

    setRepositoryState(
      { state },
      {
        repositoryState: {
          spritesheets: {
            items: {
              "hero-sheet": {
                id: "hero-sheet",
                type: "spritesheet",
                name: "Hero",
                fileId: "file-hero-sheet",
                jsonData: atlas,
                animations: { idle: animation },
              },
            },
            tree: [{ id: "hero-sheet" }],
          },
        },
      },
    );

    const { actions, preview } = selectActionsData({
      state,
      props: {
        actions: {
          background: {
            blur: null,
          },
          visual: {
            items: [
              {
                resourceId: "hero-sheet",
                resourceType: "spritesheet",
                animationName: "idle",
              },
            ],
          },
        },
        presentationState: {
          background: {
            resourceId: "hero-sheet",
            animationName: "idle",
          },
        },
      },
    });

    expect(actions.background).toEqual({
      resourceId: "hero-sheet",
      animationName: "idle",
      blur: null,
    });
    expect(actions.visual).toEqual({
      items: [
        {
          resourceId: "hero-sheet",
          resourceType: "spritesheet",
          animationName: "idle",
        },
      ],
    });
    expect(preview.background).toMatchObject({
      id: "hero-sheet",
      name: "Hero / idle",
      type: "spritesheet",
      animationName: "idle",
      spritesheetFileId: "file-hero-sheet",
      spritesheetAtlas: atlas,
      spritesheetAnimation: animation,
      spritesheetPreviewKey: "hero-sheet::idle:file-hero-sheet",
    });
    expect(preview.visual.items[0]).toMatchObject({
      resourceId: "hero-sheet",
      resourceType: "spritesheet",
      animationName: "idle",
      spritesheetFileId: "file-hero-sheet",
      spritesheetAtlas: atlas,
      spritesheetAnimation: animation,
      spritesheetPreviewKey: "hero-sheet::idle:file-hero-sheet",
    });
  });

  it("previews particle visuals with their thumbnails", () => {
    const state = createInitialState();
    setRepositoryState(
      { state },
      {
        repositoryState: {
          particles: {
            items: {
              "snow-particle": {
                id: "snow-particle",
                type: "particle",
                name: "Snowfall",
                thumbnailFileId: "file-snowfall-thumbnail",
                modules: {},
              },
            },
            tree: [{ id: "snow-particle" }],
          },
        },
      },
    );

    const { preview } = selectActionsData({
      state,
      props: {
        actions: {
          visual: {
            items: [{ id: "snow-visual", resourceId: "snow-particle" }],
          },
        },
      },
    });

    expect(preview.visual.items[0]).toMatchObject({
      id: "snow-visual",
      resourceId: "snow-particle",
      resourceType: "particle",
      previewFileId: "file-snowfall-thumbnail",
    });
  });

  it("shows a visual saved as a layout by the first media its layout shows", () => {
    const state = createInitialState();
    setRepositoryState(
      { state },
      {
        repositoryState: {
          images: {
            items: {
              door: {
                id: "door",
                type: "image",
                name: "Door",
                fileId: "file-door",
                thumbnailFileId: "file-door-thumbnail",
              },
            },
            tree: [{ id: "door" }],
          },
        },
      },
    );

    const { preview } = selectActionsData({
      state,
      props: {
        actions: {
          visual: {
            items: [
              {
                id: "card",
                layout: {
                  layoutSchemaVersion: 2,
                  elements: {
                    items: {
                      title: { type: "text", text: "Hello" },
                      content: { type: "sprite", imageId: "door" },
                    },
                    tree: [{ id: "title" }, { id: "content" }],
                  },
                },
              },
            ],
          },
        },
      },
    });

    expect(preview.visual.items[0]).toMatchObject({
      id: "card",
      resourceType: "image",
      previewFileId: "file-door-thumbnail",
    });
  });

  it("uses effective presentation resources for partial background and visual actions", () => {
    const state = createInitialState();
    const atlas = {
      frames: {
        "storm-0": {
          frame: { x: 0, y: 0, w: 64, h: 64 },
        },
      },
    };
    const animation = {
      frames: ["storm-0"],
      fps: 12,
    };

    setRepositoryState(
      { state },
      {
        repositoryState: {
          spritesheets: {
            items: {
              "weather-sheet": {
                id: "weather-sheet",
                type: "spritesheet",
                name: "Weather",
                fileId: "file-weather-sheet",
                jsonData: atlas,
                animations: { storm: animation },
              },
            },
            tree: [{ id: "weather-sheet" }],
          },
        },
      },
    );

    const partialAnimationResult = selectActionsData({
      state,
      props: {
        actions: {
          background: {
            animationName: "storm",
          },
          visual: {
            items: [
              {
                id: "weather-visual",
                opacity: 0.5,
              },
            ],
          },
        },
        presentationState: {
          background: {
            resourceId: "weather-sheet",
            animationName: "storm",
          },
          visual: {
            items: [
              {
                id: "weather-visual",
                resourceId: "weather-sheet",
                resourceType: "spritesheet",
                animationName: "storm",
                opacity: 0.5,
              },
            ],
          },
        },
      },
    });

    expect(partialAnimationResult.actions.background).toEqual({
      resourceId: "weather-sheet",
      animationName: "storm",
    });
    expect(partialAnimationResult.preview.background).toMatchObject({
      id: "weather-sheet",
      type: "spritesheet",
      animationName: "storm",
      spritesheetAnimation: animation,
    });
    expect(partialAnimationResult.actions.visual.items[0]).toEqual({
      id: "weather-visual",
      resourceId: "weather-sheet",
      resourceType: "spritesheet",
      animationName: "storm",
      opacity: 0.5,
    });
    expect(partialAnimationResult.preview.visual.items[0]).toMatchObject({
      id: "weather-visual",
      resourceId: "weather-sheet",
      resourceType: "spritesheet",
      animationName: "storm",
      spritesheetAnimation: animation,
    });

    const colorOnlyResult = selectActionsData({
      state,
      props: {
        actions: {
          background: {
            colorId: "storm-tint",
          },
        },
        presentationState: {
          background: {
            resourceId: "weather-sheet",
            animationName: "storm",
            colorId: "storm-tint",
          },
        },
      },
    });

    expect(colorOnlyResult.actions.background).toEqual({
      resourceId: "weather-sheet",
      animationName: "storm",
      colorId: "storm-tint",
    });
    expect(colorOnlyResult.preview.background).toMatchObject({
      id: "weather-sheet",
      type: "spritesheet",
      animationName: "storm",
      spritesheetAnimation: animation,
      colorId: "storm-tint",
    });
  });

  it("includes custom character name and persist character labels in dialogue preview when a character is selected", () => {
    const state = createInitialState();

    setRepositoryState(
      { state },
      {
        repositoryState: {
          layouts: {
            items: {
              "dialogue-layout": {
                id: "dialogue-layout",
                type: "layout",
                name: "Main Dialogue",
                layoutType: "dialogue-adv",
              },
            },
            tree: [{ id: "dialogue-layout" }],
          },
        },
      },
    );

    const { actions, preview } = selectActionsData({
      state,
      props: {
        actions: {},
        presentationState: {
          dialogue: {
            ui: {
              resourceId: "dialogue-layout",
            },
            mode: "adv",
            characterId: "character-1",
            character: {
              name: "Boss",
            },
            persistCharacter: true,
          },
        },
      },
    });

    expect(actions.dialogue).toEqual({
      ui: {
        resourceId: "dialogue-layout",
      },
      mode: "adv",
      characterId: "character-1",
      character: {
        name: "Boss",
      },
      persistCharacter: true,
    });
    expect(preview.dialogue).toMatchObject({
      name: "Main Dialogue",
      modeLabel: "ADV",
      customCharacterNameLabel: "Name: Boss",
      persistCharacterLabel: "Persist Speaker",
    });
  });

  it("prefers raw dialogue actions over presentation state when reopening the editor", () => {
    const state = createInitialState();

    setRepositoryState(
      { state },
      {
        repositoryState: {
          characters: {
            items: {
              "sprite-character": {
                id: "sprite-character",
                type: "character",
                name: "Portrait",
                sprites: {
                  items: {
                    "sprite-body": {
                      id: "sprite-body",
                      type: "image",
                      name: "Body",
                      fileId: "file-body",
                    },
                  },
                  tree: [{ id: "sprite-body" }],
                },
              },
            },
            tree: [{ id: "sprite-character" }],
          },
          layouts: {
            items: {
              "dialogue-layout": {
                id: "dialogue-layout",
                type: "layout",
                name: "Main Dialogue",
                layoutType: "dialogue-adv",
              },
            },
            tree: [{ id: "dialogue-layout" }],
          },
        },
      },
    );

    const { actions, preview } = selectActionsData({
      state,
      props: {
        actions: {
          dialogue: {
            ui: {
              resourceId: "dialogue-layout",
            },
            mode: "adv",
            characterId: "character-1",
            character: {
              sprite: {
                transformId: "portrait-left",
                items: [{ id: "body", resourceId: "sprite-body" }],
              },
            },
          },
        },
        presentationState: {
          dialogue: {
            ui: {
              resourceId: "dialogue-layout",
            },
            mode: "adv",
            characterId: "character-1",
          },
        },
      },
    });

    expect(actions.dialogue.character.sprite).toEqual({
      transformId: "portrait-left",
      items: [{ id: "body", resourceId: "sprite-body" }],
    });
    expect(preview.dialogue).toMatchObject({
      name: "Main Dialogue",
      hasSpritePreview: true,
      spritePreviewLayers: [
        {
          kind: "image",
          itemId: "sprite-body",
          fileId: "file-body",
          previewKey: "image:sprite-body:file-body",
        },
      ],
    });
  });

  it("uses final presentation dialogue for presentation state preview", () => {
    const state = createInitialState();

    setRepositoryState(
      { state },
      {
        repositoryState: {
          characters: {
            items: {
              "character-1": {
                id: "character-1",
                type: "character",
                name: "Aki",
                sprites: {
                  items: {
                    "sprite-body": {
                      id: "sprite-body",
                      type: "image",
                      name: "Body",
                      fileId: "file-body",
                    },
                  },
                  tree: [{ id: "sprite-body" }],
                },
              },
            },
            tree: [{ id: "character-1" }],
          },
          layouts: {
            items: {
              "dialogue-layout": {
                id: "dialogue-layout",
                type: "layout",
                name: "Main Dialogue",
                layoutType: "dialogue-adv",
              },
            },
            tree: [{ id: "dialogue-layout" }],
          },
        },
      },
    );

    const { actions, preview } = selectActionsData({
      state,
      props: {
        actionType: "presentation",
        actions: {
          dialogue: {
            append: true,
            content: [{ text: "Continued text" }],
          },
        },
        presentationState: {
          dialogue: {
            ui: {
              resourceId: "dialogue-layout",
            },
            mode: "adv",
            characterId: "character-1",
            character: {
              sprite: {
                items: [{ id: "body", resourceId: "sprite-body" }],
              },
            },
            content: [{ text: "Inherited layout text" }],
          },
        },
      },
    });

    expect(actions.dialogue).toEqual({
      ui: {
        resourceId: "dialogue-layout",
      },
      mode: "adv",
      characterId: "character-1",
      character: {
        sprite: {
          items: [{ id: "body", resourceId: "sprite-body" }],
        },
      },
      content: [{ text: "Inherited layout text" }],
    });
    expect(preview.dialogue).toMatchObject({
      name: "Main Dialogue",
      modeLabel: "ADV",
      appendLabel: "append",
      hasSpritePreview: true,
      spritePreviewLayers: [
        {
          kind: "image",
          itemId: "sprite-body",
          fileId: "file-body",
          previewKey: "image:sprite-body:file-body",
        },
      ],
    });
  });

  it("omits cleared dialogue from the presentation state preview", () => {
    const state = createInitialState();

    const { actions, preview } = selectActionsData({
      state,
      props: {
        actionType: "presentation",
        actions: {
          dialogue: {
            clear: true,
          },
        },
        presentationState: {
          dialogue: {
            clear: true,
          },
        },
      },
    });

    expect(actions.dialogue).toBeUndefined();
    expect(preview.dialogue).toBeUndefined();
  });

  it("keeps cleared dialogue hidden after its content is edited", () => {
    const state = createInitialState();

    setRepositoryState(
      { state },
      {
        repositoryState: {
          layouts: {
            items: {
              "dialogue-layout": {
                id: "dialogue-layout",
                type: "layout",
                name: "Main Dialogue",
                layoutType: "dialogue-adv",
              },
            },
            tree: [{ id: "dialogue-layout" }],
          },
        },
      },
    );

    updateActions(
      { state },
      {
        dialogue: {
          content: [{ text: "Edited after deletion" }],
        },
      },
    );
    setAuthoredDialogueWasCleared(
      { state },
      { authoredDialogueWasCleared: true },
    );

    const { actions, preview } = selectViewData({
      state,
      props: {
        actionType: "presentation",
        actions: {},
        presentationState: {
          dialogue: {
            ui: {
              resourceId: "dialogue-layout",
            },
            mode: "adv",
            content: [{ text: "Edited after deletion" }],
          },
        },
      },
    });

    expect(actions.dialogue).toBeUndefined();
    expect(preview.dialogue).toBeUndefined();
  });

  it("omits layout-less dialogue from the presentation state preview", () => {
    const state = createInitialState();

    const { actions, preview } = selectActionsData({
      state,
      props: {
        actionType: "presentation",
        actions: {},
        presentationState: {
          dialogue: {
            mode: "adv",
            content: [{ text: "Deleted dialogue" }],
          },
        },
      },
    });

    expect(actions.dialogue).toBeUndefined();
    expect(preview.dialogue).toBeUndefined();
  });

  it("renders dialogue editor props from current component action state", () => {
    const state = createInitialState();

    setRepositoryState(
      { state },
      {
        repositoryState: {
          layouts: {
            items: {
              "dialogue-layout": {
                id: "dialogue-layout",
                type: "layout",
                name: "Main Dialogue",
                layoutType: "dialogue-adv",
              },
            },
            tree: [{ id: "dialogue-layout" }],
          },
        },
      },
    );
    updateActions(
      { state },
      {
        dialogue: {
          ui: {
            resourceId: "dialogue-layout",
          },
          mode: "adv",
          characterId: "character-1",
          character: {
            sprite: {
              transformId: "portrait-left",
              items: [{ id: "body", resourceId: "sprite-body" }],
            },
          },
        },
      },
    );

    const viewData = selectViewData({
      state,
      props: {
        actions: {},
        presentationState: {
          dialogue: {
            ui: {
              resourceId: "dialogue-layout",
            },
            mode: "adv",
            characterId: "character-1",
          },
        },
      },
    });

    expect(viewData.actions.dialogue.character.sprite).toEqual({
      transformId: "portrait-left",
      items: [{ id: "body", resourceId: "sprite-body" }],
    });
  });

  it("includes the persist character label for custom character names without a selected character", () => {
    const state = createInitialState();

    setRepositoryState(
      { state },
      {
        repositoryState: {
          layouts: {
            items: {
              "dialogue-layout": {
                id: "dialogue-layout",
                type: "layout",
                name: "Main Dialogue",
                layoutType: "dialogue-adv",
              },
            },
            tree: [{ id: "dialogue-layout" }],
          },
        },
      },
    );

    const { preview } = selectActionsData({
      state,
      props: {
        actions: {},
        presentationState: {
          dialogue: {
            ui: {
              resourceId: "dialogue-layout",
            },
            mode: "adv",
            character: {
              name: "Boss",
            },
            persistCharacter: true,
          },
        },
      },
    });

    expect(preview.dialogue).toMatchObject({
      name: "Main Dialogue",
      modeLabel: "ADV",
      customCharacterNameLabel: "Name: Boss",
      persistCharacterLabel: "Persist Speaker",
    });
  });

  it("builds stacked sprite previews for multipart characters", () => {
    const state = createInitialState();

    setRepositoryState(
      { state },
      {
        repositoryState: {
          characters: {
            items: {
              "character-1": {
                id: "character-1",
                type: "character",
                name: "Aki",
                sprites: {
                  items: {
                    "sprite-body": {
                      id: "sprite-body",
                      type: "image",
                      name: "Body",
                      fileId: "file-body",
                    },
                    "sprite-face": {
                      id: "sprite-face",
                      type: "image",
                      name: "Face",
                      fileId: "file-face",
                    },
                  },
                  tree: [{ id: "sprite-body" }, { id: "sprite-face" }],
                },
              },
            },
            tree: [{ id: "character-1" }],
          },
        },
      },
    );

    const { preview } = selectActionsData({
      state,
      props: {
        actions: {},
        presentationState: {
          character: {
            items: [
              {
                id: "character-1",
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
        },
      },
    });

    expect(preview.character).toEqual([
      {
        id: "character-1",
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
        name: "Aki",
        spriteFileIds: ["file-body", "file-face"],
        spritePreviewBr: "none",
        spritePreviewLayers: [
          {
            kind: "image",
            itemId: "sprite-body",
            fileId: "file-body",
            previewKey: "image:sprite-body:file-body",
          },
          {
            kind: "image",
            itemId: "sprite-face",
            fileId: "file-face",
            previewKey: "image:sprite-face:file-face",
          },
        ],
        hasSpritePreview: true,
      },
    ]);
  });

  it("builds spritesheet sprite preview layers for character action previews", () => {
    const state = createInitialState();
    const atlas = {
      frames: {
        idle0: {
          frame: { x: 0, y: 0, w: 64, h: 64 },
        },
        idle1: {
          frame: { x: 64, y: 0, w: 64, h: 64 },
        },
      },
    };
    const animation = {
      frames: [0, 1],
      fps: 12,
      loop: true,
    };

    setRepositoryState(
      { state },
      {
        repositoryState: {
          characters: {
            items: {
              "character-1": {
                id: "character-1",
                type: "character",
                name: "Aki",
                sprites: {
                  items: {
                    "sprite-idle": {
                      id: "sprite-idle",
                      type: "spritesheet",
                      name: "Idle",
                      fileId: "file-idle",
                      jsonData: atlas,
                      animations: {
                        idle: animation,
                      },
                    },
                  },
                  tree: [{ id: "sprite-idle" }],
                },
              },
            },
            tree: [{ id: "character-1" }],
          },
        },
      },
    );

    const { preview } = selectActionsData({
      state,
      props: {
        actions: {},
        presentationState: {
          character: {
            items: [
              {
                id: "character-1",
                sprites: [
                  {
                    id: "body",
                    resourceId: "sprite-idle",
                  },
                ],
              },
            ],
          },
        },
      },
    });

    expect(preview.character[0]).toMatchObject({
      id: "character-1",
      name: "Aki",
      spriteFileIds: ["file-idle"],
      spritePreviewBr: "none",
      hasSpritePreview: true,
      spritePreviewLayers: [
        {
          kind: "spritesheet",
          itemId: "sprite-idle",
          fileId: "file-idle",
          atlas,
          animation,
          animationName: "idle",
          previewKey: "spritesheet:sprite-idle:file-idle:idle:0,1:12",
        },
      ],
    });
  });

  it("exposes default and scene-editor dialog surface options", () => {
    const defaultViewData = selectViewData({
      state: createInitialState(),
      props: {},
    });
    const sceneViewData = selectViewData({
      state: createInitialState(),
      props: {
        dialogVariant: "scene-editor-left",
        dialogPanelWidth: "calc((100vw - 64px) / 2)",
      },
    });

    expect(defaultViewData.dialogVariant).toBe("default");
    expect(defaultViewData.actionsDialogPadding).toBe("none");
    expect(defaultViewData.actionsDialogPanelWidth).toBe("50vw");
    expect(sceneViewData.dialogVariant).toBe("scene-editor-left");
    expect(sceneViewData.actionsDialogPanelWidth).toBe(
      "calc((100vw - 64px) / 2)",
    );
  });

  it("passes mobile scene editor dialog bounds to the surface", () => {
    const state = createInitialState();
    setUiConfig({ state }, { uiConfig: { id: "touch" } });

    const viewData = selectViewData({
      state,
      props: {
        dialogVariant: "scene-editor-mobile",
        dialogPanelTop: "min(56.25vw, 50vh)",
        dialogPanelBottom: "0px",
      },
    });

    expect(viewData.dialogVariant).toBe("scene-editor-mobile");
    expect(viewData.actionsDialogPanelTop).toBe("min(56.25vw, 50vh)");
    expect(viewData.actionsDialogPanelBottom).toBe("0px");
  });

  it("keeps action dialog padding removed after changing modes", () => {
    const state = createInitialState();
    setMode({ state }, { mode: "dialogue" });

    const viewData = selectViewData({ state, props: {} });

    expect(viewData.actionsDialogPadding).toBe("none");
  });

  it("uses slot-relative dialog width in touch mode", () => {
    const state = createInitialState();
    setUiConfig({ state }, { uiConfig: { id: "touch" } });

    const viewData = selectViewData({
      state,
      props: {},
    });

    expect(viewData.actionsDialogWidth).toBe("100%");
    expect(viewData.actionsDialogHeight).toBe("min(56dvh, 480px)");
    expect(viewData.actionsDialogCompact).toBe(true);
    expect(viewData.actionsDialogPanelWidth).toBe("100vw");
  });

  it("can hide the embedded close button for inline selected action lists", () => {
    const defaultViewData = selectViewData({
      state: createInitialState(),
      props: {
        actionType: "system",
      },
    });
    const inlineViewData = selectViewData({
      state: createInitialState(),
      props: {
        actionType: "system",
        showEmbeddedClose: false,
      },
    });
    const stringFalseViewData = selectViewData({
      state: createInitialState(),
      props: {
        actionType: "system",
        showEmbeddedClose: "false",
      },
    });

    expect(defaultViewData.showEmbeddedClose).toBe(true);
    expect(inlineViewData.showEmbeddedClose).toBe(false);
    expect(stringFalseViewData.showEmbeddedClose).toBe(false);
  });

  it("exposes allowed modes for constrained action choosers", () => {
    const viewData = selectViewData({
      state: createInitialState(),
      props: {
        allowedModes: ["sectionTransition", "", 42, "updateVariable"],
      },
    });

    expect(viewData.allowedModes).toEqual([
      "sectionTransition",
      "updateVariable",
    ]);
  });
});

describe("section transition reset previews", () => {
  it("opens the section transition editor for legacy reset rows", () => {
    const state = createInitialState();
    setMode({ state }, { mode: "resetStoryAtSection" });
    expect(state.mode).toBe("sectionTransition");
  });

  it.each([false, true])(
    "keeps the same target summary regardless of reset (%s)",
    (resetStory) => {
      const state = createInitialState();
      setRepositoryState(
        { state },
        {
          repositoryState: {
            scenes: {
              items: {
                "scene-1": {
                  name: "Scene One",
                  sections: { items: { "section-1": { name: "Section One" } } },
                },
              },
            },
          },
        },
      );
      const copy = selectCommandLineCopy(FR_I18N);
      const { preview } = selectActionsData({
        state,
        copy,
        props: {
          actions: {
            sectionTransition: {
              sceneId: "scene-1",
              sectionId: "section-1",
              resetStory,
            },
          },
        },
      });
      expect(preview.sectionTransition.label).toBe(
        "Scene One\u00a0– Section One",
      );
    },
  );
});
