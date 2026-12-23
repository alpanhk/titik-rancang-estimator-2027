// Pembungkus harness TypeScript RECOVERY_PLAN.
//
// Membundel skenario dengan esbuild (devDependency produk) supaya kode produk
// asli dapat diimpor apa adanya: impor tanpa ekstensi, alias "@/", dan sintaks
// TypeScript non-erasable (parameter property) ditangani bundler, bukan disalin.
//
// Lokasi esbuild dicari berurutan:
//   1. --esbuild <path>
//   2. $env:RECOVERY_PLAN_ESBUILD
//   3. app/next/node_modules/esbuild/lib/main.js
// Bila tidak ada, keluar dengan kode 2 (dilewati) dan pesan jelas.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..", "..");
const arg = (nama) => {
  const i = process.argv.indexOf(nama);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

const entry = arg("--entry") ?? join(here, "rollback.scenarios.mjs");
const esbuildPath =
  arg("--esbuild") ??
  process.env.RECOVERY_PLAN_ESBUILD ??
  join(repoRoot, "app", "next", "node_modules", "esbuild", "lib", "main.js");

if (!existsSync(esbuildPath)) {
  console.error(
    `DILEWATI: esbuild tidak ditemukan (${esbuildPath}). Pasang app/next/node_modules atau berikan --esbuild <path>.`,
  );
  process.exit(2);
}

const esbuild = await import(pathToFileURL(esbuildPath).href);
const outDir = mkdtempSync(join(tmpdir(), "recovery-plan-"));
const outfile = join(outDir, "rollback.scenarios.bundle.mjs");
try {
  await esbuild.build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    alias: {
      "@": join(repoRoot, "app", "next", "src"),
      react: join(here, "react-stub.mjs"),
    },
    logLevel: "warning",
  });
  console.log(`ESBUILD ${esbuild.version} ${esbuildPath}`);
  console.log(`BUNDLE ${outfile}`);
  const r = spawnSync(process.execPath, ["--no-warnings", outfile], { stdio: "inherit", env: process.env });
  process.exit(r.status ?? 1);
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
