# Status pekerjaan BIM/WASM sesi Arena (berhenti di "Conversation is too long")

Pekerjaan itu dilakukan di sandbox Arena (`/app`, `/tmp/rv`) dan tidak terbawa
ke folder Windows ini. Keputusan pemilik: bangun ulang di sini dari npm.

## Sudah dibangun ulang di repo ini

- `src/bim/geometri.ts` — inti geometri murni: pemetaan kelas IFC → kategori
  estimator, dimensi dari kotak pembatas, deteksi baja (steel|baja|stahl|acero),
  konversi satuan SI, ringkasan kuantitas Qto.
- `src/bim/ifc.ts` — pembaca IFC asli web-ifc 0.0.81: `OpenModel` dan
  `OpenModelFromCallback`, elemen → `ModelElement` (lantai, material,
  GlobalId), kuantitas Qto terkonversi ke meter sesuai satuan berkas.
- `public/bim/ifc/` — WASM web-ifc (biasa + multithread) untuk browser.
- `src/panels/bim3d.tsx` — panel "BIM 3D (IFC Asli)": jaring IFC digambar
  three.js, klik elemen untuk detail, tombol memasang elemen sebagai model
  proyek agar QTO/rules panel BIM lama bekerja di atas geometri asli.
- Impor `.ifc` di `bimCenter.tsx` kini memakai pembaca asli (fallback metadata
  lama bila WASM gagal).
- `tools/run-tests.mjs` — banner `__dirname` untuk modul WASM pada bundel uji
  ESM (perbaikan yang sempat direncanakan sesi Arena).
- `tests/bim-ifc.test.ts` + `tests/fixtures/contoh-struktur.ifc` — uji pembaca
  pada berkas STEP contoh buatan sendiri (balok baja, kolom, pelat, fondasi, mm).

Catatan teknis temuan: kernel web-ifc 0.0.81 mengeluarkan geometri Y-up;
kotak pembatas dikembalikan ke sumbu-Z IFC di pembaca, jaring viewer tetap
Y-up untuk three.js. Dimensi adalah kotak pembatas sumbu-sejajar — elemen
miring terbaca lebih panjang kecuali panjang Qto tersedia.

## Masih menunggu aset sesi Arena

Bagian RVT dari sesi lama belum direproduksi: modul WASM terkompresi ±17 MB
di `public/bim/rvt` (dari repo hasil clone di `/tmp/rv`: direktori per versi
a2018–a2026/s2025) tidak tersedia di sini. Bila sesi Arena masih bisa diunduh,
letakkan di folder ini: `public/bim/rvt/*`, `src/bim/geometri.ts` dan
`src/bim/ifc.ts` versi sesi lama (untuk dibandingkan), sampel IFC Tekla/
ArchiCAD dan berkas Revit uji aslinya. Sampel IFC nyata dari Tekla/Revit
juga sangat berguna sebagai fixture uji tambahan di `tests/fixtures/`.
