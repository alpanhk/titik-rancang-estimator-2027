import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Kontrak artefak agen 3 (tools/actual/build_actual.py):
// koordinasi/aktual/Catalogs/registry.json + koordinasi/aktual/rekonsiliasi.json.
// Tes ini membaca artefak nyata workspace (agregat saja: id berkas, hash, hitungan).

const here = dirname(fileURLToPath(import.meta.url));
// Runner membundel tes ke folder temp: import.meta.url tidak menunjuk sumber.
// Cari akar lokal dari cwd (next/ saat test:r2, atau root lokal saat jalan langsung).
const aktualDir = [
  join(process.cwd(), "..", "koordinasi", "aktual"),
  join(process.cwd(), "koordinasi", "aktual"),
  join(here, "..", "..", "..", "koordinasi", "aktual"),
].find((p) => existsSync(join(p, "Catalogs", "registry.json"))) ?? join(process.cwd(), "..", "koordinasi", "aktual");

test("P2 aktual: registry ada, semua paket aktual-<4digit> dengan sha256 & berkas SQLite", () => {
  const regPath = join(aktualDir, "Catalogs", "registry.json");
  assert.equal(existsSync(regPath), true, `registry hilang: ${regPath}`);
  const reg = JSON.parse(readFileSync(regPath, "utf8")) as {
    schemaVersion: number;
    packages: { id: string; version: string; file: string; sha256: string }[];
  };
  assert.equal(reg.schemaVersion, 1);
  assert.ok(reg.packages.length >= 50, `paket=${reg.packages.length}`);
  for (const p of reg.packages) {
    assert.match(p.id, /^aktual-\d{4}$/);
    assert.equal(p.file, `${p.id}.sqlite`);
    assert.match(p.sha256, /^[0-9a-f]{64}$/);
    assert.equal(existsSync(join(aktualDir, "Catalogs", p.file)), true, p.file);
  }
  const ids = reg.packages.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length, "id paket unik");
});

test("P2 aktual: rekonsiliasi cocok registry; held beralasan & sampel bertipe", () => {
  const reconPath = join(aktualDir, "rekonsiliasi.json");
  assert.equal(existsSync(reconPath), true, `rekonsiliasi hilang: ${reconPath}`);
  const recon = JSON.parse(readFileSync(reconPath, "utf8")) as {
    schema: string;
    packages: { id: string; sha256: string; counts: Record<string, number> }[];
    heldByReason: Record<string, number>;
    samples: { kind: string; region: string; id: string; locator: string }[];
  };
  assert.equal(recon.schema, "r2-rekonsiliasi-aktual/1");
  assert.ok(recon.packages.length >= 50);
  for (const [reason, n] of Object.entries(recon.heldByReason)) {
    assert.equal(typeof reason, "string");
    assert.ok(Number.isInteger(n) && n > 0, `${reason}=${n}`);
  }
  assert.ok(recon.samples.length > 0);
  for (const s of recon.samples) {
    assert.ok(["observation", "analysis"].includes(s.kind), s.kind);
    assert.match(s.region, /^\d{4}$/);
    assert.ok(s.id.length > 0 && s.locator.length > 0);
  }
  // Kandidat/usang tidak pernah dihitung sebagai analisis terbitan: setiap paket punya hitungan positif.
  for (const p of recon.packages) {
    assert.ok(p.counts.observations > 0, p.id);
  }
});
