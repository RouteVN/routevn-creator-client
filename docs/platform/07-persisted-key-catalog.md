# 07 Persisted Key Catalog

Date baseline: April 16, 2026.

This document lists the agreed persisted key ids used by RouteVN Creator.

Scope:

- global app DB key-value ids
- project-specific DB `app` store key-value ids
- exported Windows player runtime SQLite keys
- intentionally non-persisted runtime-only values

This document does not list repository resource ids such as `sceneId`,
`layoutId`, or `imageId`.

## Global App DB Keys

The global app DB is app-owned storage for project discovery and app-level
settings/cache.

All application settings, preferences, and onboarding/dismissal flags belong
inside `userConfig` and must use the JS `appService.getUserConfig(key)` /
`appService.setUserConfig(key, value)` API on every platform. Await
`appService.flushUserConfig()` when completion requires durable persistence.
Do not add standalone DB keys or native/browser config stores for these values.
See the [app service contract](../engineering.md#appservice).

Storage location:

- desktop: global SQLite `app.db`
- web: global IndexedDB app DB (`app`)

Current keys:

- `projectEntries`
  - array of locally known project entries
  - used for project listing, routing, and cached display data
  - cached fields include:
    - `id`
    - `projectPath` on desktop
    - `name`
    - `description`
    - `language`
    - `iconFileId`
    - `createdAt`
    - `lastOpenedAt`
- `deviceId`
  - the app's random device ID, 24 Base58 characters, made on first use
  - independent of accounts, projects and hardware; sent with update checks,
    asset store pack views and downloads, and clicks of a creator's links
- `newsFeedCache`
  - the last loaded [RouteVN Blog](../news.md): `{feed, source, refreshedAt}`
  - `source` is the platform, version and language it was made for
  - a cache: losing it only means loading the news again
- `newsPostCache`
  - the last 10 opened news posts with their bodies, for reading offline
  - a cache, like `newsFeedCache`
- `userConfig`
  - global app-level user/session/UI config object
  - current nested keys:
    - `groupImagesView.zoomLevel`
      - purpose: grouped image/media zoom preference
      - scope: global
    - resource grid column-count preferences
      - purpose: grouped resource grid column-count preference
      - scope: global
      - keys:
        - `groupAnimationsView.itemsPerRow`
        - `groupCharacterSpritesView.itemsPerRow`
        - `groupColorsView.itemsPerRow`
        - `groupControlsView.itemsPerRow`
        - `groupFontsView.itemsPerRow`
        - `groupImagesView.itemsPerRow`
        - `groupLayoutsView.itemsPerRow`
        - `groupParticlesView.itemsPerRow`
        - `groupSoundsView.itemsPerRow`
        - `groupSpritesheetsView.itemsPerRow`
        - `groupTextStylesView.itemsPerRow`
        - `groupTransformsView.itemsPerRow`
        - `groupVideosView.itemsPerRow`
    - `scenesMap.viewportByProject.<projectId>.zoomLevel`
      - purpose: stored scenes-map zoom for one project
      - scope: per project
    - `scenesMap.viewportByProject.<projectId>.panX`
      - purpose: stored scenes-map horizontal pan for one project
      - scope: per project
    - `scenesMap.viewportByProject.<projectId>.panY`
      - purpose: stored scenes-map vertical pan for one project
      - scope: per project
    - `scenesMap.hideAddSceneHint`
      - purpose: hides the scenes-map add-scene onboarding hint
      - scope: global
    - `scenesMap.selectedSceneIdByProject.<projectId>`
      - purpose: restores the last selected scene for one project
      - scope: per project
    - `sceneEditor.recentSceneIdsByProject.<projectId>`
      - purpose: stores the recently opened scene ids used by mobile scene map navigation
      - scope: per project
    - `sceneEditor.showLineNumbers`
      - purpose: scene-editor line-number toggle
      - scope: global
    - `projectHistory.notifiedSkippedDrafts.<projectId>`
      - purpose: ids of the local drafts that one project's loaded history
        left out and that have already been reported; it holds only drafts
        that are still left out, and is removed when none are
      - scope: per project
    - `auth.session`
      - purpose: authenticated session tokens
      - scope: global
    - `auth.user`
      - purpose: authenticated user profile/cache
      - scope: global
    - `resizablePanel.fileExplorerWidth`
      - purpose: persisted file-explorer panel width
      - scope: global
    - `resizablePanel.detailPanelWidth`
      - purpose: persisted detail-panel width
      - scope: global
    - `resourcePages.tabletExplorerCollapsed`
      - purpose: whether the tablet landscape explorer pane (Files or
        Elements) is hidden to its show button
      - scope: global
    - `app.locale`
      - purpose: the UI language the user chose; while it is unset the app
        uses English
      - scope: global
    - `app.localeSuggestionDismissed`
      - purpose: `true` once the "also available in" box on the Projects
        page was closed; it does not show again
      - scope: global
    - `news.closedCards.<postId>`
      - purpose: when the news card for this post was closed on Projects; it
        does not show again. Removed after 120 days, longer than a card runs
      - scope: global
    - `news.seenAnnouncements.<postId>`
      - purpose: when this post's big announcement was closed; it does not
        show again. Removed after 60 days, longer than one runs
      - scope: global

Naming rules:

- use camelCase within each segment
- use `.` to separate domains
- use explicit per-project subtrees such as
  `scenesMap.viewportByProject.<projectId>.*`

Important ownership rule:

- `projectEntries` is cache/listing data only
- canonical project metadata for an opened project lives in that project's
  `project.db`, not in the global app DB
- `userConfig` is app-owned config and session state, not project metadata

## Project-Specific DB `app` Store Keys

Each project has its own local DB. Besides the collab/event-store data, the DB
also has an app-owned key-value area exposed as `store.app`.

Storage location:

- desktop: project-specific SQLite `project.db`
- web: project-specific IndexedDB project DB

Current keys:

- `projectInfo`
  - canonical app-owned project metadata
  - current fields:
    - `id`
    - `namespace`
    - `name`
    - `description`
    - `iconFileId`
- `platformDetails.web`
  - independently customizable Web release metadata
  - current fields:
    - `applicationName`
    - `applicationIdentifier`
    - `loadingBackgroundFileId` (optional loading screen background image)
    - `startBackgroundFileId` (optional start screen background image)
    - `loadingFadeDuration` (ms, fade from the loading to the start background)
    - `startFadeDuration` (ms, fade from the background to the first scene)
- `platformDetails.windows`
  - independently customizable Windows release metadata
  - current fields:
    - `applicationName`
    - `iconFileId`
    - `applicationIdentifier`
    - `publisher`
    - `description`
    - `copyright`
- `platformDetails.macos`
  - independently customizable macOS release metadata
  - current fields:
    - `applicationName`
    - `iconFileId`
    - `applicationIdentifier`
    - `teamId`: the Apple Developer team the last notarized export signed
      with, blank until then; the Versions page writes it once Apple has the
      game, and the export dialog selects it first next time
  - no platform record exists until the user adds that platform from Platform
    Details and submits its create form
  - the create form is prefilled from the current project name; cancelling it
    does not persist a record
  - the Web identifier starts blank, is required and editable, and controls
    browser save-data identity; older stored Web records are backfilled once
    from `projectInfo.namespace`
  - changing an existing Web identifier requires confirmation because users
    who update to the new identifier cannot access saves created under the old
    identifier
  - the Windows and macOS identifiers start blank and are required and editable;
    the macOS identifier controls the exported app and save-data identity
  - the Windows icon starts empty and must be uploaded through the 256-by-256
    crop flow before the platform record can be created; it does not inherit the
    project icon
  - macOS Version and Build Number are intentionally not persisted here; they
    are required per-export inputs
  - older macOS publisher, description, copyright, category, and application
    version fields are retained unchanged but hidden from the current UI and
    ignored by export
  - platform export is blocked until the corresponding platform record exists
    and passes validation
  - after preflight passes, every export shows the selected version and the
    platform record in a confirmation dialog; macOS export additionally asks
    for Version, Build Number, and Signing (and an Apple team for a notarized
    export) before save-path selection and bundle creation; the Signing choice
    is not persisted; see `13-macos-player-export.md`
  - image deletion treats each native platform `iconFileId` as a live
    reference and is blocked while the image file is used by a native platform
    details record
  - exports materialize platform metadata into platform artifacts: Web HTML,
    manifest, generated `app-icon-192.png`/`app-icon-512.png` files based on the
    project icon, and bundle metadata; Windows PE/NSIS version metadata; or
    macOS `Info.plist`
  - a later project-icon update fills an existing macOS platform icon only
    while that platform icon is empty; it does not fill the Windows icon
  - after creation, each platform record is edited and persisted independently
  - created platform records cannot be deleted
  - preview data under `releaseInfo.web`, `releaseInfo.windows`, or
    `releaseInfo.macos` is copied to the matching `platformDetails.*` key when
    first read; obsolete Web icon metadata is removed because Web export uses
    the project-owned icon
- `platformDetails.android`
  - independently customizable Android release metadata in the project `app` store
  - fields: `applicationName`, `iconFileId`, `applicationIdentifier`,
    `iconBackgroundColor`, `splashBackgroundColor`, optional `adaptiveIconFileId`,
    `splashIconFileId`
  - defaults copy the project name and icon, with a blank application identifier,
    an opaque white icon background (`#FFFFFF`), and an opaque black splash
    background (`#000000`); colors are normalized to uppercase `#RRGGBB`
  - created explicitly from Platform Details or export setup; opening or cancelling
    setup does not persist a record
  - identifiers must follow Android package-name rules; the template and Creator
    application identifiers are reserved
  - Version and Build Number are required per-export inputs and are not persisted
  - project DB import/export preserves the record on every host; no legacy
    `releaseInfo.android` key is read because Android has no preview storage key
- `platformDetails.ios`
  - independently customizable iOS release metadata in the project `app` store
  - fields: `applicationName`, `iconFileId`, `applicationIdentifier` (the
    bundle identifier), and `teamId`
  - defaults copy the project name and icon, with a blank bundle identifier
    and a blank `teamId`
  - created explicitly from Platform Details or export setup, like Android
  - `teamId` is the Apple Developer team the last iOS export signed with; the
    Versions page writes it after the export signs and the export dialog
    selects it first next time
  - Version and Build Number are required per-export inputs and are not
    persisted
  - the icon is cropped to 1024 by 1024 pixels, the App Store icon size
  - see `16-ios-player-export.md`
- `androidSigning`
  - the game's Android signing keys: `keys`, a list of
    `{ certificateSha256, certificate, privateKey, origin, addedAt }`, and
    `currentKey`, the fingerprint of the key that signs new builds
  - `certificateSha256` is 64 lowercase hex digits; `certificate` (DER) and
    `privateKey` (PKCS #8 DER) are base64; `origin` is `created` or
    `uploaded`; `addedAt` is milliseconds since the epoch
  - Creator uses only entries it can read, and `currentKey` only when its key
    is one of them; writes keep every other entry and field as stored, so a
    key written by a later version is never lost
  - a separate key, not a field of `platformDetails.android`: released Creator
    versions drop Platform Details fields they do not know when they save
  - written when the first signed export makes a key, and by Create Key,
    Upload Key, Replace Key, and Use Again in Platform Details; a replaced key
    stays in the list
  - the private keys are not encrypted: anyone with a copy of the project
    folder can sign builds of the game; see `15-android-player-export.md`
- `androidLastExport`
  - `{ applicationId, buildNumber }`: the highest Build Number the project
    exported for Android under that application ID
  - written after each Android export finishes; the export form starts one
    above it and asks before exporting a Build Number that is not higher
  - applies only to exports from this copy of the project, and starts over
    when the application ID changes
- `creatorVersion`
  - stored project format version gate for compatibility checks
- `versions`
  - array of saved release/version snapshots
  - current items include:
    - `id`
    - `name`
    - `notes`
    - `actionIndex`
    - `createdAt`
- `projectorGap`
  - stored projection-gap metadata used by compatibility gating and explicit
    open-blocked states
- `collab.lastCommittedId:<projectId>`
  - committed remote cursor watermark
  - currently used by the web collab path
- `contentPatch.defaultMenuTextStyles-1-9-1`
  - boolean completion marker for the one-time default menu text-style repair
  - full execution and collaboration-safety contract:
    `14-project-content-patches.md`
- `contentPatch.fontWeightMetadata-1-10-0`
  - boolean completion marker for adding weight metadata to legacy TTF, OTF,
    WOFF, and WOFF2 font resources
  - full execution and collaboration-safety contract:
    `14-project-content-patches.md`
- `contentPatch.sectionTransitionResetStory-1-22-0`
  - boolean completion marker for the one-time rewrite of deprecated
    `resetStoryAtSection` actions as section transitions that reset the story
  - full execution and collaboration-safety contract:
    `14-project-content-patches.md`

Important ownership rule:

- `projectInfo.id` is the source of truth for canonical project identity on new
  projects
- `platformDetails.web.applicationIdentifier` is the source of truth for
  browser-hosted bundle save identity
- `projectInfo.namespace` backfills older stored Web records that do not have
  an identifier
- `projectId` must not be exported into the bundle just to drive runtime save
  identity

## Project-Specific Materialized View Keys

These are not plain `app` key-value entries, but they are persisted ids that
often get confused with config keys.

Current storage key shape:

- `materialized_view_state`
  - keyed by `(view_name, partition)`
  - persisted fields include:
    - `view_version`
    - `last_committed_id`
    - `value`
    - `updated_at`

These rows are projection caches/checkpoints, not user-facing config.

One row is not a projection:

- `project_repository_skipped_drafts`, partition `m`
  - purpose: the local drafts that the project's history load left out and
    that the cached views were rebuilt without, so that a later load leaving
    out the same drafts does not rebuild them again
  - value: `{ drafts, rebuilt }`, each draft as
    `{ draftId, partition, sceneId }`; `rebuilt` is false while a rebuild
    over `drafts` has not finished
  - removed when no draft is left out; see `05-storage.md`

## Exported Windows Player Runtime SQLite Keys

The native Windows player stores Route Engine runtime persistence in:

```text
<Tauri app config directory>/runtime.db
```

The generic `kv` table uses these key ids:

- `saveSlots:<slotId>`
  - one row per save slot
  - examples: `saveSlots:1`, `saveSlots:2`, `saveSlots:auto`
  - value: one format-versioned save entry containing matching `slotId`,
    `savedAt`, optional `image`, and `state.contexts`
- `globalDeviceVariables`
  - value: object keyed by non-empty device-scoped variable id
- `globalAccountVariables`
  - value: object keyed by non-empty account-scoped variable id
- `globalRuntime`
  - value: closed object containing only durable dialogue, auto-forward, skip,
    volume, and mute preferences
- `accountViewedRegistry`
  - value: viewed section frontiers and viewed resource ids in `sections` and
    `resources` arrays

All RouteVN `kv.value` roots are JSON objects encoded as valid JSON text. Values are
key-specifically validated before a write and again on load. Invalid values are
not converted to `{}`. In particular, a `saveSlots:<slotId>` row is rejected if
its nested save state is malformed or its internal `slotId` does not identify
the physical key's suffix.

Schema version 1 has no persistence metadata table and no internal metadata
keys. `PRAGMA user_version` is the only database schema version. The Windows
JavaScript adapter owns RouteVN semantic validation; Rust only registers the
generic Tauri SQL plugin. The native Windows player does not read or import
existing IndexedDB runtime data.

The database belongs to one game identified by the Tauri application
identifier. None of these keys are additionally prefixed or partitioned by
project id or namespace.

For database location, durability, adapter, and startup rules, see
`11-windows-player-runtime-persistence.md`. For the normative complete key,
field, type, JSON shape, validation, and atomic rejection contract, see
`12-windows-player-runtime-key-value-contract.md`.

## Runtime-Only Values

These values are intentionally not persisted in any DB.

- API base URL override
  - not persisted
  - source: explicit runtime override or query param only
  - fallback: host-based default resolution
- web collab debug enabled
  - not persisted
  - source: explicit runtime config only
  - fallback: `false`

## Summary

Use this split:

- global app DB: project discovery/list cache, saved news, plus `userConfig`
- project-specific DB `app` store: canonical project metadata plus project-local
  app-owned state
- exported Windows player DB: one game's native Route Engine runtime state
- runtime-only values: explicit overrides that are intentionally not persisted

When adding a new persisted key, update this document in the same PR.
