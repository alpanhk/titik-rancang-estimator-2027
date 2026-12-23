// Uji G7 Dokumen60 (51-60 BIM) — model kecil sintetis via p.bim.elements (konektor), deterministik.
import assert from "node:assert/strict";
import { test } from "node:test";
import { elementSignature, measureEl, simulatedRevision } from "@/domain/bim";
import { compute, summarize } from "@/domain/compute";
import { cellVal } from "@/domain/reports/contract";
import type { ReportDoc } from "@/domain/reports/contract";
import { G7 } from "@/domain/reports/g7";
import type { ModelElement, Project, ProjectInfo, WorkItem } from "@/domain/types";

const approx = (a: number, b: number, eps = 1e-9) => assert.ok(typeof a === "number" && Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);

function makeProject(items: WorkItem[], info: Partial<ProjectInfo> = {}, extra: Partial<Project> = {}): Project {
  return {
    id: "P-G7",
    info: { name: "Proyek G7", lokasi: "", tahun: 2026, pemilik: "", sumberHarga: "", acuan: "", overhead: 0, profit: 0, ppn: 0, durasi: 4, minggu: 0, luas: 0, lantai: 1, ...info },
    items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: true, ...extra,
  };
}
const it = (partial: Partial<WorkItem> & Pick<WorkItem, "id" | "type" | "name">): WorkItem => ({ level: 0, ...partial });
const ctxOf = (p: Project) => ({ p, c: compute(p), sum: summarize(p), week: p.info.minggu });
const build = (id: string, p: Project): ReportDoc => G7[id](ctxOf(p));
const allRows = (d: ReportDoc) => d.sections.flatMap((s) => s.rows);
const findRow = (d: ReportDoc, pred: (r: (string | number | null)[]) => boolean) =>
  allRows(d).map((r) => r.map(cellVal)).find(pred);

// Elemen sintetis (konektor):
// Kolom 2× (0,4×0,4×4): beton 0,64/el, bekisting 6,4/el, besi 115,2/el
// Balok 1× (0,3×0,5×6): beton 0,9, bekisting 7,8, besi 153
// Pondasi 1× (1,6×0,4×1,6): beton 1,024, bekisting 2,56, besi 112,64
// Pelat 1× tak terpetakan pekerjaan
const ELS: ModelElement[] = [
  { id: 1, cat: "Kolom", type: "K1 40×40", level: "Lantai 1", mark: "K1-A1", x: 0, y: 0, z: 0, dx: 0.4, dy: 0.4, dz: 4, b: 0.4, h: 0.4, len: 4 },
  { id: 2, cat: "Kolom", type: "K1 40×40", level: "Lantai 1", mark: "K1-A2", x: 6, y: 0, z: 0, dx: 0.4, dy: 0.4, dz: 4, b: 0.4, h: 0.4, len: 4 },
  { id: 3, cat: "Balok", type: "B1 30×50", level: "Lantai 2", mark: "B1-L2-A", x: 0, y: 0, z: 3.5, dx: 6, dy: 0.3, dz: 0.5, b: 0.3, h: 0.5, len: 6 },
  { id: 4, cat: "Pondasi", type: "F1 160×160", level: "Pondasi", mark: "F1-A1", x: -0.8, y: -0.8, z: -1.5, dx: 1.6, dy: 1.6, dz: 0.4, b: 1.6, h: 0.4, len: 1.6 },
  { id: 5, cat: "Pelat", type: "S1 t=12", level: "Lantai 2", mark: "S1-L2-A", x: 0, y: 0, z: 3.88, dx: 6, dy: 5, dz: 0.12, b: 5, h: 0.12, len: 6 },
];
const KOL = { cat: "Kolom", type: "K1 40×40", level: "Lantai 1" };
const BAL = { cat: "Balok", type: "B1 30×50", level: "Lantai 2" };

function baseProject(extra: Partial<Project> = {}, itemsExtra?: WorkItem[]): Project {
  const items: WorkItem[] = [
    it({ id: "g1", type: "group", name: "Akt. Kolom & Pondasi" }),
    it({ id: "i-kol-beton", level: 1, type: "item", name: "Beton kolom", unit: "m³", ahsp: "G7.B", qty: 1.28, el: KOL, measure: "beton" }),
    it({ id: "i-kol-besi", level: 1, type: "item", name: "Pembesian kolom", unit: "kg", ahsp: "G7.S", qty: 230.4, el: KOL, measure: "besi" }),
    it({ id: "i-fondasi", level: 1, type: "item", name: "Beton pondasi", unit: "m³", price: 500000, qty: 1.024, el: { cat: "Pondasi" }, measure: "beton" }),
    it({ id: "g2", type: "group", name: "Akt. Balok" }),
    it({ id: "i-balok", level: 1, type: "item", name: "Beton balok", unit: "m³", ahsp: "G7.B", qty: 1.0, el: BAL, measure: "beton" }),
    it({ id: "i-tanpa-el", level: 1, type: "item", name: "Pekerjaan manual", unit: "unit", price: 1000, qty: 1 }),
    ...(itemsExtra ?? []),
  ];
  return makeProject(items, {}, {
    bim: { source: "revit-json", revision: 2, elements: ELS },
    sched: { g1: { start: 0, dur: 2 }, g2: { start: 2, dur: 2 } },
    customResources: [
      { id: "G7RB", kind: "bahan", name: "Beton uji G7", unit: "m³", price: 1000000 },
      { id: "G7RS", kind: "bahan", name: "Besi uji G7", unit: "kg", price: 10000 },
    ],
    customAhsp: [
      { code: "G7.B", name: "AHSP beton uji G7", unit: "m³", comps: [["G7RB", 1]] },
      { code: "G7.S", name: "AHSP besi uji G7", unit: "kg", comps: [["G7RS", 1]] },
    ],
    ...extra,
  });
}

test("G7: kunci 51-60 lengkap, fase BIM, judul terikat", () => {
  assert.deepEqual(Object.keys(G7).sort(), ["51", "52", "53", "54", "55", "56", "57", "58", "59", "60"]);
  const titles: Record<string, string> = { "51": "BIM QTO", "52": "Material Take-Off", "53": "Pemetaan Revit AHSP WBS", "54": "Volume per lantai zona bangunan", "55": "Perubahan kuantitas versi model", "56": "Validasi duplikasi BIM", "57": "Volume BIM vs manual", "58": "Biaya per elemen", "59": "Simulasi BIM 4D", "60": "Integrasi biaya BIM 5D" };
  const p = baseProject();
  for (const [id, t] of Object.entries(titles)) {
    const d = build(id, p);
    assert.equal(d.id, id); assert.equal(d.title, t); assert.equal(d.phase, "BIM");
    assert.ok(d.purpose.length > 0);
  }
});

test("51: QTO per item ber-el (Σ measureEl), item tanpa el dilewati di traces", () => {
  const d = build("51", baseProject());
  assert.deepEqual(d.blockers, []);
  const r = findRow(d, (x) => x[1] === "i-kol-beton");
  assert.ok(r); assert.equal(r[9], 2); assert.equal(r[10], 1, "volRowsFor mengelompokkan elemen berdimensi sama: 2 kolom identik = 1 baris QTO"); approx(r[11] as number, 1.28);
  const f = findRow(d, (x) => x[1] === "i-fondasi");
  assert.ok(f); approx(f[11] as number, 1.024);
  assert.match(d.traces.join("\n"), /i-tanpa-el/);
  assert.match(d.traces.join("\n"), /revit-json.*revisi 2/);
  assert.doesNotMatch(d.traces.join("\n"), /MODEL SIMULASI/);
});

test("51/54 varian model bawaan simulatedRevision(1): label simulasi + hitung level dari MODEL", () => {
  const sim = simulatedRevision(1);
  assert.equal(sim.filter((e) => e.cat === "Pondasi").length, 20);
  const p = makeProject([], {}, { bim: { source: "simulated", revision: 1 }, hasModel: true });
  const d54 = build("54", p);
  assert.match(d54.traces.join("\n"), /MODEL SIMULASI/);
  const r = findRow(d54, (x) => x[0] === "Lantai 1" && x[1] === "beton");
  assert.ok(r);
  const l1 = sim.filter((e) => e.level === "Lantai 1");
  assert.equal(r[3], l1.length);
  approx(r[4] as number, l1.reduce((s, e) => s + measureEl(e, "beton"), 0));
  const d51 = build("51", p);
  assert.ok(d51.blockers.length > 0, "tanpa pekerjaan ber-el harus blocker, bukan templat kosong");
});

test("52: take-off per kategori+tipe+besaran, satuan tidak dicampur", () => {
  const d = build("52", baseProject());
  const besi = findRow(d, (x) => x[0] === "Kolom" && x[1] === "K1 40×40" && x[2] === "besi");
  assert.ok(besi); assert.equal(besi[3], "kg"); assert.equal(besi[4], 2); approx(besi[5] as number, 230.4);
  const bek = findRow(d, (x) => x[0] === "Balok" && x[2] === "bekisting");
  assert.ok(bek); assert.equal(bek[3], "m²"); approx(bek[5] as number, 7.8);
  const bet = findRow(d, (x) => x[0] === "Pondasi" && x[2] === "beton");
  assert.ok(bet); approx(bet[5] as number, 1.024);
});

test("53: pemetaan elemen→WBS→AHSP dan elemen tanpa pemetaan ke catatan", () => {
  const d = build("53", baseProject());
  const r = findRow(d, (x) => x[4] === "i-kol-beton");
  assert.ok(r); assert.equal(r[0], "Kolom"); assert.equal(r[3], "I·1"); assert.equal(r[6], "G7.B"); assert.equal(r[7], "beton");
  const un = findRow(d, (x) => x[0] === "Pelat");
  assert.ok(un, "pelat tak terpetakan harus masuk seksi catatan"); assert.equal(un[3], 1);
});

test("54: volume per level×besaran dari model sintetis", () => {
  const d = build("54", baseProject());
  const r = findRow(d, (x) => x[0] === "Lantai 1" && x[1] === "beton");
  assert.ok(r); assert.equal(r[3], 2); approx(r[4] as number, 1.28);
  const b = findRow(d, (x) => x[0] === "Lantai 1" && x[1] === "besi");
  assert.ok(b); approx(b[4] as number, 230.4);
});

test("55: tanpa snapshot blocker+petunjuk; dengan snapshot delta terhitung dari signature", () => {
  const noSnap = build("55", baseProject());
  assert.ok(noSnap.blockers.some((b) => /snapshot/i.test(b) && /BIM Center/.test(b)));
  const changed = ELS.map((e) => (e.id === 3 ? { ...e, h: 0.55, dz: 0.55, type: "B1 30×55" } : e));
  const p = baseProject({ bim: { source: "revit-json", revision: 3, elements: changed, snapshot: { revision: 2, signatures: Object.fromEntries(ELS.map((e) => [String(e.id), elementSignature(e)])), takenAt: 1 } } });
  const d = build("55", p);
  assert.deepEqual(d.blockers, []);
  const ch = findRow(d, (x) => x[0] === "berubah");
  assert.ok(ch); assert.equal(ch[1], 3);
  const delta = findRow(d, (x) => x[0] === "Balok" && x[1] === "beton");
  assert.ok(delta); approx(delta[3] as number, 0.9); approx(delta[4] as number, 0.99); approx(delta[5] as number, 0.09);
});

test("56: duplikat sengaja ditemukan (id+globalId+signature); model bersih tanpa rincian", () => {
  const dupEl: ModelElement = { ...ELS[0], globalId: "G-DUP-1" };
  const p = baseProject({ bim: { source: "revit-json", revision: 2, elements: [dupEl, { ...dupEl }] } });
  const d = build("56", p);
  const r = findRow(d, (x) => x[1] === "G-DUP-1");
  assert.ok(r, "duplikat globalId harus terdaftar"); assert.equal(r[2], 2);
  assert.ok(findRow(d, (x) => x[0] === "ID numerik" && x[1] === "1"));
  const clean = build("56", baseProject());
  assert.equal(clean.sections.length, 1, "model bersih: hanya ringkasan, tanpa seksi rincian");
  const sum = findRow(clean, (x) => String(x[0]).startsWith("ID numerik"));
  assert.ok(sum); assert.equal(sum[2], 0);
});

test("57: BIM vs manual + selisih % pctcell bila manual>0", () => {
  const d = build("57", baseProject());
  const balok = d.sections[0].rows.map((r) => r.map(cellVal)).find((x) => x[1] === "i-balok");
  assert.ok(balok); approx(balok[6] as number, 0.9); approx(balok[7] as number, 1.0); approx(balok[8] as number, -0.1);
  const pct = d.sections[0].rows.find((r) => cellVal(r[1]) === "i-balok")![9];
  assert.ok(typeof pct === "object" && pct !== null && "f" in pct); assert.equal((pct as { f: string }).f, "pct:8,7");
  approx((pct as { v: number }).v, -10);
  const kol = findRow(d, (x) => x[1] === "i-kol-beton");
  assert.ok(kol); approx(kol[8] as number, 0);
});

test("58: biaya kelompok QTO×harga (pcell), fallback harga langsung, blocker tanpa harga", () => {
  const d = build("58", baseProject());
  assert.deepEqual(d.blockers, []);
  const kolRow = d.sections[0].rows.find((r) => cellVal(r[8]) === "i-kol-beton")!;
  approx(cellVal(kolRow[4]) as number, 1.28); approx(cellVal(kolRow[5]) as number, 1000000);
  const cost = kolRow[6];
  assert.ok(typeof cost === "object" && cost !== null && "f" in cost); assert.equal((cost as { f: string }).f, "prod:4,5");
  approx((cost as { v: number }).v, 1280000);
  const fon = findRow(d, (x) => x[8] === "i-fondasi");
  assert.ok(fon); approx(fon[5] as number, 500000);
  // Varian tanpa harga
  const noPrice = makeProject([
    it({ id: "gx", type: "group", name: "G" }),
    it({ id: "i-x", level: 1, type: "item", name: "Tanpa harga", unit: "m³", qty: 1, el: KOL, measure: "beton" }),
  ], {}, { bim: { source: "revit-json", revision: 2, elements: ELS } });
  const d2 = build("58", noPrice);
  assert.ok(d2.blockers.some((b) => /harga satuan belum terpetakan/.test(b) && /Kolom/.test(b)));
  const r2 = findRow(d2, (x) => x[8] === "i-x");
  assert.ok(r2); assert.equal(r2[6], "—");
});

test("59: elemen unik aktif per minggu dari aktivitas induk; tanpa jadwal blocker", () => {
  const d = build("59", baseProject());
  assert.deepEqual(d.blockers, []);
  const rows59 = d.sections[0].rows.map((r) => r.map(cellVal));
  const w = (n: number) => rows59.find((x) => x[0] === n);
  assert.equal(w(0)?.[1], 3); // 2 kolom + 1 pondasi (unik, dua item kolom tidak menggandakan)
  assert.equal(w(1)?.[1], 3);
  assert.equal(w(2)?.[1], 1);
  assert.equal(w(3)?.[1], 1);
  const schedLess = baseProject({ sched: {} });
  const d2 = build("59", schedLess);
  assert.ok(d2.blockers.some((b) => /jadwal/i.test(b)));
});

test("60: nilai QTO per minggu (rantai elemen→item→AHSP→biaya) + rantai putus blocker", () => {
  const d = build("60", baseProject());
  assert.deepEqual(d.blockers, []);
  const rows = d.sections[0].rows.map((r) => r.map(cellVal));
  const at = (n: number) => rows.find((x) => x[0] === n);
  // Akt1: 1,28×1.000.000 + 230,4×10.000 + 1,024×500.000 = 4.096.000 / 2 minggu = 2.048.000
  approx(at(0)![1] as number, 2048000);
  approx(at(1)![1] as number, 2048000);
  // Akt2: 0,9×1.000.000 / 2 = 450.000
  approx(at(2)![1] as number, 450000);
  approx(at(3)![2] as number, 4996000);
  assert.match(d.traces.join("\n"), /elemen.*pekerjaan WBS.*Row\.price/);
  // Rantai putus: balok tanpa AHSP/harga
  const items = baseProject().items.map((i) => (i.id === "i-balok" ? { ...i, ahsp: undefined } : i));
  const broken = build("60", baseProject({ items }));
  assert.ok(broken.blockers.some((b) => /Rantai biaya putus.*i-balok/.test(b)));
  assert.equal(broken.terbilang ?? null, null);
});
