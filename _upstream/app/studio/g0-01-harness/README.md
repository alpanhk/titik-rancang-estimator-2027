# Harness gerbang G0-01 — WINDOWS DATA SAFETY

Harness ini menjalankan **berkas produksi apa adanya** pada Windows/NTFS nyata
tanpa membangun shell Tauri/WebView2:

- `app/studio/src-tauri/src/n2storage.rs` (tulis proyek JSON atomik + verifikasi SHA-256)
- `app/studio/src-tauri/src/n2security.rs` (validasi path Simpan/Simpan Sebagai)

Keduanya dimasukkan lewat `#[path]` di `src/lib.rs`; tidak ada salinan dan tidak
ada perubahan pada sumber produk. Crate ini hanya menambah pembungkus tes.

## Menjalankan

```powershell
cargo test --manifest-path app/studio/g0-01-harness/Cargo.toml --offline
```

Tanpa `--offline` bila registry Cargo belum berisi dependensi (serde,
serde_json, sha2). Tes tidak membuka GUI dan tidak menyentuh profil pengguna;
semua berkas uji dibuat di direktori sementara sistem lalu dihapus.

## Cakupan

| Syarat G0-01 | Bukti |
|---|---|
| Save / Save As | `n2storage` tes unit + `tests/g0_01_windows.rs` |
| Penggantian atomik | tulis temp → `sync_all` → `rename` → baca balik (tes unit produksi) |
| Pembatalan | checksum salah: berkas tidak tersentuh, tanpa sisa temp |
| Gagal tulis / ruang disk penuh (simulasi) | kait galat `cfg(test)` produksi: asal utuh, tanpa temp/bak |
| Akses ditolak | berkas read-only dan berkas dikunci proses lain |
| Pemulihan crash | proses anak dibunuh saat menulis: berkas lama utuh, tulis berikutnya pulih |
| Jurnal pemulihan | suite O16 `app/next/tests/multiO/5-window-o16-*` (terpisah, Node) |
| Cadangan | rollback baca-balik produksi + `Cadangan-5D` di `app/src/engine.rs` (native harness) |
| Berkas rusak / terpotong | ditolak saat dibuka; berkas sah lain tidak tersentuh |
| Buka ulang | isi dibuka ulang persis (hash sama) |
| Multi-sheet | payload skema 8 dengan sheet aktif + 2 sheet nonaktif |
| Jendela bersamaan | dua proses penulis bersamaan: hasil akhir salah satu payload utuh |
| Semua data dipertahankan | identitas, gedung, sheet, ID item, formula, volume, parameter, HSD, AHSP, override, harga terlindungi, markup, pajak, catatan, riwayat revisi |

## Batas

- Bukan uji GUI: dialog OS Simpan/Simpan Sebagai, DPI, dua monitor, dan
  penerimaan visual tidak dicakup.
- Kait galat ruang disk/`baca-balik korup` hanya ada pada build `cfg(test)`
  produksi; itu simulasi yang disediakan kode produk sendiri, bukan disk penuh
  fisik.
- Hasil harness bukan PASS produk; gerbang rilis tetap milik pengawas.
