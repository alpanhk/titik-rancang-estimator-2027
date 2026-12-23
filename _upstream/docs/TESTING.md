# Tes: taksonomi, reproduksibilitas, dan bukti historis

Dokumen ini memetakan kategori tes, dependensi lingkungan, pemisahan bukti
historis, dan traceability skenario P9 asli. Basis: `c73601a` (attempt
`P1-07-att4-60b9de`, 19 Desember 2026).

## Prinsip

1. Fixture sintetis mandiri; tidak ada data proyek pengguna di dalam tes.
2. Tidak ada dependensi **wajib** pada path absolut Windows, direktori pengguna,
   arsip privat, database produksi, atau konfigurasi lingkungan tertentu.
   Bila sebuah bukti memang hanya ada di arsip privat, suite itu dipisahkan dan
   diklasifikasikan, tidak pernah dihitung lulus.
3. Assertion tidak diubah, dilemahkan, atau dihapus. Perubahan pada tes hanya
   boleh menambah (lihat bagian P9 di bawah).
4. Setiap kegagalan diklasifikasikan: `PRODUCT_DEFECT`, `INTEGRATION_DEFECT`,
   `REGRESSION`, `TEST_CONTRACT_DEFECT`, `ENVIRONMENT_LIMITATION`,
   `MISSING_DEPENDENCY`, `MISSING_FIXTURE`, `NATIVE_RUNTIME_LIMITATION`.

## Peta persyaratan III-B P1-07

| Persyaratan | Keadaan di `c73601a` |
|---|---|
| Eliminasi dependensi path absolut Windows | Artefak tes memakai `os.tmpdir()`, direktori repo, atau variabel `TR_*`. Pencarian browser boleh memakai lokasi pemasangan standar Edge/Chrome sebagai cadangan, tetapi selalu dapat diganti `EDGE_PATH`/`EXEC_PATH`; tidak ada tes yang mengharuskan path tertentu. |
| Direktori spesifik pengguna | Tes menulis ke folder temp/`test-tmp` (gitignored) atau direktori bukti. Drill native mengalihkan `LOCALAPPDATA`/`APPDATA`/`USERPROFILE`/`HOME`/`TEMP`/XDG/`WEBVIEW2_USER_DATA_FOLDER` serta `CARGO_HOME`/`RUSTUP_HOME` ke sandbox di direktori bukti (`scripts/native-harness/README.md`). |
| Arsip privat yang hilang | `app/src/booklet.ps1` diganti `scripts/native-harness/fixtures/booklet.ps1` di salinan sandbox. Tes bukti native yang membutuhkan `koordinasi/` di-skip eksplisit `MISSING_FIXTURE` bila arsip tidak ada (`qa-p04`, `p2-qa-shell`) dan tetap berjalan penuh bila ada. |
| Database produksi | Tidak ada tes yang menyentuh database produksi. Aplikasi tes tidak memakai PostgreSQL; nama `nextjs-postgresql-template` hanya nama paket warisan. |
| Konfigurasi spesifik lingkungan | Semua variabel lingkungan opsional dengan default aman (tabel di bawah); tidak ada `.env` wajib. |
| Fixture sintetis independen | `P9/support/fixture.ts` (proyek Multi-RAB dua gedung), `P9/support/target.ts` (desimal eksak BigInt, bukan fungsi aplikasi), `P9/support/pdf.ts`/`pdfPos.ts` (pembaca PDF sendiri), `P9/support/xlsx.ts`/`zip.ts` (pembaca ZIP+OOXML sendiri), `pilot.json`, `mapping-cases.json`, `n6-fixture.json`, dan fixture sintetis `tools/qa/report-fixture`. |
| Pisahkan unit/integrasi/web/native/bukti historis/performa | Tabel kategori di bawah. |
| Pertahankan bukti historis | Dua tes `BUKTI` lama tetap utuh di repo dan dapat dijalankan dengan `--historical`/`--include-historical`. |
| Dua tes BUKTI T2/T5 dipisahkan transparan | `P9/run.mjs` mengecualikan keduanya dari mode penerimaan; detail di bawah. |
| Jangan hapus bukti/lemahkan assertion | Diff `aac304f..HEAD` untuk `P9/` tidak menghapus assertion asli: semua perubahan berkas tes berupa penambahan, dan dua baris `P9/run.mjs` diganti untuk mode historis. |
| Traceability semua skenario P9 asli | 39/39 nama skenario dari `aac304f` masih ada di HEAD (bagian traceability). |

## Kategori dan perintah

| Kategori | Perintah | Prasyarat | Catatan |
|---|---|---|---|
| Unit domain | `cd app/next && npm run test:domain` | `npm ci` dari lockfile | `tests/domain.test.ts`, 44 tes |
| Integrasi P9 | `node P9/run.mjs` | `app/next/node_modules` (esbuild) | 70 tes; sumber app dibaca saja |
| Integrasi laporan/lisensi | `npm run test:lisensi`, `node tests/run-report-group.mjs <berkas>` | lockfile | Kelompok laporan memakai runner resmi |
| Web / E2E browser | `EDGE_PATH=<exe> node tests/run-report-group.mjs tests/r2/qa-e2e.test.ts`; `npm run test:qa` | Edge/Chrome; server demo dibangun runner | Menulis ke `test-tmp/qa-e2e` (gitignored) secara default |
| Native (Rust/Windows) | `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/native-harness/run-native-harness.ps1 -EvidenceDir <dir>` | Windows + Rust/MSVC + registry Cargo | Sandbox profil; bukan PASS produk |
| Bukti historis | `node P9/run.mjs --historical` dan `--include-historical` | lockfile | Dua `BUKTI` lama; lihat bagian P9 |
| Performa | `node tests/run-report-group.mjs tests/r2/qa-perf.test.ts` | lockfile | Ambang waktu, bukan benchmark rilis |
| Pembaca laporan independen | `node app/next/tools/qa/report-fixture/run.mjs --out <dir>` | Node saja | Selftest PDF/XLSX/unit 15/15 |
| CI cepat lokal | `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-ci.ps1 -Mode fast -SkipInstall -EvidenceDir <dir>` | lockfile | Padanan `.github/workflows/ci.yml` |

## Variabel lingkungan

Tidak ada yang wajib. Semua nilai opsional:

| Variabel | Dipakai | Default |
|---|---|---|
| `EDGE_PATH`, `EXEC_PATH` | E2E panel, startup-2027 | lokasi pemasangan standar Edge/Chrome |
| `PW_PATH` | skenario Playwright lama | `playwright-core` dari instalasi |
| `APP_URL` | skenario browser lama | `http://localhost:3000` |
| `TR_P9_APP_ROOT`, `TR_P9_OUT` | `P9/run.mjs` (di-set runner) | `app`, `P9/out` |
| `TR_REF_OUT` | `tests/ref/util.ts` | `<tmpdir>/estimator-ref-out` |
| `TR_QA_E2E_DIR` | `qa-e2e`, `e2e-panel` | `app/next/test-tmp/qa-e2e` |
| `TR_A7_DIR`, `N5_SAVED_BODY_DIR`, `TR_NEXT_ROOT` | tes data tertentu | dihitung dari lokasi sumber |
| `RACE_*` | `tests/start-data/race-worker.mjs` | di-set oleh induk tes |
| `PYTHON_PATH` | pembaca PDF native (`pdf-extract.py`) | `py`/`python3` |

`pdf-extract.py` memakai PyMuPDF dan hanya dibutuhkan oleh suite bukti native
(`p1-native`, `p2-qa-shell`, `p1-01-scope`). Jalur E2E panel kini memakai pembaca
PDF Node mandiri `tools/qa/pdf-ringkas.mjs` (dibangun di atas
`tools/qa/report-fixture/lib/pdf.mjs`), sehingga tidak lagi membutuhkan Python.

## P9: mode dan pemisahan bukti historis

| Mode | Perintah | Isi | Hasil yang diharapkan |
|---|---|---|---|
| Penerimaan (default) | `node P9/run.mjs` | semua tes kecuali dua `BUKTI` historis | exit 0 bila semua lulus |
| Bukti historis | `node P9/run.mjs --historical` | hanya dua `BUKTI` historis | exit 1 selama bug lama tetap diperbaiki (memang tujuan bukti) |
| Semua skenario | `node P9/run.mjs --include-historical` | 72 tes | 70 lulus; 2 gagal = bukti historis |

Dua bukti lama (nama dan assertion tidak diubah):

| Lokasi | Nama | Perilaku lama yang didokumentasikan |
|---|---|---|
| `P9/tests/2-siklus.test.ts:55` | `BUKTI: evaluateTable dan evaluateTableA12 tidak memanggil evaluateFormulaSet (siklus lolos diam)` | T2: tabel siklik menerima nilai cache 7 |
| `P9/tests/4-rab-pdf-xlsx.test.ts:299` | `BUKTI: cache basi 999 tercetak di dokumen, XLSX dan PDF; RAB menghitung 35` | T5: dokumen/PDF/XLSX mencetak cache 999 |

Kontrak penerimaan positifnya tetap berjalan di mode default, misalnya
`kontrak: sel tabel siklik (A1=B1, B1=A1) harus ditandai, bukan diterima sebagai
nilai cache` (`2-siklus.test.ts:38`), `kontrak: dokumen/PDF/XLSX tidak boleh
mencetak cache basi saat RAB menghitung ulang` (`4-rab-pdf-xlsx.test.ts:290`),
dan seluruh `6-revisi-dokumen.test.ts`.

## Traceability skenario P9 asli

Sumber: commit arsip `aac304f` (P9 sebelum audit), empat berkas. Ekstraksi nama
`test("...")` dari `git show aac304f:P9/tests/<berkas>` dibandingkan dengan HEAD:
setiap nama asli masih ada, tanpa duplikat.

| Berkas | Skenario `aac304f` | Skenario HEAD |
|---|---|---|
| `P9/tests/1-kolom-referensi.test.ts` | 10 | 11 |
| `P9/tests/2-siklus.test.ts` | 8 | 10 |
| `P9/tests/3-presisi-hsd.test.ts` | 10 | 10 |
| `P9/tests/4-rab-pdf-xlsx.test.ts` | 11 | 12 |
| **Total empat berkas** | **39** | **43** |
| Berkas tambahan (`2b`, `5`, `6`) | — | 29 |
| **Total P9 di HEAD** | | **72** |

Verifikasi ulang:

```powershell
$files = @('1-kolom-referensi.test.ts','2-siklus.test.ts','3-presisi-hsd.test.ts','4-rab-pdf-xlsx.test.ts')
$orig = foreach ($f in $files) { git show "aac304f:P9/tests/$f" | Select-String -SimpleMatch 'test("' | ForEach-Object { ($_.Line -split '"')[1] } }
$cur  = Get-ChildItem P9/tests/*.test.ts | ForEach-Object { Get-Content $_.FullName } | Select-String -SimpleMatch 'test("' | ForEach-Object { ($_.Line -split '"')[1] }
$orig | Where-Object { $_ -notin $cur }   # harus kosong
```

## Suite yang diketahui merah pada HEAD ini (klasifikasi, bukan kelulusan)

| Suite | Exit | Klasifikasi | Sebab |
|---|---|---|---|
| `npm run test:desktop` | 1 (5/10) | `TEST_CONTRACT_DEFECT` | Lima kontrak `N2-CFG-*`/`N2-IPC-01`/`N2-SEC-01` menunjuk shell historis `app/next/src-tauri`; shell kanonis `app/studio/src-tauri` (P1-08). |
| `npm run test:r2` | bervariasi | `MISSING_FIXTURE` / `ENVIRONMENT_LIMITATION` | Banyak berkas membaca arsip privat `koordinasi/` (bukti native/QA) atau butuh browser + PyMuPDF: `p1-qa-browser`, `p1-qa-native`, `p2-qa-dokumen60`, `p2-qa-impor`, `p2-qa-review`, `p2-qa-shell`, `p2-validasi-3/4/5`, `p2-aktual-3/5`, `p2-bukti3-3/4/5`, `qa-p04` (QA-F8b), `qa-e2e`. |

Tidak ada suite merah di atas yang dihitung lulus.
