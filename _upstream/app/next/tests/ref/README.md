# REF — pembanding independen (harga, rumus, Kurva S, laporan)

Suite ini adalah sisi kedua (QA) yang membandingkan keluaran aplikasi dengan
acuan yang **tidak** memakai kode aplikasi untuk menghitung nilai yang diharapkan.

## Prinsip

- **Fixture sintetis** (`fixture.ts`): proyek kecil dengan angka yang dipilih
  agar dapat dihitung tangan. Fixture hanya berisi data; tidak mengimpor logika
  domain.
- **Nilai acuan** (`fixture.ts`): konstanta eksplisit hasil hitung tangan
  (mis. AHSP 265.000 langsung + 10% OHP = 291.500; total proyek 858.000).
- **Oracle independen** (`oracle.ts`): implementasi kedua yang ditulis ulang
  dari kontrak, tanpa impor aplikasi:
  - rumus: recursive-descent (aplikasi memakai shunting-yard),
  - harga: penjumlahan komponen per jenis dari data mentah,
  - Kurva S/progres/EVM: bobot aktivitas × distribusi linear dan register opname.
- **Metode pembacaan ulang** (`readback.ts`): artefak dibaca dari bentuk
  tersimpannya:
  - `.xlsx`: ZIP (central directory) + OOXML; setiap sel berformula dihitung
    ulang dari sel sumbernya lalu dibandingkan dengan cache `<v>`,
  - `.pdf`: content stream (mentah/FlateDecode), literal teks `Tj/TJ` diurai.

## Cakupan

| Berkas | Yang dibandingkan |
|---|---|
| `1-harga.test.ts` | `ahspCalc`, `compute`, `summarize`, urutan override/snapshot/master, `resourceNeeds` |
| `2-rumus.test.ts` | `evalFormula`, `parseNumeric`, tabel rumus A12 (`evaluateTableA12`, `itemVolume`) |
| `3-kurva-s.test.ts` | `sCurve`, Dokumen 29, `evmAt` (SPI/CPI/forecast) |
| `4-laporan.test.ts` | Dokumen 01 & 29, ekspor XLSX, serta XLSX+PDF Dokumen 08 dibaca ulang |

## Menjalankan

```powershell
cd app/next
node tests/ref/run.mjs
```

Butuh `node_modules` lokal (esbuild). Artefak XLSX/PDF ditulis ke direktori
sementara; arahkan ke direktori bukti dengan:

```powershell
$env:TR_REF_OUT = "E:\...\evidence\REF\REF-att3-ab569c"
node tests/ref/run.mjs
```

## Batas yang disengaja

- Ini bukan uji UI/browser/native Windows dan tidak menggantikan P9 atau E2E.
- Kasus rumus yang ambigu secara sintaks (mis. unary minus tepat setelah
  operator biner) tidak dimasukkan sebagai nilai acuan; suite ini menguji
  ekspresi dengan nilai matematis yang jelas.
- Pembaca ulang memeriksa konsistensi internal dokumen dan nilai acuan, bukan
  seluruh kosmetik tata letak.
