// Uji Q1 (III-D ADVANCED FORMULA ENGINE) — matriks penerimaan fitur wajib:
// angka langsung, aritmetika, kurung, sel, rentang, parameter bernama, lintas
// baris, lintas tabel, lintas sheet, fungsi kondisional & matematika, format
// angka Indonesia, koma desimal, validasi numerik eksplisit, konversi satuan
// konstruksi, plus keamanan, batas sumber daya dan deteksi siklus.
// Jalankan dari app/next:
//   node tests/run-report-group.mjs tests/volumeP3/5-q1-acceptance.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import type { VolRow } from "@/domain/types";
import {
  convertDimension,
  evaluateFormula,
  evaluateFormulaSet,
  FORMULA_MAX_DEPTH,
  FORMULA_MAX_RANGE_CELLS,
  parseNumberText,
  rowVolume,
  type FormulaContext,
} from "@/domain/volumeP3";

const ok = (expr: string, ctx: FormulaContext = {}): number => {
  const r = evaluateFormula(expr, ctx);
  assert.equal(r.ok, true, `${expr} → ${r.ok ? "ok" : r.error}`);
  return (r as { ok: true; value: number }).value;
};
const err = (expr: string, ctx: FormulaContext = {}): string => {
  const r = evaluateFormula(expr, ctx);
  assert.equal(r.ok, false, `${expr} seharusnya galat, dapat ${r.ok ? r.value : ""}`);
  return (r as { ok: false; error: string }).error;
};
const cells = (entries: Record<string, number | string>) => new Map(Object.entries(entries));

test("angka langsung, aritmetika, kurung", () => {
  assert.equal(ok("=42"), 42);
  assert.equal(ok("=12*3,5"), 42); // contoh III-D
  assert.equal(ok("1+2*3-4/2"), 5);
  assert.equal(ok("(1+2)*3"), 9);
  assert.equal(ok("-(2+3)*-2"), 10);
  assert.equal(ok("2^3^2", {}), 512);
});

test("sel, rentang, lintas baris, lintas tabel, lintas sheet", () => {
  const ctx: FormulaContext = {
    cells: cells({ A1: 1, A2: 2, A3: 3, A4: 4, B2: 10 }),
    sheets: {
      T1: { params: { P: 3, L: 4 } },
      T2: { cells: cells({ "P:r1": 1, "P:r2": 2 }) },
      S2: { cells: cells({ B2: 7 }) },
      "Sheet 2": { cells: cells({ B2: 5 }) },
    },
  };
  assert.equal(ok("=SUM(A1:A4)", ctx), 10);
  assert.equal(ok("=2*SUM(A1:A3)+B2", ctx), 22); // contoh III-D: 2*SUM(...)
  // Contoh wajib III-D persis: =SUM(A1:A10) dan =2*SUM(B2:B8).
  const ctx10: FormulaContext = {
    cells: cells({ A1: 1, A2: 2, A3: 3, A4: 4, A5: 5, A6: 6, A7: 7, A8: 8, A9: 9, A10: 10, B2: 1, B3: 2, B4: 3, B5: 4, B6: 5, B7: 6, B8: 7 }),
  };
  assert.equal(ok("=SUM(A1:A10)", ctx10), 55);
  assert.equal(ok("=2*SUM(B2:B8)", ctx10), 56); // 2 × (1+2+…+7)
  assert.equal(ok("T1[P]*T1[L]", ctx), 12); // lintas tabel
  assert.equal(ok("SUM(T2[P])", ctx), 3);
  assert.equal(ok("S2!B2+'Sheet 2'!B2", ctx), 12); // lintas sheet
  // Lintas baris: baris berikutnya merujuk hasil baris sebelumnya.
  const set = evaluateFormulaSet([
    { key: "C1", expr: "=A1+1" },
    { key: "C2", expr: "=C1*2" },
    { key: "C3", expr: "=C2+C1" },
  ], { cells: cells({ A1: 2 }) });
  const val = (k: string): number => {
    const x = set.results.get(k);
    assert.ok(x && x.ok, `${k} gagal`);
    return (x as { ok: true; value: number }).value;
  };
  assert.deepEqual([val("C1"), val("C2"), val("C3")], [3, 6, 9]);
});

test("parameter bernama: P*L*T, bertanda hubung, [kurung]", () => {
  assert.equal(ok("=P*L*T", { params: { P: 2, L: 3, T: 4 } }), 24);
  assert.equal(ok("=(P*L)-LUAS_PINTU", { params: { P: 3, L: 4, LUAS_PINTU: 2 } }), 10); // contoh III-D
  assert.equal(ok("VC-P*2", { params: { "VC-P": 5 } }), 10);
  assert.equal(ok("[Luas Pintu]*2", { params: { "Luas Pintu": 1.5 } }), 3);
});

test("fungsi kondisional: IF, AND, OR", () => {
  assert.equal(ok("IF(2>1;10;20)"), 10);
  assert.equal(ok("=IF(A1>0;A1*B1;0)", { cells: cells({ A1: 3, B1: 4 }) }), 12); // contoh III-D
  assert.equal(ok("IF(0;1/0;7)"), 7); // cabang tak terpilih tidak dievaluasi
  assert.equal(ok("AND(2>1;3>2)"), 1);
  assert.equal(ok("AND(1;0)"), 0);
  assert.equal(ok("OR(0;5)"), 1);
  assert.equal(ok("OR(0;0)"), 0);
  assert.equal(ok("IF(AND(A1>0;A2>0);OR(A1;A2);0)", { cells: cells({ A1: 1, A2: 2 }) }), 1);
  assert.match(err("AND()"), /minimal 1/);
  assert.match(err("OR()"), /minimal 1/);
});

test("fungsi matematika: SUM, AVERAGE, MIN, MAX, COUNT, ROUND, ROUNDUP, ROUNDDOWN, ABS, SQRT, POWER", () => {
  const ctx: FormulaContext = { cells: cells({ A1: 1, A2: "teks", A3: 3 }) };
  assert.equal(ok("SUM(1;2;3)"), 6);
  assert.equal(ok("SUM(A1:A3)", ctx), 4); // teks di rentang dilewati
  assert.equal(ok("AVERAGE(2;4;6)"), 4);
  assert.equal(ok("AVERAGE(A1:A3)", ctx), 2); // hanya angka
  assert.equal(ok("MIN(3;1;2)"), 1);
  assert.equal(ok("MAX(3;1;2)"), 3);
  assert.equal(ok("COUNT(1;2;3;4)"), 4);
  assert.equal(ok("COUNT(A1:A3)", ctx), 2); // teks tidak dihitung
  assert.equal(ok("COUNT()"), 0);
  assert.equal(ok("ROUND(2,675;2)", { decimalComma: true }), 2.68); // setengah menjauhi nol
  assert.equal(ok("ROUND(-2,5;0)"), -3);
  assert.equal(ok("ROUNDUP(2,1;0)"), 3);
  assert.equal(ok("ROUNDUP(-2,1;0)"), -3);
  assert.equal(ok("ROUNDUP(1,25;1)"), 1.3);
  assert.equal(ok("ROUNDUP(1234;-2)"), 1300);
  assert.equal(ok("ROUNDDOWN(2,9;0)"), 2);
  assert.equal(ok("ROUNDDOWN(-2,9;0)"), -2);
  assert.equal(ok("ROUNDDOWN(1,29;1)"), 1.2);
  assert.equal(ok("ROUNDDOWN(1234;-2)"), 1200);
  assert.equal(ok("ABS(-3,5)"), 3.5);
  assert.equal(ok("SQRT(9)"), 3);
  assert.equal(ok("POWER(2;10)"), 1024);
  assert.equal(ok("POWER(4;0,5)"), 2);
  assert.equal(ok("ROUND(P*L*T;3)", { params: { P: 1.2345, L: 2, T: 1 } }), 2.469); // contoh III-D
});

test("format angka Indonesia dan koma desimal", () => {
  assert.equal(ok("1.250,50+0,5"), 1251);
  assert.equal(ok("1.234.567"), 1234567);
  assert.equal(ok("1,5+2,5"), 4);
  assert.equal(ok("1,234", { decimalComma: true }), 1.234);
  assert.equal(ok("1.234", { decimalComma: true }), 1234);
  assert.equal(ok("1.234", { decimalComma: false }), 1.234);
  assert.deepEqual(parseNumberText("1,5"), { ok: true, value: 1.5 });
  assert.deepEqual(parseNumberText("1.250,50", true), { ok: true, value: 1250.5 });
});

test("validasi numerik eksplisit: kosong ≠ 0, teks bukan angka, satuan/argumen salah", () => {
  assert.match(err("1,234"), /ambigu/); // dua arti ditolak, bukan ditebak
  assert.match(err(""), /kosong/);
  assert.match(err("Z9", { cells: cells({ A1: 1 }) }), /kosong/);
  assert.match(err("A1", { cells: cells({ A1: "teks" }) }), /bukan angka/);
  assert.match(err("1/0"), /pembagian dengan nol/);
  assert.match(err("SQRT(-1)"), /negatif/);
  assert.match(err("POWER(0;-1)"), /berhingga/);
  assert.match(err("ROUND(1)"), /2 argumen/);
  assert.match(err("ROUNDUP(1)"), /2 argumen/);
  assert.match(err("ROUNDDOWN(1;2;3)"), /2 argumen/);
  assert.match(err("ABS()"), /1 argumen/);
  assert.match(err("POWER(2)"), /2 argumen/);
  assert.match(err("1+"), /berakhir|tak terduga/);
});

test("konversi satuan konstruksi", () => {
  assert.equal(convertDimension(1000, "mm"), 1);
  assert.equal(convertDimension(250, "cm"), 2.5);
  assert.equal(convertDimension(3, "m"), 3);
  const row: VolRow = { id: "Q1-ROW", ket: "dinding", kind: "pl", n: 1, p: 1000, l: 350, unit: "cm" };
  const r = rowVolume(row);
  assert.equal(r.issues.filter((i) => i.sev === "error").length, 0);
  assert.equal(r.value, 35); // 10 m × 3,5 m
  assert.deepEqual(r.fields, { p: 10, l: 3.5 });
});

test("keamanan: rumus adalah data, tidak pernah dieksekusi", () => {
  const g = globalThis as Record<string, unknown>;
  delete g.__q1_pwned;
  const ctx: FormulaContext = {
    cells: new Map([
      ["A1", "globalThis.__q1_pwned=1"],
      ["A2", "=process.exit(1)"],
    ]),
  };
  assert.equal(evaluateFormula("A1", ctx).ok, false);
  assert.equal(evaluateFormula("A2", ctx).ok, false);
  assert.equal(g.__q1_pwned, undefined);
});

test("batas sumber daya dan deteksi siklus dengan pesan jelas", () => {
  assert.match(err("SUM(A1:ZZZ999999)"), new RegExp(`terlalu besar.*${FORMULA_MAX_RANGE_CELLS}`));
  const deep = `${"(".repeat(400)}1${")".repeat(400)}`;
  assert.match(err(deep), new RegExp(`bertingkat.*${FORMULA_MAX_DEPTH}`));
  // Siklus A1=B1 dan B1=A1: galat jelas, tidak mengembalikan cache.
  const set = evaluateFormulaSet(
    [
      { key: "A1", expr: "=B1" },
      { key: "B1", expr: "=A1" },
    ],
    { cells: cells({ A1: 7, B1: 7 }) },
  );
  assert.deepEqual(set.cycles, [["A1", "B1", "A1"]]);
  assert.equal(set.results.get("A1")?.ok, false);
  assert.equal(set.results.get("B1")?.ok, false);
  assert.match((set.results.get("A1") as { ok: false; error: string }).error, /melingkar/);
});
