// RouteVN News as the app reads it, from the news API or from what it saved.
// The API serves every released version of the app the same posts, so a value
// this version does not know never costs the reader the feed or the post: only
// the part that carries it is left out or gets its default.

import { osOf } from "./deviceFacts.js";

export const NEWS_PROMOTION_TYPE = Object.freeze({
  CARD: "CARD",
  DIALOG: "DIALOG",
});

const LAYOUTS = ["split", "vertical", "stretch"];
const VARIANTS = ["pr", "se", "ol", "gh", "de", "lk"];
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
// Posts and tags are named by their file names; config paths split on dots.
const NEWS_ID = /^[a-z0-9-]{1,80}$/;
const ICON_NAME = /^[A-Za-z][A-Za-z0-9-]*$/;

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const isText = (value) => typeof value === "string" && value.trim() !== "";

const isNewsId = (value) => typeof value === "string" && NEWS_ID.test(value);

const isTime = (value) => Number.isSafeInteger(value) && value >= 0;

const isPixels = (value) => Number.isInteger(value) && value > 0;

// Pictures and videos load from the web, over HTTPS only.
const readUrl = (value) => {
  try {
    return new URL(value).protocol === "https:" ? value : undefined;
  } catch {
    return undefined;
  }
};

// News links only to RouteVN's own site. The desktop app's opener permission
// allows it (src-tauri/capabilities/default.json), and would refuse most others.
const NEWS_LINK_URL_PREFIX = "https://routevn.com/";

const readLinkUrl = (value) =>
  typeof value === "string" && value.startsWith(NEWS_LINK_URL_PREFIX)
    ? value
    : undefined;

const readAction = (action) => {
  if (action?.type === "CLOSE" || action?.type === "CHECK_FOR_UPDATES") {
    return { type: action.type };
  }
  if (action?.type === "OPEN_POST" && isNewsId(action.postId)) {
    return { type: "OPEN_POST", postId: action.postId };
  }
  if (action?.type === "OPEN_URL" && readLinkUrl(action.url)) {
    return { type: "OPEN_URL", url: action.url };
  }
  return undefined;
};

const readButton = (button) => {
  const action = readAction(button?.action);
  if (!action || !isText(button.id) || !isText(button.label)) {
    return undefined;
  }
  const read = {
    id: button.id,
    label: button.label,
    variant: VARIANTS.includes(button.variant) ? button.variant : "se",
    action,
  };
  if (button.align === "left") {
    read.align = "left";
  }
  for (const side of ["pre", "suf"]) {
    if (ICON_NAME.test(button[side] ?? "")) {
      read[side] = button[side];
    }
  }
  return read;
};

const readPromotion = (promotion) => {
  if (!isObject(promotion) || !isTime(promotion.endsAt)) {
    return undefined;
  }
  const { type, endsAt } = promotion;
  if (type === NEWS_PROMOTION_TYPE.CARD) {
    return { type, endsAt };
  }
  if (type !== NEWS_PROMOTION_TYPE.DIALOG || !isText(promotion.message)) {
    return undefined;
  }
  const { layout, buttons } = promotion.actions ?? {};
  return {
    type,
    endsAt,
    message: promotion.message,
    actions: {
      layout: LAYOUTS.includes(layout) ? layout : "split",
      buttons: (Array.isArray(buttons) ? buttons : [])
        .map(readButton)
        .filter(Boolean),
    },
  };
};

const readPost = (post) => {
  if (
    !isNewsId(post?.id) ||
    !isText(post.hash) ||
    !isText(post.language) ||
    !isTime(post.publishedAt) ||
    !isText(post.title)
  ) {
    return undefined;
  }
  const hasBody = post.hasBody === true;
  const webUrl = readLinkUrl(post.webUrl);
  // Nothing would open.
  if (!hasBody && !webUrl) {
    return undefined;
  }
  return {
    id: post.id,
    hash: post.hash,
    language: post.language,
    publishedAt: post.publishedAt,
    tagId: post.tagId,
    title: post.title,
    coverUrl: readUrl(post.coverUrl),
    coverAlt: isText(post.coverAlt) ? post.coverAlt : "",
    webUrl,
    hasBody,
    promotion: readPromotion(post.promotion),
  };
};

const readTag = (tag) =>
  isText(tag?.id) && isText(tag.name)
    ? { id: tag.id, name: tag.name }
    : undefined;

/**
 * The feed, newest first, without the posts and tags that cannot be read.
 * Returns undefined for a value that is not a feed.
 */
export const readNewsFeed = (feed) => {
  if (
    !isObject(feed) ||
    !isText(feed.feedHash) ||
    !Array.isArray(feed.tags) ||
    !Array.isArray(feed.posts)
  ) {
    return undefined;
  }
  return {
    feedHash: feed.feedHash,
    tags: feed.tags.map(readTag).filter(Boolean),
    posts: feed.posts.map(readPost).filter(Boolean),
  };
};

const readImage = (image) =>
  readUrl(image?.url) && isPixels(image.width) && isPixels(image.height)
    ? {
        url: image.url,
        width: image.width,
        height: image.height,
        alt: isText(image.alt) ? image.alt : "",
      }
    : undefined;

const readTarget = (target) => {
  if (target?.type === "URL" && readLinkUrl(target.url)) {
    return { type: "URL", url: target.url };
  }
  if (target?.type === "POST" && isNewsId(target.postId)) {
    return { type: "POST", postId: target.postId };
  }
  return undefined;
};

const readBlock = (block) => {
  switch (block?.type) {
    case "HEADING":
      return isText(block.text)
        ? {
            type: "HEADING",
            level: block.level === 2 ? 2 : 3,
            text: block.text,
          }
        : undefined;
    case "PARAGRAPH":
    case "QUOTE":
    case "CODE":
      return isText(block.text)
        ? { type: block.type, text: block.text }
        : undefined;
    case "LIST": {
      const items = Array.isArray(block.items)
        ? block.items.filter(isText)
        : [];
      return items.length > 0
        ? {
            type: "LIST",
            style: block.style === "NUMBER" ? "NUMBER" : "BULLET",
            items,
          }
        : undefined;
    }
    case "IMAGES": {
      const images = Array.isArray(block.images)
        ? block.images.map(readImage).filter(Boolean)
        : [];
      return images.length > 0 ? { type: "IMAGES", images } : undefined;
    }
    case "VIDEO":
      return readUrl(block.url) &&
        isPixels(block.width) &&
        isPixels(block.height)
        ? {
            type: "VIDEO",
            url: block.url,
            posterUrl: readUrl(block.posterUrl),
            width: block.width,
            height: block.height,
            caption: isText(block.caption) ? block.caption : "",
          }
        : undefined;
    case "YOUTUBE":
      return YOUTUBE_ID.test(block.videoId ?? "") && isText(block.title)
        ? { type: "YOUTUBE", videoId: block.videoId, title: block.title }
        : undefined;
    case "LINK": {
      const target = readTarget(block.target);
      return target && isText(block.text)
        ? { type: "LINK", text: block.text, target }
        : undefined;
    }
    default:
      return undefined;
  }
};

/**
 * One post with its body, without the blocks that cannot be read. Returns
 * undefined for a value that is not a post.
 */
export const readNewsPostDetail = (detail) => {
  const post = readPost(detail?.post);
  if (!post || !Array.isArray(detail.blocks)) {
    return undefined;
  }
  return { post, blocks: detail.blocks.map(readBlock).filter(Boolean) };
};

const INLINE_MARKS = [
  { mark: "`", style: "code" },
  { mark: "**", style: "bold" },
  { mark: "*", style: "italic" },
];

const isSpace = (character) => character === undefined || /\s/.test(character);

// Where the marked text that opens at `start` closes, or -1. As in Markdown,
// marks hug the text they style, so "*SCAPE" and "2 * 3 * 4" stay as written.
const findClosingMark = (text, start, mark) => {
  const from = start + mark.length;
  if (isSpace(text[from])) {
    return -1;
  }
  for (
    let end = text.indexOf(mark, from + 1);
    end !== -1;
    end = text.indexOf(mark, end + 1)
  ) {
    // One of the two stars of a bold mark does not close italic text.
    const insideBoldMark =
      mark === "*" && (text[end + 1] === "*" || text[end - 1] === "*");
    // Of three stars, the first closes the italic text inside the bold.
    const closesItalicFirst = mark === "**" && text[end + 2] === "*";
    if (!isSpace(text[end - 1]) && !insideBoldMark && !closesItalicFirst) {
      return end;
    }
  }
  return -1;
};

/**
 * Splits text with `**bold**`, `*italic*` and `` `code` `` into runs:
 * `[{ text, bold, italic, code }]`. A mark with no pair stays as written.
 */
export const parseNewsText = (
  text,
  style = { bold: false, italic: false, code: false },
) => {
  const runs = [];
  const pushRun = (runText, runStyle) => {
    if (runText !== "") {
      runs.push({ text: runText, ...runStyle });
    }
  };
  let plainFrom = 0;
  let index = 0;
  while (index < text.length) {
    const opening = INLINE_MARKS.find(({ mark }) =>
      text.startsWith(mark, index),
    );
    const end = opening ? findClosingMark(text, index, opening.mark) : -1;
    if (end === -1) {
      index += opening?.mark.length ?? 1;
      continue;
    }
    pushRun(text.slice(plainFrom, index), style);
    const inner = text.slice(index + opening.mark.length, end);
    const innerStyle = { ...style, [opening.style]: true };
    if (opening.style === "code") {
      pushRun(inner, innerStyle);
    } else {
      runs.push(...parseNewsText(inner, innerStyle));
    }
    index = end + opening.mark.length;
    plainFrom = index;
  }
  pushRun(text.slice(plainFrom), style);
  return runs;
};

/** The platform the news API knows this app by. */
export const getNewsPlatform = ({ platform, navigator }) =>
  platform === "tauri" ? (osOf(navigator) ?? "linux") : (platform ?? "web");

/** The site a link opens, as its row names it: "routevn.com". */
export const getNewsLinkSite = (url) =>
  new URL(url).hostname.replace(/^www\./, "");

/** The newest post with this promotion that is running and not closed. */
export const findPromotedPost = (posts, { type, now, isClosed }) =>
  posts.find(
    ({ id, promotion }) =>
      promotion?.type === type && promotion.endsAt > now && !isClosed(id),
  );
