# Panduan Cepat — Titik Rancang Estimator 2027

> **Kandidat pengembangan, bukan rilis dan bukan PASS produk.** Data contoh adalah
> simulasi; jangan memakai harga simulasi untuk penawaran. Panduan lengkap:
> [PANDUAN-PENGGUNA.md](PANDUAN-PENGGUNA.md). Basis kode: `19d99e7`.

## 1. Buka aplikasi

- **Desktop:** jalankan aplikasi; splash menampilkan progres nyata, lalu gerbang startup.
- **Browser:** buka halaman aplikasi; splash yang sama tampil lebih dulu.
- Pilih **Proyek Contoh** untuk belajar atau **Proyek Kosong** untuk mulai.

## 2. Mulai proyek

| Langkah | Cara |
|---|---|
| Proyek baru | `Alt+N` → isi nama, lokasi, isi awal |
| Buka proyek | `Ctrl+O` |
| Simpan | `Ctrl+S` |
| Simpan sebagai | `Ctrl+Shift+S` |

## 3. Susun RAB

1. `Alt+B` tambah bab, `Alt+U` sub bab, `Insert` pekerjaan.
2. Isi sel seperti Excel: panah pindah, `Enter`/`F2` ubah, `Tab` ke kanan, `Esc` batal.
3. Volume boleh rumus: `=2*3,5`.
4. Ketik kode AHSP di kolom kode, atau klik ganda analisa di Database Master.
5. `Ctrl+D` isi ke bawah; `Alt+ArrowUp/Down` pindah baris;
   `Alt+Shift+ArrowRight/Left` indent/outdent.

## 4. Hitung dan periksa

- **Rincian Volume**: baris dimensi → rumus dan sketsa → volume RAB.
- **Validasi**: periksa harga kosong, volume nol, satuan.
- **Rekapitulasi**: cek total per bab, PPN, pembulatan.

## 5. Cetak / ekspor

- `Ctrl+P` — cetak atau simpan PDF.
- `Ctrl+Shift+P` — simpan PDF offline.
- **Data & Integritas** → Workbook Excel (.xls browser / .xlsx desktop),
  ekspor proyek JSON, snapshot, pemulihan.

## 6. Bila bermasalah

1. **Berhenti menimpa.** Jangan Simpan berulang pada proyek yang dicurigai rusak.
2. Salin dulu: **Data & Integritas → Buat snapshot / Ekspor proyek JSON**.
3. Tutup tab lain (konflik tab), muat ulang, lalu simpan dari satu tab.
4. Pulihkan snapshot sebagai **proyek baru**; baca *loss report*.
5. Kumpulkan diagnostik tersaring lalu lapor:

```powershell
node docs/panduan/tools/ekspor-diagnostik.mjs --project <berkas-proyek> --out diagnostik.json
```

Alat ini tidak memuat isi proyek, identitas pelanggan, harga, atau kunci lisensi.
**Jangan kirim berkas proyek asli, kunci lisensi, atau tangkapan layar berisi data
pelanggan** tanpa izin pemilik.

## 7. Bantuan dan pintasan

- `F1` Bantuan · `Ctrl+K` cari perintah (`Alt+Q` alternatif)
- `Alt+1` … `Alt+7` panel cepat · `Alt+L` kunci konteks panel
- `Alt+Shift+Enter` maksimalkan panel · `F6` pindah kelompok panel
- Daftar lengkap: [PANDUAN-PENGGUNA.md](PANDUAN-PENGGUNA.md) Lampiran B.

## 8. Batas versi ini

- Browser memakai penyimpanan browser; bukan pengganti berkas proyek desktop.
- IFC STEP hanya metadata; Kurva S memakai distribusi linear.
- Windows native (dialog OS, DPI, dua monitor, installer) belum diverifikasi.
- Lisensi: trial 14 hari, lifetime offline `*.trlic.json`; kebijakan setelah trial
  menunggu keputusan pemilik.
