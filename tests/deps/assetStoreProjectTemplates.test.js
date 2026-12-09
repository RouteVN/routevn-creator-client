import { describe, expect, it, vi } from "vitest";
import { createAssetStoreClient } from "../../src/deps/clients/assetStoreClient.js";

const RPC_URL = "http://127.0.0.1:3100/asset-store/rpc";

const creator = {
  id: "Cr8rCreatorOne01",
  name: "Creator One",
  avatarFileId: "FiCreatorAvatar1",
};

// A template card's data, as `listProjectTemplates` answers it.
const cardData = (overrides = {}) => ({
  title: "Template One",
  summary: "  A starter project.  ",
  coverFileId: "FiTemplateTitle1",
  screenshotFileIds: ["FiTemplateTitle1", "FiTemplateMenu01"],
  languages: ["en", "ja"],
  resolution: { width: 1920, height: 1080 },
  creatorModelSchema: 21,
  pricing: { type: "FREE" },
  listedAt: 1795000000000,
  ...overrides,
});

const files = [
  { fileId: "FiTemplateTitle1", url: "https://files.example/title" },
  { fileId: "FiTemplateMenu01", url: "https://files.example/menu" },
  { fileId: "FiCreatorAvatar1", url: "https://files.example/avatar" },
  { fileId: "FiDescription001", url: "https://files.example/notebook" },
];

const rpcResponse = (body) =>
  new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
  });

const createClient = (respond, options = {}) => {
  const fetchImpl = vi.fn(async (_url, request) =>
    respond(JSON.parse(request.body)),
  );
  return {
    fetchImpl,
    client: createAssetStoreClient({ url: RPC_URL, fetchImpl, ...options }),
  };
};

const device = { id: "123456789ABC123456789ABC", app: "routevn-creator" };

describe("asset store project templates", () => {
  it("lists template cards with this Creator's model schema", async () => {
    const { client, fetchImpl } = createClient(
      () =>
        rpcResponse({
          jsonrpc: "2.0",
          id: 1,
          result: {
            items: [
              { id: "Tp1TemplateOne01", data: cardData(), creator },
              // Not shown: paid, without a resolution, without a creator.
              {
                id: "Tp1TemplatePaid1",
                data: cardData({ pricing: { type: "PAID" } }),
                creator,
              },
              {
                id: "Tp1TemplateNoRes",
                data: cardData({ resolution: null }),
                creator,
              },
              { id: "Tp1TemplateNoCre", data: cardData() },
            ],
            files,
            nextCursor: "cursor-2",
          },
        }),
      { creatorModelSchema: 21 },
    );

    const page = await client.listProjectTemplates({ query: "  romance " });

    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({
      jsonrpc: "2.0",
      id: 1,
      method: "assetStore.listProjectTemplates",
      params: {
        query: "romance",
        creatorModelSchema: 21,
        page: { cursor: null, limit: 20 },
      },
    });
    expect(page).toEqual({
      templates: [
        {
          id: "Tp1TemplateOne01",
          title: "Template One",
          summary: "A starter project.",
          coverUrl: "https://files.example/title",
          resolution: { width: 1920, height: 1080 },
          languages: ["en", "ja"],
          releasedAt: 1795000000000,
          creator: {
            id: "Cr8rCreatorOne01",
            name: "Creator One",
            avatarUrl: "https://files.example/avatar",
          },
        },
      ],
      nextCursor: "cursor-2",
    });
  });

  it("asks for the next page with its cursor, and a blank query as none", async () => {
    const { client, fetchImpl } = createClient(() =>
      rpcResponse({
        jsonrpc: "2.0",
        id: 1,
        result: { items: [], files: [], nextCursor: null },
      }),
    );

    const page = await client.listProjectTemplates({
      cursor: "cursor-2",
      query: "   ",
    });

    const { params } = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(params.query).toBeNull();
    expect(params.page).toEqual({ cursor: "cursor-2", limit: 20 });
    // The app's own Creator model schema by default.
    expect(params.creatorModelSchema).toEqual(expect.any(Number));
    expect(page).toEqual({ templates: [], nextCursor: undefined });
  });

  it("reads a template's page with its description and screenshots, counting a view", async () => {
    const { client, fetchImpl } = createClient(
      () =>
        rpcResponse({
          jsonrpc: "2.0",
          id: 1,
          result: {
            projectTemplate: {
              id: "Tp1TemplateOne01",
              data: {
                ...cardData({
                  screenshotFileIds: [
                    "FiTemplateTitle1",
                    "FiMissingFile001",
                    "FiTemplateMenu01",
                  ],
                }),
                description: [
                  {
                    type: "PARAGRAPH",
                    children: [{ text: "A starter.", marks: [], link: null }],
                  },
                  {
                    type: "IMAGE",
                    fileId: "FiDescription001",
                    alt: "The notebook",
                    width: 1920,
                    height: 1080,
                  },
                ],
                versionName: "1.2.0",
                releaseNotes: " Adds an ending. ",
                lastUpdatedAt: 1795100000000,
                package: {
                  fileId: "FiTemplatePackag",
                  size: 1024,
                  directoryOffset: 900,
                  directorySize: 124,
                },
              },
            },
            creator,
            files,
          },
        }),
      { getDevice: async () => device },
    );

    const template = await client.getProjectTemplateById({
      projectTemplateId: "Tp1TemplateOne01",
    });

    expect(JSON.parse(fetchImpl.mock.calls[0][1].body).params).toEqual({
      projectTemplateId: "Tp1TemplateOne01",
      device,
    });
    expect(template).toMatchObject({
      id: "Tp1TemplateOne01",
      title: "Template One",
      description: [
        { text: "A starter." },
        {
          imageUrl: "https://files.example/notebook",
          alt: "The notebook",
          width: 1920,
          height: 1080,
        },
      ],
      // A screenshot whose file has no URL is left out. Without variants, a
      // thumbnail is the full-size image.
      screenshots: [
        {
          url: "https://files.example/title",
          thumbnailUrl: "https://files.example/title",
        },
        {
          url: "https://files.example/menu",
          thumbnailUrl: "https://files.example/menu",
        },
      ],
      versionName: "1.2.0",
      releaseNotes: "Adds an ending.",
      updatedAt: 1795100000000,
    });
  });

  it("reads a template's license from the labels beside it, as a pack's", async () => {
    // A details answer with `licenseLabels` beside the template and `license`
    // in its data; either is left out of the answer when undefined.
    const readLicense = async ({ licenseLabels, license } = {}) => {
      const { client } = createClient(() =>
        rpcResponse({
          jsonrpc: "2.0",
          id: 1,
          result: {
            projectTemplate: {
              id: "Tp1TemplateOne01",
              data: { ...cardData(), license },
            },
            creator,
            files,
            licenseLabels,
          },
        }),
      );
      const template = await client.getProjectTemplateById({
        projectTemplateId: "Tp1TemplateOne01",
      });
      return template.license;
    };

    expect(
      await readLicense({
        licenseLabels: {
          name: "CC0 1.0",
          url: "https://creativecommons.org/publicdomain/zero/1.0/legalcode",
        },
        license: { type: "CC0-1.0" },
      }),
    ).toEqual({
      name: "CC0 1.0",
      url: "https://creativecommons.org/publicdomain/zero/1.0/legalcode",
      summary: [],
    });
    // With its summary, in order, each line with its hint. A line or a hint
    // that can't be shown is left out, and the app reads no `notes`.
    expect(
      await readLicense({
        licenseLabels: {
          name: "License Three",
          url: "https://routevn.com/licenses/license-three",
          summary: [
            { label: "Commercial use", value: "Allowed", hint: "Hint one." },
            { label: "", value: "Left out", hint: "Left out with its line." },
            { label: "Credit", value: "Required", hint: "x".repeat(501) },
            { label: "Modifications", value: "Allowed", hint: 1 },
            {
              label: "Content identification",
              value: "Claims",
              hint: "y".repeat(500),
            },
          ],
          notes: ["Note one."],
        },
      }),
    ).toStrictEqual({
      name: "License Three",
      url: "https://routevn.com/licenses/license-three",
      summary: [
        { label: "Commercial use", value: "Allowed", hint: "Hint one." },
        { label: "Credit", value: "Required" },
        { label: "Modifications", value: "Allowed" },
        {
          label: "Content identification",
          value: "Claims",
          hint: "y".repeat(500),
        },
      ],
    });
    // A page on another site is left out.
    expect(
      await readLicense({
        licenseLabels: { name: "License One", url: "https://example.com/" },
      }),
    ).toEqual({ name: "License One", url: undefined, summary: [] });
    // `null` labels mean no license, whatever its type.
    expect(
      await readLicense({ licenseLabels: null, license: { type: "CC0-1.0" } }),
    ).toBeUndefined();
    // An older store sends no labels: the license shows by its data, with
    // no summary and so no hints, whatever its data carries.
    expect(await readLicense({ license: { type: "CC0-1.0" } })).toEqual({
      name: "CC0 1.0",
      url: "https://creativecommons.org/publicdomain/zero/1.0/",
      summary: [],
    });
    expect(
      await readLicense({
        license: {
          type: "CUSTOM",
          name: "Custom license",
          text: "No NFTs.",
          url: "https://example.com/terms",
          summary: [{ label: "Credit", value: "Required", hint: "Hint one." }],
          notes: ["Note one."],
        },
      }),
    ).toStrictEqual({ name: "Custom license", url: undefined, summary: [] });
    expect(await readLicense({ license: null })).toBeUndefined();
    expect(await readLicense()).toBeUndefined();
    expect(await readLicense({ license: { type: "CC 0" } })).toBeUndefined();
  });

  it("names the app's language when reading a template's page", async () => {
    const paramsFor = async (locale) => {
      const { client, fetchImpl } = createClient(
        () =>
          rpcResponse({
            jsonrpc: "2.0",
            id: 1,
            result: {
              projectTemplate: { id: "Tp1TemplateOne01", data: cardData() },
              creator,
              files,
            },
          }),
        { getDevice: async () => device, getLanguage: () => locale },
      );
      await client.getProjectTemplateById({
        projectTemplateId: "Tp1TemplateOne01",
      });
      return JSON.parse(fetchImpl.mock.calls[0][1].body).params;
    };

    expect(await paramsFor("ko")).toEqual({
      projectTemplateId: "Tp1TemplateOne01",
      language: "ko",
      device,
    });
    expect((await paramsFor("zh-hans")).language).toBe("zh-Hans");
    expect((await paramsFor("zh-hant")).language).toBe("zh-Hant");
    expect(await paramsFor("en-US-u-ca-gregory")).toEqual({
      projectTemplateId: "Tp1TemplateOne01",
      device,
    });
    expect(await paramsFor(undefined)).toEqual({
      projectTemplateId: "Tp1TemplateOne01",
      device,
    });
  });

  it("draws cards, avatars and screenshot thumbnails small, and the page's images large", async () => {
    const withVariants = (file) => ({
      ...file,
      variants: {
        width640: `${file.url}-640`,
        width1920: `${file.url}-1920`,
      },
    });
    const filesWithVariants = files.map(withVariants);
    const description = [
      {
        type: "IMAGE",
        fileId: "FiDescription001",
        alt: "The notebook",
        width: 1920,
        height: 1080,
      },
    ];
    const { client } = createClient(({ method }) =>
      rpcResponse({
        jsonrpc: "2.0",
        id: 1,
        result:
          method === "assetStore.listProjectTemplates"
            ? {
                items: [{ id: "Tp1TemplateOne01", data: cardData(), creator }],
                files: filesWithVariants,
                nextCursor: null,
              }
            : {
                projectTemplate: {
                  id: "Tp1TemplateOne01",
                  data: cardData({ description }),
                },
                creator,
                files: filesWithVariants,
              },
      }),
    );

    const { templates } = await client.listProjectTemplates();
    expect(templates[0].coverUrl).toBe("https://files.example/title-640");
    expect(templates[0].creator.avatarUrl).toBe(
      "https://files.example/avatar-640",
    );

    const template = await client.getProjectTemplateById({
      projectTemplateId: "Tp1TemplateOne01",
    });
    expect(template.coverUrl).toBe("https://files.example/title");
    expect(template.creator.avatarUrl).toBe("https://files.example/avatar-640");
    expect(template.description[0].imageUrl).toBe(
      "https://files.example/notebook",
    );
    expect(template.screenshots).toEqual([
      {
        url: "https://files.example/title",
        thumbnailUrl: "https://files.example/title-640",
      },
      {
        url: "https://files.example/menu",
        thumbnailUrl: "https://files.example/menu-640",
      },
    ]);
  });

  it("reads a template without a device when the device can't be read", async () => {
    const { client, fetchImpl } = createClient(
      () =>
        rpcResponse({
          jsonrpc: "2.0",
          id: 1,
          result: {
            projectTemplate: { id: "Tp1TemplateOne01", data: cardData() },
            creator,
            files,
          },
        }),
      {
        getDevice: async () => {
          throw new Error("no database");
        },
      },
    );

    await client.getProjectTemplateById({
      projectTemplateId: "Tp1TemplateOne01",
    });

    expect(JSON.parse(fetchImpl.mock.calls[0][1].body).params).toEqual({
      projectTemplateId: "Tp1TemplateOne01",
    });
  });

  it("says a template is gone when the store no longer lists it", async () => {
    const { client } = createClient(() =>
      rpcResponse({
        jsonrpc: "2.0",
        id: 1,
        error: {
          code: -32000,
          message: "Resource not found",
          data: {
            code: "RESOURCE_NOT_FOUND",
            details: { resourceType: "PROJECT_TEMPLATE" },
          },
        },
      }),
    );

    await expect(
      client.getProjectTemplateById({ projectTemplateId: "Tp1TemplateOne01" }),
    ).rejects.toMatchObject({ code: "project_template_not_found" });
  });

  it("says the store is unavailable for an answer it can't read", async () => {
    const { client } = createClient(() =>
      rpcResponse({ jsonrpc: "2.0", id: 1, result: { items: "none" } }),
    );

    await expect(client.listProjectTemplates()).rejects.toMatchObject({
      code: "asset_store_unavailable",
    });
  });

  it("signs a template's package, counting a download only when asked", async () => {
    const download = {
      versionName: "1.2.0",
      downloadUrl: "https://files.example/template.zip?signature=1",
      expiresAt: 1795000600000,
      size: 2048,
      directoryOffset: 1900,
      directorySize: 148,
    };
    const { client, fetchImpl } = createClient(
      () => rpcResponse({ jsonrpc: "2.0", id: 1, result: download }),
      { getDevice: async () => device },
    );

    const zip = await client.getProjectTemplateDownload({
      projectTemplateId: "Tp1TemplateOne01",
      countDownload: true,
    });
    await client.getProjectTemplateDownload({
      projectTemplateId: "Tp1TemplateOne01",
    });

    const params = fetchImpl.mock.calls.map(
      ([, request]) => JSON.parse(request.body).params,
    );
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body).method).toBe(
      "assetStore.getProjectTemplateDownloadUrl",
    );
    expect(params).toEqual([
      { projectTemplateId: "Tp1TemplateOne01", device },
      { projectTemplateId: "Tp1TemplateOne01" },
    ]);
    expect(zip).toEqual({
      url: download.downloadUrl,
      expiresAt: download.expiresAt,
      size: 2048,
      directoryOffset: 1900,
      directorySize: 148,
    });
  });

  it("refuses a package whose directory is outside it, and says a gone template is gone", async () => {
    const { client: broken } = createClient(() =>
      rpcResponse({
        jsonrpc: "2.0",
        id: 1,
        result: {
          versionName: "1.2.0",
          downloadUrl: "https://files.example/template.zip",
          expiresAt: 1795000600000,
          size: 100,
          directoryOffset: 90,
          directorySize: 20,
        },
      }),
    );
    const { client: gone } = createClient(() =>
      rpcResponse({
        jsonrpc: "2.0",
        id: 1,
        error: {
          code: -32000,
          message: "Resource not found",
          data: {
            code: "RESOURCE_NOT_FOUND",
            details: { resourceType: "PROJECT_TEMPLATE" },
          },
        },
      }),
    );

    await expect(
      broken.getProjectTemplateDownload({
        projectTemplateId: "Tp1TemplateOne01",
      }),
    ).rejects.toMatchObject({ code: "asset_store_unavailable" });
    await expect(
      gone.getProjectTemplateDownload({
        projectTemplateId: "Tp1TemplateOne01",
      }),
    ).rejects.toMatchObject({ code: "project_template_not_found" });
  });
});
