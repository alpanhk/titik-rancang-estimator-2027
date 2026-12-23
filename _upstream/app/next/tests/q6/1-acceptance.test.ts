// Uji Q6 (III-D ADVANCED FLEXIBLE VOLUME WORKSHEET) — matriks penerimaan:
// perhitungan preset dan sepenuhnya kustom, entri kuantitas langsung, banyak
// parameter dan tabel, nama kolom sendiri, parameter dapat dipakai ulang/dibagi,
// rumus pengguna, uraian teks, gambar acuan, kuantitas positif dan pengurangan
// negatif, koefisien, pengulangan, satuan, hasil terhitung; kolom
// ADD/REMOVE/HIDE/SHOW/REORDER/RESIZE/RENAME/RESTORE yang tidak mengubah data;
// serta verifikasi wajib 12 × 3,5 − 2,1 − 3,6 = 36,3 m² → ganti pintu 2,1 ke
// 2,4 = 36,0 m² → dua sisi = 72,0 m² → sembunyikan parameter pintu tetap 72,0 m²,
// diulang setelah undo, redo, pengurutan ulang, simpan, buka ulang, pindah
// gedung dan duplikasi sheet.
// Jalankan dari app/next: node tests/run-report-group.mjs tests/q6/1-acceptance.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Project, ProjectInfo, VolumeTable, WorkItem } from "@/domain/types";
import { compute } from "@/domain/compute";
import { inheritedItemMeta } from "@/domain/volumeP1";
import {
  FORMULA_PRESETS,
  VOL_STANDARD_COLUMN_ID,
  applyPrefsToTable,
  columnDeleteBlockers,
  evaluateTable,
  hideColumn,
  locationHint,
  moveColumnInTable,
  newVolumeWorksheet,
  outputSummary,
  removeColumnPermanently,
  renameColumn,
  restoreDefaultColumns,
  setColumnWidthInTable,
  showColumn,
  visibleColumns,
  withCellText,
} from "@/domain/volumeP2";
import {
  TEMPLATE_DINDING,
  addParameterToTable,
  collectProjectParameters,
  parameterUsages,
  previewOk,
  previewTemplate,
  type VolumeParameter,
} from "@/domain/volumeP5";
import { addNode, enableMulti, switchSheet } from "@/domain/multiO";
import { duplikatSheet5 } from "@/domain/multiO5";
import {
  mutateMulti,
  projectStore,
  redo,
  serializeProjectPayload,
  setActiveVolumeTable,
  setVolumeTable,
  undo,
  validateImported,
} from "@/state/project";

const approx = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);

const info = (name = "Proyek Q6"): ProjectInfo => ({
  name, lokasi: "", tahun: 2026, pemilik: "", sumberHarga: "", acuan: "",
  overhead: 0, profit: 0, ppn: 11, durasi: 7, minggu: 0, luas: 0, lantai: 1,
});
const proj = (items: WorkItem[] = [], extra: Partial<Project> = {}): Project =>
  ({ id: "P-Q6", info: info(), items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false, ...extra });
const item = (id: string, extra: Partial<WorkItem> = {}): WorkItem =>
  ({ id, level: 0, type: "item", name: `Pekerjaan ${id}`, unit: "m²", ...extra });

/** Isi sel satu baris berurutan; rumus sebaiknya terakhir agar cache awal masuk akal. */
function isi(t: VolumeTable, values: Record<string, string>, row = 0): VolumeTable {
  let x = t;
  for (const [columnId, text] of Object.entries(values)) x = withCellText(x, row, columnId, text);
  return x;
}

/** Segarkan cache sel dari raw memakai evaluator produksi (bukan menimpa raw). */
function segarkan(t: VolumeTable): VolumeTable {
  const ev = evaluateTable(t);
  return { ...t, rows: t.rows.map((r, i) => ({ ...r, cells: { ...r.cells, ...ev.rows[i].cells } })) };
}

const nilai = (t: VolumeTable): number => outputSummary(t).value;
const dataSel = (t: VolumeTable): string =>
  JSON.stringify(t.rows.map((r) => Object.fromEntries(Object.entries(r.cells).sort(([a], [b]) => a.localeCompare(b)))));

const dindingTable = (id = "VT-1", rowId = "VTR-1"): VolumeTable => ({
  id,
  name: "Dinding kamar",
  schema: 1,
  columns: [
    { id: "VC-P", name: "P", type: "number", unit: "m", role: "dimension" },
    { id: "VC-L", name: "L", type: "number", unit: "m", role: "dimension" },
    { id: "VC-PINTU", name: "Pintu", type: "number", unit: "m²", role: "input" },
    { id: "VC-JENDELA", name: "Jendela", type: "number", unit: "m²", role: "input" },
    { id: "VC-SISI", name: "Sisi", type: "number", role: "input" },
    { id: "VC-KET", name: "Keterangan", type: "text", role: "meta" },
    { id: "VC-OUT", name: "Volume", type: "formula", unit: "m²", role: "output" },
  ],
  rows: [{ id: rowId, cells: {} }],
  outputColumnId: "VC-OUT",
});

const RUMUS = "=(VC-P*VC-L-VC-PINTU-VC-JENDELA)*VC-SISI";

/** Tabel awal verifikasi wajib: 12 × 3,5 − 2,1 − 3,6 = 36,3 m². */
const dasar = (): VolumeTable =>
  segarkan(isi(dindingTable(), {
    "VC-P": "12",
    "VC-L": "3,5",
    "VC-PINTU": "2,1",
    "VC-JENDELA": "3,6",
    "VC-SISI": "1",
    "VC-KET": "Dinding kamar lantai 1",
    "VC-OUT": RUMUS,
  }));

/** Tabel akhir verifikasi: pintu 2,4 · dua sisi · parameter pintu disembunyikan = 72,0 m². */
const finalTable = (): VolumeTable =>
  hideColumn(
    segarkan(isi(dindingTable(), {
      "VC-P": "12",
      "VC-L": "3,5",
      "VC-PINTU": "2,4",
      "VC-JENDELA": "3,6",
      "VC-SISI": "2",
      "VC-KET": "Dinding kamar dua sisi",
      "VC-OUT": RUMUS,
    })),
    "VC-PINTU",
  );

const tableB = (): VolumeTable => ({
  id: "VT-B",
  name: "Dinding B",
  schema: 1,
  columns: [
    { id: "VC-BP", name: "P", type: "number", unit: "m" },
    { id: "VC-BL", name: "L", type: "number", unit: "m" },
    { id: "VC-BOUT", name: "Volume", type: "formula", unit: "m²", role: "output" },
  ],
  rows: [{ id: "VTR-B1", cells: { "VC-BP": { value: 10 }, "VC-BL": { value: 1 }, "VC-BOUT": { raw: "=VC-BP*VC-BL", value: 10 } } }],
  outputColumnId: "VC-BOUT",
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

const current = (): Project => projectStore.get().projects["P-Q6"];
const firstTableOf = (p: Project): VolumeTable => {
  for (const it of p.items) {
    const tables = it.volTables ?? [];
    if (!tables.length) continue;
    return tables.find((t) => t.id === it.activeVolTableId) ?? tables[0];
  }
  throw new Error("tidak ada tabel volume");
};

// ---------- 1. preset & kustom ----------

test("Q6-01 preset 12 kolom, preset rumus opsional, dan perhitungan sepenuhnya kustom", () => {
  // Preset worksheet 12 kolom standar dengan rumus bawaan yang dapat diubah.
  let s = newVolumeWorksheet({ id: "VT-STD", name: "Worksheet standar" });
  assert.equal(s.columns.length, 12);
  s = isi(s, {
    [VOL_STANDARD_COLUMN_ID.pjg]: "12",
    [VOL_STANDARD_COLUMN_ID.lbr]: "3,5",
    [VOL_STANDARD_COLUMN_ID.luasIsi]: "=PJG*LBR",
    [VOL_STANDARD_COLUMN_ID.jml]: "1",
    [VOL_STANDARD_COLUMN_ID.koef]: "1",
    [VOL_STANDARD_COLUMN_ID.isi]: "=LUAS_ISI*JML*KOEFISIEN",
    [VOL_STANDARD_COLUMN_ID.volume]: "=ISI",
  });
  approx(nilai(s), 42);
  const presetLuas = FORMULA_PRESETS.find((x) => x.id === "luas");
  assert.ok(presetLuas, "preset Luas P×L tersedia");
  const sPreset = isi(newVolumeWorksheet({ id: "VT-PRESET" }), {
    [VOL_STANDARD_COLUMN_ID.pjg]: "12",
    [VOL_STANDARD_COLUMN_ID.lbr]: "3,5",
    [VOL_STANDARD_COLUMN_ID.luasIsi]: presetLuas!.expr,
    [VOL_STANDARD_COLUMN_ID.volume]: "=LUAS_ISI",
  });
  approx(nilai(sPreset), 42);

  // Sepenuhnya kustom: nama kolom sendiri, tanpa profil standar.
  const kustom = dasar();
  assert.equal(kustom.columns.some((c) => c.id.startsWith("VCSTD-")), false);
  approx(nilai(kustom), 36.3);
});

test("Q6-02 templat preset dinding: 36,3 m² lalu dua sisi 72,6 m²; pintu 2,4 → 36,0 dan 72,0 m²", () => {
  const input = { pjg: 12, tinggi: 3.5, sisi: 1, jmlPintu: 1, lebarPintu: 2.1, tinggiPintu: 1, jmlJendela: 1, lebarJendela: 3.6, tinggiJendela: 1 };
  const satuSisi = previewTemplate(TEMPLATE_DINDING, input);
  assert.equal(previewOk(satuSisi), true, JSON.stringify(satuSisi.issues));
  approx(satuSisi.outputs.find((o) => o.output.name === "Luas dinding")!.value, 36.3);
  // Keluaran "Plesteran 2 sisi" sudah mengalikan dua sisi; masukan sisi tetap 1.
  approx(satuSisi.outputs.find((o) => o.output.name === "Plesteran 2 sisi")!.value, 72.6);
  const pintuBaru = previewTemplate(TEMPLATE_DINDING, { ...input, lebarPintu: 2.4 });
  approx(pintuBaru.outputs.find((o) => o.output.name === "Luas dinding")!.value, 36.0);
  approx(pintuBaru.outputs.find((o) => o.output.name === "Plesteran 2 sisi")!.value, 72.0);
});

// ---------- 3. verifikasi wajib ----------

test("Q6-03 verifikasi wajib: 36,3 → 36,0 → dua sisi 72,0 → sembunyikan pintu tetap 72,0", () => {
  const t0 = dasar();
  approx(nilai(t0), 36.3);

  const t1 = segarkan(withCellText(t0, 0, "VC-PINTU", "2,4"));
  approx(nilai(t1), 36.0);

  const t2 = segarkan(withCellText(t1, 0, "VC-SISI", "2"));
  approx(nilai(t2), 72.0);

  const t3 = hideColumn(t2, "VC-PINTU");
  approx(nilai(t3), 72.0);
  assert.equal(visibleColumns(t3).some((c) => c.id === "VC-PINTU"), false, "kolom pintu tidak tampil");
  assert.deepEqual(t3.rows[0].cells["VC-PINTU"], t2.rows[0].cells["VC-PINTU"], "data pintu tetap utuh saat disembunyikan");
  assert.equal(dataSel(t3), dataSel(t2), "menyembunyikan kolom tidak mengubah satu sel pun");

  const t4 = showColumn(t3, "VC-PINTU");
  approx(nilai(t4), 72.0);
  assert.equal(visibleColumns(t4).some((c) => c.id === "VC-PINTU"), true);
});

// ---------- 4. kolom ----------

test("Q6-04 kolom ADD/REMOVE/HIDE/SHOW/REORDER/RESIZE/RENAME/RESTORE tidak mengubah data", () => {
  const t0 = dasar();
  const dataAsli = (t: VolumeTable): string =>
    JSON.stringify(t.rows.map((r) => Object.fromEntries(Object.entries(r.cells).filter(([k]) => t0.columns.some((c) => c.id === k)).sort(([a], [b]) => a.localeCompare(b)))));
  const data0 = dataAsli(t0);

  // ADD: dua kolom baru — satu teks berisi data, satu kosong untuk dihapus.
  const ditambah: VolumeTable = {
    ...t0,
    columns: [...t0.columns, { id: "VC-CAT", name: "Catatan", type: "text" }, { id: "VC-SEMENTARA", name: "Sementara", type: "number" }],
  };
  const t1 = segarkan(withCellText(ditambah, 0, "VC-CAT", "bahan bata ringan"));
  approx(nilai(t1), 36.3);

  // REMOVE: keluaran aktif dan kolom berisi data diblokir; kolom kosong boleh dihapus.
  assert.ok(columnDeleteBlockers(t1, "VC-OUT").some((x) => /keluaran/.test(x)));
  assert.ok(columnDeleteBlockers(t1, "VC-PINTU").some((x) => /berisi data/.test(x)));
  assert.deepEqual(columnDeleteBlockers(t1, "VC-SEMENTARA"), []);
  const t2 = removeColumnPermanently(t1, "VC-SEMENTARA");
  assert.equal(t2.columns.some((c) => c.id === "VC-SEMENTARA"), false);
  approx(nilai(t2), 36.3);

  // HIDE / SHOW.
  const t3 = hideColumn(t2, "VC-JENDELA");
  assert.equal(visibleColumns(t3).some((c) => c.id === "VC-JENDELA"), false);
  approx(nilai(t3), 36.3);

  // REORDER: kolom pintu digeser satu posisi; identitas dan alamat logis tetap.
  const t4 = moveColumnInTable(t3, "VC-PINTU", -1);
  assert.equal(t4.columns.findIndex((c) => c.id === "VC-PINTU"), 1);
  approx(nilai(t4), 36.3);

  // RESIZE.
  const t5 = setColumnWidthInTable(t4, "VC-P", 140);
  assert.equal(t5.columns.find((c) => c.id === "VC-P")?.width, 140);
  approx(nilai(t5), 36.3);

  // RENAME: nama tampil berubah, ID stabil, rumus berbasis ID tetap sah.
  const t6 = renameColumn(t5, "VC-PINTU", "Pintu utama");
  assert.equal(t6.columns.find((c) => c.id === "VC-PINTU")?.name, "Pintu utama");
  approx(nilai(t6), 36.3);

  // RESTORE: kolom tersembunyi tampil kembali, data sama.
  const t7 = applyPrefsToTable(t6, restoreDefaultColumns(t6));
  assert.equal(visibleColumns(t7).some((c) => c.id === "VC-JENDELA"), true);
  approx(nilai(t7), 36.3);
  assert.equal(t7.rows[0].cells["VC-CAT"].value, "bahan bata ringan", "kolom teks tambahan tetap utuh");
  assert.equal(dataAsli(t7), data0, "data kolom asli tidak berubah oleh seluruh operasi tampilan");
});

// ---------- 5. parameter & banyak tabel ----------

test("Q6-05 parameter dipakai ulang/dibagi antar tabel dan banyak tabel; tabel aktif menentukan RAB", () => {
  const paramPintu: VolumeParameter = { paramId: "VPM-PINTU", name: "Pintu", type: "number", unit: "m²", scope: "item" };
  const tA: VolumeTable = {
    ...dasar(),
    columns: dasar().columns.map((c) => (c.id === "VC-PINTU" ? { ...c, paramId: paramPintu.paramId } : c)),
  };
  const p = proj([item("WI-1", { volTables: [tA, tableB()], activeVolTableId: "VT-1" })]);
  withProject(p, () => {
    // Katalog parameter diproyeksikan dari kolom bersama; tidak menggandakan sumber.
    const params = collectProjectParameters(current());
    const pintu = params.find((x) => x.paramId === paramPintu.paramId);
    assert.ok(pintu, "parameter pintu terbaca dari kolom");

    // Menambah parameter yang SUDAH ada: dipakai ulang, bukan diduplikasi.
    const jumlahKolom = current().items[0].volTables![0].columns.length;
    assert.equal(addParameterToTable("WI-1", "VT-1", pintu!), null);
    assert.equal(current().items[0].volTables![0].columns.length, jumlahKolom);

    // Parameter yang sama DIBAGI ke tabel lain: satu entri katalog, dua pemakaian.
    const cidB = addParameterToTable("WI-1", "VT-B", pintu!);
    assert.ok(cidB);
    assert.equal(current().items[0].volTables![1].columns.find((c) => c.id === cidB)?.paramId, "VPM-PINTU");
    assert.equal(collectProjectParameters(current()).filter((x) => x.paramId === "VPM-PINTU").length, 1, "katalog tidak menggandakan");
    assert.equal(parameterUsages(current()).get("VPM-PINTU")?.length, 2, "dipakai dua tabel");

    // Parameter BARU ditambahkan saat diperlukan (satu transaksi).
    const cid = addParameterToTable("WI-1", "VT-1", { paramId: "VPM-SISI", name: "Sisi", type: "number", scope: "item" });
    assert.ok(cid);
    assert.equal(current().items[0].volTables![0].columns.find((c) => c.id === cid)?.paramId, "VPM-SISI");

    // Banyak tabel: tabel aktif menentukan volume RAB; tabel lain tetap utuh.
    approx(compute(current()).byId.get("WI-1")?.volume ?? NaN, 36.3);
    assert.ok(setActiveVolumeTable("WI-1", "VT-B", "Pilih tabel B"));
    approx(compute(current()).byId.get("WI-1")?.volume ?? NaN, 10);
    assert.equal(current().items[0].volTables?.length, 2);
    assert.ok(setActiveVolumeTable("WI-1", "VT-1", "Pilih tabel A"));
    approx(compute(current()).byId.get("WI-1")?.volume ?? NaN, 36.3);
  });
});

// ---------- 6. fitur baris ----------

test("Q6-06 uraian teks, gambar acuan, satuan, positif & pengurangan negatif, koefisien, pengulangan", () => {
  const bab: WorkItem = { id: "BAB-1", level: 0, type: "group", name: "Arsitektur", meta: { gambar: "A-05", revisi: "3" } };
  const anak = item("WI-1", { level: 1, meta: { lantai: "1" } });
  const meta = inheritedItemMeta([bab, anak], "WI-1");
  assert.deepEqual([meta.gambar, meta.revisi, meta.lantai], ["A-05", "3", "1"], "gambar acuan diwarisi");
  assert.equal(locationHint(meta), "Lt.1 · A-05 r3", "gambar acuan tampil di ringkasan lokasi");

  const barisTable = (): VolumeTable => ({
    id: "VT-NN",
    name: "Baris positif & negatif",
    schema: 1,
    columns: [
      { id: "VC-NILAI", name: "Nilai", type: "number", unit: "m²" },
      { id: "VC-KOEF", name: "Koef", type: "number" },
      { id: "VC-JML", name: "JML", type: "number" },
      { id: "VC-ROWOUT", name: "Total", type: "formula", unit: "m²", role: "output" },
    ],
    rows: [{ id: "R1", cells: {} }, { id: "R2", cells: {} }, { id: "R3", cells: {} }],
    outputColumnId: "VC-ROWOUT",
  });
  let t = barisTable();
  t = isi(t, { "VC-NILAI": "42", "VC-KOEF": "1", "VC-JML": "1", "VC-ROWOUT": "=NILAI*KOEF*JML" }, 0);
  t = isi(t, { "VC-NILAI": "-2,1", "VC-KOEF": "1", "VC-JML": "1", "VC-ROWOUT": "=NILAI*KOEF*JML" }, 1);
  t = isi(t, { "VC-NILAI": "-3,6", "VC-KOEF": "1", "VC-JML": "1", "VC-ROWOUT": "=NILAI*KOEF*JML" }, 2);
  t = segarkan(t);
  approx(nilai(t), 36.3); // 42 − 2,1 − 3,6
  t = segarkan(withCellText(t, 1, "VC-NILAI", "-2,4"));
  approx(nilai(t), 36.0);
  // Koefisien dan pengulangan pada satu baris.
  t = segarkan(withCellText(t, 0, "VC-KOEF", "0,5"));
  t = segarkan(withCellText(t, 0, "VC-JML", "2"));
  approx(nilai(t), 36.0); // 42×0,5×2 = 42, lalu −2,4−3,6
  assert.equal(t.columns.find((c) => c.id === "VC-NILAI")?.unit, "m²", "satuan kolom tersimpan");

  // Kolom satuan: satuan terisi = ok; kolom tanpa satuan = peringatan (bukan diam-diam).
  let u: VolumeTable = {
    id: "VT-U", name: "Satuan", schema: 1,
    columns: [{ id: "VC-U", name: "Satuan", type: "unit", unit: "m²" }, { id: "VC-UN", name: "Nilai", type: "number" }],
    rows: [{ id: "RU", cells: {} }],
  };
  u = isi(u, { "VC-UN": "7,5", "VC-U": "1" });
  const selU = evaluateTable(u).rows[0].cells["VC-U"];
  assert.equal(selU.unit, "m²");
  assert.equal(selU.status, "ok");
  const tanpaSatuan: VolumeTable = {
    ...u,
    columns: u.columns.map((c) => (c.id === "VC-U" ? { id: "VC-U", name: "Satuan", type: "unit" } : c)),
    rows: u.rows.map((r) => ({ ...r, cells: { ...r.cells, "VC-U": { raw: "1" } } })),
  };
  assert.equal(evaluateTable(tanpaSatuan).rows[0].cells["VC-U"].status, "warn");
});

// ---------- 7. siklus bertahan ----------

test("Q6-07 ulang setelah undo, redo, urut ulang, simpan/buka, pindah gedung, duplikat sheet", () => {
  const gedungA: Project = proj([item("WI-1", { volTables: [finalTable()], activeVolTableId: "VT-1" })]);
  let multi = enableMulti(gedungA, "Gedung A");
  multi = addNode(multi, { id: "GD-B", parentId: null, kind: "gedung", name: "Gedung B" });
  multi = addNode(multi, { id: "RAB-B", parentId: "GD-B", kind: "rab", name: "RAB Gedung B" });
  const sheetB: Project = proj([item("WI-B", { volTables: [tableB()], activeVolTableId: "VT-B" })]);
  multi = { ...multi, multiRab: { ...multi.multiRab!, sheets: { ...multi.multiRab!.sheets, "RAB-B": sheetB } } };

  withProject(multi, () => {
    // Kondisi awal: pintu 2,4 · dua sisi · pintu tersembunyi = 72,0.
    approx(nilai(firstTableOf(current())), 72.0);
    assert.equal(firstTableOf(current()).columns.find((c) => c.id === "VC-PINTU")?.hidden, true);

    // UNDO/REDO: tampilkan pintu lalu sembunyikan lagi; nilai tidak berubah.
    assert.ok(setVolumeTable("WI-1", showColumn(firstTableOf(current()), "VC-PINTU"), "Tampilkan pintu"));
    approx(nilai(firstTableOf(current())), 72.0);
    assert.ok(setVolumeTable("WI-1", finalTable(), "Sembunyikan pintu"));
    approx(nilai(firstTableOf(current())), 72.0);
    undo();
    assert.equal(firstTableOf(current()).columns.find((c) => c.id === "VC-PINTU")?.hidden, undefined);
    approx(nilai(firstTableOf(current())), 72.0);
    redo();
    assert.equal(firstTableOf(current()).columns.find((c) => c.id === "VC-PINTU")?.hidden, true);
    approx(nilai(firstTableOf(current())), 72.0);

    // Undo/redo perubahan angka: 72,0 → 70,8 → 72,0 → 70,8.
    const ubah = segarkan(withCellText(firstTableOf(current()), 0, "VC-PINTU", "3"));
    assert.ok(setVolumeTable("WI-1", ubah, "Ubah pintu 3"));
    approx(nilai(firstTableOf(current())), 70.8); // (42−3−3,6)×2
    undo();
    approx(nilai(firstTableOf(current())), 72.0);
    redo();
    approx(nilai(firstTableOf(current())), 70.8);
    undo();
    approx(nilai(firstTableOf(current())), 72.0);

    // URUT ULANG kolom: hasil tetap 72,0 dan data pintu tetap ada.
    assert.ok(setVolumeTable("WI-1", moveColumnInTable(firstTableOf(current()), "VC-PINTU", -1), "Geser kolom pintu"));
    approx(nilai(firstTableOf(current())), 72.0);
    assert.equal(firstTableOf(current()).rows[0].cells["VC-PINTU"].value, 2.4);

    // SIMPAN / BUKA ULANG (skema 8): tabel, hidden, dan nilai bertahan.
    const wire = JSON.parse(serializeProjectPayload(current())) as { schema: number };
    assert.equal(wire.schema, 8);
    const back = validateImported(wire);
    assert.ok(typeof back !== "string", String(back));
    if (typeof back !== "string") {
      approx(nilai(firstTableOf(back.project)), 72.0);
      assert.equal(firstTableOf(back.project).columns.find((c) => c.id === "VC-PINTU")?.hidden, true);
      approx(nilai(back.project.multiRab!.sheets["RAB-B"].items[0].volTables![0]), 10);
    }

    // PINDAH GEDUNG: sheet B bernilai 10; kembali ke A tetap 72,0.
    assert.ok(mutateMulti("Pindah ke Gedung B", (p) => switchSheet(p, "RAB-B")));
    approx(nilai(firstTableOf(current())), 10);
    assert.ok(mutateMulti("Kembali ke Gedung A", (p) => switchSheet(p, "MN-1")));
    approx(nilai(firstTableOf(current())), 72.0);

    // DUPLIKAT SHEET: salinan bernilai sama, lalu mandiri saat diubah.
    const itemA = current().items.find((i) => i.volTables?.length)!.id;
    let nodeBaru = "";
    assert.ok(mutateMulti("Duplikat sheet Gedung A", (p) => {
      const r = duplikatSheet5(p, "MN-1", { name: "Gedung A (salinan)" });
      if (!r.ok) throw new Error(r.alasan);
      nodeBaru = r.nodeBaru ?? "";
      return r.project;
    }));
    assert.ok(nodeBaru, "node salinan dibuat");
    approx(nilai(firstTableOf(current().multiRab!.sheets[nodeBaru])), 72.0);
    assert.ok(mutateMulti("Masuk ke salinan", (p) => switchSheet(p, nodeBaru)));
    const itemSalinan = current().items.find((i) => i.volTables?.length)!.id;
    assert.notEqual(itemSalinan, itemA, "item salinan punya identitas sendiri");
    assert.ok(setVolumeTable(itemSalinan, segarkan(withCellText(firstTableOf(current()), 0, "VC-PINTU", "1")), "Ubah pintu salinan"));
    approx(nilai(firstTableOf(current())), 74.8); // (42−1−3,6)×2
    assert.ok(mutateMulti("Kembali ke Gedung A", (p) => switchSheet(p, "MN-1")));
    approx(nilai(firstTableOf(current())), 72.0);
  });
});
