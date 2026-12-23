// Uji builder laporan G1 (ID 01–14) — data proyek SINTETIS kecil berlabel, nilai banding hitung tangan.
// Jalankan: node tests/run-report-group.mjs tests/reports-g1.test.ts  (dari repo/next)
import assert from "node:assert/strict";
import { test } from "node:test";
import { compute, summarize } from "@/domain/compute";
import type { Project, WorkItem } from "@/domain/types";
import { G1 } from "@/domain/reports/g1";
import { cellVal, isFCell } from "@/domain/reports/contract";
import type { ReportCtx } from "@/domain/reports/contract";
import { emitReportXlsx } from "@/domain/reports/xlsxEmit";
import { terbilang } from "@/core/format";
import { cellMap, openXlsx, verifyFormulaCaches } from "./ref/readback";
import { numAt, rowWithText } from "./ref/util";

const approx = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const ctxOf = (p: Project): ReportCtx => ({ p, c: compute(p), sum: summarize(p), week: 0 });
const fcell = (c: unknown) => {
  assert.ok(isFCell(c as never), `bukan FCell: ${JSON.stringify(c)}`);
  return c as { v: number | string; f?: string };
};

// Data sintetis deterministik (berlabel uji): RU1 upah 100.000, RB1 bahan 50.000, RA1 alat 20.000.
// UJI.01: direct = 2×100.000 + 3×50.000 + 1×20.000 = 370.000; OHP 10% → 407.000.
// UJI.02: direct = 1×50.000 + 0,5×100.000 = 100.000; +10% → 110.000.
function makeProject(items: WorkItem[], extra: Partial<Project> = {}): Project {
  return {
    id: "P-UJI-G1",
    info: {
      name: "Proyek Sintetis Uji G1", lokasi: "Uji", tahun: 2026, pemilik: "Pemilik Uji",
      sumberHarga: "Survei sintetis uji G1", acuan: "Acuan uji", overhead: 10, profit: 0, ppn: 11,
      durasi: 10, minggu: 0, luas: 0, lantai: 1, priceBookId: "SMG-2026-S2",
    },
    items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false,
    customResources: [
      { id: "RU1", kind: "upah", name: "Tenaga uji G1", unit: "OH", price: 100000, source: "Data sintetis uji G1" },
      { id: "RB1", kind: "bahan", name: "Bahan uji G1", unit: "kg", price: 50000, source: "Data sintetis uji G1" },
      { id: "RA1", kind: "alat", name: "Alat uji G1", unit: "jam", price: 20000, source: "Data sintetis uji G1" },
    ],
    customAhsp: [
      { code: "UJI.01", name: "Pekerjaan uji G1 satu", unit: "m²", comps: [["RU1", 2], ["RB1", 3], ["RA1", 1]] },
      { code: "UJI.02", name: "Pekerjaan uji G1 dua", unit: "m²", comps: [["RB1", 1], ["RU1", 0.5]] },
    ],
    ...extra,
  };
}
const it = (partial: Partial<WorkItem> & Pick<WorkItem, "id" | "type" | "name">): WorkItem => ({ level: 0, ...partial });

// Proyek normal: Bab I = A (12 m² × 407.000 = 4.884.000) + B (5 m² × 110.000 = 550.000) = 5.434.000;
// Bab II = C (10 kg × 20.000 = 200.000). Total A = 5.634.000; PPN 11% = 619.740; akhir 6.253.740; bulat 6.253.000.
const normal = () => makeProject([
  it({ id: "g1", type: "group", name: "BAB I UJI" }),
  it({
    id: "i1", type: "item", level: 1, name: "Pekerjaan A", unit: "m²", ahsp: "UJI.01",
    vol: [{ id: "v1", ket: "Cor A", kind: "plt", n: 2, p: 3, l: 2, t: 1 }],
  }),
  it({ id: "i2", type: "item", level: 1, name: "Pekerjaan B", unit: "m²", ahsp: "UJI.02", qty: 5 }),
  it({ id: "g2", type: "group", name: "BAB II UJI" }),
  it({ id: "i3", type: "item", level: 1, name: "Pekerjaan C", unit: "kg", qty: 10, price: 20000 }),
]);

test("G1 mengekspos tepat ID 01–14 dengan judul terikat", () => {
  assert.deepEqual(Object.keys(G1).sort(), ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12", "13", "14"]);
  const ctx = ctxOf(normal());
  const titles: Record<string, string> = {
    "01": "RAB", "02": "Rekap RAB", "03": "BoQ", "04": "AHSP", "05": "Daftar harga upah", "06": "Daftar harga bahan",
    "07": "Daftar harga alat", "08": "Backup data perhitungan volume", "09": "Rekap volume",
    "10": "Analisis biaya operasi alat", "11": "Rincian SMKK", "12": "HPS", "13": "Kertas kerja HPS", "14": "Rekap survei dan sumber harga",
  };
  for (const [id, t] of Object.entries(titles)) {
    const d = G1[id](ctx);
    assert.equal(d.id, id);
    assert.equal(d.title, t);
    assert.ok(d.purpose.length > 10, `${id} purpose kosong`);
    assert.ok(d.traces.length >= 3, `${id} jejak baku hilang`);
  }
});

test("(a) 01 RAB: baris compute + footer summarize 7 baris + terbilang + sel formula", () => {
  const ctx = ctxOf(normal());
  const d = G1["01"](ctx);
  assert.deepEqual(d.blockers, []);
  assert.equal(d.terbilang, 6253000);
  const sec = d.sections[0];
  assert.equal(sec.rows.length, 5); // 2 bab + 3 item
  const itemA = sec.rows.find((r) => r[1] === "Pekerjaan A")!;
  assert.equal(cellVal(itemA[3]), 12);
  assert.equal(cellVal(itemA[4]), 407000);
  for (const cell of [itemA[5]]) { const fc = fcell(cell); assert.equal(fc.f, "prod:3,4"); assert.equal(fc.v, 4884000); }
  const bab1 = sec.rows.find((r) => r[1] === "BAB I UJI")!;
  assert.equal(fcell(bab1[5]).v, 5434000);
  const footVal = (label: string) => cellVal(sec.foot!.find((r) => String(r[0]).includes(label))![5]);
  assert.equal(footVal("Jumlah (sebelum pajak)"), 5634000);
  assert.equal(footVal("Dasar pengenaan pajak"), 5634000);
  assert.equal(footVal("PPN 11%"), 619740);
  assert.equal(footVal("Total akhir"), 6253740);
  assert.equal(footVal("Dibulatkan"), 6253000);
  assert.equal(footVal("Pembulatan (koreksi)"), -740);
  assert.equal(fcell(sec.foot![0][5]).f, "sumidx:5:0,3");
});

test("(a) 02 Rekap RAB: chapterRows jumlah+bobot, footer A–E", () => {
  const d = G1["02"](ctxOf(normal()));
  assert.deepEqual(d.blockers, []);
  const sec = d.sections[0];
  assert.equal(sec.rows.length, 2);
  assert.equal(cellVal(sec.rows[0][2]), 5434000);
  assert.equal(cellVal(sec.rows[1][2]), 200000);
  const b0 = fcell(sec.rows[0][3]);
  assert.ok(b0.f?.startsWith("pctsum:"), b0.f);
  approx(Number(b0.v), 96.4501242457, 1e-9); // 5.434.000/5.634.000×100
  approx(Number(fcell(sec.rows[1][3]).v), 3.5498757543, 1e-9); // 200.000/5.634.000×100
  const footVal = (label: string) => cellVal(sec.foot!.find((r) => String(r[0]).startsWith(label))![2]);
  assert.equal(footVal("A."), 5634000);
  assert.equal(footVal("B."), 5634000);
  assert.equal(footVal("C."), 619740);
  assert.equal(footVal("D."), 6253740);
  assert.equal(footVal("E."), 6253000);
  assert.equal(d.terbilang, 6253000);
});

test("(a) 03 BoQ: item saja tanpa baris bab", () => {
  const d = G1["03"](ctxOf(normal()));
  const sec = d.sections[0];
  assert.equal(sec.rows.length, 3);
  assert.ok(sec.rows.every((r) => r[2] !== "BAB I UJI" && r[2] !== "BAB II UJI"));
  const a = sec.rows[0];
  assert.equal(a[1], "UJI.01");
  assert.equal(cellVal(a[4]), 12);
  const amt = fcell(a[6]);
  assert.equal(amt.f, "prod:4,5");
  assert.equal(amt.v, 4884000);
  assert.equal(cellVal(sec.foot![0][6]), 5634000);
});

test("(a) 04 AHSP: komponen × harga efektif + overhead (UJI.01)", () => {
  const d = G1["04"](ctxOf(normal()));
  assert.deepEqual(d.blockers, []);
  const sec = d.sections.find((s) => s.title?.startsWith("UJI.01"))!;
  assert.ok(sec);
  const ru = sec.rows.find((r) => r[0] === "RU1")!;
  assert.equal(cellVal(ru[3]), 2);
  assert.equal(cellVal(ru[4]), 100000);
  const amt = fcell(ru[5]);
  assert.equal(amt.f, "prod:3,4");
  assert.equal(amt.v, 200000);
  const ohp = sec.rows.find((r) => String(r[1]).includes("Overhead"))!;
  assert.equal(fcell(ohp[5]).v, 37000);
  const tot = sec.rows.find((r) => String(r[1]).includes("Harga satuan pekerjaan"))!;
  assert.equal(fcell(tot[5]).v, 407000);
  assert.equal(fcell(tot[5]).f, "vadd:5:3,4");
});

test("(a)(c) 04 AHSP kode tak dikenal -> blocker, seksi ditahan", () => {
  const p = makeProject([
    it({ id: "g1", type: "group", name: "BAB UJI" }),
    it({ id: "i1", type: "item", level: 1, name: "Pekerjaan X", unit: "m²", ahsp: "TIDAKADA.99", qty: 1, price: 1000 }),
  ]);
  const d = G1["04"](ctxOf(p));
  assert.ok(d.blockers.some((b) => b.includes("TIDAKADA.99")), d.blockers.join(" | "));
  assert.equal(d.sections[0].columns[0].label, "Keterangan");
  assert.ok(String(d.sections[0].rows[0][0]).includes("ditahan"));
});

test("(a) 05/06/07 daftar harga: filter kind, harga efektif, sumber; override proyek", () => {
  const d5 = G1["05"](ctxOf(normal()));
  const sec5 = d5.sections[0];
  const ru = sec5.rows.find((r) => r[0] === "RU1")!;
  assert.ok(sec5.rows.every((r) => r[0] !== "RB1" && r[0] !== "RA1"));
  assert.equal(cellVal(ru[3]), 100000);
  assert.equal(cellVal(ru[4]), 100000);
  assert.equal(ru[5], "Data sintetis uji G1");
  assert.ok(d5.traces.join(" ").includes("SMG-2026-S2"));
  // Varian override priceOv.
  const pov = makeProject(normal().items, { priceOv: { RU1: 120000 } });
  const ru2 = G1["05"](ctxOf(pov)).sections[0].rows.find((r) => r[0] === "RU1")!;
  assert.equal(cellVal(ru2[4]), 120000);
  assert.equal(ru2[6], "override proyek (priceOv)");
  const d7 = G1["07"](ctxOf(normal()));
  assert.ok(d7.sections[0].rows.some((r) => r[0] === "RA1" && cellVal(r[4]) === 20000));
});

test("(a) 08 Backup volume: 12 kolom, VOLUME sekali per item, rincian bertanda", () => {
  const d = G1["08"](ctxOf(normal()));
  const sec = d.sections[0];
  assert.equal(sec.columns.length, 12);
  assert.deepEqual(sec.columns.map((c) => c.label), ["NO", "URAIAN PEKERJAAN", "KET", "PJG", "LBR", "TINGGI", "LUAS/ISI", "JML", "KOEFISIEN", "ISI", "VOLUME", "SAT"]);
  const headA = sec.rows.find((r) => r[0] === "I·1" && r[1] === "Pekerjaan A")!;
  assert.equal(headA[10], 12);
  assert.equal(headA[11], "m²");
  const cor = sec.rows.find((r) => r[1] === "Cor A")!;
  assert.deepEqual([cor[3], cor[4], cor[5], cor[6], cor[7], cor[8], cor[9], cor[10]], [3, 2, 1, 6, 2, 1, 12, ""]);
  const headB = sec.rows.find((r) => r[1] === "Pekerjaan B")!;
  assert.ok(String(headB[2]).includes("manual langsung"), String(headB[2]));
  assert.equal(headB[10], 5);
});

test("(a) 09 Rekap volume: per satuan tanpa menjumlah beda satuan + rekonsiliasi", () => {
  const d = G1["09"](ctxOf(normal()));
  const sec = d.sections[0];
  const byUnit = new Map(sec.rows.map((r) => [String(r[0]), { items: Number(r[1]), total: Number(r[2]) }]));
  assert.equal(byUnit.get("m²")?.total, 17); // 12 + 5
  assert.equal(byUnit.get("m²")?.items, 2);
  assert.equal(byUnit.get("kg")?.total, 10);
  assert.ok(![...byUnit.values()].some((v) => v.total === 27), "beda satuan terjumlah");
  const rec = d.sections[2];
  assert.equal(rec.rows.length, 3); // satu baris per item, tanpa total lintas satuan
  const rowA = rec.rows.find((r) => r[2] === "Pekerjaan A")!;
  assert.deepEqual([rowA[4], rowA[5], rowA[6]], [12, 12, 0]);
  assert.equal(rowA[7], "cocok dengan RAB");
});

test("(a) 10 Biaya alat: kind=alat × volume; rincian per jam selalu blocker", () => {
  const d = G1["10"](ctxOf(normal()));
  const sec = d.sections[0];
  const ra = sec.rows.find((r) => r[2] === "RA1")!;
  assert.ok(ra, "baris RA1 tidak ada");
  const need = fcell(ra[7]);
  assert.equal(need.f, "prod:5,6");
  assert.equal(need.v, 12);
  const cost = fcell(ra[9]);
  assert.equal(cost.f, "prod:7,8");
  assert.equal(cost.v, 240000);
  assert.ok(d.blockers.some((b) => b.includes("per jam")), d.blockers.join(" | "));
  assert.equal(cellVal(sec.foot![0][9]), 240000);
});

test("(c) 11 SMKK selalu held, tanpa angka karangan", () => {
  for (const p of [normal(), makeProject([])]) {
    const d = G1["11"](ctxOf(p));
    assert.ok(d.blockers.length >= 1);
    assert.ok(d.blockers.join(" ").includes("SMKK"));
    assert.equal(d.sections.length, 1);
    for (const row of d.sections[0].rows) for (const cell of row) assert.equal(typeof cell, "string");
    assert.ok(String(d.sections[0].rows[0][0]).includes("SMKK"));
  }
});

test("(a) 12 HPS: summarize + terbilang + acuan Perlkpp 3/2026", () => {
  const d = G1["12"](ctxOf(normal()));
  assert.deepEqual(d.blockers, []);
  const vals = d.sections[0].rows.map((r) => cellVal(r[1]));
  assert.deepEqual(vals, [5634000, 0, 5634000, 619740, 6253740, 6253000, -740]);
  assert.equal(d.terbilang, 6253000);
  assert.ok(d.traces.join(" ").includes("Peraturan LKPP No. 3 Tahun 2026"));
});

test("(a) 13 Kertas kerja HPS: volume × direct -> dasar; jejak komponen", () => {
  const d = G1["13"](ctxOf(normal()));
  const sec = d.sections[0];
  const a = sec.rows.find((r) => r[2] === "Pekerjaan A")!;
  assert.equal(cellVal(a[5]), 370000);
  const dasar = fcell(a[6]);
  assert.equal(dasar.f, "prod:4,5");
  assert.equal(dasar.v, 4440000);
  const totDasar = cellVal(sec.foot!.find((r) => String(r[0]).includes("Total dasar HPS"))![6]) as number;
  approx(totDasar, 5121818.1818, 1e-6);
  assert.ok(sec.foot!.some((r) => String(r[0]).includes("Dibulatkan")));
  const comp = d.sections[1];
  assert.ok(comp, "seksi jejak komponen hilang");
  const u1 = comp.rows.find((r) => r[0] === "UJI.01")!;
  assert.deepEqual([cellVal(u1[3]), cellVal(u1[4]), cellVal(u1[5]), cellVal(u1[6])], [200000, 150000, 20000, 370000]);
  assert.equal(d.terbilang, 6253000);
});

test("(a) 14 Rekap survei: PRICE_BOOKS + sumberHarga; kosong -> blocker", () => {
  const d = G1["14"](ctxOf(normal()));
  assert.deepEqual(d.blockers, []);
  assert.equal(d.sections[0].rows.length, 6);
  const sel = d.sections[0].rows.find((r) => r[0] === "SMG-2026-S2")!;
  assert.equal(sel[5], "Dipakai proyek ini");
  assert.ok(d.sections[1].rows.some((r) => String(r[1]) === "Survei sintetis uji G1"));
  const kosong = { ...normal(), info: { ...normal().info, sumberHarga: "" } };
  const d2 = G1["14"](ctxOf(kosong));
  assert.ok(d2.blockers.some((b) => b.includes("sumberHarga")));
});

test("(b) item kosong: 01/12 blockers + heldSection, bukan templat kosong", () => {
  const ctx = ctxOf(makeProject([]));
  for (const id of ["01", "12"]) {
    const d = G1[id](ctx);
    assert.ok(d.blockers.length >= 1, `${id} blockers kosong`);
    assert.ok(d.blockers.join(" ").includes("Belum ada pekerjaan"));
    assert.equal(d.sections[0].columns[0].label, "Keterangan");
    assert.ok(String(d.sections[0].rows[0][0]).includes("Belum ada pekerjaan"));
  }
  for (const id of ["02", "03", "08", "09", "13"]) {
    const d = G1[id](ctx);
    assert.ok(d.blockers.length >= 1, `${id} blockers kosong pada proyek kosong`);
  }
});

// ---------- UAT03-ROUND: pembulatan resmi proyek pada nilai tersimpan + formula XLSX ----------
// Batas bukti: uji ini mengeksekusi model builder (cache sel + terbilang) dan membaca
// ulang XLSX dengan pembaca independen repo (tests/ref/readback: setiap formula
// dihitung ulang dari sel sumbernya dan dibandingkan dengan cache <v>). Jalur
// PDF/cetak tidak dieksekusi di sini: renderer laporan memakai ReportDoc yang sama
// (cellVal untuk sel dan terbilang(doc.terbilang) di panels/laporan.tsx), sehingga
// konsistensinya mengikuti nilai model yang diuji di sini — bukan bukti cetak tersendiri.
const roundProject = (price: number, infoOver: Partial<Project["info"]>): Project => makeProject(
  [it({ id: "r1", type: "item", level: 0, name: "Pekerjaan pembulatan uji", unit: "unit", qty: 1, price })],
  { info: { ...makeProject([]).info, overhead: 0, profit: 0, ppn: 0, ...infoOver } },
);
type G1Doc = ReturnType<(typeof G1)["01"]>;
const footNumOf = (d: G1Doc, label: string, col: number): number => cellVal(d.sections[0].foot!.find((r) => String(r[0]).includes(label))![col]) as number;
const xlsxCellsOf = (d: G1Doc, p: Project) => cellMap(openXlsx(emitReportXlsx(d, p)).sheets[0]!.xml);
const xlsxRecalcCellsOf = (d: G1Doc, p: Project) => {
  const cells = xlsxCellsOf(d, p);
  assert.deepEqual(verifyFormulaCaches(cells), [], "formula XLSX hitung ulang harus sama dengan cache tersimpan");
  return cells;
};

test("UAT03-ROUND kelipatan 1000 terdekat: 568700->569000 dan 568236,75->568000 konsisten di 01/02/12, terbilang, dan XLSX", () => {
  const cases: Array<[number, number, number]> = [
    [568700, 569000, 300],
    [568236.75, 568000, -236.75],
  ];
  for (const [total, bulat, pemb] of cases) {
    const p = roundProject(total, { rounding: 1000, roundDown: false });
    const ctx = ctxOf(p);
    assert.equal(ctx.sum.totalAkhir, total);
    const d01 = G1["01"](ctx);
    assert.deepEqual(d01.blockers, []);
    assert.equal(footNumOf(d01, "Total akhir", 5), total, "dasar sebelum pembulatan tampil terpisah");
    assert.equal(footNumOf(d01, "Dibulatkan", 5), bulat);
    assert.equal(footNumOf(d01, "Pembulatan (koreksi)", 5), pemb);
    assert.equal(d01.terbilang, bulat);
    const d02 = G1["02"](ctx);
    assert.deepEqual(d02.blockers, []);
    assert.equal(footNumOf(d02, "D. Total akhir", 2), total);
    assert.equal(footNumOf(d02, "E. Dibulatkan", 2), bulat);
    assert.equal(footNumOf(d02, "F. Pembulatan", 2), pemb);
    assert.equal(d02.terbilang, bulat);
    const d12 = G1["12"](ctx);
    assert.deepEqual(d12.blockers, []);
    assert.deepEqual(d12.sections[0].rows.map((r) => cellVal(r[1])), [total, 0, total, 0, total, bulat, pemb]);
    assert.equal(d12.terbilang, bulat);
    // XLSX: formula dihitung ulang independen dan harus mendarat persis di cache.
    const c01 = xlsxRecalcCellsOf(d01, p);
    const dib01 = rowWithText(c01, "Dibulatkan")!;
    assert.equal(numAt(dib01, 5), bulat);
    assert.ok(dib01.cells.get(5)!.f?.includes("/1000"), dib01.cells.get(5)!.f);
    assert.ok(dib01.cells.get(5)!.f?.includes("0.5"), dib01.cells.get(5)!.f);
    assert.equal(numAt(rowWithText(c01, "Total akhir"), 5), total);
    assert.ok(rowWithText(c01, `Terbilang: ${terbilang(bulat)}`), "terbilang XLSX harus mengeja total resmi");
    const c02 = xlsxRecalcCellsOf(d02, p);
    assert.equal(numAt(rowWithText(c02, "E. Dibulatkan"), 2), bulat);
    assert.equal(numAt(rowWithText(c02, "F. Pembulatan"), 2), pemb);
    const c12 = xlsxRecalcCellsOf(d12, p);
    assert.equal(numAt(rowWithText(c12, "Dibulatkan"), 1), bulat);
  }
});

test("UAT03-ROUND kelipatan 1 terdekat: 568236,75->568237 tersimpan dan terhitung ulang di XLSX", () => {
  const p = roundProject(568236.75, { rounding: 1, roundDown: false });
  const d01 = G1["01"](ctxOf(p));
  assert.deepEqual(d01.blockers, []);
  assert.equal(footNumOf(d01, "Dibulatkan", 5), 568237);
  assert.equal(footNumOf(d01, "Pembulatan (koreksi)", 5), 0.25);
  assert.equal(d01.terbilang, 568237);
  const cells = xlsxRecalcCellsOf(d01, p);
  const dib = rowWithText(cells, "Dibulatkan")!;
  assert.equal(numAt(dib, 5), 568237);
  assert.ok(dib.cells.get(5)!.f?.includes("/1+"), dib.cells.get(5)!.f);
});

test("UAT03-ROUND setelan eksplisit lama dipertahankan: roundDown=true floor, tanpa arah tetap default paritas floor, roundDown=false saja terdekat 1000", () => {
  const eksplisitFloor = G1["01"](ctxOf(roundProject(568700, { rounding: 1000, roundDown: true })));
  assert.equal(footNumOf(eksplisitFloor, "Dibulatkan", 5), 568000);
  assert.equal(footNumOf(eksplisitFloor, "Pembulatan (koreksi)", 5), -700);
  assert.equal(eksplisitFloor.terbilang, 568000);
  const pFloor = roundProject(568700, { rounding: 1000, roundDown: true });
  const cellsFloor = xlsxRecalcCellsOf(G1["01"](ctxOf(pFloor)), pFloor);
  assert.equal(numAt(rowWithText(cellsFloor, "Dibulatkan"), 5), 568000);

  // Tanpa field pembulatan sama sekali: default paritas yang sama dengan nextRequest (1000, ke bawah).
  const pDefault = roundProject(568700, {});
  assert.equal(pDefault.info.rounding, undefined);
  assert.equal(pDefault.info.roundDown, undefined);
  const dDefault = G1["01"](ctxOf(pDefault));
  assert.equal(footNumOf(dDefault, "Dibulatkan", 5), 568000);
  assert.equal(dDefault.terbilang, 568000);

  // Arah eksplisit terdekat tanpa kelipatan: kelipatan default paritas 1000.
  const dNearest = G1["01"](ctxOf(roundProject(568700, { roundDown: false })));
  assert.equal(footNumOf(dNearest, "Dibulatkan", 5), 569000);
  assert.equal(dNearest.terbilang, 569000);
});

test("UAT03-ROUND mode tanpa pembulatan dipertahankan: rounding=0 -> bulat = dasar, selisih 0, formula XLSX identitas", () => {
  for (const roundDown of [false, true]) {
    const p = roundProject(568236.75, { rounding: 0, roundDown });
    const d01 = G1["01"](ctxOf(p));
    assert.deepEqual(d01.blockers, []);
    assert.equal(footNumOf(d01, "Total akhir", 5), 568236.75);
    assert.equal(footNumOf(d01, "Dibulatkan", 5), 568236.75);
    assert.equal(footNumOf(d01, "Pembulatan (koreksi)", 5), 0);
    assert.equal(d01.terbilang, 568236.75);
    const cells = xlsxRecalcCellsOf(d01, p);
    const dib = rowWithText(cells, "Dibulatkan")!;
    assert.equal(numAt(dib, 5), 568236.75);
    assert.match(dib.cells.get(5)!.f ?? "", /^[A-Z]+\d+$/, "formula tanpa pembulatan harus identitas ke sel dasar");
  }
});

test("UAT03-ROUND kasus tepat di tengah dipertahankan: terdekat setengah menjauhi nol, floor ke bawah", () => {
  const cases: Array<[number, Partial<Project["info"]>, number, number]> = [
    [568500, { rounding: 1000, roundDown: false }, 569000, 500],
    [568236.5, { rounding: 1, roundDown: false }, 568237, 0.5],
    [100500, { rounding: 1000, roundDown: true }, 100000, -500],
  ];
  for (const [total, info, bulat, pemb] of cases) {
    const p = roundProject(total, info);
    const d01 = G1["01"](ctxOf(p));
    assert.deepEqual(d01.blockers, []);
    assert.equal(footNumOf(d01, "Dibulatkan", 5), bulat, `total ${total}`);
    assert.equal(footNumOf(d01, "Pembulatan (koreksi)", 5), pemb, `total ${total}`);
    assert.equal(d01.terbilang, bulat);
  }
  const pTie = roundProject(568500, { rounding: 1000, roundDown: false });
  const cellsTie = xlsxRecalcCellsOf(G1["01"](ctxOf(pTie)), pTie);
  assert.equal(numAt(rowWithText(cellsTie, "Dibulatkan"), 5), 569000);
});

test("UAT03-ROUND PPN dan dasar sebelum pembulatan tidak berubah: pembulatan hanya atas total akhir", () => {
  const p = roundProject(51250, { ppn: 11, rounding: 1000, roundDown: false });
  const ctx = ctxOf(p);
  assert.equal(ctx.sum.a, 51250);
  assert.equal(ctx.sum.dpp, 51250);
  assert.equal(ctx.sum.pajak, 5637.5);
  assert.equal(ctx.sum.totalAkhir, 56887.5);
  const d01 = G1["01"](ctx);
  assert.equal(footNumOf(d01, "Jumlah (sebelum pajak)", 5), 51250);
  assert.equal(footNumOf(d01, "Dasar pengenaan pajak", 5), 51250);
  assert.equal(footNumOf(d01, "PPN 11%", 5), 5637.5);
  assert.equal(footNumOf(d01, "Total akhir", 5), 56887.5);
  assert.equal(footNumOf(d01, "Dibulatkan", 5), 57000);
  assert.equal(footNumOf(d01, "Pembulatan (koreksi)", 5), 112.5);
  assert.equal(d01.terbilang, 57000);
  const d12 = G1["12"](ctx);
  assert.deepEqual(d12.sections[0].rows.map((r) => cellVal(r[1])), [51250, 0, 51250, 5637.5, 56887.5, 57000, 112.5]);
  const cells = xlsxRecalcCellsOf(d01, p);
  assert.equal(numAt(rowWithText(cells, "Dibulatkan"), 5), 57000);
});

test("UAT03-ROUND kelipatan tidak sah ditahan dengan blocker, bukan ditebak kelipatan baru", () => {
  const p = roundProject(568700, { rounding: -5 });
  const d01 = G1["01"](ctxOf(p));
  assert.ok(d01.blockers.some((b) => b.includes("tidak sah")), d01.blockers.join(" | "));
  assert.ok(d01.blockers.join(" ").includes("eksplisit"), d01.blockers.join(" | "));
  const d12 = G1["12"](ctxOf(p));
  assert.ok(d12.blockers.some((b) => b.includes("tidak sah")), d12.blockers.join(" | "));
});
