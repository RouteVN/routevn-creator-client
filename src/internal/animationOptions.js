import {
  toFolderedItems,
  toFolderSectionOptions,
} from "./folderSectionOptions.js";
import { getAnimationType } from "./animationPlayback.js";

export const getAnimationResourceType = getAnimationType;

export const getTransitionAnimationOptions = (
  animations = {},
  selectedAnimationId,
) => {
  const options = toFolderSectionOptions(
    toFolderedItems(animations).filter(
      (item) =>
        item.type === "animation" &&
        getAnimationResourceType(item) === "transition",
    ),
    (item) => ({
      value: item.id,
      label: item.name,
    }),
  );

  if (
    selectedAnimationId &&
    !options.some((option) => option.value === selectedAnimationId)
  ) {
    options.unshift({
      value: selectedAnimationId,
      label: `Missing animation (${selectedAnimationId})`,
    });
  }

  return options;
};
