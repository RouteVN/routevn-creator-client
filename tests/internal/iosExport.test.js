import { describe, expect, it } from "vitest";
import {
  createIosExportCancelledError,
  createIosIpaFileName,
  isIosExportCancelledError,
  isValidIosBuildNumber,
  isValidIosBundleIdentifier,
  isValidIosVersion,
} from "../../src/internal/iosExport.js";

describe("iOS export helpers", () => {
  it("recognizes a cancelled export", () => {
    expect(isIosExportCancelledError(createIosExportCancelledError())).toBe(
      true,
    );
    expect(isIosExportCancelledError({ code: "timed-out" })).toBe(false);
    expect(isIosExportCancelledError(new Error("failed"))).toBe(false);
    expect(isIosExportCancelledError(undefined)).toBe(false);
  });

  it("accepts the versions and build numbers Xcode accepts", () => {
    expect(isValidIosVersion("1.2.3")).toBe(true);
    expect(isValidIosVersion("0.0.0")).toBe(true);
    expect(isValidIosVersion("1.2")).toBe(false);
    expect(isValidIosVersion("1.02.3")).toBe(false);
    expect(isValidIosVersion("1234567890.0.0")).toBe(false);
    expect(isValidIosBuildNumber("1")).toBe(true);
    expect(isValidIosBuildNumber("999999999")).toBe(true);
    expect(isValidIosBuildNumber("0")).toBe(false);
    expect(isValidIosBuildNumber("01")).toBe(false);
    expect(isValidIosBuildNumber("1234567890")).toBe(false);
  });

  it("checks bundle identifiers", () => {
    expect(isValidIosBundleIdentifier("com.example.project-one")).toBe(true);
    expect(isValidIosBundleIdentifier("com.example.project_one")).toBe(false);
    expect(isValidIosBundleIdentifier("game")).toBe(false);
    expect(isValidIosBundleIdentifier(`com.${"a".repeat(160)}`)).toBe(false);
  });

  it("names the IPA", () => {
    expect(createIosIpaFileName("Project: One", "1.2.3")).toBe(
      "Project- One-1.2.3.ipa",
    );
  });
});
