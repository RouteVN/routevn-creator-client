# iOS Development

RouteVN Creator's iOS app is a native `WKWebView` shell around the web build.
It does not use Tauri mobile, Fastlane, CocoaPods, or the Xcode GUI workflow.

The iOS app lives in `ios/routevn` and loads the iOS frontend bundle built from
`src/setup.ios.js`.

## Current Scope

This is a simple-tools first pass.

Included:

- command-line `xcodebuild`, physical iPhone, and Simulator workflows
- packaged web assets through a custom `routevn://app/...` URL scheme
- live JavaScript development over the Mac's local network, with no native
  rebuild or reinstall for frontend changes
- native bridge for local SQLite, project files, document picking, downloads,
  and local project import/export
- native streamed distribution ZIP export for file URL save targets
- project storage in the local folder chosen during setup
- user-visible downloads and exports under the app's Documents folder

Not included yet:

- Fastlane
- App Store/TestFlight export automation
- production signing profiles
- remote collaboration

## Local Setup

Install:

- Xcode command line tools, or Xcode with command-line tools selected.
- Bun dependencies for this repo.
- `ios-deploy` for USB iPhone install/launch (`brew install ios-deploy`).
- For a physical iPhone: Developer Mode, trust this Mac, and a development
  signing team configured in Xcode. Unlock the phone to launch/debug it.

Useful checks:

```bash
xcodebuild -version
bun run ios:devices
```

## Project Layout

- `src/setup.ios.js`: iOS runtime entrypoint.
- `src/deps/clients/ios/`: low-level iOS client adapters.
- `src/deps/services/ios/`: iOS service adapter composition.
- `static/ios/index.html`: iOS asset HTML template.
- `scripts/build-ios-assets.js`: copies `_site` output into iOS resources.
- `scripts/watch-ios.sh`: prepares and watches the iOS frontend bundle.
- `scripts/ios-dev-server.js`: iOS watch server and live-reload endpoint.
- `scripts/ios-dev.js`: LAN URL configuration and JavaScript refresh command.
- `scripts/ios.sh`: command-line build/install/launch helper.
- `ios/routevn`: native iOS project.

The iOS, web, and desktop HTML load `construct-style-sheets-polyfill` before
Rettangoli so WebKit before 16.4 (iOS 16.0–16.3 and older macOS) can construct
and adopt stylesheets. `scripts/prepare-browser-assets.js` copies the published
polyfill to `/public/adoptedStyleSheets.js` for offline startup; `build.sh` and
`watch-ios.sh` run it. Android WebView does not need it.

Asset uploads use Web Crypto for SHA-256 when available and the bundled
`@noble/hashes` implementation otherwise. The LAN HTTP watch URL does not expose
`crypto.subtle`, so uploads must not require it. Both implementations produce
the same file-record hashes, including hashes for generated waveform metadata.

Packaged builds load local assets through:

```text
routevn://app/ios/index.html
```

Selected-folder project files and temporary picker files are served through:

```text
routevn://app/ios-files/...
```

## Physical iPhone: Build Once

The helper commands target the single connected USB iPhone by default. Use
`--device UDID` or `IOS_DEVICE_UDID` when more than one device is connected.

Build, install, and launch the Debug shell with your development team:

```bash
bun run ios:run -- --team YOUR_TEAM_ID
```

You can also set `IOS_DEVELOPMENT_TEAM` instead of passing `--team`.
This step builds the packaged frontend and native app. Repeat it when Swift,
`Info.plist`, signing, native bridge behavior, or native resources change.
Signing uses the existing Xcode development identity/profile; it is still
required for device installation.

To install an already built shell, use `bun run ios:install`. To launch the
installed shell without building or installing, use `bun run ios:launch`.

On an iOS 16 device, Xcode 27 does not ship the legacy developer disk image that
`ios-deploy` needs to start a debug launch. `ios:run`, `ios:launch`, and
`ios:dev` then report `Unable to locate DeviceSupport directory with suffix
'DeveloperDiskImage.dmg'` followed by `Launch did not complete` and exit
non-zero. The build, the install, and any saved dev-server setting have still
succeeded: unlock the phone and open RouteVN Creator by hand.

## Physical iPhone: Daily Frontend Development

Keep the Mac and iPhone on the same Wi-Fi/local network. USB is used to
configure and launch the app; the frontend is fetched over the local network.

1. Start the watch server and leave it running:

   ```bash
   bun run watch:ios
   ```

2. In another terminal, open the installed shell in dev mode:

   ```bash
   bun run ios:dev
   ```

   Allow Local Network access if iOS asks. This command saves the server URL in
   the app's `Library/routevn-dev.json` and launches the existing app. It does
   not build or install. If the phone is locked, the setting can still be saved;
   unlock the phone and reopen RouteVN Creator.

3. Save JS, YAML view, store, handler, i18n, or setup changes. Rettangoli/Vite
   serves the changes and reloads connected clients. To request a full
   JavaScript reload manually:

   ```bash
   bun run ios:refresh
   ```

   Refresh uses the watch server's WebSocket and does not restart, sign, build,
   or install the native app. Keep the app in the foreground. If no clients
   are connected, the command reports that instead of claiming a refresh.
   Reloading can discard unsaved local form state.

The default port is **3004**. The URL uses the Mac's detected LAN IPv4 address,
for example `http://192.168.1.10:3004/ios/index.html`. To override either:

```bash
IOS_DEV_HOST=my-mac.local IOS_DEV_PORT=4000 bun run watch:ios
```

`ios:dev` reads the running server's URL from the ignored
`.artifacts/ios-dev-server.json`. Run it again if the Mac's address or port
changes. A physical phone cannot reach the Mac using `127.0.0.1`; unlike
Android, this workflow does not use `adb reverse`.

The Debug app remembers dev mode when reopened. Keep the watch server running,
or return to the installed app's bundled assets:

```bash
bun run ios:packaged
```

Release builds always use bundled assets and ignore the development setting.
Native project files stay in the selected folder when switching modes; app
settings stay in Application Support. Origin-specific WebView storage (such as
the remembered route) differs.

If the dev server cannot load, the Debug shell shows the URL and connection
error with **Retry** and **Use Installed App** actions. The latter clears the
saved dev URL and opens bundled assets. Debug-mode startup, navigation failures,
and JavaScript errors are recorded in `Library/Caches/routevn-dev.log` in the
app container. To retrieve that log without attaching a debugger:

```bash
ios-deploy --id DEVICE_UDID --bundle_id com.routevn.creator \
  --download=/Library/Caches/routevn-dev.log --to /tmp/routevn-ios-logs
```

That log records only uncaught errors and unhandled rejections. Errors the app
catches and reports in an alert, such as asset load failures, do not appear
there. Vite forwards the phone's `console.error` output to the `watch:ios`
terminal with a `[console.error]` prefix. While investigating a caught error,
temporarily log its message, `code`, `details`, and `cause` chain from the
handler that shows the alert, and read them in the watch output. Remove such
diagnostics before committing.

Watch mode prepares the static bundles once at startup. For changes to the
bundle build inputs or static icons, restart `watch:ios`; for a native or
packaged-assets check, stop watch mode before running `ios:run`. Watch modes
share `_site`, so run only one platform's watch process in this checkout.

## App Store Release Build

The Release target supports iPhone and iPad in one archive (`TARGETED_DEVICE_FAMILY
= 1,2`) and requires iOS/iPadOS 16 or newer. It bundles the frontend and compiles
out the development-server configuration and Safari inspection support.

The `Configure crash reporting` build phase reads `ROUTEVN_SENTRY_DSN` from the
repository's `.env.production` and writes it into a generated `Info.plist` before
signing. Release builds and archives fail if the file or DSN is missing, empty,
or not a valid HTTPS Sentry DSN. No command-line DSN is needed, and Release
ignores overrides. Debug reports nothing by default; an explicit
`ROUTEVN_SENTRY_DSN=<test-dsn>` argument to `xcodebuild` enables a test collector.
See [mobile crash reporting](mobile-crash-reporting.md) for privacy and symbols.

An existing development certificate can build an archive, but App Store export
also needs distribution signing. Automatic export requires the signing team's
Apple Developer Program account in Xcode Settings → Apple Accounts. For manual
export, install an Apple Distribution certificate with its matching private key
and an App Store provisioning profile for `com.routevn.creator` instead.

Stop watch mode before building in this checkout, or build from a separate
source snapshot so the shared `_site` output is not replaced underneath watch:

```bash
bun run build:ios
bun run ios:rust
release_dir=".artifacts/ios-release/1.27.0-32"
mkdir -p "$release_dir"
xcodebuild -project ios/routevn/routevn.xcodeproj -scheme routevn \
  -configuration Release -sdk iphoneos -destination 'generic/platform=iOS' \
  -derivedDataPath "$release_dir/DerivedData" \
  -archivePath "$release_dir/RouteVN-Creator.xcarchive" \
  -allowProvisioningUpdates DEVELOPMENT_TEAM=YOUR_TEAM_ID archive
```

For a local IPA, create an `ExportOptions.plist` with `method=app-store-connect`,
`destination=export`, `signingStyle=automatic`, the matching `teamID`, and
`manageAppVersionAndBuildNumber=false`, then run:

```bash
xcodebuild -exportArchive \
  -archivePath "$release_dir/RouteVN-Creator.xcarchive" \
  -exportPath "$release_dir/export" \
  -exportOptionsPlist "$release_dir/ExportOptions.plist" \
  -allowProvisioningUpdates
```

This saves the IPA locally; uploading and submitting for review are separate
steps. Increment `CURRENT_PROJECT_VERSION` for another upload of the same app
version. Validate the resulting bundle's version, `UIDeviceFamily`, packaged
assets, signature, and privacy manifest before distribution.

For terminal-only manual export, set `signingStyle=manual`, `signingCertificate`
to the installed distribution certificate's SHA-1, and `provisioningProfiles`
to a dictionary mapping `com.routevn.creator` to the installed profile's UUID.
Keep `destination=export` and omit `-allowProvisioningUpdates`; this uses local
signing assets without an Xcode account session. With Xcode 26, install the
profile as `~/Library/Developer/Xcode/UserData/Provisioning Profiles/<UUID>.mobileprovision`.
Check the exported IPA has the expected Apple Distribution signer, an embedded
App Store profile, and `get-task-allow=false` before handing it off for upload.

`PrivacyInfo.xcprivacy` declares file metadata access for app-owned storage
(`C617.1`) and folders/files selected by the user (`3B52.1`), following
[Apple's required-reason API definitions](https://developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacyaccessedapitypes/nsprivacyaccessedapitypereasons).

## Simulator And Asset Commands

Build iOS web assets:

```bash
bun run build:ios
```

Build the native app for Simulator:

```bash
bun run ios:build -- --simulator "iPhone 17"
```

Build, install, and launch on the default Simulator:

```bash
bun run ios:run -- --simulator "iPhone 17"
```

These commands open the Simulator window when Xcode includes Simulator.app.
Without it they still install and launch, and the simulator runs without a
window; take a screenshot with `xcrun simctl io <udid> screenshot <file>.png`.

To use the running watch server from a Simulator without rebuilding:

```bash
bun run ios:launch -- --simulator "iPhone 17" --dev-server "http://127.0.0.1:3004/ios/index.html"
```

List available Simulators:

```bash
bun run ios:devices -- --simulator "iPhone 17"
```

Run the built-in simulator smoke test:

```bash
bun run ios:run -- --simulator "iPhone 17" --smoke-test
```

## Native Adapters

iOS uses native adapters for routing, SQLite, Files/Photos pickers, project
storage, and exports. They live in `src/deps/clients/ios/` and
`src/deps/services/ios/`, with the bridge in `RouteVNApp.swift`.
Native bridge changes require rebuilding and installing the shell; refreshing
JavaScript alone cannot add them.

### Project Folder Setup And Storage

iOS has no folder setup page; every start opens `/projects`, and the projects
folder is chosen from dialogs (`src/internal/ui/projectFolderSetupFlow.js`):

- **New install.** Projects shows an empty list. The first time the user creates
  or imports a project, a dialog explains that one folder holds all RouteVN
  projects; **Choose Folder** opens the Files directory picker, and the create
  dialog or the import continues once the folder is saved.
- **Saved folder that can no longer be opened.** Projects shows the same dialog
  as soon as it opens, asking the user to select the existing folder again. It
  never recreates the folder or falls back to internal storage. If the user
  dismisses it, the list stays empty and Create or Import asks again.
- **Config's Change Folder.** The dialog opens on Config and the shown path
  updates once the new folder is saved. Config keeps its project open, as
  pack imports write to it. The project closes before the new folder is
  saved and then opens again from it. If that folder does not hold the
  project, Config stays open without it and hides Import Asset Pack, and
  the project's other pages say it cannot be opened.

The dialog has one button and is dismissed by tapping outside it. Dismissing it,
cancelling the picker, or choosing a folder that is rejected keeps the previous
choice; a rejected folder shows a localized toast. Until a
folder can be read, the Projects page does not ask native for a folder listing,
so a missing folder never triggers project discovery or a project-loading
error, and startup resets any restored project route to `/projects`. After
`build:ios`, run `node tests/ios/startup.browser.mjs` to check a new install,
reconnection, and configured-folder loading in Chromium and WebKit.

The picker is the native Files directory picker with the **Open** action.
Choosing `On My iPhone` or `On My iPad` creates `RouteVN Projects` only if
absent and reuses an existing directory without changing its contents. Choosing
another folder uses that folder directly. Selection checks access and saves a
bookmark immediately; there is no separate Confirm step.

`ProjectFolderSetup.swift` accepts the system local Files provider and rejects
app-owned containers and cloud/unknown providers. URLs must come from the picker;
never construct app-group UUIDs. It uses `.minimalBookmark` and
`NSFileCoordinator`, retaining security-scoped access while project databases
or assets may be open. Saved bookmarks retain their original locations, including
legacy parent bookmarks. Permission covers the selected directory and its
contents. Do not implement setup by exporting an empty directory through Save:
Files can replace an existing folder before the delegate callback runs.

New projects use `<library>/<sanitized-project-name>/project.db`, with `files/`
and `file-metadata/` beside the database. Preview and creation share the naming
rule: preserve Unicode/spaces, replace unsafe characters, trim dots/whitespace,
and limit names to 180 UTF-8 bytes. Empty names use `Untitled Project`; collisions
receive ` (2)`, ` (3)`, etc., ignoring case. Preview does not reserve a directory;
creation rechecks under file coordination and never merges into an existing one.

`ProjectStoragePaths.swift` resolves databases and assets only within the chosen
library. `.routevn-project.json` (`version: 1`, `id`) preserves project identity
across folder renames; the database still owns project information. Existing
id-named folders remain supported. Malformed identities are excluded without
blocking unrelated projects. A folder duplicated in Files carries the same ID.
When the Projects list showed one of those folders before (the JS sync sends
each listed `projectFilePath` with `listProjectFolders`), that folder keeps the
ID and the copies are ignored, untouched, until one is imported: importing a
copy gives it its own ID (see `docs/project-import.md`). Otherwise the ID is
ambiguous and never resolves to an arbitrary copy; neither folder is listed
until a copy is imported or removed. Failure to read the library itself remains
an error.

Old app-private projects are left untouched and are not discovered or migrated.
On iOS, Remove hides a project from the list without deleting its folder;
`iosRemovedProjectIds` preserves that choice across scans and restarts. Explicit
re-import restores the entry. Projects removed before this behavior was added
need to be removed once more.

The native shell supplies the device label independently of viewport size.
Setup, Config, and Projects show readable paths with plain `/` separators.
Projects omit `project.db`, stay on one line, and shorten earlier folders so the
project folder remains visible. Display paths never replace IDs or native paths.
The iOS Projects list keeps its header/footer outside an always-scrollable
container (`overflow-y: scroll`, `overscroll-behavior-y: contain`); native bounce
still needs physical-device validation.

Project metadata reads use `ProjectDatabaseReader` for import, listing, and
export. An exported WAL-mode `project.db` can have no `project.db-wal` after a
checkpoint. On the physical iPhone, a direct read-only metadata query then
failed with `SQLITE_CANTOPEN` while opening the absent WAL. When a direct read
fails with `SQLITE_CANTOPEN` or `SQLITE_READONLY`, the reader coordinates a
private temporary copy of the database and any WAL/rollback journal, then
reads that writable copy. It rebuilds the transient SHM index locally, preserves
committed WAL transactions, and cleans up the copy on success or failure.
Corrupt or missing databases still fail. Normal readable databases keep the
direct read path; import sources are never opened for writing.

Native regression check (disposable filesystem fixtures, including read-only
source folders and uncheckpointed WAL data):

```bash
swiftc -module-cache-path /tmp/routevn-folder-swift-cache ios/routevn/routevn/ProjectDatabaseReader.swift tests/ios/projectDatabaseReaderNative.swift -o /tmp/routevn-project-database-reader-tests
/tmp/routevn-project-database-reader-tests
```

### Export Destination

Web export and project export (**Export source**, a zip of the project; see
[Project Import](project-import.md#exporting-a-project-android-and-ios)) open the
native Files folder picker. `SaveFileDestinations.swift`
holds the exact security-scoped selection behind a temporary `routevn-save` URI,
builds locally, then publishes under file coordination. Cancellation creates no
download. Collision suffixes preserve existing exports, and staged/partial files
are cleaned on success or failure. Native ZIP streaming and JavaScript fallback
share this path; the result contains the actual saved filename, including any
suffix. Readable success messages do not rename files.

The shared `Documents/RouteVN Creator` folder is created only when a download
needs it. Startup creates only private app storage.
See Apple's [directory-access guidance](https://developer.apple.com/documentation/uikit/providing-access-to-directories).

### Android APK Export

Android APK export links the Rust static library from
`crates/routevn-exporter-ffi` through the generated
`ios/routevn/Frameworks/RouteVNExporterFFI.xcframework`. It is linked into the
app, without embedding a dynamic framework. Install Rust with rustup on the Mac,
then run:

```bash
bun run ios:rust
```

This requires a full Xcode installation with the iOS and Simulator SDKs. The
script installs missing `aarch64-apple-ios`, `aarch64-apple-ios-sim`, and
`x86_64-apple-ios` Rust targets, builds with the committed lockfile, combines
the simulator libraries with `lipo`, and creates the XCFramework. Set
`IOS_RUST_AUTO_INSTALL_TARGETS=0` to require targets to be installed beforehand.
Intermediate output lives in `.artifacts/ios-rust`; the XCFramework is ignored
by Git. Its deployment target follows the Xcode project's iOS deployment target.
`ios:build` and `ios:run` build it before invoking `xcodebuild`. For direct
`xcodebuild` or archive commands, run `ios:rust` first.

`build-ios-assets.js` copies `RouteVNPlayerTemplate.apk` and its JSON descriptor
from `src-tauri/assets/player-templates/android/` into the bundled
`web/player-templates/android/` folder. The template is inert data on iOS;
Rust reads it in place without loading or executing it.

The `getAndroidExportAvailability` and `exportAndroidApkToUri` bridge methods
run on the background bridge queue. Swift resolves project file IDs and MIME
types, passes local paths to Rust, verifies the APK's byte count, and publishes
it through the same `SaveFileDestinations` flow as ZIP export. Temporary APKs,
intermediate files, and partial copies are removed on success or failure.
Exporter failures preserve their error code and message. The iOS project
adapter exposes availability, the APK save picker, and export through the shared
mobile APK export adapter.

Progress reaches `window.__routeVNApkExportProgress` on the main thread as
JSON containing `exportId`, `phase`, `current`, `total`, and `elapsedMs`.
Concurrent native callbacks are synchronized, updates within a phase are limited
to one per 100 ms, and phase changes always pass through. JavaScript subscribes
for the active export and unsubscribes on success or failure.

Device verification is pending. On macOS, verify the device and both Simulator
architectures build and link. On a physical iPhone, verify availability, export
progress, cancellation, filename collisions, failure cleanup, and a large
project export. Check that the saved APK has the reported size and can be
opened by Android APK tooling.

### Windows Executable Export

Windows export makes the portable executable only; the installer needs NSIS
and stays on desktop. It uses the same Rust static library: the
`routevn-windows-export` crate is linked into `routevn-exporter-ffi`, so run
`bun run ios:rust` after changing it. `build-ios-assets.js` copies
`RouteVNPlayerTemplate.exe` from `src-tauri/assets/player-templates/windows/`
into the bundled `web/player-templates/windows/` folder. Like the APK template,
it is inert data that Rust reads in place.

`WindowsExecutableExport.swift` serves the `getWindowsExportAvailability` and
`exportWindowsExecutableToUri` bridge methods on the background bridge queue.
Swift resolves the project files and the Windows icon, passes local paths to
Rust with the chosen file name as the executable's original filename, verifies
the byte count, and publishes the file through `SaveFileDestinations`. The
export uses the APK export's error codes, progress callback, and cleanup.

### Audio Playback

The native WebView allows audio and video playback without a user gesture
(`mediaTypesRequiringUserActionForPlayback = []`, as Android does with
`setMediaPlaybackRequiresUserGesture(false)`). That was enough for audio on
iPadOS 26.4, but iPadOS 27 still rejects `play()` on the media-stream audio
element with `NotAllowedError` outside a gesture. WebKit lets an element start
on its own once it has started inside a gesture, so:

- Every graphics page shares one media element, because graphicsService
  requests audio whenever it starts: the scene editor and fullscreen preview,
  and also pages that never play sound, such as the transform and particle
  editors, Particles, and Layouts. Destroying the graphics runtime pauses the element instead of
  replacing it; it is replaced only after a failure other than
  `NotAllowedError`. A refused start, of the element or of the audio context,
  waits, and the next tap or key press (`pointerdown`, `pointerup`,
  `touchend`, `keydown`) starts both inside that gesture. A failure on that
  tap shows the preview audio alert.
- That tap starts silent media playback, which can pause another app's audio,
  as the immediate start did on iPadOS 26.4. Taps start nothing after the
  graphics runtime is destroyed. The transform and particle editors destroy it
  when they close, but Particles, Animations, the animation editor, and the
  audio effects editor never destroy it. After a
  refusal there, a tap still starts it after leaving the page, until another
  graphics page starts or closes.
- Opening a sound from the Sounds page or a BGM, sound effect, or voice action
  starts audio inside that tap, so the player can start on its own after
  loading. A refused start leaves the player paused, without an alert, and
  its play button starts it.

Other playback failures show an alert with the error details. Alerts raised in
the background wait until no global dialog is open.

On iOS 16.3, direct Web Audio can be silent under the Ring/Silent switch even
while playback advances. The iOS output adapter routes the gain node through a
`MediaStreamAudioDestinationNode` into an app-owned audio element, following
the [WebKit workaround](https://bugs.webkit.org/show_bug.cgi?id=251532).
Other platforms retain their direct output.

`audioOutput.js` pauses the media element **before** stopping its producer on
pause, stop, natural end, replacement loads, and close; reversing this order can
repeat buffered audio. Final release clears `srcObject`, stops tracks, and
removes the element. Late play/seek completions cannot restart cancelled playback
or replace a newer seek target. Failures leave the UI stopped and show an error.

`graphicsAudioOutput.js` connects the published `configureAudioRuntime` hook to
the same media output. It preserves native context methods and the mobile clock.
A zero-valued constant source keeps feeding the stream, also while it is paused
between previews, to avoid stale buffer repetition. Close the output before
destroying renderer sources. Media playback starts without blocking renderer initialization
on its promise; pending playback must not prevent rendering or closing a preview.

Android and iOS share `mobileAudioRuntime.js`. Audio runs only while both native
activity and document visibility are active. Backgrounding pauses the iOS media
element first, suspends contexts, and freezes the scene clock/timers. Returning
resumes previously playing tracks; explicitly paused, stopped, or closed tracks
stay silent. The iOS delegate also suspends WKWebView media while inactive.
Use packaged mode to test position preservation: a dev connection reconnect can
reload the watch-mode page.

### OGG Decoding

Older iOS rejects OGG in `decodeAudioData`; native support arrived in
[iOS 18.4](https://webkit.org/blog/16574/webkit-features-in-safari-18-4/).
Creator's upload waveform extraction and managed audio loaders use
`src/deps/clients/audioDecoder.js`; `route-graphics`' own fallback does not cover
these paths. Creator identifies OGG codecs from the first packet, even
when the picker supplies an unknown MIME type. For Vorbis, the bundled decoder
preserves the exact loop length by excluding trailing padding. Native decoding
on a copy of the upload remains a fallback. Opus uses the native decoder first
and the bundled decoder if native decoding fails. Real codec fixtures live in `tests/fixtures/audio/`.

The iOS 16 file picker has no MIME type for `.ogg` and reports such files as
`application/octet-stream`. Decoding is not the only consumer of that type: the
graphics service routes assets by MIME type, and an OGG sound stored with the
generic type used to reach the image loader and fail in `createImageBitmap`.
Audio uploads now reject files that do not decode and store the format
detected from the file bytes. A sound already stored with the generic type is
repaired when it is tapped on the Sounds page. See
[Audio Content Validation](upload-file-types.md#audio-content-validation).

### Scene Editor Keyboard And Navigation

Native app-window metrics select the layout: landscape windows at least 768
logical pixels wide use 60% lines / 40% preview; portrait and narrow windows
remain stacked. `getWindowMetrics` and `routevn:window-metrics` report bounds
independent of keyboard occlusion. Rotate by changing styles, preserving editor
and canvas instances. Visual viewport metrics separately fit the workspace above
the keyboard. See [Scene Editor](engineering.md#scene-editor) for the shared
iOS/Android contract.

`sceneEditorKeyboard.js` requests `focus({ preventScroll: true })` on bubbling
`mousedown`, after text-mode activation and before default tap focus. This keeps
the preview fixed without cancelling native caret placement. Opening a scene
must not focus the editor. Outside focus changes cancel pending caret recovery,
and blur invalidates queued callbacks so dismissal stays dismissed. Preserve
WebKit's native scroll gestures and keyboard observers; disabling them can
prevent the software keyboard from appearing. DOM focus alone does not prove
keyboard visibility.

After keyboard or Up/Down changes, reveal the caret inside the dialogue
scroller. On iOS 16, shadow selection may appear as a zero-sized range on `body`.
Try DOM geometry first, then the native `getCaretRect` fallback using public
[`UITextInput`](https://developer.apple.com/documentation/uikit/uitextinput/selectedtextrange)
and [`caretRect(for:)`](<https://developer.apple.com/documentation/uikit/uitextinput/caretrect(for:)>)
APIs. UIKit already converts the rectangle into WebView coordinates: apply only
the CSS-pixel scale, without adding visual viewport offsets again. Discard replies
after superseding keys, changed focus, later taps, dismissal, or teardown.

Native caret geometry also synchronizes the selected dialogue line when DOM
selection is hidden. Cross a section boundary only when consecutive native
measurements show a vertical arrow stayed on the same visual row at the edge.
Wrapped rows keep native movement. Test Down from Section 1 into line 5 of
Section 2, then Up: it must reach line 4 rather than Section 1.

The dialogue list's trailing spacer covers only the obscured bottom plus the
48px toolbar. Do not add the full keyboard height again after viewport resizing
or panning; that allows the final section to scroll entirely away. At maximum
scroll the final line and section heading remain visible.

Inline canvas navigation requires a matching primary press/release inside the
canvas. Outside releases and cancelled gestures cannot arm the fallback; the
later compatibility click must not advance twice. Non-pointer activation retains
its click path. Preview controls stay above the loading overlay so initialization
and asset loading can be dismissed.

The scene surface reserves `--rvn-mobile-overlay-top-inset` with the page's `bg`
color; action panels and constrained preview height include it. Portrait command
panels use `dvw` to align with the preview: iPad can retain a stale `vw` after
window changes, placing panels over the canvas. Keep the iOS tab bar mounted but
hidden while the keyboard is visible: recreating shadow roots
with the iOS 16 stylesheet polyfill can briefly show oversized, unstyled icons.
See [Lexical pointer selection](notes/lexical-pointer-selection.md) for older
WebKit caret placement, and the [VisualViewport example](https://developer.mozilla.org/en-US/docs/Web/API/VisualViewport#examples)
for layout versus visible viewport coordinates.

### iPad Width, Cropping, And Video

iPadOS 26.4 can retain a stale `100vw` width after resume while parent layout and
dynamic viewport units remain correct. iOS app content uses parent-relative
`100%`. Dialog sizing uses the published Rettangoli UI 1.22.1 fix from
[PR #477](https://github.com/yuusoft-org/rettangoli/pull/477), which prefers dynamic
viewport widths and guards calculations with `@supports` for legacy browsers.

The medium crop dialog scales its square surface to available width, up to
400px. Image geometry uses logical crop coordinates, remains clipped, and
preserves the selection/exported area during resizing, drag, and pinch.
Video previews fill and center within their stage with `object-fit: contain`.

Images and Videos offer Photo Library and Choose Files. Photos preserves accepted
formats, converts other images to JPEG/PNG, and converts MOV to MP4 when required.
Temporary sources/conversions are removed after import or failure. Access is
limited to selected items; other file types open Files directly.

iOS can leave detached blob videos at `HAVE_METADATA` despite `preload="auto"`
([WebKit limitation](https://bugs.webkit.org/show_bug.cgi?id=197608)). The iOS
`prepareIOSVideoForThumbnail` hook starts muted inline playback, then pauses
before sampling, with a five-second timeout. Timeout, rejection, and late play
completion all pause the element. Both extraction paths use the hook; other
platforms do not install it. The shell allows inline media, and preview videos
set `playsinline` to avoid a second native fullscreen player. Close controls
respect top/side/bottom safe areas; closing pauses the video before removal.

Route Graphics starts the videos of the scene editor canvas and Preview with
`video.play()` from a render, after debounces and awaits, never inside a tap.
The shell therefore must not require a user action for video: with
`mediaTypesRequiringUserActionForPlayback = .video`, WebKit rejected that call
with `NotAllowedError` and the video stayed on its first frame. Changing this
setting requires rebuilding and installing the native shell.

### Orientation

iPhone is portrait-only: `UISupportedInterfaceOrientations` in `Info.plist`
lists only portrait. iPad keeps every orientation under
`UISupportedInterfaceOrientations~ipad` and can use the touch landscape layout
(see [Layout Modes](engineering.md#layout-modes)).

### Status Bar Theme

The native status-bar foreground follows Config's theme independently of the
system theme. The iOS theme adapter sends `setStatusBarStyle` on saved-theme load
and changes: Dark, Black, and Catppuccin Mocha use light indicators; Light uses
dark indicators. The background remains the page's themed safe area. Changes
apply immediately once the native bridge is installed.

## Validation

The PR workflow runs lint and the web build. Browser and native checks below run
separately. Browser fixtures use isolated storage or disposable generated data;
they do not validate native Files permissions, keyboard animation, or audible
output. Unit checks should exclude ignored worktrees:

```bash
bunx vitest run tests/ios tests/vnPreview tests/sceneEditor tests/audioPlayer tests/resourcePages tests/squareImageCropper tests/web/audioDecoder.test.js --exclude '**/.artifacts/**' --maxWorkers=4
```

With `watch:ios` running, run the relevant browser script with `node`:

| Script                                                    | Regression coverage                                                                  |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `tests/ios/projectFolderSetup.browser.mjs`                | Setup dialog, cancellation/errors, Config Change Folder, Projects clicks/scrolling   |
| `tests/ios/projectCreation.browser.mjs`                   | Destination preview, sanitized names, stable typing                                  |
| `tests/ios/mobileNavigation.browser.mjs`                  | Menus without a loaded repository, backdrop dismissal                                |
| `tests/ios/appWidth.browser.mjs`                          | App and Projects width as containers resize                                          |
| `tests/ios/resourceGridDefaults.browser.mjs`              | Phone/tablet defaults and saved grid preferences                                     |
| `tests/ios/sceneCreation.browser.mjs`                     | Scene forms and canvas long press                                                    |
| `tests/ios/sceneCanvasNavigation.browser.mjs`             | Canvas/line synchronization and editor focus                                         |
| `tests/ios/sceneEditorNavigation.browser.mjs`             | Cross-section navigation with hidden DOM selection                                   |
| `tests/sceneEditor/canvasActivation.browser.mjs`          | Valid activation versus cancelled/outside releases                                   |
| `tests/sceneEditor/keyboardDismiss.browser.mjs`           | Focus transfer, dismissal, re-entry                                                  |
| `tests/sceneEditor/sceneEditorScroll.browser.mjs`         | Maximum scroll and portrait/landscape keyboard geometry                              |
| `tests/sceneEditor/windowLayout.browser.mjs`              | Editor/canvas preservation through rotation and split windows                        |
| `tests/ios/graphicsAudioOutput.browser.mjs`               | Real engine output, stop/end silence, lifecycle/cleanup                              |
| `tests/ios/scenePreview.browser.mjs`                      | Preview initialization while audio playback is pending                               |
| `tests/vnPreview/loadingClose.browser.mjs`                | Touch dismissal during initialization and asset loading                              |
| `tests/squareImageCropper/squareImageCropper.browser.mjs` | Resizing, gestures, stable selection, exported pixels                                |

Native filesystem checks use disposable fixtures on macOS and require access to
the host file coordination service:

```bash
swiftc -module-cache-path /tmp/routevn-range-swift-cache ios/routevn/routevn/ByteRangeResponse.swift tests/ios/byteRangeResponseNative.swift -o /tmp/routevn-byte-range-tests
/tmp/routevn-byte-range-tests
swiftc -module-cache-path /tmp/routevn-folder-swift-cache ios/routevn/routevn/ProjectFolderSetup.swift tests/ios/projectFolderSetupNative.swift -o /tmp/routevn-folder-native-tests
/tmp/routevn-folder-native-tests
swiftc -module-cache-path /tmp/routevn-folder-swift-cache ios/routevn/routevn/ProjectFolderSetup.swift ios/routevn/routevn/ProjectStoragePaths.swift ios/routevn/routevn/TempFolders.swift ios/routevn/routevn/CodedError.swift tests/ios/projectStoragePathsNative.swift -o /tmp/routevn-storage-native-tests
/tmp/routevn-storage-native-tests
swiftc -module-cache-path /tmp/routevn-folder-swift-cache ios/routevn/routevn/ProjectIdentityRewrite.swift tests/ios/projectIdentityRewriteNative.swift -lsqlite3 -o /tmp/routevn-identity-rewrite-tests
/tmp/routevn-identity-rewrite-tests
swiftc -module-cache-path /tmp/routevn-export-swift-cache ios/routevn/routevn/SaveFileDestinations.swift tests/ios/saveFileDestinationsNative.swift -o /tmp/routevn-save-destinations-tests
/tmp/routevn-save-destinations-tests
swiftc -module-cache-path /tmp/routevn-device-id-swift-cache ios/routevn/routevn/NativeDeviceIdReader.swift tests/ios/nativeDeviceIdReaderNative.swift -lsqlite3 -o /tmp/routevn-device-id-tests
/tmp/routevn-device-id-tests
swiftc -module-cache-path /tmp/routevn-renderer-loss-swift-cache ios/routevn/routevn/RendererLossGuard.swift tests/ios/rendererLossGuardNative.swift -o /tmp/routevn-renderer-loss-tests
/tmp/routevn-renderer-loss-tests
swiftc -module-cache-path /tmp/routevn-publisher-swift-cache ios/routevn/routevn/PublisherUpload.swift ios/routevn/routevn/ZipStreamWriter.swift ios/routevn/routevn/TransferProgress.swift ios/routevn/routevn/CodedError.swift tests/ios/publisherUploadNative.swift -o /tmp/routevn-publisher-upload-tests
/tmp/routevn-publisher-upload-tests
```

The project zip check needs ZIPFoundation, built here from the package checkout
an iOS build leaves in `ios/routevn/build/SourcePackages`:

```bash
mkdir -p /tmp/routevn-zip
swiftc -module-cache-path /tmp/routevn-zip-swift-cache -parse-as-library -emit-library -emit-module -module-name ZIPFoundation -emit-module-path /tmp/routevn-zip/ZIPFoundation.swiftmodule ios/routevn/build/SourcePackages/checkouts/ZIPFoundation/Sources/ZIPFoundation/*.swift -o /tmp/routevn-zip/libZIPFoundation.dylib
swiftc -module-cache-path /tmp/routevn-zip-swift-cache -I /tmp/routevn-zip -L /tmp/routevn-zip -lZIPFoundation -Xlinker -rpath -Xlinker /tmp/routevn-zip ios/routevn/routevn/ProjectExportZip.swift ios/routevn/routevn/SaveFileDestinations.swift ios/routevn/routevn/ImportArchive.swift ios/routevn/routevn/TempFolders.swift ios/routevn/routevn/TransferProgress.swift ios/routevn/routevn/CodedError.swift tests/ios/projectExportZipNative.swift -o /tmp/routevn-zip/project-export-zip-tests
/tmp/routevn-zip/project-export-zip-tests
```

Use a physical device for these final checks:

- Select/reconnect a library, cancel a replacement selection, create a project,
  restart, and rename its folder in Files. Removing the list entry must persist
  without deleting files; explicit re-import restores it. Duplicate a project
  folder in Files: the original must stay listed. Import the copy: both
  projects must be listed and open.
- Export into a chosen folder, cancel, and repeat an export with the same name.
  Existing files must survive and the reported ZIP must open.
- Play, seek, stop, switch tracks, close previews, and background/resume with the
  Ring/Silent switch both on and off. Verify MP3 and both OGG fixture codecs.
- Upload a gallery video; processing must finish without native fullscreen.
  Close a loading preview, drag/pinch the cropper, and verify its exported crop.
- Open a scene with a video in the editor canvas and in Preview; the video must
  play without a tap.
- Open/type/dismiss the software keyboard, move across sections, and scroll to
  both ends. The preview stays at the safe-area top and the caret stays visible.
- Rotate/resize the iPad and background/resume; content fills its container,
  menus remain usable, and editor/canvas instances survive. Check theme changes
  and restart with readable status-bar indicators.

Physical XCTest with Xcode 26.6 and the iOS 16 test phone returned `Logic Testing
Unavailable` despite successful build/signing. Use Safari Inspector plus device
screenshots and actual interaction for keyboard validation; focused DOM state
and browser passes alone do not establish that the native keyboard appeared.
