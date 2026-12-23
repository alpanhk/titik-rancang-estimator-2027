// Agen 4 (validasi) — bukti agregat paket aktual V1/V2 dari harness native
// (koordinasi/validasi-4/smoke.py): ketersediaan 51 paket, synthetic=0,
// regionNames, hash cocok, unit/edisi cocok, p95 hangat, tamper/recovery.
// Hanya angka agregat dan hash yang dibaca; tanpa baris data harga.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
function findRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, "koordinasi", "validasi-4"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return join(here, "..", "..", "..");
}
const root = findRoot();
const load = (label: string) =>
  JSON.parse(readFileSync(join(root, "koordinasi", "validasi-4", `hasil-${label}.json`), "utf8")) as {
    status: string;
    registrySha256: string;
    ringkasan: Record<string, unknown>;
    cargoValidasi: { exit: number; barisAgregat: string[] };
    tamperSandbox: { ditolakHashPalsu: boolean; pulih: boolean };
  };

test("P2-V4 V1: 51 paket tersedia, synthetic=0, hash cocok, regionNames lengkap", () => {
  const d = load("V1");
  assert.equal(d.status, "VALIDASI_OK");
  assert.match(d.registrySha256, /^[0-9a-f]{64}$/);
  assert.equal(d.ringkasan.jumlahPaket, 51);
  assert.equal(d.ringkasan.semuaHashCocok, true);
  assert.equal(d.ringkasan.semuaSynthetic0, true);
  assert.equal(d.ringkasan.regionNamesPaket, 51);
  assert.equal(d.cargoValidasi.exit, 0);
});

test("P2-V4 V1: unit beda-nilai nol (beda kapital saja tercatat), edisi cocok", () => {
  const d = load("V1");
  assert.equal(d.ringkasan.unitMismatchNilaiTotal, 0);
  // Temuan terdokumentasi: 2 observasi 'Kg' vs satuan sumber daya 'kg' (status review).
  assert.equal(d.ringkasan.unitMismatchKasusSajaTotal, 2);
  assert.equal(d.ringkasan.editionMismatchTotal, 0);
  assert.equal(d.tamperSandbox.ditolakHashPalsu, true);
  assert.equal(d.tamperSandbox.pulih, true);
});

test("P2-V4 p95 hangat tiga wilayah otoritatif di bawah 300 ms (V1 dan V2)", () => {
  for (const label of ["V1", "V2"]) {
    const d = load(label);
    const p95 = d.cargoValidasi.barisAgregat.filter((l) => l.includes("VALIDASI-P95"));
    assert.equal(p95.length, 3, `${label}: baris p95 ${p95.length}`);
    for (const line of p95) {
      const m = line.match(/wilayah=(\d+) p95ms=(\d+)/);
      assert.ok(m, `${label}: format baris p95: ${line}`);
      assert.ok(Number(m![2]) <= 300, `${label} wilayah ${m![1]} p95 ${m![2]} ms`);
    }
  }
});

test("P2-V4 V2: registry terpisah dari V1, status sama-sama OK", () => {
  const v1 = load("V1");
  const v2 = load("V2");
  assert.equal(v2.status, "VALIDASI_OK");
  assert.notEqual(v2.registrySha256, v1.registrySha256);
  assert.equal(v2.ringkasan.jumlahPaket, 51);
  assert.equal(v2.ringkasan.unitMismatchNilaiTotal, 0);
});
