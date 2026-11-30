# 13 macOS Player Export

Date baseline: July 15, 2026.

Status: implemented. Apple-silicon export, archive, launch, and persistence
acceptance passes locally. Intel-host launch acceptance remains required before
release.

## Product Contract

RouteVN Creator exports one `<game>.app.zip` containing one universal macOS
application. Export is available only from a macOS Creator host with the
bundled template and the required system tools. It does not run Cargo.

The export dialog's Signing field has two choices:

- Not Notarized, the default: the player is ad-hoc signed. This does not
  check or need Xcode or an Apple Account. Players who download the game must
  allow it in macOS System Settings > Privacy & Security before they can open
  it.
- Notarized: Xcode signs the player with the creator's Developer ID and sends
  it to Apple, and the exported application has Apple's ticket attached. See
  [Notarized Export](#notarized-export).

## Bundled Template

Creator ships this release-built resource:

```text
player-templates/macos/RouteVNPlayerTemplate.app.zip
```

The maintainer pipeline builds `universal-apple-darwin`, validates that every
Mach-O contains `arm64` and `x86_64`, checks executable permissions and symlink
containment, and archives the template with `ditto`. The exact archive is
produced locally and committed as a regular Git file. CI does not build or
publish the macOS player template.

The public Creator release pipeline expands that source archive into a
temporary directory, signs its nested code and app with the maintainer's
Developer ID identity, hardened runtime, and a secure timestamp, and verifies
both architecture slices. It then writes an ignored release-only archive under
`.artifacts/` and overrides the Tauri resource source while preserving the
runtime path above. Apple notarization inspects code inside nested archives, so
signing only the outer Creator app is insufficient.

The template executable name stays stable. Export changes only the outer app
directory, top-level bundle metadata, resources, and signature.

## Identity And Versioning

The editable `platformDetails.macos.applicationIdentifier` is written to
`CFBundleIdentifier`. Before plugins initialize, the player shell reads that
value from its stamped `Info.plist`, validates it, and assigns it to Tauri's
runtime `config.identifier`. New macOS Platform Details start with this field
blank, and export requires the user to enter a valid reverse-domain identifier.

This makes the bundle identifier and the native SQLite location agree:

```text
~/Library/Application Support/<applicationIdentifier>/runtime.db
```

The user must keep the identifier stable across releases that should share
saves. Changing it intentionally creates a different app/save identity.

The export confirmation requires two release-specific values. Version is
prefilled from the selected RouteVN version name and must contain three numeric
components. Build Number starts blank and must be entered manually as a
positive integer for every export. These values are not stored in macOS
Platform Details:

```text
CFBundleShortVersionString = <entered Version>
CFBundleVersion            = <entered Build Number>
```

If a free-form RouteVN version name is not already a three-component numeric
version, the user must edit the prefilled value before export. No build number
is inferred from project history.

macOS Platform Details currently contains only application name, icon, and
bundle identifier. Publisher, description, copyright, and application category
are intentionally omitted from the product UI and export workflow until those
optional metadata fields have a defined product workflow. Existing stored
values are preserved unchanged while hidden.

The player also replaces Tauri's compiled template package name and version
with `CFBundleDisplayName` and `CFBundleShortVersionString` before the native
menu is created. The macOS About dialog therefore shows the exported
application name and configured version instead of `RouteVN Shell` and the
template crate version.

## Package Resource

The shared chunked encrypted payload format supports both an executable prefix
and an empty prefix. Windows keeps the appended executable layout. macOS writes
the same self-contained chunk table, encrypted segments, key envelope, and
footer to:

```text
<game>.app/Contents/Resources/routevn-package.bin
```

The shell resolves this resource on macOS while retaining the existing current
executable source on Windows. JavaScript metadata and ranged-read commands are
the same on both platforms.

The exported runtime registers capture-phase pointer, touch, and keyboard
listeners that resume its Web Audio context directly from a native user
interaction. This preserves automatic player startup while allowing packaged
MP3, Ogg, WAV, and other supported audio to play under WebKit's audio policy.

## Export Transaction

The export that is not notarized:

1. validates host capabilities, trusted template path, destination, metadata,
   project icon, and package bytes
2. expands exactly `RouteVNPlayerTemplate.app` with `ditto`
3. rejects unsafe or escaping symlinks and non-universal Mach-O files
4. removes all template code signatures before changing the application
5. writes the game package to a file and encrypts it from that file as the
   standalone package resource, so the game is never held in memory
6. stamps top-level plist metadata and installs the ICNS icon
7. ad-hoc signs nested native code deepest-first and the application last
8. verifies every architecture is exclusively ad-hoc signed and contains no
   retained Developer ID certificate payload
9. verifies the strict signature, metadata, architectures, permissions, and
   symlinks
10. creates a sibling `.part` archive with `ditto`, expands and validates it,
    then atomically renames it to the selected destination

The native command reports elapsed-time progress throughout those stages. Asset
scanning, image optimization, and package writing use determinate counts; app
preparation, encryption, signing, verification, and archiving use named
indeterminate stages in the same managed progress dialog as Web export.

Icon assembly first builds the standard iconset and uses `iconutil`. A direct
system `sips` ICNS conversion is retained as a compatibility fallback for
macOS hosts where `iconutil` rejects an otherwise valid generated iconset.

Temporary output is isolated and removed after success or failure. Existing
destination archives are not replaced until final verification succeeds.

## Notarized Export

A notarized export needs a Mac with Xcode 26 or later, set up, and a paid
Apple Developer team whose account is signed in to Xcode (Xcode > Settings >
Accounts). Creator never handles certificates, passwords, or keys: Xcode
signs, uploads, and attaches the ticket. Only the team's Account Holder can
create a Developer ID certificate. Other accounts need access to the team's
cloud-managed Developer ID certificates.

Choosing Notarized checks Xcode and reads its teams, again each time the
dialog opens. When Xcode is not ready, the dialog explains why and goes back
to Not Notarized. The dialog offers the paid teams and selects the one in
`platformDetails.macos.teamId`, else the first. When Xcode lists none, it asks
for the 10-character Team ID. The team is saved once Apple has the game.

`src-tauri/src/notarize_macos.rs`, `export_notarized_macos_application`:

1. validate the request, check that Xcode is ready, and check the free space
   (below)
2. create `macos-notarization/<id>/` in Creator's app data folder. It holds
   the Xcode archive until the application is saved
3. build the application as steps 1 to 6 above do, inside
   `Game.xcarchive/Products/Applications/`
4. sign it ad hoc with the hardened runtime, which Apple requires, and verify
   it. The player needs no entitlements
5. write the archive's `Info.plist` as iOS export does, with both
   architectures
6. run `xcodebuild -exportArchive -allowProvisioningUpdates` with `method`
   `developer-id`, `destination` `upload`, `signingStyle` `automatic`, and the
   team
7. write `submission.json` next to the archive: the project, version, team,
   metadata, and time. It replaces an older submission of the same version
8. run `xcodebuild -exportNotarizedApp` every 30 seconds until Apple has
   checked the game. Once Apple approves it, this exports the application
   with its ticket into a temporary folder
9. verify the application, and the copy in the finished archive: everything
   the other export checks except who signed it, and on each architecture a
   Developer ID authority, the chosen team, and the hardened runtime. Also run
   `xcrun stapler validate`
10. save the archive as step 10 above does, then delete the submission

Before Apple has the game, a failed or cancelled export deletes its folder.
After that, the folder is kept until the game is saved or Apple rejects it. A
rejection's message starts with the issues in Apple's log, when Xcode saved
it in the archive (`Submissions/<id>/notarization-log.json`).

Progress phases are `prepareApplication`, the package phases shared with
other exports, `encryptPayload`, `signApplication`, `submitApplication`,
`waitNotarization`, `verifyApplication`, and the archive phases. The Versions
dialog groups them into the steps Prepare project, Pack game files, Build
app, Sign and send to Apple, Wait for Apple, and Save app
(`src/pages/versions/support/macosNotarizationSteps.js`).

Failures reject with `{ code, message, pending }`, where `message` holds the
details and `pending` is true when the export can still be finished. Codes
are `invalid-request`, `not-enough-space`, `xcode-unavailable`,
`team-not-signed-in`, `team-cannot-notarize`, `agreement-required`,
`submit-failed`, `notarization-rejected`, `status-unavailable`,
`submission-missing`, `timed-out`, `cancelled`, `unsupported-host`, and
`export-failed`. Codes are matched from Xcode's output. An unrecognized
message while sending the game becomes `submit-failed`. While waiting, it
counts as a failed status check: the third in a row ends the wait with
`status-unavailable` and keeps the submission.

### Finishing Later

Apple usually answers within minutes, but sometimes takes longer. Until Apple
has the game, the progress dialog's button cancels the export. While waiting
for Apple, it is Finish Later, which stops waiting and keeps the submission,
also after Creator is closed.

A version with a kept submission shows Finish macOS Export in its details. It
asks where to save the game, then continues from step 8
(`finish_macos_notarization`). The save location is not stored, so an old
location never replaces a newer file. `list_macos_notarizations` lists the
kept submissions and deletes those older than 30 days. It also deletes
folders without a submission once they are a day old, because another Creator
window may still be building or uploading in a newer one. Submissions stay on
the Mac that made them.

### Free Space And Time Limits

Before it writes anything, the export rejects with `not-enough-space` when a
volume has less free space than its estimated need. `package` is the size of
the assets and instructions, and `player` is four times the size of the
template archive. Folders on one volume add up, and each volume adds the
64 MB margin. The archive in the app data folder holds the built game and the
signed copy that Xcode keeps:

| Folder           | Space                            |
| ---------------- | -------------------------------- |
| App data folder  | two packages and two `player`s   |
| Temporary folder | two packages and one `player`    |
| Output folder    | one package and the template zip |

Xcode's tools run as in iOS export, with these limits:

| Tool                                         | Limit      |
| -------------------------------------------- | ---------- |
| Xcode checks                                 | 60 seconds |
| `xcodebuild -exportArchive` to sign and send | 3 hours    |
| `xcodebuild -exportNotarizedApp`, each time  | 30 minutes |
| `stapler validate`                           | 10 minutes |

Waiting for Apple has no limit of its own.

### Testing Without the UI

An ignored Rust test notarizes a game folder that holds `instructions.json`
and `assets.json`, as the iOS export test does. It **uploads the game to
Apple** under the team, and Xcode may create a Developer ID certificate:

```bash
cd src-tauri
ROUTEVN_NOTARIZATION_TEST=<input folder> \
ROUTEVN_NOTARIZATION_STORAGE=<folder for submissions> \
ROUTEVN_NOTARIZATION_OUTPUT="/tmp/Project One.app.zip" \
ROUTEVN_NOTARIZATION_NAME="Project One" \
ROUTEVN_NOTARIZATION_BUNDLE_ID=com.example.project-one \
ROUTEVN_NOTARIZATION_TEAM=<team id> \
cargo test --lib notarizes_a_game -- --ignored --nocapture
```

`ROUTEVN_NOTARIZATION_FINISH_LATER=1` stops waiting once Apple has the game
and prints the submission's ID. To finish it without another upload, run the
test again without that variable and set `ROUTEVN_NOTARIZATION_ID` to the ID.

## Creator Boundary

The shared project export facade exposes:

- `getMacosExportAvailability`
- `promptMacosApplicationPath`
- `createMacosApplicationToPath`
- `getMacosNotarizationRequirements`
- `exportNotarizedMacosApplication`
- `cancelMacosNotarization`
- `listMacosNotarizations`
- `finishMacosNotarization`

The Versions page refreshes real host/template/tool availability and shows the
macOS action only for a capable Tauri host. Destination cancellation is a
no-op; active export forwards native progress through the shared service to the
managed progress dialog and uses stable localized toast messages.

## Canonical Implementation Areas

- template build: `scripts/build-macos-player-template.js`
- release signing: `scripts/prepare-macos-player-template-release.js`
- native exporter: `src-tauri/src/export_macos.rs`
- notarized export: `src-tauri/src/notarize_macos.rs`
- Xcode tools, shared with iOS export: `src-tauri/src/xcode.rs`
- shared payload: `crates/routevn-packager/src/payload.rs`
- shared player shell:
  `crates/routevn-packager/tauri-shell/src-tauri/src/lib.rs`
- Tauri adapter: `src/deps/services/tauri/projectServiceAdapters.js`
- shared export facade: `src/deps/services/shared/projectExportService.js`
- Versions workflow: `src/pages/versions/`

## Release Gate

Before release, run the export, launch, identity isolation, and same-project
save-reuse matrix on both Apple silicon and Intel Macs. Universal Mach-O
validation proves both slices are present, but it does not replace a real
Intel-host launch and persistence check.

The automated tests run notarized export with a stand-in for `xcodebuild` and
launch a player with the hardened runtime, but never contact Apple. Before
release, also export a real game as Notarized with a Developer ID team:

- check the upload, the wait, Finish Later, and Finish macOS Export, and that
  Xcode's real messages match the codes above
- check the saved application with `spctl --assess --type execute -vv` and
  `xcrun stapler validate`
- download the archive on another Mac, on Apple silicon and Intel, and check
  that the game opens without a change in Privacy & Security, and that its
  audio, video, and saves work
