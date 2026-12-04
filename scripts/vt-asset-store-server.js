// A stand-in asset store for the visual tests, at the address a development
// build calls (http://127.0.0.1:3100/asset-store/rpc). It serves one pack and
// one project template under the RouteVN Asset License, so the VT specs can
// show their pages.
//
// Asset packs are listed only for the search "License One". Every other pack
// request is cut off, as if no store were running, so specs that show the
// store unavailable look as before.

import { createServer } from "node:http";
import { readFileSync } from "node:fs";

const HOST = "127.0.0.1";
const PORT = 3100;
const ORIGIN = `http://${HOST}:${PORT}`;
const PACK_SEARCH = "License One";

// The pack's package, a published reference package with five pictures.
const PACKAGE_DIR = "tests/compat/asset-package/v3/character-sprite-groups";
const manifest = JSON.parse(
  readFileSync(`${PACKAGE_DIR}/asset-package.json`, "utf8"),
);
const mediaFileIds = Object.keys(manifest.repository.files.items);
const coverPng = readFileSync("vt/fixtures/spritesheet.png");

const creator = { id: "Cr8rCreatorOne01", name: "Creator One" };
const files = [{ fileId: "FiCover000000001", url: `${ORIGIN}/files/cover` }];

// A RouteVN Asset License as the store sends it.
const license = {
  type: "RouteVN-Asset-1.0",
  name: "RouteVN Asset License 1.0 (NC, CR)",
  url: "https://routevn.com/en/agreement/asset-license/1-0/",
  summary: [
    { label: "Commercial use", value: "Not allowed" },
    { label: "Modifications", value: "Allowed" },
    { label: "Credit", value: "Required" },
    { label: "Sexual content", value: "Allowed" },
  ],
  options: {
    commercialUse: false,
    modifications: true,
    credit: true,
    sexualContent: true,
  },
};

const paragraph = (text) => ({ type: "PARAGRAPH", children: [{ text }] });

const packData = {
  title: "License Pack One",
  summary: "Character sprites for testing.",
  coverFileId: "FiCover000000001",
  pricing: { type: "FREE" },
  assetCounts: { IMAGES: mediaFileIds.length },
  listedAt: 1786492800000,
};
const pack = { id: "AsPkLicenseOne01", data: packData, creator };

const templateData = {
  title: "License Template One",
  summary: "A starter project for testing.",
  coverFileId: "FiCover000000001",
  pricing: { type: "FREE" },
  resolution: { width: 1920, height: 1080 },
  languages: ["en"],
  listedAt: 1786492800000,
};
const template = { id: "Tp1LicenseOne001", data: templateData, creator };

const results = {
  "assetStore.listAssetPacks": ({ query }) =>
    query === PACK_SEARCH ? { items: [pack], files, nextCursor: null } : null,
  "assetStore.getAssetPackById": ({ assetPackId }) =>
    assetPackId === pack.id
      ? {
          assetPack: {
            id: pack.id,
            data: {
              ...packData,
              description: [paragraph("Five character sprites.")],
              versionName: "1.0.0",
              lastUpdatedAt: 1786579200000,
              license,
            },
          },
          creator,
          files,
          manifest,
          mediaFiles: mediaFileIds.map((id) => ({
            id,
            url: `${ORIGIN}/files/${id}`,
          })),
        }
      : null,
  "assetStore.listProjectTemplates": () => ({
    items: [template],
    files,
    nextCursor: null,
  }),
  "assetStore.getProjectTemplateById": ({ projectTemplateId }) =>
    projectTemplateId === template.id
      ? {
          projectTemplate: {
            id: template.id,
            data: {
              ...templateData,
              description: [paragraph("A short story to start from.")],
              screenshotFileIds: [],
              versionName: "1.0.0",
              lastUpdatedAt: 1786579200000,
              license,
            },
          },
          creator,
          files,
        }
      : null,
};

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-RouteVN-RPC",
};

const sendFile = (response, body) => {
  response.writeHead(200, { ...CORS_HEADERS, "Content-Type": "image/png" });
  response.end(body);
};

const server = createServer((request, response) => {
  const { pathname } = new URL(request.url, ORIGIN);
  if (request.method === "OPTIONS") {
    response.writeHead(204, CORS_HEADERS);
    response.end();
    return;
  }
  if (request.method === "GET" && pathname === "/files/cover") {
    sendFile(response, coverPng);
    return;
  }
  const mediaFileId = pathname.replace(/^\/files\//, "");
  if (request.method === "GET" && mediaFileIds.includes(mediaFileId)) {
    sendFile(response, readFileSync(`${PACKAGE_DIR}/files/${mediaFileId}`));
    return;
  }
  if (request.method !== "POST" || pathname !== "/asset-store/rpc") {
    response.writeHead(404, CORS_HEADERS);
    response.end();
    return;
  }
  let body = "";
  request.on("data", (chunk) => {
    body += chunk;
  });
  request.on("end", () => {
    const { id, method, params } = JSON.parse(body);
    const result = results[method]?.(params);
    if (!result) {
      request.socket.destroy();
      return;
    }
    response.writeHead(200, {
      ...CORS_HEADERS,
      "Content-Type": "application/json",
    });
    response.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
  });
});

server.listen(PORT, HOST);
