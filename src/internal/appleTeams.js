// An Apple Developer team ID.
export const isValidAppleTeamId = (value) =>
  typeof value === "string" && /^[A-Z0-9]{10}$/.test(value);

// The team an export dialog selects first: the one the game last used when
// Xcode still has it, else the first paid team.
export const pickAppleTeamId = (teams, rememberedTeamId) => {
  if (teams.some((team) => team.id === rememberedTeamId)) {
    return rememberedTeamId;
  }
  return (teams.find((team) => !team.free) ?? teams[0])?.id;
};
