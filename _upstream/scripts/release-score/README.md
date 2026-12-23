# RELEASE-SCORE — pemeriksa skor dan bukti rubrik 08

Alat QA untuk memeriksa `RELEASE-SCORE.json`: 20 kontrol rubrik kesiapan
(S01–S20), masing-masing 5 poin, semua-atau-tidak-sama-sekali. Alat ini
memeriksa **keabsahan dokumen dan bukti**, bukan mutu produk. Skor tidak
menggantikan keputusan pemilik.

Tidak memberi PASS produk. Status PASS hanya berarti syarat dokumen terpenuhi
dan bukti yang dilampirkan sah pada build yang dirujuk.

## Berkas

| Berkas | Fungsi |
|---|---|
| `check-score.mjs` | Pemeriksa + CLI; tanpa dependensi |
| `check-score.test.mjs` | Uji positif/negatif rubrik 08 (`node --test`) |
| `../../RELEASE-SCORE.json` | Dokumen skor rilis di akar repo |

## Menjalankan

Dari akar repo:

```powershell
# Periksa dokumen saat ini (sah = exit 0 walau skor belum 100)
node scripts/release-score/check-score.mjs --file RELEASE-SCORE.json

# Gerbang akhir pada kandidat tertentu: wajib 20 PASS sah
node scripts/release-score/check-score.mjs --file RELEASE-SCORE.json `
  --final --expect-sha <sha-kandidat>

# Laporan mesin lengkap
node scripts/release-score/check-score.mjs --file RELEASE-SCORE.json --json

# Uji pemeriksa
node --test scripts/release-score/check-score.test.mjs
```

Exit: `0` laporan sah (dan gerbang akhir lulus bila `--final`), `1` laporan
tidak sah atau gerbang akhir gagal, `2` argumen/IO salah.

## Aturan penilaian (rubrik 08)

- Tepat 20 kontrol `S01`–`S20`, 5 poin per kontrol, maksimum 100. Tidak ada
  poin parsial, pembulatan, bonus, penghapusan kontrol, atau perubahan
  penyebut. `policy` yang mencoba mengubah angka itu ditolak.
- `PASS` bernilai 5 hanya bila seluruh syaratnya terpenuhi dan berbukti.
  `FAIL`, `BLOCKED`, `NOT_RUN`, `STALE` bernilai 0 dan dicatat terpisah.
- `PASS` wajib punya `executor`, `verifier` yang berbeda, dan bukti ber-hash.
- `ready` hanya bila laporan sah, skor 100, dan semua kontrol efektif `PASS`.
- `--final` hanya lulus bila `--expect-sha` diberikan dan cocok: gerbang akhir
  harus diuji pada kandidat final, bukan pada dokumen lama.

## Skema per kontrol

Field wajib: `id`, `status`, `sha`, `requirements`, `environment`, `command`,
`expected`, `actual`, `evidence`, `executor`, `verifier`, `checked_at`,
`limitations`. `build_id` opsional bila relevan.

`evidence[]` berisi `{ "path", "sha256", "build_sha" }` (path relatif terhadap
akar bukti). Warisan bukti dari revisi lain hanya diterima bila
`scope_identical: true` **dan** `rechecked: true` dengan `rechecked_by` yang
bukan pelaksana. Tanpa itu kontrol menjadi `STALE` dan bernilai 0.

`open_bugs[]` berisi `{ "id", "severity", "status", "affects" }`. Bug terbuka
`critical`/`high`/`blocker` membuka kembali kontrol terdampak lewat ID kontrol,
ID syarat (mis. `T4`), atau `*` — termasuk bug baru yang belum punya ID lama.

## Yang ditolak sebagai laporan tidak sah

- ID kontrol ganda, hilang, atau di luar S01–S20;
- daftar syarat rubrik yang diubah;
- `PASS` tanpa bukti, tanpa pemeriksa, atau pemeriksa = pelaksana;
- bukti yang berkasnya tidak ada, hash tidak cocok, atau path keluar dari akar bukti;
- bug ganda atau `affects` yang tidak dapat dipetakan;
- `build.sha` yang bukan kandidat yang diminta (`--expect-sha`).

## Batas

- Pemeriksa hanya membuktikan kebersihan dokumen dan bukti yang dilampirkan.
  Ia tidak menjalankan ulang pengujian produk dan tidak menyatakan rilis siap.
- Bukti mentah disimpan di luar repo, di direktori evidence attempt; dokumen
  skor merujuknya lewat path relatif.
