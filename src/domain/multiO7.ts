// O7 MultiKendali — agregasi jadwal, bobot, progres, RAP/biaya dan kurva S
// lintas lokasi/gedung/RAB TANPA menghitung satu sheet dua kali.
//
// Batas pemilikan (ROADMAP O):
// - Pohon MultiRab dibaca lewat listSheets()/areaOf()/lockedO()/validateMulti()
//   milik A1 (domain/multiO.ts) — bukan cermin lokal.
// - Angka kanonis per sheet memakai sheetRekapO() milik A4 (domain/rekapO.ts):
//   dasar = sebelum PPN termasuk markup sekali, ppn = pajak, total = sesudah PPN
//   sebelum pembulatan. Opsi rekapOf tetap ada untuk pemanggil yang ingin
//   memasang kebijakan lain tanpa mengubah modul ini.
// - Bobot/progres fisik memakai nilai RAB baris (row.total) seperti agregasi
//   ringkasan activities(); biaya/EV memakai RAP (row.totalDirect) seperti EVM.
//
// Minggu domain tetap 0-based seperti reportWeekOf(). Garis waktu lintas sheet
// diselaraskan ke KALENDER ABSOLUT: sheet dengan tanggal mulai berbeda digeser
// sebesar selisih harinya (boleh pecahan minggu), bukan dipaksa mulai minggu 0.
import { activities, actualCostAt, clampPct, compute, effectiveProgressMap, reportWeekOf, type Act, type Row, catatanLapangan } from "./compute";
import { scheduleCoverage, type ScheduleCoverage } from "./scheduleCoverage";
import { calendarOf } from "./integration";
import { addDays, dateMs, isIsoDate } from "./harianNotes";
import { areaOf, listSheets, lockedO, validateMulti, type MultiNode, type MultiRab, type SheetO } from "./multiO";
import { rekapO, sheetRekapO } from "./rekapO";
import type { Project } from "./types";

const DAY_MS = 86400000;
const MAX_WEEKS_DEFAULT = 2000;

// ===================== Alias tipe pohon (pemilik sebenarnya: A1) =====================
/** Alias kompatibilitas; tipe pohon sebenarnya ada di domain/multiO.ts (A1). */
export type O7NodeKind = MultiNode["kind"];
export type O7Node = MultiNode;
export type O7MultiRab = MultiRab;
export type O7Project = Project;

export interface O7Rekap {
  dasar: number;
  ppn: number;
  total: number;
}
export interface O7Issue {
  level: "error" | "warn" | "info";
  code: string;
  sheetId?: string;
  message: string;
}
export interface O7Options {
  /** Minggu global 0-based pada garis waktu anchor. Default: minggu laporan terakhir sheet. */
  week?: number;
  /** Kebijakan rekap kanonis per sheet. Default: sheetRekapO() milik A4 (rekapO). */
  rekapOf?: (sheet: Project) => O7Rekap;
  /** Batas horizon kurva (minggu) agar data rusak tidak membengkakkan memori. */
  maxWeeks?: number;
  /** Batasi analisis ke turunan node yang dipilih, tanpa memasukkan sheet aktif di luarnya. */
  rootId?: string;
  /** Batasi ke sheet aktif (proyek akar) saja; dipakai cakupan "RAB aktif" di UI. */
  onlyActive?: boolean;
}

// ===================== Struktur data hasil =====================
export interface O7SheetKendali {
  id: string;
  projectId: string;
  name: string;
  /** Jalur pohon: "Lampung Selatan / Gedung Gedung Simulasi A / Struktur". */
  path: string;
  area: string;
  active: boolean;
  locked: boolean;
  startDate: string | null;
  /** Geseran minggu terhadap anchor (boleh pecahan bila tanggal tidak sepekan). */
  offsetWeeks: number | null;
  reportWeek: number;
  reportDate: string | null;
  duration: number;
  activities: number;
  items: number;
  dasar: number;
  ppn: number;
  total: number;
  rap: number;
  /** Porsi bobot lintas sheet (0..1) dari dasar A4 sheet bertanggal sah. */
  weight: number;
  planPct: number;
  progressPct: number;
  pv: number;
  ev: number;
  ac: number;
  cpi: number | null;
  spi: number | null;
  issues: O7Issue[];
}
export interface O7Point {
  week: number;
  startDate: string;
  endDate: string;
  /** Bobot rencana kumulatif seluruh sheet (%, basis nilai RAB). */
  planPct: number;
  /** Progres aktual kumulatif seluruh sheet (%, basis nilai RAB). */
  progressPct: number;
  /** Biaya rencana kumulatif (RAP). */
  planCost: number;
  /** Nilai hasil progres kumulatif (RAP). */
  earnedCost: number;
  /** Biaya aktual kumulatif (entri aktual + legacy). */
  actualCost: number;
}
export interface O7Totals {
  sheets: number;
  included: number;
  excluded: number;
  dasar: number;
  ppn: number;
  total: number;
  /** RAP seluruh sheet (informasi anggaran, termasuk sheet tanpa tanggal sah). */
  rap: number;
  /** PV/EV/AC hanya sheet bertanggal sah pada minggu terpilih. */
  pv: number;
  ev: number;
  ac: number;
  planPct: number | null;
  progressPct: number | null;
  cpi: number | null;
  spi: number | null;
  cv: number;
  sv: number;
}
export interface O7Kendali {
  week: number;
  defaultWeek: number;
  horizon: number;
  anchorDate: string | null;
  weekStart: string | null;
  weekEnd: string | null;
  sheets: O7SheetKendali[];
  points: O7Point[];
  coverage: (ScheduleCoverage & { sheetId: string; path: string })[];
  totals: O7Totals;
  issues: O7Issue[];
  /** ID sheet yang tidak dapat diletakkan di garis waktu (tanggal mulai tidak sah). */
  excluded: string[];
}
export interface O7ActivityRow {
  sheetId: string;
  /** Identitas kegiatan lintas sheet: `${sheetId}::${itemId}`. */
  key: string;
  itemId: string;
  no: string;
  name: string;
  unit: string;
  start: number;
  end: number;
  startDate: string | null;
  endDate: string | null;
  weight: number;
  weightPct: number;
  rap: number;
  planPct: number;
  progressPct: number;
  ev: number;
  ac: number;
}
export interface O7Detail {
  sheetId: string;
  rows: O7ActivityRow[];
  issues: O7Issue[];
}

/** Identitas kegiatan unik lintas sheet (ID item hanya unik di dalam sheet). */
export const activityKeyO = (sheetId: string, itemId: string): string => `${sheetId}::${itemId}`;

// ===================== Cakupan Kurva S (S-Curve scope) =====================
/** Mode cakupan Kurva S yang ditawarkan UI Dokumen 29 dan Kendali. */
export type ScheduleScopeMode = "aktif" | "gedung-aktif" | "gedung" | "semua";

export interface ScheduleScopeO {
  /** Nilai tersimpan apa adanya (string kosong diperlakukan "aktif"). */
  raw: string;
  mode: ScheduleScopeMode | "tidak-dikenal";
  /** ID node gedung untuk mode gedung; null bila mode lain. */
  buildingId: string | null;
  /** Nama gedung terpilih bila ada. */
  buildingName: string | null;
  /** Batas subtree untuk kendaliO (mode gedung). */
  rootId?: string;
  /** Batasi ke sheet aktif saja (mode "aktif"). */
  onlyActive?: boolean;
  /** Label manusia untuk UI/laporan. */
  label: string;
  /** Alasan cakupan tidak dapat dipakai; pemanggil wajib menahan, bukan memakai cakupan lain diam-diam. */
  error?: string;
}

/**
 * Satu sumber penafsiran cakupan Kurva S untuk UI, Dokumen 29 dan ekspor:
 * "aktif" (RAB aktif), "gedung-aktif" (gedung leluhur sheet aktif),
 * "gedung:<id>" (gedung terpilih), "semua" (seluruh proyek).
 * Nilai tak dikenal TIDAK jatuh ke RAB aktif; hasilnya berisi `error`.
 */
export function resolveScheduleScope(p: Project, scope?: string | null): ScheduleScopeO {
  const raw = String(scope ?? "").trim() || "aktif";
  const m = p.multiRab;
  if (!m) {
    // Proyek tunggal hanya punya satu RAB, sehingga semua cakupan menunjuk isi yang sama.
    const mode: ScheduleScopeMode | "tidak-dikenal" =
      raw === "semua" ? "semua" : raw === "aktif" ? "aktif" : raw === "gedung-aktif" ? "gedung-aktif" : raw.startsWith("gedung:") ? "gedung" : "tidak-dikenal";
    if (mode === "tidak-dikenal")
      return { raw, mode, buildingId: null, buildingName: null, label: raw, error: `Cakupan jadwal "${raw}" tidak dikenal. Pilih RAB aktif, Gedung aktif, gedung terpilih, atau Seluruh proyek.` };
    return { raw, mode, buildingId: null, buildingName: null, label: "RAB aktif (proyek tunggal)" };
  }
  const nodes = new Map<string, O7Node>(m.nodes.map((n) => [n.id, n]));
  if (raw === "semua") return { raw, mode: "semua", buildingId: null, buildingName: null, label: "Seluruh proyek" };
  if (raw === "aktif") return { raw, mode: "aktif", buildingId: null, buildingName: null, onlyActive: true, label: "RAB aktif" };
  let building: O7Node | undefined;
  if (raw === "gedung-aktif") {
    const seen = new Set<string>();
    let cur = nodes.get(m.activeId);
    while (cur && !seen.has(cur.id)) {
      if (cur.kind === "gedung") { building = cur; break; }
      seen.add(cur.id);
      cur = cur.parentId ? nodes.get(cur.parentId) : undefined;
    }
    if (!building)
      return { raw, mode: "gedung-aktif", buildingId: null, buildingName: null, label: "Gedung aktif", error: "Gedung untuk cakupan Kurva S tidak ditemukan pada leluhur sheet aktif. Pilih gedung secara eksplisit." };
  } else if (raw.startsWith("gedung:")) {
    const id = raw.slice("gedung:".length).trim();
    const n = id ? nodes.get(id) : undefined;
    if (!n)
      return { raw, mode: "gedung", buildingId: id || null, buildingName: null, label: "Gedung terpilih", error: `Gedung untuk cakupan Kurva S tidak ditemukan (id "${id}"). Pilih kembali cakupan laporan.` };
    if (n.kind !== "gedung")
      return { raw, mode: "gedung", buildingId: n.id, buildingName: n.name, label: `Node: ${n.name}`, error: `Node "${n.name}" bukan gedung; cakupan Kurva S memerlukan node gedung.` };
    building = n;
  } else {
    return { raw, mode: "tidak-dikenal", buildingId: null, buildingName: null, label: raw, error: `Cakupan jadwal "${raw}" tidak dikenal. Pilih RAB aktif, Gedung aktif, gedung terpilih, atau Seluruh proyek.` };
  }
  return {
    raw,
    mode: raw === "gedung-aktif" ? "gedung-aktif" : "gedung",
    buildingId: building.id,
    buildingName: building.name,
    rootId: building.id,
    label: `${raw === "gedung-aktif" ? "Gedung aktif" : "Gedung"}: ${building.name}`,
  };
}

// ===================== Indeks kurva rencana (piecewise linear) =====================
interface PlanIndex {
  xs: number[];
  vals: number[];
  slopes: number[];
  total: number;
}

/**
 * Kurva rencana kumulatif dari aktivitas terjadwal, bobot `weightOf(row)`.
 * Antar titik patah fungsi linear, sehingga kueri minggu pecahan tetap TEPAT
 * (bukan interpolasi kasar): nilai = val + slope × (x − xTitik).
 */
function buildPlanIndex(leaves: Act[], weightOf: (r: Row) => number): PlanIndex {
  const events: { x: number; d: number }[] = [];
  let total = 0;
  for (const a of leaves) {
    const w = weightOf(a.row);
    if (!(typeof w === "number" && isFinite(w) && w > 0)) continue;
    total += w;
    const s = a.start;
    const d = Math.max(1, a.end - a.start); // sama dengan sCurve/activities()
    const e = s + d;
    events.push({ x: s, d: w / d }, { x: e, d: -w / d });
  }
  events.sort((a, b) => a.x - b.x);
  const xs: number[] = [];
  const vals: number[] = [];
  const slopes: number[] = [];
  let val = 0;
  let slope = 0;
  let i = 0;
  while (i < events.length) {
    const x = events[i].x;
    // Nilai tepat di titik patah memakai segmen sebelumnya (fungsi kontinu).
    const at = val + slope * (x - (xs.length ? xs[xs.length - 1] : x));
    xs.push(x);
    vals.push(at);
    let d = 0;
    while (i < events.length && events[i].x === x) {
      d += events[i].d;
      i++;
    }
    slope += d;
    slopes.push(slope);
    val = at;
  }
  return { xs, vals, slopes, total };
}

function queryPlan(ix: PlanIndex, x: number): number {
  if (!(ix.total > 0) || !ix.xs.length || !isFinite(x)) return 0;
  if (x <= ix.xs[0]) return 0;
  let lo = 0;
  let hi = ix.xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ix.xs[mid] <= x) lo = mid + 1;
    else hi = mid;
  }
  const i = lo - 1;
  const v = ix.vals[i] + ix.slopes[i] * (x - ix.xs[i]);
  return Math.max(0, Math.min(1, v / ix.total));
}

// ===================== Indeks progres & biaya aktual (fungsi tangga) =====================
interface StepIndex {
  /** Minggu titik perubahan; sentinel sangat kecil menyimpan nilai awal. */
  xs: number[];
  vals: number[];
  costs: number[];
}
interface ProgressIndex {
  step: StepIndex;
  valueTotal: number;
  costTotal: number;
  ignoredOpname: number;
  invalidEntries: number;
}
interface AcIndex {
  xs: number[];
  vals: number[];
  base: number;
  ignoredActual: number;
}
const SENTINEL = -1e9;
const finite = (v: unknown): v is number => typeof v === "number" && isFinite(v);

function stepAt(ix: StepIndex, week: number): { v: number; c: number } {
  const w = Math.max(0, week);
  let lo = 0;
  let hi = ix.xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ix.xs[mid] <= w) lo = mid + 1;
    else hi = mid;
  }
  const i = lo - 1;
  return i < 0 ? { v: 0, c: 0 } : { v: ix.vals[i], c: ix.costs[i] };
}

function acAt(ix: AcIndex, week: number): number {
  const w = Math.max(0, week);
  let lo = 0;
  let hi = ix.xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ix.xs[mid] <= w) lo = mid + 1;
    else hi = mid;
  }
  const i = lo - 1;
  return i < 0 ? 0 : ix.vals[i];
}

/**
 * Resolusi progres yang SAMA dengan effectiveProgressMap: legacy p.prog dulu,
 * lalu entri opname berurutan; entri minggu terbesar ≤ minggu laporan menang,
 * minggu sama → entri terakhir. Hanya aktivitas daun yang dihitung (perilaku
 * activities()/earnedValue); entri untuk ringkasan dilaporkan, tidak dihitung.
 */
function buildProgress(p: Project, leaves: Act[]): ProgressIndex {
  const wVal = new Map<string, number>();
  const wCost = new Map<string, number>();
  let valueTotal = 0;
  let costTotal = 0;
  for (const a of leaves) {
    const v = finite(a.row.total) ? a.row.total : 0;
    const c = finite(a.row.totalDirect) ? a.row.totalDirect : 0;
    wVal.set(a.id, v);
    wCost.set(a.id, c);
    valueTotal += v;
    costTotal += c;
  }
  const cur = new Map<string, number>();
  let val = 0;
  let cost = 0;
  const cat = catatanLapangan(p);
  for (const a of leaves) {
    const raw = cat.prog[a.id];
    if (finite(raw)) {
      const pct = clampPct(raw);
      cur.set(a.id, pct);
      val += (wVal.get(a.id) ?? 0) * pct;
      cost += (wCost.get(a.id) ?? 0) * pct;
    }
  }
  const xs: number[] = [SENTINEL];
  const vals: number[] = [val];
  const costs: number[] = [cost];
  let ignoredOpname = 0;
  let invalidEntries = 0;
  const entries = cat.opname.map((x, i) => ({ x, i }));
  entries.sort((a, b) => (a.x?.week ?? 0) - (b.x?.week ?? 0) || a.i - b.i);
  for (const { x } of entries) {
    if (!x || !finite(x.week) || !finite(x.pct)) {
      invalidEntries++;
      continue;
    }
    if (!wVal.has(x.activityId)) {
      ignoredOpname++;
      continue;
    }
    const old = cur.get(x.activityId) ?? 0;
    const pct = clampPct(x.pct);
    cur.set(x.activityId, pct);
    val += (wVal.get(x.activityId) ?? 0) * (pct - old);
    cost += (wCost.get(x.activityId) ?? 0) * (pct - old);
    xs.push(x.week);
    vals.push(val);
    costs.push(cost);
  }
  return { step: { xs, vals, costs }, valueTotal, costTotal, ignoredOpname, invalidEntries };
}

/** Biaya aktual kumulatif: legacy p.act (tak bertanggal, sejak minggu 0) + entri actualEntries. */
function buildAc(p: Project, leaves: Act[]): AcIndex {
  const ids = new Set(leaves.map((a) => a.id));
  let base = 0;
  for (const id of ids) {
    const v = catatanLapangan(p).act[id];
    if (finite(v)) base += v;
  }
  const xs: number[] = [SENTINEL];
  const vals: number[] = [base];
  let acc = base;
  let ignoredActual = 0;
  const entries = (catatanLapangan(p).actual).map((x, i) => ({ x, i }));
  entries.sort((a, b) => (a.x?.week ?? 0) - (b.x?.week ?? 0) || a.i - b.i);
  for (const { x } of entries) {
    if (!x || !finite(x.week) || !finite(x.amount)) continue;
    if (!ids.has(x.activityId)) {
      ignoredActual++;
      continue;
    }
    acc += x.amount;
    xs.push(x.week);
    vals.push(acc);
  }
  return { xs, vals, base, ignoredActual };
}

// ===================== Analisis satu sheet (di-cache per objek Project) =====================
interface SheetStats {
  startDate: string | null;
  calendarIssue: "tanggal-tidak-sah" | "kalender-bawaan" | null;
  duration: number;
  durationIssue: boolean;
  reportWeek: number;
  maxWeek: number;
  leaves: number;
  items: number;
  rap: number;
  coverage: ScheduleCoverage;
  valueIndex: PlanIndex;
  costIndex: PlanIndex;
  prog: ProgressIndex;
  ac: AcIndex;
}
const statsCache = new WeakMap<Project, SheetStats>();

function analyzeSheet(p: Project): SheetStats {
  const hit = statsCache.get(p);
  if (hit) return hit;
  const rawStart = p.schedule?.calendar?.startDate;
  let startDate: string | null;
  let calendarIssue: SheetStats["calendarIssue"] = null;
  if (rawStart === undefined || rawStart === "") {
    startDate = calendarOf(p).startDate;
    calendarIssue = "kalender-bawaan";
  } else if (isIsoDate(rawStart)) {
    startDate = rawStart;
  } else {
    startDate = null;
    calendarIssue = "tanggal-tidak-sah";
  }
  const dur = p.info?.durasi;
  const duration = finite(dur) && dur >= 0 ? dur : 0;
  const durationIssue = !(finite(dur) && dur > 0);
  const reportWeek = reportWeekOf(p);
  const leaves = activities(p, 0).filter((a) => !a.summary);
  const valueIndex = buildPlanIndex(leaves, (r) => r.total);
  const costIndex = buildPlanIndex(leaves, (r) => r.totalDirect);
  const prog = buildProgress(p, leaves);
  const ac = buildAc(p, leaves);
  const rap = costIndex.total > 0 ? costIndex.total : compute(p).totalDirect;
  const maxLeafEnd = leaves.reduce((m, a) => Math.max(m, a.end), 0);
  let maxEntry = 0; // hindari Math.max(...array) untuk koleksi besar (batas argumen V8)
  for (const x of p.commercial?.opname ?? []) if (x && finite(x.week)) maxEntry = Math.max(maxEntry, x.week);
  for (const x of p.commercial?.actualEntries ?? []) if (x && finite(x.week)) maxEntry = Math.max(maxEntry, x.week);
  const maxWeek = Math.max(duration, maxLeafEnd, reportWeek, maxEntry, 0);
  const stats: SheetStats = {
    startDate,
    calendarIssue,
    duration,
    durationIssue,
    reportWeek,
    maxWeek,
    leaves: leaves.length,
    items: Array.isArray(p.items) ? p.items.length : 0,
    rap,
    coverage: scheduleCoverage(p, leaves, compute(p), startDate !== null),
    valueIndex,
    costIndex,
    prog,
    ac,
  };
  statsCache.set(p, stats);
  return stats;
}

// ===================== Pembacaan pohon (lewat kontrak A1) =====================
interface SheetRef {
  id: string;
  node: O7Node | null;
  project: Project;
  path: string;
  area: string;
  locked: boolean;
  active: boolean;
}

/** Jalur nama node dari akar sampai node; aman terhadap siklus/induk hilang. */
function pathOfNode(nodes: Map<string, O7Node>, id: string): string {
  const names: string[] = [];
  const seen = new Set<string>();
  let cur = nodes.get(id);
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    names.unshift(cur.name || cur.id);
    cur = cur.parentId ? nodes.get(cur.parentId) : undefined;
  }
  return names.join(" / ");
}

/** Cache area/kunci efektif per objek Project (immutable) agar pindah minggu tidak mengulang O(nodes). */
const metaCache = new WeakMap<Project, Map<string, { area: string; locked: boolean }>>();
function sheetMeta(p: Project, id: string): { area: string; locked: boolean } {
  let m = metaCache.get(p);
  if (!m) {
    m = new Map();
    metaCache.set(p, m);
  }
  const hit = m.get(id);
  if (hit) return hit;
  const v = { area: areaOf(p, id), locked: lockedO(p, id) };
  m.set(id, v);
  return v;
}

/**
 * Daftar sheet urut pohon lewat listSheets() A1, sekali per sheet.
 * - Proyek tanpa multiRab = satu sheet implisit (proyek akar).
 * - Sheet aktif selalu proyek akar; multiRab.sheets hanya untuk yang nonaktif.
 * - Proyek/ID yang sama pada dua node tetap dijaga agar tidak dihitung dua kali
 *   (dua kunci sheets boleh berisi objek proyek yang sama tanpa ditolak validateMulti).
 */
function collectSheets(p: Project, rootId?: string): { refs: SheetRef[]; issues: O7Issue[] } {
  const issues: O7Issue[] = [];
  const m = p.multiRab;
  if (m) for (const msg of validateMulti(p)) issues.push({ level: "error", code: "multi-tidak-sah", message: msg });
  let list: SheetO[];
  try {
    list = listSheets(p, rootId);
  } catch (e) {
    if (rootId !== undefined) return { refs: [], issues: [...issues, { level: "error", code: "cakupan-tidak-sah", message: `Cakupan jadwal tidak dapat dibaca (${e instanceof Error ? e.message : String(e)}).` }] };
    issues.push({ level: "error", code: "multi-rusak", message: `Daftar sheet tidak dapat dibaca (${e instanceof Error ? e.message : String(e)}); proyek akar ditampilkan sebagai satu sheet.` });
    list = [{ node: { id: p.id || "ROOT", parentId: null, kind: "rab", name: p.info?.name || "Proyek" }, project: p }];
  }
  const nodeMap = new Map<string, O7Node>((m?.nodes ?? []).map((n) => [n.id, n]));
  const refs: SheetRef[] = [];
  for (const sh of list) {
    const active = !m || sh.node.id === m.activeId;
    const path = m ? pathOfNode(nodeMap, sh.node.id) || sh.node.name || sh.node.id : p.info?.name || "Proyek";
    const meta = m ? sheetMeta(p, sh.node.id) : { area: "", locked: false };
    let area = meta.area;
    if (area && !/^\d{4}$/.test(area)) {
      issues.push({ level: "warn", code: "area-tidak-sah", sheetId: sh.node.id, message: `Area "${area}" sheet "${path}" bukan kode wilayah empat digit.` });
      area = "";
    }
    refs.push({ id: sh.node.id, node: sh.node, project: sh.project, path, area, locked: meta.locked, active });
  }
  // activeId tidak menunjuk RAB: proyek akar tetap tampil tepat sekali sebagai sheet aktif.
  if (rootId === undefined && !refs.some((r) => r.active)) {
    const activeNode = m ? nodeMap.get(m.activeId) : undefined;
    issues.push({
      level: activeNode ? "error" : "warn",
      code: "sheet-aktif-tidak-rab",
      sheetId: m?.activeId,
      message: m
        ? activeNode
          ? `activeId "${m.activeId}" menunjuk node ${activeNode.kind}, bukan RAB; proyek akar tetap ditampilkan sebagai sheet aktif.`
          : `activeId "${m.activeId}" tidak ada di nodes; proyek akar tetap ditampilkan sebagai sheet aktif.`
        : "Sheet aktif tidak ditemukan; proyek akar ditampilkan sebagai sheet aktif.",
    });
    refs.push({
      id: m?.activeId || p.id || "ROOT",
      node: activeNode ?? null,
      project: p,
      path: activeNode?.name || p.info?.name || "Sheet aktif",
      area: activeNode ? areaOf(p, activeNode.id) : "",
      locked: activeNode ? lockedO(p, activeNode.id) : false,
      active: true,
    });
  }
  // Jangan hitung proyek yang sama dua kali. Kontrak A1: semua sheet BERBAGI
  // identitas kontainer (sheet.id === project.id), jadi ID proyek yang sama BUKAN
  // duplikat; hanya objek Project yang sama yang ditolak.
  const seenObj = new Map<Project, string>();
  const unique: SheetRef[] = [];
  for (const r of refs) {
    const dupObj = seenObj.get(r.project);
    if (dupObj) {
      issues.push({
        level: "error",
        code: "sheet-ganda",
        sheetId: r.id,
        message: `Sheet "${r.path}" memakai objek proyek yang sama dengan "${dupObj}"; hanya kemunculan pertama dihitung.`,
      });
      continue;
    }
    seenObj.set(r.project, r.id);
    unique.push(r);
  }
  return { refs: unique, issues };
}

// ===================== Agregasi utama =====================
/** Kebijakan kanonis bawaan = rekapO A4 per sheet (dasar sebelum PPN, PPN, total sebelum pembulatan). */
const defaultRekap = (q: Project): O7Rekap => {
  const sr = sheetRekapO(q);
  return { dasar: sr.summary.a, ppn: sr.summary.pajak, total: sr.summary.totalAkhir };
};
const div = (a: number, b: number): number | null => (b !== 0 && isFinite(a / b) ? a / b : null);
const safeNum = (v: unknown): number => (finite(v) ? v : 0);

/**
 * Kendali multi-RAB pada satu minggu global: bobot A4 per sheet, kurva S
 * rencana/aktual, PV/EV/AC, dan daftar masalah. Murni: proyek tidak diubah.
 */
export function kendaliO(p: Project, opts: O7Options = {}): O7Kendali {
  const { refs: allRefs, issues } = collectSheets(p, opts.rootId);
  // Cakupan "RAB aktif": hanya proyek akar. Bila rootId mengecualikannya, hasilnya kosong
  // dengan alasan dari collectSheets - tidak ada fallback diam ke sheet lain.
  const refs = opts.onlyActive ? allRefs.filter((r) => r.active) : allRefs;
  const rekapOf = opts.rekapOf ?? defaultRekap;
  const maxWeeks = finite(opts.maxWeeks) && opts.maxWeeks > 0 ? Math.floor(opts.maxWeeks) : MAX_WEEKS_DEFAULT;
  interface Analyzed extends SheetRef {
    stats: SheetStats | null;
    rekap: O7Rekap;
  }
  const analyzed: Analyzed[] = refs.map((r) => {
    let stats: SheetStats | null = null;
    try {
      stats = analyzeSheet(r.project);
    } catch (e) {
      issues.push({ level: "error", code: "hitung-gagal", sheetId: r.id, message: `Sheet "${r.path}" gagal dihitung jadwalnya (${e instanceof Error ? e.message : String(e)}); tidak diikutsertakan ke kurva.` });
    }
    let rekap: O7Rekap = { dasar: 0, ppn: 0, total: 0 };
    if (!opts.rekapOf) {
      // Status kanonis A4: jangan diam saat sheet belum lengkap/gagal.
      const sr = sheetRekapO(r.project);
      if (sr.status === "gagal")
        issues.push({ level: "error", code: "rekap-gagal-a4", sheetId: r.id, message: `Rekap kanonis sheet "${r.path}" gagal: ${sr.error ?? "tanpa alasan"}.` });
      else if (sr.status === "belum-lengkap")
        issues.push({ level: "warn", code: "rekap-belum-lengkap", sheetId: r.id, message: `Rekap sheet "${r.path}" belum lengkap (${sr.issueCount} masalah harga/komponen/volume); angka dihitung dari data yang ada.` });
      else if (sr.status === "kosong")
        issues.push({ level: "info", code: "rekap-kosong", sheetId: r.id, message: `Sheet "${r.path}" belum berisi item RAB.` });
    }
    try {
      const raw = rekapOf(r.project);
      rekap = { dasar: Math.max(0, safeNum(raw?.dasar)), ppn: Math.max(0, safeNum(raw?.ppn)), total: Math.max(0, safeNum(raw?.total)) };
      if (!finite(raw?.dasar) || !finite(raw?.ppn) || !finite(raw?.total))
        issues.push({ level: "warn", code: "rekap-tidak-sah", sheetId: r.id, message: `Rekap kanonis sheet "${r.path}" tidak lengkap; nilai tak sah dianggap 0.` });
      else if (raw.dasar < 0 || raw.ppn < 0 || raw.total < 0)
        issues.push({ level: "warn", code: "rekap-negatif", sheetId: r.id, message: `Rekap kanonis sheet "${r.path}" bernilai negatif; ditampilkan 0 agar bobot tidak terbalik.` });
    } catch (e) {
      issues.push({ level: "error", code: "rekap-gagal", sheetId: r.id, message: `Rekap kanonis sheet "${r.path}" gagal (${e instanceof Error ? e.message : String(e)}); nilai dianggap 0.` });
    }
    return { ...r, stats, rekap };
  });
  // Masalah per sheet dari analisis.
  for (const a of analyzed) {
    const st = a.stats;
    if (!st) continue;
    if (st.calendarIssue === "tanggal-tidak-sah")
      issues.push({ level: "error", code: "tanggal-tidak-sah", sheetId: a.id, message: `Tanggal mulai kalender sheet "${a.path}" tidak sah; sheet dikeluarkan dari garis waktu (bukan dipaksa minggu 0).` });
    else if (st.calendarIssue === "kalender-bawaan")
      issues.push({ level: "warn", code: "kalender-bawaan", sheetId: a.id, message: `Kalender sheet "${a.path}" belum diatur; memakai tanggal bawaan aplikasi ${calendarOf(a.project).startDate}.` });
    if (st.durationIssue) issues.push({ level: "warn", code: "durasi-kosong", sheetId: a.id, message: `Durasi proyek sheet "${a.path}" kosong/tidak sah; kurva memakai akhir aktivitas terjadwal.` });
    if (!st.leaves) issues.push({ level: "warn", code: "tanpa-jadwal", sheetId: a.id, message: `Sheet "${a.path}" belum memiliki aktivitas terjadwal; rencana 0 dan progres tidak dapat dipetakan.` });
    if (st.prog.ignoredOpname)
      issues.push({ level: "warn", code: "opname-ringkasan", sheetId: a.id, message: `${st.prog.ignoredOpname} entri opname sheet "${a.path}" menunjuk aktivitas ringkasan/tidak dikenal dan tidak dihitung (perilaku lama).` });
    if (st.ac.ignoredActual)
      issues.push({ level: "warn", code: "biaya-ringkasan", sheetId: a.id, message: `${st.ac.ignoredActual} entri biaya aktual sheet "${a.path}" menunjuk aktivitas ringkasan/tidak dikenal dan tidak dihitung (perilaku lama).` });
    if (st.prog.invalidEntries)
      issues.push({ level: "warn", code: "entri-opname-tidak-sah", sheetId: a.id, message: `${st.prog.invalidEntries} entri opname sheet "${a.path}" tidak memiliki minggu/persen angka sah; dilewati.` });
  }
  const dated = analyzed.filter((a) => a.stats?.startDate);
  let anchorDate: string | null = null;
  if (dated.length) {
    anchorDate = dated.reduce((best, a) => (dateMs(a.stats!.startDate!)! < dateMs(best)! ? a.stats!.startDate! : best), dated[0].stats!.startDate!);
  }
  const anchorMs = anchorDate ? dateMs(anchorDate) : null;
  const offsetOf = (a: Analyzed): number | null => {
    if (!a.stats?.startDate || anchorMs === null) return null;
    const ms = dateMs(a.stats.startDate);
    return ms === null ? null : Math.round((ms - anchorMs) / DAY_MS) / 7;
  };
  let horizon = 0;
  for (const a of dated) {
    const off = offsetOf(a);
    if (off !== null) horizon = Math.max(horizon, off + a.stats!.maxWeek);
  }
  horizon = Math.max(0, Math.ceil(horizon));
  if (horizon > maxWeeks) {
    issues.push({ level: "warn", code: "horizon-dipotong", message: `Horizon ${horizon} minggu melebihi batas ${maxWeeks}; kurva dipotong agar memori aman.` });
    horizon = maxWeeks;
  }
  let defaultWeek = 0;
  for (const a of dated) {
    const off = offsetOf(a);
    if (off !== null) defaultWeek = Math.max(defaultWeek, Math.floor(off + a.stats!.reportWeek));
  }
  defaultWeek = Math.max(0, Math.min(horizon, defaultWeek));
  const week = finite(opts.week) ? Math.max(0, Math.min(horizon, Math.floor(opts.week))) : defaultWeek;
  const weightBase = dated.reduce((s, a) => s + a.rekap.dasar, 0);
  const weightOf = (a: Analyzed): number => (weightBase > 0 && a.stats?.startDate ? a.rekap.dasar / weightBase : 0);
  const pointAt = (t: number): O7Point | null => {
    if (!anchorDate) return null;
    let planNum = 0;
    let progNum = 0;
    let planCost = 0;
    let earned = 0;
    let ac = 0;
    for (const a of dated) {
      const off = offsetOf(a);
      if (off === null) continue;
      const x = t - off;
      if (x < 0) continue;
      const lw = Math.floor(x);
      planNum += a.rekap.dasar * queryPlan(a.stats!.valueIndex, x);
      const progFrac = a.stats!.prog.valueTotal > 0 ? Math.max(0, Math.min(1, stepAt(a.stats!.prog.step, lw).v / a.stats!.prog.valueTotal / 100)) : 0;
      progNum += a.rekap.dasar * progFrac;
      planCost += a.stats!.rap * queryPlan(a.stats!.costIndex, x); // rupiah = RAP × fraksi
      earned += stepAt(a.stats!.prog.step, lw).c / 100; // indeks progres menyimpan persen 0..100
      ac += acAt(a.stats!.ac, lw);
    }
    return {
      week: t,
      startDate: addDays(anchorDate, t * 7),
      endDate: addDays(anchorDate, t * 7 + 6),
      planPct: weightBase > 0 ? (planNum / weightBase) * 100 : 0,
      progressPct: weightBase > 0 ? (progNum / weightBase) * 100 : 0,
      planCost,
      earnedCost: earned,
      actualCost: ac,
    };
  };
  const points: O7Point[] = [];
  for (let t = 0; t <= horizon; t++) {
    const pt = pointAt(t);
    if (!pt) break;
    points.push(pt);
  }
  const sheets: O7SheetKendali[] = analyzed.map((a) => {
    const st = a.stats;
    const off = st ? offsetOf(a) : null;
    const x = off === null ? null : week - off;
    const started = x !== null && x >= 0;
    const lw = started ? Math.floor(x) : 0;
    const planPct = started ? queryPlan(st!.valueIndex, x) * 100 : 0;
    const progressPct = started && st!.prog.valueTotal > 0 ? Math.max(0, Math.min(100, stepAt(st!.prog.step, lw).v / st!.prog.valueTotal)) : 0;
    const pv = started ? st!.rap * queryPlan(st!.costIndex, x) : 0;
    const ev = started ? stepAt(st!.prog.step, lw).c / 100 : 0;
    const ac = started ? acAt(st!.ac, lw) : 0;
    return {
      id: a.id,
      projectId: a.project?.id ?? "",
      name: a.node?.name || a.path,
      path: a.path,
      area: a.area,
      active: a.active,
      locked: a.locked,
      startDate: st?.startDate ?? null,
      offsetWeeks: off,
      reportWeek: st?.reportWeek ?? 0,
      reportDate: st?.startDate ? addDays(st.startDate, st.reportWeek * 7) : null,
      duration: st?.duration ?? 0,
      activities: st?.leaves ?? 0,
      items: st?.items ?? 0,
      dasar: a.rekap.dasar,
      ppn: a.rekap.ppn,
      total: a.rekap.total,
      rap: st?.rap ?? 0,
      weight: weightOf(a),
      planPct,
      progressPct,
      pv,
      ev,
      ac,
      cpi: ac > 0 ? div(ev, ac) : null,
      spi: pv > 0 ? div(ev, pv) : null,
      issues: issues.filter((i) => i.sheetId === a.id),
    };
  });
  const included = sheets.filter((s) => s.startDate !== null);
  const dasar = sheets.reduce((s, x) => s + x.dasar, 0);
  const ppn = sheets.reduce((s, x) => s + x.ppn, 0);
  const total = sheets.reduce((s, x) => s + x.total, 0);
  const rap = sheets.reduce((s, x) => s + x.rap, 0);
  const pv = included.reduce((s, x) => s + x.pv, 0);
  const ev = included.reduce((s, x) => s + x.ev, 0);
  const ac = included.reduce((s, x) => s + x.ac, 0);
  const planPct = weightBase > 0 ? included.reduce((s, x) => s + x.dasar * x.planPct, 0) / weightBase : null;
  const progressPct = weightBase > 0 ? included.reduce((s, x) => s + x.dasar * x.progressPct, 0) / weightBase : null;
  const totals: O7Totals = {
    sheets: sheets.length,
    included: included.length,
    excluded: sheets.length - included.length,
    dasar,
    ppn,
    total,
    rap,
    pv,
    ev,
    ac,
    planPct,
    progressPct,
    cpi: ac > 0 ? div(ev, ac) : null,
    spi: pv > 0 ? div(ev, pv) : null,
    cv: ev - ac,
    sv: ev - pv,
  };
  // Bukti anti-hitung-ganda: jumlah per sheet harus sama dengan rekapO pohon A4.
  // rekapO men-dedup sheet berdasarkan IDENTITAS OBJEK Project (bukan project.id),
  // jadi bandingkan hanya bila jumlah sheet yang dihitung rekapO sama dengan
  // jumlah sheet di sini (sheet ganda sengaja tidak dihitung dua kali).
  if (p.multiRab && opts.rootId === undefined && !opts.rekapOf && !issues.some((i) => i.level === "error")) {
    try {
      const tree = rekapO(p);
      const tol = Math.max(1, Math.abs(tree.dasar)) * 1e-9;
      if (tree.sheetCount === sheets.length && (Math.abs(tree.dasar - totals.dasar) > tol || Math.abs(tree.ppn - totals.ppn) > tol))
        issues.push({
          level: "warn",
          code: "rekap-tidak-konsisten",
          message: `Jumlah rekap per sheet (dasar ${totals.dasar}, PPN ${totals.ppn}) berbeda dari rekapO pohon A4 (dasar ${tree.dasar}, PPN ${tree.ppn}); periksa sheet ganda/hilang sebelum memakai angka ini.`,
        });
    } catch (e) {
      issues.push({ level: "warn", code: "rekap-pohon-gagal", message: `rekapO pohon A4 gagal dibandingkan (${e instanceof Error ? e.message : String(e)}).` });
    }
  }
  return {
    week,
    defaultWeek,
    horizon,
    anchorDate,
    weekStart: anchorDate && points[week] ? points[week].startDate : null,
    weekEnd: anchorDate && points[week] ? points[week].endDate : null,
    sheets,
    points,
    coverage: analyzed.flatMap((a) => a.stats ? [{ ...a.stats.coverage, sheetId: a.id, path: a.path }] : []),
    totals,
    issues,
    excluded: sheets.filter((s) => s.startDate === null).map((s) => s.id),
  };
}

/** Kurva S agregat saja (rencana/aktual/biaya) pada satu waktu. */
export function sCurveO(p: Project, opts: O7Options = {}): O7Point[] {
  return kendaliO(p, opts).points;
}

/** Rincian aktivitas satu sheet pada minggu global terpilih (identitas `${sheetId}::${itemId}`). */
export function detailO(p: Project, sheetId: string, week: number): O7Detail {
  const { refs, issues } = collectSheets(p);
  const ref = refs.find((r) => r.id === sheetId);
  if (!ref) return { sheetId, rows: [], issues: [...issues, { level: "error", code: "sheet-tidak-ada", sheetId, message: `Sheet "${sheetId}" tidak ditemukan pada proyek multi ini.` }] };
  let st: SheetStats;
  try {
    st = analyzeSheet(ref.project);
  } catch (e) {
    return { sheetId, rows: [], issues: [...issues, { level: "error", code: "hitung-gagal", sheetId, message: `Sheet "${ref.path}" gagal dihitung (${e instanceof Error ? e.message : String(e)}).` }] };
  }
  if (!st.startDate) return { sheetId, rows: [], issues: [...issues, { level: "error", code: "tanggal-tidak-sah", sheetId, message: `Sheet "${ref.path}" tidak memiliki tanggal mulai sah; rincian tidak dapat ditempatkan di kalender.` }] };
  const anchorDate = refs
    .map((r) => analyzeSheetSafe(r.project))
    .filter((x): x is SheetStats => !!x?.startDate)
    .reduce<string | null>((best, x) => (!best || dateMs(x.startDate!)! < dateMs(best)! ? x.startDate : best), null);
  const anchorMs = anchorDate ? dateMs(anchorDate) : null;
  const offset = anchorMs !== null ? Math.round((dateMs(st.startDate)! - anchorMs) / DAY_MS) / 7 : 0;
  const x = week - offset;
  const started = x >= 0;
  const lw = Math.max(0, Math.floor(x));
  const leaves = activities(ref.project, 0).filter((a) => !a.summary);
  const totalVal = st.valueIndex.total;
  const eff = effectiveProgressMap(ref.project, lw);
  const rows: O7ActivityRow[] = leaves.map((a) => {
    const w = a.row.total;
    const rap = a.row.totalDirect;
    const progPct = started ? clampPct(eff.get(a.id)?.pct ?? 0) : 0;
    const planPct = started ? Math.max(0, Math.min(1, (x - a.start) / Math.max(1, a.end - a.start))) * 100 : 0;
    const startDate = addDays(st.startDate!, Math.round(a.start * 7));
    const endDate = addDays(st.startDate!, Math.round(a.end * 7));
    return {
      sheetId,
      key: activityKeyO(sheetId, a.id),
      itemId: a.id,
      no: a.row.no,
      name: a.row.name,
      unit: a.row.unit,
      start: a.start,
      end: a.end,
      startDate,
      endDate,
      weight: w,
      weightPct: totalVal > 0 ? (w / totalVal) * 100 : 0,
      rap,
      planPct,
      progressPct: progPct,
      ev: (rap * progPct) / 100,
      ac: started ? actualCostAt(ref.project, a.id, lw) : 0,
    };
  });
  return { sheetId, rows, issues };
}

function analyzeSheetSafe(p: Project): SheetStats | null {
  try {
    return analyzeSheet(p);
  } catch {
    return null;
  }
}
