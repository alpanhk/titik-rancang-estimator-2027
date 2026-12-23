// Kontrak builder 60 laporan Dokumen60 (DIBEKUKAN integrator — pekerja kelompok HANYA mengimpor, tidak menyunting).
// Satu sumber data: Project via compute()/summarize() + fungsi domain yang ada. Dilarang membuat total paralel.
// Aturan satuan: uang (Rp) boleh dijumlah; kuantitas WAJIB dikelompokkan per satuan/sumber daya (lihat groupSumUnitSafe).
// Input hilang -> blockers + petunjuk, TIDAK mengarang angka, TIDAK membuat templat kosong berlabel.
// Sel turunan WAJIB memakai scl/pcell/dcell/pctcell agar ekspor .xlsx memuat FORMULA AKTIF (nilai v = cache hasil hitung).
import type { Computed, Row, Summary } from "../compute";
import type { NextComputeRequest } from "../n3canonical";
import type { Project } from "../types";

export interface FCell {
  /** Nilai cache (hasil hitung TS) — ditampilkan di pratinjau & menjadi nilai tersimpan di .xlsx. */
  v: number | string;
  /** Bentuk formula untuk emitter .xlsx: "sum" | "prod:i,j" | "div:i,j" | "pct:i,j" (indeks kolom 0-based). */
  f?: string;
}
export type Cell = string | number | null | FCell;
export const isFCell = (c: Cell): c is FCell => typeof c === "object" && c !== null;
export const cellVal = (c: Cell): string | number | null => (isFCell(c) ? c.v : c);

export interface Column {
  label: string;
  unit?: string;
  kind?: "text" | "num" | "money" | "pct" | "date";
  width?: number;
}
export interface Section {
  title?: string;
  note?: string;
  columns: Column[];
  rows: Cell[][];
  foot?: Cell[][];
}
export type Phase = "Perencanaan" | "Penawaran" | "Pelaksanaan" | "Pengendalian" | "BIM";
export interface ReportDoc {
  /** ID terikat dua digit "01".."60" (urutan mandat pengguna). */
  id: string;
  title: string;
  phase: Phase;
  /** Satu kalimat maksud dokumen (tampil di daftar pemilih Laporan yang ada). */
  purpose: string;
  sections: Section[];
  /** Alasan final ditahan + petunjuk mengisi. Kosong = siap final (tetap tunduk gerbang galat compute di renderer). */
  blockers: string[];
  /** Jejak sumber: asal data tiap angka (fungsi domain / medan proyek / ID baris). */
  traces: string[];
  /** Jumlah uang yang wajib dieja terbilang oleh renderer, bila relevan. */
  terbilang?: number | null;
  /** Peran penandatangan (nama dari info.pemilik bila terisi; tidak pernah dikarang). */
  signRole?: string;
}
export interface CanonRowData {
  qty: number;
  hsp: number;
  amount: number;
  componentDirect: number;
}

/**
 * Data kanonis DTO (validasi-1/U08): baris per id dari mesin yang sama dengan layar
 * (buildNextComputeRequest + computeCanonical) + tarif markup proyek efektif.
 * Bila absen, builder memakai angka legacy apa adanya (jalur uji builder lama).
 */
export interface CanonReportData {
  byId: Map<string, CanonRowData>;
  markupPct: number;
  request?: NextComputeRequest;
  /** Kebutuhan sumber daya kanonis (coef/pembagi sudah diterapkan mesin). */
  needs?: { code: string; qty: number; unitPrice: number; amount: number }[];
}

export interface ReportCtx {
  p: Project;
  c: Computed;
  sum: Summary;
  /** Minggu laporan efektif (reportWeekOf). */
  week: number;
  canon?: CanonReportData;
  scheduleScope?: string;
}
export type ReportBuilder = (ctx: ReportCtx) => ReportDoc;

// ---------- Sel formula-aktif ----------
// Bentuk f yang didukung emitter (xlsxEmit): sum/prod/div/pct (satu baris/seksi penuh) +
// sumidx (SUBSET baris seksi — wajib untuk subtotal bab), pctsum (bobot thd total kolom),
// vsub/vadd/vpct (antar-baris data satu kolom), fsub/fadd/fpct/fround (antar-baris foot).
// JANGAN memakai scl pada baris subtotal/summary yang campur populasi — emitter menjumlahkan
// seluruh rentang data dan Excel akan menghitung ulang secara SALAH (terbukti uji buka-ulang).
export const scl = (v: number, col: number): FCell => ({ v, f: `sum:${col}` });
export const pcell = (v: number, i: number, j: number): FCell => ({ v, f: `prod:${i},${j}` });
export const dcell = (v: number | null, i: number, j: number): FCell => ({ v: v ?? "—", f: `div:${i},${j}` });
export const pctcell = (v: number | null, i: number, j: number): FCell => ({ v: v ?? "—", f: `pct:${i},${j}` });
export const sumidx = (v: number, col: number, idxs: readonly number[]): FCell => ({ v, f: `sumidx:${col}:${idxs.join(",")}` });
export const pctsum = (v: number | null, col: number): FCell => ({ v: v ?? "—", f: `pctsum:${col}` });
export const vsub = (v: number, col: number, from: number, to: number): FCell => ({ v, f: `vsub:${col}:${from},${to}` });
export const vadd = (v: number, col: number, from: number, to: number): FCell => ({ v, f: `vadd:${col}:${from},${to}` });
export const vpct = (v: number, col: number, rowIdx: number, rate: number): FCell => ({ v, f: `vpct:${col}:${rowIdx},${rate}` });
export const fsub = (v: number, col: number, from: number, to: number): FCell => ({ v, f: `fsub:${col}:${from},${to}` });
export const fadd = (v: number, col: number, from: number, to: number): FCell => ({ v, f: `fadd:${col}:${from},${to}` });
export const fpct = (v: number, col: number, footIdx: number, rate: number): FCell => ({ v, f: `fpct:${col}:${footIdx},${rate}` });
export const fround = (v: number, col: number, footIdx: number): FCell => ({ v, f: `fround:${col}:${footIdx}` });
export const vround = (v: number, col: number, rowIdx: number): FCell => ({ v, f: `vround:${col}:${rowIdx}` });

// ---------- Angka aman ----------
export const num = (v: unknown): number | null => (typeof v === "number" && isFinite(v) ? v : null);
export const safeDiv = (a: number, b: number): number | null => (b !== 0 && isFinite(a / b) ? a / b : null);
export const pctOf = (a: number, b: number): number | null => safeDiv(a, b) == null ? null : (a / b) * 100;
export const sumOf = (vals: readonly number[]): number => vals.reduce((s, v) => s + (isFinite(v) ? v : 0), 0);

/** Jumlah kuantitas per satuan — dilarang menjumlahkan beda satuan menjadi satu angka. */
export function groupSumUnitSafe<T>(
  items: readonly T[],
  unitOf: (t: T) => string,
  qtyOf: (t: T) => number,
): { unit: string; total: number }[] {
  const m = new Map<string, number>();
  for (const t of items) {
    const u = unitOf(t) || "(tanpa satuan)";
    m.set(u, (m.get(u) ?? 0) + (num(qtyOf(t)) ?? 0));
  }
  return [...m.entries()].map(([unit, total]) => ({ unit, total })).sort((a, b) => a.unit.localeCompare(b.unit));
}

// ---------- Angka kanonis (U08: satu sumber DTO untuk footer/kelompok/bobot/rincian) ----------
/** Faktor alokasi markup proyek ke harga satuan baris (kanonis mengalokasikan markup global per baris agar formula Excel konsisten). */
export const canonFactor = (ctx: ReportCtx): number => 1 + (ctx.canon?.markupPct ?? 0) / 100;
export function canonItemPrice(ctx: ReportCtx, r: Row): number {
  const cr = ctx.canon?.byId.get(r.id);
  return cr ? cr.hsp * canonFactor(ctx) : r.price;
}
export function canonItemAmount(ctx: ReportCtx, r: Row): number {
  if (r.type === "group") return canonGroupAmount(ctx, r);
  const cr = ctx.canon?.byId.get(r.id);
  return cr ? cr.qty * cr.hsp * canonFactor(ctx) : r.total;
}
/** Harga satuan dasar (direct) kanonis per unit; legacy memakai r.direct apa adanya. */
export function canonDirectUnit(ctx: ReportCtx, r: Row): number {
  const cr = ctx.canon?.byId.get(r.id);
  return cr ? (cr.qty > 0 ? cr.componentDirect / cr.qty : cr.hsp) : r.direct;
}
export function canonDirectAmount(ctx: ReportCtx, r: Row): number {
  const cr = ctx.canon?.byId.get(r.id);
  return cr ? cr.componentDirect : r.totalDirect;
}
export function descendantItemRows(c: Computed, group: Row): Row[] {
  const gi = c.rows.findIndex((x) => x.id === group.id);
  if (gi < 0) return [];
  const out: Row[] = [];
  for (let j = gi + 1; j < c.rows.length && c.rows[j].level > group.level; j++) {
    if (c.rows[j].type === "item") out.push(c.rows[j]);
  }
  return out;
}
/** Jumlah baris kanonis: item = qty×hsp×(1+markup), kelompok = jumlah keturunan itemnya. */
export function canonGroupAmount(ctx: ReportCtx, r: Row): number {
  if (!ctx.canon) return r.total;
  if (r.type === "item") return canonItemAmount(ctx, r);
  return descendantItemRows(ctx.c, r).reduce((s, x) => s + canonItemAmount(ctx, x), 0);
}

// ---------- Baris turunan ----------
export const itemRows = (c: Computed): Row[] => c.rows.filter((r) => r.type === "item");
export const chapterRows = (c: Computed): Row[] => c.rows.filter((r) => r.level === 0);
// Baris item langsung di bawah bab level-0 tertentu (untuk rekap konsisten induk).
export const itemsOfChapter = (c: Computed, chapterId: string): Row[] =>
  itemRows(c).filter((r) => {
    let cur: Row | undefined = r;
    while (cur && cur.parent) {
      if (cur.parent === chapterId) return true;
      cur = c.byId.get(cur.parent);
    }
    return r.parent === chapterId;
  });

/** Jejak sumber baku dari data proyek nyata (tanpa mengarang). */
export function baseTraces(p: Project): string[] {
  const snap = p.snapshotProyek;
  return [
    `Sumber: proyek "${p.info.name}" (id ${p.id}, skema ${p.info.schema ?? 1}) dihitung compute() dari p.items/p.bbs/p.schedule/p.commercial/p.bim apa adanya.`,
    `Buku harga: ${p.info.priceBookId ?? "(master berjalan)"}${snap ? ` · snapshot terpin ${snap.versiDatasetDipin} @ ${snap.dikunciPada} (hash ${snap.hashSnapshot})` : " · tanpa pin snapshot"}.`,
    `Sumber harga tercatat: ${p.info.sumberHarga || "— belum diisi di Info Proyek —"}. Acuan: ${p.info.acuan || "—"}.`,
  ];
}

/** Rakit ReportDoc dengan jejak baku + jejak khusus kelompok. */
export function doc(
  ctx: ReportCtx,
  id: string,
  title: string,
  phase: Phase,
  purpose: string,
  sections: Section[],
  extra?: Partial<Pick<ReportDoc, "blockers" | "traces" | "terbilang" | "signRole">>,
): ReportDoc {
  return {
    id,
    title,
    phase,
    purpose,
    sections,
    blockers: extra?.blockers ?? [],
    traces: [...baseTraces(ctx.p), ...(extra?.traces ?? [])],
    terbilang: extra?.terbilang ?? null,
    signRole: extra?.signRole,
  };
}

/** Baris catatan penahan final (bukan templat kosong): satu baris teks + petunjuk. */
export const heldSection = (title: string, msg: string): Section => ({
  title,
  columns: [{ label: "Keterangan", kind: "text" }],
  rows: [[msg]],
});
