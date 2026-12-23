# Rollback aplikasi dan data — runbook uji terisolasi

Status: **persiapan, bukan kelulusan.** Dokumen ini menyiapkan uji rollback
independen untuk installer dan migrasi. **TIDAK ADA PASS PRODUK** di sini; S18/R5
tetap terbuka sampai dijalankan pada VM Windows terisolasi dengan installer
bertanda tangan dan hasilnya diperiksa independen.

Prinsip R5 (MEGA COOKING 4.0):

1. **Rollback aplikasi** (kembali ke biner versi lama) dipisahkan dari
   **rollback data** (berkas proyek/skema).
2. Cadangan data **terverifikasi** dibuat sebelum migrasi/upgrade.
3. Proyek versi baru **dipertahankan** ketika kembali ke aplikasi yang hanya
   membaca format lama; aplikasi lama harus **menolak eksplisit**, bukan membuang
   data diam-diam. Tidak boleh ada penurunan skema diam-diam.

## 1. Versi yang diperiksa

| Komponen | Nilai acuan | Sumber |
|---|---|---|
| GUI `tr_studio` (kandidat N) | **5.6.0** | `app/studio/src-tauri/tauri.conf.json`, `Cargo.toml` |
| Pendamping `tr_estimator` | **4.0.0** | `app/Cargo.toml` |
| Tauri | **2.13.1** | `app/studio/src-tauri/Cargo.lock` |
| Skema proyek dasar / multi / volume | **6 / 7 / 8** | `state/project.ts`, `domain/multiO.ts`, `domain/volumeP1.ts` |
| Kandidat N-1 | **BELUM_DIPUTUSKAN** | keputusan pemilik; placeholder `<setup-N-1>.exe` |

Jangan mengarang nomor versi N-1. Isi setelah pemilik menetapkan kandidat rilis
sebelumnya, lalu catat hash artefaknya.

## 2. Prasyarat

- VM Windows bersih dengan **snapshot**, akun standar (bukan admin), dan tanpa
  data pengguna asli.
- Penanda `C:\TR-Installer-Test\TEST-MACHINE.json` berisi
  `{"isolated":true,"ownerApproved":true,"snapshot":true}`.
- Installer N dan N-1 beserta **SHA-256, ukuran, FileVersion, ProductVersion**
  dari manifest installer; tolak artefak basi.
- Proyek fixture dan file sentinel sintetis (mis. `INSTALL-SENTINEL.txt`,
  `Proyek Uji.trnext.json`).
- Jangan pernah menjalankan installer di komputer pemilik.

Bootstrap bukti:

```powershell
$bukti = '.\contoh-lokal'
New-Item -ItemType Directory -Force $bukti | Out-Null
Get-FileHash -Algorithm SHA256 '<setup-N>.exe', '<setup-N-1>.exe' | Format-List
```

Setiap skenario menyimpan: perintah, exit code, versi terpasang, hash data
sebelum/sesudah, dan tangkapan pesan/kesalahan. Satu JSON bukti per skenario.

## 3. Skenario

### I01 — Baseline bersih

```powershell
$env:TR_INSTALLER_TEST_MACHINE='1'; ./installer/test-scenarios.ps1 -Scenario clean -InstallerPath <setup-N>.exe -IAmIsolatedTestMachine -ProofDir $bukti
```

Harapan: exit 0; 1 entri uninstall; `tr_studio.exe` + `tr_estimator.exe` versi
5.6.0; shortcut benar; sentinel dan proyek fixture utuh. GAGAL bila entri ganda,
biner hilang, versi berbeda, atau data berubah.

### I02 — Upgrade N-1 → N

```powershell
$p = Start-Process -Wait -PassThru -FilePath '<setup-N-1>.exe' -ArgumentList '/S'; $p.ExitCode
$p = Start-Process -Wait -PassThru -FilePath '<setup-N>.exe' -ArgumentList '/S'; $p.ExitCode
Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' | Select-Object DisplayName, DisplayVersion
```

Harapan: kedua exit 0; tetap **1** entri uninstall; versi terpasang 5.6.0; hash
sentinel dan proyek sama sebelum/sesudah. GAGAL bila entri ganda, versi lama
tertinggal, atau data berubah.

### I03 — Rollback aplikasi N → N-1

```powershell
$p = Start-Process -Wait -PassThru -FilePath '<uninstall-N>.exe' -ArgumentList '/S'; $p.ExitCode
$p = Start-Process -Wait -PassThru -FilePath '<setup-N-1>.exe' -ArgumentList '/S'; $p.ExitCode
```

Harapan: kedua exit 0; aplikasi N-1 terpasang dan dapat dibuka; **data dan proyek
pengguna tidak berubah** (hash sama). GAGAL bila uninstaller menghapus data atau
N-1 tidak dapat dijalankan.

### I04 — Rollback data/asimetri skema

```powershell
(Get-FileHash -Algorithm SHA256 '<Proyek Uji>.trnext.json').Hash
& '<instalasi-N-1>\tr_studio.exe'
```

Harapan: proyek berskema 8 dibuka di N-1 → penolakan eksplisit yang menyebut
skema lebih baru; hash berkas **tidak berubah**; proyek tetap dapat dibuka utuh
di N. GAGAL bila N-1 membuka sebagian lalu menyimpan skema lebih rendah, atau
berkas berubah.

### I05 — Uninstall mempertahankan data

```powershell
$p = Start-Process -Wait -PassThru -FilePath '<uninstall-N>.exe' -ArgumentList '/S'; $p.ExitCode
(Get-FileHash -Algorithm SHA256 "$env:LOCALAPPDATA\TitikRancang\Masters\INSTALL-SENTINEL.txt").Hash
```

Harapan: exit 0; entri uninstall dan direktori program hilang; hash sentinel dan
proyek pengguna **sama**. GAGAL bila data aplikasi atau proyek terhapus.

### I06 — Upgrade terputus/dibatalkan

```powershell
$p = Start-Process -PassThru -FilePath '<setup-N>.exe'; Start-Sleep -Seconds 5; Stop-Process -Id $p.Id -Force
& '<instalasi-N-1>\tr_studio.exe'
```

Harapan: setelah proses dihentikan, N-1 tetap dapat dijalankan **atau** installer
N dapat memperbaiki; data utuh. GAGAL bila aplikasi tidak dapat dipulihkan atau
data hilang.

### I07 — Akses ditolak / ruang tidak cukup

```powershell
icacls 'C:\TR-Installer-Test\TanpaIzin' /deny "$env:USERNAME:(OI)(CI)W"
$p = Start-Process -Wait -PassThru -FilePath '<setup-N>.exe' -ArgumentList '/S /D=C:\TR-Installer-Test\TanpaIzin'; $p.ExitCode
icacls 'C:\TR-Installer-Test\TanpaIzin' /remove:d "$env:USERNAME"
```

Harapan: exit non-nol; instalasi lama tidak rusak dan data utuh. Untuk ruang
disk, ulangi pada snapshot dengan kuota/VHD kecil. GAGAL bila penulisan gagal
meninggalkan instalasi setengah jadi tanpa pemulihan.

### I08 — Paket rusak / hash salah / versi tidak cocok

```powershell
Copy-Item '<setup-N>.exe' "$bukti\setup-rusak.exe"
$b = [System.IO.File]::ReadAllBytes("$bukti\setup-rusak.exe"); $b[$b.Length-100] = $b[$b.Length-100] -bxor 0xFF; [System.IO.File]::WriteAllBytes("$bukti\setup-rusak.exe", $b)
$p = Start-Process -Wait -PassThru -FilePath "$bukti\setup-rusak.exe" -ArgumentList '/S'; $p.ExitCode
```

Harapan: exit non-nol dan integritas ditolak **sebelum** menulis; hash seluruh
lokasi instalasi/data tidak berubah. Versi tidak cocok diuji dengan installer
N-1 diarahkan ke instalasi N (atau sebaliknya) sesuai kebijakan NSIS.

### I09 — Cadangan terverifikasi sebelum migrasi

```powershell
Copy-Item "$env:LOCALAPPDATA\TitikRancang" "$bukti\cadangan-TitikRancang" -Recurse
(Get-FileHash -Algorithm SHA256 '<Proyek Uji>.trnext.json').Hash
```

Harapan: cadangan dibandingkan hash dengan aslinya sebelum membuka proyek skema
lama di N; proyek hasil migrasi disimpan terpisah dan tidak ditimpa cadangan.
GAGAL bila cadangan tidak terverifikasi atau data baru hilang saat rollback.

### I10 — Pembersihan

```powershell
$p = Start-Process -Wait -PassThru -FilePath '<uninstall-N-1>.exe' -ArgumentList '/S'; $p.ExitCode
```

Harapan: 0 entri uninstall, snapshot VM dipulihkan, ringkasan hasil ditulis.
Jangan menyimpan data pelanggan di VM.

## 4. Status hasil

| Skenario | Status | Alasan |
|---|---|---|
| I01–I10 | **BLOKIR_MESIN** | Tidak ada VM terisolasi, installer, maupun kandidat N-1 di host ini. |
| D01–D10 (data/migrasi) | **SINTETIS_LULUS** | Harness `harness-ts` di atas kode produk asli; lihat `README.md`. |
| D11–D12 | **BELUM_DIJALANKAN** | Pemulihan draf ujung-ke-ujung dan race dua tab simultan belum disiapkan. |

Hasil eksekusi nyata harus ditambahkan ke tabel ini (dan ke `README.md`) hanya
setelah dijalankan, dengan hash bukti. Jangan menulis PASS produk.
