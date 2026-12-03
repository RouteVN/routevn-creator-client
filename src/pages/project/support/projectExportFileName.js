const pad = (value) => String(value).padStart(2, "0");

// The suggested name for a project saved as a zip: the project's name, made
// safe for a file name, then the local time of the export, as in
// `Project One-20261203-101500.zip`.
export const toProjectExportFileName = (name, date) => {
  const title =
    (name ?? "").trim().replace(/[\\/:*?"<>|]+/g, "-") || "RouteVN Project";
  const day = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `${title}-${day}-${time}.zip`;
};
