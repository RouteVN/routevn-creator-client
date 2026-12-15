import { formatI18nCopy } from "../../internal/ui/i18nCopy.js";
import { buildResourceOverflowMenuItems } from "../../internal/ui/resourcePages/resourceOverflowMenu.js";
import { selectResourceViewCopy } from "../../internal/ui/resourcePages/resourceViewCopy.js";
import { buildProgressivePlaceholderChildren } from "../../internal/ui/resourcePages/progressivePlaceholders.js";
import {
  buildTagFilterPopoverViewData,
  clearTagFilterPopoverTagIds,
  closeTagFilterPopover,
  createTagFilterPopoverState,
  openTagFilterPopover,
  selectTagFilterPopoverDraftTagIds,
  toggleTagFilterPopoverTagId,
} from "../../internal/ui/tagFilterPopover.js";
import { resolveResourceScrollBottomPadding } from "../../internal/ui/resourcePages/mobileResourcePage.js";

const DEFAULT_ITEMS_PER_ROW = 6;
const DEFAULT_MOBILE_ITEMS_PER_ROW = 2;
const DEFAULT_PROGRESSIVE_INITIAL_ITEM_COUNT = 4;
const MIN_ITEMS_PER_ROW = 1;
const MAX_ITEMS_PER_ROW = 12;
const MAX_MOBILE_ITEMS_PER_ROW = 6;
const DEFAULT_CARD_WIDTH = 225;
const DEFAULT_ZOOM_POPOVER_POSITION = Object.freeze({
  x: 0,
  y: 0,
});

const parseBooleanProp = (value, fallback = false) => {
  if (value === undefined || value === null) {
    return fallback;
  }

  if (value === true || value === "") {
    return true;
  }

  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true" || normalized === "1") {
      return true;
    }
    if (normalized === "false" || normalized === "0") {
      return false;
    }
  }

  return Boolean(value);
};

const parseNonNegativeIntegerProp = (value, fallback) => {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue) || numericValue < 0) {
    return fallback;
  }

  return Math.round(numericValue);
};

const isColumnZoomControlMode = (props) => props?.zoomControlMode === "columns";

const isMobileColumnZoomControl = (props) =>
  parseBooleanProp(props?.mobileLayout) && isColumnZoomControlMode(props);

const getDefaultItemsPerRow = (props) =>
  isMobileColumnZoomControl(props)
    ? DEFAULT_MOBILE_ITEMS_PER_ROW
    : DEFAULT_ITEMS_PER_ROW;

const getMaxItemsPerRow = (props) =>
  isMobileColumnZoomControl(props)
    ? MAX_MOBILE_ITEMS_PER_ROW
    : MAX_ITEMS_PER_ROW;

const clampItemsPerRow = (value, props) => {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) {
    return getDefaultItemsPerRow(props);
  }

  return Math.min(
    getMaxItemsPerRow(props),
    Math.max(MIN_ITEMS_PER_ROW, Math.round(numericValue)),
  );
};

const toColumnZoomControlValue = (itemsPerRow, props) => {
  return (
    MIN_ITEMS_PER_ROW +
    getMaxItemsPerRow(props) -
    clampItemsPerRow(itemsPerRow, props)
  );
};

const buildAutoFillGridColumns = (cardWidth) => {
  const width = Math.max(1, Math.round(Number(cardWidth) || 1));
  return `repeat(auto-fill, minmax(min(${width}px, 100%), ${width}px))`;
};

export const createInitialState = ({ props } = {}) => ({
  itemsPerRow: clampItemsPerRow(props?.defaultItemsPerRow, props),
  itemsPerRowSyncSignature: "",
  collapsedIds: [],
  ...createTagFilterPopoverState(),
  zoomPopover: {
    isOpen: false,
    position: { ...DEFAULT_ZOOM_POPOVER_POSITION },
  },
  progressiveRenderedItemCount: parseNonNegativeIntegerProp(
    props?.progressiveInitialItemCount,
    DEFAULT_PROGRESSIVE_INITIAL_ITEM_COUNT,
  ),
  progressiveRenderSignature: "",
  progressiveFrameId: undefined,
  syncRenderFrameId: undefined,
  dropdownMenu: {
    isOpen: false,
    x: 0,
    y: 0,
    targetItemId: undefined,
    items: [],
  },
});

export const setItemsPerRow = ({ state, props }, { itemsPerRow } = {}) => {
  state.itemsPerRow = clampItemsPerRow(itemsPerRow, props);
};

export const selectItemsPerRow = ({ state }) => state.itemsPerRow;

export const setItemsPerRowSyncSignature = ({ state }, { signature } = {}) => {
  state.itemsPerRowSyncSignature = signature ?? "";
};

export const selectItemsPerRowSyncSignature = ({ state }) =>
  state.itemsPerRowSyncSignature;

export const openZoomPopover = ({ state }, { position } = {}) => {
  state.zoomPopover.isOpen = true;
  state.zoomPopover.position = {
    x: position?.x ?? DEFAULT_ZOOM_POPOVER_POSITION.x,
    y: position?.y ?? DEFAULT_ZOOM_POPOVER_POSITION.y,
  };
};

export const closeZoomPopover = ({ state }, _payload = {}) => {
  state.zoomPopover.isOpen = false;
};

export const setProgressiveRenderedItemCount = (
  { state },
  { itemCount } = {},
) => {
  state.progressiveRenderedItemCount = itemCount ?? 0;
};

export const selectProgressiveRenderedItemCount = ({ state }) =>
  state.progressiveRenderedItemCount;

export const setProgressiveRenderSignature = (
  { state },
  { signature } = {},
) => {
  state.progressiveRenderSignature = signature ?? "";
};

export const selectProgressiveRenderSignature = ({ state }) =>
  state.progressiveRenderSignature;

export const setProgressiveFrameId = ({ state }, { frameId } = {}) => {
  state.progressiveFrameId = frameId;
};

export const clearProgressiveFrameId = ({ state }) => {
  state.progressiveFrameId = undefined;
};

export const selectProgressiveFrameId = ({ state }) => state.progressiveFrameId;

export const setSyncRenderFrameId = ({ state }, { frameId } = {}) => {
  state.syncRenderFrameId = frameId;
};

export const clearSyncRenderFrameId = ({ state }) => {
  state.syncRenderFrameId = undefined;
};

export const selectSyncRenderFrameId = ({ state }) => state.syncRenderFrameId;

export const toggleGroupCollapse = ({ state }, { groupId } = {}) => {
  const index = state.collapsedIds.indexOf(groupId);
  if (index > -1) {
    state.collapsedIds.splice(index, 1);
    return;
  }

  state.collapsedIds.push(groupId);
};

export const showContextMenu = ({ state, props }, { itemId, x, y } = {}) => {
  state.dropdownMenu.isOpen = true;
  state.dropdownMenu.x = x;
  state.dropdownMenu.y = y;
  state.dropdownMenu.targetItemId = itemId;
  const item = props.groups
    ?.flatMap((group) => group.children ?? [])
    .find((entry) => entry.id === itemId);
  // Undefined items fall back to a localized Delete item in selectViewData.
  state.dropdownMenu.items =
    item?.contextMenuItems ?? props.itemContextMenuItems;
};

export const hideContextMenu = ({ state }, _payload = {}) => {
  state.dropdownMenu.isOpen = false;
  state.dropdownMenu.x = 0;
  state.dropdownMenu.y = 0;
  state.dropdownMenu.targetItemId = undefined;
  state.dropdownMenu.items = [];
};

export const selectDropdownMenu = ({ state }) => state.dropdownMenu;

export {
  clearTagFilterPopoverTagIds,
  closeTagFilterPopover,
  openTagFilterPopover,
  selectTagFilterPopoverDraftTagIds,
  toggleTagFilterPopoverTagId,
};

export const selectViewData = ({ state, props, i18n = {} }) => {
  const animationCopy = i18n.animationEditorPage ?? {};
  const mobileLayout = parseBooleanProp(props.mobileLayout);
  const useColumnZoomControl = isColumnZoomControlMode(props);
  const columnZoomControlMax = getMaxItemsPerRow(props);
  const fixedItemsPerRow = Number(props.fixedItemsPerRow);
  const hasFixedItemsPerRow =
    !mobileLayout && Number.isFinite(fixedItemsPerRow) && fixedItemsPerRow > 0;
  const fixedColumnCount = hasFixedItemsPerRow
    ? clampItemsPerRow(fixedItemsPerRow, props)
    : undefined;
  const itemsPerRow = useColumnZoomControl
    ? clampItemsPerRow(state.itemsPerRow, props)
    : mobileLayout
      ? 1
      : clampItemsPerRow(state.itemsPerRow, props);
  const cardGridColumns =
    mobileLayout && !useColumnZoomControl
      ? "1"
      : useColumnZoomControl
        ? `${itemsPerRow}`
        : hasFixedItemsPerRow
          ? `${fixedColumnCount}`
          : buildAutoFillGridColumns(DEFAULT_CARD_WIDTH);
  const showTagFilter = parseBooleanProp(props.showTagFilter);
  const showZoomControls =
    useColumnZoomControl && parseBooleanProp(props.showZoomControls);
  const resourceImportMenuItems = buildResourceOverflowMenuItems({
    showZoom: mobileLayout && showZoomControls,
    showFilter: mobileLayout && showTagFilter,
    i18n,
  });
  const showImport = parseBooleanProp(props.showImport, true);
  const scrollBottomPadding = resolveResourceScrollBottomPadding({
    mobileLayout,
    scrollBottomPadding: props.scrollBottomPadding,
  });
  const hasActiveTagFilter = (props.selectedTagFilterValues?.length ?? 0) > 0;
  const searchQuery = props.searchQuery ?? "";
  const searchInFilterPopover = parseBooleanProp(props.searchInFilterPopover);
  const showMenuButton = parseBooleanProp(props.showMenuButton);
  const menuButtonPlacement =
    props.menuButtonPlacement === "trailing" ? "trailing" : "leading";
  const hasActiveSearch = searchQuery.trim().length > 0;
  const viewCopy = selectResourceViewCopy({
    i18n,
    searchQuery,
    hasActiveSearch,
    hasActiveTagFilter,
  });
  const hasActiveFilter =
    hasActiveTagFilter || (searchInFilterPopover && hasActiveSearch);
  const tagFilterPopoverViewData = buildTagFilterPopoverViewData({
    state,
    props,
  });
  const progressiveRenderEnabled = parseBooleanProp(props.progressiveRender);
  let remainingProgressiveItemCount = progressiveRenderEnabled
    ? state.progressiveRenderedItemCount
    : Number.POSITIVE_INFINITY;

  const groups = (props.groups ?? []).map((group) => {
    const groupChildren = group.children ?? [];
    const hasSelectedItem = groupChildren.some(
      (item) => item.id === props.selectedItemId,
    );
    const isCollapsed =
      state.collapsedIds.includes(group.id) && !hasSelectedItem;
    const children = isCollapsed ? [] : groupChildren;
    const hasVisibleChildren = children.length > 0;
    const hasChildFolders = Boolean(group.hasChildFolders);
    const progressiveChildren = buildProgressivePlaceholderChildren({
      children,
      remainingProgressiveItemCount,
      groupId: group.id,
      placeholderItemCount: children.length,
      createPlaceholder: ({ item, absoluteIndex, groupId }) => ({
        id: `${item.id ?? `${groupId}-${absoluteIndex}`}-placeholder`,
        sourceItemId: item.id,
        cardKind: item.cardKind,
        isPlaceholder: true,
        isInteractive: false,
      }),
    });

    remainingProgressiveItemCount =
      progressiveChildren.remainingProgressiveItemCount;

    return {
      ...group,
      isCollapsed,
      hasChildren: hasVisibleChildren,
      hasChildFolders,
      showEmptyAdd: !hasVisibleChildren && !hasChildFolders,
      headerBackgroundColor: group.id === props.selectedFolderId ? "mu" : "bg",
      progressiveContentMinHeight: 0,
      children: progressiveChildren.children.map((item) => {
        const isSelected = item.id === props.selectedItemId;
        const isPlaceholder = item.isPlaceholder === true;
        const useFullWidthCard =
          mobileLayout || useColumnZoomControl || hasFixedItemsPerRow;

        return {
          ...item,
          animationTypeSummary:
            item.cardKind === "animation"
              ? formatI18nCopy(viewCopy.typeSummaryTemplate, {
                  type: item.animationTypeLabel,
                })
              : undefined,
          transitionOutgoingLabel:
            item.transitionOutgoingLabel ??
            animationCopy.outTimelineLabel ??
            "Outgoing",
          transitionIncomingLabel:
            item.transitionIncomingLabel ??
            animationCopy.inTimelineLabel ??
            "Incoming",
          domItemId: isPlaceholder ? "" : item.id,
          longPressEnabled: mobileLayout && !isPlaceholder,
          cursor: isPlaceholder ? "default" : "pointer",
          itemWidth: useFullWidthCard
            ? "f"
            : (item.itemWidth ?? DEFAULT_CARD_WIDTH),
          itemContainerStyle: useFullWidthCard
            ? "width: 100%; box-sizing: border-box;"
            : "",
          layoutPreviewWidth: useFullWidthCard ? "f" : 225,
          transformPreviewWidth: useFullWidthCard ? "f" : 193,
          catalogTextWidth: useFullWidthCard
            ? "f"
            : (item.itemWidth ?? DEFAULT_CARD_WIDTH),
          useFullWidthCatalogPreview:
            (mobileLayout || useColumnZoomControl) &&
            (item.cardKind === "color" ||
              item.cardKind === "transform" ||
              item.cardKind === "layout"),
          previewAspectRatio: "16 / 9",
          itemBorderColor: isSelected ? "pr" : "bo",
          itemHoverBorderColor: isPlaceholder ? "bo" : isSelected ? "pr" : "ac",
          placeholderPreviewHeight: 120,
          placeholderTextWidth: useFullWidthCard ? "60%" : 135,
        };
      }),
    };
  });

  return {
    storeContext: props.storeContext,
    navTitle: props.navTitle,
    groups,
    selectedItemId: props.selectedItemId,
    searchQuery,
    searchPlaceholder: props.searchPlaceholder ?? viewCopy.searchPlaceholder,
    tagFilterOptions: props.tagFilterOptions ?? [],
    selectedTagFilterValues: props.selectedTagFilterValues ?? [],
    tagFilterPlaceholder:
      props.tagFilterPlaceholder ?? viewCopy.tagFilterPlaceholder,
    tagFilterPopover: {
      ...tagFilterPopoverViewData.tagFilterPopover,
      clearDisabled:
        tagFilterPopoverViewData.tagFilterPopover.clearDisabled &&
        !(searchInFilterPopover && hasActiveSearch),
    },
    showTagFilter: showTagFilter && !mobileLayout,
    resourceImportMenuItems,
    showImport,
    // The three-dot menu, shown while it has something to offer.
    showResourceImportAction: showImport || resourceImportMenuItems.length > 0,
    hasActiveTagFilter,
    tagFilterButtonVariant: hasActiveFilter ? "pr" : "ol",
    itemsPerRow,
    cardGridColumns,
    zoomControlValue: toColumnZoomControlValue(itemsPerRow, props),
    zoomControlMin: MIN_ITEMS_PER_ROW,
    zoomControlMax: columnZoomControlMax,
    zoomControlStep: 1,
    showZoomControls,
    showZoomPopoverButton: showZoomControls && !mobileLayout,
    zoomPopover: state.zoomPopover,
    menuButtonLabel: viewCopy.menuButtonLabel,
    zoomButtonLabel: viewCopy.zoomLabel,
    filterButtonLabel: viewCopy.filterLabel,
    showSearch:
      parseBooleanProp(props.showSearch, true) && !searchInFilterPopover,
    showFilterPopoverSearch: searchInFilterPopover,
    showLeadingMenuButton: showMenuButton && menuButtonPlacement === "leading",
    showTrailingMenuButton:
      showMenuButton && menuButtonPlacement === "trailing",
    progressiveRender: progressiveRenderEnabled,
    progressiveInitialItemCount: parseNonNegativeIntegerProp(
      props.progressiveInitialItemCount,
      DEFAULT_PROGRESSIVE_INITIAL_ITEM_COUNT,
    ),
    emptyMessage: props.emptyMessage ?? viewCopy.emptyMessage,
    viewCopy,
    addText: props.addText ?? viewCopy.addText,
    canAdd: parseBooleanProp(props.canAdd, true),
    mobileLayout,
    scrollBottomPadding,
    dropdownMenu: {
      ...state.dropdownMenu,
      items: state.dropdownMenu.items ?? [
        { label: viewCopy.deleteMenuItem, type: "item", value: "delete-item" },
      ],
    },
  };
};
