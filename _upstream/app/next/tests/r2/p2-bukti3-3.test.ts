import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Kontrak artefak V3 agen 3 (tools/actual/build_actual_v3.py): publish SEKALI immutable ke
// koordinasi/aktual-v3/Catalogs + marker READY terakhir berisi hash registry yang sama.

function v3Dir(): string {
  const candidates = [
    join(process.cwd(), "..", "koordinasi", "aktual-v3"),
    join(process.cwd(), "koordinasi", "aktual-v3"),
  ];
  return candidates.find((p) => existsSync(join(p, "Catalogs", "registry.json"))) ?? candidates[0];
}

test("P2 bukti3-3: READY cocok hash registry V3 dan prioritas 1802/1872/3374 di awal", () => {
  const dir = v3Dir();
  const regBytes = readFileSync(join(dir, "Catalogs", "registry.json"));
  const sha = createHash("sha256").update(regBytes).digest("hex");
  const marker = readFileSync(join(dir, "READY"), "utf8");
  assert.match(marker, new RegExp(`registry_sha256=${sha}`));
  assert.match(marker, /packages=\d+/);
  const reg = JSON.parse(regBytes.toString("utf8")) as { packages: { id: string }[] };
  assert.deepEqual(reg.packages.slice(0, 3).map((p) => p.id), ["aktual-1802", "aktual-1872", "aktual-3374"]);
});

test("P2 bukti3-3: rekonsiliasi V3 seimbang dan paket terdaftar ada di disk", () => {
  const dir = v3Dir();
  const recon = JSON.parse(readFileSync(join(dir, "rekonsiliasi.json"), "utf8")) as {
    schema: string;
    countsByType: Record<string, { input: number; included: number; held: number; rejected: number; duplicates: number }>;
    packages: { id: string; file: string; sha256: string }[];
  };
  assert.equal(recon.schema, "r2-rekonsiliasi-aktual/1");
  for (const [typ, b] of Object.entries(recon.countsByType)) {
    assert.equal(b.input, b.included + b.held + b.rejected + b.duplicates, typ);
  }
  assert.ok(recon.countsByType.observations.included > 0);
  assert.ok(recon.countsByType.analyses.included > 0);
  for (const p of recon.packages) {
    assert.match(p.sha256, /^[0-9a-f]{64}$/);
    assert.equal(existsSync(join(dir, "Catalogs", p.file)), true, p.file);
  }
});
