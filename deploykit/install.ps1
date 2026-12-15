<#
.SYNOPSIS
  Vortex-free deployment for the Night City Mod Audit collection.

.DESCRIPTION
  Replays manifest.json (generated from vortex.deployment.json): for every
  entry, links (or copies) the file from the Vortex staging folder into the
  game folder, exactly where Vortex put it. Collision winners are already
  resolved in the manifest - only the winning source is listed per path.

  Files already present with different content are backed up first to
  <GamePath>\_vortexfree_backup\<timestamp>, with an undo.ps1 alongside.

.PARAMETER GamePath
  Cyberpunk 2077 install folder. Must contain Cyberpunk2077.exe.

.PARAMETER StagingPath
  Vortex staging folder (the extracted mod payloads). Copy this folder from
  the source machine if deploying on a different PC.

.PARAMETER Mode
  HardLink (default, like Vortex; falls back to Copy when linking fails,
  e.g. across drives) or Copy.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\install.ps1 -WhatIf
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\install.ps1
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [string]$GamePath    = 'D:\SteamLibrary\steamapps\common\Cyberpunk 2077',
  [string]$StagingPath = 'D:\Vortex Mods\cyberpunk2077',
  [ValidateSet('HardLink','Copy')][string]$Mode = 'HardLink'
)

$ErrorActionPreference = 'Stop'

# --- Safety checks ---------------------------------------------------------
$exeCandidates = @((Join-Path $GamePath 'bin\x64\Cyberpunk2077.exe'), (Join-Path $GamePath 'Cyberpunk2077.exe'))
if (-not ($exeCandidates | Where-Object { Test-Path -LiteralPath $_ })) {
  throw "GamePath does not look like a Cyberpunk 2077 install (no bin\x64\Cyberpunk2077.exe): $GamePath"
}
if (Get-Process -Name 'Cyberpunk2077' -ErrorAction SilentlyContinue) {
  throw 'Cyberpunk 2077 is running. Close the game first.'
}
if (-not (Test-Path -LiteralPath $StagingPath)) {
  throw "StagingPath not found: $StagingPath (copy the Vortex staging folder next to this kit and pass -StagingPath)"
}
$manifestPath = Join-Path $PSScriptRoot 'manifest.json'
if (-not (Test-Path -LiteralPath $manifestPath)) {
  throw "manifest.json not found next to install.ps1 ($PSScriptRoot)"
}
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
$entries = @($manifest.entries)
Write-Host ("Deploying {0} files from {1} -> {2} (mode: {3})" -f $entries.Count, $StagingPath, $GamePath, $Mode)
if ($WhatIfPreference) { Write-Host '(dry run - nothing will be changed)' }

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupRoot = Join-Path $GamePath "_vortexfree_backup\$stamp"
$created = New-Object System.Collections.Generic.List[string]
$backedUp = New-Object System.Collections.Generic.List[string]
$linked = 0; $copied = 0; $skipped = 0; $missing = 0; $failed = 0
$i = 0

function Backup-Existing([string]$dst, [string]$rel) {
  $backupFile = Join-Path $backupRoot ($rel -replace '/', '\')
  New-Item -ItemType Directory -Force -Path (Split-Path $backupFile -Parent) | Out-Null
  Copy-Item -LiteralPath $dst -Destination $backupFile -Force
  $backedUp.Add($rel)
}

foreach ($e in $entries) {
  $i++
  if ($i % 1000 -eq 0) { Write-Host ("  ... {0}/{1} (linked {2}, copied {3}, skipped {4}, missing {5})" -f $i, $entries.Count, $linked, $copied, $skipped, $missing) }
  $rel = ([string]$e.p) -replace '/', '\'
  $src = Join-Path $StagingPath (Join-Path ([string]$e.s) $rel)
  $dst = Join-Path $GamePath $rel

  if (-not (Test-Path -LiteralPath $src)) { $missing++; continue }

  # Already the exact same file (hardlink to the staging file)?
  if (Test-Path -LiteralPath $dst) {
    $item = Get-Item -LiteralPath $dst -Force
    $targets = @()
    if ($item.LinkType -eq 'HardLink' -and $item.Target) { $targets = @($item.Target) }
    $sameLink = $false
    foreach ($t in $targets) { if ([string]$t -eq $src) { $sameLink = $true } }
    if ($sameLink) { $skipped++; continue }
  }

  if (-not $PSCmdlet.ShouldProcess($dst, 'deploy')) { continue }

  try {
    if (Test-Path -LiteralPath $dst) {
      Backup-Existing $dst ([string]$e.p)
      Remove-Item -LiteralPath $dst -Force
    } else {
      $created.Add([string]$e.p)
    }
    $parent = Split-Path $dst -Parent
    if (-not (Test-Path -LiteralPath $parent)) {
      New-Item -ItemType Directory -Force -Path $parent | Out-Null
    }
    $didLink = $false
    if ($Mode -eq 'HardLink') {
      try {
        New-Item -ItemType HardLink -Path $dst -Target $src -ErrorAction Stop | Out-Null
        $didLink = $true
      } catch {
        Copy-Item -LiteralPath $src -Destination $dst -Force
      }
    } else {
      Copy-Item -LiteralPath $src -Destination $dst -Force
    }
    if ($didLink) { $linked++ } else { $copied++ }
  } catch {
    $failed++
    Write-Warning ("FAILED {0}: {1}" -f $e.p, $_.Exception.Message)
  }
}

# --- REDmod load order (optional, from the kit) -----------------------------
$loadOrderSrc = Join-Path $PSScriptRoot 'load-order.json'
if (Test-Path -LiteralPath $loadOrderSrc) {
  $loRel = 'V2077\Load Order\V2077-load-order-s4tcYXzab.json'
  $loDst = Join-Path $GamePath $loRel
  if ($PSCmdlet.ShouldProcess($loDst, 'write REDmod load order')) {
    try {
      if (Test-Path -LiteralPath $loDst) { Backup-Existing $loDst ($loRel -replace '\\', '/') }
      else { $created.Add(($loRel -replace '\\', '/')) }
      New-Item -ItemType Directory -Force -Path (Split-Path $loDst -Parent) | Out-Null
      Copy-Item -LiteralPath $loadOrderSrc -Destination $loDst -Force
      Write-Host 'REDmod load order written.'
    } catch { Write-Warning ("load order write failed: {0}" -f $_.Exception.Message) }
  }
}

# --- Undo manifest + script --------------------------------------------------
if (-not $WhatIfPreference) {
  New-Item -ItemType Directory -Force -Path $backupRoot | Out-Null
  $undoData = @{
    gamePath  = $GamePath
    created   = @($created)
    backedUp  = @($backedUp)
    linked    = $linked
    copied    = $copied
  }
  $undoData | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $backupRoot 'undo-manifest.json') -Encoding UTF8
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'undo.ps1') -Destination (Join-Path $backupRoot 'undo.ps1') -Force
  Write-Host ("Undo data saved to {0}" -f $backupRoot)
}

Write-Host ''
Write-Host ("Done. linked={0} copied={1} skipped(already deployed)={2} missing-in-staging={3} failed={4}" -f $linked, $copied, $skipped, $missing, $failed)
if ($missing -gt 0) { Write-Host 'WARNING: some staging files were missing - the install is incomplete for those mods.' }
if ($failed -gt 0) { exit 1 }
if ($missing -gt 0) { exit 2 }
exit 0
