#requires -Version 5.1
<#
  Resep build installer Titik Rancang (Tauri/NSIS).

  Mode bawaan adalah DRY-RUN: hanya mencetak perintah. Tambahkan -Execute untuk
  benar-benar menjalankannya. Skrip ini TIDAK PERNAH menjalankan installer,
  memasang aplikasi, atau menyentuh data pengguna. Uji instalasi ada di
  test-scenarios.ps1 dan hanya boleh dijalankan pada mesin uji terisolasi.

  Prasyarat: Windows x64, Node/npm, Rust MSVC, tauri-cli 2.x
  (cargo install tauri-cli --version "^2" --locked), ikon berhak distribusi,
  dan WebView2 untuk build (NSIS diunduh Tauri saat build pertama).
#>
[CmdletBinding()]
param(
  [switch]$Offline,
  [switch]$Execute,
  [switch]$SkipFrontend,
  [string]$Root = '',
  [string]$OutDir
)
$ErrorActionPreference = 'Stop'
if (-not $Root) { $Root = Split-Path -Parent $PSScriptRoot }
if (-not $OutDir) { $OutDir = Join-Path $Root 'installer/out' }
$triple = 'x86_64-pc-windows-msvc'
$studio = Join-Path $Root 'app/studio/src-tauri'
$next = Join-Path $Root 'app/next'
$overlayRel = if ($Offline) { 'installer/tauri.bundle.offline.conf.json' } else { 'installer/tauri.bundle.conf.json' }
$overlay = Join-Path $Root $overlayRel
$npm = if (Get-Command 'npm.cmd' -ErrorAction SilentlyContinue) { 'npm.cmd' } else { 'npm' }

function Invoke-Step([string]$Name, [string]$File, [string[]]$Arguments, [string]$WorkDir) {
  $quoted = $Arguments | ForEach-Object { if ($_ -match '\s') { '"' + $_ + '"' } else { $_ } }
  Write-Output ("[$Name] " + $File + " " + ($quoted -join ' '))
  if (-not $Execute) { return }
  Push-Location -LiteralPath $WorkDir
  try {
    & $File @Arguments
    if ($LASTEXITCODE -ne 0) { throw "[$Name] gagal dengan exit $LASTEXITCODE" }
  } finally {
    Pop-Location
  }
}

function Invoke-Local([string]$Name, [scriptblock]$Action) {
  Write-Output "[$Name] (langkah PowerShell)"
  if (-not $Execute) { return }
  & $Action
}

Write-Output "MODE $(if ($Execute) { 'EKSEKUSI' } else { 'DRY-RUN' }) varian=$(if ($Offline) { 'offline' } else { 'online' })"
Write-Output "ROOT $Root"
Write-Output "OVERLAY $overlayRel"
Write-Output "OUTDIR $OutDir"

# 0. Verifikasi resep statis (gagal = jangan build).
Invoke-Step '0-verifikasi-resep' 'node' @((Join-Path $Root 'installer/verify-recipe.mjs')) $Root

# 1. Bundel frontend desktop.
if (-not $SkipFrontend) {
  if (-not (Test-Path -LiteralPath (Join-Path $next 'node_modules'))) {
    Invoke-Step '1a-npm-ci' $npm @('ci') $next
  }
  Invoke-Step '1b-bundle-desktop' $npm @('run', 'bundle:r2') $next
}

# 1c. Gerbang identitas R8: placeholder/tanda versi publik tidak boleh masuk
# paket komersial; aset splash resmi (SHA-256 disetujui) wajib ada di bundel.
Invoke-Step '1c-identitas-rilis' 'node' @((Join-Path $Root 'scripts/identity/identity.mjs'), '--release', (Join-Path $Root 'app/studio/dist-desktop')) $Root

# 2. Bangun pendamping tr_estimator.exe (GUI memanggil sibling ini).
Invoke-Step '2-build-sidecar' 'cargo' @('build', '--locked', '--release', '--manifest-path', (Join-Path $Root 'app/Cargo.toml')) $Root

# 3. Salin sidecar dengan akhiran triple target yang diwajibkan Tauri.
Invoke-Local '3-salin-sidecar' {
  $binDir = Join-Path $studio 'binaries'
  New-Item -ItemType Directory -Force -Path $binDir | Out-Null
  $source = Join-Path $Root 'app/target/release/tr_estimator.exe'
  $dest = Join-Path $binDir ("tr_estimator-$triple.exe")
  if (-not (Test-Path -LiteralPath $source)) { throw "Sidecar tidak ada: $source" }
  Copy-Item -LiteralPath $source -Destination $dest -Force
  Write-Output "[3-salin-sidecar] $dest"
}

# 4. Build installer (NSIS) memakai overlay; tauri-cli 2.x wajib ada.
Invoke-Step '4-tauri-build' 'cargo' @('tauri', 'build', '--config', $overlay, '--', '--locked') $studio

# 5. Catat hash dan versi artefak (tidak menjalankan installer).
Invoke-Local '5-manifest-artefak' {
  $nsisDir = Join-Path $studio 'target/release/bundle/nsis'
  $artifacts = @()
  if (Test-Path -LiteralPath $nsisDir) {
    $artifacts += Get-ChildItem -LiteralPath $nsisDir -File -Filter *.exe
  }
  foreach ($extra in @((Join-Path $studio 'target/release/tr_studio.exe'), (Join-Path $studio "binaries/tr_estimator-$triple.exe"))) {
    if (Test-Path -LiteralPath $extra) { $artifacts += Get-Item -LiteralPath $extra }
  }
  if (-not $artifacts) { throw 'Tidak ada artefak build untuk di-hash.' }
  New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
  $manifest = [ordered]@{
    generatedAt = (Get-Date).ToUniversalTime().ToString('o')
    gitHead = (& git -C $Root rev-parse HEAD)
    variant = $(if ($Offline) { 'offline' } else { 'online' })
    overlay = $overlayRel
    product = 'Titik Rancang Studio'
    version = '5.6.0'
    tools = [ordered]@{
      node = (& node --version)
      npm = (& $npm --version)
      cargo = (& cargo --version)
      rustc = (& rustc --version)
      tauri = (& cargo tauri --version)
    }
    artifacts = @($artifacts | ForEach-Object {
      [ordered]@{
        name = $_.Name
        path = $_.FullName
        bytes = $_.Length
        sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
        fileVersion = $_.VersionInfo.FileVersion
        productVersion = $_.VersionInfo.ProductVersion
      }
    })
  }
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $jsonPath = Join-Path $OutDir "installer-manifest-$stamp.json"
  $manifest | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $jsonPath -Encoding UTF8
  $sumsPath = Join-Path $OutDir "SHA256SUMS-$stamp.txt"
  ($manifest.artifacts | ForEach-Object { "$($_.sha256)  $($_.name)" }) | Set-Content -LiteralPath $sumsPath -Encoding ASCII
  Write-Output "[5-manifest-artefak] $jsonPath"
  Write-Output "[5-manifest-artefak] $sumsPath"
}
Write-Output 'SELESAI: tidak ada instalasi yang dijalankan. Uji bersih/perbaikan/uninstall hanya di mesin uji terisolasi.'
