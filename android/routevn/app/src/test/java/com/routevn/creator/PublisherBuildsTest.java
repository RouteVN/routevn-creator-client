package com.routevn.creator;

import static org.junit.Assert.*;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class PublisherBuildsTest {
    @Rule
    public TemporaryFolder temporary = new TemporaryFolder();

    private File folder;
    private PublisherBuilds builds;
    private FormServer server;

    @Before
    public void setUp() throws IOException {
        folder = new File(temporary.getRoot(), "publisher-builds");
        builds = new PublisherBuilds(folder, 5_000, 5_000);
    }

    @After
    public void tearDown() {
        if (server != null) {
            server.close();
        }
    }

    private static byte[] bytes(String text) {
        return text.getBytes(StandardCharsets.UTF_8);
    }

    private static String sha256Hex(byte[] data) throws Exception {
        StringBuilder hex = new StringBuilder();
        for (byte value : java.security.MessageDigest.getInstance("SHA-256").digest(data)) {
            hex.append(String.format(Locale.ROOT, "%02x", value & 0xff));
        }
        return hex.toString();
    }

    private PublisherBuilds.Build build(byte[] data) throws CodedException {
        return builds.create(".zip", file -> Files.write(file.toPath(), data));
    }

    private static List<String[]> fields() {
        return Arrays.asList(
            new String[] { "key", "uploads/one" },
            new String[] { "Content-Type", "application/zip" },
            new String[] { "signature", "c2lnbmVk" }
        );
    }

    private static void assertCode(String code, CodedException error) {
        assertEquals(code, error.code);
        assertTrue(error.getMessage(), error.getMessage().startsWith(code + ": "));
    }

    @Test public void writesABuildInItsFolderAndReadsItsSizeAndSha256() throws Exception {
        byte[] data = bytes("Project One build");

        PublisherBuilds.Build build = build(data);

        assertEquals(folder.getCanonicalFile(), build.file.getParentFile().getCanonicalFile());
        assertTrue(build.file.getName().endsWith(".zip"));
        assertEquals(data.length, build.sizeBytes);
        assertEquals(sha256Hex(data), build.sha256);
    }

    @Test public void aFailedBuildLeavesNoFile() {
        CodedException error = assertThrows(CodedException.class, () -> builds.create(".bin", file -> {
            Files.write(file.toPath(), bytes("partial"));
            throw new IllegalStateException("the exporter failed");
        }));

        assertCode("buildFailed", error);
        assertTrue(error.getMessage().contains("the exporter failed"));
        assertArrayEquals(new String[0], folder.list());
    }

    @Test public void aBuildOverTheLimitIsTooLargeAndLeavesNoFile() {
        CodedException error = assertThrows(CodedException.class, () -> builds.create(".zip", file -> {
            try (RandomAccessFile sparse = new RandomAccessFile(file, "rw")) {
                sparse.setLength(PublisherBuilds.MAX_BUILD_BYTES + 1);
            }
        }));

        assertCode("tooLarge", error);
        assertArrayEquals(new String[0], folder.list());
    }

    @Test public void readsEachFilesSizeAndSha256WithProgress() throws Exception {
        File one = temporary.newFile("file-1");
        File two = temporary.newFile("file-2");
        Files.write(one.toPath(), bytes("one"));
        Files.write(two.toPath(), bytes("three"));
        List<long[]> progress = new ArrayList<>();

        List<PublisherBuilds.Digest> digests = PublisherBuilds.digestFiles(
            Arrays.asList(one, two),
            (phase, current, total) -> {
                assertEquals("readFiles", phase);
                progress.add(new long[] { current, total });
            }
        );

        assertEquals(3, digests.get(0).sizeBytes);
        assertEquals(sha256Hex(bytes("one")), digests.get(0).sha256);
        assertEquals(5, digests.get(1).sizeBytes);
        assertEquals(sha256Hex(bytes("three")), digests.get(1).sha256);
        assertArrayEquals(new long[] { 0, 8 }, progress.get(0));
        assertArrayEquals(new long[] { 8, 8 }, progress.get(progress.size() - 1));
    }

    @Test public void aMissingFileFailsTheDigest() {
        File missing = new File(temporary.getRoot(), "gone");
        assertCode("buildFailed", assertThrows(CodedException.class, () ->
            PublisherBuilds.digestFiles(Collections.singletonList(missing), (phase, current, total) -> {})
        ));
    }

    @Test public void postsTheFieldsInOrderThenTheFileFromDisk() throws Exception {
        byte[] data = bytes("Project One build");
        PublisherBuilds.Build build = build(data);
        server = new FormServer("204 No Content", false);
        List<long[]> progress = new ArrayList<>();

        builds.upload(
            "upload-1",
            build.file.getPath(),
            server.url(),
            fields(),
            (phase, current, total) -> {
                assertEquals("upload", phase);
                progress.add(new long[] { current, total });
            }
        );

        FormServer.Request request = server.request.get(5, TimeUnit.SECONDS);
        String boundary = request.header("content-type").replace("multipart/form-data; boundary=", "");
        assertTrue(boundary, boundary.startsWith("routevn-build-"));
        assertNull("a native POST sends no Origin", request.header("origin"));
        String expected =
            "--" + boundary + "\r\nContent-Disposition: form-data; name=\"key\"\r\n\r\nuploads/one\r\n" +
            "--" + boundary + "\r\nContent-Disposition: form-data; name=\"Content-Type\"\r\n\r\napplication/zip\r\n" +
            "--" + boundary + "\r\nContent-Disposition: form-data; name=\"signature\"\r\n\r\nc2lnbmVk\r\n" +
            "--" + boundary + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"" +
            build.file.getName() + "\"\r\n\r\nProject One build\r\n--" + boundary + "--\r\n";
        assertEquals(expected, new String(request.body, StandardCharsets.UTF_8));
        assertArrayEquals(new long[] { 0, data.length }, progress.get(0));
        assertArrayEquals(new long[] { data.length, data.length }, progress.get(progress.size() - 1));
    }

    @Test public void aRejectedPostIsAnUploadFailure() throws Exception {
        PublisherBuilds.Build build = build(bytes("Project One build"));
        server = new FormServer("403 Forbidden", false);

        CodedException error = assertThrows(CodedException.class, () ->
            builds.upload("upload-1", build.file.getPath(), server.url(), fields(), (phase, current, total) -> {})
        );

        assertCode("uploadFailed", error);
        assertTrue(error.getMessage(), error.getMessage().contains("HTTP 403"));
    }

    @Test public void cancellingStopsAStalledUpload() throws Exception {
        byte[] data = new byte[32 * 1024 * 1024];
        PublisherBuilds.Build build = build(data);
        // Reads the headers, then never reads the body, so the upload's
        // writes stall once the socket buffers are full.
        server = new FormServer("204 No Content", true);
        CompletableFuture<CodedException> failure = CompletableFuture.supplyAsync(() -> {
            try {
                builds.upload("upload-1", build.file.getPath(), server.url(), fields(), (phase, current, total) -> {});
                return null;
            } catch (CodedException error) {
                return error;
            }
        });
        server.headersRead.get(5, TimeUnit.SECONDS);
        Thread.sleep(300);

        builds.cancel("upload-1");

        CodedException error = failure.get(5, TimeUnit.SECONDS);
        assertNotNull(error);
        assertCode("cancelled", error);
    }

    @Test public void aCancelThatArrivesBeforeTheUploadStartsStopsIt() throws Exception {
        PublisherBuilds.Build build = build(bytes("Project One build"));
        server = new FormServer("204 No Content", false);

        builds.cancel("upload-1");

        assertCode("cancelled", assertThrows(CodedException.class, () ->
            builds.upload("upload-1", build.file.getPath(), server.url(), fields(), (phase, current, total) -> {})
        ));
        Thread.sleep(200);
        assertFalse("nothing was sent", server.headersRead.isDone());
    }

    @Test public void aCancelForAnotherUploadLeavesThisOneRunning() throws Exception {
        PublisherBuilds.Build build = build(bytes("Project One build"));
        server = new FormServer("204 No Content", false);

        builds.cancel("upload-0");
        builds.upload("upload-1", build.file.getPath(), server.url(), fields(), (phase, current, total) -> {});

        assertTrue(new String(server.request.get(5, TimeUnit.SECONDS).body, StandardCharsets.UTF_8)
            .contains("Project One build"));
    }

    @Test public void cancellingTheRunningUploadStopsAStalledOne() throws Exception {
        PublisherBuilds.Build build = build(new byte[32 * 1024 * 1024]);
        server = new FormServer("204 No Content", true);
        CompletableFuture<CodedException> failure = CompletableFuture.supplyAsync(() -> {
            try {
                builds.upload("upload-1", build.file.getPath(), server.url(), fields(), (phase, current, total) -> {});
                return null;
            } catch (CodedException error) {
                return error;
            }
        });
        server.headersRead.get(5, TimeUnit.SECONDS);
        Thread.sleep(300);

        builds.cancelRunning();

        CodedException error = failure.get(5, TimeUnit.SECONDS);
        assertNotNull(error);
        assertCode("cancelled", error);
    }

    @Test public void onlyBuildsInTheFolderCanBeSentOrDiscarded() throws Exception {
        File outside = temporary.newFile("project.db");
        server = new FormServer("204 No Content", false);

        assertCode("notABuild", assertThrows(CodedException.class, () ->
            builds.upload("upload-1", outside.getPath(), server.url(), fields(), (phase, current, total) -> {})
        ));
        assertCode("notABuild", assertThrows(CodedException.class, () ->
            builds.discard(new File(folder, "../project.db").getPath())
        ));
        assertTrue(outside.exists());
    }

    @Test public void onlyARegularFileDirectlyInTheFolderIsABuild() throws Exception {
        PublisherBuilds.Build build = build(bytes("Project One build"));
        File subfolder = new File(folder, "subfolder");
        assertTrue(subfolder.mkdir());
        File nested = new File(subfolder, "build-nested.zip");
        Files.write(nested.toPath(), bytes("nested"));
        File outside = temporary.newFile("outside.zip");

        assertEquals(build.file.getCanonicalFile(), builds.owned(build.file.getPath()));
        assertEquals(
            new File(folder, "build-gone.zip").getCanonicalFile(),
            builds.owned(new File(folder, "build-gone.zip").getPath())
        );
        for (String path : new String[] {
            folder.getPath(),
            new File(folder, ".").getPath(),
            new File(folder, "..").getPath(),
            new File(folder, "subfolder/..").getPath(),
            subfolder.getPath(),
            nested.getPath(),
            new File(subfolder, "../../outside.zip").getPath(),
            outside.getPath(),
            "",
            null,
        }) {
            assertCode("notABuild", assertThrows("accepted: " + path, CodedException.class, () ->
                builds.owned(path)
            ));
        }
        assertCode("notABuild", assertThrows(CodedException.class, () ->
            builds.discard(subfolder.getPath())
        ));
        assertTrue(subfolder.isDirectory());
    }

    @Test public void aLinkInTheFolderToAFileOutsideIsNotABuild() throws Exception {
        build(bytes("Project One build"));
        File outside = temporary.newFile("project.db");
        File link = new File(folder, "build-link.zip");
        Files.createSymbolicLink(link.toPath(), outside.toPath());

        assertCode("notABuild", assertThrows(CodedException.class, () -> builds.owned(link.getPath())));
        assertCode("notABuild", assertThrows(CodedException.class, () -> builds.discard(link.getPath())));
        assertTrue(outside.exists());
    }

    @Test public void refusesAFieldThatCouldEndItsPart() throws Exception {
        PublisherBuilds.Build build = build(bytes("Project One build"));
        List<String[]> fields = Collections.singletonList(new String[] { "key", "one\r\n--x" });

        assertCode("uploadFailed", assertThrows(CodedException.class, () ->
            builds.upload("upload-1", build.file.getPath(), "http://127.0.0.1:1/form", fields, (phase, current, total) -> {})
        ));
    }

    @Test public void discardsABuildAndAcceptsOneAlreadyGone() throws Exception {
        PublisherBuilds.Build build = build(bytes("Project One build"));

        builds.discard(build.file.getPath());
        builds.discard(build.file.getPath());

        assertFalse(build.file.exists());
    }

    /**
     * Accepts one form POST on a raw ServerSocket and records its headers and
     * body, read by Content-Length. A stalling server reads the headers only.
     */
    private static final class FormServer implements AutoCloseable {
        static final class Request {
            final List<String> headers;
            final byte[] body;

            Request(List<String> headers, byte[] body) {
                this.headers = headers;
                this.body = body;
            }

            String header(String name) {
                for (String line : headers) {
                    int colon = line.indexOf(':');
                    if (colon > 0 && line.substring(0, colon).trim().equalsIgnoreCase(name)) {
                        return line.substring(colon + 1).trim();
                    }
                }
                return null;
            }
        }

        final CompletableFuture<Request> request = new CompletableFuture<>();
        final CompletableFuture<Void> headersRead = new CompletableFuture<>();
        private final ServerSocket serverSocket;

        FormServer(String status, boolean stall) throws IOException {
            serverSocket = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"));
            Thread thread = new Thread(() -> serve(status, stall));
            thread.setDaemon(true);
            thread.start();
        }

        String url() {
            return "http://127.0.0.1:" + serverSocket.getLocalPort() + "/local-storage/incoming";
        }

        private void serve(String status, boolean stall) {
            try (Socket socket = serverSocket.accept()) {
                socket.setReceiveBufferSize(16 * 1024);
                InputStream input = socket.getInputStream();
                List<String> headers = new ArrayList<>();
                String line;
                while (!(line = readLine(input)).isEmpty()) {
                    headers.add(line);
                }
                headersRead.complete(null);
                if (stall) {
                    Thread.sleep(10_000);
                    return;
                }
                long length = 0;
                for (String header : headers) {
                    if (header.toLowerCase(Locale.ROOT).startsWith("content-length:")) {
                        length = Long.parseLong(header.substring(15).trim());
                    }
                }
                byte[] body = new byte[(int) length];
                int offset = 0;
                while (offset < body.length) {
                    int read = input.read(body, offset, body.length - offset);
                    if (read == -1) {
                        break;
                    }
                    offset += read;
                }
                OutputStream output = socket.getOutputStream();
                output.write(("HTTP/1.1 " + status + "\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                    .getBytes(StandardCharsets.US_ASCII));
                output.flush();
                request.complete(new Request(headers, body));
            } catch (Exception error) {
                request.completeExceptionally(error);
                headersRead.completeExceptionally(error);
            }
        }

        private static String readLine(InputStream input) throws IOException {
            ByteArrayOutputStream line = new ByteArrayOutputStream();
            int value;
            while ((value = input.read()) != -1 && value != '\n') {
                if (value != '\r') {
                    line.write(value);
                }
            }
            return line.toString("US-ASCII");
        }

        @Override
        public void close() {
            try {
                serverSocket.close();
            } catch (IOException ignored) {
                // Already closed.
            }
        }
    }
}
