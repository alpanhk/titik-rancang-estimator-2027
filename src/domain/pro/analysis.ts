// Analisis biaya: simulasi harga, risiko Monte Carlo (P50/P80/P90), TKDN, dan penyesuaian harga (eskalasi).
// Murni & deterministik: masukan sama + benih sama = hasil sama, sehingga dapat diaudit ulang.
import { resourceCosts, type CostKind, type CostMatrix, type ResourceCost } from "./costMatrix";
import type { ProjectSchedule } from "@/domain/projectModel";

/* ---------- Simulasi harga ---------- */
export type KindPct = Record<CostKind, number>;
export const ZERO_PCT: KindPct = { upah: 0, bahan: 0, alat: 0, langsung: 0 };

/** Total akhir (termasuk PPN, sebelum pembulatan) bila harga tiap jenis berubah sekian persen. */
export function simulatePrice(m: CostMatrix, adj: KindPct): { base: number; total: number; delta: number; byKind: KindPct } {
  const byKind: KindPct = { ...ZERO_PCT };
  for (const l of m.lines) for (const x of l.parts) byKind[x.kind] += (x.gross * m.taxFactor(l) * adj[x.kind]) / 100;
  const delta = byKind.upah + byKind.bahan + byKind.alat + byKind.langsung;
  return { base: m.totals.total, total: m.totals.total + delta, delta, byKind };
}

/* ---------- Risiko ---------- */
export interface RiskRange { lo: number; hi: number }
export interface RiskEvent { id: string; name: string; /** Peluang terjadi (%) */ prob: number; min: number; mode: number; max: number }
export interface RiskSettings {
  price: Record<CostKind, RiskRange>;
  volume: RiskRange;
  /** Korelasi kenaikan harga antar sumber daya, 0–1. */
  corr: number;
  iterations: number;
  seed: number;
  events: RiskEvent[];
}
export const defaultRisk = (): RiskSettings => ({
  price: { upah: { lo: -3, hi: 8 }, bahan: { lo: -5, hi: 15 }, alat: { lo: -5, hi: 12 }, langsung: { lo: -10, hi: 20 } },
  volume: { lo: -5, hi: 10 }, corr: 0.3, iterations: 5000, seed: 2027, events: [],
});
export interface RiskDriver { name: string; kind: string; /** Bagian ragam total (%) */ share: number }
export interface RiskResult {
  base: number; mean: number; sd: number; p10: number; p50: number; p80: number; p90: number; min: number; max: number;
  /** Peluang (%) biaya melampaui RAB. */ overrun: number;
  sorted: Float64Array; drivers: RiskDriver[];
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** CDF normal baku (Zelen & Severo; galat < 7,5e-8). */
function phi(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp((-z * z) / 2);
  const q = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - q : q;
}
/** Invers sebaran segitiga. */
export function triInv(u: number, a: number, c: number, b: number): number {
  if (!(b > a)) return a;
  const f = (c - a) / (b - a);
  return u < f ? a + Math.sqrt(u * (b - a) * (c - a)) : b - Math.sqrt((1 - u) * (b - a) * (b - c));
}
export const percentile = (sorted: ArrayLike<number>, p: number): number => {
  if (!sorted.length) return 0;
  const x = (Math.min(100, Math.max(0, p)) / 100) * (sorted.length - 1), i = Math.floor(x);
  return i + 1 < sorted.length ? sorted[i] + (sorted[i + 1] - sorted[i]) * (x - i) : sorted[i];
};

export function riskProblems(s: RiskSettings): string[] {
  const out: string[] = [];
  const chk = (n: string, r: RiskRange) => { if (!(r.lo <= 0 && r.lo >= -90 && r.hi >= 0 && r.hi <= 300)) out.push(`Rentang ${n}: turun −90…0% dan naik 0…300%`); };
  for (const [k, r] of Object.entries(s.price)) chk(`harga ${k}`, r);
  chk("volume", s.volume);
  if (!(s.corr >= 0 && s.corr <= 1)) out.push("Korelasi harus 0–1");
  if (!(Number.isInteger(s.iterations) && s.iterations >= 100 && s.iterations <= 20000)) out.push("Iterasi harus 100–20.000");
  for (const e of s.events) {
    if (!(e.prob >= 0 && e.prob <= 100)) out.push(`Peluang "${e.name}" harus 0–100%`);
    if (!(e.min <= e.mode && e.mode <= e.max)) out.push(`Dampak "${e.name}" harus minimum ≤ mungkin ≤ maksimum`);
  }
  return out;
}

export function simulateRisk(m: CostMatrix, s: RiskSettings): RiskResult {
  const res = resourceCosts(m).filter((r) => r.gross !== 0);
  const idx = new Map(res.map((r, i) => [r.id, i]));
  const nR = res.length, lines = m.lines.filter((l) => l.parts.length), nL = lines.length;
  const start = new Int32Array(nL + 1), base = new Float64Array(nL);
  const col: number[] = [], val: number[] = [];
  lines.forEach((l, i) => {
    const tf = m.taxFactor(l);
    for (const x of l.parts) { col.push(idx.get(x.id)!); val.push(x.gross * tf); base[i] += x.gross * tf; }
    start[i + 1] = col.length;
  });
  const cols = Int32Array.from(col), vals = Float64Array.from(val);
  const rnd = mulberry32(s.seed);
  let spare: number | null = null;
  const gauss = () => {
    if (spare !== null) { const v = spare; spare = null; return v; }
    const r = Math.sqrt(-2 * Math.log(1 - rnd())), a = 2 * Math.PI * rnd();
    spare = r * Math.sin(a);
    return r * Math.cos(a);
  };
  const n = s.iterations, nE = s.events.length, nD = nR + 1 + nE;
  const cw = Math.sqrt(s.corr), iw = Math.sqrt(1 - s.corr);
  const f = new Float64Array(nR), d = new Float64Array(nD), sd1 = new Float64Array(nD), sdt = new Float64Array(nD);
  const out = new Float64Array(n);
  let sT = 0, sTT = 0;
  const base0 = m.totals.total;
  for (let k = 0; k < n; k++) {
    const common = gauss();
    for (let r = 0; r < nR; r++) {
      const g = s.price[res[r].kind];
      f[r] = triInv(phi(cw * common + iw * gauss()), g.lo, 0, g.hi) / 100;
      d[r] = res[r].taxed * f[r];
    }
    let t = 0, dv = 0;
    for (let i = 0; i < nL; i++) {
      const v = triInv(rnd(), s.volume.lo, 0, s.volume.hi) / 100;
      let c = 0;
      for (let j = start[i]; j < start[i + 1]; j++) c += vals[j] * (1 + f[cols[j]]);
      t += c * (1 + v) - base[i];
      dv += base[i] * v;
    }
    d[nR] = dv;
    for (let e = 0; e < nE; e++) {
      const ev = s.events[e], hit = rnd() * 100 < ev.prob, u = rnd();
      d[nR + 1 + e] = hit ? triInv(u, ev.min, ev.mode, ev.max) : 0;
      t += d[nR + 1 + e];
    }
    // Statistik memakai selisih terhadap RAB agar presisi terjaga pada nilai puluhan miliar.
    sT += t; sTT += t * t;
    for (let x = 0; x < nD; x++) { sd1[x] += d[x]; sdt[x] += d[x] * t; }
    out[k] = base0 + t;
  }
  const mean = sT / n, varT = Math.max(0, sTT / n - mean * mean);
  const share = (x: number) => (varT > 0 ? ((sdt[x] / n - (sd1[x] / n) * mean) / varT) * 100 : 0);
  const drivers: RiskDriver[] = [
    ...res.map((r, i) => ({ name: r.name, kind: `Harga ${r.kind}`, share: share(i) })),
    { name: "Ketidakpastian volume", kind: "Volume", share: share(nR) },
    ...s.events.map((e, i) => ({ name: e.name || "Kejadian", kind: "Kejadian", share: share(nR + 1 + i) })),
  ].filter((x) => x.share > 0.05).sort((a, b) => b.share - a.share);
  let over = 0;
  for (let i = 0; i < n; i++) if (out[i] > base0 + 0.5) over++;
  out.sort();
  return {
    base: base0, mean: base0 + mean, sd: Math.sqrt(varT), p10: percentile(out, 10), p50: percentile(out, 50), p80: percentile(out, 80), p90: percentile(out, 90),
    min: out[0], max: out[n - 1], overrun: (over / n) * 100, sorted: out, drivers,
  };
}

/* ---------- TKDN ---------- */
export interface TkdnRow { r: ResourceCost; /** null = belum diisi */ pct: number | null; assumed: boolean; kdn: number }
export interface TkdnResult { rows: TkdnRow[]; total: number; /** TKDN bila yang belum diisi dianggap 0%. */ low: number; /** TKDN bila yang belum diisi dianggap 100%. */ high: number; /** Persen nilai yang sudah punya data. */ coverage: number }

/** TKDN gabungan = Σ(biaya langsung × TKDN komponen) / Σ biaya langsung. Upah dianggap 100% (tenaga kerja WNI) kecuali diubah. */
export function tkdn(m: CostMatrix, map: Record<string, number>): TkdnResult {
  let total = 0, known = 0, kdn = 0;
  const rows = resourceCosts(m).map((r): TkdnRow => {
    const set = map[r.id], assumed = set === undefined && r.kind === "upah";
    const pct = set ?? (assumed ? 100 : null);
    total += r.direct;
    const k = pct === null ? 0 : (r.direct * pct) / 100;
    if (pct !== null) { known += r.direct; kdn += k; }
    return { r, pct, assumed, kdn: k };
  });
  const q = (x: number) => (total > 0 ? (x / total) * 100 : 0);
  return { rows, total, low: q(kdn), high: q(kdn + total - known), coverage: q(known) };
}

/* ---------- Penyesuaian harga (eskalasi) ---------- */
export interface EscalationComponent { id: string; name: string; coef: number; base: number; now: number }
export interface EscalationSettings { a: number; startMonth: number; comps: EscalationComponent[] }
export const WEEKS_PER_MONTH = 365.25 / 12 / 7;

/** Bobot awal komponen diturunkan dari susunan biaya proyek sendiri, dijumlahkan menjadi 1 − a. */
export function defaultEscalation(m: CostMatrix, a = 0.15): EscalationSettings {
  const sum: Record<string, number> = { upah: 0, bahan: 0, alat: 0 };
  for (const r of resourceCosts(m)) if (r.kind !== "langsung") sum[r.kind] += r.direct;
  const t = sum.upah + sum.bahan + sum.alat;
  const w = (k: string) => (t > 0 ? Math.round(((1 - a) * sum[k] * 10000) / t) / 10000 : 0);
  const upah = w("upah"), alat = w("alat");
  return { a, startMonth: 13, comps: [
    { id: "upah", name: "Tenaga kerja", coef: upah, base: 100, now: 100 },
    { id: "bahan", name: "Bahan", coef: Math.round((1 - a - upah - alat) * 10000) / 10000, base: 100, now: 100 },
    { id: "alat", name: "Peralatan", coef: alat, base: 100, now: 100 },
  ] };
}
export interface EscalationResult { coefSum: number; valid: boolean; factor: number; months: number; eligible: boolean; affected: number; delta: number; unscheduled: number; perMonth: { month: number; value: number; adj: number }[] }

/** Hn = Ho × (a + Σ bᵢ·Bnᵢ/Boᵢ), hanya untuk pekerjaan terjadwal mulai bulan ke-startMonth (nilai sebelum PPN). */
export function escalation(s: EscalationSettings, sch: ProjectSchedule): EscalationResult {
  const coefSum = s.a + s.comps.reduce((x, c) => x + c.coef, 0);
  const valid = Math.abs(coefSum - 1) < 0.0006 && s.comps.every((c) => c.base > 0 && c.now > 0 && c.coef >= 0) && s.a >= 0;
  const factor = valid ? s.a + s.comps.reduce((x, c) => x + (c.coef * c.now) / c.base, 0) : 1;
  const months = Math.ceil(sch.horizon / WEEKS_PER_MONTH - 1e-9);
  const perMonth = Array.from({ length: months }, (_, i) => ({ month: i + 1, value: 0, adj: 0 }));
  sch.weekly.forEach((pct, w) => { const i = Math.min(months - 1, Math.floor(w / WEEKS_PER_MONTH)); perMonth[i].value += (pct / 100) * sch.total; });
  let affected = 0;
  for (const x of perMonth) if (x.month >= s.startMonth) { x.adj = x.value * (factor - 1); affected += x.value; }
  return { coefSum, valid, factor, months, eligible: sch.horizon / WEEKS_PER_MONTH > 18, affected, delta: affected * (factor - 1), unscheduled: sch.unscheduled, perMonth };
}
