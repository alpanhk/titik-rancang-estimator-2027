// Uji domain nyata (node:test) — menggantikan 14+ uji Arena yang hilang: rumus, volume, AHSP, rekap/PPN,
// BBS, CPM, EVM/opname/termin, BIM/QTO, dan validasi audit API lokal. Jalankan: npm run test:domain
import assert from "node:assert/strict";
import { test } from "node:test";
import { GET, POST } from "@/app/api/audit/route";
import { terbilang } from "@/core/format";
import {
  MODEL,
  diffModel,
  elementSignature,
  matchEls,
  measureEl,
  parseIfcStep,
  simulatedRevision,
  validateConnector,
  volRowsFor,
} from "@/domain/bim";
import * as CM from "@/domain/compute";
import { ahspCalc, compute, resourceNeeds, roman, summarize } from "@/domain/compute";
import { evalFormula, parseNumeric } from "@/domain/formula";
import {
  barWeightPerM,
  bbsWeight,
  criticalPath,
  cumulativeOpname,
  earnedValue,
  makeTerm,
} from "@/domain/integration";
import type { Project, ProjectInfo, WorkItem } from "@/domain/types";
import { volSum } from "@/domain/volume";
import { getProject, mutate, projectStore, redo, undo } from "@/state/project";

const approx = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);

function makeProject(items: WorkItem[], info: Partial<ProjectInfo> = {}, extra: Partial<Project> = {}): Project {
  return {
    id: "P-UJI",
    info: {
      name: "Proyek Uji", lokasi: "", tahun: 2026, pemilik: "", sumberHarga: "", acuan: "",
      overhead: 0, profit: 0, ppn: 0, durasi: 10, minggu: 0, luas: 0, lantai: 1, ...info,
    },
    items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false, ...extra,
  };
}
const it = (partial: Partial<WorkItem> & Pick<WorkItem, "id" | "type" | "name">): WorkItem => ({ level: 0, ...partial });

// 1–2. Parser angka Indonesia & rumus aman
test("parseNumeric membaca format Indonesia 1.250,50 dan 12,5", () => {
  assert.equal(parseNumeric("1.250,50").value, 1250.5);
  assert.equal(parseNumeric("12,5").value, 12.5);
  assert.equal(parseNumeric("bukan-angka").ok, false);
});

test("evalFormula mengevaluasi =2*3,5+1 dan kurung", () => {
  assert.equal(evalFormula("=2*3,5+1").value, 8);
  assert.equal(evalFormula("=(2+3)*4").value, 20);
  assert.equal(evalFormula("=10%*200").value, 20);
});

// 3–4. Galat rumus tidak pernah menjadi 0 diam-diam
test("evalFormula menolak bagi-nol dan kurung tidak seimbang", () => {
  const dz = evalFormula("=1/0");
  assert.equal(dz.ok, false);
  assert.equal(dz.error, "nol");
  assert.equal(evalFormula("=(2+3").error, "kurung");
  assert.equal(evalFormula("=2+*3").ok, false);
  assert.equal(evalFormula("=__proto__").ok, false);
});

// 5–6. Rumus volume (B02)
test("volume plt: 2 × 3 × 2 × 0,5 = 6 m³", () => {
  assert.equal(volSum([{ id: "v1", ket: "cor", kind: "plt", n: 2, p: 3, l: 2, t: 0.5 }]), 6);
});

test("volume trapesium: 1 × 10 × ((2+4)/2) × 1,5 = 45 m³", () => {
  assert.equal(volSum([{ id: "v1", ket: "galian", kind: "trap", n: 1, p: 10, l: 2, l2: 4, t: 1.5 }]), 45);
});

// 7. Contoh ARENA (PUTARAN-1): 2,5 m² × Rp120.000 = Rp300.000, PPN 11%
test("harga langsung B04: 2,5 × 120.000 = 300.000 sebelum pajak; total akhir 333.000", () => {
  const p = makeProject(
    [it({ id: "i1", type: "item", name: "Pekerjaan uji", unit: "m²", qty: 2.5, price: 120000 })],
    { ppn: 11 },
  );
  const c = compute(p);
  assert.equal(c.total, 300000);
  const s = summarize(p);
  assert.equal(s.a, 300000);
  assert.equal(s.pajak, 33000);
  assert.equal(s.totalAkhir, 333000);
  assert.equal(s.bulat, 333000);
});

// 8. Agregat kelompok B09 + nomor struktur
test("subtotal kelompok = agregat anak (B09), nomor I·1/I·2", () => {
  const p = makeProject([
    it({ id: "g1", type: "group", name: "BAB I" }),
    it({ id: "i1", type: "item", level: 1, name: "A", unit: "m²", qty: 2, price: 50000 }),
    it({ id: "i2", type: "item", level: 1, name: "B", unit: "m²", qty: 1, price: 30000 }),
  ]);
  const c = compute(p);
  assert.equal(c.byId.get("g1")?.total, 130000);
  assert.equal(c.byId.get("g1")?.nItems, 2);
  assert.equal(c.byId.get("i1")?.path, "I·1");
  assert.equal(c.byId.get("i2")?.path, "I·2");
  assert.equal(c.total, 130000);
});

// 9–11. Mesin AHSP: komponen × harga dasar (B05), override, buku harga
test("AHSP uji TST.01: 1 × T01 Rp1.000.000 + OHP 10% = Rp1.100.000", () => {
  const c = ahspCalc("TST.01", 10);
  assert.ok(c);
  assert.equal(c.direct, 1000000);
  assert.equal(c.ohp, 100000);
  assert.equal(c.total, 1100000);
  assert.equal(c.lines[0].r.id, "T01");
});

test("override harga proyek mengubah harga efektif tanpa mengubah master", () => {
  const ov = ahspCalc("TST.01", 0, { T01: 500000 });
  assert.ok(ov);
  assert.equal(ov.direct, 500000);
  assert.equal(ov.lines[0].overridden, true);
  assert.equal(ahspCalc("TST.01", 0)?.direct, 1000000);
});

test("buku harga JKT-2026-S2 (faktor 1,13) memengaruhi harga efektif", () => {
  const p = makeProject([], { priceBookId: "JKT-2026-S2" });
  const c = ahspCalc("TST.01", 0, undefined, p);
  assert.ok(c);
  approx(c.direct, 1130000);
});

// 12–13. Rekap: NONPPN & pembulatan (B10)
test("item NONPPN dikeluarkan dari DPP PPN", () => {
  const p = makeProject(
    [
      it({ id: "i1", type: "item", name: "Kena PPN", unit: "unit", qty: 1, price: 100000 }),
      it({ id: "i2", type: "item", name: "Bebas NONPPN", unit: "unit", qty: 1, price: 100000 }),
    ],
    { ppn: 11 },
  );
  const s = summarize(p);
  assert.equal(s.x, 100000);
  assert.equal(s.dpp, 100000);
  assert.equal(s.pajak, 11000);
  assert.equal(s.totalAkhir, 211000);
  assert.equal(s.nonTaxItems, 1);
});

test("pembulatan ke bawah kelipatan Rp1.000 ditampilkan sebagai koreksi", () => {
  const p = makeProject([it({ id: "i1", type: "item", name: "A", unit: "unit", qty: 1, price: 100500 })]);
  const s = summarize(p);
  assert.equal(s.totalAkhir, 100500);
  assert.equal(s.bulat, 100000);
  assert.equal(s.pembulatan, -500);
});

// 14. Kebutuhan sumber daya = volume × koefisien AHSP
test("resourceNeeds: volume 3 × koefisien TST.01 (1) = 3 unit T01 senilai Rp3.000.000", () => {
  const p = makeProject([it({ id: "i1", type: "item", name: "Uji", unit: "unit", ahsp: "TST.01", qty: 3 })]);
  const needs = resourceNeeds(p);
  assert.equal(needs.length, 1);
  assert.equal(needs[0].r.id, "T01");
  assert.equal(needs[0].qty, 3);
  assert.equal(needs[0].amount, 3000000);
});

// 15. BBS: berat 0,006165·d² per meter
test("BBS: Ø10 = 0,6165 kg/m; baris 165 cm × 4 = 406,89 kg", () => {
  approx(barWeightPerM(10), 0.6165);
  const w = bbsWeight({ id: "b1", itemId: "i1", mark: "K1", diameter: 10, shape: "L", a: 120, b: 30, c: 0, hook: 15, lap: 0, qty: 4 });
  approx(w, 406.89, 1e-9);
});

// 16. CPM FS: jalur kritis lewat dependensi
test("CPM FS g1→g2: g2 mulai minggu 2, selesai minggu 5, keduanya kritis", () => {
  const p = makeProject(
    [
      it({ id: "g1", type: "group", name: "Aktivitas 1" }),
      it({ id: "i1", type: "item", level: 1, name: "A", unit: "unit", qty: 1, price: 100000 }),
      it({ id: "g2", type: "group", name: "Aktivitas 2" }),
      it({ id: "i2", type: "item", level: 1, name: "B", unit: "unit", qty: 1, price: 300000 }),
    ],
    { durasi: 5 },
    {
      sched: { g1: { start: 0, dur: 2 }, g2: { start: 0, dur: 3 } },
      schedule: { dependencies: [{ id: "d1", from: "g1", to: "g2", type: "FS", lag: 0 }] },
    },
  );
  const r = criticalPath(p);
  assert.deepEqual(r.errors, []);
  assert.equal(r.finish, 5);
  assert.equal(r.nodes.get("g2")?.es, 2);
  assert.equal(r.nodes.get("g2")?.ef, 5);
  assert.deepEqual([...r.critical].sort(), ["g1", "g2"]);
});

// 17. EVM berbasis RAP
test("EVM: PV 400rb, EV 100rb, AC 80rb → CPI 1,25, SPI 0,25, EAC 320rb", () => {
  const p = makeProject(
    [
      it({ id: "g1", type: "group", name: "Aktivitas 1" }),
      it({ id: "i1", type: "item", level: 1, name: "A", unit: "unit", qty: 1, price: 100000 }),
      it({ id: "g2", type: "group", name: "Aktivitas 2" }),
      it({ id: "i2", type: "item", level: 1, name: "B", unit: "unit", qty: 1, price: 300000 }),
    ],
    { durasi: 10, minggu: 4 },
    {
      sched: { g1: { start: 0, dur: 2 }, g2: { start: 0, dur: 3 } },
      prog: { g1: 100 },
      act: { g1: 80000 },
    },
  );
  const e = earnedValue(p);
  assert.equal(e.rap, 400000);
  approx(e.pv, 400000);
  approx(e.ev, 100000);
  approx(e.ac, 80000);
  approx(e.cpi, 1.25);
  approx(e.spi, 0.25);
  approx(e.eac, 320000);
});

// 18. Opname → termin dengan retensi
test("opname 50% g1 (Rp100rb) → termin bruto 50rb, retensi 5% 2.500, neto 47.500", () => {
  const p = makeProject(
    [
      it({ id: "g1", type: "group", name: "Aktivitas 1" }),
      it({ id: "i1", type: "item", level: 1, name: "A", unit: "unit", qty: 1, price: 100000 }),
    ],
    {},
    {
      sched: { g1: { start: 0, dur: 2 } },
      commercial: { retentionPct: 5, downPaymentPct: 0, opname: [{ id: "o1", week: 1, activityId: "g1", pct: 50, note: "" }] },
    },
  );
  assert.equal(cumulativeOpname(p, 1), 50000);
  const t = makeTerm(p, "Term 1", 1);
  assert.equal(t.gross, 50000);
  assert.equal(t.retention, 2500);
  assert.equal(t.net, 47500);
});

// 19. BIM QTO: pencocokan, pengukuran, baris volume
test("BIM: 20 footplat; beton kolom = H×b×h; QTO pondasi = 20,48 m³", () => {
  assert.equal(matchEls({ cat: "Pondasi" }).length, 20);
  const kol = MODEL.find((e) => e.cat === "Kolom");
  assert.ok(kol);
  approx(measureEl(kol, "beton"), kol.h * kol.b * kol.len);
  const rows = volRowsFor({ cat: "Pondasi" }, "beton", "q");
  approx(volSum(rows), 20.48);
});

// 20. BIM snapshot diff + validasi konektor + IFC STEP metadata
test("diffModel mengenali revisi B1; validateConnector & parseIfcStep bekerja", () => {
  const before: Record<string, string> = {};
  for (const e of MODEL) before[String(e.id)] = elementSignature(e);
  const changes = diffModel(before, simulatedRevision(2));
  assert.equal(changes.length, 48); // 16 balok B1 per lantai × 3 lantai (selaras skenario P4 PUTARAN-6)
  assert.ok(changes.every((c) => c.kind === "berubah"));
  const el = { cat: "Balok", type: "B1", level: "L2", mark: "B1", x: 0, y: 0, z: 0, dx: 1, dy: 1, dz: 1, b: 1, h: 1, len: 1 };
  assert.ok(Array.isArray(validateConnector([{ id: 1, ...el }])));
  assert.match(String(validateConnector([{ id: 1, ...el }, { id: 1, ...el }])), /ganda/);
  const ifc = parseIfcStep("#1=IFCCOLUMN('x','K-1');#2=IFCWALL('y','D-1');#3=IFCDOOR('z','P-1');");
  assert.equal(ifc.length, 3);
  assert.equal(ifc[0].name, "K-1");
});

// 21. Utilitas format/numbering
test("roman & terbilang bahasa Indonesia", () => {
  assert.equal(roman(4), "IV");
  assert.equal(roman(12), "XII");
  assert.equal(terbilang(1500), "seribu lima ratus rupiah");
  assert.equal(terbilang(0), "nol rupiah");
});

// 22–25. Audit API lokal: validasi & perhitungan server
const auditReq = (body: string, ct = "application/json") =>
  new Request("http://localhost/api/audit", { method: "POST", headers: { "content-type": ct }, body });
const samplePayload = JSON.stringify({
  id: "P-AUDIT",
  info: { name: "Uji", overhead: 0, profit: 0, ppn: 11, durasi: 10, minggu: 0, tahun: 2026 },
  items: [{ id: "i1", level: 0, type: "item", name: "Pekerjaan uji", unit: "m²", qty: 2.5, price: 120000 }],
});

test("audit POST valid mengembalikan ringkasan RAB yang sama dengan domain", async () => {
  const res = await POST(auditReq(samplePayload));
  assert.equal(res.status, 200);
  const j = (await res.json()) as { ok: boolean; summary: { a: number; totalAkhir: number }; itemCount: number };
  assert.equal(j.ok, true);
  assert.equal(j.summary.a, 300000);
  assert.equal(j.summary.totalAkhir, 333000);
  assert.equal(j.itemCount, 1);
});

test("audit POST menolak struktur tidak valid, kunci berbahaya, dan id ganda", async () => {
  const bad1 = await POST(auditReq(JSON.stringify({ id: "P", info: { name: "x" } })));
  assert.equal(bad1.status, 400);
  const bad2 = await POST(
    auditReq('{"id":"P","info":{},"items":[{"id":"i1","level":0,"type":"item","name":"x","__proto__":1}]}'),
  );
  assert.equal(bad2.status, 400);
  const bad3 = await POST(
    auditReq(
      JSON.stringify({
        id: "P",
        info: {},
        items: [
          { id: "i1", level: 0, type: "item", name: "a" },
          { id: "i1", level: 0, type: "item", name: "b" },
        ],
      }),
    ),
  );
  assert.equal(bad3.status, 400);
});

test("audit menolak Content-Type non-JSON (415) dan body berlebih (413)", async () => {
  assert.equal((await POST(auditReq("{}", "text/plain"))).status, 415);
  assert.equal((await POST(auditReq("x".repeat(8 * 1024 * 1024 + 1)))).status, 413);
});

test("audit GET loopback mengembalikan deskriptor layanan; JSON rusak → 400", async () => {
  const g = GET(new Request("http://localhost/api/audit"));
  assert.equal(g.status, 200);
  const j = (await g.json()) as { ok: boolean; service: string; limits: { maxItems: number } };
  assert.equal(j.ok, true);
  assert.equal(j.service, "estimator-audit");
  assert.ok(j.limits.maxItems > 0);
  assert.equal((await POST(auditReq("{bukan json"))).status, 400);
});

// ---- Tahap 1 roadmap (2026-12-16): proteksi biaya — AHSP kosong/komponen hilang/harga nol/koefisien nol,
// harga langsung sah, gerbang keluaran final, dan undo hapus komponen terakhir. Ditulis SEBELUM perbaikan
// compute.ts (bukti merah direkam di Core.md). API gerbang final diakses lewat namespace agar kegagalan
// pra-perbaikan berupa asersi per kasus, bukan galat bundel.
const errOf = (p: Project, itemId: string) => compute(p).byId.get(itemId)?.issues.filter((i) => i.sev === "error") ?? [];
const gate = CM as unknown as {
  blockingIssues?: (p: Project) => { id: string; msg: string }[];
  canFinalize?: (p: Project) => boolean;
  finalBlockMessage?: (p: Project) => string | null;
};

test("proteksi-1: AHSP kosong menghasilkan galat pada baris (bukan Rp0 diam-diam)", () => {
  const p = makeProject(
    [it({ id: "i1", type: "item", name: "Pekerjaan AHSP kosong", unit: "m²", ahsp: "KOS.01", qty: 2 })],
    {},
    { customAhsp: [{ code: "KOS.01", name: "AHSP kosong", unit: "m²", comps: [] }] },
  );
  const errs = errOf(p, "i1");
  assert.ok(errs.length > 0, "AHSP kosong harus menjadi galat");
  assert.match(errs.map((e) => e.msg).join("; "), /KOS\.01/);
  const calc = ahspCalc("KOS.01", 0, undefined, p) as unknown as { empty?: boolean };
  assert.equal(calc?.empty, true);
});

test("proteksi-1: komponen AHSP hilang ditandai galat beserta ID komponen", () => {
  const p = makeProject(
    [it({ id: "i1", type: "item", name: "Komponen hilang", unit: "unit", ahsp: "HIL.01", qty: 1 })],
    {},
    { customAhsp: [{ code: "HIL.01", name: "Sebagian hilang", unit: "unit", comps: [["HILANG01", 1], ["T01", 1]] }] },
  );
  const errs = errOf(p, "i1");
  assert.ok(errs.some((e) => e.msg.includes("HILANG01")), `galat harus menyebut HILANG01: ${JSON.stringify(errs)}`);
  const calc = ahspCalc("HIL.01", 0, undefined, p) as unknown as { missing?: string[] };
  assert.deepEqual(calc?.missing, ["HILANG01"]);
});

test("proteksi-1: harga langsung nol/negatif tetap galat", () => {
  for (const price of [0, -5000]) {
    const p = makeProject([it({ id: "i1", type: "item", name: "Harga nol", unit: "unit", qty: 1, price })]);
    assert.ok(errOf(p, "i1").length > 0, `harga langsung ${price} harus galat`);
  }
});

test("proteksi-1: harga komponen nol (sumber daya proyek) menjadi galat ber-ID", () => {
  const p = makeProject(
    [it({ id: "i1", type: "item", name: "Harga komponen nol", unit: "kg", ahsp: "NOL.01", qty: 3 })],
    {},
    {
      customResources: [{ id: "NOL01", kind: "bahan", name: "Bahan harga nol", unit: "kg", price: 0 }],
      customAhsp: [{ code: "NOL.01", name: "Komponen nol", unit: "kg", comps: [["NOL01", 2]] }],
    },
  );
  const errs = errOf(p, "i1");
  assert.ok(errs.some((e) => e.msg.includes("NOL01")), `galat harus menyebut NOL01: ${JSON.stringify(errs)}`);
  const calc = ahspCalc("NOL.01", 0, undefined, p) as unknown as { badPrice?: string[] };
  assert.deepEqual(calc?.badPrice, ["NOL01"]);
});

test("proteksi-1: harga komponen nol lewat override proyek menjadi galat ber-ID", () => {
  const p = makeProject([it({ id: "i1", type: "item", name: "Override nol", unit: "unit", ahsp: "TST.01", qty: 1 })], {}, { priceOv: { T01: 0 } });
  const errs = errOf(p, "i1");
  assert.ok(errs.some((e) => e.msg.includes("T01")), `galat harus menyebut T01: ${JSON.stringify(errs)}`);
});

test("proteksi-1: koefisien seluruhnya nol menjadi galat ber-ID komponen", () => {
  const p = makeProject(
    [it({ id: "i1", type: "item", name: "Koefisien nol", unit: "unit", ahsp: "KZN.01", qty: 1 })],
    {},
    { customAhsp: [{ code: "KZN.01", name: "Koefisien nol", unit: "unit", comps: [["T01", 0], ["L01", 0]] }] },
  );
  const errs = errOf(p, "i1");
  assert.ok(errs.length > 0, "semua koefisien nol harus galat");
  assert.match(errs.map((e) => e.msg).join("; "), /T01/);
});

test("proteksi-1: koefisien negatif/tidak sah menjadi galat ber-ID komponen", () => {
  const p = makeProject(
    [it({ id: "i1", type: "item", name: "Koefisien negatif", unit: "unit", ahsp: "KNG.01", qty: 1 })],
    {},
    { customAhsp: [{ code: "KNG.01", name: "Koefisien negatif", unit: "unit", comps: [["T01", -1], ["L01", 1]] }] },
  );
  const errs = errOf(p, "i1");
  assert.ok(errs.some((e) => e.msg.includes("T01")), `galat harus menyebut T01: ${JSON.stringify(errs)}`);
});

test("proteksi-1: harga langsung sah tidak digalat dan totalnya benar", () => {
  const p = makeProject([it({ id: "i1", type: "item", name: "Harga langsung sah", unit: "m²", qty: 4, price: 75000 })]);
  assert.deepEqual(errOf(p, "i1"), []);
  assert.equal(compute(p).total, 300000);
});

test("proteksi-1: AHSP sah yang dipakai tidak digalat", () => {
  const p = makeProject([it({ id: "i1", type: "item", name: "AHSP sah", unit: "unit", ahsp: "TST.01", qty: 1 })]);
  assert.deepEqual(errOf(p, "i1"), []);
});

test("proteksi-1: volume negatif galat; volume nol tetap peringatan saja", () => {
  const neg = makeProject([it({ id: "i1", type: "item", name: "Volume negatif", unit: "unit", qty: -2, price: 1000 })]);
  assert.ok(errOf(neg, "i1").length > 0, "volume negatif harus galat");
  const zero = makeProject([it({ id: "i1", type: "item", name: "Volume nol", unit: "unit", qty: 0, price: 1000 })]);
  assert.deepEqual(errOf(zero, "i1"), []);
  assert.ok(compute(zero).byId.get("i1")?.issues.some((i) => i.sev === "warn"));
});

test("proteksi-1: draf tidak sah tetap dapat dihitung (simpan draf diizinkan, final yang diblokir)", () => {
  const p = makeProject(
    [it({ id: "i1", type: "item", name: "Draf AHSP kosong", unit: "m²", ahsp: "KOS.01", qty: 2 })],
    {},
    { customAhsp: [{ code: "KOS.01", name: "AHSP kosong", unit: "m²", comps: [] }] },
  );
  assert.doesNotThrow(() => summarize(p));
  assert.equal(typeof summarize(p).totalAkhir, "number");
  assert.ok(errOf(p, "i1").length > 0, "draf tetap ditandai galat untuk gerbang final");
});

test("proteksi-1: gerbang final memblokir data tidak sah dan meloloskan data sah", () => {
  assert.equal(typeof gate.canFinalize, "function", "canFinalize harus diekspor dari domain/compute");
  assert.equal(typeof gate.blockingIssues, "function", "blockingIssues harus diekspor dari domain/compute");
  assert.equal(typeof gate.finalBlockMessage, "function", "finalBlockMessage harus diekspor dari domain/compute");
  const bad = makeProject(
    [it({ id: "i1", type: "item", name: "Komponen hilang", unit: "unit", ahsp: "HIL.01", qty: 1 })],
    {},
    { customAhsp: [{ code: "HIL.01", name: "Sebagian hilang", unit: "unit", comps: [["HILANG01", 1]] }] },
  );
  assert.equal(gate.canFinalize!(bad), false);
  assert.ok(gate.blockingIssues!(bad).some((i) => i.id === "i1"));
  assert.match(String(gate.finalBlockMessage!(bad)), /HILANG01/);
  const good = makeProject([it({ id: "i1", type: "item", name: "Sah", unit: "m²", qty: 2.5, price: 120000 })], { ppn: 11 });
  assert.equal(gate.canFinalize!(good), true);
  assert.deepEqual(gate.blockingIssues!(good), []);
  assert.equal(gate.finalBlockMessage!(good), null);
});

test("proteksi-1: hapus komponen terakhir lalu undo memulihkan komponennya", () => {
  const s0 = projectStore.get();
  const base = makeProject(
    [it({ id: "i1", type: "item", name: "Uji undo", unit: "unit", ahsp: "UOB.01", qty: 2 })],
    {},
    { customAhsp: [{ code: "UOB.01", name: "Uji undo", unit: "unit", comps: [["T01", 1]] }] },
  );
  try {
    projectStore.set({ projects: { [base.id]: base }, order: [base.id], activeId: base.id, dirty: {}, savedAt: { [base.id]: Date.now() }, log: [], undo: [], redo: [] });
    assert.deepEqual(errOf(getProject()!, "i1"), []);
    // Transformasi yang sama dengan tombol hapus komponen di panels/database.tsx (updateAhsp).
    mutate("Hapus komponen AHSP", (pp) => ({
      ...pp,
      customAhsp: (pp.customAhsp ?? []).map((a) => (a.code === "UOB.01" ? { ...a, comps: a.comps.filter((_, j) => j !== 0) } : a)),
    }));
    const afterDel = getProject()!;
    assert.equal(afterDel.customAhsp?.[0].comps.length, 0);
    assert.ok(errOf(afterDel, "i1").length > 0, "AHSP kosong setelah hapus komponen terakhir harus galat");
    assert.equal(undo(), "Hapus komponen AHSP");
    const restored = getProject()!;
    assert.deepEqual(restored.customAhsp?.[0].comps, [["T01", 1]]);
    assert.deepEqual(errOf(restored, "i1"), []);
    assert.equal(redo(), "Hapus komponen AHSP");
    assert.equal(getProject()!.customAhsp?.[0].comps.length, 0);
  } finally {
    projectStore.set({ projects: s0.projects, order: s0.order, activeId: s0.activeId, dirty: s0.dirty, savedAt: s0.savedAt, log: s0.log, undo: [], redo: [] });
  }
});

// ---- Penguatan L10 (integrasi tahap-1): cabang proteksi yang belum terkunci uji di atas.
test("proteksi-L10: kode AHSP tidak ditemukan menjadi galat ber-ID baris dan kode AHSP", () => {
  const p = makeProject([it({ id: "i1", type: "item", name: "AHSP fiktif", unit: "unit", ahsp: "TIDAK-ADA.99", qty: 1 })]);
  const errs = errOf(p, "i1");
  assert.ok(errs.some((e) => e.msg.includes("TIDAK-ADA.99")), `galat harus menyebut kode AHSP: ${JSON.stringify(errs)}`);
  assert.equal(CM.canFinalize(p), false);
});

test("proteksi-L10: semua komponen hilang (bukan sebagian) menyebut seluruh ID yang hilang", () => {
  const p = makeProject(
    [it({ id: "i1", type: "item", name: "Semua hilang", unit: "unit", ahsp: "HIL.02", qty: 1 })],
    {},
    { customAhsp: [{ code: "HIL.02", name: "Semua hilang", unit: "unit", comps: [["HILANG01", 1], ["HILANG02", 2]] }] },
  );
  const errs = errOf(p, "i1");
  assert.ok(errs.some((e) => e.msg.includes("HILANG01") && e.msg.includes("HILANG02")), `galat harus menyebut kedua ID: ${JSON.stringify(errs)}`);
});

test("proteksi-L10: harga komponen negatif lewat override menjadi galat ber-ID komponen", () => {
  const p = makeProject([it({ id: "i1", type: "item", name: "Override negatif", unit: "unit", ahsp: "TST.01", qty: 1 })], {}, { priceOv: { T01: -1000 } });
  const errs = errOf(p, "i1");
  assert.ok(errs.some((e) => e.msg.includes("T01")), `galat harus menyebut T01: ${JSON.stringify(errs)}`);
  assert.deepEqual((ahspCalc("TST.01", 0, { T01: -1000 }) as unknown as { badPrice?: string[] })?.badPrice, ["T01"]);
});

test("proteksi-L10: koefisien NaN menjadi galat ber-ID komponen", () => {
  const p = makeProject(
    [it({ id: "i1", type: "item", name: "Koefisien NaN", unit: "unit", ahsp: "KNN.01", qty: 1 })],
    {},
    { customAhsp: [{ code: "KNN.01", name: "Koefisien NaN", unit: "unit", comps: [["T01", Number.NaN]] }] },
  );
  const errs = errOf(p, "i1");
  assert.ok(errs.some((e) => e.msg.includes("T01")), `galat harus menyebut T01: ${JSON.stringify(errs)}`);
});

test("proteksi-L10: harga langsung NaN menjadi galat (bukan lolos sebagai harga sah)", () => {
  const p = makeProject([it({ id: "i1", type: "item", name: "Harga NaN", unit: "unit", qty: 1, price: Number.NaN })]);
  assert.ok(errOf(p, "i1").length > 0, "harga langsung NaN harus galat");
  assert.equal(CM.canFinalize(p), false);
});

test("proteksi-L10: peringatan saja (volume nol) tidak memblokir gerbang final", () => {
  const p = makeProject([it({ id: "i1", type: "item", name: "Volume nol", unit: "unit", qty: 0, price: 1000 })]);
  assert.ok(compute(p).byId.get("i1")?.issues.some((i) => i.sev === "warn"));
  assert.equal(CM.canFinalize(p), true);
  assert.deepEqual(CM.blockingIssues(p), []);
});

test("proteksi-L10: satu koefisien nol di antara komponen sah tidak digalat (bukan semua-nol)", () => {
  const p = makeProject(
    [it({ id: "i1", type: "item", name: "Sebagian nol", unit: "unit", ahsp: "SBN.01", qty: 1 })],
    {},
    { customAhsp: [{ code: "SBN.01", name: "Sebagian nol", unit: "unit", comps: [["T01", 0], ["L01", 1]] }] },
  );
  assert.deepEqual(errOf(p, "i1"), []);
});
