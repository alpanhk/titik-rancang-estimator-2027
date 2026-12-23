// Uji P3 (A3) bagian 2 — hitung baris rincian: konversi satuan sebelum kali,
// dimensi wajib (kosong ≠ 0), negatif, non-hingga, satuan, gross/potongan/neto,
// kesetaraan dengan jalur lama volRowValue/volSum.
// Jalankan dari app/next:
//   node tests/run-report-group.mjs tests/volumeP3/2-volume.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import type { VolKind, VolRow } from "@/domain/types";
import { volRowValue, volSum } from "@/domain/volume";
import { computeVolumeRows, convertDimension, requiredFields, rowVolume } from "@/domain/volumeP3";

const row = (id: string, kind: VolKind, x: Partial<VolRow> = {}): VolRow => ({ id, ket: id, kind, n: 1, ...x });
const hasError = (r: ReturnType<typeof rowVolume>) => r.issues.some((i) => i.sev === "error");

test("convertDimension: mm/cm/m → meter, tolak non-hingga & satuan asing", () => {
  assert.equal(convertDimension(1000, "mm"), 1);
  assert.equal(convertDimension(250, "cm"), 2.5);
  assert.equal(convertDimension(3, "m"), 3);
  assert.throws(() => convertDimension(1, "km" as never), /tidak dikenal/);
  assert.throws(() => convertDimension(Infinity, "m"), /berhingga/);
  assert.throws(() => convertDimension(NaN, "m"), /berhingga/);
});

test("requiredFields: dari VOL_KINDS, salinan baru", () => {
  assert.deepEqual(requiredFields("n"), []);
  assert.deepEqual(requiredFields("pl"), ["p", "l"]);
  assert.deepEqual(requiredFields("trap"), ["p", "l", "l2", "t"]);
  assert.deepEqual(requiredFields("faktor"), ["p", "l", "t", "k"]);
  const a = requiredFields("plt");
  a.push("p");
  assert.deepEqual(requiredFields("plt"), ["p", "l", "t"]);
});

test("bukti wajib A3: dinding 10×3,5 − 2×0,9×2,1 − 3×1,5×1,2 = 25,82 m²", () => {
  const rows: VolRow[] = [
    row("VR-1", "pl", { n: 1, p: 10, l: 3.5 }),
    row("VR-2", "pl", { n: -2, p: 0.9, l: 2.1 }),
    row("VR-3", "pl", { n: -3, p: 1.5, l: 1.2 }),
  ];
  const r = computeVolumeRows(rows, { itemUnit: "m²" });
  assert.equal(r.issues.filter((i) => i.sev === "error").length, 0);
  assert.ok(Math.abs(r.gross - 35) < 1e-12);
  assert.ok(Math.abs(r.deductions - 9.18) < 1e-12);
  assert.ok(Math.abs(r.net - 25.82) < 1e-12);
  assert.deepEqual(r.rows.map((x) => x.unit), ["m²", "m²", "m²"]);
});

test("bukti wajib A3: p=1000 cm, l=350 cm → 35 m² (konversi SEBELUM kali)", () => {
  const r = rowVolume(row("VR-CM", "pl", { p: 1000, l: 350, unit: "cm" }));
  assert.equal(hasError(r), false);
  assert.deepEqual(r.fields, { p: 10, l: 3.5 });
  assert.equal(r.value, 35);
  // mm juga
  assert.equal(rowVolume(row("VR-MM", "pl", { p: 1000, l: 3500, unit: "mm" })).value, 3.5);
});

test("bukti wajib A3: trapesium 1×10×((2+4)/2)×1,5 = 45 m³", () => {
  const r = rowVolume(row("VR-TRAP", "trap", { n: 1, p: 10, l: 2, l2: 4, t: 1.5 }));
  assert.equal(hasError(r), false);
  assert.equal(r.value, 45);
  assert.equal(r.unit, "m³");
});

test("bukti wajib A3: K1 beton 4,32 m³, bekisting 57,60 m², rasio 150 kg/m³ → 648 kg", () => {
  const beton = rowVolume(row("K1-BETON", "plt", { n: 12, p: 0.3, l: 0.3, t: 4 }), { itemUnit: "m³" });
  const bekisting = rowVolume(row("K1-BEKISTING", "keliling", { n: 12, p: 4, l: 0.3, t: 0.3 }), { itemUnit: "m²" });
  const besi = rowVolume(row("K1-BESI", "faktor", { n: 12, p: 0.3, l: 0.3, t: 4, k: 150 }), { itemUnit: "kg" });
  assert.ok(Math.abs(beton.value - 4.32) < 1e-12);
  assert.ok(Math.abs(bekisting.value - 57.6) < 1e-12);
  assert.ok(Math.abs(besi.value - 648) < 1e-12);
  assert.equal(besi.unit, "kg");
  // k adalah rasio, BUKAN panjang: satuan cm hanya mengonversi p/l/t.
  const besiCm = rowVolume(row("K1-BESI-CM", "faktor", { n: 12, p: 30, l: 30, t: 400, k: 150, unit: "cm" }), { itemUnit: "kg" });
  assert.ok(Math.abs(besiCm.value - 648) < 1e-12);
  assert.equal(besiCm.fields.k, 150);
});

test("dimensi wajib kosong = GALAT, bukan 0; nol eksplisit sah", () => {
  const missing = rowVolume(row("VR-MISS", "plt", { p: 2, l: 3 }));
  assert.equal(hasError(missing), true);
  assert.match(missing.issues[0].msg, /wajib diisi/);
  assert.equal(missing.value, 0);
  const zero = rowVolume(row("VR-ZERO", "plt", { p: 2, l: 3, t: 0 }));
  assert.equal(hasError(zero), false);
  assert.equal(zero.value, 0);
  // Baris galat tidak ikut total, bukan dianggap nol diam-diam.
  const sum = computeVolumeRows([row("VR-OK", "pl", { p: 2, l: 5 }), row("VR-MISS", "plt", { p: 2, l: 3 })]);
  assert.equal(sum.net, 10);
  assert.equal(sum.rows.length, 2);
});

test("negatif: n boleh negatif (potongan), dimensi tidak", () => {
  const ded = rowVolume(row("VR-DED", "pl", { n: -2, p: 0.9, l: 2.1 }));
  assert.ok(Math.abs(ded.value - -3.78) < 1e-12);
  const bad = rowVolume(row("VR-NEG", "pl", { p: -1, l: 2 }));
  assert.equal(hasError(bad), true);
  assert.match(bad.issues[0].msg, /negatif/);
  const badN = rowVolume(row("VR-N", "n", { n: -3 }));
  assert.equal(hasError(badN), false);
  assert.equal(badN.value, -3);
});

test("non-hingga, satuan tak dikenal, jenis tak dikenal ditolak", () => {
  assert.equal(hasError(rowVolume(row("VR-INF", "pl", { p: Infinity, l: 2 }))), true);
  assert.equal(hasError(rowVolume(row("VR-NAN", "pl", { n: NaN, p: 1, l: 2 }))), true);
  assert.match(rowVolume(row("VR-UNIT", "pl", { p: 1, l: 2, unit: "km" as never })).issues[0].msg, /tidak dikenal/);
  const unknown = rowVolume(row("VR-KIND", "zzz" as never));
  assert.equal(hasError(unknown), true);
  assert.match(unknown.issues[0].msg, /tidak dikenal/);
});

test("satuan item: n/faktor memakai satuan item; beda ukur geometris = peringatan", () => {
  assert.equal(rowVolume(row("VR-N", "n", { n: 4 }), { itemUnit: "titik" }).unit, "titik");
  const mismatch = rowVolume(row("VR-PL", "pl", { p: 2, l: 3 }), { itemUnit: "m³" });
  assert.equal(mismatch.value, 6); // tetap dihitung
  assert.ok(mismatch.issues.some((i) => i.sev === "warn" && /berbeda/.test(i.msg)));
  const match = rowVolume(row("VR-PL2", "pl", { p: 2, l: 3 }), { itemUnit: "m2" });
  assert.ok(!match.issues.some((i) => i.sev === "warn"));
});

test("kesetaraan jalur lama: rowVolume setara volRowValue untuk baris sah", () => {
  const rows: VolRow[] = [
    row("a", "n", { n: 3 }),
    row("b", "p", { n: 2, p: 4 }),
    row("c", "pl", { n: 2, p: 3, l: 1.5 }),
    row("d", "plt", { n: 2, p: 3, l: 2, t: 0.5 }),
    row("e", "trap", { n: 1, p: 10, l: 2, l2: 4, t: 1.5 }),
    row("f", "keliling", { n: 2, p: 3, l: 0.3, t: 0.2 }),
    row("g", "sisi2", { n: 2, p: 3, t: 0.2 }),
    row("h", "balok3", { n: 2, p: 3, l: 0.25, t: 0.3 }),
    row("i", "faktor", { n: 2, p: 0.3, l: 0.3, t: 4, k: 150 }),
  ];
  for (const r of rows) assert.equal(rowVolume(r).value, volRowValue(r), `baris ${r.id}`);
  const sum = computeVolumeRows(rows);
  assert.equal(sum.issues.filter((i) => i.sev === "error").length, 0);
  assert.ok(Math.abs(sum.net - volSum(rows)) < 1e-9);
  assert.equal(sum.deductions, 0);
});

test("tidak mengubah masukan; daftar kosong aman", () => {
  const r = row("VR-SAME", "plt", { n: 2, p: 1, l: 2, t: 3, unit: "cm" });
  const before = JSON.parse(JSON.stringify(r));
  rowVolume(r);
  computeVolumeRows([r]);
  assert.deepEqual(JSON.parse(JSON.stringify(r)), before);
  const empty = computeVolumeRows([]);
  assert.deepEqual({ gross: empty.gross, deductions: empty.deductions, net: empty.net, rows: empty.rows.length }, { gross: 0, deductions: 0, net: 0, rows: 0 });
});
