// Uji G4 Dokumen60 (27–33): WBS, bar chart, Kurva S, jadwal material/tenaga/alat, rencana cash flow.
// Proyek SINTETIS: 1 bab, 2 subbab daun (masing-masing 1 item AHSP uji), sched eksplisit, durasi 4.
// AHSP uji UJI.G4 per unit: LU 0,5 OH×Rp100.000 + MB 2 kg×Rp1.000 + EA 0,1 jam×Rp5.000 = Rp52.500 langsung.
// Item A qty 2 = Rp105.000; Item B qty 1 = Rp52.500; total/RAP = Rp157.500 (overhead/profit 0).
import assert from "node:assert/strict";
import { test } from "node:test";
import { compute, summarize } from "@/domain/compute";
import { G4 } from "@/domain/reports/g4";
import { cellVal, isFCell, type Cell, type ReportCtx, type ReportDoc } from "@/domain/reports/contract";
import { fmtDate, weekDate } from "@/domain/integration";
import type { Project, ProjectInfo, WorkItem } from "@/domain/types";

const approx = (a: number, b: number, eps = 1e-6) =>
  assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);

interface Variant {
  durasi?: number;
  sched?: Project["sched"];
  commercial?: Project["commercial"];
  tanpaAhsp?: boolean;
  items?: WorkItem[];
}
function proyek(v: Variant = {}): Project {
  const items: WorkItem[] = v.items ?? [
    { id: "g1", level: 0, type: "group", name: "BAB I — Uji" },
    { id: "sg1", level: 1, type: "group", name: "Aktivitas 1" },
    v.tanpaAhsp
      ? { id: "i1", level: 2, type: "item", name: "Pekerjaan A", unit: "unit", qty: 2, price: 52500 }
      : { id: "i1", level: 2, type: "item", name: "Pekerjaan A", unit: "unit", qty: 2, ahsp: "UJI.G4" },
    { id: "sg2", level: 1, type: "group", name: "Aktivitas 2" },
    v.tanpaAhsp
      ? { id: "i2", level: 2, type: "item", name: "Pekerjaan B", unit: "unit", qty: 1, price: 52500 }
      : { id: "i2", level: 2, type: "item", name: "Pekerjaan B", unit: "unit", qty: 1, ahsp: "UJI.G4" },
  ];
  const info: ProjectInfo = {
    name: "Proyek Uji G4", lokasi: "", tahun: 2026, pemilik: "", sumberHarga: "", acuan: "",
    overhead: 0, profit: 0, ppn: 0, durasi: v.durasi ?? 4, minggu: 0, luas: 0, lantai: 1,
  };
  return {
    id: "P-UJI-G4", info, items, notes: {},
    sched: v.sched ?? { sg1: { start: 0, dur: 2 }, sg2: { start: 1, dur: 3 } },
    prog: {}, act: {}, hasModel: false,
    ...(v.tanpaAhsp ? {} : {
      customResources: [
        { id: "LU", kind: "upah" as const, name: "Pekerja uji", unit: "OH", price: 100000 },
        { id: "MB", kind: "bahan" as const, name: "Material uji", unit: "kg", price: 1000 },
        { id: "EA", kind: "alat" as const, name: "Alat uji", unit: "jam", price: 5000 },
      ],
      customAhsp: [{ code: "UJI.G4", name: "AHSP uji G4", unit: "unit", comps: [["LU", 0.5], ["MB", 2], ["EA", 0.1]] as [string, number][] }],
    }),
    ...(v.commercial ? { commercial: v.commercial } : {}),
  };
}
const ctxOf = (p: Project, week = 0): ReportCtx => ({ p, c: compute(p), sum: summarize(p), week });
const colOf = (d: ReportDoc, label: string, sec = 0): number => {
  const i = d.sections[sec].columns.findIndex((c) => c.label.includes(label));
  assert.ok(i >= 0, `kolom "${label}" harus ada pada ${d.id}`);
  return i;
};
const rowBy = (d: ReportDoc, col: number, text: string, sec = 0) => {
  const r = d.sections[sec].rows.find((row) => String(cellVal(row[col]) ?? "").includes(text));
  assert.ok(r, `baris "${text}" harus ada pada ${d.id}`);
  return r;
};
const numAt = (r: readonly unknown[], i: number): number => {
  const v = cellVal(r[i] as never);
  assert.equal(typeof v, "number", `sel[${i}] harus angka, dapat ${String(v)}`);
  return v as number;
};
const fOf = (c: Cell | undefined): string | undefined => (c !== undefined && isFCell(c) ? c.f : undefined);
const assertNoNaN = (d: ReportDoc) => {
  for (const s of d.sections) for (const r of [...s.rows, ...(s.foot ?? [])])
    for (const cell of r) { const v = cellVal(cell); if (typeof v === "number") assert.ok(isFinite(v), `${d.id} mengandung NaN/Infinity`); }
};

test("G4 kunci/id/judul persis 27–33", () => {
  assert.deepEqual(Object.keys(G4), ["27", "28", "29", "30", "31", "32", "33"]);
  const titles: Record<string, string> = {
    "27": "WBS", "28": "Time schedule bar chart", "29": "Kurva S rencana aktual",
    "30": "Jadwal material", "31": "Jadwal tenaga", "32": "Jadwal alat", "33": "Rencana cash flow",
  };
  for (const [id, t] of Object.entries(titles)) {
    const d = G4[id](ctxOf(proyek()));
    assert.equal(d.id, id); assert.equal(d.title, t); assert.ok(d.purpose.length > 0);
  }
});

// (a) WBS + bobot hitung tangan
test("27 WBS: pohon, path, Kode WBS, jumlah, bobot 100%/66,67%/33,33%", () => {
  const d = G4["27"](ctxOf(proyek()));
  assert.deepEqual(d.blockers, []);
  assert.equal(d.sections[0].rows.length, 5); // bab + 2 subbab + 2 item
  const cNo = colOf(d, "No"), cKode = colOf(d, "Kode WBS"), cLvl = colOf(d, "Level");
  const cJml = colOf(d, "Jumlah"), cBob = colOf(d, "Bobot");
  const bab = rowBy(d, cKode, "I");
  assert.equal(cellVal(bab[cKode]), "I"); approx(numAt(bab, cJml), 157500); approx(numAt(bab, cBob), 100);
  const i1 = rowBy(d, cKode, "I.1·1");
  assert.equal(cellVal(i1[cKode]), "I.1·1"); assert.equal(numAt(i1, cLvl), 2);
  approx(numAt(i1, cJml), 105000); approx(numAt(i1, cBob), 200 / 3);
  const i2 = rowBy(d, cKode, "I.2·1");
  assert.equal(cellVal(i2[cKode]), "I.2·1"); approx(numAt(i2, cBob), 100 / 3);
  assert.equal(isFCell(i1[cBob]), false, "bobot nilai cache domain (penyebut total proyek, bukan SUM kolom bab+item)");
  const foot = d.sections[0].foot!;
  approx(numAt(foot[0], cJml), 157500); assert.ok(fOf(foot[0][cJml])?.startsWith("sumidx:"));
});

// (b) Bar chart minggu terisi benar (tanpa dependensi sama sekali pada proyek ini)
test("28 bar chart: matriks minggu 0–3 terisi sesuai overlap jadwal eksplisit", () => {
  const d = G4["28"](ctxOf(proyek()));
  assert.deepEqual(d.blockers, []);
  const cAct = colOf(d, "Aktivitas"), cMul = colOf(d, "Mulai"), cSel = colOf(d, "Selesai"), cDur = colOf(d, "Durasi");
  assert.equal(d.sections[0].columns.length, 8); // 4 tetap + minggu 0..3
  assert.deepEqual(d.sections[0].columns.slice(4).map((c) => c.label), ["Minggu 0", "Minggu 1", "Minggu 2", "Minggu 3"]);
  const a1 = rowBy(d, cAct, "Aktivitas 1"), a2 = rowBy(d, cAct, "Aktivitas 2");
  assert.deepEqual(a1.slice(4).map((c) => cellVal(c)), ["█", "█", "", ""]);
  assert.deepEqual(a2.slice(4).map((c) => cellVal(c)), ["", "█", "█", "█"]);
  approx(numAt(a1, cDur), 2); approx(numAt(a2, cDur), 3);
  const p = proyek();
  assert.equal(cellVal(a1[cMul]), fmtDate(weekDate(p, 0)));
  assert.equal(cellVal(a2[cSel]), fmtDate(weekDate(p, 4, true)));
});

// (c) Kurva S: akhir 100% rencana + PV hitung tangan; tanpa progres aktual -> 0 jujur
test("29 kurva S: rencana % per minggu, PV, akhir 100%, aktual 0 tanpa progres", () => {
  const d = G4["29"](ctxOf(proyek()));
  assert.deepEqual(d.blockers, []);
  const cM = colOf(d, "Minggu"), cR = colOf(d, "Rencana (%"), cA = colOf(d, "Aktual"), cPV = colOf(d, "PV");
  assert.equal(d.sections[0].rows.length, 5); // t = 0..4
  const planExp = [0, 100 / 3, 700 / 9, 800 / 9, 100];
  const pvExp = [0, 52500, 122500, 140000, 157500];
  d.sections[0].rows.forEach((r, t) => {
    assert.equal(numAt(r, cM), t);
    approx(numAt(r, cR), planExp[t]); approx(numAt(r, cA), 0); approx(numAt(r, cPV), pvExp[t]);
  });
  approx(numAt(d.sections[0].rows[4], cR), 100);
  assert.equal(isFCell(d.sections[0].rows[1][cR]), false, "rencana % nilai domain (bukan formula kolom PV)");
  assert.equal(isFCell(d.sections[0].rows[1][cPV]), false, "PV kumulatif nilai domain (bukan SUM kolom)");
});

test("29 aktual dari opname minggu 1: t0=0, sesudahnya 66,67% dan tidak bocor sebelum minggu entri", () => {
  const p = proyek({ commercial: { opname: [{ id: "o1", week: 1, activityId: "sg1", pct: 100, note: "" }] } });
  const d = G4["29"](ctxOf(p, 2));
  const cA = colOf(d, "Aktual");
  const vals = d.sections[0].rows.map((r) => numAt(r, cA));
  approx(vals[0], 0); approx(vals[1], 200 / 3); approx(vals[2], 200 / 3); approx(vals[4], 200 / 3);
});

// 30–32 distribusi linear hitung tangan
test("30 jadwal material: [2000, 2666,67, 666,67, 666,67] total 6000", () => {
  const d = G4["30"](ctxOf(proyek()));
  assert.deepEqual(d.blockers, []);
  const cM = colOf(d, "Minggu"), cV = colOf(d, "Material");
  const exp = [2000, 8000 / 3, 2000 / 3, 2000 / 3];
  d.sections[0].rows.forEach((r, w) => { assert.equal(numAt(r, cM), w); approx(numAt(r, cV), exp[w]); });
  approx(numAt(d.sections[0].foot![0], cV), 6000);
  assert.equal(isFCell(d.sections[0].rows[0][cV]), false, "material per minggu nilai domain; formula SUM hanya di foot");
  assert.ok(fOf(d.sections[0].foot![0][cV])?.startsWith("sum:"), "foot material harus SUM kolom");
});

test("31 jadwal tenaga: OH [0,5; 0,6667; 0,1667; 0,1667] total 1,5 + crew = OH/6 hari kalender", () => {
  const d = G4["31"](ctxOf(proyek()));
  assert.deepEqual(d.blockers, []);
  const cM = colOf(d, "Minggu"), cOH = colOf(d, "Tenaga"), cCrew = colOf(d, "Crew");
  const expOH = [0.5, 2 / 3, 1 / 6, 1 / 6];
  d.sections[0].rows.forEach((r, w) => {
    assert.equal(numAt(r, cM), w); approx(numAt(r, cOH), expOH[w]); approx(numAt(r, cCrew), expOH[w] / 6);
  });
  approx(numAt(d.sections[0].foot![0], cOH), 1.5);
  assert.equal(cellVal(d.sections[0].foot![0][cCrew]), ""); // crew mingguan tidak dijumlah lintas minggu
});

test("32 jadwal alat: [500, 666,67, 166,67, 166,67] total 1500", () => {
  const d = G4["32"](ctxOf(proyek()));
  assert.deepEqual(d.blockers, []);
  const cV = colOf(d, "Alat");
  const exp = [500, 2000 / 3, 500 / 3, 500 / 3];
  d.sections[0].rows.forEach((r, w) => approx(numAt(r, cV), exp[w]));
  approx(numAt(d.sections[0].foot![0], cV), 1500);
});

test("33 rencana cash flow: planned cashFlow + kumulatif planned, footer = RAP 157500", () => {
  const d = G4["33"](ctxOf(proyek()));
  assert.deepEqual(d.blockers, []);
  const cM = colOf(d, "Minggu"), cP = colOf(d, "Rencana (planned)"), cK = colOf(d, "Kumulatif");
  const planExp = [52500, 70000, 17500, 17500];
  const cumExp = [52500, 122500, 140000, 157500];
  d.sections[0].rows.forEach((r, w) => {
    assert.equal(numAt(r, cM), w); approx(numAt(r, cP), planExp[w]); approx(numAt(r, cK), cumExp[w]);
  });
  approx(numAt(d.sections[0].foot![0], cP), 157500); approx(numAt(d.sections[0].foot![0], cK), 157500);
  assert.equal(d.terbilang, 157500);
});

// Tanpa AHSP sama sekali -> 30/31/32 blocker + held, bukan angka nol karangan
test("30/31/32 tanpa AHSP: blocker terisi dan section hanya catatan tertahan", () => {
  const p = proyek({ tanpaAhsp: true });
  for (const id of ["30", "31", "32"]) {
    const d = G4[id](ctxOf(p));
    assert.ok(d.blockers.length > 0 && d.blockers[0].includes("AHSP"), `${id} harus blocker AHSP`);
    assert.equal(d.sections.length, 1);
    assert.equal(d.sections[0].columns.length, 1);
    assert.match(String(cellVal(d.sections[0].rows[0][0]) ?? ""), /AHSP/);
  }
  // Jadwal/kurva/cashflow tidak terblokir oleh ketiadaan AHSP (inputnya jadwal, bukan analisa).
  for (const id of ["28", "29", "33"]) assert.deepEqual(G4[id](ctxOf(p)).blockers, [], `${id} tanpa blocker AHSP`);
});

// (d) Varian info.durasi = 0 (dan proyek utama memang tanpa dependensi): tanpa NaN, tanpa blocker tak relevan
test("(d) durasi info 0: horizon dari aktivitas terpanjang, bar/kurva/material tetap benar, tanpa NaN/blocker", () => {
  const ctx = ctxOf(proyek({ durasi: 0 }));
  const cAct = colOf(G4["28"](ctx), "Aktivitas");
  const bar = G4["28"](ctx);
  assert.deepEqual(bar.blockers, []);
  assert.equal(bar.sections[0].columns.length, 8);
  assert.deepEqual(rowBy(bar, cAct, "Aktivitas 2").slice(4).map((c) => cellVal(c)), ["", "█", "█", "█"]);
  const kurva = G4["29"](ctx);
  assert.equal(kurva.sections[0].rows.length, 5);
  approx(numAt(kurva.sections[0].rows[4], colOf(kurva, "Rencana (%")), 100);
  const mat = G4["30"](ctx);
  approx(numAt(mat.sections[0].foot![0], colOf(mat, "Material")), 6000);
  for (const id of ["27", "28", "29", "30", "31", "32", "33"]) {
    const d = G4[id](ctx);
    assert.deepEqual(d.blockers, [], `${id} durasi 0 tidak boleh blocker tak relevan`);
    assertNoNaN(d);
  }
});

// (d) Varian aktivitas durasi 0: terisi minggu mulai, sumber daya dibebankan penuh di sana, tanpa NaN
test("(d) aktivitas durasi 0: bar minggu mulai saja, material minggu 0 menampung penuh 4000", () => {
  const p = proyek({ sched: { sg1: { start: 0, dur: 0 }, sg2: { start: 1, dur: 3 } } });
  const ctx = ctxOf(p);
  const bar = G4["28"](ctx);
  const cAct = colOf(bar, "Aktivitas");
  assert.deepEqual(rowBy(bar, cAct, "Aktivitas 1").slice(4).map((c) => cellVal(c)), ["█", "", "", ""]);
  const mat = G4["30"](ctx);
  approx(numAt(mat.sections[0].rows[0], colOf(mat, "Material")), 4000);
  approx(numAt(mat.sections[0].foot![0], colOf(mat, "Material")), 6000);
  for (const id of ["28", "29", "30", "31", "32", "33"]) assertNoNaN(G4[id](ctx));
});

// Proyek kosong: input hilang ditahan, bukan templat berlabel
test("proyek tanpa pekerjaan/jadwal: 27–29 & 33 blocker + heldSection", () => {
  const p = proyek({ items: [], sched: {} });
  for (const id of ["27", "28", "29", "33"]) {
    const d = G4[id](ctxOf(p));
    assert.ok(d.blockers.length > 0, `${id} harus terblokir`);
    assert.equal(d.sections[0].columns.length, 1);
    assertNoNaN(d);
  }
  for (const id of ["30", "31", "32"]) assert.ok(G4[id](ctxOf(p)).blockers.length > 0, `${id} harus terblokir`);
});

// Tanpa aktivitas terjadwal tetapi AHSP ada (30): tetap hitung dari data apa adanya, mis. minggu 0 untuk durasi 4 terbagi linear
test("30 tanpa sched tetapi ada AHSP: tetap terhitung linear merata + tanpa blocker AHSP", () => {
  const p = proyek({ sched: {} });
  const d = G4["30"](ctxOf(p));
  assert.deepEqual(d.blockers, []);
  const cV = colOf(d, "Material");
  assert.equal(d.sections[0].rows.length, 4);
  approx(numAt(d.sections[0].foot![0], cV), 6000);
  d.sections[0].rows.forEach((r) => approx(numAt(r, cV), 1500));
  assert.ok(d.traces.some((t) => t.includes("linear merata")), "asumsi linear wajib di traces");
  assertNoNaN(d);
});
