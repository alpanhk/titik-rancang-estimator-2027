# NATIVE - harness native privat dan fixture

Menjalankan biner Rust native (`app/`, paket `tr_estimator`) dan tes unit native-nya
di dalam **sandbox penuh untuk proses anak**: profil aplikasi (`LOCALAPPDATA`,
`APPDATA`, `USERPROFILE`, `HOME`, `TEMP`/`TMP`, direktori XDG dan
`WEBVIEW2_USER_DATA_FOLDER`) **dan** rumah perkakas (`CARGO_HOME`, `RUSTUP_HOME`)
dialihkan ke folder di direktori bukti. `PATH` proses anak dibersihkan dari entri
profil pengguna. Profil pengguna nyata tidak dibaca, tidak ditulis, dan tidak
dihapus oleh drill. Drill tidak membuka GUI dan **tidak memberi PASS produk**.

## Isi

| Berkas | Fungsi |
|---|---|
| `run-native-harness.ps1` | Drill: seed toolchain/registry ke sandbox, salinan sumber, build native, fixture lewat CLI headless, tes unit native, probe env, pemeriksaan isolasi, hash |
| `fixtures/harga-contoh.csv` | Fixture sintetis daftar harga (2 HSD: upah + bahan) untuk jalur impor native |
| `fixtures/katalog-registry.json` | Registry katalog kosong sintetis yang ditanam di profil sandbox (sentinel baca-saja) |
| `fixtures/booklet.ps1` | Pengganti sintetis aset privat `app/src/booklet.ps1` yang di-embed `book.rs` dengan `include_str!`; drill tidak menjalankan `--booklet` |

Karena `app/src/booklet.ps1` tidak disertakan di sumber publik, drill menyalin
`app/Cargo.toml`, `app/Cargo.lock`, dan `app/src/` ke `sandbox/src-app/` lalu selalu
mengganti berkas itu dengan fixture. Pohon produk tidak diubah; pemeriksaan I06
membuktikan salinan identik dengan sumber kecuali `booklet.ps1`. Bila aset privat
ada di worktree, isinya tidak ikut tersalin ke direktori bukti.

Proyek fixture kedua dihasilkan drill dari `engine::demo()` bawaan produk
(`--demo` -> XLSX -> `--check`), lalu diverifikasi jumlah pekerjaan, HSD, AHSP,
dan totalnya. Tidak ada berkas pelanggan, harga aktual, atau model Revit yang dipakai.

## Prasyarat

- Windows 10/11 x64 (drill menolak OS lain).
- PowerShell 5.1 atau lebih baru.
- Toolchain Rust melalui rustup dengan `cargo`/`rustc` dan linker MSVC yang
  berfungsi (`cargo build` untuk `app/Cargo.toml`).
- Cache registry Cargo sudah terisi untuk `app/Cargo.lock` karena drill memakai
  `--offline`. Bila belum lengkap, jalankan sekali
  `cargo fetch --locked --manifest-path app/Cargo.toml` atau jalankan drill
  dengan `-Online`.
- `git` untuk mencatat HEAD dan status.
- Ruang disk: sekitar 2 GB untuk sandbox (salinan toolchain + registry + sumber)
  di direktori bukti, dan beberapa GB untuk `app/target` (gitignored) di worktree.
- Tidak perlu hak administrator, akun, kredensial, WebView2, Node, atau data
  pengguna. GUI/Tauri tidak dibangun oleh drill ini.

Prasyarat toolchain dibaca **sekali** saat seeding: drill menyalin toolchain aktif
(`bin`, `lib`, `libexec`, `etc` dari `rustc --print sysroot`) ke
`sandbox/rustup-home/toolchains/<nama>/`, lalu menyalin `registry/cache` dan
`registry/index` Cargo ke `sandbox/cargo-home/registry/`. Setelah itu seluruh
proses anak memakai salinan sandbox; `CARGO_HOME` dan `RUSTUP_HOME` tidak lagi
menunjuk ke profil pengguna. Jalankan ulang dengan `-SkipSeed` untuk memakai
sandbox yang sudah terisi.

## Menjalankan

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/native-harness/run-native-harness.ps1 `
  -EvidenceDir 'E:\...\evidence\NATIVE\<attempt>'
```

Opsi: `-SkipSeed` (sandbox sudah berisi toolchain/registry), `-SkipBuild` (pakai
biner yang sudah ada), `-SkipTests` (lewati `cargo test --lib`), `-Online` (jangan
paksa `--offline`), `-SandboxDir <path>` (harus di dalam `-EvidenceDir`; default
`<EvidenceDir>/sandbox`).

Semua tulisan drill berada di `-EvidenceDir` dan `app/target` di worktree. Sandbox
tidak dibersihkan otomatis supaya dapat diperiksa; hapus manual bila perlu.
Kode keluar drill 0 hanya bila setiap langkah dan pemeriksaan lulus.

## Langkah drill

| Id | Langkah | Bukti |
|---|---|---|
| N00 | Inventaris OS, toolchain, sysroot, HEAD, nilai env profil nyata (hanya path) | `00-lingkungan.txt` |
| N01 | Seed toolchain + registry ke sandbox, buat sandbox profil, salinan sumber, fixture, sentinel | `10-sandbox.txt` |
| N02 | `cargo build --locked [--offline] --manifest-path sandbox/src-app/Cargo.toml` (cargo sandbox) | `20-build.log` |
| N03 | `tr_estimator.exe --import fixtures/harga-contoh.csv out/harga.tre3` | `21-impor.log` |
| N04 | `--check out/harga.tre3` + verifikasi 2 HSD, 0 pekerjaan | `22-check-harga.json`, `22-check-harga.log`, `22-verifikasi-harga.txt` |
| N04b | `--probe-isolasi` (mode tak dikenal): jalur profil produk harus menulis `startup.log` di sandbox | `25-probe-profil.txt`, `25-probe-profil-app.log` |
| N05 | `--demo ... out/demo.xlsx` | `23-demo.log` |
| N06 | `--check out/demo.xlsx` + verifikasi >= 2 pekerjaan, >= 2 HSD, >= 1 AHSP, total > 0 | `24-check-demo.json`, `24-check-demo.log`, `24-verifikasi-demo.txt` |
| N07a | `cargo test` penuh (probe): klasifikasi kegagalan yang dikenal | `30-tes-lib-penuh.log`, `30-klasifikasi-tes.txt` |
| N07 | `cargo test --locked [--offline] --manifest-path sandbox/src-app/Cargo.toml --lib -- --skip ...` | `30-tes-lib.log` |
| N08 | Probe proses cucu: dump 13 variabel env yang dialihkan + `PATH` | `40-probe-env.txt` |
| N09 | Pemeriksaan isolasi I01-I08 | `50-isolasi.txt` |
| N10 | Status git | `60-git-status.txt` |
| N11 | Hash SHA-256 skrip, fixture, dan bukti | `61-hashes.sha256` |
| Ringkasan | Ringkasan mesin langkah + pemeriksaan | `99-ringkasan.json` |

Tes native yang memerlukan aset privat ditandai `#[ignore]` di sumber dan tidak
dijalankan; tidak ada tes yang dilemahkan atau dihapus.

Dua tes lib tidak ber-`#[ignore]` tetapi memerlukan aset privat yang tidak
disertakan di sumber publik: `engine::tests::migrasi_seed_ck_buka_simpan_ulang`
(`app/studio/seed/ck.tre3`) dan `quick::tests::fixture_asli_891537`
(`fixtures/snapshot.json`). Drill menjalankan suite penuh sekali untuk mencatat
kegagalan itu (`30-tes-lib-penuh.log`), mengklasifikasikannya sebagai
`MISSING_FIXTURE` (`30-klasifikasi-tes.txt`), lalu menjalankan suite yang didukung
dengan `--skip` eksplisit untuk kedua nama itu. Keduanya **tidak** diklaim lulus;
drill gagal bila ada kegagalan lain di luar dua nama tersebut. Bila pemilik
menyediakan aset privat, jalankan `cargo test` penuh tanpa `--skip` dari salinan
sumber dengan profil sandbox.

## Model isolasi dan batasnya

Isolasi ditegakkan dengan mengalihkan variabel lingkungan proses anak, lalu
diverifikasi oleh:

- **I01** probe proses cucu (PowerShell anak) menunjukkan 13 variabel env
  (`LOCALAPPDATA`, `APPDATA`, `USERPROFILE`, `HOME`, `TEMP`, `TMP`, `TMPDIR`,
  `XDG_CACHE_HOME`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `WEBVIEW2_USER_DATA_FOLDER`,
  `CARGO_HOME`, `RUSTUP_HOME`) sama dengan nilai sandbox;
- **I02** sentinel di profil sandbox (termasuk `cargo-home` dan `rustup-home`)
  tidak berubah hash-nya;
- **I03** jalur profil produk (`main.rs local()`) menulis `startup.log` di profil sandbox;
- **I04** log build/tes tidak memuat path profil pengguna atau rumah toolchain nyata;
- **I05** output fixture ada di `sandbox/out`;
- **I06** salinan sumber di sandbox identik dengan `app/src` kecuali `booklet.ps1`;
- **I07** `PATH` proses cucu tidak memuat entri profil pengguna, dan
  `CARGO_HOME`/`RUSTUP_HOME` proses cucu menunjuk sandbox;
- **I08** toolchain sandbox benar-benar dipakai (cargo/rustc dari salinan;
  `cargo-home/registry/src` terisi oleh build).

Artefak build dan `test-tmp` ditaruh di `app/target` (gitignored di worktree),
bukan di profil pengguna. Batas yang jujur: ini **bukan sandbox tingkat OS**. Kode
yang memakai Known Folder API berbasis registri (bukan variabel lingkungan) atau
servis sistem tetap dapat mencapai profil nyata; karena itu drill tidak
menjalankan GUI, installer, atau layanan. Kode produk yang diaudit membaca
`LOCALAPPDATA` lewat variabel lingkungan dan `std::env::temp_dir()`, sehingga
tercakup. Seeding toolchain adalah satu-satunya langkah yang membaca instalasi
Rust di profil; shell host, PowerShell, dan linker MSVC berasal dari sistem.
Hasil harness ini bukan pengganti uji GUI Windows, DPI, dua monitor, dialog OS,
atau installer.
