// Uji terarah A13 (L3): panel Rekap + laporan G1 01 RAB / 02 Rekap RAB.
// Kasus: 2 bab, AHSP manual, update HSD, proyek flat tanpa bab, footer, bobot, overhead sekali.
// Jalankan: node tests/run-report-group.mjs tests/a13-l3-rekap.test.ts  (dari repo/next)
import assert from "node:assert/strict";
import { test } from "node:test";
import { compute } from "@/domain/compute";
import type { Project, WorkItem } from "@/domain/types";
import { G1 } from "@/domain/reports/g1";
import { cellVal, isFCell } from "@/domain/reports/contract";
import { ctxOf60 } from "@/domain/reports";
import { canonicalTotalsForRevision } from "@/domain/catalogProject";
import { rekapRowsModel } from "@/panels/pendukung";

const approx = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const fcell = (c: unknown) => {
  assert.ok(isFCell(c as never), `bukan FCell: ${JSON.stringify(c)}`);
  return c as { v: number | string; f?: string };
};
const it = (partial: Partial<WorkItem> & Pick<WorkItem, "id" | "type" | "name">): WorkItem => ({ level: 0, ...partial });

// Data sintetis deterministik: RU1 upah 100.000, RB1 bahan 50.000, RA1 alat 20.000.
// UJI.01 direct = 2×100.000 + 3×50.000 + 1×20.000 = 370.000; OHP proyek 10% diterapkan sekali.
// UJI.02 direct = 1×50.000 + 0,5×100.000 = 100.000.
function makeProject(items: WorkItem[], extra: Partial<Project> = {}): Project {
  return {
    id: "P-UJI-A13",
    info: {
      name: "Proyek Sintetis Uji A13", lokasi: "Uji", tahun: 2026, pemilik: "Pemilik Uji",
      sumberHarga: "Survei sintetis uji A13", acuan: "Acuan uji", overhead: 10, profit: 0, ppn: 11,
      durasi: 10, minggu: 0, luas: 0, lantai: 1, priceBookId: "SMG-2026-S2",
    },
    items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false,
    customResources: [
      { id: "RU1", kind: "upah", name: "Tenaga uji A13", unit: "OH", price: 100000, source: "Data sintetis uji A13" },
      { id: "RB1", kind: "bahan", name: "Bahan uji A13", unit: "kg", price: 50000, source: "Data sintetis uji A13" },
      { id: "RA1", kind: "alat", name: "Alat uji A13", unit: "jam", price: 20000, source: "Data sintetis uji A13" },
    ],
    customAhsp: [
      { code: "UJI.01", name: "Pekerjaan uji A13 satu", unit: "m²", comps: [["RU1", 2], ["RB1", 3], ["RA1", 1]] },
      { code: "UJI.02", name: "Pekerjaan uji A13 dua", unit: "m²", comps: [["RB1", 1], ["RU1", 0.5]] },
    ],
    ...extra,
  };
}

// Dua bab: bab I = UJI.01 (2 m²) + UJI.02 (5 m²); bab II = harga langsung 10 kg × 20.000.
const duaBab = () => makeProject([
  it({ id: "g1", type: "group", name: "BAB I A13" }),
  it({ id: "i1", type: "item", level: 1, name: "Pekerjaan A13 A", unit: "m²", ahsp: "UJI.01", qty: 2 }),
  it({ id: "i2", type: "item", level: 1, name: "Pekerjaan A13 B", unit: "m²", ahsp: "UJI.02", qty: 5 }),
  it({ id: "g2", type: "group", name: "BAB II A13" }),
  it({ id: "i3", type: "item", level: 1, name: "Pekerjaan A13 C", unit: "kg", qty: 10, price: 20000 }),
]);

// Proyek flat tanpa bab: item berlevel 1 tetapi tidak punya induk (hasil indentasi/impor).
const flatTanpaBab = () => makeProject([
  it({ id: "f1", type: "item", level: 1, name: "Flat A13 satu", unit: "m³", ahsp: "UJI.01", qty: 2 }),
  it({ id: "f2", type: "item", level: 1, name: "Flat A13 dua", unit: "m³", ahsp: "UJI.02", qty: 1 }),
]);

test("A13.01 01 RAB proyek flat tanpa bab: footer A = jumlah item, bukan 0", () => {
  const ctx = ctxOf60(flatTanpaBab());
  const d = G1["01"](ctx);
  const sec = d.sections[0];
  assert.equal(sec.rows.length, 2);
  const aCell = sec.foot![0][5];
  approx(Number(cellVal(aCell)), 924000); // 2×407.000 + 1×110.000
  assert.equal(fcell(aCell).f, "sumidx:5:0,1");
});

test("A13.02 02 Rekap RAB proyek flat tanpa bab: baris + bobot + footer A–E, tidak ditahan", () => {
  const ctx = ctxOf60(flatTanpaBab());
  const d = G1["02"](ctx);
  assert.deepEqual(d.blockers, []);
  const sec = d.sections[0];
  assert.equal(sec.rows.length, 2);
  const amounts = sec.rows.map((r) => Number(cellVal(r[2])));
  approx(amounts[0], 814000);
  approx(amounts[1], 110000);
  approx(amounts.reduce((s, v) => s + v, 0), ctx.sum.a);
  const bobot = sec.rows.map((r) => Number(fcell(r[3]).v));
  approx(bobot.reduce((s, v) => s + v, 0), 100);
  assert.equal(cellVal(sec.foot![0][2]), ctx.sum.a);
});

test("A13.03 02 dua bab: baris bab, bobot terhadap A, jumlah bobot 100%", () => {
  const ctx = ctxOf60(duaBab());
  const d = G1["02"](ctx);
  assert.deepEqual(d.blockers, []);
  const sec = d.sections[0];
  assert.equal(sec.rows.length, 2);
  const amounts = sec.rows.map((r) => Number(cellVal(r[2])));
  assert.equal(amounts[0] + amounts[1], ctx.sum.a);
  const bobot = sec.rows.map((r) => Number(fcell(r[3]).v));
  approx(bobot[0], (amounts[0] / ctx.sum.a) * 100);
  approx(bobot[0] + bobot[1], 100);
  assert.equal(fcell(sec.rows[0][3]).f, "pctsum:2");
});

test("A13.04 02 AHSP manual: overhead analisa diterapkan sekali, bab = A kanonis", () => {
  const p = makeProject(
    [
      it({ id: "g1", type: "group", name: "BAB MANUAL A13" }),
      it({ id: "m1", type: "item", level: 1, name: "Manual A13", unit: "m²", ahsp: "UJI.03", qty: 3 }),
    ],
    {
      info: {
        name: "Proyek manual A13", lokasi: "Uji", tahun: 2026, pemilik: "Pemilik Uji",
        sumberHarga: "Survei sintetis uji A13", acuan: "Acuan uji", overhead: 0, profit: 0, ppn: 11,
        durasi: 10, minggu: 0, luas: 0, lantai: 1, priceBookId: "SMG-2026-S2",
      },
      customAhsp: [{ code: "UJI.03", name: "Analisa manual A13", unit: "m²", overhead: 7, comps: [["RU1", 1]] }],
    },
  );
  const ctx = ctxOf60(p);
  const sec = G1["02"](ctx).sections[0];
  const amt = Number(cellVal(sec.rows[0][2]));
  approx(amt, 3 * 100000 * 1.07); // overhead analisa 7% sekali, bukan dua kali
  approx(ctx.sum.a, amt);
  approx(Number(fcell(sec.rows[0][3]).v), 100);
});

test("A13.05 update HSD (override harga upah): 02 ikut berubah, bobot tetap 100%", () => {
  const p1 = duaBab();
  const p2: Project = { ...duaBab(), priceOv: { RU1: 120000 } };
  const reportOf = (p: Project) => G1["02"](ctxOf60(p)).sections[0];
  const t1 = reportOf(p1).rows.reduce((s, r) => s + Number(cellVal(r[2])), 0);
  const t2 = reportOf(p2).rows.reduce((s, r) => s + Number(cellVal(r[2])), 0);
  assert.ok(t2 > t1, `${t2} tidak lebih besar dari ${t1}`);
  approx(t2, ctxOf60(p2).sum.a);
  const bobot = reportOf(p2).rows.map((r) => Number(fcell(r[3]).v));
  approx(bobot.reduce((s, v) => s + v, 0), 100);
});

test("A13.06 panel Rekap proyek flat tanpa bab: baris tampil, bukan kosong", () => {
  const p = flatTanpaBab();
  const t = canonicalTotalsForRevision(p)!;
  const view = rekapRowsModel(compute(p).rows, (id) => t.byId.get(id)?.amount, t.summary);
  assert.equal(view.length, 2);
  approx(view.reduce((s, r) => s + r.amount, 0), t.summary.a);
});

test("A13.07 panel Rekap bobot memakai A (markup sekali), jumlah bobot 100%", () => {
  const p = duaBab();
  const t = canonicalTotalsForRevision(p)!;
  const view = rekapRowsModel(compute(p).rows, (id) => t.byId.get(id)?.amount, t.summary);
  assert.equal(view.length, 2);
  approx(view.reduce((s, r) => s + r.amount, 0), t.summary.a);
  approx(view.reduce((s, r) => s + (r.bobot ?? 0), 0), 100);
});

test("A13.08 02 campuran bab + item tanpa induk: semua item terwakili", () => {
  const p = makeProject([
    it({ id: "o1", type: "item", level: 1, name: "Orphan A13", unit: "m²", ahsp: "UJI.02", qty: 2 }),
    it({ id: "g1", type: "group", name: "BAB A13" }),
    it({ id: "i1", type: "item", level: 1, name: "Anak A13", unit: "m²", ahsp: "UJI.01", qty: 1 }),
  ]);
  const ctx = ctxOf60(p);
  const sec = G1["02"](ctx).sections[0];
  assert.equal(sec.rows.length, 2);
  approx(sec.rows.reduce((s, r) => s + Number(cellVal(r[2])), 0), ctx.sum.a);
});

test("A13.09 paritas panel vs laporan 02: jumlah baris, jumlah, dan bobot sama", () => {
  const p = duaBab();
  const t = canonicalTotalsForRevision(p)!;
  const view = rekapRowsModel(compute(p).rows, (id) => t.byId.get(id)?.amount, t.summary);
  const sec = G1["02"](ctxOf60(p)).sections[0];
  assert.equal(view.length, sec.rows.length);
  for (let i = 0; i < view.length; i++) {
    approx(view[i].amount, Number(cellVal(sec.rows[i][2])));
    approx(view[i].bobot ?? 0, Number(fcell(sec.rows[i][3]).v));
  }
});
