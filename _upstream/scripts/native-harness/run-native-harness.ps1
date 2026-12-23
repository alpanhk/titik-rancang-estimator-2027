# Harness native privat: build dan tes biner Rust asli dari salinan sumber di
# sandbox. Profil aplikasi DAN rumah perkakas dialihkan ke sandbox:
# LOCALAPPDATA/APPDATA/USERPROFILE/HOME/TEMP/XDG/WEBVIEW2 serta CARGO_HOME dan
# RUSTUP_HOME. Toolchain dan cache registry Cargo disalin sekali ke sandbox
# (prasyarat, lihat README), lalu seluruh proses anak memakai salinan itu.
# Aset privat yang tidak disertakan diganti fixture sintetis di salinan sumber;
# pohon produk tidak diubah. Menulis HANYA ke -EvidenceDir (sandbox + log) dan
# target build di worktree. Tidak membuka GUI, tidak memberi PASS produk.
param(
    [Parameter(Mandatory = $true)][string]$EvidenceDir,
    [switch]$SkipBuild,
    [switch]$SkipTests,
    [switch]$Online,
    [switch]$SkipSeed,
    [string]$SandboxDir
)
$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) { throw 'Harness ini memerlukan Windows nyata.' }
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if (-not (Test-Path $EvidenceDir)) { New-Item -ItemType Directory -Path $EvidenceDir -Force | Out-Null }
$EvidenceDir = (Resolve-Path $EvidenceDir).Path
if (-not $SandboxDir) { $SandboxDir = Join-Path $EvidenceDir 'sandbox' }
$SandboxDir = [System.IO.Path]::GetFullPath($SandboxDir)
if (-not $SandboxDir.StartsWith($EvidenceDir, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "SandboxDir harus berada di dalam EvidenceDir: $SandboxDir"
}
$langkah = @()
$periksa = @()

function Catat([string]$Id, [string]$Cmd, [int]$Kode, [string]$Log) {
    $script:langkah += [ordered]@{ id = $Id; cmd = $Cmd; exit = $Kode; log = $Log }
    Write-Output ("[{0}] exit={1} log={2}" -f $Id, $Kode, $Log)
}
function Periksa([string]$Id, [bool]$Lulus, [string]$Keterangan) {
    $script:periksa += [ordered]@{ id = $Id; lulus = $Lulus; keterangan = $Keterangan }
    Write-Output ("[{0}] {1} {2}" -f $Id, $(if ($Lulus) { 'LULUS' } else { 'GAGAL' }), $Keterangan)
}
# Jalankan proses native; kode keluar sebenarnya dikembalikan, stderr tidak
# dianggap galat PowerShell 5.1.
function Invoke-Native([string]$Log, [string]$Exe, [string[]]$Argumen) {
    $eap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $kode = 0
    try {
        & $Exe @Argumen *> $Log
        if ($null -ne $LASTEXITCODE) { $kode = [int]$LASTEXITCODE }
    } finally { $ErrorActionPreference = $eap }
    # Log kosong tetap harus berisi bukti yang dapat dibaca verifier.
    if (-not (Test-Path $Log) -or (Get-Item $Log).Length -eq 0) {
        "perintah: $Exe $($Argumen -join ' ')`nexit: $kode`n(tidak ada keluaran)" | Set-Content -Path $Log -Encoding UTF8
    }
    return $kode
}
function Tulis([string]$Path, [string[]]$Baris) {
    $Baris | Set-Content -Path $Path -Encoding UTF8
}
function Sha([string]$Path) {
    if (Test-Path $Path) { return (Get-FileHash $Path -Algorithm SHA256).Hash.ToLowerInvariant() }
    return 'MISSING'
}
# Salin pohon dengan robocopy; kode 0-7 berarti sukses.
function Salin-Pohon([string]$Dari, [string]$Ke) {
    if (-not (Test-Path $Dari)) { return }
    New-Item -ItemType Directory -Path $Ke -Force | Out-Null
    & robocopy $Dari $Ke /E /NFL /NDL /NJH /NJS /NP /R:1 /W:1 | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "robocopy gagal ($LASTEXITCODE): $Dari -> $Ke" }
}
function Ukuran-MB([string]$Path) {
    if (-not (Test-Path $Path)) { return 0 }
    return [math]::Round((Get-ChildItem $Path -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum / 1MB, 1)
}

# ---------- 0. Lingkungan sebelum dialihkan (inventaris prasyarat) ----------
$profilNyata = [ordered]@{
    LOCALAPPDATA = "$env:LOCALAPPDATA"
    APPDATA      = "$env:APPDATA"
    USERPROFILE  = "$env:USERPROFILE"
    TEMP         = "$env:TEMP"
    CARGO_HOME   = $(if ($env:CARGO_HOME) { $env:CARGO_HOME } else { Join-Path $env:USERPROFILE '.cargo' })
    RUSTUP_HOME  = $(if ($env:RUSTUP_HOME) { $env:RUSTUP_HOME } else { Join-Path $env:USERPROFILE '.rustup' })
}
$head = (& git -C $root rev-parse HEAD)
$cabang = (& git -C $root rev-parse --abbrev-ref HEAD)
$sysroot = (& rustc --print sysroot 2>&1 | Out-String).Trim()
if (-not $sysroot -or -not (Test-Path (Join-Path $sysroot 'bin\rustc.exe'))) {
    throw "Sysroot Rust tidak ditemukan (rustc --print sysroot = '$sysroot'). Prasyarat toolchain belum siap."
}
$toolchainName = Split-Path -Leaf $sysroot
$tool = [ordered]@{}
$tool['rustc'] = (& rustc --version 2>&1 | Out-String).Trim()
$tool['cargo'] = (& cargo --version 2>&1 | Out-String).Trim()
$tool['node'] = (& node --version 2>&1 | Out-String).Trim()
$tool['git'] = (& git --version 2>&1 | Out-String).Trim()
$tool['powershell'] = $PSVersionTable.PSVersion.ToString()
$envLog = Join-Path $EvidenceDir '00-lingkungan.txt'
Tulis $envLog @(
    "Waktu             : $(Get-Date -Format o)"
    "OS                : $([Environment]::OSVersion.VersionString)"
    "PowerShell host   : $($PSVersionTable.PSVersion)"
    "Repo HEAD         : $head ($cabang)"
    "Sandbox           : $SandboxDir"
    'Prasyarat toolchain (dibaca HANYA untuk disalin ke sandbox; drill tidak memakainya lagi):'
    "  sysroot         : $sysroot"
    "  toolchain       : $toolchainName"
    "  CARGO_HOME      : $($profilNyata.CARGO_HOME)"
    "  RUSTUP_HOME     : $($profilNyata.RUSTUP_HOME)"
    'Profil pengguna nyata (hanya nilai env; isinya TIDAK dibaca harness):'
    "  LOCALAPPDATA    : $($profilNyata.LOCALAPPDATA)"
    "  APPDATA         : $($profilNyata.APPDATA)"
    "  USERPROFILE     : $($profilNyata.USERPROFILE)"
    "  TEMP            : $($profilNyata.TEMP)"
    'Toolchain:'
    ($tool.Keys | ForEach-Object { "  {0,-10} : {1}" -f $_, (($tool[$_] -split "`r?`n")[0]) })
    'Klaim: TIDAK ADA PASS PRODUK. Harness membuktikan isolasi profil proses anak, bukan audit tingkat OS.'
)
Catat 'N00' 'inventaris lingkungan dan toolchain (prasyarat)' 0 '00-lingkungan.txt'

# ---------- 1. Sandbox profil privat + rumah perkakas + salinan sumber ----------
$profil = Join-Path $SandboxDir 'profile'
$cargoHome = Join-Path $SandboxDir 'cargo-home'
$rustupHome = Join-Path $SandboxDir 'rustup-home'
$toolchainSandbox = Join-Path $rustupHome "toolchains\$toolchainName"
$dirs = [ordered]@{
    localApp = Join-Path $profil 'AppData\Local'
    roaming  = Join-Path $profil 'AppData\Roaming'
    home     = Join-Path $profil 'Home'
    temp     = Join-Path $profil 'Temp'
    cache    = Join-Path $profil 'Cache'
    config   = Join-Path $profil 'Config'
    data     = Join-Path $profil 'Data'
    webview  = Join-Path $profil 'AppData\Local\TitikRancang\Studio\WebView2'
    fixtures = Join-Path $SandboxDir 'fixtures'
    out      = Join-Path $SandboxDir 'out'
    srcApp   = Join-Path $SandboxDir 'src-app'
}
foreach ($d in $dirs.Values) { New-Item -ItemType Directory -Path $d -Force | Out-Null }
New-Item -ItemType Directory -Path $cargoHome -Force | Out-Null
New-Item -ItemType Directory -Path $rustupHome -Force | Out-Null
Get-ChildItem $dirs.out -Force | Remove-Item -Recurse -Force
Get-ChildItem $dirs.srcApp -Force | Remove-Item -Recurse -Force
foreach ($f in @('22-check-harga.json', '22-check-harga.log', '24-check-demo.json', '24-check-demo.log')) {
    $p = Join-Path $EvidenceDir $f
    if (Test-Path $p) { Remove-Item $p -Force }
}
Copy-Item (Join-Path $PSScriptRoot 'fixtures\harga-contoh.csv') (Join-Path $dirs.fixtures 'harga-contoh.csv') -Force
Copy-Item (Join-Path $PSScriptRoot 'fixtures\katalog-registry.json') (Join-Path $dirs.fixtures 'katalog-registry.json') -Force
# Salinan sumber produk: Cargo.toml, Cargo.lock, dan src/ apa adanya; hanya aset
# privat yang tidak disertakan diganti fixture sintetis.
Copy-Item (Join-Path $root 'app\Cargo.toml') $dirs.srcApp
Copy-Item (Join-Path $root 'app\Cargo.lock') $dirs.srcApp
Copy-Item (Join-Path $root 'app\src') (Join-Path $dirs.srcApp 'src') -Recurse
# Selalu ganti dengan fixture: bila aset privat ada di worktree, isinya tidak
# boleh ikut tersalin ke direktori bukti.
Copy-Item (Join-Path $PSScriptRoot 'fixtures\booklet.ps1') (Join-Path $dirs.srcApp 'src\booklet.ps1') -Force
# Sentinel: berkas di profil sandbox yang tidak boleh berubah selama drill.
$sentinel = [ordered]@{
    (Join-Path $dirs.localApp 'TitikRancang\Estimator\display.json') = '[false,false]'
    (Join-Path $dirs.localApp 'TitikRancang\Catalogs\registry.json')  = (Get-Content (Join-Path $dirs.fixtures 'katalog-registry.json') -Raw)
    (Join-Path $dirs.roaming 'TitikRancang\sentinel.txt')             = 'ROAMING-SENTINEL'
    (Join-Path $dirs.home 'sentinel.txt')                             = 'HOME-SENTINEL'
    (Join-Path $cargoHome 'sentinel-cargo.txt')                       = 'CARGO-SENTINEL'
    (Join-Path $rustupHome 'sentinel-rustup.txt')                     = 'RUSTUP-SENTINEL'
}
foreach ($k in $sentinel.Keys) {
    New-Item -ItemType Directory -Path (Split-Path -Parent $k) -Force | Out-Null
    [System.IO.File]::WriteAllText($k, $sentinel[$k], (New-Object System.Text.UTF8Encoding($false)))
}
$hashAwal = [ordered]@{}
foreach ($k in $sentinel.Keys) { $hashAwal[$k] = Sha $k }
$sumberAsli = @(Get-ChildItem (Join-Path $root 'app\src') -Recurse -File)
$sumberSalin = @(Get-ChildItem (Join-Path $dirs.srcApp 'src') -Recurse -File)

# ---------- 1b. Seed toolchain + registry Cargo ke sandbox (prasyarat) ----------
# Ini satu-satunya langkah yang membaca rumah toolchain pengguna; setelahnya
# seluruh proses anak memakai salinan sandbox. Bukan data aplikasi pengguna.
$seedLines = @()
if ($SkipSeed) {
    $seedLines += 'Seeding dilewati (-SkipSeed); sandbox harus sudah berisi toolchain dan registry.'
} else {
    if (Test-Path (Join-Path $toolchainSandbox 'bin\cargo.exe')) {
        $seedLines += "Toolchain sandbox sudah ada, dilewati: $toolchainSandbox"
    } else {
        foreach ($sub in @('bin', 'lib', 'libexec', 'etc')) {
            $dari = Join-Path $sysroot $sub
            if (Test-Path $dari) { Salin-Pohon $dari (Join-Path $toolchainSandbox $sub) }
        }
        $seedLines += ("Toolchain disalin ke sandbox: {0} ({1:N0} MB)" -f $toolchainSandbox, (Ukuran-MB $toolchainSandbox))
    }
    foreach ($sub in @('cache', 'index')) {
        $dari = Join-Path $profilNyata.CARGO_HOME "registry\$sub"
        $ke = Join-Path $cargoHome "registry\$sub"
        if (Test-Path $ke) {
            $seedLines += "Registry $sub sandbox sudah ada, dilewati."
        } elseif (Test-Path $dari) {
            Salin-Pohon $dari $ke
            $seedLines += ("Registry {0} disalin ke sandbox ({1:N0} MB)." -f $sub, (Ukuran-MB $ke))
        } else {
            $seedLines += "PERINGATAN: registry $sub tidak ditemukan di $dari; mode offline akan gagal (pakai -Online atau isi cache)."
        }
    }
}
$sandboxLog = Join-Path $EvidenceDir '10-sandbox.txt'
$barisSandbox = @(
    "Sandbox: $SandboxDir",
    "Aset privat app/src/booklet.ps1 di worktree: $(if (Test-Path (Join-Path $root 'app\src\booklet.ps1')) { 'ADA (diganti fixture di sandbox)' } else { 'TIDAK DISERTAKAN' })",
    "Fixture pengganti: scripts/native-harness/fixtures/booklet.ps1 -> src-app/src/booklet.ps1",
    "Berkas sumber asli: $($sumberAsli.Count); salinan: $($sumberSalin.Count) (selisih 1 = booklet.ps1)",
    'Seeding rumah perkakas:'
) + ($seedLines | ForEach-Object { "  $_" }) + @(
    'Sentinel awal:'
)
foreach ($k in $sentinel.Keys) { $barisSandbox += ("  {0}  {1}" -f $hashAwal[$k], $k) }
$barisSandbox += 'Isi sandbox (ringkas):'
foreach ($p in @($SandboxDir, $profil, $cargoHome, $rustupHome)) {
    $barisSandbox += ("  {0}: {1}" -f $p, ((Get-ChildItem $p -Force | Select-Object -ExpandProperty Name) -join ', '))
}
Tulis $sandboxLog $barisSandbox
Catat 'N01' 'buat sandbox profil + seed toolchain/registry + salinan sumber + fixture + sentinel' 0 '10-sandbox.txt'

# ---------- 2. Alihkan profil dan rumah perkakas untuk proses anak ----------
$alih = [ordered]@{
    LOCALAPPDATA              = $dirs.localApp
    APPDATA                   = $dirs.roaming
    USERPROFILE               = $profil
    HOME                      = $dirs.home
    TEMP                      = $dirs.temp
    TMP                       = $dirs.temp
    TMPDIR                    = $dirs.temp
    XDG_CACHE_HOME            = $dirs.cache
    XDG_CONFIG_HOME           = $dirs.config
    XDG_DATA_HOME             = $dirs.data
    WEBVIEW2_USER_DATA_FOLDER = $dirs.webview
    CARGO_HOME                = $cargoHome
    RUSTUP_HOME               = $rustupHome
}
# PATH sandbox: toolchain salinan lebih dulu, lalu entri asli yang bukan milik
# profil pengguna (mis. Windows, MSVC/SDK di Program Files).
$profilAkar = $profilNyata.USERPROFILE.TrimEnd('\')
$pathBersih = @($env:PATH -split ';' | Where-Object {
        $_ -and -not $_.TrimEnd('\').StartsWith($profilAkar, [System.StringComparison]::OrdinalIgnoreCase)
    })
$pathSandbox = (@((Join-Path $toolchainSandbox 'bin')) + $pathBersih) -join ';'
$cargoSandbox = Join-Path $toolchainSandbox 'bin\cargo.exe'
if (-not (Test-Path $cargoSandbox)) { throw "Cargo sandbox tidak ada: $cargoSandbox (seeding gagal?)" }
$asli = @{}
foreach ($k in $alih.Keys) { $asli[$k] = [Environment]::GetEnvironmentVariable($k, 'Process') }
$asli['PATH'] = $env:PATH
foreach ($k in $alih.Keys) { [Environment]::SetEnvironmentVariable($k, $alih[$k], 'Process') }
$env:PATH = $pathSandbox
# Artefak build/tes ditaruh di target worktree (gitignored), bukan di profil.
$targetDir = Join-Path $root 'app\target'
$targetLama = $env:CARGO_TARGET_DIR
$env:CARGO_TARGET_DIR = $targetDir
try {
    # ---------- 3. Build biner native dari salinan sandbox ----------
    $exe = Join-Path $targetDir 'debug\tr_estimator.exe'
    $cargoArg = @('build', '--locked', '--manifest-path', (Join-Path $dirs.srcApp 'Cargo.toml'))
    if (-not $Online) { $cargoArg += '--offline' }
    if (-not $SkipBuild) {
        $buildLog = Join-Path $EvidenceDir '20-build.log'
        $kodeBuild = Invoke-Native $buildLog $cargoSandbox $cargoArg
        Catat 'N02' ("cargo " + ($cargoArg -join ' ')) $kodeBuild '20-build.log'
    } else {
        $kodeBuild = 0
        Catat 'N02' 'build dilewati (-SkipBuild)' 0 '20-build.log'
    }
    if ($kodeBuild -eq 0 -and -not (Test-Path $exe)) {
        Periksa 'N02a' $false "biner tidak ditemukan: $exe"
        $kodeBuild = 1
    }

    # ---------- 4. Fixture lewat biner native (mode CLI headless) ----------
    $startupAda = $false
    if ($kodeBuild -eq 0) {
        $imporLog = Join-Path $EvidenceDir '21-impor.log'
        $imporOut = Join-Path $dirs.out 'harga.tre3'
        $kodeImpor = Invoke-Native $imporLog $exe @('--import', (Join-Path $dirs.fixtures 'harga-contoh.csv'), $imporOut)
        Catat 'N03' 'tr_estimator.exe --import fixtures/harga-contoh.csv out/harga.tre3' $kodeImpor '21-impor.log'

        $cekHargaJson = Join-Path $EvidenceDir '22-check-harga.json'
        $cekHargaLog = Join-Path $EvidenceDir '22-check-harga.log'
        $kodeCekHarga = Invoke-Native $cekHargaLog $exe @('--check', $imporOut, $cekHargaJson)
        Catat 'N04' 'tr_estimator.exe --check out/harga.tre3 22-check-harga.json' $kodeCekHarga '22-check-harga.log'
        $verifHarga = Join-Path $EvidenceDir '22-verifikasi-harga.txt'
        $kodeVerifHarga = 1
        if ($kodeCekHarga -eq 0 -and (Test-Path $cekHargaJson)) {
            $j = Get-Content $cekHargaJson -Raw | ConvertFrom-Json
            $ok = ($j.resources -eq 2) -and ($j.items -eq 0)
            Tulis $verifHarga @(
                "resources=$($j.resources) (harap 2)"
                "items=$($j.items) (harap 0)"
                "total=$($j.total)"
                $(if ($ok) { 'LULUS: fixture harga terbaca utuh.' } else { 'GAGAL: nilai tidak sesuai harapan.' })
            )
            if ($ok) { $kodeVerifHarga = 0 }
        } else {
            Tulis $verifHarga @('GAGAL: perintah --check tidak menghasilkan JSON.')
        }
        Catat 'N04a' 'verifikasi 22-check-harga.json' $kodeVerifHarga '22-verifikasi-harga.txt'

        # Jalur profil produk nyata: mode tidak dikenal -> main() menulis
        # startup.log ke local() (LOCALAPPDATA/TitikRancang/Estimator).
        $probeProfilLog = Join-Path $EvidenceDir '25-probe-profil.txt'
        $probeAppLog = Join-Path $EvidenceDir '25-probe-profil-app.log'
        $startup = Join-Path $dirs.localApp 'TitikRancang\Estimator\startup.log'
        if (Test-Path $startup) { Remove-Item $startup -Force }
        $kodeProbeApp = Invoke-Native $probeAppLog $exe @('--probe-isolasi')
        $startupAda = Test-Path $startup
        $startupIsi = if ($startupAda) { (Get-Content $startup -Raw).Trim() } else { '' }
        $okProbe = $startupAda -and $startup.StartsWith($dirs.localApp, [System.StringComparison]::OrdinalIgnoreCase) -and ($kodeProbeApp -ne 0)
        Tulis $probeProfilLog @(
            'perintah: tr_estimator.exe --probe-isolasi'
            "exit aplikasi: $kodeProbeApp (diharapkan != 0: mode tidak dikenal)"
            "startup.log  : $startup"
            "startup.log ada: $startupAda"
            "isi          : $startupIsi"
            $(if ($okProbe) { 'LULUS: jalur profil produk (main.rs local()) menulis ke profil sandbox.' } else { 'GAGAL: startup.log tidak terbukti berada di profil sandbox.' })
        )
        Catat 'N04b' 'tr_estimator.exe --probe-isolasi (jalur profil produk)' $(if ($okProbe) { 0 } else { 1 }) '25-probe-profil.txt'

        $demoLog = Join-Path $EvidenceDir '23-demo.log'
        $demoOut = Join-Path $dirs.out 'demo.xlsx'
        $kodeDemo = Invoke-Native $demoLog $exe @('--demo', (Join-Path $dirs.fixtures 'harga-contoh.csv'), $demoOut)
        Catat 'N05' 'tr_estimator.exe --demo fixtures/harga-contoh.csv out/demo.xlsx' $kodeDemo '23-demo.log'

        $cekDemoJson = Join-Path $EvidenceDir '24-check-demo.json'
        $cekDemoLog = Join-Path $EvidenceDir '24-check-demo.log'
        $kodeCekDemo = Invoke-Native $cekDemoLog $exe @('--check', $demoOut, $cekDemoJson)
        Catat 'N06' 'tr_estimator.exe --check out/demo.xlsx 24-check-demo.json' $kodeCekDemo '24-check-demo.log'
        $verifDemo = Join-Path $EvidenceDir '24-verifikasi-demo.txt'
        $kodeVerifDemo = 1
        if ($kodeCekDemo -eq 0 -and (Test-Path $cekDemoJson)) {
            $j = Get-Content $cekDemoJson -Raw | ConvertFrom-Json
            $ok = ($j.items -ge 2) -and ($j.resources -ge 2) -and ($j.analyses -ge 1) -and ([double]$j.total -gt 0)
            Tulis $verifDemo @(
                "items=$($j.items) (harap >= 2)"
                "resources=$($j.resources) (harap >= 2)"
                "analyses=$($j.analyses) (harap >= 1)"
                "total=$($j.total) (harap > 0)"
                "warnings=$($j.warnings.Count)"
                $(if ($ok) { 'LULUS: proyek demo bolak-balik XLSX utuh.' } else { 'GAGAL: nilai tidak sesuai harapan.' })
            )
            if ($ok) { $kodeVerifDemo = 0 }
        } else {
            Tulis $verifDemo @('GAGAL: perintah --check tidak menghasilkan JSON.')
        }
        Catat 'N06a' 'verifikasi 24-check-demo.json' $kodeVerifDemo '24-verifikasi-demo.txt'
    }

    # ---------- 5. Tes unit native di bawah profil sandbox ----------
    if (-not $SkipTests) {
        $testArg = @('test', '--locked', '--manifest-path', (Join-Path $dirs.srcApp 'Cargo.toml'), '--lib')
        if (-not $Online) { $testArg += '--offline' }

        # 5a. Jalankan penuh dulu: dua tes memerlukan aset privat yang tidak
        # disertakan. Kegagalannya diklasifikasikan, bukan disembunyikan.
        $penuhLog = Join-Path $EvidenceDir '30-tes-lib-penuh.log'
        $kodePenuh = Invoke-Native $penuhLog $cargoSandbox $testArg
        $harapGagal = @('engine::tests::migrasi_seed_ck_buka_simpan_ulang', 'quick::tests::fixture_asli_891537')
        $daftarGagal = @()
        if (Test-Path $penuhLog) {
            $isiPenuh = Get-Content $penuhLog -Raw
            $daftarGagal = @([regex]::Matches($isiPenuh, '(?m)^    ([A-Za-z0-9_]+::[A-Za-z0-9_:]+)\s*$') | ForEach-Object { $_.Groups[1].Value } | Select-Object -Unique)
        }
        $takTerduga = @(Compare-Object ($daftarGagal | Sort-Object) ($harapGagal | Sort-Object) | Where-Object { $_.SideIndicator -eq '<=' })
        $klasifikasi = Join-Path $EvidenceDir '30-klasifikasi-tes.txt'
        $okKlasifikasi = ($kodePenuh -ne 0) -and ($takTerduga.Count -eq 0) -and ($daftarGagal.Count -eq $harapGagal.Count)
        Tulis $klasifikasi @(
            "exit cargo test penuh: $kodePenuh (diharapkan != 0)"
            "tes gagal teramati   : $($daftarGagal.Count)"
            ($daftarGagal | ForEach-Object { "  - $_" })
            "tes gagal tak terduga: $($takTerduga.Count)"
            ($takTerduga | ForEach-Object { "  ! $($_.InputObject)" })
            'Klasifikasi: MISSING_FIXTURE - aset privat app/studio/seed/ck.tre3 dan fixtures/snapshot.json tidak disertakan di sumber publik.'
            $(if ($okKlasifikasi) { 'LULUS: seluruh kegagalan adalah dua tes fixture privat yang dikenal.' } else { 'GAGAL: ada kegagalan di luar klasifikasi yang dikenal.' })
        )
        Catat 'N07a' 'cargo test penuh lalu klasifikasi kegagalan fixture privat' $(if ($okKlasifikasi) { 0 } else { 1 }) '30-klasifikasi-tes.txt'

        # 5b. Suite yang dapat dijalankan tanpa aset privat; dua tes di atas
        # dilewati eksplisit dan tidak diklaim lulus.
        $testLog = Join-Path $EvidenceDir '30-tes-lib.log'
        $testArgSkip = $testArg + @('--', '--skip', $harapGagal[0], '--skip', $harapGagal[1])
        $kodeTes = Invoke-Native $testLog $cargoSandbox $testArgSkip
        Catat 'N07' ("cargo " + ($testArgSkip -join ' ')) $kodeTes '30-tes-lib.log'
    } else {
        Catat 'N07' 'tes unit dilewati (-SkipTests)' 0 '30-tes-lib.log'
    }

    # ---------- 6. Probe: proses cucu mewarisi sandbox ----------
    $probeLog = Join-Path $EvidenceDir '40-probe-env.txt'
    $probeKeys = @($alih.Keys) + @('PATH')
    $probeScript = ($probeKeys | ForEach-Object { "Write-Output ('{0}={1}' -f '$_', [Environment]::GetEnvironmentVariable('$_','Process'))" }) -join '; '
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -Command $probeScript *> $probeLog
    $probe = @{}
    foreach ($line in Get-Content $probeLog) {
        $kv = $line -split '=', 2
        if ($kv.Count -eq 2) { $probe[$kv[0]] = $kv[1] }
    }
    $salah = @($alih.Keys | Where-Object { $probe[$_] -ne $alih[$_] })
    $pathProbe = "$($probe['PATH'])"
    $pathBocor = @($pathProbe -split ';' | Where-Object {
            $_ -and $_.TrimEnd('\').StartsWith($profilAkar, [System.StringComparison]::OrdinalIgnoreCase)
        })
    $kodeProbe = if ($salah.Count -eq 0) { 0 } else { 1 }
    Catat 'N08' 'powershell -NoProfile -Command <dump variabel env + PATH>' $kodeProbe '40-probe-env.txt'

    # ---------- 7. Pemeriksaan isolasi ----------
    $isolasiLog = Join-Path $EvidenceDir '50-isolasi.txt'
    $script:barisIsolasi = @()
    function TambahIsolasi([string]$Id, [bool]$Lulus, [string]$Ket) {
        $script:periksa += [ordered]@{ id = $Id; lulus = $Lulus; keterangan = $Ket }
        $script:barisIsolasi += ("[{0}] {1} {2}" -f $Id, $(if ($Lulus) { 'PASS' } else { 'FAIL' }), $Ket)
    }
    TambahIsolasi 'I01' ($salah.Count -eq 0) ("probe env proses cucu: {0}/{1} variabel sama dengan sandbox" -f ($alih.Keys.Count - $salah.Count), $alih.Keys.Count)
    $sentinelBerubah = @()
    foreach ($k in $sentinel.Keys) { if ((Sha $k) -ne $hashAwal[$k]) { $sentinelBerubah += $k } }
    TambahIsolasi 'I02' ($sentinelBerubah.Count -eq 0) ("sentinel sandbox tidak berubah ({0} berkas)" -f $sentinel.Count)
    TambahIsolasi 'I03' $startupAda ("jalur profil produk menulis startup.log di sandbox: $startupAda")
    $bocor = @()
    foreach ($log in @('20-build.log', '21-impor.log', '22-check-harga.log', '23-demo.log', '24-check-demo.log', '25-probe-profil-app.log', '30-tes-lib-penuh.log', '30-tes-lib.log')) {
        $p = Join-Path $EvidenceDir $log
        if (Test-Path $p) {
            $isi = Get-Content $p -Raw
            foreach ($nyata in $profilNyata.Values) {
                if ($nyata -and $isi -and $isi.IndexOf($nyata, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) { $bocor += "$log memuat $nyata" }
            }
        }
    }
    TambahIsolasi 'I04' ($bocor.Count -eq 0) ("log tidak memuat path profil/toolchain nyata ({0} temuan)" -f $bocor.Count)
    if ($bocor.Count) { $script:barisIsolasi += ($bocor | ForEach-Object { "      $_" }) }
    $output = @('harga.tre3', 'demo.xlsx')
    $outputHilang = @($output | Where-Object { -not (Test-Path (Join-Path $dirs.out $_)) })
    TambahIsolasi 'I05' ($outputHilang.Count -eq 0) ("output fixture ada di sandbox/out: {0}" -f ($output -join ', '))
    # Salinan sumber harus identik dengan produk kecuali booklet.ps1.
    $bedaSumber = @()
    $akarAsli = Join-Path $root 'app\src'
    $akarSalin = Join-Path $dirs.srcApp 'src'
    foreach ($f in $sumberAsli) {
        $rel = $f.FullName.Substring($akarAsli.Length).TrimStart('\')
        if ($rel -eq 'booklet.ps1') { continue }
        $salin = Join-Path $akarSalin $rel
        if (-not (Test-Path $salin) -or (Sha $f.FullName) -ne (Sha $salin)) { $bedaSumber += $rel }
    }
    $harapSalin = $sumberAsli.Count + $(if (Test-Path (Join-Path $root 'app\src\booklet.ps1')) { 0 } else { 1 })
    TambahIsolasi 'I06' (($bedaSumber.Count -eq 0) -and ($sumberSalin.Count -eq $harapSalin)) ("salinan sumber identik kecuali booklet.ps1 ({0} beda, {1} vs {2} berkas)" -f $bedaSumber.Count, $sumberSalin.Count, $harapSalin)
    $cargoRustupSandbox = ($alih.CARGO_HOME.StartsWith($SandboxDir, [System.StringComparison]::OrdinalIgnoreCase)) -and ($alih.RUSTUP_HOME.StartsWith($SandboxDir, [System.StringComparison]::OrdinalIgnoreCase))
    TambahIsolasi 'I07' (($pathBocor.Count -eq 0) -and $cargoRustupSandbox -and ("$($probe['CARGO_HOME'])" -eq $alih.CARGO_HOME) -and ("$($probe['RUSTUP_HOME'])" -eq $alih.RUSTUP_HOME)) ("PATH proses cucu bebas profil pengguna ({0} entri bocor); CARGO_HOME/RUSTUP_HOME menunjuk sandbox" -f $pathBocor.Count)
    if ($pathBocor.Count) { $script:barisIsolasi += ($pathBocor | ForEach-Object { "      PATH: $_" }) }
    $pakaiSandbox = (Test-Path (Join-Path $toolchainSandbox 'bin\rustc.exe')) -and (Test-Path $cargoHome)
    if (-not $SkipBuild) { $pakaiSandbox = $pakaiSandbox -and (Test-Path (Join-Path $cargoHome 'registry\src')) }
    TambahIsolasi 'I08' $pakaiSandbox 'toolchain sandbox dipakai (cargo/rustc dari salinan; registry/src terisi oleh build)'
    $script:barisIsolasi += 'Batas: harness tidak mengaudit akses tingkat OS. Isolasi ditegakkan lewat env proses anak dan diverifikasi oleh probe, sentinel, jalur profil produk, pemindaian log, serta PATH.'
    Tulis $isolasiLog $script:barisIsolasi
    $kodeIsolasi = if (@($script:periksa | Where-Object { -not $_.lulus -and $_.id -like 'I*' }).Count -eq 0) { 0 } else { 1 }
    Catat 'N09' 'pemeriksaan isolasi sandbox' $kodeIsolasi '50-isolasi.txt'
} finally {
    $env:CARGO_TARGET_DIR = $targetLama
    $env:PATH = $asli['PATH']
    foreach ($k in $alih.Keys) { [Environment]::SetEnvironmentVariable($k, $asli[$k], 'Process') }
}

# ---------- 8. Status git dan hash ----------
$gitLog = Join-Path $EvidenceDir '60-git-status.txt'
@(
    "HEAD   : $(& git -C $root rev-parse HEAD)"
    "Cabang : $(& git -C $root rev-parse --abbrev-ref HEAD)"
    '--- git status --porcelain ---'
    (& git -C $root status --porcelain=v1)
) | Set-Content -Path $gitLog -Encoding UTF8
Catat 'N10' 'git status' 0 '60-git-status.txt'

$hashManifest = Join-Path $EvidenceDir '61-hashes.sha256'
$daftar = @(
    'scripts/native-harness/run-native-harness.ps1'
    'scripts/native-harness/README.md'
    'scripts/native-harness/fixtures/harga-contoh.csv'
    'scripts/native-harness/fixtures/katalog-registry.json'
    'scripts/native-harness/fixtures/booklet.ps1'
)
$hasilHash = @()
foreach ($rel in $daftar) {
    $p = Join-Path $root $rel
    $hasilHash += if (Test-Path $p) { "{0}  {1}" -f (Sha $p), $rel } else { "MISSING  $rel" }
}
foreach ($f in @('00-lingkungan.txt', '10-sandbox.txt', '20-build.log', '21-impor.log', '22-check-harga.json', '22-check-harga.log', '22-verifikasi-harga.txt', '23-demo.log', '24-check-demo.json', '24-check-demo.log', '24-verifikasi-demo.txt', '25-probe-profil.txt', '25-probe-profil-app.log', '30-tes-lib-penuh.log', '30-klasifikasi-tes.txt', '30-tes-lib.log', '40-probe-env.txt', '50-isolasi.txt', '60-git-status.txt')) {
    $p = Join-Path $EvidenceDir $f
    if (Test-Path $p) { $hasilHash += "{0}  bukti/{1}" -f (Sha $p), $f }
}
$hasilHash | Set-Content -Path $hashManifest -Encoding UTF8
Catat 'N11' 'hash SHA256 skrip, fixture, dan bukti' 0 '61-hashes.sha256'

# ---------- 9. Ringkasan ----------
$gagal = @($langkah | Where-Object { $_.exit -ne 0 })
$ringkasan = [ordered]@{
    task        = 'NATIVE'
    attempt     = (Split-Path -Leaf $EvidenceDir)
    head        = (& git -C $root rev-parse HEAD)
    evidenceDir = $EvidenceDir
    sandbox     = $SandboxDir
    klaim       = 'TIDAK_ADA_PASS_PRODUK'
    langkah     = $langkah
    pemeriksaan = $periksa
    semuaLulus  = ($gagal.Count -eq 0 -and @($periksa | Where-Object { -not $_.lulus }).Count -eq 0)
    catatan     = 'Harness native privat: profil aplikasi dan CARGO_HOME/RUSTUP_HOME dialihkan ke sandbox; aset privat diganti fixture di salinan sumber. Bukan audit tingkat OS dan bukan PASS produk.'
}
[System.IO.File]::WriteAllText((Join-Path $EvidenceDir '99-ringkasan.json'), ($ringkasan | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding($false)))

Write-Output ''
Write-Output ("Ringkasan: {0}/{1} langkah exit 0; {2}/{3} pemeriksaan lulus. Klaim: TIDAK ADA PASS PRODUK." -f ($langkah.Count - $gagal.Count), $langkah.Count, @($periksa | Where-Object { $_.lulus }).Count, $periksa.Count)
if ($gagal.Count -or @($periksa | Where-Object { -not $_.lulus }).Count) { exit 1 }
exit 0
