// The `fetch` a web export reads package.bin with. The connection can drop at
// any moment of the story, so a failed download is tried again before the
// player sees an error. Native players read the package from their own files
// and do not use this.

// The waits before each new try, 15 seconds in all.
export const RETRY_DELAYS_MS = [1000, 2000, 3000, 4000, 5000];

// How long a download may receive nothing before it counts as failed: the
// first time, the second, and the last. Some servers and proxies send nothing
// until the whole answer is ready, so each new try waits longer. With the
// waits above, a player hears about a lost connection within two minutes. A
// large file on a slow connection can take longer, so the whole download has
// no limit.
export const STALL_TIMEOUTS_MS = [20_000, 35_000, 50_000];

const CONNECTION_ERROR_NAME = "PackageConnectionError";

// Whether an error comes from a download that kept failing, so asking the
// player to try again makes sense.
export const isPackageConnectionError = (error) => {
  let current = error;
  while (current) {
    if (current.name === CONNECTION_ERROR_NAME) {
      return true;
    }
    current = current.cause;
  }
  return false;
};

// Any other failed status, such as 404, stays the same however often the
// player asks.
const isTemporaryStatus = (status) =>
  status === 408 || status === 429 || status >= 500;

const getPromisedLength = (response) => {
  const match = /^bytes\s+(\d+)-(\d+)\//i.exec(
    response.headers.get("content-range") ?? "",
  );
  return match ? Number(match[2]) - Number(match[1]) + 1 : undefined;
};

const readBody = async (response, onData) => {
  const chunks = [];
  let length = 0;
  const reader = response.body.getReader();
  let result = await reader.read();
  while (!result.done) {
    onData();
    chunks.push(result.value);
    length += result.value.byteLength;
    result = await reader.read();
  }

  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
};

export const createPlayerPackageFetch = ({
  fetchFn = (url, init) => globalThis.fetch(url, init),
  eventTarget = globalThis.window,
  retryDelaysMs = RETRY_DELAYS_MS,
  stallTimeoutsMs = STALL_TIMEOUTS_MS,
  onRetry,
} = {}) => {
  let lastDataAt = 0;
  const markData = () => {
    lastDataAt = performance.now();
  };

  // A browser runs a few downloads per host at once and queues the rest, so a
  // download that receives nothing only counts as stalled when no other
  // download receives anything either.
  const watchForStall = (controller, { stallTimeoutMs, onStall }) => {
    const startedAt = performance.now();
    let timer;
    const check = () => {
      const idleMs = performance.now() - Math.max(startedAt, lastDataAt);
      if (idleMs >= stallTimeoutMs) {
        onStall();
        controller.abort(
          new Error(`No data arrived for ${stallTimeoutMs / 1000} seconds.`),
        );
        return;
      }
      timer = setTimeout(check, stallTimeoutMs - idleMs);
    };
    check();
    return () => clearTimeout(timer);
  };

  const download = async (url, init, stallOptions) => {
    const controller = new AbortController();
    const stopWatching = watchForStall(controller, stallOptions);
    try {
      const response = await fetchFn(url, {
        ...init,
        signal: controller.signal,
      });
      markData();
      if (isTemporaryStatus(response.status)) {
        throw new Error(`The server answered ${response.status}.`);
      }
      if (!response.ok) {
        return response;
      }

      const bytes = await readBody(response, markData);
      const promisedLength = getPromisedLength(response);
      if (bytes.byteLength < promisedLength) {
        throw new Error(
          `The download ended after ${bytes.byteLength} of ${promisedLength} bytes.`,
        );
      }
      return {
        status: response.status,
        headers: response.headers,
        arrayBuffer: async () => bytes.buffer,
      };
    } catch (error) {
      controller.abort();
      throw error;
    } finally {
      stopWatching();
    }
  };

  // Ends early when the browser reports that the connection is back.
  const waitForNextTry = (delayMs) =>
    new Promise((resolve) => {
      let timer;
      const finish = () => {
        clearTimeout(timer);
        eventTarget?.removeEventListener("online", finish);
        resolve();
      };
      timer = setTimeout(finish, delayMs);
      eventTarget?.addEventListener("online", finish);
    });

  return async (url, init) => {
    let requestInit = init;
    let failedTries = 0;
    let stalledTries = 0;
    for (;;) {
      try {
        return await download(url, requestInit, {
          stallTimeoutMs: stallTimeoutsMs[stalledTries],
          onStall: () => {
            stalledTries += 1;
          },
        });
      } catch (error) {
        const delayMs =
          stalledTries < stallTimeoutsMs.length
            ? retryDelaysMs[failedTries]
            : undefined;
        failedTries += 1;
        if (delayMs === undefined) {
          const connectionError = new Error(
            `Could not download "${url}" after ${failedTries} tries.`,
          );
          connectionError.name = CONNECTION_ERROR_NAME;
          connectionError.cause = error;
          throw connectionError;
        }

        onRetry?.({ failedTries, delayMs, error });
        await waitForNextTry(delayMs);
        // The browser may have cached the response that failed.
        requestInit = { ...init, cache: "no-store" };
      }
    }
  };
};
