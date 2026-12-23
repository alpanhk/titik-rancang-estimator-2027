# Pemeriksaan build lokal; bukan bukti pengujian UI atau installer.
param([switch]$Build)
$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) { throw 'Gerbang ini memerlukan Windows nyata.' }
$root = Split-Path -Parent $PSScriptRoot
function Invoke-Checked([string]$Command, [string[]]$Arguments) {
    & $Command @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Command gagal: $LASTEXITCODE" }
}
Invoke-Checked 'git' @('-C', $root, 'rev-parse', 'HEAD')
Invoke-Checked 'node' @('--version')
Invoke-Checked 'cargo' @('--version')
Push-Location (Join-Path $root 'app/next')
try {
    Invoke-Checked 'npm.cmd' @('ci')
    Invoke-Checked 'npm.cmd' @('run', 'bundle:r2')
} finally { Pop-Location }
Push-Location $root
try {
    Invoke-Checked 'node' @('P9/run.mjs')
    foreach ($manifest in @('app/Cargo.toml', 'app/studio/src-tauri/Cargo.toml')) {
        Invoke-Checked 'cargo' @('check', '--locked', '--manifest-path', $manifest)
        if ($Build) { Invoke-Checked 'cargo' @('build', '--locked', '--release', '--manifest-path', $manifest) }
    }
    Get-ChildItem -File (Join-Path $root 'app/studio/dist-desktop') | Get-FileHash -Algorithm SHA256
} finally { Pop-Location }
Write-Output 'Build checks complete; installer, native save, recovery and UI acceptance remain separate.'
