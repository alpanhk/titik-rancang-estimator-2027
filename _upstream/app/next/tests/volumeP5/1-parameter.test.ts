// Uji P5 (A5) bagian 1 — katalog parameter bersama: normalisasi, keunikan nama/alias,
// pencarian, katalog dari kolom (tanpa menggandakan sumber), dependensi/hapus, dan
// penambahan parameter ke tabel sebagai SATU transaksi.
// Jalankan dari app/next: node tests/volumeP5/run.mjs tests/volumeP5/1-parameter.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Project, ProjectInfo, VolumeTable, WorkItem } from "@/domain/types";
import { projectStore } from "@/state/project";
import {
  addParameterToTable,
  addParametersToTable,
  canDeleteParameter,
  collectProjectParameters,
  mergeParameters,
  newVolumeParamId,
  normalizeVolumeParameter,
  parameterDependencies,
  parameterNameConflict,
  parameterUsages,
  scopeOfUsages,
  searchParameters,
  validateParameterCatalog,
  type ParameterUsage,
  type VolumeParameter,
} from "@/domain/volumeP5";

const info = (name = "Proyek P5"): ProjectInfo => ({
  name, lokasi: "", tahun: 2026, pemilik: "", sumberHarga: "", acuan: "",
  overhead: 0, profit: 0, ppn: 11, durasi: 7, minggu: 0, luas: 0, lantai: 1,
});
const proj = (items: WorkItem[] = [], extra: Partial<Project> = {}): Project =>
  ({ id: "P-P5", info: info(), items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false, ...extra });
const wi = (id: string, extra: Partial<WorkItem> = {}): WorkItem => ({ id, level: 0, type: "item", name: `Pekerjaan ${id}`, unit: "m²", ...extra });
const col = (id: string, paramId: string, name: string, extra: Partial<VolumeTable["columns"][number]> = {}) =>
  ({ id, paramId, name, type: "number", unit: "m", ...extra }) as VolumeTable["columns"][number];
const table = (id: string, columns: VolumeTable["columns"], extra: Partial<VolumeTable> = {}): VolumeTable =>
  ({ id, name: `Tabel ${id}`, schema: 1, columns, rows: [{ id: `${id}-R1`, cells: {} }], ...extra });

const PARAM: VolumeParameter = { paramId: "VPM-1", name: "Tebal dinding", type: "number", unit: "m", dec: 2, scope: "item", scopeId: "WI-1" };

function withProject<T>(p: Project, fn: () => T): T {
  const s0 = projectStore.get();
  try {
    projectStore.set({ projects: { [p.id]: p }, order: [p.id], activeId: p.id, dirty: {}, savedAt: {}, log: [], undo: [], redo: [] });
    return fn();
  } finally {
    projectStore.set({ projects: s0.projects, order: s0.order, activeId: s0.activeId, dirty: s0.dirty, savedAt: s0.savedAt, log: s0.log, undo: [], redo: [] });
  }
}

// ---------- normalisasi ----------

test("parameter: bentuk sah dinormalisasi, bentuk rusak ditolak dengan alasan", () => {
  const ok = normalizeVolumeParameter({
    paramId: "VPM-1", name: "  Tebal dinding ", aliases: ["t dinding"], type: "number", unit: " m ", dec: 2,
    scope: "item", scopeId: "WI-1", source: "A-05", revision: "2",
  });
  assert.ok(typeof ok === "object", String(ok));
  if (typeof ok !== "string") {
    assert.equal(ok.name, "Tebal dinding");
    assert.deepEqual(ok.aliases, ["t dinding"]);
    assert.equal(ok.unit, "m");
    assert.equal(ok.scope, "item");
    assert.equal(ok.source, "A-05");
  }
  const cases: [Record<string, unknown>, RegExp][] = [
    [{}, /paramId/],
    [{ paramId: "x", name: "", type: "number", scope: "item" }, /nama parameter/],
    [{ paramId: "x", name: "a", type: "uang", scope: "item" }, /tipe parameter/],
    [{ paramId: "x", name: "a", type: "number", scope: "planet" }, /lingkup parameter/],
    [{ paramId: "x", name: "a", type: "number", scope: "item", dec: 9 }, /presisi/],
    [{ paramId: "x", name: "a", type: "choice", scope: "item" }, /tanpa options/],
    [{ paramId: "x", name: "a", type: "unit", scope: "item" }, /wajib punya satuan/],
    [{ paramId: "x", name: "a", type: "number", scope: "item", options: ["z"] }, /options hanya/],
    [{ paramId: "x", name: "a", type: "number", scope: "item", aliases: ["A", "a"] }, /ganda/],
    [{ paramId: "x", name: "a", type: "number", scope: "item", lain: 1 }, /tak dikenal/],
  ];
  for (const [raw, re] of cases) {
    const r = normalizeVolumeParameter(raw);
    assert.equal(typeof r, "string", JSON.stringify(raw));
    assert.match(r as string, re, JSON.stringify(raw));
  }
});

test("parameter: nama/alias unik lintas katalog dan ID parameter ganda terdeteksi", () => {
  const a: VolumeParameter = { paramId: "VPM-A", name: "Panjang", type: "number", scope: "project" };
  const b: VolumeParameter = { paramId: "VPM-B", name: "Lebar", aliases: ["l"], type: "number", scope: "project" };
  assert.equal(parameterNameConflict([a, b], { paramId: "VPM-C", name: " panjang ", type: "number", scope: "project" })?.paramId, "VPM-A");
  assert.equal(parameterNameConflict([a, b], { paramId: "VPM-C", name: "L", type: "number", scope: "project" })?.paramId, "VPM-B");
  assert.equal(parameterNameConflict([a, b], { paramId: "VPM-A", name: "Panjang", type: "number", scope: "project" }), null);
  const issues = validateParameterCatalog([a, a, { paramId: "VPM-D", name: "panjang", type: "number", scope: "project" }]);
  assert.ok(issues.some((i) => /ID parameter ganda/.test(i.msg)), JSON.stringify(issues));
  assert.ok(issues.some((i) => /bentrok/.test(i.msg)), JSON.stringify(issues));
});

// ---------- pencarian ----------

test("cari parameter yang sudah ada: nama, alias, satuan, sumber, revisi; peringkat stabil", () => {
  const list: VolumeParameter[] = [
    { paramId: "VPM-1", name: "Tebal dinding", type: "number", unit: "m", source: "A-05", revision: "2", scope: "item" },
    { paramId: "VPM-2", name: "Dinding bersih", aliases: ["luas dinding"], type: "number", unit: "m²", scope: "rab" },
    { paramId: "VPM-3", name: "Panjang balok", type: "number", unit: "m", source: "S-02", scope: "gedung" },
  ];
  assert.deepEqual(searchParameters(list, "").map((x) => x.paramId), ["VPM-1", "VPM-2", "VPM-3"]);
  assert.deepEqual(searchParameters(list, "dinding").map((x) => x.paramId), ["VPM-2", "VPM-1"]);
  assert.deepEqual(searchParameters(list, "luas").map((x) => x.paramId), ["VPM-2"]);
  assert.deepEqual(searchParameters(list, "m2").map((x) => x.paramId), ["VPM-2"]);
  assert.deepEqual(searchParameters(list, "a-05").map((x) => x.paramId), ["VPM-1"]);
  assert.deepEqual(searchParameters(list, "revisi 2").map((x) => x.paramId), ["VPM-1"]);
  assert.deepEqual(searchParameters(list, "tidak ada").map((x) => x.paramId), []);
  // Nama berawalan kueri di atas alias yang memuat kueri.
  assert.deepEqual(searchParameters(list, "panjang").map((x) => x.paramId), ["VPM-3"]);
});

// ---------- katalog dari kolom ----------

test("katalog: satu paramId dipakai banyak tabel = satu entri (tanpa menggandakan sumber)", () => {
  const p = proj([
    wi("WI-1", { volTables: [table("VT-1", [col("VC-1", "VPM-1", "Tebal dinding")])] }),
    wi("WI-2", { volTables: [table("VT-2", [col("VC-2", "VPM-1", "Tebal Dinding (cm)", { unit: "cm" })])] }),
  ]);
  const cat = collectProjectParameters(p);
  assert.equal(cat.length, 1);
  assert.equal(cat[0].paramId, "VPM-1");
  assert.equal(cat[0].name, "Tebal dinding");
  assert.deepEqual(cat[0].aliases, ["Tebal Dinding (cm)"]);
  assert.equal(cat[0].scope, "rab");
  const usages = parameterUsages(p).get("VPM-1") ?? [];
  assert.equal(usages.length, 2);
  assert.deepEqual(usages.map((u) => u.columnId), ["VC-1", "VC-2"]);
  // Parameter eksplisit (mis. baru dibuat sesi ini) menimpa medan skalar turunan.
  const merged = collectProjectParameters(p, [{ paramId: "VPM-1", name: "Tebal d", aliases: ["td"], type: "number", unit: "m", scope: "item", scopeId: "WI-1", source: "A-09" }]);
  assert.equal(merged[0].name, "Tebal d");
  assert.equal(merged[0].scopeId, "WI-1");
  assert.equal(merged[0].source, "A-09");
  assert.ok((merged[0].aliases ?? []).includes("td"));
  assert.ok((merged[0].aliases ?? []).includes("Tebal Dinding (cm)"));
});

test("lingkup parameter: item → lantai → RAB → gedung → proyek", () => {
  const u = (x: Partial<ParameterUsage>): ParameterUsage => ({
    sheetId: "S1", sheetName: "RAB", itemId: "WI-1", itemName: "A", tableId: "T1", tableName: "t",
    columnId: "C1", columnName: "p", columnType: "number", hidden: false, locked: false, ...x,
  });
  assert.deepEqual(scopeOfUsages([u({})]), { scope: "item", scopeId: "WI-1" });
  assert.deepEqual(scopeOfUsages([u({}), u({ itemId: "WI-2", lantai: "3" }), u({ itemId: "WI-3", lantai: "3" })]), { scope: "lantai", scopeId: "3" });
  assert.deepEqual(scopeOfUsages([u({}), u({ itemId: "WI-2" })]), { scope: "rab", scopeId: "S1" });
  assert.deepEqual(scopeOfUsages([u({}), u({ sheetId: "S2", gedungId: "G1" }), u({ gedungId: "G1" })]), { scope: "gedung", scopeId: "G1" });
  assert.deepEqual(scopeOfUsages([u({}), u({ sheetId: "S2" })]), { scope: "project" });
  assert.deepEqual(scopeOfUsages([]), { scope: "project" });
});

test("mergeParameters: medan over menang, alias digabung unik, urutan stabil", () => {
  const a: VolumeParameter = { paramId: "V1", name: "A", aliases: ["x"], type: "number", scope: "project" };
  const b: VolumeParameter = { paramId: "V2", name: "B", type: "text", scope: "rab" };
  const a2: VolumeParameter = { paramId: "V1", name: "A+", aliases: ["x", "y"], type: "number", unit: "m", scope: "item" };
  const m = mergeParameters([a, b], [a2]);
  assert.deepEqual(m.map((x) => x.paramId), ["V1", "V2"]);
  assert.equal(m[0].name, "A+");
  assert.equal(m[0].unit, "m");
  assert.equal(m[0].scope, "item");
  assert.deepEqual(m[0].aliases, ["x", "y"]);
});

test("hapus parameter permanen diblokir selama masih dirujuk kolom", () => {
  const p = proj([wi("WI-1", { volTables: [table("VT-1", [col("VC-1", "VPM-1", "Tebal")])] })]);
  const blocked = canDeleteParameter(p, "VPM-1");
  assert.equal(blocked.allowed, false);
  assert.match(blocked.reason ?? "", /masih dipakai 1 kolom/);
  assert.equal(parameterDependencies(p, "VPM-1").length, 1);
  assert.equal(canDeleteParameter(p, "VPM-X").allowed, true);
});

// ---------- tambah ke tabel ----------

test("tambah parameter ke tabel: ID kolom ≠ paramId, satu transaksi, duplikat dicegah", () => {
  const p = proj([wi("WI-1", { volTables: [table("VT-1", [col("VC-0", "VPM-0", "Awal")])] })]);
  withProject(p, () => {
    const undo0 = projectStore.get().undo.length;
    const cid = addParameterToTable("WI-1", "VT-1", PARAM);
    assert.ok(cid, "kolom baru harus dibuat");
    assert.notEqual(cid, PARAM.paramId, "ID kolom tidak boleh sama dengan ID parameter");
    assert.equal(projectStore.get().undo.length, undo0 + 1, "tepat satu undo");
    const it = projectStore.get().projects[p.id].items[0];
    const c = it.volTables?.[0].columns.find((x) => x.id === cid);
    assert.ok(c);
    assert.equal(c?.paramId, PARAM.paramId);
    assert.equal(c?.name, PARAM.name);
    assert.equal(c?.type, PARAM.type);
    assert.equal(c?.unit, PARAM.unit);
    // Duplikat: parameter yang sama tidak ditambahkan lagi dan tidak menambah undo.
    const again = addParameterToTable("WI-1", "VT-1", PARAM);
    assert.equal(again, null);
    assert.equal(projectStore.get().undo.length, undo0 + 1);
    // Tabel tidak ada → null tanpa transaksi.
    assert.equal(addParameterToTable("WI-1", "VT-X", PARAM), null);
    assert.equal(addParameterToTable("WI-X", "VT-1", PARAM), null);
    assert.equal(projectStore.get().undo.length, undo0 + 1);
  });
});

test("tambah banyak parameter: satu undo, bentuk tidak sah dilewati, batas kolom dihormati", () => {
  const p = proj([wi("WI-1", { volTables: [table("VT-1", [col("VC-0", "VPM-0", "Awal")])] })]);
  withProject(p, () => {
    const undo0 = projectStore.get().undo.length;
    const ids = addParametersToTable("WI-1", "VT-1", [
      { paramId: "VPM-2", name: "Lebar", type: "number", unit: "m", scope: "item" },
      { paramId: "VPM-3", name: "Mutu", type: "choice", options: ["K-225", "K-300"], scope: "item" },
      { paramId: "VPM-4", name: "Rusak", type: "unit", scope: "item" }, // tipe satuan tanpa satuan → dilewati
      { paramId: "VPM-2", name: "Lebar lagi", type: "number", scope: "item" }, // ganda dalam satu panggilan → dilewati
    ]);
    assert.equal(ids.length, 2);
    assert.equal(projectStore.get().undo.length, undo0 + 1);
    const cols = projectStore.get().projects[p.id].items[0].volTables?.[0].columns ?? [];
    assert.equal(cols.length, 3);
    assert.ok(cols.some((c) => c.paramId === "VPM-3" && c.type === "choice" && c.options?.length === 2));
  });
});

test("ID parameter baru stabil, unik terhadap daftar terpakai, dan sah", () => {
  const a = newVolumeParamId();
  assert.match(a, /^VPM-/);
  assert.equal(typeof normalizeVolumeParameter({ paramId: a, name: "X", type: "number", scope: "project" }), "object");
  const taken = new Set([a, `${a}-X`]);
  const b = newVolumeParamId(taken);
  assert.ok(!taken.has(b));
});
