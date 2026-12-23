// Uji G3 Dokumen60 (ID 20–26) — proyek sintetis deterministik, hitung tangan.
// Basis hitung tangan (overhead 10% + profit 5% = 15%):
//  G3.01 langsung = 1×100.000 (U01) + 1×500.000 (B01) = 600.000; total = 690.000
//  G3.02 langsung = 2×200.000 (A01) = 400.000;                total = 460.000
//  i1: 2×G3.01 → RAB 1.380.000, RAP 1.200.000 | i2: 3×G3.02 → RAB 1.380.000, RAP 1.200.000
//  i3: 1×G3.01 → RAB 690.000,   RAP 600.000
//  Total: A=3.450.000, RAP=3.000.000, selisih=450.000; Bab I RAB 2.760.000/RAP 2.400.000,
//  Bab II RAB 690.000/RAP 600.000. PPN 11% → totalAkhir 3.829.500, bulat 3.829.000.
import assert from "node:assert/strict";
import { test } from "node:test";
import { compute, summarize } from "@/domain/compute";
import { cellVal, isFCell, type ReportCtx, type ReportDoc } from "@/domain/reports/contract";
import { BID_BLOCKER, G3 } from "@/domain/reports/g3";
import type { Project, ProjectInfo, WorkItem } from "@/domain/types";

const approx = (a: unknown, b: number, eps = 1e-6) =>
  assert.ok(typeof a === "number" && Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${String(a)} ≠ ${b}`);

function makeProject(extra: Partial<Project> = {}, internal02: number | null = 7): Project {
  const items: WorkItem[] = [
    { id: "g1", level: 0, type: "group", name: "BAB I" },
    { id: "i1", level: 1, type: "item", name: "Pekerjaan A", unit: "unit", ahsp: "G3.01", qty: 2 },
    { id: "i2", level: 1, type: "item", name: "Pekerjaan B", unit: "unit", ahsp: "G3.02", qty: 3 },
    { id: "g2", level: 0, type: "group", name: "BAB II" },
    { id: "i3", level: 1, type: "item", name: "Pekerjaan C", unit: "unit", ahsp: "G3.01", qty: 1 },
  ];
  const info: ProjectInfo = {
    name: "Proyek Uji G3", lokasi: "", tahun: 2026, pemilik: "Pemilik Uji", sumberHarga: "", acuan: "",
    overhead: 10, profit: 5, ppn: 11, durasi: 10, minggu: 0, luas: 0, lantai: 1,
  };
  return {
    id: "P-G3", info, items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false,
    customResources: [
      { id: "U01", kind: "upah", name: "Tenaga uji", unit: "OH", price: 100000 },
      { id: "B01", kind: "bahan", name: "Bahan uji", unit: "unit", price: 500000 },
      { id: "A01", kind: "alat", name: "Alat uji", unit: "unit", price: 200000 },
    ],
    customAhsp: [
      { code: "G3.01", name: "Analisa Uji A", unit: "unit", comps: [["U01", 1], ["B01", 1]] },
      { code: "G3.02", name: "Analisa Uji B", unit: "unit", comps: [["A01", 2]], ...(internal02 !== null ? { overhead: internal02 } : {}) },
    ],
    ...extra,
  };
}
const ctxOf = (p: Project): ReportCtx => ({ p, c: compute(p), sum: summarize(p), week: 0 });
const allRows = (d: ReportDoc) => d.sections.flatMap((s) => [...s.rows, ...(s.foot ?? [])]);
const findRow = (d: ReportDoc, needle: string) =>
  allRows(d).find((r) => r.some((c) => typeof cellVal(c) === "string" && (cellVal(c) as string).includes(needle)));
const valAt = (row: ReturnType<typeof findRow>, idx: number) => cellVal(row![idx]);

test("G3: kunci 20–26 lengkap dengan judul terikat", () => {
  assert.deepEqual(Object.keys(G3).sort(), ["20", "21", "22", "23", "24", "25", "26"]);
  const ctx = ctxOf(makeProject());
  const titles: Record<string, string> = {
    "20": "RAB penawaran", "21": "Daftar kuantitas dan harga penawaran", "22": "AHSP penawaran",
    "23": "RAP", "24": "Rekap RAP", "25": "Perbandingan RAB penawaran RAP", "26": "Overhead dan keuntungan",
  };
  for (const [id, t] of Object.entries(titles)) assert.equal(G3[id](ctx).title, t, `ID ${id}`);
});

test("(a) 20 RAB penawaran: struktur penuh compute, pcell item, footer summarize, terbilang bulat", () => {
  const p = makeProject();
  const ctx = ctxOf(p);
  const d = G3["20"](ctx);
  assert.equal(d.id, "20");
  const rowA = findRow(d, "Pekerjaan A")!;
  assert.equal(valAt(rowA, 4), 690000); // harga satuan penawaran G3.01
  assert.equal(valAt(rowA, 5), 1380000);
  assert.ok(isFCell(rowA[5]) && rowA[5].f === "prod:3,4", "jumlah item = volume × harga satuan");
  const bab1 = findRow(d, "BAB I")!;
  assert.equal(valAt(bab1, 5), 2760000);
  assert.equal(valAt(findRow(d, "Jumlah (A"), 5), 3450000);
  assert.equal(valAt(findRow(d, "Dibulatkan"), 5), 3829000);
  assert.equal(d.terbilang, ctx.sum.bulat);
  assert.equal(d.terbilang, 3829000);
  assert.ok(d.traces.join("\n").includes("Basis harga penawaran = dokumen proyek saat ini"));
});

test("(a) 21 daftar kuantitas dan harga penawaran: item saja, footer scl", () => {
  const d = G3["21"](ctxOf(makeProject()));
  const body = d.sections[0].rows;
  assert.equal(body.length, 3); // hanya item, tanpa baris bab
  assert.equal(valAt(body[0] as never, 5), 1380000);
  const aCell = findRow(d, "Jumlah (A")![5];
  assert.equal(cellVal(aCell), 3450000);
  assert.ok(isFCell(aCell) && aCell.f === "sum:5");
});

test("(a) 22 AHSP penawaran: ahspCalc per kode, pcell komponen, total per satuan", () => {
  const d = G3["22"](ctxOf(makeProject()));
  assert.equal(d.sections.length, 2);
  const s1 = d.sections[0];
  assert.match(s1.title ?? "", /G3\.01/);
  const bahan = s1.rows.find((r) => cellVal(r[0]) === "B01")!;
  assert.equal(cellVal(bahan[5]), 500000);
  assert.equal(cellVal(bahan[6]), 500000);
  assert.ok(isFCell(bahan[6]) && bahan[6].f === "prod:4,5");
  const total1 = (s1.foot ?? []).find((r) => r.some((c) => typeof cellVal(c) === "string" && (cellVal(c) as string).includes("Harga satuan penawaran")))![6];
  assert.equal(cellVal(total1), 690000);
  const total2 = (d.sections[1].foot ?? []).find((r) => r.some((c) => typeof cellVal(c) === "string" && (cellVal(c) as string).includes("Harga satuan penawaran")))![6];
  assert.equal(cellVal(total2), 460000);
});

test("(a) 23 RAP: totalDirect per item, footer scl RAP + selisih info, terbilang = rap", () => {
  const ctx = ctxOf(makeProject());
  const d = G3["23"](ctx);
  const rowA = findRow(d, "Pekerjaan A")!;
  assert.equal(valAt(rowA, 4), 600000); // direct G3.01 tanpa markup
  assert.equal(valAt(rowA, 5), 1200000);
  assert.ok(isFCell(rowA[5]) && rowA[5].f === "prod:3,4");
  const rapCell = findRow(d, "RAP — total")![5];
  assert.equal(cellVal(rapCell), 3000000);
  assert.ok(isFCell(rapCell) && rapCell.f === "sum:5");
  assert.equal(valAt(findRow(d, "Selisih ke total"), 5), 450000);
  assert.equal(ctx.sum.rap, 3000000);
  assert.equal(d.terbilang, 3000000); // rap apa adanya, bukan bulat
});

test("(a) 24 Rekap RAP: per bab totalDirect + bobot, tanpa pembulatan", () => {
  const d = G3["24"](ctxOf(makeProject()));
  const b1 = findRow(d, "BAB I")!;
  assert.equal(valAt(b1, 2), 2400000);
  approx(valAt(b1, 3), 80);
  const b2 = findRow(d, "BAB II")!;
  assert.equal(valAt(b2, 2), 600000);
  approx(valAt(b2, 3), 20);
  const tot = findRow(d, "Total RAP")!;
  assert.equal(cellVal(tot[2]), 3000000);
  assert.ok(isFCell(tot[2]) && tot[2].f === "sum:2");
  assert.equal(d.terbilang, 3000000);
});

test("(a) 25 perbandingan: RAB sebelum PPN vs RAP vs selisih hitung tangan", () => {
  const ctx = ctxOf(makeProject());
  const d = G3["25"](ctx);
  const b1 = findRow(d, "BAB I")!;
  assert.deepEqual([cellVal(b1[2]), cellVal(b1[3]), cellVal(b1[4])], [2760000, 2400000, 360000]);
  const tot = findRow(d, "Total")!;
  assert.equal(cellVal(tot[2]), 3450000); // = sum.a, sebelum PPN
  assert.equal(cellVal(tot[3]), 3000000); // = sum.rap
  assert.equal(cellVal(tot[4]), 450000);
  assert.equal(ctx.sum.totalAkhir, 3829500);
  assert.notEqual(cellVal(tot[2]), ctx.sum.totalAkhir);
  assert.ok(d.traces.join("\n").includes("sebelum PPN"));
});

test("(a) 26 overhead: tarif 10+5, markup per AHSP, total A−RAP, K1 disebut bila ada", () => {
  const d = G3["26"](ctxOf(makeProject()));
  assert.equal(valAt(findRow(d, "Total markup proyek"), 1), 15);
  assert.equal(valAt(findRow(d, "Overhead (info.overhead)"), 1), 10);
  assert.equal(valAt(findRow(d, "Keuntungan (info.profit)"), 1), 5);
  const a1 = findRow(d, "G3.01")!;
  assert.equal(cellVal(a1[3]), 600000); // langsung/satuan
  assert.equal(cellVal(a1[4]), 90000); // markup/satuan 15%
  assert.equal(cellVal(a1[5]), 690000); // total/satuan
  approx(cellVal(a1[6]), 15);
  assert.ok(isFCell(a1[6]) && a1[6].f === "pct:4,3");
  assert.equal(valAt(findRow(d, "Total nilai overhead"), 1), 450000);
  assert.equal(valAt(findRow(d, "Jumlah sebelum pajak (A)"), 1), 3450000);
  // K1: G3.02 tersimpan 7%; markup proyek 15% → tarif kanonis efektif 0 (analysisRate)
  const k1 = findRow(d, "G3.02")!;
  const k1Section = d.sections.find((s) => (s.title ?? "").includes("K1"));
  assert.ok(k1Section, "seksi K1 harus ada bila tarif internal tersimpan");
  assert.ok(k1Section.rows.some((r) => cellVal(r[0]) === "G3.02" && cellVal(r[1]) === 7 && cellVal(r[2]) === 0));
  void k1;
  // Tanpa tarif internal tersimpan: K1 tidak disebut sama sekali
  const d2 = G3["26"](ctxOf(makeProject({}, null)));
  assert.ok(!d2.sections.some((s) => (s.title ?? "").includes("K1")));
  assert.ok(!d2.traces.join("\n").includes("Tarif internal"));
});

test("(b) priceOv kosong → 20/21/22 diblokir persis, 23–26 tidak kena blocker penawaran", () => {
  const ctx = ctxOf(makeProject()); // priceOv undefined
  for (const id of ["20", "21", "22"]) {
    assert.ok(G3[id](ctx).blockers.includes(BID_BLOCKER), `ID ${id} harus memuat blocker penawaran persis`);
  }
  for (const id of ["23", "24", "25", "26"]) {
    assert.ok(!G3[id](ctx).blockers.includes(BID_BLOCKER), `ID ${id} tidak boleh kena blocker penawaran`);
  }
  // priceOv objek kosong juga kosong
  const ctx2 = ctxOf(makeProject({ priceOv: {} }));
  assert.ok(G3["20"](ctx2).blockers.includes(BID_BLOCKER));
});

test("(c) priceOv terisi sebagian → blocker hilang, angka berubah sesuai override saja", () => {
  const ctx = ctxOf(makeProject({ priceOv: { B01: 700000 } })); // B01 500.000 → 700.000
  for (const id of ["20", "21", "22"]) {
    assert.ok(!G3[id](ctx).blockers.some((b) => b.includes("Belum ada harga penawaran")), `ID ${id} tanpa blocker itu`);
  }
  // G3.01: langsung 800.000, total 920.000; G3.02 tidak berubah 460.000
  const d20 = G3["20"](ctx);
  assert.equal(valAt(findRow(d20, "Pekerjaan A"), 4), 920000);
  assert.equal(valAt(findRow(d20, "Pekerjaan A"), 5), 1840000);
  assert.equal(valAt(findRow(d20, "Pekerjaan B"), 4), 460000);
  assert.equal(valAt(findRow(d20, "Jumlah (A"), 5), 4140000);
  assert.equal(ctx.sum.rap, 3600000);
  const d22 = G3["22"](ctx);
  const bahan = d22.sections[0].rows.find((r) => cellVal(r[0]) === "B01")!;
  assert.equal(cellVal(bahan[5]), 700000);
  assert.equal(cellVal(bahan[6]), 700000);
  const d25 = G3["25"](ctx);
  const tot = findRow(d25, "Total")!;
  assert.deepEqual([cellVal(tot[2]), cellVal(tot[3]), cellVal(tot[4])], [4140000, 3600000, 540000]);
});

test("varian: proyek kosong ditahan blocker; kode AHSP tak dikenal diblokir 22/26", () => {
  const empty = makeProject({ items: [], customAhsp: [], customResources: [] });
  const d = G3["20"](ctxOf(empty));
  assert.ok(d.blockers.some((b) => b.includes("Belum ada pekerjaan")));
  assert.ok(d.blockers.includes(BID_BLOCKER));

  const unknown = makeProject({ priceOv: { B01: 700000 } });
  unknown.items = [{ id: "i9", level: 0, type: "item", name: "Pekerjaan X", unit: "unit", ahsp: "TIDAK-ADA.99", qty: 1 }];
  const ctxU = ctxOf(unknown);
  const d22 = G3["22"](ctxU);
  assert.ok(d22.blockers.some((b) => b.includes("TIDAK-ADA.99")));
  assert.ok(!d22.blockers.includes(BID_BLOCKER)); // priceOv terisi — blocker hanya soal kode
  assert.ok(d22.sections[0].rows.some((r) => typeof cellVal(r[0]) === "string" && (cellVal(r[0]) as string).includes("tidak ada")));
  const d26 = G3["26"](ctxU);
  assert.ok(d26.blockers.some((b) => b.includes("TIDAK-ADA.99")));
});
