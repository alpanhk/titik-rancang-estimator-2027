// Uji P2 (A2) bagian 1 - tempel tabular pada rincian lama: parse, pratinjau, terapkan,
// duplikat baris. Tidak menulis di luar fixture store.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Project, ProjectInfo, VolRow, WorkItem } from "@/domain/types";
import { projectStore } from "@/state/project";
import { applyPaste, duplicateVolRow, duplicateVolRows, parseTabularText, previewPaste, rowFieldText } from "@/domain/volumeP2";

const info = (): ProjectInfo => ({ name: "Proyek P2", lokasi: "", tahun: 2026, pemilik: "", sumberHarga: "", acuan: "", overhead: 0, profit: 0, ppn: 11, durasi: 7, minggu: 0, luas: 0, lantai: 1 });
const rows0 = (): VolRow[] => [
  { id: "VR-1", ket: "Dinding bersih", kind: "pl", n: 1, p: 10, l: 3.5 },
  { id: "VR-2", ket: "Pintu", kind: "pl", n: -1, p: 0.9, l: 2.1 },
];
const proj = (vol: VolRow[] = rows0()): Project => ({
  id: "P-P2",
  info: info(),
  items: [{ id: "WI-1", level: 0, type: "item", name: "Dinding", unit: "m²", vol } satisfies WorkItem],
  notes: {},
  sched: {},
  prog: {},
  act: {},
  hasModel: false,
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

test("parseTabularText: baris, kutip ganda, tab di dalam sel, CRLF", () => {
  assert.deepEqual(parseTabularText(""), []);
  assert.deepEqual(parseTabularText("a\tb\r\nc\td\n"), [["a", "b"], ["c", "d"]]);
  assert.deepEqual(parseTabularText("a\tb\nc\td"), [["a", "b"], ["c", "d"]]);
  assert.deepEqual(parseTabularText('"a\tb"\tc'), [["a\tb", "c"]]);
  assert.deepEqual(parseTabularText('"a""b"\tc'), [['a"b', "c"]]);
  assert.deepEqual(parseTabularText('"baris1\nbaris2"\tx'), [["baris1\nbaris2", "x"]]);
});

test("previewPaste: mengisi medan berurutan, menambah baris, tidak mengubah masukan", () => {
  const cur = rows0();
  const snapshot = JSON.stringify(cur);
  const pr = previewPaste(cur, { itemId: "WI-1", rowId: "VR-1", field: "ket" }, [
    ["Dinding total", "pl", "1", "10", "3,5"],
    ["Bukaan pintu", "pl", "-2", "0,9", "2,1"],
  ]);
  assert.equal(pr.errors.length, 0);
  assert.equal(pr.rows[0].ket, "Dinding total");
  assert.equal(pr.rows[0].p, 10);
  assert.equal(pr.rows[0].l, 3.5);
  assert.equal(pr.rows[1].ket, "Bukaan pintu");
  assert.equal(pr.rows[1].n, -2);
  assert.equal(pr.changed, 3, "hanya sel yang benar-benar berubah dihitung");
  assert.equal(JSON.stringify(cur), snapshot, "baris asli tidak boleh berubah");

  const grow = previewPaste(cur, { itemId: "WI-1", rowId: "VR-2", field: "ket" }, [["Baru 1"], ["Baru 2"]]);
  assert.equal(grow.rows.length, 3);
  assert.equal(grow.rows[2].ket, "Baru 2");
  assert.ok(new Set(grow.rows.map((r) => r.id)).size === 3, "id baris baru unik");
});

test("previewPaste: menolak jenis/angka/satuan/desimal salah, peringatan draf dimensi kosong", () => {
  const cur = rows0();
  const bad = previewPaste(cur, { itemId: "WI-1", rowId: "VR-1", field: "kind" }, [["tidak-ada"]]);
  assert.equal(bad.errors.length, 1);
  assert.match(bad.errors[0].msg, /tidak dikenal/);

  const badNum = previewPaste(cur, { itemId: "WI-1", rowId: "VR-1", field: "n" }, [["1,234"]]);
  assert.equal(badNum.errors.length, 1);
  assert.match(badNum.errors[0].msg, /ambigu/);

  const negDim = previewPaste(cur, { itemId: "WI-1", rowId: "VR-1", field: "p" }, [["-2"]]);
  assert.equal(negDim.errors.length, 1);
  assert.match(negDim.errors[0].msg, /negatif/);

  const badUnit = previewPaste(cur, { itemId: "WI-1", rowId: "VR-1", field: "unit" }, [["km"]]);
  assert.equal(badUnit.errors.length, 1);

  const badDec = previewPaste(cur, { itemId: "WI-1", rowId: "VR-1", field: "dec" }, [["9"]]);
  assert.equal(badDec.errors.length, 1);

  const draft = previewPaste([{ id: "VR-X", ket: "", kind: "pl", n: 1 }], { itemId: "WI-1", rowId: "VR-X", field: "p" }, [["2"]]);
  assert.equal(draft.errors.length, 0);
  assert.ok(draft.warnings.some((w) => /draf/.test(w.msg)), JSON.stringify(draft.warnings));

  const missing = previewPaste(cur, { itemId: "WI-1", rowId: "VR-TIDAK-ADA", field: "ket" }, [["x"]]);
  assert.equal(missing.errors.length, 1);
  const rawField = previewPaste(cur, { itemId: "WI-1", rowId: "VR-1", field: "raw" }, [["x"]]);
  assert.equal(rawField.errors.length, 1);
});

test("applyPaste: satu transaksi undo, hanya bila pratinjau bersih", () => {
  const p = proj();
  withProject(p, () => {
    const pr = previewPaste(rows0(), { itemId: "WI-1", rowId: "VR-1", field: "ket" }, [["Dinding diubah"]]);
    assert.equal(applyPaste("WI-1", pr), true);
    const after = projectStore.get().projects["P-P2"].items[0].vol ?? [];
    assert.equal(after[0].ket, "Dinding diubah");
    assert.equal(projectStore.get().undo.length, 1);
    assert.equal(projectStore.get().redo.length, 0);

    const bad = previewPaste(after, { itemId: "WI-1", rowId: "VR-1", field: "kind" }, [["xx"]]);
    assert.equal(applyPaste("WI-1", bad), false);
    assert.equal(projectStore.get().undo.length, 1, "pratinjau bergalat tidak menambah undo");
    assert.equal(applyPaste("WI-TIDAK-ADA", pr), false);
  });
});

test("duplicateVolRow/duplicateVolRows: menyalin medan, id baru, urutan tepat setelah sumber", () => {
  const rows = rows0();
  const one = duplicateVolRow(rows, "VR-1", "VR-1b");
  assert.equal(one.length, 3);
  assert.equal(one[1].id, "VR-1b");
  assert.equal(one[1].p, 10);
  assert.deepEqual(duplicateVolRow(rows, "VR-X", "y"), rows);
  assert.equal(duplicateVolRow(rows, "VR-1", "").length, 2);

  const many = duplicateVolRows(rows, ["VR-1", "VR-2"], (old, i) => `${old}-c${i}`);
  assert.equal(many.length, 4);
  assert.deepEqual(many.map((r) => r.id), ["VR-1", "VR-2", "VR-1-c0", "VR-2-c1"]);
  assert.deepEqual(duplicateVolRows(rows, [], () => "x"), rows);
});

test("rowFieldText: medan terbaca termasuk rumus jenis dan nilai hasil", () => {
  const r = rows0()[0];
  assert.equal(rowFieldText(r, "ket"), "Dinding bersih");
  assert.equal(rowFieldText(r, "kind"), "pl");
  assert.equal(rowFieldText(r, "p"), "10");
  assert.equal(rowFieldText(r, "unit"), "");
  assert.equal(rowFieldText(r, "value"), "35");
  assert.match(rowFieldText(r, "raw"), /P/);
});
