// Uji A9 (P9) — rekonsiliasi detail vs RAB vs rekap satuan, inspeksi sel
// (kedaluwarsa, konflik, satuan) dan kategorisasi masalah.
// Jalankan dari app/next: node tests/run-report-group.mjs tests/volumeP9/3-recon.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import type { VolumeTable, WorkItem } from "@/domain/types";
import { VOLUME_ISSUE_CODES } from "@/domain/volumeP1";
import {
  cellIssues,
  detailVsRab,
  detailVsRabDetailed,
  groupIssues,
  itemDetailValue,
  itemRabValue,
  rekapVolumeByUnit,
} from "@/domain/volumeP9";
import { item, proj, volRow } from "./fixture";

test("detail dari keluaran tabel aktif; total sebagian tidak diterbitkan", () => {
  const lengkap = item({
    volTables: [
      {
        id: "VT-1",
        name: "T",
        schema: 1,
        columns: [
          { id: "VC-P", name: "P", type: "number" },
          { id: "VC-OUT", name: "V", type: "formula" },
        ],
        rows: [
          { id: "VTR-1", cells: { "VC-P": { raw: "2", value: 2 }, "VC-OUT": { raw: "=VC-P*2", value: 4 } } },
          { id: "VTR-2", cells: { "VC-P": { raw: "3", value: 3 }, "VC-OUT": { raw: "=VC-P*2", value: 6 } } },
        ],
        outputColumnId: "VC-OUT",
      },
    ],
    activeVolTableId: "VT-1",
  });
  assert.equal(itemDetailValue(lengkap), 10);

  const sebagian: WorkItem = {
    ...lengkap,
    volTables: [
      {
        ...lengkap.volTables![0],
        rows: [
          { id: "VTR-1", cells: { "VC-P": { raw: "2", value: 2 }, "VC-OUT": { raw: "=VC-P*2", value: 4 } } },
          { id: "VTR-2", cells: { "VC-P": { raw: "3", value: 3 }, "VC-OUT": {} } },
        ],
      },
    ],
  };
  assert.ok(Number.isNaN(itemDetailValue(sebagian)), "baris berisi tanpa keluaran = tidak lengkap, bukan 0");

  const kosong = { ...lengkap, volTables: [{ ...lengkap.volTables![0], rows: [] }] };
  assert.ok(Number.isNaN(itemDetailValue(kosong)), "tanpa baris = tidak ada nilai, bukan 0");
});

test("detail rincian lama 25,82 dan qty manual; RAB kosong = NaN bukan 0", () => {
  const dinding = item({
    vol: [
      volRow({ id: "VR-1", kind: "pl", n: 1, p: 10, l: 3.5 }),
      volRow({ id: "VR-2", kind: "pl", n: -2, p: 0.9, l: 2.1 }),
      volRow({ id: "VR-3", kind: "pl", n: -3, p: 1.5, l: 1.2 }),
    ],
  });
  assert.equal(Math.round(itemDetailValue(dinding) * 100) / 100, 25.82);
  assert.equal(itemDetailValue(dinding), itemRabValue(dinding));

  const manual = item({ vol: [], qty: 12.5 });
  assert.equal(itemDetailValue(manual), 12.5);
  assert.equal(itemRabValue(manual), 12.5);

  const kosong = item({ vol: [], qty: undefined });
  assert.ok(Number.isNaN(itemDetailValue(kosong)));
  assert.ok(Number.isNaN(itemRabValue(kosong)), "qty kosong ≠ 0");
});

test("detailVsRab: keluaran tabel vs RAB lama dilaporkan terpisah, delta tidak dibulatkan", () => {
  const p = proj([
    item({
      id: "WI-1",
      unit: "m²",
      vol: [volRow({ p: 10, l: 2.582 })], // RAB lama = 25,82
      volTables: [
        {
          id: "VT-1",
          name: "T",
          schema: 1,
          columns: [{ id: "VC-OUT", name: "V", type: "number" }],
          rows: [{ id: "VTR-1", cells: { "VC-OUT": { value: 30 } } }],
          outputColumnId: "VC-OUT",
        },
      ],
      activeVolTableId: "VT-1",
    }),
  ]);
  const rows = detailVsRab(p);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].itemId, "WI-1");
  assert.equal(rows[0].detail, 30);
  assert.equal(Math.round(rows[0].rab * 100) / 100, 25.82);
  assert.equal(Math.round(rows[0].delta * 100) / 100, 4.18);

  const detail = detailVsRabDetailed(p);
  assert.equal(detail[0].sheetId, "P-P9");
  assert.equal(detail[0].unit, "m²");
  assert.equal(detail[0].itemName, "Dinding");
});

test("rekap per satuan: tidak mencampur satuan dan menahan total bila ada yang tidak lengkap", () => {
  const p = proj([
    item({ id: "WI-1", unit: "m²", vol: [volRow({ id: "VR-1", p: 10, l: 3.5 })], qty: 35 }),
    item({ id: "WI-2", unit: "m²", vol: [volRow({ id: "VR-2", p: 2, l: 2 })] }),
    item({ id: "WI-3", unit: "m³", vol: [], qty: 4 }),
  ]);
  const rows = rekapVolumeByUnit(p);
  const m2 = rows.find((r) => r.unit === "m²");
  const m3 = rows.find((r) => r.unit === "m³");
  assert.ok(m2 && m3);
  assert.equal(m2.items, 2);
  assert.equal(m2.incomplete, 0);
  assert.equal(m2.detail, 35 + 4);
  assert.equal(m2.rab, 35 + 4);
  assert.equal(m3.items, 1);
  assert.equal(m3.detail, 4);

  const pRusak = proj([
    item({ id: "WI-1", unit: "m²", vol: [volRow({ id: "VR-1", p: 10, l: 3.5 })], qty: 35 }),
    item({ id: "WI-2", unit: "m²", volTables: [{ id: "VT-1", name: "T", schema: 1, columns: [{ id: "VC-OUT", name: "V", type: "formula" }], rows: [{ id: "VTR-1", cells: { "VC-OUT": { raw: "=1/0" } } }], outputColumnId: "VC-OUT" }], activeVolTableId: "VT-1" }),
  ]);
  const m2Rusak = rekapVolumeByUnit(pRusak).find((r) => r.unit === "m²");
  assert.ok(m2Rusak);
  assert.equal(m2Rusak.incomplete, 1);
  assert.ok(Number.isNaN(m2Rusak.detail), "total sebagian tidak boleh diterbitkan");
  assert.ok(Number.isNaN(m2Rusak.delta));
});

test("inspeksi sel: kedaluwarsa, konflik pilihan, satuan sel ≠ kolom, status stale", () => {
  const t: VolumeTable = {
    id: "VT-1",
    name: "T",
    schema: 1,
    columns: [
      { id: "VC-P", name: "P", type: "number" as const },
      { id: "VC-L", name: "L", type: "number" as const },
      { id: "VC-OUT", name: "V", type: "formula" as const, unit: "m²" },
      { id: "VC-PIL", name: "Tipe", type: "choice" as const, options: ["dinding", "kolom"] },
    ],
    rows: [
      {
        id: "VTR-1",
        cells: {
          "VC-P": { raw: "10", value: 10 },
          "VC-L": { raw: "3,5", value: 3.5 },
          "VC-OUT": { raw: "=VC-P*VC-L", value: 99, unit: "m³" },
          "VC-PIL": { value: "balok" },
        },
      },
      { id: "VTR-2", cells: { "VC-OUT": { status: "stale" as const, value: 5 } } },
    ],
    outputColumnId: "VC-OUT",
  };
  const issues = cellIssues(proj([item({ volTables: [t], activeVolTableId: "VT-1" })]));
  assert.ok(issues.some((i) => i.code === VOLUME_ISSUE_CODES.CELL && /^Nilai kedaluwarsa/.test(i.msg) && /99/.test(i.msg)));
  assert.ok(issues.some((i) => i.code === VOLUME_ISSUE_CODES.CELL && /^Konflik/.test(i.msg)));
  assert.ok(issues.some((i) => i.code === VOLUME_ISSUE_CODES.UNIT && /Satuan sel/.test(i.msg)));
  assert.ok(issues.some((i) => i.code === VOLUME_ISSUE_CODES.CELL && /status sel menandai nilai lama/.test(i.msg)));
});

test("kategorisasi: kelompok tetap, kosong dibuang, kedaluwarsa/satuan/siklus terpisah", () => {
  const groups = groupIssues([
    { sev: "warn", code: VOLUME_ISSUE_CODES.CELL, msg: "Nilai kedaluwarsa pada sel X" },
    { sev: "warn", code: VOLUME_ISSUE_CODES.UNIT, msg: "satuan beda" },
    { sev: "warn", code: VOLUME_ISSUE_CODES.REF_CYCLE, msg: "siklus" },
    { sev: "error", code: VOLUME_ISSUE_CODES.TABLE, msg: "tabel rusak" },
  ]);
  assert.deepEqual(
    groups.map((g) => g.category),
    ["tabel", "siklus", "satuan", "kedaluwarsa"],
  );
  assert.equal(groups.find((g) => g.category === "kedaluwarsa")?.issues.length, 1);
  assert.deepEqual(groupIssues([]), []);
});
