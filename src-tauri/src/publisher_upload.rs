//! Uploading a build to RouteVN Publisher with an upload code. The build is
//! written to a file in this app's own temporary folder, hashed, then sent
//! from disk as the last part of a signed form POST, so a file of up to 2 GiB
//! never passes through the webview. Only files in that folder can be sent or
//! discarded.

use std::fs::{self, File};
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;

use futures_util::future::{Either, select};
use futures_util::{StreamExt, stream};
use routevn_exporter::{ZipAssetInput, ZipExportProgress};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::ipc::Channel;
use tokio::io::AsyncReadExt;
use url::Url;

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

/// Set by `cancel_publisher_upload` and cleared when an upload starts.
static CANCEL_REQUESTED: AtomicBool = AtomicBool::new(false);

/// What is built: the Web export's `package.bin`, or the whole Web export ZIP.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum BuildKind {
    Package,
    Zip,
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
    if parent.is_none() || parent != folder {
        return Err(err(NOT_A_BUILD, "not a build this app made"));
    }
    Ok(path)
}

fn sha256_hex(path: &Path) -> Result<String, String> {
    let file = File::open(path).map_err(|error| err(BUILD_FAILED, error))?;
    let mut reader = BufReader::with_capacity(CHUNK_BYTES, file);
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; CHUNK_BYTES];
    loop {
        let read = reader
            .read(&mut buffer)
            .map_err(|error| err(BUILD_FAILED, error))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

pub struct BuildSource {
    pub kind: BuildKind,
    pub assets: Vec<ZipAssetInput>,
    pub instructions_json: String,
    pub index_html: Option<String>,
    pub main_js: Option<String>,
    pub manifest_json: Option<String>,
    pub web_icon_file_id: Option<String>,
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

/// Writes the build to a new file in `folder` and reads its size and SHA-256.
/// A build over 2 GiB, or one that fails, leaves no file behind.
pub fn create_build(
    folder: &Path,
    source: BuildSource,
    on_progress: &(dyn Fn(ZipExportProgress) + Send + Sync),
) -> Result<Build, String> {
    let suffix = match source.kind {
        BuildKind::Package => ".bin",
        BuildKind::Zip => ".zip",
    };
    let path = new_build_file(folder, suffix)?;
    let result = write_build(&path, source, on_progress).and_then(|_| read_build(&path));
    if result.is_err() {
        let _ = fs::remove_file(&path);
    }
    result
}

/// Saves a ZIP Creator made itself, such as an asset pack's, as a build in
/// `folder`, as `create_build` does.
pub fn save_build(folder: &Path, bytes: &[u8]) -> Result<Build, String> {
    let path = new_build_file(folder, ".zip")?;
    let result = fs::write(&path, bytes)
        .map_err(|error| err(BUILD_FAILED, error))
        .and_then(|_| read_build(&path));
    if result.is_err() {
        let _ = fs::remove_file(&path);
    }
    result
}

fn write_build(
    path: &Path,
    source: BuildSource,
    on_progress: &(dyn Fn(ZipExportProgress) + Send + Sync),
) -> Result<(), String> {
    match source.kind {
        BuildKind::Package => routevn_exporter::create_package_bin_file_with_progress(
            path,
            &source.assets,
            &source.instructions_json,
            Some(on_progress),
        )
        .map(|_| ()),
        BuildKind::Zip => routevn_exporter::create_distribution_zip_streamed_sync_with_progress(
            path.to_string_lossy().into_owned(),
            source.assets,
            source.instructions_json,
            source.index_html,
            source.main_js,
            source.manifest_json,
            source.web_icon_file_id,
            false,
            Some(on_progress),
        )
        .map(|_| ()),
    }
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
    client: &reqwest::Client,
    url: Url,
    fields: &[(String, String)],
    path: &Path,
    progress: &mut ProgressSink,
) -> Result<(), String> {
    check_fields(fields)?;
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
    // Progress is read and cancelling checked while the request runs, so a
    // stalled connection can still be stopped.
    let watch = async {
        loop {
            tokio::time::sleep(CANCEL_POLL).await;
            progress.report(sent.load(Ordering::Relaxed), size);
            if CANCEL_REQUESTED.load(Ordering::SeqCst) {
                return;
            }
        }
    };
    let response = match select(Box::pin(request), Box::pin(watch)).await {
        Either::Left((response, _)) => response.map_err(|error| err(UPLOAD_FAILED, error))?,
        Either::Right(((), _)) => return Err(err(CANCELLED, "the upload was cancelled")),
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
    path: &str,
    url: &str,
    fields: &[(String, String)],
    progress: &mut ProgressSink,
) -> Result<(), String> {
    let path = owned_build(folder, path)?;
    let url = Url::parse(url).map_err(|error| err(UPLOAD_FAILED, error))?;
    download::validate_url(&url)?;
    let client = download::build_http_client().map_err(|error| err(UPLOAD_FAILED, error))?;
    send_form(&client, url, fields, &path, progress).await
}

/// Builds the file to upload, `kind` as the publication takes it, and returns
/// its path, size and SHA-256.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn create_publisher_build(
    kind: BuildKind,
    assets: Vec<ZipAssetInput>,
    instructions_json: String,
    index_html: Option<String>,
    main_js: Option<String>,
    manifest_json: Option<String>,
    web_icon_file_id: Option<String>,
    on_progress: Channel<ZipExportProgress>,
) -> Result<Build, String> {
    let source = BuildSource {
        kind,
        assets,
        instructions_json,
        index_html,
        main_js,
        manifest_json,
        web_icon_file_id,
    };
    tauri::async_runtime::spawn_blocking(move || {
        create_build(&builds_folder(), source, &throttled_progress(on_progress))
    })
    .await
    .map_err(|error| err(BUILD_FAILED, error))?
}

/// Saves a ZIP Creator made itself, an asset pack's, sent as the request's
/// raw body, and returns its path, size and SHA-256.
#[tauri::command]
pub async fn save_publisher_build(request: tauri::ipc::Request<'_>) -> Result<Build, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(err(BUILD_FAILED, "the build's bytes were not sent"));
    };
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || save_build(&builds_folder(), &bytes))
        .await
        .map_err(|error| err(BUILD_FAILED, error))?
}

/// POSTs a build from `create_publisher_build` or `save_publisher_build` to a
/// signed form: every field in order, then the file. Progress counts the
/// file's bytes sent.
#[tauri::command]
pub async fn upload_publisher_build(
    path: String,
    url: String,
    fields: Vec<(String, String)>,
    on_progress: Channel<download::ProgressEvent>,
) -> Result<(), String> {
    CANCEL_REQUESTED.store(false, Ordering::SeqCst);
    let mut progress = channel_sink(on_progress);
    upload_build(&builds_folder(), &path, &url, &fields, &mut progress).await
}

/// Stops the running upload, which rejects with the code `cancelled`.
#[tauri::command]
pub fn cancel_publisher_upload() {
    CANCEL_REQUESTED.store(true, Ordering::SeqCst);
}

/// Removes a build from `create_publisher_build` or `save_publisher_build`. A
/// path outside the builds folder is left alone.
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
                let read = stream.read(&mut buffer).unwrap();
                request.extend_from_slice(&buffer[..read]);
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
        let result =
            tauri::async_runtime::block_on(upload_build(folder, path, url, &fields(), &mut sink));
        let events = events.lock().unwrap().clone();
        (result, events)
    }

    #[test]
    fn a_saved_build_is_a_new_file_in_the_folder_with_its_size_and_sha256() {
        let folder = folder();

        let build = save_build(folder.path(), b"abc").unwrap();

        assert_eq!(build.size_bytes, 3);
        assert_eq!(
            build.sha256,
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(fs::read(&build.path).unwrap(), b"abc");
        assert!(build.path.ends_with(".zip"));
        assert!(owned_build(folder.path(), &build.path).is_ok());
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
    fn a_refused_post_fails_the_upload() {
        let folder = folder();
        let path = build_file(folder.path(), b"Project One build");
        let (url, _requests) = spawn_form_server("403 Forbidden");

        let (result, _) = run_upload(folder.path(), &path, &url);

        assert_eq!(result, Err("uploadFailed: HTTP 403 Forbidden".to_string()));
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
            kind: BuildKind::Package,
            assets: Vec::new(),
            instructions_json: r#"{"projectData":{}}"#.to_string(),
            index_html: None,
            main_js: None,
            manifest_json: None,
            web_icon_file_id: None,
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
