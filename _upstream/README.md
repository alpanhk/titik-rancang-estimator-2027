# Titik Rancang Estimator

Cabang privat pengembangan MC5. Salinan tersaring dari revisi lokal `29db06f0ff86e1759ec624241af6054cf0fb74e6`, 21 Desember 2026. Riwayat privat dan perubahan agen yang belum terintegrasi tidak disalin.

## Isi

- [Peta modul](ARCHITECTURE.md) untuk menelusuri alur RAB, AHSP, volume dan ekspor.
- [Antarmuka](app/next/) untuk Next.js, React dan TypeScript.
- [Desktop](app/studio/) untuk shell Tauri dan mesin Rust.
- [P9](P9/) untuk pemeriksaan detail volume dan konsistensi RAB.

## Mulai dari sumber

Gunakan versi Node yang sesuai dengan dependensi proyek dan jalankan dari akar repositori.

~~~sh
cd app/next
npm ci
npm run typecheck
npm run dev
~~~

Harga dan contoh proyek di sini bersifat simulasi. Jangan gunakan untuk penawaran. Katalog asli, data pengguna, profil, aset privat, keluaran pengujian dan proses distribusi tetap di luar repositori ini. Sebagian pengujian dan kompilasi desktop membutuhkan aset lokal tambahan.

## Status pengembangan

Revisi dasar ini memuat integrasi Navigator, jendela dan konfigurasi TypeScript. Pemulihan jurnal antarkendela, pengembalian lembar dengan draf aktif, kesesuaian volume P9, pembulatan ekspor, validasi Multi-RAB dan rekonsiliasi jadwal masih memerlukan pemeriksaan lanjutan. Cabang ini belum disetujui untuk distribusi.
