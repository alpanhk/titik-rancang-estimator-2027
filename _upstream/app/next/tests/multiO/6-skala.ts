// Pengukuran skala O6 (data sintetis; bukan uji kelulusan). Angka dicatat di
// hasil-1.md: waktu & ukuran XLSX/PDF pada dua bentuk beban.
// Jalankan: node tests/run-report-group.mjs tests/multiO/6-skala.ts
import { performance } from "node:perf_hooks";
import type { MultiO6Node, MultiO6Rab } from "@/domain/multiO6model";
import { buildMultiXlsx } from "@/domain/multiO6xlsx";
import { buildMultiPdf } from "@/panels/multiO6pdf";
import type { Project, WorkItem } from "@/domain/types";
import { projectOf } from "./6-fixture";

function items(n: number, prefix: string): WorkItem[] {
  const out: WorkItem[] = [{ id: `${prefix}-G`, level: 0, type: "group", name: "Bab" }];
  for (let i = 0; i < n; i++) out.push({ id: `${prefix}-I${i}`, level: 1, type: "item", name: `Pekerjaan ${i + 1}`, unit: "m3", qty: 2, price: 100000 + i });
  return out;
}

function multiOf(nSheet: number, nItem: number): Project {
  const nodes: MultiO6Node[] = [
    { id: "L0", parentId: null, kind: "lokasi", name: "Lokasi Skala", area: "1801" },
    { id: "G0", parentId: "L0", kind: "gedung", name: "Gedung Skala" },
    ...Array.from({ length: nSheet }, (_, i) => ({ id: `R${i}`, parentId: "G0", kind: "rab" as const, name: `RAB ${i + 1}` })),
  ];
  const sheets: Record<string, Project> = {};
  for (let i = 1; i < nSheet; i++) sheets[`R${i}`] = projectOf(`P-${i}`, `Sheet ${i}`, items(nItem, `S${i}`));
  const multi: MultiO6Rab = { version: 1, activeId: "R0", nodes, sheets };
  return { ...projectOf("P-0", "Sheet 0", items(nItem, "S0")), multiRab: multi };
}

const ukur = <T>(fn: () => T): { ms: number; hasil: T } => {
  const t0 = performance.now();
  const hasil = fn();
  return { ms: Math.round(performance.now() - t0), hasil };
};

const kecil = multiOf(100, 20);
const xs = ukur(() => buildMultiXlsx(kecil, "semua"));
const ps = ukur(() => buildMultiPdf(kecil, "semua"));

const besar = projectOf("P-BESAR", "RAB 10.000 item", items(10000, "BESAR"));
const xb = ukur(() => buildMultiXlsx(besar, "semua"));

console.log(
  JSON.stringify({
    "100 sheet x 20 item": { xlsxMs: xs.ms, xlsxKB: Math.round(xs.hasil.bytes.length / 1024), pdfMs: ps.ms, pdfKB: Math.round(ps.hasil.bytes.length / 1024), pdfPages: ps.hasil.pageCount },
    "1 sheet 10.000 item": { xlsxMs: xb.ms, xlsxKB: Math.round(xb.hasil.bytes.length / 1024) },
  }),
);
