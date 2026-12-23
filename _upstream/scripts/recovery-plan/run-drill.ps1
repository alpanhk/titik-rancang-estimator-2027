#requires -Version 5.1
<#
  Drill persiapan RECOVERY_PLAN: inventaris lingkungan, verifikasi resep installer,
  cek silang matriks, harness rollback data/migrasi, dan guard skenario installer.

  Menulis HANYA ke -EvidenceDir. Tidak memasang aplikasi, tidak menyentuh data
  pengguna, tidak membuka GUI, dan tidak memberi PASS produk.
#>
param(
  [Parameter(Mandatory = $true)][string]$EvidenceDir,
  [string]$EsbuildPath = ''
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

# ---------- 0. Bersihkan berkas sementara di direktori bukti ----------
foreach ($sisa in @('smoke-loader.mjs')) {
  $p = Join-Path $EvidenceDir $sisa
  if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Force }
}

# ---------- 1. Kolektor lingkungan (versi, toolchain, HEAD) ----------
$envJson = Join-Path $EvidenceDir '01-lingkungan.json'
$envLog = Join-Path $EvidenceDir '01-kolektor.log'
$kodeEnv = 0
$eap = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try {
  & (Join-Path $PSScriptRoot 'collect-env.ps1') -Root $root -OutFile $envJson *> $envLog
  if (-not $?) { $kodeEnv = 1 }
} catch {
  $_ | Out-String | Set-Content -Path $envLog -Encoding UTF8
  $kodeEnv = 1
} finally { $ErrorActionPreference = $eap }
Catat 'K01' 'powershell -File scripts/recovery-plan/collect-env.ps1 -OutFile <bukti>/01-lingkungan.json' $kodeEnv '01-kolektor.log'

$lingkungan = Join-Path $EvidenceDir '01-lingkungan.txt'
if (Test-Path -LiteralPath $envJson) {
  $e = Get-Content -Raw -LiteralPath $envJson | ConvertFrom-Json
  @(
    "Waktu (UTC) : $($e.collectedAt)"
    "OS          : $($e.os.caption) $($e.os.version) $($e.os.architecture)"
    "PowerShell  : $($e.powershell)"
    "Toolchain   : node=$($e.tools.node); npm=$($e.tools.npm); git=$($e.tools.git); rustc=$($e.tools.rustc); cargo=$($e.tools.cargo)"
    "Repo HEAD   : $($e.repo.head) ($($e.repo.branch))"
    "Kotor       : $((@($e.repo.dirty) -join '; ').Trim())"
    "Node modules: $($e.ketersediaan.app_next_node_modules); esbuild lokal=$($e.ketersediaan.esbuild_lokal)"
    "Mesin uji   : marker=$($e.ketersediaan.marker_mesin_uji); env=$($e.ketersediaan.env_mesin_uji)"
    "Klaim       : TIDAK ADA PASS PRODUK - inventaris + harness sintetis."
  ) | Set-Content -Path $lingkungan -Encoding UTF8
} else {
  'Kolektor tidak menghasilkan JSON; tidak ada ringkasan lingkungan.' | Set-Content -Path $lingkungan -Encoding UTF8
}

# ---------- 2. Verifikasi statis resep installer ----------
$recipeJson = Join-Path $EvidenceDir '11-verifikasi-resep.json'
$kodeRecipe = Invoke-Native (Join-Path $EvidenceDir '11-verifikasi-resep.log') 'node' @(
  (Join-Path $root 'installer/verify-recipe.mjs'), '--json', $recipeJson
)
Catat 'K02' 'node installer/verify-recipe.mjs --json <bukti>/11-verifikasi-resep.json' $kodeRecipe '11-verifikasi-resep.log'

# ---------- 3. Cek silang matriks ----------
$kodeMatrix = Invoke-Native (Join-Path $EvidenceDir '10-cek-matriks.log') 'node' @(
  (Join-Path $PSScriptRoot 'check-matrix.mjs'),
  '--matrix', (Join-Path $PSScriptRoot 'recovery-matrix.json'),
  '--harness', (Join-Path $PSScriptRoot 'harness-ts\rollback.scenarios.mjs'),
  '--runbook', (Join-Path $PSScriptRoot 'installer-rollback.md'),
  '--repo-root', $root
)
Catat 'K03' 'node scripts/recovery-plan/check-matrix.mjs --matrix ... --harness ... --runbook ... --repo-root .' $kodeMatrix '10-cek-matriks.log'

# ---------- 4. Harness rollback data/migrasi (kode produk asli) ----------
$esbuild = $EsbuildPath
if (-not $esbuild) {
  $lokal = Join-Path $root 'app\next\node_modules\esbuild\lib\main.js'
  if (Test-Path -LiteralPath $lokal) { $esbuild = $lokal }
}
$hasilJson = Join-Path $EvidenceDir '20-harness-ts-hasil.json'
$env:RECOVERY_PLAN_HASIL = $hasilJson
$argHarness = @((Join-Path $PSScriptRoot 'harness-ts\bundle-and-run.mjs'))
if ($esbuild) { $argHarness += @('--esbuild', $esbuild) }
$kodeHarness = Invoke-Native (Join-Path $EvidenceDir '20-harness-ts.log') 'node' $argHarness
Remove-Item Env:\RECOVERY_PLAN_HASIL -ErrorAction SilentlyContinue
Catat 'K04' ("node scripts/recovery-plan/harness-ts/bundle-and-run.mjs" + $(if ($esbuild) { " --esbuild $esbuild" } else { "" })) $kodeHarness '20-harness-ts.log'

# ---------- 5. Guard skenario installer (selftest, tanpa instalasi) ----------
$kodeGuard = Invoke-Native (Join-Path $EvidenceDir '21-installer-guard.log') 'powershell.exe' @(
  '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $root 'installer\test-scenarios.ps1'), '-Scenario', 'selftest'
)
Catat 'K05' 'powershell -File installer/test-scenarios.ps1 -Scenario selftest' $kodeGuard '21-installer-guard.log'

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

# ---------- 7. Hash masukan dan bukti ----------
$daftarMasukan = @(
  'scripts/recovery-plan/README.md'
  'scripts/recovery-plan/recovery-matrix.json'
  'scripts/recovery-plan/check-matrix.mjs'
  'scripts/recovery-plan/collect-env.ps1'
  'scripts/recovery-plan/run-drill.ps1'
  'scripts/recovery-plan/installer-rollback.md'
  'scripts/recovery-plan/harness-ts/bundle-and-run.mjs'
  'scripts/recovery-plan/harness-ts/react-stub.mjs'
  'scripts/recovery-plan/harness-ts/storage-shim.mjs'
  'scripts/recovery-plan/harness-ts/rollback.scenarios.mjs'
  'app/next/src/state/project.ts'
  'app/next/src/domain/volumeP1.ts'
  'app/next/src/domain/multiO.ts'
  'app/next/src/core/store.ts'
  'app/next/src/data/sample.ts'
  'installer/test-scenarios.ps1'
  'installer/verify-recipe.mjs'
  'app/studio/src-tauri/tauri.conf.json'
  'app/studio/src-tauri/Cargo.toml'
  'app/Cargo.toml'
)
$barisMasukan = @()
foreach ($rel in $daftarMasukan) {
  $p = Join-Path $root $rel
  if (Test-Path -LiteralPath $p) {
    $barisMasukan += ("{0}  {1}" -f (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant(), $rel)
  } else {
    $barisMasukan += ("MISSING  {0}" -f $rel)
  }
}
$barisMasukan | Set-Content -Path (Join-Path $EvidenceDir '30-hash-masukan.sha256') -Encoding UTF8

$daftarBukti = @(
  '01-lingkungan.json'
  '09-git-status.txt'
  '10-cek-matriks.log'
  '11-verifikasi-resep.log'
  '11-verifikasi-resep.json'
  '20-harness-ts.log'
  '20-harness-ts-hasil.json'
  '21-installer-guard.log'
)
$barisBukti = @()
foreach ($nama in $daftarBukti) {
  $p = Join-Path $EvidenceDir $nama
  if (Test-Path -LiteralPath $p) {
    $barisBukti += ("{0}  bukti/{1}" -f (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant(), $nama)
  } else {
    $barisBukti += ("MISSING  bukti/{0}" -f $nama)
  }
}
$barisBukti | Set-Content -Path (Join-Path $EvidenceDir '31-hash-bukti.sha256') -Encoding UTF8
(@($barisMasukan + $barisBukti)) | Set-Content -Path (Join-Path $EvidenceDir '13-hash.log') -Encoding UTF8
Catat 'K06' 'Get-FileHash SHA256 masukan + berkas bukti' 0 '13-hash.log'

# ---------- 8. Ringkasan mesin ----------
$gagal = @($langkah | Where-Object { $_.exit -ne 0 })
$ringkasan = [ordered]@{
  task        = 'RECOVERY_PLAN'
  attempt     = 'RECOVERY_PLAN-att4-292104'
  head        = $headSekarang
  evidenceDir = $EvidenceDir
  klaim       = 'TIDAK_ADA_PASS_PRODUK'
  langkah     = $langkah
  semuaLulus  = ($gagal.Count -eq 0)
  catatan     = 'Persiapan terisolasi: harness data/migrasi sintetis + rencana uji VM. Bukan PASS produk/S18/R5.'
}
$json = $ringkasan | ConvertTo-Json -Depth 6
[System.IO.File]::WriteAllText((Join-Path $EvidenceDir '99-ringkasan.json'), $json, (New-Object System.Text.UTF8Encoding($false)))

Write-Output ''
Write-Output ("Ringkasan: {0}/{1} langkah exit 0. Klaim: TIDAK ADA PASS PRODUK." -f ($langkah.Count - $gagal.Count), $langkah.Count)
foreach ($l in $langkah) { Write-Output ("  {0} exit={1} {2}" -f $l.id, $l.exit, $l.log) }
if ($gagal.Count) { exit 1 }
exit 0
