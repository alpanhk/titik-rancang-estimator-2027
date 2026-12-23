// Uji regresi P9-2 - sel siklik pada dua tingkat:
// (a) tingkat sel rumus: evaluateFormulaSet mendeteksi siklus tanpa rekursi tak berujung;
// (b) tingkat graf referensi ID: refIssues + resolver P4 menolak siklus antarbaris/sheet.
// Fokus tambahan: apakah evaluasi tabel (P2/A12) benar-benar memakai deteksi siklus itu.
import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateTable } from "@/domain/volumeP2";
import { evaluateFormulaSet } from "@/domain/volumeP3";
import { buildRefGraph, refIssues, resolveRefValue } from "@/domain/volumeP4";
import { evaluateTableA12 } from "@/domain/volumeA12";
import { multiTwoBuildings, SHEET_A, SHEET_B } from "../support/fixture";

test("rumus: siklus dua sel A1<->B1 terdeteksi ternormalisasi dan tidak menggantung", () => {
  const r = evaluateFormulaSet([
    { key: "A1", expr: "=B1*2" },
    { key: "B1", expr: "=A1+1" },
  ]);
  assert.deepEqual(r.cycles, [["A1", "B1", "A1"]]);
  assert.equal(r.results.get("A1")?.ok, false);
  assert.match(String((r.results.get("A1") as { error: string }).error), /melingkar/);
});

test("rumus: siklus diri A1=A1 terdeteksi", () => {
  const r = evaluateFormulaSet([{ key: "A1", expr: "=A1" }]);
  assert.deepEqual(r.cycles, [["A1", "A1"]]);
  assert.equal(r.results.get("A1")?.ok, false);
});

test("rumus: siklus tiga sel dinormalkan mulai kunci terkecil", () => {
  const r = evaluateFormulaSet([
    { key: "C1", expr: "=A1" },
    { key: "A1", expr: "=B1" },
    { key: "B1", expr: "=C1" },
  ]);
  assert.deepEqual(r.cycles, [["A1", "B1", "C1", "A1"]]);
});

test("kontrak: sel tabel siklik (A1=B1, B1=A1) harus ditandai, bukan diterima sebagai nilai cache", () => {
  const t = {
    id: "VT-CYC",
    name: "Siklik",
    schema: 1,
    columns: [
      { id: "C-A", name: "A", type: "formula" as const },
      { id: "C-B", name: "B", type: "formula" as const },
    ],
    rows: [{ id: "R1", cells: { "C-A": { raw: "=B1", value: 7 }, "C-B": { raw: "=A1", value: 7 } } }],
    outputColumnId: "C-A",
  };
  const ev = evaluateTable(t);
  const flagged = ev.issues.some((i) => /melingkar|siklus/i.test(i.msg));
  assert.ok(flagged, `siklus sel tidak ditandai; baris = ${JSON.stringify(ev.rows[0].cells)}`);
});

test("BUKTI: evaluateTable dan evaluateTableA12 tidak memanggil evaluateFormulaSet (siklus lolos diam)", () => {
  const t = {
    id: "VT-CYC",
    name: "Siklik",
    schema: 1,
    columns: [
      { id: "C-A", name: "A", type: "formula" as const },
      { id: "C-B", name: "B", type: "formula" as const },
    ],
    rows: [{ id: "R1", cells: { "C-A": { raw: "=B1", value: 7 }, "C-B": { raw: "=A1", value: 7 } } }],
    outputColumnId: "C-A",
  };
  const p2 = evaluateTable(t);
  const p12 = evaluateTableA12(t);
  assert.equal(p2.rows[0].cells["C-A"].value, 7, "P2 menerima nilai cache apa adanya");
  assert.equal(p12.rows[0].cells["C-A"].value, 7, "A12 menerima nilai cache apa adanya");
  // Mesin yang bisa mendeteksinya ada, tetapi tidak tersambung ke evaluasi tabel.
  const set = evaluateFormulaSet([
    { key: "A1", expr: "=B1" },
    { key: "B1", expr: "=A1" },
  ]);
  assert.equal(set.cycles.length, 1, "evaluateFormulaSet mendeteksi siklus yang sama");
});

test("graf ID: siklus antarbaris terdeteksi, nilai tidak dianggap nol", () => {
  const p = multiTwoBuildings();
  p.items = [
    ...p.items,
    {
      id: "CYC",
      level: 1,
      type: "item",
      name: "Siklus",
      unit: "m²",
      vol: [
        { id: "CR-A", ket: "A", kind: "n", n: 1, ref: { kind: "row", id: "CR-B", itemId: "CYC" } },
        { id: "CR-B", ket: "B", kind: "n", n: 1, ref: { kind: "row", id: "CR-A", itemId: "CYC" } },
      ],
    },
  ];
  const g = buildRefGraph(p);
  assert.ok(refIssues(p, g).some((i) => i.code === "VOL-REF-CYCLE"), "graf harus melaporkan siklus");
  const r = resolveRefValue(p, g, { sheetId: SHEET_A, itemId: "CYC", rowId: "CR-A" });
  assert.ok(Number.isNaN(r.value), "nilai siklus tidak boleh diterbitkan (bukan 0)");
  assert.ok(r.issues.some((i) => i.code === "VOL-REF-CYCLE"));
});

test("graf ID: resolver mendeteksi siklus lintas gedung A->B->A", () => {
  const p = multiTwoBuildings();
  // IA-4 -> IB-1 (Gedung B). Buat IB-1 -> IA-4 sehingga melingkar lintas sheet.
  const sheetB = p.multiRab!.sheets[SHEET_B];
  const ib1 = sheetB.items.find((x) => x.id === "IB-1")!;
  ib1.vol = [{ id: "VB-1", ket: "balik ke A", kind: "n", n: 1, ref: { kind: "item", id: "IA-4", sheetId: SHEET_A } }];
  const g = buildRefGraph(p);
  const r = resolveRefValue(p, g, { sheetId: SHEET_B, itemId: "IB-1", rowId: "VB-1" });
  assert.ok(Number.isNaN(r.value), "nilai siklus lintas sheet harus NaN");
  assert.ok(r.issues.some((i) => i.code === "VOL-REF-CYCLE"), "resolver harus melaporkan siklus");
});

test("kontrak: refIssues melaporkan siklus lintas gedung yang sama dengan resolver", () => {
  const p = multiTwoBuildings();
  const sheetB = p.multiRab!.sheets[SHEET_B];
  const ib1 = sheetB.items.find((x) => x.id === "IB-1")!;
  ib1.vol = [{ id: "VB-1", ket: "balik ke A", kind: "n", n: 1, ref: { kind: "item", id: "IA-4", sheetId: SHEET_A } }];
  const g = buildRefGraph(p);
  const issues = refIssues(p, g);
  assert.ok(issues.some((i) => i.code === "VOL-REF-CYCLE"), `refIssues tidak melihat siklus item->baris->item: ${JSON.stringify(issues)}`);
});

test("refIssues mengikuti agregasi sheet tanpa menambah sisi penghapusan eksplisit", () => {
  const p = multiTwoBuildings();
  const ib = p.multiRab!.sheets[SHEET_B].items.find((x) => x.id === "IB-1")!;
  ib.vol = [{ id: "VB-SHEET", ket: "kembali ke sheet sendiri", kind: "n", n: 1, ref: { kind: "sheet", id: SHEET_B } }];
  const g = buildRefGraph(p);
  const before = [...g.out].map(([key, edges]) => [key, [...edges]]);
  assert.ok(refIssues(p, g).some((i) => i.code === "VOL-REF-CYCLE" && i.sheetId === SHEET_B));
  assert.deepEqual([...g.out], before);
});

test("siklus alias lintas baris membatalkan sel dependen, bukan mengambil cache", () => {
  const t: import("@/domain/types").VolumeTable = {
    id: "VT-CHAIN", name: "Siklus", columns: [
      { id: "PARAM-X", name: "NilaiX", type: "formula" as const },
      { id: "PARAM-Y", name: "NilaiY", type: "formula" as const },
    ], outputColumnId: "PARAM-Y", rows: [
      { id: "r1", cells: { "PARAM-X": { raw: "=B2", value: 7 }, "PARAM-Y": { raw: "=NilaiX+1", value: 8 } } },
      { id: "r2", cells: { "PARAM-Y": { raw: "=A1", value: 7 } } },
    ],
  };
  for (const ev of [evaluateTable(t), evaluateTableA12(t)]) {
    assert.equal(ev.output.filled, 0);
    assert.match(ev.rows[0].cells["PARAM-Y"].msg ?? "", /A1 → B2 → A1/);
    assert.equal(ev.rows[0].cells["PARAM-Y"].value, null);
  }
});
