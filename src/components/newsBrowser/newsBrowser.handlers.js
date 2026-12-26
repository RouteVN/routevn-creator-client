import { filter } from "rxjs";
import { getInlineEndX } from "../../internal/textDirection.js";
import { openNewsPost } from "../../internal/ui/newsPosts.js";
import { playTutorialVideo } from "../../internal/ui/tutorialVideoPlayback.js";

const REFRESH_ON_OPEN_AFTER_MS = 5 * 60 * 1000;
// Narrower than this, the filter opens as a row under the header. A menu over
// the list would cover most of it.
const INLINE_FILTER_MAX_WIDTH = 560;

const loadPost = async (deps, { postId }) => {
  const { appService, store, render } = deps;
  try {
    const detail = await appService.getNewsPost({ postId });
    store.setPostDetail({ postId, detail });
  } catch (error) {
    console.warn("Could not load the news post", error);
    store.setPostFailure({
      postId,
      failure: error.code === "news_post_not_found" ? "gone" : "failed",
    });
  }
  render();
};

const openReader = async (deps, { postId }) => {
  const { store, render, refs } = deps;
  const scroller = store.selectOpenPost() ? refs.postScroll : refs.listScroll;
  store.openPost({ postId, scrollTop: scroller?.scrollTop ?? 0 });
  store.startPost({ postId });
  render();
  refs.postScroll.scrollTop = 0;
  // The arrow keys scroll the post. Its button in the list is hidden now.
  refs.article.focus({ preventScroll: true });
  await loadPost(deps, { postId });
};

const openPostById = (deps, postId) =>
  openNewsPost(
    {
      appService: deps.appService,
      openReader: (options) => openReader(deps, options),
    },
    { postId },
  );

// New posts would move the list under a reader who scrolled it, so they wait
// until News opens again.
const showNews = ({ appService, store, refs, render }) => {
  const news = appService.getNews();
  const isScrolled =
    store.selectListScrollTop() > 0 || refs.listScroll?.scrollTop > 0;
  if (store.selectFeed() && isScrolled) return;
  store.setNews(news);
  render();
};

export const handleBeforeMount = (deps) => {
  const { appService, store, subject, uiConfig } = deps;
  store.setUiConfig({ uiConfig });
  store.setNews(appService.getNews());
  const subscription = subject
    .pipe(filter(({ action }) => action === "app.news.changed"))
    .subscribe(() => showNews(deps));
  return () => subscription.unsubscribe();
};

export const handleAfterMount = (deps) => {
  const { appService, props } = deps;
  void appService.refreshNews({ maxAgeMs: REFRESH_ON_OPEN_AFTER_MS });
  if (props.postId) {
    void openReader(deps, { postId: props.postId });
  }
};

export const handleCloseClick = ({ dispatchEvent }) => {
  dispatchEvent(new CustomEvent("close"));
};

export const handleBackClick = (deps) => {
  const { store, render, refs } = deps;
  const closed = store.selectOpenPost();
  if (!closed) return false;
  store.closePost();
  render();
  const previous = store.selectOpenPost();
  if (previous) {
    refs.postScroll.scrollTop = previous.scrollTop;
    refs.article.focus({ preventScroll: true });
  } else {
    refs.listScroll.scrollTop = store.selectListScrollTop();
    store.resetListScrollTop();
    refs.listScroll
      .querySelector(`button[data-post-id="${closed.postId}"]`)
      ?.focus({ preventScroll: true });
  }
  return true;
};

export const handleRetryClick = ({ appService }) => {
  void appService.refreshNews();
};

export const handlePostRetryClick = async (deps) => {
  const { store, render } = deps;
  const { postId } = store.selectOpenPost();
  store.startPost({ postId });
  render();
  await loadPost(deps, { postId });
};

export const handleOpenInBrowserClick = ({ appService, store }) => {
  appService.openUrl(store.selectOpenPostWebUrl());
};

export const handlePostClick = (deps, payload) => {
  void openPostById(deps, payload._event.currentTarget.dataset.postId);
};

export const handleCoverError = ({ store, render }, payload) => {
  store.markCoverBroken({
    postId: payload._event.currentTarget.dataset.postId,
  });
  render();
};

export const handleLinkClick = (deps, payload) => {
  const { postId, url } = payload._event.currentTarget.dataset;
  if (postId) {
    void openPostById(deps, postId);
    return;
  }
  deps.appService.openUrl(url);
};

export const handleVideoClick = (deps, payload) => {
  const { appService, store, render } = deps;
  const { videoId, title } = payload._event.currentTarget.dataset;
  const openPlayer = () => {
    store.openVideoPlayer({ videoId, title });
    render();
  };
  playTutorialVideo({ appService, openPlayer }, { youtubeId: videoId });
};

export const handleVideoPlayerClose = ({ store, render }) => {
  store.closeVideoPlayer();
  render();
};

export const handleFilterClick = (deps, payload) => {
  const { appService, store, render, refs } = deps;
  if (store.selectIsFilterOpen()) {
    store.closeFilter();
    render();
    return;
  }
  const rect = payload._event.currentTarget.getBoundingClientRect();
  store.openFilter({
    isInline: refs.root.getBoundingClientRect().width < INLINE_FILTER_MAX_WIDTH,
    x: Math.round(getInlineEndX(rect, appService.getDocumentDirection())),
    y: Math.round(rect.bottom),
  });
  render();
};

export const handleFilterClose = ({ store, render }) => {
  store.closeFilter();
  render();
};

// A tag applies at once, and the list starts from its top again.
const updateTags = ({ store, render, refs }, update) => {
  update(store);
  render();
  refs.listScroll.scrollTop = 0;
};

export const handleFilterOptionClick = (deps, payload) => {
  const { tagId } = payload._event.currentTarget.dataset;
  updateTags(deps, (store) => store.toggleTag({ tagId }));
};

export const handleClearFilterClick = (deps) => {
  updateTags(deps, (store) => store.clearTags());
};
