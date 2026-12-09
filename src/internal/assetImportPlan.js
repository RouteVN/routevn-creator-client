import { upgradeResetStoryActions } from "./navigationActions.js";
import { findSceneIdBySectionId } from "./project/projection.js";
import { validatePayload } from "@routevn/creator-model";
import {
  ASSET_PACKAGE_KIND,
  ASSET_PACKAGE_IMPORT_CONFIGS,
  ASSET_PACKAGE_RESOURCE_CONFIG_BY_TYPE,
  ASSET_PACKAGE_RESOURCE_TYPES,
  getAssetPackageFileValidationKind,
  getAssetPackageStoryLinkKind,
  isAssetPackageCharacterSprite,
  isAssetPackageFileMimeTypeAllowed,
  isAssetPackageLayoutOpenReference,
  keepAssetPackageCharacterSprites,
  mapAssetPackageReferences,
  mapAssetPackageLinks,
  visitAssetPackageReferences,
} from "./assetPackageResources.js";
import {
  IMPORT_PACK_SCHEMA,
  IMPORT_PACK_SCHEMA_V2,
  IMPORT_PACK_SCHEMA_V3,
  isPlainObject,
} from "./importPackages.js";
import { getCharacterSpriteTagScopeKey } from "./project/commands.js";

const ENVELOPE_KEYS = new Set(["schema", "package", "repository"]);
const ENVELOPE_KEYS_V2 = new Set([...ENVELOPE_KEYS, "dependencies", "links"]);
const LINK_KEYS = new Set(["kind", "name", "sceneName", "layoutType"]);
const LINK_KINDS = new Set(["section", "scene", "layout"]);
const MAX_LINK_TEXT_LENGTH = 200;
const PACKAGE_KEYS = new Set([
  "kind",
  "id",
  "name",
  "version",
  "description",
  "publisher",
  "source",
  "defaultFolderName",
]);
const REPOSITORY_KEYS = new Set(["files", ...ASSET_PACKAGE_RESOURCE_TYPES]);
const FILE_KEYS = new Set([
  "id",
  "type",
  "name",
  "mimeType",
  "size",
  "sha256",
  "source",
  "url",
]);
const MAX_RESOURCE_COUNT = 500;
const MAX_FILE_COUNT = MAX_RESOURCE_COUNT * 4;
const MAX_TREE_DEPTH = 32;
const PREVIEW_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);
const PREVIEW_VIDEO_MIME_TYPES = new Set(["video/mp4", "video/webm"]);

export class AssetImportPlanError extends Error {
  constructor(code, message, { path, resourceId, details } = {}) {
    super(message);
    this.name = "AssetImportPlanError";
    this.code = code;
    this.path = path;
    this.resourceId = resourceId;
    this.details = details;
    this.retryable = false;
  }
}

const fail = (code, message, options) => {
  throw new AssetImportPlanError(code, message, options);
};

const assertPlainObject = (value, path) => {
  if (!isPlainObject(value)) {
    fail("invalid_package", `${path} must be an object.`, { path });
  }
};

const assertAllowedKeys = (value, allowedKeys, path) => {
  for (const key of Object.keys(value)) {
    if (!allowedKeys.has(key)) {
      fail(
        "unsupported_field",
        `${path}.${key} is not supported by asset packages.`,
        { path: `${path}.${key}` },
      );
    }
  }
};

const assertNonEmptyString = (value, path) => {
  if (typeof value !== "string" || value.trim().length === 0) {
    fail("invalid_package", `${path} must be valid text.`, { path });
  }
};

const assertOptionalString = (value, path) => {
  if (value !== undefined && typeof value !== "string") {
    fail("invalid_package", `${path} must be text.`, { path });
  }
};

// A character's sprite tags are not part of creating it: its tags can only
// be created once it exists, so they follow it as `characterSpriteTags`.
const createResourceData = (item) => {
  const data = structuredClone(item);
  delete data.id;
  delete data.parentId;
  delete data.fullLabel;
  delete data.resolvedTags;
  delete data.previewMediaFileId;
  delete data.thumbnailMediaFileId;
  if (data.type === "character") {
    delete data.spriteTags;
    delete data.spriteGroups;
    for (const sprite of Object.values(data.sprites?.items ?? {})) {
      delete sprite.tagIds;
    }
  }
  return data;
};

const SPRITE_TAG_KEYS = new Set(["id", "type", "name", "color"]);
const SPRITE_GROUP_KEYS = new Set(["id", "name", "tags"]);

const assertSpriteTagIds = ({ tagIds, tagItems, path, resourceId }) => {
  if (!Array.isArray(tagIds)) {
    fail("invalid_package", `${path} must be a list of tags.`, {
      path,
      resourceId,
    });
  }
  for (const tagId of tagIds) {
    if (typeof tagId !== "string" || !Object.hasOwn(tagItems, tagId)) {
      fail("invalid_package", `${path} must name the character's tags.`, {
        path,
        resourceId,
      });
    }
  }
};

// A character's sprite tags: `spriteTags`, the tags themselves, which its
// sprites' `tagIds` and its `spriteGroups` name.
const validateCharacterSpriteTags = ({ item, itemPath, resourceId }) => {
  const sprites = isPlainObject(item.sprites?.items)
    ? Object.entries(item.sprites.items).filter(
        ([, sprite]) => sprite?.tagIds !== undefined,
      )
    : [];
  if (
    item.spriteTags === undefined &&
    item.spriteGroups === undefined &&
    sprites.length === 0
  ) {
    return;
  }

  const tagsPath = `${itemPath}.spriteTags`;
  const spriteTags = item.spriteTags ?? { items: {}, tree: [] };
  assertPlainObject(spriteTags, tagsPath);
  assertAllowedKeys(spriteTags, new Set(["items", "tree"]), tagsPath);
  assertPlainObject(spriteTags.items, `${tagsPath}.items`);
  const tagEntries = Object.entries(spriteTags.items);
  if (tagEntries.length > MAX_RESOURCE_COUNT) {
    fail("too_many_resources", `${tagsPath} contains too many tags.`, {
      path: tagsPath,
      resourceId,
    });
  }
  const names = new Set();
  for (const [tagId, tag] of tagEntries) {
    const tagPath = `${tagsPath}.items.${tagId}`;
    assertPlainObject(tag, tagPath);
    assertAllowedKeys(tag, SPRITE_TAG_KEYS, tagPath);
    assertNonEmptyString(tag.name, `${tagPath}.name`);
    assertOptionalString(tag.color, `${tagPath}.color`);
    const name = tag.name.trim().toLowerCase();
    if (tag.id !== tagId || tag.type !== "tag" || names.has(name)) {
      fail("invalid_package", `${tagPath} is not a valid tag.`, {
        path: tagPath,
        resourceId,
      });
    }
    names.add(name);
  }
  const treeIds = Array.isArray(spriteTags.tree)
    ? spriteTags.tree.map((node) => node?.id)
    : [];
  if (
    treeIds.length !== tagEntries.length ||
    new Set(treeIds).size !== treeIds.length ||
    treeIds.some((tagId) => !Object.hasOwn(spriteTags.items, tagId))
  ) {
    fail("invalid_tree", `${tagsPath}.tree must list each tag once.`, {
      path: `${tagsPath}.tree`,
      resourceId,
    });
  }

  for (const [spriteId, sprite] of sprites) {
    if (sprite.type === "folder") {
      fail("invalid_package", "A folder of sprites has no tags.", {
        path: `${itemPath}.sprites.items.${spriteId}.tagIds`,
        resourceId,
      });
    }
    assertSpriteTagIds({
      tagIds: sprite.tagIds,
      tagItems: spriteTags.items,
      path: `${itemPath}.sprites.items.${spriteId}.tagIds`,
      resourceId,
    });
  }

  if (item.spriteGroups === undefined) {
    return;
  }
  const groupsPath = `${itemPath}.spriteGroups`;
  if (!Array.isArray(item.spriteGroups)) {
    fail("invalid_package", `${groupsPath} must be a list.`, {
      path: groupsPath,
      resourceId,
    });
  }
  const groupIds = new Set();
  item.spriteGroups.forEach((spriteGroup, index) => {
    const groupPath = `${groupsPath}[${index}]`;
    assertPlainObject(spriteGroup, groupPath);
    assertAllowedKeys(spriteGroup, SPRITE_GROUP_KEYS, groupPath);
    assertNonEmptyString(spriteGroup.id, `${groupPath}.id`);
    assertNonEmptyString(spriteGroup.name, `${groupPath}.name`);
    if (groupIds.has(spriteGroup.id)) {
      fail("invalid_package", `${groupPath}.id is used twice.`, {
        path: `${groupPath}.id`,
        resourceId,
      });
    }
    groupIds.add(spriteGroup.id);
    assertSpriteTagIds({
      tagIds: spriteGroup.tags,
      tagItems: spriteTags.items,
      path: `${groupPath}.tags`,
      resourceId,
    });
  });
};

// What follows creating a character that has sprite tags: its tags, under
// new ids, then the tags of each sprite and its sprite groups, which name
// them. Sprites and groups keep their ids, as previews pick sprites by them.
const createCharacterSpriteTags = ({ item, createId }) => {
  const sourceTagIds = (item.spriteTags?.tree ?? []).map((node) => node.id);
  if (sourceTagIds.length === 0) {
    return undefined;
  }
  const destinationTagIdBySourceId = new Map();
  const tags = sourceTagIds.map((sourceTagId) => {
    const sourceTag = item.spriteTags.items[sourceTagId];
    const tagId = createId();
    destinationTagIdBySourceId.set(sourceTagId, tagId);
    const data = { type: "tag", name: sourceTag.name };
    if (sourceTag.color !== undefined) {
      data.color = sourceTag.color;
    }
    return { tagId, commandId: createId(), data };
  });
  const toDestinationTagIds = (tagIds) =>
    tagIds.map((sourceTagId) => destinationTagIdBySourceId.get(sourceTagId));

  const characterSpriteTags = {
    tags,
    sprites: Object.entries(item.sprites?.items ?? {})
      .filter(([, sprite]) => (sprite.tagIds?.length ?? 0) > 0)
      .map(([spriteId, sprite]) => ({
        spriteId,
        commandId: createId(),
        tagIds: toDestinationTagIds(sprite.tagIds),
      })),
  };
  if ((item.spriteGroups?.length ?? 0) > 0) {
    characterSpriteTags.spriteGroups = {
      commandId: createId(),
      items: item.spriteGroups.map((spriteGroup) => ({
        id: spriteGroup.id,
        name: spriteGroup.name,
        tags: toDestinationTagIds(spriteGroup.tags),
      })),
    };
  }
  return characterSpriteTags;
};

const validateResourcePayload = ({
  config,
  data,
  destinationId,
  resourceId,
}) => {
  const result = validatePayload({
    type: config.commandType,
    payload: {
      [config.idField]: destinationId,
      data,
      parentId: null,
      index: 0,
    },
  });
  if (result?.valid === false) {
    fail(
      "resource_validation_failed",
      result.error?.message ?? "An imported asset is invalid.",
      { resourceId, details: result.error },
    );
  }
};

// The tags and sprite groups that follow a character, checked as the
// commands that add them, so the review rejects what the commit would.
const validateCharacterSpriteTagPayloads = ({
  characterSpriteTags,
  destinationId,
  resourceId,
}) => {
  const payloads = characterSpriteTags.tags.map(({ tagId, data }) => ({
    type: "tag.create",
    payload: {
      scopeKey: getCharacterSpriteTagScopeKey(destinationId),
      tagId,
      data,
    },
  }));
  if (characterSpriteTags.spriteGroups) {
    payloads.push({
      type: "character.update",
      payload: {
        characterId: destinationId,
        data: { spriteGroups: characterSpriteTags.spriteGroups.items },
      },
    });
  }
  for (const payload of payloads) {
    const result = validatePayload(payload);
    if (result?.valid === false) {
      fail(
        "resource_validation_failed",
        result.error?.message ?? "An imported asset is invalid.",
        { resourceId, details: result.error },
      );
    }
  }
};

const validateFileCollection = (files) => {
  assertPlainObject(files, "repository.files");
  assertAllowedKeys(files, new Set(["items"]), "repository.files");
  assertPlainObject(files.items, "repository.files.items");
  if (Object.keys(files.items).length > MAX_FILE_COUNT) {
    fail("too_many_files", "repository.files contains too many files.");
  }
  for (const [fileId, descriptor] of Object.entries(files.items)) {
    const path = `repository.files.items.${fileId}`;
    assertPlainObject(descriptor, path);
    assertAllowedKeys(descriptor, FILE_KEYS, path);
    if (descriptor.id !== undefined && descriptor.id !== fileId) {
      fail("item_id_mismatch", `${path}.id must match its item key.`, {
        path: `${path}.id`,
        resourceId: fileId,
      });
    }
    assertNonEmptyString(descriptor.mimeType, `${path}.mimeType`);
    if (descriptor.source !== undefined) {
      assertPlainObject(descriptor.source, `${path}.source`);
      assertAllowedKeys(descriptor.source, new Set(["url"]), `${path}.source`);
    }
    assertNonEmptyString(
      descriptor.source?.url ?? descriptor.url,
      `${path}.source.url`,
    );
    if (
      descriptor.size !== undefined &&
      (!Number.isFinite(descriptor.size) || descriptor.size < 0)
    ) {
      fail("invalid_package", `${path}.size must be a positive number.`, {
        path: `${path}.size`,
      });
    }
    if (
      descriptor.sha256 !== undefined &&
      (typeof descriptor.sha256 !== "string" ||
        !/^(?:sha256[:-])?[a-f\d]{64}$/i.test(descriptor.sha256))
    ) {
      fail("invalid_hash", `${path}.sha256 must be a SHA-256 hash.`, {
        path: `${path}.sha256`,
      });
    }
  }
};

const validateAssetCollection = ({ collection, resourceType, config }) => {
  const path = `repository.${resourceType}`;
  assertPlainObject(collection, path);
  assertAllowedKeys(collection, new Set(["items", "tree"]), path);
  assertPlainObject(collection.items, `${path}.items`);
  if (Object.keys(collection.items).length > MAX_RESOURCE_COUNT) {
    fail("too_many_resources", `${path} contains too many resources.`, {
      path,
    });
  }
  if (!Array.isArray(collection.tree)) {
    fail("invalid_tree", `${path}.tree must be an array.`, {
      path: `${path}.tree`,
    });
  }

  const seen = new Set();
  const visit = (nodes, depth) => {
    if (depth > MAX_TREE_DEPTH) {
      fail("tree_too_deep", `${path}.tree is nested too deeply.`, {
        path: `${path}.tree`,
      });
    }
    for (const node of nodes) {
      assertPlainObject(node, `${path}.tree[]`);
      assertAllowedKeys(node, new Set(["id", "children"]), `${path}.tree[]`);
      assertNonEmptyString(node.id, `${path}.tree[].id`);
      const item = collection.items[node.id];
      if (!item) {
        fail(
          "tree_item_missing",
          `${path}.tree references missing item '${node.id}'.`,
          { resourceId: node.id },
        );
      }
      if (seen.has(node.id)) {
        fail(
          "tree_duplicate",
          `${path}.tree contains duplicate item '${node.id}'.`,
          { resourceId: node.id },
        );
      }
      seen.add(node.id);
      if (node.children !== undefined) {
        if (!Array.isArray(node.children) || item.type !== "folder") {
          fail(
            "invalid_tree",
            `${path}.tree children must belong to a folder.`,
            { resourceId: node.id },
          );
        }
        visit(node.children, depth + 1);
      }
    }
  };
  visit(collection.tree, 1);

  for (const [itemId, item] of Object.entries(collection.items)) {
    const itemPath = `${path}.items.${itemId}`;
    assertPlainObject(item, itemPath);
    if (item.id !== itemId) {
      fail("item_id_mismatch", `${itemPath}.id must match its item key.`, {
        path: `${itemPath}.id`,
        resourceId: itemId,
      });
    }
    if (item.type !== "folder" && item.type !== config.itemType) {
      fail(
        "unsupported_resource",
        `${itemPath}.type is not supported in ${resourceType}.`,
        { path: `${itemPath}.type`, resourceId: itemId },
      );
    }
    if (!seen.has(itemId)) {
      fail("tree_item_missing", `${itemPath} must appear in ${path}.tree.`, {
        resourceId: itemId,
      });
    }
    if ((item.tagIds?.length ?? 0) > 0) {
      fail(
        "unsupported_tag_scope",
        "Asset package tags are not supported yet.",
        { resourceId: itemId },
      );
    }
    if (item.type === "character") {
      validateCharacterSpriteTags({ item, itemPath, resourceId: itemId });
    }
  }
};

// A v2 package's `dependencies`: the resources its picks use that its author
// did not pick, by type, each `{items}` without a tree or folders. The
// resource limit counts a type's picks and dependencies together.
const validateDependencyCollections = (manifest) => {
  const { dependencies } = manifest;
  assertPlainObject(dependencies, "package.dependencies");
  assertAllowedKeys(
    dependencies,
    new Set(ASSET_PACKAGE_RESOURCE_TYPES),
    "package.dependencies",
  );
  for (const [resourceType, collection] of Object.entries(dependencies)) {
    const path = `dependencies.${resourceType}`;
    const config = ASSET_PACKAGE_RESOURCE_CONFIG_BY_TYPE[resourceType];
    const pickedItems = manifest.repository[resourceType]?.items ?? {};
    assertPlainObject(collection, path);
    assertAllowedKeys(collection, new Set(["items"]), path);
    assertPlainObject(collection.items, `${path}.items`);
    if (
      Object.keys(collection.items).length + Object.keys(pickedItems).length >
      MAX_RESOURCE_COUNT
    ) {
      fail(
        "too_many_resources",
        `${resourceType} contains too many resources.`,
        {
          path,
        },
      );
    }
    for (const [itemId, item] of Object.entries(collection.items)) {
      const itemPath = `${path}.items.${itemId}`;
      assertPlainObject(item, itemPath);
      if (item.id !== itemId) {
        fail("item_id_mismatch", `${itemPath}.id must match its item key.`, {
          path: `${itemPath}.id`,
          resourceId: itemId,
        });
      }
      if (item.type !== config.itemType) {
        fail(
          "unsupported_resource",
          `${itemPath}.type is not supported in ${path}.`,
          { path: `${itemPath}.type`, resourceId: itemId },
        );
      }
      if (Object.hasOwn(pickedItems, itemId)) {
        fail(
          "duplicate_resource_id",
          `Resource id '${itemId}' is both picked and a dependency.`,
          { resourceId: itemId },
        );
      }
      if ((item.tagIds?.length ?? 0) > 0) {
        fail(
          "unsupported_tag_scope",
          "Asset package tags are not supported yet.",
          { resourceId: itemId },
        );
      }
      if (item.type === "character") {
        validateCharacterSpriteTags({ item, itemPath, resourceId: itemId });
      }
    }
  }
};

// A v2 package's links: the places in the author's story its jumps went to,
// each a section (with its scene's name) or a scene, and the layouts its
// actions open that it does not carry (with the layout's type).
const validateLinks = (manifest) => {
  const { links } = manifest;
  assertPlainObject(links, "package.links");
  assertAllowedKeys(links, new Set(["items"]), "package.links");
  assertPlainObject(links.items, "package.links.items");
  if (Object.keys(links.items).length > MAX_RESOURCE_COUNT) {
    fail("too_many_links", "The package has too many links.", {
      path: "package.links.items",
    });
  }
  for (const [linkId, link] of Object.entries(links.items)) {
    const path = `package.links.items.${linkId}`;
    assertPlainObject(link, path);
    assertAllowedKeys(link, LINK_KEYS, path);
    if (!LINK_KINDS.has(link.kind)) {
      fail(
        "invalid_package",
        `${path}.kind must be section, scene or layout.`,
        {
          path: `${path}.kind`,
        },
      );
    }
    for (const key of ["name", "sceneName", "layoutType"]) {
      assertOptionalString(link[key], `${path}.${key}`);
      if ((link[key]?.length ?? 0) > MAX_LINK_TEXT_LENGTH) {
        fail("invalid_package", `${path}.${key} is too long.`, {
          path: `${path}.${key}`,
        });
      }
    }
    const isResourceId = ASSET_PACKAGE_RESOURCE_TYPES.some(
      (resourceType) =>
        Object.hasOwn(manifest.repository[resourceType]?.items ?? {}, linkId) ||
        Object.hasOwn(
          manifest.dependencies?.[resourceType]?.items ?? {},
          linkId,
        ),
    );
    if (isResourceId) {
      fail(
        "duplicate_resource_id",
        `Link id '${linkId}' is also a resource id.`,
        { resourceId: linkId },
      );
    }
  }
};

// A jump into the story must go through one of the package's links, of the
// kind its field names; a jump to a line is not supported.
const assertStoryLinkReference = ({
  manifest,
  fieldName,
  value,
  resourceId,
}) => {
  const link = manifest.links?.items?.[value];
  if (!link || link.kind !== getAssetPackageStoryLinkKind(fieldName)) {
    fail(
      "project_reference_unsupported",
      `Project reference '${fieldName}' is not supported in asset packages.`,
      { resourceId },
    );
  }
};

// A layout an action that opens layouts opens, when the package does not
// carry it.
const isLayoutLinkReference = ({
  manifest,
  fieldName,
  parentFieldName,
  value,
}) =>
  isAssetPackageLayoutOpenReference({ fieldName, parentFieldName }) &&
  manifest.links?.items?.[value]?.kind === "layout";

const validateManifest = (manifest) => {
  assertPlainObject(manifest, "package");
  const v2 =
    manifest.schema === IMPORT_PACK_SCHEMA_V2 ||
    manifest.schema === IMPORT_PACK_SCHEMA_V3;
  if (!v2 && manifest.schema !== IMPORT_PACK_SCHEMA) {
    fail("unsupported_schema", "This package format is not supported.", {
      path: "schema",
    });
  }
  assertAllowedKeys(manifest, v2 ? ENVELOPE_KEYS_V2 : ENVELOPE_KEYS, "package");
  assertPlainObject(manifest.package, "package.package");
  assertAllowedKeys(manifest.package, PACKAGE_KEYS, "package.package");
  if (manifest.package.kind !== ASSET_PACKAGE_KIND) {
    fail("invalid_package_kind", "This is not a RouteVN asset package.", {
      path: "package.package.kind",
    });
  }
  for (const key of [
    "id",
    "name",
    "version",
    "description",
    "publisher",
    "source",
    "defaultFolderName",
  ]) {
    assertOptionalString(manifest.package[key], `package.package.${key}`);
  }
  assertPlainObject(manifest.repository, "package.repository");
  assertAllowedKeys(manifest.repository, REPOSITORY_KEYS, "package.repository");
  validateFileCollection(manifest.repository.files);

  let resourceCount = 0;
  for (const resourceType of ASSET_PACKAGE_RESOURCE_TYPES) {
    const collection = manifest.repository[resourceType];
    if (!collection) continue;
    const config = ASSET_PACKAGE_RESOURCE_CONFIG_BY_TYPE[resourceType];
    validateAssetCollection({ collection, resourceType, config });
    resourceCount += Object.values(collection.items).filter(
      (item) => item.type === config.itemType,
    ).length;
  }
  if (resourceCount === 0) {
    fail("no_matching_resources", "No matching resources were found.");
  }
  if (manifest.dependencies !== undefined) {
    validateDependencyCollections(manifest);
  }
  if (manifest.links !== undefined) {
    validateLinks(manifest);
  }
};

// Every resource item in both sections, the picks and their dependencies.
const listPackageItems = (manifest, resourceType) => [
  ...Object.values(manifest.repository[resourceType]?.items ?? {}),
  ...Object.values(manifest.dependencies?.[resourceType]?.items ?? {}),
];

const collectReferencedFiles = (manifest) => {
  const referencesByFileId = new Map();
  for (const resourceType of ASSET_PACKAGE_RESOURCE_TYPES) {
    for (const item of listPackageItems(manifest, resourceType)) {
      if (item.type === "folder") continue;
      visitAssetPackageReferences(item, ({ fieldName, kind, value }) => {
        if (kind === "project") {
          assertStoryLinkReference({
            manifest,
            fieldName,
            value,
            resourceId: item.id,
          });
          return;
        }
        if (kind !== "file") return;
        const validationKind = getAssetPackageFileValidationKind({
          resourceType,
          fieldName,
        });
        if (!validationKind) {
          fail(
            "file_owner_unsupported",
            `File reference '${fieldName}' is not supported for ${resourceType}.`,
            { resourceId: item.id },
          );
        }
        const validationKinds = referencesByFileId.get(value) ?? new Set();
        validationKinds.add(validationKind);
        referencesByFileId.set(value, validationKinds);
      });
    }
  }
  return referencesByFileId;
};

const assertFileMimeTypes = ({ descriptor, sourceId, validationKinds }) => {
  for (const validationKind of validationKinds) {
    if (
      !isAssetPackageFileMimeTypeAllowed({
        validationKind,
        mimeType: descriptor.mimeType,
      })
    ) {
      fail(
        "file_type_unsupported",
        `File '${sourceId}' has an unsupported type for ${validationKind} assets.`,
        { resourceId: sourceId },
      );
    }
  }
};

const rewriteMappedReferences = (
  value,
  { fileIdBySourceId, resourceIdBySourceId },
) =>
  mapAssetPackageReferences(value, ({ kind, value: referenceId }) => {
    if (kind === "file") {
      return fileIdBySourceId?.get(referenceId) ?? referenceId;
    }
    return resourceIdBySourceId?.get(referenceId) ?? referenceId;
  });

// The full-size preview the pack page shows when an asset is clicked; a sound
// plays its audio. Types without one reuse their grid preview, and a file the
// preview player cannot show is skipped instead of rejecting the package.
const getLargePreviewSourceId = ({ item, config, files }) => {
  const fields = config.largePreviewFileFields ?? config.previewFileFields;
  for (const field of fields) {
    const mimeType = files[item[field]]?.mimeType?.toLowerCase();
    if (
      PREVIEW_IMAGE_MIME_TYPES.has(mimeType) ||
      PREVIEW_VIDEO_MIME_TYPES.has(mimeType) ||
      isAssetPackageFileMimeTypeAllowed({ validationKind: "audio", mimeType })
    ) {
      return item[field];
    }
  }
  return undefined;
};

// A color previews as a swatch of its value. Only the #RRGGBB values a
// project's colors hold are kept, so package text never reaches a style.
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const getColorHex = (item) =>
  item.type === "color" &&
  typeof item.hex === "string" &&
  HEX_COLOR_PATTERN.test(item.hex)
    ? item.hex.toUpperCase()
    : undefined;

const getPreviewData = ({ item, config, files }) => {
  for (const field of config.previewFileFields) {
    const previewSourceId = item[field];
    if (!previewSourceId) continue;
    const descriptor = files[previewSourceId];
    if (!descriptor) {
      fail(
        "file_dependency_missing",
        `Preview media '${previewSourceId}' is missing.`,
        { resourceId: item.id },
      );
    }
    const mimeType = descriptor?.mimeType?.toLowerCase();
    if (
      !PREVIEW_IMAGE_MIME_TYPES.has(mimeType) &&
      !PREVIEW_VIDEO_MIME_TYPES.has(mimeType)
    ) {
      if (field === "fileId") continue;
      fail(
        "preview_type_unsupported",
        "A package preview must be a JPEG, PNG, WebP, MP4, or WebM file.",
        { resourceId: item.id },
      );
    }
    return {
      previewSourceId,
      previewKind: PREVIEW_VIDEO_MIME_TYPES.has(mimeType) ? "video" : "image",
      previewMimeType: mimeType,
    };
  }
  return {};
};

// A character's sprites, as its page in the asset store shows them, laid out
// as the images page is. `sections` groups them as the middle of the page
// does: those outside a folder first, then each folder's own, in the
// character's order. `explorerItems` is the folder tree on the left, sprites
// included. A card shows a sprite's thumbnail, or else its image, and the
// details its image.
const getCharacterSprites = ({ item, files }) => {
  const spriteItems = item.sprites?.items ?? {};
  const sections = [];
  const explorerItems = [];
  const visit = (nodes, folders) => {
    const section = {
      id: folders.at(-1)?.id,
      folderIds: folders.map((folder) => folder.id),
      folderNames: folders.map((folder) => folder.name),
      sprites: [],
    };
    sections.push(section);
    for (const node of nodes ?? []) {
      const sprite = spriteItems[node.id];
      const children = node.children ?? [];
      explorerItems.push({
        id: node.id,
        type: sprite.type,
        name: sprite.name,
        _level: folders.length,
        parentId: folders.at(-1)?.id,
        hasChildren: children.length > 0,
      });
      if (sprite.type === "folder") {
        visit(children, [...folders, { id: node.id, name: sprite.name }]);
        continue;
      }
      const file = files[sprite.fileId];
      section.sprites.push({
        id: node.id,
        name: sprite.name,
        description: sprite.description,
        previewSourceId: sprite.thumbnailFileId ?? sprite.fileId,
        largePreviewSourceId: sprite.fileId,
        fileType: sprite.fileType ?? file.mimeType,
        fileSize: sprite.fileSize ?? file.size,
        width: sprite.width,
        height: sprite.height,
      });
    }
  };
  visit(item.sprites?.tree, []);
  return {
    sections: sections.filter((section) => section.sprites.length > 0),
    explorerItems,
  };
};

// A character's card shows its avatar, or else its first sprite. Its page
// shows the avatar when it has no sprites.
const getCharacterPreviewData = ({ item, config, files }) => {
  const sprites = getCharacterSprites({ item, files });
  const spriteSections = sprites.sections;
  const previewData = getPreviewData({ item, config, files });
  const avatarSourceId = previewData.previewSourceId;
  if (avatarSourceId === undefined) {
    const firstSprite = spriteSections[0]?.sprites[0];
    if (firstSprite) {
      previewData.previewSourceId = firstSprite.previewSourceId;
      previewData.previewKind = "image";
      previewData.previewMimeType =
        files[firstSprite.previewSourceId].mimeType.toLowerCase();
    }
  }
  return {
    ...previewData,
    avatarSourceId,
    spriteSections,
    spriteExplorerItems: sprites.explorerItems,
    spriteCount: spriteSections.reduce(
      (count, section) => count + section.sprites.length,
      0,
    ),
  };
};

const deepFreeze = (value) => {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) {
    return value;
  }
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child);
  return value;
};

// A section jump takes its scene from its section, so a package may not give
// it a scene of its own, which could be another scene's.
const hasSceneBesideSection = (value) => {
  if (Array.isArray(value)) return value.some(hasSceneBesideSection);
  if (!value || typeof value !== "object") return false;
  if (typeof value.sectionId === "string" && value.sceneId !== undefined) {
    return true;
  }
  return Object.values(value).some(hasSceneBesideSection);
};

const collectResourceDependencySourceIds = ({
  data,
  entryByPackageSourceId,
  sourceId,
  manifest,
}) => {
  if (hasSceneBesideSection(data)) {
    fail(
      "project_reference_unsupported",
      "A section jump in an asset package cannot name a scene.",
      { resourceId: sourceId },
    );
  }
  const dependencySourceIds = new Set();
  visitAssetPackageReferences(data, (reference) => {
    const { fieldName, kind, required, value } = reference;
    if (kind === "project") {
      assertStoryLinkReference({
        manifest,
        fieldName,
        value,
        resourceId: sourceId,
      });
      return;
    }
    if (kind !== "resource") {
      return;
    }
    if (isLayoutLinkReference({ manifest, ...reference })) {
      return;
    }
    const dependency = entryByPackageSourceId.get(value);
    if (!dependency) {
      if (required) {
        fail(
          "resource_dependency_missing",
          `Referenced resource '${value}' is missing.`,
          { resourceId: sourceId },
        );
      }
      return;
    }
    if (dependency.sourceId !== sourceId) {
      dependencySourceIds.add(dependency.sourceId);
    }
  });
  return [...dependencySourceIds];
};

// The links a resource jumps through or opens.
const collectResourceLinkIds = ({ data, manifest }) => {
  const linkIds = new Set();
  visitAssetPackageReferences(data, (reference) => {
    if (
      reference.kind === "project" ||
      isLayoutLinkReference({ manifest, ...reference })
    ) {
      linkIds.add(reference.value);
    }
  });
  return [...linkIds];
};

const collectResourceFileDestinationIds = (data) => {
  const fileDestinationIds = new Set();
  visitAssetPackageReferences(data, ({ kind, value }) => {
    if (kind === "file") fileDestinationIds.add(value);
  });
  return [...fileDestinationIds];
};

const orderEntriesByDependencies = (entries) => {
  const pending = [...entries];
  const ordered = [];
  const includedSourceIds = new Set();
  const availableSourceIds = new Set(entries.map((entry) => entry.sourceId));
  while (pending.length > 0) {
    const readyIndex = pending.findIndex((entry) => {
      if (
        entry.parentSourceId &&
        !includedSourceIds.has(entry.parentSourceId)
      ) {
        return false;
      }
      return entry.dependencySourceIds.every(
        (dependencySourceId) =>
          !availableSourceIds.has(dependencySourceId) ||
          includedSourceIds.has(dependencySourceId),
      );
    });
    if (readyIndex === -1) {
      fail(
        "cyclic_resource_dependency",
        "The asset package contains a cyclic resource dependency.",
      );
    }
    const [entry] = pending.splice(readyIndex, 1);
    ordered.push(entry);
    includedSourceIds.add(entry.sourceId);
  }
  return ordered;
};

const createReviewSections = ({ manifest, resources }) => {
  const resourceSourceIds = new Set(
    resources.map((resource) => resource.sourceId),
  );
  const sections = [];

  for (const resourceType of Object.keys(manifest.repository)) {
    const collection = manifest.repository[resourceType];
    if (!ASSET_PACKAGE_RESOURCE_CONFIG_BY_TYPE[resourceType] || !collection) {
      continue;
    }

    const createReviewItems = (nodes, depth, parentSourceId) => {
      const reviewItems = [];
      let pendingResourceSourceIds = [];
      const flushResources = () => {
        if (pendingResourceSourceIds.length === 0) return;
        const resourceGroup = {
          kind: "resources",
          sourceIds: pendingResourceSourceIds,
          depth,
        };
        if (parentSourceId) resourceGroup.parentSourceId = parentSourceId;
        reviewItems.push(resourceGroup);
        pendingResourceSourceIds = [];
      };

      for (const node of nodes) {
        const item = collection.items[node.id];
        const sourceId = `${resourceType}:${node.id}`;
        if (item.type !== "folder") {
          if (resourceSourceIds.has(sourceId)) {
            pendingResourceSourceIds.push(sourceId);
          }
          continue;
        }

        flushResources();
        const childItems = createReviewItems(
          node.children ?? [],
          depth + 1,
          sourceId,
        );
        if (childItems.length === 0) continue;
        const folderGroup = {
          kind: "folder",
          sourceId,
          name: item.name,
          depth,
        };
        if (parentSourceId) folderGroup.parentSourceId = parentSourceId;
        reviewItems.push(folderGroup);
        reviewItems.push(...childItems);
      }
      flushResources();
      return reviewItems;
    };

    const items = createReviewItems(collection.tree, 0, undefined);
    if (items.length > 0) sections.push({ resourceType, items });
  }

  return sections;
};

// The names of a collection's top-level folders, compared without case.
const collectTopLevelFolderNames = (collection, takenNames = new Set()) => {
  for (const node of collection?.tree ?? []) {
    const item = collection.items?.[node.id];
    if (item?.type === "folder" && typeof item.name === "string") {
      takenNames.add(item.name.trim().toLocaleLowerCase());
    }
  }
  return takenNames;
};

const numberFolderName = (baseName, takenNames) => {
  let name = baseName;
  for (let number = 2; takenNames.has(name.toLocaleLowerCase()); number += 1) {
    name = `${baseName} ${number}`;
  }
  return name;
};

// The top-level folder a type's dependencies go into: the pack's name,
// numbered when the project or the pack already has a top-level folder by
// that name in that type.
const getDependencyFolderName = ({
  baseName,
  resourceType,
  repositoryState,
  manifest,
}) => {
  const takenNames = collectTopLevelFolderNames(
    repositoryState?.[resourceType],
  );
  collectTopLevelFolderNames(manifest.repository[resourceType], takenNames);
  return numberFolderName(baseName, takenNames);
};

// Names the dependency folders an import brings against the project as it is
// when the import runs, so a folder the project gained after the review
// opened still moves them to the next number. The top-level folders the same
// import brings count as taken too.
export const nameDependencyFolders = ({ entries, baseName, repositoryState }) =>
  entries.map((entry) => {
    if (!entry.dependency || !entry.folder) return entry;
    const takenNames = collectTopLevelFolderNames(
      repositoryState?.[entry.resourceType],
    );
    for (const other of entries) {
      if (
        other.resourceType === entry.resourceType &&
        other.folder &&
        !other.dependency &&
        !other.parentDestinationId
      ) {
        takenNames.add(other.data.name.trim().toLocaleLowerCase());
      }
    }
    const data = structuredClone(entry.data);
    data.name = numberFolderName(baseName, takenNames);
    return { ...entry, data };
  });

// For the review, a pick needs the picks it uses, directly or through
// dependencies; the dependencies it reaches come along when it is imported.
const linkPickDependencies = (resources) => {
  const resourceBySourceId = new Map(
    resources.map((resource) => [resource.sourceId, resource]),
  );
  for (const pick of resources.filter((resource) => !resource.dependency)) {
    const pickSourceIds = new Set();
    const dependencySourceIds = new Set();
    const pending = [...pick.dependencySourceIds];
    while (pending.length > 0) {
      const sourceId = pending.pop();
      const resource = resourceBySourceId.get(sourceId);
      if (!resource) continue;
      if (!resource.dependency) {
        pickSourceIds.add(sourceId);
        continue;
      }
      if (dependencySourceIds.has(sourceId)) continue;
      dependencySourceIds.add(sourceId);
      pending.push(...resource.dependencySourceIds);
    }
    // The dependencies the pick uses itself, from which the importer's
    // replacements are followed.
    pick.directPackageDependencySourceIds = pick.dependencySourceIds.filter(
      (sourceId) => resourceBySourceId.get(sourceId)?.dependency,
    );
    pick.dependencySourceIds = [...pickSourceIds];
    pick.packageDependencySourceIds = [...dependencySourceIds];
  }
};

export const createAssetImportPlan = ({
  manifest,
  manifestUrl,
  projectId,
  repositoryState,
  createId,
  dependencyFolderName,
  fallbackDependencyFolderName,
} = {}) => {
  validateManifest(manifest);
  const planId = createId();
  const referencedFiles = collectReferencedFiles(manifest);
  const destinationFileIdBySourceId = new Map();
  const files = [];
  let knownDownloadBytes = 0;
  let hasUnknownDownloadSize = false;
  for (const [sourceId, validationKinds] of referencedFiles) {
    const descriptor = manifest.repository.files.items[sourceId];
    if (!descriptor) {
      fail(
        "file_dependency_missing",
        `Referenced file '${sourceId}' is missing.`,
        { resourceId: sourceId },
      );
    }
    assertFileMimeTypes({ descriptor, sourceId, validationKinds });
    const destinationId = createId();
    destinationFileIdBySourceId.set(sourceId, destinationId);
    files.push({
      sourceId,
      destinationId,
      commandId: createId(),
      descriptor: structuredClone(descriptor),
      validationKinds: [...validationKinds],
    });
    if (Number.isFinite(descriptor.size)) knownDownloadBytes += descriptor.size;
    else hasUnknownDownloadSize = true;
  }

  const entries = [];
  const entryByPackageSourceId = new Map();
  const dependencyFolderBaseName =
    [
      dependencyFolderName,
      manifest.package.defaultFolderName,
      manifest.package.name,
      fallbackDependencyFolderName,
    ]
      .find((name) => typeof name === "string" && name.trim())
      ?.trim() ?? "Asset pack";
  for (const config of ASSET_PACKAGE_IMPORT_CONFIGS) {
    const { resourceType } = config;
    const collection = manifest.repository[resourceType];
    const visit = (nodes, parentEntry) => {
      nodes.forEach((node, index) => {
        const item = collection.items[node.id];
        const sourceId = `${resourceType}:${node.id}`;
        const destinationId = createId();
        const entry = {
          sourceId,
          packageSourceId: node.id,
          destinationId,
          commandId: createId(),
          resourceType,
          parentSourceId: parentEntry?.sourceId,
          parentDestinationId: parentEntry?.destinationId,
          index,
          folder: item.type === "folder",
          item,
          config,
        };
        entries.push(entry);
        if (entry.folder) {
          visit(node.children ?? [], entry);
          return;
        }
        if (entryByPackageSourceId.has(node.id)) {
          fail(
            "duplicate_resource_id",
            `Resource id '${node.id}' is used by more than one resource type.`,
            { resourceId: node.id },
          );
        }
        entryByPackageSourceId.set(node.id, entry);
      });
    };
    if (collection) visit(collection.tree, undefined);

    // Dependencies go into a folder of their own, after the pack's own
    // top-level folders and resources.
    const dependencyItems = manifest.dependencies?.[resourceType]?.items ?? {};
    const dependencyIds = Object.keys(dependencyItems);
    if (dependencyIds.length === 0) continue;
    const folderEntry = {
      sourceId: `dependencies:${resourceType}`,
      destinationId: createId(),
      commandId: createId(),
      resourceType,
      index: collection?.tree.length ?? 0,
      folder: true,
      dependency: true,
      item: {
        type: "folder",
        name: getDependencyFolderName({
          baseName: dependencyFolderBaseName,
          resourceType,
          repositoryState,
          manifest,
        }),
      },
      config,
    };
    entries.push(folderEntry);
    dependencyIds.forEach((itemId, index) => {
      if (entryByPackageSourceId.has(itemId)) {
        fail(
          "duplicate_resource_id",
          `Resource id '${itemId}' is used by more than one resource type.`,
          { resourceId: itemId },
        );
      }
      const entry = {
        sourceId: `${resourceType}:${itemId}`,
        packageSourceId: itemId,
        destinationId: createId(),
        commandId: createId(),
        resourceType,
        parentSourceId: folderEntry.sourceId,
        parentDestinationId: folderEntry.destinationId,
        index,
        folder: false,
        dependency: true,
        item: dependencyItems[itemId],
        config,
      };
      entries.push(entry);
      entryByPackageSourceId.set(itemId, entry);
    });
  }

  const destinationResourceIdBySourceId = new Map(
    [...entryByPackageSourceId.entries()].map(([sourceId, entry]) => [
      sourceId,
      entry.destinationId,
    ]),
  );
  const preparedEntries = entries.map((entry) => {
    const sourceData = createResourceData(entry.item);
    const dependencySourceIds = entry.folder
      ? []
      : collectResourceDependencySourceIds({
          data: sourceData,
          entryByPackageSourceId,
          sourceId: entry.sourceId,
          manifest,
        });
    const data = rewriteMappedReferences(sourceData, {
      fileIdBySourceId: destinationFileIdBySourceId,
      resourceIdBySourceId: destinationResourceIdBySourceId,
    });
    validateResourcePayload({
      config: entry.config,
      data,
      destinationId: entry.destinationId,
      resourceId: entry.packageSourceId,
    });
    const preparedEntry = {
      sourceId: entry.sourceId,
      packageSourceId: entry.packageSourceId,
      destinationId: entry.destinationId,
      commandId: entry.commandId,
      resourceType: entry.resourceType,
      parentSourceId: entry.parentSourceId,
      parentDestinationId: entry.parentDestinationId,
      index: entry.index,
      folder: entry.folder,
      ...(entry.dependency ? { dependency: true } : {}),
      dependencySourceIds,
      fileDestinationIds: entry.folder
        ? []
        : collectResourceFileDestinationIds(data),
      linkIds: entry.folder ? [] : collectResourceLinkIds({ data, manifest }),
      data,
    };
    const characterSpriteTags =
      entry.item.type === "character"
        ? createCharacterSpriteTags({ item: entry.item, createId })
        : undefined;
    if (characterSpriteTags) {
      validateCharacterSpriteTagPayloads({
        characterSpriteTags,
        destinationId: entry.destinationId,
        resourceId: entry.packageSourceId,
      });
      preparedEntry.characterSpriteTags = characterSpriteTags;
    }
    return preparedEntry;
  });
  const orderedEntries = orderEntriesByDependencies(preparedEntries);
  const resources = [];
  const warnings = [];
  for (const entry of orderedEntries) {
    if (entry.folder) continue;
    const config = ASSET_PACKAGE_RESOURCE_CONFIG_BY_TYPE[entry.resourceType];
    const item = (
      entry.dependency ? manifest.dependencies : manifest.repository
    )[entry.resourceType].items[entry.packageSourceId];
    const previewOptions = {
      item,
      config,
      files: manifest.repository.files.items,
    };
    const resource = {
      ...entry,
      type: config.itemType,
      name: item.name,
      description: item.description ?? "",
      ...(item.type === "character"
        ? getCharacterPreviewData(previewOptions)
        : getPreviewData(previewOptions)),
    };
    resource.largePreviewSourceId = getLargePreviewSourceId({
      item,
      config,
      files: manifest.repository.files.items,
    });
    const colorHex = getColorHex(item);
    if (colorHex) resource.colorHex = colorHex;
    resources.push(resource);
    // Dependencies go into their own folder, so a name they share with the
    // project's resources is expected.
    if (entry.dependency) continue;
    const hasNameConflict = Object.values(
      repositoryState?.[entry.resourceType]?.items ?? {},
    ).some(
      (existingItem) =>
        existingItem?.type === config.itemType &&
        existingItem.name?.trim().toLocaleLowerCase() ===
          item.name.trim().toLocaleLowerCase(),
    );
    if (hasNameConflict) {
      warnings.push({
        code: "name_conflict",
        resourceId: entry.sourceId,
        message: `A ${config.itemType} named '${item.name}' already exists. A new copy will be created.`,
      });
    }
  }

  linkPickDependencies(resources);
  const picks = resources.filter((resource) => !resource.dependency);
  const dependencies = resources.filter((resource) => resource.dependency);
  const usedDependencySourceIds = new Set(
    picks.flatMap((pick) => pick.packageDependencySourceIds),
  );
  const unusedDependency = dependencies.find(
    (dependency) => !usedDependencySourceIds.has(dependency.sourceId),
  );
  if (unusedDependency) {
    fail(
      "unused_dependency",
      `Dependency '${unusedDependency.packageSourceId}' is not used by any resource in the package.`,
      { resourceId: unusedDependency.packageSourceId },
    );
  }

  const previewFiles = [
    ...new Set(
      resources
        .flatMap((resource) => [
          resource.previewSourceId,
          resource.largePreviewSourceId,
          ...(resource.spriteSections ?? []).flatMap((section) =>
            section.sprites.flatMap((sprite) => [
              sprite.previewSourceId,
              sprite.largePreviewSourceId,
            ]),
          ),
        ])
        .filter(Boolean),
    ),
  ].map((sourceId) => ({
    sourceId,
    descriptor: structuredClone(manifest.repository.files.items[sourceId]),
  }));
  const reviewSections = createReviewSections({ manifest, resources: picks });
  // The links some resource jumps through or opens, in the package's order.
  const usedLinkIds = new Set(
    resources.flatMap((resource) => resource.linkIds),
  );
  const links = Object.entries(manifest.links?.items ?? {})
    .filter(([linkId]) => usedLinkIds.has(linkId))
    .map(([linkId, link]) => ({
      id: linkId,
      kind: link.kind,
      name: link.name ?? "",
      ...(link.sceneName === undefined ? {} : { sceneName: link.sceneName }),
      ...(link.layoutType === undefined ? {} : { layoutType: link.layoutType }),
    }));

  return deepFreeze({
    planId,
    manifestUrl,
    projectId,
    dependencyFolderBaseName,
    package: structuredClone(manifest.package),
    entries: orderedEntries,
    resources: picks,
    dependencies,
    links,
    reviewSections,
    files,
    previewFiles,
    warnings,
    knownDownloadBytes,
    hasUnknownDownloadSize,
  });
};

// The importer's choice that keeps a dependency's own copy from the package,
// as opposed to one of the project's resources.
export const USE_PACK_DEPENDENCY = "pack";

// `resourceIdMap` points references at the project's resources that replace
// dependencies. `linkTargets` gives each link the section, scene or layout
// the importer chose; a jump or open action through a link left unset is removed. Each
// resource is checked again once its links are set, before it is imported.
// A character that replaces one of the package's keeps only the sprites
// previews pick of it that it has, from `repositoryState`.
export const rewriteAssetImportPlanReferences = ({
  resources,
  resourceNames = {},
  resourceDescriptions = {},
  fileIdMap = new Map(),
  resourceIdMap = new Map(),
  linkTargets = {},
  repositoryState,
} = {}) => {
  const replacementIds = new Set(resourceIdMap.values());
  const isKeptCharacterSprite = (characterId, spriteId) =>
    !replacementIds.has(characterId) ||
    isAssetPackageCharacterSprite(
      repositoryState?.characters?.items?.[characterId],
      spriteId,
    );
  return resources.map((resource) => {
    const linkIds = new Set(resource.linkIds ?? []);
    const linkedData = keepAssetPackageCharacterSprites(
      mapAssetPackageLinks(
        rewriteMappedReferences(resource.data, {
          fileIdBySourceId: fileIdMap,
          resourceIdBySourceId: resourceIdMap,
        }),
        (value) => (linkIds.has(value) ? linkTargets[value] : value),
      ),
      isKeptCharacterSprite,
    );
    const data = upgradeResetStoryActions(linkedData, {
      resolveSceneId: (sectionId) =>
        findSceneIdBySectionId(repositoryState?.scenes, sectionId),
    });
    if (resourceNames[resource.sourceId] !== undefined) {
      data.name = resourceNames[resource.sourceId].trim();
    }
    if (resourceDescriptions[resource.sourceId] !== undefined) {
      data.description = resourceDescriptions[resource.sourceId].trim();
    }
    validateResourcePayload({
      config: ASSET_PACKAGE_RESOURCE_CONFIG_BY_TYPE[resource.resourceType],
      data,
      destinationId: resource.destinationId,
      resourceId: resource.packageSourceId,
    });
    return { ...resource, data };
  });
};
