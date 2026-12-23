// QA agen 5 (P0.3): performa terukur — 100 pencarian hangat p95 ≤300 ms;
// pratinjau tempel 100 baris ≤2 detik (TUGAS P0.3). Angka dicetak ke output tes
// dan diringkas ke koordinasi/qa/perf-p03.json oleh tools/qa/perf-report.mjs bila dijalankan.
// Pengukuran di proses Node yang sama memakai fungsi produksi yang sama dengan picker/pratinjau.
import test from "node:test";
import assert from "node:assert/strict";
import { analyzePaste } from "../../src/panels/gridIO";
import { AHSP_LIST } from "../../src/data/master";
import { ahspCalc, compute, ohpPct, projectAhsp } from "../../src/domain/compute";
import { makeBenchProject } from "../../src/state/project";
import type { Project } from "../../src/domain/types";

const p95 = (ts: number[]) => [...ts].sort((a, b) => a - b)[Math.min(ts.length - 1, Math.ceil(ts.length * 0.95) - 1)];

test("QA-P1 100 pencarian hangat: p95 ≤300 ms, hasil maks 8", () => {
  const p = { customAhsp: Array.from({ length: 2000 }, (_, i) => ({ code: `SYN-BENCH-${i}`, name: `Bench ${i}`, unit: "m2", comps: [] })) } as unknown as Project;
  const search = (q: string) => projectAhsp(p)
    .filter((a) => !q || a.code.toLowerCase().includes(q) || a.name.toLowerCase().includes(q))
    .slice(0, 8);
  for (let i = 0; i < 5; i++) search("bench-1"); // hangat / JIT
  const ts: number[] = [];
  for (let i = 0; i < 100; i++) {
    const t0 = performance.now();
    const hits = search(`bench-${i % 97}`);
    ts.push(performance.now() - t0);
    assert.ok(hits.length <= 8);
  }
  const v = p95(ts);
  console.log(`[qa-perf] search100 katalog=${AHSP_LIST.length + 2000} p95=${v.toFixed(2)}ms max=${Math.max(...ts).toFixed(2)}ms`);
  assert.ok(v <= 300, `p95 ${v.toFixed(1)}ms melebihi 300ms`);
});

test("QA-P2 pratinjau tempel 100 baris ≤2 detik (analyze + subtotal per baris)", () => {
  const code = AHSP_LIST[0].code;
  const tsv = Array.from({ length: 100 }, (_, i) =>
    i % 2 ? `Pekerjaan QA ${i}\t${AHSP_LIST[0].unit}\t${i + 1}\t\t${code}` : `Pekerjaan QA ${i}\tm2\t${i + 1}\tRp10.000`).join("\n");
  const p = makeBenchProject(1);
  const t0 = performance.now();
  const a = analyzePaste(tsv);
  // tiruan setia PasteReview.rowSubtotal: harga langsung atau ahspCalc
  let total = 0;
  for (const r of a.rows) {
    let pr = r.price;
    if (pr === null && r.ahsp) pr = ahspCalc(r.ahsp, ohpPct(p), p.priceOv ?? {}, p)?.total ?? null;
    total += (r.vol ?? 0) * (pr ?? 0);
  }
  const ms = performance.now() - t0;
  console.log(`[qa-perf] paste100rows=${ms.toFixed(2)}ms ok=${a.nOk} totalPratinjau=${Math.round(total)}`);
  assert.equal(a.rows.length, 100);
  assert.equal(a.nOk, 100);
  assert.ok(ms <= 2000, `pratinjau 100 baris ${ms.toFixed(0)}ms melebihi 2000ms`);
});

test("QA-P3 hitung ulang 100 pekerjaan ≤2 detik (objek baru, tanpa cache WeakMap)", () => {
  const p = makeBenchProject(100);
  const fresh = JSON.parse(JSON.stringify(p)) as Project;
  const t0 = performance.now();
  const c = compute(fresh);
  const ms = performance.now() - t0;
  console.log(`[qa-perf] compute100items=${ms.toFixed(2)}ms rows=${c.rows.length}`);
  assert.ok(ms <= 2000, `compute 100 pekerjaan ${ms.toFixed(0)}ms melebihi 2000ms`);
});
