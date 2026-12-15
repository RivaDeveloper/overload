Vortex-free deploy kit
======================

WHAT THIS IS
  A replayable manifest of your collection exactly as Vortex deployed it:
  every file, its game path, and the staging folder it came from. Collision
  winners are already resolved (only the winning source is listed per path),
  and the REDmod load order from Vortex is included as load-order.json.

WHAT YOU NEED
  1. A Cyberpunk 2077 install (2.51 verified) with the game CLOSED.
  2. Your Vortex staging folder (default: D:\Vortex Mods\cyberpunk2077).
     On a different PC, copy that folder over first (about 50 GiB here) -
     or deploy on this machine and skip Vortex entirely from now on.

INSTALL (fully automatic)
  powershell -ExecutionPolicy Bypass -File .\install.ps1 -WhatIf
  powershell -ExecutionPolicy Bypass -File .\install.ps1

  -GamePath     Cyberpunk 2077 folder (must contain Cyberpunk2077.exe)
  -StagingPath  Vortex staging folder with the extracted mod payloads
  -Mode         HardLink (default, like Vortex; falls back to Copy across
                drives) or Copy

  Files that already exist with different content are backed up first to
  <GamePath>\_vortexfree_backup\<timestamp> with an undo.ps1 next to them.

UNDO
  powershell -ExecutionPolicy Bypass -File .\undo.ps1
  (or run the copy inside the _vortexfree_backup timestamp folder)

AFTER DEPLOYING
  Launch the game once. redscript, TweakXL and ArchiveXL build their caches
  automatically on first launch. No Vortex, no REDmod manager needed - the
  load order file is written to V2077\Load Order for you.

NOTES / LIMITS
  - The manifest mirrors ONLY what Vortex had deployed when generated
    (active mods, current winners). Disabled mods are not deployed.
  - Manual installs that were never in Vortex deployment (e.g. ReShade /
    OptiScaler proxy DLLs in bin\x64) are game-folder files, not staging
    payloads: they already live in fresh game installs only if you copy
    them yourself. install.ps1 never deletes unmanaged game files.
  - __folder_managed_by_vortex marker files are not recreated; the game
    ignores them (only Vortex used them).
  - Exit codes: 0 ok, 1 failures, 2 some staging files missing.
