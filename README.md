# Titik Rancang Estimator 2027

Satu ruang kerja untuk konsultan perencana, konsultan pengawas, kontraktor dan PPK: RAB/AHSP/volume, jadwal dan kurva S, register lapangan, serta dokumen proyek format Indonesia. Next.js + PostgreSQL (Drizzle).

## Struktur

| Lokasi | Isi |
|---|---|
| `src/domain/siklus/` | Model register, alur 9 tahap, perhitungan (kontrak kritis, termin, beton, K3), 60 template dokumen |
| `src/panels/siklus/` | Dasbor alur, ruang kerja per peran, grid register, Pusat Dokumen |
| `src/data/demoSiklus.ts` | Data sintetis proyek demo Kota Metro |
| `src/app/api/cloud/`, `src/server/` | Penyimpanan proyek dan riwayat versi di PostgreSQL |
| `src/domain/reports/` | 60 laporan estimasi dan pengendalian |
| `src/bim/ifc.ts`, `src/bim/geometri.ts` | Pembaca IFC asli (web-ifc/WASM): elemen struktural → `ModelElement`, lantai, material, kuantitas Qto, jaring untuk viewer |
| `src/panels/bim3d.tsx` | Panel BIM 3D (IFC Asli): jaring IFC digambar three.js; elemen dapat dipasang sebagai model proyek untuk QTO panel BIM lama |
| `_upstream/`, `deliverables/` | Arsip sumber dan contoh keluaran dari repositori asal |

Jadwal: `src/domain/jadwalPohon.ts` (pohon time schedule), `jadwalRinci.ts` (rinci per pekerjaan, susun otomatis), `xlsxSchedule.ts` (Excel dengan grafik kurva S). Kustomisasi dokumen: `src/domain/siklus/kustom.ts`. Foto dokumentasi: `src/app/api/foto/` dan `src/state/foto.ts`; foto contoh di `public/contoh/` (ilustrasi placeholder berlabel demo — ganti dengan foto dokumentasi proyek yang sebenarnya).

Navigasi: 7 tab ribbon (`src/shell/Ribbon.tsx`), satu perintah hanya di satu tab. Semua dokumen didaftar di `src/domain/siklus/katalog.ts` dan tampil pada satu tabel, Dokumen & Laporan.

Menambah tabel kerja cukup satu entri di `REGISTER` (`model.ts`); menambah dokumen cukup satu entri di `dokA.ts` atau `dokB.ts`.

BIM: impor berkas `.ifc` di panel Volume dari Model BIM atau panel BIM 3D (IFC Asli) — WASM web-ifc disajikan dari `public/bim/ifc/`. Dimensi elemen berasal dari kotak pembatas geometri (elemen miring terbaca lebih panjang; panjang Qto dipakai bila tersedia). Berkas `.rvt` asli belum didukung: modul WASM RVT dari sesi pengembangan sebelumnya (Arena) belum tersedia di repo ini — lihat `_bim-lama/README.md`.

## Membuka aplikasi

Syarat: Node.js LTS terpasang. Penyimpanan cloud (PostgreSQL) bersifat opsional — tanpa `DATABASE_URL` aplikasi lokal tetap terbuka penuh; lihat `.env.example`.

Di Windows, klik dua kali `BUKA-APLIKASI.bat`. Cara lain:

```sh
npm install
npm run dev
```

Lalu buka http://localhost:3100 (port 3100 dipakai agar tidak bentrok dengan aplikasi Next.js lain di port 3000).

Produksi: `npm run build` lalu `npm run start -- -p 3100`.

## Uji

```sh
node tools/run-tests.mjs
```

Nama, nomor surat, hasil uji dan harga pada proyek demo adalah karangan. Periksa template terhadap dokumen kontrak dan peraturan yang berlaku sebelum dipakai resmi.
