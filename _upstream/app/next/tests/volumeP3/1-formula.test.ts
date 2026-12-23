// Uji P3 (A3) bagian 1 — mesin rumus aman: tata bahasa, angka Indonesia,
// sel/rentang, fungsi, IF malas, lintas sheet, tabel terstruktur, galat.
// Jalankan dari app/next:
//   node tests/run-report-group.mjs tests/volumeP3/1-formula.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateFormula, parseNumberText, type FormulaContext } from "@/domain/volumeP3";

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

test("aritmetika: presedensi, pangkat kanan, unary, persen, ×", () => {
  assert.equal(ok("=1+2*3"), 7);
  assert.equal(ok("(1+2)*3"), 9);
  assert.equal(ok("2^3^2"), 512); // pangkat asosiatif kanan
  assert.equal(ok("-2^2"), -4); // pangkat sebelum unary (konvensi matematika)
  assert.equal(ok("2*-3"), -6);
  assert.equal(ok("7/2"), 3.5);
  assert.equal(ok("10%"), 0.1);
  assert.equal(ok("2*3%"), 0.06);
  assert.equal(ok("1+2×3"), 7);
  assert.equal(ok("  =  4 - 1  "), 3);
  assert.equal(ok("2^0.5"), Math.SQRT2);
});

test("angka Indonesia: desimal koma, ribuan titik, dua pemisah", () => {
  assert.equal(ok("1,5+2,5"), 4);
  assert.equal(ok("1.250,50"), 1250.5);
  assert.equal(ok("1,250.50"), 1250.5); // dua pemisah: yang terakhir desimal
  assert.equal(ok("1.234.567"), 1234567);
  assert.equal(ok("0,300"), 0.3); // nol di depan = desimal, bukan ambiguitas ribuan
  assert.equal(ok("1,234", { decimalComma: true }), 1.234); // mode eksplisit
  assert.equal(ok("1.234", { decimalComma: true }), 1234);
  assert.equal(ok("1.234", { decimalComma: false }), 1.234);
});

test("angka ambigu DITOLAK dengan pratinjau kedua arti", () => {
  const e1 = err("1,234");
  assert.match(e1, /ambigu/);
  assert.match(e1, /1,234/);
  assert.match(e1, /1234/);
  const e2 = err("10.000");
  assert.match(e2, /ambigu/);
  assert.match(e2, /10,000/);
  assert.match(e2, /10000/);
  assert.match(err("1.2.3"), /tidak sah/);
  assert.match(err("1,2,3,4"), /tidak sah/);
});

test("parseNumberText: mode otomatis vs eksplisit", () => {
  assert.deepEqual(parseNumberText("1,5"), { ok: true, value: 1.5 });
  assert.equal(parseNumberText("1.234").ok, false);
  assert.deepEqual(parseNumberText("1.234", true), { ok: true, value: 1234 });
  assert.deepEqual(parseNumberText("1.250,50", true), { ok: true, value: 1250.5 });
  assert.equal(parseNumberText("").ok, false);
});

test("sel dan rentang: B2, $B$2, C3:C8, kunci tanpa beda huruf", () => {
  const ctx: FormulaContext = { cells: cells({ B2: 4, B3: 2, D5: 5, C3: 1, C4: 2, C5: 3, C6: 4, C7: 5, C8: 6 }) };
  assert.equal(ok("=$B$2+$B2+B$2", ctx), 12);
  assert.equal(ok("b2*2", ctx), 8); // kunci sel tanpa beda huruf
  // Bukti wajib A3: =2*B3*SUM(C3:C8)-D5 = 2*2*21-5
  assert.equal(ok("=2*B3*SUM(C3:C8)-D5", ctx), 79);
});

test("rentang: sel kosong/teks dilewati, referensi langsung kosong tetap galat", () => {
  const ctx: FormulaContext = { cells: cells({ A1: 1, A2: "teks", A3: 3 }) };
  assert.equal(ok("SUM(A1:A3)", ctx), 4);
  assert.match(err("Z9", ctx), /kosong/);
  assert.match(err("A2", ctx), /bukan angka/);
  assert.equal(ok("A1+2", ctx), 3);
  assert.equal(ok("A2*2", { cells: cells({ A2: "3,5" }) }), 7); // angka teks dibaca, bukan dieksekusi
});

test("teks sel TIDAK pernah dijalankan sebagai kode", () => {
  const ctx: FormulaContext = { cells: cells({ A1: "=1+1", A2: "Function('return 1')()" }) };
  assert.match(err("A1", ctx), /bukan angka/);
  assert.match(err("A2", ctx), /bukan angka/);
  assert.match(err("A1+0", ctx), /bukan angka/);
});

test("fungsi: SUM, ROUND, MIN, MAX, AVERAGE, SQRT, PI", () => {
  assert.equal(ok("SUM(1;2;3)"), 6);
  assert.equal(ok("SUM()"), 0);
  assert.equal(ok("MIN(3;1;2)"), 1);
  assert.equal(ok("MAX(3;1;2)"), 3);
  assert.equal(ok("AVERAGE(2;4;6)"), 4);
  assert.equal(ok("SQRT(9)"), 3);
  assert.ok(Math.abs(ok("PI()") - Math.PI) < 1e-12);
  assert.ok(Math.abs(ok("PI") - Math.PI) < 1e-12);
  assert.equal(ok("PI", { params: { PI: 3 } }), 3); // parameter menang atas konstanta
  assert.equal(ok("ROUND(2,675;2)", { decimalComma: true }), 2.68); // setengah menjauhi nol, bukan galat biner
  assert.equal(ok("ROUND(-2,5;0)"), -3);
  assert.equal(ok("ROUND(1234,5;-2)"), 1200);
  // Bukti wajib A3: =ROUND((B2+C2)/2*D2*E2;3)
  assert.equal(ok("=ROUND((B2+C2)/2*D2*E2;3)", { cells: cells({ B2: 1, C2: 2, D2: 1.2345, E2: 2 }) }), 3.704);
});

test("IF malas: cabang tak terpilih tidak pernah dievaluasi", () => {
  assert.equal(ok("IF(1;5;1/0)"), 5);
  assert.equal(ok("IF(0;1/0;7)"), 7);
  assert.equal(ok("IF(0;1)"), 0);
  assert.equal(ok("IF(2>1;10;20)"), 10);
  assert.equal(ok("IF(1=1;1;0)"), 1);
  assert.equal(ok("IF(1<>1;1;0)"), 0);
  assert.equal(ok("IF(2>=2;1;0)"), 1);
});

test("parameter bernama: biasa, bertanda hubung, [kurung], menang atas sel", () => {
  assert.equal(ok("p*l+2", { params: { p: 2, l: 3 } }), 8);
  assert.equal(ok("VC-P*VC-L", { params: { "VC-P": 2, "VC-L": 3 } }), 6);
  assert.equal(ok("[VC-P]*2", { params: { "VC-P": 4 } }), 8);
  // Nama menyerupai sel menang; $L$2 memaksa referensi sel.
  assert.equal(ok("L2", { params: { L2: 5 }, cells: cells({ L2: 9 }) }), 5);
  assert.equal(ok("$L$2", { params: { L2: 5 }, cells: cells({ L2: 9 }) }), 9);
  // Tanpa parameter, L2 tetap sel biasa.
  assert.equal(ok("L2", { cells: cells({ L2: 7 }) }), 7);
});

test("tabel terstruktur: Tabel[Kolom] lewat params dan sel berawalan Kolom:", () => {
  const ctx: FormulaContext = {
    sheets: {
      T1: { params: { P: 3, L: 4 } },
      T2: { cells: cells({ "P:r1": 1, "P:r2": 2, "L:r1": 10, "Q:r1": "teks" }) },
    },
  };
  assert.equal(ok("T1[P]*T1[L]", ctx), 12);
  assert.equal(ok("SUM(T2[P])", ctx), 3);
  assert.equal(ok("SUM(T2[L])", ctx), 10);
  assert.match(err("T2[Z]", ctx), /tidak punya kolom/);
  assert.match(err("T9[P]", ctx), /tidak ditemukan/);
});

test("lintas sheet: Sheet!B2 dan 'Nama Sheet'!B2", () => {
  const ctx: FormulaContext = {
    sheets: {
      S2: { cells: cells({ B2: 7, C3: 1, C4: 2 }) },
      "Sheet 2": { cells: cells({ B2: 5 }) },
    },
  };
  assert.equal(ok("S2!B2*2", ctx), 14);
  assert.equal(ok("SUM(S2!C3:C4)", ctx), 3);
  assert.equal(ok("'Sheet 2'!B2", ctx), 5);
  assert.match(err("S9!B2", ctx), /tidak ditemukan/);
});

test("galat: kosong, sintaks, pembagian nol, fungsi, argumen, rentang di aritmetika", () => {
  assert.match(err(""), /kosong/);
  assert.match(err("   "), /kosong/);
  assert.match(err("1+"), /berakhir|tak terduga/);
  assert.match(err("(1+2"), /kurung/);
  assert.match(err("1+2)"), /tak terduga/);
  assert.match(err("1/0"), /pembagian dengan nol/);
  assert.match(err("NOPE(1)"), /tidak dikenal/);
  assert.match(err("ROUND(1)"), /2 argumen/);
  assert.match(err("SQRT(-1)"), /negatif/);
  assert.match(err("C3:C8+1", { cells: cells({ C3: 1 }) }), /rentang/);
  assert.match(err("toString"), /tidak dikenal/); // properti warisan bukan parameter
  assert.match(err("__proto__"), /tidak dikenal/);
  assert.match(err("1+*2"), /tak terduga/);
});
