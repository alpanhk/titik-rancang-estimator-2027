// Data analisis yang ikut tersimpan di berkas proyek, beserta pembaca ketatnya. Isi rusak dibuang, tidak pernah dipercaya mentah.
import { defaultRisk, type EscalationSettings, type KindPct, type RiskSettings } from "./analysis";
import type { Bid } from "./bids";
import { COST_KINDS } from "./costMatrix";

export interface ProjectAnalysis {
  /** TKDN (%) per ID sumber daya. */
  tkdn?: Record<string, number>;
  adj?: KindPct;
  risk?: RiskSettings;
  escalation?: EscalationSettings;
  bids?: Bid[];
}

type Rec = Record<string, unknown>;
const rec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const N = (v: unknown, d: number, lo = -1e15, hi = 1e15) => (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : d);
const S = (v: unknown) => (typeof v === "string" ? v.slice(0, 400) : "");
const nums = (v: unknown, lo: number, hi: number): Record<string, number> => (rec(v) ? Object.fromEntries(Object.entries(v).filter(([k, x]) => k && typeof x === "number" && Number.isFinite(x) && x >= lo && x <= hi)) as Record<string, number> : {});

export function readAnalysis(raw: unknown): ProjectAnalysis | undefined {
  if (!rec(raw)) return undefined;
  const out: ProjectAnalysis = {};
  if (rec(raw.tkdn)) out.tkdn = nums(raw.tkdn, 0, 100);
  if (rec(raw.adj)) { const a = raw.adj; out.adj = Object.fromEntries(COST_KINDS.map((k) => [k, N(a[k], 0, -90, 300)])) as KindPct; }
  if (rec(raw.risk)) {
    const r = raw.risk, d = defaultRisk(), range = (v: unknown, f: { lo: number; hi: number }) => (rec(v) ? { lo: N(v.lo, f.lo, -90, 0), hi: N(v.hi, f.hi, 0, 300) } : f), pr = rec(r.price) ? r.price : {};
    out.risk = {
      price: Object.fromEntries(COST_KINDS.map((k) => [k, range(pr[k], d.price[k])])) as RiskSettings["price"], volume: range(r.volume, d.volume), corr: N(r.corr, d.corr, 0, 1),
      iterations: Math.round(N(r.iterations, d.iterations, 100, 20000)), seed: Math.round(N(r.seed, d.seed, 0, 4294967295)),
      events: Array.isArray(r.events) ? r.events.filter(rec).slice(0, 100).map((e, i) => ({ id: S(e.id) || `E${i}`, name: S(e.name), prob: N(e.prob, 0, 0, 100), min: N(e.min, 0), mode: N(e.mode, 0), max: N(e.max, 0) })) : [],
    };
  }
  if (rec(raw.escalation) && Array.isArray(raw.escalation.comps)) {
    const e = raw.escalation;
    out.escalation = { a: N(e.a, 0.15, 0, 1), startMonth: Math.round(N(e.startMonth, 13, 1, 240)), comps: (e.comps as unknown[]).filter(rec).slice(0, 30).map((c, i) => ({ id: S(c.id) || `K${i}`, name: S(c.name), coef: N(c.coef, 0, 0, 1), base: N(c.base, 100, 0), now: N(c.now, 100, 0) })) };
  }
  if (Array.isArray(raw.bids)) out.bids = raw.bids.filter(rec).slice(0, 30).filter((b) => S(b.id)).map((b) => ({ id: S(b.id), name: S(b.name) || "Peserta", importedAt: S(b.importedAt), prices: nums(b.prices, 0, 1e15), stated: nums(b.stated, -1e18, 1e18) }));
  return out;
}
