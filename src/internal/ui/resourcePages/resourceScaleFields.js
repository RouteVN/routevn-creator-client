import { formatDimensions, formatNumber } from "../../dates.js";
import { RESOURCE_SCALE_FIELDS } from "../../resourceScale.js";

export const RESOURCE_SCALE_SLOT = "scale-slot";

// The edit dialog's Scale, which resizes both sides alike. It is a slot: its
// field shows the scale and edits it in a preview, outside the form.
export const createResourceScaleSlotField = (copy) => ({
  type: "slot",
  slot: RESOURCE_SCALE_SLOT,
  label: copy.scaleLabel,
});

// The scale the dialog starts at: the resource's width scale, 1 when it has
// none.
export const getResourceScale = (item) => item?.scaleX ?? 1;

// The image the Scale preview draws: a file replaced in the dialog, or the
// resource's own.
export const getResourceScalePreviewImage = ({ item, uploadResult } = {}) => ({
  fileId: uploadResult?.fileId ?? item?.fileId,
  width: uploadResult?.dimensions?.width ?? item?.width,
  height: uploadResult?.dimensions?.height ?? item?.height,
});

// The scale part of an update from the dialog. A scale left as the dialog
// started sends nothing. A changed one gives both sides the new scale,
// sending only the sides that change; a scale of 1 is sent as null, which
// clears the stored scale.
export const createResourceScaleUpdate = ({ scale, item } = {}) => {
  const update = {};
  if (scale === getResourceScale(item)) {
    return update;
  }

  const nextScale = scale === 1 ? undefined : scale;
  for (const field of RESOURCE_SCALE_FIELDS) {
    if (nextScale !== item?.[field]) {
      update[field] = nextScale ?? null;
    }
  }

  return update;
};

// The detail panel's Scale row: one number, as the dialog sets it, or width
// × height for a resource whose sides were given different scales.
export const createResourceScaleDetailField = (item, copy, dateTime) => {
  const scaleX = item.scaleX ?? 1;
  const scaleY = item.scaleY ?? 1;

  return {
    type: "text",
    label: copy.scaleLabel,
    value:
      scaleX === scaleY
        ? formatNumber(scaleX, dateTime)
        : formatDimensions(scaleX, scaleY, dateTime),
  };
};
