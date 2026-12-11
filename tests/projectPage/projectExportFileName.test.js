import { describe, expect, it } from "vitest";
import { toProjectExportFileName } from "../../src/pages/project/support/projectExportFileName.js";

const byteLength = (text) => new TextEncoder().encode(text).length;

describe("toProjectExportFileName", () => {
  const date = new Date(2026, 0, 5, 7, 8, 9);

  it("names the zip after the project and the local time of the export", () => {
    expect(toProjectExportFileName("Project One", date)).toBe(
      "Project One-20260105-070809.zip",
    );
  });

  it("replaces characters a file name cannot hold", () => {
    expect(toProjectExportFileName(' A/B\\C:D*E?F"G<H>I|J ', date)).toBe(
      "A B C D E F G H I J-20260105-070809.zip",
    );
    expect(
      toProjectExportFileName("Project\u0000One\nTwo\uD800Three", date),
    ).toBe("Project One Two Three-20260105-070809.zip");
  });

  it("never starts the name with a dot, which would hide the file", () => {
    expect(toProjectExportFileName("..Draft.", date)).toBe(
      "Draft-20260105-070809.zip",
    );
  });

  it("falls back to a generic name for a project without one", () => {
    for (const name of ["  ", " . ", "/:*", undefined]) {
      expect(toProjectExportFileName(name, date)).toBe(
        "RouteVN Project-20260105-070809.zip",
      );
    }
  });

  it("keeps a long name within the file name limit", () => {
    expect(toProjectExportFileName("a".repeat(120), date)).toBe(
      `${"a".repeat(80)}-20260105-070809.zip`,
    );

    // 90 Japanese characters are 270 bytes in UTF-8; 66 of them fit in 200.
    const japanese = toProjectExportFileName("あ".repeat(90), date);
    expect(japanese).toBe(`${"あ".repeat(66)}-20260105-070809.zip`);
    expect(byteLength(japanese)).toBeLessThanOrEqual(255);

    // Four-byte characters are cut whole, never in half.
    expect(toProjectExportFileName("😀".repeat(60), date)).toBe(
      `${"😀".repeat(50)}-20260105-070809.zip`,
    );
  });
});
