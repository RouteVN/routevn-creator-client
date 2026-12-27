import { describe, expect, it } from "vitest";
import defaultCapability from "../../src-tauri/capabilities/default.json";
import {
  findPromotedPost,
  getNewsLinkSite,
  getNewsPlatform,
  parseNewsText,
  readNewsFeed,
  readNewsPostDetail,
} from "../../src/internal/news.js";
import {
  createCard,
  createFeed,
  createPost,
  DAY_MS,
  NOW,
} from "./newsHarness.js";

const detail = (blocks) =>
  readNewsPostDetail({ post: createPost("one"), blocks });

describe("reading the feed", () => {
  it("keeps every field the app uses", () => {
    const feed = readNewsFeed(createFeed([createCard("one")]));

    expect(feed).toEqual({
      feedHash: "feed-1",
      tags: [
        { id: "guide", name: "Guide" },
        { id: "event", name: "Event" },
      ],
      posts: [
        {
          id: "one",
          hash: "one-hash",
          language: "en",
          publishedAt: NOW - DAY_MS,
          tagId: "guide",
          title: "Post one",
          coverUrl: "https://pictures.example/one.webp",
          coverAlt: "",
          webUrl: "https://routevn.com/en/blog/one",
          hasBody: true,
          promotion: { type: "CARD", endsAt: NOW + 10 * DAY_MS },
        },
      ],
    });
  });

  it("answers undefined for anything that is not a feed", () => {
    for (const value of [undefined, null, [], "feed", {}, { posts: [] }]) {
      expect(readNewsFeed(value)).toBeUndefined();
    }
  });

  it("leaves out only the posts and tags it can't read", () => {
    const feed = readNewsFeed(
      createFeed(
        [
          createPost("one"),
          createPost("two", { title: "" }),
          createPost("three", { publishedAt: "yesterday" }),
          createPost("a.b"),
          null,
          createPost("four"),
        ],
        { tags: [{ id: "guide", name: "Guide" }, { id: "broken" }, null] },
      ),
    );

    expect(feed.posts.map(({ id }) => id)).toEqual(["one", "four"]);
    expect(feed.tags).toEqual([{ id: "guide", name: "Guide" }]);
  });

  it("drops addresses that are not HTTPS", () => {
    const [post] = readNewsFeed(
      createFeed([
        createPost("one", {
          coverUrl: "http://pictures.example/one.webp",
          webUrl: "javascript:alert(1)",
        }),
      ]),
    ).posts;

    expect(post.coverUrl).toBeUndefined();
    expect(post.webUrl).toBeUndefined();
  });

  // The desktop app opens only addresses its opener permission lists, so a link
  // it would refuse must not show.
  it("keeps only links to RouteVN's site, which the desktop app can open", () => {
    const { allow } = defaultCapability.permissions.find(
      ({ identifier }) => identifier === "opener:allow-open-url",
    );
    expect(allow).toContainEqual({ url: "https://routevn.com/*" });

    const page = "https://routevn.com/en/creator/download/?from=news#windows";
    const readLinks = (url) => {
      const [post] = readNewsFeed(
        createFeed([
          createPost("one", {
            webUrl: url,
            promotion: {
              type: "DIALOG",
              endsAt: NOW + DAY_MS,
              message: "Hello",
              actions: {
                layout: "split",
                buttons: [
                  { id: "a", label: "A", action: { type: "OPEN_URL", url } },
                ],
              },
            },
          }),
        ]),
      ).posts;
      const { blocks } = detail([
        { type: "LINK", text: "A", target: { type: "URL", url } },
      ]);
      return [
        post.webUrl,
        post.promotion.actions.buttons[0]?.action.url,
        blocks[0]?.target.url,
      ];
    };

    expect(readLinks(page)).toEqual([page, page, page]);
    for (const url of [
      "https://shop.example/items/1",
      "https://routevn.com.shop.example/",
      "https://shop.routevn.com/",
      "https://routevn.com@shop.example/",
      "http://routevn.com/en/",
      "javascript:alert(1)",
      null,
    ]) {
      expect(readLinks(url)).toEqual([undefined, undefined, undefined]);
    }
  });

  it("leaves out a post that could open nothing", () => {
    const read = (fields) =>
      readNewsFeed(createFeed([createPost("one", fields)])).posts.length;

    expect(read({ hasBody: false })).toBe(1);
    expect(read({ webUrl: "https://shop.example/" })).toBe(1);
    expect(read({ hasBody: false, webUrl: "https://shop.example/" })).toBe(0);
  });

  it("shows a post without a promotion from a newer version of the app", () => {
    const [post] = readNewsFeed(
      createFeed([
        createPost("one", {
          promotion: { type: "HOLOGRAM", endsAt: NOW + DAY_MS },
        }),
      ]),
    ).posts;

    expect(post.title).toBe("Post one");
    expect(post.promotion).toBeUndefined();
  });

  it("keeps the buttons it knows how to run, with defaults for new looks", () => {
    const [post] = readNewsFeed(
      createFeed([
        createPost("one", {
          promotion: {
            type: "DIALOG",
            endsAt: NOW + DAY_MS,
            message: "Hello",
            actions: {
              layout: "circle",
              buttons: [
                {
                  id: "read",
                  label: "Read",
                  variant: "sparkling",
                  align: "left",
                  pre: "bell",
                  action: { type: "OPEN_POST", postId: "one" },
                },
                {
                  id: "dance",
                  label: "Dance",
                  variant: "pr",
                  action: { type: "DANCE" },
                },
                {
                  id: "site",
                  label: "Site",
                  variant: "pr",
                  action: { type: "OPEN_URL", url: "http://news.example" },
                },
              ],
            },
          },
        }),
      ]),
    ).posts;

    expect(post.promotion.actions).toEqual({
      layout: "split",
      buttons: [
        {
          id: "read",
          label: "Read",
          variant: "se",
          align: "left",
          pre: "bell",
          action: { type: "OPEN_POST", postId: "one" },
        },
      ],
    });
  });
});

describe("reading a post", () => {
  it("keeps the blocks it can draw, in order", () => {
    const blocks = [
      { type: "HEADING", level: 2, text: "Title" },
      { type: "PARAGRAPH", text: "Text" },
      { type: "HOLOGRAM", text: "Later" },
      { type: "LIST", style: "NUMBER", items: ["One", "Two"] },
      {
        type: "IMAGES",
        images: [
          {
            url: "https://pictures.example/a.webp",
            width: 640,
            height: 360,
            alt: "A",
          },
          {
            url: "http://pictures.example/b.webp",
            width: 640,
            height: 360,
            alt: "B",
          },
        ],
      },
      { type: "YOUTUBE", videoId: "abcdefghijk", title: "Video" },
      { type: "YOUTUBE", videoId: "../evil", title: "Video" },
      {
        type: "LINK",
        text: "Next",
        target: { type: "POST", postId: "two" },
      },
      {
        type: "LINK",
        text: "Unsafe",
        target: { type: "URL", url: "file:///etc" },
      },
    ];

    expect(detail(blocks).blocks).toEqual([
      blocks[0],
      blocks[1],
      blocks[3],
      { type: "IMAGES", images: [blocks[4].images[0]] },
      blocks[5],
      blocks[7],
    ]);
  });

  it("answers undefined without a post or its blocks", () => {
    expect(readNewsPostDetail(undefined)).toBeUndefined();
    expect(readNewsPostDetail({ post: createPost("one") })).toBeUndefined();
    expect(readNewsPostDetail({ post: {}, blocks: [] })).toBeUndefined();
  });
});

describe("marked text", () => {
  const plain = { bold: false, italic: false, code: false };

  it("splits bold, italic and code", () => {
    expect(parseNewsText("a **b** *c* `d`")).toEqual([
      { text: "a ", ...plain },
      { text: "b", ...plain, bold: true },
      { text: " ", ...plain },
      { text: "c", ...plain, italic: true },
      { text: " ", ...plain },
      { text: "d", ...plain, code: true },
    ]);
  });

  it("reads three stars as bold and italic", () => {
    const both = { ...plain, bold: true, italic: true };
    expect(parseNewsText("***a***")).toEqual([{ text: "a", ...both }]);
    expect(parseNewsText("**a *b***")).toEqual([
      { text: "a ", ...plain, bold: true },
      { text: "b", ...both },
    ]);
  });

  it("nests italic in bold, and leaves marks in code alone", () => {
    expect(parseNewsText("**a *b* c**")).toEqual([
      { text: "a ", ...plain, bold: true },
      { text: "b", ...plain, bold: true, italic: true },
      { text: " c", ...plain, bold: true },
    ]);
    expect(parseNewsText("`**a**`")).toEqual([
      { text: "**a**", ...plain, code: true },
    ]);
  });

  it.each(["*SCAPE", "2 * 3 * 4", "**open", "a ` b", "****", "line\nbreak"])(
    "keeps %j as written",
    (text) => {
      expect(
        parseNewsText(text)
          .map((run) => run.text)
          .join(""),
      ).toBe(text);
      expect(
        parseNewsText(text).every(
          (run) => !run.bold && !run.italic && !run.code,
        ),
      ).toBe(true);
    },
  );
});

describe("the app and its links", () => {
  it("names the desktop app by its system, and the others as they are", () => {
    const platform = (userAgent) =>
      getNewsPlatform({ platform: "tauri", navigator: { userAgent } });

    expect(platform("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe(
      "windows",
    );
    expect(platform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe(
      "macos",
    );
    expect(platform("Mozilla/5.0 (X11; Linux x86_64)")).toBe("linux");
    for (const name of ["ios", "android", "web"]) {
      expect(getNewsPlatform({ platform: name })).toBe(name);
    }
  });

  it("names a link's site without www", () => {
    expect(getNewsLinkSite("https://www.community.example/a?b")).toBe(
      "community.example",
    );
  });
});

describe("finding what is promoted", () => {
  const posts = readNewsFeed(
    createFeed([
      createPost("plain"),
      createCard("ended", { promotion: { type: "CARD", endsAt: NOW } }),
      createCard("closed"),
      createCard("next"),
      createCard("later"),
    ]),
  ).posts;

  it("takes the newest that still runs and is not closed", () => {
    expect(
      findPromotedPost(posts, {
        type: "CARD",
        now: NOW,
        isClosed: (id) => id === "closed",
      }).id,
    ).toBe("next");
    expect(
      findPromotedPost(posts, {
        type: "DIALOG",
        now: NOW,
        isClosed: () => false,
      }),
    ).toBeUndefined();
  });
});
