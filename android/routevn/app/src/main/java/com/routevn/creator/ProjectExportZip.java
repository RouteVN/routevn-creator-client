package com.routevn.creator;

import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FilterOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.zip.CRC32;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * Writes a project as the zip project import accepts: project.db at the root,
 * and the files directly inside files/ and file-metadata/ under the same
 * names. Media are stored as they are, since they are compressed already; the
 * database and the metadata are deflated. Dot-files, such as unfinished
 * writes, and folders are left out, as backups leave them out.
 */
final class ProjectExportZip {
    private static final int BUFFER_SIZE = 64 * 1024;

    private ProjectExportZip() {}

    /**
     * Writes the zip to output and returns the bytes written. A metadata
     * folder that does not exist is skipped. Leaves output open.
     */
    static long write(
        File projectDatabase,
        File filesRoot,
        File metadataRoot,
        OutputStream output
    ) throws IOException {
        CountingOutputStream counted = new CountingOutputStream(output);
        try (
            ZipOutputStream zip = new ZipOutputStream(
                new BufferedOutputStream(counted, BUFFER_SIZE)
            )
        ) {
            addDeflated(zip, "project.db", projectDatabase);
            for (File file : projectFiles(filesRoot)) {
                addStored(zip, "files/" + file.getName(), file);
            }
            if (metadataRoot.exists()) {
                for (File file : projectFiles(metadataRoot)) {
                    addDeflated(zip, "file-metadata/" + file.getName(), file);
                }
            }
        }
        return counted.count;
    }

    private static List<File> projectFiles(File directory) throws IOException {
        File[] children = directory.listFiles();
        if (children == null) {
            throw new IOException(
                "Failed to read the project folder " + directory.getName() + "."
            );
        }
        List<File> files = new ArrayList<>();
        for (File child : children) {
            if (!child.getName().startsWith(".") && child.isFile()) {
                files.add(child);
            }
        }
        Collections.sort(files, (left, right) -> left.getName().compareTo(right.getName()));
        return files;
    }

    private static void addDeflated(ZipOutputStream zip, String name, File file)
        throws IOException {
        ZipEntry entry = new ZipEntry(name);
        entry.setMethod(ZipEntry.DEFLATED);
        entry.setTime(file.lastModified());
        zip.putNextEntry(entry);
        copy(file, zip);
        zip.closeEntry();
    }

    // A stored entry's header carries its size and checksum, so the file is
    // read twice. A file that changes in between fails closeEntry.
    private static void addStored(ZipOutputStream zip, String name, File file)
        throws IOException {
        CRC32 crc = new CRC32();
        long size = 0;
        byte[] buffer = new byte[BUFFER_SIZE];
        try (InputStream input = new FileInputStream(file)) {
            int read;
            while ((read = input.read(buffer)) != -1) {
                crc.update(buffer, 0, read);
                size += read;
            }
        }

        ZipEntry entry = new ZipEntry(name);
        entry.setMethod(ZipEntry.STORED);
        entry.setSize(size);
        entry.setCompressedSize(size);
        entry.setCrc(crc.getValue());
        entry.setTime(file.lastModified());
        zip.putNextEntry(entry);
        copy(file, zip);
        zip.closeEntry();
    }

    private static void copy(File file, OutputStream output) throws IOException {
        byte[] buffer = new byte[BUFFER_SIZE];
        try (InputStream input = new FileInputStream(file)) {
            int read;
            while ((read = input.read(buffer)) != -1) {
                output.write(buffer, 0, read);
            }
        }
    }

    private static final class CountingOutputStream extends FilterOutputStream {
        long count;

        CountingOutputStream(OutputStream output) {
            super(output);
        }

        @Override
        public void write(int value) throws IOException {
            out.write(value);
            count += 1;
        }

        @Override
        public void write(byte[] bytes, int offset, int length) throws IOException {
            out.write(bytes, offset, length);
            count += length;
        }

        // Closing the zip flushes it here but leaves the destination open: the
        // caller owns it.
        @Override
        public void close() throws IOException {
            flush();
        }
    }
}
