// A14 · L3 konsistensi EVM — uji khusus berkas ini (nama unik A14-*).
// Membuktikan 46/47/48 + Excel memakai SATU sumber (evmAt → earnedValue) pada minggu yang sama,
// reproduksi U4, pembagian nol, indikasi data hilang, dan minggu 28 vs 29.
// Jalankan: node tests/run-report-group.mjs tests/r2/a14-evm-konsistensi.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { compute } from "@/domain/compute";
import { earnedValue } from "@/domain/integration";
import { evmAt } from "@/domain/evm";
import { cellVal, type ReportCtx, type ReportDoc } from "@/domain/reports/contract";
import { ctxOf60 } from "@/domain/reports";
import { G6 } from "@/domain/reports/g6";
import { emitReportXlsx } from "@/domain/reports/xlsxEmit";
import type { Project, ProjectInfo, WorkItem } from "@/domain/types";

const approx = (a: unknown, b: number, eps = 1e-6) => {
  assert.equal(typeof a, "number", `bukan angka: ${String(a)}`);
  assert.ok(Math.abs((a as number) - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
};
const val = (c: unknown) => cellVal(c as never);

function makeProject(items: WorkItem[], info: Partial<ProjectInfo> = {}, extra: Partial<Project> = {}): Project {
  return {
    id: "P-A14-UJI",
    info: {
      name: "Proyek Uji A14", lokasi: "", tahun: 2026, pemilik: "PT Uji", sumberHarga: "uji", acuan: "",
      overhead: 0, profit: 0, ppn: 0, durasi: 8, minggu: 4, luas: 0, lantai: 1, ...info,
    },
    items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false, ...extra,
  };
}
const it = (partial: Partial<WorkItem> & Pick<WorkItem, "id" | "type" | "name">): WorkItem => ({ level: 0, ...partial });
const ctxOf = (p: Project, week?: number): ReportCtx => {
  const ctx = ctxOf60(p);
  return week === undefined ? ctx : { ...ctx, week };
};
const kpi = (ctx: ReportCtx, id: string) => G6[id](ctx).sections[0].rows[0];

// Proyek U4: 2 item manual 10×120.000 + 5×250.000, OHP 5%+10%, 28 minggu,
// opname 100% minggu 28, biaya aktual Rp2.130.435 (RAP lama) pada minggu 20–22.
function u4(info: Partial<ProjectInfo> = {}, extra: Partial<Project> = {}): Project {
  return makeProject([
    it({ id: "g1", type: "group", name: "PEKERJAAN PERSIAPAN" }),
    it({ id: "i1", level: 1, type: "item", name: "Pekerjaan Persiapan", unit: "ls", qty: 10, price: 120000 }),
    it({ id: "i2", level: 1, type: "item", name: "Pekerjaan Beton", unit: "m3", qty: 5, price: 250000 }),
  ], { overhead: 5, profit: 10, ppn: 11, durasi: 28, minggu: 28, ...info }, {
    sched: { g1: { start: 0, dur: 2 } },
    prog: { g1: 100 },
    commercial: {
      opname: [{ id: "OP1", week: 28, activityId: "g1", pct: 100, note: "BA Opname akhir 100%" }],
      actualEntries: [
        { id: "AC1", week: 20, activityId: "g1", category: "Material", amount: 1500000, note: "Material" },
        { id: "AC2", week: 21, activityId: "g1", category: "Tenaga kerja", amount: 400000, note: "TK" },
        { id: "AC3", week: 22, activityId: "g1", category: "Peralatan", amount: 230435, note: "Alat" },
      ],
    },
    ...extra,
  });
}

// --- pembaca XML lembar Excel (zip stored: XML terbaca; pola sama dengan dokumen60-xlsx.test.ts) ---
interface XCell { f?: string; v?: number; t?: string }
const cellsOfRow = (xml: string, row: number): Map<string, XCell> => {
  const out = new Map<string, XCell>();
  const body = xml.match(new RegExp(`<row r="${row}">(.*?)</row>`))?.[1] ?? "";
  for (const m of body.matchAll(/<c r="([A-Z]+)\d+"[^>]*>(.*?)<\/c>/g)) {
    const inner = m[2];
    const f = inner.match(/<f>(.*?)<\/f>/)?.[1];
    const v = inner.match(/<v>(.*?)<\/v>/)?.[1];
    const t = inner.match(/<t>(.*?)<\/t>/)?.[1];
    out.set(m[1], { f, v: v === undefined ? undefined : Number(v), t });
  }
  return out;
};
const sheetXml = (doc: ReportDoc, p: Project) => new TextDecoder().decode(emitReportXlsx(doc, p));
/** Baris KPI: baris yang memuat formula tertentu (mis. IF(D5=0,0,C5/D5)). */
const rowWithFormula = (xml: string, re: RegExp): number => {
  const m = xml.match(re);
  assert.ok(m, `formula ${re} tidak ditemukan di Excel`);
  return Number(m![1]);
};
/** Evaluasi terbatas formula IF(<pembagi>=0,0,<a>/<pembagi>) seperti yang ditulis xlsxEmit. */
const evalIfDiv = (f: string): { den: string; num: string } | null => {
  const m = f.match(/^IF\(([A-Z]+)\d+=0,0,([A-Z]+)\d+\/([A-Z]+)\d+\)$/);
  return m && m[1] === m[3] ? { num: m[2], den: m[3] } : null;
};

test("A14-U4-reproduksi: laporan 47 dan 48 memakai BAC/PV/EV/AC/CPI yang SAMA pada minggu 28", () => {
  const p = u4();
  const m = evmAt(p, 28);
  assert.equal(m.basis, "rap");
  assert.equal(m.week, 28);
  // U4: satu basis dipilih untuk EVM — RAP (totalDirect), doktrin N6 "PV/EV/AC sebasis biaya".
  approx(m.bac, 2130434.782608696);
  approx(earnedValue(p, 28).bac, m.bac);
  approx(m.pv, m.bac);
  approx(m.ev, m.bac);
  approx(m.ac, 2130435);
  approx(m.cpiMeasured!, m.bac / m.ac);

  const k47 = kpi(ctxOf(p, 28), "47");
  const k48 = kpi(ctxOf(p, 28), "48");
  approx(val(k47[0]), m.bac); approx(val(k47[1]), m.pv); approx(val(k47[2]), m.ev); approx(val(k47[3]), m.ac);
  approx(val(k47[4]), m.cpiMeasured!); approx(val(k47[5]), m.spiMeasured!);
  approx(val(k48[0]), m.bac); approx(val(k48[1]), m.ev); approx(val(k48[2]), m.ac); approx(val(k48[3]), m.cpiMeasured!);
  assert.equal(val(k47[0]), val(k48[0]), "BAC 47 = 48");
  assert.equal(val(k47[2]), val(k48[1]), "EV 47 = 48");
  assert.equal(val(k47[3]), val(k48[2]), "AC 47 = 48");
  assert.match(G6["47"](ctxOf(p, 28)).traces.join(" "), /Basis EVM: RAP/);
});

test("A14-Excel-47-48: formula CPI/SPI menunjuk sel yang benar dan nilai cache = nilai layar", () => {
  const p = u4();
  const m = evmAt(p, 28);
  const ctx = ctxOf(p, 28);

  const xml47 = sheetXml(G6["47"](ctx), p);
  const r47 = rowWithFormula(xml47, /<f>IF\(D(\d+)=0,0,C\1\/D\1\)<\/f>/);
  const c47 = cellsOfRow(xml47, r47);
  approx(c47.get("C")!.v!, m.ev); // EV
  approx(c47.get("D")!.v!, m.ac); // AC
  const cpiF = c47.get("E")!.f!;
  const cpiParts = evalIfDiv(cpiF);
  assert.ok(cpiParts);
  approx(c47.get(cpiParts!.num)!.v! / c47.get(cpiParts!.den)!.v!, m.cpiMeasured!, 1e-9);
  approx(c47.get("E")!.v!, m.cpiMeasured!, 1e-9);
  assert.match(c47.get("F")!.f!, /^IF\(B\d+=0,0,C\d+\/B\d+\)$/);

  const xml48 = sheetXml(G6["48"](ctx), p);
  const r48 = rowWithFormula(xml48, /<f>IF\(C(\d+)=0,0,B\1\/C\1\)<\/f>/);
  const c48 = cellsOfRow(xml48, r48);
  approx(c48.get("B")!.v!, m.ev);
  approx(c48.get("C")!.v!, m.ac);
  approx(c48.get("D")!.v!, m.cpiMeasured!, 1e-9);
  // EAC = BAC/CPI memakai formula div:0,3 (sel CPI baris itu) dan cache = BAC/CPI.
  assert.match(c48.get("E")!.f!, new RegExp(`^IF\\(D${r48}=0,0,A${r48}/D${r48}\\)$`));
  approx(c48.get("E")!.v!, m.eacMeasured!, 1e-9);
});

test("A14-bagi-nol: AC=0 → CPI/TCPI '—' tanpa formula (bukan 0 di Excel), SPI terukur tetap tampil", () => {
  const p = makeProject([
    it({ id: "g1", type: "group", name: "Aktivitas" }),
    it({ id: "i1", level: 1, type: "item", name: "Item", unit: "m2", qty: 2, price: 50000 }),
  ], { durasi: 4, minggu: 2 }, { sched: { g1: { start: 0, dur: 4 } }, prog: { g1: 50 } });
  const m = evmAt(p, 2);
  assert.equal(m.cpiMeasured, null);
  assert.equal(m.eacMeasured, null);
  assert.equal(m.acSource, "tidak ada");
  assert.ok(m.missing.some((x) => x.field === "CPI"));
  assert.ok(!m.missing.some((x) => x.field === "TCPI"), "TCPI masih terukur saat AC=0 (BAC−AC ≠ 0)");
  approx(m.tcpiMeasured!, 0.5);
  approx(m.spiMeasured!, 1); // PV 50k, EV 50k → SPI terukur 1, bukan fallback
  const k47 = kpi(ctxOf(p, 2), "47");
  assert.equal(val(k47[4]), "—");
  approx(val(k47[11]), 0.5);
  assert.equal(val(k47[8]), "—");
  const k48 = kpi(ctxOf(p, 2), "48");
  assert.equal(val(k48[3]), "—");
  assert.equal(val(k48[4]), "—");
  assert.ok(G6["47"](ctxOf(p, 2)).blockers.some((b) => /AC = 0/.test(b)));
  assert.ok(G6["48"](ctxOf(p, 2)).blockers.some((b) => /AC = 0/.test(b)));

  const xml47 = sheetXml(G6["47"](ctxOf(p, 2)), p);
  assert.ok(!/IF\(D\d+=0,0,C\d+\/D\d+\)/.test(xml47), "CPI tidak boleh punya formula saat AC=0");
  assert.ok(!/IF\([A-Z]\d+=0,0,[A-Z]\d+\/[A-Z]\d+\)/.test(xml47.match(/<row r="\d+">[^]*?<\/row>/)?.[0] ?? ""), "baris KPI tanpa formula pembagi");
  assert.ok(xml47.includes("<t>—</t>"), "sel '—' tertulis sebagai teks di Excel");
});

test("A14-PV-nol: SPI '—' saat PV=0, bukan 1", () => {
  const p = makeProject([
    it({ id: "g1", type: "group", name: "Aktivitas" }),
    it({ id: "i1", level: 1, type: "item", name: "Item", unit: "m2", qty: 2, price: 50000 }),
  ], { durasi: 4, minggu: 1 }, { sched: { g1: { start: 5, dur: 2 } }, prog: { g1: 50 } });
  const m = evmAt(p, 1);
  assert.equal(m.pv, 0);
  assert.equal(m.spiMeasured, null);
  assert.ok(m.missing.some((x) => x.field === "SPI"));
  assert.equal(val(kpi(ctxOf(p, 1), "47")[5]), "—");
});

test("A14-BAC-nol: % selesai dan % terpakai '—' + penahan BAC, tanpa pembagian diam-diam", () => {
  const p = makeProject([
    it({ id: "g1", type: "group", name: "Aktivitas" }),
    it({ id: "i1", level: 1, type: "item", name: "Item tanpa harga", unit: "m2", qty: 2 }),
  ], { durasi: 4, minggu: 2 }, { sched: { g1: { start: 0, dur: 4 } }, prog: { g1: 50 } });
  const m = evmAt(p, 2);
  assert.equal(m.bac, 0);
  assert.equal(m.pctCompleteMeasured, null);
  assert.equal(m.pctSpentMeasured, null);
  const d47 = G6["47"](ctxOf(p, 2));
  assert.ok(d47.blockers.some((b) => /BAC\/RAP = 0/.test(b)));
  const k47 = d47.sections[0].rows[0];
  assert.equal(val(k47[12]), "—");
  assert.equal(val(k47[13]), "—");
  const xml = sheetXml(d47, p);
  assert.ok(!/pct:/.test(xml) || !/<f>IF\([A-Z]\d+=0,0,[A-Z]\d+\/[A-Z]\d+\*100<\/f><v>0<\/v>/.test(xml), "tidak ada formula persen yang berubah 0 di Excel");
});

test("A14-minggu-28-vs-29: entri minggu 29 tidak bocor ke minggu 28; baris 46 = 47", () => {
  const p = u4({}, {
    commercial: {
      opname: [
        { id: "OP28", week: 28, activityId: "g1", pct: 50, note: "opname 28" },
        { id: "OP29", week: 29, activityId: "g1", pct: 100, note: "opname 29" },
      ],
      actualEntries: [
        { id: "AC28", week: 28, activityId: "g1", category: "Material", amount: 100000, note: "w28" },
        { id: "AC29", week: 29, activityId: "g1", category: "Material", amount: 50000, note: "w29" },
      ],
    },
  });
  const m28 = evmAt(p, 28);
  const m29 = evmAt(p, 29);
  approx(m28.ac, 100000);
  approx(m29.ac, 150000);
  approx(m28.ev, m28.bac * 0.5);
  approx(m29.ev, m29.bac);
  assert.ok(m29.ev > m28.ev);
  // tidak ada kebocoran masa depan: minggu 28 tidak memuat opname/biaya minggu 29
  assert.equal(m28.ac, earnedValue(p, 28).ac); // AC tidak bergantung basis
  approx(m28.ev, m28.bac * 0.5); // opname minggu 28 (50%), bukan opname minggu 29 (100%)

  const ctx28 = ctxOf(p, 28);
  const row46 = (ctx: ReportCtx, w: number) => {
    const r = G6["46"](ctx).sections[0].rows.find((x) => val(x[0]) === w);
    assert.ok(r, `baris 46 minggu ${w} tidak ada`);
    return r!;
  };
  // Baris 46 berlabel INDEKS MINGGU DOMAIN (0-based), bukan +1.
  const firstRow = G6["46"](ctx28).sections[0].rows[0];
  assert.equal(val(firstRow[0]), 0);
  approx(val(row46(ctx28, 28)[3]), m28.pv);
  approx(val(row46(ctx28, 28)[5]), m28.ac);
  approx(val(row46(ctx28, 29)[5]), m29.ac);
  // baris 46 minggu laporan = sel KPI 47 minggu yang sama
  const k47 = kpi(ctx28, "47");
  assert.equal(val(row46(ctx28, 28)[3]), val(k47[1])); // PV kumulatif = PV 47
  assert.equal(val(row46(ctx28, 28)[5]), val(k47[3])); // AC kumulatif = AC 47
});

test("A14-satu-sumber-46: setiap baris 46 = evmAt(p, minggu) untuk PV dan AC", () => {
  const p = u4({ minggu: 6 }, {
    commercial: {
      actualEntries: [
        { id: "A1", week: 1, activityId: "g1", category: "Material", amount: 30000, note: "a" },
        { id: "A2", week: 3, activityId: "g1", category: "Material", amount: 20000, note: "b" },
        { id: "A3", week: 6, activityId: "g1", category: "Material", amount: 10000, note: "c" },
      ],
    },
  });
  const ctx = ctxOf(p, 6);
  const rows = G6["46"](ctx).sections[0].rows;
  for (const r of rows) {
    const w = val(r[0]) as number;
    const m = evmAt(p, w);
    approx(val(r[3]), m.pv);
    approx(val(r[5]), m.ac);
    const prev = w > 0 ? evmAt(p, w - 1) : null;
    approx(val(r[2]), m.pv - (prev?.pv ?? 0));
    approx(val(r[4]), m.ac - (prev?.ac ?? 0));
  }
});

test("A14-sumber-AC: acSource membedakan actualEntries/legacy/campuran/tidak ada", () => {
  const base = () => [
    it({ id: "g1", type: "group", name: "Aktivitas" }),
    it({ id: "i1", level: 1, type: "item", name: "Item", unit: "m2", qty: 2, price: 50000 }),
  ];
  const info = { durasi: 8, minggu: 4 };
  const sched = { g1: { start: 0, dur: 4 } };
  const none = makeProject(base(), info, { sched, prog: { g1: 50 } });
  assert.equal(evmAt(none, 4).acSource, "tidak ada");
  const legacy = makeProject(base(), info, { sched, prog: { g1: 50 }, act: { g1: 12345 } });
  assert.equal(evmAt(legacy, 4).acSource, "legacy");
  const entries = makeProject(base(), info, {
    sched, prog: { g1: 50 },
    commercial: { actualEntries: [{ id: "A1", week: 2, activityId: "g1", category: "Material", amount: 1000, note: "" }] },
  });
  assert.equal(evmAt(entries, 4).acSource, "actualEntries");
  // entri di masa depan tidak dihitung pada minggu laporan
  assert.equal(evmAt(entries, 1).acSource, "tidak ada");
  const mixed = makeProject(base(), info, {
    sched, prog: { g1: 50 }, act: { g1: 500 },
    commercial: { actualEntries: [{ id: "A1", week: 2, activityId: "g1", category: "Material", amount: 1000, note: "" }] },
  });
  assert.equal(evmAt(mixed, 4).acSource, "campuran");
});

test("A14-tanpa-aktivitas: 46/47/48 ditahan dengan penjelasan", () => {
  const ctx = ctxOf(makeProject([], { durasi: 4, minggu: 0 }));
  for (const id of ["46", "47", "48"]) {
    const d = G6[id](ctx);
    assert.ok(d.blockers.length > 0, `ID ${id} harus punya blocker`);
    assert.ok(d.sections[0].rows.length > 0, `ID ${id} bukan templat kosong`);
  }
});
