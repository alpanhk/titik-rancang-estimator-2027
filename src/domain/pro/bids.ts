// Evaluasi penawaran terhadap HPS (= RAB proyek): impor daftar harga peserta, koreksi aritmatik, harga satuan timpang,
// kewajaran harga, dan perataan (bid leveling) item yang tidak ditawar. Alat bantu telaah — keputusan tetap pada pemilik/Pokja.
import { parseNumeric } from "@/domain/formula";
import { lineKey, SINGLE, type CostLine, type CostMatrix } from "./costMatrix";

export type Grid = (string | number | null)[][];
export interface Bid {
  id: string; name: string; importedAt: string;
  /** Harga satuan sebelum PPN per kunci pekerjaan (sheetId|itemId). */
  prices: Record<string, number>;
  /** Jumlah harga seperti tertulis pada berkas peserta (untuk koreksi aritmatik). */
  stated: Record<string, number>;
}
export interface BidImport { prices: Record<string, number>; stated: Record<string, number>; exact: number; byName: number; similar: { row: number; from: string; to: string }[]; unmatched: { row: number; name: string }[]; badPrice: { row: number; name: string }[]; missing: number }

/** Ambang telaah; mengikuti praktik Perpres 16/2018 & turunannya. */
export const UNBALANCED_PCT = 110;
export const LOW_BID_PCT = 80;
export const BOND_PCT = 5;

/** Harga satuan peserta; penawaran yang diimpor saat proyek masih tunggal tetap terbaca setelah menjadi Multi-RAB. */
export const bidPrice = (b: Bid, l: CostLine): number | undefined => b.prices[l.key] ?? b.prices[lineKey(SINGLE, l.id)];

const norm = (v: unknown) => String(v ?? "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/²/g, "2").replace(/³/g, "3").replace(/[^a-z0-9]+/g, " ").trim();
const normUnit = (v: unknown) => norm(String(v ?? "").replace(/²/g, "2").replace(/³/g, "3")).replace(/ /g, "");
const toNum = (v: unknown): number | null => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = String(v ?? "").replace(/^\s*rp\.?\s*/i, "").replace(/,-\s*$/, "").trim();
  if (!s || s.startsWith("=")) return null;
  const r = parseNumeric(s);
  return r.ok ? r.value : null;
};
function dice(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return (2 * n) / (a.size + b.size);
}

interface Cols { key: number; name: number; unit: number; qty: number; price: number; total: number }
function findHeader(g: Grid): { row: number; cols: Cols } | null {
  for (let r = 0; r < Math.min(g.length, 40); r++) {
    const h = (g[r] ?? []).map(norm);
    const at = (re: RegExp) => h.findIndex((x) => re.test(x));
    const name = at(/uraian|deskripsi|nama pekerjaan|jenis pekerjaan|description/);
    const price = at(/harga satuan|unit price|^harga$|h satuan/);
    if (name < 0 || price < 0) continue;
    return { row: r, cols: { key: at(/^id sistem|^kunci/), name, price, unit: h.findIndex((x, i) => i !== price && /^(sat|satuan|unit)$/.test(x)), qty: at(/^(volume|vol|kuantitas|qty|jumlah volume)$/), total: h.findIndex((x, i) => i !== price && /jumlah harga|total harga|^jumlah$|^total$|amount/.test(x)) } };
  }
  return null;
}

/** Mencocokkan baris penawaran dengan pekerjaan RAB: ID sistem → uraian+satuan (volume terdekat) → uraian mirip (ditandai). */
export function importBid(grid: Grid, lines: readonly CostLine[]): BidImport | string {
  const head = findHeader(grid);
  if (!head) return 'Judul kolom tidak ditemukan. Berkas harus punya kolom "Uraian" dan "Harga Satuan" — unduh templat agar pasti cocok.';
  const { cols } = head;
  const out: BidImport = { prices: {}, stated: {}, exact: 0, byName: 0, similar: [], unmatched: [], badPrice: [], missing: 0 };
  const byKey = new Map(lines.map((l) => [l.key, l]));
  const free = new Set(lines.map((l) => l.key));
  const names = new Map<string, CostLine[]>();
  for (const l of lines) { const k = norm(l.name); const a = names.get(k); if (a) a.push(l); else names.set(k, [l]); }
  const put = (l: CostLine, price: number, total: number | null) => { free.delete(l.key); out.prices[l.key] = price; if (total !== null) out.stated[l.key] = total; };
  const later: { row: number; name: string; unit: string; price: number; total: number | null }[] = [];
  for (let r = head.row + 1; r < grid.length; r++) {
    const g = grid[r] ?? [], name = String(g[cols.name] ?? "").trim();
    const keyed = cols.key >= 0 ? byKey.get(String(g[cols.key] ?? "").trim()) : undefined;
    const rawPrice = g[cols.price], blank = rawPrice === null || rawPrice === undefined || String(rawPrice).trim() === "";
    if (!name && !keyed) continue;
    if (blank) continue; // bab/subtotal atau item yang tidak ditawar
    const price = toNum(rawPrice);
    if (price === null || price < 0) { out.badPrice.push({ row: r + 1, name: name || keyed?.name || "" }); continue; }
    const total = cols.total >= 0 ? toNum(g[cols.total]) : null;
    if (keyed && free.has(keyed.key)) { put(keyed, price, total); out.exact++; continue; }
    const unit = cols.unit >= 0 ? normUnit(g[cols.unit]) : "", qty = cols.qty >= 0 ? toNum(g[cols.qty]) : null;
    const cand = (names.get(norm(name)) ?? []).filter((l) => free.has(l.key) && (!unit || normUnit(l.unit) === unit));
    if (cand.length) {
      if (qty !== null) cand.sort((a, b) => Math.abs(a.qty - qty) - Math.abs(b.qty - qty));
      put(cand[0], price, total); out.byName++;
    } else later.push({ row: r + 1, name, unit, price, total });
  }
  const tokens = new Map([...free].map((k) => [k, new Set(norm(byKey.get(k)!.name).split(" "))]));
  for (const x of later) {
    const t = new Set(norm(x.name).split(" "));
    let best: string | null = null, score = 0.8;
    for (const k of free) { const l = byKey.get(k)!; if (x.unit && normUnit(l.unit) !== x.unit) continue; const s = dice(t, tokens.get(k)!); if (s >= score && (best === null || s > score)) { best = k; score = s; } }
    if (best) { const l = byKey.get(best)!; put(l, x.price, x.total); out.similar.push({ row: x.row, from: x.name, to: l.name }); }
    else out.unmatched.push({ row: x.row, name: x.name });
  }
  out.missing = lines.filter((l) => l.qty > 0 && out.prices[l.key] === undefined).length;
  return out;
}

export type BidStatus = "wajar" | "klarifikasi" | "melebihi" | "kosong";
export interface BidEval {
  bid: Bid; /** Sebelum PPN, terkoreksi aritmatik (harga satuan × volume RAB). */ subtotal: number; total: number;
  /** Selisih koreksi: terkoreksi − jumlah tertulis, hanya baris yang mencantumkan jumlah. */ arithmetic: number; arithmeticRows: number;
  pctHps: number; missing: CostLine[]; /** Nilai HPS item yang tidak ditawar (sebelum PPN). */ missingValue: number;
  /** Total setelah item kosong diisi harga HPS agar sebanding (termasuk PPN). */ leveled: number;
  unbalanced: { line: CostLine; price: number; pct: number }[]; status: BidStatus; bond: number; rank: number | null;
}
export interface BidEvaluation { hps: number; bids: BidEval[]; /** Total bila tiap item memakai penawaran terendah. */ bestMix: number | null }

export function evaluateBids(m: CostMatrix, bids: readonly Bid[]): BidEvaluation {
  const hps = m.totals.total, lines = m.lines.filter((l) => l.qty > 0);
  const evals = bids.map((bid): BidEval => {
    let subtotal = 0, total = 0, arithmetic = 0, arithmeticRows = 0, missingValue = 0, missTaxed = 0;
    const missing: CostLine[] = [], unbalanced: BidEval["unbalanced"] = [];
    for (const l of lines) {
      const price = bidPrice(bid, l), tf = m.taxFactor(l);
      if (price === undefined) { missing.push(l); missingValue += l.total; missTaxed += l.total * tf; continue; }
      const v = price * l.qty;
      subtotal += v; total += v * tf;
      const st = bid.stated[l.key] ?? bid.stated[lineKey(SINGLE, l.id)];
      // Toleransi 1 rupiah + 0,005% karena berkas peserta lazim membulatkan jumlah.
      if (st !== undefined && Math.abs(st - v) > 1 + Math.abs(v) * 5e-5) { arithmetic += v - st; arithmeticRows++; }
      if (l.price > 0 && price > (l.price * UNBALANCED_PCT) / 100 + 0.005) unbalanced.push({ line: l, price, pct: (price / l.price) * 100 });
    }
    const pctHps = hps > 0 ? (total / hps) * 100 : 0;
    const status: BidStatus = total <= 0 ? "kosong" : total > hps + 1 ? "melebihi" : pctHps < LOW_BID_PCT ? "klarifikasi" : "wajar";
    unbalanced.sort((a, b) => b.pct - a.pct);
    return { bid, subtotal, total, arithmetic, arithmeticRows, pctHps, missing, missingValue, leveled: total + missTaxed, unbalanced, status, bond: ((status === "klarifikasi" ? hps : total) * BOND_PCT) / 100, rank: null };
  });
  evals.filter((e) => e.status === "wajar" || e.status === "klarifikasi").sort((a, b) => a.total - b.total).forEach((e, i) => { e.rank = i + 1; });
  let bestMix: number | null = null;
  if (bids.length) {
    bestMix = 0;
    for (const l of lines) {
      const ps = bids.map((b) => bidPrice(b, l)).filter((x): x is number => x !== undefined && x > 0);
      bestMix += (ps.length ? Math.min(...ps) : l.price) * l.qty * m.taxFactor(l);
    }
  }
  return { hps, bids: evals, bestMix };
}
