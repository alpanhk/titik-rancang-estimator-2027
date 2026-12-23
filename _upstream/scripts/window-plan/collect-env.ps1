# Kolektor lingkungan WINDOW_PLAN: OS, WebView2, CPU/RAM/GPU, monitor + DPI, toolchain, HEAD.
# Hanya membaca; tidak mengubah perangkat, registri, atau berkas repo.
# Keluaran JSON UTF-8 tanpa BOM ke -OutFile. Bukan bukti uji GUI: hanya inventaris.
param(
    [Parameter(Mandatory = $true)][string]$OutFile,
    [string]$RepoRoot
)
$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) { throw 'Kolektor ini memerlukan Windows nyata.' }
if (-not $RepoRoot) { $RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path }

function Coba([scriptblock]$Aksi) {
    try { & $Aksi } catch { $null }
}
function VersiAlat([string]$Nama, [string[]]$Argumen) {
    $cmd = Get-Command $Nama -ErrorAction SilentlyContinue
    if (-not $cmd) { return $null }
    try { return ((& $Nama @Argumen 2>$null) -join ' ').Trim() } catch { return $null }
}
function Angka([int]$N) { return $N }

# ---------- OS, perangkat keras ----------
$os = Get-CimInstance Win32_OperatingSystem
$cs = Get-CimInstance Win32_ComputerSystem
$cpuCim = Get-CimInstance Win32_Processor | Select-Object -First 1
$cpuReg = Coba { (Get-ItemProperty 'HKLM:\HARDWARE\DESCRIPTION\System\CentralProcessor\0').ProcessorNameString }
$gpu = @(Get-CimInstance Win32_VideoController | ForEach-Object {
        [ordered]@{
            name              = $_.Name
            driverVersion     = $_.DriverVersion
            currentResolution = if ($_.CurrentHorizontalResolution) { "$($_.CurrentHorizontalResolution)x$($_.CurrentVerticalResolution)" } else { $null }
        }
    })

# ---------- DPI dan monitor ----------
$dpiType = $null
$dpiError = $null
try {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class WindowPlanDpi {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [DllImport("user32.dll")] public static extern uint GetDpiForSystem();
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromPoint(POINT pt, uint flags);
  [DllImport("shcore.dll")] public static extern int GetDpiForMonitor(IntPtr hmon, int dpiType, out uint dpiX, out uint dpiY);
}
'@
    $dpiType = [WindowPlanDpi]
} catch { $dpiError = $_.Exception.Message }

$systemDpi = $null
if ($dpiType) { $systemDpi = [WindowPlanDpi]::GetDpiForSystem() }
$appliedDpi = Coba { (Get-ItemProperty 'HKCU:\Control Panel\Desktop\WindowMetrics' -Name AppliedDPI -ErrorAction Stop).AppliedDPI }

Add-Type -AssemblyName System.Windows.Forms
$displays = @()
foreach ($s in [System.Windows.Forms.Screen]::AllScreens) {
    $dpi = $null
    $sumber = 'tidak tersedia'
    if ($dpiType) {
        try {
            $pt = New-Object WindowPlanDpi+POINT
            $pt.X = $s.Bounds.X + [int]($s.Bounds.Width / 2)
            $pt.Y = $s.Bounds.Y + [int]($s.Bounds.Height / 2)
            $hmon = [WindowPlanDpi]::MonitorFromPoint($pt, 2)
            $dx = [uint32]0; $dy = [uint32]0
            $hr = [WindowPlanDpi]::GetDpiForMonitor($hmon, 0, [ref]$dx, [ref]$dy)
            if ($hr -eq 0 -and $dx -gt 0) { $dpi = $dx; $sumber = 'GetDpiForMonitor' }
        } catch { }
    }
    if (-not $dpi -and $appliedDpi) { $dpi = [int]$appliedDpi; $sumber = 'registry AppliedDPI (sistem, bukan per-monitor)' }
    $displays += [ordered]@{
        device    = $s.DeviceName
        primary   = [bool]$s.Primary
        bounds    = [ordered]@{ x = $s.Bounds.X; y = $s.Bounds.Y; w = $s.Bounds.Width; h = $s.Bounds.Height }
        workArea  = [ordered]@{ x = $s.WorkingArea.X; y = $s.WorkingArea.Y; w = $s.WorkingArea.Width; h = $s.WorkingArea.Height }
        dpi       = $dpi
        scale     = if ($dpi) { [math]::Round($dpi / 96.0, 3) } else { $null }
        dpiSource = $sumber
    }
}

# ---------- WebView2 dan Edge ----------
$wvKey = 'Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
$wvVersions = @()
$wvRegistry = @()
foreach ($root in @('HKLM:\SOFTWARE\WOW6432Node', 'HKLM:\SOFTWARE', 'HKCU:\SOFTWARE')) {
    $path = Join-Path $root $wvKey
    if (Test-Path $path) {
        $item = Get-ItemProperty $path
        if ($item.pv) {
            $wvRegistry += [ordered]@{ path = $path; version = $item.pv; name = $item.name }
            $wvVersions += $item.pv
        }
    }
}
$wvFolder = 'C:\Program Files (x86)\Microsoft\EdgeWebView\Application'
$wvFolders = @()
if (Test-Path $wvFolder) {
    $wvFolders = @(Get-ChildItem $wvFolder -Directory | Where-Object { $_.Name -match '^\d+\.\d+\.\d+\.\d+$' } | ForEach-Object { $_.Name })
    $wvVersions += $wvFolders
}
$wvUnique = @($wvVersions | Where-Object { $_ } | Sort-Object -Unique)
$edgeFolder = 'C:\Program Files (x86)\Microsoft\Edge\Application'
$edgeVersions = @()
if (Test-Path $edgeFolder) {
    $edgeVersions = @(Get-ChildItem $edgeFolder -Directory | Where-Object { $_.Name -match '^\d+\.\d+\.\d+\.\d+$' } | ForEach-Object { $_.Name } | Sort-Object -Unique)
}

# ---------- repo & toolchain ----------
$head = Coba { (& git -C $RepoRoot rev-parse HEAD 2>$null) }
$branch = Coba { (& git -C $RepoRoot rev-parse --abbrev-ref HEAD 2>$null) }

$data = [ordered]@{
    schema      = 1
    task        = 'WINDOW_PLAN'
    collectedAt = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    os          = [ordered]@{
        caption      = $os.Caption
        version      = $os.Version
        build        = "$($os.BuildNumber)"
        architecture = $os.OSArchitecture
    }
    cpu         = [ordered]@{
        name    = if ($cpuReg) { $cpuReg } elseif ($cpuCim) { $cpuCim.Name } else { $null }
        cores   = if ($cpuCim) { Angka $cpuCim.NumberOfCores } else { $null }
        logical = if ($cpuCim) { Angka $cpuCim.NumberOfLogicalProcessors } else { $null }
    }
    ramGb       = if ($cs) { [math]::Round($cs.TotalPhysicalMemory / 1GB, 1) } else { $null }
    gpu         = $gpu
    displayCount = $displays.Count
    systemDpi   = $systemDpi
    appliedDpiRegistry = $appliedDpi
    displays    = $displays
    webView2    = [ordered]@{
        present  = ($wvUnique.Count -gt 0)
        versions = $wvUnique
        registry = $wvRegistry
        folders  = $wvFolders
    }
    edge        = [ordered]@{ versions = $edgeVersions }
    toolchain   = [ordered]@{
        rustc      = VersiAlat 'rustc' @('--version')
        cargo      = VersiAlat 'cargo' @('--version')
        node       = VersiAlat 'node' @('--version')
        npm        = VersiAlat 'npm' @('--version')
        git        = VersiAlat 'git' @('--version')
        powershell = $PSVersionTable.PSVersion.ToString()
    }
    repo        = [ordered]@{ head = $head; branch = $branch }
    capabilities = [ordered]@{
        multiMonitor = ($displays.Count -gt 1)
        webView2     = ($wvUnique.Count -gt 0)
        dpiProbe     = [bool]$dpiType
    }
    catatan     = @(
        'Data monitor berasal dari System.Windows.Forms.Screen; proses PowerShell bisa DPI-unaware sehingga batas dapat berupa piksel logis, bukan fisik.',
        'DPI per monitor diambil dari GetDpiForMonitor(96 = 100%); bila gagal dipakai AppliedDPI registri yang bersifat sistem.',
        'Satu monitor fisik pada mesin ini berarti skenario dua-monitor hanya dapat diuji sintetis lewat harness; bukan bukti GUI Windows nyata.'
    )
    dpiProbeError = $dpiError
}
$json = $data | ConvertTo-Json -Depth 10
$dir = Split-Path -Parent $OutFile
if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
[System.IO.File]::WriteAllText($OutFile, $json, (New-Object System.Text.UTF8Encoding($false)))
Write-Output ("OS: {0} build {1} {2}" -f $data.os.caption, $data.os.build, $data.os.architecture)
Write-Output ("CPU: {0} ({1} inti / {2} logis), RAM {3} GB" -f $data.cpu.name, $data.cpu.cores, $data.cpu.logical, $data.ramGb)
Write-Output ("Monitor: {0} (DPI sistem {1})" -f $displays.Count, $systemDpi)
foreach ($d in $displays) { Write-Output ("  {0} primary={1} bounds={2}x{3}@{4},{5} dpi={6} scale={7} ({8})" -f $d.device, $d.primary, $d.bounds.w, $d.bounds.h, $d.bounds.x, $d.bounds.y, $d.dpi, $d.scale, $d.dpiSource) }
Write-Output ("WebView2: {0}" -f ($(if ($wvUnique.Count) { $wvUnique -join ', ' } else { 'TIDAK ADA' })))
Write-Output ("Toolchain: rustc={0}; node={1}" -f $data.toolchain.rustc, $data.toolchain.node)
Write-Output ("HEAD: {0}" -f $head)
Write-Output ("Ditulis: {0}" -f $OutFile)
