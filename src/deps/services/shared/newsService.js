import { filter } from "rxjs";
import {
  findPromotedPost,
  NEWS_PROMOTION_TYPE,
  readNewsFeed,
  readNewsPostDetail,
} from "../../../internal/news.js";

export const NEWS_CHANGED_ACTION = "app.news.changed";
export const NEWS_FEED_CACHE_DB_KEY = "newsFeedCache";
export const NEWS_POST_CACHE_DB_KEY = "newsPostCache";

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const CHECK_INTERVAL_MS = 10 * MINUTE_MS;
const REFRESH_AFTER_MS = 120 * MINUTE_MS;
const MAX_SAVED_POSTS = 10;
// A closed card or announcement is remembered longer than one can run: a card
// at most 90 days and an announcement at most 30.
const CLOSED_CARDS = { key: "news.closedCards", keepMs: 120 * DAY_MS };
const SEEN_ANNOUNCEMENTS = {
  key: "news.seenAnnouncements",
  keepMs: 60 * DAY_MS,
};

/**
 * The RouteVN Blog: the posts, each post's body, and which card or announcement
 * is due. Saved news shows at once, also offline, and refreshes behind it.
 *
 * `getSource` answers what a feed is made for: `{ platform, version,
 * language }`. `app.news.changed` is dispatched when the news, or whether it
 * is loading or failed, changes.
 */
export const createNewsService = ({
  db,
  newsClient,
  subject,
  userConfig,
  getSource,
  now = Date.now,
}) => {
  let started = false;
  let feed;
  // What the feed was made for, and when it was last known to be current.
  let feedSource;
  let refreshedAt;
  // Opened posts with their bodies, the last opened first.
  let savedPosts = [];
  let restoring;
  let refreshing;
  let requestedLanguage;
  let failed = false;
  let refreshedSinceLaunch = false;
  let announced = false;

  const notify = () => subject.dispatch(NEWS_CHANGED_ACTION);

  // The next start reads what is saved here, so a failed save costs a reload
  // then and nothing now.
  const save = async (key, value) => {
    try {
      await db.set(key, value);
    } catch (error) {
      console.warn("Could not save the news", error);
    }
  };

  const saveFeed = () =>
    save(NEWS_FEED_CACHE_DB_KEY, { feed, source: feedSource, refreshedAt });

  const isFromThisApp = (source) => {
    const { platform, version } = getSource();
    return source?.platform === platform && source.version === version;
  };

  const isForSource = (source) =>
    isFromThisApp(source) && source.language === getSource().language;

  const restoreFeed = async () => {
    const saved = await db.get(NEWS_FEED_CACHE_DB_KEY);
    const savedFeed = readNewsFeed(saved?.feed);
    if (!savedFeed) return;
    feed = savedFeed;
    feedSource = saved.source;
    refreshedAt = saved.refreshedAt;
    // A card can be meant for some versions only, such as one that asks for an
    // update, so another version's cards wait for the first refresh.
    if (!isFromThisApp(feedSource)) {
      feed.posts.forEach((post) => {
        post.promotion = undefined;
      });
    }
  };

  const restorePosts = async () => {
    const saved = await db.get(NEWS_POST_CACHE_DB_KEY);
    if (Array.isArray(saved)) {
      savedPosts = saved.map(readNewsPostDetail).filter(Boolean);
    }
  };

  const restore = () => {
    restoring ??= Promise.allSettled([restoreFeed(), restorePosts()]);
    return restoring;
  };

  const forgetOldClosings = ({ key, keepMs }) => {
    for (const [postId, closedAt] of Object.entries(
      userConfig.getUserConfig(key) ?? {},
    )) {
      if (!(now() - closedAt < keepMs)) {
        userConfig.setUserConfig(`${key}.${postId}`, undefined);
      }
    }
  };

  const refresh = async () => {
    await restore();
    const source = getSource();
    requestedLanguage = source.language;
    let nextFeed;
    try {
      nextFeed = await newsClient.getFeed({
        language: source.language,
        knownFeedHash: isForSource(feedSource) ? feed?.feedHash : undefined,
      });
    } catch (error) {
      // The saved news stays. With none, News offers to try again.
      console.warn("Could not refresh the news", error);
      failed = true;
      return;
    }

    failed = false;
    refreshedSinceLaunch = true;
    refreshedAt = now();
    if (nextFeed) {
      feed = nextFeed;
      feedSource = source;
      const postIds = new Set(feed.posts.map(({ id }) => id));
      const current = savedPosts.filter(({ post }) => postIds.has(post.id));
      if (current.length < savedPosts.length) {
        savedPosts = current;
        void save(NEWS_POST_CACHE_DB_KEY, savedPosts);
      }
    }
    void saveFeed();
    forgetOldClosings(CLOSED_CARDS);
    forgetOldClosings(SEEN_ANNOUNCEMENTS);
  };

  const refreshNews = ({ maxAgeMs = 0 } = {}) => {
    if (refreshing) return refreshing;
    // After a failure, the saved news can be recent while nothing was loaded
    // since the launch, so its age says nothing.
    const age = now() - refreshedAt;
    if (!failed && isForSource(feedSource) && age >= 0 && age < maxAgeMs) {
      return Promise.resolve();
    }
    refreshing = refresh().finally(() => {
      refreshing = undefined;
      notify();
      refreshForNewLanguage();
    });
    notify();
    return refreshing;
  };

  // The app's language can change at any time, also while the old one's news
  // loads.
  const refreshForNewLanguage = () => {
    if (!refreshing && getSource().language !== requestedLanguage) {
      void refreshNews();
    }
  };

  const isClosed =
    ({ key }) =>
    (postId) =>
      Number.isFinite(userConfig.getUserConfig(`${key}.${postId}`));

  // Closing is for good, so it is saved now rather than on the next autosave.
  // The user config service reports a failed save; until a restart the card or
  // announcement stays closed anyway.
  const close = async ({ key }, postId) => {
    userConfig.setUserConfig(`${key}.${postId}`, now());
    await userConfig.flushUserConfig().catch(() => {});
  };

  const findDueAnnouncement = () =>
    refreshedSinceLaunch && !announced && isForSource(feedSource)
      ? findPromotedPost(feed.posts, {
          type: NEWS_PROMOTION_TYPE.DIALOG,
          now: now(),
          isClosed: isClosed(SEEN_ANNOUNCEMENTS),
        })
      : undefined;

  return {
    /** Shows the saved news, refreshes it, and keeps it fresh. */
    startNews() {
      if (started) return;
      started = true;
      void restore().then(notify);
      void refreshNews();
      setInterval(
        () => void refreshNews({ maxAgeMs: REFRESH_AFTER_MS }),
        CHECK_INTERVAL_MS,
      );
      subject
        .pipe(filter(({ action }) => action === "app.userConfig.changed"))
        .subscribe(refreshForNewLanguage);
    },

    /** The news to show: `{ feed, isLoading, hasFailed }`. */
    getNews() {
      return { feed, isLoading: Boolean(refreshing), hasFailed: failed };
    },

    refreshNews,

    /**
     * A post with its body: `{ post, blocks }`. A saved one opens at once,
     * offline too. Throws a NewsError: `news_post_not_found` for one that was
     * taken down, `news_unavailable` when it can't load.
     */
    async getNewsPost({ postId }) {
      await restore();
      const saved = savedPosts.find(({ post }) => post.id === postId);
      const listed = feed?.posts.find(({ id }) => id === postId);
      const isCurrent =
        saved &&
        saved.post.hash === listed?.hash &&
        saved.post.language === listed.language;
      let detail = saved;
      if (!isCurrent) {
        try {
          detail = await newsClient.getPost({
            postId,
            language: getSource().language,
          });
        } catch (error) {
          if (error.code === "news_post_not_found" || !saved) throw error;
        }
      }
      // Older posts than the feed's are not kept: nothing says when they change.
      if (listed) {
        savedPosts = [
          detail,
          ...savedPosts.filter(({ post }) => post.id !== postId),
        ].slice(0, MAX_SAVED_POSTS);
        void save(NEWS_POST_CACHE_DB_KEY, savedPosts);
      }
      return detail;
    },

    /** The post to show as a card on Projects, or undefined. */
    getNewsCard() {
      return (
        feed &&
        findPromotedPost(feed.posts, {
          type: NEWS_PROMOTION_TYPE.CARD,
          now: now(),
          isClosed: isClosed(CLOSED_CARDS),
        })
      );
    },

    closeNewsCard({ postId }) {
      return close(CLOSED_CARDS, postId);
    },

    /**
     * Whether a big announcement waits to be shown. At most one shows per
     * launch, and only from news refreshed since then and in the app's
     * language, so one that was taken down never shows.
     */
    hasNewsAnnouncement() {
      return Boolean(findDueAnnouncement());
    },

    /** The announcement to show now, counted as this launch's one. */
    takeNewsAnnouncement() {
      const post = findDueAnnouncement();
      announced = Boolean(post) || announced;
      return post;
    },

    closeNewsAnnouncement({ postId }) {
      return close(SEEN_ANNOUNCEMENTS, postId);
    },
  };
};
