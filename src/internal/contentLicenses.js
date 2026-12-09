// The license an asset pack or project template is published under, as its
// store page shows it: `{ name, url, summary, notes }`. The asset store sends
// what to show beside the pack or template, and the app shows it as given, so
// it shows a license added after it was released.

// The sites a license link may open. The desktop app's opener permission
// allows each of them (src-tauri/capabilities/default.json), so a `url`
// anywhere else is left out.
export const CONTENT_LICENSE_URL_PREFIXES = Object.freeze([
  "https://creativecommons.org/",
  "https://routevn.com/",
]);

export const isContentLicenseUrl = (url) =>
  typeof url === "string" &&
  CONTENT_LICENSE_URL_PREFIXES.some((prefix) => url.startsWith(prefix));

// What to show for the two licenses an older asset store sends by `type`
// alone.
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

// A license from an older asset store, which sends nothing to show beside
// it: by the `name` and `url` it carries, or, without a `name`, by the app's
// own name and page for a license it knows, and by its `type` otherwise. An
// older store sends no summary and no notes.
export const describeOlderContentLicense = ({ type, name, url }) => {
  if (name !== undefined) return { name, url, summary: [], notes: [] };
  // Own entries only, so an identifier such as `constructor` is not
  // mistaken for one.
  const fallback = Object.hasOwn(FALLBACK_LICENSES, type)
    ? FALLBACK_LICENSES[type]
    : { name: type, url: undefined };
  return { name: fallback.name, url: fallback.url, summary: [], notes: [] };
};
