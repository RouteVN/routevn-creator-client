import { describe, expect, it } from "vitest";
import {
  clearCatalogCategories,
  clearPlan,
  clearSearchPopoverFocusPending,
  closeAssetPreview,
  openCharacterPage,
  returnFromCharacterPage,
  selectIsCharacterAsset,
  selectPackScrollTop,
  showCharacterSprite,
  closeCharacterSheet,
  selectIsCharacterSheetOpen,
  toggleCharacterGroup,
  closeSearchPopover,
  openSearchPopover,
  returnFromCreatorPage,
  selectSearchPopoverFocusPending,
  setCreatorError,
  setCreatorPage,
  startCreatorLoad,
  createInitialState,
  openAssetPreview,
  openPackStep,
  openStoreStep,
  reopenLoadedPlan,
  selectChoiceFieldValues,
  selectViewData,
  setAllResourcesSelected,
  setCatalogError,
  setCatalogPage,
  setCatalogQuery,
  setPackDetails,
  setPackLoadError,
  setPackPage,
  setResourceSelected,
  setSearchText,
  togglePackGroup,
  setPlan,
  startCatalogLoad,
  startLoadingPackage,
  startOpeningPack,
  openUrlStep,
  selectCatalogCategories,
  syncFromProps,
  toggleCatalogCategory,
} from "../../src/components/resource-import-dialog/resource-import-dialog.store.js";
import { EN_I18N, JA_I18N, RU_I18N } from "../support/i18n.js";

const createMultiResourcePlan = () => ({
  planId: "plan-1",
  package: {
    name: "Pack",
    version: "1.0.0",
    defaultFolderName: "Imported Transforms",
  },
  resources: [
    {
      sourceId: "source.one",
      resourceType: "transforms",
      type: "transform",
      name: "Transform One",
      description: "First transform",
      previewSourceId: "file.transform-one",
    },
    {
      sourceId: "source.two",
      resourceType: "transforms",
      type: "transform",
      name: "Transform Two",
      description: "Second transform",
      previewSourceId: "file.transform-two",
      previewKind: "video",
    },
  ],
  reviewSections: [
    {
      resourceType: "transforms",
      items: [
        {
          kind: "folder",
          sourceId: "transforms:folder-one",
          name: "Folder One",
          depth: 0,
        },
        { kind: "resources", sourceIds: ["source.one"], depth: 1 },
        {
          kind: "folder",
          sourceId: "transforms:folder-two",
          name: "Folder Two",
          depth: 0,
        },
        { kind: "resources", sourceIds: ["source.two"], depth: 1 },
      ],
    },
  ],
  warnings: [
    {
      code: "name_conflict",
      message: "A transform with this name already exists.",
    },
  ],
});

describe("resource-import-dialog.store", () => {
  it("opens on the asset store while its first page loads", () => {
    const state = createInitialState();
    syncFromProps({ state }, { props: { open: true } });
    startCatalogLoad({ state }, { requestId: "request-1" });

    const view = selectViewData({ state, i18n: {} });

    expect(view).toMatchObject({
      isStoreStep: true,
      isSelectionStep: false,
      form: undefined,
      catalog: {
        storeTitle: "Asset Store",
        isCatalogLoading: true,
        isCatalogEmpty: false,
        isCatalogFailed: false,
        hasMorePacks: false,
        packs: [],
      },
    });
  });

  it("shows store packs with localized card labels", () => {
    const state = createInitialState();
    startCatalogLoad({ state }, { requestId: "request-1" });
    setCatalogPage(
      { state },
      {
        packs: [
          {
            id: "pack-1",
            title: "Pack One",
            summary: "Forest backgrounds.",
            assetCounts: [
              { assetType: "IMAGES", count: 40 },
              { assetType: "SOUNDS", count: 2 },
            ],
            assetCount: 42,
            coverUrl: "https://files.example/cover.png",
            creator: {
              id: "creator-1",
              name: "Creator One",
              avatarUrl: "https://files.example/avatar.png",
            },
          },
        ],
        nextCursor: "cursor-2",
      },
    );

    const view = selectViewData({
      state,
      i18n: {
        resourceImport: {
          imageCount_one: "{count} picture",
          imageCount_other: "{count} pictures",
          openPackLabel: "View {name}",
        },
      },
    });

    expect(view.catalog.packs).toEqual([
      {
        id: "pack-1",
        title: "Pack One",
        summary: "Forest backgrounds.",
        coverUrl: "https://files.example/cover.png",
        creatorName: "Creator One",
        creatorAvatarUrl: "https://files.example/avatar.png",
        openLabel: "View Pack One",
      },
    ]);
    expect(view.catalog).toMatchObject({
      isCatalogLoading: false,
      hasMorePacks: true,
      isLoadingMorePacks: false,
    });

    startCatalogLoad({ state }, { requestId: "request-2", cursor: "cursor-2" });
    expect(selectViewData({ state, i18n: {} }).catalog).toMatchObject({
      isCatalogLoading: false,
      isLoadingMorePacks: true,
      hasMorePacks: false,
    });
    expect(state.catalog.packs).toHaveLength(1);
  });

  it("shows the empty and failed store states", () => {
    const state = createInitialState();
    startCatalogLoad({ state }, { requestId: "request-1" });
    setCatalogPage({ state }, { packs: [] });
    expect(selectViewData({ state, i18n: {} }).catalog).toMatchObject({
      isCatalogEmpty: true,
      catalogEmptyLabel: "No asset packs are available yet.",
    });

    startCatalogLoad({ state }, { requestId: "request-2" });
    setCatalogError({ state }, { cursor: undefined });
    expect(selectViewData({ state, i18n: {} }).catalog).toMatchObject({
      isCatalogLoading: false,
      isCatalogEmpty: false,
      isCatalogFailed: true,
      retryLabel: "Try Again",
      hasMorePacks: false,
    });
  });

  it("tells an empty search apart from an empty store", () => {
    const state = createInitialState();
    setCatalogQuery({ state }, { query: "dragon" });
    startCatalogLoad({ state }, { requestId: "request-1" });
    setCatalogPage({ state }, { packs: [] });

    expect(selectViewData({ state, i18n: {} }).catalog).toMatchObject({
      isCatalogEmpty: false,
      isNoResults: true,
      noResultsLabel: "No asset packs match your search.",
      searchLabel: "Search asset packs",
    });

    setCatalogQuery({ state }, { query: "" });
    expect(selectViewData({ state, i18n: {} }).catalog).toMatchObject({
      isCatalogEmpty: true,
      isNoResults: false,
    });
  });

  it("opens the phone search popover under its button and focuses it once", () => {
    const state = createInitialState();
    syncFromProps({ state }, { props: { open: true } });
    expect(selectViewData({ state, i18n: {} }).catalog).toMatchObject({
      searchButtonVariant: "ol",
      clearSearchLabel: "Clear",
      clearSearchDisabled: true,
    });
    setSearchText({ state }, { value: "fo" });
    expect(
      selectViewData({
        state,
        i18n: { resourceImport: { clearButton: "Effacer" } },
      }).catalog,
    ).toMatchObject({
      clearSearchLabel: "Effacer",
      clearSearchDisabled: false,
    });

    openSearchPopover({ state }, { position: { x: 340, y: 56 } });
    expect(selectViewData({ state, i18n: {} }).searchPopover).toEqual({
      isOpen: true,
      focusPending: true,
      position: { x: 340, y: 56 },
    });
    expect(selectSearchPopoverFocusPending({ state })).toBe(true);
    clearSearchPopoverFocusPending({ state });
    expect(selectSearchPopoverFocusPending({ state })).toBe(false);

    // The button stays filled while a search narrows the list.
    setCatalogQuery({ state }, { query: "forest" });
    closeSearchPopover({ state });
    expect(selectViewData({ state, i18n: {} })).toMatchObject({
      searchPopover: { isOpen: false, focusPending: false },
      catalog: { searchButtonVariant: "pr" },
    });

    // Reopening the dialog starts with the popover closed.
    openSearchPopover({ state }, { position: { x: 340, y: 56 } });
    syncFromProps({ state }, { props: { open: false } });
    syncFromProps({ state }, { props: { open: true } });
    expect(state.searchPopover.isOpen).toBe(false);
  });

  it("groups the pack's assets by folder, labelled with their path, and collapses a group", () => {
    const state = createInitialState();
    const plan = createMultiResourcePlan();
    plan.reviewSections = [
      {
        resourceType: "transforms",
        items: [
          {
            kind: "folder",
            sourceId: "transforms:folder-one",
            name: "Folder One",
            depth: 0,
          },
          {
            kind: "folder",
            sourceId: "transforms:folder-two",
            name: "Folder Two",
            depth: 1,
            parentSourceId: "transforms:folder-one",
          },
          {
            kind: "resources",
            sourceIds: ["source.two"],
            depth: 2,
            parentSourceId: "transforms:folder-two",
          },
          { kind: "resources", sourceIds: ["source.one"], depth: 0 },
        ],
      },
    ];
    const pack = {
      id: "pack-1",
      title: "Pack One",
      assetCounts: [{ assetType: "TRANSFORMS", count: 2 }],
      assetCount: 2,
      creator: { id: "creator-1", name: "Creator One" },
    };
    startOpeningPack({ state }, { operationId: "operation-1", pack });
    setPackPage({ state }, { plan });
    const groups = () =>
      selectViewData({
        state,
        i18n: { resourceTypes: { transforms: "トランスフォーム" } },
      }).packGroups.map((group) => ({
        key: group.key,
        label: group.label,
        isCollapsed: group.isCollapsed,
        expanded: group.expanded,
        sourceIds: group.resources.map((resource) => resource.sourceId),
      }));

    expect(groups()).toEqual([
      {
        key: "transforms",
        label: "トランスフォーム",
        isCollapsed: false,
        expanded: "true",
        sourceIds: ["source.one"],
      },
      {
        key: "transforms:folder-two",
        label: "トランスフォーム > Folder One > Folder Two",
        isCollapsed: false,
        expanded: "true",
        sourceIds: ["source.two"],
      },
    ]);

    // On the resource choice, a folder's resources line up with its header.
    expect(
      selectViewData({ state, i18n: {} }).resourceSections[0].groups.map(
        (group) => [group.kind, group.indent],
      ),
    ).toEqual([
      ["folder", 0],
      ["folder", 16],
      ["resources", 16],
      ["resources", 0],
    ]);

    togglePackGroup({ state }, { key: "transforms:folder-two" });
    expect(groups()[1]).toMatchObject({ isCollapsed: true, expanded: "false" });
    togglePackGroup({ state }, { key: "transforms:folder-two" });
    expect(groups()[1].isCollapsed).toBe(false);

    togglePackGroup({ state }, { key: "transforms" });
    startOpeningPack({ state }, { operationId: "operation-2", pack });
    setPackPage({ state }, { plan });
    expect(groups()[0].isCollapsed).toBe(false);
  });

  it("opens a pack's page at once from its card, then fills in its details and assets", () => {
    const state = createInitialState();
    const creator = {
      id: "creator-1",
      name: "Creator One",
      avatarUrl: undefined,
    };
    startOpeningPack(
      { state },
      {
        operationId: "operation-1",
        pack: {
          id: "pack-1",
          title: "Pack One",
          coverUrl: "https://files.example/cover.png",
          releasedAt: 1786492800000,
          assetCounts: [{ assetType: "IMAGES", count: 12 }],
          assetCount: 12,
          creator,
        },
      },
    );
    let view = selectViewData({ state, i18n: {} });
    expect(view).toMatchObject({ isPackStep: true, isSelectionStep: false });
    // A store list card's creator and release date show at once; a card has
    // no description, so the page shows none until the details load.
    expect(view.pack).toMatchObject({
      title: "Pack One",
      coverUrl: "https://files.example/cover.png",
      creatorName: "Creator One",
      creatorLabel: "Creator",
      openCreatorLabel: "View Creator One",
      description: [],
      releaseNotes: undefined,
      released: "Aug 12, 2026",
      versionName: undefined,
      isLoadingAssets: true,
      importDisabled: true,
      assetsLoadingLabel: "Loading assets",
      assetPlaceholders: [0, 1, 2, 3, 4, 5, 6, 7],
    });
    expect(view.packGroups).toEqual([]);

    setPackDetails(
      { state },
      {
        pack: {
          id: "pack-1",
          title: "Pack One",
          coverUrl: "https://files.example/cover.png",
          assetCounts: [
            { assetType: "IMAGES", count: 1 },
            { assetType: "TRANSFORMS", count: 1 },
          ],
          assetCount: 2,
          description: [
            { text: "First paragraph." },
            { text: "Second paragraph." },
          ],
          versionName: "1.0.0",
          releaseNotes: "Adds masks.\nFixes fades.",
          releasedAt: 1786492800000,
          updatedAt: undefined,
          creator,
        },
      },
    );
    view = selectViewData({ state, i18n: {} });
    // The details replace the card.
    expect(view.pack).not.toHaveProperty("screenshotUrls");
    expect(view.pack).toMatchObject({
      id: "pack-1",
      description: [
        { text: "First paragraph." },
        { text: "Second paragraph." },
      ],
      versionName: "1.0.0",
      released: "Aug 12, 2026",
      updated: undefined,
      releaseNotes: "Adds masks.\nFixes fades.",
      releaseNotesTitle: "What's new",
      assetsTitle: "Assets in this pack",
      isLoadingAssets: true,
      importDisabled: true,
    });

    setPackPage({ state }, { plan: createMultiResourcePlan() });
    view = selectViewData({ state, i18n: {} });
    expect(view.pack).toMatchObject({
      isLoadingAssets: false,
      importDisabled: false,
    });
    expect(view.pack).not.toHaveProperty("downloadSize");
    expect(view.pack).not.toHaveProperty("assetCountLabels");
    expect(view.resourceSections[0].groups).toHaveLength(4);
    expect(state.operationId).toBeUndefined();

    reopenLoadedPlan({ state });
    expect(state.step).toBe("selection");
    // Choices are kept in the store, so stepping back and in again keeps them.
    setResourceSelected(
      { state },
      { sourceId: state.plan.resources[0].sourceId, selected: false },
    );
    openPackStep({ state });
    expect(state.step).toBe("pack");
    reopenLoadedPlan({ state });
    expect(state.reviewValues.resource_0_include).toBe(false);
    openPackStep({ state });
    openStoreStep({ state });

    expect(state).toMatchObject({
      step: "store",
      planPackId: "pack-1",
      plan: { planId: "plan-1" },
    });
  });

  it("keeps a pack page that failed to load open under its error", () => {
    const state = createInitialState();
    startOpeningPack(
      { state },
      {
        operationId: "operation-1",
        pack: {
          id: "pack-1",
          title: "Pack One",
          assetCounts: [{ assetType: "TRANSFORMS", count: 2 }],
          assetCount: 2,
          creator: { id: "creator-1", name: "Creator One" },
        },
      },
    );
    setPackLoadError({ state }, { error: { message: "Package unavailable." } });

    const view = selectViewData({ state, i18n: {} });
    expect(view).toMatchObject({
      isPackStep: true,
      errorMessage: "Package unavailable.",
    });
    expect(view.pack).toMatchObject({
      title: "Pack One",
      isLoadingAssets: false,
      importDisabled: true,
    });
    expect(state.operationId).toBeUndefined();
  });

  it("asks where each link of the selection goes, starting at a target of the same name", () => {
    const state = createInitialState();
    const plan = createMultiResourcePlan();
    plan.resources[0].linkIds = ["link.start", "link.menu"];
    plan.resources[1].linkIds = [];
    plan.resources[1].packageDependencySourceIds = ["dependency.menu"];
    plan.dependencies = [
      {
        sourceId: "dependency.menu",
        name: "Menu Page",
        linkIds: ["link.title"],
      },
    ];
    plan.links = [
      {
        id: "link.start",
        kind: "section",
        name: "Start",
        sceneName: "Title",
      },
      { id: "link.title", kind: "scene", name: "Elsewhere" },
      {
        id: "link.menu",
        kind: "layout",
        name: "Menu Page",
        layoutType: "general",
      },
    ];
    setPlan(
      { state },
      {
        plan,
        projectTargets: {
          sections: [
            {
              value: "section-1",
              label: "Prologue / Start",
              name: "Start",
              sceneName: "Prologue",
            },
            {
              value: "section-2",
              label: "Title / Start",
              name: "Start",
              sceneName: "Title",
            },
          ],
          scenes: [{ value: "scene-1", label: "Title", name: "Title" }],
          resourcesByType: {
            layouts: [
              {
                value: "layout-1",
                label: "Menu Page",
                name: "Menu Page",
                layoutType: "general",
              },
              {
                value: "layout-2",
                label: "Confirm",
                name: "Confirm",
                layoutType: "confirmDialog",
              },
            ],
          },
        },
      },
    );
    const linkFields = () =>
      selectViewData({ state, i18n: {} }).form.fields.filter((field) =>
        field.name?.startsWith("link_"),
      );

    // Nothing selected uses a link yet.
    expect(linkFields()).toEqual([]);
    // The section of the same scene and section names, and the layout of the
    // same name, start selected; a scene with no match starts unset.
    expect(state.reviewValues).toMatchObject({
      link_0: "section-2",
      link_1: "",
      link_2: "layout-1",
    });

    setResourceSelected({ state }, { sourceId: "source.one", selected: true });
    expect(selectChoiceFieldValues({ state })).toMatchObject({
      link_0: "section-2",
    });
    expect(linkFields()).toEqual([
      expect.objectContaining({
        name: "link_0",
        type: "select",
        label: "Title / Start",
        description: "Used by Transform One",
        placeholder: "Choose",
        required: { message: "Choose where this goes." },
        options: [
          { value: "section-1", label: "Prologue / Start" },
          { value: "section-2", label: "Title / Start" },
        ],
      }),
      // A layout link offers the layouts of its layout's type.
      expect.objectContaining({
        name: "link_2",
        label: "Menu Page",
        options: [{ value: "layout-1", label: "Menu Page" }],
      }),
    ]);

    // A dependency's link shows with the pick that brings it.
    setResourceSelected({ state }, { sourceId: "source.two", selected: true });
    expect(linkFields().map((field) => field.name)).toEqual([
      "link_0",
      "link_1",
      "link_2",
    ]);
    expect(linkFields()[1]).toMatchObject({
      label: "Elsewhere",
      description: "Used by Menu Page",
      options: [{ value: "scene-1", label: "Title" }],
    });
  });

  it("offers to replace each dependency of the selection with one of the project's", () => {
    const state = createInitialState();
    const plan = createMultiResourcePlan();
    plan.resources[0].packageDependencySourceIds = ["dependency.font"];
    plan.resources[1].packageDependencySourceIds = ["dependency.dialog"];
    plan.dependencies = [
      {
        sourceId: "dependency.font",
        resourceType: "fonts",
        type: "font",
        name: "Serif",
        data: {},
      },
      {
        sourceId: "dependency.dialog",
        resourceType: "layouts",
        type: "layout",
        name: "Confirm",
        data: { layoutType: "confirmDialog" },
      },
    ];
    setPlan(
      { state },
      {
        plan,
        projectTargets: {
          sections: [],
          scenes: [],
          resourcesByType: {
            fonts: [
              { value: "font-1", label: "Sans", name: "Sans" },
              { value: "font-2", label: "Serif", name: "Serif" },
            ],
            layouts: [
              {
                value: "layout-1",
                label: "Menu",
                name: "Menu",
                layoutType: "general",
              },
              {
                value: "layout-2",
                label: "Quit?",
                name: "Quit?",
                layoutType: "confirmDialog",
              },
            ],
          },
        },
      },
    );
    const dependencyFields = () =>
      selectViewData({ state, i18n: {} }).form.fields.filter((field) =>
        field.name?.startsWith("dependency_"),
      );

    // A resource of the same name starts selected; else the pack's own.
    expect(state.reviewValues).toMatchObject({
      dependency_0: "font-2",
      dependency_1: "pack",
    });
    expect(dependencyFields()).toEqual([]);
    expect(selectChoiceFieldValues({ state })).toEqual({});

    // Each select a selection adds comes with the value it starts at, which
    // the dialog sets on the form.
    setResourceSelected({ state }, { sourceId: "source.one", selected: true });
    expect(selectChoiceFieldValues({ state })).toEqual({
      dependency_0: "font-2",
    });
    setResourceSelected({ state }, { sourceId: "source.two", selected: true });
    expect(selectChoiceFieldValues({ state })).toEqual({
      dependency_0: "font-2",
      dependency_1: "pack",
    });
    expect(dependencyFields()).toEqual([
      expect.objectContaining({
        name: "dependency_0",
        type: "select",
        label: "Serif",
        placeholder: "Choose",
        required: { message: "Choose the pack's or one of your own." },
        // The pack's own is a choice like the project's resources.
        options: [
          { value: "pack", label: "Use the pack's" },
          { value: "font-1", label: "Sans" },
          { value: "font-2", label: "Serif" },
        ],
      }),
      // A layout is replaced by one of its layout type.
      expect.objectContaining({
        name: "dependency_1",
        label: "Confirm",
        options: [
          { value: "pack", label: "Use the pack's" },
          { value: "layout-2", label: "Quit?" },
        ],
      }),
    ]);
  });

  it("previews an asset with its full-size file, falling back to its grid preview", () => {
    const state = createInitialState();
    const plan = createMultiResourcePlan();
    plan.resources[0].largePreviewSourceId = "file.transform-one-large";
    setPlan({ state }, { plan });

    openAssetPreview({ state }, { sourceId: "source.one" });
    expect(selectViewData({ state, i18n: {} }).assetPreview).toEqual({
      name: "Transform One",
      typeLabel: "Transform",
      description: "First transform",
      sourceFileId: "file.transform-one-large",
    });
    expect(selectViewData({ state, i18n: {} }).resources[0].previewLabel).toBe(
      "Preview Transform One",
    );

    openAssetPreview({ state }, { sourceId: "source.two" });
    expect(selectViewData({ state, i18n: {} }).assetPreview.sourceFileId).toBe(
      "file.transform-two",
    );

    closeAssetPreview({ state });
    expect(selectViewData({ state, i18n: {} }).assetPreview).toBeUndefined();
  });

  it("shows the creator page's loading, profile, packs and failure", () => {
    const state = createInitialState();
    startCreatorLoad(
      { state },
      { requestId: "request-1", creatorId: "creator-1" },
    );
    expect(selectViewData({ state, i18n: {} })).toMatchObject({
      isCreatorStep: true,
      creator: { isLoading: true, loadingLabel: "Loading creator" },
    });

    const creator = {
      id: "creator-1",
      name: "Creator One",
      avatarUrl: "https://files.example/avatar.png",
    };
    setCreatorPage(
      { state },
      {
        profile: {
          ...creator,
          description: ["Free tools."],
          links: [{ label: "X", url: "https://x.example" }],
        },
        packs: [
          {
            id: "pack-1",
            title: "Pack One",
            assetCounts: [{ assetType: "FONTS", count: 1 }],
            assetCount: 1,
            coverUrl: "https://files.example/cover.png",
            creator,
          },
        ],
      },
    );
    const view = selectViewData({ state, i18n: {} }).creator;
    expect(view).toMatchObject({
      isReady: true,
      name: "Creator One",
      description: ["Free tools."],
      links: [{ label: "X", url: "https://x.example" }],
      packsTitle: "Asset packs",
      hasNoPacks: false,
      packs: [
        {
          id: "pack-1",
          title: "Pack One",
          coverUrl: "https://files.example/cover.png",
          creatorName: "Creator One",
          creatorAvatarUrl: "https://files.example/avatar.png",
          openLabel: "Open Pack One",
        },
      ],
    });
    // The creator page has every pack at once, so it has no Load More.
    expect(view).not.toHaveProperty("hasMorePacks");
    expect(view).not.toHaveProperty("loadMoreLabel");

    setCreatorPage(
      { state },
      { profile: { ...creator, description: [], links: [] }, packs: [] },
    );
    expect(selectViewData({ state, i18n: {} }).creator).toMatchObject({
      hasNoPacks: true,
      noPacksLabel: "This creator has no asset packs yet.",
    });

    setCreatorError({ state }, { error: { message: "Creator gone." } });
    expect(selectViewData({ state, i18n: {} }).creator).toMatchObject({
      isFailed: true,
      errorMessage: "Creator gone.",
    });

    returnFromCreatorPage({ state });
    expect(state.step).toBe("store");
  });

  it("opens multi-resource packages on a visual selection page", () => {
    const state = createInitialState();
    syncFromProps({ state }, { props: { open: true } });
    setPlan({ state }, { plan: createMultiResourcePlan() });

    // Nothing starts selected.
    const view = selectViewData({ state, i18n: {} });
    expect(view.step).toBe("selection");
    expect(view.isSelectionStep).toBe(true);
    expect(view.resources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          previewSourceId: "file.transform-one",
          planResourceIndex: 0,
          typeLabel: "Transform",
          selected: false,
          selectionLabel: "Import Transform One",
          selectionBorderColor: "bo",
          selectionHoverBorderColor: "ac",
          selectionStatus: "Not selected",
        }),
        expect.objectContaining({
          previewSourceId: "file.transform-two",
          planResourceIndex: 1,
          previewKind: "video",
        }),
      ]),
    );
    // The title scrolls in the header slot; the form keeps only the actions
    // in place. The pack page already showed the version and description.
    expect(view.form.fields).toEqual([
      { slot: "selection-header", type: "slot" },
      { slot: "selection-controls", type: "slot" },
      { slot: "resource-selection-grid", type: "slot" },
    ]);
    expect(view.form).not.toHaveProperty("title");
    expect(view.selectionTitle).toBe("Choose Resources");
    expect(view).not.toHaveProperty("packageVersion");
    expect(view).not.toHaveProperty("packageDescription");
    expect(view.form.fields.some((field) => field.type === "checkbox")).toBe(
      false,
    );
    expect(
      view.form.fields.some((field) => field.name === "resource_0_name"),
    ).toBe(false);
    // Back is the square button beside the title, not a form action.
    expect(view.form.actions.buttons).toEqual([
      expect.objectContaining({ id: "import", label: "Import" }),
    ]);
    expect(view.selectionBackLabel).toBe("Back");
    expect(view.form).not.toHaveProperty("sticky");
    expect(view).toMatchObject({
      allResourcesSelected: false,
      selectionToggleAllLabel: "Select All",
    });
    expect(view.warnings).toEqual([]);
    expect(view.resourceSections[0]).toMatchObject({
      resourceType: "transforms",
      typeLabel: "Transform",
      groups: [
        { kind: "folder", name: "Folder One", indent: 0 },
        {
          kind: "resources",
          indent: 0,
          resources: [{ sourceId: "source.one" }],
        },
        { kind: "folder", name: "Folder Two", indent: 0 },
        {
          kind: "resources",
          indent: 0,
          resources: [{ sourceId: "source.two" }],
        },
      ],
    });

    setResourceSelected({ state }, { sourceId: "source.one", selected: true });
    const selectedView = selectViewData({ state, i18n: {} });
    expect(selectedView.resources.map(({ sourceId }) => sourceId)).toEqual([
      "source.one",
      "source.two",
    ]);
    expect(
      selectedView.resources.find(({ sourceId }) => sourceId === "source.one"),
    ).toMatchObject({
      selected: true,
      selectionBorderColor: "pr",
      selectionHoverBorderColor: "pr",
      selectionStatus: "Selected",
    });
    expect(selectViewData({ state, i18n: {} })).toMatchObject({
      allResourcesSelected: false,
      selectionToggleAllLabel: "Select All",
    });

    setAllResourcesSelected({ state }, { selected: true });
    expect(selectViewData({ state, i18n: {} })).toMatchObject({
      allResourcesSelected: true,
      selectionToggleAllLabel: "Deselect All",
    });
  });

  it("deselects dependents when a required dependency is deselected", () => {
    const state = createInitialState();
    const plan = createMultiResourcePlan();
    plan.resources[1].dependencySourceIds = [plan.resources[0].sourceId];
    syncFromProps({ state }, { props: { open: true } });
    setPlan({ state }, { plan });
    // Selecting a resource selects what it needs.
    setResourceSelected({ state }, { sourceId: "source.two", selected: true });

    expect(selectViewData({ state, i18n: {} }).resources[0]).toMatchObject({
      sourceId: "source.one",
      selected: true,
      required: true,
      selectionStatus: "Required",
    });
    expect(selectViewData({ state, i18n: {} }).resources.at(-1)).toMatchObject({
      sourceId: "source.two",
      selected: true,
      required: false,
    });
    setResourceSelected({ state }, { sourceId: "source.one", selected: false });
    expect(state.reviewValues).toMatchObject({
      resource_0_include: false,
      resource_1_include: false,
    });

    setResourceSelected({ state }, { sourceId: "source.two", selected: true });
    expect(state.reviewValues).toMatchObject({
      resource_0_include: true,
      resource_1_include: true,
    });
    setResourceSelected({ state }, { sourceId: "source.two", selected: false });
    expect(state.reviewValues).toMatchObject({
      resource_0_include: true,
      resource_1_include: false,
    });
    expect(selectViewData({ state, i18n: {} }).resources[0]).toMatchObject({
      sourceId: "source.one",
      selected: true,
      required: false,
      selectionStatus: "Selected",
    });
    expect(
      selectViewData({ state, i18n: {} }).resources.map(
        ({ sourceId }) => sourceId,
      ),
    ).toEqual(["source.one", "source.two"]);
  });

  it("follows the manifest resource-type section order", () => {
    const state = createInitialState();
    const plan = createMultiResourcePlan();
    plan.resources.push({
      sourceId: "image.one",
      resourceType: "images",
      type: "image",
      name: "Image One",
    });
    plan.reviewSections.unshift({
      resourceType: "images",
      items: [
        { kind: "folder", name: "Images Folder", depth: 0 },
        { kind: "resources", sourceIds: ["image.one"] },
      ],
    });
    syncFromProps({ state }, { props: { open: true } });
    setPlan({ state }, { plan });

    const view = selectViewData({ state, i18n: {} });
    expect(
      view.resourceSections.map(({ resourceType }) => resourceType),
    ).toEqual(["images", "transforms"]);
    expect(view.resourceSections[0]).toMatchObject({
      typeLabel: "Image",
      groups: [
        { kind: "folder", name: "Images Folder" },
        { kind: "resources", resources: [{ sourceId: "image.one" }] },
      ],
    });
  });

  it("opens a one-resource package on the selection page", () => {
    const state = createInitialState();
    syncFromProps({ state }, { props: { open: true } });
    const plan = createMultiResourcePlan();
    plan.resources = [plan.resources[0]];
    plan.reviewSections[0].items = plan.reviewSections[0].items.slice(0, 2);
    setPlan({ state }, { plan });

    const view = selectViewData({ state, i18n: {} });
    expect(view.step).toBe("selection");
    expect(view.form.fields.at(-1)).toEqual({
      type: "slot",
      slot: "resource-selection-grid",
    });
    expect(view.form.actions.buttons.at(-1).id).toBe("import");
  });
});

describe("resource-import-dialog.store sources", () => {
  it.each([
    [undefined, "store", "store", "Asset Store"],
    ["store", "store", "store", "Asset Store"],
    ["zip", "zip", "loading", "Import from Zip File"],
    ["url", "url", "url", "Import from URL"],
    ["elsewhere", "store", "store", "Asset Store"],
  ])(
    "opens a dialog given source %s on its first step",
    (given, source, step, title) => {
      const state = createInitialState();
      syncFromProps({ state }, { props: { open: true, source: given } });

      expect(state).toMatchObject({ source, step });
      expect(selectViewData({ state, i18n: {} })).toMatchObject({
        dialogTitle: title,
        isStoreStep: step === "store",
        isUrlStep: step === "url",
        isLoadingStep: step === "loading",
        isSelectionStep: false,
      });
    },
  );

  it("starts each opening from its own source, without the last one's URL or name", () => {
    const state = createInitialState();
    syncFromProps({ state }, { props: { open: true, source: "url" } });
    startLoadingPackage(
      { state },
      {
        operationId: "operation-1",
        sourceName: "Pack One",
        url: "https://assets.example/pack.zip",
      },
    );
    openUrlStep({ state }, { error: { message: "Not a package." } });
    expect(state).toMatchObject({
      step: "url",
      urlValue: "https://assets.example/pack.zip",
      operationId: undefined,
      error: { message: "Not a package." },
    });

    syncFromProps({ state }, { props: { open: false } });
    syncFromProps({ state }, { props: { open: true } });

    expect(state).toMatchObject({
      source: "store",
      step: "store",
      urlValue: "",
      sourceName: undefined,
      error: undefined,
    });
  });

  it("localizes the URL form, the loading status and the titles", () => {
    const state = createInitialState();
    syncFromProps({ state }, { props: { open: true, source: "url" } });

    const view = selectViewData({ state, i18n: JA_I18N });

    expect(view.dialogTitle).toBe("URLから取り込む");
    expect(view.urlForm.fields[0]).toMatchObject({
      label: "パッケージのURL",
      required: { message: "パッケージのURLを入力してください。" },
    });
    expect(view.urlForm.actions.buttons.map((button) => button.label)).toEqual([
      "キャンセル",
      "取り込む",
    ]);
    expect(view.loadingLabel).toBe("素材パッケージを読み込んでいます");
  });

  it("names a file's package by its manifest, or else by its file, and never a store pack by a file", () => {
    const plan = { ...createMultiResourcePlan(), package: {} };
    const state = createInitialState();
    syncFromProps({ state }, { props: { open: true, source: "zip" } });
    startLoadingPackage(
      { state },
      { operationId: "operation-1", sourceName: "Pack One" },
    );
    setPlan({ state }, { plan });
    expect(selectViewData({ state, i18n: {} })).toMatchObject({
      isSelectionStep: true,
      packageName: "Pack One",
      hasPackageMetadata: true,
      pack: undefined,
    });

    setPlan({ state }, { plan: { ...plan, package: { name: "Fantasy UI" } } });
    expect(selectViewData({ state, i18n: {} }).packageName).toBe("Fantasy UI");

    const storeState = createInitialState();
    syncFromProps({ state: storeState }, { props: { open: true } });
    storeState.sourceName = "Pack One";
    setPlan({ state: storeState }, { plan });
    expect(selectViewData({ state: storeState, i18n: {} })).toMatchObject({
      packageName: undefined,
      hasPackageMetadata: false,
    });
  });
});

describe("resource-import-dialog.store character page", () => {
  // A pack with a character, as the import plan lists it: its avatar, its
  // sprites outside a folder first, then each folder's, and its folder tree.
  const createCharacter = (overrides = {}) => ({
    sourceId: "characters:character-1",
    resourceType: "characters",
    type: "character",
    name: "Character One",
    description: "The lead.",
    previewSourceId: "file-avatar",
    avatarSourceId: "file-avatar",
    spriteCount: 3,
    spriteSections: [
      {
        id: undefined,
        folderNames: [],
        sprites: [
          {
            id: "sprite-plain",
            name: "Plain",
            previewSourceId: "file-plain",
            largePreviewSourceId: "file-plain",
            fileType: "image/png",
          },
        ],
      },
      {
        id: "folder-faces",
        folderNames: ["Faces"],
        sprites: [
          {
            id: "sprite-happy",
            name: "Happy",
            description: "A smile.",
            previewSourceId: "file-happy-thumbnail",
            largePreviewSourceId: "file-happy",
            fileType: "image/png",
            fileSize: 2048,
            width: 698,
            height: 945,
          },
        ],
      },
      {
        id: "folder-outfits",
        folderNames: ["Faces", "Outfits"],
        sprites: [
          {
            id: "sprite-coat",
            name: "Coat",
            previewSourceId: "file-coat",
            largePreviewSourceId: "file-coat",
            fileType: "image/png",
          },
        ],
      },
    ],
    ...overrides,
  });
  const openPackWith = (state, resources) => {
    const pack = {
      id: "pack-1",
      title: "Pack One",
      assetCount: resources.length,
      creator: { id: "creator-1", name: "Creator One" },
      description: [],
    };
    startOpeningPack({ state }, { operationId: "operation-1", pack });
    setPackDetails({ state }, { pack });
    setPackPage(
      { state },
      {
        plan: {
          planId: "plan-1",
          package: {},
          warnings: [],
          resources,
          reviewSections: [
            {
              resourceType: "characters",
              items: [
                {
                  kind: "resources",
                  sourceIds: resources.map(({ sourceId }) => sourceId),
                },
              ],
            },
          ],
        },
      },
    );
  };

  it("opens a character's page on its first sprite, and returns to the pack where it was", () => {
    const state = createInitialState();
    openPackWith(state, [createCharacter()]);
    expect(
      selectIsCharacterAsset({ state }, { sourceId: "characters:character-1" }),
    ).toBe(true);

    openCharacterPage(
      { state },
      { sourceId: "characters:character-1", packScrollTop: 320 },
    );
    let view = selectViewData({ state, i18n: EN_I18N });
    expect(view.isCharacterStep).toBe(true);
    expect(view.isPackStep).toBe(false);
    expect(view.character).toMatchObject({
      name: "Character One",
      description: "The lead.",
      hasNoSprites: false,
    });
    // Groups by folder, those outside a folder under "Sprites" first.
    expect(
      view.character.groups.map(({ id, label, isCollapsed, sprites }) => [
        id,
        label,
        isCollapsed,
        sprites.map(({ name, previewSourceId, current }) => [
          name,
          previewSourceId,
          current,
        ]),
      ]),
    ).toEqual([
      ["_root", "Sprites", false, [["Plain", "file-plain", "true"]]],
      [
        "folder-faces",
        "Faces",
        false,
        [["Happy", "file-happy-thumbnail", "false"]],
      ],
      [
        "folder-outfits",
        "Faces > Outfits",
        false,
        [["Coat", "file-coat", "false"]],
      ],
    ]);
    expect(view.character.detail).toEqual({
      id: "sprite-plain",
      name: "Plain",
      previewSourceId: "file-plain",
      fields: [
        { type: "slot", slot: "sprite-preview", label: "" },
        { type: "text", label: "File Type", value: "image/png" },
      ],
    });

    // The details show the sprite's own image, not its thumbnail, and what
    // the pack says of its file.
    showCharacterSprite({ state }, { spriteId: "sprite-happy" });
    view = selectViewData({ state, i18n: EN_I18N });
    expect(view.character.detail).toEqual({
      id: "sprite-happy",
      name: "Happy",
      previewSourceId: "file-happy",
      fields: [
        { type: "slot", slot: "sprite-preview", label: "" },
        { type: "description", value: "A smile." },
        { type: "text", label: "File Type", value: "image/png" },
        { type: "text", label: "File Size", value: "2 KB" },
        { type: "text", label: "Dimensions", value: "698 × 945" },
      ],
    });
    expect(view.character.groups[1].sprites[0]).toMatchObject({
      current: "true",
      borderColor: "pr",
      previewLabel: "Preview Happy",
    });

    returnFromCharacterPage({ state });
    expect(selectViewData({ state, i18n: EN_I18N }).isPackStep).toBe(true);
    expect(selectPackScrollTop({ state })).toBe(320);
  });

  it("collapses a folder's group, and opens it again when its sprite is picked", () => {
    const state = createInitialState();
    openPackWith(state, [createCharacter()]);
    openCharacterPage(
      { state },
      { sourceId: "characters:character-1", packScrollTop: 0 },
    );
    const groups = () =>
      selectViewData({ state, i18n: EN_I18N }).character.groups;

    toggleCharacterGroup({ state }, { groupId: "folder-faces" });
    expect(groups()[1]).toMatchObject({ isCollapsed: true, expanded: "false" });
    expect(groups()[2].isCollapsed).toBe(false);

    showCharacterSprite({ state }, { spriteId: "sprite-happy" });
    expect(groups()[1]).toMatchObject({ isCollapsed: false, expanded: "true" });
    expect(state.characterSpriteId).toBe("sprite-happy");
  });

  it("opens a sprite's details in a sheet on phones, and forgets it with the page", () => {
    const state = createInitialState();
    openPackWith(state, [createCharacter()]);
    openCharacterPage(
      { state },
      { sourceId: "characters:character-1", packScrollTop: 0 },
    );
    const character = () => selectViewData({ state, i18n: EN_I18N }).character;
    expect(character().isSheetOpen).toBe(false);

    showCharacterSprite({ state }, { spriteId: "sprite-happy", inSheet: true });
    expect(character().isSheetOpen).toBe(true);
    expect(selectIsCharacterSheetOpen({ state })).toBe(true);
    expect(character().detail.name).toBe("Happy");

    closeCharacterSheet({ state });
    expect(character().isSheetOpen).toBe(false);
    expect(state.characterSpriteId).toBe("sprite-happy");

    // Picking a sprite with the details beside the sprites closes it.
    showCharacterSprite({ state }, { spriteId: "sprite-happy", inSheet: true });
    showCharacterSprite({ state }, { spriteId: "sprite-plain" });
    expect(character().isSheetOpen).toBe(false);

    // A character's page opens without it, and leaving the pack forgets it.
    showCharacterSprite({ state }, { spriteId: "sprite-happy", inSheet: true });
    openCharacterPage(
      { state },
      { sourceId: "characters:character-1", packScrollTop: 0 },
    );
    expect(character().isSheetOpen).toBe(false);
    showCharacterSprite({ state }, { spriteId: "sprite-happy", inSheet: true });
    clearPlan({ state });
    expect(selectIsCharacterSheetOpen({ state })).toBe(false);
  });

  it("shows a character without sprites by its avatar, and says it has none", () => {
    const state = createInitialState();
    openPackWith(state, [
      createCharacter({
        spriteCount: 0,
        spriteSections: [],
      }),
    ]);

    openCharacterPage(
      { state },
      { sourceId: "characters:character-1", packScrollTop: 0 },
    );
    const { character } = selectViewData({ state, i18n: EN_I18N });
    expect(character.hasNoSprites).toBe(true);
    expect(character.noSpritesLabel).toBe("This character has no sprites.");
    expect(character.groups).toEqual([]);
    expect(character.detail).toEqual({
      id: "characters:character-1",
      name: "Character One",
      previewSourceId: "file-avatar",
      fields: [{ type: "slot", slot: "sprite-preview", label: "" }],
    });
    expect(state.characterSpriteId).toBeUndefined();
  });

  it("counts a character's sprites on its card, in the count's plural form", () => {
    const state = createInitialState();
    openPackWith(state, [
      createCharacter(),
      createCharacter({ sourceId: "characters:character-2", spriteCount: 1 }),
      createCharacter({
        sourceId: "characters:character-3",
        spriteCount: 0,
        spriteSections: [],
      }),
      {
        sourceId: "images:image-1",
        resourceType: "images",
        type: "image",
        name: "Image One",
      },
    ]);

    const labels = (i18n) =>
      selectViewData({ state, i18n }).resources.map(
        ({ spriteCountLabel }) => spriteCountLabel,
      );
    expect(labels(EN_I18N)).toEqual([
      "3 sprites",
      "1 sprite",
      undefined,
      undefined,
    ]);
    expect(labels(RU_I18N).slice(0, 2)).toEqual(["3 спрайта", "1 спрайт"]);
    expect(labels(JA_I18N).slice(0, 2)).toEqual(["立ち絵3枚", "立ち絵1枚"]);
    expect(
      selectIsCharacterAsset({ state }, { sourceId: "images:image-1" }),
    ).toBe(false);
  });

  it("forgets the character page when the pack is left or another opens", () => {
    const state = createInitialState();
    openPackWith(state, [createCharacter()]);
    openCharacterPage(
      { state },
      { sourceId: "characters:character-1", packScrollTop: 320 },
    );

    clearPlan({ state });
    expect(state.characterSourceId).toBeUndefined();
    expect(state.characterSpriteId).toBeUndefined();
    expect(selectPackScrollTop({ state })).toBe(0);
    expect(selectViewData({ state, i18n: EN_I18N }).character).toBeUndefined();

    openPackWith(state, [createCharacter()]);
    openCharacterPage(
      { state },
      { sourceId: "characters:character-1", packScrollTop: 320 },
    );
    openPackWith(state, [createCharacter()]);
    expect(state.characterSourceId).toBeUndefined();
    expect(selectPackScrollTop({ state })).toBe(0);
  });
});

describe("resource-import-dialog.store categories", () => {
  // The store list after a first page that offers `availableCategories`.
  const openCatalog = (availableCategories) => {
    const state = createInitialState();
    syncFromProps({ state }, { props: { open: true } });
    startCatalogLoad({ state }, { requestId: "request-1" });
    setCatalogPage(
      { state },
      { packs: [], nextCursor: "cursor-2", availableCategories },
    );
    return state;
  };

  it("offers a chip for each category the first page names, in its order, and keeps them while more pages load", () => {
    const state = openCatalog(["backgrounds", "itemsProps", "voice"]);

    expect(selectViewData({ state, i18n: EN_I18N }).catalog).toMatchObject({
      categoriesTitle: "Categories",
      hasCategories: true,
      categories: [
        { id: "backgrounds", label: "Backgrounds", selected: false },
        { id: "itemsProps", label: "Items & Props", selected: false },
        { id: "voice", label: "Voice", selected: false },
      ],
    });
    expect(
      selectViewData({ state, i18n: JA_I18N }).catalog.categories.map(
        (category) => category.label,
      ),
    ).toEqual(["背景", "アイテム・小道具", "ボイス"]);

    // A later page names no categories; the chips stay.
    startCatalogLoad({ state }, { requestId: "request-2", cursor: "cursor-2" });
    setCatalogPage({ state }, { packs: [] });
    expect(state.catalog.availableCategories).toEqual([
      "backgrounds",
      "itemsProps",
      "voice",
    ]);
    expect(selectViewData({ state, i18n: EN_I18N }).catalog.hasCategories).toBe(
      true,
    );
  });

  it("shows no chips when the store's packs carry no categories", () => {
    const state = openCatalog([]);

    expect(selectViewData({ state, i18n: EN_I18N }).catalog).toMatchObject({
      hasCategories: false,
      categories: [],
    });
  });

  it("chooses and drops categories in the chips' order, and drops one the store no longer offers", () => {
    const state = openCatalog(["backgrounds", "characters", "voice"]);

    toggleCatalogCategory({ state }, { categoryId: "voice" });
    toggleCatalogCategory({ state }, { categoryId: "backgrounds" });
    expect(selectCatalogCategories({ state })).toEqual([
      "backgrounds",
      "voice",
    ]);
    expect(
      selectViewData({ state, i18n: EN_I18N }).catalog.categories.map(
        (category) => category.selected,
      ),
    ).toEqual([true, false, true]);

    toggleCatalogCategory({ state }, { categoryId: "voice" });
    expect(selectCatalogCategories({ state })).toEqual(["backgrounds"]);

    // The chips stay while the list reloads for the new choice.
    startCatalogLoad({ state }, { requestId: "request-2" });
    expect(selectViewData({ state, i18n: EN_I18N }).catalog.hasCategories).toBe(
      true,
    );
    setCatalogPage(
      { state },
      { packs: [], availableCategories: ["characters", "voice"] },
    );
    expect(selectCatalogCategories({ state })).toEqual([]);
    expect(state.catalog.availableCategories).toEqual(["characters", "voice"]);

    toggleCatalogCategory({ state }, { categoryId: "voice" });
    clearCatalogCategories({ state });
    expect(selectCatalogCategories({ state })).toEqual([]);
  });

  it("says when no pack is in the chosen categories and offers to clear them", () => {
    const state = openCatalog(["backgrounds", "characters"]);
    toggleCatalogCategory({ state }, { categoryId: "characters" });
    startCatalogLoad({ state }, { requestId: "request-2" });
    setCatalogPage(
      { state },
      { packs: [], availableCategories: ["backgrounds", "characters"] },
    );

    expect(selectViewData({ state, i18n: EN_I18N }).catalog).toMatchObject({
      isCatalogEmpty: false,
      isNoResults: true,
      noResultsLabel: "No asset packs match the selected categories.",
      canClearCategories: true,
      clearCategoriesLabel: "Clear Categories",
      // The phone search button is filled for a search only.
      searchButtonVariant: "ol",
      clearSearchDisabled: true,
    });
    expect(selectViewData({ state, i18n: JA_I18N }).catalog).toMatchObject({
      noResultsLabel:
        "選択したカテゴリーに一致する素材パッケージはありません。",
      clearCategoriesLabel: "カテゴリーをクリア",
    });

    // A search alone keeps its own message and nothing to clear here.
    clearCatalogCategories({ state });
    setCatalogQuery({ state }, { query: "dragon" });
    expect(selectViewData({ state, i18n: EN_I18N }).catalog).toMatchObject({
      isNoResults: true,
      noResultsLabel: "No asset packs match your search.",
      canClearCategories: false,
      searchButtonVariant: "pr",
    });
  });

  it("forgets the categories when the store opens again, as it forgets the search", () => {
    const state = openCatalog(["backgrounds"]);
    toggleCatalogCategory({ state }, { categoryId: "backgrounds" });
    setCatalogQuery({ state }, { query: "forest" });

    syncFromProps({ state }, { props: { open: false } });
    syncFromProps({ state }, { props: { open: true } });

    expect(state.catalog).toMatchObject({
      query: "",
      categories: [],
      availableCategories: [],
    });
    expect(selectViewData({ state, i18n: EN_I18N }).catalog.hasCategories).toBe(
      false,
    );
  });

  it("shows a pack's categories on its page in one line, from its card and then its details", () => {
    const state = createInitialState();
    const creator = { id: "creator-1", name: "Creator One" };
    startOpeningPack(
      { state },
      {
        operationId: "operation-1",
        pack: {
          id: "pack-1",
          title: "Pack One",
          assetCounts: [],
          assetCount: 0,
          categories: ["backgrounds"],
          creator,
        },
      },
    );
    expect(selectViewData({ state, i18n: EN_I18N }).pack).toMatchObject({
      categoriesLabel: "Categories",
      categories: "Backgrounds",
    });

    setPackDetails(
      { state },
      {
        pack: {
          id: "pack-1",
          title: "Pack One",
          assetCounts: [],
          assetCount: 0,
          categories: ["backgrounds", "characters", "soundEffects"],
          description: [],
          creator,
        },
      },
    );
    expect(selectViewData({ state, i18n: EN_I18N }).pack.categories).toBe(
      "Backgrounds, Characters, Sound Effects",
    );
    // Japanese joins them with its own list separator.
    expect(selectViewData({ state, i18n: JA_I18N }).pack).toMatchObject({
      categoriesLabel: "カテゴリー",
      categories: "背景、キャラクター、効果音",
    });

    setPackDetails(
      { state },
      {
        pack: {
          id: "pack-1",
          title: "Pack One",
          assetCounts: [],
          assetCount: 0,
          categories: [],
          description: [],
          creator,
        },
      },
    );
    expect(
      selectViewData({ state, i18n: EN_I18N }).pack.categories,
    ).toBeUndefined();
  });
});
