# Kebutuhan 11 arsip R2

Peta ini menghubungkan setiap suite R2 yang memakai arsip privat `koordinasi/`
(arsip bukti native/QA di luar repo) dengan arsip yang dibutuhkannya. Peta
**tidak membuka** arsip tersebut; ia hanya dibaca dari sumber tes di repo ini.

- Manifes mesin: [`arsip-kebutuhan.json`](arsip-kebutuhan.json)
- Penjaga: [`p2-000-arsip-kebutuhan.test.ts`](p2-000-arsip-kebutuhan.test.ts)
  (otomatis lewat `tools/qa/run-p1p2.mjs`, atau
  `node tests/run-report-group.mjs tests/r2/p2-000-arsip-kebutuhan.test.ts` dari `app/next`)
- Tidak ada assertion R2 yang diubah oleh peta ini.

## 11 arsip

| # | Arsip | Isi yang dibutuhkan | Konsumen |
|---|---|---|---|
| 1 | `koordinasi/native` | `bukti-paritas.json`, `p2-parity.json`, `shell.json`, PDF/XLSX/EXE fisik | `p1-qa-native`, `p2-qa-shell`, `qa-p04` |
| 2 | `koordinasi/private` | `r2-review.json` | `p2-qa-review` |
| 3 | `koordinasi/qa` | `p1/p1-browser.json`, `p1/p1-native.json`, `p2/p2-dokumen60.json`, `p2/p2-impor.json`, `p2/review-agregat.json` | `p1-qa-browser`, `p1-qa-native`, `p2-qa-dokumen60`, `p2-qa-impor`, `p2-qa-review` |
| 4 | `koordinasi/aktual` | `Catalogs/registry.json`, paket SQLite, `rekonsiliasi.json` | `p2-aktual-3` |
| 5 | `koordinasi/aktual-v2` | `Catalogs/registry.json`, `READY`, `rekonsiliasi.json` | `p2-validasi-3`, `p2-validasi-5`, `p2-bukti3-5` |
| 6 | `koordinasi/aktual-v3` | `Catalogs/registry.json`, `READY`, `rekonsiliasi.json` | `p2-bukti3-3`, `p2-bukti3-5` |
| 7 | `koordinasi/aktual-qa` | `audit.json`, `tmp-clean/`, `tmp-dirty/` | `p2-aktual-5`, `p2-validasi-5` |
| 8 | `koordinasi/bukti3-4` | `hasil-V2.json`, `hasil-V3.json` | `p2-bukti3-4` |
| 9 | `koordinasi/bukti3-5` | `verify-v2.json`, `verify-v3.json`, `fixture-negatif/` | `p2-bukti3-5` |
| 10 | `koordinasi/validasi-4` | `hasil-V1.json`, `hasil-V2.json` | `p2-validasi-4` |
| 11 | `koordinasi/validasi-5` | `verify-v1.json`, `verify-v2.json` | `p2-validasi-5` |

## Matriks konsumen

Klasifikasi bila arsip tidak ada: **skip** = `MISSING_FIXTURE` eksplisit;
**gagal** = assert/baca berkas gagal jujur (tidak pernah dihitung lulus);
**kondisional** = cabang dilewati eksplisit.

| Berkas tes | Arsip | Klasifikasi |
|---|---|---|
| `p1-qa-browser.test.ts` | qa | gagal |
| `p1-qa-native.test.ts` | native, qa | gagal |
| `p2-qa-dokumen60.test.ts` | qa | gagal |
| `p2-qa-impor.test.ts` | qa | gagal |
| `p2-qa-review.test.ts` | private, qa | gagal |
| `p2-qa-shell.test.ts` | native (+ bundel RC) | skip |
| `p2-validasi-3.test.ts` | aktual-v2 | gagal |
| `p2-validasi-4.test.ts` | validasi-4 | gagal |
| `p2-validasi-5.test.ts` | validasi-5, aktual-qa, aktual-v2 | gagal / kondisional |
| `p2-aktual-3.test.ts` | aktual | gagal |
| `p2-aktual-5.test.ts` | aktual-qa | gagal |
| `p2-bukti3-3.test.ts` | aktual-v3 | gagal |
| `p2-bukti3-4.test.ts` | bukti3-4 | gagal |
| `p2-bukti3-5.test.ts` | bukti3-5, aktual-v2, aktual-v3 | gagal / kondisional |
| `qa-p04.test.ts` | native | skip |

## Di luar 11 arsip

- **Bundel RC:** `koordinasi/rc-bundle.ready` dan
  `koordinasi/rc-native/arsip/tr_studio-ea7ffa49.exe` (dipakai `p2-qa-shell`,
  skip bila tidak ada).
- **Prasyarat lokal:** `app/next/node_modules` (esbuild), browser
  (`EDGE_PATH`/`EXEC_PATH`), Python + PyMuPDF/openpyxl, `app/tools/audit_actual`
  (tidak ada di checkout publik), `app/studio/dist-desktop`, dan XLSX manual U08
  di luar repo untuk `p2-validasi-5`.

## Batas jujur

- Peta mencatat kebutuhan; ia tidak membuktikan arsipnya lengkap atau cocok.
  Bukti hanya sah bila suite dijalankan pada mesin yang memiliki arsip privat.
- `p1-qa-browser`, `p2-qa-dokumen60`, `p2-qa-impor` menghasilkan sebagian bukti
  `koordinasi/qa` lewat harness browser; kegagalan browser tetap kegagalan.
- Kontrak desktop historis (`app/next/src-tauri`) dipisahkan di
  `../desktop-contract-historical.test.mjs` dan `../excel-save-pick-historical.test.mjs`;
  shell kanonis `app/studio/src-tauri` diuji di `../security-r1.test.ts`,
  `../schema-matrix.test.ts`, dan `app/studio/g0-01-harness`.
