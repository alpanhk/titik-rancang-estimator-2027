# Panduan pengguna dan dukungan (R7)

Status: **kandidat pengembangan — bukan rilis, bukan PASS produk.**
Basis kode: `19d99e79e775463f834518f72a9a1ec5592cc2ec` (20 Desember 2026 WIB).

## Isi

| Berkas | Isi |
|---|---|
| [PANDUAN-PENGGUNA.md](PANDUAN-PENGGUNA.md) | Panduan lengkap 16 bab, alur proyek kosong → cetak, pintasan, istilah, proyek contoh, format diagnostik |
| [PANDUAN-CEPAT.md](PANDUAN-CEPAT.md) | Kartu cepat satu halaman |
| [KERANGKA-PANDUAN.md](KERANGKA-PANDUAN.md) | Kerangka DOC0 (peta panel/bab); dirawat seiring registry berubah |
| [DAFTAR-TANGKAPAN-LAYAR.md](DAFTAR-TANGKAPAN-LAYAR.md) | Inventaris 57 tangkapan layar; **SIAP: 0** |
| [tools/ekspor-diagnostik.mjs](tools/ekspor-diagnostik.mjs) | Ekspor diagnostik tersaring (tanpa isi proyek, identitas, harga, atau kunci lisensi) |
| [tools/ekspor-diagnostik.test.mjs](tools/ekspor-diagnostik.test.mjs) | Uji kebocoran diagnostik |

## Verifikasi (tanpa dependensi npm)

```powershell
node docs/panduan/cek-kerangka.mjs
node docs/panduan/cek-panduan.mjs
node --test docs/panduan/tools/ekspor-diagnostik.test.mjs
```

## Label bukti

`KODE` (dibaca dari kode) · `TES` (ada tes otomatis) · `BUKTI-BUILD` (eksekusi pada
build yang sama) · `BELUM` (belum ada bukti).

Panduan ini disusun dari kode pada SHA di atas. **Tidak ada tangkapan layar** yang
berasal dari build ini, dan panduan belum diuji oleh pengguna baru (butuh manusia +
izin pemilik). Bahan yang belum diuji ditandai `BELUM` di dalam panduan.

## Batas

- Harga dan model di aplikasi adalah simulasi berlabel; jangan dipakai untuk penawaran.
- Kebijakan lisensi setelah trial menunggu keputusan pemilik
  ([docs/lisensi/KEPUTUSAN-PEMILIK.md](../lisensi/KEPUTUSAN-PEMILIK.md)).
- Windows native (dialog OS, DPI, multi-monitor, installer) belum diverifikasi.
