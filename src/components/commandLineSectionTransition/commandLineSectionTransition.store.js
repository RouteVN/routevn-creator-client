import { toFlatItems } from "../../internal/project/tree.js";
import {
  toFolderedItems,
  toFolderSectionOptions,
} from "../../internal/folderSectionOptions.js";
import { getTransitionAnimationOptions } from "../../internal/animationOptions.js";
import {
  normalizeAnimationPlaybackContinuity,
  normalizeAnimationPlaybackSpeed,
} from "../../internal/animationPlayback.js";
import {
  localizeCommandLineBreadcrumb,
  localizeCommandLineForm,
  localizeCommandLineText,
  selectCommandLineCopy,
} from "../../internal/ui/sceneEditor/commandLineCopy.js";

const form = {
  fields: [
    {
      type: "row",
      fields: [
        {
          name: "sceneId",
          type: "select",
          label: "Scene",
          description: "",
          required: false,
          placeholder: "Choose a scene",
          options: "${sceneOptions}",
        },
        {
          name: "sectionId",
          type: "select",
          label: "Section",
          description: "",
          required: false,
          placeholder: "Choose a section",
          options: "${sectionOptions}",
        },
      ],
    },
    {
      name: "resetStory",
      type: "segmented-control",
      label: "Reset playthrough",
      tooltip: {
        content:
          "Start a new playthrough from this section. Playthrough variables return to their defaults, and the player can't roll back past this point.",
      },
      clearable: false,
      options: [
        { value: false, label: "No" },
        { value: true, label: "Yes" },
      ],
    },
    {
      name: "transitionAnimationId",
      type: "select",
      label: "Animation",
      description: "",
      required: false,
      clearable: true,
      placeholder: "Animation",
      options: "${transitionAnimationOptions}",
    },
    {
      $when: "transitionAnimationId",
      type: "row",
      fields: [
        {
          name: "playbackSpeed",
          label: "Playback Speed",
          type: "slider-with-input",
          min: 0.1,
          max: 3,
          step: 0.1,
          required: true,
        },
        {
          name: "playbackContinuity",
          label: "Continuity",
          type: "segmented-control",
          clearable: false,
          options: [
            { value: "render", label: "Single Line" },
            { value: "persistent", label: "Persistent" },
          ],
        },
      ],
    },
  ],
  actions: {
    layout: "",
    buttons: [],
  },
};

export const createInitialState = () => ({
  mode: "current",
  initiated: false,
  scenes: { items: {}, tree: [] },
  animations: { items: {}, tree: [] },
  formValues: { resetStory: false },
});

export const setMode = ({ state }, { mode } = {}) => {
  state.mode = mode;
};

export const setInitiated = ({ state }, _payload = {}) => {
  state.initiated = true;
};

export const setScenes = ({ state }, { scenes } = {}) => {
  state.scenes = scenes;
};

export const setAnimations = ({ state }, { animations } = {}) => {
  state.animations = animations ?? { items: {}, tree: [] };
};

export const setFormValues = ({ state }, values = {}) => {
  state.formValues = {
    ...values,
    resetStory: values.resetStory ?? false,
    playbackSpeed: normalizeAnimationPlaybackSpeed(values.playbackSpeed),
    playbackContinuity: normalizeAnimationPlaybackContinuity(
      values.playbackContinuity,
    ),
  };
};

export const selectSubmitData = ({ state }) => ({
  formValues: state.formValues,
  scenes: state.scenes,
});

export const selectViewData = ({ state, props, i18n }) => {
  const copy = selectCommandLineCopy(i18n);
  const allScenes = toFolderedItems(state.scenes).filter(
    (item) => item.type === "scene",
  );
  // The scene is set when the dialog opens; a cleared scene lists no sections.
  const selectedSceneId = state.formValues?.sceneId;
  const selectedAnimationId =
    state.formValues?.transitionAnimationId ??
    props?.sectionTransition?.screen?.animations?.resourceId;

  const currentScene = allScenes.find((item) => item.id === selectedSceneId);
  const currentSceneSections = currentScene?.sections
    ? toFlatItems(currentScene?.sections)
    : [];

  let breadcrumb = [
    {
      id: "actions",
      label: "Actions",
      click: true,
    },
    {
      label: "Section Transition",
    },
  ];

  const sceneOptions = toFolderSectionOptions(allScenes, (scene) => ({
    value: scene.id,
    label: scene.name,
  }));

  let sectionOptions = [];

  if (selectedSceneId) {
    if (selectedSceneId === props?.currentSceneId) {
      sectionOptions = currentSceneSections.map((section) => ({
        value: section.id,
        label: section.name,
      }));
    } else {
      const selectedScene = allScenes.find(
        (scene) => scene.id === selectedSceneId,
      );
      if (selectedScene && selectedScene.sections) {
        const sceneSections = toFlatItems(selectedScene.sections);
        sectionOptions = sceneSections.map((section) => ({
          value: section.id,
          label: section.name,
        }));
      }
    }
  }

  const context = {
    sceneOptions,
    sectionOptions,
    transitionAnimationOptions: getTransitionAnimationOptions(
      state.animations,
      selectedAnimationId,
    ),
  };

  return {
    submitButtonLabel: localizeCommandLineText("Submit", copy),
    initiated: state.initiated,
    mode: state.mode,
    breadcrumb: localizeCommandLineBreadcrumb(breadcrumb, copy),
    form: localizeCommandLineForm(form, copy),
    formKey: selectedAnimationId ?? "no-animation",
    context,
    defaultValues: state.formValues,
  };
};
