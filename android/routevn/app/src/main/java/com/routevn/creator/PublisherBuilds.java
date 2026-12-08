package com.routevn.creator;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;

/**
 * Builds for RouteVN Publisher: files in one cache folder that are written
 * natively, read for their size and SHA-256, POSTed from disk to a prepared
 * upload's signed form, then deleted, so a build of up to 2 GiB never passes
 * through the webview. Only files directly in that folder can be uploaded or
 * discarded. Every failure message is "<code>: <detail>", the code one of
 * buildFailed, tooLarge, uploadFailed, cancelled, notABuild or discardFailed.
 */
final class PublisherBuilds {
    /** The largest build RouteVN Publisher takes. */
    static final long MAX_BUILD_BYTES = 2L * 1024 * 1024 * 1024;
    /** A build left behind, as when the app was closed mid-upload, is removed after a day. */
    static final long MAX_AGE_MS = 24L * 60 * 60 * 1000;
    private static final int CHUNK_BYTES = 256 * 1024;

    /** Writes a build to a new, empty file. */
    interface Writer {
        void write(File file) throws Exception;
    }

    static final class Digest {
        final long sizeBytes;
        final String sha256;

        Digest(long sizeBytes, String sha256) {
            this.sizeBytes = sizeBytes;
            this.sha256 = sha256;
        }
    }

    static final class Build {
        final File file;
        final long sizeBytes;
        final String sha256;

        Build(File file, Digest digest) {
            this.file = file;
            this.sizeBytes = digest.sizeBytes;
            this.sha256 = digest.sha256;
        }
    }

    private final File folder;
    private final int connectTimeoutMs;
    private final int readTimeoutMs;
    private final Object uploadLock = new Object();
    // The upload Cancel last named, the one running and its connection; all
    // guarded by uploadLock. A Cancel can reach native code before the upload
    // it names has started, so it is kept until another Cancel replaces it.
    private String cancelledUploadId;
    private String activeUploadId;
    private HttpURLConnection activeConnection;

    PublisherBuilds(File folder) {
        this(folder, 15_000, 60_000);
    }

    PublisherBuilds(File folder, int connectTimeoutMs, int readTimeoutMs) {
        this.folder = folder;
        this.connectTimeoutMs = connectTimeoutMs;
        this.readTimeoutMs = readTimeoutMs;
    }

    /**
     * Writes a build to a new file ending in {@code suffix} with
     * {@code writer}, then reads its size and SHA-256. A build over 2 GiB, or
     * one that fails, leaves no file behind.
     */
    Build create(String suffix, Writer writer) throws CodedException {
        File file = newBuildFile(suffix);
        try {
            try {
                writer.write(file);
            } catch (CodedException error) {
                throw error;
            } catch (Exception error) {
                throw new CodedException("buildFailed", detail(error));
            }
            long size = file.length();
            if (size > MAX_BUILD_BYTES) {
                throw new CodedException(
                    "tooLarge",
                    "the build is " + size + " bytes, the limit is " + MAX_BUILD_BYTES
                );
            }
            return new Build(file, digest(file, read -> {}));
        } catch (Throwable error) {
            file.delete();
            throw error;
        }
    }

    /**
     * The size and SHA-256 of each file, read in the order given. Progress
     * counts the bytes read, as the phase readFiles.
     */
    static List<Digest> digestFiles(List<File> files, NativeExporter.ProgressListener progress)
        throws CodedException {
        long total = 0;
        for (File file : files) {
            if (!file.isFile()) {
                throw new CodedException("buildFailed", "A project file is missing: " + file.getName());
            }
            total += file.length();
        }
        long finalTotal = total;
        progress.onProgress("readFiles", 0, total);
        long[] done = { 0 };
        List<Digest> digests = new ArrayList<>();
        for (File file : files) {
            Digest digest = digest(file, read -> progress.onProgress("readFiles", done[0] + read, finalTotal));
            done[0] += digest.sizeBytes;
            digests.add(digest);
        }
        progress.onProgress("readFiles", done[0], total);
        return digests;
    }

    interface ReadListener {
        void onRead(long bytesRead);
    }

    static Digest digest(File file, ReadListener onRead) throws CodedException {
        MessageDigest sha256;
        try {
            sha256 = MessageDigest.getInstance("SHA-256");
        } catch (Exception error) {
            throw new CodedException("buildFailed", detail(error));
        }
        long size = 0;
        try (InputStream input = new FileInputStream(file)) {
            byte[] buffer = new byte[CHUNK_BYTES];
            int read;
            while ((read = input.read(buffer)) != -1) {
                sha256.update(buffer, 0, read);
                size += read;
                onRead.onRead(size);
            }
        } catch (IOException error) {
            throw new CodedException("buildFailed", detail(error));
        }
        StringBuilder hex = new StringBuilder();
        for (byte value : sha256.digest()) {
            hex.append(String.format("%02x", value & 0xff));
        }
        return new Digest(size, hex.toString());
    }

    /**
     * POSTs a build to a signed form: every field in order, then the file,
     * streamed from disk. Progress counts the file's bytes sent, as the phase
     * upload. {@link #cancel} with its {@code uploadId}, before it starts or
     * while it runs, stops it with the code cancelled.
     */
    void upload(
        String uploadId,
        String path,
        String url,
        List<String[]> fields,
        NativeExporter.ProgressListener progress
    ) throws CodedException {
        File file = owned(path);
        URI uri;
        try {
            uri = FileDownloader.validateUrl(url);
        } catch (CodedException error) {
            throw new CodedException("uploadFailed", error.getMessage());
        }
        checkFields(fields);
        if (!file.isFile()) {
            throw new CodedException("uploadFailed", "The build is missing.");
        }
        long size = file.length();
        String name = file.getName();
        int dot = name.lastIndexOf('.');
        String boundary = "routevn-" + (dot > 0 ? name.substring(0, dot) : name);
        byte[] head = formHead(boundary, fields, name);
        byte[] tail = ("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8);

        HttpURLConnection connection;
        try {
            connection = (HttpURLConnection) uri.toURL().openConnection();
        } catch (IOException error) {
            throw new CodedException("uploadFailed", "Cannot open the URL.");
        }
        synchronized (uploadLock) {
            if (Objects.equals(cancelledUploadId, uploadId)) {
                throw cancelled();
            }
            activeUploadId = uploadId;
            activeConnection = connection;
        }
        try {
            connection.setRequestMethod("POST");
            connection.setDoOutput(true);
            connection.setUseCaches(false);
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(connectTimeoutMs);
            connection.setReadTimeout(readTimeoutMs);
            connection.setFixedLengthStreamingMode(head.length + size + tail.length);
            connection.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);
            progress.onProgress("upload", 0, size);
            try (
                OutputStream output = connection.getOutputStream();
                InputStream input = new FileInputStream(file)
            ) {
                output.write(head);
                byte[] buffer = new byte[CHUNK_BYTES];
                long sent = 0;
                int read;
                while ((read = input.read(buffer)) != -1) {
                    if (isCancelled(uploadId)) {
                        throw cancelled();
                    }
                    output.write(buffer, 0, read);
                    sent += read;
                    progress.onProgress("upload", sent, size);
                }
                output.write(tail);
            }
            int status = connection.getResponseCode();
            if (status < 200 || status >= 300) {
                throw new CodedException("uploadFailed", "HTTP " + status);
            }
            progress.onProgress("upload", size, size);
        } catch (IOException error) {
            if (isCancelled(uploadId)) {
                throw cancelled();
            }
            throw new CodedException("uploadFailed", detail(error));
        } finally {
            synchronized (uploadLock) {
                activeUploadId = null;
                activeConnection = null;
            }
            connection.disconnect();
        }
    }

    /**
     * Stops the upload {@code uploadId}, which then fails with the code
     * cancelled; one that hasn't started yet fails as it starts.
     */
    void cancel(String uploadId) {
        HttpURLConnection connection;
        synchronized (uploadLock) {
            cancelledUploadId = uploadId;
            connection = Objects.equals(activeUploadId, uploadId) ? activeConnection : null;
        }
        disconnect(connection);
    }

    /** Stops whichever upload is running, as when the app is closed. */
    void cancelRunning() {
        HttpURLConnection connection;
        synchronized (uploadLock) {
            if (activeUploadId == null) {
                return;
            }
            cancelledUploadId = activeUploadId;
            connection = activeConnection;
        }
        disconnect(connection);
    }

    private boolean isCancelled(String uploadId) {
        synchronized (uploadLock) {
            return Objects.equals(cancelledUploadId, uploadId);
        }
    }

    // Closes the connection, so a write or a wait for the response that has
    // stalled stops too.
    private static void disconnect(HttpURLConnection connection) {
        if (connection != null) {
            connection.disconnect();
        }
    }

    /** Removes a build; one already gone is fine. */
    void discard(String path) throws CodedException {
        File file = owned(path);
        if (!file.delete() && file.exists()) {
            throw new CodedException("discardFailed", "Cannot remove the build.");
        }
    }

    // A path this class gave out for a build: a regular file, or one already
    // gone, directly in the folder. The path itself is resolved, so "." and
    // "..", a link out of the folder and a folder in it are all refused.
    File owned(String path) throws CodedException {
        try {
            File file = new File(path == null ? "" : path).getCanonicalFile();
            File parent = file.getParentFile();
            if (
                parent != null &&
                parent.equals(folder.getCanonicalFile()) &&
                (file.isFile() || !file.exists())
            ) {
                return file;
            }
        } catch (IOException ignored) {
            // Refused below.
        }
        throw new CodedException("notABuild", "not a build this app made");
    }

    private File newBuildFile(String suffix) throws CodedException {
        if (!folder.isDirectory() && !folder.mkdirs()) {
            throw new CodedException("buildFailed", "Cannot create the builds folder.");
        }
        removeOldBuilds();
        try {
            return File.createTempFile("build-", suffix, folder);
        } catch (IOException error) {
            throw new CodedException("buildFailed", detail(error));
        }
    }

    private void removeOldBuilds() {
        File[] files = folder.listFiles();
        if (files == null) {
            return;
        }
        long cutoff = System.currentTimeMillis() - MAX_AGE_MS;
        for (File file : files) {
            if (file.isFile() && file.lastModified() < cutoff) {
                file.delete();
            }
        }
    }

    // The form's text parts, then the head of the file part; the file's bytes
    // go between this and the closing boundary.
    private static byte[] formHead(String boundary, List<String[]> fields, String fileName) {
        StringBuilder head = new StringBuilder();
        for (String[] field : fields) {
            head.append("--").append(boundary).append("\r\n")
                .append("Content-Disposition: form-data; name=\"").append(field[0]).append("\"\r\n\r\n")
                .append(field[1]).append("\r\n");
        }
        head.append("--").append(boundary).append("\r\n")
            .append("Content-Disposition: form-data; name=\"file\"; filename=\"").append(fileName).append("\"\r\n\r\n");
        return head.toString().getBytes(StandardCharsets.UTF_8);
    }

    // A field name or value is sent as it is, so one that could end its part
    // early is refused.
    private static void checkFields(List<String[]> fields) throws CodedException {
        for (String[] field : fields) {
            if (
                field.length != 2 ||
                field[0].matches("(?s).*[\r\n\"].*") ||
                field[1].matches("(?s).*[\r\n].*")
            ) {
                throw new CodedException("uploadFailed", "a form field has a line break or quote");
            }
        }
    }

    private static CodedException cancelled() {
        return new CodedException("cancelled", "the upload was cancelled");
    }

    private static String detail(Throwable error) {
        String message = error.getMessage();
        return message == null || message.trim().isEmpty()
            ? error.getClass().getSimpleName()
            : message;
    }
}
