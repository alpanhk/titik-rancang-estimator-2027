# report-fixture — pembaca PDF/XLSX, pembanding unit, pemeriksaan semua halaman

Perkakas QA mandiri (tanpa dependensi npm) untuk memeriksa berkas laporan
aplikasi **sebelum UI final**:

- **Pembaca PDF** (`lib/pdf.mjs`): xref tabel dan xref stream, object stream,
  filter Flate + predictor PNG, pohon halaman, dan ekstraksi teks per halaman
  (`Tj`/`TJ`/`'`/`"`) melalui ToUnicode CMap.
- **Pembaca XLSX** (`lib/xlsx.mjs`): ZIP central directory + CRC32, OOXML
  (workbook, relasi, shared strings, inline string, styles/numFmt), formula
  beserta cache `<v>`, dan evaluator formula independen (SUM, ROUND,
  ROUNDDOWN, aritmetika, perbandingan).
- **Pembanding unit** (`lib/units.mjs`): angka gaya Indonesia
  (`1.234.567,89`), satuan dinormalkan (`m2` = `m²`, `Rp`/`IDR`), konversi
  metrik eksplisit (mm/cm/m, g/kg/ton, cm³/liter/m³), toleransi absolut dan
  relatif, serta penolakan satuan beda dimensi.
- **Pemeriksaan semua halaman** (`lib/pages.mjs`): setiap halaman PDF dan
  setiap sheet/sel XLSX diperiksa; halaman kosong, penanda UI terlarang
  (mis. `Navigator`, `Properties`), dan angka wajib dilaporkan per halaman.

## Perintah

```powershell
# Selftest penuh (fixture sintetis + kontrol negatif), tulis bukti ke direktori:
node app/next/tools/qa/report-fixture/run.mjs --out <direktori-bukti>

# Inspeksi artefak nyata (PDF dan/atau XLSX):
node app/next/tools/qa/report-fixture/inspect.mjs `
  --pdf laporan.pdf --xlsx laporan.xlsx `
  --required "Rp 583.000,00" --forbidden Navigator `
  --verify-formulas --json hasil.json
```

`inspect.mjs` keluar `0` bila artefak berhasil dibaca (temuan tetap
dilaporkan), `1` bila `--strict` dan ada pemeriksaan gagal, `2` bila artefak
tidak dapat dibaca. `run.mjs` keluar `1` bila ada selftest gagal.

## Versi dan lingkungan

- Node.js `v26.8.1`, Windows 10/11 (x64), tanpa dependensi npm.
- Fixture PDF sintetis meniru struktur keluaran Chromium (xref stream +
  object stream + Flate + ToUnicode).
- Pembaca PDF murni Node sudah diuji juga terhadap PDF asli hasil
  `msedge --headless --print-to-pdf` (3 halaman, teks terbaca per halaman).

## Hasil

- Selftest: **15/15 lulus** (`10-selftest.log`).
- Inspeksi artefak nyata REF: `volume-08.pdf` 1 halaman terbaca;
  `laporan-01-rab.xlsx` 84 sel, 10 formula dihitung ulang dan cocok;
  `volume-08.xlsx` 2 sheet; `laporan-29-kurva-s.xlsx` 1 sheet.
- PDF Chromium asli: 3 halaman terbaca, penanda `Navigator` di halaman 1
  terdeteksi sesuai isi uji.

Hash SHA-256 setiap fixture yang dihasilkan tercatat di `result.json`
(`fixtures[].sha256`); hash artefak nyata yang diperiksa ada di
`30-hashes.txt` pada direktori bukti.

## Batas yang disengaja

- Ini **bukan PASS produk**: hanya perkakas persiapan QA. Tidak menjalankan UI,
  tidak menilai tata letak visual, dan tidak menggantikan P9/E2E/native.
- Pembaca PDF hanya membaca teks yang digambar sebagai teks; halaman yang
  berisi gambar/vektor tidak dikenali sebagai teks.
- Pembaca XLSX tidak menghitung semua formula Excel (yang tidak didukung
  dilaporkan `unverifiable`, bukan dianggap cocok).
- Pembanding unit tidak menebak satuan yang tidak ditulis; konversi hanya
  untuk dimensi metrik yang terdaftar.
