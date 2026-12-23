# R1 — Keamanan aplikasi dan privasi

Mandat: MEGA-COOKING 4.0 §07 R1 (peta aliran data, izin minimum, input rusak,
ukuran berkas, kegagalan jaringan, batas pemrosesan rumus, dependensi JS/Rust,
kebocoran laporan error, kerja offline, dan data pelanggan pada log/telemetri).
Tugas MC4: **R1**, attempt **R1-att3-33024e**.

| | |
|---|---|
| Basis | `1904af26f2cf6739324b054321f7fccfeebf646c` (worktree `R1-33024e`) |
| Tanggal | 2026-12-19 |
| Lingkungan | Windows, Node 26.8.1, npm 11.19.0, Rust/cargo 1.99.1 |
| Metode | baca kode + pindai pola + jalankan suite tes + audit dependensi |

Ringkasan status: **seluruh mandat yang dapat diverifikasi di lingkungan ini
sudah dipetakan dan diuji.** Attempt ini juga menutup celah batas ukuran pada
jalur impor Rust (R1-02) dengan tes unit. Hambatan yang tersisa dicatat jujur:
audit dependensi Rust masih berisi advisory terbuka (R1-01) dan build biner
penuh memerlukan aset privat `app/src/booklet.ps1` yang tidak ada di checkout
publik (R1-03). Daftar risiko ada di §9, hasil tes di §11, risiko residual di
§12.

---

## 1. Metode dan ruang lingkup

- Membaca seluruh titik I/O: penyimpanan proyek, impor, ekspor/cetak,
  penyimpanan sementara, IPC Tauri, koneksi keluar, dan log.
- Memindai sumber aplikasi (`app/next/src`, `app/src`, semua crate di
  `app/studio/*/src`, `P9`).
- Menjalankan suite yang relevan (P9, batas rumus P3, batas impor NEXT,
  rollback/snapshot/transaksi penyimpanan, konversi N4, kontrak desktop yang
  berlaku, tes Rust `next_compute`, serta tes keamanan baru) dan audit
  dependensi (`cargo audit`, `npm audit`).
- Tidak menyatakan aman hanya dari audit dependensi: setiap advisory dipetakan
  ke pemakaian nyata di kode (§7.1).

---

## 2. Peta aliran data

### 2.1 Penyimpanan lokal (data pelanggan)

| Lokasi | Isi | Kode |
|---|---|---|
| Berkas proyek `.tre3` (SQLite) pilihan pengguna | proyek lengkap + riwayat revisi | `app/src/engine.rs` (`read`/`save`/`history`) |
| Folder `Cadangan-5D/` di samping proyek | cadangan harian penuh | `app/src/engine.rs` (bagian cadangan) |
| Berkas proyek NEXT `.trnext.json` | JSON proyek; tulis atomik + verifikasi SHA-256, batas 64 MiB | `app/studio/src-tauri/src/n2storage.rs` (`MAX_PROJECT_BYTES`, `write_project_file_atomic`) |
| `%LOCALAPPDATA%\TitikRancang\Estimator` | `last.txt` (jalur proyek terakhir), `display.json`, `startup.log` (galat mulai), `aturan-v1.json` | `app/src/main.rs` (`local()`, baris ~83, 183, 414, 989); `app/src/workshop.rs` |
| `%LOCALAPPDATA%\TitikRancang\Catalogs` | `registry.json` + paket katalog SQLite (SHA-256 diverifikasi) | `app/studio/src-tauri/src/national.rs` (`load_registry`, `activate_candidate`) |
| localStorage WebView/browser | `tr.project.v1`, cadangan `tr.backup.*` (maks 3), draf `*.draft.*` (maks 7 per jendela lain), `tr.snapshot.*`, jurnal/outbox O16 | `app/next/src/state/project.ts`; `app/next/src/core/store.ts`; `app/next/src/state/windowO16.ts` |

Penghapusan data lokal: perintah **Reset Simulasi** menghapus seluruh kunci
`tr.*` setelah konfirmasi (`app/next/src/registry/commands.tsx`); panel Data
Center dapat menghapus snapshot. Katalog, proyek, dan cadangan dihapus lewat
sistem berkas pengguna.

### 2.2 Impor

- Excel/CSV/TSV: `app/src/import.rs` (`load`). **Rumus Excel tidak pernah
  dieksekusi**; nilai tersimpan yang dibaca. Sejak attempt ini berkas dibatasi
  64 MiB dari metadata sebelum dibaca (§5) dan entri XML zip dibatasi anggaran
  dekompresi (§5).
- Proyek `.tre3` lewat `files::load` → `engine::read` (`app/src/files.rs`).
- Proyek NEXT JSON: `app/next/src/state/project.ts` (`importProjectText`) dengan
  batas 64 MiB (diperiksa sebelum parse), 60.000 entri per koleksi, penolakan
  kunci berbahaya (`__proto__`/`constructor`/`prototype`), dan penolakan skema
  masa depan.
- Shell desktop membaca/menulis JSON dengan batas 64 MiB, validasi amplop,
  skema ≤ 7, dan compare-and-write SHA-256 (`n2storage.rs`, `main.rs`
  `next_project_read`/`next_project_write_atomic`).

### 2.3 Ekspor dan cetak

- XLSX/PDF/BOQ di `app/src/export*`, `app/src/reports.rs`, `app/src/book.rs`;
  XLSX NEXT juga lewat crate `next_xlsx`.
- Teks milik pengguna selalu ditulis sebagai teks literal; hanya nilai yang
  memang diawali `=` dari aplikasi menjadi rumus (`app/src/export/reference.rs`).
  Karakter teks pengguna yang menyerupai rumus diberi quote-prefix Excel.
- Berkas tujuan tidak pernah ditimpa diam-diam: `create_new`
  (`app/src/paper.rs`), cek `exists()` (`main.rs` `export_file`/`next_pdf_save`),
  tulis `.part`/tmp lalu `rename` (`main.rs`, `multi_o6.rs`, `n2storage.rs`).

### 2.4 Penyimpanan sementara

- Unduhan CSV katalog: `app/studio/src-tauri/src/catalog.rs` (`fetch_master`)
  memakai `temp_dir()` dan selalu menghapus berkas setelah impor.
- Berkas sementara ekspor/booklet dibersihkan pada sukses dan gagal
  (`app/src/book.rs`, `app/src/files.rs`).
- PDF/ekspor multipart memakai `.part`/tmp di folder tujuan lalu `rename`;
  sisa hanya mungkin bila proses mati paksa.

### 2.5 IPC Tauri

- 50 perintah terdaftar di `app/studio/src-tauri/src/main.rs`
  (`invoke_handler`): perintah NEXT (baca/tulis/pilih/ping, simpan PDF,
  multi-ekspor, hitung, migrasi), katalog nasional, jendela O15, BIM, serta
  perintah estimator lama.
- Validasi masukan: `security.rs` (path absolut + ekstensi izin, ID master UUID,
  URL CSV publik, sibling exe), `n2security.rs` (path proyek/Excel, nama berkas
  dialog), `n2storage.rs` (ukuran, JSON, skema, amplop Multi-RAB),
  `national.rs` (ID paket, registry di luar webview, SHA-256),
  `window_o15.rs`/`window_o15_host.rs` (otorisasi label pemanggil, tanpa URL
  bebas).
- Izin minimum: `capabilities/o15-window.json` hanya
  `core:event:allow-listen`/`allow-unlisten` untuk `main` dan `o15-*`; tanpa
  plugin fs/shell/http/updater.
- CSP (`tauri.conf.json`): `default-src 'self'; style-src 'self'
  'unsafe-inline'; img-src 'self' data:; connect-src ipc:
  http://ipc.localhost` — tanpa `unsafe-eval`, tanpa skrip inline, tanpa origin
  eksternal.
- `withGlobalTauri: true` disengaja karena tidak memakai `@tauri-apps/api`;
  permukaan perintah yang lebar karena itu dicatat sebagai risiko desain
  (R1-06).

### 2.6 Koneksi keluar

- **Satu-satunya** koneksi keluar di kode aplikasi: `fetch_master`
  (`catalog.rs`) yang menjalankan `curl.exe` hanya atas tindakan pengguna,
  dengan URL wajib HTTPS publik `.csv` (`security.rs`
  `validate_public_https_csv_url`), `--proto =https`, `--fail`, `--globoff`,
  `--max-time 25`, `--max-filesize 10485760`, tanpa token/query/fragment.
- Tidak ada klien HTTP di dependensi crate estimator; tidak ada
  `fetch`/`XMLHttpRequest`/`WebSocket`/`sendBeacon` di sumber aplikasi TS
  (dikunci oleh tes `security-r1`).
- Endpoint audit Next (`app/next/src/app/api/audit/route.ts`) hanya untuk host
  loopback, tanpa database, tanpa penyimpanan, dengan batas body 8 MiB dan
  validasi struktural (tanpa `eval`).

### 2.7 Log dan telemetri

- **Tidak ada telemetri/analitik** di manifes maupun sumber (dikunci tes).
- Log lokal yang ditulis aplikasi: `startup.log` (rantai galat saat gagal
  mulai, `app/src/main.rs`), `console.error` saat ruang kerja gagal setelah
  siap (`StartupGate.tsx`), dan `eprintln` pada build debug. Tidak ada isi
  proyek yang dicatat.

---

## 3. Izin minimum

| Pemeriksaan | Hasil |
|---|---|
| Plugin Tauri berbahaya (fs, shell, http, updater, process) | Tidak ada di `Cargo.toml`; dikunci tes |
| Kemampuan jendela | Hanya event listen/unlisten untuk `main`/`o15-*`; dikunci tes |
| CSP | Ketat; satu-satunya pengecualian `style-src 'unsafe-inline'` (gaya React); dikunci tes |
| URL/label jendela dari frontend | Tidak ada; `WebviewUrl::App(index.html?query)` tetap |
| Dialog berkas | Native `rfd` (pengguna memilih); path hasil dialog divalidasi ulang |
| `bundle.active` | `false` (tanpa updater/penandatanganan otomatis) |

Permukaan: `withGlobalTauri` + 50 perintah berarti XSS di webview akan memiliki
banyak kemampuan. CSP ketat dan tidak adanya `dangerouslySetInnerHTML` di sumber
NEXT menekan vektor XSS; ini tetap risiko desain (R1-06).

---

## 4. Penanganan input rusak dan ukuran berkas

| Lapisan | Batas / validasi | Bukti |
|---|---|---|
| Proyek NEXT JSON | 64 MiB sebelum parse, 60.000 entri/koleksi, kunci berbahaya, skema ≤ maksimum, amplop multi | `project.ts` `IMPORT_MAX_*`, `DANGEROUS_IMPORT_KEYS`, `parseProjectRecord`, `importProjectText` |
| Shell NEXT storage | 64 MiB, JSON objek, skema ≤ 7, `multiRab.version=1`, daftar `items` | `n2storage.rs` `MAX_PROJECT_BYTES`, `validate_json_envelope` |
| DTO hitung (`next_compute`) | 8 MiB di shell + validasi DTO di crate | `main.rs` `NEXT_COMPUTE_MAX_PAYLOAD`; crate `next_compute` |
| Pesan IPC jendela O16 | Batas pesan, delta, jurnal, riwayat, konflik di `domain/windowO16.ts` | suite `tests/multiO/*` |
| Rumus P3 | panjang ekspresi 1000, token 4096, kedalaman 128, argumen 255, rentang 100.000 sel, rantai 128 | `volumeP3.ts` `FORMULA_MAX_*`; `P9/tests` dan `tests/volumeP3/3-limits.test.ts` |
| Path IPC | absolut, ekstensi izin, tanpa NUL/kontrol/`..`, spasi tepi | `security.rs`; `n2security.rs`; adapter `hasValidPathShape` |
| Katalog nasional | ID paket ketat, registry ≤1 MiB di luar webview, SHA-256 paket, skema+integritas SQLite | `national.rs` |
| Impor Rust (baru) | Berkas 64 MiB dari metadata; anggaran dekompresi XML 64 MiB per workbook | `import.rs` `IMPORT_MAX_FILE_BYTES`; `import/formulas.rs` `XML_BUDGET_BYTES`, `read_limited` |
| Snapshot Revit (baru) | 64 MiB dari metadata sebelum deserialisasi | `bridge.rs` `MAX_SNAPSHOT_BYTES`, `Snapshot::load` |

Excel yang diimpor tidak pernah mengeksekusi rumus, dan parser rumus TS memakai
tokenizer/AST sendiri tanpa `eval`/`Function`.

---

## 5. Kegagalan jaringan

- `fetch_master`: kegagalan unduhan menghasilkan pesan ramah dan tidak
  menghapus versi lokal; berkas temp selalu dibersihkan.
- Aplikasi tidak bergantung pada jaringan: tidak ada panggilan otomatis,
  pembaruan otomatis, atau telemetri. Kegagalan jaringan hanya memengaruhi
  fitur unduh katalog yang dipicu pengguna.
- Tidak ada retry-loop berbahaya; curl dibatasi waktu 25 detik dan ukuran
  10 MiB.

---

## 6. Batas pemrosesan rumus

- P3 (TS): batas ekspresi/token/kedalaman/argumen/rentang/rantai seperti §4;
  pelanggaran = galat terstruktur `FormulaError`, bukan crash.
- Paritas Rust `app/studio/next_compute/src/volume_p3.rs` memiliki konstanta
  sama; tes Rust crate itu dijalankan pada attempt ini (50/50, termasuk batas
  60.000/60.001 item dan payload terlalu besar).
- O16: pesan dan kedalaman JSON dibatasi sebelum diproses.
- `app/next/src/domain/formula.ts`: evaluator shunting-yard tanpa `eval`,
  pembagian nol = galat, hasil non-hingga = galat.

---

## 7. Dependensi JS/Rust

### 7.1 Rust (`cargo audit`)

`cargo audit --no-fetch --file app/Cargo.lock` → **exit 1**, **18 advisory** +
5 peringatan `unmaintained` (bukti: `audit-cargo-app.json`).
`app/studio/src-tauri/Cargo.lock` memberi himpunan sama
(`audit-cargo-studio.json`). Ringkas per crate:

| Crate | Advisory | Perbaikan | Keterpaparan di aplikasi ini |
|---|---|---|---|
| calamine 0.31 | RUSTSEC-2026-0436, -0628 | ≥0.38 / ≥0.39 | **Terkait**: parser Excel untuk impor; jalur rentan disebut .xls/.xlsb/.ods; aplikasi menawarkan xlsx/xlsm/csv/tsv. Batas 64 MiB + anggaran XML menambah lapisan, bukan pengganti upgrade |
| quick-xml 0.38.4 | RUSTSEC-2026-0194, -0195 | ≥0.41 | **Terkait**: membaca XML workbook (`import/formulas.rs`) dan XML ekspor; anggaran dekompresi baru membatasi ukuran masukan |
| zip 2.6.1 / 4.6.1 | RUSTSEC-2026-0367/0368/0369/0429/0545/0548 | ≥9.0.0 / ≥9.0.5 | Sebagian khusus `extract()`; aplikasi tidak memakai `extract()` (hanya `by_name`/`ZipWriter`). RUSTSEC-2026-0429 (alokasi `extract`) tidak berlaku |
| lopdf 0.38 | RUSTSEC-2026-0187 | ≥0.42 | `Document::load` hanya pada PDF yang dibuat sendiri (`paper.rs`) |
| libsqlite3-sys 0.32 | RUSTSEC-2026-0459 (CVE SQLite) | ≥0.39 | **Terkait**: membuka berkas `.tre3` (SQLite) dari pengguna; memerlukan pasangan `-wal` jahat |
| chrono, ttf-parser, zbus_names, zvariant, zvariant_derive | unmaintained | belum ada | Peringatan; bukan kerentanan aktif |

Tindakan: **tidak dilakukan upgrade buta** karena perbaikan memerlukan lompatan
versi mayor (calamine ≥0.38, zip ≥9, lopdf ≥0.42, rusqlite/libsqlite3 ≥0.39) dan
regresi Windows penuh belum dapat dijalankan di sini. Status tetap **TERBUKA**
dan wajib dijadwalkan (R1-01).

### 7.2 JavaScript (`npm audit`)

`npm audit --package-lock-only` → **exit 0, 0 kerentanan** (`audit-npm.log`).
Permukaan runtime produksi hanya `next`, `react`, `react-dom`, `lucide-react`;
sisanya dev (eslint, tailwind, esbuild, typescript, postcss). Audit ini bukan
bukti keamanan aplikasi: temuan Rust di §7.1 dan risiko desain §9 tetap ada.

---

## 8. Kebocoran data pada laporan error

- Tidak ada pengiriman laporan error otomatis (tanpa telemetri).
- `startup.log` menulis rantai galat lengkap (`{err:#}`) sehingga **dapat**
  memuat jalur berkas proyek (sering mengandung nama pelanggan) dan pesan
  parser; tidak memuat isi proyek. Hanya dapat dibaca akun pengguna sendiri.
- `last.txt` menyimpan jalur proyek terakhir dalam teks biasa.
- Pesan validasi UI umumnya menyebut ID/indeks baris, bukan isi; error
  PowerShell booklet dibatasi 300 karakter (`book.rs`).
- Endpoint audit hanya mengembalikan agregat (bukan proyek penuh) dan menolak
  host non-loopback.

---

## 9. Daftar risiko

| ID | Risiko | Lokasi/bukti | Dampak | Status | Tindakan |
|---|---|---|---|---|---|
| R1-01 | Advisory dependensi Rust (calamine, quick-xml, zip, lopdf, libsqlite3-sys) | §7.1; `audit-cargo-*.json` | DoS saat membuka berkas jahat; CVE SQLite saat membuka `.tre3` asing | **TERBUKA** | Jadwalkan upgrade mayor + regresi penuh Windows; tambahkan `cargo audit` ke CI |
| R1-02 | Impor Rust tanpa batas ukuran/dekompresi eksplisit | `import.rs`, `import/formulas.rs`, `bridge.rs` | OOM/DoS oleh berkas lokal besar atau ZIP bomb | **DIPERBAIKI + DIUJI** di attempt ini (§12) | Pertahankan tes batas; upgrade calamine/zip tetap R1-01 |
| R1-03 | Build biner penuh memerlukan aset privat `app/src/booklet.ps1` | `app/src/book.rs` `include_str!`; `docs/CI.md` | Verifikasi build penuh di checkout publik BLOCKED | **HAMBATAN** (bukan milik R1) | Pulihkan aset privat di lingkungan privat lalu ulangi |
| R1-04 | `startup.log` menyimpan rantai galat (jalur/nama proyek) | `app/src/main.rs` (~989) | Kebocoran lokal rendah | TERBUKA (rendah) | Redaksi jalur atau batasi umur berkas; opsi bersihkan |
| R1-05 | `last.txt` menyimpan jalur proyek terakhir | `app/src/main.rs` (~414) | Kebocoran lokal rendah | TERBUKA (rendah) | Hapus saat tidak dipakai / opsi privasi |
| R1-06 | `withGlobalTauri` + 50 perintah IPC, termasuk perintah lama yang tidak dipakai UI NEXT | `main.rs` `invoke_handler`; `tauri.conf.json` | XSS webview → baca/tulis berkas JSON terbatas | TERBUKA (sedang) | Kurangi perintah ke yang dipakai; pertahankan CSP; audit XSS berkala |
| R1-07 | Perintah IPC Revit/BIM menerima `file` dari webview | `bim.rs` (`revit_action`, `quick_preview`); `Snapshot::load` kini dibatasi ukuran | Baca JSON path sembarang (bentuk Snapshot) bila webview dikuasai | TERBUKA (rendah-sedang) | Wajibkan sesi/`root()` atau hapus perintah tak terpakai |
| R1-08 | `fetch_master` dapat diarahkan ke host yang resolve ke IP privat (validasi hanya literal IP) | `security.rs`; `catalog.rs` | SSRF terbatas pada HTTPS internal | TERBUKA (rendah) | Validasi hasil DNS / daftar host eksplisit |
| R1-09 | Endpoint audit Next mempercayai header Host | `api/audit/route.ts` `isLoopback` | Diakses proses lokal lain; tanpa tulis/baca berkas | TERBUKA (rendah) | Pertahankan loopback; pertimbangkan token lokal |
| R1-10 | Salinan proyek tertinggal di localStorage WebView2 meski mode desktop | `project.ts`; `core/store.ts` | Data pelanggan tersimpan lebih lama dari yang diharapkan | TERBUKA (rendah-sedang) | Bersihkan saat tutup proyek / opsi retensi + dokumentasi |
| R1-11 | Crate unmaintained (chrono, ttf-parser, zbus, zvariant) | `audit-cargo-app.json` | Risiko jangka panjang | TERBUKA (rendah) | Pantau pengganti saat upgrade |
| R1-12 | Sink `innerHTML` saat cetak menerima `outerHTML` laporan | `printDoc.ts` `browserPrintHost`; pemanggil `commands.tsx` hanya memakai `el.outerHTML` DOM sendiri | XSS bila kelak ada konten mentah tak ter-escape di laporan | TERBUKA (rendah; CSP tanpa inline script) | Sanitasi/uji bila laporan mulai memuat HTML mentah |

Temuan positif terverifikasi: tulis atomik + verifikasi SHA-256 (`n2storage.rs`),
path divalidasi pada perintah IPC berkas, CSP ketat, kemampuan jendela minimal,
tidak ada rumus Excel yang dieksekusi saat impor, tidak ada formula injection
pada ekspor teks pengguna, tidak ada telemetri, dan registri katalog nasional
diverifikasi SHA-256 di luar webview.

---

## 10. Tindakan pada attempt ini

1. **R1-02 ditutup dengan kode + tes**:
   - `app/src/import.rs`: `IMPORT_MAX_FILE_BYTES` (64 MiB) diperiksa dari
     metadata sebelum calamine/CSV membaca isi; sumber non-berkas ditolak.
   - `app/src/import/formulas.rs`: `XML_BUDGET_BYTES` (64 MiB) per workbook
     dengan `read_limited` (batas ukuran terdeklarasi **dan** byte yang benar-
     benar terbaca, untuk header zip yang bohong) + 3 tes unit.
   - `app/src/bridge.rs`: `MAX_SNAPSHOT_BYTES` (64 MiB) untuk `Snapshot::load`
     sebelum deserialisasi + 1 tes unit.
   - `app/src/import/tests.rs`: 1 tes bahwa berkas impor melebihi batas ditolak
     sebelum dibaca.
2. **Regresi keamanan NEXT**: `app/next/tests/security-r1.test.ts` mengunci
   batas impor proyek, bentuk path IPC, konfigurasi shell Tauri (CSP,
   capability, tanpa plugin), gerbang loopback endpoint audit, dan ketiadaan
   API jaringan/SDK telemetri pada sumber NEXT.
3. Audit dependensi dijalankan ulang pada HEAD ini (`cargo audit` kedua lock,
   `npm audit`).

---

## 11. Hasil eksekusi

Semua log ada di direktori bukti `R1-att3-33024e`. Exit code ditulis apa adanya.

| Perintah | Exit | Log | Hasil |
|---|---|---|---|
| `cargo test --offline --manifest-path app/studio/next_compute/Cargo.toml` | 0 | `cargo-test-next_compute.log` | 50 lulus, 0 gagal (batas rumus/DTO Rust) |
| `cargo audit --no-fetch --file app/Cargo.lock` | 1 | `audit-cargo-app.json` | 18 advisory + 5 unmaintained (§7.1) — bukan gerbang lulus |
| `cargo audit --no-fetch --file app/studio/src-tauri/Cargo.lock` | 1 | `audit-cargo-studio.json` | Himpunan advisory sama |
| `rustc --test app/studio/src-tauri/src/security.rs` (modul murni std) | 0 | `rustc-test-security.log` | 6 lulus, 0 gagal (path, UUID, URL CSV, sibling exe) |
| `rustc --test app/studio/src-tauri/src/n2security.rs` | 0 | `rustc-test-n2security.log` | 12 lulus, 0 gagal (path proyek/Excel, nama dialog) |
| `rustc --test app/studio/src-tauri/src/window_o15.rs` | 0 | `rustc-test-window_o15.log` | 26 lulus, 0 gagal (otorisasi jendela, kunci, siklus tutup) |
| `node tests/run-report-group.mjs tests/security-r1.test.ts` | 0 | `test-security-r1.log` | 5 lulus: batas impor, path, konfigurasi Tauri, loopback audit, tanpa jaringan/telemetri |
| `node tests/run-report-group.mjs tests/volumeP3/3-limits.test.ts` | 0 | `test-volumeP3-limits.log` | 7 lulus (batas rumus P3) |
| `node tests/run-report-group.mjs tests/import-rollback.test.ts` | 0 | `test-import-rollback.log` | 1 lulus (impor gagal tidak menghapus data/riwayat) |
| `node tests/run-report-group.mjs tests/project-stale-storage.test.ts` | 0 | `test-project-stale-storage.log` | 1 lulus (guard tab basi) |
| `node tests/run-report-group.mjs tests/project-concurrency.test.ts` | 0 | `test-project-concurrency.log` | 1 lulus (konflik tulis) |
| `node tests/run-report-group.mjs tests/store-transaction.test.ts` | 0 | `test-store-transaction.log` | 12 lulus (transaksi/pemulihan store) |
| `node tests/run-n4-tests.mjs tests/n4-json-converter.test.ts` | 0 | `test-n4-json-converter.log` | 11 lulus (skema, laporan kerugian, input rusak) |
| `node --test --test-name-pattern "N2-T05\|N2-SHA-01" tests/desktop-contract.test.mjs` | 0 | `test-desktop-contract-secure.log` | 2 lulus (bentuk path + SHA-256 fallback) |
| `node ../../P9/run.mjs` (dari `app/next`) | 0 | `test-p9.log` | Typecheck OK; 70 lulus, 0 gagal (penerimaan penuh) |
| `npm run typecheck` | 0 | `test-typecheck.log` | Bersih (`tsc --noEmit`) |
| `npm run lint` | 0 | `test-lint.log` | Bersih (`eslint .`) |
| `npm audit --package-lock-only` | 0 | `audit-npm.log` | 0 kerentanan JS |
| `cargo test -j 1 --offline --manifest-path app/Cargo.toml --lib import::` | 0 | `cargo-test-import-limits.log` | 11 lulus, 0 gagal, 2 ignored (butuh Excel privat); termasuk 3 tes anggaran XML + 1 tes batas berkas impor |
| `cargo test -j 1 --offline --manifest-path app/Cargo.toml --lib snapshot_melebihi` | 0 | `cargo-test-bridge-snapshot.log` | 1 lulus (snapshot > 64 MiB ditolak sebelum parse) |


---

## 12. Risiko residual dan hambatan

1. **Advisory dependensi Rust** (R1-01) belum diperbaiki; upgrade mayor
   memerlukan regresi Windows penuh.
2. **Aset privat** (R1-03): `app/src/booklet.ps1` tidak ada di checkout publik,
   sehingga build biner penuh tidak dapat dijalankan apa adanya. Tes unit Rust
   untuk perubahan R1-02 dijalankan dengan stub sementara aset itu (dibuat
   hanya selama pengujian lalu dihapus; tidak masuk commit). Stub hanya
   memengaruhi kode booklet yang tidak dipanggil tes impor/bridge; hasil
   lengkapnya ada di `cargo-test-import-limits.log` dan
   `cargo-test-bridge-snapshot.log`.
3. **Permukaan IPC** (R1-06/R1-07) masih lebar; pengurangan perintah adalah
   pekerjaan terpisah yang menyentuh UI estimator lama.
4. **Retensi localStorage** (R1-10) sengaja tidak diubah: localStorage adalah
   cadangan darurat di browser, dan membersihkannya otomatis berisiko
   kehilangan data. Butuh keputusan produk.
5. Penerimaan native Windows (WebView2, installer, multi-monitor, beta manusia)
   adalah lingkup R2–R10 dan tidak diklaim di sini.

## 13. Rekomendasi berikut

1. Jadwalkan upgrade keamanan dependensi Rust (calamine, zip, quick-xml,
   lopdf, rusqlite/libsqlite3) satu per satu dengan regresi penuh.
2. Tambahkan `cargo audit`/`npm audit` ke CI sebagai gerbang peringatan.
3. Kurangi permukaan IPC: hapus atau batasi perintah estimator lama yang tidak
   dipakai UI NEXT, dan beri validasi sesi pada perintah BIM.
4. Putuskan kebijakan retensi localStorage dan redaksi `startup.log`.
