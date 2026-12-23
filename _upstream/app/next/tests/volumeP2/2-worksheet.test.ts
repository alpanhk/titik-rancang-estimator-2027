// Uji P2 (A2) bagian 2 - worksheet fleksibel: profil 12 kolom, susunan kolom,
// keluaran aktif, konteks rumus/evaluasi lewat mesin P3, isi relatif/absolut,
// autocomplete, tempel tabel, hapus permanen. Semua angka absolut / sintetis.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Project, ProjectInfo, VolumeTable, WorkItem } from "@/domain/types";
import { projectStore } from "@/state/project";
import {
  VOL_STANDARD_COLUMN_ID,
  VOL_STANDARD_TITLES,
  appendTableRow,
  applyPrefsToTable,
  applyTablePaste,
  autocompleteParameters,
  cellAddress,
  cellRawText,
  cellStatus,
  columnDeleteBlockers,
  columnLetter,
  columnPrefsFromTable,
  duplicateTableRow,
  ensureStandardColumns,
  evaluateTable,
  newVolumeWorksheet,
  normalizeColumnPrefs,
  orderedColumns,
  outputCandidates,
  outputSummary,
  parseCellAddress,
  previewFill,
  previewTablePaste,
  removeColumnPermanently,
  restoreDefaultColumns,
  setColumnWidth,
  shiftFormulaRefs,
  tableFormulaContext,
  tableToTsv,
  toggleColumnHidden,
  visibleColumns,
  withCellText,
  withOutputColumn,
  wordAt,
  insertSuggestion,
  hasStandardColumns,
  FORMULA_PRESETS,
} from "@/domain/volumeP2";

const info = (): ProjectInfo => ({ name: "Proyek P2", lokasi: "", tahun: 2026, pemilik: "", sumberHarga: "", acuan: "", overhead: 0, profit: 0, ppn: 11, durasi: 7, minggu: 0, luas: 0, lantai: 1 });
const proj = (items: WorkItem[]): Project => ({ id: "P-P2W", info: info(), items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false });
function withProject<T>(p: Project, fn: () => T): T {
  const s0 = projectStore.get();
  try {
    projectStore.set({ projects: { [p.id]: p }, order: [p.id], activeId: p.id, dirty: {}, savedAt: {}, log: [], undo: [], redo: [] });
    return fn();
  } finally {
    projectStore.set({ projects: s0.projects, order: s0.order, activeId: s0.activeId, dirty: s0.dirty, savedAt: s0.savedAt, log: s0.log, undo: [], redo: [] });
  }
}

const stdTable = (): VolumeTable => newVolumeWorksheet({ id: "VT-UJI", name: "Uji" });

test("profil 12 kolom: judul persis dan berurutan sesuai kontrak KOLOM", () => {
  assert.deepEqual([...VOL_STANDARD_TITLES], ["NO", "URAIAN PEKERJAAN", "KET", "PJG", "LBR", "TINGGI", "LUAS/ISI", "JML", "KOEFISIEN", "ISI", "VOLUME", "SAT"]);
  const t = stdTable();
  assert.deepEqual(t.columns.map((c) => c.name), [...VOL_STANDARD_TITLES]);
  assert.equal(t.outputColumnId, VOL_STANDARD_COLUMN_ID.volume);
  assert.equal(t.rows.length, 1);
  assert.ok(hasStandardColumns(t));
  // ID kolom ≠ ID parameter (identitas instance vs parameter katalog).
  for (const c of t.columns) {
    assert.ok(c.id.startsWith("VCSTD-"));
    assert.ok(c.paramId?.startsWith("VPM-"));
    assert.notEqual(c.id, c.paramId);
  }
  // NO, URAIAN dan SAT diwariskan dari RAB → terkunci.
  for (const id of [VOL_STANDARD_COLUMN_ID.no, VOL_STANDARD_COLUMN_ID.uraian, VOL_STANDARD_COLUMN_ID.sat]) {
    assert.equal(t.columns.find((c) => c.id === id)?.locked, true);
  }
});

test("ensureStandardColumns: menambah yang hilang di depan, mempertahankan kolom tambahan", () => {
  const t = stdTable();
  const custom = { id: "VC-X", name: "Tebal", type: "number" as const, unit: "cm" };
  const partial: VolumeTable = { ...t, columns: [t.columns[2], custom], rows: t.rows };
  const fixed = ensureStandardColumns(partial);
  assert.equal(fixed.columns.length, 13);
  assert.deepEqual(fixed.columns.slice(0, 12).map((c) => c.name), [...VOL_STANDARD_TITLES]);
  assert.equal(fixed.columns[12].id, "VC-X");
  assert.equal(ensureStandardColumns(fixed), fixed, "idempoten tanpa perubahan");
});

test("alamat sel A1 dua arah", () => {
  assert.equal(columnLetter(0), "A");
  assert.equal(columnLetter(25), "Z");
  assert.equal(columnLetter(26), "AA");
  assert.equal(columnLetter(27), "AB");
  assert.equal(columnLetter(51), "AZ");
  assert.equal(columnLetter(52), "BA");
  assert.equal(cellAddress(1, 2), "B2");
  assert.deepEqual(parseCellAddress("$B$2"), { col: 1, row: 2 });
  assert.deepEqual(parseCellAddress("aa10"), { col: 26, row: 10 });
  assert.equal(parseCellAddress("2B"), null);
});

test("konteks rumus + evaluateTable: nilai dari P3, kosong ≠ 0, galat tidak dihitung", () => {
  const t = stdTable();
  const [PJG, LBR, ISI, VOL] = [VOL_STANDARD_COLUMN_ID.pjg, VOL_STANDARD_COLUMN_ID.lbr, VOL_STANDARD_COLUMN_ID.isi, VOL_STANDARD_COLUMN_ID.volume];
  const rows: VolumeTable["rows"] = [
    { id: "R1", cells: { [PJG]: { raw: "10", value: 10 }, [LBR]: { raw: "3,5", value: 3.5 }, [ISI]: { raw: "=PJG*LBR" }, [VOL]: { raw: "=ISI" } } },
    { id: "R2", cells: { [PJG]: { raw: "2", value: 2 }, [LBR]: { raw: "1", value: 1 }, [ISI]: { raw: "=PJG*LBR" }, [VOL]: { raw: "=ISI" } } },
    { id: "R3", cells: { [PJG]: { raw: "rusak", value: null as unknown as number }, [ISI]: { raw: "=PJG*2" }, [VOL]: { raw: "=ISI" } } },
  ];
  const table: VolumeTable = { ...t, rows };
  const ctx = tableFormulaContext(table, 0);
  assert.equal(ctx.params?.PJG, 10);
  assert.equal(ctx.params?.LBR, 3.5);
  // Kolom standar: A=NO, B=URAIAN, C=KET, D=PJG, E=LBR, ...
  assert.equal(ctx.cells?.get("D1"), 10);
  assert.equal(ctx.cells?.get("E1"), 3.5);

  const ev = evaluateTable(table);
  assert.equal(ev.rows[0].cells[ISI].value, 35);
  assert.equal(ev.rows[0].cells[VOL].value, 35);
  assert.equal(ev.rows[1].cells[VOL].value, 2);
  assert.equal(ev.output.value, 37, "hanya nilai sah yang dijumlahkan");
  assert.equal(ev.output.filled, 2);
  assert.ok(ev.issues.some((x) => x.rowId === "R3" && x.sev === "error"));

  assert.equal(cellStatus(undefined), "empty");
  assert.equal(cellStatus({ raw: "=1+1", value: 2, status: "ok" }), "ok");
  assert.equal(cellRawText(table.rows[1], table.columns.find((c) => c.id === ISI)), "=PJG*LBR");
});

test("withCellText: raw dipertahankan, nilai dihitung P3, kosong menghapus sel", () => {
  const t = stdTable();
  const PJG = VOL_STANDARD_COLUMN_ID.pjg;
  const ISI = VOL_STANDARD_COLUMN_ID.isi;
  let x = withCellText(t, 0, PJG, "10");
  x = withCellText(x, 0, VOL_STANDARD_COLUMN_ID.lbr, "3,5");
  x = withCellText(x, 0, ISI, "=PJG*LBR");
  assert.equal(x.rows[0].cells[ISI].value, 35);
  assert.equal(x.rows[0].cells[ISI].raw, "=PJG*LBR");
  const bad = withCellText(x, 0, ISI, "=PJG*");
  assert.equal(bad.rows[0].cells[ISI].raw, "=PJG*");
  assert.equal(bad.rows[0].cells[ISI].status, "error");
  assert.equal(bad.rows[0].cells[ISI].value, null);
  const cleared = withCellText(x, 0, ISI, "  ");
  assert.equal(cleared.rows[0].cells[ISI], undefined);
});

test("susunan kolom: sembunyikan/pulihkan/geser/lebar, simpan ke tabel, bertahan dari prefs", () => {
  const t = stdTable();
  const prefs0 = {};
  let prefs = toggleColumnHidden(t, prefs0, VOL_STANDARD_COLUMN_ID.ket);
  assert.deepEqual(visibleColumns(t, prefs).map((c) => c.id).includes(VOL_STANDARD_COLUMN_ID.ket), false);
  prefs = toggleColumnHidden(t, prefs, VOL_STANDARD_COLUMN_ID.ket);
  assert.deepEqual(visibleColumns(t, prefs).map((c) => c.id).includes(VOL_STANDARD_COLUMN_ID.ket), true);

  const moved = orderedColumns(t, { order: [VOL_STANDARD_COLUMN_ID.volume, ...t.columns.map((c) => c.id)] });
  assert.equal(moved[0].id, VOL_STANDARD_COLUMN_ID.volume);

  const sized = setColumnWidth(prefs, VOL_STANDARD_COLUMN_ID.pjg, 120);
  assert.equal(sized.width?.[VOL_STANDARD_COLUMN_ID.pjg], 120);
  assert.equal(normalizeColumnPrefs({ width: { a: 10 }, hidden: ["x", "x"] }).width, undefined);
  assert.deepEqual(normalizeColumnPrefs({ hidden: ["x", "x"] }).hidden, ["x"]);

  const hiddenTable = { ...t, columns: t.columns.map((c) => (c.id === VOL_STANDARD_COLUMN_ID.lbr ? { ...c, hidden: true } : c)) };
  const fromTable = columnPrefsFromTable(hiddenTable);
  assert.deepEqual(fromTable.hidden, [VOL_STANDARD_COLUMN_ID.lbr]);

  const saved = applyPrefsToTable(t, sized);
  assert.equal(saved.columns.find((c) => c.id === VOL_STANDARD_COLUMN_ID.pjg)?.width, 120);
  assert.deepEqual(saved.rows, t.rows, "data/rumus tidak berubah oleh susunan tampilan");

  const restored = orderedColumns(t, restoreDefaultColumns(t));
  assert.deepEqual(restored.slice(0, 12).map((c) => c.name), [...VOL_STANDARD_TITLES]);
});

test("keluaran aktif: kandidat numerik, satu keluaran, ringkasan tetap terbaca walau tersembunyi", () => {
  const t = withCellText(stdTable(), 0, VOL_STANDARD_COLUMN_ID.pjg, "4");
  const fixed = withCellText(t, 0, VOL_STANDARD_COLUMN_ID.isi, "=PJG*2");
  const cands = outputCandidates(fixed);
  assert.ok(cands.some((c) => c.id === VOL_STANDARD_COLUMN_ID.isi));
  assert.ok(!cands.some((c) => c.type === "text"));
  assert.equal(withOutputColumn(fixed, "VC-TIDAK-ADA"), null);
  const withOut = withOutputColumn(fixed, VOL_STANDARD_COLUMN_ID.isi);
  assert.equal(withOut?.outputColumnId, VOL_STANDARD_COLUMN_ID.isi);
  const sum = outputSummary(withOut!);
  assert.equal(sum.value, 8);
  assert.equal(sum.name, "ISI");
  // disembunyikan: ringkasan keluaran tetap tersedia
  const hidden = { ...withOut!, columns: withOut!.columns.map((c) => (c.id === VOL_STANDARD_COLUMN_ID.isi ? { ...c, hidden: true } : c)) };
  assert.equal(outputSummary(hidden).value, 8);
});

test("isi drag: rujukan relatif bergeser, absolut ($) tetap; angka disalin", () => {
  assert.equal(shiftFormulaRefs("=2*B3*SUM(C3:C8)-D5", 1, 2), "=2*C5*SUM(D5:D10)-E7");
  assert.equal(shiftFormulaRefs("=$B$2+B$2+$B2+B2", 2, 3), "=$B$2+D$2+$B5+D5");
  assert.equal(shiftFormulaRefs("=[B2]*B2", 1, 0), "=[B2]*C2");
  assert.equal(shiftFormulaRefs('="B2"&B2', 0, 1), '="B2"&B3');
  assert.equal(shiftFormulaRefs("=Sheet!B2", 1, 1), "=Sheet!C3");
  assert.equal(shiftFormulaRefs("=10+2", 1, 1), "=10+2");
  assert.equal(shiftFormulaRefs("=A1", -1, 0), "=A1", "tidak menghasilkan kolom negatif");

  let t = appendTableRow(appendTableRow(stdTable()));
  t = withCellText(t, 0, VOL_STANDARD_COLUMN_ID.pjg, "10");
  t = withCellText(t, 1, VOL_STANDARD_COLUMN_ID.pjg, "4");
  t = withCellText(t, 2, VOL_STANDARD_COLUMN_ID.pjg, "2");
  t = withCellText(t, 0, VOL_STANDARD_COLUMN_ID.isi, "=D1*2");
  const preview = previewFill(t, { rowIndex: 0, columnId: VOL_STANDARD_COLUMN_ID.isi }, { rowCount: 3, columnCount: 1 });
  assert.equal(preview.errors.length, 0);
  assert.equal(preview.table.rows[1].cells[VOL_STANDARD_COLUMN_ID.isi].raw, "=D2*2", "rujukan sel relatif bergeser per baris");
  assert.equal(preview.table.rows[1].cells[VOL_STANDARD_COLUMN_ID.isi].value, 8);
  assert.equal(preview.table.rows[2].cells[VOL_STANDARD_COLUMN_ID.isi].value, 4);
  assert.equal(preview.changed, 2);
  const empty = previewFill(t, { rowIndex: 0, columnId: VOL_STANDARD_COLUMN_ID.ket }, { rowCount: 2, columnCount: 1 });
  assert.equal(empty.changed, 0);
  assert.equal(empty.errors.length, 1);
});

test("autocomplete parameter dan kata di kursor", () => {
  const names = ["PJG", "P", "PANJANG", "LUAS_ISI", "pjg"];
  assert.deepEqual(autocompleteParameters(names, "P"), ["PJG", "P", "PANJANG"]);
  assert.deepEqual(autocompleteParameters(names, "jang"), ["PANJANG"]);
  assert.deepEqual(autocompleteParameters(names, "isi"), ["LUAS_ISI"]);
  assert.deepEqual(autocompleteParameters(names, "", 2), ["PJG", "P"]);
  const w = wordAt("=PJG*LBR", 5);
  assert.deepEqual(w, { word: "LBR", start: 5, end: 8 });
  const ins = insertSuggestion("=PJG*LB", 7, "LBR");
  assert.deepEqual(ins, { text: "=PJG*LBR", caret: 8 });
});

test("tempel tabel fleksibel: pratinjau penuh, galat ditolak, terapkan satu transaksi", () => {
  const t = stdTable();
  const grid = [
    ["10", "3,5"],
    ["2", "1"],
  ];
  const pr = previewTablePaste(t, { rowIndex: 0, columnId: VOL_STANDARD_COLUMN_ID.pjg }, grid);
  assert.equal(pr.errors.length, 0);
  assert.equal(pr.table.rows.length, 2);
  assert.equal(pr.table.rows[0].cells[VOL_STANDARD_COLUMN_ID.pjg].value, 10);
  assert.equal(pr.table.rows[0].cells[VOL_STANDARD_COLUMN_ID.lbr].value, 3.5);
  assert.equal(pr.table.rows[1].cells[VOL_STANDARD_COLUMN_ID.pjg].value, 2);
  assert.equal(t.rows.length, 1, "tabel asli tidak berubah");

  const bad = previewTablePaste(t, { rowIndex: 0, columnId: VOL_STANDARD_COLUMN_ID.pjg }, [["abc"]]);
  assert.ok(bad.errors.length >= 1);

  const clear = previewTablePaste(withCellText(t, 0, VOL_STANDARD_COLUMN_ID.pjg, "5"), { rowIndex: 0, columnId: VOL_STANDARD_COLUMN_ID.pjg }, [[""]]);
  assert.equal(clear.table.rows[0].cells[VOL_STANDARD_COLUMN_ID.pjg], undefined);

  const item: WorkItem = { id: "WI-1", level: 0, type: "item", name: "Dinding", unit: "m²", volTables: [t], activeVolTableId: t.id };
  withProject(proj([item]), () => {
    assert.equal(applyTablePaste("WI-1", pr), true);
    assert.equal(projectStore.get().undo.length, 1);
    assert.equal(projectStore.get().projects["P-P2W"].items[0].volTables?.[0].rows.length, 2);
    assert.equal(applyTablePaste("WI-1", bad), false);
    assert.equal(projectStore.get().undo.length, 1);
  });
});

test("hapus kolom permanen: terpisah dari Kurangi, diblokir bila masih dirujuk", () => {
  const t = stdTable();
  assert.ok(columnDeleteBlockers(t, VOL_STANDARD_COLUMN_ID.volume).length >= 1, "kolom keluaran & standar diblokir");
  assert.ok(columnDeleteBlockers(t, VOL_STANDARD_COLUMN_ID.ket).some((x) => /standar/.test(x)));

  const custom = { id: "VC-X", name: "Catatan X", type: "text" as const };
  const withCustom: VolumeTable = { ...t, columns: [...t.columns, custom] };
  assert.deepEqual(columnDeleteBlockers(withCustom, "VC-X"), []);

  const filled: VolumeTable = { ...withCustom, rows: [{ id: "R1", cells: { "VC-X": { raw: "isi", value: "isi" } } }] };
  assert.ok(columnDeleteBlockers(filled, "VC-X").some((x) => /berisi data/.test(x)));

  const customNum = { id: "VC-N", name: "Angka", type: "number" as const };
  const t2: VolumeTable = {
    ...t,
    columns: [...t.columns, customNum],
    rows: [{ id: "R1", cells: { [VOL_STANDARD_COLUMN_ID.isi]: { raw: "=A1*2" } } }],
  };
  const idx = t2.columns.findIndex((c) => c.id === "VC-N");
  assert.ok(idx >= 0);
  assert.ok(columnDeleteBlockers(t2, "VC-N").some((x) => /parameter/.test(x)) === false);

  const removed = removeColumnPermanently(withCustom, "VC-X");
  assert.equal(removed.columns.some((c) => c.id === "VC-X"), false);
  assert.equal(removed.outputColumnId, t.outputColumnId);
  const removedOut = removeColumnPermanently(t, VOL_STANDARD_COLUMN_ID.volume);
  assert.equal(removedOut.outputColumnId, undefined);
});

test("baris tabel: tambah & duplikat mempertahankan sel", () => {
  const t = withCellText(stdTable(), 0, VOL_STANDARD_COLUMN_ID.pjg, "7");
  const added = appendTableRow(t);
  assert.equal(added.rows.length, 2);
  assert.notEqual(added.rows[0].id, added.rows[1].id);
  const dup = duplicateTableRow(t, t.rows[0].id);
  assert.equal(dup.rows.length, 2);
  assert.equal(dup.rows[1].cells[VOL_STANDARD_COLUMN_ID.pjg].value, 7);
  assert.deepEqual(duplicateTableRow(t, "TIDAK-ADA"), t);
});

test("tableToTsv: salinan tabel memakai raw sel dan kolom terlihat", () => {
  const t = withCellText(stdTable(), 0, VOL_STANDARD_COLUMN_ID.pjg, "10");
  const cols = [t.columns.find((c) => c.id === VOL_STANDARD_COLUMN_ID.pjg)!, t.columns.find((c) => c.id === VOL_STANDARD_COLUMN_ID.isi)!];
  assert.equal(tableToTsv(t, cols), "10\t");
  assert.ok(FORMULA_PRESETS.length >= 4, "preset opsional tersedia");
  assert.ok(FORMULA_PRESETS.every((x) => x.expr.startsWith("=")));
});
