import test from "node:test";
import assert from "node:assert/strict";
import { previewPriceBookChange } from "../../src/domain/priceExplorer";
import type { Project } from "../../src/domain/types";

// Proyek sintetis: satu pekerjaan AHSP (SYN-A), satu harga langsung.
// Buku awal SMG-2026-S2 (×1,00) → JKT-2026-S2 (×1,13) pada PRICE_BOOKS simulasi.
function project(over: Partial<Project> = {}): Project {
  return {
    id: "R2-BOOK", hasModel: false,
    info: {
      name: "Uji buku", lokasi: "Semarang (sintetis)", tahun: 2026, pemilik: "Uji",
      sumberHarga: "Survei harga simulasi · Kota Semarang · Semester II 2026", acuan: "",
      overhead: 0, profit: 0, ppn: 0, durasi: 1, minggu: 0, luas: 0, lantai: 1,
      priceBookId: "SMG-2026-S2",
    },
    items: [
      { id: "row-A", type: "item", level: 1, name: "Lapisan A", unit: "m2", qty: 10, ahsp: "SYN-A" },
      { id: "row-B", type: "item", level: 1, name: "Langsung B", unit: "m2", qty: 2, price: 75000 },
    ],
    customResources: [
      { id: "SYN-M", kind: "bahan", name: "Campuran Uji", unit: "kg", price: 4000 },
      { id: "SYN-L", kind: "upah", name: "Pelaksana Uji", unit: "OH", price: 80000 },
    ],
    customAhsp: [{ code: "SYN-A", name: "Lapisan Uji", unit: "m2", comps: [["SYN-M", 3], ["SYN-L", 0.25]] }],
    notes: {}, sched: {}, prog: {}, act: {},
    ...over,
  };
}

test("pratinjau buku: faktor mengubah subtotal simulasi master, harga langsung tak berubah", () => {
  const prev = previewPriceBookChange(project(), "JKT-2026-S2");
  assert.equal(prev.fromId, "SMG-2026-S2");
  assert.equal(prev.factorFrom, 1);
  assert.equal(prev.factorTo, 1.13);
  assert.equal(prev.before, 320000 + 150000); // SYN-A 32000/m² ×10 + langsung
  assert.equal(prev.after, 361600 + 150000); // komponen master ×1,13; langsung tetap
  assert.equal(prev.delta, 41600);
});

test("pratinjau buku: override manual (priceOv) tidak ikut faktor", () => {
  const p = project({ priceOv: { "SYN-M": 5000 } });
  const prev = previewPriceBookChange(p, "JKT-2026-S2");
  assert.equal(prev.overridden, 1);
  assert.equal(prev.before, 350000 + 150000); // SYN-M 5000 tetap, SYN-L 80000
  assert.equal(prev.after, 376000 + 150000); // hanya SYN-L ×1,13
  assert.equal(prev.delta, 26000);
});

test("pratinjau buku: harga pin snapshot tidak ikut faktor; jejak terapan dilaporkan", () => {
  const p = project({
    snapshotProyek: {
      datasetId: "TEST", versiDatasetDipin: "TEST-1", priceBookId: "TEST", faktorSaatPin: 1,
      schemaVersion: "1", dikunciPada: "2026-01-01", hashSnapshot: "snth",
      hargaEfektif: [{ resourceId: "SYN-M", datasetId: "TEST", versiDataset: "TEST-1", satuan: "kg", hargaDasarSaatPin: 4000, faktorSaatPin: 1, hargaEfektif: 4000, statusVerifikasiSaatPin: "test" }],
    },
    priceTraces: [
      { resourceId: "SYN-M", catalogVersion: "TEST-1", unit: "kg", effectiveBefore: null, effectiveAfter: 4000, origin: "pin", replacedOrigin: null, reason: "Pin", decidedAt: "2026-01-01T00:00:00Z", rowIds: ["row-A"] },
    ],
  });
  const prev = previewPriceBookChange(p, "JKT-2026-S2");
  assert.equal(prev.pinned, 1);
  assert.equal(prev.traced, 1);
  assert.equal(prev.before, 320000 + 150000);
  // Semantik snapshot existing (compute.effPrice): proyek terpin memakai faktorSaatPin
  // untuk semua sumber tak-terpin — ganti buku tidak mengubah total proyek terpin sama sekali.
  assert.equal(prev.after, prev.before);
  assert.equal(prev.delta, 0);
});

test("pratinjau buku murni: proyek asal tidak berubah; buku sama delta nol", () => {
  const p = project();
  const prev = previewPriceBookChange(p, "JKT-2026-S2");
  assert.equal(p.info.priceBookId, "SMG-2026-S2");
  assert.equal(previewPriceBookChange(p, "SMG-2026-S2").delta, 0);
  assert.ok(prev.before > 0);
});
