// O6 MultiEkspor — model baca-saja pohon MultiRAB untuk keperluan ekspor.
//
// Batas pemilikan (ROADMAP O):
// - Pohon MultiRab adalah kontrak O1 (A1, domain/multiO.ts): tipe dan pembaca
//   (listSheets/areaOf/lockedO/validateMulti) diimpor langsung dari sana; tidak ada
//   cermin tipe atau stub O1 yang tersisa.
// - Semua angka memakai jalur KANONIS yang sudah ada: canonicalTotalsForRevision()
//   (DTO + computeCanonical yang sama dengan layar/Rust), bukan penjumlahan ganda.
// - Setiap sheet dihitung SEKALI. Tidak ada referensi siklik yang diikuti.
import { RES_MAP } from "@/data/master";
import { ahspByCode, compute } from "@/domain/compute";
import { canonicalTotalsForRevision, type CanonicalTotals } from "@/domain/catalogProject";
import type { Project } from "@/domain/types";
import { areaOf, listSheets, lockedO, validateMulti, type MultiNode, type MultiRab } from "./multiO";

// ===================== Kontrak O1 (A1, domain/multiO.ts) =====================
// O6 memakai tipe dan pembaca milik A1; tipe di bawah hanya alias agar pemanggil
// O6 tidak perlu tahu asal kontraknya. Tidak ada perilaku O1 yang di-stub.
export type MultiO6NodeKind = MultiNode["kind"];
export type MultiO6Node = MultiNode;
export type MultiO6Rab = MultiRab;
export type MultiO6Project = Project;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** multiRab yang bentuk luarnya sah, atau undefined (proyek tunggal). Bentuk rusak diabaikan, bukan ditebak. */
export function multiOf(p: Project): MultiO6Rab | undefined {
  const m = p.multiRab;
  if (!isRecord(m)) return undefined;
  if (m.version !== 1 || !Array.isArray(m.nodes) || !isRecord(m.sheets) || typeof m.activeId !== "string") return undefined;
  return m;
}

/** Proyek polos: buang multiRab hanya bila ada (identitas dipertahankan bila sudah polos). */
export function plainProject(p: Project): Project {
  if (!multiOf(p)) return p;
  const { multiRab: _drop, ...rest } = p;
  void _drop;
  return rest;
}

// ===================== Indeks pohon =====================
export interface MultiIndex {
  byId: Map<string, MultiO6Node>;
  children: Map<string | null, MultiO6Node[]>;
  parentOf: Map<string, string | null>;
  /** ID yang muncul lebih dari sekali (entri pertama dipakai, sisanya diabaikan). */
  duplicateIds: string[];
}

export function indexMulti(m: MultiO6Rab): MultiIndex {
  const byId = new Map<string, MultiO6Node>();
  const duplicateIds: string[] = [];
  for (const n of m.nodes) {
    if (!n || typeof n.id !== "string" || !n.id) continue;
    if (byId.has(n.id)) {
      duplicateIds.push(n.id);
      continue;
    }
    byId.set(n.id, n);
  }
  const children = new Map<string | null, MultiO6Node[]>();
  const parentOf = new Map<string, string | null>();
  for (const n of byId.values()) {
    // Induk tak dikenal / diri sendiri diperlakukan sebagai root (dicatat validasi).
    const pid = n.parentId && n.parentId !== n.id && byId.has(n.parentId) ? n.parentId : null;
    parentOf.set(n.id, pid);
    const arr = children.get(pid) ?? [];
    arr.push(n);
    children.set(pid, arr);
  }
  return { byId, children, parentOf, duplicateIds };
}

/** Rantai induk dari root ke node (tanpa node), aman terhadap siklus. */
export function ancestorsOf(index: MultiIndex, id: string): MultiO6Node[] {
  const out: MultiO6Node[] = [];
  const seen = new Set<string>([id]);
  let cur = index.parentOf.get(id) ?? null;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const n = index.byId.get(cur);
    if (!n) break;
    out.unshift(n);
    cur = index.parentOf.get(cur) ?? null;
  }
  return out;
}

/** True bila id nenek moyang (termasuk diri) ada pada rantai node. */
function chainHas(index: MultiIndex, id: string, pred: (n: MultiO6Node) => boolean): boolean {
  const seen = new Set<string>();
  let cur: string | null = id;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const n = index.byId.get(cur);
    if (n && pred(n)) return true;
    cur = index.parentOf.get(cur) ?? null;
  }
  return false;
}

/** Area kode wilayah empat digit terdekat (diri lalu induk). */
export function areaOfNode(index: MultiIndex, id: string): string {
  const seen = new Set<string>();
  let cur: string | null = id;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const n = index.byId.get(cur);
    if (n && typeof n.area === "string" && /^\d{4}$/.test(n.area.trim())) return n.area.trim();
    cur = index.parentOf.get(cur) ?? null;
  }
  return "";
}

/** Kunci warisan: node terkunci atau salah satu induknya terkunci. */
export function lockedOfNode(index: MultiIndex, id: string): boolean {
  return chainHas(index, id, (n) => n.locked === true);
}

/** Urutan pohon seluruh node (saudara mengikuti urutan array), aman terhadap siklus. */
export function treeOrder(m: MultiO6Rab): MultiO6Node[] {
  const index = indexMulti(m);
  const out: MultiO6Node[] = [];
  const seen = new Set<string>();
  const walk = (parentId: string | null) => {
    for (const n of index.children.get(parentId) ?? []) {
      if (seen.has(n.id)) continue;
      seen.add(n.id);
      out.push(n);
      walk(n.id);
    }
  };
  walk(null);
  return out;
}

// ===================== Sheet dan lingkup =====================
export interface SheetRef {
  /** null = sheet implisit proyek tunggal / sheet aktif tanpa node. */
  node: MultiO6Node | null;
  project: Project;
  /** Nenek moyang dari root ke induk langsung (tanpa node ini). */
  path: MultiO6Node[];
  gedung: MultiO6Node | null;
  lokasi: MultiO6Node | null;
  area: string;
  locked: boolean;
  title: string;
  active: boolean;
}

function nodeOfKind(index: MultiIndex, id: string, kind: MultiO6NodeKind): MultiO6Node | null {
  const seen = new Set<string>();
  let cur: string | null = id;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const n = index.byId.get(cur);
    if (n && n.kind === kind) return n;
    cur = index.parentOf.get(cur) ?? null;
  }
  return null;
}

function rootRef(p: Project): SheetRef {
  return { node: null, project: p, path: [], gedung: null, lokasi: null, area: "", locked: false, title: p.info?.name?.trim() || p.id, active: true };
}

function refOf(p: Project, m: MultiO6Rab, index: MultiIndex, stored: Project, node: MultiO6Node): SheetRef {
  // Sheet aktif: pakai objek root apa adanya agar memo/kanonis tetap ter-cache.
  const project = node.id === m.activeId ? p : plainProject(stored);
  return {
    node,
    project,
    path: ancestorsOf(index, node.id),
    gedung: nodeOfKind(index, node.id, "gedung"),
    lokasi: nodeOfKind(index, node.id, "lokasi"),
    area: areaOf(p, node.id), // warisan area milik A1
    locked: lockedO(p, node.id), // warisan kunci milik A1
    title: node.name?.trim() || project.info?.name?.trim() || node.id,
    active: node.id === m.activeId,
  };
}

/**
 * Sheet dalam urutan pohon. Proyek tanpa multiRab = satu sheet implisit.
 * Multi memakai listSheets() A1 (enumurasi resmi, urutan pohon); node tanpa
 * sheet tidak dikarang (validateMulti melaporkannya).
 */
export function listSheetRefs(p: Project): SheetRef[] {
  const m = multiOf(p);
  if (!m) return [rootRef(p)];
  const index = indexMulti(m);
  const out = listSheets(p).map((s) => refOf(p, m, index, s.project, s.node));
  // activeId menggantung (tidak ada di pohon): proyek aktif tetap harus ikut terekspor.
  if (!out.some((r) => r.project === p)) out.unshift(rootRef(p));
  return out;
}

export function sheetRefOf(p: Project, id: string | null): SheetRef | null {
  if (!id) return null;
  return listSheetRefs(p).find((r) => r.node?.id === id) ?? null;
}

export type ScopeLevel = "semua" | "lokasi" | "gedung" | "rab" | "disiplin";
export interface ScopeOption {
  id: string;
  level: ScopeLevel;
  name: string;
  label: string;
  count: number;
}

const scopeHas = (ref: SheetRef, nodeId: string): boolean =>
  ref.node?.id === nodeId || ref.path.some((n) => n.id === nodeId);

const disciplineKey = (s: string): string => s.trim().toLowerCase();

/**
 * Pilihan lingkup: semua, tiap lokasi/gedung/RAB, dan disiplin (nama RAB yang
 * dipakai berulang lintas gedung; nama tunggal tidak dijadikan disiplin palsu).
 */
export function scopeOptions(p: Project): ScopeOption[] {
  const refs = listSheetRefs(p);
  const out: ScopeOption[] = [{ id: "semua", level: "semua", name: "Semua", label: `Semua RAB (${refs.length})`, count: refs.length }];
  const m = multiOf(p);
  if (!m) return out;
  for (const n of treeOrder(m)) {
    const count = refs.filter((r) => scopeHas(r, n.id)).length;
    if (!count) continue;
    if (n.kind === "lokasi") out.push({ id: `lokasi:${n.id}`, level: "lokasi", name: n.name, label: `Lokasi: ${n.name} (${count} RAB)`, count });
    else if (n.kind === "gedung") out.push({ id: `gedung:${n.id}`, level: "gedung", name: n.name, label: `Gedung: ${n.name} (${count} RAB)`, count });
    else if (n.kind === "rab") out.push({ id: `rab:${n.id}`, level: "rab", name: n.name, label: `RAB: ${n.name} (1 RAB)`, count: 1 });
  }
  const groups = new Map<string, { name: string; count: number }>();
  for (const r of refs) {
    if (!r.node || r.node.kind !== "rab") continue;
    const k = disciplineKey(r.title);
    const g = groups.get(k) ?? { name: r.title, count: 0 };
    g.count += 1;
    groups.set(k, g);
  }
  for (const [k, g] of groups) {
    if (g.count < 2) continue; // satu RAB = lingkup RAB, bukan disiplin
    out.push({ id: `disiplin:${k}`, level: "disiplin", name: g.name, label: `Disiplin: ${g.name} (${g.count} RAB)`, count: g.count });
  }
  return out;
}

/** Sheet untuk satu lingkup; urutan pohon dipertahankan, tidak ada duplikat. */
export function sheetsForScope(p: Project, scopeId: string): SheetRef[] {
  const refs = listSheetRefs(p);
  const id = String(scopeId ?? "").trim() || "semua";
  const pick = (fn: (r: SheetRef) => boolean): SheetRef[] => {
    const out: SheetRef[] = [];
    const seen = new Set<string>();
    for (const r of refs) {
      if (!fn(r)) continue;
      const key = r.node?.id ?? "__root__";
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(r);
    }
    return out;
  };
  if (id === "semua") return refs;
  const cut = id.indexOf(":");
  const level = cut < 0 ? id : id.slice(0, cut);
  const target = cut < 0 ? "" : id.slice(cut + 1);
  if (level === "lokasi" || level === "gedung") return pick((r) => scopeHas(r, target));
  if (level === "rab") return pick((r) => r.node?.id === target);
  if (level === "disiplin") return pick((r) => !!r.node && r.node.kind === "rab" && disciplineKey(r.title) === disciplineKey(target));
  return [];
}

export interface ScopeSummary {
  sheets: number;
  counted: number;
  unavailable: number;
  gedung: number;
  lokasi: number;
  dasar: number;
  ppn: number;
  /**
   * Nama lama: Σ totalAkhir kanonis (sebelum pembulatan, sesudah PPN).
   * Sama dengan `basis` dan dengan `total` rekapO A4 — BUKAN total resmi
   * bila proyek memakai pembulatan. Jangan dipakai sebagai angka final.
   */
  total: number;
  /** Σ totalAkhir kanonis per sheet: dasar sebelum pembulatan (sesudah PPN). */
  basis: number;
  /** Σ pembulatan kanonis per sheet (bulat − totalAkhir per sheet). */
  pembulatan: number;
  /** Σ bulat kanonis per sheet: total resmi setelah pembulatan. */
  bulat: number;
  /** Alias tegas dari `bulat` untuk tampilan dan ekspor. */
  totalResmi: number;
}

/** Ringkasan satu lingkup: tiap sheet dijumlah TEPAT sekali. Pembulatan TIDAK dihitung ulang di sini. */
export function scopeSummary(refs: readonly SheetRef[]): ScopeSummary {
  let dasar = 0;
  let ppn = 0;
  let basis = 0;
  let pembulatan = 0;
  let bulat = 0;
  let counted = 0;
  let unavailable = 0;
  const gedung = new Set<string>();
  const lokasi = new Set<string>();
  for (const ref of refs) {
    if (ref.gedung) gedung.add(ref.gedung.id);
    if (ref.lokasi) lokasi.add(ref.lokasi.id);
    const t = totalsOf(ref.project);
    if (!t) {
      unavailable += 1;
      continue;
    }
    counted += 1;
    dasar += t.summary.a;
    ppn += t.summary.pajak;
    basis += t.summary.totalAkhir;
    pembulatan += t.summary.pembulatan;
    bulat += t.summary.bulat;
  }
  return { sheets: refs.length, counted, unavailable, gedung: gedung.size, lokasi: lokasi.size, dasar, ppn, total: basis, basis, pembulatan, bulat, totalResmi: bulat };
}

/** Total kanonis satu sheet (null = DTO tidak dapat dibangun/dihitung; jangan dikarang). */
export function totalsOf(p: Project): CanonicalTotals | null {
  return canonicalTotalsForRevision(p);
}

/**
 * Faktor alokasi markup per baris agar Σ(qty × harga × faktor) = subtotal kanonis
 * (kontrak laporan: markup proyek dialokasikan per baris, dihitung SEKALI).
 * smkk tidak ikut karena DTO proyek NEXT selalu mengirim smkk 0.
 */
export function allocationFactor(t: CanonicalTotals): number {
  const direct = t.summary.direct;
  if (!(direct > 0) || !isFinite(direct) || !isFinite(t.summary.a)) return 1;
  return t.summary.a / direct;
}

export interface ResourceRecapLine {
  key: string;
  code: string;
  name: string;
  unit: string;
  unitPrice: number;
  qty: number;
  amount: number;
  sheets: string[];
}

export interface AhspRecapLine {
  key: string;
  code: string;
  name: string;
  unit: string;
  price: number;
  qty: number;
  amount: number;
  sheets: string[];
  /** Jumlah harga berbeda untuk kode yang sama pada lingkup ini (1 = seragam). */
  priceGroups: number;
}

export interface RecapSkipped {
  sheet: string;
  reason: string;
}

export interface ResourceRecap {
  lines: ResourceRecapLine[];
  skipped: RecapSkipped[];
}

/**
 * Rekap kebutuhan sumber daya lintas sheet. Kunci = kode + satuan + harga satuan:
 * harga berbeda TIDAK PERNAH digabung menjadi satu baris.
 */
export function resourceRecap(refs: readonly SheetRef[]): ResourceRecap {
  const map = new Map<string, ResourceRecapLine>();
  const skipped: RecapSkipped[] = [];
  for (const ref of refs) {
    const t = totalsOf(ref.project);
    if (!t) {
      skipped.push({ sheet: ref.title, reason: "total kanonis tidak tersedia" });
      continue;
    }
    for (const n of t.needs) {
      const r = ref.project.customResources?.find((x) => x.id === n.code) ?? RES_MAP.get(n.code);
      const unit = r?.unit ?? "";
      const key = `${n.code}|${unit}|${n.unitPrice}`;
      const line = map.get(key) ?? {
        key,
        code: n.code,
        name: r?.name ?? n.code,
        unit,
        unitPrice: n.unitPrice,
        qty: 0,
        amount: 0,
        sheets: [],
      };
      line.qty += isFinite(n.qty) ? n.qty : 0;
      if (!line.sheets.includes(ref.title)) line.sheets.push(ref.title);
      map.set(key, line);
    }
  }
  const lines = [...map.values()].map((l) => ({ ...l, amount: l.qty * l.unitPrice }));
  lines.sort((a, b) => a.code.localeCompare(b.code) || a.unit.localeCompare(b.unit) || a.unitPrice - b.unitPrice);
  return { lines, skipped };
}

export interface AhspRecap {
  lines: AhspRecapLine[];
  skipped: RecapSkipped[];
}

/**
 * Dedup pemakaian AHSP lintas sheet. Satu baris = kode + satuan + harga satuan;
 * kode yang sama dengan harga berbeda tampil sebagai baris terpisah (tidak dicampur).
 * Harga di sini adalah harga dasar analisa (tanpa markup proyek).
 */
export function ahspRecap(refs: readonly SheetRef[]): AhspRecap {
  const map = new Map<string, AhspRecapLine>();
  const pricesByCode = new Map<string, Set<number>>();
  const skipped: RecapSkipped[] = [];
  for (const ref of refs) {
    const t = totalsOf(ref.project);
    if (!t) {
      skipped.push({ sheet: ref.title, reason: "total kanonis tidak tersedia" });
      continue;
    }
    const c = compute(ref.project);
    for (const row of c.rows) {
      if (row.type !== "item" || !row.ahsp) continue;
      const cr = t.byId.get(row.id);
      const qty = cr?.qty ?? row.volume;
      const price = cr?.hsp ?? row.price;
      const a = ahspByCode(ref.project, row.ahsp);
      const unit = a?.unit ?? row.unit;
      const name = a?.name ?? `(AHSP ${row.ahsp} tidak ditemukan)`;
      const key = `${row.ahsp}|${unit}|${price}`;
      const line = map.get(key) ?? { key, code: row.ahsp, name, unit, price, qty: 0, amount: 0, sheets: [], priceGroups: 1 };
      line.qty += isFinite(qty) ? qty : 0;
      if (!line.sheets.includes(ref.title)) line.sheets.push(ref.title);
      map.set(key, line);
      const setKey = `${row.ahsp}|${unit}`;
      const set = pricesByCode.get(setKey) ?? new Set<number>();
      set.add(price);
      pricesByCode.set(setKey, set);
    }
  }
  const lines = [...map.values()].map((l) => ({ ...l, amount: l.qty * l.price, priceGroups: pricesByCode.get(`${l.code}|${l.unit}`)?.size ?? 1 }));
  lines.sort((a, b) => a.code.localeCompare(b.code) || a.unit.localeCompare(b.unit) || a.price - b.price);
  return { lines, skipped };
}

export interface BuildingGroup {
  id: string;
  name: string;
  refs: SheetRef[];
}

/** Kelompok per gedung (untuk PDF terpisah). Tanpa gedung: per lokasi, lalu proyek. */
export function buildingGroups(p: Project, scopeId = "semua"): BuildingGroup[] {
  const refs = sheetsForScope(p, scopeId);
  const map = new Map<string, BuildingGroup>();
  for (const r of refs) {
    const id = r.gedung?.id ?? (r.lokasi ? `L:${r.lokasi.id}` : "ROOT");
    const name = r.gedung?.name ?? r.lokasi?.name ?? (r.node ? r.project.info.name : p.info.name) ?? "Proyek";
    const g = map.get(id) ?? { id, name: name.trim() || id, refs: [] };
    g.refs.push(r);
    map.set(id, g);
  }
  return [...map.values()];
}

// ===================== Validasi =====================
/**
 * Masalah struktur dari otoritas A1 (validateMulti). O6 tidak punya daftar
 * masalah kedua; ekspor hanya membaca hasilnya untuk peringatan.
 */
export function validateMultiRefs(p: Project): string[] {
  return validateMulti(p);
}

/**
 * Peringatan struktur yang hanya menyangkut rantai node lembar terpilih
 * (diri + leluhur). Pesan tentang node di luar lingkup tidak ikut dilaporkan
 * sebagai peringatan lingkup ini; pesan global tanpa id terpilih hanya
 * dipertahankan bila tidak ada node multi terpilih (proyek tunggal/root).
 * Peringatan BUKAN penahan: penahan ekspor ada di exportBlockers().
 */
export function scopedMultiWarnings(p: Project, refs: readonly SheetRef[]): string[] {
  const msgs = validateMultiRefs(p);
  if (!msgs.length) return msgs;
  const ids = new Set<string>();
  for (const ref of refs) {
    if (ref.node) ids.add(ref.node.id);
    for (const n of ref.path) ids.add(n.id);
    if (ref.gedung) ids.add(ref.gedung.id);
    if (ref.lokasi) ids.add(ref.lokasi.id);
  }
  return msgs.filter((msg) => {
    for (const id of ids) if (msg.includes(`"${id}"`)) return true;
    return ids.size === 0;
  });
}

export interface ExportBlocker {
  /** Judul lembar penahan (nama node RAB, atau judul sheet terpilih). */
  sheet: string;
  nodeId: string | null;
  reason: string;
}

const SUMMARY_FIELDS = ["a", "x", "dpp", "pajak", "totalAkhir", "pembulatan", "bulat", "ppnRate"] as const;

function summaryProblems(t: CanonicalTotals): string[] {
  const s = t.summary;
  const bad = SUMMARY_FIELDS.filter((f) => !Number.isFinite(s[f]));
  if (bad.length) return [`ringkasan kanonis tidak finite pada ${bad.join(", ")}`];
  const out: string[] = [];
  // Toleransi sen: selisih kanonis sejati persis nol; toleransi hanya untuk
  // pembulatan sen floating-point, bukan untuk menoleransi rumus yang rusak.
  const rel = (label: string, actual: number, expected: number): void => {
    const tol = Math.max(0.05, Math.abs(expected) * 1e-9, Math.abs(actual) * 1e-9);
    if (Math.abs(actual - expected) > tol) out.push(`${label} tidak konsisten: ${actual} != ${expected}`);
  };
  rel("DPP (Jumlah - NONPPN)", s.dpp, s.a - s.x);
  rel("totalAkhir (Jumlah + PPN)", s.totalAkhir, s.a + s.pajak);
  rel("bulat (totalAkhir + pembulatan)", s.bulat, s.totalAkhir + s.pembulatan);
  return out;
}

/** Id diri + leluhur node pada indeks pohon (aman siklus). */
function chainIds(index: MultiIndex, id: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  let cur: string | null = id;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    out.push(cur);
    cur = index.parentOf.get(cur) ?? null;
  }
  return out;
}

/** Id kelompok gedung sama dengan buildingGroups(): gedung, lalu `L:<lokasi>`, lalu ROOT. */
function groupIdOfNode(index: MultiIndex, node: MultiO6Node): string {
  const g = nodeOfKind(index, node.id, "gedung");
  if (g) return g.id;
  const l = nodeOfKind(index, node.id, "lokasi");
  return l ? `L:${l.id}` : "ROOT";
}

/**
 * Node RAB yang dimaksudkan oleh satu lingkup, dari pohon (bukan dari daftar
 * sheet yang berhasil dimuat). Node yang sheet-nya hilang tetap terhitung di
 * sini agar hilang-diam-diamnya terdeteksi sebagai penahan.
 */
function intendedRabNodes(p: Project, scopeId: string): MultiO6Node[] {
  const m = multiOf(p);
  if (!m) return [];
  const index = indexMulti(m);
  const ordered = treeOrder(m).filter((n) => n.kind === "rab");
  const seen = new Set(ordered.map((n) => n.id));
  const rabs = [...ordered];
  for (const n of index.byId.values()) {
    if (n.kind === "rab" && !seen.has(n.id)) {
      seen.add(n.id);
      rabs.push(n);
    }
  }
  const id = String(scopeId ?? "").trim() || "semua";
  if (id === "semua") return rabs;
  const cut = id.indexOf(":");
  const level = cut < 0 ? id : id.slice(0, cut);
  const target = cut < 0 ? "" : id.slice(cut + 1);
  if (level === "lokasi" || level === "gedung") return rabs.filter((n) => chainIds(index, n.id).includes(target));
  if (level === "rab") return rabs.filter((n) => n.id === target);
  if (level === "disiplin") return rabs.filter((n) => disciplineKey(n.name?.trim() || n.id) === disciplineKey(target));
  return [];
}

/**
 * Masalah PENAHAN ekspor, hanya untuk lembar dalam lingkup pilihan:
 * - total kanonis sheet terpilih tidak tersedia / tidak finite / tidak
 *   konsisten (bulat != totalAkhir + pembulatan, dst.);
 * - node RAB yang dimaksudkan lingkup tidak punya sheet di pohon (listSheets
 *   melewatkannya diam-diam) — inilah yang membuat ekspor parsial terlihat sah;
 * - node yang sama muncul lebih dari sekali dalam lingkup (risiko hitung ganda).
 *
 * Masalah hitung per baris (compute().issues, mis. kode AHSP hilang yang masih
 * bisa ditampilkan sebagai draf MASALAH) sengaja BUKAN penahan di sini —
 * perilaku draf itu adalah kontrak lama XLSX yang dipertahankan.
 * `onlyGroupId` membatasi node hilang ke satu kelompok gedung (PDF per gedung).
 */
export function exportBlockers(p: Project, refs: readonly SheetRef[], scopeId = "semua", onlyGroupId?: string): ExportBlocker[] {
  const out: ExportBlocker[] = [];
  for (const ref of refs) {
    const t = totalsOf(ref.project);
    if (!t) {
      out.push({
        sheet: ref.title,
        nodeId: ref.node?.id ?? null,
        reason: "total kanonis tidak tersedia — sheet tidak dapat dihitung kanonis dari snapshot proyeknya; ekspor dibatalkan agar tidak ada angka palsu",
      });
      continue;
    }
    for (const reason of summaryProblems(t)) out.push({ sheet: ref.title, nodeId: ref.node?.id ?? null, reason });
  }

  const counts = new Map<string, { ref: SheetRef; count: number }>();
  for (const ref of refs) {
    const key = ref.node?.id ?? "__root__";
    const hit = counts.get(key);
    if (hit) hit.count += 1;
    else counts.set(key, { ref, count: 1 });
  }
  for (const { ref, count } of counts.values()) {
    if (count > 1) {
      out.push({
        sheet: ref.title,
        nodeId: ref.node?.id ?? null,
        reason: `node yang sama muncul ${count} kali dalam lingkup pilihan — ekspor dibatalkan agar tidak dihitung/dicetak ganda`,
      });
    }
  }

  const m = multiOf(p);
  if (m) {
    const index = indexMulti(m);
    const refIds = new Set(refs.map((r) => r.node?.id).filter((x): x is string => !!x));
    const structural = validateMultiRefs(p);
    for (const node of intendedRabNodes(p, scopeId)) {
      if (refIds.has(node.id)) continue;
      if (onlyGroupId !== undefined && groupIdOfNode(index, node) !== onlyGroupId) continue;
      const vm = structural.find((msg) => msg.includes(`"${node.id}"`));
      out.push({
        sheet: node.name?.trim() || node.id,
        nodeId: node.id,
        reason: `node RAB "${node.id}" tidak punya sheet dalam pohon multi${vm ? ` (${vm})` : ""} — ekspor dibatalkan agar RAB dalam lingkup pilihan tidak hilang diam-diam`,
      });
    }
  }
  return out;
}

/** Lempar bila ada penahan; pesan menyebut lembar dan masalahnya. Tidak ada berkas parsial. */
export function assertExportable(p: Project, refs: readonly SheetRef[], scopeId = "semua", onlyGroupId?: string): void {
  const blockers = exportBlockers(p, refs, scopeId, onlyGroupId);
  if (!blockers.length) return;
  const detail = blockers.map((b) => `"${b.sheet}"${b.nodeId ? ` (${b.nodeId})` : " (root)"}: ${b.reason}`).join("; ");
  throw new Error(`Ekspor dibatalkan \u2014 ${blockers.length} masalah penahan pada lembar dalam lingkup pilihan: ${detail}`);
}
