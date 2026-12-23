// Runner benchmark BENCH0 (Q8): membundel baseline.ts dengan esbuild lokal,
// menjalankan tiap mode di proses Node terpisah (isolasi), menyimpan log+JSON,
// lalu menyusun ringkasan anggaran dan manifes hash.
//
// Contoh:
//   node bench/run.mjs --mode=all --out="E:\...\evidence\BENCH0\BENCH0-att1-5bc189"
//   node bench/run.mjs --mode=verify --out="..."
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), ".."); // app/next
const repoRoot = resolve(root, "..", "..");
const MODES = ["scale", "multi", "export", "micro", "table"];
const SOURCE_FILES = [
  "app/next/bench/budget.json",
  "app/next/bench/baseline.ts",
  "app/next/bench/run.mjs",
  "app/next/package-lock.json",
  "app/next/src/domain/compute.ts",
  "app/next/src/domain/formula.ts",
  "app/next/src/domain/multiO8.ts",
  "app/next/src/domain/multiO6xlsx.ts",
  "app/next/src/domain/reports/g4.ts",
  "app/next/src/domain/volumeA12.ts",
  "app/next/src/domain/volumeP3.ts",
  "app/next/src/panels/gridIO.ts",
  "app/next/src/panels/multiO6pdf.ts",
  "app/next/src/state/project.ts",
];

const arg = (name, fallback = "") => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const outDir = resolve(arg("out", join(tmpdir(), "estimator-bench")));
const mode = arg("mode", "all");

const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const relToOut = (path) => path.slice(outDir.length + 1).replaceAll("\\", "/");

function git(args) {
  const r = spawnSync("git", args, { cwd: repoRoot, encoding: "utf8" });
  return r.status === 0 ? (r.stdout ?? "").trim() : "";
}

function envSnapshot() {
  return {
    node: process.version,
    npm: (spawnSync(process.platform === "win32" ? "cmd.exe" : "npm", process.platform === "win32" ? ["/c", "npm --version"] : ["--version"], { encoding: "utf8" }).stdout ?? "").trim(),
    platform: process.platform,
    arch: process.arch,
    release: spawnSync(process.execPath, ["-p", "require('os').release()"], { encoding: "utf8" }).stdout?.trim() ?? "",
    gitHead: git(["rev-parse", "HEAD"]),
    gitStatusPorcelain: git(["status", "--porcelain"]),
  };
}

async function bundle() {
  const esbuildPath = join(root, "node_modules", "esbuild", "lib", "main.js");
  if (!existsSync(esbuildPath)) {
    console.error("[bench] esbuild tidak ditemukan di next/node_modules lokal. Jalankan `npm ci` di app/next.");
    process.exit(2);
  }
  const esbuild = await import(pathToFileURL(esbuildPath).href);
  const outfile = join(tmpdir(), "estimator-bench", `baseline-${process.pid}.mjs`);
  mkdirSync(dirname(outfile), { recursive: true });
  await esbuild.build({
    entryPoints: [join(root, "bench", "baseline.ts")],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    alias: { "@": join(root, "src") },
    logLevel: "warning",
  });
  return outfile;
}

function runMode(bundlePath, m) {
  const jsonPath = join(outDir, `bench-${m}.json`);
  const logPath = join(outDir, `bench-${m}.log`);
  const args = ["--expose-gc", bundlePath, `--mode=${m}`, `--json=${jsonPath}`];
  const r = spawnSync(process.execPath, args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, timeout: 900000 });
  const exit = r.status === null ? 124 : r.status;
  const header = `# cmd: node --expose-gc <baseline-bundle> --mode=${m} --json=bench-${m}.json\n# exit: ${exit}\n`;
  writeFileSync(logPath, header + (r.stdout ?? "") + (r.stderr ?? ""), "utf8");
  console.log(`[bench] mode ${m}: exit ${exit} -> ${relToOut(logPath)}`);
  return { mode: m, exit, log: relToOut(logPath), json: existsSync(jsonPath) ? relToOut(jsonPath) : null };
}

function assess() {
  const budget = JSON.parse(readFileSync(join(root, "bench", "budget.json"), "utf8"));
  const values = {};
  const modes = [];
  for (const m of MODES) {
    const p = join(outDir, `bench-${m}.json`);
    if (!existsSync(p)) continue;
    const j = JSON.parse(readFileSync(p, "utf8"));
    Object.assign(values, j.values ?? {});
    modes.push({ mode: m, env: j.env ?? null });
  }
  const assessment = budget.metrics.map((mt) => {
    const actual = Object.prototype.hasOwnProperty.call(values, mt.id) ? values[mt.id] : null;
    let status = "TIDAK TERUKUR";
    if (typeof actual === "number") {
      if (mt.target === null || mt.target === undefined) status = "BELUM ADA ANGGARAN";
      else if (mt.comparison === "<=") status = actual <= mt.target ? "DALAM ANGGARAN" : "MELEBIHI ANGGARAN";
      else status = "TANPA PEMBANDING";
    }
    return {
      id: mt.id,
      label: mt.label,
      unit: mt.unit,
      target: mt.target ?? null,
      comparison: mt.comparison ?? null,
      actual: typeof actual === "number" ? actual : null,
      status,
      source: mt.source,
    };
  });
  const summary = {
    schema: 1,
    task: "BENCH0",
    generatedAt: new Date().toISOString(),
    env: envSnapshot(),
    budgetFile: "app/next/bench/budget.json",
    values,
    assessment,
    unavailable: budget.unavailable ?? [],
    note: "Baseline sebelum optimasi; status anggaran bukan kelulusan produk. Metrik TIDAK TERUKUR/TIDAK TERSEDIA tidak boleh diklaim lulus.",
  };
  writeFileSync(join(outDir, "bench-summary.json"), JSON.stringify(summary, null, 2), "utf8");
  console.log("[bench] ringkasan anggaran:");
  for (const a of assessment) {
    const val = a.actual === null ? "—" : a.actual.toFixed(3);
    console.log(`  ${a.status.padEnd(20)} ${a.id.padEnd(26)} aktual=${val} ${a.unit} target=${a.target ?? "—"}`);
  }
  return summary;
}

function writeManifest() {
  const artifacts = [];
  for (const name of ["bench-budget.json", "bench-summary.json", ...MODES.flatMap((m) => [`bench-${m}.json`, `bench-${m}.log`])]) {
    const p = join(outDir, name);
    if (existsSync(p)) artifacts.push({ path: name, sha256: sha256(p), bytes: statSync(p).size });
  }
  const manifest = {
    schema: 1,
    task: "BENCH0",
    generatedAt: new Date().toISOString(),
    env: envSnapshot(),
    sources: SOURCE_FILES.map((rel) => ({ path: rel, sha256: sha256(join(repoRoot, rel)) })),
    artifacts,
  };
  writeFileSync(join(outDir, "bench-manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
  console.log(`[bench] manifes: ${relToOut(join(outDir, "bench-manifest.json"))} (${manifest.sources.length} sumber, ${artifacts.length} artefak)`);
}

function verify() {
  const manifestPath = join(outDir, "bench-manifest.json");
  if (!existsSync(manifestPath)) {
    console.error("[verify] bench-manifest.json tidak ada");
    process.exit(1);
  }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const errors = [];
  for (const s of manifest.sources) {
    const p = join(repoRoot, s.path);
    if (!existsSync(p)) errors.push(`hilang: ${s.path}`);
    else if (sha256(p) !== s.sha256) errors.push(`hash berubah: ${s.path}`);
  }
  for (const a of manifest.artifacts) {
    const p = join(outDir, a.path);
    if (!existsSync(p)) errors.push(`hilang: ${a.path}`);
    else if (sha256(p) !== a.sha256) errors.push(`hash berubah: ${a.path}`);
  }
  if (errors.length) {
    console.error(`[verify] GAGAL (${errors.length})\n- ${errors.join("\n- ")}`);
    process.exit(1);
  }
  console.log(`[verify] OK: ${manifest.sources.length} sumber + ${manifest.artifacts.length} artefak cocok dengan manifes`);
  console.log(`[verify] git HEAD: ${manifest.env.gitHead}`);
}

async function main() {
  mkdirSync(outDir, { recursive: true });
  copyFileSync(join(root, "bench", "budget.json"), join(outDir, "bench-budget.json"));
  if (mode === "verify") {
    verify();
    return;
  }
  const bundlePath = await bundle();
  const modes = mode === "all" ? MODES : [mode];
  const runs = [];
  for (const m of modes) {
    if (!MODES.includes(m)) {
      console.error(`[bench] mode tidak dikenal: ${m}`);
      process.exit(2);
    }
    runs.push(runMode(bundlePath, m));
  }
  assess();
  writeManifest();
  const failed = runs.filter((r) => r.exit !== 0);
  if (failed.length) {
    console.error(`[bench] mode gagal: ${failed.map((r) => `${r.mode}(exit ${r.exit})`).join(", ")}`);
    process.exit(1);
  }
}

await main();
