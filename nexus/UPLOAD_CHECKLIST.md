# Overload — Nexus upload checklist

Package contents (this folder):

- `00-main-image-1920x720.png` — mod page header image
- `screenshots/01-overview.jpg` — Overview dashboard
- `screenshots/02-updates.jpg` — Mod Updates scan + install
- `screenshots/03-fix-and-order.jpg` — Fix & Order readiness checks + fix plan
- `screenshots/04-catalog.jpg` — Catalog (1,400+ mods, install dates, tiers)
- `description.html` — final page copy (paste in HTML mode)
- The mod file itself: `..\dist\Overload Setup 2.10.0.exe` (122 MB, current build)

Current status: `https://www.nexusmods.com/cyberpunk2077/mods/66307` returns
"Not found" — confirmed 15 Dec 2026 while logged in as the author, so no
draft exists at that ID. Create a fresh mod; it gets a new ID.

## 0. Create the mod

1. Click **Upload** (top-right of any Nexus page) → **Upload a mod**,
   game **Cyberpunk 2077**.
2. Nexus assigns a new mod ID and opens the editor. **Copy the new ID/URL
   and send it to me** — the website and in-app "View on Nexus" links still
   point at the dead 66307 and need updating to the real one.

## 1. Mod page fields

- **Name:** `Overload - Cyberpunk 2077 Mod Manager`
- **Category:** Utilities
- **Short summary (paste exactly):**
  `Audit, update, order, fix, deploy and launch your whole Cyberpunk 2077 mod collection — with or without Vortex. Framework updater, Log Doctor, conflict scanner and one-click updates.`
- **Main image:** upload `00-main-image-1920x720.png`
- Adult content: No. Language: English.

## 2. Main file

- Add file → choose `dist\Overload Setup 2.10.0.exe`
- File name: `Overload Setup 2.10.0`
- Version: `2.10.0`
- Category: Main Files
- File description: `Installer for Overload 2.10.0. Run it, and the first-run wizard finds your game and (optional) Vortex staging folder. Unsigned installer — if SmartScreen warns, choose More info → Run anyway.`
- Let Nexus finish its virus scan before publishing the file.
- Permissions: own work (no reuse credits needed); endorsements allowed.
  Donation/support link lives in the description (Buy Me a Coffee).

## 3. Description

1. Open the description editor, switch to **HTML** mode.
2. Paste all of `description.html`.
3. For each `<!-- [IMAGE n] -->` marker, in order 1–4: use the editor's
   image upload to insert `screenshots/0n-*.jpg`, then delete the marker.
4. Preview: check the header, lists and links render; open the
   Buy Me a Coffee and website links to confirm they work.
5. Note: once the `overload.tessarok.uk` subdomain is live, replace the
   `overload-a0f51.web.app` link in the description with the clean domain
   (the page ID/links in the app+site will be updated at the same time).

## 4. Publish and verify

1. Publish the mod.
2. Open the public page in a private/incognito window: header image,
   screenshots, description and Download button must all show.
3. Click Download once yourself to confirm the file serves.
4. Send me the live URL (especially if the ID changed) — I'll update the
   website `OVERLOAD_SITE` Nexus link and the in-app self-update link to
   match, then redeploy.

## 5. If the .exe gets quarantined (it did for 2.9.4)

Nexus auto-quarantines unsigned executables. The review path is ready:

- Public source repo: https://github.com/RivaDeveloper/overload
  (pushed from this folder; rebuild with `npm ci` + `npm run dist`,
  see BUILDING.md). Push a fresh commit for every future release so the
  repo always matches the shipped installer — reviewers check version
  tags/commits against the file hash.
- Ready-to-send email to support@nexusmods.com: `support-email.txt`
  (replace the [PASTE LIVE MOD URL HERE] placeholders, send from the
  account email). Update the SHA-256 + version in it for each new file.
