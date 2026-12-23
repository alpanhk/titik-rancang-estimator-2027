// Uji P5 (A5) bagian 2 — templat fleksibel: evaluasi ekspresi aman tanpa eval,
// pratinjau angka contoh K1/dinding/galian, penerapan SATU transaksi, dan pustaka
// pribadi per sheet tanpa menggandakan sumber.
// Jalankan dari app/next: node tests/volumeP5/run.mjs tests/volumeP5/2-template.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Project, ProjectInfo, VolumeTable, VolumeTemplate, WorkItem } from "@/domain/types";
import { projectStore, undo } from "@/state/project";
import {
  BUILTIN_TEMPLATES,
  TEMPLATE_DINDING,
  TEMPLATE_GALIAN,
  TEMPLATE_K1,
  allTemplates,
  applyTemplate,
  applyTemplateWithResult,
  deleteTemplate,
  evalTemplateExpr,
  expandTemplateExpr,
  numberLiteral,
  previewOk,
  previewTemplate,
  saveTemplate,
  templateSignature,
  templateUsage,
} from "@/domain/volumeP5";

const approx = (got: number, want: number, eps = 1e-9, msg?: string) =>
  assert.ok(Math.abs(got - want) <= eps, `${msg ?? ""} diharapkan ${want}, didapat ${got}`);

const info = (name = "Proyek Templat"): ProjectInfo => ({
  name, lokasi: "", tahun: 2026, pemilik: "", sumberHarga: "", acuan: "",
  overhead: 0, profit: 0, ppn: 11, durasi: 7, minggu: 0, luas: 0, lantai: 1,
});
const proj = (items: WorkItem[] = [], extra: Partial<Project> = {}): Project =>
  ({ id: "P-TPL", info: info(), items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false, ...extra });
const wi = (id: string, extra: Partial<WorkItem> = {}): WorkItem => ({ id, level: 0, type: "item", name: `Pekerjaan ${id}`, unit: "m³", ...extra });
const table = (id: string, extra: Partial<VolumeTable> = {}): VolumeTable => ({
  id, name: `Tabel ${id}`, schema: 1,
  columns: [
    { id: `${id}-C1`, name: "P", type: "number", unit: "m", role: "dimension" },
    { id: `${id}-OUT`, name: "Isi", type: "formula", role: "output" },
  ],
  rows: [{ id: `${id}-R1`, cells: { [`${id}-C1`]: { value: 2 }, [`${id}-OUT`]: { raw: "=2", value: 2 } } }],
  outputColumnId: `${id}-OUT`,
  ...extra,
});

function withProject<T>(p: Project, fn: () => T): T {
  const s0 = projectStore.get();
  try {
    projectStore.set({ projects: { [p.id]: p }, order: [p.id], activeId: p.id, dirty: {}, savedAt: {}, log: [], undo: [], redo: [] });
    return fn();
  } finally {
    projectStore.set({ projects: s0.projects, order: s0.order, activeId: s0.activeId, dirty: s0.dirty, savedAt: s0.savedAt, log: s0.log, undo: [], redo: [] });
  }
}

// ---------- evaluasi ekspresi aman ----------

test("ekspresi templat: aritmetika, kurung, desimal koma, kunci bernama; tanpa eval", () => {
  const v = { b: 0.3, h: 0.3, L: 4, n: 12 };
  const r1 = evalTemplateExpr("b*h*L*n", v);
  assert.ok(r1.ok);
  if (r1.ok) approx(r1.value, 4.32);
  const r2 = evalTemplateExpr("2*(b+h)*L*n", v);
  assert.ok(r2.ok);
  if (r2.ok) approx(r2.value, 57.6);
  const r3 = evalTemplateExpr("1,5+1", {});
  assert.ok(r3.ok);
  if (r3.ok) approx(r3.value, 2.5, 1e-12);
  const r4 = evalTemplateExpr("100*10%", {});
  assert.ok(r4.ok);
  if (r4.ok) approx(r4.value, 10, 1e-12);
});

test("ekspresi templat: kosong, kunci tak dikenal, bagi nol, operator tak didukung, dan kode disuntik ditolak", () => {
  const cases: [string, Record<string, number>, RegExp][] = [
    ["", {}, /kosong/],
    ["b*h", { b: 2 }, /"h" belum diisi/],
    ["1/0", {}, /nol/i],
    ["2^3", {}, /tidak didukung/],
    ["alert(1)", {}, /belum diisi/],
    ["process.exit()", {}, /belum diisi/],
    ["b; alert(1)", { b: 1 }, /tidak dikenal/],
    ["=b*2", { b: 1 }, /tidak dikenal/],
  ];
  for (const [expr, vals, re] of cases) {
    const r = evalTemplateExpr(expr, vals);
    assert.equal(r.ok, false, expr);
    if (!r.ok) assert.match(r.error, re, `${expr}: ${r.error}`);
  }
  // Kunci bernama hanya diganti sebagai token utuh, bukan substring.
  const sub = expandTemplateExpr("b1*2", { b: 9, b1: 3 });
  assert.ok(sub.ok);
  if (sub.ok) assert.equal(sub.expr, "(3)*2");
});

test("ekspansi ekspresi: kunci menjadi angka dalam kurung dan literal tanpa eksponen", () => {
  const e = expandTemplateExpr("b*h*L*n", { b: 0.3, h: 0.3, L: 4, n: 12 });
  assert.ok(e.ok);
  if (e.ok) assert.equal(e.expr, "(0.3)*(0.3)*(4)*(12)");
  assert.equal(numberLiteral(1e-7), "0.0000001");
  assert.equal(numberLiteral(2), "2");
  assert.equal(numberLiteral(-1.5), "-1.5");
});

// ---------- pratinjau angka contoh ----------

test("pratinjau K1: beton 4,32 m³; bekisting 4 sisi 57,60 m²; besi 648 kg estimasi", () => {
  const pr = previewTemplate(TEMPLATE_K1, {});
  assert.ok(previewOk(pr), JSON.stringify(pr.issues));
  assert.equal(pr.outputs.length, 3);
  approx(pr.outputs[0].value, 4.32);
  assert.equal(pr.outputs[0].unit, "m³");
  approx(pr.outputs[1].value, 57.6);
  assert.equal(pr.outputs[1].unit, "m²");
  approx(pr.outputs[2].value, 648);
  assert.equal(pr.outputs[2].unit, "kg");
  assert.equal(pr.outputs[2].estimate, true);
  assert.equal(pr.outputs[0].estimate, false);
  assert.ok(pr.outputs[2].expr.includes("150"), "rumus estimasi harus memuat rasio agar dapat direproduksi");
  assert.ok(pr.issues.some((i) => i.sev === "info" && /ESTIMASI/.test(i.msg)));
});

test("pratinjau dinding dan galian: bukaan dikurangi, urugan 25%", () => {
  const d = previewTemplate(TEMPLATE_DINDING, {});
  assert.ok(previewOk(d), JSON.stringify(d.issues));
  approx(d.outputs[0].value, 60.82);
  approx(d.outputs[1].value, 121.64);
  const g = previewTemplate(TEMPLATE_GALIAN, {});
  assert.ok(previewOk(g), JSON.stringify(g.issues));
  approx(g.outputs[0].value, 9.6);
  approx(g.outputs[1].value, 2.4);
});

test("pratinjau: masukan tanpa default yang kosong = galat, bukan nol; nilai rusak tidak mengganti default", () => {
  const tpl: VolumeTemplate = {
    id: "TPL-UJI", name: "Uji", group: "uji",
    inputs: [{ key: "q", label: "Q", unit: "m" }],
    outputs: [{ name: "Hasil", unit: "m²", expr: "q*2" }],
  };
  const kosong = previewTemplate(tpl, {});
  assert.equal(previewOk(kosong), false);
  assert.ok(kosong.issues.some((i) => i.sev === "error" && /Q.*q.*belum diisi/.test(i.msg)), JSON.stringify(kosong.issues));
  const isi = previewTemplate(tpl, { q: 3 });
  assert.ok(previewOk(isi));
  approx(isi.outputs[0].value, 6);
  // Nilai NaN diabaikan → default K1 tetap dipakai.
  const k1 = previewTemplate(TEMPLATE_K1, { b: NaN });
  assert.ok(previewOk(k1));
  approx(k1.outputs[0].value, 4.32);
});

// ---------- penerapan = satu transaksi ----------

test("terapkan K1: satu undo, tiga tabel satu keluaran, rumus diperluas dapat diubah, tabel pertama aktif", () => {
  const p = proj([wi("WI-1")]);
  withProject(p, () => {
    const undo0 = projectStore.get().undo.length;
    const r = applyTemplateWithResult("WI-1", TEMPLATE_K1, {});
    assert.equal(r.ok, true);
    assert.equal(r.tableIds.length, 3);
    assert.equal(projectStore.get().undo.length, undo0 + 1, "tepat satu undo untuk satu penerapan");
    const it = projectStore.get().projects[p.id].items[0];
    assert.equal(it.volTables?.length, 3);
    assert.equal(it.activeVolTableId, it.volTables?.[0].id);
    for (const t of it.volTables ?? []) {
      assert.ok(t.outputColumnId, "setiap tabel punya satu keluaran");
      const out = t.columns.find((c) => c.id === t.outputColumnId);
      assert.equal(out?.type, "formula");
      const cell = t.rows[0].cells[t.outputColumnId as string];
      assert.match(cell.raw ?? "", /^=.*\d/, "rumus tersimpan sebagai ekspresi yang dapat diubah");
      assert.equal(typeof cell.value, "number");
    }
    approx(Number(it.volTables?.[0].rows[0].cells[it.volTables[0].outputColumnId as string].value), 4.32);
    approx(Number(it.volTables?.[1].rows[0].cells[it.volTables[1].outputColumnId as string].value), 57.6);
    const besi = it.volTables?.[2];
    const besiCell = besi?.rows[0].cells[besi.outputColumnId as string];
    approx(Number(besiCell?.value), 648);
    assert.match(besiCell?.msg ?? "", /Estimasi/);
    // Undo mengembalikan utuh.
    assert.equal(undo(), "Terapkan templat Kolom K1");
    const restored = projectStore.get().projects[p.id].items[0];
    assert.equal(restored.volTables, undefined);
    assert.equal(restored.activeVolTableId, undefined);
  });
});

test("terapkan templat ditolak utuh tanpa undo bila pratinjau bergalat atau pekerjaan tidak ada", () => {
  const tpl: VolumeTemplate = {
    id: "TPL-UJI", name: "Uji", group: "uji",
    inputs: [{ key: "q", label: "Q", unit: "m" }],
    outputs: [{ name: "Hasil", unit: "m²", expr: "q*2" }],
  };
  const p = proj([wi("WI-1")]);
  withProject(p, () => {
    const undo0 = projectStore.get().undo.length;
    assert.equal(applyTemplate("WI-1", tpl, {}), false);
    assert.equal(applyTemplate("WI-X", tpl, { q: 2 }), false);
    assert.equal(projectStore.get().undo.length, undo0, "tidak ada entri undo untuk penolakan");
    const it = projectStore.get().projects[p.id].items[0];
    assert.equal(it.volTables, undefined);
  });
});

test("terapkan ke tabel aktif (createRows:false): satu tabel, kolom rumus baru, satu undo", () => {
  const p = proj([wi("WI-1", { volTables: [table("VT-A")], activeVolTableId: "VT-A" })]);
  withProject(p, () => {
    const undo0 = projectStore.get().undo.length;
    assert.equal(applyTemplate("WI-1", TEMPLATE_K1, {}, { createRows: false }), true);
    assert.equal(projectStore.get().undo.length, undo0 + 1);
    const it = projectStore.get().projects[p.id].items[0];
    assert.equal(it.volTables?.length, 1);
    const t = it.volTables?.[0];
    assert.ok((t?.columns.length ?? 0) > 2, "kolom masukan dan keluaran ditambahkan");
    const formulaCols = (t?.columns ?? []).filter((c) => c.type === "formula");
    assert.ok(formulaCols.length >= 2);
    const added = formulaCols[formulaCols.length - 1];
    const cell = t?.rows[0].cells[added.id];
    approx(Number(cell?.value), 4.32);
  });
});

// ---------- pustaka pribadi ----------

test("simpan templat: definisi identik dipakai ulang (tanpa menggandakan sumber) dan hapus satu transaksi", () => {
  const p = proj([wi("WI-1")]);
  withProject(p, () => {
    const undo0 = projectStore.get().undo.length;
    const id = saveTemplate(TEMPLATE_K1);
    assert.equal(id, "TPL-K1");
    assert.equal(projectStore.get().undo.length, undo0 + 1);
    assert.equal(projectStore.get().projects[p.id].volumeTemplates?.length, 1);
    // Simpan lagi (nama berbeda, definisi sama) → ID yang sama, tanpa transaksi baru.
    const id2 = saveTemplate({ ...TEMPLATE_K1, name: "K1 salinan nama" });
    assert.equal(id2, "TPL-K1");
    assert.equal(projectStore.get().undo.length, undo0 + 1);
    assert.equal(projectStore.get().projects[p.id].volumeTemplates?.length, 1);
    // Ubah satu keluaran → pembaruan di tempat, bukan duplikat.
    const ubah: VolumeTemplate = { ...TEMPLATE_K1, outputs: TEMPLATE_K1.outputs.map((o, i) => (i === 0 ? { ...o, expr: `${o.expr}*1` } : o)) };
    assert.equal(saveTemplate(ubah), "TPL-K1");
    assert.equal(projectStore.get().projects[p.id].volumeTemplates?.length, 1);
    assert.notEqual(templateSignature(projectStore.get().projects[p.id].volumeTemplates![0]), templateSignature(TEMPLATE_K1));
    // Hapus.
    const undo1 = projectStore.get().undo.length;
    assert.equal(deleteTemplate("TPL-K1"), true);
    assert.equal(projectStore.get().undo.length, undo1 + 1);
    assert.equal(projectStore.get().projects[p.id].volumeTemplates, undefined);
    assert.equal(deleteTemplate("TPL-K1"), false);
  });
});

test("templat pribadi menang atas bawaan dengan ID sama; jejak pemakaian tpl terbaca", () => {
  const pribadi: VolumeTemplate = { ...TEMPLATE_K1, name: "K1 pribadi" };
  const all = allTemplates([pribadi]);
  assert.equal(all.find((t) => t.id === "TPL-K1")?.name, "K1 pribadi");
  assert.equal(all.filter((t) => t.id === "TPL-K1").length, 1);
  assert.equal(all.length, BUILTIN_TEMPLATES.length);
  const p = proj([wi("WI-1", { vol: [{ id: "VR-1", ket: "dari templat", kind: "n", n: 1, tpl: "TPL-K1" }] })]);
  assert.deepEqual(templateUsage(p, "TPL-K1"), [{ sheetId: "P-TPL", itemId: "WI-1", rowId: "VR-1" }]);
  assert.deepEqual(templateUsage(p, "TPL-LAIN"), []);
});
