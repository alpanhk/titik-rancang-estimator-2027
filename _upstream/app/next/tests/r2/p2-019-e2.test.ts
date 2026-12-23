import test from "node:test";
import assert from "node:assert/strict";
import { exportBlockerSummary, exportReadiness } from "../../src/domain/revisionGuard";
import type { Project } from "../../src/domain/types";

function project(): Project {
  return {
    id: "R2-E2", hasModel: false,
    info: { name: "Uji E2", lokasi: "Metro (sintetis)", tahun: 2026, pemilik: "Uji", sumberHarga: "", acuan: "", overhead: 0, profit: 0, ppn: 0, durasi: 1, minggu: 0, luas: 0, lantai: 1 },
    items: [
      { id: "ACT1", level: 0, type: "group", name: "Utama" },
      { id: "row-A", level: 1, type: "item", name: "A", unit: "m2", qty: 10, price: 12000 },
    ],
    sched: { ACT1: { start: 0, dur: 4 } },
    notes: {}, prog: {}, act: {},
    commercial: { retentionPct: 5, opname: [{ id: "OP-1", week: 0, activityId: "ACT1", pct: 100, note: "awal" }], terms: [] },
  };
}

test("panel laporan: 0 galat layar + galat versi → tombol ekspor ditahan beralasan (bukan siap diam-diam)", () => {
  const r = exportReadiness(project(), { integrityErrors: 0, versionedErrors: [{ id: "BF-1", msg: "komponen hilang" }] });
  assert.equal(r.exportBlocked, true);
  assert.match(exportBlockerSummary(r), /ditahan/i);
  assert.match(exportBlockerSummary(r), /komponen hilang/);
  assert.equal(r.draftAllowed, true); // draf tetap boleh, final ditahan
});

test("panel laporan: bersih → tanpa ringkasan penghalang", () => {
  const r = exportReadiness(project(), { integrityErrors: 0, versionedErrors: [] });
  assert.equal(r.exportBlocked, false);
  assert.equal(exportBlockerSummary(r), "");
});

test("riwayat ambigu menahan ekspor final meski mesin versi bersih (draf tetap boleh)", () => {
  const p = project();
  p.commercial = {
    retentionPct: 5,
    opname: [{ id: "OP-1", week: 0, activityId: "ACT1", pct: 100, note: "lama" }],
    terms: [{ id: "T-L", name: "Termin lama", week: 0, gross: 120000, retention: 6000, downPayment: 0, previous: 0, net: 114000 }],
  };
  const r = exportReadiness(p, { integrityErrors: 0, versionedErrors: [] });
  assert.equal(r.exportBlocked, true);
  assert.match(exportBlockerSummary(r), /ambigu|ditahan/i);
  assert.equal(r.draftAllowed, true);
});
