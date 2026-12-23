// Tahap J · tugas 040 · agen 2 (revisi 1) — regresi J-OPEN-04 dan J-OPEN-07:
// KPI opname panel memakai basis kanonis dan minggu termin satu basis dengan laporan 50.
import test from "node:test";
import assert from "node:assert/strict";
import { canonicalTotalsForRevision } from "../../src/domain/catalogProject";
import { cumulativeOpname } from "../../src/domain/integration";
import { REPORT_BUILDERS, ctxOf60 } from "../../src/domain/reports";
import { cellVal } from "../../src/domain/reports/contract";
import type { Project } from "../../src/domain/types";
import type { Row } from "../../src/domain/compute";

function proyek(): Project {
  return {
    id: "P-J2B", hasModel: false,
    info: { name: "J2 revisi", lokasi: "Uji", tahun: 2026, pemilik: "Uji", sumberHarga: "Manual", acuan: "", overhead: 5, profit: 10, ppn: 11, durasi: 8, minggu: 1, luas: 0, lantai: 1 },
    items: [
      { id: "ACT1", level: 0, type: "group", name: "Pekerjaan utama" },
      { id: "row-A", level: 1, type: "item", name: "Pekerjaan A", unit: "m2", qty: 1, price: 120000 },
    ],
    sched: { ACT1: { start: 0, dur: 4 } },
    notes: {}, prog: {}, act: {},
    commercial: {
      retentionPct: 5,
      opname: [{ id: "OP-1", week: 1, activityId: "ACT1", pct: 100, note: "" }],
      terms: [{ id: "TRM-1", name: "Termin 1", week: 1, gross: 138000, retention: 6900, downPayment: 0, previous: 0, net: 131100 }],
      payments: [{ id: "PAY-1", week: 1, termId: "TRM-1", amount: 131100, note: "" }],
    },
  };
}

test("J-OPEN-04: KPI opname basis kanonis = 138.000 (bukan legacy 120.000)", () => {
  const p = proyek();
  const totals = canonicalTotalsForRevision(p)!;
  assert.ok(totals, "DTO kanonis tersedia");
  const factor = 1 + totals.markupPct / 100;
  const totalOf = (r: Row) => { const cr = totals.byId.get(r.id); return cr ? cr.amount * factor : r.total; };
  assert.equal(cumulativeOpname(p, 1), 120000, "basis legacy lama");
  assert.equal(cumulativeOpname(p, 1, { totalOf }), 138000, "basis kanonis panel");
});

test("J-OPEN-07: laporan 50 memakai minggu termin tersimpan, sama dengan panel dan laporan 42", () => {
  const doc = REPORT_BUILDERS["50"](ctxOf60(proyek()));
  const all = doc.sections.flatMap((s) => s.rows);
  const termRow = all.find((r) => String(cellVal(r[0])) === "Termin 1");
  assert.ok(termRow, "baris rincian termin ada");
  assert.equal(Number(cellVal(termRow![1])), 1, "minggu termin = 1 (bukan 2)");
  const payRow = all.find((r) => String(cellVal(r[1])) === "Termin 1" && r.length === 4);
  assert.ok(payRow, "baris rincian pembayaran ada");
  assert.equal(Number(cellVal(payRow![0])), 1, "minggu pembayaran = 1 (bukan 2)");
});
