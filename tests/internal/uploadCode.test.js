import { describe, expect, it } from "vitest";
import {
  canUploadToPublisher,
  isUploadFormExpiring,
  normalizeUploadCode,
} from "../../src/internal/uploadCode.js";

describe("normalizeUploadCode", () => {
  it("uppercases a pasted code and drops its spaces and dashes", () => {
    expect(normalizeUploadCode(" k7qm-4xrt ")).toBe("K7QM4XRT");
    expect(normalizeUploadCode("K7QM 4XRT")).toBe("K7QM4XRT");
    expect(normalizeUploadCode("k7\tqm\n4x-rt")).toBe("K7QM4XRT");
  });

  it("refuses anything that isn't eight characters from the code alphabet", () => {
    expect(normalizeUploadCode("")).toBeUndefined();
    expect(normalizeUploadCode("K7QM4XR")).toBeUndefined();
    expect(normalizeUploadCode("K7QM4XRTA")).toBeUndefined();
    // 0, O, 1 and I are left out of the alphabet.
    expect(normalizeUploadCode("K7QM4XR0")).toBeUndefined();
    expect(normalizeUploadCode("K7QM4XRO")).toBeUndefined();
    expect(normalizeUploadCode("K7QM4XR1")).toBeUndefined();
    expect(normalizeUploadCode("K7QM4XRI")).toBeUndefined();
    expect(normalizeUploadCode("K7QM_XRT")).toBeUndefined();
    expect(normalizeUploadCode("K7QM4XRÉ")).toBeUndefined();
  });
});

describe("isUploadFormExpiring", () => {
  it("prepares a form again once under a minute of its ten is left", () => {
    const expiresAt = Date.UTC(2026, 11, 7, 12, 10);
    expect(isUploadFormExpiring({ expiresAt }, expiresAt - 61_000)).toBe(false);
    expect(isUploadFormExpiring({ expiresAt }, expiresAt - 59_000)).toBe(true);
  });
});

describe("canUploadToPublisher", () => {
  it("offers the upload on the apps that build and send it from disk", () => {
    expect(canUploadToPublisher("tauri")).toBe(true);
    expect(canUploadToPublisher("android")).toBe(true);
    expect(canUploadToPublisher("ios")).toBe(true);
    expect(canUploadToPublisher("web")).toBe(false);
  });
});
