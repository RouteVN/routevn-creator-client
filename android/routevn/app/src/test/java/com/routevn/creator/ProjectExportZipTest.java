package com.routevn.creator;

import static org.junit.Assert.*;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class ProjectExportZipTest {
    private static final long LIMIT = 1_000_000;

    @Rule
    public TemporaryFolder folder = new TemporaryFolder();

    private static byte[] bytes(String text) {
        return text.getBytes(StandardCharsets.UTF_8);
    }

    private static void write(File file, String text) throws IOException {
        file.getParentFile().mkdirs();
        Files.write(file.toPath(), bytes(text));
    }

    /** A stored project: a database, two media files, one MIME type, and what an export leaves out. */
    private File project() throws IOException {
        File root = folder.newFolder("Project One");
        StringBuilder database = new StringBuilder();
        for (int index = 0; index < 200; index += 1) database.append("database ");
        write(new File(root, "project.db"), database.toString());
        write(new File(root, "files/abc"), "image bytes");
        write(new File(root, "files/def.png"), "legacy file name");
        write(new File(root, "files/.routevn-project-write-abc-1.tmp"), "unfinished");
        write(new File(root, "files/folder/inside"), "not media");
        write(new File(root, "file-metadata/abc.mime"), "image/png");
        write(new File(root, "file-metadata/.hidden"), "skip");
        return root;
    }

    private File export(File root, File metadataRoot) throws IOException {
        File zip = new File(folder.getRoot(), "Project One.zip");
        try (OutputStream output = new FileOutputStream(zip)) {
            long written = ProjectExportZip.write(
                new File(root, "project.db"),
                new File(root, "files"),
                metadataRoot,
                output
            );
            assertEquals(zip.length(), written);
        }
        return zip;
    }

    private static List<String> names(File zip) throws Exception {
        List<String> names = new ArrayList<>();
        for (ImportArchive.Entry entry : ImportArchive.list(zip, 100)) {
            names.add(entry.name);
        }
        return names;
    }

    @Test public void writesTheLayoutImportAcceptsAndLeavesOutDotFilesAndFolders() throws Exception {
        File root = project();
        File zip = export(root, new File(root, "file-metadata"));

        assertEquals(
            Arrays.asList("project.db", "files/abc", "files/def.png", "file-metadata/abc.mime"),
            names(zip)
        );
        try (ZipFile archive = new ZipFile(zip)) {
            assertEquals(ZipEntry.DEFLATED, archive.getEntry("project.db").getMethod());
            assertTrue(
                archive.getEntry("project.db").getCompressedSize() <
                    new File(root, "project.db").length()
            );
            assertEquals(ZipEntry.STORED, archive.getEntry("files/abc").getMethod());
            assertEquals(ZipEntry.STORED, archive.getEntry("files/def.png").getMethod());
            assertEquals(ZipEntry.DEFLATED, archive.getEntry("file-metadata/abc.mime").getMethod());
        }
    }

    @Test public void importExtractsTheSameBytes() throws Exception {
        File root = project();
        File zip = export(root, new File(root, "file-metadata"));
        File out = new File(folder.getRoot(), "imported");

        ImportArchive.extract(
            zip,
            out,
            Arrays.asList(
                new ImportArchive.Item("project.db", "project.db"),
                new ImportArchive.Item("files/abc", "files/abc"),
                new ImportArchive.Item("files/def.png", "files/def"),
                new ImportArchive.Item("file-metadata/abc.mime", "file-metadata/abc.mime")
            ),
            LIMIT,
            TransferProgress.NONE
        );

        for (String[] pair : new String[][] {
            { "project.db", "project.db" },
            { "files/abc", "files/abc" },
            { "files/def.png", "files/def" },
            { "file-metadata/abc.mime", "file-metadata/abc.mime" },
        }) {
            assertArrayEquals(
                pair[0],
                Files.readAllBytes(new File(root, pair[0]).toPath()),
                Files.readAllBytes(new File(out, pair[1]).toPath())
            );
        }
    }

    @Test public void skipsAMissingMetadataFolderButFailsForAMissingFilesFolder() throws Exception {
        File root = project();
        File zip = export(root, new File(root, "no-metadata"));
        assertEquals(Arrays.asList("project.db", "files/abc", "files/def.png"), names(zip));

        File noFiles = folder.newFolder("No Files");
        write(new File(noFiles, "project.db"), "database");
        assertThrows(
            IOException.class,
            () -> ProjectExportZip.write(
                new File(noFiles, "project.db"),
                new File(noFiles, "files"),
                new File(noFiles, "file-metadata"),
                new ByteArrayOutputStream()
            )
        );
    }

    @Test public void leavesTheDestinationOpen() throws Exception {
        File root = project();
        boolean[] closed = { false };
        ByteArrayOutputStream output = new ByteArrayOutputStream() {
            @Override public void close() {
                closed[0] = true;
            }
        };

        long written = ProjectExportZip.write(
            new File(root, "project.db"),
            new File(root, "files"),
            new File(root, "file-metadata"),
            output
        );

        assertFalse(closed[0]);
        assertEquals(output.size(), written);
    }
}
