// The license an asset pack or project template is published under, as its
// store page shows it. The asset store sends what to show with the license:
// its `name`, the `url` of its legal text, and a Custom license's `text`, its
// terms. The app shows those as given, so it shows a license added after it
// was released.

// Every license page is on this site, the only one the desktop app lets a
// license link open (src-tauri/capabilities/default.json).
export const CONTENT_LICENSE_URL_PREFIX = "https://creativecommons.org/";

// What to show for the two licenses the store had before it sent `name` and
// `url`, which is all an older asset store sends.
const FALLBACK_LICENSES = Object.freeze({
  "CC0-1.0": {
    name: "CC0 1.0",
    url: "https://creativecommons.org/publicdomain/zero/1.0/",
  },
  "CC-BY-4.0": {
    name: "CC BY 4.0",
    url: "https://creativecommons.org/licenses/by/4.0/",
  },
});

export const FALLBACK_LICENSE_URLS = Object.freeze(
  Object.values(FALLBACK_LICENSES).map(({ url }) => url),
);

// A license as a store page shows it, `{ name, url, text }`, or undefined
// when there is none. The page links `name` to `url`, opens `text` from it,
// or shows `name` alone. Without a `name` from the store, a license the app
// knows shows as it did before, and another by its `type`.
export const describeContentLicense = (license) => {
  if (!license) return undefined;
  const { type, name, url, text } = license;
  if (name !== undefined) return { name, url, text };
  // Own entries only, so an identifier such as `constructor` is not
  // mistaken for one.
  const fallback = Object.hasOwn(FALLBACK_LICENSES, type)
    ? FALLBACK_LICENSES[type]
    : { name: type, url: undefined };
  return { name: fallback.name, url: fallback.url, text };
};
