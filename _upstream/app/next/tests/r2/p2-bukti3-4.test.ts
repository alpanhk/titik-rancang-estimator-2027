// Agen 4 (bukti3) — bukti agregat penolakan V2 & kesiapan V3 dari harness
// native (koordinasi/bukti3-4/smoke.py). Hanya angka agregat dan hash;
// tanpa baris data harga. Bila hasil-V3.json berstatus VALIDASI_OK,
// asersi p95/kelayakan ikut aktif.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
function findRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, "koordinasi", "bukti3-4"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return join(here, "..", "..", "..");
}
const root = findRoot();
const load = (label: string) =>
  JSON.parse(readFileSync(join(root, "koordinasi", "bukti3-4", `hasil-${label}.json`), "utf8")) as {
    status: string;
    registrySha256?: string;
    hashBerubahSelamaRun?: boolean;
    cargoSmoke?: { barisAgregat: string[] };
    cargoValidasi?: { exit: number; barisAgregat: string[] };
    paket?: { agregat?: { layakVerified?: number } }[];
  };

test("P2-B3 V2: seluruh paket ditolak native (sumber sintetis/incomplete)", () => {
  const d = load("V2");
  assert.equal(d.status, "DITOLAK_SESUAI");
  assert.ok(d.registrySha256?.startsWith("767fd9c8"), `registry V2: ${d.registrySha256}`);
  const baris = d.cargoSmoke?.barisAgregat ?? [];
  assert.equal(baris.length, 51);
  assert.ok(baris.every((l) => l.includes("available=false")), "semua paket V2 harus unavailable");
  assert.equal(d.hashBerubahSelamaRun, false);
});

test("P2-B3 V3: belum dikesahkan sebelum READY, atau VALIDASI_OK bila sudah", () => {
  const d = load("V3");
  if (d.status === "BELUM_TERSEDIA") {
    // Tertahan tercatat jujur — bukan klaim lulus.
    assert.ok(!("registrySha256" in d) || d.registrySha256 === undefined);
    return;
  }
  assert.equal(d.status, "VALIDASI_OK");
  assert.match(d.registrySha256!, /^[0-9a-f]{64}$/);
  assert.equal(d.cargoValidasi?.exit, 0);
  assert.equal(d.hashBerubahSelamaRun, false);
  const layak = (d.paket ?? []).reduce((n, p) => n + (p.agregat?.layakVerified ?? 0), 0);
  assert.ok(layak > 0, "harus ada observasi layak-verified yang terhitung agregat");
  const p95 = (d.cargoValidasi?.barisAgregat ?? []).filter((l) => l.includes("VALIDASI-P95"));
  assert.equal(p95.length, 3);
  for (const line of p95) {
    const m = line.match(/p95ms=(\d+)/);
    assert.ok(m && Number(m[1]) <= 300, `p95 jebol: ${line}`);
  }
});
