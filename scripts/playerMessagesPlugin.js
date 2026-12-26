// Gives the player the `exportedPlayer` text of every app locale. The player
// is built without Rettangoli, and the full catalogs are far too large for it.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";

const MODULE_ID = "virtual:player-messages";
const RESOLVED_MODULE_ID = `\0${MODULE_ID}`;
const rootDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

const loadYaml = (filePath) =>
  yaml.load(readFileSync(path.join(rootDir, filePath), "utf8"));

const loadPlayerMessages = () => {
  const { dir, locales } = loadYaml("rettangoli.config.yaml").fe.i18n;
  return Object.fromEntries(
    locales.map((locale) => [
      locale,
      loadYaml(`${dir}/${locale}.yaml`).exportedPlayer,
    ]),
  );
};

export const playerMessagesPlugin = () => ({
  name: "routevn-player-messages",
  resolveId: (id) => (id === MODULE_ID ? RESOLVED_MODULE_ID : undefined),
  load: (id) =>
    id === RESOLVED_MODULE_ID
      ? `export default ${JSON.stringify(loadPlayerMessages())};`
      : undefined,
});
