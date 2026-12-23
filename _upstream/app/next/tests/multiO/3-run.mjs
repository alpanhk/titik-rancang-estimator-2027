// Runner uji O3 milik A3: esbuild dari node_modules lokal + node --test.
// Pemakaian (dari app/next): node tests/multiO/3-run.mjs tests/multiO/3-hsd-bersama.test.ts
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const entry = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (!entry) {
  console.error("[multiO3] argumen berkas tes hilang");
  process.exit(2);
}
const esbuildPath = join(root, "node_modules", "esbuild", "lib", "main.js");
if (!existsSync(esbuildPath)) {
  console.error("[multiO3] esbuild tidak ditemukan di next/node_modules lokal.");
  process.exit(2);
}
const esbuild = await import(pathToFileURL(esbuildPath).href);
const outDir = join(tmpdir(), "estimator-next-multiO3");
mkdirSync(outDir, { recursive: true });
const outfile = join(outDir, basename(entry).replace(/\.(ts|tsx)$/, ".cjs"));
await esbuild.build({
  entryPoints: [resolve(root, entry)],
  outfile,
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  jsx: "automatic",
  alias: { "@": join(root, "src") },
  loader: { ".css": "empty" },
  logLevel: "warning",
});
const r = spawnSync(process.execPath, ["--test", outfile], { stdio: "inherit" });
process.exit(r.status ?? 1);
