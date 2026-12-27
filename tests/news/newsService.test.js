import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createAnnouncement,
  createCard,
  createDb,
  createFeed,
  createNews,
  createPost,
  DAY_MS,
  NOW,
} from "./newsHarness.js";

const HOUR_MS = 60 * 60 * 1000;
const offline = () => new TypeError("Failed to fetch");
const text = (value) => [{ type: "PARAGRAPH", text: value }];
const ids = (news) => news.getNews().feed?.posts.map(({ id }) => id);

beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the feed", () => {
  it("shows the saved news at once and refreshes behind it", async () => {
    const first = await createNews({ feed: createFeed([createPost("one")]) });
    await first.news.refreshNews();

    const second = await createNews({
      db: first.db,
      feed: createFeed([createPost("two"), createPost("one")], {
        feedHash: "feed-2",
      }),
    });
    const seen = [];
    second.subject.pipe().subscribe(({ action }) => {
      if (action === "app.news.changed") seen.push(ids(second.news));
    });
    await second.news.refreshNews();

    expect(second.newsClient.getFeed).toHaveBeenCalledWith({
      language: "en",
      knownFeedHash: "feed-1",
    });
    expect(ids(second.news)).toEqual(["two", "one"]);
    expect(seen.at(-1)).toEqual(["two", "one"]);
  });

  it("keeps the saved news offline, also after a restart", async () => {
    const first = await createNews({ feed: createFeed([createPost("one")]) });
    await first.news.refreshNews();

    const second = await createNews({ db: first.db });
    second.server.error = offline();
    await second.news.refreshNews();

    expect(ids(second.news)).toEqual(["one"]);
    expect(second.news.getNews()).toMatchObject({
      isLoading: false,
      hasFailed: true,
    });
  });

  it("keeps the feed that the API says is unchanged", async () => {
    const { news, newsClient } = await createNews({
      feed: createFeed([createPost("one")]),
    });
    await news.refreshNews();
    await news.refreshNews();

    expect(newsClient.getFeed).toHaveBeenLastCalledWith({
      language: "en",
      knownFeedHash: "feed-1",
    });
    expect(ids(news)).toEqual(["one"]);
  });

  it("asks once when several places refresh at the same time", async () => {
    const { news, newsClient } = await createNews();
    await Promise.all([news.refreshNews(), news.refreshNews()]);

    expect(newsClient.getFeed).toHaveBeenCalledTimes(1);
  });

  it("refreshes at the start and once the news is two hours old", async () => {
    const { clock, news, newsClient } = await createNews();
    vi.useFakeTimers();
    const pass = async (ms) => {
      clock.now += ms;
      await vi.advanceTimersByTimeAsync(ms);
    };

    news.startNews();
    news.startNews();
    await vi.advanceTimersByTimeAsync(0);
    expect(newsClient.getFeed).toHaveBeenCalledTimes(1);

    await pass(1.5 * HOUR_MS);
    expect(newsClient.getFeed).toHaveBeenCalledTimes(1);
    await pass(HOUR_MS);
    expect(newsClient.getFeed).toHaveBeenCalledTimes(2);
  });

  it("tries again soon when it could not refresh at the start", async () => {
    const feed = createFeed([createAnnouncement("important")]);
    const first = await createNews({ feed });
    await first.news.refreshNews();

    // Started again minutes later, before the connection is back.
    const clock = { now: NOW + 5 * 60 * 1000 };
    const second = await createNews({ db: first.db, feed, clock });
    second.server.error = offline();
    vi.useFakeTimers();
    second.news.startNews();
    await vi.advanceTimersByTimeAsync(0);
    expect(second.news.hasNewsAnnouncement()).toBe(false);

    second.server.error = undefined;
    clock.now += HOUR_MS / 6;
    await vi.advanceTimersByTimeAsync(HOUR_MS / 6);
    expect(second.news.hasNewsAnnouncement()).toBe(true);
    expect(second.newsClient.getFeed).toHaveBeenCalledTimes(2);

    // Then it is every two hours again.
    clock.now += HOUR_MS;
    await vi.advanceTimersByTimeAsync(HOUR_MS);
    expect(second.newsClient.getFeed).toHaveBeenCalledTimes(2);
  });

  it("skips a refresh of news younger than asked", async () => {
    const { clock, news, newsClient } = await createNews();
    await news.refreshNews();
    clock.now += 4 * 60 * 1000;
    await news.refreshNews({ maxAgeMs: 5 * 60 * 1000 });
    expect(newsClient.getFeed).toHaveBeenCalledTimes(1);

    clock.now += 2 * 60 * 1000;
    await news.refreshNews({ maxAgeMs: 5 * 60 * 1000 });
    expect(newsClient.getFeed).toHaveBeenCalledTimes(2);
  });

  it("loads the news again in a new language", async () => {
    const { app, news, newsClient, subject } = await createNews();
    news.startNews();
    await news.refreshNews();

    app.language = "ja";
    subject.dispatch("app.userConfig.changed", { key: "locale" });
    await news.refreshNews();

    expect(newsClient.getFeed).toHaveBeenLastCalledWith({
      language: "ja",
      knownFeedHash: undefined,
    });
  });

  it("works when the database can't be read or written", async () => {
    const db = createDb();
    const { news } = await createNews({
      db,
      feed: createFeed([createPost("one")]),
    });
    db.get.mockRejectedValue(new Error("broken"));
    db.set.mockRejectedValue(new Error("full"));
    await news.refreshNews();

    expect(ids(news)).toEqual(["one"]);
  });
});

describe("a post", () => {
  it("opens from what was saved, also offline after a restart", async () => {
    const first = await createNews({
      feed: createFeed([createPost("one")]),
      bodies: { one: text("Hello") },
    });
    await first.news.refreshNews();
    await first.news.getNewsPost({ postId: "one" });
    await first.news.getNewsPost({ postId: "one" });
    expect(first.newsClient.getPost).toHaveBeenCalledTimes(1);

    const second = await createNews({ db: first.db });
    second.server.error = offline();
    const { blocks } = await second.news.getNewsPost({ postId: "one" });
    expect(blocks).toEqual(text("Hello"));
  });

  it("loads again once it has changed", async () => {
    const { news, newsClient, server } = await createNews({
      feed: createFeed([createPost("one")]),
      bodies: { one: text("Old") },
    });
    await news.refreshNews();
    await news.getNewsPost({ postId: "one" });

    server.feed = createFeed([createPost("one", { hash: "new" })], {
      feedHash: "feed-2",
    });
    server.bodies.one = text("New");
    await news.refreshNews();

    const { blocks } = await news.getNewsPost({ postId: "one" });
    expect(blocks).toEqual(text("New"));
    expect(newsClient.getPost).toHaveBeenCalledTimes(2);
  });

  it("shows the saved text of a changed post while offline", async () => {
    const { news, newsClient, server } = await createNews({
      feed: createFeed([createPost("one")]),
      bodies: { one: text("Old") },
    });
    await news.refreshNews();
    await news.getNewsPost({ postId: "one" });
    server.feed = createFeed([createPost("one", { hash: "new" })], {
      feedHash: "feed-2",
    });
    await news.refreshNews();
    newsClient.getPost.mockRejectedValueOnce(
      Object.assign(new Error("offline"), { code: "news_unavailable" }),
    );

    const { blocks } = await news.getNewsPost({ postId: "one" });
    expect(blocks).toEqual(text("Old"));
  });

  it("forgets a post that was taken down", async () => {
    const { db, news, server } = await createNews({
      feed: createFeed([createPost("one")]),
    });
    await news.refreshNews();
    await news.getNewsPost({ postId: "one" });
    server.feed = createFeed([], { feedHash: "feed-2" });
    await news.refreshNews();

    await expect(news.getNewsPost({ postId: "one" })).rejects.toMatchObject({
      code: "news_post_not_found",
    });
    expect(db.values.get("newsPostCache")).toEqual([]);
  });

  it("saves the last ten opened", async () => {
    const posts = Array.from({ length: 12 }, (_, index) =>
      createPost(`post-${index}`),
    );
    const { db, news } = await createNews({ feed: createFeed(posts) });
    await news.refreshNews();
    for (const { id } of posts) {
      await news.getNewsPost({ postId: id });
    }

    expect(db.values.get("newsPostCache").map(({ post }) => post.id)).toEqual(
      [11, 10, 9, 8, 7, 6, 5, 4, 3, 2].map((n) => `post-${n}`),
    );
  });
});

describe("the card", () => {
  it("stays closed after a restart, and shows the next one", async () => {
    const feed = createFeed([createCard("one"), createCard("two")]);
    const first = await createNews({ feed });
    await first.news.refreshNews();
    expect(first.news.getNewsCard().id).toBe("one");
    await first.news.closeNewsCard({ postId: "one" });
    expect(first.news.getNewsCard().id).toBe("two");

    const second = await createNews({ db: first.db, feed });
    await second.news.refreshNews();
    expect(second.news.getNewsCard().id).toBe("two");
  });

  it("goes away at its end", async () => {
    const { clock, news } = await createNews({
      feed: createFeed([createCard("one")]),
    });
    await news.refreshNews();
    clock.now += 10 * DAY_MS;

    expect(news.getNewsCard()).toBeUndefined();
  });

  it("waits for a refresh after the app was updated", async () => {
    const feed = createFeed([createCard("update-now")]);
    const first = await createNews({ feed });
    await first.news.refreshNews();

    const updated = await createNews({
      db: first.db,
      feed: createFeed([createPost("other")], { feedHash: "feed-2" }),
      source: { version: "1.3.0" },
    });
    updated.server.error = offline();
    await updated.news.refreshNews();
    expect(ids(updated.news)).toEqual(["update-now"]);
    expect(updated.news.getNewsCard()).toBeUndefined();

    updated.server.error = undefined;
    await updated.news.refreshNews();
    expect(updated.newsClient.getFeed).toHaveBeenLastCalledWith({
      language: "en",
      knownFeedHash: undefined,
    });
  });

  it("forgets closings long after a card can run", async () => {
    const { clock, news, userConfig } = await createNews({
      feed: createFeed([createCard("one")]),
    });
    await news.refreshNews();
    await news.closeNewsCard({ postId: "one" });
    expect(userConfig.getUserConfig("news.closedCards.one")).toBe(NOW);

    clock.now += 121 * DAY_MS;
    await news.refreshNews();
    expect(userConfig.getUserConfig("news.closedCards.one")).toBeUndefined();
  });
});

describe("the big announcement", () => {
  const feed = createFeed([
    createAnnouncement("important"),
    createAnnouncement("second"),
  ]);

  it("shows once, and the next one at the next start", async () => {
    const first = await createNews({ feed });
    await first.news.refreshNews();
    expect(first.news.hasNewsAnnouncement()).toBe(true);
    expect(first.news.takeNewsAnnouncement().id).toBe("important");
    expect(first.news.hasNewsAnnouncement()).toBe(false);
    expect(first.news.takeNewsAnnouncement()).toBeUndefined();
    await first.news.closeNewsAnnouncement({ postId: "important" });

    const second = await createNews({ db: first.db, feed });
    await second.news.refreshNews();
    expect(second.news.takeNewsAnnouncement().id).toBe("second");
  });

  it("shows again when the app stopped before it was closed", async () => {
    const first = await createNews({ feed });
    await first.news.refreshNews();
    first.news.takeNewsAnnouncement();

    const second = await createNews({ db: first.db, feed });
    await second.news.refreshNews();
    expect(second.news.takeNewsAnnouncement().id).toBe("important");
  });

  it("waits for the news in the app's language", async () => {
    const { app, news } = await createNews({ feed });
    await news.refreshNews();
    app.language = "ja";
    expect(news.hasNewsAnnouncement()).toBe(false);
    expect(news.takeNewsAnnouncement()).toBeUndefined();

    await news.refreshNews();
    expect(news.takeNewsAnnouncement().id).toBe("important");
  });

  it("never comes from saved news that could not be refreshed", async () => {
    const first = await createNews({ feed });
    await first.news.refreshNews();

    const second = await createNews({ db: first.db, feed });
    second.server.error = offline();
    await second.news.refreshNews();
    expect(ids(second.news)).toEqual(["important", "second"]);
    expect(second.news.hasNewsAnnouncement()).toBe(false);
  });
});
