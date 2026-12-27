import { getNewsLinkSite, parseNewsText } from "../../internal/news.js";
import { formatI18nCopy } from "../../internal/ui/i18nCopy.js";
import {
  buildNewsPostItem,
  selectNewsCopy,
} from "../../internal/ui/newsPosts.js";
import { buildYouTubeThumbnailUrl } from "../../internal/youtube.js";

const TOUCH_TARGET_STYLE =
  "min-height: 44px; min-width: 44px; align-items: center; justify-content: center;";

export const createInitialState = () => ({
  isTouchMode: false,
  feed: undefined,
  isLoading: false,
  hasFailed: false,
  selectedTagIds: [],
  filter: { isOpen: false, isInline: false, x: 0, y: 0 },
  brokenCoverPostIds: [],
  listScrollTop: 0,
  // The posts opened one from another, the one on screen last. Each keeps
  // where it was scrolled when the next one opened.
  trail: [],
  // Loaded posts by ID, and why one could not load: "failed" or "gone".
  details: {},
  failures: {},
  playingVideo: undefined,
});

export const setUiConfig = ({ state }, { uiConfig } = {}) => {
  state.isTouchMode =
    uiConfig?.id === "touch" || uiConfig?.inputMode === "touch";
};

export const setNews = ({ state }, { feed, isLoading, hasFailed } = {}) => {
  state.feed = feed;
  state.isLoading = isLoading;
  state.hasFailed = hasFailed;
  // Just refreshed, so pictures that could not load may load now.
  if (!isLoading && !hasFailed) {
    state.brokenCoverPostIds = [];
  }
};

export const openFilter = ({ state }, { isInline, x, y } = {}) => {
  state.filter = { isOpen: true, isInline, x, y };
};

export const closeFilter = ({ state }) => {
  state.filter.isOpen = false;
};

export const toggleTag = ({ state }, { tagId } = {}) => {
  const index = state.selectedTagIds.indexOf(tagId);
  if (index === -1) {
    state.selectedTagIds.push(tagId);
  } else {
    state.selectedTagIds.splice(index, 1);
  }
};

export const clearTags = ({ state }) => {
  state.selectedTagIds = [];
};

export const markCoverBroken = ({ state }, { postId } = {}) => {
  if (!state.brokenCoverPostIds.includes(postId)) {
    state.brokenCoverPostIds.push(postId);
  }
};

export const openPost = ({ state }, { postId, scrollTop } = {}) => {
  const current = state.trail.at(-1);
  if (current) {
    current.scrollTop = scrollTop;
  } else {
    state.listScrollTop = scrollTop;
  }
  state.trail.push({ postId, scrollTop: 0 });
  state.filter.isOpen = false;
};

export const closePost = ({ state }) => {
  state.trail.pop();
};

export const resetListScrollTop = ({ state }) => {
  state.listScrollTop = 0;
};

export const startPost = ({ state }, { postId } = {}) => {
  delete state.failures[postId];
};

export const setPostDetail = ({ state }, { postId, detail } = {}) => {
  state.details[postId] = detail;
};

export const setPostFailure = ({ state }, { postId, failure } = {}) => {
  if (failure === "gone") {
    delete state.details[postId];
  }
  // A post that was loaded before stays readable without a connection.
  if (!state.details[postId]) {
    state.failures[postId] = failure;
  }
};

export const openVideoPlayer = ({ state }, { videoId, title } = {}) => {
  state.playingVideo = { videoId, title };
};

export const closeVideoPlayer = ({ state }) => {
  state.playingVideo = undefined;
};

export const selectIsFilterOpen = ({ state }) => state.filter.isOpen;

export const selectFeed = ({ state }) => state.feed;

export const selectListScrollTop = ({ state }) => state.listScrollTop;

/** The post on screen: `{ postId, scrollTop }`, or undefined for the list. */
export const selectOpenPost = ({ state }) => state.trail.at(-1);

/** The open post as far as it is known: from its body, or from the list. */
const selectKnownPost = (state) => {
  const postId = state.trail.at(-1)?.postId;
  return (
    state.details[postId]?.post ??
    state.feed?.posts.find(({ id }) => id === postId)
  );
};

export const selectOpenPostWebUrl = ({ state }) =>
  selectKnownPost(state)?.webUrl;

const toRuns = (text) =>
  parseNewsText(text).map((run) => ({
    text: run.text,
    className: ["bold", "italic", "code"]
      .filter((style) => run[style])
      .join(" "),
  }));

const toLink = ({ text, target }, copy) =>
  target.type === "POST"
    ? { text, postId: target.postId, url: "", destination: copy.title }
    : {
        text,
        postId: "",
        url: target.url,
        destination: getNewsLinkSite(target.url),
      };

// The blocks as the view draws them, with links that follow each other in one
// group.
const buildArticleBlocks = (blocks, copy) => {
  const viewBlocks = [];
  for (const block of blocks) {
    const refKey = viewBlocks.length;
    if (block.type === "LINK") {
      const previous = viewBlocks.at(-1);
      const link = toLink(block, copy);
      if (previous?.type === "LINKS") {
        previous.links.push(link);
      } else {
        viewBlocks.push({ type: "LINKS", refKey, links: [link] });
      }
    } else if (block.type === "PARAGRAPH" || block.type === "QUOTE") {
      viewBlocks.push({ type: block.type, refKey, runs: toRuns(block.text) });
    } else if (block.type === "LIST") {
      viewBlocks.push({
        type: "LIST",
        refKey,
        isNumbered: block.style === "NUMBER",
        items: block.items.map((item) => ({ runs: toRuns(item) })),
      });
    } else if (block.type === "IMAGES") {
      const images = block.images.map((image) => ({
        url: image.url,
        alt: image.alt,
        style: `--ratio: ${image.width} / ${image.height}; --grow: ${image.width / image.height}; --width: ${image.width}px;`,
      }));
      // On a narrow screen, wide pictures go under each other. Tall ones, such
      // as phone screenshots, stay side by side.
      const isStacked = block.images.some(
        ({ width, height }) => width > height,
      );
      viewBlocks.push({
        type: "IMAGES",
        refKey,
        images,
        className: isStacked ? "images stackedImages" : "images",
      });
    } else if (block.type === "VIDEO") {
      viewBlocks.push({
        type: "VIDEO",
        refKey,
        url: block.url,
        posterUrl: block.posterUrl ?? "",
        caption: block.caption,
        style: `--ratio: ${block.width} / ${block.height}; --width: ${block.width}px;`,
      });
    } else if (block.type === "YOUTUBE") {
      viewBlocks.push({
        type: "YOUTUBE",
        refKey,
        videoId: block.videoId,
        title: block.title,
        thumbnailUrl: buildYouTubeThumbnailUrl(block.videoId),
        playLabel: formatI18nCopy(copy.playVideoLabel, { title: block.title }),
      });
    } else {
      viewBlocks.push({ ...block, refKey });
    }
  }
  return viewBlocks;
};

const buildArticle = (state, { copy, dateTime, tags }) => {
  const postId = state.trail.at(-1)?.postId;
  if (!postId) return undefined;
  const post = selectKnownPost(state);
  const detail = state.details[postId];
  const failure = state.failures[postId];
  const item = post && buildNewsPostItem(post, { tags, dateTime });
  const isGone = failure === "gone";
  // A post that only has a page on the web, opened from another post.
  const isWebOnly = Boolean(detail) && detail.blocks.length === 0;
  let message = "";
  if (isGone) {
    message = copy.postUnavailable;
  } else if (failure) {
    message = copy.failedLoadPost;
  } else if (!detail) {
    message = copy.loadingPost;
  }
  return {
    hasHeading: Boolean(item) && !isGone,
    title: item?.title ?? "",
    date: item?.date ?? "",
    tagName: item?.tagName ?? "",
    language: item?.language ?? "",
    direction: item?.direction ?? "",
    blocks: detail ? buildArticleBlocks(detail.blocks, copy) : [],
    message,
    messageRole: failure ? "alert" : "status",
    showRetry: Boolean(failure) && !isGone,
    showOpenInBrowser:
      Boolean(post?.webUrl) && !isGone && (Boolean(failure) || isWebOnly),
  };
};

export const selectViewData = ({ state, props = {}, i18n }) => {
  const copy = selectNewsCopy(i18n);
  const dateTime = i18n.dateTime;
  const tags = state.feed?.tags ?? [];
  const isDialog = props.surface !== "page";
  const selectedTagIds = state.selectedTagIds.filter((tagId) =>
    tags.some(({ id }) => id === tagId),
  );
  const posts = (state.feed?.posts ?? [])
    .filter(
      ({ tagId }) =>
        selectedTagIds.length === 0 || selectedTagIds.includes(tagId),
    )
    .map((post) =>
      buildNewsPostItem(post, {
        tags,
        dateTime,
        isCoverBroken: state.brokenCoverPostIds.includes(post.id),
      }),
    );
  const article = buildArticle(state, { copy, dateTime, tags });

  let listMessage = "";
  if (!state.feed) {
    listMessage = state.hasFailed && !state.isLoading ? copy.failedLoad : "";
    listMessage ||= copy.loading;
  } else if (posts.length === 0) {
    listMessage = selectedTagIds.length > 0 ? copy.noMatches : copy.empty;
  }

  const isCompactHeader = state.isTouchMode;
  let headerStyle = "min-height: 48px; padding: 0 var(--spacing-md);";
  if (isCompactHeader) {
    headerStyle += " border-bottom: 1px solid var(--border);";
  } else if (isDialog) {
    headerStyle = `padding: 16px 16px 12px; padding-inline-start: ${article ? 16 : 24}px;`;
  } else {
    headerStyle = "padding: 16px 16px 8px;";
  }
  let titleSize = "md";
  let gutterStyle = "";
  if (!isCompactHeader) {
    titleSize = isDialog ? "lg" : "h2";
    gutterStyle = `--news-gutter: ${isDialog ? 24 : 16}px;`;
  }

  return {
    title: copy.title,
    titleSize,
    headerStyle,
    iconButtonStyle: isCompactHeader ? TOUCH_TARGET_STYLE : "",
    gutterStyle,
    backLabel: copy.backButton,
    closeLabel: copy.closeButton,
    showClose: isDialog,
    showFilterButton: !article && tags.length > 1,
    filterLabel: copy.filterButton,
    filterButtonVariant: selectedTagIds.length > 0 ? "pr" : "ol",
    filterOptions: tags.map(({ id, name }) => ({
      id,
      name,
      isPressed: selectedTagIds.includes(id) ? "true" : "false",
    })),
    showInlineFilter: state.filter.isOpen && state.filter.isInline,
    showFilterPopover: state.filter.isOpen && !state.filter.isInline,
    filterX: state.filter.x,
    filterY: state.filter.y,
    clearLabel: copy.clearButton,
    clearDisabled: selectedTagIds.length === 0,
    posts,
    listDisplay: article ? "display: none;" : "",
    listMessage,
    showListRetry: !state.feed && state.hasFailed && !state.isLoading,
    retryLabel: copy.retryButton,
    article,
    openInBrowserLabel: copy.openInBrowserButton,
    playingVideo: state.playingVideo,
  };
};
