import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createNewsClient,
  resolveNewsRpcUrl,
} from "../../src/deps/clients/newsClient.js";
import { createFeed, createPost } from "./newsHarness.js";

const URL = "https://api.example/news/rpc";
const CLIENT = { platform: "windows", version: "1.2.0" };

const createClient = (answer) => {
  const fetchImpl = vi.fn(async (...args) => answer(...args));
  return {
    fetchImpl,
    client: createNewsClient({ url: URL, fetchImpl, getClient: () => CLIENT }),
    request: () => JSON.parse(fetchImpl.mock.calls[0][1].body),
  };
};

const respond = (body) => () => Response.json(body);
const result = (value) => respond({ jsonrpc: "2.0", id: 1, result: value });

afterEach(() => vi.useRealTimers());

describe("the news client", () => {
  it("asks for the feed with the app, the language and the known feed", async () => {
    const { client, fetchImpl, request } = createClient(
      result({ status: "CHANGED", ...createFeed([createPost("one")]) }),
    );

    const feed = await client.getFeed({
      language: "ja",
      knownFeedHash: "feed-0",
    });

    expect(feed.posts.map(({ id }) => id)).toEqual(["one"]);
    expect(fetchImpl.mock.calls[0][0]).toBe(URL);
    expect(fetchImpl.mock.calls[0][1]).toMatchObject({
      method: "POST",
      headers: { "Content-Type": "application/json", "X-RouteVN-RPC": "1" },
      credentials: "omit",
      redirect: "error",
    });
    expect(request()).toEqual({
      jsonrpc: "2.0",
      id: 1,
      method: "news.getFeed",
      params: { language: "ja", knownFeedHash: "feed-0", client: CLIENT },
    });
  });

  it("sends null without a known feed", async () => {
    const { client, request } = createClient(
      result({ status: "CHANGED", ...createFeed([]) }),
    );

    await client.getFeed({ language: "en" });

    expect(request().params.knownFeedHash).toBeNull();
  });

  it("answers undefined when the known feed is still the newest", async () => {
    const { client } = createClient(result({ status: "UNCHANGED" }));

    await expect(
      client.getFeed({ language: "en", knownFeedHash: "feed-1" }),
    ).resolves.toBeUndefined();
    // With nothing known there is nothing to keep.
    await expect(client.getFeed({ language: "en" })).rejects.toMatchObject({
      code: "news_unavailable",
    });
  });

  it("reads one post with its body", async () => {
    const { client, request } = createClient(
      result({
        post: createPost("one"),
        blocks: [{ type: "PARAGRAPH", text: "Hello" }],
      }),
    );

    const detail = await client.getPost({ postId: "one", language: "en" });

    expect(detail.post.id).toBe("one");
    expect(detail.blocks).toEqual([{ type: "PARAGRAPH", text: "Hello" }]);
    expect(request()).toMatchObject({
      method: "news.getPostById",
      params: { postId: "one", language: "en", client: CLIENT },
    });
  });

  it("tells a post that was taken down from news that can't load", async () => {
    const gone = createClient(
      respond({
        jsonrpc: "2.0",
        id: 1,
        error: { code: -32000, data: { code: "RESOURCE_NOT_FOUND" } },
      }),
    ).client;
    await expect(
      gone.getPost({ postId: "one", language: "en" }),
    ).rejects.toMatchObject({ code: "news_post_not_found" });

    for (const answer of [
      () => {
        throw new TypeError("Failed to fetch");
      },
      () => new Response("<html>", { status: 502 }),
      respond({ jsonrpc: "2.0", id: 1, error: { code: -32603 } }),
      result({ post: {} }),
      () => new Response(`"${"x".repeat(1024 * 1024)}"`),
    ]) {
      await expect(
        createClient(answer).client.getPost({ postId: "one", language: "en" }),
      ).rejects.toMatchObject({ code: "news_unavailable" });
    }
  });

  it("gives up on an answer that doesn't come", async () => {
    vi.useFakeTimers();
    const { client } = createClient(
      (_url, { signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason));
        }),
    );

    const feed = expect(
      client.getFeed({ language: "en" }),
    ).rejects.toMatchObject({ code: "news_unavailable" });
    await vi.advanceTimersByTimeAsync(15_000);
    await feed;
  });

  it("uses the store's API: a local one in development", () => {
    const productionUrl = resolveNewsRpcUrl({ debug: false });
    expect(productionUrl).toMatch(/^https:\/\/.*\/news\/rpc$/);
    expect(
      resolveNewsRpcUrl({
        debug: true,
        override: "http://127.0.0.1:9000/asset-store/rpc",
      }),
    ).toBe("http://127.0.0.1:9000/news/rpc");
  });
});
