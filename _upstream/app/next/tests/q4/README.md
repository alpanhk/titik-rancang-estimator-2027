# Q4 — Peta penerimaan PROFESSIONAL WORKSPACE AND DUAL MONITOR

Peta kasus headless untuk kriteria **Q4** pada MEGA-COOKING-4.0 bagian III-D.
Seluruh data sintetis; tanpa GUI, tanpa IPC nyata, tanpa monitor fisik.

Verifikasi native akhir (resize/maximize/restore/minimize/fullscreen pada jendela
Windows sungguhan, dua monitor fisik, DPI campuran) tetap milik **R6 dan Q10**.
Peta ini tidak menyatakan kelulusan native di luar yang benar-benar diuji.

## Menjalankan (dari `app/next`)

```
node tests/run-report-group.mjs tests/q4/1-acceptance.test.ts
```

Runner membundel tes dengan esbuild dari `app/next/node_modules` lokal lalu
menjalankan `node --test`. Butir Q4 III-D dipetakan ke kasus berikut.

## Kasus

| ID | Butir Q4 III-D | Yang dibuktikan |
|---|---|---|
| Q4-01 | Desain visual dipertahankan; workspace | Semua preset dan operasi hanya mengubah layout; panel unik, grup tak kosong, ukuran split positif |
| Q4-02 | Docking | Dock antar sisi/grup tidak menggandakan atau menghilangkan panel |
| Q4-03 | Docking, split view | Pindah beberapa tab sekaligus menjaga urutan dan jumlah panel |
| Q4-04 | Panel dapat dilipat/dikunci | Pin menolak float/auto-hide; unpin membuka kembali |
| Q4-05 | Maximize, restore | Maksimalkan grup hanya status tampilan; restore mengembalikan susunan semula persis |
| Q4-06 | Maximize, restore (floating) | Hanya satu float maksimal; toggle dua arah |
| Q4-07 | Resize | Float selalu utuh di dalam area 160×120 .. 3840×2160; rekonsiliasi idempoten |
| Q4-08 | Prevent blank application areas | Pembagian split tetap positif dan menghormati porsi minimum saat ruang sempit |
| Q4-09 | Navigator & Database Master dapat dilipat | Auto-hide ke tepi lalu dock kembali tanpa kehilangan panel |
| Q4-10 | Dual monitor, workspace presets | Preset dual-monitor menandai layar kedua; satu layar = fallback jujur tanpa klaim |
| Q4-11 | Dua monitor atau lebih | Pemilihan layar kedua deterministik, bukan layar aktif |
| Q4-12 | Workspace presets, layout persistence | Workspace Kustom dipilih & diingat per konfigurasi layar tanpa menyentuh penyimpanan proyek |
| Q4-13 | Split view, independent native windows | Dua sheet: A tetap utama, B di jendela kedua; tanpa jendela OS = fallback bandingkan |
| Q4-14 | Detach, reattach, monitor removal | Panel keluar-masuk workspace; jendela dipindah ke fallback saat monitor dilepas |
| Q4-15 | Window restoration, layout persistence | Layout JSON dipulihkan setelah restart; panel asing dibuang; tanpa duplikasi |
| Q4-16 | Layout persistence (data lama/rusak) | Tab ganda, ukuran nol, max/pin/auto-hide asing dinormalkan tanpa kehilangan panel dikenal |
| Q4-17 | Monitor removal | Float layar hilang ditarik ke area, tag layar dicabut, panel tidak hilang |
| Q4-18 | Layout persistence per konfigurasi | Susunan tiap konfigurasi layar disimpan & dipulihkan persis saat monitor dilepas/dipasang |
| Q4-19 | Mixed DPI, display scaling | Identitas konfigurasi membedakan jumlah layar, skala DPI, primary; urutan tidak berpengaruh |
| Q4-20 | Mixed DPI | Rect CSS px tidak diskalakan ulang oleh devicePixelRatio |
| Q4-21 | Resize berulang | Area besar/kecil bergantian tidak menghilangkan panel |
| Q4-22 | Cross-window synchronization | Kunci sinkronisasi O16 terpisah per proyek/jendela dan bukan kunci proyek O11 |
| Q4-23 | Cross-window synchronization | Cermin hasil sinkronisasi hanya mengganti daftar proyek; undo/dirty tidak disentuh |
| Q4-24 | Ribbon efficiency, worksheet space | Konteks preset memakai area dock & daftar monitor O15 nyata; layar aktif benar |
| Q4-25 | Ribbon efficiency | Preferensi ribbon ringkas/ciut ada di layout state, bukan data proyek |
| Q4-26 | Dua monitor: jendela mandiri di layar kedua | `pakaiPresetO18` membuka panel layar kedua pada monitor kedua (bukan utama) dan mengeluarkannya dari workspace |
| Q4-27 | Docking/floating/auto-hide acak | 150 operasi deterministik: panel tidak pernah hilang atau ganda |
| Q4-28 | Auto-hide | Semua sisi diterima; ukuran flyout dijepit ke area |

## Yang tidak diuji di sini (native, R6/Q10)

- Drag event nyata, resize jendela OS, minimize, maximize/restore jendela OS, fullscreen.
- Dua monitor fisik, pencabutan kabel monitor, skala campuran per monitor.
- Ribbon overflow yang diukur browser (memerlukan layout nyata).
- Jendela native O15 sungguhan (WebView2), fokus antarjendela, dan dialog OS.

Bukti yang tersedia untuk butir native adalah uji kontrak Rust (`cargo test`
window_o15 monitor/DPI) dan uji jembatan palsu; keduanya bukan uji GUI.
