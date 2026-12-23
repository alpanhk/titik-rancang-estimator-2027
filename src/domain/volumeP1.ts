// P1 (A1) — FONDASI MODEL & IDENTITAS VOLUME.
// Kontrak wajib seluruh agen P2–P9: P/agen/1/api.md.
//
// Prinsip:
// - Murni: tidak ada React/store, tidak mengubah masukan, tidak ada efek samping.
// - Aditif: semua medan baru opsional sehingga proyek lama (skema 6/7, 02) tetap sah.
// - Identitas stabil TERPISAH dari nomor cetak dan dari ID parameter katalog:
//   id kolom tidak berubah saat rename/geser/sembunyikan; nomor struktur ("I·1")
//   hanya untuk tampilan dan dihitung ulang dari posisi.
// - Tidak ada eval/kode dari data pengguna.
//
// Arah dependensi: volumeP1 boleh mengimpor types, volume (rumus lama), multiO, compute.
// volume/multiO/compute TIDAK boleh mengimpor volumeP1 (cegah siklus).
import { compute } from "./compute";
import { listSheets, type MultiNode } from "./multiO";
import type {
  ItemMeta,
  Project,
  VolKind,
  VolRef,
  VolRow,
  VolumeCell,
  VolumeColumn,
  VolumeColumnType,
  VolumeSettings,
  VolumeTable,
  VolumeTableRow,
  VolumeTemplate,
  VolumeTemplateInput,
  VolumeTemplateOutput,
  VolumeUnit,
  WorkItem,
} from "./types";
import { VOL_KINDS, volRowValue, volSum } from "./volume";

// ---------- konstanta ----------

/** Skema berkas P: 8. Skema tunggal lama tetap 6 dan multi O tetap 7 selama tanpa data P. */
export const VOLUME_SCHEMA = 8;
/** Urutan medan metadata pekerjaan (urutan tampilan kolom). */
export const VOLUME_META_FIELDS = ["lantai", "zona", "grid", "tipe", "gambar", "revisi", "catatan"] as const;
export type VolumeMetaField = (typeof VOLUME_META_FIELDS)[number];
export const VOLUME_UNITS = ["mm", "cm", "m"] as const;
/** Panjang maksimum satu medan metadata (karakter setelah trim). */
export const VOLUME_MAX_META_LEN = 500;
/** Desimal tampilan maksimum. */
export const VOLUME_MAX_DEC = 6;
export const VOLUME_MAX_TEMPLATES = 200;
export const VOLUME_MAX_TEMPLATE_INPUTS = 32;
export const VOLUME_MAX_TEMPLATE_OUTPUTS = 64;
export const VOLUME_MAX_EXPR_LEN = 1000;
export const VOLUME_MAX_ID_LEN = 200;
/** Batas tabel fleksibel per pekerjaan/tabel. */
export const VOLUME_MAX_TABLES = 64;
export const VOLUME_MAX_COLUMNS = 128;
export const VOLUME_MAX_TABLE_ROWS = 20000;
export const VOLUME_MAX_CELL_RAW = 1000;
export const VOLUME_MAX_CELL_REFS = 256;
export const VOLUME_MAX_UNIT_LEN = 40;
export const VOLUME_MAX_NAME_LEN = 200;
export const VOLUME_MAX_MSG_LEN = 500;
/** Versi bentuk tabel fleksibel (0 = baris lama VolRow[], 1 = VolumeTable). */
export const VOLUME_TABLE_SCHEMA = 1;
export const VOLUME_COLUMN_TYPES = ["number", "text", "choice", "percent", "unit", "formula", "reference", "bim"] as const;
export const VOLUME_CELL_STATUSES = ["ok", "warn", "error", "stale", "empty"] as const;
export const VOLUME_COLUMN_ROLES = ["dimension", "input", "output", "meta"] as const;

export const isVolumeUnit = (v: unknown): v is VolumeUnit => v === "mm" || v === "cm" || v === "m";
export const isValidDec = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= VOLUME_MAX_DEC;
export const isStableId = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= VOLUME_MAX_ID_LEN;
export const isVolumeColumnType = (v: unknown): v is VolumeColumnType =>
  typeof v === "string" && (VOLUME_COLUMN_TYPES as readonly string[]).includes(v);
export const isVolKind = (v: unknown): v is VolKind => typeof v === "string" && Object.prototype.hasOwnProperty.call(VOL_KINDS, v);
/** Tipe kolom yang menyimpan/menyediakan angka keluaran (bukan teks/pilihan murni). */
export const isNumericColumnType = (t: VolumeColumnType): boolean => t !== "text" && t !== "choice";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const finiteAtLeast = (v: unknown, min: number): v is number => typeof v === "number" && isFinite(v) && v >= min;
const textAtMost = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;

// ---------- metadata pekerjaan ----------

/** Buang medan kosong/non-teks dan rapikan spasi; selalu objek baru. */
export function cleanItemMeta(meta: ItemMeta | undefined | null): ItemMeta {
  const out: ItemMeta = {};
  if (!isRecord(meta)) return out;
  for (const f of VOLUME_META_FIELDS) {
    const v = (meta as Record<string, unknown>)[f];
    if (typeof v !== "string") continue;
    const s = v.trim();
    if (s) out[f] = s;
  }
  return out;
}

/**
 * Validasi bentuk metadata dari berkas/impor. Mengembalikan metadata bersih atau
 * pesan galat (string). Hadir-tapi-rusak DITOLAK, tidak dibuang diam-diam.
 */
export function normalizeItemMeta(raw: unknown): ItemMeta | string {
  if (raw === undefined || raw === null) return {};
  if (!isRecord(raw)) return "metadata pekerjaan bukan objek";
  for (const [k, v] of Object.entries(raw)) {
    if (!(VOLUME_META_FIELDS as readonly string[]).includes(k)) return `metadata pekerjaan memuat medan tak dikenal "${k}"`;
    if (v === undefined || v === null) continue;
    if (typeof v !== "string") return `metadata ${k} bukan teks`;
    if (v.length > VOLUME_MAX_META_LEN) return `metadata ${k} melebihi ${VOLUME_MAX_META_LEN} karakter`;
    if (v.includes("\u0000")) return `metadata ${k} memuat karakter NUL`;
  }
  return cleanItemMeta(raw as ItemMeta);
}

/** Gabung metadata: medan dari `over` menang; kosong tidak menghapus nilai dasar. */
export function mergeItemMeta(base?: ItemMeta, over?: ItemMeta): ItemMeta {
  return cleanItemMeta({ ...cleanItemMeta(base), ...cleanItemMeta(over) });
}

/**
 * Metadata efektif satu pekerjaan: warisan leluhur hierarki item (bab → sub → item),
 * lalu metadata sendiri menimpa per medan. Urutan array items menentukan hierarki
 * lewat `level` (aturan yang sama dengan compute/tampilan RAB).
 */
export function inheritedItemMetaWithSources(
  items: readonly WorkItem[],
  itemId: string,
): { meta: ItemMeta; sources: Partial<Record<VolumeMetaField, string>> } {
  const idx = items.findIndex((i) => i.id === itemId);
  const meta: ItemMeta = {};
  const sources: Partial<Record<VolumeMetaField, string>> = {};
  if (idx < 0) return { meta, sources };
  const chain: WorkItem[] = [];
  for (let i = 0; i <= idx; i++) {
    const it = items[i];
    while (chain.length && chain[chain.length - 1].level >= it.level) chain.pop();
    chain.push(it);
  }
  for (const it of chain) {
    const own = cleanItemMeta(it.meta);
    for (const f of VOLUME_META_FIELDS) {
      if (own[f] !== undefined) {
        meta[f] = own[f];
        sources[f] = it.id;
      }
    }
  }
  return { meta, sources };
}

export function inheritedItemMeta(items: readonly WorkItem[], itemId: string): ItemMeta {
  return inheritedItemMetaWithSources(items, itemId).meta;
}

/** Salinan pekerjaan dengan metadata baru; metadata kosong dihapus (bukan {}) agar berkas bersih. */
export function withItemMeta(item: WorkItem, meta: ItemMeta | undefined): WorkItem {
  const clean = cleanItemMeta(meta);
  const { meta: _old, ...rest } = item;
  void _old;
  return Object.keys(clean).length ? { ...rest, meta: clean } : rest;
}

// ---------- identitas ----------

export type VolumeIdKind = "project" | "lokasi" | "gedung" | "sheet" | "bab" | "item" | "rincian";

/** Prefiks yang DISARANKAN untuk id baru; id lama bebas prefiks tetap sah. */
export const VOLUME_ID_PREFIX: Record<VolumeIdKind, string> = {
  project: "P",
  lokasi: "LOK",
  gedung: "GDG",
  sheet: "SHT",
  bab: "BAB",
  item: "WI",
  rincian: "VR",
};

let idSeq = 0;
/** ID stabil baru yang unik terhadap `taken` (bila diberikan). Tidak pernah berubah setelah dibuat. */
export function newVolumeId(kind: VolumeIdKind, taken?: ReadonlySet<string>): string {
  const prefix = VOLUME_ID_PREFIX[kind];
  for (let attempt = 0; attempt < 10000; attempt++) {
    idSeq = (idSeq + 1) % 1296;
    const id = `${prefix}-${Date.now().toString(36).toUpperCase()}${idSeq.toString(36).toUpperCase()}${Math.floor(Math.random() * 1296)
      .toString(36)
      .toUpperCase()}`;
    if (!taken || !taken.has(id)) return id;
  }
  throw new Error(`Tidak dapat membuat ID unik untuk ${kind}`);
}

export interface VolumeIdentity {
  kind: VolumeIdKind;
  id: string;
  /** Lingkup kepemilikan: node sheet RAB (multi) atau id proyek (tunggal). */
  sheetId: string;
  /** Pekerjaan pemilik untuk kind "rincian". */
  itemId?: string;
  name: string;
  /** Nomor cetak bila ada (BUKAN identitas; dihitung dari posisi). */
  printNo?: string;
}

export interface VolumeIdIndex {
  entries: VolumeIdentity[];
  /** Semua entri per id; id boleh sama antar sheet (lingkup terpisah). */
  byId: Map<string, VolumeIdentity[]>;
}

/** Proyek tanpa multiRab, atau Project polos milik sheet (tanpa multiRab bersarang). */
function withoutMulti(p: Project): Project {
  const { multiRab: _m, ...rest } = p;
  void _m;
  return rest;
}

interface SheetEntry {
  sheetId: string;
  name: string;
  project: Project;
  chain: MultiNode[];
}

/** Tampilan satu sheet (aktif atau nonaktif) beserta rantai node Multi-RAB-nya. */
export interface VolumeSheetView {
  sheetId: string;
  name: string;
  project: Project;
  chain: MultiNode[];
}

function nodeChainOf(p: Project, nodeId: string): MultiNode[] {
  const m = p.multiRab;
  if (!m) return [];
  const by = new Map(m.nodes.map((n) => [n.id, n]));
  const out: MultiNode[] = [];
  const seen = new Set<string>();
  let cur = by.get(nodeId);
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    out.unshift(cur);
    cur = cur.parentId ? by.get(cur.parentId) : undefined;
  }
  return out;
}

/** Semua sheet: aktif (root) + sheets nonaktif. Urutan nodes apa adanya; aman untuk multi rusak. */
function allSheetEntries(p: Project): SheetEntry[] {
  const m = p.multiRab;
  if (!m) return [{ sheetId: p.id, name: p.info.name, project: p, chain: [] }];
  const active = withoutMulti(p);
  const out: SheetEntry[] = [];
  const activeNode = m.nodes.find((n) => n.id === m.activeId);
  out.push({ sheetId: m.activeId, name: activeNode?.name ?? m.activeId, project: active, chain: nodeChainOf(p, m.activeId) });
  for (const [k, v] of Object.entries(m.sheets ?? {})) {
    const node = m.nodes.find((n) => n.id === k);
    out.push({ sheetId: k, name: node?.name ?? k, project: v, chain: nodeChainOf(p, k) });
  }
  return out;
}

/** Tampilan sheet urut pohon (sama dengan listSheets); jatuh ke urutan mentah bila multi rusak. */
export function sheetViews(p: Project): VolumeSheetView[] {
  try {
    const ordered = listSheets(p);
    const raw = allSheetEntries(p);
    const byId = new Map(raw.map((s) => [s.sheetId, s]));
    return ordered.map((s) => byId.get(s.node.id) ?? { sheetId: s.node.id, name: s.node.name, project: s.project, chain: nodeChainOf(p, s.node.id) });
  } catch {
    return allSheetEntries(p);
  }
}

const chainLocked = (chain: MultiNode[]): boolean => chain.some((n) => n.locked === true);

/** Indeks identitas seluruh sheet: proyek, node (lokasi/gedung/sheet), item, rincian. */
export function collectVolumeIds(p: Project): VolumeIdIndex {
  const entries: VolumeIdentity[] = [{ kind: "project", id: p.id, sheetId: p.multiRab?.activeId ?? p.id, name: p.info.name }];
  if (p.multiRab) {
    for (const n of p.multiRab.nodes) {
      const kind: VolumeIdKind = n.kind === "rab" ? "sheet" : n.kind;
      entries.push({ kind, id: n.id, sheetId: n.kind === "rab" ? n.id : p.multiRab.activeId, name: n.name });
    }
  }
  for (const sh of allSheetEntries(p)) {
    for (const it of sh.project.items) {
      entries.push({ kind: it.type === "group" ? "bab" : "item", id: it.id, sheetId: sh.sheetId, name: it.name });
      for (const r of it.vol ?? []) entries.push({ kind: "rincian", id: r.id, sheetId: sh.sheetId, itemId: it.id, name: r.ket });
      for (const t of it.volTables ?? [])
        for (const row of t.rows) entries.push({ kind: "rincian", id: row.id, sheetId: sh.sheetId, itemId: it.id, name: `tabel ${t.name}` });
    }
  }
  const byId = new Map<string, VolumeIdentity[]>();
  for (const e of entries) {
    const cur = byId.get(e.id);
    if (cur) cur.push(e);
    else byId.set(e.id, [e]);
  }
  return { entries, byId };
}

/** Nomor cetak struktur RAB untuk satu item (bukan identitas). "" bila tidak ditemukan. */
export function printNumberOf(sheetProject: Project, itemId: string): string {
  try {
    return compute(sheetProject).byId.get(itemId)?.path ?? "";
  } catch {
    return "";
  }
}

/**
 * Identitas satu id di seluruh proyek. Untuk item, nomor cetak dihitung dari posisi
 * (bukan disimpan). Mengembalikan null bila tidak ditemukan.
 */
export function volumeIdentityOf(p: Project, id: string): VolumeIdentity | null {
  if (id === p.id) return { kind: "project", id, sheetId: p.multiRab?.activeId ?? p.id, name: p.info.name };
  const m = p.multiRab;
  if (m) {
    const n = m.nodes.find((x) => x.id === id);
    if (n) {
      const kind: VolumeIdKind = n.kind === "rab" ? "sheet" : n.kind;
      return { kind, id, sheetId: n.kind === "rab" ? n.id : m.activeId, name: n.name };
    }
  }
  for (const sh of allSheetEntries(p)) {
    const it = sh.project.items.find((x) => x.id === id);
    if (it) return { kind: it.type === "group" ? "bab" : "item", id, sheetId: sh.sheetId, name: it.name, printNo: printNumberOf(sh.project, id) };
  }
  for (const sh of allSheetEntries(p)) {
    for (const it of sh.project.items) {
      const r = (it.vol ?? []).find((x) => x.id === id);
      if (r) return { kind: "rincian", id, sheetId: sh.sheetId, itemId: it.id, name: r.ket };
      for (const t of it.volTables ?? []) {
        const row = t.rows.find((x) => x.id === id);
        if (row) return { kind: "rincian", id, sheetId: sh.sheetId, itemId: it.id, name: `tabel ${t.name}` };
      }
    }
  }
  return null;
}

// ---------- konteks lokasi (warisan Multi-RAB) ----------

export interface VolumeNodeInfo {
  id: string;
  name: string;
  kind: "lokasi" | "gedung" | "sheet";
  area?: string;
  locked: boolean;
}

export interface VolumeContext {
  project: { id: string; name: string };
  lokasi?: VolumeNodeInfo;
  gedung?: VolumeNodeInfo;
  sheet: VolumeNodeInfo;
  /** Bab terdekat (grup leluhur tertinggi) pekerjaan. */
  bab?: { id: string; name: string };
  item: { id: string; name: string; unit: string };
  /** Metadata efektif hasil warisan bab → sub → item. */
  meta: ItemMeta;
  /** Dari id pekerjaan mana tiap medan metadata berasal. */
  metaSources: Partial<Record<VolumeMetaField, string>>;
}

const nodeInfo = (n: MultiNode): VolumeNodeInfo => ({
  id: n.id,
  name: n.name,
  kind: n.kind === "rab" ? "sheet" : n.kind,
  ...(n.area ? { area: n.area } : {}),
  locked: n.locked === true,
});

/**
 * Konteks lengkap satu pekerjaan: lokasi/gedung/sheet dari pohon Multi-RAB (diwarisi
 * default) + metadata item. Proyek tunggal: lokasi/gedung kosong, kolom metadata opsional.
 * `sheetId` memilih sheet selain yang aktif (default sheet aktif).
 */
export function volumeContextOf(p: Project, itemId: string, opts?: { sheetId?: string }): VolumeContext | null {
  const views = sheetViews(p);
  const view = opts?.sheetId ? views.find((v) => v.sheetId === opts.sheetId) : views.find((v) => v.sheetId === (p.multiRab?.activeId ?? p.id)) ?? views[0];
  if (!view) return null;
  const items = view.project.items;
  const idx = items.findIndex((i) => i.id === itemId);
  if (idx < 0) return null;
  const item = items[idx];
  if (item.type !== "item") return null;
  // Rantai leluhur item (aturan level sama dengan compute); grup teratas = bab.
  const chainItems: WorkItem[] = [];
  for (let i = 0; i <= idx; i++) {
    while (chainItems.length && chainItems[chainItems.length - 1].level >= items[i].level) chainItems.pop();
    chainItems.push(items[i]);
  }
  const topGroup = chainItems.find((x) => x.type === "group");
  const bab: VolumeContext["bab"] = topGroup ? { id: topGroup.id, name: topGroup.name } : undefined;
  const { meta, sources } = inheritedItemMetaWithSources(items, itemId);
  const chain = view.chain;
  const lokasiNode = [...chain].reverse().find((n) => n.kind === "lokasi");
  const gedungNode = [...chain].reverse().find((n) => n.kind === "gedung");
  const sheetNode = [...chain].reverse().find((n) => n.kind === "rab");
  const sheet: VolumeNodeInfo = sheetNode
    ? { ...nodeInfo(sheetNode), locked: chainLocked(chain) }
    : { id: view.sheetId, name: view.name, kind: "sheet", locked: false };
  return {
    project: { id: p.id, name: p.info.name },
    ...(lokasiNode ? { lokasi: nodeInfo(lokasiNode) } : {}),
    ...(gedungNode ? { gedung: nodeInfo(gedungNode) } : {}),
    sheet,
    ...(bab ? { bab } : {}),
    item: { id: item.id, name: item.name, unit: item.unit ?? "" },
    meta,
    metaSources: sources,
  };
}

// ---------- normalisasi rincian ----------

/** Validasi referensi rincian; VolRef bersih atau pesan galat. */
export function normalizeVolRef(raw: unknown): VolRef | string {
  if (!isRecord(raw)) return "referensi bukan objek";
  for (const k of Object.keys(raw))
    if (!["kind", "id", "itemId", "sheetId", "factor", "op"].includes(k)) return `referensi memuat medan tak dikenal "${k}"`;
  if (raw.kind !== "row" && raw.kind !== "item" && raw.kind !== "sheet") return `jenis referensi "${String(raw.kind)}" tidak dikenal`;
  if (!isStableId(raw.id)) return "id referensi kosong atau bukan teks";
  if (raw.itemId !== undefined && !isStableId(raw.itemId)) return "itemId referensi tidak sah";
  if (raw.sheetId !== undefined && !isStableId(raw.sheetId)) return "sheetId referensi tidak sah";
  if (raw.factor !== undefined && !(finiteAtLeast(raw.factor, 0) && (raw.factor as number) > 0)) return "faktor referensi harus angka > 0";
  if (raw.op !== undefined && raw.op !== "tambah" && raw.op !== "kurang") return `operasi referensi "${String(raw.op)}" tidak dikenal`;
  const out: VolRef = { kind: raw.kind, id: raw.id as string };
  if (raw.itemId !== undefined) out.itemId = raw.itemId as string;
  if (raw.sheetId !== undefined) out.sheetId = raw.sheetId as string;
  if (raw.factor !== undefined) out.factor = raw.factor as number;
  if (raw.op !== undefined) out.op = raw.op as "tambah" | "kurang";
  return out;
}

/** Satuan efektif baris: unit baris atau "m" (data lama). */
export const rowUnit = (r: VolRow): VolumeUnit => r.unit ?? "m";

// ---------- pengaturan & templat ----------

export function cleanVolumeSettings(s: VolumeSettings | undefined | null): VolumeSettings {
  const out: VolumeSettings = {};
  if (!isRecord(s)) return out;
  if (isVolumeUnit(s.unit)) out.unit = s.unit;
  if (isValidDec(s.dec)) out.dec = s.dec;
  return out;
}

export function normalizeVolumeSettings(raw: unknown): VolumeSettings | string {
  if (raw === undefined || raw === null) return {};
  if (!isRecord(raw)) return "pengaturan volume bukan objek";
  for (const [k, v] of Object.entries(raw)) {
    if (k !== "unit" && k !== "dec") return `pengaturan volume memuat medan tak dikenal "${k}"`;
    if (v === undefined || v === null) continue;
    if (k === "unit" && !isVolumeUnit(v)) return `satuan dimensi "${String(v)}" tidak dikenal (mm/cm/m)`;
    if (k === "dec" && !isValidDec(v)) return `desimal tampilan ${String(v)} tidak sah (bilangan bulat 0–${VOLUME_MAX_DEC})`;
  }
  return cleanVolumeSettings(raw as VolumeSettings);
}

const TEMPLATE_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function normalizeTemplateInput(raw: unknown, i: number): VolumeTemplateInput | string {
  if (!isRecord(raw)) return `masukan templat ke-${i + 1} bukan objek`;
  if (typeof raw.key !== "string" || !TEMPLATE_KEY_RE.test(raw.key)) return `kunci masukan templat ke-${i + 1} tidak sah (huruf/angka/_)`;
  if (typeof raw.label !== "string" || !raw.label.trim()) return `label masukan "${raw.key}" kosong`;
  if (typeof raw.unit !== "string" || !raw.unit.trim()) return `satuan masukan "${raw.key}" kosong`;
  if (raw.default !== undefined && !finiteAtLeast(raw.default, -1e15)) return `nilai bawaan masukan "${raw.key}" tidak sah`;
  const out: VolumeTemplateInput = { key: raw.key, label: raw.label.trim(), unit: raw.unit.trim() };
  if (raw.default !== undefined) out.default = raw.default as number;
  return out;
}

function normalizeTemplateOutput(raw: unknown, i: number): VolumeTemplateOutput | string {
  if (!isRecord(raw)) return `keluaran templat ke-${i + 1} bukan objek`;
  if (typeof raw.name !== "string" || !raw.name.trim()) return `nama keluaran templat ke-${i + 1} kosong`;
  if (typeof raw.unit !== "string" || !raw.unit.trim()) return `satuan keluaran "${raw.name}" kosong`;
  if (typeof raw.expr !== "string" || !raw.expr.trim()) return `ekspresi keluaran "${raw.name}" kosong`;
  if (raw.expr.length > VOLUME_MAX_EXPR_LEN) return `ekspresi keluaran "${raw.name}" melebihi ${VOLUME_MAX_EXPR_LEN} karakter`;
  if (raw.kind !== undefined && !isVolKind(raw.kind)) return `jenis rincian keluaran "${raw.name}" tidak dikenal`;
  if (raw.ratio !== undefined && !finiteAtLeast(raw.ratio, 0)) return `rasio keluaran "${raw.name}" tidak sah`;
  if (raw.ratioUnit !== undefined && typeof raw.ratioUnit !== "string") return `satuan rasio keluaran "${raw.name}" bukan teks`;
  if (raw.estimate !== undefined && typeof raw.estimate !== "boolean") return `penanda estimasi keluaran "${raw.name}" bukan boolean`;
  const out: VolumeTemplateOutput = { name: raw.name.trim(), unit: raw.unit.trim(), expr: raw.expr };
  if (raw.kind !== undefined) out.kind = raw.kind as VolKind;
  if (raw.ratio !== undefined) out.ratio = raw.ratio as number;
  if (raw.ratioUnit !== undefined && raw.ratioUnit) out.ratioUnit = raw.ratioUnit;
  if (raw.estimate !== undefined) out.estimate = raw.estimate as boolean;
  return out;
}

/** Validasi daftar templat dari berkas. Daftar bersih atau pesan galat. */
export function normalizeVolumeTemplates(raw: unknown): VolumeTemplate[] | string {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) return "templat volume bukan daftar";
  if (raw.length > VOLUME_MAX_TEMPLATES) return `templat volume ${raw.length} melebihi batas ${VOLUME_MAX_TEMPLATES}`;
  const ids = new Set<string>();
  const out: VolumeTemplate[] = [];
  for (let i = 0; i < raw.length; i++) {
    const t = raw[i];
    if (!isRecord(t)) return `templat ke-${i + 1} bukan objek`;
    if (!isStableId(t.id)) return `id templat ke-${i + 1} kosong atau bukan teks`;
    if (ids.has(t.id)) return `id templat ganda "${t.id}"`;
    ids.add(t.id);
    if (typeof t.name !== "string" || !t.name.trim()) return `nama templat "${t.id}" kosong`;
    if (typeof t.group !== "string") return `grup templat "${t.id}" bukan teks`;
    if (!Array.isArray(t.inputs) || !t.inputs.length) return `templat "${t.id}" tanpa masukan`;
    if (t.inputs.length > VOLUME_MAX_TEMPLATE_INPUTS) return `templat "${t.id}" melebihi ${VOLUME_MAX_TEMPLATE_INPUTS} masukan`;
    if (!Array.isArray(t.outputs) || !t.outputs.length) return `templat "${t.id}" tanpa keluaran`;
    if (t.outputs.length > VOLUME_MAX_TEMPLATE_OUTPUTS) return `templat "${t.id}" melebihi ${VOLUME_MAX_TEMPLATE_OUTPUTS} keluaran`;
    const keys = new Set<string>();
    const inputs: VolumeTemplateInput[] = [];
    for (let j = 0; j < t.inputs.length; j++) {
      const v = normalizeTemplateInput(t.inputs[j], j);
      if (typeof v === "string") return `templat "${t.id}": ${v}`;
      if (keys.has(v.key)) return `templat "${t.id}": kunci masukan ganda "${v.key}"`;
      keys.add(v.key);
      inputs.push(v);
    }
    const outputs: VolumeTemplateOutput[] = [];
    for (let j = 0; j < t.outputs.length; j++) {
      const v = normalizeTemplateOutput(t.outputs[j], j);
      if (typeof v === "string") return `templat "${t.id}": ${v}`;
      outputs.push(v);
    }
    out.push({ id: t.id, name: t.name.trim(), group: t.group.trim(), inputs, outputs });
  }
  return out;
}

// ---------- tabel fleksibel: ID ----------

export const VOLUME_TABLE_ID_PREFIX = { table: "VT", column: "VC", row: "VTR" } as const;
export type VolumeTableIdKind = keyof typeof VOLUME_TABLE_ID_PREFIX;

let tableSeq = 0;
/** ID stabil baru untuk tabel/kolom/baris; unik terhadap `taken` bila diberikan. */
export function newVolumeTableId(kind: VolumeTableIdKind, taken?: ReadonlySet<string>): string {
  const prefix = VOLUME_TABLE_ID_PREFIX[kind];
  for (let attempt = 0; attempt < 10000; attempt++) {
    tableSeq = (tableSeq + 1) % 1296;
    const id = `${prefix}-${Date.now().toString(36).toUpperCase()}${tableSeq.toString(36).toUpperCase()}${Math.floor(Math.random() * 1296)
      .toString(36)
      .toUpperCase()}`;
    if (!taken || !taken.has(id)) return id;
  }
  throw new Error(`Tidak dapat membuat ID unik untuk ${kind}`);
}

// ---------- tabel fleksibel: pembacaan ----------

export function columnById(t: VolumeTable, id: string | undefined): VolumeColumn | undefined {
  if (!id) return undefined;
  return t.columns.find((c) => c.id === id);
}

/** Kolom keluaran tabel (satu-satunya sumber nilai keluaran tabel). */
export function tableOutputColumn(t: VolumeTable): VolumeColumn | undefined {
  return columnById(t, t.outputColumnId);
}

/**
 * Tabel AKTIF satu pekerjaan. Aturan: `activeVolTableId` menunjuk tabel yang ada →
 * tabel itu; tanpa penunjuk dan hanya ada SATU tabel → tabel itu; selain itu tidak ada
 * (banyak tabel tanpa pilihan eksplisit = ambigu, bukan dijumlahkan).
 */
export function activeVolumeTable(item: WorkItem): VolumeTable | undefined {
  const tables = item.volTables ?? [];
  if (!tables.length) return undefined;
  if (item.activeVolTableId) return tables.find((t) => t.id === item.activeVolTableId);
  return tables.length === 1 ? tables[0] : undefined;
}

/** Kolom keluaran dari tabel aktif pekerjaan; undefined bila tidak ada. */
export function activeOutputColumn(item: WorkItem): VolumeColumn | undefined {
  const t = activeVolumeTable(item);
  return t ? tableOutputColumn(t) : undefined;
}

export interface ItemVolumeSource {
  kind: "table" | "legacy" | "qty" | "none";
  /** Nilai presisi penuh (keluaran tabel = jumlah sel kolom keluaran; null bila belum ada nilai). */
  value: number | null;
  tableId?: string;
  columnId?: string;
  /** Data yang sengaja TIDAK dihitung karena ada keluaran tabel aktif. */
  ignored?: { legacyRows: number; inactiveTables: number };
}

/**
 * SATU keluaran aktif per pekerjaan (aturan anti hitung ganda):
 * 1. tabel aktif + kolom keluaran → jumlah nilai numerik sel keluaran (baris tiap tabel dihitung sekali);
 *    rincian lama dan tabel nonaktif TIDAK ikut dihitung.
 * 2. tanpa keluaran tabel → `vol` lama (volSum) bila ada.
 * 3. selain itu → `qty` bila ada.
 * 4. selain itu → tidak ada.
 * Ini proyeksi model P1; mesin hitung final (rumus/konversi) milik A3/P2.
 */
export function itemVolumeSource(item: WorkItem): ItemVolumeSource {
  const t = activeVolumeTable(item);
  const col = t ? tableOutputColumn(t) : undefined;
  if (t && col) {
    let any = false;
    let sum = 0;
    for (const r of t.rows) {
      const c = r.cells[col.id];
      if (c && typeof c.value === "number" && isFinite(c.value)) {
        sum += c.value;
        any = true;
      }
    }
    return {
      kind: "table",
      value: any ? sum : null,
      tableId: t.id,
      columnId: col.id,
      ignored: { legacyRows: item.vol?.length ?? 0, inactiveTables: Math.max(0, (item.volTables?.length ?? 0) - 1) },
    };
  }
  if (item.vol && item.vol.length) return { kind: "legacy", value: volSum(item.vol) };
  if (typeof item.qty === "number" && isFinite(item.qty)) return { kind: "qty", value: item.qty };
  return { kind: "none", value: null };
}

/** True bila pekerjaan punya keluaran tabel aktif (rincian lama diabaikan aturan P1). */
export function hasActiveTableOutput(item: WorkItem): boolean {
  return itemVolumeSource(item).kind === "table";
}

// ---------- tabel fleksibel: normalisasi ----------

const CELL_KEYS = new Set(["raw", "value", "dec", "unit", "refIds", "status", "msg"]);
const COLUMN_KEYS = new Set(["id", "paramId", "name", "type", "unit", "dec", "width", "hidden", "locked", "options", "ref", "bim", "role"]);
const TABLE_KEYS = new Set(["id", "name", "schema", "columns", "rows", "outputColumnId", "formulaColumnOrder"]);

function normalizeCellValue(raw: unknown, column: VolumeColumn): { ok: true; value: VolumeCell["value"] } | { ok: false; error: string } {
  if (raw === null) {
    return column.type === "formula" || column.type === "reference" || column.type === "bim"
      ? { ok: true, value: null }
      : { ok: false, error: `nilai kosong (null) tidak sah untuk kolom ${column.type}` };
  }
  switch (column.type) {
    case "text":
      return typeof raw === "string" ? { ok: true, value: raw } : { ok: false, error: "nilai kolom teks harus teks" };
    case "choice":
      if (typeof raw !== "string") return { ok: false, error: "nilai kolom pilihan harus teks" };
      if (column.options && !column.options.includes(raw)) return { ok: false, error: `pilihan "${raw}" tidak ada di daftar kolom` };
      return { ok: true, value: raw };
    case "number":
    case "percent":
    case "unit":
      return typeof raw === "number" && isFinite(raw)
        ? { ok: true, value: raw }
        : { ok: false, error: `nilai kolom ${column.type} harus angka berhingga` };
    case "formula":
    case "reference":
    case "bim":
      return typeof raw === "number" && isFinite(raw)
        ? { ok: true, value: raw }
        : { ok: false, error: `nilai kolom ${column.type} harus angka berhingga atau null` };
    default:
      return { ok: false, error: "tipe kolom tidak dikenal" };
  }
}

/**
 * Validasi satu sel terhadap bentuk kolomnya. Selalu memisahkan ekspresi asli (`raw`),
 * nilai ternormalisasi (`value`), presisi (`dec`), satuan (`unit`) dan ID referensi (`refIds`).
 */
export function normalizeVolumeCell(raw: unknown, column: VolumeColumn): VolumeCell | string {
  if (raw === undefined || raw === null) return {};
  if (!isRecord(raw)) return "sel bukan objek";
  for (const k of Object.keys(raw)) if (!CELL_KEYS.has(k)) return `sel memuat medan tak dikenal "${k}"`;
  const out: VolumeCell = {};
  if (raw.raw !== undefined) {
    if (typeof raw.raw !== "string") return "ekspresi asli sel (raw) harus teks";
    if (raw.raw.length > VOLUME_MAX_CELL_RAW) return `ekspresi asli sel melebihi ${VOLUME_MAX_CELL_RAW} karakter`;
    out.raw = raw.raw;
  }
  if (raw.value !== undefined) {
    const v = normalizeCellValue(raw.value, column);
    if (!v.ok) return v.error;
    out.value = v.value;
  }
  if (raw.dec !== undefined) {
    if (!isValidDec(raw.dec)) return `presisi sel ${String(raw.dec)} tidak sah (0–${VOLUME_MAX_DEC})`;
    out.dec = raw.dec;
  }
  if (raw.unit !== undefined) {
    if (!textAtMost(raw.unit, VOLUME_MAX_UNIT_LEN) || !raw.unit.trim()) return "satuan sel kosong atau terlalu panjang";
    out.unit = raw.unit.trim();
  }
  if (column.type === "unit" && out.value !== undefined && out.value !== null) {
    const unit = out.unit ?? column.unit;
    if (!unit) return "kolom satuan wajib punya satuan (sel atau kolom)";
  }
  if (raw.refIds !== undefined) {
    if (!Array.isArray(raw.refIds)) return "refIds sel harus daftar";
    if (raw.refIds.length > VOLUME_MAX_CELL_REFS) return `refIds sel melebihi ${VOLUME_MAX_CELL_REFS} entri`;
    const ids: string[] = [];
    const seen = new Set<string>();
    for (const x of raw.refIds) {
      if (!isStableId(x)) return "refIds sel memuat ID tidak sah";
      if (seen.has(x)) return `refIds sel memuat ID ganda "${x}"`;
      seen.add(x);
      ids.push(x);
    }
    out.refIds = ids;
  }
  if (raw.status !== undefined) {
    if (typeof raw.status !== "string" || !(VOLUME_CELL_STATUSES as readonly string[]).includes(raw.status)) return `status sel "${String(raw.status)}" tidak dikenal`;
    out.status = raw.status as VolumeCell["status"];
  }
  if (raw.msg !== undefined) {
    if (!textAtMost(raw.msg, VOLUME_MAX_MSG_LEN)) return "pesan sel bukan teks atau terlalu panjang";
    out.msg = raw.msg;
  }
  return out;
}

/** Validasi satu kolom tabel; VolumeColumn bersih atau pesan galat. */
export function normalizeVolumeColumn(raw: unknown): VolumeColumn | string {
  if (!isRecord(raw)) return "kolom bukan objek";
  for (const k of Object.keys(raw)) if (!COLUMN_KEYS.has(k)) return `kolom memuat medan tak dikenal "${k}"`;
  if (!isStableId(raw.id)) return "id kolom kosong atau bukan teks";
  if (!isVolumeColumnType(raw.type)) return `tipe kolom "${String(raw.type)}" tidak dikenal`;
  if (typeof raw.name !== "string" || !raw.name.trim()) return `nama kolom "${raw.id}" kosong`;
  if (raw.name.trim().length > VOLUME_MAX_NAME_LEN) return `nama kolom "${raw.id}" melebihi ${VOLUME_MAX_NAME_LEN} karakter`;
  const out: VolumeColumn = { id: raw.id, name: raw.name.trim(), type: raw.type };
  if (raw.paramId !== undefined) {
    if (!isStableId(raw.paramId)) return `paramId kolom "${raw.id}" tidak sah`;
    out.paramId = raw.paramId;
  }
  if (raw.unit !== undefined) {
    if (!textAtMost(raw.unit, VOLUME_MAX_UNIT_LEN) || !raw.unit.trim()) return `satuan kolom "${raw.id}" kosong atau terlalu panjang`;
    out.unit = raw.unit.trim();
  }
  if (raw.type === "unit" && !out.unit) return `kolom satuan "${raw.id}" wajib punya satuan`;
  if (raw.dec !== undefined) {
    if (!isValidDec(raw.dec)) return `presisi kolom "${raw.id}" tidak sah (0–${VOLUME_MAX_DEC})`;
    out.dec = raw.dec;
  }
  if (raw.width !== undefined) {
    if (!finiteAtLeast(raw.width, 1) || raw.width > 10000) return `lebar kolom "${raw.id}" tidak sah`;
    out.width = raw.width;
  }
  if (raw.hidden !== undefined) {
    if (typeof raw.hidden !== "boolean") return `hidden kolom "${raw.id}" bukan boolean`;
    out.hidden = raw.hidden;
  }
  if (raw.locked !== undefined) {
    if (typeof raw.locked !== "boolean") return `locked kolom "${raw.id}" bukan boolean`;
    out.locked = raw.locked;
  }
  if (raw.options !== undefined) {
    if (raw.type !== "choice") return `options hanya untuk kolom pilihan ("${raw.id}")`;
    if (!Array.isArray(raw.options) || !raw.options.length) return `options kolom "${raw.id}" kosong`;
    const opts: string[] = [];
    const seen = new Set<string>();
    for (const o of raw.options) {
      if (typeof o !== "string" || !o.trim() || o.length > 100) return `pilihan kolom "${raw.id}" tidak sah`;
      if (seen.has(o)) return `pilihan ganda "${o}" pada kolom "${raw.id}"`;
      seen.add(o);
      opts.push(o);
    }
    out.options = opts;
  }
  if (raw.type === "choice" && !out.options) return `kolom pilihan "${raw.id}" tanpa options`;
  if (raw.ref !== undefined) {
    if (raw.type !== "reference") return `ref hanya untuk kolom referensi ("${raw.id}")`;
    const r = normalizeVolRef(raw.ref);
    if (typeof r === "string") return `ref kolom "${raw.id}": ${r}`;
    out.ref = r;
  }
  if (raw.bim !== undefined) {
    if (raw.type !== "bim") return `bim hanya untuk kolom BIM ("${raw.id}")`;
    if (!isRecord(raw.bim)) return `bim kolom "${raw.id}" bukan objek`;
    const b: NonNullable<VolumeColumn["bim"]> = {};
    for (const k of ["cat", "type", "level"] as const) {
      const v = raw.bim[k];
      if (v === undefined || v === null) continue;
      if (typeof v !== "string" || v.length > VOLUME_MAX_NAME_LEN) return `bim.${k} kolom "${raw.id}" tidak sah`;
      b[k] = v;
    }
    out.bim = b;
  }
  if (raw.role !== undefined) {
    if (typeof raw.role !== "string" || !(VOLUME_COLUMN_ROLES as readonly string[]).includes(raw.role)) return `peran kolom "${raw.id}" tidak dikenal`;
    out.role = raw.role as VolumeColumn["role"];
  }
  return out;
}

/** Validasi satu tabel fleksibel; VolumeTable bersih atau pesan galat. */
export function normalizeVolumeTable(raw: unknown): VolumeTable | string {
  if (!isRecord(raw)) return "tabel bukan objek";
  for (const k of Object.keys(raw)) if (!TABLE_KEYS.has(k)) return `tabel memuat medan tak dikenal "${k}"`;
  if (!isStableId(raw.id)) return "id tabel kosong atau bukan teks";
  if (typeof raw.name !== "string" || !raw.name.trim()) return `nama tabel "${raw.id}" kosong`;
  if (raw.name.trim().length > VOLUME_MAX_NAME_LEN) return `nama tabel "${raw.id}" melebihi ${VOLUME_MAX_NAME_LEN} karakter`;
  if (raw.schema !== undefined && raw.schema !== VOLUME_TABLE_SCHEMA) return `versi tabel "${raw.id}" (${String(raw.schema)}) tidak didukung`;
  if (!Array.isArray(raw.columns) || !raw.columns.length) return `tabel "${raw.id}" tanpa kolom`;
  if (raw.columns.length > VOLUME_MAX_COLUMNS) return `tabel "${raw.id}" melebihi ${VOLUME_MAX_COLUMNS} kolom`;
  if (!Array.isArray(raw.rows)) return `baris tabel "${raw.id}" bukan daftar`;
  if (raw.rows.length > VOLUME_MAX_TABLE_ROWS) return `tabel "${raw.id}" melebihi ${VOLUME_MAX_TABLE_ROWS} baris`;
  const columns: VolumeColumn[] = [];
  const colIds = new Set<string>();
  for (let i = 0; i < raw.columns.length; i++) {
    const c = normalizeVolumeColumn(raw.columns[i]);
    if (typeof c === "string") return `tabel "${raw.id}": kolom ke-${i + 1}: ${c}`;
    if (colIds.has(c.id)) return `tabel "${raw.id}": ID kolom ganda "${c.id}"`;
    colIds.add(c.id);
    columns.push(c);
  }
  const rows: VolumeTableRow[] = [];
  const rowIds = new Set<string>();
  for (let i = 0; i < raw.rows.length; i++) {
    const r = raw.rows[i];
    if (!isRecord(r)) return `tabel "${raw.id}": baris ke-${i + 1} bukan objek`;
    if (!isStableId(r.id)) return `tabel "${raw.id}": baris ke-${i + 1} tanpa ID sah`;
    if (rowIds.has(r.id)) return `tabel "${raw.id}": ID baris ganda "${r.id}"`;
    rowIds.add(r.id);
    if (!isRecord(r.cells)) return `tabel "${raw.id}": sel baris "${r.id}" bukan objek`;
    const cells: Record<string, VolumeCell> = {};
    for (const [cid, cellRaw] of Object.entries(r.cells)) {
      const col = columns.find((c) => c.id === cid);
      if (!col) return `tabel "${raw.id}": sel baris "${r.id}" menunjuk kolom tak dikenal "${cid}"`;
      const cell = normalizeVolumeCell(cellRaw, col);
      if (typeof cell === "string") return `tabel "${raw.id}" baris "${r.id}" kolom "${cid}": ${cell}`;
      cells[cid] = cell;
    }
    rows.push({ id: r.id, cells });
  }
  const out: VolumeTable = { id: raw.id, name: raw.name.trim(), schema: VOLUME_TABLE_SCHEMA, columns, rows };
  if (raw.formulaColumnOrder !== undefined) {
    if (!Array.isArray(raw.formulaColumnOrder) || raw.formulaColumnOrder.length > 16384) return `tabel "${raw.id}": susunan alamat rumus tidak sah`;
    const assigned = new Set<string>();
    for (const id of raw.formulaColumnOrder) {
      if (id === null) continue;
      if (typeof id !== "string" || !colIds.has(id) || assigned.has(id)) return `tabel "${raw.id}": alamat kolom rumus tidak sah`;
      assigned.add(id);
    }
    out.formulaColumnOrder = [...raw.formulaColumnOrder];
  }
  if (raw.outputColumnId !== undefined) {
    if (!isStableId(raw.outputColumnId)) return `tabel "${raw.id}": outputColumnId tidak sah`;
    const col = columns.find((c) => c.id === raw.outputColumnId);
    if (!col) return `tabel "${raw.id}": kolom keluaran "${raw.outputColumnId}" tidak ada`;
    if (!isNumericColumnType(col.type)) return `tabel "${raw.id}": kolom keluaran "${col.id}" bertipe ${col.type} (bukan angka)`;
    out.outputColumnId = raw.outputColumnId;
  }
  return out;
}

/** Validasi daftar tabel milik satu pekerjaan; daftar bersih atau pesan galat. */
export function normalizeVolumeTables(raw: unknown): VolumeTable[] | string {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) return "tabel volume bukan daftar";
  if (raw.length > VOLUME_MAX_TABLES) return `tabel volume ${raw.length} melebihi batas ${VOLUME_MAX_TABLES}`;
  const out: VolumeTable[] = [];
  const ids = new Set<string>();
  for (let i = 0; i < raw.length; i++) {
    const t = normalizeVolumeTable(raw[i]);
    if (typeof t === "string") return t;
    if (ids.has(t.id)) return `ID tabel ganda "${t.id}" pada satu pekerjaan`;
    ids.add(t.id);
    out.push(t);
  }
  return out;
}

// ---------- tabel fleksibel: wire Rust/TS ----------

/**
 * Bentuk kabel (wire) netral bahasa: JSON biasa, kunci camelCase, angka f64 berhingga,
 * medan opsional DIHILANGKAN (bukan null) kecuali `value` yang memang boleh null.
 * Rust cukup mirror dengan serde(rename_all = "camelCase") + Option<T>.
 */
export function volumeTablesToWire(tables: VolumeTable[]): { version: number; tables: VolumeTable[] } {
  return { version: VOLUME_TABLE_SCHEMA, tables };
}

/** Baca bentuk kabel; migrasi bentuk lama diterapkan. Pesan galat bila rusak. */
export function volumeTablesFromWire(raw: unknown): VolumeTable[] | string {
  const m = migrateVolumeTables(raw);
  if (typeof m === "string") return m;
  return m.tables;
}

// ---------- tabel fleksibel: migrasi tanpa kehilangan data ----------

/** ID kolom tetap untuk jembatan baris lama ⇄ tabel (dipakai migrasi dua arah). */
export const VOLUME_LEGACY_COLUMNS = {
  ket: "VC-LEG-KET",
  kind: "VC-LEG-KIND",
  n: "VC-LEG-N",
  p: "VC-LEG-P",
  l: "VC-LEG-L",
  l2: "VC-LEG-L2",
  t: "VC-LEG-T",
  k: "VC-LEG-K",
  src: "VC-LEG-SRC",
  unit: "VC-LEG-UNIT",
  dec: "VC-LEG-DEC",
  ref: "VC-LEG-REF",
  tpl: "VC-LEG-TPL",
  isi: "VC-LEG-ISI",
} as const;

const refIdsOf = (r: VolRef): string[] => [r.id, ...(r.itemId ? [r.itemId] : []), ...(r.sheetId ? [r.sheetId] : [])];

/**
 * Migrasi SATU daftar VolRow lama menjadi satu VolumeTable setara. Semua medan lama
 * (termasuk unit/dec/ref/tpl) dipetakan ke kolom; kolom isi menyimpan ekspresi jenis
 * dan nilai cache. `tableToLegacyRows` membaliknya tanpa kehilangan data.
 */
export function legacyVolToTable(rows: VolRow[], opts?: { id?: string; name?: string }): VolumeTable {
  const C = VOLUME_LEGACY_COLUMNS;
  const columns: VolumeColumn[] = [
    { id: C.ket, name: "Keterangan", type: "text" },
    { id: C.kind, name: "Jenis", type: "choice", options: Object.keys(VOL_KINDS) },
    { id: C.n, name: "n", type: "number" },
    { id: C.p, name: "P", type: "number" },
    { id: C.l, name: "L", type: "number" },
    { id: C.l2, name: "L2", type: "number" },
    { id: C.t, name: "T", type: "number" },
    { id: C.k, name: "k", type: "number" },
    { id: C.src, name: "Sumber", type: "text" },
    { id: C.unit, name: "Satuan", type: "choice", options: [...VOLUME_UNITS] },
    { id: C.dec, name: "Desimal", type: "number" },
    { id: C.ref, name: "Referensi", type: "reference" },
    { id: C.tpl, name: "Templat", type: "text" },
    { id: C.isi, name: "Isi", type: "formula", role: "output" },
  ];
  const tableRows: VolumeTableRow[] = rows.map((r) => {
    const cells: Record<string, VolumeCell> = {
      [C.ket]: { value: r.ket },
      [C.kind]: { value: r.kind },
      [C.n]: { value: r.n },
      [C.isi]: { raw: VOL_KINDS[r.kind].expr, value: volRowValue(r) },
    };
    for (const k of ["p", "l", "l2", "t", "k"] as const) if (r[k] !== undefined) cells[C[k]] = { value: r[k] as number };
    if (r.src !== undefined) cells[C.src] = { value: r.src };
    if (r.unit !== undefined) cells[C.unit] = { value: r.unit };
    if (r.dec !== undefined) cells[C.dec] = { value: r.dec };
    if (r.ref !== undefined) cells[C.ref] = { raw: JSON.stringify(r.ref), refIds: refIdsOf(r.ref) };
    if (r.tpl !== undefined) cells[C.tpl] = { value: r.tpl };
    return { id: r.id, cells };
  });
  return { id: opts?.id ?? "VT-LEGACY", name: opts?.name ?? "Rincian lama", schema: VOLUME_TABLE_SCHEMA, columns, rows: tableRows, outputColumnId: C.isi };
}

const cellRawOf = (row: VolumeTableRow, col: string): string | undefined => {
  const c = row.cells[col];
  return c && typeof c.raw === "string" ? c.raw : undefined;
};
const cellValueOf = (row: VolumeTableRow, col: string): unknown => row.cells[col]?.value;

/**
 * Balik tabel hasil `legacyVolToTable` menjadi VolRow lama. Untuk tabel lain,
 * pemetaan bersifat best-effort (kolom jembatan dibaca bila ada; selain itu
 * keterangan = nama tabel, jenis = "n", n = nilai keluaran) — kontrak menjamin
 * roundtrip lossless hanya untuk tabel hasil migrasi.
 */
export function tableToLegacyRows(t: VolumeTable): VolRow[] {
  const C = VOLUME_LEGACY_COLUMNS;
  return t.rows.map((row, i) => {
    const kindRaw = cellValueOf(row, C.kind);
    const kind: VolKind = isVolKind(kindRaw) ? kindRaw : "n";
    const nRaw = cellValueOf(row, C.n);
    const out: VolRow = {
      id: row.id || `${t.id}-r${i + 1}`,
      ket: typeof cellValueOf(row, C.ket) === "string" ? (cellValueOf(row, C.ket) as string) : t.name,
      kind,
      n: typeof nRaw === "number" && isFinite(nRaw) ? nRaw : typeof cellValueOf(row, C.isi) === "number" ? (cellValueOf(row, C.isi) as number) : 1,
    };
    for (const k of ["p", "l", "l2", "t", "k"] as const) {
      const v = cellValueOf(row, C[k]);
      if (typeof v === "number" && isFinite(v)) out[k] = v;
    }
    const src = cellValueOf(row, C.src);
    if (src === "bim") out.src = "bim";
    const unit = cellValueOf(row, C.unit);
    if (isVolumeUnit(unit)) out.unit = unit;
    const dec = cellValueOf(row, C.dec);
    if (isValidDec(dec)) out.dec = dec;
    const refRaw = cellRawOf(row, C.ref);
    if (refRaw) {
      try {
        const r = normalizeVolRef(JSON.parse(refRaw));
        if (typeof r !== "string") out.ref = r;
      } catch {
        /* referensi tak terbaca: dibiarkan hilang dari baris lama, data mentah tetap di sel */
      }
    }
    const tpl = cellValueOf(row, C.tpl);
    if (typeof tpl === "string" && tpl) out.tpl = tpl;
    return out;
  });
}

export interface VolumeTablesMigration {
  tables: VolumeTable[];
  /** 0 = baris lama VolRow[], 1 = VolumeTable. */
  fromSchema: number;
  migrated: boolean;
  warnings: string[];
}

/**
 * Migrasi bentuk tersimpan → VolumeTable[]:
 * - daftar VolRow lama (bare atau {version:0,tables}) → satu tabel VT-LEGACY;
 * - daftar VolumeTable (bare atau {version:1,tables}) → dinormalisasi apa adanya.
 * Campuran bentuk = galat. Tidak ada data yang dibuang diam-diam.
 */
export function migrateVolumeTables(raw: unknown): VolumeTablesMigration | string {
  if (raw === undefined || raw === null) return { tables: [], fromSchema: 0, migrated: false, warnings: [] };
  let list: unknown[];
  let fromSchema = 0;
  if (Array.isArray(raw)) {
    list = raw;
    fromSchema = raw.some((x) => isRecord(x) && (x.columns !== undefined || x.rows !== undefined)) ? 1 : 0;
  } else if (isRecord(raw) && Array.isArray(raw.tables)) {
    const ver = raw.version ?? raw.schema;
    if (ver !== undefined && ver !== 0 && ver !== VOLUME_TABLE_SCHEMA) return `versi tabel volume ${String(ver)} tidak didukung (hanya 0/${VOLUME_TABLE_SCHEMA})`;
    list = raw.tables;
    fromSchema = ver === VOLUME_TABLE_SCHEMA ? 1 : 0;
  } else return "tabel volume bukan daftar";
  if (!list.length) return { tables: [], fromSchema, migrated: false, warnings: [] };
  const looksTable = (x: unknown) => isRecord(x) && (x.columns !== undefined || x.rows !== undefined);
  const looksLegacy = (x: unknown) => isRecord(x) && "kind" in x && "n" in x;
  const allTable = list.every(looksTable);
  const allLegacy = list.every(looksLegacy);
  if (allTable && !allLegacy) {
    const norm = normalizeVolumeTables(list);
    if (typeof norm === "string") return norm;
    return { tables: norm, fromSchema: 1, migrated: fromSchema !== 1, warnings: [] };
  }
  if (allLegacy && !allTable) {
    const rows: VolRow[] = [];
    for (let i = 0; i < list.length; i++) {
      const x = list[i];
      const at = `rincian lama ke-${i + 1}`;
      if (!isRecord(x)) return `${at} bukan objek`;
      if (!isStableId(x.id)) return `${at} tanpa ID sah`;
      if (!isVolKind(x.kind)) return `${at}: jenis "${String(x.kind)}" tidak dikenal`;
      if (typeof x.n !== "number" || !isFinite(x.n)) return `${at}: nilai n bukan angka berhingga`;
      if (x.ket !== undefined && typeof x.ket !== "string") return `${at}: keterangan bukan teks`;
      const row: VolRow = { id: x.id, ket: typeof x.ket === "string" ? x.ket : "", kind: x.kind, n: x.n };
      for (const k of ["p", "l", "l2", "t", "k"] as const) {
        if (x[k] === undefined) continue;
        if (!finiteAtLeast(x[k], 0)) return `${at}: parameter ${k} tidak sah (negatif/bukan angka)`;
        row[k] = x[k] as number;
      }
      if (x.unit !== undefined) {
        if (!isVolumeUnit(x.unit)) return `${at}: satuan "${String(x.unit)}" tidak dikenal`;
        row.unit = x.unit;
      }
      if (x.dec !== undefined) {
        if (!isValidDec(x.dec)) return `${at}: desimal ${String(x.dec)} tidak sah`;
        row.dec = x.dec;
      }
      if (x.ref !== undefined) {
        const r = normalizeVolRef(x.ref);
        if (typeof r === "string") return `${at}: ${r}`;
        row.ref = r;
      }
      if (x.tpl !== undefined) {
        if (typeof x.tpl !== "string" || !x.tpl.trim()) return `${at}: kode templat tidak sah`;
        row.tpl = x.tpl;
      }
      if (x.src === "bim") row.src = "bim";
      rows.push(row);
    }
    return {
      tables: [legacyVolToTable(rows)],
      fromSchema: 0,
      migrated: true,
      warnings: [`${rows.length} rincian lama dimigrasikan ke tabel ${"VT-LEGACY"} tanpa kehilangan data`],
    };
  }
  return "daftar tabel volume campuran bentuk lama/baru";
}

// ---------- tabel fleksibel: klon & remap ----------

export interface VolumeCloneMaps {
  /** ID pekerjaan lama → ID pekerjaan salinan. */
  item?: ReadonlyMap<string, string>;
  /** ID rincian lama → ID rincian salinan (hanya bila tidak ambigu antar item). */
  row?: ReadonlyMap<string, string>;
}

/** Remap satu VolRef ke ID salinan; target yang tidak dipetakan dibiarkan (mis. node sheet). */
export function remapVolRef(ref: VolRef, maps: VolumeCloneMaps): VolRef {
  const out: VolRef = { ...ref };
  if (ref.kind === "item") {
    const n = maps.item?.get(ref.id);
    if (n) out.id = n;
  } else if (ref.kind === "row") {
    const n = maps.row?.get(ref.id);
    if (n) out.id = n;
    if (ref.itemId) {
      const ni = maps.item?.get(ref.itemId);
      if (ni) out.itemId = ni;
    }
  }
  return out;
}

/**
 * Klon tabel milik satu pekerjaan salinan: ID tabel/kolom/baris baru berprefiks,
 * kunci sel dipetakan ke ID kolom baru, dan refIds di-remap lewat `maps`.
 */
export function cloneVolumeTables(
  tables: VolumeTable[],
  activeTableId: string | undefined,
  prefix: string,
  maps?: VolumeCloneMaps,
): { tables: VolumeTable[]; activeTableId?: string } {
  const idMap = new Map<string, string>();
  const out: VolumeTable[] = tables.map((t) => {
    const tid = `${prefix}-${t.id}`;
    idMap.set(t.id, tid);
    const colMap = new Map<string, string>();
    const columns: VolumeColumn[] = t.columns.map((c) => {
      const cid = `${tid}-${c.id}`;
      colMap.set(c.id, cid);
      const next: VolumeColumn = { ...c, id: cid };
      if (c.ref) next.ref = remapVolRef(c.ref, maps ?? {});
      return next;
    });
    const rows: VolumeTableRow[] = t.rows.map((r) => {
      const cells: Record<string, VolumeCell> = {};
      for (const [cid, cell] of Object.entries(r.cells)) {
        const ncid = colMap.get(cid);
        if (!ncid) continue;
        const next: VolumeCell = { ...cell };
        if (cell.refIds) {
          const ids: string[] = [];
          const seen = new Set<string>();
          for (const rid of cell.refIds) {
            const mapped = maps?.item?.get(rid) ?? maps?.row?.get(rid) ?? rid;
            if (seen.has(mapped)) continue;
            seen.add(mapped);
            ids.push(mapped);
          }
          next.refIds = ids;
        }
        cells[ncid] = next;
      }
      return { id: `${tid}-${r.id}`, cells };
    });
    const table: VolumeTable = { ...t, id: tid, columns, rows };
    if (t.formulaColumnOrder) table.formulaColumnOrder = t.formulaColumnOrder.map((id) => id === null ? null : colMap.get(id) ?? null);
    if (t.outputColumnId && colMap.has(t.outputColumnId)) table.outputColumnId = colMap.get(t.outputColumnId);
    return table;
  });
  const active = activeTableId ? idMap.get(activeTableId) : undefined;
  return active ? { tables: out, activeTableId: active } : { tables: out };
}

// ---------- deteksi data P (skema berkas) ----------

const rowHasVolumeData = (r: VolRow): boolean => r.unit !== undefined || r.dec !== undefined || r.ref !== undefined || r.tpl !== undefined;

/** True bila sheet memuat medan khas P yang tidak dikenal aplikasi lama. */
export function sheetHasVolumeData(pr: Project): boolean {
  if (pr.volume !== undefined) return true;
  if (pr.volumeTemplates !== undefined) return true;
  return pr.items.some(
    (it) =>
      it.meta !== undefined ||
      it.activeVolTableId !== undefined ||
      (it.volTables?.length ?? 0) > 0 ||
      (it.vol ?? []).some(rowHasVolumeData),
  );
}

/**
 * True bila proyek (semua sheet) memuat data P. Dipakai state/project.ts untuk memilih
 * skema berkas: selama false, berkas tetap skema 6/7 agar O dapat membukanya kembali.
 */
export function hasVolumeData(p: Project): boolean {
  if (sheetHasVolumeData(p)) return true;
  return Object.values(p.multiRab?.sheets ?? {}).some(sheetHasVolumeData);
}

// ---------- validasi menyeluruh ----------

export interface VolumeIssue {
  code: string;
  sev: "error" | "warn" | "info";
  msg: string;
  sheetId?: string;
  itemId?: string;
  rowId?: string;
}

export const VOLUME_ISSUE_CODES = {
  SETTINGS: "VOL-SETTINGS",
  META: "VOL-META",
  TEMPLATE: "VOL-TEMPLATE",
  TEMPLATE_UNKNOWN: "VOL-TEMPLATE-UNKNOWN",
  ITEM_ID: "VOL-ITEM-ID",
  ROW_ID: "VOL-ROW-ID",
  ROW_DUP: "VOL-ROW-DUP",
  ROW_KIND: "VOL-ROW-KIND",
  ROW_VALUE: "VOL-ROW-VALUE",
  UNIT: "VOL-UNIT",
  DEC: "VOL-DEC",
  REF: "VOL-REF",
  REF_TARGET: "VOL-REF-TARGET",
  REF_CYCLE: "VOL-REF-CYCLE",
  REF_UNIT: "VOL-REF-UNIT",
  TABLE: "VOL-TABLE",
  TABLE_ID: "VOL-TABLE-ID",
  TABLE_ACTIVE: "VOL-TABLE-ACTIVE",
  TABLE_OUTPUT: "VOL-TABLE-OUTPUT",
  TABLE_DOUBLE: "VOL-TABLE-DOUBLE",
  COLUMN_ID: "VOL-COLUMN-ID",
  COLUMN_PARAM: "VOL-COLUMN-PARAM",
  CELL: "VOL-CELL",
} as const;

/**
 * Validasi data volume satu proyek (semua sheet). ERROR = bentuk rusak (impor ditolak);
 * WARN = draf tetap boleh disimpan tetapi final ditahan (mis. referensi putus/siklus).
 * Proyek tanpa data P selalu bersih.
 */
export function validateVolumeProject(p: Project): VolumeIssue[] {
  const out: VolumeIssue[] = [];
  const push = (sev: VolumeIssue["sev"], code: string, msg: string, extra?: Partial<VolumeIssue>) => out.push({ sev, code, msg, ...extra });

  if (p.volume !== undefined) {
    const r = normalizeVolumeSettings(p.volume);
    if (typeof r === "string") push("error", VOLUME_ISSUE_CODES.SETTINGS, r);
  }
  if (p.volumeTemplates !== undefined) {
    const r = normalizeVolumeTemplates(p.volumeTemplates);
    if (typeof r === "string") push("error", VOLUME_ISSUE_CODES.TEMPLATE, r);
  }

  interface RowRef { sheetId: string; itemId: string; rowId: string; ref: VolRef; itemUnit: string }
  const refs: RowRef[] = [];
  interface CellRef { sheetId: string; itemId: string; rowId: string; columnId: string; id: string }
  const cellRefs: CellRef[] = [];
  const sheetIds = new Set<string>([p.id]);
  for (const sh of allSheetEntries(p)) sheetIds.add(sh.sheetId);
  const rowsBySheet = new Map<string, Map<string, { itemId: string; itemUnit: string }[]>>();
  const itemsBySheet = new Map<string, Map<string, string>>();

  for (const sh of allSheetEntries(p)) {
    const sid = sh.sheetId;
    const itemIds = new Map<string, string>();
    const rowIds = new Map<string, { itemId: string; itemUnit: string }[]>();
    const tplIds = new Set((sh.project.volumeTemplates ?? []).map((t) => t.id).filter((x) => typeof x === "string"));

    for (const it of sh.project.items) {
      if (itemIds.has(it.id)) push("warn", VOLUME_ISSUE_CODES.ITEM_ID, `ID pekerjaan "${it.id}" ganda di sheet "${sh.name}"`, { sheetId: sid, itemId: it.id });
      itemIds.set(it.id, it.unit ?? "");
      if (it.meta !== undefined) {
        const r = normalizeItemMeta(it.meta);
        if (typeof r === "string") push("error", VOLUME_ISSUE_CODES.META, `Metadata pekerjaan "${it.id}": ${r}`, { sheetId: sid, itemId: it.id });
      }
      for (const r of it.vol ?? []) {
        if (!isStableId(r.id)) push("error", VOLUME_ISSUE_CODES.ROW_ID, `Rincian pada "${it.id}" tanpa ID sah`, { sheetId: sid, itemId: it.id });
        else {
          const cur = rowIds.get(r.id);
          if (cur) cur.push({ itemId: it.id, itemUnit: it.unit ?? "" });
          else rowIds.set(r.id, [{ itemId: it.id, itemUnit: it.unit ?? "" }]);
        }
        if (!isVolKind(r.kind)) push("error", VOLUME_ISSUE_CODES.ROW_KIND, `Rincian "${r.id}": jenis "${String(r.kind)}" tidak dikenal`, { sheetId: sid, itemId: it.id, rowId: r.id });
        if (typeof r.n !== "number" || !isFinite(r.n)) push("error", VOLUME_ISSUE_CODES.ROW_VALUE, `Rincian "${r.id}": n bukan angka berhingga`, { sheetId: sid, itemId: it.id, rowId: r.id });
        for (const k of ["p", "l", "l2", "t", "k"] as const) {
          const v = r[k];
          if (v === undefined) continue;
          if (!finiteAtLeast(v, 0)) push("error", VOLUME_ISSUE_CODES.ROW_VALUE, `Rincian "${r.id}": parameter ${k} tidak sah (negatif/bukan angka)`, { sheetId: sid, itemId: it.id, rowId: r.id });
        }
        if (r.unit !== undefined && !isVolumeUnit(r.unit)) push("error", VOLUME_ISSUE_CODES.UNIT, `Rincian "${r.id}": satuan "${String(r.unit)}" tidak dikenal`, { sheetId: sid, itemId: it.id, rowId: r.id });
        if (r.dec !== undefined && !isValidDec(r.dec)) push("error", VOLUME_ISSUE_CODES.DEC, `Rincian "${r.id}": desimal ${String(r.dec)} tidak sah`, { sheetId: sid, itemId: it.id, rowId: r.id });
        if (r.tpl !== undefined) {
          if (typeof r.tpl !== "string" || !r.tpl.trim()) push("error", VOLUME_ISSUE_CODES.TEMPLATE, `Rincian "${r.id}": kode templat kosong`, { sheetId: sid, itemId: it.id, rowId: r.id });
          else if (tplIds.size && !tplIds.has(r.tpl)) push("warn", VOLUME_ISSUE_CODES.TEMPLATE_UNKNOWN, `Rincian "${r.id}": templat "${r.tpl}" tidak ada di sheet`, { sheetId: sid, itemId: it.id, rowId: r.id });
        }
        if (r.ref !== undefined) {
          const nr = normalizeVolRef(r.ref);
          if (typeof nr === "string") push("error", VOLUME_ISSUE_CODES.REF, `Rincian "${r.id}": ${nr}`, { sheetId: sid, itemId: it.id, rowId: r.id });
          else refs.push({ sheetId: sid, itemId: it.id, rowId: r.id, ref: nr, itemUnit: it.unit ?? "" });
        }
      }

      // ---- tabel fleksibel ----
      const tables = it.volTables;
      if (tables !== undefined) {
        if (!Array.isArray(tables)) {
          push("error", VOLUME_ISSUE_CODES.TABLE, `Tabel volume "${it.id}" bukan daftar`, { sheetId: sid, itemId: it.id });
        } else {
          if (tables.length > VOLUME_MAX_TABLES) push("error", VOLUME_ISSUE_CODES.TABLE, `Tabel volume "${it.id}" melebihi ${VOLUME_MAX_TABLES}`, { sheetId: sid, itemId: it.id });
          const tIds = new Set<string>();
          for (const t of tables) {
            if (tIds.has(t.id)) push("error", VOLUME_ISSUE_CODES.TABLE_ID, `ID tabel "${t.id}" ganda pada "${it.id}"`, { sheetId: sid, itemId: it.id });
            tIds.add(t.id);
            const nt = normalizeVolumeTable(t);
            if (typeof nt === "string") {
              push("error", VOLUME_ISSUE_CODES.TABLE, `Tabel "${String(t?.id)}" pada "${it.id}": ${nt}`, { sheetId: sid, itemId: it.id });
              continue;
            }
            const paramIds = new Map<string, string[]>();
            for (const c of nt.columns) {
              if (c.paramId) {
                if (c.paramId === c.id) push("warn", VOLUME_ISSUE_CODES.COLUMN_PARAM, `Kolom "${c.id}" memakai string yang sama untuk ID kolom dan ID parameter`, { sheetId: sid, itemId: it.id });
                const prev = paramIds.get(c.paramId) ?? [];
                if (prev.length) push("warn", VOLUME_ISSUE_CODES.COLUMN_PARAM, `Parameter "${c.paramId}" tampil ${prev.length + 1} kali (kolom ${[...prev, c.id].map((x) => `"${x}"`).join(", ")})`, { sheetId: sid, itemId: it.id });
                paramIds.set(c.paramId, [...prev, c.id]);
              }
            }
            for (const row of nt.rows) {
              for (const [cid, cell] of Object.entries(row.cells)) {
                if (cell.status === "error") push("warn", VOLUME_ISSUE_CODES.CELL, `Sel "${row.id}/${cid}" berstatus galat${cell.msg ? `: ${cell.msg}` : ""}`, { sheetId: sid, itemId: it.id, rowId: row.id });
                // Hanya kolom referensi yang refIds-nya wajib menunjuk identitas proyek;
                // kolom BIM/rumus boleh merujuk elemen model/alamat sel yang bukan ID RAB.
                if (nt.columns.find((c) => c.id === cid)?.type === "reference")
                  for (const rid of cell.refIds ?? []) cellRefs.push({ sheetId: sid, itemId: it.id, rowId: row.id, columnId: cid, id: rid });
              }
            }
          }
          const active = it.activeVolTableId;
          if (active !== undefined) {
            if (!isStableId(active)) push("error", VOLUME_ISSUE_CODES.TABLE_ACTIVE, `activeVolTableId "${it.id}" tidak sah`, { sheetId: sid, itemId: it.id });
            else if (!tables.some((t) => t.id === active)) push("error", VOLUME_ISSUE_CODES.TABLE_ACTIVE, `Tabel aktif "${active}" tidak ada pada "${it.id}"`, { sheetId: sid, itemId: it.id });
          } else if (tables.length > 1) {
            push("warn", VOLUME_ISSUE_CODES.TABLE_ACTIVE, `Pekerjaan "${it.id}" punya ${tables.length} tabel tanpa activeVolTableId — keluaran ambigu`, { sheetId: sid, itemId: it.id });
          }
          const act = activeVolumeTable(it);
          if (act) {
            const oc = tableOutputColumn(act);
            if (!oc) push("warn", VOLUME_ISSUE_CODES.TABLE_OUTPUT, `Tabel aktif "${act.id}" pada "${it.id}" belum punya kolom keluaran`, { sheetId: sid, itemId: it.id });
            else if ((it.vol?.length ?? 0) > 0)
              push("warn", VOLUME_ISSUE_CODES.TABLE_DOUBLE, `Pekerjaan "${it.id}" punya keluaran tabel aktif sekaligus ${it.vol?.length ?? 0} rincian lama — rincian lama DIABAIKAN (cegah hitung ganda)`, { sheetId: sid, itemId: it.id });
          }
        }
      } else if (it.activeVolTableId !== undefined) {
        push("error", VOLUME_ISSUE_CODES.TABLE_ACTIVE, `Pekerjaan "${it.id}" punya activeVolTableId tanpa daftar tabel`, { sheetId: sid, itemId: it.id });
      }
    }
    for (const [rid, owners] of rowIds) {
      if (owners.length > 1) push("warn", VOLUME_ISSUE_CODES.ROW_DUP, `ID rincian "${rid}" dipakai ${owners.length}× di sheet "${sh.name}" — referensi dapat salah sasaran`, { sheetId: sid, rowId: rid });
    }
    rowsBySheet.set(sid, rowIds);
    itemsBySheet.set(sid, itemIds);
  }

  // Target referensi, satuan, dan siklus baris→baris.
  interface Edge { from: string; to: string }
  const edges: Edge[] = [];
  const seenCycle = new Set<string>();
  for (const rr of refs) {
    const targetSheet = rr.ref.sheetId ?? rr.sheetId;
    const where = { sheetId: rr.sheetId, itemId: rr.itemId, rowId: rr.rowId };
    if (!sheetIds.has(targetSheet)) {
      push("warn", VOLUME_ISSUE_CODES.REF_TARGET, `Rincian "${rr.rowId}": sheet target "${targetSheet}" tidak ditemukan`, where);
      continue;
    }
    if (rr.ref.kind === "sheet") {
      if (!sheetIds.has(rr.ref.id)) push("warn", VOLUME_ISSUE_CODES.REF_TARGET, `Rincian "${rr.rowId}": sheet "${rr.ref.id}" tidak ditemukan`, where);
      continue;
    }
    if (rr.ref.kind === "item") {
      const unit = itemsBySheet.get(targetSheet)?.get(rr.ref.id);
      if (unit === undefined) push("warn", VOLUME_ISSUE_CODES.REF_TARGET, `Rincian "${rr.rowId}": pekerjaan target "${rr.ref.id}" tidak ditemukan`, where);
      else if (unit && rr.itemUnit && unit !== rr.itemUnit) push("warn", VOLUME_ISSUE_CODES.REF_UNIT, `Rincian "${rr.rowId}": satuan target "${unit}" berbeda dari "${rr.itemUnit}"`, where);
      continue;
    }
    // kind row
    const targetRows = rowsBySheet.get(targetSheet);
    const owners = rr.ref.itemId ? targetRows?.get(rr.ref.id)?.filter((o) => o.itemId === rr.ref.itemId) : targetRows?.get(rr.ref.id);
    if (!owners || !owners.length) {
      push("warn", VOLUME_ISSUE_CODES.REF_TARGET, `Rincian "${rr.rowId}": baris target "${rr.ref.id}"${rr.ref.itemId ? ` (item ${rr.ref.itemId})` : ""} tidak ditemukan`, where);
      continue;
    }
    if (owners.length === 1 && owners[0].itemUnit && rr.itemUnit && owners[0].itemUnit !== rr.itemUnit)
      push("warn", VOLUME_ISSUE_CODES.REF_UNIT, `Rincian "${rr.rowId}": satuan target "${owners[0].itemUnit}" berbeda dari "${rr.itemUnit}"`, where);
    if (owners.length === 1) edges.push({ from: `${rr.sheetId}\u0000${rr.rowId}`, to: `${targetSheet}\u0000${rr.ref.id}` });
  }
  // Deteksi siklus (DFS warna) tanpa rekursi.
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    const cur = adj.get(e.from);
    if (cur) cur.push(e.to);
    else adj.set(e.from, [e.to]);
  }
  const color = new Map<string, 0 | 1 | 2>();
  for (const start of adj.keys()) {
    if (color.get(start)) continue;
    const stack: { n: string; i: number }[] = [{ n: start, i: 0 }];
    color.set(start, 1);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const next = adj.get(top.n)?.[top.i];
      if (next === undefined) {
        color.set(top.n, 2);
        stack.pop();
        continue;
      }
      top.i++;
      const c = color.get(next) ?? 0;
      if (c === 1) {
        const key = [top.n, next].sort().join("|");
        if (!seenCycle.has(key)) {
          seenCycle.add(key);
          const [sheetId, rowId] = top.n.split("\u0000");
          push("warn", VOLUME_ISSUE_CODES.REF_CYCLE, `Referensi siklus terdeteksi pada rincian "${rowId}" (sheet ${sheetId})`, { sheetId, rowId });
        }
      } else if (c === 0) {
        color.set(next, 1);
        stack.push({ n: next, i: 0 });
      }
    }
  }

  // Target refIds sel tabel: diperiksa terhadap gabungan ID seluruh sheet (P4 memperdalam graph).
  if (cellRefs.length) {
    const known = new Set<string>([p.id, ...sheetIds]);
    for (const sh of allSheetEntries(p)) {
      for (const it of sh.project.items) {
        known.add(it.id);
        for (const r of it.vol ?? []) known.add(r.id);
        for (const t of it.volTables ?? []) for (const r of t.rows) known.add(r.id);
      }
    }
    for (const cr of cellRefs) {
      if (!known.has(cr.id)) push("warn", VOLUME_ISSUE_CODES.REF_TARGET, `Sel "${cr.rowId}/${cr.columnId}": ID referensi "${cr.id}" tidak ditemukan`, { sheetId: cr.sheetId, itemId: cr.itemId, rowId: cr.rowId });
    }
  }
  return out;
}
