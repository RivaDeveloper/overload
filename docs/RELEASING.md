# Releasing an Overload update

One update = one bundled release across **all** channels. Never ship the
app without the website (and vice versa) in the same cycle.

## 1. Code + version

- [ ] Implement the bundled changes; verify with a real scan
      (`node` require of `scanner.js` / run the app from source).
- [ ] Bump `version` in `package.json`.
- [ ] Add a `## X.Y.Z — …` entry at the top of `CHANGELOG.md`.
- [ ] Update `README.md` feature notes if behavior changed.

## 2. Build

- [ ] `npm run dist` → `dist\Overload Setup X.Y.Z.exe`
- [ ] Record SHA-256: `Get-FileHash "dist\Overload Setup X.Y.Z.exe" -Algorithm SHA256`
- [ ] Sanity-check the packaged asar contains the changes.

## 3. Source (GitHub)

- [ ] `git add -A && git commit -m "Overload X.Y.Z - …" && git push`
      (repo must match the shipped installer so Nexus reviews stay fast)
- [ ] Tag the release: `git tag vX.Y.Z && git push origin vX.Y.Z`
- [ ] Publish the GitHub Release with the installer attached — this is
      what the website's download buttons link to (direct file download,
      no GitHub UI for visitors):
      `gh release create vX.Y.Z "dist\Overload Setup X.Y.Z.exe" --title "Overload X.Y.Z" --notes "…"`
      (GitHub normalizes the asset name to `Overload.Setup.X.Y.Z.exe`.)

## 4. Website (always, same day)

- [ ] Update `downloadUrl` + `currentVersion` in `website/firebase-config.js`
      to the new GitHub Release asset URL, and the matching hard-coded
      `data-download-link` hrefs + version text in `website/index.html`.
- [ ] If the Nexus mod ID or domain changed: update `OVERLOAD_SITE` in
      `website/firebase-config.js` (Nexus URL, site URL, BMC link).
- [ ] If the site text/version mentions changed: update `website/index.html`.
- [ ] Redeploy: `firebase.cmd deploy --only hosting`
- [ ] Verify live: download button points at the right Nexus page,
      assets load, no console errors.

## 5. Nexus

- [ ] Upload `dist\Overload Setup X.Y.Z.exe` as a new main file on the
      Overload mod page (name, version, Main Files category).
- [ ] Add the Nexus changelog entry (one line per change).
- [ ] If quarantined: send the updated review email
      (`nexus\support-email.txt`, refreshed with the new version + hash)
      to support@nexusmods.com **from a real email account** (Gmail),
      not from Nexus internal PMs.

## 6. Announce

- [ ] Confirm the public Nexus page shows the new file/version.
- [ ] Note the release in the changelog on Nexus + GitHub release page.
