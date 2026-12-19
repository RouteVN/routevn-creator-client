import { formatDimensions, formatNumber } from "../../internal/dates.js";
import { formatProjectResolutionAspectRatio } from "../../internal/projectResolution.js";
import {
  createImagePreviewImageWrapperStyle,
  IMAGE_PREVIEW_DISPLAY_MODE_CANVAS,
} from "../../internal/ui/resourcePages/imagePreviewOverlay.js";
import {
  getSliderRange,
  getSliderStepButtons,
} from "../../internal/ui/sliderPopover.js";

// A scale that opens the image on the project's canvas, at the size it draws
// at in the game, with a slider, step buttons and presets under it. The
// preview follows every change; Submit or Enter changes the scale, and Cancel,
// Escape or a click beside the canvas leave it as it was.
const SCALE_CONTROLS_SLOT = "scale-controls";
const APP_VIEWPORT_HEIGHT = "var(--rvn-app-viewport-height, 100vh)";
// Room under the canvas for the controls, and around it.
const CONTROLS_SPACE = "280px";
const SCALE_PRESETS = [0.25, 0.5, 0.75, 1, 1.5, 2];

// Steps of 0.01 and 0.1. The slider runs from 0.1 to 3, and a scale can be
// typed from 0.01 to 10.
export const IMAGE_SCALE_SLIDER_FIELD = Object.freeze({
  step: 0.01,
  fastStep: 0.1,
  min: 0.01,
  max: 10,
  range: Object.freeze({ min: 0.1, max: 3 }),
});

export const createInitialState = () => ({
  preview: { open: false, key: 0, value: 1 },
});

export const openPreview = ({ state }, { value } = {}) => {
  state.preview.open = true;
  state.preview.key += 1;
  state.preview.value = value;
};

export const closePreview = ({ state }) => {
  state.preview.open = false;
};

// The preview's scale as it moves, which its form keeps through a render.
export const setPreviewValue = ({ state }, { value } = {}) => {
  state.preview.value = value;
};

export const selectPreviewOpen = ({ state }) => state.preview.open;

export const selectPreviewValue = ({ state }) => state.preview.value;

export const selectScalePresets = ({ i18n }) =>
  SCALE_PRESETS.map((value) => ({
    label: formatNumber(value, i18n.dateTime),
    value,
  }));

const createFrameStyle = (projectResolution) => {
  const aspectRatio = formatProjectResolutionAspectRatio(projectResolution);

  return [
    `width: min(88vw, calc((${APP_VIEWPORT_HEIGHT} - ${CONTROLS_SPACE}) * (${aspectRatio})))`,
    `aspect-ratio: ${aspectRatio}`,
    "max-width: 88vw",
    "flex: 0 0 auto",
  ].join("; ");
};

export const selectViewData = ({ state, props, i18n }) => {
  const copy = i18n.imageScaleField;
  const { dateTime } = i18n;
  const field = IMAGE_SCALE_SLIDER_FIELD;
  const range = getSliderRange({ field });
  const image = props.image ?? {};
  const previewValue = state.preview.value;
  const hasSize = image.width > 0 && image.height > 0;

  return {
    label: props.label ?? "",
    valueText: formatNumber(props.value ?? 1, dateTime),
    previewOpen: state.preview.open,
    formKey: state.preview.key,
    form: {
      fields: [
        {
          name: "value",
          type: "slider-with-input",
          // Small, as the buttons in the row below are.
          s: "sm",
          min: range.min,
          max: range.max,
          sliderMin: range.sliderMin,
          sliderMax: range.sliderMax,
          step: range.step,
        },
        { type: "slot", slot: SCALE_CONTROLS_SLOT },
      ],
    },
    formDefaultValues: { value: previewValue },
    fileId: image.fileId,
    frameStyle: createFrameStyle(props.projectResolution),
    imageWrapperStyle: createImagePreviewImageWrapperStyle({
      image: {
        width: image.width,
        height: image.height,
        scaleX: previewValue,
        scaleY: previewValue,
      },
      displayMode: IMAGE_PREVIEW_DISPLAY_MODE_CANVAS,
      projectResolution: props.projectResolution,
    }),
    // The size the image draws at with the preview's scale.
    sizeText: hasSize
      ? formatDimensions(
          Math.round(image.width * previewValue),
          Math.round(image.height * previewValue),
          dateTime,
        )
      : "",
    presetsLabel: copy.presetsLabel,
    submitLabel: copy.submitLabel,
    cancelLabel: copy.cancelLabel,
    stepButtons: getSliderStepButtons({ field, copy, dateTime }),
  };
};
