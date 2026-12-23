// Uji G2 Dokumen60 (ID 15-19): proyek sintetis kecil, hitung tangan.
// Jalankan: node tests/run-report-group.mjs tests/reports-g2.test.ts (dari repo/next)
import assert from "node:assert/strict";
import { test } from "node:test";
import { compute, resourceNeeds, summarize } from "@/domain/compute";
import { bbsTotal, bbsWeight } from "@/domain/integration";
import type { Project, ProjectInfo, WorkItem } from "@/domain/types";
import { cellVal, isFCell, type ReportCtx } from "@/domain/reports/contract";
import { G2 } from "@/domain/reports/g2";

const approx = (a: number, b: number, eps = 1e-9) =>
  assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);

function makeProject(items: WorkItem[], info: Partial<ProjectInfo> = {}, extra: Partial<Project> = {}): Project {
  return {
    id: "P-G2-UJI",
    info: {
      name: "Proyek Uji G2", lokasi: "", tahun: 2026, pemilik: "", sumberHarga: "", acuan: "",
      overhead: 0, profit: 0, ppn: 0, durasi: 10, minggu: 0, luas: 0, lantai: 1,
      priceBookId: "SMG-2026-S2", ...info,
    },
    items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false, ...extra,
  };
}
const it = (partial: Partial<WorkItem> & Pick<WorkItem, "id" | "type" | "name">): WorkItem => ({ level: 0, ...partial });
const ctxOf = (p: Project): ReportCtx => ({ p, c: compute(p), sum: summarize(p), week: 0 });

// Sumber daya + AHSP kustom deterministik (label uji pada nama).
const syntheticExtra: Partial<Project> = {
  customResources: [
    { id: "G2U1", kind: "upah", name: "Pekerja uji G2", unit: "OH", price: 100000 },
    { id: "G2B1", kind: "bahan", name: "Semen uji G2", unit: "kg", price: 2000 },
    { id: "G2B2", kind: "bahan", name: "Pasir uji G2", unit: "m³", price: 300000 },
    { id: "G2E1", kind: "alat", name: "Molen uji G2", unit: "jam", price: 50000 },
  ],
  customAhsp: [
    { code: "G2A.01", name: "AHSP uji A", unit: "m²", comps: [["G2U1", 0.5], ["G2B1", 2], ["G2B2", 0.1], ["G2E1", 0.2]] },
    { code: "G2B.01", name: "AHSP uji B", unit: "m²", comps: [["G2U1", 0.25], ["G2B1", 1], ["G2E1", 0.1]] },
  ],
};
// 1 bab + 2 item AHSP. BBS 2 baris Ø16 pada i2.
const normalProject = (extra: Partial<Project> = {}): Project =>
  makeProject(
    [
      it({ id: "g1", type: "group", name: "BAB I UJI" }),
      it({ id: "i1", type: "item", level: 1, name: "Pasangan uji A", unit: "m²", ahsp: "G2A.01", qty: 10 }),
      it({ id: "i2", type: "item", level: 1, name: "Pembesian uji B", unit: "m²", ahsp: "G2B.01", qty: 4 }),
    ],
    {},
    {
      ...syntheticExtra,
      bbs: [
        { id: "b1", itemId: "i2", mark: "B1", diameter: 16, shape: "Lurus + kait", a: 6, b: 0, c: 0, hook: 0.3, lap: 0, qty: 4 },
        { id: "b2", itemId: "i2", mark: "B2", diameter: 16, shape: "Tekuk L", a: 3, b: 0.5, c: 0, hook: 0.2, lap: 0, qty: 6 },
      ],
      ...extra,
    },
  );

// Hitung tangan kebutuhan (resourceNeeds: Σ vol×coef):
// G2U1: 10×0,5 + 4×0,25 = 6 OH ×100.000 = 600.000
// G2B1: 10×2 + 4×1 = 24 kg ×2.000 = 48.000 ; G2B2: 10×0,1 = 1 m³ ×300.000 = 300.000
// G2E1: 10×0,2 + 4×0,1 = 2,4 jam ×50.000 = 120.000
// BBS: b1 L=6,3 m ×4, b2 L=3,7 m ×6; perM Ø16 = 0,006165×256 = 1,57824 kg/m

test("G2: kunci ekspor persis 15..19 dengan judul terikat", () => {
  assert.deepEqual(Object.keys(G2).sort(), ["15", "16", "17", "18", "19"]);
  const ctx = ctxOf(normalProject());
  assert.equal(G2["15"](ctx).title, "Kebutuhan material");
  assert.equal(G2["16"](ctx).title, "Kebutuhan tenaga kerja");
  assert.equal(G2["17"](ctx).title, "Kebutuhan peralatan");
  assert.equal(G2["18"](ctx).title, "BBS");
  assert.equal(G2["19"](ctx).title, "Rekap besi");
  for (const id of ["15", "16", "17", "18", "19"]) {
    const d = G2[id](ctx);
    assert.equal(d.id, id);
    assert.deepEqual(d.blockers, [], `ID ${id} normal harus tanpa blocker`);
    assert.ok(d.purpose.endsWith("."), `purpose ${id} satu kalimat`);
  }
});

test("G2-15: kebutuhan material per baris sumber daya + footer uang saja", () => {
  const p = normalProject();
  const d = G2["15"](ctxOf(p));
  // cocok dengan domain resourceNeeds apa adanya
  const ref = resourceNeeds(p).filter((n) => n.r.kind === "bahan");
  assert.deepEqual(ref.map((n) => [n.r.id, n.qty, n.amount]), [["G2B1", 24, 48000], ["G2B2", 1, 300000]]);
  const s = d.sections[0];
  assert.equal(s.rows.length, 2);
  const [r1, r2] = s.rows;
  assert.deepEqual([r1[0], r1[1], r1[2], r1[3], r1[4]], ["G2B1", "Semen uji G2", "kg", 24, 2000]);
  assert.deepEqual([r2[0], r2[1], r2[2], r2[3], r2[4]], ["G2B2", "Pasir uji G2", "m³", 1, 300000]);
  assert.ok(isFCell(r1[5]) && r1[5].f === "prod:3,4" && cellVal(r1[5]) === 48000);
  assert.ok(isFCell(r2[5]) && r2[5].f === "prod:3,4" && cellVal(r2[5]) === 300000);
  const foot = s.foot![0];
  assert.equal(foot[3], null, "footer qty tidak dijumlah lintas satuan kg+m³");
  assert.ok(isFCell(foot[5]) && foot[5].f === "sum:5" && cellVal(foot[5]) === 348000);
  assert.equal(d.terbilang, 348000);
  assert.match(d.traces.join(" "), /resourceNeeds\(\)/);
});

test("G2-16/17: kebutuhan tenaga kerja dan peralatan", () => {
  const ctx = ctxOf(normalProject());
  const d16 = G2["16"](ctx);
  assert.equal(d16.sections[0].rows.length, 1);
  const u = d16.sections[0].rows[0];
  assert.deepEqual([u[0], u[2], u[3], u[4]], ["G2U1", "OH", 6, 100000]);
  assert.ok(isFCell(u[5]) && u[5].f === "prod:3,4" && cellVal(u[5]) === 600000);
  assert.ok(isFCell(d16.sections[0].foot![0][5]) && cellVal(d16.sections[0].foot![0][5]) === 600000);
  assert.match(d16.traces.join(" "), /resourceNeeds\(\)/);

  const d17 = G2["17"](ctx);
  assert.equal(d17.sections[0].rows.length, 1);
  const e = d17.sections[0].rows[0];
  assert.deepEqual([e[0], e[2], e[4]], ["G2E1", "jam", 50000]);
  approx(Number(e[3]), 2.4);
  assert.ok(isFCell(e[5]) && e[5].f === "prod:3,4" && cellVal(e[5]) === 120000);
  assert.ok(isFCell(d17.sections[0].foot![0][5]) && cellVal(d17.sections[0].foot![0][5]) === 120000);
  assert.match(d17.traces.join(" "), /resourceNeeds\(\)/);
});

test("G2-15: harga efektif mengikuti priceOv proyek, bukan harga master", () => {
  const p = normalProject({ priceOv: { G2B1: 2500 } });
  const d = G2["15"](ctxOf(p));
  const r1 = d.sections[0].rows[0];
  assert.equal(r1[4], 2500);
  assert.ok(isFCell(r1[5]) && cellVal(r1[5]) === 60000); // 24 × 2.500
  assert.ok(isFCell(d.sections[0].foot![0][5]) && cellVal(d.sections[0].foot![0][5]) === 360000);
});

test("G2-18: BBS per baris (bbsLength/bbsWeight) + footer total kg", () => {
  const p = normalProject();
  const d = G2["18"](ctxOf(p));
  const s = d.sections[0];
  assert.equal(s.rows.length, 2);
  const [r1, r2] = s.rows;
  // b1: 6,3 m × 4 btg; b2: 3,7 m × 6 btg; Ø16 perM 1,57824
  assert.deepEqual([r1[0], r1[1], r1[2], r1[3]], ["Pembesian uji B", "B1", 16, "Lurus + kait"]);
  approx(Number(r1[4]), 6.3); assert.equal(r1[5], 4);
  assert.ok(isFCell(r1[6]) && r1[6].f === "prod:4,5"); approx(Number(cellVal(r1[6])), 25.2);
  approx(Number(r1[7]), 1.57824);
  assert.ok(isFCell(r1[8]) && r1[8].f === "prod:6,7"); approx(Number(cellVal(r1[8])), 39.771648);
  assert.deepEqual([r2[0], r2[1], r2[2], r2[3]], ["Pembesian uji B", "B2", 16, "Tekuk L"]);
  approx(Number(r2[4]), 3.7); assert.equal(r2[5], 6);
  assert.ok(isFCell(r2[6]) && r2[6].f === "prod:4,5"); approx(Number(cellVal(r2[6])), 22.2);
  assert.ok(isFCell(r2[8]) && r2[8].f === "prod:6,7"); approx(Number(cellVal(r2[8])), 35.036928);
  // banding fungsi domain pada baris yang sama
  approx(Number(cellVal(r1[8])), bbsWeight(p.bbs![0]));
  approx(Number(cellVal(r2[8])), bbsWeight(p.bbs![1]));
  const foot = s.foot![0];
  assert.ok(isFCell(foot[6]) && foot[6].f === "sum:6"); approx(Number(cellVal(foot[6])), 47.4);
  assert.ok(isFCell(foot[8]) && foot[8].f === "sum:8"); approx(Number(cellVal(foot[8])), bbsTotal(p.bbs!));
  approx(Number(cellVal(foot[8])), 74.808576);
  assert.match(d.traces.join(" "), /bbsWeight/);
});

test("G2-19: rekap besi per diameter dari baris BBS yang sama", () => {
  const p = normalProject();
  const d = G2["19"](ctxOf(p));
  const s = d.sections[0];
  assert.equal(s.rows.length, 1, "kedua baris Ø16 menjadi satu kelompok diameter");
  const r = s.rows[0];
  assert.equal(r[0], 16);
  assert.equal(r[1], "B1, B2");
  assert.equal(r[2], 10); // 4+6 batang
  approx(Number(r[3]), 47.4); // 25,2+22,2 m
  approx(Number(r[4]), 1.57824);
  assert.ok(isFCell(r[5]) && r[5].f === "prod:3,4"); approx(Number(cellVal(r[5])), 74.808576);
  approx(Number(cellVal(r[5])), bbsTotal(p.bbs!));
  const foot = s.foot![0];
  assert.ok(isFCell(foot[2]) && foot[2].f === "sum:2" && cellVal(foot[2]) === 10);
  assert.ok(isFCell(foot[3]) && foot[3].f === "sum:3"); approx(Number(cellVal(foot[3])), 47.4);
  assert.ok(isFCell(foot[5]) && foot[5].f === "sum:5"); approx(Number(cellVal(foot[5])), 74.808576);
  assert.match(d.traces.join(" "), /bbsWeight/);
  // konsistensi 18 <-> 19: total berat sama persis dari sumber yang sama
  const d18 = G2["18"](ctxOf(p));
  approx(Number(cellVal(s.foot![0][5])), Number(cellVal(d18.sections[0].foot![0][8])));
});

test("G2 varian (b): p.bbs kosong -> 18/19 blockers + petunjuk panel BBS, bukan nol karangan", () => {
  for (const extra of [{ bbs: [] as Project["bbs"] }, { bbs: undefined }]) {
    const p = normalProject(extra);
    const ctx = ctxOf(p);
    for (const id of ["18", "19"]) {
      const d = G2[id](ctx);
      assert.ok(d.blockers.length > 0, `ID ${id} harus blocker`);
      assert.match(d.blockers.join(" "), /panel BBS/);
      assert.equal(d.sections[0].rows.length, 1);
      assert.equal(typeof d.sections[0].rows[0][0], "string");
      assert.ok(!d.sections[0].rows.flat().includes(0), "tidak ada angka 0 karangan pada section catatan");
      assert.equal(d.sections[0].foot, undefined);
    }
    // kebutuhan sumber daya tidak ikut terblokir oleh BBS kosong
    assert.deepEqual(G2["15"](ctx).blockers, []);
  }
});

test("G2 varian (c): proyek tanpa AHSP (harga langsung) -> 15-17 blockers/catatan, bukan nol", () => {
  const p = makeProject([
    it({ id: "g1", type: "group", name: "BAB I" }),
    it({ id: "i1", type: "item", level: 1, name: "Pekerjaan harga langsung", unit: "m²", qty: 5, price: 75000 }),
  ]);
  const ctx = ctxOf(p);
  assert.equal(resourceNeeds(p).length, 0);
  for (const id of ["15", "16", "17"]) {
    const d = G2[id](ctx);
    assert.ok(d.blockers.length > 0, `ID ${id} harus blocker`);
    assert.match(d.blockers.join(" "), /AHSP/);
    assert.equal(d.sections[0].rows.length, 1);
    assert.equal(typeof d.sections[0].rows[0][0], "string");
    assert.ok(!d.sections[0].rows.flat().includes(0), "tidak ada Rp0 karangan");
    assert.equal(d.sections[0].foot, undefined);
    assert.match(d.traces.join(" "), /resourceNeeds\(\)/);
  }
});
