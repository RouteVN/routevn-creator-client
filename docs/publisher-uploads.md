# Uploading to RouteVN Publisher

A draft version in RouteVN Publisher can get its build from Creator: a visual
novel's from Versions, an asset pack's from its page, and a project
template's from the Project page's Export as template. Publisher shows an
**upload code**, eight characters such as `K7QM4XRT`, and Creator uploads the
build with it. Creator doesn't sign in: the code is the only
credential.

## Uploading a version

Versions > Export > **RouteVN Publisher** opens the upload dialog. It needs
no platform details: the build is named by the project itself (see
[What a version sends](#what-a-version-sends)).

1. **Code.** The member pastes the code. Creator uppercases it and drops
   spaces and dashes. Anything that isn't then eight characters from
   `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` is refused without calling RouteVN.
2. **Destination.** Continue calls `creator.prepareBuildUpload` once. The
   dialog shows the publication and version, with Cancel and Upload.
3. **Build, Upload, Check.** Upload runs three steps:
   - Build writes the file to the app's temporary folder and reads its size
     and SHA-256.
   - Upload POSTs it to the prepared form.
   - Check calls `creator.completeBuildUpload` with the size and SHA-256, and
     again every 3 seconds while the status is `CHECKING`.

   Cancel stops the build or the upload. During the check, the dialog can be
   closed: the build still attaches to the version once the check passes.

4. **Done.** "Upload successful", and under it "Continue in RouteVN
   Publisher." with RouteVN Publisher as a link that opens it in the
   browser. Close is the only button.

A version goes to a Visual Novel Store listing only. A code for a Direct
Link listing doesn't get past the code step, and the dialog says Creator
can't upload there. A code for an asset pack or a project template doesn't
either: the dialog says where to upload it instead. The dialog sends the
publication types it can build with the code, and RouteVN refuses a code for
any other before it reserves an upload, so a code pasted in the wrong place
doesn't hold up the publisher's other uploads.

The desktop, Android and iOS apps offer the upload. Each builds and sends a
version's file from disk, so a build of up to 2 GB never passes through the
webview. On Android, the build is written to the app's cache folder and
deleted once the upload ends or is dropped.

### What a version sends

Creator sends the version's `package.bin`: the story's bundle instructions as
they were at the version, with the files they use and the project's icon. It
carries no player: RouteVN plays it. The bundle metadata names the project
with fields of the project's own:

| Bundle metadata      | From                    |
| -------------------- | ----------------------- |
| `project.title`      | The project's name      |
| `project.namespace`  | `projectInfo.namespace` |
| `project.iconFileId` | The project's icon      |

The namespace names the browser storage the player keeps saves in, unless
the page hosting the player supplies its own save storage (see
[Engineering](engineering.md)). Every project has one from when it is created
or first opened, and Creator never changes it, so every version of a project
uploads with the same namespace and players keep their saves from one version
to the next. The Web platform details, which name the Web export, play no
part.

## Uploading an asset pack

The asset pack's page has **RouteVN Publisher** next to Export, disabled while
Export is or while picks are being saved. It opens the same dialog, which
sends the asset pack ZIP that Export saves, made from the pack as it is saved.
A code for a visual novel or a project template doesn't get past the code
step: the dialog says where to upload it instead.

The ZIP has the entries Export's has. Creator makes the manifest and the
previews, then the app writes the ZIP to its temporary folder, copying each of
the pack's files from disk, and reads its size and SHA-256. Upload and
Check then run as for a version, from disk.

## Uploading a project template

On the Project page, the actions menu's **Export as template** offers **ZIP
File**, which saves the template, and **RouteVN Publisher**, which opens the
same dialog. A project a template can't hold is refused first, with the
message ZIP File gives, before a code is asked for. The dialog sends the ZIP
that ZIP File saves, named by the project's name and description. A code for
a visual novel or an asset pack doesn't get past the code step: the dialog
says where to upload it instead.

The app reads each of the template's files from disk for its size and
SHA-256, which the manifest lists, then writes the ZIP as for an asset pack,
copying the files from disk, so they never pass through the webview. Build
follows the reading, then the writing. Upload and Check then run as for a
version.

## Retries and errors

- A prepared form is signed for ten minutes. If less than a minute is left
  when the upload starts, as after a long build, Creator prepares again.
- Try Again, after a dropped upload or a rejected check, prepares a new upload
  and sends the same build again. A Visual Novel Store build RouteVN can't
  play offers no Try Again: the version is a fixed snapshot, so the member
  creates a new version and uploads that. Nor does an asset pack RouteVN
  can't import, or one over Publisher's limits for an asset pack: the same
  saved picks make the same ZIP. Nor does a project template RouteVN can't
  open, or one over the limits: the member changes the project, then
  uploads it again.
- Use a Different Code drops the build; Upload makes it again.
- A code that was mistyped, replaced, used or expired, or that was replaced
  during the upload, asks for a new code.
- A rejection is named as Publisher names it: a file that didn't arrive
  complete, a check that couldn't run, a Visual Novel Store build that can't
  be played, an asset pack that can't be imported or is over the limits, or
  a project template that can't be opened or is over the limits.
- A call that fails to reach RouteVN during the check is made again, since the
  check goes on without it, until about a minute of calls in a row have
  failed.

## Calls

The methods are at `/creator/rpc`, on the same API host as the
[asset store's](import-packages.md), with the same `X-RouteVN-RPC` header and
no credentials.

| Method                        | Params                                  | Result                                                                                          |
| ----------------------------- | --------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `creator.prepareBuildUpload`  | `{code}`                                | `{publicationType, publicationName, versionName, storageKey, upload: {url, fields}, expiresAt}` |
| `creator.completeBuildUpload` | `{code, storageKey, sizeBytes, sha256}` | `{status}`: `CHECKING`, `DONE`, or `REJECTED` with `rejectionCode`                              |

The form's fields are sent in order, then the file last.

## Development

Development builds call `http://127.0.0.1:3100/creator/rpc`. Set
`VITE_ROUTEVN_ASSET_STORE_RPC_URL` to another API's asset store endpoint when
starting the watch server, and the upload calls go to the same host. A locally
running API signs forms that post back to itself over loopback HTTP, which the
desktop app accepts for loopback hosts only, and the Android and iOS apps only
in a debug build. On Android, the debug dev page `/android/dev.html` that
`watch:android` writes adds the API's origin to its Content Security Policy,
and `adb reverse tcp:3100 tcp:3100` lets the device reach it; the packaged page
is unchanged.

## iOS

The iOS app's native code does what the desktop app's does, with the same
progress and error codes. JavaScript passes project file IDs, never paths or
file bytes; only the manifest and previews Creator makes cross the bridge.

- A version's `package.bin` is written on its own. An asset pack's or
  template's ZIP is written stored, each project file copied from disk.
- Builds go to `tmp/routevn-publisher-builds/` in the app container. Only a
  regular file directly in that folder can be uploaded or discarded, never
  the folder itself or another folder in it.
- The upload is a `URLSession` POST with a Content-Length, its multipart body
  streamed from the build file through a bound stream pair, so only a chunk
  is in memory at a time. Cancel names the upload by its `exportId` and stops
  its task, and the upload rejects with `cancelled`. A Cancel that arrives
  before its upload starts stops it before anything is sent.
- To test against a locally running API, run the app in the Simulator with
  the watch server, as in [iOS Development](ios.md); a page from the watch
  server calls the local API.
