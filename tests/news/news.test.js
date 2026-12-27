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
          webUrl: "https://news.example/one",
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

  // The desktop app opens only addresses its opener permission matches. A post
  // can link to any site, such as a creator's shop.
  it("lets the desktop app open every link a post can have", () => {
    const { allow } = defaultCapability.permissions.find(
      ({ identifier }) => identifier === "opener:allow-open-url",
    );
    const prefixes = allow
      .filter(({ url }) => url.indexOf("*") === url.length - 1)
      .map(({ url }) => url.slice(0, -1));
    const canOpen = (url) => prefixes.some((prefix) => url.startsWith(prefix));
    const addresses = [
      "https://shop.example",
      "https://creator.shop.example/items/1?from=news#details",
      "http://shop.example/items/1",
      "file:///home/someone/notes.txt",
      "javascript:alert(1)",
    ];
    const links = detail(
      addresses.map((url) => ({
        type: "LINK",
        text: "Shop",
        target: { type: "URL", url },
      })),
    ).blocks.map(({ target }) => target.url);

    expect(links).toEqual(addresses.slice(0, 2));
    expect(addresses.filter(canOpen)).toEqual(links);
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
