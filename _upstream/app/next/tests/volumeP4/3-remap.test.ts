// Uji A4 (P4) — remap referensi saat clone/duplikasi: VolRow.ref, VolumeColumn.ref,
// VolumeCell.refIds dan raw JSON referensi; ID tak dikenal dipertahankan; masukan utuh.
// Jalankan dari app/next: node tests/run-report-group.mjs tests/volumeP4/3-remap.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Project, ProjectInfo, VolumeTable } from "@/domain/types";
import { remapSheetRefs } from "@/domain/volumeP4";

const info = (): ProjectInfo => ({
  name: "Proyek Remap", lokasi: "", tahun: 2026, pemilik: "", sumberHarga: "", acuan: "",
  overhead: 0, profit: 0, ppn: 11, durasi: 1, minggu: 0, luas: 0, lantai: 1,
});

const tabel = (): VolumeTable => ({
  id: "VT-1",
  name: "Tabel",
  schema: 1,
  columns: [
    { id: "VC-REF", name: "Ref kolom", type: "reference", ref: { kind: "item", id: "WI-0" } },
    { id: "VC-CELL", name: "Ref sel", type: "reference" },
    { id: "VC-RAW", name: "Ref raw", type: "reference" },
    { id: "VC-OUT", name: "Keluaran", type: "formula", role: "output" },
  ],
  rows: [{
    id: "VTR-1",
    cells: {
      "VC-CELL": { refIds: ["VR-0", "WI-0", "TAK-ADA", "VR-0B"] },
      "VC-RAW": { raw: JSON.stringify({ kind: "row", id: "VR-0", itemId: "WI-0", factor: 2 }) },
      "VC-OUT": { value: 10 },
    },
  }],
  outputColumnId: "VC-OUT",
});

function proyek(): Project {
  return {
    id: "P-REMAP", info: info(), notes: {}, sched: {}, prog: {}, act: {}, hasModel: false,
    items: [{
      id: "WI-1", level: 0, type: "item", name: "Item", unit: "m²",
      vol: [{ id: "VR-1", ket: "Baris", kind: "n", n: 1, ref: { kind: "row", id: "VR-0", itemId: "WI-0", sheetId: "SHT-1", factor: 2, op: "kurang" } }],
      volTables: [tabel()],
      activeVolTableId: "VT-1",
    }],
  };
}

test("remap semua jenis referensi dan dedup refIds", () => {
  const p = proyek();
  const idMap = new Map([
    ["WI-0", "WI-0B"],
    ["SHT-1", "SHT-1B"],
  ]);
  const rowMap = new Map([
    ["VR-0", "VR-0B"],
    ["VR-0B", "VR-0C"],
  ]);
  const q = remapSheetRefs(p, idMap, rowMap);
  assert.notEqual(q, p);
  const row = q.items[0].vol?.[0];
  assert.deepEqual(row?.ref, { kind: "row", id: "VR-0B", itemId: "WI-0B", sheetId: "SHT-1B", factor: 2, op: "kurang" });
  const t = q.items[0].volTables?.[0];
  assert.deepEqual(t?.columns[0].ref, { kind: "item", id: "WI-0B" });
  // VR-0 → VR-0B (rowMap), WI-0 → WI-0B (idMap), TAK-ADA tetap, VR-0B → VR-0C (rowMap).
  assert.deepEqual(t?.rows[0].cells["VC-CELL"].refIds, ["VR-0B", "WI-0B", "TAK-ADA", "VR-0C"]);
  const raw = JSON.parse(t?.rows[0].cells["VC-RAW"].raw ?? "{}") as Record<string, unknown>;
  assert.equal(raw.id, "VR-0B");
  assert.equal(raw.itemId, "WI-0B");
  // Masukan tidak berubah.
  assert.equal(p.items[0].vol?.[0].ref?.id, "VR-0");
  assert.deepEqual(p.items[0].volTables?.[0].rows[0].cells["VC-CELL"].refIds, ["VR-0", "WI-0", "TAK-ADA", "VR-0B"]);
});

test("ID yang tidak ada di peta dipertahankan (mis. node sheet yang tidak disalin)", () => {
  const p = proyek();
  const q = remapSheetRefs(p, new Map(), new Map());
  assert.equal(q.items[0].vol?.[0].ref?.id, "VR-0");
  assert.deepEqual(q.items[0].volTables?.[0].rows[0].cells["VC-CELL"].refIds, ["VR-0", "WI-0", "TAK-ADA", "VR-0B"]);
  assert.deepEqual(q.items[0].volTables?.[0].rows[0].cells["VC-CELL"].refIds, p.items[0].volTables?.[0].rows[0].cells["VC-CELL"].refIds);
});

test("peta item dan baris dapat menunjuk ID yang sama tanpa kehilangan data", () => {
  const p = proyek();
  const q = remapSheetRefs(p, new Map([["WI-0", "X"]]), new Map([["VR-0", "Y"]]));
  assert.equal(q.items[0].vol?.[0].ref?.id, "Y");
  assert.equal(q.items[0].vol?.[0].ref?.itemId, "X");
  // refIds memakai rowMap lebih dulu, lalu idMap.
  assert.deepEqual(q.items[0].volTables?.[0].rows[0].cells["VC-CELL"].refIds, ["Y", "X", "TAK-ADA", "VR-0B"]);
});
