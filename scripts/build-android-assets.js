import { cp, mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)));
const siteDir = join(rootDir, "_site");
const staticAndroidDir = join(rootDir, "static", "android");
const assetsDir = join(
  rootDir,
  "android",
  "routevn",
  "app",
  "src",
  "main",
  "assets",
);

const copyIfPresent = async (from, to) => {
  try {
    await cp(from, to, { recursive: true });
  } catch (error) {
    if (error?.code !== "ENOENT") {
      throw error;
    }
  }
};

await rm(assetsDir, { recursive: true, force: true });
await mkdir(assetsDir, { recursive: true });
await copyIfPresent(join(siteDir, "public"), join(assetsDir, "public"));
await copyIfPresent(join(siteDir, "templates"), join(assetsDir, "templates"));
await copyIfPresent(join(siteDir, "bundle"), join(assetsDir, "bundle"));
await mkdir(join(assetsDir, "web"), { recursive: true });
try {
  await cp(
    join(siteDir, "android", "index.html"),
    join(assetsDir, "web", "index.html"),
  );
} catch (error) {
  if (error?.code !== "ENOENT") {
    throw error;
  }

  await cp(
    join(staticAndroidDir, "index.html"),
    join(assetsDir, "web", "index.html"),
  );
}

// The Android player template lets the Creator export Android APKs on device.
const playerTemplateDir = join(
  rootDir,
  "src-tauri",
  "assets",
  "player-templates",
  "android",
);
await mkdir(join(assetsDir, "player-templates", "android"), {
  recursive: true,
});
for (const fileName of [
  "RouteVNPlayerTemplate.apk",
  "RouteVNPlayerTemplate.json",
  "RouteVNPlayerTemplate.aab",
  "RouteVNPlayerTemplate.aab.json",
]) {
  await copyIfPresent(
    join(playerTemplateDir, fileName),
    join(assetsDir, "player-templates", "android", fileName),
  );
}

// The Windows player template lets the Creator export Windows executables on
// device.
await mkdir(join(assetsDir, "player-templates", "windows"), {
  recursive: true,
});
await copyIfPresent(
  join(
    rootDir,
    "src-tauri",
    "assets",
    "player-templates",
    "windows",
    "RouteVNPlayerTemplate.exe",
  ),
  join(assetsDir, "player-templates", "windows", "RouteVNPlayerTemplate.exe"),
);

console.log(`Android WebView assets copied to ${assetsDir}`);
