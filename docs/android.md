# Android Development

RouteVN Creator's Android app is a native Android WebView shell around the web
build. It does not use Tauri mobile.

The Android app lives in `android/routevn` and loads the Android frontend bundle
built from `src/setup.android.js`.

## Version Pins

The Android project should stay on the newest stable Android toolchain versions
we have adopted in Gradle. Update this section in the same PR when changing
Gradle pins.

- Android Gradle Plugin: `9.2.1`
- Gradle wrapper: `9.4.1`
- Java language level: `17`
- `compileSdk`: `37`
- `targetSdk`: `37`
- `minSdk`: `24`
- Build tools: `37.0.0`
- NDK: `29.0.14206865`
- AndroidX Core: `1.19.0`
- AndroidX Core Splashscreen: `1.2.0`
- AndroidX WebKit: `1.17.0`

## Local Setup

Install:

- Android Studio, or Android command line tools.
- JDK 17.
- Android SDK platform `android-37`.
- Android SDK build tools `37.0.0`.
- Android SDK platform tools.
- Android NDK `29.0.14206865`.

Recommended shell environment:

```bash
export ANDROID_HOME="$HOME/Android/Sdk"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export ANDROID_NDK_HOME="$ANDROID_HOME/ndk/29.0.14206865"
export JAVA_HOME=$(/usr/libexec/java_home -v 17)
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
```

If Gradle cannot find the SDK, create `android/routevn/local.properties`:

```properties
sdk.dir=/Users/<user>/Android/Sdk
```

`local.properties` is local-only and must not be committed.

## Endpoint Configuration

`static/public/android-env.js` defines Android runtime endpoints through
`window.env`:

- `ROUTEVN_API_ENDPOINT`

Committed defaults intentionally use `example.invalid` placeholders. Configure a
real API endpoint outside committed source for private local, staging, or release
builds.

Remote collaboration is disabled in Android setup for now. Android still uses
the project service's local command session and native SQLite-backed storage.

## Project Layout

- `src/setup.android.js`: Android runtime entrypoint.
- `src/deps/clients/android/`: low-level Android client adapters.
- `src/deps/services/android/`: Android service adapter composition.
- `static/android/index.html`: Android asset HTML template.
- `scripts/build-android-assets.js`: copies `_site` output into Android assets.
- `android/routevn`: native Android project.
- `android/routevn/app/src/main/java/com/routevn/creator/MainActivity.java`:
  native WebView shell and JavaScript bridge.

Release builds load packaged assets through `WebViewAssetLoader` at:

```text
https://appassets.androidplatform.net/web/index.html
```

This gives the local bundle an HTTPS origin while serving packaged app files.

### Startup Splash

The native shell uses AndroidX Core Splashscreen with the default exit behavior.
The splash is dismissed as soon as the frontend sends `markSplashReady` and the
system bar insets have been applied. There is no minimum display duration.

A single five-second fallback is scheduled at activity creation so a missing
readiness signal does not hold the splash indefinitely. Dismissing the splash
or destroying the activity cancels the fallback.

### Edge-to-edge And Insets

The native window uses `WindowCompat.enableEdgeToEdge()` on every supported
Android version. The black root view draws behind transparent system bars, with
light system-bar icons. Do not restore app-owned `setStatusBarColor`,
`setNavigationBarColor`, or their theme attributes; these APIs are deprecated.

The root view applies the union of system-bar and display-cutout insets as
padding, including side cutouts in landscape. It subtracts that padding from
the insets dispatched to the WebView, so web safe-area CSS does not apply it a
second time. On Android 11 and later the keyboard (IME) inset is passed through
unreduced: Chromium measures it from the window bottom and intersects it with
the WebView's own bounds, so subtracting the navigation bar from it would count
that bar twice and leave the visual viewport extending behind the keyboard
(the scene editor toolbar ended up partly covered). The Activity uses
`adjustResize`, and frontend visual-viewport/keyboard handling remains
responsible for keeping editing controls above the keyboard. Native window
metrics continue to exclude system bars and cutouts, independently of keyboard
visibility.

Run the native inset regression tests with
`./gradlew :app:testDebugUnitTest --tests com.routevn.creator.WindowInsetsTest`
from `android/routevn`. They cover Android 9, 13, and 15, including the Android 9
cutout-consumption fallback and preserving keyboard insets for the WebView.

Validate portrait and landscape, gesture and three-button navigation, cutouts,
and keyboard-open dialogs on both pre-Android-15 and Android-15+ devices. Google
Play's warning status must be checked against the newly uploaded release bundle;
updating source does not change findings attached to an older release.

### Orientation

Phones are portrait-only; tablets rotate freely and can use the touch landscape
layout (see [Layout Modes](engineering.md#layout-modes)). `MainActivity`
requests portrait while the display's smallest width is below 600dp and
re-checks on every configuration change, so unfolding a foldable unlocks it and
folding locks it again. It measures the display rather than the app window, so
split screen on a tablet does not lock it.

Do not lock orientation in the manifest: Android 15 and earlier would apply the
lock to tablets as well. With target API 37, Android 16 and later ignore
orientation requests on displays whose smallest width is at least 600dp, so the
runtime lock only affects phones there.

Run `./gradlew :app:testDebugUnitTest --tests com.routevn.creator.PhonePortraitLockTest`
from `android/routevn` to cover phones, tablets, and folding on Android 9 and 15.

## Build And Install

### Android JS Watch Mode

Debug Android builds use packaged assets by default, just like release builds.
The local Android dev server is an explicit launch-time opt-in:

```text
http://127.0.0.1:3001/android/dev.html
```

Install the debug app once after native Android changes:

```bash
bun run android:install
```

Then run the Android frontend watch server:

```bash
bun run watch:android
```

`watch:android` prepares `_site`, reverses TCP 3001 for the frontend and TCP
8787 for the local update mock when a device is connected, and starts
`rtgl fe watch` with `src/setup.android.js`. It writes `_site/android/dev.html`
from `static/android/index.html`, adding the local API's origin to
`connect-src`, so the dev page can call a locally running API; the packaged
`index.html` keeps its Content Security Policy.
After the server is ready, launch the installed debug app with the explicit
development extra:

```bash
adb shell am start -S -n com.routevn.creator/.MainActivity \
  --ez routevnUseDevServer true
```

JS, YAML view, store, handler, i18n, and setup changes are then served from the
dev server. A normal launcher start does not set this extra and uses packaged
JavaScript instead.

During development, refresh the connected test device after each completed app
change and verify that it loaded the updated dev-server content. Reuse an
existing watch session. Frontend changes need a refresh, while native changes
require rebuilding and installing the APK. If the device is disconnected,
report that the refresh is pending.

If multiple Android devices are connected, set `ANDROID_SERIAL` before running
the watch command:

```bash
ANDROID_SERIAL=<device-serial> bun run watch:android
```

Release builds always load packaged assets through `WebViewAssetLoader`.

### Native Shell And Packaged Assets

Build Android web assets:

```bash
bun run build:android
```

Build the debug APK. Debug builds use these packaged assets unless explicitly
launched with the development intent extra described above:

```bash
cd android/routevn
./gradlew :app:assembleDebug
```

Install the debug APK on a connected device or emulator:

```bash
adb install -r android/routevn/app/build/outputs/apk/debug/app-debug.apk
```

Or use the combined script:

```bash
bun run android:install
```

Build a release app bundle to validate packaged web assets:

```bash
bun run android:bundle
```

### Android Updates

`android:bundle` sets `-ProutevnDistribution=google-play`. Other Gradle builds
default to `direct`. To build a Play APK explicitly, use
`./gradlew :app:assembleRelease -ProutevnDistribution=google-play`. Keep
increasing Android `versionCode` for each published release.

The RouteVN update API is the sole source of update availability and release
metadata. The native shell supplies the installed version, build, architecture,
distribution, and device facts through `getAppUpdateDeviceInfo`. JavaScript
checks the API, validates its response, and offers the returned update. It does
not query the Google Play In-App Updates API or inspect the installing package.

For a Google Play release, accepting the update opens the validated HTTPS Play
Store URL from the API response. The Play Store handles download and
installation after the user leaves the app. An API offer can precede Play's
availability for a particular account or device; validate Play delivery
separately before publishing the release.

Android and direct desktop builds share `automaticUpdateChecks.js`: check at
startup, then poll every ten minutes and check again once more than two hours
have elapsed. About exposes **Check for Updates**. Android skips background
checks without advancing the last-check timestamp. Automatic check failures
remain silent; manual checks show feedback.

Use `./gradlew :app:installDebug -ProutevnDistribution=google-play` from
`android/routevn`, then run the local RouteVN API on port 8787 and the Android dev server to
validate API check and prompt behavior. The usual direct debug build
(`android:install`) also checks the local API at startup, so reverse its port
with `adb reverse tcp:8787 tcp:8787` or expect a silent failed check and an
error on a manual check. Test the returned Play Store or download URL on a
device, then validate the released app's installation through Play separately.
Run `bun run test:updates`
for update-flow coverage.

## Release Signing

For release signing, provide these environment variables before running the
bundle command:

```bash
export ANDROID_KEYSTORE_PATH=/path/to/upload-keystore.jks
export ANDROID_KEYSTORE_PASSWORD=...
export ANDROID_KEY_ALIAS=...
export ANDROID_KEY_PASSWORD=...
```

`ANDROID_KEY_PASSWORD` defaults to `ANDROID_KEYSTORE_PASSWORD` when omitted.

If signing variables are not present, Gradle can still build an unsigned release
artifact for local inspection.

## Native Adapters

Android uses native adapters instead of Tauri mobile APIs.

- Router: `src/deps/clients/android/router.js`
- SQLite: `src/deps/clients/android/sqlite.js`
- File picker: `src/deps/clients/android/filePicker.js`
- Project services: `src/deps/services/android/`

The native bridge in `MainActivity.java` handles:

- route back-state updates and Android back dispatch
- external URL opening
- named global app-database operations
- project-only SQLite open/query/exec/close
- project file read/write/metadata
- download writes
- Android gallery and document picker results

Image/video-only uploads first show the app's JS `showFormDialog`, with Gallery
and File picker buttons in a vertical layout. The chosen `source` is passed to
the native file-picker bridge. Native code only launches the selected OS picker;
it must not provide the app's source-choice UI. Gallery uses the Photo Picker on
supported Android 13+ devices for single MIME filters, preserving exact types
such as `image/png` and `video/mp4`. Restricted MIME lists use `ACTION_GET_CONTENT`
with `EXTRA_MIME_TYPES`, preferring installed gallery apps. Older devices retain
exact single-type filters through `ACTION_PICK`. File picker uses
`ACTION_OPEN_DOCUMENT`. Mixed requests (such as a
spritesheet PNG plus JSON) go directly to the file picker. Both sources share
the existing result import and cancellation flow.

A picker is another app's screen, so while it is open Android may end the page's
renderer, the activity, or the whole process, and still delivers the result
afterwards. To carry on:

- Each picker request sends a `context` with the open routes and the caller's
  `resume` data. `PickerRequests.java` keeps it, and the answer until a page
  confirms it, in the activity's saved instance state. A renderer can be gone
  before Android reports it, so sending the answer is not enough. A request
  still unanswered once the activity stays resumed is dropped, because Android
  delivers answers before that. Request IDs are unique across pages. Picked files are copied at once, because the access
  Android grants to them can end with the activity.
- At startup `setup.android.js` calls `takeInterruptedPick`, which returns a pick
  only once, and starts the router at the routes the picker was opened from.
- The page takes the pick with `appService.takeInterruptedPick(type)` while it
  mounts and passes it to the picker call as `interruptedPick`, which returns
  the answer without opening a picker. It gets the pick only if the type matches
  and the open route is the one the pick was made at, so files cannot reach
  another project. Uploads on Images, Sounds, Videos, Fonts and character sprites
  do this through `src/internal/ui/resourcePages/interruptedUpload.js`, and so
  does project import from a folder or zip.
- Other picks belong to something that is gone, such as an open dialog or an
  export. Once the page is open the app drops them and asks the user to choose
  again, or says nothing if the picker was cancelled. An empty file created for
  an export is removed; an existing file the user chose to replace is kept.

To check this on a device, open a picker and run
`adb shell am kill <application id>`, then pick a file.

### Android APK Export

The Creator exports unsigned Android APKs on device (see
`docs/platform/15-android-player-export.md`). `bun run build:android` copies
the committed player template from `src-tauri/assets/player-templates/android/`
into the app assets under `player-templates/android/`. On first use, and after
an update that changes the template, `MainActivity` copies the template and its
descriptor to `noBackupFilesDir/player-templates/android/`, because the
exporter reads the template by path.

- `getAndroidExportAvailability` reports whether this build has a template the
  exporter accepts.
- `exportAndroidApkToUri` runs `NativeExporter.exportAndroidApk` (the
  `routevn_exporter_jni` library) on its own executor, writes the APK under
  `cacheDir/distribution-exports/apk-<exportId>/`, copies it to the Storage
  Access Framework destination, checks the saved size, and removes the work
  folder. A failed export deletes the destination document it created.
- Progress reaches JavaScript through
  `window.__routeVNApkExportProgress({ exportId, phase, current, total,
elapsedMs })`, at most every 100 ms except for phase changes.

### Windows Executable Export

The Creator also exports portable Windows executables on device. The Windows
installer is desktop-only, because building it needs NSIS. `bun run
build:android` copies `RouteVNPlayerTemplate.exe` from
`src-tauri/assets/player-templates/windows/` into the app assets under
`player-templates/windows/`. On first use after an install or update of the
app, `MainActivity` copies it to `noBackupFilesDir/player-templates/windows/`
and records the app's update time next to it, because the exporter reads the
template by path.

- `getWindowsExportAvailability` reports whether this build has a template the
  exporter accepts. The Versions page offers the Windows export only when it
  does. Platform Details always shows the Windows tab on mobile.
- `exportWindowsExecutableToUri` runs `NativeExporter.exportWindowsExecutable`
  (the `routevn-windows-export` crate, linked into `routevn_exporter_jni`) on
  the APK export executor. It checks for free space first, stamps the icon and
  version resources, streams the encrypted game data after the template, writes
  under `cacheDir/distribution-exports/exe-<exportId>/`, copies the file to
  the Storage Access Framework destination, checks the saved size, and removes
  the work folder. The executable records the destination's display name as
  its original filename. A failed export deletes the destination document it
  created.
- The save picker asks for `application/octet-stream`, so the document keeps
  its `.exe` name.
- Progress uses the same `window.__routeVNApkExportProgress` callback as APK
  export.

## Private Storage Layout

The global app database uses Android's standard database directory, while every
project is one self-contained directory under the app-private files directory:

This is RouteVN Creator's first supported Android storage layout. No released
Android build used another storage root, so there is no upgrade migration.

```text
databases/app.db

files/projects/<projectId>/
  project.db
  project.db-wal
  project.db-shm
  files/<fileId>
  file-metadata/<fileId>.mime
```

`databases/` and `files/` in this diagram are Android backup domains, not
sibling directories returned by the same API. `app.db` is resolved with
`getDatabasePath("app.db")`; project roots are resolved below `getFilesDir()`.

The native database contract remains deliberately narrow:

- the global `app.db` is accessed only through named key/value and event
  operations
- the raw SQLite bridge accepts only
  `projects/<projectId>/project.db`, one statement per request, and the query,
  schema, transaction, and write statement classes used by the project store
- all other database paths and statement classes are rejected

Project discovery requires both `project.db` and `files/`, so incomplete
directories are not listed as valid projects.

Project files are stored in app-private storage and served back through
`/android-files/`. For media assets, Android returns typed URLs such as:

```text
/android-files/projects/<projectId>/typed-files/<fileId>/asset.png
```

The typed filename lets Pixi choose the right image/video parser while the
native handler maps the request back to the extensionless stored project file.
The file handler accepts only project-asset and picker-file routes; database,
WAL, metadata, staging, and unrelated private paths are not served.

The Sounds player streams project MP3 previews from the typed file URL using
a media element. This lets WebView seek with byte ranges and avoids decoding
a whole recording into a Web Audio buffer. The player pauses when the app is
hidden and resumes only if playback was active. Other formats, including Ogg
with its decoder fallback, and scene playback keep their existing audio paths.

## WebView Security Boundary

The WebView does not use `addJavascriptInterface`. Native operations are
provided through AndroidX `addWebMessageListener` with a versioned asynchronous
request protocol. The native listener accepts only main-frame messages from:

- `https://appassets.androidplatform.net` in every build
- `http://127.0.0.1:3001` only when a debug build is explicitly launched with
  `routevnUseDevServer=true`

There is no wildcard-origin or compatibility fallback. A WebView without the
origin-scoped message-listener feature fails closed instead of exposing a less
safe bridge.

The Android document uses a restrictive Content Security Policy: scripts must
come from the document origin, frames and objects are disabled, and inline
scripts are not permitted. `connect-src` permits `blob:` and `data:` so the
graphics renderer can fetch local project images and initialize its image
decoder. Internal-file CORS responses name the one expected origin for the build.
Direct `file://` and `content://` access, automatic JavaScript windows, and
third-party cookies are disabled.

Authentication and refresh tokens are removed from the serialized
`userConfig` value before `app.db` is written. The opaque session JSON is
encrypted with an AES-GCM key generated in Android Keystore; only ciphertext is
stored in the excluded `auth-secrets` preferences file. The session is merged
back into the in-memory config only when the app reads its named global state.

## Minimum WebView Version

The app also requires WebView (Chromium) 111 or newer, set by
`MIN_WEBVIEW_MAJOR_VERSION` in `MainActivity`. The theme colours in
`static/public/theme.css` use `oklch()`, and the Rettangoli UI uses
`color-mix()`; both arrive in Chromium 111. On an older WebView the page loads,
but every themed background is transparent and the text falls back to black,
so the app shows a black screen.

A WebView below the minimum, or without the message-listener feature, gets the
native "needs a newer Android System WebView" screen instead of the app. If the
version cannot be read, only the feature check applies.

Raise the minimum when the web app starts using a newer CSS or JavaScript
feature. Android 7 cannot update past Chromium 119 and Android 8 and 9 stop at
Chromium 138, so a minimum above 119 also means raising `minSdk`.

## Backup And Device Transfer

`android:allowBackup` is enabled as the master switch, but RouteVN does not use
Android Auto Backup for cloud project recovery. Projects commonly contain media
and can exceed Auto Backup's 25 MB per-app cloud quota.

The configured policy is:

- cloud backup contains no current RouteVN app data
- Android 12+ device-to-device transfer includes only the complete `projects/`
  root
- Android 9–11 includes `projects/` only when the backup transport declares a
  device-to-device transfer
- Android 7–8 backs up no RouteVN app data because those versions cannot apply
  the device-to-device-only condition
- the global `app.db` and Keystore-encrypted authentication secret are never
  backed up or transferred
- picker files, staging files, preferences, and other private files are not
  backed up or transferred

The [Android project backup system](android-backup.md) copies changed projects
to a user-selected local folder about 30 seconds after edits stop, and at least
every 3 minutes while editing continues. Native code schedules and runs every
backup on its own thread, starting no earlier than five seconds after the splash
screen hides, so backups never hold up startup, setup or navigation. When the app
leaves the screen, a background job (expedited on Android 12 and later) keeps the
process running for due backups, including the editor's last save, within the
time Android allows jobs; a long media copy that outlasts it continues when
Android runs the job again or on the next launch. It shows no notification, and
the app declares no foreground service.
Setup is skippable with an uninstall/data-loss warning. Projects and Settings
show backup status; Projects provides folder changes, and Settings shows the
selected project's backup folder, last backup time and **Back up now**.
Backups reserve 1 GB of free space and retain a previous database for recovery.
Manual export remains available. Device transfer is a convenience, not the
user's only backup. Real-device backup validation is still required before release.

## Android Back

Native back calls `window.routeVNNativeBack()`, created by
`src/deps/clients/nativeBack.js`. Each press closes one open overlay, as Escape
does on desktop, before it navigates. The web app handles back in this order:

1. Close the topmost modal dialog, popover, or menu. These open in the
   browser's top layer, whose order is not document order, so
   `src/primitives/nativeBackOverlays.js` records the order modal dialogs open
   in. Back fires the dialog's `cancel` event, which Rettangoli turns into the
   `close` event its owner already handles.
2. Dispatch `app.nativeBack` so mounted overlays outside the top layer can
   consume the event. An open `rvn-vn-preview` closes the preview this way.
3. Tap the last visible control marked `data-native-back="true"`. Sheets and
   full-page panels mark the control that closes them: the `rvn-mobile-sheet`
   overlay and the resource pages' file explorer close button. The project
   export overlay is marked so Back does nothing while a project exports.
4. If nothing is open, the Android router goes back.
5. In a project with nothing behind it in the router stack, Back opens the
   Projects list through `appService.backToProjects()`, as the project page's
   Back to Projects does.
6. Otherwise the web app returns false, and the Activity moves to the
   background.

A dialog that ignores its `close` event, such as a progress dialog, keeps Back
from navigating while it is open.

## Debugging

The native touch Scene Editor uses lines on the left (60%) and preview on the
right (40%) when the app window is at least 768 dp wide and wider than tall.
Narrow and portrait windows retain the stacked layout. `getWindowMetrics` and
`routevn:window-metrics` report app-window dimensions independently of keyboard
resizing: WindowMetrics minus system-bar/display-cutout insets on Android 11+,
and configuration dp dimensions on older versions. Visual viewport/keyboard
metrics separately fit the workspace above the keyboard toolbar. Rebuild the
shell for the new bridge method; see `docs/engineering.md` for shared behavior
and browser regressions.

Clear and inspect Android logs:

```bash
adb logcat -c
adb logcat -s RouteVNAndroid chromium AndroidRuntime
```

Launch the app:

```bash
adb shell am start -n com.routevn.creator/.MainActivity
```

Find the app process:

```bash
adb shell pidof com.routevn.creator
```

Forward the WebView DevTools socket:

```bash
adb forward tcp:9229 localabstract:webview_devtools_remote_<pid>
```

Then open:

```text
http://127.0.0.1:9229/json/list
```

Useful symptoms:

- Black VN preview or scene editor canvas usually means asset loading failed.
  Check for Pixi warnings about unparseable URLs or missing cache entries.
- Broken uploaded images usually means file MIME metadata or `/android-files/`
  serving is wrong.
- Silent upload failure should be debugged through the Android file picker
  bridge and user-facing upload toasts.

## Lessons Learned

Android WebView bugs should be validated on a real Android WebView whenever the
behavior is user-visible. Desktop browser and Tauri checks are useful, but they
can miss Android-specific parser, layout, asset, and bridge behavior.

### Build And Blank Screens

- During Android JS watch mode, JS, YAML view, store, handler, i18n, and setup
  changes should refresh from `http://127.0.0.1:3001/android/dev.html`
  without reinstalling the APK.
- For packaged-asset validation, build a release bundle with `bun run
android:bundle`. A native release build without rebuilding Android web assets
  can package stale JavaScript.
- If an explicitly dev-server-launched app shows a WebView network error,
  confirm `bun run watch:android` is running and
  `adb reverse tcp:3001 tcp:3001` is active for the device.
- Android builds must use the local `rtgl` dev dependency through
  `scripts/build.sh`, not a globally installed `rtgl` CLI. The local build
  preserves the repo's `rettangoli.config.yaml` options, including `i18n`.
- If the app shell loads but the page is blank, check `adb logcat` first. Recent
  blank screens were caused by frontend render errors such as missing i18n
  catalogs or Rettangoli parser failures, not native Activity failures.
- The Android build log should show `Building frontend bundle with
src/setup.android.js` and include the configured `i18n` block. If it does not,
  the APK may not match the web bundle contract expected by the app.

### WebView Validation

- Use WebView DevTools through `adb forward` to inspect the actual Android DOM,
  scroll geometry, and console state.
- Prefer measuring layout facts over eyeballing: `clientHeight`,
  `scrollHeight`, `scrollTop`, item rects, and spacer rects reveal whether a
  view has real scroll range or only visual-looking space.
- For mobile resource pages, validate the user path through the bottom tab and
  action sheet. Direct route navigation can miss action-sheet timing and mounted
  mobile layout state.

### Dialogue Form Drafts During Keyboard Resize

Opening the Android keyboard resizes the WebView and can update the Scene Editor's
temporary dialogue preview. On a line without an authored dialogue action, the
`dialogue` prop can change from a layout and mode to include
`character: { name: "" }` and `persistCharacter: false`. That prop change still
belongs to the same selected line. Reinitializing the Dialogue Box form from it
turns an unsaved **Custom name: Yes** back to **No** because an empty character
name is interpreted as no custom name. The Speaker Name input is then removed,
which closes the keyboard.

`rvn-system-actions` passes `selectedLineId` and the line's authored dialogue
to `rvn-command-line-dialogue-box`. The dialogue box keeps its local form draft
through temporary preview changes. It reloads the form when the selected line
changes or a collaborator changes that line's authored dialogue. For a
regression check, open Dialogue Box on a line without a dialogue action, choose
**Custom name: Yes**, and tap Speaker Name once. Confirm that Yes remains
selected, the input stays mounted, and the keyboard stays open.
Check a normal launcher start after rebuilding and installing the debug APK;
normal debug launches use packaged frontend assets.

### Performance

The working goal for mobile navigation is under 500 ms from user action to a
painted first useful page. Treat that as an end-to-end budget, not only a
JavaScript function budget.

Measure on the large/current project, not only a tiny fixture project. Small
projects can hide store/view construction costs, resource-tree size effects, and
asset-heavy page behavior.

Keep navigation timing logs at concrete boundaries while investigating:

- interaction received
- bottom action-sheet render start/end
- route subscription received
- route transition start
- route initial render start/end
- project-entry refresh start/end
- repository ensure start/end
- route final render start/end
- route transition complete
- paint `requestAnimationFrame` 1 and 2

Use the bottom-left tab and action-sheet path for resource pages when measuring
touch navigation. Direct route navigation can miss the action-sheet work and the
same mounted mobile state users actually exercise.

Recent useful reference numbers from the older Android device on the large
project:

- action sheet open: about 40-60 ms
- sounds initial render: about 350 ms
- repository ensure when already opened: about 25 ms
- sounds route transition complete: about 385 ms
- sounds second paint frame: about 397 ms
- transforms route transition complete: about 200 ms

These numbers are not permanent targets; they are a sanity baseline. If a page
is above 500 ms, first identify which boundary regressed. If route timing is
under 500 ms but the page still feels delayed, inspect input-to-click latency,
action-sheet close timing, and first paint timing rather than only page render.

What we learned:

- Do not assume the slow part is visible media decoding. Characters had very
  little UI but still felt slow, which showed shared route/render work needed
  measurement too.
- Delaying lazy media hydration alone does not fix first render if placeholder
  and card tree construction are still expensive.
- Rendering empty space first makes layout drift worse and can feel slower even
  when JavaScript work is reduced. Progressive rendering should reserve stable
  card space with placeholders.
- Placeholder layout must have fixed dimensions that match the hydrated cards.
  Otherwise the page jumps after hydration and scroll measurements become
  misleading.
- Lazy image cards and lazy sound waveforms help only after the first render
  cost is separated from asset hydration cost. Keep those concerns measured
  separately.
- Per-folder blank reservation is wrong. It increases scroll height under every
  group and makes the resource grid look broken. Use real placeholders for
  items and a single trailing scroll spacer for bottom affordance.
- If small and large pages are both slow, look at app-level route orchestration,
  repository ensure, store selectors, and WebView rendering before changing
  resource-specific lazy-load delays again.

Android bridge work:

- Synchronous Android bridge calls are more expensive than equivalent in-memory
  web/Tauri paths. They block the WebView main thread while the native side
  responds.
- Avoid repeated per-item bridge or file metadata calls during page render.
  Cache, batch, or precompute file metadata at repository/page setup boundaries.
- Do not clone or read full repository state per asset. A per-file metadata
  lookup must use a lightweight selector or an adapter-specific fast path.
- Keep bridge work out of the first render when the UI can safely hydrate later.
  First render should build the stable shell and placeholders; expensive media
  previews can hydrate after paint.
- If Android has a synchronous metadata problem but web/Tauri does not, check
  whether web/Tauri are using in-memory metadata while Android crosses the
  native bridge.

When adding a performance optimization, record before/after numbers from the
same device, same project, and same navigation path. Otherwise it is easy to
"fix" a small-project path while leaving the real Android path unchanged.

### Resource Page Layout

- Bottom scroll affordance should be a single trailing spacer at the end of the
  scroll content, not per-folder `min-height` and not extra blank space below
  every grid group.
- `padding-bottom` on a custom scroll element is less reliable for Android
  WebView scroll range than an explicit trailing child inside the scroll
  content.
- For resource trailing spacers, use Rettangoli's `h` attribute and quote
  dynamic values:

  ```yaml
  - 'rtgl-view w=f h="${scrollBottomPadding}" style="flex-shrink: 0;"': null
  ```

  An unquoted value such as `h=${scrollBottomPadding}` can expand to
  `h=calc(96px + env(safe-area-inset-bottom))`, which the Rettangoli selector
  parser treats as invalid separate tokens.

- A `style="height: ${scrollBottomPadding};"` spacer can collapse in some
  nested resource scroll layouts. The `h` attribute path matches established
  app spacer usage and produced a real measured `96px` spacer on Android.
- Avoid passing optional dynamic padding props as `undefined` through a view
  binding when the mobile branch should use the component default. Prefer
  omitting the prop in the mobile branch and passing a static desktop value such
  as `scroll-bottom-padding=32vh` in the desktop branch.
- Normalize optional component props defensively when they can cross a view
  binding boundary. In practice, omitted values may arrive as `"undefined"` in
  some generated paths, so shared resolvers should treat that as absent when the
  prop is optional.

## Generated Files

Do not commit local Android outputs. The root `.gitignore` covers:

- `android/routevn/.gradle`
- `android/routevn/build`
- `android/routevn/app/build`
- `android/routevn/app/src/main/assets`
- `android/routevn/local.properties`
- Android Studio metadata
- NDK intermediates
- debug/release output folders
- keystore files

`android/routevn/app/src/main/assets` is generated by `bun run build:android`.
It is required for local APK builds but should remain untracked.
