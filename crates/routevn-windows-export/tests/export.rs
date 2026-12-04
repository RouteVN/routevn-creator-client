use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use routevn_exporter::{ZipAssetInput, ZipExportProgress};
use routevn_packager::payload::read_self_contained_embedded_payload_range;
use routevn_windows_export::{
    ErrorCode, ICON_SIZE, WindowsExportRequest, export_portable_executable, host, render_icon,
};

const TITLE: &str = "Project One";

fn minimal_pe() -> Vec<u8> {
    let mut bytes = vec![0u8; 0x400];
    bytes[0] = b'M';
    bytes[1] = b'Z';
    write_u32(&mut bytes, 0x3c, 0x80);
    bytes[0x80..0x84].copy_from_slice(b"PE\0\0");
    write_u16(&mut bytes, 0x84, 0x8664);
    write_u16(&mut bytes, 0x86, 1);
    write_u16(&mut bytes, 0x94, 0xf0);
    write_u16(&mut bytes, 0x98, 0x20b);
    write_u32(&mut bytes, 0xb8, 0x1000);
    write_u32(&mut bytes, 0xbc, 0x200);
    write_u32(&mut bytes, 0xd0, 0x2000);
    write_u32(&mut bytes, 0xd4, 0x200);
    write_u32(&mut bytes, 0x104, 16);
    let section = 0x188;
    bytes[section..section + 8].copy_from_slice(b".text\0\0\0");
    write_u32(&mut bytes, section + 8, 1);
    write_u32(&mut bytes, section + 12, 0x1000);
    write_u32(&mut bytes, section + 16, 0x200);
    write_u32(&mut bytes, section + 20, 0x200);
    write_u32(&mut bytes, section + 36, 0x6000_0020);
    bytes
}

fn write_u16(bytes: &mut [u8], offset: usize, value: u16) {
    bytes[offset..offset + 2].copy_from_slice(&value.to_le_bytes());
}

fn write_u32(bytes: &mut [u8], offset: usize, value: u32) {
    bytes[offset..offset + 4].copy_from_slice(&value.to_le_bytes());
}

fn utf16le(value: &str) -> Vec<u8> {
    value
        .encode_utf16()
        .flat_map(|unit| unit.to_le_bytes())
        .collect()
}

fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    haystack
        .windows(needle.len())
        .any(|window| window == needle)
}

struct Fixture {
    directory: tempfile::TempDir,
}

impl Fixture {
    fn new() -> Self {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        fs::create_dir_all(root.join("project")).unwrap();
        fs::create_dir_all(root.join("output")).unwrap();
        fs::create_dir_all(root.join("work")).unwrap();
        fs::write(root.join("template.exe"), minimal_pe()).unwrap();
        image::RgbaImage::from_fn(300, 200, |x, y| image::Rgba([x as u8, y as u8, 90, 255]))
            .save(root.join("project").join("icon.png"))
            .unwrap();
        fs::write(root.join("project").join("sound-1"), vec![7u8; 5000]).unwrap();
        fs::write(root.join("project").join("sound-2"), b"second sound").unwrap();
        Self { directory }
    }

    fn path(&self, name: &str) -> PathBuf {
        self.directory.path().join(name)
    }

    fn assets(&self) -> serde_json::Value {
        ["sound-1", "sound-2"]
            .into_iter()
            .map(|id| {
                serde_json::json!({
                    "id": id,
                    "path": self.path("project").join(id),
                    "mime": "audio/mpeg",
                })
            })
            .collect()
    }

    fn request(&self) -> WindowsExportRequest {
        serde_json::from_value(serde_json::json!({
            "templatePath": self.path("template.exe"),
            "outputPath": self.path("output").join("export.exe"),
            "assets": self.assets(),
            "instructionsJson": r#"{"story":{"initialSceneId":"scene-1"}}"#,
            "title": TITLE,
            "version": "1.0.0.12",
            "applicationIdentifier": "com.example.project-one",
            "iconPath": self.path("project").join("icon.png"),
            "workDir": self.path("work"),
        }))
        .unwrap()
    }

    fn output_entries(&self) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(self.path("output"))
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    fn work_entries(&self) -> usize {
        fs::read_dir(self.path("work")).unwrap().count()
    }
}

fn expected_package(fixture: &Fixture) -> Vec<u8> {
    let request = fixture.request();
    routevn_exporter::create_package_bin(request.assets, request.instructions_json)
        .unwrap()
        .package_bin
}

fn read_payload(path: &Path, length: u64) -> Vec<u8> {
    read_self_contained_embedded_payload_range(path, 0, length).unwrap()
}

#[test]
fn exports_an_executable_whose_payload_reads_back() {
    let fixture = Fixture::new();
    let mut request = fixture.request();
    request.original_filename = Some("Project One.exe".to_string());
    let phases = Mutex::new(Vec::<ZipExportProgress>::new());
    let on_progress = |progress: ZipExportProgress| phases.lock().unwrap().push(progress);

    let result = export_portable_executable(&request, Some(&on_progress)).unwrap();

    let output = fixture.path("output").join("export.exe");
    assert_eq!(result.output_path, output);
    assert_eq!(fixture.output_entries(), vec!["export.exe".to_string()]);
    assert_eq!(fixture.work_entries(), 0, "the work folder is removed");
    let bytes = fs::read(&output).unwrap();
    assert_eq!(result.executable_bytes, bytes.len() as u64);
    assert!(bytes.starts_with(b"MZ"));
    assert!(contains(&bytes, &utf16le(TITLE)));
    assert!(contains(&bytes, &utf16le("Project One.exe")));
    assert!(contains(&bytes, &utf16le("com.example.project-one")));
    assert!(
        !contains(&bytes, b"second sound"),
        "the package is encrypted"
    );

    let package = expected_package(&fixture);
    assert_eq!(result.package_bin_bytes, package.len() as u64);
    assert_eq!(read_payload(&output, result.package_bin_bytes), package);

    let phases = phases.into_inner().unwrap();
    let names: Vec<&str> = phases.iter().map(|event| event.phase.as_str()).collect();
    assert_eq!(names.first(), Some(&"prepareExecutable"));
    assert_eq!(names.last(), Some(&"finalizeExecutable"));
    let encrypted = phases
        .iter()
        .rfind(|event| event.phase == "encryptPayload")
        .unwrap();
    assert_eq!(encrypted.current, result.package_bin_bytes);
    assert_eq!(encrypted.total, result.package_bin_bytes);
}

#[test]
fn builds_elsewhere_and_leaves_only_the_executable_without_a_work_folder() {
    let fixture = Fixture::new();
    let mut request = fixture.request();
    request.work_dir = None;

    let result = export_portable_executable(&request, None).unwrap();

    assert_eq!(fixture.output_entries(), vec!["export.exe".to_string()]);
    let output = fixture.path("output").join("export.exe");
    assert_eq!(
        read_payload(&output, result.package_bin_bytes),
        expected_package(&fixture)
    );
}

#[test]
fn records_the_output_name_when_no_other_is_given() {
    let fixture = Fixture::new();
    let mut request = fixture.request();
    request.output_path = fixture.path("output").join("My Game.exe");

    export_portable_executable(&request, None).unwrap();

    let bytes = fs::read(fixture.path("output").join("My Game.exe")).unwrap();
    assert!(contains(&bytes, &utf16le("My Game.exe")));
}

#[test]
fn reports_failures_with_codes_and_leaves_no_files() {
    let fixture = Fixture::new();
    type Change = fn(&mut WindowsExportRequest);
    let cases: [(ErrorCode, Change); 5] = [
        (ErrorCode::TemplateMissing, |request| {
            request.template_path = request.template_path.with_extension("missing")
        }),
        (ErrorCode::IconInvalid, |request| {
            request.icon_path = request.assets[1].path.clone().into()
        }),
        (ErrorCode::InvalidRequest, |request| {
            request.application_identifier = "vn.routevn.shell".to_string()
        }),
        (ErrorCode::InvalidRequest, |request| {
            request.version = "1.0.x".to_string()
        }),
        (ErrorCode::InvalidRequest, |request| {
            request.title = "  ".to_string()
        }),
    ];

    for (code, change) in cases {
        let mut request = fixture.request();
        change(&mut request);
        let error = export_portable_executable(&request, None).unwrap_err();
        assert_eq!(error.code, code, "{}", error.message);
        assert!(fixture.output_entries().is_empty(), "{}", error.message);
        assert_eq!(fixture.work_entries(), 0, "{}", error.message);
    }
}

#[test]
fn stops_before_writing_when_the_volume_is_too_full() {
    let fixture = Fixture::new();
    let huge = fixture.path("project").join("huge");
    // A sparse file the size of a large disk, which takes no space itself.
    fs::File::create(&huge).unwrap().set_len(1 << 50).unwrap();
    let mut request = fixture.request();
    request.assets.push(ZipAssetInput {
        id: "huge".to_string(),
        path: huge.to_string_lossy().into_owned(),
        mime: Some("audio/mpeg".to_string()),
    });

    let error = export_portable_executable(&request, None).unwrap_err();

    assert_eq!(error.code, ErrorCode::NotEnoughSpace, "{}", error.message);
    assert!(fixture.output_entries().is_empty());
    assert_eq!(fixture.work_entries(), 0);
}

#[test]
fn renders_a_square_icon_from_the_centre_of_the_image() {
    let fixture = Fixture::new();
    let png = render_icon(&fixture.path("project").join("icon.png")).unwrap();
    let icon = image::load_from_memory(&png).unwrap().to_rgba8();
    assert_eq!((icon.width(), icon.height()), (ICON_SIZE, ICON_SIZE));

    let jpeg = fixture.path("project").join("icon.jpg");
    image::RgbImage::from_pixel(64, 64, image::Rgb([200, 10, 10]))
        .save(&jpeg)
        .unwrap();
    let icon = image::load_from_memory(&render_icon(&jpeg).unwrap()).unwrap();
    assert_eq!((icon.width(), icon.height()), (ICON_SIZE, ICON_SIZE));
}

#[test]
fn the_json_interface_exports_and_reports_errors() {
    let fixture = Fixture::new();
    let mut request = serde_json::json!({
        "templatePath": fixture.path("template.exe"),
        "outputPath": fixture.path("output").join("export.exe"),
        "originalFilename": "Project One.exe",
        "assets": fixture.assets(),
        "instructionsJson": "{}",
        "title": TITLE,
        "version": "1.0.0.1",
        "applicationIdentifier": "com.example.project-one",
        "iconPath": fixture.path("project").join("icon.png"),
        "workDir": fixture.path("work"),
        "copyAfterExport": true,
    });
    let events = Mutex::new(0usize);
    let on_progress = |_: ZipExportProgress| *events.lock().unwrap() += 1;

    let response: serde_json::Value = serde_json::from_str(&host::export_portable_executable(
        &request.to_string(),
        Some(&on_progress),
    ))
    .unwrap();

    assert_eq!(response["ok"], true, "{response}");
    let size = fs::metadata(fixture.path("output").join("export.exe"))
        .unwrap()
        .len();
    assert_eq!(response["result"]["executableBytes"], size);
    assert!(response["result"]["packageBinBytes"].as_u64().unwrap() > 0);
    assert!(*events.lock().unwrap() > 0);

    request["iconPath"] = serde_json::json!(fixture.path("project").join("missing.png"));
    let response: serde_json::Value = serde_json::from_str(&host::export_portable_executable(
        &request.to_string(),
        None,
    ))
    .unwrap();
    assert_eq!(response["ok"], false);
    assert_eq!(response["error"]["code"], "icon-invalid");

    let capabilities: serde_json::Value = serde_json::from_str(&host::capabilities(
        fixture.path("template.exe").to_str().unwrap(),
    ))
    .unwrap();
    assert_eq!(capabilities["available"], true);
    let capabilities: serde_json::Value = serde_json::from_str(&host::capabilities(
        fixture.path("project").join("sound-2").to_str().unwrap(),
    ))
    .unwrap();
    assert_eq!(capabilities["available"], false);
}

/// The template the Creator apps bundle, when this checkout has it.
#[test]
fn exports_from_the_bundled_player_template() {
    let template = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../src-tauri/assets/player-templates/windows/RouteVNPlayerTemplate.exe");
    if !template.is_file() {
        eprintln!("skipped: {} is missing", template.display());
        return;
    }
    let fixture = Fixture::new();
    let mut request = fixture.request();
    request.template_path = template.clone();

    let result = export_portable_executable(&request, None).unwrap();

    let output = fixture.path("output").join("export.exe");
    let template_bytes = fs::metadata(&template).unwrap().len();
    assert!(result.executable_bytes > template_bytes);
    assert_eq!(
        read_payload(&output, result.package_bin_bytes),
        expected_package(&fixture)
    );
    assert!(contains(&fs::read(&output).unwrap(), &utf16le(TITLE)));
}
