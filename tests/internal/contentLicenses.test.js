import { describe, expect, it } from "vitest";
import defaultCapability from "../../src-tauri/capabilities/default.json";
import {
  CONTENT_LICENSE_URL_PREFIX,
  FALLBACK_LICENSE_URLS,
  describeContentLicense,
} from "../../src/internal/contentLicenses.js";

describe("content licenses", () => {
  it("shows the name and page the store sends", () => {
    expect(
      describeContentLicense({
        type: "CC-BY-4.0",
        name: "CC BY 4.0",
        url: "https://creativecommons.org/licenses/by/4.0/legalcode",
      }),
    ).toStrictEqual({
      name: "CC BY 4.0",
      url: "https://creativecommons.org/licenses/by/4.0/legalcode",
    });
    // A license added after this release shows the same way.
    expect(
      describeContentLicense({
        type: "CC-BY-NC-4.0",
        name: "CC BY-NC 4.0",
        url: "https://creativecommons.org/licenses/by-nc/4.0/legalcode",
      }),
    ).toStrictEqual({
      name: "CC BY-NC 4.0",
      url: "https://creativecommons.org/licenses/by-nc/4.0/legalcode",
    });
  });

  it("shows a license that still carries terms text by its name alone", () => {
    expect(
      describeContentLicense({
        type: "CUSTOM",
        name: "Custom license",
        text: "You may use these assets in visual novels.\n\nNo NFTs.",
      }),
    ).toStrictEqual({ name: "Custom license", url: undefined });
    expect(
      describeContentLicense({ type: "CUSTOM", text: "No NFTs." }),
    ).toStrictEqual({ name: "CUSTOM", url: undefined });
  });

  it("names the licenses an older store sends by type alone and links their pages", () => {
    expect(describeContentLicense({ type: "CC0-1.0" })).toStrictEqual({
      name: "CC0 1.0",
      url: "https://creativecommons.org/publicdomain/zero/1.0/",
    });
    expect(describeContentLicense({ type: "CC-BY-4.0" })).toStrictEqual({
      name: "CC BY 4.0",
      url: "https://creativecommons.org/licenses/by/4.0/",
    });
  });

  it("shows another license from an older store by its identifier, with no page", () => {
    expect(describeContentLicense({ type: "CC-BY-SA-4.0" })).toStrictEqual({
      name: "CC-BY-SA-4.0",
      url: undefined,
    });
    // Not an object property of the same name.
    expect(describeContentLicense({ type: "constructor" })).toStrictEqual({
      name: "constructor",
      url: undefined,
    });
    expect(describeContentLicense(undefined)).toBeUndefined();
  });

  // The desktop app opens only the pages its opener permission allows.
  it("lets the desktop app open every license page", () => {
    const allowed = defaultCapability.permissions
      .find((permission) => permission.identifier === "opener:allow-open-url")
      .allow.map(({ url }) => url);

    expect(allowed).toContain(`${CONTENT_LICENSE_URL_PREFIX}*`);
    expect(FALLBACK_LICENSE_URLS).toHaveLength(2);
    for (const url of FALLBACK_LICENSE_URLS) {
      expect(url.startsWith(CONTENT_LICENSE_URL_PREFIX)).toBe(true);
    }
  });
});
