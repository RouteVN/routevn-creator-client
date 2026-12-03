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
        try write("project.db", String(repeating: "database ", count: 200))
        try write("files/abc", "image bytes")
        try write("files/def.png", "legacy file name")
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
        func export(metadata: String) throws -> URL {
            let chosen = fixture.appendingPathComponent("Chosen \(metadata)", isDirectory: true)
            try fm.createDirectory(at: chosen, withIntermediateDirectories: true)
            let destinations = SaveFileDestinations(stagingRoot: fixture.appendingPathComponent("Staging"))
            let uri = try destinations.select(folder: chosen, filename: "Project One-20261203-101500.zip")
            return try destinations.write(to: uri) { url in
                try ProjectExportZip.write(
                    to: url,
                    database: project.appendingPathComponent("project.db"),
                    files: project.appendingPathComponent("files"),
                    metadata: project.appendingPathComponent(metadata)
                )
            }.url
        }

        let saved = try export(metadata: "file-metadata")
        precondition(saved.lastPathComponent == "Project One-20261203-101500.zip")

        // The app's import reader sees only the project's entries.
        let names = try ImportArchive.list(saved, maxEntries: 100).map { $0["name"] as? String ?? "" }
        precondition(
            names == ["project.db", "files/abc", "files/def.png", "file-metadata/abc.json"],
            "Unexpected entries: \(names)"
        )

        // The database is deflated; media are stored as they are.
        let archive = try Archive(url: saved, accessMode: .read)
        guard let database = archive["project.db"], let media = archive["files/abc"] else {
            preconditionFailure("Missing entries")
        }
        precondition(database.compressedSize < database.uncompressedSize, "project.db must be deflated")
        precondition(media.compressedSize == media.uncompressedSize, "Media must be stored")

        // Import extracts the same bytes.
        let imported = fixture.appendingPathComponent("Imported", isDirectory: true)
        let pairs = [
            ("project.db", "project.db"),
            ("files/abc", "files/abc"),
            ("files/def.png", "files/def"),
            ("file-metadata/abc.json", "file-metadata/abc.json")
        ]
        _ = try ImportArchive.extract(
            saved,
            to: imported,
            files: pairs.map { (entry: $0.0, path: $0.1) },
            maxBytes: 1_000_000,
            progress: nil
        )
        for (source, target) in pairs {
            let original = try Data(contentsOf: project.appendingPathComponent(source))
            let extracted = try Data(contentsOf: imported.appendingPathComponent(target))
            precondition(original == extracted, "\(source) changed in the zip")
        }

        // A project without a metadata folder still exports.
        let withoutMetadata = try export(metadata: "missing-metadata")
        let plainNames = try ImportArchive.list(withoutMetadata, maxEntries: 100).map { $0["name"] as? String ?? "" }
        precondition(plainNames == ["project.db", "files/abc", "files/def.png"], "Unexpected entries: \(plainNames)")

        print("ProjectExportZip native tests passed")
    }
}
