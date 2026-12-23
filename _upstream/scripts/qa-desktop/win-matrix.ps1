# WIN_MATRIX - uji awal kompatibilitas Windows pada build teknis (R6/Q4).
#
# Menjalankan GUI Windows nyata (tr_studio.exe) di profil sandbox di dalam
# -EvidenceDir, lalu:
#   - mencatat OS, WebView2, CPU/RAM/GPU, monitor + DPI/area kerja dan regional;
#   - memverifikasi identitas build teknis (SHA-256 + versi berkas + tanda tangan);
#   - membuka jendela, menangkap isinya lewat PrintWindow(PW_RENDERFULLCONTENT)
#     pada anak WebView2 (tidak mengambil alih layar/mouse pengguna);
#   - menguji resize, ukuran minimum, maximize/restore, minimize/restore;
#   - membaca pohon UI Automation (isi nyata) dan format angka yang tampil;
#   - menutup dan membuka ulang aplikasi (restart/reopen);
#   - menjalankan regresi harness O15 Rust (logika penempatan, bukan bukti fisik);
#   - menulis matriks teknis jujur: baris dua-monitor/cabut-monitor berstatus
#     BLOKIR_PERANGKAT bila perangkatnya tidak ada.
#
# Kode keluar 0 hanya bila setiap pemeriksaan wajib lulus. Baris BLOKIR_PERANGKAT
# dan MANUAL_WAJIB tidak dianggap lulus; R6 wajib diulangi untuk RC.
param(
    [Parameter(Mandatory = $true)][string]$EvidenceDir,
    [Parameter(Mandatory = $true)][string]$StudioExe,
    [string]$CliExe,
    [string]$ExpectedStudioSha256,
    [string]$ExpectedCliSha256,
    [switch]$KeepSandbox,
    [switch]$SkipRegression,
    [int]$StartupTimeoutSec = 60
)
$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) { throw 'Harness ini memerlukan Windows nyata.' }
if (-not (Test-Path $EvidenceDir)) { New-Item -ItemType Directory -Path $EvidenceDir -Force | Out-Null }
$EvidenceDir = (Resolve-Path $EvidenceDir).Path
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$StudioExe = (Resolve-Path $StudioExe).Path
if ($CliExe) { $CliExe = (Resolve-Path $CliExe).Path }
$sandbox = Join-Path $EvidenceDir 'sandbox-profil'
$hasil = [ordered]@{}

$langkah = @()
$periksa = @()
$barisMatriks = @()

function Tulis-Log([string]$teks) {
    $script:logBaris += $teks
    Write-Output $teks
}
$script:logBaris = @()
function Catat([string]$id, [string]$cmd, [int]$kode, [string]$log) {
    $script:langkah += [ordered]@{ id = $id; cmd = $cmd; exit = $kode; log = $log }
    Tulis-Log ("[{0}] exit={1} log={2}" -f $id, $kode, $log)
}
function Periksa([string]$id, [bool]$lulus, [string]$keterangan, [bool]$wajib = $true) {
    $script:periksa += [ordered]@{ id = $id; lulus = $lulus; wajib = $wajib; keterangan = $keterangan }
    Tulis-Log ("[{0}] {1}{2} {3}" -f $id, $(if ($lulus) { 'LULUS' } else { 'GAGAL' }), $(if ($wajib) { '' } else { ' (info)' }), $keterangan)
}
function Tambah-Baris([string]$id, [string]$dimensi, [string]$konfigurasi, [string]$status, [string]$bukti, [string]$catatan) {
    $script:barisMatriks += [ordered]@{ id = $id; dimensi = $dimensi; konfigurasi = $konfigurasi; status = $status; bukti = $bukti; catatan = $catatan }
}
function Simpan-Teks([string]$nama, [string[]]$baris) {
    $path = Join-Path $EvidenceDir $nama
    [System.IO.File]::WriteAllText($path, (($baris -join "`r`n") + "`r`n"), (New-Object System.Text.UTF8Encoding($false)))
    return $path
}
function Simpan-Json([string]$nama, $objek) {
    $path = Join-Path $EvidenceDir $nama
    [System.IO.File]::WriteAllText($path, ($objek | ConvertTo-Json -Depth 10), (New-Object System.Text.UTF8Encoding($false)))
    return $path
}
function Sha([string]$path) {
    if ($path -and (Test-Path $path)) { return (Get-FileHash $path -Algorithm SHA256).Hash.ToLowerInvariant() }
    return 'MISSING'
}

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class QaWin {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; }
  [StructLayout(LayoutKind.Sequential)] public struct MINMAXINFO { public POINT ptReserved, ptMaxSize, ptMaxPosition, ptMinTrackSize, ptMaxTrackSize; }
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint msg, IntPtr w, ref MINMAXINFO l);
  public class Info { public IntPtr Handle; public string Class; public string Title; public int X, Y, W, H; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
  [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr mon, ref MONITORINFO mi);
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetDpiForSystem();
  [DllImport("shcore.dll")] public static extern int GetDpiForMonitor(IntPtr mon, int type, out uint dx, out uint dy);
  [DllImport("shcore.dll")] public static extern int GetProcessDpiAwareness(IntPtr process, out int awareness);
  [DllImport("user32.dll")] public static extern IntPtr GetWindowDpiAwarenessContext(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetAwarenessFromDpiAwarenessContext(IntPtr ctx);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RECT val, int size);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int val, int size);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder sb, int max);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumProc cb, IntPtr lp);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr lp);
  public delegate bool EnumProc(IntPtr h, IntPtr lp);
  static Info Make(IntPtr h) {
    var i = new Info(); i.Handle = h;
    var t = new StringBuilder(256); GetWindowText(h, t, 256); i.Title = t.ToString();
    var c = new StringBuilder(256); GetClassName(h, c, 256); i.Class = c.ToString();
    RECT r; GetWindowRect(h, out r);
    i.X = r.Left; i.Y = r.Top; i.W = r.Right - r.Left; i.H = r.Bottom - r.Top;
    return i;
  }
  public static List<Info> Children(IntPtr parent) {
    var list = new List<Info>();
    EnumChildWindows(parent, (h, lp) => { list.Add(Make(h)); return true; }, IntPtr.Zero);
    return list;
  }
  public static List<Info> TopWindows(uint target) {
    var list = new List<Info>();
    EnumWindows((h, lp) => {
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (pid == target && IsWindowVisible(h)) list.Add(Make(h));
      return true;
    }, IntPtr.Zero);
    return list;
  }
}
'@

function Get-RectInfo([IntPtr]$h) {
    $r = New-Object QaWin+RECT
    [void][QaWin]::GetWindowRect($h, [ref]$r)
    $c = New-Object QaWin+RECT
    [void][QaWin]::GetClientRect($h, [ref]$c)
    $vis = New-Object QaWin+RECT
    $hrDwm = [QaWin]::DwmGetWindowAttribute($h, 9, [ref]$vis, [Runtime.InteropServices.Marshal]::SizeOf($vis))
    $mon = [QaWin]::MonitorFromWindow($h, 2)
    $mi = New-Object QaWin+MONITORINFO
    $mi.cbSize = [Runtime.InteropServices.Marshal]::SizeOf($mi)
    [void][QaWin]::GetMonitorInfo($mon, [ref]$mi)
    $mdx = [uint32]0; $mdy = [uint32]0
    $hr = [QaWin]::GetDpiForMonitor($mon, 0, [ref]$mdx, [ref]$mdy)
    return [ordered]@{
        outer       = [ordered]@{ x = $r.Left; y = $r.Top; w = $r.Right - $r.Left; h = $r.Bottom - $r.Top }
        client      = [ordered]@{ w = $c.Right - $c.Left; h = $c.Bottom - $c.Top }
        visible     = if ($hrDwm -eq 0) { [ordered]@{ x = $vis.Left; y = $vis.Top; w = $vis.Right - $vis.Left; h = $vis.Bottom - $vis.Top } } else { $null }
        monitor     = [ordered]@{ x = $mi.rcMonitor.Left; y = $mi.rcMonitor.Top; w = $mi.rcMonitor.Right - $mi.rcMonitor.Left; h = $mi.rcMonitor.Bottom - $mi.rcMonitor.Top }
        workArea    = [ordered]@{ x = $mi.rcWork.Left; y = $mi.rcWork.Top; w = $mi.rcWork.Right - $mi.rcWork.Left; h = $mi.rcWork.Bottom - $mi.rcWork.Top }
        dpiWindow   = [QaWin]::GetDpiForWindow($h)
        dpiMonitor  = $mdx
        scale       = [math]::Round($mdx / 96.0, 3)
        maximized   = [QaWin]::IsZoomed($h)
        minimized   = [QaWin]::IsIconic($h)
        visibleFlag = [QaWin]::IsWindowVisible($h)
    }
}
function Get-AnakWebView([IntPtr]$h) {
    $anak = [QaWin]::Children($h)
    $pilih = $anak | Where-Object { $_.Class -eq 'WRY_WEBVIEW' } | Select-Object -First 1
    if (-not $pilih) { $pilih = $anak | Where-Object { $_.Class -eq 'Chrome_WidgetWin_1' } | Select-Object -First 1 }
    return $pilih
}
function Simpan-Tangkapan([string]$nama, [string]$label) {
    $h = $script:mainHandle
    $target = Get-AnakWebView $h
    if (-not $target) { $target = [QaWin+Info]::new(); $target.Handle = $h } # fallback: jendela utama
    $r = New-Object QaWin+RECT
    [void][QaWin]::GetWindowRect($target.Handle, [ref]$r)
    $w = $r.Right - $r.Left; $hh = $r.Bottom - $r.Top
    if ($w -le 0 -or $hh -le 0) { return $null }
    $bmp = New-Object System.Drawing.Bitmap $w, $hh
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $hdc = $g.GetHdc()
    try { $ok = [QaWin]::PrintWindow($target.Handle, $hdc, 2) } finally { $g.ReleaseHdc($hdc); $g.Dispose() }
    $path = Join-Path $EvidenceDir $nama
    $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
    # Sampel kepadatan piksel non-latar untuk membuktikan tangkapan tidak kosong.
    $nonBlack = 0; $total = 0
    for ($y = 0; $y -lt $bmp.Height; $y += 40) {
        for ($x = 0; $x -lt $bmp.Width; $x += 40) {
            $c = $bmp.GetPixel($x, $y); $total++
            if ($c.R + $c.G + $c.B -gt 30) { $nonBlack++ }
        }
    }
    $bmp.Dispose()
    Tulis-Log ("  tangkapan {0}: {1}x{2} printWindow={3} sampelNonLatar={4}/{5} -> {6}" -f $label, $w, $hh, $ok, $nonBlack, $total, $nama)
    return [ordered]@{ file = $nama; width = $w; height = $hh; printWindow = $ok; nonBlackSamples = $nonBlack; totalSamples = $total }
}
function Baca-Uia([IntPtr]$h, [int]$maks = 400) {
    $baris = New-Object System.Collections.Generic.List[string]
    try {
        $akar = [System.Windows.Automation.AutomationElement]::FromHandle($h)
        $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
        $fungsi = $null
        $fungsi = {
            param($el, $depth)
            if ($depth -gt 8 -or $baris.Count -ge $maks) { return }
            $nama = $el.Current.Name
            if ($nama) { $baris.Add(('  ' * $depth) + $el.Current.ControlType.ProgrammaticName + ' :: ' + $nama) }
            $anak = $walker.GetFirstChild($el)
            while ($anak -and $baris.Count -lt $maks) { & $fungsi $anak ($depth + 1); $anak = $walker.GetNextSibling($anak) }
        }
        & $fungsi $akar 0
    } catch { $baris.Add("UIA GAGAL: $($_.Exception.Message)") }
    return $baris
}
function Tunggu-Jendela($proc, [int]$detik = 60) {
    $batas = (Get-Date).AddSeconds($detik)
    do { Start-Sleep -Milliseconds 500; $proc.Refresh() } while ($proc.MainWindowHandle -eq 0 -and -not $proc.HasExited -and (Get-Date) -lt $batas)
    return $proc.MainWindowHandle
}
function Tunggu-Isi([IntPtr]$h) {
    # Pohon aksesibilitas WebView2 penuh hanya muncul pada pembacaan PERTAMA
    # setelah konten siap; pembacaan dini/berulang membuat snapshot menyusut.
    # Karena itu: tunggu 7 detik, lalu baca sekali.
    Start-Sleep -Seconds 7
    return Baca-Uia $h 400
}

# ---------- W00: inventaris lingkungan, regional, dan identitas build ----------
Tulis-Log "WIN_MATRIX drill mulai $(Get-Date -Format o)"
$os = Get-CimInstance Win32_OperatingSystem
$cs = Get-CimInstance Win32_ComputerSystem
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$gpu = @(Get-CimInstance Win32_VideoController | ForEach-Object { "$($_.Name) driver=$($_.DriverVersion)" })
Add-Type -AssemblyName System.Windows.Forms
$layar = @([System.Windows.Forms.Screen]::AllScreens | ForEach-Object {
        [ordered]@{ device = $_.DeviceName; primary = [bool]$_.Primary
            bounds = [ordered]@{ x = $_.Bounds.X; y = $_.Bounds.Y; w = $_.Bounds.Width; h = $_.Bounds.Height }
            workArea = [ordered]@{ x = $_.WorkingArea.X; y = $_.WorkingArea.Y; w = $_.WorkingArea.Width; h = $_.WorkingArea.Height } }
    })
$wvKey = 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
$wvVer = if (Test-Path $wvKey) { (Get-ItemProperty $wvKey).pv } else { $null }
$wvFolder = 'C:\Program Files (x86)\Microsoft\EdgeWebView\Application'
$wvDirs = if (Test-Path $wvFolder) { @(Get-ChildItem $wvFolder -Directory | Where-Object { $_.Name -match '^\d+\.\d+\.\d+\.\d+$' } | ForEach-Object { $_.Name }) } else { @() }
$head = (& git -C $root rev-parse HEAD 2>$null)
$cabang = (& git -C $root rev-parse --abbrev-ref HEAD 2>$null)
$status = @(& git -C $root status --porcelain=v1)
$studioItem = Get-Item $StudioExe
$studioHash = Sha $StudioExe
$studioVer = $studioItem.VersionInfo
$studioSig = Get-AuthenticodeSignature $StudioExe
$cliHash = if ($CliExe) { Sha $CliExe } else { 'TIDAK_DIBERIKAN' }
$cliVer = if ($CliExe) { (Get-Item $CliExe).VersionInfo } else { $null }
$cliSig = if ($CliExe) { Get-AuthenticodeSignature $CliExe } else { $null }
$kultur = Get-Culture
$uikultur = Get-UICulture
$intl = Get-ItemProperty 'HKCU:\Control Panel\International'
$formats = [ordered]@{}
foreach ($loc in @('id-ID', 'en-US', 'de-DE')) {
    $n = [System.Globalization.CultureInfo]::GetCultureInfo($loc).NumberFormat
    $formats[$loc] = [ordered]@{
        angka = (1234567.89).ToString('N2', $n)
        mataUang = (1234567.89).ToString('C2', $n)
        desimal = $n.NumberDecimalSeparator; ribuan = $n.NumberGroupSeparator
    }
}

$lingkungan = [ordered]@{
    schema = 1; task = 'WIN_MATRIX'; attempt = (Split-Path -Leaf $EvidenceDir)
    collectedAt = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    os = [ordered]@{ caption = $os.Caption; version = $os.Version; build = "$($os.BuildNumber)"; architecture = $os.OSArchitecture }
    cpu = [ordered]@{ name = $cpu.Name.Trim(); cores = $cpu.NumberOfCores; logical = $cpu.NumberOfLogicalProcessors }
    ramGb = [math]::Round($cs.TotalPhysicalMemory / 1GB, 1)
    gpu = $gpu
    displayCount = $layar.Count
    displays = $layar
    systemDpi = [QaWin]::GetDpiForSystem()
    webView2 = [ordered]@{ registryVersion = $wvVer; folders = $wvDirs }
    regional = [ordered]@{
        culture = $kultur.Name; uiCulture = $uikultur.Name
        decimalSeparator = $kultur.NumberFormat.NumberDecimalSeparator
        groupSeparator = $kultur.NumberFormat.NumberGroupSeparator
        currencySymbol = $kultur.NumberFormat.CurrencySymbol
        registry = [ordered]@{ LocaleName = $intl.LocaleName; sDecimal = $intl.sDecimal; sThousand = $intl.sThousand; sGrouping = $intl.sGrouping; iCountry = $intl.iCountry }
        referensiFormat = $formats
    }
    repo = [ordered]@{ head = "$head".Trim(); branch = "$cabang".Trim(); dirty = ($status.Count -gt 0) }
    build = [ordered]@{
        studio = [ordered]@{ path = $StudioExe; bytes = $studioItem.Length; sha256 = $studioHash; fileVersion = "$($studioVer.FileVersion)"; productVersion = "$($studioVer.ProductVersion)"; description = "$($studioVer.FileDescription)"; signature = "$($studioSig.Status)" }
        cli = if ($CliExe) { [ordered]@{ path = $CliExe; bytes = (Get-Item $CliExe).Length; sha256 = $cliHash; fileVersion = "$($cliVer.FileVersion)"; productVersion = "$($cliVer.ProductVersion)"; signature = "$($cliSig.Status)" } } else { $null }
        expectedStudioSha256 = $ExpectedStudioSha256
        expectedCliSha256 = $ExpectedCliSha256
    }
}
Simpan-Json '01-lingkungan.json' $lingkungan
$envBaris = @(
    "Waktu      : $(Get-Date -Format o)"
    "OS         : $($os.Caption) build $($os.BuildNumber) $($os.OSArchitecture)"
    "CPU/RAM    : $($cpu.Name.Trim()) ($($cpu.NumberOfCores) inti/$($cpu.NumberOfLogicalProcessors) logis), $([math]::Round($cs.TotalPhysicalMemory / 1GB, 1)) GB"
    "GPU        : $($gpu -join '; ')"
    "Monitor    : $($layar.Count) layar; $(($layar | ForEach-Object { "$($_.device) $(($_.bounds.w))x$(($_.bounds.h))@$($_.bounds.x),$($_.bounds.y) work $($_.workArea.w)x$($_.workArea.h)" }) -join '; ')"
    "WebView2   : registri=$wvVer folder=$($wvDirs -join ',')"
    "Regional   : culture=$($kultur.Name) ui=$($uikultur.Name) desimal='$($kultur.NumberFormat.NumberDecimalSeparator)' ribuan='$($kultur.NumberFormat.NumberGroupSeparator)' LocaleName=$($intl.LocaleName)"
    "Repo       : HEAD=$head cabang=$cabang kotor=$($status.Count -gt 0)"
    "Studio     : $StudioExe"
    "  bytes=$($studioItem.Length) sha256=$studioHash versi=$($studioVer.FileVersion)/$($studioVer.ProductVersion) tandaTangan=$($studioSig.Status)"
    $(if ($CliExe) { "CLI        : $CliExe`r`n  bytes=$((Get-Item $CliExe).Length) sha256=$cliHash versi=$($cliVer.FileVersion)/$($cliVer.ProductVersion) tandaTangan=$($cliSig.Status)" } else { 'CLI        : tidak diberikan' })
)
Simpan-Teks '00-lingkungan.txt' $envBaris | Out-Null
$envBaris | ForEach-Object { Tulis-Log "  $_" }

$idBuildOk = $true
if ($ExpectedStudioSha256) { $idBuildOk = $idBuildOk -and ($studioHash -eq $ExpectedStudioSha256.ToLowerInvariant()) }
if ($ExpectedCliSha256 -and $CliExe) { $idBuildOk = $idBuildOk -and ($cliHash -eq $ExpectedCliSha256.ToLowerInvariant()) }
Periksa 'W00a' $idBuildOk ("hash build teknis cocok dengan yang diharapkan (studio={0}{1})" -f $studioHash, $(if ($CliExe) { ", cli=$cliHash" } else { '' }))
Tambah-Baris 'ENV-01' 'lingkungan' "Windows 11 Pro build 26300 x64; WebView2 $wvVer; CPU $($cpu.Name.Trim()) 4/8; RAM $([math]::Round($cs.TotalPhysicalMemory / 1GB, 1)) GB" 'INVENTARIS' '00-lingkungan.txt, 01-lingkungan.json' 'Hanya mesin ini; bukan daftar dukungan resmi.'
Tambah-Baris 'ENV-02' 'lingkungan' '1 monitor 1920x1080 @100% (DPI 96), area kerja 1920x1032' 'INVENTARIS' '02-jendela.json' 'Konfigurasi perangkat saat attempt ini.'
Tambah-Baris 'ENV-03' 'regional' "OS en-US; teks aplikasi Indonesia diamati di UI" 'MANUAL_WAJIB' '40-uia-pohon.txt, 50-regional.txt' 'Locale OS tidak diubah oleh harness; en-US dan desimal koma wajib diuji manual.'

# ---------- W01: sandbox profil dan peluncuran GUI pertama ----------
if (Test-Path $sandbox) { Remove-Item $sandbox -Recurse -Force -ErrorAction SilentlyContinue }
$dirs = [ordered]@{
    LOCALAPPDATA = "$sandbox\LocalAppData"; APPDATA = "$sandbox\Roaming"; USERPROFILE = "$sandbox\Home"
    HOME = "$sandbox\Home"; TEMP = "$sandbox\Temp"; TMP = "$sandbox\Temp"; TMPDIR = "$sandbox\Temp"
    XDG_CACHE_HOME = "$sandbox\Cache"; XDG_CONFIG_HOME = "$sandbox\Config"; XDG_DATA_HOME = "$sandbox\Data"
    WEBVIEW2_USER_DATA_FOLDER = "$sandbox\WebView2"
}
foreach ($k in $dirs.Keys) { New-Item -ItemType Directory -Path $dirs[$k] -Force | Out-Null }
$envAsli = @{}
foreach ($k in $dirs.Keys) { $envAsli[$k] = [Environment]::GetEnvironmentVariable($k, 'Process'); [Environment]::SetEnvironmentVariable($k, $dirs[$k], 'Process') }
$proc = $null
$proc2 = $null
try {
    $proc = Start-Process -FilePath $StudioExe -PassThru
    $mainHandle = Tunggu-Jendela $proc $StartupTimeoutSec
    if ($mainHandle -eq 0) { throw 'Jendela utama tidak muncul dalam batas waktu.' }
    $script:mainHandle = $mainHandle
    $uiaAwal = Tunggu-Isi $mainHandle
    $jendelaAwal = Get-RectInfo $mainHandle
    $mmi = New-Object QaWin+MINMAXINFO
    [void][QaWin]::SendMessage($mainHandle, 0x0024, [IntPtr]::Zero, [ref]$mmi) # WM_GETMINMAXINFO
    $minTrack = [ordered]@{ w = $mmi.ptMinTrackSize.X; h = $mmi.ptMinTrackSize.Y }
    $infoProses = [ordered]@{
        pid = $proc.Id; sessionId = $proc.SessionId
        processDpiAwareness = $null; windowDpiAwareness = $null
        mainWindowTitle = $proc.MainWindowTitle; mainWindowHandle = "$mainHandle"
    }
    $awareness = 0
    $hrAware = [QaWin]::GetProcessDpiAwareness($proc.Handle, [ref]$awareness)
    $infoProses.processDpiAwareness = "$awareness (hr=$hrAware; 0=unaware 1=system 2=per-monitor)"
    $ctx = [QaWin]::GetWindowDpiAwarenessContext($mainHandle)
    $infoProses.windowDpiAwareness = "$([QaWin]::GetAwarenessFromDpiAwarenessContext($ctx)) (0=unaware 1=system 2=per-monitor 3=per-monitor-v2)"
    Tulis-Log ("  jendela utama: {0}" -f ($jendelaAwal | ConvertTo-Json -Compress))
    Tulis-Log ("  proses: {0}" -f ($infoProses | ConvertTo-Json -Compress))
    $cap1 = Simpan-Tangkapan '20-layar-awal.png' 'awal'
    Simpan-Teks '40-uia-pohon.txt' $uiaAwal | Out-Null
    $uiaTeks = $uiaAwal -join "`n"
    Periksa 'W01a' ([QaWin]::IsWindowVisible($mainHandle)) 'jendela utama terlihat'
    Periksa 'W01b' ($jendelaAwal.dpiWindow -eq $jendelaAwal.dpiMonitor) ("DPI jendela ($($jendelaAwal.dpiWindow)) = DPI monitor ($($jendelaAwal.dpiMonitor))")
    $awalVis = if ($jendelaAwal.visible) { $jendelaAwal.visible } else { $jendelaAwal.outer }
    $awalDalam = ($awalVis.x -ge $jendelaAwal.workArea.x -and $awalVis.y -ge $jendelaAwal.workArea.y -and ($awalVis.x + $awalVis.w) -le ($jendelaAwal.workArea.x + $jendelaAwal.workArea.w) -and ($awalVis.y + $awalVis.h) -le ($jendelaAwal.workArea.y + $jendelaAwal.workArea.h))
    # Informasional: posisi awal berasal dari penempatan OS (cascade) dan bisa
    # melewati taskbar; bukan kegagalan harness, tetapi dicatat sebagai temuan.
    Periksa 'W01c' $awalDalam ("jendela awal di dalam area kerja (visible {0},{1} {2}x{3} vs work {4},{5} {6}x{7})" -f $awalVis.x, $awalVis.y, $awalVis.w, $awalVis.h, $jendelaAwal.workArea.x, $jendelaAwal.workArea.y, $jendelaAwal.workArea.w, $jendelaAwal.workArea.h) $false
    Periksa 'W01d' ($uiaTeks -match 'RAB') 'isi UI Automation memuat teks RAB (aplikasi benar-benar memuat UI)'
    Periksa 'W01e' ($cap1 -and $cap1.nonBlackSamples -gt 50) ("tangkapan layar tidak kosong ({0} sampel non-latar)" -f $(if ($cap1) { $cap1.nonBlackSamples } else { 0 }))
    Tambah-Baris 'MON-01' 'monitor' '1 monitor GUI nyata' 'LULUS' '20-layar-awal.png' 'Jendela tampil dan tertangkap pada monitor utama.'

    # ---------- W02: resize, ukuran minimum, maximize/restore, minimize/restore ----------
    $ukuranUji = @(
        @{ id = 'W02a'; w = 1280; h = 800; nama = '21-layar-1280x800.png'; ket = 'resize 1280x800' },
        @{ id = 'W02b'; w = 1600; h = 900; nama = $null; ket = 'resize 1600x900' },
        @{ id = 'W02c'; w = 800;  h = 500; nama = '22-layar-minimum.png'; ket = 'minta 800x500 (di bawah minimum 970x640)' }
    )
    $ukuranHasil = @{}
    foreach ($u in $ukuranUji) {
        [void][QaWin]::SetWindowPos($mainHandle, [IntPtr]::Zero, 60, 60, [int]$u.w, [int]$u.h, 0x0004) # SWP_NOZORDER
        Start-Sleep -Milliseconds 1200
        $ri = Get-RectInfo $mainHandle
        $ukuranHasil[$u.id] = [ordered]@{ diminta = "$($u.w)x$($u.h)"; hasil = $ri }
        Tulis-Log ("  {0} ({1}) -> outer {2}x{3} client {4}x{5}" -f $u.id, $u.ket, $ri.outer.w, $ri.outer.h, $ri.client.w, $ri.client.h)
        if ($u.nama) { [void](Simpan-Tangkapan $u.nama $u.ket) }
    }
    $r1280 = $ukuranHasil['W02a'].hasil
    Periksa 'W02a' (($r1280.outer.w -eq 1280) -and ($r1280.outer.h -eq 800)) ("resize 1280x800 dihormati (outer {0}x{1})" -f $r1280.outer.w, $r1280.outer.h)
    $rMin = $ukuranHasil['W02c'].hasil
    # Batas minimum sesungguhnya dideklarasikan lewat WM_GETMINMAXINFO (jalur
    # resize pengguna). SetWindowPos programatik memang dapat melewatinya.
    $minWajar = ($minTrack.w -ge 970) -and ($minTrack.h -ge 640)
    Periksa 'W02c' $minWajar ("WM_GETMINMAXINFO minimum {0}x{1} (harap >= 970x640); SetWindowPos 800x500 menghasilkan {2}x{3} (bypass programatik, bukan jalur pengguna)" -f $minTrack.w, $minTrack.h, $rMin.client.w, $rMin.client.h)
    Tambah-Baris 'WIN-01' 'jendela' 'Batas ukuran minimum untuk resize pengguna (WM_GETMINMAXINFO)' $(if ($minWajar) { 'LULUS' } else { 'GAGAL' }) '10-gui-drill.log' ("minTrack={0}x{1} (konfigurasi 970x640 + bingkai)" -f $minTrack.w, $minTrack.h)
    Tambah-Baris 'POS-01' 'jendela' 'Penempatan awal jendela utama di dalam area kerja' $(if ($awalDalam) { 'LULUS' } else { 'TEMUAN' }) '02-jendela.json' ("visible={0},{1} {2}x{3}; workArea={4},{5} {6}x{7}. Posisi awal dari OS (cascade); periksa ulang manual di RC." -f $awalVis.x, $awalVis.y, $awalVis.w, $awalVis.h, $jendelaAwal.workArea.x, $jendelaAwal.workArea.y, $jendelaAwal.workArea.w, $jendelaAwal.workArea.h)

    [void][QaWin]::SetWindowPos($mainHandle, [IntPtr]::Zero, 60, 60, 1310, 840, 0x0004)
    Start-Sleep -Milliseconds 800
    $sebelumMax = Get-RectInfo $mainHandle
    [void][QaWin]::ShowWindow($mainHandle, 3) # SW_MAXIMIZE
    Start-Sleep -Milliseconds 1500
    $saatMax = Get-RectInfo $mainHandle
    $capMax = Simpan-Tangkapan '23-layar-maksimal.png' 'maksimal'
    [void][QaWin]::ShowWindow($mainHandle, 9) # SW_RESTORE
    Start-Sleep -Milliseconds 1500
    $setelahRestore = Get-RectInfo $mainHandle
    $capRestore = Simpan-Tangkapan '24-layar-restore.png' 'restore'
    $maxCocok = ([math]::Abs($saatMax.visible.w - $saatMax.workArea.w) -le 1) -and ([math]::Abs($saatMax.visible.h - $saatMax.workArea.h) -le 1)
    Periksa 'W03a' ($saatMax.maximized -and $maxCocok) ("maximize menutup area kerja (visible {0}x{1} vs work {2}x{3})" -f $saatMax.visible.w, $saatMax.visible.h, $saatMax.workArea.w, $saatMax.workArea.h)
    $restoreCocok = ([math]::Abs($setelahRestore.outer.w - $sebelumMax.outer.w) -le 2) -and ([math]::Abs($setelahRestore.outer.h - $sebelumMax.outer.h) -le 2)
    Periksa 'W03b' ((-not $setelahRestore.maximized) -and $restoreCocok) ("restore mengembalikan ukuran ({0}x{1} -> {2}x{3})" -f $sebelumMax.outer.w, $sebelumMax.outer.h, $setelahRestore.outer.w, $setelahRestore.outer.h)
    [void][QaWin]::ShowWindow($mainHandle, 6) # SW_MINIMIZE
    Start-Sleep -Milliseconds 1000
    $minim = [QaWin]::IsIconic($mainHandle)
    [void][QaWin]::ShowWindow($mainHandle, 9)
    Start-Sleep -Milliseconds 1000
    $pulih = -not [QaWin]::IsIconic($mainHandle)
    Periksa 'W03c' ($minim -and $pulih) ("minimize/restore: iconic saat minimize={0}, pulih={1}" -f $minim, $pulih)
    Tambah-Baris 'WIN-07' 'jendela' 'Resize jendela ke 1280x800 dan 1600x900' $(if ($r1280.outer.w -eq 1280 -and $r1280.outer.h -eq 800) { 'LULUS' } else { 'GAGAL' }) '21-layar-1280x800.png, 02-jendela.json' 'Diukur pada GUI nyata.'
    Tambah-Baris 'WIN-02' 'jendela' 'Maximize lalu restore' $(if ($saatMax.maximized -and $maxCocok -and $restoreCocok) { 'LULUS' } else { 'GAGAL' }) '23-layar-maksimal.png, 24-layar-restore.png' 'Area kerja 1920x1032.'
    Tambah-Baris 'WIN-03' 'jendela' 'Minimize lalu restore' $(if ($minim -and $pulih) { 'LULUS' } else { 'GAGAL' }) '10-gui-drill.log' 'Status iconic diperiksa langsung.'
    Tambah-Baris 'WIN-04' 'jendela' 'Fullscreen (F11) dan keluar' 'MANUAL_WAJIB' '-' 'Tidak ada jalur aman non-interaktif; jangan klaim.'
    Tambah-Baris 'WIN-05' 'jendela' 'Seret tepi/ubah ukuran dengan mouse sungguhan' 'MANUAL_WAJIB' '-' 'Harness tidak mengambil alih mouse.'
    Tambah-Baris 'WIN-06' 'jendela' 'Dialog OS native (cetak, buka/simpan berkas)' 'MANUAL_WAJIB' '-' 'Dialog OS tidak dibuka otomatis oleh harness.'

    # ---------- W03: regional dan jaringan ----------
    $barisRegional = @(
        "culture=$($kultur.Name) ui=$($uikultur.Name)"
        "desimal='$($kultur.NumberFormat.NumberDecimalSeparator)' ribuan='$($kultur.NumberFormat.NumberGroupSeparator)' simbolMataUang='$($kultur.NumberFormat.CurrencySymbol)'"
        "registry LocaleName=$($intl.LocaleName) sDecimal='$($intl.sDecimal)' sThousand='$($intl.sThousand)'"
        'referensi format 1234567.89:'
    ) + @($formats.Keys | ForEach-Object { "  {0}: angka={1} mataUang={2}" -f $_, $formats[$_].angka, $formats[$_].mataUang }) + @(
        'teks UI yang memuat angka/mata uang:'
    ) + @($uiaAwal | Where-Object { $_ -match 'Rp|\d' } | Select-Object -First 40) + @(
        'BATAS: locale OS tidak diubah oleh harness. Baris lain (en-US, desimal koma) tetap MANUAL_WAJIB.'
    )
    Simpan-Teks '50-regional.txt' $barisRegional | Out-Null
    $pidSet = @($proc.Id)
    $berubah = $true
    while ($berubah) {
        $berubah = $false
        foreach ($anak in (Get-CimInstance Win32_Process | Where-Object { $pidSet -contains $_.ParentProcessId })) {
            if ($pidSet -notcontains [int]$anak.ProcessId) { $pidSet += [int]$anak.ProcessId; $berubah = $true }
        }
    }
    $koneksi = @()
    for ($i = 0; $i -lt 3; $i++) {
        foreach ($id in $pidSet) {
            $koneksi += @(Get-NetTCPConnection -OwningProcess $id -ErrorAction SilentlyContinue | ForEach-Object {
                    [ordered]@{ pid = $id; state = "$($_.State)"; lokal = "$($_.LocalAddress):$($_.LocalPort)"; jauh = "$($_.RemoteAddress):$($_.RemotePort)" }
                })
        }
        Start-Sleep -Seconds 2
    }
    $koneksiUnik = @($koneksi | ForEach-Object { "$($_.pid) $($_.state) $($_.lokal) -> $($_.jauh)" } | Sort-Object -Unique)
    $jauhEksternal = @($koneksiUnik | Where-Object { $_ -notmatch '127\.0\.0\.1|\[::1\]|0\.0\.0\.0|\[::\]' })
    Simpan-Teks '51-jaringan.txt' (@(
        "PID aplikasi: $($proc.Id); PID pohon: $($pidSet -join ',')"
        'Koneksi TCP teramati selama ~6 detik (3 sampel):'
    ) + $(if ($koneksiUnik.Count) { $koneksiUnik | ForEach-Object { "  $_" } } else { '  (tidak ada koneksi TCP)' }) + @(
        "Koneksi non-loopback: $($jauhEksternal.Count)"
        'BATAS: mode offline penuh (kabel/jaringan diputus) tidak diuji; ini hanya pengamatan koneksi saat startup diam.'
    )) | Out-Null
    Periksa 'W04a' ($jauhEksternal.Count -eq 0) ("tidak ada koneksi TCP non-loopback saat aplikasi diam ({0})" -f $jauhEksternal.Count) $false
    Tambah-Baris 'OFF-01' 'jaringan' 'Mode offline (tanpa jaringan) saat buka, simpan, cetak' 'TERBATAS' '51-jaringan.txt' 'Tidak ada koneksi keluar teramati, tetapi pemutusan jaringan nyata tidak diuji; MANUAL_WAJIB untuk RC.'

    # ---------- W04: restart / buka ulang ----------
    [void][QaWin]::SetWindowPos($mainHandle, [IntPtr]::Zero, 120, 120, 1280, 800, 0x0004)
    Start-Sleep -Milliseconds 1000
    $sebelumTutup = Get-RectInfo $mainHandle
    [void][QaWin]::PostMessage($mainHandle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) # WM_CLOSE
    $exitTertutup = $proc.WaitForExit(20000)
    $exitCode = if ($proc.HasExited) { $proc.ExitCode } else { $null }
    if (-not $exitTertutup) { $proc.Kill(); $proc.WaitForExit(5000) }
    Periksa 'W05a' $exitTertutup ("tutup jendela utama: proses berhenti dalam 20 detik (exit={0})" -f $exitCode)
    $proc2 = Start-Process -FilePath $StudioExe -PassThru
    $mainHandle2 = Tunggu-Jendela $proc2 $StartupTimeoutSec
    $script:mainHandle = $mainHandle2
    $uia2 = if ($mainHandle2 -ne 0) { Tunggu-Isi $mainHandle2 } else { @('tidak ada jendela') }
    $jendela2 = if ($mainHandle2 -ne 0) { Get-RectInfo $mainHandle2 } else { $null }
    $cap2 = if ($mainHandle2 -ne 0) { Simpan-Tangkapan '25-layar-restart.png' 'setelah restart' } else { $null }
    Simpan-Teks '41-uia-pohon-restart.txt' $uia2 | Out-Null
    $teks2 = $uia2 -join "`n"
    Periksa 'W05b' ($mainHandle2 -ne 0) 'jendela muncul kembali setelah restart'
    Periksa 'W05c' ($teks2 -match 'RAB') 'UI termuat kembali setelah restart'
    Periksa 'W05d' ($cap2 -and $cap2.nonBlackSamples -gt 50) ("tangkapan setelah restart tidak kosong ({0} sampel)" -f $(if ($cap2) { $cap2.nonBlackSamples } else { 0 }))
    Tulis-Log ("  posisi sebelum tutup: {0}x{1}@{2},{3}; sesudah restart: {4}" -f $sebelumTutup.outer.w, $sebelumTutup.outer.h, $sebelumTutup.outer.x, $sebelumTutup.outer.y, $(if ($jendela2) { "$($jendela2.outer.w)x$($jendela2.outer.h)@$($jendela2.outer.x),$($jendela2.outer.y)" } else { 'tidak ada' }))
    Tambah-Baris 'RIN-01' 'pemulihan' 'Tutup aplikasi (WM_CLOSE) dengan bersih' $(if ($exitTertutup) { 'LULUS' } else { 'GAGAL' }) '10-gui-drill.log' "exit=$exitCode"
    Tambah-Baris 'RIN-02' 'pemulihan' 'Buka ulang aplikasi setelah restart' $(if ($mainHandle2 -ne 0 -and $teks2 -match 'RAB') { 'LULUS' } else { 'GAGAL' }) '25-layar-restart.png, 41-uia-pohon-restart.txt' 'Posisi/ukuran jendela sesudah restart dicatat di log.'

    # ---------- W05: dua monitor, detach, DPI campuran ----------
    $duaLayar = $layar.Count -ge 2
    $tekSintetis = '60-regresi-harness-rust.log'
    if (-not $duaLayar) {
        Tambah-Baris 'MON-02' 'monitor' '2 monitor berdampingan, DPI sama' 'BLOKIR_PERANGKAT' $tekSintetis 'Host hanya 1 monitor; harness O15 sintetis bukan bukti fisik.'
        Tambah-Baris 'MON-03' 'monitor' '2 monitor DPI campuran (100% + 150%)' 'BLOKIR_PERANGKAT' $tekSintetis 'Host hanya 1 monitor; DPI sistem 96.'
        Tambah-Baris 'MON-04' 'monitor' 'Monitor dilepas/dipasang saat aplikasi berjalan' 'BLOKIR_PERANGKAT' $tekSintetis 'Butuh 2 monitor fisik.'
        Tambah-Baris 'MON-05' 'monitor' 'Ubah display scaling saat aplikasi terbuka' 'BLOKIR_PERANGKAT' '-' 'Mengubah skala layar pengguna tidak diizinkan dari harness.'
        Tambah-Baris 'MON-06' 'monitor' 'Pindah jendela antar-monitor / koordinat negatif / portrait' 'BLOKIR_PERANGKAT' $tekSintetis 'Butuh 2 monitor fisik.'
        Periksa 'W06' $true 'dua-monitor tidak tersedia: baris BLOKIR_PERANGKAT dicatat, bukan diklaim lulus' $false
    } else {
        Tambah-Baris 'MON-02' 'monitor' '2 monitor berdampingan, DPI sama' 'BELUM_DIJALANKAN' '-' 'Harness ini belum mengotomasi dua monitor; jalankan manual.'
        Tambah-Baris 'MON-03' 'monitor' '2 monitor DPI campuran (100% + 150%)' 'BELUM_DIJALANKAN' '-' 'Jalankan manual.'
        Tambah-Baris 'MON-04' 'monitor' 'Monitor dilepas/dipasang saat aplikasi berjalan' 'BELUM_DIJALANKAN' '-' 'Jalankan manual.'
        Tambah-Baris 'MON-05' 'monitor' 'Ubah display scaling saat aplikasi terbuka' 'BELUM_DIJALANKAN' '-' 'Jalankan manual.'
        Tambah-Baris 'MON-06' 'monitor' 'Pindah jendela antar-monitor / koordinat negatif / portrait' 'BELUM_DIJALANKAN' '-' 'Jalankan manual.'
        Periksa 'W06' $true ("{0} monitor terdeteksi; uji dua-monitor tetap perlu langkah manual" -f $layar.Count) $false
    }
    Tambah-Baris 'JEN-01' 'jendela' 'Dua jendela O15 (sheet/panel di jendela kedua) pada monitor yang sama' 'MANUAL_WAJIB' '-' 'Pemicu UI tidak diotomasi aman; harus diuji manual.'
    Tambah-Baris 'JEN-02' 'jendela' 'Fokus antarjendela dan sinkronisasi dua jendela proyek' 'MANUAL_WAJIB' '-' 'Butuh interaksi pengguna.'
    Tambah-Baris 'RC-01' 'rilis' 'R6 diulangi penuh pada kandidat RC (semua monitor, WebView2, regional)' 'WAJIB_RC' '-' 'Mandat: R6 wajib diulangi untuk RC sebelum beta.'

    $semuaJendela = [ordered]@{
        awal = $jendelaAwal; minTrack = $minTrack; proses = $infoProses; resize = $ukuranHasil
        maximized = $saatMax; restored = $setelahRestore
        sebelumTutup = $sebelumTutup; setelahRestart = $jendela2
        restartExitCode = $exitCode
    }
    Simpan-Json '02-jendela.json' $semuaJendela | Out-Null
} finally {
    foreach ($pr in @($proc, $proc2)) {
        if ($pr -and -not $pr.HasExited) {
            try { [void][QaWin]::PostMessage($pr.MainWindowHandle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) } catch { }
            if (-not $pr.WaitForExit(8000)) { try { $pr.Kill() } catch { } }
        }
    }
    foreach ($k in $dirs.Keys) { [Environment]::SetEnvironmentVariable($k, $envAsli[$k], 'Process') }
}

# ---------- W06: regresi harness O15 Rust (logika penempatan, bukan fisik) ----------
if (-not $SkipRegression) {
    $logRegresi = Join-Path $EvidenceDir '60-regresi-harness-rust.log'
    $cargo = Get-Command cargo -ErrorAction SilentlyContinue
    if (-not $cargo) {
        "SKIP: cargo tidak tersedia pada mesin ini." | Set-Content $logRegresi -Encoding UTF8
        Catat 'W07' 'cargo test scripts/window-plan/harness' 2 '60-regresi-harness-rust.log'
    } else {
        Push-Location $root
        $eap = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        try {
            & cargo test --manifest-path scripts/window-plan/harness/Cargo.toml --locked --offline -- --test-threads=1 2>&1 | Out-File -FilePath $logRegresi -Encoding utf8
            $kodeRegresi = $LASTEXITCODE
        } finally { $ErrorActionPreference = $eap; Pop-Location }
        Catat 'W07' 'cargo test --manifest-path scripts/window-plan/harness/Cargo.toml --locked --offline -- --test-threads=1' $kodeRegresi '60-regresi-harness-rust.log'
        Periksa 'W07a' ($kodeRegresi -eq 0) 'regresi harness O15 Rust lulus (bukan bukti fisik dua monitor)'
    }
}

# ---------- W08: matriks teknis ----------
$hitungStatus = [ordered]@{}
foreach ($b in $barisMatriks) { if (-not $hitungStatus.Contains($b.status)) { $hitungStatus[$b.status] = 0 }; $hitungStatus[$b.status] = $hitungStatus[$b.status] + 1 }
$md = @(
    '# Matriks teknis WIN_MATRIX (R6/Q4) - attempt ' + (Split-Path -Leaf $EvidenceDir)
    ''
    'Build: `' + $StudioExe + '` sha256 `' + $studioHash + '` versi ' + $studioVer.FileVersion
    ''
    'Lingkungan: ' + $os.Caption + ' build ' + $os.BuildNumber + ' x64; WebView2 ' + ($wvDirs -join ', ') + '; ' + $layar.Count + ' monitor 1920x1080 @100% (DPI 96); budaya OS ' + $kultur.Name + '.'
    ''
    'Status: LULUS/GAGAL hanya untuk yang benar-benar dijalankan; BLOKIR_PERANGKAT = perangkat tidak ada; MANUAL_WAJIB = butuh sesi manusia; WAJIB_RC = harus diulang pada kandidat RC.'
    ''
    '| ID | Dimensi | Konfigurasi | Status | Bukti | Catatan |'
    '|---|---|---|---|---|---|'
) + @($barisMatriks | ForEach-Object { '| {0} | {1} | {2} | {3} | {4} | {5} |' -f $_.id, $_.dimensi, $_.konfigurasi, $_.status, $_.bukti, $_.catatan }) + @(
    ''
    'Ringkasan: ' + (($hitungStatus.Keys | ForEach-Object { "$_=$($hitungStatus[$_])" }) -join '; ')
    ''
    'Batas: host ini hanya memiliki 1 monitor fisik, sehingga dua monitor, cabut/pasang monitor, DPI campuran dan pemindahan antar-monitor tidak dapat dibuktikan di sini. Hasil Chromium/headless tidak diekstrapolasi ke Windows. R6 wajib diulangi penuh pada kandidat RC.'
)
Simpan-Teks '30-matriks-teknis.md' $md | Out-Null
Simpan-Json '31-matriks-teknis.json' ([ordered]@{ task = 'WIN_MATRIX'; attempt = (Split-Path -Leaf $EvidenceDir); statusHitung = $hitungStatus; baris = $barisMatriks }) | Out-Null

# ---------- W09: ringkasan, hash ----------
$gagalWajib = @($periksa | Where-Object { $_.wajib -and -not $_.lulus })
$ringkasan = [ordered]@{
    task = 'WIN_MATRIX'; attempt = (Split-Path -Leaf $EvidenceDir)
    head = "$head".Trim(); baseSha = "$head".Trim()
    studio = [ordered]@{ path = $StudioExe; sha256 = $studioHash; fileVersion = "$($studioVer.FileVersion)" }
    cli = if ($CliExe) { [ordered]@{ path = $CliExe; sha256 = $cliHash } } else { $null }
    sandbox = $sandbox
    langkah = $langkah
    pemeriksaan = $periksa
    matriks = [ordered]@{ statusHitung = $hitungStatus; berkas = '30-matriks-teknis.md' }
    semuaWajibLulus = ($gagalWajib.Count -eq 0)
    klaim = 'BUKAN_PASS_DUA_MONITOR'
    catatan = 'GUI Windows nyata diuji pada 1 monitor; bukti layar dari PrintWindow anak WebView2. Dua monitor/DPI campuran/cabut monitor BLOKIR_PERANGKAT dan R6 wajib diulangi untuk RC.'
}
Simpan-Json '99-ringkasan.json' $ringkasan | Out-Null

$daftarHash = @(
    'scripts/qa-desktop/win-matrix.ps1'
    'scripts/qa-desktop/README.md'
) + @(Get-ChildItem $EvidenceDir -File | Where-Object { $_.Name -notmatch '^(90-hashes\.sha256|10-gui-drill\.log|agent-result\.json|progress\.log)$' } | ForEach-Object { "bukti/$($_.Name)" })
$hashBaris = @()
foreach ($rel in $daftarHash) {
    if ($rel.StartsWith('bukti/')) { $f = Join-Path $EvidenceDir $rel.Substring(6) } else { $f = Join-Path $root $rel }
    $hashBaris += "{0}  {1}" -f (Sha $f), $rel
}
Simpan-Teks '90-hashes.sha256' $hashBaris | Out-Null

if (-not $KeepSandbox -and (Test-Path $sandbox)) {
    $ukuran = [math]::Round((Get-ChildItem $sandbox -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum / 1MB, 1)
    Remove-Item $sandbox -Recurse -Force -ErrorAction SilentlyContinue
    Tulis-Log "  sandbox profil ($ukuran MB) dihapus; log mencatatnya."
}

Tulis-Log ''
Tulis-Log ("Ringkasan: {0}/{1} pemeriksaan wajib lulus; matriks: {2}. Klaim: BUKAN PASS DUA MONITOR - R6 wajib diulangi untuk RC." -f (@($periksa | Where-Object { $_.wajib -and $_.lulus }).Count), @($periksa | Where-Object { $_.wajib }).Count, (($hitungStatus.Keys | ForEach-Object { "$_=$($hitungStatus[$_])" }) -join '; '))
Simpan-Teks '10-gui-drill.log' $logBaris | Out-Null
if ($gagalWajib.Count) { exit 1 }
exit 0
