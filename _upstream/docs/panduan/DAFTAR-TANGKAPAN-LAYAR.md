# Daftar Tangkapan Layar untuk Panduan

Status berkas: **kerangka inventaris (DOC0)**. Bukan bukti bahwa gambar sudah ada.
Basis: `01a61e5b14605b803664d26c466f874900caea7e` (HEAD saat daftar disusun), 19 Desember 2026.

## Legenda status

| Status | Arti |
|---|---|
| SIAP | Gambar ada di repo, berasal dari build yang disebut, dan hash-nya dicatat. |
| REKAM ULANG | Gambar lama pernah ada (riwayat git/audit R17), tetapi berasal dari build lain. Wajib direkam ulang dari build sekarang. |
| BELUM ADA | Belum pernah ada gambar. Harus direkam dari build yang disebut. |

Tidak ada gambar berstatus SIAP: `git ls-files` di HEAD tidak memuat satu pun berkas
`.png/.jpg/.jpeg/.gif/.webp/.svg`. Gambar historis yang ditemukan di riwayat git berasal dari
`outputs/Audit Estimator R17 - 15 Desember 2026/Bukti/` (audit lama) dan hanya boleh menjadi
acuan komposisi, bukan gambar final. Satu gambar historis (`N10-mode-lama.png`) tidak dipetakan
karena menampilkan mode tampilan lama yang tidak lagi menjadi alur panduan.

Setiap gambar final wajib mencantumkan: build/SHA, tanggal rekam, resolusi, dan hash berkas.

## Inventaris

| ID | Bab | Yang ditampilkan | Sumber UI | Status | Prioritas | Bukti historis / alasan |
|---|---|---|---|---|---|---|
| SHOT-01 | 1 | Splash dan gerbang startup | `startup/EstimatorSplash.tsx`, `StartupGate.tsx` | BELUM ADA | Wajib | Belum pernah ada |
| SHOT-02 | 1 | Dialog Proyek Baru | `commands.tsx` (`file.new`) | BELUM ADA | Wajib | Belum pernah ada |
| SHOT-03 | 1 | Proyek contoh terbuka di workspace Estimasi | `state/project.ts`, workspace `estimasi` | BELUM ADA | Wajib | Belum pernah ada |
| SHOT-04 | 2 | Ribbon tab Beranda | `shell/Ribbon.tsx` | BELUM ADA | Wajib | Belum pernah ada |
| SHOT-05 | 2 | Tab kontekstual Alat Volume | `shell/Ribbon.tsx`, `ctx.volume` | BELUM ADA | Penting | Belum pernah ada |
| SHOT-06 | 2 | Palet perintah `Ctrl+K` | `commands.tsx` (`view.palette`) | BELUM ADA | Wajib | Belum pernah ada |
| SHOT-07 | 2 | Menu tab panel (dock/pisah/gabung/float) | `docking/`, `commands.tsx` (`panel.menu`) | BELUM ADA | Penting | Belum pernah ada |
| SHOT-08 | 3 | Menu workspace di tab Tampilan | `commands.tsx` (`ws.menu`) | BELUM ADA | Penting | Belum pernah ada |
| SHOT-09 | 3 | Workspace kustom tersimpan | `state/layout.ts` | BELUM ADA | Opsional | Belum pernah ada |
| SHOT-10 | 4 | Daftar / pemilih proyek | `commands.tsx` (`file.open`) | REKAM ULANG | Wajib | `N4-daftar-proyek.png` (audit R17, build lama) |
| SHOT-11 | 4 | Ringkasan proyek | `state/project.ts`, navigator | REKAM ULANG | Penting | `N1-ringkasan.png` (audit R17, build lama) |
| SHOT-12 | 4 | Navigator Proyek Multi RAB | `panels/MultiWorkspace.tsx`, `multiO2nav.tsx` | BELUM ADA | Wajib | Belum pernah ada |
| SHOT-13 | 4 | Tab sheet aktif dan parameter node | `multiO2sheet.tsx` | BELUM ADA | Penting | Belum pernah ada |
| SHOT-14 | 5 | Lembar RAB | `panels/RabDocument.tsx` | REKAM ULANG | Wajib | `A-RAB.png` (audit R17, build lama) |
| SHOT-15 | 5 | Dialog Tambah Bab | `rabActions.ts` | REKAM ULANG | Wajib | `I1a-dialog-bab.png` (audit R17, build lama) |
| SHOT-16 | 5 | Dialog Tambah Item | `rabActions.ts` | REKAM ULANG | Wajib | `I1b-dialog-item.png` (audit R17, build lama) |
| SHOT-17 | 5 | Pratinjau Tempel Excel | `panels/PasteReview.tsx` | REKAM ULANG | Wajib | `I3-paste-preview.png` (audit R17, build lama) |
| SHOT-18 | 5 | Edit sel dan formula bar | `panels/RabDocument.tsx` | REKAM ULANG | Penting | `N7-edit.png` (audit R17, build lama) |
| SHOT-19 | 5 | Filter RAB tanpa hasil | `panels/RabDocument.tsx` | REKAM ULANG | Opsional | `I4-filter-kosong.png` (audit R17, build lama) |
| SHOT-20 | 5 | Dialog Cari & Ganti | `panels/FindReplace.tsx` | BELUM ADA | Penting | Belum pernah ada |
| SHOT-21 | 6 | Database Master tab AHSP | `panels/estimasi.tsx` | REKAM ULANG | Wajib | `C-Master.png`, `I2-ahsp.png` (audit R17, build lama) |
| SHOT-22 | 6 | Penjelajah Pustaka Harga | `panels/PustakaHarga.tsx` | BELUM ADA | Penting | Belum pernah ada |
| SHOT-23 | 6 | Review Harga Katalog | `panels/CatalogReview.tsx` | BELUM ADA | Penting | Belum pernah ada |
| SHOT-24 | 6 | Universal HSD | `panels/UniversalHsd.tsx` | BELUM ADA | Opsional | Belum pernah ada |
| SHOT-25 | 6 | Versi Pustaka | `panels/PustakaVersi.tsx` | BELUM ADA | Opsional | Belum pernah ada |
| SHOT-26 | 6 | Impor pustaka / cadangan Arena | `panels/PustakaImpor.tsx` | BELUM ADA | Penting | Belum pernah ada |
| SHOT-27 | 7 | Rincian Volume | `panels/volumeP2.tsx` | REKAM ULANG | Wajib | `B-Rincian.png` (audit R17, build lama) |
| SHOT-28 | 7 | Kalkulator Volume (contoh galian) | `panels/volumeP2.tsx` | REKAM ULANG | Penting | `Galian-cover.png` (audit R17, build lama) |
| SHOT-29 | 7 | Parameter & Templat Volume | `panels/volumeP5.tsx` | BELUM ADA | Penting | Belum pernah ada |
| SHOT-30 | 7 | Referensi Volume | `panels/volumeP4.tsx` | BELUM ADA | Penting | Belum pernah ada |
| SHOT-31 | 7 | Audit Volume | `panels/volumeP9.tsx` | BELUM ADA | Penting | Belum pernah ada |
| SHOT-32 | 7 | Bar Bending Schedule | `panels/database.tsx` | BELUM ADA | Penting | Belum pernah ada |
| SHOT-33 | 7 | Ekspor Dokumen 08/09 | `panels/volumeP8.tsx` | BELUM ADA | Penting | Belum pernah ada |
| SHOT-34 | 8 | BIM Center | `panels/bimCenter.tsx` | REKAM ULANG | Penting | `N3-tab-model.png` (audit R17, build lama) |
| SHOT-35 | 8 | Viewer model 3D | `panels/bim.tsx` | REKAM ULANG | Penting | `cocok-viewer.png` (audit R17, build lama) |
| SHOT-36 | 8 | Measurement Rules | `panels/bim.tsx` | BELUM ADA | Penting | Belum pernah ada |
| SHOT-37 | 8 | Timeline 4D | `panels/plan.tsx` | BELUM ADA | Opsional | Belum pernah ada |
| SHOT-38 | 8 | Impor konektor Revit JSON | `panels/bimCenter.tsx` | REKAM ULANG | Penting | `N5-integrasi-revit.png` (audit R17, build lama) |
| SHOT-39 | 9 | Jadwal dan Kurva S | `panels/plan.tsx` | BELUM ADA | Wajib | Belum pernah ada |
| SHOT-40 | 9 | Planning & CPM | `panels/control.tsx` | BELUM ADA | Penting | Belum pernah ada |
| SHOT-41 | 10 | Pengendalian Biaya | `panels/control.tsx` | BELUM ADA | Penting | Belum pernah ada |
| SHOT-42 | 10 | Cost Control 5D / EVM | `panels/EvmReport.tsx` | BELUM ADA | Penting | Belum pernah ada |
| SHOT-43 | 11 | Pratinjau Laporan | `panels/laporan.tsx` | BELUM ADA | Wajib | Belum pernah ada |
| SHOT-44 | 11 | Parameter Laporan | `panels/laporan.tsx` | BELUM ADA | Wajib | Belum pernah ada |
| SHOT-45 | 11 | Cetak PDF halaman pertama | `panels/printDoc.ts`, `printPdf.ts` | REKAM ULANG | Wajib | `P1-hal1.png` (audit R17, build lama) |
| SHOT-46 | 11 | Modal ekspor | `panels/dataCenter.tsx`, `laporan.tsx` | REKAM ULANG | Penting | `A1-modal-ekspor.png` (audit R17, build lama) |
| SHOT-47 | 11 | Laporan kebutuhan material | `domain/reports/index.ts` | REKAM ULANG | Opsional | `B1-material.png` (audit R17, build lama) |
| SHOT-48 | 12 | Panel Data & Integritas | `panels/dataCenter.tsx` | BELUM ADA | Wajib | Belum pernah ada |
| SHOT-49 | 12 | Snapshot dan pemulihan | `panels/dataCenter.tsx` | BELUM ADA | Penting | Belum pernah ada |
| SHOT-50 | 12 | Konflik tab atau impor gagal | `state/project.ts`, tes `project-stale-storage` | BELUM ADA | Penting | Belum pernah ada |
| SHOT-51 | 12 | Benchmark proyek besar | `panels/dataCenter.tsx` | BELUM ADA | Opsional | Belum pernah ada |
| SHOT-52 | 13 | Informasi Proyek | `panels/pendukung.tsx` (`InfoProyekPanel`) | BELUM ADA | Wajib | Belum pernah ada |
| SHOT-53 | 14 | Panel Bantuan | `panels/laporan.tsx` (`BantuanDoc`) | REKAM ULANG | Wajib | `N9-panduan.png` (audit R17, build lama) |
| SHOT-54 | 14 | Daftar pintasan keyboard | `BantuanDoc`, `commands.tsx` | BELUM ADA | Penting | Belum pernah ada |
| SHOT-55 | 15 | Panel Validasi | `panels/pendukung.tsx` (`ValidasiPanel`) | BELUM ADA | Penting | Belum pernah ada |
| SHOT-56 | 15 | Panel Riwayat | `panels/pendukung.tsx` (`RiwayatPanel`) | BELUM ADA | Opsional | Belum pernah ada |
| SHOT-57 | 1 | Panel Lisensi (trial 14 hari / aktivasi offline) | `panels/Lisensi.tsx` | BELUM ADA | Penting | Belum pernah ada |

## Ringkasan

- Total rencana: 57 gambar.
- REKAM ULANG: 18 (SHOT-10, 11, 14, 15, 16, 17, 18, 19, 21, 27, 28, 34, 35, 38, 45, 46, 47, 53).
- BELUM ADA: 39.
- SIAP: 0.

Catatan: SHOT-21 memetakan dua gambar historis sekaligus (`C-Master.png` dan `I2-ahsp.png`).
