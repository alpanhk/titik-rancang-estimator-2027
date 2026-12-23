// Runner uji kelompok laporan Dokumen60: node tests/run-report-group.mjs tests/reports-g1.test.ts
// Tanpa npm install (esbuild dari node_modules junction lokal salinan).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const entry = process.argv[2];
if (!entry) { console.error("[reports60] argumen berkas tes hilang"); process.exit(2); }
const esbuildPath = join(root, "node_modules", "esbuild", "lib", "main.js");
if (!existsSync(esbuildPath)) { console.error("[reports60] esbuild tidak ditemukan di next/node_modules lokal."); process.exit(2); }
const esbuild = await import(pathToFileURL(esbuildPath).href);
const outDir = join(tmpdir(), "estimator-next-dokumen60");
mkdirSync(outDir, { recursive: true });
const outfile = join(outDir, basename(entry).replace(/\.ts$/, ".mjs"));
await esbuild.build({
  entryPoints: [resolve(root, entry)],
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  alias: { "@": join(root, "src") },
  logLevel: "warning",
});
const r = spawnSync(process.execPath, ["--test", outfile], { stdio: "inherit" });
process.exit(r.status ?? 1);
