// Runner uji N6 (lot L70): cermin run-n4-tests.mjs untuk tests/n6-integration.test.ts.
// Tanpa npm install (esbuild dari node_modules lokal salinan W).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const esbuildPath = join(root, "node_modules", "esbuild", "lib", "main.js");
if (!existsSync(esbuildPath)) {
  console.error("[test:n6] esbuild tidak ditemukan di next/node_modules lokal.");
  process.exit(2);
}
const esbuild = await import(pathToFileURL(esbuildPath).href);
const outDir = join(tmpdir(), "estimator-next-n6-l70");
mkdirSync(outDir, { recursive: true });
const outfile = join(outDir, "n6-integration.test.mjs");
await esbuild.build({
  entryPoints: [join(root, "tests", "n6-integration.test.ts")],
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
