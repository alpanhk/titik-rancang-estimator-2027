import test from "node:test";
import assert from "node:assert/strict";
import { REPORT_BUILDERS, ctxOf60 } from "@/domain/reports";
import { G4 } from "@/domain/reports/g4";
import { emitReportXlsx } from "@/domain/reports/xlsxEmit";
import { cellVal } from "@/domain/reports/contract";
import { buildNextComputeRequest } from "@/domain/nextRequest";
import { computeCanonical } from "@/domain/n3canonical";
import type { Project } from "@/domain/types";

const approx = (a: number, b: number, eps = 1e-9) =>
  assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const num = (c: unknown): number => Number(cellVal(c as never));

function fixture(): Project {
  return {
    id: "P-E1", hasModel: false,
    info: { name: "Uji E1", lokasi: "Uji", tahun: 2026, pemilik: "Uji", sumberHarga: "Survei uji", acuan: "AHSP uji", overhead: 5, profit: 10, ppn: 11, durasi: 4, minggu: 3, luas: 0, lantai: 1, rounding: 1000 },
    items: [
      { id: "g1", level: 0, type: "group", name: "BAB I" },
      { id: "iA", level: 1, type: "item", name: "Langsung A", unit: "m²", qty: 2, price: 80000 },
      { id: "iB", level: 1, type: "item", name: "AHSP pembagi", unit: "m²", qty: 3, ahsp: "SYN-D" },
      { id: "iC", level: 1, type: "item", name: "Tanpa pajak", unit: "m²", qty: 1, price: 40000, source: "[NONPPN]" },
      { id: "g2", level: 0, type: "group", name: "BAB II" },
      { id: "iD", level: 1, type: "item", name: "Pin pekerjaan", unit: "kg", qty: 3, ahsp: "SYN-PIN" },
    ],
    customResources: [
      { id: "RM1", kind: "bahan", name: "Material uji", unit: "kg", price: 5000 },
      { id: "RPIN", kind: "bahan", name: "Material pin", unit: "kg", price: 9999 },
    ],
    customAhsp: [
      { code: "SYN-D", name: "Analisa pembagi", unit: "m²", comps: [["RM1", 4, 2] as unknown as [string, number]] },
      { code: "SYN-PIN", name: "Analisa pin", unit: "kg", comps: [["RPIN", 1]] },
    ],
    snapshotProyek: {
      datasetId: "TEST", versiDatasetDipin: "TEST-1", priceBookId: "TEST", faktorSaatPin: 1,
      schemaVersion: "1", dikunciPada: "2026-01-01", hashSnapshot: "uji",
      hargaEfektif: [{ resourceId: "RPIN", datasetId: "TEST", versiDataset: "TEST-1", satuan: "kg", hargaDasarSaatPin: 33333, faktorSaatPin: 1, hargaEfektif: 33333, statusVerifikasiSaatPin: "uji" }],
    },
    sched: { g1: { start: 0, dur: 3 }, g2: { start: 2, dur: 2 } },
    commercial: { retentionPct: 10, downPaymentPct: 0, opname: [], terms: [], payments: [], actualEntries: [] },
    notes: {}, prog: {}, act: {},
  };
}

test("E1: jadwal material 30 memakai komponen kanonis berpembagi (bukan legacy tanpa pembagi)", () => {
  const p = fixture();
  const { request } = buildNextComputeRequest(p);
  const res = computeCanonical(request);
  if (!res.ok) throw new Error(res.error.message);
  // Bahan kanonis: RM1 (3 × 4/2 × 5000 = 30000) + RPIN pin (3 × 33333 = 99999) = 129999.
  // Legacy tanpa pembagi akan 60000 + 99999 = 159999.
  const expectedBahan = res.resourceNeeds.filter((n) => n.code === "RM1" || n.code === "RPIN").reduce((s, n) => s + n.amount, 0);
  assert.equal(expectedBahan, 129999);
  const ctx = ctxOf60(p);
  const d30 = G4["30"](ctx);
  assert.deepEqual(d30.blockers, [], d30.blockers.join(" | "));
  const foot = d30.sections[0].foot![0];
  assert.equal(num(foot[1]), expectedBahan);
});

test("E1: Kurva S 29 berbobot kanonis teralokasi (bukan sCurve legacy)", () => {
  const p = fixture();
  const { request } = buildNextComputeRequest(p);
  const res = computeCanonical(request);
  if (!res.ok) throw new Error(res.error.message);
  const byId = new Map(res.rows.map((r) => [r.id, r]));
  const alloc = (id: string) => (byId.get(id)?.amount ?? 0) * 1.15;
  const g1Amt = alloc("iA") + alloc("iB") + alloc("iC");
  const g2Amt = alloc("iD");
  const ctx = ctxOf60(p);
  const d29 = G4["29"](ctx);
  const rows = d29.sections[0].rows;
  // t=1: g1 (0..3) 1/3 jalan, g2 belum mulai.
  const expected1 = (g1Amt * (1 / 3)) / (g1Amt + g2Amt) * 100;
  approx(num(rows[1][1]), expected1, 1e-9);
  approx(num(rows[rows.length - 1][1]), 100, 1e-9);
});

test("E1 U11: teks klien 60 laporan bebas nama fungsi/field internal (jejak audit tetap ada)", () => {
  const p = fixture();
  const ctx = ctxOf60(p);
  const internal = /compute\(\)|summarize\(\)|ahspCalc|resourceNeeds\(|earnedValue\(|cashFlow\(|ctx\.[a-z]|sum\.[a-z]|reportWeekOf|totalDirect/;
  const offenders: string[] = [];
  for (const [id, builder] of Object.entries(REPORT_BUILDERS)) {
    const d = builder(ctx);
    const clientTexts: string[] = [d.purpose, ...d.blockers];
    for (const sec of d.sections) {
      if (sec.title) clientTexts.push(sec.title);
      if (sec.note) clientTexts.push(sec.note);
      for (const c of sec.columns) clientTexts.push(c.label);
      for (const r of [...(sec.rows ?? []), ...(sec.foot ?? [])]) {
        for (const cell of r) {
          const v = cellVal(cell);
          if (typeof v === "string") clientTexts.push(v);
        }
      }
    }
    for (const t of clientTexts) if (internal.test(t)) offenders.push(`${id}: ${t.slice(0, 120)}`);
    assert.ok(d.traces.length > 0, `${id} jejak audit hilang`);
  }
  assert.deepEqual(offenders, []);
});

test("E1 XLSX: 30 memuat cache kanonis 30000 + formula; 01 tetap kanonis", () => {
  const p = fixture();
  const ctx = ctxOf60(p);
  const xml30 = new TextDecoder().decode(emitReportXlsx(G4["30"](ctx), p));
  assert.ok(xml30.includes("<f>SUM("), "footer 30 memakai formula SUM");
  assert.ok(xml30.includes("<v>129999</v>"), "cache total material kanonis 129999 (30000 pembagi + 99999 pin)");
  const xml01 = new TextDecoder().decode(emitReportXlsx(G4["27"](ctx), p));
  assert.ok(xml01.includes("Lampiran audit"), "jejak audit di lampiran XLSX");
});
