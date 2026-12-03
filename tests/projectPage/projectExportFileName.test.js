import { describe, expect, it } from "vitest";
import { toProjectExportFileName } from "../../src/pages/project/support/projectExportFileName.js";

describe("toProjectExportFileName", () => {
  const date = new Date(2026, 0, 5, 7, 8, 9);

  it("names the zip after the project and the local time of the export", () => {
    expect(toProjectExportFileName("Project One", date)).toBe(
      "Project One-20260105-070809.zip",
    );
  });

  it("replaces characters a file name cannot hold", () => {
    expect(toProjectExportFileName(' A/B\\C:D*E?F"G<H>I|J ', date)).toBe(
      "A-B-C-D-E-F-G-H-I-J-20260105-070809.zip",
    );
  });

  it("falls back to a generic name for a project without one", () => {
    expect(toProjectExportFileName("  ", date)).toBe(
      "RouteVN Project-20260105-070809.zip",
    );
    expect(toProjectExportFileName(undefined, date)).toBe(
      "RouteVN Project-20260105-070809.zip",
    );
  });
});
