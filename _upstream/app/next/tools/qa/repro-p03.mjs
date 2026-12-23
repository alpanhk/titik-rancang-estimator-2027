// QA agen 5 — reproduksi perilaku P0.3/P0.4 yang belum sesuai (bukan jalur produksi).
// Membundel cuplikan TS produksi dengan esbuild lokal (pola run-report-group.mjs),
// menjalankan pemeriksaan "hasil yang diharapkan menurut TUGAS/KONTRAK", menulis
// bukti JSON ke koordinasi/qa/repro-p03.json dan mencetak ringkasan.
// Keluar 1 bila ada pemeriksaan yang gagal (reproduksi terkonfirmasi), 0 bila semua lolos.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)); // next/tools/qa
const nextRoot = resolve(here, "..", "..");
const esbuildPath = join(nextRoot, "node_modules", "esbuild", "lib", "main.js");
if (!existsSync(esbuildPath)) { console.error("[qa-repro] esbuild lokal tidak ditemukan"); process.exit(2); }
const esbuild = await import(pathToFileURL(esbuildPath).href);

const entry = `
import { analyzePaste, recheckPasteRow } from ${JSON.stringify(join(nextRoot, "src/panels/gridIO.ts"))};
import { projectAhsp, ahspByCode, compute } from ${JSON.stringify(join(nextRoot, "src/domain/compute.ts"))};
import { validateImported } from ${JSON.stringify(join(nextRoot, "src/state/project.ts"))};
import { resolvePrices } from ${JSON.stringify(join(nextRoot, "src/domain/catalogMatch.ts"))};
import { AHSP_LIST } from ${JSON.stringify(join(nextRoot, "src/data/master.ts"))};

const out = { checks: [], perf: {} };
const check = (id, owner, expected, actual, pass, evidence) =>
  out.checks.push({ id, owner, expected, actual, pass, evidence });

// --- kontrol positif: harness & fungsi dasar bekerja ---
{
  const a = analyzePaste("Galian uji QA\\tm3\\t2\\tRp85.000,50");
  check("kontrol-paste-ok", "-", "1 baris ok, harga 85000.5", JSON.stringify(a.rows[0]), a.rows[0].status === "ok" && a.rows[0].price === 85000.5, "gridIO.analyzePaste");
}

// --- R1: ketik vs tempel — AHSP proyek (customAhsp), jalur produksi berproyek ---
{
  const custom = { code: "SYN-PROYEK-1", name: "Analisa proyek QA", unit: "m2", comps: [] };
  const p = { customAhsp: [custom], customResources: [], items: [], priceOv: {}, info: { overhead: 0, profit: 0 } };
  const viaPicker = projectAhsp(p).filter((a) => a.code.toLowerCase().includes("syn-proyek"));
  const viaPaste = analyzePaste("Pekerjaan proyek QA\\tm2\\t1\\t\\tSYN-PROYEK-1", p).rows[0];
  check("R1-ketik-vs-tempel-ahsp-proyek", "agen1 grid", "pemilih & tempel sama-sama menemukan SYN-PROYEK-1 (ahspUnknown=false)",
    "picker=" + viaPicker.length + " pasteUnknown=" + viaPaste.ahspUnknown + " origin=" + viaPaste.ahspOrigin + " status=" + viaPaste.status,
    viaPicker.length === 1 && viaPaste.ahspUnknown === false,
    "searchAhsp/analyzePaste(text, p) di gridIO; RabDocument & PasteReview meneruskan proyek");
  check("kontrol-ahspByCode-proyek", "-", "ahspByCode menemukan customAhsp", ahspByCode(p, "SYN-PROYEK-1")?.code ?? "null",
    ahspByCode(p, "SYN-PROYEK-1")?.code === "SYN-PROYEK-1", "domain/compute.ahspByCode");
}

// --- R4 (P0.4): impor memotong koleksi diam-diam ---
{
  const many = Array.from({ length: 100001 }, (_, i) => ({ id: "SYN-R" + i, kind: "bahan", name: "R" + i, unit: "kg", price: 1 }));
  const raw = { schema: 6, project: { id: "QA", info: { name: "QA" }, items: [{ id: "w1", level: 0, type: "item", name: "X", unit: "kg" }], customResources: many, notes: {}, sched: {}, prog: {}, act: {} } };
  const v = validateImported(raw);
  const len = typeof v === "string" ? -1 : (v.project.customResources?.length ?? -1);
  const warned = typeof v === "string" ? true : v.warnings.some((w) => /potong|batas|100\\.000|dilewati/i.test(w));
  check("R4-impor-tanpa-potong-diam-diam", "agen4 native/persistensi(+agen1 state)", "penolakan eksplisit atau peringatan potong, bukan 100000 senyap",
    "len=" + len + " warned=" + warned, warned || len === 100001, "state/project.ts validateImported arr()/slice(0,100000)");
}

// --- kontrol domain: satu keputusan untuk sumber sama, ID baris tetap ---
{
  const scope = { period: "2026", source: "test", version: "TEST-1", region: "A", verified: true };
  const db = { version: "TEST-1",
    resources: [{ id: "SYN-M", kind: "bahan", name: "M", spec: "T1", unit: "kg" }],
    observations: [{ id: "O1", region: "A", resource: "SYN-M", unit: "kg", min: 3500, max: 4000, ...scope }],
    analyses: [
      { code: "SYN-A", unit: "m2", components: [["SYN-M", 3]] },
      { code: "SYN-B", unit: "m2", components: [["SYN-M", 1.5]] },
      { code: "SYN-C", unit: "m2", components: [["SYN-M", 2]] },
    ] };
  const r = resolvePrices(db, { ...scope, analyses: ["SYN-A", "SYN-B", "SYN-C"], policy: "max" });
  check("kontrol-domain-satu-keputusan", "agen3 domain", "1 keputusan, rowIds 3 analisis terpisah",
    JSON.stringify(r.decisions.map((d) => d.rowIds)), r.decisions.length === 1 && r.decisions[0].rowIds.join(",") === "SYN-A,SYN-B,SYN-C", "domain/catalogMatch.resolvePrices");
}

// --- performa snapshot (bukti, bukan vonis di script ini) ---
{
  const p = { customAhsp: Array.from({ length: 2000 }, (_, i) => ({ code: "SYN-BENCH-" + i, name: "Bench " + i, unit: "m2", comps: [] })), customResources: [], items: [], info: {} };
  const search = (q) => projectAhsp(p).filter((a) => a.code.toLowerCase().includes(q) || a.name.toLowerCase().includes(q)).slice(0, 8);
  search("bench-1"); // hangat
  const ts = [];
  for (let i = 0; i < 100; i++) { const t0 = performance.now(); search("bench-" + (i % 97)); ts.push(performance.now() - t0); }
  ts.sort((a, b) => a - b);
  out.perf.search100 = { n: 100, p50ms: +ts[50].toFixed(3), p95ms: +ts[94].toFixed(3), maxMs: +ts[99].toFixed(3), catalog: AHSP_LIST.length + 2000 };
  const tsv = Array.from({ length: 100 }, (_, i) => "Pekerjaan QA " + i + "\\tm2\\t" + (i + 1) + "\\tRp10.000\\tSYN-PROYEK-1").join("\\n");
  const t0 = performance.now(); const a = analyzePaste(tsv); const ms = performance.now() - t0;
  out.perf.pastePreview100rows = { ms: +ms.toFixed(3), rows: a.rows.length, ok: a.nOk };
  const proj = { id: "QA-PERF", hasModel: false, info: { name: "QA", lokasi: "", tahun: 2026, pemilik: "", sumberHarga: "", acuan: "", overhead: 0, profit: 0, ppn: 0, durasi: 1, minggu: 0, luas: 0, lantai: 1, rounding: 1 },
    items: Array.from({ length: 100 }, (_, i) => ({ id: "W" + i, type: "item", level: 0, name: "Item QA " + i, unit: "m2", qty: 2, price: 10000 })), notes: {}, sched: {}, prog: {}, act: {} };
  const t1 = performance.now(); compute(proj); out.perf.compute100itemsMs = +(performance.now() - t1).toFixed(3);
}
console.log(JSON.stringify(out));
`;

const outDir = join(tmpdir(), "estimator-next-qa");
mkdirSync(outDir, { recursive: true });
const outfile = join(outDir, "qa-repro-entry.mjs");
await esbuild.build({
  entryPoints: [], stdin: { contents: entry, resolveDir: nextRoot, loader: "ts" },
  outfile, bundle: true, platform: "node", format: "esm", target: "node20",
  alias: { "@": join(nextRoot, "src") }, logLevel: "warning",
});
const r = spawnSync(process.execPath, [outfile], { encoding: "utf8" });
if (r.status !== 0) { console.error(r.stderr); process.exit(2); }
const data = JSON.parse(r.stdout.trim().split("\n").pop());

// --- pemeriksaan statis (keberadaan modul/kontrak agen 1–3) ---
const read = (rel) => { try { return readFileSync(join(nextRoot, rel), "utf8"); } catch { return ""; } };
const stat = (id, owner, expected, actual, pass, evidence) => data.checks.push({ id, owner, expected, actual, pass, evidence });
const rab = read("src/panels/RabDocument.tsx");
const pasteReview = read("src/panels/PasteReview.tsx");
const domainAll = ["src/domain/catalogMatch.ts", "src/domain/compute.ts", "src/domain/nextRequest.ts", "src/domain/types.ts", "src/domain/catalogProject.ts"].map(read).join("\n");
const dataCenter = read("src/panels/dataCenter.tsx");

stat("R1b-csv-dataCenter-berproyek", "agen1 grid", "impor CSV meneruskan proyek ke analyzePaste seperti jalur tempel grid",
  /analyzePaste\(text\)/.test(dataCenter) ? "analyzePaste(text) tanpa proyek" : "analyzePaste(text, proyek)",
  !/analyzePaste\(text\)/.test(dataCenter), "panels/dataCenter.tsx importCsv");

stat("R2-catalogreview-ada", "agen2 panel", "CatalogReview.tsx + catalogReviewModel.ts + registry tool.catalog ada",
  "panel=" + existsSync(join(nextRoot, "src/panels/CatalogReview.tsx")) + " model=" + existsSync(join(nextRoot, "src/panels/catalogReviewModel.ts")) + " registry=" + /tool\.catalog/.test(read("src/registry/meta.ts") + read("src/registry/panels.tsx")),
  existsSync(join(nextRoot, "src/panels/CatalogReview.tsx")) && existsSync(join(nextRoot, "src/panels/catalogReviewModel.ts")), "TUGAS P0.3: Buat CatalogReview.tsx; api-2.md");
stat("R3-previewApply-applyApproved", "agen3 domain", "previewApply tanpa mutasi + applyApproved tolak revisi basi (KONTRAK)",
  "previewApply=" + /previewApply/.test(domainAll) + " applyApproved=" + /applyApproved/.test(domainAll),
  /previewApply/.test(domainAll) && /applyApproved/.test(domainAll), "docs/next-r2/KONTRAK.md ChangeSet");
const catalogTsx = read("src/panels/CatalogReview.tsx");
const bundleDemo = read("tools/bundle-demo.mjs");
stat("R7-bundle-demo-css", "agen2 panel/tooling bundel", "bundle:r2 & bundle demo resmi berhasil (impor CSS panel tertangani)",
  "panelImportCss=" + /import "\.\/CatalogReview\.css"/.test(catalogTsx) + " bundelTanganiCss=" + (/endsWith\("\.css"\)/.test(bundleDemo) && /outfile/.test(bundleDemo)),
  !(/import "\.\/CatalogReview\.css"/.test(catalogTsx)) || (/endsWith\("\.css"\)/.test(bundleDemo) && /outfile/.test(bundleDemo)), "panels/CatalogReview.tsx:42 vs tools/bundle-demo.mjs compileOfflineAssets (outfile virtual + outputFiles .css digabung)");
stat("R5-subtotal-tempel-nol-senyap", "agen1 grid", "baris AHSP tak dikenal tampil draf/kosong beralasan, bukan kontribusi Rp0",
  /pr \?\? 0/.test(pasteReview) ? "rowSubtotal memakai pr ?? 0" : "tidak ditemukan pola ?? 0",
  !/v \* \(pr \?\? 0\)/.test(pasteReview), "panels/PasteReview.tsx rowSubtotal");
stat("R6-rincian-picker-hanya-aktif", "agen1 grid", "rincian diambil hanya untuk pilihan aktif, bukan 8 hit sekaligus",
  /const activeHsp = useMemo/.test(rab) ? "activeHsp dari activeCode; daftar hit tanpa rincian" : "pola activeHsp tidak ditemukan",
  /const activeHsp = useMemo/.test(rab) && !/hits\.map\([\s\S]*?versionedAnalysisSync/.test(rab.slice(rab.indexOf("function CellEditor"), rab.indexOf("function FormulaBar"))), "panels/RabDocument.tsx CellEditor");

const qaDir = resolve(nextRoot, "..", "koordinasi", "qa");
mkdirSync(qaDir, { recursive: true });
const fails = data.checks.filter((c) => !c.pass);
const report = {
  tool: "next/tools/qa/repro-p03.mjs", generatedAt: new Date().toISOString(),
  node: process.version, platform: process.platform,
  summary: { total: data.checks.length, pass: data.checks.length - fails.length, fail: fails.length },
  checks: data.checks, perf: data.perf,
};
writeFileSync(join(qaDir, "repro-p03.json"), JSON.stringify(report, null, 2), "utf8");
for (const c of data.checks) console.log(`${c.pass ? "PASS" : "FAIL"} ${c.id} [${c.owner}] harap: ${c.expected} | aktual: ${c.actual}`);
console.log(`perf search100=${JSON.stringify(data.perf.search100)} paste100=${JSON.stringify(data.perf.pastePreview100rows)} compute100ms=${data.perf.compute100itemsMs}`);
console.log(`[qa-repro] bukti: ${join(qaDir, "repro-p03.json")}`);
process.exit(fails.length ? 1 : 0);
