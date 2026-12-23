// Uji regresi P9-1 - referensi antarbaris setelah HIDE / REORDER / HAPUS kolom.
// Fokus: rujukan A1 (C1, C2) dan rujukan bernama (ID kolom), graf referensi ID,
// serta kebijakan hapus kolom permanen P2 vs P9.
// Semua data sintetis; sumber app dibaca saja.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyPrefsToTable,
  columnDeleteBlockers,
  columnPrefsFromTable,
  evaluateTable,
  moveColumnInTable,
  removeColumnPermanently,
  toggleColumnHidden,
  visibleColumns,
} from "@/domain/volumeP2";
import { normalizeVolumeTable } from "@/domain/volumeP1";
import { buildRefGraph, refIssues } from "@/domain/volumeP4";
import { columnDeleteImpact, cellIssues } from "@/domain/volumeP9";
import type { VolumeColumn, VolumeTable } from "@/domain/types";
import { multiTwoBuildings, SHEET_A, tableA, tableNamed } from "../support/fixture";
import { close } from "../support/num";

const outputOf = (t: VolumeTable): number => evaluateTable(t).output.value;

/** Edge graf dinormalkan agar dapat dibandingkan sebelum/sesudah perubahan tampilan. */
function edgeList(t: VolumeTable): string[] {
  const p = multiTwoBuildings();
  p.items = [{ id: "WI-T", level: 0, type: "item", name: "Tabel", unit: "m²", volTables: [t], activeVolTableId: t.id }];
  const g = buildRefGraph(p);
  return [...g.out.entries()].map(([from, to]) => `${from} -> ${[...to].sort().join(",")}`).sort();
}

test("HIDE: menyembunyikan kolom tidak mengubah urutan kolom, data, rumus atau hasil", () => {
  const t = tableA();
  const before = evaluateTable(t);
  const prefs = toggleColumnHidden(t, columnPrefsFromTable(t), "VC-A-L");
  const hiddenTable = applyPrefsToTable(t, prefs);
  assert.deepEqual(hiddenTable.columns.map((c) => c.id), t.columns.map((c) => c.id), "urutan kolom tidak boleh berubah saat hide");
  assert.equal(hiddenTable.columns.find((c) => c.id === "VC-A-L")?.hidden, true);
  assert.deepEqual(hiddenTable.rows, t.rows, "data/rumus tidak boleh berubah saat hide");
  assert.deepEqual(evaluateTable(hiddenTable), before, "hasil hitung tidak boleh berubah saat hide");
  assert.equal(visibleColumns(hiddenTable).some((c) => c.id === "VC-A-L"), false, "kolom tersembunyi tidak tampil");
  close(outputOf(hiddenTable), 84.8, 1e-9, "keluaran tabel A setelah hide");
});

test("HIDE: rujukan antarbaris A1 tetap menunjuk sel yang sama setelah hide", () => {
  const t = tableA();
  const hidden = applyPrefsToTable(t, toggleColumnHidden(t, columnPrefsFromTable(t), "VC-A-L"));
  const rows = evaluateTable(hidden).rows;
  assert.equal(rows[1].cells["VC-A-ISI"].value, 33.2, "baris 2 = C1 - P*L harus tetap 33,2");
  assert.equal(rows[2].cells["VC-A-ISI"].value, 16.6, "baris 3 = C2*0,5 harus tetap 16,6");
});

test("REORDER: rujukan bernama (ID kolom) tetap benar setelah kolom digeser", () => {
  const t = tableNamed();
  const moved = moveColumnInTable(t, "VC-N-ISI", -2);
  assert.deepEqual(moved.columns.map((c) => c.id), ["VC-N-ISI", "VC-N-L", "VC-N-P"]);
  assert.equal(outputOf(moved), 42, "=VC-N-P*VC-N-L tidak boleh berubah arti saat kolom digeser");
});

test("REORDER: rujukan A1 antarbaris sesuai kontrak geser-aman (hasil harus tetap 84,8)", () => {
  const t = tableA();
  const before = outputOf(t);
  close(before, 84.8, 1e-9, "sebelum geser");
  const moved = moveColumnInTable(t, "VC-A-ISI", -2);
  assert.deepEqual(moved.columns.map((c) => c.id), ["VC-A-ISI", "VC-A-L", "VC-A-P", "VC-A-REF", "VC-A-CAT"]);
  const after = outputOf(moved);
  assert.equal(after, before, `geser kolom mengubah arti rujukan A1: sebelum ${before}, sesudah ${after}`);
});

test("REORDER via simpan susunan (applyPrefsToTable) juga harus mempertahankan hasil", () => {
  const t = tableA();
  const before = outputOf(t);
  const prefs = { order: ["VC-A-ISI", "VC-A-P", "VC-A-L", "VC-A-REF", "VC-A-CAT"] };
  const saved = applyPrefsToTable(t, prefs);
  assert.equal(saved.columns[0].id, "VC-A-ISI");
  assert.equal(outputOf(saved), before, "menyimpan susunan kolom tidak boleh mengubah nilai rumus");
});

test("HAPUS: kolom yang dirujuk diblokir oleh penjaga P2 dan dampak P9", () => {
  const t = tableA();
  const blockers = columnDeleteBlockers(t, "VC-A-L");
  assert.ok(blockers.length >= 1, `penjaga P2 harus mengembalikan alasan, dapat ${JSON.stringify(blockers)}`);
  const impact = columnDeleteImpact(multiTwoBuildings(), "IA-2", "VT-A", "VC-A-L");
  assert.equal(impact.allowed, false);
  assert.ok(impact.dependents.length >= 1, "P9 harus menemukan sel yang merujuk VC-A-L lewat ID");
  assert.ok(impact.dependents.every((d) => d.columnId === "VC-A-ISI"));
});

test("HAPUS: kebijakan P2 (blokir bila ada data) berbeda dari P9 (izinkan bila tanpa dependen)", () => {
  // Kolom tambahan berisi data tetapi tidak dirujuk siapa pun.
  const col: VolumeColumn = { id: "VC-EXTRA", name: "Ekstra", type: "number" };
  const t: VolumeTable = {
    ...tableA(),
    columns: [...tableA().columns, col],
    rows: tableA().rows.map((r, i) => (i === 0 ? { ...r, cells: { ...r.cells, "VC-EXTRA": { raw: "5", value: 5 } } } : r)),
  };
  const blockers = columnDeleteBlockers(t, "VC-EXTRA");
  const p = multiTwoBuildings();
  p.items.find((x) => x.id === "IA-2")!.volTables = [t];
  const impact = columnDeleteImpact(p, "IA-2", t.id, "VC-EXTRA");
  assert.ok(blockers.some((b) => /berisi data/.test(b)), "P2 memblokir karena masih berisi data");
  assert.equal(impact.allowed, true, "P9 mengizinkan karena tidak ada dependen (data hilang hanya dilaporkan)");
  assert.ok(impact.reasons.some((r) => /hilang permanen/.test(r)), JSON.stringify(impact.reasons));
});

test("HAPUS tanpa penjaga: removeColumnPermanently merusak rumus yang merujuk kolom itu", () => {
  const t = tableA();
  const removed = removeColumnPermanently(t, "VC-A-L");
  assert.equal(removed.columns.some((c) => c.id === "VC-A-L"), false);
  const ev = evaluateTable(removed);
  assert.equal(ev.output.filled, 0, "semua baris keluaran gagal setelah kolom rujukan dihapus paksa");
  // Bukti bahwa penjaga memang wajib dipanggil pemanggil sebelum fungsi ini.
  assert.ok(columnDeleteBlockers(t, "VC-A-L").length >= 1);
});

test("HIDE: kolom tersembunyi tetap diperiksa P9 (bukan dilewati)", () => {
  const table: VolumeTable = {
    id: "VT-H",
    name: "Tersembunyi",
    schema: 1,
    columns: [
      { id: "H-A", name: "A", type: "number" },
      { id: "H-B", name: "B", type: "formula", hidden: true },
    ],
    rows: [{ id: "HR1", cells: { "H-A": { raw: "2", value: 2 }, "H-B": { raw: "=H-A/0" } } }],
    outputColumnId: "H-A",
  };
  const p = multiTwoBuildings();
  const ia2 = p.items.find((x) => x.id === "IA-2")!;
  ia2.volTables = [table];
  ia2.activeVolTableId = "VT-H";
  assert.ok(cellIssues(p).some((i) => i.itemId === "IA-2" && /H-B/.test(i.msg)), "kolom tersembunyi harus tetap diperiksa P9");
});

test("HIDE/REORDER tidak mengubah graf referensi ID maupun daftar masalahnya", () => {
  const t = tableA();
  const before = edgeList(t);
  const hidden = applyPrefsToTable(t, toggleColumnHidden(t, columnPrefsFromTable(t), "VC-A-L"));
  const moved = moveColumnInTable(t, "VC-A-ISI", -2);
  assert.deepEqual(edgeList(hidden), before, "hide tidak boleh mengubah sisi graf");
  assert.deepEqual(edgeList(moved), before, "reorder tidak boleh mengubah sisi graf");

  const p = multiTwoBuildings();
  const issuesBefore = refIssues(p).map((i) => `${i.code}|${i.msg}`).sort();
  const p2 = multiTwoBuildings();
  const item = p2.items.find((x) => x.id === "IA-2")!;
  item.volTables = [hidden];
  const issuesAfter = refIssues(p2).map((i) => `${i.code}|${i.msg}`).sort();
  assert.deepEqual(issuesAfter, issuesBefore, "hide tidak boleh memunculkan/menghilangkan masalah referensi");
});

test("alamat rentang tetap setelah pindah, hide, JSON, dan pulihkan susunan", () => {
  const t = tableA();
  t.rows[2].cells["VC-A-ISI"].raw = "=SUM(C1:C2)*0,5";
  const moved = moveColumnInTable(t, "VC-A-ISI", -2);
  const hidden = applyPrefsToTable(moved, { hidden: ["VC-A-P"] });
  const normalized = normalizeVolumeTable(JSON.parse(JSON.stringify(hidden)));
  assert.ok(typeof normalized !== "string");
  assert.equal(outputOf(normalized), outputOf(t));
  const restored = applyPrefsToTable(normalized, { order: t.columns.map(c => c.id) });
  assert.deepEqual(restored.rows, t.rows);
  assert.equal(outputOf(restored), outputOf(t));
});
