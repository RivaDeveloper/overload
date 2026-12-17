<p align="center"><img src="assets/logo/logo-horizontal.png" width="560" alt="Overload — Cyberpunk 2077 Mod Manager"></p>

# Overload

**Overload** — Cyberpunk 2077 Mod Manager. _(Renamed from “Night City Mod Audit” in v2.3.0; settings/catalog migrate automatically on first launch.)_

A Windows desktop app to **build, audit, update, order, fix, and launch** a
Cyberpunk 2077 mod collection — with or without Vortex.

It scans your Vortex staging folder and game install, compares every mod
against what CDPR added in-game (patches 2.0–2.5+), finds conflicts and
broken deployments, checks for mod/framework updates on Nexus, fixes
REDmod load order, analyzes logs, and can deploy the whole collection to a
fresh game folder with one PowerShell script — then launch the game
directly from the app.

## Features

- **Obsolete-mod audit** — tiers (obsolete / review / keep / framework) so
  you remove only what's genuinely replaced by the game itself.
- **Updates tab** — scan every active mod against Nexus (deduped by Nexus
  ID), plus the core-framework updater for major patches; one-click
  *Update* downloads, replaces the mod in staging, and deploys it.
- **Fix & Order** — launch readiness, an ordered fix plan, duplicate
  installs, dependency/sync checks, **Log Doctor** (grouped log errors with
  culprit mods and safe one-click fixes: quarantine logs/caches, patch
  broken tweak properties, disable crashing plugins), snapshots/diff, and a
  reversible quarantine.
- **Catalog** — every mod with status, dates, versions; click a mod for
  details and Nexus preview images.
- **Load Order** — drag-and-drop REDmod editor (saved into the game’s
  load-order file) plus a global priority editor for all mods.
- **Vortex-free deploy kit** — a generated `install.ps1` + manifest that
  recreates your exact deployment (hardlinks, winners resolved) on any PC,
  with backup/undo. Optional Nexus collection downloader for machines
  without the files.
- **Standalone launcher** — start/stop the game from the top bar (direct
  exe or via Steam) with live status and pre-launch warnings.

## Requirements

- Windows 10/11 (64-bit)
- Cyberpunk 2077 (Steam, GOG, or Epic) — detected automatically
- Vortex (optional) — the app reads its staging folder and deployment
  manifest if present; collections can also be downloaded from Nexus
- A Nexus Mods account (optional; only used when you sign in with OAuth
  2.0 for update scans, downloads, or mod images — no API key is needed)

## Install

Download **Overload Setup** from the Releases page and run it
(per-user install, no administrator rights; Desktop/Start Menu shortcuts;
uninstall via Settings → Apps keeps your catalog/settings). The installer
is unsigned, so SmartScreen may warn — choose *More info → Run anyway*.

**First run:** if no game/staging folder is found, a setup wizard offers
one-click **Detect automatically** (Steam libraries, Epic/GOG, registry,
common Vortex locations) or manual path entry. Paths and preferences live
in `%APPDATA%\Overload\settings.json` and can be changed any
time under **Health → Game & Vortex paths**.

## Privacy & safety

- Everything runs locally on `127.0.0.1`; no telemetry, no accounts in the
  app itself.
- Nexus sign-in uses OAuth 2.0 Authorization Code + PKCE (public client) in
  your browser — Overload never asks for your Nexus password or a personal
  API key. Access and refresh tokens are stored only in the local settings
  file (encrypted with Electron `safeStorage` / Windows DPAPI in the desktop
  app) and sent only to Nexus when *you* trigger downloads/scans. Sign out
  any time to revoke them.
- The audit itself is read-only: it never edits Vortex’s database. Actions
  that change files (quarantine, cache clearing, tweak patching, staging
  updates, deploys) are explicit buttons, require the game to be closed,
  and — except for the optional “delete old version” setting — keep backups
  with Undo.

## Run from source (no installer)

```powershell
npm.cmd install
npm.cmd start
```

To rebuild the installer:

```powershell
npm.cmd run dist
```

Output: `dist\Night City Mod Audit Setup <version>.exe`.

### Headless mode

The original web UI is still available for scripting/advanced use:

```powershell
node server.js   # http://127.0.0.1:4173
node scanner.js  # rebuild data/catalog.json only
```

A full scan walks the staging folder and the game's mod directories, so it
takes a few seconds.

## What it reads

| Source | Used for |
| --- | --- |
| your Vortex staging folder (auto-detected) | every staging folder, file list, size, file types, archives, plugins |
| `...\Cyberpunk 2077\vortex.deployment.json` | current activity and winning file sources |
| `...\Vortex\temp\state_backups_full\hourly.json` | enabled/disabled flags from the newest full backup |
| `...\Cyberpunk 2077\mods\*\info.json` | REDmod folders, names, versions, priorities |
| `data/nexus-meta.json` (bundled in the app) | Nexus descriptions, authors, categories, versions |
| known framework binary paths | framework deployment health |

Installed-app data (catalog + settings) lives in
`%APPDATA%\Night City Mod Audit`, overridable with `CP2077_DATA_DIR`.

Vortex's live `state.v2` is locked while Vortex runs, so the app does not read
it. Activity is therefore taken from the deployment manifest (authoritative for
what is actually deployed) and enabled flags from the backup (which can be
older). The UI labels this distinction.

## What it reports

- **Obsolete audit** in tiers:
  - `obsolete` — confirmed replacement by a vanilla feature.
  - `review` — partial overlap that needs a hands-on test.
  - `keep` — related to an official feature but adds content/options beyond it.
  - `framework` — dependency; removing it breaks dependants.
  - `none` — no detected official-feature overlap.
- **Framework health** — staging version, deployed file count, backup flag and
  whether the expected binary exists in the game folder.
- **Direct collisions** — files with the same relative path in multiple mods,
  with the currently deployed winner.
- **Unmanaged game files are classified** — files outside the deployment
  manifest are grouped and tagged (`vanilla archive`, `game runtime`, `CET
  runtime`, `CET leftover`, `framework log`, `framework file`, `plugin`,
  `ReShade`, `manual install`, …). Vanilla/runtime/log noise is separated from
  reviewable files, so 671 raw files become 228 non-vanilla, mixed-category
  entries. These are *not* automatically orphaned.
- **REDmod load order** — stored Vortex order versus the folders actually on
  disk, with missing and unlisted entries.
- **Backup drift** — disabled-in-backup, absent-from-backup, empty staging
  folders and stale deployments.

## Main findings for this collection

- **One mod is confirmed obsolete:** `Stash Filters` (Nexus 5298). The author
  states that patch 2.5 added the same stash-filter functionality and the mod is
  no longer needed.
- **One mod is partial overlap:** `Vehicle Customizer` (19243) overlaps the
  official CrystalCoat/TWINTONE system, but persists a per-vehicle look and may
  cover unsupported models. Test before removing.
- **Most "official feature" matches are not obsolete.** Photo Mode poses,
  appearance presets, custom hair, body mods, AMM, metro tweaks, radio stations,
  bug fixes and frameworks remain additive. For example, `Auto Drive Enhanced`
  enhances official AutoDrive, and `Filter Saves` was updated for 2.5 and adds
  search/filters that vanilla does not have.
- **Framework deployment is currently healthy.** The latest scan (after the
  collection was fully deployed in Vortex) shows all 19 tracked frameworks
  deployed with their binaries present — CET 1.38.1, RED4ext 1.31.1, redscript
  0.5.32, ArchiveXL 1.28.13, TweakXL 1.12.2, Codeware 1.21.6 and the rest — and
  1,423 of 1,424 staging folders active (13,227 deployed files). An earlier
  scan in this session caught the collection mid-deploy (1,138 active, no
  framework files deployed), which is why the app reports live state rather
  than a frozen snapshot. Re-scan after any mass enable/disable in Vortex.
- **No stale deployment in the current manifest.** An earlier pass that only
  walked the standard mod roots falsely flagged twelve body/clothing packs (the
  `Peachu …` group, `Aurore Cassel`, `Knee High Boots`, `Zaphire sliders`). They
  deploy into custom top-level folders (`EBB`, `EBBP`, `RB`, `Vanilla`, …) and
  their files are present. The scanner now walks the whole game folder.
- **Three REDmod folders are empty:** `Lost And Found Store`,
  `MONSTERaider Atelier Store` and `Wrogan Holo Hood off Hyst EBB`. The first two
  are not in the stored order; the third is an empty order entry. Remove the
  empty shells instead of appending them. If a populated folder is added later,
  append it after the stored order.
- **Seven deployed shared paths.** Eight Peachu packs share `codes.txt`; three
  vehicle/prop pairs share archive paths; and the two
  `nightcitytrafficoverhaul` `.reds` paths are now live too, since all three
  traffic mods are active in the current deployment. Direct collisions
  understate archive-internal conflicts.

## Vortex-free deploy kit (v1.2)

The app can export everything needed to recreate the collection **without
Vortex**: a zip containing `manifest.json` (generated live from
`vortex.deployment.json` — every deployed file, its game path, its staging
source, size, plus the REDmod load order), `install.ps1`, `undo.ps1`, and
`README-deploy.txt` (Fix & Order tab → “Download deploy kit”, or
`/api/export/deploy-kit.zip`).

On this machine or a fresh one, copy the Vortex staging folder over
(LARGE — about 50 GiB deployed here), unzip the kit, close the game, and run:

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1 -WhatIf   # preview
powershell -ExecutionPolicy Bypass -File .\install.ps1           # deploy
```

`install.ps1` parameters: `-GamePath` (default: this machine's install),
`-StagingPath` (default: your detected staging folder), `-Mode HardLink|Copy`
(hardlink falls back to copy across drives). It refuses to run while
Cyberpunk 2077 is running or if the game folder looks wrong, backs up every
overwritten file to `<Game>\_vortexfree_backup\<timestamp>` with a ready-made
`undo.ps1`, and writes the REDmod load order. Collision winners are already
resolved in the manifest, so replay order doesn't matter. Disabled mods are
not included — the manifest mirrors exactly what Vortex had deployed.
Manual installs that were never in Vortex (ReShade/OptiScaler proxies) are
not staging payloads and are not recreated; the script never deletes
unmanaged game files.

The Fix & Order tab also offers **Dry-run check** (`POST /api/deploy/dryrun`)
and kit status (`GET /api/deploy-kit/info`) without changing anything.

## Streaming downloads (v2.2.1)

Mod/framework downloads now stream to disk (`downloadToFile`) instead of
buffering the whole archive in memory — multi-GB mods (e.g. large
animation packs) previously failed with “Array buffer allocation failed”.

## Extractor chain fix (v2.2)

Update installs now try extractors in order (full 7z → Windows `tar.exe`
(bsdtar) → crash-reporter `7za.exe`) until one succeeds, cleaning partial
output between tries and reporting the real extractor error. The bundled
crash-reporter 7za is a trimmed build **without RAR support**, which made
every `.rar` mod update fail extraction; bsdtar handles zip/7z/rar.
Already-downloaded archives are reused on retry instead of re-downloaded.

## Visible update progress (v2.1)

Update actions (single **Update**, **Update all outdated**, Log Doctor
updates) drive a sticky live panel in the Updates tab: overall progress
bar, “processed X/Y · updated · failed” counts, current mod + step
(Downloading → Extracting → Updating staging → Deploying, polled from the
job), and a scrolling activity log with per-mod ✓/✗ lines. Each outdated
row also gets a live **Status** cell (step → ✓ updated / failed). Update-all
supports **Cancel after current mod** and ends with a summary box;
single updates verify >0 files deployed and refresh the list immediately.
Scan progress (bar + current mod name) got the same treatment, and the
scan/framework pollers now correctly stay alive on the Updates tab.

## Delete old version after update (v1.12)

Unlike Vortex (which keeps the previous version as a separate disabled
mod), app updates replace the staging folder in place. The **Delete old
version after update** checkbox (Updates tab, default on,
`GET/POST /api/mods/update-settings`) goes further: after a *verified*
successful update it permanently deletes that deploy's backup (old staging
contents + old game files) and prunes older extracted/downloaded copies of
the same mod — no undo for that mod afterwards (re-download the old file
from Nexus if ever needed). Turn it off to keep the previous keep-backup +
Undo behavior. Applies to mod updates and framework updates alike.

## Catalog dates, priority order, update progress (v1.11)

- **Catalog → Installed column** — package timestamp from each mod folder
  (the same timestamp Vortex shows), sortable ascending/descending like
  other columns (`installedTs`/`installedDate` in the catalog).
- **Load Order → Global priority order** — every mod, searchable, with
  ⤒/↑/↓/⤓ move buttons (e.g. put ArchiveXL at the top so it loads first;
  lower entries win file conflicts). Saved via `POST /api/priority/order`
  to `<app-data>\priority-order.json` (`GET /api/priority/order`,
  `POST /api/priority/reset`, export at `/api/export/priority-order.json`).
  When saved, deploy-kit manifests are generated from staging in this
  order (`winnerSource: "app-priority"`) instead of replaying Vortex's
  deployment; without it, the exact Vortex deployment is replayed.
  Vortex keeps its own priority in its database — export mirrors it.
- **Update scan progress** — progress bar + current mod name
  (`job.current`), buttons disable while scanning, **Update all outdated**
  runs the list sequentially with a summary. Single-mod **Update** (in
  Updates list and Log Doctor) shows live steps (download → extract →
  staging → deploy, polled from the job) in the button/result area,
  verifies >0 files deployed, and surfaces failures inline.

## App layout (v1.10)

Tabs are organized by job; the app version shows in the top bar
(`v1.10.0` — if you don’t see it, you’re on an older build; run the Setup):

- **Overview** — status at a glance, launch button, next actions.
- **Updates** — Nexus OAuth sign-in, 2.51 Framework Updater, Mod Updates
  scan/install, collection downloader, and the three install routes.
- **Fix & Order** — launch readiness, ordered fix plan, duplicates,
  dependencies/sync, Log Doctor (+ plugin actions), snapshots/diff,
  quarantine, Vortex-free deploy kit.
- **Catalog** — every mod; click for details + images.
- **Load Order** — REDmod order editor.
- **Conflicts** — direct collisions + unmanaged files.
- **Audit** — obsolete/review/keep tiers.
- **Health** — framework table, deployment snapshot, backup drift lists.

## Mod updates + images (v1.9)

Vortex-style update flow (Fix & Order → **Mod updates**):

- **Scan for updates** (`POST /api/mods/scan-updates`, progress via
  `GET /api/mods/updates`) — dedupes active mods by Nexus ID, fetches each
  mod's latest main file via the Nexus API using your Nexus OAuth sign-in
  (120 ms spacing, one 429 retry), caches results 24 h in
  `<app-data>\update-cache.json` (Rescan all forces). Installed version =
  highest copy version, or the app-applied version for updater-managed mods.
- **Update** per outdated row (`POST /api/mods/update-install`) — one click:
  download latest → extract → replace staging contents (backed up) →
  hardlink-deploy to game. Game + Vortex must be closed. Undo from the
  Health tab backups. The Log Doctor per-mod buttons remain as shortcuts.

**Mod images:** clicking a mod (Catalog/Audit/Updates rows) opens the detail
modal with the Nexus preview image(s) at the top — main image plus
thumbnails when the API provides a gallery (`GET /api/mods/:id/images`,
1 h in-memory cache; uses `picture_url` from the Nexus API, gallery list if
`/images.json` yields any). Without a Nexus sign-in it degrades to a Nexus-page
link. Nexus web pages are Cloudflare-protected, so images come from the
official API only — no scraping.

## Launching the game (v1.7)

The top bar has **Launch game** (direct `bin\x64\Cyberpunk2077.exe`, like
MO2's priority launch), a **Steam** option (`steam://run/1091500`), a
live game-status line (running/closed, exe version, outdated-framework
count, polled every 5s), and a **Stop game** button while it runs
(`POST /api/game/stop`). Also in the Electron File menu.

- `GET /api/game/status`, `POST /api/game/launch {via, force}`,
  `POST /api/game/stop`.
- Direct launch needs no VFS: mods load because deployment puts real files
  in the game folder (RED4ext/CET ASIs, REDmods, archives). Vortex and
  Steam are not involved (Steam may still need to be installed for some
  overlays/cloud saves, but the game itself starts from the exe).
- Pre-launch warnings: outdated-for-2.51 frameworks and readiness failures
  block the first launch attempt with a confirm listing them; `force`
  launches anyway. Already-running returns 409.

## 2.51 Framework Updater (v1.5.0)

Patch 2.51 broke the old native frameworks (RED4ext 1.31.1 “Detour error
code: 6”, CET 1.38.1 “Only 2.50 is supported”). The **Health tab → Framework
Updater** card handles this end-to-end:

- Detects the game version from `Cyberpunk2077.exe`, compares installed
  framework versions against 2.51 minimums (RED4ext ≥1.32.0, CET ≥1.39.0,
  ArchiveXL ≥1.29.0, TweakXL ≥1.13.0, Codeware ≥1.22.0, redscript ≥0.5.32),
  and shows log evidence (`GET /api/frameworks/status`). The scanner also
  flags this in Health/readiness/fix-plan (`outdated251`).
- **Download update** fetches the latest main file for that mod from Nexus
  via your Nexus sign-in (`POST /api/frameworks/download`, background job),
  downloads and extracts it under `<app-data>\framework-updates\`.
- **Update in Vortex & deploy** (`POST /api/frameworks/deploy`) — the
  one-click path: replaces the framework's Vortex staging folder contents
  with the downloaded version (folder name unchanged, so Vortex keeps
  tracking the mod; old staging backed up first and verified complete),
  then hardlink-deploys from staging into the game exactly like Vortex,
  including removing game files the new version dropped. Requires game
  *and* Vortex closed (409 otherwise). Undo
  (`POST /api/frameworks/undo`) restores both the game files and the
  staging folder from the backup in `<app-data>\framework-backups\`.
  Vortex's version label in its UI may lag until it refreshes mod info,
  but everything Vortex deploys from then on is the new version. Installing
  the downloaded zip via Vortex's UI remains the alternative. Because the
  staging folder name is unchanged, the app records the applied version in
  its settings (`appliedFrameworkVersions`) and the scanner prefers it over
  the folder-name version (`versionSource: app-updater`, shown as “via app
  updater”); it also backfills from existing non-undone framework deploy
  backups (`fw-backup.json`), so updates applied by older builds are
  recognized too. Undo clears the recorded version.
- After updating: clear caches (Log Doctor buttons), then launch.

- **Plugin Doctor (v1.8)** — parses the newest RED4ext log's plugin-loading
  sequence: plugins RED4ext marks incompatible with the current patch
  (skipped, feature off) and the plugin it was still loading when the process
  died (crash-on-load, e.g. an outdated address hash). Each group names the
  source mod (via the deployment manifest) and offers:
  **Disable plugin (quarantine)** (`POST /api/plugins/disable` — moves
  `red4ext/plugins/<name>` to the reversible quarantine; restore from
  Quarantine history), **Exclude from deploy kit**, and
  **Download 2.51 update** (`POST /api/mods/update-download`, the generalized
  framework-update download for any mod by Nexus ID) followed by
  **Update in Vortex & deploy** (`POST /api/mods/deploy-update`, same
  staging-swap + hardlink deploy + undo machinery as core frameworks).
  Background job state via `GET /api/mods/update-job`.

## Log Doctor (v1.4)

The Fix & Order tab groups raw log error lines (newest CET / redscript /
cybercmd / RED4ext-plugin logs, tail-scanned) into actionable issues under
**Log Doctor** (`catalog.fixpack.logDoctor`). Lines are normalized and
grouped by pattern (unknown tweak property, clone-from-missing-record,
ArchiveXL node-type mismatch, rejected pose tables, …), classified as
`benign` / `mod-bug` / `check`, and mapped to culprit mods by searching
deployed files and active `r6/tweaks` YAML contents. Bare-filename false
positives (e.g. a mod name containing “Missing”) are filtered. If the newest
logs are stale (>30 days) the UI says so — launch once and Rescan before
trusting them.

Since 2.10.0, Log Doctor also attributes by *when* things failed: errors
logged while RED4ext was loading a plugin are grouped under that plugin
(with the previously loaded plugins listed for crash context), CET Lua
errors are grouped by the file that threw them and mapped to their CET
mod, and recent crash dumps/reports in the game folder get their own
group. Plugin crashes show which plugins loaded successfully just before.

Safe one-click actions (game must be closed; all reversible):

- **Quarantine stale logs** (`POST /api/logs/clear`) — moves newest logs to
  the app quarantine (same manifest/restore flow as other quarantines);
  fresh logs are written on next launch.
- **Clear redscript/TweakDB caches** (`POST /api/cache/clear`) — quarantines
  `r6/cache/modded/*`; rebuilt automatically on next launch.
- **Disable CET mod** (`POST /api/cet-mods/disable`) — quarantines a CET
  mod folder (`bin/x64/plugins/cyber_engine_tweaks/mods/<name>`) blamed
  for Lua errors, restorable from Quarantine history.
- **Exclude from deploy kit** (`POST/DELETE /api/deploy/exclude`,
  `GET /api/deploy/excluded`) — removes a culprit mod's files from the
  Vortex-free deploy manifest only (Vortex state untouched).
- **Diagnostics export** (`GET /api/log-doctor/report`) — copyable text
  report (versions, readiness failures, top Log Doctor issues with
  culprits) for bug reports.
- **Patch tweak property** (`POST /api/tweak-patch/preview|apply`) — for
  “Unknown property” errors: previews every staging `r6/tweaks` YAML block
  that sets the property on the offending record, then (on confirm) backs up
  originals to `<app-data>\tweak-backups\<timestamp>` and removes just those
  property lines via temp-file rename (the deployed game copy is untouched
  until you redeploy). Binary `.archive` bugs cannot be patched — Log Doctor
  says so and points at update/exclude instead.

## Direct REDmod ordering + Nexus downloader (v1.3)

**Load order editor (REDmod tab).** Drag rows (or use ↑/↓), then
**Save order to game**: the app validates the full populated set, refuses
while Cyberpunk 2077 is running, backs up the existing
`V2077\Load Order\V2077-load-order-<profile>.json`, and writes the new order
directly to the game file (`POST /api/redmod/order`). Your order is also
remembered in the app (`GET /api/redmod/order`, source `app` vs `vortex`) and
used by the redmod-order export and the deploy kit. **Restore Vortex order**
(`POST /api/redmod/order/reset`) rewrites Vortex's order. Caveat: Vortex
rewrites that JSON on every deploy from its own database — if you deploy in
Vortex after editing here, copy the order into Vortex or re-save here.

**Nexus collection downloader (Updates tab).** Sign in with your Nexus
account via **OAuth 2.0 Authorization Code + PKCE** (public client, no client
secret, no personal API key). `POST /api/nexus/oauth/start` opens the browser
authorize URL and listens on the loopback redirect
`http://127.0.0.1:41400/oauth/callback`; `GET /api/nexus/oauth/status` reports
sign-in/pending/error state; `DELETE /api/nexus/oauth` revokes and removes
tokens. Access tokens are verified against Nexus's JWKS, refreshed
automatically (single-flight) via the refresh token, and stored in
`settings.json` (encrypted with Electron `safeStorage` / DPAPI when available).
API calls send `Authorization: Bearer …`, `Application-Name: Overload` and
`Application-Version`.
`GET /api/nexus/plan` shows the pinned download plan (every active mod with
a Nexus file ID — 1,418 of 1,423 here). `POST /api/nexus/download` runs a
background job: resolve a download link per file, download the archive to
`<app-data>\downloads`, and (default) extract it with the game's `7za.exe`
(or system 7z/tar) into `<app-data>\collection`. Progress/failures via
`GET /api/nexus/job`, cancel via `POST /api/nexus/download/cancel`. The old
`/api/nexus/key` endpoint now returns 410; legacy saved API keys are removed
at startup. Free accounts
are rate-limited and some files need manual download — failures are listed
with Nexus links. Downloaded archives are a re-acquisition backup; mods
with FOMOD choices still need their variant checked after extraction.

**The three install routes** (also shown in the app):

- **A · Files already here:** deploy kit + your existing staging folder → `install.ps1`. No downloads.
- **B · Fresh PC with files:** copy the staging folder (≈50 GiB) + kit → `install.ps1`.
- **C · Fresh PC without files:** Nexus downloader above re-acquires pinned archives.

## Fix & Order tab (v1.1)

Everything below is computed on each scan; nothing writes to Vortex.

- **Launch readiness** — core frameworks deployed, framework binaries at known
  paths, redscript/TweakDB cache freshness vs. the last Vortex deploy, log
  currency, broken inferred dependencies, REDmod reconciliation, and deployed
  direct collisions.
- **Ordered fix plan** (`/api/export/fix-plan.md`) — prioritized steps:
  deploy missing frameworks, disable confirmed-obsolete mods, fix broken
  dependencies, re-deploy sync mismatches, resolve duplicate installs,
  remove empty REDmod folders, confirm collision winners, test partial
  overlaps, and spot-check old uploads. Vortex steps are applied by you in
  the Vortex UI with the game closed.
- **Duplicate installs** — same Nexus ID installed multiple times, ranked
  (active/newest first) with a suggested keep. Some are deliberate variants;
  verify before disabling extras.
- **Dependency inference** — CET mods need CET, `.reds` needs redscript,
  archives need ArchiveXL, RED4ext payloads need RED4ext, plus keywords such
  as Codeware / Mod Settings in the mod text. Heuristic, labelled as such.
- **Sync mismatches** — enabled in the (older) backup but not deployed,
  disabled in the backup but active, or present in the game with no
  deployment entry.
- **Log analyzer** — newest CET, redscript, cybercmd and RED4ext-plugin logs
  are tail-scanned for error lines and matched back to mods where possible.
- **Old-upload spot-checks** — mods uploaded before 2025 that are still
  active (a checklist, not a removal list).
- **Snapshots & diff** (`/api/snapshots`) — save named snapshots of the
  collection state, then compare: added/removed/activated/deactivated mods,
  tier changes, deployed-file deltas, REDmod moves, collision winner changes
  and framework status changes. Stored under the app-data folder.
- **Quarantine** (`/api/quarantine`) — the only destructive action in the app,
  and it is reversible: empty REDmod folders and CET runtime leftovers can be
  moved to `%APPDATA%\Night City Mod Audit\quarantine` with a manifest, then
  restored exactly. The server refuses while Cyberpunk 2077 is running and
  only accepts paths from the current scan's candidate list.

## Exports

All exports are generated live from `data/catalog.json`:

| URL | Contents |
| --- | --- |
| `/api/export/audit.md` | full Markdown audit report |
| `/api/export/catalog.csv` | every mod with status, tier, rationale |
| `/api/export/conflicts.csv` | direct collisions and unmanaged groups |
| `/api/export/vortex-rules.csv` | winner/loser worksheet (`winner after loser`) |
| `/api/export/redmod-order.json` | V2077-format load order with populated unlisted folders appended |
| `/api/export/fix-plan.md` | Fix & Order plan: readiness, steps, duplicates, sync, logs |

The Vortex rules CSV is a **worksheet**, not an import file. Vortex has no
documented CSV rule import; use it to enter rules in the Vortex UI. The REDmod
JSON uses the same `entriesInOrderWithEarlierWinning` schema as the files in
`V2077\Load Order`, but always verify it in Vortex before deploying.

## Safety

- Close the game before changing Vortex rules or deploying.
- Keep the Vortex backup. Do not delete staging folders based on this report.
- Re-deploy after any rule change.
- If a framework is marked absent, fix that before judging mod conflicts; most
  of the collection depends on it.

## Configuration

Environment variables override the default paths:

- `CP2077_GAME`
- `CP2077_STAGING`
- `VORTEX_DIR`
- `CP2077_PROFILE` (optional; auto-detected from the Vortex backup when unset)
- `PORT` (default `4173`)


## Support

Overload is free, made by one person in their spare time. If it saved your
collection (or your weekend), a coffee keeps the updates coming:

<a href="https://www.buymeacoffee.com/AZzarashi"><img src="assets/logo/azzarashi-bmc-button.png" width="220" alt="Buy me a coffee"></a>

## Logo & branding assets

In [`assets/logo/`](assets/logo/): app icon (PNG sizes + `build/icon.ico`),
horizontal/stacked lockups (color, white, black), GitHub/social banner
(`banner-1584x396.png`), and the Buy Me a Coffee button image above.
The app icon is the pixel-brain emblem (`brain4-emblem-1200.png` master
in `assets/logo/`): glitch ring around a top-down twin-lobe pixel brain
with gyri and red slice-tears (EQ bars removed). Restored in brand red
from the untouched cyan variant (`emblem-cyan-1200.png`).


## Website (Firebase Hosting)

The project site lives in [`website/`](website/) and is ready to deploy to
**Firebase Hosting**:

1. Create a project at [console.firebase.google.com](https://console.firebase.google.com) and add a **Web app** to it.
2. Put your project id in `.firebaserc` and the web config values in
   `website/firebase-config.js` (Analytics activates automatically once
   `measurementId` is real).
3. Set `nexusModsUrl` in `website/app.js` to your Nexus mod page once it's live.
4. Deploy:

```powershell
npm install -g firebase-tools
firebase login
firebase deploy --only hosting
```

Local preview without Firebase: `cd website; python -m http.server 8080`
then open <http://127.0.0.1:8080>. (`firebase emulators:start` also works
and matches production URLs/cache rules.)
