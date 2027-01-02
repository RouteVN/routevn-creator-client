import { readNewsFeed, readNewsPostDetail } from "../../internal/news.js";
import { resolveAssetStoreRpcUrl } from "./assetStoreClient.js";

const NEWS_RPC_PATH = "/news/rpc";
const MAX_RESPONSE_BYTES = 1024 * 1024;
const REQUEST_TIMEOUT_MS = 15_000;

export class NewsError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = "NewsError";
    this.code = code;
  }
}

const unavailable = (cause) =>
  new NewsError("news_unavailable", "The news could not be loaded.", { cause });

const postNotFound = () =>
  new NewsError("news_post_not_found", "The post is no longer available.");

// The same API as the asset store, so development builds call a local one.
export const resolveNewsRpcUrl = (options) =>
  new URL(NEWS_RPC_PATH, resolveAssetStoreRpcUrl(options)).href;

/**
 * Reads the RouteVN Blog. It needs no sign-in, and says only which app asks: its
 * platform, version and language. `getClient` answers `{ platform, version }`.
 */
export const createNewsClient = ({
  url = resolveNewsRpcUrl({
    debug: import.meta.env?.DEV === true,
    page: globalThis.location,
    override: import.meta.env?.VITE_ROUTEVN_ASSET_STORE_RPC_URL,
  }),
  fetchImpl = (...args) => globalThis.fetch(...args),
  getClient,
}) => {
  const call = async (method, params) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let body;
    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-RouteVN-RPC": "1",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method,
          params: { ...params, client: getClient() },
        }),
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        signal: controller.signal,
      });
      const text = await response.text();
      if (text.length > MAX_RESPONSE_BYTES) {
        throw new Error("The news response is too large.");
      }
      body = JSON.parse(text);
    } catch (error) {
      throw unavailable(error);
    } finally {
      clearTimeout(timeout);
    }
    if (body?.error?.data?.code === "RESOURCE_NOT_FOUND") {
      throw postNotFound();
    }
    if (!body?.result) {
      throw unavailable(body?.error);
    }
    return body.result;
  };

  return {
    /**
     * The latest posts: `{ feedHash, tags, posts }`, or undefined when
     * `knownFeedHash` still names that feed.
     */
    async getFeed({ language, knownFeedHash }) {
      const result = await call("news.getFeed", {
        language,
        knownFeedHash: knownFeedHash ?? null,
      });
      if (result.status === "UNCHANGED" && knownFeedHash) {
        return undefined;
      }
      const feed = readNewsFeed(result);
      if (!feed) {
        throw unavailable();
      }
      return feed;
    },

    /** One post with its body: `{ post, blocks }`. */
    async getPost({ postId, language }) {
      const detail = readNewsPostDetail(
        await call("news.getPostById", { postId, language }),
      );
      if (!detail) {
        throw unavailable();
      }
      return detail;
    },
  };
};
