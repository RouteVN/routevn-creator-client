import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  detectFileType: vi.fn(),
  getImageDimensions: vi.fn(),
  extractImageThumbnail: vi.fn(),
  getVideoDimensions: vi.fn(),
  extractVideoThumbnail: vi.fn(),
  extractWaveformDataFromArrayBuffer: vi.fn(),
}));

vi.mock("../../src/deps/clients/web/fileProcessors.js", () => ({
  detectFileType: mocked.detectFileType,
  getImageDimensions: mocked.getImageDimensions,
  extractImageThumbnail: mocked.extractImageThumbnail,
  getVideoDimensions: mocked.getVideoDimensions,
  extractWaveformDataFromArrayBuffer: mocked.extractWaveformDataFromArrayBuffer,
  extractVideoThumbnail: mocked.extractVideoThumbnail,
}));

vi.mock(
  "../../src/deps/clients/web/imageTexture.js",
  async (importOriginal) => ({
    ...(await importOriginal()),
    getMaxTextureSize: () => 4096,
  }),
);

import { createProjectAssetService } from "../../src/deps/services/shared/projectAssetService.js";

const ascii = (text) => Array.from(text, (char) => char.charCodeAt(0));
const wavBytes = new Uint8Array([
  ...ascii("RIFF"),
  0,
  0,
  0,
  0,
  ...ascii("WAVE"),
]);
const oggBytes = new Uint8Array([...ascii("OggS"), 0, 2]);

describe("projectAssetService", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps observed file URLs alive until unsubscribe and reports unavailable images", async () => {
    const revoke = vi.fn();
    const getFileContent = vi.fn(async ({ fileId }) => {
      if (fileId === "missing") throw new Error("Missing file");
      return { url: "blob:avatar", revoke };
    });
    const service = createProjectAssetService({
      fileAdapter: { getFileContent },
    });
    let subscription;
    const result = await new Promise((resolve) => {
      subscription = service
        .observeFileUrls(["avatar", "avatar", "missing"])
        .subscribe(resolve);
    });
    expect(result).toEqual({
      urls: { avatar: "blob:avatar" },
      failedFileIds: ["missing"],
    });
    expect(getFileContent).toHaveBeenCalledTimes(2);
    expect(revoke).not.toHaveBeenCalled();
    subscription.unsubscribe();
    expect(revoke).toHaveBeenCalledTimes(1);
  });

  it("releases file URLs that finish loading after the view has closed", async () => {
    const revoke = vi.fn();
    let resolveContent;
    const content = new Promise((resolve) => {
      resolveContent = resolve;
    });
    const service = createProjectAssetService({
      fileAdapter: { getFileContent: () => content },
    });
    const onNext = vi.fn();
    const subscription = service.observeFileUrls(["avatar"]).subscribe(onNext);
    subscription.unsubscribe();
    resolveContent({ url: "blob:avatar", revoke });
    await vi.waitFor(() => expect(revoke).toHaveBeenCalledTimes(1));
    expect(onNext).not.toHaveBeenCalled();
  });

  it.each(["tone.mp3", "tone-opus.ogg", "tone-vorbis.ogg"])(
    "accepts packaged %s from its first bytes without decoding it",
    async (name) => {
      const AudioContext = vi.fn();
      vi.stubGlobal("window", { AudioContext });
      const service = createProjectAssetService({});
      const bytes = await readFile(
        new URL("../fixtures/audio/" + name, import.meta.url),
      );
      mocked.extractWaveformDataFromArrayBuffer.mockClear();
      // The header alone passes: nothing after it is read or decoded.
      await service.validateResourceImportFile({
        file: new File([bytes.subarray(0, 16)], name),
        validationKind: "audio",
      });
      expect(mocked.extractWaveformDataFromArrayBuffer).not.toHaveBeenCalled();
      expect(AudioContext).not.toHaveBeenCalled();
    },
  );

  it("accepts packaged WAV bytes without the device decoder and keeps them intact", async () => {
    const AudioContext = vi.fn();
    vi.stubGlobal("window", { AudioContext });
    const service = createProjectAssetService({});
    const bytes = wavBytes.slice();
    await service.validateResourceImportFile({
      bytes,
      validationKind: "audio",
    });
    expect(AudioContext).not.toHaveBeenCalled();
    expect(bytes).toEqual(wavBytes);
  });

  it.each([
    ["an HTML error page", ascii("<!doctype html>")],
    ["a PNG image", [0x89, ...ascii("PNG"), 13, 10, 26, 10]],
    ["AAC audio", [0xff, 0xf1, 0x50, 0x80]],
    ["empty", []],
  ])("rejects packaged audio that is %s", async (_, header) => {
    const service = createProjectAssetService({});
    await expect(
      service.validateResourceImportFile({
        bytes: new Uint8Array(header),
        validationKind: "audio",
      }),
    ).rejects.toThrow("Unsupported package audio.");
  });

  it("stores only the entry when its bytes are a view into a larger archive", async () => {
    const storeFile = vi.fn(async () => ({ fileId: "audio-file" }));
    const service = createProjectAssetService({ fileAdapter: { storeFile } });
    const bytes = new Uint8Array([0, 1, 2, 3, 4]).subarray(1, 4);
    const file = new File([bytes], "Sample.mp3", { type: "audio/mpeg" });
    await service.stageResourceImportFile({
      file,
      bytes,
      fileId: "audio-file",
      planId: "one",
      projectId: "project-one",
    });
    expect([...new Uint8Array(storeFile.mock.calls[0][0].bytes)]).toEqual([
      1, 2, 3,
    ]);
  });

  it("uploads audio and its waveform with valid hashes without Web Crypto", async () => {
    vi.stubGlobal("crypto", {});
    mocked.detectFileType.mockReturnValue("audio");
    mocked.extractWaveformDataFromArrayBuffer.mockResolvedValue({
      duration: 1,
      amplitudes: [0, 0.5, 1],
    });
    const storedFiles = [];
    const service = createProjectAssetService({
      idGenerator: () => "generated-id",
      fileAdapter: {
        continueOnUploadError: false,
        storeFile: async ({ file, bytes }) => {
          storedFiles.push({ file, bytes });
          return { fileId: `file-${storedFiles.length}` };
        },
      },
    });

    const [result] = await service.uploadFiles([
      new File([wavBytes], "Sound One.wav", { type: "audio/wav" }),
    ]);

    expect(result).toMatchObject({
      success: true,
      type: "audio",
      fileId: "file-1",
      waveformDataFileId: "file-2",
      duration: 1,
    });
    expect(result.fileRecords).toHaveLength(2);
    for (const [index, { file, bytes }] of storedFiles.entries()) {
      expect(result.fileRecords[index]).toEqual({
        id: `file-${index + 1}`,
        mimeType: file.type,
        size: file.size,
        sha256: createHash("sha256")
          .update(new Uint8Array(bytes))
          .digest("hex"),
      });
    }
    expect(JSON.parse(await storedFiles[1].file.text()).amplitudes).toEqual([
      0, 128, 255,
    ]);
  });

  it("stores the detected audio type when the picker reports a generic type", async () => {
    mocked.detectFileType.mockReturnValue("audio");
    mocked.extractWaveformDataFromArrayBuffer.mockResolvedValue(undefined);
    const storedFiles = [];
    const service = createProjectAssetService({
      fileAdapter: {
        storeFile: async ({ file }) => {
          storedFiles.push(file);
          return { fileId: `file-${storedFiles.length}` };
        },
      },
    });

    const [result] = await service.uploadFiles([
      new File([oggBytes], "Sound One.ogg", {
        type: "application/octet-stream",
      }),
    ]);

    expect(storedFiles[0].type).toBe("audio/ogg");
    expect(result.fileRecords).toEqual([
      expect.objectContaining({ id: "file-1", mimeType: "audio/ogg" }),
    ]);
  });

  it("accepts decodable audio without a known signature by its extension", async () => {
    mocked.detectFileType.mockReturnValue("audio");
    mocked.extractWaveformDataFromArrayBuffer.mockResolvedValue(undefined);
    const storedFiles = [];
    const service = createProjectAssetService({
      fileAdapter: {
        storeFile: async ({ file }) => {
          storedFiles.push(file);
          return { fileId: `file-${storedFiles.length}` };
        },
      },
    });

    const [result] = await service.uploadFiles([
      new File([new Uint8Array([0, 0, 0, 0xff, 0xfb])], "Sound One.mp3", {
        type: "application/octet-stream",
      }),
    ]);

    expect(storedFiles[0].type).toBe("audio/mpeg");
    expect(result.fileRecords).toEqual([
      expect.objectContaining({ id: "file-1", mimeType: "audio/mpeg" }),
    ]);
  });

  it("rejects audio uploads that cannot be decoded before storing them", async () => {
    mocked.detectFileType.mockReturnValue("audio");
    const decodeError = new Error("Failed to decode audio file");
    mocked.extractWaveformDataFromArrayBuffer.mockRejectedValueOnce(
      decodeError,
    );
    const storeFile = vi.fn();
    const service = createProjectAssetService({ fileAdapter: { storeFile } });

    await expect(
      service.uploadFiles([
        new File([oggBytes], "Sound One.ogg", { type: "audio/ogg" }),
      ]),
    ).rejects.toMatchObject({
      code: "unsupported_audio_format",
      cause: decodeError,
    });
    expect(storeFile).not.toHaveBeenCalled();
  });

  it("can skip thumbnail generation for image uploads through the shared upload path", async () => {
    let storedCount = 0;
    const storeFile = vi.fn(async () => {
      storedCount += 1;
      return { fileId: `file-${storedCount}` };
    });
    mocked.detectFileType.mockReturnValue("image");
    mocked.getImageDimensions.mockResolvedValue({
      width: 320,
      height: 240,
    });
    mocked.extractImageThumbnail.mockResolvedValue({
      blob: new Blob(["thumb"], { type: "image/webp" }),
    });

    const service = createProjectAssetService({
      idGenerator: () => "generated-id",
      fileAdapter: {
        storeFile,
        getFileContent: vi.fn(),
        getFileByProjectId: vi.fn(),
      },
      getCurrentStore: vi.fn(),
      getCurrentReference: vi.fn(),
      getStoreByProject: vi.fn(),
    });

    const result = await service.uploadFiles(
      [new File(["image-bytes"], "avatar.png", { type: "image/png" })],
      {
        skipImageThumbnail: true,
      },
    );

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      fileId: "file-1",
      type: "image",
      fileRecords: [
        expect.objectContaining({
          id: "file-1",
          mimeType: "image/png",
        }),
      ],
    });
    expect(result[0]).not.toHaveProperty("thumbnailFileId");
    expect(storeFile).toHaveBeenCalledTimes(1);
    expect(mocked.extractImageThumbnail).not.toHaveBeenCalled();
  });

  it("does not store an import blob when image decoding fails", async () => {
    const deleteStoredFiles = vi.fn(async () => {});
    let projectReference = {
      projectId: "project-one",
      repositoryProjectId: "project-one",
    };
    mocked.detectFileType.mockReturnValue("image");
    mocked.getImageDimensions.mockRejectedValue(new Error("invalid image"));
    const service = createProjectAssetService({
      idGenerator: () => "generated-id",
      fileAdapter: {
        storeFile: vi.fn(async () => ({ fileId: "file-original" })),
        deleteStoredFiles,
        getFileContent: vi.fn(),
        getFileByProjectId: vi.fn(),
      },
      getCurrentStore: vi.fn(),
      getCurrentReference: () => projectReference,
      getStoreByProject: vi.fn(),
    });

    await expect(
      service.stageResourceImportFile({
        planId: "plan-one",
        file: new File(["invalid"], "image.png", { type: "image/png" }),
        fileId: "file-original",
        thumbnailFileId: "file-thumbnail",
        processImage: true,
      }),
    ).rejects.toThrow("invalid image");
    projectReference = {
      projectId: "project-two",
      repositoryProjectId: "project-two",
    };
    await service.discardResourceImportFiles({ planId: "plan-one" });

    expect(deleteStoredFiles).toHaveBeenCalledWith(
      expect.objectContaining({
        fileIds: [],
        projectReference: {
          projectId: "project-one",
          repositoryProjectId: "project-one",
        },
      }),
    );
  });

  it.each([undefined, vi.fn()])(
    "returns a video thumbnail using the optional platform preparation hook %s",
    async (prepareVideoThumbnail) => {
      let storedCount = 0;
      mocked.detectFileType.mockReturnValue("video");
      mocked.getVideoDimensions.mockResolvedValue({
        width: 1920,
        height: 1080,
        duration: 10,
      });
      mocked.extractVideoThumbnail.mockResolvedValue({
        blob: new Blob(["thumbnail-bytes"], { type: "image/jpeg" }),
      });
      const service = createProjectAssetService({
        idGenerator: () => "generated-id",
        fileAdapter: {
          continueOnUploadError: false,
          prepareVideoThumbnail,
          storeFile: vi.fn(async () => {
            storedCount += 1;
            return { fileId: `file-${storedCount}` };
          }),
          getFileContent: vi.fn(),
          getFileByProjectId: vi.fn(),
        },
        getCurrentStore: vi.fn(),
        getCurrentReference: vi.fn(),
        getStoreByProject: vi.fn(),
      });

      const result = await service.uploadFiles([
        new File(["video-bytes"], "opening.mp4", { type: "video/mp4" }),
      ]);

      expect(mocked.extractVideoThumbnail).toHaveBeenCalledWith(
        expect.any(File),
        expect.objectContaining({ prepareVideo: prepareVideoThumbnail }),
      );
      expect(result).toEqual([
        expect.objectContaining({
          fileId: "file-1",
          thumbnailFileId: "file-2",
          dimensions: {
            width: 1920,
            height: 1080,
          },
          duration: 10,
          fileRecords: [
            expect.objectContaining({
              id: "file-1",
              mimeType: "video/mp4",
            }),
            expect.objectContaining({
              id: "file-2",
              mimeType: "image/jpeg",
            }),
          ],
        }),
      ]);
    },
  );

  it("rejects video uploads when a required thumbnail cannot be generated", async () => {
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const storeFile = vi.fn(async () => ({ fileId: "file-video" }));
    mocked.detectFileType.mockReturnValue("video");
    mocked.getVideoDimensions.mockResolvedValue({
      width: 1920,
      height: 1080,
      duration: 10,
    });
    mocked.extractVideoThumbnail.mockRejectedValue(
      new Error("thumbnail timed out"),
    );
    const service = createProjectAssetService({
      idGenerator: () => "generated-id",
      fileAdapter: {
        continueOnUploadError: false,
        storeFile,
        getFileContent: vi.fn(),
        getFileByProjectId: vi.fn(),
      },
      getCurrentStore: vi.fn(),
      getCurrentReference: vi.fn(),
      getStoreByProject: vi.fn(),
    });

    await expect(
      service.uploadFiles([
        new File(["video-bytes"], "opening.mp4", { type: "video/mp4" }),
      ]),
    ).rejects.toThrow("thumbnail timed out");
    expect(consoleWarn).toHaveBeenCalledWith(
      "[videoUpload] thumbnail.failed",
      expect.objectContaining({
        error: "thumbnail timed out",
      }),
    );
    expect(storeFile).not.toHaveBeenCalled();
    consoleWarn.mockRestore();
  });

  it("delegates getFileByProjectId through the stable file-adapter contract", async () => {
    const fileBlob = new Blob(["icon"], { type: "image/png" });
    const getStoreByProject = vi.fn();
    const getFileByProjectId = vi.fn(async () => fileBlob);
    const service = createProjectAssetService({
      idGenerator: () => "generated-id",
      fileAdapter: {
        storeFile: vi.fn(),
        getFileContent: vi.fn(),
        getFileByProjectId,
      },
      getCurrentStore: vi.fn(),
      getCurrentReference: vi.fn(),
      getStoreByProject,
    });

    await expect(
      service.getFileByProjectId("project-1", "file-1"),
    ).resolves.toBe(fileBlob);
    expect(getFileByProjectId).toHaveBeenCalledWith({
      projectId: "project-1",
      fileId: "file-1",
      getStoreByProject,
    });
  });

  it("normalizes font mime types into file records", async () => {
    let storedCount = 0;
    const storeFile = vi.fn(async () => {
      storedCount += 1;
      return { fileId: `file-${storedCount}` };
    });
    mocked.detectFileType.mockReturnValue("font");

    const service = createProjectAssetService({
      idGenerator: () => "generated-id",
      fileAdapter: {
        storeFile,
        getFileContent: vi.fn(),
        getFileByProjectId: vi.fn(),
      },
      getCurrentStore: vi.fn(),
      getCurrentReference: vi.fn(),
      getStoreByProject: vi.fn(),
    });

    const result = await service.storeFile({
      file: new File([new Uint8Array([0x00, 0x01, 0x00, 0x00])], "font.ttf", {
        type: "",
      }),
    });

    expect(result.fileRecords).toEqual([
      expect.objectContaining({
        id: "file-1",
        mimeType: "font/ttf",
      }),
    ]);
  });
});

describe("image texture upload limits", () => {
  it("accepts the exact limit and collects oversized widths and heights in selection order", async () => {
    const files = ["edge.png", "tall.png", "wide.png", "small.png"].map(
      (name) => new File([name], name, { type: "image/png" }),
    );
    mocked.getImageDimensions.mockReset();
    for (const dimensions of [
      { width: 4096, height: 4096 },
      { width: 1920, height: 4130 },
      { width: 4097, height: 1 },
      { width: 64, height: 64 },
    ])
      mocked.getImageDimensions.mockResolvedValueOnce(dimensions);
    const storeFile = vi.fn();
    const service = createProjectAssetService({ fileAdapter: { storeFile } });
    const result = await service.validateImageUploadFiles(files);
    expect(result.files).toEqual([files[0], files[3]]);
    expect(result.rejected).toEqual([
      { file: files[1], width: 1920, height: 4130 },
      { file: files[2], width: 4097, height: 1 },
    ]);
    expect(result.limit).toBe(4096);
    expect(storeFile).not.toHaveBeenCalled();
  });

  it("rejects an oversized atlas before writing originals or thumbnails even without UI validation", async () => {
    mocked.detectFileType.mockReturnValue("image");
    mocked.getImageDimensions.mockResolvedValue({ width: 8192, height: 256 });
    const storeFile = vi.fn();
    const service = createProjectAssetService({ fileAdapter: { storeFile } });
    await expect(
      service.uploadFiles([
        new File(["atlas"], "sheet.png", { type: "image/png" }),
      ]),
    ).rejects.toMatchObject({ code: "image_texture_too_large", limit: 4096 });
    expect(storeFile).not.toHaveBeenCalled();
  });
});
