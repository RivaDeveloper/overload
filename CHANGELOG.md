# Changelog

## 2.12.1 — Nexus sign-in pending-approval notice

- Updates tab now shows "sign-in coming soon" while Nexus reviews the OAuth
  client registration, instead of sending users to an "unknown client" error
  page. Sign-in switches on in a small update once the Client ID is issued.

## 2.12.0 — Nexus OAuth 2.0 sign-in (no API keys)

- Nexus sign-in now uses OAuth 2.0 Authorization Code + PKCE (public
  client, same flow as Vortex) in your default browser. No personal API
  key to create or paste; the Updates tab has Sign in / Sign out.
- Access tokens are verified against Nexus's signing keys, refreshed
  automatically, and stored only on your PC (encrypted with Windows
  DPAPI in the desktop app). Old saved API keys are removed at startup.
- Removed the API-key input/endpoints and updated every screen, the
  website and Nexus listing copy to match Nexus's API Acceptable Use
  Policy.

## 2.11.0 — Share collections, diagnostics & disk usage

- Collection sharing: export your active mods as a pinned-version
  manifest (overload-collection.json); importing it on another PC shows
  present vs missing and downloads the missing ones with that user's own
  Nexus key, Vortex-free.
- Log Doctor diagnostics export: one-click copyable/downloadable report
  (app/game/framework versions, readiness failures, top log issues with
  culprits) for bug reports.
- Health tab disk usage: app-data breakdown (downloads, framework
  downloads, backups, quarantine, snapshots) with safe cleanup of the
  re-downloadable caches only — restore points are never auto-deleted.

## 2.10.1 — Nexus links fixed

- In-app and website Nexus links now point at the live mod page
  (nexusmods.com/cyberpunk2077/mods/41400); the app update check uses
  the same ID. No functional changes since 2.10.0.

## 2.10.0 — Smarter Log Doctor

- Errors logged while RED4ext was loading a plugin are now attributed to
  that plugin (with the plugins that loaded successfully just before it
  shown for crash context).
- CET Lua errors are grouped by file and mapped to the CET mod that owns
  them, with a one-click “Disable CET mod (quarantine)” action.
- Recent crash artifacts (dumps/reports in the game folder) are surfaced
  as their own Log Doctor group and cross-referenced with plugin crashes.
- Fix & Order prioritizes plugin-crash / plugin-load / CET-Lua groups at
  the top of the fix plan.

## 2.9.4 — Cleaner window top

- Native File/View/Help menu bar hidden by default (press Alt to show
  it), window title shortened to just “Overload”.

## 2.9.3 — Top-down brain logo + new support link

- Brain redesigned top-down: twin-lobe pixel brain with gyri inside the
  glitch ring (EQ bars at top/bottom removed), restored in brand red
  from the untouched cyan master. App icon/sidebar/website/README use it.
  Master in `assets/logo/` as `brain4-*`; cyan source kept as
  `emblem-cyan-1200.png`.
- Support link moved to buymeacoffee.com/AZzarashi everywhere.
- Matching AZzarashi banner/logo/button artwork in `assets/logo/`.

## 2.9.0 — Rounded-modern redesign

- Whole shell reshaped: floating rounded sidebar panel, pill buttons,
  16px-radius cards with soft shadows (chamfered clip-paths removed),
  rounded inputs/tables/modals, roomier spacing. Same red Overload theme.


## 2.8.0 — Clarity redesign

- **Conflicts** rewritten in plain language: live clashes first, installer
  metadata (fomod/readme) and disabled-mod clashes hidden behind toggles,
  compact “also wants this file” lists, plain stat cards.
- **Fix & Order** reordered: fix plan right after readiness with jump
  buttons (“View in Log Doctor ↓”, “Go there ↓”), plain action labels
  (“In Vortex” / “Below ↓”), benign log lines collapsed into one summary,
  snapshots/deploy-kit/old-upload checks folded into advanced sections.
- **Health** simplified: plain statuses (Working / Missing / …), framework
  details (folder, binaries, backup) behind per-row Details toggles, paths
  card and backup lists folded under “advanced” disclosures.

## 2.7.0 — Public-release prep

## 2.6.0 — Full UI redesign

- Left **sidebar navigation** with emblem brand block, icon+label tabs,
  game status + Launch/Steam/Stop pinned at the bottom, Buy Me a Coffee
  and scan metadata in the footer; collapses to an icon rail on narrow
  windows and a top bar on phones.
- Page-header strip with the active section title; chamfered
  clipped-corner cards, red-bar section headers, mono stat numerals, and a
  subtle grid backdrop over the scanline texture.

## 2.5.3 — CRT-glitch cyberpsycho logo

## 2.5.3 — CRT-glitch cyberpsycho logo

- Logo remade in the reference style: chunky pixel brain (side profile with
  cerebellum + stem) with circuit traces inside, surrounded by a static-noise
  ring and tick bars, scanlines + glitch slices over everything. Red primary
  palette with a cyan alternate (`emblem-cyan-1200.png`). App icon, favicon,
  top-bar brand mark and all lockups/banner regenerated from it.


## 2.5.0 — Cyberpsycho emblem + red theme

- New detailed logo: overloaded chrome head emblem (one burning optic, one
  blown socket with sparks and a crack, exposed cabling, broken warning
  ring) with a red gradient OVERLOAD wordmark and hazard-stripe bar.
  Full asset set in `assets/logo/` (icons, horizontal/stacked lockups,
  mono variants, social banner); app icon regenerated from the emblem.
- App accent color changed from yellow to cyberpsycho red throughout.


## 2.4.0 — Logo set + support button

- Full logo suite in `assets/logo/` (icons, horizontal/stacked lockups,
  mono variants, social banner, Buy Me a Coffee button art).
- **Buy me a coffee** button in the app top bar (buymeacoffee.com/RivaDev),
  Electron Help menu, and README.


## 2.3.0 — Renamed to Overload

- The app is now **Overload** (cyberpsychosis from too much chrome is the
  collection-overload problem it manages). Same appId, so the installer
  upgrades in place; user data migrates automatically from
  `%APPDATA%\Night City Mod Audit` to `%APPDATA%\Overload` on first
  launch. New lightning-bolt icon.


## 2.0.0 — "For everyone"

- Auto-detection of the Cyberpunk 2077 install (Steam libraries, Epic, GOG,
  registry) and Vortex staging folder, with a first-run setup wizard and a
  reusable paths card on the Health tab.
- Game version is read from `Cyberpunk2077.exe`; framework requirements are
  tabled per game patch (2.50 and 2.51) instead of hardcoded.
- Vortex profile auto-detection (Cyberpunk 2077 profile from the Vortex
  backup) when no profile is configured.
- Nexus metadata is fetched on demand during update scans and cached
  per-user, so collections other than the bundled snapshot work too.
- Settings live in the app-data `settings.json`
  (`game`, `staging`, `vortex`, `profile`, optional `gameVersion` override).

## 1.12.0

- “Delete old version after update” option (default on): verified updates
  prune the old staging backup and older downloads/extracts; deploy picks
  the highest extracted version instead of the newest folder.

## 1.11.0

- Catalog **Installed** date column/sort; **global priority order** editor
  for all mods (used by deploy-kit manifests); update-scan progress bar,
  current-mod display, and Update-all.

## 1.10.0

- App layout reorganized: **Updates** tab (framework updater, mod updates,
  Nexus downloader), app version in the top bar.

## 1.9.0

- Mod update scanner (deduped by Nexus ID, 24 h cache) with one-click
  update install; mod images in the detail modal via the Nexus API.

## 1.8.0

- Plugin Doctor: crash-on-load and patch-incompatible RED4ext plugins from
  the RED4ext log, plugin quarantine-disable, generic per-mod updates.

## 1.7.z

- 1.7.1: applied framework versions recorded/backfilled so updated
  frameworks no longer display as outdated.
- 1.7.0: standalone game launcher (direct exe / Steam), live game status.

## 1.6.0

- Framework “Update in Vortex & deploy”: staging swap + hardlink deploy
  with backup/undo; Vortex must be closed.

## 1.5.0

- 2.51 Framework Updater: detection (versions + log evidence), download of
  current framework builds via your Nexus key, deploy with backup/undo.

## 1.4.0

- Log Doctor: grouped log issues with culprits and safe actions (quarantine
  logs/caches, tweak-property patching with backups, deploy-kit exclusion).

## 1.3.0

- Direct REDmod load-order editor (writes the game load-order JSON with
  backup); Nexus collection downloader (your API key, download + extract +
  report).

## 1.2.0

- Vortex-free Deploy Kit: manifest + `install.ps1`/`undo.ps1` generated
  from the live Vortex deployment.

## 1.1.0

- Fix & Order pack: duplicates, dependency inference, sync checks, log
  analysis, launch readiness, snapshots/diff, quarantine, fix plan.

## 1.0.0

- Initial Windows app (Electron + NSIS installer) with obsolete-mod audit,
  framework health, conflicts, REDmod order and exports.
