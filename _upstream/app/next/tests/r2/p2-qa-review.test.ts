// QA agen 5 (P2) — laporan review 5536 lewat skrip agregat baca-saja terisolasi
// (tools/qa/p2-review-agg.py). Hanya agregat (total & distribusi kategori) yang
// keluar ke model/laporan; baris mentah tidak pernah dibaca ke konteks.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
function findNextRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, "src/panels/RabDocument.tsx"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return join(here, "..", "..");
}
const nextRoot = findNextRoot();
const reviewPath = join(nextRoot, "..", "koordinasi", "private", "r2-review.json");

test("P2-R review 5536: agregat konsisten (jenis & status menjumlah ke total)", () => {
  assert.ok(existsSync(reviewPath), "berkas review tidak ditemukan di koordinasi/private");
  const r = spawnSync("py", [join(nextRoot, "tools/qa/p2-review-agg.py"), reviewPath], { encoding: "utf8" });
  assert.equal(r.status, 0, `skrip agregat gagal: ${(r.stderr || "").slice(0, 300)}`);
  const agg = JSON.parse((r.stdout || "").trim()) as { total: number; by_kind?: Record<string, number>; by_status?: Record<string, number>; by_source?: Record<string, number> };
  assert.equal(agg.total, 5536, "total entri review");
  for (const field of ["by_kind", "by_status", "by_source"] as const) {
    const dist = agg[field];
    assert.ok(dist, `${field} harus ada untuk agregasi`);
    assert.equal(Object.values(dist).reduce((a, b) => a + b, 0), agg.total, `${field} menjumlah ke total`);
  }
  assert.ok((agg.by_status?.held ?? 0) >= 0 && (agg.by_status?.candidate ?? 0) > 0, "status candidate/held teragregat");
  // salinan agregat bukti untuk laporan (tanpa baris mentah)
  const outDir = join(nextRoot, "..", "koordinasi", "qa", "p2");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "review-agregat.json"), JSON.stringify(agg, null, 2), "utf8");
});
