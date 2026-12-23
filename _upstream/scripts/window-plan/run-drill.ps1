# Drill persiapan WINDOW_PLAN: inventaris perangkat, cek matriks, harness dual-monitor/DPI/pemulihan.
# Menulis HANYA ke -EvidenceDir. Tidak mengubah perangkat, tidak membuka GUI, tidak memberi PASS produk.
param(
    [Parameter(Mandatory = $true)][string]$EvidenceDir
)
$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) { throw 'Drill ini memerlukan Windows nyata.' }
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if (-not (Test-Path $EvidenceDir)) { New-Item -ItemType Directory -Path $EvidenceDir -Force | Out-Null }
$EvidenceDir = (Resolve-Path $EvidenceDir).Path
$langkah = @()

function Catat([string]$Id, [string]$Cmd, [int]$Kode, [string]$Log) {
    $script:langkah += [ordered]@{ id = $Id; cmd = $Cmd; exit = $Kode; log = $Log }
    Write-Output ("[{0}] exit={1} log={2}" -f $Id, $Kode, $Log)
}

# Jalankan proses native tanpa menganggap stderr sebagai galat PowerShell 5.1;
# kode keluar sebenarnya dikembalikan dari $LASTEXITCODE di lingkup fungsi ini.
function Invoke-Native([string]$Log, [string]$Exe, [string[]]$Argumen) {
    $eap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $kode = 0
    try {
        & $Exe @Argumen *> $Log
        if ($null -ne $LASTEXITCODE) { $kode = [int]$LASTEXITCODE }
    } finally { $ErrorActionPreference = $eap }
    return $kode
}

# ---------- 1. Kolektor lingkungan ----------
$envJson = Join-Path $EvidenceDir '02-matriks-perangkat.json'
$kolektorLog = Join-Path $EvidenceDir '11-kolektor.log'
$kodeKolektor = Invoke-Native $kolektorLog 'powershell.exe' @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $PSScriptRoot 'collect-env.ps1'), '-OutFile', $envJson, '-RepoRoot', $root)
Catat 'K01' 'powershell -File scripts/window-plan/collect-env.ps1 -OutFile <evidence>/02-matriks-perangkat.json' $kodeKolektor '11-kolektor.log'
if ($kodeKolektor -ne 0) { Write-Output 'Kolektor gagal; lanjut mencatat kegagalan.' }

# ---------- 2. Ringkasan lingkungan teks ----------
$lingkungan = Join-Path $EvidenceDir '01-lingkungan.txt'
if (Test-Path $envJson) {
    $envData = Get-Content $envJson -Raw | ConvertFrom-Json
    $baris = @(
        "Waktu (UTC)      : $($envData.collectedAt)"
        "OS               : $($envData.os.caption) $($envData.os.version) build $($envData.os.build) $($envData.os.architecture)"
        "CPU              : $($envData.cpu.name) ($($envData.cpu.cores) inti / $($envData.cpu.logical) logis)"
        "RAM              : $($envData.ramGb) GB"
        "GPU              : $(($envData.gpu | ForEach-Object { "$($_.name) driver $($_.driverVersion)" }) -join '; ')"
        "Monitor          : $($envData.displayCount) (DPI sistem $($envData.systemDpi))"
        "WebView2         : $(($envData.webView2.versions -join ', '))"
        "Edge             : $(($envData.edge.versions -join ', '))"
        "Toolchain        : rustc=$($envData.toolchain.rustc); cargo=$($envData.toolchain.cargo); node=$($envData.toolchain.node); npm=$($envData.toolchain.npm); git=$($envData.toolchain.git); powershell=$($envData.toolchain.powershell)"
        "Repo HEAD        : $($envData.repo.head) ($($envData.repo.branch))"
        "Multi-monitor    : $($envData.capabilities.multiMonitor)"
        "Klaim            : TIDAK ADA PASS PRODUK - ini inventaris dan harness sintetis."
    )
    foreach ($d in $envData.displays) {
        $baris += "  Layar $($d.device): primary=$($d.primary) bounds=$($d.bounds.w)x$($d.bounds.h)@$($d.bounds.x),$($d.bounds.y) work=$($d.workArea.w)x$($d.workArea.h) dpi=$($d.dpi) scale=$($d.scale) sumber=$($d.dpiSource)"
    }
    $baris | Set-Content -Path $lingkungan -Encoding UTF8
} else {
    'Kolektor tidak menghasilkan JSON; tidak ada ringkasan lingkungan.' | Set-Content -Path $lingkungan -Encoding UTF8
}

# ---------- 3. Cek silang matriks ----------
$matrixLog = Join-Path $EvidenceDir '12-cek-matriks.log'
$kodeMatrix = Invoke-Native $matrixLog 'node' @(
    (Join-Path $PSScriptRoot 'check-matrix.mjs'),
    '--matrix', (Join-Path $PSScriptRoot 'device-matrix.json'),
    '--env', $envJson,
    '--harness', (Join-Path $PSScriptRoot 'harness\tests\skenario_jendela.rs'),
    '--ts-harness', (Join-Path $PSScriptRoot 'harness-ts\geometry.scenarios.mjs')
)
Catat 'K02' 'node scripts/window-plan/check-matrix.mjs --matrix ... --env ... --harness ... --ts-harness ...' $kodeMatrix '12-cek-matriks.log'

# ---------- 4. Harness Rust (inti O15 nyata) ----------
$cargoLog = Join-Path $EvidenceDir '10-harness-cargo-test.log'
Push-Location $root
try {
    $kodeCargo = Invoke-Native $cargoLog 'cargo' @('test', '--manifest-path', 'scripts/window-plan/harness/Cargo.toml', '--locked', '--offline', '--', '--test-threads=1')
} finally { Pop-Location }
Catat 'K03' 'cargo test --manifest-path scripts/window-plan/harness/Cargo.toml --locked --offline -- --test-threads=1' $kodeCargo '10-harness-cargo-test.log'

# ---------- 5. Harness geometri TypeScript ----------
$tsLog = Join-Path $EvidenceDir '20-geometri-ts.log'
$nodeVer = (& node --version) -replace '^v', ''
$nodeOk = $false
try { $nodeOk = ([version]$nodeVer -ge [version]'22.6.0') } catch { $nodeOk = $false }
if ($nodeOk) {
    $kodeTs = Invoke-Native $tsLog 'node' @('--no-warnings', '--experimental-strip-types', (Join-Path $PSScriptRoot 'harness-ts\geometry.scenarios.mjs'))
    Catat 'K04' 'node --no-warnings --experimental-strip-types scripts/window-plan/harness-ts/geometry.scenarios.mjs' $kodeTs '20-geometri-ts.log'
} else {
    "DILEWATI: Node $nodeVer < 22.6.0 sehingga impor .ts dengan type stripping tidak tersedia." | Set-Content -Path $tsLog -Encoding UTF8
    $kodeTs = 0
    Catat 'K04' 'node --experimental-strip-types ... (dilewati: Node terlalu lama)' 0 '20-geometri-ts.log'
}

# ---------- 6. Status git ----------
$gitLog = Join-Path $EvidenceDir '09-git-status.txt'
$eap = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try {
    @(
        "HEAD   : $(& git -C $root rev-parse HEAD)"
        "Cabang : $(& git -C $root rev-parse --abbrev-ref HEAD)"
        "Commit : $(& git -C $root log -1 --oneline)"
        '--- git status --porcelain ---'
        (& git -C $root status --porcelain=v1)
    ) | Set-Content -Path $gitLog -Encoding UTF8
    $headSekarang = (& git -C $root rev-parse HEAD)
} finally { $ErrorActionPreference = $eap }

# ---------- 7. Hash masukan dan hasil ----------
$hashLog = Join-Path $EvidenceDir '13-hash.log'
$hashManifest = Join-Path $EvidenceDir '03-hashes.sha256'
$daftar = @(
    'app/studio/src-tauri/src/window_o15.rs'
    'app/next/src/docking/geometry.ts'
    'scripts/window-plan/collect-env.ps1'
    'scripts/window-plan/check-matrix.mjs'
    'scripts/window-plan/device-matrix.json'
    'scripts/window-plan/README.md'
    'scripts/window-plan/run-drill.ps1'
    'scripts/window-plan/harness/Cargo.toml'
    'scripts/window-plan/harness/Cargo.lock'
    'scripts/window-plan/harness/src/lib.rs'
    'scripts/window-plan/harness/tests/skenario_jendela.rs'
    'scripts/window-plan/harness-ts/geometry.scenarios.mjs'
)
$hasilHash = @()
foreach ($rel in $daftar) {
    $p = Join-Path $root $rel
    if (Test-Path $p) { $hasilHash += ("{0}  {1}" -f (Get-FileHash $p -Algorithm SHA256).Hash.ToLowerInvariant(), $rel) }
    else { $hasilHash += ("MISSING  {0}" -f $rel) }
}
foreach ($nama in @('01-lingkungan.txt', '02-matriks-perangkat.json', '09-git-status.txt', '10-harness-cargo-test.log', '11-kolektor.log', '12-cek-matriks.log', '20-geometri-ts.log')) {
    $p = Join-Path $EvidenceDir $nama
    if (Test-Path $p) { $hasilHash += ("{0}  bukti/{1}" -f (Get-FileHash $p -Algorithm SHA256).Hash.ToLowerInvariant(), $nama) }
}
$hasilHash | Tee-Object -FilePath $hashLog | Set-Content -Path $hashManifest -Encoding UTF8
Catat 'K05' 'Get-FileHash SHA256 masukan harness + berkas bukti' 0 '13-hash.log'

# ---------- 8. Ringkasan mesin ----------
$gagal = @($langkah | Where-Object { $_.exit -ne 0 })
$ringkasan = [ordered]@{
    task           = 'WINDOW_PLAN'
    attempt        = 'WINDOW_PLAN-att1-2a371a'
    head           = $headSekarang
    evidenceDir    = $EvidenceDir
    klaim          = 'TIDAK_ADA_PASS_PRODUK'
    langkah        = $langkah
    semuaLulus     = ($gagal.Count -eq 0)
    catatan        = 'Persiapan terisolasi: monitor sintetis. Bukan PASS produk/R6/Q4.'
}
$json = $ringkasan | ConvertTo-Json -Depth 6
[System.IO.File]::WriteAllText((Join-Path $EvidenceDir '11-ringkasan.json'), $json, (New-Object System.Text.UTF8Encoding($false)))

Write-Output ''
Write-Output ("Ringkasan: {0}/{1} langkah exit 0. Klaim: TIDAK ADA PASS PRODUK." -f ($langkah.Count - $gagal.Count), $langkah.Count)
foreach ($l in $langkah) { Write-Output ("  {0} exit={1} {2}" -f $l.id, $l.exit, $l.log) }
if ($gagal.Count) { exit 1 }
exit 0
