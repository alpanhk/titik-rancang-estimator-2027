#requires -Version 5.1
<#
.SYNOPSIS
  Padanan lokal pipeline CI sintetis dan gerbang Windows terisolasi.

.DESCRIPTION
  Menjalankan perintah yang sama dengan .github/workflows/ci.yml pada mesin ini,
  menulis satu log per langkah ke -EvidenceDir, mengklasifikasikan kegagalan dan
  menulis summary.json. Kode keluar 0 hanya bila semua langkah wajib lulus.

  Mode fast (default, padanan job "sintetis"):
    npm ci, typecheck, lint, test:domain, test:lisensi, P9, bundle:r2, bundle:desktop, hash bundel.

  Mode full (padanan job Windows):
    fast + cargo check app/Cargo.toml + app/studio/src-tauri/Cargo.toml.

  -ReportOnly menambah suite yang diketahui merah pada HEAD ini (test:desktop,
  test:r2). Suite itu TIDAK PERNAH dihitung lulus; exit code aslinya dicatat dan
  diklasifikasikan. -NativeHarness menjalankan drill profil sandbox
  scripts/native-harness/run-native-harness.ps1.

  Cargo check pada checkout publik gagal karena aset privat app/src/booklet.ps1
  tidak disertakan (MISSING_FIXTURE). Karena itu langkah cargo bersifat
  report-only kecuali -CargoRequired diberikan pada mesin yang memiliki aset
  privat. Drill native (yang menyubstitusi fixture di sandbox) adalah gerbang
  Rust yang didukung.

  Skrip tidak menulis ke profil pengguna; seluruh log ada di -EvidenceDir.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-ci.ps1 `
    -EvidenceDir 'E:\...\evidence\PIPE\PIPE-att1-ed937d\ci-lokal'
#>
[CmdletBinding()]
param(
    [ValidateSet('fast', 'full')]
    [string]$Mode = 'fast',
    [string]$EvidenceDir = '',
    [switch]$SkipInstall,
    [switch]$ReportOnly,
    [switch]$NativeHarness,
    [switch]$OfflineCargo,
    [switch]$CargoRequired
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$nextDir = Join-Path $repoRoot 'app/next'
$isWindows = [Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT
$npm = if ($isWindows) { 'npm.cmd' } else { 'npm' }

if (-not $EvidenceDir) {
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $EvidenceDir = Join-Path ([IO.Path]::GetTempPath()) "tr-ci-$stamp"
}
$EvidenceDir = [IO.Path]::GetFullPath($EvidenceDir)
New-Item -ItemType Directory -Force -Path $EvidenceDir | Out-Null

$script:steps = New-Object System.Collections.ArrayList
$script:index = 0
$startedAt = Get-Date

function New-StepLogName([string]$Name) {
    $script:index++
    return ('{0:d2}-{1}.log' -f $script:index, $Name)
}

function Add-StepResult {
    param(
        [string]$Name,
        [string]$Cmd,
        [int]$Code,
        [string]$LogName,
        [bool]$Required,
        [string]$Classification
    )
    [void]$script:steps.Add([ordered]@{
            name           = $Name
            cmd            = $Cmd
            exit           = $Code
            log            = $LogName
            required       = $Required
            classification = $Classification
        })
    $label = if ($Code -eq 0) { 'exit=0' } else { "exit=$Code ($Classification)" }
    Write-Host ("[{0}] {1}" -f $Name, $label)
}

function Invoke-ExternalStep {
    param(
        [string]$Name,
        [string]$Exe,
        [string[]]$Arguments,
        [string]$WorkDir = $repoRoot,
        [bool]$Required = $true,
        [string]$ClassifyOnFailure = 'PRODUCT_DEFECT'
    )
    $logName = New-StepLogName $Name
    $logPath = Join-Path $EvidenceDir $logName
    $cmdText = "$Exe $($Arguments -join ' ')"
    Write-Host "[$Name] $cmdText (cwd=$WorkDir)"
    Push-Location $WorkDir
    $code = 1
    $previousPreference = $ErrorActionPreference
    # PowerShell 5.1 mengubah stderr proses native menjadi error terminating saat
    # Stop aktif; output itu peringatan, bukan kegagalan. Exit code asli tetap dipakai.
    $ErrorActionPreference = 'Continue'
    try {
        & $Exe @Arguments *> $logPath
        if ($null -ne $LASTEXITCODE) { $code = [int]$LASTEXITCODE } else { $code = 0 }
    } catch {
        $_ | Out-String | Add-Content -LiteralPath $logPath
        $code = 1
    } finally {
        $ErrorActionPreference = $previousPreference
        Pop-Location
    }
    $classification = if ($code -eq 0) { 'PASS' } else { $ClassifyOnFailure }
    Add-StepResult -Name $Name -Cmd $cmdText -Code $code -LogName $logName -Required $Required -Classification $classification
    if ($code -ne 0) {
        Get-Content -LiteralPath $logPath -Tail 12 -ErrorAction SilentlyContinue | Write-Host
    }
    return $code
}

# ---------- 00: inventaris lingkungan (bukan tes) ----------
$envLines = @(
    "waktu            : $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss K')",
    "os               : $([Environment]::OSVersion.VersionString)",
    "powershell       : $($PSVersionTable.PSVersion)",
    "mode             : $Mode",
    "repo             : $repoRoot",
    "evidence         : $EvidenceDir"
)
foreach ($probe in @(@('node', '--version'), @('npm', '--version'), @('cargo', '--version'), @('rustc', '--version'), @('git', '--version'))) {
    $exe = $probe[0]
    $out = & $exe $probe[1] 2>&1
    $envLines += ('{0,-17}: {1}' -f $exe, (($out | Out-String).Trim()))
}
$envLines += "HEAD             : $(& git -C $repoRoot rev-parse HEAD 2>&1)"
$envLines += 'git status       :'
$envLines += (& git -C $repoRoot status --porcelain 2>&1)
$envLines | Set-Content -LiteralPath (Join-Path $EvidenceDir '00-lingkungan.txt') -Encoding UTF8

# ---------- langkah wajib ----------
if (-not $SkipInstall) {
    [void](Invoke-ExternalStep -Name 'npm-ci' -Exe $npm -Arguments @('ci') -WorkDir $nextDir -Required $true -ClassifyOnFailure 'MISSING_DEPENDENCY')
} else {
    Write-Host '[npm-ci] dilewati (-SkipInstall); node_modules yang ada dipakai'
}

[void](Invoke-ExternalStep -Name 'typecheck' -Exe $npm -Arguments @('run', 'typecheck') -WorkDir $nextDir -ClassifyOnFailure 'PRODUCT_DEFECT')
[void](Invoke-ExternalStep -Name 'lint' -Exe $npm -Arguments @('run', 'lint') -WorkDir $nextDir -ClassifyOnFailure 'PRODUCT_DEFECT')
[void](Invoke-ExternalStep -Name 'test-domain' -Exe $npm -Arguments @('run', 'test:domain') -WorkDir $nextDir -ClassifyOnFailure 'PRODUCT_DEFECT')
[void](Invoke-ExternalStep -Name 'test-lisensi' -Exe $npm -Arguments @('run', 'test:lisensi') -WorkDir $nextDir -ClassifyOnFailure 'PRODUCT_DEFECT')
[void](Invoke-ExternalStep -Name 'p9' -Exe 'node' -Arguments @('P9/run.mjs') -WorkDir $repoRoot -ClassifyOnFailure 'PRODUCT_DEFECT')
[void](Invoke-ExternalStep -Name 'bundle-r2' -Exe $npm -Arguments @('run', 'bundle:r2') -WorkDir $nextDir -ClassifyOnFailure 'PRODUCT_DEFECT')
[void](Invoke-ExternalStep -Name 'bundle-desktop' -Exe $npm -Arguments @('run', 'bundle:desktop') -WorkDir $nextDir -ClassifyOnFailure 'PRODUCT_DEFECT')

# ---------- hash artefak bundel (hanya bila kedua bundel lulus) ----------
$bundleFailed = @($script:steps | Where-Object { $_.name -in @('bundle-r2', 'bundle-desktop') -and $_.exit -ne 0 }).Count -gt 0
if ($bundleFailed) {
    Write-Host '[hash-bundel] dilewati: bundel gagal; hash keluaran parsial tidak dicatat sebagai bukti'
} else {
    $hashLogName = New-StepLogName 'hash-bundel'
    $hashLogPath = Join-Path $EvidenceDir $hashLogName
    try {
        $bundleDirs = @('app/studio/dist-desktop', 'app/next/dist-desktop')
        $hashLines = @()
        foreach ($rel in $bundleDirs) {
            $full = Join-Path $repoRoot $rel
            if (Test-Path -LiteralPath $full) {
                Get-ChildItem -File -Recurse -LiteralPath $full | ForEach-Object {
                    $h = (Get-FileHash -Algorithm SHA256 -LiteralPath $_.FullName).Hash
                    $relFile = $_.FullName.Substring($repoRoot.Length + 1)
                    $hashLines += "$h  $relFile"
                }
            }
        }
        if (-not $hashLines) { throw 'tidak ada berkas bundel untuk di-hash' }
        $hashLines | Set-Content -LiteralPath $hashLogPath -Encoding UTF8
        Add-StepResult -Name 'hash-bundel' -Cmd 'Get-FileHash SHA256 dist-desktop' -Code 0 -LogName $hashLogName -Required $true -Classification 'PASS'
    } catch {
        $_ | Out-String | Set-Content -LiteralPath $hashLogPath -Encoding UTF8
        Add-StepResult -Name 'hash-bundel' -Cmd 'Get-FileHash SHA256 dist-desktop' -Code 1 -LogName $hashLogName -Required $true -Classification 'MISSING_FIXTURE'
    }
}

# ---------- langkah Windows / native (mode full) ----------
if ($Mode -eq 'full') {
    if (-not $isWindows) {
        Write-Host '[cargo] mode full memerlukan Windows; langkah cargo tidak dijalankan di platform ini'
    } else {
        $cargoArgs = @('check', '--locked')
        if ($OfflineCargo) { $cargoArgs += '--offline' }
        # Checkout publik tidak memuat app/src/booklet.ps1 (aset privat), jadi
        # cargo check hanya wajib bila -CargoRequired. Drill native adalah gerbang
        # Rust yang menyubstitusi fixture di sandbox.
        [void](Invoke-ExternalStep -Name 'cargo-check-app' -Exe 'cargo' -Arguments ($cargoArgs + @('--manifest-path', 'app/Cargo.toml')) -WorkDir $repoRoot -Required:$CargoRequired -ClassifyOnFailure 'MISSING_FIXTURE')
        [void](Invoke-ExternalStep -Name 'cargo-check-studio' -Exe 'cargo' -Arguments ($cargoArgs + @('--manifest-path', 'app/studio/src-tauri/Cargo.toml')) -WorkDir $repoRoot -Required:$CargoRequired -ClassifyOnFailure 'MISSING_FIXTURE')
    }
}

# ---------- suite yang diketahui merah: report-only, tidak pernah lulus ----------
if ($ReportOnly) {
    [void](Invoke-ExternalStep -Name 'test-desktop' -Exe $npm -Arguments @('run', 'test:desktop') -WorkDir $nextDir -Required $false -ClassifyOnFailure 'TEST_CONTRACT_DEFECT')
    [void](Invoke-ExternalStep -Name 'test-r2' -Exe $npm -Arguments @('run', 'test:r2') -WorkDir $nextDir -Required $false -ClassifyOnFailure 'ENVIRONMENT_LIMITATION')
}

if ($NativeHarness) {
    $harnessEvidence = Join-Path $EvidenceDir 'native-harness'
    $harnessArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $repoRoot 'scripts/native-harness/run-native-harness.ps1'), '-EvidenceDir', $harnessEvidence)
    if (-not $OfflineCargo) { $harnessArgs += '-Online' }
    [void](Invoke-ExternalStep -Name 'native-harness' -Exe 'powershell.exe' -Arguments $harnessArgs -WorkDir $repoRoot -ClassifyOnFailure 'NATIVE_RUNTIME_LIMITATION')
}

# ---------- ringkasan ----------
$finishedAt = Get-Date
$requiredFailed = @($script:steps | Where-Object { $_.required -and $_.exit -ne 0 }).Count
$reportFailed = @($script:steps | Where-Object { -not $_.required -and $_.exit -ne 0 }).Count
$summary = [ordered]@{
    mode           = $Mode
    head           = (& git -C $repoRoot rev-parse HEAD 2>&1 | Out-String).Trim()
    started        = $startedAt.ToString('o')
    finished       = $finishedAt.ToString('o')
    evidenceDir    = $EvidenceDir
    requiredFailed = $requiredFailed
    reportFailed   = $reportFailed
    steps          = $script:steps
}
$summary | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $EvidenceDir 'summary.json') -Encoding UTF8

Write-Host ''
Write-Host ('Ringkasan: langkah={0} wajib-gagal={1} report-only-gagal={2}' -f $script:steps.Count, $requiredFailed, $reportFailed)
foreach ($s in $script:steps) {
    Write-Host ('  {0,-20} exit={1,-3} wajib={2,-5} {3,-24} {4}' -f $s.name, $s.exit, $s.required, $s.classification, $s.log)
}
Write-Host "Log: $EvidenceDir"
if ($requiredFailed -gt 0) { exit 1 }
exit 0
