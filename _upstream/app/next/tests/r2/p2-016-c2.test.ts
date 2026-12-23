import test from "node:test";
import assert from "node:assert/strict";
import { requiredQtyForTarget, supplierMinQtyBlock } from "../../src/panels/catalogReviewModel";
import { supplierQuoteDecision, type SupplierQuote } from "../../src/domain/supplierQuotes";
import type { Project } from "../../src/domain/types";

// Proyek sintetis: satu baris SYN-A volume 10, koefisien SEMEN 30 → kebutuhan 300 kg.
function project(): Project {
  return {
    id: "R2-D016", hasModel: false,
    info: { name: "Uji D16", lokasi: "Metro (sintetis)", tahun: 2026, pemilik: "Uji", sumberHarga: "", acuan: "", overhead: 0, profit: 0, ppn: 0, durasi: 1, minggu: 0, luas: 0, lantai: 1 },
    items: [{ id: "row-A", type: "item", level: 1, name: "Pasangan", unit: "m2", qty: 10, ahsp: "SYN-A" }],
    customResources: [{ id: "SEMEN", kind: "bahan", name: "Semen proyek", unit: "kg", price: 4000 }],
    customAhsp: [{ code: "SYN-A", name: "Analisa Uji", unit: "m2", comps: [["SEMEN", 30]] }],
    notes: {}, sched: {}, prog: {}, act: {},
  };
}

const quote: SupplierQuote = {
  id: "Q-MIN", supplier: "PT Minimum", evidence: "INV-2026-006", date: "2026-12-01", validUntil: "2027-01-31",
  region: "3374", description: "Semen Portland 50kg", spec: "OPC", unit: "kg", price: 5100, minQty: 500,
  taxIncluded: true, deliveryIncluded: true,
};

test("requiredQty target: volume baris × koefisien komponen = 300 kg", () => {
  assert.equal(requiredQtyForTarget(project(), ["row-A"], "SEMEN"), 300);
  assert.equal(requiredQtyForTarget(project(), ["row-A"], "TIDAKADA"), 0);
});

test("panel: di bawah minQty tampil beralasan minimum dan tidak menawarkan Terapkan", () => {
  const requiredQty = requiredQtyForTarget(project(), ["row-A"], "SEMEN");
  const block = supplierMinQtyBlock(quote, requiredQty);
  assert.ok(block);
  assert.match(block!, /minimum/i);
  assert.match(block!, /500/);
  assert.match(block!, /300/);
  // Jalur panel: bila terblokir, keputusan tidak dibuat sama sekali (tidak ada Terapkan).
  const offered = block ? null : supplierQuoteDecision(quote, { targetResourceId: "SEMEN", rowIds: ["row-A"] });
  assert.equal(offered, null);
});

test("panel: cukup/pas minimum dapat diteruskan ke keputusan domain yang berlaku", () => {
  const block = supplierMinQtyBlock(quote, 500);
  assert.equal(block, null);
  assert.equal(supplierMinQtyBlock(quote, 750), null);
  const dec = supplierQuoteDecision(quote, { targetResourceId: "SEMEN", rowIds: ["row-A"] });
  assert.ok(dec);
  assert.equal(dec!.effective, 5100);
});
