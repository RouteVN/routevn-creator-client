import JSZip from "jszip";
import { createWaveformThumbnail } from "../../clients/web/fileProcessors.js";
import {
  createAssetPackageManifest,
  createSavedAssetPackContents,
} from "../../../internal/assetPackageManifest.js";
import { getFontFaceWeightDescriptor } from "../../../internal/fontCapabilities.js";
import { toFontIds } from "../../../internal/fontIds.js";
import { createLayoutThumbnailSource } from "../../../internal/layoutPreview.js";
import { collectParticleTextureImageIds } from "../../../internal/particles.js";
import { isRendererStartError } from "../../../internal/rendererStartError.js";

const renderPreviewWith = async (exportName, options) => {
  const previewClient = await import(
    "../../clients/web/assetPackagePreviews.js"
  );
  return previewClient[exportName](options);
};

const renderDefaultSpritesheetPreview = (options) =>
  renderPreviewWith("renderSpritesheetPreviewVideo", options);
const renderDefaultFontPreview = (options) =>
  renderPreviewWith("renderFontPreviewImages", options);
const renderDefaultTextStylePreview = (options) =>
  renderPreviewWith("renderTextStylePreviewImages", options);
const renderDefaultAnimationPreviews = (options) =>
  renderPreviewWith("renderAnimationPreviewVideos", options);
const renderDefaultParticlePreviews = (options) =>
  renderPreviewWith("renderParticlePreviewVideos", options);
const createDefaultLayoutPreviewRenderer = () =>
  renderPreviewWith("createLayoutPreviewRenderer");

const generatePreviewStage = async ({ label, generate }) => {
  try {
    await generate();
  } catch (error) {
    throw new Error(
      `Failed to generate ${label} previews: ${error.message ?? "Unknown error"}`,
      { cause: error },
    );
  }
};

// One type's items in both sections, the picks and their dependencies, so
// every resource gets its preview. Previews are written onto these items.
const packageItems = (manifest, resourceType) => ({
  ...manifest.repository?.[resourceType]?.items,
  ...manifest.dependencies?.[resourceType]?.items,
});

export const getPackageFilePath = (fileId) =>
  `files/${encodeURIComponent(fileId)}`;

// A package ZIP's entries, in order, with each folder they are in listed as
// an entry of its own, `{ name }`, before the first entry in it, as JSZip
// writes them.
export const withFolderEntries = (entries) => {
  const listed = new Set();
  const result = [];
  const addFolders = (name) => {
    const slash = name.lastIndexOf("/", name.length - 2);
    if (slash < 0) return;
    const folder = name.slice(0, slash + 1);
    if (listed.has(folder)) return;
    addFolders(folder);
    listed.add(folder);
    result.push({ name: folder });
  };
  for (const entry of entries) {
    addFolders(entry.name);
    result.push(entry);
  }
  return result;
};

/**
 * A ZIP of `entries`, in order and stored, as Export saves it: bytes made in
 * memory (`{ name, bytes }`), a project file read with `readFile`
 * (`{ name, fileId }`), or a folder (`{ name }`).
 */
export const createZipBundle = async ({ entries, readFile }) => {
  const zip = new JSZip();
  for (const entry of entries) {
    if (entry.bytes !== undefined) {
      zip.file(entry.name, entry.bytes);
    } else if (entry.fileId !== undefined) {
      zip.file(entry.name, await readFile(entry.fileId));
    } else {
      zip.folder(entry.name);
    }
  }
  return zip.generateAsync({
    type: "blob",
    mimeType: "application/zip",
    compression: "STORE",
  });
};

export const readProjectFile = async ({
  fileId,
  getFileContent,
  fetchImpl,
}) => {
  const content = await getFileContent(fileId);
  try {
    const response = await fetchImpl(content.url);
    if (!response.ok) {
      throw new Error(`Could not read asset package file '${fileId}'.`);
    }
    return response.arrayBuffer();
  } finally {
    content.revoke?.();
  }
};

const getPreviewMediaType = (blob) => {
  const mimeType = blob.type.split(";", 1)[0].toLowerCase();
  if (mimeType === "image/png") {
    return { extension: "png", mimeType, type: "image" };
  }
  if (mimeType === "video/mp4") {
    return { extension: "mp4", mimeType, type: "video" };
  }
  if (mimeType === "video/webm") {
    return { extension: "webm", mimeType, type: "video" };
  }
  throw new Error(`Unsupported generated preview type '${blob.type}'.`);
};

const createPreviewFileId = ({ extension, prefix, resourceId, files }) => {
  const baseId = `${prefix}.${resourceId}.${extension}`;
  let fileId = baseId;
  let suffix = 2;
  while (files[fileId]) {
    fileId = `${baseId}.${suffix}`;
    suffix += 1;
  }
  return fileId;
};

const addGeneratedPreview = async ({
  blob,
  files,
  fileBytesById,
  item,
  prefix,
  resourceId,
  itemField = "previewMediaFileId",
  nameLabel = "preview",
}) => {
  const { extension, mimeType, type } = getPreviewMediaType(blob);
  const previewBytes = await blob.arrayBuffer();
  const previewFileId = createPreviewFileId({
    extension,
    prefix,
    resourceId,
    files,
  });
  files[previewFileId] = {
    id: previewFileId,
    type,
    name: `${item.name} ${nameLabel}.${extension}`,
    mimeType,
    size: previewBytes.byteLength,
    source: { url: `./${getPackageFilePath(previewFileId)}` },
  };
  item[itemField] = previewFileId;
  fileBytesById.set(previewFileId, previewBytes);
};

const addGeneratedVideoPreviews = async ({
  preview,
  files,
  fileBytesById,
  item,
  prefix,
  resourceId,
}) => {
  if (!preview?.previewBlob || !preview?.thumbnailBlob) {
    throw new Error(`Video previews for '${resourceId}' are incomplete.`);
  }
  await addGeneratedPreview({
    blob: preview.previewBlob,
    files,
    fileBytesById,
    item,
    prefix: `${prefix}-preview`,
    resourceId,
  });
  await addGeneratedPreview({
    blob: preview.thumbnailBlob,
    files,
    fileBytesById,
    item,
    prefix: `${prefix}-thumbnail`,
    resourceId,
    itemField: "thumbnailMediaFileId",
    nameLabel: "thumbnail",
  });
};

// Reads a project file once, however many previews are made from it.
const createSourceFileReader = ({ getFileContent, fetchImpl }) => {
  const sourceFileBytesById = new Map();
  return async (fileId) => {
    if (!sourceFileBytesById.has(fileId)) {
      sourceFileBytesById.set(
        fileId,
        await readProjectFile({ fileId, getFileContent, fetchImpl }),
      );
    }
    return sourceFileBytesById.get(fileId);
  };
};

const addSoundWaveformPreviews = async ({
  manifest,
  packageFileIds,
  fileBytesById,
  readSourceFile,
  renderWaveformThumbnail,
}) => {
  const files = manifest.repository?.files?.items ?? {};
  const sounds = packageItems(manifest, "sounds");

  for (const [soundId, sound] of Object.entries(sounds)) {
    if (
      sound.type !== "sound" ||
      !sound.waveformDataFileId ||
      !packageFileIds.includes(sound.waveformDataFileId)
    ) {
      continue;
    }

    const waveformBytes = await readSourceFile(sound.waveformDataFileId);
    const waveformData = JSON.parse(new TextDecoder().decode(waveformBytes));
    await addGeneratedPreview({
      blob: await renderWaveformThumbnail({ waveformData }),
      files,
      fileBytesById,
      item: sound,
      prefix: "waveform-preview",
      resourceId: soundId,
    });
  }
};

const addSpritesheetPreviews = async ({
  manifest,
  sourceRepository,
  fileBytesById,
  readSourceFile,
  renderPreview,
}) => {
  const files = manifest.repository?.files?.items ?? {};
  const spritesheets = packageItems(manifest, "spritesheets");
  for (const [spritesheetId, spritesheet] of Object.entries(spritesheets)) {
    if (
      spritesheet.type !== "spritesheet" ||
      !spritesheet.fileId ||
      !spritesheet.jsonData ||
      !Object.values(spritesheet.animations ?? {}).some(
        (animation) => (animation?.frames?.length ?? 0) > 0,
      )
    ) {
      continue;
    }

    const sourceFile =
      files[spritesheet.fileId] ??
      sourceRepository.files?.items?.[spritesheet.fileId];
    await addGeneratedVideoPreviews({
      preview: await renderPreview({
        spritesheet,
        imageBytes: await readSourceFile(spritesheet.fileId),
        imageMimeType: sourceFile?.mimeType ?? "image/png",
        projectResolution: sourceRepository.project?.resolution,
      }),
      files,
      fileBytesById,
      item: spritesheet,
      prefix: "spritesheet",
      resourceId: spritesheetId,
    });
  }
};

const createFontAsset = async ({ font, sourceRepository, readSourceFile }) => {
  if (!font?.fileId) {
    return undefined;
  }
  const file = sourceRepository.files?.items?.[font.fileId];
  return {
    fileId: font.fileId,
    bytes: await readSourceFile(font.fileId),
    mimeType: file?.mimeType ?? "application/octet-stream",
    weightDescriptor: getFontFaceWeightDescriptor(font),
  };
};

const addFontPreviews = async ({
  manifest,
  sourceRepository,
  fileBytesById,
  readSourceFile,
  renderPreview,
}) => {
  const files = manifest.repository?.files?.items ?? {};
  const fonts = packageItems(manifest, "fonts");
  for (const [fontId, font] of Object.entries(fonts)) {
    if (font.type !== "font" || !font.fileId) {
      continue;
    }

    const preview = await renderPreview({
      font,
      fontAsset: await createFontAsset({
        font,
        sourceRepository,
        readSourceFile,
      }),
    });
    if (!preview?.previewBlob || !preview?.thumbnailBlob) {
      throw new Error(`Font previews for '${fontId}' are incomplete.`);
    }
    await addGeneratedPreview({
      blob: preview.previewBlob,
      files,
      fileBytesById,
      item: font,
      prefix: "font-preview",
      resourceId: fontId,
    });
    await addGeneratedPreview({
      blob: preview.thumbnailBlob,
      files,
      fileBytesById,
      item: font,
      prefix: "font-thumbnail",
      resourceId: fontId,
      itemField: "thumbnailMediaFileId",
      nameLabel: "thumbnail",
    });
  }
};

const addTextStylePreviews = async ({
  manifest,
  sourceRepository,
  fileBytesById,
  readSourceFile,
  renderPreview,
}) => {
  const files = manifest.repository?.files?.items ?? {};
  const textStyles = packageItems(manifest, "textStyles");
  const sourceFonts = sourceRepository.fonts?.items ?? {};
  const sourceColors = sourceRepository.colors?.items ?? {};
  for (const [textStyleId, textStyle] of Object.entries(textStyles)) {
    if (textStyle.type !== "textStyle") {
      continue;
    }

    const fonts = toFontIds(textStyle.fontId)
      .map((fontId) => sourceFonts[fontId])
      .filter((font) => font?.type === "font");
    const fontAssets = (
      await Promise.all(
        fonts.map((font) =>
          createFontAsset({ font, sourceRepository, readSourceFile }),
        ),
      )
    ).filter(Boolean);
    const getColor = (colorId) => sourceColors[colorId]?.hex;
    const preview = await renderPreview({
      textStyle,
      fontAssets,
      fontFamilies: fonts.map((font) => font.fontFamily),
      color: getColor(textStyle.colorId) ?? "#000000",
      strokeColor: getColor(textStyle.strokeColorId),
      shadowColor: getColor(textStyle.shadow?.colorId),
    });
    if (!preview?.previewBlob || !preview?.thumbnailBlob) {
      throw new Error(
        `Text style previews for '${textStyleId}' are incomplete.`,
      );
    }
    await addGeneratedPreview({
      blob: preview.previewBlob,
      files,
      fileBytesById,
      item: textStyle,
      prefix: "text-style-preview",
      resourceId: textStyleId,
    });
    await addGeneratedPreview({
      blob: preview.thumbnailBlob,
      files,
      fileBytesById,
      item: textStyle,
      prefix: "text-style-thumbnail",
      resourceId: textStyleId,
      itemField: "thumbnailMediaFileId",
      nameLabel: "thumbnail",
    });
  }
};

// Draws a layout at the project's resolution. Each file it draws is handed to
// the renderer as a URL, as the thumbnail service does, and the URLs are
// revoked once the layout is drawn.
const renderLayoutPreview = async ({
  renderer,
  layout,
  sourceRepository,
  getFileContent,
}) => {
  const source = createLayoutThumbnailSource({
    item: layout,
    repositoryState: sourceRepository,
  });
  // Every file is waited for, so the URLs of the ones read can be revoked
  // when another cannot be.
  const reads = await Promise.allSettled(
    source.assets.map(({ fileId }) =>
      getFileContent(fileId, { verifyImageIntegrity: true }),
    ),
  );
  try {
    const failedRead = reads.find((read) => read.status === "rejected");
    if (failedRead) {
      throw failedRead.reason;
    }
    const assets = {};
    source.assets.forEach((asset, index) => {
      assets[asset.fileId] = {
        url: reads[index].value.url,
        type: asset.fileType,
      };
      if (asset.fontWeightDescriptor !== undefined) {
        assets[asset.fileId].fontWeightDescriptor = asset.fontWeightDescriptor;
      }
    });
    return await renderer.render({
      width: source.width,
      height: source.height,
      renderState: source.renderState,
      assets,
      settleMs: source.settleMs,
    });
  } finally {
    for (const read of reads) {
      if (read.status === "fulfilled") {
        read.value.revoke?.();
      }
    }
  }
};

// A layout's full-size picture, which the asset store shows in place of the
// layout's small thumbnail. Previews are optional, so none of this fails the
// export. A layout that cannot be drawn, such as one using a file the project
// lost, is left without one, since the pack still carries its thumbnail. A
// renderer that cannot start is not tried again: the layouts after it are left
// without one, and the ones already drawn keep theirs.
const addLayoutPreviews = async ({
  manifest,
  sourceRepository,
  fileBytesById,
  getFileContent,
  createRenderer,
}) => {
  const files = manifest.repository?.files?.items ?? {};
  const sourceLayouts = sourceRepository.layouts?.items ?? {};
  const layouts = Object.entries(packageItems(manifest, "layouts")).filter(
    ([layoutId, layout]) =>
      layout.type === "layout" && sourceLayouts[layoutId]?.type === "layout",
  );
  if (layouts.length === 0) {
    return;
  }

  const warnRendererUnavailable = (error) => {
    console.warn(
      "[assetPackageExport] Could not start the layout preview renderer. The layouts not drawn yet are exported without previews.",
      error,
    );
  };

  let renderer;
  try {
    renderer = await createRenderer();
  } catch (error) {
    warnRendererUnavailable(error);
    return;
  }
  try {
    for (const [layoutId, layout] of layouts) {
      try {
        const blob = await renderLayoutPreview({
          renderer,
          layout: sourceLayouts[layoutId],
          sourceRepository,
          getFileContent,
        });
        await addGeneratedPreview({
          blob,
          files,
          fileBytesById,
          item: layout,
          prefix: "layout-preview",
          resourceId: layoutId,
        });
      } catch (error) {
        if (isRendererStartError(error)) {
          warnRendererUnavailable(error);
          break;
        }
        console.warn(
          `[assetPackageExport] Could not render a preview for layout '${layoutId}'.`,
          error,
        );
      }
    }
  } finally {
    try {
      await renderer.destroy();
    } catch (error) {
      console.warn(
        "[assetPackageExport] Could not free the layout preview renderer.",
        error,
      );
    }
  }
};

const collectAnimationImageReferences = (animation) => {
  const references = new Set();
  const collectReference = (value) => {
    if (typeof value === "string" && value.length > 0) {
      references.add(value);
    }
  };
  const collectPreviewSlot = (slot) => {
    if (typeof slot === "string") {
      collectReference(slot);
      return;
    }
    collectReference(slot?.imageId);
  };
  const collectMask = (mask) => {
    if (Array.isArray(mask)) {
      mask.forEach(collectMask);
      return;
    }
    if (!mask) {
      return;
    }
    collectReference(mask.imageId);
    collectReference(mask.texture);
    (mask.imageIds ?? []).forEach(collectReference);
    (mask.textures ?? []).forEach(collectReference);
    (mask.items ?? []).forEach(collectMask);
  };

  const preview = animation.preview ?? {};
  collectPreviewSlot(preview.background ?? preview.backgroundImageId);
  collectPreviewSlot(preview.outgoing ?? preview.outgoingImageId);
  collectPreviewSlot(preview.incoming ?? preview.incomingImageId);
  collectPreviewSlot(
    preview.target ?? preview.targetImageId ?? preview.incoming,
  );
  collectMask(animation.animation?.mask);
  return references;
};

const addAnimationPreviews = async ({
  manifest,
  sourceRepository,
  fileBytesById,
  readSourceFile,
  renderPreviews,
}) => {
  const files = manifest.repository?.files?.items ?? {};
  const animations = packageItems(manifest, "animations");
  const imageItems = sourceRepository.images?.items ?? {};
  const imagesByFileId = new Map(
    Object.values(imageItems)
      .filter((image) => image?.fileId)
      .map((image) => [image.fileId, image]),
  );
  const previewInputs = [];
  for (const [animationId, animation] of Object.entries(animations)) {
    if (animation.type !== "animation") {
      continue;
    }

    const referencedImages = Array.from(
      collectAnimationImageReferences(animation),
    )
      .map(
        (reference) => imageItems[reference] ?? imagesByFileId.get(reference),
      )
      .filter((image) => image?.fileId);
    const imageAssets = await Promise.all(
      Array.from(
        new Map(
          referencedImages.map((image) => [image.fileId, image]),
        ).values(),
      ).map(async (image) => {
        const file = sourceRepository.files?.items?.[image.fileId];
        return {
          fileId: image.fileId,
          bytes: await readSourceFile(image.fileId),
          mimeType: file?.mimeType ?? image.fileType ?? "image/png",
        };
      }),
    );
    previewInputs.push({ animationId, animation, imageAssets });
  }

  if (previewInputs.length === 0) {
    return;
  }

  const previews = await renderPreviews({
    animations: previewInputs,
    imagesData: sourceRepository.images,
    projectResolution: sourceRepository.project?.resolution,
  });
  const previewByAnimationId = new Map(
    previews.map((preview) => [preview.animationId, preview]),
  );
  for (const { animationId, animation } of previewInputs) {
    const preview = previewByAnimationId.get(animationId);
    if (!preview) {
      throw new Error(`Animation preview '${animationId}' was not generated.`);
    }
    await addGeneratedVideoPreviews({
      preview,
      files,
      fileBytesById,
      item: animation,
      prefix: "animation",
      resourceId: animationId,
    });
  }
};

const addParticlePreviews = async ({
  manifest,
  sourceRepository,
  fileBytesById,
  readSourceFile,
  renderPreviews,
}) => {
  const files = manifest.repository?.files?.items ?? {};
  const particles = packageItems(manifest, "particles");
  const imageItems = sourceRepository.images?.items ?? {};
  const previewInputs = [];
  for (const [particleId, particle] of Object.entries(particles)) {
    if (particle.type !== "particle") {
      continue;
    }

    const imageAssets = await Promise.all(
      collectParticleTextureImageIds(particle, imageItems).map(
        async (imageId) => {
          const image = imageItems[imageId];
          const file = sourceRepository.files?.items?.[image?.fileId];
          return {
            fileId: image.fileId,
            bytes: await readSourceFile(image.fileId),
            mimeType: file?.mimeType ?? "image/png",
          };
        },
      ),
    );
    previewInputs.push({ particleId, particle, imageAssets });
  }

  if (previewInputs.length === 0) {
    return;
  }

  const previews = await renderPreviews({
    particles: previewInputs,
    imageItems,
  });
  const previewByParticleId = new Map(
    previews.map((preview) => [preview.particleId, preview]),
  );
  for (const { particleId, particle } of previewInputs) {
    const preview = previewByParticleId.get(particleId);
    if (!preview) {
      throw new Error(`Particle preview '${particleId}' was not generated.`);
    }
    await addGeneratedVideoPreviews({
      preview,
      files,
      fileBytesById,
      item: particle,
      prefix: "particle",
      resourceId: particleId,
    });
  }
};

export const createAssetPackageExportService = ({
  getFileContent,
  getRepositoryState,
  fetchImpl = globalThis.fetch,
  renderWaveformThumbnail = createWaveformThumbnail,
  renderSpritesheetPreview = renderDefaultSpritesheetPreview,
  renderFontPreview = renderDefaultFontPreview,
  renderTextStylePreview = renderDefaultTextStylePreview,
  renderAnimationPreviews = renderDefaultAnimationPreviews,
  renderParticlePreviews = renderDefaultParticlePreviews,
  createLayoutPreviewRenderer = createDefaultLayoutPreviewRenderer,
}) => {
  // The package's entries: the manifest, each project file by ID, then the
  // previews made for it. `readSourceFile` reads the files previews are made
  // from.
  const createEntries = async ({ manifest, readSourceFile }) => {
    const exportManifest = structuredClone(manifest);
    const sourceRepository = getRepositoryState?.() ?? manifest.repository;
    const files = exportManifest.repository?.files?.items ?? {};
    const packageFileIds = Object.keys(files);
    // The previews' bytes, by the file ID each is listed under.
    const fileBytesById = new Map();

    await generatePreviewStage({
      label: "sound waveform",
      generate: () =>
        addSoundWaveformPreviews({
          manifest: exportManifest,
          packageFileIds,
          fileBytesById,
          readSourceFile,
          renderWaveformThumbnail,
        }),
    });
    await generatePreviewStage({
      label: "spritesheet",
      generate: () =>
        addSpritesheetPreviews({
          manifest: exportManifest,
          sourceRepository,
          fileBytesById,
          readSourceFile,
          renderPreview: renderSpritesheetPreview,
        }),
    });
    await generatePreviewStage({
      label: "font",
      generate: () =>
        addFontPreviews({
          manifest: exportManifest,
          sourceRepository,
          fileBytesById,
          readSourceFile,
          renderPreview: renderFontPreview,
        }),
    });
    await generatePreviewStage({
      label: "text style",
      generate: () =>
        addTextStylePreviews({
          manifest: exportManifest,
          sourceRepository,
          fileBytesById,
          readSourceFile,
          renderPreview: renderTextStylePreview,
        }),
    });
    await generatePreviewStage({
      label: "animation",
      generate: () =>
        addAnimationPreviews({
          manifest: exportManifest,
          sourceRepository,
          fileBytesById,
          readSourceFile,
          renderPreviews: renderAnimationPreviews,
        }),
    });
    await generatePreviewStage({
      label: "particle",
      generate: () =>
        addParticlePreviews({
          manifest: exportManifest,
          sourceRepository,
          fileBytesById,
          readSourceFile,
          renderPreviews: renderParticlePreviews,
        }),
    });
    await generatePreviewStage({
      label: "layout",
      generate: () =>
        addLayoutPreviews({
          manifest: exportManifest,
          sourceRepository,
          fileBytesById,
          getFileContent,
          createRenderer: createLayoutPreviewRenderer,
        }),
    });

    const entries = [
      {
        name: "asset-package.json",
        bytes: new TextEncoder().encode(
          `${JSON.stringify(exportManifest, undefined, 2)}\n`,
        ),
      },
    ];
    for (const fileId of packageFileIds) {
      entries.push({ name: getPackageFilePath(fileId), fileId });
    }
    for (const [fileId, bytes] of fileBytesById) {
      entries.push({
        name: getPackageFilePath(fileId),
        bytes: new Uint8Array(bytes),
      });
    }
    return withFolderEntries(entries);
  };

  const service = {
    /**
     * The entries of the ZIP Export makes of `manifest`, for a ZIP written
     * elsewhere: each project file is listed by ID, and only the files
     * previews are made from are read.
     */
    createAssetPackageEntries({ manifest }) {
      return createEntries({
        manifest,
        readSourceFile: createSourceFileReader({ getFileContent, fetchImpl }),
      });
    },

    // A saved asset pack's entries, made from its picks in the project's
    // state as its Export makes them. Throws as the manifest does when the
    // picks can't be exported.
    createSavedAssetPackEntries({ assetPackId }) {
      const manifest = createAssetPackageManifest(
        createSavedAssetPackContents({
          repositoryState: getRepositoryState(),
          assetPackId,
        }),
      );
      return service.createAssetPackageEntries({ manifest });
    },

    // Every file is read before any preview is made, so a file that can't be
    // read fails the export first.
    async createAssetPackageBundle({ manifest } = {}) {
      const readSourceFile = createSourceFileReader({
        getFileContent,
        fetchImpl,
      });
      for (const fileId of Object.keys(
        manifest.repository?.files?.items ?? {},
      )) {
        await readSourceFile(fileId);
      }
      return createZipBundle({
        entries: await createEntries({ manifest, readSourceFile }),
        readFile: readSourceFile,
      });
    },
  };
  return service;
};
