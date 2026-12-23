# Kerangka Panduan Pengguna — Titik Rancang Estimator 2027

Status: **KERANGKA (bukan panduan final, bukan PASS produk)**
Versi kerangka: DOC0-v1
Tanggal: 19 Desember 2026 WIB
Penyusun: worker MC4 DOC0 (attempt `DOC0-att1-370edc`)
Basis kode: `01a61e5b14605b803664d26c466f874900caea7e` (HEAD saat kerangka disusun)
Ruang lingkup tulis: `docs/panduan/` saja.

Dokumen ini adalah kerangka persiapan untuk panduan pengguna (mandat R7). Isinya memetakan
fitur yang **diketahui dari kode**, menandai bukti yang belum ada, dan merujuk tangkapan layar
yang **harus direkam ulang** atau belum pernah ada. Tidak ada klaim bahwa aplikasi lulus.

## 0. Aturan penyusunan dan bukti

1. Satu klaim panduan = satu sumber. Sumber yang sah: kode pada SHA yang disebut, hasil tes
   yang tersimpan, atau tangkapan layar dari build yang disebut beserta hash-nya.
2. Status bukti yang dipakai di seluruh dokumen:
   - `KODE` — perilaku hanya terbaca dari kode; belum dijalankan/diamati.
   - `TES` — ada tes otomatis yang menyentuh area ini (bukan bukti UI atau panduan).
   - `BUKTI-BUILD` — ada bukti eksekusi pada build yang sama (belum ada untuk kerangka ini).
   - `BELUM` — belum ada bukti apa pun.
3. Tangkapan layar wajib berasal dari build yang disebutkan. Berkas historis yang ditemukan
   di riwayat git berasal dari audit R17 (build lama), sehingga **hanya boleh dipakai sebagai
   acuan komposisi, bukan sebagai gambar final**; semuanya ditandai `REKAM ULANG`.
4. Panduan ini tidak menetapkan status kelulusan produk. Status akhir tetap milik pengawas
   dan pemilik produk.

## 1. Mulai cepat

Status bukti: `KODE` + `TES` (startup)
Sumber: `app/next/src/startup/`, `app/next/src/registry/commands.tsx` (`file.new`, `file.open`,
`file.sample`, `file.empty`), `app/next/tests/startup-2027.test.mjs`

Isi yang harus ditulis:

- Apa itu Titik Rancang Estimator NEXT: estimasi RAB, volume, jadwal, pengendalian, laporan.
- Perbedaan versi desktop (Tauri, berkas biner) dan versi browser (simulasi, unduhan).
- Membuka aplikasi pertama kali: splash, gerbang startup, proyek contoh vs proyek kosong.
- Lima langkah pertama: buat proyek → isi bab/pekerjaan → pilih harga/AHSP → hitung volume →
  cetak/ekspor.
- Aktivasi offline: **BELUM ADA bukti build** di repo ini (lihat Bab 16); panel Lisensi
  (`tool.lisensi`) dan kontraknya ada di kode, tetapi prosedur belum diuji pada build berjalan.

Tangkapan layar: SHOT-01, SHOT-02, SHOT-03, SHOT-57.
Perlu dibuktikan: urutan startup pada build ini, dialog Proyek Baru, tampilan proyek contoh.

## 2. Antarmuka dan navigasi dasar

Status bukti: `KODE`
Sumber: `app/next/src/shell/AppShell.tsx`, `shell/Ribbon.tsx`, `docking/`, `registry/commands.tsx`

Isi yang harus ditulis:

- Bagian jendela: title bar, ribbon, area dock, status bar, overlay dialog/menu/palet.
- Ribbon: 6 tab utama (Beranda, Estimasi, BIM, Jadwal & Kontrol, Laporan, Tampilan) dan
  4 tab kontekstual (Alat Model, Alat Jadwal, Alat Laporan, Alat Volume) yang muncul sesuai
  panel fokus.
- Panel: 40 panel terdaftar (12 dokumen + 28 alat; rincian di Lampiran A), buka/tutup/maksimalkan.
- Palet perintah `Ctrl+K`, pencarian perintah `Ctrl+O` tidak berlaku (itu Buka Proyek).
- Kunci konteks panel (`Alt+L`) untuk membandingkan dua pekerjaan.

Tangkapan layar: SHOT-04, SHOT-05, SHOT-06, SHOT-07.
Perlu dibuktikan: tab kontekstual benar-benar muncul per panel, perilaku palet di build ini.

## 3. Ruang kerja (workspace dan docking)

Status bukti: `KODE`
Sumber: `app/next/src/state/layout.ts`, `docking/model.ts`, `commands.tsx` (`ws.*`, `panel.*`),
`app/next/tests/a23-integrasi.test.ts` (sebagian)

Isi yang harus ditulis:

- Workspace bawaan: Estimasi, Analisa, QTO, BIM, Plan, Lapor; workspaces kustom.
- Simpan / simpan sebagai / ganti nama / hapus / reset / pulihkan layout sebelumnya.
- Seret tab vs seret kelompok; dock, float, auto-hide, gabung, pisah; batalkan dengan `Esc`.
- Maksimalkan panel (`Alt+Shift+Enter`), kunci layout, tarik kembali panel floating.
- Susunan tersimpan otomatis per workspace; data proyek tidak berubah karena layout.

Tangkapan layar: SHOT-08, SHOT-09.
Perlu dibuktikan: semua aksi menu workspace, pemulihan layout setelah restart.

## 4. Proyek dan Multi RAB

Status bukti: `KODE` + `TES`
Sumber: `app/next/src/panels/MultiWorkspace.tsx`, `multiO2*.tsx`, `state/project.ts`,
`app/next/tests/a23-integrasi.test.ts`, `project-stale-storage.test.ts`,
`app/next/src/registry/meta.ts` (`tool.nav`, `tool.multinav`)

Isi yang harus ditulis:

- Proyek baru, buka/pilih proyek, buka proyek contoh/kosong, duplikasi, tutup proyek.
- Struktur proyek multi-gedung: lokasi → gedung → RAB/sheet; tab sheet aktif.
- Navigator Proyek: pohon node, parameter node, sheet aktif, pindah sheet.
- Konflik tab: tab dengan snapshot tertinggal ditolak; satu tab aktif dianjurkan.
- Perbedaan `.trnext.json` (JSON proyek) dengan cadangan/snapshot.

Tangkapan layar: SHOT-10, SHOT-11, SHOT-12, SHOT-13.
Perlu dibuktikan: pembuatan multi-gedung, perpindahan sheet, pesan konflik tab.

## 5. Menyusun RAB

Status bukti: `KODE` + `TES` (domain)
Sumber: `app/next/src/panels/RabDocument.tsx`, `rabActions.ts`, `state/project.ts`,
`registry/commands.tsx` (`rab.*`), `P9/tests/`

Isi yang harus ditulis:

- Grid RAB: bab, sub bab, pekerjaan; indent/outdent, naik/turun, duplikasi, pindah bab.
- Edit sel seperti spreadsheet: panah, `Enter`/`F2`, `Tab`, `Esc`, `Ctrl+D`.
- Rumus volume sederhana (`=2*3,5`) dan formula bar.
- Kode AHSP dengan saran otomatis; ambil analisa dari Database Master (klik ganda).
- Tempel dari Excel + pratinjau; impor CSV/TSV.
- Cari di RAB (`Ctrl+F`), cari & ganti lintas proyek (`Ctrl+H`, satu transaksi undo).
- Panel pendukung: Properties, Catatan, Validasi, Riwayat, Distribusi Biaya, Kebutuhan Sumber Daya.
- Rekapitulasi: rekap per bab, PPN, pembulatan, terbilang.

Tangkapan layar: SHOT-14, SHOT-15, SHOT-16, SHOT-17, SHOT-18, SHOT-19, SHOT-20.
Perlu dibuktikan: rumus volume, undo/redo, kunci baris, pratinjau tempel pada build ini.

## 6. Harga, AHSP, dan pustaka

Status bukti: `KODE` (sebagian `TES`)
Sumber: `app/next/src/panels/estimasi.tsx`, `PustakaHarga.tsx`, `CatalogReview.tsx`,
`UniversalHsd.tsx`, `PustakaVersi.tsx`, `PustakaImpor.tsx`, `registry/meta.ts`
(`doc.database`, `tool.db`, `tool.ahsp`, `tool.catalog`, `tool.pustaka`)

Isi yang harus ditulis:

- Database Master: tab AHSP, Upah, Bahan, Alat; struktur harga dan satuan.
- Detail AHSP pekerjaan aktif; menerapkan analisa ke RAB.
- Penjelajah Pustaka Harga (read-only), sumber harga, kebutuhan harga RAB aktif.
- Review Harga Katalog: pratinjau dampak, pengecualian, harga manual/draf.
- Universal HSD dan versi pustaka; impor pustaka/cadangan Arena (`trdb-proyek/2`).
- Peringatan: pustaka harga lokal di repo publik kosong; angka simulasi bukan penawaran.

Tangkapan layar: SHOT-21, SHOT-22, SHOT-23, SHOT-24, SHOT-25, SHOT-26.
Perlu dibuktikan: alur harga manual vs katalog, impor pustaka, konflik versi.

## 7. Volume, BBS, dan ekspor volume

Status bukti: `KODE` + `TES` (P9 volume)
Sumber: `app/next/src/panels/volumeP2.tsx`, `volumeP4.tsx`, `volumeP5.tsx`,
`volumeP8.tsx`, `volumeP9.tsx`, `registry/meta.ts` (`tool.vol*`, `tool.calc`, `tool.bbs`),
`P9/tests/1-kolom-referensi.test.ts` … `4-rab-pdf-xlsx.test.ts`

Isi yang harus ditulis:

- Rincian Volume: baris perhitungan, sketsa, rumus, satuan.
- Kalkulator Volume bergambar; Parameter & Templat Volume (K1, dinding, galian, ...).
- Referensi Volume: graf antar baris/pekerjaan/sheet, rantai nilai, putus ke manual.
- Audit Volume: validasi final, riwayat, jejak relasi; draf tetap dapat disimpan.
- BBS: pembesian per mark, diameter, kait, sambungan.
- Ekspor Dokumen 08/09: PDF A4/F4/A3 dan Excel multi-sheet.

Tangkapan layar: SHOT-27, SHOT-28, SHOT-29, SHOT-30, SHOT-31, SHOT-32, SHOT-33.
Perlu dibuktikan: siklus referensi, audit final vs draf, ekspor lalu baca ulang.

## 8. BIM dan quantity takeoff (opsional)

Status bukti: `KODE` + `TES` (sinkronisasi)
Sumber: `app/next/src/panels/bim.tsx`, `bimCenter.tsx`, `adapters/bim.ts`,
`app/next/tests/bim-sync.test.mjs`, `registry/meta.ts` (`doc.bim`, `tool.bim`, `tool.els`,
`tool.elprop`, `tool.rules`)

Isi yang harus ditulis:

- BIM sepenuhnya opsional; workspace Estimasi tidak menampilkan model.
- BIM Center: model browser, rules, QTO, perubahan, duplikasi.
- Impor konektor Revit JSON; impor IFC STEP **metadata saja** (bukan triangulasi geometri).
- Panel: Model 3D, Daftar Elemen, Properti Elemen, Measurement Rules.
- Timeline 4D menghubungkan model dengan jadwal.
- Batas: `next_compute/src/volume_p3.rs` memiliki stub `unimplemented!()`; jangan dijanjikan.

Tangkapan layar: SHOT-34, SHOT-35, SHOT-36, SHOT-37, SHOT-38.
Perlu dibuktikan: impor JSON contoh, pemetaan rules → pekerjaan, isolasi elemen.

## 9. Jadwal, CPM, dan 4D

Status bukti: `KODE`
Sumber: `app/next/src/panels/plan.tsx`, `control.tsx`, `registry/meta.ts` (`doc.jadwal`,
`doc.planning`, `tool.tl`), `commands.tsx` (`tl.*`, `jadwal.*`)

Isi yang harus ditulis:

- WBS, Gantt, Kurva S (simulasi distribusi linear di dalam aktivitas).
- Planning & CPM: aktivitas, dependensi, kalender, baseline, sumber daya.
- Timeline 4D: putar simulasi, warna status elemen pada model.
- Batasan: jadwal per RAB; tampilan Kendali gabungan (temuan P1-01 masih parsial).

Tangkapan layar: SHOT-39, SHOT-40.
Perlu dibuktikan: perhitungan CPM pada fixture, kurva S, simulasi 4D.

## 10. Pengendalian biaya dan EVM (5D)

Status bukti: `KODE`
Sumber: `app/next/src/panels/control.tsx`, `EvmReport.tsx`, `registry/meta.ts`
(`doc.kontrol`, `doc.commercial`, `tool.cost`), `STATUS-AUDIT.md` (P0-05, P1-01)

Isi yang harus ditulis:

- Progres, nilai terlaksana, biaya aktual, varian; laporan EVM.
- Cost Control 5D: opname, termin, pembayaran, cash flow, final account.
- Catatan temuan: pemetaan kegiatan pekerjaan bebas dan nilai jadwal masih terbuka.

Tangkapan layar: SHOT-41, SHOT-42.
Perlu dibuktikan: angka contoh konsisten antar panel dan laporan.

## 11. Laporan dan cetak

Status bukti: `KODE` + `TES` (domain laporan)
Sumber: `app/next/src/panels/laporan.tsx`, `printDoc.ts`, `printPdf.ts`,
`domain/reports/index.ts` (60 dokumen), `app/next/tests/reports-g1..g7`,
`dokumen60-*.test.ts`, `print-l6-a15.test.mjs`, `export-print-l96.test.mjs`

Isi yang harus ditulis:

- Pratinjau Laporan dan Parameter Laporan.
- Katalog 60 dokumen (Lampiran E): 19 Perencanaan, 7 Penawaran, 7 Pelaksanaan,
  17 Pengendalian, 10 BIM.
- Cetak/PDF (`Ctrl+P`), simpan PDF offline (`Ctrl+Shift+P`), ekspor CSV/XLSX.
- Perbedaan isi workbook desktop vs browser (lihat panel Data & Integritas).
- Catatan temuan: P1-02 terverifikasi di Chromium, **native Windows belum**; verifikator
  zlib masih salah negatif.

Tangkapan layar: SHOT-43, SHOT-44, SHOT-45, SHOT-46, SHOT-47.
Perlu dibuktikan: semua halaman PDF, angka 790.000,00 pada contoh, tidak ada halaman kosong.

## 12. Data, penyimpanan, dan pemulihan

Status bukti: `KODE` + `TES`
Sumber: `app/next/src/panels/dataCenter.tsx`, `state/project.ts`, `adapters/desktop.ts`,
`adapters/xlsx.ts`, `app/next/tests/n4-json-converter.test.ts`, `n5-snapshot.test.ts`,
`n6-integration.test.ts`, `import-rollback.test.ts`, `project-stale-storage.test.ts`,
`excel-save-pick.test.mjs`, `desktop-contract.test.mjs`

Isi yang harus ditulis:

- Simpan terverifikasi, snapshot mandiri, pemulihan selalu menjadi proyek baru.
- Ekspor/impor proyek JSON; impor Excel/CSV/TSV lewat pratinjau yang sama.
- Konversi N4 dengan loss report; tidak ada bidang dibuang diam-diam.
- Konflik tab dan rollback impor gagal (undo/redo dipulihkan).
- Benchmark proyek besar (25.000 baris) terpisah dari data pengguna.
- Batas browser vs desktop; Windows native belum diuji (G0-01 BLOCKED).

Tangkapan layar: SHOT-48, SHOT-49, SHOT-50, SHOT-51.
Perlu dibuktikan: snapshot → pulihkan, impor gagal, dua tab, benchmark pada build ini.

## 13. Identitas dan pengaturan proyek

Status bukti: `KODE`
Sumber: `app/next/src/panels/pendukung.tsx` (`InfoProyekPanel`), `adapters/national.ts`,
`state/settings`

Isi yang harus ditulis:

- Identitas proyek: nama, lokasi, pemilik/penyedia bila ada.
- Overhead, profit, PPN; format angka Indonesia; mata uang.
- Satuan dan presisi yang dipakai di RAB dan laporan.

Tangkapan layar: SHOT-52.
Perlu dibuktikan: perubahan pengaturan langsung tercermin di rekap dan laporan.

## 14. Bantuan, palet perintah, dan pintasan

Status bukti: `KODE`
Sumber: `app/next/src/panels/laporan.tsx` (`BantuanDoc`), `registry/commands.tsx`
(`help.open`, `view.palette`)

Isi yang harus ditulis:

- Panel Bantuan: panduan singkat, peta hubungan panel, pintasan, tabel seluruh panel.
- `Ctrl+K` untuk cari perintah; `Alt+Q` alternatif.
- Daftar pintasan per area (RAB, panel, tampilan).
- Temuan: teks Bantuan di aplikasi merujuk `docs/PUTARAN-6.md` yang **tidak ada** di repo
  ini; panduan final harus menggantikan rujukan itu.

Tangkapan layar: SHOT-53, SHOT-54.
Perlu dibuktikan: semua pintasan yang tertulis benar-benar aktif.

## 15. Mengatasi masalah dan melaporkan bug

Status bukti: `KODE` (sebagian `TES`)
Sumber: `app/next/src/panels/pendukung.tsx` (`ValidasiPanel`, `RiwayatPanel`),
`BUGS.md`, `report` skill (alur lapor), `dataCenter.tsx`

Isi yang harus ditulis:

- Panel Validasi: daftar masalah data (harga kosong, volume nol, satuan).
- Panel Riwayat: jejak perubahan proyek.
- Proyek tidak terbuka / data tidak tersimpan / tab konflik: langkah aman (salin proyek,
  jangan menimpa), pemulihan snapshot, dan kapan berhenti.
- Cara melapor: kumpulkan versi, SHA, langkah reproduksi, log; ekspor diagnostik tersaring
  tanpa isi proyek/identitas pelanggan/kunci (mandat R7).
- Tautan ke berkas panduan ini dan ke batas versi browser.

Tangkapan layar: SHOT-55, SHOT-56.
Perlu dibuktikan: prosedur pemulihan nyata, bukan teoretis.

## 16. Batasan yang wajib dinyatakan

Status bukti: `KODE` (dari README dan STATUS-AUDIT)
Sumber: `README.md`, `STATUS-AUDIT.md`, `AUDIT-RILIS.md`, `RELEASE-CHECKLIST.md`

Daftar batasan yang harus muncul eksplisit di panduan:

1. Ini kandidat pengembangan, **bukan rilis** dan bukan PASS.
2. Sumber publik hanya berisi simulasi; pustaka harga lokal kosong; splash digantikan gradasi.
3. Versi browser memakai penyimpanan browser, bukan pengganti berkas proyek desktop.
4. Model BIM bawaan dan buku harga adalah data simulasi berlabel.
5. IFC STEP baru membaca metadata entitas, bukan triangulasi geometri.
6. Kurva S dan histogram memakai distribusi linear di dalam aktivitas.
7. Windows native (simpan, DPI, dua monitor, dialog OS, installer) belum diverifikasi.
8. Lisensi/aktivasi offline belum memiliki bukti di repo ini.
9. Jangan memakai harga simulasi untuk penawaran.

## 17. Rencana pengujian panduan (R7)

Checklist yang harus dijalankan sebelum panduan dianggap selesai (semua **BELUM**):

- [ ] Panduan diuji oleh pengguna yang belum mengenal aplikasi; catat waktu dan hambatan.
- [ ] Setiap tangkapan layar dibuat dari build bernama dan hash-nya dicatat.
- [ ] Setiap bab memiliki minimal satu bukti eksekusi (bukan hanya kode).
- [ ] Prosedur impor, pemulihan, dan konflik penyimpanan diuji ulang di mesin terisolasi.
- [ ] Aktivasi offline diuji bila alurnya tersedia (R2).
- [ ] Ekspor diagnostik tersaring diuji tidak memuat data proyek/identitas/kunci.
- [ ] Semua temuan P0/P1 yang memengaruhi panduan ditandai atau diselesaikan.

## Lampiran A. Peta panel ke bab

Semua 40 panel dari `app/next/src/registry/meta.ts` dipetakan berikut. Kolom "Bukti"
memakai label Bab 0.

| Panel ID | Nama | Kategori | Bab | Bukti |
|---|---|---|---|---|
| doc.rab | RAB | Estimasi | 5 | KODE |
| doc.ahsp | Analisa Harga | Estimasi | 6 | KODE |
| doc.rekap | Rekapitulasi | Estimasi | 5 | KODE |
| doc.jadwal | Jadwal | Jadwal & Kontrol | 9 | KODE |
| doc.kontrol | Pengendalian Biaya | Jadwal & Kontrol | 10 | KODE |
| doc.laporan | Pratinjau Laporan | Laporan | 11 | KODE |
| doc.database | Database Harga & AHSP | Estimasi | 6 | KODE |
| doc.bim | BIM Quantity Takeoff | BIM | 8 | KODE |
| doc.planning | Planning & CPM | Jadwal & Kontrol | 9 | KODE |
| doc.commercial | Cost Control 5D | Jadwal & Kontrol | 10 | KODE |
| doc.data | Data & Integritas | Proyek | 12 | KODE |
| doc.bantuan | Bantuan | Alat bantu | 14 | KODE |
| tool.nav | Navigator | Proyek | 4 | KODE |
| tool.multinav | Navigator Proyek | Proyek | 4 | KODE |
| tool.db | Database Master | Estimasi | 6 | KODE |
| tool.props | Properties | Estimasi | 5 | KODE |
| tool.ahsp | Detail AHSP | Estimasi | 6 | KODE |
| tool.vol | Rincian Volume | Volume | 7 | KODE |
| tool.volp5 | Parameter & Templat Volume | Volume | 7 | KODE |
| tool.volref | Referensi Volume | Volume | 7 | KODE |
| tool.volaudit | Audit Volume | Volume | 7 | KODE |
| tool.volexport | Ekspor Dokumen 08/09 | Laporan | 7 | KODE |
| tool.calc | Kalkulator Volume | Volume | 7 | KODE |
| tool.valid | Validasi | Alat bantu | 15 | KODE |
| tool.note | Catatan | Alat bantu | 5 | KODE |
| tool.hist | Riwayat | Alat bantu | 15 | KODE |
| tool.bim | Model BIM | BIM | 8 | KODE |
| tool.els | Daftar Elemen | BIM | 8 | KODE |
| tool.elprop | Properti Elemen | BIM | 8 | KODE |
| tool.rules | Measurement Rules | BIM | 8 | KODE |
| tool.chart | Distribusi Biaya | Estimasi | 5 | KODE |
| tool.cost | Biaya & Progres | Jadwal & Kontrol | 10 | KODE |
| tool.tl | Timeline 4D | Jadwal & Kontrol | 9 | KODE |
| tool.lap | Parameter Laporan | Laporan | 11 | KODE |
| tool.bbs | Bar Bending Schedule | Volume | 7 | KODE |
| tool.resources | Kebutuhan Sumber Daya | Estimasi | 5 | KODE |
| tool.info | Informasi Proyek | Proyek | 13 | KODE |
| tool.catalog | Harga Katalog | Estimasi | 6 | KODE |
| tool.pustaka | Penjelajah Pustaka Harga | Estimasi | 6 | KODE |
| tool.lisensi | Lisensi | Proyek | 1 | KODE |

## Lampiran B. Daftar tangkapan layar

Rincian lengkap ada di `docs/panduan/DAFTAR-TANGKAPAN-LAYAR.md`. Ringkasan: tidak ada satu pun
berkas gambar di HEAD; 20 gambar historis dari audit R17 hanya ada di riwayat git dan harus
direkam ulang. Tidak ada tangkapan layar berstatus siap.

## Lampiran C. Istilah

| Istilah | Arti ringkas |
|---|---|
| RAB | Rencana Anggaran Biaya |
| AHSP | Analisa Harga Satuan Pekerjaan |
| HSD | Harga Satuan Dasar |
| BBS | Bar Bending Schedule (pembesian) |
| QTO | Quantity Takeoff dari model BIM |
| EVM | Earned Value Management |
| CPM | Critical Path Method |
| Multi RAB | Banyak RAB dalam satu proyek multi-gedung |
| Sheet | Satu lembar RAB di dalam proyek |
| Workspace | Susunan panel yang tersimpan |
| Snapshot | Salinan mandiri proyek untuk pemulihan |

## Lampiran D. Celah dokumentasi yang ditemukan

1. `docs/PUTARAN-6.md` dirujuk oleh panel Bantuan dalam aplikasi, tetapi tidak ada di repo
   (juga tidak pernah ada di riwayat git). Panduan final harus menggantikan rujukan ini.
2. Tidak ada berkas gambar di HEAD dan tidak ada panduan pengguna final.
3. Semua bab berada pada bukti `KODE`; belum ada bukti `BUKTI-BUILD` untuk panduan.
4. Alur aktivasi offline, Windows native, dan beta manusia belum tersedia untuk didokumentasikan.

## Lampiran E. Katalog 60 dokumen laporan

Dari `app/next/src/domain/reports/index.ts` (`REPORT60_META`): 19 Perencanaan (01–19),
7 Penawaran (20–26), 7 Pelaksanaan (27–33), 17 Pengendalian (34–50), 10 BIM (51–60).
Nama lengkap tiap dokumen ditulis di panduan final, bukan di kerangka ini.
