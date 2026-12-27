export const assetItems = [
  {
    id: "images",
    name: "Images",
    path: "/project/images",
  },
  {
    id: "sounds",
    name: "Sounds",
    path: "/project/sounds",
  },
  {
    id: "videos",
    name: "Videos",
    path: "/project/videos",
  },
  {
    id: "characters",
    name: "Characters",
    path: "/project/characters",
  },
  {
    id: "transforms",
    name: "Transforms",
    path: "/project/transforms",
  },
];

export const animatedAssetItems = [
  {
    id: "animations",
    name: "Animations",
    path: "/project/animations",
  },
  {
    id: "audioEffects",
    name: "Audio Effects",
    path: "/project/audio-effects",
  },
  {
    id: "particles",
    name: "Particles",
    path: "/project/particles",
  },
  {
    id: "spritesheets",
    name: "Spritesheets",
    path: "/project/spritesheets",
  },
];

export const userInterfaceItems = [
  {
    id: "colors",
    name: "Colors",
    path: "/project/colors",
  },
  {
    id: "fonts",
    name: "Fonts",
    path: "/project/fonts",
  },
  {
    id: "textStyles",
    name: "Text Styles",
    path: "/project/text-styles",
  },
  {
    id: "layouts",
    name: "Layouts",
    path: "/project/layouts",
  },
];

export const systemConfigItems = [
  {
    id: "variables",
    name: "Variables",
    path: "/project/variables",
  },
  {
    id: "controls",
    name: "Controls",
    path: "/project/controls",
  },
];

const settingsItems = [
  {
    id: "about",
    name: "About",
    path: "/project/about",
  },
  {
    id: "config",
    name: "Config",
    path: "/project/config",
  },
  {
    id: "news",
    name: "News",
    path: "/project/news",
  },
  {
    id: "tutorials",
    name: "Tutorials",
    path: "/project/tutorials",
  },
  // {
  //   id: "user",
  //   name: "User",
  //   path: "/project/user",
  // },
];

const releaseItems = [
  {
    id: "versions",
    name: "Versions",
    path: "/project/releases/versions",
  },
  {
    id: "platformDetails",
    name: "Platform Details",
    path: "/project/releases/platform-details",
  },
  {
    id: "webServer",
    name: "Web Server",
    path: "/project/releases/web-server",
  },
  {
    id: "assetPacks",
    name: "Asset Packs",
    path: "/project/asset-packs",
  },
];

// Map sub-resource IDs to their parent resource IDs for menu highlighting
const resourceParentMapping = {
  "character-sprites": "characters",
  "layout-editor": "layouts",
  "animation-editor": "animations",
  "audio-effects-editor": "audioEffects",
  "transform-editor": "transforms",
  "particle-editor": "particles",
  "spritesheet-editor": "spritesheets",
  "text-style-editor": "textStyles",
  "asset-pack-editor": "assetPacks",
};

const resourceCategoryNames = {
  assets: {
    label: "Assets",
    resources: assetItems,
  },
  animatedAssets: {
    label: "Animated Assets",
    resources: animatedAssetItems,
  },
  userInterface: {
    label: "User Interface",
    resources: userInterfaceItems,
  },
  systemConfig: {
    label: "System",
    resources: systemConfigItems,
  },
  settings: {
    label: "Settings",
    resources: settingsItems,
  },
  releases: {
    label: "Releases",
    resources: releaseItems,
  },
};

export const createInitialState = () => ({ assetPackageEnabled: false });

export const setAssetPackageEnabled = ({ state }, { enabled }) => {
  state.assetPackageEnabled = enabled;
};

const getResourceTypesCopy = (i18n = {}) => i18n.resourceTypes ?? {};

const EMPTY_CATEGORY = Object.freeze({
  label: "",
  resources: [],
});

const getCategoryConfig = (resourceCategory) =>
  resourceCategoryNames[resourceCategory] || EMPTY_CATEGORY;

export const selectResourceItem = ({ state = {}, props }, id) => {
  if (id === "assetPacks" && !state.assetPackageEnabled) {
    return undefined;
  }
  const { resourceCategory } = props;
  const categoryConfig = getCategoryConfig(resourceCategory);
  return categoryConfig.resources.find((item) => item.id === id);
};

export const selectViewData = ({ state = {}, props, i18n }) => {
  const { resourceCategory, selectedResourceId } = props;
  const copy = getResourceTypesCopy(i18n);
  const categoryConfig = getCategoryConfig(resourceCategory);

  // Get the actual resource ID to highlight (use parent mapping if exists)
  const actualSelectedId =
    resourceParentMapping[selectedResourceId] || selectedResourceId;

  const resourceItems = categoryConfig.resources.filter(
    (item) =>
      (!item.hidden || item.id === actualSelectedId) &&
      (item.id !== "assetPacks" || state.assetPackageEnabled),
  );

  const items = resourceItems.map((item) => {
    const isSelected = actualSelectedId === item.id;
    return {
      id: item.id,
      name: copy[item.id] ?? item.name,
      path: item.path,
      bgc: isSelected ? "mu" : "bg",
    };
  });

  return {
    label: copy[`${resourceCategory}Label`] ?? categoryConfig.label,
    items,
  };
};
