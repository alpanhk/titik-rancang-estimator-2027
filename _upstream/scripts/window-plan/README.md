# WINDOW_PLAN — matriks perangkat dan harness dual monitor, DPI, pemulihan

Persiapan terisolasi untuk R6/Q4/I11–I13. **Tidak memberi PASS produk.**
Hasil di sini adalah bukti logika penempatan jendela pada monitor sintetis dan
inventaris mesin; bukan pengganti uji GUI Windows nyata dengan dua monitor.

## Isi

| Berkas | Fungsi |
|---|---|
| `device-matrix.json` | Matriks perangkat/konfigurasi, status, skenario otomatis, prosedur manual |
| `collect-env.ps1` | Kolektor baca-saja: OS, WebView2, CPU/RAM/GPU, monitor + DPI, toolchain, HEAD |
| `check-matrix.mjs` | Pemeriksa silang matriks ↔ skenario harness ↔ lingkungan nyata |
| `harness/` | Crate Rust terpisah; menyertakan inti produk `window_o15.rs` apa adanya |
| `harness-ts/` | Skenario geometri yang mengimpor langsung `app/next/src/docking/geometry.ts` |
| `run-drill.ps1` | Menjalankan semuanya dan menulis log, hash, ringkasan ke direktori bukti |

## Menjalankan

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/window-plan/run-drill.ps1 `
  -EvidenceDir 'E:\...\evidence\WINDOW_PLAN\WINDOW_PLAN-att1-2a371a'
```

Prasyarat: Windows, Rust/Cargo, Node ≥ 22.6 (untuk type stripping `.ts`), Git.
Tidak perlu `npm install` dan tidak ada dependensi Rust eksternal.
Drill hanya menulis ke `-EvidenceDir`.

## Status matriks

Nilai status dijelaskan di `device-matrix.json` (`status_nilai`):

- `SINTETIS_LULUS` — logika inti lulus harness otomatis dengan monitor sintetis.
- `BLOKIR_PERANGKAT` — kombinasi fisik (dua monitor, cabut monitor, dock, RDP,
  laptop) belum tersedia di mesin ini; belum dijalankan.
- `MANUAL_WAJIB` — butuh sesi GUI nyata dan/atau manusia (resize, maximize,
  restore, fullscreen, regional, restart, tangkapan layar).
- `INVENTARIS_SAJA` / `KEPUTUSAN` / `BELUM_DIJALANKAN` — sesuai namanya.

Tidak ada status yang menyiratkan PASS atau verifikasi fisik. Baris dua-monitor
tetap `BLOKIR_PERANGKAT` sampai diuji pada perangkat nyata.

## Cakupan harness

Rust (`harness/tests/skenario_jendela.rs`, inti O15 nyata):

- `s01`–`s03` penempatan satu/dua monitor, DPI sama dan campuran;
- `s04`–`s07` monitor dilepas, koordinat negatif/portrait, area kerja rusak,
  skala berubah saat aplikasi terbuka;
- `s08`–`s09` pemulihan registri jendela dari tutup terputus dan dua jendela
  pada monitor yang dilepas;
- `s10` izin operasi monitor dari jendela anak;
- `s11` invarian semua konfigurasi: jendela selalu terlihat penuh di area kerja
  dan idempoten;
- `s12` penentuan monitor pemilik batas jendela;
- `s13`–`s14` konversi DPI, saturasi, dan bolak-balik DPI campuran;
- `s15` kontrol negatif (asersi memang peka terhadap nilai salah).

Tes unit inti O15 yang sudah ada ikut dijalankan lewat penyertaan modul apa adanya.

TypeScript (`harness-ts/geometry.scenarios.mjs`, geometri produk nyata):

- `g01` `fitRect`: jepit ke area, ukuran minimum, nilai tidak sah;
- `g02` `fitShares`: ruang sempit dibagi adil, ruang cukup mempertahankan bobot;
- `g03` idempotensi `fitRect` dan invarian `fitShares`.

## Yang tetap terbuka

- Uji fisik dua monitor, DPI campuran, cabut/pasang monitor, dock, lid laptop,
  RDP, dan restart hanya boleh diklaim dari sesi nyata (lihat `U01`–`U13`).
- WebView2 evergreen/fixed, batas perangkat bawah, dan renderer Windows nyata
  belum diuji di sini.
- Hasil harness sintetis tidak boleh diekstrapolasi menjadi kelulusan Chromium
  atau Windows.

## Hasil attempt WINDOW_PLAN-att1-2a371a

Dirujuk dari direktori bukti attempt: 5/5 langkah drill exit 0
(kolektor, cek matriks, harness Rust, harness TS, hash). Matriks: 43 baris,
20 `SINTETIS_LULUS`, 10 `BLOKIR_PERANGKAT`, 10 `MANUAL_WAJIB`, 2 `KEPUTUSAN`,
1 `INVENTARIS_SAJA`. Bukti lengkap dan hash ada di direktori itu, bukan di repo.
