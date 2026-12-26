import { formatCalendarDate } from "../dates.js";
import { getTextDirection } from "../textDirection.js";
import { selectI18nCopy } from "./i18nCopy.js";

// Shown for a post without a picture, or whose picture can't load.
export const NEWS_DEFAULT_COVER_URL = "/public/news-default-cover.webp";

export const selectNewsCopy = (i18n) => selectI18nCopy(i18n, ["news"]);

/** What a post's card shows. Its text is in the post's own language. */
export const buildNewsPostItem = (
  post,
  { tags = [], dateTime, isCoverBroken = false },
) => ({
  id: post.id,
  title: post.title,
  language: post.language,
  direction: getTextDirection(post.language),
  date: formatCalendarDate(post.publishedAt, dateTime),
  tagName: tags.find(({ id }) => id === post.tagId)?.name ?? "",
  coverUrl:
    post.coverUrl && !isCoverBroken ? post.coverUrl : NEWS_DEFAULT_COVER_URL,
  coverAlt: post.coverAlt,
});

/**
 * Opens a post the reader chose: in the app with `openReader`, or its page on
 * the web in the browser when it has no body for the app.
 */
export const openNewsPost = ({ appService, openReader }, { postId }) => {
  const post = appService.getNews().feed?.posts.find(({ id }) => id === postId);
  if (post && !post.hasBody && post.webUrl) {
    appService.openUrl(post.webUrl);
    return;
  }
  openReader({ postId });
};
