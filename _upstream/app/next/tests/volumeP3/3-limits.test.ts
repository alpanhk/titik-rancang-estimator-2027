// Uji P3 (A3) bagian 3 — batas ekspresi, kedalaman, rentang raksasa, beban,
// luapan angka, dan bukti tidak ada eksekusi kode/akses global.
// Jalankan dari app/next:
//   node tests/run-report-group.mjs tests/volumeP3/3-limits.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { VOLUME_MAX_EXPR_LEN } from "@/domain/volumeP1";
import { evaluateFormula, FORMULA_MAX_DEPTH, FORMULA_MAX_RANGE_CELLS } from "@/domain/volumeP3";

const fail = (expr: string, ctx = {}): string => {
  const r = evaluateFormula(expr, ctx);
  assert.equal(r.ok, false, `seharusnya galat: ${expr.slice(0, 60)}…`);
  return (r as { ok: false; error: string }).error;
};

test(`batas panjang ekspresi ${VOLUME_MAX_EXPR_LEN} karakter`, () => {
  assert.equal(VOLUME_MAX_EXPR_LEN, 1000);
  const tooLong = `1+${"1+".repeat(600)}1`;
  assert.ok(tooLong.length > VOLUME_MAX_EXPR_LEN);
  assert.match(fail(tooLong), /melebihi 1000 karakter/);
  // Tepat di bawah batas tetap sah: "1+" × 499 + "1" = 999 karakter → 500.
  const near = `${"1+".repeat(499)}1`;
  assert.equal(near.length, 999);
  const r = evaluateFormula(near);
  assert.equal(r.ok, true);
  assert.equal((r as { ok: true; value: number }).value, 500);
});

test("kedalaman kurung/operator dibatasi, bukan stack overflow", () => {
  const deep = `${"(".repeat(400)}1${")".repeat(400)}`;
  assert.match(fail(deep), new RegExp(`bertingkat.*${FORMULA_MAX_DEPTH}`));
  const minus = `${"-".repeat(500)}1`;
  assert.match(fail(minus), /bertingkat/);
  // Masih di bawah batas: 100 kurung.
  const okDepth = `${"(".repeat(100)}1+1${")".repeat(100)}`;
  const r = evaluateFormula(okDepth);
  assert.equal(r.ok, true);
  assert.equal((r as { ok: true; value: number }).value, 2);
});

test("rentang raksasa ditolak sebelum iterasi", () => {
  assert.match(fail("SUM(A1:ZZZ999999)"), new RegExp(`terlalu besar.*${FORMULA_MAX_RANGE_CELLS}`));
  // Rentang wajar tetap jalan.
  const cells = new Map<string, number>([["A1", 1], ["A2", 2]]);
  const r = evaluateFormula("SUM(A1:A100)", { cells });
  assert.equal(r.ok, true);
  assert.equal((r as { ok: true; value: number }).value, 3);
});

test("luapan angka dan hasil non-hingga = galat", () => {
  const big = `1${"0".repeat(308)}`; // 1e308
  assert.match(fail(`${big}*10`), /berhingga/);
  assert.match(fail("2^2000"), /berhingga/);
  assert.match(fail("0^(-1)"), /berhingga/);
});

test("beban: rentang 20.000 sel + 300 evaluasi tetap cepat", () => {
  const cells = new Map<string, number>();
  for (let i = 1; i <= 20000; i++) cells.set(`A${i}`, i);
  const t0 = performance.now();
  const once = evaluateFormula("=2*3+SUM(A1:A20000)", { cells });
  assert.equal(once.ok, true);
  assert.equal((once as { ok: true; value: number }).value, 6 + (20000 * 20001) / 2);
  const small = new Map<string, number>();
  for (let i = 1; i <= 50; i++) small.set(`B${i}`, i);
  for (let i = 0; i < 300; i++) {
    const r = evaluateFormula("=2*3+SUM(B1:B50)", { cells: small });
    assert.equal(r.ok, true);
  }
  const ms = performance.now() - t0;
  assert.ok(ms < 5000, `evaluasi beban memakan ${ms.toFixed(0)} ms`);
});

test("tidak menyentuh global: teks jahat tidak dieksekusi", () => {
  const g = globalThis as Record<string, unknown>;
  delete g.__p3_pwned;
  const ctx = { cells: new Map<string, string>([["A1", "globalThis.__p3_pwned=1"], ["A2", "=process.exit(1)"]]) };
  assert.equal(evaluateFormula("A1", ctx).ok, false);
  assert.equal(evaluateFormula("A2", ctx).ok, false);
  assert.equal(g.__p3_pwned, undefined);
});

test("tidak mengubah konteks masukan", () => {
  const cells = new Map<string, number>([["A1", 2], ["A2", 3]]);
  const params = { p: 4 };
  const ctx = { cells, params };
  evaluateFormula("A1+A2+p", ctx);
  assert.deepEqual([...cells.entries()], [["A1", 2], ["A2", 3]]);
  assert.deepEqual(params, { p: 4 });
});
