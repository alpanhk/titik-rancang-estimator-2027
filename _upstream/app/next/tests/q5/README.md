# Q5 · Peta penerimaan RESOURCE MASTER AND PRICING

Peta kasus domain untuk kriteria **Q5** pada MEGA-COOKING-4.0 bagian III-D.
Seluruh data sintetis; tidak ada harga resmi. Peta ini tidak menyatakan
kelulusan produk di luar kriteria yang benar-benar diuji di sini.

## Menjalankan (dari `app/next`)

```
node tests/run-report-group.mjs tests/q5/q5-pricing-map.test.ts
```

Runner membundel tes dengan esbuild dari `app/next/node_modules` lokal
(`npm ci` sekali) lalu menjalankan `node --test`. Setiap kasus mencetak satu
baris `[ID] SAMA|BEDA|TEMUAN expected=… observed=…` sehingga log dapat
dipetakan kembali ke tabel ini.

## Kasus

| ID | Butir Q5 III-D | Yang dibandingkan |
|---|---|---|
| Q5-01 | Identitas sumber daya universal dipertahankan | ID master + jenis + satuan + nama; ID sama bernama lain dikarantina; OH ≠ OJ; jenis beda |
| Q5-02 | AHSP, HSPK | Harga satuan T.01 (komponen + OHP) dan pemisahan upah/bahan/alat B.01 |
| Q5-03 | HSD | Pratinjau → terapkan: seluruh AHSP/RAB terkait berubah, cache proyek lama tidak bocor |
| Q5-04 | Analisis kustom | AHSP proyek dipakai lebih dulu; komponen subkon dihitung |
| Q5-05 | Harga langsung, pekerjaan tanpa AHSP | Item tanpa AHSP berharga valid; item tanpa harga dilaporkan, bukan dianggap nol diam-diam |
| Q5-06 | Bahan, tenaga, alat, subkon | Kategori terpisah di AHSP; subkon dimodelkan sebagai sumber daya proyek |
| Q5-07 | Harga wilayah | Faktor buku harga pada master; harga langsung independen; area dokumen HSD bertentangan ditolak |
| Q5-08 | Harga berbasis periode | Periode HSD vs tahun proyek/buku; periode tersimpan di jejak |
| Q5-09 | Override manual | Urutan manual > pin > master; HSD tidak menimpa tanpa pilihan eksplisit; nilai sama = tanpa perubahan |
| Q5-10 | Harga terkunci | Pin menutupi HSD dan tidak dilewati; nilai pin sama = tanpa perubahan |
| Q5-11 | Pratinjau dampak harga | Murni (tanpa mutasi); sebelum/sesudah; cakupan di luar pilihan dilaporkan |
| Q5-12 | Pemulihan harga | Gerbang riwayat katalog: SHA cocok, identitas butuh pengakuan, paket lain ditolak |
| Q5-13 | Validasi impor | 11 dokumen tidak sah (JSON, format, area/periode, nilai, sumber, kode, satuan, nama) ditolak utuh |
| Q5-14 | Riwayat harga | Jejak bertambah per transaksi, bukti terbaru, kunci terbaca, waktu sama = urutan daftar |
| Q5-15 | HSD bersama → semua AHSP/RAB terkait | 5 sheet: Δ per sheet, AHSP tak terkait tetap, registri dari jurnal |
| Q5-16 | Perlindungan harga independen | Harga manual butuh konfirmasi terpisah; pin tidak pernah diganti |
| Q5-17 | Nama mirip, spesifikasi/satuan berbeda | Keputusan katalog ditolak untuk satuan, spesifikasi, atau jenis yang berbeda |
| Q5-18 | Kontrak impor bersih untuk data produksi | Medan masa depan diabaikan; format, baris, dan `sourceId` wajib tidak dilonggarkan |

## Batas dan tafsir

- **HSPK** ditafsirkan sebagai harga satuan pekerjaan konstruksi = total AHSP
  (komponen langsung + OHP) per satuan pekerjaan; dipaku pada Q5-02.
- **Subkon** bukan jenis tersendiri pada `Resource` (hanya `upah`/`bahan`/`alat`).
  Subkontraktor dimasukkan sebagai sumber daya proyek dengan nama dan satuan
  sendiri (Q5-06) lalu dipakai komponen AHSP kustom; tidak ada kategori harga baru.
- **Harga langsung** (tanpa AHSP) tidak dikalikan faktor buku harga wilayah karena
  bukan harga master; perilaku ini dipaku, bukan diubah.
- Pustaka harga lokal di repo ini adalah **simulasi** (`src/domain/rabDbData.ts`
  berbunyi "Simulasi kosong"). Tes yang menuntut isi pustaka produksi asli berada
  di luar cakupan peta ini dan dilaporkan terpisah pada bukti tugas.
- Bukan uji UI/browser/native Windows; tidak menggantikan P9, E2E, atau Q10.
  Undo/redo transaksi harga dibuktikan di `tests/r2/transaction.test.ts`.
