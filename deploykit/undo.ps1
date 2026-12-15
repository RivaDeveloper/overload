<#
.SYNOPSIS
  Undo a Vortex-free deployment made by install.ps1.

.DESCRIPTION
  Reads undo-manifest.json next to this script: restores every backed-up file
  and deletes every file the install created. Run the copy inside
  <GamePath>\_vortexfree_backup\<timestamp>\undo.ps1, or pass that folder
  with -BackupRoot. Close Cyberpunk 2077 first.
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [string]$BackupRoot = ''
)

if (-not $BackupRoot) { $BackupRoot = $PSScriptRoot }

$ErrorActionPreference = 'Stop'

$manifestPath = Join-Path $BackupRoot 'undo-manifest.json'
if (-not (Test-Path -LiteralPath $manifestPath)) {
  throw "undo-manifest.json not found in $BackupRoot"
}
if (Get-Process -Name 'Cyberpunk2077' -ErrorAction SilentlyContinue) {
  throw 'Cyberpunk 2077 is running. Close the game first.'
}
$data = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
$gamePath = [string]$data.gamePath
if (-not ((Test-Path -LiteralPath (Join-Path $gamePath 'bin\x64\Cyberpunk2077.exe')) -or (Test-Path -LiteralPath (Join-Path $gamePath 'Cyberpunk2077.exe')))) {
  throw "Game folder in manifest looks wrong: $gamePath"
}
Write-Host ("Undoing deployment in {0} (dry run: {1})" -f $gamePath, $WhatIfPreference)

foreach ($relRaw in @($data.backedUp)) {
  $rel = ([string]$relRaw) -replace '/', '\'
  $src = Join-Path $BackupRoot $rel
  $dst = Join-Path $gamePath $rel
  if (-not $PSCmdlet.ShouldProcess($dst, 'restore backup')) { continue }
  if (Test-Path -LiteralPath $src) {
    New-Item -ItemType Directory -Force -Path (Split-Path $dst -Parent) | Out-Null
    if (Test-Path -LiteralPath $dst) { Remove-Item -LiteralPath $dst -Force }
    Copy-Item -LiteralPath $src -Destination $dst -Force
    Write-Host "  restored $relRaw"
  } else {
    Write-Warning "backup missing, skipping: $relRaw"
  }
}

foreach ($relRaw in @($data.created)) {
  $rel = ([string]$relRaw) -replace '/', '\'
  $dst = Join-Path $gamePath $rel
  if (-not $PSCmdlet.ShouldProcess($dst, 'remove created file')) { continue }
  if (Test-Path -LiteralPath $dst) {
    Remove-Item -LiteralPath $dst -Force
    Write-Host "  removed $relRaw"
  }
}

Write-Host 'Undo complete. Empty folders may remain; they are harmless.'
