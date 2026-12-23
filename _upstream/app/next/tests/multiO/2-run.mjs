// Runner uji Multi RAB milik A2: esbuild dari node_modules lokal + node --test.
// Mendukung .ts/.tsx dan mode --fixtures untuk mengganti modul pemilik lain
// (domain/multiO, komponen A3–A7) dengan fixture uji milik sendiri.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const args = process.argv.slice(2);
const entry = args.find((a) => !a.startsWith("--"));
const useFixtures = args.includes("--fixtures");
if (!entry) {
  console.error("[multiO2] argumen berkas tes hilang");
  process.exit(2);
}
const esbuildPath = join(root, "node_modules", "esbuild", "lib", "main.js");
if (!existsSync(esbuildPath)) {
  console.error("[multiO2] esbuild tidak ditemukan di next/node_modules lokal.");
  process.exit(2);
}
const esbuild = await import(pathToFileURL(esbuildPath).href);
const outDir = join(tmpdir(), "estimator-next-multiO2");
mkdirSync(outDir, { recursive: true });
const outfile = join(outDir, basename(entry).replace(/\.(ts|tsx)$/, ".cjs"));
const fixtures = join(root, "tests", "multiO", "fixtures");
const alias = { "@": join(root, "src") };
if (useFixtures) {
  alias["@/domain/multiO"] = join(fixtures, "multiO.fixture.ts");
  alias["@/state/project"] = join(fixtures, "project.fixture.ts");
  alias["@/panels/MultiHarga"] = join(fixtures, "MultiHarga.fixture.tsx");
  alias["@/panels/MultiRekap"] = join(fixtures, "MultiRekap.fixture.tsx");
  alias["@/panels/MultiSalin"] = join(fixtures, "MultiSalin.fixture.tsx");
  alias["@/panels/MultiEkspor"] = join(fixtures, "MultiEkspor.fixture.tsx");
  alias["@/panels/MultiKendali"] = join(fixtures, "MultiKendali.fixture.tsx");
}
await esbuild.build({
  entryPoints: [resolve(root, entry)],
  outfile,
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  jsx: "automatic",
  alias,
  logLevel: "warning",
});
const r = spawnSync(process.execPath, ["--test", outfile], { stdio: "inherit" });
process.exit(r.status ?? 1);
