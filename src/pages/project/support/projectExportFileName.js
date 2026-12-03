const FALLBACK_TITLE = "RouteVN Project";
const MAX_TITLE_CODE_POINTS = 80;
// Leaves room for the timestamp and `.zip` within the 255-byte limit file
// systems put on a file name.
const MAX_TITLE_BYTES = 200;
const encoder = new TextEncoder();

const pad = (value) => String(value).padStart(2, "0");

// The project's name made safe for a file name, by the rules project folders
// use: characters that file systems or storage providers refuse become spaces,
// dots and spaces leave both ends (a leading dot hides the file), and the
// title is cut at whole code points.
const toFileTitle = (name) => {
  const cleaned = (name ?? "")
    .replace(/[\\/:*?"<>|\p{Cc}\p{Cs}]+/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "");
  const codePoints = [...cleaned].slice(0, MAX_TITLE_CODE_POINTS);
  while (encoder.encode(codePoints.join("")).length > MAX_TITLE_BYTES) {
    codePoints.pop();
  }
  return codePoints.join("").trim() || FALLBACK_TITLE;
};

// The suggested name for a project saved as a zip: the project's name, then
// the local time of the export, as in `Project One-20261203-101500.zip`.
export const toProjectExportFileName = (name, date) => {
  const day = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `${toFileTitle(name)}-${day}-${time}.zip`;
};
