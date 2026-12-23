// Katalog kolom lembar RAB + utilitas salin/tempel/validasi impor (murni, dapat diuji terpisah).
import { AHSP_MAP, AHSP_LIST } from "@/data/master";
import { ahspByCode, ahspCalc, ohpPct, projectAhsp, type Computed, type Row } from "@/domain/compute";
import { exportTaxMarker } from "./exportFiles";
import { fmt } from "@/core/format";
import { parseNumeric } from "@/domain/formula";
import type { Project } from "@/domain/types";

export type CellBox = { r0: number; c0: number; r1: number; c1: number };
export interface CellRef {
  id: string;
  col: string;
}
export interface SelBox {
  a: CellRef;
  b: CellRef;
}
export interface GridSel {
  boxes: SelBox[];
  active: CellRef;
}

export interface ColDef {
  k: string;
  t: string;
  tip?: string;
  w: number;
  num?: boolean;
  editable: "cell" | "none" | "append";
  /** Tampilkan di mode default */
  def?: boolean;
  /** Seleksi sel penuh (untuk delete/isi) hanya di kolom yang bisa diedit */
}

/** Urutan kolom bawaan; kolom di luar daftar tidak pernah tersedia. */
export const ALL_COLS: ColDef[] = [
  { k: "no", t: "No", tip: "Nomor struktur (otomatis)", w: 58, editable: "none", def: true },
  { k: "wbs", t: "Kode WBS", tip: "Kode struktur pekerjaan", w: 78, editable: "none" },
  { k: "code", t: "Kode Pekerjaan", tip: "Kode pekerjaan bebas (opsional)", w: 96, editable: "cell" },
  { k: "name", t: "Uraian Pekerjaan", tip: "Uraian pekerjaan — Enter / F2 untuk mengubah", w: 320, editable: "cell", def: true },
  { k: "ahsp", t: "Kode AHSP", tip: "Kode analisa harga; satu kode boleh dipakai di banyak pekerjaan", w: 84, editable: "cell", def: true },
  { k: "unit", t: "Sat", tip: "Satuan", w: 48, editable: "cell", def: true },
  { k: "vol", t: "Volume", tip: "Volume: input langsung, rumus (=…), atau rincian di Lembar Volume", w: 104, num: true, editable: "cell", def: true },
  { k: "price", t: "Harga Satuan (Rp)", tip: "Harga satuan: dari AHSP atau harga langsung", w: 138, num: true, editable: "cell", def: true },
  { k: "total", t: "Jumlah Harga (Rp)", tip: "Volume × harga satuan", w: 146, num: true, editable: "none", def: true },
  { k: "bobot", t: "Bobot", tip: "% terhadap total pekerjaan", w: 62, num: true, editable: "none", def: true },
  { k: "vsource", t: "Sumber Volume", tip: "Input langsung / Rincian / Model BIM", w: 96, editable: "none" },
  { k: "psource", t: "Sumber Harga", tip: "AHSP / Harga langsung / Rumus / Kode bebas; tanda ? = AHSP tidak ditemukan", w: 84, editable: "none" },
  { k: "status", t: "Validasi", tip: "Status pemeriksaan data", w: 54, editable: "none" },
  { k: "tax", t: "Status Pajak", tip: "PPN, atau NONPPN bila Item.source memuat token persis [NONPPN]", w: 66, editable: "none" },
  { k: "loc", t: "Lokasi", tip: "Lokasi pekerjaan (opsional)", w: 96, editable: "cell" },
  { k: "level", t: "Level", tip: "Tingkat hierarki (bab = 0)", w: 46, num: true, editable: "none" },
  { k: "note", t: "Catatan", tip: "Cuplikan catatan pekerjaan", w: 150, editable: "none" },
  { k: "cat", t: "Kategori", tip: "Kategori bebas (opsional)", w: 110, editable: "cell" },
];
export const COL_MAP = new Map(ALL_COLS.map((c) => [c.k, c]));
export const EDITABLE_COLS = new Set(ALL_COLS.filter((c) => c.editable === "cell").map((c) => c.k));
/** Satuan umum: datalist kolom Sat dan pesan eksplisit "LS adalah satuan, bukan AHSP". */
export const UNIT_TOKENS = ["m³", "m²", "m'", "kg", "unit", "bh", "ttk", "ls", "set", "bln", "OH"];

/**
 * I-PF-07 (J): keputusan tombol Delete di grid. Delete polos = hapus isi sel;
 * Ctrl/⌘+Delete = biarkan perintah global "Hapus Baris" (rab.delete) berjalan.
 */
export function gridDeleteKeyAction(e: { key: string; ctrlKey?: boolean; metaKey?: boolean }): "clear" | "command" | null {
  if (e.key !== "Delete") return null;
  return e.ctrlKey || e.metaKey ? "command" : "clear";
}

/** Nilai kanonis per baris dari respons versioned (L95): bila vmap diberikan, salin/tempel grid memakai angka kanonis yang sama dengan tampilan, bukan legacy. */
export interface CellVerValue { qty: number; hsp: number; amount: number }

/** Nilai mentah sel untuk salin/formula — nilai presisi, bukan tampilan. */
export function cellRaw(r: Row, col: string, p: Project, vmap?: Map<string, CellVerValue>): string {
  const ver = vmap?.get(r.id);
  switch (col) {
    case "no":
      return r.no;
    case "wbs":
      return r.path;
    case "code":
      return r.item.code ?? "";
    case "name":
      return r.name;
    case "ahsp":
      return r.ahsp;
    case "unit":
      return r.unit;
    case "vol": {
      if (r.type === "group") return "";
      if (ver) return String(ver.qty).replace(".", ",");
      const it = r.item;
      if (it.vol?.length) return String(r.volume).replace(".", ",");
      return it.qtyExpr ?? String(it.qty ?? 0).replace(".", ",");
    }
    case "price": {
      if (r.type === "group") return "";
      if (ver) return String(Math.round(ver.hsp * 100) / 100).replace(".", ",");
      const it = r.item;
      // Hanya AHSP dikenal yang harganya berasal dari analisa; kode AHSP asing tidak
      // boleh menyembunyikan harga langsung yang tersimpan.
      if (r.ahsp && ahspByCode(p, r.ahsp)) return String(Math.round(r.price * 100) / 100).replace(".", ",");
      return it.priceExpr ?? (it.price === undefined ? "" : String(it.price).replace(".", ","));
    }
    case "total":
      return String(ver ? ver.amount : r.total).replace(".", ",");
    case "bobot":
      return "";
    case "vsource":
      return r.src === "bim" ? "Model BIM" : r.src === "rinci" ? "Rincian Volume" : "Input langsung";
    case "psource":
      if (r.ahsp) {
        if (ahspByCode(p, r.ahsp)) return "AHSP";
        return r.item.price !== undefined ? "Langsung ?" : r.item.priceExpr ? "Rumus ?" : "AHSP ?";
      }
      if (r.item.priceExpr) return "Rumus";
      if (r.item.price !== undefined) return "Harga langsung";
      if (r.item.code) return "Kode bebas";
      return "";
    case "tax":
      return exportTaxMarker(r.item);
    case "loc":
      return r.item.loc ?? "";
    case "level":
      return String(r.level);
    case "note":
      return p.notes?.[r.id] ?? "";
    case "cat":
      return r.item.cat ?? "";
    default:
      return "";
  }
}

/** Nilai yang ditampilkan pengguna (read-only view). Dengan vmap (L95), angka dari baris kanonis. */
export function cellDisplay(r: Row, col: string, p: Project, total: number, vmap?: Map<string, CellVerValue>): string {
  const ver = vmap?.get(r.id);
  switch (col) {
    case "vol":
      return fmt(ver ? ver.qty : r.volume, 2);
    case "price":
      return fmt(ver ? ver.hsp : r.price, 2);
    case "total":
      return fmt(ver ? ver.amount : r.total, 2);
    case "bobot":
      return total > 0 ? fmt(((ver ? ver.amount : r.total) / total) * 100, 2) : "";
    default:
      return cellRaw(r, col, p, vmap);
  }
}

export const cellPrecision = (r: Row, col: string) => (col === "vol" ? r.volume : col === "price" ? r.price : col === "total" ? r.total : null);

/** TSV dari seleksi (bounding box yang mencakup semua kotak terpilih). */
export function selToTSV(rows: Row[], visIndex: Map<string, number>, sel: GridSel, p: Project, cols: string[], vmap?: Map<string, CellVerValue>): string {
  let minR = Infinity;
  let maxR = -1;
  const colSet = new Set<string>();
  for (const b of sel.boxes) {
    const i0 = visIndex.get(b.a.id);
    const i1 = visIndex.get(b.b.id);
    if (i0 === undefined || i1 === undefined) continue;
    minR = Math.min(minR, i0, i1);
    maxR = Math.max(maxR, i0, i1);
    const ci0 = cols.indexOf(b.a.col);
    const ci1 = cols.indexOf(b.b.col);
    const cMin = Math.min(ci0, ci1);
    const cMax = Math.max(ci0, ci1);
    for (let i = cMin; i <= cMax; i++) colSet.add(cols[i]);
  }
  if (!isFinite(minR)) return "";
  const cs = cols.filter((c) => colSet.has(c));
  const lines: string[] = [];
  for (let i = minR; i <= maxR; i++) {
    const r = rows[i];
    if (!r) continue;
    lines.push(cs.map((c) => cellRaw(r, c, p, vmap)).join("\t"));
  }
  return lines.join("\n");
}

// ---------- Pencarian AHSP bersama (ketik sel, tempel, database, panel katalog) ----------
// Satu himpunan: master bawaan + customAhsp proyek. Dedup per kode dengan proyek menang
// (konsisten ahspByCode). Pemilih sel lama hanya membaca himpunan ini; pemeriksaan tempel
// sebelumnya hanya membaca AHSP_MAP bawaan sehingga kode proyek valid tampak asing (P0.3).
export const AHSP_HIT_LIMIT = 8;

export interface AhspHit {
  code: string;
  name: string;
  unit: string;
  origin: "master" | "proyek";
}

export function matchAhspQuery(code: string, name: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  return !q || code.toLowerCase().includes(q) || name.toLowerCase().includes(q);
}

const unifiedCache = new WeakMap<object, AhspHit[]>();
type CustomAhspList = NonNullable<Project["customAhsp"]>;
const EMPTY_CUSTOM_LIST: CustomAhspList = [];

function unifiedAhsp(p: Project | null | undefined): AhspHit[] {
  // Cache per identitas array customAhsp (transaksi selalu membuat array baru saat berubah):
  // pencarian berulang saat mengetik tidak membangun ulang daftar gabungan tiap keystroke.
  const key: object = (p?.customAhsp as CustomAhspList | undefined) ?? EMPTY_CUSTOM_LIST;
  const hit = unifiedCache.get(key);
  if (hit) return hit;
  const custom = new Set((p?.customAhsp ?? []).map((a) => a.code));
  const byCode = new Map<string, AhspHit>();
  for (const a of projectAhsp(p ?? null)) {
    byCode.set(a.code, { code: a.code, name: a.name, unit: a.unit, origin: custom.has(a.code) ? "proyek" : "master" });
  }
  const out = [...byCode.values()];
  unifiedCache.set(key, out);
  return out;
}

export function searchAhsp(p: Project | null | undefined, query: string, limit: number = AHSP_HIT_LIMIT): AhspHit[] {
  const lim = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : AHSP_HIT_LIMIT;
  const hits = unifiedAhsp(p).filter((h) => matchAhspQuery(h.code, h.name, query));
  const q = query.trim().toUpperCase();
  if (q) hits.sort((a, b) => Number(b.code.toUpperCase() === q) - Number(a.code.toUpperCase() === q));
  return hits.slice(0, lim);
}

export function findAhspHit(p: Project | null | undefined, code: string): AhspHit | null {
  const c = code.trim().toUpperCase().replace(/\s+/g, "");
  if (!c) return null;
  return unifiedAhsp(p).find((h) => h.code.toUpperCase() === c) ?? null;
}

export type AhspPasteToken = { action: "commit"; code: string } | { action: "edit"; code: string; reason: string };

/** Keputusan tempel satu sel ke kolom AHSP: dikenal → commit; asing → editor tanpa commit (alasan tampil). */
export function resolveAhspPasteToken(p: Project | null | undefined, token: string): AhspPasteToken {
  const t = token.trim().toUpperCase().replace(/\s+/g, "");
  const hit = t ? findAhspHit(p, t) : null;
  if (hit) return { action: "commit", code: hit.code };
  return { action: "edit", code: t, reason: `Kode AHSP "${t || token.trim()}" tidak dikenal di database proyek — periksa kembali atau pilih dari daftar` };
}

/** Keyboard pemilih AHSP sebagai keputusan murni (dipakai CellEditor; diuji tanpa DOM). */
export function nextAhspPickerKey(
  e: { key: string },
  s: { hi: number; count: number },
  open: boolean,
  canPick: boolean,
): { hi: number; open: boolean; pick: boolean; closePop: boolean } {
  const count = Math.max(0, Math.floor(s.count) || 0);
  const hi = count ? Math.max(0, Math.min(count - 1, Math.floor(s.hi) || 0)) : 0;
  const isOpen = !!(open && count > 0);
  if (e.key === "ArrowDown") return { hi: isOpen ? Math.min(count - 1, hi + 1) : hi, open: count > 0, pick: false, closePop: false };
  if (e.key === "ArrowUp") return { hi: isOpen ? Math.max(0, hi - 1) : hi, open: count > 0, pick: false, closePop: false };
  if (e.key === "Enter") return { hi, open: isOpen, pick: !!(canPick && isOpen), closePop: false };
  if (e.key === "Escape") return { hi, open: false, pick: false, closePop: isOpen };
  return { hi, open: isOpen, pick: false, closePop: false };
}

// ---------- Commit keputusan katalog (inti murni; satu mutate() di rabActions) ----------
export interface CatalogCommitDecision {
  rowIds: string[];
  ahspCode?: string;
  /** Harga langsung >0 (tanpa resourceId) atau harga priceOv bila resourceId diisi. */
  price?: number;
  resourceId?: string;
  priceOv?: Record<string, number>;
}

export interface CatalogCommitSkipped {
  rowId: string;
  reason: string;
}

const validPrice = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;

/**
 * Terapkan keputusan katalog ke salinan proyek (proyek asal tidak berubah).
 * Hanya baris dalam keputusan yang disentuh; ID/volume/rumus utuh. Harga tidak sah
 * ditolak per-d keputusan (tidak pernah ditulis sebagai nol); baris kelompok dan kode
 * asing di jalur panel masuk `skipped` beralasan. Bila tak ada perubahan, kembalikan
 * referensi proyek asal agar pemanggil dapat melewatkan transaksi undo.
 */
export function applyCatalogDecisionsToProject(
  p: Project,
  decisions: CatalogCommitDecision[],
): { project: Project; appliedRowIds: string[]; skipped: CatalogCommitSkipped[] } {
  let items = p.items;
  let priceOv = p.priceOv;
  const ensureItems = () => { if (items === p.items) items = [...p.items]; };
  const ensureOv = () => { if (priceOv === p.priceOv) priceOv = { ...(p.priceOv ?? {}) }; };
  const applied = new Set<string>();
  const skipped: CatalogCommitSkipped[] = [];
  const idxOf = (id: string) => items.findIndex((it) => it.id === id);

  for (const d of decisions) {
    const rowIds = [...new Set(d.rowIds ?? [])];
    const ahspCode = d.ahspCode?.trim().toUpperCase().replace(/\s+/g, "") || undefined;
    const hit = ahspCode ? findAhspHit(p, ahspCode) : null;
    const hasRowAction = !!ahspCode || (d.price !== undefined && !d.resourceId);
    if (!hasRowAction && rowIds.length) {
      for (const rowId of rowIds) skipped.push({ rowId, reason: "Keputusan katalog kosong" });
    }
    for (const rowId of rowIds) {
      const idx = idxOf(rowId);
      const row = idx >= 0 ? items[idx] : undefined;
      if (!row) { skipped.push({ rowId, reason: "Baris tidak ditemukan" }); continue; }
      if (row.type !== "item") { skipped.push({ rowId, reason: "Baris kelompok tidak memiliki harga satuan" }); continue; }
      const patch: Partial<typeof row> = {};
      let touched = false;
      if (ahspCode) {
        if (!hit) skipped.push({ rowId, reason: `Kode AHSP "${ahspCode}" tidak dikenal di database proyek` });
        else {
          patch.ahsp = hit.code;
          if (!row.unit?.trim()) patch.unit = hit.unit;
          if (!row.name?.trim()) patch.name = hit.name;
          touched = true;
        }
      }
      if (d.price !== undefined && !d.resourceId) {
        if (!validPrice(d.price)) skipped.push({ rowId, reason: "Harga satuan harus berupa angka > 0" });
        else if ((row.ahsp && ahspByCode(p, row.ahsp)) || ahspCode) skipped.push({ rowId, reason: `Baris ber-AHSP ${row.ahsp || ahspCode} — lepas AHSP untuk memakai harga langsung` });
        else { patch.price = d.price; patch.priceExpr = undefined; touched = true; }
      }
      if (touched) {
        ensureItems();
        items[idx] = { ...row, ...patch };
        applied.add(rowId);
      }
    }
    if (d.resourceId && d.price !== undefined) {
      if (validPrice(d.price)) { ensureOv(); priceOv![d.resourceId] = d.price; }
      else skipped.push({ rowId: d.resourceId, reason: "Harga sumber daya harus berupa angka > 0" });
    }
    for (const [rid, v] of Object.entries(d.priceOv ?? {})) {
      if (validPrice(v)) { ensureOv(); priceOv![rid] = v; }
      else skipped.push({ rowId: rid, reason: "Harga sumber daya harus berupa angka > 0" });
    }
  }

  const changed = items !== p.items || priceOv !== p.priceOv;
  return {
    project: changed ? { ...p, items, ...(priceOv !== p.priceOv ? { priceOv } : {}) } : p,
    appliedRowIds: [...applied],
    skipped,
  };
}

// ---------- Analisis tempelan dari Excel ----------
export type RowStatus = "ok" | "warn" | "error" | "empty";
export interface PasteCell {
  /** index kolom sumber (0=uraian, 1=satuan, 2=volume, 3=harga, 4=AHSP) */
  col: number;
  raw: string;
}
export interface PasteRow {
  n: number; // nomor baris sumber (1-based)
  status: RowStatus;
  name: string;
  unit: string;
  volRaw: string;
  vol: number | null;
  volErr?: string;
  priceRaw: string;
  price: number | null;
  priceErr?: string;
  ahsp: string;
  ahspUnknown: boolean;
  /** Asal kode dikenal pada himpunan pencarian bersama; undefined bila kode kosong/tak dikenal. */
  ahspOrigin?: "master" | "proyek";
  skip: boolean;
  reason: string[];
  /** Tingkat kelompok (0 = bab) bila baris ini judul bab/sub-bab dari BoQ berjudul kolom. */
  group?: number;
  /** Tingkat pekerjaan di bawah kelompok terakhir; kosong = mengikuti baris tujuan. */
  level?: number;
}

export interface PasteAnalysis {
  /** Identitas unik setiap hasil analisis — komponen pratinjau membedakan tempelan baru dari yang lama (termasuk yang sudah dibatalkan) berdasarkan identitas ini/objeknya, BUKAN jumlah baris atau hitungan status. */
  id: string;
  rows: PasteRow[];
  nError: number;
  nWarn: number;
  nOk: number;
  nEmpty: number;
  /** kolom tempelan melebar ke kkolom yang tidak dikenal — hanya dipakai untuk informasi */
  notes: string[];
}

/** Parse angka harga tempelan Excel: mendukung awalan opsional "Rp" / "Rp.". */
export function parsePastePrice(raw: string) {
  const cleaned = raw.trim().replace(/^rp\.?\s*/i, "");
  return parseNumeric(cleaned);
}

/**
 * Evaluasi ulang status dan daftar alasan satu baris pratinjau tempel (dipakai saat impor & saat pengguna menyunting baris).
 * `p` diberikan → kode dikenal mengikuti pencarian bersama (master + customAhsp proyek, sama seperti pemilih sel).
 * Tanpa `p` → fallback bawaan AHSP_MAP untuk pemanggil lama di luar grid.
 */
export function recheckPasteRow(r: PasteRow, p?: Project | null): PasteRow {
  // Judul kolom dan baris jumlah yang sengaja dilewati tetap membawa alasannya, bukan ditandai galat.
  if (r.skip && r.status === "empty") return r;
  if (r.group !== undefined && !r.unit.trim() && !r.volRaw.trim() && !r.priceRaw.trim() && !r.ahsp.trim()) return { ...r, status: r.name.trim() ? "ok" : "empty" };
  const out: PasteRow = { ...r, ahsp: r.ahsp.toUpperCase().replace(/\s+/g, ""), reason: [] };
  if (out.status === "empty" && !out.name.trim() && !out.unit.trim() && !out.volRaw.trim() && !out.priceRaw.trim() && !out.ahsp) {
    out.reason = r.reason.filter((m) => /header/i.test(m));
    return out;
  }
  out.vol = null;
  out.volErr = undefined;
  out.price = null;
  out.priceErr = undefined;
  out.ahspUnknown = false;
  if (!out.name.trim() && (out.volRaw.trim() || out.priceRaw.trim())) {
    out.reason.push("Uraian kosong padahal nilai terisi");
  }
  if (out.volRaw.trim()) {
    const v = parseNumeric(out.volRaw);
    if (v.ok) out.vol = v.value;
    else {
      out.volErr = v.error ? v.message : "tidak valid";
      out.reason.push(`Volume "${out.volRaw}" tidak valid`);
    }
  }
  if (out.priceRaw.trim()) {
    const v = parsePastePrice(out.priceRaw);
    if (v.ok) out.price = v.value;
    else {
      out.priceErr = v.error ? v.message : "tidak valid";
      out.reason.push(`Harga "${out.priceRaw}" tidak valid`);
    }
  }
  const ahspHit = out.ahsp ? (p ? findAhspHit(p, out.ahsp) : AHSP_MAP.has(out.ahsp) ? { origin: "master" as const } : null) : null;
  out.ahspOrigin = ahspHit?.origin;
  if (out.ahsp && !ahspHit) {
    out.ahspUnknown = true;
    out.reason.push(`Kode AHSP "${out.ahsp}" tidak ada di database proyek (tidak diterapkan sebagai AHSP; dapat tersimpan sebagai Kode Pekerjaan)`);
  }
  const hasHard = !!out.volErr || !!out.priceErr || (!out.name.trim() && (out.vol !== null || out.price !== null));
  out.status = hasHard ? "error" : out.reason.length ? "warn" : "ok";
  return out;
}

// catatan: kolom 4 (kalau ada) dianggap kode AHSP
let pasteSeq = 0;
export function analyzePaste(text: string, p?: Project | null): PasteAnalysis {
  const boq = analyzeBoqTable(text, p);
  if (boq) return boq;
  const id = `paste-${++pasteSeq}-${Date.now().toString(36)}`;
  const lines = text.split(/\r?\n/);
  const rows: PasteRow[] = [];
  const notes: string[] = [];
  let nError = 0;
  let nWarn = 0;
  let nOk = 0;
  let nEmpty = 0;
  lines.forEach((line) => {
    const rawTokens = line.split("\t").map((t) => t.trim());
    const toks = [...rawTokens];
    while (toks.length && toks[toks.length - 1] === "") toks.pop();
    const filled = toks.filter(Boolean);
    const base: PasteRow = { n: rows.length + 1, status: "ok", name: "", unit: "", volRaw: "", vol: null, priceRaw: "", price: null, ahsp: "", ahspUnknown: false, skip: false, reason: [] };
    if (!filled.length) {
      base.status = "empty";
      base.skip = true;
      rows.push(base);
      nEmpty++;
      return;
    }
    const [c0 = "", c1 = "", c2 = "", c3 = "", c4 = ""] = toks;
    // Heuristik: baris header
    if (/^(uraian|pekerjaan|deskripsi|lanjutan|no\.?|no$|nama)/i.test(filled[0]) && /^(sat|satuan|vol|volume|harga|jumlah)/i.test(filled[1] ?? "")) {
      base.status = "empty";
      base.skip = true;
      base.reason.push("Baris header terdeteksi — dilewati otomatis");
      rows.push(base);
      notes.push(`Baris ${base.n}: header dilewati`);
      nEmpty++;
      return;
    }
    base.name = c0;
    base.unit = c1;
    base.volRaw = c2;
    base.priceRaw = c3;
    base.ahsp = c4;
    const checked = recheckPasteRow(base, p);
    if (checked.status === "error") {
      // skip SENGAJA false: baris bermasalah tidak boleh diam-diam dilewati.
      // Pengguna wajib memperbaikinya atau mencentang "Lewati" secara eksplisit
      // (per baris atau lewat "Lewati semua baris bermasalah") sebelum tombol Terapkan aktif.
      checked.skip = false;
      nError++;
    } else if (checked.status === "warn") {
      nWarn++;
    } else {
      nOk++;
    }
    rows.push(checked);
  });
  return { id, rows, nError, nWarn, nOk, nEmpty, notes };
}

const BOQ_NAME = /^(uraian|deskripsi|description|nama pekerjaan|jenis pekerjaan|item pekerjaan)/i;
const BOQ_SUM = /^(sub\s*-?\s*)?(jumlah|total)\b|^(grand total|ppn|pajak|pembulatan|dibulatkan|terbilang|real cost)\b/i;
/**
 * Tabel BoQ yang memiliki judul kolom: urutan kolom bebas (No, Uraian, Kode, Satuan, Volume, Harga, Jumlah …).
 * Baris tanpa satuan/volume/harga menjadi bab; baris jumlah/PPN dilewati. Null = bukan tabel berjudul → aturan lama.
 */
function analyzeBoqTable(text: string, p?: Project | null): PasteAnalysis | null {
  const grid = text.split(/\r?\n/).map((l) => l.split("\t").map((t) => t.trim().replace(/^"([\s\S]*)"$/, "$1")));
  const h = grid.slice(0, 40).findIndex((r) => r.some((c) => BOQ_NAME.test(c)) && r.some((c) => /^(vol|volume|kuantitas|qty|harga)/i.test(c)));
  if (h < 0) return null;
  const at = (re: RegExp, no?: RegExp) => grid[h].findIndex((c) => re.test(c) && !(no && no.test(c)));
  const col = { no: at(/^(no|nomor)\b/i), name: at(BOQ_NAME), unit: at(/^(sat|satuan|unit)\.?$/i), vol: at(/^(vol|volume|kuantitas|qty)\b/i), price: at(/^harga\s*(satuan)?\b|^unit price/i, /jumlah|total/i), ahsp: at(/ahsp|kode analisa|^analisa/i) };
  // Susunan baku aplikasi (Uraian, Satuan, Volume, Harga, AHSP) tetap memakai aturan lama yang ketat.
  if (col.name === 0 && col.unit === 1 && col.vol === 2 && (col.price === 3 || col.price < 0)) return null;
  const rows: PasteRow[] = [];
  let sub = -1, summed = 0, groups = 0;
  grid.forEach((r, i) => {
    const g = (k: number) => (k >= 0 ? (r[k] ?? "") : "");
    const base: PasteRow = { n: i + 1, status: "ok", name: g(col.name), unit: g(col.unit), volRaw: g(col.vol), vol: null, priceRaw: g(col.price), price: null, ahsp: g(col.ahsp), ahspUnknown: false, skip: false, reason: [] };
    const off = (why: string) => { rows.push({ ...base, status: "empty", skip: true, reason: why ? [why] : [] }); };
    if (i <= h) return off(i === h ? "Baris header dikenali" : "Di atas judul kolom");
    if (!r.some(Boolean)) return off("");
    if (/^\(?\d*\)?$/.test(base.name) && !base.unit.match(/[a-z]/i)) return off("Nomor kolom");
    if (!base.unit && [base.name, ...r].some((c) => BOQ_SUM.test(c))) { summed++; return off("Baris jumlah — dihitung sendiri oleh aplikasi"); }
    const bare = !base.unit && !base.ahsp && !(parseNumeric(base.volRaw).value) && !(parsePastePrice(base.priceRaw).value);
    if (bare && base.name) {
      const no = g(col.no).replace(/[.)]+$/, ""), top = sub < 0 || /^([IVXLC]+|[A-Z])$/.test(no);
      sub = top ? 0 : 1; groups++;
      rows.push({ ...base, volRaw: "", priceRaw: "", group: sub, reason: [sub ? "Sub-bab" : "Bab"] });
      return;
    }
    const x = recheckPasteRow(base, p);
    rows.push({ ...x, skip: false, level: sub + 1 });
  });
  const n = (s: RowStatus) => rows.filter((r) => r.status === s).length;
  return { id: `paste-${++pasteSeq}-${Date.now().toString(36)}`, rows, nError: n("error"), nWarn: n("warn"), nOk: n("ok"), nEmpty: n("empty"), notes: [`Judul kolom dikenali di baris ${h + 1}`, ...(groups ? [`${groups} bab/sub-bab`] : []), ...(summed ? [`${summed} baris jumlah dilewati`] : [])] };
}

export interface PasteSubtotal {
  /** Jumlah baris yang diketahui; null bila harga satuan belum valid (draf — tidak pernah 0 senyap). */
  amount: number | null;
  draft: boolean;
  reason?: string;
}

/**
 * Subtotal satu baris pratinjau tempel (R5). Harga satuan mengikuti jalur terapkan/compute:
 * AHSP dikenal -> total analisa (bila komponen/koefisien/harga komponen sah); kode asing
 * dengan harga langsung -> harga langsung; selain itu draf beralasan, bukan Rp0.
 */
export function pasteRowSubtotal(r: PasteRow, p?: Project | null): PasteSubtotal {
  if (r.skip || r.status === "error" || r.status === "empty") return { amount: null, draft: false };
  if (r.group !== undefined && !r.unit && r.vol === null && r.price === null) return { amount: null, draft: false };
  const vol = r.vol ?? 0;
  if (!Number.isFinite(vol)) return { amount: null, draft: true, reason: "Volume tidak sah" };
  const draft = (reason: string): PasteSubtotal => ({ amount: null, draft: true, reason });
  let pr: number;
  if (r.ahsp) {
    const calc = ahspCalc(r.ahsp, p ? ohpPct(p) : 0, p?.priceOv ?? {}, p);
    if (calc) {
      const problems: string[] = [];
      if (calc.empty) problems.push(`AHSP ${r.ahsp} belum memiliki komponen`);
      if (calc.missing.length) problems.push(`Komponen AHSP hilang: ${calc.missing.join(", ")}`);
      if (calc.badCoef.length) problems.push(`Koefisien tidak sah: ${calc.badCoef.join(", ")}`);
      if (calc.badPrice.length) problems.push(`Harga efektif komponen tidak positif: ${calc.badPrice.join(", ")}`);
      if (calc.allZeroCoef) problems.push(`Semua koefisien AHSP ${r.ahsp} nol`);
      if (problems.length) return draft(problems.join("; "));
      if (!(calc.total > 0) || !Number.isFinite(calc.total)) return draft(`Harga satuan AHSP ${r.ahsp} tidak sah`);
      pr = calc.total;
    } else if (r.price !== null && r.price > 0) {
      pr = r.price;
    } else {
      return draft(`Kode AHSP "${r.ahsp}" tidak diketahui di database proyek — harga satuan belum ada`);
    }
  } else if (r.price !== null) {
    if (!(r.price > 0)) return draft("Harga satuan nol/tidak sah — isi harga > 0 atau pilih AHSP");
    // Mesin resmi menambahkan overhead & profit pada harga langsung; pratinjau harus sama dengan hasil di RAB.
    pr = r.price * (1 + (p ? ohpPct(p) : 0) / 100);
  } else {
    return draft("Harga satuan belum diisi — ketik harga langsung atau pilih AHSP");
  }
  const amount = vol * pr;
  return Number.isFinite(amount) ? { amount, draft: false } : draft("Jumlah baris tidak sah");
}

/** Total pratinjau: hanya baris yang diketahui dijumlahkan; `complete=false` berarti label draf wajib tampil. */
export function pastePreviewTotals(
  rows: PasteRow[],
  p?: Project | null,
): { knownTotal: number; knownCount: number; draftCount: number; complete: boolean } {
  let knownTotal = 0;
  let knownCount = 0;
  let draftCount = 0;
  for (const r of rows) {
    if (r.skip || r.status === "error" || r.status === "empty") continue;
    const s = pasteRowSubtotal(r, p);
    if (s.amount !== null) {
      knownTotal += s.amount;
      knownCount++;
    } else if (s.draft) draftCount++;
  }
  return { knownTotal, knownCount, draftCount, complete: draftCount === 0 };
}

/** Baris terlihat terdekat dari `currentId` menurut urutan semua baris (tampilan/keyboard saat filter menyembunyikan sel aktif). */
export function nearestVisibleRowId(allIds: string[], visibleIds: string[], currentId: string | null | undefined): string | null {
  if (!visibleIds.length) return null;
  if (currentId && visibleIds.includes(currentId)) return currentId;
  const pos = currentId ? allIds.indexOf(currentId) : -1;
  if (pos >= 0) {
    const vis = new Set(visibleIds);
    for (let i = pos + 1; i < allIds.length; i++) if (vis.has(allIds[i])) return allIds[i];
    for (let i = pos - 1; i >= 0; i--) if (vis.has(allIds[i])) return allIds[i];
  }
  return visibleIds[0];
}

/** Estimasi HSP unit dari analisa (untuk tampilan picker). */
export const ahspPrice = (code: string, ohpPctValue: number) => ahspCalc(code, ohpPctValue)?.total ?? 0;
export { AHSP_LIST };
