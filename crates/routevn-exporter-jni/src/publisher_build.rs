//! Writing a build for RouteVN Publisher to a file the app gave: the Web
//! export's `package.bin` or its whole ZIP, or a ZIP Creator lists itself,
//! such as an asset pack's or a project template's. Each project file is
//! copied from disk a chunk at a time. The app reads the written file's size
//! and SHA-256 and uploads it from disk.
//!
//! Each call takes and returns JSON: `{ok: true, result: {}}`, or
//! `{ok: false, error: {code, message}}` with the code `buildFailed` or
//! `tooLarge`.

use std::fs::File;
use std::io::{BufWriter, Read, Write};
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::Path;

use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64;
use routevn_exporter::{ZipAssetInput, ZipExportProgress, ZipExportProgressCallback};
use serde::Deserialize;
use serde_json::json;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

const BUILD_FAILED: &str = "buildFailed";
const TOO_LARGE: &str = "tooLarge";

/// The largest build RouteVN Publisher takes.
const MAX_BUILD_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const CHUNK_BYTES: usize = 256 * 1024;

struct Failure {
    code: &'static str,
    message: String,
}

fn failed(error: impl std::fmt::Display) -> Failure {
    Failure {
        code: BUILD_FAILED,
        message: error.to_string(),
    }
}

fn respond(task: impl FnOnce() -> Result<(), Failure>) -> String {
    let failure = match catch_unwind(AssertUnwindSafe(task)) {
        Ok(Ok(())) => return json!({ "ok": true, "result": {} }).to_string(),
        Ok(Err(failure)) => failure,
        Err(_) => failed("the build panicked"),
    };
    json!({
        "ok": false,
        "error": { "code": failure.code, "message": failure.message },
    })
    .to_string()
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum BuildKind {
    Package,
    Zip,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BuildRequest {
    kind: BuildKind,
    output_path: String,
    assets: Vec<ZipAssetInput>,
    instructions_json: String,
    index_html: Option<String>,
    main_js: Option<String>,
    manifest_json: Option<String>,
    web_icon_file_id: Option<String>,
}

/// Writes a version's build, `kind` as the publication takes it, to
/// `outputPath`.
pub fn create_build(payload: &str, on_progress: Option<&ZipExportProgressCallback<'_>>) -> String {
    respond(|| {
        let request: BuildRequest = serde_json::from_str(payload).map_err(failed)?;
        let written = match request.kind {
            BuildKind::Package => routevn_exporter::create_package_bin_file_with_progress(
                Path::new(&request.output_path),
                &request.assets,
                &request.instructions_json,
                on_progress,
            )
            .map(|_| ()),
            BuildKind::Zip => {
                routevn_exporter::create_distribution_zip_streamed_sync_with_progress(
                    request.output_path,
                    request.assets,
                    request.instructions_json,
                    request.index_html,
                    request.main_js,
                    request.manifest_json,
                    request.web_icon_file_id,
                    false,
                    on_progress,
                )
                .map(|_| ())
            }
        };
        written.map_err(failed)
    })
}

/// An entry of a ZIP Creator lists itself: a file on disk, bytes it made
/// such as a manifest, or a folder.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum ZipEntry {
    File { name: String, path: String },
    Bytes { name: String, base64: String },
    Folder { name: String },
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ZipRequest {
    output_path: String,
    entries: Vec<ZipEntry>,
}

/// Writes a ZIP of `entries`, in order and stored, to `outputPath`. Every
/// file's size is read first, so a missing file or a build over the limit
/// fails before anything is written. Progress counts the bytes written of the
/// entries, as the phase `writeZip`.
pub fn create_zip_build(
    payload: &str,
    on_progress: Option<&ZipExportProgressCallback<'_>>,
) -> String {
    respond(|| {
        let request: ZipRequest = serde_json::from_str(payload).map_err(failed)?;
        let mut total = 0u64;
        for entry in &request.entries {
            total += match entry {
                ZipEntry::File { path, .. } => std::fs::metadata(path).map_err(failed)?.len(),
                ZipEntry::Bytes { base64, .. } => decoded_len(base64),
                ZipEntry::Folder { .. } => 0,
            };
        }
        if total > MAX_BUILD_BYTES {
            return Err(Failure {
                code: TOO_LARGE,
                message: format!("the entries are {total} bytes, the limit is {MAX_BUILD_BYTES}"),
            });
        }
        let report = |current: u64| {
            if let Some(on_progress) = on_progress {
                on_progress(ZipExportProgress {
                    phase: "writeZip".to_string(),
                    current,
                    total,
                    elapsed_ms: 0,
                });
            }
        };
        write_zip(Path::new(&request.output_path), request.entries, &report)
    })
}

// The number of bytes padded base64 text decodes to.
fn decoded_len(base64: &str) -> u64 {
    let padding = base64
        .bytes()
        .rev()
        .take_while(|byte| *byte == b'=')
        .count();
    (base64.len() / 4 * 3).saturating_sub(padding) as u64
}

fn write_zip(path: &Path, entries: Vec<ZipEntry>, report: &dyn Fn(u64)) -> Result<(), Failure> {
    let file = File::create(path).map_err(failed)?;
    let mut zip = ZipWriter::new(BufWriter::with_capacity(CHUNK_BYTES, file));
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    report(0);
    let mut written = 0u64;
    let mut buffer = vec![0u8; CHUNK_BYTES];
    for entry in entries {
        match entry {
            ZipEntry::Folder { name } => {
                zip.add_directory(name, options).map_err(failed)?;
            }
            ZipEntry::Bytes { name, base64 } => {
                let bytes = BASE64.decode(base64).map_err(failed)?;
                zip.start_file(name, options).map_err(failed)?;
                zip.write_all(&bytes).map_err(failed)?;
                written += bytes.len() as u64;
                report(written);
            }
            ZipEntry::File { name, path } => {
                let mut source = File::open(&path).map_err(failed)?;
                zip.start_file(name, options).map_err(failed)?;
                loop {
                    let read = source.read(&mut buffer).map_err(failed)?;
                    if read == 0 {
                        break;
                    }
                    zip.write_all(&buffer[..read]).map_err(failed)?;
                    written += read as u64;
                    report(written);
                }
            }
        }
    }
    zip.finish().map_err(failed)?.flush().map_err(failed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    fn response(json: &str) -> serde_json::Value {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn writes_a_stored_zip_of_files_bytes_and_folders_in_order() {
        let folder = tempfile::tempdir().unwrap();
        let image = folder.path().join("file-1");
        std::fs::write(&image, b"Project One image").unwrap();
        let output = folder.path().join("build.zip");
        let payload = json!({
            "outputPath": output,
            "entries": [
                { "kind": "folder", "name": "assets/" },
                { "kind": "file", "name": "assets/one.png", "path": image },
                { "kind": "bytes", "name": "manifest.json", "base64": BASE64.encode(b"{}") },
            ],
        })
        .to_string();
        let progress = Mutex::new(Vec::new());
        let on_progress = |update: ZipExportProgress| {
            progress
                .lock()
                .unwrap()
                .push((update.phase, update.current, update.total));
        };

        let result = response(&create_zip_build(&payload, Some(&on_progress)));

        assert_eq!(result["ok"], true, "{result}");
        let mut archive = zip::ZipArchive::new(File::open(&output).unwrap()).unwrap();
        let names: Vec<_> = archive.file_names().map(str::to_string).collect();
        assert_eq!(names, ["assets/", "assets/one.png", "manifest.json"]);
        let mut entry = archive.by_name("assets/one.png").unwrap();
        assert_eq!(entry.compression(), CompressionMethod::Stored);
        let mut text = String::new();
        entry.read_to_string(&mut text).unwrap();
        assert_eq!(text, "Project One image");
        let progress = progress.into_inner().unwrap();
        assert_eq!(progress.first(), Some(&("writeZip".to_string(), 0, 19)));
        assert_eq!(progress.last(), Some(&("writeZip".to_string(), 19, 19)));
    }

    #[test]
    fn fails_with_build_failed_when_a_file_is_missing() {
        let folder = tempfile::tempdir().unwrap();
        let output = folder.path().join("build.zip");
        let payload = json!({
            "outputPath": output,
            "entries": [{ "kind": "file", "name": "one.png", "path": folder.path().join("gone") }],
        })
        .to_string();

        let result = response(&create_zip_build(&payload, None));

        assert_eq!(result["ok"], false);
        assert_eq!(result["error"]["code"], BUILD_FAILED);
        assert!(!output.exists());
    }

    #[test]
    fn writes_a_package_bin_build() {
        let folder = tempfile::tempdir().unwrap();
        let image = folder.path().join("file-1");
        std::fs::write(&image, [1u8, 2, 3]).unwrap();
        let output = folder.path().join("build.bin");
        let payload = json!({
            "kind": "package",
            "outputPath": output,
            "assets": [{ "id": "file-1", "path": image, "mime": "application/octet-stream" }],
            "instructionsJson": "{\"projectData\":{}}",
        })
        .to_string();

        let result = response(&create_build(&payload, None));

        assert_eq!(result["ok"], true, "{result}");
        assert!(std::fs::metadata(&output).unwrap().len() > 3);
    }
}
