# Resep installer Titik Rancang (INSTALL_PLAN)

Status: **persiapan, bukan kelulusan.** Dokumen ini menyiapkan resep installer,
skenario bersih/perbaikan/uninstall, perintah, versi dan hash. Ini **tidak memberi PASS produk**;
kontrol S18 (build, installer, integritas, upgrade, rollback) tetap terbuka sampai
build bertanda tangan diuji di Windows bersih dan diperiksa independen.

## 1. Target kanonis

- Shell desktop kanonis: `app/studio/src-tauri` (Tauri 2, paket `tr_studio`).
- Frontend yang dibundel: `app/next` → `npm run bundle:r2` → `app/studio/dist-desktop`.
- Target lama `app/Cargo.toml` (`tr_estimator`, eframe/egui) **bukan** installer GUI,
  tetapi binernya wajib ikut dipasang: GUI memanggil `tr_estimator.exe` sebagai
  sibling untuk jendela cetak lanjutan (`security::sibling_exe`).
- Konfigurasi dasar `tauri.conf.json` tidak diubah. Installer memakai overlay:
  `installer/tauri.bundle.conf.json` (online) atau
  `installer/tauri.bundle.offline.conf.json` (WebView2 offline).

## 2. Matriks versi yang diperiksa

| Komponen | Sumber | Versi saat ini |
|---|---|---|
| Produk/GUI `tr_studio` | `app/studio/src-tauri/Cargo.toml`, `tauri.conf.json` | **5.6.0** |
| Identifier | `tauri.conf.json` | `id.titikrancang.studio` |
| Nama tampilan | `tauri.conf.json` | `Titik Rancang Studio` |
| Tauri | `app/studio/src-tauri/Cargo.lock` | 2.13.1 |
| Pendamping `tr_estimator` | `app/Cargo.toml` | 4.0.0 |
| Node/npm host | `node --version`, `npm --version` | 26.8.1 / 11.19.0 |
| Rust | `rustc --version` | 1.99.1 |
| WebView2 host | registri EdgeUpdate | 159.0.4402.55 (bukan syarat build) |
| PowerShell | `$PSVersionTable` | 5.1 (skrip kompatibel 5.1) |

Versi GUI 5.6.0 dan pendamping 4.0.0 **belum disatukan**. Ini keputusan versi produk
yang harus diambil pemilik sebelum rilis; installer mewarisi versi GUI.

## 3. Prasyarat

Build:
- Windows 10/11 x64, akun dengan hak tulis ke worktree.
- Node/npm dan `app/next/node_modules` (atau `npm ci`).
- Rust MSVC + `cargo`; `tauri-cli` 2.x (`cargo install tauri-cli --version "^2" --locked`).
- Ikon berhak distribusi di `app/studio/src-tauri/icons/icon.ico` (belum tersedia).
- Akses jaringan saat build pertama (NSIS dan, untuk varian offline, WebView2 offline installer).
- WebView2 Evergreen pada mesin build agar aplikasi dapat dijalankan; installer tetap
  menjelaskan prasyarat ke pengguna.

Mesin uji instalasi (WAJIB terpisah):
- VM Windows bersih dengan snapshot, akun standar (bukan admin), WebView2 diuji dalam
  kondisi tersedia **dan** tidak tersedia.
- Penanda `C:\TR-Installer-Test\TEST-MACHINE.json`:
  `{"isolated":true,"ownerApproved":true,"snapshot":true}`.
- Jangan pernah menjalankan installer di komputer pemilik.

## 4. Resep build

Dry-run (hanya mencetak perintah):

```powershell
./installer/build-installer.ps1
./installer/build-installer.ps1 -Offline
```

Eksekusi (setelah prasyarat lengkap dan ikon berhak distribusi tersedia):

```powershell
./installer/build-installer.ps1 -Execute                  # WebView2 bootstrapper
./installer/build-installer.ps1 -Execute -Offline         # WebView2 offline installer
```

Urutan perintah yang dijalankan resep:
1. `node installer/verify-recipe.mjs` (stop bila ada FAIL).
2. `npm ci` bila `app/next/node_modules` belum ada, lalu `npm run bundle:r2` di `app/next`.
3. `cargo build --locked --release --manifest-path app/Cargo.toml`.
4. Salin `app/target/release/tr_estimator.exe` →
   `app/studio/src-tauri/binaries/tr_estimator-x86_64-pc-windows-msvc.exe`.
5. Dari `app/studio/src-tauri`:
   `cargo tauri build --config <overlay absolut> -- --locked`.
6. Hash dan versi artefak ditulis ke `installer/out/installer-manifest-*.json` dan
   `installer/out/SHA256SUMS-*.txt`.

Skrip build tidak pernah menjalankan installer.

## 5. Artefak dan integritas

- NSIS: `app/studio/src-tauri/target/release/bundle/nsis/*.exe`.
- Biner: `target/release/tr_studio.exe` dan `tr_estimator.exe` (sidecar di folder yang sama).
- Setiap artefak kandidat dicatat sebagai nama, ukuran, SHA-256, FileVersion, ProductVersion.
- Bandingkan hash dengan manifest sebelum menyalin ke mesin uji; tolak artefak basi.
- `Get-FileHash -Algorithm SHA256`; untuk tanda tangan `Get-AuthenticodeSignature`.

## 6. Skenario uji

Jalankan hanya di VM uji bertanda:

```powershell
$env:TR_INSTALLER_TEST_MACHINE = '1'
./installer/test-scenarios.ps1 -Scenario selftest
./installer/test-scenarios.ps1 -Scenario clean     -InstallerPath <setup.exe> -IAmIsolatedTestMachine -ProofDir <bukti>
./installer/test-scenarios.ps1 -Scenario repair    -InstallerPath <setup.exe> -IAmIsolatedTestMachine -ProofDir <bukti>
./installer/test-scenarios.ps1 -Scenario uninstall -InstallerPath <setup.exe> -IAmIsolatedTestMachine -ProofDir <bukti>
./installer/test-scenarios.ps1 -Scenario all       -InstallerPath <setup.exe> -IAmIsolatedTestMachine -ProofDir <bukti>
```

| Skenario | Prasyarat | Aksi | Hasil yang diharapkan |
|---|---|---|---|
| **Bersih** | Snapshot tanpa instalasi Titik Rancang; WebView2 tersedia lalu diulang tanpa WebView2 (varian offline); akun standar | Jalankan setup `/S` | Exit 0; 1 entri uninstall; `tr_studio.exe` + `tr_estimator.exe`; versi 5.6.0; shortcut Start Menu; data sentinel dan proyek fixture utuh |
| **Perbaikan** | Instalasi bersih ada | Hapus `tr_estimator.exe`, jalankan setup `/S` lagi | Exit 0; sidecar dipulihkan dengan hash sama; tetap 1 entri uninstall; data utuh |
| **Uninstall** | Instalasi bersih ada | `uninstall.exe /S` | Exit 0; entri uninstall hilang; direktori program dan shortcut hilang; `%LOCALAPPDATA%\TitikRancang` dan proyek pengguna **tetap ada** dengan hash sama |

Varian wajib lain: lokasi instalasi dengan spasi dan Unicode (`-InstallDir`), kondisi
offline, instalasi ulang, dan batalkan interaktif. Uji GUI (buka, simpan, cetak) adalah
langkah manual terpisah; skrip ini tidak meluncurkan aplikasi.

## 7. Data pengguna dan retensi

Data aplikasi berada di `%LOCALAPPDATA%\TitikRancang` (`Masters`, `Catalogs`,
`Estimator\Revit`). Proyek pengguna adalah berkas `.trnext.json` di lokasi pilihan
pengguna. Uninstaller hanya boleh menghapus program, shortcut dan entri registry;
**tidak boleh** menghapus data aplikasi atau proyek. Skenario uninstall memverifikasi
hash sentinel dan fixture sebelum/sesudah.

## 8. Tanda tangan dan kebijakan

- Build internal/persiapan boleh unsigned dan harus ditandai demikian.
- Rilis hanya dengan tanda tangan sesuai kebijakan pemilik; jangan memakai kunci
  produksi tanpa persetujuan terpisah.
- Verifikasi: `Get-AuthenticodeSignature <setup.exe>` (`Valid`), plus hash SHA-256.
- Upgrade/rollback (R5) di luar lingkup resep ini.

## 9. Keputusan terbuka / hambatan

1. Ikon asli berhak distribusi belum ada (`icons/icon.ico`), sehingga bundle belum bisa dibangun.
2. `dist-desktop` belum dibangun pada snapshot ini (butuh `npm ci`).
3. `tauri-cli` 2.x belum terpasang pada host ini.
4. Versi GUI 5.6.0 vs pendamping 4.0.0 belum disatukan.
5. Identitas: `Titik Rancang Studio` (konfigurasi) vs `Titik Rancang Estimator 2027` (R8) vs
   `Titik Rancang Estimator NEXT` (aplikasi web). Register dan gerbangnya:
   `docs/IDENTITAS-R8.md`, `docs/identitas-produk.json`, `scripts/identity/identity.mjs`.
   Langkah `1c-identitas-rilis` menolak paket komersial yang masih memuat placeholder
   splash atau tidak memuat aset splash resmi (SHA-256 disetujui).
6. Lokalisasi installer masih Inggris; bahasa Indonesia perlu diuji sebelum diaktifkan.
7. Mesin uji terisolasi dan sertifikat tanda tangan belum tersedia.

## 10. Pemetaan R4/S18

R4 menuntut uji pada Windows bersih, akun standar, path spasi/Unicode, offline,
WebView2 tidak tersedia, instalasi ulang, perbaikan, uninstall, prasyarat jelas,
shortcut benar, proyek dipertahankan, hash dan tanda tangan. Dokumen dan skrip di sini
menyiapkan semua langkah itu dan memeriksa bagian statis; eksekusinya belum ada.
**S18 tetap belum terbukti.**

Verifikasi resep (cepat, tanpa build):

```powershell
node installer/verify-recipe.mjs --json <bukti>\recipe-check.json
```
