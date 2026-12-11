export const MAX_ASSET_FILE_BYTES = 50 * 1024 * 1024;

const isOversizedAssetFile = (file) => file.size > MAX_ASSET_FILE_BYTES;

export const assertAssetFilesFit = (files) => {
  const oversized = files.find(isOversizedAssetFile);
  if (oversized) {
    const error = new Error(`${oversized.name} exceeds the 50 MB limit.`);
    error.code = "asset_file_too_large";
    error.fileName = oversized.name;
    throw error;
  }
};

// Files in a spritesheet describe one asset and must be accepted together.
export const filterAssetFilesBySize = (
  files,
  reportRejected,
  requireAllFiles = false,
) => {
  const rejected = files.filter(isOversizedAssetFile);
  if (!rejected.length) return files;
  reportRejected(rejected);
  return requireAllFiles
    ? []
    : files.filter((file) => !isOversizedAssetFile(file));
};

export const assetSizeAlert = (rejected, copy) => {
  const messages = rejected.map((file) =>
    (copy.assetFileSizeError ?? "{name} exceeds the 50 MB limit.").replace(
      "{name}",
      () => file.name,
    ),
  );
  if (
    rejected.some(
      (file) =>
        /\.(ogg|mp3|wav)$/i.test(file.name) || file.type?.startsWith("audio/"),
    )
  ) {
    messages.push(
      copy.assetAudioSizeTip ?? "Try exporting a smaller .ogg file.",
    );
  }
  return { title: copy.errorTitle ?? "Error", message: messages.join("\n") };
};
