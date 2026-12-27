import { afterEach, describe, expect, it, vi } from "vitest";
import Subject from "../../src/deps/subject.js";
import {
  handleAssetPreviewClose,
  handleBeforeMount,
  handleCatalogRetry,
  handleCharacterBack,
  handleCharacterGroupKeyDown,
  handleCharacterGroupToggle,
  handleCharacterSheetClose,
  handleCharacterSpriteClick,
  handleCharacterSpriteKeyDown,
  handleCreatorBack,
  handleCreatorLinkClick,
  handleCreatorRetry,
  handleDialogClose,
  handleDialogDismiss,
  handleFormAction,
  handleFormChange,
  handleSelectionBack,
  handleLoadMorePacks,
  handleLoadingCancel,
  handleOnUpdate,
  handlePackAssetClick,
  handlePackAssetKeyDown,
  handlePackBack,
  handlePackCreatorClick,
  handlePackGridClick,
  handlePackImport,
  handlePackGridKeyDown,
  handlePackSoundBarClose,
  handlePackGroupKeyDown,
  handlePackGroupToggle,
  handleResourceSelectionKeyDown,
  handleResourceSelectionToggle,
  handleSelectionToggleAll,
  handleCategoryChoice,
  handleCategoryApply,
  handleCategoryOpen,
  handleCategoryToggle,
  handleStoreSearchClear,
  handleStoreSearchInput,
  handleStoreSearchKeyDown,
  handleUrlFormAction,
} from "../../src/components/resource-import-dialog/resource-import-dialog.handlers.js";
import * as dialogStore from "../../src/components/resource-import-dialog/resource-import-dialog.store.js";

// A pack's package manifest and the URLs of its media, as the store client
// reads them with the pack.
const packManifest = { schema: "routevn.import-pack.v3" };
const packMediaFileUrls = { image: "https://files.example/pack-1/image" };

const createDeps = () => {
  const plan = {
    planId: "plan-1",
    resources: [{ sourceId: "transform.source", name: "Transform" }],
  };
  return {
    plan,
    deps: {
      i18n: {},
      render: vi.fn(),
      dispatchEvent: vi.fn(),
      appService: {},
      refs: {
        workflowForm: { setValues: vi.fn() },
      },
      store: {
        selectStep: vi.fn(() => "selection"),
        selectIsCharacterSheetOpen: vi.fn(() => false),
        selectIsPackSoundPlaying: vi.fn(() => false),
        selectPlan: vi.fn(() => plan),
        selectPlanPackId: vi.fn(() => "pack-1"),
        selectReviewValues: vi.fn(() => ({})),
        selectChoiceFieldValues: vi.fn(() => ({})),
        openPackStep: vi.fn(),
        saveReviewValues: vi.fn(),
        setResourceSelected: vi.fn(),
        setAllResourcesSelected: vi.fn(),
        startExecution: vi.fn(),
        setProgress: vi.fn(),
        setError: vi.fn(),
      },
      projectService: {
        validateResourceImportPlan: vi.fn(() => ({ valid: true })),
        executeResourceImportPlan: vi.fn(async () => ({ valid: true })),
      },
    },
  };
};

describe("resource-import-dialog.handlers", () => {
  it("closes from its close button, cancelling an import in progress and freeing its plan", () => {
    const { deps } = createDeps();
    deps.store.selectOperationId = vi.fn(() => "operation-1");
    deps.store.selectInstanceId = vi.fn(() => "instance-1");
    deps.store.clearPlan = vi.fn();
    deps.store.endCatalogSession = vi.fn();
    deps.subject = { dispatch: vi.fn() };
    deps.projectService.cancelResourceImport = vi.fn();
    deps.projectService.discardResourceImportPlan = vi.fn();

    handleDialogClose(deps);

    expect(deps.projectService.cancelResourceImport).toHaveBeenCalledWith({
      operationId: "operation-1",
    });
    expect(deps.store.clearPlan).toHaveBeenCalledTimes(1);
    expect(deps.projectService.discardResourceImportPlan).toHaveBeenCalledWith({
      planId: "plan-1",
    });
    expect(deps.dispatchEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "import-cancelled" }),
    );
  });

  it("imports the selected resources directly from the selection page", async () => {
    const { deps } = createDeps();
    const values = {
      resource_0_include: true,
      resource_0_name: "Renamed Transform",
      resource_0_description: "Updated description",
    };

    await handleFormAction(deps, {
      _event: {
        detail: { actionId: "import", values, valid: true },
      },
    });

    const expectedChoices = {
      selectedResourceIds: ["transform.source"],
      resourceNames: { "transform.source": "Renamed Transform" },
      resourceDescriptions: {
        "transform.source": "Updated description",
      },
      linkTargets: {},
      dependencyReplacements: {},
    };
    expect(deps.projectService.validateResourceImportPlan).toHaveBeenCalledWith(
      { planId: "plan-1", ...expectedChoices },
    );
    expect(deps.projectService.executeResourceImportPlan).toHaveBeenCalledWith(
      expect.objectContaining({ planId: "plan-1", ...expectedChoices }),
    );
    expect(deps.store.startExecution).toHaveBeenCalledWith(
      expect.objectContaining({ values }),
    );
    expect(deps.store.saveReviewValues).toHaveBeenCalledWith({ values });
    expect(deps.dispatchEvent).toHaveBeenCalledTimes(1);
  });

  it("imports only checked resources without opening item steps", async () => {
    const { deps, plan } = createDeps();
    plan.resources.push({
      sourceId: "transform.second",
      name: "Second Transform",
    });
    deps.store.selectStep.mockReturnValue("selection");
    deps.store.selectReviewValues.mockReturnValue({
      resource_0_include: false,
      resource_1_include: true,
      resource_1_name: "Second Transform",
      resource_1_description: "Second description",
    });
    const values = {};

    await handleFormAction(deps, {
      _event: {
        detail: { actionId: "import", values, valid: true },
      },
    });

    expect(deps.projectService.executeResourceImportPlan).toHaveBeenCalledWith(
      expect.objectContaining({
        selectedResourceIds: ["transform.second"],
        resourceNames: { "transform.second": "Second Transform" },
        resourceDescriptions: {
          "transform.second": "Second description",
        },
      }),
    );
  });

  it("toggles a resource choice from the selection card", () => {
    const { deps, plan } = createDeps();
    plan.resources.push({
      sourceId: "transform.second",
      name: "Second Transform",
    });
    deps.store.selectReviewValues.mockReturnValue({
      resource_1_include: false,
    });
    const card = {
      dataset: { resourceSourceId: "transform.second" },
      getAttribute: vi.fn(() => "true"),
    };

    handleResourceSelectionToggle(deps, {
      _event: {
        composedPath: vi.fn(() => [{}, card, {}]),
      },
    });

    expect(deps.store.setResourceSelected).toHaveBeenCalledWith({
      sourceId: "transform.second",
      selected: false,
    });
    expect(deps.render).toHaveBeenCalledTimes(1);
  });

  it("allows a required dependency to be deselected", () => {
    const { deps } = createDeps();
    deps.store.selectReviewValues.mockReturnValue({
      resource_0_include: false,
    });
    const card = {
      dataset: { resourceSourceId: "transform.source" },
      getAttribute: vi.fn(() => "true"),
    };

    handleResourceSelectionToggle(deps, {
      _event: {
        composedPath: vi.fn(() => [card, {}]),
      },
    });

    expect(deps.store.setResourceSelected).toHaveBeenCalledWith({
      sourceId: "transform.source",
      selected: false,
    });
    expect(deps.render).toHaveBeenCalledTimes(1);
  });

  it("toggles a resource choice with Enter or Space", () => {
    const { deps } = createDeps();
    const card = {
      dataset: { resourceSourceId: "transform.source" },
      getAttribute: vi.fn(() => "false"),
    };
    const enterEvent = {
      composedPath: vi.fn(() => [card, {}]),
      key: "Enter",
      preventDefault: vi.fn(),
    };
    const spaceEvent = {
      composedPath: vi.fn(() => [card, {}]),
      key: " ",
      preventDefault: vi.fn(),
    };

    handleResourceSelectionKeyDown(deps, { _event: enterEvent });
    handleResourceSelectionKeyDown(deps, { _event: spaceEvent });

    expect(enterEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(spaceEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(deps.store.setResourceSelected).toHaveBeenNthCalledWith(1, {
      sourceId: "transform.source",
      selected: true,
    });
    expect(deps.store.setResourceSelected).toHaveBeenNthCalledWith(2, {
      sourceId: "transform.source",
      selected: true,
    });
    expect(deps.render).toHaveBeenCalledTimes(2);
  });

  it("ignores clicks outside a resource card", () => {
    const { deps } = createDeps();

    handleResourceSelectionToggle(deps, {
      _event: {
        composedPath: vi.fn(() => [{}, {}]),
      },
    });

    expect(deps.store.setResourceSelected).not.toHaveBeenCalled();
    expect(deps.render).not.toHaveBeenCalled();
  });

  it("toggles all resource choices from the selection control", () => {
    const { deps } = createDeps();

    handleSelectionToggleAll(deps, {
      _event: {
        currentTarget: {
          dataset: { allSelected: "true" },
        },
      },
    });

    expect(deps.store.setAllResourcesSelected).toHaveBeenCalledWith({
      selected: false,
    });
    expect(deps.render).toHaveBeenCalledTimes(1);
  });

  it("starts the dependency and link selects a selection adds at their values, keeping the ones shown", () => {
    const { deps } = createDeps();
    // The user changed the shown select; the store still has its start.
    deps.store.selectChoiceFieldValues
      .mockReturnValueOnce({ dependency_0: "font-2" })
      .mockReturnValueOnce({
        dependency_0: "font-2",
        dependency_1: "",
        link_0: "section-2",
      });
    const card = {
      dataset: { resourceSourceId: "transform.source" },
      getAttribute: vi.fn(() => "false"),
    };

    handleResourceSelectionToggle(deps, {
      _event: { composedPath: vi.fn(() => [card]) },
    });

    expect(deps.refs.workflowForm.setValues).toHaveBeenCalledTimes(1);
    expect(deps.refs.workflowForm.setValues).toHaveBeenCalledWith({
      values: { dependency_1: "", link_0: "section-2" },
    });
    expect(deps.render.mock.invocationCallOrder[0]).toBeLessThan(
      deps.refs.workflowForm.setValues.mock.invocationCallOrder[0],
    );
  });

  it("starts the selects Select All adds at their values", () => {
    const { deps } = createDeps();
    deps.store.selectChoiceFieldValues
      .mockReturnValueOnce({})
      .mockReturnValueOnce({ dependency_0: "font-2" });

    handleSelectionToggleAll(deps, {
      _event: { currentTarget: { dataset: { allSelected: "false" } } },
    });

    expect(deps.refs.workflowForm.setValues).toHaveBeenCalledWith({
      values: { dependency_0: "font-2" },
    });
  });

  it("leaves the form as it is when a selection adds no select", () => {
    const { deps } = createDeps();
    deps.store.selectChoiceFieldValues
      .mockReturnValueOnce({ dependency_0: "font-2" })
      .mockReturnValueOnce({});
    const card = {
      dataset: { resourceSourceId: "transform.source" },
      getAttribute: vi.fn(() => "true"),
    };

    handleResourceSelectionToggle(deps, {
      _event: { composedPath: vi.fn(() => [card]) },
    });

    expect(deps.refs.workflowForm.setValues).not.toHaveBeenCalled();
  });

  it("keeps the selection page open when nothing is checked", async () => {
    const { deps, plan } = createDeps();
    plan.resources.push({
      sourceId: "transform.second",
      name: "Second Transform",
    });
    deps.store.selectStep.mockReturnValue("selection");
    deps.store.selectReviewValues.mockReturnValue({
      resource_0_include: false,
      resource_1_include: false,
    });

    await handleFormAction(deps, {
      _event: {
        detail: {
          actionId: "import",
          values: {},
          valid: true,
        },
      },
    });

    expect(
      deps.projectService.executeResourceImportPlan,
    ).not.toHaveBeenCalled();
    expect(deps.store.saveReviewValues).toHaveBeenCalledWith({
      values: {},
    });
    expect(deps.store.setError).toHaveBeenCalledWith({
      error: expect.objectContaining({ code: "no_resources_selected" }),
      step: "selection",
    });
  });

  it("shows the localized storage message and keeps the selection for retry", async () => {
    const { deps } = createDeps();
    deps.i18n = { appPage: { storageFullMessage: "Free space first." } };
    deps.projectService.executeResourceImportPlan.mockResolvedValue({
      valid: false,
      error: { code: "storageFull", message: "Disk full" },
    });
    await importChecked(deps);
    expect(deps.store.setError).toHaveBeenCalledWith({
      step: "selection",
      error: { code: "storageFull", message: "Free space first." },
    });
  });

  it("reports the import's progress as its files are read", async () => {
    const { deps } = createDeps();
    deps.projectService.executeResourceImportPlan.mockImplementation(
      async ({ onProgress }) => {
        for (const completed of [1, 2, 3]) {
          onProgress({ completed, total: 3 });
        }
        return { valid: true };
      },
    );

    await importChecked(deps);

    expect(deps.store.setProgress).toHaveBeenCalledTimes(3);
    expect(deps.dispatchEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "import-complete" }),
    );
  });

  it("starts no import when the choices are refused", async () => {
    const { deps } = createDeps();
    deps.projectService.validateResourceImportPlan.mockReturnValue({
      valid: false,
      error: { code: "invalid_choice" },
    });

    await importChecked(deps);

    expect(
      deps.projectService.executeResourceImportPlan,
    ).not.toHaveBeenCalled();
  });
});

// Import from the selection page with the plan's one resource checked.
const importChecked = (deps) =>
  handleFormAction(deps, {
    _event: {
      detail: {
        actionId: "import",
        values: { resource_0_include: true },
        valid: true,
      },
    },
  });

// The dialog's real store, driven the way the component drives it.
const createStoreDeps = () => {
  const state = dialogStore.createInitialState();
  const store = {};
  for (const [name, fn] of Object.entries(dialogStore)) {
    if (name !== "createInitialState" && name !== "selectViewData") {
      store[name] = (payload) => fn({ state }, payload);
    }
  }
  const deps = {
    i18n: {},
    render: vi.fn(),
    dispatchEvent: vi.fn(),
    store,
    subject: new Subject(),
    props: { open: false },
    refs: {
      packScroll: { scrollTop: 0 },
      catalogScroll: { scrollTop: 0 },
      categoryButton: { focus: vi.fn(), matches: vi.fn() },
      creatorScroll: { focus: vi.fn(), scrollTop: 0 },
      categoryPicker: { querySelector: () => ({ focus: vi.fn() }) },
      storeSearchInput: { focus: vi.fn() },
      packHeading: { focus: vi.fn() },
      packGrid: { querySelectorAll: () => [] },
      creatorPackGrid: { querySelectorAll: () => [] },
    },
    // A wide window; tests set a phone's width.
    browserEventsClient: { getViewportWidth: vi.fn(() => 1280) },
    appService: {
      getDocumentDirection: () => "ltr",
      listAssetStorePacks: vi.fn(),
      getAssetStorePack: vi.fn(),
      getAssetStorePackDownload: vi.fn(),
      getAssetStoreCreator: vi.fn(),
      cancelAssetStoreCreator: vi.fn(),
      recordAssetStoreCreatorLinkClick: vi.fn(async () => {}),
      openUrl: vi.fn(),
      getPath: vi.fn(() => "/project/scenes"),
      showToast: vi.fn(),
    },
    projectService: {
      validateResourceImportUrl: vi.fn(() => ({ valid: true })),
      createResourceImportPlan: vi.fn(),
      cancelResourceImport: vi.fn(),
      discardResourceImportPlan: vi.fn(),
    },
  };
  return { state, deps };
};

const storePack = (id) => ({
  id,
  title: `Pack ${id}`,
  assetCounts: [{ assetType: "IMAGES", count: 3 }],
  assetCount: 3,
  coverUrl: `https://files.example/${id}.png`,
  releasedAt: 1786492800000,
  creator: { id: "creator-1", name: "Creator One", avatarUrl: undefined },
});

// Creator page cards are the store list's cards.
const creatorPack = (id) => storePack(id);

const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const openDialog = (deps) =>
  handleOnUpdate(deps, {
    oldProps: { open: false },
    newProps: { open: true },
  });

const closeDialog = (deps) =>
  handleOnUpdate(deps, {
    oldProps: { open: true },
    newProps: { open: false },
  });

const clickPack = (deps, packId) =>
  handlePackGridClick(deps, {
    _event: { composedPath: () => [{}, { dataset: { packId } }, {}] },
  });

describe("resource-import-dialog asset store", () => {
  it("loads the first page of packs when the dialog opens", async () => {
    const { state, deps } = createStoreDeps();
    deps.appService.listAssetStorePacks.mockResolvedValue({
      packs: [storePack("pack-1")],
      nextCursor: "cursor-2",
    });

    openDialog(deps);
    expect(state.catalog.status).toBe("loading");
    await settle();

    expect(deps.appService.listAssetStorePacks).toHaveBeenCalledWith({
      cursor: undefined,
      query: "",
    });
    expect(state.step).toBe("store");
    expect(state.catalog).toMatchObject({
      status: "ready",
      packs: [storePack("pack-1")],
      nextCursor: "cursor-2",
    });
    expect(deps.render).toHaveBeenCalledTimes(2);
  });

  const typeSearch = (deps, value) =>
    handleStoreSearchInput(deps, { _event: { currentTarget: { value } } });
  const pick = (deps, category) => {
    handleCategoryOpen(deps);
    if (deps.store.selectCatalogCategories()) handleCategoryToggle(deps);
    handleCategoryToggle(deps);
    handleCategoryChoice(deps, {
      _event: { currentTarget: { dataset: { category } } },
    });
    return handleCategoryApply(deps);
  };
  const availableCategories = ["characters", "backgroundMusic", "soundEffects"];

  it("uses the latest typing when a category changes and ignores the delayed first page", async () => {
    vi.useFakeTimers();
    try {
      const { state, deps } = createStoreDeps();
      const stale = deferred();
      const list = deps.appService.listAssetStorePacks;
      list
        .mockReturnValueOnce(stale.promise)
        .mockResolvedValue({ packs: [storePack("steps")] });
      const cleanup = handleBeforeMount(deps);
      openDialog(deps);
      deps.store.setAvailableCategories({ ids: availableCategories });
      typeSearch(deps, "  steps ");
      await vi.advanceTimersByTimeAsync(100);
      await pick(deps, "soundEffects");
      expect(list).toHaveBeenLastCalledWith({
        categories: ["soundEffects"],
        query: "steps",
        cursor: undefined,
      });
      stale.resolve({ packs: [storePack("stale")] });
      await vi.advanceTimersByTimeAsync(500);
      expect(list).toHaveBeenCalledTimes(2);
      expect(state.catalog.packs.map((pack) => pack.id)).toEqual(["steps"]);
      // Choosing every category lifts the filter.
      handleCategoryOpen(deps);
      handleCategoryToggle(deps);
      await handleCategoryApply(deps);
      expect(list).toHaveBeenLastCalledWith({
        categories: undefined,
        query: "steps",
        cursor: undefined,
      });
      cleanup();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a continuation on reselect, ignores it after new input and drops late pages on close", async () => {
    const { state, deps } = createStoreDeps();
    const stale = deferred();
    const late = deferred();
    const list = deps.appService.listAssetStorePacks;
    list
      .mockResolvedValueOnce({ availableCategories, packs: [] })
      .mockResolvedValueOnce({ packs: [storePack("one")], nextCursor: "next" })
      .mockReturnValueOnce(stale.promise)
      .mockReturnValueOnce(late.promise);
    await openDialog(deps);
    await pick(deps, "soundEffects");
    deps.refs.catalogScroll.scrollTop = 700;
    await pick(deps, "soundEffects");
    expect(deps.refs.catalogScroll.scrollTop).toBe(700);
    const more = handleLoadMorePacks(deps);
    expect(list).toHaveBeenLastCalledWith({
      categories: ["soundEffects"],
      cursor: "next",
      query: "",
    });
    typeSearch(deps, "search");
    stale.resolve({ packs: [storePack("stale")] });
    await more;
    expect(state.catalog.packs).toEqual([]);
    expect(deps.refs.catalogScroll.scrollTop).toBe(0);
    const loading = pick(deps, "backgroundMusic");
    closeDialog(deps);
    late.resolve({ packs: [storePack("late")] });
    await loading;
    expect(state.catalog.packs).toEqual([]);
  });

  it("submits on Enter except during composition and clears search independently", async () => {
    const { deps } = createStoreDeps();
    const list = deps.appService.listAssetStorePacks;
    list.mockResolvedValue({ availableCategories, packs: [] });
    await openDialog(deps);
    await pick(deps, "characters");
    typeSearch(deps, "character ");
    for (const extra of [{ isComposing: true }, { keyCode: 229 }]) {
      await handleStoreSearchKeyDown(deps, {
        _event: { key: "Enter", preventDefault: vi.fn(), ...extra },
      });
      expect(list).toHaveBeenCalledTimes(2);
    }
    await handleStoreSearchKeyDown(deps, {
      _event: { key: "Enter", preventDefault: vi.fn() },
    });
    expect(list).toHaveBeenCalledTimes(3);
    expect(list).toHaveBeenLastCalledWith({
      categories: ["characters"],
      query: "character",
      cursor: undefined,
    });
    await handleStoreSearchClear(deps);
    expect(list).toHaveBeenLastCalledWith({
      categories: ["characters"],
      query: "",
      cursor: undefined,
    });
  });

  it("appends the next page and retries a failed page with its cursor", async () => {
    const { state, deps } = createStoreDeps();
    deps.appService.listAssetStorePacks
      .mockResolvedValueOnce({ packs: [storePack("pack-1")], nextCursor: "c2" })
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ packs: [storePack("pack-2")] });

    openDialog(deps);
    await settle();
    await handleLoadMorePacks(deps);
    expect(state.catalog).toMatchObject({
      status: "error",
      failedCursor: "c2",
      packs: [storePack("pack-1")],
    });

    await handleCatalogRetry(deps);

    expect(deps.appService.listAssetStorePacks).toHaveBeenLastCalledWith({
      cursor: "c2",
      query: "",
    });
    expect(state.catalog.status).toBe("ready");
    expect(state.catalog.packs.map((pack) => pack.id)).toEqual([
      "pack-1",
      "pack-2",
    ]);
    expect(state.catalog.nextCursor).toBeUndefined();
  });

  it("loads a page only once its trigger shows, never twice at a time, nor after a failure or the last page", async () => {
    const { state, deps } = createStoreDeps();
    const nextPage = deferred();
    deps.appService.listAssetStorePacks
      .mockResolvedValueOnce({ packs: [storePack("pack-1")], nextCursor: "c2" })
      .mockReturnValueOnce(nextPage.promise)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ packs: [storePack("pack-3")] });

    openDialog(deps);
    await settle();
    expect(deps.appService.listAssetStorePacks).toHaveBeenCalledTimes(1);

    // A trigger still in the list while its page loads loads nothing more.
    const loading = handleLoadMorePacks(deps);
    handleLoadMorePacks(deps);
    expect(deps.appService.listAssetStorePacks).toHaveBeenCalledTimes(2);
    expect(deps.appService.listAssetStorePacks).toHaveBeenLastCalledWith({
      cursor: "c2",
      query: "",
    });
    nextPage.resolve({ packs: [storePack("pack-2")], nextCursor: "c3" });
    await loading;

    // A failed page waits for Try Again instead of loading again.
    await handleLoadMorePacks(deps);
    expect(state.catalog).toMatchObject({
      status: "error",
      failedCursor: "c3",
    });
    await handleLoadMorePacks(deps);
    expect(deps.appService.listAssetStorePacks).toHaveBeenCalledTimes(3);

    await handleCatalogRetry(deps);
    expect(state.catalog.nextCursor).toBeUndefined();
    await handleLoadMorePacks(deps);
    expect(deps.appService.listAssetStorePacks).toHaveBeenCalledTimes(4);
    expect(state.catalog.packs.map((pack) => pack.id)).toEqual([
      "pack-1",
      "pack-2",
      "pack-3",
    ]);
  });

  it("drops a page that arrives after the dialog reopened", async () => {
    const { state, deps } = createStoreDeps();
    const stale = deferred();
    deps.appService.listAssetStorePacks
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValueOnce({ packs: [storePack("fresh")] });

    openDialog(deps);
    closeDialog(deps);
    openDialog(deps);
    await settle();
    stale.resolve({ packs: [storePack("stale")] });
    await settle();

    expect(state.catalog.packs.map((pack) => pack.id)).toEqual(["fresh"]);
  });

  it("opens a pack's page at once, then loads its details and plans its assets from its manifest", async () => {
    const { state, deps } = createStoreDeps();
    const plan = { planId: "plan-1", package: {}, resources: [] };
    const detail = {
      ...storePack("pack-1"),
      description: [{ text: "About the pack." }],
      versionName: "1.0.0",
      manifest: packManifest,
      mediaFileUrls: packMediaFileUrls,
    };
    const details = deferred();
    const planned = deferred();
    deps.appService.listAssetStorePacks.mockResolvedValue({
      packs: [storePack("pack-1")],
    });
    deps.appService.getAssetStorePack.mockReturnValue(details.promise);
    deps.projectService.createResourceImportPlan.mockReturnValue(
      planned.promise,
    );
    openDialog(deps);
    await settle();

    const opening = clickPack(deps, "pack-1");
    // The list card shows at once. The card has no description; the page
    // shows none until the details.
    expect(state).toMatchObject({
      step: "pack",
      packStatus: "details",
      isBusy: false,
      pack: {
        id: "pack-1",
        title: "Pack pack-1",
        coverUrl: "https://files.example/pack-1.png",
        description: [],
        releasedAt: 1786492800000,
        creator: { id: "creator-1", name: "Creator One" },
      },
    });
    expect(dialogStore.selectViewData({ state }).pack).toMatchObject({
      description: [],
    });
    expect(deps.appService.getAssetStorePack).toHaveBeenCalledWith({
      assetPackId: "pack-1",
    });

    details.resolve(detail);
    await settle();
    expect(state).toMatchObject({ packStatus: "assets", pack: detail });
    // The details replace the card.
    expect(dialogStore.selectViewData({ state }).pack).toMatchObject({
      description: [{ text: "About the pack." }],
      versionName: "1.0.0",
    });
    // The plan comes from the pack's manifest; the page's media from their
    // own URLs.
    expect(deps.projectService.createResourceImportPlan).toHaveBeenCalledWith({
      assetPack: {
        id: "pack-1",
        manifest: packManifest,
        fileUrls: packMediaFileUrls,
        getZip: expect.any(Function),
      },
      operationId: state.operationId,
      // The pack's dependencies go into a folder named after it.
      dependencyFolderName: expect.any(String),
    });
    // Only an import reads the pack's package: asking for it as an import
    // starts counts one download, and a fresh URL counts none.
    const [{ assetPack }] =
      deps.projectService.createResourceImportPlan.mock.calls[0];
    assetPack.getZip({ importing: true });
    assetPack.getZip();
    expect(deps.appService.getAssetStorePackDownload.mock.calls).toEqual([
      [{ assetPackId: "pack-1", countDownload: true }],
      [{ assetPackId: "pack-1", countDownload: false }],
    ]);

    planned.resolve({ valid: true, plan });
    await opening;
    expect(state).toMatchObject({
      step: "pack",
      packStatus: "ready",
      pack: detail,
      plan,
      planPackId: "pack-1",
      operationId: undefined,
    });

    handlePackImport(deps);
    expect(state.step).toBe("selection");
  });

  it("drops a loading pack's requests when Back leaves it", async () => {
    const { state, deps } = createStoreDeps();
    const details = deferred();
    deps.appService.listAssetStorePacks.mockResolvedValue({
      packs: [storePack("pack-1")],
    });
    deps.appService.getAssetStorePack.mockReturnValue(details.promise);
    openDialog(deps);
    await settle();

    const opening = clickPack(deps, "pack-1");
    const { operationId } = state;
    handlePackBack(deps);
    expect(deps.projectService.cancelResourceImport).toHaveBeenCalledWith({
      operationId,
    });
    expect(state.step).toBe("store");

    details.resolve({
      ...storePack("pack-1"),
      manifest: packManifest,
      mediaFileUrls: packMediaFileUrls,
    });
    await opening;
    expect(state.step).toBe("store");
    expect(deps.projectService.createResourceImportPlan).not.toHaveBeenCalled();
  });

  it("frees a plan made for a pack the user left while it loaded", async () => {
    const { state, deps } = createStoreDeps();
    const planned = deferred();
    deps.appService.listAssetStorePacks.mockResolvedValue({
      packs: [storePack("pack-1")],
    });
    deps.appService.getAssetStorePack.mockResolvedValue({
      ...storePack("pack-1"),
      manifest: packManifest,
      mediaFileUrls: packMediaFileUrls,
    });
    deps.projectService.createResourceImportPlan.mockReturnValue(
      planned.promise,
    );
    openDialog(deps);
    await settle();

    const opening = clickPack(deps, "pack-1");
    await settle();
    expect(deps.projectService.createResourceImportPlan).toHaveBeenCalled();
    handlePackBack(deps);
    expect(
      deps.projectService.discardResourceImportPlan,
    ).not.toHaveBeenCalled();

    planned.resolve({
      valid: true,
      plan: { planId: "plan-late", package: {}, resources: [] },
    });
    await opening;
    expect(state).toMatchObject({ step: "store", plan: undefined });
    expect(deps.projectService.discardResourceImportPlan).toHaveBeenCalledWith({
      planId: "plan-late",
    });
  });

  it("frees the open pack's plan once when the dialog closes, from its close button or otherwise", async () => {
    const { state, deps } = createStoreDeps();
    deps.appService.listAssetStorePacks.mockResolvedValue({
      packs: [storePack("pack-1")],
    });
    deps.appService.getAssetStorePack.mockResolvedValue({
      ...storePack("pack-1"),
      manifest: packManifest,
      mediaFileUrls: packMediaFileUrls,
    });
    deps.projectService.createResourceImportPlan.mockResolvedValue({
      valid: true,
      plan: { planId: "plan-1", package: {}, resources: [] },
    });
    openDialog(deps);
    await settle();
    await clickPack(deps, "pack-1");
    handlePackImport(deps);

    handleDialogClose(deps);
    closeDialog(deps);
    expect(deps.projectService.discardResourceImportPlan).toHaveBeenCalledTimes(
      1,
    );
    expect(deps.projectService.discardResourceImportPlan).toHaveBeenCalledWith({
      planId: "plan-1",
    });
    expect(state.plan).toBeUndefined();

    openDialog(deps);
    await settle();
    await clickPack(deps, "pack-1");
    closeDialog(deps);
    expect(deps.projectService.discardResourceImportPlan).toHaveBeenCalledTimes(
      2,
    );

    // Leaving the page under the dialog frees it too.
    const cleanup = handleBeforeMount(deps);
    openDialog(deps);
    await settle();
    await clickPack(deps, "pack-1");
    cleanup();
    expect(deps.projectService.discardResourceImportPlan).toHaveBeenCalledTimes(
      3,
    );
  });

  it("keeps the creator page open when the pack's assets finish loading", async () => {
    const { state, deps } = createStoreDeps();
    const planned = deferred();
    deps.appService.listAssetStorePacks.mockResolvedValue({
      packs: [storePack("pack-1")],
    });
    deps.appService.getAssetStorePack.mockResolvedValue({
      ...storePack("pack-1"),
      description: [],
      manifest: packManifest,
      mediaFileUrls: packMediaFileUrls,
    });
    deps.appService.getAssetStoreCreator.mockResolvedValue({
      creator: {
        id: "creator-1",
        name: "Creator One",
        description: [],
        links: [],
      },
      packs: [],
    });
    deps.projectService.createResourceImportPlan.mockReturnValue(
      planned.promise,
    );
    openDialog(deps);
    await settle();

    const opening = clickPack(deps, "pack-1");
    await settle();
    await handlePackCreatorClick(deps);
    expect(state.step).toBe("creator");

    planned.resolve({
      valid: true,
      plan: { planId: "plan-1", package: {}, resources: [] },
    });
    await opening;
    expect(state).toMatchObject({ step: "creator", packStatus: "ready" });
  });

  it("steps back from selection to the pack page and the store, freeing the pack's plan, and loads the pack again when reopened", async () => {
    const { state, deps } = createStoreDeps();
    deps.appService.listAssetStorePacks.mockResolvedValue({
      packs: [storePack("pack-1")],
    });
    deps.appService.getAssetStorePack.mockResolvedValue({
      ...storePack("pack-1"),
      manifest: packManifest,
      mediaFileUrls: packMediaFileUrls,
    });
    deps.projectService.createResourceImportPlan.mockResolvedValue({
      valid: true,
      plan: { planId: "plan-1", package: {}, resources: [] },
    });
    openDialog(deps);
    await settle();
    await clickPack(deps, "pack-1");
    handlePackImport(deps);

    handleSelectionBack(deps);
    expect(state).toMatchObject({ step: "pack", plan: { planId: "plan-1" } });
    expect(
      deps.projectService.discardResourceImportPlan,
    ).not.toHaveBeenCalled();
    handlePackBack(deps);
    expect(state).toMatchObject({ step: "store", plan: undefined });
    expect(deps.projectService.discardResourceImportPlan).toHaveBeenCalledWith({
      planId: "plan-1",
    });
    await clickPack(deps, "pack-1");

    expect(state).toMatchObject({ step: "pack", plan: { planId: "plan-1" } });
    expect(deps.appService.getAssetStorePack).toHaveBeenCalledTimes(2);
    expect(deps.projectService.discardResourceImportPlan).toHaveBeenCalledTimes(
      1,
    );
  });

  it("reads the pack, counting one view, each time its page opens, and not when it shows again", async () => {
    const { deps } = createStoreDeps();
    deps.appService.listAssetStorePacks.mockResolvedValue({
      packs: [storePack("pack-1")],
    });
    deps.appService.getAssetStorePack.mockResolvedValue({
      ...storePack("pack-1"),
      manifest: packManifest,
      mediaFileUrls: packMediaFileUrls,
    });
    deps.appService.getAssetStoreCreator.mockResolvedValue({
      creator: {
        id: "creator-1",
        name: "Creator One",
        description: [],
        links: [],
      },
      packs: [storePack("pack-1")],
    });
    deps.projectService.createResourceImportPlan.mockResolvedValue({
      valid: true,
      plan: { planId: "plan-1", package: {}, resources: [] },
    });
    openDialog(deps);
    await settle();

    await clickPack(deps, "pack-1");
    // Its creator's page, and the pack again from there, keep the pack
    // loaded, so nothing is read.
    await handlePackCreatorClick(deps);
    await clickPack(deps, "pack-1");
    handlePackImport(deps);
    handleSelectionBack(deps);
    expect(deps.appService.getAssetStorePack.mock.calls).toEqual([
      [{ assetPackId: "pack-1" }],
    ]);

    // Back to the list, then the pack again: a second opening.
    handlePackBack(deps);
    await handleCreatorBack(deps);
    handlePackBack(deps);
    await clickPack(deps, "pack-1");
    expect(deps.appService.getAssetStorePack.mock.calls).toEqual([
      [{ assetPackId: "pack-1" }],
      [{ assetPackId: "pack-1" }],
    ]);
  });

  it("keeps each dependency and link choice through Back, and reopens the selection with it", async () => {
    const { state, deps } = createStoreDeps();
    deps.appService.listAssetStorePacks.mockResolvedValue({
      packs: [storePack("pack-1")],
    });
    deps.appService.getAssetStorePack.mockResolvedValue({
      ...storePack("pack-1"),
      manifest: packManifest,
      mediaFileUrls: packMediaFileUrls,
    });
    deps.projectService.createResourceImportPlan.mockResolvedValue({
      valid: true,
      plan: {
        planId: "plan-1",
        package: {},
        resources: [
          {
            sourceId: "text-style.source",
            name: "Text Style One",
            packageDependencySourceIds: ["font.source"],
          },
        ],
        dependencies: [
          { sourceId: "font.source", resourceType: "fonts", name: "Font One" },
        ],
      },
    });
    openDialog(deps);
    await settle();
    await clickPack(deps, "pack-1");
    handlePackImport(deps);
    expect(state.reviewValues.dependency_0).toBe("pack");

    handleFormChange(deps, {
      _event: {
        detail: { name: "dependency_0", value: "font-1", values: {} },
      },
    });
    handleSelectionBack(deps);
    deps.appService.getAssetStoreCreator.mockResolvedValue({
      creator: {
        id: "creator-1",
        name: "Creator One",
        description: [],
        links: [],
      },
      packs: [storePack("pack-1")],
    });
    await handlePackCreatorClick(deps);
    handleCreatorBack(deps);
    const formKey = state.formKey;
    handlePackImport(deps);

    // The form opens again with the choice as its starting value.
    expect(state.step).toBe("selection");
    expect(state.formKey).toBeGreaterThan(formKey);
    expect(state.reviewValues.dependency_0).toBe("font-1");
  });

  it("starts a dependency the project has no match for at the pack's own, so Import needs no choice", async () => {
    const { state, deps } = createStoreDeps();
    deps.refs.workflowForm = { setValues: vi.fn() };
    deps.projectService.validateResourceImportPlan = vi.fn(() => ({
      valid: true,
    }));
    deps.projectService.executeResourceImportPlan = vi.fn(async () => ({
      valid: true,
    }));
    deps.appService.listAssetStorePacks.mockResolvedValue({
      packs: [storePack("pack-1")],
    });
    deps.appService.getAssetStorePack.mockResolvedValue({
      ...storePack("pack-1"),
      manifest: packManifest,
      mediaFileUrls: packMediaFileUrls,
    });
    deps.projectService.createResourceImportPlan.mockResolvedValue({
      valid: true,
      plan: {
        planId: "plan-1",
        package: {},
        resources: [
          {
            sourceId: "text-style.source",
            name: "Text Style One",
            packageDependencySourceIds: ["font.source"],
          },
        ],
        dependencies: [
          { sourceId: "font.source", resourceType: "fonts", name: "Font One" },
        ],
      },
    });
    openDialog(deps);
    await settle();
    await clickPack(deps, "pack-1");
    handlePackImport(deps);

    // Ticking the text style shows its font's select, set to the pack's own.
    handleResourceSelectionToggle(deps, {
      _event: {
        composedPath: () => [
          {
            dataset: { resourceSourceId: "text-style.source" },
            getAttribute: () => "false",
          },
        ],
      },
    });
    expect(deps.refs.workflowForm.setValues).toHaveBeenCalledWith({
      values: { dependency_0: "pack" },
    });

    // Import goes ahead with the form's values, nothing chosen by hand.
    await handleFormAction(deps, {
      _event: {
        detail: {
          actionId: "import",
          valid: true,
          values: {
            resource_0_include: true,
            resource_0_name: "Text Style One",
            resource_0_description: "",
            dependency_0: "pack",
          },
        },
      },
    });
    expect(deps.projectService.executeResourceImportPlan).toHaveBeenCalledWith(
      expect.objectContaining({
        selectedResourceIds: ["text-style.source"],
        dependencyReplacements: { "font.source": "pack" },
      }),
    );
    expect(state.error).toBeUndefined();
  });

  it("shows a localized message when a pack is no longer available", async () => {
    const { state, deps } = createStoreDeps();
    deps.i18n = {
      resourceImportErrors: { asset_pack_not_found: "That pack is gone." },
    };
    deps.appService.listAssetStorePacks.mockResolvedValue({
      packs: [storePack("pack-1")],
    });
    deps.appService.getAssetStorePack.mockRejectedValue(
      Object.assign(new Error("raw server text"), {
        code: "asset_pack_not_found",
      }),
    );
    openDialog(deps);
    await settle();

    await clickPack(deps, "pack-1");

    expect(state.error.message).toBe("That pack is gone.");
    expect(state).toMatchObject({
      step: "pack",
      packStatus: "failed",
      operationId: undefined,
    });
    expect(deps.projectService.createResourceImportPlan).not.toHaveBeenCalled();
  });

  it("shows the importer's error when the pack cannot be planned", async () => {
    const { state, deps } = createStoreDeps();
    deps.i18n = {
      resourceImportErrors: { manifest_network_error: "Package unavailable." },
    };
    deps.appService.listAssetStorePacks.mockResolvedValue({
      packs: [storePack("pack-1")],
    });
    deps.appService.getAssetStorePack.mockResolvedValue({
      manifest: packManifest,
      mediaFileUrls: packMediaFileUrls,
    });
    deps.projectService.createResourceImportPlan.mockResolvedValue({
      valid: false,
      error: { code: "manifest_network_error" },
    });
    openDialog(deps);
    await settle();

    await clickPack(deps, "pack-1");

    expect(state.error.message).toBe("Package unavailable.");
    expect(state).toMatchObject({ step: "pack", packStatus: "failed" });
  });

  it("opens a pack with Enter or Space and ignores other keys", async () => {
    const { deps } = createStoreDeps();
    deps.appService.listAssetStorePacks.mockResolvedValue({
      packs: [storePack("pack-1")],
    });
    deps.appService.getAssetStorePack.mockReturnValue(new Promise(() => {}));
    openDialog(deps);
    await settle();
    const card = { dataset: { packId: "pack-1" } };
    const keyEvent = (key) => ({
      key,
      composedPath: () => [card],
      preventDefault: vi.fn(),
    });
    const tab = keyEvent("Tab");
    const enter = keyEvent("Enter");

    handlePackGridKeyDown(deps, { _event: tab });
    expect(deps.appService.getAssetStorePack).not.toHaveBeenCalled();
    handlePackGridKeyDown(deps, { _event: enter });

    expect(tab.preventDefault).not.toHaveBeenCalled();
    expect(enter.preventDefault).toHaveBeenCalledTimes(1);
    expect(deps.appService.getAssetStorePack).toHaveBeenCalledWith({
      assetPackId: "pack-1",
    });
  });

  it("searches once typing settles and ignores another dialog's input", async () => {
    vi.useFakeTimers();
    try {
      const { state, deps } = createStoreDeps();
      const other = createStoreDeps();
      deps.appService.listAssetStorePacks.mockResolvedValue({ packs: [] });
      const cleanup = handleBeforeMount(deps);
      openDialog(deps);
      await vi.runAllTimersAsync();
      deps.appService.listAssetStorePacks.mockClear();
      const type = (target, value) => typeSearch(target, value);

      type(deps, "tra");
      type(deps, "transition ");
      other.deps.subject = deps.subject;
      type(other.deps, "dragon");
      await vi.advanceTimersByTimeAsync(299);
      expect(deps.appService.listAssetStorePacks).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);

      expect(deps.appService.listAssetStorePacks).toHaveBeenCalledTimes(1);
      expect(deps.appService.listAssetStorePacks).toHaveBeenCalledWith({
        cursor: undefined,
        query: "transition",
      });
      expect(state.catalog.searchText).toBe("transition ");

      type(deps, "transition");
      await vi.advanceTimersByTimeAsync(300);
      expect(deps.appService.listAssetStorePacks).toHaveBeenCalledTimes(1);

      cleanup();
      type(deps, "after close");
      await vi.advanceTimersByTimeAsync(300);
      expect(deps.appService.listAssetStorePacks).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops a search typed just before the dialog closed, and a late page for it", async () => {
    vi.useFakeTimers();
    try {
      const { state, deps } = createStoreDeps();
      const cleanup = handleBeforeMount(deps);
      deps.appService.listAssetStorePacks.mockResolvedValue({
        packs: [storePack("all")],
      });
      openDialog(deps);
      await vi.runAllTimersAsync();
      deps.appService.listAssetStorePacks.mockClear();
      const type = (value) => typeSearch(deps, value);

      // Closed before typing settled: the search never runs.
      type("dragon");
      await vi.advanceTimersByTimeAsync(100);
      closeDialog(deps);
      openDialog(deps);
      await vi.advanceTimersByTimeAsync(1000);
      expect(deps.appService.listAssetStorePacks).toHaveBeenCalledTimes(1);
      expect(deps.appService.listAssetStorePacks).toHaveBeenCalledWith({
        cursor: undefined,
        query: "",
      });
      expect(state.catalog).toMatchObject({ query: "", status: "ready" });
      expect(state.catalog.packs.map((pack) => pack.id)).toEqual(["all"]);

      // Closed while the search loaded: its page does not replace the list.
      const late = deferred();
      deps.appService.listAssetStorePacks
        .mockReturnValueOnce(late.promise)
        .mockResolvedValueOnce({ packs: [storePack("fresh")] });
      type("dragon");
      await vi.advanceTimersByTimeAsync(300);
      expect(deps.appService.listAssetStorePacks).toHaveBeenLastCalledWith({
        cursor: undefined,
        query: "dragon",
      });
      closeDialog(deps);
      openDialog(deps);
      await vi.advanceTimersByTimeAsync(0);
      late.resolve({ packs: [storePack("dragon")] });
      await vi.advanceTimersByTimeAsync(1000);
      expect(state).toMatchObject({
        catalog: { searchText: "", query: "", status: "ready" },
      });
      expect(state.catalog.packs.map((pack) => pack.id)).toEqual(["fresh"]);
      cleanup();
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens on every pack, whichever page it opened from", async () => {
    const { deps } = createStoreDeps();
    deps.appService.listAssetStorePacks.mockResolvedValue({ packs: [] });

    for (const path of [
      "/project/images",
      "/project/layouts",
      "/project/scenes",
    ]) {
      deps.appService.getPath.mockReturnValue(path);
      openDialog(deps);
      await settle();
      expect(deps.appService.listAssetStorePacks).toHaveBeenLastCalledWith({
        cursor: undefined,
        query: "",
      });
      closeDialog(deps);
    }
  });

  it("collapses and expands a pack folder group by click or key", () => {
    const { state, deps } = createStoreDeps();
    const target = { dataset: { groupKey: "images:folder.masks" } };

    handlePackGroupToggle(deps, { _event: { currentTarget: target } });
    expect(state.collapsedPackGroupKeys).toEqual(["images:folder.masks"]);

    const press = (key) => {
      const _event = { key, currentTarget: target, preventDefault: vi.fn() };
      handlePackGroupKeyDown(deps, { _event });
      return _event;
    };
    expect(press("Tab").preventDefault).not.toHaveBeenCalled();
    expect(state.collapsedPackGroupKeys).toEqual(["images:folder.masks"]);
    expect(press("Enter").preventDefault).toHaveBeenCalled();
    expect(state.collapsedPackGroupKeys).toEqual([]);
    expect(deps.render).toHaveBeenCalledTimes(2);
  });

  it("opens an asset's preview from its card by click or key, and closes it", () => {
    const { state, deps } = createStoreDeps();
    const card = { dataset: { assetSourceId: "images:image-1" } };

    handlePackAssetClick(deps, {
      _event: { composedPath: () => [{}, card, {}] },
    });
    expect(state.previewAssetSourceId).toBe("images:image-1");
    handleAssetPreviewClose(deps);
    expect(state.previewAssetSourceId).toBeUndefined();

    const space = {
      key: " ",
      composedPath: () => [card],
      preventDefault: vi.fn(),
    };
    handlePackAssetKeyDown(deps, { _event: space });
    expect(space.preventDefault).toHaveBeenCalledTimes(1);
    expect(state.previewAssetSourceId).toBe("images:image-1");

    handlePackAssetClick(deps, { _event: { composedPath: () => [{}] } });
    expect(state.previewAssetSourceId).toBe("images:image-1");
    expect(deps.render).toHaveBeenCalledTimes(3);
  });

  it("opens a character's page from its card, picks sprites from their cards, and steps back to the pack where it was", () => {
    const { state, deps } = createStoreDeps();
    const pack = {
      ...storePack("pack-1"),
      description: [],
    };
    deps.store.startOpeningPack({ operationId: "operation-1", pack });
    deps.store.setPackDetails({ pack });
    deps.store.setPackPage({
      plan: {
        planId: "plan-1",
        package: {},
        resources: [
          {
            sourceId: "characters:character-1",
            resourceType: "characters",
            type: "character",
            name: "Character One",
            spriteCount: 3,
            spriteSections: [
              {
                id: undefined,
                folderNames: [],
                sprites: [
                  { id: "sprite-plain", name: "Plain" },
                  { id: "sprite-happy", name: "Happy" },
                ],
              },
              {
                id: "folder-faces",
                folderNames: ["Faces"],
                sprites: [{ id: "sprite-sad", name: "Sad" }],
              },
            ],
          },
        ],
      },
    });
    deps.refs.packScroll.scrollTop = 480;
    // The page's sprites' cards.
    const cards = ["sprite-plain", "sprite-happy", "sprite-sad"].map(
      (spriteId) => ({ dataset: { spriteId } }),
    );

    // The card opens the page on the first sprite.
    const characterCard = {
      dataset: { assetSourceId: "characters:character-1" },
    };
    handlePackAssetClick(deps, {
      _event: { composedPath: () => [{}, characterCard, {}] },
    });
    expect(state.step).toBe("character");
    expect(state.previewAssetSourceId).toBeUndefined();
    expect(state.characterSpriteId).toBe("sprite-plain");
    expect(deps.render).toHaveBeenCalled();

    handleCharacterSpriteClick(deps, {
      _event: { composedPath: () => [{}, cards[1], {}] },
    });
    expect(state.characterSpriteId).toBe("sprite-happy");
    handleCharacterSpriteClick(deps, { _event: { composedPath: () => [{}] } });
    expect(state.characterSpriteId).toBe("sprite-happy");

    const press = (key, card) => {
      const _event = {
        key,
        composedPath: () => [card],
        preventDefault: vi.fn(),
      };
      handleCharacterSpriteKeyDown(deps, { _event });
      return _event;
    };
    expect(press("Tab", cards[0]).preventDefault).not.toHaveBeenCalled();
    expect(state.characterSpriteId).toBe("sprite-happy");
    expect(press("Enter", cards[0]).preventDefault).toHaveBeenCalled();
    expect(state.characterSpriteId).toBe("sprite-plain");
    expect(press(" ", cards[1]).preventDefault).toHaveBeenCalled();
    expect(state.characterSpriteId).toBe("sprite-happy");

    expect(press("Enter", cards[2]).preventDefault).toHaveBeenCalled();
    expect(state.characterSpriteId).toBe("sprite-sad");
    // The details are beside the sprites, so no sheet opens.
    expect(state.isCharacterSheetOpen).toBe(false);

    // On a phone, a sprite's card, or Enter on it, opens its details in a
    // sheet. A tap outside it closes it, and Back closes it before the store.
    deps.browserEventsClient.getViewportWidth.mockReturnValue(768);
    handleCharacterSpriteClick(deps, {
      _event: { composedPath: () => [{}, cards[1], {}] },
    });
    expect(state.characterSpriteId).toBe("sprite-happy");
    expect(state.isCharacterSheetOpen).toBe(true);
    handleCharacterSheetClose(deps);
    expect(state.isCharacterSheetOpen).toBe(false);
    expect(press("Enter", cards[2]).preventDefault).toHaveBeenCalled();
    expect(state.characterSpriteId).toBe("sprite-sad");
    expect(state.isCharacterSheetOpen).toBe(true);
    handleDialogClose(deps);
    expect(state.isCharacterSheetOpen).toBe(false);
    expect(state.step).toBe("character");
    expect(deps.dispatchEvent).not.toHaveBeenCalled();
    deps.browserEventsClient.getViewportWidth.mockReturnValue(769);
    handleCharacterSpriteClick(deps, {
      _event: { composedPath: () => [{}, cards[1], {}] },
    });
    expect(state.isCharacterSheetOpen).toBe(false);

    // A group's header collapses it, by click, Enter or Space.
    const toggle = { dataset: { groupId: "folder-faces" } };
    handleCharacterGroupToggle(deps, { _event: { currentTarget: toggle } });
    expect(state.characterCollapsedGroupIds).toEqual(["folder-faces"]);
    const pressToggle = (key) => {
      const _event = { key, currentTarget: toggle, preventDefault: vi.fn() };
      handleCharacterGroupKeyDown(deps, { _event });
      return _event;
    };
    expect(pressToggle("Tab").preventDefault).not.toHaveBeenCalled();
    expect(state.characterCollapsedGroupIds).toEqual(["folder-faces"]);
    expect(pressToggle("Enter").preventDefault).toHaveBeenCalled();
    expect(state.characterCollapsedGroupIds).toEqual([]);

    // The pack page comes back scrolled to where it was, once rendered.
    deps.refs.packScroll.scrollTop = 0;
    deps.render.mockClear();
    deps.render.mockImplementation(() => {
      expect(deps.refs.packScroll.scrollTop).toBe(0);
    });
    handleCharacterBack(deps);
    expect(state.step).toBe("pack");
    expect(deps.render).toHaveBeenCalledTimes(1);
    expect(deps.refs.packScroll.scrollTop).toBe(480);
  });

  const openPackPage = async (deps, packId = "pack-1") => {
    deps.appService.getAssetStorePack.mockResolvedValue({
      ...storePack(packId),
      description: [],
      manifest: packManifest,
      mediaFileUrls: packMediaFileUrls,
    });
    deps.projectService.createResourceImportPlan.mockResolvedValue({
      valid: true,
      plan: { planId: `plan-${packId}`, package: {}, resources: [] },
    });
    await clickPack(deps, packId);
  };

  const creatorProfile = {
    id: "creator-1",
    name: "Creator One",
    avatarUrl: undefined,
    description: ["Makes transitions."],
    links: [{ label: "X", url: "https://x.example/creator" }],
  };

  const creatorPage = (
    packs = [creatorPack("pack-1"), creatorPack("pack-2")],
  ) => ({
    creator: creatorProfile,
    packs,
  });

  it("opens the pack's creator page with their packs from one request and steps back to the pack", async () => {
    const { state, deps } = createStoreDeps();
    deps.appService.listAssetStorePacks.mockResolvedValue({
      packs: [storePack("pack-1")],
    });
    openDialog(deps);
    await settle();
    await openPackPage(deps);
    deps.appService.listAssetStorePacks.mockClear();
    deps.appService.getAssetStoreCreator.mockResolvedValue(creatorPage());

    const loading = handlePackCreatorClick(deps);
    expect(state.step).toBe("creator");
    expect(state.creator.status).toBe("loading");
    await loading;

    expect(deps.appService.getAssetStoreCreator).toHaveBeenCalledTimes(1);
    expect(deps.appService.getAssetStoreCreator).toHaveBeenCalledWith({
      creatorId: "creator-1",
      requestId: expect.any(String),
    });
    expect(deps.appService.listAssetStorePacks).not.toHaveBeenCalled();
    expect(state.creator).toMatchObject({
      status: "ready",
      profile: creatorProfile,
    });
    expect(state.creator.packs.map((pack) => pack.id)).toEqual([
      "pack-1",
      "pack-2",
    ]);
    expect(
      dialogStore
        .selectViewData({ state })
        .creator.packs.map((pack) => pack.id),
    ).toEqual(["pack-1", "pack-2"]);

    handleCreatorBack(deps);
    expect(state.step).toBe("pack");
    handlePackCreatorClick(deps);
    expect(state.step).toBe("creator");
    expect(deps.appService.getAssetStoreCreator).toHaveBeenCalledTimes(1);
  });

  it.each(["pack", "back", "close"])(
    "stops profile continuations on %s and ignores late pages",
    async (exit) => {
      const { state, deps } = createStoreDeps();
      const { appService } = deps;
      appService.listAssetStorePacks.mockResolvedValue({
        packs: [storePack("pack-1")],
      });
      await openDialog(deps);
      await openPackPage(deps);
      const pending = deferred();
      appService.getAssetStoreCreator
        .mockResolvedValueOnce({ ...creatorPage(), nextCursor: "more" })
        .mockReturnValueOnce(pending.promise)
        .mockResolvedValueOnce(creatorPage([creatorPack("pack-3")]));
      const loading = handlePackCreatorClick(deps);
      await settle();
      const continuation = appService.getAssetStoreCreator.mock.calls[1][0];
      expect(continuation.cursor).toBe("more");
      if (exit === "pack") await clickPack(deps, "pack-1");
      if (exit === "back") await handleCreatorBack(deps);
      if (exit === "close") closeDialog(deps);
      expect(appService.cancelAssetStoreCreator).toHaveBeenCalledWith({
        requestId: continuation.requestId,
      });
      pending.resolve({
        ...creatorPage([creatorPack("stale")]),
        nextCursor: "later",
      });
      await loading;
      expect(appService.getAssetStoreCreator).toHaveBeenCalledTimes(2);
      if (exit === "close") return;
      if (exit === "pack") await handlePackBack(deps);
      if (exit === "back") await handlePackCreatorClick(deps);
      await settle();
      expect(appService.getAssetStoreCreator.mock.calls[2][0].cursor).toBe(
        "more",
      );
      expect(state.step).toBe("creator");
      expect(state.creator.packs.map((pack) => pack.id)).toEqual([
        "pack-1",
        "pack-2",
        "pack-3",
      ]);
    },
  );

  it("keeps an empty first page open until the first free pack arrives", async () => {
    const { state, deps } = createStoreDeps();
    deps.appService.listAssetStorePacks.mockResolvedValue({
      packs: [storePack("pack-1")],
    });
    await openDialog(deps);
    await openPackPage(deps);
    const pending = deferred();
    deps.appService.getAssetStoreCreator
      .mockResolvedValueOnce({ ...creatorPage([]), nextCursor: "a" })
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ ...creatorPage([]), nextCursor: "a" });
    const loading = handlePackCreatorClick(deps);
    await settle();
    expect(dialogStore.selectViewData({ state }).creator).toMatchObject({
      hasNoPacks: false,
      isLoadingMore: true,
    });
    pending.resolve({ ...creatorPage([creatorPack("free")]), nextCursor: "b" });
    await loading;
    expect(deps.appService.getAssetStoreCreator).toHaveBeenCalledTimes(3);
    const view = dialogStore.selectViewData({ state }).creator;
    expect(view.isFailed).toBe(true);
    expect(view.packs.map((pack) => pack.id)).toEqual(["free"]);
  });

  it("drops a creator page that arrives after a newer request", async () => {
    const { state, deps } = createStoreDeps();
    const stale = deferred();
    deps.appService.listAssetStorePacks.mockResolvedValue({
      packs: [storePack("pack-1")],
    });
    openDialog(deps);
    await settle();
    await openPackPage(deps);
    deps.appService.getAssetStoreCreator
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValueOnce(creatorPage([creatorPack("fresh")]));

    const first = handlePackCreatorClick(deps);
    await handleCreatorRetry(deps);
    stale.resolve(creatorPage([creatorPack("stale")]));
    await first;

    expect(state.creator.status).toBe("ready");
    expect(state.creator.packs.map((pack) => pack.id)).toEqual(["fresh"]);
  });

  it("steps back through a profile and the original pack to the same catalog page and position", async () => {
    const { state, deps } = createStoreDeps();
    const { discardResourceImportPlan, createResourceImportPlan } =
      deps.projectService;
    const list = deps.appService.listAssetStorePacks;
    list
      .mockResolvedValueOnce({ availableCategories, packs: [] })
      .mockResolvedValueOnce({ packs: [storePack("first")], nextCursor: "two" })
      .mockResolvedValueOnce({
        packs: [storePack("pack-1")],
        nextCursor: "three",
      })
      .mockResolvedValueOnce({ packs: [storePack("last")] });
    await openDialog(deps);
    typeSearch(deps, "  Footsteps ");
    await pick(deps, "soundEffects");
    await handleLoadMorePacks(deps);
    deps.refs.catalogScroll.scrollTop = 1450;
    await openPackPage(deps);
    deps.appService.getAssetStoreCreator.mockResolvedValue(creatorPage());
    await handlePackCreatorClick(deps);
    await openPackPage(deps, "pack-2");
    expect(discardResourceImportPlan).toHaveBeenCalledWith({
      planId: "plan-pack-1",
    });
    expect(state).toMatchObject({ step: "pack", planPackId: "pack-2" });
    handlePackBack(deps);
    expect(state.step).toBe("creator");
    expect(discardResourceImportPlan).toHaveBeenLastCalledWith({
      planId: "plan-pack-2",
    });

    createResourceImportPlan.mockResolvedValueOnce({
      valid: true,
      plan: { planId: "restored", package: {}, resources: [] },
    });
    await handleCreatorBack(deps);
    expect(state).toMatchObject({
      step: "pack",
      planPackId: "pack-1",
      pack: { id: "pack-1" },
    });
    expect(deps.appService.getAssetStorePack).toHaveBeenCalledTimes(2);
    deps.refs.catalogScroll = { scrollTop: 0 };
    handlePackBack(deps);
    expect(state.step).toBe("store");
    expect(discardResourceImportPlan).toHaveBeenCalledTimes(3);
    expect(discardResourceImportPlan).toHaveBeenLastCalledWith({
      planId: "restored",
    });
    expect(deps.refs.catalogScroll.scrollTop).toBe(1450);
    expect(state.catalog.searchText).toBe("  Footsteps ");
    expect(list).toHaveBeenCalledTimes(3);
    await handleLoadMorePacks(deps);
    expect(list).toHaveBeenLastCalledWith({
      categories: ["soundEffects"],
      query: "Footsteps",
      cursor: "three",
    });
    expect(state.catalog.packs.map((pack) => pack.id)).toEqual([
      "first",
      "pack-1",
      "last",
    ]);
  });

  it("returns from the creator page to the pack it was opened from, keeping its plan", async () => {
    const { state, deps } = createStoreDeps();
    deps.appService.listAssetStorePacks.mockResolvedValue({
      packs: [storePack("pack-1")],
    });
    openDialog(deps);
    await settle();
    await openPackPage(deps);
    deps.appService.getAssetStoreCreator.mockResolvedValue(creatorPage());
    await handlePackCreatorClick(deps);

    handleCreatorBack(deps);
    expect(state).toMatchObject({
      step: "pack",
      planPackId: "pack-1",
      plan: { planId: "plan-pack-1" },
    });
    expect(
      deps.projectService.discardResourceImportPlan,
    ).not.toHaveBeenCalled();
    handlePackBack(deps);
    expect(state.step).toBe("store");
    expect(deps.projectService.discardResourceImportPlan).toHaveBeenCalledWith({
      planId: "plan-pack-1",
    });
  });

  it("reopens a pack from its creator's page without looping Back between them", async () => {
    const { state, deps } = createStoreDeps();
    deps.appService.listAssetStorePacks.mockResolvedValue({
      packs: [storePack("pack-1")],
    });
    openDialog(deps);
    await settle();
    await openPackPage(deps);
    deps.appService.getAssetStoreCreator.mockResolvedValue(creatorPage());
    await handlePackCreatorClick(deps);

    // The same pack, from the creator's list, keeps its plan.
    await clickPack(deps, "pack-1");
    expect(state).toMatchObject({ step: "pack", planPackId: "pack-1" });
    expect(deps.appService.getAssetStorePack).toHaveBeenCalledTimes(1);
    expect(
      deps.projectService.discardResourceImportPlan,
    ).not.toHaveBeenCalled();

    handlePackBack(deps);
    expect(state.step).toBe("creator");
    await handleCreatorBack(deps);
    expect(state).toMatchObject({ step: "pack", planPackId: "pack-1" });
    expect(deps.appService.getAssetStorePack).toHaveBeenCalledTimes(1);
    expect(deps.projectService.createResourceImportPlan).toHaveBeenCalledTimes(
      1,
    );
    handlePackBack(deps);
    expect(state.step).toBe("store");
    expect(deps.projectService.discardResourceImportPlan).toHaveBeenCalledTimes(
      1,
    );
  });

  it("reaches the store list with Back after any way through packs and creator pages", async () => {
    const { state, deps } = createStoreDeps();
    deps.appService.listAssetStorePacks.mockResolvedValue({
      packs: [storePack("pack-1"), storePack("pack-2")],
    });
    deps.appService.getAssetStoreCreator.mockResolvedValue(creatorPage());
    const back = () =>
      state.step === "pack" ? handlePackBack(deps) : handleCreatorBack(deps);
    // Each move, where the page allows it.
    const moves = {
      pack1: () => state.step !== "pack" && openPackPage(deps, "pack-1"),
      pack2: () => state.step !== "pack" && openPackPage(deps, "pack-2"),
      creator: () => state.step === "pack" && handlePackCreatorClick(deps),
      back: () => state.step !== "store" && back(),
    };
    const paths = [[]];
    for (const path of paths) {
      if (path.length === 4) continue;
      for (const move of Object.keys(moves)) paths.push([...path, move]);
    }

    const { createResourceImportPlan, discardResourceImportPlan } =
      deps.projectService;
    for (const path of paths) {
      openDialog(deps);
      await settle();
      createResourceImportPlan.mockClear();
      discardResourceImportPlan.mockClear();
      for (const move of path) await moves[move]();
      // Back returns through the pages opened, at most one press each.
      let presses = 0;
      while (state.step !== "store" && presses <= path.length) {
        await back();
        presses += 1;
      }
      expect({ path, step: state.step }).toEqual({ path, step: "store" });
      // Every plan made was freed once, and closing frees none again.
      expect({
        path,
        freed: discardResourceImportPlan.mock.calls.length,
      }).toEqual({ path, freed: createResourceImportPlan.mock.calls.length });
      closeDialog(deps);
      expect(discardResourceImportPlan).toHaveBeenCalledTimes(
        createResourceImportPlan.mock.calls.length,
      );
    }
  });

  it("shows a missing creator's message and retries", async () => {
    const { state, deps } = createStoreDeps();
    deps.i18n = {
      resourceImportErrors: { asset_creator_not_found: "Creator gone." },
    };
    deps.appService.listAssetStorePacks.mockResolvedValue({
      packs: [storePack("pack-1")],
    });
    openDialog(deps);
    await settle();
    await openPackPage(deps);
    deps.appService.getAssetStoreCreator.mockRejectedValueOnce(
      Object.assign(new Error("raw"), { code: "asset_creator_not_found" }),
    );

    await handlePackCreatorClick(deps);
    expect(state.creator).toMatchObject({
      status: "error",
      error: { message: "Creator gone." },
    });

    deps.appService.getAssetStoreCreator.mockResolvedValue(creatorPage());
    await handleCreatorRetry(deps);
    expect(state.creator.status).toBe("ready");
    handleCreatorBack(deps);
    expect(state.step).toBe("pack");
  });

  it("opens a creator's link in the system browser and counts the click", () => {
    const { deps } = createStoreDeps();
    deps.store.startCreatorLoad({
      requestId: "request-1",
      creatorId: "creator-1",
    });
    // Opening the link never waits for the count.
    deps.appService.recordAssetStoreCreatorLinkClick.mockReturnValue(
      new Promise(() => {}),
    );

    handleCreatorLinkClick(deps, {
      _event: {
        composedPath: () => [{}, { dataset: { url: "https://x.example" } }],
      },
    });
    handleCreatorLinkClick(deps, { _event: { composedPath: () => [{}] } });

    expect(deps.appService.openUrl).toHaveBeenCalledTimes(1);
    expect(deps.appService.openUrl).toHaveBeenCalledWith("https://x.example");
    expect(deps.appService.recordAssetStoreCreatorLinkClick.mock.calls).toEqual(
      [[{ creatorId: "creator-1", url: "https://x.example" }]],
    );
  });
});

// A dialog opened on a package ZIP file or on a URL, with no store pages.
const openDialogOn = (deps, props) =>
  handleOnUpdate(deps, {
    oldProps: { open: false },
    newProps: { open: true, ...props },
  });

const packageFile = (name = "Pack One.zip") => new File(["zip"], name);

const packagePlan = (packageInfo = {}) => ({
  planId: "plan-1",
  package: packageInfo,
  resources: [{ sourceId: "images:image-1", name: "City" }],
});

const submitUrl = (deps, url) =>
  handleUrlFormAction(deps, {
    _event: {
      detail: { actionId: "import-url", values: { url }, valid: true },
    },
  });

const cancelledEvents = (deps) =>
  deps.dispatchEvent.mock.calls.filter(
    ([event]) => event.type === "import-cancelled",
  );

// A pack page with two sounds, an image and a character.
const openSoundPack = (deps) => {
  const pack = { ...storePack("pack-1"), description: [] };
  deps.store.startOpeningPack({ operationId: "operation-1", pack });
  deps.store.setPackDetails({ pack });
  deps.store.setPackPage({
    plan: {
      planId: "plan-1",
      package: {},
      resources: [
        ...["One", "Two"].map((name, index) => ({
          sourceId: `sounds:sound-${index + 1}`,
          resourceType: "sounds",
          type: "sound",
          name: `Theme ${name}`,
          largePreviewSourceId: `file-sound-${index + 1}`,
        })),
        {
          sourceId: "images:image-1",
          resourceType: "images",
          type: "image",
          name: "Forest",
          previewSourceId: "file-image-1",
          largePreviewSourceId: "file-image-1",
        },
        {
          sourceId: "characters:character-1",
          resourceType: "characters",
          type: "character",
          name: "Character One",
          spriteCount: 0,
          spriteSections: [],
        },
      ],
    },
  });
};

const clickAsset = (deps, assetSourceId) =>
  handlePackAssetClick(deps, {
    _event: { composedPath: () => [{}, { dataset: { assetSourceId } }, {}] },
  });

const createSoundDeps = () => {
  const { state, deps } = createStoreDeps();
  // Web Audio, which the sound bar needs.
  vi.stubGlobal("window", { AudioContext: class {} });
  deps.audioService = { unlock: vi.fn(async () => {}) };
  deps.appService.showAlert = vi.fn();
  deps.appService.getPlatform = () => "web";
  openSoundPack(deps);
  return { state, deps };
};

describe("resource-import-dialog sound bar", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("plays a sound's card in the bar at the bottom of the pack page instead of full screen, and another sound's in its place", () => {
    const { state, deps } = createSoundDeps();
    // Audio starts within the click, once the render has let go of the
    // sound playing before.
    const calls = [];
    deps.render.mockImplementation(() => calls.push("render"));
    deps.audioService.unlock.mockImplementation(async () => {
      calls.push("unlock");
    });

    clickAsset(deps, "sounds:sound-1");
    expect(state.playingSoundSourceId).toBe("sounds:sound-1");
    expect(state.previewAssetSourceId).toBeUndefined();
    expect(calls).toEqual(["render", "unlock"]);
    expect(dialogStore.selectViewData({ state })).toMatchObject({
      isAssetPreviewOpen: false,
      assetPreview: undefined,
      packSound: { name: "Theme One", sourceFileId: "file-sound-1" },
    });

    handlePackAssetKeyDown(deps, {
      _event: {
        key: "Enter",
        composedPath: () => [{ dataset: { assetSourceId: "sounds:sound-2" } }],
        preventDefault: vi.fn(),
      },
    });
    expect(dialogStore.selectViewData({ state }).packSound).toEqual({
      name: "Theme Two",
      sourceFileId: "file-sound-2",
    });

    // An image still opens full screen, over the bar.
    clickAsset(deps, "images:image-1");
    expect(state.previewAssetSourceId).toBe("images:image-1");
    expect(state.playingSoundSourceId).toBe("sounds:sound-2");
  });

  it("says that audio is unavailable instead of opening the bar", () => {
    const { state, deps } = createSoundDeps();
    vi.stubGlobal("window", {});

    clickAsset(deps, "sounds:sound-1");
    expect(deps.appService.showAlert).toHaveBeenCalledTimes(1);
    expect(deps.audioService.unlock).not.toHaveBeenCalled();
    expect(state.playingSoundSourceId).toBeUndefined();
    expect(deps.render).not.toHaveBeenCalled();
  });

  it("closes the bar from its player's close button, and Escape closes it before the store", () => {
    const { state, deps } = createSoundDeps();
    clickAsset(deps, "sounds:sound-1");

    handlePackSoundBarClose(deps);
    expect(state.playingSoundSourceId).toBeUndefined();
    expect(dialogStore.selectViewData({ state }).packSound).toBeUndefined();

    clickAsset(deps, "sounds:sound-1");
    handleDialogDismiss(deps);
    expect(state.playingSoundSourceId).toBeUndefined();
    expect(state.step).toBe("pack");
    expect(deps.dispatchEvent).not.toHaveBeenCalled();

    handleDialogDismiss(deps);
    expect(deps.dispatchEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "import-cancelled" }),
    );
  });

  it("closes the store from its close button while a sound plays", () => {
    const { deps } = createSoundDeps();
    clickAsset(deps, "sounds:sound-1");

    handleDialogClose(deps);
    expect(deps.dispatchEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "import-cancelled" }),
    );
  });

  it("stops the sound when the pack page is left, so coming back plays nothing", async () => {
    const { state, deps } = createSoundDeps();
    deps.appService.getAssetStoreCreator.mockResolvedValue({
      creator: { id: "creator-1", name: "Creator One", links: [] },
      packs: [],
    });
    const leaves = [
      ["Import", () => handlePackImport(deps), () => handleSelectionBack(deps)],
      [
        "a character's page",
        () => clickAsset(deps, "characters:character-1"),
        () => handleCharacterBack(deps),
      ],
      [
        "the creator's page",
        () => handlePackCreatorClick(deps),
        () => handleCreatorBack(deps),
      ],
    ];
    for (const [page, leave, comeBack] of leaves) {
      clickAsset(deps, "sounds:sound-1");
      await leave();
      expect(state.playingSoundSourceId, page).toBeUndefined();
      comeBack();
      expect(state.step, page).toBe("pack");
      expect(dialogStore.selectViewData({ state }).packSound, page).toBe(
        undefined,
      );
    }

    clickAsset(deps, "sounds:sound-1");
    handlePackBack(deps);
    expect(state.step).toBe("store");
    expect(state.playingSoundSourceId).toBeUndefined();
  });
});

describe("resource-import-dialog from a zip file", () => {
  it("reads the package while showing that it loads, then opens its selection", async () => {
    const { state, deps } = createStoreDeps();
    const file = packageFile();
    const planned = deferred();
    deps.projectService.createResourceImportPlan.mockReturnValue(
      planned.promise,
    );

    const opening = openDialogOn(deps, { source: "zip", file });

    expect(state).toMatchObject({ source: "zip", step: "loading" });
    expect(dialogStore.selectViewData({ state })).toMatchObject({
      dialogTitle: "Import from Zip File",
      isLoadingStep: true,
      isStoreStep: false,
      loadingLabel: "Reading the asset package",
    });
    expect(deps.projectService.createResourceImportPlan).toHaveBeenCalledWith({
      zip: { file },
      link: undefined,
      operationId: state.operationId,
      fallbackDependencyFolderName: "Pack One",
    });
    expect(deps.appService.listAssetStorePacks).not.toHaveBeenCalled();

    planned.resolve({ valid: true, plan: packagePlan() });
    await opening;

    expect(state).toMatchObject({
      step: "selection",
      plan: { planId: "plan-1" },
      operationId: undefined,
    });
    // An exported package has no name of its own, so the file's shows.
    expect(dialogStore.selectViewData({ state })).toMatchObject({
      isSelectionStep: true,
      isLoadingStep: false,
      packageName: "Pack One",
      hasPackageMetadata: true,
      pack: undefined,
    });
    expect(deps.appService.showToast).not.toHaveBeenCalled();
  });

  it("shows the package's own name when its manifest has one", async () => {
    const { state, deps } = createStoreDeps();
    deps.projectService.createResourceImportPlan.mockResolvedValue({
      valid: true,
      plan: packagePlan({ name: "Fantasy UI" }),
    });

    await openDialogOn(deps, { source: "zip", file: packageFile() });

    expect(dialogStore.selectViewData({ state }).packageName).toBe(
      "Fantasy UI",
    );
  });

  it("opens with the dialog already open when it mounts", async () => {
    const { state, deps } = createStoreDeps();
    deps.props = { open: true, source: "zip", file: packageFile() };
    deps.projectService.createResourceImportPlan.mockResolvedValue({
      valid: true,
      plan: packagePlan(),
    });

    const cleanup = handleBeforeMount(deps);
    await settle();

    expect(state).toMatchObject({ step: "selection", source: "zip" });
    cleanup();
    expect(deps.projectService.discardResourceImportPlan).toHaveBeenCalledWith({
      planId: "plan-1",
    });
  });

  it("closes with a toast that says why when the file is not a package", async () => {
    const { state, deps } = createStoreDeps();
    deps.i18n = {
      resourceImportErrors: { package_invalid: "That is not a package." },
    };
    deps.projectService.createResourceImportPlan.mockResolvedValue({
      valid: false,
      error: { code: "package_invalid", message: "raw text" },
    });

    await openDialogOn(deps, { source: "zip", file: packageFile() });

    expect(deps.appService.showToast).toHaveBeenCalledWith({
      message: "That is not a package.",
      status: "error",
    });
    expect(cancelledEvents(deps)).toHaveLength(1);
    expect(state).toMatchObject({ plan: undefined, operationId: undefined });
    expect(
      deps.projectService.discardResourceImportPlan,
    ).not.toHaveBeenCalled();
  });

  it("closes from Back on the selection, freeing the plan once", async () => {
    const { state, deps } = createStoreDeps();
    deps.projectService.createResourceImportPlan.mockResolvedValue({
      valid: true,
      plan: packagePlan(),
    });
    await openDialogOn(deps, { source: "zip", file: packageFile() });

    handleSelectionBack(deps);

    expect(cancelledEvents(deps)).toHaveLength(1);
    expect(state.plan).toBeUndefined();
    closeDialog(deps);
    expect(deps.projectService.discardResourceImportPlan).toHaveBeenCalledTimes(
      1,
    );
    expect(deps.projectService.discardResourceImportPlan).toHaveBeenCalledWith({
      planId: "plan-1",
    });
  });

  it("frees the plan when the dialog closes from its close button", async () => {
    const { deps } = createStoreDeps();
    deps.projectService.createResourceImportPlan.mockResolvedValue({
      valid: true,
      plan: packagePlan(),
    });
    await openDialogOn(deps, { source: "zip", file: packageFile() });

    handleDialogClose(deps);

    expect(deps.projectService.discardResourceImportPlan).toHaveBeenCalledWith({
      planId: "plan-1",
    });
    expect(cancelledEvents(deps)).toHaveLength(1);
  });

  it("stops reading when the dialog closes, and frees a plan that still arrives", async () => {
    const { state, deps } = createStoreDeps();
    const planned = deferred();
    deps.projectService.createResourceImportPlan.mockReturnValue(
      planned.promise,
    );
    const opening = openDialogOn(deps, { source: "zip", file: packageFile() });
    const { operationId } = state;

    handleLoadingCancel(deps);
    closeDialog(deps);

    expect(deps.projectService.cancelResourceImport).toHaveBeenCalledWith({
      operationId,
    });
    expect(cancelledEvents(deps)).toHaveLength(1);
    planned.resolve({ valid: true, plan: packagePlan() });
    await opening;
    expect(state.plan).toBeUndefined();
    expect(state.step).not.toBe("selection");
    expect(deps.projectService.discardResourceImportPlan).toHaveBeenCalledWith({
      planId: "plan-1",
    });
    expect(deps.appService.showToast).not.toHaveBeenCalled();
  });

  it("drops the result of a file whose dialog was opened again on another", async () => {
    const { state, deps } = createStoreDeps();
    const first = deferred();
    deps.projectService.createResourceImportPlan
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({
        valid: true,
        plan: { ...packagePlan(), planId: "plan-2" },
      });
    const opening = openDialogOn(deps, { source: "zip", file: packageFile() });
    closeDialog(deps);
    await openDialogOn(deps, {
      source: "zip",
      file: packageFile("Pack Two.zip"),
    });

    first.resolve({ valid: false, error: { code: "package_invalid" } });
    await opening;

    expect(state).toMatchObject({
      step: "selection",
      plan: { planId: "plan-2" },
    });
    expect(deps.appService.showToast).not.toHaveBeenCalled();
    expect(dialogStore.selectViewData({ state }).packageName).toBe("Pack Two");
  });

  it("closes when it is opened without a file", () => {
    const { deps } = createStoreDeps();

    openDialogOn(deps, { source: "zip" });

    expect(cancelledEvents(deps)).toHaveLength(1);
    expect(deps.projectService.createResourceImportPlan).not.toHaveBeenCalled();
  });
});

describe("resource-import-dialog from a URL", () => {
  it("opens on the URL form without requesting anything", () => {
    const { state, deps } = createStoreDeps();

    openDialogOn(deps, { source: "url" });

    expect(state).toMatchObject({ source: "url", step: "url" });
    const view = dialogStore.selectViewData({ state });
    expect(view).toMatchObject({
      dialogTitle: "Import from URL",
      isUrlStep: true,
      isStoreStep: false,
      urlDefaultValues: { url: "" },
    });
    // The help is the label's hint, not a description under the field.
    const [field] = view.urlForm.fields;
    expect(field).toMatchObject({
      name: "url",
      type: "input-text",
      label: "Package URL",
      required: { message: "Enter the package URL." },
    });
    expect(field.tooltip.content).toContain("asset-package.json");
    expect(field.description).toBeUndefined();
    expect(view.urlForm.actions.buttons.map((button) => button.id)).toEqual([
      "cancel",
      "import-url",
    ]);
    expect(deps.render).toHaveBeenCalled();
    expect(deps.appService.listAssetStorePacks).not.toHaveBeenCalled();
    expect(deps.projectService.createResourceImportPlan).not.toHaveBeenCalled();
  });

  it("reads the package at the URL, then opens its selection", async () => {
    const { state, deps } = createStoreDeps();
    const planned = deferred();
    deps.projectService.createResourceImportPlan.mockReturnValue(
      planned.promise,
    );
    openDialogOn(deps, { source: "url" });

    const submitting = submitUrl(
      deps,
      "  https://assets.example/packs/Pack%20One.zip?token=1 ",
    );

    expect(state).toMatchObject({
      step: "loading",
      urlValue: "https://assets.example/packs/Pack%20One.zip?token=1",
    });
    expect(deps.projectService.validateResourceImportUrl).toHaveBeenCalledWith({
      url: "https://assets.example/packs/Pack%20One.zip?token=1",
    });
    expect(deps.projectService.createResourceImportPlan).toHaveBeenCalledWith({
      zip: undefined,
      link: "https://assets.example/packs/Pack%20One.zip?token=1",
      operationId: state.operationId,
      fallbackDependencyFolderName: "Pack One",
    });

    planned.resolve({ valid: true, plan: packagePlan() });
    await submitting;

    expect(state).toMatchObject({
      step: "selection",
      plan: { planId: "plan-1" },
    });
    expect(dialogStore.selectViewData({ state })).toMatchObject({
      isSelectionStep: true,
      packageName: "Pack One",
    });
  });

  it("shows why a URL cannot be used, keeping what was typed", async () => {
    const { state, deps } = createStoreDeps();
    deps.i18n = {
      resourceImportErrors: { unsupported_protocol: "Use an HTTPS link." },
    };
    deps.projectService.validateResourceImportUrl.mockReturnValue({
      valid: false,
      error: { code: "unsupported_protocol", message: "raw text" },
    });
    openDialogOn(deps, { source: "url" });
    const { formKey } = state;

    await submitUrl(deps, "http://assets.example/pack.zip");

    expect(state).toMatchObject({
      step: "url",
      urlValue: "http://assets.example/pack.zip",
      error: { message: "Use an HTTPS link." },
    });
    expect(dialogStore.selectViewData({ state })).toMatchObject({
      isUrlStep: true,
      errorMessage: "Use an HTTPS link.",
      urlDefaultValues: { url: "http://assets.example/pack.zip" },
    });
    expect(state.formKey).toBeGreaterThan(formKey);
    expect(deps.projectService.createResourceImportPlan).not.toHaveBeenCalled();
  });

  it("does nothing while the form says the URL is missing", async () => {
    const { state, deps } = createStoreDeps();
    openDialogOn(deps, { source: "url" });

    await handleUrlFormAction(deps, {
      _event: {
        detail: { actionId: "import-url", values: { url: "" }, valid: false },
      },
    });

    expect(state).toMatchObject({ step: "url", error: undefined });
    expect(
      deps.projectService.validateResourceImportUrl,
    ).not.toHaveBeenCalled();
    expect(deps.projectService.createResourceImportPlan).not.toHaveBeenCalled();
  });

  it("returns to the form with the error when the package cannot be read", async () => {
    const { state, deps } = createStoreDeps();
    deps.i18n = {
      resourceImportErrors: {
        package_link_unsupported: "That link is not a package.",
      },
    };
    deps.projectService.createResourceImportPlan
      .mockResolvedValueOnce({
        valid: false,
        error: { code: "package_link_unsupported" },
      })
      .mockResolvedValueOnce({ valid: true, plan: packagePlan() });
    openDialogOn(deps, { source: "url" });

    await submitUrl(deps, "https://assets.example/page");

    expect(state).toMatchObject({
      step: "url",
      urlValue: "https://assets.example/page",
      error: { message: "That link is not a package." },
      operationId: undefined,
      plan: undefined,
    });
    expect(cancelledEvents(deps)).toHaveLength(0);
    expect(deps.appService.showToast).not.toHaveBeenCalled();

    // A corrected URL imports, and the error is gone.
    await submitUrl(deps, "https://assets.example/pack.zip");
    expect(state).toMatchObject({ step: "selection", error: undefined });
  });

  it("returns to the form when reading is cancelled, and frees a plan that still arrives", async () => {
    const { state, deps } = createStoreDeps();
    const planned = deferred();
    deps.projectService.createResourceImportPlan.mockReturnValue(
      planned.promise,
    );
    openDialogOn(deps, { source: "url" });
    const submitting = submitUrl(deps, "https://assets.example/pack.zip");
    const { operationId } = state;

    handleLoadingCancel(deps);

    expect(deps.projectService.cancelResourceImport).toHaveBeenCalledWith({
      operationId,
    });
    expect(state).toMatchObject({
      step: "url",
      urlValue: "https://assets.example/pack.zip",
      error: undefined,
    });
    expect(cancelledEvents(deps)).toHaveLength(0);
    planned.resolve({ valid: true, plan: packagePlan() });
    await submitting;
    expect(state).toMatchObject({ step: "url", plan: undefined });
    expect(deps.projectService.discardResourceImportPlan).toHaveBeenCalledWith({
      planId: "plan-1",
    });
  });

  it("closes from the form's Cancel, and from Back on the selection, freeing the plan", async () => {
    const { state, deps } = createStoreDeps();
    deps.projectService.createResourceImportPlan.mockResolvedValue({
      valid: true,
      plan: packagePlan(),
    });
    openDialogOn(deps, { source: "url" });

    await handleUrlFormAction(deps, {
      _event: { detail: { actionId: "cancel", values: { url: "" } } },
    });
    expect(cancelledEvents(deps)).toHaveLength(1);
    expect(
      deps.projectService.discardResourceImportPlan,
    ).not.toHaveBeenCalled();

    await submitUrl(deps, "https://assets.example/pack.zip");
    handleSelectionBack(deps);

    expect(cancelledEvents(deps)).toHaveLength(2);
    expect(state.plan).toBeUndefined();
    expect(deps.projectService.discardResourceImportPlan).toHaveBeenCalledTimes(
      1,
    );
  });

  it("forgets the last URL and source when it opens again on the store", async () => {
    const { state, deps } = createStoreDeps();
    deps.appService.listAssetStorePacks.mockResolvedValue({ packs: [] });
    deps.projectService.validateResourceImportUrl.mockReturnValue({
      valid: false,
      error: { code: "invalid_url" },
    });
    openDialogOn(deps, { source: "url" });
    await submitUrl(deps, "not a url");
    expect(state).toMatchObject({ urlValue: "not a url" });
    closeDialog(deps);

    openDialog(deps);
    await settle();

    expect(state).toMatchObject({
      source: "store",
      step: "store",
      urlValue: "",
    });
    expect(dialogStore.selectViewData({ state }).dialogTitle).toBe(
      "Asset Store",
    );
    expect(deps.appService.listAssetStorePacks).toHaveBeenCalledTimes(1);
  });
});
