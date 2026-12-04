//! Builds a portable Windows executable for a RouteVN game from the prebuilt
//! player template. The exporter stamps the game's name, version and icon
//! into the template's resources and appends the game package, encrypted in
//! segments.
//!
//! The package is written to disk and encrypted while it is appended, so
//! memory use stays bounded by the largest single asset, one segment and the
//! icon, and the same code runs in the desktop, Android and iOS Creator apps.
//! Errors and the free-space check are the Android exporter's, so the hosts
//! report every export the same way.

pub mod host;

use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use image::imageops::{self, FilterType};
pub use routevn_android_export::{ErrorCode, ExportError, HostCapabilities, Result};
use routevn_android_export::{icons, space};
use routevn_exporter::{
    PackageBinExportStats, ZipAssetInput, ZipExportProgress, ZipExportProgressCallback,
};
use routevn_packager::payload::{
    AppendChunkedPayloadFromFileRequest, DEFAULT_PAYLOAD_CHUNK_SIZE,
    append_chunked_encrypted_payload_from_file, generate_payload_key_material,
    read_self_contained_embedded_payload_metadata,
};
use routevn_packager::windows_resources::{
    WindowsResourceMetadata, WindowsResourceStampRequest, parse_windows_version_parts,
    stamp_windows_resources,
};
use serde::{Deserialize, Serialize};

/// The size of the icon stamped into the executable, the largest Windows
/// shows.
pub const ICON_SIZE: u32 = 256;

/// The identifier of the player template itself, which an export must not
/// keep.
const TEMPLATE_APPLICATION_IDENTIFIER: &str = "vn.routevn.shell";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowsExportRequest {
    pub template_path: PathBuf,
    pub output_path: PathBuf,
    /// The name the executable is saved as, which its version information
    /// records. Defaults to the name of `output_path`; hosts that copy the
    /// export to the creator's chosen location pass that location's name.
    #[serde(default)]
    pub original_filename: Option<String>,
    pub assets: Vec<ZipAssetInput>,
    pub instructions_json: String,
    pub title: String,
    /// The file version, such as `1.0.0.12`.
    pub version: String,
    pub application_identifier: String,
    #[serde(default)]
    pub publisher: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub copyright: Option<String>,
    /// A PNG, JPEG or WebP image. A non-square icon is cropped to its
    /// centre.
    pub icon_path: PathBuf,
    /// Directory for intermediate files. Mobile hosts pass their cache
    /// directory. Without one, the export uses the system temp directory, or
    /// the output folder when the temp directory's volume is too full and the
    /// output folder's has room.
    #[serde(default)]
    pub work_dir: Option<PathBuf>,
    /// Set by hosts that copy the finished executable to the creator's chosen
    /// location after the export, as the Android and iOS Creator do, so the
    /// free-space check also leaves room for that copy.
    #[serde(default)]
    pub copy_after_export: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowsExportResult {
    pub output_path: PathBuf,
    pub executable_bytes: u64,
    pub package_bin_bytes: u64,
    pub encrypted_payload_bytes: u64,
    pub stats: PackageBinExportStats,
}

/// Reports whether `template_path` holds a Windows executable to export
/// from, without reading the whole file.
pub fn host_capabilities(template_path: &Path) -> HostCapabilities {
    match check_template(template_path) {
        Ok(()) => HostCapabilities {
            available: true,
            reason: None,
        },
        Err(error) => HostCapabilities {
            available: false,
            reason: Some(error.message),
        },
    }
}

fn check_template(template_path: &Path) -> Result<()> {
    let mut header = [0u8; 0x40];
    open_template(template_path)?
        .read_exact(&mut header)
        .map_err(|_| ExportError::template("The Windows player template is too short."))?;
    if &header[..2] != b"MZ" {
        return Err(ExportError::template(
            "The Windows player template is not a Windows executable.",
        ));
    }
    Ok(())
}

fn open_template(path: &Path) -> Result<File> {
    File::open(path).map_err(|error| {
        ExportError::new(
            ErrorCode::TemplateMissing,
            format!("Failed to open the Windows player template: {error}"),
        )
    })
}

const PROGRESS_INTERVAL: Duration = Duration::from_millis(100);

/// Forwards progress with `elapsed_ms` set, at most every 100 ms except for
/// phase changes and completed phases. Hosts forward each event across a
/// native boundary, so the throttle keeps that traffic small.
struct Progress<'a> {
    callback: Option<&'a ZipExportProgressCallback<'a>>,
    started: Instant,
    last: Mutex<(String, Option<Instant>)>,
}

impl<'a> Progress<'a> {
    fn new(callback: Option<&'a ZipExportProgressCallback<'a>>) -> Self {
        Self {
            callback,
            started: Instant::now(),
            last: Mutex::new((String::new(), None)),
        }
    }

    fn forward(&self, mut progress: ZipExportProgress) {
        let Some(callback) = self.callback else {
            return;
        };
        let now = Instant::now();
        {
            let Ok(mut last) = self.last.lock() else {
                return;
            };
            let phase_changed = last.0 != progress.phase;
            let complete = progress.total > 0 && progress.current == progress.total;
            let interval_elapsed = last
                .1
                .is_none_or(|at| now.duration_since(at) >= PROGRESS_INTERVAL);
            if !phase_changed && !complete && !interval_elapsed {
                return;
            }
            last.0.clone_from(&progress.phase);
            last.1 = Some(now);
        }
        progress.elapsed_ms = u64::try_from(self.started.elapsed().as_millis()).unwrap_or(u64::MAX);
        callback(progress);
    }

    fn emit(&self, phase: &str, current: u64, total: u64) {
        self.forward(ZipExportProgress {
            phase: phase.to_string(),
            current,
            total,
            elapsed_ms: 0,
        });
    }
}

/// Exports the portable executable to `output_path`. It is written to a
/// hidden file next to it and renamed into place once its payload reads
/// back.
///
/// Progress phases: `prepareExecutable`, then the package phases of
/// `routevn_exporter`, then `encryptPayload` and `finalizeExecutable`.
pub fn export_portable_executable(
    request: &WindowsExportRequest,
    on_progress: Option<&ZipExportProgressCallback<'_>>,
) -> Result<WindowsExportResult> {
    let progress = Progress::new(on_progress);
    let original_filename = validate_request(request)?;

    progress.emit("prepareExecutable", 0, 0);
    check_template(&request.template_path)?;
    let work_root = choose_work_root(request)?;
    let icon_png = render_icon(&request.icon_path)?;
    let work = create_work_dir(&work_root)?;
    let branded_template = work.path().join("branded-template.exe");
    stamp_windows_resources(WindowsResourceStampRequest {
        template_path: &request.template_path,
        output_path: &branded_template,
        metadata: WindowsResourceMetadata {
            title: request.title.trim(),
            version: request.version.trim(),
            application_identifier: Some(request.application_identifier.trim()),
            publisher: request.publisher.as_deref(),
            description: request.description.as_deref(),
            copyright: request.copyright.as_deref(),
            original_filename: &original_filename,
        },
        icon_png: &icon_png,
    })
    .map_err(|error| {
        ExportError::template(format!(
            "Failed to stamp the Windows player template: {error}"
        ))
    })?;

    let forward_package_progress = |event: ZipExportProgress| progress.forward(event);
    let package_path = work.path().join("package.bin");
    let stats = routevn_exporter::create_package_bin_file_with_progress(
        &package_path,
        &request.assets,
        &request.instructions_json,
        Some(&forward_package_progress),
    )
    .map_err(|message| ExportError::new(ErrorCode::PackageFailed, message))?;

    progress.emit("encryptPayload", 0, stats.package_bin_bytes);
    let partial = create_partial_output(&request.output_path)?;
    let (key, nonce) = generate_payload_key_material();
    let outcome = append_chunked_encrypted_payload_from_file(
        AppendChunkedPayloadFromFileRequest {
            template_path: &branded_template,
            input_path: &package_path,
            output_path: partial.path(),
            key,
            nonce,
            chunk_size: DEFAULT_PAYLOAD_CHUNK_SIZE,
        },
        |current, total| progress.emit("encryptPayload", current, total),
    )
    .map_err(|error| ExportError::write(format!("Failed to write the executable: {error}")))?;

    progress.emit("finalizeExecutable", 0, 0);
    let metadata =
        read_self_contained_embedded_payload_metadata(partial.path()).map_err(|error| {
            ExportError::validation(format!(
                "The exported executable could not be read: {error}"
            ))
        })?;
    if metadata.plaintext_len != stats.package_bin_bytes {
        return Err(ExportError::validation(
            "The exported executable does not hold the whole game package.",
        ));
    }
    let executable_bytes = persist_output(partial, &request.output_path)?;

    Ok(WindowsExportResult {
        output_path: request.output_path.clone(),
        executable_bytes,
        package_bin_bytes: stats.package_bin_bytes,
        encrypted_payload_bytes: outcome.footer.encrypted_len,
        stats,
    })
}

/// Checks the request and returns the file name to record.
fn validate_request(request: &WindowsExportRequest) -> Result<String> {
    if request.title.trim().is_empty() {
        return Err(ExportError::invalid_request(
            "Windows executable title is required.",
        ));
    }
    if request.version.trim().is_empty() {
        return Err(ExportError::invalid_request(
            "Windows executable version is required.",
        ));
    }
    parse_windows_version_parts(&request.output_path, &request.version)
        .map_err(|error| ExportError::invalid_request(error.to_string()))?;
    if !is_valid_application_identifier(&request.application_identifier) {
        return Err(ExportError::invalid_request(
            "Windows executable application identifier must be a unique reverse-domain identifier.",
        ));
    }

    let original_filename = match &request.original_filename {
        Some(name) => name.trim().to_string(),
        None => request
            .output_path
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or_default()
            .to_string(),
    };
    if original_filename.is_empty() {
        return Err(ExportError::invalid_request(
            "Windows executable output file name is required.",
        ));
    }
    Ok(original_filename)
}

/// A reverse-domain identifier of at least two segments of letters, digits
/// and hyphens, other than the player template's own.
pub fn is_valid_application_identifier(value: &str) -> bool {
    let identifier = value.trim();
    !identifier.eq_ignore_ascii_case(TEMPLATE_APPLICATION_IDENTIFIER)
        && identifier.split('.').count() >= 2
        && identifier.split('.').all(|segment| {
            !segment.is_empty()
                && segment
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        })
}

/// The icon as a square `ICON_SIZE` PNG: the centre of a non-square image,
/// scaled to fit.
pub fn render_icon(path: &Path) -> Result<Vec<u8>> {
    let image = icons::load_icon(path, "Windows icon")?;
    let side = image.width().min(image.height());
    let square = imageops::crop_imm(
        &image,
        (image.width() - side) / 2,
        (image.height() - side) / 2,
        side,
        side,
    )
    .to_image();
    if side == ICON_SIZE {
        return icons::encode_png(&square);
    }
    icons::encode_png(&imageops::resize(
        &square,
        ICON_SIZE,
        ICON_SIZE,
        FilterType::Lanczos3,
    ))
}

/// The folder to build the package and the stamped template in, once every
/// volume the export writes to is known to have room. Stops the export before
/// it writes anything otherwise.
fn choose_work_root(request: &WindowsExportRequest) -> Result<PathBuf> {
    let check = |work_root: &Path| check_free_space(request, work_root);
    match &request.work_dir {
        Some(work_dir) => {
            check(work_dir)?;
            Ok(work_dir.clone())
        }
        None => default_work_root(
            std::env::temp_dir(),
            output_dir_of(&request.output_path),
            check,
        ),
    }
}

/// The system temp folder when the export fits with it, else the output
/// folder, so a nearly full system drive does not stop an export to a roomier
/// one. When neither fits, the output folder's shortfall is reported.
fn default_work_root(
    temp_dir: PathBuf,
    output_dir: &Path,
    check: impl Fn(&Path) -> Result<()>,
) -> Result<PathBuf> {
    if check(&temp_dir).is_ok() {
        return Ok(temp_dir);
    }
    check(output_dir)?;
    Ok(output_dir.to_path_buf())
}

/// Fails when a volume the export writes to is too full, building in
/// `work_root`. The game package holds the assets uncompressed with the
/// instructions, and the executable holds the template and the encrypted
/// package.
fn check_free_space(request: &WindowsExportRequest, work_root: &Path) -> Result<()> {
    let output_dir = output_dir_of(&request.output_path);
    // An asset that cannot be read is reported by packaging with its own
    // message, so it only drops out of the estimate here.
    let asset_bytes: u64 = request
        .assets
        .iter()
        .filter_map(|asset| std::fs::metadata(&asset.path).ok())
        .map(|metadata| metadata.len())
        .sum();
    let package_bytes = asset_bytes.saturating_add(request.instructions_json.len() as u64);
    let template_bytes = std::fs::metadata(&request.template_path)
        .map(|metadata| metadata.len())
        .unwrap_or(0);
    let executable_bytes = package_bytes.saturating_add(template_bytes);
    let needs = space::space_needs(
        work_root,
        output_dir,
        space::same_volume(work_root, output_dir),
        package_bytes,
        executable_bytes,
        request.copy_after_export,
    );
    space::check_space(&needs, space::available_space)
}

/// A hidden folder in `work_root`, which may be the creator's output folder,
/// removed when the export ends.
fn create_work_dir(work_root: &Path) -> Result<tempfile::TempDir> {
    tempfile::Builder::new()
        .prefix(".routevn-exe-work-")
        .tempdir_in(work_root)
        .map_err(|error| ExportError::write(format!("Failed to create a work folder: {error}")))
}

/// The folder `output_path` is in.
fn output_dir_of(output_path: &Path) -> &Path {
    output_path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."))
}

/// A hidden file next to `output_path` to write into, renamed into place by
/// [`persist_output`] once it is complete.
fn create_partial_output(output_path: &Path) -> Result<tempfile::NamedTempFile> {
    tempfile::Builder::new()
        .prefix(".routevn-exe-")
        .suffix(".partial")
        .tempfile_in(output_dir_of(output_path))
        .map_err(|error| ExportError::write(format!("Failed to create the executable: {error}")))
}

/// Renames the finished executable into place and returns its size.
fn persist_output(partial: tempfile::NamedTempFile, output_path: &Path) -> Result<u64> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(partial.path(), std::fs::Permissions::from_mode(0o644)).map_err(
            |error| {
                ExportError::write(format!("Failed to set the executable permissions: {error}"))
            },
        )?;
    }
    let persisted = partial.persist(output_path).map_err(|error| {
        ExportError::write(format!("Failed to save the executable: {}", error.error))
    })?;
    Ok(persisted
        .metadata()
        .map_err(|error| {
            ExportError::write(format!("Failed to read the executable size: {error}"))
        })?
        .len())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_application_identifiers() {
        for valid in ["com.example.project-one", "vn.example.ProjectOne", "a.b"] {
            assert!(is_valid_application_identifier(valid), "{valid}");
        }
        for invalid in [
            "",
            "project",
            "com..example",
            "com.example.",
            "com.example.project_one",
            "com.example.project one",
            "vn.routevn.shell",
            "VN.RouteVN.Shell",
        ] {
            assert!(!is_valid_application_identifier(invalid), "{invalid}");
        }
    }

    fn short_of_space(path: &Path) -> ExportError {
        ExportError::new(
            ErrorCode::NotEnoughSpace,
            format!("Not enough free space on {}", path.display()),
        )
    }

    #[test]
    fn builds_in_the_temp_folder_when_the_export_fits() {
        let root = default_work_root(PathBuf::from("/temp"), Path::new("/output"), |_| Ok(()));
        assert_eq!(root.unwrap(), PathBuf::from("/temp"));
    }

    #[test]
    fn builds_next_to_the_output_when_the_temp_volume_is_too_full() {
        let checked = Mutex::new(Vec::new());
        let root = default_work_root(PathBuf::from("/temp"), Path::new("/output"), |path| {
            checked.lock().unwrap().push(path.to_path_buf());
            if path == Path::new("/temp") {
                Err(short_of_space(path))
            } else {
                Ok(())
            }
        });
        assert_eq!(root.unwrap(), PathBuf::from("/output"));
        assert_eq!(
            checked.into_inner().unwrap(),
            vec![PathBuf::from("/temp"), PathBuf::from("/output")]
        );
    }

    #[test]
    fn reports_the_output_folder_when_neither_has_room() {
        let error = default_work_root(PathBuf::from("/temp"), Path::new("/output"), |path| {
            Err(short_of_space(path))
        })
        .unwrap_err();
        assert_eq!(error.code, ErrorCode::NotEnoughSpace);
        assert_eq!(error.message, "Not enough free space on /output");
    }
}
