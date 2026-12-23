// Harness baseline BENCH0 (Q8) — mengukur metrik domain yang tersedia secara
// headless pada proyek sintetis 50/500/1.000/10.000/100.000 item, lalu menandai
// metrik yang tidak dapat diukur di lingkungan ini (lihat bench/budget.json).
//
// Ini BUKAN uji kelulusan produk: angka adalah baseline sebelum optimasi.
// Dijalankan oleh bench/run.mjs yang membundel berkas ini dengan esbuild.
import { writeFileSync } from "node:fs";
import os from "node:os";
import process from "node:process";
import { performance } from "node:perf_hooks";
import { AHSP_LIST } from "@/data/master";
import { ahspCalc, compute, ohpPct, projectAhsp, summarize } from "@/domain/compute";
import { evalFormula } from "@/domain/formula";
import { buildMultiFixture, M8_FIXTURE_SMALL, runMultiBench } from "@/domain/multiO8";
import { buildMultiXlsx } from "@/domain/multiO6xlsx";
import { G4 } from "@/domain/reports/g4";
import type { Project, VolumeColumn, VolumeTable, VolumeTableRow } from "@/domain/types";
import { evaluateTableA12, tableFormulaContextA12 } from "@/domain/volumeA12";
import { analyzePaste } from "@/panels/gridIO";
import { buildMultiPdf } from "@/panels/multiO6pdf";
import { makeBenchProject } from "@/state/project";

type Mode = "scale" | "multi" | "export" | "micro" | "table";

interface TimingStats {
  n: number;
  minMs: number | null;
  meanMs: number | null;
  p50Ms: number | null;
  p95Ms: number | null;
  maxMs: number | null;
}

const SIZES = [50, 500, 1000, 10000, 100000] as const;

const gcFn = (globalThis as { gc?: () => void }).gc;
const gcAvailable = typeof gcFn === "function";
const heapMiB = (): number => process.memoryUsage().heapUsed / 1048576;
const rssMiB = (): number => process.memoryUsage().rss / 1048576;

function stats(ts: number[]): TimingStats {
  const n = ts.length;
  if (n === 0) return { n: 0, minMs: null, meanMs: null, p50Ms: null, p95Ms: null, maxMs: null };
  const s = [...ts].sort((a, b) => a - b);
  const pct = (q: number): number | null => (n < 3 ? null : s[Math.min(n - 1, Math.max(0, Math.ceil(n * q) - 1))]);
  return {
    n,
    minMs: s[0],
    meanMs: s.reduce((a, b) => a + b, 0) / n,
    p50Ms: pct(0.5),
    p95Ms: pct(0.95),
    maxMs: s[n - 1],
  };
}

function timed<T>(fn: () => T): { ms: number; value: T } {
  const t0 = performance.now();
  const value = fn();
  return { ms: performance.now() - t0, value };
}

function envMeta(): Record<string, unknown> {
  const cpus = os.cpus();
  return {
    node: process.version,
    platform: process.platform,
    release: os.release(),
    arch: process.arch,
    cpuModel: cpus[0]?.model ?? "tidak diketahui",
    cpuCount: cpus.length,
    totalMemMiB: Math.round(os.totalmem() / 1048576),
    gcExposed: gcAvailable,
    argv: process.argv.slice(2),
    at: new Date().toISOString(),
  };
}

interface ScaleEntry {
  items: number;
  repeats: number;
  buildMs: number;
  serializeMs: number;
  bytes: number;
  mib: number;
  parseMs: number;
  computeFirstMs: number;
  computeCold: TimingStats;
  computeColdSamplesMs: number[];
  editSingleMs: number;
  editMultiMs: number;
  memory: { heapBeforeMiB: number; heapAfterMiB: number; heapDeltaMiB: number; rssMiB: number; gc: boolean };
  cpuMs: number;
}

function itemIndex(p: Project, offset: number): number {
  let seen = 0;
  for (let i = 0; i < p.items.length; i++) {
    if (p.items[i].type === "item") {
      if (seen === offset) return i;
      seen++;
    }
  }
  return -1;
}

function measureScale(n: number): ScaleEntry {
  if (gcAvailable) gcFn();
  const heapBefore = heapMiB();
  const cpu0 = process.cpuUsage();

  const { ms: buildMs, value: p } = timed(() => makeBenchProject(n));
  const { ms: serializeMs, value: serialized } = timed(() => JSON.stringify(p));
  const bytes = Buffer.byteLength(serialized, "utf8");

  const { ms: parseMs } = timed(() => JSON.parse(serialized) as Project);

  const computeFirstMs = timed(() => compute(p)).ms;

  const repeats = n <= 1000 ? 5 : n <= 10000 ? 3 : 1;
  const cold: number[] = [];
  for (let r = 0; r < repeats; r++) {
    const clone = JSON.parse(serialized) as Project;
    cold.push(timed(() => compute(clone)).ms);
  }

  // Edit satu sel: ubah harga satu item, lalu hitung ulang objek baru.
  const single = JSON.parse(serialized) as Project;
  const i1 = itemIndex(single, 0);
  if (i1 >= 0) single.items[i1].price = (single.items[i1].price ?? 0) + 1;
  const editSingleMs = timed(() => compute(single)).ms;

  // Edit banyak sel: ubah volume sepuluh item, lalu hitung ulang objek baru.
  const multi = JSON.parse(serialized) as Project;
  for (let k = 0; k < 10; k++) {
    const ik = itemIndex(multi, k);
    if (ik >= 0) multi.items[ik].qty = (multi.items[ik].qty ?? 0) + 1;
  }
  const editMultiMs = timed(() => compute(multi)).ms;

  const heapAfter = heapMiB();
  const cpu = process.cpuUsage(cpu0);
  return {
    items: p.items.length,
    repeats,
    buildMs,
    serializeMs,
    bytes,
    mib: bytes / 1048576,
    parseMs,
    computeFirstMs,
    computeCold: stats(cold),
    computeColdSamplesMs: cold,
    editSingleMs,
    editMultiMs,
    memory: {
      heapBeforeMiB: heapBefore,
      heapAfterMiB: heapAfter,
      heapDeltaMiB: heapAfter - heapBefore,
      rssMiB: rssMiB(),
      gc: gcAvailable,
    },
    cpuMs: (cpu.user + cpu.system) / 1000,
  };
}

function measureMulti(): Record<string, unknown> {
  const cpu0 = process.cpuUsage();
  const { ms: durationMs, value: r } = timed(() => runMultiBench());
  const cpu = process.cpuUsage(cpu0);
  return {
    durationMs,
    cpuMs: (cpu.user + cpu.system) / 1000,
    multi: r,
    values: {
      "switch.p95": r.switching.denganIndeks.p95,
      "hsd.edit.p95": r.hsd.editedSheet.p95,
      "multi.project.mib": r.fixture.serializedBytes / 1048576,
    } as Record<string, number | null>,
  };
}

function measureExport(): Record<string, unknown> {
  const fixture = buildMultiFixture(M8_FIXTURE_SMALL);
  const xlsxSmall: number[] = [];
  let xlsxSmallBytes = 0;
  for (let i = 0; i < 3; i++) {
    const r = timed(() => buildMultiXlsx(fixture.project, "semua"));
    xlsxSmall.push(r.ms);
    xlsxSmallBytes = r.value.bytes.length;
  }
  const pdfSmall: number[] = [];
  let pdfSmallBytes = 0;
  let pdfSmallPages = 0;
  for (let i = 0; i < 3; i++) {
    const r = timed(() => buildMultiPdf(fixture.project, "semua"));
    pdfSmall.push(r.ms);
    pdfSmallBytes = r.value.bytes.length;
    pdfSmallPages = r.value.pageCount;
  }
  const p10k = makeBenchProject(10000);
  const xlsx10k = timed(() => buildMultiXlsx(p10k, "semua"));
  const s = stats(xlsxSmall);
  const sp = stats(pdfSmall);
  return {
    fixture: { lokasi: M8_FIXTURE_SMALL.lokasi, gedungPerLokasi: M8_FIXTURE_SMALL.gedungPerLokasi, rabTotal: M8_FIXTURE_SMALL.rabTotal, items: M8_FIXTURE_SMALL.items },
    xlsxSmall: { ...s, bytes: xlsxSmallBytes, samplesMs: xlsxSmall },
    pdfSmall: { ...sp, bytes: pdfSmallBytes, pages: pdfSmallPages, samplesMs: pdfSmall },
    xlsx10k: { ms: xlsx10k.ms, bytes: xlsx10k.value.bytes.length },
    values: {
      "xlsx.small.ms": s.p50Ms ?? s.meanMs,
      "pdf.small.ms": sp.p50Ms ?? sp.meanMs,
    } as Record<string, number | null>,
  };
}

function measureMicro(): Record<string, unknown> {
  // Pencarian AHSP 100x (QA-P1).
  const p = { customAhsp: Array.from({ length: 2000 }, (_, i) => ({ code: `SYN-BENCH-${i}`, name: `Bench ${i}`, unit: "m2", comps: [] })) } as unknown as Project;
  const search = (q: string) =>
    projectAhsp(p)
      .filter((a) => !q || a.code.toLowerCase().includes(q) || a.name.toLowerCase().includes(q))
      .slice(0, 8);
  for (let i = 0; i < 5; i++) search("bench-1");
  const searchTs: number[] = [];
  for (let i = 0; i < 100; i++) searchTs.push(timed(() => search(`bench-${i % 97}`)).ms);
  const searchStats = stats(searchTs);

  // Pratinjau tempel 100 baris (QA-P2).
  const code = AHSP_LIST[0].code;
  const tsv = Array.from({ length: 100 }, (_, i) =>
    i % 2 ? `Pekerjaan QA ${i}\t${AHSP_LIST[0].unit}\t${i + 1}\t\t${code}` : `Pekerjaan QA ${i}\tm2\t${i + 1}\tRp10.000`,
  ).join("\n");
  const pb = makeBenchProject(1);
  let pasteTotal = 0;
  const paste = timed(() => {
    const a = analyzePaste(tsv);
    for (const r of a.rows) {
      let pr = r.price;
      if (pr === null && r.ahsp) pr = ahspCalc(r.ahsp, ohpPct(pb), pb.priceOv ?? {}, pb)?.total ?? null;
      pasteTotal += (r.vol ?? 0) * (pr ?? 0);
    }
    return a;
  });

  // Hitung ulang 100 pekerjaan tanpa cache (QA-P3).
  const fresh100 = JSON.parse(JSON.stringify(makeBenchProject(100))) as Project;
  const compute100 = timed(() => compute(fresh100));

  // Evaluasi rumus murni.
  const formulas = ["=12*3,5", "=2,5*(4+1,5)", "=(100-20)/4", "=1+2*3^2", "=10%*250"];
  const formulaTs: number[] = [];
  for (let i = 0; i < 10000; i++) formulaTs.push(timed(() => evalFormula(formulas[i % formulas.length])).ms);
  const formulaStats = stats(formulaTs);

  // Rekapitulasi WBS (G4/27) pada 1.000 item.
  const recapFor = (n: number): TimingStats => {
    const project = makeBenchProject(n);
    const c = compute(project);
    const sum = summarize(project);
    const reps = n <= 1000 ? 3 : 1;
    const samples: number[] = [];
    for (let i = 0; i < reps; i++) samples.push(timed(() => G4["27"]({ p: project, c, sum, week: 1 })).ms);
    return stats(samples);
  };
  const recap1000 = recapFor(1000);

  return {
    search100: { ...searchStats, samplesMs: searchTs, catalog: AHSP_LIST.length + 2000 },
    paste100: { ms: paste.ms, rows: paste.value.rows.length, ok: paste.value.nOk, totalPratinjau: pasteTotal },
    compute100: { ms: compute100.ms, rows: compute100.value.rows.length },
    formula: { ...formulaStats, samplesMs: formulaTs },
    recap1000: { ...recap1000 },
    values: {
      "search100.p95": searchStats.p95Ms,
      "paste100.ms": paste.ms,
      "compute100.ms": compute100.ms,
      "recap.1000.p50": recap1000.p50Ms ?? recap1000.meanMs,
      "formula.p95": formulaStats.p95Ms,
    } as Record<string, number | null>,
  };
}

/**
 * Tabel volume sintetis padat: 4 kolom masukan angka, 6 kolom rumus saling
 * bergantung (termasuk rentang, persen dan fungsi), 1 kolom teks, 1 kolom
 * satuan dan 1 kolom keluaran. Setiap baris memakai alamat A1 barisnya sendiri
 * sehingga evaluator harus menyelesaikan dependensi antarsel, bukan sekadar
 * membaca nilai cache.
 */
function makeBenchTable(nRows: number): VolumeTable {
  const columns: VolumeColumn[] = [
    { id: "T-A", name: "Panjang", type: "number" },
    { id: "T-B", name: "Lebar", type: "number" },
    { id: "T-C", name: "Tinggi", type: "number" },
    { id: "T-D", name: "Faktor", type: "number" },
    { id: "T-E", name: "Luas", type: "formula" },
    { id: "T-F", name: "Volume", type: "formula" },
    { id: "T-G", name: "Total", type: "formula" },
    { id: "T-H", name: "Jumlah", type: "formula" },
    { id: "T-I", name: "Pajak", type: "percent" },
    { id: "T-J", name: "Satuan", type: "unit", unit: "m3" },
    { id: "T-K", name: "Catatan", type: "text" },
    { id: "T-L", name: "Grand", type: "formula" },
  ];
  const rows: VolumeTableRow[] = Array.from({ length: nRows }, (_, i) => {
    const r = i + 1;
    return {
      id: `TR-${r}`,
      cells: {
        "T-A": { raw: `${(i % 7) + 1},5`, value: (i % 7) + 1.5 },
        "T-B": { raw: `${(i % 5) + 2},25`, value: (i % 5) + 2.25 },
        "T-C": { raw: `${(i % 3) + 1}`, value: (i % 3) + 1 },
        "T-D": { raw: `${(i % 4) + 1}`, value: (i % 4) + 1 },
        "T-E": { raw: `=A${r}*B${r}` },
        "T-F": { raw: `=E${r}*C${r}` },
        "T-G": { raw: `=F${r}*D${r}` },
        "T-H": { raw: `=SUM(E${r}:G${r})` },
        "T-I": { raw: `=G${r}*10%` },
        "T-J": { value: 1 },
        "T-K": { raw: `Baris ${r}`, value: `Baris ${r}` },
        "T-L": { raw: `=ROUND(G${r}+I${r};2)` },
      },
    };
  });
  return { id: "VT-BENCH", name: "Tabel benchmark", columns, rows, outputColumnId: "T-L" };
}

function measureTable(): Record<string, unknown> {
  const sizes = [100, 1000, 5000] as const;
  const entries = sizes.map((n) => {
    if (gcAvailable) gcFn();
    const heapBefore = heapMiB();
    const cpu0 = process.cpuUsage();
    const reps = n <= 1000 ? 5 : 3;
    // Evaluasi "dingin": objek tabel baru tiap ulangan, seperti setelah edit.
    const evalTs: number[] = [];
    let output = 0;
    let outputFilled = 0;
    for (let i = 0; i < reps; i++) {
      const fresh = makeBenchTable(n);
      const r = timed(() => evaluateTableA12(fresh));
      evalTs.push(r.ms);
      output = r.value.output.value;
      outputFilled = r.value.output.filled;
    }
    // Evaluasi ulang tabel yang sama (memo): layar/RAB/dokumen menilai objek sama.
    const same = makeBenchTable(n);
    evaluateTableA12(same);
    const repeatTs: number[] = [];
    for (let i = 0; i < 5; i++) repeatTs.push(timed(() => evaluateTableA12(same)).ms);
    // Konteks rumus dipanggil per baris fokus di UI; sampel merata mengukur satu
    // panggilan penuh pada objek tabel yang sama (bagian tetap di-memo per tabel).
    const ctxSame = makeBenchTable(n);
    const ctxColdMs = timed(() => tableFormulaContextA12(ctxSame, 0)).ms;
    const samples = Math.min(50, n);
    const ctxTs: number[] = [];
    for (let k = 0; k < samples; k++) {
      const ri = Math.floor((k * (n - 1)) / Math.max(1, samples - 1));
      ctxTs.push(timed(() => tableFormulaContextA12(ctxSame, ri)).ms);
    }
    const heapAfter = heapMiB();
    const cpu = process.cpuUsage(cpu0);
    return {
      rows: n,
      cells: n * 12,
      eval: stats(evalTs),
      evalRepeat: stats(repeatTs),
      ctxColdMs,
      ctx: stats(ctxTs),
      output,
      outputFilled,
      memory: { heapBeforeMiB: heapBefore, heapAfterMiB: heapAfter, heapDeltaMiB: heapAfter - heapBefore, rssMiB: rssMiB(), gc: gcAvailable },
      cpuMs: (cpu.user + cpu.system) / 1000,
    };
  });
  const big = entries.find((e) => e.rows === 1000) ?? entries[entries.length - 1];
  return {
    sizes: entries,
    values: {
      "table1000.eval.p50": big.eval.p50Ms ?? big.eval.meanMs,
      "table1000.eval.p95": big.eval.p95Ms,
      "table1000.ctx.p95": big.ctx.p95Ms,
    } as Record<string, number | null>,
  };
}

function main(): void {
  const argMode = process.argv.find((a) => a.startsWith("--mode="))?.slice("--mode=".length) ?? "scale";
  const jsonPath = process.argv.find((a) => a.startsWith("--json="))?.slice("--json=".length) ?? "";
  const mode = argMode as Mode;
  if (!["scale", "multi", "export", "micro", "table"].includes(mode)) {
    console.error(`[bench] mode tidak dikenal: ${argMode}`);
    process.exit(2);
  }
  let payload: Record<string, unknown>;
  if (mode === "scale") {
    const runs = SIZES.map((n) => measureScale(n));
    const big = runs[runs.length - 1];
    payload = {
      sizes: runs,
      values: {
        "project.open.100000.ms": big.parseMs,
        "project.save.100000.ms": big.serializeMs,
        "compute.cold.100000.ms": big.computeCold.p50Ms ?? big.computeCold.meanMs,
        "edit.single.100000.ms": big.editSingleMs,
        "edit.multi.100000.ms": big.editMultiMs,
      } as Record<string, number | null>,
    };
  } else if (mode === "multi") payload = measureMulti();
  else if (mode === "export") payload = measureExport();
  else if (mode === "table") payload = measureTable();
  else payload = measureMicro();

  const out = { schema: 1, task: "BENCH0", mode, env: envMeta(), ...payload };
  const text = JSON.stringify(out, null, 2);
  if (jsonPath) writeFileSync(jsonPath, text, "utf8");

  const values = (payload.values ?? {}) as Record<string, number | null>;
  const ringkas = Object.entries(values)
    .map(([k, v]) => `${k}=${v === null ? "TIDAK TERSEDIA" : v.toFixed(3)}`)
    .join(" ");
  console.log(`[bench:${mode}] ${ringkas || "(tanpa nilai ringkas)"}`);
  if (!jsonPath) console.log(text);
}

main();
