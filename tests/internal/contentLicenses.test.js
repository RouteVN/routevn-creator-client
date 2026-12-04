import { describe, expect, it } from "vitest";
import defaultCapability from "../../src-tauri/capabilities/default.json";
import {
  CONTENT_LICENSE_URL_PREFIXES,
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
      summary: undefined,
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
      summary: undefined,
    });
  });

  it("shows a license that still carries terms text by its name alone", () => {
    expect(
      describeContentLicense({
        type: "CUSTOM",
        name: "Custom license",
        text: "You may use these assets in visual novels.\n\nNo NFTs.",
      }),
    ).toStrictEqual({
      name: "Custom license",
      url: undefined,
      summary: undefined,
    });
    expect(
      describeContentLicense({ type: "CUSTOM", text: "No NFTs." }),
    ).toStrictEqual({
      name: "CUSTOM",
      url: undefined,
      summary: undefined,
    });
  });

  it("names the licenses an older store sends by type alone and links their pages", () => {
    expect(describeContentLicense({ type: "CC0-1.0" })).toStrictEqual({
      name: "CC0 1.0",
      url: "https://creativecommons.org/publicdomain/zero/1.0/",
      summary: undefined,
    });
    expect(describeContentLicense({ type: "CC-BY-4.0" })).toStrictEqual({
      name: "CC BY 4.0",
      url: "https://creativecommons.org/licenses/by/4.0/",
      summary: undefined,
    });
  });

  it("shows another license from an older store by its identifier, with no page", () => {
    expect(describeContentLicense({ type: "CC-BY-SA-4.0" })).toStrictEqual({
      name: "CC-BY-SA-4.0",
      url: undefined,
      summary: undefined,
    });
    // Not an object property of the same name.
    expect(describeContentLicense({ type: "constructor" })).toStrictEqual({
      name: "constructor",
      url: undefined,
      summary: undefined,
    });
    expect(describeContentLicense(undefined)).toBeUndefined();
  });

  it("shows the summary lines the store sends, in order, for any license", () => {
    const summary = [
      { label: "Commercial use", value: "Not allowed" },
      { label: "Modifications", value: "Allowed" },
      { label: "Credit", value: "Required" },
      { label: "Sexual content", value: "Allowed" },
    ];
    expect(
      describeContentLicense({
        type: "RouteVN-Asset-1.0",
        name: "RouteVN Asset License 1.0 (NC, CR)",
        url: "https://routevn.com/en/agreement/asset-license/1-0/",
        summary,
      }),
    ).toStrictEqual({
      name: "RouteVN Asset License 1.0 (NC, CR)",
      url: "https://routevn.com/en/agreement/asset-license/1-0/",
      summary: [
        { label: "Commercial use", value: "Not allowed" },
        { label: "Modifications", value: "Allowed" },
        { label: "Credit", value: "Required" },
        { label: "Sexual content", value: "Allowed" },
      ],
    });
    // A license of a type the app has never seen shows its lines the same way.
    expect(
      describeContentLicense({
        type: "Example-License-2.0",
        name: "Example License 2.0",
        url: "https://routevn.com/en/agreement/example-license/2-0/",
        summary: [{ label: "Resale", value: "Not allowed" }],
      }),
    ).toStrictEqual({
      name: "Example License 2.0",
      url: "https://routevn.com/en/agreement/example-license/2-0/",
      summary: [{ label: "Resale", value: "Not allowed" }],
    });
  });

  // The desktop app opens only the pages its opener permission allows, and
  // the store client keeps only a license page on these sites.
  it("lets the desktop app open every license page", () => {
    const allowed = defaultCapability.permissions
      .find((permission) => permission.identifier === "opener:allow-open-url")
      .allow.map(({ url }) => url);

    expect(CONTENT_LICENSE_URL_PREFIXES).toEqual([
      "https://creativecommons.org/",
      "https://routevn.com/",
    ]);
    for (const prefix of CONTENT_LICENSE_URL_PREFIXES) {
      expect(allowed).toContain(`${prefix}*`);
    }
    expect(FALLBACK_LICENSE_URLS).toHaveLength(2);
    for (const url of FALLBACK_LICENSE_URLS) {
      expect(url.startsWith("https://creativecommons.org/")).toBe(true);
    }
  });
});
