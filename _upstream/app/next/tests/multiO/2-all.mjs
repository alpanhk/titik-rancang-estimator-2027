// Jalankan semua uji Multi RAB milik A2: node tests/multiO/2-all.mjs
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const cases = [
  ["tests/multiO/2-model.test.ts", "report"],
  ["tests/multiO/2-pos.test.ts", "report"],
  ["tests/multiO/2-views.test.tsx", "o2"],
  ["tests/multiO/2-nav.test.tsx", "o2"],
  ["tests/multiO/2-sheet.test.tsx", "o2"],
  ["tests/multiO/2-host.test.tsx", "o2"],
  ["tests/multiO/2-wrapper.test.tsx", "o2"],
];
let fail = 0;
for (const [entry, runner] of cases) {
  const cmd = runner === "report"
    ? [join(root, "tests/run-report-group.mjs"), entry]
    : [join(root, "tests/multiO/2-run.mjs"), entry];
  console.log(`\n=== ${entry} (${runner})`);
  const r = spawnSync(process.execPath, cmd, { cwd: root, stdio: "inherit" });
  if (r.status !== 0) fail++;
}
process.exit(fail ? 1 : 0);
