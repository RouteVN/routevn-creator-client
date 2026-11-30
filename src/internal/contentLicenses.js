// The licenses an asset pack or project template is published under, by
// SPDX identifier: the short name the store pages show, which is the same in
// every language, and the license's page.
const CONTENT_LICENSES = Object.freeze({
  "CC0-1.0": {
    name: "CC0 1.0",
    url: "https://creativecommons.org/publicdomain/zero/1.0/",
  },
  "CC-BY-4.0": {
    name: "CC BY 4.0",
    url: "https://creativecommons.org/licenses/by/4.0/",
  },
});

// The pages of the licenses the app knows. The desktop app may open only
// these, so its opener permissions list each one.
export const CONTENT_LICENSE_URLS = Object.freeze(
  Object.values(CONTENT_LICENSES).map(({ url }) => url),
);

// A license as a store page shows it, `{ name, url }`, or undefined when there
// is none. A license the app does not know shows its SPDX identifier, with no
// page to open.
export const describeContentLicense = (license) => {
  if (!license) return undefined;
  // Own entries only, so an identifier such as `constructor` is not
  // mistaken for one.
  if (!Object.hasOwn(CONTENT_LICENSES, license.type)) {
    return { name: license.type, url: undefined };
  }
  const { name, url } = CONTENT_LICENSES[license.type];
  return { name, url };
};
