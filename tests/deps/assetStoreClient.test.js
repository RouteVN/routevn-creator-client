import { describe, expect, it, vi } from "vitest";
import {
  createAssetStoreClient,
  resolveAssetStoreRpcUrl,
} from "../../src/deps/clients/assetStoreClient.js";

const RPC_URL = "http://127.0.0.1:3100/asset-store/rpc";

const creator = {
  id: "Cr8rCreatorOne01",
  name: "Creator One",
  avatarFileId: "FiCreatorAvatar1",
};

const packItem = (id, overrides = {}) => ({
  id,
  data: {
    title: `Pack ${id}`,
    summary: "Hand-drawn forest backgrounds.",
    coverFileId: "FiPackCover00001",
    pricing: { type: "FREE" },
    assetCounts: { IMAGES: 40, SOUNDS: 2 },
    listedAt: 1786492800000,
    ...overrides,
  },
  creator,
});

// A pack's counts as the client gives them: by type in the app's order,
// with their total.
const packCounts = {
  assetCounts: [
    { assetType: "IMAGES", count: 40 },
    { assetType: "SOUNDS", count: 2 },
  ],
  assetCount: 42,
};

const files = [
  { fileId: "FiPackCover00001", url: "https://files.example/FiPackCover00001" },
  { fileId: "FiCreatorAvatar1", url: "https://files.example/FiCreatorAvatar1" },
  { fileId: "FiPackPackage001", url: "https://files.example/FiPackPackage001" },
];

// A pack's package manifest, as the pack's details carry it.
const manifest = {
  schema: "routevn.import-pack.v3",
  package: { kind: "routevn.creator.asset-package", name: "Pack One" },
  repository: {
    files: {
      items: {
        forest: {
          id: "forest",
          mimeType: "image/png",
          source: { url: "./files/forest" },
        },
        theme: {
          id: "theme",
          mimeType: "audio/mpeg",
          source: { url: "./files/theme" },
        },
      },
    },
  },
};

// The package's media files, each at its own public URL.
const mediaFiles = [
  { id: "forest", url: "https://files.example/FiPackPackage001/forest" },
  { id: "theme", url: "https://files.example/FiPackPackage001/theme" },
];

// Where a pack's published package is: its ZIP's file, size and directory.
// The API still sends it for older apps; this one never reads it.
const packagePlace = {
  fileId: "FiPackPackage001",
  size: 40_234_531,
  directoryOffset: 40_228_607,
  directorySize: 5902,
};

const rpcResponse = (body, init) =>
  new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
    ...init,
  });

const createClient = (respond, { getDevice, getLanguage } = {}) => {
  const fetchImpl = vi.fn(async (_url, request) =>
    respond(JSON.parse(request.body)),
  );
  return {
    fetchImpl,
    client: createAssetStoreClient({
      url: RPC_URL,
      fetchImpl,
      getDevice,
      getLanguage,
    }),
  };
};

// What the app says of the device a view is made on: its ID and facts.
const device = {
  id: "123456789ABC123456789ABC",
  language: "ja",
  uiLanguage: "en",
  os: "windows",
  formFactor: "desktop",
  client: "desktopApp",
  channel: "direct",
  app: "routevn-creator",
  appVersion: "1.22.1",
};

const packResponse = () =>
  rpcResponse({
    jsonrpc: "2.0",
    id: 1,
    result: {
      assetPack: {
        id: "AsPkPackOne00001",
        data: {
          ...packItem("AsPkPackOne00001").data,
          package: packagePlace,
        },
      },
      creator,
      files,
      manifest,
      mediaFiles,
    },
  });

// The package's signed URL and place, as an import asks for them.
const signedPackageUrl =
  "https://uploads.example/objects/FiPackPackage001?X-Amz-Signature=abc";
const downloadResponse = (change = {}) =>
  rpcResponse({
    jsonrpc: "2.0",
    id: 1,
    result: {
      versionName: "1.0.0",
      downloadUrl: signedPackageUrl,
      expiresAt: 1786579800000,
      size: 40_234_531,
      directoryOffset: 40_228_607,
      directorySize: 5902,
      ...change,
    },
  });

const sentParams = (fetchImpl) =>
  fetchImpl.mock.calls.map(([, request]) => JSON.parse(request.body).params);

describe("assetStoreClient", () => {
  it("uses the production API in release builds and a local API in development", () => {
    expect(resolveAssetStoreRpcUrl()).toBe(
      "https://api1.routevn.com/asset-store/rpc",
    );
    expect(resolveAssetStoreRpcUrl({ debug: true })).toBe(RPC_URL);
    expect(
      resolveAssetStoreRpcUrl({
        debug: true,
        override: "http://localhost:3000/asset-store/rpc",
      }),
    ).toBe("http://localhost:3000/asset-store/rpc");
    expect(
      resolveAssetStoreRpcUrl({
        override: "http://localhost:3000/asset-store/rpc",
      }),
    ).toBe("https://api1.routevn.com/asset-store/rpc");
  });

  it("never uses the production API from a page on a dev server", () => {
    for (const page of [
      "http://localhost:3001/project/images",
      "http://127.0.0.1:3001/",
      "http://192.168.1.20:3001/",
    ]) {
      expect(resolveAssetStoreRpcUrl({ page: new URL(page) })).toBe(RPC_URL);
      expect(
        resolveAssetStoreRpcUrl({
          page: new URL(page),
          override: "http://127.0.0.1:3000/asset-store/rpc",
        }),
      ).toBe("http://127.0.0.1:3000/asset-store/rpc");
    }
    // Release apps load from their own scheme or a domain.
    for (const page of [
      "tauri://localhost/project/images",
      "http://tauri.localhost/",
      "https://creator.example.com/",
    ]) {
      expect(resolveAssetStoreRpcUrl({ page: new URL(page) })).toBe(
        "https://api1.routevn.com/asset-store/rpc",
      );
    }
  });

  it("lists free packs as JSON-RPC with the RPC header", async () => {
    const { client, fetchImpl } = createClient(() =>
      rpcResponse({
        jsonrpc: "2.0",
        id: 1,
        result: {
          items: [
            {
              // Counts come in any order; types the app does not know and
              // counts that are not positive are left out.
              ...packItem("AsPkPackOne00001", {
                assetCounts: { SOUNDS: 2, LATER_TYPE: 9, IMAGES: 40, FONTS: 0 },
              }),
            },
          ],
          files,
          nextCursor: "cursor-2",
        },
      }),
    );

    const page = await client.listAssetPacks({ cursor: "cursor-1" });

    const [url, request] = fetchImpl.mock.calls[0];
    expect(url).toBe(RPC_URL);
    expect(request).toMatchObject({
      method: "POST",
      headers: { "Content-Type": "application/json", "X-RouteVN-RPC": "1" },
      credentials: "omit",
      cache: "no-store",
    });
    expect(JSON.parse(request.body)).toEqual({
      jsonrpc: "2.0",
      id: 1,
      method: "assetStore.listAssetPacks",
      params: {
        query: null,
        pricingType: "FREE",
        assetTypes: null,
        page: { cursor: "cursor-1", limit: 20 },
      },
    });
    expect(page).toEqual({
      packs: [
        {
          id: "AsPkPackOne00001",
          title: "Pack AsPkPackOne00001",
          summary: "Hand-drawn forest backgrounds.",
          ...packCounts,
          coverUrl: "https://files.example/FiPackCover00001",
          releasedAt: 1786492800000,
          creator: {
            id: "Cr8rCreatorOne01",
            name: "Creator One",
            avatarUrl: "https://files.example/FiCreatorAvatar1",
          },
        },
      ],
      nextCursor: "cursor-2",
    });
  });

  it("asks for the first page and ends the list on a null cursor", async () => {
    const { client, fetchImpl } = createClient(() =>
      rpcResponse({
        jsonrpc: "2.0",
        id: 1,
        result: { items: [], files: [], nextCursor: null },
      }),
    );

    const page = await client.listAssetPacks();

    expect(JSON.parse(fetchImpl.mock.calls[0][1].body).params.page).toEqual({
      cursor: null,
      limit: 20,
    });
    expect(page).toEqual({
      packs: [],
      availableCategories: [],
      nextCursor: undefined,
    });
  });

  it("reads available categories independently of matches for a single selection", async () => {
    const { client, fetchImpl } = createClient(() =>
      rpcResponse({
        result: {
          items: [],
          files: [],
          availableCategories: [
            "itemsProps",
            "future",
            "itemsProps",
            "backgrounds",
          ],
        },
      }),
    );
    const page = await client.listAssetPacks({
      categories: ["itemsProps"],
      query: "Nothing",
    });
    expect(page.availableCategories).toEqual(["backgrounds", "itemsProps"]);
    expect(sentParams(fetchImpl)).toEqual([
      {
        query: "Nothing",
        categories: ["itemsProps"],
        pricingType: "FREE",
        assetTypes: null,
        page: { cursor: null, limit: 20 },
      },
    ]);
  });

  it("sends a trimmed search query of at most 100 characters", async () => {
    const { client, fetchImpl } = createClient(() =>
      rpcResponse({
        jsonrpc: "2.0",
        id: 1,
        result: { items: [], files: [], nextCursor: null },
      }),
    );
    const sentQuery = (call) =>
      JSON.parse(fetchImpl.mock.calls[call][1].body).params.query;

    await client.listAssetPacks({ query: "  transition  " });
    await client.listAssetPacks({ query: "   " });
    await client.listAssetPacks({ query: "x".repeat(150) });

    expect(sentQuery(0)).toBe("transition");
    expect(sentQuery(1)).toBeNull();
    expect(sentQuery(2)).toBe("x".repeat(100));
  });

  it("keeps the category and search on the next page of free packs", async () => {
    const { client, fetchImpl } = createClient(() =>
      rpcResponse({ result: { items: [], files: [], nextCursor: null } }),
    );
    await client.listAssetPacks({
      query: "  Steps ",
      categories: ["soundEffects"],
      cursor: "next",
    });
    expect(sentParams(fetchImpl)).toEqual([
      {
        query: "Steps",
        categories: ["soundEffects"],
        pricingType: "FREE",
        assetTypes: null,
        page: { cursor: "next", limit: 20 },
      },
    ]);
  });

  it.each([
    { categories: ["all"] },
    { categories: ["unknown"] },
    { categories: [["soundEffects"]] },
    { categories: [] },
    { categories: null },
    { categories: "soundEffects" },
    { categories: ["soundEffects", "soundEffects"] },
    { categories: ["unknown", "soundEffects"] },
  ])("refuses an invalid category selection %j", async (options) => {
    const { client, fetchImpl } = createClient(() =>
      rpcResponse({ result: { items: [], files: [] } }),
    );
    await expect(client.listAssetPacks(options)).rejects.toMatchObject({
      code: "asset_store_unavailable",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("sends the chosen asset types", async () => {
    const { client, fetchImpl } = createClient(() =>
      rpcResponse({
        jsonrpc: "2.0",
        id: 1,
        result: { items: [], files: [], nextCursor: null },
      }),
    );
    const sentAssetTypes = (call) =>
      JSON.parse(fetchImpl.mock.calls[call][1].body).params.assetTypes;

    await client.listAssetPacks({ assetTypes: ["IMAGES", "SOUNDS"] });
    await client.listAssetPacks({ assetTypes: [] });

    expect(sentAssetTypes(0)).toEqual(["IMAGES", "SOUNDS"]);
    expect(sentAssetTypes(1)).toBeNull();
  });

  it("drops paid and malformed packs and images without a usable URL", async () => {
    const { client } = createClient(() =>
      rpcResponse({
        jsonrpc: "2.0",
        id: 1,
        result: {
          items: [
            packItem("AsPkPaidPack0001", {
              pricing: { type: "PAID", amountMinor: 499, currency: "USD" },
            }),
            packItem("AsPkNoTitle00001", { title: "" }),
            packItem("AsPkNoCounts0001", { assetCounts: [40] }),
            { id: "AsPkNoCreator001", data: packItem("x").data },
            "not a pack",
            // An invalid summary leaves the card without one.
            {
              ...packItem("AsPkNoCover00001", {
                coverFileId: null,
                summary: 42,
              }),
            },
          ],
          files: [
            { fileId: "FiCreatorAvatar1", url: "javascript:alert(1)" },
            { fileId: "FiPackCover00001", url: "ftp://files.example/cover" },
          ],
          nextCursor: null,
        },
      }),
    );

    const { packs } = await client.listAssetPacks();

    expect(packs).toEqual([
      {
        id: "AsPkNoCover00001",
        title: "Pack AsPkNoCover00001",
        summary: "",
        ...packCounts,
        coverUrl: undefined,
        releasedAt: 1786492800000,
        creator: { id: creator.id, name: creator.name, avatarUrl: undefined },
      },
    ]);
  });

  it("returns a pack with its package's manifest and media URLs, and not its package", async () => {
    const { client, fetchImpl } = createClient(() =>
      rpcResponse({
        jsonrpc: "2.0",
        id: 1,
        result: {
          assetPack: {
            id: "AsPkPackOne00001",
            data: {
              ...packItem("AsPkPackOne00001").data,
              package: packagePlace,
            },
          },
          creator,
          files,
          manifest,
          mediaFiles: [
            ...mediaFiles,
            { id: "noUrl", url: "file:///etc/passwd" },
            { url: "https://files.example/no-id" },
            null,
          ],
        },
      }),
    );

    const pack = await client.getAssetPackById({
      assetPackId: "AsPkPackOne00001",
    });

    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toMatchObject({
      method: "assetStore.getAssetPackById",
      params: { assetPackId: "AsPkPackOne00001" },
    });
    expect(pack).toMatchObject({
      id: "AsPkPackOne00001",
      summary: "Hand-drawn forest backgrounds.",
      categories: [],
      manifest,
      mediaFileUrls: {
        forest: "https://files.example/FiPackPackage001/forest",
        theme: "https://files.example/FiPackPackage001/theme",
      },
      releaseNotes: "",
      creator: { name: "Creator One" },
    });
    expect(pack).not.toHaveProperty("package");
  });

  it("reads a pack's details of more than 1 MiB, up to 4 MiB", async () => {
    const declaring = (bytes) => () =>
      new Response(packResponse().body, {
        headers: { "content-length": String(bytes) },
      });

    await expect(
      createClient(declaring(3 * 1024 * 1024)).client.getAssetPackById({
        assetPackId: "AsPkPackOne00001",
      }),
    ).resolves.toMatchObject({ id: "AsPkPackOne00001" });
    await expect(
      createClient(declaring(5 * 1024 * 1024)).client.getAssetPackById({
        assetPackId: "AsPkPackOne00001",
      }),
    ).rejects.toMatchObject({ code: "asset_store_unavailable" });
  });

  it("reads the pack page details from the pack", async () => {
    const { client } = createClient(() =>
      rpcResponse({
        jsonrpc: "2.0",
        id: 1,
        result: {
          assetPack: {
            id: "AsPkPackOne00001",
            data: {
              ...packItem("AsPkPackOne00001").data,
              categories: [
                "soundEffects",
                "backgroundMusic",
                "particles",
                "soundEffects",
                "backgrounds",
                "future",
              ],
              package: packagePlace,
              versionName: "1.0.0",
              releaseNotes: "  Adds masks.\nFixes fades.\n",
              lastUpdatedAt: 1786579200000,
              description: [
                { type: "HEADING", text: "About" },
                {
                  type: "PARAGRAPH",
                  children: [
                    { text: "Smooth ", marks: [], link: null },
                    { text: "transitions.", marks: ["BOLD"], link: null },
                  ],
                },
                {
                  type: "PARAGRAPH",
                  children: [{ text: "  ", marks: [], link: null }],
                },
                {
                  type: "LIST",
                  items: [
                    { children: [{ text: "Masks", marks: [], link: null }] },
                  ],
                },
                {
                  type: "IMAGE",
                  fileId: "FiPackCover00001",
                  alt: "",
                  width: 1,
                  height: 1,
                },
                {
                  type: "IMAGE",
                  fileId: "FiPackShotMissin",
                  alt: "Missing",
                  width: 1,
                  height: 1,
                },
              ],
            },
          },
          creator,
          files,
          manifest,
          mediaFiles,
        },
      }),
    );

    const pack = await client.getAssetPackById({
      assetPackId: "AsPkPackOne00001",
    });

    // The description keeps its order without the image `files` does not
    // map.
    expect(pack).not.toHaveProperty("screenshotUrls");
    expect(pack).toMatchObject({
      categories: [
        "backgrounds",
        "particles",
        "backgroundMusic",
        "soundEffects",
      ],
      description: [
        { text: "About" },
        { text: "Smooth transitions." },
        { text: "• Masks" },
        {
          imageUrl: "https://files.example/FiPackCover00001",
          alt: "",
          width: 1,
          height: 1,
        },
      ],
      versionName: "1.0.0",
      releaseNotes: "Adds masks.\nFixes fades.",
      releasedAt: 1786492800000,
      updatedAt: 1786579200000,
    });
  });

  // The license the pack page reads from a details answer with
  // `licenseLabels` beside the pack and `license` in its data. Either is left
  // out of the answer when undefined.
  const readLicense = async ({ licenseLabels, license } = {}) => {
    const { client } = createClient(() =>
      rpcResponse({
        jsonrpc: "2.0",
        id: 1,
        result: {
          assetPack: {
            id: "AsPkPackOne00001",
            data: { ...packItem("AsPkPackOne00001").data, license },
          },
          creator,
          files,
          manifest,
          mediaFiles,
          licenseLabels,
        },
      }),
    );
    const pack = await client.getAssetPackById({
      assetPackId: "AsPkPackOne00001",
    });
    return pack.license;
  };

  const ccBy = {
    name: "CC BY 4.0",
    url: "https://creativecommons.org/licenses/by/4.0/legalcode",
  };

  it("shows a pack's license by the labels the store sends beside it", async () => {
    expect(
      await readLicense({
        licenseLabels: ccBy,
        license: { type: "CC-BY-4.0" },
      }),
    ).toEqual({ ...ccBy, summary: [] });
    // With its summary, in order. Fields the app does not know are ignored.
    expect(
      await readLicense({
        licenseLabels: {
          name: "License Two",
          url: "https://routevn.com/licenses/license-two",
          summary: [
            { label: "Commercial use", value: "Allowed", icon: "check" },
            { label: "Credit", value: "Not required" },
          ],
          badge: "new",
        },
        license: { type: "LicenseRef-Two" },
      }),
    ).toEqual({
      name: "License Two",
      url: "https://routevn.com/licenses/license-two",
      summary: [
        { label: "Commercial use", value: "Allowed" },
        { label: "Credit", value: "Not required" },
      ],
    });
  });

  it("leaves out summary lines that are not two short texts, and shows at most 10", async () => {
    const label = (text) => ({ label: text, value: "Allowed" });
    const summaryOf = async (summary) =>
      (await readLicense({ licenseLabels: { ...ccBy, summary } })).summary;

    expect(
      await summaryOf([
        null,
        "Commercial use: Allowed",
        { label: "Commercial use" },
        { label: "", value: "Allowed" },
        { label: "Commercial use", value: 1 },
        label("x".repeat(81)),
        { label: "Credit", value: "y".repeat(81) },
        // 80 characters, each two UTF-16 units, is short enough.
        label("😀".repeat(80)),
        label("Shown as given: ** not translated **"),
      ]),
    ).toEqual([
      label("😀".repeat(80)),
      label("Shown as given: ** not translated **"),
    ]);
    const lines = Array.from({ length: 12 }, (_, index) => label(`${index}`));
    expect(await summaryOf(lines)).toEqual(lines.slice(0, 10));
    expect(await summaryOf("Commercial use: Allowed")).toEqual([]);
    expect(await summaryOf(null)).toEqual([]);
  });

  // A license with every code in its name and a summary line for each, the
  // last with a hint about it.
  const licenseWithHint = {
    name: "RouteVN Asset License 1.0 (NC, NM, CR, NS, CI)",
    url: "https://routevn.com/en/agreement/asset-license/1-0/",
    summary: [
      { label: "Commercial use", value: "Not allowed" },
      { label: "Modifications", value: "Not allowed" },
      { label: "Credit", value: "Required" },
      { label: "Sexual content", value: "Not allowed" },
      {
        label: "Content identification",
        value: "Claims",
        hint: "The publisher may claim videos and streams that use these assets through systems such as YouTube Content ID. A claim may take ad revenue or mute the music. It may not block or take down a video.",
      },
    ],
  };

  it("reads a summary line's hint with its line, as the store wrote it", async () => {
    // Strictly equal: a line without a hint has no `hint` at all.
    expect(
      await readLicense({
        licenseLabels: licenseWithHint,
        license: { type: "LicenseRef-One" },
      }),
    ).toStrictEqual(licenseWithHint);
    // Any line may have one, and the lines keep the store's order.
    const lines = [
      { label: "Credit", value: "Required", hint: "Hint two." },
      { label: "Commercial use", value: "Allowed" },
      { label: "Modifications", value: "Allowed", hint: "Hint one." },
    ];
    expect(
      (await readLicense({ licenseLabels: { ...ccBy, summary: lines } }))
        .summary,
    ).toStrictEqual(lines);
  });

  it("keeps a hint of 1 to 500 characters and leaves out any other, keeping its line", async () => {
    const line = { label: "Content identification", value: "Claims" };
    const summaryOf = async (summary) =>
      (await readLicense({ licenseLabels: { ...ccBy, summary } })).summary;

    for (const hint of [
      "A",
      "y".repeat(500),
      // 500 characters, each two UTF-16 units, is short enough.
      "😀".repeat(500),
      "Shown as given: <b>not markup</b>, ** not translated **",
    ]) {
      expect(await summaryOf([{ ...line, hint }])).toStrictEqual([
        { ...line, hint },
      ]);
    }
    // Any other hint is left out: the line has no `hint` at all, and still
    // shows.
    for (const hint of [
      undefined,
      null,
      1,
      true,
      "",
      { text: "A hint." },
      ["A hint."],
      "x".repeat(501),
      "😀".repeat(501),
    ]) {
      expect(await summaryOf([{ ...line, hint }])).toStrictEqual([line]);
    }
    // A hint does not keep a line that can't be shown.
    expect(
      await summaryOf([
        { label: "", value: "Claims", hint: "A hint." },
        { label: "Content identification", hint: "A hint." },
        { hint: "A hint." },
        "A hint.",
      ]),
    ).toEqual([]);
    // Lines with hints count as any others: the first 10 show.
    const lines = Array.from({ length: 12 }, (_, index) => ({
      label: `${index}`,
      value: "Allowed",
      hint: `Hint ${index}.`,
    }));
    expect(await summaryOf(lines)).toStrictEqual(lines.slice(0, 10));
  });

  it("reads a hint from a summary line only, and no notes", async () => {
    const license = await readLicense({
      licenseLabels: {
        ...licenseWithHint,
        hint: "A hint.",
        notes: ["A note."],
      },
    });
    expect(license).toStrictEqual(licenseWithHint);
    expect(license).not.toHaveProperty("notes");
    expect(
      await readLicense({ licenseLabels: { ...ccBy, notes: ["A note."] } }),
    ).toStrictEqual({ ...ccBy, summary: [] });
  });

  it("reads no summary, and so no hints, for a license from an older store, whatever its data carries", async () => {
    const more = {
      summary: licenseWithHint.summary,
      hint: "A hint.",
      notes: ["A note."],
    };
    expect(
      await readLicense({ license: { type: "CC-BY-4.0", ...ccBy, ...more } }),
    ).toStrictEqual({ ...ccBy, summary: [] });
    expect(
      await readLicense({ license: { type: "CC-BY-SA-4.0", ...more } }),
    ).toStrictEqual({ name: "CC-BY-SA-4.0", url: undefined, summary: [] });
  });

  it("links a license's page on Creative Commons or RouteVN only", async () => {
    const urlOf = async (url) =>
      (await readLicense({ licenseLabels: { name: "License One", url } })).url;

    expect(
      await urlOf("https://creativecommons.org/licenses/by/4.0/legalcode"),
    ).toBe("https://creativecommons.org/licenses/by/4.0/legalcode");
    expect(await urlOf("https://routevn.com/licenses/license-two")).toBe(
      "https://routevn.com/licenses/license-two",
    );
    for (const url of [
      "https://example.com/license",
      "https://routevn.com.example.com/license",
      "http://routevn.com/licenses/license-two",
      "javascript:alert(1)",
      1,
      null,
    ]) {
      expect(await urlOf(url)).toBeUndefined();
    }
    // The license still shows, by its name.
    expect(
      await readLicense({
        licenseLabels: { name: "License One", url: "https://example.com/" },
      }),
    ).toEqual({ name: "License One", url: undefined, summary: [] });
  });

  it("shows no license when the labels say there is none, whatever its type", async () => {
    expect(
      await readLicense({
        licenseLabels: null,
        license: { type: "CC-BY-4.0" },
      }),
    ).toBeUndefined();
    expect(await readLicense({ licenseLabels: null })).toBeUndefined();
    // Labels without a name can't be shown.
    for (const malformed of [
      "CC BY 4.0",
      {},
      { name: "" },
      { name: 1, url: ccBy.url },
    ]) {
      expect(
        await readLicense({
          licenseLabels: malformed,
          license: { type: "CC-BY-4.0" },
        }),
      ).toBeUndefined();
    }
  });

  it("shows a license from an older store, which sends no labels, by its data", async () => {
    // The name and page it sends with the license; a page on another site,
    // and terms, are left out.
    expect(
      await readLicense({ license: { type: "CC-BY-4.0", ...ccBy } }),
    ).toEqual({ ...ccBy, summary: [] });
    expect(
      await readLicense({
        license: {
          type: "CC-BY-4.0",
          name: "CC BY 4.0",
          url: "https://example.com/license",
        },
      }),
    ).toEqual({ name: "CC BY 4.0", url: undefined, summary: [] });
    expect(
      await readLicense({
        license: {
          type: "CUSTOM",
          name: "Custom license",
          text: "You may use these assets in visual novels.",
        },
      }),
    ).toEqual({ name: "Custom license", url: undefined, summary: [] });
    // By type alone: the app's names for the licenses it knows, and another
    // license by its identifier.
    expect(await readLicense({ license: { type: "CC0-1.0" } })).toEqual({
      name: "CC0 1.0",
      url: "https://creativecommons.org/publicdomain/zero/1.0/",
      summary: [],
    });
    expect(await readLicense({ license: { type: "CC-BY-4.0" } })).toEqual({
      name: "CC BY 4.0",
      url: "https://creativecommons.org/licenses/by/4.0/",
      summary: [],
    });
    expect(await readLicense({ license: { type: "CC-BY-SA-4.0" } })).toEqual({
      name: "CC-BY-SA-4.0",
      url: undefined,
      summary: [],
    });
    // The store sends `null` for a pack without one; a pack listed before
    // licenses has no `license` at all.
    expect(await readLicense({ license: null })).toBeUndefined();
    expect(await readLicense()).toBeUndefined();
    for (const malformed of [
      "CC0-1.0",
      {},
      { type: 1 },
      { type: "" },
      { type: "<b>CC0</b>" },
    ]) {
      expect(await readLicense({ license: malformed })).toBeUndefined();
    }
  });

  it("leaves out malformed description blocks instead of failing the pack page", async () => {
    const { client } = createClient(() =>
      rpcResponse({
        jsonrpc: "2.0",
        id: 1,
        result: {
          assetPack: {
            id: "AsPkPackOne00001",
            data: {
              ...packItem("AsPkPackOne00001").data,
              package: packagePlace,
              description: [
                { type: "HEADING", text: 42 },
                { type: "HEADING", text: { value: "About" } },
                { type: "HEADING", text: "About" },
                null,
                { type: "PARAGRAPH", children: "Smooth transitions." },
                { type: "PARAGRAPH", children: [{ text: ["Bad"] }] },
                {
                  type: "PARAGRAPH",
                  children: [{ text: "Smooth " }, { marks: [] }, { text: "!" }],
                },
                {
                  type: "LIST",
                  items: [
                    { children: [{ text: 7 }] },
                    null,
                    { children: [{ text: "Masks" }] },
                  ],
                },
                { type: "IMAGE", fileId: "FiPackCover00001", width: "1" },
              ],
            },
          },
          creator,
          files,
          manifest,
          mediaFiles,
        },
      }),
    );

    const pack = await client.getAssetPackById({
      assetPackId: "AsPkPackOne00001",
    });

    expect(pack.description).toEqual([
      { text: "About" },
      { text: "Smooth !" },
      { text: "• Masks" },
    ]);
  });

  it("requests the next page for the same creator and skips paid packs", async () => {
    const creatorId = creator.id;
    const requests = [];
    const { client } = createClient(({ id, params }) => {
      requests.push(params);
      const cards = Array.from({ length: 100 }, (_, index) =>
        packItem(`Pack${index}`),
      );
      cards[0].data.pricing = { type: "PAID" };
      const profile = { id: creatorId, data: creator };
      return rpcResponse({
        jsonrpc: "2.0",
        id,
        result: params.page
          ? {
              creator: profile,
              files,
              assetPacks: [cards[99], packItem("Voice"), packItem("Font")],
            }
          : { creator: profile, assetPacks: cards, files, nextCursor: "next" },
      });
    });
    const page = await client.getCreatorById({ creatorId });
    expect(requests).toEqual([{ creatorId }]);
    expect(page.packs).toHaveLength(99);
    expect(page.nextCursor).toBe("next");
    const next = await client.getCreatorById({
      creatorId,
      cursor: page.nextCursor,
    });
    expect(next.packs.map((pack) => pack.id)).toEqual([
      "Pack99",
      "Voice",
      "Font",
    ]);
    expect(next.nextCursor).toBeUndefined();
    expect(requests).toEqual([
      { creatorId },
      { creatorId, page: { cursor: "next", limit: 100 } },
    ]);
  });

  it("rejects repeating profile cursors instead of looping", async () => {
    const { client } = createClient(({ id }) =>
      rpcResponse({
        jsonrpc: "2.0",
        id,
        result: {
          creator: { id: creator.id, data: creator },
          files,
          assetPacks: [],
          nextCursor: "repeated",
        },
      }),
    );
    await expect(
      client.getCreatorById({ creatorId: creator.id, cursor: "repeated" }),
    ).rejects.toThrow();
  });

  it("reads a creator's profile and free packs in one request", async () => {
    const { client, fetchImpl } = createClient(() =>
      rpcResponse({
        jsonrpc: "2.0",
        id: 1,
        result: {
          creator: {
            id: "Cr8rCreatorOne01",
            data: {
              schemaVersion: 1,
              status: "PUBLISHED",
              name: "Creator One",
              handle: null,
              description: "Makes transitions.\n\n  Free to use.  ",
              avatarFileId: "FiCreatorAvatar1",
              links: [
                { label: "X", url: "https://x.example/creator" },
                { label: "Plain", url: "http://insecure.example" },
                { label: "Script", url: "javascript:alert(1)" },
              ],
            },
          },
          // Packs carry card data and no creator of their own.
          assetPacks: [
            { id: "AsPkPackTwo00001", data: packItem("AsPkPackTwo00001").data },
            {
              id: "AsPkPaidPack0001",
              data: packItem("AsPkPaidPack0001", {
                pricing: { type: "PAID", amountMinor: 499, currency: "USD" },
              }).data,
            },
            {
              id: "AsPkPackOne00001",
              data: packItem("AsPkPackOne00001", {
                coverFileId: null,
                summary: "  Padded summary.  ",
              }).data,
            },
            "not a pack",
          ],
          files,
        },
      }),
    );

    const page = await client.getCreatorById({
      creatorId: "Cr8rCreatorOne01",
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toMatchObject({
      method: "assetStore.getCreatorById",
      params: { creatorId: "Cr8rCreatorOne01" },
    });
    const packCreator = {
      id: "Cr8rCreatorOne01",
      name: "Creator One",
      avatarUrl: "https://files.example/FiCreatorAvatar1",
    };
    expect(page).toEqual({
      creator: {
        ...packCreator,
        description: ["Makes transitions.", "Free to use."],
        links: [{ label: "X", url: "https://x.example/creator" }],
      },
      packs: [
        {
          id: "AsPkPackTwo00001",
          title: "Pack AsPkPackTwo00001",
          summary: "Hand-drawn forest backgrounds.",
          ...packCounts,
          coverUrl: "https://files.example/FiPackCover00001",
          releasedAt: 1786492800000,
          creator: packCreator,
        },
        {
          id: "AsPkPackOne00001",
          title: "Pack AsPkPackOne00001",
          summary: "Padded summary.",
          ...packCounts,
          coverUrl: undefined,
          releasedAt: 1786492800000,
          creator: packCreator,
        },
      ],
    });
  });

  it("reads a creator with no free packs as having none", async () => {
    const { client } = createClient(() =>
      rpcResponse({
        jsonrpc: "2.0",
        id: 1,
        result: {
          creator: { id: "Cr8rCreatorOne01", data: { name: "Creator One" } },
          assetPacks: [
            {
              id: "AsPkPaidPack0001",
              data: packItem("AsPkPaidPack0001", {
                pricing: { type: "PAID", amountMinor: 499, currency: "USD" },
              }).data,
            },
          ],
          files: [],
        },
      }),
    );

    const page = await client.getCreatorById({
      creatorId: "Cr8rCreatorOne01",
    });

    expect(page).toEqual({
      creator: {
        id: "Cr8rCreatorOne01",
        name: "Creator One",
        avatarUrl: undefined,
        description: [],
        links: [],
      },
      packs: [],
    });
  });

  it("reports a creator response without its packs as an unavailable store", async () => {
    const { client } = createClient(() =>
      rpcResponse({
        jsonrpc: "2.0",
        id: 1,
        result: {
          creator: { id: "Cr8rCreatorOne01", data: { name: "Creator One" } },
          files: [],
        },
      }),
    );

    await expect(
      client.getCreatorById({ creatorId: "Cr8rCreatorOne01" }),
    ).rejects.toMatchObject({ code: "asset_store_unavailable" });
  });

  it("reports a missing creator with its own code", async () => {
    const { client } = createClient(() =>
      rpcResponse({
        jsonrpc: "2.0",
        id: 1,
        error: {
          code: -32000,
          message: "Domain error",
          data: {
            code: "RESOURCE_NOT_FOUND",
            details: { resourceType: "CREATOR" },
          },
        },
      }),
    );

    await expect(
      client.getCreatorById({ creatorId: "Cr8rMissing00001" }),
    ).rejects.toMatchObject({ code: "asset_creator_not_found" });
  });

  it("counts a click of a creator's link by its URL, with the device's ID and facts", async () => {
    const { client, fetchImpl } = createClient(
      () => rpcResponse({ jsonrpc: "2.0", id: 1, result: { ok: true } }),
      { getDevice: vi.fn(async () => device) },
    );

    await client.recordCreatorLinkClick({
      creatorId: "Cr8rCreatorOne01",
      url: "https://studio.example/?ref=app&lang=ja#news",
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toMatchObject({
      method: "assetStore.recordCreatorLinkClick",
      params: {
        creatorId: "Cr8rCreatorOne01",
        url: "https://studio.example/?ref=app&lang=ja#news",
        device,
      },
    });
  });

  it("asks nothing for a click when the device can't be read", async () => {
    const { client, fetchImpl } = createClient(
      () => rpcResponse({ jsonrpc: "2.0", id: 1, result: { ok: true } }),
      {
        getDevice: vi.fn(async () => {
          throw new Error("Database unavailable");
        }),
      },
    );

    await client.recordCreatorLinkClick({
      creatorId: "Cr8rCreatorOne01",
      url: "https://studio.example/",
    });

    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("sends the device's ID and facts with each read of a pack, which counts one view", async () => {
    const getDevice = vi.fn(async () => device);
    const { client, fetchImpl } = createClient(packResponse, { getDevice });

    const viewed = await client.getAssetPackById({
      assetPackId: "AsPkPackOne00001",
    });

    expect(sentParams(fetchImpl)).toEqual([
      { assetPackId: "AsPkPackOne00001", device },
    ]);
    expect(viewed).toMatchObject({ id: "AsPkPackOne00001", manifest });
  });

  it("sends no device on the pack list or a creator's page", async () => {
    const getDevice = vi.fn(async () => device);
    const { client, fetchImpl } = createClient(
      () =>
        rpcResponse({
          jsonrpc: "2.0",
          id: 1,
          result: {
            items: [],
            files: [],
            nextCursor: null,
            creator: {
              id: "Cr8rCreatorOne01",
              data: { name: "Creator One" },
            },
            assetPacks: [],
          },
        }),
      { getDevice },
    );

    await client.listAssetPacks();
    await client.getCreatorById({ creatorId: "Cr8rCreatorOne01" });

    for (const params of sentParams(fetchImpl)) {
      expect(params).not.toHaveProperty("device");
    }
    expect(getDevice).not.toHaveBeenCalled();
  });

  it("still reads the pack, without a device, when the device can't be read", async () => {
    const { client, fetchImpl } = createClient(packResponse, {
      getDevice: vi.fn(async () => {
        throw new Error("Database unavailable");
      }),
    });

    const pack = await client.getAssetPackById({
      assetPackId: "AsPkPackOne00001",
    });

    expect(sentParams(fetchImpl)).toEqual([
      { assetPackId: "AsPkPackOne00001" },
    ]);
    expect(pack).toMatchObject({ id: "AsPkPackOne00001" });
  });

  it("names the app's language when reading a pack, in its standard casing", async () => {
    const languageSent = async (locale) => {
      const { client, fetchImpl } = createClient(packResponse, {
        getDevice: async () => device,
        getLanguage: () => locale,
      });
      await client.getAssetPackById({ assetPackId: "AsPkPackOne00001" });
      const [params] = sentParams(fetchImpl);
      expect(params).toMatchObject({ assetPackId: "AsPkPackOne00001", device });
      return params.language;
    };

    expect(await languageSent("ja")).toBe("ja");
    expect(await languageSent("en")).toBe("en");
    // The app names its Chinese locales in lowercase.
    expect(await languageSent("zh-hans")).toBe("zh-Hans");
    expect(await languageSent("zh-hant")).toBe("zh-Hant");
    expect(await languageSent("pt-br")).toBe("pt-BR");
    expect(await languageSent("es-419")).toBe("es-419");
    expect(await languageSent("zh-Hant-TW")).toBe("zh-Hant-TW");
  });

  it("leaves out a language the store doesn't take, or one that can't be read", async () => {
    const paramsFor = async (getLanguage) => {
      const { client, fetchImpl } = createClient(packResponse, {
        getLanguage,
      });
      const pack = await client.getAssetPackById({
        assetPackId: "AsPkPackOne00001",
      });
      expect(pack).toMatchObject({ id: "AsPkPackOne00001" });
      return sentParams(fetchImpl)[0];
    };

    for (const locale of [
      undefined,
      null,
      "",
      1,
      "not a language",
      "en-US-u-ca-gregory",
      "de-DE-1996",
      "x-private",
    ]) {
      expect(await paramsFor(() => locale)).toEqual({
        assetPackId: "AsPkPackOne00001",
      });
    }
    expect(
      await paramsFor(() => {
        throw new Error("Locale service unavailable");
      }),
    ).toEqual({ assetPackId: "AsPkPackOne00001" });
  });

  it("names no language on the pack list, a creator's page or a package", async () => {
    const getLanguage = vi.fn(() => "ja");
    const { client, fetchImpl } = createClient(
      ({ method }) =>
        method === "assetStore.getAssetPackDownloadUrl"
          ? downloadResponse()
          : rpcResponse({
              jsonrpc: "2.0",
              id: 1,
              result: {
                items: [],
                files: [],
                nextCursor: null,
                creator: {
                  id: "Cr8rCreatorOne01",
                  data: { name: "Creator One" },
                },
                assetPacks: [],
              },
            }),
      { getLanguage },
    );

    await client.listAssetPacks();
    await client.getCreatorById({ creatorId: "Cr8rCreatorOne01" });
    await client.getAssetPackDownload({
      assetPackId: "AsPkPackOne00001",
      countDownload: true,
    });

    expect(sentParams(fetchImpl)).toHaveLength(3);
    for (const params of sentParams(fetchImpl)) {
      expect(params).not.toHaveProperty("language");
    }
    expect(getLanguage).not.toHaveBeenCalled();
  });

  it("asks for the package's signed URL without the device, counting no download", async () => {
    const getDevice = vi.fn(async () => device);
    const { client, fetchImpl } = createClient(downloadResponse, {
      getDevice,
    });

    const download = await client.getAssetPackDownload({
      assetPackId: "AsPkPackOne00001",
    });

    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toMatchObject({
      method: "assetStore.getAssetPackDownloadUrl",
      params: { assetPackId: "AsPkPackOne00001" },
    });
    expect(sentParams(fetchImpl)).toEqual([
      { assetPackId: "AsPkPackOne00001" },
    ]);
    expect(getDevice).not.toHaveBeenCalled();
    expect(download).toEqual({
      url: signedPackageUrl,
      expiresAt: 1786579800000,
      size: 40_234_531,
      directoryOffset: 40_228_607,
      directorySize: 5902,
    });
  });

  it("sends the device's ID and facts when an import starts, which counts one download", async () => {
    const { client, fetchImpl } = createClient(downloadResponse, {
      getDevice: vi.fn(async () => device),
    });

    await client.getAssetPackDownload({
      assetPackId: "AsPkPackOne00001",
      countDownload: true,
    });

    expect(sentParams(fetchImpl)).toEqual([
      { assetPackId: "AsPkPackOne00001", device },
    ]);
  });

  it("still asks for the package, without a device, when the device can't be read", async () => {
    const { client, fetchImpl } = createClient(downloadResponse, {
      getDevice: vi.fn(async () => {
        throw new Error("Database unavailable");
      }),
    });

    await expect(
      client.getAssetPackDownload({
        assetPackId: "AsPkPackOne00001",
        countDownload: true,
      }),
    ).resolves.toMatchObject({ url: signedPackageUrl });
    expect(sentParams(fetchImpl)).toEqual([
      { assetPackId: "AsPkPackOne00001" },
    ]);
  });

  it.each([
    ["no URL", { downloadUrl: undefined }],
    ["a URL that is not on the web", { downloadUrl: "file:///package.zip" }],
    ["no expiry", { expiresAt: undefined }],
    ["a directory past its end", { directoryOffset: 40_234_000 }],
    ["an empty directory", { directorySize: 0 }],
  ])(
    "treats a package download with %s as unavailable",
    async (_name, change) => {
      const { client } = createClient(() => downloadResponse(change));

      await expect(
        client.getAssetPackDownload({ assetPackId: "AsPkPackOne00001" }),
      ).rejects.toMatchObject({ code: "asset_store_unavailable" });
    },
  );

  it("reports a pack no longer listed as missing when its package is asked for", async () => {
    const { client } = createClient(() =>
      rpcResponse({
        jsonrpc: "2.0",
        id: 1,
        error: {
          code: -32000,
          message: "Domain error",
          data: {
            code: "RESOURCE_NOT_FOUND",
            details: { resourceType: "ASSET_PACK" },
          },
        },
      }),
    );

    await expect(
      client.getAssetPackDownload({ assetPackId: "AsPkMissing00001" }),
    ).rejects.toMatchObject({ code: "asset_pack_not_found" });
  });

  it("reports a failed view like any failed read of the pack", async () => {
    const { client } = createClient(() => new Response("", { status: 503 }), {
      getDevice: async () => device,
    });

    await expect(
      client.getAssetPackById({ assetPackId: "AsPkPackOne00001" }),
    ).rejects.toMatchObject({ code: "asset_store_unavailable" });
  });

  it("reports a missing pack separately from an unavailable store", async () => {
    const { client } = createClient(() =>
      rpcResponse({
        jsonrpc: "2.0",
        id: 1,
        error: {
          code: -32000,
          message: "Domain error",
          data: {
            code: "RESOURCE_NOT_FOUND",
            details: { resourceType: "ASSET_PACK" },
          },
        },
      }),
    );

    await expect(
      client.getAssetPackById({ assetPackId: "AsPkMissing00001" }),
    ).rejects.toMatchObject({ code: "asset_pack_not_found" });
  });

  it.each([
    ["its manifest", { manifest: undefined }],
    ["its media files", { mediaFiles: undefined }],
  ])("treats a pack without %s as unavailable", async (_name, change) => {
    const { client } = createClient(() =>
      rpcResponse({
        jsonrpc: "2.0",
        id: 1,
        result: {
          assetPack: {
            id: "AsPkPackOne00001",
            data: packItem("AsPkPackOne00001").data,
          },
          creator,
          files,
          manifest,
          mediaFiles,
          ...change,
        },
      }),
    );

    await expect(
      client.getAssetPackById({ assetPackId: "AsPkPackOne00001" }),
    ).rejects.toMatchObject({ code: "asset_store_unavailable" });
  });

  it("treats a pack it may not show as missing", async () => {
    const { client } = createClient(() =>
      rpcResponse({
        jsonrpc: "2.0",
        id: 1,
        result: {
          assetPack: {
            id: "AsPkPaidPack0001",
            data: {
              ...packItem("AsPkPaidPack0001").data,
              pricing: { type: "PAID", amountMinor: 499, currency: "USD" },
              package: packagePlace,
            },
          },
          creator,
          files,
          manifest,
          mediaFiles,
        },
      }),
    );

    await expect(
      client.getAssetPackById({ assetPackId: "AsPkPaidPack0001" }),
    ).rejects.toMatchObject({ code: "asset_pack_not_found" });
  });

  it.each([
    ["an HTTP error", () => new Response("", { status: 503 })],
    ["a network failure", () => Promise.reject(new TypeError("offline"))],
    ["invalid JSON", () => new Response("{")],
    [
      "an RPC error",
      () =>
        rpcResponse({
          jsonrpc: "2.0",
          id: 1,
          error: { code: -32602, message: "Invalid params" },
        }),
    ],
    [
      "an unexpected result",
      () => rpcResponse({ jsonrpc: "2.0", id: 1, result: { items: "none" } }),
    ],
    [
      "an oversized response",
      () =>
        new Response("{}", {
          headers: { "content-length": String(2 * 1024 * 1024) },
        }),
    ],
  ])("reports %s as an unavailable store", async (_name, respond) => {
    const { client } = createClient(respond);

    await expect(client.listAssetPacks()).rejects.toMatchObject({
      name: "AssetStoreError",
      code: "asset_store_unavailable",
    });
  });

  describe("image sizes", () => {
    const small = (fileId) => `https://files.example/${fileId}/640`;
    const large = (fileId) => `https://files.example/${fileId}/1920`;
    // An image's entry with its variants, copies at most 640 and 1920 px
    // wide; its `url` is the 1920 px copy.
    const imageWithVariants = (fileId) => ({
      fileId,
      url: large(fileId),
      variants: { width640: small(fileId), width1920: large(fileId) },
    });
    const variantFiles = [
      imageWithVariants("FiPackCover00001"),
      imageWithVariants("FiCreatorAvatar1"),
      imageWithVariants("FiPackShot000001"),
    ];
    const listResponse = (items, listFiles) => () =>
      rpcResponse({
        jsonrpc: "2.0",
        id: 1,
        result: { items, files: listFiles, nextCursor: null },
      });
    const packDetailsResponse =
      ({ data = {}, packFiles = variantFiles, packMediaFiles = mediaFiles }) =>
      () =>
        rpcResponse({
          jsonrpc: "2.0",
          id: 1,
          result: {
            assetPack: {
              id: "AsPkPackOne00001",
              data: {
                ...packItem("AsPkPackOne00001").data,
                package: packagePlace,
                ...data,
              },
            },
            creator,
            files: packFiles,
            manifest,
            mediaFiles: packMediaFiles,
          },
        });
    const creatorResponse = (avatarFileId) => () =>
      rpcResponse({
        jsonrpc: "2.0",
        id: 1,
        result: {
          creator: {
            id: "Cr8rCreatorOne01",
            data: { name: "Creator One", avatarFileId },
          },
          assetPacks: [
            { id: "AsPkPackOne00001", data: packItem("AsPkPackOne00001").data },
          ],
          files: variantFiles,
        },
      });

    it("draws card covers and avatars from their 640 px variant, and the full image when an entry has none", async () => {
      const { client } = createClient(
        listResponse(
          [
            packItem("AsPkPackOne00001"),
            packItem("AsPkPackTwo00001", { coverFileId: "FiPackCover00002" }),
          ],
          [
            ...variantFiles,
            {
              fileId: "FiPackCover00002",
              url: "https://files.example/FiPackCover00002",
            },
          ],
        ),
      );

      const { packs } = await client.listAssetPacks();

      expect(
        packs.map(({ coverUrl, creator }) => [coverUrl, creator.avatarUrl]),
      ).toEqual([
        [small("FiPackCover00001"), small("FiCreatorAvatar1")],
        ["https://files.example/FiPackCover00002", small("FiCreatorAvatar1")],
      ]);
    });

    it.each([
      ["null variants", null],
      [
        "variants without a 640 px copy",
        { width1920: "https://files.example/x" },
      ],
      [
        "a 640 px copy that is not a web URL",
        { width640: "javascript:alert(1)" },
      ],
      ["variants that are not an object", "width640"],
    ])(
      "draws a card's full image when its entry has %s",
      async (_name, variants) => {
        const cover = {
          fileId: "FiPackCover00001",
          url: large("FiPackCover00001"),
          variants,
        };
        const { client } = createClient(
          listResponse([packItem("AsPkPackOne00001")], [cover]),
        );

        const { packs } = await client.listAssetPacks();

        expect(packs[0].coverUrl).toBe(large("FiPackCover00001"));
      },
    );

    it("draws a pack page's cover and description images full size and its creator's avatar small", async () => {
      const { client } = createClient(
        packDetailsResponse({
          data: {
            description: [
              {
                type: "IMAGE",
                fileId: "FiPackShot000001",
                alt: "A diagram",
                width: 1920,
                height: 1080,
              },
            ],
          },
        }),
      );

      const pack = await client.getAssetPackById({
        assetPackId: "AsPkPackOne00001",
      });

      expect(pack.coverUrl).toBe(large("FiPackCover00001"));
      expect(pack.description).toEqual([
        {
          imageUrl: large("FiPackShot000001"),
          alt: "A diagram",
          width: 1920,
          height: 1080,
        },
      ]);
      expect(pack.creator.avatarUrl).toBe(small("FiCreatorAvatar1"));
    });

    it("reads the package's manifest and media files the same whatever `files` carries", async () => {
      // A media file is read by its `url` alone.
      const packMediaFiles = [
        {
          ...mediaFiles[0],
          variants: { width640: "https://files.example/forest/640" },
        },
        mediaFiles[1],
      ];
      const readPackContents = async (packFiles) => {
        const { client } = createClient(
          packDetailsResponse({ packFiles, packMediaFiles }),
        );
        const pack = await client.getAssetPackById({
          assetPackId: "AsPkPackOne00001",
        });
        return { manifest: pack.manifest, mediaFileUrls: pack.mediaFileUrls };
      };

      const withVariants = await readPackContents(variantFiles);

      expect(withVariants).toEqual({
        manifest,
        mediaFileUrls: {
          forest: "https://files.example/FiPackPackage001/forest",
          theme: "https://files.example/FiPackPackage001/theme",
        },
      });
      expect(withVariants).toEqual(await readPackContents(files));
    });

    it("draws a creator page's avatar and pack covers small", async () => {
      const { client } = createClient(creatorResponse("FiCreatorAvatar1"));

      const page = await client.getCreatorById({
        creatorId: "Cr8rCreatorOne01",
      });

      expect(page.creator.avatarUrl).toBe(small("FiCreatorAvatar1"));
      expect(page.packs[0].coverUrl).toBe(small("FiPackCover00001"));
      expect(page.packs[0].creator.avatarUrl).toBe(small("FiCreatorAvatar1"));
    });

    it("leaves out an image whose ID is null, absent or not in `files`", async () => {
      const noAvatar = { id: creator.id, name: creator.name };
      const list = createClient(
        listResponse(
          [
            {
              ...packItem("AsPkPackOne00001", { coverFileId: null }),
              creator: noAvatar,
            },
            packItem("AsPkPackTwo00001", { coverFileId: "FiPackCoverGone1" }),
          ],
          variantFiles,
        ),
      ).client;
      const details = createClient(
        packDetailsResponse({
          data: {
            coverFileId: null,
            description: [
              { type: "PARAGRAPH", children: [{ text: "About" }] },
              {
                type: "IMAGE",
                fileId: "FiPackShotGone01",
                width: 1,
                height: 1,
              },
            ],
          },
        }),
      ).client;
      const creatorPage = createClient(creatorResponse(null)).client;

      const { packs } = await list.listAssetPacks();
      const pack = await details.getAssetPackById({
        assetPackId: "AsPkPackOne00001",
      });
      const page = await creatorPage.getCreatorById({
        creatorId: "Cr8rCreatorOne01",
      });

      expect(packs[0].coverUrl).toBeUndefined();
      expect(packs[0].creator.avatarUrl).toBeUndefined();
      expect(packs[1].coverUrl).toBeUndefined();
      expect(pack.coverUrl).toBeUndefined();
      expect(pack.description).toEqual([{ text: "About" }]);
      expect(page.creator.avatarUrl).toBeUndefined();
      expect(page.packs[0].creator.avatarUrl).toBeUndefined();
    });
  });
});
