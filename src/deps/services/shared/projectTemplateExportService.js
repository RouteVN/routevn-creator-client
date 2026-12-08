import { SCHEMA_VERSION } from "@routevn/creator-model";
import { computeSha256 } from "../../clients/sha256.js";
import {
  checkProjectTemplateFileSize,
  checkProjectTemplateRepository,
  checkProjectTemplateTotalSize,
  createProjectTemplateManifest,
  createProjectTemplateRepository,
  encodeProjectTemplateManifest,
  PROJECT_TEMPLATE_MANIFEST_ENTRY,
} from "../../../internal/projectTemplatePackage.js";
import {
  createZipBundle,
  getPackageFilePath,
  readProjectFile,
  withFolderEntries,
} from "./assetPackageExportService.js";

// Exports the open project as a project template package: its current state
// and the files that state uses, without its history. See
// `projectTemplatePackage.js` for the package and its limits.

// A file's record as the package lists it: what its bytes are, read from them.
const createFileRecord = (record, { size, sha256 }) => {
  const fileRecord = { id: record.id };
  if (record.type !== undefined) fileRecord.type = record.type;
  fileRecord.mimeType = record.mimeType;
  fileRecord.size = size;
  fileRecord.sha256 = sha256;
  return fileRecord;
};

// The package's entries: the manifest, listing each file of `repository` as
// `digests` (`{ size, sha256 }` by ID) describe its bytes, then each file as
// `files/<id>`, its entry from `createFileEntry(name, fileId)`.
const createPackageEntries = ({
  repository,
  creatorModelSchema,
  name,
  description,
  digests,
  createFileEntry,
}) => {
  const exported = structuredClone(repository);
  const fileIds = Object.keys(repository.files.items);
  for (const fileId of fileIds) {
    exported.files.items[fileId] = createFileRecord(
      repository.files.items[fileId],
      digests.get(fileId),
    );
  }
  const manifestBytes = encodeProjectTemplateManifest(
    createProjectTemplateManifest({
      repository: exported,
      creatorModelSchema,
      name,
      description,
    }),
  );
  const entries = [
    { name: PROJECT_TEMPLATE_MANIFEST_ENTRY, bytes: manifestBytes },
  ];
  for (const fileId of fileIds) {
    entries.push(createFileEntry(getPackageFilePath(fileId), fileId));
  }
  return withFolderEntries(entries);
};

/**
 * The whole state of the open project's `repository`. Its state holds the
 * lines of the scene being edited only, so every scene's lines are loaded
 * with it.
 */
export const readProjectStateWithAllScenes = async (repository) => {
  const state = repository.getState();
  const sceneIds = Object.entries(state.scenes?.items ?? {})
    .filter(([, scene]) => scene?.type !== "folder")
    .map(([sceneId]) => sceneId);
  if (sceneIds.length === 0) return state;
  return repository.getContextState({ sceneIds });
};

export const createProjectTemplateExportService = ({
  getFileContent,
  getRepository,
  digestProjectFiles,
  fetchImpl = globalThis.fetch,
  cryptoImpl = globalThis.crypto,
  creatorModelSchema = SCHEMA_VERSION,
}) => {
  const service = {
    /**
     * The open project's state as a template carries it, checked against the
     * package's limits from what the project records of its files. Throws a
     * `ProjectTemplateExportError` when it cannot be a template, before any
     * file is read.
     */
    async prepareProjectTemplate({ name, description } = {}) {
      const repository = createProjectTemplateRepository(
        await readProjectStateWithAllScenes(getRepository()),
      );
      checkProjectTemplateRepository(repository);
      encodeProjectTemplateManifest(
        createProjectTemplateManifest({
          repository,
          creatorModelSchema,
          name,
          description,
        }),
      );
      return { repository };
    },

    /**
     * The package ZIP of `repository`, from `prepareProjectTemplate`: every
     * file read, its size and SHA-256 taken from its bytes, and each entry
     * stored uncompressed. `onProgress({current, total})` follows the bytes
     * read.
     */
    async createProjectTemplateBundle({
      repository,
      name,
      description,
      onProgress,
    }) {
      const records = Object.values(repository.files.items);
      const total = records.reduce((sum, record) => sum + record.size, 0);
      const bytesById = new Map();
      // A file's bytes can differ from what the project recorded of them, so
      // the limits are checked again as they are read.
      let current = 0;
      onProgress?.({ current, total });
      for (const record of records) {
        const bytes = new Uint8Array(
          await readProjectFile({
            fileId: record.id,
            getFileContent,
            fetchImpl,
          }),
        );
        checkProjectTemplateFileSize(bytes.byteLength);
        current += bytes.byteLength;
        checkProjectTemplateTotalSize(current);
        bytesById.set(record.id, bytes);
        onProgress?.({ current: Math.min(current, total), total });
      }

      const digests = new Map();
      for (const [fileId, bytes] of bytesById) {
        digests.set(fileId, {
          size: bytes.byteLength,
          sha256: await computeSha256(bytes, cryptoImpl),
        });
      }
      return createZipBundle({
        entries: createPackageEntries({
          repository,
          creatorModelSchema,
          name,
          description,
          digests,
          createFileEntry: (name, fileId) => ({
            name,
            bytes: bytesById.get(fileId),
          }),
        }),
      });
    },

    /**
     * The entries of the open project's template ZIP, as Export as template
     * saves it, for a ZIP written elsewhere: each file is listed by ID, and
     * its size and SHA-256 come from `digestProjectFiles`, which reads it
     * from disk. `onProgress` goes to `digestProjectFiles`. Throws a
     * `ProjectTemplateExportError` as `prepareProjectTemplate` does, or for a
     * file whose bytes break the limits.
     */
    async createOpenProjectTemplateEntries({ name, description, onProgress }) {
      const { repository } = await service.prepareProjectTemplate({
        name,
        description,
      });
      const fileIds = Object.keys(repository.files.items);
      const fileDigests = await digestProjectFiles({ fileIds, onProgress });
      const digests = new Map();
      let total = 0;
      fileIds.forEach((fileId, index) => {
        const { sizeBytes, sha256 } = fileDigests[index];
        checkProjectTemplateFileSize(sizeBytes);
        total += sizeBytes;
        checkProjectTemplateTotalSize(total);
        digests.set(fileId, { size: sizeBytes, sha256 });
      });
      return createPackageEntries({
        repository,
        creatorModelSchema,
        name,
        description,
        digests,
        createFileEntry: (name, fileId) => ({ name, fileId }),
      });
    },
  };
  return service;
};
