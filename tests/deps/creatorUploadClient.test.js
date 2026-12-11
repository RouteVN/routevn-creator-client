import { describe, expect, it, vi } from "vitest";
import {
  createCreatorUploadClient,
  resolveCreatorRpcUrl,
} from "../../src/deps/clients/creatorUploadClient.js";

const RPC_URL = "http://127.0.0.1:3100/creator/rpc";
const SHA256 = "a".repeat(64);

const prepared = {
  publicationType: "VISUAL_NOVEL_STORE",
  publicationName: "Story One",
  versionName: "0.2.0",
  storageKey: "Xk4bP9sLq2Wm7TzA",
  upload: {
    url: "http://127.0.0.1:3100/local-storage/incoming",
    fields: {
      key: "incoming/Xk4bP9sLq2Wm7TzA",
      "Content-Type": "application/octet-stream",
      policy: "policy",
      "x-amz-algorithm": "AWS4-HMAC-SHA256",
      "x-amz-credential": "credential",
      "x-amz-date": "20261207T120000Z",
      "x-amz-signature": "signature",
    },
  },
  expiresAt: 1796644800000,
};

const jsonResponse = (body, init = {}) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });

const rpcError = (code, details) =>
  jsonResponse({
    jsonrpc: "2.0",
    id: 1,
    error: { code: -32000, message: code, data: { code, details } },
  });

const result = (value) =>
  jsonResponse({ jsonrpc: "2.0", id: 1, result: value });

const createClient = (responses, options = {}) => {
  const fetchImpl = vi.fn(async () => {
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return next;
  });
  const sleep = vi.fn(async () => {});
  const client = createCreatorUploadClient({
    url: RPC_URL,
    fetchImpl,
    sleep,
    ...options,
  });
  return { client, fetchImpl, sleep };
};

const sentBody = (fetchImpl, index = 0) =>
  JSON.parse(fetchImpl.mock.calls[index][1].body);

describe("resolveCreatorRpcUrl", () => {
  it("calls the API host the asset store uses, at /creator/rpc", () => {
    expect(resolveCreatorRpcUrl({ debug: true })).toBe(RPC_URL);
    expect(resolveCreatorRpcUrl({ debug: false })).toBe(
      "https://api1.routevn.com/creator/rpc",
    );
  });
});

describe("prepareBuildUpload", () => {
  it("sends the code and the publications it may be for, without credentials, and reads where the build goes", async () => {
    const { client, fetchImpl } = createClient([result(prepared)]);

    await expect(
      client.prepareBuildUpload({
        code: "K7QM4XRT",
        publicationTypes: ["ASSET_PACK"],
      }),
    ).resolves.toEqual(prepared);

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(RPC_URL);
    expect(init.credentials).toBe("omit");
    expect(init.headers["X-RouteVN-RPC"]).toBe("1");
    expect(sentBody(fetchImpl)).toMatchObject({
      method: "creator.prepareBuildUpload",
      params: { code: "K7QM4XRT", publicationTypes: ["ASSET_PACK"] },
    });
  });

  it("names the publication a code is for when RouteVN refuses it as another's", async () => {
    const { client } = createClient([
      rpcError("UPLOAD_CODE_WRONG_TYPE", {
        publicationType: "PROJECT_TEMPLATE",
      }),
    ]);
    await expect(
      client.prepareBuildUpload({
        code: "K7QM4XRT",
        publicationTypes: ["ASSET_PACK"],
      }),
    ).rejects.toMatchObject({
      name: "CreatorUploadError",
      reason: "wrongType",
      publicationType: "PROJECT_TEMPLATE",
    });
  });

  it.each([
    [
      rpcError("UPLOAD_CODE_UNAVAILABLE", { reason: "NOT_FOUND" }),
      "codeNotFound",
    ],
    [rpcError("UPLOAD_CODE_UNAVAILABLE", { reason: "EXPIRED" }), "codeExpired"],
    [
      rpcError("UPLOAD_POLICY_VIOLATION", { field: "quota", policyVersion: 1 }),
      "uploadQuota",
    ],
    [
      jsonResponse({ error: { code: "rate_limited" } }, { status: 429 }),
      "rateLimited",
    ],
    [new TypeError("Failed to fetch"), "unavailable"],
    [jsonResponse({ error: { code: "x" } }, { status: 500 }), "unavailable"],
    [
      result({ ...prepared, upload: { url: "ftp://files.example/" } }),
      "unavailable",
    ],
  ])("names why a code can't upload: %#", async (response, reason) => {
    const { client } = createClient([response]);
    await expect(
      client.prepareBuildUpload({ code: "K7QM4XRT" }),
    ).rejects.toMatchObject({ name: "CreatorUploadError", reason });
  });
});

describe("waitForBuildCheck", () => {
  const upload = {
    code: "K7QM4XRT",
    storageKey: prepared.storageKey,
    sizeBytes: 48211337,
    sha256: SHA256,
  };

  it("reports the file, then asks again every 3 seconds while it is checked", async () => {
    const { client, fetchImpl, sleep } = createClient([
      result({ status: "CHECKING" }),
      result({ status: "CHECKING" }),
      result({ status: "DONE" }),
    ]);

    await expect(client.waitForBuildCheck(upload)).resolves.toEqual({
      status: "DONE",
    });

    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(sentBody(fetchImpl, 2)).toMatchObject({
      method: "creator.completeBuildUpload",
      params: upload,
    });
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([3000, 3000]);
  });

  it("returns a rejection with its code", async () => {
    const { client } = createClient([
      result({ status: "CHECKING" }),
      result({ status: "REJECTED", rejectionCode: "CONTENT_INVALID" }),
    ]);

    await expect(client.waitForBuildCheck(upload)).resolves.toEqual({
      status: "REJECTED",
      rejectionCode: "CONTENT_INVALID",
    });
  });

  it("keeps asking through a dropped call, since the check goes on without it", async () => {
    const { client, fetchImpl } = createClient([
      result({ status: "CHECKING" }),
      new TypeError("Failed to fetch"),
      result({ status: "DONE" }),
    ]);

    await expect(client.waitForBuildCheck(upload)).resolves.toEqual({
      status: "DONE",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("gives up after about a minute of calls in a row that fail to reach RouteVN", async () => {
    const dropped = Array.from(
      { length: 20 },
      () => new TypeError("Failed to fetch"),
    );
    const { client, fetchImpl } = createClient(dropped);

    await expect(client.waitForBuildCheck(upload)).rejects.toMatchObject({
      reason: "unavailable",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(20);
  });

  it.each([
    [rpcError("UPLOAD_EXPIRED", { expiresAt: 1796644800000 }), "uploadExpired"],
    [rpcError("UPLOAD_NOT_FOUND", {}), "uploadNotFound"],
    [
      rpcError("UPLOAD_CODE_UNAVAILABLE", { reason: "NOT_FOUND" }),
      "codeNotFound",
    ],
  ])("stops when the upload can't complete: %#", async (response, reason) => {
    const { client } = createClient([response]);
    await expect(client.waitForBuildCheck(upload)).rejects.toMatchObject({
      reason,
    });
  });

  it("stops asking once it is cancelled, with no result", async () => {
    let cancelled = false;
    const { client, fetchImpl } = createClient(
      [result({ status: "CHECKING" }), result({ status: "DONE" })],
      {
        sleep: async () => {
          cancelled = true;
        },
      },
    );

    await expect(
      client.waitForBuildCheck({ ...upload, isCancelled: () => cancelled }),
    ).resolves.toBeUndefined();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
