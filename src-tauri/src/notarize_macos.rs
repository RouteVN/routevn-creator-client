//! Notarized macOS export. Builds the game application, puts it in an Xcode
//! archive, and has Xcode sign it with the creator's Developer ID and send it
//! to Apple. When Apple approves it, Xcode exports the application with
//! Apple's ticket attached. Creator never sees certificates or passwords.
//!
//! Apple can take longer than usual, so a submitted archive is kept in
//! Creator's data folder until it is exported, and the export can be
//! finished later. Runs only on macOS with Xcode.

// Other hosts only report that notarization is unsupported.
#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use routevn_android_export::space::{self, SpaceNeed};
use serde::{Deserialize, Serialize};
use tauri::Manager;
use tauri::ipc::Channel;

use crate::export_progress::throttled_progress;
use crate::xcode::{AppleTeam, ToolError, XcodeStatus};

/// A failure as the frontend receives it: a stable `code` it can explain,
/// and the details. `pending` is true when Apple has the game, so the export
/// can still be finished later.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NotarizationError {
    pub code: &'static str,
    pub message: String,
    pub pending: bool,
}

impl NotarizationError {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            pending: false,
        }
    }

    fn failed(message: impl Into<String>) -> Self {
        Self::new("export-failed", message)
    }
}

impl From<ToolError> for NotarizationError {
    fn from(error: ToolError) -> Self {
        Self::new(error.code, error.message)
    }
}

/// Set by `cancel_macos_notarization` and cleared when an export starts or
/// is finished. It cancels an export that is not submitted yet. Once Apple
/// has the game, it only stops waiting.
static CANCEL_REQUESTED: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotarizationRequirements {
    pub xcode: XcodeStatus,
    /// The teams that can notarize, so not the free Personal Teams.
    pub teams: Vec<AppleTeam>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotarizedExportRequest {
    pub template_path: PathBuf,
    pub output_path: PathBuf,
    pub assets: Vec<routevn_exporter::ZipAssetInput>,
    pub instructions_json: String,
    pub icon_png: Vec<u8>,
    /// Identify the release, so the export can be finished from its version.
    pub project_id: String,
    pub version_id: String,
    pub title: String,
    pub short_version: String,
    pub bundle_version: String,
    pub application_identifier: String,
    pub team_id: String,
}

/// A game that Apple has, kept next to its archive until it is exported.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Submission {
    pub project_id: String,
    pub version_id: String,
    pub title: String,
    pub short_version: String,
    pub bundle_version: String,
    pub application_identifier: String,
    pub team_id: String,
    /// Milliseconds since the epoch.
    pub submitted_at: u64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PendingNotarization {
    pub id: String,
    #[serde(flatten)]
    pub submission: Submission,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(
    tag = "status",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum NotarizedExportResult {
    /// The notarized application was saved.
    Completed { output_path: PathBuf },
    /// Apple is still checking the game.
    Pending { id: String },
}

async fn run_blocking<T: Send + 'static>(
    task: impl FnOnce() -> Result<T, NotarizationError> + Send + 'static,
) -> Result<T, NotarizationError> {
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|error| {
            NotarizationError::failed(format!("Failed to run the notarization task: {error}"))
        })?
}

fn storage_folder(app: &tauri::AppHandle) -> Result<PathBuf, NotarizationError> {
    app.path()
        .app_data_dir()
        .map(|folder| folder.join("macos-notarization"))
        .map_err(|error| {
            NotarizationError::failed(format!("Failed to find the app data folder: {error}"))
        })
}

/// The Xcode status and the teams that can notarize. Slow (it runs Xcode's
/// tools), so the frontend asks when the creator chooses a notarized export.
#[tauri::command]
pub async fn get_macos_notarization_requirements()
-> Result<NotarizationRequirements, NotarizationError> {
    run_blocking(|| Ok(imp::requirements())).await
}

/// Builds, submits, and waits for a notarized export.
#[tauri::command]
pub async fn export_notarized_macos_application(
    app: tauri::AppHandle,
    request: NotarizedExportRequest,
    on_progress: Channel<routevn_exporter::ZipExportProgress>,
) -> Result<NotarizedExportResult, NotarizationError> {
    CANCEL_REQUESTED.store(false, Ordering::SeqCst);
    let storage = storage_folder(&app)?;
    run_blocking(move || {
        imp::export(
            request,
            &storage,
            &throttled_progress(on_progress),
            &CANCEL_REQUESTED,
        )
    })
    .await
}

/// Waits for a game submitted earlier, then saves it to `output_path`.
#[tauri::command]
pub async fn finish_macos_notarization(
    app: tauri::AppHandle,
    id: String,
    output_path: PathBuf,
    on_progress: Channel<routevn_exporter::ZipExportProgress>,
) -> Result<NotarizedExportResult, NotarizationError> {
    CANCEL_REQUESTED.store(false, Ordering::SeqCst);
    let storage = storage_folder(&app)?;
    run_blocking(move || {
        imp::finish(
            &id,
            &output_path,
            &storage,
            &throttled_progress(on_progress),
            &CANCEL_REQUESTED,
        )
    })
    .await
}

/// The games submitted to Apple but not exported yet, newest first.
#[tauri::command]
pub async fn list_macos_notarizations(
    app: tauri::AppHandle,
) -> Result<Vec<PendingNotarization>, NotarizationError> {
    let storage = storage_folder(&app)?;
    run_blocking(move || {
        clean_up(&storage, now_ms());
        Ok(list_submissions(&storage))
    })
    .await
}

/// Cancels the running export, or stops waiting when Apple has the game.
#[tauri::command]
pub fn cancel_macos_notarization() {
    CANCEL_REQUESTED.store(true, Ordering::SeqCst);
}

const ARCHIVE_NAME: &str = "Game.xcarchive";
const SUBMISSION_FILE: &str = "submission.json";
const DAY_MS: u64 = 24 * 60 * 60 * 1000;
/// How long a submitted game that was never finished is kept.
const SUBMISSION_LIFETIME_MS: u64 = 30 * DAY_MS;
/// How long a folder without a submission is kept. Another export may still
/// be building or uploading in it.
const ABANDONED_LIFETIME_MS: u64 = DAY_MS;

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |elapsed| {
            u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX)
        })
}

/// The folder of a submission. The ID comes from the frontend, so it must be
/// one this module makes, never a path.
fn submission_folder(storage: &Path, id: &str) -> Option<PathBuf> {
    let valid = !id.is_empty() && id.bytes().all(|byte| byte.is_ascii_digit() || byte == b'-');
    valid.then(|| storage.join(id))
}

fn read_submission(folder: &Path) -> Option<Submission> {
    let json = std::fs::read(folder.join(SUBMISSION_FILE)).ok()?;
    let submission = serde_json::from_slice(&json).ok()?;
    folder.join(ARCHIVE_NAME).is_dir().then_some(submission)
}

/// Written to the side and renamed, so it is never read half-written.
fn write_submission(folder: &Path, submission: &Submission) -> std::io::Result<()> {
    let part = folder.join("submission.json.part");
    std::fs::write(&part, serde_json::to_vec(submission)?)?;
    std::fs::rename(&part, folder.join(SUBMISSION_FILE))
}

/// The submission goes first, so that a folder that is only partly removed
/// is not offered again.
fn remove_submission(folder: &Path) {
    let _ = std::fs::remove_file(folder.join(SUBMISSION_FILE));
    let _ = std::fs::remove_dir_all(folder);
}

fn submission_folders(storage: &Path) -> Vec<(String, PathBuf)> {
    let Ok(entries) = std::fs::read_dir(storage) else {
        return Vec::new();
    };
    entries
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let id = entry.file_name().into_string().ok()?;
            let folder = submission_folder(storage, &id)?;
            entry.file_type().ok()?.is_dir().then_some((id, folder))
        })
        .collect()
}

fn list_submissions(storage: &Path) -> Vec<PendingNotarization> {
    let mut pending: Vec<_> = submission_folders(storage)
        .into_iter()
        .filter_map(|(id, folder)| {
            let submission = read_submission(&folder)?;
            Some(PendingNotarization { id, submission })
        })
        .collect();
    pending.sort_by_key(|entry| std::cmp::Reverse(entry.submission.submitted_at));
    pending
}

/// Removes expired submissions and what interrupted exports left behind. The
/// IDs start with the time they were made.
fn clean_up(storage: &Path, now: u64) {
    for (id, folder) in submission_folders(storage) {
        let (since, lifetime) = match read_submission(&folder) {
            Some(submission) => (submission.submitted_at, SUBMISSION_LIFETIME_MS),
            None => {
                let Some(created) = id.split('-').next().and_then(|time| time.parse().ok()) else {
                    continue;
                };
                (created, ABANDONED_LIFETIME_MS)
            }
        };
        if now.saturating_sub(since) > lifetime {
            remove_submission(&folder);
        }
    }
}

fn validate_request(request: &NotarizedExportRequest) -> Result<(), NotarizationError> {
    let invalid = |message: &str| Err(NotarizationError::new("invalid-request", message));
    if !crate::xcode::is_valid_team_id(&request.team_id) {
        return invalid("Choose the Apple team that signs the app.");
    }
    if request.project_id.is_empty() || request.version_id.is_empty() {
        return invalid("The project and version of the export are required.");
    }
    Ok(())
}

/// How many times the size of the template archive each folder may need for
/// the expanded player and its copies.
const TEMPLATE_SPACE_FACTOR: u64 = 4;

/// The free space the export needs, from the estimated size of the game
/// package and the size of the template archive.
///
/// - the storage folder holds the built game and the signed copy that Xcode
///   keeps in the archive. Building needs less: the plain package and its
///   encrypted copy
/// - Xcode signs a copy in the temporary folder and zips it to upload it;
///   later, the temporary folder holds the exported application and the copy
///   the final check expands
/// - the output folder gets the finished archive
///
/// Folders that share a volume add up.
fn space_needs<'a>(
    storage: &'a Path,
    temp: &'a Path,
    output: &'a Path,
    same_volume: impl Fn(&Path, &Path) -> bool,
    package_bytes: u64,
    template_bytes: u64,
) -> Vec<SpaceNeed<'a>> {
    let player = template_bytes.saturating_mul(TEMPLATE_SPACE_FACTOR);
    let game = package_bytes.saturating_add(player);
    let mut needs: Vec<SpaceNeed<'a>> = Vec::new();
    for (path, bytes) in [
        (storage, game.saturating_mul(2)),
        (temp, game.saturating_add(package_bytes)),
        (output, package_bytes.saturating_add(template_bytes)),
    ] {
        match needs.iter_mut().find(|need| same_volume(need.path, path)) {
            Some(need) => need.bytes = need.bytes.saturating_add(bytes),
            None => needs.push(SpaceNeed { path, bytes }),
        }
    }
    for need in &mut needs {
        need.bytes = need.bytes.saturating_add(space::SPACE_MARGIN_BYTES);
    }
    needs
}

/// What Xcode said about a submitted game that it did not export.
#[derive(Debug, PartialEq, Eq)]
enum NotarizationStatus {
    /// Apple is still checking it.
    Processing,
    /// Apple did not approve it.
    Rejected,
    /// The Apple account is no longer signed in to Xcode.
    NotSignedIn,
    /// The status could not be read, for example without a connection. The
    /// game may still be approved.
    Unknown,
}

fn classify_status(output: &str) -> NotarizationStatus {
    let lower = output.to_lowercase();
    if lower.contains("is processing and not ready for distribution") {
        NotarizationStatus::Processing
    } else if lower.contains("notarization failed") {
        NotarizationStatus::Rejected
    } else if lower.contains("no account") {
        NotarizationStatus::NotSignedIn
    } else {
        NotarizationStatus::Unknown
    }
}

/// Turns Xcode's output for a failed submission into a code the frontend can
/// explain.
fn classify_submit_failure(output: &str) -> &'static str {
    let lower = output.to_lowercase();
    if lower.contains("no account") {
        "team-not-signed-in"
    } else if lower.contains("does not have permission")
        || lower.contains("cloud signing permission error")
        || lower.contains("no signing certificate \"developer id application\"")
    {
        "team-cannot-notarize"
    } else if lower.contains("license agreement") || lower.contains("pla update") {
        "agreement-required"
    } else {
        "submit-failed"
    }
}

/// The problems in Apple's notarization log, one per line.
fn notarization_issues(log: &[u8]) -> Option<String> {
    const MAX_ISSUES: usize = 10;
    let log: serde_json::Value = serde_json::from_slice(log).ok()?;
    let issues: Vec<String> = log
        .get("issues")?
        .as_array()?
        .iter()
        .take(MAX_ISSUES)
        .filter_map(|issue| {
            let message = issue.get("message")?.as_str()?;
            Some(match issue.get("path").and_then(|path| path.as_str()) {
                Some(path) => format!("{path}: {message}"),
                None => message.to_string(),
            })
        })
        .collect();
    (!issues.is_empty()).then(|| issues.join("\n"))
}

#[cfg(not(target_os = "macos"))]
mod imp {
    use super::*;

    type Progress<'a> = &'a routevn_exporter::ZipExportProgressCallback<'a>;

    fn unsupported() -> NotarizationError {
        NotarizationError::new(
            "unsupported-host",
            "Notarized macOS export needs a Mac with Xcode.",
        )
    }

    pub fn requirements() -> NotarizationRequirements {
        NotarizationRequirements {
            xcode: XcodeStatus::unsupported_host(),
            teams: Vec::new(),
        }
    }

    pub fn export(
        _request: NotarizedExportRequest,
        _storage: &Path,
        _on_progress: Progress<'_>,
        _cancel: &AtomicBool,
    ) -> Result<NotarizedExportResult, NotarizationError> {
        Err(unsupported())
    }

    pub fn finish(
        _id: &str,
        _output_path: &Path,
        _storage: &Path,
        _on_progress: Progress<'_>,
        _cancel: &AtomicBool,
    ) -> Result<NotarizedExportResult, NotarizationError> {
        Err(unsupported())
    }
}

#[cfg(target_os = "macos")]
mod imp {
    use std::ffi::{OsStr, OsString};
    use std::fs;
    use std::time::{Duration, Instant};

    use super::*;
    use crate::export_macos::macos::{
        ApplicationSource, MacosApplicationMetadata, archive_application, assemble_application,
        emit_progress, run_tool_output, sign_application_inside_out, validate_output_path,
        verify_bundle,
    };
    use crate::xcode::{
        self, ArchiveInfo, Xcode, XcodePlatform, check_cancelled, output_text, run, run_tool,
        write_archive_info, xcodebuild_details,
    };

    type Progress<'a> = &'a routevn_exporter::ZipExportProgressCallback<'a>;

    /// Signing and uploading a game of several gigabytes on a slow
    /// connection takes hours.
    const SUBMIT_TIMEOUT: Duration = Duration::from_secs(3 * 60 * 60);
    /// Reads Apple's answer. Once the game is approved, it also copies it and
    /// attaches the ticket.
    const STATUS_TIMEOUT: Duration = Duration::from_secs(30 * 60);
    const VALIDATE_TIMEOUT: Duration = Duration::from_secs(10 * 60);
    /// How long to wait before asking Apple again.
    const STATUS_INTERVAL: Duration = Duration::from_secs(30);
    const CANCEL_INTERVAL: Duration = Duration::from_millis(100);
    /// How many times in a row the status may be unreadable, for example
    /// while the connection is down.
    const MAX_STATUS_FAILURES: u32 = 3;

    type Verify<'a> = &'a dyn Fn(&Path, &Submission) -> Result<(), String>;

    /// The parts that tests replace.
    pub(super) struct Notarizer<'a> {
        pub xcode: &'a Xcode,
        pub storage: &'a Path,
        pub status_interval: Duration,
        /// Checks the application that Xcode exported.
        pub verify: Verify<'a>,
        pub on_progress: Progress<'a>,
        pub cancel: &'a AtomicBool,
    }

    pub fn requirements() -> NotarizationRequirements {
        let (xcode, _) = xcode::check_xcode(XcodePlatform::Macos, &AtomicBool::new(false));
        NotarizationRequirements {
            xcode,
            teams: xcode::signed_in_teams()
                .into_iter()
                .filter(|team| !team.free)
                .collect(),
        }
    }

    pub fn export(
        request: NotarizedExportRequest,
        storage: &Path,
        on_progress: Progress<'_>,
        cancel: &AtomicBool,
    ) -> Result<NotarizedExportResult, NotarizationError> {
        validate_request(&request)?;
        validate_output_path(&request.output_path).map_err(NotarizationError::failed)?;
        emit_progress(Some(on_progress), "prepareApplication", 0, 0);
        let xcode = xcode::require_xcode(XcodePlatform::Macos, cancel)?;
        let notarizer = Notarizer {
            xcode: &xcode,
            storage,
            status_interval: STATUS_INTERVAL,
            verify: &|application, submission| {
                verify_notarized(&xcode, application, submission, cancel)
            },
            on_progress,
            cancel,
        };
        let id = notarizer.submit(&request)?;
        notarizer.wait_and_save(&id, &request.output_path)
    }

    pub fn finish(
        id: &str,
        output_path: &Path,
        storage: &Path,
        on_progress: Progress<'_>,
        cancel: &AtomicBool,
    ) -> Result<NotarizedExportResult, NotarizationError> {
        validate_output_path(output_path).map_err(NotarizationError::failed)?;
        emit_progress(Some(on_progress), "waitNotarization", 0, 0);
        // Whatever goes wrong before Apple answers, the game is still there.
        let xcode = xcode::require_xcode(XcodePlatform::Macos, cancel).map_err(|error| {
            let mut error = NotarizationError::from(error);
            error.pending = true;
            error
        });
        let xcode = match xcode {
            Err(error) if error.code == "cancelled" => {
                return Ok(NotarizedExportResult::Pending { id: id.to_string() });
            }
            xcode => xcode?,
        };
        Notarizer {
            xcode: &xcode,
            storage,
            status_interval: STATUS_INTERVAL,
            verify: &|application, submission| {
                verify_notarized(&xcode, application, submission, cancel)
            },
            on_progress,
            cancel,
        }
        .wait_and_save(id, output_path)
    }

    fn io_error(action: &str) -> impl Fn(std::io::Error) -> NotarizationError + '_ {
        move |error| NotarizationError::failed(format!("Failed to {action}: {error}"))
    }

    fn metadata(submission: &Submission) -> MacosApplicationMetadata {
        MacosApplicationMetadata {
            title: submission.title.clone(),
            short_version: submission.short_version.clone(),
            bundle_version: submission.bundle_version.clone(),
            application_identifier: submission.application_identifier.clone(),
            publisher: None,
            description: None,
            copyright: None,
            category: None,
        }
    }

    fn check_free_space(
        request: &NotarizedExportRequest,
        storage: &Path,
    ) -> Result<(), NotarizationError> {
        // An asset that cannot be read is reported when the game is packed.
        let asset_bytes: u64 = request
            .assets
            .iter()
            .filter_map(|asset| fs::metadata(&asset.path).ok())
            .map(|metadata| metadata.len())
            .sum();
        let template_bytes = fs::metadata(&request.template_path).map_or(0, |file| file.len());
        // The output folder may not exist yet. Its nearest existing parent
        // is on the same volume.
        let temp = std::env::temp_dir();
        let output = request
            .output_path
            .ancestors()
            .skip(1)
            .find(|folder| folder.is_dir())
            .unwrap_or(storage);
        let needs = space_needs(
            storage,
            &temp,
            output,
            space::same_volume,
            asset_bytes.saturating_add(request.instructions_json.len() as u64),
            template_bytes,
        );
        space::check_space(&needs, space::available_space)
            .map_err(|error| NotarizationError::new("not-enough-space", error.message))
    }

    impl Notarizer<'_> {
        /// Builds the game, signs it, and sends it to Apple. Returns the ID
        /// of the submission. Until Apple has the game, a failure or a
        /// cancelled export leaves nothing behind.
        pub fn submit(
            &self,
            request: &NotarizedExportRequest,
        ) -> Result<String, NotarizationError> {
            let started = now_ms();
            fs::create_dir_all(self.storage).map_err(io_error("create the export folder"))?;
            clean_up(self.storage, started);
            check_free_space(request, self.storage)?;
            let id = format!("{started}-{}", std::process::id());
            let folder = self.storage.join(&id);
            fs::create_dir(&folder).map_err(io_error("create the export folder"))?;
            let submission = self.build_and_upload(request, &folder).inspect_err(|_| {
                let _ = fs::remove_dir_all(&folder);
            })?;
            write_submission(&folder, &submission).map_err(|error| {
                let _ = fs::remove_dir_all(&folder);
                io_error("save the submission")(error)
            })?;
            // Only the newest submission of a version can be finished.
            for older in list_submissions(self.storage) {
                if older.id != id
                    && older.submission.project_id == submission.project_id
                    && older.submission.version_id == submission.version_id
                {
                    remove_submission(&self.storage.join(&older.id));
                }
            }
            Ok(id)
        }

        fn build_and_upload(
            &self,
            request: &NotarizedExportRequest,
            folder: &Path,
        ) -> Result<Submission, NotarizationError> {
            let mut submission = Submission {
                project_id: request.project_id.clone(),
                version_id: request.version_id.clone(),
                title: request.title.clone(),
                short_version: request.short_version.clone(),
                bundle_version: request.bundle_version.clone(),
                application_identifier: request.application_identifier.clone(),
                team_id: request.team_id.clone(),
                submitted_at: 0,
            };
            let metadata = metadata(&submission);
            let archive = folder.join(ARCHIVE_NAME);
            let applications = archive.join("Products/Applications");
            let workspace = folder.join("workspace");
            for path in [&applications, &workspace] {
                fs::create_dir_all(path).map_err(io_error("create the Xcode archive"))?;
            }
            let application = assemble_application(
                &ApplicationSource {
                    template_path: &request.template_path,
                    metadata: &metadata,
                    icon_png: &request.icon_png,
                    assets: &request.assets,
                    instructions_json: &request.instructions_json,
                },
                &workspace,
                &applications,
                Some(self.on_progress),
                self.cancel,
            )
            .map_err(|message| match check_cancelled(self.cancel) {
                Err(cancelled) => cancelled.into(),
                Ok(()) => NotarizationError::failed(message),
            })?;
            fs::remove_dir_all(&workspace).map_err(io_error("clean up the export"))?;

            emit_progress(Some(self.on_progress), "signApplication", 0, 0);
            sign_application_inside_out(&application.path, true)
                .and_then(|()| verify_bundle(&application.path, &metadata))
                .map_err(NotarizationError::failed)?;
            let application_name = application
                .path
                .file_name()
                .and_then(OsStr::to_str)
                .ok_or_else(|| NotarizationError::failed("The application has no name."))?;
            write_archive_info(
                &archive,
                &ArchiveInfo {
                    name: submission.title.trim(),
                    application: application_name,
                    architectures: &["arm64", "x86_64"],
                    bundle_identifier: &submission.application_identifier,
                    version: &submission.short_version,
                    build_number: &submission.bundle_version,
                    team_id: &submission.team_id,
                },
            )?;

            emit_progress(Some(self.on_progress), "submitApplication", 0, 0);
            self.upload(&archive, folder, &submission.team_id)?;
            submission.submitted_at = now_ms();
            Ok(submission)
        }

        /// Has Xcode sign the archived game with the team's Developer ID,
        /// creating the certificate when needed, and send it to Apple.
        fn upload(
            &self,
            archive: &Path,
            folder: &Path,
            team_id: &str,
        ) -> Result<(), NotarizationError> {
            let text = |value: &str| plist::Value::String(value.to_string());
            let mut options = plist::Dictionary::new();
            options.insert("method".into(), text("developer-id"));
            options.insert("destination".into(), text("upload"));
            options.insert("signingStyle".into(), text("automatic"));
            options.insert("teamID".into(), text(team_id));
            let options_path = folder.join("export-options.plist");
            plist::Value::Dictionary(options)
                .to_file_xml(&options_path)
                .map_err(|error| {
                    NotarizationError::failed(format!(
                        "Failed to write the export options: {error}"
                    ))
                })?;
            let mut xcodebuild = self.xcode.command("xcodebuild");
            xcodebuild
                .arg("-exportArchive")
                .arg("-archivePath")
                .arg(archive)
                .arg("-exportPath")
                .arg(folder.join("upload"))
                .arg("-exportOptionsPlist")
                .arg(&options_path)
                .arg("-allowProvisioningUpdates");
            let output = run_tool(
                xcodebuild,
                "send the app to Apple",
                SUBMIT_TIMEOUT,
                self.cancel,
            )?;
            if output.status.success() {
                return Ok(());
            }
            let text = output_text(&output);
            Err(NotarizationError::new(
                classify_submit_failure(&text),
                xcodebuild_details(&text),
            ))
        }

        /// Waits until Apple approves the game, then saves it. The
        /// submission is kept until the game is saved or Apple rejects it.
        pub fn wait_and_save(
            &self,
            id: &str,
            output_path: &Path,
        ) -> Result<NotarizedExportResult, NotarizationError> {
            let missing = || {
                NotarizationError::new("submission-missing", "The submitted game was not found.")
            };
            let folder = submission_folder(self.storage, id).ok_or_else(missing)?;
            let submission = read_submission(&folder).ok_or_else(missing)?;
            let result = self.wait_for_approval(&folder).and_then(|exported| {
                let Some(exported) = exported else {
                    return Ok(None);
                };
                emit_progress(Some(self.on_progress), "verifyApplication", 0, 0);
                let application = find_application(exported.path())?;
                let verify = |path: &Path| (self.verify)(path, &submission);
                verify(&application)
                    .and_then(|()| {
                        archive_application(
                            &application,
                            output_path,
                            exported.path(),
                            &verify,
                            Some(self.on_progress),
                        )
                    })
                    .map_err(NotarizationError::failed)?;
                Ok(Some(()))
            });
            match result {
                Ok(Some(())) => {
                    remove_submission(&folder);
                    Ok(NotarizedExportResult::Completed {
                        output_path: output_path.to_path_buf(),
                    })
                }
                Ok(None) => Ok(NotarizedExportResult::Pending { id: id.to_string() }),
                Err(error) if error.code == "notarization-rejected" => {
                    remove_submission(&folder);
                    Err(error)
                }
                // The stop request also ends the last checks, which run Xcode.
                Err(_) if self.cancel.load(Ordering::SeqCst) => {
                    Ok(NotarizedExportResult::Pending { id: id.to_string() })
                }
                Err(mut error) => {
                    error.pending = true;
                    Err(error)
                }
            }
        }

        /// Returns the folder Xcode exported the approved application to, or
        /// nothing when asked to stop waiting.
        fn wait_for_approval(
            &self,
            folder: &Path,
        ) -> Result<Option<tempfile::TempDir>, NotarizationError> {
            emit_progress(Some(self.on_progress), "waitNotarization", 0, 0);
            let archive = folder.join(ARCHIVE_NAME);
            let mut failures = 0;
            loop {
                let exported =
                    tempfile::tempdir().map_err(io_error("create the export workspace"))?;
                let mut xcodebuild = self.xcode.command("xcodebuild");
                xcodebuild
                    .arg("-exportNotarizedApp")
                    .arg("-archivePath")
                    .arg(&archive)
                    .arg("-exportPath")
                    .arg(exported.path().join("export"));
                let output = match run_tool(
                    xcodebuild,
                    "get the notarized app from Apple",
                    STATUS_TIMEOUT,
                    self.cancel,
                ) {
                    Err(error) if error.code == "cancelled" => return Ok(None),
                    output => output?,
                };
                if output.status.success() {
                    return Ok(Some(exported));
                }
                let text = output_text(&output);
                match classify_status(&text) {
                    NotarizationStatus::Processing => failures = 0,
                    NotarizationStatus::Rejected => {
                        let details = xcodebuild_details(&text);
                        return Err(NotarizationError::new(
                            "notarization-rejected",
                            match read_issues(&archive) {
                                Some(issues) => format!("{issues}\n\n{details}"),
                                None => details,
                            },
                        ));
                    }
                    NotarizationStatus::NotSignedIn => {
                        return Err(NotarizationError::new(
                            "team-not-signed-in",
                            xcodebuild_details(&text),
                        ));
                    }
                    NotarizationStatus::Unknown => {
                        failures += 1;
                        if failures >= MAX_STATUS_FAILURES {
                            return Err(NotarizationError::new(
                                "status-unavailable",
                                xcodebuild_details(&text),
                            ));
                        }
                    }
                }
                if !self.sleep() {
                    return Ok(None);
                }
            }
        }

        /// Waits before the next status check. Returns whether to go on.
        fn sleep(&self) -> bool {
            let started = Instant::now();
            while started.elapsed() < self.status_interval {
                if self.cancel.load(Ordering::SeqCst) {
                    return false;
                }
                std::thread::sleep(CANCEL_INTERVAL.min(self.status_interval));
            }
            !self.cancel.load(Ordering::SeqCst)
        }
    }

    fn find_application(exported: &Path) -> Result<PathBuf, NotarizationError> {
        fs::read_dir(exported.join("export"))
            .map_err(io_error("read the notarized app"))?
            .filter_map(Result::ok)
            .map(|entry| entry.path())
            .find(|path| path.extension() == Some(OsStr::new("app")))
            .ok_or_else(|| NotarizationError::failed("Xcode did not export the notarized app."))
    }

    /// Xcode saves Apple's log in the archive, which is removed when Apple
    /// rejects the game, so the problems are read from it first.
    fn read_issues(folder: &Path) -> Option<String> {
        for entry in fs::read_dir(folder).ok()?.filter_map(Result::ok) {
            let path = entry.path();
            let issues = if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                read_issues(&path)
            } else if entry.file_name() == "notarization-log.json" {
                notarization_issues(&fs::read(&path).ok()?)
            } else {
                None
            };
            if issues.is_some() {
                return issues;
            }
        }
        None
    }

    /// Checks that the application is the creator's game, signed by their
    /// team's Developer ID with the hardened runtime, and has Apple's ticket.
    fn verify_notarized(
        xcode: &Xcode,
        application: &Path,
        submission: &Submission,
        cancel: &AtomicBool,
    ) -> Result<(), String> {
        verify_bundle(application, &metadata(submission))?;
        for architecture in ["arm64", "x86_64"] {
            let output = run_tool_output(
                "/usr/bin/codesign",
                [
                    OsString::from("-dvvv"),
                    OsString::from("--arch"),
                    OsString::from(architecture),
                    application.as_os_str().to_os_string(),
                ],
                "inspect the notarized app's signature",
            )?;
            check_signature_details(&output_text(&output), &submission.team_id)
                .map_err(|problem| format!("{problem} ({architecture})"))?;
        }
        let mut stapler = xcode.xcrun();
        stapler.args(["stapler", "validate"]).arg(application);
        run(
            stapler,
            "check Apple's ticket on the app",
            VALIDATE_TIMEOUT,
            cancel,
        )
        .map(|_| ())
        .map_err(|error| error.message)
    }

    /// Reads `codesign -dvvv` output.
    pub(super) fn check_signature_details(details: &str, team_id: &str) -> Result<(), String> {
        let mut lines = details.lines().map(str::trim);
        if !lines
            .clone()
            .any(|line| line.starts_with("Authority=Developer ID Application:"))
        {
            return Err("The app is not signed with a Developer ID.".to_string());
        }
        if !lines
            .clone()
            .any(|line| line.strip_prefix("TeamIdentifier=") == Some(team_id))
        {
            return Err("The app is not signed by the chosen team.".to_string());
        }
        let hardened = lines.any(|line| {
            line.starts_with("CodeDirectory ")
                && line
                    .split_once("flags=")
                    .and_then(|(_, flags)| flags.split_once('('))
                    .and_then(|(_, names)| names.split_once(')'))
                    .is_some_and(|(names, _)| names.split(',').any(|name| name == "runtime"))
        });
        if !hardened {
            return Err("The app does not use the hardened runtime.".to_string());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn submission(version_id: &str, submitted_at: u64) -> Submission {
        Submission {
            project_id: "project-1".into(),
            version_id: version_id.into(),
            title: "Project One".into(),
            short_version: "1.2.3".into(),
            bundle_version: "7".into(),
            application_identifier: "com.example.project-one".into(),
            team_id: "ABCDE12345".into(),
            submitted_at,
        }
    }

    fn save(storage: &Path, id: &str, submission: &Submission) -> PathBuf {
        let folder = storage.join(id);
        std::fs::create_dir_all(folder.join(ARCHIVE_NAME)).unwrap();
        write_submission(&folder, submission).unwrap();
        folder
    }

    #[test]
    fn classifies_the_status() {
        let cases = [
            (
                "error: Archive \"Game.xcarchive\" is processing and not ready for distribution.\n** EXPORT FAILED **",
                NotarizationStatus::Processing,
            ),
            ("error: Notarization Failed", NotarizationStatus::Rejected),
            (
                "error: No account with username \"a\" for team \"ABCDE12345\".",
                NotarizationStatus::NotSignedIn,
            ),
            // A failed check says nothing about the game.
            (
                "error: Failed to check status of notarization submission.",
                NotarizationStatus::Unknown,
            ),
            (
                "Status check of notarization submission \"1\" failed with an unknown error.",
                NotarizationStatus::Unknown,
            ),
        ];
        for (output, status) in cases {
            assert_eq!(classify_status(output), status, "{output}");
        }
    }

    #[test]
    fn classifies_submit_failures() {
        let cases = [
            (
                "error: exportArchive No Account for Team \"ABCDE12345\".",
                "team-not-signed-in",
            ),
            ("error: exportArchive No Accounts", "team-not-signed-in"),
            (
                "error: exportArchive Cloud signing permission error",
                "team-cannot-notarize",
            ),
            (
                "error: exportArchive No signing certificate \"Developer ID Application\" found",
                "team-cannot-notarize",
            ),
            ("PLA Update available", "agreement-required"),
            ("error: exportArchive Something else", "submit-failed"),
        ];
        for (output, code) in cases {
            assert_eq!(classify_submit_failure(output), code, "{output}");
        }
    }

    #[test]
    fn reads_the_issues_in_the_log() {
        let log = br#"{ "status": "Invalid", "issues": [
            { "severity": "error", "path": "Game.zip/Game.app", "message": "The signature is invalid." },
            { "severity": "error", "path": null, "message": "Another problem." }
        ] }"#;
        assert_eq!(
            notarization_issues(log).unwrap(),
            "Game.zip/Game.app: The signature is invalid.\nAnother problem."
        );
        assert_eq!(notarization_issues(br#"{ "issues": null }"#), None);
        assert_eq!(notarization_issues(b"not json"), None);
    }

    #[test]
    fn accepts_only_its_own_ids() {
        let storage = Path::new("/storage");
        assert_eq!(
            submission_folder(storage, "1700000000000-42"),
            Some(PathBuf::from("/storage/1700000000000-42"))
        );
        for id in ["", "..", "../other", "/etc", "1/2", "a"] {
            assert_eq!(submission_folder(storage, id), None, "{id}");
        }
    }

    #[test]
    fn lists_submissions_newest_first() {
        let storage = tempfile::tempdir().unwrap();
        save(storage.path(), "1-1", &submission("old", 1));
        save(storage.path(), "2-1", &submission("new", 2));
        // Still uploading, unreadable, or without its archive.
        std::fs::create_dir_all(storage.path().join("3-1").join(ARCHIVE_NAME)).unwrap();
        let unreadable = save(storage.path(), "4-1", &submission("unreadable", 4));
        std::fs::write(unreadable.join(SUBMISSION_FILE), "{").unwrap();
        let incomplete = save(storage.path(), "5-1", &submission("incomplete", 5));
        std::fs::remove_dir_all(incomplete.join(ARCHIVE_NAME)).unwrap();

        let versions: Vec<_> = list_submissions(storage.path())
            .into_iter()
            .map(|pending| (pending.id, pending.submission.version_id))
            .collect();
        assert_eq!(
            versions,
            [
                ("2-1".to_string(), "new".to_string()),
                ("1-1".to_string(), "old".to_string())
            ]
        );
        assert!(list_submissions(&storage.path().join("missing")).is_empty());
    }

    #[test]
    fn cleans_up_expired_folders_only() {
        let storage = tempfile::tempdir().unwrap();
        let now = 100 * DAY_MS;
        let expired = save(storage.path(), "1-1", &submission("a", now - 31 * DAY_MS));
        let waiting = save(storage.path(), "2-1", &submission("b", now - 29 * DAY_MS));
        let abandoned = storage.path().join(format!("{}-1", now - 2 * DAY_MS));
        let uploading = storage.path().join(format!("{}-1", now - 60_000));
        let unrelated = storage.path().join("notes");
        for folder in [&abandoned, &uploading, &unrelated] {
            std::fs::create_dir_all(folder).unwrap();
        }

        clean_up(storage.path(), now);
        assert!(!expired.exists());
        assert!(!abandoned.exists());
        assert!(waiting.exists());
        assert!(uploading.exists());
        assert!(unrelated.exists());
    }

    #[test]
    fn estimates_the_space_an_export_needs() {
        const MB: u64 = 1024 * 1024;
        let margin = space::SPACE_MARGIN_BYTES;
        let [storage, temp, output] = ["/storage", "/temp", "/output"].map(Path::new);
        let need = |path, bytes| SpaceNeed { path, bytes };
        assert_eq!(
            space_needs(storage, temp, output, |_, _| false, 1000 * MB, MB),
            vec![
                need(storage, 2008 * MB + margin),
                need(temp, 2004 * MB + margin),
                need(output, 1001 * MB + margin),
            ]
        );
        assert_eq!(
            space_needs(storage, temp, output, |_, _| true, 1000 * MB, MB),
            vec![need(storage, 5013 * MB + margin)]
        );
    }

    #[cfg(target_os = "macos")]
    mod export {
        use std::os::unix::fs::PermissionsExt;
        use std::sync::Mutex;
        use std::time::Duration;

        use super::*;
        use crate::xcode::Xcode;

        const PROCESSING: &str = "error: Archive \"Game.xcarchive\" is processing and not ready for distribution.\n** EXPORT FAILED **";
        const UNREACHABLE: &str = "error: Failed to check status of notarization submission.";

        /// Stands in for xcodebuild. It logs its arguments, fails a command
        /// for each file queued for it (`submit-1`, `status-1`, ...), printing
        /// the file, and otherwise succeeds. An approved game is the archived
        /// one.
        const FAKE_XCODEBUILD: &str = r#"#!/bin/sh
cd "$DEVELOPER_DIR" || exit 1
echo "$1" >> calls
case "$1" in
  -exportArchive) step=submit; cp "$7" options.plist ;;
  -exportNotarizedApp) step=status ;;
  *) exit 64 ;;
esac
number=$(grep -c -e "^$1\$" calls)
if [ -f "$step-$number" ]; then
  /bin/cat "$step-$number" >&2
  exit 65
fi
if [ "$step" = status ]; then
  /bin/mkdir -p "$5" && /bin/cp -R "$3/Products/Applications/" "$5"
fi
"#;

        struct Fixture {
            folder: tempfile::TempDir,
            xcode: Xcode,
            cancel: AtomicBool,
            phases: Mutex<Vec<String>>,
            /// Set to stop waiting when the game reaches this phase.
            cancel_at: Option<&'static str>,
        }

        impl Fixture {
            fn new() -> Self {
                let folder = tempfile::tempdir().unwrap();
                let developer_dir = folder.path().join("Developer");
                let tool = developer_dir.join("usr/bin/xcodebuild");
                std::fs::create_dir_all(tool.parent().unwrap()).unwrap();
                std::fs::write(&tool, FAKE_XCODEBUILD).unwrap();
                std::fs::set_permissions(&tool, std::fs::Permissions::from_mode(0o755)).unwrap();
                Self {
                    xcode: Xcode { developer_dir },
                    folder,
                    cancel: AtomicBool::new(false),
                    phases: Mutex::new(Vec::new()),
                    cancel_at: None,
                }
            }

            fn storage(&self) -> PathBuf {
                self.folder.path().join("storage")
            }

            fn output(&self) -> PathBuf {
                self.folder.path().join("exports/Project One.app.zip")
            }

            fn fail(&self, step: &str, number: u32, message: &str) {
                let path = self.xcode.developer_dir.join(format!("{step}-{number}"));
                std::fs::write(path, message).unwrap();
            }

            fn calls(&self) -> Vec<String> {
                std::fs::read_to_string(self.xcode.developer_dir.join("calls"))
                    .unwrap_or_default()
                    .lines()
                    .map(str::to_string)
                    .collect()
            }

            fn pending(&self) -> Vec<PendingNotarization> {
                list_submissions(&self.storage())
            }

            fn request(&self) -> NotarizedExportRequest {
                NotarizedExportRequest {
                    template_path: Path::new(env!("CARGO_MANIFEST_DIR"))
                        .join("assets/player-templates/macos/RouteVNPlayerTemplate.app.zip"),
                    output_path: self.output(),
                    assets: Vec::new(),
                    instructions_json: "{}".into(),
                    icon_png: include_bytes!("../icons/128x128.png").to_vec(),
                    project_id: "project-1".into(),
                    version_id: "version-1".into(),
                    title: "Project One".into(),
                    short_version: "1.2.3".into(),
                    bundle_version: "7".into(),
                    application_identifier: "com.example.project-one".into(),
                    team_id: "ABCDE12345".into(),
                }
            }

            fn run<T>(&self, task: impl FnOnce(&imp::Notarizer<'_>) -> T) -> T {
                let storage = self.storage();
                let on_progress = |progress: routevn_exporter::ZipExportProgress| {
                    if self.cancel_at == Some(progress.phase.as_str()) {
                        self.cancel.store(true, Ordering::SeqCst);
                    }
                    let mut phases = self.phases.lock().unwrap();
                    if phases.last() != Some(&progress.phase) {
                        phases.push(progress.phase);
                    }
                };
                task(&imp::Notarizer {
                    xcode: &self.xcode,
                    storage: &storage,
                    status_interval: Duration::from_millis(5),
                    // The fake cannot sign with a Developer ID, so this
                    // checks the rest, the hardened runtime included.
                    verify: &|application, submission| {
                        assert_eq!(submission.team_id, "ABCDE12345");
                        let output = std::process::Command::new("/usr/bin/codesign")
                            .args(["-dvvv"])
                            .arg(application)
                            .output()
                            .unwrap();
                        let details = String::from_utf8_lossy(&output.stderr).into_owned();
                        if details.contains("(adhoc,runtime)") {
                            Ok(())
                        } else {
                            Err(details)
                        }
                    },
                    on_progress: &on_progress,
                    cancel: &self.cancel,
                })
            }

            fn submit(&self) -> Result<String, NotarizationError> {
                self.run(|notarizer| notarizer.submit(&self.request()))
            }

            fn wait(&self, id: &str) -> Result<NotarizedExportResult, NotarizationError> {
                self.run(|notarizer| notarizer.wait_and_save(id, &self.output()))
            }
        }

        #[test]
        fn saves_the_game_once_apple_approves_it() {
            let fixture = Fixture::new();
            fixture.fail("status", 1, PROCESSING);
            fixture.fail("status", 2, PROCESSING);

            let id = fixture.submit().unwrap();
            let options =
                plist::Value::from_file(fixture.xcode.developer_dir.join("options.plist")).unwrap();
            let options = options.as_dictionary().unwrap();
            for (key, value) in [
                ("method", "developer-id"),
                ("destination", "upload"),
                ("signingStyle", "automatic"),
                ("teamID", "ABCDE12345"),
            ] {
                assert_eq!(options.get(key).unwrap().as_string(), Some(value), "{key}");
            }
            let pending = fixture.pending();
            assert_eq!(pending.len(), 1);
            assert_eq!(pending[0].id, id);
            assert_eq!(pending[0].submission.version_id, "version-1");
            assert!(!fixture.output().exists());

            assert_eq!(
                fixture.wait(&id).unwrap(),
                NotarizedExportResult::Completed {
                    output_path: fixture.output()
                }
            );
            assert_eq!(
                fixture.calls(),
                [
                    "-exportArchive",
                    "-exportNotarizedApp",
                    "-exportNotarizedApp",
                    "-exportNotarizedApp"
                ]
            );
            assert!(fixture.output().is_file());
            assert!(fixture.pending().is_empty());
            assert_eq!(
                std::fs::read_dir(fixture.storage()).unwrap().count(),
                0,
                "the archive is removed"
            );
            let phases = fixture.phases.lock().unwrap();
            let expected = [
                "prepareApplication",
                "encryptPayload",
                "signApplication",
                "submitApplication",
                "waitNotarization",
                "archiveApplication",
                "finalizeApplication",
            ];
            let found: Vec<_> = phases
                .iter()
                .filter(|phase| expected.contains(&phase.as_str()))
                .collect();
            assert_eq!(found, expected.iter().collect::<Vec<_>>());
        }

        #[test]
        fn a_failed_submission_leaves_nothing_behind() {
            let fixture = Fixture::new();
            fixture.fail("submit", 1, "error: exportArchive No Accounts");
            let error = fixture.submit().unwrap_err();
            assert_eq!(error.code, "team-not-signed-in");
            assert!(!error.pending);
            assert_eq!(std::fs::read_dir(fixture.storage()).unwrap().count(), 0);
        }

        #[test]
        fn cancelling_before_the_upload_leaves_nothing_behind() {
            let mut fixture = Fixture::new();
            fixture.cancel_at = Some("encryptPayload");
            let error = fixture.submit().unwrap_err();
            assert_eq!(error.code, "cancelled");
            assert!(!error.pending);
            assert!(fixture.calls().is_empty());
            assert_eq!(std::fs::read_dir(fixture.storage()).unwrap().count(), 0);
        }

        #[test]
        fn a_game_can_be_finished_later() {
            let mut fixture = Fixture::new();
            let id = fixture.submit().unwrap();
            fixture.cancel_at = Some("waitNotarization");
            assert_eq!(
                fixture.wait(&id).unwrap(),
                NotarizedExportResult::Pending { id: id.clone() }
            );
            assert_eq!(fixture.pending().len(), 1);

            fixture.cancel_at = None;
            fixture.cancel.store(false, Ordering::SeqCst);
            assert!(matches!(
                fixture.wait(&id).unwrap(),
                NotarizedExportResult::Completed { .. }
            ));
            assert!(fixture.output().is_file());
        }

        #[test]
        fn a_rejected_game_is_removed_with_its_issues_reported() {
            let fixture = Fixture::new();
            fixture.fail("status", 1, "error: Notarization Failed");
            let id = fixture.submit().unwrap();
            let logs = fixture
                .storage()
                .join(&id)
                .join(ARCHIVE_NAME)
                .join("Submissions/1");
            std::fs::create_dir_all(&logs).unwrap();
            std::fs::write(
                logs.join("notarization-log.json"),
                r#"{ "issues": [{ "message": "The signature is invalid." }] }"#,
            )
            .unwrap();

            let error = fixture.wait(&id).unwrap_err();
            assert_eq!(error.code, "notarization-rejected");
            assert!(!error.pending);
            assert!(error.message.starts_with("The signature is invalid."));
            assert!(fixture.pending().is_empty());
            assert!(!fixture.output().exists());
        }

        #[test]
        fn a_lost_connection_keeps_the_game() {
            let fixture = Fixture::new();
            // Failures only count in a row.
            for (number, message) in [
                (1, UNREACHABLE),
                (2, UNREACHABLE),
                (3, PROCESSING),
                (4, UNREACHABLE),
                (5, UNREACHABLE),
                (6, UNREACHABLE),
            ] {
                fixture.fail("status", number, message);
            }
            let id = fixture.submit().unwrap();
            let error = fixture.wait(&id).unwrap_err();
            assert_eq!(error.code, "status-unavailable");
            assert!(error.pending);
            let checks = fixture
                .calls()
                .into_iter()
                .filter(|call| call == "-exportNotarizedApp");
            assert_eq!(checks.count(), 6);
            assert_eq!(fixture.pending().len(), 1);

            // The connection is back.
            assert!(matches!(
                fixture.wait(&id).unwrap(),
                NotarizedExportResult::Completed { .. }
            ));
        }

        #[test]
        fn a_game_that_fails_its_final_check_is_not_saved() {
            let fixture = Fixture::new();
            let id = fixture.submit().unwrap();
            let error = fixture.run(|notarizer| {
                imp::Notarizer {
                    verify: &|_, _| Err("The app has no ticket.".to_string()),
                    ..*notarizer
                }
                .wait_and_save(&id, &fixture.output())
                .unwrap_err()
            });
            assert_eq!(error.code, "export-failed");
            assert_eq!(error.message, "The app has no ticket.");
            assert!(error.pending);
            // A large game is not archived first.
            let phases = fixture.phases.lock().unwrap();
            assert!(!phases.contains(&"archiveApplication".to_string()));
            assert!(!fixture.output().exists());
            assert_eq!(fixture.pending().len(), 1);
        }

        #[test]
        fn a_new_submission_replaces_the_version_s_older_one() {
            let fixture = Fixture::new();
            save(
                &fixture.storage(),
                "1-1",
                &submission("version-1", now_ms()),
            );
            save(
                &fixture.storage(),
                "2-1",
                &submission("version-2", now_ms()),
            );
            let id = fixture.submit().unwrap();
            let mut ids: Vec<_> = fixture.pending().into_iter().map(|p| p.id).collect();
            ids.sort();
            let mut expected = vec!["2-1".to_string(), id];
            expected.sort();
            assert_eq!(ids, expected);
        }

        #[test]
        fn reports_a_missing_submission() {
            let fixture = Fixture::new();
            for id in ["1-1", "../storage"] {
                let error = fixture.wait(id).unwrap_err();
                assert_eq!(error.code, "submission-missing");
                assert!(!error.pending);
            }
            assert!(fixture.calls().is_empty());
        }

        /// Sends a real game to Apple when ROUTEVN_NOTARIZATION_TEST names a
        /// folder with `instructions.json` and `assets.json`, or finishes the
        /// submission in ROUTEVN_NOTARIZATION_ID (see the macOS export doc).
        #[test]
        #[ignore]
        fn notarizes_a_game() {
            let env = |name: &str| std::env::var(name).unwrap();
            let input = PathBuf::from(env("ROUTEVN_NOTARIZATION_TEST"));
            let storage = PathBuf::from(env("ROUTEVN_NOTARIZATION_STORAGE"));
            let output_path = PathBuf::from(env("ROUTEVN_NOTARIZATION_OUTPUT"));
            let finish_later = std::env::var("ROUTEVN_NOTARIZATION_FINISH_LATER").is_ok();
            let cancel = AtomicBool::new(false);
            let started = std::time::Instant::now();
            let last_phase = Mutex::new(String::new());
            let on_progress = |progress: routevn_exporter::ZipExportProgress| {
                if finish_later && progress.phase == "waitNotarization" {
                    cancel.store(true, Ordering::SeqCst);
                }
                let mut last_phase = last_phase.lock().unwrap();
                if *last_phase != progress.phase {
                    println!(
                        "{:>6.1}s {}",
                        started.elapsed().as_secs_f32(),
                        progress.phase
                    );
                    *last_phase = progress.phase;
                }
            };
            let result = if let Ok(id) = std::env::var("ROUTEVN_NOTARIZATION_ID") {
                imp::finish(&id, &output_path, &storage, &on_progress, &cancel)
            } else {
                let request = NotarizedExportRequest {
                    output_path,
                    assets: serde_json::from_slice(
                        &std::fs::read(input.join("assets.json")).unwrap(),
                    )
                    .unwrap(),
                    instructions_json: std::fs::read_to_string(input.join("instructions.json"))
                        .unwrap(),
                    title: env("ROUTEVN_NOTARIZATION_NAME"),
                    application_identifier: env("ROUTEVN_NOTARIZATION_BUNDLE_ID"),
                    team_id: env("ROUTEVN_NOTARIZATION_TEAM"),
                    ..Fixture::new().request()
                };
                imp::export(request, &storage, &on_progress, &cancel)
            };
            println!("{:>6.1}s {result:?}", started.elapsed().as_secs_f32());
            result.unwrap();
        }

        #[test]
        fn checks_who_signed_the_game() {
            let details = |authority: &str, team: &str, flags: &str| {
                format!(
                    "Identifier=com.example.game\nCodeDirectory v=20500 size=1 flags={flags} hashes=1+3 location=embedded\nAuthority={authority}\nAuthority=Apple Root CA\nTeamIdentifier={team}\n"
                )
            };
            let developer_id = "Developer ID Application: Studio One (ABCDE12345)";
            let check = |details: String| imp::check_signature_details(&details, "ABCDE12345");
            let hardened = "0x10000(runtime)";
            assert_eq!(check(details(developer_id, "ABCDE12345", hardened)), Ok(()));
            assert!(
                check(details(developer_id, "OTHER12345", hardened))
                    .unwrap_err()
                    .contains("team")
            );
            assert!(
                check(details("Apple Development: A", "ABCDE12345", hardened))
                    .unwrap_err()
                    .contains("Developer ID")
            );
            assert!(
                check(details(developer_id, "ABCDE12345", "0x0(none)"))
                    .unwrap_err()
                    .contains("hardened")
            );
        }
    }
}
