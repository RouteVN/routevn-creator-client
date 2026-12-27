import { describe, expect, it } from "vitest";
import defaultCapability from "../../src-tauri/capabilities/default.json";

// The desktop app opens only links its opener allowlist matches, as globs.
const opensOnDesktop = (href) => {
  const { allow } = defaultCapability.permissions.find(
    ({ identifier }) => identifier === "opener:allow-open-url",
  );
  const globToRegExp = (glob) =>
    new RegExp(
      `^${glob
        .replace(/[.+^${}()|[\]\\/]/g, "\\$&")
        .replaceAll("?", ".")
        .replaceAll("*", ".*")}$`,
    );
  return allow.some(({ url }) => globToRegExp(url).test(href));
};

describe("links in the desktop app", () => {
  // An asset store creator can link to any HTTPS site.
  it.each([
    "https://studio.example",
    "https://studio.example/",
    "https://shop.studio.example:8443/packs?ref=app&lang=ja#new",
    "https://x.com/somecreator",
    "https://www.youtube.com/@somecreator",
  ])("opens %s", (url) => {
    expect(opensOnDesktop(url)).toBe(true);
  });

  it.each([
    "http://studio.example/",
    "file:///C:/Windows/System32/calc.exe",
    "ms-settings:",
    "mailto:someone@studio.example",
  ])("does not open %s", (url) => {
    expect(opensOnDesktop(url)).toBe(false);
  });
});
