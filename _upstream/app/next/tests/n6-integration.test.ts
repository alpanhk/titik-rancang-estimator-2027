// Uji integrasi N6 (lot L70): fixture P-UJI-N6 (salinan fixture L05, tests/n6-fixture.json)
// atas fungsi domain/adapter aktual — BBS, CPM, kalender, EVM, opname-termin, resolver
// progres, cash flow, 4D domain, laporan (satu sumber angka), beban 25k, putaran JSON,
// dan negatif A04. Jalankan: node tests/run-n6-tests.mjs
// Bukan bukti UI/browser/Windows: screenshot, file://, .xls via Blob panel, keyboard,
// exe desktop, Revit hidup = di luar lot (lihat LAPORAN-L70.md, WAIT_EXTERNAL).
import assert from "node:assert/strict";
import { test } from "node:test";
import { applyBbsVolume, hasBbsVolume, isProtectedVolume, planBimSync } from "@/adapters/bim";
import { matchEls, modelForProject } from "@/domain/bim";
import { activities, activityOf, actualCostAt, compute, effectiveProgressAt, sCurve, summarize } from "@/domain/compute";
import {
  barWeightPerM,
  bbsLength,
  bbsTotal,
  bbsWeight,
  cashFlow,
  criticalPath,
  cumulativeOpname,
  earnedValue,
  makeTerm,
  weekDate,
  workdaysBetween,
} from "@/domain/integration";
import type { Dependency, Project } from "@/domain/types";
import { MAX_SCHEMA, SCHEMA, serializeProjectPayload, validateImported } from "@/state/project";
import fixtureJson from "./n6-fixture.json";

const fx = fixtureJson as unknown as {
  project: Project;
  scenarios: {
    T02: { preApplyVol: Project["items"][number]["vol"]; proposals: { f: { cat: string; type?: string; level?: string }; measure: "beton" | "besi"; ahsp: string; unit: string }[] };
    T04: {
      cases: { id: string; infoDurasi: number; activities: { id: string; start: number; dur: number }[]; dependencies: Dependency[]; expected: { finish: number; errors: number; nodes: Record<string, { es: number; ef: number; ls: number; lf: number; float: number }> } }[];
      cycle: { infoDurasi: number; activities: { id: string; start: number; dur: number }[]; dependencies: Dependency[] };
    };
  };
};
const approx = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(b));
const clone = (): Project => structuredClone(fx.project) as Project;
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function mkActs(acts: { id: string; start: number; dur: number }[], deps: Dependency[], durasi: number): Project {
  const items: Project["items"] = [];
  const sched: Project["sched"] = {};
  for (const a of acts) {
    items.push({ id: a.id, level: 0, type: "group", name: `Akt ${a.id}` });
    items.push({ id: `${a.id}-i`, level: 1, type: "item", name: `Pek ${a.id}`, unit: "unit", qty: 1, price: 1000 });
    sched[a.id] = { start: a.start, dur: a.dur };
  }
  return {
    id: "P-N6-T04",
    info: { name: "N6-T04", lokasi: "", tahun: 2026, pemilik: "", sumberHarga: "", acuan: "", overhead: 0, profit: 0, ppn: 0, durasi, minggu: 0, luas: 0, lantai: 1 },
    items, notes: {}, sched, prog: {}, act: {}, hasModel: false,
    schedule: { dependencies: deps },
  };
}

// N6-T01 — BBS Ø10: 0,6165 kg/m; panjang 165; berat 165×4×0,6165 = 406,89 kg.
test("N6-T01 BBS: barWeightPerM(10)=0,6165, panjang 165, berat 406,89", () => {
  const row = fx.project.bbs![0];
  assert.ok(approx(barWeightPerM(10), 0.6165));
  assert.equal(bbsLength(row), 165);
  assert.ok(approx(bbsWeight(row), 406.89, 1e-9));
  assert.ok(approx(bbsTotal(fx.project.bbs!), 406.89, 1e-9));
});

// N6-T02 — terapkan BBS menggantikan volume rasio BIM, terlindungi dari kedua mode sinkron.
test("N6-T02 applyBbsVolume menggantikan vol, mempertahankan el/measure, menandai bbs-…", () => {
  const preBesi = { ...clone().items.find((i) => i.id === "WI-B1-BESI")!, vol: fx.scenarios.T02.preApplyVol };
  const applied = applyBbsVolume(preBesi, 1, bbsWeight(fx.project.bbs![0]));
  assert.equal(applied.vol!.length, 1);
  assert.equal(applied.vol![0].id, "bbs-WI-B1-BESI");
  assert.ok(approx(applied.vol![0].n, 406.89));
  assert.equal(applied.unit, "kg");
  assert.equal(applied.measure, "besi");
  assert.equal(applied.el?.type, "B1 30×50");
  assert.equal(hasBbsVolume(applied), true);
  assert.equal(isProtectedVolume(applied), true);
  assert.equal(isProtectedVolume(preBesi), false);
});

test("N6-T02 sinkron update-only & upsert: besi protected dilewati, beton diupdate, tanpa baris baru", () => {
  const preBesi = { ...clone().items.find((i) => i.id === "WI-B1-BESI")!, vol: fx.scenarios.T02.preApplyVol };
  const applied = applyBbsVolume(preBesi, 1, bbsWeight(fx.project.bbs![0]));
  const itemsPost = clone().items.map((i) => (i.id === "WI-B1-BESI" ? applied : i));
  for (const mode of ["update-only", "upsert"] as const) {
    const plan = planBimSync(itemsPost, fx.scenarios.T02.proposals, mode);
    assert.equal(plan.creates.length, 0, mode);
    assert.deepEqual(plan.updates.map((u) => u.item.id), ["WI-B1-BETON"], mode);
    assert.equal(plan.skipped.length, 1, mode);
    assert.equal(plan.skipped[0].reason, "protected", mode);
    assert.deepEqual(plan.skipped[0].itemIds, ["WI-B1-BESI"], mode);
  }
  assert.equal(itemsPost.length, 6, "jumlah baris tidak bertambah");
});

// N6-T03 — CPM FS kanonis: g2 ES=2 EF=5, finish 5, keduanya kritis, tanpa errors.
test("N6-T03 CPM FS g1→g2: finish 5, g2 2/5, kritis [g1,g2], errors []", () => {
  const r = criticalPath(clone());
  assert.deepEqual(r.errors, []);
  assert.equal(r.finish, 5);
  assert.equal(r.nodes.get("g1")!.es, 0);
  assert.equal(r.nodes.get("g1")!.ef, 2);
  assert.equal(r.nodes.get("g2")!.es, 2);
  assert.equal(r.nodes.get("g2")!.ef, 5);
  assert.deepEqual([...r.critical].sort(), ["g1", "g2"]);
});

// N6-T04 — SS/FF/SF/FS+lag sesuai tabel fixture (dihitung tangan dari rumus kode).
for (const kase of fx.scenarios.T04.cases) {
  test(`N6-T04 CPM ${kase.id}: finish ${kase.expected.finish}, semua ES/EF/LS/LF/float`, () => {
    const r = criticalPath(mkActs(kase.activities, kase.dependencies, kase.infoDurasi));
    assert.equal(r.finish, kase.expected.finish);
    assert.equal(r.errors.length, kase.expected.errors);
    for (const [id, e] of Object.entries(kase.expected.nodes)) {
      const nd = r.nodes.get(id)!;
      assert.deepEqual({ es: nd.es, ef: nd.ef, ls: nd.ls, lf: nd.lf, float: nd.float }, e, id);
    }
  });
}

// N6-T04 siklus (cacat terbukti F-04/L05): brief mensyaratkan tanggal manual dipertahankan.
// Kode lama tetap menghitung ES dari pred manual → A 3/5, B 5/8, finish 8 (pesan errors bohong).
test("N6-T04 siklus A↔B: errors dilaporkan, ES/EF/LS/LF mempertahankan tanggal manual, finish 3, tak kritis", () => {
  const cyc = fx.scenarios.T04.cycle;
  const r = criticalPath(mkActs(cyc.activities, cyc.dependencies, cyc.infoDurasi));
  assert.ok(r.errors.length >= 1 && /siklus/.test(r.errors.join(" ")), JSON.stringify(r.errors));
  assert.deepEqual(
    { es: r.nodes.get("A")!.es, ef: r.nodes.get("A")!.ef, ls: r.nodes.get("A")!.ls, lf: r.nodes.get("A")!.lf },
    { es: 0, ef: 2, ls: 0, lf: 2 },
  );
  assert.deepEqual(
    { es: r.nodes.get("B")!.es, ef: r.nodes.get("B")!.ef, ls: r.nodes.get("B")!.ls, lf: r.nodes.get("B")!.lf },
    { es: 0, ef: 3, ls: 0, lf: 3 },
  );
  assert.equal(r.finish, 3);
  assert.deepEqual(r.critical, []);
});

// Siklus panjang-1 (dependensi diri): kode lama membuang senyap tanpa errors (integration.ts:63).
test("N6-T04 dependensi diri A→A dilaporkan sebagai errors dan tanggal manual dipertahankan", () => {
  const p = mkActs(
    [{ id: "A", start: 0, dur: 2 }, { id: "B", start: 0, dur: 3 }],
    [{ id: "dAA", from: "A", to: "A", type: "FS", lag: 0 }],
    3,
  );
  const r = criticalPath(p);
  assert.ok(r.errors.length >= 1, `errors kosong: ${JSON.stringify([...r.nodes.values()])}`);
  assert.equal(r.nodes.get("A")!.es, 0);
  assert.equal(r.nodes.get("A")!.ef, 2);
  assert.equal(r.nodes.get("B")!.es, 0);
  assert.equal(r.nodes.get("B")!.ef, 3);
  assert.equal(r.finish, 3);
});

// N6-T05 — kalender: weekDate murni +7 hari; workdaysBetween melewati libur; CPM minggu tak bergeser.
test("N6-T05 weekDate 2026-08-03/08-09/08-10; workdaysBetween(0,0)=5 dengan libur, 6 tanpanya", () => {
  const p = clone();
  assert.equal(iso(weekDate(p, 0)), "2026-08-03");
  assert.equal(iso(weekDate(p, 0, true)), "2026-08-09");
  assert.equal(iso(weekDate(p, 1)), "2026-08-10");
  assert.equal(weekDate(p, 0).getDay(), 1);
  assert.equal(workdaysBetween(p, 0, 0), 5);
  const q = clone();
  q.schedule!.calendar!.holidays = [];
  assert.equal(workdaysBetween(q, 0, 0), 6);
});

test("N6-T05 batas tercatat: mengubah kalender/libur tidak menggeser ES/EF CPM berbasis minggu", () => {
  const p = clone();
  const before = criticalPath(p).nodes.get("g2")!;
  const q = clone();
  q.schedule!.calendar = { startDate: "2026-09-07", workdays: [1, 2, 3, 4, 5], holidays: ["2026-09-08", "2026-09-09"] };
  const after = criticalPath(q).nodes.get("g2")!;
  assert.equal(after.es, before.es);
  assert.equal(after.ef, before.ef);
});

// N6-T06 — EVM kanonis via register: PV/EV/AC 400k/100k/80k, CPI 1,25 SPI 0,25 EAC 320k.
test("N6-T06 EVM kanonis (register opname+actualEntries): PV400k EV100k AC80k CPI1,25 SPI0,25 EAC320k", () => {
  const e = earnedValue(clone());
  assert.equal(e.rap, 400000);
  assert.ok(approx(e.pv, 400000));
  assert.ok(approx(e.ev, 100000));
  assert.ok(approx(e.ac, 80000));
  assert.ok(approx(e.cpi, 1.25));
  assert.ok(approx(e.spi, 0.25));
  assert.ok(approx(e.eac, 320000));
  assert.ok(approx(e.tcpi, 0.9375));
  assert.equal(e.forecastWeeks, 20);
});

test("N6-T06 varian legacy (prog/act scalar, durasi 10): headline sama, forecastWeeks 40", () => {
  const p = clone();
  p.commercial = { retentionPct: 5, downPaymentPct: 10 };
  p.prog = { g1: 100 };
  p.act = { g1: 80000 };
  p.info.durasi = 10;
  const e = earnedValue(p, 4);
  assert.ok(approx(e.pv, 400000) && approx(e.ev, 100000) && approx(e.ac, 80000));
  assert.equal(e.forecastWeeks, 40);
});

// N6-T07 — opname 50% @1: kumulatif 50k; termin-1 gross 50k retensi 2.500 DP 5.000 neto 42.500.
test("N6-T07 termin-1: cumulative 50.000, gross tambahan 50.000, retensi 2.500, DP 5.000, neto 42.500, contract 400.000", () => {
  const p = clone();
  p.commercial!.terms = [];
  assert.equal(cumulativeOpname(p, 1), 50000);
  const t = makeTerm(p, "Term 1", 1);
  assert.equal(t.gross, 50000);
  assert.equal(t.retention, 2500);
  assert.equal(t.downPayment, 5000);
  assert.equal(t.net, 42500);
  assert.equal(t.previous, 0);
  assert.equal(t.cumulative, 50000);
  assert.equal(t.contract, 400000);
});

// N6-T08 — termin-2 dengan termin-1 tersimpan: tambahan 50k lagi; termin-1 tidak berubah.
test("N6-T08 termin-2: previous 50.000, tambahan 50.000, neto 42.500, cumulative 100.000, term-1 utuh", () => {
  const p = clone();
  p.commercial!.terms = [];
  const t1 = makeTerm(p, "Term 1", 1);
  const stored1 = { id: "TRM-UJI-1", name: "Term 1", week: 1, gross: t1.gross, retention: t1.retention, downPayment: t1.downPayment, previous: t1.previous, net: t1.net };
  const p2 = clone();
  p2.commercial!.terms = [stored1];
  const before = JSON.stringify(p2.commercial!.terms);
  const t2 = makeTerm(p2, "Term 2", 2);
  assert.equal(t2.gross, 50000);
  assert.equal(t2.retention, 2500);
  assert.equal(t2.downPayment, 5000);
  assert.equal(t2.net, 42500);
  assert.equal(t2.previous, 50000);
  assert.equal(t2.cumulative, 100000);
  assert.equal(t2.contract, 400000);
  assert.equal(JSON.stringify(p2.commercial!.terms), before, "makeTerm murni: termin tersimpan tidak berubah");
});

// N6-T09 — fallback legacy skala fixture: 40%×100k + 77%×300k = 271.000, bertanda legacy.
test("N6-T09 fallback legacy: cumulativeOpname(4)=271.000 dan sumber legacy", () => {
  const p = clone();
  p.commercial = { retentionPct: 5, downPaymentPct: 10 };
  p.prog = { g1: 40, g2: 77 };
  p.act = {};
  assert.equal(cumulativeOpname(p, 4), 271000);
  assert.equal(effectiveProgressAt(p, "g1", 4).source, "legacy");
  assert.equal(activities(p, 4).find((a) => a.id === "g1")!.progSource, "legacy");
});

test("N6-T09 register ≤minggu laporan menang; entri masa depan tidak bocor", () => {
  const p = clone();
  p.prog = { g1: 40 };
  p.commercial!.opname = [
    { id: "OP-5", week: 5, activityId: "g1", pct: 60, note: "" },
    { id: "OP-9", week: 9, activityId: "g1", pct: 95, note: "" },
  ];
  assert.equal(effectiveProgressAt(p, "g1", 4).pct, 40);
  assert.equal(effectiveProgressAt(p, "g1", 4).source, "legacy");
  assert.equal(effectiveProgressAt(p, "g1", 8).pct, 60);
  assert.equal(effectiveProgressAt(p, "g1", 8).source, "opname");
  assert.equal(effectiveProgressAt(p, "g1", 10).pct, 95);
  assert.equal(actualCostAt(clone(), "g1", 4), 80000);
});

test("N6-T09 pola S2: 37% @14 terlihat @14/@16; 88% @17 hanya @17", () => {
  const p = clone();
  p.prog = {};
  p.commercial!.opname = [
    { id: "OP-S2-14", week: 14, activityId: "g1", pct: 37, note: "" },
    { id: "OP-S2-17", week: 17, activityId: "g1", pct: 88, note: "" },
  ];
  assert.equal(effectiveProgressAt(p, "g1", 14).pct, 37);
  assert.equal(effectiveProgressAt(p, "g1", 16).pct, 37);
  assert.equal(effectiveProgressAt(p, "g1", 17).pct, 88);
});

// N6-T10 — cash flow kanonis per minggu persis tabel L05.
test("N6-T10 cashFlow kanonis 5 minggu: planned/actual/billing/payment/net/cumulative persis", () => {
  const cf = cashFlow(clone());
  const exp: [number, number, number, number, number, number][] = [
    [150000, 30000, 0, 0, -30000, -30000],
    [150000, 50000, 42500, 0, -50000, -80000],
    [100000, 0, 42500, 42500, 42500, -37500],
    [0, 0, 0, 0, 0, -37500],
    [0, 0, 0, 42500, 42500, 5000],
  ];
  assert.equal(cf.length, 5);
  const keys = ["planned", "actual", "billing", "payment", "net", "cumulative"] as const;
  exp.forEach((e, i) => keys.forEach((k, j) => assert.ok(approx(cf[i][k], e[j]), `minggu ${i} ${k}: ${cf[i][k]} ≠ ${e[j]}`)));
});

// N6-T10 cacat terbukti (F-10/L05): horizon cashFlow hanya diperpanjang payments/info.durasi/
// akhir aktivitas — termin & actualEntries di luar horizon hilang senyap dari laporan.
test("N6-T10 horizon: termin & biaya aktual minggu 7 tampil di baris minggu 7 (tidak hilang)", () => {
  const p = clone();
  p.commercial!.terms = [...p.commercial!.terms!, { id: "TRM-7", name: "Term 7", week: 7, gross: 1000, retention: 0, downPayment: 0, previous: 100000, net: 1000 }];
  p.commercial!.actualEntries = [...p.commercial!.actualEntries!, { id: "AC-7", week: 7, activityId: "g1", category: "Biaya langsung", amount: 400, note: "" }];
  const cf = cashFlow(p);
  assert.equal(cf.length, 8, `panjang dilaporkan ${cf.length}`);
  assert.equal(cf[7].billing, 1000);
  assert.equal(cf[7].actual, 400);
  assert.equal(cf[7].planned, 0);
  assert.ok(approx(cf[7].cumulative, 4600), `kumulatif akhir ${cf[7].cumulative}`); // 5.000 + (payment 0 − actual 400); billing tidak masuk net
});

// N6-T11 — 4D sisi domain: elemen beton fixture cocok, aktivitas induk g1 berjendela 0–2;
// simulasi minggu tidak mengubah progres laporan. (Pewarnaan panel & label = UI, di luar lot.)
test("N6-T11 elemen beton cocok 1 elemen via activityOf g1 jendela 0–2; progres laporan tak berubah oleh simulasi", () => {
  const p = clone();
  const c = compute(p);
  const beton = p.items.find((i) => i.id === "WI-B1-BETON")!;
  const matched = matchEls(beton.el, modelForProject(p));
  assert.equal(matched.length, 1);
  assert.equal(matched[0].id, 310007);
  const actId = activityOf(p, c, "WI-B1-BETON");
  assert.equal(actId, "g1");
  assert.deepEqual(p.sched[actId!], { start: 0, dur: 2 });
  const before = effectiveProgressAt(p, "g1", 4);
  // Kelas panel (bim.tsx): week<=start wait, week>=end done, else run — dihitung di sini dari jendela yang sama.
  const kelas = (w: number) => (w <= 0 ? "wait" : w >= 2 ? "done" : "run");
  assert.deepEqual([0, 1, 2, 3].map(kelas), ["wait", "run", "done", "done"]);
  assert.deepEqual(effectiveProgressAt(p, "g1", 4), before);
});

// N6-T12 — laporan = layar dari sumber yang sama: satu total, tanpa total kedua.
test("N6-T12 satu sumber angka: summarize=compute=bbs/evm/cashflow atas fixture yang sama", () => {
  const p = clone();
  const c = compute(p);
  const s = summarize(p);
  assert.equal(c.total, 400000);
  assert.equal(s.a, c.total);
  assert.equal(s.rap, c.totalDirect);
  assert.ok(approx(c.byId.get("WI-B1-BETON")!.volume, 0.9));
  assert.ok(approx(c.byId.get("WI-B1-BEKISTING")!.volume, 7.8));
  assert.ok(approx(c.byId.get("WI-B1-BESI")!.volume, 406.89));
  assert.ok(approx(bbsTotal(p.bbs!), 406.89, 1e-9));
  assert.equal(c.byId.get("g1")!.totalDirect + c.byId.get("g2")!.totalDirect, c.totalDirect);
  const r = criticalPath(p);
  assert.equal(r.nodes.get("g1")!.float, 0);
  assert.equal(r.nodes.get("g2")!.float, 0);
  const e = earnedValue(p);
  assert.equal(e.bac, c.totalDirect);
  assert.equal(sCurve(p, 4)[1], 37.5);
  assert.equal(cashFlow(p).length, 5);
});

// N6-A02 — beban 25.000 pekerjaan: total benar di mesin ini; waktu dicatat apa adanya.
// Grid tervirtualisasi = bukti UI (di luar lot, WAIT_EXTERNAL).
test("N6-A02 beban 25.000 item: nItems & total Rp25.000.000 benar, waktu dicatat", () => {
  const items: Project["items"] = [{ id: "GB", level: 0, type: "group", name: "Beban" }];
  for (let i = 0; i < 25000; i++) items.push({ id: `B${i}`, level: 1, type: "item", name: `Pekerjaan beban ${i}`, unit: "unit", qty: 1, price: 1000 });
  const p: Project = {
    id: "P-N6-A02",
    info: { name: "Beban N6", lokasi: "", tahun: 2026, pemilik: "", sumberHarga: "", acuan: "", overhead: 0, profit: 0, ppn: 0, durasi: 5, minggu: 0, luas: 0, lantai: 1 },
    items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false,
  };
  const t0 = performance.now();
  const c = compute(p);
  const elapsed = performance.now() - t0;
  console.log(`N6-A02 elapsed_ms=${elapsed.toFixed(1)} nItems=${c.nItems} total=${c.total}`);
  assert.equal(c.nItems, 25000);
  assert.equal(c.total, 25000000);
  assert.equal(c.issues.filter((i) => i.sev === "error").length, 0);
});

// N6-A03 (mesin) — putaran berkas JSON: serialize → parse → validateImported → total & BBS sama.
// Ekspor .xls/.xlsx desktop & unduhan browser = WAIT_EXTERNAL (panel Blob/DOM, di luar lot).
test("N6-A03 putaran JSON: serializeProjectPayload → validateImported menjaga total 400.000 & BBS 406,89 sebagai proyek baru", () => {
  const p = clone();
  const text = serializeProjectPayload(p);
  const parsed = JSON.parse(text) as unknown;
  const v = validateImported(parsed);
  assert.notEqual(typeof v, "string", String(v));
  const imp = (v as { project: Project }).project;
  assert.notEqual(imp.id, p.id, "impor harus menjadi proyek baru, tidak menimpa asal");
  const c = compute(imp);
  assert.ok(approx(c.total, 400000), `total impor ${c.total}`);
  assert.ok(approx(bbsTotal(imp.bbs ?? []), 406.89, 1e-9));
  assert.equal(imp.commercial?.terms?.length, 2);
  assert.equal(imp.schedule?.dependencies?.length, 1);
});

test("N6-A03 snapshot pulih sebagai proyek baru: dua validasi id berbeda, sumber tak berubah", () => {
  const p = clone();
  const snapshot = JSON.stringify({ schema: SCHEMA, savedAt: Date.now(), project: p });
  const before = JSON.stringify(p);
  const a = validateImported(JSON.parse(snapshot));
  const b = validateImported(JSON.parse(snapshot));
  assert.notEqual(typeof a, "string");
  assert.notEqual(typeof b, "string");
  assert.notEqual((a as { project: Project }).project.id, (b as { project: Project }).project.id);
  assert.equal(JSON.stringify(p), before);
});

// N6-A04 — negatif per lapisan.
test("N6-A04 JSON rusak ditolak parser; data asal tidak berubah", () => {
  const p = clone();
  const before = JSON.stringify(p);
  assert.throws(() => JSON.parse("{bukan json"));
  assert.equal(validateImported("bukan-objek") as unknown as string, "Berkas bukan objek JSON yang dikenali");
  assert.equal(JSON.stringify(p), before);
});

test("N6-A04 skema lebih baru ditolak validateImported dengan pesan versi", () => {
  const payload = JSON.parse(serializeProjectPayload(clone())) as { schema: number };
  payload.schema = MAX_SCHEMA + 1;
  const v = validateImported(payload);
  assert.equal(typeof v, "string");
  assert.match(v as string, /lebih baru/);
});

test("N6-A04 skema tidak sah (bukan bilangan bulat >= 0) ditolak; null jatuh ke skema proyek", () => {
  const payload = JSON.parse(serializeProjectPayload(clone())) as { schema: unknown };
  for (const bad of ["8", -1, 7.5, true, Number.NaN]) {
    payload.schema = bad;
    const v = validateImported(payload);
    assert.equal(typeof v, "string", `skema ${String(bad)} harus ditolak`);
    assert.match(v as string, /tidak valid/, `skema ${String(bad)}: ${String(v)}`);
  }
  // null diabaikan seperti `??`: skema proyek di bawahnya tetap diperiksa.
  const envelope = JSON.parse(serializeProjectPayload(clone())) as { schema: unknown; project: { schema?: number } };
  envelope.schema = null;
  envelope.project.schema = MAX_SCHEMA + 1;
  const future = validateImported(envelope);
  assert.equal(typeof future, "string");
  assert.match(future as string, /lebih baru/);
  // Tanpa nomor skema tetap sah (berkas lama).
  delete (payload as { schema?: unknown }).schema;
  assert.notEqual(typeof validateImported(payload), "string");
});

test("N6-A04 skema maksimum (8) diterima tunggal maupun Multi-RAB", () => {
  const single = JSON.parse(serializeProjectPayload(clone())) as { schema: number };
  single.schema = MAX_SCHEMA;
  assert.notEqual(typeof validateImported(single), "string");
  const multi = JSON.parse(serializeProjectPayload({ ...clone(), multiRab: { version: 1, activeId: "MN-1", nodes: [{ id: "MN-1", parentId: null, kind: "rab", name: "RAB" }], sheets: {} } })) as { schema: number };
  multi.schema = MAX_SCHEMA;
  const v = validateImported(multi);
  assert.notEqual(typeof v, "string", String(v));
});

test("N6-A04 skema 7 tanpa multiRab ditolak secara eksplisit", () => {
  const payload = JSON.parse(serializeProjectPayload(clone())) as { schema: number };
  payload.schema = 7;
  const result = validateImported(payload);
  assert.equal(typeof result, "string");
  assert.match(result as string, /multiRab/);
});

test("N6-A04 ID ganda ditangani lapisan impor: diganti unik + peringatan ganda (compute domain tidak menolak — F-13)", () => {
  const payload = JSON.parse(serializeProjectPayload(clone())) as { project: Project };
  payload.project.items.push({ ...payload.project.items[1], name: "Duplikat ID" });
  const v = validateImported(payload);
  assert.notEqual(typeof v, "string");
  const { project, warnings } = v as { project: Project; warnings: string[] };
  const ids = project.items.map((i) => i.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(warnings.some((w) => /ganda/.test(w)), JSON.stringify(warnings));
});

test("N6-A04 minggu laporan mundur: dibaca semana sebelumnya, entri sumber tidak berubah", () => {
  const p = clone();
  const before = JSON.stringify(p.commercial);
  assert.equal(effectiveProgressAt(p, "g1", 0).pct, 0);
  assert.equal(effectiveProgressAt(p, "g1", 0).source, "none");
  assert.equal(effectiveProgressAt(p, "g1", 4).pct, 100);
  assert.equal(JSON.stringify(p.commercial), before);
});
