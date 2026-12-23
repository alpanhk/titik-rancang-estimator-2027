// Runner uji N5-TS (lot L60): cermin run-n4-tests.mjs untuk tests/n5-snapshot.test.ts.
// Tanpa npm install (esbuild dari node_modules lokal salinan W).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const esbuildPath = join(root, "node_modules", "esbuild", "lib", "main.js");
if (!existsSync(esbuildPath)) {
  console.error("[test:n5] esbuild tidak ditemukan di next/node_modules lokal.");
  process.exit(2);
}
const esbuild = await import(pathToFileURL(esbuildPath).href);
const outDir = join(tmpdir(), "estimator-next-n5-l60");
mkdirSync(outDir, { recursive: true });
const outfile = join(outDir, "n5-snapshot.test.mjs");
await esbuild.build({
  entryPoints: [join(root, "tests", "n5-snapshot.test.ts")],
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  alias: { "@": join(root, "src") },
  logLevel: "warning",
});
const r = spawnSync(process.execPath, ["--test", outfile], {
  stdio: "inherit",
  env: { ...process.env },
});
process.exit(r.status ?? 1);
