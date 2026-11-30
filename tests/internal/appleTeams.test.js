import { describe, expect, it } from "vitest";
import {
  isValidAppleTeamId,
  pickAppleTeamId,
} from "../../src/internal/appleTeams.js";

describe("Apple teams", () => {
  it("checks team IDs", () => {
    expect(isValidAppleTeamId("ABCDE12345")).toBe(true);
    expect(isValidAppleTeamId("abcde12345")).toBe(false);
    expect(isValidAppleTeamId("ABCDE1234")).toBe(false);
    expect(isValidAppleTeamId(undefined)).toBe(false);
  });

  it("selects the remembered team, else the first paid one", () => {
    const teams = [
      { id: "PERSONAL12", free: true },
      { id: "COMPANY123", free: false },
    ];
    expect(pickAppleTeamId(teams, "PERSONAL12")).toBe("PERSONAL12");
    expect(pickAppleTeamId(teams, "GONE123456")).toBe("COMPANY123");
    expect(pickAppleTeamId(teams, "")).toBe("COMPANY123");
    expect(pickAppleTeamId([{ id: "PERSONAL12", free: true }])).toBe(
      "PERSONAL12",
    );
    expect(pickAppleTeamId([])).toBeUndefined();
  });
});
