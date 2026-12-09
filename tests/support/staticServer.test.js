import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serveStatic } from "./staticServer.js";

describe("serveStatic", () => {
  let root;
  let server;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "rvn-static-server-"));
    await mkdir(path.join(root, "projects"));
    await mkdir(path.join(root, "templates", "files"), { recursive: true });
    await writeFile(path.join(root, "index.html"), "<p>root</p>");
    await writeFile(path.join(root, "projects", "index.html"), "<p>list</p>");
    await writeFile(path.join(root, "templates", "files", "file1"), "bytes");
    await writeFile(path.join(root, "theme.css"), "body {}");
    server = await serveStatic(root);
  });

  afterAll(async () => {
    server.close();
    await rm(root, { recursive: true, force: true });
  });

  const get = async (pathname) => {
    const response = await fetch(`${server.origin}${pathname}`);
    return {
      status: response.status,
      type: response.headers.get("content-type"),
      body: await response.text(),
    };
  };

  it("serves the root's index.html for the site root", async () => {
    expect(await get("/")).toEqual({
      status: 200,
      type: "text/html",
      body: "<p>root</p>",
    });
    expect(await get("")).toMatchObject({ status: 200, body: "<p>root</p>" });
  });

  it("serves a folder's index.html for a path without an extension", async () => {
    expect(await get("/projects")).toEqual({
      status: 200,
      type: "text/html",
      body: "<p>list</p>",
    });
    expect(await get("/projects/")).toMatchObject({
      status: 200,
      body: "<p>list</p>",
    });
  });

  it("serves a file that has no extension", async () => {
    expect(await get("/templates/files/file1")).toEqual({
      status: 200,
      type: "application/octet-stream",
      body: "bytes",
    });
  });

  it("serves a file by its extension's type", async () => {
    expect(await get("/theme.css")).toMatchObject({
      status: 200,
      type: "text/css",
    });
  });

  it("answers 404 for a path that is neither a file nor a folder with an index", async () => {
    expect(await get("/missing")).toMatchObject({ status: 404 });
    expect(await get("/missing.js")).toMatchObject({ status: 404 });
    expect(await get("/templates")).toMatchObject({ status: 404 });
  });
});
