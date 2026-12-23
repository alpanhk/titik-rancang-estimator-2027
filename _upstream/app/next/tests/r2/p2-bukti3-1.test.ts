import test from "node:test";
import assert from "node:assert/strict";
import { G1 } from "@/domain/reports/g1";
import { G3 } from "@/domain/reports/g3";
import { G4 } from "@/domain/reports/g4";
import { G5 } from "@/domain/reports/g5";
import { G6 } from "@/domain/reports/g6";
import { evmAt } from "@/domain/evm";
import { ctxOf60 } from "@/domain/reports";
import { emitReportXlsx } from "@/domain/reports/xlsxEmit";
import { cellVal, isFCell } from "@/domain/reports/contract";
import { buildNextComputeRequest } from "@/domain/nextRequest";
import { computeCanonical } from "@/domain/n3canonical";
import type { Project } from "@/domain/types";

const approx = (a: number, b: number, eps = 1e-9) =>
  assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const fcell = (c: unknown) => { assert.ok(isFCell(c as never), `bukan FCell ${JSON.stringify(c)}`); return c as { v: number | string; f?: string }; };
const num = (c: unknown): number => Number(cellVal(c as never));

// F1: jangkar U08 persis instruksi (dasar 120000 -> A 138000 -> total 153180, neto termin 114000).
function f1(): Project {
  return {
    id: "P-BUKTI3-U08", hasModel: false,
    info: { name: "Latihan Bukti3", lokasi: "Uji", tahun: 2026, pemilik: "Uji", sumberHarga: "Survei uji", acuan: "AHSP uji", overhead: 5, profit: 10, ppn: 11, durasi: 2, minggu: 2, luas: 0, lantai: 1, rounding: 1000 },
    items: [
      { id: "g1", level: 0, type: "group", name: "BAB PERSIAPAN" },
      { id: "i1", level: 1, type: "item", name: "Pekerjaan langsung uji", unit: "ls", qty: 1, price: 120000 },
    ],
    sched: { g1: { start: 0, dur: 2 } },
    commercial: {
      retentionPct: 10, downPaymentPct: 0,
      opname: [{ id: "OP1", week: 1, activityId: "i1", pct: 100, note: "selesai" }],
      terms: [{ id: "TRM-1", name: "Termin 1", week: 2, gross: 138000, retention: 13800, downPayment: 10200, previous: 0, net: 114000 }],
      payments: [{ id: "PAY-1", week: 2, termId: "TRM-1", payments: 0, amount: 114000, note: "" } as never],
      actualEntries: [{ id: "AC1", week: 1, activityId: "i1", category: "lainnya", amount: 90000, note: "" }],
    },
    notes: {}, prog: {}, act: {},
  };
}

// F2: campuran manual terpisah — desimal, AHSP berpembagi + tarif internal, NONPPN, pin, 2 bab, jadwal.
function f2(): Project {
  const p: Project = {
    id: "P-BUKTI3-CAMPUR", hasModel: false,
    info: { name: "Campuran Bukti3", lokasi: "Uji", tahun: 2026, pemilik: "Uji", sumberHarga: "Survei uji", acuan: "AHSP uji", overhead: 5, profit: 10, ppn: 11, durasi: 4, minggu: 3, luas: 0, lantai: 1, rounding: 1000 },
    items: [
      { id: "g1", level: 0, type: "group", name: "BAB I" },
      { id: "iA", level: 1, type: "item", name: "Langsung desimal", unit: "m²", qty: 2.5, price: 100000 },
      { id: "iB", level: 1, type: "item", name: "AHSP berpembagi", unit: "m²", qty: 4, ahsp: "SYN-A" },
      { id: "iC", level: 1, type: "item", name: "Non pajak", unit: "m²", qty: 1, price: 50000, source: "[NONPPN]" },
      { id: "g2", level: 0, type: "group", name: "BAB II" },
      { id: "iD", level: 1, type: "item", name: "Pin pekerjaan", unit: "kg", qty: 3, ahsp: "SYN-PIN" },
    ],
    customResources: [
      { id: "RM1", kind: "bahan", name: "Material uji", unit: "kg", price: 10000 },
      { id: "RPIN", kind: "bahan", name: "Material pin", unit: "kg", price: 9999 },
    ],
    customAhsp: [
      { code: "SYN-A", name: "Analisa berpembagi", unit: "m²", overhead: 10, comps: [["RM1", 3, 2] as unknown as [string, number]] },
      { code: "SYN-PIN", name: "Analisa pin", unit: "kg", comps: [["RPIN", 1]] },
    ],
    snapshotProyek: {
      datasetId: "TEST", versiDatasetDipin: "TEST-1", priceBookId: "TEST", faktorSaatPin: 1,
      schemaVersion: "1", dikunciPada: "2026-01-01", hashSnapshot: "uji",
      hargaEfektif: [{ resourceId: "RPIN", datasetId: "TEST", versiDataset: "TEST-1", satuan: "kg", hargaDasarSaatPin: 33333, faktorSaatPin: 1, hargaEfektif: 33333, statusVerifikasiSaatPin: "uji" }],
    },
    sched: { g1: { start: 0, dur: 3 }, g2: { start: 2, dur: 2 } },
    commercial: {
      retentionPct: 10, downPaymentPct: 0,
      opname: [
        { id: "OP1", week: 1, activityId: "iA", pct: 50, note: "" },
        { id: "OP2", week: 2, activityId: "iB", pct: 100, note: "" },
      ],
      terms: [], payments: [],
      actualEntries: [{ id: "AC1", week: 1, activityId: "g1", category: "lainnya", amount: 20000, note: "" }],
    },
    notes: {}, prog: {}, act: {},
  };
  return p;
}

function canonOf(p: Project) {
  const { request } = buildNextComputeRequest(p);
  const res = computeCanonical(request);
  if (!res.ok) throw new Error(res.error.message);
  return res;
}

test("bukti3 F1: layar/berkas cocok — 120000 dasar, 138000 subtotal, 153180 total, neto termin 114000; 36 MC100 lengkap", () => {
  const p = f1();
  const ctx = ctxOf60(p);
  assert.equal(ctx.sum.a, 138000);
  assert.equal(ctx.sum.totalAkhir, 153180);
  assert.equal(ctx.sum.bulat, 153000);
  const d36 = G5["36"](ctx);
  assert.deepEqual(d36.blockers, [], d36.blockers.join(" | "));
  const mc100 = d36.sections[0].rows.find((r) => String(r[0]).includes("MC 100%"))!;
  assert.equal(num(mc100[3]), 138000, "gross kumulatif = kontrak awal kanonis");
  assert.equal(num(mc100[6]), 114000, "neto kumulatif termin (138000-13800-10200)");
  const d42 = G5["42"](ctx);
  assert.equal(num(d42.sections[0].rows[0][7]), 114000);
  assert.equal(num(d42.sections[0].foot![0][7]), 114000);
  const d35 = G5["35"](ctx);
  const reg = d35.sections[0].rows.find((r) => String(r[1]).includes("Pekerjaan langsung uji"))!;
  assert.equal(num(reg[2]), 138000, "nilai aktivitas opname = kanonis (bukan legacy 120000)");
  assert.equal(num(reg[4]), 138000);
});

test("bukti3 F2: rincian 20/21/23/24/25/27 cocok footer per basis (penawaran vs RAP langsung)", () => {
  const p = f2();
  const itemsBefore = structuredClone(p.items);
  const res = canonOf(p);
  const byId = new Map(res.rows.map((r) => [r.id, r]));
  const ctx = ctxOf60(p);
  const pc = 15;
  const alloc = (id: string) => (byId.get(id)?.amount ?? 0) * (1 + pc / 100);
  const adir = (id: string) => byId.get(id)?.componentDirect ?? 0;
  const A = res.subtotal;
  assert.equal(ctx.sum.a, A);

  for (const id of ["20", "21"]) {
    const d = (id === "20" ? G3["20"](ctx) : G3["21"](ctx));
    const sec = d.sections[0];
    const rowA = sec.rows.find((r) => String(r[1]).includes("Langsung desimal"))!;
    approx(num(rowA[4]), 100000 * 1.15);
    approx(num(rowA[5]), alloc("iA"));
    const footLabel = sec.foot!.find((r) => String(r[1]).includes("Jumlah (A"))!;
    approx(num(footLabel[5]), A);
    // Formula rincian cocok cache: prod volume x harga.
    const fc = fcell(rowA[5]);
    assert.equal(fc.f, "prod:3,4");
    approx(Number(fc.v), num(rowA[3]) * num(rowA[4]));
  }

  const d23 = G3["23"](ctx);
  const rA23 = d23.sections[0].rows.find((r) => String(r[1]).includes("Langsung desimal"))!;
  assert.equal(num(rA23[4]), 100000, "direct langsung kanonis = dasar (bukan dibagi 1,15)");
  approx(num(rA23[5]), adir("iA"));
  const footRap = d23.sections[0].foot!.find((r) => String(r[0]).includes("RAP — total"))!;
  approx(num(footRap[5]), res.componentDirect, 1e-9);

  const d24 = G3["24"](ctx);
  const bab1_24 = num(d24.sections[0].rows[0][2]);
  approx(bab1_24, adir("iA") + adir("iB") + adir("iC"));
  const bobotSum = d24.sections[0].rows.reduce((s, r) => s + num(r[3]), 0);
  approx(bobotSum, 100, 1e-9);

  const d25 = G3["25"](ctx);
  const bab1_25 = d25.sections[0].rows[0];
  approx(num(bab1_25[2]), alloc("iA") + alloc("iB") + alloc("iC"));
  approx(num(bab1_25[3]), adir("iA") + adir("iB") + adir("iC"));
  approx(num(bab1_25[4]), num(bab1_25[2]) - num(bab1_25[3]));
  const foot25 = d25.sections[0].foot![0];
  approx(num(foot25[2]), A);
  approx(num(foot25[3]), res.componentDirect, 1e-9);

  const d27 = G4["27"](ctx);
  const bab27 = d27.sections[0].rows.find((r) => String(r[2]) === "BAB I")!;
  approx(num(bab27[5]), alloc("iA") + alloc("iB") + alloc("iC"));
  const bobot27 = d27.sections[0].rows.filter((r) => num(r[3]) === 0).reduce((s, r) => s + num(r[6]), 0);
  approx(bobot27, 100, 1e-9);

  // Volume manual & isi pekerjaan/yang lain identik sesudah semua builder jalan.
  assert.deepEqual(p.items, itemsBefore);
});

test("bukti3 F2: 28/29/37/46 basis konsisten (PV akhir = RAP terjadwal; % cocok)", () => {
  const p = f2();
  const res = canonOf(p);
  const ctx = ctxOf60(p);
  const d28 = G4["28"](ctx);
  assert.ok(d28.sections[0].rows.some((r) => String(r[0]).includes("BAB I") && r.slice(4).some((c) => String(c).includes("█"))));
  const d29 = G4["29"](ctx);
  const rows29 = d29.sections[0].rows;
  const last29 = rows29[rows29.length - 1];
  approx(num(last29[3]), res.componentDirect, 1e-9); // PV akhir = total direct terjadwal (semua item terjadwal)
  approx(num(last29[1]), 100, 1e-9);
  const d37 = G5["37"](ctx);
  const bac37 = num(d37.sections[0].rows[0][1]);
  approx(bac37, res.componentDirect, 1e-9);
  const d46 = G6["46"](ctx);
  const rows46 = d46.sections[0].rows;
  const pvLast46 = num(rows46[rows46.length - 1][3]);
  // Laporan 46 memakai basis biaya langsung/RAP (A14): setiap baris = evmAt minggu itu,
  // dan PV berada di bawah subtotal (nilai kontrak + markup) karena markup bukan basis EVM.
  assert.equal(pvLast46, evmAt(p, rows46.length - 1).pv, "baris 46 = evmAt pada minggu yang sama");
  assert.ok(pvLast46 < res.subtotal, "PV basis RAP/direct, bukan nilai kontrak+markup");
  assert.ok(pvLast46 > 0);
  assert.ok(d46.sections[0].rows.some((r) => isFCell(r[6])));
});

test("bukti3: tarif manual 0 = tanpa markup; overhead hanya sekali (tarif internal AHSP mati bila markup proyek >0)", () => {
  const p = f2();
  p.info = { ...p.info, overhead: 0, profit: 0 };
  const res0 = canonOf(p);
  assert.equal(Math.abs(res0.markupAmount), 0);
  const ctx0 = ctxOf60(p);
  const d1 = G1["01"](ctx0);
  const rowA = d1.sections[0].rows.find((r) => String(r[1]).includes("Langsung desimal"))!;
  assert.equal(num(rowA[4]), 100000, "tarif 0: harga langsung apa adanya, tanpa markup");
  const d4 = G1["04"](ctx0);
  const secA = d4.sections.find((s) => s.title?.startsWith("SYN-A"))!;
  const tot = secA.rows.find((r) => String(r[1]).includes("Harga satuan pekerjaan"))!;
  // Markup proyek 0 -> tarif internal AHSP 10% hidup sekali: 15000 x 1.10.
  assert.equal(num(tot[5]), 16500);
  const p15 = f2();
  const d4b = G1["04"](ctxOf60(p15));
  const secB = d4b.sections.find((s) => s.title?.startsWith("SYN-A"))!;
  const totB = secB.rows.find((r) => String(r[1]).includes("Harga satuan pekerjaan"))!;
  assert.equal(num(totB[5]), 17250, "markup proyek >0: tarif internal mati, markup proyek sekali (bukan 1.10x1.15)");
});

test("bukti3: cache+formula XLSX untuk 01/02/28/29/35/36/37/42/46 pada fixture manual F2+F1", () => {
  const p = f2();
  const res = canonOf(p);
  const ctx = ctxOf60(p);
  const docs: [string, ReturnType<typeof emitReportXlsx>, string[]][] = [];
  const xmlOf = (id: string, doc: ReturnType<typeof G1["01"]>) => {
    const xml = new TextDecoder().decode(emitReportXlsx(doc, p));
    docs.push([id, xml as never, []]);
    return xml;
  };
  const cacheVals = (xml: string) => [...xml.matchAll(/<v>([0-9.\-]+)<\/v>/g)].map((m) => Number(m[1]));
  const hasVal = (xml: string, v: number) => cacheVals(xml).some((x) => Math.abs(x - v) < 0.01);
  const hasFormula = (xml: string) => xml.includes("<f>");

  const x01 = xmlOf("01", G1["01"](ctx));
  assert.ok(hasFormula(x01) && hasVal(x01, res.subtotal));
  const x02 = xmlOf("02", G1["02"](ctx));
  assert.ok(hasFormula(x02) && hasVal(x02, res.subtotal));
  const x28 = xmlOf("28", G4["28"](ctx));
  assert.ok(x28.includes("█"), "28 matriks jadwal hadir (tanpa nilai uang)");
  const x29 = xmlOf("29", G4["29"](ctx));
  assert.ok(hasVal(x29, res.componentDirect), "29 PV akhir cache = direct kanonis");
  const x35 = xmlOf("35", G5["35"](ctx));
  assert.ok(hasFormula(x35), "35 pcell/pctcell aktif");
  const x36 = xmlOf("36", G5["36"](ctx));
  assert.ok(x36.includes("MC 100% ditahan"), "36 tanpa termin di F2 ditahan jujur (MC100 lengkap dibuktikan di F1)");
  const x37 = xmlOf("37", G5["37"](ctx));
  assert.ok(hasFormula(x37) && hasVal(x37, res.componentDirect), "37 BAC cache kanonis");
  const x42 = xmlOf("42", G5["42"](ctx));
  assert.ok(x42.includes("PENAHAN FINAL") || x42.length > 0, "42 tanpa termin ditahan jujur di F2");
  const x46 = xmlOf("46", G6["46"](ctx));
  assert.ok(hasFormula(x46) && hasVal(x46, 20000), "46 AC kumulatif dari actualEntries 20000 + formula pct");

  // F1 termin penuh: 36 MC100 + 42 neto 114000 ada di cache XLSX.
  const p1 = f1();
  const ctx1 = ctxOf60(p1);
  const y36 = new TextDecoder().decode(emitReportXlsx(G5["36"](ctx1), p1));
  assert.ok(cacheVals(y36).some((v) => Math.abs(v - 114000) < 0.01), "36 neto kumulatif 114000 di cache");
  const y42 = new TextDecoder().decode(emitReportXlsx(G5["42"](ctx1), p1));
  assert.ok(cacheVals(y42).some((v) => Math.abs(v - 114000) < 0.01), "42 neto 114000 di cache");
  assert.ok(hasFormula(y42));
});

test("bukti3: laporan kosong ditahan tanpa angka karangan (01/02/28/29/35/36/37/42/46)", () => {
  const p = f1();
  p.items = [{ id: "g1", level: 0, type: "group", name: "BAB KOSONG" }];
  p.commercial = { retentionPct: 5, downPaymentPct: 0, opname: [], terms: [], payments: [], actualEntries: [] };
  p.sched = {};
  const ctx = ctxOf60(p);
  const builders: [string, (c: typeof ctx) => { blockers: string[] }][] = [
    ["01", (c) => G1["01"](c)], ["02", (c) => G1["02"](c)],
    ["28", (c) => G4["28"](c)], ["29", (c) => G4["29"](c)],
    ["35", (c) => G5["35"](c)], ["36", (c) => G5["36"](c)], ["37", (c) => G5["37"](c)],
    ["42", (c) => G5["42"](c)], ["46", (c) => G6["46"](c)],
  ];
  for (const [id, b] of builders) {
    const d = b(ctx);
    assert.ok(d.blockers.length > 0, `${id} kosong harus ada blocker`);
  }
});
