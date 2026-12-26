// The engine records a render state as shown as soon as it hands it over, and
// builds the next state's audio effects from that record. A state that needs
// assets cannot be drawn until they load, so states wait here and are drawn in
// the order the engine produced them. Skipping a waiting state would leave the
// engine fading out music the renderer never started.
export const createPlayerRenderQueue = ({
  collectMissingAssetIds,
  ensureAssetsLoaded,
  render,
  onRendered,
  onAssetLoadStart,
  onAssetLoadError,
  canRetry = () => false,
}) => {
  let waiting = [];
  let stopped = false;
  // Set from the first failure that can be retried until `retry` is called.
  let paused = false;

  const renderState = (state) => {
    render(state);
    onRendered?.(state);
  };

  const renderReadyStates = () => {
    while (waiting[0]?.ready) {
      renderState(waiting.shift().renderState);
    }
  };

  const loadEntry = (entry, assetIds) => {
    entry.failed = false;
    onAssetLoadStart?.({ assetIds });
    void ensureAssetsLoaded(assetIds).then(
      () => {
        if (stopped) {
          return;
        }

        entry.ready = true;
        renderReadyStates();
      },
      (error) => {
        if (stopped) {
          return;
        }

        if (canRetry(error)) {
          entry.failed = true;
          if (!paused) {
            paused = true;
            onAssetLoadError?.(error, { assetIds });
          }
          return;
        }

        // The states behind a failed one cannot be drawn in order any more.
        stopped = true;
        waiting = [];
        onAssetLoadError?.(error, { assetIds });
      },
    );
  };

  const enqueue = (state) => {
    if (stopped) {
      return;
    }

    const assetIds = collectMissingAssetIds(state);
    if (assetIds.length === 0 && waiting.length === 0) {
      renderState(state);
      return;
    }

    const entry = { renderState: state, ready: assetIds.length === 0 };
    waiting.push(entry);
    if (!entry.ready) {
      loadEntry(entry, assetIds);
    }
  };

  // Loads what the failed states still need. They kept their place, so the
  // story goes on from the screen it stopped at.
  const retry = () => {
    paused = false;
    waiting
      .filter((entry) => entry.failed)
      .forEach((entry) => {
        loadEntry(entry, collectMissingAssetIds(entry.renderState));
      });
  };

  return {
    enqueue,
    retry,
    // True while the screen still shows a state the engine has already left.
    hasWaitingStates: () => waiting.length > 0,
    getWaitingStates: () => waiting.map((entry) => entry.renderState),
  };
};
