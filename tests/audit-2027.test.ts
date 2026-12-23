// Uji regresi dari audit: tiap uji mengunci cacat nyata yang pernah lolos.
import test from "node:test";
import assert from "node:assert/strict";
import { HyperFormula } from "hyperformula";
import { buildDemoMetroLampung } from "@/data/demoMetroLampung";
import { compute, itemVolume } from "@/domain/compute";
import { evaluateExcelFormula } from "@/domain/excelFormulaEngine";
import { applyHsdUpdate, parseHsdDelimitedText, previewHsdUpdate, rollbackHsdSnapshot } from "@/domain/hsdManager";
import { switchSheet } from "@/domain/multiO";
import { buildPrintableDocModel } from "@/domain/printDocuments";
import { defaultPageSetup, drawDocument } from "@/domain/printLayout";
import { isSmkkRow, projectCashFlow, projectSchedule, sheetModels, totalsFor, withActivitySchedule } from "@/domain/projectModel";
import { buildSmartSingleWorkbookXlsx, WORKBOOK_SHEET_CATALOG } from "@/domain/smartWorkbookXlsx";
import type { Project, WorkItem } from "@/domain/types";
import { patchDetail, syncVolumeFormulas } from "@/domain/volumeSheet";
import { asOneUndo, getProject, mutate, mutateMulti, openProject, projectStore, serializeProjectPayload, setVolRows, undo, updateItem, validateImported } from "@/state/project";
import { PANEL_MAP } from "@/registry/meta";
import { PRESETS } from "@/docking/presets";

type Grid = (string | number | null)[][];
function readXlsx(b: Uint8Array) {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength), dec = new TextDecoder(), files: Record<string, string> = {};
  for (let o = 0; d.getUint32(o, true) === 0x04034b50;) { const s = d.getUint32(o + 18, true), n = d.getUint16(o + 26, true), x = d.getUint16(o + 28, true), at = o + 30 + n + x; files[dec.decode(b.subarray(o + 30, o + 30 + n))] = dec.decode(b.subarray(at, at + s)); o = at + s; }
  const un = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&"), ci = (s: string) => [...s].reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0) - 1;
  const names = [...files["xl/workbook.xml"].matchAll(/<sheet name="([^"]+)"/g)].map((m) => un(m[1])), sheets: Record<string, Grid> = {}, cache: Record<string, Grid> = {};
  names.forEach((nm, i) => {
    const g: Grid = [], c: Grid = [];
    for (const m of files[`xl/worksheets/sheet${i + 1}.xml`].matchAll(/<c r="([A-Z]+)(\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const r = +m[2] - 1, k = ci(m[1]), body = m[4] ?? ""; g[r] ??= []; c[r] ??= [];
      const f = /<f>([\s\S]*?)<\/f>/.exec(body), v = /<v>([\s\S]*?)<\/v>/.exec(body), t = /<t[^>]*>([\s\S]*?)<\/t>/.exec(body);
      const val = t ? un(t[1]) : v ? (/t="str"/.test(m[3]) ? un(v[1]) : +v[1]) : null;
      c[r][k] = val; g[r][k] = f ? `=${un(f[1])}` : typeof val === "string" ? `'${val}` : val;
    }
    for (let r = 0; r < g.length; r++) { g[r] = Array.from(g[r] ?? [], (x) => x ?? null); c[r] ??= []; }
    sheets[nm] = g; cache[nm] = c;
  });
  return { sheets, cache };
}
const engine = (s: Record<string, Grid>) => HyperFormula.buildFromSheets(s, { licenseKey: "gpl-v3" });
function mismatches(b: Uint8Array) {
  const { sheets, cache } = readXlsx(b), h = engine(sheets), bad: string[] = []; let n = 0;
  for (const nm of Object.keys(sheets)) sheets[nm].forEach((row, r) => row.forEach((x, k) => {
    if (typeof x !== "string" || x[0] !== "=") return;
    n++; const v = h.getCellValue({ sheet: h.getSheetId(nm)!, row: r, col: k }), c = cache[nm][r][k];
    if (!(typeof c === "number" ? typeof v === "number" && Math.abs(v - c) <= Math.max(0.02, Math.abs(c) * 1e-8) : v === c)) bad.push(`${nm}!${r + 1}:${k} ${x.slice(0, 60)} → ${JSON.stringify(v)} ≠ ${c}`);
  }));
  return { n, bad };
}
const metro = buildDemoMetroLampung();
const single = (items: WorkItem[], extra: Partial<Project> = {}): Project => ({ ...metro, id: "P-UJI", multiRab: undefined, snapshotProyek: undefined, items, sched: {}, notes: {}, ...extra });
const item = (id: string, o: Partial<WorkItem> = {}): WorkItem => ({ id, level: 1, type: "item", name: id, unit: "m³", ahsp: "B.02", ...o });

test("Excel dihitung ulang dari nol oleh mesin lain = nilai aplikasi, ketiga lingkup", () => {
  for (const cfg of [{ mode: "full-formula" as const }, { mode: "compact-formula" as const, selectedKinds: ["CASH_FLOW" as const] }, { mode: "full-formula" as const, buildingIds: ["BLD-AUL"] }]) {
    const w = buildSmartSingleWorkbookXlsx(metro, cfg), r = mismatches(w.bytes);
    assert.ok(r.n > 400, `rumus=${r.n}`);
    assert.deepEqual(r.bad.slice(0, 5), [], `${r.bad.length} rumus berbeda`);
  }
  for (const k of WORKBOOK_SHEET_CATALOG) assert.deepEqual(mismatches(buildSmartSingleWorkbookXlsx(metro, { mode: "compact-formula", selectedKinds: [k.id] }).bytes).bad.slice(0, 2), [], k.id);
});
test("Ubah HSD dan dimensi di dalam Excel → hasil sama dengan mengubahnya di aplikasi", () => {
  const w = readXlsx(buildSmartSingleWorkbookXlsx(metro, { mode: "full-formula" }).bytes);
  const cell = (s: string, f: (r: (string | number | null)[]) => boolean, c: number, v: number) => { const r = w.sheets[s].findIndex(f); assert.ok(r >= 0); w.sheets[s][r][c] = v; };
  cell("HSD", (r) => r[1] === "'M01", 5, 2250);
  cell("BACKUP VOLUME", (r) => r[3] === "'Keliling pile cap", 4, 2.5);
  const h = engine(w.sheets), rk = w.sheets["REKAP PROYEK"].findIndex((r) => String(r[2]).startsWith("'E. DIBULATKAN"));
  let p = applyHsdUpdate(metro, previewHsdUpdate(metro, parseHsdDelimitedText("Kode;Uraian;Satuan;Harga\nM01;Semen Portland;kg;2250"), metro.hsdMeta!));
  p = { ...p, items: p.items.map((i) => (i.vol?.[0]?.ket === "Keliling pile cap" ? { ...i, vol: [{ ...i.vol[0], p: 2.5 }] } : i)) };
  assert.equal(h.getCellValue({ sheet: h.getSheetId("REKAP PROYEK")!, row: rk, col: 3 }), totalsFor(p).rounded);
  assert.notEqual(totalsFor(p).rounded, totalsFor(metro).rounded);
});
test("Kurva S memuat seluruh gedung, berakhir 100%, dan nilainya = rekap", () => {
  const s = projectSchedule(metro);
  assert.equal(new Set(s.rows.map((r) => r.buildingId)).size, 7);
  assert.equal(new Set(s.rows.map((r) => r.sheetId)).size, 18);
  assert.ok(Math.abs(s.cumulative.at(-1)! - 100) < 1e-6); assert.ok(Math.abs(s.total - totalsFor(metro).subtotal) < 1);
  const x = s.rows.find((r) => r.sheetId === "RAB-AUL-STR")!, q = projectSchedule(withActivitySchedule(metro, x, 40, 6));
  assert.equal(q.horizon, 46); assert.deepEqual([q.rows.find((r) => r.key === x.key)!.start, q.rows.length], [40, s.rows.length]);
  assert.equal(projectSchedule(metro, { buildingId: "BLD-AUL" }).rows.every((r) => r.buildingId === "BLD-AUL"), true);
});
test("Kegiatan belum dijadwalkan dilaporkan, tidak dikarang", () => {
  const p = { ...metro, sched: {} }, s = projectSchedule(p);
  assert.equal(s.rows.filter((r) => r.start === null).length, 3);
  assert.ok(s.cumulative.at(-1)! < 100); assert.ok(Math.abs(s.scheduled + s.unscheduled - s.total) < 1);
});
test("Arus kas: masuk = 100% − retensi, keluar = RAP", () => {
  const f = projectCashFlow(metro), t = totalsFor(metro), sum = (k: "cashIn" | "cashOut") => f.reduce((a, r) => a + r[k], 0);
  assert.ok(Math.abs(sum("cashIn") - t.subtotal * 0.95) < 1); assert.ok(Math.abs(sum("cashOut") - t.direct) < 1);
});
test("Edit dimensi/keterangan tidak mengubah bentuk rumus bekisting", () => {
  const v = { id: "v", ket: "", kind: "keliling" as const, n: 2, p: 3, l: 0.4, t: 0.4 };
  assert.equal(patchDetail(v, "p", 4).kind, "keliling");
  assert.ok(Math.abs(itemVolume(item("a", { vol: [patchDetail(v, "p", 4)] })) - 12.8) < 1e-9);
});
test("Rumus volume: dependen dihitung ulang, alamat bergeser, #REF! dan siklus tidak merusak total", () => {
  const a = single([item("A", { qty: 10 }), item("B", { qty: 5 }), item("C", { qty: 0, qtyExpr: "=SUM(K1:K2)*2" })]);
  let p = syncVolumeFormulas(a, { ...a, items: [...a.items] }); const q = (id: string) => p.items.find((i) => i.id === id)!;
  assert.equal(q("C").qty, 30);
  let n = { ...p, items: p.items.map((i) => (i.id === "A" ? { ...i, qty: 20 } : i)) }; p = syncVolumeFormulas(p, n); assert.equal(q("C").qty, 50);
  n = { ...p, items: [item("X", { qty: 99 }), ...p.items] }; p = syncVolumeFormulas(p, n); assert.deepEqual([q("C").qtyExpr, q("C").qty], ["=SUM(K2:K3)*2", 50]);
  n = { ...p, items: p.items.filter((i) => i.id !== "B") }; p = syncVolumeFormulas(p, n);
  assert.match(q("C").qtyExpr!, /#REF!/); assert.equal(q("C").qty, 50); assert.ok(compute(p).issues.some((i) => i.sev === "error" && i.id === "C"));
  const cy = single([item("A", { qty: 1, qtyExpr: "=K2" }), item("B", { qty: 1, qtyExpr: "=K1" })]);
  assert.match(syncVolumeFormulas(cy, { ...cy, items: [...cy.items] }).items[0].qtyError!, /CYCLE/);
});
test("IF/IFERROR membaca cabang lain saat argumen pertama galat di tengah", () => {
  assert.equal(evaluateExcelFormula("=IFERROR(1/0+5;7)").value, 7); assert.equal(evaluateExcelFormula("=IF(1>0;4;1/0+(2*3))").value, 4); assert.equal(evaluateExcelFormula("=IFERROR(SUM(X;2)*3;9)+1").value, 10);
});
test("Buka ulang berkas lewat pembaca ASLI: kunci, riwayat, cetak, rumus tetap ada", async () => {
  const src: Project = { ...applyHsdUpdate(metro, previewHsdUpdate(metro, parseHsdDelimitedText("Kode;Uraian;Satuan;Harga\nM01;Semen;kg;2000"), metro.hsdMeta!)), volSheetPrefs: { namedValues: { BUKAAN: 6 } } };
  const r = validateImported(JSON.parse(serializeProjectPayload(src))); if (typeof r === "string") return assert.fail(r);
  const p = r.project;
  assert.equal(p.lockedResources?.M06, true); assert.equal(p.hsdHistory?.length, 1); assert.equal(p.printSettings?.defaultSetup.marginLeftMm, 35); assert.equal(p.volSheetPrefs?.namedValues?.BUKAAN, 6);
  assert.equal(p.items.find((i) => i.qtyExpr === "=34*20")?.altSpec, "Pembersihan manual + perataan"); assert.equal(p.customAhsp?.[0].uid, "AHSP-CUS-MTR-01");
  assert.equal(totalsFor(p).rounded, totalsFor(src).rounded);
});
test("Ganti lembar tidak menghilangkan kunci harga dan pengaturan proyek", () => {
  openProject("P-METRO-2027");
  mutate("uji", (p) => ({ ...p, lockedResources: { ...p.lockedResources, L01: true } }));
  assert.ok(mutateMulti("pindah", (p) => switchSheet(p, "RAB-AUL-STR")));
  assert.equal(getProject()!.lockedResources?.L01, true);
});
test("Pembaruan HSD tidak menimpa harga khusus gedung lain, rollback memulihkan persis", () => {
  const sh = metro.multiRab!.sheets, p: Project = { ...metro, multiRab: { ...metro.multiRab!, sheets: { ...sh, "RAB-AUL-STR": { ...sh["RAB-AUL-STR"], priceOv: { ...sh["RAB-AUL-STR"].priceOv, M07: 15000 } } } } };
  const q = applyHsdUpdate(p, previewHsdUpdate(p, parseHsdDelimitedText("Kode;Uraian;Satuan;Harga\nM01;Semen;kg;2000"), p.hsdMeta!));
  assert.equal(q.multiRab!.sheets["RAB-AUL-STR"].priceOv!.M07, 15000); assert.equal(q.multiRab!.sheets["RAB-AUL-STR"].priceOv!.M01, 2000);
  assert.equal(totalsFor(rollbackHsdSnapshot(q, q.hsdHistory![0].id)).subtotal, totalsFor(p).subtotal);
});
test("Operasi massal = satu undo walau lebih dari 60 perubahan", () => {
  openProject("P-METRO-2027"); const before = getProject()!, it = before.items.find((i) => i.type === "item" && !i.vol?.length)!;
  asOneUndo("massal", () => { for (let i = 1; i <= 90; i++) updateItem(it.id, { qty: i, qtyExpr: undefined }, "x"); setVolRows(it.id, [], "y"); });
  undo(); assert.equal(getProject(), before);
});
test("Panel ganda sudah pensiun dan susunan bawaan memakai Lembar Volume", () => {
  assert.equal(PANEL_MAP.has("tool.vol"), false); assert.equal([...PANEL_MAP.values()].filter((x) => x.title === "Navigator Proyek").length, 1);
  for (const pr of PRESETS) assert.doesNotMatch(JSON.stringify(pr.build()), /tool\.vol"|multinav/);
});
test("Teks cetak tidak keluar margin; SMKK tidak menangkap Kolom K3; terbilang tidak ganda", () => {
  for (const doc of ["rekap-proyek", "rab", "jadwal", "ahsp", "cash-flow"] as const) {
    const m = buildPrintableDocModel(metro, doc), set = { ...defaultPageSetup(), orient: doc === "jadwal" ? "landscape" as const : "portrait" as const };
    for (const d of drawDocument(m, set)) for (const o of d.ops) if (o.t === "text") assert.ok(o.x >= 56 && o.y < d.hPt - 20, `${doc} hal ${d.page.pageNumber}: ${o.s} @${o.x},${o.y}`);
    if (m.terbilangText) assert.doesNotMatch(m.terbilangText, /rupiah rupiah/i);
  }
  assert.equal(isSmkkRow({ name: "Beton Kolom K3 30x30", ahsp: "B.02" }), false); assert.equal(isSmkkRow({ name: "Petugas K3", ahsp: "" }), true);
  assert.equal(sheetModels(metro).every((s) => s.canonical), true);
});
