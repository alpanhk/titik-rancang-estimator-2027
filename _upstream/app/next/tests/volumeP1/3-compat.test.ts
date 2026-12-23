// Uji A1 (P1) — kompatibilitas simpan/buka: roundtrip skema tunggal 6, multi O 7,
// P 8 (termasuk tabel fleksibel), impor rusak, data lama, pin/revisi, duplikasi remap, undo.
// Jalankan dari app/next: node tests/run-report-group.mjs tests/volumeP1/3-compat.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { addNode, enableMulti, replaceSheet } from "@/domain/multiO";
import { snapshotTermBasis } from "@/domain/revisionGuard";
import type { Project, ProjectInfo, SnapshotProyek, VolRow, VolumeTable, VolumeTemplate, WorkItem } from "@/domain/types";
import {
  MAX_SCHEMA,
  SCHEMA,
  duplicateProject,
  getProject,
  projectStore,
  redo,
  serializeProjectPayload,
  setActiveVolumeTable,
  setItemMeta,
  setVolumeCell,
  setVolumeSettings,
  setVolumeTable,
  setVolumeTemplates,
  setVolRows,
  undo,
  validateImported,
} from "@/state/project";
import { VOLUME_SCHEMA, hasVolumeData, migrateVolumeTables, validateVolumeProject, volumeTablesFromWire, volumeTablesToWire } from "@/domain/volumeP1";
import { MULTI_SCHEMA } from "@/domain/multiO";

const info = (name = "Proyek Uji"): ProjectInfo => ({
  name, lokasi: "Lampung", tahun: 2026, pemilik: "Pemilik", sumberHarga: "Survei", acuan: "AHSP",
  overhead: 5, profit: 10, ppn: 11, durasi: 28, minggu: 1, luas: 100, lantai: 2,
});

const wi = (id: string, level = 0, type: "group" | "item" = "item", extra: Partial<WorkItem> = {}): WorkItem => ({
  id, level, type, name: `Pekerjaan ${id}`,
  ...(type === "item" ? { unit: "m²", qty: 1, price: 1000 } : {}),
  ...extra,
});

function proj(items: WorkItem[] = [], extra: Partial<Project> = {}): Project {
  return { id: "P-UJI", info: info(), items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false, ...extra };
}

const pin: SnapshotProyek = {
  datasetId: "HSD-UJI", versiDatasetDipin: "2026.1", priceBookId: "PB-UJI", faktorSaatPin: 1.05,
  schemaVersion: "1.0.0",
  hargaEfektif: [{ resourceId: "RM-UJI", datasetId: "HSD-UJI", versiDataset: "2026.1", satuan: "kg", hargaDasarSaatPin: 1000, faktorSaatPin: 1.05, hargaEfektif: 1050, statusVerifikasiSaatPin: "verified" }],
  dikunciPada: "2026-12-18", hashSnapshot: "sha256-uji",
};

const k1: VolumeTemplate = {
  id: "TPL-K1", name: "Kolom K1", group: "struktur",
  inputs: [
    { key: "b", label: "Lebar", unit: "m", default: 0.3 },
    { key: "h", label: "Tinggi", unit: "m", default: 0.3 },
    { key: "L", label: "Panjang", unit: "m", default: 4 },
    { key: "n", label: "Jumlah", unit: "buah", default: 12 },
  ],
  outputs: [
    { name: "Beton K1", unit: "m³", expr: "b*h*L*n", kind: "plt" },
    { name: "Bekisting K1", unit: "m²", expr: "2*(b+h)*L*n", kind: "keliling" },
    { name: "Besi K1 (estimasi)", unit: "kg", expr: "b*h*L*n", kind: "faktor", ratio: 150, ratioUnit: "kg/m³", estimate: true },
  ],
};

const row = (id: string, extra: Partial<VolRow> = {}): VolRow => ({ id, ket: `rincian ${id}`, kind: "pl", n: 1, p: 2, l: 3, ...extra });

const vtable = (id = "VT-1"): VolumeTable => ({
  id, name: `Tabel ${id}`, schema: 1,
  columns: [
    { id: `${id}-C-P`, name: "Panjang", type: "number", unit: "m", dec: 2 },
    { id: `${id}-C-ISI`, name: "Isi", type: "formula", role: "output" },
  ],
  rows: [{ id: `${id}-R1`, cells: { [`${id}-C-P`]: { raw: "2,5", value: 2.5 }, [`${id}-C-ISI`]: { raw: "=2,5*2", value: 5 } } }],
  outputColumnId: `${id}-C-ISI`,
});

function reopen(p: Project): { project: Project; warnings: string[] } {
  const payload = JSON.parse(serializeProjectPayload(p)) as Record<string, unknown>;
  const r = validateImported(payload);
  assert.ok(typeof r !== "string", typeof r === "string" ? r : "");
  if (typeof r === "string") throw new Error(r);
  return r;
}

function install(p: Project): Project {
  projectStore.set({ projects: { [p.id]: p }, order: [p.id], activeId: p.id, dirty: {}, savedAt: {}, log: [], undo: [], redo: [] });
  const cur = getProject();
  assert.ok(cur);
  return cur;
}

const payloadOf = (p: Project) => JSON.parse(serializeProjectPayload(p)) as { schema?: number; project: Project };

// ---------- roundtrip ----------

test("roundtrip tunggal skema 6: qty/qtyExpr/BIM/HSD/pin/revisi/jejak utuh", () => {
  const p = proj(
    [
      wi("g1", 0, "group"),
      wi("i1", 1, "item", {
        qty: 2.5, qtyExpr: "=2*1,25", price: 120000, priceExpr: "=100000*1,2", ahsp: "TST.01",
        vol: [row("v1"), row("v2", { kind: "faktor", k: 150, src: "bim" })],
      }),
    ],
    {
      revision: 2, priceOv: { "RM-UJI": 1200 }, snapshotProyek: pin,
      bim: { source: "simulated", revision: 3 },
      priceTraces: [{
        resourceId: "RM-UJI", catalogVersion: "CAT-1", unit: "kg", effectiveBefore: null, effectiveAfter: 1050,
        origin: "pin", replacedOrigin: null, reason: "uji", decidedAt: "2026-12-18T00:00:00Z", rowIds: ["i1"],
      }],
    },
  );
  assert.equal(hasVolumeData(p), false);
  const payload = payloadOf(p);
  assert.equal(payload.schema, SCHEMA);
  const q = reopen(p).project;
  assert.equal(q.info.schema, SCHEMA);
  assert.deepEqual(q.items, p.items);
  assert.equal(q.revision, 2);
  assert.deepEqual(q.snapshotProyek, pin);
  assert.deepEqual(q.priceOv, { "RM-UJI": 1200 });
  assert.deepEqual(q.bim, { source: "simulated", revision: 3 });
  assert.equal(q.priceTraces?.length, 1);
  assert.equal(q.priceTraces?.[0].effectiveAfter, 1050);
  assert.equal(q.volume, undefined);
});

test("roundtrip O skema 7: semua sheet utuh, pin per sheet, aktif tidak dobel", () => {
  let p = enableMulti(proj([wi("a1", 0, "item", { vol: [row("va1")] })]), "RAB Utama");
  p = addNode(p, { id: "L1", parentId: null, kind: "lokasi", name: "Lampung Selatan", area: "3604" });
  p = addNode(p, { id: "G1", parentId: "L1", kind: "gedung", name: "Gedung Simulasi A" });
  p = addNode(p, { id: "R2", parentId: "G1", kind: "rab", name: "Struktur" });
  p = replaceSheet(p, "R2", { ...proj([wi("b1", 0, "item")], { revision: 1, snapshotProyek: pin }), id: p.id, info: p.info });
  const payload = payloadOf(p);
  assert.equal(payload.schema, MULTI_SCHEMA);
  const { project: q, warnings } = reopen(p);
  assert.deepEqual(warnings, []);
  assert.equal(q.info.schema, MULTI_SCHEMA);
  assert.deepEqual(validateVolumeProject(q), []);
  assert.equal(q.multiRab?.sheets["R2"].snapshotProyek?.hargaEfektif[0].hargaEfektif, 1050);
  assert.equal(q.multiRab?.sheets["R2"].revision, 1);
  assert.equal(q.items[0].vol?.[0].id, "va1");
  assert.equal(q.multiRab?.sheets["MN-1"], undefined);
});

test("roundtrip P skema 8: metadata, satuan, desimal, referensi, templat, pengaturan, tabel utuh", () => {
  const t1 = vtable("VT-A");
  const t2 = vtable("VT-B");
  const p = proj(
    [
      wi("g1", 0, "group", { meta: { lantai: "2", zona: "A" } }),
      wi("i1", 1, "item", {
        meta: { grid: "B-2", gambar: "S-05", revisi: "2", catatan: "kolom praktis" },
        vol: [
          row("v1", { unit: "cm", dec: 2 }),
          row("v2", { ref: { kind: "row", id: "v1", factor: 2, op: "kurang" }, tpl: "TPL-K1" }),
        ],
        volTables: [t1, t2],
        activeVolTableId: "VT-A",
      }),
    ],
    { volume: { unit: "cm", dec: 2 }, volumeTemplates: [k1] },
  );
  assert.equal(hasVolumeData(p), true);
  const payload = payloadOf(p);
  assert.equal(payload.schema, VOLUME_SCHEMA);
  const q = reopen(p).project;
  assert.deepEqual(q.items[0].meta, { lantai: "2", zona: "A" });
  assert.deepEqual(q.items[1].meta, { grid: "B-2", gambar: "S-05", revisi: "2", catatan: "kolom praktis" });
  assert.equal(q.items[1].vol?.[0].unit, "cm");
  assert.equal(q.items[1].vol?.[0].dec, 2);
  assert.deepEqual(q.items[1].vol?.[1].ref, { kind: "row", id: "v1", factor: 2, op: "kurang" });
  assert.equal(q.items[1].vol?.[1].tpl, "TPL-K1");
  assert.deepEqual(q.volume, { unit: "cm", dec: 2 });
  assert.equal(q.volumeTemplates?.[0].id, "TPL-K1");
  // tabel fleksibel: dua tabel, sel ekspresi asli + nilai, satu aktif
  assert.equal(q.items[1].volTables?.length, 2);
  assert.equal(q.items[1].activeVolTableId, "VT-A");
  assert.equal(q.items[1].volTables?.[0].rows[0].cells["VT-A-C-ISI"].raw, "=2,5*2");
  assert.equal(q.items[1].volTables?.[0].rows[0].cells["VT-A-C-ISI"].value, 5);
  // roundtrip kedua stabil: skema dan isi proyek identik (cap waktu ekspor tidak dibandingkan)
  const r1 = payloadOf(q);
  const r2 = payloadOf(q);
  assert.equal(r1.schema, r2.schema);
  assert.deepEqual(r1.project, r2.project);
  // wire Rust/TS juga roundtrip
  const wire = JSON.parse(JSON.stringify(volumeTablesToWire(q.items[1].volTables ?? [])));
  assert.deepEqual(volumeTablesFromWire(wire), q.items[1].volTables);
});

test("roundtrip P multi skema 8: data P di sheet nonaktif ikut terbawa", () => {
  let p = enableMulti(proj([wi("a1", 0, "item")]), "RAB Utama");
  p = addNode(p, { id: "R2", parentId: null, kind: "rab", name: "MEP" });
  p = replaceSheet(p, "R2", {
    ...proj([wi("b1", 0, "item", { meta: { zona: "Z" }, vol: [row("vb", { unit: "mm" })], volTables: [vtable("VT-M")], activeVolTableId: "VT-M" })], { volume: { dec: 1 } }),
    id: p.id,
    info: p.info,
  });
  assert.equal(payloadOf(p).schema, VOLUME_SCHEMA);
  const q = reopen(p).project;
  assert.deepEqual(q.multiRab?.sheets["R2"].items[0].meta, { zona: "Z" });
  assert.equal(q.multiRab?.sheets["R2"].items[0].vol?.[0].unit, "mm");
  assert.deepEqual(q.multiRab?.sheets["R2"].volume, { dec: 1 });
  assert.equal(q.multiRab?.sheets["R2"].items[0].volTables?.[0].id, "VT-M");
  assert.equal(q.multiRab?.activeId, "MN-1");
});

test("impor volTables bentuk lama: dimigrasikan ke tabel dengan peringatan, bukan dibuang", () => {
  const p = proj([wi("i1", 0, "item", { volTables: [row("v1"), row("v2", { unit: "cm" })] as unknown as VolumeTable[] })]);
  const payload = payloadOf(p);
  const r = validateImported(payload);
  assert.ok(typeof r !== "string", typeof r === "string" ? r : "");
  if (typeof r !== "string") {
    assert.ok(r.warnings.some((w) => /dimigrasikan/.test(w)), JSON.stringify(r.warnings));
    assert.equal(r.project.items[0].volTables?.[0].id, "VT-LEGACY");
  }
});

// ---------- impor rusak ----------

test("impor rusak: data P hadir-tapi-rusak ditolak utuh dengan alasan eksplisit", () => {
  const base = proj([wi("i1", 0, "item", { meta: { lantai: "1" }, vol: [row("v1", { unit: "cm", ref: { kind: "item", id: "i1" } })], volTables: [vtable()], activeVolTableId: "VT-1" })], {
    volume: { dec: 2 },
    volumeTemplates: [k1],
  });
  const msg = (mut: (x: { schema?: number; project: Project }) => void): string => {
    const x = payloadOf(base);
    mut(x);
    const r = validateImported(x);
    assert.equal(typeof r, "string");
    return r as string;
  };
  assert.match(msg((x) => { x.project.items[0].meta = { lantai: 3 as unknown as string }; }), /metadata lantai bukan teks/);
  assert.match(msg((x) => { x.project.items[0].meta = { tingkat: "1" } as never; }), /tak dikenal/);
  assert.match(msg((x) => { x.project.items[0].vol![0].unit = "km" as never; }), /satuan "km"/);
  assert.match(msg((x) => { x.project.items[0].vol![0].dec = 9; }), /desimal 9/);
  assert.match(msg((x) => { x.project.items[0].vol![0].ref = { kind: "item", id: "i1", factor: 0 }; }), /faktor referensi/);
  assert.match(msg((x) => { x.project.items[0].vol![0].ref = { kind: "x", id: "i1" } as never; }), /jenis referensi/);
  assert.match(msg((x) => { x.project.items[0].vol![0].tpl = " "; }), /kode templat/);
  assert.match(msg((x) => { x.project.volume = { unit: "km" } as never; }), /volume rusak/);
  assert.match(msg((x) => { x.project.volumeTemplates = [{ id: "T", name: "", group: "", inputs: [], outputs: [] }]; }), /volumeTemplates rusak/);
  // tabel fleksibel rusak
  assert.match(msg((x) => { x.project.items[0].volTables = "bukan" as never; }), /tabel volume rusak/);
  assert.match(msg((x) => { x.project.items[0].volTables![0].columns[0].type = "uang" as never; }), /tipe kolom/);
  assert.match(msg((x) => { x.project.items[0].volTables![0].rows[0].cells["TIDAK-ADA"] = { value: 1 }; }), /kolom tak dikenal/);
  assert.match(msg((x) => { x.project.items[0].activeVolTableId = "VT-HILANG"; }), /Data volume tidak sah/);
  // pin rusak tetap ditolak (perilaku lama dipertahankan)
  assert.match(msg((x) => { x.project.snapshotProyek = { ...pin, hargaEfektif: [] }; }), /snapshotProyek/);
});

// ---------- data lama ----------

test("kompatibilitas data lama: tanpa skema, info.schema lama, 6 dengan multi, 7 tanpa multi, MAX_SCHEMA + 1 ditolak", () => {
  const legacy = { project: { id: "P-LAMA", info: { name: "Lama", schema: 5 }, items: [{ id: "a", level: 0, type: "item", name: "A", unit: "m²", qty: 2, vol: [{ id: "v", ket: "", kind: "n", n: 2 }] }] } };
  const ok = validateImported(legacy);
  assert.ok(typeof ok !== "string", typeof ok === "string" ? ok : "");
  if (typeof ok !== "string") {
    assert.equal(ok.project.items[0].qty, 2);
    assert.equal(ok.project.info.schema, SCHEMA);
    assert.deepEqual(ok.project.items[0].vol?.[0], { id: "v", ket: "", kind: "n", n: 2 });
  }
  const single = payloadOf(proj([wi("a")]));
  const multi = payloadOf(enableMulti(proj([wi("a")])));
  const reject = (x: unknown, re: RegExp) => {
    const r = validateImported(x);
    assert.equal(typeof r, "string");
    assert.match(r as string, re);
  };
  reject({ ...single, schema: MULTI_SCHEMA }, /tidak berisi data multi/);
  reject({ ...multi, schema: SCHEMA }, /hanya boleh dibuka dari berkas skema/);
  reject({ ...single, schema: MAX_SCHEMA + 1 }, /lebih baru/);
  const noMultiSchema7 = { ...single, schema: MULTI_SCHEMA, project: { ...single.project, multiRab: undefined } };
  reject(noMultiSchema7, /tidak berisi data multi/);
  // skema 8 tanpa multi (tunggal berdata P) diterima
  const p8 = payloadOf(proj([wi("a", 0, "item", { meta: { zona: "A" } })]));
  assert.equal(p8.schema, VOLUME_SCHEMA);
  assert.ok(typeof validateImported(p8) !== "string");
});

// ---------- pin & revisi ----------

test("pin dan revisi tidak tersentuh edit volume; duplikasi menyalin pin, metadata, templat, tabel, dan remap referensi", () => {
  const t = vtable("VT-A");
  t.rows[0].cells["VT-A-C-ISI"] = { ...t.rows[0].cells["VT-A-C-ISI"], refIds: ["ra", "A"] };
  const p = proj(
    [
      wi("A", 0, "item", { vol: [row("ra", { ref: { kind: "item", id: "B" } })], volTables: [t], activeVolTableId: "VT-A" }),
      wi("B", 0, "item", { vol: [row("rb")] }),
      wi("C", 0, "item", { vol: [row("rc", { ref: { kind: "row", id: "ra", itemId: "A" } })] }),
    ],
    { revision: 3, snapshotProyek: pin, volume: { unit: "cm" }, volumeTemplates: [k1] },
  );
  install(p);
  assert.equal(setItemMeta("A", { lantai: "2" }), true);
  assert.equal(setVolRows("A", [row("ra", { ref: { kind: "item", id: "B" }, unit: "mm" })], "Ubah rincian"), undefined);
  const cur = getProject();
  assert.ok(cur);
  assert.equal(cur.revision, 3);
  assert.deepEqual(cur.snapshotProyek, pin);

  const nid = duplicateProject(cur.id);
  assert.ok(nid);
  const np = projectStore.get().projects[nid];
  assert.ok(np);
  assert.equal(np.revision, 3);
  assert.deepEqual(np.snapshotProyek, pin);
  assert.deepEqual(np.volume, { unit: "cm" });
  assert.equal(np.volumeTemplates?.[0].id, "TPL-K1");
  assert.deepEqual(np.items[0].meta, { lantai: "2" });
  const clonedB = np.items.find((i) => i.name === "Pekerjaan B");
  const clonedA = np.items.find((i) => i.name === "Pekerjaan A");
  const clonedC = np.items.find((i) => i.name === "Pekerjaan C");
  assert.ok(clonedA && clonedB && clonedC);
  assert.equal(clonedA.vol?.[0].ref?.id, clonedB.id);
  assert.equal(clonedC.vol?.[0].ref?.itemId, clonedA.id);
  assert.equal(clonedC.vol?.[0].ref?.id, clonedA.vol?.[0].id);
  // tidak ada referensi yang masih menunjuk id lama
  const newIds = new Set(np.items.map((i) => i.id));
  for (const it of np.items) for (const v of it.vol ?? []) if (v.ref?.kind === "item") assert.ok(newIds.has(v.ref.id));
  // tabel ikut tersalin dengan ID baru dan refIds yang di-remap
  const nt = clonedA.volTables?.[0];
  assert.ok(nt);
  assert.notEqual(nt.id, "VT-A");
  assert.equal(clonedA.activeVolTableId, nt.id);
  assert.deepEqual(nt.rows[0].cells[nt.outputColumnId!].refIds?.sort(), [clonedA.id, clonedA.vol?.[0].id].sort());
});

// ---------- undo ----------

test("undo/redo: metadata, pengaturan, templat, rincian, tabel, sel masing-masing satu transaksi", () => {
  const m = install(proj([wi("i1", 0, "item", { vol: [row("v1")] })]));
  assert.equal(setItemMeta("i1", { zona: "A", lantai: "3" }), true);
  assert.deepEqual(getProject()?.items[0].meta, { zona: "A", lantai: "3" });
  assert.equal(projectStore.get().undo.length, 1);
  assert.equal(undo(), "Ubah metadata pekerjaan");
  assert.equal(getProject()?.items[0].meta, undefined);
  assert.equal(redo(), "Ubah metadata pekerjaan");
  assert.deepEqual(getProject()?.items[0].meta, { zona: "A", lantai: "3" });

  assert.equal(setVolumeSettings({ unit: "cm" }), true);
  assert.equal(undo(), "Ubah pengaturan volume");
  assert.equal(getProject()?.volume, undefined);

  assert.equal(setVolumeTemplates([k1]), true);
  assert.equal(undo(), "Ubah templat volume");
  assert.equal(getProject()?.volumeTemplates, undefined);

  assert.equal(setVolRows("i1", [row("v1", { dec: 4 })], "Ubah desimal"), undefined);
  assert.equal(getProject()?.items[0].vol?.[0].dec, 4);
  assert.equal(undo(), "Ubah desimal");
  assert.equal(getProject()?.items[0].vol?.[0].dec, undefined);

  assert.equal(setVolumeTable("i1", vtable("VT-1")), true);
  assert.equal(getProject()?.items[0].volTables?.[0].id, "VT-1");
  assert.equal(getProject()?.items[0].activeVolTableId, "VT-1");
  assert.equal(undo(), "Ubah tabel volume");
  assert.equal(getProject()?.items[0].volTables, undefined);

  assert.equal(setVolumeTable("i1", vtable("VT-1")), true);
  assert.equal(setVolumeCell("i1", "VT-1", "VT-1-R1", "VT-1-C-ISI", { raw: "=3*3", value: 9 }), true);
  assert.equal(getProject()?.items[0].volTables?.[0].rows[0].cells["VT-1-C-ISI"].value, 9);
  assert.equal(undo(), "Ubah sel volume");
  assert.equal(getProject()?.items[0].volTables?.[0].rows[0].cells["VT-1-C-ISI"].value, 5);
  assert.equal(setActiveVolumeTable("i1", null), true);
  assert.equal(getProject()?.items[0].activeVolTableId, undefined);
  // proyek awal tidak berubah referensinya oleh transaksi
  assert.deepEqual(m.items[0].vol, [row("v1")]);
});

test("undo pada Multi-RAB: edit sheet aktif diurungkan tanpa berpindah sheet", () => {
  let p = enableMulti(proj([wi("a1", 0, "item")]), "RAB Utama");
  p = addNode(p, { id: "R2", parentId: null, kind: "rab", name: "MEP" });
  p = replaceSheet(p, "R2", { ...proj([wi("b1", 0, "item")]), id: p.id, info: p.info });
  install(p);
  // pindah ke R2 lewat penukaran isi (mutate biasa pada data uji) lalu edit
  projectStore.set({ activeId: "P-UJI" });
  const s = projectStore.get();
  const target = s.projects["P-UJI"].multiRab?.sheets["R2"];
  assert.ok(target);
  const active = { ...s.projects["P-UJI"], multiRab: { ...s.projects["P-UJI"].multiRab!, activeId: "R2", sheets: { "MN-1": (({ multiRab: _m, ...rest }) => rest)(s.projects["P-UJI"]) } } };
  projectStore.set({ projects: { ...s.projects, "P-UJI": { ...active, ...target, multiRab: active.multiRab } }, undo: [], redo: [] });
  assert.equal(getProject()?.items[0].id, "b1");
  assert.equal(setItemMeta("b1", { gambar: "E-1" }), true);
  assert.equal(undo(), "Ubah metadata pekerjaan");
  assert.equal(getProject()?.multiRab?.activeId, "R2");
  assert.equal(getProject()?.items[0].meta, undefined);
  assert.equal(getProject()?.multiRab?.sheets["MN-1"].items[0].id, "a1");
});

test("revision guard: perubahan volume pekerjaan tertermin ditolak tanpa entri undo", () => {
  const base = proj([wi("g1", 0, "group"), wi("i1", 1, "item", { unit: "m²", qty: 2, price: 120000 })], {
    sched: { g1: { start: 0, dur: 2 } },
  });
  const withOpname: Project = { ...base, commercial: { opname: [{ id: "OP1", week: 1, activityId: "g1", pct: 100, note: "" }], terms: [], payments: [], actualEntries: [] } };
  const basis = snapshotTermBasis(withOpname, 1);
  assert.ok(Object.keys(basis).length > 0);
  const withTerm: Project = {
    ...withOpname,
    commercial: {
      retentionPct: 10, downPaymentPct: 0,
      opname: [{ id: "OP1", week: 1, activityId: "g1", pct: 100, note: "" }],
      terms: [{ id: "TRM1", name: "Termin 1", week: 1, gross: 120000, retention: 12000, downPayment: 0, previous: 0, net: 108000, basis }],
      payments: [], actualEntries: [],
    },
  };
  install(withTerm);
  const before = getProject();
  setVolRows("i1", [row("v1", { p: 99 })], "Ubah volume tertermin");
  assert.equal(getProject(), before);
  assert.equal(projectStore.get().undo.length, 0);
  // metadata bukan dasar termin → tetap boleh
  assert.equal(setItemMeta("i1", { catatan: "tinjau" }), true);
});
