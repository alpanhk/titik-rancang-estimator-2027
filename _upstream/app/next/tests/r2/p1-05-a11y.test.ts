// P1-05 aksesibilitas: menjalankan tools/qa/a11y-audit.mjs (Edge/Chrome headless +
// axe-core WCAG 2.0/2.1 A/AA) lalu memeriksa laporan JSON-nya: nol pelanggaran axe
// dan semua cek keyboard/fokus/ARIA/AX-tree lulus. Laporan ditulis ke folder temp
// agar worktree tetap bersih.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
// Bundle runner berada di folder temp: cari akar next dari cwd (diwarisi runner).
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

test("P1-05 aksesibilitas: axe WCAG A/AA bersih + keyboard/fokus/ARIA lulus", () => {
  const out = mkdtempSync(join(tmpdir(), "tr-a11y-"));
  const r = spawnSync(process.execPath, [join(nextRoot, "tools/qa/a11y-audit.mjs"), "--out", out], {
    cwd: nextRoot,
    encoding: "utf8",
    timeout: 1500000,
  });
  const reportPath = join(out, "a11y-audit.json");
  assert.ok(existsSync(reportPath), `laporan a11y tidak ada (spawn status=${r.status}): ${(r.stderr || "").slice(0, 400)}`);
  const report = JSON.parse(readFileSync(reportPath, "utf8")) as {
    summary: { total: number; pass: number; fail: number; axeViolationNodes: number };
    checks: { id: string; pass: boolean; detail: string }[];
  };
  const fails = report.checks.filter((c) => !c.pass);
  assert.deepEqual(fails.map((c) => `${c.id}: ${c.detail}`), [], "cek aksesibilitas yang gagal");
  assert.equal(report.summary.axeViolationNodes, 0, "node pelanggaran axe harus nol");
});
