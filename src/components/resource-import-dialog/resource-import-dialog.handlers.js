import { sameCategories } from "../../internal/assetCategoryFilter.js";
import { debounceTime, filter } from "rxjs";
import { ASSET_PACKAGE_RESOURCE_CONFIGS } from "../../internal/assetPackageResources.js";
import { generateId } from "../../internal/id.js";
import { warnIfAudioUnavailable } from "../../internal/ui/audioUnavailableNotice.js";

const SELECTION_STEP = "selection";
const STORE_SEARCH_ACTION = "resourceImport.storeSearch";
const STORE_SEARCH_CANCEL_ACTION = "resourceImport.storeSearchCancel";
const STORE_SEARCH_DEBOUNCE_MS = 300;

// Whether `categories` keeps some of `current` and adds none.
const isStockedSubset = (categories, current) =>
  categories?.length > 0 &&
  categories.length < (current?.length ?? 0) &&
  categories.every((id) => current.includes(id));

const mapErrorMessage = (error, i18n = {}) => {
  const copy = i18n.resourceImport ?? {};
  const messages = i18n.resourceImportErrors ?? {};
  return {
    ...error,
    message:
      (error?.code === "storageFull"
        ? i18n.appPage?.storageFullMessage
        : messages[error?.code]) ??
      error?.message ??
      copy.failed,
  };
};

// What a pack's links and dependencies can go to in the project: its
// sections and scenes, in story order, and its resources of each type, in
// project order. A section's label names its scene.
const createProjectTargets = ({ repositoryState, i18n = {} }) => {
  const copy = i18n.resourceImport ?? {};
  const listIds = (collection, type) => {
    const ids = [];
    const visit = (nodes) => {
      for (const node of nodes ?? []) {
        if (collection?.items?.[node.id]?.type === type) ids.push(node.id);
        visit(node.children);
      }
    };
    visit(collection?.tree);
    return ids;
  };
  const scenesData = repositoryState?.scenes;
  const scenes = listIds(scenesData, "scene").map((sceneId) => ({
    value: sceneId,
    label: scenesData.items[sceneId].name ?? "",
    name: scenesData.items[sceneId].name ?? "",
  }));
  const sections = scenes.flatMap((scene) => {
    const sectionsData = scenesData.items[scene.value].sections;
    const sectionIds = (sectionsData?.tree ?? [])
      .map((node) => node.id)
      .filter((sectionId) => sectionsData.items?.[sectionId]);
    return sectionIds.map((sectionId) => {
      const name = sectionsData.items[sectionId].name ?? "";
      return {
        value: sectionId,
        label: (copy.linkSectionLabel ?? "{scene} / {section}")
          .replace("{scene}", scene.name)
          .replace("{section}", name),
        name,
        sceneName: scene.name,
      };
    });
  });
  const resourcesByType = Object.fromEntries(
    ASSET_PACKAGE_RESOURCE_CONFIGS.map(({ resourceType, itemType }) => {
      const collection = repositoryState?.[resourceType];
      return [
        resourceType,
        listIds(collection, itemType).map((itemId) => ({
          value: itemId,
          label: collection.items[itemId].name ?? "",
          name: collection.items[itemId].name ?? "",
          layoutType: collection.items[itemId].layoutType,
        })),
      ];
    }),
  );
  return { sections, scenes, resourcesByType };
};

const syncFromProps = (deps, props, { reset = false } = {}) => {
  deps.store.syncFromProps({ props, reset });
};

// The dialog role belongs to the native element inside the component.
const nameDialog = (host) => {
  const dialog = host?.shadowRoot?.querySelector("dialog");
  if (dialog)
    dialog.setAttribute("aria-label", host.getAttribute("aria-label"));
};

// Loads the first page of the store, or the page after `cursor`. A response
// that arrives after a newer request, or after the dialog reopened, is dropped.
const loadCatalog = async (deps, { cursor } = {}) => {
  const { appService, store, render, refs } = deps;
  const requestId = generateId();
  store.startCatalogLoad({ requestId, cursor });
  render();
  nameDialog(refs.dialog);
  // Reopening the store can reuse the previous session's scroll panel.
  if (cursor === undefined) refs.catalogScroll.scrollTop = 0;
  try {
    const page = await appService.listAssetStorePacks({
      cursor,
      query: store.selectCatalogQuery(),
      categories: store.selectCatalogCategories(),
    });
    if (store.selectCatalogRequestId() !== requestId) return;
    if (cursor === undefined && page.availableCategories) {
      store.setAvailableCategories({ ids: page.availableCategories });
      if (!store.selectPickerOpen()) {
        const current = store.selectCatalogCategories();
        const categories = store.selectStockedSelection({
          categories: current,
        });
        if (
          !store.selectHasChoices() &&
          refs.categoryButton?.matches(":focus")
        ) {
          refs.storeSearchInput.focus();
        }
        // A category without packs matches none, so dropping the unstocked
        // ones keeps this page. Anything else, such as every stocked one
        // chosen, which means no filter, loads again.
        if (isStockedSubset(categories, current)) {
          store.setStockedCatalogCategories({ categories });
        } else if (!sameCategories(categories, current)) {
          store.setCatalogCategories({ categories });
          return loadCatalog(deps);
        }
      }
    }
    store.setCatalogPage({ packs: page.packs, nextCursor: page.nextCursor });
  } catch {
    if (store.selectCatalogRequestId() !== requestId) return;
    store.setCatalogError({ cursor });
  }
  render();
};

const submitSearch = (deps) => {
  const { store } = deps;
  if (store.selectSearchPending()) return loadCatalog(deps);
};

// A cancel, sent when the dialog closes, takes the place of a search still
// waiting for typing to settle, so that search never runs.
const mountSearchSubscription = (deps) => {
  const { store, subject } = deps;
  return subject
    .pipe(
      filter(
        ({ action, payload }) =>
          (action === STORE_SEARCH_ACTION ||
            action === STORE_SEARCH_CANCEL_ACTION) &&
          payload.instanceId === store.selectInstanceId(),
      ),
      debounceTime(STORE_SEARCH_DEBOUNCE_MS),
      filter(({ action }) => action === STORE_SEARCH_ACTION),
    )
    .subscribe(() => submitSearch(deps));
};

// Leaving a pack without importing it, by Back, by opening another pack or by
// closing the dialog, stops what is still loading or importing and frees the
// pack's plan with the previews read for it. The dialog forgets the plan
// first, so it is freed once.
const leavePack = (deps) => {
  const { projectService, store } = deps;
  const operationId = store.selectOperationId();
  if (operationId) projectService.cancelResourceImport({ operationId });
  const planId = store.selectPlan()?.planId;
  store.clearPlan();
  if (planId) projectService.discardResourceImportPlan({ planId });
};

// What a package is called when its manifest does not name it: its file's
// name, or the last part of its link, without the extension.
const trimExtension = (name) => {
  const baseName = name.replace(/\.[a-z\d]+$/i, "").trim();
  return baseName === "" ? undefined : baseName;
};

const getFilePackageName = (file) => trimExtension(file.name ?? "");

const getUrlPackageName = (url) => {
  try {
    const { hostname, pathname } = new URL(url);
    const lastPart = pathname.split("/").filter(Boolean).pop();
    return lastPart === undefined
      ? hostname
      : trimExtension(decodeURIComponent(lastPart));
  } catch {
    return undefined;
  }
};

// Reads a package from a ZIP file (`zip`) or from a link to a ZIP or a
// manifest (`link`), then opens its selection: there is no store or pack page
// for it. Returns the error when the package cannot be read. A result that
// arrives after the dialog closed, or after reading was cancelled, is
// dropped, and a plan made for it is freed.
const openSourcePackage = async (deps, { zip, link, sourceName }) => {
  const { projectService, store, render } = deps;
  leavePack(deps);
  const operationId = generateId();
  store.startLoadingPackage({ operationId, sourceName, url: link });
  render();
  const result = await projectService.createResourceImportPlan({
    zip,
    link,
    operationId,
    fallbackDependencyFolderName: sourceName,
  });
  if (store.selectOperationId() !== operationId) {
    if (result.valid) {
      projectService.discardResourceImportPlan({ planId: result.plan.planId });
    }
    return undefined;
  }
  if (result.valid === false) return result.error;
  store.setPlan({
    plan: result.plan,
    projectTargets: createProjectTargets({
      repositoryState: projectService.getRepositoryState?.(),
      i18n: deps.i18n,
    }),
  });
  render();
  return undefined;
};

const stopCreatorLoad = (deps) => {
  const { store, appService } = deps;
  const requestId = store.selectCreatorRequestId();
  if (!requestId) return;
  store.cancelCreatorLoad();
  appService.cancelAssetStoreCreator({ requestId });
};

const closeStore = (deps) => {
  const { store, subject } = deps;
  if (store.selectStep() === "creator") stopCreatorLoad(deps);
  leavePack(deps);
  store.endCatalogSession();
  subject.dispatch(STORE_SEARCH_CANCEL_ACTION, {
    instanceId: store.selectInstanceId(),
  });
};

const emitCancelled = ({ dispatchEvent }) => {
  dispatchEvent(new CustomEvent("import-cancelled"));
};

// A ZIP file that cannot be read as a package has nothing to show in the
// dialog, so the dialog closes and a toast says why.
const openZipFile = async (deps, file) => {
  const { appService, i18n } = deps;
  if (!file) {
    emitCancelled(deps);
    return;
  }
  const error = await openSourcePackage(deps, {
    zip: { file },
    sourceName: getFilePackageName(file),
  });
  if (!error) return;
  appService.showToast({
    message: mapErrorMessage(error, i18n).message,
    status: "error",
  });
  closeStore(deps);
  emitCancelled(deps);
};

// The dialog opens on its source: the asset store's packs, the package in
// the ZIP file it was given, or the form that asks for a package's URL.
const openSource = (deps, props) => {
  const { render, store } = deps;
  const source = store.selectSource();
  if (source === "zip") return openZipFile(deps, props.file);
  if (source === "url") {
    render();
    return undefined;
  }
  return loadCatalog(deps);
};

export const handleBeforeMount = (deps) => {
  syncFromProps(deps, deps.props);
  if (deps.props.open === true) openSource(deps, deps.props);
  const searchSubscription = mountSearchSubscription(deps);
  return () => {
    searchSubscription.unsubscribe();
    closeStore(deps);
  };
};

export const handleOnUpdate = (deps, payload = {}) => {
  const oldProps = payload.oldProps ?? {};
  const newProps = payload.newProps ?? {};
  if (oldProps.open === newProps.open) return;
  if (newProps.open !== true) closeStore(deps);
  syncFromProps(deps, newProps);
  if (newProps.open === true) return openSource(deps, newProps);
  deps.render();
  return undefined;
};

export const handleStoreSearchInput = (deps, payload) => {
  const { store, subject, render, refs } = deps;
  store.setSearchText({ value: payload._event.currentTarget.value });
  if (!store.selectSearchPending()) return;
  refs.catalogScroll.scrollTop = 0;
  render();
  subject.dispatch(STORE_SEARCH_ACTION, {
    instanceId: store.selectInstanceId(),
  });
};

export const handleStoreSearchKeyDown = (deps, payload) => {
  const { _event } = payload;
  // An Enter that ends an input method composition only picks the text.
  if (_event.key !== "Enter" || _event.isComposing || _event.keyCode === 229) {
    return;
  }
  _event.preventDefault();
  return submitSearch(deps);
};

export const handleStoreSearchClear = (deps) => {
  const { store, refs } = deps;
  refs.storeSearchInput.focus();
  store.setSearchText({ value: "" });
  return submitSearch(deps);
};

const changeCategories = (deps, categories) => {
  const { store } = deps;
  if (sameCategories(store.selectCatalogCategories(), categories)) return;
  store.setCatalogCategories({ categories });
  return loadCatalog(deps);
};

export const handleCategoryOpen = (deps) => {
  const { store, refs, render } = deps;
  store.openCategoryPicker();
  render();
  nameDialog(refs.categoryPicker);
  const tile =
    refs.categoryPicker.querySelector('[aria-pressed="true"]') ??
    refs.categoryPicker.querySelector("[data-category]");
  tile.focus();
};

// Focus returns to the categories field, or to the search box when the store
// offers no categories.
const focusCategoryButton = (refs, options) => {
  const { categoryButton, storeSearchInput } = refs;
  (categoryButton ?? storeSearchInput)?.focus(options);
};

const finishCategoryPicker = (deps, categories) => {
  const { store, refs, render } = deps;
  store.closeCategoryPicker();
  render();
  focusCategoryButton(refs);
  return changeCategories(deps, store.selectStockedSelection({ categories }));
};

export const handleCategoryDismiss = (deps) => {
  const { store } = deps;
  return finishCategoryPicker(deps, store.selectCatalogCategories());
};

export const handleCategoryFocus = (deps, payload) => {
  payload._event.currentTarget.scrollIntoView({ block: "nearest" });
};

export const handleCategoryChoice = (deps, payload) => {
  const { store, render } = deps;
  const { category } = payload._event.currentTarget.dataset;
  store.toggleCategory({ category });
  render();
};

export const handleCategoryToggle = ({ store, render }) => {
  store.toggleAllCategories();
  render();
};

export const handleCategoryApply = (deps) => {
  const { store } = deps;
  return finishCategoryPicker(deps, store.selectAppliedDraft());
};

export const handleCatalogRetry = (deps) => {
  const { store } = deps;
  return loadCatalog(deps, { cursor: store.selectCatalogFailedCursor() });
};

// The loading row's trigger came into view: the next page loads. A trigger
// left in the list for a moment after a load started is ignored.
export const handleLoadMorePacks = (deps) => {
  const { store } = deps;
  if (!store.selectCatalogCanLoadMore()) return undefined;
  return loadCatalog(deps, { cursor: store.selectCatalogNextCursor() });
};

// Opens the pack page at once from the pack's card, then loads the pack's
// details, with its description, and, from its package's manifest, the
// import plan whose assets the page lists; the page shows the package's
// media from their own URLs, and only an import reads the package. Reopening
// the pack whose plan is loaded, from its creator's page, keeps the choices
// made for it; opening another pack leaves this one. A response for a pack
// the user has left is dropped, and a plan made for it is freed. The details
// read counts one view of the pack; showing it again without that read
// counts none. Each import started counts one download.
const openPack = async (deps, packId, previous) => {
  const { appService, projectService, store, render, refs } = deps;
  if (store.selectStep() === "creator") {
    store.setCreatorScrollTop({ scrollTop: refs.creatorScroll.scrollTop });
    stopCreatorLoad(deps);
  }
  if (store.selectStep() === "store") {
    store.setCatalogScrollTop({ scrollTop: refs.catalogScroll.scrollTop });
  }
  if (store.selectPlan() && store.selectPlanPackId() === packId) {
    store.reopenPackPage();
    render();
    refs.packHeading.focus();
    return;
  }

  leavePack(deps);
  const operationId = generateId();
  store.startOpeningPack({
    operationId,
    pack: previous?.pack ?? store.selectCatalogPackById({ packId }),
  });
  render();
  refs.packHeading.focus();
  let pack;
  try {
    pack = previous?.pack.manifest
      ? previous.pack
      : await appService.getAssetStorePack({ assetPackId: packId });
  } catch (error) {
    if (store.selectOperationId() !== operationId) return;
    store.setPackLoadError({
      error: mapErrorMessage({ code: error.code }, deps.i18n),
    });
    render();
    return;
  }
  if (store.selectOperationId() !== operationId) return;
  store.setPackDetails({ pack });
  render();

  const result = await projectService.createResourceImportPlan({
    assetPack: {
      id: packId,
      manifest: pack.manifest,
      fileUrls: pack.mediaFileUrls,
      getZip: ({ importing = false } = {}) =>
        appService.getAssetStorePackDownload({
          assetPackId: packId,
          countDownload: importing,
        }),
    },
    operationId,
    dependencyFolderName: pack.title,
  });
  if (store.selectOperationId() !== operationId) {
    if (result.valid) {
      projectService.discardResourceImportPlan({ planId: result.plan.planId });
    }
    return;
  }
  if (result.valid === false) {
    store.setPackLoadError({ error: mapErrorMessage(result.error, deps.i18n) });
    render();
    return;
  }
  store.setPackPage({
    plan: result.plan,
    reviewValues: previous?.reviewValues,
    projectTargets: createProjectTargets({
      repositoryState: projectService.getRepositoryState?.(),
      i18n: deps.i18n,
    }),
  });
  render();
};

export const handlePackBack = (deps) => {
  const { store, render, refs } = deps;
  const packId = store.selectPack()?.id;
  if (!store.selectKeepPackOnBack()) leavePack(deps);
  store.returnFromPackPage();
  if (store.selectStep() === "creator") {
    resumeCreator(deps);
    refs.creatorScroll.scrollTop = store.selectCreatorScrollTop();
  } else {
    render();
  }
  if (store.selectStep() === "store") {
    refs.catalogScroll.scrollTop = store.selectCatalogScrollTop();
  }
  const grid =
    store.selectStep() === "store" ? refs.packGrid : refs.creatorPackGrid;
  const cards = Array.from(grid?.querySelectorAll("[data-pack-id]") ?? []);
  const origin = cards.find((card) => card.dataset.packId === packId);
  const card = origin ?? cards[0];
  if (card) card.focus({ preventScroll: true });
  else focusCategoryButton(refs, { preventScroll: true });
};

// Show each page as it arrives. An older request must never extend a new
// profile, even if the same creator was opened again after leaving it.
const loadCreator = async (deps, creatorId, cursor) => {
  const { appService, store, render, i18n } = deps;
  stopCreatorLoad(deps);
  const requestId = generateId();
  store.startCreatorLoad({ requestId, creatorId, cursor });
  render();
  const seen = new Set();
  do {
    if (cursor) seen.add(cursor);
    let page;
    try {
      page = await appService.getAssetStoreCreator({
        creatorId,
        cursor,
        requestId,
      });
      if (seen.has(page.nextCursor)) throw new Error("Repeated creator cursor");
    } catch (error) {
      if (store.selectCreatorRequestId() !== requestId) return;
      const code = error.code ?? "asset_store_unavailable";
      store.setCreatorError({ error: mapErrorMessage({ code }, i18n) });
      render();
      return;
    }
    if (store.selectCreatorRequestId() !== requestId) return;
    store.setCreatorPage({
      profile: page.creator,
      packs: page.packs,
      nextCursor: page.nextCursor,
    });
    render();
    cursor = page.nextCursor;
  } while (cursor);
};

const resumeCreator = (deps) => {
  const { store, render } = deps;
  const cursor = store.selectCreatorNextCursor();
  if (cursor) return loadCreator(deps, store.selectCreatorId(), cursor);
  render();
};

const openCreator = (deps, creatorId) => {
  const { store, refs } = deps;
  let loading;
  if (
    store.selectCreatorId() === creatorId &&
    store.selectCreatorStatus() === "ready"
  ) {
    store.reopenCreatorPage();
    loading = resumeCreator(deps);
  } else {
    loading = loadCreator(deps, creatorId);
  }
  refs.creatorScroll.focus();
  return loading;
};

export const handlePackCreatorClick = (deps) => {
  const { store } = deps;
  return openCreator(deps, store.selectPack().creator.id);
};

export const handlePackCreatorKeyDown = (deps, payload) => {
  const { store } = deps;
  const { _event } = payload;
  if (_event.key !== "Enter" && _event.key !== " ") return;
  _event.preventDefault();
  return openCreator(deps, store.selectPack().creator.id);
};

// A pack's license opens its page in the system browser.
export const handleLicenseLinkClick = (deps, payload) => {
  const { appService } = deps;
  appService.openUrl(payload._event.currentTarget.dataset.url);
};

// Enter opens it once; holding Enter down does not open it again.
export const handleLicenseLinkKeyDown = (deps, payload) => {
  const { appService } = deps;
  const { _event } = payload;
  if (_event.key !== "Enter") return;
  _event.preventDefault();
  if (_event.repeat) return;
  appService.openUrl(_event.currentTarget.dataset.url);
};

// A license summary line with a hint has a question mark after its label.
// The hint shows in a tooltip while the pointer is on the question mark or
// it has focus, and when it is tapped or clicked. The tooltip opens above a
// question mark in the lower half of the window and below one in the upper
// half, so a long hint has room and does not cover its question mark.
export const handleLicenseHintShow = (deps, payload) => {
  const { render, store } = deps;
  const target = payload._event.currentTarget;
  const rect = target.getBoundingClientRect();
  const isInUpperHalf = rect.top + rect.height / 2 < window.innerHeight / 2;

  store.showLicenseHint({
    x: rect.left + rect.width / 2,
    y: isInUpperHalf ? rect.bottom + 8 : rect.top - 8,
    place: isInUpperHalf ? "b" : "t",
    content: target.dataset.tooltip,
  });
  render();
};

export const handleLicenseHintHide = (deps) => {
  const { render, store } = deps;
  store.hideLicenseHint();
  render();
};

// The tooltip is a dialog in the top layer, and a browser moves focus into a
// dialog as it opens. A question mark that has focus then loses it to its own
// hint, a moment after a tap or the Tab key opened it. That is not leaving
// the question mark: it takes focus back and its hint stays open.
export const handleLicenseHintBlur = (deps, payload) => {
  const event = payload._event;
  if (event.relatedTarget?.localName === "rtgl-tooltip") {
    event.currentTarget.focus({ preventScroll: true });
    return;
  }
  handleLicenseHintHide(deps);
};

// A press anywhere else in the dialog closes an open hint. A mouse has left
// the question mark by then, but a touch screen may send neither mouseleave
// nor blur for a tap outside it.
export const handleDialogContentPointerDown = (deps, payload) => {
  const { render, store } = deps;
  if (!store.selectIsLicenseHintOpen()) return;
  if (payload._event.target.closest(".licenseHintTrigger")) return;
  store.hideLicenseHint();
  render();
};

export const handleCreatorBack = (deps) => {
  const { store, render, refs } = deps;
  const previous = store.selectPackToRestore();
  stopCreatorLoad(deps);
  store.returnFromCreatorPage();
  if (previous?.pack) return openPack(deps, previous.pack.id, previous);
  render();
  refs.packHeading.focus();
};

export const handleCreatorRetry = (deps) => {
  const { store } = deps;
  return loadCreator(
    deps,
    store.selectCreatorId(),
    store.selectCreatorNextCursor(),
  );
};

// Creator profile links open in the system browser, and each click is counted.
// Opening the link never waits for the count.
export const handleCreatorLinkClick = (deps, payload) => {
  const { appService, store } = deps;
  const link = payload._event
    .composedPath()
    .find((target) => target?.dataset?.url !== undefined);
  if (!link) return;
  const { url } = link.dataset;
  appService.recordAssetStoreCreatorLinkClick({
    creatorId: store.selectCreatorId(),
    url,
  });
  appService.openUrl(url);
};

export const handlePackImport = (deps) => {
  const { store, render } = deps;
  store.reopenLoadedPlan();
  render();
};

const findAssetCard = (_event) =>
  _event
    .composedPath()
    .find((target) => target?.dataset?.assetSourceId !== undefined);

// A sound plays in the bar at the bottom of the pack page, as on the Sounds
// page. Audio starts within the click, so a phone plays it without another
// tap: after the render, which lets go of the sound playing before, so the
// audio it starts is the one the new player uses.
const playPackSound = (deps, sourceId) => {
  const { audioService, store, render } = deps;
  if (warnIfAudioUnavailable(deps)) return;
  store.playPackSound({ sourceId });
  render();
  void audioService.unlock().catch(() => {});
};

// An asset's card previews it full screen, and a sound's plays it; a
// character's opens its page, which Back leaves for the pack page, scrolled
// to where it was.
const openAssetPreview = (deps, card) => {
  const { store, refs, render } = deps;
  const { packScroll } = refs;
  const sourceId = card.dataset.assetSourceId;
  if (store.selectIsCharacterAsset({ sourceId })) {
    store.openCharacterPage({ sourceId, packScrollTop: packScroll.scrollTop });
    render();
    return;
  }
  if (store.selectIsSoundAsset({ sourceId })) {
    playPackSound(deps, sourceId);
    return;
  }
  store.openAssetPreview({ sourceId });
  render();
};

export const handleCharacterBack = (deps) => {
  const { store, refs, render } = deps;
  store.returnFromCharacterPage();
  render();
  refs.packScroll.scrollTop = store.selectPackScrollTop();
};

const findSpriteCard = (_event) =>
  _event
    .composedPath()
    .find((target) => target?.dataset?.spriteId !== undefined);

// The widest window that gets the dialog's phone layout, as in its styles.
const PHONE_LAYOUT_MAX_WIDTH = 768;

// A sprite's card picks it, showing its details: beside the sprites, or on
// phones, which have no room for them there, in a sheet.
export const handleCharacterSpriteClick = (deps, payload) => {
  const { store, render, browserEventsClient } = deps;
  const card = findSpriteCard(payload._event);
  if (!card) return;
  store.showCharacterSprite({
    spriteId: card.dataset.spriteId,
    inSheet: browserEventsClient.getViewportWidth() <= PHONE_LAYOUT_MAX_WIDTH,
  });
  render();
};

// A tap outside the sheet closes it.
export const handleCharacterSheetClose = (deps) => {
  const { store, render } = deps;
  store.closeCharacterSheet();
  render();
};

export const handleCharacterSpriteKeyDown = (deps, payload) => {
  const { _event } = payload;
  if (_event.key !== "Enter" && _event.key !== " ") return;
  if (!findSpriteCard(_event)) return;
  _event.preventDefault();
  handleCharacterSpriteClick(deps, payload);
};

export const handleCharacterGroupToggle = (deps, payload) => {
  const { store, render } = deps;
  store.toggleCharacterGroup({
    groupId: payload._event.currentTarget.dataset.groupId,
  });
  render();
};

export const handleCharacterGroupKeyDown = (deps, payload) => {
  const { _event } = payload;
  if (_event.key !== "Enter" && _event.key !== " ") return;
  _event.preventDefault();
  handleCharacterGroupToggle(deps, payload);
};

export const handlePackAssetClick = (deps, payload) => {
  const card = findAssetCard(payload._event);
  if (!card) return;
  openAssetPreview(deps, card);
};

export const handlePackAssetKeyDown = (deps, payload) => {
  const { _event } = payload;
  if (_event.key !== "Enter" && _event.key !== " ") return;
  const card = findAssetCard(_event);
  if (!card) return;
  _event.preventDefault();
  openAssetPreview(deps, card);
};

export const handlePackGroupToggle = (deps, payload) => {
  const { store, render } = deps;
  store.togglePackGroup({ key: payload._event.currentTarget.dataset.groupKey });
  render();
};

export const handlePackGroupKeyDown = (deps, payload) => {
  const { _event } = payload;
  if (_event.key !== "Enter" && _event.key !== " ") return;
  _event.preventDefault();
  handlePackGroupToggle(deps, payload);
};

// Escape or a click anywhere closes the preview.
export const handleAssetPreviewClose = (deps) => {
  const { store, render } = deps;
  store.closeAssetPreview();
  render();
};

// The player's close button, or a sound the bar cannot read, closes it.
export const handlePackSoundBarClose = (deps) => {
  const { store, render } = deps;
  store.stopPackSound();
  render();
};

const findPackCard = (_event) =>
  _event.composedPath().find((target) => target?.dataset?.packId !== undefined);

export const handlePackGridClick = (deps, payload) => {
  const card = findPackCard(payload._event);
  if (!card) return;
  return openPack(deps, card.dataset.packId);
};

export const handlePackGridKeyDown = (deps, payload) => {
  const { _event } = payload;
  if (_event.key !== "Enter" && _event.key !== " ") return;
  const card = findPackCard(_event);
  if (!card) return;
  _event.preventDefault();
  return openPack(deps, card.dataset.packId);
};

// The close button, Escape and the system Back. On a character page with a
// sprite's sheet open, they close the sheet; the sheet covers the close
// button.
export const handleDialogClose = (deps) => {
  const { store, render } = deps;
  if (store.selectIsCharacterSheetOpen()) {
    store.closeCharacterSheet();
    render();
    return;
  }
  closeStore(deps);
  emitCancelled(deps);
};

// Escape and the system Back close a playing sound's bar before the store,
// as Escape closes the Sounds page's player. The close button, in view above
// the bar, closes the store.
export const handleDialogDismiss = (deps) => {
  const { store, render } = deps;
  if (store.selectIsPackSoundPlaying()) {
    store.stopPackSound();
    render();
    return;
  }
  handleDialogClose(deps);
};

const buildReviewPayload = ({ plan, values }) => {
  const selectedResourceIds = [];
  const resourceNames = {};
  const resourceDescriptions = {};
  plan.resources.forEach((resource, index) => {
    if (values[`resource_${index}_include`] === true) {
      selectedResourceIds.push(resource.sourceId);
      resourceNames[resource.sourceId] = values[`resource_${index}_name`];
      resourceDescriptions[resource.sourceId] =
        values[`resource_${index}_description`];
    }
  });
  // What replaces each dependency, or "pack" for the pack's own; empty is
  // unchosen.
  const dependencyReplacements = Object.fromEntries(
    (plan.dependencies ?? []).map((dependency, index) => [
      dependency.sourceId,
      values[`dependency_${index}`] ?? "",
    ]),
  );
  // Where each link goes; empty is unchosen.
  const linkTargets = Object.fromEntries(
    (plan.links ?? []).map((link, index) => [
      link.id,
      values[`link_${index}`] ?? "",
    ]),
  );
  return {
    selectedResourceIds,
    resourceNames,
    resourceDescriptions,
    linkTargets,
    dependencyReplacements,
  };
};

const mergeReviewValues = (store, values) => {
  const mergedValues = {};
  Object.assign(mergedValues, store.selectReviewValues(), values);
  return mergedValues;
};

const handleReviewSubmit = async (deps, values) => {
  const { dispatchEvent, projectService, store, render } = deps;
  store.saveReviewValues({ values });
  const plan = store.selectPlan();
  const choices = buildReviewPayload({ plan, values });
  const validation = projectService.validateResourceImportPlan({
    planId: plan.planId,
    ...choices,
  });
  if (validation.valid === false) {
    store.setError({
      error: mapErrorMessage(validation.error, deps.i18n),
      step: SELECTION_STEP,
    });
    render();
    return;
  }

  const operationId = generateId();
  store.startExecution({ values, operationId });
  render();
  const result = await projectService.executeResourceImportPlan({
    planId: plan.planId,
    operationId,
    ...choices,
    onProgress(progress) {
      store.setProgress({ progress });
      render();
    },
  });
  if (result.valid === false) {
    store.setError({
      error: mapErrorMessage(result.error, deps.i18n),
      step: SELECTION_STEP,
    });
    render();
    return;
  }
  dispatchEvent(
    new CustomEvent("import-complete", {
      detail: result,
    }),
  );
};

// The store keeps the choices made here, so the pack's Import reopens them.
// A package from a file or a URL has no pack page to return to, so Back
// closes the dialog, which frees its plan.
export const handleSelectionBack = (deps) => {
  const { store, render } = deps;
  if (store.selectSource() !== "store") {
    handleDialogClose(deps);
    return;
  }
  store.openPackStep();
  render();
};

// The form reports its values only on Import, so each dependency and link
// choice is kept as it is made: after Back, even on to the creator's page and
// back, the pack's Import reopens the selection with it.
export const handleFormChange = (deps, payload) => {
  const { store } = deps;
  const { name, value } = payload._event.detail;
  store.saveReviewValues({ values: { [name]: value } });
};

// The URL step's Import reads the package the URL links to. A URL that
// cannot be used, or a package that cannot be read, shows why above the
// form, which keeps what was typed.
export const handleUrlFormAction = async (deps, payload) => {
  const { i18n, projectService, store, render } = deps;
  const { actionId, values, valid } = payload._event.detail;
  if (actionId === "cancel") {
    handleDialogClose(deps);
    return;
  }
  if (actionId !== "import-url" || valid === false) return;

  const url = (values.url ?? "").trim();
  const validation = projectService.validateResourceImportUrl({ url });
  if (validation.valid === false) {
    store.openUrlStep({
      error: mapErrorMessage(validation.error, i18n),
      url,
    });
    render();
    return;
  }

  const error = await openSourcePackage(deps, {
    link: url,
    sourceName: getUrlPackageName(url),
  });
  if (!error) return;
  store.openUrlStep({ error: mapErrorMessage(error, i18n) });
  render();
};

// Cancel while a package is read stops the read. A URL's form shows again;
// a file has nothing to return to, so the dialog closes.
export const handleLoadingCancel = (deps) => {
  const { store, render } = deps;
  if (store.selectSource() !== "url") {
    handleDialogClose(deps);
    return;
  }
  leavePack(deps);
  store.openUrlStep();
  render();
};

export const handleFormAction = async (deps, payload) => {
  const { store, render } = deps;
  const { actionId, values, valid } = payload._event.detail;
  if (valid === false) return;
  const step = store.selectStep();
  if (actionId === "import" && step === SELECTION_STEP) {
    const mergedValues = mergeReviewValues(store, values);
    const hasSelectedResource = store
      .selectPlan()
      .resources.some(
        (_resource, index) =>
          mergedValues[`resource_${index}_include`] === true,
      );
    if (!hasSelectedResource) {
      store.saveReviewValues({ values });
      store.setError({
        error: mapErrorMessage(
          {
            code: "no_resources_selected",
            message: "Choose at least one resource to import.",
          },
          deps.i18n,
        ),
        step: SELECTION_STEP,
      });
      render();
      return;
    }
    await handleReviewSubmit(deps, mergedValues);
  }
};

const findResourceSelectionCard = (_event) =>
  _event
    .composedPath()
    .find((target) => target?.dataset?.resourceSourceId !== undefined);

// The form takes its starting values only when it opens, so a dependency or
// link select that a change of selection adds starts at its value here: the
// project's resource of the same name, else for a dependency the pack's own.
// Selects already shown keep what the user chose.
const startNewChoiceFields = (deps, shownValues) => {
  const { store, refs } = deps;
  const { workflowForm } = refs;
  const newValues = Object.fromEntries(
    Object.entries(store.selectChoiceFieldValues()).filter(
      ([name]) => !Object.hasOwn(shownValues, name),
    ),
  );
  if (Object.keys(newValues).length === 0) return;
  workflowForm.setValues({ values: newValues });
};

const toggleResourceSelection = (deps, _event) => {
  const { store, render } = deps;
  const card = findResourceSelectionCard(_event);
  if (!card) return;
  const sourceId = card.dataset.resourceSourceId;
  const selected = card.getAttribute("aria-pressed") !== "true";
  const shownValues = store.selectChoiceFieldValues();
  store.setResourceSelected({ sourceId, selected });
  render();
  startNewChoiceFields(deps, shownValues);
};

export const handleResourceSelectionToggle = (deps, payload) => {
  toggleResourceSelection(deps, payload._event);
};

export const handleResourceSelectionKeyDown = (deps, payload) => {
  const { _event } = payload;
  if (_event.key !== "Enter" && _event.key !== " ") return;
  if (!findResourceSelectionCard(_event)) return;
  _event.preventDefault();
  toggleResourceSelection(deps, _event);
};

export const handleSelectionToggleAll = (deps, payload) => {
  const { store, render } = deps;
  const { currentTarget } = payload._event;
  const selected = currentTarget.dataset.allSelected !== "true";
  const shownValues = store.selectChoiceFieldValues();
  store.setAllResourcesSelected({ selected });
  render();
  startNewChoiceFields(deps, shownValues);
};

export const handleCancelProgress = (deps) => {
  const operationId = deps.store.selectOperationId();
  if (operationId) {
    deps.projectService.cancelResourceImport({ operationId });
  }
};
