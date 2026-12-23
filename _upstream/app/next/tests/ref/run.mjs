// Runner pembanding REF: bundel tiap tests/ref/*.test.ts dengan esbuild dari
// node_modules lokal, lalu jalankan dengan `node --test`.
//
// Pakai dari app/next:
//   node tests/ref/run.mjs
//   node tests/ref/run.mjs tests/ref/2-rumus.test.ts
// Artefak XLSX/PDF diarahkan dengan TR_REF_OUT=<direktori>.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");
const esbuildPath = join(root, "node_modules", "esbuild", "lib", "main.js");
if (!existsSync(esbuildPath)) {
  console.error(`[ref] esbuild tidak ditemukan di ${esbuildPath}. Jalankan npm ci di app/next.`);
  process.exit(2);
}
const esbuild = await import(pathToFileURL(esbuildPath).href);
const outDir = join(tmpdir(), "estimator-ref-comparator");
mkdirSync(outDir, { recursive: true });

const args = process.argv.slice(2);
const entries = args.length
  ? args.map((a) => resolve(process.cwd(), a))
  : readdirSync(here)
      .filter((f) => f.endsWith(".test.ts"))
      .sort()
      .map((f) => join(here, f));

const outfiles = [];
for (const entry of entries) {
  if (!existsSync(entry)) {
    console.error(`[ref] berkas uji tidak ada: ${entry}`);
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
    alias: { "@": join(root, "src") },
    logLevel: "warning",
  });
  outfiles.push(outfile);
}

const r = spawnSync(process.execPath, ["--test", "--test-reporter=spec", ...outfiles], { stdio: "inherit" });
process.exit(r.status ?? 1);
