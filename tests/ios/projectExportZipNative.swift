import Foundation
import ZIPFoundation

@main
struct ProjectExportZipNativeTests {
    static func main() throws {
        let fm = FileManager.default
        let fixture = fm.temporaryDirectory.appendingPathComponent("routevn-project-zip-test-\(UUID().uuidString)")
        defer { try? fm.removeItem(at: fixture) }

        // A stored project: a database, two media files, a metadata file, and
        // what an export leaves out.
        let project = fixture.appendingPathComponent("Project One", isDirectory: true)
        func write(_ path: String, _ text: String) throws {
            let url = project.appendingPathComponent(path)
            try fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try Data(text.utf8).write(to: url)
        }
        func write(_ path: String, data: Data) throws {
            let url = project.appendingPathComponent(path)
            try fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try data.write(to: url)
        }
        // Larger than one 1 MiB write chunk, so data spans several chunks.
        try write("project.db", String(repeating: "database ", count: 400_000))
        var seed: UInt32 = 7
        try write("files/big", data: Data((0..<3_000_000).map { _ -> UInt8 in
            seed = seed &* 1_664_525 &+ 1_013_904_223
            return UInt8(truncatingIfNeeded: seed >> 24)
        }))
        try write("files/abc", "image bytes")
        try write("files/def.png", "legacy file name")
        try write("files/empty", "")
        try write("files/.routevn-write.tmp", "unfinished")
        try write("files/folder/inside", "not media")
        try write("file-metadata/abc.json", "{\"mimeType\":\"image/png\"}")
        try write("file-metadata/.hidden", "skip")
        try fm.createSymbolicLink(
            at: project.appendingPathComponent("files/link"),
            withDestinationURL: project.appendingPathComponent("files/abc")
        )

        // Saved as the app saves it: built in staging, then published to the
        // chosen folder.
        func export(
            _ label: String,
            metadata: String = "file-metadata",
            availableCapacity: Int64 = 1 << 40,
            limits: ProjectExportZip.Limits = ProjectExportZip.Limits()
        ) throws -> URL {
            let chosen = fixture.appendingPathComponent("Chosen \(label)", isDirectory: true)
            try fm.createDirectory(at: chosen, withIntermediateDirectories: true)
            let destinations = SaveFileDestinations(stagingRoot: fixture.appendingPathComponent("Staging"))
            let uri = try destinations.select(folder: chosen, filename: "Project One-20261203-101500.zip")
            return try destinations.write(to: uri) { url in
                try ProjectExportZip.write(
                    to: url,
                    database: project.appendingPathComponent("project.db"),
                    files: project.appendingPathComponent("files"),
                    metadata: project.appendingPathComponent(metadata),
                    availableCapacity: availableCapacity,
                    limits: limits
                )
            }.url
        }

        // The app's import reader sees only the project's entries, and import
        // extracts the same bytes.
        let pairs = [
            ("project.db", "project.db"),
            ("files/abc", "files/abc"),
            ("files/big", "files/big"),
            ("files/def.png", "files/def"),
            ("files/empty", "files/empty"),
            ("file-metadata/abc.json", "file-metadata/abc.json")
        ]
        func checkRoundTrip(_ saved: URL, _ label: String) throws {
            let names = try ImportArchive.list(saved, maxEntries: 100).map { $0["name"] as? String ?? "" }
            precondition(names == pairs.map { $0.0 }, "\(label): unexpected entries: \(names)")
            let imported = fixture.appendingPathComponent("Imported \(label)", isDirectory: true)
            _ = try ImportArchive.extract(
                saved,
                to: imported,
                files: pairs.map { (entry: $0.0, path: $0.1) },
                maxBytes: 100_000_000,
                progress: nil
            )
            for (source, target) in pairs {
                let original = try Data(contentsOf: project.appendingPathComponent(source))
                let extracted = try Data(contentsOf: imported.appendingPathComponent(target))
                precondition(original == extracted, "\(label): \(source) changed in the zip")
            }
        }

        let saved = try export("plain")
        precondition(saved.lastPathComponent == "Project One-20261203-101500.zip")
        try checkRoundTrip(saved, "plain")

        // The database is deflated; media are stored as they are.
        let archive = try Archive(url: saved, accessMode: .read)
        guard let database = archive["project.db"], let media = archive["files/abc"] else {
            preconditionFailure("Missing entries")
        }
        precondition(database.compressedSize < database.uncompressedSize, "project.db must be deflated")
        precondition(media.compressedSize == media.uncompressedSize, "Media must be stored")
        func hasZip64End(_ url: URL) throws -> Bool {
            try Data(contentsOf: url).range(of: Data([0x50, 0x4B, 0x06, 0x06])) != nil
        }
        let plainHasZip64 = try hasZip64End(saved)
        precondition(!plainHasZip64, "A small project needs no Zip64 records")

        // Zip64 sizes, offsets and end records, as a project over 4 GiB or
        // with 65,535 entries gets them, read back the same.
        let zip64 = try export("zip64", limits: ProjectExportZip.Limits(size: 1, offset: 1, entries: 2))
        let zip64HasZip64 = try hasZip64End(zip64)
        precondition(zip64HasZip64, "Expected Zip64 records")
        let zip64Media = try Archive(url: zip64, accessMode: .read)["files/abc"]
        precondition(zip64Media?.uncompressedSize == 11, "Zip64 sizes must read back")
        try checkRoundTrip(zip64, "zip64")

        // Without room for the zip, nothing is written.
        do {
            _ = try export("full", availableCapacity: ProjectExportZip.reservedBytes)
            preconditionFailure("A full device must stop the export")
        } catch let error as CocoaError where error.code == .fileWriteOutOfSpace {
            let left = try fm.contentsOfDirectory(atPath: fixture.appendingPathComponent("Chosen full").path)
            precondition(left.isEmpty, "A refused export left \(left)")
        }

        // A project without a metadata folder still exports.
        let withoutMetadata = try export("no metadata", metadata: "missing-metadata")
        let plainNames = try ImportArchive.list(withoutMetadata, maxEntries: 100).map { $0["name"] as? String ?? "" }
        precondition(
            plainNames == ["project.db", "files/abc", "files/big", "files/def.png", "files/empty"],
            "Unexpected entries: \(plainNames)"
        )

        print("ProjectExportZip native tests passed")
    }
}
