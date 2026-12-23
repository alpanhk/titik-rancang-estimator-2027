// P7 (A7) — Dokumen 08/09: SATU model laporan volume bersama A8 (PDF/XLSX).
// Kolom standar persis 12: NO | URAIAN PEKERJAAN | KET | PJG | LBR | TINGGI | LUAS/ISI | JML | KOEFISIEN | ISI | VOLUME | SAT.
// Aturan: hierarki bab/subbab identik RAB; subtotal bersih per item HANYA sekali (baris item);
// rincian bertingkat dengan isi bertanda; sel tidak relevan kosong (bukan 0); kosong ≠ nol.
// Tidak menghitung ulang rumus volume sendiri: hasil rincian memakai mesin domain/volume.ts
// dan anti hitung ganda memakai aturan keluaran aktif volumeP1.itemVolumeSource.
import { compute, itemVolume } from "./compute";
import type { Computed, Row } from "./compute";
import { VOL_KINDS, volRowValue } from "./volume";
import { calculationRevision, evaluateTableA12, hasItemRefs, resolveVolumeNode } from "./volumeA12";
import {
  VOLUME_ISSUE_CODES,
  activeOutputColumn,
  activeVolumeTable,
  inheritedItemMetaWithSources,
  itemVolumeSource,
  sheetViews,
  validateVolumeProject,
} from "./volumeP1";
import type { VolumeIssue, VolumeSheetView } from "./volumeP1";
import type {
  ItemMeta,
  Project,
  VolRef,
  VolRow,
  VolumeCell,
  VolumeCellStatus,
  VolumeColumn,
  VolumeTable,
  VolumeTableRow,
  WorkItem,
} from "./types";

// ---------- kontrak kolom ----------

/** 12 kolom standar dokumen 08/09 (urutan dan judul persis aturan KOLOM). */
export const VOLUME_DOC_COLUMNS = [
  "NO",
  "URAIAN PEKERJAAN",
  "KET",
  "PJG",
  "LBR",
  "TINGGI",
  "LUAS/ISI",
  "JML",
  "KOEFISIEN",
  "ISI",
  "VOLUME",
  "SAT",
] as const;
export type VolumeDocColumn = (typeof VOLUME_DOC_COLUMNS)[number];

export const VOLUME_DOC_MODES = ["konvensional", "detail-teknis", "ringkas"] as const;
export type VolumeDocMode = (typeof VOLUME_DOC_MODES)[number];

/** Arti tiap kolom untuk tooltip UI (KOLOM: jelaskan arti dan unit). */
export const VOLUME_DOC_COLUMN_HINTS: Record<VolumeDocColumn, string> = {
  NO: "Nomor pekerjaan dari RAB (bab/subbab/pekerjaan), bukan identitas tersimpan.",
  "URAIAN PEKERJAAN": "Nama pekerjaan induk dari RAB, atau keterangan rincian di bawahnya.",
  KET: "Lokasi, as/grid, gambar + revisi, tipe, lantai, potongan, satuan dimensi, sumber nilai.",
  PJG: "Panjang rincian (satuan dimensi baris; kosong bila tidak relevan).",
  LBR: "Lebar rincian (satuan dimensi baris).",
  TINGGI: "Tinggi rincian (satuan dimensi baris).",
  "LUAS/ISI": "Besaran antara per unit elemen (tanpa jumlah dan koefisien).",
  JML: "Banyaknya elemen (nilai mutlak; tanda potongan ada di KOEFISIEN).",
  KOEFISIEN: "Pengali bertanda: ±1, atau faktor (mis. kg/m³) untuk jenis faktor.",
  ISI: "Hasil rincian bertanda = LUAS/ISI × JML × KOEFISIEN.",
  VOLUME: "Volume bersih item untuk RAB — dicetak SEKALI pada baris item, bukan pada rincian.",
  SAT: "Satuan pekerjaan diwariskan dari RAB.",
};

// ---------- opsi ----------

export interface VolumeDocOptions {
  mode: VolumeDocMode;
  scope?: { sheetIds?: string[]; nodeId?: string };
  /** Kolom yang dicetak (subset 12 kolom standar; urutan standar dipertahankan). Kosong/bawaan = semua 12. */
  columns?: VolumeDocColumn[];
  showGrid?: boolean;
  showFloor?: boolean;
  showDrawing?: boolean;
  showFormula?: boolean;
  showSource?: boolean;
}

/** Props panel dokumen (kontrak P1 §8). Panel nyata memakai `PanelProps` di panels/laporan.tsx. */
export interface VolumeDocPanelProps {
  panelId: string;
}

/** Bawaan per mode: detail-teknis membuka rumus + sumber; mode lain ringkas. */
export function defaultVolumeDocOptions(mode: VolumeDocMode = "konvensional"): VolumeDocOptions {
  const teknis = mode === "detail-teknis";
  return {
    mode,
    showGrid: true,
    showFloor: true,
    showDrawing: true,
    showFormula: teknis,
    showSource: teknis,
  };
}

/** Normalisasi opsi (nilai asing jatuh ke bawaan; tidak pernah melempar). */
export function normalizeVolumeDocOptions(raw?: Partial<VolumeDocOptions> | null): VolumeDocOptions {
  const mode: VolumeDocMode =
    raw && typeof raw.mode === "string" && (VOLUME_DOC_MODES as readonly string[]).includes(raw.mode)
      ? (raw.mode as VolumeDocMode)
      : "konvensional";
  const out: VolumeDocOptions = { ...defaultVolumeDocOptions(mode) };
  if (raw?.scope && typeof raw.scope === "object") {
    const scope: NonNullable<VolumeDocOptions["scope"]> = {};
    if (Array.isArray(raw.scope.sheetIds)) {
      const ids = raw.scope.sheetIds.filter((x): x is string => typeof x === "string" && x.trim().length > 0);
      if (ids.length) scope.sheetIds = ids;
    }
    if (typeof raw.scope.nodeId === "string" && raw.scope.nodeId.trim()) scope.nodeId = raw.scope.nodeId;
    if (scope.sheetIds || scope.nodeId) out.scope = scope;
  }
  if (Array.isArray(raw?.columns)) {
    // Pilihan kolom kustom: nama tak dikenal dibuang, duplikat digabung, urutan standar KOLOM dipertahankan
    // agar arti posisi kolom (dan formula ekspor) tetap sama di layar, PDF dan XLSX.
    const known = new Set<string>(VOLUME_DOC_COLUMNS);
    const list: unknown[] = raw.columns;
    const picked = new Set(list.filter((x): x is VolumeDocColumn => typeof x === "string" && known.has(x)));
    if (picked.size) out.columns = VOLUME_DOC_COLUMNS.filter((c) => picked.has(c));
  }
  for (const k of ["showGrid", "showFloor", "showDrawing", "showFormula", "showSource"] as const) {
    const v = raw?.[k];
    out[k] = typeof v === "boolean" ? v : out[k];
  }
  return out;
}

// ---------- model ----------

export interface VolumeDocRow {
  no: string;
  uraian: string;
  ket: string;
  pjg?: number;
  lbr?: number;
  tinggi?: number;
  luasIsi?: number;
  jml?: number;
  koef?: number;
  isi?: number;
  /** Baris item = volume neto (dicetak sekali). Baris detail = kontribusi bertanda (jangan dijumlahkan bersama baris item). */
  volume: number;
  sat: string;
  sourceIds: string[];
  kind: "item" | "detail";
  // ---- tambahan P7 (opsional, aditif) ----
  /** Satuan mentah PJG/LBR/TINGGI (VolumeUnit untuk rincian lama; teks kolom untuk tabel). */
  dimUnit?: string;
  /** Lebar kedua trapesium (tidak punya kolom 12 standar; disebut di KET). */
  l2?: number;
  /** Satuan hasil baris (kolom unit tabel), bila ada. */
  unit?: string;
  /** Volume belum ada: JANGAN cetak 0; tampilkan sel kosong. */
  empty?: boolean;
  status?: VolumeCellStatus;
  msg?: string;
  ref?: VolRef;
  bim?: boolean;
}

export interface VolumeDocChapterRef {
  id: string;
  no: string;
  name: string;
  level: number;
}

export interface VolumeDocChapter extends VolumeDocChapterRef {
  sheetId: string;
  parentId?: string;
  parentNo?: string;
}

export interface VolumeDocGroup {
  no: string;
  name: string;
  rows: VolumeDocRow[];
  /** = rows[0].volume (baris item). Jangan cetak total ini DAN baris item bersamaan. */
  total: number;
  // ---- tambahan P7 (opsional, aditif) ----
  itemId?: string;
  sheetId?: string;
  unit?: string;
  chapterPath?: VolumeDocChapterRef[];
  sourceKind?: "table" | "legacy" | "qty" | "none";
  bruto?: number;
  potongan?: number;
  empty?: boolean;
  note?: string;
}

export interface VolumeDocUnitTotal {
  unit: string;
  total: number;
  items: number;
}

export interface VolumeDocHeader {
  project: string;
  lokasi?: string;
  gedung: string[];
  sheets: string[];
  /** Referensi gambar + revisi unik dari metadata pekerjaan. */
  drawings: string[];
}

export interface VolumeDocModel {
  groups: VolumeDocGroup[];
  /** Total hanya bermakna bila SATU satuan; campuran satuan tidak pernah dijumlahkan (lihat units). */
  total: number;
  issues: VolumeIssue[];
  sheets: { id: string; name: string }[];
  // ---- tambahan P7 (opsional, aditif) ----
  mode: VolumeDocMode;
  options: VolumeDocOptions;
  columns: readonly VolumeDocColumn[];
  chapters: VolumeDocChapter[];
  units: VolumeDocUnitTotal[];
  totalUnit?: string;
  totalMixed?: boolean;
  header: VolumeDocHeader;
}

// ---------- util angka/teks ----------

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const cleanText = (s?: string): string | undefined => {
  const t = s?.trim();
  return t ? t : undefined;
};

/** Angka tampilan gaya Indonesia tanpa kehilangan presisi tersimpan (pembulatan hanya tampilan). */
export function fmtVolumeNumber(v: number, dec = 3): string {
  if (!isNum(v)) return "—";
  const d = Number.isInteger(dec) && dec >= 0 && dec <= 6 ? dec : 3;
  const p = 10 ** d;
  return (Math.round(v * p) / p).toLocaleString("id-ID", { maximumFractionDigits: d });
}

const metaParts = (meta: ItemMeta, o: VolumeDocOptions): string[] => {
  const parts: string[] = [];
  if (o.showFloor && cleanText(meta.lantai)) parts.push(`Lantai ${meta.lantai!.trim()}`);
  if (o.showGrid && cleanText(meta.grid)) parts.push(`As ${meta.grid!.trim()}`);
  if (o.showDrawing && cleanText(meta.gambar)) parts.push(`Gambar ${meta.gambar!.trim()}${cleanText(meta.revisi) ? ` rev.${meta.revisi!.trim()}` : ""}`);
  else if (o.showDrawing && cleanText(meta.revisi)) parts.push(`Revisi ${meta.revisi!.trim()}`);
  if (cleanText(meta.tipe)) parts.push(`Tipe ${meta.tipe!.trim()}`);
  if (cleanText(meta.zona)) parts.push(`Zona ${meta.zona!.trim()}`);
  if (cleanText(meta.catatan)) parts.push(meta.catatan!.trim());
  return parts;
};

/** Ekspresi rincian dengan nilai terpasang (tampilan saja; bukan mesin hitung). */
export function volumeRowExpr(r: VolRow): string {
  const m: Record<string, number | undefined> = { n: r.n, P: r.p, L1: r.l, L2: r.l2, L: r.l, T: r.t, k: r.k };
  return VOL_KINDS[r.kind].expr.replace(/L1|L2|n|P|L|T|k/g, (t) => (m[t] === undefined ? t : fmtVolumeNumber(m[t])));
}

const refText = (ref: VolRef): string => {
  const f = ref.factor !== undefined && ref.factor !== 1 ? ` ×${fmtVolumeNumber(ref.factor)}` : "";
  const op = ref.op ? ` (${ref.op})` : "";
  const sheet = ref.sheetId ? ` @${ref.sheetId}` : "";
  return `ref ${ref.kind}:${ref.id}${f}${op}${sheet}`;
};

const STATUS_RANK: Record<VolumeCellStatus, number> = { empty: 0, ok: 1, stale: 2, warn: 3, error: 4 };

// ---------- rincian lama (VolRow) ----------

function legacyDetailRow(r: VolRow, meta: ItemMeta, o: VolumeDocOptions, detailMeta: boolean, resolved?: number): VolumeDocRow {
  const manual = volRowValue(r);
  const unresolved = resolved !== undefined && !Number.isFinite(resolved);
  const isi = resolved !== undefined && Number.isFinite(resolved) ? resolved : manual;
  const hasDims = VOL_KINDS[r.kind].f.length > 0;
  // Besaran antara per unit elemen memakai mesin yang sama (n=1, k=1) agar rumus tidak disalin.
  const luasIsi = hasDims ? VOL_KINDS[r.kind].fn({ ...r, n: 1, k: 1 }) : undefined;
  const sign = r.n < 0 ? -1 : 1;
  const jml = Math.abs(r.n);
  const koef = sign * (r.kind === "faktor" && isNum(r.k) ? r.k : 1);
  const parts: string[] = [];
  if (detailMeta) parts.push(...metaParts(meta, o));
  if (isNum(r.l2)) parts.push(`L2=${fmtVolumeNumber(r.l2)}`);
  if (r.unit && r.unit !== "m") parts.push(`satuan dimensi ${r.unit}`);
  if (r.ref) parts.push(refText(r.ref));
  if (unresolved) parts.push("referensi tidak terselesaikan (siklus/target)");
  else if (r.ref && isNum(resolved)) parts.push(`nilai referensi ${fmtVolumeNumber(resolved)}`);
  if (r.tpl) parts.push(`tpl ${r.tpl}`);
  if (r.src === "bim") parts.push("sumber BIM");
  if (o.showFormula) parts.push(`rumus ${volumeRowExpr(r)} = ${fmtVolumeNumber(isi)}`);
  if (o.showSource) parts.push(`ID ${[r.id, ...(r.ref ? [r.ref.id] : [])].join(", ")}`);
  const sourceIds = [r.id, ...(r.ref ? [r.ref.id] : [])];
  return {
    no: "",
    uraian: `${isi < 0 ? "− " : ""}${r.ket || VOL_KINDS[r.kind].label}`,
    ket: parts.join(" · "),
    pjg: VOL_KINDS[r.kind].f.includes("p") ? r.p : undefined,
    lbr: VOL_KINDS[r.kind].f.includes("l") ? r.l : undefined,
    tinggi: VOL_KINDS[r.kind].f.includes("t") ? r.t : undefined,
    luasIsi,
    jml,
    koef,
    isi,
    volume: isi,
    sat: "",
    sourceIds,
    kind: "detail",
    dimUnit: r.unit,
    l2: isNum(r.l2) ? r.l2 : undefined,
    ref: r.ref,
    bim: r.src === "bim" || undefined,
  };
}

// ---------- rincian tabel fleksibel ----------

interface TableMapping {
  output?: VolumeColumn;
  dims: (VolumeColumn | undefined)[];
  jml?: VolumeColumn;
  koef?: VolumeColumn;
  luas?: VolumeColumn;
  sat?: VolumeColumn;
  used: Set<string>;
}

const NAME_DIM: { slot: number; re: RegExp }[] = [
  { slot: 0, re: /^(p|pjg|panjang|length)(\b|[._-]|$)/i },
  { slot: 1, re: /^(l|lbr|lebar|width)(\b|[._-]|$)/i },
  { slot: 2, re: /^(t|tinggi|height)(\b|[._-]|$)/i },
];
const NAME_JML = /^(jml|jumlah|qty|banyak|count|n)(\b|[._-]|$)/i;
const NAME_KOEF = /^(koef|koefisien|faktor|factor|pengali)(\b|[._-]|$)/i;
const NAME_LUAS = /^(luas|area|isi)(\b|[._-]|$)/i;

function mapTableColumns(t: VolumeTable): TableMapping {
  const m: TableMapping = { dims: [undefined, undefined, undefined], used: new Set() };
  m.output = t.columns.find((c) => c.id === t.outputColumnId);
  if (m.output) m.used.add(m.output.id);
  // 1) nama yang jelas lebih dulu
  for (const c of t.columns) {
    if (m.used.has(c.id) || c.type === "text" || c.type === "choice") continue;
    const slot = NAME_DIM.find((d) => d.re.test(c.name.trim()));
    if (slot && !m.dims[slot.slot]) {
      m.dims[slot.slot] = c;
      m.used.add(c.id);
    }
  }
  // 2) sisa kolom berperan dimensi mengisi slot kosong sesuai urutan
  for (const c of t.columns) {
    if (m.used.has(c.id) || c.role !== "dimension") continue;
    const free = m.dims.findIndex((x) => !x);
    if (free < 0) break;
    m.dims[free] = c;
    m.used.add(c.id);
  }
  for (const c of t.columns) {
    if (m.used.has(c.id)) continue;
    if (!m.jml && c.type !== "text" && c.type !== "choice" && NAME_JML.test(c.name.trim())) {
      m.jml = c;
      m.used.add(c.id);
    } else if (!m.koef && (NAME_KOEF.test(c.name.trim()) || c.type === "percent")) {
      m.koef = c;
      m.used.add(c.id);
    } else if (!m.luas && c.type !== "text" && c.type !== "choice" && NAME_LUAS.test(c.name.trim())) {
      m.luas = c;
      m.used.add(c.id);
    } else if (!m.sat && c.type === "unit") {
      m.sat = c;
      m.used.add(c.id);
    }
  }
  return m;
}

const cellNum = (row: VolumeTableRow, col?: VolumeColumn): number | undefined => {
  if (!col) return undefined;
  const v = row.cells[col.id]?.value;
  return isNum(v) ? v : undefined;
};
const cellValueText = (cell: VolumeCell | undefined, col: VolumeColumn): string | undefined => {
  const v = cell?.value;
  if (v === undefined || v === null || v === "") return undefined;
  if (isNum(v)) return col.type === "percent" ? `${fmtVolumeNumber(v)}%` : col.unit ? `${fmtVolumeNumber(v)} ${col.unit}` : fmtVolumeNumber(v);
  return String(v);
};

function tableDetailRow(t: VolumeTable, row: VolumeTableRow, idx: number, m: TableMapping, meta: ItemMeta, o: VolumeDocOptions, detailMeta: boolean): VolumeDocRow | null {
  const outCell = m.output ? row.cells[m.output.id] : undefined;
  const isi = outCell && isNum(outCell.value) ? outCell.value : undefined;
  if (isi === undefined) return null;
  const dims = m.dims.map((col) => cellNum(row, col));
  const jml = cellNum(row, m.jml);
  const koefRaw = cellNum(row, m.koef);
  const koef = koefRaw !== undefined && m.koef?.type === "percent" ? koefRaw / 100 : koefRaw;
  const luasIsi = cellNum(row, m.luas);
  const sat = m.sat ? (row.cells[m.sat.id]?.unit ?? m.sat.unit) : undefined;
  const refIds: string[] = [];
  const seen = new Set<string>();
  const statuses: VolumeCellStatus[] = [];
  const msgs: string[] = [];
  for (const col of t.columns) {
    const cell = row.cells[col.id];
    if (!cell) continue;
    for (const id of cell.refIds ?? []) if (!seen.has(id)) { seen.add(id); refIds.push(id); }
    if (cell.status) statuses.push(cell.status);
    if (cell.msg) msgs.push(`${col.name}: ${cell.msg}`);
  }
  const status = statuses.sort((a, b) => STATUS_RANK[b] - STATUS_RANK[a])[0];
  const parts: string[] = [];
  if (detailMeta) parts.push(...metaParts(meta, o));
  if (sat) parts.push(`satuan ${sat}`);
  // Sel lain yang tidak menempati kolom 12 standar tetap terbaca di KET.
  for (const col of t.columns) {
    if (col.id === m.output?.id || m.used.has(col.id)) continue;
    const cell = row.cells[col.id];
    const txt = cellValueText(cell, col);
    const technical = col.type === "text" || col.type === "choice" || col.type === "unit" || col.type === "reference" || col.type === "bim" || (cell?.status && cell.status !== "ok");
    if (txt === undefined) continue;
    if (o.mode === "detail-teknis" || technical) parts.push(`${col.name}=${txt}`);
  }
  if (o.showFormula) {
    for (const col of t.columns) {
      const raw = row.cells[col.id]?.raw?.trim();
      if (raw) parts.push(`${col.name} asli: ${raw}`);
    }
  }
  if (refIds.length) parts.push(`ref ${refIds.join(", ")}`);
  if (status && status !== "ok" && status !== "empty") parts.push(`${status}${msgs.length ? `: ${msgs.join("; ")}` : ""}`);
  if (o.showSource) parts.push(`ID ${[row.id, ...refIds].join(", ")}`);
  const labelCol = t.columns.find((c) => (c.type === "text" || c.type === "choice") && c.id !== m.output?.id && typeof row.cells[c.id]?.value === "string" && String(row.cells[c.id]?.value).trim());
  const label = labelCol ? String(row.cells[labelCol.id]!.value).trim() : `${t.name} · baris ${idx + 1}`;
  return {
    no: "",
    uraian: `${isi < 0 ? "− " : ""}${label}`,
    ket: parts.join(" · "),
    pjg: dims[0],
    lbr: dims[1],
    tinggi: dims[2],
    luasIsi,
    jml,
    koef,
    isi,
    volume: isi,
    sat: "",
    sourceIds: [row.id, ...refIds],
    kind: "detail",
    dimUnit: m.dims.find((c) => !!c)?.unit,
    unit: sat,
    status,
    msg: msgs.length ? msgs.join("; ") : undefined,
  };
}

// ---------- lingkup sheet ----------

const activeSheetId = (p: Project): string => p.multiRab?.activeId ?? p.id;

function scopedSheets(p: Project, scope?: VolumeDocOptions["scope"]): VolumeSheetView[] {
  const views = sheetViews(p);
  if (scope?.sheetIds?.length) {
    const want = new Set(scope.sheetIds);
    return views.filter((v) => want.has(v.sheetId));
  }
  if (scope?.nodeId && p.multiRab) {
    const nodes = p.multiRab.nodes;
    const byId = new Map(nodes.map((n) => [n.id, n]));
    if (byId.has(scope.nodeId)) {
      // Subtree node: lokasi/gedung/sheet di bawahnya.
      const allowed = new Set<string>();
      for (const n of nodes) {
        let cur: typeof n | undefined = n;
        const guard = new Set<string>();
        while (cur && !guard.has(cur.id)) {
          guard.add(cur.id);
          if (cur.id === scope.nodeId) { allowed.add(n.id); break; }
          cur = cur.parentId ? byId.get(cur.parentId) : undefined;
        }
      }
      return views.filter((v) => allowed.has(v.sheetId));
    }
  }
  return views.filter((v) => v.sheetId === activeSheetId(p));
}

// ---------- pembangun ----------

const itemSourceText = (item: WorkItem, src: ReturnType<typeof itemVolumeSource>): string => {
  if (src.kind === "table") {
    const t = activeVolumeTable(item);
    const col = activeOutputColumn(item);
    return `volume: keluaran tabel "${t?.name ?? src.tableId ?? "?"}" kolom "${col?.name ?? src.columnId ?? "?"}"`;
  }
  if (src.kind === "legacy") return `volume: rincian lama (${item.vol?.length ?? 0} baris)`;
  if (src.kind === "qty") return `volume manual langsung${item.qtyExpr?.trim() ? ` (${item.qtyExpr.trim()})` : ""}`;
  return "volume belum diisi";
};

/** Ringkas metadata + sumber rincian untuk baris item. */
function itemKet(item: WorkItem, src: ReturnType<typeof itemVolumeSource>, meta: ItemMeta, o: VolumeDocOptions, bruto: number, potongan: number, volume: number, skippedTableRows: number): string {
  const parts: string[] = [];
  parts.push(...metaParts(meta, o));
  parts.push(itemSourceText(item, src));
  if (src.kind === "table") {
    const col = activeOutputColumn(item);
    if (col?.unit && item.unit && col.unit !== item.unit) parts.push(`satuan keluaran ${col.unit}`);
  }
  if (bruto || potongan) parts.push(`bruto ${fmtVolumeNumber(bruto)} · potongan ${fmtVolumeNumber(potongan)} · neto ${fmtVolumeNumber(volume)}`);
  if (src.ignored?.legacyRows) parts.push(`${src.ignored.legacyRows} rincian lama diabaikan (keluaran tabel aktif)`);
  if (src.ignored?.inactiveTables) parts.push(`${src.ignored.inactiveTables} tabel nonaktif tidak dihitung`);
  if (src.kind !== "qty" && isNum(item.qty)) parts.push(`qty ${fmtVolumeNumber(item.qty)} diabaikan (bukan keluaran aktif)`);
  if (skippedTableRows > 0) parts.push(`${skippedTableRows} baris tabel tanpa keluaran numerik dilewati`);
  if (item.vol?.some((r) => r.src === "bim")) parts.push("sumber BIM");
  if (item.vol?.some((r) => r.ref)) parts.push("referensi terhubung");
  if (o.showSource) parts.push(`ID ${item.id}`);
  return parts.join(" · ");
}

function buildItemGroup(view: VolumeSheetView, sp: Project, r: Row, chapterPath: VolumeDocChapterRef[], o: VolumeDocOptions, issues: VolumeIssue[], drawings: Set<string>, root: Project): VolumeDocGroup {
  const item = r.item;
  const src = itemVolumeSource(item);
  const refAware = hasItemRefs(item);
  let evaluatedVolume: number | undefined;
  const metaInfo = inheritedItemMetaWithSources(sp.items, item.id);
  const meta = metaInfo.meta;
  for (const k of ["gambar", "revisi"] as const) {
    const v = cleanText(meta[k]);
    if (v) drawings.add(k === "gambar" ? `Gambar ${v}${cleanText(meta.revisi) ? ` rev.${meta.revisi!.trim()}` : ""}` : `Revisi ${v}`);
  }
  const detailMeta = o.mode === "detail-teknis";
  const details: VolumeDocRow[] = [];
  let skippedTableRows = 0;
  if (src.kind === "table") {
    const t = activeVolumeTable(item);
    if (t) {
      const m = mapTableColumns(t);
      // Satu revisi: tabel dari calculationRevision sudah memuat nilai referensi
      // segar, lalu dinilai mesin A3 yang sama dengan RAB. Cache asli tetap
      // tersedia untuk audit dan tidak berubah saat ekspor.
      const evaluated = evaluateTableA12(t);
      if (evaluated) {
        evaluatedVolume = evaluated.output.filled ? evaluated.output.value : Number.NaN;
        issues.push(...evaluated.issues.map((issue) => ({ ...issue, sheetId: view.sheetId, itemId: item.id })));
      }
      t.rows.forEach((row, i) => {
        const evaluatedRow = evaluated?.rows[i];
        const d = tableDetailRow(t, evaluatedRow ? { ...row, cells: evaluatedRow.cells } : row, i, m, meta, o, detailMeta);
        if (d) details.push(d);
        else skippedTableRows++;
      });
      if (skippedTableRows > 0) {
        issues.push({
          code: VOLUME_ISSUE_CODES.TABLE_OUTPUT,
          sev: "warn",
          msg: `Tabel "${t.name}" punya ${skippedTableRows} baris tanpa nilai keluaran numerik — baris itu tidak masuk dokumen 08.`,
          sheetId: view.sheetId,
          itemId: item.id,
        });
      }
    }
  } else if (item.vol?.length) {
    for (const vr of item.vol) {
      // A12: baris ber-referensi ditampilkan dengan nilai hasil resolusi P4 yang
      // sama dengan RAB (bukan nilai manual mentah), agar subtotal item = jumlah rincian.
      const resolved = refAware && vr.ref ? resolveVolumeNode(root, view.sheetId, { itemId: item.id, rowId: vr.id }) : undefined;
      details.push(legacyDetailRow(vr, meta, o, detailMeta, resolved));
    }
  }

  let bruto = 0;
  let potongan = 0;
  for (const d of details) {
    if (!isNum(d.isi)) continue;
    if (d.isi > 0) bruto += d.isi;
    else if (d.isi < 0) potongan += -d.isi;
  }
  const rawVolume = refAware ? resolveVolumeNode(root, view.sheetId, { itemId: item.id }) : evaluatedVolume ?? src.value;
  const empty = !isNum(rawVolume);
  const volume = isNum(rawVolume) ? rawVolume : 0;
  if (empty) {
    issues.push({
      code: src.kind === "table" ? VOLUME_ISSUE_CODES.TABLE_OUTPUT : VOLUME_ISSUE_CODES.ROW_VALUE,
      sev: "warn",
      msg: src.kind === "none"
        ? "Volume pekerjaan belum diisi (rincian/qty/keluaran tabel kosong) — sel VOLUME dikosongkan, bukan 0."
        : "Keluaran tabel aktif belum punya nilai numerik — volume item kosong, rincian lama tidak dipakai.",
      sheetId: view.sheetId,
      itemId: item.id,
    });
  }
  if (!details.length && !empty) {
    // Volume langsung (qty) tanpa rincian: bruto/potongan dari tandanya.
    bruto = Math.max(volume, 0);
    potongan = Math.max(-volume, 0);
  }

  const itemRow: VolumeDocRow = {
    no: r.path,
    uraian: item.name,
    ket: itemKet(item, src, meta, o, bruto, potongan, volume, skippedTableRows),
    volume,
    sat: item.unit ?? "",
    sourceIds: [item.id, ...(src.tableId ? [src.tableId] : []), ...(src.columnId ? [src.columnId] : [])],
    kind: "item",
    empty,
  };
  const rows = o.mode === "ringkas" ? [itemRow] : [itemRow, ...details];
  const bab = chapterPath[0];
  const note = [
    bab ? `${bab.no} ${bab.name}` : "",
    empty ? "volume kosong" : "",
  ].filter(Boolean).join(" · ");
  return {
    no: r.path,
    name: item.name,
    rows,
    total: volume,
    itemId: item.id,
    sheetId: view.sheetId,
    unit: item.unit ?? "",
    chapterPath,
    sourceKind: src.kind,
    bruto,
    potongan,
    empty,
    note: note || undefined,
  };
}

/**
 * Bangun model dokumen 08/09 untuk satu/banyak sheet.
 * Lingkup: `sheetIds` eksplisit menang; selain itu `nodeId` (subtree Multi-RAB); bawaan sheet aktif.
 * Setiap sheet dihitung SEKALI (sheetViews unik) dan item mengikuti urutan RAB apa adanya.
 */
export function buildVolumeDoc(p: Project, opts?: Partial<VolumeDocOptions>): VolumeDocModel {
  const o = normalizeVolumeDocOptions(opts);
  // Satu revisi perhitungan untuk seluruh dokumen (08/09, PDF/XLSX, pratinjau):
  // cache basi tidak pernah tercetak sebagai hasil sekarang.
  const rp = calculationRevision(p);
  const views = scopedSheets(rp, o.scope);
  const viewIds = new Set(views.map((v) => v.sheetId));
  const issues: VolumeIssue[] = validateVolumeProject(rp).filter((i) => !i.sheetId || viewIds.has(i.sheetId));
  const groups: VolumeDocGroup[] = [];
  const chapters: VolumeDocChapter[] = [];
  const drawings = new Set<string>();

  for (const view of views) {
    const sp = view.project;
    let c: Computed;
    try {
      c = compute(sp);
    } catch (e) {
      issues.push({ code: VOLUME_ISSUE_CODES.TABLE, sev: "error", msg: `RAB sheet "${view.name}" gagal dihitung: ${e instanceof Error ? e.message : String(e)}`, sheetId: view.sheetId });
      continue;
    }
    const stack: Row[] = [];
    for (const row of c.rows) {
      while (stack.length && stack[stack.length - 1].level >= row.level) stack.pop();
      if (row.type === "group") {
        stack.push(row);
        chapters.push({
          id: row.id,
          no: row.path,
          name: row.name,
          level: row.level,
          sheetId: view.sheetId,
          parentId: row.parent ?? undefined,
          parentNo: row.parent ? c.byId.get(row.parent)?.path : undefined,
        });
        continue;
      }
      const chapterPath: VolumeDocChapterRef[] = stack.map((g) => ({ id: g.id, no: g.path, name: g.name, level: g.level }));
      groups.push(buildItemGroup(view, sp, row, chapterPath, o, issues, drawings, rp));
    }
  }

  const unitMap = new Map<string, { total: number; items: number }>();
  for (const g of groups) {
    if (g.empty) continue;
    const u = g.unit || "(tanpa satuan)";
    const cur = unitMap.get(u) ?? { total: 0, items: 0 };
    cur.total += g.total;
    cur.items += 1;
    unitMap.set(u, cur);
  }
  const units: VolumeDocUnitTotal[] = [...unitMap.entries()]
    .map(([unit, v]) => ({ unit, total: v.total, items: v.items }))
    .sort((a, b) => a.unit.localeCompare(b.unit));
  const totalMixed = units.length > 1;
  const sheets = views.map((v) => ({ id: v.sheetId, name: v.name }));
  return {
    groups,
    total: totalMixed ? 0 : (units[0]?.total ?? 0),
    issues,
    sheets,
    mode: o.mode,
    options: o,
    columns: o.columns ?? VOLUME_DOC_COLUMNS,
    chapters,
    units,
    ...(totalMixed ? { totalMixed: true } : units.length === 1 ? { totalUnit: units[0].unit } : {}),
    header: {
      project: p.info.name,
      ...(cleanText(p.info.lokasi) ? { lokasi: p.info.lokasi.trim() } : {}),
      gedung: [...new Set(views.flatMap((v) => v.chain.filter((n) => n.kind === "gedung").map((n) => n.name)))],
      sheets: sheets.map((s) => s.name),
      drawings: [...drawings].sort(),
    },
  };
}

// ---------- aliran cetak (pita bab/subbab + baris) ----------

export type VolumeDocBlock =
  | { kind: "chapter"; sheetId: string; chapter: VolumeDocChapter; depth: number }
  | { kind: "row"; sheetId: string; group: VolumeDocGroup; row: VolumeDocRow };

/**
 * Nilai 12 kolom untuk satu baris (undefined = sel kosong). Dipakai UI 08 dan A8 agar
 * pemetaan kolom tidak pernah berbeda: VOLUME hanya pada baris item, SAT hanya pada item.
 */
export function volumeDocCells(r: VolumeDocRow): (string | number | undefined)[] {
  return volumeDocCellsFor(r, VOLUME_DOC_COLUMNS);
}

/**
 * Nilai untuk subset kolom terpilih (format kustom Q7) dengan arti sel yang sama persis
 * seperti 12 kolom standar: VOLUME hanya pada baris item, SAT hanya pada item.
 */
export function volumeDocCellsFor(r: VolumeDocRow, columns: readonly VolumeDocColumn[]): (string | number | undefined)[] {
  return columns.map((column) => {
    switch (column) {
      case "NO": return r.no || undefined;
      case "URAIAN PEKERJAAN": return r.uraian || undefined;
      case "KET": return r.ket || undefined;
      case "PJG": return r.pjg;
      case "LBR": return r.lbr;
      case "TINGGI": return r.tinggi;
      case "LUAS/ISI": return r.luasIsi;
      case "JML": return r.jml;
      case "KOEFISIEN": return r.koef;
      case "ISI": return r.isi;
      case "VOLUME": return r.kind === "item" && !r.empty ? r.volume : undefined;
      case "SAT": return r.kind === "item" ? (r.sat || undefined) : undefined;
      default: return undefined;
    }
  });
}

/**
 * Aliran cetak RAB-order: pita bab/subbab dibuka saat path berubah (hierarki sama persis RAB),
 * lalu baris item dan rinciannya. Dipakai UI 08 dan A8 (PDF/XLSX) agar satu model satu urutan.
 */
export function flattenVolumeDoc(doc: VolumeDocModel): VolumeDocBlock[] {
  const blocks: VolumeDocBlock[] = [];
  const chapterByKey = new Map(doc.chapters.map((c) => [`${c.sheetId}\u0000${c.id}`, c]));
  let prev: VolumeDocChapterRef[] = [];
  let prevSheet = "";
  for (const g of doc.groups) {
    const sheetId = g.sheetId ?? "";
    if (sheetId !== prevSheet) {
      prev = [];
      prevSheet = sheetId;
    }
    const path = g.chapterPath ?? [];
    let common = 0;
    while (common < prev.length && common < path.length && prev[common].id === path[common].id) common++;
    for (let i = common; i < path.length; i++) {
      const ref = path[i];
      const chapter: VolumeDocChapter = chapterByKey.get(`${sheetId}\u0000${ref.id}`) ?? { ...ref, sheetId };
      blocks.push({ kind: "chapter", sheetId, chapter, depth: i });
    }
    prev = path;
    for (const row of g.rows) blocks.push({ kind: "row", sheetId, group: g, row });
  }
  return blocks;
}

// ---------- rekonsiliasi 09 vs RAB ----------

export interface VolumeRabReconciliation {
  itemId: string;
  rab: number;
  detail: number;
  delta: number;
  note: string;
  // tambahan P7
  sheetId?: string;
  no?: string;
  name?: string;
  unit?: string;
  status?: "cocok" | "beda" | "kosong";
}

/**
 * Bandingkan volume dokumen 08 (detail) dengan volume RAB per pekerjaan.
 * Hitung RAB dengan sheet sumber aktif tanpa melepas konteks Multi-RAB.
 * Tidak menjumlahkan beda satuan: satu baris = satu item.
 */
export function reconcileWithRab(p: Project, doc: VolumeDocModel): VolumeRabReconciliation[] {
  // RAB pembanding dihitung dari revisi yang sama dengan dokumen: satu
  // perhitungan volume per item, tanpa snapshot kedua yang bisa berbeda.
  const rp = calculationRevision(p);
  const viewById = new Map(sheetViews(rp).map((v) => [v.sheetId, v]));
  const out: VolumeRabReconciliation[] = [];
  for (const g of doc.groups) {
    if (!g.itemId) continue;
    const view = g.sheetId ? viewById.get(g.sheetId) : undefined;
    const item = view?.project.items.find((x) => x.id === g.itemId);
    let rab = 0;
    if (item) {
      try {
        rab = itemVolume(item, rp, g.sheetId);
      } catch {
        rab = 0;
      }
    }
    const detail = g.empty ? 0 : g.total;
    const delta = detail - rab;
    const eps = 1e-9 * Math.max(1, Math.abs(rab), Math.abs(detail));
    let note: string;
    let status: VolumeRabReconciliation["status"];
    if (g.empty) {
      note = "volume dokumen belum ada";
      status = "kosong";
    } else if (Math.abs(delta) <= eps) {
      note = "cocok dengan RAB";
      status = "cocok";
    } else if (g.sourceKind === "table") {
      note = "keluaran tabel aktif berbeda dari volume RAB";
      status = "beda";
    } else if (g.sourceKind === "qty") {
      note = "volume manual langsung";
      status = "beda";
    } else {
      note = "selisih detail vs RAB";
      status = "beda";
    }
    out.push({ itemId: g.itemId, rab, detail, delta, note, ...(g.sheetId ? { sheetId: g.sheetId } : {}), no: g.no, name: g.name, ...(g.unit ? { unit: g.unit } : {}), status });
  }
  return out;
}
