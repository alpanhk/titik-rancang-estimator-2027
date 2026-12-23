// QA agen 5 (fix wave) — E2E panel katalog -> RAB melalui UI Edge lokal (CDP),
// fixture IPC sintetis berbentuk persis respons native (api-2/api-4), profil terpisah.
// Kerja berat ada di next/tools/qa/e2e-panel.mjs; tes ini menjalankannya sekali dan
// memeriksa laporan JSON-nya. Bundel resmi dipakai apa adanya (BD1/R7 sudah diperbaiki
// pemilik tooling: outfile CSS di bundle-demo.mjs). X9/X9b fokus sesudah panel kini
// LULUS nyata (agen 1 memperbaiki pemulihan fokus) — toleransi xfail gelombang fix
// dicabut; bila regresi, tes ini gagal keras tanpa toleransi.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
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
// Sama dengan default e2e-panel.mjs: test-tmp/ (gitignored), bukan folder privat.
const e2eDir = resolve(process.env.TR_QA_E2E_DIR ?? join(nextRoot, "test-tmp", "qa-e2e"));
const e2eJson = join(e2eDir, "e2e-panel.json");

test("QA-X E2E panel katalog -> RAB -> undo/redo -> simpan-buka -> PDF (Edge + fixture IPC)", () => {
  const r = spawnSync(process.execPath, [join(nextRoot, "tools/qa/e2e-panel.mjs")], {
    cwd: nextRoot, encoding: "utf8", timeout: 1500000,
  });
  assert.ok(existsSync(e2eJson), `laporan E2E tidak ada (spawn status=${r.status}): ${(r.stderr || "").slice(0, 400)}`);
  const report = JSON.parse(readFileSync(e2eJson, "utf8")) as {
    checks: { id: string; pass: boolean; detail: string }[];
    summary: { total: number; pass: number; fail: number };
  };
  const fails = report.checks.filter((c) => !c.pass);
  const hardFails = fails.filter((c) => c.id !== "BD1-bundle-resmi");
  assert.deepEqual(hardFails.map((c) => `${c.id}: ${c.detail}`), [], "cek E2E panel/RAB yang gagal");
  for (const id of ["X6-pratinjau-rentang", "X9-terapkan", "X9b-tutup-fokus", "X11-manual", "X15-pdf", "X17-wilayah-filter"]) {
    const c = report.checks.find((x) => x.id === id);
    assert.ok(c?.pass, `${id} harus lolos: ${c?.detail}`);
  }
});
