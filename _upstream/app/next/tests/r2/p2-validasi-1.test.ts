import test from "node:test";
import assert from "node:assert/strict";
import { compute, summarize } from "@/domain/compute";
import { G1 } from "@/domain/reports/g1";
import { ctxOf60 } from "@/domain/reports";
import { emitReportXlsx } from "@/domain/reports/xlsxEmit";
import { cellVal, isFCell, type ReportCtx } from "@/domain/reports/contract";
import { buildNextComputeRequest } from "@/domain/nextRequest";
import { computeCanonical } from "@/domain/n3canonical";
import type { Project, WorkItem } from "@/domain/types";

const approx = (a: number, b: number, eps = 1e-9) =>
  assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const fcell = (c: unknown) => { assert.ok(isFCell(c as never), `bukan FCell ${JSON.stringify(c)}`); return c as { v: number | string; f?: string }; };
const legacyCtx = (p: Project): ReportCtx => ({ p, c: compute(p), sum: summarize(p), week: 0 });

// Fixture U08: overhead 5% + profit 10%, PPN 11%, satu bab + satu pekerjaan harga langsung 120.000.
function up08(): Project {
  return {
    id: "P-VALIDASI-U08", hasModel: false,
    info: { name: "Latihan Validasi", lokasi: "Uji", tahun: 2026, pemilik: "Uji", sumberHarga: "Survei uji", acuan: "AHSP uji", overhead: 5, profit: 10, ppn: 11, durasi: 1, minggu: 0, luas: 0, lantai: 1, rounding: 1000 },
    items: [
      { id: "g1", level: 0, type: "group", name: "BAB PERSIAPAN" },
      { id: "i1", level: 1, type: "item", name: "Pekerjaan langsung uji", unit: "ls", qty: 1, price: 120000 },
    ],
    notes: {}, sched: {}, prog: {}, act: {},
  };
}

test("validasi U08: 01/02 dari konteks produksi (ctxOf60) memakai angka kanonis 138000/153180/153000", () => {
  const p = up08();
  // Jalur legacy tanpa canon tetap seperti semula (karakterisasi akar selisih Rp19.980).
  const legacy = G1["01"](legacyCtx(p));
  assert.equal(cellVal(legacy.sections[0].rows[1][4]), 120000);

  const ctx = ctxOf60(p);
  const d1 = G1["01"](ctx);
  assert.deepEqual(d1.blockers, []);
  const sec = d1.sections[0];
  const item = sec.rows.find((r) => r[1] === "Pekerjaan langsung uji")!;
  assert.equal(cellVal(item[4]), 138000, "harga satuan langsung kanonis = dasar x1.15");
  assert.equal(fcell(item[5]).v, 138000);
  assert.equal(fcell(item[5]).f, "prod:3,4");
  const bab = sec.rows.find((r) => r[1] === "BAB PERSIAPAN")!;
  assert.equal(fcell(bab[5]).v, 138000, "subtotal bab = jumlah anak (U05, bukan 0)");
  const footVal = (label: string) => cellVal(sec.foot!.find((r) => String(r[0]).includes(label))![5]);
  assert.equal(footVal("Jumlah (sebelum pajak)"), 138000);
  assert.equal(footVal("Dasar pengenaan pajak"), 138000);
  assert.equal(footVal("PPN 11%"), 15180);
  assert.equal(footVal("Total akhir"), 153180);
  assert.equal(footVal("Dibulatkan"), 153000);
  assert.equal(footVal("Pembulatan (koreksi)"), -180);

  const d2 = G1["02"](ctx);
  const sec2 = d2.sections[0];
  assert.equal(cellVal(sec2.rows[0][2]), 138000);
  approx(Number(fcell(sec2.rows[0][3]).v), 100);
  const foot2 = (label: string) => cellVal(sec2.foot!.find((r) => String(r[0]).startsWith(label))![2]);
  assert.equal(foot2("A."), 138000);
  assert.equal(foot2("B."), 138000);
  assert.equal(foot2("C."), 15180);
  assert.equal(foot2("D."), 153180);
  assert.equal(foot2("E."), 153000);
});

// Fixture campuran: desimal, AHSP berpembagi, NONPPN, pin, dua bab.
function campuran(): Project {
  const p = up08();
  p.id = "P-VALIDASI-CAMPUR";
  p.info = { ...p.info, overhead: 5, profit: 10, ppn: 11, rounding: 1000 };
  p.customResources = [
    { id: "RM1", kind: "bahan", name: "Material uji", unit: "kg", price: 10000 },
    { id: "RPIN", kind: "bahan", name: "Material pin", unit: "kg", price: 9999 },
  ];
  p.customAhsp = [
    { code: "SYN-A", name: "Analisa berpembagi", unit: "m²", comps: [["RM1", 3, 2] as unknown as [string, number]] },
    { code: "SYN-PIN", name: "Analisa pin", unit: "kg", comps: [["RPIN", 1]] },
  ];
  p.snapshotProyek = {
    datasetId: "TEST", versiDatasetDipin: "TEST-1", priceBookId: "TEST", faktorSaatPin: 1,
    schemaVersion: "1", dikunciPada: "2026-01-01", hashSnapshot: "uji",
    hargaEfektif: [{ resourceId: "RPIN", datasetId: "TEST", versiDataset: "TEST-1", satuan: "kg", hargaDasarSaatPin: 33333, faktorSaatPin: 1, hargaEfektif: 33333, statusVerifikasiSaatPin: "uji" }],
  };
  p.items = [
    { id: "g1", level: 0, type: "group", name: "BAB I" },
    { id: "iA", level: 1, type: "item", name: "Langsung desimal", unit: "m²", qty: 2.5, price: 100000 },
    { id: "iB", level: 1, type: "item", name: "AHSP berpembagi", unit: "m²", qty: 4, ahsp: "SYN-A" },
    { id: "iC", level: 1, type: "item", name: "Non pajak", unit: "m²", qty: 1, price: 50000, source: "[NONPPN]" },
    { id: "g2", level: 0, type: "group", name: "BAB II" },
    { id: "iD", level: 1, type: "item", name: "Pin pekerjaan", unit: "kg", qty: 3, ahsp: "SYN-PIN" },
  ] as WorkItem[];
  return p;
}

test("validasi campuran: bab/desimal/pembagi/NONPPN/pin konsisten dengan DTO kanonis; volume manual utuh", () => {
  const p = campuran();
  const itemsBefore = structuredClone(p.items);
  const { request } = buildNextComputeRequest(p);
  const res = computeCanonical(request);
  if (!res.ok) throw new Error(res.error.message);
  const byId = new Map(res.rows.map((r) => [r.id, r]));
  const alloc = (id: string) => (byId.get(id)?.amount ?? 0) * (1 + ((p.info.overhead || 0) + (p.info.profit || 0)) / 100);

  const ctx = ctxOf60(p);
  const d1 = G1["01"](ctx);
  const sec = d1.sections[0];
  const rowOf = (name: string) => sec.rows.find((r) => r[1] === name)!;
  approx(Number(fcell(rowOf("Langsung desimal")[5]).v), alloc("iA"));
  approx(Number(fcell(rowOf("AHSP berpembagi")[5]).v), alloc("iB"));
  approx(Number(fcell(rowOf("BAB I")[5]).v), alloc("iA") + alloc("iB") + alloc("iC"));
  approx(Number(fcell(rowOf("BAB II")[5]).v), alloc("iD"));
  const footA = Number(cellVal(sec.foot!.find((r) => String(r[0]).includes("Jumlah (sebelum pajak)"))![5]));
  approx(footA, res.subtotal, 1e-9);
  const footX = Number(cellVal(sec.foot!.find((r) => String(r[0]).includes("NONPPN"))![5]));
  approx(footX, res.ppnExcluded, 1e-9);
  const footDpp = Number(cellVal(sec.foot!.find((r) => String(r[0]).includes("Dasar pengenaan"))![5]));
  approx(footDpp, res.taxBase, 1e-9);

  const d2 = G1["02"](ctx);
  const bab1 = Number(cellVal(d2.sections[0].rows[0][2]));
  approx(bab1, alloc("iA") + alloc("iB") + alloc("iC"));
  approx(Number(fcell(d2.sections[0].rows[0][3]).v), (bab1 / res.subtotal) * 100);

  // 13 Kertas kerja: dasar langsung kanonis (bukan price/(1+ohp)).
  const d13 = G1["13"](ctx);
  const sec13 = d13.sections[0];
  const rowA = sec13.rows.find((r) => r[2] === "Langsung desimal")!;
  assert.equal(cellVal(rowA[5]), 100000, "direct langsung = harga dasar kanonis");
  const totalDasar = Number(cellVal(sec13.foot!.find((r) => String(r[0]).includes("Total dasar"))![6]));
  approx(totalDasar, res.componentDirect, 1e-9);

  // Volume & isi pekerjaan tidak berubah oleh pembangunan laporan mana pun.
  assert.deepEqual(p.items, itemsBefore);
});

test("validasi U11 + 04: purpose bersih, jejak audit terpisah di akhir lembar, AHSP berpembagi kanonis", () => {
  const p = campuran();
  const ctx = ctxOf60(p);
  const d1 = G1["01"](ctx);
  assert.doesNotMatch(d1.purpose, /compute\(\)|summarize\(\)|ahspCalc/);
  assert.ok(d1.traces.length >= 3, "jejak audit tetap ada di doc");
  const xml = new TextDecoder().decode(emitReportXlsx(d1, p));
  const lampiran = xml.indexOf("Lampiran audit");
  assert.ok(lampiran > xml.indexOf("Jumlah (sebelum pajak)"), "jejak audit sesudah isi laporan");
  const computeIdx = xml.indexOf("compute()");
  assert.ok(computeIdx === -1 || computeIdx > lampiran, "istilah internal hanya di lampiran audit");

  const d4 = G1["04"](ctx);
  const secA = d4.sections.find((s) => s.title?.startsWith("SYN-A"))!;
  assert.ok(secA, JSON.stringify(d4.sections.map((s) => s.title)));
  const line = secA.rows.find((r) => r[0] === "RM1")!;
  assert.equal(cellVal(line[3]), 1.5, "koefisien tampil = 3/2 (pembagi kanonis)");
  assert.equal(cellVal(line[4]), 10000);
  assert.equal(fcell(line[5]).v, 15000);
  const tot = secA.rows.find((r) => String(r[1]).includes("Harga satuan pekerjaan"))!;
  assert.equal(fcell(tot[5]).v, 17250, "15000 direct + 15% markup proyek sekali");
});
