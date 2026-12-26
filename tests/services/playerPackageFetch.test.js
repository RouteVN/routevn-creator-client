import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  RETRY_DELAYS_MS,
  STALL_TIMEOUTS_MS,
  createPlayerPackageFetch,
  isPackageConnectionError,
} from "../../scripts/playerPackageFetch.js";

const URL = "./package.bin";
const RANGE_INIT = { headers: { range: "bytes=0-3" } };
const BYTES = new Uint8Array([1, 2, 3, 4]);

const rangeResponse = (body = BYTES) =>
  new Response(body, {
    status: 206,
    headers: { "content-range": "bytes 0-3/100" },
  });

// A response whose bytes arrive when the test sends them.
const createSlowResponse = () => {
  let controller;
  const body = new ReadableStream({
    start: (streamController) => {
      controller = streamController;
    },
  });
  return {
    response: rangeResponse(body),
    send: (bytes) => controller.enqueue(new Uint8Array(bytes)),
    end: () => controller.close(),
    fail: () => controller.error(new TypeError("network error")),
  };
};

// A server that starts to answer after `delayMs`, or never.
const answerAfter =
  (delayMs) =>
  (_url, { signal }) =>
    new Promise((resolve, reject) => {
      const timer =
        delayMs && setTimeout(() => resolve(rangeResponse()), delayMs);
      signal.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(signal.reason);
      });
    });
const hang = answerAfter(undefined);

const readBytes = async (response) =>
  new Uint8Array(await response.arrayBuffer());

describe("player package fetch", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("passes a working download through once", async () => {
    const fetchFn = vi.fn(async () => rangeResponse());
    const response = await createPlayerPackageFetch({ fetchFn })(
      URL,
      RANGE_INIT,
    );

    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe("bytes 0-3/100");
    expect(await readBytes(response)).toEqual(BYTES);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn.mock.calls[0][1].cache).toBeUndefined();
  });

  it.each([
    [
      "the connection drops",
      async () => {
        throw new TypeError("Failed to fetch");
      },
    ],
    ["the server fails", async () => new Response("", { status: 503 })],
    ["the server is busy", async () => new Response("", { status: 429 })],
    ["the body ends early", async () => rangeResponse(BYTES.slice(0, 2))],
    [
      "the connection drops inside the body",
      async () => {
        const slow = createSlowResponse();
        slow.send([1, 2]);
        setTimeout(slow.fail, 10);
        return slow.response;
      },
    ],
  ])("tries again when %s", async (_case, fail) => {
    const fetchFn = vi
      .fn(async () => rangeResponse())
      .mockImplementationOnce(fail)
      .mockImplementationOnce(fail);
    const onRetry = vi.fn();
    const request = createPlayerPackageFetch({ fetchFn, onRetry })(
      URL,
      RANGE_INIT,
    );

    await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0] - 1);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[1] + 100);

    expect(await readBytes(await request)).toEqual(BYTES);
    expect(fetchFn).toHaveBeenCalledTimes(3);
    // The range is kept, and a cached bad response is not used again.
    expect(fetchFn.mock.calls[2][1]).toMatchObject({
      headers: RANGE_INIT.headers,
      cache: "no-store",
    });
    expect(onRetry.mock.calls.map(([retry]) => retry.delayMs)).toEqual(
      RETRY_DELAYS_MS.slice(0, 2),
    );
  });

  it("waits longer before each try and then gives up", async () => {
    const startedAt = Date.now();
    const triedAt = [];
    const fetchFn = vi.fn(async () => {
      triedAt.push(Date.now() - startedAt);
      throw new TypeError("Failed to fetch");
    });
    const request = createPlayerPackageFetch({ fetchFn })(URL, RANGE_INIT);
    const failure = request.catch((error) => error);
    await vi.runAllTimersAsync();

    expect(triedAt).toEqual([0, 1000, 3000, 6000, 10000, 15000]);
    const error = await failure;
    expect(isPackageConnectionError(error)).toBe(true);
    // Callers wrap the error to say what they were loading.
    expect(
      isPackageConnectionError(new Error("Wrapped", { cause: error })),
    ).toBe(true);
    expect(error.cause.message).toBe("Failed to fetch");
  });

  it.each([400, 403, 404, 416])(
    "does not repeat a request answered with %s",
    async (status) => {
      const fetchFn = vi.fn(async () => new Response("", { status }));
      const response = await createPlayerPackageFetch({ fetchFn })(
        URL,
        RANGE_INIT,
      );

      expect(response.status).toBe(status);
      expect(fetchFn).toHaveBeenCalledTimes(1);
    },
  );

  it("stops waiting for a server that never answers", async () => {
    const fetchFn = vi
      .fn(async () => rangeResponse())
      .mockImplementationOnce(hang);
    const request = createPlayerPackageFetch({ fetchFn })(URL, RANGE_INIT);

    await vi.advanceTimersByTimeAsync(STALL_TIMEOUTS_MS[0] - 1);
    expect(fetchFn.mock.calls[0][1].signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchFn.mock.calls[0][1].signal.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]);
    expect(await readBytes(await request)).toEqual(BYTES);
  });

  it("waits longer the next time for a server that is slow to answer", async () => {
    const fetchFn = vi.fn(answerAfter(25_000));
    const request = createPlayerPackageFetch({ fetchFn })(URL, RANGE_INIT);
    const result = request.then(readBytes, (error) => error);
    await vi.runAllTimersAsync();

    expect(await result).toEqual(BYTES);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["never answers", 0, 3],
    ["fails at first and then never answers", 3, 6],
  ])(
    "gives up within two minutes when the server %s",
    async (_case, quickFailures, tries) => {
      const fetchFn = vi.fn(hang);
      for (let count = 0; count < quickFailures; count++) {
        fetchFn.mockRejectedValueOnce(new TypeError("Failed to fetch"));
      }
      const startedAt = Date.now();
      const failure = createPlayerPackageFetch({ fetchFn })(
        URL,
        RANGE_INIT,
      ).catch((error) => error);
      await vi.runAllTimersAsync();

      expect(isPackageConnectionError(await failure)).toBe(true);
      expect(Date.now() - startedAt).toBeLessThanOrEqual(120_000);
      expect(fetchFn).toHaveBeenCalledTimes(tries);
    },
  );

  it("does not interrupt a slow download that still receives data", async () => {
    let slow;
    const fetchFn = vi.fn(async () => {
      slow = createSlowResponse();
      return slow.response;
    });
    const request = createPlayerPackageFetch({ fetchFn })(URL, RANGE_INIT);
    for (const byte of BYTES) {
      await vi.advanceTimersByTimeAsync(STALL_TIMEOUTS_MS[0] - 1000);
      slow.send([byte]);
    }
    await vi.advanceTimersByTimeAsync(STALL_TIMEOUTS_MS[0] - 1000);
    slow.end();

    expect(await readBytes(await request)).toEqual(BYTES);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("does not count a download the browser has queued as stalled", async () => {
    let slow;
    let answerQueued;
    const fetchFn = vi
      .fn()
      .mockImplementationOnce(async () => {
        slow = createSlowResponse();
        return slow.response;
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            answerQueued = resolve;
          }),
      );
    const packageFetch = createPlayerPackageFetch({ fetchFn });
    const active = packageFetch(URL, RANGE_INIT);
    const queued = packageFetch(URL, RANGE_INIT);
    for (const byte of BYTES) {
      await vi.advanceTimersByTimeAsync(STALL_TIMEOUTS_MS[0] - 1000);
      slow.send([byte]);
    }
    slow.end();
    await active;
    answerQueued(rangeResponse());

    expect(await readBytes(await queued)).toEqual(BYTES);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("tries again at once when the browser is back online", async () => {
    const eventTarget = new EventTarget();
    const fetchFn = vi
      .fn(async () => rangeResponse())
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const request = createPlayerPackageFetch({ fetchFn, eventTarget })(
      URL,
      RANGE_INIT,
    );
    await vi.advanceTimersByTimeAsync(10);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    eventTarget.dispatchEvent(new Event("online"));

    expect(await readBytes(await request)).toEqual(BYTES);
    expect(vi.getTimerCount()).toBe(0);
  });
});
