// Regresi P0-01: alamat logis kolom (formulaColumnOrder) harus bertahan melewati
// seluruh perubahan presentasi yang sah dan semua jalur simpan/pulih.
// Semua data sintetis; sumber app dibaca saja.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyPrefsToTable,
  columnDeleteBlockers,
  columnPrefsFromTable,
  evaluateTable,
  moveColumnInTable,
  previewFill,
  removeColumnPermanently,
  toggleColumnHidden,
} from "@/domain/volumeP2";
import { buildRefGraph, refIssues, resolveRefValue } from "@/domain/volumeP4";
import { cellIssues } from "@/domain/volumeP9";
import { normalizeVolumeTable } from "@/domain/volumeP1";
import { projectStore, redo, serializeProjectPayload, setVolumeTable, undo, validateImported } from "@/state/project";
import type { Project, VolumeTable } from "@/domain/types";
import { SHEET_A, SHEET_B, multiTwoBuildings, tableA } from "../support/fixture";
import { close } from "../support/num";

const outputOf = (t: VolumeTable): number => evaluateTable(t).output.value;

/** Isi projectStore sementara lalu pulihkan persis seperti semula. */
function withStore(p: Project, fn: () => void): void {
  const s0 = projectStore.get();
  try {
    projectStore.set({ projects: { [p.id]: p }, order: [p.id], activeId: p.id, dirty: {}, savedAt: {}, log: [], undo: [], redo: [] });
    fn();
  } finally {
    projectStore.set({ projects: s0.projects, order: s0.order, activeId: s0.activeId, dirty: s0.dirty, savedAt: s0.savedAt, log: s0.log, undo: [], redo: [] });
  }
}

const activeTable = (p: Project, itemId: string): VolumeTable => {
  const it = p.items.find((x) => x.id === itemId);
  const t = it?.volTables?.find((x) => x.id === it.activeVolTableId);
  assert.ok(t, `tabel aktif ${itemId} tidak ada`);
  return t;
};

test("REORDER berulang: hasil 84,8 stabil dan pemulihan susunan mengembalikan baris asli", () => {
  const t = tableA();
  let cur = t;
  for (const d of [-2, -1, 4, 1, -3, 2]) {
    cur = moveColumnInTable(cur, "VC-A-ISI", d);
    close(outputOf(cur), 84.8, 1e-9, `sesudah geser ${d}`);
    assert.equal(evaluateTable(cur).rows[1].cells["VC-A-ISI"].value, 33.2, "rujukan antarbaris baris 2");
    assert.equal(evaluateTable(cur).rows[2].cells["VC-A-ISI"].value, 16.6, "rujukan antarbaris baris 3");
  }
  const restored = applyPrefsToTable(cur, { order: t.columns.map((c) => c.id) });
  assert.deepEqual(restored.rows, t.rows);
  close(outputOf(restored), 84.8, 1e-9);
});

test("HIDE + REORDER + pulihkan: data kolom tersembunyi utuh dan hasil tetap", () => {
  const t = tableA();
  const hidden = applyPrefsToTable(t, toggleColumnHidden(t, columnPrefsFromTable(t), "VC-A-L"));
  assert.equal(hidden.columns.find((c) => c.id === "VC-A-L")?.hidden, true);
  const moved = moveColumnInTable(hidden, "VC-A-ISI", -2);
  close(outputOf(moved), 84.8, 1e-9, "hide lalu geser");
  assert.equal(moved.rows[1].cells["VC-A-L"]?.value, 0.9, "nilai kolom tersembunyi tidak hilang");
  const restored = applyPrefsToTable(moved, { order: t.columns.map((c) => c.id) });
  assert.deepEqual(restored.rows, t.rows, "pemulihan susunan tidak mengubah data");
  close(outputOf(restored), 84.8, 1e-9, "pulihkan");
});

test("UNDO/REDO: susunan alamat dan arti rumus pulih tepat", () => {
  const p = multiTwoBuildings();
  withStore(p, () => {
    const t0 = activeTable(projectStore.get().projects[p.id], "IA-2");
    const moved = moveColumnInTable(t0, "VC-A-ISI", -2);
    assert.equal(setVolumeTable("IA-2", moved), true, "transaksi tabel harus diterima");
    const t1 = activeTable(projectStore.get().projects[p.id], "IA-2");
    assert.ok(t1.formulaColumnOrder, "susunan alamat harus tersimpan");
    close(outputOf(t1), 84.8, 1e-9, "sesudah geser");

    undo();
    const tu = activeTable(projectStore.get().projects[p.id], "IA-2");
    assert.deepEqual(tu.columns.map((c) => c.id), t0.columns.map((c) => c.id), "undo memulihkan urutan tampilan");
    close(outputOf(tu), 84.8, 1e-9, "sesudah undo");

    redo();
    const tr = activeTable(projectStore.get().projects[p.id], "IA-2");
    assert.deepEqual(tr.formulaColumnOrder, t1.formulaColumnOrder, "redo memulihkan susunan alamat");
    close(outputOf(tr), 84.8, 1e-9, "sesudah redo");
  });
});

test("SIMPAN/BUKA: formulaColumnOrder bertahan dan hasil tetap 84,8", () => {
  const p0 = multiTwoBuildings();
  const t0 = activeTable(p0, "IA-2");
  const moved = moveColumnInTable(t0, "VC-A-ISI", -2);
  const p: Project = { ...p0, items: p0.items.map((it) => (it.id === "IA-2" ? { ...it, volTables: [moved] } : it)) };
  const text = serializeProjectPayload(p);
  const reopened = validateImported(JSON.parse(text));
  assert.ok(typeof reopened !== "string", typeof reopened === "string" ? reopened : "");
  const t = activeTable(reopened.project, "IA-2");
  assert.deepEqual(t.formulaColumnOrder, moved.formulaColumnOrder, "susunan alamat harus bertahan simpan-buka");
  close(outputOf(t), 84.8, 1e-9, "sesudah buka");
  const again = moveColumnInTable(t, "VC-A-ISI", 2);
  close(outputOf(again), 84.8, 1e-9, "geser lagi sesudah buka");
});

test("HAPUS kolom: alamat kolom lain tidak bergeser dan rujukan ke kolom terhapus eksplisit", () => {
  const t = tableA();
  const edited: VolumeTable = {
    ...t,
    rows: t.rows.map((r, i) =>
      i === 0
        ? { ...r, cells: { ...r.cells, "VC-A-ISI": { raw: "10", value: 10 } } }
        : i === 1
          ? { ...r, cells: { ...r.cells, "VC-A-ISI": { raw: "=C1*2" } } }
          : { ...r, cells: { ...r.cells, "VC-A-ISI": { raw: "=B1" } } },
    ),
  };
  const removed = removeColumnPermanently(edited, "VC-A-L");
  const ev = evaluateTable(removed);
  assert.equal(ev.rows[1].cells["VC-A-ISI"].value, 20, "C1 tetap alamat ISI baris 1; kolom lain tidak bergeser");
  const deletedRef = ev.rows[2].cells["VC-A-ISI"];
  assert.equal(deletedRef.status, "error");
  assert.equal(deletedRef.value, null, "rujukan terhapus tidak boleh menjadi 0");
  assert.match(deletedRef.msg ?? "", /dihapus/i, `pesan harus menyebut kolom terhapus: ${deletedRef.msg}`);
  const issues = cellIssues({ ...multiTwoBuildings(), items: [{ id: "IA-2", level: 1, type: "item", name: "T", unit: "m²", volTables: [removed], activeVolTableId: removed.id }] });
  assert.ok(issues.some((i) => /dihapus/.test(i.msg)), `P9 harus menyebut kolom terhapus: ${JSON.stringify(issues)}`);
});

test("RUJUKAN LINTAS TABEL: sel tabel B menilai item yang memakai tabel A", () => {
  const p = multiTwoBuildings();
  const sheetB = p.multiRab!.sheets[SHEET_B];
  const items = sheetB.items.map((it) => {
    if (it.id !== "IB-2") return it;
    const tables = (it.volTables ?? []).map((t) =>
      t.id !== "VT-B"
        ? t
        : {
            ...t,
            columns: t.columns.map((c) => (c.id === "VC-B-REF" ? { ...c, ref: { kind: "item" as const, id: "IA-2", sheetId: SHEET_A, factor: 2 } } : c)),
            rows: t.rows.map((r) => ({ ...r, cells: { ...r.cells, "VC-B-REF": { ...r.cells["VC-B-REF"], refIds: ["IA-2"] } } })),
          },
    );
    return { ...it, volTables: tables };
  });
  p.multiRab!.sheets[SHEET_B] = { ...sheetB, items };
  const g = buildRefGraph(p);
  const r = resolveRefValue(p, g, { sheetId: SHEET_B, itemId: "IB-2", tableId: "VT-B", rowId: "VTR-B1", columnId: "VC-B-REF" });
  close(r.value, 84.8 * 2, 1e-9, "nilai tabel A lewat rujukan sel tabel B");
  assert.deepEqual(r.issues, [], "target lintas tabel ada, bukan target hilang");
  const missing = refIssues(p, g).filter((i) => i.code === "REF_TARGET" && /IA-2/.test(i.msg));
  assert.deepEqual(missing, [], "IA-2 ada, bukan target hilang");
});

test("ISI DRAG: pergeseran rumus mengikuti alamat logis, bukan posisi tampilan", () => {
  const t = tableA();
  const moved = moveColumnInTable(t, "VC-A-ISI", -2); // tampilan [ISI, L, P, REF, CAT]
  assert.deepEqual(moved.columns.map((c) => c.id).slice(0, 3), ["VC-A-ISI", "VC-A-L", "VC-A-P"]);
  // Baris 2 ISI berisi "=C1-VC-A-P*VC-A-L". Isi ke kanan satu kolom tampilan (L):
  // alamat ISI=C, alamat L=B → delta alamat -1, jadi C1 harus menjadi B1.
  const src = { rowIndex: 1, columnId: "VC-A-ISI" };
  const preview = previewFill(moved, src, { rowCount: 1, columnCount: 2 });
  const target = preview.table.rows[1].cells["VC-A-L"];
  assert.equal(target?.raw, "=B1-VC-A-P*VC-A-L", `rumus geser harus mengikuti alamat; dapat ${target?.raw}`);
});

test("HAPUS: penghalang memakai alamat logis kolom, bukan posisi tampilan", () => {
  const t = tableA();
  const moved = moveColumnInTable(t, "VC-A-ISI", -2); // ISI tetap alamat C, tampil pertama
  const blockers = columnDeleteBlockers(moved, "VC-A-ISI");
  assert.ok(blockers.some((b) => /alamat kolom C/.test(b)), `harus menyebut alamat C: ${JSON.stringify(blockers)}`);
});

test("PARAMETER: nama kolom ganda diselesaikan deterministik walau kolom digeser", () => {
  const t: VolumeTable = {
    id: "VT-D",
    name: "Duplikat",
    schema: 1,
    columns: [
      { id: "D-A", name: "Nilai", type: "number" },
      { id: "D-B", name: "Nilai", type: "number" },
      { id: "D-C", name: "Hasil", type: "formula", role: "output" },
    ],
    rows: [{ id: "R1", cells: { "D-A": { raw: "2", value: 2 }, "D-B": { raw: "7", value: 7 }, "D-C": { raw: "=Nilai*10" } } }],
    outputColumnId: "D-C",
  };
  const before = outputOf(t);
  assert.equal(before, 70, "alias ganda memakai kolom terakhir dalam urutan alamat (B)");
  const moved = moveColumnInTable(t, "D-B", -1);
  assert.deepEqual(moved.columns.map((c) => c.id), ["D-B", "D-A", "D-C"]);
  assert.equal(outputOf(moved), before, "urutan tampilan tidak boleh mengubah arti nama parameter ganda");
});

test("PARAMETER: rename kolom tidak mengubah arti rujukan A1/ID", () => {
  const t = tableA();
  const renamed: VolumeTable = { ...t, columns: t.columns.map((c) => (c.id === "VC-A-P" ? { ...c, name: "Panjang Baru" } : c)) };
  close(outputOf(renamed), 84.8, 1e-9);
  const normalized = normalizeVolumeTable(JSON.parse(JSON.stringify(renamed)));
  assert.ok(typeof normalized !== "string");
  close(outputOf(normalized), 84.8, 1e-9);
});
