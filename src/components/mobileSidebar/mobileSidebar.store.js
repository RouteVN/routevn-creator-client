import { toFlatItems } from "../../internal/project/tree.js";

const assetItems = [
  {
    id: "images",
    label: "Images",
    path: "/project/images",
    icon: "image",
  },
  {
    id: "sounds",
    label: "Sounds",
    path: "/project/sounds",
    icon: "audio",
  },
  {
    id: "videos",
    label: "Videos",
    path: "/project/videos",
    icon: "video",
  },
  {
    id: "characters",
    label: "Characters",
    path: "/project/characters",
    icon: "character",
  },
  {
    id: "transforms",
    label: "Transforms",
    path: "/project/transforms",
    icon: "transition",
  },
];

const animatedAssetItems = [
  {
    id: "animations",
    label: "Animations",
    path: "/project/animations",
    icon: "animation",
  },
  {
    id: "audioEffects",
    label: "Audio Effects",
    path: "/project/audio-effects",
    icon: "audioEffects",
  },
  {
    id: "particles",
    label: "Particles",
    path: "/project/particles",
    icon: "particles",
  },
  {
    id: "spritesheets",
    label: "Spritesheets",
    path: "/project/spritesheets",
    icon: "spritesheets",
  },
];

const userInterfaceItems = [
  {
    id: "colors",
    label: "Colors",
    path: "/project/colors",
    icon: "color",
  },
  {
    id: "fonts",
    label: "Fonts",
    path: "/project/fonts",
    icon: "font",
  },
  {
    id: "text-styles",
    resourceTypeKey: "textStyles",
    label: "Text Styles",
    path: "/project/text-styles",
    icon: "typography",
  },
  {
    id: "layouts",
    label: "Layouts",
    path: "/project/layouts",
    icon: "layout",
  },
];

const systemItems = [
  {
    id: "variables",
    label: "Variables",
    path: "/project/variables",
    icon: "variable",
  },
  {
    id: "controls",
    label: "Controls",
    path: "/project/controls",
    icon: "sliders",
  },
];

const releaseItems = [
  {
    id: "versions",
    label: "Versions",
    path: "/project/releases/versions",
    icon: "rocket",
  },
  {
    id: "platformDetails",
    label: "Platform Details",
    path: "/project/releases/platform-details",
    icon: "info",
  },
  {
    id: "assetPacks",
    label: "Asset Packs",
    path: "/project/asset-packs",
    icon: "folder",
  },
];

const settingsItems = [
  {
    id: "project",
    label: "Project",
    path: "/project",
    icon: "home",
  },
  {
    id: "about",
    label: "About",
    path: "/project/about",
    icon: "info",
  },
  {
    id: "config",
    label: "Config",
    path: "/project/config",
    icon: "settings",
  },
  {
    id: "news",
    label: "News",
    path: "/project/news",
    icon: "bell",
  },
  {
    id: "tutorials",
    label: "Tutorials",
    path: "/project/tutorials",
    icon: "play-circle",
  },
];

const assetsSections = [
  {
    id: "assets",
    titleKey: "assetsTitle",
    label: "Assets",
    items: assetItems,
  },
  {
    id: "animated-assets",
    titleKey: "animatedAssetsTitle",
    label: "Animated Assets",
    items: animatedAssetItems,
  },
  {
    id: "user-interface",
    titleKey: "userInterfaceTitle",
    label: "User Interface",
    items: userInterfaceItems,
  },
  {
    id: "system",
    titleKey: "systemTitle",
    label: "System",
    items: systemItems,
  },
];

const releaseSections = [
  {
    id: "release",
    titleKey: "releaseTitle",
    label: "Release",
    items: releaseItems,
  },
];

const settingsSections = [
  {
    id: "settings",
    titleKey: "settingsTitle",
    label: "Settings",
    items: settingsItems,
  },
];

const sectionsByVariant = {
  assets: assetsSections,
  release: releaseSections,
  settings: settingsSections,
};

const resourceParentMapping = {
  "animation-editor": "animations",
  "asset-packs": "assetPacks",
  "asset-pack-editor": "assetPacks",
  "audio-effects-editor": "audioEffects",
  "character-sprites": "characters",
  "layout-editor": "layouts",
  releases: "versions",
  "transform-editor": "transforms",
  "particle-editor": "particles",
  "spritesheet-editor": "spritesheets",
  "text-style-editor": "text-styles",
};

export const createInitialState = () => ({
  assetPackageEnabled: false,
  scenesData: { tree: [], items: {} },
  recentSceneIds: [],
  currentPath: "",
  currentSceneId: undefined,
});

// The app closes the sheet that holds this sidebar on every route change, so
// the route read when it mounts stays current while it is open.
export const setCurrentLocation = ({ state }, { path, sceneId } = {}) => {
  state.currentPath = path ?? "";
  state.currentSceneId = sceneId;
};

export const setScenesData = ({ state }, { scenesData } = {}) => {
  state.scenesData = scenesData ?? { tree: [], items: {} };
};

export const setAssetPackageEnabled = ({ state }, { enabled }) => {
  state.assetPackageEnabled = enabled;
};

export const setRecentSceneIds = ({ state }, { sceneIds } = {}) => {
  state.recentSceneIds = Array.isArray(sceneIds)
    ? sceneIds.filter(Boolean)
    : [];
};

const buildSceneMapSections = (state) => {
  const sceneItemsById = new Map(
    toFlatItems(state.scenesData)
      .filter((item) => item.type === "scene")
      .map((item) => [item.id, item]),
  );
  const recentSceneItems = state.recentSceneIds
    .map((sceneId) => sceneItemsById.get(sceneId))
    .filter(Boolean)
    .map((item) => ({
      id: `scene:${item.id}`,
      label: item.name ?? "Scene",
      path: "/project/scene-editor",
      payload: { s: item.id },
      clearPayloadKeys: ["sceneId", "sectionId"],
      icon: "scene",
    }));

  const sections = [
    {
      id: "scene-map",
      titleKey: "sceneMapTitle",
      label: "Scene Map",
      items: [
        {
          id: "scene-map",
          labelKey: "sceneMapTitle",
          label: "Scene Map",
          path: "/project/scenes",
          clearPayloadKeys: ["s", "sceneId", "sectionId"],
          icon: "script",
        },
      ],
    },
  ];

  if (recentSceneItems.length > 0) {
    sections.push({
      id: "recently-visited",
      titleKey: "recentlyVisitedTitle",
      label: "Recently Visited",
      items: recentSceneItems,
    });
  }

  return sections;
};

const getSectionsByVariant = (state) => ({
  ...sectionsByVariant,
  "scene-map": buildSceneMapSections(state),
});

const getNavigationItems = (state) =>
  Object.values(getSectionsByVariant(state))
    .flat()
    .flatMap((section) => section.items)
    .filter(
      (item) =>
        !item.hidden && (item.id !== "assetPacks" || state.assetPackageEnabled),
    );

const selectCurrentResourceId = (state) => {
  const match = state.currentPath.match(/^\/project\/([^/?]+)/);
  if (!match) {
    return undefined;
  }

  if (match[1] === "releases") {
    const releaseMatch = state.currentPath.match(
      /^\/project\/releases\/([^/?]+)/,
    );
    const releaseResourceId =
      releaseMatch?.[1] ?? resourceParentMapping.releases;
    return releaseResourceId === "platform-details"
      ? "platformDetails"
      : releaseResourceId;
  }

  if (match[1] === "scenes") {
    return "scene-map";
  }

  if (match[1] === "scene-editor") {
    return state.currentSceneId ? `scene:${state.currentSceneId}` : undefined;
  }

  return resourceParentMapping[match[1]] ?? match[1];
};

export const selectItemById = ({ state }, { itemId } = {}) => {
  return getNavigationItems(state).find((item) => item.id === itemId);
};

export const selectViewData = ({ state, props = {}, i18n }) => {
  const variant = props.variant ?? "assets";
  const sections = getSectionsByVariant(state)[variant] ?? assetsSections;
  const selectedResourceId = selectCurrentResourceId(state);
  const resourceTypesCopy = i18n?.resourceTypes ?? {};
  const sidebarCopy = i18n?.sidebarPage ?? {};
  const viewSections = sections.map((section) => ({
    ...section,
    label: sidebarCopy[section.titleKey] ?? section.label,
    items: section.items
      .filter(
        (item) =>
          !item.hidden &&
          (item.id !== "assetPacks" || state.assetPackageEnabled),
      )
      .map((item) => ({
        ...item,
        label:
          (item.labelKey
            ? sidebarCopy[item.labelKey]
            : resourceTypesCopy[item.resourceTypeKey ?? item.id]) ?? item.label,
        bgc: item.id === selectedResourceId ? "ac" : "bg",
      })),
  }));

  return {
    w: props.w ?? "f",
    h: props.h ?? "f",
    sections: viewSections,
  };
};
