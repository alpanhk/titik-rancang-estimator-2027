import test from "node:test";
import assert from "node:assert/strict";
import {
  SUPPLIER_HEADER, landedPriceCheck, parseSupplierQuotes, quoteMinQtyCheck, supplierQuoteDecision, supplierQuoteIdentity,
} from "../../src/domain/supplierQuotes";
import { previewApply, applyApproved } from "../../src/domain/catalogProject";
import type { Project } from "../../src/domain/types";

const HEADER = SUPPLIER_HEADER.join(";");
const row = (over: Record<string, string> = {}) => {
  const base: Record<string, string> = {
    id: "Q1", supplier: "PT Uji; Cabang Semarang", evidence: "INV-001/2026", date: "2026-12-01",
    validUntil: "2026-12-31", region: "3374", description: "Semen 50kg", spec: "OPC 50kg",
    unit: "sak", price: "Rp62.500", minQty: "10", taxIncluded: "true", deliveryIncluded: "false",
    ...over,
  };
  return SUPPLIER_HEADER.map((h) => {
    const v = base[h] ?? "";
    return /[;"]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  }).join(";");
};

test("D1 parser: BOM, kutip berisi titik koma, harga rupiah, boolean true/false/kosong", () => {
  const text = "\ufeff" + HEADER + "\n" + [
    row(),
    row({ id: "Q2", taxIncluded: "", deliveryIncluded: "true", price: "12500,50", minQty: "0" }),
  ].join("\n");
  const { rows, errors } = parseSupplierQuotes(text);
  assert.deepEqual(errors, []);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].supplier, "PT Uji; Cabang Semarang");
  assert.equal(rows[0].price, 62500);
  assert.equal(rows[0].taxIncluded, true);
  assert.equal(rows[0].deliveryIncluded, false);
  assert.equal(rows[1].price, 12500.5);
  assert.equal(rows[1].taxIncluded, null);
  assert.equal(rows[1].minQty, 0);
});

test("D1 parser: header tidak persis ditolak utuh; baris rusak per baris (tetap memparsing yang sah)", () => {
  const badHeader = parseSupplierQuotes("id;supplier;price\nQ1;PT X;1000");
  assert.equal(badHeader.rows.length, 0);
  assert.match(badHeader.errors.join(" "), /header/i);

  const text = [HEADER,
    row({ id: "OK1" }),
    row({ id: "OK1" }), // duplikat ID
    row({ id: "BAD-PRICE", price: "abc" }),
    row({ id: "ZERO", price: "0" }),
    row({ id: "BAD-DATE", date: "2026-13-01" }),
    row({ id: "EXPIRED-ORDER", date: "2026-12-31", validUntil: "2026-12-01" }),
    row({ id: "BAD-BOOL", taxIncluded: "ya" }),
    row({ id: "NO-SUPPLIER", supplier: "" }),
    row({ id: "NEG-QTY", minQty: "-1" }),
  ].join("\n");
  const { rows, errors } = parseSupplierQuotes(text);
  assert.deepEqual(rows.map((r) => r.id), ["OK1"]);
  const all = errors.join(" | ");
  assert.match(all, /duplikat/i);
  assert.match(all, /harga/i);
  assert.match(all, /tanggal|ISO/i);
  assert.match(all, /validUntil|berakhir sebelum/i);
  assert.match(all, /taxIncluded|boolean/i);
  assert.match(all, /supplier/i);
  assert.match(all, /minQty/i);
});

test("D1: identitas impor ulang ditolak; versi bukti berubah lolos; biaya lengkap saja yang landed", () => {
  const text = HEADER + "\n" + row();
  const first = parseSupplierQuotes(text);
  assert.equal(first.rows.length, 1);
  const seen = first.rows.map(supplierQuoteIdentity);
  const again = parseSupplierQuotes(text, { seenIdentities: seen });
  assert.equal(again.rows.length, 0);
  assert.match(again.errors.join(" "), /sudah pernah diimpor/i);
  const newEvidence = parseSupplierQuotes(HEADER + "\n" + row({ evidence: "INV-002/2026" }), { seenIdentities: seen });
  assert.equal(newEvidence.rows.length, 1, "bukti baru = versi penawaran baru");

  const q = first.rows[0];
  assert.equal(landedPriceCheck(q).ok, false, "deliveryIncluded=false -> ongkir belum ada nilai, landed tidak disimpulkan");
  assert.equal(landedPriceCheck(q).landed, null);
  const complete = parseSupplierQuotes(HEADER + "\n" + row({ deliveryIncluded: "true", taxIncluded: "false" })).rows[0];
  const landed = landedPriceCheck(complete);
  assert.equal(landed.ok, true);
  assert.equal(landed.landed, 62500);
  const unknownTax = parseSupplierQuotes(HEADER + "\n" + row({ deliveryIncluded: "true", taxIncluded: "" })).rows[0];
  assert.equal(landedPriceCheck(unknownTax).ok, false, "pajak tak dinyatakan -> tidak disimpulkan");
});

function projectWithPin(): Project {
  return {
    id: "R2-D1", hasModel: false,
    info: { name: "Uji D1", lokasi: "Uji", tahun: 2026, pemilik: "Uji", sumberHarga: "Uji", acuan: "Uji", overhead: 0, profit: 0, ppn: 11, durasi: 1, minggu: 0, luas: 0, lantai: 1 },
    items: [
      { id: "row-A", type: "item", level: 1, name: "Pasangan", unit: "m2", qty: 10, ahsp: "SYN-A" },
    ],
    customResources: [
      { id: "M01", kind: "bahan", name: "Semen proyek", unit: "sak", price: 50000 },
      { id: "RM1", kind: "bahan", name: "Material", unit: "kg", price: 10000 },
    ],
    customAhsp: [{ code: "SYN-A", name: "Analisa", unit: "m2", comps: [["M01", 2]] }],
    snapshotProyek: {
      datasetId: "TEST", versiDatasetDipin: "TEST-1", priceBookId: "TEST", faktorSaatPin: 1,
      schemaVersion: "1", dikunciPada: "2026-01-01", hashSnapshot: "uji",
      hargaEfektif: [{ resourceId: "M01", datasetId: "TEST", versiDataset: "TEST-1", satuan: "sak", hargaDasarSaatPin: 55000, faktorSaatPin: 1, hargaEfektif: 55000, statusVerifikasiSaatPin: "uji" }],
    },
    notes: {}, sched: {}, prog: {}, act: {},
  };
}

test("D1: keputusan penawaran lengkap masuk preview domain; pin dilindungi tanpa explicit, manual terproteksi", () => {
  const q = parseSupplierQuotes(HEADER + "\n" + row({ deliveryIncluded: "true", taxIncluded: "true", evidence: "INV-9/2026" })).rows[0];
  const dec = supplierQuoteDecision(q, { targetResourceId: "M01", rowIds: ["row-A"] });
  assert.ok(dec, "biaya lengkap -> keputusan dibuat");
  assert.equal(dec!.catalogResourceId, "Q1");
  assert.equal(dec!.mappingExplicit, true);
  assert.equal(dec!.verificationStatus, "review");

  const p = projectWithPin();
  const blocked = previewApply(p, ["row-A"], [dec!]);
  assert.equal(blocked.complete, false, "pin M01 (55000) dilindungi dari penawaran 62500 tanpa explicit");
  assert.match(blocked.decisions[0].reason, /terkunci|pin/i);

  const decExplicit = supplierQuoteDecision(q, { targetResourceId: "M01", rowIds: ["row-A"], explicit: true });
  const ready = previewApply(p, ["row-A"], [decExplicit!]);
  assert.equal(ready.complete, true, JSON.stringify(ready.decisions));
  const applied = applyApproved(p, ready);
  assert.equal(applied.ok, true, applied.ok ? "" : applied.reason);
  if (applied.ok) {
    assert.equal(applied.project.priceOv?.["M01"], 62500);
    const tr = applied.project.priceTraces?.[0]!;
    assert.equal(tr.catalogResourceId, "Q1");
    assert.equal(tr.sourceLocator, "INV-9/2026");
    assert.equal(tr.region, "3374");
  }

  // Biaya tidak lengkap -> tidak ada keputusan (null), harga proyek tidak disentuh.
  const incomplete = parseSupplierQuotes(HEADER + "\n" + row({ deliveryIncluded: "false" })).rows[0];
  assert.equal(supplierQuoteDecision(incomplete, { targetResourceId: "M01", rowIds: ["row-A"] }), null);
});

test("D1 FIX: minQty ditegakkan — di bawah minimum null beralasan angka, sama/lebih besar lolos", () => {
  const q = parseSupplierQuotes(HEADER + "\n" + row({ minQty: "500", deliveryIncluded: "true" })).rows[0];
  assert.equal(q.minQty, 500);
  assert.equal(supplierQuoteDecision(q, { targetResourceId: "M01", rowIds: ["row-A"], requiredQty: 300 }), null);
  const chk = quoteMinQtyCheck(q, 300);
  assert.equal(chk.ok, false);
  assert.match(chk.reason, /300/);
  assert.match(chk.reason, /500/);
  assert.ok(supplierQuoteDecision(q, { targetResourceId: "M01", rowIds: ["row-A"], requiredQty: 500 }));
  assert.ok(supplierQuoteDecision(q, { targetResourceId: "M01", rowIds: ["row-A"], requiredQty: 501 }));
  assert.equal(quoteMinQtyCheck(q, 500).ok, true);
  // Tanpa requiredQty: perilaku lama (keputusan dibuat bila biaya lengkap).
  assert.ok(supplierQuoteDecision(q, { targetResourceId: "M01", rowIds: ["row-A"] }));
});

test("D1 FIX: impor ulang — baris varian ber-ID sama ikut tertolak sesudah baris identitas ditolak", () => {
  const text = [HEADER,
    row({ id: "Q-001", evidence: "INV-1", price: "Rp5.250" }),
    row({ id: "Q-001", evidence: "INV-1B", price: "Rp5.300" }),
  ].join("\n");
  const first = parseSupplierQuotes(text);
  assert.equal(first.rows.length, 1, "parse pertama: varian duplikat-ID ditolak, pertama dipertahankan");
  const seen = first.rows.map(supplierQuoteIdentity);
  const second = parseSupplierQuotes(text, { seenIdentities: seen });
  assert.equal(second.rows.length, 0, "parse ulang: keduanya tertolak (identitas + duplikat ID)");
  assert.match(second.errors.join(" "), /sudah pernah diimpor/);
  assert.match(second.errors.join(" "), /duplikat/i);
});
