# Serah-terima untuk Arena — Titik Rancang Estimator 2027

Dokumen ini ditulis agar sesi Arena berikutnya bisa melanjutkan pekerjaan
tanpa mengulang konteks. Sumber kebenaran status: repo ini pada commit
terbaru di branch `main`.

## Ringkasan aplikasi

Aplikasi estimasi konstruksi Indonesia (RAB/AHSP/volume, jadwal & kurva S,
register siklus proyek 9 tahap, 60+ dokumen format Indonesia).
Stack: **Next.js 16 (App Router) + React 19 + TypeScript + Tailwind 4 +
Drizzle/PostgreSQL (opsional) + web-ifc 0.0.81 + three 0.188**.
Bahasa kode, komentar, dan UI: **Bahasa Indonesia** — pertahankan.

## Menjalankan di Arena

```sh
npm install
npm run dev        # Arena: port 3000; lokal Windows memakai 3100 via BUKA-APLIKASI.bat
npm run build      # production build harus lulus
node tools/run-tests.mjs   # seluruh uji (saat serah-terima: 58/58 lulus)
npm run typecheck  # bersih
```

`node_modules/` dan `.next/` tidak ikut repo (`.gitignore`); `package-lock.json`
ikut agar versi terkunci sama. `DATABASE_URL` **opsional** — tanpa itu aplikasi
lokal tetap terbuka penuh dan hanya API cloud yang menjawab galat anggun
(`src/db/index.ts` sengaja memakai URL cadangan tak-terhubung; jangan diganti
menjadi `throw` saat import, build akan gagal). Lihat `.env.example`.

## Yang sudah selesai (sebelum sesi Arena berikutnya)

1. Aplikasi bisa dibuka & dibangun tanpa PostgreSQL (perbaikan DATABASE_URL).
2. Pembaca IFC asli dibangun ulang dari npm setelah sesi Arena lama terhenti:
   - `src/bim/geometri.ts` — inti geometri murni (kelas IFC→kategori estimator,
     kotak pembatas→dimensi b×h×len, deteksi baja steel|baja|stahl|acero,
     konversi satuan SI, ringkasan Qto Net/Gross).
   - `src/bim/ifc.ts` — web-ifc: `OpenModel` + `OpenModelFromCallback`;
     elemen → `ModelElement` (lantai via storey, material, GlobalId),
     kuantitas Qto terkonversi sesuai satuan berkas, jaring opsional.
   - `src/panels/bim3d.tsx` — panel **BIM 3D (IFC Asli)**: jaring IFC digambar
     three.js (OrbitControls, klik-pilih), tombol memasang elemen sebagai
     model proyek agar QTO/rules panel BIM lama bekerja di atas geometri asli.
   - Impor `.ifc` di `src/panels/bimCenter.tsx` memakai pembaca asli dengan
     fallback parser metadata lama (`parseIfcStep` di `src/domain/bim.ts`).
   - `public/bim/ifc/web-ifc.wasm` + `web-ifc-mt.wasm` adalah salinan dari
     `node_modules/web-ifc` yang ikut ter-commit. Bila versi web-ifc dinaikkan,
     salin ulang kedua berkas itu.
   - `tools/run-tests.mjs`: banner `__dirname` ke folder paket web-ifc —
     **jangan dihapus**; bundel uji ESM membutuhkannya untuk memuat WASM
     (gejala bila hilang: `ReferenceError: __dirname is not defined`).
   - `next.config.ts`: `turbopack.root = process.cwd()` — jangan dihapus
     (Next salah menebak root dari folder induk di Windows).
3. Uji BIM: `tests/bim-ifc.test.ts` + fixture STEP buatan tangan
   `tests/fixtures/contoh-struktur.ifc` (balok baja, kolom, pelat, fondasi,
   satuan mm). Semua 58 test lulus saat serah-terima.

## Catatan teknis penting (temuan lapangan)

- Kernel web-ifc 0.0.81 mengeluarkan geometri **Y-up**; kotak pembatas
  dikembalikan ke sumbu-Z IFC oleh `kotakKeSumbuZ` di `geometri.ts`, jaring
  viewer tetap Y-up untuk three.js. Vertex mentah berselang-seling
  posisi+normal (stride 6) — sudah dideinterleave di `ifc.ts`.
- Referensi entitas web-ifc berbentuk `{type: 5, value: <id>}` (bukan
  `{expressID}`) — `idRef` di `ifc.ts` menangani keduanya.
- Dimensi elemen = kotak pembatas sumbu-sejajar: elemen miring terbaca lebih
  panjang dari bentang asli, kecuali kuantitas Qto panjang tersedia (dipakai
  untuk Balok/Dinding). Volume QTO dihitung dari b×h×len (aturan lama), bukan
  langsung dari Qto volume — Qto volume ditampilkan untuk pemeriksaan.
- `npm run lint` punya 11 error lama `react-hooks/set-state-in-effect`
  (terutama `src/panels/volumeP2.tsx`, `volumeP8.tsx`) — tidak memblokir
  build; perbaiki hanya bila menyentuh berkas itu.
- Folder `_upstream/` adalah arsip sumber asal (jangan diedit; porting saja
  bila perlu). `deliverables/` berisi contoh keluaran lama.

## Lanjutan yang disarankan (urutan prioritas)

1. **Berkas RVT asli** — bagian yang belum selesai dari sesi Arena lama.
   Di sesi itu agent men-clone repo per versi Revit ke `/tmp/rv`
   (a2018, a2023, a2024, s2025, a2026), mengompresi modul WASM 62 MB → 17 MB
   ke `public/bim/rvt`, lalu berhenti sebelum penggantian panel BIM selesai.
   Sandbox `/tmp` Arena hampir pasti sudah hilang; periksa apakah proyek
   Arena lama masih menyimpan `public/bim/rvt/*`, `src/bim/geometri.ts`,
   `src/bim/ifc.ts` versi lama. Hasil unduhan ditaruh di `_bim-lama/`
   (lihat `_bim-lama/README.md`), lalu integrasikan pembaca RVT sebagai
   cabang file di panel BIM 3D (`accept=".ifc,.rvt"`, pesan galat saat ini).
2. **Sampel IFC nyata** (Tekla/ArchiCAD/ekspor Revit) sebagai fixture
   tambahan di `tests/fixtures/` + perluas `tests/bim-ifc.test.ts`.
   Fixture sekarang buatan tangan — dimensi posisi pusatnya pendekatan
   kernel, jadi sampelan nyata penting untuk regresi.
3. Pemetaan Sloof: saat ini balok pada level pondasi tetap "Balok" (tidak
   ada kelas IFC Sloof); pertimbangkan aturan level→Sloof hanya dengan
   bukti dari berkas nyata.
4. Bila cloud diaktifkan: sediakan PostgreSQL + `DATABASE_URL` sungguhan;
   skema dibuat otomatis oleh `src/server/ensureSchema.ts`.

## Konvensi repo

- Panel baru = satu entri di `src/registry/meta.ts` + satu entri komponen di
  `PANEL_COMPONENTS` (`src/registry/panels.tsx`). Perintah ribbon untuk panel
  digenerate otomatis dari PANELS.
- Test baru = berkas `tests/*.test.ts` (node:test, runner esbuild di
  `tools/run-tests.mjs`); jangan menulis test gaya lain.
- Komentar kode Bahasa Indonesia, ringkas, tanpa narasi panjang.
- Jangan commit `node_modules/`, `.next/`, `.env*` (selain `.env.example`).
