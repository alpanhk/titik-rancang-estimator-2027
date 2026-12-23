import test from "node:test";
import assert from "node:assert/strict";
import {
  applyPustakaPreview, previewCsvPustaka, previewTrdbCadangan,
} from "../../src/domain/importPustaka";
import { analyzePaste } from "../../src/panels/gridIO";
import type { Project } from "../../src/domain/types";

// Proyek sintetis: L01 buruh master; M01 semen master; SYN-M custom proyek (manual priceOv),
// SYN-PIN terkunci pin snapshot. Item & ID dipertahankan apa adanya.
function project(): Project {
  return {
    id: "R2-P1IMPOR", hasModel: false,
    info: {
      name: "Proyek Impor", lokasi: "Uji", tahun: 2026, pemilik: "Uji",
      sumberHarga: "uji", acuan: "", overhead: 0, profit: 0, ppn: 0,
      durasi: 1, minggu: 0, luas: 0, lantai: 1, rounding: 1,
    },
    items: [
      { id: "row-A", type: "item", level: 1, name: "Pekerjaan A", unit: "m²", qty: 10, price: 12345 },
      { id: "row-B", type: "item", level: 1, name: "Pekerjaan B manual", unit: "kg", qty: 2, ahsp: "SYN-A" },
    ],
    customResources: [
      { id: "SYN-M", kind: "bahan", name: "Campuran uji", unit: "kg", price: 4000 },
      { id: "SYN-PIN", kind: "bahan", name: "Bahan pin", unit: "kg", price: 1111 },
    ],
    customAhsp: [{ code: "SYN-A", name: "Analisa uji", unit: "m²", comps: [["SYN-M", 1]] }],
    priceOv: { "SYN-M": 5000 },
    snapshotProyek: {
      datasetId: "TEST", versiDatasetDipin: "TEST-1", priceBookId: "TEST", faktorSaatPin: 1,
      schemaVersion: "1", dikunciPada: "2026-01-01", hashSnapshot: "snth",
      hargaEfektif: [{ resourceId: "SYN-PIN", datasetId: "TEST", versiDataset: "TEST-1", satuan: "kg", hargaDasarSaatPin: 2222, faktorSaatPin: 1, hargaEfektif: 2222, statusVerifikasiSaatPin: "test" }],
    },
    notes: {}, sched: {}, prog: {}, act: {},
  };
}

const CSV_TEMPLAT = [
  "\ufeffKode;Uraian;Satuan;Harga;Sumber",
  "SYN-BARU;Bahan baru uji;kg;7.500;Templat uji 3301",
  "M01;Semen uji;kg;12.000;Templat uji 3301",
  "SYN-M;Campuran diganti;kg;9.000;Templat uji 3301",
  "SYN-PIN;Bahan pin diganti;kg;8.000;Templat uji 3301",
  "SYN-BARU;Bahan baru uji;kg;7.500;Templat uji 3301",
  "RUSAK;Harga nol;kg;0;Templat uji 3301",
  ";Kode kosong;kg;1000;Templat uji 3301",
].join("\n");

test("p1-impor CSV templat: pratinjau mengenali skema, duplikat & baris rusak dilaporkan, manual/pin dilindungi", () => {
  const p = project();
  const prev = previewCsvPustaka(CSV_TEMPLAT, p, "HSD-3301.csv");
  assert.equal(prev.ok, true, prev.rejects.join("; "));
  assert.equal(prev.kind, "csv-template");
  assert.match(prev.version, /kode/);
  const byKey = new Map(prev.rows.map((r) => [r.key, r]));
  assert.equal(byKey.get("SYN-BARU")?.action, "apply");
  assert.equal(byKey.get("SYN-BARU")?.price, 7500);
  assert.equal(byKey.get("M01")?.action, "apply");
  assert.equal(byKey.get("SYN-M")?.action, "protected", "priceOv manual menang atas CSV");
  assert.equal(byKey.get("SYN-PIN")?.action, "protected", "pin menang atas CSV");
  assert.ok(prev.rejects.some((r) => /duplikat/i.test(r)), prev.rejects.join(" | "));
  assert.ok(prev.rejects.some((r) => /nol/i.test(r)), prev.rejects.join(" | "));
  assert.ok(prev.rejects.some((r) => /kode kosong/i.test(r)), prev.rejects.join(" | "));
  assert.ok(prev.changes.some((c) => c.key === "SYN-BARU" && c.after === 7500));
  assert.ok(prev.fingerprint.length >= 8);
  // Pratinjau tidak memutasi proyek asal.
  assert.equal(p.customResources?.some((r) => r.id === "SYN-BARU"), false);
  assert.equal(p.priceOv?.["SYN-M"], 5000);
});

test("p1-impor CSV: salinan baru membawa harga, ID & manual asal utuh; impor kedua ke salinan ditolak", () => {
  const p = project();
  const prev = previewCsvPustaka(CSV_TEMPLAT, p, "HSD-3301.csv");
  const { project: copy, applied, protectedCount } = applyPustakaPreview(p, prev, "P-SALINAN-1");
  assert.equal(copy.id, "P-SALINAN-1");
  assert.ok(applied >= 2, `applied=${applied}`);
  assert.equal(protectedCount, 2);
  assert.equal(copy.customResources?.find((r) => r.id === "SYN-BARU")?.price, 7500);
  assert.equal(copy.customResources?.find((r) => r.id === "SYN-BARU")?.unit, "kg");
  assert.equal(copy.customResources?.find((r) => r.id === "M01")?.price, 12000);
  assert.equal(copy.priceOv?.["SYN-M"], 5000, "manual tidak ditimpa di salinan");
  assert.equal(copy.customResources?.find((r) => r.id === "SYN-PIN")!.price, 1111, "pin tidak ditimpa");
  assert.deepEqual(copy.items.map((i) => i.id), ["row-A", "row-B"], "ID pekerjaan utuh");
  assert.equal(copy.items[0].price, 12345);
  // Asal tidak berubah.
  assert.equal(p.id, "R2-P1IMPOR");
  assert.equal(p.customResources?.some((r) => r.id === "SYN-BARU"), false);
  // Impor dua kali: pratinjau sama diterapkan ke salinan -> ditolak.
  assert.throws(() => applyPustakaPreview(copy, prev, "P-SALINAN-2"), /ganda|sudah/i);
});

test("p1-impor CSV: skema tak dikenal dan kosong ditolak eksplisit (jenis tak didukung)", () => {
  const p = project();
  const asing = previewCsvPustaka("diameter_mm;berat_kg_per_m;rumus\n8;0,395;0,006165*d*d", p);
  assert.equal(asing.ok, false);
  assert.match(asing.rejects.join(" "), /tidak didukung/i);
  const kosong = previewCsvPustaka("   \n", p);
  assert.equal(kosong.ok, false);
  assert.throws(() => applyPustakaPreview(p, asing, "P-X"), /tidak didukung/i);
});

const TRDB = JSON.stringify({
  format: "trdb-proyek/2", dataset: "2026-12-01",
  ruang: {
    area: "3301", nama: "Ruang uji", favorit: ["SYN-M"], draf: true,
    pos: [
      { area: "3301", id: "SYN-M", set: { volume: 3, persen: 10, mode: "max", harga: 6000 }, hargaSatuan: 6000, waktu: "2026-12-01T00:00:00Z" },
      { area: "3301", id: "L01", set: { volume: 2, persen: 0, mode: "min", harga: 85000 }, hargaSatuan: 85000, waktu: "2026-12-01T00:00:00Z" },
      { area: "3301", id: "TAK-KENAL", set: { volume: 1, persen: 0, mode: "min", harga: 1000 }, hargaSatuan: 1000, waktu: "2026-12-01T00:00:00Z" },
      { area: "3301", id: "M01", set: { volume: 0, persen: 0, mode: "min", harga: 1000 }, hargaSatuan: 1000, waktu: "2026-12-01T00:00:00Z" },
    ],
  },
});

test("p1-impor trdb-proyek/2: hargaSatuan dikenal diterapkan sebagai priceOv salinan; manual/asing/volume-0 dilaporkan", () => {
  const p = project();
  const prev = previewTrdbCadangan(TRDB, p, "cadangan.trdb.json");
  assert.equal(prev.ok, true, prev.rejects.join("; "));
  assert.equal(prev.kind, "trdb-cadangan");
  assert.equal(prev.version, "trdb-proyek/2");
  const byKey = new Map(prev.rows.map((r) => [r.key, r]));
  assert.equal(byKey.get("SYN-M")?.action, "protected", "manual priceOv SYN-M=5000 dilindungi dari 6000");
  assert.equal(byKey.get("L01")?.action, "apply");
  assert.equal(byKey.get("L01")?.price, 85000);
  assert.equal(byKey.get("TAK-KENAL")?.action, "skip");
  assert.equal(byKey.get("M01")?.action, "skip", "volume 0 tidak sah");
  assert.ok(prev.losses.some((l) => /volume/i.test(l) && /persen/i.test(l)), prev.losses.join(" | "));
  assert.ok(prev.losses.some((l) => /favorit|draf/i.test(l)), prev.losses.join(" | "));

  const { project: copy, applied } = applyPustakaPreview(p, prev, "P-TRDB-1");
  assert.equal(applied, 1);
  assert.equal(copy.priceOv?.["L01"], 85000);
  assert.equal(copy.priceOv?.["SYN-M"], 5000, "manual asal utuh di salinan");
  assert.equal(p.priceOv?.["L01"], undefined, "proyek aktif asal tidak berubah");
  assert.deepEqual(copy.items.map((i) => i.id), ["row-A", "row-B"]);
  assert.throws(() => applyPustakaPreview(copy, prev, "P-TRDB-2"), /ganda|sudah/i);
});

test("p1-impor trdb: hargaSatuan null/invalid jatuh ke set.harga; keduanya invalid dilewati tanpa mengubah aset", () => {
  const p = project();
  const before = structuredClone(p);
  const txt = JSON.stringify({
    format: "trdb-proyek/2", dataset: "2026-12-01",
    ruang: {
      area: "3301", nama: "Uji null", favorit: [], draf: false,
      pos: [
        { area: "3301", id: "L01", set: { volume: 1, persen: 0, mode: "min", harga: 91000 }, hargaSatuan: null, waktu: "2026-12-01T00:00:00Z" },
        { area: "3301", id: "M01", set: { volume: 1, persen: 0, mode: "min", harga: "bukan-angka" }, hargaSatuan: "rusak", waktu: "2026-12-01T00:00:00Z" },
        { area: "3301", id: "L02", set: { volume: 1, persen: 0, mode: "min" }, hargaSatuan: 88000, waktu: "2026-12-01T00:00:00Z" },
      ],
    },
  });
  const prev = previewTrdbCadangan(txt, p);
  const byKey = new Map(prev.rows.map((r) => [r.key, r]));
  assert.equal(byKey.get("L01")?.action, "apply");
  assert.equal(byKey.get("L01")?.price, 91000, "fallback set.harga bila hargaSatuan null");
  assert.equal(byKey.get("M01")?.action, "skip");
  assert.match(byKey.get("M01")?.reason ?? "", /harga satuan tidak sah/i);
  assert.equal(byKey.get("L02")?.price, 88000);
  assert.deepEqual(p, before, "pratinjau tidak mengubah aset lama");
  const { project: copy } = applyPustakaPreview(p, prev, "P-NULL-1");
  assert.equal(copy.priceOv?.["L01"], 91000);
  assert.equal(copy.priceOv?.["M01"], undefined, "harga invalid tidak pernah ditulis");
  assert.deepEqual(p, before, "asal tetap tidak berubah sesudah salinan dibuat");
});

// Skenario QA I-A4/I-A5 (koordinasi/qa/p2): CSV templat persis campuran valid-tidak-duplikat.
// Proyek asal tanpa priceOv manual; SYN-M custom 3000. Ringkasan pratinjau harus muncul
// (bukan kosong) dengan baris bermasalah terlihat, dan salinan kedua tidak menggandakan.
test("p1-impor QA-A4/A5: CSV templat QA -> ringkasan 2 diterapkan/2 ditolak; salinan kedua ditolak ganda", () => {
  const p = project();
  delete p.priceOv;
  p.customResources = [
    { id: "SYN-M", kind: "bahan", name: "Campuran Uji", unit: "kg", price: 3000 },
    { id: "SYN-L", kind: "upah", name: "Pelaksana Uji", unit: "OH", price: 80000 },
  ];
  const csvQa = [
    "Kode;Uraian;Satuan;Harga;Sumber",
    "SYN-M;Campuran Uji;kg;4700;QA",
    "SYN-BARU;Bahan Baru QA;kg;1000;QA",
    "SYN-L;Pelaksana Uji;OH;abc;QA",
    "SYN-M;Campuran Uji;kg;4700;QA",
  ].join("\n");
  const prev = previewCsvPustaka(csvQa, p, "pustaka-qa.csv");
  assert.equal(prev.ok, true, prev.rejects.join("; "));
  assert.equal(prev.summary, "2 baris diterapkan, 0 dilindungi manual/pin, 2 ditolak");
  assert.ok(prev.rejects.some((r) => /tidak sah|abc/i.test(r)), prev.rejects.join(" | "));
  assert.ok(prev.rejects.some((r) => /duplikat/i.test(r)), prev.rejects.join(" | "));
  const { project: copy, applied } = applyPustakaPreview(p, prev, "P-SALINAN-QA");
  assert.equal(applied, 2);
  assert.equal(copy.customResources?.find((r) => r.id === "SYN-M")?.price, 4700);
  assert.equal(copy.customResources?.find((r) => r.id === "SYN-BARU")?.price, 1000);
  // Proyek asal terlindungi: tidak berubah sama sekali.
  assert.equal(p.customResources?.find((r) => r.id === "SYN-M")?.price, 3000);
  assert.equal(p.customResources?.some((r) => r.id === "SYN-BARU"), false);
  // Berkas sama dua kali: pratinjau yang sama atas salinan harus ditolak (tak diterapkan ganda).
  const prev2 = previewCsvPustaka(csvQa, copy, "pustaka-qa.csv");
  assert.equal(prev2.ok, false, prev2.summary);
  assert.throws(() => applyPustakaPreview(copy, prev, "P-SALINAN-QA-2"), /ganda|sudah/i);
});

// Skenario QA I-A6/I-A7: CSV RAB dalam — header & baris kosong dilewati, rumus dievaluasi,
// tepat 3 baris data; analisis ulang atas teks yang sama menghasilkan analisis baru yang
// setara (bukan menggandakan apa pun di proyek — penerapan adalah keputusan dialog terpisah).
test("p1-impor QA-A6/A7: CSV RAB header+blank dilewati, rumus =2*3,5 -> 7, tepat 3 baris data", () => {
  const p = project();
  const text = [
    "Uraian\tSatuan\tVolume\tHarga satuan\tKode AHSP",
    "Impor dalam satu\tm2\t2\t5000\t",
    "Impor rumus\tm2\t=2*3,5\t7000\t",
    "Impor asing\tm2\t1\t\tSYN-ASINGXYZ",
    "",
  ].join("\n");
  const a = analyzePaste(text, p);
  const data = a.rows.filter((r) => !r.skip);
  assert.equal(data.length, 3, a.rows.map((r) => `${r.n}:${r.status}:${r.name}`).join(" | "));
  assert.deepEqual(data.map((r) => r.name), ["Impor dalam satu", "Impor rumus", "Impor asing"]);
  assert.equal(data[1].vol, 7);
  assert.equal(data[2].ahspUnknown, true);
  // Proyek asal tidak berubah oleh analisis (pratinjau murni).
  assert.equal(p.items.length, 2);
});

test("p1-impor trdb: versi/format lain, JSON rusak, dan metadata tak sah ditolak", () => {
  const p = project();
  const v1 = previewTrdbCadangan(JSON.stringify({ format: "trdb-proyek/1", dataset: "2026-01-01", ruang: { area: "3301", nama: "x", favorit: [], draf: false, pos: [] } }), p);
  assert.equal(v1.ok, false);
  assert.match(v1.rejects.join(" "), /trdb-proyek\/1/);
  assert.match(v1.rejects.join(" "), /tidak didukung/i);
  const rusak = previewTrdbCadangan("{bukan json", p);
  assert.equal(rusak.ok, false);
  assert.match(rusak.rejects.join(" "), /JSON/i);
  const meta = previewTrdbCadangan(JSON.stringify({ format: "trdb-proyek/2", dataset: "01/12/2026", ruang: { area: "33", nama: "x", favorit: [], draf: false, pos: [] } }), p);
  assert.equal(meta.ok, false);
  assert.ok(meta.rejects.length >= 2, meta.rejects.join(" | "));
});
