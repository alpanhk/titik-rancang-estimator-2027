"use client";
// PROJECT STATE — satu sumber data proyek. Terpisah total dari Layout State dan Document State.
import { baseName, isDesktop, pickProjectFile, readProjectFile, writeProjectFileAtomic } from "@/adapters/desktop";
import { createStore, isAccessDeniedError, uid, useStore, type PersistActionResult, type PersistConflict, type PersistCopyResult, type PersistDraft, type PersistReview } from "@/core/store";
import { RES_MAP } from "@/data/master";
import { buildSample, defaultInfo, emptyProject, SAMPLE_ID } from "@/data/sample";
import { buildDemoMetroLampung, DEMO_METRO_ID } from "@/data/demoMetroLampung";
import { bekukanTerminDemo, rincikanDemo, tambahFotoDemo } from "@/data/demoSiklus";
import { applyApproved, snapshotPinMarker, type PriceChangeSet } from "@/domain/catalogProject";
import { addedUnderTermedActivities, checkRevisionChange } from "@/domain/revisionGuard";
import { compute, withProgressAt, type Computed } from "@/domain/compute";
import { syncTableCache, tableSemanticKey } from "@/domain/volumeA12";
import { parseAlatSmkk } from "@/domain/alatSmkk";
import { parseAddendumImport } from "@/domain/addendum";
import { isIsoDate, type HarianNote } from "@/domain/harianNotes";
import { MULTI_MAX_NODES, MULTI_MAX_SHEETS, MULTI_SCHEMA, listSheets, lockedO, validateMulti, type MultiNode, type MultiRab } from "@/domain/multiO";
import { carryProjectWide, readAhspExtras, readItemExtras, readProjectExtras, readResourceExtras, readVolExpr } from "@/domain/projectExtras";
import { syncVolumeFormulas } from "@/domain/volumeSheet";
import { refIssues, remapSheetRefs } from "@/domain/volumeP4";
import { cellIssues, identityIssues } from "@/domain/volumeP9";
import {
  VOLUME_SCHEMA,
  cleanItemMeta,
  cleanVolumeSettings,
  cloneVolumeTables,
  hasVolumeData,
  migrateVolumeTables,
  normalizeItemMeta,
  normalizeVolRef,
  normalizeVolumeCell,
  normalizeVolumeSettings,
  normalizeVolumeTable,
  normalizeVolumeTemplates,
  remapVolRef,
  validateVolumeProject,
  withItemMeta,
} from "@/domain/volumeP1";
import type {
  Ahsp,
  BbsRow,
  ItemMeta,
  LogEntry,
  PriceTrace,
  Project,
  ProjectInfo,
  Resource,
  SnapshotProyek,
  VolKind,
  VolRow,
  VolumeCell,
  VolumeSettings,
  VolumeTable,
  VolumeTemplate,
  WorkItem,
} from "@/domain/types";

interface Snap {
  label: string;
  project: Project;
}
export interface ProjState {
  projects: Record<string, Project>;
  order: string[];
  activeId: string | null;
  dirty: Record<string, number>;
  savedAt: Record<string, number>;
  /** Path berkas .trnext.json terakhir per proyek pada mode desktop Tauri (di luar skema bisnis Project). */
  filePaths?: Record<string, string>;
  log: LogEntry[];
  undo: Snap[];
  redo: Snap[];
}

export interface DesktopSaveEntry {
  status: "idle" | "saving" | "ok" | "cancelled" | "failed";
  path?: string;
  at?: number;
  rev?: number;
  sha256?: string;
  error?: string;
}

/** Status simpan berkas disk (hanya transien di memori sesi; tidak ditulis ke localStorage). */
export const desktopSaveStore = createStore<{ byId: Record<string, DesktopSaveEntry> }>({ byId: {} });
export const useDesktopSave = (id: string | null) =>
  useStore(desktopSaveStore, (s) => (id ? s.byId[id] : undefined));

function setDesktopSave(id: string, entry: DesktopSaveEntry) {
  const cur = desktopSaveStore.get().byId;
  desktopSaveStore.set({ byId: { ...cur, [id]: entry } });
}

/** True bila proyek memiliki minimal satu entri jadwal aktivitas. */
export function hasSchedule(p: Project | null | undefined): boolean {
  return !!p && Object.keys(p.sched ?? {}).length > 0;
}

function init(): ProjState {
  const metro = buildDemoMetroLampung();
  const s = buildSample();
  const e = emptyProject("P-KOSONG", "Proyek Kosong (uji pengguna baru)", "", false);
  const now = Date.now();
  return {
    projects: { [metro.id]: metro, [s.id]: s, [e.id]: e },
    order: [metro.id, e.id, s.id],
    activeId: metro.id,
    dirty: {},
    savedAt: { [metro.id]: now, [s.id]: now, [e.id]: now },
    log: [],
    undo: [],
    redo: [],
  };
}

/** Versi skema data proyek. */
export const SCHEMA = 6;
/**
 * Versi skema maksimum yang didukung: 8 (data volume P). HARUS sama dengan
 * `n2storage::MAX_SCHEMA` di app/studio/src-tauri/src/n2storage.rs; tes
 * tests/schema-matrix.test.ts memeriksa keduanya.
 */
export const MAX_SCHEMA = VOLUME_SCHEMA;
/** Batas lapis berkas/impor (fix-3/R4): proyek terserialisasi maks 64 MiB; tiap koleksi (termasuk nested) maks 60.000 entri. */
export const IMPORT_MAX_PROJECT_BYTES = 64 * 1024 * 1024;
export const IMPORT_MAX_COLLECTION_ENTRIES = 60000;
const PROJECT_KEY = "tr.project.v1";
export const projectStore = createStore<ProjState>(init(), PROJECT_KEY, (s) => {
  const { undo: _u, redo: _r, ...rest } = s;
  void _u;
  void _r;
  return rest;
});

// Pastikan proyek demonstrasi Kompleks Pendidikan Kota Metro selalu tersedia tanpa menimpa proyek pengguna yang sudah tersimpan.
{
  const cur = projectStore.get();
  if (!cur.projects[DEMO_METRO_ID]) {
    const metro = buildDemoMetroLampung();
    projectStore.set({
      projects: { ...cur.projects, [DEMO_METRO_ID]: metro },
      order: [DEMO_METRO_ID, ...cur.order.filter((id) => id !== DEMO_METRO_ID)],
      savedAt: { ...cur.savedAt, [DEMO_METRO_ID]: Date.now() },
      activeId: cur.activeId === "P-KOSONG" || !cur.activeId ? DEMO_METRO_ID : cur.activeId,
    });
  } else if (cur.projects[DEMO_METRO_ID].sample) {
    const lama = cur.projects[DEMO_METRO_ID], baru = tambahFotoDemo(rincikanDemo(bekukanTerminDemo(lama)));
    if (baru !== lama) projectStore.set({ projects: { ...cur.projects, [DEMO_METRO_ID]: baru } });
  }
}

export const getProject = (): Project | null => {
  const s = projectStore.get();
  return s.activeId ? (s.projects[s.activeId] ?? null) : null;
};
export const useProject = () => useStore(projectStore, (s) => (s.activeId ? (s.projects[s.activeId] ?? null) : null));
export function useComputed(): Computed | null {
  const p = useProject();
  return p ? compute(p) : null;
}
export const getComputed = (): Computed | null => {
  const p = getProject();
  return p ? compute(p) : null;
};
export const newItemId = () => `WI-${uid("").toUpperCase()}`;

/** Penolakan guard revisi termin terakhir (transien sesi; dibaca RabDocument untuk toast). */
export const revisionBlockStore = createStore<{ reason: string | null; at: number }>({ reason: null, at: 0 });

/**
 * Advisory U06 terakhir: pekerjaan baru di bawah aktivitas tertermin/ambigu dari
 * `addedUnderTermedActivities` (kontrak guard: tetap BOLEH, tidak diblokir).
 * RabDocument menampilkannya sebagai permintaan tinjau ulang / revisi terpisah.
 */
export const revisionAdvisoryStore = createStore<{ ids: string[]; at: number }>({ ids: [], at: 0 });

/** Alasan penolakan transaksi multi terakhir (terkunci / tidak sah / butuh konfirmasi wilayah). */
export const multiBlockStore = createStore<{ reason: string | null; at: number }>({ reason: null, at: 0 });
export const useMultiBlock = () => useStore(multiBlockStore, (s) => s);

/** Alasan penolakan transaksi tabel volume terakhir (bentuk tidak sah). */
export const volumeBlockStore = createStore<{ reason: string | null; at: number }>({ reason: null, at: 0 });
export const useVolumeBlock = () => useStore(volumeBlockStore, (s) => s);

function rejectVolume(reason: string): false {
  volumeBlockStore.set({ reason, at: Date.now() });
  return false;
}

function rejectMulti(reason: string): false {
  multiBlockStore.set({ reason, at: Date.now() });
  return false;
}

export function mutate(label: string, fn: (p: Project) => Project, itemId?: string): boolean {
  const s = projectStore.get();
  const p = getProject();
  if (!p) return false;
  // Pengamanan multi: sheet aktif (atau leluhurnya) terkunci = tidak ada edit isi.
  if (p.multiRab && lockedO(p, p.multiRab.activeId)) {
    return rejectMulti("Sheet aktif terkunci (atau induknya) — buka kunci untuk mengubah isi RAB");
  }
  const raw = fn(p);
  if (raw === p) return false;
  // Alamat sel digeser & rumus volume dependen dihitung ulang di dalam transaksi yang sama (satu Ctrl+Z).
  const np = syncVolumeFormulas(p, raw);
  // Gerbang terpusat validasi U06: perubahan lingkup/harga/volume sesudah termin
  // terbit ditahan utuh (tanpa entri undo). Undo/redo & impor melewati jalur ini secara sadar.
  // Nilai kembalian = perubahan NYATA terjadi (pemanggil dilarang lapor sukses bila false).
  const verdict = checkRevisionChange(p, np);
  if (!verdict.ok) {
    revisionBlockStore.set({ reason: `Perubahan ditolak: ${verdict.reasons.join(" ")}`, at: Date.now() });
    return false;
  }
  const addedAdvisory = addedUnderTermedActivities(p, np);
  if (addedAdvisory.length) revisionAdvisoryStore.set({ ids: addedAdvisory, at: Date.now() });
  projectStore.set({
    projects: { ...s.projects, [p.id]: np },
    undo: [...s.undo.slice(-59), { label, project: p }],
    redo: [],
    dirty: { ...s.dirty, [p.id]: (s.dirty[p.id] ?? 0) + 1 },
    log: [{ t: Date.now(), pid: p.id, label, itemId }, ...s.log].slice(0, 300),
  });
  const ds = desktopSaveStore.get().byId[p.id];
  if (ds && (ds.status === "cancelled" || ds.status === "failed")) {
    setDesktopSave(p.id, { ...ds, status: "idle", error: undefined });
  }
  return true;
}

/** Jalankan banyak perubahan sebagai SATU langkah Ctrl+Z (tempel massal, isi otomatis), berapa pun jumlah selnya. */
export function asOneUndo(label: string, fn: () => void) {
  const before = projectStore.get(), p = getProject();
  fn();
  if (p && getProject() !== p) projectStore.set({ undo: [...before.undo.slice(-59), { label, project: p }], redo: [] });
}

/** True bila ada bidang root Project selain multiRab yang berubah referensi. */
function sheetContentChanged(a: Project, b: Project): boolean {
  const keys = new Set<string>([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (k === "multiRab") continue;
    if ((a as unknown as Record<string, unknown>)[k] !== (b as unknown as Record<string, unknown>)[k]) return true;
  }
  return false;
}

/** Peta isi per node sheet: aktif = bidang root polos, nonaktif = multiRab.sheets. */
function sheetMapOf(p: Project): Map<string, Project> {
  const m = p.multiRab;
  const map = new Map<string, Project>();
  if (!m) {
    map.set(p.id, p);
    return map;
  }
  const { multiRab: _m, ...root } = p;
  void _m;
  map.set(m.activeId, root);
  for (const [k, v] of Object.entries(m.sheets)) map.set(k, v);
  return map;
}

/**
 * Gerbang revisi termin (U06) PER SHEET untuk transaksi multi: satu sheet yang
 * menyentuh dasar termin terbit menahan seluruh transaksi (atomik). Alasan
 * menyebut nama sheet agar pengguna tahu di RAB mana.
 */
function revisionCheckMulti(before: Project, after: Project): string[] {
  const b = sheetMapOf(before);
  const a = sheetMapOf(after);
  const nama = new Map((before.multiRab?.nodes ?? []).map((n) => [n.id, n.name || n.id]));
  const out: string[] = [];
  for (const [id, sb] of b) {
    const sa = a.get(id);
    const label = nama.get(id) ?? id;
    if (!sa) {
      if ((sb.commercial?.terms ?? []).length) out.push(`Sheet "${label}" dihapus padahal memiliki termin terbit`);
      continue;
    }
    if (sb === sa) continue;
    const v = checkRevisionChange(sb, sa);
    if (!v.ok) out.push(...v.reasons.map((r) => `Sheet "${label}": ${r}`));
  }
  return out;
}

/**
 * Transaksi pohon/navigasi/propagasi multi (O1). Atomik: fn dijalankan murni,
 * hasil divalidasi penuh SEBELUM store ditulis. Navigasi murni (hanya activeId
 * yang berubah, array nodes sama referensi) tidak menambah undo, tidak menaikkan
 * dirty, tidak membersihkan redo, dan tidak menulis log — kunjungan tab bukan
 * edit item. Selain navigasi: satu entri undo, redo dibersihkan, dirty +1.
 * revision/snapshotProyek tidak disentuh oleh mekanisme ini.
 * Gerbang revisi termin (U06) diperiksa PER SHEET untuk transaksi non-navigasi:
 * satu sheet yang menyentuh dasar termin terbit menahan seluruh transaksi.
 */
export function mutateMulti(label: string, fn: (p: Project) => Project): boolean {
  const s = projectStore.get();
  const p = getProject();
  if (!p) return false;
  let np: Project;
  try {
    np = fn(p);
  } catch (e) {
    return rejectMulti(e instanceof Error ? e.message : String(e));
  }
  if (np === p) return false;
  // Kunci harga, riwayat HSD, cetak, dan variabel volume milik proyek: tidak boleh hilang saat berganti lembar.
  if (p.multiRab && np.multiRab && np.multiRab.activeId !== p.multiRab.activeId) np = carryProjectWide(p, np);
  np = syncVolumeFormulas(p.multiRab?.activeId === np.multiRab?.activeId ? p : np, np);
  if (np.id !== p.id) return rejectMulti("Transaksi multi tidak boleh mengganti identitas proyek");
  if (!np.multiRab) return rejectMulti("Transaksi multi tidak boleh menghapus data multi");
  const problems = validateMulti(np);
  if (problems.length) return rejectMulti(`Perubahan multi ditolak: ${problems.join("; ")}`);
  const nav = !!p.multiRab && np.multiRab.activeId !== p.multiRab.activeId && np.multiRab.nodes === p.multiRab.nodes;
  if (!nav && p.multiRab && lockedO(p, p.multiRab.activeId) && sheetContentChanged(p, np)) {
    return rejectMulti("Sheet aktif terkunci (atau induknya) — buka kunci untuk mengubah isi RAB");
  }
  // Gerbang revisi termin per sheet: transaksi multi tidak boleh mengubah dasar
  // termin terbit di sheet mana pun (termasuk sheet nonaktif). Aktivasi multi
  // (before tanpa multiRab) bukan edit isi sheet, jadi tidak diperiksa.
  if (!nav && p.multiRab) {
    const revisi = revisionCheckMulti(p, np);
    if (revisi.length) {
      const reason = `Perubahan ditolak: ${revisi.join(" ")}`;
      revisionBlockStore.set({ reason, at: Date.now() });
      return rejectMulti(reason);
    }
  }
  projectStore.set({
    projects: { ...s.projects, [p.id]: np },
    ...(nav
      ? {}
      : {
          undo: [...s.undo.slice(-59), { label, project: p }],
          redo: [],
          dirty: { ...s.dirty, [p.id]: (s.dirty[p.id] ?? 0) + 1 },
          log: [{ t: Date.now(), pid: p.id, label }, ...s.log].slice(0, 300),
        }),
  });
  if (!nav) {
    const ds = desktopSaveStore.get().byId[p.id];
    if (ds && (ds.status === "cancelled" || ds.status === "failed")) {
      setDesktopSave(p.id, { ...ds, status: "idle", error: undefined });
    }
  }
  return true;
}

function timeTravel(dir: "undo" | "redo") {
  const s = projectStore.get();
  const from = dir === "undo" ? s.undo : s.redo;
  const snap = from[from.length - 1];
  if (!snap) return null;
  const cur = s.projects[snap.project.id];
  if (!cur) return null;
  const other = [...(dir === "undo" ? s.redo : s.undo), { label: snap.label, project: cur }];
  projectStore.set({
    projects: { ...s.projects, [cur.id]: snap.project },
    undo: dir === "undo" ? from.slice(0, -1) : other,
    redo: dir === "undo" ? other : from.slice(0, -1),
    dirty: { ...s.dirty, [cur.id]: (s.dirty[cur.id] ?? 0) + 1 },
    log: [{ t: Date.now(), pid: cur.id, label: `${dir === "undo" ? "Urungkan" : "Ulangi"}: ${snap.label}` }, ...s.log].slice(0, 300),
  });
  return snap.label;
}
export const undo = () => timeTravel("undo");
export const redo = () => timeTravel("redo");

export function updateItem(id: string, patch: Partial<WorkItem>, label: string) {
  mutate(label, (p) => ({ ...p, items: p.items.map((it) => (it.id === id ? { ...it, ...patch } : it)) }), id);
}

/**
 * Menerapkan changeset harga domain sebagai SATU transaksi store (satu mutate = satu undo).
 * Penolakan domain tidak memanggil mutate sama sekali, sehingga tidak ada perubahan parsial
 * dan tidak ada langkah undo kosong yang muncul.
 */
export function applyApprovedPrices(changeSet: PriceChangeSet): { ok: boolean; reason?: string } {
  const p = getProject();
  if (!p) return { ok: false, reason: "Tidak ada proyek aktif" };
  const result = applyApproved(p, changeSet);
  if (!result.ok) return { ok: false, reason: `${result.code}: ${result.reason}` };
  const label = `Terapkan ${changeSet.decisions.length} harga katalog`;
  const revAt = revisionBlockStore.get().at;
  const mulAt = multiBlockStore.get().at;
  if (!mutate(label, () => result.project)) {
    const rev = revisionBlockStore.get();
    const mul = multiBlockStore.get();
    const reason = mul.at > mulAt ? mul.reason : rev.at > revAt ? rev.reason : null;
    return { ok: false, reason: reason ?? "Perubahan harga tidak diterapkan" };
  }
  return { ok: true };
}

const blockEnd = (items: WorkItem[], i: number) => {
  let j = i + 1;
  while (j < items.length && items[j].level > items[i].level) j++;
  return j;
};

export function addRow(kind: "bab" | "sub" | "item", refId: string | null, initItem?: Partial<WorkItem>): string | null {
  const p = getProject();
  if (!p) return null;
  const items = p.items;
  const idx = refId ? items.findIndex((i) => i.id === refId) : -1;
  const ref = idx >= 0 ? items[idx] : null;
  let at = items.length;
  let level = 0;
  if (kind === "bab") {
    if (ref) {
      let i = idx;
      while (i > 0 && items[i].level > 0) i--;
      at = blockEnd(items, i);
    }
  } else if (ref) {
    if (ref.type === "group") {
      at = blockEnd(items, idx);
      level = ref.level + 1;
    } else {
      at = idx + 1;
      level = ref.level;
    }
  }
  const id = newItemId();
  const it: WorkItem =
    kind === "item"
      ? { id, level, type: "item", name: "", unit: "", qty: 0, ...initItem }
      : { id, level, type: "group", name: kind === "bab" ? "PEKERJAAN BARU" : "Sub pekerjaan baru", ...initItem };
  const label = kind === "item" ? "Tambah pekerjaan" : kind === "bab" ? "Tambah bab" : "Tambah sub bab";
  mutate(label, (pp) => ({ ...pp, items: [...items.slice(0, at), it, ...items.slice(at)] }), id);
  return id;
}

export function addRowsAfter(refId: string | null, list: Partial<WorkItem>[]) {
  const p = getProject();
  if (!p || !list.length) return;
  const items = p.items;
  const idx = refId ? items.findIndex((i) => i.id === refId) : -1;
  const ref = idx >= 0 ? items[idx] : null;
  const at = ref ? (ref.type === "group" ? blockEnd(items, idx) : idx + 1) : items.length;
  const level = ref ? (ref.type === "group" ? ref.level + 1 : ref.level) : 0;
  const news: WorkItem[] = list.map((l) => ({ id: newItemId(), level, type: "item", name: "", unit: "", qty: 0, ...l }));
  mutate(`Tempel ${news.length} baris`, (pp) => ({ ...pp, items: [...items.slice(0, at), ...news, ...items.slice(at)] }));
}

/** Menghapus banyak baris sebagai SATU transaksi (kelompok beserta anaknya). Mengembalikan id baris pengganti seleksi. */
export function deleteRows(ids: string[]): string | null {
  const p = getProject();
  if (!p || !ids.length) return null;
  const set = new Set(ids);
  const items = p.items;
  const blocks: { start: number; end: number }[] = [];
  let i = 0;
  while (i < items.length) {
    if (set.has(items[i].id)) {
      const end = items[i].type === "group" ? blockEnd(items, i) : i + 1;
      blocks.push({ start: i, end });
      i = end;
    } else i++;
  }
  if (!blocks.length) return null;
  const removed = blocks.reduce((s2, b) => s2 + (b.end - b.start), 0);
  const lastEnd = Math.max(...blocks.map((b) => b.end));
  const next = items[lastEnd]?.id ?? items[blocks[0].start - 1]?.id ?? null;
  const out: WorkItem[] = [];
  let cursor = 0;
  for (const { start, end } of blocks) {
    for (let k = cursor; k < start; k++) out.push(items[k]);
    cursor = end;
  }
  for (let k = cursor; k < items.length; k++) out.push(items[k]);
  mutate(`Hapus ${removed} baris`, (pp) => ({ ...pp, items: out }));
  return next;
}

/** Menghapus baris (beserta isi kelompok). Mengembalikan id baris pengganti seleksi. */
export function deleteRow(id: string): string | null {
  const p = getProject();
  if (!p) return null;
  const i = p.items.findIndex((x) => x.id === id);
  if (i < 0) return null;
  const j = p.items[i].type === "group" ? blockEnd(p.items, i) : i + 1;
  const next = p.items[j]?.id ?? p.items[i - 1]?.id ?? null;
  const n = j - i;
  mutate(n > 1 ? `Hapus kelompok (${n} baris)` : "Hapus baris", (pp) => ({ ...pp, items: [...pp.items.slice(0, i), ...pp.items.slice(j)] }));
  return next;
}

export function moveRow(id: string, dir: -1 | 1): boolean {
  const p = getProject();
  if (!p) return false;
  const items = p.items;
  const i = items.findIndex((x) => x.id === id);
  if (i < 0) return false;
  const lvl = items[i].level;
  const j = items[i].type === "group" ? blockEnd(items, i) : i + 1;
  let out: WorkItem[];
  if (dir < 0) {
    let k = i - 1;
    while (k >= 0 && items[k].level > lvl) k--;
    if (k < 0 || items[k].level < lvl) return false;
    out = [...items.slice(0, k), ...items.slice(i, j), ...items.slice(k, i), ...items.slice(j)];
  } else {
    if (j >= items.length || items[j].level !== lvl) return false;
    const e = items[j].type === "group" ? blockEnd(items, j) : j + 1;
    out = [...items.slice(0, i), ...items.slice(j, e), ...items.slice(i, j), ...items.slice(e)];
  }
  mutate(dir < 0 ? "Pindah baris ke atas" : "Pindah baris ke bawah", (pp) => ({ ...pp, items: out }), id);
  return true;
}

export function indentRow(id: string, d: -1 | 1): boolean {
  const p = getProject();
  if (!p) return false;
  const items = p.items;
  const i = items.findIndex((x) => x.id === id);
  if (i < 0) return false;
  const nl = items[i].level + d;
  if (nl < 0) return false;
  if (nl > 0) {
    let k = i - 1;
    while (k >= 0 && items[k].level >= nl) k--;
    if (k < 0 || items[k].type !== "group" || items[k].level !== nl - 1) return false;
  }
  const j = items[i].type === "group" ? blockEnd(items, i) : i + 1;
  mutate(d > 0 ? "Turunkan tingkat" : "Naikkan tingkat", (pp) => ({ ...pp, items: pp.items.map((it, x) => (x >= i && x < j ? { ...it, level: it.level + d } : it)) }), id);
  return true;
}

/**
 * Tandai baris volume sebagai MANUAL: buang penanda `src: "bim"`.
 * Baris yang disentuh manual tidak lagi murni hasil model, sehingga
 * `isProtectedVolume`/`planBimSync` (adapters/bim) melindunginya dari
 * sinkronisasi BIM berikutnya. Kunci `src` dihilangkan (bukan di-undefined-kan)
 * agar hilang juga setelah serialisasi/reload.
 */
export function manualVolRow(r: VolRow): VolRow {
  const { src: _drop, ...rest } = r;
  void _drop;
  return rest;
}

const volParamsDiffer = (a: VolRow, b: VolRow) =>
  a.ket !== b.ket || a.kind !== b.kind || a.n !== b.n || a.p !== b.p || a.l !== b.l || a.l2 !== b.l2 || a.t !== b.t || a.k !== b.k ||
  a.unit !== b.unit || a.dec !== b.dec || a.tpl !== b.tpl || JSON.stringify(a.ref ?? null) !== JSON.stringify(b.ref ?? null) || JSON.stringify(a.expr ?? null) !== JSON.stringify(b.expr ?? null);

/**
 * Jalur resmi edit volume MANUAL (panel Rincian Volume, kalkulator, tambah baris).
 * Sinkronisasi BIM tidak melewati fungsi ini — bimCenter menulis langsung via
 * `mutate` + `volRowsFor` (src "bim" tetap murni di sana).
 * Penjaga di sini: baris `src: "bim"` yang parameternya diubah, atau baris BIM
 * yang dihapus dari susunan, otomatis menjadi manual (src dibuang) sehingga
 * tidak tertimpa refresh/sinkron BIM. Baris BIM yang tidak berubah dipertahankan.
 */
export function setVolRows(itemId: string, rows: VolRow[], label: string) {
  const cur = getProject()?.items.find((it) => it.id === itemId)?.vol ?? [];
  const curById = new Map(cur.map((r) => [r.id, r]));
  const keptIds = new Set(rows.map((r) => r.id));
  const removedBimRow = cur.some((r) => r.src === "bim" && !keptIds.has(r.id));
  const guarded = rows.map((r) => {
    const old = curById.get(r.id);
    const edited = !!old && old.src === "bim" && volParamsDiffer(old, r);
    return edited || (removedBimRow && r.src === "bim") ? manualVolRow(r) : r;
  });
  updateItem(itemId, { vol: guarded }, label);
}
export function setNote(itemId: string, text: string) {
  mutate("Simpan catatan", (p) => ({ ...p, notes: { ...p.notes, [itemId]: text } }), itemId);
}
/** Progres panel lama kini menulis ke register opname pada minggu laporan (p.info.minggu secara default).
 *  Entri terappend terakhir sehingga menang atas opname minggu yang sama; p.prog lama tidak ditulis balik
 *  agar tetap menjadi fallback tampilan minggu-minggu sebelum entri tersebut. */
export function setProgress(id: string, v: number, week?: number) {
  mutate("Ubah progres aktivitas", (p) => withProgressAt(p, id, v, week, "Diubah dari panel progres", `OP-${uid("").toUpperCase()}`), id);
}
export function setInfo(patch: Partial<ProjectInfo>) {
  mutate("Ubah informasi proyek", (p) => ({ ...p, info: { ...p.info, ...patch } }));
}

/**
 * P1: metadata teknis satu pekerjaan pada sheet aktif. Satu transaksi undo lewat
 * mutate (gerbang kunci/revisi termin tetap berlaku). Medan yang dikosongkan dihapus.
 */
export function setItemMeta(itemId: string, patch: Partial<ItemMeta>, label = "Ubah metadata pekerjaan"): boolean {
  const p = getProject();
  const it = p?.items.find((x) => x.id === itemId);
  if (!p || !it) return false;
  const next = cleanItemMeta({ ...it.meta, ...patch });
  return mutate(label, (pp) => ({ ...pp, items: pp.items.map((x) => (x.id === itemId ? withItemMeta(x, next) : x)) }), itemId);
}

/** P1: pengaturan rincian volume sheet aktif (satu transaksi undo). */
export function setVolumeSettings(patch: Partial<VolumeSettings>, label = "Ubah pengaturan volume"): boolean {
  return mutate(label, (p) => {
    const next = cleanVolumeSettings({ ...p.volume, ...patch });
    const { volume: _v, ...rest } = p;
    void _v;
    return Object.keys(next).length ? { ...rest, volume: next } : rest;
  });
}

/** P1/P5: mengganti daftar templat volume sheet aktif (satu transaksi undo). */
export function setVolumeTemplates(list: VolumeTemplate[], label = "Ubah templat volume"): boolean {
  return mutate(label, (p) => {
    const { volumeTemplates: _t, ...rest } = p;
    void _t;
    return list.length ? { ...rest, volumeTemplates: list } : rest;
  });
}

/**
 * P1/P2: upsert satu tabel volume pada pekerjaan (satu transaksi undo).
 * Bentuk divalidasi dulu; tabel rusak ditolak tanpa menyentuh proyek.
 */
export function setVolumeTable(itemId: string, table: VolumeTable, label = "Ubah tabel volume"): boolean {
  const cur = getProject();
  if (!cur?.items.some((x) => x.id === itemId)) return false;
  const norm = normalizeVolumeTable(table);
  if (typeof norm === "string") return rejectVolume(`Tabel volume ditolak: ${norm}`);
  // Satu transaksi: bentuk dinormalisasi lalu nilai/status sel disinkronkan dari
  // masukan terbaru, sehingga cache rumus tidak tertinggal dari parameternya.
  // Penulisan yang tidak mengubah masukan semantik (susunan tampilan/lebar/
  // sembunyi) tidak perlu evaluasi ulang: cache lama tidak boleh diubah hanya
  // karena tata letak. Perbandingan memakai sidik semantik PENUH, bukan hanya
  // susunan kolom+baris: perubahan paramId/nama/tipe/satuan/presisi/pilihan/
  // referensi kolom juga mengubah arti rumus walau tidak ada baris yang diedit.
  const old = cur.items.find((x) => x.id === itemId)?.volTables?.find((t) => t.id === norm.id);
  const semanticsUnchanged = old !== undefined && tableSemanticKey(old) === tableSemanticKey(norm);
  const synced = semanticsUnchanged ? norm : syncTableCache(norm);
  return mutate(label, (p) => ({
    ...p,
    items: p.items.map((it) => {
      if (it.id !== itemId) return it;
      const tables = [...(it.volTables ?? [])];
      const i = tables.findIndex((t) => t.id === synced.id);
      if (i >= 0) tables[i] = synced;
      else tables.push(synced);
      return { ...it, volTables: tables, activeVolTableId: it.activeVolTableId ?? synced.id };
    }),
  }), itemId);
}

/** P1: memilih SATU tabel aktif (null = tidak ada; banyak tabel tidak pernah dijumlahkan bersamaan). */
export function setActiveVolumeTable(itemId: string, tableId: string | null, label = "Pilih tabel volume aktif"): boolean {
  const p = getProject();
  const it = p?.items.find((x) => x.id === itemId);
  if (!p || !it) return false;
  if (tableId !== null && !(it.volTables ?? []).some((t) => t.id === tableId)) return rejectVolume(`Tabel "${tableId}" tidak ada pada pekerjaan`);
  return mutate(label, (pp) => ({
    ...pp,
    items: pp.items.map((x) => {
      if (x.id !== itemId) return x;
      const { activeVolTableId: _a, ...rest } = x;
      void _a;
      return tableId === null ? rest : { ...rest, activeVolTableId: tableId };
    }),
  }), itemId);
}

/** P1/P2: menulis satu sel (satu transaksi undo); sel kosong dihapus dari baris. */
export function setVolumeCell(itemId: string, tableId: string, rowId: string, columnId: string, cell: VolumeCell, label = "Ubah sel volume"): boolean {
  const p = getProject();
  const it = p?.items.find((x) => x.id === itemId);
  const t = it?.volTables?.find((x) => x.id === tableId);
  const col = t?.columns.find((c) => c.id === columnId);
  const row = t?.rows.find((r) => r.id === rowId);
  if (!p || !it || !t || !col || !row) return rejectVolume("Tabel/kolom/baris sel tidak ditemukan");
  const norm = normalizeVolumeCell(cell, col);
  if (typeof norm === "string") return rejectVolume(`Sel ditolak: ${norm}`);
  return mutate(label, (pp) => ({
    ...pp,
    items: pp.items.map((x) => {
      if (x.id !== itemId) return x;
      return {
        ...x,
        volTables: (x.volTables ?? []).map((tt) => {
          if (tt.id !== tableId) return tt;
          const rows = tt.rows.map((r) => {
            if (r.id !== rowId) return r;
            const cells = { ...r.cells };
            if (Object.keys(norm).length) cells[columnId] = norm;
            else delete cells[columnId];
            return { ...r, cells };
          });
          // Satu transaksi: sel yang diubah dan seluruh sel turunannya dinilai ulang
          // dari masukan terbaru (bukan cache lama), tanpa mengubah rumus aslinya.
          return syncTableCache({ ...tt, rows });
        }),
      };
    }),
  }), itemId);
}

export interface BenchResult {
  items: number;
  buildMs: number;
  firstComputeMs: number;
  recomputeMs: number;
  sizeKB: number;
}
/** Proyek sintetis untuk pengujian performa (tidak disimpan ke localStorage sebelum diminta). */
export function makeBenchProject(nItems: number): Project {
  let seq = 0;
  const id = () => `B${String(++seq).padStart(6, "0")}`;
  const seed = (i: number) => Math.abs(Math.sin(i * 127.1 + 311.7) * 43758.5453) % 1;
  const items: WorkItem[] = [];
  const perBab = 250;
  let made = 0;
  const babs = Math.ceil(nItems / perBab);
  for (let b = 0; b < babs && made < nItems; b++) {
    items.push({ id: id(), level: 0, type: "group", name: `PEKERJAAN UJI ${String(b + 1).padStart(3, "0")}` });
    for (let i = 0; i < perBab && made < nItems; i++, made++) {
      items.push({
        id: id(),
        level: 1,
        type: "item",
        name: `Pekerjaan uji ${made + 1} — pekerjaan struktur gedung contoh ${String(made % 97)}`,
        unit: ["m³", "m²", "kg", "m'"][made % 4],
        qty: Math.round((0.5 + seed(made) * 30) * 4) / 4,
        price: Math.round(120000 * (0.5 + seed(made + 7) * 20)),
      });
    }
  }
  return {
    id: `P-BENCH${Date.now().toString(36).toUpperCase()}`,
    info: { ...defaultInfo(`BENCH ${nItems} pekerjaan`, "Sintetis"), schema: SCHEMA },
    items,
    notes: {},
    sched: {},
    prog: {},
    act: {},
    hasModel: false,
  };
}

/** Menjadikan proyek uji skala besar aktif (dipakai benchmark & TES 10). Tidak otomatis dipersist lama. */
export function loadBenchProject(nItems: number): string {
  const p = makeBenchProject(nItems);
  const s = projectStore.get();
  projectStore.set({
    projects: { ...s.projects, BENCH: p },
    order: ["BENCH", ...s.order.filter((x) => x !== "BENCH" && !x.startsWith("BENCH-"))].map((x) => x),
    activeId: "BENCH",
    dirty: { ...s.dirty, BENCH: 0 },
    savedAt: { ...s.savedAt, BENCH: Date.now() },
    log: s.log,
    undo: [],
    redo: [],
  });
  return p.id;
}
export function runBench(nItems: number): BenchResult {
  const t0 = performance.now();
  const p = makeBenchProject(nItems);
  const sizeKB = Math.round(JSON.stringify(p).length / 1024);
  const t1 = performance.now();
  compute(p); // compute pertama — sekaligus mengisi cache WeakMap
  const t2 = performance.now();
  const c2 = compute(JSON.parse(JSON.stringify(p)) as Project); // objek baru → paksa hitung ulang, bukan cache
  const t3 = performance.now();
  void c2;
  return { items: p.items.length, buildMs: Math.round(t1 - t0), firstComputeMs: Math.round(t2 - t1), recomputeMs: Math.round(t3 - t2), sizeKB };
}

/** String persis seperti yang ditulis store (pick tanpa undo/redo). Harus selalu sinkron dengan pick di createStore di atas. */
function projectPayloadString(s: ProjState = projectStore.get()): string {
  const { undo: _u, redo: _r, ...rest } = s;
  void _u;
  void _r;
  return JSON.stringify(rest);
}

/** Verifikasi penuh: isi localStorage dibaca kembali dan cocok dengan state saat ini. */
export function verifyProjectPersisted(): boolean {
  try {
    const raw = localStorage.getItem(PROJECT_KEY);
    if (raw === null) return false;
    if (raw === projectPayloadString()) return true;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const s = projectStore.get();
    return (
      parsed.activeId === s.activeId &&
      JSON.stringify(parsed.projects) === JSON.stringify(s.projects) &&
      JSON.stringify(parsed.order) === JSON.stringify(s.order)
    );
  } catch {
    return false;
  }
}

/** Flush sinkron lalu verifikasi baca-balik; true hanya bila status store "ok" DAN isi cocok. */
function flushProjectVerified(): boolean {
  projectStore.flush();
  return projectStore.persistState().status === "ok" && verifyProjectPersisted();
}

/** Varian di bawah kunci lintas-tab untuk jalur asinkron (impor/pemulihan). */
async function flushProjectVerifiedLocked(): Promise<boolean> {
  await projectStore.flushLocked();
  return projectStore.persistState().status === "ok" && verifyProjectPersisted();
}

/**
 * A12: peringatan eksplisit saat data volume membuat berkas ditulis skema 8.
 * Aplikasi O/lama menolak skema 8 secara eksplisit; itu perlindungan data, bukan
 * kompatibilitas dua arah. Tidak ada konversi yang membuang data.
 */
function schemaLegacyNote(p: Project): string {
  if (!hasVolumeData(p)) return "";
  return ` Catatan: data volume disimpan dengan skema ${VOLUME_SCHEMA}; aplikasi versi lama (O/R17) akan menolaknya secara eksplisit, bukan membuang data.`;
}

/**
 * Menyimpan proyek aktif sekarang juga. Terlebih dahulu penanda dirty/savedAt
 * dipasang pada state yang ditulis, lalu flush diverifikasi penuh (status store
 * "ok" + isi terbaca cocok). Bila gagal, penanda dikembalikan seperti semula
 * sehingga tidak ada klaim tersimpan sebelum terverifikasi.
 */
export function saveProjectNow(): { ok: boolean; message: string } {
  const s0 = projectStore.get();
  if (!s0.activeId) return { ok: false, message: "Tidak ada proyek aktif" };
  const id = s0.activeId;
  const note = schemaLegacyNote(s0.projects[id]);
  const prevDirty = s0.dirty[id] ?? 0;
  const prevSavedAt = s0.savedAt[id];
  projectStore.set({ dirty: { ...s0.dirty, [id]: 0 }, savedAt: { ...s0.savedAt, [id]: Date.now() } });
  if (flushProjectVerified()) return { ok: true, message: `Proyek tersimpan dan terverifikasi di browser.${note}` };
  const persist = projectStore.persistState();
  const err = persist.error;
  const cur = projectStore.get();
  const savedAt = { ...cur.savedAt };
  if (prevSavedAt === undefined) delete savedAt[id];
  else savedAt[id] = prevSavedAt;
  projectStore.set({ dirty: { ...cur.dirty, [id]: prevDirty }, savedAt });
  projectStore.flush();
  const prefix = persist.conflict ? "Konflik simpan" : "Penyimpanan gagal terverifikasi";
  return { ok: false, message: `${prefix}${err ? `: ${err}` : ""} — perubahan belum ditandai tersimpan` };
}

/**
 * Seperti saveProjectNow, tetapi transaksi tulis dijalankan di bawah kunci
 * lintas-tab (Web Locks bila tersedia) sehingga banding-lalu-tulis atomik
 * terhadap tab lain. Inilah jalur Ctrl+S yang aman untuk tab simultan.
 */
export async function saveProjectNowLocked(): Promise<{ ok: boolean; message: string }> {
  const s0 = projectStore.get();
  if (!s0.activeId) return { ok: false, message: "Tidak ada proyek aktif" };
  const id = s0.activeId;
  const note = schemaLegacyNote(s0.projects[id]);
  const prevDirty = s0.dirty[id] ?? 0;
  const prevSavedAt = s0.savedAt[id];
  projectStore.set({ dirty: { ...s0.dirty, [id]: 0 }, savedAt: { ...s0.savedAt, [id]: Date.now() } });
  await projectStore.flushLocked();
  const persist = projectStore.persistState();
  if (persist.status === "ok" && verifyProjectPersisted()) return { ok: true, message: `Proyek tersimpan dan terverifikasi di browser.${note}` };
  const cur = projectStore.get();
  const savedAt = { ...cur.savedAt };
  if (prevSavedAt === undefined) delete savedAt[id];
  else savedAt[id] = prevSavedAt;
  projectStore.set({ dirty: { ...cur.dirty, [id]: prevDirty }, savedAt });
  const prefix = persist.conflict ? "Konflik simpan" : "Penyimpanan gagal terverifikasi";
  return { ok: false, message: `${prefix}${persist.error ? `: ${persist.error}` : ""} — perubahan belum ditandai tersimpan` };
}

// ---------- pemulihan konflik penyimpanan (P0-04) ----------
// Semua opsi eksplisit: tidak ada penimpaan atau pembuangan diam-diam.
export const projectPersistConflict = (): PersistConflict | null => projectStore.persistState().conflict ?? null;
export const reloadProjectLatest = (): PersistActionResult => projectStore.reloadLatest();
export const saveProjectConflictCopy = (): PersistCopyResult => projectStore.saveConflictCopy();
export const reviewProjectConflict = (): PersistReview | null => projectStore.reviewConflict();
export const reconcileProjectConflict = (): PersistActionResult => projectStore.reconcileConflict();
export const overwriteProjectWithLocal = (): PersistActionResult => projectStore.overwriteWithLocal();
export const projectDrafts = (): PersistDraft[] => projectStore.drafts();
export const recoverProjectDraft = (key: string): PersistActionResult => projectStore.recoverDraft(key);

// ---------- Ekspor / impor berkas proyek simulasi ----------
export interface ImportResult {
  ok: boolean;
  message: string;
  projectId?: string;
  warnings?: string[];
  cancelled?: boolean;
  path?: string;
}

export function defaultProjectFileName(p: Project): string {
  return `${p.info.name.replace(/[^\w\- ]+/g, "").trim() || "Proyek"}.trnext.json`;
}

export function serializeProjectPayload(p: Project): string {
  // Skema 7 khusus multi dan skema 8 khusus data P: aplikasi lama menolak berkas
  // yang lebih baru alih-alih membuang sheet/metadata diam-diam. Proyek tanpa data P
  // tetap 6 (tunggal) atau 7 (multi) seperti sebelumnya.
  const base = p.multiRab ? MULTI_SCHEMA : SCHEMA;
  const schema = hasVolumeData(p) ? VOLUME_SCHEMA : base;
  const payload = {
    app: "Titik Rancang Estimator NEXT",
    schema,
    exportedAt: new Date().toISOString(),
    generator: "NEXT R2",
    note: `Format proyek NEXT JSON (skema ${schema})`,
    project: { ...p, info: { ...p.info, schema } },
  };
  return JSON.stringify(payload, null, 1);
}

export function exportProjectFile(): boolean {
  const p = getProject();
  if (!p) return false;
  let url = "";
  try {
    const blob = new Blob([serializeProjectPayload(p)], { type: "application/json" });
    if (blob.size === 0) return false;
    url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = defaultProjectFileName(p);
    document.body.appendChild(a);
    try {
      a.click();
    } finally {
      a.remove();
    }
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    // Browser tidak memberi konfirmasi unduhan selesai; true berarti berkas
    // berhasil dibuat dan diserahkan ke browser tanpa error.
    return true;
  } catch {
    if (url) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        /* abaikan */
      }
    }
    return false;
  }
}

export interface DesktopSaveResult {
  status: "ok" | "cancelled" | "failed" | "busy" | "unavailable";
  message: string;
  path?: string;
  sha256?: string;
  rev?: number;
}

let inFlightSave = false;

/**
 * Menyimpan proyek aktif secara atomik ke berkas `.trnext.json` di disk (khusus shell Tauri).
 * Menjaga A17/A18/A19:
 * - satu penulisan dalam satu waktu (cegah balapan klik ganda / Enter+Ctrl+S),
 * - batal dialog dikembalikan sebagai "cancelled" (bukan gagal), tidak ada berkas ditulis,
 * - penanda dirty hanya di-nol-kan setelah hash baca-balik terverifikasi cocok,
 * - bila ada mutasi baru saat penulisan sedang berlangsung, selisih dirty tetap dipertahankan.
 */
export async function saveProjectDesktop(opts?: { saveAs?: boolean; explicitPath?: string }): Promise<DesktopSaveResult> {
  if (!isDesktop()) return { status: "unavailable", message: "Mode desktop tidak aktif" };
  if (inFlightSave) return { status: "busy", message: "Penyimpanan sebelumnya masih berjalan — tunggu selesai" };
  const s0 = projectStore.get();
  const p0 = getProject();
  if (!s0.activeId || !p0) return { status: "failed", message: "Tidak ada proyek aktif" };
  const id = s0.activeId;
  const existingPath = s0.filePaths?.[id];
  const prevEntry = desktopSaveStore.get().byId[id];

  inFlightSave = true;
  try {
    let targetPath = opts?.explicitPath;
    if (!targetPath) {
      if (opts?.saveAs || !existingPath) {
        const picked = await pickProjectFile("save", defaultProjectFileName(p0));
        if (picked.status === "cancelled") {
          setDesktopSave(id, { ...prevEntry, status: "cancelled", path: existingPath ?? prevEntry?.path, error: undefined });
          return { status: "cancelled", message: "Penyimpanan dibatalkan — tidak ada berkas yang diubah" };
        }
        if (picked.status !== "ok") {
          setDesktopSave(id, { ...prevEntry, status: "failed", path: existingPath ?? prevEntry?.path, error: picked.message });
          const extra = isAccessDeniedError(picked.message)
            ? " Akses tulis ke lokasi berkas ditolak sistem (izin tidak diubah aplikasi) — coba lokasi lain lewat Simpan Sebagai."
            : "";
          return { status: "failed", message: `${picked.message}${extra} Perubahan tetap ada sebagai draf dan tidak dihapus.` };
        }
        targetPath = picked.path;
      } else {
        targetPath = existingPath;
      }
    }

    // Ambil snapshot terbaru tepat sebelum serialisasi.
    const snap = projectStore.get();
    const proj = snap.projects[id];
    if (!proj) return { status: "failed", message: "Proyek tidak lagi ditemukan" };
    const snapDirty = snap.dirty[id] ?? 0;
    const content = serializeProjectPayload(proj);
    setDesktopSave(id, { ...prevEntry, status: "saving", path: targetPath, error: undefined });

    const res = await writeProjectFileAtomic(targetPath, content);
    if (res.status !== "ok") {
      setDesktopSave(id, { ...prevEntry, status: "failed", path: targetPath, error: res.message });
      const denied = isAccessDeniedError(res.message);
      const extra = denied
        ? " Akses tulis ke lokasi berkas ini ditolak sistem (izin tidak diubah aplikasi) — gunakan Simpan Sebagai ke folder yang dapat ditulis."
        : "";
      return {
        status: "failed",
        message: `${res.message}${extra} Perubahan tetap ada sebagai draf dan tidak dihapus.`,
        path: targetPath,
      };
    }

    // Verifikasi berhasil — perbarui filePaths, savedAt, dan dirty (hanya buang delta yang sudah tertulis).
    const cur = projectStore.get();
    const curDirty = cur.dirty[id] ?? 0;
    const remainingDirty = Math.max(0, curDirty - snapDirty);
    const rev = (prevEntry?.rev ?? 0) + 1;
    projectStore.set({
      filePaths: { ...(cur.filePaths ?? {}), [id]: res.path },
      savedAt: { ...cur.savedAt, [id]: res.savedAtMs },
      dirty: { ...cur.dirty, [id]: remainingDirty },
    });
    projectStore.flush();
    setDesktopSave(id, { status: "ok", path: res.path, at: res.savedAtMs, rev, sha256: res.sha256, error: undefined });
    return {
      status: "ok",
      message: `Tersimpan & terverifikasi ke ${baseName(res.path)} (revisi #${rev}).${schemaLegacyNote(proj)}`,
      path: res.path,
      sha256: res.sha256,
      rev,
    };
  } finally {
    inFlightSave = false;
  }
}

const VALID_KINDS = new Set(["n", "p", "pl", "plt", "trap", "keliling", "sisi2", "balok3", "faktor"]);
const num = (v: unknown, d = 0) => (typeof v === "number" && isFinite(v) ? v : d);
const str = (v: unknown) => (typeof v === "string" ? v : "");

// ---------- gerbang impor fix-3/R4: ukuran, koleksi, snapshot, trace, override ----------
// Lapis berkas: proyek terserialisasi <=64MiB dan SETIAP koleksi (array/objek-record,
// termasuk nested seperti vol/comps/rowIds) <=60.000. Pelanggaran = tolak string eksplisit
// SEBELUM proyek dibangun/ditulis pemanggil — tidak pernah .slice/potong diam-diam.
// Beda lapis: payload kalkulasi DTO (8MiB) ditegakkan validateNextComputeRequest/next_compute,
// bukan di sini; proyek sah 64MiB tetap boleh disimpan sebagai draf meski DTO-nya kelak ditolak.
function utf8ByteLength(s: string): number {
  let bytes = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const c2 = s.charCodeAt(i + 1);
      if (c2 >= 0xdc00 && c2 <= 0xdfff) { bytes += 4; i++; } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const DANGEROUS_IMPORT_KEYS = new Set(["__proto__", "constructor", "prototype"]);
function oversizedImportCollection(v: unknown, path: string): string | null {
  if (Array.isArray(v)) {
    if (v.length > IMPORT_MAX_COLLECTION_ENTRIES)
      return `${path}: ${v.length} entri melebihi batas ${IMPORT_MAX_COLLECTION_ENTRIES}`;
    for (let i = 0; i < v.length; i++) {
      const hit = oversizedImportCollection(v[i], `${path}[${i}]`);
      if (hit) return hit;
    }
    return null;
  }
  if (isRecord(v)) {
    const keys = Object.keys(v);
    if (keys.length > IMPORT_MAX_COLLECTION_ENTRIES)
      return `${path}: ${keys.length} kunci melebihi batas ${IMPORT_MAX_COLLECTION_ENTRIES}`;
    for (const k of keys) {
      if (DANGEROUS_IMPORT_KEYS.has(k)) return `${path}: kunci berbahaya "${k}" ditolak`;
      const hit = oversizedImportCollection(v[k], `${path}.${k}`);
      if (hit) return hit;
    }
  }
  return null;
}
const finiteAtLeast = (v: unknown, min: number): v is number =>
  typeof v === "number" && isFinite(v) && v >= min;

function parseImportedSnapshot(raw: unknown, customResources: Resource[] | undefined): SnapshotProyek | string | undefined {
  if (raw === undefined || raw === null) return undefined;
  const bad = (why: string) => `snapshotProyek rusak: ${why} — impor ditolak agar pin tidak hilang diam-diam`;
  if (!isRecord(raw)) return bad("bukan objek");
  const datasetId = str(raw.datasetId);
  const versiDatasetDipin = str(raw.versiDatasetDipin);
  const priceBookId = str(raw.priceBookId);
  const hashSnapshot = str(raw.hashSnapshot);
  if (!datasetId || !versiDatasetDipin || !priceBookId || !hashSnapshot) return bad("identitas dataset/edisi/buku pin atau hashSnapshot tidak lengkap");
  if (!finiteAtLeast(raw.faktorSaatPin, 0) || !(raw.faktorSaatPin > 0)) return bad("faktorSaatPin pin tidak sah");
  if (raw.schemaVersion !== undefined && typeof raw.schemaVersion !== "string") return bad("schemaVersion pin bukan teks");
  if (raw.dikunciPada !== undefined && typeof raw.dikunciPada !== "string") return bad("dikunciPada pin bukan teks");
  if (!Array.isArray(raw.hargaEfektif) || !raw.hargaEfektif.length) return bad("hargaEfektif kosong atau bukan daftar");
  const seen = new Set<string>();
  const entries: SnapshotProyek["hargaEfektif"] = [];
  for (let i = 0; i < raw.hargaEfektif.length; i++) {
    const e = raw.hargaEfektif[i] as unknown;
    if (!isRecord(e)) return bad(`entri ke-${i + 1} bukan objek`);
    const resourceId = str(e.resourceId);
    if (!resourceId) return bad(`entri ke-${i + 1} tanpa resourceId`);
    if (seen.has(resourceId)) return bad(`resourceId ganda "${resourceId}"`);
    seen.add(resourceId);
    const entryDataset = str(e.datasetId) || datasetId;
    const entryVersion = str(e.versiDataset) || versiDatasetDipin;
    if (entryDataset !== datasetId) return bad(`dataset entri "${resourceId}" berbeda dari snapshot`);
    if (entryVersion !== versiDatasetDipin) return bad(`edisi entri "${resourceId}" berbeda dari snapshot (${entryVersion} ≠ ${versiDatasetDipin})`);
    const satuan = str(e.satuan);
    if (!satuan) return bad(`satuan entri "${resourceId}" kosong`);
    if (!finiteAtLeast(e.hargaDasarSaatPin, 0)) return bad(`hargaDasarSaatPin "${resourceId}" tidak sah`);
    if (!finiteAtLeast(e.faktorSaatPin, 0) || !(e.faktorSaatPin > 0)) return bad(`faktorSaatPin entri "${resourceId}" tidak sah`);
    if (!finiteAtLeast(e.hargaEfektif, 0) || !(e.hargaEfektif > 0)) return bad(`hargaEfektif pin "${resourceId}" tidak sah`);
    if (e.statusVerifikasiSaatPin !== undefined && typeof e.statusVerifikasiSaatPin !== "string") return bad(`statusVerifikasiSaatPin "${resourceId}" bukan teks`);
    const knownUnit = customResources?.find((r) => r.id === resourceId)?.unit || RES_MAP.get(resourceId)?.unit;
    if (knownUnit && satuan !== knownUnit) return bad(`satuan pin "${resourceId}" (${satuan}) berbeda dari sumber daya (${knownUnit})`);
    entries.push({
      resourceId, datasetId: entryDataset, versiDataset: entryVersion, satuan,
      hargaDasarSaatPin: e.hargaDasarSaatPin, faktorSaatPin: e.faktorSaatPin,
      hargaEfektif: e.hargaEfektif,
      statusVerifikasiSaatPin: str(e.statusVerifikasiSaatPin) || "belum-diverifikasi",
    });
  }
  if (hashSnapshot.startsWith("catalog-pin:") && hashSnapshot !== `catalog-pin:${snapshotPinMarker(entries)}`)
    return bad("penanda pin domain tidak cocok dengan isi snapshot (snapshot diubah?)");
  return {
    datasetId, versiDatasetDipin, priceBookId,
    faktorSaatPin: raw.faktorSaatPin as number,
    schemaVersion: typeof raw.schemaVersion === "string" && raw.schemaVersion ? raw.schemaVersion : "1.0.0",
    hargaEfektif: entries,
    dikunciPada: str(raw.dikunciPada),
    hashSnapshot,
  };
}

function parseImportedPriceTraces(raw: unknown): PriceTrace[] | string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) return "priceTraces rusak: bukan daftar — impor ditolak";
  const out: PriceTrace[] = [];
  for (let i = 0; i < raw.length; i++) {
    const t = raw[i] as unknown;
    const bad = (why: string) => `priceTraces rusak pada entri ke-${i + 1}: ${why} — impor ditolak`;
    if (!isRecord(t)) return bad("bukan objek");
    if (typeof t.resourceId !== "string" || !t.resourceId) return bad("resourceId kosong");
    if (typeof t.catalogVersion !== "string") return bad("catalogVersion bukan teks");
    if (typeof t.unit !== "string") return bad("unit bukan teks");
    if (!(t.effectiveBefore === null || finiteAtLeast(t.effectiveBefore, 0))) return bad("effectiveBefore tidak sah");
    if (!finiteAtLeast(t.effectiveAfter, 0) || !(t.effectiveAfter > 0)) return bad("effectiveAfter tidak sah");
    if (t.origin !== "catalog" && t.origin !== "manual" && t.origin !== "pin") return bad("origin tidak dikenal");
    if (!(t.replacedOrigin === null || t.replacedOrigin === "manual" || t.replacedOrigin === "pin" || t.replacedOrigin === "catalog")) return bad("replacedOrigin tidak dikenal");
    if (typeof t.reason !== "string") return bad("reason bukan teks");
    if (typeof t.decidedAt !== "string") return bad("decidedAt bukan teks");
    if (!Array.isArray(t.rowIds) || !t.rowIds.every((x) => typeof x === "string")) return bad("rowIds harus daftar teks");
    if (t.observationId !== undefined && typeof t.observationId !== "string") return bad("observationId bukan teks");
    if (t.source !== undefined && typeof t.source !== "string") return bad("source bukan teks");
    // Jejak sumber aktual (opsional): divalidasi tipenya lalu dipertahankan apa adanya.
    for (const f of ["catalogResourceId", "sourceId", "sourceLocator", "sourceHash", "kelas", "period", "region", "edition", "verificationStatus"] as const) {
      if (t[f] !== undefined && typeof t[f] !== "string") return bad(`${f} bukan teks`);
    }
    if (t.taxIncluded !== undefined && t.taxIncluded !== null && typeof t.taxIncluded !== "boolean") return bad("taxIncluded harus boolean/null");
    if (t.shippingIncluded !== undefined && t.shippingIncluded !== null && typeof t.shippingIncluded !== "boolean") return bad("shippingIncluded harus boolean/null");
    out.push({
      resourceId: t.resourceId,
      ...(typeof t.catalogResourceId === "string" && t.catalogResourceId ? { catalogResourceId: t.catalogResourceId } : {}),
      ...(typeof t.observationId === "string" && t.observationId ? { observationId: t.observationId } : {}),
      ...(typeof t.source === "string" && t.source ? { source: t.source } : {}),
      ...(typeof t.sourceId === "string" && t.sourceId ? { sourceId: t.sourceId } : {}),
      ...(typeof t.sourceLocator === "string" && t.sourceLocator ? { sourceLocator: t.sourceLocator } : {}),
      ...(typeof t.sourceHash === "string" && t.sourceHash ? { sourceHash: t.sourceHash } : {}),
      ...(typeof t.kelas === "string" && t.kelas ? { kelas: t.kelas } : {}),
      ...(typeof t.period === "string" && t.period ? { period: t.period } : {}),
      ...(typeof t.region === "string" && t.region ? { region: t.region } : {}),
      ...(typeof t.edition === "string" && t.edition ? { edition: t.edition } : {}),
      ...(t.taxIncluded !== undefined ? { taxIncluded: t.taxIncluded as boolean | null } : {}),
      ...(t.shippingIncluded !== undefined ? { shippingIncluded: t.shippingIncluded as boolean | null } : {}),
      ...(typeof t.verificationStatus === "string" && t.verificationStatus ? { verificationStatus: t.verificationStatus } : {}),
      catalogVersion: t.catalogVersion, unit: t.unit,
      effectiveBefore: t.effectiveBefore, effectiveAfter: t.effectiveAfter,
      origin: t.origin, replacedOrigin: t.replacedOrigin,
      reason: t.reason, decidedAt: t.decidedAt, rowIds: [...t.rowIds],
    });
  }
  return out;
}

function parseImportedPriceOv(raw: unknown): Record<string, number> | string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!isRecord(raw)) return "priceOv rusak: bukan objek — impor ditolak";
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!k || !finiteAtLeast(v, 0) || !(v > 0)) return `priceOv rusak: harga manual "${k}" tidak sah — impor ditolak`;
    out[k] = v;
  }
  return out;
}

function parseImportedCustomResources(raw: unknown): Resource[] | string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) return "customResources rusak: bukan daftar — impor ditolak";
  const seen = new Set<string>();
  const out: Resource[] = [];
  for (let i = 0; i < raw.length; i++) {
    const r = raw[i] as unknown;
    if (!isRecord(r)) return `customResources rusak pada entri ke-${i + 1}: bukan objek — impor ditolak`;
    const id = str(r.id);
    if (!id) return `customResources rusak pada entri ke-${i + 1}: id kosong — impor ditolak`;
    if (seen.has(id)) return `customResources rusak: id ganda "${id}" — impor ditolak`;
    seen.add(id);
    if (r.kind !== "upah" && r.kind !== "bahan" && r.kind !== "alat") return `customResources rusak: jenis "${id}" tidak dikenal — impor ditolak`;
    if (!finiteAtLeast(r.price, 0)) return `customResources rusak: harga dasar "${id}" tidak sah — impor ditolak`;
    if (r.name !== undefined && typeof r.name !== "string") return `customResources rusak: nama "${id}" bukan teks — impor ditolak`;
    if (r.unit !== undefined && typeof r.unit !== "string") return `customResources rusak: satuan "${id}" bukan teks — impor ditolak`;
    if (r.source !== undefined && typeof r.source !== "string") return `customResources rusak: sumber "${id}" bukan teks — impor ditolak`;
    out.push({
      id, kind: r.kind, name: str(r.name), unit: str(r.unit), price: r.price,
      ...(typeof r.source === "string" && r.source ? { source: r.source } : {}),
      ...readResourceExtras(r),
    });
  }
  return out;
}

function parseImportedCustomAhsp(raw: unknown): Ahsp[] | string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) return "customAhsp rusak: bukan daftar — impor ditolak";
  const seen = new Set<string>();
  const out: Ahsp[] = [];
  for (let i = 0; i < raw.length; i++) {
    const a = raw[i] as unknown;
    if (!isRecord(a)) return `customAhsp rusak pada entri ke-${i + 1}: bukan objek — impor ditolak`;
    const code = str(a.code);
    if (!code) return `customAhsp rusak pada entri ke-${i + 1}: kode kosong — impor ditolak`;
    if (seen.has(code)) return `customAhsp rusak: kode ganda "${code}" — impor ditolak`;
    seen.add(code);
    if (a.name !== undefined && typeof a.name !== "string") return `customAhsp rusak: nama "${code}" bukan teks — impor ditolak`;
    if (a.unit !== undefined && typeof a.unit !== "string") return `customAhsp rusak: satuan "${code}" bukan teks — impor ditolak`;
    if (!Array.isArray(a.comps)) return `customAhsp rusak: komponen "${code}" bukan daftar — impor ditolak`;
    const comps: [string, number][] = [];
    for (let j = 0; j < a.comps.length; j++) {
      const c = a.comps[j] as unknown;
      if (!Array.isArray(c) || c.length < 2 || typeof c[0] !== "string" || !c[0] || !finiteAtLeast(c[1], 0))
        return `customAhsp rusak: komponen "${code}" ke-${j + 1} tidak sah — impor ditolak`;
      if (c.length > 2 && c[2] !== undefined && !finiteAtLeast(c[2], 0))
        return `customAhsp rusak: divisor komponen "${code}" ke-${j + 1} tidak sah — impor ditolak`;
      comps.push(c.length > 2 && c[2] !== undefined ? ([c[0], c[1], c[2]] as unknown as [string, number]) : [c[0], c[1]]);
    }
    if (a.overhead !== undefined && !finiteAtLeast(a.overhead, 0)) return `customAhsp rusak: tarif "${code}" tidak sah — impor ditolak`;
    if (a.roundComponents !== undefined && typeof a.roundComponents !== "boolean") return `customAhsp rusak: roundComponents "${code}" bukan boolean — impor ditolak`;
    out.push({
      code, name: str(a.name), unit: str(a.unit), comps,
      ...(a.overhead !== undefined ? { overhead: a.overhead as number } : {}),
      ...(a.roundComponents !== undefined ? { roundComponents: a.roundComponents as boolean } : {}),
      ...readAhspExtras(a),
    });
  }
  return out;
}

function parseImportedBbs(raw: unknown): BbsRow[] | string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) return "bbs rusak: bukan daftar — impor ditolak";
  const out: BbsRow[] = [];
  for (let i = 0; i < raw.length; i++) {
    const b = raw[i] as unknown;
    if (!isRecord(b)) return `bbs rusak pada baris ke-${i + 1}: bukan objek — impor ditolak`;
    if (typeof b.id !== "string" || !b.id || typeof b.itemId !== "string" || !b.itemId) return `bbs rusak pada baris ke-${i + 1}: id/itemId wajib teks — impor ditolak`;
    if (typeof b.mark !== "string" || typeof b.shape !== "string") return `bbs rusak pada baris ke-${i + 1}: mark/shape wajib teks — impor ditolak`;
    for (const k of ["diameter", "a", "b", "c", "hook", "lap", "qty"] as const) {
      if (!finiteAtLeast(b[k], 0)) return `bbs rusak pada baris ke-${i + 1}: nilai ${k} tidak sah — impor ditolak`;
    }
    out.push({
      id: b.id, itemId: b.itemId, mark: b.mark, diameter: b.diameter as number, shape: b.shape,
      a: b.a as number, b: b.b as number, c: b.c as number, hook: b.hook as number,
      lap: b.lap as number, qty: b.qty as number,
    });
  }
  return out;
}

function parseImportedHarian(raw: unknown): HarianNote[] | string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) return "harian rusak: bukan daftar — impor ditolak";
  const out: HarianNote[] = [];
  const ids = new Set<string>();
  for (let i = 0; i < raw.length; i++) {
    const n = raw[i] as unknown;
    if (!isRecord(n)) return `harian rusak pada baris ke-${i + 1}: bukan objek — impor ditolak`;
    const id = typeof n.id === "string" ? n.id.trim() : "";
    if (!id) return `harian rusak pada baris ke-${i + 1}: id wajib teks — impor ditolak`;
    if (ids.has(id)) return `harian rusak: id "${id}" ganda — impor ditolak`;
    ids.add(id);
    if (typeof n.tanggal !== "string" || !isIsoDate(n.tanggal))
      return `harian rusak pada baris ke-${i + 1} (${id}): tanggal tidak sah (YYYY-MM-DD nyata) — impor ditolak`;
    if (typeof n.catatan !== "string") return `harian rusak pada baris ke-${i + 1} (${id}): catatan wajib teks — impor ditolak`;
    for (const k of ["cuaca", "kendala"] as const)
      if (n[k] !== undefined && typeof n[k] !== "string") return `harian rusak pada baris ke-${i + 1} (${id}): ${k} bukan teks — impor ditolak`;
    for (const k of ["tenaga", "updatedAt"] as const)
      if (n[k] !== undefined && !finiteAtLeast(n[k], 0)) return `harian rusak pada baris ke-${i + 1} (${id}): ${k} tidak sah (angka ≥ 0) — impor ditolak`;
    out.push({
      id,
      tanggal: n.tanggal,
      catatan: n.catatan,
      ...(typeof n.cuaca === "string" ? { cuaca: n.cuaca } : {}),
      ...(typeof n.tenaga === "number" ? { tenaga: n.tenaga } : {}),
      ...(typeof n.kendala === "string" ? { kendala: n.kendala } : {}),
      ...(typeof n.updatedAt === "number" ? { updatedAt: n.updatedAt } : {}),
    });
  }
  return out;
}

/**
 * Versi skema dari amplop/proyek. Kontrak sama dengan validator Rust
 * (`n2storage::validate_json_envelope`): `null` diabaikan seperti `??`, kolom
 * yang hadir wajib bilangan bulat >= 0, dan versi di atas MAX_SCHEMA adalah
 * versi masa depan yang ditolak eksplisit.
 */
function readSchemaVersion(o: Record<string, unknown>, proj: Record<string, unknown>): { schema: number | undefined; error: string | null } {
  const raw = o.schema ?? proj.schema ?? o.schemaVersion;
  if (raw === undefined || raw === null) return { schema: undefined, error: null };
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0)
    return { schema: undefined, error: "Kolom versi skema proyek tidak valid" };
  if (raw > MAX_SCHEMA)
    return { schema: raw, error: `Versi skema proyek (${raw}) lebih baru dari yang didukung prototipe ini (${MAX_SCHEMA})` };
  return { schema: raw, error: null };
}

/** Mengurai satu payload proyek (root atau sheet). Tidak menangani multiRab. */
function parseProjectRecord(raw: unknown, forcedPid?: string): { project: Project; warnings: string[] } | string {
  // Ukuran terserialisasi diperiksa pada objek apa pun dulu (termasuk bukan-proyek),
  // agar berkas raksasa ditolak eksplisit, bukan diparse/diproses setengah.
  let serializedAtImport: string;
  try {
    const s = JSON.stringify(raw);
    if (typeof s !== "string") return "Berkas bukan objek JSON yang dikenali";
    serializedAtImport = s;
  } catch {
    return "Berkas proyek tidak dapat diserialisasi — tidak ada yang diimpor";
  }
  const importBytes = utf8ByteLength(serializedAtImport);
  if (importBytes > IMPORT_MAX_PROJECT_BYTES)
    return `Proyek melebihi batas ${IMPORT_MAX_PROJECT_BYTES} byte (64 MiB) — berisi ${importBytes} byte, tidak ada yang diimpor`;
  if (typeof raw !== "object" || raw === null) return "Berkas bukan objek JSON yang dikenali";
  const o = raw as Record<string, unknown>;
  const proj = (o.project ?? o) as Record<string, unknown>;
  if (!isRecord(proj)) return "Berkas tidak berisi proyek";
  const oversized = oversizedImportCollection(proj, "project");
  if (oversized) return `Koleksi melebihi batas ${IMPORT_MAX_COLLECTION_ENTRIES} entri: ${oversized} — tidak ada yang diimpor`;
  const schemaCheck = readSchemaVersion(o, proj);
  if (schemaCheck.error) return schemaCheck.error;
  if (!Array.isArray(proj.items)) return "Daftar pekerjaan (items) tidak ditemukan atau rusak";
  const warnings: string[] = [];
  const seen = new Map<string, number>();
  const items: WorkItem[] = [];
  for (const [i, rawIt] of proj.items.entries()) {
    if (typeof rawIt !== "object" || rawIt === null) {
      warnings.push(`Baris ${i + 1}: bukan objek — dilewati`);
      continue;
    }
    const it = rawIt as Record<string, unknown>;
    const type = it.type === "group" ? "group" : it.type === "item" ? "item" : null;
    if (!type) {
      warnings.push(`Baris ${i + 1}: jenis baris tidak dikenal — dilewati`);
      continue;
    }
    let id = str(it.id) || `IMP-${i}`;
    if (seen.has(id)) {
      const n = seen.get(id)! + 1;
      seen.set(id, n);
      const nidv = `${id}#${n}`;
      warnings.push(`Baris ${i + 1}: ID ganda "${id}" → diubah menjadi "${nidv}"`);
      id = nidv;
    } else seen.set(id, 1);
    const level = Math.max(0, Math.min(9, Math.round(num(it.level, 0))));
    if (num(it.level, 0) !== level) warnings.push(`Baris ${i + 1}: tingkat (level) tidak wajar → dikoreksi menjadi ${level}`);
    const out: WorkItem = { id, level, type, name: str(it.name) };
    if (type === "item") {
      Object.assign(out, readItemExtras(it));
      out.unit = str(it.unit);
      if (it.ahsp !== undefined && typeof it.ahsp !== "string") warnings.push(`Baris ${i + 1} (${id}): kode AHSP bukan teks — diabaikan`);
      else if (it.ahsp) out.ahsp = str(it.ahsp);
      if (it.price !== undefined && !finiteAtLeast(it.price, 0))
        return `Baris ${i + 1} (${id}): harga langsung tidak sah (negatif/bukan angka) — impor ditolak`;
      if (typeof it.price === "number") out.price = it.price;
      if (it.priceExpr !== undefined && typeof it.priceExpr !== "string") warnings.push(`Baris ${i + 1} (${id}): rumus harga bukan teks — diabaikan`);
      else if (typeof it.priceExpr === "string") out.priceExpr = it.priceExpr;
      if (it.qty !== undefined && !finiteAtLeast(it.qty, 0))
        return `Baris ${i + 1} (${id}): volume langsung tidak sah (negatif/bukan angka) — impor ditolak`;
      if (typeof it.qty === "number") out.qty = it.qty;
      if (it.qtyExpr !== undefined && typeof it.qtyExpr !== "string") warnings.push(`Baris ${i + 1} (${id}): rumus volume bukan teks — diabaikan`);
      else if (typeof it.qtyExpr === "string") out.qtyExpr = it.qtyExpr;
      if (typeof it.code === "string") out.code = it.code;
      else if (it.code !== undefined) warnings.push(`Baris ${i + 1} (${id}): kode pekerjaan bukan teks — diabaikan`);
      if (typeof it.loc === "string") out.loc = it.loc;
      else if (it.loc !== undefined) warnings.push(`Baris ${i + 1} (${id}): lokasi bukan teks — diabaikan`);
      if (typeof it.cat === "string") out.cat = it.cat;
      else if (it.cat !== undefined) warnings.push(`Baris ${i + 1} (${id}): kategori bukan teks — diabaikan`);
      // Sumber kanonis (K2 L91): token [NONPPN] pada source wajib bertahan pulih/impor.
      if (typeof it.source === "string") out.source = it.source;
      else if (it.source !== undefined) warnings.push(`Baris ${i + 1} (${id}): sumber bukan teks — diabaikan`);
      if (it.vol !== undefined && !Array.isArray(it.vol))
        return `Baris ${i + 1} (${id}): rincian volume bukan daftar — impor ditolak`;
      if (Array.isArray(it.vol)) {
        const volRows: VolRow[] = [];
        for (const [j, vr] of it.vol.entries()) {
          if (!isRecord(vr)) {
            warnings.push(`Baris ${i + 1} (${id}) rincian volume ke-${j + 1}: bukan objek — dilewati`);
            continue;
          }
          if (!VALID_KINDS.has(str(vr.kind))) {
            warnings.push(`Baris ${i + 1} (${id}) rincian volume ke-${j + 1}: jenis "${str(vr.kind)}" tidak sah — dilewati`);
            continue;
          }
          // n bertanda diperbolehkan: baris "Dikurangi …" sah memakai n negatif.
          // Yang ditolak hanya n bukan angka berhingga (tidak pernah diisi nol).
          if (typeof vr.n !== "number" || !isFinite(vr.n))
            return `Baris ${i + 1} (${id}) rincian volume ke-${j + 1}: nilai n bukan angka berhingga — impor ditolak`;
          if (vr.ket !== undefined && typeof vr.ket !== "string")
            warnings.push(`Baris ${i + 1} (${id}) rincian volume ke-${j + 1}: keterangan bukan teks — dikosongkan`);
          const row: VolRow = {
            id: typeof vr.id === "string" && vr.id ? vr.id : `${id}-v${Math.random().toString(36).slice(2, 7)}`,
            ket: str(vr.ket), kind: str(vr.kind) as VolKind, n: vr.n,
          };
          for (const k of ["p", "l", "l2", "t", "k"] as const) {
            const val = vr[k];
            if (val === undefined) continue;
            if (!finiteAtLeast(val, 0))
              return `Baris ${i + 1} (${id}) rincian volume ke-${j + 1}: parameter ${k} tidak sah (negatif/bukan angka) — impor ditolak`;
            row[k] = val;
          }
          if (vr.src === "bim") row.src = "bim";
          else if (vr.src !== undefined) warnings.push(`Baris ${i + 1} (${id}) rincian volume ke-${j + 1}: penanda src "${str(vr.src)}" diabaikan`);
          // P1: satuan dimensi, desimal tampilan, referensi stabil, jejak templat.
          if (vr.unit !== undefined) {
            if (vr.unit !== "mm" && vr.unit !== "cm" && vr.unit !== "m")
              return `Baris ${i + 1} (${id}) rincian volume ke-${j + 1}: satuan "${str(vr.unit)}" tidak dikenal (mm/cm/m) — impor ditolak`;
            row.unit = vr.unit;
          }
          if (vr.dec !== undefined) {
            if (!(typeof vr.dec === "number" && Number.isInteger(vr.dec) && vr.dec >= 0 && vr.dec <= 6))
              return `Baris ${i + 1} (${id}) rincian volume ke-${j + 1}: desimal ${String(vr.dec)} tidak sah (0–6) — impor ditolak`;
            row.dec = vr.dec;
          }
          if (vr.ref !== undefined) {
            const ref = normalizeVolRef(vr.ref);
            if (typeof ref === "string") return `Baris ${i + 1} (${id}) rincian volume ke-${j + 1}: ${ref} — impor ditolak`;
            row.ref = ref;
          }
          if (vr.tpl !== undefined) {
            if (typeof vr.tpl !== "string" || !vr.tpl.trim())
              return `Baris ${i + 1} (${id}) rincian volume ke-${j + 1}: kode templat tidak sah — impor ditolak`;
            row.tpl = vr.tpl;
          }
          Object.assign(row, readVolExpr(vr as Record<string, unknown>));
          volRows.push(row);
        }
        out.vol = volRows;
      }
      if (it.el && typeof it.el === "object") {
        const el = it.el as Record<string, unknown>;
        if (el.cat) out.el = { cat: str(el.cat), type: str(el.type) || undefined, level: str(el.level) || undefined };
        if (it.measure === "beton" || it.measure === "bekisting" || it.measure === "besi") out.measure = it.measure;
      }
    }
    // P1: metadata teknis berlaku untuk semua baris (bab/sub/item) agar dapat diwariskan.
    // Hadir-tapi-rusak ditolak utuh, bukan dibuang diam-diam.
    if (it.meta !== undefined) {
      const meta = normalizeItemMeta(it.meta);
      if (typeof meta === "string") return `Baris ${i + 1} (${id}): ${meta} — impor ditolak`;
      if (Object.keys(meta).length) out.meta = meta;
    }
    // P1: tabel fleksibel (bentuk lama dimigrasikan tanpa kehilangan data).
    if (it.volTables !== undefined) {
      const mig = migrateVolumeTables(it.volTables);
      if (typeof mig === "string") return `Baris ${i + 1} (${id}): tabel volume rusak: ${mig} — impor ditolak`;
      for (const w of mig.warnings) warnings.push(`Baris ${i + 1} (${id}): ${w}`);
      if (mig.tables.length) out.volTables = mig.tables;
    }
    if (it.activeVolTableId !== undefined) {
      if (typeof it.activeVolTableId !== "string" || !it.activeVolTableId.trim())
        return `Baris ${i + 1} (${id}): activeVolTableId tidak sah — impor ditolak`;
      out.activeVolTableId = it.activeVolTableId;
    }
    items.push(out);
  }
  const infoIn = (proj.info ?? {}) as Record<string, unknown>;
  // Koreksi info lama tetap dikoreksi (jalur N4 mencatat), tetapi tidak lagi diam-diam:
  // setiap nilai hadir yang tak sah menghasilkan peringatan eksplisit pada hasil impor.
  for (const k of ["overhead", "profit", "ppn"] as const) {
    const v = infoIn[k];
    if (v !== undefined && !(typeof v === "number" && isFinite(v) && v >= 0 && v <= 100))
      warnings.push(`Informasi proyek ${k} tidak sah (${String(v)}) — dikoreksi impor ke rentang 0–100`);
  }
  for (const k of ["tahun", "minggu", "luas"] as const) {
    const v = infoIn[k];
    if (v !== undefined && !finiteAtLeast(v, 0)) warnings.push(`Informasi proyek ${k} tidak sah (${String(v)}) — dikoreksi impor`);
  }
  if (infoIn.durasi !== undefined && !(typeof infoIn.durasi === "number" && isFinite(infoIn.durasi) && infoIn.durasi >= 1))
    warnings.push(`Informasi proyek durasi tidak sah (${String(infoIn.durasi)}) — dikoreksi impor`);
  if (infoIn.lantai !== undefined && !(typeof infoIn.lantai === "number" && isFinite(infoIn.lantai) && infoIn.lantai >= 1))
    warnings.push(`Informasi proyek lantai tidak sah (${String(infoIn.lantai)}) — dikoreksi impor`);
  if (infoIn.rounding !== undefined && !finiteAtLeast(infoIn.rounding, 0))
    warnings.push(`Informasi proyek rounding tidak sah (${String(infoIn.rounding)}) — diabaikan`);
  const info = defaultInfo(str(infoIn.name) || "Proyek Impor", str(infoIn.lokasi));
  const clampPct = (v: unknown, d: number) => Math.max(0, Math.min(100, num(v, d)));
  info.schema = SCHEMA;
  info.tahun = Math.round(num(infoIn.tahun, info.tahun));
  info.overhead = clampPct(infoIn.overhead, info.overhead);
  info.profit = clampPct(infoIn.profit, info.profit);
  info.ppn = clampPct(infoIn.ppn, info.ppn);
  info.durasi = Math.max(1, Math.round(num(infoIn.durasi, info.durasi)));
  info.minggu = Math.max(0, Math.round(num(infoIn.minggu, 0)));
  info.luas = Math.max(0, num(infoIn.luas, 0));
  info.lantai = Math.max(1, Math.round(num(infoIn.lantai, 1)));
  info.pemilik = str(infoIn.pemilik);
  info.sumberHarga = str(infoIn.sumberHarga) || info.sumberHarga;
  info.acuan = str(infoIn.acuan) || info.acuan;
  info.priceBookId = str(infoIn.priceBookId) || undefined;
  if (typeof infoIn.rounding === "number" && isFinite(infoIn.rounding) && infoIn.rounding >= 0) info.rounding = infoIn.rounding;
  if (typeof infoIn.roundDown === "boolean") info.roundDown = infoIn.roundDown;
  // Koleksi harga & dependensi divalidasi ketat SEBELUM proyek dibangun: snapshot rusak,
  // harga manual tak sah, komponen tak sah = tolak string (pemanggil tidak mengubah proyek lama).
  // P1: pengaturan volume & templat volume. Hadir-tapi-rusak ditolak utuh.
  const volume = normalizeVolumeSettings(proj.volume);
  if (typeof volume === "string") return `volume rusak: ${volume} — impor ditolak`;
  const volumeTemplates = normalizeVolumeTemplates(proj.volumeTemplates);
  if (typeof volumeTemplates === "string") return `volumeTemplates rusak: ${volumeTemplates} — impor ditolak`;
  const customResources = parseImportedCustomResources(proj.customResources);
  if (typeof customResources === "string") return customResources;
  const customAhsp = parseImportedCustomAhsp(proj.customAhsp);
  if (typeof customAhsp === "string") return customAhsp;
  const bbs = parseImportedBbs(proj.bbs);
  if (typeof bbs === "string") return bbs;
  const priceOv = parseImportedPriceOv(proj.priceOv);
  if (typeof priceOv === "string") return priceOv;
  // Pin snapshot proyek (L41/L95): hadir-tapi-rusak ditolak utuh, tidak pernah dibuang diam-diam.
  const snapshotProyek = parseImportedSnapshot(proj.snapshotProyek, customResources);
  if (typeof snapshotProyek === "string") return snapshotProyek;
  // Revisi & jejak transaksi harga (agen 3) wajib bertahan pulih/impor; skema berkas tetap 6.
  // Trace hadir-tapi-rusak / revisi tak sah ditolak utuh, tidak difilter/diperbaiki diam-diam.
  const rawRevision = proj.revision;
  if (rawRevision !== undefined && !(typeof rawRevision === "number" && isFinite(rawRevision) && Number.isInteger(rawRevision) && rawRevision >= 0))
    return "revision proyek tidak sah (harus bilangan bulat ≥ 0) — impor ditolak";
  const revision = typeof rawRevision === "number" && rawRevision > 0 ? rawRevision : undefined;
  const priceTraces = parseImportedPriceTraces(proj.priceTraces);
  if (typeof priceTraces === "string") return priceTraces;
  // Medan tambahan proyek (module augmentation): hadir-tapi-rusak ditolak utuh, tidak dibuang diam-diam.
  const alatSmkk = parseAlatSmkk(proj.alatSmkk);
  if (typeof alatSmkk === "string") return alatSmkk;
  const addendum = parseAddendumImport(proj.addendum);
  if (typeof addendum === "string") return addendum;
  const harian = parseImportedHarian(proj.harian);
  if (typeof harian === "string") return harian;
  const pid = forcedPid ?? `P-${uid("").toUpperCase()}`;
  const notes = (proj.notes && typeof proj.notes === "object" ? (proj.notes as Record<string, string>) : {}) ?? {};
  return { project: { ...emptyProject(pid, info.name, info.lokasi, false), info, items, notes, sched: (proj.sched as Project["sched"]) ?? {}, prog: (proj.prog as Project["prog"]) ?? {}, act: (proj.act as Project["act"]) ?? {}, hasModel: proj.hasModel === true, sample: false,
    revision, priceTraces, priceOv, snapshotProyek, customResources, customAhsp, bbs,
    ...(Object.keys(volume).length ? { volume } : {}),
    ...(volumeTemplates.length ? { volumeTemplates } : {}),
    ...readProjectExtras(proj, warnings),
    ...(alatSmkk !== undefined ? { alatSmkk } : {}),
    ...(addendum !== undefined ? { addendum } : {}),
    ...(harian !== undefined ? { harian } : {}),
    bim:(proj.bim as Project["bim"])??undefined, schedule:(proj.schedule as Project["schedule"])??undefined, commercial:(proj.commercial as Project["commercial"])??undefined }, warnings };
}

/** Batas peringatan volume tambahan saat impor agar berkas besar tidak membanjiri daftar. */
const MAX_IMPORT_VOLUME_WARNINGS = 100;

/**
 * A12: tambahkan masalah volume lintas modul (referensi P4, identitas & sel P9)
 * sebagai peringatan impor yang unik dan terbatas. Hanya warn/error yang masuk;
 * error bentuk P1 sudah menolak impor sebelum ini.
 */
function addVolumeWarnings(full: Project, warnings: string[]): void {
  const seen = new Set(warnings);
  const extra: string[] = [];
  const push = (i: { code: string; sev: string; msg: string }) => {
    if (i.sev === "info") return;
    const key = `[${i.code}] ${i.msg}`;
    if (seen.has(key)) return;
    seen.add(key);
    extra.push(key);
  };
  for (const i of refIssues(full)) push(i);
  for (const i of identityIssues(full)) push(i);
  for (const i of cellIssues(full)) push(i);
  warnings.push(...extra.slice(0, MAX_IMPORT_VOLUME_WARNINGS));
  if (extra.length > MAX_IMPORT_VOLUME_WARNINGS)
    warnings.push(`… dan ${extra.length - MAX_IMPORT_VOLUME_WARNINGS} masalah volume lain (lihat panel Audit Volume)`);
}

/**
 * Memvalidasi satu berkas proyek (tunggal atau multi) tanpa mengubah apa pun.
 * Skema 7 hanya sah bila berisi multiRab; multiRab pada skema < 7 ditolak agar
 * aplikasi lama tidak membuang sheet diam-diam saat membuka berkas.
 */
export function validateImported(raw: unknown): { project: Project; warnings: string[] } | string {
  if (typeof raw !== "object" || raw === null) return "Berkas bukan objek JSON yang dikenali";
  const o = raw as Record<string, unknown>;
  const proj = (o.project ?? o) as Record<string, unknown>;
  if (!isRecord(proj)) return "Berkas tidak berisi proyek";
  const { schema, error: schemaErr } = readSchemaVersion(o, proj);
  if (schemaErr) return schemaErr;
  const rawMulti = proj.multiRab;
  const hasMulti = rawMulti !== undefined && rawMulti !== null;
  if (hasMulti && schema !== MULTI_SCHEMA && schema !== VOLUME_SCHEMA)
    return `Data multi (multiRab) hanya boleh dibuka dari berkas skema ${MULTI_SCHEMA} atau ${VOLUME_SCHEMA} (berkas ini ${typeof schema === "number" ? `skema ${schema}` : "tanpa nomor skema"}) — aplikasi lama akan membuang sheet secara diam-diam`;
  if (!hasMulti && schema === MULTI_SCHEMA)
    return `Berkas berskema ${schema} (skema multi) tetapi tidak berisi data multi (multiRab) — ditolak agar tidak dibuka sebagai proyek tunggal`;
  const parsed = parseProjectRecord(raw);
  if (typeof parsed === "string") return parsed;
  const { project, warnings } = parsed;
  let full = project;
  if (hasMulti) {
    const multi = parseImportedMulti(rawMulti, project, warnings);
    if (typeof multi === "string") return multi;
    full = { ...project, info: { ...project.info, schema: MULTI_SCHEMA }, multiRab: multi };
  }
  // P1: bentuk data volume (semua sheet). ERROR menolak impor, WARN tetap draf.
  const issues = validateVolumeProject(full);
  const errors = issues.filter((i) => i.sev === "error");
  if (errors.length) return `Data volume tidak sah: ${errors[0].msg}`;
  for (const w of issues) if (w.sev === "warn") warnings.push(w.msg);
  // A12: masalah referensi/identitas/sel (P4+P9) dilaporkan sebagai peringatan;
  // impor draf tetap boleh, final nanti ditahan validateFinal. Dibatasi agar
  // berkas besar tidak membanjiri daftar peringatan.
  addVolumeWarnings(full, warnings);
  // Data P pada berkas berskema lama tetap dibuka; simpan berikutnya memakai skema 8.
  if (typeof schema === "number" && schema < VOLUME_SCHEMA && hasVolumeData(full))
    warnings.push(`Berkas berskema ${schema} memuat data volume P; data tetap dibuka dan akan disimpan sebagai skema ${VOLUME_SCHEMA}.`);
  return { project: full, warnings };
}

/** Mengurai pohon multi beserta seluruh sheet-nya; satu masalah = tolak utuh. */
function parseImportedMulti(raw: unknown, root: Project, warnings: string[]): MultiRab | string {
  if (!isRecord(raw)) return "multiRab rusak: bukan objek";
  if (raw.version !== 1) return `multiRab versi ${String(raw.version)} tidak didukung (hanya 1)`;
  if (typeof raw.activeId !== "string" || !raw.activeId) return "multiRab.activeId kosong atau bukan teks";
  if (!Array.isArray(raw.nodes)) return "multiRab.nodes bukan daftar";
  if (raw.nodes.length > MULTI_MAX_NODES) return `multiRab.nodes ${raw.nodes.length} melebihi batas ${MULTI_MAX_NODES}`;
  const nodes: MultiNode[] = [];
  for (let i = 0; i < raw.nodes.length; i++) {
    const n = raw.nodes[i];
    if (!isRecord(n)) return `multiRab.nodes[${i}] bukan objek`;
    const id = typeof n.id === "string" ? n.id : "";
    if (!id) return `multiRab.nodes[${i}] tanpa id`;
    if (n.kind !== "lokasi" && n.kind !== "gedung" && n.kind !== "rab") return `Node "${id}": jenis "${String(n.kind)}" tidak dikenal`;
    if (n.parentId !== null && n.parentId !== undefined && typeof n.parentId !== "string") return `Node "${id}": parentId harus teks atau null`;
    if (typeof n.name !== "string") return `Node "${id}": nama harus teks`;
    if (n.area !== undefined && !(typeof n.area === "string" && /^\d{4}$/.test(n.area))) return `Node "${id}": area bukan kode wilayah empat digit`;
    if (n.locked !== undefined && typeof n.locked !== "boolean") return `Node "${id}": locked harus boolean`;
    if (n.templateId !== undefined && typeof n.templateId !== "string") return `Node "${id}": templateId harus teks`;
    if (n.mode !== undefined && n.mode !== "bebas" && n.mode !== "terhubung" && n.mode !== "penyesuaian") return `Node "${id}": mode tidak dikenal`;
    if (n.overrides !== undefined && (!Array.isArray(n.overrides) || !n.overrides.every((x) => typeof x === "string"))) return `Node "${id}": overrides harus daftar teks`;
    nodes.push({
      id,
      parentId: typeof n.parentId === "string" ? n.parentId : null,
      kind: n.kind,
      name: n.name,
      ...(typeof n.area === "string" ? { area: n.area } : {}),
      ...(typeof n.locked === "boolean" ? { locked: n.locked } : {}),
      ...(typeof n.templateId === "string" ? { templateId: n.templateId } : {}),
      ...(n.mode === "bebas" || n.mode === "terhubung" || n.mode === "penyesuaian" ? { mode: n.mode } : {}),
      ...(Array.isArray(n.overrides) ? { overrides: n.overrides as string[] } : {}),
    });
  }
  if (!isRecord(raw.sheets)) return "multiRab.sheets bukan objek";
  const keys = Object.keys(raw.sheets);
  if (keys.length > MULTI_MAX_SHEETS) return `multiRab.sheets ${keys.length} melebihi batas ${MULTI_MAX_SHEETS}`;
  const sheets: Record<string, Project> = {};
  for (const k of keys) {
    if (!k) return "multiRab.sheets berisi kunci kosong";
    if (DANGEROUS_IMPORT_KEYS.has(k)) return `multiRab.sheets: kunci berbahaya "${k}" ditolak`;
    const sv = raw.sheets[k];
    if (!isRecord(sv)) return `Sheet "${k}" bukan objek proyek`;
    if (sv.project !== undefined) return `Sheet "${k}": bentuk tak dikenal (kunci project) — ditolak`;
    if (sv.multiRab !== undefined) return `Sheet "${k}" berisi multiRab bersarang (referensi siklik) — ditolak`;
    const parsed = parseProjectRecord(sv, root.id);
    if (typeof parsed === "string") return `Sheet "${k}": ${parsed}`;
    for (const w of parsed.warnings) warnings.push(`Sheet "${k}": ${w}`);
    sheets[k] = { ...parsed.project, info: { ...parsed.project.info, name: root.info.name, schema: MULTI_SCHEMA } };
  }
  const multi: MultiRab = { version: 1, activeId: raw.activeId, nodes, sheets };
  const problems = validateMulti({ ...root, multiRab: multi });
  if (problems.length) return `multiRab tidak sah: ${problems.join("; ")}`;
  return multi;
}

/** Baca kunci penyimpanan tanpa melempar: ok=false bila penyimpanan tidak dapat dibaca. */
function readStored(key: string): { ok: boolean; raw: string | null } {
  try {
    return { ok: true, raw: localStorage.getItem(key) };
  } catch {
    return { ok: false, raw: null };
  }
}

/** Keterangan cadangan pra-impor yang selalu dilaporkan apa adanya pada hasil impor. */
function backupSummary(key: string | null, err: string): string {
  return key
    ? `Backup proyek lain tersimpan dan terverifikasi sebelum impor (${key}).`
    : `PERINGATAN: backup otomatis gagal (${err}) — tidak ada cadangan baru sebelum impor.`;
}

/**
 * Mengimpor berkas proyek simulasi sebagai PROYEK BARU (tidak menimpa proyek lain).
 * Backup proyek lain dicoba ditulis dan diverifikasi lebih dulu; hasilnya dilaporkan
 * apa adanya. Impor hanya dilaporkan berhasil bila hasil persist terverifikasi.
 */
export async function importProjectFile(file: File): Promise<ImportResult> {
  if (file.size > IMPORT_MAX_PROJECT_BYTES)
    return { ok: false, message: `Berkas proyek melebihi batas ${IMPORT_MAX_PROJECT_BYTES} byte (64 MiB) — tidak ada yang diimpor` };
  let text: string;
  try {
    text = await file.text();
  } catch (e) {
    return { ok: false, message: `Berkas tidak dapat dibaca (${e instanceof Error ? e.message : "gagal"}) — tidak ada yang diimpor` };
  }
  return importProjectText(text);
}

/**
 * Memvalidasi dan mengimpor teks JSON proyek sebagai PROYEK BARU (tidak menimpa proyek lain).
 * Dipakai bersama oleh jalur browser (File input) dan jalur desktop (IPC next_project_read).
 *
 * Transaksi: cadangan → satu perubahan projectStore → tulis terverifikasi di bawah kunci.
 * Bila gagal (kuota, konflik tab lain, galat kunci), SELURUH keadaan sesi dikembalikan ke
 * potret sebelum impor: proyek, sheet aktif, undo/redo, dirty, savedAt, filePaths, log,
 * status persist, dan draf darurat jendela ini. Cadangan impor dibatalkan hanya bila isi
 * tersimpan terbukti utuh; selain itu dipertahankan dan dilaporkan. Pesan hasil tidak
 * pernah mengklaim "tidak ada yang berubah" bila penyimpanan atau riwayat berubah.
 */
export async function importProjectText(rawText: string, opts?: { sourcePath?: string; sha256?: string }): Promise<ImportResult> {
  // 1) Tolak lebih awal tanpa efek samping: ukuran, JSON rusak, isi tidak sah.
  if (utf8ByteLength(rawText) > IMPORT_MAX_PROJECT_BYTES)
    return { ok: false, message: `Berkas proyek melebihi batas ${IMPORT_MAX_PROJECT_BYTES} byte (64 MiB) — tidak ada yang diimpor` };
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, message: "Berkas bukan JSON yang valid — tidak ada yang diimpor" };
  }
  const v = validateImported(parsed);
  if (typeof v === "string") return { ok: false, message: v };

  // 2) Potret sebelum transaksi: state sesi, status persist + draf darurat, isi tersimpan.
  const s = projectStore.get();
  const txSnapshot = projectStore.snapshotTransaction();
  const storedBefore = readStored(PROJECT_KEY);

  // 3) Cadangan pra-impor. Cadangan lama TIDAK dipangkas sampai impor benar-benar
  // berhasil agar kegagalan impor tidak mengubah status cadangan.
  let backupKey: string | null = null;
  let backupErr = "gagal";
  try {
    // Dua impor pada milidetik yang sama tidak boleh saling menimpa cadangan.
    let key = `tr.backup.${Date.now()}`;
    while (localStorage.getItem(key) !== null) key = `tr.backup.${Number(key.split(".").pop()) + 1}`;
    const payload = JSON.stringify({ schema: SCHEMA, savedAt: Date.now(), projects: s.projects, order: s.order, activeId: s.activeId });
    localStorage.setItem(key, payload);
    if (localStorage.getItem(key) !== payload) throw new Error("verifikasi cadangan gagal");
    backupKey = key;
  } catch (e) {
    backupErr = e instanceof Error ? e.message : "gagal";
  }
  /** Hapus cadangan impor; true hanya bila terbukti sudah tidak ada. */
  const dropBackup = (): boolean => {
    if (!backupKey) return true;
    try {
      localStorage.removeItem(backupKey);
      return localStorage.getItem(backupKey) === null;
    } catch {
      return false;
    }
  };

  // 4) Satu perubahan state, lalu tulis terverifikasi di bawah kunci lintas-tab.
  const np = v.project;
  const filePaths = opts?.sourcePath ? { ...(s.filePaths ?? {}), [np.id]: opts.sourcePath } : s.filePaths;
  projectStore.set({ projects: { ...s.projects, [np.id]: np }, order: [np.id, ...s.order], activeId: np.id, undo: [], redo: [], savedAt: { ...s.savedAt, [np.id]: Date.now() }, filePaths, log: s.log });
  let saved = false;
  let writeErr: string | null = null;
  try {
    saved = await flushProjectVerifiedLocked();
  } catch (e) {
    // Kunci lintas-tab dapat menolak (mis. dibatalkan): jangan biarkan state impor terbengkalai.
    writeErr = e instanceof Error ? e.message : String(e);
  }
  if (!saved) {
    // 5) Rollback penuh: state sesi, lalu status persist + draf darurat jendela ini.
    const failure = projectStore.persistState();
    const conflictNow = failure.conflict ?? null;
    const errText = writeErr ?? (conflictNow ? "revisi tersimpan berubah di tab lain" : failure.error);
    projectStore.set({ projects: s.projects, order: s.order, activeId: s.activeId, savedAt: s.savedAt, dirty: s.dirty, filePaths: s.filePaths, log: s.log, undo: s.undo, redo: s.redo });
    projectStore.restoreTransaction(txSnapshot);
    const storedAfter = readStored(PROJECT_KEY);
    const storedIntact = storedBefore.ok && storedAfter.ok && storedBefore.raw === storedAfter.raw;
    const storeMsg = !storedBefore.ok || !storedAfter.ok
      ? "isi tersimpan tidak dapat dipastikan"
      : storedIntact
        ? conflictNow ? "revisi tersimpan berubah di tab lain dan tidak ditimpa" : "isi tersimpan tidak berubah"
        : "isi tersimpan berbeda dari sebelum impor dan tidak ditimpa";
    let backupMsg: string;
    if (!backupKey) backupMsg = `PERINGATAN: cadangan otomatis gagal (${backupErr})`;
    else if (storedIntact && !conflictNow && dropBackup()) backupMsg = "cadangan impor dibatalkan";
    else backupMsg = `cadangan sebelum impor dipertahankan di ${backupKey}`;
    return {
      ok: false,
      message: `Impor dibatalkan: proyek tidak dapat disimpan terverifikasi${errText ? ` (${errText})` : ""} — state sesi dipulihkan (proyek, sheet aktif, undo/redo, draf darurat, status simpan); ${storeMsg}; ${backupMsg}`,
      warnings: v.warnings,
    };
  }

  // 6) Komit terverifikasi: baru sekarang cadangan lama boleh dipangkas (dan hanya
  // bila cadangan baru memang terverifikasi, agar cadangan lama tidak hilang sia-sia).
  if (backupKey) {
    try {
      const list = Object.keys(localStorage).filter((k) => k.startsWith("tr.backup.")).sort();
      while (list.length > 3) localStorage.removeItem(list.shift() as string);
    } catch {
      /* pemangkasan cadangan lama bersifat terbaik setelah impor terverifikasi */
    }
  }
  if (opts?.sourcePath) {
    setDesktopSave(np.id, { status: "ok", path: opts.sourcePath, at: Date.now(), rev: 1, sha256: opts.sha256 });
  }
  // Ringkasan jujur: multi menyebut jumlah RAB + baris tersebar, bukan hanya sheet aktif.
  const daftar = np.multiRab ? listSheets(np) : [];
  const ringkas = np.multiRab
    ? `${daftar.length} RAB (${daftar.reduce((s2, x) => s2 + x.project.items.length, 0)} baris tersebar)`
    : `${np.items.length} baris`;
  return {
    ok: true,
    message: opts?.sourcePath
      ? `"${np.info.name}" dibuka dari ${baseName(opts.sourcePath)} (${ringkas}). ${backupSummary(backupKey, backupErr)}`
      : `"${np.info.name}" diimpor sebagai proyek baru (${ringkas}). ${backupSummary(backupKey, backupErr)}`,
    projectId: np.id,
    path: opts?.sourcePath,
    warnings: v.warnings,
  };
}

/** Membuka berkas proyek `.trnext.json` melalui dialog OS + IPC terverifikasi (khusus shell Tauri). */
export async function openProjectDesktop(explicitPath?: string): Promise<ImportResult> {
  if (!isDesktop()) return { ok: false, message: "Mode desktop tidak aktif" };
  let target = explicitPath;
  if (!target) {
    const picked = await pickProjectFile("open");
    if (picked.status === "cancelled") {
      return { ok: false, cancelled: true, message: "Pembukaan berkas dibatalkan" };
    }
    if (picked.status !== "ok") return { ok: false, message: picked.message };
    target = picked.path;
  }
  const read = await readProjectFile(target);
  if (read.status !== "ok") return { ok: false, message: read.message, path: target };
  return importProjectText(read.content, { sourcePath: read.path, sha256: read.sha256 });
}

/** Menyalin isi RAB (baris + peta terkait) dengan ID baru berprefiks `nidv`. */
function cloneProjectContent(
  src: Project,
  nidv: string,
): Pick<Project, "items" | "notes" | "sched" | "prog" | "act" | "bbs" | "schedule" | "commercial" | "priceTraces"> {
  const idMap = new Map<string, string>();
  for (const it of src.items) idMap.set(it.id, `${nidv}-${it.id}`);
  // Peta ID rincian → ID salinan HANYA bila tidak ambigu antar item/tabel.
  // ID tabel salinan mengikuti cloneVolumeTables: <nidv>-<tabel>-<baris>.
  const rowOwners = new Map<string, Set<string>>();
  const addRowOwner = (oldId: string, newId: string) => {
    const cur = rowOwners.get(oldId);
    if (cur) cur.add(newId);
    else rowOwners.set(oldId, new Set([newId]));
  };
  for (const it of src.items) {
    const n = idMap.get(it.id) as string;
    (it.vol ?? []).forEach((r, j) => addRowOwner(r.id, `${n}-v${j + 1}`));
    for (const t of it.volTables ?? []) for (const r of t.rows) addRowOwner(r.id, `${nidv}-${t.id}-${r.id}`);
  }
  const rowMap = new Map<string, string>();
  for (const [oldId, news] of rowOwners) if (news.size === 1) rowMap.set(oldId, [...news][0]);
  const maps = { item: idMap, row: rowMap };

  const items = src.items.map((it) => {
    const n = idMap.get(it.id) as string;
    const copy: WorkItem = { ...it, id: n };
    if (it.vol) {
      copy.vol = it.vol.map((v, j) => {
        const nv: VolRow = { ...v, id: `${n}-v${j + 1}` };
        if (v.ref) nv.ref = remapVolRef(v.ref, maps);
        return nv;
      });
    }
    if (it.volTables) {
      const cloned = cloneVolumeTables(it.volTables, it.activeVolTableId, nidv, maps);
      copy.volTables = cloned.tables;
      if (cloned.activeTableId) copy.activeVolTableId = cloned.activeTableId;
      else delete copy.activeVolTableId;
    }
    return copy;
  });
  // A12: P1 hanya meremap target dalam sheet yang sama. Remap penuh (cross-sheet
  // dijaga oleh peta sheet yang tidak berubah) untuk VolRow.ref, VolumeColumn.ref,
  // VolumeCell.refIds dan raw JSON referensi.
  const remappedItems = remapSheetRefs({ ...src, items }, idMap, rowMap).items;
  const remapIds = (m: Record<string, unknown>) => {
    const out: Record<string, never> = {};
    Object.entries(m).forEach(([k, val]) => ((out as Record<string, unknown>)[idMap.get(k) ?? k] = val as never));
    return out as unknown as Project["sched"] & Project["notes"];
  };
  const rid = (x: string) => idMap.get(x) ?? x;
  return {
    items: remappedItems,
    notes: remapIds(src.notes ?? {}) as unknown as Record<string, string>,
    sched: remapIds(src.sched ?? {}),
    prog: remapIds(src.prog ?? {}) as unknown as Record<string, number>,
    act: remapIds(src.act ?? {}) as unknown as Record<string, number>,
    bbs: src.bbs?.map((x) => ({ ...x, id: `${nidv}-${x.id}`, itemId: rid(x.itemId) })),
    schedule: src.schedule
      ? {
          ...src.schedule,
          crew: remapIds(src.schedule.crew ?? {}) as unknown as Record<string, number>,
          dependencies: src.schedule.dependencies?.map((d) => ({ ...d, from: rid(d.from), to: rid(d.to) })),
          baseline: src.schedule.baseline
            ? { ...src.schedule.baseline, sched: remapIds(src.schedule.baseline.sched), prog: remapIds(src.schedule.baseline.prog) as unknown as Record<string, number> }
            : undefined,
        }
      : undefined,
    commercial: src.commercial
      ? {
          ...src.commercial,
          actualEntries: src.commercial.actualEntries?.map((x) => ({ ...x, activityId: rid(x.activityId) })),
          opname: src.commercial.opname?.map((x) => ({ ...x, activityId: rid(x.activityId) })),
        }
      : undefined,
    priceTraces: src.priceTraces?.map((t) => ({ ...t, rowIds: t.rowIds.map(rid) })),
  };
}

export function duplicateProject(id?: string): string | null {
  const s = projectStore.get();
  const src = s.projects[id ?? s.activeId ?? ""];
  if (!src) return null;
  const nidv = `P-${uid("").toUpperCase()}`;
  const name = `${src.info.name} (salinan)`;
  let multiRab = src.multiRab;
  if (multiRab) {
    // Setiap sheet disalin mandiri: ID item baru per sheet (lingkup terpisah),
    // identitas kontainer mengikuti proyek hasil salinan.
    const sheets: Record<string, Project> = {};
    for (const [k, sh] of Object.entries(multiRab.sheets)) {
      sheets[k] = { ...sh, ...cloneProjectContent(sh, nidv), id: nidv, info: { ...sh.info, name } };
    }
    multiRab = { ...multiRab, sheets };
  }
  const np: Project = {
    ...src,
    ...cloneProjectContent(src, nidv),
    id: nidv,
    info: { ...src.info, name },
    ...(multiRab ? { multiRab } : {}),
    sample: false,
  };
  projectStore.set({ projects: { ...s.projects, [nidv]: np }, order: [nidv, ...s.order], activeId: nidv, undo: [], redo: [], savedAt: { ...s.savedAt, [nidv]: Date.now() } });
  return nidv;
}

/** Memindahkan sekumpulan baris (beserta isi kelompok) ke dalam kelompok tujuan. Satu transaksi. */
export function moveToGroup(ids: string[], groupId: string): boolean {
  const p = getProject();
  if (!p || !ids.length) return false;
  const set = new Set(ids);
  const tid = p.items.findIndex((i) => i.id === groupId);
  if (tid < 0 || p.items[tid].type !== "group") return false;
  const target = p.items[tid];
  // kumpulkan blok baris yang dipindah (urut sesuai asli)
  const moving: { start: number; end: number }[] = [];
  let i = 0;
  while (i < p.items.length) {
    const it = p.items[i];
    if (set.has(it.id)) {
      const end = it.type === "group" ? blockEnd(p.items, i) : i + 1;
      // lewati bila induknya juga ikut pindah (blok bersarang)
      const insideMoved = it.level > 0 && moving.some((m) => m.start <= i && i < m.end);
      if (!insideMoved) moving.push({ start: i, end });
      i = end;
    } else i++;
  }
  if (!moving.length) return false;
  const delta = target.level + 1 - p.items[moving[0].start].level;
  const movedItems: WorkItem[] = [];
  moving.forEach(({ start, end }) => {
    for (let k = start; k < end; k++) {
      if (p.items[k].level + delta < 0) continue;
      movedItems.push({ ...p.items[k], level: p.items[k].level + delta });
    }
  });
  // hapus blok, lalu sisipkan di akhir kelompok tujuan (setelah penghapusan)
  let items = p.items.filter((_, k) => !moving.some((m) => m.start <= k && k < m.end));
  const gEnd = blockEnd(items, items.findIndex((i2) => i2.id === groupId));
  items = [...items.slice(0, gEnd), ...movedItems, ...items.slice(gEnd)];
  mutate(`Pindahkan ${movedItems.length} baris ke "${target.name}"`, (pp) => ({ ...pp, items }));
  return true;
}

/** Menduplikasi baris yang dipilih (kelompok beserta anaknya) dengan ID baru. */
export function duplicateRows(ids: string[]): string[] {
  const p = getProject();
  if (!p || !ids.length) return [];
  const set = new Set(ids);
  const blocks: WorkItem[][] = [];
  const newIds: string[] = [];
  let i = 0;
  while (i < p.items.length) {
    const it = p.items[i];
    if (set.has(it.id)) {
      const end = it.type === "group" ? blockEnd(p.items, i) : i + 1;
      const insideMoved = it.level > 0 && blocks.some((b) => b[0].id === it.id);
      if (!insideMoved || it.level === 0) {
        const block = p.items.slice(i, end).map((x) => ({ ...x, id: newItemId() }));
        blocks.push(block);
        newIds.push(block[0].id);
      }
      i = end;
    } else i++;
  }
  if (!blocks.length) return [];
  const last = Math.max(...ids.map((id) => p.items.findIndex((x) => x.id === id)));
  const end = p.items[last].type === "group" ? blockEnd(p.items, last) : last + 1;
  const items = [...p.items.slice(0, end), ...blocks.flat(), ...p.items.slice(end)];
  mutate(`Duplikasi ${newIds.length} baris / kelompok`, (pp) => ({ ...pp, items }));
  return newIds;
}
export function linkSampleModel() {
  mutate("Tautkan model contoh (simulasi)", (p) => ({ ...p, hasModel: true }));
}

export function createProject(name: string, lokasi: string, template: boolean): string {
  const s = projectStore.get();
  const id = `P-${uid("").toUpperCase()}`;
  const p = emptyProject(id, name.trim() || "Proyek Tanpa Judul", lokasi, template);
  // Guard aktual-1/C1-U04: proyek BARU tidak mewarisi faktor buku simulasi sebagai nilai
  // final, dan tidak mengklaim sumber/acuan simulasi bawaan sebagai sumber proyek.
  // Proyek lama yang dibuka/diduplikasi tidak disentuh jalur ini.
  p.info = { ...p.info, priceBookId: undefined, sumberHarga: "", acuan: "" };
  projectStore.set({ projects: { ...s.projects, [id]: p }, order: [id, ...s.order], activeId: id, undo: [], redo: [], savedAt: { ...s.savedAt, [id]: Date.now() } });
  return id;
}
export function openProject(id: string) {
  if (projectStore.get().projects[id]) projectStore.set({ activeId: id, undo: [], redo: [] });
}
export function closeProject() {
  projectStore.set({ activeId: null, undo: [], redo: [] });
}
/** Menandai tersimpan HANYA lewat jalur terverifikasi saveProjectNow (tidak lagi memasang penanda sebelum terbukti tertulis). */
export function saveProject() {
  saveProjectNow();
}
export function deleteProject(id: string) {
  const s = projectStore.get();
  if (id === SAMPLE_ID) return;
  const projects = { ...s.projects };
  delete projects[id];
  const filePaths = s.filePaths ? { ...s.filePaths } : undefined;
  if (filePaths) delete filePaths[id];
  projectStore.set({ projects, order: s.order.filter((x) => x !== id), activeId: s.activeId === id ? null : s.activeId, filePaths });
}
