import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  copyProjectTemplateFiles,
  loadProjectTemplate,
} from "../../src/deps/clients/web/projectTemplateSource.js";

const bytes = (text) => new TextEncoder().encode(text);

const downloadedTemplate = () => ({
  id: "Tp1TemplateOne01",
  repository: {
    project: { resolution: { width: 1280, height: 720 } },
    files: {
      items: {
        imageOne: { id: "imageOne", mimeType: "image/png" },
      },
      tree: [{ id: "imageOne" }],
    },
  },
  files: [{ fileId: "imageOne", mimeType: "image/png", bytes: bytes("one") }],
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("project template source", () => {
  it("creates from a downloaded store template at its own resolution, with its own files", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const template = downloadedTemplate();

    const { templateData, files } = await loadProjectTemplate({
      template,
      language: "ja",
      projectResolution: { width: 1920, height: 1080 },
    });

    expect(templateData).toEqual(template.repository);
    expect(templateData).not.toBe(template.repository);
    expect(files.map(({ fileId, mimeType }) => ({ fileId, mimeType }))).toEqual(
      [{ fileId: "imageOne", mimeType: "image/png" }],
    );
    expect(await files[0].read()).toEqual(bytes("one"));
    // Nothing is fetched from the bundled templates.
    expect(fetch).not.toHaveBeenCalled();
  });

  it("scales the bundled template from 1920 x 1080 to a chosen 1024 x 768", async () => {
    // Serves the bundled template from static/, as the app does.
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => {
        const body = await readFile(
          new URL(`../../static${url}`, import.meta.url),
        );
        return new Response(body);
      }),
    );

    const { templateData } = await loadProjectTemplate({
      template: "default",
      language: "en",
      projectResolution: { width: 1024, height: 768 },
    });

    expect(templateData.project.resolution).toEqual({
      width: 1024,
      height: 768,
    });
    const titleBackground =
      templateData.layouts.items.zJM4GmB76FSS.elements.items.r62RimwGzjF3;
    expect(titleBackground).toMatchObject({
      name: "Background",
      width: 1024,
      height: 768,
    });
    const dialogueBox =
      templateData.layouts.items["6E1mZaxeXgaN"].elements.items.jdK67N5onPC1;
    expect(dialogueBox).toMatchObject({
      name: "Dialogue Box",
      width: 1024,
      height: 249,
    });
    expect(templateData.transforms.items.aZSd8ACeNytK).toMatchObject({
      name: "Bottom Center",
      x: 512,
      y: 768,
    });
    // Text shrinks by the narrower of the two scales, 1024 / 1920.
    expect(templateData.textStyles.items["5rwEfyx2GBEi"]).toMatchObject({
      name: "Dialogue Content",
      fontSize: 19,
    });
    // The Load screen's save image takes the 4:3 shape of the screenshots it
    // shows, and resizing it keeps that shape.
    const saveImage =
      templateData.layouts.items["3JUCKvusYLYq"].elements.items.xLxL6r3oGGW5;
    expect(saveImage).toMatchObject({
      name: "Sprite (Save Image)",
      width: 203,
      height: 152,
    });
    expect(saveImage.aspectRatioLock).toBeCloseTo(4 / 3);
  });

  it("saves every file it can read, and skips one it cannot", async () => {
    const saveFile = vi.fn(async () => {});
    vi.spyOn(console, "error").mockImplementation(() => {});

    await copyProjectTemplateFiles({
      files: [
        {
          fileId: "missing",
          mimeType: "image/png",
          read: async () => {
            throw new Error("Template file missing answered 404.");
          },
        },
        {
          fileId: "imageOne",
          mimeType: "image/png",
          read: async () => bytes("one"),
        },
      ],
      saveFile,
    });

    expect(saveFile).toHaveBeenCalledOnce();
    expect(saveFile).toHaveBeenCalledWith({
      fileId: "imageOne",
      mimeType: "image/png",
      bytes: bytes("one"),
    });
    expect(console.error).toHaveBeenCalledWith(
      "Failed to copy template file missing:",
      expect.any(Error),
    );
  });
});
