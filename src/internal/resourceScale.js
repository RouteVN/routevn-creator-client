// An image, a character sprite, a video or a spritesheet can carry a scale of
// its own, such as 0.5 for a picture made at twice the size it shows at.
// Route Engine draws the resource at its width and height times that scale,
// unless the element that shows it has a size of its own.
export const RESOURCE_SCALE_FIELDS = Object.freeze(["scaleX", "scaleY"]);

const scaleSide = (side, scale) =>
  side === undefined ? undefined : Number(side) * (scale ?? 1);

// The size a resource draws at: `size`, by default the resource's own width
// and height, times the resource's scale. A side the size lacks stays
// undefined.
export const getScaledResourceSize = (resource = {}, size = resource) => ({
  width: scaleSide(size.width, resource.scaleX),
  height: scaleSide(size.height, resource.scaleY),
});
