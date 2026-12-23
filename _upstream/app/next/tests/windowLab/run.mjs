// Runner uji WindowLab (subset ini): esbuild lokal + node --test.
// Format CJS agar modul Node seperti react-dom/server dapat di-bundle tanpa
// "dynamic require". Mendukung .ts/.tsx; alias "@" menunjuk ke src aplikasi.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const entry = process.argv[2];
if (!entry) {
  console.error("[windowLab] argumen berkas tes hilang");
  process.exit(2);
}
const esbuildPath = join(root, "node_modules", "esbuild", "lib", "main.js");
if (!existsSync(esbuildPath)) {
  console.error("[windowLab] esbuild tidak ditemukan di next/node_modules lokal.");
  process.exit(2);
}
const esbuild = await import(pathToFileURL(esbuildPath).href);
const outDir = join(tmpdir(), "estimator-next-windowlab");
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
  logLevel: "warning",
});
const r = spawnSync(process.execPath, ["--test", outfile], { stdio: "inherit" });
process.exit(r.status ?? 1);
