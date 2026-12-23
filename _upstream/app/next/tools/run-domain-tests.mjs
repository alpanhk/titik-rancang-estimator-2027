// Runner uji domain: bundle tests/domain.test.ts dengan esbuild dari
// next/node_modules lokal, lalu jalankan `node --test`. Tanpa fallback folder luar repo.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const esbuildPath = join(root, "node_modules", "esbuild", "lib", "main.js");
if (!existsSync(esbuildPath)) {
  console.error("[test:domain] esbuild tidak ditemukan di next/node_modules lokal. Jalankan `npm ci` di dalam folder next/.");
  process.exit(2);
}
const esbuild = await import(pathToFileURL(esbuildPath).href);
const outDir = join(tmpdir(), "estimator-next-domain");
mkdirSync(outDir, { recursive: true });
const outfile = join(outDir, "domain.test.mjs");
await esbuild.build({
  entryPoints: [join(root, "tests", "domain.test.ts")],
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
