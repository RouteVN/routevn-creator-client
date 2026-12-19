import {
  clampSliderValue,
  isSliderPopoverSubmitKey,
  isSliderValueUnset,
  stepSliderValue,
  toSliderPresetMenuItems,
} from "../../internal/ui/sliderPopover.js";
import { getInlineStartX } from "../../internal/textDirection.js";
import { IMAGE_SCALE_SLIDER_FIELD } from "./imageScaleField.store.js";

// The preview opens at the field's scale.
export const handleValueClick = (deps) => {
  const { props, render, store } = deps;
  store.openPreview({ value: props.value ?? 1 });
  render();
};

export const handleValueKeyDown = (deps, payload) => {
  const { _event } = payload;
  if (_event.key !== "Enter" && _event.key !== " ") {
    return;
  }

  _event.preventDefault();
  handleValueClick(deps, payload);
};

// Every change shows in the preview as it happens, kept within the field's
// bounds. An emptied number shows nothing new, so the last scale stays.
const previewScale = (deps, value) => {
  const { render, store } = deps;
  if (isSliderValueUnset(value)) {
    return;
  }

  store.setPreviewValue({
    value: clampSliderValue({ field: IMAGE_SCALE_SLIDER_FIELD, value }),
  });
  render();
};

export const handleFormInput = (deps, payload) => {
  previewScale(deps, payload._event.detail.values.value);
};

export const handleFormChange = (deps, payload) => {
  previewScale(deps, payload._event.detail.values.value);
};

// A scale the controls set themselves goes into the form in place, since
// rebuilding the form would replace a step button that is held.
const showScale = (deps, value) => {
  const { refs } = deps;
  previewScale(deps, value);
  refs.form.setValues({ values: { value } });
};

export const handlePresetsButtonClick = async (deps, payload) => {
  const { appService, store } = deps;
  const rect = payload._event.currentTarget.getBoundingClientRect();
  const result = await appService.showDropdownMenu({
    items: toSliderPresetMenuItems(store.selectScalePresets()),
    x: getInlineStartX(rect, appService.getDocumentDirection()),
    y: rect.bottom,
    place: "bs",
  });

  const value = Number(result?.item?.key);
  if (!Number.isFinite(value)) {
    return;
  }
  showScale(deps, value);
};

// Held, a step button keeps stepping.
export const handleStepPress = (deps, payload) => {
  const { store } = deps;
  const delta = Number(payload._event.currentTarget.dataset.delta);
  showScale(
    deps,
    stepSliderValue({
      field: IMAGE_SCALE_SLIDER_FIELD,
      value: store.selectPreviewValue(),
      delta,
    }),
  );
};

// Submit and Enter change the scale to the form's, kept within the field's
// bounds: Enter submits before the number input clamps what was typed. An
// emptied number submits the scale the preview shows.
const submitScale = (deps) => {
  const { dispatchEvent, refs, render, store } = deps;
  const typedValue = refs.form.getValues().value;
  const value = clampSliderValue({
    field: IMAGE_SCALE_SLIDER_FIELD,
    value: isSliderValueUnset(typedValue)
      ? store.selectPreviewValue()
      : typedValue,
  });
  store.closePreview();
  render();
  dispatchEvent(new CustomEvent("value-change", { detail: { value } }));
};

export const handleSubmitClick = (deps) => {
  submitScale(deps);
};

export const handleFormKeyDown = (deps, payload) => {
  const { _event } = payload;
  if (!isSliderPopoverSubmitKey(_event)) {
    return;
  }

  _event.preventDefault();
  submitScale(deps);
};

const cancelPreview = (deps) => {
  const { render, store } = deps;
  if (!store.selectPreviewOpen()) {
    return;
  }

  store.closePreview();
  render();
};

export const handleCancelClick = (deps) => {
  cancelPreview(deps);
};

// Escape closes the preview, and only the preview: the edit dialog it opened
// from stays open.
export const handlePreviewDialogClose = (deps, payload) => {
  payload._event.stopPropagation();
  cancelPreview(deps);
};

// A click beside the canvas and the controls closes the preview.
export const handleOverlayClick = (deps, payload) => {
  const { _event } = payload;
  if (_event.target !== _event.currentTarget) {
    return;
  }

  cancelPreview(deps);
};
