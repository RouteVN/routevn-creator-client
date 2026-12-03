import Foundation
import ZIPFoundation

/**
 Writes a project as the zip project import accepts: project.db at the root,
 and the files directly inside files/ and file-metadata/ under the same names.
 Media are stored as they are, since they are compressed already; the database
 and the metadata are deflated. Dot-files, folders and links are left out.
 */
enum ProjectExportZip {
    /// Writes a new zip at `archiveURL`. A metadata folder that does not exist
    /// is skipped.
    static func write(to archiveURL: URL, database: URL, files: URL, metadata: URL) throws {
        let archive = try Archive(url: archiveURL, accessMode: .create)
        try archive.addEntry(with: "project.db", fileURL: database, compressionMethod: .deflate)
        for file in try projectFiles(in: files) {
            try archive.addEntry(with: "files/\(file.lastPathComponent)", fileURL: file, compressionMethod: .none)
        }
        if FileManager.default.fileExists(atPath: metadata.path) {
            for file in try projectFiles(in: metadata) {
                try archive.addEntry(
                    with: "file-metadata/\(file.lastPathComponent)",
                    fileURL: file,
                    compressionMethod: .deflate
                )
            }
        }
    }

    /// The regular files directly inside `folder`, by name.
    private static func projectFiles(in folder: URL) throws -> [URL] {
        let children = try FileManager.default.contentsOfDirectory(
            at: folder,
            includingPropertiesForKeys: [.isRegularFileKey]
        )
        var files: [URL] = []
        for child in children where !child.lastPathComponent.hasPrefix(".") {
            if try child.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true {
                files.append(child)
            }
        }
        return files.sorted { $0.lastPathComponent < $1.lastPathComponent }
    }
}
