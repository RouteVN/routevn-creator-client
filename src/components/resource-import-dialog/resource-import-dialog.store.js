import {
  CATEGORY_SECTIONS,
  initialCategories,
  stockedCategories,
  appliedCategories,
} from "../../internal/assetCategoryFilter.js";
import {
  formatI18nCopy,
  formatPluralCopy,
  selectPluralCopy,
} from "../../internal/ui/i18nCopy.js";
import { ASSET_CATEGORIES } from "../../internal/assetCategories.js";
import { USE_PACK_DEPENDENCY } from "../../internal/assetImportPlan.js";
import {
  formatCalendarDate,
  formatDimensions,
  formatList,
  formatNumber,
  formatPercent,
} from "../../internal/dates.js";
import { formatFileSize } from "../../internal/files.js";
import { generateId } from "../../internal/id.js";

const STORE_STEP = "store";
const PACK_STEP = "pack";
// A character's page, opened from its card on the pack page: its sprites,
// and the one picked shown large.
const CHARACTER_STEP = "character";
const CREATOR_STEP = "creator";
// Asks for a package's URL, for a dialog opened on the "url" source.
const URL_STEP = "url";
// A package from a file or a URL is being read, before its selection opens.
const LOADING_STEP = "loading";
const SELECTION_STEP = "selection";
const PROGRESS_STEP = "progress";

// What a dialog imports from: the asset store, a package ZIP file picked from
// this device, or a URL typed in the dialog. Each opens on its own step.
const STORE_SOURCE = "store";
const FIRST_STEP_BY_SOURCE = Object.freeze({
  [STORE_SOURCE]: STORE_STEP,
  zip: LOADING_STEP,
  url: URL_STEP,
});

const createCatalogState = ({ categories, searchText = "" } = {}) => ({
  status: "idle",
  categories,
  searchText,
  query: searchText.trim(),
  scrollTop: 0,
  packs: [],
  nextCursor: undefined,
  requestId: undefined,
  loadingMore: false,
  failedCursor: undefined,
});

const createCreatorState = () => ({
  status: "idle",
  id: undefined,
  requestId: undefined,
  profile: undefined,
  scrollTop: 0,
  nextCursor: undefined,
  error: undefined,
  packs: [],
});

const getResourceLabel = (resource, index, copy) =>
  resource.name || `${copy.resourceFallback ?? "Resource"} ${index + 1}`;

const hasPackageMetadata = (plan) =>
  ["name", "publisher", "source"].some((key) => plan?.package?.[key]);

const getIncludedResourceIndexes = ({ plan, values }) =>
  plan.resources
    .map((_resource, index) => index)
    .filter((index) => values[`resource_${index}_include`] === true);

const getRequiredDependencySourceIds = ({ plan, values }) => {
  const resourceBySourceId = new Map(
    plan.resources.map((resource) => [resource.sourceId, resource]),
  );
  const selectedSourceIds = new Set(
    getIncludedResourceIndexes({ plan, values }).map(
      (index) => plan.resources[index].sourceId,
    ),
  );
  const requiredSourceIds = new Set();
  const pendingSourceIds = [...selectedSourceIds];
  while (pendingSourceIds.length > 0) {
    const sourceId = pendingSourceIds.pop();
    const resource = resourceBySourceId.get(sourceId);
    for (const dependencySourceId of resource?.dependencySourceIds ?? []) {
      if (!requiredSourceIds.has(dependencySourceId)) {
        requiredSourceIds.add(dependencySourceId);
        pendingSourceIds.push(dependencySourceId);
      }
    }
  }
  return requiredSourceIds;
};

const getReviewResources = ({ plan, values }) => {
  const requiredSourceIds = getRequiredDependencySourceIds({ plan, values });
  return plan.resources.map((resource, resourceIndex) => {
    const selected = values[`resource_${resourceIndex}_include`] === true;
    return {
      resource,
      resourceIndex,
      selected,
      required: selected && requiredSourceIds.has(resource.sourceId),
    };
  });
};

const formatResourceType = (resourceType = "resource") => {
  const label = resourceType.replace(/([a-z])([A-Z])/g, "$1 $2");
  return `${label.charAt(0).toUpperCase()}${label.slice(1)}`;
};

const RESOURCE_TYPE_COPY_KEYS = Object.freeze({
  animations: "animationTypeLabel",
  audioEffects: "audioEffectTypeLabel",
  characters: "characterTypeLabel",
  colors: "colorTypeLabel",
  controls: "controlTypeLabel",
  fonts: "fontTypeLabel",
  images: "imageTypeLabel",
  layouts: "layoutTypeLabel",
  particles: "particleTypeLabel",
  sounds: "soundTypeLabel",
  spritesheets: "spritesheetTypeLabel",
  textStyles: "textStyleTypeLabel",
  transforms: "transformTypeLabel",
  variables: "variableTypeLabel",
  videos: "videoTypeLabel",
});

const getResourceTypeLabel = ({ resource, copy }) => {
  const copyKey = RESOURCE_TYPE_COPY_KEYS[resource.resourceType];
  return (
    copy[copyKey] ?? formatResourceType(resource.type ?? resource.resourceType)
  );
};

const createFallbackReviewSections = (resources) => {
  const sectionsByResourceType = new Map();
  for (const resource of resources) {
    let section = sectionsByResourceType.get(resource.resourceType);
    if (!section) {
      section = {
        resourceType: resource.resourceType,
        items: [{ kind: "resources", sourceIds: [], depth: 0 }],
      };
      sectionsByResourceType.set(resource.resourceType, section);
    }
    section.items[0].sourceIds.push(resource.sourceId);
  }
  return [...sectionsByResourceType.values()];
};

const sameName = (left, right) =>
  (left ?? "").trim().toLocaleLowerCase() ===
  (right ?? "").trim().toLocaleLowerCase();

const UNNAMED_LINK_COPY = Object.freeze({
  section: ["linkUnnamedSection", "Unnamed section"],
  scene: ["linkUnnamedScene", "Unnamed scene"],
  layout: ["linkUnnamedLayout", "Unnamed layout"],
});

const formatLinkLabel = ({ copy, kind, name, sceneName }) => {
  if (!name) {
    const [copyKey, fallback] = UNNAMED_LINK_COPY[kind];
    return copy[copyKey] ?? fallback;
  }
  return sceneName
    ? formatI18nCopy(copy.linkSectionLabel ?? "{scene} / {section}", {
        scene: sceneName,
        section: name,
      })
    : name;
};

// The project's sections, scenes or layouts a link can go to; a layout link
// offers the layouts of its layout's type.
const listLinkTargets = ({ link, projectTargets }) => {
  if (link.kind === "section") return projectTargets.sections;
  if (link.kind === "scene") return projectTargets.scenes;
  return (projectTargets.resourcesByType.layouts ?? []).filter(
    (layout) =>
      link.layoutType === undefined || layout.layoutType === link.layoutType,
  );
};

// The project's resources that can replace a dependency: those of its type,
// and for a layout, of its layout type.
const listReplacementTargets = ({ dependency, projectTargets }) =>
  (projectTargets.resourcesByType[dependency.resourceType] ?? []).filter(
    (resource) =>
      dependency.resourceType !== "layouts" ||
      resource.layoutType === dependency.data?.layoutType,
  );

// Where a dependency starts: the project's resource of the same name, so a
// pack imported again reuses what it brought before, else the pack's own.
const getDefaultReplacement = ({ dependency, projectTargets }) =>
  listReplacementTargets({ dependency, projectTargets }).find((resource) =>
    sameName(resource.name, dependency.name),
  )?.value ?? USE_PACK_DEPENDENCY;

// A select for each dependency the selection brings: the pack's own, added
// to a folder named after the pack, or one of the project's of the same type.
const createDependencyFields = ({ plan, values, copy, projectTargets }) => {
  if (!plan || (plan.dependencies ?? []).length === 0) return [];
  const importedSourceIds = new Set(
    listImportedResources({ plan, values }).map(
      (resource) => resource.sourceId,
    ),
  );
  return plan.dependencies.flatMap((dependency, index) => {
    if (!importedSourceIds.has(dependency.sourceId)) return [];
    const targets = listReplacementTargets({ dependency, projectTargets });
    return [
      {
        name: `dependency_${index}`,
        type: "select",
        label: dependency.name,
        description: getResourceTypeLabel({ resource: dependency, copy }),
        placeholder: copy.chooseOption ?? "Choose",
        required: {
          message:
            copy.dependencyRequired ?? "Choose the pack's or one of your own.",
        },
        searchable: targets.length > 8,
        options: [
          {
            value: USE_PACK_DEPENDENCY,
            label: copy.dependencyUsePacks ?? "Use the pack's",
          },
          ...targets.map(({ value, label }) => ({ value, label })),
        ],
      },
    ];
  });
};

// Where a link starts: the project's section of the same scene and section
// names, its scene or layout of the same name; else unset.
const getDefaultLinkTarget = ({ link, projectTargets }) => {
  const target = listLinkTargets({ link, projectTargets }).find(
    (option) =>
      sameName(option.name, link.name) &&
      (link.sceneName === undefined ||
        sameName(option.sceneName, link.sceneName)),
  );
  return target?.value ?? "";
};

// The resources a selection imports: the selected picks and the dependencies
// they bring.
const listImportedResources = ({ plan, values }) => {
  const picks = plan.resources.filter(
    (_resource, index) => values[`resource_${index}_include`] === true,
  );
  const dependencySourceIds = new Set(
    picks.flatMap((resource) => resource.packageDependencySourceIds ?? []),
  );
  return [
    ...picks,
    ...(plan.dependencies ?? []).filter((resource) =>
      dependencySourceIds.has(resource.sourceId),
    ),
  ];
};

// A select for each link the selection jumps through or opens, which must be
// chosen: where it goes in this project.
const createLinkFields = ({ plan, values, copy, dateTime, projectTargets }) => {
  if (!plan || (plan.links ?? []).length === 0) return [];
  const importedResources = listImportedResources({ plan, values });
  return plan.links.flatMap((link, index) => {
    const users = importedResources.filter((resource) =>
      (resource.linkIds ?? []).includes(link.id),
    );
    if (users.length === 0) return [];
    const targets = listLinkTargets({ link, projectTargets });
    return [
      {
        name: `link_${index}`,
        type: "select",
        label: formatLinkLabel({ copy, ...link }),
        description: formatI18nCopy(copy.linkUsedBy ?? "Used by {names}", {
          names: formatList(
            users.map((resource) => resource.name),
            dateTime,
          ),
        }),
        placeholder: copy.chooseOption ?? "Choose",
        required: {
          message: copy.linkRequired ?? "Choose where this goes.",
        },
        searchable: targets.length > 8,
        options: targets.map(({ value, label }) => ({ value, label })),
      },
    ];
  });
};

// The URL step's form: the package's URL, with what it may link to in the
// label's hint.
const urlForm = ({ copy }) => ({
  fields: [
    {
      name: "url",
      type: "input-text",
      label: copy.urlFieldLabel ?? "Package URL",
      tooltip: {
        content:
          copy.urlFieldHint ??
          "A link to an asset package zip file, or to its asset-package.json manifest. The link must use HTTPS.",
      },
      placeholder: "https://",
      required: {
        message: copy.urlRequired ?? "Enter the package URL.",
      },
    },
  ],
  actions: {
    buttons: [
      {
        id: "cancel",
        variant: "se",
        label: copy.urlCancelButton ?? "Cancel",
      },
      {
        id: "import-url",
        variant: "pr",
        label: copy.importButton ?? "Import",
        type: "submit",
        validate: true,
      },
    ],
  },
});

// The header names what the dialog imports from.
const getDialogTitle = ({ state, copy }) => {
  if (state.source === "zip") {
    return copy.importFromZipMenuItem ?? "Import from Zip File";
  }
  if (state.source === "url") {
    return copy.importFromUrlMenuItem ?? "Import from URL";
  }
  return copy.storeTitle ?? "Asset Store";
};

// The title and Back are in the selection-header slot, so they scroll with
// the resources and only Import stays in place. Story links follow the
// resources.
const selectionForm = ({ copy, dependencyFields = [], linkFields = [] }) => {
  return {
    fields: [
      { type: "slot", slot: "selection-header" },
      { type: "slot", slot: "selection-controls" },
      { type: "slot", slot: "resource-selection-grid" },
      ...(dependencyFields.length > 0
        ? [{ type: "slot", slot: "dependencies-header" }, ...dependencyFields]
        : []),
      ...(linkFields.length > 0
        ? [{ type: "slot", slot: "links-header" }, ...linkFields]
        : []),
    ],
    actions: {
      buttons: [
        {
          id: "import",
          variant: "pr",
          label: copy.importButton ?? "Import",
          validate: true,
        },
      ],
    },
  };
};

// Nothing starts selected: the creator picks what to import. Each dependency
// starts at the project's resource of the same name, else the pack's own.
// Each link starts at the project's section, scene or layout of the same
// name, if any, and must otherwise be chosen.
const createReviewValues = (plan, projectTargets) => {
  const values = {};
  plan.resources.forEach((resource, index) => {
    values[`resource_${index}_include`] = false;
    values[`resource_${index}_name`] = resource.name;
    values[`resource_${index}_description`] = resource.description ?? "";
  });
  (plan.dependencies ?? []).forEach((dependency, index) => {
    values[`dependency_${index}`] = getDefaultReplacement({
      dependency,
      projectTargets,
    });
  });
  (plan.links ?? []).forEach((link, index) => {
    values[`link_${index}`] = getDefaultLinkTarget({ link, projectTargets });
  });
  return values;
};

const createProjectTargets = () => ({
  sections: [],
  scenes: [],
  resourcesByType: {},
});

// The hint of a license summary line, in a tooltip by the question mark
// after the line's label while the pointer is on it or it has focus. It
// belongs to the pack page it opened on: whatever takes that page off the
// screen, covers it or closes the dialog closes the hint, so none is left
// over another page or shows again on the next one.
const createLicenseHintState = () => ({
  open: false,
  x: 0,
  y: 0,
  place: "t",
  content: "",
});

const closeLicenseHint = (state) => {
  state.licenseHint.open = false;
};

const closeCharacterPage = (state) => {
  state.characterSourceId = undefined;
  state.characterSpriteId = undefined;
  state.isCharacterSheetOpen = false;
  state.characterCollapsedGroupIds = [];
  state.packScrollTop = 0;
};

// A character's sprites, in the order its page lists them.
const listCharacterSprites = (resource) =>
  (resource?.spriteSections ?? []).flatMap((section) => section.sprites);

// The character page's group of the sprites outside a folder.
const ROOT_SPRITE_GROUP_ID = "_root";
const getSpriteGroupId = (section) => section.id ?? ROOT_SPRITE_GROUP_ID;

const findCharacterResource = (state) =>
  state.plan?.resources.find(
    (item) => item.sourceId === state.characterSourceId,
  );

export const createInitialState = () => ({
  // Tells this dialog's search events apart from another mounted dialog's.
  instanceId: generateId(),
  open: false,
  source: STORE_SOURCE,
  step: STORE_STEP,
  // What a package from a file or a URL is called when its manifest has no
  // name: the file's name, or the last part of the URL.
  sourceName: undefined,
  // The URL typed on the URL step, kept when the step shows again.
  urlValue: "",
  availableCategories: [],
  pendingCategories: undefined,
  categoryDraft: undefined,
  catalog: createCatalogState(),
  planPackId: undefined,
  pack: undefined,
  // The pack page loads in order: "details", then "assets", then "ready";
  // "failed" keeps what it has under the error.
  packStatus: "idle",
  // The pages Back returns to, the last one visited on top (see goBack).
  history: [],
  creator: createCreatorState(),
  // Folder groups collapsed on the pack page.
  collapsedPackGroupKeys: [],
  previewAssetSourceId: undefined,
  // The sound playing in the bar at the bottom of the pack page.
  playingSoundSourceId: undefined,
  // The character page's character, the sprite it shows large, and where
  // the pack page was scrolled to, which Back returns to.
  characterSourceId: undefined,
  characterSpriteId: undefined,
  // On phones, the picked sprite's details in a sheet over the page.
  isCharacterSheetOpen: false,
  // The character page's folder groups that are collapsed.
  characterCollapsedGroupIds: [],
  packScrollTop: 0,
  licenseHint: createLicenseHintState(),
  reviewValues: {},
  plan: undefined,
  // The project's sections, scenes and layouts a link can go to.
  projectTargets: createProjectTargets(),
  error: undefined,
  isBusy: false,
  operationId: undefined,
  progress: { phase: "downloading", completed: 0, total: 0 },
  formKey: 0,
});

export const syncFromProps = ({ state }, { props, reset = false } = {}) => {
  const wasOpen = state.open;
  state.open = props.open === true;
  closeLicenseHint(state);

  if (reset || (!wasOpen && state.open)) {
    state.source =
      FIRST_STEP_BY_SOURCE[props.source] === undefined
        ? STORE_SOURCE
        : props.source;
    state.step = FIRST_STEP_BY_SOURCE[state.source];
    state.sourceName = undefined;
    state.urlValue = "";
    state.availableCategories = [];
    state.pendingCategories = undefined;
    state.categoryDraft = undefined;
    state.catalog = createCatalogState({
      categories: initialCategories(props.storeContext),
    });
    state.planPackId = undefined;
    state.pack = undefined;
    state.packStatus = "idle";
    state.history = [];
    state.creator = createCreatorState();
    state.collapsedPackGroupKeys = [];
    state.previewAssetSourceId = undefined;
    state.playingSoundSourceId = undefined;
    closeCharacterPage(state);
    state.reviewValues = {};
    state.plan = undefined;
    state.projectTargets = createProjectTargets();
    state.error = undefined;
    state.isBusy = false;
    state.operationId = undefined;
    state.formKey += 1;
  }
};

export const endCatalogSession = ({ state }) => {
  state.history = [];
  state.catalog = createCatalogState();
  state.availableCategories = [];
  state.pendingCategories = undefined;
  state.categoryDraft = undefined;
};

// Invalidate the old page as soon as the input changes. Only the request
// waits for typing to settle.
export const setSearchText = ({ state }, { value } = {}) => {
  const { catalog } = state;
  if (value.trim() === catalog.query) {
    catalog.searchText = value;
    return;
  }
  state.catalog = createCatalogState({
    categories: catalog.categories,
    searchText: value,
  });
  state.catalog.status = "typing";
};

export const setCatalogCategories = ({ state }, { categories }) => {
  state.catalog = createCatalogState({
    categories,
    searchText: state.catalog.searchText,
  });
};

// Drops chosen categories the store has no packs in. The loaded packs match
// either way, so they stay.
export const setStockedCatalogCategories = ({ state }, { categories }) => {
  state.catalog.categories = categories;
};

export const setAvailableCategories = ({ state }, { ids }) => {
  const available = stockedCategories(ids);
  // A pending search can finish during editing. Keep the buttons stable
  // until the user applies or dismisses the draft.
  if (state.categoryDraft) state.pendingCategories = available;
  else state.availableCategories = available;
};

export const openCategoryPicker = ({ state }) => {
  const unrestricted =
    state.availableCategories.length === 1 ? [] : state.availableCategories;
  state.categoryDraft = [...(state.catalog.categories ?? unrestricted)];
};

export const closeCategoryPicker = ({ state }) => {
  state.categoryDraft = undefined;
  if (state.pendingCategories) {
    state.availableCategories = state.pendingCategories;
    state.pendingCategories = undefined;
  }
};

export const toggleAllCategories = ({ state }) => {
  state.categoryDraft =
    state.categoryDraft.length === state.availableCategories.length
      ? []
      : [...state.availableCategories];
};

export const toggleCategory = ({ state }, { category }) => {
  const draft = state.categoryDraft;
  const index = draft.indexOf(category);
  if (index === -1) draft.push(category);
  else draft.splice(index, 1);
};

// A first page replaces the list; a cursor appends the next page to it.
export const startCatalogLoad = ({ state }, { requestId, cursor } = {}) => {
  state.catalog.status = "loading";
  state.catalog.requestId = requestId;
  state.catalog.loadingMore = cursor !== undefined;
  state.catalog.failedCursor = undefined;
  if (cursor === undefined) {
    state.catalog.packs = [];
    state.catalog.nextCursor = undefined;
  }
};

// A pack can move across a page boundary while the list is being read.
const appendPacks = (packs, page) => {
  const seen = new Set(packs.map((pack) => pack.id));
  for (const pack of page) {
    if (seen.has(pack.id)) continue;
    seen.add(pack.id);
    packs.push(pack);
  }
};

export const setCatalogPage = ({ state }, { packs, nextCursor } = {}) => {
  state.catalog.status = "ready";
  state.catalog.requestId = undefined;
  state.catalog.loadingMore = false;
  appendPacks(state.catalog.packs, packs);
  state.catalog.nextCursor = nextCursor;
};

export const setCatalogError = ({ state }, { cursor } = {}) => {
  state.catalog.status = "error";
  state.catalog.requestId = undefined;
  state.catalog.loadingMore = false;
  state.catalog.failedCursor = cursor;
};

export const setCatalogScrollTop = ({ state }, { scrollTop }) => {
  state.catalog.scrollTop = scrollTop;
};

// A profile can lead to another pack. Keep the previous details and choices
// so Back can recreate its previews without keeping a second plan alive.
const pushHistory = (state) => {
  // A sound playing on the pack page stops when the page is left.
  state.playingSoundSourceId = undefined;
  const page = { step: state.step };
  if (state.step === PACK_STEP) {
    page.pack = state.pack;
    if (state.plan) page.reviewValues = state.reviewValues;
  }
  state.history.push(page);
};

const goBack = (state) => {
  state.playingSoundSourceId = undefined;
  const page = state.history.pop();
  state.step = page?.step ?? STORE_STEP;
  state.error = undefined;
};

// A pack opens at once from the store list or a creator page, with what its
// card shows; Back returns there. The pack's details then replace the card,
// with its description, version and last update, and the assets load last.
export const startOpeningPack = ({ state }, { operationId, pack } = {}) => {
  state.operationId = operationId;
  if (state.step !== PACK_STEP) pushHistory(state);
  state.step = PACK_STEP;
  state.pack = {
    id: pack.id,
    title: pack.title,
    coverUrl: pack.coverUrl,
    assetCounts: pack.assetCounts,
    assetCount: pack.assetCount,
    creator: pack.creator,
    description: [],
    releasedAt: pack.releasedAt,
  };
  state.packStatus = "details";
  state.plan = undefined;
  state.planPackId = undefined;
  state.reviewValues = {};
  state.previewAssetSourceId = undefined;
  closeCharacterPage(state);
  state.collapsedPackGroupKeys = [];
  state.error = undefined;
};

export const setPackDetails = ({ state }, { pack } = {}) => {
  state.pack = pack;
  state.packStatus = "assets";
};

// The page stays open with what it has, under the error.
export const setPackLoadError = ({ state }, { error } = {}) => {
  state.error = error;
  state.operationId = undefined;
  state.packStatus = "failed";
};

// A package from a file or a URL is read before anything of it shows.
export const startLoadingPackage = (
  { state },
  { operationId, sourceName, url } = {},
) => {
  state.step = LOADING_STEP;
  state.operationId = operationId;
  state.sourceName = sourceName;
  state.urlValue = url ?? state.urlValue;
  state.error = undefined;
};

// The URL step shows again with what was typed: under `error` when its
// package could not be read, or without one when reading it was cancelled.
export const openUrlStep = ({ state }, { error, url } = {}) => {
  state.step = URL_STEP;
  state.operationId = undefined;
  state.urlValue = url ?? state.urlValue;
  state.error = error;
  state.formKey += 1;
};

// A package from a file or a URL opens on its selection once it is read.
export const setPlan = ({ state }, { plan, projectTargets } = {}) => {
  state.plan = plan;
  state.projectTargets = projectTargets ?? createProjectTargets();
  state.previewAssetSourceId = undefined;
  state.reviewValues = createReviewValues(plan, state.projectTargets);
  state.step = SELECTION_STEP;
  state.isBusy = false;
  state.operationId = undefined;
  state.error = undefined;
  state.formKey += 1;
};

// The pack's assets, read from its manifest, finish the pack page. Import then
// opens the selection without another request. The step stays as it is, so
// a page the user moved on to, such as the creator's, stays open.
export const setPackPage = (
  { state },
  { plan, projectTargets, reviewValues } = {},
) => {
  state.plan = plan;
  state.projectTargets = projectTargets ?? createProjectTargets();
  state.planPackId = state.pack.id;
  state.reviewValues =
    reviewValues ?? createReviewValues(plan, state.projectTargets);
  state.operationId = undefined;
  state.packStatus = "ready";
  state.formKey += 1;
};

export const togglePackGroup = ({ state }, { key } = {}) => {
  const keys = state.collapsedPackGroupKeys;
  const index = keys.indexOf(key);
  if (index === -1) {
    keys.push(key);
  } else {
    keys.splice(index, 1);
  }
};

export const openAssetPreview = ({ state }, { sourceId } = {}) => {
  state.previewAssetSourceId = sourceId;
  closeLicenseHint(state);
};

export const showLicenseHint = ({ state }, { x, y, place, content } = {}) => {
  state.licenseHint.open = true;
  state.licenseHint.x = x;
  state.licenseHint.y = y;
  state.licenseHint.place = place;
  state.licenseHint.content = content;
};

export const hideLicenseHint = ({ state }) => {
  closeLicenseHint(state);
};

export const closeAssetPreview = ({ state }) => {
  state.previewAssetSourceId = undefined;
};

// A sound's card plays it in the bar at the bottom of the pack page, as on
// the Sounds page, instead of full screen; another sound's card plays that
// one in its place.
export const playPackSound = ({ state }, { sourceId } = {}) => {
  state.playingSoundSourceId = sourceId;
};

export const stopPackSound = ({ state }) => {
  state.playingSoundSourceId = undefined;
};

export const selectIsPackSoundPlaying = ({ state }) =>
  state.playingSoundSourceId !== undefined;

// A character's card opens its page, with its first sprite picked. Back
// returns to the pack page, scrolled to where it was.
export const openCharacterPage = (
  { state },
  { sourceId, packScrollTop } = {},
) => {
  const resource = state.plan.resources.find(
    (item) => item.sourceId === sourceId,
  );
  pushHistory(state);
  state.step = CHARACTER_STEP;
  state.characterSourceId = sourceId;
  state.characterSpriteId = listCharacterSprites(resource)[0]?.id;
  state.isCharacterSheetOpen = false;
  state.characterCollapsedGroupIds = [];
  state.packScrollTop = packScrollTop;
  closeLicenseHint(state);
  state.error = undefined;
};

// Picks a sprite, opening its folder's group if it was collapsed. On phones
// its details open in a sheet, as on the Images page.
export const showCharacterSprite = (
  { state },
  { spriteId, inSheet = false } = {},
) => {
  state.characterSpriteId = spriteId;
  state.isCharacterSheetOpen = inSheet;
  const section = findCharacterResource(state).spriteSections.find((item) =>
    item.sprites.some((sprite) => sprite.id === spriteId),
  );
  const groupId = getSpriteGroupId(section);
  state.characterCollapsedGroupIds = state.characterCollapsedGroupIds.filter(
    (id) => id !== groupId,
  );
};

export const closeCharacterSheet = ({ state }) => {
  state.isCharacterSheetOpen = false;
};

export const toggleCharacterGroup = ({ state }, { groupId } = {}) => {
  const collapsed = state.characterCollapsedGroupIds;
  state.characterCollapsedGroupIds = collapsed.includes(groupId)
    ? collapsed.filter((id) => id !== groupId)
    : [...collapsed, groupId];
};

export const returnFromCharacterPage = ({ state }) => {
  goBack(state);
};

export const reopenPackPage = ({ state }) => {
  pushHistory(state);
  state.step = PACK_STEP;
  state.error = undefined;
};

// The dialog lets go of the open pack's plan, and of a pack still loading:
// the user left it without importing it.
export const clearPlan = ({ state }) => {
  state.operationId = undefined;
  state.plan = undefined;
  state.planPackId = undefined;
  state.reviewValues = {};
  state.previewAssetSourceId = undefined;
  state.playingSoundSourceId = undefined;
  closeCharacterPage(state);
};

export const returnFromPackPage = ({ state }) => {
  if (!state.plan) {
    state.pack = undefined;
    state.packStatus = "idle";
  }
  closeLicenseHint(state);
  goBack(state);
};

// The creator page opens from a pack page or, for a creator already loaded,
// again from wherever it was left.
export const startCreatorLoad = (
  { state },
  { requestId, creatorId, cursor } = {},
) => {
  if (state.step !== CREATOR_STEP) pushHistory(state);
  state.step = CREATOR_STEP;
  closeLicenseHint(state);
  state.error = undefined;
  if (!cursor) {
    state.creator = createCreatorState();
    state.creator.status = "loading";
    state.creator.id = creatorId;
  }
  state.creator.error = undefined;
  state.creator.requestId = requestId;
};

export const setCreatorScrollTop = ({ state }, { scrollTop }) => {
  state.creator.scrollTop = scrollTop;
};

export const cancelCreatorLoad = ({ state }) => {
  state.creator.requestId = undefined;
};

export const reopenCreatorPage = ({ state }) => {
  pushHistory(state);
  state.step = CREATOR_STEP;
  closeLicenseHint(state);
  state.error = undefined;
};

export const setCreatorPage = (
  { state },
  { profile, packs, nextCursor } = {},
) => {
  const { creator } = state;
  if (!creator.nextCursor) {
    creator.profile = profile;
    creator.packs = [];
  }
  appendPacks(creator.packs, packs);
  creator.status = "ready";
  creator.nextCursor = nextCursor;
  if (!nextCursor) creator.requestId = undefined;
};

export const setCreatorError = ({ state }, { error } = {}) => {
  if (!state.creator.nextCursor) state.creator.status = "error";
  state.creator.requestId = undefined;
  state.creator.error = error;
};

export const returnFromCreatorPage = ({ state }) => {
  goBack(state);
};

export const openStoreStep = ({ state }) => {
  state.step = STORE_STEP;
  state.error = undefined;
};

export const openPackStep = ({ state }) => {
  state.step = PACK_STEP;
  state.error = undefined;
  state.formKey += 1;
};

export const reopenLoadedPlan = ({ state }) => {
  if (!state.plan) return;
  state.playingSoundSourceId = undefined;
  state.step = SELECTION_STEP;
  closeLicenseHint(state);
  state.error = undefined;
  state.formKey += 1;
};

export const saveReviewValues = ({ state }, { values } = {}) => {
  for (const [key, value] of Object.entries(values ?? {})) {
    state.reviewValues[key] = value;
  }
};

export const setResourceSelected = ({ state }, { sourceId, selected } = {}) => {
  const resourceIndexBySourceId = new Map(
    state.plan.resources.map((item, index) => [item.sourceId, index]),
  );
  const resource = state.plan.resources[resourceIndexBySourceId.get(sourceId)];
  if (selected !== true) {
    const dependentSourceIdsByDependencySourceId = new Map();
    for (const item of state.plan.resources) {
      for (const dependencySourceId of item.dependencySourceIds ?? []) {
        const dependentSourceIds =
          dependentSourceIdsByDependencySourceId.get(dependencySourceId) ?? [];
        dependentSourceIds.push(item.sourceId);
        dependentSourceIdsByDependencySourceId.set(
          dependencySourceId,
          dependentSourceIds,
        );
      }
    }

    const pendingSourceIds = [resource.sourceId];
    const deselectedSourceIds = new Set();
    while (pendingSourceIds.length > 0) {
      const sourceId = pendingSourceIds.pop();
      if (deselectedSourceIds.has(sourceId)) continue;
      deselectedSourceIds.add(sourceId);
      const index = resourceIndexBySourceId.get(sourceId);
      if (index === undefined) continue;
      state.reviewValues[`resource_${index}_include`] = false;
      for (const dependentSourceId of dependentSourceIdsByDependencySourceId.get(
        sourceId,
      ) ?? []) {
        const dependentIndex = resourceIndexBySourceId.get(dependentSourceId);
        if (state.reviewValues[`resource_${dependentIndex}_include`] === true) {
          pendingSourceIds.push(dependentSourceId);
        }
      }
    }
    return;
  }

  const pendingSourceIds = [resource.sourceId];
  while (pendingSourceIds.length > 0) {
    const sourceId = pendingSourceIds.pop();
    const index = resourceIndexBySourceId.get(sourceId);
    if (index === undefined) continue;
    state.reviewValues[`resource_${index}_include`] = true;
    pendingSourceIds.push(
      ...(state.plan.resources[index].dependencySourceIds ?? []),
    );
  }
};

export const setAllResourcesSelected = ({ state }, { selected } = {}) => {
  state.plan.resources.forEach((_resource, index) => {
    state.reviewValues[`resource_${index}_include`] = selected === true;
  });
};

export const startExecution = ({ state }, { values, operationId } = {}) => {
  for (const [key, value] of Object.entries(values ?? {})) {
    state.reviewValues[key] = value;
  }
  state.step = PROGRESS_STEP;
  state.isBusy = true;
  state.operationId = operationId;
  state.error = undefined;
};

export const setProgress = ({ state }, { progress } = {}) => {
  state.progress = progress;
};

export const setError = ({ state }, { error, step } = {}) => {
  state.error = error;
  state.isBusy = false;
  state.operationId = undefined;
  if (step) state.step = step;
  state.formKey += 1;
};

export const selectPlan = ({ state }) => state.plan;
export const selectSource = ({ state }) => state.source;
export const selectUrlValue = ({ state }) => state.urlValue;
export const selectPlanPackId = ({ state }) => state.planPackId;
export const selectStep = ({ state }) => state.step;
export const selectIsLicenseHintOpen = ({ state }) => state.licenseHint.open;
export const selectOperationId = ({ state }) => state.operationId;
export const selectReviewValues = ({ state }) => state.reviewValues;

// The dependency and link selects the selection shows, each with the value it
// starts at.
export const selectChoiceFieldValues = ({ state }) => {
  if (!state.plan) return {};
  const fieldOptions = {
    plan: state.plan,
    values: state.reviewValues,
    copy: {},
    projectTargets: state.projectTargets,
  };
  return Object.fromEntries(
    [
      ...createDependencyFields(fieldOptions),
      ...createLinkFields(fieldOptions),
    ].map(({ name }) => [name, state.reviewValues[name]]),
  );
};

export const selectInstanceId = ({ state }) => state.instanceId;
export const selectPackScrollTop = ({ state }) => state.packScrollTop;
export const selectIsCharacterSheetOpen = ({ state }) =>
  state.isCharacterSheetOpen;
// Whether the pack's asset `sourceId` is a character, which opens its own
// page instead of a full-screen preview.
export const selectIsCharacterAsset = ({ state }, { sourceId } = {}) =>
  state.plan?.resources.find((resource) => resource.sourceId === sourceId)
    ?.resourceType === "characters";
export const selectSearchPending = ({ state }) =>
  state.catalog.status === "typing";
export const selectCatalogScrollTop = ({ state }) => state.catalog.scrollTop;
export const selectCatalogCategories = ({ state }) => state.catalog.categories;
export const selectHasChoices = ({ state }) =>
  state.availableCategories.length > 0;
export const selectPickerOpen = ({ state }) =>
  state.categoryDraft !== undefined;
export const selectAppliedDraft = ({ state }) =>
  appliedCategories(state.availableCategories, state.categoryDraft);
export const selectStockedSelection = ({ state }, { categories }) =>
  appliedCategories(state.availableCategories, categories);
export const selectIsSoundAsset = ({ state }, { sourceId } = {}) =>
  state.plan?.resources.find((resource) => resource.sourceId === sourceId)
    ?.resourceType === "sounds";
export const selectCatalogQuery = ({ state }) => state.catalog.query;
export const selectCatalogRequestId = ({ state }) => state.catalog.requestId;
export const selectCatalogNextCursor = ({ state }) => state.catalog.nextCursor;
// The store has another page and nothing is loading or failed.
export const selectCatalogCanLoadMore = ({ state }) =>
  state.catalog.nextCursor !== undefined && state.catalog.status === "ready";
export const selectCatalogFailedCursor = ({ state }) =>
  state.catalog.failedCursor;
export const selectCatalogPackById = ({ state }, { packId } = {}) =>
  state.catalog.packs.find((pack) => pack.id === packId) ??
  state.creator.packs.find((pack) => pack.id === packId);
// Reopening the same pack from its profile shares one plan across both visits.
export const selectKeepPackOnBack = ({ state }) =>
  state.planPackId !== undefined &&
  state.history.at(-2)?.pack?.id === state.planPackId;
export const selectPackToRestore = ({ state }) =>
  state.pack ? undefined : state.history.at(-1);
export const selectPack = ({ state }) => state.pack;
export const selectCreatorScrollTop = ({ state }) => state.creator.scrollTop;
export const selectCreatorId = ({ state }) => state.creator.id;
export const selectCreatorStatus = ({ state }) => state.creator.status;
export const selectCreatorNextCursor = ({ state }) => state.creator.nextCursor;
export const selectCreatorRequestId = ({ state }) => state.creator.requestId;

const categoryLabel = (assetCategories, id) =>
  assetCategories?.[id] ?? ASSET_CATEGORIES[id];

// One pack card, the same in the store list and on a creator page.
const getPackCardViewData = ({ pack, copy, dateTime }) => {
  const open = formatI18nCopy(copy.openPackLabel ?? "Open {name}", {
    name: pack.title,
  });
  return {
    id: pack.id,
    title: pack.title,
    summary: pack.summary ?? "",
    coverUrl: pack.coverUrl,
    creatorName: pack.creator.name,
    creatorAvatarUrl: pack.creator.avatarUrl,
    openLabel: formatList([open, pack.creator.name], dateTime),
  };
};

// "12 sprites", in the count's plural form.
const formatSpriteCount = ({ copy, count, dateTime }) =>
  formatI18nCopy(
    selectPluralCopy(copy, "spriteCount", count, dateTime) ??
      (count === 1 ? "{count} sprite" : "{count} sprites"),
    { count },
  );

// The details of the character page's picked sprite, as the images page
// shows an image's: its image, description, file type, size and dimensions.
const getSpriteDetailFields = ({ sprite, fileCopy, dateTime }) => {
  const fields = [{ type: "slot", slot: "sprite-preview", label: "" }];
  if (sprite.description) {
    fields.push({ type: "description", value: sprite.description });
  }
  fields.push({
    type: "text",
    label: fileCopy.fileTypeLabel ?? "File Type",
    value: sprite.fileType,
  });
  if (sprite.fileSize !== undefined) {
    fields.push({
      type: "text",
      label: fileCopy.fileSizeLabel ?? "File Size",
      value: formatFileSize(sprite.fileSize, dateTime),
    });
  }
  if (sprite.width && sprite.height) {
    fields.push({
      type: "text",
      label: fileCopy.dimensionsLabel ?? "Dimensions",
      value: formatDimensions(sprite.width, sprite.height, dateTime),
    });
  }
  return fields;
};

// The character page: the sprites in groups by folder, those outside a
// folder first, and the picked sprite's details beside them, or on phones
// in a sheet. A character without sprites shows its avatar there.
const getCharacterViewData = ({ state, copy, fileCopy, dateTime }) => {
  const resource = findCharacterResource(state);
  if (!resource) return undefined;
  const spriteCount = resource.spriteCount ?? 0;
  const spritesTitle = copy.characterSpritesTitle ?? "Sprites";
  let detail = {
    id: resource.sourceId,
    name: resource.name,
    previewSourceId: resource.avatarSourceId,
    fields: [{ type: "slot", slot: "sprite-preview", label: "" }],
  };
  const groups = (resource.spriteSections ?? []).map((section) => {
    const id = getSpriteGroupId(section);
    const isCollapsed = state.characterCollapsedGroupIds.includes(id);
    return {
      id,
      label:
        section.id === undefined
          ? spritesTitle
          : section.folderNames.join(" > "),
      isCollapsed,
      expanded: isCollapsed ? "false" : "true",
      sprites: section.sprites.map((sprite) => {
        const selected = sprite.id === state.characterSpriteId;
        if (selected) {
          detail = {
            id: sprite.id,
            name: sprite.name,
            previewSourceId: sprite.largePreviewSourceId,
            fields: getSpriteDetailFields({ sprite, fileCopy, dateTime }),
          };
        }
        return {
          id: sprite.id,
          name: sprite.name,
          previewSourceId: sprite.previewSourceId,
          current: selected ? "true" : "false",
          borderColor: selected ? "pr" : "bo",
          hoverBorderColor: selected ? "pr" : "ac",
          previewLabel: formatI18nCopy(
            copy.previewAssetLabel ?? "Preview {name}",
            { name: sprite.name },
          ),
        };
      }),
    };
  });
  return {
    name: resource.name,
    description: resource.description,
    backLabel: copy.backButton ?? "Back",
    hasNoSprites: spriteCount === 0,
    noSpritesLabel: copy.characterNoSprites ?? "This character has no sprites.",
    groups,
    detail,
    isSheetOpen: state.isCharacterSheetOpen,
  };
};

const getCreatorViewData = ({ state, copy, dateTime }) => {
  const { creator } = state;
  return {
    isLoading: creator.status === "loading",
    isFailed: creator.error !== undefined,
    isLoadingMore:
      creator.status === "ready" && creator.requestId !== undefined,
    loadingMoreLabel: copy.storeLoading ?? "Loading asset packs",
    isReady: creator.status === "ready",
    errorMessage:
      creator.nextCursor && creator.error?.code === "asset_store_unavailable"
        ? (copy.creatorMoreFailed ?? "Could not load more packs.")
        : creator.error?.message,
    loadingLabel: copy.creatorLoading ?? "Loading creator",
    retryLabel: copy.retryButton ?? "Try Again",
    backLabel: copy.backButton ?? "Back",
    name: creator.profile?.name,
    avatarUrl: creator.profile?.avatarUrl,
    description: creator.profile?.description ?? [],
    links: creator.profile?.links ?? [],
    packsTitle: copy.creatorPacksTitle ?? "Asset packs",
    noPacksLabel: copy.creatorNoPacks ?? "This creator has no asset packs yet.",
    hasNoPacks:
      creator.status === "ready" &&
      !creator.nextCursor &&
      creator.packs.length === 0,
    packs: creator.packs.map((pack) =>
      getPackCardViewData({ pack, copy, dateTime }),
    ),
  };
};

// Tile icons draw in the text color, like the app's other icons.
const categoryIcons = {
  backgrounds: "image",
  characters: "character",
  itemsProps: "props",
  animations: "animation",
  particles: "particles",
  transitions: "transition",
  backgroundMusic: "music",
  soundEffects: "audio",
  ambience: "audioEffects",
};

// Section headings reuse the app's resource names.
const defaultSectionLabels = {
  images: "Images",
  animations: "Animations",
  sounds: "Sounds",
};

// Offered categories under their section headings. Tiles are numbered
// across sections, so each keeps one id however the sections fall.
const getCategorySections = ({
  availableCategories,
  categoryDraft,
  assetCategories,
  resourceTypes,
}) => {
  let index = 0;
  const sections = [];
  for (const section of CATEGORY_SECTIONS) {
    const ids = section.categories.filter((id) =>
      availableCategories.includes(id),
    );
    if (ids.length === 0) continue;
    sections.push({
      id: section.id,
      label: resourceTypes?.[section.id] ?? defaultSectionLabels[section.id],
      options: ids.map((id) => ({
        id,
        index: index++,
        icon: categoryIcons[id],
        label: categoryLabel(assetCategories, id),
        selected: categoryDraft?.includes(id),
      })),
    });
  }
  return sections;
};

const defaultCatalogCounts = {
  resultsShown_one: "{count} pack shown",
  resultsShown_other: "Packs shown: {count}",
};

const formatCatalogCount = (copy, key, count, dateTime) =>
  formatPluralCopy(
    copy[`${key}_other`] ? copy : defaultCatalogCounts,
    key,
    count,
    {
      dateTime,
      replacements: { count: formatNumber(count, dateTime) },
    },
  );

const getCategoryPicker = ({
  state,
  copy,
  assetCategories,
  resourceTypes,
  dateTime,
}) => {
  const { availableCategories, categoryDraft, catalog } = state;
  const selected = catalog.categories;
  const title = copy.filterByCategory ?? "Filter by category";
  // The applied categories, or one tag for all of them when none filters.
  const tags = selected
    ? selected.map((id) => categoryLabel(assetCategories, id))
    : [copy.allCategories ?? "All"];
  const multiple = availableCategories.length > 1;
  const all = multiple && categoryDraft?.length === availableCategories.length;
  return {
    open: categoryDraft !== undefined,
    available: availableCategories.length > 0,
    title,
    label: copy.categoriesLabel ?? "Categories",
    tags,
    buttonLabel: formatI18nCopy(copy.labelValue ?? "{label}: {value}", {
      label: title,
      value: formatList(tags, dateTime),
    }),
    toggleLabel: all
      ? (copy.deselectAllButton ?? "Deselect All")
      : (copy.selectAllButton ?? "Select All"),
    applyLabel: copy.applyCategories ?? "Apply",
    multiple,
    applyDisabled: multiple && categoryDraft?.length === 0,
    sections: getCategorySections({
      availableCategories,
      categoryDraft,
      assetCategories,
      resourceTypes,
    }),
  };
};

const getCatalogViewData = ({ state, copy, assetCategories, dateTime }) => {
  const { catalog } = state;
  const isFiltered = catalog.query !== "";
  const isEmpty = catalog.status === "ready" && catalog.packs.length === 0;
  const categoryEmptyLabel = formatI18nCopy(
    copy.categoryEmpty ?? "No packs in {category} yet.",
    {
      category: formatList(
        (catalog.categories ?? []).map((id) =>
          categoryLabel(assetCategories, id),
        ),
        dateTime,
      ),
    },
  );
  const noResultsLabel =
    copy.storeNoResults ?? "No asset packs match your search.";
  const catalogEmptyLabel =
    copy.storeEmpty ?? "No asset packs are available yet.";
  let statusLabel = "";
  if (isEmpty) {
    statusLabel = isFiltered
      ? noResultsLabel
      : catalog.categories
        ? categoryEmptyLabel
        : catalogEmptyLabel;
  } else if (catalog.status === "ready") {
    statusLabel = formatCatalogCount(
      copy,
      "resultsShown",
      catalog.packs.length,
      dateTime,
    );
  }
  const isCatalogLoading =
    catalog.status === "typing" ||
    (catalog.status === "loading" && !catalog.loadingMore);
  return {
    statusLabel,
    storeTitle: copy.storeTitle ?? "Asset Store",
    isCatalogLoading,
    searchLabel: copy.searchLabel ?? "Search packs or creators",
    searchPlaceholder: copy.searchPlaceholder ?? "Search packs or creators…",
    searchText: catalog.searchText,
    isCatalogEmpty: isEmpty && !isFiltered && !catalog.categories,
    isCategoryEmpty: isEmpty && !isFiltered && !!catalog.categories,
    isNoResults: isEmpty && isFiltered,
    categoryEmptyLabel,
    clearSearchLabel: copy.clearSearchLabel ?? "Clear Search",
    noResultsLabel,
    isCatalogFailed: catalog.status === "error",
    catalogLoadingLabel: copy.storeLoading ?? "Loading asset packs",
    catalogEmptyLabel,
    catalogFailedLabel:
      copy.storeLoadFailed ??
      "The asset store could not be loaded. Check your connection and try again.",
    retryLabel: copy.retryButton ?? "Try Again",
    // The one loading row shows while a page loads, the first included, and
    // while the next one's trigger waits to come into view.
    showMorePacksRow:
      isCatalogLoading ||
      catalog.loadingMore ||
      selectCatalogCanLoadMore({ state }),
    hasMorePacks: selectCatalogCanLoadMore({ state }),
    packs: catalog.packs.map((pack) =>
      getPackCardViewData({
        pack,
        copy,
        dateTime,
      }),
    ),
  };
};
// The pack page groups its assets the way resource pages do: the type's own
// assets first under the type's name, then one group per folder with assets
// of its own, labelled with its path from the type.
const getPackGroups = ({
  reviewSections,
  resourceBySourceId,
  resourceTypeCopy,
  collapsedKeys,
}) => {
  const groups = [];
  for (const section of reviewSections) {
    const { resourceType } = section;
    const typeName =
      resourceTypeCopy[resourceType] ?? formatResourceType(resourceType);
    const folderLabels = new Map();
    const groupsByKey = new Map([
      [resourceType, { key: resourceType, label: typeName, resources: [] }],
    ]);
    for (const item of section.items) {
      if (item.kind === "folder") {
        const parentLabel = folderLabels.get(item.parentSourceId) ?? typeName;
        folderLabels.set(item.sourceId, `${parentLabel} > ${item.name}`);
        continue;
      }
      const key = item.parentSourceId ?? resourceType;
      if (!groupsByKey.has(key)) {
        groupsByKey.set(key, {
          key,
          label: folderLabels.get(key),
          resources: [],
        });
      }
      for (const sourceId of item.sourceIds) {
        groupsByKey.get(key).resources.push(resourceBySourceId.get(sourceId));
      }
    }
    for (const group of groupsByKey.values()) {
      if (group.resources.length === 0) continue;
      const isCollapsed = collapsedKeys.includes(group.key);
      group.isCollapsed = isCollapsed;
      group.expanded = isCollapsed ? "false" : "true";
      groups.push(group);
    }
  }
  return groups;
};

const getPackViewData = ({ state, copy, dateTime, assetCategories }) => {
  const { pack } = state;
  if (!pack) return undefined;
  const formatDay = (epochMs) =>
    epochMs === undefined ? undefined : formatCalendarDate(epochMs, dateTime);
  return {
    id: pack.id,
    title: pack.title,
    summary: pack.summary ?? "",
    coverUrl: pack.coverUrl,
    description: pack.description,
    categoriesLabel: copy.categoriesLabel ?? "Categories",
    categories: (pack.categories ?? []).map((id) =>
      categoryLabel(assetCategories, id),
    ),
    creatorName: pack.creator.name,
    creatorAvatarUrl: pack.creator.avatarUrl,
    versionName: pack.versionName,
    released: formatDay(pack.releasedAt),
    updated: formatDay(pack.updatedAt),
    // `{ name, url, summary }`, as the store client reads it.
    license: pack.license,
    releaseNotes: pack.releaseNotes,
    releaseNotesTitle: copy.releaseNotesTitle ?? "What's new",
    backLabel: copy.backButton ?? "Back",
    importLabel: copy.importButton ?? "Import",
    creatorLabel: copy.creatorLabel ?? "Creator",
    openCreatorLabel: formatI18nCopy(copy.openCreatorLabel ?? "View {name}", {
      name: pack.creator.name,
    }),
    versionLabel: copy.versionLabel ?? "Version",
    releasedLabel: copy.releasedLabel ?? "Released",
    updatedLabel: copy.lastUpdatedLabel ?? "Last updated",
    licenseLabel: copy.licenseLabel ?? "License",
    assetsTitle: copy.assetsInPackTitle ?? "Assets in this pack",
    isLoadingAssets:
      state.packStatus === "details" || state.packStatus === "assets",
    importDisabled: state.packStatus !== "ready",
    assetsLoadingLabel: copy.packAssetsLoading ?? "Loading assets",
    // Placeholder cards while the assets load, at most two rows.
    assetPlaceholders: Array.from(
      { length: Math.min(pack.assetCount, 8) },
      (_value, index) => index,
    ),
  };
};

export const selectViewData = ({ state, i18n = {} }) => {
  const copy = i18n.resourceImport ?? {};
  const plan = state.plan;
  const warnings = (plan?.warnings ?? []).filter(
    (warning) => warning.code !== "name_conflict",
  );
  const progressPercent = state.progress.total
    ? Math.round((state.progress.completed / state.progress.total) * 100)
    : 0;
  const progressLabelByPhase = {
    downloading: copy.downloadingLabel ?? "Downloading package files",
    processing: copy.processingLabel ?? "Validating and processing files",
    committing: copy.committingLabel ?? "Saving imported resources",
    complete: copy.completeLabel ?? "Import complete",
  };
  const isSelectionStep = state.step === SELECTION_STEP;
  const isUrlStep = state.step === URL_STEP;
  // A package from a file or a URL is named by its manifest, or else by its
  // file or link; a store pack's name shows on its pack page.
  const manifestName = plan?.package?.name?.trim();
  const fallbackName =
    plan && state.source !== STORE_SOURCE ? state.sourceName : undefined;
  const packageName = manifestName ? manifestName : fallbackName;
  const allResourcesSelected =
    (plan?.resources.length ?? 0) > 0 &&
    plan.resources.every(
      (_resource, index) =>
        state.reviewValues[`resource_${index}_include`] === true,
    );
  const resources = plan
    ? getReviewResources({
        plan,
        values: state.reviewValues,
      }).map(({ resource, resourceIndex, selected, required }) => ({
        ...resource,
        planResourceIndex: resourceIndex,
        typeLabel: getResourceTypeLabel({ resource, copy }),
        selectionLabel: (copy.includeResource ?? "Import {name}").replace(
          "{name}",
          getResourceLabel(resource, resourceIndex, copy),
        ),
        selected,
        required,
        selectionBorderColor: selected ? "pr" : "bo",
        selectionHoverBorderColor: selected ? "pr" : "ac",
        selectionStatus: required
          ? (copy.requiredStatus ?? "Required")
          : selected
            ? (copy.selectedStatus ?? "Selected")
            : (copy.notSelectedStatus ?? "Not selected"),
        previewLabel: formatI18nCopy(
          copy.previewAssetLabel ?? "Preview {name}",
          { name: getResourceLabel(resource, resourceIndex, copy) },
        ),
        // A character's card counts its sprites under its name.
        spriteCountLabel:
          resource.spriteCount > 0
            ? formatSpriteCount({
                copy,
                count: resource.spriteCount,
                dateTime: i18n.dateTime,
              })
            : undefined,
      }))
    : [];
  const previewResource = resources.find(
    (resource) => resource.sourceId === state.previewAssetSourceId,
  );
  const playingSoundResource = resources.find(
    (resource) => resource.sourceId === state.playingSoundSourceId,
  );
  const resourceBySourceId = new Map(
    resources.map((resource) => [resource.sourceId, resource]),
  );
  const reviewSections =
    plan?.reviewSections ?? createFallbackReviewSections(resources);
  const resourceSections = reviewSections.map((section) => {
    const groups = section.items.map((item) => {
      if (item.kind === "folder") {
        return {
          ...item,
          indent: item.depth * 16,
        };
      }
      // A folder's resources line up with its header.
      return {
        ...item,
        indent: Math.max((item.depth ?? 0) - 1, 0) * 16,
        resources: item.sourceIds.map((sourceId) =>
          resourceBySourceId.get(sourceId),
        ),
      };
    });
    const firstResource = groups
      .find((group) => group.kind === "resources")
      ?.resources.at(0);
    return {
      resourceType: section.resourceType,
      typeLabel: getResourceTypeLabel({
        resource: firstResource ?? { resourceType: section.resourceType },
        copy,
      }),
      groups,
    };
  });

  return {
    open: state.open,
    step: state.step,
    dialogTitle: getDialogTitle({ state, copy }),
    isStoreStep: state.step === STORE_STEP,
    isUrlStep,
    urlForm: isUrlStep ? urlForm({ copy }) : undefined,
    urlDefaultValues: { url: state.urlValue },
    isLoadingStep: state.step === LOADING_STEP,
    loadingLabel: copy.packageLoading ?? "Reading the asset package",
    loadingCancelLabel: copy.urlCancelButton ?? "Cancel",
    isPackStep: state.step === PACK_STEP,
    isCharacterStep: state.step === CHARACTER_STEP,
    character: getCharacterViewData({
      state,
      copy,
      fileCopy: i18n.resourcePages ?? {},
      dateTime: i18n.dateTime,
    }),
    isCreatorStep: state.step === CREATOR_STEP,
    creator: getCreatorViewData({
      state,
      copy,
      dateTime: i18n.dateTime,
    }),
    isSelectionStep,
    allResourcesSelected,
    selectionToggleAllLabel: allResourcesSelected
      ? (copy.deselectAllButton ?? "Deselect All")
      : (copy.selectAllButton ?? "Select All"),
    isProgressStep: state.step === PROGRESS_STEP,
    isBusy: state.isBusy,
    formKey: state.formKey,
    form: isSelectionStep
      ? selectionForm({
          copy,
          dependencyFields: createDependencyFields({
            plan,
            values: state.reviewValues,
            copy,
            projectTargets: state.projectTargets,
          }),
          linkFields: createLinkFields({
            plan,
            values: state.reviewValues,
            copy,
            dateTime: i18n.dateTime,
            projectTargets: state.projectTargets,
          }),
        })
      : undefined,
    dependenciesTitle: copy.dependenciesTitle ?? "Dependencies",
    dependenciesHint:
      copy.dependenciesHint ??
      "The resources you chose use these. For each, choose the pack's, added to a folder named after the pack, or one of your own.",
    linksTitle: copy.linksTitle ?? "Links",
    linksHint:
      copy.linksHint ??
      "These resources jump to places in the pack author's story, or open their layouts. Choose your own for each.",
    defaultValues: state.reviewValues,
    formContext: state.reviewValues,
    errorMessage: state.error?.message,
    catalog: getCatalogViewData({
      state,
      copy,
      dateTime: i18n.dateTime,
      assetCategories: i18n.assetCategories,
    }),
    picker: getCategoryPicker({
      state,
      dateTime: i18n.dateTime,
      copy,
      assetCategories: i18n.assetCategories,
      resourceTypes: i18n.resourceTypes,
    }),
    pack: getPackViewData({
      state,
      copy,
      dateTime: i18n.dateTime,
      assetCategories: i18n.assetCategories,
    }),
    licenseHint: state.licenseHint,
    isAssetPreviewOpen: previewResource !== undefined,
    assetPreview: previewResource && {
      name: previewResource.name,
      typeLabel: previewResource.typeLabel,
      description: previewResource.description,
      colorHex: previewResource.colorHex,
      sourceFileId:
        previewResource.largePreviewSourceId ?? previewResource.previewSourceId,
    },
    // A sound's own file, which the plan checked is audio.
    packSound: playingSoundResource && {
      name: playingSoundResource.name,
      sourceFileId: playingSoundResource.largePreviewSourceId,
    },
    selectionTitle: copy.selectResourcesTitle ?? "Choose Resources",
    selectionBackLabel: copy.backButton ?? "Back",
    packageName,
    hasPackageMetadata: hasPackageMetadata(plan) || packageName !== undefined,
    planId: plan?.planId,
    packagePublisher: plan?.package?.publisher,
    packagePublisherText: formatI18nCopy(
      copy.labelValue ?? "{label}: {value}",
      {
        label: copy.publisherLabel ?? "Publisher",
        value: plan?.package?.publisher,
      },
    ),
    packageSource: plan?.package?.source,
    packageSourceText: formatI18nCopy(copy.labelValue ?? "{label}: {value}", {
      label: copy.sourceLabel ?? "Source",
      value: plan?.package?.source,
    }),
    resources,
    resourceSections,
    packGroups: getPackGroups({
      reviewSections,
      resourceBySourceId,
      resourceTypeCopy: i18n.resourceTypes ?? {},
      collapsedKeys: state.collapsedPackGroupKeys,
    }),
    warnings,
    warningsLabel: copy.warningsLabel ?? "Warnings",
    progressLabel:
      progressLabelByPhase[state.progress.phase] ??
      copy.preparingLabel ??
      "Preparing import",
    progressCountLabel: `${state.progress.completed} / ${state.progress.total}`,
    progressPercentLabel: formatPercent(progressPercent, i18n.dateTime),
    cancelButton: copy.cancelButton ?? "Cancel Import",
    closeLabel: copy.closeLabel ?? "Close",
  };
};
