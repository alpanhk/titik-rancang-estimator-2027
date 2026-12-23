// A3 · Mesin harga universal HSD (TR-HSD/1) untuk Estimator.
//
// Referensi universal berasal dari ahspUniversal.json milik A1:
//   [{ code, kind:"upah"|"bahan"|"alat", name, unit, legacyId, ref }]
// JSON itu belum tentu tersedia saat modul ini dibangun; referensi dapat dipasang sekali
// lewat setUniversalReference() atau diberikan eksplisit lewat options.refs (tes/pemanggil).
// Modul ini TIDAK mengarang kode: semua padanan hanya berasal dari referensi tersebut.
//
// Harga proyek ditulis ke `priceOv` — jalur harga absolut yang sudah dibaca compute() dan
// builder next_compute. Karena proyek hasil apply adalah objek baru dan kunci cache AHSP
// memuat isi priceOv, seluruh AHSP yang memakai sumber daya itu dan RAB terkait dihitung ulang.
// Harga manual/pin lama tidak pernah ditimpa diam-diam; konflik dilaporkan sebagai galat dan
// apply mengembalikan proyek asal tanpa mutasi.
//
// Jalur kedua (TRDB): proyek yang memakai sumber daya Database Titik Rancang ber-ID
// `TRDB:<wilayah>:<jenis>:<nomor>` dipetakan lewat ID sumber yang eksplisit dari baris
// TR-HSD (`sourceId` = `<jenis>:<nomor>`) + area dokumen, bukan lewat kemiripan nama.
// Jalur lama (referensi universal A1) tetap dipakai apa adanya untuk proyek tanpa TRDB.
//
// Harga manual proyek (termasuk priceOv hasil terapkan tanpa jejak) dilindungi secara
// default. Penggantian hanya lewat opt-in eksplisit `gantiHargaManual` untuk baris TRDB
// valid; pin tidak pernah dilewati. Lihat B/4/api.md.
import { AHSP_MAP, RESOURCES, RES_MAP, priceBook } from "@/data/master";
import ahspUniversalJson from "@/data/ahspUniversal.json";
import { normalizeIdentityText, normalizeIdentityUnit, sameIdentity } from "./catalogMatch";
import { currentPriceOrigin, projectRevision } from "./catalogProject";
import { compute } from "./compute";
import type { PriceTrace, Project, Resource } from "./types";

/** Satu entri referensi universal dari JSON A1. Tanpa harga. */
export interface UniversalEntry {
  code: string;
  kind: Resource["kind"];
  name: string;
  unit: string;
  /** ID sumber daya master.ts bila identitas spesifikasinya tepat dan tunggal; selain itu null. */
  legacyId: string | null;
  /** Identitas referensi: edisi SE47, bidang, kode AHSP, halaman. */
  ref: string;
}

/** Baris TRDB valid yang ditolak hanya karena harga manual proyek dilindungi (default). */
export interface UniversalManualBlockedRow {
  id: string;
  code: string;
  name: string;
  unit: string;
  before: number | null;
  after: number;
  note: string;
  sourceId: string;
  /** Jumlah pekerjaan RAB yang memakai sumber daya ini. */
  affected: number;
}

/** Satu baris pratinjau: harga berlaku → harga yang akan diterapkan untuk satu sumber daya proyek. */
export interface UniversalPreviewRow {
  /** ID sumber daya proyek yang terkena (bukan kode universal). */
  id: string;
  code: string;
  name: string;
  unit: string;
  before: number | null;
  after: number;
  note: string;
  sourceId: string;
}

export interface UniversalPreview {
  area: string;
  period: string;
  rows: UniversalPreviewRow[];
  /** Baris TRDB valid yang hanya gagal karena harga manual proyek (tanpa jejak sama konteks). Kosong bila opt-in aktif. */
  manualBlocked?: UniversalManualBlockedRow[];
  errors: string[];
  /** Total RAB sebelum impor (compute().total, tanpa PPN). */
  totalBefore: number;
  /** Total RAB sesudah impor bila tidak ada galat; null bila dokumen ditolak. */
  totalAfter: number | null;
}

export interface UniversalOptions {
  /** Referensi universal eksplisit; default = referensi terpasang. */
  refs?: readonly UniversalEntry[];
  /** Waktu jejak harga (ISO). Fungsi murni: default "" dan pemanggil UI yang mengisi. */
  at?: string;
  /**
   * Izinkan mengganti harga manual proyek untuk baris TRDB yang valid (identitas
   * kode/nama/satuan/jenis/sumber/area sudah cocok). Default false: harga manual
   * (termasuk priceOv hasil terapkan tanpa jejak) dilindungi. Tidak pernah melewati
   * pin dan tidak berlaku untuk jalur lama/non-TRDB.
   */
  gantiHargaManual?: boolean;
}

const isKind = (k: unknown): k is Resource["kind"] => k === "upah" || k === "bahan" || k === "alat";
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const txt = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const identityKey = (x: { kind: string; unit: string; name: string }) =>
  `${x.kind}\u0000${normalizeIdentityUnit(x.unit)}\u0000${normalizeIdentityText(x.name)}`;
const codeKey = (x: { code: string; kind: string; unit: string; name: string }) =>
  `${x.code}\u0000${x.kind}\u0000${normalizeIdentityUnit(x.unit)}\u0000${normalizeIdentityText(x.name)}`;
const yearsOf = (s: string): string[] => s.match(/(?:19|20)\d{2}/g) ?? [];

// ---------- referensi universal (data A1) ----------

/**
 * Referensi A1 dimuat di modul domain sendiri (lazy pada pemakaian pertama tanpa refs),
 * sehingga tidak bergantung pada panel mana yang lebih dulu dipasang (kompatibel dengan
 * pemasangan ulang idempoten A4). getUniversalReference() tetap jujur: kosong sampai
 * referensi dipasang atau dimuat.
 */
function referenceFromJson(input: unknown): readonly UniversalEntry[] {
  if (!Array.isArray(input)) return [];
  return input.filter((e): e is UniversalEntry => validEntry(e as UniversalEntry));
}

let installedReference: readonly UniversalEntry[] | null = null;

function referenceOrLoad(refs?: readonly UniversalEntry[]): readonly UniversalEntry[] {
  if (refs) return refs;
  if (installedReference === null) installedReference = referenceFromJson(ahspUniversalJson);
  return installedReference;
}

/**
 * Pasang referensi universal JSON A1. Entri tidak sah dibuang dan dilaporkan.
 * Entri dengan legacyId yang bertentangan dengan identitas master tetap disimpan
 * tetapi dikarantina saat dipakai (tidak pernah dipakai untuk memetakan harga).
 */
export function setUniversalReference(input: unknown): string[] {
  if (!Array.isArray(input)) {
    installedReference = [];
    return ["Referensi universal harus berupa array JSON A1"];
  }
  const errors: string[] = [];
  const out: UniversalEntry[] = [];
  input.forEach((raw, i) => {
    const at = `Referensi #${i + 1}`;
    if (!isObj(raw)) { errors.push(`${at}: bukan objek`); return; }
    const code = txt(raw.code);
    const name = txt(raw.name);
    const unit = txt(raw.unit);
    const ref = txt(raw.ref);
    const legacyId = raw.legacyId === null || raw.legacyId === undefined ? null : txt(raw.legacyId);
    if (!code || !name || !unit || !ref) { errors.push(`${at}: code/name/unit/ref wajib teks tidak kosong`); return; }
    if (!isKind(raw.kind)) { errors.push(`${at}: kind "${String(raw.kind)}" tidak dikenal (upah/bahan/alat)`); return; }
    if (raw.legacyId !== null && raw.legacyId !== undefined && !legacyId) { errors.push(`${at}: legacyId harus teks tidak kosong atau null`); return; }
    const entry: UniversalEntry = { code, kind: raw.kind, name, unit, legacyId, ref };
    if (legacyId && !legacyMasterOf(entry)) {
      errors.push(`${at}: legacyId "${legacyId}" tidak cocok dengan identitas ${entry.kind} · ${unit} · ${name} di master — entri dikarantina saat dipakai`);
    }
    out.push(entry);
  });
  installedReference = out;
  return errors;
}

export function getUniversalReference(): readonly UniversalEntry[] {
  return installedReference ?? [];
}

function validEntry(e: UniversalEntry): boolean {
  return !!e && typeof e === "object"
    && typeof e.code === "string" && e.code.trim() !== ""
    && isKind(e.kind)
    && typeof e.name === "string" && e.name.trim() !== ""
    && typeof e.unit === "string" && e.unit.trim() !== ""
    && typeof e.ref === "string" && e.ref.trim() !== ""
    && (e.legacyId === null || (typeof e.legacyId === "string" && e.legacyId.trim() !== ""));
}

/** Master yang benar-benar cocok dengan legacyId (normalisasi sempit), atau null bila bertentangan. */
function legacyMasterOf(e: UniversalEntry): Resource | null {
  if (!e.legacyId) return null;
  const m = RES_MAP.get(e.legacyId);
  return m && sameIdentity(m, e) ? m : null;
}

/** Entri sah dan tidak dikarantina. legacyId hanya dipercaya bila identitas master tepat. */
function entryUsable(e: UniversalEntry): boolean {
  return validEntry(e) && (!e.legacyId || legacyMasterOf(e) !== null);
}

interface RefIndex {
  byIdentity: Map<string, UniversalEntry[]>;
  byCodeIdentity: Map<string, UniversalEntry[]>;
  byLegacyId: Map<string, UniversalEntry[]>;
}

function indexRefs(refs: readonly UniversalEntry[]): RefIndex {
  const byIdentity = new Map<string, UniversalEntry[]>();
  const byCodeIdentity = new Map<string, UniversalEntry[]>();
  const byLegacyId = new Map<string, UniversalEntry[]>();
  const add = (m: Map<string, UniversalEntry[]>, k: string, e: UniversalEntry) => {
    const list = m.get(k) ?? [];
    list.push(e);
    m.set(k, list);
  };
  for (const e of refs ?? []) {
    if (!validEntry(e)) continue;
    add(byIdentity, identityKey(e), e);
    add(byCodeIdentity, codeKey(e), e);
    if (e.legacyId) add(byLegacyId, e.legacyId, e);
  }
  return { byIdentity, byCodeIdentity, byLegacyId };
}

function uniqueEntries(list: readonly UniversalEntry[]): UniversalEntry[] {
  const seen = new Set<string>();
  const out: UniversalEntry[] = [];
  for (const e of list) {
    const key = JSON.stringify([e.code, e.kind, e.name, e.unit, e.legacyId, e.ref]);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
  }
  return out;
}

/**
 * Identitas master hanya bila ID, jenis, satuan dan nama cocok (beda kapitalisasi dan
 * m3/m³ diterima; titik kode, OH/OJ dan nama berbeda tetap ditolak).
 */
function masterIdentityOf(r: Resource): Resource | null {
  const m = RES_MAP.get(r.id);
  return m && sameIdentity(m, r) ? m : null;
}

/**
 * Kode universal untuk satu sumber daya, atau null bila tidak terbukti / ambigu.
 * - ID master dengan identitas berbeda (mis. L01 bernama Mandor) dikarantina: tidak
 *   pernah jatuh ke pencocokan nama ke kode lain.
 * - Kecocokan memakai identitas (jenis+satuan+nama); ID tidak pernah cukup.
 * - Alias ID eksplisit (legacyId referensi = ID sumber daya) hanya dipakai bila nama
 *   proyek bukan identitas master lain dan jenis+satuan cocok; lihat aliasTargets.
 */
export function universalOf(r: Resource, refs?: readonly UniversalEntry[]): { code: string; ref: string } | null {
  if (!r || typeof r !== "object" || !isKind(r.kind) || !r.name || !r.unit) return null;
  const index = indexRefs(referenceOrLoad(refs));
  const master = RES_MAP.get(r.id);
  let candidates: UniversalEntry[];
  if (master && !sameIdentity(master, r)) {
    if (masterNameConflicts(r).length) return null;
    candidates = uniqueEntries((index.byLegacyId.get(r.id) ?? []).filter(entryUsable))
      .filter((e) => e.kind === r.kind && normalizeIdentityUnit(e.unit) === normalizeIdentityUnit(r.unit));
    if (!candidates.length) return null;
  } else {
    candidates = uniqueEntries((index.byIdentity.get(identityKey(r)) ?? []).filter(entryUsable))
      .filter((e) => !master || !e.legacyId || e.legacyId === r.id);
  }
  const mapped = new Map<string, { code: string; ref: string }>();
  for (const e of candidates) mapped.set(`${e.code}\u0000${e.ref}`, { code: e.code, ref: e.ref });
  return mapped.size === 1 ? [...mapped.values()][0] : null;
}

// ---------- sumber daya proyek ----------

/**
 * Daftar sumber daya efektif proyek: master lalu customResources, dengan custom pertama
 * untuk satu ID menang — sama dengan urutan yang dibaca compute() (custom.find dulu).
 */
function effectiveResources(p: Project): Resource[] {
  const m = new Map<string, Resource>();
  for (const r of RESOURCES) m.set(r.id, r);
  const seen = new Set<string>();
  for (const r of p.customResources ?? []) {
    if (!r || typeof r.id !== "string" || !r.id || seen.has(r.id)) continue;
    seen.add(r.id);
    m.set(r.id, r);
  }
  return [...m.values()];
}

function identityTargets(p: Project, e: UniversalEntry): Resource[] {
  return effectiveResources(p).filter((r) => sameIdentity(r, e));
}

/** Master lain (ID berbeda) yang memakai nama sama dengan r; mis. "Mandor" juga milik L07. */
function masterNameConflicts(r: Resource): string[] {
  return RESOURCES
    .filter((m) => m.id !== r.id && normalizeIdentityText(m.name) === normalizeIdentityText(r.name))
    .map((m) => `${m.id} ${m.name}`);
}

/**
 * Sasaran alias ID eksplisit: referensi ber-legacyId sama dengan ID sumber daya proyek,
 * tetapi namanya berbeda. Syarat: jenis dan satuan sama, nama proyek bukan identitas
 * master lain (tidak diam-diam menggabungkan sumber daya berbeda), dan identitas itu
 * tidak dipakai sumber daya lain di proyek (tidak ambigu). Selalu dilaporkan pada
 * catatan baris/jejak, bukan penggabungan senyap.
 */
function aliasTargets(p: Project, e: UniversalEntry): Resource[] {
  if (!e.legacyId) return [];
  const all = effectiveResources(p);
  return all.filter((r) =>
    r.id === e.legacyId
    && r.kind === e.kind
    && normalizeIdentityUnit(r.unit) === normalizeIdentityUnit(e.unit)
    && masterNameConflicts(r).length === 0
    && !all.some((o) => o.id !== r.id && sameIdentity(o, r)),
  );
}

// ---------- sumber daya TRDB (Database Titik Rancang) ----------

/** Jenis mentah Database → jenis sumber daya aplikasi (sama dengan konverter katalog). */
export const TRDB_KIND: Readonly<Record<string, Resource["kind"]>> = { tenaga: "upah", bahan: "bahan", peralatan: "alat" };

export interface TrdbIdentity {
  id: string;
  /** Kode wilayah 4 digit (mis. 3374). */
  wilayah: string;
  /** Jenis mentah Database (tenaga/bahan/peralatan). */
  jenis: string;
  /** Nomor/ID sumber daya Database (mis. 3939). */
  nomor: string;
  /** Jenis aplikasi hasil peta; null bila jenis Database tidak dikenal. */
  kind: Resource["kind"] | null;
}

/**
 * Baca ID sumber daya TRDB `TRDB:<wilayah>:<jenis>:<nomor>` (segmen tidak boleh kosong).
 * Tidak menormalkan/menebak: ID dengan bentuk lain mengembalikan null.
 */
export function trdbIdentityOf(id: string): TrdbIdentity | null {
  if (typeof id !== "string") return null;
  const s = id.trim();
  const m = /^TRDB:([^:]+):([^:]+):([^:]+)$/.exec(s);
  if (!m) return null;
  const [, wilayah, jenis, nomor] = m;
  return { id: s, wilayah, jenis, nomor, kind: TRDB_KIND[jenis] ?? null };
}

/**
 * ID sumber daya TRDB untuk area dokumen + sourceId TR-HSD (`jenis:nomor`).
 * Area wajib kode wilayah 4 digit dan jenis wajib tenaga/bahan/peralatan; selain itu null
 * (pemanggil menolak, tidak menebak wilayah atau jenis lain).
 */
export function trdbResourceId(area: string, sourceId: string): string | null {
  const a = (area ?? "").trim();
  const m = /^([^:]+):(.+)$/.exec((sourceId ?? "").trim());
  if (!/^\d{4}$/.test(a) || !m) return null;
  const jenis = m[1].trim();
  const nomor = m[2].trim();
  // Nomor tidak boleh memuat ":" agar ID hasil selalu dapat dibaca balik oleh trdbIdentityOf.
  if (!TRDB_KIND[jenis] || !nomor || nomor.includes(":")) return null;
  return `TRDB:${a}:${jenis}:${nomor}`;
}

/** Resource TRDB yang dipakai proyek: ada di customResources, komponen AHSP, atau priceOv. */
function projectUsesTrdb(p: Project): boolean {
  const isTrdb = (id: unknown): boolean => typeof id === "string" && id.startsWith("TRDB:");
  if ((p.customResources ?? []).some((r) => r && isTrdb(r.id))) return true;
  if ((p.customAhsp ?? []).some((a) => (a?.comps ?? []).some(([id]) => isTrdb(id)))) return true;
  return Object.keys(p.priceOv ?? {}).some(isTrdb);
}

/**
 * Kode universal pada baris harus konsisten dengan identitas baris bila kode itu ada di
 * referensi A1. Kode yang tidak dikenal referensi tidak dinilai di sini (identitas tetap
 * dijaga oleh ID sumber TRDB), bukan dianggap cocok.
 */
function codeCoherence(code: string, x: { kind: Resource["kind"]; unit: string; name: string }, refs: readonly UniversalEntry[]): string | null {
  const c = code.trim().toLowerCase();
  const same = (refs ?? []).filter((e) => validEntry(e) && e.code.trim().toLowerCase() === c);
  if (!same.length) return null;
  const ok = same.some((e) => e.kind === x.kind
    && normalizeIdentityUnit(e.unit) === normalizeIdentityUnit(x.unit)
    && normalizeIdentityText(e.name) === normalizeIdentityText(x.name));
  return ok ? null : `kode ${code} tidak cocok dengan identitas ${x.kind} · ${x.unit} · ${x.name} pada referensi universal`;
}

interface TargetRow {
  target: Resource;
  code: string;
  name: string;
  unit: string;
  sourceLocator: string;
  /** True bila sasaran berasal dari ID sumber Database (jalur TRDB). */
  trdb: boolean;
}

/**
 * Resolusi satu baris ke sumber daya TRDB: ID = TRDB:<area>:<sourceId> harus ada tepat satu,
 * jenis/satuan/nama harus sama dengan identitas sumber daya, dan kode universal (bila
 * dikenal) tidak boleh bertentangan. Tidak ada fallback ke pencocokan identitas.
 */
function resolveTrdbTarget(
  p: Project,
  area: string,
  row: { code: string; kind: Resource["kind"]; name: string; unit: string; sourceId: string },
  refs: readonly UniversalEntry[],
): { row?: TargetRow; error?: string } {
  const targetId = trdbResourceId(area, row.sourceId);
  if (!targetId) {
    return { error: `proyek memakai sumber TRDB; area "${area || "-"}" wajib kode wilayah 4 digit dan sourceId wajib "<jenis>:<nomor>" Database` };
  }
  const parsed = trdbIdentityOf(targetId);
  if (!parsed || parsed.kind === null) {
    return { error: `jenis sumber "${row.sourceId}" tidak dikenal (wajib tenaga/bahan/peralatan)` };
  }
  if (parsed.kind !== row.kind) {
    return { error: `jenis baris ${row.kind} tidak cocok dengan sumber ${row.sourceId} (${parsed.kind})` };
  }
  const raw = (p.customResources ?? []).filter((r) => r && r.id === targetId);
  if (new Set(raw.map((r) => identityKey(r))).size > 1) {
    return { error: `sumber ${targetId} ganda di proyek dengan identitas berbeda` };
  }
  const target = effectiveResources(p).find((r) => r.id === targetId);
  if (!target) {
    const lain = effectiveResources(p).filter((r) => r.id.startsWith("TRDB:")).map((r) => r.id);
    return { error: `sumber ${targetId} tidak ada di proyek${lain.length ? ` (TRDB proyek: ${lain.slice(0, 3).join(", ")}${lain.length > 3 ? " …" : ""})` : ""}` };
  }
  if (target.kind !== row.kind) {
    return { error: `jenis ${targetId} (${target.kind}) tidak cocok dengan baris (${row.kind})` };
  }
  if (normalizeIdentityText(target.name) !== normalizeIdentityText(row.name)) {
    return { error: `nama ${targetId} "${target.name}" tidak cocok dengan baris "${row.name}"` };
  }
  if (normalizeIdentityUnit(target.unit) !== normalizeIdentityUnit(row.unit)) {
    return { error: `satuan ${targetId} "${target.unit}" tidak cocok dengan baris "${row.unit}"` };
  }
  const codeIssue = codeCoherence(row.code, row, refs);
  if (codeIssue) return { error: codeIssue };
  return { row: { target, code: row.code, name: target.name, unit: target.unit, sourceLocator: target.source?.trim() || targetId, trdb: true } };
}

/** ID pekerjaan yang AHSP-nya memakai sumber daya ini (harga priceOv berlaku se-proyek). */
export function affectedRowsOf(p: Project, resourceId: string): string[] {
  return affectedRowIds(p, resourceId);
}

function affectedRowIds(p: Project, resourceId: string): string[] {
  return (p.items ?? []).filter((it) => {
    if (it.type !== "item" || !it.ahsp) return false;
    const a = p.customAhsp?.find((x) => x.code === it.ahsp) ?? AHSP_MAP.get(it.ahsp);
    return !!a && a.comps.some(([cid, coef]) => cid === resourceId && coef > 0);
  }).map((it) => it.id);
}

// ---------- konteks dokumen ----------

/** Tolak hanya bila dokumen jelas bertentangan dengan tahun/buku harga/wilayah proyek. */
function checkProjectContext(p: Project, area: string, period: string, errors: string[]): void {
  const book = priceBook(p.info?.priceBookId);
  const docYears = yearsOf(period);
  if (docYears.length) {
    const tahun = p.info?.tahun;
    if (typeof tahun === "number" && Number.isFinite(tahun) && tahun > 0 && docYears.some((y) => String(tahun) !== y)) {
      errors.push(`Periode dokumen "${period}" berbeda dengan tahun proyek ${tahun}`);
    }
    const bookYears = yearsOf(book.period);
    if (bookYears.length && docYears.some((y) => !bookYears.includes(y))) {
      errors.push(`Periode dokumen "${period}" berbeda dengan periode buku harga proyek (${book.period})`);
    }
  }
  // Area berupa kode angka (mis. 3374) tidak dapat dibandingkan dengan nama wilayah teks;
  // ia tetap dicatat pada jejak. Area teks harus cocok dengan lokasi proyek atau buku harga.
  if (area && !/^[0-9.\-]+$/.test(area)) {
    const a = area.toLowerCase();
    const compat = (other: string) => {
      const b = other.trim().toLowerCase();
      return !b || a.includes(b) || b.includes(a);
    };
    const region = (p.info?.lokasi ?? "").trim() || book.region;
    if (region && !compat(region)) {
      errors.push(`Area dokumen "${area}" tidak cocok dengan wilayah proyek "${region}"`);
    }
  }
}

// ---------- resolusi dokumen (dipakai preview dan apply) ----------

interface ResolvedChange {
  targetId: string;
  code: string;
  name: string;
  unit: string;
  sourceLocator: string;
  before: number | null;
  after: number;
  sourceId: string;
  note: string;
  origin: ReturnType<typeof currentPriceOrigin>["origin"];
}

interface Resolution {
  area: string;
  period: string;
  rows: UniversalPreviewRow[];
  manualBlocked: UniversalManualBlockedRow[];
  errors: string[];
  changes: ResolvedChange[];
}

/** Jejak terakhir untuk satu sumber daya (jejak ditulis berurutan ke akhir daftar). */
function latestTraceOf(p: Project, resourceId: string): PriceTrace | undefined {
  const traces = (p.priceTraces ?? []).filter((t) => t && t.resourceId === resourceId);
  return traces[traces.length - 1];
}

/**
 * Harga manual saat ini berasal dari impor TR-HSD sebelumnya? Hanya bila nilai, satuan,
 * area, periode dan sumber sama dengan jejak terakhir. Manual pengguna (atau HSD yang
 * sudah diubah manual) tidak pernah dianggap milik mesin, sehingga tidak tertimpa.
 */
function ownedByPriorTrHsd(p: Project, resourceId: string, before: number, unit: string, area: string, period: string, sourceId: string): boolean {
  const t = latestTraceOf(p, resourceId);
  return !!t && t.source === "TR-HSD/1" && t.origin === "manual"
    && t.resourceId === resourceId
    && t.effectiveAfter === before
    && normalizeIdentityUnit(t.unit) === normalizeIdentityUnit(unit)
    && t.region === area && t.period === period && t.sourceId === sourceId;
}

/**
 * Harga manual proyek (priceOv) tanpa jejak TR-HSD sekonteks dilindungi secara default,
 * termasuk priceOv hasil terapkan rabLink/panel yang tidak menulis jejak. Penggantian
 * hanya melalui opt-in eksplisit `gantiHargaManual` untuk baris TRDB valid, dengan
 * konfirmasi di UI; pin tidak pernah dilewati.
 */
function resolveDocument(p: Project, text: string, refs: readonly UniversalEntry[], gantiHargaManual = false): Resolution {
  const res: Resolution = { area: "", period: "", rows: [], manualBlocked: [], errors: [], changes: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    res.errors.push(`Teks bukan JSON sah: ${(err as Error).message}`);
    return res;
  }
  if (!isObj(parsed)) {
    res.errors.push("Dokumen harus objek JSON TR-HSD/1");
    return res;
  }
  res.area = txt(parsed.area);
  res.period = txt(parsed.period);
  if (parsed.format !== "TR-HSD/1") res.errors.push(`Format "${txt(parsed.format)}" tidak dikenal (wajib TR-HSD/1)`);
  if (!res.area) res.errors.push("Area dokumen wajib diisi");
  if (!res.period) res.errors.push("Periode dokumen wajib diisi");
  if (res.area || res.period) checkProjectContext(p, res.area, res.period, res.errors);

  const rawRows = Array.isArray(parsed.rows) ? parsed.rows : [];
  if (!rawRows.length) res.errors.push("Dokumen tidak memiliki baris harga");

  const index = indexRefs(refs);
  const pending = new Map<string, { value: number; count: number }>();
  const seen = new Set<string>();
  const trdb = projectUsesTrdb(p);

  /**
   * Satu baris harga yang sudah ditargetkan: periksa harga berlaku/pin/manual, gabungkan
   * duplikat, catat pratinjau dan perubahan. Dipakai jalur lama dan jalur TRDB.
   */
  const commit = (r: TargetRow, value: number, sourceId: string, note: string, at: string): void => {
    const target = r.target;
    const cur = currentPriceOrigin(p, target.id);
    const before = cur.origin === "none"
      ? null
      : typeof cur.effective === "number" && Number.isFinite(cur.effective) ? cur.effective : null;
    if (before !== null && before !== value) {
      // Pin menutupi sumber daya ini (walau priceOv manual sedang menang): jangan diganti
      // tanpa membuka pin lebih dulu.
      const pinEntry = (p.snapshotProyek?.hargaEfektif ?? []).find((e) => e.resourceId === target.id);
      if (pinEntry && pinEntry.hargaEfektif !== value) {
        res.errors.push(`${at}: harga ${target.id} terkunci pin (Rp ${pinEntry.hargaEfektif}) — buka pin dulu sebelum menerapkan Rp ${value}`);
        return;
      }
      // Pembaruan TR-HSD berikutnya boleh mengganti harga TR-HSD lama HANYA bila jejak
      // terakhirnya sama pada nilai, satuan, area, periode dan sumber. Manual pengguna
      // dan pin tidak pernah tertimpa diam-diam. Satu-satunya pengecualian: opt-in
      // eksplisit untuk baris TRDB valid yang identitasnya sudah cocok sepenuhnya.
      const hsdOwned = cur.origin === "manual"
        && ownedByPriorTrHsd(p, target.id, before, r.unit, res.area, res.period, sourceId);
      const bolehGantiManual = gantiHargaManual && r.trdb;
      if (cur.origin === "manual" && !hsdOwned && !bolehGantiManual) {
        const prior = latestTraceOf(p, target.id);
        const why = prior?.source === "TR-HSD/1"
          ? "harga TR-HSD sebelumnya berbeda konteks (area/periode/sumber/satuan) atau sudah diubah manual"
          : "harga manual";
        if (r.trdb && !res.manualBlocked.some((b) => b.id === target.id && b.after === value)) {
          res.manualBlocked.push({
            id: target.id, code: r.code, name: r.name, unit: r.unit,
            before, after: value,
            note: before === value ? `${note ? `${note} · ` : ""}sama dengan harga berlaku` : note,
            sourceId, affected: affectedRowIds(p, target.id).length,
          });
        }
        const hint = r.trdb
          ? " — centang \"Izinkan ganti harga manual proyek yang cocok\" pada pratinjau untuk menggantinya"
          : " — ubah/hapus manual dulu sebelum menerapkan";
        res.errors.push(`${at}: ${why} ${target.id} (Rp ${before}) dipertahankan${hint} Rp ${value}`);
        return;
      }
      if (cur.origin === "pin") {
        res.errors.push(`${at}: harga ${target.id} terkunci pin (Rp ${before}) — buka pin dulu sebelum menerapkan Rp ${value}`);
        return;
      }
    }
    const prev = pending.get(target.id);
    if (prev) {
      if (prev.value !== value) {
        res.errors.push(`${at}: sumber daya ${target.id} sudah diisi Rp ${prev.value} pada baris sebelumnya — konflik nilai Rp ${value}`);
        return;
      }
      prev.count += 1;
      return;
    }
    pending.set(target.id, { value, count: 1 });
    res.rows.push({
      id: target.id,
      code: r.code,
      name: r.name,
      unit: r.unit,
      before,
      after: value,
      note: before === value ? `${note ? `${note} · ` : ""}sama dengan harga berlaku` : note,
      sourceId,
    });
    if (before !== value) {
      res.changes.push({
        targetId: target.id, code: r.code, name: r.name, unit: r.unit, sourceLocator: r.sourceLocator,
        before, after: value, sourceId, note, origin: cur.origin,
      });
    }
  };

  rawRows.forEach((raw, i) => {
    const at = `Baris ${i + 1}`;
    if (!isObj(raw)) { res.errors.push(`${at}: bukan objek`); return; }
    const code = txt(raw.code);
    const name = txt(raw.name);
    const unit = txt(raw.unit);
    const sourceId = txt(raw.sourceId);
    const note = txt(raw.note);
    const kind = raw.kind;
    if (!code || !name || !unit || !isKind(kind)) {
      res.errors.push(`${at}: kode, jenis (upah/bahan/alat), nama dan satuan wajib diisi`);
      return;
    }
    const value = raw.value;
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
      res.errors.push(`${at} (${code}): nilai harga tidak sah (wajib angka positif, bukan nol/teks/NaN)`);
      return;
    }
    if (!sourceId) {
      res.errors.push(`${at} (${code}): sourceId kosong — asal harga tidak dapat ditelusuri`);
      return;
    }
    const signature = JSON.stringify([code, kind, name, unit, value, sourceId, note]);
    if (seen.has(signature)) return;
    seen.add(signature);

    // Jalur TRDB: baris bersumber Database pada proyek bersumber TRDB → sasaran HANYA
    // lewat ID sumber eksplisit (area + sourceId), tanpa fallback ke pencocokan identitas.
    const sourceKey = /^([^:]+):(.+)$/.exec(sourceId);
    const trdbShaped = !!sourceKey && !!TRDB_KIND[sourceKey[1].trim()];
    if (trdb && trdbShaped) {
      const r = resolveTrdbTarget(p, res.area, { code, kind, name, unit, sourceId }, refs);
      if (!r.row) {
        res.errors.push(`${at}: ${r.error}`);
        return;
      }
      commit(r.row, value, sourceId, note, at);
      return;
    }

    // Jalur lama (referensi universal A1) — perilaku tidak berubah.
    const candidates = uniqueEntries(index.byCodeIdentity.get(codeKey({ code, kind, unit, name })) ?? []).filter(entryUsable);
    if (!candidates.length) {
      res.errors.push(`${at}: kode ${code} (${kind} · ${unit} · ${name}) belum dipetakan ke referensi universal`);
      return;
    }
    if (candidates.length > 1) {
      res.errors.push(`${at}: kode ${code} ambigu di referensi universal (${candidates.length} padanan)`);
      return;
    }
    const entry = candidates[0];
    const exact = identityTargets(p, entry);
    const aliased = exact.length ? [] : aliasTargets(p, entry);
    const targets = exact.length ? exact : aliased;
    if (!targets.length) {
      res.errors.push(`${at}: sumber daya ${entry.code} (${entry.kind} · ${entry.unit} · ${entry.name}) tidak ada di proyek`);
      return;
    }
    if (targets.length > 1) {
      res.errors.push(`${at}: sumber daya ${entry.code} ganda di proyek (${targets.map((t) => t.id).join(", ")})`);
      return;
    }
    // Proyek campuran: identitas yang juga milik sumber TRDB tidak boleh dipilih diam-diam.
    if (trdb && targets[0].id.startsWith("TRDB:")) {
      res.errors.push(`${at}: identitas ${entry.code} (${entry.kind} · ${entry.unit} · ${entry.name}) hanya cocok dengan sumber TRDB ${targets[0].id} — pakai baris bersumber Database`);
      return;
    }
    const target = targets[0];
    const alias = !exact.length;
    const aliasNote = alias ? `alias ID ${entry.legacyId}: nama proyek "${target.name}" ≠ referensi "${entry.name}"` : "";
    commit(
      {
        target, code: entry.code,
        name: alias ? target.name : entry.name,
        unit: alias ? target.unit : entry.unit,
        sourceLocator: alias ? `${entry.ref} · alias ${entry.legacyId}` : entry.ref,
        trdb: false,
      },
      value, sourceId, [note, aliasNote].filter(Boolean).join(" · "), at,
    );
  });

  for (const row of res.rows) {
    const q = pending.get(row.id);
    if (q && q.count > 1) row.note = `${row.note ? `${row.note} · ` : ""}digabung ${q.count} baris identik`;
  }
  return res;
}

// ---------- API publik ----------

/** Pratinjau murni: tidak memutasi proyek. Galat tidak menghalangi tampilan baris yang sah. */
export function previewUniversal(p: Project, text: string, options: UniversalOptions = {}): UniversalPreview {
  const res = resolveDocument(p, text, referenceOrLoad(options.refs), options.gantiHargaManual === true);
  const out: UniversalPreview = {
    area: res.area,
    period: res.period,
    rows: res.rows,
    manualBlocked: res.manualBlocked,
    errors: res.errors,
    totalBefore: compute(p).total,
    totalAfter: null,
  };
  if (!res.errors.length) {
    if (!res.changes.length) out.totalAfter = out.totalBefore;
    else {
      const priceOv = { ...(p.priceOv ?? {}) };
      for (const c of res.changes) priceOv[c.targetId] = c.after;
      out.totalAfter = compute({ ...p, priceOv }).total;
    }
  }
  return out;
}

/**
 * Terapkan dokumen TR-HSD/1 sebagai satu transaksi harga proyek.
 * Galat apa pun (atau tidak ada perubahan) → proyek asal dikembalikan apa adanya.
 * Sukses → proyek BARU dengan priceOv, jejak harga, dan revisi +1; seluruh AHSP
 * yang memakai sumber daya itu dan RAB dihitung ulang dari objek baru ini.
 */
export function applyUniversal(p: Project, text: string, options: UniversalOptions = {}): Project {
  const res = resolveDocument(p, text, referenceOrLoad(options.refs), options.gantiHargaManual === true);
  if (res.errors.length || !res.changes.length) return p;
  const priceOv = { ...(p.priceOv ?? {}) };
  const traces: PriceTrace[] = [];
  for (const c of res.changes) {
    priceOv[c.targetId] = c.after;
    traces.push({
      resourceId: c.targetId,
      source: "TR-HSD/1",
      sourceId: c.sourceId,
      sourceLocator: c.sourceLocator,
      region: res.area,
      period: res.period,
      catalogVersion: "TR-HSD/1",
      unit: c.unit,
      effectiveBefore: c.before,
      effectiveAfter: c.after,
      origin: "manual",
      replacedOrigin: c.origin === "none" ? null : c.origin,
      reason: `Harga proyek TR-HSD/1${c.note ? `: ${c.note}` : ""}`,
      decidedAt: options.at ?? "",
      rowIds: affectedRowIds(p, c.targetId),
    });
  }
  return {
    ...p,
    priceOv,
    priceTraces: [...(p.priceTraces ?? []), ...traces],
    revision: projectRevision(p) + 1,
  };
}
