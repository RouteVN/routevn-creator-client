import { createWindowsPlayerApplicationIdentifier } from "./nativeApplicationIdentifier.js";

const WINDOWS_VERSION_PART_MAX = 65535;

const requireWindowsExecutableMetadataValue = ({ value, label }) => {
  const normalizedValue = value?.trim?.();

  if (!normalizedValue) {
    throw new Error(`${label} is required for Windows export.`);
  }

  return normalizedValue;
};

const normalizeWindowsExecutableVersion = (value) => {
  const normalizedValue = requireWindowsExecutableMetadataValue({
    value,
    label: "Windows file version",
  });
  const parts = normalizedValue.split(".");
  const isValidVersion =
    parts.length <= 4 &&
    parts.every((part) => {
      if (!/^\d+$/.test(part)) {
        return false;
      }

      return Number(part) <= WINDOWS_VERSION_PART_MAX;
    });

  if (!isValidVersion) {
    throw new Error(
      "Windows file version must be numeric dot-separated text like 1.0.0",
    );
  }

  return normalizedValue;
};

// The trimmed text, or no value when nothing is left.
const optionalMetadataValue = (value) => {
  const trimmed = value?.trim();
  return trimmed === "" ? undefined : trimmed;
};

// The metadata a Windows executable export sends to the exporter, on every
// host that exports one.
export const normalizeWindowsExecutableMetadata = ({
  title,
  version,
  applicationIdentifier,
  publisher,
  description,
  copyright,
  iconFileId,
}) => {
  return {
    title: requireWindowsExecutableMetadataValue({
      value: title,
      label: "Project title",
    }),
    version: normalizeWindowsExecutableVersion(version),
    applicationIdentifier: createWindowsPlayerApplicationIdentifier(
      applicationIdentifier,
    ),
    publisher: optionalMetadataValue(publisher),
    description: optionalMetadataValue(description),
    copyright: optionalMetadataValue(copyright),
    iconFileId: requireWindowsExecutableMetadataValue({
      value: iconFileId,
      label: "Project icon",
    }),
  };
};
