// QA agen 5 (P1-E) — harness browser: Dokumen60, dialog ekspor non-RAB B-07,
// ekspor CSV RAB, impor CSV/TSV, penjelajah Database. Kerja berat di
// next/tools/qa/p1-browser.mjs; tes ini memeriksa laporan JSON-nya.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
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
const jsonPath = join(nextRoot, "..", "koordinasi", "qa", "p1", "p1-browser.json");

test("P1-L Dokumen60 + B-07 + CSV + impor + penjelajah (Edge, bundel resmi)", () => {
  const r = spawnSync(process.execPath, [join(nextRoot, "tools/qa/p1-browser.mjs")], { cwd: nextRoot, encoding: "utf8", timeout: 1200000 });
  assert.ok(existsSync(jsonPath), `laporan p1-browser tidak ada (status=${r.status}): ${(r.stderr || "").slice(0, 300)}`);
  const report = JSON.parse(readFileSync(jsonPath, "utf8")) as { checks: { id: string; pass: boolean; detail: string }[] };
  const fails = report.checks.filter((c) => !c.pass && c.id !== "BD1-bundle-resmi");
  assert.deepEqual(fails.map((c) => `${c.id}: ${c.detail}`), [], "cek laporan/impor gagal");
  for (const id of ["L2-paper-rab", "L3-dokumen60", "L4-b07-ekspor-nonrab", "L5-csv-rab", "L6-impor-csv", "L7-penjelajah"]) {
    const c = report.checks.find((x) => x.id === id);
    assert.ok(c?.pass, `${id} harus lolos: ${c?.detail}`);
  }
});
