// The exporter rejects a cancelled export with this code. An export that is
// cancelled before the exporter starts ends with the same error. `pending` is
// true for errors after Apple received the game, when the export can still
// be finished.
export const createMacosNotarizationCancelledError = () => ({
  code: "cancelled",
  message: "The macOS export was cancelled.",
  pending: false,
});
