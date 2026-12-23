# Panduan Pengguna — Titik Rancang Estimator 2027

Status: **PANDUAN KERJA (bukan PASS produk, bukan rilis)**
Versi panduan: R7-v1
Tanggal: 20 Desember 2026 WIB
Penyusun: worker MC4 R7 (attempt `R7-att1-5ac318`)
Basis kode: `19d99e79e775463f834518f72a9a1ec5592cc2ec` (HEAD saat panduan disusun)
Ruang lingkup tulis: `docs/panduan/`

Panduan ini melanjutkan [KERANGKA-PANDUAN.md](KERANGKA-PANDUAN.md) (DOC0) menjadi isi yang
dapat dipakai. Setiap klaim ditandai sumbernya. Panduan ini **bukan** pernyataan bahwa
produk sudah lulus, aman, atau boleh dirilis: aplikasi adalah kandidat pengembangan.

## 0. Cara membaca, label bukti, dan verifikasi

Label bukti yang dipakai di seluruh panduan:

| Label | Arti |
|---|---|
| `KODE` | Perilaku dibaca dari kode pada SHA di atas; belum diamati di layar. |
| `TES` | Ada tes otomatis yang menyentuh area ini; bukan bukti UI atau panduan. |
| `BUKTI-BUILD` | Ada bukti eksekusi pada build yang sama (SHA + hash). Belum ada untuk panduan ini. |
| `BELUM` | Belum ada bukti apa pun. |

Aturan yang sama dengan kerangka:

1. Satu klaim = satu sumber (kode pada SHA, hasil tes tersimpan, atau tangkapan layar
   dari build bernama).
2. Tangkapan layar harus berasal dari build yang disebut dan hash-nya dicatat.
   **Belum ada satu pun tangkapan layar siap**; rincian [DAFTAR-TANGKAPAN-LAYAR.md](DAFTAR-TANGKAPAN-LAYAR.md).
3. Bahan yang belum diuji ditandai `BELUM`, bukan disembunyikan.
4. Panduan tidak menetapkan status kelulusan. Status akhir milik pengawas dan pemilik produk.

Verifikasi mekanis dokumen ini (tanpa dependensi npm):

```powershell
node docs/panduan/cek-kerangka.mjs
node docs/panduan/cek-panduan.mjs
node --test docs/panduan/tools/ekspor-diagnostik.test.mjs
```

---

## 1. Mulai cepat

Status bukti: `KODE` + `TES` (startup)
Sumber: `app/next/src/startup/`, `app/next/src/registry/commands.tsx` (`file.new`,
`file.open`, `file.sample`, `file.empty`), `app/next/tests/startup-2027.test.mjs`,
`app/next/src/data/sample.ts`

### 1.1 Apa itu aplikasi ini

Titik Rancang Estimator NEXT adalah aplikasi estimasi RAB, volume, jadwal, pengendalian
biaya, BIM quantity takeoff, dan laporan dalam satu data proyek. Aplikasi tersedia dalam
dua shell:

- **Desktop (Tauri/WebView2):** berkas proyek di disk, dialog OS, penyimpanan biner.
- **Browser (Next):** penyimpanan browser (`localStorage`) dan unduhan berkas.

Keduanya memakai antarmuka dan mesin hitung yang sama. Batas tiap shell ditulis di Bab 16.

### 1.2 Pertama kali membuka

1. Splash tampil lebih dulu. Persentase berasal dari unit kerja nyata yang selesai
   (`createStartupRunner` di `startup/units.ts`), bukan durasi tetap. Jangan menutup
   jendela saat splash berjalan.
2. Setelah shell siap, gerbang startup menampilkan pilihan membuka contoh atau proyek
   kosong (`AppShell.tsx`). Bila shell gagal dimuat, splash berubah menjadi status gagal
   dengan tombol coba lagi; muat ulang aplikasi juga dapat dipakai.
3. Pilih **Proyek Contoh** untuk mengenal antarmuka, atau **Proyek Kosong** untuk mulai
   dari nol.

### 1.3 Lima langkah pertama

1. **Buat proyek:** `Berkas › Proyek Baru…` (`Alt+N`). Isi nama, lokasi, dan isi awal
   (RAB kosong atau struktur 12 bab standar). Lembar RAB langsung terbuka.
2. **Isi bab dan pekerjaan:** `Tambah Bab` (`Alt+B`), `Tambah Sub Bab` (`Alt+U`), atau
   `Tambah Pekerjaan` (`Insert`).
3. **Pilih harga/AHSP:** ketik kode AHSP pada kolom kode, atau klik ganda analisa di
   Database Master (Bab 6). Harga manual juga dapat diketik langsung.
4. **Hitung volume:** isi kolom volume, atau buka Rincian Volume dan susun baris
   perhitungan dari dimensi (Bab 7).
5. **Cetak atau ekspor:** `Ctrl+P` untuk cetak/PDF, `Ctrl+Shift+P` untuk simpan PDF
   offline, atau ekspor workbook dari Data & Integritas (Bab 11).

### 1.4 Aktivasi offline (lisensi)

Status bukti: `KODE` + `TES` (tes lisensi ada; tidak dijalankan pada attempt ini);
`BUKTI-BUILD`: `BELUM`. Kebijakan komersial masih menunggu keputusan pemilik.

- Trial berjalan **14 × 24 jam** sejak aplikasi pertama dijalankan.
- Lisensi **lifetime** adalah berkas JSON bertanda tangan Ed25519 `*.trlic.json`,
  diverifikasi **sepenuhnya offline** dengan kunci publik yang dibundel. Tidak ada server.
- Buka panel **Lisensi** (registry `tool.lisensi`, grup Proyek; juga `Ctrl+K` →
  "Lisensi") untuk melihat status, menyalin permintaan aktivasi, mengimpor berkas
  lisensi, atau menghapus lisensi dari pemasangan ini.
- Impor berkas: tombol impor di panel Lisensi. Di desktop memakai dialog berkas OS;
  di browser memakai pemilih berkas HTML.
- Kunci privat tidak pernah ada di repo ini. Alat penerbit berada di area privat.

Batas waktu offline (dari [docs/lisensi/BATAS-OFFLINE.md](../lisensi/BATAS-OFFLINE.md)):
jam mundur tidak memperpanjang trial, tetapi penghapusan data aplikasi atau jam maju
dapat memperpendek/mengulang masa uji. Lisensi lifetime tidak bergantung waktu dan dapat
diimpor ulang. **Kegagalan lisensi tidak menghapus atau mengunci proyek.**
Kebijakan setelah trial berakhir (K5) belum diputuskan pemilik; lihat
[docs/lisensi/KEPUTUSAN-PEMILIK.md](../lisensi/KEPUTUSAN-PEMILIK.md).

Tangkapan layar: SHOT-01, SHOT-02, SHOT-03, SHOT-57 (semua `BELUM ADA`).

---

## 2. Antarmuka dan navigasi dasar

Status bukti: `KODE`
Sumber: `app/next/src/shell/AppShell.tsx`, `shell/Ribbon.tsx`, `docking/`,
`registry/commands.tsx`, `registry/meta.ts`

### 2.1 Bagian jendela

- **Bilah judul:** nama aplikasi dan proyek aktif.
- **Ribbon:** 6 tab utama (Beranda, Estimasi, BIM, Jadwal & Kontrol, Laporan, Tampilan)
  dan 4 tab kontekstual (Alat Model, Alat Jadwal, Alat Laporan, Alat Volume) yang muncul
  mengikuti panel yang sedang fokus.
- **Area dock:** tempat panel dan dokumen dibuka, dipisah, digabung, atau dilepas.
- **Bilah status:** ringkasan proyek/pilihan dan pesan singkat.
- **Overlay:** dialog, menu, palet perintah, dan notifikasi *toast*.

### 2.2 Panel

Ada **40 panel terdaftar** (12 dokumen + 28 alat) di `registry/meta.ts`. Semuanya
dipetakan ke bab panduan di Lampiran A kerangka; daftar lengkap ada di panel Bantuan
(`F1`) dan di [KERANGKA-PANDUAN.md](KERANGKA-PANDUAN.md) Lampiran A. Panel dibuka lewat
ribbon, menu Tampilan › Panel, Navigator, atau palet perintah.

### 2.3 Mencari perintah

- `Ctrl+K` membuka palet perintah; `Alt+Q` alternatif.
- Ketik sebagian judul perintah, lalu `Enter`.
- Palet memuat perintah panel (`open:<id>`) dan perintah kerja (`rab.*`, `file.*`, `ws.*`).

### 2.4 Kunci konteks panel

`Alt+L` (atau ikon gembok pada bilah konteks panel) mengunci panel aktif agar berhenti
mengikuti pilihan. Dipakai untuk membandingkan dua pekerjaan tanpa kehilangan panel
pembanding.

Tangkapan layar: SHOT-04, SHOT-05, SHOT-06, SHOT-07 (semua `BELUM ADA`).
Belum dibuktikan: tab kontekstual benar-benar muncul per panel di build berjalan.

---

## 3. Ruang kerja (workspace dan docking)

Status bukti: `KODE`
Sumber: `app/next/src/state/layout.ts`, `docking/model.ts`, `commands.tsx` (`ws.*`,
`panel.*`), sebagian `app/next/tests/a23-integrasi.test.ts`

### 3.1 Workspace

- Workspace bawaan: **Estimasi, Analisa, QTO, BIM, Plan, Lapor** (`PRESETS`).
- Workspace menyimpan susunan panel per workspace; data proyek tidak berubah karena
  layout.
- Perintah `ws.*`: buka workspace (`Alt+Shift+1` … sesuai jumlah workspace), simpan
  sebagai, ganti nama, hapus, reset, dan pulihkan layout sebelumnya.

### 3.2 Menata panel

- **Seret tab** = pindahkan satu panel; **seret area kosong bilah tab** = pindahkan
  seluruh kelompok.
- Lepas di tengah panel lain untuk menggabung sebagai tab, di tepi untuk membelah,
  di penanda tepi layar untuk dock, atau di luar area kerja untuk floating.
  `Esc` membatalkan.
- Tanpa seret: klik kanan tab atau tombol `⋮` → Dock ke sisi, Pisahkan, Gabung dengan,
  Float, Auto-hide, Maksimalkan.
- `Alt+Shift+M` menu panel aktif, `Alt+Shift+F` lepas floating, `Alt+Shift+H` auto-hide,
  `Alt+W` tutup panel, `Alt+Shift+Enter` maksimalkan/restore.
- `F6` / `Shift+F6` berpindah kelompok panel; `Ctrl+PageDown` / `Ctrl+PageUp` berpindah
  tab dalam kelompok.
- Klik ganda pembatas = samakan ukuran.

### 3.3 Pemulihan layout

Susunan tersimpan otomatis per workspace. `Reset` mengembalikan bawaan tanpa menyentuh
data proyek. Pemulihan layout setelah restart belum diuji pada build berjalan.

Tangkapan layar: SHOT-08, SHOT-09 (semua `BELUM ADA`).

---

## 4. Proyek dan Multi RAB

Status bukti: `KODE` + `TES`
Sumber: `app/next/src/panels/MultiWorkspace.tsx`, `multiO2*.tsx`, `state/project.ts`,
`data/sample.ts`, `app/next/tests/a23-integrasi.test.ts`,
`project-stale-storage.test.ts`, `registry/meta.ts` (`tool.nav`, `tool.multinav`)

### 4.1 Membuat dan membuka proyek

- **Proyek Baru** (`Alt+N`): nama, lokasi, dan isi awal (RAB kosong atau struktur bab
  standar). Proyek langsung masuk ke lembar RAB.
- **Buka / Pilih Proyek** (`Ctrl+O`): daftar proyek pada penyimpanan aplikasi.
- **Buka Proyek Contoh** (`Berkas › Buka Proyek Contoh`): proyek contoh bawaan
  "Pembangunan Gedung Kantor 3 Lantai" dengan data sintetis (`P-CONTOH`).
- **Buka Proyek Kosong**: proyek uji pengguna baru (`P-KOSONG`), tersedia setelah dibuat.
- **Simpan** (`Ctrl+S`) dan **Simpan Sebagai** (`Ctrl+Shift+S`): di desktop memakai
  dialog OS; di browser mengunduh berkas.

### 4.2 Struktur Multi RAB

Proyek multi-gedung memakai pohon **lokasi → gedung → RAB/sheet**:

- `multiRab.nodes`: daftar node dengan `kind` `lokasi`, `gedung`, atau `rab`.
- `multiRab.sheets`: isi tiap RAB; `multiRab.activeId` menunjuk sheet aktif.
- **Navigator Proyek** (`tool.multinav`) menampilkan pohon, parameter node, dan sheet
  aktif; **Navigator** (`tool.nav`) untuk navigasi pekerjaan pada RAB aktif.

### 4.3 Format penyimpanan

| Keadaan | Tempat |
|---|---|
| Proyek aktif (browser) | `localStorage` kunci `tr.project.v1` |
| Berkas proyek | `.trnext.json` (amplop `app`, `schema`, `project`) |
| Snapshot mandiri | `localStorage` kunci `tr.snapshot.<milidetik>` |
| Lisensi / trial | `tr.license.v1` / `tr.trial.v1` |

Snapshot berbeda dari berkas proyek: snapshot adalah salinan mandiri untuk pemulihan,
selalu dipulihkan sebagai **proyek baru**.

### 4.4 Konflik tab dan penyimpanan

Satu tab aktif dianjurkan untuk satu proyek. Tab dengan snapshot tertinggal (revisi
tersimpan berubah di tab lain) **ditolak**, tidak menimpa diam-diam
(`project-stale-storage.test.ts`, P0-04). Perbandingan-dan-tulis simultan belum atomik;
risiko kehilangan data tetap terbuka menurut [STATUS-AUDIT.md](../../STATUS-AUDIT.md).
Prosedur aman ada di Bab 12 dan Bab 15.

Tangkapan layar: SHOT-10, SHOT-11, SHOT-12, SHOT-13 (10 dan 11 `REKAM ULANG`, 12 dan 13 `BELUM ADA`).

---

## 5. Menyusun RAB

Status bukti: `KODE` + `TES` (domain)
Sumber: `app/next/src/panels/RabDocument.tsx`, `rabActions.ts`, `state/project.ts`,
`registry/commands.tsx` (`rab.*`), `P9/tests/`

### 5.1 Grid RAB

- Struktur berjenjang: bab → sub bab → pekerjaan. Level baris tersimpan pada `level`.
- Perintah baris: `Alt+B` tambah bab, `Alt+U` tambah sub bab, `Insert` tambah pekerjaan,
  `Ctrl+Delete` hapus, `Alt+ArrowUp` / `Alt+ArrowDown` pindah, `Alt+Shift+ArrowRight` /
  `Alt+Shift+ArrowLeft` masuk/keluar tingkat.
- `Ctrl+D` isi ke bawah dari baris pertama seleksi.

### 5.2 Edit sel

- Panah berpindah sel; `Enter` atau `F2` mengubah; langsung mengetik juga mengubah;
  `Tab` ke kanan; `Esc` batal; `Ctrl+Z` / `Ctrl+Y` urungkan/ulangi.
- Kolom volume menerima rumus sederhana, misalnya `=2*3,5` (desimal koma).
- `Ctrl+F` mencari di RAB; `Ctrl+H` cari & ganti lintas proyek dalam satu transaksi undo.
- `Ctrl+G` menuju baris aktif; `Spasi` melipat/membuka kelompok.

### 5.3 Harga dan AHSP

- Ketik kode AHSP di kolom kode (ada saran otomatis) atau klik ganda analisa pada
  Database Master untuk menerapkannya ke pekerjaan aktif.
- Harga manual dapat diketik; asal harga ditandai per baris (lihat Bab 6).

### 5.4 Tempel dan impor

- Tempel dari Excel dengan pratinjau validasi.
- Impor CSV/TSV dari Data & Integritas atau menu impor; pratinjau sama dengan tempel.

### 5.5 Rekapitulasi

- Panel Rekapitulasi: rekap per bab, PPN, pembulatan, terbilang.
- Overhead, profit, PPN diatur di Informasi Proyek (Bab 13).

### 5.6 Panel pendukung

Properties, Catatan, Validasi, Riwayat, Distribusi Biaya, dan Kebutuhan Sumber Daya
mengikuti baris RAB yang dipilih (kecuali dikunci dengan `Alt+L`).

Tangkapan layar: SHOT-14 … SHOT-20 (14-19 `REKAM ULANG`, 20 `BELUM ADA`).
Belum dibuktikan di build berjalan: rumus volume, undo/redo, kunci baris, pratinjau tempel.

---

## 6. Harga, AHSP, dan pustaka

Status bukti: `KODE` (sebagian `TES`)
Sumber: `app/next/src/panels/estimasi.tsx`, `PustakaHarga.tsx`, `CatalogReview.tsx`,
`UniversalHsd.tsx`, `PustakaVersi.tsx`, `PustakaImpor.tsx`, `registry/meta.ts`

- **Database Master** (`tool.db`): tab AHSP, Upah, Bahan, Alat; struktur harga dan satuan.
- **Detail AHSP** (`tool.ahsp`): analisa pekerjaan aktif; menerapkan ke RAB.
- **Penjelajah Pustaka Harga** (`tool.pustaka`): read-only; sumber harga dan kebutuhan
  harga RAB aktif.
- **Harga Katalog** (`tool.catalog`): pratinjau dampak, pengecualian, harga manual/draf.
- **Universal HSD** dan **Versi Pustaka**: harga satuan dasar lintas proyek dan versi.
- **Impor pustaka** (`PustakaImpor`): CSV templat estimator
  (`Kode;Uraian;Satuan;Harga;Sumber`) dan cadangan Arena `trdb-proyek/2` dengan pratinjau
  perubahan, kehilangan, jenis tak didukung, dan duplikat sebelum satu konfirmasi.
  Hasil selalu berupa **proyek salinan baru**; proyek aktif dan harga manual/pin tidak
  berubah diam-diam.

**Peringatan:** pustaka harga lokal di repo publik kosong dan angka di aplikasi adalah
simulasi berlabel. **Jangan memakai harga simulasi untuk penawaran.**

Tangkapan layar: SHOT-21 … SHOT-26 (21 `REKAM ULANG`, lainnya `BELUM ADA`).

---

## 7. Volume, BBS, dan ekspor volume

Status bukti: `KODE` + `TES` (P9 volume)
Sumber: `app/next/src/panels/volumeP2.tsx`, `volumeP4.tsx`, `volumeP5.tsx`,
`volumeP8.tsx`, `volumeP9.tsx`, `registry/meta.ts` (`tool.vol*`, `tool.calc`, `tool.bbs`),
`P9/tests/1-kolom-referensi.test.ts` … `4-rab-pdf-xlsx.test.ts`

- **Rincian Volume** (`tool.vol`): baris perhitungan, sketsa, rumus, satuan per pekerjaan.
- **Kalkulator Volume** (`tool.calc`): hitung dimensi bergambar.
- **Parameter & Templat Volume** (`tool.volp5`): parameter dan templat (K1, dinding,
  galian, dan seterusnya).
- **Referensi Volume** (`tool.volref`): graf rujukan antar baris/pekerjaan/sheet, rantai
  nilai, dan pemutusan ke manual.
- **Audit Volume** (`tool.volaudit`): validasi final, riwayat, jejak relasi; draf tetap
  dapat disimpan.
- **BBS** (`tool.bbs`): pembesian per mark, diameter, kait, sambungan.
- **Ekspor Dokumen 08/09** (`tool.volexport`): PDF A4/F4/A3 dan Excel multi-sheet.

Batas: `app/studio/next_compute/src/volume_p3.rs` masih memiliki empat stub
`unimplemented!()`. Jangan menjanjikan jalur yang bergantung padanya sampai stub
diselesaikan dan diuji (P1-08).

Tangkapan layar: SHOT-27 … SHOT-33 (27 dan 28 `REKAM ULANG`, sisanya `BELUM ADA`).

---

## 8. BIM dan quantity takeoff (opsional)

Status bukti: `KODE` + `TES` (sinkronisasi)
Sumber: `app/next/src/panels/bim.tsx`, `bimCenter.tsx`, `adapters/bim.ts`,
`app/next/tests/bim-sync.test.mjs`, `registry/meta.ts`

- BIM sepenuhnya opsional; workspace Estimasi tidak menampilkan model.
- **BIM Center**: browser model, rules, QTO, perubahan, duplikasi.
- Impor **konektor Revit JSON**; impor **IFC STEP hanya metadata entitas**, bukan
  triangulasi geometri.
- Panel: Model BIM 3D (`tool.bim`), Daftar Elemen (`tool.els`), Properti Elemen
  (`tool.elprop`), Measurement Rules (`tool.rules`).
- Klik elemen di model memilih pekerjaan terkait di RAB; Timeline 4D mewarnai status
  elemen pada model.
- Model dan buku harga bawaan adalah data simulasi berlabel.

Tangkapan layar: SHOT-34 … SHOT-38 (34, 35, 38 `REKAM ULANG`; 36, 37 `BELUM ADA`).

---

## 9. Jadwal, CPM, dan 4D

Status bukti: `KODE`
Sumber: `app/next/src/panels/plan.tsx`, `control.tsx`, `registry/meta.ts`
(`doc.jadwal`, `doc.planning`, `tool.tl`), `commands.tsx` (`tl.*`, `jadwal.*`)

- **Jadwal** (`doc.jadwal`): WBS, Gantt, Kurva S.
- **Planning & CPM** (`doc.planning`): aktivitas, dependensi, kalender, baseline,
  sumber daya.
- **Timeline 4D** (`tool.tl`): memutar simulasi dan mewarnai status elemen pada model.
- Batas: Kurva S dan histogram memakai distribusi linear di dalam aktivitas; jadwal
  dihitung per RAB, sedangkan tampilan Kendali gabungan (P1-01 masih parsial).

Tangkapan layar: SHOT-39, SHOT-40 (keduanya `BELUM ADA`).

---

## 10. Pengendalian biaya dan EVM (5D)

Status bukti: `KODE`
Sumber: `app/next/src/panels/control.tsx`, `EvmReport.tsx`, `registry/meta.ts`
(`doc.kontrol`, `doc.commercial`, `tool.cost`), `STATUS-AUDIT.md` (P0-05, P1-01)

- **Pengendalian Biaya** (`doc.kontrol`): progres, nilai terlaksana, biaya aktual, varian.
- **Cost Control 5D** (`doc.commercial`): opname, termin, pembayaran, arus kas, final account.
- **Biaya & Progres** (`tool.cost`): ringkasan per pekerjaan terpilih.
- Laporan EVM tersedia dari panel laporan.
- Catatan temuan terbuka: pemetaan kegiatan pekerjaan bebas dan nilai jadwal
  (P0-05), serta cakupan Kendali gabungan (P1-01). Angka pada panel ini belum boleh
  dipakai sebagai bukti final.

Tangkapan layar: SHOT-41, SHOT-42 (keduanya `BELUM ADA`).

---

## 11. Laporan dan cetak

Status bukti: `KODE` + `TES` (domain laporan)
Sumber: `app/next/src/panels/laporan.tsx`, `printDoc.ts`, `printPdf.ts`,
`domain/reports/index.ts` (60 dokumen), `app/next/tests/reports-g1..g7`,
`dokumen60-*.test.ts`, `print-l6-a15.test.mjs`, `export-print-l96.test.mjs`

### 11.1 Pratinjau dan parameter

- **Pratinjau Laporan** (`doc.laporan`): pilih dokumen dan lihat hasilnya.
- **Parameter Laporan** (`tool.lap`): cakupan (RAB aktif, gedung aktif, gedung terpilih,
  seluruh proyek), periode, dan pilihan lain. Pemilihan cakupan memengaruhi pratinjau
  dan pembangun XLSX.
- Katalog **60 dokumen** (`REPORT60_META`): 19 Perencanaan, 7 Penawaran, 7 Pelaksanaan,
  17 Pengendalian, 10 BIM.

### 11.2 Cetak dan ekspor

- `Ctrl+P` cetak / dialog PDF.
- `Ctrl+Shift+P` simpan PDF offline.
- Ekspor CSV/XLSX dari panel laporan dan Data & Integritas.

### 11.3 Batas yang diketahui

- P1-02 terverifikasi di Chromium untuk jalur cetak dan ekspor; **dialog cetak native
  Windows belum diuji**.
- Workbook desktop `.xlsx` memuat RAB/AHSP/kebutuhan/BBS; lembar jadwal, opname, termin,
  arus kas, dan serah terima masih templat kosong. Workbook browser `.xls`
  (SpreadsheetML) memuat jadwal, cash flow, dan EVM karena dirakit dari proyek NEXT.
  Gunakan laporan PDF untuk dokumen yang tidak ada di workbook desktop.
- Ekspor final dapat ditahan bila ada penghalang kesiapan; draf tetap boleh dibuat
  dengan label DRAF.

Tangkapan layar: SHOT-43 … SHOT-47 (43, 44 `BELUM ADA`; 45, 46, 47 `REKAM ULANG`).

---

## 12. Data, penyimpanan, dan pemulihan

Status bukti: `KODE` + `TES`
Sumber: `app/next/src/panels/dataCenter.tsx`, `state/project.ts`, `adapters/desktop.ts`,
`adapters/xlsx.ts`, `app/next/tests/n4-json-converter.test.ts`, `n5-snapshot.test.ts`,
`n6-integration.test.ts`, `import-rollback.test.ts`, `project-stale-storage.test.ts`,
`excel-save-pick.test.mjs`, `desktop-contract.test.mjs`

Panel **Data & Integritas** (`doc.data`) memuat bagian berikut.

### 12.1 Simpan dan snapshot

- **Simpan & verifikasi**: menyimpan lalu membaca kembali untuk memastikan isi tertulis.
- **Buat snapshot**: salinan mandiri tersimpan (`tr.snapshot.<milidetik>`) dan
  diverifikasi; bila verifikasi gagal, kunci snapshot dibersihkan.
- **Pulihkan snapshot**: melewati konverter N4 dengan *loss report*; pemulihan selalu
  menjadi **proyek baru** agar proyek aktif tidak tertimpa.
- **Draf darurat**: bila ada draf yang tersimpan saat aplikasi gagal, panel menampilkan
  dan menawarkan pemulihan.

### 12.2 Ekspor/impor

- **Ekspor proyek JSON** dan impor berkas proyek `.trnext.json`.
- **Impor Excel/CSV/TSV** lewat pratinjau validasi yang sama dengan tempel.
- **Impor pustaka/cadangan Arena** `trdb-proyek/2` sebagai salinan baru (Bab 6).
- Konversi N4 menampilkan laporan kehilangan; tidak ada bidang yang dibuang diam-diam.

### 12.3 Konflik dan rollback

- Tab dengan snapshot tertinggal ditolak; `Ctrl+S` adalah jalur aman untuk tab simultan.
- Impor gagal mengembalikan seluruh keadaan sesi: proyek, undo/redo, draf, dan cadangan
  (`import-rollback*.test.ts`, P1-03).
- Perbandingan-dan-tulis simultan dua penulis belum atomik (P0-04 terbuka).

### 12.4 Performa

Benchmark “Performa proyek besar” membuat proyek sintetis nyata di browser (muat
25.000 baris) untuk menguji virtualisasi, gulir, dan edit. Hasil benchmark bukan data
pengguna dan tidak boleh dipakai sebagai klaim performa rilis.

Batas: versi browser memakai penyimpanan browser, bukan pengganti berkas proyek desktop
dengan transaksi atomik. Windows native (simpan, DPI, dua monitor, dialog OS) belum
diverifikasi (G0-01 BLOCKED).

Tangkapan layar: SHOT-48 … SHOT-51 (semua `BELUM ADA`).

---

## 13. Identitas dan pengaturan proyek

Status bukti: `KODE`
Sumber: `app/next/src/panels/pendukung.tsx` (`InfoProyekPanel`), `adapters/national.ts`,
`state/settings`

- **Informasi Proyek** (`tool.info`): nama, lokasi, tahun, pemilik/penyedia, sumber
  harga, acuan, jumlah lantai, luas, durasi.
- **Beban dan pajak**: overhead (%), profit (%), PPN (%); dipakai pada rekapitulasi.
- **Format angka Indonesia**: desimal koma, ribuan titik; mata uang Rupiah pada tampilan.
- Satuan dan presisi mengikuti bidang data tiap baris RAB dan laporan.

Setelah mengubah pengaturan, periksa ulang rekapitulasi dan laporan. Bukti bahwa
perubahan tercermin di semua keluaran belum tersedia sebagai tangkapan layar.

Tangkapan layar: SHOT-52 (`BELUM ADA`).

---

## 14. Bantuan, palet perintah, dan pintasan

Status bukti: `KODE`
Sumber: `app/next/src/panels/laporan.tsx` (`BantuanDoc`), `registry/commands.tsx`
(`help.open`, `view.palette`)

- **Panel Bantuan** (`doc.bantuan`, `F1`): panduan singkat, peta hubungan panel,
  pintasan, dan tabel seluruh panel terdaftar. Daftar pintasan di panel ini dibuat
  otomatis dari registry perintah.
- `Ctrl+K` cari perintah; `Alt+Q` alternatif.
- Daftar pintasan per area ada di Lampiran B.

Temuan: teks Bantuan di aplikasi merujuk `docs/PUTARAN-6.md` yang **tidak ada** di repo
ini (tidak pernah ada di riwayat git). Panduan final ini menggantikan rujukan tersebut;
perbaikan teks di aplikasi adalah perubahan kode di luar lingkup dokumen ini.

Tangkapan layar: SHOT-53, SHOT-54 (53 `REKAM ULANG`, 54 `BELUM ADA`).

---

## 15. Mengatasi masalah dan melaporkan bug

Status bukti: `KODE` + `TES` (sebagian)
Sumber: `panels/pendukung.tsx` (`ValidasiPanel`, `RiwayatPanel`), `BUGS.md`,
`dataCenter.tsx`, `state/project.ts`

### 15.1 Panel yang membantu

- **Validasi** (`tool.valid`): daftar masalah data (harga kosong, volume nol, satuan
  tidak konsisten, dan sejenisnya). Klik masalah untuk membuka bab terkait di RAB.
- **Riwayat** (`tool.hist`): jejak perubahan proyek.

### 15.2 Urutan aman saat ada masalah

1. **Berhenti menimpa.** Jangan menekan Simpan berulang pada proyek yang dicurigai rusak.
2. **Salin dulu:** Ekspor proyek JSON atau buat snapshot dari panel Data & Integritas.
3. **Catat:** SHA/versi aplikasi, langkah reproduksi, pesan galat persis, waktu.
4. **Pulihkan sebagai proyek baru:** pilih snapshot/draf di panel Data & Integritas;
   periksa *loss report* yang ditampilkan. Jangan menimpa proyek aktif.
5. **Berhenti dan lapor** bila dua salinan rusak, bila pemulihan menghasilkan
   kehilangan yang tidak dijelaskan, atau bila tab lain terus menolak simpan.

Kasus khusus:

- **Proyek tidak terbuka / JSON rusak:** coba snapshot atau draf darurat terakhir;
  jangan menimpa berkas asli.
- **Data tidak tersimpan:** periksa pesan “Simpan & verifikasi”; bila kuota penuh,
  hapus snapshot lama (bukan proyek) lalu coba lagi.
- **Konflik tab:** tutup tab lain, muat ulang, lalu simpan dari satu tab saja.
- **Lisensi bermasalah:** data proyek tetap aman. Impor berkas lisensi yang sah atau
  lihat batas waktu offline; jangan menghapus data aplikasi bila belum ada cadangan.

### 15.3 Ekspor diagnostik tersaring (wajib untuk laporan)

Alat: `docs/panduan/tools/ekspor-diagnostik.mjs`. Alat ini **tidak memuat isi proyek,
identitas pelanggan, harga, catatan, atau kunci lisensi**; hanya metadata lingkungan,
jumlah struktur, dan sidik jari SHA-256 berkas.

```powershell
node docs/panduan/tools/ekspor-diagnostik.mjs --project <berkas-proyek> --out diagnostik.json
```

Keluaran memuat: versi alat, platform/arsitektur/Node, locale/zona waktu, nama/versi
paket aplikasi, SHA repo, ukuran + SHA-256 berkas, skema, jumlah node Multi RAB per jenis,
jumlah pekerjaan/grup/item/catatan/jadwal/progres, keberadaan bidang info (true/false),
dan jumlah kunci tak dikenal. Nama proyek, nama pemilik, harga, dan isi sel tidak pernah
ditulis. Berkas lisensi hanya dikenali sebagai `berkas-lisensi`; payload dan tanda
tangannya tidak dibaca.

Yang tetap perlu dikirim untuk laporan bug: langkah reproduksi, hasil yang diharapkan vs
aktual, dan versi/SHA aplikasi. **Jangan melampirkan berkas proyek asli, kunci lisensi,
atau tangkapan layar berisi data pelanggan** kecuali pemilik proyek memberi izin tertulis.

Tangkapan layar: SHOT-55, SHOT-56 (keduanya `BELUM ADA`).

---

## 16. Batasan yang wajib dinyatakan

Status bukti: `KODE` (dari README dan STATUS-AUDIT)

1. Ini **kandidat pengembangan, bukan rilis** dan bukan PASS.
2. Sumber publik hanya berisi simulasi; pustaka harga lokal kosong; splash diganti
   gradasi.
3. Versi browser memakai penyimpanan browser, bukan pengganti berkas proyek desktop.
4. Model BIM bawaan dan buku harga adalah data simulasi berlabel.
5. IFC STEP baru membaca metadata entitas, bukan triangulasi geometri.
6. Kurva S dan histogram memakai distribusi linear di dalam aktivitas.
7. Windows native (simpan, DPI, dua monitor, dialog OS, installer) belum diverifikasi.
8. Lisensi/aktivasi offline sudah memiliki implementasi dan tes, tetapi belum ada bukti
   build untuk panduan ini; kebijakan komersial setelah trial menunggu pemilik.
9. **Jangan memakai harga simulasi untuk penawaran.**

Tambahan dari STATUS-AUDIT: P0-04 (compare-and-write simultan belum atomik), P0-05 dan
P1-01 (cakupan biaya/jadwal), P1-02 (dialog cetak native Windows), P1-08 (stub volume Rust,
ikon rujukan belum ada), G0-01 (Windows/Cargo tidak tersedia di lingkungan ini).

---

## 17. Uji-pakai panduan (R7)

Status: **BLOCKED** untuk butir yang membutuhkan manusia/build berjalan.

- [ ] Panduan diuji oleh pengguna yang belum mengenal aplikasi; waktu dan hambatan
      dicatat. **BLOCKED**: butuh pengguna manusia dan izin pemilik.
- [ ] Setiap tangkapan layar dibuat dari build bernama dan hash dicatat.
      **BLOCKED**: butuh build berjalan; belum ada gambar siap.
- [ ] Setiap bab memiliki minimal satu bukti eksekusi (bukan hanya kode). **BELUM**.
- [ ] Prosedur impor, pemulihan, dan konflik penyimpanan diuji ulang di mesin
      terisolasi. **BELUM**.
- [ ] Aktivasi offline diuji bila alurnya tersedia (R2). **BELUM** untuk build; tes
      lisensi ada di repo.
- [x] Ekspor diagnostik tersaring diuji tidak memuat data proyek/identitas/kunci.
      Bukti: `node --test docs/panduan/tools/ekspor-diagnostik.test.mjs` (8/8 lulus)
      pada attempt ini.
- [ ] Semua temuan P0/P1 yang memengaruhi panduan ditandai atau diselesaikan.
      **Sebagian**: ditandai di Bab 16 dan STATUS-AUDIT.

---

## Lampiran A. Alur lengkap: proyek kosong → dokumen cetak

Status bukti: `KODE`; langkah UI belum diamati pada build berjalan (`BELUM`).

1. **Buka aplikasi** → pilih **Proyek Kosong** (atau `Berkas › Proyek Baru`, `Alt+N`).
2. **Isi identitas**: panel Informasi Proyek (`tool.info`) → nama, lokasi, pemilik,
   overhead/profit/PPN, durasi.
3. **Susun struktur RAB**: `Alt+B` tambah bab; `Alt+U` sub bab; `Insert` pekerjaan.
   Struktur 12 bab standar juga bisa dipilih saat proyek baru dibuat.
4. **Isi pekerjaan**: satuan, kode AHSP atau harga manual, dan volume (angka atau rumus
   `=2*3,5`).
5. **Rincikan volume** (opsional tetapi dianjurkan): Rincian Volume → tambah baris
   dimensi → rumus dan sketsa tampil → volume RAB diperbarui.
6. **Tetapkan harga**: Database Master (AHSP/Upah/Bahan/Alat) atau pustaka harga.
   Periksa asal harga per baris dan warning harga kosong di panel Validasi.
7. **Periksa rekapitulasi**: Rekapitulasi → cek total per bab, PPN, pembulatan.
8. **Jadwal (opsional)**: panel Jadwal → atur aktivitas dan durasi; Planning & CPM
   untuk dependensi dan baseline.
9. **Laporan**: Pratinjau Laporan → pilih dokumen (mis. RAB) → Parameter Laporan →
   tentukan cakupan.
10. **Cetak/ekspor**: `Ctrl+P` cetak atau `Ctrl+Shift+P` simpan PDF offline; atau
    Data & Integritas → Workbook Excel.
11. **Simpan**: `Ctrl+S` (verifikasi) lalu ekspor proyek JSON ke lokasi aman.
12. **Verifikasi hasil**: buka kembali berkas PDF/XLSX dengan pembaca independen;
    bandingkan angka dengan layar. Bila berbeda, jangan gunakan sebagai penawaran;
    laporkan (Bab 15).

## Lampiran B. Pintasan keyboard

Sumber: `app/next/src/registry/commands.tsx` (registry `COMMANDS`; daftar di panel
Bantuan dibuat otomatis dari registry). Pintasan dapat berubah bila registry berubah.

### Berkas dan edit

| Pintasan | Perintah |
|---|---|
| `Alt+N` | Proyek Baru |
| `Ctrl+O` | Buka / Pilih Proyek |
| `Ctrl+S` | Simpan |
| `Ctrl+Shift+S` | Simpan Sebagai (.trnext.json) |
| `Ctrl+Z` | Urungkan |
| `Ctrl+Y` | Ulangi |

### RAB

| Pintasan | Perintah |
|---|---|
| `Insert` | Tambah Pekerjaan |
| `Alt+B` | Tambah Bab |
| `Alt+U` | Tambah Sub Bab |
| `Ctrl+Delete` | Hapus Baris |
| `Alt+ArrowUp` | Pindah ke Atas |
| `Alt+ArrowDown` | Pindah ke Bawah |
| `Alt+Shift+ArrowRight` | Turunkan Tingkat (indent) |
| `Alt+Shift+ArrowLeft` | Naikkan Tingkat (outdent) |
| `Ctrl+D` | Isi ke Bawah |
| `Ctrl+G` | Ke Baris Aktif |
| `Ctrl+F` | Cari di RAB |
| `F2` | Ubah Sel Aktif |
| `Ctrl+H` | Cari dan Ganti |
| `Space` | Lipat / buka kelompok |

Sel edit: panah pindah sel, `Enter`/`F2` ubah, `Tab` ke kanan, `Esc` batal.

### Tampilan dan panel

| Pintasan | Perintah |
|---|---|
| `Ctrl+K` | Cari Perintah (palet) |
| `Alt+Q` | Cari perintah (alternatif) |
| `Ctrl+=` | Perbesar Lembar |
| `Ctrl+-` | Perkecil Lembar |
| `Ctrl+0` | Perbesaran 100% |
| `Ctrl+F1` | Ciutkan / tampilkan Ribbon |
| `Alt+L` | Kunci Konteks Panel Aktif |
| `Alt+Shift+Enter` | Maksimalkan / restore panel aktif |
| `Alt+Shift+M` | Menu Panel Aktif |
| `Alt+Shift+F` | Lepas Panel Aktif (floating) |
| `Alt+Shift+H` | Auto-hide Panel Aktif |
| `Alt+W` | Tutup Panel Aktif |
| `F6` / `Shift+F6` | Fokus kelompok panel berikutnya / sebelumnya |
| `Ctrl+PageDown` / `Ctrl+PageUp` | Tab berikutnya / sebelumnya |
| `Alt+Shift+1` … `Alt+Shift+9` | Buka workspace ke-1 … ke-9 (sesuai jumlah workspace) |

### Laporan dan panel cepat

| Pintasan | Perintah |
|---|---|
| `Ctrl+P` | Cetak / Simpan PDF |
| `Ctrl+Shift+P` | Simpan PDF Laporan (offline) |
| `Alt+1` | Panel RAB |
| `Alt+2` | Detail AHSP |
| `Alt+3` | Rincian Volume |
| `Alt+4` | Properties |
| `Alt+5` | Validasi |
| `Alt+6` | Navigator |
| `Alt+7` | Database Master |
| `F1` | Bantuan |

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
| N4 | Konverter JSON proyek versi lama dengan *loss report* |

## Lampiran D. Proyek contoh sintetis

Empat berkas proyek sintetis tersedia di [docs/beta/fixtures](../beta/fixtures) dengan
penjelasan di [docs/beta/PROYEK-SINTETIS.md](../beta/PROYEK-SINTETIS.md):

| Berkas | Skenario |
|---|---|
| `B01-gedung-tunggal.json` | Gedung kantor dua lantai: AHSP, harga langsung, rincian volume, jadwal, catatan |
| `B02-multi-gedung-struktur-arsitektur-mep.json` | Dua lokasi, dua gedung, enam RAB |
| `B03-harga-langsung.json` | Semua pekerjaan berharga langsung; `[NONPPN]`, rumus harga, baris pengurang |
| `B04-proyek-besar.json` | 750 pekerjaan + grup untuk mengukur waktu impor, gulir, pindah sheet, ekspor |

Batas: fixture belum divalidasi melalui mesin impor aplikasi pada lingkungan ini dan
tidak boleh dipakai untuk menilai harga atau menyusun penawaran. Untuk latihan panduan,
impor B01 lewat Data & Integritas lalu bandingkan hasilnya dengan MANIFEST.

## Lampiran E. Status tangkapan layar

- Total rencana: 57 gambar (SHOT-01 … SHOT-57).
- **SIAP: 0.** Belum ada satu pun tangkapan layar dari build ini.
- `REKAM ULANG`: 18 gambar historis dari audit R17 (build lama) — hanya acuan komposisi.
- `BELUM ADA`: 39 gambar.
- Rincian per gambar: [DAFTAR-TANGKAPAN-LAYAR.md](DAFTAR-TANGKAPAN-LAYAR.md).

Setiap gambar final wajib mencantumkan build/SHA, tanggal rekam, resolusi, dan hash berkas.

## Lampiran F. Format ekspor diagnostik

Contoh keluaran (berkas `diagnostik-contoh-B02.json` pada direktori bukti attempt):

```json
{
  "alat": "ekspor-diagnostik",
  "versi": "1.0",
  "pemberitahuan": "Diagnostik tersaring: tidak memuat isi proyek, ...",
  "lingkungan": { "platform": "win32", "arsitektur": "x64", "node": "26.x", "locale": "id-ID", "repo": { "head": "<sha>" } },
  "proyek": {
    "status": "ringkas",
    "ukuranByte": 15505,
    "sha256": "<hash>",
    "schema": 7,
    "multiRab": { "ada": true, "node": { "lokasi": 2, "gedung": 2, "rab": 6, "lain": 0 }, "sheet": 5 },
    "hitung": { "pekerjaan": 13, "grup": 4, "item": 9, "catatan": 0, "jadwal": 0, "progres": 0 },
    "infoFieldHadir": { "name": true, "pemilik": true },
    "kunciTakDikenal": 0
  }
}
```

Bidang yang **tidak pernah** muncul: nama/lokasi/pemilik proyek, ID node, nama
pekerjaan, harga, catatan, isi sheet, payload lisensi, keyId, tanda tangan, path rumah
pengguna.
