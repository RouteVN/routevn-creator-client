import { describe, expect, it } from "vitest";
import defaultCapability from "../../src-tauri/capabilities/default.json";
import {
  CONTENT_LICENSE_URLS,
  describeContentLicense,
} from "../../src/internal/contentLicenses.js";

describe("content licenses", () => {
  it("names the licenses the store uses and links their pages", () => {
    expect(describeContentLicense({ type: "CC0-1.0" })).toEqual({
      name: "CC0 1.0",
      url: "https://creativecommons.org/publicdomain/zero/1.0/",
    });
    expect(describeContentLicense({ type: "CC-BY-4.0" })).toEqual({
      name: "CC BY 4.0",
      url: "https://creativecommons.org/licenses/by/4.0/",
    });
  });

  it("shows another license by its identifier, with no page", () => {
    expect(describeContentLicense({ type: "CC-BY-SA-4.0" })).toEqual({
      name: "CC-BY-SA-4.0",
      url: undefined,
    });
    // Not an object property of the same name.
    expect(describeContentLicense({ type: "constructor" })).toEqual({
      name: "constructor",
      url: undefined,
    });
    expect(describeContentLicense(undefined)).toBeUndefined();
  });

  // The desktop app opens only the pages its opener permission lists.
  it("lets the desktop app open every license page", () => {
    const allowed = defaultCapability.permissions
      .find((permission) => permission.identifier === "opener:allow-open-url")
      .allow.map(({ url }) => url);

    expect(CONTENT_LICENSE_URLS).toHaveLength(2);
    for (const url of CONTENT_LICENSE_URLS) {
      expect(allowed).toContain(url);
    }
  });
});
