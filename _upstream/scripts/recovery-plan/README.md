# RECOVERY_PLAN — persiapan uji rollback installer dan migrasi

Persiapan terisolasi untuk R5/S18: menguji rollback aplikasi dan rollback data
secara terpisah. **Tidak memberi PASS produk.** Hasil di sini adalah invariant
data/migrasi pada kode produk asli dengan fixture sintetis, ditambah rencana
perintah uji installer di VM terisolasi. Bukan pengganti uji Windows/installer
nyata, bukan bukti tanda tangan, dan bukan penutupan S18.

## Isi

| Berkas | Fungsi |
|---|---|
| `recovery-matrix.json` | Matriks skenario D01–D12 (data/migrasi) dan I01–I10 (installer/VM), status, prosedur manual, versi acuan |
| `installer-rollback.md` | Runbook uji rollback aplikasi vs data di VM: prasyarat, perintah, harapan, bukti, kriteria gagal |
| `check-matrix.mjs` | Pemeriksa silang matriks ↔ harness ↔ runbook ↔ versi/skema di kode produk |
| `collect-env.ps1` | Kolektor baca-saja OS, PowerShell, toolchain, HEAD repo, ketersediaan mesin uji |
| `harness-ts/bundle-and-run.mjs` | Membundel skenario dengan esbuild devDependency produk lalu menjalankannya |
| `harness-ts/rollback.scenarios.mjs` | D01–D10: impor kode produk asli (`state/project`, `domain/volumeP1`, `domain/multiO`, `data/sample`) |
| `harness-ts/storage-shim.mjs` | Shim `localStorage` isolasi dengan kegagalan tulis terkendali |
| `harness-ts/react-stub.mjs` | Stub modul `react`; hook tidak pernah dipanggil (harness tidak merender UI) |
| `run-drill.ps1` | Menjalankan semuanya, menulis log, hash, dan ringkasan ke direktori bukti |

Ruang lingkup tulis: hanya `scripts/recovery-plan/` dan direktori bukti. Tidak ada
sumber produk, installer, atau tes lain yang diubah.

## Menjalankan

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/recovery-plan/run-drill.ps1 `
  -EvidenceDir 'E:\...\evidence\RECOVERY_PLAN\RECOVERY_PLAN-att4-292104' `
  -EsbuildPath 'E:\...\app\next\node_modules\esbuild\lib\main.js'
```

Prasyarat: Windows, PowerShell 5.1, Node ≥ 22.6, Git. `-EsbuildPath` opsional
bila `app/next/node_modules/esbuild` sudah ada. Bila esbuild tidak ditemukan,
langkah harness tercatat **dilewati (exit 2)**, bukan lulus. Tidak ada
dependensi Rust dan tidak ada instalasi aplikasi.

Harness saja (tanpa drill):

```powershell
node scripts/recovery-plan/harness-ts/bundle-and-run.mjs --esbuild <path-esbuild>
```

Cek matriks saja:

```powershell
node scripts/recovery-plan/check-matrix.mjs --matrix scripts/recovery-plan/recovery-matrix.json `
  --harness scripts/recovery-plan/harness-ts/rollback.scenarios.mjs `
  --runbook scripts/recovery-plan/installer-rollback.md --repo-root .
```

## Versi yang diperiksa

| Komponen | Nilai | Sumber |
|---|---|---|
| GUI `tr_studio` | 5.6.0 | `app/studio/src-tauri/tauri.conf.json`, `Cargo.toml` |
| Pendamping `tr_estimator` | 4.0.0 | `app/Cargo.toml` |
| Tauri | 2.13.1 | `app/studio/src-tauri/Cargo.lock` |
| Skema dasar/multi/volume | 6 / 7 / 8 | `state/project.ts`, `domain/multiO.ts`, `domain/volumeP1.ts` |
| Kandidat N-1 | BELUM_DIPUTUSKAN | keputusan pemilik |

`check-matrix.mjs` membaca ulang semua angka itu dari repo; matriks yang tidak
sinkron dengan kode gagal.

## Hasil attempt RECOVERY_PLAN-att4-292104

Diisi dari drill terakhir; lihat `99-ringkasan.json`, `20-harness-ts.log`,
`10-cek-matriks.log`, `11-verifikasi-resep.log`, dan `21-installer-guard.log`
di direktori bukti.

| Langkah | Hasil |
|---|---|
| K01 kolektor lingkungan | exit 0 — Windows 10.0.26300 x64; PowerShell 5.1.26100.10248; node v26.8.1; npm 11.19.0; git 2.53.0; rustc/cargo 1.99.1; HEAD `d7e8d3d` |
| K02 verifikasi resep installer | exit 0 — `recipe=PASS`, `build=BELUM_DIJALANKAN`, `install=BELUM_DIJALANKAN`, `product=TIDAK_DIBERI_PASS`, 8 item BLOCKED |
| K03 cek matriks | exit 0 — MATRIKS OK; konsisten dengan kode produk, harness, dan runbook |
| K04 harness rollback data/migrasi | exit 0 — **10/10** skenario D01–D10 lulus (esbuild 0.25.12 dari worktree lain, dicatat di log) |
| K05 guard skenario installer | exit 0 — guard menolak skenario instalasi tanpa mesin uji (exit 5), selftest PASS |
| K06 hash masukan + bukti | exit 0 — `30-hash-masukan.sha256`, `31-hash-bukti.sha256` |

Matriks: 22 baris; 10 `SINTETIS_LULUS` (D01–D10), 2 `BELUM_DIJALANKAN`
(D11–D12), 10 `BLOKIR_MESIN` (I01–I10).

## Batas yang tetap terbuka

- **I01–I10 BLOKIR_MESIN:** tidak ada VM Windows terisolasi, installer bertanda
  tangan, maupun kandidat N-1 di host ini. Runbook siap; eksekusi belum.
- **Uji aplikasi lama fisik (U03):** berkas skema 8 harus dibuka di aplikasi
  versi lama nyata. Yang diperiksa otomatis di sini hanya kebijakan penolakan
  skema masa depan pada kode saat ini.
- **D11–D12:** pemulihan draf darurat ujung-ke-ujung dan race dua tab simultan
  belum disiapkan (P0-04 masih terbuka).
- **Save As/crash di desktop (U02):** butuh shell Tauri Windows nyata.
- Hasil harness sintetis tidak boleh diekstrapolasi menjadi kelulusan installer
  atau Windows.
