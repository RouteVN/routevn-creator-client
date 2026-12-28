# Engineering

## Purpose

This is the main architecture guide for RouteVN Creator.

It defines:

- the major layers of the app
- the intended dependency direction
- the authoritative code-placement rules
- the current canonical patterns we want to preserve

If architecture or code-placement boundaries change, update this document in
the same PR.

`AGENTS.md` is still the source of truth for coding-agent workflow rules and
coding conventions. This document should stay architecture-first.

## Stack

Frontend:

- `@rettangoli/ui`
- `@rettangoli/fe`
- `@rettangoli/vt`

Desktop shell:

- `Tauri`

Desktop error reporting uses separate browser and Rust SDKs. See
[Desktop error reporting](desktop-error-reporting.md) for build-time DSN
selection, capture boundaries, and privacy rules.

Local-first collaboration:

- `insieme`

## Dependency Ownership

Dependency patches in this repository are strictly prohibited. This includes
`bun patch`, `patchedDependencies`, `patch-package`, install-time rewrites,
vendored modifications, and edits to dependency source or generated bundles in
`node_modules` or cached static assets.

Fix shared-library bugs in the owning upstream repository, open a PR there, and
consume the fix through a published package version. Rettangoli changes belong in
`../rettangoli`. Local `file:` dependencies may be used for development and
validation against that checkout; they must not replace the published dependency
in a client PR. If the upstream fix is not released yet, link its PR and make the
pending version upgrade explicit rather than introducing a dependency patch.

## Localization

Frontend locale catalogs live in `src/i18n/*.yaml`. Keep every locale aligned
with the default English catalog because the Rettangoli i18n build validates
that all locales contain the same keys.

`bun run check:i18n` checks every locale in `rettangoli.config.yaml` against
`en.yaml`. It fails on missing or extra keys, changed `{placeholders}`, and
values of a different type. It runs as part of `bun run lint`, so the pre-push
hook and CI run it too. The `i18n` workflow also runs it on every push to
`main`, which catches catalogs broken by two pull requests merged one after the
other. When you add or change an English string, add the same key to every
locale in the same pull request.

A catalog key must not contain `.`, because Rettangoli reads it as a nested
path and the build then reports the key as missing in every other locale.
`check:i18n` reports such keys. When English text is used as the lookup key,
as in the scene editor forms, map text that contains a period to a camelCase
key in `COMMAND_LINE_COPY_KEYS`.

Rettangoli passes `i18n` into store selectors and handler deps. Do not pass
page-level `copy` objects through component props only to localize a child
component. Components that render or compute their own copy should read from
`i18n` directly in their store/handlers, or use a shared selector from
`src/internal/ui/` when multiple modules need the same namespaced copy. Use
copy-like props only when the caller is intentionally customizing generic
reusable component text.

For Japanese localization, follow the RouteVN Japanese translation style
guide. Use it as the terminology and tone reference for RouteVN Japanese UI
and docs copy.

For Simplified Chinese localization, follow the RouteVN Simplified Chinese
translation style guide. Use it as the terminology and tone reference for
RouteVN `zh-hans` UI and docs copy.

For Traditional Chinese localization, follow the RouteVN Traditional Chinese
translation style guide. The `zh-hant` catalog uses Taiwan usage for Taiwan,
Hong Kong, and Macau. Translate it from English, not by converting the
`zh-hans` catalog, because many software words differ between the two.

For Korean localization, follow the RouteVN Korean translation style guide.
The `ko` catalog writes messages in polite 해요체. Some particles, such as
`을` and `를`, change with the last sound of the word before them, so a
placeholder whose text is unknown is followed by a noun or a particle that
does not change; the guide lists the forms. Lines in Korean break at spaces
(`word-break: keep-all` for `:lang(ko)` in `static/public/theme.css`).

For Russian localization, follow the RouteVN Russian translation style guide.
Use it as the terminology and tone reference for RouteVN `ru` UI copy.

For Portuguese localization, follow the RouteVN Portuguese translation style
guide. The `pt` catalog uses one neutral Portuguese for Brazil and Portugal, so
use it as the terminology and tone reference for RouteVN `pt` UI copy.

For French localization, follow the RouteVN French translation style guide.
The `fr` catalog uses one standard French for France, Quebec, Belgium, and
Switzerland, and types its non-breaking spaces (U+202F before `;`, `!`, and
`?`, U+00A0 before `:` and inside « ») as the characters themselves.

For Vietnamese localization, follow the RouteVN Vietnamese translation style
guide. The `vi` catalog uses standard Vietnamese in precomposed Unicode (NFC),
with tone marks on the first vowel of open `oa`, `oe`, and `uy` syllables
(`xóa`, `hủy`) and `y` instead of `i` after `h`, `k`, `l`, `m`, and `t` where
both spellings are accepted (`lý`, `kỹ`). Vietnamese nouns do not change form after a number, so both keys of a count
family hold the same text.

For Indonesian localization, follow the RouteVN Indonesian translation style
guide. Indonesian nouns do not change form after a number, so both keys of a
count family hold the same text. The `id` catalog separates two numbers in one
value with a semicolon, as in `{x}; {y}`, because Indonesian writes decimals
with a comma.

For Ukrainian localization, follow the RouteVN Ukrainian translation style
guide. The `uk` catalog uses the 2019 spelling (`проєкт`) and writes the
apostrophe as `’` (U+2019), as in `ім’я`. Every count family has `_one`,
`_few`, `_many`, and `_other` keys, with the genitive singular in `_other`
(`{count} рядка`), and coordinates use `{x}; {y}` because `uk` writes decimals
with a comma.

For Italian localization, follow the RouteVN Italian translation style guide.
Translations in the `it` catalog use curly double quotes (“ ”) and the
apostrophe ’ (U+2019), never straight `"` or `'`. Italian writes decimals with
a comma, so coordinates use `{x}; {y}`.

For Polish localization, follow the RouteVN Polish translation style guide.
Polish plural rules select `one`, `few`, and `many` for whole numbers and
`other` for fractions, so every count family in the `pl` catalog has `_one`,
`_few`, `_many`, and `_other` keys (`1 akcja`, `2 akcje`, `5 akcji`). `pl`
writes decimals with a comma, so coordinates use `{x}; {y}`.

The iOS Files location that local projects live in comes from
`appPage.iosOnMyIphoneLocation` and `appPage.iosOnMyIpadLocation`, one label
per device. The projects-folder setup messages insert it as `{location}`, and
the projects folder path, which native code writes as `On My iPhone/…`, shows
it in place of the English prefix. The app does not insert a device name into
a sentence, so a language can decline it, as Polish does in `Na moim iPhonie`
and `Na moim iPadzie`.

Rettangoli UI form validation errors, such as the required-field message, come
from the `formValidation` catalog namespace, and the text Rettangoli UI
components show when the app passes none, such as a select's placeholder or a
dialog's Cancel button, comes from the `rtglUi` namespace. The app passes them
to `rtgl.setFormMessages` and `rtgl.setUiMessages` on mount and on every locale
change; a field's own `required.message` or rule `message`, and text passed to a
component, still take precedence. Keep `rtglUi` keys identical to Rettangoli
UI's `DEFAULT_UI_MESSAGES`, with the English defaults in `en.yaml`, when
upgrading `@rettangoli/ui`. Icons in `svg/` register through `rtgl.setIcons`:
the web, iOS, and Android builds run `bun run build:icons`, which regenerates
the git-ignored `static/public/rtgl-icons.js` with the installed
`@rettangoli/ui` generator (the `rtgl` CLI can pin an older one), and every page
loads that file after the Rettangoli UI script so the function exists when it
runs.

The exported player is built without Rettangoli. The `exportedPlayer`
namespace holds its translated text. `scripts/playerMessagesPlugin.js` puts
only that namespace of every locale into the player build, and
`getPlayerMessages` in `scripts/playerMessages.js` picks the first of the
browser's languages the app has, or English. The older texts of the player,
such as `Loading…` and `Click to start`, are English only.

Keep a count inside its catalog template, such as `"{count} actions"`, instead
of joining a number and a translated word in code. A count message is a family
of keys named after the CLDR plural categories: `en` defines `actionCount_one`
and `actionCount_other`, and a locale adds the other categories its plural
rules use, such as `actionCount_few` and `actionCount_many` for Russian
(`1 действие`, `2 действия`, `5 действий`). Format one with `formatPluralCopy`
from `src/internal/ui/i18nCopy.js`, which applies `Intl.PluralRules` for
`dateTime.pluralRulesLocale` and falls back to the `_other` key.
`bun run check:i18n` requires every category a locale's rules select for
numbers below 200 and rejects categories they never select. A category used
only for larger numbers, such as French `many` for exact millions, is
optional. A category that only one count selects, such as Arabic `zero`,
`one`, and `two`, may spell out its number instead of showing the count
placeholder, as in `سطران` (two lines); every other form keeps the English
placeholders. French uses the singular for 0, so `fr` shows `0 ligne`. `pt` sets
`pt-PT` so that 0 keeps the plural as its guide asks, because CLDR's `pt` rule
makes 0 singular.

Do not join a number and a unit in code. `formatFileSize`,
`formatDurationLabel`, `formatMilliseconds`, and `formatElapsedSeconds` take
the unit from `dateTime` catalog templates such as `fileSizeMegabytes` and
`durationSeconds`, so a locale can write `2,45 Mo` or `250 ms`. `formatDate`
writes a date less than a week old as a relative time, such as `5 min. ago`, in
the `Intl.RelativeTimeFormat` style that `dateTime.relativeTimeStyle` sets:
`short` in most catalogs, and `long` in `id`, whose short style writes
`3 h lalu` for three days ago, and in `it`, where `3 giorni fa` reads more
naturally than `3 gg fa`. Older dates, store dates, and backup times show the
month in the `Intl.DateTimeFormat` style that `dateTime.monthStyle` sets:
`short` in most catalogs (`Oct 18, 2026`), and `2-digit` in `pl`, which writes
`18.10.2026` because CLDR's short Polish month names lack the period that
Polish abbreviations take.

Do not join a number and `%` in code either. `formatPercent` takes the sign
from `dateTime.percent`, so French and Russian write `42 %` with a
non-breaking space. Pass the formatted percentage into catalog messages,
such as `"Loading project... {percent}"`, instead of writing the sign in the
message.

Do not show a decimal number with `String(value)` either. `formatNumber` in
`src/internal/dates.js` keeps every decimal but writes the locale's separator,
such as `1,5` in French. `formatNumberWithUnit` adds a unit from the
`dateTime` templates `pixels`, `seconds`, and `degrees`, and
`formatDimensions` writes a width and height from `dateTime.dimensions`, so
French can put non-breaking spaces around `×`.

Do not join a label and a value with `: ` in code either. French puts a
non-breaking space before the colon, so use a catalog template such as
`labelValue: "{label}: {value}"` in `resourcePages` or `resourceImport`.

Do not join list items with `", "` in code either. `formatList` in
`src/internal/dates.js` joins them with `dateTime.listSeparator`: `, ` in most
catalogs, and the enumeration comma `、` in `ja`, `zh-hans`, and `zh-hant`.
App lists have no "and" before the last item, so a list can end with a count
from the catalog, such as `usedByMore`.

### Right-to-left languages

Arabic (`ar`) and Urdu (`ur`) are right-to-left languages, shown as
`العربية (Beta)` and `اردو (Beta)`. The `ar` catalog writes all six plural
categories, with `_one` and `_two` spelling out the number, as in `إجراء واحد`
and `إجراءان`, and sets `intlLocale` to `ar-u-nu-latn` so numbers keep the
digits 0–9 used in inputs.

`appService.setDocumentLanguage` sets `<html dir>` from the locale with
`getTextDirection` in `src/internal/textDirection.js`, and Rettangoli UI lays
out right to left under `dir="rtl"`: in attributes such as `ml`, `pr`, `ah=e`,
and `edge=l`, `l` and `r` mean the inline start and end. App styles follow the
same rule:

- Use logical properties for one-sided spacing and positions, such as
  `padding-inline-start` for an indent or `inset-inline-end` for a corner
  badge. Physical `left` and `right` are fine in pairs (`left: 0; right: 0`),
  for centering (`left: 50%` with `translateX(-50%)`), and for coordinates.
- `resize-side="left"` and `"right"` on `rvn-resizable-panel` name the inline
  start and end. Handlers that compare pointer positions read the direction
  with `appService.getDocumentDirection()`.
- Mirror icons that point along the line, such as a back chevron or a closed
  folder's arrow, with a `:dir(rtl)` rule in the component's `styles`
  (`transform: scaleX(-1)`). Rettangoli UI does not mirror `pre` and `suf`
  icons on buttons.
- Keep surfaces with their own coordinates left to right with `dir=ltr`:
  keyframe timelines and the timeline editors. The scene map, layout editor
  canvas, and previews position content with physical coordinates and are
  unaffected.
- The scene text editor takes its direction from the project language, not the
  app language, because the script is written in the project language: an
  Arabic, Persian, or Urdu project is right to left even in the English app,
  and an English project is left to right in the Arabic app. Line numbers sit
  at the inline start and previews at the inline end. Lexical sets `dir` on
  each line from its first letter, and the editor overrides it so every line
  follows the project, even one that starts with a name in Latin letters.
  Left and Right move the caret toward the end and start of the line in a
  right-to-left project, including across mentions, which the editor moves
  over itself. The browser moves the caret in logical order, so inside Latin
  text in a right-to-left line, Left moves to the right.
- In the file explorer, Left opens a folder and Right closes it under
  right-to-left layouts; `h` and `l` keep their meaning.

## Code Style

- Prefer direct values and `??` defaults over verbose string guards like
  `typeof value === "string" && value.length > 0 ? value : null` when the
  data contract is already stable.
- In Immer-backed store actions, prefer direct mutation of nested state fields
  over reconstructing nested objects with spread. Direct mutation is the
  default style for local store updates.
- Use simple normalization such as `value ?? null` unless real runtime type
  narrowing is required.
- Fail fast for required domain/export metadata instead of inventing fallback
  values. Defaults are acceptable for UI labels and local preferences, but data
  written into user artifacts, persisted records, filenames, manifests, or
  native metadata must come from an explicit source or raise a clear error.
- In handlers, destructure the dependencies you use at the top of the
  function (`const { store, refs, appService, projectService } = deps`)
  instead of repeatedly using `deps.store`, `deps.refs`, and similar dotted
  access throughout the body.
- Do not read handler state with `store.getState()`. Create and use named store
  selectors for every state slice a handler needs.
- Do not add browser-global debug toggles such as
  `window.__RVN_DEBUG_BACKGROUND_ACTION__ = true` or other
  `window.__RVN_DEBUG_*` flags. Temporary diagnostic logs must log directly
  while present; do not require a browser-global flag to enable them. Keep
  diagnostic logs explicit, easy to find, and remove them when the issue is
  resolved.

## ID Generation

Production ID generation is centralized in `src/internal/id.js`.

Rules:

- use `generateId()` by default
- do not add direct `nanoid`, `crypto.randomUUID()`, `Math.random()`, or
  timestamp-based generators in feature code
- if a new use case needs a shorter ID, a prefix, or a composite ID shape,
  document it in `docs/platform/08-id-generation.md` in the same PR

The platform-level ID format policy, approved lengths, and current prefix rules
are documented in `docs/platform/08-id-generation.md`.

## Testing

This repo currently uses three main test styles:

- script-driven Node tests in `scripts/test-*.js`
- YAML-driven Puty tests in `tests/puty/`
- Rettangoli VT workflow specs in `vt/specs/`

During active development, the user usually has a watch-mode session running
(`bun run watch:web` or `bun run watch:tauri`). Do not run `bun run build:web`
for routine validation of ordinary code or view edits. Prefer targeted tests,
format checks, lint checks, and the active watch output. Reserve `build:web` for
explicit user requests, release/VT output, or a specific build-only failure.

### Scene Text Editor Regression Gate

[Scene text editor specifications and bug register](scene-text-editor-spec.md)
tracks editing contracts, reproduced bugs, and their automated coverage. Update
that register alongside editor behavior changes. Run `bun run test:scene-editor`
for the unit and Chromium/WebKit input regression gate; CI runs it on PRs.

### Debugging Discipline

Desktop fullscreen keyboard contracts and native macOS validation are recorded
in [Desktop window keyboard behavior](desktop-window-spec.md). Run
`bun run test:window-controls` when changing window keyboard handling.

Do not claim a UI bug is fixed from code inspection alone. For user-visible
runtime behavior, reproduce the issue in the running app or with an equivalent
browser/VT validation before presenting a fix as complete.

Avoid blind hypothesis stacking. Diagnostic logs are useful only when they are
placed at concrete boundaries, used to prove where data changes, and followed by
direct validation of the affected workflow. If a first hypothesis is disproven,
stop changing code and gather the next missing observation before making another
behavioral change.

Common commands:

```bash
bun run test:smoke
bun run test:integration
bun run test:convergence
bun run test:collab-adapters
bun run test:puty
bun run vt:generate
bun run vt:report
```

Do not add unit tests for temporary diagnostic/debug logs. If debug logs are
needed to inspect a local issue, keep tests focused on the underlying behavior
instead of asserting log payloads.

For rich-text editor selection bugs, separate the logical content offset from
the DOM/Lexical selection position. Validate both the serialized content and
the rendered caret boundary, especially around atomic chips and invisible
caret anchors such as zero-length text nodes. Temporary selection logs should
be removed once the behavior is protected by regression coverage or equivalent
browser validation.

Run one Puty scenario directly:

```bash
bunx vitest run tests/puty/<file>.spec.yaml
```

Serve the last generated VT report locally:

```bash
bun run vt:serve
```

### Test Organization

- `scripts/test-smoke.js`
  broad project-state and reducer smoke coverage

- `scripts/test-integration.js`
  collaboration/session integration flows

- `scripts/test-convergence.js`
  multi-client convergence behavior

- `scripts/test-collab-adapters.js`
  collab adapter coverage

- `tests/puty/*.spec.yaml`
  SQLite-backed Insieme storage scenarios expressed declaratively in YAML

- `tests/puty/insiemeStorageScenario.js`
  shared Puty helper that runs a real RouteVN collab session against the
  SQLite sync store and returns committed rows for YAML assertions

- `vt/specs/projects/*.yaml`
  VT specs for project-listing and project-creation flows

- `vt/specs/project/*.yaml`
  VT specs for project workspace pages and user-visible workflows

### Puty Storage Pattern

Use Puty for storage assertions when the goal is:

- define a full command sequence in YAML
- submit it through the real collab/session path
- assert the committed events that land in SQLite

Keep the test contract declarative:

- `in`: the commands to submit, or batches of commands to submit
- `out`: the normalized committed rows expected in storage

Current Puty coverage is intentionally limited to client-owned storage
behavior:

- mixed command persistence across partitions
- storage idempotency across submit batches

### VT Coverage Expectation

When a PR adds or materially changes a user-visible feature, add or update VT
coverage in the same PR unless the behavior is genuinely not practical to
cover there.

Treat this as the default for:

- new page workflows
- keyboard interactions and focus/selection behavior
- dialogs, previews, and overlays
- drag/drop, uploads, and other end-to-end UI flows
- regressions that are easiest to validate in the running app

Preferred pattern:

- extend an existing page VT spec when the change belongs to that page's main
  workflow
- add a new VT spec when the flow is large enough that folding it into the
  existing spec would make setup or debugging worse
- keep VT specs focused on stable user-visible behavior, not incidental DOM
  details

Useful VT commands:

- `bun run vt:generate`
  build the app and generate candidate screenshots

- `bun run vt:report`
  generate screenshots and open the VT report workflow

- `bun run vt:accept`
  accept the current candidate screenshots as the new baseline

- `bun run vt:serve`
  serve `.rettangoli/vt/_site/` locally for report review

## Upload File Types

File-type policy for uploads is documented in `docs/upload-file-types.md`.

If an upload surface changes its accepted file types or validation behavior,
update that document in the same PR.

## Architecture Overview

RouteVN is organized into four ownership zones:

1. UI surfaces
   - `src/pages/`
   - `src/components/`
   - `src/primitives/`
2. App-owned shared code
   - `src/internal/project/`
   - `src/internal/ui/`
   - small pure helpers in `src/internal/`
3. Services
   - `src/deps/services/`
4. Clients
   - `src/deps/clients/`

The intended dependency direction is:

```text
pages/components/primitives
-> internal/ui
-> appService / projectService
-> deps/services
-> deps/clients

internal/ui -> internal/project
deps/services -> internal/project
```

Not every path needs every layer. The important rule is ownership:

- UI-facing shared glue goes in `src/internal/ui/`
- pure project meaning goes in `src/internal/project/`
- handler-facing facades and service adapters go in `src/deps/services/`
- low-level platform/external adapters go in `src/deps/clients/`

High-level rules:

- views stay declarative
- stores hold UI-local state and derived display data
- handlers orchestrate
- page `*.store.js` and `*.handlers.js` remain the composition root for a page
- page-private non-visual support code should stay in the owning page folder
  under `support/`
- page-local visual workflows with their own surface and state should usually
  move into dedicated components under `src/components/`
- components must not import from other component folders; shared code belongs
  in page `support/` or another non-component shared layer
- `src/internal/ui/` owns shared page/store/handler orchestration
- `src/internal/project/` owns project meaning and invariants
- `src/internal/project/` stays intentionally merged into a small number of
  files, not many sparse helpers
- small pure app-owned helpers that are neither project semantics nor UI
  orchestration stay in `src/internal/`
- `src/deps/services/` owns service behavior and service adapters
- `src/deps/clients/` owns low-level platform/external clients
- setup entry points create dependencies

## Repository Schema Alignment

Repository-facing product concepts must be modeled directly in the repository
schema and creator-model commands.

Do not solve schema gaps with UI-only reinterpretation such as:

- storing one product resource type inside another resource collection
- renaming a concept only in the UI while keeping a different underlying
  repository type
- stripping fields before calling `@routevn/creator-model` and merging them
  back into repository state afterward
- validating repository command/state fields only in the client when those
  fields belong to the creator model contract
- adding projection/export-time translation layers to compensate for missing
  repository support
- persisting command payload fields that `routevn-creator-model` does not
  accept as first-class schema

Projection is allowed to adapt repository data to downstream runtime contracts,
but it must not be used to hide missing first-class repository concepts.

Client-side model adapters must not hide missing creator-model support. If a
repository field belongs in persisted project state or in command payloads, add
support for it in `../routevn-creator-model` and then consume that model support
directly from this client. Local compatibility shims for unsupported model
fields are prohibited unless they are part of an explicitly documented migration
or compatibility boundary.

Client adapters may normalize or migrate already-supported schema versions, but
they must not make unsupported new repository fields appear to work.

If RouteVN Creator introduces a user-visible resource such as `controls`, the
expected implementation path is:

1. add the resource to `routevn-creator-model`
2. add the corresponding repository commands and validation
3. update client pages to use that repository resource directly
4. keep projection as a runtime adapter only

If this architectural boundary changes, update this document in the same PR.

## Runtime Entry Points

- web: `src/setup.web.js`
- desktop: `src/setup.tauri.js`

These entry points are responsible for:

1. creating client dependencies
2. creating services
3. exposing dependencies through `deps`
4. registering browser primitives

Handlers must not create dependencies themselves.

## Core Flows

### Route And Repository Flow

Preferred flow:

```text
route change
-> app-level route orchestration resolves path + payload
-> registered page preparation finishes before route history or UI changes
-> if the route needs a project repository, projectService ensures it
-> target page mounts
-> project-backed pages subscribe to project state
-> selectors derive view data
-> render
```

Page handlers should not repeat route-level repository boot logic.
Pages that must persist local work before leaving should register that work with
`appService.registerBeforeNavigation(...)` during mount and unregister it during
cleanup. Do not rely on asynchronous page cleanup for data required by the
destination page. Work that can outlive its page, such as a resource upload
batch, registers for its own duration instead, so leaving the project waits
for it, within a time limit and with a progress message, while moving between
pages of the same project does not.

Pass `{ hasUnsavedChanges }` with the handler. It answers at once whether there
is still something to save, and stays true until that save has finished.
`appService.hasUnsavedChanges()` asks every registered page and batch, which the
web app does before a reload or a closed tab (see "The app saves the open page"
below).

When the preparations for a move to another page take more than 0.3 seconds,
`appService.prepareNavigation` shows a "Saving your changes…" progress dialog
(`appPage.savingChangesTitle` and `savingChangesMessage`) and closes it when
they finish, so a slow save does not leave the page looking frozen. The app
going to the background or quitting has no destination page and shows nothing.
A preparation that is long for its own reason, such as an upload batch, can
show a dialog with its own words; it replaces this one.

A preparation that throws cancels the navigation, and the user sees nothing for
a link or sidebar click. Saving before the app goes to the background or quits
cannot wait on a failure at all; it only reports it. A page whose save can fail
should therefore handle the failure itself and resolve: drop only the changes
that failed, tell the user with a localized alert that names the location and
carries the error details, and report the error. The Scene and Layout editors
do this.

### Project Change Order

Every change to a project goes through the command API, which runs changes one
at a time, in the order they are made. A change is checked against the project
state when it starts, so a change made while another one is saving is checked
against the state that one leaves. A change that fails does not hold up the
next one.

- A change belongs to the project that is open when it is made. It keeps that
  project's id and repository while it waits, and runs with them, whatever the
  route names by then: a route leaves a project before the project is closed.
- `projectService.releaseProjectRuntime` waits for the changes still waiting to
  run, and those they lead to, then closes the project as a step among the
  changes (`commandApi.runAfterChanges`), whether the project is left,
  switched, exported or deleted. A change made while it closes waits for that
  step and is then refused and reported (`projectCommand.projectClosed`), never
  run in a closing or another project. Opening the next project waits for the
  release.
- A change still running after 60 seconds holds up every change after it, so it
  is reported (`projectCommand.slowChange`) and left to finish.
- A command, or the closing step, must not call a command API method that
  changes the project: it would wait for itself. Commands share helpers through
  `commandApi/shared.js` instead.

### Project-Backed Page Rendering

Repository state is the authoritative source of truth for project-backed pages.

Preferred flow:

```text
command or remote collab event
-> repository state changes
-> projectService emits subscribed state update
-> page store updates subscribed snapshot
-> selectors derive view data
-> render updates
```

Avoid this older pattern:

```text
mutation
-> page calls refresh handler
-> page copies repository slices manually
-> render
```

`projectService.subscribeProjectState(...)` is synchronous and assumes
app-level orchestration already ensured the repository before page mount.

### Collaboration Flow

Preferred flow:

```text
collab session receives committed remote event
-> repository state updates
-> subscribed pages rerender from repository state
-> optional normalized collab events are published for page-owned policy
```

Important boundary:

- collab runtime must not scan the DOM for mounted pages
- collab runtime must not know page tags or handler names
- page refresh policy belongs in page/family orchestration while the repo is
  still migrating to repository-driven rendering

### Scene Editing Flow

Preferred structure:

```text
lexicalSceneDocumentEditor primitive
-> sceneDocumentEditorLexical component
-> sceneEditorLexical page
-> internal/ui scene editor helpers
-> projectService / internal/project
```

This keeps low-level Lexical/editor behavior separate from scene-specific
workflows.

### Animation Camera Presentation

`src/pages/animationEditor/support/animationCamera.js` holds the animation
editor's Camera grouping, timeline presentation, and preview artwork. Only
sides explicitly listed in `cameraTracks` are grouped; stored/runtime animation
tracks remain numeric.

## Code Placement

### Top-Level Source Folders

- `src/pages/`
  Route-level screens and screen-specific orchestration.
  Page-private supporting code that is not a component and not shared across
  pages should live in `src/pages/<page-name>/support/`.
  Keep `support/` flat. Do not create nested subfolders under `support/`.
  If that code becomes a real UI workflow or visual surface, promote it into a
  component instead of adding more support-folder hierarchy.

- `src/components/`
  Reusable UI building blocks.

- `src/primitives/`
  Browser-native custom elements and low-level DOM wrappers.

- `src/internal/`
  App-owned shared logic.
  `src/internal/project/` is reserved for pure project semantics and should
  stay intentionally small and flat:
  - `commands.js`
  - `state.js`
  - `projection.js`
  - `tree.js`
  - `layout.js`
    `src/internal/ui/` is the only shared home for page/store/handler
    orchestration that does not belong inside one page folder.
    Do not move page-private support code there.

- `src/deps/services/shared/`
  Shared handler-facing and internal service logic.

- `src/deps/services/web/`
  Web-specific service adapters.

- `src/deps/services/tauri/`
  Desktop-specific service adapters.

- `src/deps/clients/`
  Low-level platform and external adapters such as router, DB, pickers,
  updater, file processing, and template loading.

- `src/deps/services/shared/collab/`
  Shared collaboration/session logic.

- `src/deps/services/web/collab/`
  Web transport/runtime-specific collaboration wiring.

Detailed “when adding X, put it here” contribution rules belong in `AGENTS.md`.
This document should explain the shape of the architecture, not act as a
contribution checklist.

Deprecated folders:

- `src/deps/features/` is a legacy location. Do not add new code there. Shared
  page/store/handler orchestration belongs in `src/internal/ui/`.
- `src/deps/infra/` is a legacy location. Do not add new code there. Low-level
  platform/external adapters belong in `src/deps/clients/`.

### Public Service Facades

UI handlers should normally talk only to:

- `appService`
- `projectService`

#### `appService`

Handler-facing facade for:

- navigation
- awaited pre-navigation preparation
- saving the open page before the app goes to the background or quits
  (`saveBeforeSuspend`), and whether it has anything unsaved
  (`hasUnsavedChanges`)
- dialogs and toasts
- dropdowns
- user config
- project entry management
- file picking
- app/platform metadata
- the touch landscape layout flag (see [Layout Modes](#layout-modes))

All application configuration must use the existing JS app config API through
`appService`. This includes settings, preferences, and onboarding/dismissal flags
on every platform, including platform-specific flags such as
`androidBackupOnboarding`. The shared implementation in
`src/deps/services/shared/userConfigService.js` owns the in-memory cache and
persistence inside the global app DB's `userConfig` entry.

The supported contract is:

- async boot/load from the global app DB through `initUserConfig()`
- synchronous reads through `getUserConfig(key)`
- immediate cache updates and scheduled async persistence through
  `setUserConfig(key, value)`
- awaited `flushUserConfig()` when a workflow requires durable settings before
  completion, navigation, or restart; persistence failures must surface to the
  caller instead of reporting success

Do not introduce alternative app config stores in Android SharedPreferences,
iOS UserDefaults, localStorage, native KV implementations, or separate DB keys.
Direct native writes into the same app DB also bypass the JS config API and its
cache/change notifications. Platform storage adapters provide the backend for
the shared service; application config reads and writes belong to the JS API.
Register new config paths in
[`platform/07-persisted-key-catalog.md`](platform/07-persisted-key-catalog.md).

Config orders Language, Asset Package, Help Button, and Appearance. The Asset Package
preference uses `release.assetPackageEnabled` inside the global app KV
`userConfig` value, not a project record. It defaults to disabled when absent.
Both Release menus read it when mounted; disabled direct links go to Config.
Disabling the page hides its authoring UI without deleting project asset packages.

Help Button uses `app.showHelpButton` in the same global `userConfig` value.
It defaults to shown when absent. Config changes apply immediately on desktop
and mobile and persist across navigation and restarts. The app shell listens
for `app.userConfig.changed` from the app service and removes or restores the
floating help button without changing its existing position.

Update availability is a platform capability. Direct desktop, Android (Google
Play and direct), and iOS share the automatic schedule in
`src/deps/clients/automaticUpdateChecks.js`. Mobile update decisions come only
from the RouteVN API. `src/deps/clients/storeUpdater.js` owns the shared metadata
check, loading state, confirmation, and store URL handoff. Android does not call
the Google Play update API; confirmation opens the API's validated Play Store
URL. Direct Android builds open the API's RouteVN download page in the browser.
iOS opens the API's App Store URL. About uses this capability instead of a
desktop-only platform check.
Mobile update prompts preserve unsubmitted input in global dialogs.
The app-owned `src/deps/clients/globalUI.js` adapter tracks dialog and dropdown
promises through the published UI API. Update confirmations and alerts run only
after that surface is idle, allowing result handlers to open follow-up dialogs
first and rechecking foreground visibility before showing a prompt.
Mobile `showProgressDialog()` uses the same adapter: each creation/import/export
operation delays update prompts until its own controller is closed, even if
another progress dialog replaces its DOM. Store handoff does not install or
restart the running app.

#### `projectService`

Handler-facing facade for:

- repository access
- command submission
- asset upload and retrieval
- collaboration sessions
- export/bundle operations

Handlers should not orchestrate multiple internal services directly when those
concerns belong behind one of these facades.

### Bundle Contract

The exported bundle/player contract has two version concepts plus separate web
and native save-identity concepts:

- binary format version
  - stored in byte `0` of the bundle header
  - currently `2`
  - used by the bundled player to decide whether it can parse the bundle at all

- bundler metadata
  - stored inside the JSON `instructions` payload as `bundleMetadata.bundler`
  - currently includes:
    - `appName`
    - `appVersion`
  - meanings:
    - `appName`: which application produced the export
    - `appVersion`: which released app build/version produced the export
  - used for provenance, debugging, and support
  - these are not compatibility gates; they are exporter provenance only

- browser-hosted bundle save namespace
  - source of truth is
    `platformDetails.web.applicationIdentifier` in the project-specific DB
  - older stored Web platform records without an identifier receive
    `projectInfo.namespace` once to preserve existing save identity
  - exported into bundle metadata as `bundleMetadata.project.namespace`
  - browser runtime should use that namespace for IndexedDB/save identity
  - `projectId` must not be exposed into the exported bundle for this purpose
  - runtime may fall back to `bundle:${window.location.pathname}` only for
    older bundles that do not carry namespace metadata
  - a version uploaded to RouteVN Publisher is not a Web export: its
    `package.bin` takes `projectInfo.namespace`, so it needs no Web platform
    details (see [Uploading to RouteVN Publisher](publisher-uploads.md))

- native Windows player save identity
  - source of truth is the stable Tauri application identifier
  - one identifier represents exactly one game
  - native runtime data is stored in one unpartitioned app-config `runtime.db`
    (`%APPDATA%` on Windows)
  - `projectInfo.namespace` is not a native SQLite partition key

Do not collapse these into one field.

- format version answers: "Can this runtime parse the bundle structure?"
- bundler metadata answers: "Which app/version produced this artifact?"
- browser bundle namespace answers: "Which IndexedDB save bucket belongs to
  this browser-hosted game?"
- native Windows identifier answers: "Which app-config `runtime.db` belongs to
  this installed game?"

The native Windows persistence contract is defined in
`docs/platform/11-windows-player-runtime-persistence.md`; the complete physical
key and JSON value contract is defined in
`docs/platform/12-windows-player-runtime-key-value-contract.md`.

The canonical implementation points are:

- writer: `src/deps/services/shared/projectExportService.js`
- bundle-page export path: `src/pages/versions/versions.handlers.js`
- reader: `scripts/main.js`

The shared bundle range reader validates an HTTP `200` body's header,
manifest, and complete byte length before caching it as the full package.
An incomplete or mislabeled range response triggers one shared full download
without a Range header and with browser caching bypassed. Concurrent asset
reads share that recovery. The recovered header and manifest must match any
metadata already read, so a same-size replacement cannot mix new payloads with
old asset offsets. An invalid or changed recovery response fails visibly, and
one whose connection was lost is requested again by the next read. Normal `206` responses retain range loading. Regression coverage lives in
`tests/services/bundleRangeReader.test.js` and
`node tests/services/bundleRangeReader.browser.mjs` (Chromium and WebKit).

If the bundle contract changes, update the smoke test in
`scripts/test-smoke.js` in the same PR.

### Player Asset Lookahead

The exported player on every platform runs `scripts/main.js`. It loads a
picture or sound from the package the first time a screen needs it, and holds
that screen back until the load ends. To keep the line that shows a new picture
from appearing late, the player loads ahead of the story:

- After screens are drawn, `createLookaheadPlan` in
  `scripts/playerAssetLookahead.js` lists the pictures and sounds of the next
  30 lines the story leads to. A jump among a line's own actions
  (`sectionTransition`, `resetStoryAtSection`, `jumpToLine`) is always taken,
  so the plan follows it to its target and leaves out the lines behind it. The
  plan ends at such a jump when its target is unknown. A jump inside a choice
  item, an event, a conditional branch, or a random outcome may not be taken,
  so the plan adds the first 5 lines of every such target, because the
  player's pick or the draw is unknown. The same goes for the buttons of a layout or control the line
  shows, such as the Start button of a title screen. `jumpToLine` targets
  start at the line it names, and a jump that names only a scene starts at the
  scene's initial section.
- The plan starts at the line the engine last entered. The engine announces
  each line in a `handleLineActions` effect that carries the position;
  `watchLineEntries` reads it from there, because `selectSystemState()` copies
  the whole engine state. That selector is read once at most, when no line
  has been announced yet.
- Reading the assets of a line is slow, so one pass reads lines for 4 ms
  (`LINE_SCAN_BUDGET_MS` in `scripts/main.js`) and the plan grows over the
  next passes. Nothing is freed while the plan is short. A pass that fails is
  run again twice and its screens are kept for the next pass.
- `scripts/playerAssetPreloader.js` loads that list in the background, one
  asset at a time, and starts nothing while a screen waits for its own assets.
  A screen that needs an asset right away loads it directly, as before. A
  background load that fails is tried again by a later plan and dropped after
  3 failures in a row. A screen that needs an asset while its background load
  is under way waits for that load, and loads the asset once more itself if
  the background load fails.
- Loaded pictures may hold 512 MB of decoded pixels
  (`MAX_LOADED_IMAGE_BYTES`), and the plan may claim half of that. One
  3840x2160 picture is 32 MB and a sheet of animation frames can be twice
  that, so the limit has to hold several of them. A picture that does not fit
  in what is left of the plan is left out and the plan goes on with the lines
  after it. `createAssetSizeLookup` counts four bytes per
  pixel, takes a spritesheet as the whole sheet, and assumes 16 to 1
  compression for a picture of unknown pixel size.
- Loaded sounds may hold 512 MB of decoded samples
  (`MAX_LOADED_SOUND_BYTES`), counted on their own so music does not push
  pictures out, and the plan may claim half of that. A sound is decoded whole
  at about 23 MB a minute in stereo, whatever its file size, so without a
  limit every voice and track played stays in memory. `createAssetSizeLookup`
  counts a sound from the length its sound or voice resource stores, as
  stereo at 48 kHz with four bytes a sample. Without a length, it counts 24
  times the file size for a compressed file (128 kbit/s) and 2.2 times for a
  WAV file. A sound longer than about 11.6 minutes does not fit in the plan, so
  it loads when the line that plays it is shown.
- Whether a file is a picture or a sound comes from the type the package
  lists. A file listed under another type is looked up in the project's
  pictures and sounds (`createAssetKindLookup`), and once loaded, the type
  found in its bytes decides.
- Past its limit, the pictures or sounds used longest ago are freed with
  `routeGraphics.unloadAssets`. Assets of the current screen, the screen
  before it, every screen drawn since the last pass, screens waiting to be
  drawn, and the plan are never freed. Music stays on every screen while it
  plays, so it is never freed under it; a voice is freed once two screens
  have passed it. A screen is the same screen as the one before when the
  story did not enter a line for it, such as a hovered or toggled button, or
  when it only adds or removes assets. A freed picture or sound loads again
  when the story returns to it.
- `scripts/playerBundleAssetLoader.js` tracks which assets are loaded. An
  asset counts as missing from the moment it is freed, and a reload waits for
  the graphics engine to finish freeing it.

`tests/services/playerAssetLookahead.test.js` covers the plan, the sizes, the
position tracking and the freeing rules, including random stories;
`tests/services/playerAssetPreloader.test.js` and
`tests/services/playerBundleAssetLoader.test.js` cover the background queue
and the loader. `bun run test:player-lookahead` plays a generated story of two
sections with music and a voice on every line in the built player in Chromium
and WebKit: it stops answering package reads and checks that the next
pictures and voices, across the jump to the second section, are already
loaded, then plays past both limits and checks that freed pictures and voices
are read again, that no sound is played while it is not loaded, and that the
music is read once. It then runs skip mode through the story and checks that
it continues in order. Its picture files are 1920x1080 and listed as
3840x2160 in the project, and its one-second voices are listed as about 40
seconds long, which are the sizes the player counts, so the story passes the
limits without decoding that much.

### Web Export Connection And Storage

A web export reads `package.bin` over the network and saves in the browser's
storage, and either can fail while the game runs. Native players, which are the
ones whose host page provides `createPersistence`, have both on the device:
they read the package without retries and show a failed load or save of their
database as an error screen.

Downloads:

- `scripts/playerPackageFetch.js` is the `fetch` the range reader uses in a web
  export. It tries a download again after 1, 2, 3, 4, and 5 seconds when the
  request fails, the server answers 408, 429, or 5xx, the body ends early, or
  nothing arrives. Other answers, such as 404, are final. It tries again at
  once when the browser reports that it is back online.
- Nothing arriving counts as a failure after 20 seconds the first time, 35 the
  second, and 50 the third, which is the last. A server that is slow to start
  its answer is therefore waited for, and one that never answers is given up
  on within two minutes.
- A browser queues requests past its limit per host. A download therefore
  counts as stalled only when no other download receives anything either, and
  a slow download has no limit on its whole length.
- After the last try the error is a package connection error
  (`isPackageConnectionError`). The player then shows that the connection was
  lost, with a Try Again button, which continues where the player stopped:
  opening the package, loading the first screen, or drawing the screens in
  `scripts/playerRenderQueue.js`, which keep their order. While the game is
  running, the message stays until those screens are drawn, and a ring turns in
  the button.
- Loading ahead uses the same retries in the background and never shows an
  error. A screen that joins such a load does not start the tries over.

Storage:

- `scripts/playerBrowserPersistence.js` wraps Route Engine's IndexedDB
  persistence. When storage is missing, refused, or silent for 10 seconds, the
  game starts with no saves, and nothing is written during that visit: Route
  Engine writes all save slots at once, so a write would replace saves that
  could not be read. Saving and loading still work from the engine's memory.
- A failed operation is run once more on a new connection, because browsers
  close connections to storage. A save that fails again leaves the stored data
  as it was, and later saves are still tried.
- In both cases the player shows a notice that new progress will be lost. It
  takes no taps and goes away after 10 seconds, and there is one at a time.
  Every later save that is not stored shows it again, because the slot looks
  saved. Each new line of the story also writes how far the player has read.
  Those writes, and those of settings and variables, show the notice only for
  the first failure until storage works again.

`tests/services/playerPackageFetch.test.js`,
`tests/services/playerBrowserPersistence.test.js`, and
`tests/services/playerStartup.test.js` cover this. `bun run
test:player-web-hosting` plays a generated story in the built player inside
another site's page in Chromium and WebKit, and in Firefox with
`BROWSER=firefox`, while reads fail and storage is refused.

Service boundary test:

- if code needs store setters/selectors, refs, `render()`, or page event
  payloads, it is not service code; it belongs in `src/internal/ui/` or a page
- if code wraps router, DB, file picker, updater, browser storage, or similar
  external/platform APIs, it is client code; it belongs in `src/deps/clients/`

### Placement Decision Order

When deciding where new code goes, apply these rules in order:

1. If it owns one route or screen, put it in `src/pages/`.
2. If it is reusable visual UI, put it in `src/components/`.
   `src/components/<name>/` is limited to Rettangoli FE component files only.
   Do not add ad hoc sibling helper modules there.
3. If it owns low-level DOM or browser-native behavior, put it in
   `src/primitives/`.
4. If it is shared UI/page/store/handler glue and may touch refs, render,
   stores, RxJS, `appService`, `projectService`, or event subjects, put it in
   `src/internal/ui/`.
5. If it changes project meaning, command semantics, state semantics,
   projection, tree behavior, or layout semantics, put it in
   `src/internal/project/`.
6. If it is a small pure app-owned helper that is not project-specific and not
   UI orchestration, put it in `src/internal/`.
7. If it is a handler-facing service or a service adapter, put it in
   `src/deps/services/`.
8. If it is a low-level platform/external adapter, put it in
   `src/deps/clients/`.

If something does not fit cleanly, do not invent a new top-level bucket. Refine
one of these existing boundaries instead.

## Stable Boundaries

### UI Structure

Most pages and many components use Rettangoli’s fixed file pattern:

- `*.view.yaml`
- `*.store.js`
- `*.handlers.js`

Allowed component-folder files are Rettangoli FE files only, for example:

- `*.view.yaml`
- `*.store.js`
- `*.handlers.js`
- optional FE companion files such as `*.schema.yaml`,
  `*.constants.yaml`, or `*.methods.js`

Do not place ad hoc helper modules, editor-specific orchestration files, or
other non-FE support files inside `src/components/<name>/`.

If code is shared or specific but is not itself one of the component FE files,
put it somewhere else based on ownership:

- `src/internal/ui/` for shared UI/store/handler orchestration
- `src/internal/project/` for project semantics
- `src/internal/` for small pure app-owned helpers
- `src/deps/services/` or `src/deps/clients/` for service/client-owned code
- the owning page folder when the code is page-specific

The intended split is:

- `view`: declarative structure
- `store`: UI-local state and derived display data
- `handlers`: orchestration

### Fullscreen Resource Previews

Fullscreen resource previews must use `rtgl-dialog open layout=fixed bare
p=none`, with the preview surface in `slot=content`. A fixed element with a
high `z-index` remains outside the browser's modal layer and becomes inert
when an editing or selector dialog is open. Keep the underlying dialog mounted
to preserve its draft, and stop propagation of the preview dialog's `close`
event so dismissing a preview does not also close the editor. Video previews
must expose a close button because the video surface consumes taps for playback.

Shared image thumbnails must cancel native `dragstart` through a normal view
event listener. Inline handlers such as `ondragstart` are blocked by Android's
Content Security Policy. An uncancelled image drag can capture WebView input
when a long press opens a preview. Validate repeated opening and closing with
native Android long presses; synthetic clicks alone do not exercise this path.

### Command-Line Dialog Spacing

Command-line dialogs use `md` (8px) padding on desktop and mobile. Keep the
breadcrumb, content, resource picker, and footer aligned with `ph=md`, and
use `pv=md` on the outer content container. Forms use `ph=md pv=none`, or
`ph=none pv=none` when their parent already provides the horizontal padding.
Nested audio editor dialogs explicitly use `p=md` instead of the UI library's
default padding. Preserve the existing gaps between controls and bottom scroll
spacers when applying this pattern.

Command-line footers use `ph=md pt=md` and `flex: 0 0 auto`: 8px above the
buttons separates them from the scrolling content, and the outer `pv=md`
provides 8px below. Do not add another bottom gap at the dialog-surface level.
`systemActionsDialogSurface` adds only `env(safe-area-inset-bottom, 0px)` to
panels that reach the screen edge, so actions clear the mobile home indicator.
Keep this inset inside the panel's border-box height and do not repeat it in
individual command-line components. The 240px form spacers serve scrolling
content and do not provide clearance for pinned footers.

### Page Scroll Spacing

Most vertically scrolling pages should provide space below their final content
item on desktop and mobile. Users must be able to scroll the last item above
bottom navigation and floating controls, rather than stopping flush against the
bottom edge.

For ordinary page content, follow Project and Config: append
`rtgl-view h=240 aria-hidden=true` with `style="flex: 0 0 240px;"` inside the
scrolling container. The spacer must participate in scroll height and must not
shrink. Keep fixed navigation outside that container. Reuse equivalent spacing
already supplied by a page or shared component; do not stack duplicate spacers.
Forms with their own bottom-spacer support should use that API. Fixed canvases
and intentionally non-scrolling surfaces are exceptions.

### Handler Lifecycle State

Handler modules must be safe for multiple mounted instances at the same time.

Do not use:

- module-scoped mutable runtime state in `*.handlers.js`
- `refs.__...Runtime`
- cleanup functions, callbacks, or service instances in store

Preferred options:

- `handleBeforeMount` cleanup closures when one lifecycle owns the state
- RxJS streams/subscriptions for project or collab lifecycles
- RxJS stream composition for short-lived app-level event windows such as key
  chords
- explicit top-level store fields only for plain local values such as timer ids
  or cache entries

### Browser Side Effects

Page and component handlers must not reach for browser globals directly for
cross-cutting side effects such as:

- global focus changes
- history manipulation
- global listeners
- DOM queries outside the local owned surface

Put those behind:

- `src/deps/services/shared/*`
- `src/deps/clients/*`
- `src/primitives/*`

Allowed exceptions:

- local DOM behavior inside a primitive
- local DOM behavior inside a component that owns that DOM editing/interaction
  surface

### Project Rule Ownership

`src/internal/project/` owns:

- project meaning
- command semantics
- invariants
- state projection
- tree behavior
- layout semantics

It is intentionally constrained to five canonical files:

- `commands.js`
- `state.js`
- `projection.js`
- `tree.js`
- `layout.js`

Prefer merging related project helpers into those files over creating sparse
new `src/internal/project/*` modules.

If a rule changes what a project means, it belongs in `src/internal/project/`, not in
stores or handlers.

### Domain Command Family Direction

Project-authored collection items should converge on the generic
`resource.*` family unless they are truly document-internal structures.

Use `resource.*` for collection-level lifecycle such as:

- create
- rename
- move/reorder
- delete
- duplicate

This applies to normal resource collections and also to authored collections
such as:

- `variables`
- `layouts` at the collection/item level

Keep separate command families only where the structure is not just a
collection item lifecycle. Current examples:

- `scene.*`
- `section.*`
- `line.*`
- `character.sprite.*`
- `layout.element.*`

The intended model is:

- `variables` belong under the generic resource family
- `characters` use `resource.*` for character lifecycle
- `character.sprite.*` remains separate for internal character sprite tree editing
- `layouts` should also use `resource.*` for collection lifecycle
- `layout.element.*` remains separate for internal layout document editing

### Platform Ownership

Platform-specific differences belong in:

- `src/deps/clients/*`
- `src/deps/services/web/*`
- `src/deps/services/tauri/*`

Do not scatter platform conditionals through page handlers or domain code.

### Project Data Ownership

Project `name`, `description`, `language`, and `iconFileId` are owned by the
project-specific DB `app` store as `projectInfo`, not repository state.

Release packaging metadata is stored independently under `platformDetails.web`,
`platformDetails.windows`, and `platformDetails.macos` in the project-specific DB
`app` store. No platform record exists until the user explicitly adds that
platform from Platform Details and submits its prefilled create form. Opening or
cancelling the form does not persist a record. Form defaults copy the project
name. The macOS default also copies the project icon. The Windows icon starts
empty, is required, and is uploaded through a 256-by-256 crop before the
platform can be created. The Web identifier starts blank, is required and
editable, and controls browser
save-data identity; older stored Web records are backfilled once from
`projectInfo.namespace`. The Windows and macOS identifiers start blank and are
both required and editable. Changing the macOS identifier changes the exported
app and save-data identity, so builds using different identifiers do not share
saves.
The Web record may also name two optional project files,
`loadingBackgroundFileId` and `startBackgroundFileId`. Web export re-encodes
them and inlines them into the exported `index.html`, so they show before the
player script and package load. Each image must have the project's aspect
ratio; the picker rejects any other shape, so the image lines up with the game
canvas. A
loading background replaces the loading text and progress bar, which stay in
the page for assistive technology only. A start background fades in over the
loading image and replaces the start prompt text; `loadingFadeDuration` and
`startFadeDuration` set, in milliseconds, how long that fade and the fade into
the first scene take: 0 to 2000 in steps of 100, picked from a list, and 0
(no fade) by default. Without a start
background, the start screen
keeps the loading background and the prompt. Creator versions that do not know
these fields drop them when they save Web platform details.
Preview records stored under the former
`releaseInfo.<platform>` keys are copied into the `platformDetails.<platform>`
namespace when read. A later project icon update fills an existing macOS
platform icon only while it remains empty; Windows always requires a separately
uploaded icon. The records otherwise have no cross-platform synchronization or
delete flow. Platform exports validate the matching record and show its values
in a read-only confirmation dialog before opening a save picker or starting
the export. Web metadata is emitted into `index.html`,
`manifest.webmanifest`, and the bundle instructions; Web export uses the Web
Application Name and project-owned icon. The same Application Name is used for
the manifest `name` and `short_name`. Web theme and startup background colors
use fixed runtime defaults. The icon is emitted as 192px and 512px PNGs. HTML
uses the 512px PNG as its favicon, and the manifest references both sizes.
Windows metadata is
stamped into the portable executable's version resources and the NSIS
installer's version keys. The player reads the stamped application identifier
before Tauri initializes, so WebView2 and native saves use the Windows Platform
Details identifier. Legacy shared shell saves are not automatically migrated.
macOS metadata is stamped into `Info.plist` using
`CFBundleGetInfoString`, `NSHumanReadableCopyright`,
`LSApplicationCategoryType`, and the app-owned `RouteVNPublisher` key.

That means:

- use `projectService` project-info helpers for those fields when a project is
  open
- keep app-level `projectEntries` as duplicated cached listing data only
- do not treat repository state as the source of truth for project info

Project identity has an important split:

- projected `state.project.id` comes from the current app project context, not
  from repository state
- project-specific DB `projectInfo.id` is the source of truth for canonical
  project identity on new projects
- app project entries should mirror that id for routing/listing, but they are
  not the ownership source
- committed repository event history in `project.db` still stores `project_id`
  per committed row
- browser-hosted bundle save identity uses
  `platformDetails.web.applicationIdentifier`
- `projectInfo.namespace` backfills older stored Web records without that
  identifier
- native Windows player save identity uses the stable Tauri application
  identifier and one unpartitioned `runtime.db`

For the current full contract, see
`docs/platform/06-project-identity-and-metadata.md` and
`docs/platform/11-windows-player-runtime-persistence.md`. The native runtime
row value contract is in
`docs/platform/12-windows-player-runtime-key-value-contract.md`.

### Exceptional Project Content Patches

Project content patches are narrowly scoped repairs for specific data written
by a released RouteVN Creator template. They are not a general schema migration
layer and must not bypass creator-model commands.

The current marker, exact legacy-value predicates, no-op rules, remote-sync
gate, failure semantics, implementation map, and checklist for any future patch
are defined in `docs/platform/14-project-content-patches.md`. Treat that file as
the required contract when touching content-patch behavior.

## Current Canonical Patterns

These are the current patterns we want new work to align with. They are more
implementation-shaped than the stable boundaries above, so they may evolve over
time, but they are the current standard.

### Layout Modes

The app has three layouts:

- desktop: the pointer UI (`uiConfig.id === "normal"`), chosen at startup
- mobile: the touch UI (`uiConfig.id === "touch"`), chosen at startup
- touch landscape: the touch UI on a tablet in landscape

Touch landscape requires an app window at least 768 logical pixels wide and
wider than it is tall. The minimum width checks that the window has
tablet-sized room for side-by-side panes; the aspect ratio checks that it is
landscape. Unlike the other two layouts, it changes at runtime as the device
rotates or the window resizes.

To adapt UI for tablets, read the flag from `appService`:

- `appService.isTouchLandscape()` returns the current flag.
- `appService.subscribeTouchLandscape(listener)` calls `listener` with the
  flag once window metrics load, then only when it flips. It returns an
  unsubscribe function.

Keep the flag in the store and subscribe from `handleBeforeMount`:

```js
export const handleBeforeMount = (deps) => {
  const { appService, store, render } = deps;
  return appService.subscribeTouchLandscape((isTouchLandscape) => {
    store.setTouchLandscape({ isTouchLandscape });
    render();
  });
};
```

Change styles rather than remounting when the flag flips. Only iOS and Android
report window metrics, so the flag is always `false` on web and desktop.

The flag comes from `src/deps/services/shared/touchLayoutService.js`, which
applies `isTouchLandscape` from `src/internal/touchLayout.js` to the full
app-window bounds from `windowMetricsClient`. Those bounds ignore keyboard
occlusion. The thresholds live only in `touchLayout.js`; code that already
keeps window metrics for other sizing, such as the scene editor, calls
`isTouchLandscape` directly. Do not use `screen.orientation`,
`window.orientation`, screen dimensions, or device sensors: they describe the
device, not the window, so they are wrong in iPad Split View, Stage Manager,
and Android multi-window.

Phones are locked to portrait, so they never enter touch landscape. Width
cannot separate phones from tablets in landscape, where a large phone is about
956 wide and a small Android tablet about 960, so the lock uses the shorter
side:

- iOS: `UISupportedInterfaceOrientations` lists only portrait for iPhone, and
  `UISupportedInterfaceOrientations~ipad` keeps every orientation.
- Android: `MainActivity` requests portrait while the display's smallest width
  is below 600dp, Android's `sw600dp` tablet boundary. See
  [Android orientation](android.md#orientation).

### Resource Pages

Resource pages should stay explicit at the page level.

Static image cards, sprite pickers, and compact sprite/texture previews prefer
`thumbnailFileId`, falling back to `fileId` only when no thumbnail is recorded.
Full-size image previews use the original file. Animated spritesheet previews
also use the original atlas because their frame coordinates refer to that image.
Character avatars have their own uploaded file and no separate thumbnail.

Images and character sprite cards and detail panels pass the original file ID
to `rvn-file-image` for integrity checks. The preview stays hidden until the
thumbnail and original pass their saved size/SHA-256 checks. Missing or changed
files show a warning and re-upload guidance instead of a stale thumbnail.
Checks read bytes without decoding the original image, run serially, and share
in-flight requests. Legacy records without a saved hash cannot detect same-size
changes; checking never creates a new baseline. Replacing the original triggers
a fresh check even when its thumbnail ID stays the same.

`node tests/images/images.integrity.browser.mjs` verifies warnings, recovery,
and the absence of thumbnail flashes against the running watch server.

Font previews use the existing verified font reader and show a warning with
re-upload guidance when loading fails. The Fonts grid, detail panel, and edit
preview share this behavior. A replacement file ID starts a fresh check and
clears the warning on success. `node tests/fonts/fonts.integrity.browser.mjs`
checks missing/changed fonts and replacement recovery.

Touch resource grids default to two columns below 768 CSS pixels of viewport
width and six columns at 768px or wider. Phone/tablet sizing is separate from
touch input mode. Omit `default-items-per-row` on touch page branches so the
shared `resourceGridDefaults.js` helper can choose the default and update it on
resize or Split View changes. Explicit defaults and saved `.mobileItemsPerRow`
preferences take precedence; automatic defaults are not persisted. Desktop
defaults and full-width resource lists keep their existing behavior.

The Images page shows its file explorer as a persistent 300px left pane on
tablet landscape instead of the hamburger-opened overlay. It uses the scene
editor's breakpoint: touch windows at least 768 logical pixels wide and wider
than tall, measured from native window metrics (`windowMetricsClient`). Portrait
and phone windows keep the hamburger and overlay. `mobileResourcePage.js` owns
the state and the `showTabletLandscapeExplorer` / `showMobileMenuButton` view
flags; a page opts in by exposing `setAppWindowMetrics` and
`selectIsTabletLandscape` from its store and calling
`mountMobileResourceWindowLayout(deps)` from `handleBeforeMount`. Selecting an
item in the pane syncs the grid but keeps the mobile detail sheet suppressed,
matching the overlay explorer. Other resource pages are unchanged until they
opt in. The pane is `rvn-tablet-explorer-panel`, with the explorer in its
`content` slot: the button on the right of its title (**Files**, or
**Elements** in the layout editor) hides it to a 48px strip holding only the
button that shows it again. The explorer stays mounted while hidden, and the
choice is shared by every page through `resourcePages.tabletExplorerCollapsed`.

On tablet landscape the About, Config, Tutorials, and Project pages center
their content in a 640px column (the Projects page column width). Their headers,
scroll containers, and scrollbars still span the window; the column comes from
`buildTabletLandscapeContentColumnStyle`, which adds horizontal padding of
`max(gutter, (100% - 640px) / 2)`. Each store tracks window metrics through
`setAppWindowMetrics`, and each page mounts them with
`mountMobileResourceWindowLayout(deps)`. Portrait, phone, and desktop layouts
are unchanged.

On touch layouts (phone and tablet) the layout editor shows its element list
inline below the canvas instead of in a full-page overlay. The panel under the
canvas takes turns showing the Preview section, the **Elements** list, and the
selected element's edit panel, and the page opens on the Elements list.
**Edit** and **Preview** tabs in the header switch the panel: Edit is selected
while it shows the list or an element's edit panel. Choosing Edit goes back to
the element selected on the canvas, or opens the list when none is; choosing
Preview shows the Preview section and keeps the canvas selection. Going to the
list, from Edit with nothing selected or from the back button in an element's
edit panel header (styled like the navbar's), unselects the element on the
canvas. A press on empty canvas while Edit shows an element unselects it and
also goes to the list, staying in Edit; in Preview it stays in Preview. Square up and down arrow buttons on the right of the list title step
the highlighted element through the visible rows (the explorer's
`navigateSelection`, which marks its `item-click` with `source: "navigation"`),
so the list stays open while the canvas selection follows. Picking an element
closes the list and shows its edit panel. The Preview section stays mounted but
hidden behind the other two, so unsaved preview settings survive. On phones
(`isTouchPhone`: touch windows under 600 logical pixels on their short side,
outside touch landscape), undo and redo move from the navbar to the right of
the Elements list header, after the up and down buttons, and of an element's
edit panel header; Preview shows neither. Tablets keep them in the navbar. On tablet landscape the Elements list is
instead a persistent 300px pane on the left (without the step buttons), the
header tabs are hidden, and selecting there goes straight to the element's
edit panel.

On desktop and tablet landscape the edit panel and the Preview both live in a
right panel (`rvn-resizable-panel` with `show-on-touch`), with **Edit** and
**Preview** tabs (`rtgl-tabs`) at the top; a secondary save icon button (**Save
Preview**) sits on the right of the header while Preview is showing. Both
bodies stay mounted and are
shown or hidden by style so unsaved preview settings and scroll positions
survive. Selecting an element (explorer, canvas, or stepping) switches to Edit
and clearing the selection switches back to Preview; a click outside the canvas
with nothing selected leaves the tab as it is. With the panels out of the
center column, the canvas is vertically centered in a workspace-height box
(`container-type: size`) and sized from the full height (`formatCanvasMaxWidth`);
phone and portrait keep the stacked half-height layout.

In those right-panel layouts the canvas header has zoom out, zoom in, and a zoom
level that fits and recenters the canvas when pressed (10% to 1000% of the
fitted size). The workspace is `rvn-zoom-viewport` (`src/primitives/`), which
places the canvas with a translate and no bounds, like a design tool canvas: two
fingers pinch around the point between them and drag to pan, and one finger
pans from the empty workspace. As on the scene map, the mouse or a pen pans only
while Space is held, anywhere in the workspace: a layer in the viewport's shadow
root then covers the canvas with the grab cursor, and releasing Space ends the
drag. Space starts this only while the pointer is over the workspace and no
field is focused. The viewport then stops Space and its key repeats in the
window's capture phase, so a focused tab or button never acts on them; acting
on every repeat re-renders the page and makes the canvas flicker. It does not
cancel them: macOS WebKit hides the cursor until the mouse moves after every
key press a page handles, which hides the hand and makes it flicker through a
drag. Instead focus moves to the pan layer, so Space's default action (scrolling
from the focused or last clicked element, or pressing a focused button) has
nothing to do. The middle mouse button pans anywhere, as on the scene map. The wheel never pans: over the empty workspace it zooms 10% per
step around the pointer, as on the scene map, and over the canvas it reaches the
canvas unchanged. ctrl + wheel (a trackpad pinch) zooms anywhere. One finger
on the canvas still edits; a first finger that already touched it gets a
`pointercancel` when the second lands. As a defensive guard, a finger that
lands while no other is down (a primary touch) clears the fingers the viewport
still tracks, since one of them lifted without its `pointerup` reaching the
viewport; otherwise a one-finger drag would pinch around the lost finger. If
that cuts a pinch short, the viewport still reports its zoom. The likely cause
is iOS taking over a long press, but iPad testing never logged a lost finger,
so it is unconfirmed. The viewport keeps `--canvas-zoom`,
`--canvas-x`, and `--canvas-y` in its shadow root, reports a gesture's final
zoom with `zoom-change`, and keeps the canvas centered until a gesture moves it.
The canvas draws at the project resolution, so high zoom looks soft.

Number fields in the edit panel's popovers (X, Y, and the other transform
values) preview on the canvas while you slide, type, or pick a preset: the panel
emits `preview` from the form's live `form-input` events and `preview-cancel`
when the popover closes. The page keeps the previewed item as an overlay on the
canvas state only, so nothing is saved until **Submit**; closing the popover
without submitting puts the element back. The popover is rebuilt only when the
values or the resolution change, since a rebuild remounts its form and would
end a slider drag; other props, such as the element metrics that change on
every preview, leave it alone.

In the layout editor a popover redraws only the canvas as its value moves. The
Preview tab gets the layout as it is saved (`previewLayoutState`), whose
elements stay the same object, so the hidden preview does not sync again. The
canvas reads the repository state without ensuring the repository, which the
page has done and which validates the whole project. The page keeps the
selected element's metrics when a render reports the same ones, so the edit
panel's props stay as they were and the panel does not redraw for a move that
changes none of them.

The edit panel labels Position X and Y, Width and Height, the text style
selects, the sound boxes, the typewriter's Effect, the indicator's images, and
the images above their fields. An image shows as a 16:9 card as wide as one of
the panel's two columns, with its name below: `rvn-image-card`, the image or a
slotted preview on a transparency grid with its name, which the indicator dialog
uses too. On touch, its image and sound pickers show up to four a row, each at
least 120px wide (`createSelectorGridStyle`'s `minColumnWidth`): four on a
tablet, two on a phone. The panel ends with the 240px scroll spacer. A select
shows its clear button when its item is `clearable`; clearing the Hover or
Clicked text style removes it.

A visibility condition or conditional override sums up in parts
(`getVisibilityConditionSummaryParts`): its target, the operation by the
dialog's own label, and its value, as True or False for a Boolean. The panel
shows them as chips of their own look from the theme's tokens: the target
muted, the operation an outline, and the value the accent. Both dialogs list
their targets by section, System first, then each variable folder. A
conditional override's card shows its condition and attributes under small
labels; clicking it opens the condition dialog, and its right-click menu deletes
it. The dialog lists the attributes below the condition and edits them as a
draft (`draftSet`), which its Save saves with the condition, so a new override
can have its attributes before it is saved. The indicator dialog's width,
height, and offsets are sliders whose range reaches the picked image's size
and the saved values, since a slider also bounds a typed value.

X, Y, rotation, scale, and opacity popovers have a slider, a **Presets** menu,
and four step buttons (`support/layoutEditPanelSliderPopovers.js` holds each
field's range, presets, steps, and default). X and Y run from half the
project's width or height before the edge to half past it, rotation a half turn
each way, and scale from 0 to 2, each reaching further to a value already
outside; opacity stays between 0 and 1. The step buttons move by the mouse
wheel's step and Shift's larger one, and keep stepping while held
(`src/primitives/holdRepeat.js`), taking the value into the form in place. Scale
popovers also keep the aspect ratio by default: the other scale moves in
proportion, sent as the events' `linkedValues`, which the layout and transform
editors apply with the named change.

`rvn-slider-value-field` is the same popover for one number elsewhere, such as
the text style editor's numbers: a value that opens the slider, the **Presets**
menu, and the four step buttons, which keep stepping while held. It sends
`value-input` as the popover's value moves, `value-change` on **Submit**, and
`value-cancel` when the popover closes without it. Its `field` prop gives the
steps, range, bounds, default, presets, and unit, and the shared
`src/internal/ui/sliderPopover.js` turns those into the slider's range, the
step buttons, a stepped value, and the Presets menu's items for both popovers.

An editor page's undo history outlives the page. Each editor keeps its
history in its page store while it is open and hands it to
`appService.retainEditHistory` as it is left, and takes it back with
`appService.getRetainedEditHistory` when the same item is opened again, so
leaving an editor and coming back keeps undo and redo. Only one history is
kept, in memory (`src/deps/services/shared/retainedEditHistoryService.js`): it
belongs to the last editor and item an edit was recorded in
(`getEditHistoryOwner`, such as one layout, one scene, or one transform), and
it is dropped when another editor, or the same editor on another item, is left
with steps of its own. An editor left without an edit keeps the history that
was there. The history belongs to one project and is dropped when an editor
opens in another, since copies of a project share item ids. A step can refer to other items,
such as a text style's font, and the project refuses a save that refers to an
item that is gone, so the history is also dropped when any item the project
held as the page was left has been deleted since (scene lines and layout
elements apart, which only their own editor changes). The scene editor does the same when it switches scenes without
leaving. Editors whose steps hold the whole item (animation, audio effect,
transform, particle, text style) also keep the item as they left it, and
`resumeEditHistory` uses the kept history only while the item still matches,
so undo never puts an old version over a change made somewhere else. Layout
and scene steps restore only the elements or lines they touched and are
dropped when they no longer apply, so their history is kept whatever the item
holds. The spritesheet editor's steps hold pictures it has only while it is
open, so its history is not kept; its edits still end the history kept for
another editor (`appService.clearRetainedEditHistory`). An editor opened
inside another page, such as a visual's layout editor in the scene editor,
is not part of this: a history it has lasts only while it is open and never
replaces the kept one.

The layout editor has undo and redo for element edits: canvas moves, resizes,
rotations and nudges, edit panel fields, show and
hide, and the explorer's create, rename, delete and reorder. The history lives
in the page store (`src/internal/editHistory.js` for the steps,
`src/internal/project/layout.js` for element snapshots). Each step holds snapshots of the elements an edit touched, from the
page's own data before and after; edits to one element less than a second apart
are one step. Undo and redo behave like an edit: the page applies the restored
elements at once, then saves them. A step that only changes element data goes
through the waiting-edit path, so undoing an edit not saved yet writes nothing;
a step that creates, deletes or moves elements is saved through the page's save
queue, and the store keeps it on top of repository data until it is saved.
Cmd/Ctrl+Z undoes and Shift+Cmd/Ctrl+Z redoes, by the letter the
keyboard layout types, except in a focused field, which keeps its own text
undo, or in an open dialog. An explorer action first saves edits waiting to
save, and undo and redo wait while it runs, so its step holds only its own
change. Preview data is not part of the history.

The layout editor's preview data saves on its own 500ms after the user edits
it, as the layout's or control's `preview` (`saveLayoutEditorPreview`, through
the page's save queue, after element edits), and leaving saves it at once. The
Preview's values, and the preview data a layout draws with them, are in
`src/internal/layoutEditorPreview/` (`createSavedLayoutPreviewData` in
`layoutEditorPreviewValues.js`): the Preview hydrates from the saved data and
derives the rest, such as sample dialogue, and a layout's thumbnail derives it
from the saved data the same way. So the Preview tells the page which data the
user edited (`edited` on `preview-data-change`), and only that is saved; what
it derives when it opens or the layout changes is not, so opening a layout
writes nothing. The page counts edits and the last one saved
(`previewEditVersion`), so an edit made while a save runs, even one back to
how it opened, is saved after it. Comparisons sort keys (`stableStringify`),
since saved data can come back in another order. The preview component does
not hydrate data it already shows: hydrating remounts its forms, and would
take the focus from a field being typed in when the page's save comes back.
The saved dialogue says whether its speaker's name was typed
(`customCharacterName`); if not, the Preview and the thumbnail show the
speaker's current name. Data saved before that holds only the name: a sample
name, in any language of the app, or the speaker's own is not a typed one, and
any other name is kept as typed.

Layout thumbnails are drawn in the background as transforms' are
(`projectService.requestLayoutThumbnails`, `createLayoutThumbnailSource` and
`LAYOUT_THUMBNAIL_VERSION` in `src/internal/layoutPreview.js`). That module
holds what a layout draws with its preview data (`createLayoutPreviewElements`):
the editor's canvas draws it with its selection chrome on top, and a thumbnail
draws it without, from the saved layout and its saved `preview`, at the
project resolution. The render state holds the text styles, colors, font file
ids, images, fragments, and particles the layout draws, so changing one
redraws the thumbnails of the layouts that use it the next time they are
requested. Text that types itself out is drawn in full, sounds are not loaded,
and a layout with particles lets them run first, as long as the effect that
shows its particles soonest needs (`getParticleSettleMs`). Fonts load under the
thumbnail renderer's own keys, as images do, and text styles' font families
are renamed to match: route-graphics names a font face by its key and deletes
it from `document.fonts` when its renderer is freed, so the keys stay valid
font family names. Leaving the layout editor requests the layout's thumbnail
(not for controls, which show none, and not when the page stays open, as
below); the layouts page
requests every layout's when it opens and a new layout's after Add.

The animation editor has undo and redo the same way. Its autosave saves the whole animation, so a step holds the page's
animation (tracks and keyframes per side, masks, and whether camera tracks are
authored) before and after an edit, recorded where every saved edit queues the
autosave (`queueEditorAutosave`). Edits that change the same values less than a
second apart, such as typing a number or dragging a slider, are one step; an
edit that adds or removes a keyframe, property, or mask is always its own step,
and an edit that changes nothing autosave saves is not a step. Undo and redo put
the snapshot back at once and queue the autosave, which skips what is already
saved; a new animation counts as saved as it opened, so undoing its first edit
creates nothing. Keyframes and masks are selected by index, so a selection is
cleared when the restore removes it or moves the keyframes or masks around it.
On phones the **Timeline** and **Preview** tabs sit in the header after the
name, as the other editors' **Edit** and **Preview** tabs do, and the header's
buttons move to the toolbar under the canvas: the zoom button, Loop and Play
on the left, and undo and redo before **Add** on the right; zoom, undo and
redo show on Timeline only. Tablets and desktop keep the buttons in the header and the tabs in the
toolbar. The audio effects editor has the same header, toolbar, and buttons
(`buildTimelineEditorControlsPlacement` in
`src/internal/ui/timelineEditorControls.js`): icon Loop and Play, a zoom
button whose popover holds the timeline zoom slider, and **Add**.
A picked preview image saves through the same autosave (`scheduleEditorAutosave`,
without recording a step), and a save sends the preview images only when they
differ from what is saved. A new animation is created by its first edit, which
takes its preview images along, so a picked image alone creates nothing. The
touch preview dialog closes with Done.
Preview images, a mask still being added, and view state such as zoom and the
playhead are not part of the history, and undo and redo are off while a video
export runs. The shortcuts step aside only for text fields, so they still work
after a slider, checkbox, or select change.

The animations page is a grid of thumbnail cards; selecting one plays its
preview in the detail panel. Animation thumbnails are drawn in the background
as transforms' are (`projectService.requestAnimationThumbnails`,
`createAnimationThumbnailSource` and `ANIMATION_THUMBNAIL_VERSION` in
`src/internal/animationPreview.js`). A thumbnail is one frame of the preview
the detail panel plays, from the saved animation and its saved preview images,
halfway through its duration. The source carries an `animationFrame`: the
off-screen renderer draws the start state, then the animation, holds it at
that time in manual playback, and captures (a transition is prepared twice, as
the detail panel does). The frame is part of the `thumbnailSourceHash` saved
with the thumbnail, so a change to the animation, to its preview images, or to
the time the frame is held at draws it again. The animations page requests
every animation's when it opens, and leaving the animation editor requests
that animation's. A hash on an animation needs `@routevn/creator-model` 1.21.0
(schema 21). Opening the animations page saves thumbnails, so it writes to the
project like an edit does: an older app version then asks to update before
opening that project. An asset package leaves the hash out of its animations,
so those app versions still import it (see `docs/import-packages.md`).

The audio effects editor has undo and redo the same way. It keeps edits on the
page and saves the whole audio effect when the page is left, so a step holds
the audio effect (tracks and keyframes per side) before and after an edit,
recorded where every edit handler ends (`commitAudioEffectEdit`). Edits merge
into steps and select keyframes as in the animation editor. Undo and redo put
the snapshot back at once, and the page saves it on leaving with its other
edits; the page compares it with what was last saved, so undoing back to that
saves nothing. Picked preview sounds save with the audio effect on leaving,
in the same `audioEffect.update`, when they differ from what is saved; they and
view state such as the tab and zoom are not part of the history.

The scene editor has undo and redo for line edits:
text, new, split, merged, moved, and deleted lines, and line action edits.
Section operations are not part of the history; a step whose section is gone
is dropped. A step holds, for each line it touched, its section, index, and
data, or none where it does not exist
(`src/internal/ui/sceneEditorLexical/lineHistory.js`); a moved line touches
only itself. Each section keeps its lines as of its last recorded edit, and an
edit is recorded by comparing the page's lines with those: the editor's
reported changes (an IME composition once it ends), new, swapped, and deleted
lines, and the line action commands. Typing in one line less than a second
apart is one step. Undo and redo put the lines into the section drafts at once
and load them into the editor with `replaceLines`, since setting `lines` keeps
a focused editor's own text; the caret goes where the text changed. The draft
flush saves them, and restored lines are marked (`actionLineIds`) so it saves
their whole actions, not only their dialogue. A line action command reads its
line id before anything is awaited and takes its place in the save queue at
once (`runAfterSceneEditorDraftSave`), so a later save runs after it and
leaving the page waits for it. In its turn it first saves the pending drafts,
without waiting for the save interval, so a new line is stored before its
actions change. It does not run when that save fails outright, or when its
line is then neither on the page nor stored: the line's section could not be
saved, which the save failure alert already says, or the line or its section
was deleted before the command's turn. A command for a line the page still
shows, but the project does not have, is not skipped: the command API refuses
it with `Could not resolve scene partition for line command`, which goes on
to be reported, so a cause that is not known stays visible. However a command
ends, saved, refused, failed or skipped, the actions dialog's line is let go,
since the dialog hides on submit, so that undo is not held off. Commands can wait behind each other, so
the page counts the ones still pending and undo waits for all of them. A draft
that is still dirty afterwards, from typing during the save, takes the
command's saved actions for its line, so the command shows at once and its
step holds only its change. The shortcuts also work in the editor's own text, through
`resolveEditHistoryShortcut`'s `textEditorTagName`; Lexical's own undo stays
off. On phones the keyboard toolbar has Undo and Redo, which keep the
keyboard open, and a More menu with Preview, Sections, and Settings; the menu
closes the keyboard and follows the toolbar down.

Transforms are edited on their own page, `/project/transform-editor` (the
`t` payload holds the transform id), which opens from the transforms page like
the audio effects editor; the transforms page's dialogs only add a transform
and edit its name, description, and tags. The page has the layout editor's
header (back, name, undo and redo, zoom), canvas workspace, and right panel
with **Edit** and **Preview** tabs. As in the layout editor, the panel stays
on the right in tablet landscape and moves under the canvas on phones and in
tablet portrait, while the canvas stays in place. On phones, again as in the
layout editor, the **Edit** and **Preview** tabs sit in the header after the
name, and undo and redo in the header under the canvas, in Edit only; that
header is hidden in Preview but stays in the page, since the virtual DOM keys
elements without an id by their place, and removing it would rebuild the
panels after it (the form would lose its scroll and local state). Tablets
keep the tabs over the panel and undo
and redo in the header (`buildEditorPanelPlacementViewData`, which the
particle and text style editors share). Edit holds
`rvn-layout-edit-panel mode=transform`, whose popovers preview on the canvas
as in the layout editor, and draws the scene editor's custom transform editor
outline on the canvas (`createBackgroundTransformEditorCanvasState` and the
drag helpers in `src/internal/ui/sceneEditor/backgroundTransformEditor.js`):
the border moves the target and an edge handle scales it evenly around its
anchor. Arrow keys nudge the target on Edit, ten pixels with Shift. Preview
holds the preview background and target, and draws the same canvas without
the outline: the background image, or a gray screen, and
the target, or a light gray square. The target card first asks for an
**Image** or a **Character Sprite**. A character sprite is picked in
`rvn-character-sprite-selector`, a character and then one sprite per sprite
group (the sprite group helpers it shares with the scene editor are in
`src/internal/characterSpriteSelection.js`), and saves as
`preview.target: { characterId, sprites: [{ id, resourceId }] }`. The canvas
draws it as scenes draw a character: a container placed by the transform with
the sprites stacked from its top-left corner, the first at the bottom.

Preview images and character sprites follow the asset failure policy. Each
loads on its own, with `verifyImageIntegrity`, so one that cannot be read,
fails its integrity check, or does not decode is left out (the gray screen,
the light gray square, or the character without that sprite shows in its
place), warned about once with the shared asset warning, and not read again
while the page is open; the rest of the canvas stays editable.

Edits and picked preview images save on their own 300ms after the last
change, and leaving the page saves waiting changes at once (saves run one at
a time through `enqueueSceneEditorPersistence`). A pick saves once its
picker's OK is clicked; until then the canvas shows it, but the saved preview
keeps what the slot showed before. Undo and redo work as in the audio effects
editor: a step holds the transform's values before and after an edit, a drag
is one step, and preview images are not part of the history.

Transform thumbnails are drawn in the background, never while navigation or
an editor waits. `projectService.requestTransformThumbnails({ transformIds })`
queues them (all transforms when none are named) in the editor thumbnail
service (`src/deps/services/shared/editorThumbnailService.js`), which runs one
job at a time. Each job builds the transform's preview from saved data alone
(`createTransformThumbnailSource` in `src/internal/transformPreview.js`, the
same render state the editor's Preview tab draws) and hashes it: the SHA-256 of
`TRANSFORM_THUMBNAIL_VERSION` and that render state (`createThumbnailSourceHash`
in `src/deps/services/shared/thumbnailSourceHash.js`, over `stableStringify`
from `src/internal/stableStringify.js`). The render state holds the
transform's values, the project resolution, and the preview images' file ids
and sizes, so replacing an image's file changes the hash, while a name or tag
change does not. Checking a hash is cheap and does not wait; only when it
differs from the transform's `thumbnailSourceHash` (creator-model 1.16.2) does
the job wait for the app to be idle, read the transform again, and draw: it
loads the preview images with `verifyImageIntegrity`, renders off screen
(`src/deps/clients/web/editorThumbnails.js`), scales the frame's pixels
straight into the thumbnail (route-graphics `extractCanvas`, from 1.47.0)
without encoding a full-size PNG, and saves the JPEG thumbnail with its hash
in one `transform.update`. Jobs share one off-screen renderer, freed once the
queue is empty (`releaseThumbnailRenderer`), and made again for another size,
after six drawings, which bounds what its loaded files hold, and after a
failed drawing. A renderer per job would not do: WebKit counts every WebGL
context a page made against its limit of 16 until it is garbage collected,
even once freed, and past the limit loses the oldest, which is an open
editor's canvas when thumbnails are drawn while it is open. Each drawing
clears the last first. The renderer loads its files under keys of its own:
assets are cached by key for every renderer, and a graphics service unloads
the keys it loaded when it is freed, so sharing the page renderer's file id
keys would take images away from an open editor, or let the editor's
teardown take them from the thumbnail. Bump
`TRANSFORM_THUMBNAIL_VERSION` when the preview starts drawing the same saved
transform differently, so saved thumbnails are drawn again. Thumbnails no
longer come with a full-size `previewFileId`; one saved earlier stays, and
asset package import shows the thumbnail before it.

Leaving the transform editor saves waiting changes and then requests its
thumbnail without waiting for it. A `prepareNavigation` with a `reason` only
saves, since the page stays open: a backup (`"backup"`), the app going to the
background (`"background"`), or quitting (`"quit"`); a navigation passes no
reason. Each editor with thumbnails does the same. The transforms page
requests every thumbnail when it opens and a new transform's after Add, which
also repairs thumbnails left out of date when the app closed or crashed before
an editor was left; until one is drawn, the detail panel says there is no
preview image. A job only works for the project that is open
(`getEnsuredProjectId`): it checks before waiting, drawing, storing, and
saving, and stores its file into its own project (`storeFileForProject`). A
preview image that cannot load leaves the old thumbnail in place, since the
fallback would misrepresent the preview; that, and capture, storage, or update
failures, are logged as warnings without an alert, since the user did not
start them, and the next request tries again. Duplicating a transform copies
the hash with its thumbnail, since the copy draws the same.

Particles are edited on their own page too, `/project/particle-editor` (the
`pt` payload holds the particle id), built like the transform editor from the
shared editor helpers: `src/internal/ui/editorCanvasWorkspace.js` (zoom
levels, the right panel rule, and the canvas layout for a given resolution)
and the editor thumbnail service. The particles page's dialogs
only add a particle (name, description, tags, and a preset; the editor opens
next) and edit its name, description, and tags; double-click, long press, `e`,
and **Open** open the editor, and **Duplicate** copies a particle into its
folder. The canvas is the particle's own width and height, not the project
resolution, and graphics restart when either changes. The tabs and undo and
redo are placed as in the transform editor. Edit shows the particle form's
fields at once, in five sections as the layout editor's panel
does (Basics has only the size and seed now). Every number is an
`rvn-slider-value-field` in a named slot field, as in the text style editor:
its slider popover previews the value on the canvas about once a frame
(except the size, which restarts the canvas), changes it on Submit, and leaves
it on close; the preview also goes when turning a tablet moves the panel,
which closes the popover. Submit and Enter keep the value within the field's
bounds, and an emptied number keeps the last value. The source's positions
and sizes run over the particle's own canvas, and its width, height, radius,
and the rate start at 1, as they save only above 0. An unset seed shows as
Random, with a Random preset to unset it again, and any saved seed stays as
it is. A form
change applies only the field that changed, on top of the saved effect, so
preset curves and bounds that the form does not show are kept; undo, redo,
and values the form normalizes remount the form with the new values. While
Edit is open, the canvas also draws the emitter source's outline
(the rect, the circle's or line's bounding box, or a small square for a
point, at least 16 CSS pixels and kept inside the canvas), and dragging its
border moves the source, both ends of a line together, as one undo step. Until the particle has a texture the canvas
shows a hint instead of the effect. Preview holds a background image
(`particle.preview.background`, from creator-model 1.16.0). Edits, and a
picked or removed background, save on their own 300ms after the last change
and on leaving, as in the transform editor: the effect (size, seed, and
modules) and the background, whichever changed, in one `particle.update`; a
pick saves once its picker is OK'd, and the background is not part of the
history. Thumbnails are drawn in the background as transforms' are
(`projectService.requestParticleThumbnails`, `createParticleThumbnailSource`
in `src/internal/particlePreview.js`, `PARTICLE_THUMBNAIL_VERSION`): leaving
the editor requests the particle's, the particles page requests every
particle's when it opens, and Duplicate copies the hash. A thumbnail draws the
canvas without the outline, with the background, at the particle's own size;
particles move on the renderer's own clock, so the renderer lets them run
before it captures (`getParticleSettleMs`): 1.5s for an effect that runs on,
and for a burst, or an effect that stops emitting, only until halfway through
the shortest particle life after it last emits, so its particles still show. Texture and background images follow the asset
failure policy as in the transform editor.

Text styles are edited on their own page as well, `/project/text-style-editor`
(the `ts` payload holds the text style id), with the editors' header (back,
name, undo and redo) and right panel with **Edit** and **Preview** tabs, which
stays on the right in tablet landscape and moves under the preview on phones
and in tablet portrait (`selectShowEditorRightPanelState`); on phones the tabs
and undo and redo are placed as in the transform editor. The text styles
page's dialogs only add a text style (name, description, and tags; it starts
with the project's first font and color, 16px, and the font's own weight, and
the editor opens next) and edit its name, description, and tags;
double-click, long press, `e`, **Open**, and the detail preview open the
editor, and **Duplicate** copies a text style after it. The workspace is one
large live preview, the `rvn-font-preview` Route Graphics text preview that
the cards and the detail panel use, with a renderer of its own. It draws the
text at its font size in CSS pixels rather than as a scaled canvas, so the
header has no zoom. Edit holds the text style form without the name,
description, and tags. Its font and color selects are slots of the form, since
rtgl-form's own selects do not offer an add option; **Add new font** and
**Add new color** open dialogs that create the font or color and pick it in
the select that opened them, as one undo step. A form change applies only the
field that changed, so fields the form does not show (alignment, wrapping, and
the fallback fonts while the primary font stays) are kept. Picking a font that
cannot draw the current weight moves the weight to the font's own in the same
step; a weight the text style had with its font when the page opened stays
available. The form's numbers (font size, line height, outline thickness, and
the shadow's opacity, blur, and offsets) are slider value fields in slots of
the form: the preview draws a popover's value as it moves, as page state apart
from the text style, and **Submit** changes the text style as one undo step.
Each slider keeps the range the form's slider had, and font size runs from
8 px, its input's minimum, to 128 px (`TEXT_STYLE_SLIDER_FIELDS` in
`support/textStyleEditorForm.js`). Adding an outline color starts the outline
at 2px. Preview holds
the preview text, which the text styles page shows (the name when it is
empty), a Text Alignment control for the editor preview (saved as the text
style's `previewAlign`, from creator-model 1.16.0; layouts keep using
`align`). Edits, and the preview text and alignment, save on their own 300ms
after the last change and on leaving, together in one `textStyle.update`,
through `enqueueSceneEditorPersistence`, as in the transform editor; an undo
back to the saved values saves nothing. The preview text and alignment are
not part of the history. Font files follow the
asset failure policy: `rvn-font-preview` names the files it could not load in
`font-load-error`, and the editor warns once per file, draws the text without
that file (in the style's next font, or the browser's), and stays editable.

`rvn-mobile-sheet` is capped at 640px (the Projects page content width) and
centered, so the bottom-tab sheets and every page's item detail sheet stay
compact on tablets; phones are narrower than the cap and keep the full-width
sheet. Override it with the `maxWidth` prop. The bottom tab row in
`app.view.yaml` uses the same cap and centering, while its bar background and
top border still span the window. Do not put `w=f` on an `rtgl-view` that needs
an inline `max-width`: `w=f` sets `max-width: unset` in the element's own
stylesheet and overrides the inline value, so size such rows with an inline
`width: 100%` instead.

Android's system Back closes the topmost open overlay before it navigates (see
[Android Back](android.md#android-back)). Rettangoli dialogs, popovers, and
menus need nothing more. A sheet or full-page panel that is not a dialog marks
the control that closes it with `data-native-back="true"`, as the
`rvn-mobile-sheet` overlay and the file explorer close button do. Back taps the
last visible marked control in document order, through shadow roots, so a panel
must come later in the document than any marked panel it covers.

On touch devices, long-pressing a resource card runs only its primary action
(preview, play, edit, or open). Do not emit a preliminary `item-click` selection
event: it opens the selected-item action sheet before the primary action runs.
Primary actions that select an item must suppress the mobile detail sheet while
keeping explorer selection synchronized. A normal tap still opens the sheet.

Resource holds use `src/primitives/longPress.js`, installed once per document by
`registerPrimitives()`. The shared resource views opt interactive touch cards in
with `data-long-press="true"` and handle the resulting `long-press` event. The
recognizer follows pointer events across shadow roots, waits 500ms, and cancels
on movement beyond 10px, scrolling, a non-primary pointer, or cancellation. It
does not track active pointer ids: WebKit can deliver a touch's `pointerup` only
to a removed target, which would leave a stale pointer and block later holds. It
suppresses native touch context menus and the release click, including when the
action opens an overlay. Mouse and keyboard context menus keep their normal
behavior. Keep gesture timers out of individual resource pages and handlers.

iOS WebKit never dispatches `contextmenu` for a touch hold. On iPhone and iPad
the recognizer therefore dispatches the touch `contextmenu` Android sends
natively for holds outside opted-in cards, so existing right-click menus work
without per-view wiring. A handled (default-prevented) menu consumes the release
click; an unhandled one leaves it alone. Native controls and editable text keep
their native behavior unless an editable surface opts in with
`data-long-press-menu="true"`, as the scene editor does only in block mode
(TXT-016).
`static/public/theme.css` sets `-webkit-touch-callout: none` on `body`; the
property inherits through shadow roots, so images do not show WebKit's
save/share callout. Do not make thumbnails `pointer-events: none` to avoid it:
hosts such as edit-dialog images and project icons handle their own clicks.

Local and cloud cards on the Projects page use this same recognizer to open
their project dropdown menu. A normal tap opens the project; releasing a hold
must leave the menu open without navigating.

Opted-in cards disable text selection and `-webkit-touch-callout` in their owning
view styles. Nested native form controls are excluded from recognition; custom
controls can opt out with `data-long-press-ignore`. Gesture regressions should
exercise pointer down/hold/up and click suppression without synthesizing a
`contextmenu` as a substitute for a hold.

Do not hide an entire resource page behind one giant page factory or one
universal layout abstraction.

Preferred structure:

- page YAML stays in `src/pages/<page>/`
- reusable center-pane UI lives in `src/components/`
- shared page-family orchestration lives in
  `src/internal/ui/resourcePages/`

Current resource page families:

- `src/components/mediaResourcesView/`
- `src/internal/ui/resourcePages/media/`
- `src/components/catalogResourcesView/`
- `src/internal/ui/resourcePages/catalog/`

Current custom resource center components:

- `src/components/charactersResourcesView/`
- `src/components/textStyleResourcesView/`

Shared page-family helpers may own:

- repeated store shape
- repeated handler wiring
- shared selection/search/edit orchestration

They must not absorb:

- route structure
- page-specific overlays and dialogs
- file picking and uploads
- repository mutations
- project rules that belong in services or `src/internal/project/`

Resource center components must stay presentational.

### Scene Editor

The native iOS and Android touch editor uses a 60% lines / 40% preview grid
in touch landscape (see [Layout Modes](#layout-modes)). Portrait and narrower
split windows retain the stacked touch layout;
web and desktop retain their existing layouts. `windowMetricsClient` supplies
full app-window bounds through the native `getWindowMetrics` bridge method and
`routevn:window-metrics` events. Keyboard occlusion must not change those bounds
or select a different layout. Visual viewport and keyboard metrics separately
fit the landscape workspace above the keyboard toolbar.

Change the workspace's CSS grid/flex styles without conditionally remounting
the editor or preview on rotation. Action panels cover the lines column in
landscape. The same native window height is the keyboard toolbar's baseline,
so rotating from a tall portrait window does not create a false keyboard inset.
`tests/sceneEditor/windowLayout.browser.mjs` checks real editor/canvas instance
preservation across rotation and split-window changes; the scroll browser
fixture covers portrait and landscape keyboard geometry in Chromium and WebKit.

The custom transform editor of a background, visual, or character action
(`src/components/actionTransformEditor/`) follows the layout editor. Desktop
and touch landscape keep its inspector in a right panel and give the canvas a
zoomable workspace (`rvn-zoom-viewport`, with the zoom levels and canvas
layout of `src/internal/ui/editorCanvasWorkspace.js`); other touch layouts
stack the inspector under the fitted canvas. The canvas keeps its place in the
virtual DOM in both, and the actions dialog content has an id, so a tablet
rotating does not remount the canvas. The page draws the canvas, so the editor
asks it to draw again when the canvas changes size, which keeps the outline's
handles at their on-screen size. A number popover previews its value on the
canvas as `backgroundTransformEditor.previewTransform` without rendering the
page, since new inspector values would rebuild the popover and end its drag; a
change or a cancel replaces it, and so does the panel moving on rotation, which
closes the popover without a cancel. A render of a preview keeps no element
metrics, because the kept metrics set the transform's origin. A canvas drag
shows its values in the inspector as it goes, and a cancelled pointer, such as
the first finger of a pinch, drops its drag and puts the target back.

Current scene-editing pattern:

- `src/primitives/lexicalSceneDocumentEditor.js`
  low-level Lexical document editing behavior
- `src/components/sceneDocumentEditorLexical/`
  UI wrapper for the Lexical document editing surface
- `src/pages/sceneEditorLexical/`
  scene editor route surface, preview/canvas, dialogs, and asset loading
- `src/internal/ui/sceneEditor/`
  scene-editing workflows and line view-model shaping
- `src/internal/ui/sceneEditorLexical/`
  draft document/session helpers for Lexical editing

Keep Lexical editor-specific orchestration outside the primitive. The primitive
owns browser/editor behavior; scene workflow logic belongs in the page or shared
`src/internal/ui/sceneEditor*` helpers.

The Lexical document editor must not own:

- repository or domain reads
- project service orchestration
- split/merge/create/delete persistence workflows
- scene-specific badge/preview shaping

Software keyboards keep their own model of the text, including the range they
are composing. The primitive keeps the browser's composition intact. A delete
that arrives while a keyboard composes is left to the browser when it stays
inside the caret's text node: Lexical would end its composition and rewrite the
node, which drops the browser's composition without a compositionend, and the
keyboard's next update inserted its word again. The editor leaves composition
mode when the browser shows that the composition is gone. An Android keyboard can
also rewrite text across several lines. The browser would merge those lines into
one text node, so the primitive applies the difference itself
(`keyboardRewrite.js`). The browser's own edit cannot be cancelled. It goes into
an element inside the editor that the `input` event removes again, because the
keyboard's next edit can follow at once, before any timer. The page must never be
without a selection in editable text: Android then closes the keyboard. A
variable is a Lexical text node too, so check `isSimpleText()` before placing a
composition or the caret in one.
Android keyboards also count the editor's invisible characters, so the editor
does not remove one in front of the caret. See TXT-017, TXT-020 and TXT-021 in
the [scene text editor specifications](scene-text-editor-spec.md).

Scene editor draft persistence uses latest-wins coalescing for draft flushes:
if a running flush already has a pending replacement, the newer pending flush
replaces it. This coalesces scheduled draft tasks, not generated commands.

The sync client rejects any single event over 64 KiB (UTF-8 bytes of the whole
message). Story commands that carry many lines are therefore split by
`chunkByJsonBytes` into consecutive commands of at most 32 KiB of JSON: line
creates and deletes in `syncSectionLinesSnapshot`, and the line commands of
section duplicates and cross-scene section moves. They are still submitted in
one batch. A single line larger than that cannot be split and fails to save.

A section save writes only the lines the user changed. While the text the
editor shows means the same as the saved one, the line keeps the saved one
(`setEditedLineDialogueContent`): a line without a text stays without one, and
a text saved in more parts is not joined. Dialogue is compared under the
engine's current names, so a line from an older version does not count as
changed. A line can therefore have a dialogue box or a speaker and no text;
`fillMissingDialogueContent` gives the engine's copy an empty one, because the
engine would keep showing the text of the line before.

The web app can have one project open in several tabs, which all write to the
same database. A tab does not receive what another writes until it opens the
project again; when both change the same line, the last save stays.
`webRepositoryAdapter.js` knows which events a tab has: those stored when it
opened the project and those it wrote since. While the database holds others,
the tab saves no materialized view checkpoint, because the next open would take
it for the whole history and hide the other tab's changes, and it reads none
that counts events it does not have. The project is then rebuilt from its
history. With the web watch server running,
`node tests/sceneEditor/twoTabs.browser.mjs` checks this
(`SCENE_EDITOR_TEST_ORIGIN` sets another address).

If a running flush saves a stale snapshot and notices that the draft advanced
during the write, the newer draft is kept dirty and rescheduled through the
normal debounce/throttle path instead of being submitted immediately. This
avoids inserting every intermediate text version into `local_drafts`.

A section save that fails, refused with `{ valid: false }` or thrown, fails
fast. It is not submitted again, because its commands may be partly stored
already. Only that section's unsaved changes are dropped: its draft and the
editor showing it go back to the stored lines, undo history is reset (and the
history kept for that scene dropped), and the
user is told at once, by an alert naming the section and scene, that the
changes were removed. Other sections still save and the flush completes, so
navigation, backup and cleanup carry on and the user does not keep building on
lines that were never stored. Flushes read live lines only from the section's
own editor, never another section's, and a flush queued before a drop does not
save the lines it was handed then.

Editor blur uses the normal text debounce path; navigation, preview, and
explicit persistence workflows remain responsible for immediate flushes when
leaving the editing context. The editor reports line changes only while it has
focus, so before the render that follows a blur, the page takes the blurred
section editor's lines into its draft. Otherwise a change that reached the
editor after the blur, such as a keyboard finishing a word, would be replaced
by the draft's older lines and never saved. Scheduled autosaves defer while a previous draft
flush is still writing, then reschedule through the normal debounce/throttle
path instead of queueing another storage submit behind the in-flight write.

Direct persistence for navigation, preview, and action workflows must call
`flushSceneEditorDrafts` with `force: true`. The max-wait cap may shorten
debounce for a long-running dirty draft, but it must not bypass the minimum
interval after a flush. `flushSceneEditorDrafts()` also enforces that minimum
interval for non-forced saves so stale timers or direct autosave calls cannot
submit rows too soon after the previous scene-editor draft write. Draft flush
timing is tracked per project service owner, not only in page store state, so
repository-state reconciliation cannot accidentally clear the active throttle
window. The same minimum-interval check runs inside the queued draft-flush task
before `syncSectionLinesSnapshot()` is called, so a task already accepted by the
latest-task queue still reschedules instead of writing too soon.

Leaving the scene editor for another page saves its drafts and then waits for
saves already queued, such as a line action still waiting behind a slow save,
so that the action reaches the project the page showed, not the next one
opened.

The app saves the open page when it leaves the user's hands.
`appService.saveBeforeSuspend` runs the before-navigation hooks with the
`background` reason when the Android or iOS app goes inactive (the activity
signal in `src/deps/clients/mobileLifecycle.js`), and with `quit` after the
desktop quit confirmation, waiting at most five seconds before closing. A
failure is reported, not thrown. The scene editor treats both reasons like a
backup check: it saves unsaved lines and rewrites nothing when there are none.
Because the app may not get another autosave, it also waits for saves already
queued, such as a line action still being written, and writes lines typed
meanwhile at once, up to three passes. Other editors save their open values
once through their before-navigation hooks.

In the web app, `src/deps/clients/web/pageLeave.js` saves the open page with the
`background` reason when its tab is hidden, which is all a phone's browser
allows before it drops a tab. A page that reloads, closes, or opens another
address gets no time to save, so while `appService.hasUnsavedChanges()` is true
the browser asks before leaving. Choosing to stay saves at once. Browsers show
their own words, and ask only after the user has used the page. With the web
watch server running, `node tests/sceneEditor/leaveWhileTyping.browser.mjs`
checks this (`SCENE_EDITOR_TEST_ORIGIN` sets another address).

On phones and the desktop, saving is best effort: the iOS shell
does not request background time for the save, and the macOS Quit menu item
and Command-Q end the app without a close request.

### Scene Asset Loading

Scene and preview asset loading has a performance-sensitive contract.

- Keep image and video assets URL-backed when possible.
- Do not regress to fetching large image/video files into JS `ArrayBuffer`
  memory first and then wrapping them into `Blob` URLs unless there is a
  strong technical reason.
- The canonical normalization layer for this is
  `createAssetBufferManager()` in the `route-graphics` package.
- The canonical runtime loader behavior is `RouteGraphics.loadAssets()` in the
  `route-graphics` package.

Current expectation:

- images and videos prefer direct source URLs
- audio stays buffer-backed because it still needs decode/loading behavior
- fonts stay buffer-backed because they are registered through `FontFace`

Why this matters:

- the old `URL -> ArrayBuffer -> Blob -> HTMLVideoElement` path caused large
  JS-side duplication before WebView2/Pixi video decode even began
- direct URL-backed image/video loading significantly reduced scene-editor
  memory spikes

If this asset-loading behavior changes, document the reason in the same PR and
re-check scene-editor memory behavior before merging.

Scene editor and fullscreen asset readers request `verifyImageIntegrity` when
calling `getFileContent`. Images must match their saved size/SHA-256 before
graphics receives their URL, even when modified bytes still decode. Verification
reads bytes serially and releases them after hashing; images remain URL-backed
for rendering, without additional Blob copies or retained buffers. This extra
read prevents changed files from bypassing checks simply because they can decode.
Already loaded assets retain the existing scene cache behavior. Reopen the editor
to check files changed externally during an editing session.

`node tests/assetLoadFeedback/imageIntegrity.browser.mjs` verifies that a valid,
decodable image with a mismatched saved hash is omitted in both preview surfaces.

### Freeing Pictures in the Editors

A loaded picture takes its pixels twice: decoded in the web view's memory and as
a texture on the graphics chip. A 3840x2160 picture takes 32 MB each time. The
scene editor and the layout editor stay open while an author goes through many
scenes and pictures, so they start graphics with `freeUnusedPictures: true`. The
graphics service then frees pictures and videos with
`RouteGraphics.unloadAssets()` once everything loaded takes more than 128 MB of
pixels, those used longest ago first. Up to that limit they stay, so going back
to a scene is quick. A freed one counts as not loaded and is loaded again when
it is needed. It is not checked against the device's image size limit again.

Freeing takes its turn in the asset load queue, and one turn always follows the
last load, so what quick changes queued is counted too.

A picture is never freed, even past the limit, while

- an owner needs it: `setNeededAssets({ owner, fileIds })`
- the canvas shows it, or an animation may still draw it: everything in the
  states drawn since the last one that completed. A transition that carries on
  over several states or loops reports no end, so what it leaves stays until a
  state without such a transition completes.

`setNeededAssets` comes before the question whether a file is loaded. Asked the
other way round, the file can be freed between the answer and the drawing.

- The scene editor gives each canvas render its own owner, for the current scene
  and the scenes linked ahead. It ends when the next render has drawn, so both
  scenes stay while one replaces the other. A load has an owner until those
  waiting for it can see that it is done, and a click in the canvas has one for
  the scenes and layouts it opens, until the canvas is rendered again.
- The layout editor's canvas names the files of its latest render, and loads
  with `onlyWhileNeeded: true`: a picture that was replaced before its turn came
  is left out, so it does not hold up the one that replaced it. For a picture
  that came as a blob, as in the web app, it first asks
  `getFreedAssetSource(fileId)` instead of reading the file from storage and
  checking it again. The files of the pictures freed last stay for this, up to
  32 MB.
- After the full-screen preview the scene editor loads what it loads when it
  opens. It does not load every layout of the project. A click that opens a
  layout loads that layout first.

Graphics started without the option free nothing until they end. The other pages
and the full-screen preview load files ahead without saying so.

The limit counts loaded pictures. It does not split up one scene: a scene that
needs more than the limit is loaded whole. When one file of a group fails, the
others of the group still count as loaded, so trying each file again names only
the damaged ones.

`bun run test:graphics-picture-memory` shows many pictures through the real Route
Graphics and checks how many stay loaded, that each is drawn, and that a running
transition and a second canvas keep theirs. It also queues many changes at once
and checks that only the last picture is loaded and drawn.

### Fullscreen Preview Scene Loading

Fullscreen preview starts with the lines and pictures of the scene it opens on
and of the scenes that scene jumps to. Every other scene is loaded when the
story enters the scene before it, in the background.

The engine drops a jump into a section whose lines it does not have, and a
picture that has not arrived is not drawn. So the story never enters a line
before the scenes and sections its actions name are there:

- A tap, or any other action from an element, passes through
  `beforeHandleActions`. It waits, with the loading indicator shown, for the
  targets of the actions themselves and of the line after the current one.
- Auto and Skip advance on the engine's timers instead. When the story enters a
  line whose next line names a target that is not there, the preview holds the
  timers with `graphicsService.setEnginePlaybackHeld(true)` until it is.
- A jump lands on a first line, whose own actions may jump again at once. The
  targets of those first lines are loaded together with the target.

Each hydration reads the loaded scenes again with the new ones and replaces
the project data, so hydrations run one after another: two at once would each
drop what the other loaded. Scene pictures are also loaded one request at a
time, so a wait joins a background load of the same scene instead of reading
its files twice.

A target is waited for once. A scene that is still empty afterwards has no
lines to wait for, and a picture that failed to load has been reported.

`bun run test:preview-scene-loading` plays a chain of short scenes in the
built app faster than they load, by tapping and in Auto mode, and checks that
every scene is entered in order with its picture shown. It needs `build:web`
first, or `PREVIEW_TEST_ORIGIN` set to a running `watch:web`. WebKit is run on
macOS only.

### Asset Failure Policy

Keep errors explicit at the service boundary; recover at the UI boundary only
when the failed work can be isolated. For editor media loading, the policy is
**report the failure, omit the unavailable media, and continue useful work**.
A corrupt sound must not prevent users from seeing the scene or reaching the
controls needed to replace it. Continuing with partial media is degraded preview
behavior, not a successful load of the damaged asset.

This is a scoped exception to stopping on errors, not a general catch-and-continue
rule. Do not apply it to failed saves, imports, project hydration, or unexpected
invariant violations without an explicit recovery contract. If an operation
cannot produce a valid result or preserve data integrity, stop that operation
and show the failure. Never replace saved references, delete damaged files, or
persist fallback values merely to make a preview load.

Current recovery boundaries:

| Boundary                              | Behavior on failure                                                                                                                                                                                                         |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Asset readers and decoders            | Reject with the asset identity and original cause. Do not return success for corrupt data.                                                                                                                                  |
| Graphics audio batch                  | Wait for all sound decodes to settle, finish unaffected fonts and visuals, then reject with the audio error or an aggregate of audio errors. Cache successful assets; failed audio remains unavailable.                     |
| Scene editor asset loading            | Isolate failed entries, show a warning, and keep editing and working assets available, including when a font fails.                                                                                                         |
| Scene editor audio warm-up            | Keep painting after a decode retry fails. Preserve diagnostics without duplicating the warning already shown by preloading.                                                                                                 |
| Layout editor canvas                  | Collect read/integrity/decode failures, warn once per failed file per mounted canvas, omit affected render elements, and keep unaffected elements editable. Retry on subsequent requests without changing the saved layout. |
| Transform editor canvas               | Load each preview image separately, warn once per failed file per mounted page, and draw the fallback in its place while editing. Later renders skip it, and the thumbnail is not redrawn while it fails.                   |
| Particle editor canvas                | Load the texture and background images separately, warn once per failed file per mounted page, and leave the failed image out while editing. Later renders skip it, and the thumbnail is not redrawn while it fails.        |
| Text style editor preview             | Load each font file of the style separately, warn once per failed file per mounted page, and draw the text without that file, in the style's next font or the browser's. The saved fonts do not change.                     |
| Fullscreen startup                    | Check the combined initial scene and layout assets, collect all read/integrity/decode failures, and show one deduplicated warning stating playback is blocked. Any failure closes the preview before starting the engine.   |
| Fullscreen later scene/layout loading | Retain the existing transition/prefetch handling: report scene failures, propagate font/layout failures.                                                                                                                    |

The scene editor's page and canvas loading overlays display the same localized
stages, checked/loaded counts, and separate asset-name line as fullscreen preview.
For the first five seconds of each continuous scene-editor loading period, keep
the original “Loading scene…” or “Loading assets…” text and hide asset names.
After five seconds, reveal the latest progress even if no new progress event
arrives. Stage changes and overlapping loads do not restart the delay. Completing
loading or unmounting cancels the timer; each later loading period starts fresh.
`assetLoadingProgress.js` shares the formatting. Foreground loads explicitly opt
into progress reporting; background transition prefetch cannot overwrite the
visible stage. Counts are per current asset batch, include layout/font checks,
and decoded counts include only successful assets. Editor failures retain the
existing warning-and-continue behavior. `node tests/sceneEditor/loadingProgress.browser.mjs`
checks graphics initialization and named file/decode progress in Chromium and WebKit.

The scene asked for last is the one the scene editor shows, whichever finishes
loading first. Each request for a scene advances `sceneRequestCount` in the
page's store, and one that has been replaced stops without ending the loading
state or changing the route. Asking for the scene still open ends a switch that
is loading, and a scene that cannot be loaded leaves the open one in place.
`setActiveSceneId` follows the same rule, so the project always has the lines of
the scene shown. They are never older than the events already added: a scene
loads from the events the main state includes (`appliedEventCount`), and those
added meanwhile are applied from memory just before it becomes active. It loads
a second time only when the first of them also loaded the project's history.
While a scene loads, the store keeps the open scene's lines and the full-screen
preview does not open. With the web watch server running,
`node tests/sceneEditor/sceneReturn.browser.mjs` checks this with the browser's
Back and Forward (`SCENE_EDITOR_TEST_ORIGIN` sets another address).

Fullscreen preview uses the same five-second reveal delay, displaying “Loading
preview…” initially. Successful loading or closing cancels its timer; reopening
and later asset-loading periods start a fresh delay. Timeout diagnostics always
include the current stage, even while loading details are hidden.

Fullscreen startup displays its current project, scene, graphics, file-check,
asset-load, playback, and first-frame stages. File progress includes counts and
resource names. Startup graphics loading processes entries within one shared
queue to identify the exact current decoder while retaining direct image/video
URLs. Successfully loaded entries are cached; failures are collected without
reloading healthy entries solely to identify a bad file.

Preview async operations default to a 30-second deadline per blocking step.
File reads, integrity verification, buffer loading, audio/font decoding, renderer
initialization, asset loading, and teardown waits are bounded. Videos get at
least 120 seconds per asset operation; size adds 30 seconds per 50 MiB, capped
at 120 seconds. These are per-operation limits, not a deadline for the whole
project. `src/internal/asyncOperation.js` owns the shared policy and abortable
wait. A timeout releases queues even when the underlying native API ignores
cancellation. Late file URLs are revoked. Cancelled renderer sessions are
invalidated immediately; renderer destruction waits for the underlying
initialization to settle (success or failure), without attaching to the editor
or touching a replacement renderer. Cleanup failures must not replace the
original cancellation/timeout error. JavaScript deadlines cannot preempt
a decoder or script that blocks the main thread synchronously.

Closing fullscreen preview aborts its session, including pending hydration and
asset waits. Cancelled startup cannot start the engine or mark the preview ready.
The close control remains available on desktop as well as touch devices. Timeout
feedback includes the stalled stage/current asset and returns to the editor.
`node tests/vnPreview/startup.browser.mjs` checks named progress, close during a
pending file read, late-result isolation, and a real 30-second startup deadline.

Fullscreen startup uses `vnPreviewAssets.js` to continue checking after a failed
file and isolate batch decoder failures. The scene editor remains available to
repair assets. `node tests/assetLoadFeedback/blockedPreview.browser.mjs` checks
that a failed font and two failed images appear in one blocked-playback warning.

`node tests/layoutEditor/assetFailure.browser.mjs` checks that unavailable fonts
do not abort layout canvas rendering or repeat warnings on subsequent loads.
Scene loading follows background layout references through their text styles
and font stacks, using the same once-per-editor warning policy.

Graphics service initialization and destruction share a serialized lifecycle
queue. Overlapping calls must finish initializing and release each renderer
before creating its replacement, except cancelled/timed-out initialization:
its session is released immediately and its renderer alone is cleaned up once
the underlying initialization settles. `node tests/graphicsService/lifecycle.browser.mjs`
checks real renderer-context cleanup across repeated overlapping initializations
and cancellation before Pixi has created its renderer, including late rejection.

Scene editor and fullscreen preview asset warnings share
`src/internal/ui/assetLoadFeedback.js`. Resolve file IDs against authoring
resource names (including character sprite names); runtime projections may omit
those names. Preserve `fileId` on file-read/audio-decode errors and use
route-graphics' `details.assetKey` and `AggregateError.errors` for graphics
failures. Show the file ID when no resource name is available, and keep raw
decoder errors in diagnostics. Do not guess which file failed when an error
contains no identity.

Asset warnings list all failed assets, including fonts, on individual bullet
lines with resource type and name, followed by shared replacement guidance. Rendering those line breaks in the standard
alert is supported by `@rettangoli/ui` 1.22.5, which includes
[Rettangoli PR #483](https://github.com/yuusoft-org/rettangoli/pull/483).

The scene editor reports isolated failures while keeping working assets and
editing available. Failed assets are eligible for retry on the next load request,
without a cooldown. Successful assets remain cached and in-flight loads are
shared. Each failed file is warned about only once per mounted scene editor,
including across returns from fullscreen preview. Warning history is local page
state: reopening the editor allows warnings again, and a different failed file
still gets its own warning. Fullscreen preview reports named scene/layout failures
and avoids a
second generic startup toast for an already reported failure. Font integrity and
decoding checks remain independent of the shared warning format.

`node tests/assetLoadFeedback/assetLoadFeedback.browser.mjs` validates these
warnings in Chromium against the running watch server (port 3001 by
default, overridable with `ASSET_TEST_ORIGIN`). It uses isolated web storage and
injects file failures in memory, without changing user projects.

`node tests/graphicsService/audioAssetFailure.browser.mjs` uses the same watch
server to verify a real audio decode rejection alongside a valid image, including
checking that the image paints correctly after the batch reports the failure.

### Font Integrity and Loading

`projectAssetService.getFileContent()` checks font bytes against the saved file
record's size and SHA-256 before handing them to a decoder. Older records without
a hash remain readable; reads never create or replace an integrity baseline.
Font results include the verified buffer and an owned Blob URL. Consumers must
release that URL; graphics can consume the supplied buffer directly. Image and
video assets retain their existing direct URL path.

New uploads and replacements use browser font decoding validation, including
replacement files with a cached family name. The shared browser font loader has
a 30-second default deadline; late results are not registered. This deadline bounds the
asynchronous wait but cannot interrupt a decoder blocking the JavaScript thread.

Scene loading isolates a bad font, identifies it in a warning, and keeps the
editor available. A preview that cannot load its fonts closes instead of starting
with incomplete assets. Neither path changes saved font selections or files.

### Collaboration Runtime

`src/deps/services/web/collabBootstrapService.js` is a web-runtime composition
layer only.

It may:

- create the web project service
- create the collab connection runtime
- publish normalized remote collab events
- expose debug helpers when enabled

It must not:

- scan the DOM for mounted pages
- know page tags or page handler names
- call page handlers directly

### Image Texture Size Validation

`src/deps/clients/web/imageTexture.js` owns WebGL capability queries and image
texture dimension checks. Upload preflight is exposed through
`projectService.validateImageUploadFiles`; `imageUploadValidation.js` owns the
shared, localized batch warning. Asset processing enforces the same rule before
writing originals or thumbnails. See `docs/upload-file-types.md` for batch and
replacement behavior.

The graphics service checks incoming images against its active WebGL context
before GPU upload, so projects created on a more capable device cannot silently
produce black rectangles. Checks load image metadata through a temporary image
element, release it immediately, and retain direct URL-backed rendering without
copying URL assets into JS buffers. Failures retain their file identity and use
the existing warning-and-continue / blocked-fullscreen policies. Successful
assets retain the existing cache and are not rechecked on every frame.

### Lost Graphics Context

A browser can take a canvas's graphics context away and give it back. WebKit
draws in a graphics process of its own, and iOS ends that process when it uses
too much memory. The context is restored at once, but every picture decoded
before then has lost its pixels, and so has every text already drawn: the
canvas shows only what is drawn from then on, over black.

The graphics service owns the recovery, so no page handles it. On Route
Graphics' `rendererContextRestored` event it:

1. draws the last state with no elements, so nothing draws a picture while it
   is replaced. The state's sounds stay, so they keep playing;
2. unloads every loaded picture and loads it again from where it came: the
   buffer manager's cached address or bytes, or the bytes the caller gave;
3. draws the last state again, which makes its texts anew.

It runs in the asset load queue, after a load already running and before one
asked for later. A state asked for meanwhile is kept and only the last one is
drawn afterwards. `renderComplete` is ignored meanwhile, so the empty stage does
not count as a finished line. A failure goes to `onRenderError`.

A picture can also be asked for while the context is lost. A lost context cannot
tell the device's image size limit, so the one it told before is used, the
picture is loaded and drawn as usual, and the recovery then shows it.

`bun run test:graphics-context-loss` draws two pictures and a text through the
real service, loses the context, and checks that all three are back. In
Chromium it uses `WEBGL_lose_context` and closes the decoded pictures. In
WebKit it kills the graphics process, which is the real loss; that needs macOS,
so CI runs Chromium only. Run the test on a Mac after changing the recovery.

A picture can also be freed while the canvas still draws it. Pixi cannot draw
such a frame, and Route Graphics names the elements in the error's
`releasedTextureLabels`. Every later frame fails the same way while the
picture stays on the stage, so the canvas is left black. When a draw fails
like this, the graphics service empties the stage at once and then recovers
as above. It does so once: a state that still fails after the pictures were
loaded again goes to `onRenderError`, and the next failing draw is thrown to
its caller. A successful draw allows the recovery again. The same test frees
both pictures under the canvas and checks that they are drawn again, and loads a
picture while the context is lost and checks that it shows afterwards.
