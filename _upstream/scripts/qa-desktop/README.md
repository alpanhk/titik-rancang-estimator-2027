# QA-DESKTOP - matriks Windows native (R6/Q4)

Harness GUI Windows nyata untuk build teknis desktop (`tr_studio.exe`). Menghasilkan
matriks teknis dan bukti layar tanpa mengambil alih mouse/layar pengguna.

## Shell dan arsip

- Shell desktop kanonis: `app/studio/src-tauri` (`tr_studio`). Harness ini menguji
  EXE kanonis itu; kontrak shell historis `app/next/src-tauri` dipisahkan tanpa
  perubahan assertion di `app/next/tests/desktop-contract-historical.test.mjs`
  dan `app/next/tests/excel-save-pick-historical.test.mjs`.
- Kebutuhan 11 arsip R2 (bukti native/QA privat `koordinasi/`) dipetakan di
  `app/next/tests/r2/ARSIP-KEBUTUHAN.md` + `arsip-kebutuhan.json`, dijaga
  `app/next/tests/r2/p2-000-arsip-kebutuhan.test.ts`.
- Harness ini **tidak membuka** arsip privat maupun jalur eksternal: inputnya hanya
  `-StudioExe`/`-CliExe` (dan hash opsional) yang diberikan pengguna.

## Menjalankan

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/qa-desktop/win-matrix.ps1 `
  -EvidenceDir 'E:\...\evidence\WIN_MATRIX\<attempt>' `
  -StudioExe 'C:\...\tr_studio.exe' `
  -CliExe 'C:\...\tr_estimator.exe' `
  -ExpectedStudioSha256 '<hash>' -ExpectedCliSha256 '<hash>'
```

Prasyarat: Windows 10/11 x64, PowerShell 5.1+, WebView2, dan (opsional) Cargo untuk
regresi harness O15. Opsi: `-SkipRegression`, `-KeepSandbox`, `-StartupTimeoutSec`.

## Yang diuji

| Tahap | Bukti |
|---|---|
| Inventaris OS, WebView2, CPU/RAM/GPU, monitor + DPI/area kerja, regional | `00-lingkungan.txt`, `01-lingkungan.json` |
| Identitas build teknis: SHA-256, versi berkas, status tanda tangan | `01-lingkungan.json`, `10-gui-drill.log` |
| Peluncuran GUI dalam profil sandbox, tangkapan layar, DPI dan isi UI Automation | `20-layar-awal.png`, `02-jendela.json`, `40-uia-pohon.txt` |
| Resize, ukuran minimum, maximize/restore, minimize/restore | `21-layar-1280x800.png`, `22-layar-minimum.png`, `23-layar-maksimal.png`, `24-layar-restore.png` |
| Regional/format angka yang tampil | `50-regional.txt` |
| Pengamatan koneksi jaringan saat diam | `51-jaringan.txt` |
| Tutup bersih lalu buka ulang | `25-layar-restart.png`, `41-uia-pohon-restart.txt` |
| Regresi logika penempatan O15 (Rust, sintetis) | `60-regresi-harness-rust.log` |
| Matriks teknis dan ringkasan | `30-matriks-teknis.md`, `31-matriks-teknis.json`, `99-ringkasan.json` |

## Batas jujur

- Bukti layar diambil dari isi jendela sendiri lewat
  `PrintWindow(PW_RENDERFULLCONTENT)` pada anak WebView2; ini bukan tangkapan
  desktop dan tidak menyentuh input pengguna.
- Dua monitor, cabut/pasang monitor, DPI campuran dan pemindahan antar-monitor
  hanya bisa diuji pada perangkat fisik. Bila host hanya punya satu monitor,
  baris itu berstatus `BLOKIR_PERANGKAT` - harness sintetis bukan bukti fisik.
- Dialog OS native, fullscreen, seret tepi, dua jendela O15, dan interaksi
  pengguna tetap `MANUAL_WAJIB`.
- `R6 wajib diulangi untuk RC`: hasil attempt ini bukan kelulusan akhir.
