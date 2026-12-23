#Requires -Version 5.1
<#
.SYNOPSIS
  Menyiapkan cache kompilasi Rust terisolasi untuk build awal pada Windows x64 (MSVC).

.DESCRIPTION
  Skrip ini:
  1. memeriksa toolchain MSVC (vswhere -> cl.exe/link.exe/Windows SDK) dan Cargo/rustc;
  2. membuat cache kompilasi terpisah di <RepoRoot>\.rust-cache:
       - CARGO_TARGET_DIR = .rust-cache\target
       - bila sccache tersedia: RUSTC_WRAPPER + SCCACHE_DIR = .rust-cache\sccache
  3. menulis .rust-cache\env.ps1 dan .rust-cache\env.json berisi versi, jalur,
     hash SHA-256, hash lockfile, dan cache key;
  4. bila sccache tidak tersedia, mencatat mode fallback (target dir terisolasi /
     build bersih) alih-alih mengklaim cache penuh.

  Skrip ini tidak membangun produk dan tidak memberi PASS produk. Exit code:
    0 = persiapan selesai (MSVC dan Cargo ditemukan)
    2 = Cargo/rustc tidak ditemukan
    3 = MSVC tidak ditemukan (env tetap ditulis, build Rust akan gagal)

.PARAMETER RepoRoot
  Akar repo. Default: dua tingkat di atas folder skrip.

.PARAMETER CacheRoot
  Folder cache. Default: <RepoRoot>\.rust-cache.

.PARAMETER CleanFallback
  Hapus isi cache target lebih dulu lalu buat ulang (fallback build bersih).

.PARAMETER Json
  Cetak ringkasan JSON ke stdout, bukan tabel teks.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\rust-bootstrap\setup-rust-cache.ps1

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\rust-bootstrap\setup-rust-cache.ps1 `
    -CacheRoot '.\contoh-lokal' -CleanFallback

.NOTES
  Skrip menulis hanya ke CacheRoot. Toolchain di luar repo tidak diubah.
#>
[CmdletBinding()]
param(
    [string]$RepoRoot,
    [string]$CacheRoot,
    [switch]$CleanFallback,
    [switch]$Json
)

$ErrorActionPreference = 'Stop'

function Get-Sha256 {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) { return $null }
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Get-CommandVersion {
    param([string]$Exe, [string[]]$Arguments = @('--version'))
    if (-not (Test-Path -LiteralPath $Exe)) { return $null }
    try {
        $output = & $Exe @Arguments 2>&1
        return (($output | ForEach-Object { "$_" }) -join "`n").Trim()
    } catch {
        return $null
    }
}

function Get-NativeBanner {
    param([string]$Exe)
    if (-not (Test-Path -LiteralPath $Exe)) { return $null }
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        return ((& $Exe 2>&1 | ForEach-Object { "$_" }) -join "`n").Trim()
    } finally {
        $ErrorActionPreference = $previous
    }
}

function Find-Msvc {
    $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
    if (-not (Test-Path -LiteralPath $vswhere)) {
        return [ordered]@{ found = $false; reason = 'vswhere tidak ditemukan'; vswhere = $vswhere }
    }

    $vsPath = (& $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath) | Select-Object -First 1
    if (-not $vsPath) {
        return [ordered]@{ found = $false; reason = 'Visual Studio dengan VC Tools tidak ditemukan'; vswhere = $vswhere }
    }

    $msvcDir = Get-ChildItem -LiteralPath (Join-Path $vsPath 'VC\Tools\MSVC') -Directory -ErrorAction SilentlyContinue |
        Sort-Object Name -Descending | Select-Object -First 1
    if (-not $msvcDir) {
        return [ordered]@{ found = $false; reason = 'folder VC\Tools\MSVC kosong'; vswhere = $vswhere; vs_install = $vsPath }
    }

    $cl = Join-Path $msvcDir.FullName 'bin\Hostx64\x64\cl.exe'
    $link = Join-Path $msvcDir.FullName 'bin\Hostx64\x64\link.exe'

    # Banner versi tetap dicetak walau tanpa argumen (exit != 0 adalah normal).
    $clBanner = Get-NativeBanner $cl
    $linkBanner = Get-NativeBanner $link
    $clVersion = ($clBanner -split "`n" | Where-Object { $_ -match 'Compiler Version' } | Select-Object -First 1)
    if (-not $clVersion) { $clVersion = $clBanner }
    $linkVersion = ($linkBanner -split "`n" | Where-Object { $_ -match 'Linker Version' } | Select-Object -First 1)
    if (-not $linkVersion) { $linkVersion = $linkBanner }

    $sdkRoot = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\Include'
    $sdk = $null
    if (Test-Path -LiteralPath $sdkRoot) {
        $sdk = (Get-ChildItem -LiteralPath $sdkRoot -Directory | Sort-Object Name -Descending | Select-Object -First 1).Name
    }

    return [ordered]@{
        found       = (Test-Path -LiteralPath $cl)
        vswhere     = $vswhere
        vs_install  = $vsPath
        msvc_dir    = $msvcDir.FullName
        cl_path     = $cl
        cl_sha256   = Get-Sha256 $cl
        cl_version  = $clVersion
        link_path   = $link
        link_sha256 = Get-Sha256 $link
        link_version = $linkVersion
        windows_sdk = $sdk
    }
}

if (-not $RepoRoot) {
    $RepoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
}
if (-not (Test-Path -LiteralPath $RepoRoot)) {
    throw "RepoRoot tidak ditemukan: $RepoRoot"
}
$RepoRoot = (Resolve-Path -LiteralPath $RepoRoot).Path

if (-not $CacheRoot) {
    $CacheRoot = Join-Path $RepoRoot '.rust-cache'
}

# --- Cargo/rustc ---
$cargoCmd = Get-Command cargo -ErrorAction SilentlyContinue
$rustcCmd = Get-Command rustc -ErrorAction SilentlyContinue
$cargoExe = if ($cargoCmd) { $cargoCmd.Source } else { $null }
$rustcExe = if ($rustcCmd) { $rustcCmd.Source } else { $null }

$cargoVersion = if ($cargoExe) { Get-CommandVersion $cargoExe } else { $null }
$rustcVersion = if ($rustcExe) { Get-CommandVersion $rustcExe } else { $null }
$hostTriple = $null
if ($rustcExe) {
    $hostLine = & $rustcExe -vV 2>&1 | Where-Object { "$_" -like 'host:*' } | Select-Object -First 1
    if ($hostLine) { $hostTriple = ("$hostLine" -replace '^host:\s*', '').Trim() }
}

# --- MSVC ---
$msvc = Find-Msvc

# --- sccache (opsional) ---
$sccacheCmd = Get-Command sccache -ErrorAction SilentlyContinue
$sccacheExe = if ($sccacheCmd) { $sccacheCmd.Source } else { $null }
$sccacheVersion = if ($sccacheExe) { Get-CommandVersion $sccacheExe } else { $null }

# --- Siapkan folder cache ---
$targetDir = Join-Path $CacheRoot 'target'
$sccacheDir = Join-Path $CacheRoot 'sccache'
if ($CleanFallback -and (Test-Path -LiteralPath $targetDir)) {
    Remove-Item -LiteralPath $targetDir -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $CacheRoot, $targetDir | Out-Null
if ($sccacheExe) {
    New-Item -ItemType Directory -Force -Path $sccacheDir | Out-Null
}

$mode = if ($sccacheExe) { 'sccache+target-dir' } else { 'target-dir-fallback' }
$fallback = if ($sccacheExe) {
    'Tidak ada. Untuk build bersih: hapus .rust-cache\target atau jalankan dengan -CleanFallback.'
} else {
    'sccache tidak ditemukan: cache = CARGO_TARGET_DIR terisolasi + incremental. Build bersih: hapus .rust-cache\target atau jalankan dengan -CleanFallback.'
}

# --- Lockfile + cache key ---
$lockFiles = @(
    'app\Cargo.lock',
    'app\studio\src-tauri\Cargo.lock',
    'app\studio\next_compute\Cargo.lock',
    'app\studio\next_xlsx\Cargo.lock',
    'app\studio\next_migrate_copy\Cargo.lock',
    'scripts\window-plan\harness\Cargo.lock'
) | ForEach-Object {
    $full = Join-Path $RepoRoot $_
    if (Test-Path -LiteralPath $full) {
        [ordered]@{ path = $_; sha256 = Get-Sha256 $full }
    }
}

$keyMaterial = @()
$keyMaterial += if ($rustcVersion) { $rustcVersion } else { 'rustc-missing' }
$keyMaterial += if ($hostTriple) { $hostTriple } else { 'host-missing' }
$keyMaterial += if ($msvc.found) { "msvc:$($msvc.msvc_dir)" } else { 'msvc-missing' }
foreach ($lock in $lockFiles) { $keyMaterial += "$($lock.path):$($lock.sha256)" }
$keyBytes = [System.Text.Encoding]::UTF8.GetBytes(($keyMaterial -join "`n"))
$sha = [System.Security.Cryptography.SHA256]::Create()
$cacheKey = ([System.BitConverter]::ToString($sha.ComputeHash($keyBytes))).Replace('-', '').ToLowerInvariant()

# --- env.ps1 ---
$envPs1 = @(
    '# Dibuat otomatis oleh scripts/rust-bootstrap/setup-rust-cache.ps1',
    "# Mode: $mode",
    "`$env:CARGO_TARGET_DIR = '$targetDir'",
    "`$env:CARGO_INCREMENTAL = '1'"
)
if ($sccacheExe) {
    $envPs1 += "`$env:RUSTC_WRAPPER = '$sccacheExe'"
    $envPs1 += "`$env:SCCACHE_DIR = '$sccacheDir'"
}
$envPs1Path = Join-Path $CacheRoot 'env.ps1'
$envPs1 | Set-Content -LiteralPath $envPs1Path -Encoding ASCII

# --- env.json ---
$record = [ordered]@{
    schema_version   = 1
    generated_at     = (Get-Date).ToUniversalTime().ToString('o')
    repo_root        = $RepoRoot
    cache_root       = $CacheRoot
    mode             = $mode
    fallback         = $fallback
    clean_fallback_used = [bool]$CleanFallback
    cache_key        = $cacheKey
    target_dir       = $targetDir
    sccache_dir      = if ($sccacheExe) { $sccacheDir } else { $null }
    sccache_path     = $sccacheExe
    sccache_version  = $sccacheVersion
    cargo            = [ordered]@{
        path    = $cargoExe
        version = $cargoVersion
        sha256  = Get-Sha256 $cargoExe
    }
    rustc            = [ordered]@{
        path    = $rustcExe
        version = $rustcVersion
        sha256  = Get-Sha256 $rustcExe
        host    = $hostTriple
    }
    msvc             = $msvc
    lockfiles        = $lockFiles
    env_ps1          = $envPs1Path
}
$envJsonPath = Join-Path $CacheRoot 'env.json'
($record | ConvertTo-Json -Depth 8) | Set-Content -LiteralPath $envJsonPath -Encoding UTF8

if ($Json) {
    $record | ConvertTo-Json -Depth 8
} else {
    Write-Output "cache_root : $CacheRoot"
    Write-Output "mode       : $mode"
    Write-Output "cache_key  : $cacheKey"
    Write-Output "target_dir : $targetDir"
    Write-Output "cargo      : $cargoVersion"
    Write-Output "rustc      : $rustcVersion"
    Write-Output "msvc       : $(if ($msvc.found) { $msvc.cl_version } else { 'TIDAK DITEMUKAN' })"
    Write-Output "fallback   : $fallback"
    Write-Output "env.ps1    : $envPs1Path"
    Write-Output "env.json   : $envJsonPath"
}

if (-not $cargoExe -or -not $rustcExe) { exit 2 }
if (-not $msvc.found) { exit 3 }
exit 0
