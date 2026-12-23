# Benchmark BENCH0 (Q8)

Artefak persiapan benchmark: **anggaran performa** dan **baseline terukur sebelum
optimasi**. Ini bukan uji kelulusan produk dan tidak memberi PASS rilis.

## Isi

| Berkas | Fungsi |
|---|---|
| `budget.json` | Anggaran performa yang ditetapkan **sebelum** pengukuran. Target hanya diambil dari sumber yang ada di repo (tes O8-B1, qa-perf, `M8_HARD_LIMITS`); metrik tanpa sumber berlabel `BELUM ADA ANGGARAN`. Daftar `unavailable` menandai metrik yang tidak dapat diukur di lingkungan headless ini beserta alasannya. |
| `baseline.ts` | Entri pengukuran. Mode: `scale` (50/500/1.000/10.000/100.000 item), `multi` (fixture penuh O8: switch, HSD, memori, serialisasi), `export` (XLSX/PDF), `micro` (pencarian, tempel, compute, rumus, rekapitulasi), `table` (evaluasi tabel volume 100/1.000/5.000 baris × 12 kolom, dingin dan berulang, plus konteks rumus baris fokus). |
| `run.mjs` | Membundel `baseline.ts` dengan esbuild lokal, menjalankan tiap mode di proses Node terpisah, menulis log+JSON, menyusun `bench-summary.json` dan `bench-manifest.json` (hash SHA-256), serta mode `verify`. |

## Menjalankan

```powershell
cd app/next
node bench/run.mjs --mode=all --out="<direktori bukti>"
node bench/run.mjs --mode=verify --out="<direktori bukti>"
```

Prasyarat: `npm ci` di `app/next` (esbuild lokal). Hasil ditulis ke direktori
`--out`; repo tidak menyimpan angka hasil.

Ukuran `n` dihitung dari baris item kerja pada `makeBenchProject(n)`; baris grup
bab menambah `ceil(n/250)` baris, jadi fixture 100.000 item berisi 100.400 baris.

## Metrik yang diukur vs tidak tersedia

Diukur headless (domain Node): buka/simpan proyek (parse/serialize), hitung ulang
dingin, edit satu/banyak sel (biaya domain), pindah sheet, propagasi HSD,
serialisasi, memori heap/RSS, CPU (`process.cpuUsage`), p50/p95 bila sampel ≥ 3,
ekspor XLSX/PDF domain, evaluasi rumus, rekapitulasi WBS, serta evaluasi tabel
volume dan konteks rumus baris fokus (mode `table`).

Tidak tersedia di lingkungan ini (ditandai di `budget.json` → `unavailable`):
cold/warm startup aplikasi, latensi UI interaktif, dan startup/DPI/dialog
native/installer Windows. Semua angka adalah baseline sebelum optimasi; jangan
diklaim sebagai hasil percepatan.
