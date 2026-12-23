// QA agen 5 (P2) — semua jenis Dokumen60 runtime: render vs butuh-data vs gagal.
// Kerja berat di next/tools/qa/p2-dokumen60.mjs (benih kaya sintetis QA).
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
const jsonPath = join(nextRoot, "..", "koordinasi", "qa", "p2", "p2-dokumen60.json");

test("P2-D semua Dokumen60: nol render gagal; yang butuh data terklasifikasi", () => {
  const r = spawnSync(process.execPath, [join(nextRoot, "tools/qa/p2-dokumen60.mjs")], { cwd: nextRoot, encoding: "utf8", timeout: 1500000 });
  assert.ok(existsSync(jsonPath), `laporan dokumen60 tidak ada (status=${r.status}): ${(r.stderr || "").slice(0, 300)}`);
  const report = JSON.parse(readFileSync(jsonPath, "utf8")) as { checks: { id: string; pass: boolean; detail: string }[]; counts: { total: number; rendered: number; needsData: string[]; failed: string[] } };
  const fails = report.checks.filter((c) => !c.pass && c.id !== "BD1-bundle-resmi");
  assert.deepEqual(fails.map((c) => `${c.id}: ${c.detail}`), [], "harness dokumen60 gagal sistemik");
  assert.deepEqual(report.counts.failed, [], `render gagal: ${JSON.stringify(report.counts.failed)}`);
  assert.ok(report.counts.total >= 60, `semua jenis diuji (${report.counts.total})`);
  assert.ok(report.counts.rendered >= 50, `mayoritas render nyata (${report.counts.rendered}/${report.counts.total})`);
});
