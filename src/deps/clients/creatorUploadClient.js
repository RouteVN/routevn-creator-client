import { resolveAssetStoreRpcUrl } from "./assetStoreClient.js";

// Uploads a build to RouteVN Publisher with an upload code. The calls go to
// the same API as the asset store's, without signing in: the code is the
// only credential, so no cookies or tokens are sent.

const REQUEST_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 64 * 1024;
// While the server checks an uploaded file, it is asked again this often.
export const BUILD_CHECK_INTERVAL_MS = 3000;
// Calls in a row that may fail to reach RouteVN during a check, about a
// minute of them, before the wait gives up.
const MAX_FAILED_CHECK_CALLS = 20;

// The publications RouteVN names. Creator uploads to all but a Direct Link,
// whose code it names only to say it can't upload there.
const PUBLICATION_TYPES = [
  "VISUAL_NOVEL_STORE",
  "VISUAL_NOVEL_DIRECT",
  "ASSET_PACK",
  "PROJECT_TEMPLATE",
];

// Why a call failed, as `reason`:
// - `codeNotFound`: no draft has the code, or it was replaced or used.
// - `codeExpired`: the code's 30 minutes passed.
// - `wrongType`: the code is for a publication this source can't build;
//   `publicationType` names it.
// - `uploadQuota`: the publisher has too many uploads waiting.
// - `uploadNotFound`: a newer upload with the code replaced this one.
// - `uploadExpired`: the upload wasn't completed within its hour.
// - `rateLimited`: too many calls from this network in a minute.
// - `unavailable`: RouteVN couldn't be reached or answered unexpectedly.
export class CreatorUploadError extends Error {
  constructor(reason, message, options) {
    super(message, options);
    this.name = "CreatorUploadError";
    this.reason = reason;
  }
}

const unavailable = (cause) =>
  new CreatorUploadError("unavailable", "RouteVN could not be reached.", {
    cause,
  });

const reasonFor = ({ code, details }) => {
  if (code === "UPLOAD_CODE_UNAVAILABLE") {
    return details?.reason === "EXPIRED" ? "codeExpired" : "codeNotFound";
  }
  if (code === "UPLOAD_CODE_WRONG_TYPE") {
    return PUBLICATION_TYPES.includes(details?.publicationType)
      ? "wrongType"
      : "unavailable";
  }
  if (code === "UPLOAD_POLICY_VIOLATION") return "uploadQuota";
  if (code === "UPLOAD_NOT_FOUND") return "uploadNotFound";
  if (code === "UPLOAD_EXPIRED") return "uploadExpired";
  return "unavailable";
};

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

// The form's URL is HTTPS, or loopback HTTP from a local API.
const isUploadUrl = (value) => {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" ||
      (url.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(url.hostname))
    );
  } catch {
    return false;
  }
};

const isPreparedUpload = (value) =>
  PUBLICATION_TYPES.includes(value.publicationType) &&
  typeof value.publicationName === "string" &&
  typeof value.versionName === "string" &&
  typeof value.storageKey === "string" &&
  Number.isSafeInteger(value.expiresAt) &&
  isObject(value.upload) &&
  isUploadUrl(value.upload.url) &&
  isObject(value.upload.fields) &&
  Object.values(value.upload.fields).every(
    (field) => typeof field === "string",
  );

export const resolveCreatorRpcUrl = (options) =>
  new URL("/creator/rpc", resolveAssetStoreRpcUrl(options)).href;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const createCreatorUploadClient = ({
  url = resolveCreatorRpcUrl({
    debug: import.meta.env?.DEV === true,
    page: globalThis.location,
    override: import.meta.env?.VITE_ROUTEVN_ASSET_STORE_RPC_URL,
  }),
  fetchImpl = globalThis.fetch,
  sleep = wait,
} = {}) => {
  const call = async (method, params) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let response;
    let text;
    try {
      response = await fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-RouteVN-RPC": "1",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        signal: controller.signal,
      });
      text = await response.text();
    } catch (error) {
      throw unavailable(error);
    } finally {
      clearTimeout(timeout);
    }
    if (response.status === 429) {
      throw new CreatorUploadError("rateLimited", "Too many upload calls.");
    }
    if (!response.ok || text.length > MAX_RESPONSE_BYTES) {
      throw unavailable(new Error(`${method} failed with ${response.status}.`));
    }
    let body;
    try {
      body = JSON.parse(text);
    } catch (error) {
      throw unavailable(error);
    }
    if (isObject(body?.error?.data)) {
      const reason = reasonFor(body.error.data);
      const error = new CreatorUploadError(
        reason,
        `${method} failed: ${reason}.`,
      );
      if (reason === "wrongType") {
        error.publicationType = body.error.data.details.publicationType;
      }
      throw error;
    }
    if (!isObject(body?.result)) {
      throw unavailable(new Error(`${method} returned no result.`));
    }
    return body.result;
  };

  const completeBuildUpload = async ({
    code,
    storageKey,
    sizeBytes,
    sha256,
  }) => {
    const result = await call("creator.completeBuildUpload", {
      code,
      storageKey,
      sizeBytes,
      sha256,
    });
    if (!["CHECKING", "DONE", "REJECTED"].includes(result.status)) {
      throw unavailable(new Error("Unknown build check status."));
    }
    return result;
  };

  return {
    // Where the code's build goes, and a signed form to POST it with.
    // RouteVN refuses a code for a publication not in `publicationTypes`
    // before it reserves an upload for it.
    async prepareBuildUpload({ code, publicationTypes }) {
      const result = await call("creator.prepareBuildUpload", {
        code,
        publicationTypes,
      });
      if (!isPreparedUpload(result)) {
        throw unavailable(new Error("Invalid prepared upload."));
      }
      return result;
    },

    // Reports the uploaded file, then asks again every 3 seconds while the
    // server checks it, until it is the version's build (`{ status: "DONE" }`)
    // or refused (`{ status: "REJECTED", rejectionCode }`). A call that fails
    // to reach RouteVN is asked again, since the check goes on without it,
    // until about a minute of calls in a row have failed.
    // Resolves to undefined once `isCancelled()` is true, as when the dialog
    // waiting for it closes.
    async waitForBuildCheck({
      code,
      storageKey,
      sizeBytes,
      sha256,
      isCancelled = () => false,
    }) {
      let failedCalls = 0;
      while (!isCancelled()) {
        let result;
        try {
          result = await completeBuildUpload({
            code,
            storageKey,
            sizeBytes,
            sha256,
          });
        } catch (error) {
          failedCalls += 1;
          if (
            !["unavailable", "rateLimited"].includes(error.reason) ||
            failedCalls >= MAX_FAILED_CHECK_CALLS
          ) {
            throw error;
          }
        }
        if (result) failedCalls = 0;
        if (isCancelled()) return undefined;
        if (result && result.status !== "CHECKING") {
          return result.status === "REJECTED"
            ? { status: "REJECTED", rejectionCode: result.rejectionCode }
            : { status: "DONE" };
        }
        await sleep(BUILD_CHECK_INTERVAL_MS);
      }
      return undefined;
    },
  };
};
