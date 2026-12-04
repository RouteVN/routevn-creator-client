// The license an asset pack or project template is published under, as its
// store page shows it. The asset store sends what to show with the license:
// its `name`, the `url` of its legal text, and for some licenses `summary`
// lines such as "Commercial use: Not allowed". The app shows those as given,
// so it shows a license added after it was released.

// Every license page is on one of these sites, the only ones the desktop app
// lets a license link open (src-tauri/capabilities/default.json).
export const CONTENT_LICENSE_URL_PREFIXES = Object.freeze([
  "https://creativecommons.org/",
  "https://routevn.com/",
]);

// Whether a license page is on a site the app opens license links on.
export const isContentLicenseUrl = (url) =>
  CONTENT_LICENSE_URL_PREFIXES.some((prefix) => url.startsWith(prefix));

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

// A license as a store page shows it, `{ name, url, summary }`, or undefined
// when there is none. The page links `name` to `url`, or shows `name` alone
// without one, and under it one line for each `summary` item, its `label`
// then its `value`. Without a `name` from the store, a license the app knows
// shows as it did before, and another by its `type`.
export const describeContentLicense = (license) => {
  if (!license) return undefined;
  const { type, name, url, summary } = license;
  if (name !== undefined) return { name, url, summary };
  // Own entries only, so an identifier such as `constructor` is not
  // mistaken for one.
  const fallback = Object.hasOwn(FALLBACK_LICENSES, type)
    ? FALLBACK_LICENSES[type]
    : { name: type, url: undefined };
  return { name: fallback.name, url: fallback.url, summary: undefined };
};
