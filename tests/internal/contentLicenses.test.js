import { describe, expect, it } from "vitest";
import defaultCapability from "../../src-tauri/capabilities/default.json";
import {
  CONTENT_LICENSE_URL_PREFIXES,
  FALLBACK_LICENSE_URLS,
  describeOlderContentLicense,
  isContentLicenseUrl,
} from "../../src/internal/contentLicenses.js";

describe("content licenses", () => {
  it("links license pages on Creative Commons and RouteVN only", () => {
    expect(
      isContentLicenseUrl(
        "https://creativecommons.org/licenses/by/4.0/legalcode",
      ),
    ).toBe(true);
    expect(isContentLicenseUrl("https://routevn.com/licenses/standard")).toBe(
      true,
    );
    for (const url of [
      "https://example.com/license",
      "http://creativecommons.org/licenses/by/4.0/",
      "https://creativecommons.org.example.com/licenses/by/4.0/",
      "https://routevn.com.example.com/licenses/standard",
      "https://www.routevn.com/licenses/standard",
      "javascript:alert(1)",
      "",
      undefined,
      1,
    ]) {
      expect(isContentLicenseUrl(url)).toBe(false);
    }
  });

  it("shows the name and page an older store sends with a license", () => {
    expect(
      describeOlderContentLicense({
        type: "CC-BY-NC-4.0",
        name: "CC BY-NC 4.0",
        url: "https://creativecommons.org/licenses/by-nc/4.0/legalcode",
      }),
    ).toEqual({
      name: "CC BY-NC 4.0",
      url: "https://creativecommons.org/licenses/by-nc/4.0/legalcode",
      summary: [],
    });
    // A name without a page shows alone, even for a license the app knows.
    expect(
      describeOlderContentLicense({ type: "CC0-1.0", name: "CC0 1.0" }),
    ).toEqual({ name: "CC0 1.0", url: undefined, summary: [] });
  });

  it("names the licenses an older store sends by type alone and links their pages", () => {
    expect(describeOlderContentLicense({ type: "CC0-1.0" })).toEqual({
      name: "CC0 1.0",
      url: "https://creativecommons.org/publicdomain/zero/1.0/",
      summary: [],
    });
    expect(describeOlderContentLicense({ type: "CC-BY-4.0" })).toEqual({
      name: "CC BY 4.0",
      url: "https://creativecommons.org/licenses/by/4.0/",
      summary: [],
    });
  });

  it("shows another license from an older store by its identifier, with no page", () => {
    expect(describeOlderContentLicense({ type: "CC-BY-SA-4.0" })).toEqual({
      name: "CC-BY-SA-4.0",
      url: undefined,
      summary: [],
    });
    // Not an object property of the same name.
    expect(describeOlderContentLicense({ type: "constructor" })).toEqual({
      name: "constructor",
      url: undefined,
      summary: [],
    });
  });

  it("gives a license from an older store no summary lines, and so no hints", () => {
    for (const license of [
      { type: "CC0-1.0" },
      { type: "CC0-1.0", name: "CC0 1.0" },
      // Whatever else it carries.
      {
        type: "LicenseRef-One",
        name: "License One",
        summary: [{ label: "Credit", value: "Required", hint: "Hint one." }],
        hint: "Hint one.",
        notes: ["Note one."],
      },
    ]) {
      const described = describeOlderContentLicense(license);
      expect(Object.keys(described)).toEqual(["name", "url", "summary"]);
      expect(described.summary).toEqual([]);
    }
  });

  // The desktop app opens only the pages its opener permission allows.
  it("lets the desktop app open every license page", () => {
    const allowed = defaultCapability.permissions
      .find((permission) => permission.identifier === "opener:allow-open-url")
      .allow.map(({ url }) => url);

    for (const prefix of CONTENT_LICENSE_URL_PREFIXES) {
      expect(allowed).toContain(`${prefix}*`);
    }
    expect(FALLBACK_LICENSE_URLS).toHaveLength(2);
    for (const url of FALLBACK_LICENSE_URLS) {
      expect(isContentLicenseUrl(url)).toBe(true);
    }
  });
});
