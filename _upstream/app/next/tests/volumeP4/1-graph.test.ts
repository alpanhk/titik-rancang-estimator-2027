// Uji A4 (P4) — graf referensi ID stabil: key, node, sisi, rename/reorder/hide aman, kandidat.
// Jalankan dari app/next: node tests/run-report-group.mjs tests/volumeP4/1-graph.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Project, ProjectInfo, VolumeTable, WorkItem } from "@/domain/types";
import {
  buildRefGraph,
  cellRefId,
  parseCellRefId,
  parseRefKey,
  refCandidates,
  refKey,
  refLabel,
} from "@/domain/volumeP4";

const info = (name = "Proyek Graf"): ProjectInfo => ({
  name, lokasi: "Lampung", tahun: 2026, pemilik: "", sumberHarga: "", acuan: "",
  overhead: 0, profit: 0, ppn: 11, durasi: 7, minggu: 0, luas: 0, lantai: 1,
});

const proj = (items: WorkItem[] = [], extra: Partial<Project> = {}): Project =>
  ({ id: "P-GRAF", info: info(), items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false, ...extra });

const tabel = (): VolumeTable => ({
  id: "VT-1",
  name: "Tabel Dinding",
  schema: 1,
  columns: [
    { id: "VC-REF", name: "Ref kolom", type: "reference", ref: { kind: "row", id: "VR-1" } },
    { id: "VC-CELL", name: "Ref sel", type: "reference" },
    { id: "VC-BIM", name: "BIM", type: "bim" },
    { id: "VC-OUT", name: "Keluaran", type: "formula", role: "output" },
  ],
  rows: [
    {
      id: "VTR-1",
      cells: {
        "VC-CELL": { refIds: ["VR-1"] },
        "VC-BIM": { refIds: ["EL-1"] },
        "VC-OUT": { value: 5 },
      },
    },
  ],
  outputColumnId: "VC-OUT",
});

const item = (extra: Partial<WorkItem> = {}): WorkItem => ({
  id: "WI-1",
  level: 0,
  type: "item",
  name: "Dinding",
  unit: "m²",
  vol: [
    { id: "VR-1", ket: "Dinding bersih", kind: "pl", n: 1, p: 10, l: 3.5 },
    { id: "VR-2", ket: "Plesteran", kind: "n", n: 1, ref: { kind: "row", id: "VR-1", factor: 2 } },
  ],
  volTables: [tabel()],
  activeVolTableId: "VT-1",
  ...extra,
});

test("refKey stabil dari ID saja dan dapat diurai kembali", () => {
  const k = refKey("SHT-1", "row", "VR-1");
  assert.equal(k, refKey("SHT-1", "row", "VR-1"));
  assert.notEqual(k, refKey("SHT-1", "item", "VR-1"));
  assert.notEqual(k, refKey("SHT-2", "row", "VR-1"));
  assert.deepEqual(parseRefKey(k), { sheetId: "SHT-1", kind: "row", id: "VR-1" });
  assert.equal(parseRefKey("bukan-key"), null);
  assert.equal(parseRefKey("SHT-1\u0000entah\u0000X"), null);
});

test("cellRefId: ID sel gabungan item+tabel+baris+kolom, baris boleh kosong", () => {
  const id = cellRefId("WI-1", "VT-1", "VTR-1", "VC-1");
  assert.deepEqual(parseCellRefId(id), { itemId: "WI-1", tableId: "VT-1", rowId: "VTR-1", columnId: "VC-1" });
  const noRow = cellRefId("WI-1", "VT-1", undefined, "VC-1");
  assert.deepEqual(parseCellRefId(noRow), { itemId: "WI-1", tableId: "VT-1", columnId: "VC-1" });
  assert.equal(parseCellRefId("pendek"), null);
});

test("graph: node entitas dan sisi dari baris, kolom referensi dan sel referensi", () => {
  const p = proj([item()]);
  const g = buildRefGraph(p);
  const sheetKey = refKey(p.id, "sheet", p.id);
  const itemKey = refKey(p.id, "item", "WI-1");
  const row1 = refKey(p.id, "row", "VR-1");
  const row2 = refKey(p.id, "row", "VR-2");
  const colCell = refKey(p.id, "cell", cellRefId("WI-1", "VT-1", "VTR-1", "VC-REF"));
  const cellCell = refKey(p.id, "cell", cellRefId("WI-1", "VT-1", "VTR-1", "VC-CELL"));
  const bimCell = refKey(p.id, "cell", cellRefId("WI-1", "VT-1", "VTR-1", "VC-BIM"));
  for (const k of [sheetKey, itemKey, row1, row2, colCell, cellCell]) assert.ok(g.nodes.has(k), `node ${k}`);
  assert.deepEqual(g.out.get(row2), [row1]);
  assert.deepEqual(g.out.get(colCell), [row1]);
  assert.deepEqual(g.out.get(cellCell), [row1]);
  // refIds kolom BIM bukan ID RAB → tidak menjadi sisi (didokumentasikan).
  assert.equal(g.out.get(bimCell), undefined);
  assert.ok((g.in.get(row1) ?? []).includes(row2));
  assert.ok((g.in.get(row1) ?? []).includes(colCell));
  assert.ok((g.in.get(row1) ?? []).includes(cellCell));
});

test("rename, reorder dan hide tidak mengubah key node maupun sisi graph", () => {
  const p = proj([item()]);
  const g = buildRefGraph(p);
  const row2 = refKey(p.id, "row", "VR-2");
  const before = [...(g.out.get(row2) ?? [])];

  const renamed = proj([
    item({
      name: "Dinding diubah namanya",
      vol: [
        { id: "VR-2", ket: "Nama baru plesteran", kind: "n", n: 1, ref: { kind: "row", id: "VR-1", factor: 2 } },
        { id: "VR-1", ket: "Nama baru bersih", kind: "pl", n: 1, p: 10, l: 3.5 },
      ],
      volTables: [
        {
          ...tabel(),
          name: "Tabel diubah",
          columns: tabel().columns.map((c) => (c.id === "VC-REF" ? { ...c, hidden: true, name: "Ref disembunyikan" } : c)),
        },
      ],
    }),
  ]);
  const g2 = buildRefGraph(renamed);
  assert.deepEqual(g2.out.get(row2), before);
  const colCell = refKey(renamed.id, "cell", cellRefId("WI-1", "VT-1", "VTR-1", "VC-REF"));
  assert.deepEqual(g2.out.get(colCell), [refKey(renamed.id, "row", "VR-1")]);
  assert.match(refLabel(renamed, row2), /Nama baru plesteran/);
  // Key node tetap sama meski nama berubah.
  assert.ok(g2.nodes.has(row2));
});

test("kandidat pemilih: sheet, pekerjaan dan rincian dengan ID stabil; sel tidak ditawarkan", () => {
  const p = proj([item()]);
  const cands = refCandidates(p);
  assert.equal(cands[0].kind, "sheet");
  const ids = cands.map((c) => c.id);
  assert.ok(ids.includes(p.id));
  assert.ok(ids.includes("WI-1"));
  assert.ok(ids.includes("VR-1"));
  assert.ok(ids.includes("VTR-1"));
  assert.ok(cands.every((c) => c.kind !== "sheet" || c.id === p.id));
  const rowCand = cands.find((c) => c.id === "VTR-1");
  assert.equal(rowCand?.tableId, "VT-1");
  assert.equal(rowCand?.itemId, "WI-1");
});
