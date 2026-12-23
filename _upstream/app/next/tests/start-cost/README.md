# START_COST — peta kasus Kurva S dan M01

Direktori ini berisi artefak QA terisolasi untuk memetakan kasus **Kurva S** dan
**M01** dari fixture sintetis beserta nilai pembandingnya. Setiap kasus punya ID
tetap yang muncul di kode, README ini, dan log (`[ID] SAMA|BEDA|TEMUAN …`).

**Tidak ada PASS produk yang diberikan oleh artefak ini.** Kasus yang
kontraknya tidak terpenuhi dicatat sebagai `TEMUAN` dan hasil amatannya dipaku
di tes; bukan dinyatakan lulus.

Ruang lingkup tulis: hanya direktori ini (`app/next/tests/start-cost/`). Tidak
ada sumber produk, tes lama, atau berkas tugas lain yang diubah. Seluruh data
sintetis.

## Berkas

| Berkas | Isi |
|---|---|
| `fixtures.ts` | Fixture sintetis + nilai acuan hitung tangan (hanya data; tanpa logika domain) |
| `map.ts` | Pencatat satu baris per kasus; `sama` gagal keras bila beda, `temuan` mencatat ketidaksesuaian |
| `01-kurva-s-map.test.ts` | Kasus KS-01 … KS-08 |
| `02-m01-map.test.ts` | Kasus M01-01 … M01-13 |

## Menjalankan (dari `app/next`)

```
node tests/run-report-group.mjs tests/start-cost/01-kurva-s-map.test.ts
node tests/run-report-group.mjs tests/start-cost/02-m01-map.test.ts
```

Runner membundel tes dengan esbuild dari `app/next/node_modules` (junction
baca-saja ke cache JS_CACHE dengan lockfile yang sama) dan menjalankannya dengan
`node --test`.

## Fixture Kurva S (hitung tangan)

Dua aktivitas terjadwal: `a1` = item 3 × 200 = **600** pada `[0,2)`,
`a2` = item 2 × 100 = **200** pada `[1,4)`. Total bobot **800**, durasi 4,
minggu laporan 2. Opname: `a1` 50% minggu 1, `a2` 100% minggu 2; `act a1` =
50.000.

| ID | Yang dibandingkan | Nilai pembanding | Hasil |
|---|---|---|---|
| KS-01 | `sCurve` rencana per minggu, monoton, akhir | `[0; 37,5; 83,333…; 91,666…; 100]` | SAMA |
| KS-02 | Dokumen 29: rencana/aktual/PV per minggu + foot PV | rencana = KS-01; aktual `[0; 37,5; 62,5; 62,5; 62,5]`; PV `[0; 300; 666,666…; 733,333…; 800]` | SAMA |
| KS-03 | Opname sesudah minggu laporan | minggu 2 = 50% (bukan 90%); minggu 5 = 90% | SAMA |
| KS-04 | Dua entri opname minggu sama | entri terakhir `OP-A2-W2b` = 100% | SAMA |
| KS-05 | Progres lama sebelum entri opname | minggu 0 = 25% sumber `legacy`; minggu 1 = 50% sumber `opname` | SAMA |
| KS-06 | `evmAt` minggu 2 | BAC 800; PV 666,666…; EV 500; AC 50.000; CPI 0,01; SPI 0,75; forecast 5,333…; selesai 62,5%; AC `legacy`; tanpa `missing` | SAMA |
| KS-07 | Tanpa aktivitas terjadwal | Dokumen 29 menahan dengan “Belum ada aktivitas terjadwal…” | SAMA |
| KS-08 | **Temuan P0-05**: pekerjaan bebas Rp400 di RAB | kontrak: kurva < 100% atau ada peringatan cakupan, PV akhir 1.200 | **TEMUAN** — kurva tetap 100%, PV akhir 800, tanpa blocker |

## Fixture M01 (hitung tangan)

`SYN-A = M01×3 + SYN-L×0,25`, `SYN-L` = 80.000, item `row-A` volume 10,
`row-D` langsung 2 × 50.000. Harga M01 = **1.500** (master), override SSH
sintetis = **4.000**.

```
total dasar    = (3×1.500 + 0,25×80.000)×10 + 2×50.000 = 345.000
total override = (3×4.000 + 0,25×80.000)×10 + 2×50.000 = 420.000
```

| ID | Yang dibandingkan | Nilai pembanding | Hasil |
|---|---|---|---|
| M01-01 | Identitas master M01 persis → kode universal lewat `legacyId`; kapitalisasi/KG diterima | `M.01` + `ref` | SAMA |
| M01-02 | Satuan berbeda (`ton`) | `null` | SAMA |
| M01-03 | Nama berbeda (`Mandor`) | `null` (dikarantina) | SAMA |
| M01-04 | Entri referensi dengan `legacyId` bertentangan | `null` | SAMA |
| M01-05 | Identitas ganda di referensi | `null` (ambigu) | SAMA |
| M01-06 | TR-HSD/1 ke master M01 | `priceOv.M01` 4.000; revisi 3→4; jejak `M01`/kg/3.374/2026/TR-HSD/1/sebelum 1.500/sesudah 4.000; total 345.000→420.000 | SAMA |
| M01-07 | Harga manual M01 tanpa izin | galat “harga manual”, proyek tidak berubah | SAMA |
| M01-08 | Pin M01 | galat “terkunci pin”, proyek tidak berubah | SAMA |
| M01-09 | Pemetaan eksplisit M01 (jalur keputusan) | `priceOv.M01` 4.000 (bukan `SSH-SEMEN`); total 345.000→420.000; jejak `M01`/`SSH-SEMEN`; revisi 1 | SAMA |
| M01-10 | Manual M01 lalu pilihan eksplisit | tanpa eksplisit ditolak “manual”; eksplisit diterima | SAMA |
| M01-11 | Satuan keputusan `OH` | ditolak dengan alasan satuan | SAMA |
| M01-12 | Nama sumber daya proyek pada keputusan eksplisit M01 | lengkap; `priceOv.M01` 4.000; ID/nama proyek tetap | SAMA (diselesaikan P1-04) |
| M01-13 | Baris TR-HSD `M.01` pada proyek yang M01-nya bernama “Semen Portland proyek” | 1 baris, `priceOv.M01` 4.000, alias ID dicatat di jejak | SAMA (diselesaikan P1-04) |

## Probe suite terkait pada HEAD ini

Dijalankan terpisah dari artefak; dicatat apa adanya, bukan bagian dari kelulusan.

| Perintah | Exit | Hasil |
|---|---|---|
| `node tests/run-report-group.mjs tests/r2/p2-aktual-2.test.ts` | 0 | 5/5 lulus setelah P1-04 (sebelumnya 3/5; dua kasus M01 berhenti pada validasi identitas) |
| `node tests/run-report-group.mjs tests/r2/universal-hsd.test.ts` | 1 | 27/28 lulus; satu-satunya kegagalan pada referensi A1 sintetis (`UJI01`), bukan kasus M01 |

## Batas

- Bukan uji UI/browser/native Windows; tidak menggantikan P9, E2E, atau Q10.
- Peta ini memakai fixture sintetis kecil, bukan seluruh matriks multi-gedung.
- Temuan KS-08 masih merupakan cacat kontrak terukur. M01-12 dan M01-13 diselesaikan P1-04; kasusnya kini memaku kontrak yang berlaku (bukan TEMUAN). Peta ini tidak menyatakan produk lulus.
