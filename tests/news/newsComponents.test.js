// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { createComponent, createI18nRuntime } from "@rettangoli/fe";
import yaml from "js-yaml";
import { parse } from "jempl";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import * as announcementHandlers from "../../src/components/newsAnnouncement/newsAnnouncement.handlers.js";
import * as announcementStore from "../../src/components/newsAnnouncement/newsAnnouncement.store.js";
import * as browserHandlers from "../../src/components/newsBrowser/newsBrowser.handlers.js";
import * as browserMethods from "../../src/components/newsBrowser/newsBrowser.methods.js";
import * as browserStore from "../../src/components/newsBrowser/newsBrowser.store.js";
import * as cardHandlers from "../../src/components/newsCard/newsCard.handlers.js";
import * as cardStore from "../../src/components/newsCard/newsCard.store.js";
import * as dialogHandlers from "../../src/components/newsDialog/newsDialog.handlers.js";
import * as dialogStore from "../../src/components/newsDialog/newsDialog.store.js";
import { readNewsFeed } from "../../src/internal/news.js";
import {
  createAnnouncement,
  createCard,
  createDb,
  createFeed,
  createNews,
  createPost,
  settle,
} from "./newsHarness.js";

const readYaml = (path) => yaml.load(readFileSync(`src/${path}`, "utf8"));

const i18nRuntime = createI18nRuntime({
  defaultLocale: "en",
  locales: ["en"],
  initialCatalogs: { en: readYaml("i18n/en.yaml") },
});

// The components read these when they mount, so each test sets its own.
const appService = {};
const uiConfig = {};
let subject;

const defineComponent = (name, handlers, store, methods) => {
  const view = readYaml(`components/${name}/${name}.view.yaml`);
  view.template = parse(view.template);
  const schema = readYaml(`components/${name}/${name}.schema.yaml`);
  const deps = { appService, uiConfig, __rtglI18nRuntime: i18nRuntime };
  Object.defineProperty(deps, "subject", {
    enumerable: true,
    get: () => subject,
  });
  customElements.define(
    schema.componentName,
    createComponent({ handlers, methods, schema, store, view }, deps),
  );
};

beforeAll(() => {
  globalThis.CSSStyleSheet = class CSSStyleSheet {
    replaceSync() {}
  };
  defineComponent("newsBrowser", browserHandlers, browserStore, browserMethods);
  defineComponent("newsDialog", dialogHandlers, dialogStore);
  defineComponent("newsCard", cardHandlers, cardStore);
  defineComponent("newsAnnouncement", announcementHandlers, announcementStore);
});

beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const text = (value) => [{ type: "PARAGRAPH", text: value }];

const POSTS = [
  createPost("one", { title: "First post" }),
  createPost("two", { title: "Second post", tagId: "event" }),
  createPost("three", { title: "Third post" }),
];

const start = async (options = {}) => {
  const app = await createNews({ feed: createFeed(POSTS), ...options });
  subject = app.subject;
  Object.assign(appService, app.news, {
    openUrl: vi.fn(),
    canEmbedYouTube: vi.fn(() => true),
    getDocumentDirection: () => "ltr",
  });
  return app;
};

const mount = async (tagName, props = {}) => {
  const element = document.createElement(tagName);
  Object.assign(element, props);
  const { surface } = props;
  if (surface) element.setAttribute("surface", surface);
  document.body.append(element);
  await settle();
  const $ = (selector) => element.shadowRoot.querySelector(selector);
  const $$ = (selector) => [...element.shadowRoot.querySelectorAll(selector)];
  return {
    element,
    $,
    $$,
    click: async (selector) => {
      const target = $(selector);
      if (!target) throw new Error(`No ${selector}`);
      target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await settle();
    },
    titles: () => $$(".itemTitle").map((title) => title.textContent.trim()),
    listIsHidden: () => $("#listScroll").style.display === "none",
  };
};

const openBrowser = (props) =>
  mount("rvn-news-browser", { surface: "dialog", ...props });

describe("the news list", () => {
  it("shows each post's picture, date, tag and title, and nothing else", async () => {
    await start({
      feed: createFeed([
        createPost("one", { title: "First post" }),
        createPost("two", { title: "Second post", coverUrl: null }),
      ]),
    });
    const list = await openBrowser();

    expect(list.titles()).toEqual(["First post", "Second post"]);
    expect(list.$("#newsItem0").textContent.replace(/\s+/g, " ").trim()).toBe(
      "Jun 19, 2026GuideFirst post",
    );
    expect(list.$("#newsCover0").getAttribute("src")).toBe(
      "https://pictures.example/one.webp",
    );
    expect(list.$("#newsCover1").getAttribute("src")).toBe(
      "/public/news-default-cover.webp",
    );
  });

  it.each([
    ["rvn-news-browser", "#newsCover0"],
    ["rvn-news-card", "#cover"],
  ])(
    "shows the default picture in %s until a post's own can load",
    async (tagName, cover) => {
      const { news } = await start({ feed: createFeed([createCard("one")]) });
      await news.refreshNews();
      const { $ } = await mount(tagName);
      const src = () => $(cover).getAttribute("src");
      expect(src()).toBe("https://pictures.example/one.webp");
      $(cover).dispatchEvent(new Event("error"));
      await settle();
      expect(src()).toBe("/public/news-default-cover.webp");

      await news.refreshNews();
      await settle();
      expect(src()).toBe("https://pictures.example/one.webp");
    },
  );

  it("offers to try again when nothing could be loaded", async () => {
    const { server } = await start();
    server.error = new TypeError("Failed to fetch");
    const list = await openBrowser();
    expect(list.$("#listScroll").textContent).toContain(
      "Could not load the blog.",
    );

    server.error = undefined;
    await list.click("#listRetryButton");
    expect(list.titles()).toHaveLength(3);
  });

  it("says when there is no news", async () => {
    await start({ feed: createFeed([]) });
    const list = await openBrowser();

    expect(list.$("#listScroll").textContent).toContain("No posts yet.");
    expect(list.$("#listRetryButton")).toBeNull();
  });

  it("doesn't move under a reader who scrolled", async () => {
    const { server, news } = await start();
    const list = await openBrowser();
    list.$("#listScroll").scrollTop = 200;
    server.feed = createFeed([createPost("new", { title: "New" }), ...POSTS], {
      feedHash: "feed-2",
    });
    await news.refreshNews();
    await settle();
    expect(list.titles()[0]).toBe("First post");

    list.$("#listScroll").scrollTop = 0;
    server.feed = { ...server.feed, feedHash: "feed-3" };
    await news.refreshNews();
    await settle();
    expect(list.titles()[0]).toBe("New");
  });
});

describe("the tag filter", () => {
  it("shows posts with any of the chosen tags, at once", async () => {
    await start();
    const list = await openBrowser();
    expect(list.$("#filterButton").getAttribute("v")).toBe("ol");

    await list.click("#filterButton");
    await list.click("[data-tag-id=event]");
    expect(list.titles()).toEqual(["Second post"]);
    expect(list.$("#filterButton").getAttribute("v")).toBe("pr");
    expect(list.$("[data-tag-id=event]").getAttribute("aria-pressed")).toBe(
      "true",
    );

    await list.click("[data-tag-id=guide]");
    expect(list.titles()).toHaveLength(3);

    await list.click("#clearFilterButton");
    expect(list.titles()).toHaveLength(3);
    expect(list.$("#filterButton").getAttribute("v")).toBe("ol");
  });

  it("opens as a row on a narrow screen and as a menu on a wide one", async () => {
    await start();
    const list = await openBrowser();
    const setWidth = (width) => {
      list.$("#root").getBoundingClientRect = () => ({ width });
    };

    setWidth(390);
    await list.click("#filterButton");
    expect(list.$("#filterPopover [data-tag-id]")).toBeNull();
    expect(list.$$("[data-tag-id]")).toHaveLength(2);
    await list.click("#filterButton");
    expect(list.$$("[data-tag-id]")).toHaveLength(0);

    setWidth(754);
    await list.click("#filterButton");
    expect(list.$$("#filterPopover [data-tag-id]")).toHaveLength(2);
  });

  it("stays on while a post is open", async () => {
    await start();
    const list = await openBrowser();
    await list.click("#filterButton");
    await list.click("[data-tag-id=event]");
    await list.click("#newsItem0");
    expect(list.$("#filterButton")).toBeNull();
    await list.click("#backButton");

    expect(list.titles()).toEqual(["Second post"]);
  });
});

describe("a post", () => {
  const LINKS = [
    { type: "PARAGRAPH", text: "Some **bold** text" },
    {
      type: "LINK",
      text: "Next post",
      target: { type: "POST", postId: "two" },
    },
    {
      type: "LINK",
      text: "Community",
      target: { type: "URL", url: "https://routevn.com/en/contact/" },
    },
  ];

  it("opens in the app, and Back returns to where the list was", async () => {
    await start({ bodies: { one: text("Hello") } });
    const list = await openBrowser();
    list.$("#listScroll").scrollTop = 120;
    await list.click("#newsItem0");

    expect(list.$("article h1").textContent).toBe("First post");
    expect(list.$("article .paragraph").textContent).toContain("Hello");
    expect(list.$("article").getAttribute("lang")).toBe("en");
    expect(list.listIsHidden()).toBe(true);
    expect(appService.openUrl).not.toHaveBeenCalled();
    expect(list.element.shadowRoot.activeElement.id).toBe("article");

    await list.click("#backButton");
    expect(list.$("article")).toBeNull();
    expect(list.element.shadowRoot.activeElement.id).toBe("newsItem0");
    expect(list.listIsHidden()).toBe(false);
    expect(list.$("#listScroll").scrollTop).toBe(120);
  });

  it("opens in the browser when it has no body for the app", async () => {
    await start({
      feed: createFeed([createPost("one", { hasBody: false })]),
    });
    const list = await openBrowser();
    await list.click("#newsItem0");

    expect(appService.openUrl).toHaveBeenCalledWith(
      "https://routevn.com/en/blog/one",
    );
    expect(list.$("article")).toBeNull();
  });

  it("opens links to posts in the app, and others in the browser", async () => {
    await start({ bodies: { one: LINKS, two: text("Second body") } });
    const list = await openBrowser();
    await list.click("#newsItem0");

    expect(list.$("article a")).toBeNull();
    expect(list.$("article .bold").textContent).toBe("bold");
    // Links that follow each other are one group of rows.
    expect(list.$$(".links")).toHaveLength(1);
    expect(list.$$(".linkDestination").map((site) => site.textContent)).toEqual(
      ["RouteVN Blog", "routevn.com"],
    );

    await list.click(".link:nth-child(2)");
    expect(appService.openUrl).toHaveBeenCalledWith(
      "https://routevn.com/en/contact/",
    );
    expect(list.$("article h1").textContent).toBe("First post");

    list.$("#postScroll").scrollTop = 80;
    await list.click(".link:nth-child(1)");
    expect(list.$("article h1").textContent).toBe("Second post");
    expect(list.$("#postScroll").scrollTop).toBe(0);

    await list.click("#backButton");
    expect(list.$("article h1").textContent).toBe("First post");
    expect(list.$("#postScroll").scrollTop).toBe(80);
  });

  it("can be tried again, or read in the browser, when it can't load", async () => {
    const { server } = await start({ bodies: { one: text("Hello") } });
    const list = await openBrowser();
    server.error = new TypeError("Failed to fetch");
    await list.click("#newsItem0");
    expect(list.$("[role=alert]").textContent).toContain(
      "Could not load this post.",
    );
    // What the list knows still shows.
    expect(list.$("article h1").textContent).toBe("First post");

    await list.click("#openInBrowserButton");
    expect(appService.openUrl).toHaveBeenCalledWith(
      "https://routevn.com/en/blog/one",
    );

    server.error = undefined;
    await list.click("#postRetryButton");
    expect(list.$("article .paragraph").textContent).toContain("Hello");
    expect(list.$("[role=alert]")).toBeNull();
  });

  it("stays readable without a connection once it was opened", async () => {
    // An older post than the feed's, which the app does not save.
    const older = { type: "POST", postId: "older" };
    const { news } = await start({
      bodies: { one: [{ type: "LINK", text: "Older post", target: older }] },
    });
    let failureCode;
    appService.getNewsPost = async ({ postId }) => {
      if (postId !== "older") return news.getNewsPost({ postId });
      if (failureCode) {
        throw Object.assign(new Error("No post"), { code: failureCode });
      }
      return { post: createPost("older"), blocks: text("Older text") };
    };
    const list = await openBrowser();
    await list.click("#newsItem0");
    await list.click(".link");
    expect(list.$("article .paragraph").textContent).toContain("Older text");

    failureCode = "news_unavailable";
    await list.click("#backButton");
    await list.click(".link");
    expect(list.$("article .paragraph").textContent).toContain("Older text");
    expect(list.$("[role=alert]")).toBeNull();

    failureCode = "news_post_not_found";
    await list.click("#backButton");
    await list.click(".link");
    expect(list.$("article .paragraph")).toBeNull();
    expect(list.$("[role=alert]").textContent).toContain("no longer available");
  });

  it("says when it was taken down", async () => {
    const { server } = await start();
    const list = await openBrowser();
    server.feed = createFeed([]);
    await list.click("#newsItem0");

    expect(list.$("[role=alert]").textContent.trim()).toBe(
      "This post is no longer available.",
    );
    expect(list.$("#postRetryButton")).toBeNull();
    expect(list.$("article h1")).toBeNull();
  });

  it("plays videos in the app where they can be embedded", async () => {
    await start({
      bodies: {
        one: [{ type: "YOUTUBE", videoId: "abcdefghijk", title: "Trailer" }],
      },
    });
    const list = await openBrowser();
    await list.click("#newsItem0");
    await list.click(".youtube");
    expect(list.$("rvn-youtube-player")).not.toBeNull();
    list.$("rvn-youtube-player").dispatchEvent(new CustomEvent("close"));
    await settle();
    expect(list.$("rvn-youtube-player")).toBeNull();

    appService.canEmbedYouTube.mockReturnValue(false);
    await list.click(".youtube");
    expect(list.$("rvn-youtube-player")).toBeNull();
    expect(appService.openUrl).toHaveBeenCalledWith(
      expect.stringContaining("abcdefghijk"),
    );
  });
});

describe("the news dialog", () => {
  const openDialog = async (props) => {
    const dialog = await mount("rvn-news-dialog", props);
    const closed = vi.fn();
    dialog.element.addEventListener("close", closed);
    const browser = dialog.$("#newsBrowser").shadowRoot;
    return { ...dialog, browser, closed };
  };
  const dismiss = async (dialog) => {
    dialog.$("#dialog").dispatchEvent(new CustomEvent("close"));
    await settle();
  };

  it("leaves an open post first when dismissed, then closes", async () => {
    await start({ bodies: { two: text("Second body") } });
    const dialog = await openDialog({ postId: "two" });
    expect(dialog.browser.querySelector("h1").textContent).toBe("Second post");

    await dismiss(dialog);
    expect(dialog.browser.querySelector("h1")).toBeNull();
    expect(dialog.closed).not.toHaveBeenCalled();

    await dismiss(dialog);
    expect(dialog.closed).toHaveBeenCalledTimes(1);
  });

  it("closes from an open post with X", async () => {
    await start();
    const dialog = await openDialog({ postId: "one" });
    dialog.browser
      .querySelector("#closeButton")
      .dispatchEvent(new MouseEvent("click"));

    expect(dialog.closed).toHaveBeenCalledTimes(1);
  });
});

describe("the card on Projects", () => {
  const feed = createFeed([
    createPost("plain"),
    createCard("one", { title: "First card" }),
    createCard("two", { title: "Second card" }),
  ]);

  it("shows nothing until there is one, then opens its post", async () => {
    const { news } = await start({ feed });
    const card = await mount("rvn-news-card");
    expect(card.$("#postButton")).toBeNull();

    await news.refreshNews();
    await settle();
    expect(card.$(".title").textContent).toBe("First card");
    const opened = vi.fn();
    card.element.addEventListener("open-post", ({ detail }) => opened(detail));
    await card.click("#postButton");
    expect(opened).toHaveBeenCalledWith({ postId: "one" });
  });

  it("stays closed, and gives its place to the next card", async () => {
    const db = createDb();
    const { news } = await start({ db, feed });
    await news.refreshNews();
    const card = await mount("rvn-news-card");
    await card.click("#closeButton");
    expect(card.$(".title").textContent).toBe("Second card");
    await card.click("#closeButton");
    expect(card.$("#postButton")).toBeNull();

    const restarted = await start({ db, feed });
    await restarted.news.refreshNews();
    const next = await mount("rvn-news-card");
    expect(next.$("#postButton")).toBeNull();
  });
});

describe("the big announcement", () => {
  it("shows the picture, title and marked message", async () => {
    await start();
    const [post] = readNewsFeed(
      createFeed([createAnnouncement("important", { title: "Uploads pause" })]),
    ).posts;
    const { $ } = await mount("rvn-news-announcement", { post });

    expect($("#cover").getAttribute("src")).toBe(post.coverUrl);
    expect($("h2").textContent).toBe("Uploads pause");
    expect($("p").textContent.replace(/\s+/g, " ").trim()).toBe(
      "Uploads pause tomorrow.",
    );
    expect($(".bold").textContent).toBe("tomorrow");
  });
});
