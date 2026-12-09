import CryptoKit
import Foundation

/**
 Builds for RouteVN Publisher, uploaded with an upload code. A build is
 written to a file in this app's own temporary folder, hashed, then sent from
 disk as the last part of a signed form POST, so a file of up to 2 GiB never
 passes through the webview or into memory. Only files in that folder can be
 sent or discarded. Failures are CodedErrors: buildFailed, tooLarge,
 uploadFailed, cancelled, notABuild and discardFailed.
 */
enum PublisherBuilds {
    /// The largest build the server takes.
    static let maxBuildBytes: UInt64 = 2 * 1024 * 1024 * 1024

    static var folder: URL {
        FileManager.default.temporaryDirectory.appendingPathComponent(
            "routevn-publisher-builds",
            isDirectory: true
        )
    }

    /// An entry of a ZIP Creator lists, such as an asset pack's or a project
    /// template's: a file on disk, bytes it made such as a manifest, or a
    /// folder.
    enum ZipEntry {
        case file(name: String, url: URL)
        case bytes(name: String, data: Data)
        case folder(name: String)
    }

    /// Writes a build to a new file in `folder` with `write`, then reads its
    /// size and SHA-256: `{ path, sizeBytes, sha256 }`. A build over 2 GiB,
    /// or one that fails, leaves no file behind.
    static func build(
        in folder: URL = folder,
        suffix: String,
        write: (URL) throws -> Void
    ) throws -> [String: Any] {
        let url: URL
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            url = folder.appendingPathComponent("build-\(UUID().uuidString)\(suffix)")
            guard FileManager.default.createFile(atPath: url.path, contents: nil) else {
                throw CocoaError(.fileWriteUnknown, userInfo: [NSFilePathErrorKey: url.path])
            }
        } catch {
            throw buildFailed(error)
        }
        do {
            try write(url)
            let digest = try digest(fileURL: url)
            guard digest.sizeBytes <= maxBuildBytes else {
                throw CodedError(
                    "tooLarge",
                    "the build is \(digest.sizeBytes) bytes, the limit is \(maxBuildBytes)"
                )
            }
            return [
                "path": url.path,
                "sizeBytes": NSNumber(value: digest.sizeBytes),
                "sha256": digest.sha256
            ]
        } catch {
            try? FileManager.default.removeItem(at: url)
            throw buildFailed(error)
        }
    }

    /// Writes a ZIP of `entries`, in order and stored, as a build, as
    /// `build` does. Each file is copied from disk a chunk at a time.
    /// Progress counts the bytes written of the entries.
    static func createZipBuild(
        in folder: URL = folder,
        entries: [ZipEntry],
        progress: TransferProgress? = nil
    ) throws -> [String: Any] {
        // Every file's size is read first, so a missing file or a build over
        // the limit fails before anything is written.
        var total: UInt64 = 0
        for entry in entries {
            switch entry {
            case .file(_, let url):
                total += try fileSize(url)
            case .bytes(_, let data):
                total += UInt64(data.count)
            case .folder:
                break
            }
        }
        guard total <= maxBuildBytes else {
            throw CodedError("tooLarge", "the entries are \(total) bytes, the limit is \(maxBuildBytes)")
        }
        return try build(in: folder, suffix: ".zip") { url in
            let writer = try RouteVNZipStreamWriter(fileURL: url)
            var written: UInt64 = 0
            progress?.start(total: total)
            for entry in entries {
                switch entry {
                case .folder(let name):
                    try writer.addFolderEntry(name: name)
                case .bytes(let name, let data):
                    try writer.addDataEntry(name: name, data: data)
                    written += UInt64(data.count)
                    progress?.update(current: written)
                case .file(let name, let fileURL):
                    try writer.addFileEntry(name: name, fileURL: fileURL) { count in
                        written += count
                        progress?.update(current: written)
                    }
                }
            }
            _ = try writer.finalize()
            progress?.finish(current: written)
        }
    }

    /// The size and SHA-256 of each file in `urls`, such as the project files
    /// a template's manifest lists, read in the order given. Progress counts
    /// the bytes read.
    static func digestFiles(_ urls: [URL], progress: TransferProgress? = nil) throws -> [[String: Any]] {
        do {
            var total: UInt64 = 0
            for url in urls {
                total += try fileSize(url)
            }
            progress?.start(total: total)
            var done: UInt64 = 0
            var digests: [[String: Any]] = []
            for url in urls {
                let digest = try digest(fileURL: url) { count in
                    done += count
                    progress?.update(current: done)
                }
                digests.append([
                    "sizeBytes": NSNumber(value: digest.sizeBytes),
                    "sha256": digest.sha256
                ])
            }
            progress?.finish(current: done)
            return digests
        } catch {
            throw buildFailed(error)
        }
    }

    /// A path the app gave out for a build: a regular file directly in the
    /// builds folder, never the folder itself or another folder. A build that
    /// is already gone still counts, so discarding it twice is fine.
    static func ownedBuild(_ path: String, folder: URL = folder) throws -> URL {
        let url = URL(fileURLWithPath: path).standardizedFileURL
        let name = url.lastPathComponent
        let parent = url.deletingLastPathComponent().resolvingSymlinksInPath()
        let owner = folder.standardizedFileURL.resolvingSymlinksInPath()
        guard !["", ".", "..", "/"].contains(name), parent.path == owner.path else {
            throw CodedError("notABuild", "not a build this app made")
        }
        // The item's own type, not what a symlink points to.
        if let attributes = try? FileManager.default.attributesOfItem(atPath: url.path),
           attributes[.type] as? FileAttributeType != .typeRegular {
            throw CodedError("notABuild", "not a build this app made")
        }
        return url
    }

    /// Deletes a build. One that is already gone is fine.
    static func discard(_ path: String, folder: URL = folder) throws {
        let url = try ownedBuild(path, folder: folder)
        guard FileManager.default.fileExists(atPath: url.path) else {
            return
        }
        do {
            try FileManager.default.removeItem(at: url)
        } catch {
            throw CodedError("discardFailed", error.localizedDescription)
        }
    }

    static func fileSize(_ url: URL) throws -> UInt64 {
        do {
            let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
            return (attributes[.size] as? NSNumber)?.uint64Value ?? 0
        } catch {
            throw buildFailed(error)
        }
    }

    private static func digest(
        fileURL: URL,
        onRead: (UInt64) -> Void = { _ in }
    ) throws -> (sizeBytes: UInt64, sha256: String) {
        var hasher = SHA256()
        var size: UInt64 = 0
        try forEachFileChunk(fileURL) { data in
            hasher.update(data: data)
            size += UInt64(data.count)
            onRead(UInt64(data.count))
        }
        let sha256 = hasher.finalize().map { String(format: "%02x", $0) }.joined()
        return (size, sha256)
    }

    private static func buildFailed(_ error: Error) -> Error {
        error is CodedError ? error : CodedError("buildFailed", error.localizedDescription)
    }
}

/**
 POSTs a build to a prepared upload's signed form: the form's fields in
 order, then the file last, streamed from disk with a Content-Length. Only
 https URLs are accepted, and http to a loopback host in debug builds. The
 session follows no redirects; any status but 2xx fails. One upload runs at a
 time. Each upload has an export ID, and `cancel(exportId:)` stops the upload
 with that ID, whether it is running or has yet to start.
 */
final class PublisherUploader: NSObject, URLSessionDataDelegate {
    private static let chunkSize = 256 * 1024
    private static let idleTimeout: TimeInterval = 60
    private static let currentLock = NSLock()
    private static var current: PublisherUploader?
    /// The export ID last cancelled. A Cancel can reach native code before
    /// its upload starts; the upload then stops before sending anything.
    private static var cancelledExportId: String?

    private let exportId: String
    private let lock = NSLock()
    private let finished = DispatchSemaphore(value: 0)
    private var task: URLSessionTask?
    private var cancelled = false
    private var transportError: Error?
    private var head = Data()
    private var tail = Data()
    private var fileURL: URL?
    private var size: UInt64 = 0
    private var progress: TransferProgress?

    init(exportId: String) {
        self.exportId = exportId
    }

    /// Stops the upload `exportId`, which then fails with `cancelled`, whether
    /// it is running or has yet to start.
    static func cancel(exportId: String) {
        currentLock.lock()
        cancelledExportId = exportId
        let uploader = current?.exportId == exportId ? current : nil
        currentLock.unlock()
        uploader?.cancel()
    }

    static func validate(_ spec: String, allowLoopbackHttp: Bool) throws -> URL {
        guard
            let url = URL(string: spec),
            let scheme = url.scheme?.lowercased(),
            let host = url.host?.lowercased(),
            !host.isEmpty
        else {
            throw CodedError("uploadFailed", "the upload URL cannot be parsed")
        }
        guard url.user == nil, url.password == nil else {
            throw CodedError("uploadFailed", "the upload URL has credentials")
        }
        let isLoopback = ["localhost", "127.0.0.1", "::1", "[::1]"].contains(host)
        guard scheme == "https" || (scheme == "http" && isLoopback && allowLoopbackHttp) else {
            throw CodedError("uploadFailed", "the upload URL is not https")
        }
        return url
    }

    /// The form's text parts, then the head of the file part; the file's
    /// bytes go between this and `formTail`. A field name or value is sent
    /// as it is, so one that could end its part early is refused.
    static func formHead(boundary: String, fields: [(String, String)], fileName: String) throws -> Data {
        var head = ""
        for (name, value) in fields {
            if name.contains(where: { "\r\n\"".contains($0) }) || value.contains(where: { "\r\n".contains($0) }) {
                throw CodedError("uploadFailed", "a form field has a line break or quote")
            }
            head += "--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"\r\n\r\n\(value)\r\n"
        }
        head += "--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(fileName)\"\r\n\r\n"
        return Data(head.utf8)
    }

    static func formTail(boundary: String) -> Data {
        Data("\r\n--\(boundary)--\r\n".utf8)
    }

    /// Sends the build at `fileURL` and waits for the answer. Progress counts
    /// the bytes of the build sent.
    func upload(
        fileURL: URL,
        to url: URL,
        fields: [(String, String)],
        progress: TransferProgress? = nil
    ) throws {
        let size = try PublisherBuilds.fileSize(fileURL)
        let boundary = "routevn-\(UUID().uuidString)"
        let head = try Self.formHead(boundary: boundary, fields: fields, fileName: fileURL.lastPathComponent)
        let tail = Self.formTail(boundary: boundary)

        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        request.setValue(String(UInt64(head.count) + size + UInt64(tail.count)), forHTTPHeaderField: "Content-Length")

        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = Self.idleTimeout
        configuration.timeoutIntervalForResource = .infinity
        // The session retains its delegate; invalidating it breaks that cycle.
        let session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        let task = session.uploadTask(withStreamedRequest: request)

        lock.lock()
        self.head = head
        self.tail = tail
        self.fileURL = fileURL
        self.size = size
        self.progress = progress
        self.task = task
        lock.unlock()
        Self.currentLock.lock()
        let cancelledBeforeStart = Self.cancelledExportId == exportId
        if !cancelledBeforeStart {
            Self.current = self
        }
        Self.currentLock.unlock()
        if cancelledBeforeStart {
            throw CodedError("cancelled", "the upload was cancelled")
        }
        defer {
            Self.currentLock.lock()
            if Self.current === self {
                Self.current = nil
            }
            Self.currentLock.unlock()
        }

        progress?.start(total: size)
        task.resume()
        finished.wait()

        lock.lock()
        let wasCancelled = cancelled
        let transportError = transportError
        lock.unlock()
        if wasCancelled {
            throw CodedError("cancelled", "the upload was cancelled")
        }
        if let transportError {
            throw CodedError("uploadFailed", transportError.localizedDescription)
        }
        guard let response = task.response as? HTTPURLResponse else {
            throw CodedError("uploadFailed", "no HTTP response")
        }
        guard (200..<300).contains(response.statusCode) else {
            throw CodedError("uploadFailed", "HTTP \(response.statusCode)")
        }
        progress?.finish(current: size)
    }

    private func cancel() {
        lock.lock()
        cancelled = true
        let task = task
        lock.unlock()
        task?.cancel()
    }

    /// Writes the body into a bound stream pair on its own thread. Writing to
    /// an unscheduled stream blocks until the session has read enough, so
    /// only a chunk is in memory at a time. Once the session closes its end,
    /// a write fails and the thread stops.
    private func makeBodyStream() -> InputStream? {
        lock.lock()
        let head = head
        let tail = tail
        let fileURL = fileURL
        lock.unlock()
        guard let fileURL else {
            return nil
        }
        var input: InputStream?
        var output: OutputStream?
        Stream.getBoundStreams(withBufferSize: Self.chunkSize, inputStream: &input, outputStream: &output)
        guard let input, let output else {
            return nil
        }
        let body = BodyStream(output: output)
        let thread = Thread {
            let output = body.output
            output.open()
            defer { output.close() }
            guard Self.write(head, to: output), let file = try? FileHandle(forReadingFrom: fileURL) else {
                return
            }
            defer { try? file.close() }
            while let chunk = try? file.read(upToCount: Self.chunkSize), !chunk.isEmpty {
                guard Self.write(chunk, to: output) else {
                    return
                }
            }
            _ = Self.write(tail, to: output)
        }
        thread.name = "RouteVN publisher upload body"
        thread.start()
        return input
    }

    /// The writing end, handed to the body's thread, which alone uses it.
    private struct BodyStream: @unchecked Sendable {
        let output: OutputStream
    }

    private static func write(_ data: Data, to output: OutputStream) -> Bool {
        data.withUnsafeBytes { buffer -> Bool in
            guard let base = buffer.bindMemory(to: UInt8.self).baseAddress else {
                return true
            }
            var offset = 0
            while offset < buffer.count {
                let written = output.write(base + offset, maxLength: buffer.count - offset)
                if written <= 0 {
                    return false
                }
                offset += written
            }
            return true
        }
    }

    // MARK: URLSessionTaskDelegate

    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        needNewBodyStream completionHandler: @escaping (InputStream?) -> Void
    ) {
        completionHandler(makeBodyStream())
    }

    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        didSendBodyData bytesSent: Int64,
        totalBytesSent: Int64,
        totalBytesExpectedToSend: Int64
    ) {
        lock.lock()
        let headBytes = Int64(head.count)
        let size = size
        let progress = progress
        lock.unlock()
        let sent = UInt64(max(0, totalBytesSent - headBytes))
        progress?.update(current: min(sent, size))
    }

    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest,
        completionHandler: @escaping (URLRequest?) -> Void
    ) {
        completionHandler(nil)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        lock.lock()
        transportError = error
        lock.unlock()
        finished.signal()
    }
}
