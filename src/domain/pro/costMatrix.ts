// Matriks biaya seluruh proyek: setiap pekerjaan diurai menjadi sumber daya pembentuknya.
// Satu sumber angka untuk Pareto, simulasi harga, risiko, TKDN, eskalasi, evaluasi penawaran, dan banding revisi.
// Nilai baris SELALU memakai sheetModels/totalsFor (total resmi aplikasi); uraian hanya membagi nilai itu.
import { ahspCalc, ohpPct } from "@/domain/compute";
import { sheetModels, totalsFor, type ProjectTotals } from "@/domain/projectModel";
import type { Project } from "@/domain/types";

export type CostKind = "upah" | "bahan" | "alat" | "langsung";
export const COST_KINDS: readonly CostKind[] = ["upah", "bahan", "alat", "langsung"];
export const KIND_LABEL: Record<CostKind, string> = { upah: "Upah", bahan: "Bahan", alat: "Alat", langsung: "Harga langsung" };

export interface CostPart {
  id: string; name: string; kind: CostKind; unit: string;
  /** Kebutuhan kuantitas sumber daya. */
  qty: number;
  /** Biaya langsung (tanpa overhead & profit). */
  direct: number;
  /** Porsi nilai jual (termasuk overhead & profit, sebelum PPN). */
  gross: number;
}
export interface CostLine {
  key: string; sheetId: string; sheetName: string; buildingId: string; buildingName: string; bab: string;
  id: string; no: string; name: string; unit: string; ahsp: string;
  qty: number; price: number; total: number; direct: number; taxable: boolean; parts: CostPart[];
}
export interface CostMatrix { lines: CostLine[]; totals: ProjectTotals; /** Nilai termasuk PPN per rupiah nilai jual. */ taxFactor: (l: CostLine) => number }

export const lineKey = (sheetId: string, itemId: string) => `${sheetId}|${itemId}`;
/** Proyek tunggal memakai nama tetap karena ID proyek berubah saat berkas dibuka/diduplikasi. */
export const SINGLE = "utama";

const memo = new WeakMap<Project, CostMatrix>();

export function costMatrix(p: Project): CostMatrix {
  const hit = memo.get(p);
  if (hit) return hit;
  const lines: CostLine[] = [];
  for (const s of sheetModels(p)) {
    const pc = ohpPct(s.project);
    for (const m of s.rows) {
      if (m.row.type !== "item") continue;
      let top = m.row.parent ? s.byId.get(m.row.parent)?.row : undefined;
      while (top?.parent) top = s.byId.get(top.parent)?.row;
      const key = lineKey(p.multiRab ? s.sheetId : SINGLE, m.row.id);
      const calc = m.row.ahsp ? ahspCalc(m.row.ahsp, pc, s.project.priceOv, s.project) : null;
      const sum = calc ? calc.lines.reduce((a, l) => a + l.amount, 0) : 0;
      const parts: CostPart[] = calc && sum > 0
        ? calc.lines.filter((l) => l.amount !== 0).map((l) => ({
            id: l.r.id, name: l.r.name, kind: l.r.kind, unit: l.r.unit, qty: l.coef * m.qty,
            direct: m.direct * (l.amount / sum), gross: m.total * (l.amount / sum),
          }))
        : m.total !== 0
          ? [{ id: `langsung:${key}`, name: m.row.name, kind: "langsung", unit: m.row.unit, qty: m.qty, direct: m.direct, gross: m.total }]
          : [];
      lines.push({
        key, sheetId: s.sheetId, sheetName: s.name, buildingId: s.buildingId, buildingName: s.buildingName, bab: top?.name ?? "",
        id: m.row.id, no: m.row.path, name: m.row.name, unit: m.row.unit, ahsp: m.row.ahsp,
        qty: m.qty, price: m.price, total: m.total, direct: m.direct, taxable: !(m.row.item.source ?? "").includes("[NONPPN]"), parts,
      });
    }
  }
  const totals = totalsFor(p);
  const out: CostMatrix = { lines, totals, taxFactor: (l) => (l.taxable ? 1 + totals.ppnRate / 100 : 1) };
  memo.set(p, out);
  return out;
}

export interface ResourceCost { id: string; name: string; kind: CostKind; unit: string; qty: number; direct: number; gross: number; /** Nilai termasuk PPN. */ taxed: number; lines: number }

export function resourceCosts(m: CostMatrix): ResourceCost[] {
  const map = new Map<string, ResourceCost>();
  for (const l of m.lines) {
    const tf = m.taxFactor(l);
    for (const x of l.parts) {
      const r = map.get(x.id) ?? { id: x.id, name: x.name, kind: x.kind, unit: x.unit, qty: 0, direct: 0, gross: 0, taxed: 0, lines: 0 };
      r.qty += x.qty; r.direct += x.direct; r.gross += x.gross; r.taxed += x.gross * tf; r.lines += 1;
      map.set(x.id, r);
    }
  }
  return [...map.values()].sort((a, b) => b.gross - a.gross);
}

export type AbcClass = "A" | "B" | "C";
export interface ParetoRow<T> { item: T; value: number; share: number; cum: number; cls: AbcClass }

/** Kelas A = penyusun 80% nilai pertama, B = sampai 95%, C = sisanya. */
export function pareto<T>(items: readonly T[], valueOf: (t: T) => number): ParetoRow<T>[] {
  const list = items.map((item) => ({ item, value: valueOf(item) })).filter((x) => x.value > 0).sort((a, b) => b.value - a.value);
  const total = list.reduce((a, x) => a + x.value, 0);
  let acc = 0;
  return list.map((x) => {
    const before = total > 0 ? (acc / total) * 100 : 0;
    acc += x.value;
    return { ...x, share: (x.value / total) * 100, cum: (acc / total) * 100, cls: before < 80 ? "A" : before < 95 ? "B" : "C" };
  });
}
