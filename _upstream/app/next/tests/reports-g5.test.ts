// Uji G5 Dokumen60 (ID 34–43) — proyek sintetis deterministik, nilai banding hitung tangan.
// Kontrak Rp400.000 (gA Rp100rb + gB Rp300rb), durasi 8, minggu laporan 5, overhead/PPN 0.
// Opname: gA 80% mgg 3 (Rp80rb), gB 60% mgg 5 (Rp180rb) -> kumulatif mgg 5 Rp260rb.
// Termin tersimpan mengikuti pola makeTerm (retensi 5%, DP 10%): T1 mgg3 gross80rb/ret4rb/dp8rb/net68rb,
// T2 mgg5 gross180rb/ret9rb/dp18rb/net153rb. Satu pembayaran Rp68rb melunasi T1.
import assert from "node:assert/strict";
import { test } from "node:test";
import { compute, reportWeekOf, summarize } from "@/domain/compute";
import { cellVal } from "@/domain/reports/contract";
import { G5 } from "@/domain/reports/g5";
import { cumulativeOpname } from "@/domain/integration";
import type { CommercialState, Project, ProjectInfo, WorkItem } from "@/domain/types";

const val = (c: unknown): string | number | null => cellVal(c as never);
const fOf = (c: unknown): string | undefined => (typeof c === "object" && c !== null && "f" in (c as object) ? String((c as { f?: unknown }).f) : undefined);
const approx = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);

function commercialFixture(): CommercialState {
  return {
    retentionPct: 5,
    downPaymentPct: 10,
    opname: [
      { id: "OP-1", week: 3, activityId: "gA", pct: 80, note: "Opname A mgg 3" },
      { id: "OP-2", week: 5, activityId: "gB", pct: 60, note: "Opname B mgg 5" },
    ],
    actualEntries: [
      { id: "AC-1", week: 2, activityId: "gA", category: "Material", amount: 40000, note: "Material A" },
      { id: "AC-2", week: 5, activityId: "gB", category: "Tenaga kerja", amount: 50000, note: "Upah B" },
    ],
    terms: [
      { id: "TRM-1", name: "Termin 1", week: 3, gross: 80000, retention: 4000, downPayment: 8000, previous: 0, net: 68000 },
      { id: "TRM-2", name: "Termin 2", week: 5, gross: 180000, retention: 9000, downPayment: 18000, previous: 80000, net: 153000 },
    ],
    payments: [{ id: "PAY-1", week: 4, termId: "TRM-1", amount: 68000, note: "Lunas Termin 1" }],
  };
}

function makeP(over: Partial<Project> = {}): Project {
  const info: ProjectInfo = {
    name: "Proyek Uji G5", lokasi: "Uji", tahun: 2026, pemilik: "Pemilik Uji", sumberHarga: "Master uji", acuan: "Uji",
    overhead: 0, profit: 0, ppn: 0, durasi: 8, minggu: 5, luas: 0, lantai: 1,
  };
  const it = (x: Partial<WorkItem> & Pick<WorkItem, "id" | "type" | "name">): WorkItem => ({ level: 0, ...x });
  const items: WorkItem[] = [
    it({ id: "gA", type: "group", name: "Aktivitas A" }),
    it({ id: "iA", level: 1, type: "item", name: "Pekerjaan A", unit: "unit", qty: 1, price: 100000 }),
    it({ id: "gB", type: "group", name: "Aktivitas B" }),
    it({ id: "iB", level: 1, type: "item", name: "Pekerjaan B", unit: "unit", qty: 1, price: 300000 }),
  ];
  return {
    id: "P-G5-UJI", info, items, notes: {}, sched: { gA: { start: 0, dur: 4 }, gB: { start: 4, dur: 4 } },
    prog: {}, act: {}, hasModel: false, commercial: commercialFixture(), ...over,
  };
}
const ctxOf = (p: Project, week = 5) => ({ p, c: compute(p), sum: summarize(p), week: reportWeekOf(p, week) });
const findRow = (doc: ReturnType<typeof G5["34"]>, first: string | number, section = 0) =>
  doc.sections[section].rows.find((r) => val(r[0]) === first);
const allFormulas = (doc: ReturnType<typeof G5["34"]>): string[] =>
  doc.sections.flatMap((s) => [...s.rows, ...(s.foot ?? [])].flatMap((r) => r.map(fOf).filter((x): x is string => !!x)));

test("G5: kunci 34–43 lengkap dengan judul terikat", () => {
  assert.deepEqual(Object.keys(G5), ["34", "35", "36", "37", "38", "39", "40", "41", "42", "43"]);
  const titles: Record<string, string> = {
    "34": "Laporan harian mingguan bulanan", "35": "Opname", "36": "MC 0 dan 100 persen", "37": "Progres fisik keuangan",
    "38": "Deviasi progres", "39": "Tambah kurang CCO VO", "40": "Kontrak awal vs addendum", "41": "Monthly Certificate",
    "42": "Rincian termin", "43": "Rekap pembayaran retensi uang muka",
  };
  const ctx = ctxOf(makeP());
  for (const [id, title] of Object.entries(titles)) {
    const d = G5[id](ctx);
    assert.equal(d.id, id);
    assert.equal(d.title, title);
    assert.ok(d.purpose.length > 0, `${id} purpose kosong`);
    assert.ok(d.sections.length > 0, `${id} tanpa seksi`);
    assert.ok(d.traces.length >= 3, `${id} traces kurang`);
  }
});

test("34: mingguan & bulanan hitung tangan, harian selalu ditahan", () => {
  const ctx = ctxOf(makeP());
  const d = G5["34"](ctx);
  assert.equal(ctx.c.total, 400000);
  assert.equal(cumulativeOpname(ctx.p, 5), 260000);
  const w5 = findRow(d, 5)!;
  assert.equal(val(w5[2]), 260000); // opname kumulatif
  approx(Number(val(w5[1])), 65); // fisik %
  assert.equal(fOf(w5[1]), "pct:2,3");
  assert.equal(val(w5[4]), 50000); // biaya minggu 5
  assert.equal(val(w5[5]), 90000); // biaya kumulatif
  const w2 = findRow(d, 2)!;
  assert.equal(val(w2[2]), 0);
  assert.equal(val(w2[4]), 40000);
  assert.equal(val(w2[5]), 40000);
  const b1 = findRow(d, "Bulan 1", 1)!;
  approx(Number(val(b1[2])), 20);
  assert.equal(val(b1[3]), 80000);
  assert.equal(val(b1[5]), 40000);
  const b2 = findRow(d, "Bulan 2", 1)!;
  approx(Number(val(b2[2])), 65);
  assert.equal(val(b2[3]), 260000);
  assert.equal(val(b2[5]), 50000);
  assert.equal(val(d.sections[1].foot![0][5]), 90000);
  assert.equal(fOf(d.sections[1].foot![0][5]), "sum:5");
  assert.ok(d.blockers.some((b) => b === "Belum ada catatan harian di model (data tersimpan mingguan) — isi opname mingguan di Pengendalian Biaya; laporan harian ditahan."));
  assert.match(d.sections[2].title ?? "", /Harian/);
});

test("35: register opname & kumulatif hitung tangan (pcell/pctcell aktif)", () => {
  const d = G5["35"](ctxOf(makeP()));
  assert.deepEqual(d.blockers, []);
  const r1 = d.sections[0].rows.find((r) => val(r[1]) === "Aktivitas A")!;
  assert.equal(val(r1[2]), 100000);
  approx(Number(val(r1[3])), 0.8);
  assert.equal(val(r1[4]), 80000);
  assert.equal(fOf(r1[4]), "prod:3,2");
  approx(Number(val(r1[5])), 80);
  assert.equal(fOf(r1[5]), "pct:4,2");
  const r2 = d.sections[0].rows.find((r) => val(r[1]) === "Aktivitas B")!;
  assert.equal(val(r2[2]), 300000);
  assert.equal(val(r2[4]), 180000);
  const c3 = findRow(d, 3, 1)!;
  assert.equal(val(c3[1]), 80000);
  approx(Number(val(c3[3])), 20);
  assert.equal(val(c3[4]), 1);
  const c5 = findRow(d, 5, 1)!;
  assert.equal(val(c5[1]), 260000);
  approx(Number(val(c5[3])), 65);
  assert.equal(val(c5[4]), 2);
});

test("35: fallback progres legacy disebut di traces", () => {
  const com = commercialFixture();
  com.opname = [{ id: "OP-B", week: 5, activityId: "gB", pct: 60, note: "" }];
  const p = makeP({ prog: { gA: 80 }, commercial: com });
  const d = G5["35"](ctxOf(p));
  assert.match(d.traces.join("\n"), /legacy/);
  assert.match(d.traces.join("\n"), /gA/);
  assert.equal(val(findRow(d, 5, 1)![1]), 260000); // gA legacy 80rb + gB opname 180rb
});

test("36: MC 0% tampil, MC 100% ditahan bila Σ gross ≠ kontrak; tampil bila termin lengkap", () => {
  const d = G5["36"](ctxOf(makeP()));
  const mc0 = d.sections[0].rows.find((r) => val(r[0]) === "MC 0%")!;
  assert.equal(val(mc0[3]), 0);
  assert.equal(val(mc0[4]), 400000);
  assert.equal(val(mc0[6]), 0);
  assert.equal(d.sections.flatMap((s) => s.rows).some((r) => val(r[0]) === "MC 100%"), false);
  assert.ok(d.blockers.some((b) => /MC 100% ditahan/.test(b)));
  assert.equal(d.terbilang, null);

  const com = commercialFixture();
  com.opname = [
    { id: "OP-1", week: 3, activityId: "gA", pct: 100, note: "" },
    { id: "OP-2", week: 5, activityId: "gB", pct: 100, note: "" },
  ];
  com.terms = [
    { id: "TRM-1", name: "Termin 1", week: 3, gross: 100000, retention: 5000, downPayment: 10000, previous: 0, net: 85000 },
    { id: "TRM-2", name: "Termin 2", week: 5, gross: 300000, retention: 15000, downPayment: 30000, previous: 100000, net: 255000 },
  ];
  const done = G5["36"](ctxOf(makeP({ commercial: com })));
  assert.deepEqual(done.blockers, []);
  const mc100 = done.sections[0].rows.find((r) => val(r[0]) === "MC 100%")!;
  assert.equal(val(mc100[3]), 400000);
  approx(Number(val(mc100[5])), 100);
  assert.equal(val(mc100[6]), 340000);
  assert.equal(done.terbilang, 400000);
});

test("37: EV/AC per minggu & persen fisik-keuangan hitung tangan", () => {
  const d = G5["37"](ctxOf(makeP()));
  assert.deepEqual(d.blockers, []);
  const w5 = findRow(d, 5)!;
  assert.equal(val(w5[1]), 400000); // BAC
  assert.equal(val(w5[2]), 175000); // PV: gA 100rb + gB 25%×300rb
  assert.equal(val(w5[3]), 260000); // EV
  assert.equal(val(w5[4]), 90000); // AC
  approx(Number(val(w5[5])), 65);
  approx(Number(val(w5[6])), 22.5);
  assert.equal(fOf(w5[5]), "pct:3,1");
  assert.equal(fOf(w5[6]), "pct:4,1");
  const w3 = findRow(d, 3)!;
  assert.equal(val(w3[2]), 75000);
  assert.equal(val(w3[3]), 80000);
  assert.equal(val(w3[4]), 40000);
  approx(Number(val(w3[5])), 20);
  approx(Number(val(w3[6])), 10);
  const w2 = findRow(d, 2)!;
  assert.equal(val(w2[3]), 0);
  assert.equal(val(w2[4]), 40000);
  assert.equal(val(w2[2]), 50000);
});

test("38: deviasi per daun & SPI/CPI hitung tangan", () => {
  const d = G5["38"](ctxOf(makeP()));
  assert.deepEqual(d.blockers, []);
  const rowA = d.sections[0].rows.find((r) => String(val(r[1])).includes("Aktivitas A"))!;
  assert.equal(val(rowA[3]), 100); // rencana gA minggu 5
  assert.equal(val(rowA[4]), 80);
  assert.equal(val(rowA[5]), -20);
  assert.equal(val(rowA[6]), "opname");
  const rowB = d.sections[0].rows.find((r) => String(val(r[1])).includes("Aktivitas B"))!;
  assert.equal(val(rowB[3]), 25); // rencana gB: (5−4)/4
  assert.equal(val(rowB[4]), 60);
  assert.equal(val(rowB[5]), 35);
  const s = d.sections[1].rows[0];
  assert.equal(val(s[1]), 175000);
  assert.equal(val(s[2]), 260000);
  assert.equal(val(s[3]), 90000);
  approx(Number(val(s[4])), 260000 / 175000);
  approx(Number(val(s[5])), 260000 / 90000);
  assert.equal(fOf(s[4]), "div:2,1");
  assert.equal(fOf(s[5]), "div:2,3");
});

test("40/39: kontrak awal dari sum.a, addendum & CCO/VO selalu ditahan tanpa angka karangan", () => {
  const ctx = ctxOf(makeP());
  const d40 = G5["40"](ctx);
  assert.ok(d40.blockers.some((b) => /Addendum belum ada/.test(b)));
  const rows = d40.sections[0].rows;
  assert.equal(val(rows[0][1]), 400000);
  assert.equal(val(rows[1][1]), "belum ada");
  assert.equal(val(rows[2][1]), "belum ada");
  const d39 = G5["39"](ctx);
  assert.ok(d39.blockers.some((b) => /CCO\/VO ditahan/.test(b)));
  assert.equal(d39.sections.length, 1);
  assert.match(String(val(d39.sections[0].rows[0][0])), /CCO\/VO/);
  assert.equal(typeof val(d39.sections[0].rows[0][0]), "string");
});

test("41/42: monthly certificate & rincian termin hitung tangan", () => {
  const ctx = ctxOf(makeP());
  const d41 = G5["41"](ctx);
  assert.deepEqual(d41.blockers, []);
  const m1 = findRow(d41, "Bulan 1")!;
  assert.deepEqual([val(m1[3]), val(m1[4]), val(m1[5]), val(m1[6]), val(m1[7])], [80000, 4000, 8000, 68000, 80000]);
  const m2 = findRow(d41, "Bulan 2")!;
  assert.deepEqual([val(m2[3]), val(m2[4]), val(m2[5]), val(m2[6]), val(m2[7])], [180000, 9000, 18000, 153000, 260000]);
  const foot41 = d41.sections[0].foot![0];
  assert.equal(val(foot41[3]), 260000);
  assert.equal(val(foot41[4]), 13000);
  assert.equal(val(foot41[5]), 26000);
  assert.equal(val(foot41[6]), 221000);
  assert.equal(fOf(foot41[4]), "sum:4");

  const d42 = G5["42"](ctx);
  assert.deepEqual(d42.blockers, []);
  const t2 = d42.sections[0].rows.find((r) => val(r[1]) === "Termin 2")!;
  assert.equal(val(t2[6]), 80000); // previous tersimpan
  assert.equal(val(t2[8]), 260000); // kumulatif gross urutan tersimpan
  const foot42 = d42.sections[0].foot![0];
  assert.equal(val(foot42[3]), 260000);
  assert.equal(val(foot42[4]), 13000);
  assert.equal(val(foot42[5]), 26000);
  assert.equal(val(foot42[6]), null); // previous tidak dijumlahkan
  assert.equal(val(foot42[7]), 221000);
});

test("43: rekap retensi/DP/pembayaran cocok hitung tangan; tanpa payments pembayaran ditahan", () => {
  const d = G5["43"](ctxOf(makeP()));
  assert.deepEqual(d.blockers, []);
  const r1 = d.sections[0].rows.find((r) => val(r[0]) === "Termin 1")!;
  assert.equal(val(r1[3]), 4000);
  assert.equal(val(r1[4]), 8000);
  assert.equal(val(r1[6]), 68000); // terbayar dari payments.termId
  assert.equal(val(r1[7]), 0); // sisa
  const r2 = d.sections[0].rows.find((r) => val(r[0]) === "Termin 2")!;
  assert.equal(val(r2[6]), 0);
  assert.equal(val(r2[7]), 153000);
  const foot = d.sections[0].foot![0];
  assert.equal(val(foot[3]), 13000);
  assert.equal(val(foot[4]), 26000);
  assert.equal(val(foot[5]), 221000);
  assert.equal(val(foot[6]), 68000);
  assert.equal(val(foot[7]), 153000);
  assert.equal(fOf(foot[6]), "sum:6");

  const com = commercialFixture();
  com.payments = [];
  const noPay = G5["43"](ctxOf(makeP({ commercial: com })));
  assert.ok(noPay.blockers.some((b) => /Pembayaran belum tercatat/.test(b)));
  assert.equal(val(noPay.sections[0].foot![0][3]), 13000); // retensi tetap dari terms
  assert.equal(val(noPay.sections[0].foot![0][4]), 26000);
  assert.equal(noPay.sections[0].columns.some((c) => /Terbayar/.test(c.label)), false);
  assert.match(noPay.sections[1].title ?? "", /Pembayaran/);
});

test("varian tanpa commercial: 35/36/42 blocker, 39/40 selalu held, 38 nol jujur", () => {
  const p = makeP({ commercial: undefined, prog: {}, act: {} });
  const ctx = ctxOf(p);
  const b35 = G5["35"](ctx);
  assert.ok(b35.blockers.some((b) => /Belum ada opname/.test(b)));
  assert.match(b35.sections[0].title ?? "", /Ditahan/);
  const b36 = G5["36"](ctx);
  assert.ok(b36.blockers.some((b) => /MC 100% ditahan/.test(b)));
  assert.equal(val(b36.sections[0].rows[0][4]), 400000); // MC 0% tetap dari kontrak nyata
  const b41 = G5["41"](ctx);
  assert.ok(b41.blockers.some((b) => /Belum ada termin/.test(b)));
  const b42 = G5["42"](ctx);
  assert.ok(b42.blockers.some((b) => /Belum ada termin/.test(b)));
  assert.match(b42.sections[0].title ?? "", /Ditahan/);
  const b43 = G5["43"](ctx);
  assert.ok(b43.blockers.length > 0);
  const b37 = G5["37"](ctx);
  const w5 = findRow(b37, 5)!;
  assert.equal(val(w5[3]), 0);
  assert.equal(val(w5[4]), 0);
  const b38 = G5["38"](ctx);
  assert.deepEqual(b38.blockers, []);
  assert.match(b38.sections[0].note ?? "", /Tidak ada progres/);
  const rowA = b38.sections[0].rows.find((r) => String(val(r[1])).includes("Aktivitas A"))!;
  assert.equal(val(rowA[4]), 0);
  assert.equal(val(rowA[5]), -100);
  assert.ok(G5["39"](ctx).blockers.some((b) => /CCO\/VO ditahan/.test(b)));
  assert.ok(G5["40"](ctx).blockers.some((b) => /Addendum belum ada/.test(b)));
  assert.ok(G5["40"](ctx).sections[0].rows.some((r) => val(r[1]) === "belum ada"));
  assert.ok(G5["34"](ctx).blockers.some((b) => /catatan harian/.test(b)));
});

test("sel formula aktif terpakai di seluruh G5 (scl/pcell/dcell/pct)", () => {
  const ctx = ctxOf(makeP());
  const forms = Object.values(G5).flatMap((b) => allFormulas(b(ctx)));
  assert.ok(forms.some((f) => f.startsWith("sum:")), "scl tidak terpakai");
  assert.ok(forms.some((f) => f.startsWith("prod:")), "pcell tidak terpakai");
  assert.ok(forms.some((f) => f.startsWith("div:")), "dcell tidak terpakai");
  assert.ok(forms.some((f) => f.startsWith("pct:")), "pctcell tidak terpakai");
  for (const f of forms) assert.match(f, /^(sum|prod|div|pct):\d+(,\d+)?$/);
});
