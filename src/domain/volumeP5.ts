// P5 (A5) — KATALOG PARAMETER, TABEL BERSAMA & TEMPLAT FLEKSIBEL.
// Kontrak wajib: P/agen/1/api.md §7.4. Penjelasan modul: P/agen/P5/api.md.
//
// Prinsip:
// - Tidak ada eval/Function/kode dari data. Ekspresi templat diurai tokenizer sendiri
//   lalu dievaluasi memakai mesin aritmetika aman yang sudah ada (domain/formula).
// - Identitas parameter (paramId) TERPISAH dari identitas kolom (VolumeColumn.id).
// - Katalog parameter adalah proyeksi atas kolom bersama ber-paramId di seluruh sheet:
//   satu parameter dipakai banyak tabel tanpa menyalin data.
// - Semua penulisan proyek lewat transaksi state (setVolumeTable/setVolumeTemplates/mutate).

import { evalFormula } from "./formula";
import {
  VOLUME_ISSUE_CODES,
  VOLUME_MAX_COLUMNS,
  VOLUME_MAX_EXPR_LEN,
  VOLUME_MAX_ID_LEN,
  VOLUME_MAX_NAME_LEN,
  VOLUME_MAX_TEMPLATES,
  VOLUME_MAX_UNIT_LEN,
  activeVolumeTable,
  inheritedItemMeta,
  isStableId,
  isVolumeColumnType,
  isValidDec,
  newVolumeTableId,
  normalizeVolumeColumn,
  normalizeVolumeTable,
  normalizeVolumeTemplates,
  sheetViews,
} from "./volumeP1";
import type { VolumeIssue } from "./volumeP1";
import type {
  Project,
  VolumeColumn,
  VolumeColumnType,
  VolumeTable,
  VolumeTemplate,
  VolumeTemplateInput,
  VolumeTemplateOutput,
  WorkItem,
} from "./types";
import { getProject, mutate, setVolumeTable, setVolumeTemplates } from "@/state/project";

// ---------- konstanta ----------

/** Lingkup berlaku satu parameter, dari terluas ke tersempit. */
export const VOLUME_PARAM_SCOPES = ["project", "gedung", "lantai", "rab", "item"] as const;
export type VolumeParamScope = (typeof VOLUME_PARAM_SCOPES)[number];

/** Tipe parameter = tipe kolom tabel fleksibel P1 (angka/teks/pilihan/persen/satuan/rumus/referensi/BIM). */
export type VolumeParamType = VolumeColumnType;

/** Prefiks ID parameter baru. ID lama bebas prefiks tetap sah. */
export const VOLUME_PARAM_ID_PREFIX = "VPM";
export const VOLUME_MAX_PARAMETERS = 2000;
export const VOLUME_MAX_PARAM_ALIASES = 16;

const PARAM_KEYS = new Set([
  "paramId",
  "name",
  "aliases",
  "type",
  "unit",
  "dec",
  "scope",
  "scopeId",
  "source",
  "revision",
  "options",
  "createdAt",
  "updatedAt",
]);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export const isVolumeParamScope = (v: unknown): v is VolumeParamScope =>
  typeof v === "string" && (VOLUME_PARAM_SCOPES as readonly string[]).includes(v);

// ---------- parameter: model & normalisasi ----------

/** Satu parameter katalog bersama (A5). `paramId` stabil; nama/alias boleh berubah tanpa mengganti identitas. */
export interface VolumeParameter {
  paramId: string;
  name: string;
  aliases?: string[];
  type: VolumeParamType;
  unit?: string;
  dec?: number;
  scope: VolumeParamScope;
  scopeId?: string;
  /** Sumber gambar (mis. "A-05") bila parameter berasal dari gambar. */
  source?: string;
  /** Revisi gambar/sumber (mis. "2"). */
  revision?: string;
  /** Pilihan sah untuk tipe "choice". */
  options?: string[];
  createdAt?: string;
  updatedAt?: string;
}

let paramSeq = 0;
/** ID parameter stabil baru; unik terhadap `taken` bila diberikan. */
export function newVolumeParamId(taken?: ReadonlySet<string>): string {
  for (let attempt = 0; attempt < 10000; attempt++) {
    paramSeq = (paramSeq + 1) % 1296;
    const id = `${VOLUME_PARAM_ID_PREFIX}-${Date.now().toString(36).toUpperCase()}${paramSeq
      .toString(36)
      .toUpperCase()}${Math.floor(Math.random() * 1296)
      .toString(36)
      .toUpperCase()}`;
    if (!taken || !taken.has(id)) return id;
  }
  throw new Error("Tidak dapat membuat ID parameter unik");
}

const cleanText = (v: unknown, max: number): string | undefined => {
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  return s ? s.slice(0, max) : undefined;
};

/**
 * Validasi bentuk parameter dari katalog/berkas. Parameter bersih atau pesan galat.
 * Hadir-tapi-rusak DITOLAK; tidak ada medan yang dibuang diam-diam.
 */
export function normalizeVolumeParameter(raw: unknown): VolumeParameter | string {
  if (!isRecord(raw)) return "parameter bukan objek";
  for (const k of Object.keys(raw)) if (!PARAM_KEYS.has(k)) return `parameter memuat medan tak dikenal "${k}"`;
  if (!isStableId(raw.paramId)) return "paramId kosong atau bukan teks";
  if (typeof raw.name !== "string" || !raw.name.trim()) return `nama parameter "${raw.paramId}" kosong`;
  if (raw.name.trim().length > VOLUME_MAX_NAME_LEN) return `nama parameter melebihi ${VOLUME_MAX_NAME_LEN} karakter`;
  if (!isVolumeColumnType(raw.type)) return `tipe parameter "${String(raw.type)}" tidak dikenal`;
  if (!isVolumeParamScope(raw.scope)) return `lingkup parameter "${String(raw.scope)}" tidak dikenal`;
  const out: VolumeParameter = { paramId: raw.paramId, name: raw.name.trim(), type: raw.type, scope: raw.scope };

  if (raw.aliases !== undefined) {
    if (!Array.isArray(raw.aliases)) return "alias parameter bukan daftar";
    if (raw.aliases.length > VOLUME_MAX_PARAM_ALIASES) return `alias parameter melebihi ${VOLUME_MAX_PARAM_ALIASES}`;
    const aliases: string[] = [];
    const seen = new Set<string>([out.name.toLowerCase()]);
    for (const a of raw.aliases) {
      if (typeof a !== "string" || !a.trim()) return "alias parameter kosong atau bukan teks";
      const s = a.trim();
      if (s.length > VOLUME_MAX_NAME_LEN) return `alias parameter melebihi ${VOLUME_MAX_NAME_LEN} karakter`;
      const k = s.toLowerCase();
      if (seen.has(k)) return `alias "${s}" ganda (dengan nama/alias lain)`;
      seen.add(k);
      aliases.push(s);
    }
    if (aliases.length) out.aliases = aliases;
  }
  if (raw.unit !== undefined) {
    if (typeof raw.unit !== "string" || !raw.unit.trim()) return "satuan parameter kosong atau bukan teks";
    if (raw.unit.trim().length > VOLUME_MAX_UNIT_LEN) return `satuan parameter melebihi ${VOLUME_MAX_UNIT_LEN} karakter`;
    out.unit = raw.unit.trim();
  }
  if (raw.type === "unit" && !out.unit) return "parameter bertipe satuan wajib punya satuan";
  if (raw.dec !== undefined) {
    if (!isValidDec(raw.dec)) return `presisi parameter tidak sah (0–6)`;
    out.dec = raw.dec;
  }
  if (raw.scopeId !== undefined) {
    if (!isStableId(raw.scopeId)) return "scopeId parameter tidak sah";
    out.scopeId = raw.scopeId;
  }
  if (raw.source !== undefined) {
    const s = cleanText(raw.source, VOLUME_MAX_NAME_LEN);
    if (!s) return "sumber gambar parameter kosong atau bukan teks";
    out.source = s;
  }
  if (raw.revision !== undefined) {
    const s = cleanText(raw.revision, VOLUME_MAX_NAME_LEN);
    if (!s) return "revisi parameter kosong atau bukan teks";
    out.revision = s;
  }
  if (raw.options !== undefined) {
    if (raw.type !== "choice") return "options hanya untuk parameter tipe pilihan";
    if (!Array.isArray(raw.options) || !raw.options.length) return "options parameter pilihan kosong";
    const opts: string[] = [];
    const seen = new Set<string>();
    for (const o of raw.options) {
      if (typeof o !== "string" || !o.trim() || o.length > 100) return "pilihan parameter tidak sah";
      const s = o.trim();
      if (seen.has(s)) return `pilihan ganda "${s}" pada parameter`;
      seen.add(s);
      opts.push(s);
    }
    out.options = opts;
  }
  if (raw.type === "choice" && !out.options) return "parameter pilihan tanpa options";
  for (const k of ["createdAt", "updatedAt"] as const) {
    if (raw[k] === undefined) continue;
    if (typeof raw[k] !== "string" || !raw[k] || (raw[k] as string).length > 40) return `${k} parameter tidak sah`;
    out[k] = raw[k] as string;
  }
  return out;
}

/** Semua nama yang diklaim parameter (nama + alias), apa adanya. */
export function parameterNames(p: VolumeParameter): string[] {
  return [p.name, ...(p.aliases ?? [])];
}

/**
 * Parameter lain yang nama/aliasnya bentrok (tanpa membedakan huruf besar/kecil).
 * `selfId` mengecualikan parameter yang sedang disunting.
 */
export function parameterNameConflict(
  list: readonly VolumeParameter[],
  param: VolumeParameter,
  selfId?: string,
): VolumeParameter | null {
  const mine = new Set(parameterNames(param).map((n) => n.trim().toLowerCase()));
  for (const other of list) {
    if (other.paramId === selfId || other.paramId === param.paramId) continue;
    if (parameterNames(other).some((n) => mine.has(n.trim().toLowerCase()))) return other;
  }
  return null;
}

/** Masalah katalog: bentuk rusak, paramId ganda, nama/alias bentrok. */
export function validateParameterCatalog(list: readonly VolumeParameter[]): VolumeIssue[] {
  const issues: VolumeIssue[] = [];
  const push = (sev: VolumeIssue["sev"], msg: string) => issues.push({ sev, code: VOLUME_ISSUE_CODES.COLUMN_PARAM, msg });
  const clean: VolumeParameter[] = [];
  const ids = new Set<string>();
  for (const raw of list) {
    const n = normalizeVolumeParameter(raw);
    if (typeof n === "string") {
      push("error", `Parameter tidak sah: ${n}`);
      continue;
    }
    if (ids.has(n.paramId)) push("error", `ID parameter ganda "${n.paramId}"`);
    ids.add(n.paramId);
    const dup = parameterNameConflict(clean, n);
    if (dup) push("error", `Nama/alias parameter "${n.name}" bentrok dengan "${dup.name}" (${dup.paramId})`);
    clean.push(n);
  }
  return issues;
}

// ---------- parameter: pencarian ----------

const normalizeSearchText = (s: string): string => s.toLowerCase().replace(/²/g, "2").replace(/³/g, "3");

const haystackOf = (p: VolumeParameter): string[] =>
  [
    p.name,
    ...(p.aliases ?? []),
    p.type,
    p.unit ?? "",
    p.source ?? "",
    p.source ? `sumber ${p.source}` : "",
    p.revision ?? "",
    p.revision ? `revisi ${p.revision}` : "",
    p.scope,
    p.scopeId ?? "",
    ...(p.options ?? []),
  ]
    .filter(Boolean)
    .map(normalizeSearchText);

/**
 * Cari parameter yang SUDAH ADA lebih dulu: setiap kata kueri harus muncul pada nama,
 * alias, tipe, satuan, sumber, revisi, lingkup atau pilihan. Hasil diurutkan:
 * nama persis > nama berawalan > alias berawalan > nama memuat > lainnya; stabil.
 */
export function searchParameters(list: readonly VolumeParameter[], q: string): VolumeParameter[] {
  const tokens = normalizeSearchText(q).trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return [...list];
  const ql = normalizeSearchText(q).trim();
  const scored: { p: VolumeParameter; i: number; score: number }[] = [];
  list.forEach((p, i) => {
    const hay = haystackOf(p);
    if (!tokens.every((t) => hay.some((h) => h.includes(t)))) return;
    const names = parameterNames(p).map((n) => n.toLowerCase());
    const name = p.name.toLowerCase();
    const score = name === ql ? 4 : name.startsWith(ql) ? 3 : names.some((n) => n.startsWith(ql)) ? 2 : name.includes(ql) ? 1 : 0;
    scored.push({ p, i, score });
  });
  return scored.sort((a, b) => b.score - a.score || a.i - b.i).map((x) => x.p);
}

// ---------- parameter: pemakaian & katalog dari proyek ----------

/** Satu pemakaian parameter oleh kolom tabel (dasar katalog bersama dan blokir hapus). */
export interface ParameterUsage {
  sheetId: string;
  sheetName: string;
  itemId: string;
  itemName: string;
  tableId: string;
  tableName: string;
  columnId: string;
  columnName: string;
  columnType: VolumeParamType;
  columnUnit?: string;
  columnDec?: number;
  columnOptions?: string[];
  hidden: boolean;
  locked: boolean;
  lokasiId?: string;
  gedungId?: string;
  lantai?: string;
  source?: string;
  revision?: string;
}

/** Semua pemakaian parameter di seluruh sheet, dikelompokkan per paramId (urutan stabil). */
export function parameterUsages(p: Project): Map<string, ParameterUsage[]> {
  const out = new Map<string, ParameterUsage[]>();
  for (const view of sheetViews(p)) {
    const chain = view.chain;
    const lokasiId = [...chain].reverse().find((n) => n.kind === "lokasi")?.id;
    const gedungId = [...chain].reverse().find((n) => n.kind === "gedung")?.id;
    for (const it of view.project.items) {
      const meta = inheritedItemMeta(view.project.items, it.id);
      for (const t of it.volTables ?? []) {
        for (const c of t.columns) {
          if (!c.paramId) continue;
          const u: ParameterUsage = {
            sheetId: view.sheetId,
            sheetName: view.name,
            itemId: it.id,
            itemName: it.name,
            tableId: t.id,
            tableName: t.name,
            columnId: c.id,
            columnName: c.name,
            columnType: c.type,
            ...(c.unit ? { columnUnit: c.unit } : {}),
            ...(c.dec !== undefined ? { columnDec: c.dec } : {}),
            ...(c.options ? { columnOptions: [...c.options] } : {}),
            hidden: c.hidden === true,
            locked: c.locked === true,
            ...(lokasiId ? { lokasiId } : {}),
            ...(gedungId ? { gedungId } : {}),
            ...(meta.lantai ? { lantai: meta.lantai } : {}),
            ...(meta.gambar ? { source: meta.gambar } : {}),
            ...(meta.revisi ? { revision: meta.revisi } : {}),
          };
          const cur = out.get(c.paramId);
          if (cur) cur.push(u);
          else out.set(c.paramId, [u]);
        }
      }
    }
  }
  return out;
}

/**
 * Lingkup bersama sekumpulan pemakaian: sesempit mungkin yang masih memuat semuanya.
 * Banyak sheet → gedung (bila satu gedung) atau proyek; satu sheet → item, lantai, atau RAB.
 */
export function scopeOfUsages(usages: readonly ParameterUsage[]): { scope: VolumeParamScope; scopeId?: string } {
  if (!usages.length) return { scope: "project" };
  const sheets = new Set(usages.map((u) => u.sheetId));
  if (sheets.size > 1) {
    const gedungs = new Set(usages.map((u) => u.gedungId).filter((x): x is string => !!x));
    return gedungs.size === 1 ? { scope: "gedung", scopeId: [...gedungs][0] } : { scope: "project" };
  }
  const sheetId = [...sheets][0];
  const items = new Set(usages.map((u) => u.itemId));
  if (items.size === 1) return { scope: "item", scopeId: [...items][0] };
  const lantais = new Set(usages.map((u) => u.lantai).filter((x): x is string => !!x));
  if (lantais.size === 1) return { scope: "lantai", scopeId: [...lantais][0] };
  return { scope: "rab", scopeId: sheetId };
}

/** Gabung dua daftar parameter per paramId: `over` menang untuk medan skalarnya, alias digabung. */
export function mergeParameters(base: readonly VolumeParameter[], over: readonly VolumeParameter[]): VolumeParameter[] {
  const map = new Map<string, VolumeParameter>();
  const order: string[] = [];
  for (const p of [...base, ...over]) {
    const cur = map.get(p.paramId);
    if (!cur) {
      const aliases = [...new Set((p.aliases ?? []).map((a) => a.trim()).filter(Boolean))];
      map.set(p.paramId, { ...p, ...(aliases.length ? { aliases } : {}) });
      order.push(p.paramId);
      continue;
    }
    const aliases: string[] = [];
    const seen = new Set<string>([cur.name.toLowerCase(), p.name.toLowerCase()]);
    for (const a of [...(cur.aliases ?? []), ...(p.aliases ?? [])]) {
      const k = a.trim().toLowerCase();
      if (!a.trim() || seen.has(k)) continue;
      seen.add(k);
      aliases.push(a.trim());
    }
    const merged: VolumeParameter = {
      paramId: p.paramId,
      name: p.name || cur.name,
      type: p.type ?? cur.type,
      scope: p.scope ?? cur.scope,
    };
    const unit = p.unit ?? cur.unit;
    if (unit) merged.unit = unit;
    const dec = p.dec ?? cur.dec;
    if (dec !== undefined) merged.dec = dec;
    const scopeId = p.scopeId ?? cur.scopeId;
    if (scopeId) merged.scopeId = scopeId;
    const source = p.source ?? cur.source;
    if (source) merged.source = source;
    const revision = p.revision ?? cur.revision;
    if (revision) merged.revision = revision;
    const options = p.options ?? cur.options;
    if (options) merged.options = [...options];
    const createdAt = p.createdAt ?? cur.createdAt;
    if (createdAt) merged.createdAt = createdAt;
    const updatedAt = p.updatedAt ?? cur.updatedAt;
    if (updatedAt) merged.updatedAt = updatedAt;
    if (aliases.length) merged.aliases = aliases;
    map.set(p.paramId, merged);
  }
  return order.map((id) => map.get(id) as VolumeParameter);
}

/**
 * Katalog parameter nyata sebuah proyek: dikumpulkan dari kolom bersama (paramId)
 * di seluruh sheet, lalu `known` (mis. parameter yang baru dibuat sesi ini) menimpa
 * medan skalarnya. Tidak menggandakan sumber: satu paramId = satu entri walau
 * dipakai banyak tabel.
 */
export function collectProjectParameters(p: Project, known: readonly VolumeParameter[] = []): VolumeParameter[] {
  const usages = parameterUsages(p);
  const derived: VolumeParameter[] = [];
  for (const [paramId, list] of usages) {
    const first = list[0];
    const names: string[] = [];
    const seen = new Set<string>();
    for (const u of list) {
      const k = u.columnName.trim().toLowerCase();
      if (!u.columnName.trim() || seen.has(k)) continue;
      seen.add(k);
      names.push(u.columnName.trim());
    }
    const sc = scopeOfUsages(list);
    const aliases = names.slice(1).slice(0, VOLUME_MAX_PARAM_ALIASES);
    const firstType = list.find((u) => u.columnType)?.columnType ?? "number";
    const firstUnit = list.find((u) => u.columnUnit)?.columnUnit;
    const firstDec = list.find((u) => u.columnDec !== undefined)?.columnDec;
    const firstOptions = list.find((u) => u.columnOptions?.length)?.columnOptions;
    derived.push({
      paramId,
      name: names[0] ?? paramId,
      ...(aliases.length ? { aliases } : {}),
      type: firstType,
      ...(firstUnit ? { unit: firstUnit } : {}),
      ...(firstDec !== undefined ? { dec: firstDec } : {}),
      ...(firstOptions ? { options: [...firstOptions] } : {}),
      scope: sc.scope,
      ...(sc.scopeId ? { scopeId: sc.scopeId } : {}),
      ...(first.source ? { source: first.source } : {}),
      ...(first.revision ? { revision: first.revision } : {}),
    });
  }
  const merged = mergeParameters(derived, known);
  // Katalog hanya berisi bentuk sah; parameter turunan yang tidak sah dilewati.
  return merged.filter((x) => typeof normalizeVolumeParameter(x) !== "string");
}

/** Kolom tabel yang menampilkan sebuah parameter (seluruh sheet). */
export function parameterDependencies(p: Project, paramId: string): ParameterUsage[] {
  return parameterUsages(p).get(paramId) ?? [];
}

/** Hapus parameter permanen hanya boleh bila tidak ada kolom yang merujuknya. */
export function canDeleteParameter(p: Project, paramId: string): { allowed: boolean; reason?: string; usages: ParameterUsage[] } {
  const usages = parameterDependencies(p, paramId);
  if (!usages.length) return { allowed: true, usages };
  const where = usages.slice(0, 3).map((u) => `${u.itemName} / ${u.tableName} / ${u.columnName}`).join("; ");
  return {
    allowed: false,
    reason: `Parameter masih dipakai ${usages.length} kolom (${where}${usages.length > 3 ? "; …" : ""}). Petakan ulang atau hapus kolomnya dulu.`,
    usages,
  };
}

// ---------- parameter: tambah ke tabel (SATU transaksi) ----------

function roleOfType(type: VolumeParamType): VolumeColumn["role"] {
  if (type === "formula" || type === "reference" || type === "bim") return "output";
  if (type === "text" || type === "choice" || type === "unit") return "meta";
  return "input";
}

/** Kolom tabel yang menampilkan parameter; ID kolom baru selalu BERBEDA dari paramId. */
export function parameterColumn(param: VolumeParameter, columnId: string): VolumeColumn {
  return {
    id: columnId,
    paramId: param.paramId,
    name: param.name,
    type: param.type,
    ...(param.unit ? { unit: param.unit } : {}),
    ...(param.dec !== undefined ? { dec: param.dec } : {}),
    ...(param.options ? { options: [...param.options] } : {}),
    role: roleOfType(param.type),
  };
}

/**
 * Props pemilih parameter (dipakai A2 untuk tombol + Kolom dan panel P5).
 * `tableId` kosong = tabel aktif pekerjaan; `existingColumnIds` = ID kolom yang
 * sudah dipakai di luar tabel (mis. kolom tersembunyi) agar tidak bentrok.
 */
export interface ParameterPickerProps {
  itemId: string;
  tableId?: string;
  existingColumnIds?: string[];
  onPick?: (params: VolumeParameter[]) => void;
  onCreate?: (p: VolumeParameter) => void;
}

/**
 * Tambah BANYAK parameter ke satu tabel dalam SATU transaksi (satu undo).
 * Dilewati: parameter yang sudah tampil (paramId sama), bentuk tidak sah, dan
 * penambahan yang melewati batas kolom tabel. Mengembalikan ID kolom yang dibuat.
 */
export function addParametersToTable(
  itemId: string,
  tableId: string,
  params: readonly VolumeParameter[],
  takenColumnIds?: ReadonlySet<string>,
): string[] {
  const p = getProject();
  const it = p?.items.find((x) => x.id === itemId);
  const t = it?.volTables?.find((x) => x.id === tableId);
  if (!p || !it || !t) return [];
  const taken = new Set<string>([...(takenColumnIds ?? []), ...t.columns.map((c) => c.id)]);
  const shown = new Set<string>(t.columns.map((c) => c.paramId).filter((x): x is string => !!x));
  const next: VolumeColumn[] = [...t.columns];
  const added: string[] = [];
  const planned = new Set<string>();
  for (const raw of params) {
    const n = normalizeVolumeParameter(raw);
    if (typeof n === "string") continue;
    if (shown.has(n.paramId) || planned.has(n.paramId)) continue;
    if (next.length >= VOLUME_MAX_COLUMNS) return [];
    let cid = newVolumeTableId("column", taken);
    if (cid === n.paramId) cid = `${cid}-KOL`;
    if (taken.has(cid)) cid = `${cid}-${added.length + 1}`;
    taken.add(cid);
    planned.add(n.paramId);
    const col = parameterColumn(n, cid);
    if (typeof normalizeVolumeColumn(col) === "string") continue;
    next.push(col);
    added.push(cid);
  }
  if (!added.length) return [];
  const table: VolumeTable = { ...t, columns: next };
  return setVolumeTable(itemId, table) ? added : [];
}

/**
 * Tambah SATU parameter ke tabel (satu transaksi). ID kolom baru tidak pernah
 * sama dengan paramId. Null bila tabel tidak ada, parameter sudah tampil, atau ditolak.
 */
export function addParameterToTable(
  itemId: string,
  tableId: string,
  param: VolumeParameter,
  takenColumnIds?: ReadonlySet<string>,
): string | null {
  return addParametersToTable(itemId, tableId, [param], takenColumnIds)[0] ?? null;
}

// ---------- templat: evaluasi ekspresi aman ----------

/** Satu token ekspresi templat: angka apa adanya, nama kunci, operator, kurung. */
type TplTok = { t: "num"; s: string } | { t: "key"; s: string } | { t: "op"; s: string } | { t: "lp" } | { t: "rp" };

const TPL_OPS = new Set(["+", "-", "*", "/", "×", ":", "%", "^"]);

function tokenizeTemplate(expr: string): TplTok[] | string {
  const out: TplTok[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.,]/.test(ch)) {
      let j = i;
      while (j < expr.length && /[0-9.,]/.test(expr[j])) j++;
      out.push({ t: "num", s: expr.slice(i, j) });
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < expr.length && /[A-Za-z0-9_]/.test(expr[j])) j++;
      out.push({ t: "key", s: expr.slice(i, j) });
      i = j;
      continue;
    }
    if (TPL_OPS.has(ch)) {
      out.push({ t: "op", s: ch });
      i++;
      continue;
    }
    if (ch === "(" || ch === ")") {
      out.push(ch === "(" ? { t: "lp" } : { t: "rp" });
      i++;
      continue;
    }
    return `karakter "${ch}" tidak dikenal dalam ekspresi templat`;
  }
  return out;
}

/** Literal angka tanpa notasi eksponen (tokenizer aman hanya menerima digit/titik/koma). */
export function numberLiteral(v: number): string {
  const s = String(v);
  if (!/e/i.test(s)) return s;
  return v
    .toFixed(12)
    .replace(/0+$/, "")
    .replace(/\.$/, "");
}

export interface TemplateSubstitution {
  ok: true;
  /** Ekspresi dengan kunci diganti nilai dalam kurung; siap dievaluasi/diedit. */
  expr: string;
  keys: string[];
}
/**
 * Ganti kunci ekspresi dengan nilai numerik dalam kurung (tanpa eval).
 * Kunci yang tidak punya nilai berhingga = galat, bukan 0.
 */
export function substituteTemplateExpr(
  expr: string,
  values: Readonly<Record<string, number>>,
): TemplateSubstitution | { ok: false; error: string } {
  if (typeof expr !== "string" || !expr.trim()) return { ok: false, error: "ekspresi templat kosong" };
  if (expr.length > VOLUME_MAX_EXPR_LEN) return { ok: false, error: `ekspresi templat melebihi ${VOLUME_MAX_EXPR_LEN} karakter` };
  const toks = tokenizeTemplate(expr);
  if (typeof toks === "string") return { ok: false, error: toks };
  const parts: string[] = [];
  const keys: string[] = [];
  for (const t of toks) {
    if (t.t === "num") parts.push(t.s);
    else if (t.t === "op") {
      if (t.s === "^") return { ok: false, error: 'operator "^" tidak didukung ekspresi templat; tulis perkalian berulang' };
      parts.push(t.s === "×" ? "*" : t.s === ":" ? "/" : t.s);
    } else if (t.t === "lp") parts.push("(");
    else if (t.t === "rp") parts.push(")");
    else {
      const v = values[t.s];
      if (typeof v !== "number" || !isFinite(v)) {
        const known = Object.keys(values).filter((k) => isFinite(values[k]));
        return { ok: false, error: `nilai masukan "${t.s}" belum diisi${known.length ? ` (tersedia: ${known.join(", ")})` : ""}` };
      }
      if (!keys.includes(t.s)) keys.push(t.s);
      parts.push(`(${numberLiteral(v)})`);
    }
  }
  return { ok: true, expr: parts.join(""), keys };
}

/**
 * Evaluasi ekspresi templat dengan nilai masukan. Aritmetika aman yang sudah ada
 * (domain/formula) dipakai; tidak ada eval/Function/akses berkas/jaringan.
 */
export function evalTemplateExpr(
  expr: string,
  values: Readonly<Record<string, number>>,
): { ok: true; value: number } | { ok: false; error: string } {
  const sub = substituteTemplateExpr(expr, values);
  if (!sub.ok) return sub;
  const r = evalFormula(sub.expr);
  if (!r.ok || r.value === null) return { ok: false, error: r.message ?? "ekspresi templat tidak sah" };
  if (!isFinite(r.value)) return { ok: false, error: "hasil ekspresi templat di luar batas angka" };
  return { ok: true, value: r.value };
}

/** Ekspresi templat yang diperluas ke angka (siap disimpan sebagai rumus sel yang dapat diubah). */
export function expandTemplateExpr(
  expr: string,
  values: Readonly<Record<string, number>>,
): { ok: true; expr: string } | { ok: false; error: string } {
  const sub = substituteTemplateExpr(expr, values);
  return sub.ok ? { ok: true, expr: sub.expr } : sub;
}

// ---------- templat: pratinjau ----------

export interface TemplatePreview {
  outputs: { output: VolumeTemplateOutput; value: number; unit: string; estimate: boolean; expr: string }[];
  issues: VolumeIssue[];
}

/** Props pemilih templat (dipakai panel P5 dan panel volume A2). */
export interface TemplatePickerProps {
  itemId: string;
  templates?: VolumeTemplate[];
  onApplied?: (ids: string[]) => void;
}

const tplIssue = (sev: VolumeIssue["sev"], msg: string): VolumeIssue => ({ sev, code: VOLUME_ISSUE_CODES.TEMPLATE, msg });

/** Nilai masukan = nilai diberikan (bila berhingga) atau default; kunci yang kosong dilaporkan. */
export function templateInputValues(
  tpl: VolumeTemplate,
  values: Readonly<Record<string, number>>,
): { values: Record<string, number>; issues: VolumeIssue[] } {
  const out: Record<string, number> = {};
  const issues: VolumeIssue[] = [];
  for (const inp of tpl.inputs) {
    const given = values[inp.key];
    if (typeof given === "number" && isFinite(given)) out[inp.key] = given;
    else if (typeof inp.default === "number" && isFinite(inp.default)) out[inp.key] = inp.default;
    else issues.push(tplIssue("error", `Masukan "${inp.label}" (${inp.key}) belum diisi`));
    if (out[inp.key] !== undefined && out[inp.key] < 0) issues.push(tplIssue("warn", `Masukan "${inp.label}" negatif (${out[inp.key]})`));
  }
  return { values: out, issues };
}

/**
 * Pratinjau seluruh keluaran templat TANPA menulis proyek. Setiap keluaran membawa
 * nilai, satuan, penanda estimasi dan ekspresi yang sudah diperluas ke angka
 * (dapat disimpan sebagai rumus yang dapat diubah pengguna).
 */
export function previewTemplate(tpl: VolumeTemplate, values: Readonly<Record<string, number>>): TemplatePreview {
  const issues: VolumeIssue[] = [];
  const norm = normalizeVolumeTemplates([tpl]);
  if (typeof norm === "string") {
    issues.push(tplIssue("error", norm));
    return { outputs: [], issues };
  }
  const t = norm[0];
  const iv = templateInputValues(t, values);
  issues.push(...iv.issues);
  const outputs: TemplatePreview["outputs"] = [];
  for (const o of t.outputs) {
    const exp = expandTemplateExpr(o.expr, iv.values);
    if (!exp.ok) {
      issues.push(tplIssue("error", `Keluaran "${o.name}": ${exp.error}`));
      continue;
    }
    const fullExpr = o.ratio !== undefined ? `(${exp.expr})*${numberLiteral(o.ratio)}` : exp.expr;
    const r = evalFormula(fullExpr);
    if (!r.ok || r.value === null || !isFinite(r.value)) {
      issues.push(tplIssue("error", `Keluaran "${o.name}": ${r.message ?? "hasil tidak sah"}`));
      continue;
    }
    if (r.value < 0) issues.push(tplIssue("warn", `Keluaran "${o.name}" negatif (${r.value})`));
    const estimate = o.estimate ?? o.ratio !== undefined;
    if (estimate && o.ratio !== undefined)
      issues.push(tplIssue("info", `Keluaran "${o.name}" adalah ESTIMASI rasio ${o.ratio}${o.ratioUnit ? ` ${o.ratioUnit}` : ""} — bukan BBS/detail pasti`));
    outputs.push({ output: o, value: r.value, unit: o.unit, estimate, expr: fullExpr });
  }
  return { outputs, issues };
}

/** True bila pratinjau bebas galat (info/warn boleh). */
export function previewOk(preview: TemplatePreview): boolean {
  return preview.issues.every((i) => i.sev !== "error") && preview.outputs.length > 0;
}

// ---------- templat: terapkan ke pekerjaan (SATU transaksi) ----------

export interface ApplyTemplateOptions {
  /** true (bawaan) = buat tabel baru per keluaran; false = tulis keluaran pertama ke tabel aktif. */
  createRows?: boolean;
}

const tableTakenIds = (item: WorkItem): Set<string> =>
  new Set((item.volTables ?? []).flatMap((t) => [t.id, ...t.columns.map((c) => c.id), ...t.rows.map((r) => r.id)]));

function inputColumnsFor(tpl: VolumeTemplate, values: Record<string, number>, taken: Set<string>): { columns: VolumeColumn[]; cells: Record<string, { value: number; unit: string }> } {
  const columns: VolumeColumn[] = [];
  const cells: Record<string, { value: number; unit: string }> = {};
  for (const inp of tpl.inputs) {
    const v = values[inp.key];
    if (typeof v !== "number" || !isFinite(v)) continue;
    const id = newVolumeTableId("column", taken);
    taken.add(id);
    columns.push({ id, name: inp.label, type: "number", unit: inp.unit, role: "input" });
    cells[id] = { value: v, unit: inp.unit };
  }
  return { columns, cells };
}

/**
 * Terapkan templat ke satu pekerjaan dalam SATU transaksi undo:
 * - `createRows` (bawaan): satu tabel baru per keluaran (satu keluaran per tabel),
 *   berisi kolom masukan + kolom rumus keluaran dengan ekspresi yang sudah diperluas
 *   ke angka sehingga dapat diubah; tabel pertama menjadi tabel aktif.
 * - `createRows:false`: keluaran pertama ditulis sebagai kolom rumus pada tabel aktif
 *   (kolom masukan ditambahkan bila belum ada); tanpa tabel aktif, satu tabel dibuat.
 * Ditolak utuh (ok:false, tanpa undo) bila pratinjau bergalat atau tabel tidak sah.
 */
export function applyTemplateWithResult(
  itemId: string,
  tpl: VolumeTemplate,
  values: Readonly<Record<string, number>>,
  opts?: ApplyTemplateOptions,
): { ok: boolean; tableIds: string[] } {
  const fail = { ok: false, tableIds: [] as string[] };
  const p = getProject();
  const item = p?.items.find((x) => x.id === itemId);
  if (!p || !item) return fail;
  const preview = previewTemplate(tpl, values);
  if (!previewOk(preview)) return fail;
  const norm = normalizeVolumeTemplates([tpl]);
  if (typeof norm === "string") return fail;
  const t = norm[0];
  const iv = templateInputValues(t, values).values;
  const taken = tableTakenIds(item);
  const createRows = opts?.createRows !== false;
  const newTables: VolumeTable[] = [];
  let nextActive = item.activeVolTableId;

  if (createRows) {
    for (const out of preview.outputs) {
      const { columns, cells } = inputColumnsFor(t, iv, taken);
      const outColId = newVolumeTableId("column", taken);
      taken.add(outColId);
      const outCol: VolumeColumn = {
        id: outColId,
        name: out.output.name,
        type: "formula",
        unit: out.output.unit,
        dec: 3,
        role: "output",
      };
      const tid = newVolumeTableId("table", taken);
      taken.add(tid);
      const rid = newVolumeTableId("row", taken);
      taken.add(rid);
      const table: VolumeTable = {
        id: tid,
        name: `${t.name} · ${out.output.name}`,
        schema: 1,
        columns: [...columns, outCol],
        rows: [
          {
            id: rid,
            cells: {
              ...Object.fromEntries(Object.entries(cells).map(([cid, c]) => [cid, { value: c.value, unit: c.unit }])),
              [outColId]: {
                raw: `=${out.expr}`,
                value: out.value,
                unit: out.unit,
                dec: 3,
                status: "ok",
                ...(out.estimate ? { msg: `Estimasi${out.output.ratio !== undefined ? ` rasio ${out.output.ratio}${out.output.ratioUnit ? ` ${out.output.ratioUnit}` : ""}` : ""} — bukan BBS/detail pasti` } : {}),
              },
            },
          },
        ],
        outputColumnId: outColId,
      };
      if (typeof normalizeVolumeTable(table) === "string") return fail;
      newTables.push(table);
    }
    if (!newTables.length) return fail;
    nextActive = newTables[0].id;
  } else {
    const active = activeVolumeTable(item);
    const first = preview.outputs[0];
    if (!first) return fail;
    const base: VolumeTable = active ?? {
      id: newVolumeTableId("table", taken),
      name: `${t.name} · ${first.output.name}`,
      schema: 1,
      columns: [],
      rows: [{ id: newVolumeTableId("row", taken), cells: {} }],
    };
    if (!base.rows.length) return fail;
    const columns = [...base.columns];
    const rowCells = { ...base.rows[0].cells };
    for (const inp of t.inputs) {
      const v = iv[inp.key];
      if (typeof v !== "number") continue;
      if (columns.some((c) => c.name === inp.label && c.type === "number")) continue;
      const id = newVolumeTableId("column", taken);
      taken.add(id);
      columns.push({ id, name: inp.label, type: "number", unit: inp.unit, role: "input" });
      rowCells[id] = { value: v, unit: inp.unit };
    }
    const outColId = newVolumeTableId("column", taken);
    taken.add(outColId);
    columns.push({ id: outColId, name: first.output.name, type: "formula", unit: first.output.unit, dec: 3, role: "output" });
    rowCells[outColId] = {
      raw: `=${first.expr}`,
      value: first.value,
      unit: first.output.unit,
      dec: 3,
      status: "ok",
      ...(first.estimate ? { msg: "Estimasi — bukan BBS/detail pasti" } : {}),
    };
    const table: VolumeTable = {
      ...base,
      columns,
      rows: [{ ...base.rows[0], cells: rowCells }, ...base.rows.slice(1)],
      ...(base.outputColumnId ? {} : { outputColumnId: outColId }),
    };
    if (typeof normalizeVolumeTable(table) === "string") return fail;
    newTables.push(table);
    nextActive = item.activeVolTableId ?? table.id;
  }

  const byId = new Map(newTables.map((t) => [t.id, t]));
  const ok = mutate(
    `Terapkan templat ${t.name}`,
    (pp) => ({
      ...pp,
      items: pp.items.map((it) => {
        if (it.id !== itemId) return it;
        const tables = [...(it.volTables ?? [])];
        for (const nt of byId.values()) {
          const i = tables.findIndex((x) => x.id === nt.id);
          if (i >= 0) tables[i] = nt;
          else tables.push(nt);
        }
        const { activeVolTableId: _a, ...rest } = it;
        void _a;
        return { ...rest, volTables: tables, ...(nextActive ? { activeVolTableId: nextActive } : {}) };
      }),
    }),
    itemId,
  );
  return { ok, tableIds: newTables.map((t) => t.id) };
}

/** Bentuk boolean kontrak `applyTemplate` (lihat `applyTemplateWithResult` untuk ID tabel). */
export function applyTemplate(
  itemId: string,
  tpl: VolumeTemplate,
  values: Readonly<Record<string, number>>,
  opts?: ApplyTemplateOptions,
): boolean {
  return applyTemplateWithResult(itemId, tpl, values, opts).ok;
}

// ---------- templat: pustaka pribadi per sheet ----------

/** Jejak pemakaian templat: baris lama dengan kode `tpl` (jejak, bukan pengikat hidup). */
export function templateUsage(p: Project, templateId: string): { sheetId: string; itemId: string; rowId: string }[] {
  const out: { sheetId: string; itemId: string; rowId: string }[] = [];
  for (const view of sheetViews(p)) {
    for (const it of view.project.items) {
      for (const r of it.vol ?? []) if (r.tpl === templateId) out.push({ sheetId: view.sheetId, itemId: it.id, rowId: r.id });
    }
  }
  return out;
}

/** Tanda tangan definisi templat (tanpa id/nama) untuk mencegah penggandaan sumber. */
export function templateSignature(tpl: VolumeTemplate): string {
  const inputs = tpl.inputs.map((i) => [i.key, i.label, i.unit, i.default ?? null]);
  const outputs = tpl.outputs.map((o) => [o.name, o.unit, o.expr, o.kind ?? null, o.ratio ?? null, o.ratioUnit ?? null, o.estimate ?? null]);
  return JSON.stringify([tpl.group, inputs, outputs]);
}

/**
 * Simpan templat pribadi pada sheet aktif dalam SATU transaksi:
 * - id sama → diperbarui di tempat;
 * - definisi identik (tanda tangan sama) sudah ada → dipakai ulang (tidak digandakan);
 * - selain itu ditambahkan dengan ID baru bila perlu.
 * Mengembalikan ID templat yang dipakai, atau null bila ditolak.
 */
export function saveTemplate(tpl: VolumeTemplate, label = "Simpan templat volume"): string | null {
  const p = getProject();
  if (!p) return null;
  const norm = normalizeVolumeTemplates([tpl]);
  if (typeof norm === "string") return null;
  const t = norm[0];
  const list = p.volumeTemplates ?? [];
  const byId = list.find((x) => x.id === t.id);
  if (byId && templateSignature(byId) === templateSignature(t)) return t.id;
  const sameDef = list.find((x) => templateSignature(x) === templateSignature(t));
  if (sameDef) return sameDef.id;
  const exists = byId !== undefined;
  if (!exists && list.length >= VOLUME_MAX_TEMPLATES) return null;
  const next = exists ? list.map((x) => (x.id === t.id ? t : x)) : [...list, t];
  return setVolumeTemplates(next, label) ? t.id : null;
}

/** Hapus templat pribadi dari sheet aktif (satu transaksi). Jejak `tpl` pada baris tidak dihapus. */
export function deleteTemplate(templateId: string, label = "Hapus templat volume"): boolean {
  const p = getProject();
  if (!p) return false;
  const list = p.volumeTemplates ?? [];
  const next = list.filter((x) => x.id !== templateId);
  if (next.length === list.length) return false;
  return setVolumeTemplates(next, label);
}

/** Templat pribadi + bawaan; pribadi menang bila ID sama. */
export function allTemplates(personal: readonly VolumeTemplate[]): VolumeTemplate[] {
  const ids = new Set(personal.map((t) => t.id));
  return [...personal, ...BUILTIN_TEMPLATES.filter((t) => !ids.has(t.id))];
}

// ---------- templat bawaan ----------

/** Kolom K1: b×h×L×n → beton, bekisting 4 sisi, besi estimasi rasio 150 kg/m³. */
export const TEMPLATE_K1: VolumeTemplate = {
  id: "TPL-K1",
  name: "Kolom K1",
  group: "struktur",
  inputs: [
    { key: "b", label: "Lebar", unit: "m", default: 0.3 },
    { key: "h", label: "Tinggi", unit: "m", default: 0.3 },
    { key: "L", label: "Panjang", unit: "m", default: 4 },
    { key: "n", label: "Jumlah", unit: "buah", default: 12 },
  ],
  outputs: [
    { name: "Beton K1", unit: "m³", expr: "b*h*L*n", kind: "plt" },
    { name: "Bekisting K1", unit: "m²", expr: "2*(b+h)*L*n", kind: "keliling" },
    { name: "Besi K1 (estimasi)", unit: "kg", expr: "b*h*L*n", kind: "faktor", ratio: 150, ratioUnit: "kg/m³", estimate: true },
  ],
};

/** Dinding: luas bersih (bukaan dikurangi), plesteran dua sisi, cat. */
export const TEMPLATE_DINDING: VolumeTemplate = {
  id: "TPL-DINDING",
  name: "Dinding",
  group: "arsitektur",
  inputs: [
    { key: "pjg", label: "Panjang", unit: "m", default: 10 },
    { key: "tinggi", label: "Tinggi", unit: "m", default: 3.5 },
    { key: "sisi", label: "Sisi", unit: "kali", default: 2 },
    { key: "jmlPintu", label: "Jumlah pintu", unit: "buah", default: 2 },
    { key: "lebarPintu", label: "Lebar pintu", unit: "m", default: 0.9 },
    { key: "tinggiPintu", label: "Tinggi pintu", unit: "m", default: 2.1 },
    { key: "jmlJendela", label: "Jumlah jendela", unit: "buah", default: 3 },
    { key: "lebarJendela", label: "Lebar jendela", unit: "m", default: 1.5 },
    { key: "tinggiJendela", label: "Tinggi jendela", unit: "m", default: 1.2 },
  ],
  outputs: [
    {
      name: "Luas dinding",
      unit: "m²",
      expr: "pjg*tinggi*sisi - jmlPintu*lebarPintu*tinggiPintu - jmlJendela*lebarJendela*tinggiJendela",
      kind: "pl",
    },
    {
      name: "Plesteran 2 sisi",
      unit: "m²",
      expr: "(pjg*tinggi*sisi - jmlPintu*lebarPintu*tinggiPintu - jmlJendela*lebarJendela*tinggiJendela)*2",
      kind: "pl",
    },
  ],
};

/** Galian: volume tanah dan urugan kembali. */
export const TEMPLATE_GALIAN: VolumeTemplate = {
  id: "TPL-GALIAN",
  name: "Galian",
  group: "tanah",
  inputs: [
    { key: "pjg", label: "Panjang", unit: "m", default: 10 },
    { key: "lebar", label: "Lebar", unit: "m", default: 0.8 },
    { key: "dalam", label: "Kedalaman", unit: "m", default: 1.2 },
    { key: "jml", label: "Jumlah", unit: "titik", default: 1 },
  ],
  outputs: [
    { name: "Galian tanah", unit: "m³", expr: "pjg*lebar*dalam*jml", kind: "plt" },
    { name: "Urugan kembali", unit: "m³", expr: "pjg*lebar*dalam*jml*0.25", kind: "plt" },
  ],
};

/** Panjang: satu dimensi dikali jumlah. */
export const TEMPLATE_PANJANG: VolumeTemplate = {
  id: "TPL-PANJANG",
  name: "Panjang",
  group: "umum",
  inputs: [
    { key: "pjg", label: "Panjang", unit: "m", default: 5 },
    { key: "jml", label: "Jumlah", unit: "buah", default: 1 },
  ],
  outputs: [{ name: "Panjang total", unit: "m", expr: "pjg*jml", kind: "p" }],
};

/** Luasan: panjang × lebar × jumlah. */
export const TEMPLATE_LUASAN: VolumeTemplate = {
  id: "TPL-LUASAN",
  name: "Luasan",
  group: "umum",
  inputs: [
    { key: "pjg", label: "Panjang", unit: "m", default: 3 },
    { key: "lbr", label: "Lebar", unit: "m", default: 2 },
    { key: "jml", label: "Jumlah", unit: "buah", default: 1 },
  ],
  outputs: [{ name: "Luas", unit: "m²", expr: "pjg*lbr*jml", kind: "pl" }],
};

/** Templat bawaan siap pakai (tidak disimpan ke proyek sampai digunakan/disimpan). */
export const BUILTIN_TEMPLATES: VolumeTemplate[] = [
  TEMPLATE_K1,
  TEMPLATE_DINDING,
  TEMPLATE_GALIAN,
  TEMPLATE_PANJANG,
  TEMPLATE_LUASAN,
];

/** Cari templat bawaan/pribadi berdasarkan id. */
export function findTemplate(list: readonly VolumeTemplate[], id: string | undefined): VolumeTemplate | undefined {
  return id ? list.find((t) => t.id === id) : undefined;
}

/** Kunci masukan templat yang wajib (seluruh input) untuk validasi form. */
export function templateInputKeys(tpl: VolumeTemplate): string[] {
  return tpl.inputs.map((i) => i.key);
}

/** Batas ekspresi templat yang boleh disimpan (dipakai UI saat menyusun preset). */
export const TEMPLATE_MAX_EXPR_LEN = VOLUME_MAX_EXPR_LEN;
/** Batas ID parameter yang boleh disimpan. */
export const PARAMETER_MAX_ID_LEN = VOLUME_MAX_ID_LEN;
/** Satu templat masukan tanpa default = wajib diisi pengguna. */
export function templateRequiredInputs(tpl: VolumeTemplate): VolumeTemplateInput[] {
  return tpl.inputs.filter((i) => typeof i.default !== "number" || !isFinite(i.default));
}
