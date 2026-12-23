import test from "node:test";
import assert from "node:assert/strict";
import { barWeightPerM, bbsLength, bbsTotal, bbsWeight } from "../../src/domain/integration";
import type { BbsRow } from "../../src/domain/types";

// Berat tulangan teoretis baku (kg/m) — tabel publik standar; D10 wajib ≈0,6165.
// Cek silang CSV paket/csv/berat-tulangan-teoretis.csv (ZIP 1, read-only, agregat):
// 13 diameter 6–40 mm, deviasi maksimum 0,00004 kg/m dari 0,006165·d².
const THEORETICAL: Record<number, number> = {
  6: 0.222, 8: 0.395, 10: 0.617, 13: 1.042, 16: 1.578,
  19: 2.226, 22: 2.984, 25: 3.853, 29: 5.185, 32: 6.313,
};

test("barWeightPerM cocok tabel teoretis untuk semua diameter baku; D10 = 0,6165", () => {
  assert.ok(Math.abs(barWeightPerM(10) - 0.6165) < 1e-9);
  for (const [d, expected] of Object.entries(THEORETICAL)) {
    const got = barWeightPerM(Number(d));
    assert.ok(Math.abs(got - expected) < 0.002, `D${d}: ${got} vs ${expected}`);
  }
});

const row = (over: Partial<BbsRow>): BbsRow => ({
  id: "B1", itemId: "W1", mark: "B1", diameter: 16, shape: "Lurus + kait",
  a: 6, b: 0, c: 0, hook: 0.3, lap: 0, qty: 4, ...over,
});

test("panjang batang menjumlah potongan + kait + lap (meter, bukan mm)", () => {
  assert.equal(bbsLength(row({})), 6.3);
  assert.equal(bbsLength(row({ a: 2, b: 3, c: 1, hook: 0.2, lap: 0.5 })), 6.7);
});

test("berat: panjang × jumlah × kg/m; total beberapa batang dibulatkan tampil 2 desimal", () => {
  // 6,3 m × 4 × 1,57824 kg/m = 39,771648 kg
  assert.ok(Math.abs(bbsWeight(row({})) - 39.771648) < 1e-9);
  const total = bbsTotal([row({}), row({ id: "B2", diameter: 10, a: 3, hook: 0, qty: 2 })]);
  // + 3 × 2 × 0,6165 = 3,699 → 43,470648
  assert.ok(Math.abs(total - 43.470648) < 1e-9);
  assert.equal(Math.round(total * 100) / 100, 43.47);
});

test("masukan buruk tidak menghasilkan berat diam-diam positif", () => {
  assert.equal(bbsLength(row({ a: -5, b: 0, c: 0, hook: 0, lap: 0 })), 0); // total negatif di-clamp 0
  assert.equal(bbsWeight(row({ qty: 0 })), 0);
  assert.equal(bbsWeight(row({ diameter: 0 })), 0);
  assert.equal(bbsTotal([]), 0);
});
