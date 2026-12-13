//! Uploading a build to RouteVN Publisher with an upload code. The build is
//! written to a file in this app's own temporary folder, hashed, then sent
//! from disk as the last part of a signed form POST, so a file of up to 2 GiB
//! never passes through the webview. Only files in that folder can be sent or
//! discarded.

use std::fs::{self, File};
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64;
use futures_util::future::{Either, select};
use futures_util::{StreamExt, stream};
use routevn_exporter::{ZipAssetInput, ZipExportProgress};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::ipc::Channel;
use tokio::io::AsyncReadExt;
use url::Url;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

use crate::download::{self, ProgressSink, channel_sink, err};
use crate::export_progress::throttled_progress;

pub const BUILD_FAILED: &str = "buildFailed";
pub const TOO_LARGE: &str = "tooLarge";
pub const UPLOAD_FAILED: &str = "uploadFailed";
pub const CANCELLED: &str = "cancelled";
pub const NOT_A_BUILD: &str = "notABuild";
pub const DISCARD_FAILED: &str = "discardFailed";

/// The largest build the server takes.
const MAX_BUILD_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const FOLDER_NAME: &str = "routevn-publisher-builds";
const CHUNK_BYTES: usize = 256 * 1024;
const CANCEL_POLL: Duration = Duration::from_millis(200);
const UPLOAD_IDLE_TIMEOUT: Duration = Duration::from_secs(30);

/// The upload `cancel_publisher_upload` last named. The upload with that ID
/// stops with `cancelled`, even when the request came before it started.
static CANCELLED_UPLOAD: Mutex<Option<String>> = Mutex::new(None);

fn is_cancelled(upload_id: &str) -> bool {
    CANCELLED_UPLOAD
        .lock()
        .is_ok_and(|cancelled| cancelled.as_deref() == Some(upload_id))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Build {
    pub path: String,
    pub size_bytes: u64,
    pub sha256: String,
}

fn builds_folder() -> PathBuf {
    std::env::temp_dir().join(FOLDER_NAME)
}

// A path the app gave out for a build: a file directly in the builds folder.
fn owned_build(folder: &Path, path: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(path);
    let parent = path.parent().and_then(|parent| parent.canonicalize().ok());
    let folder = folder.canonicalize().ok();
    // A build is a file directly in the folder, never a folder: `file_name`
    // is none for a path ending in `..`.
    if path.file_name().is_none() || path.is_dir() || parent.is_none() || parent != folder {
        return Err(err(NOT_A_BUILD, "not a build this app made"));
    }
    Ok(path)
}

// A file's size and SHA-256, read a chunk at a time. `on_read` gets the
// bytes read so far.
fn digest_file(path: &Path, on_read: &mut dyn FnMut(u64)) -> Result<FileDigest, String> {
    let file = File::open(path).map_err(|error| err(BUILD_FAILED, error))?;
    let mut reader = BufReader::with_capacity(CHUNK_BYTES, file);
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; CHUNK_BYTES];
    let mut size_bytes = 0u64;
    loop {
        let read = reader
            .read(&mut buffer)
            .map_err(|error| err(BUILD_FAILED, error))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
        size_bytes += read as u64;
        on_read(size_bytes);
    }
    Ok(FileDigest {
        size_bytes,
        sha256: hasher
            .finalize()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect(),
    })
}

fn sha256_hex(path: &Path) -> Result<String, String> {
    Ok(digest_file(path, &mut |_| {})?.sha256)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileDigest {
    pub size_bytes: u64,
    pub sha256: String,
}

fn file_size(path: &Path) -> Result<u64, String> {
    Ok(fs::metadata(path)
        .map_err(|error| err(BUILD_FAILED, error))?
        .len())
}

/// The size and SHA-256 of each file in `paths`, such as the project files a
/// template's manifest lists, read in the order given. Progress counts the
/// bytes read.
pub fn digest_files(
    paths: &[String],
    on_progress: &(dyn Fn(ZipExportProgress) + Send + Sync),
) -> Result<Vec<FileDigest>, String> {
    let mut total = 0u64;
    for path in paths {
        total += file_size(Path::new(path))?;
    }
    let report = |current: u64| {
        on_progress(ZipExportProgress {
            phase: "readFiles".to_string(),
            current,
            total,
            elapsed_ms: 0,
        });
    };
    report(0);
    let mut done = 0u64;
    let mut digests = Vec::with_capacity(paths.len());
    for path in paths {
        let digest = digest_file(Path::new(path), &mut |read| report(done + read))?;
        done += digest.size_bytes;
        digests.push(digest);
    }
    report(done);
    Ok(digests)
}

/// What a version's `package.bin` is made of: the project's files on disk and
/// the bundle instructions.
pub struct BuildSource {
    pub assets: Vec<ZipAssetInput>,
    pub instructions_json: String,
}

// A new, empty file in `folder` for a build.
fn new_build_file(folder: &Path, suffix: &str) -> Result<PathBuf, String> {
    fs::create_dir_all(folder).map_err(|error| err(BUILD_FAILED, error))?;
    let (_, path) = tempfile::Builder::new()
        .prefix("build-")
        .suffix(suffix)
        .tempfile_in(folder)
        .and_then(|file| file.keep().map_err(|error| error.error))
        .map_err(|error| err(BUILD_FAILED, error))?;
    Ok(path)
}

// Writes a build to a new file in `folder` with `write`, then reads its size
// and SHA-256. A build over 2 GiB, or one that fails, leaves no file behind.
fn build_in(
    folder: &Path,
    suffix: &str,
    write: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<Build, String> {
    let path = new_build_file(folder, suffix)?;
    let result = write(&path).and_then(|_| read_build(&path));
    if result.is_err() {
        let _ = fs::remove_file(&path);
    }
    result
}

/// Writes a version's `package.bin` to a new file in `folder` and reads its
/// size and SHA-256, as `build_in` does.
pub fn create_build(
    folder: &Path,
    source: BuildSource,
    on_progress: &(dyn Fn(ZipExportProgress) + Send + Sync),
) -> Result<Build, String> {
    build_in(folder, ".bin", |path| {
        write_build(path, source, on_progress)
    })
}

/// An entry of a ZIP Creator lists itself, such as an asset pack's or a
/// project template's: a file on disk, bytes it made such as a manifest, or a
/// folder.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ZipEntry {
    File { name: String, path: String },
    Bytes { name: String, base64: String },
    Folder { name: String },
}

/// Writes a ZIP of `entries`, in order and stored, as a build in `folder`, as
/// `create_build` does. Each file is copied from disk a chunk at a time.
/// Progress counts the bytes written of the entries.
pub fn create_zip_build(
    folder: &Path,
    entries: Vec<ZipEntry>,
    on_progress: &(dyn Fn(ZipExportProgress) + Send + Sync),
) -> Result<Build, String> {
    // Every file's size is read first, so a missing file or a build over the
    // limit fails before anything is written.
    let mut total = 0u64;
    for entry in &entries {
        total += match entry {
            ZipEntry::File { path, .. } => file_size(Path::new(path))?,
            ZipEntry::Bytes { base64, .. } => decoded_len(base64),
            ZipEntry::Folder { .. } => 0,
        };
    }
    if total > MAX_BUILD_BYTES {
        return Err(err(
            TOO_LARGE,
            format!("the entries are {total} bytes, the limit is {MAX_BUILD_BYTES}"),
        ));
    }
    build_in(folder, ".zip", |path| {
        write_zip(path, entries, total, on_progress)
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

fn write_zip(
    path: &Path,
    entries: Vec<ZipEntry>,
    total: u64,
    on_progress: &(dyn Fn(ZipExportProgress) + Send + Sync),
) -> Result<(), String> {
    let failed = |error: &dyn std::fmt::Display| err(BUILD_FAILED, error);
    let file = File::create(path).map_err(|error| failed(&error))?;
    let mut zip = ZipWriter::new(BufWriter::with_capacity(CHUNK_BYTES, file));
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    let report = |current: u64| {
        on_progress(ZipExportProgress {
            phase: "writeZip".to_string(),
            current,
            total,
            elapsed_ms: 0,
        });
    };
    report(0);
    let mut written = 0u64;
    let mut buffer = vec![0u8; CHUNK_BYTES];
    for entry in entries {
        match entry {
            ZipEntry::Folder { name } => {
                zip.add_directory(name, options)
                    .map_err(|error| failed(&error))?;
            }
            ZipEntry::Bytes { name, base64 } => {
                let bytes = BASE64.decode(base64).map_err(|error| failed(&error))?;
                zip.start_file(name, options)
                    .map_err(|error| failed(&error))?;
                zip.write_all(&bytes).map_err(|error| failed(&error))?;
                written += bytes.len() as u64;
                report(written);
            }
            ZipEntry::File { name, path } => {
                let mut source = File::open(&path).map_err(|error| failed(&error))?;
                zip.start_file(name, options)
                    .map_err(|error| failed(&error))?;
                loop {
                    let read = source.read(&mut buffer).map_err(|error| failed(&error))?;
                    if read == 0 {
                        break;
                    }
                    zip.write_all(&buffer[..read])
                        .map_err(|error| failed(&error))?;
                    written += read as u64;
                    report(written);
                }
            }
        }
    }
    zip.finish()
        .map_err(|error| failed(&error))?
        .flush()
        .map_err(|error| failed(&error))
}

fn write_build(
    path: &Path,
    source: BuildSource,
    on_progress: &(dyn Fn(ZipExportProgress) + Send + Sync),
) -> Result<(), String> {
    routevn_exporter::create_package_bin_file_with_progress(
        path,
        &source.assets,
        &source.instructions_json,
        Some(on_progress),
    )
    .map(|_| ())
    .map_err(|error| err(BUILD_FAILED, error))
}

// A written build's size and SHA-256, refused over 2 GiB.
fn read_build(path: &Path) -> Result<Build, String> {
    let size_bytes = fs::metadata(path)
        .map_err(|error| err(BUILD_FAILED, error))?
        .len();
    if size_bytes > MAX_BUILD_BYTES {
        return Err(err(
            TOO_LARGE,
            format!("the build is {size_bytes} bytes, the limit is {MAX_BUILD_BYTES}"),
        ));
    }
    Ok(Build {
        path: path.to_string_lossy().into_owned(),
        size_bytes,
        sha256: sha256_hex(path)?,
    })
}

// ---------- The form POST ----------

/// The form's text parts, then the head of the file part; the file's bytes go
/// between this and `form_tail`.
fn form_head(boundary: &str, fields: &[(String, String)], file_name: &str) -> Vec<u8> {
    let mut head = String::new();
    for (name, value) in fields {
        head.push_str(&format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n"
        ));
    }
    head.push_str(&format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{file_name}\"\r\n\r\n"
    ));
    head.into_bytes()
}

fn form_tail(boundary: &str) -> Vec<u8> {
    format!("\r\n--{boundary}--\r\n").into_bytes()
}

// A field name or value is sent as it is, so one that could end its part
// early is refused.
fn check_fields(fields: &[(String, String)]) -> Result<(), String> {
    let unsafe_text = |text: &str| text.contains(['\r', '\n', '"']);
    if fields
        .iter()
        .any(|(name, value)| unsafe_text(name) || value.contains(['\r', '\n']))
    {
        return Err(err(UPLOAD_FAILED, "a form field has a line break or quote"));
    }
    Ok(())
}

async fn send_form(
    upload_id: &str,
    url: Url,
    fields: &[(String, String)],
    path: &Path,
    progress: &mut ProgressSink,
    idle_timeout: Duration,
) -> Result<(), String> {
    check_fields(fields)?;
    // A read timeout starts before the POST body has finished streaming.
    // A large build can take much longer than that to send.
    let client = download::http_client_builder()
        .build()
        .map_err(|error| err(UPLOAD_FAILED, error))?;
    let file = tokio::fs::File::open(path)
        .await
        .map_err(|error| err(UPLOAD_FAILED, error))?;
    let size = file
        .metadata()
        .await
        .map_err(|error| err(UPLOAD_FAILED, error))?
        .len();
    let boundary = format!(
        "routevn-{}",
        path.file_stem().unwrap_or_default().to_string_lossy()
    );
    let file_name = path.file_name().unwrap_or_default().to_string_lossy();
    let head = form_head(&boundary, fields, &file_name);
    let tail = form_tail(&boundary);
    let length = head.len() as u64 + size + tail.len() as u64;

    progress.emit(0, size);
    let sent = Arc::new(AtomicU64::new(0));
    let counter = Arc::clone(&sent);
    let file_chunks = stream::unfold(file, move |mut file| {
        let counter = Arc::clone(&counter);
        async move {
            let mut buffer = vec![0u8; CHUNK_BYTES];
            match file.read(&mut buffer).await {
                Ok(0) => None,
                Ok(read) => {
                    buffer.truncate(read);
                    counter.fetch_add(read as u64, Ordering::Relaxed);
                    Some((Ok::<_, std::io::Error>(buffer), file))
                }
                Err(error) => Some((Err(error), file)),
            }
        }
    });
    let body = stream::iter([Ok(head)])
        .chain(file_chunks)
        .chain(stream::iter([Ok(tail)]));

    let request = client
        .post(url)
        .header(
            reqwest::header::CONTENT_TYPE,
            format!("multipart/form-data; boundary={boundary}"),
        )
        .header(reqwest::header::CONTENT_LENGTH, length)
        .body(reqwest::Body::wrap_stream(body))
        .send();
    // Track the bytes the HTTP client pulls from the stream. Once the
    // body ends, the same idle limit bounds the wait for response headers.
    let watch = async {
        let mut last_sent = 0;
        let mut last_progress = tokio::time::Instant::now();
        loop {
            tokio::time::sleep(CANCEL_POLL).await;
            if is_cancelled(upload_id) {
                return err(CANCELLED, "the upload was cancelled");
            }
            let current = sent.load(Ordering::Relaxed);
            if current != last_sent {
                last_sent = current;
                last_progress = tokio::time::Instant::now();
            } else if last_progress.elapsed() >= idle_timeout {
                return err(UPLOAD_FAILED, "the upload timed out");
            }
            progress.report(current, size);
        }
    };
    let response = match select(Box::pin(request), Box::pin(watch)).await {
        Either::Left((response, _)) => response.map_err(|error| err(UPLOAD_FAILED, error))?,
        Either::Right((error, _)) => return Err(error),
    };
    let status = response.status();
    if !status.is_success() {
        return Err(err(UPLOAD_FAILED, format!("HTTP {status}")));
    }
    progress.emit(size, size);
    Ok(())
}

pub async fn upload_build(
    folder: &Path,
    upload_id: &str,
    path: &str,
    url: &str,
    fields: &[(String, String)],
    progress: &mut ProgressSink,
) -> Result<(), String> {
    let path = owned_build(folder, path)?;
    let url = Url::parse(url).map_err(|error| err(UPLOAD_FAILED, error))?;
    download::validate_url(&url)?;
    if is_cancelled(upload_id) {
        return Err(err(CANCELLED, "the upload was cancelled"));
    }
    send_form(upload_id, url, fields, &path, progress, UPLOAD_IDLE_TIMEOUT).await
}

/// Builds a version's `package.bin` to upload, and returns its path, size and
/// SHA-256.
#[tauri::command]
pub async fn create_publisher_build(
    assets: Vec<ZipAssetInput>,
    instructions_json: String,
    on_progress: Channel<ZipExportProgress>,
) -> Result<Build, String> {
    let source = BuildSource {
        assets,
        instructions_json,
    };
    tauri::async_runtime::spawn_blocking(move || {
        create_build(&builds_folder(), source, &throttled_progress(on_progress))
    })
    .await
    .map_err(|error| err(BUILD_FAILED, error))?
}

/// Writes a ZIP of `entries` that Creator lists, such as an asset pack's or a
/// project template's, as a build, and returns its path, size and SHA-256.
#[tauri::command]
pub async fn create_publisher_zip_build(
    entries: Vec<ZipEntry>,
    on_progress: Channel<ZipExportProgress>,
) -> Result<Build, String> {
    tauri::async_runtime::spawn_blocking(move || {
        create_zip_build(&builds_folder(), entries, &throttled_progress(on_progress))
    })
    .await
    .map_err(|error| err(BUILD_FAILED, error))?
}

/// The size and SHA-256 of each file in `paths`, for a ZIP's manifest that
/// lists them. Progress counts the bytes read.
#[tauri::command]
pub async fn digest_publisher_build_files(
    paths: Vec<String>,
    on_progress: Channel<ZipExportProgress>,
) -> Result<Vec<FileDigest>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        digest_files(&paths, &throttled_progress(on_progress))
    })
    .await
    .map_err(|error| err(BUILD_FAILED, error))?
}

/// POSTs a build from `create_publisher_build` or `create_publisher_zip_build`
/// to a signed form: every field in order, then the file. Progress counts the
/// file's bytes sent.
#[tauri::command]
pub async fn upload_publisher_build(
    upload_id: String,
    path: String,
    url: String,
    fields: Vec<(String, String)>,
    on_progress: Channel<download::ProgressEvent>,
) -> Result<(), String> {
    let mut progress = channel_sink(on_progress);
    upload_build(
        &builds_folder(),
        &upload_id,
        &path,
        &url,
        &fields,
        &mut progress,
    )
    .await
}

/// Stops the upload `upload_id`, which rejects with the code `cancelled`,
/// whether it is running or has yet to start.
#[tauri::command]
pub fn cancel_publisher_upload(upload_id: String) {
    if let Ok(mut cancelled) = CANCELLED_UPLOAD.lock() {
        *cancelled = Some(upload_id);
    }
}

/// Removes a build from `create_publisher_build` or
/// `create_publisher_zip_build`. A path outside the builds folder is left
/// alone.
#[tauri::command]
pub fn discard_publisher_build(path: String) -> Result<(), String> {
    let path = owned_build(&builds_folder(), &path)?;
    match fs::remove_file(path) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
            Err(err(DISCARD_FAILED, error))
        }
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::download::tests::recording;
    use std::io::Write;
    use std::sync::mpsc;

    fn folder() -> tempfile::TempDir {
        tempfile::tempdir().unwrap()
    }

    fn build_file(folder: &Path, bytes: &[u8]) -> String {
        let path = folder.join("build-one.zip");
        fs::write(&path, bytes).unwrap();
        path.to_string_lossy().into_owned()
    }

    fn fields() -> Vec<(String, String)> {
        vec![
            ("key".to_string(), "uploads/one".to_string()),
            ("Content-Type".to_string(), "application/zip".to_string()),
            ("signature".to_string(), "c2lnbmVk".to_string()),
        ]
    }

    // Accepts one request, reads its whole body by Content-Length, answers
    // with `status`, and sends back what it read.
    fn spawn_form_server(status: &'static str) -> (String, mpsc::Receiver<(String, Vec<u8>)>) {
        spawn_paced_form_server(status, Duration::ZERO)
    }

    fn spawn_paced_form_server(
        status: &'static str,
        delay: Duration,
    ) -> (String, mpsc::Receiver<(String, Vec<u8>)>) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = Vec::new();
            let mut buffer = [0u8; 65536];
            let head_end = loop {
                let read = stream.read(&mut buffer).unwrap();
                request.extend_from_slice(&buffer[..read]);
                if let Some(end) = request.windows(4).position(|w| w == b"\r\n\r\n") {
                    break end + 4;
                }
            };
            let head = String::from_utf8_lossy(&request[..head_end]).into_owned();
            let length: usize = head
                .lines()
                .find_map(|line| {
                    let (name, value) = line.split_once(':')?;
                    name.eq_ignore_ascii_case("content-length")
                        .then(|| value.trim().parse().unwrap())
                })
                .unwrap();
            while request.len() < head_end + length {
                if !delay.is_zero() {
                    std::thread::sleep(delay);
                }
                let chunk = (head_end + length - request.len()).min(CHUNK_BYTES);
                let offset = request.len();
                request.resize(offset + chunk, 0);
                if stream.read_exact(&mut request[offset..]).is_err() {
                    return;
                }
            }
            let reply =
                format!("HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
            stream.write_all(reply.as_bytes()).unwrap();
            tx.send((head, request[head_end..].to_vec())).unwrap();
        });
        (format!("http://{addr}/upload"), rx)
    }

    fn run_upload(folder: &Path, path: &str, url: &str) -> (Result<(), String>, Vec<(u64, u64)>) {
        let (mut sink, events) = recording();
        let result = tauri::async_runtime::block_on(upload_build(
            folder,
            "upload-one",
            path,
            url,
            &fields(),
            &mut sink,
        ));
        let events = events.lock().unwrap().clone();
        (result, events)
    }

    fn source_file(folder: &Path, name: &str, bytes: &[u8]) -> String {
        let path = folder.join(name);
        fs::write(&path, bytes).unwrap();
        path.to_string_lossy().into_owned()
    }

    // Entries as the webview sends them.
    fn zip_entries(value: serde_json::Value) -> Vec<ZipEntry> {
        serde_json::from_value(value).unwrap()
    }

    fn files_in(folder: &Path) -> usize {
        fs::read_dir(folder)
            .map(|entries| entries.count())
            .unwrap_or(0)
    }

    #[test]
    fn a_zip_build_has_the_given_entries_with_files_streamed_from_disk() {
        let builds = folder();
        let sources = folder();
        let large: Vec<u8> = (0..700_000u32).map(|i| (i % 251) as u8).collect();
        let large_path = source_file(sources.path(), "file-one", &large);
        let small_path = source_file(sources.path(), "file-two", b"Project One");
        let entries = zip_entries(serde_json::json!([
            { "kind": "bytes", "name": "manifest.json",
              "base64": "eyJuYW1lIjoiUHJvamVjdCBPbmUifQ==" },
            { "kind": "folder", "name": "files/" },
            { "kind": "file", "name": "files/file-one", "path": large_path },
            { "kind": "file", "name": "files/file-two", "path": small_path },
        ]));
        let events = std::sync::Mutex::new(Vec::new());

        let build = create_zip_build(builds.path(), entries, &|progress| {
            events
                .lock()
                .unwrap()
                .push((progress.phase, progress.current, progress.total));
        })
        .unwrap();

        let bytes = fs::read(&build.path).unwrap();
        assert_eq!(build.size_bytes, bytes.len() as u64);
        assert_eq!(build.sha256, format!("{:x}", Sha256::digest(&bytes)));
        assert!(build.path.ends_with(".zip"));
        assert!(owned_build(builds.path(), &build.path).is_ok());

        let mut archive = zip::ZipArchive::new(File::open(&build.path).unwrap()).unwrap();
        let expected: [(&str, &[u8]); 4] = [
            ("manifest.json", br#"{"name":"Project One"}"#),
            ("files/", b""),
            ("files/file-one", &large),
            ("files/file-two", b"Project One"),
        ];
        assert_eq!(archive.len(), expected.len());
        for (index, (name, content)) in expected.iter().enumerate() {
            let mut entry = archive.by_index(index).unwrap();
            assert_eq!(entry.name(), *name);
            assert_eq!(entry.compression(), zip::CompressionMethod::Stored);
            let mut read = Vec::new();
            entry.read_to_end(&mut read).unwrap();
            assert_eq!(read, *content);
        }
        assert!(archive.by_index(1).unwrap().is_dir());

        // The large file is written a chunk at a time, never read whole.
        let events = events.into_inner().unwrap();
        let total = 22 + 700_000 + 11;
        assert!(events.len() > 4);
        assert!(
            events
                .iter()
                .all(|(phase, _, all)| phase == "writeZip" && *all == total)
        );
        assert!(events.windows(2).all(|pair| pair[0].1 <= pair[1].1));
        assert!(
            events
                .iter()
                .any(|(_, current, _)| *current > 22 && *current < 22 + 700_000)
        );
        assert_eq!(events.last().map(|event| event.1), Some(total));
    }

    #[test]
    fn a_zip_build_with_a_missing_file_fails_and_leaves_nothing() {
        let builds = folder();
        let sources = folder();
        let missing = sources
            .path()
            .join("file-lost")
            .to_string_lossy()
            .into_owned();
        let entries = zip_entries(serde_json::json!([
            { "kind": "bytes", "name": "manifest.json", "base64": "e30=" },
            { "kind": "file", "name": "files/file-lost", "path": missing },
        ]));

        let result = create_zip_build(builds.path(), entries, &|_| {});

        assert!(result.unwrap_err().starts_with("buildFailed: "));
        assert_eq!(files_in(builds.path()), 0);
    }

    #[test]
    fn a_zip_build_over_the_limit_is_refused_before_it_is_written() {
        let builds = folder();
        let sources = folder();
        let path = sources.path().join("file-large");
        File::create(&path)
            .unwrap()
            .set_len(MAX_BUILD_BYTES + 1)
            .unwrap();
        let entries = zip_entries(serde_json::json!([
            { "kind": "file", "name": "files/file-large",
              "path": path.to_string_lossy() },
        ]));

        let result = create_zip_build(builds.path(), entries, &|_| {});

        assert!(result.unwrap_err().starts_with("tooLarge: "));
        assert_eq!(files_in(builds.path()), 0);
    }

    #[test]
    fn files_are_digested_as_their_size_and_sha256() {
        let sources = folder();
        let abc = source_file(sources.path(), "file-one", b"abc");
        let empty = source_file(sources.path(), "file-two", b"");
        let events = std::sync::Mutex::new(Vec::new());

        let digests = digest_files(&[abc, empty], &|progress| {
            events
                .lock()
                .unwrap()
                .push((progress.phase, progress.current, progress.total));
        })
        .unwrap();

        assert_eq!(
            serde_json::to_value(&digests).unwrap(),
            serde_json::json!([
                { "sizeBytes": 3,
                  "sha256": "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" },
                { "sizeBytes": 0,
                  "sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" },
            ])
        );
        let events = events.into_inner().unwrap();
        assert_eq!(events.first(), Some(&("readFiles".to_string(), 0, 3)));
        assert_eq!(events.last(), Some(&("readFiles".to_string(), 3, 3)));
    }

    #[test]
    fn a_missing_file_fails_its_digest() {
        let sources = folder();
        let missing = sources
            .path()
            .join("file-lost")
            .to_string_lossy()
            .into_owned();

        let result = digest_files(&[missing], &|_| {});

        assert!(result.unwrap_err().starts_with("buildFailed: "));
    }

    #[test]
    fn a_build_is_posted_as_the_last_part_of_the_form_with_a_declared_length() {
        let folder = folder();
        let bytes: Vec<u8> = (0..700_000u32).map(|i| (i % 251) as u8).collect();
        let path = build_file(folder.path(), &bytes);
        let (url, requests) = spawn_form_server("204 No Content");

        let (result, events) = run_upload(folder.path(), &path, &url);

        assert_eq!(result, Ok(()));
        let (head, body) = requests.recv().unwrap();
        assert!(head.starts_with("POST /upload HTTP/1.1"));
        assert!(!head.to_ascii_lowercase().contains("transfer-encoding"));
        let boundary = "routevn-build-one";
        assert!(head.contains(&format!("multipart/form-data; boundary={boundary}")));
        let mut expected = form_head(boundary, &fields(), "build-one.zip");
        expected.extend_from_slice(&bytes);
        expected.extend_from_slice(&form_tail(boundary));
        assert_eq!(body, expected);
        let text = String::from_utf8_lossy(&body);
        assert!(text.starts_with(
            "--routevn-build-one\r\nContent-Disposition: form-data; name=\"key\"\r\n\r\nuploads/one\r\n"
        ));
        assert_eq!(events.first(), Some(&(0, 700_000)));
        assert_eq!(events.last(), Some(&(700_000, 700_000)));
    }

    #[test]
    fn an_upload_can_outlast_the_timeout_while_making_progress() {
        let folder = folder();
        let path = build_file(folder.path(), &vec![0; 16 * 1024 * 1024]);
        // A 256 KiB read every 25 ms takes at least 1.6 s to receive 16 MiB.
        let (url, requests) = spawn_paced_form_server("204 No Content", Duration::from_millis(25));
        let (mut sink, _) = recording();
        let timeout = Duration::from_secs(1);
        let started = std::time::Instant::now();
        let result = tauri::async_runtime::block_on(send_form(
            "upload-paced",
            Url::parse(&url).unwrap(),
            &fields(),
            Path::new(&path),
            &mut sink,
            timeout,
        ));

        assert_eq!(result, Ok(()));
        assert!(started.elapsed() > timeout);
        let (_, body) = requests.recv().unwrap();
        assert!(body.len() > 16 * 1024 * 1024);
    }

    #[test]
    #[ignore = "uses the full 30-second timeout"]
    fn a_steady_upload_can_take_more_than_thirty_seconds() {
        let folder = folder();
        let path = build_file(folder.path(), &vec![0; 16 * 1024 * 1024]);
        let (url, _requests) =
            spawn_paced_form_server("204 No Content", Duration::from_millis(520));
        let started = std::time::Instant::now();

        let (result, _) = run_upload(folder.path(), &path, &url);

        assert_eq!(result, Ok(()));
        assert!(started.elapsed() > Duration::from_secs(30));
    }

    // Leave the connection queued. A large build stalls mid-body
    // and a small build waits for the HTTP response.
    fn stalled_upload(upload_id: &str, size: usize, sink: &mut ProgressSink) -> Result<(), String> {
        let folder = folder();
        let path = build_file(folder.path(), &vec![0; size]);
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = Url::parse(&format!("http://{}/upload", listener.local_addr().unwrap())).unwrap();
        tauri::async_runtime::block_on(async {
            let fields = fields();
            let post = send_form(
                upload_id,
                url,
                &fields,
                Path::new(&path),
                sink,
                Duration::from_millis(500),
            );
            tokio::time::timeout(Duration::from_secs(4), post)
                .await
                .unwrap()
        })
    }

    #[test]
    fn an_upload_times_out_when_the_server_stops_reading_or_never_answers() {
        for size in [16 * 1024 * 1024, 1024] {
            let (mut sink, _) = recording();
            let result = stalled_upload("upload-stalled", size, &mut sink);
            assert_eq!(
                result,
                Err("uploadFailed: the upload timed out".to_string())
            );
        }
    }

    #[test]
    fn a_refused_post_fails_the_upload() {
        let folder = folder();
        let path = build_file(folder.path(), b"Project One build");
        let (url, _requests) = spawn_form_server("403 Forbidden");

        let (result, _) = run_upload(folder.path(), &path, &url);

        assert_eq!(result, Err("uploadFailed: HTTP 403 Forbidden".to_string()));
    }

    // Only the last cancelled ID is kept, so serialize cancellation tests.
    static CANCEL_TEST: Mutex<()> = Mutex::new(());

    #[test]
    fn a_stalled_upload_can_be_cancelled_before_it_times_out() {
        let _guard = CANCEL_TEST.lock().unwrap();
        let mut sink = ProgressSink::new(|event| {
            if event.current > 0 {
                cancel_publisher_upload("upload-cancel".to_string());
            }
        });
        let result = stalled_upload("upload-cancel", 1024, &mut sink);
        assert_eq!(
            result,
            Err("cancelled: the upload was cancelled".to_string())
        );
    }

    #[test]
    fn a_cancel_that_comes_before_the_upload_starts_stops_it() {
        let _guard = CANCEL_TEST.lock().unwrap();
        let folder = folder();
        let path = build_file(folder.path(), b"Project One build");
        let (url, requests) = spawn_form_server("204 No Content");
        cancel_publisher_upload("upload-early".to_string());
        let (mut sink, _) = recording();

        let result = tauri::async_runtime::block_on(upload_build(
            folder.path(),
            "upload-early",
            &path,
            &url,
            &fields(),
            &mut sink,
        ));

        assert_eq!(
            result,
            Err("cancelled: the upload was cancelled".to_string())
        );
        assert!(requests.try_recv().is_err());
    }

    #[test]
    fn a_path_naming_a_folder_is_not_a_build() {
        let folder = folder();
        let inner = folder.path().join("inner");
        fs::create_dir(&inner).unwrap();

        for path in [folder.path().join("."), inner.join(".."), inner.join(".")] {
            let result = owned_build(folder.path(), &path.to_string_lossy());
            assert!(result.unwrap_err().starts_with("notABuild: "), "{path:?}");
        }
    }

    #[test]
    fn only_builds_in_the_builds_folder_are_sent() {
        let folder = folder();
        let elsewhere = tempfile::tempdir().unwrap();
        let path = build_file(elsewhere.path(), b"Project One build");

        let (result, _) = run_upload(folder.path(), &path, "http://127.0.0.1:9/");

        assert!(result.unwrap_err().starts_with("notABuild: "));
    }

    #[test]
    fn a_form_on_a_non_loopback_http_host_is_refused() {
        let folder = folder();
        let path = build_file(folder.path(), b"Project One build");

        let (result, _) = run_upload(folder.path(), &path, "http://files.example/");

        assert!(result.unwrap_err().starts_with("invalidUrl: "));
    }

    #[test]
    fn a_field_that_could_end_its_part_early_is_refused() {
        let unsafe_fields = vec![("key".to_string(), "a\r\n--x".to_string())];
        assert!(check_fields(&unsafe_fields).is_err());
        assert!(check_fields(&fields()).is_ok());
    }

    #[test]
    fn a_package_build_is_written_hashed_and_kept_in_the_folder() {
        let folder = folder();
        let source = BuildSource {
            assets: Vec::new(),
            instructions_json: r#"{"projectData":{}}"#.to_string(),
        };

        let build = create_build(folder.path(), source, &|_| {}).unwrap();

        let bytes = fs::read(&build.path).unwrap();
        assert_eq!(build.size_bytes, bytes.len() as u64);
        assert_eq!(build.sha256, format!("{:x}", Sha256::digest(&bytes)));
        assert!(build.path.ends_with(".bin"));
        assert!(owned_build(folder.path(), &build.path).is_ok());
    }

    #[test]
    fn the_sha256_of_a_known_file_matches_its_published_digest() {
        let folder = folder();
        let path = folder.path().join("abc");
        fs::write(&path, b"abc").unwrap();
        assert_eq!(
            sha256_hex(&path).unwrap(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
}
