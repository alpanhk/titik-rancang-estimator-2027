// QA agen 5 (P1) — pendaftaran OTOMATIS dan deterministik tes p1-*.test.ts /
// p2-*.test.ts lintas platform: memindai next/tests/r2, mengurutkan nama berkas,
// menjalankan tiap berkas lewat runner resmi (run-report-group). Berkas baru dari
// agen mana pun langsung ikut test:r2/test:qa tanpa daftar manual. Tanpa berkas -> lolos.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)); // next/tools/qa
const nextRoot = resolve(here, "..", "..");
const testDir = join(nextRoot, "tests", "r2");
const files = existsSync(testDir)
  ? readdirSync(testDir).filter((f) => /^p[12]-.*\.test\.ts$/.test(f)).sort()
  : [];
if (!files.length) {
  console.log("[p1p2] tidak ada berkas p1-*.test.ts / p2-*.test.ts — dilewati");
  process.exit(0);
}
let failed = 0;
for (const f of files) {
  console.log(`[p1p2] ${f}`);
  const r = spawnSync(process.execPath, [join(nextRoot, "tests/run-report-group.mjs"), `tests/r2/${f}`], { cwd: nextRoot, stdio: "inherit" });
  if (r.status !== 0) failed++;
}
console.log(`[p1p2] berkas=${files.length} gagal=${failed}`);
process.exit(failed ? 1 : 0);
