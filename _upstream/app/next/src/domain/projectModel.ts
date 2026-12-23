// SATU SUMBER ANGKA lintas gedung untuk layar, PDF, dan Excel.
// Harga & jumlah mengikuti mesin kanonis (totalsOf) yang juga dipakai status bar RAB: markup proyek dialokasikan
// sekali per baris, sehingga jumlah baris = subtotal resmi. Tidak ada rumus total kedua di panel mana pun.
import { activities, compute, type Computed, type Row } from "./compute";
import { listSheets, type MultiNode } from "./multiO";
import { allocationFactor, totalsOf } from "./multiO6model";
import type { Project } from "./types";

export interface ModelRow { row: Row; qty: number; price: number; total: number; direct: number }
export interface SheetModel {
  sheetId: string; name: string; buildingId: string; buildingName: string; project: Project; c: Computed;
  rows: ModelRow[]; byId: Map<string, ModelRow>; total: number; direct: number; nonPpn: number; canonical: boolean;
}
export interface ProjectTotals { subtotal: number; direct: number; nonPpn: number; dpp: number; ppnRate: number; ppn: number; total: number; rounded: number; roundUnit: number }

const memo = new WeakMap<Project, SheetModel[]>();
const sheetMemo = new WeakMap<Project, Omit<SheetModel, "sheetId" | "name" | "buildingId" | "buildingName">>();

function modelOfSheet(project: Project) {
  const hit = sheetMemo.get(project);
  if (hit) return hit;
  const c = compute(project);
  const t = totalsOf(project);
  const f = t ? allocationFactor(t) : 1;
  const byId = new Map<string, ModelRow>();
  const rows = c.rows.map((row): ModelRow => {
    const cr = row.type === "item" ? t?.byId.get(row.id) : undefined;
    const m: ModelRow = row.type === "group"
      ? { row, qty: 0, price: 0, total: 0, direct: 0 }
      : cr
        ? { row, qty: cr.qty, price: cr.hsp * f, total: cr.amount * f, direct: cr.amount }
        : { row, qty: row.volume, price: row.price, total: row.total, direct: row.totalDirect };
    byId.set(row.id, m);
    return m;
  });
  let total = 0, direct = 0, nonPpn = 0;
  for (const m of rows) {
    if (m.row.type !== "item") continue;
    total += m.total; direct += m.direct;
    if ((m.row.item.source ?? "").includes("[NONPPN]")) nonPpn += m.total;
    for (let g = m.row.parent; g; g = byId.get(g)?.row.parent ?? null) { const gm = byId.get(g); if (gm) { gm.total += m.total; gm.direct += m.direct; } }
  }
  const out = { project, c, rows, byId, total, direct, nonPpn, canonical: !!t };
  sheetMemo.set(project, out);
  return out;
}

export function buildingOf(nodes: Map<string, MultiNode>, id: string): MultiNode | undefined {
  let cur = nodes.get(id);
  for (let i = 0; cur && i < 64; i++) { if (cur.kind === "gedung") return cur; cur = cur.parentId ? nodes.get(cur.parentId) : undefined; }
  return undefined;
}

export function sheetModels(p: Project): SheetModel[] {
  const hit = memo.get(p);
  if (hit) return hit;
  let out: SheetModel[];
  if (!p.multiRab) out = [{ ...modelOfSheet(p), sheetId: p.id, name: p.info.name, buildingId: p.id, buildingName: p.info.name }];
  else {
    const nodes = new Map(p.multiRab.nodes.map((n) => [n.id, n]));
    out = listSheets(p).map((s) => {
      const b = buildingOf(nodes, s.node.id);
      return { ...modelOfSheet(s.project), sheetId: s.node.id, name: s.node.name, buildingId: b?.id ?? s.node.id, buildingName: b?.name ?? s.node.name };
    });
  }
  memo.set(p, out);
  return out;
}

export function totalsFor(p: Project, sheets: readonly SheetModel[] = sheetModels(p)): ProjectTotals {
  const sum = (f: (s: SheetModel) => number) => sheets.reduce((a, s) => a + f(s), 0);
  const subtotal = sum((s) => s.total), nonPpn = sum((s) => s.nonPpn), dpp = Math.max(0, subtotal - nonPpn);
  const ppnRate = p.info.ppn ?? 11, ppn = (dpp * ppnRate) / 100, total = subtotal + ppn;
  const roundUnit = p.info.rounding && p.info.rounding > 0 ? p.info.rounding : 1000;
  const rounded = (p.info.roundDown !== false ? Math.floor(total / roundUnit + 1e-9) : Math.round(total / roundUnit)) * roundUnit;
  return { subtotal, direct: sum((s) => s.direct), nonPpn, dpp, ppnRate, ppn, total, rounded, roundUnit };
}

// ---------- Jadwal gabungan ----------
export interface SchedRow {
  key: string; sheetId: string; sheetName: string; buildingId: string; buildingName: string; activityId: string; no: string; name: string;
  /** Minggu mulai 0-based pada garis waktu proyek; null = belum dijadwalkan (tidak pernah dikarang). */
  start: number | null; dur: number;
  /** Geseran kalender sheet terhadap awal proyek (minggu). */
  offset: number; value: number; direct: number; weight: number; prog: number;
}
export interface ProjectSchedule {
  rows: SchedRow[]; horizon: number; total: number; scheduled: number; unscheduled: number;
  weekly: number[]; cumulative: number[]; progress: number; week: number; planNow: number; startDate: string | null;
}
export interface ScheduleFilter { buildingId?: string; sheetId?: string; sheetIds?: readonly string[] }
export const MAX_WEEKS = 520;
const DAY = 86_400_000;
const parseDay = (s?: string) => { if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null; const t = Date.parse(`${s}T00:00:00Z`); return Number.isFinite(t) ? t : null; };

/** Porsi [0..1] kegiatan yang jatuh pada minggu w (0-based). */
export const weekShare = (start: number, dur: number, w: number) => dur > 0 ? Math.max(0, Math.min(w + 1, start + dur) - Math.max(w, start)) / dur : 0;

export function projectSchedule(p: Project, filter: ScheduleFilter = {}): ProjectSchedule {
  const all = sheetModels(p);
  const starts = all.map((s) => parseDay(s.project.schedule?.calendar?.startDate)).filter((x): x is number => x !== null);
  const anchor = starts.length ? Math.min(...starts) : null;
  const sheets = all.filter((s) => (!filter.buildingId || s.buildingId === filter.buildingId) && (!filter.sheetId || s.sheetId === filter.sheetId) && (!filter.sheetIds || filter.sheetIds.includes(s.sheetId)));
  const total = sheets.reduce((a, s) => a + s.total, 0);
  const rows: SchedRow[] = [];
  let week = 0;
  for (const s of sheets) {
    const day = parseDay(s.project.schedule?.calendar?.startDate);
    const offset = anchor !== null && day !== null ? (day - anchor) / DAY / 7 : 0;
    week = Math.max(week, (s.project.info.minggu || 0) + offset);
    const base = { sheetId: s.sheetId, sheetName: s.name, buildingId: s.buildingId, buildingName: s.buildingName, offset };
    const push = (id: string, no: string, name: string, start: number | null, dur: number, value: number, direct: number, prog: number) =>
      rows.push({ ...base, key: `${s.sheetId}::${id}`, activityId: id, no, name, start, dur, value, direct, prog, weight: total > 0 ? (value / total) * 100 : 0 });
    const leaves = new Map(activities(s.project, s.project.info.minggu).filter((a) => !a.summary).map((a) => [a.id, a]));
    // Bab yang tidak punya kegiatan di dirinya maupun turunannya ditampilkan sebagai "belum dijadwalkan".
    const covered = new Set<string>();
    for (const id of leaves.keys()) for (let g: string | null = id; g; g = s.byId.get(g)?.row.parent ?? null) covered.add(g);
    for (const m of s.rows) {
      const a = leaves.get(m.row.id);
      if (a) { const ok = Number.isFinite(a.start) && a.start >= 0 && a.end > a.start; push(a.id, m.row.no, m.row.name, ok ? a.start + offset : null, ok ? a.end - a.start : 0, m.total, m.direct, a.prog); continue; }
      const par = m.row.parent;
      if (!covered.has(m.row.id) && m.total !== 0 && (par === null || (covered.has(par) && !leaves.has(par) && !hasLeafAncestor(s, par, leaves)))) push(m.row.id, m.row.no, m.row.name, null, 0, m.total, m.direct, 0);
    }
  }
  const ends = rows.filter((r) => r.start !== null).map((r) => r.start! + r.dur);
  const horizon = Math.min(MAX_WEEKS, Math.max(1, Math.ceil(Math.max(0, ...ends, ...sheets.map((s) => s.project.info.durasi || 0)))));
  const weekly = new Array<number>(horizon).fill(0);
  for (const r of rows) if (r.start !== null) for (let w = Math.floor(r.start); w < Math.min(horizon, Math.ceil(r.start + r.dur)); w++) weekly[w] += r.weight * weekShare(r.start, r.dur, w);
  let acc = 0;
  const cumulative = weekly.map((x) => (acc += x));
  const scheduled = rows.reduce((a, r) => a + (r.start === null ? 0 : r.value), 0);
  week = Math.max(0, Math.min(horizon, week));
  const fl = Math.floor(week);
  const planNow = (fl > 0 ? cumulative[fl - 1] : 0) + (fl < horizon ? weekly[fl] * (week - fl) : 0);
  return { rows, horizon, total, scheduled, unscheduled: Math.max(0, total - scheduled), weekly, cumulative, week, planNow, progress: rows.reduce((a, r) => a + (r.weight * r.prog) / 100, 0), startDate: anchor === null ? null : new Date(anchor).toISOString().slice(0, 10) };
}
function hasLeafAncestor(s: SheetModel, id: string, leaves: Map<string, unknown>): boolean {
  for (let g: string | null = id; g; g = s.byId.get(g)?.row.parent ?? null) if (leaves.has(g)) return true;
  return false;
}

/** Ubah jadwal satu kegiatan di sheet mana pun; start pada garis waktu proyek. */
export function withActivitySchedule(p: Project, row: Pick<SchedRow, "sheetId" | "activityId" | "offset">, start: number, dur: number): Project {
  const local = Math.max(0, start - row.offset);
  const patch = (q: Project): Project => ({ ...q, sched: { ...q.sched, [row.activityId]: { start: local, dur } }, info: { ...q.info, durasi: Math.max(q.info.durasi, Math.ceil(local + dur)) } });
  if (!p.multiRab || p.multiRab.activeId === row.sheetId) return patch(p);
  const s = p.multiRab.sheets[row.sheetId];
  return s ? { ...p, multiRab: { ...p.multiRab, sheets: { ...p.multiRab.sheets, [row.sheetId]: patch(s) } } } : p;
}

// ---------- Arus kas (di luar PPN) ----------
export const TERM_WEEKS = 4;
export interface CashRow { week: number; cumPct: number; cashIn: number; cashOut: number; net: number; balance: number; /** minggu termin sebelumnya (0 = belum ada); null = bukan minggu termin */ prevTerm: number | null }
export const cashPolicy = (p: Project) => ({ downPct: p.commercial?.downPaymentPct ?? 20, retentionPct: p.commercial?.retentionPct ?? 5 });
export function projectCashFlow(p: Project, sch: ProjectSchedule = projectSchedule(p)): CashRow[] {
  const { downPct, retentionPct } = cashPolicy(p);
  const direct = sch.rows.reduce((a, r) => a + r.direct, 0);
  let bal = 0, last = 0;
  return sch.weekly.map((w, i) => {
    const wk = i + 1, term = wk % TERM_WEEKS === 0 || wk === sch.horizon;
    const prevTerm = term ? last : null;
    let cashIn = wk === 1 ? (sch.total * downPct) / 100 : 0;
    if (term) { cashIn += (sch.total * (sch.cumulative[i] - (last ? sch.cumulative[last - 1] : 0)) * (1 - (downPct + retentionPct) / 100)) / 100; last = wk; }
    const cashOut = (direct * w) / 100;
    bal += cashIn - cashOut;
    return { week: wk, cumPct: sch.cumulative[i], cashIn, cashOut, net: cashIn - cashOut, balance: bal, prevTerm };
  });
}

/** Komponen biaya SMKK/K3. "K3" saja tidak cukup: "Kolom K3" adalah tipe struktur, bukan keselamatan. */
export const isSmkkRow = (r: Pick<Row, "name" | "ahsp">) =>
  r.ahsp.startsWith("SMKK") || /\bsmkk\b|keselamatan|\bapd\b|\bp3k\b|safety induction|\b(biaya|petugas|personel|rambu|ahli(\s+muda)?)\b.*\bk3\b/i.test(r.name);
