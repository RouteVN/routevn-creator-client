import Foundation

/// Reads a file a megabyte at a time.
func forEachFileChunk(_ url: URL, body: (Data) throws -> Void) throws {
    let handle = try FileHandle(forReadingFrom: url)
    defer {
        try? handle.close()
    }

    while let data = try handle.read(upToCount: 1024 * 1024), !data.isEmpty {
        try body(data)
    }
}

struct ZipWriterError: LocalizedError {
    let message: String

    var errorDescription: String? {
        message
    }
}

struct RouteVNCRC32 {
    private static let table: [UInt32] = {
        (0..<256).map { index -> UInt32 in
            var value = UInt32(index)
            for _ in 0..<8 {
                if value & 1 == 1 {
                    value = 0xedb88320 ^ (value >> 1)
                } else {
                    value >>= 1
                }
            }
            return value
        }
    }()

    private var value: UInt32 = 0xffffffff

    mutating func update(_ data: Data) {
        data.withUnsafeBytes { buffer in
            guard let baseAddress = buffer.bindMemory(to: UInt8.self).baseAddress else {
                return
            }
            for index in 0..<buffer.count {
                let tableIndex = Int((value ^ UInt32(baseAddress[index])) & 0xff)
                value = RouteVNCRC32.table[tableIndex] ^ (value >> 8)
            }
        }
    }

    func finalize() -> UInt32 {
        value ^ 0xffffffff
    }

    /// The CRC-32 of a file, read a chunk at a time. `onRead` gets each
    /// chunk's length.
    static func of(fileURL: URL, onRead: (UInt64) -> Void = { _ in }) throws -> UInt32 {
        var crc32 = RouteVNCRC32()
        try forEachFileChunk(fileURL) { data in
            crc32.update(data)
            onRead(UInt64(data.count))
        }
        return crc32.finalize()
    }
}

/// Writes a ZIP of stored entries, each one's CRC-32 and size known before
/// its data, and the central directory at the end. Sizes and offsets stay
/// under 4 GiB: there are no Zip64 records.
final class RouteVNZipStreamWriter {
    private struct CentralDirectoryEntry {
        let nameData: Data
        let flags: UInt16
        let crc32: UInt32
        let size: UInt64
        let localHeaderOffset: UInt64
    }

    private static let utf8Names: UInt16 = 0x0800
    /// 1980-01-01 00:00, the earliest MS-DOS date, for every entry.
    private static let dosTime: UInt16 = 0
    private static let dosDate: UInt16 = 1 << 5 | 1

    private let handle: FileHandle
    private var offset: UInt64 = 0
    private var entries: [CentralDirectoryEntry] = []
    private var isClosed = false

    init(fileURL: URL) throws {
        FileManager.default.createFile(atPath: fileURL.path, contents: nil)
        handle = try FileHandle(forWritingTo: fileURL)
        try handle.truncate(atOffset: 0)
    }

    deinit {
        close()
    }

    func addDataEntry(name: String, data: Data) throws {
        var crc32 = RouteVNCRC32()
        crc32.update(data)
        try addEntry(name: name, size: UInt64(data.count), crc32: crc32.finalize()) {
            try writeEntryData(data)
        }
    }

    /// A folder entry; its name ends with a slash.
    func addFolderEntry(name: String) throws {
        let folderName = name.hasSuffix("/") ? name : name + "/"
        try addEntry(name: folderName, size: 0, crc32: 0) {}
    }

    func addEntry(
        name: String,
        size: UInt64,
        crc32: UInt32,
        writeBody: () throws -> Void
    ) throws {
        try assertUInt32Size(size, label: "\(name) zip entry")
        let nameData = Data(name.utf8)
        guard nameData.count <= Int(UInt16.max) else {
            throw ZipWriterError(message: "ZIP entry name is too long.")
        }
        try assertUInt32Size(offset, label: "\(name) zip offset")
        let flags = name.utf8.allSatisfy { $0 < 0x80 } ? 0 : Self.utf8Names

        let localHeaderOffset = offset
        try writeUInt32LE(0x04034b50)
        try writeUInt16LE(20)
        try writeUInt16LE(flags)
        try writeUInt16LE(0)
        try writeUInt16LE(Self.dosTime)
        try writeUInt16LE(Self.dosDate)
        try writeUInt32LE(crc32)
        try writeUInt32LE(UInt32(size))
        try writeUInt32LE(UInt32(size))
        try writeUInt16LE(UInt16(nameData.count))
        try writeUInt16LE(0)
        try writeRawData(nameData)

        let bodyStartOffset = offset
        try writeBody()
        let bodyBytes = offset - bodyStartOffset
        guard bodyBytes == size else {
            throw ZipWriterError(message: "ZIP entry size mismatch for \(name).")
        }

        entries.append(
            CentralDirectoryEntry(
                nameData: nameData,
                flags: flags,
                crc32: crc32,
                size: size,
                localHeaderOffset: localHeaderOffset
            )
        )
    }

    func writeEntryData(_ data: Data) throws {
        try writeRawData(data)
    }

    /// Copies a file into the current entry. `onWrite` gets each chunk's
    /// length.
    func writeFileContents(_ url: URL, onWrite: (UInt64) -> Void = { _ in }) throws {
        try forEachFileChunk(url) { data in
            try writeRawData(data)
            onWrite(UInt64(data.count))
        }
    }

    /// Adds a file on disk as an entry, read once for its CRC-32 and once to
    /// copy it. `onWrite` gets the length of each chunk copied.
    func addFileEntry(name: String, fileURL: URL, onWrite: (UInt64) -> Void = { _ in }) throws {
        let size = UInt64(try fileURL.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0)
        let crc32 = try RouteVNCRC32.of(fileURL: fileURL)
        try addEntry(name: name, size: size, crc32: crc32) {
            try writeFileContents(fileURL, onWrite: onWrite)
        }
    }

    func finalize() throws -> UInt64 {
        guard entries.count <= Int(UInt16.max) else {
            throw ZipWriterError(message: "ZIP archive has too many entries.")
        }

        let centralDirectoryOffset = offset
        try assertUInt32Size(centralDirectoryOffset, label: "ZIP central directory offset")
        for entry in entries {
            try assertUInt32Size(entry.size, label: "ZIP central directory entry")
            try assertUInt32Size(entry.localHeaderOffset, label: "ZIP local header offset")
            try writeUInt32LE(0x02014b50)
            try writeUInt16LE(20)
            try writeUInt16LE(20)
            try writeUInt16LE(entry.flags)
            try writeUInt16LE(0)
            try writeUInt16LE(Self.dosTime)
            try writeUInt16LE(Self.dosDate)
            try writeUInt32LE(entry.crc32)
            try writeUInt32LE(UInt32(entry.size))
            try writeUInt32LE(UInt32(entry.size))
            try writeUInt16LE(UInt16(entry.nameData.count))
            try writeUInt16LE(0)
            try writeUInt16LE(0)
            try writeUInt16LE(0)
            try writeUInt16LE(0)
            try writeUInt32LE(0)
            try writeUInt32LE(UInt32(entry.localHeaderOffset))
            try writeRawData(entry.nameData)
        }

        let centralDirectorySize = offset - centralDirectoryOffset
        try assertUInt32Size(centralDirectorySize, label: "ZIP central directory size")
        try writeUInt32LE(0x06054b50)
        try writeUInt16LE(0)
        try writeUInt16LE(0)
        try writeUInt16LE(UInt16(entries.count))
        try writeUInt16LE(UInt16(entries.count))
        try writeUInt32LE(UInt32(centralDirectorySize))
        try writeUInt32LE(UInt32(centralDirectoryOffset))
        try writeUInt16LE(0)

        try handle.synchronize()
        close()
        return offset
    }

    private func close() {
        if !isClosed {
            try? handle.close()
            isClosed = true
        }
    }

    private func writeRawData(_ data: Data) throws {
        if data.isEmpty {
            return
        }
        // The throwing API: the legacy write(_:) raises an uncatchable
        // Objective-C exception when the disk is full.
        try handle.write(contentsOf: data)
        offset += UInt64(data.count)
    }

    private func writeUInt16LE(_ value: UInt16) throws {
        var littleEndianValue = value.littleEndian
        try withUnsafeBytes(of: &littleEndianValue) { bytes in
            try writeRawData(Data(bytes))
        }
    }

    private func writeUInt32LE(_ value: UInt32) throws {
        var littleEndianValue = value.littleEndian
        try withUnsafeBytes(of: &littleEndianValue) { bytes in
            try writeRawData(Data(bytes))
        }
    }

    private func assertUInt32Size(_ value: UInt64, label: String) throws {
        if value > UInt64(UInt32.max) {
            throw ZipWriterError(message: "\(label) exceeds the current iOS ZIP writer limit.")
        }
    }
}
