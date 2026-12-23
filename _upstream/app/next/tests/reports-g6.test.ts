// Uji sintetis G6 (44–50): CPM FS 3 aktivitas, histogram, rencana vs aktual,
// EVM hitung tangan 1 item, proyeksi 2 varian, cash flow, final account.
// Jalankan: node tests/run-report-group.mjs tests/reports-g6.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { compute, summarize } from "@/domain/compute";
import { cashFlow, criticalPath, earnedValue } from "@/domain/integration";
import { cellVal, type ReportCtx } from "@/domain/reports/contract";
import { G6 } from "@/domain/reports/g6";
import type { Project, ProjectInfo, WorkItem } from "@/domain/types";

const approx = (a: unknown, b: number, eps = 1e-6) => {
  const v = cellVal(a as never);
  assert.equal(typeof v, "number", `bukan angka: ${String(v)}`);
  assert.ok(Math.abs((v as number) - b) <= eps * Math.max(1, Math.abs(b)), `${v} ≠ ${b}`);
};
const fOf = (c: unknown): string | undefined => (typeof c === "object" && c !== null && "f" in c ? (c as { f?: string }).f : undefined);

function makeProject(items: WorkItem[], info: Partial<ProjectInfo> = {}, extra: Partial<Project> = {}): Project {
  return {
    id: "P-G6-UJI",
    info: {
      name: "Proyek Uji G6", lokasi: "", tahun: 2026, pemilik: "PT Uji", sumberHarga: "uji", acuan: "",
      overhead: 0, profit: 0, ppn: 0, durasi: 6, minggu: 2, luas: 0, lantai: 1, ...info,
    },
    items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false, ...extra,
  };
}
const it = (partial: Partial<WorkItem> & Pick<WorkItem, "id" | "type" | "name">): WorkItem => ({ level: 0, ...partial });
const ctxOf = (p: Project): ReportCtx => ({ p, c: compute(p), sum: summarize(p), week: p.info.minggu });
const allRows = (ctx: ReportCtx, id: string) => G6[id](ctx).sections.flatMap((s) => s.rows);
const findRow = (ctx: ReportCtx, id: string, pred: (r: unknown[]) => boolean) => {
  const r = allRows(ctx, id).find(pred);
  assert.ok(r, `baris tidak ditemukan untuk ID ${id}`);
  return r!;
};
const byLabel = (ctx: ReportCtx, id: string, label: string) =>
  findRow(ctx, id, (r) => String(cellVal(r[0] as never) ?? "").includes(label));
const tracesOf = (ctx: ReportCtx, id: string) => G6[id](ctx).traces.join(" ");

// 3 grup terjadwal berurutan A(0–2,100k) B(2–4,60k) C(4–6,60k); FS A→B→C.
function makeThree(opts: { deps?: boolean; cycle?: boolean; entries?: boolean; act?: Record<string, number>; paid2?: boolean; noPayments?: boolean } = {}): Project {
  const actualEntries = opts.entries === false ? [] : [
    { id: "AC1", week: 0, activityId: "gA", category: "Material", amount: 40000, note: "uji" },
    { id: "AC2", week: 1, activityId: "gB", category: "Tenaga kerja", amount: 20000, note: "uji" },
  ];
  const deps = opts.cycle
    ? [
        { id: "D1", from: "gA", to: "gB", type: "FS" as const, lag: 0 },
        { id: "D2", from: "gB", to: "gA", type: "FS" as const, lag: 0 },
      ]
    : opts.deps === false ? [] : [
        { id: "D1", from: "gA", to: "gB", type: "FS" as const, lag: 0 },
        { id: "D2", from: "gB", to: "gC", type: "FS" as const, lag: 0 },
      ];
  const payments = opts.noPayments ? [] : [
    { id: "PAY1", week: 2, termId: "TRM1", amount: 47500, note: "uji" },
    ...(opts.paid2 ? [{ id: "PAY2", week: 4, termId: "TRM2", amount: 38000, note: "uji" }] : []),
  ];
  return makeProject([
    it({ id: "gA", type: "group", name: "Pekerjaan A" }),
    it({ id: "iA", level: 1, type: "item", name: "Item A", unit: "m2", qty: 2, price: 50000 }),
    it({ id: "gB", type: "group", name: "Pekerjaan B" }),
    it({ id: "iB", level: 1, type: "item", name: "Item B", unit: "m2", qty: 1, price: 60000 }),
    it({ id: "gC", type: "group", name: "Pekerjaan C" }),
    it({ id: "iC", level: 1, type: "item", name: "Item C", unit: "m2", qty: 3, price: 20000 }),
  ], { durasi: 6, minggu: 2 }, {
    sched: { gA: { start: 0, dur: 2 }, gB: { start: 2, dur: 2 }, gC: { start: 4, dur: 2 } },
    prog: { gA: 100, gB: 50, gC: 0 },
    act: opts.act ?? {},
    schedule: { calendar: { startDate: "2026-08-03", workdays: [1, 2, 3, 4, 5, 6], holidays: [] }, dependencies: deps },
    commercial: {
      actualEntries,
      terms: [
        { id: "TRM1", name: "Termin 1", week: 1, gross: 50000, retention: 2500, downPayment: 0, previous: 0, net: 47500 },
        { id: "TRM2", name: "Termin 2", week: 3, gross: 40000, retention: 2000, downPayment: 0, previous: 50000, net: 38000 },
      ],
      payments,
    },
  });
}

// 1 item sederhana untuk hitung tangan EVM: BAC 100k, minggu2/4 PV50k, prog50% EV50k, AC30k.
function makeOne(entries = true): Project {
  return makeProject([
    it({ id: "g1", type: "group", name: "Satu Pekerjaan" }),
    it({ id: "i1", level: 1, type: "item", name: "Item satu", unit: "m2", qty: 2, price: 50000 }),
  ], { durasi: 4, minggu: 2 }, {
    sched: { g1: { start: 0, dur: 4 } },
    prog: { g1: 50 },
    schedule: { calendar: { startDate: "2026-08-03", workdays: [1, 2, 3, 4, 5, 6], holidays: [] }, dependencies: [] },
    commercial: entries ? {
      actualEntries: [
        { id: "AC1", week: 0, activityId: "g1", category: "Material", amount: 20000, note: "uji" },
        { id: "AC2", week: 1, activityId: "g1", category: "Material", amount: 10000, note: "uji" },
      ],
    } : {},
  });
}

test("G6 kunci persis 44–50 dan jejak baku ada", () => {
  assert.deepEqual(Object.keys(G6), ["44", "45", "46", "47", "48", "49", "50"]);
  const ctx = ctxOf(makeThree());
  for (const id of Object.keys(G6)) {
    const d = G6[id](ctx);
    assert.equal(d.id, id);
    assert.ok(d.purpose.length > 0);
    assert.ok(d.traces.some((t) => t.includes("Sumber: proyek")), `ID ${id} tanpa baseTraces`);
  }
});

test("(a) 44 CPM: 3 aktivitas FS berurutan kritis float 0 dan rantai ES/EF benar", () => {
  const p = makeThree();
  const ctx = ctxOf(p);
  const d = G6["44"](ctx);
  assert.deepEqual(d.blockers, []);
  const cpm = criticalPath(p);
  assert.equal(cpm.finish, 6);
  const exp: Record<string, [number, number, number, number]> = {
    "Pekerjaan A": [0, 2, 0, 2], "Pekerjaan B": [2, 4, 2, 4], "Pekerjaan C": [4, 6, 4, 6],
  };
  for (const [name, [es, ef, ls, lf]] of Object.entries(exp)) {
    const r = byLabel(ctx, "44", name);
    approx(r[3], es); approx(r[4], ef); approx(r[5], ls); approx(r[6], lf);
    approx(r[7], 0); // (a) float aktivitas kritis = 0
    assert.equal(cellVal(r[8] as never), "Kritis");
    approx(r[2], 2);
  }
  const jalur = byLabel(ctx, "44", "Jalur kritis");
  const jt = String(cellVal(jalur[1] as never));
  assert.ok(jt.indexOf("Pekerjaan A") < jt.indexOf("Pekerjaan B") && jt.indexOf("Pekerjaan B") < jt.indexOf("Pekerjaan C"), jt);
  approx(byLabel(ctx, "44", "Durasi proyek CPM")[1], 6);
});

test("(d) 44 tanpa dependensi: ES/EF tetap tanggal manual, tidak ada kritis", () => {
  const ctx = ctxOf(makeThree({ deps: false }));
  const d = G6["44"](ctx);
  assert.deepEqual(d.blockers, []);
  const exp: Record<string, [number, number]> = { "Pekerjaan A": [0, 2], "Pekerjaan B": [2, 4], "Pekerjaan C": [4, 6] };
  for (const [name, [es, ef]] of Object.entries(exp)) {
    const r = byLabel(ctx, "44", name);
    approx(r[3], es); approx(r[4], ef);
    assert.notEqual(cellVal(r[8] as never), "Kritis");
  }
  assert.match(tracesOf(ctx, "44"), /Tanpa dependensi/);
});

test("44 siklus dependensi menjadi blocker dan tanggal manual dipertahankan", () => {
  const ctx = ctxOf(makeThree({ cycle: true }));
  const d = G6["44"](ctx);
  assert.ok(d.blockers.length > 0 && /siklus/i.test(d.blockers.join(" ")), d.blockers.join(";"));
  const r = byLabel(ctx, "44", "Pekerjaan A");
  approx(r[3], 0); approx(r[4], 2);
});

test("45 histogram: plannedCost/plannedValue increment per minggu + foot scl", () => {
  const ctx = ctxOf(makeThree());
  const d = G6["45"](ctx);
  assert.deepEqual(d.blockers, []);
  const row = (wk: number) => findRow(ctx, "45", (r) => cellVal(r[0] as never) === wk);
  // A 100k/2mg=50k per mg, B 60k/2mg=30k, C 60k/2mg=30k (total=direct, OHP 0)
  approx(row(1)[4], 50000); approx(row(1)[5], 50000);
  approx(row(3)[4], 30000); approx(row(6)[4], 30000); approx(row(6)[5], 30000);
  const foot = d.sections[0].foot![0];
  assert.equal(fOf(foot[4]), "sum:4"); assert.equal(fOf(foot[5]), "sum:5");
  approx(foot[4], 220000); approx(foot[5], 220000);
  assert.match(d.traces.join(" "), /increment/);
});

test("46 PV kumulatif dari increment vs AC kumulatif actualEntries saja", () => {
  const ctx = ctxOf(makeThree());
  const d = G6["46"](ctx);
  assert.deepEqual(d.blockers, []);
  const row = (wk: number) => findRow(ctx, "46", (r) => cellVal(r[0] as never) === wk);
  // A14: label = indeks minggu domain 0-based; baris w = earnedValue(p,w) (sama dengan 47).
  // PVkum: 0,50k,100k,130k,160k,190k,220k ; ACkum entries: 40k,60k,60k...
  approx(row(0)[3], 0); approx(row(1)[3], 50000); approx(row(2)[3], 100000); approx(row(5)[3], 190000);
  approx(row(1)[5], 60000); approx(row(2)[5], 60000); approx(row(5)[5], 60000);
  approx(row(1)[2], 50000); // increment PV minggu 1
  approx(row(2)[4], 0); // increment AC minggu 2 (entri minggu 1 sudah masuk baris 1)
  assert.match(tracesOf(ctx, "46"), /actualEntries/);
  assert.match(tracesOf(ctx, "46"), /INDEKS MINGGU DOMAIN/);
});

test("46 fallback tanpa actualEntries memakai activities.actual dan menyebut sumbernya", () => {
  const ctx = ctxOf(makeThree({ entries: false, act: { gA: 50000, gB: 10000 } }));
  const d = G6["46"](ctx);
  const row = (wk: number) => findRow(ctx, "46", (r) => cellVal(r[0] as never) === wk);
  // legacy p.act tak bertanggal: actualCostAt langsung menjumlah penuh sejak minggu pertama
  approx(row(0)[5], 60000);
  approx(row(5)[5], 60000);
  assert.match(tracesOf(ctx, "46"), /p\.act legacy/);
  assert.match(tracesOf(ctx, "46"), /actualEntries/);
  assert.deepEqual(d.blockers, []);
});

test("(b) 47 EVM hitung tangan 1 item: BAC/PV/EV/AC/CPI/SPI akurat", () => {
  const p = makeOne(true);
  const ctx = ctxOf(p);
  const d = G6["47"](ctx);
  assert.deepEqual(d.blockers, []);
  const ev = earnedValue(p, 2);
  approx(ev.bac, 100000); approx(ev.pv, 50000); approx(ev.ev, 50000); approx(ev.ac, 30000);
  approx(ev.cpi, 5 / 3, 1e-9); approx(ev.spi, 1);
  const kpi = d.sections[0].rows[0];
  approx(kpi[0], 100000); approx(kpi[1], 50000); approx(kpi[2], 50000); approx(kpi[3], 30000);
  approx(kpi[4], 5 / 3, 1e-9); approx(kpi[5], 1);
  assert.equal(fOf(kpi[4]), "div:2,3"); assert.equal(fOf(kpi[5]), "div:2,1");
  approx(kpi[6], 20000); approx(kpi[7], 0);
  approx(kpi[8], 60000); approx(kpi[9], 30000); approx(kpi[10], 40000);
  approx(kpi[11], 50000 / 70000, 1e-9);
  approx(kpi[12], 50); assert.equal(fOf(kpi[12]), "pct:2,0");
  approx(kpi[13], 30); assert.equal(fOf(kpi[13]), "pct:3,0");
  approx(kpi[14], 4);
  // uraian terurai juga cocok dengan fungsi domain
  approx(byLabel(ctx, "47", "BAC (RAP)")[1], ev.bac);
  approx(byLabel(ctx, "47", "Forecast durasi")[1], ev.forecastWeeks);
});

test("48 proyeksi: EAC BAC/CPI vs AC+(BAC−EV) berlabel rumus + ETC/VAC/TCPI", () => {
  const ctx = ctxOf(makeOne(true));
  const d = G6["48"](ctx);
  assert.deepEqual(d.blockers, []);
  const kpi = d.sections[0].rows[0];
  approx(kpi[0], 100000); approx(kpi[1], 50000); approx(kpi[2], 30000);
  approx(kpi[3], 5 / 3, 1e-9); assert.equal(fOf(kpi[3]), "div:1,2");
  approx(kpi[4], 60000); assert.equal(fOf(kpi[4]), "div:0,3"); // BAC/CPI
  approx(kpi[5], 80000); // AC+(BAC-EV)=30k+50k
  approx(kpi[6], 30000); approx(kpi[7], 40000);
  approx(kpi[8], 50000 / 70000, 1e-9);
  assert.match(byLabel(ctx, "48", "varian BAC/CPI")[2] as string, /BAC \/ CPI/);
  assert.match(byLabel(ctx, "48", "varian AC+(BAC")[0] as string, /AC\+\(BAC/);
  approx(byLabel(ctx, "48", "ETC — varian AC")[1], 50000);
  approx(byLabel(ctx, "48", "VAC — varian AC")[1], 20000);
});

test("(c) 48 AC=0 menjadi blocker proyeksi aktual; 47 CPI tampil — bukan fallback 1", () => {
  const ctx = ctxOf(makeOne(false));
  const d48 = G6["48"](ctx);
  assert.ok(d48.blockers.some((b) => /AC\s*=\s*0/.test(b) && /belum ada biaya aktual/i.test(b)), d48.blockers.join(";"));
  const d47 = G6["47"](ctx);
  assert.ok(d47.blockers.some((b) => /AC\s*=\s*0/.test(b)), d47.blockers.join(";"));
  assert.equal(cellVal(d47.sections[0].rows[0][4] as never), "—");
});

test("49 cash flow aktual mingguan sesuai cashFlow domain", () => {
  const p = makeThree();
  const ctx = ctxOf(p);
  const d = G6["49"](ctx);
  assert.deepEqual(d.blockers, []);
  const exp = cashFlow(p);
  assert.equal(d.sections[0].rows.length, exp.length);
  const row = (wk: number) => findRow(ctx, "49", (r) => cellVal(r[0] as never) === wk);
  // hitung tangan: w1 planned50k actual40k net-40k kum-40k; w2 billed47.5k net-20k kum-60k;
  // w3 payment47.5k net47.5k kum-12.5k; w4 billed38k net0 kum-12.5k
  approx(row(1)[2], 50000); approx(row(1)[3], 40000); approx(row(1)[7], -40000);
  approx(row(2)[4], 47500); approx(row(2)[7], -60000);
  approx(row(3)[5], 47500); approx(row(3)[7], -12500);
  approx(row(4)[4], 38000); approx(row(6)[7], -12500);
  for (let i = 0; i < exp.length; i++) {
    const r = d.sections[0].rows[i];
    approx(r[3], exp[i].actual); approx(r[4], exp[i].billing); approx(r[5], exp[i].payment); approx(r[7], exp[i].cumulative);
  }
  const foot = d.sections[0].foot![0];
  assert.equal(fOf(foot[3]), "sum:3"); approx(foot[3], 60000); approx(foot[7], -12500);
});

test("50 final account: rekonsiliasi sum.a vs gross, sisa belum lunas, retensi", () => {
  const ctx = ctxOf(makeThree());
  const d = G6["50"](ctx);
  assert.deepEqual(d.blockers, []);
  approx(byLabel(ctx, "50", "Nilai kontrak (sebelum pajak)")[1], 220000);
  approx(byLabel(ctx, "50", "Total gross termin")[1], 90000);
  approx(byLabel(ctx, "50", "Selisih total gross")[1], -130000);
  approx(byLabel(ctx, "50", "Total tagih neto")[1], 85500);
  approx(byLabel(ctx, "50", "Total dibayar")[1], 47500);
  approx(byLabel(ctx, "50", "Sisa tagihan neto")[1], 38000);
  approx(byLabel(ctx, "50", "Total retensi ditahan")[1], 4500);
  const status = String(cellVal(byLabel(ctx, "50", "Status pelunasan")[1] as never));
  assert.match(status, /Belum lunas/);
  const t2 = byLabel(ctx, "50", "Termin 2");
  approx(t2[7], 38000);
  assert.equal(d.terbilang, 85500);
  assert.equal(d.signRole, "PT Uji");
});

test("50 payments kosong blocker; pembayaran menutup tagih neto menyatakan lunas neto saja", () => {
  const ctxEmpty = ctxOf(makeThree({ noPayments: true }));
  const dE = G6["50"](ctxEmpty);
  assert.ok(dE.blockers.some((b) => /belum ada pembayaran tercatat/i.test(b)), dE.blockers.join(";"));
  assert.match(String(cellVal(byLabel(ctxEmpty, "50", "Status pelunasan")[1] as never)), /Belum lunas/);

  const ctxFull = ctxOf(makeThree({ paid2: true }));
  const dF = G6["50"](ctxFull);
  assert.deepEqual(dF.blockers, []);
  approx(byLabel(ctxFull, "50", "Sisa tagihan neto")[1], 0);
  const st = String(cellVal(byLabel(ctxFull, "50", "Status pelunasan")[1] as never));
  assert.match(st, /Lunas tagihan neto/);
  assert.match(st, /pelepasan retensi tidak dinyatakan/i);
});

test("proyek kosong: 44/45/47/49/50 ditahan dengan blocker, bukan templat kosong", () => {
  const ctx = ctxOf(makeProject([], { durasi: 6, minggu: 0 }));
  for (const id of ["44", "45", "47", "49", "50"]) {
    const d = G6[id](ctx);
    assert.ok(d.blockers.length > 0, `ID ${id} harus blocker pada proyek kosong`);
  }
  assert.match(G6["44"](ctx).sections[0].rows.flat().join(" "), /Belum ada aktivitas terjadwal/);
});
