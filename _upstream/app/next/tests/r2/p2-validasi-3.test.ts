import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Kontrak artefak V2 agen 3 (tools/actual/build_actual_v2.py):
// koordinasi/aktual-v2/Catalogs/registry.json (atomik) + marker READY terakhir
// berisi hash registry yang sama; urutan prioritas 1802, 1872, 3374 di awal registry.

function v2Dir(): string {
  const candidates = [
    join(process.cwd(), "..", "koordinasi", "aktual-v2"),
    join(process.cwd(), "koordinasi", "aktual-v2"),
  ];
  return candidates.find((p) => existsSync(join(p, "Catalogs", "registry.json"))) ?? candidates[0];
}

test("P2 validasi-3: marker READY cocok hash registry aktual dan ditulis terakhir", () => {
  const dir = v2Dir();
  const regBytes = readFileSync(join(dir, "Catalogs", "registry.json"));
  const sha = createHash("sha256").update(regBytes).digest("hex");
  const marker = readFileSync(join(dir, "READY"), "utf8");
  assert.match(marker, new RegExp(`registry_sha256=${sha}`));
  assert.match(marker, /packages=\d+/);
  assert.match(marker, /generated_at=\d{4}-\d{2}-\d{2}T/);
});

test("P2 validasi-3: urutan prioritas registry dan akunting input seimbang", () => {
  const dir = v2Dir();
  const reg = JSON.parse(readFileSync(join(dir, "Catalogs", "registry.json"), "utf8")) as {
    packages: { id: string }[];
  };
  assert.deepEqual(reg.packages.slice(0, 3).map((p) => p.id), ["aktual-1802", "aktual-1872", "aktual-3374"]);
  const recon = JSON.parse(readFileSync(join(dir, "rekonsiliasi.json"), "utf8")) as {
    countsByType: Record<string, { input: number; included: number; held: number; rejected: number; duplicates: number }>;
  };
  for (const [typ, b] of Object.entries(recon.countsByType)) {
    assert.equal(b.input, b.included + b.held + b.rejected + b.duplicates, typ);
  }
  assert.ok(recon.countsByType.observations.included > 0);
  assert.ok(recon.countsByType.analyses.included > 0);
});
