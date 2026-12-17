# Building Overload from source

Overload is an Electron desktop app (Node.js local server + vanilla JS UI).
There are no native dependencies to compile — the installer is produced
directly from the sources in this repository with electron-builder.

## Prerequisites

- Windows 10/11 (the NSIS installer target is Windows-only)
- Node.js 18 or newer (with npm)

## Build the installer

```powershell
npm ci            # install the exact dependency versions from package-lock.json
npm run dist      # electron-builder --win nsis
```

Output: `dist\Overload Setup <version>.exe` (version from `package.json`),
plus `dist\win-unpacked\` with the unpacked app.

`npm run pack` builds only the unpacked directory (`electron-builder --dir`)
if you just want to inspect the packaged `app.asar`.

## What gets packaged

Per the `build` section of `package.json`, the app archive contains only:

- `electron/` — the Electron shell (window, menus, external-link handling)
- `server.js` — local HTTP API used by the UI
- `scanner.js` — reads the mod collection, deployment and logs (read-only)
- `public/` — the web UI served locally by the app
- `deploykit/` — the Vortex-free deployment script exported for users
- `data/nexus-meta.json` — public Nexus metadata cache shipped with the app

The Windows icon is `build/icon.ico`. Installs are per-user; user data
(settings, Nexus OAuth tokens, catalog caches, backups) lives under
`%APPDATA%\Overload` and is never part of the build.

## Run without packaging

```powershell
npm start         # launch the Electron app from source
npm run serve     # run just the local server + UI in a browser (dev)
```
