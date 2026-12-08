import Foundation

/// Checks the publisher builds against disposable fixtures. When
/// ROUTEVN_UPLOAD_TEST_URL is set, it also uploads a build to that URL.
@main
struct PublisherUploadNativeTests {
    static func main() throws {
        let fm = FileManager.default
        let fixture = fm.temporaryDirectory.appendingPathComponent("routevn-publisher-test-\(UUID().uuidString)")
        defer { try? fm.removeItem(at: fixture) }
        let folder = fixture.appendingPathComponent("builds", isDirectory: true)
        let files = fixture.appendingPathComponent("files", isDirectory: true)
        try fm.createDirectory(at: files, withIntermediateDirectories: true)
        let image = files.appendingPathComponent("image-1")
        let imageBytes = Data((0..<300_000).map { UInt8($0 % 251) })
        try imageBytes.write(to: image)

        // A listed ZIP: entries in order, stored, with folder names ending in a slash.
        var events: [(UInt64, UInt64)] = []
        let progress = TransferProgress { current, total in events.append((current, total)) }
        let zip = try PublisherBuilds.createZipBuild(
            in: folder,
            entries: [
                .bytes(name: "manifest.json", data: Data("{}".utf8)),
                .folder(name: "files"),
                .file(name: "files/image-1", url: image)
            ],
            progress: progress
        )
        let zipPath = zip["path"] as! String
        precondition(zipPath.hasPrefix(folder.path + "/build-") && zipPath.hasSuffix(".zip"))
        let zipBytes = try Data(contentsOf: URL(fileURLWithPath: zipPath))
        precondition((zip["sizeBytes"] as! NSNumber).intValue == zipBytes.count)
        precondition((zip["sha256"] as! String).count == 64)
        precondition(events.first! == (0, UInt64(imageBytes.count + 2)))
        precondition(events.last! == (UInt64(imageBytes.count + 2), UInt64(imageBytes.count + 2)))
        let listing = try run("/usr/bin/unzip", ["-Z1", zipPath])
        precondition(listing == "manifest.json\nfiles/\nfiles/image-1\n", listing)
        _ = try run("/usr/bin/unzip", ["-tq", zipPath])
        let extracted = fixture.appendingPathComponent("extracted")
        _ = try run("/usr/bin/unzip", ["-q", zipPath, "-d", extracted.path])
        let extractedImage = try Data(contentsOf: extracted.appendingPathComponent("files/image-1"))
        precondition(extractedImage == imageBytes)

        // A missing file fails before anything is written.
        do {
            _ = try PublisherBuilds.createZipBuild(
                in: folder,
                entries: [.file(name: "gone", url: files.appendingPathComponent("gone"))]
            )
            preconditionFailure("A missing file must fail the build")
        } catch let error as CodedError {
            precondition(error.code == "buildFailed")
        }
        try expectBuildCount(folder, 1)

        // A build that fails leaves no file behind.
        do {
            _ = try PublisherBuilds.build(in: folder, suffix: ".bin") { _ in
                throw CocoaError(.fileWriteOutOfSpace)
            }
            preconditionFailure("A failing build must throw")
        } catch let error as CodedError {
            precondition(error.code == "buildFailed")
        }
        try expectBuildCount(folder, 1)

        // Digests in order, as shasum reads them.
        let digests = try PublisherBuilds.digestFiles([image])
        let shasum = try run("/usr/bin/shasum", ["-a", "256", image.path])
        precondition((digests[0]["sha256"] as! String) == String(shasum.prefix(64)))
        precondition((digests[0]["sizeBytes"] as! NSNumber).intValue == imageBytes.count)

        // Only regular files directly in the folder are owned: never the
        // folder itself, by any spelling, a folder in it, or a symlink.
        let owned = try PublisherBuilds.ownedBuild(zipPath, folder: folder)
        precondition(owned.path == zipPath)
        let dotted = folder.path + "/./" + URL(fileURLWithPath: zipPath).lastPathComponent
        let ownedDotted = try PublisherBuilds.ownedBuild(dotted, folder: folder)
        precondition(ownedDotted.path == zipPath)
        let gone = folder.path + "/build-gone.zip"
        let ownedGone = try PublisherBuilds.ownedBuild(gone, folder: folder)
        precondition(ownedGone.path == gone)
        let inner = folder.appendingPathComponent("inner", isDirectory: true)
        try fm.createDirectory(at: inner, withIntermediateDirectories: true)
        let link = folder.appendingPathComponent("build-link.zip")
        try fm.createSymbolicLink(at: link, withDestinationURL: image)
        defer {
            try? fm.removeItem(at: inner)
            try? fm.removeItem(at: link)
        }
        for path in [
            image.path,
            folder.path + "/../files/image-1",
            folder.path,
            folder.path + "/",
            folder.path + "/.",
            folder.path + "/./",
            folder.path + "/inner/..",
            folder.path + "/..",
            inner.path,
            inner.path + "/.",
            link.path,
            ""
        ] {
            do {
                _ = try PublisherBuilds.ownedBuild(path, folder: folder)
                preconditionFailure("\(path) must not be owned")
            } catch let error as CodedError {
                precondition(error.code == "notABuild", "\(path): \(error.code)")
            }
        }
        do {
            try PublisherBuilds.discard(folder.path + "/.", folder: folder)
            preconditionFailure("The folder must not be discarded")
        } catch let error as CodedError {
            precondition(error.code == "notABuild")
        }
        precondition(fm.fileExists(atPath: zipPath))

        // The form: fields in order, then the file.
        let head = try PublisherUploader.formHead(
            boundary: "b",
            fields: [("key", "builds/one"), ("policy", "signed")],
            fileName: "build-1.zip"
        )
        precondition(String(data: head, encoding: .utf8)! ==
            "--b\r\nContent-Disposition: form-data; name=\"key\"\r\n\r\nbuilds/one\r\n" +
            "--b\r\nContent-Disposition: form-data; name=\"policy\"\r\n\r\nsigned\r\n" +
            "--b\r\nContent-Disposition: form-data; name=\"file\"; filename=\"build-1.zip\"\r\n\r\n")
        do {
            _ = try PublisherUploader.formHead(boundary: "b", fields: [("key", "a\r\nb")], fileName: "f")
            preconditionFailure("A field with a line break must be refused")
        } catch let error as CodedError {
            precondition(error.code == "uploadFailed")
        }

        // https only, and http to a loopback host where allowed.
        _ = try PublisherUploader.validate("https://storage.example/incoming", allowLoopbackHttp: false)
        _ = try PublisherUploader.validate("http://127.0.0.1:3100/incoming", allowLoopbackHttp: true)
        for (spec, allow) in [
            ("http://127.0.0.1:3100/incoming", false),
            ("http://storage.example/incoming", true),
            ("https://user:secret@storage.example/", true)
        ] {
            do {
                _ = try PublisherUploader.validate(spec, allowLoopbackHttp: allow)
                preconditionFailure("\(spec) must be refused")
            } catch let error as CodedError {
                precondition(error.code == "uploadFailed")
            }
        }

        // A Cancel that comes before its upload starts stops it before it
        // sends anything; a Cancel of another upload does not.
        let buildURL = URL(fileURLWithPath: zipPath)
        let storage = try PublisherUploader.validate("https://storage.example/incoming", allowLoopbackHttp: false)
        PublisherUploader.cancel(exportId: "export-early")
        try expectUploadError("cancelled") {
            try PublisherUploader(exportId: "export-early").upload(fileURL: buildURL, to: storage, fields: [])
        }

        // A Cancel while the upload runs stops it. The listener never accepts
        // or answers, so the upload waits until it is cancelled.
        let stall = try StalledListener()
        defer { stall.close() }
        let stalled = try PublisherUploader.validate("http://127.0.0.1:\(stall.port)/incoming", allowLoopbackHttp: true)
        DispatchQueue.global().asyncAfter(deadline: .now() + 0.5) {
            PublisherUploader.cancel(exportId: "export-other")
        }
        DispatchQueue.global().asyncAfter(deadline: .now() + 1) {
            PublisherUploader.cancel(exportId: "export-running")
        }
        let started = Date()
        try expectUploadError("cancelled") {
            try PublisherUploader(exportId: "export-running").upload(fileURL: buildURL, to: stalled, fields: [])
        }
        let waited = Date().timeIntervalSince(started)
        precondition(waited >= 0.9 && waited < 10, "the upload stopped after \(waited)s")

        if let spec = ProcessInfo.processInfo.environment["ROUTEVN_UPLOAD_TEST_URL"] {
            var sent: [UInt64] = []
            let uploadProgress = TransferProgress { current, _ in sent.append(current) }
            try PublisherUploader(exportId: "export-test").upload(
                fileURL: URL(fileURLWithPath: zipPath),
                to: try PublisherUploader.validate(spec, allowLoopbackHttp: true),
                fields: [("key", "builds/one")],
                progress: uploadProgress
            )
            precondition(sent.last == UInt64(zipBytes.count))
            print("uploaded \(zipPath)")
        }

        try PublisherBuilds.discard(zipPath, folder: folder)
        precondition(!fm.fileExists(atPath: zipPath))
        try PublisherBuilds.discard(zipPath, folder: folder)
        print("publisher upload native checks passed")
    }

    private static func expectUploadError(_ code: String, _ upload: () throws -> Void) throws {
        do {
            try upload()
            preconditionFailure("The upload must fail with \(code)")
        } catch let error as CodedError {
            precondition(error.code == code, "\(error.code): \(error.detail)")
        }
    }

    private static func expectBuildCount(_ folder: URL, _ count: Int) throws {
        let names = try FileManager.default.contentsOfDirectory(atPath: folder.path)
        precondition(names.count == count, "\(names)")
    }

    private static func run(_ executable: String, _ arguments: [String]) throws -> String {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: executable)
        process.arguments = arguments
        let pipe = Pipe()
        process.standardOutput = pipe
        try process.run()
        let output = pipe.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        precondition(process.terminationStatus == 0, "\(executable) \(arguments) failed")
        return String(data: output, encoding: .utf8) ?? ""
    }
}

/// A loopback TCP socket that listens but never accepts: the kernel completes
/// the connection and takes what fits in its buffers, and no answer comes.
final class StalledListener {
    let port: UInt16
    private let socketFD: Int32

    init() throws {
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        precondition(fd >= 0)
        var address = sockaddr_in()
        address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        address.sin_family = sa_family_t(AF_INET)
        address.sin_addr.s_addr = inet_addr("127.0.0.1")
        address.sin_port = 0
        var length = socklen_t(MemoryLayout<sockaddr_in>.size)
        let bound = withUnsafeMutablePointer(to: &address) { pointer in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { address in
                bind(fd, address, length) == 0
                    && listen(fd, 1) == 0
                    && getsockname(fd, address, &length) == 0
            }
        }
        precondition(bound, "the stalled listener cannot listen")
        socketFD = fd
        port = UInt16(bigEndian: address.sin_port)
    }

    func close() {
        Darwin.close(socketFD)
    }
}
