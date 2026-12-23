// Uji cakupan P0-03 (CIRCULAR REFERENCES) pada lapisan yang menjadi tanggung jawab
// kunci tulis `volume-cycles`: mesin rumus (P3), graf referensi + resolver (P4) dan
// audit (P9). Setiap butir III-B P0-03 diwakili satu tes:
// - siklus diri, dua sel, banyak sel, antarbaris, lintas tabel, lintas sheet,
//   lintas gedung, dan lewat node pekerjaan;
// - jalur dependensi ditampilkan manusiawi;
// - refIssues dan resolver sepakat;
// - perhitungan dependen ditandai tidak sah;
// - tanpa stack overflow/rekursi tak berujung dan tanpa fallback diam ke cache.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Project, VolumeTable } from "@/domain/types";
import { buildRefGraph, refIssues, resolveRefValue } from "@/domain/volumeP4";
import { evaluateFormulaSet } from "@/domain/volumeP3";
import { evaluateTable } from "@/domain/volumeP2";
import { evaluateTableA12 } from "@/domain/volumeA12";
import { multiTwoBuildings, proj, SHEET_A, SHEET_B } from "../support/fixture";

const CYCLE = "VOL-REF-CYCLE";
const arrows = (msg: string): number => (msg.match(/→/g) ?? []).length;
const cycleMsgs = (issues: { code: string; msg: string }[]): string[] =>
  issues.filter((i) => i.code === CYCLE).map((i) => i.msg);

/**
 * Kontrak konsistensi: refIssues dan resolver harus sepakat tentang siklus pada
 * sumber yang sama. Resolver tidak boleh menerbitkan angka yang dirakit dari
 * cabang siklik atau dari nilai cache.
 */
function assertResolversAgree(
  p: Project,
  from: { sheetId: string; itemId: string; rowId?: string; tableId?: string; columnId?: string },
  minArrows = 1,
): { refMsgs: string[]; resMsgs: string[]; value: number } {
  const g = buildRefGraph(p);
  const issues = refIssues(p, g);
  const r = resolveRefValue(p, g, from);
  const refMsgs = cycleMsgs(issues);
  const resMsgs = cycleMsgs(r.issues);
  assert.equal(resMsgs.length > 0, refMsgs.length > 0, `refIssues=${refMsgs.length} resolver=${resMsgs.length}`);
  assert.ok(refMsgs.length > 0, `refIssues tidak melaporkan siklus: ${JSON.stringify(issues.map((i) => [i.code, i.msg]))}`);
  assert.ok(Number.isNaN(r.value), `nilai siklus tidak boleh diterbitkan, dapat ${r.value}`);
  for (const msg of [...refMsgs, ...resMsgs]) assert.ok(arrows(msg) >= minArrows, `jalur pendek: ${msg}`);
  return { refMsgs, resMsgs, value: r.value };
}

// ---------- butir: direct self-reference, two-cell, multi-cell, cross-row ----------

test("P0-03 diri: baris merujuk dirinya sendiri ditandai dan nilainya bukan cache", () => {
  const p = proj([
    {
      id: "WI-S", level: 0, type: "item", name: "Dinding diri", unit: "m²",
      vol: [{ id: "R-S", ket: "diri", kind: "n", n: 5, ref: { kind: "row", id: "R-S" } }],
    },
  ]);
  const { refMsgs, resMsgs, value } = assertResolversAgree(p, { sheetId: p.id, itemId: "WI-S", rowId: "R-S" });
  assert.ok(refMsgs.some((m) => /dirinya sendiri/.test(m)), refMsgs.join(" | "));
  assert.ok(resMsgs.some((m) => /Dinding diri/.test(m)), resMsgs.join(" | "));
  assert.equal(value, Number.NaN);
});

test("P0-03 dua sel: A↔B antarbaris ditandai di refIssues dan resolver, nilai NaN", () => {
  const p = proj([
    {
      id: "WI-2C", level: 0, type: "item", name: "Dua sel", unit: "m²",
      vol: [
        { id: "R-A", ket: "A", kind: "n", n: 1, ref: { kind: "row", id: "R-B" } },
        { id: "R-B", ket: "B", kind: "n", n: 1, ref: { kind: "row", id: "R-A" } },
      ],
    },
  ]);
  assertResolversAgree(p, { sheetId: p.id, itemId: "WI-2C", rowId: "R-A" }, 2);
});

test("P0-03 banyak sel: A→B→C→A menampilkan jalur lengkap tiga langkah", () => {
  const p = proj([
    {
      id: "WI-MC", level: 0, type: "item", name: "Banyak sel", unit: "m²",
      vol: [
        { id: "R-A", ket: "A", kind: "n", n: 1, ref: { kind: "row", id: "R-B" } },
        { id: "R-B", ket: "B", kind: "n", n: 1, ref: { kind: "row", id: "R-C" } },
        { id: "R-C", ket: "C", kind: "n", n: 1, ref: { kind: "row", id: "R-A" } },
      ],
    },
  ]);
  const { refMsgs, resMsgs } = assertResolversAgree(p, { sheetId: p.id, itemId: "WI-MC", rowId: "R-A" }, 3);
  assert.ok(refMsgs.some((m) => /A/.test(m) && /B/.test(m) && /C/.test(m)), refMsgs.join(" | "));
  assert.ok(resMsgs.some((m) => /A/.test(m) && /B/.test(m) && /C/.test(m)), resMsgs.join(" | "));
});

test("P0-03 antarbaris rumus: siklus kolom antarbaris membatalkan sel dependen", () => {
  const t: VolumeTable = {
    id: "VT-XROW", name: "Lintas baris", schema: 1,
    columns: [
      { id: "C-A", name: "A", type: "formula" },
      { id: "C-B", name: "B", type: "formula" },
    ],
    rows: [
      { id: "r1", cells: { "C-A": { raw: "=B2", value: 7 } } },
      { id: "r2", cells: { "C-B": { raw: "=A1", value: 7 } } },
    ],
    outputColumnId: "C-A",
  };
  for (const ev of [evaluateTable(t), evaluateTableA12(t)]) {
    assert.equal(ev.rows[0].cells["C-A"].value, null);
    assert.equal(ev.rows[1].cells["C-B"].value, null);
    assert.ok(ev.issues.some((i) => /melingkar/.test(i.msg)), JSON.stringify(ev.issues));
    assert.equal(ev.output.filled, 0);
  }
});

// ---------- butir: cross-table ----------

const refTable = (id: string, colId: string, rowId: string, targetRowId: string): VolumeTable => ({
  id, name: id, schema: 1,
  columns: [{ id: colId, name: "Ref", type: "reference" }],
  rows: [{ id: rowId, cells: { [colId]: { value: 7, refIds: [targetRowId] } } }],
  outputColumnId: colId,
});

test("P0-03 lintas tabel: siklus sel T1→T2→T1 tidak menerbitkan nilai cache", () => {
  const p = proj([
    { id: "WI-1", level: 0, type: "item", name: "Tabel satu", unit: "m²", volTables: [refTable("VT-1", "VC-1", "VR-1", "VR-2")], activeVolTableId: "VT-1" },
    { id: "WI-2", level: 0, type: "item", name: "Tabel dua", unit: "m²", volTables: [refTable("VT-2", "VC-2", "VR-2", "VR-1")], activeVolTableId: "VT-2" },
  ]);
  const { value } = assertResolversAgree(p, { sheetId: p.id, itemId: "WI-1", rowId: "VR-1", tableId: "VT-1", columnId: "VC-1" }, 2);
  assert.notEqual(value, 7, "nilai cache 7 tidak boleh lolos sebagai hasil sah");
});

// ---------- butir: cross-sheet / cross-building / lewat node pekerjaan ----------

test("P0-03 lintas sheet: sel tabel A ↔ baris sheet B dideteksi dan dibatalkan", () => {
  const p = multiTwoBuildings();
  const ia2 = p.items.find((x) => x.id === "IA-2")!;
  const ta = ia2.volTables![0];
  ta.outputColumnId = "VC-A-REF";
  ta.rows[0].cells["VC-A-REF"] = { value: 25.82, refIds: ["VB-1"] };
  const ib1 = p.multiRab!.sheets[SHEET_B].items.find((x) => x.id === "IB-1")!;
  ib1.vol = [{ id: "VB-1", ket: "balik ke A", kind: "n", n: 1, ref: { kind: "row", id: "VTR-A1", sheetId: SHEET_A } }];
  const { refMsgs } = assertResolversAgree(p, { sheetId: SHEET_A, itemId: "IA-2", rowId: "VTR-A1", tableId: "VT-A", columnId: "VC-A-REF" }, 2);
  assert.ok(refMsgs.some((m) => /Gedung A/.test(m) && /Gedung B/.test(m)), refMsgs.join(" | "));
});

test("P0-03 lintas gedung: siklus item→tabel→item lewat node pekerjaan dibatalkan", () => {
  const p = multiTwoBuildings();
  // IA-1 (Gedung A) → item IB-2 (Gedung B) → keluaran tabel B → item IA-1.
  const ia1 = p.items.find((x) => x.id === "IA-1")!;
  ia1.vol = [...(ia1.vol ?? []), { id: "VA-X", ket: "ke B", kind: "n", n: 1, ref: { kind: "item", id: "IB-2", sheetId: SHEET_B } }];
  const { refMsgs, resMsgs, value } = assertResolversAgree(p, { sheetId: SHEET_A, itemId: "IA-1", rowId: "VA-X" }, 2);
  assert.ok(refMsgs.some((m) => /Gedung A/.test(m) && /Gedung B/.test(m)), refMsgs.join(" | "));
  assert.ok(resMsgs.some((m) => /Gedung A/.test(m) && /Gedung B/.test(m)), resMsgs.join(" | "));
  assert.notEqual(value, 51.64, "cache kolom referensi 51,64 tidak boleh lolos");
});

test("P0-03 lewat node pekerjaan: item A ↔ item B saling merujuk dibatalkan", () => {
  const p = proj([
    { id: "WI-A", level: 0, type: "item", name: "Pekerjaan A", unit: "m²", vol: [{ id: "RA", ket: "a", kind: "n", n: 1, ref: { kind: "item", id: "WI-B" } }] },
    { id: "WI-B", level: 0, type: "item", name: "Pekerjaan B", unit: "m²", vol: [{ id: "RB", ket: "b", kind: "n", n: 1, ref: { kind: "item", id: "WI-A" } }] },
  ]);
  assertResolversAgree(p, { sheetId: p.id, itemId: "WI-A", rowId: "RA" }, 2);
});

// ---------- butir: dependen tidak sah, tanpa cache, tanpa rekursi tak berujung ----------

test("P0-03 dependen: sel yang bergantung pada siklus ikut galat, bukan nilai cache", () => {
  const t: VolumeTable = {
    id: "VT-CYC2", name: "Siklik dependen", schema: 1,
    columns: [
      { id: "C-A", name: "A", type: "formula" },
      { id: "C-B", name: "B", type: "formula" },
      { id: "C-C", name: "C", type: "formula" },
    ],
    rows: [{ id: "R1", cells: { "C-A": { raw: "=B1", value: 7 }, "C-B": { raw: "=A1", value: 7 }, "C-C": { raw: "=A1+1", value: 8 } } }],
    outputColumnId: "C-A",
  };
  for (const ev of [evaluateTable(t), evaluateTableA12(t)]) {
    for (const col of ["C-A", "C-B", "C-C"]) {
      assert.equal(ev.rows[0].cells[col].value, null, `${col} masih memakai cache`);
      assert.equal(ev.rows[0].cells[col].status, "error");
    }
    assert.equal(ev.rows[0].cells["C-C"].value, null, "dependen tidak boleh menerbitkan 8 dari cache");
    assert.equal(ev.output.filled, 0);
    assert.equal(ev.output.value, 0);
  }
});

test("P0-03 kedalaman: rantai 700 baris berhenti di batas, tanpa stack overflow", () => {
  const rows = Array.from({ length: 700 }, (_, i) => ({
    id: `R-${i}`, ket: `r${i}`, kind: "n" as const, n: 1,
    ...(i < 699 ? { ref: { kind: "row" as const, id: `R-${i + 1}` } } : {}),
  }));
  const p = proj([{ id: "WI-DEEP", level: 0, type: "item", name: "Rantai dalam", unit: "m²", vol: rows }]);
  const g = buildRefGraph(p);
  const r = resolveRefValue(p, g, { sheetId: p.id, itemId: "WI-DEEP", rowId: "R-0" });
  assert.ok(Number.isNaN(r.value));
  assert.ok(r.issues.some((i) => i.code === "VOL-REF" && /batas/.test(i.msg)), JSON.stringify(r.issues));
});

test("P0-03 kedalaman rumus: rantai 200 sel berhenti di batas, tanpa stack overflow", () => {
  const entries = Array.from({ length: 200 }, (_, i) => ({
    key: `A${i + 1}`,
    expr: i < 199 ? `=A${i + 2}` : "=1",
  }));
  const r = evaluateFormulaSet(entries);
  assert.ok(r.cycles.length === 0);
  assert.ok([...r.results.values()].some((v) => !v.ok && /terlalu panjang/.test(v.error)), JSON.stringify([...r.results.entries()].slice(0, 3)));
});
