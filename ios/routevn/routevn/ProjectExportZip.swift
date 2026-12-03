import Foundation
import ZIPFoundation

/**
 Writes a project as the zip project import accepts: project.db at the root,
 and the files directly inside files/ and file-metadata/ under the same names.
 Media are stored as they are, since they are compressed already; the database
 and the metadata are deflated. Dot-files, folders and links are left out.

 The zip is written in one pass: each entry's header is completed once its
 data is written, and the central directory is written once at the end. An
 `Archive` from ZIPFoundation rewrites its whole central directory after every
 entry it adds, which makes projects with thousands of files slow to export.
 Zip64 fields are written only when a size, an offset or the entry count needs
 them.
 */
enum ProjectExportZip {
    /// Free space left on the volume once the zip is written, so the export
    /// never fills the device.
    static let reservedBytes: Int64 = 100 * 1024 * 1024

    /// Where Zip64 fields start. Tests lower them to get Zip64 records from a
    /// small project.
    struct Limits {
        /// A file this large gets Zip64 sizes. Deflate can grow data that does
        /// not compress by a little, so this sits below the 32-bit limit.
        var size: UInt64 = 0xFFFF_0000
        var offset: UInt64 = 0xFFFF_FFFF
        var entries: UInt64 = 0xFFFF
    }

    /// Writes a new zip at `archiveURL`. A metadata folder that does not exist
    /// is skipped. When the volume cannot hold the zip, it throws
    /// `CocoaError.fileWriteOutOfSpace` before writing anything.
    /// `availableCapacity` stands in for the volume's free space in tests.
    static func write(
        to archiveURL: URL,
        database: URL,
        files: URL,
        metadata: URL,
        availableCapacity: Int64? = nil,
        limits: Limits = Limits()
    ) throws {
        var sources = [try ZipSource(name: "project.db", url: database, deflate: true)]
        for file in try projectFiles(in: files) {
            sources.append(try ZipSource(name: "files/\(file.lastPathComponent)", url: file, deflate: false))
        }
        if FileManager.default.fileExists(atPath: metadata.path) {
            for file in try projectFiles(in: metadata) {
                sources.append(try ZipSource(name: "file-metadata/\(file.lastPathComponent)", url: file, deflate: true))
            }
        }

        // Media are stored and deflate grows data by a few bytes at most, so
        // the files' sizes plus their headers bound the zip.
        let required = sources.reduce(reservedBytes) { total, source in
            total + Int64(clamping: source.size) + Int64(source.name.utf8.count * 2 + 200)
        }
        let folder = archiveURL.deletingLastPathComponent()
        let available = try availableCapacity
            ?? folder.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
                .volumeAvailableCapacityForImportantUsage
        if let available, available < required {
            throw CocoaError(.fileWriteOutOfSpace, userInfo: [NSFilePathErrorKey: archiveURL.path])
        }

        guard FileManager.default.createFile(atPath: archiveURL.path, contents: nil) else {
            throw CocoaError(.fileWriteUnknown, userInfo: [NSFilePathErrorKey: archiveURL.path])
        }
        let output = try FileHandle(forWritingTo: archiveURL)
        defer { try? output.close() }
        let writer = ZipWriter(output: output, limits: limits)
        for source in sources {
            try writer.add(source)
        }
        try writer.finish()
    }

    /// The regular files directly inside `folder`, by name.
    private static func projectFiles(in folder: URL) throws -> [URL] {
        let children = try FileManager.default.contentsOfDirectory(
            at: folder,
            includingPropertiesForKeys: [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey]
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

private struct ZipSource {
    let name: String
    let url: URL
    let deflate: Bool
    let size: UInt64
    let modified: Date

    init(name: String, url: URL, deflate: Bool) throws {
        let values = try url.resourceValues(forKeys: [.fileSizeKey, .contentModificationDateKey])
        self.name = name
        self.url = url
        self.deflate = deflate
        size = UInt64(values.fileSize ?? 0)
        modified = values.contentModificationDate ?? Date()
    }
}

/// Appends entries to `output` and writes the central directory at the end.
private final class ZipWriter {
    private static let chunkSize = 1 << 20
    private static let utf8Names: UInt16 = 0x0800
    private static let unixRegularFile: UInt32 = 0o100644 << 16

    private let output: FileHandle
    private let limits: ProjectExportZip.Limits
    private var offset: UInt64 = 0
    private var centralDirectory = Data()
    private var entryCount: UInt64 = 0

    init(output: FileHandle, limits: ProjectExportZip.Limits) {
        self.output = output
        self.limits = limits
    }

    func add(_ source: ZipSource) throws {
        let name = Data(source.name.utf8)
        let method: UInt16 = source.deflate ? 8 : 0
        let (time, date) = Self.dosDateTime(source.modified)
        let localZip64 = source.size >= limits.size
        let headerOffset = offset

        // The CRC and sizes are written as zero and filled in after the data.
        var header = Data()
        header.appendLE32(0x0403_4B50)
        header.appendLE16(localZip64 ? 45 : 20)
        header.appendLE16(Self.utf8Names)
        header.appendLE16(method)
        header.appendLE16(time)
        header.appendLE16(date)
        header.appendLE32(0)
        header.appendLE32(localZip64 ? UInt32.max : 0)
        header.appendLE32(localZip64 ? UInt32.max : 0)
        header.appendLE16(UInt16(name.count))
        header.appendLE16(localZip64 ? 20 : 0)
        header.append(name)
        if localZip64 {
            header.appendLE16(0x0001)
            header.appendLE16(16)
            header.appendLE64(0)
            header.appendLE64(0)
        }
        try write(header)

        let input = try FileHandle(forReadingFrom: source.url)
        defer { try? input.close() }
        var uncompressed: UInt64 = 0
        var compressed: UInt64 = 0
        var crc: CRC32 = 0
        if source.deflate {
            crc = try Data.compress(
                size: Int64(clamping: source.size),
                bufferSize: Self.chunkSize,
                provider: { _, count in
                    let chunk = try input.read(upToCount: count) ?? Data()
                    uncompressed += UInt64(chunk.count)
                    return chunk
                },
                consumer: { data in
                    compressed += UInt64(data.count)
                    try self.write(data)
                }
            )
        } else {
            while let chunk = try input.read(upToCount: Self.chunkSize), !chunk.isEmpty {
                crc = chunk.crc32(checksum: crc)
                uncompressed += UInt64(chunk.count)
                try write(chunk)
            }
            compressed = uncompressed
        }
        if !localZip64 && (uncompressed >= UInt64(UInt32.max) || compressed >= UInt64(UInt32.max)) {
            throw CocoaError(.fileReadUnknown, userInfo: [
                NSFilePathErrorKey: source.url.path,
                NSLocalizedDescriptionKey: "\(source.name) changed during the export."
            ])
        }

        // Fill in the local header.
        var crcAndSizes = Data()
        crcAndSizes.appendLE32(crc)
        if localZip64 {
            try patch(at: headerOffset + 14, crcAndSizes)
            var sizes = Data()
            sizes.appendLE64(uncompressed)
            sizes.appendLE64(compressed)
            try patch(at: headerOffset + 30 + UInt64(name.count) + 4, sizes)
        } else {
            crcAndSizes.appendLE32(UInt32(compressed))
            crcAndSizes.appendLE32(UInt32(uncompressed))
            try patch(at: headerOffset + 14, crcAndSizes)
        }

        // The central directory takes 0xFFFFFFFF for each value that moves
        // to its Zip64 field.
        let sizes64 = localZip64
        let offset64 = headerOffset >= limits.offset
        var extra = Data()
        if sizes64 || offset64 {
            var fields = Data()
            if sizes64 {
                fields.appendLE64(uncompressed)
                fields.appendLE64(compressed)
            }
            if offset64 { fields.appendLE64(headerOffset) }
            extra.appendLE16(0x0001)
            extra.appendLE16(UInt16(fields.count))
            extra.append(fields)
        }
        let version: UInt16 = extra.isEmpty ? 20 : 45
        var record = Data()
        record.appendLE32(0x0201_4B50)
        record.appendLE16(3 << 8 | version)
        record.appendLE16(version)
        record.appendLE16(Self.utf8Names)
        record.appendLE16(method)
        record.appendLE16(time)
        record.appendLE16(date)
        record.appendLE32(crc)
        record.appendLE32(sizes64 ? UInt32.max : UInt32(compressed))
        record.appendLE32(sizes64 ? UInt32.max : UInt32(uncompressed))
        record.appendLE16(UInt16(name.count))
        record.appendLE16(UInt16(extra.count))
        record.appendLE16(0)
        record.appendLE16(0)
        record.appendLE16(0)
        record.appendLE32(Self.unixRegularFile)
        record.appendLE32(offset64 ? UInt32.max : UInt32(headerOffset))
        record.append(name)
        record.append(extra)
        centralDirectory.append(record)
        entryCount += 1
    }

    func finish() throws {
        let directoryOffset = offset
        let directorySize = UInt64(centralDirectory.count)
        try write(centralDirectory)
        var end = Data()
        let zip64 = entryCount >= limits.entries || directoryOffset >= limits.offset
            || directorySize >= UInt64(UInt32.max)
        if zip64 {
            let zip64EndOffset = offset
            end.appendLE32(0x0606_4B50)
            end.appendLE64(44)
            end.appendLE16(3 << 8 | 45)
            end.appendLE16(45)
            end.appendLE32(0)
            end.appendLE32(0)
            end.appendLE64(entryCount)
            end.appendLE64(entryCount)
            end.appendLE64(directorySize)
            end.appendLE64(directoryOffset)
            end.appendLE32(0x0706_4B50)
            end.appendLE32(0)
            end.appendLE64(zip64EndOffset)
            end.appendLE32(1)
        }
        let count = zip64 ? UInt16.max : UInt16(entryCount)
        end.appendLE32(0x0605_4B50)
        end.appendLE16(0)
        end.appendLE16(0)
        end.appendLE16(count)
        end.appendLE16(count)
        end.appendLE32(zip64 ? UInt32.max : UInt32(directorySize))
        end.appendLE32(zip64 ? UInt32.max : UInt32(directoryOffset))
        end.appendLE16(0)
        try write(end)
    }

    private func write(_ data: Data) throws {
        try output.write(contentsOf: data)
        offset += UInt64(data.count)
    }

    private func patch(at position: UInt64, _ data: Data) throws {
        try output.seek(toOffset: position)
        try output.write(contentsOf: data)
        try output.seek(toOffset: offset)
    }

    /// MS-DOS time and date in local time, as zip tools show them.
    private static func dosDateTime(_ date: Date) -> (time: UInt16, date: UInt16) {
        let parts = Calendar(identifier: .gregorian).dateComponents(in: .current, from: date)
        let year = min(max(parts.year ?? 1980, 1980), 2107)
        let time = (parts.hour ?? 0) << 11 | (parts.minute ?? 0) << 5 | (parts.second ?? 0) / 2
        let day = (year - 1980) << 9 | (parts.month ?? 1) << 5 | (parts.day ?? 1)
        return (UInt16(time), UInt16(day))
    }
}

private extension Data {
    mutating func appendLE16(_ value: UInt16) {
        Swift.withUnsafeBytes(of: value.littleEndian) { append(contentsOf: $0) }
    }

    mutating func appendLE32(_ value: UInt32) {
        Swift.withUnsafeBytes(of: value.littleEndian) { append(contentsOf: $0) }
    }

    mutating func appendLE64(_ value: UInt64) {
        Swift.withUnsafeBytes(of: value.littleEndian) { append(contentsOf: $0) }
    }
}
