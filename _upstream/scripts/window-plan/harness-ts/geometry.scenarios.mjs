// Harness geometri frontend WINDOW_PLAN (sintetis, tanpa GUI).
// Mengimpor LANGSUNG modul produk app/next/src/docking/geometry.ts (Node type stripping),
// jadi tidak ada logika yang disalin. Ini bukan PASS produk.
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const geoPath = resolve(here, "../../../app/next/src/docking/geometry.ts");
const { fitRect, fitShares } = await import(pathToFileURL(geoPath).href);

const hasil = [];
function jalankan(id, nama, fn) {
  try {
    fn();
    hasil.push({ id, ok: true });
    console.log(`${id} ${nama}: ok`);
  } catch (err) {
    hasil.push({ id, ok: false });
    console.error(`${id} ${nama}: GAGAL ${err instanceof Error ? err.message : String(err)}`);
  }
}

jalankan("g01", "fitRect jepit area, ukuran minimum, nilai tidak sah", () => {
  assert.deepEqual(fitRect({ x: -50, y: 900, w: 9999, h: 9999 }, { w: 1280, h: 720 }), { x: 0, y: 0, w: 1280, h: 720 });
  assert.deepEqual(fitRect({ x: 100, y: 100, w: 400, h: 300 }, { w: 1280, h: 720 }), { x: 100, y: 100, w: 400, h: 300 });
  // Area lebih kecil dari ukuran minimum floating: pakai area, bukan memaksa keluar.
  assert.deepEqual(fitRect({ x: 0, y: 0, w: 240, h: 150 }, { w: 200, h: 120 }), { x: 0, y: 0, w: 200, h: 120 });
  assert.deepEqual(fitRect({ x: NaN, y: -5, w: 0, h: undefined }, { w: 800, h: 600 }), { x: 0, y: 0, w: 240, h: 150 });
  assert.deepEqual(fitRect(null, { w: 0, h: 0 }), { x: 0, y: 0, w: 1, h: 1 });
});

jalankan("g02", "fitShares ruang sempit dibagi adil, ruang cukup pertahankan bobot", () => {
  assert.deepEqual(fitShares([1, 1, 1], 0), []);
  assert.deepEqual(fitShares(undefined, 3), [1, 1, 1]);
  // Ruang cukup: representasi asli dipertahankan.
  assert.deepEqual(fitShares([2, 1, 1], 3, 1200, 64), [2, 1, 1]);
  assert.deepEqual(fitShares([5], 1, 100, 64), [5]);
  // Ruang tidak cukup untuk semua minimum: hasil tetap array penuh dan terbagi.
  const sempit = fitShares([1, 1, 1], 3, 180, 64);
  assert.equal(sempit.length, 3);
  assert.ok(sempit.every((v) => Number.isFinite(v) && v > 0));
  assert.ok(Math.abs(sempit.reduce((a, b) => a + b, 0) - 3) < 1e-9);
  // Nilai rusak: string/NaN jadi 1, angka negatif dijepit 0 (bukan NaN).
  assert.deepEqual(fitShares(["x", NaN, -2], 3), [1, 1, 0]);
});

jalankan("g03", "idempotensi fitRect dan invarian fitShares", () => {
  const area = [
    { w: 1280, h: 720 },
    { w: 800, h: 600 },
    { w: 200, h: 120 },
    { w: 1, h: 1 },
  ];
  const rect = [
    { x: -50, y: 900, w: 9999, h: 9999 },
    { x: 100, y: 100, w: 400, h: 300 },
    { x: NaN, y: undefined, w: -10, h: 0 },
    null,
  ];
  for (const a of area) {
    for (const r of rect) {
      const sekali = fitRect(r, a);
      assert.deepEqual(fitRect(sekali, a), sekali, `idempoten ${JSON.stringify([r, a])}`);
    }
  }
  for (const count of [1, 2, 3, 5, 8]) {
    for (const total of [0, 120, 180, 600, 2400]) {
      const sizes = Array.from({ length: count }, (_, i) => (i % 3) + 1);
      const out = fitShares(sizes, count, total, 64);
      assert.equal(out.length, count);
      assert.ok(out.every((v) => Number.isFinite(v) && v >= 0));
      assert.ok(out.reduce((a, b) => a + b, 0) > 0);
    }
  }
});

const gagal = hasil.filter((h) => !h.ok);
console.log(`RINGKASAN: ${hasil.length - gagal.length}/${hasil.length} skenario lulus (sintetis; bukan PASS produk)`);
if (gagal.length) process.exitCode = 1;
