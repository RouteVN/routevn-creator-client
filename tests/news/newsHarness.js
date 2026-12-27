import { vi } from "vitest";
import { createNewsService } from "../../src/deps/services/shared/newsService.js";
import { createUserConfigService } from "../../src/deps/services/shared/userConfigService.js";
import Subject from "../../src/deps/subject.js";

export const NOW = Date.UTC(2026, 5, 20, 12);
export const DAY_MS = 24 * 60 * 60 * 1000;

export const createPost = (id, fields = {}) => ({
  id,
  hash: `${id}-hash`,
  language: "en",
  publishedAt: NOW - DAY_MS,
  tagId: "guide",
  title: `Post ${id}`,
  coverUrl: `https://pictures.example/${id}.webp`,
  coverAlt: "",
  webUrl: `https://routevn.com/en/blog/${id}`,
  hasBody: true,
  promotion: null,
  ...fields,
});

export const createCard = (id, fields = {}) =>
  createPost(id, {
    promotion: { type: "CARD", endsAt: NOW + 10 * DAY_MS },
    ...fields,
  });

export const createAnnouncement = (id, { buttons, ...fields } = {}) =>
  createPost(id, {
    promotion: {
      type: "DIALOG",
      endsAt: NOW + 10 * DAY_MS,
      message: "Uploads pause **tomorrow**.",
      actions: {
        layout: "split",
        buttons: buttons ?? [
          {
            id: "ok",
            label: "Got It",
            variant: "pr",
            action: { type: "CLOSE" },
          },
        ],
      },
    },
    ...fields,
  });

export const createFeed = (posts, fields = {}) => ({
  feedHash: "feed-1",
  tags: [
    { id: "guide", name: "Guide" },
    { id: "event", name: "Event" },
  ],
  posts,
  ...fields,
});

/** An app database that keeps what is saved, as a restarted app finds it. */
export const createDb = (saved = {}) => {
  const values = new Map(Object.entries(saved));
  return {
    values,
    get: vi.fn(async (key) => structuredClone(values.get(key))),
    set: vi.fn(async (key, value) => {
      values.set(key, structuredClone(value));
    }),
  };
};

/**
 * The real news service on the real user config, with the news API faked. Give
 * a second one the first one's `db` to restart the app.
 */
export const createNews = async ({
  db = createDb(),
  feed = createFeed([]),
  bodies = {},
  source = {},
  clock = { now: NOW },
} = {}) => {
  const subject = new Subject();
  const server = { feed, bodies, error: undefined };
  const newsClient = {
    getFeed: vi.fn(async ({ knownFeedHash }) => {
      if (server.error) throw server.error;
      return knownFeedHash === server.feed.feedHash
        ? undefined
        : structuredClone(server.feed);
    }),
    getPost: vi.fn(async ({ postId }) => {
      if (server.error) throw server.error;
      const post = server.feed.posts.find(({ id }) => id === postId);
      if (!post) {
        throw Object.assign(new Error("gone"), { code: "news_post_not_found" });
      }
      return structuredClone({ post, blocks: server.bodies[postId] ?? [] });
    }),
  };
  const userConfig = createUserConfigService({ db, subject });
  await userConfig.initUserConfig();
  const app = {
    platform: "windows",
    version: "1.2.0",
    language: "en",
    ...source,
  };
  const news = createNewsService({
    db,
    newsClient,
    subject,
    userConfig,
    getSource: () => ({ ...app }),
    now: () => clock.now,
  });
  return { app, clock, db, news, newsClient, server, subject, userConfig };
};

export const settle = async (turns = 5) => {
  for (let turn = 0; turn < turns; turn += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};
