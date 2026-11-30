//! Xcode's command line tools, for the exports that Xcode signs: finding
//! Xcode and the Apple teams signed in to it, and running its tools with a
//! time limit and a way to cancel. Runs only on macOS.

// Other hosts only report that they cannot run Xcode.
#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;

/// Why a tool did not finish: `cancelled`, `timed-out`, `xcode-unavailable`,
/// or `export-failed`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ToolError {
    pub code: &'static str,
    pub message: String,
}

impl ToolError {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    fn failed(message: impl Into<String>) -> Self {
        Self::new("export-failed", message)
    }

    pub fn cancelled() -> Self {
        Self::new("cancelled", "The export was cancelled.")
    }
}

pub fn check_cancelled(cancel: &AtomicBool) -> Result<(), ToolError> {
    if cancel.load(Ordering::SeqCst) {
        Err(ToolError::cancelled())
    } else {
        Ok(())
    }
}

/// What the export builds for, which decides what Xcode needs installed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum XcodePlatform {
    Ios,
    Macos,
}

/// Whether Xcode on this Mac can sign exports. `status` is `ready`,
/// `notInstalled`, `outdated`, `needsSetup` (Xcode has not finished its
/// first launch or its license is not accepted), `iosPlatformMissing`, or
/// `unsupportedHost`.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct XcodeStatus {
    pub status: &'static str,
    pub version: Option<String>,
    pub minimum_version: String,
}

/// A team of an Apple account signed in to Xcode.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppleTeam {
    pub id: String,
    pub name: String,
    pub kind: String,
    /// A free Personal Team: development builds only.
    pub free: bool,
}

impl XcodeStatus {
    #[cfg(not(target_os = "macos"))]
    pub fn unsupported_host() -> Self {
        Self {
            status: "unsupportedHost",
            version: None,
            minimum_version: format!("{MINIMUM_XCODE_MAJOR}.0"),
        }
    }
}

pub const MINIMUM_XCODE_MAJOR: u32 = 26;

pub fn is_valid_team_id(value: &str) -> bool {
    value.len() == 10
        && value
            .bytes()
            .all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit())
}

/// The Xcode to use, from each candidate's version (`None` when it does not
/// report one). The first Xcode that is new enough, else one that does not
/// report its version yet, since it may be new but not set up, else the
/// newest one.
pub fn pick_xcode<T>(
    candidates: &[(T, Option<(String, u32)>)],
) -> Option<&(T, Option<(String, u32)>)> {
    candidates
        .iter()
        .find(|(_, version)| {
            version
                .as_ref()
                .is_some_and(|(_, major)| *major >= MINIMUM_XCODE_MAJOR)
        })
        .or_else(|| candidates.iter().find(|(_, version)| version.is_none()))
        .or_else(|| {
            candidates
                .iter()
                .max_by_key(|(_, version)| version.as_ref().map_or(0, |(_, major)| *major))
        })
}

/// The most lines of Xcode's output an error keeps.
const MAX_DETAIL_LINES: usize = 20;

/// The error lines of Xcode's output, without its log bundle noise.
pub fn xcodebuild_details(output: &str) -> String {
    let lines: Vec<&str> = output
        .lines()
        .map(str::trim_end)
        .filter(|line| !line.trim().is_empty() && !line.contains("IDEDistribution"))
        .collect();
    let start = lines
        .iter()
        .position(|line| line.starts_with("error:"))
        .unwrap_or_else(|| lines.len().saturating_sub(12));
    lines[start..]
        .iter()
        .take(MAX_DETAIL_LINES)
        .copied()
        .collect::<Vec<_>>()
        .join("\n")
}

/// Parses the teams Xcode keeps for its signed-in accounts. The key is not
/// documented, so a missing or different shape gives no teams.
pub fn parse_xcode_teams(preferences: &plist::Value) -> Vec<AppleTeam> {
    let mut teams: Vec<AppleTeam> = Vec::new();
    let Some(preferences) = preferences.as_dictionary() else {
        return teams;
    };
    for key in ["IDEProvisioningTeamByIdentifier", "IDEProvisioningTeams"] {
        let Some(accounts) = preferences.get(key).and_then(plist::Value::as_dictionary) else {
            continue;
        };
        for account_teams in accounts.values().filter_map(plist::Value::as_array) {
            for team in account_teams.iter().filter_map(plist::Value::as_dictionary) {
                let text = |name: &str| {
                    team.get(name)
                        .and_then(plist::Value::as_string)
                        .unwrap_or_default()
                        .to_string()
                };
                let id = text("teamID");
                if !is_valid_team_id(&id) || teams.iter().any(|known| known.id == id) {
                    continue;
                }
                teams.push(AppleTeam {
                    name: text("teamName"),
                    kind: text("teamType"),
                    free: team
                        .get("isFreeProvisioningTeam")
                        .and_then(plist::Value::as_boolean)
                        .unwrap_or(false),
                    id,
                });
            }
        }
    }
    teams.sort_by(|a, b| a.free.cmp(&b.free).then_with(|| a.name.cmp(&b.name)));
    teams
}

#[cfg(target_os = "macos")]
pub use host::*;

#[cfg(target_os = "macos")]
mod host {
    use std::io::Read;
    use std::os::unix::process::CommandExt;
    use std::path::{Path, PathBuf};
    use std::process::{Child, Command, Output, Stdio};
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

    use super::*;

    /// The Xcode checks (`xcode-select`, `mdfind`, `xcodebuild -version`,
    /// `xcrun --find`, `defaults export`) answer within seconds; the first
    /// run after an Xcode update can take longer.
    const CHECK_TIMEOUT: Duration = Duration::from_secs(60);

    /// How often a running tool is checked for its exit, a cancel request,
    /// and its time limit.
    const POLL_INTERVAL: Duration = Duration::from_millis(50);
    /// How long a tool gets to exit after it is asked to, before it is
    /// killed.
    const STOP_GRACE: Duration = Duration::from_secs(2);

    const SIGTERM: i32 = 15;
    const SIGKILL: i32 = 9;

    unsafe extern "C" {
        fn killpg(group: i32, signal: i32) -> i32;
    }

    fn signal_group(child: &Child, signal: i32) {
        let Ok(group) = i32::try_from(child.id()) else {
            return;
        };
        // SAFETY: `killpg` takes plain integers. The child was started as the
        // leader of its own process group, so the group ID is its process ID.
        unsafe {
            killpg(group, signal);
        }
    }

    // Ends the tool and the helpers it started: asks them to exit, then
    // kills whatever is left of the group.
    fn stop(child: &mut Child) {
        signal_group(child, SIGTERM);
        let asked = Instant::now();
        while asked.elapsed() < STOP_GRACE && matches!(child.try_wait(), Ok(None)) {
            std::thread::sleep(POLL_INTERVAL);
        }
        signal_group(child, SIGKILL);
        let _ = child.kill();
        let _ = child.wait();
    }

    // Reads a pipe to its end on a thread, so a tool that writes a lot never
    // waits for the export to read.
    fn drain(pipe: Option<impl Read + Send + 'static>) -> mpsc::Receiver<Vec<u8>> {
        let (sender, receiver) = mpsc::channel();
        std::thread::spawn(move || {
            let mut bytes = Vec::new();
            if let Some(mut pipe) = pipe {
                let _ = pipe.read_to_end(&mut bytes);
            }
            let _ = sender.send(bytes);
        });
        receiver
    }

    fn describe_limit(limit: Duration) -> String {
        let seconds = limit.as_secs();
        if seconds >= 3600 && seconds.is_multiple_of(3600) {
            format!("{} h", seconds / 3600)
        } else if seconds >= 60 && seconds.is_multiple_of(60) {
            format!("{} min", seconds / 60)
        } else if seconds > 0 {
            format!("{seconds} s")
        } else {
            format!("{} ms", limit.as_millis())
        }
    }

    fn timed_out(action: &str, limit: Duration) -> ToolError {
        ToolError::new(
            "timed-out",
            format!(
                "Stopped waiting to {action} after {}.",
                describe_limit(limit)
            ),
        )
    }

    /// Runs an external tool to its end and returns its exit status and
    /// output. The tool is stopped, with the helpers it started, when it
    /// runs longer than `limit` (`timed-out`) or when `cancel` is set
    /// (`cancelled`).
    pub fn run_tool(
        mut command: Command,
        action: &str,
        limit: Duration,
        cancel: &AtomicBool,
    ) -> Result<Output, ToolError> {
        check_cancelled(cancel)?;
        command
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            // Its own process group, so that stopping it also stops the
            // helpers it starts, as xcodebuild does.
            .process_group(0);
        let mut child = command.spawn().map_err(io_error(action))?;
        let deadline = Instant::now() + limit;
        let stdout = drain(child.stdout.take());
        let stderr = drain(child.stderr.take());
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) => {}
                Err(error) => {
                    stop(&mut child);
                    return Err(io_error(action)(error));
                }
            }
            if cancel.load(Ordering::SeqCst) {
                stop(&mut child);
                return Err(ToolError::cancelled());
            }
            if Instant::now() >= deadline {
                stop(&mut child);
                return Err(timed_out(action, limit));
            }
            std::thread::sleep(POLL_INTERVAL);
        };
        // A helper that outlives the tool can keep the pipes open, so the
        // output is not waited for past the limit either.
        let mut read = |pipe: mpsc::Receiver<Vec<u8>>| {
            let wait = deadline
                .saturating_duration_since(Instant::now())
                .max(STOP_GRACE);
            pipe.recv_timeout(wait).map_err(|_| {
                stop(&mut child);
                timed_out(action, limit)
            })
        };
        let stdout = read(stdout)?;
        let stderr = read(stderr)?;
        Ok(Output {
            status,
            stdout,
            stderr,
        })
    }

    fn io_error(action: &str) -> impl Fn(std::io::Error) -> ToolError + '_ {
        move |error| ToolError::failed(format!("Failed to {action}: {error}"))
    }

    pub struct Xcode {
        pub developer_dir: PathBuf,
    }

    impl Xcode {
        pub fn command(&self, tool: &str) -> Command {
            let mut command = Command::new(self.developer_dir.join("usr/bin").join(tool));
            command.env("DEVELOPER_DIR", &self.developer_dir);
            command
        }

        pub fn xcrun(&self) -> Command {
            let mut command = Command::new("/usr/bin/xcrun");
            command.env("DEVELOPER_DIR", &self.developer_dir);
            command
        }
    }

    pub fn output_text(output: &Output) -> String {
        format!(
            "{}\n{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        )
    }

    // Runs a tool that must succeed.
    pub fn run(
        command: Command,
        action: &str,
        limit: Duration,
        cancel: &AtomicBool,
    ) -> Result<Output, ToolError> {
        let output = run_tool(command, action, limit, cancel)?;
        if output.status.success() {
            Ok(output)
        } else {
            Err(ToolError::failed(format!(
                "Failed to {action}:\n{}",
                output_text(&output).trim()
            )))
        }
    }

    /// What an archive's `Info.plist` says about the app it holds.
    pub struct ArchiveInfo<'a> {
        pub name: &'a str,
        /// The app's folder name, inside the archive's Applications folder.
        pub application: &'a str,
        pub architectures: &'a [&'a str],
        pub bundle_identifier: &'a str,
        pub version: &'a str,
        pub build_number: &'a str,
        pub team_id: &'a str,
    }

    /// Writes the `Info.plist` that makes a folder an Xcode archive.
    pub fn write_archive_info(archive: &Path, info: &ArchiveInfo<'_>) -> Result<(), ToolError> {
        let text = |value: &str| plist::Value::String(value.to_string());
        let mut properties = plist::Dictionary::new();
        properties.insert(
            "ApplicationPath".into(),
            text(&format!("Applications/{}", info.application)),
        );
        properties.insert(
            "Architectures".into(),
            plist::Value::Array(info.architectures.iter().map(|arch| text(arch)).collect()),
        );
        properties.insert("CFBundleIdentifier".into(), text(info.bundle_identifier));
        properties.insert("CFBundleShortVersionString".into(), text(info.version));
        properties.insert("CFBundleVersion".into(), text(info.build_number));
        properties.insert("Team".into(), text(info.team_id));
        let mut archive_info = plist::Dictionary::new();
        archive_info.insert(
            "ApplicationProperties".into(),
            plist::Value::Dictionary(properties),
        );
        archive_info.insert("ArchiveVersion".into(), plist::Value::Integer(2.into()));
        // Whole seconds: Xcode calls an archive with fractional seconds in its
        // date malformed.
        let seconds = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |elapsed| elapsed.as_secs());
        let created = std::time::UNIX_EPOCH + Duration::from_secs(seconds);
        archive_info.insert("CreationDate".into(), plist::Value::Date(created.into()));
        archive_info.insert("Name".into(), text(info.name));
        archive_info.insert("SchemeName".into(), text(info.name));
        plist::Value::Dictionary(archive_info)
            .to_file_xml(archive.join("Info.plist"))
            .map_err(|error| {
                ToolError::failed(format!("Failed to write the Xcode archive: {error}"))
            })
    }

    // Xcode folders in order of preference: the selected one, the usual
    // location, then any Spotlight finds.
    fn developer_dir_candidates(cancel: &AtomicBool) -> Vec<PathBuf> {
        let mut candidates = Vec::new();
        let mut xcode_select = Command::new("/usr/bin/xcode-select");
        xcode_select.arg("-p");
        if let Ok(output) = run_tool(xcode_select, "find Xcode", CHECK_TIMEOUT, cancel)
            && output.status.success()
        {
            candidates.push(PathBuf::from(
                String::from_utf8_lossy(&output.stdout).trim(),
            ));
        }
        candidates.push(PathBuf::from("/Applications/Xcode.app/Contents/Developer"));
        let mut mdfind = Command::new("/usr/bin/mdfind");
        mdfind.arg("kMDItemCFBundleIdentifier == 'com.apple.dt.Xcode'");
        if let Ok(output) = run_tool(mdfind, "find Xcode", CHECK_TIMEOUT, cancel) {
            for line in String::from_utf8_lossy(&output.stdout).lines() {
                candidates.push(Path::new(line.trim()).join("Contents/Developer"));
            }
        }
        let mut unique: Vec<PathBuf> = Vec::new();
        for candidate in candidates {
            // The Command Line Tools have no iOS SDK or actool.
            if candidate.join("usr/bin/xcodebuild").is_file()
                && candidate.ends_with("Contents/Developer")
                && !unique.contains(&candidate)
            {
                unique.push(candidate);
            }
        }
        unique
    }

    fn xcode_version(developer_dir: &Path, cancel: &AtomicBool) -> Option<(String, u32)> {
        let mut xcodebuild = Command::new(developer_dir.join("usr/bin/xcodebuild"));
        xcodebuild
            .env("DEVELOPER_DIR", developer_dir)
            .arg("-version");
        let output = run_tool(xcodebuild, "read the Xcode version", CHECK_TIMEOUT, cancel).ok()?;
        let text = String::from_utf8_lossy(&output.stdout);
        let version = text
            .lines()
            .next()?
            .strip_prefix("Xcode ")?
            .trim()
            .to_string();
        let major = version.split('.').next()?.parse().ok()?;
        Some((version, major))
    }

    // A check that times out counts as failed, like one that cannot run.
    pub fn check_xcode(
        platform: XcodePlatform,
        cancel: &AtomicBool,
    ) -> (XcodeStatus, Option<Xcode>) {
        let minimum_version = format!("{MINIMUM_XCODE_MAJOR}.0");
        let status = |status: &'static str, version: Option<String>| XcodeStatus {
            status,
            version,
            minimum_version: minimum_version.clone(),
        };
        let candidates = developer_dir_candidates(cancel);
        if candidates.is_empty() {
            return (status("notInstalled", None), None);
        }
        let versions: Vec<(PathBuf, Option<(String, u32)>)> = candidates
            .into_iter()
            .map(|dir| {
                let version = xcode_version(&dir, cancel);
                (dir, version)
            })
            .collect();
        let Some((developer_dir, version)) = pick_xcode(&versions) else {
            return (status("notInstalled", None), None);
        };
        let Some((version, major)) = version.clone() else {
            // xcodebuild ran but did not report a version: the license is
            // not accepted or the first launch has not finished.
            return (status("needsSetup", None), None);
        };
        if major < MINIMUM_XCODE_MAJOR {
            return (status("outdated", Some(version)), None);
        }
        let xcode = Xcode {
            developer_dir: developer_dir.clone(),
        };
        let succeeds = |command: Command| {
            run_tool(command, "check Xcode", CHECK_TIMEOUT, cancel)
                .is_ok_and(|output| output.status.success())
        };
        let mut first_launch = xcode.command("xcodebuild");
        first_launch.arg("-checkFirstLaunchStatus");
        if !succeeds(first_launch) {
            return (status("needsSetup", Some(version)), None);
        }
        // Only iOS exports need a platform that Xcode installs separately.
        if platform == XcodePlatform::Ios {
            let mut sdk = xcode.xcrun();
            sdk.args(["--sdk", "iphoneos", "--show-sdk-path"]);
            let mut actool = xcode.xcrun();
            actool.args(["--find", "actool"]);
            if !succeeds(sdk) || !succeeds(actool) {
                return (status("iosPlatformMissing", Some(version)), None);
            }
        }
        (status("ready", Some(version)), Some(xcode))
    }

    pub fn signed_in_teams() -> Vec<AppleTeam> {
        let mut defaults = Command::new("/usr/bin/defaults");
        defaults.args(["export", "com.apple.dt.Xcode", "-"]);
        let Ok(output) = run_tool(
            defaults,
            "read the Xcode accounts",
            CHECK_TIMEOUT,
            &AtomicBool::new(false),
        ) else {
            return Vec::new();
        };
        if !output.status.success() {
            return Vec::new();
        }
        plist::Value::from_reader(std::io::Cursor::new(output.stdout))
            .map(|preferences| parse_xcode_teams(&preferences))
            .unwrap_or_default()
    }

    pub fn require_xcode(platform: XcodePlatform, cancel: &AtomicBool) -> Result<Xcode, ToolError> {
        let checked = check_xcode(platform, cancel);
        // A cancelled check reads as a failed one.
        check_cancelled(cancel)?;
        match checked {
            (_, Some(xcode)) => Ok(xcode),
            (status, None) => Err(ToolError::new(
                "xcode-unavailable",
                format!("Xcode is not ready ({}).", status.status),
            )),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_error_lines_of_xcode_output() {
        let output = "2026-11-13 xcodebuild[1:2] [MT] IDEDistribution: log bundle\n\nerror: exportArchive No Account for Team \"X\".\n  Add a new account.\n** EXPORT FAILED **\n";
        assert_eq!(
            xcodebuild_details(output),
            "error: exportArchive No Account for Team \"X\".\n  Add a new account.\n** EXPORT FAILED **"
        );
    }

    #[test]
    fn keeps_at_most_twenty_lines_of_xcode_output() {
        let output: String = (1..=30)
            .map(|line| format!("error: line {line}\n"))
            .collect();
        let details = xcodebuild_details(&output);
        assert_eq!(details.lines().count(), 20);
        assert!(details.ends_with("error: line 20"));
    }

    #[test]
    fn picks_the_xcode_to_use() {
        let version = |major: u32| Some((format!("{major}.0"), major));
        // A new enough Xcode wins.
        assert_eq!(
            pick_xcode(&[("old", version(16)), ("new", version(26))])
                .unwrap()
                .0,
            "new"
        );
        // An Xcode that needs setup beats an outdated one.
        assert_eq!(
            pick_xcode(&[("old", version(16)), ("unset", None)])
                .unwrap()
                .0,
            "unset"
        );
        // Else the newest.
        assert_eq!(
            pick_xcode(&[("older", version(15)), ("old", version(16))])
                .unwrap()
                .0,
            "old"
        );
        assert!(pick_xcode::<&str>(&[]).is_none());
    }

    #[test]
    fn reads_signed_in_teams() {
        let preferences = plist::Value::from_reader_xml(
            br#"<?xml version="1.0" encoding="UTF-8"?>
            <plist version="1.0"><dict>
              <key>IDEProvisioningTeamByIdentifier</key>
              <dict>
                <key>account-1</key>
                <array>
                  <dict>
                    <key>teamID</key><string>PERSONAL12</string>
                    <key>teamName</key><string>A Person</string>
                    <key>teamType</key><string>Personal Team</string>
                    <key>isFreeProvisioningTeam</key><true/>
                  </dict>
                  <dict>
                    <key>teamID</key><string>COMPANY123</string>
                    <key>teamName</key><string>Studio One</string>
                    <key>teamType</key><string>Company</string>
                    <key>isFreeProvisioningTeam</key><false/>
                  </dict>
                </array>
                <key>account-2</key>
                <array>
                  <dict>
                    <key>teamID</key><string>COMPANY123</string>
                    <key>teamName</key><string>Studio One</string>
                  </dict>
                  <dict><key>teamID</key><string>bad</string></dict>
                </array>
              </dict>
            </dict></plist>"#
                .as_slice(),
        )
        .unwrap();
        assert_eq!(
            parse_xcode_teams(&preferences),
            vec![
                AppleTeam {
                    id: "COMPANY123".into(),
                    name: "Studio One".into(),
                    kind: "Company".into(),
                    free: false,
                },
                AppleTeam {
                    id: "PERSONAL12".into(),
                    name: "A Person".into(),
                    kind: "Personal Team".into(),
                    free: true,
                },
            ]
        );
        assert!(parse_xcode_teams(&plist::Value::Boolean(true)).is_empty());
    }

    #[cfg(target_os = "macos")]
    mod tools {
        use std::path::{Path, PathBuf};
        use std::process::Command;
        use std::time::{Duration, Instant};

        use super::*;

        const LONG: Duration = Duration::from_secs(60);

        fn shell(script: &str) -> Command {
            let mut command = Command::new("/bin/sh");
            command.args(["-c", script]);
            command
        }

        fn is_running(process_id: &str) -> bool {
            Command::new("/bin/kill")
                .args(["-0", process_id])
                .output()
                .unwrap()
                .status
                .success()
        }

        // Starts a shell that writes its own process ID and the ID of a
        // helper it starts, then waits. Returns the command and the file.
        fn tool_with_helper(folder: &Path) -> (Command, PathBuf) {
            let ids = folder.join("ids");
            let mut command = shell("/bin/sleep 30 & echo $$ $! > \"$IDS\"; wait");
            command.env("IDS", &ids);
            (command, ids)
        }

        fn assert_stopped(ids: &Path) {
            let ids = std::fs::read_to_string(ids).unwrap();
            let ids: Vec<&str> = ids.split_whitespace().collect();
            assert_eq!(ids.len(), 2);
            for id in ids {
                assert!(!is_running(id), "process {id} is still running");
            }
        }

        #[test]
        fn returns_the_output_of_a_tool() {
            let output = run_tool(
                shell("echo out; echo err >&2; exit 3"),
                "run the tool",
                LONG,
                &AtomicBool::new(false),
            )
            .unwrap();
            assert_eq!(output.status.code(), Some(3));
            assert_eq!(output.stdout, b"out\n");
            assert_eq!(output.stderr, b"err\n");
        }

        #[test]
        fn reads_more_output_than_a_pipe_holds() {
            let output = run_tool(
                shell("/usr/bin/head -c 1000000 /dev/zero; /usr/bin/head -c 1000000 /dev/zero >&2"),
                "run the tool",
                LONG,
                &AtomicBool::new(false),
            )
            .unwrap();
            assert!(output.status.success());
            assert_eq!(output.stdout.len(), 1_000_000);
            assert_eq!(output.stderr.len(), 1_000_000);
        }

        #[test]
        fn reports_a_tool_that_cannot_start() {
            let error = run_tool(
                Command::new("/nonexistent/tool"),
                "run the tool",
                LONG,
                &AtomicBool::new(false),
            )
            .unwrap_err();
            assert_eq!(error.code, "export-failed");
            assert!(error.message.starts_with("Failed to run the tool:"));
        }

        #[test]
        fn stops_a_tool_that_runs_too_long() {
            let folder = tempfile::tempdir().unwrap();
            let (command, ids) = tool_with_helper(folder.path());
            let started = Instant::now();
            let error = run_tool(
                command,
                "run the tool",
                Duration::from_millis(300),
                &AtomicBool::new(false),
            )
            .unwrap_err();
            assert_eq!(error.code, "timed-out");
            assert_eq!(
                error.message,
                "Stopped waiting to run the tool after 300 ms."
            );
            assert!(started.elapsed() < Duration::from_secs(10));
            assert_stopped(&ids);
        }

        #[test]
        fn stops_a_tool_when_the_export_is_cancelled() {
            let folder = tempfile::tempdir().unwrap();
            let (command, ids) = tool_with_helper(folder.path());
            let cancel = AtomicBool::new(false);
            let started = Instant::now();
            let error = std::thread::scope(|scope| {
                scope.spawn(|| {
                    std::thread::sleep(Duration::from_millis(300));
                    cancel.store(true, Ordering::SeqCst);
                });
                run_tool(command, "run the tool", LONG, &cancel).unwrap_err()
            });
            assert_eq!(error, ToolError::cancelled());
            assert_eq!(error.code, "cancelled");
            assert!(started.elapsed() < Duration::from_secs(10));
            assert_stopped(&ids);
        }

        #[test]
        fn does_not_start_a_tool_once_cancelled() {
            let folder = tempfile::tempdir().unwrap();
            let marker = folder.path().join("ran");
            let mut command = Command::new("/usr/bin/touch");
            command.arg(&marker);
            let error =
                run_tool(command, "run the tool", LONG, &AtomicBool::new(true)).unwrap_err();
            assert_eq!(error.code, "cancelled");
            assert!(!marker.exists());
        }
    }
}
