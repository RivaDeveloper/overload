<!--
  SUPERSEDED by the final upload package in ../nexus/ (description.html +
  UPLOAD_CHECKLIST.md + header image + numbered screenshots). This draft is
  kept for history; use the nexus/ files when uploading.
-->

<h1>OVERLOAD — Cyberpunk 2077 Mod Manager</h1>
<p><strong>Build, audit, update, order, fix, deploy and launch your entire Cyberpunk 2077 mod collection — with or without Vortex.</strong></p>

<h2>What it does</h2>
<ul>
  <li><strong>Collection audit</strong> — every mod checked against features CDPR added in-game (2.0/2.2/2.3/2.5), classified obsolete / review / keep / framework.</li>
  <li><strong>Update scanner</strong> — compares every active mod (deduped by Nexus ID) with the latest Nexus file; one-click <em>Update</em> downloads, replaces the mod in Vortex staging and deploys it to the game. Optional “delete old version after update” so no stale copies pile up.</li>
  <li><strong>Framework updater</strong> — detects game-patch breakage from your logs (e.g. RED4ext “Detour error code: 6” after 2.51) and updates CET / RED4ext / ArchiveXL / TweakXL / Codeware / redscript with backup + undo.</li>
  <li><strong>Log Doctor</strong> — groups raw log errors into real issues with culprit mods: crash-on-load plugins, patch-incompatible plugins, ArchiveXL mismatches, broken tweaks (with a safe auto-patch), stale logs/caches.</li>
  <li><strong>Load order</strong> — drag-and-drop REDmod editor saved straight into the game file, plus a global priority editor for all mods.</li>
  <li><strong>Conflicts</strong> — direct file collisions with current winners, classified unmanaged files.</li>
  <li><strong>Vortex-free deploy kit</strong> — export a manifest + one-command installer that recreates your exact deployment on any PC, no Vortex required.</li>
  <li><strong>Collection downloader</strong> — re-download your whole collection from Nexus with OAuth 2.0 sign-in (no API key), pinned versions.</li>
  <li><strong>Launcher</strong> — start/stop the game from the app (direct exe or Steam), with pre-launch warnings.</li>
</ul>

[SCREENSHOT: Overview dashboard]
[SCREENSHOT: Updates scan results]
[SCREENSHOT: Log Doctor grouped issues]
[SCREENSHOT: Load Order priority editor]
[SCREENSHOT: Mod detail with images]

<h2>Requirements</h2>
<ul>
  <li>Windows 10/11 (the game itself is required to launch)</li>
  <li>Vortex is <strong>optional</strong> — if present, its staging folder is detected automatically; otherwise point the app at any staging/collection folder</li>
  <li>A Nexus Mods account is optional — OAuth 2.0 sign-in (no API key) is only needed for update scans, downloads and mod images</li>
</ul>

<h2>Install</h2>
<p>Run the setup executable. On first launch, the setup wizard auto-detects your game install (Steam/Epic/GOG) and Vortex staging folder — or set them manually under Health → Game &amp; Vortex paths. The installer is unsigned, so SmartScreen may warn; choose <em>More info → Run anyway</em>.</p>

<h2>Privacy &amp; safety</h2>
<p>Everything runs locally. No telemetry. Nexus sign-in uses OAuth 2.0 Authorization Code + PKCE in your browser — no password or personal API key is requested. Tokens are stored only on your PC (encrypted with your Windows account in the desktop app) and sent only to Nexus when you trigger downloads. The audit is read-only; anything that changes files is an explicit button with backups and undo.</p>

<h2>FAQ</h2>
<p><strong>Do I still need Vortex?</strong> No. With a Vortex collection it reads your staging/deployment; without one it can download your collection from Nexus and deploy it itself.<br/>
<strong>Will it break my mods?</strong> Updates replace staging contents and deploy with full backups + Undo (unless you tick “delete old version”).<br/>
<strong>Is this affiliated with CD PROJEKT RED or Nexus Mods?</strong> No — fan-made tool, not affiliated with or endorsed by CDPR or Nexus Mods.</p>

<h2>Support</h2>
<p>Free forever. If Overload saved your collection, a coffee keeps updates coming: <a href="https://www.buymeacoffee.com/AZzarashi">buymeacoffee.com/AZzarashi</a></p>

<!--
  Screenshot checklist (capture at 1440px+ window):
  1. Overview dashboard with stats + launch button
  2. Updates tab with scan results + progress panel mid-update
  3. Framework Updater (2.51) card
  4. Log Doctor grouped issues
  5. Load Order — REDmod editor + global priority editor
  6. Mod detail modal with images
  7. First-run wizard (optional, great for the feature video)
-->
