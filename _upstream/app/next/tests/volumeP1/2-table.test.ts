// Uji A1 (P1) — tabel fleksibel: tipe kolom, sel (ekspresi asli/presisi/satuan/refIds),
// banyak tabel satu keluaran aktif tanpa hitung ganda, migrasi dua arah, wire Rust/TS, klon.
// Jalankan dari app/next: node tests/run-report-group.mjs tests/volumeP1/2-table.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Project, ProjectInfo, VolRow, VolumeTable, WorkItem } from "@/domain/types";
import {
  VOLUME_LEGACY_COLUMNS,
  VOLUME_MAX_CELL_RAW,
  VOLUME_TABLE_SCHEMA,
  activeOutputColumn,
  activeVolumeTable,
  cloneVolumeTables,
  columnById,
  itemVolumeSource,
  legacyVolToTable,
  migrateVolumeTables,
  newVolumeTableId,
  normalizeVolumeCell,
  normalizeVolumeColumn,
  normalizeVolumeTable,
  normalizeVolumeTables,
  tableToLegacyRows,
  validateVolumeProject,
  volumeTablesFromWire,
  volumeTablesToWire,
} from "@/domain/volumeP1";
// Regresi UAT04-REF: impor volumeP1 di atas tetap yang pertama agar berkas ini
// menjadi kasus titik-masuk P1 (P1 → compute → volumeA12 → P1). Impor A12
// berikut hanya dipakai sesudah modul-modul itu termuat.
import { volSum } from "@/domain/volume";
import { itemVolumeA12 } from "@/domain/volumeA12";

const info = (name = "Proyek Tabel"): ProjectInfo => ({
  name, lokasi: "", tahun: 2026, pemilik: "", sumberHarga: "", acuan: "",
  overhead: 0, profit: 0, ppn: 11, durasi: 7, minggu: 0, luas: 0, lantai: 1,
});
const proj = (items: WorkItem[] = [], extra: Partial<Project> = {}): Project =>
  ({ id: "P-TABEL", info: info(), items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false, ...extra });
const wi = (id: string, extra: Partial<WorkItem> = {}): WorkItem => ({ id, level: 0, type: "item", name: `Pekerjaan ${id}`, unit: "m²", ...extra });

const table = (extra: Partial<VolumeTable> = {}): VolumeTable => ({
  id: "VT-1",
  name: "Tabel Uji",
  schema: 1,
  columns: [
    { id: "VC-P", name: "Panjang", type: "number", unit: "m", dec: 2, role: "dimension" },
    { id: "VC-L", name: "Lebar", type: "number", unit: "m" },
    { id: "VC-ISI", name: "Isi", type: "formula", role: "output" },
  ],
  rows: [
    { id: "VTR-1", cells: { "VC-P": { raw: "10", value: 10 }, "VC-L": { value: 3.5 }, "VC-ISI": { raw: "=VC-P*VC-L", value: 35 } } },
    { id: "VTR-2", cells: { "VC-P": { value: 2 }, "VC-L": { value: 1 }, "VC-ISI": { raw: "=VC-P*VC-L", value: 2 } } },
  ],
  outputColumnId: "VC-ISI",
  ...extra,
});

// ---------- kolom ----------

test("kolom: delapan tipe sah, ID kolom terpisah dari ID parameter, bentuk salah ditolak", () => {
  for (const type of ["number", "text", "choice", "percent", "unit", "formula", "reference", "bim"] as const) {
    const raw: Record<string, unknown> = { id: `VC-${type}`, name: `Kolom ${type}`, type };
    if (type === "choice") raw.options = ["a", "b"];
    if (type === "unit") raw.unit = "m³";
    const c = normalizeVolumeColumn(raw);
    assert.equal(typeof c, "object", `${type}: ${String(c)}`);
    if (typeof c !== "string") assert.equal(c.id, `VC-${type}`);
  }
  // ID kolom dan ID parameter adalah dua medan berbeda; keduanya dipertahankan apa adanya.
  const col = normalizeVolumeColumn({ id: "VC-1", paramId: "PARAM-HSD-1", name: "Harga", type: "number" });
  assert.ok(typeof col === "object");
  if (typeof col !== "string") {
    assert.equal(col.id, "VC-1");
    assert.equal(col.paramId, "PARAM-HSD-1");
  }
  for (const [raw, re] of [
    [{ id: "c", name: "x", type: "uang" }, /tipe kolom/],
    [{ id: "", name: "x", type: "number" }, /id kolom/],
    [{ id: "c", name: " ", type: "number" }, /nama kolom/],
    [{ id: "c", name: "x", type: "choice" }, /tanpa options/],
    [{ id: "c", name: "x", type: "number", options: ["a"] }, /options hanya/],
    [{ id: "c", name: "x", type: "unit" }, /wajib punya satuan/],
    [{ id: "c", name: "x", type: "number", ref: { kind: "row", id: "r" } }, /ref hanya/],
    [{ id: "c", name: "x", type: "number", bim: {} }, /bim hanya/],
    [{ id: "c", name: "x", type: "number", dec: 9 }, /presisi/],
    [{ id: "c", name: "x", type: "number", lain: 1 }, /tak dikenal/],
  ] as const) {
    const r = normalizeVolumeColumn(raw);
    assert.equal(typeof r, "string", JSON.stringify(raw));
    assert.match(r as string, re);
  }
});

// ---------- sel ----------

test("sel: ekspresi asli, presisi, satuan dan referensi ID disimpan terpisah dari nilai", () => {
  const col = { id: "VC-F", name: "Rumus", type: "formula" } as const;
  const cell = normalizeVolumeCell({ raw: "=ROUND((B2+C2)/2*D2*E2;3)", value: 12.5, dec: 3, unit: "m³", refIds: ["B2", "C2"], status: "ok" }, col);
  assert.ok(typeof cell === "object");
  if (typeof cell !== "string") {
    assert.equal(cell.raw, "=ROUND((B2+C2)/2*D2*E2;3)");
    assert.equal(cell.value, 12.5);
    assert.equal(cell.dec, 3);
    assert.equal(cell.unit, "m³");
    assert.deepEqual(cell.refIds, ["B2", "C2"]);
    assert.equal(cell.status, "ok");
  }
  const num = { id: "VC-N", name: "n", type: "number" } as const;
  for (const [raw, re] of [
    [{ value: "12" }, /harus angka/],
    [{ dec: 9 }, /presisi/],
    [{ refIds: ["a", "a"] }, /ganda/],
    [{ refIds: [3] }, /ID tidak sah/],
    [{ status: "entah" }, /status/],
    [{ raw: "x".repeat(VOLUME_MAX_CELL_RAW + 1) }, /melebihi/],
    [{ lain: 1 }, /tak dikenal/],
  ] as const) {
    const r = normalizeVolumeCell(raw, num);
    assert.equal(typeof r, "string", JSON.stringify(raw));
    assert.match(r as string, re);
  }
  // null hanya sah untuk kolom formula/referensi/BIM; kolom angka menolaknya.
  assert.ok(typeof normalizeVolumeCell({ value: null }, { id: "c", name: "f", type: "formula" }) === "object");
  assert.equal(typeof normalizeVolumeCell({ value: null }, num), "string");
});

// ---------- tabel ----------

test("tabel: normalisasi menolak kolom/baris/sel rusak dan ID ganda", () => {
  assert.ok(typeof normalizeVolumeTable(table()) === "object");
  assert.equal(typeof normalizeVolumeTable(table({ schema: 9 as never })), "string");
  assert.equal(typeof normalizeVolumeTable(table({ columns: [] })), "string");
  assert.equal(typeof normalizeVolumeTable(table({ columns: [table().columns[0], table().columns[0]] })), "string");
  assert.equal(typeof normalizeVolumeTable(table({ rows: [table().rows[0], table().rows[0]] })), "string");
  assert.equal(typeof normalizeVolumeTable(table({ outputColumnId: "TIDAK-ADA" })), "string");
  assert.equal(typeof normalizeVolumeTable(table({ outputColumnId: "VC-P" })), "object"); // angka boleh jadi keluaran
  const textOut = table({ columns: [...table().columns, { id: "VC-T", name: "Teks", type: "text" }], outputColumnId: "VC-T" });
  assert.equal(typeof normalizeVolumeTable(textOut), "string");
  const badCell = table({ rows: [{ id: "R", cells: { "VC-TIDAK-ADA": { value: 1 } } }] });
  assert.equal(typeof normalizeVolumeTable(badCell), "string");
  assert.equal(typeof normalizeVolumeTables([table(), table()]), "string");
  assert.deepEqual(normalizeVolumeTables(undefined), []);
});

test("banyak tabel per pekerjaan: hanya SATU keluaran aktif yang dihitung", () => {
  const a = table({ id: "VT-A" }); // 35 + 2
  const b = table({ id: "VT-B", rows: [{ id: "VTR-B", cells: { "VC-ISI": { value: 99 } } }] });
  const it = wi("WI-1", { volTables: [a, b], activeVolTableId: "VT-A" });
  assert.equal(activeVolumeTable(it)?.id, "VT-A");
  assert.equal(activeOutputColumn(it)?.id, "VC-ISI");
  assert.equal(itemVolumeSource(it).kind, "table");
  assert.equal(itemVolumeSource(it).value, 37);
  assert.deepEqual(itemVolumeSource(it).ignored, { legacyRows: 0, inactiveTables: 1 });
  // ganti aktif → nilai berganti, bukan dijumlah
  assert.equal(itemVolumeSource({ ...it, activeVolTableId: "VT-B" }).value, 99);
  // banyak tabel tanpa pilihan eksplisit = ambigu (bukan dijumlah)
  assert.equal(activeVolumeTable({ ...it, activeVolTableId: undefined }), undefined);
  // satu tabel tanpa penunjuk tetap dianggap aktif
  assert.equal(activeVolumeTable({ ...it, volTables: [a], activeVolTableId: undefined })?.id, "VT-A");
});

test("anti hitung ganda: rincian lama diabaikan saat keluaran tabel aktif", () => {
  const legacy: VolRow[] = [{ id: "VR-1", ket: "", kind: "pl", n: 1, p: 2, l: 3 }]; // 6
  const it = wi("WI-1", { volTables: [table()], activeVolTableId: "VT-1", vol: legacy });
  const s = itemVolumeSource(it);
  assert.equal(s.kind, "table");
  assert.equal(s.value, 37);
  assert.deepEqual(s.ignored, { legacyRows: 1, inactiveTables: 0 });
  // tanpa keluaran tabel → jatuh ke rincian lama
  const noOut = table({ outputColumnId: undefined });
  const it2 = wi("WI-1", { volTables: [noOut], activeVolTableId: noOut.id, vol: legacy });
  assert.equal(itemVolumeSource(it2).kind, "legacy");
  assert.equal(itemVolumeSource(it2).value, 6);
  // kolom keluaran ada tetapi semua sel kosong → value null (tidak jatuh diam-diam ke rincian lama)
  const empty = table({ rows: [{ id: "VTR-X", cells: {} }] });
  const it3 = wi("WI-1", { volTables: [empty], activeVolTableId: empty.id, vol: legacy });
  const s3 = itemVolumeSource(it3);
  assert.equal(s3.kind, "table");
  assert.equal(s3.value, null);
  // qty hanya dipakai bila tidak ada rincian lama
  assert.equal(itemVolumeSource(wi("WI-9", { qty: 4 })).kind, "qty");
});

// ---------- migrasi ----------

test("migrasi dua arah: baris lama (semua medan) ⇄ tabel tanpa kehilangan data", () => {
  const rows: VolRow[] = [
    { id: "VR-1", ket: "Dinding", kind: "pl", n: 1, p: 10, l: 3.5 },
    { id: "VR-2", ket: "Kurang pintu", kind: "plt", n: -2, p: 0.9, l: 2.1, t: 2, k: 150, src: "bim",
      unit: "cm", dec: 2, ref: { kind: "row", id: "VR-1", itemId: "WI-1", sheetId: "S1", factor: 2, op: "kurang" }, tpl: "TPL-K1" },
  ];
  const mig = migrateVolumeTables(rows);
  assert.ok(typeof mig === "object" && !Array.isArray(mig));
  if (typeof mig === "string") return;
  assert.equal(mig.fromSchema, 0);
  assert.equal(mig.migrated, true);
  assert.equal(mig.tables.length, 1);
  assert.equal(mig.tables[0].id, "VT-LEGACY");
  assert.equal(mig.tables[0].outputColumnId, VOLUME_LEGACY_COLUMNS.isi);
  // semua medan lama kembali persis
  assert.deepEqual(tableToLegacyRows(mig.tables[0]), rows);
  // migrasi tabel v1 tidak mengubah apa pun
  const mig2 = migrateVolumeTables([table()]);
  assert.ok(typeof mig2 === "object");
  if (typeof mig2 !== "string") {
    assert.equal(mig2.fromSchema, 1);
    assert.equal(mig2.migrated, false);
    assert.deepEqual(mig2.tables, [table()]);
  }
  // bentuk campuran / rusak ditolak eksplisit
  assert.equal(typeof migrateVolumeTables([rows[0], table()]), "string");
  assert.equal(typeof migrateVolumeTables([{ ...rows[0], kind: "salah" }]), "string");
  assert.equal(typeof migrateVolumeTables("bukan"), "string");
  assert.deepEqual(migrateVolumeTables(undefined), { tables: [], fromSchema: 0, migrated: false, warnings: [] });
});

// ---------- wire Rust/TS ----------

test("wire JSON netral bahasa: roundtrip stabil, versi eksplisit, tanpa nilai non-JSON", () => {
  const { outputColumnId: _omitted, ...t2 } = table({
    id: "VT-2",
    columns: [{ id: "VC-X", name: "Teks", type: "text" }],
    rows: [{ id: "R", cells: { "VC-X": { raw: "halo", value: "halo" } } }],
  });
  void _omitted;
  const tables = [table(), t2];
  const wire = volumeTablesToWire(tables);
  assert.equal(wire.version, VOLUME_TABLE_SCHEMA);
  const text = JSON.stringify(wire);
  assert.equal(text.includes("undefined"), false);
  assert.equal(text.includes("NaN"), false);
  const back = volumeTablesFromWire(JSON.parse(text));
  assert.ok(Array.isArray(back));
  assert.deepEqual(back, tables.map((t) => normalizeVolumeTable(t)));
  assert.equal(typeof volumeTablesFromWire({ version: 9, tables: [] }), "string");
});

// ---------- klon ----------

test("klon tabel: ID baru, refIds & ref kolom di-remap, asli tidak berubah", () => {
  const t = table();
  t.columns[0] = { ...t.columns[0], ref: { kind: "item", id: "WI-1" } };
  t.rows[0].cells["VC-ISI"] = { ...t.rows[0].cells["VC-ISI"], refIds: ["WI-1", "VTR-2"] };
  const maps = { item: new Map([["WI-1", "N-WI-1"]]), row: new Map([["VTR-2", "N-VTR-2"]]) };
  const cl = cloneVolumeTables([t], t.id, "N", maps);
  assert.equal(cl.tables[0].id, "N-VT-1");
  assert.equal(cl.activeTableId, "N-VT-1");
  assert.equal(cl.tables[0].columns[0].id, "N-VT-1-VC-P");
  assert.deepEqual(cl.tables[0].columns[0].ref, { kind: "item", id: "N-WI-1" });
  assert.deepEqual(cl.tables[0].rows[0].cells["N-VT-1-VC-ISI"].refIds, ["N-WI-1", "N-VTR-2"]);
  assert.equal(cl.tables[0].outputColumnId, "N-VT-1-VC-ISI");
  // asli tidak berubah
  assert.equal(t.columns[0].id, "VC-P");
  assert.deepEqual(t.rows[0].cells["VC-ISI"].refIds, ["WI-1", "VTR-2"]);
});

// ---------- validasi proyek ----------

test("validasi tabel proyek: error struktural vs warn draf (aktif ganda, keluaran, dobel hitung)", () => {
  const dupActive = proj([wi("i1", { volTables: [table(), table()], activeVolTableId: "VT-1" })]);
  const i1 = validateVolumeProject(dupActive);
  assert.ok(i1.some((i) => i.sev === "error" && i.code === "VOL-TABLE-ID"));

  const missingActive = proj([wi("i1", { volTables: [table()], activeVolTableId: "VT-HILANG" })]);
  assert.ok(validateVolumeProject(missingActive).some((i) => i.sev === "error" && i.code === "VOL-TABLE-ACTIVE"));

  const noOutput = proj([wi("i1", { volTables: [table({ outputColumnId: undefined })], activeVolTableId: "VT-1" })]);
  assert.ok(validateVolumeProject(noOutput).some((i) => i.sev === "warn" && i.code === "VOL-TABLE-OUTPUT"));

  const double = proj([wi("i1", { volTables: [table()], activeVolTableId: "VT-1", vol: [{ id: "VR", ket: "", kind: "n", n: 1 }] })]);
  assert.ok(validateVolumeProject(double).some((i) => i.sev === "warn" && i.code === "VOL-TABLE-DOUBLE"));

  const paramTwice = proj([wi("i1", { volTables: [table({
    columns: [
      { id: "VC-A", paramId: "PARAM-1", name: "A", type: "number" },
      { id: "VC-B", paramId: "PARAM-1", name: "B", type: "number" },
    ],
    rows: [],
    outputColumnId: "VC-A",
  })] })]);
  assert.ok(validateVolumeProject(paramTwice).some((i) => i.sev === "warn" && i.code === "VOL-COLUMN-PARAM"));

  const badRef = proj([wi("i1", { volTables: [table({
    columns: [...table().columns, { id: "VC-REF", name: "Ref", type: "reference" }],
    rows: [{ id: "R", cells: { "VC-REF": { refIds: ["TIDAK-ADA"] } } }],
  })] })]);
  assert.ok(validateVolumeProject(badRef).some((i) => i.sev === "warn" && i.code === "VOL-REF-TARGET"));

  // tipe sel salah = error bentuk
  const badCellType = proj([wi("i1", { volTables: [table({ rows: [{ id: "R", cells: { "VC-P": { value: "x" } } }] })] })]);
  assert.ok(validateVolumeProject(badCellType).some((i) => i.sev === "error" && i.code === "VOL-TABLE"));

  // proyek tanpa data tabel tetap bersih
  assert.deepEqual(validateVolumeProject(proj([wi("i1")])), []);
});

test("ID tabel/kolom/baris baru: unik terhadap yang sudah dipakai dan berprefiks jelas", () => {
  const taken = new Set<string>();
  const seen = new Set<string>();
  for (let i = 0; i < 100; i++) {
    const id = newVolumeTableId("column", taken);
    assert.equal(taken.has(id), false);
    assert.equal(seen.has(id), false);
    seen.add(id);
    taken.add(id);
  }
  assert.match(newVolumeTableId("table"), /^VT-/);
  assert.match(newVolumeTableId("row"), /^VTR-/);
});

// ---------- UAT04-REF: regresi siklus impor P1 → compute → A12 ----------

test("UAT04-REF muat dari P1: referensi sah dihitung, target hilang & siklus tetap menahan hasil", () => {
  // Berkas ini mengimpor volumeP1 lebih dulu, jadi termuatnya suite ini sendiri
  // adalah regresi titik-masuk P1. Sisanya membuktikan filter A12 tidak berubah:
  // hasil tabel aktif yang sah dipakai apa adanya (manual lama hanya riwayat),
  // sedangkan target tak ada dan siklus tidak jatuh ke cache/manual/0.
  const refTable = (cellValue: number, refIds: string[], columnRef?: VolumeTable["columns"][number]["ref"]): VolumeTable => ({
    id: "VT-REF",
    name: "Tabel Referensi",
    schema: 1,
    columns: [{ id: "VC-REF", name: "Ref", type: "reference", ...(columnRef ? { ref: columnRef } : {}) }],
    rows: [{ id: "VTR-REF", cells: { "VC-REF": { value: cellValue, refIds } } }],
    outputColumnId: "VC-REF",
  });
  const manual2: VolRow[] = [{ id: "VR-M", ket: "manual lama", kind: "n", n: 2 }];

  const sumber = wi("WI-S", { vol: [{ id: "VR-S", ket: "sumber", kind: "n", n: 9 }] });
  const valid = wi("WI-T", { qty: 2, vol: manual2, volTables: [refTable(5, ["VR-S"])], activeVolTableId: "VT-REF" });
  assert.equal(itemVolumeA12(valid, volSum, proj([sumber, valid])), 9, "hasil tabel segar 9 saja: bukan cache 5, bukan manual 2, bukan jumlah keduanya");

  const hilang = wi("WI-H", { qty: 2, vol: manual2, volTables: [refTable(7, ["TIDAK-ADA"])], activeVolTableId: "VT-REF" });
  assert.ok(Number.isNaN(itemVolumeA12(hilang, volSum, proj([hilang]))), "target tak ada menahan hasil: bukan cache 7, manual 2, atau 0");

  const siklik = wi("WI-SIK", {
    vol: [
      { id: "VR-A", ket: "A", kind: "n", n: 1, ref: { kind: "row", id: "VR-B" } },
      { id: "VR-B", ket: "B", kind: "n", n: 1, ref: { kind: "row", id: "VR-A" } },
    ],
  });
  const siklus = wi("WI-TC", {
    qty: 2,
    vol: manual2,
    volTables: [refTable(77, ["VR-A"], { kind: "row", id: "VR-A", itemId: "WI-SIK" })],
    activeVolTableId: "VT-REF",
  });
  assert.ok(Number.isNaN(itemVolumeA12(siklus, volSum, proj([siklik, siklus]))), "siklus menahan hasil: bukan cache 77, manual 2, atau 0");
});
