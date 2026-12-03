import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

const readRepoFile = (path) =>
  readFile(new URL(`../../${path}`, import.meta.url), "utf8");

describe("Android export publication safety", () => {
  it("keeps MediaStore downloads pending until a verified write succeeds", async () => {
    const activity = await readRepoFile(
      "android/routevn/app/src/main/java/com/routevn/creator/MainActivity.java",
    );

    expect(activity).toContain(
      "values.put(MediaStore.MediaColumns.IS_PENDING, 1)",
    );
    expect(activity).toContain(
      "publishedValues.put(MediaStore.MediaColumns.IS_PENDING, 0)",
    );
    expect(activity).toContain("writeBytesToUriAndVerify(uri, bytes)");
    expect(activity).toContain("resolver.update(uri, publishedValues");
    expect(activity).toContain("deletePublishedUri(uri)");
  });

  it("verifies a project zip export and deletes it when the export fails", async () => {
    const activity = await readRepoFile(
      "android/routevn/app/src/main/java/com/routevn/creator/MainActivity.java",
    );

    expect(activity).toContain(
      "validateProjectDatabaseForExport(projectDbFile)",
    );
    expect(activity).toContain(
      "boolean cleanupOnFailure = claimPendingSaveDocument(destinationUri)",
    );
    expect(activity).toContain("assertUriSize(destinationUri, writtenSize)");
    expect(activity).toContain('"Failed to save the project ZIP."');
    expect(activity).toContain(
      '" An incomplete output may remain at the selected location. "',
    );
  });

  it("stops a project zip export when the database checkpoint is busy", async () => {
    // The zip holds project.db alone, so changes left in project.db-wal by a
    // busy checkpoint would be missing from it.
    const activity = await readRepoFile(
      "android/routevn/app/src/main/java/com/routevn/creator/MainActivity.java",
    );
    const iosApp = await readRepoFile("ios/routevn/routevn/RouteVNApp.swift");

    // An Android cursor runs its statement only once it is read.
    expect(activity).toContain(
      "if (checkpoint.moveToFirst() && checkpoint.getInt(0) != 0) {",
    );
    expect(iosApp).toContain(
      'if ((checkpoint.first?["busy"] as? NSNumber)?.intValue ?? 0) != 0 {',
    );
    for (const source of [activity, iosApp]) {
      expect(source).toContain(
        '"The project database is busy. Try exporting again."',
      );
    }
  });

  it("validates ZIP structure and tracks picker-created files for cleanup", async () => {
    const activity = await readRepoFile(
      "android/routevn/app/src/main/java/com/routevn/creator/MainActivity.java",
    );
    const adapters = await readRepoFile(
      "src/deps/services/android/projectServiceAdapters.js",
    );

    expect(activity).toContain("validateDistributionZip(outputFile, true)");
    expect(activity).toContain('archive.getEntry("package.bin")');
    expect(activity).toContain("rememberPendingSaveDocument(saveDocumentUri)");
    expect(activity).toContain("claimPendingSaveDocument(destinationUri)");
    expect(activity).toContain("cleanupPendingSaveDocuments()");
    expect(adapters).not.toContain(
      "Native Android ZIP export failed; falling back to JavaScript ZIP.",
    );
  });
});
