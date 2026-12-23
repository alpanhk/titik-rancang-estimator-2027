// Runner regresi lintas modul P9 (pendamping P9 OpenCode SubQ).
// Membundel tiap tests/*.test.ts dengan esbuild dari app/next/node_modules (baca saja),
// lalu menjalankannya dengan `node --test`. Semua tulisan ada di folder P9 sendiri.
//
// Pakai: node run.mjs                       (semua uji)
//        node run.mjs tests/2-siklus.test.ts (satu berkas)
//        node run.mjs --no-types            (lewati typecheck)
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const nextRoot = resolve(here, "..", "app", "next");
const esbuildPath = join(nextRoot, "node_modules", "esbuild", "lib", "main.js");
if (!existsSync(esbuildPath)) {
  console.error(`[p9] esbuild tidak ditemukan di ${esbuildPath} (node_modules bersama hanya baca).`);
  process.exit(2);
}
if (!existsSync(join(nextRoot, "src", "domain"))) {
  console.error(`[p9] sumber app tidak ditemukan di ${join(nextRoot, "src")}.`);
  process.exit(2);
}
const esbuild = await import(pathToFileURL(esbuildPath).href);

const outDir = join(here, ".build");
mkdirSync(outDir, { recursive: true });
const outDirArtifacts = join(here, "out");
mkdirSync(outDirArtifacts, { recursive: true });

const historicalOnly = process.argv.includes("--historical");
const allEvidence = process.argv.includes("--include-historical");
const args = process.argv.slice(2).filter((a) => !["--no-types", "--historical", "--include-historical"].includes(a));
// Dua bukti cacat lama, bukan kontrak penerimaan. Nama dan assertion tidak diubah.
const legacyNames = "BUKTI: (?:evaluateTable dan evaluateTableA12 tidak memanggil evaluateFormulaSet|cache basi 999 tercetak di dokumen)";
const filter = allEvidence ? [] : [historicalOnly ? "--test-name-pattern" : "--test-skip-pattern", `^${legacyNames}`];
console.log(`[p9] mode: ${allEvidence ? "semua skenario" : historicalOnly ? "bukti historis" : "penerimaan (dua bukti historis terpisah)"}`);
const noTypes = process.argv.includes("--no-types");

// Typecheck ringan sebelum uji (esbuild tidak memeriksa tipe).
const tscPath = join(nextRoot, "node_modules", "typescript", "bin", "tsc");
if (!noTypes && existsSync(tscPath)) {
  const t = spawnSync(process.execPath, [tscPath, "-p", join(here, "tsconfig.json")], { stdio: "inherit" });
  if (t.status !== 0) {
    console.error("[p9] typecheck gagal - perbaiki tipe sebelum uji.");
    process.exit(1);
  }
  console.log("[p9] typecheck OK");
}

const testsDir = join(here, "tests");
const entries = args.length
  ? args.map((a) => resolve(process.cwd(), a))
  : readdirSync(testsDir)
      .filter((f) => f.endsWith(".test.ts"))
      .sort()
      .map((f) => join(testsDir, f));

const outfiles = [];
for (const entry of entries) {
  if (!existsSync(entry)) {
    console.error(`[p9] berkas uji tidak ada: ${entry}`);
    process.exit(2);
  }
  const outfile = join(outDir, basename(entry).replace(/\.ts$/, ".mjs"));
  await esbuild.build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    alias: { "@": join(nextRoot, "src") },
    logLevel: "warning",
  });
  outfiles.push(outfile);
}

const r = spawnSync(process.execPath, ["--test", "--test-reporter=spec", ...filter, ...outfiles], {
  stdio: "inherit",
  env: { ...process.env, TR_P9_APP_ROOT: resolve(here, "..", "app"), TR_P9_OUT: outDirArtifacts },
});
process.exit(r.status ?? 1);
