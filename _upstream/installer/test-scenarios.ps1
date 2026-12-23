#requires -Version 5.1
<#
  Skenario uji installer Titik Rancang: bersih, perbaikan, uninstall.

  KESELAMATAN: skrip menolak berjalan kecuali pada mesin uji terisolasi yang
  ditandai. Jangan jalankan di komputer pemilik. Tidak ada data pengguna asli
  yang boleh disentuh; sentinel dan proyek fixture dibuat di dalam sandbox.

  Penanda yang wajib:
    $env:TR_INSTALLER_TEST_MACHINE = '1'
    -IAmIsolatedTestMachine
    <SandboxRoot>\TEST-MACHINE.json berisi {"isolated":true,"ownerApproved":true,"snapshot":true}

  Contoh di VM uji (snapshot dulu):
    $env:TR_INSTALLER_TEST_MACHINE='1'
    ./installer/test-scenarios.ps1 -Scenario selftest
    ./installer/test-scenarios.ps1 -Scenario all -InstallerPath "C:\TR-Installer-Test\Titik Rancang Studio_5.6.0_x64-setup.exe" -IAmIsolatedTestMachine -ProofDir "C:\TR-Installer-Test\proof"
#>
[CmdletBinding()]
param(
  [ValidateSet('selftest', 'clean', 'repair', 'uninstall', 'all')]
  [string]$Scenario = 'selftest',
  [string]$InstallerPath = '',
  [string]$SandboxRoot = 'C:\TR-Installer-Test',
  [switch]$IAmIsolatedTestMachine,
  [string]$ProofDir = '',
  [string]$InstallDir = '',
  [string]$ExpectedVersion = '5.6.0'
)
$ErrorActionPreference = 'Stop'
$script:steps = New-Object System.Collections.ArrayList
$script:proofDir = $ProofDir

# ---------- selftest: buktikan guard menolak tanpa mesin uji ----------
if ($Scenario -eq 'selftest') {
  $self = $MyInvocation.MyCommand.Path
  $child = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $self -Scenario clean 2>&1
  $code = $LASTEXITCODE
  Write-Output ($child | Out-String).Trim()
  if ($code -ne 5) {
    Write-Output "SELFTEST GAGAL: guard mengembalikan exit $code, seharusnya 5."
    exit 7
  }
  Write-Output 'SELFTEST PASS: guard menolak skenario instalasi tanpa mesin uji terisolasi (exit 5).'
  exit 0
}

function Record([string]$Name, [string]$Detail, [int]$Code = 0, $Hashes = $null) {
  [void]$script:steps.Add([ordered]@{ name = $Name; detail = $Detail; exit = $Code; hashes = $Hashes })
  Write-Output ("[{0}] exit={1} {2}" -f $Name, $Code, $Detail)
}

function Assert-TestMachine {
  if (-not $IAmIsolatedTestMachine) { throw 'GUARD: butuh -IAmIsolatedTestMachine pada VM uji terisolasi.' }
  if ($env:TR_INSTALLER_TEST_MACHINE -ne '1') { throw 'GUARD: setel $env:TR_INSTALLER_TEST_MACHINE=1 pada VM uji.' }
  $marker = Join-Path $SandboxRoot 'TEST-MACHINE.json'
  if (-not (Test-Path -LiteralPath $marker)) { throw "GUARD: penanda mesin uji tidak ada: $marker" }
  $m = Get-Content -Raw -LiteralPath $marker | ConvertFrom-Json
  if (-not ($m.isolated -and $m.ownerApproved -and $m.snapshot)) {
    throw 'GUARD: penanda harus menyatakan isolated=true, ownerApproved=true, snapshot=true.'
  }
}

function Invoke-Exe([string]$Exe, [string]$RawArguments) {
  $p = Start-Process -FilePath $Exe -ArgumentList $RawArguments -Wait -PassThru
  return $p.ExitCode
}

function Wait-Until([scriptblock]$Condition, [int]$TimeoutSec = 60) {
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  while ((Get-Date) -lt $deadline) {
    if (& $Condition) { return $true }
    Start-Sleep -Seconds 2
  }
  return [bool](& $Condition)
}

$DataRoot = Join-Path $env:LOCALAPPDATA 'TitikRancang'
$Sentinel = Join-Path $DataRoot 'Masters\INSTALL-SENTINEL.txt'
$ProjectFixture = Join-Path $SandboxRoot 'UserProjects\Proyek Uji Instalasi.trnext.json'

function Initialize-Sentinel {
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Sentinel) | Out-Null
  Set-Content -LiteralPath $Sentinel -Encoding UTF8 -Value ("sentinel " + [guid]::NewGuid().ToString())
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $ProjectFixture) | Out-Null
  Set-Content -LiteralPath $ProjectFixture -Encoding UTF8 -Value '{"schema":1,"nama":"Proyek Uji Instalasi","items":[]}'
}

function Get-SentinelHashes {
  [ordered]@{
    data    = (Get-FileHash -LiteralPath $Sentinel -Algorithm SHA256).Hash.ToLowerInvariant()
    project = (Get-FileHash -LiteralPath $ProjectFixture -Algorithm SHA256).Hash.ToLowerInvariant()
  }
}

function Assert-SentinelIntact($Before) {
  $after = Get-SentinelHashes
  if ($after.data -ne $Before.data) { throw 'STEP: data aplikasi (%LOCALAPPDATA%\TitikRancang) berubah atau terhapus.' }
  if ($after.project -ne $Before.project) { throw 'STEP: proyek pengguna berubah atau terhapus.' }
  return $after
}

function Find-UninstallEntry {
  $roots = @(
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
    'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
    'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall'
  )
  $found = @()
  foreach ($r in $roots) {
    if (-not (Test-Path $r)) { continue }
    foreach ($child in Get-ChildItem $r) {
      $props = Get-ItemProperty -LiteralPath $child.PSPath
      if ($props.DisplayName -like '*Titik Rancang*') {
        $found += [pscustomobject]@{
          Key             = $child.PSPath
          DisplayName     = $props.DisplayName
          DisplayVersion  = $props.DisplayVersion
          UninstallString = $props.UninstallString
          InstallLocation = $props.InstallLocation
        }
      }
    }
  }
  return @($found)
}

function Find-Shortcuts {
  $dirs = @(
    (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'),
    (Join-Path $env:USERPROFILE 'Desktop')
  )
  $found = @()
  foreach ($d in $dirs) {
    if (Test-Path $d) {
      $found += Get-ChildItem -LiteralPath $d -Recurse -File -Filter *.lnk |
        Where-Object { $_.Name -like '*Titik Rancang*' }
    }
  }
  return @($found)
}

function Resolve-InstallDir($Entry) {
  if ($InstallDir) { return $InstallDir }
  if ($Entry -and $Entry.InstallLocation) { return $Entry.InstallLocation }
  return (Join-Path $env:LOCALAPPDATA 'Titik Rancang Studio')
}

function Scenario-Clean {
  $before = @(Find-UninstallEntry)
  if ($before.Count -gt 0) { throw 'STEP: aplikasi sudah terpasang; mulai dari snapshot bersih.' }
  Initialize-Sentinel
  $hashes = Get-SentinelHashes
  Record 'sentinel-created' ("data=" + $hashes.data + " proyek=" + $hashes.project)
  $installerArgs = '/S'
  if ($InstallDir) { $installerArgs = "/S /D=$InstallDir" }
  $code = Invoke-Exe $InstallerPath $installerArgs
  Record 'install-bersih' "installer $installerArgs" $code
  if ($code -ne 0) { throw "STEP: installer bersih exit $code." }
  $entries = @(Find-UninstallEntry)
  if ($entries.Count -ne 1) { throw "STEP: entri uninstall $($entries.Count), seharusnya 1." }
  Record 'registry-bersih' ("1 entri: " + $entries[0].DisplayName + " " + $entries[0].DisplayVersion)
  $dir = Resolve-InstallDir $entries[0]
  foreach ($name in @('tr_studio.exe', 'tr_estimator.exe')) {
    if (-not (Test-Path -LiteralPath (Join-Path $dir $name))) { throw "STEP: $name tidak ada di $dir." }
  }
  Record 'biner-bersih' $dir
  $vi = (Get-Item -LiteralPath (Join-Path $dir 'tr_studio.exe')).VersionInfo
  Record 'versi-bersih' ("ProductVersion=" + $vi.ProductVersion + " FileVersion=" + $vi.FileVersion)
  if ($vi.ProductVersion -notlike "$ExpectedVersion*") { throw "STEP: versi $($vi.ProductVersion) != $ExpectedVersion." }
  $shortcuts = @(Find-Shortcuts)
  if ($shortcuts.Count -lt 1) { throw 'STEP: shortcut Titik Rancang tidak dibuat.' }
  Record 'shortcut-bersih' (($shortcuts | ForEach-Object { $_.FullName }) -join '; ')
  $after = Assert-SentinelIntact $hashes
  Record 'data-utuh-bersih' 'sentinel dan proyek utuh' 0 $after
}

function Scenario-Repair {
  $entries = @(Find-UninstallEntry)
  if ($entries.Count -ne 1) { throw 'STEP: prasyarat repair: aplikasi belum terpasang tunggal.' }
  $dir = Resolve-InstallDir $entries[0]
  $sidecar = Join-Path $dir 'tr_estimator.exe'
  if (-not (Test-Path -LiteralPath $sidecar)) { throw 'STEP: prasyarat repair: tr_estimator.exe tidak ada.' }
  $beforeHash = (Get-FileHash -LiteralPath $sidecar -Algorithm SHA256).Hash.ToLowerInvariant()
  Remove-Item -LiteralPath $sidecar -Force
  Record 'kerusakan-repair' ("hapus " + $sidecar)
  $hashes = Get-SentinelHashes
  $code = Invoke-Exe $InstallerPath '/S'
  Record 'install-repair' 'installer /S di atas instalasi lama' $code
  if ($code -ne 0) { throw "STEP: installer repair exit $code." }
  if (-not (Test-Path -LiteralPath $sidecar)) { throw 'STEP: sidecar tidak dipulihkan.' }
  $afterHash = (Get-FileHash -LiteralPath $sidecar -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($afterHash -ne $beforeHash) { throw 'STEP: hash sidecar setelah repair berbeda.' }
  Record 'biner-dipulihkan' $afterHash
  $afterEntries = @(Find-UninstallEntry)
  if ($afterEntries.Count -ne 1) { throw "STEP: entri uninstall ganda setelah repair: $($afterEntries.Count)." }
  Record 'registry-repair' 'tetap 1 entri'
  $after = Assert-SentinelIntact $hashes
  Record 'data-utuh-repair' 'sentinel dan proyek utuh' 0 $after
}

function Scenario-Uninstall {
  $entries = @(Find-UninstallEntry)
  if ($entries.Count -ne 1) { throw 'STEP: prasyarat uninstall: entri uninstall tidak tunggal.' }
  $entry = $entries[0]
  $dir = Resolve-InstallDir $entry
  $uninstaller = Join-Path $dir 'uninstall.exe'
  if (-not (Test-Path -LiteralPath $uninstaller) -and $entry.UninstallString) {
    $u = $entry.UninstallString.Trim()
    if ($u.StartsWith('"')) { $uninstaller = $u.Split('"')[1] } else { $uninstaller = ($u -split ' ')[0] }
  }
  if (-not (Test-Path -LiteralPath $uninstaller)) { throw "STEP: uninstaller tidak ditemukan ($uninstaller)." }
  $hashes = Get-SentinelHashes
  $code = Invoke-Exe $uninstaller '/S'
  Record 'uninstall' ("uninstaller /S: " + $uninstaller) $code
  if ($code -ne 0) { throw "STEP: uninstaller exit $code." }
  $gone = Wait-Until {
    (@(Find-UninstallEntry).Count -eq 0) -and (-not (Test-Path -LiteralPath $dir))
  } 90
  $afterEntries = @(Find-UninstallEntry)
  if ($afterEntries.Count -ne 0) { throw "STEP: entri uninstall tersisa $($afterEntries.Count)." }
  Record 'registry-terhapus' '0 entri'
  if (-not $gone -and (Test-Path -LiteralPath $dir)) {
    $left = @(Get-ChildItem -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue)
    Record 'direktori-instalasi' ("sisa " + $left.Count + " item") 1
    throw 'STEP: direktori instalasi tidak bersih setelah uninstall.'
  }
  Record 'direktori-instalasi' 'terhapus'
  $shortcuts = @(Find-Shortcuts)
  if ($shortcuts.Count -ne 0) { throw "STEP: $($shortcuts.Count) shortcut tersisa." }
  Record 'shortcut-terhapus' '0 shortcut'
  $after = Assert-SentinelIntact $hashes
  Record 'data-utuh-uninstall' 'sentinel dan proyek utuh setelah uninstall' 0 $after
}

function Write-Proof([string]$Verdict, [string]$ErrorText = '') {
  if (-not $script:proofDir) { return }
  New-Item -ItemType Directory -Force -Path $script:proofDir | Out-Null
  $installerHash = $null
  if ($InstallerPath -and (Test-Path -LiteralPath $InstallerPath)) {
    $installerHash = (Get-FileHash -LiteralPath $InstallerPath -Algorithm SHA256).Hash.ToLowerInvariant()
  }
  $proof = [ordered]@{
    scenario        = $Scenario
    verdict         = $Verdict
    error           = $ErrorText
    timestamp       = (Get-Date).ToUniversalTime().ToString('o')
    machine         = $env:COMPUTERNAME
    user            = $env:USERNAME
    os              = (Get-CimInstance Win32_OperatingSystem).Caption
    installer       = $InstallerPath
    installerSha256 = $installerHash
    expectedVersion = $ExpectedVersion
    steps           = @($script:steps)
  }
  $path = Join-Path $script:proofDir ("scenario-" + $Scenario + "-proof.json")
  $proof | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $path -Encoding UTF8
  Write-Output "BUKTI $path"
}

$exit = 0
try {
  Assert-TestMachine
  if (-not $InstallerPath) { throw 'INPUT: -InstallerPath wajib.' }
  if (-not (Test-Path -LiteralPath $InstallerPath)) { throw "INPUT: installer tidak ditemukan: $InstallerPath" }
  if (-not $script:proofDir) { $script:proofDir = Join-Path $SandboxRoot ('proof-' + (Get-Date -Format 'yyyyMMdd-HHmmss')) }
  switch ($Scenario) {
    'clean'     { Scenario-Clean }
    'repair'    { Scenario-Repair }
    'uninstall' { Scenario-Uninstall }
    'all'       { Scenario-Clean; Scenario-Repair; Scenario-Uninstall }
  }
  Write-Proof 'PASS'
  Write-Output 'SKENARIO PASS pada mesin uji (bukan PASS produk).'
} catch {
  $message = $_.Exception.Message
  Write-Output "GAGAL: $message"
  Write-Proof 'FAIL' $message
  if ($message -like 'GUARD:*') { $exit = 5 }
  elseif ($message -like 'INPUT:*') { $exit = 6 }
  else { $exit = 7 }
}
exit $exit
