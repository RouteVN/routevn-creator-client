import Foundation
import RouteVNExporterFFI

/// Exports a portable Windows executable from the Windows player template
/// bundled with the app. Errors and progress use the Android export's types,
/// which carry the exporter's codes and progress events for any format.
enum WindowsExecutableExport {
    private static func template() -> URL? {
        guard let resources = Bundle.main.resourceURL else { return nil }
        let template = resources.appendingPathComponent("web/player-templates/windows/RouteVNPlayerTemplate.exe")
        return FileManager.default.fileExists(atPath: template.path) ? template : nil
    }

    static func availability() throws -> [String: Any] {
        guard let template = template() else { return ["available": false] }
        let response = template.path.withCString { routevn_windows_export_capabilities($0) }
        return try AndroidApkExport.decodeResponse(response)
    }

    /// Runs on the bridge's background queue. Rust reads the bundled template
    /// in place and writes only within this export's private cache directory.
    static func export(
        request: [String: Any],
        to destination: URL,
        progress: AndroidApkExportProgress
    ) throws -> [String: Any] {
        guard let template = template() else {
            throw AndroidApkExportError(code: "template-missing", message: "The Windows player template is missing.")
        }
        let fileManager = FileManager.default
        let caches = try fileManager.url(for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        let directory = caches.appendingPathComponent("routevn-exe-\(UUID().uuidString)", isDirectory: true)
        try fileManager.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? fileManager.removeItem(at: directory) }
        let output = directory.appendingPathComponent("output.exe")
        let work = directory.appendingPathComponent("work", isDirectory: true)
        try fileManager.createDirectory(at: work, withIntermediateDirectories: true)
        var nativeRequest = request
        nativeRequest["templatePath"] = template.path
        nativeRequest["outputPath"] = output.path
        nativeRequest["workDir"] = work.path
        // The executable records the name it is saved as.
        nativeRequest["originalFilename"] = destination.lastPathComponent
        // The file is copied to the chosen location after the export, so the
        // exporter's free-space check leaves room for that copy.
        nativeRequest["copyAfterExport"] = true
        let data = try JSONSerialization.data(withJSONObject: nativeRequest)
        let json = String(decoding: data, as: UTF8.self)
        let response = withExtendedLifetime(progress) {
            json.withCString { requestJSON in
                routevn_windows_export_executable(
                    requestJSON,
                    androidApkExportProgressCallback,
                    Unmanaged.passUnretained(progress).toOpaque()
                )
            }
        }
        var result = try AndroidApkExport.unwrap(
            AndroidApkExport.decodeResponse(response),
            failure: "The Windows export failed."
        )
        guard let bytes = result["executableBytes"] as? NSNumber, bytes.uint64Value > 0 else {
            throw AndroidApkExportError(code: "write-failed", message: "The Windows exporter returned an invalid result.")
        }
        try AndroidApkExport.verifySize(output, expected: bytes.uint64Value)
        try AndroidApkExport.copyOutput(output, to: destination, expected: bytes.uint64Value)
        result.removeValue(forKey: "outputPath")
        result["uri"] = destination.absoluteString
        return result
    }
}
