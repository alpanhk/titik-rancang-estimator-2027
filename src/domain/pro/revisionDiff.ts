// Banding dua revisi RAB. Selisih tiap pekerjaan diurai menjadi pengaruh volume dan pengaruh harga:
//   Δ = (q₂ − q₁)·h₁  +  (h₂ − h₁)·q₂   — jumlah semua pengaruh selalu tepat sama dengan selisih total.
import type { Project } from "@/domain/types";
import { costMatrix, type CostLine } from "./costMatrix";

export type DiffKind = "baru" | "hapus" | "ubah";
export interface DiffRow { key: string; kind: DiffKind; before: CostLine | null; after: CostLine | null; volume: number; price: number; delta: number; renamed: boolean }
export interface RevisionDiff {
  rows: DiffRow[]; same: number; before: number; after: number; delta: number; added: number; removed: number; volume: number; price: number;
  /** Total akhir termasuk PPN. */ grandBefore: number; grandAfter: number;
}

export function diffRevisions(a: Project, b: Project): RevisionDiff {
  const ma = costMatrix(a), mb = costMatrix(b);
  const left = new Map(ma.lines.map((l) => [l.key, l]));
  const pairs: [CostLine | null, CostLine | null][] = [];
  const loose: CostLine[] = [];
  for (const l of mb.lines) { const o = left.get(l.key); if (o) { left.delete(l.key); pairs.push([o, l]); } else loose.push(l); }
  // ID berbeda (mis. berkas dari proyek salinan): cocokkan lewat gedung + lembar + bab + uraian + satuan.
  const sig = (l: CostLine) => [l.buildingName, l.sheetName, l.bab, l.name, l.unit].join("\u0001").toLowerCase();
  const pool = new Map<string, CostLine[]>();
  for (const l of left.values()) { const k = sig(l); const q = pool.get(k); if (q) q.push(l); else pool.set(k, [l]); }
  for (const l of loose) { const o = pool.get(sig(l))?.shift(); if (o) left.delete(o.key); pairs.push([o ?? null, l]); }
  for (const o of left.values()) pairs.push([o, null]);

  const out: RevisionDiff = { rows: [], same: 0, before: ma.totals.subtotal, after: mb.totals.subtotal, delta: mb.totals.subtotal - ma.totals.subtotal, added: 0, removed: 0, volume: 0, price: 0, grandBefore: ma.totals.total, grandAfter: mb.totals.total };
  for (const [o, n] of pairs) {
    if (o && n) {
      const volume = (n.qty - o.qty) * o.price, price = n.total - o.total - volume, delta = n.total - o.total;
      const renamed = o.name !== n.name || o.unit !== n.unit || o.ahsp !== n.ahsp;
      if (Math.abs(delta) < 0.005 && Math.abs(volume) < 0.005 && !renamed) { out.same++; continue; }
      out.volume += volume; out.price += price;
      out.rows.push({ key: n.key, kind: "ubah", before: o, after: n, volume, price, delta, renamed });
    } else if (n) { out.added += n.total; out.rows.push({ key: n.key, kind: "baru", before: null, after: n, volume: 0, price: 0, delta: n.total, renamed: false }); }
    else if (o) { out.removed -= o.total; out.rows.push({ key: `x:${o.key}`, kind: "hapus", before: o, after: null, volume: 0, price: 0, delta: -o.total, renamed: false }); }
  }
  out.rows.sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta));
  return out;
}
