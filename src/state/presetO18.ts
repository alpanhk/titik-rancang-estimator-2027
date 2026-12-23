"use client";
// O18 · PRESET WORKSPACE PER KONFIGURASI LAYAR.
//
// Hanya SUSUNAN PANEL (layout docking) yang diingat modul ini. Data proyek tidak
// dibaca, tidak ditulis, dan tidak direset: seluruh aksi di sini hanya menyentuh
// layoutStore (state/layout.ts) lewat API publiknya.
//
// Prinsip:
// - Setiap konfigurasi layar (jumlah layar, resolusi, skala DPI, layar utama)
//   punya kunci stabil sendiri; susunan tiap workspace diingat per kunci itu.
// - Data tersimpan tidak pernah dihapus diam-diam. Data rusak dicadangkan
//   (tr.o18.workspace.v1.bak) sebelum ditulis ulang, dan susunan tersimpan yang
//   tidak sah TIDAK ditimpa saat dipulihkan dengan susunan bawaan.
// - Tanpa localStorage (uji Node / SSR) semua tetap berjalan di memori layout;
//   penyimpanan mengembalikan false dengan jujur, bukan mengaku sukses.

import { deepEqual, reconcileLayout, restoreLayout } from "@/docking/api";
import * as M from "@/docking/model";
import type { Layout } from "@/docking/model";
import { PRESET_MAP, type PresetBuildCtx } from "@/docking/presets";
import { PANEL_MAP } from "@/registry/meta";
import {
  deleteWorkspace,
  isCustomWs,
  layoutStore,
  renameWorkspace,
  saveWorkspace,
  saveWorkspaceAs,
  switchWorkspace,
  type CustomWs,
} from "@/state/layout";

// ---------- kunci penyimpanan (terpisah dari layout/proyek O11) ----------
/** Kunci memori susunan per konfigurasi layar. Bukan tr.layout.v1 dan bukan tr.project.v1. */
export const PRESET_O18_KEY = "tr.o18.workspace.v1";
/** Cadangan isi mentah yang rusak/tidak dikenal; ditulis sebelum data utama diganti. */
export const PRESET_O18_BACKUP_KEY = "tr.o18.workspace.v1.bak";
export const PRESET_O18_VERSION = 1;
/** Id virtual untuk workspace milik pengguna. Bukan id nyata di layoutStore. */
export const KUSTOM_O18 = "kustom";
const MAX_CONFIGS = 32;
const MAX_LAYOUTS = 64;

// ---------- tipe ----------
/**
 * Satu layar. Strukturnya cocok dengan WindowO15Monitor milik O15
 * (id/name/width/height/scaleFactor/primary), jadi daftar monitor native dapat
 * langsung diteruskan tanpa adapter.
 */
export interface ScreenO18 {
  id: string;
  name?: string | null;
  width: number;
  height: number;
  scaleFactor?: number;
  primary?: boolean;
}

/** Konteks penerapan preset. Semua opsional; tanpa konteks = satu layar tanpa area terukur. */
export interface PresetCtxO18 {
  /** area kerja docking (CSS px) untuk menjepit floating/auto-hide */
  area?: { w: number; h: number };
  /** daftar layar nyata saat ini */
  screens?: readonly ScreenO18[];
  /** layar tempat jendela utama berada */
  currentScreen?: string;
  /** penyaring panel terdaftar; bawaan PANEL_MAP */
  valid?: (panel: string) => boolean;
  /** diteruskan ke switchWorkspace (sembunyikan Timeline bila proyek tanpa jadwal) */
  hasSchedule?: boolean;
}

export interface PresetInfoO18 {
  id: string;
  name: string;
  desc: string;
  /** true = bukan preset statis; menyimpan pilihan terakhir ke workspace pengguna */
  kustom: boolean;
}

export type PresetSourceO18 = "preset" | "tersimpan" | "pulih" | "kustom";

export interface ResolvedPresetO18 {
  ok: boolean;
  id: string;
  /** id workspace nyata di layoutStore yang dipakai (bisa beda untuk Kustom) */
  ws: string;
  layout: Layout;
  /** panel yang disarankan dibuka di jendela OS layar kedua (O15/O12) */
  secondScreen: string[];
  source: PresetSourceO18;
  fixes: string[];
  notes: string[];
}

export interface ApplyPresetO18Result {
  ok: boolean;
  id: string;
  ws: string;
  layout: Layout;
  secondScreen: string[];
  source: PresetSourceO18;
  fixes: string[];
  reason?: string;
}

export interface PresetO18Config {
  /** workspace terakhir yang dipakai pada konfigurasi layar ini */
  lastWs?: string;
  /** workspace Kustom terakhir yang dipakai pada konfigurasi layar ini */
  lastKustom?: string;
  /** layout terakhir tiap workspace pada konfigurasi layar ini */
  layouts: Record<string, Layout>;
}

export interface PresetO18Data {
  version: 1;
  /** konfigurasi layar terakhir yang diketahui */
  lastKey?: string;
  configs: Record<string, PresetO18Config>;
}

export interface LoadPresetO18Result {
  data: PresetO18Data;
  /** alasan bila isi mentah tidak dapat dipakai; data mentah TIDAK dihapus */
  error: string | null;
  raw: string | null;
}

export interface SyncScreensO18Result {
  configKey: string;
  prevKey: string;
  changed: boolean;
  fixes: string[];
}

// ---------- util ----------
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

interface StorageO18 {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function storageO18(): StorageO18 | null {
  try {
    const s = (globalThis as { localStorage?: StorageO18 }).localStorage;
    return s && typeof s.getItem === "function" && typeof s.setItem === "function" ? s : null;
  } catch {
    return null;
  }
}

function readRawO18(key: string): string | null {
  const s = storageO18();
  if (!s) return null;
  try {
    return s.getItem(key);
  } catch {
    return null;
  }
}

// Pemilik konfigurasi tiap layout hidup. live hanya satu peta global per workspace,
// jadi tanpa catatan ini susunan milik layar B bisa tersimpan sebagai milik layar A.
// Hanya memori sesi; setelah muat ulang, data.lastKey dipakai sebagai perkiraan awal.
const liveOwnerO18 = new Map<string, string>();

function ownerOfO18(ws: string, fallback: string): string {
  const o = liveOwnerO18.get(ws);
  if (o) return o;
  liveOwnerO18.set(ws, fallback);
  return fallback;
}

/** Menyimpan setiap layout hidup ke konfigurasi layar PEMILIKNYA (bukan asal tebak). */
function snapshotLiveO18(data: PresetO18Data, fallbackKey: string): void {
  for (const [ws, lay] of Object.entries(layoutStore.get().live)) {
    const owner = ownerOfO18(ws, fallbackKey);
    const cfg = data.configs[owner] ?? { layouts: {} };
    data.configs[owner] = { ...cfg, layouts: { ...cfg.layouts, [ws]: M.clone(lay) } };
  }
}

export function emptyPresetDataO18(): PresetO18Data {
  return { version: PRESET_O18_VERSION, configs: {} };
}

const validFnO18 = (ctx: PresetCtxO18): ((panel: string) => boolean) => ctx.valid ?? ((panel: string) => PANEL_MAP.has(panel));
const screensOf = (ctx: PresetCtxO18): string[] => (ctx.screens ?? []).map((s) => s.id).filter((id): id is string => typeof id === "string" && id.length > 0);
const areaOf = (ctx: PresetCtxO18): { w: number; h: number } | undefined => (ctx.area && ctx.area.w >= 1 && ctx.area.h >= 1 ? ctx.area : undefined);
/** Hanya teruskan screens bila pemanggil MEMANG memberikannya (array kosong = semua tag layar dilepas). */
const screensOpt = (ctx: PresetCtxO18): string[] | undefined => (ctx.screens ? screensOf(ctx) : undefined);
const presetCtx = (ctx: PresetCtxO18): PresetBuildCtx => ({ area: areaOf(ctx), screens: screensOf(ctx), currentScreen: ctx.currentScreen, valid: ctx.valid });
const meaningful = (l: Layout): boolean => !!(l.root || l.floats.length || l.autohide.length);
const secondScreenOfLayout = (l: Layout): string[] => l.floats.filter((f) => !!f.screen).flatMap((f) => [...f.group.tabs]);

// ---------- kunci konfigurasi layar ----------
/**
 * Kunci stabil satu konfigurasi layar. Urutan masukan tidak berpengaruh;
 * jumlah layar, resolusi, skala DPI, dan penanda layar utama ikut membedakan.
 * Contoh: "2|L1:1920x1080@100*|L2:2560x1440@125".
 */
export function screenConfigKeyO18(screens?: readonly ScreenO18[]): string {
  const list = (screens ?? []).filter((s) => !!s && typeof s.id === "string" && s.id.length > 0);
  if (!list.length) return "0|tanpa-layar";
  const parts = list
    .map((s) => ({
      id: s.id,
      w: Math.max(0, Math.round(Number.isFinite(s.width) ? s.width : 0)),
      h: Math.max(0, Math.round(Number.isFinite(s.height) ? s.height : 0)),
      sf: Math.round((Number.isFinite(s.scaleFactor) && (s.scaleFactor ?? 0) > 0 ? (s.scaleFactor as number) : 1) * 100) / 100,
      primary: s.primary === true,
    }))
    .sort((a, b) => (a.primary === b.primary ? a.id.localeCompare(b.id) : a.primary ? -1 : 1));
  return `${parts.length}|${parts.map((p) => `${p.id}:${p.w}x${p.h}@${Math.round(p.sf * 100)}${p.primary ? "*" : ""}`).join("|")}`;
}

// ---------- baca/tulis data (aman terhadap data rusak) ----------
/**
 * Menormalkan data mentah apa pun menjadi PresetO18Data yang aman.
 * Tidak pernah melempar; entri yang tidak berbentuk layout dibuang,
 * jumlah konfigurasi/layout dibatasi (yang terbaru dipertahankan).
 */
export function sanitizePresetDataO18(v: unknown): PresetO18Data {
  const out = emptyPresetDataO18();
  if (!isObj(v) || v.version !== PRESET_O18_VERSION) return out;
  if (typeof v.lastKey === "string" && v.lastKey) out.lastKey = v.lastKey;
  const cfgs = isObj(v.configs) ? v.configs : {};
  for (const [key, raw] of Object.entries(cfgs).slice(-MAX_CONFIGS)) {
    if (!key || !isObj(raw)) continue;
    const layouts: Record<string, Layout> = {};
    const rl = isObj(raw.layouts) ? raw.layouts : {};
    for (const [ws, lay] of Object.entries(rl).slice(-MAX_LAYOUTS)) {
      if (!ws || !isObj(lay)) continue;
      layouts[ws] = lay as unknown as Layout;
    }
    const cfg: PresetO18Config = { layouts };
    if (typeof raw.lastWs === "string" && raw.lastWs) cfg.lastWs = raw.lastWs;
    if (typeof raw.lastKustom === "string" && raw.lastKustom) cfg.lastKustom = raw.lastKustom;
    out.configs[key] = cfg;
  }
  return out;
}

/**
 * Membaca memori susunan. rawIn opsional untuk uji; bila tidak diberikan,
 * dibaca dari localStorage. Data rusak TIDAK dihapus: hanya dilaporkan lewat error.
 */
export function loadPresetDataO18(rawIn?: string | null): LoadPresetO18Result {
  const raw = rawIn !== undefined ? rawIn : readRawO18(PRESET_O18_KEY);
  if (!raw) return { data: emptyPresetDataO18(), error: null, raw: raw ?? null };
  try {
    const parsed: unknown = JSON.parse(raw);
    const data = sanitizePresetDataO18(parsed);
    if (!isObj(parsed) || parsed.version !== PRESET_O18_VERSION) {
      return { data, error: "Versi/bentuk data workspace tidak dikenal; data lama dibiarkan", raw };
    }
    return { data, error: null, raw };
  } catch {
    return { data: emptyPresetDataO18(), error: "Data workspace rusak (bukan JSON); data lama dibiarkan dan dicadangkan", raw };
  }
}

/**
 * Menulis memori susunan. Data lama yang rusak/tidak dikenal dicadangkan lebih
 * dulu ke PRESET_O18_BACKUP_KEY (sekali, tidak menimpa cadangan yang ada), lalu
 * penulisan diverifikasi baca-balik. true hanya bila isi tersimpan cocok.
 */
export function savePresetDataO18(d: PresetO18Data): boolean {
  const s = storageO18();
  if (!s) return false;
  const payload = JSON.stringify(sanitizePresetDataO18(d));
  const old = readRawO18(PRESET_O18_KEY);
  if (old && loadPresetDataO18(old).error && !readRawO18(PRESET_O18_BACKUP_KEY)) {
    try {
      s.setItem(PRESET_O18_BACKUP_KEY, old);
    } catch {
      /* cadangan gagal: jangan menimpa data lama */
      return false;
    }
  }
  try {
    s.setItem(PRESET_O18_KEY, payload);
    return s.getItem(PRESET_O18_KEY) === payload;
  } catch {
    return false;
  }
}

// ---------- ingatan per konfigurasi layar ----------
/** Menyimpan susunan satu workspace untuk satu konfigurasi layar. */
export function rememberLayoutO18(configKey: string, ws: string, layout: Layout | null | undefined): boolean {
  if (!configKey || !ws || !layout) return false;
  const { data } = loadPresetDataO18();
  const cfg = data.configs[configKey] ?? { layouts: {} };
  data.configs[configKey] = { ...cfg, layouts: { ...cfg.layouts, [ws]: M.clone(layout) } };
  return savePresetDataO18(data);
}

/** Menyimpan workspace terakhir yang dipakai pada satu konfigurasi layar. */
export function rememberWsO18(configKey: string, ws: string): boolean {
  if (!configKey || !ws) return false;
  const { data } = loadPresetDataO18();
  const cfg = data.configs[configKey] ?? { layouts: {} };
  data.configs[configKey] = { ...cfg, lastWs: ws };
  return savePresetDataO18(data);
}

/** Susunan tersimpan satu workspace pada satu konfigurasi layar (null bila tidak ada). */
export function layoutSavedO18(configKey: string, ws: string): Layout | null {
  const { data } = loadPresetDataO18();
  return data.configs[configKey]?.layouts?.[ws] ?? null;
}

/**
 * Panel yang ada pada susunan tersimpan (dok, float, auto-hide) untuk satu
 * konfigurasi layar/workspace. Dipakai untuk memastikan akses seperti Navigator
 * tidak hilang saat susunan dipulihkan; tidak mengubah data.
 */
export function savedPanelsO18(configKey: string, ws: string): string[] {
  const l = layoutSavedO18(configKey, ws);
  return l ? M.openPanels(l) : [];
}

/** Workspace terakhir pada satu konfigurasi layar (null bila tidak ada). */
export function lastWsO18(configKey: string): string | null {
  const { data } = loadPresetDataO18();
  return data.configs[configKey]?.lastWs ?? null;
}

/** Ringkasan konfigurasi yang diingat (untuk menu/diagnostik). Tidak menghapus apa pun. */
export function listRememberedO18(): { configKey: string; lastWs?: string; layouts: number }[] {
  const { data } = loadPresetDataO18();
  return Object.entries(data.configs).map(([configKey, c]) => ({ configKey, lastWs: c.lastWs, layouts: Object.keys(c.layouts).length }));
}

/** Menghapus SATU konfigurasi layar saja (konfigurasi lain tidak tersentuh). */
export function forgetConfigO18(configKey: string): boolean {
  const { data } = loadPresetDataO18();
  if (!data.configs[configKey]) return false;
  delete data.configs[configKey];
  if (data.lastKey === configKey) delete data.lastKey;
  return savePresetDataO18(data);
}

/** Membuang ingatan satu workspace (dipakai saat workspace kustom dihapus pengguna). */
export function forgetWorkspaceO18(ws: string): boolean {
  if (!ws) return false;
  const { data } = loadPresetDataO18();
  let changed = false;
  for (const cfg of Object.values(data.configs)) {
    if (cfg.layouts[ws]) {
      delete cfg.layouts[ws];
      changed = true;
    }
    if (cfg.lastWs === ws) {
      delete cfg.lastWs;
      changed = true;
    }
    if (cfg.lastKustom === ws) {
      delete cfg.lastKustom;
      changed = true;
    }
  }
  return changed ? savePresetDataO18(data) : false;
}

// ---------- daftar preset O18 ----------
const URUTAN_PRESET_O18 = ["siklus", "perencana", "pengawas", "kontraktor", "estimasi", "fokus-rab", "analisa", "qto", "multi-gedung", "dual-monitor"];

/**
 * Tujuh preset O18 dalam urutan tampilan. Kustom selalu terakhir dan bukan
 * preset statis (id-nya bukan id workspace nyata).
 */
export function listPresetsO18(): PresetInfoO18[] {
  const out: PresetInfoO18[] = [];
  for (const id of URUTAN_PRESET_O18) {
    const p = PRESET_MAP.get(id);
    if (p) out.push({ id, name: p.name, desc: p.desc, kustom: false });
  }
  out.push({ id: KUSTOM_O18, name: "Kustom", desc: "Susunan milik Anda: simpan, ganti nama, hapus", kustom: true });
  return out;
}

export function isPresetO18Id(id: string): boolean {
  return id === KUSTOM_O18 || URUTAN_PRESET_O18.includes(id);
}

export function presetO18Name(id: string): string {
  if (id === KUSTOM_O18) return "Kustom";
  const p = PRESET_MAP.get(id);
  if (p) return p.name;
  return layoutStore.get().custom.find((c) => c.id === id)?.name ?? id;
}

// ---------- bangun/pulihkan/terapkan ----------
/** Membangun preset murni dari definisi T/docking/presets + rekonsiliasi ke area/layar. */
export function buildPresetO18(id: string, ctx: PresetCtxO18 = {}): ResolvedPresetO18 {
  const ws = layoutStore.get().ws;
  if (id === KUSTOM_O18) {
    return { ok: false, id, ws, layout: M.clone(layoutStore.get().live[ws]), secondScreen: [], source: "kustom", fixes: [], notes: ["Kustom bukan preset statis: gunakan applyPresetO18 agar workspace pengguna dipilih"] };
  }
  const preset = PRESET_MAP.get(id);
  if (!preset) {
    return { ok: false, id, ws, layout: M.clone(layoutStore.get().live[ws]), secondScreen: [], source: "preset", fixes: [], notes: [`Preset ${id} tidak dikenal`] };
  }
  const raw = preset.build(presetCtx(ctx));
  const r = reconcileLayout(raw, areaOf(ctx), { valid: validFnO18(ctx), screens: screensOpt(ctx), currentScreen: ctx.currentScreen });
  return { ok: true, id, ws: id, layout: r.layout, secondScreen: secondScreenOfLayout(r.layout), source: "preset", fixes: r.fixes, notes: [] };
}

function pickCustomO18(configKey: string, custom: CustomWs[]): CustomWs | null {
  const { data } = loadPresetDataO18();
  const cfg = data.configs[configKey];
  const last = cfg?.lastKustom ?? cfg?.lastWs;
  const byLast = last ? custom.find((c) => c.id === last) : null;
  if (byLast) return byLast;
  return custom[custom.length - 1] ?? null;
}

/** Mengingat workspace Kustom terakhir untuk konfigurasi layar ini. */
export function rememberKustomO18(configKey: string, ws: string): boolean {
  if (!configKey || !ws) return false;
  const { data } = loadPresetDataO18();
  const cfg = data.configs[configKey] ?? { layouts: {} };
  data.configs[configKey] = { ...cfg, lastKustom: ws };
  return savePresetDataO18(data);
}

/**
 * Menentukan susunan final untuk satu preset TANPA mengubah state:
 * 1. bila ada susunan tersimpan untuk konfigurasi layar ini, pulihkan dengan aman;
 * 2. bila susunan tersimpan tidak sah/kosong, pakai susunan bawaan (data lama tetap);
 * 3. bila belum ada, bangun preset bawaan;
 * 4. Kustom memakai workspace pengguna terakhir untuk konfigurasi ini.
 */
export function resolvePresetO18(id: string, ctx: PresetCtxO18 = {}): ResolvedPresetO18 {
  const key = screenConfigKeyO18(ctx.screens);
  const s = layoutStore.get();
  const valid = validFnO18(ctx);
  const area = areaOf(ctx);
  const screens = screensOpt(ctx);
  const opts = { valid, screens, currentScreen: ctx.currentScreen };

  if (id === KUSTOM_O18) {
    const c = pickCustomO18(key, s.custom);
    if (!c) {
      const kosong: ResolvedPresetO18 = { ok: false, id, ws: s.ws, layout: M.clone(s.live[s.ws]), secondScreen: [], source: "kustom", fixes: [], notes: ["Belum ada workspace Kustom. Simpan susunan ini dulu (Simpan Workspace)."] };
      return kosong;
    }
    const saved = layoutSavedO18(key, c.id);
    if (saved) {
      const r = restoreLayout(saved, area, opts);
      if (meaningful(r.layout)) return { ok: true, id, ws: c.id, layout: r.layout, secondScreen: secondScreenOfLayout(r.layout), source: "kustom", fixes: r.fixes, notes: [] };
    }
    const r2 = reconcileLayout(s.live[c.id] ?? c.saved, area, opts);
    return { ok: true, id, ws: c.id, layout: r2.layout, secondScreen: secondScreenOfLayout(r2.layout), source: "kustom", fixes: r2.fixes, notes: [] };
  }

  const preset = PRESET_MAP.get(id);
  if (!preset) {
    return { ok: false, id, ws: s.ws, layout: M.clone(s.live[s.ws]), secondScreen: [], source: "preset", fixes: [], notes: [`Preset ${id} tidak dikenal`] };
  }
  const saved = layoutSavedO18(key, id);
  if (saved) {
    const r = restoreLayout(saved, area, opts);
    if (meaningful(r.layout)) return { ok: true, id, ws: id, layout: r.layout, secondScreen: secondScreenOfLayout(r.layout), source: "tersimpan", fixes: r.fixes, notes: [] };
    const fallback = buildPresetO18(id, ctx);
    return { ...fallback, source: "pulih", fixes: [...r.fixes, ...fallback.fixes], notes: ["Susunan tersimpan kosong/tidak sah; dipakai susunan bawaan (data lama tidak dihapus)"] };
  }
  return buildPresetO18(id, ctx);
}

/**
 * Menerapkan preset/workspace pada layoutStore.
 * - Menyimpan susunan SEMUA workspace yang sedang hidup untuk konfigurasi layar sebelumnya.
 * - Tidak pernah menyentuh data proyek, workspace lain yang tidak dipilih, atau custom list.
 * - Kustom tanpa workspace pengguna = penolakan jujur tanpa perubahan.
 */
export function applyPresetO18(id: string, ctx: PresetCtxO18 = {}): ApplyPresetO18Result {
  const key = screenConfigKeyO18(ctx.screens);
  const s0 = layoutStore.get();

  // 1) ingat susunan sekarang untuk konfigurasi layar tempat ia dibuat
  const { data } = loadPresetDataO18();
  const prevKey = data.lastKey ?? key;
  snapshotLiveO18(data, prevKey);
  const cfg0 = data.configs[prevKey] ?? { layouts: {} };
  data.configs[prevKey] = { ...cfg0, lastWs: s0.ws };
  data.lastKey = key;
  savePresetDataO18(data);

  // 2) tentukan susunan tujuan (fungsi murni terhadap data yang baru disimpan)
  const res = resolvePresetO18(id, ctx);
  if (!res.ok) {
    return { ok: false, id, ws: s0.ws, layout: M.clone(s0.live[s0.ws]), secondScreen: [], source: res.source, fixes: res.fixes, reason: res.notes[0] ?? "Preset tidak dapat diterapkan" };
  }
  if (res.ws !== s0.ws) switchWorkspace(res.ws, { hasSchedule: ctx.hasSchedule });
  const cur = layoutStore.get();
  // Workspace yang sama pada konfigurasi layar yang sama = tidak ada reset: sama seperti
  // switchWorkspace yang menolak ganti ke workspace aktif. Penyimpanan penuh/tiada tidak
  // boleh mengembalikan susunan pengguna ke bawaan. Saat konfigurasi layar BERUBAH,
  // susunan milik konfigurasi baru tetap dipulihkan walau workspace-nya sama.
  if ((res.ws !== s0.ws || prevKey !== key) && !deepEqual(cur.live[res.ws], res.layout)) layoutStore.set({ live: { ...cur.live, [res.ws]: res.layout }, flyout: null });
  liveOwnerO18.set(res.ws, key);

  // 3) ingat pilihan terakhir. Susunan "pulih" TIDAK menimpa data tersimpan yang tidak sah.
  const { data: d2 } = loadPresetDataO18();
  const cfg2 = d2.configs[key] ?? { layouts: {} };
  if (res.source !== "pulih") cfg2.layouts = { ...cfg2.layouts, [res.ws]: M.clone(res.layout) };
  cfg2.lastWs = res.ws;
  if (isCustomWs(res.ws)) cfg2.lastKustom = res.ws;
  d2.configs[key] = cfg2;
  d2.lastKey = key;
  savePresetDataO18(d2);

  return { ok: true, id, ws: res.ws, layout: res.layout, secondScreen: res.secondScreen, source: res.source, fixes: res.fixes };
}

/**
 * Rekonsiliasi saat konfigurasi layar berubah (monitor dilepas/dipasang, DPI berubah).
 * Susunan konfigurasi lama disimpan dulu; susunan konfigurasi baru dipulihkan bila pernah
 * diingat, selain itu layout sekarang direkonsiliasi aman (panel tidak dihapus, hanya tag
 * layar hilang dan geometri dijepit); hasilnya diingat untuk konfigurasi baru.
 */
export function syncScreensO18(screens: readonly ScreenO18[], area?: { w: number; h: number }, opts: { currentScreen?: string; valid?: (panel: string) => boolean } = {}): SyncScreensO18Result {
  const key = screenConfigKeyO18(screens);
  const { data } = loadPresetDataO18();
  const prevKey = data.lastKey ?? key;
  if (data.lastKey === key) return { configKey: key, prevKey, changed: false, fixes: [] };

  const s0 = layoutStore.get();
  const ws = s0.ws;
  const valid = opts.valid ?? ((p: string) => PANEL_MAP.has(p));
  const screenIds = screens.map((s) => s.id);

  // 1) simpan susunan konfigurasi lama ke pemiliknya masing-masing
  snapshotLiveO18(data, prevKey);
  const cfg0 = data.configs[prevKey] ?? { layouts: {} };
  data.configs[prevKey] = { ...cfg0, lastWs: ws };

  // 2) pulihkan susunan yang diingat untuk konfigurasi baru bila ada; selain itu
  //    rekonsiliasi susunan sekarang (tag layar hilang = float ditarik, geometri dijepit).
  const saved = data.configs[key]?.layouts?.[ws];
  let final = s0.live[ws];
  let fixes: string[] = [];
  const diRestore = saved ? restoreLayout(saved, area, { valid, screens: screenIds, currentScreen: opts.currentScreen }) : null;
  if (diRestore && meaningful(diRestore.layout)) {
    final = diRestore.layout;
    fixes = diRestore.fixes;
  } else {
    const r = reconcileLayout(s0.live[ws], area, { valid, screens: screenIds, currentScreen: opts.currentScreen });
    final = r.layout;
    fixes = r.fixes;
  }
  if (!deepEqual(s0.live[ws], final)) layoutStore.set({ live: { ...s0.live, [ws]: final }, hist: [...s0.hist.slice(-24), s0.live[ws]] });
  liveOwnerO18.set(ws, key);

  // 3) ingat hasil untuk konfigurasi baru (konfigurasi lama tetap utuh)
  const cfg1 = data.configs[key] ?? { layouts: {} };
  cfg1.lastWs = ws;
  cfg1.layouts = { ...cfg1.layouts, [ws]: M.clone(final) };
  data.configs[key] = cfg1;
  data.lastKey = key;
  savePresetDataO18(data);
  return { configKey: key, prevKey, changed: !deepEqual(s0.live[ws], final), fixes };
}

// ---------- workspace Kustom (membungkus API state/layout.ts) ----------
export function listKustomO18(): { id: string; name: string }[] {
  return layoutStore.get().custom.map((c) => ({ id: c.id, name: c.name }));
}

/** Menyimpan susunan sekarang sebagai workspace Kustom baru dan mengingatnya untuk layar ini. */
export function saveKustomO18(name: string, ctx: PresetCtxO18 = {}): string {
  const id = saveWorkspaceAs(name);
  const key = screenConfigKeyO18(ctx.screens);
  rememberWsO18(key, id);
  rememberKustomO18(key, id);
  rememberLayoutO18(key, id, layoutStore.get().live[id]);
  return id;
}

/** Memperbarui workspace Kustom aktif dengan susunannya sekarang. false bila bukan kustom. */
export function updateKustomO18(ctx: PresetCtxO18 = {}): boolean {
  const s = layoutStore.get();
  if (!isCustomWs(s.ws)) return false;
  const ok = saveWorkspace();
  if (ok) {
    const key = screenConfigKeyO18(ctx.screens);
    rememberWsO18(key, s.ws);
    rememberKustomO18(key, s.ws);
    rememberLayoutO18(key, s.ws, s.live[s.ws]);
  }
  return ok;
}

export function renameKustomO18(id: string, name: string): boolean {
  if (!layoutStore.get().custom.some((c) => c.id === id)) return false;
  renameWorkspace(id, name);
  return true;
}

/** Menghapus workspace Kustom (aksi pengguna) beserta ingatannya; konfigurasi lain tetap. */
export function deleteKustomO18(id: string): boolean {
  if (!layoutStore.get().custom.some((c) => c.id === id)) return false;
  deleteWorkspace(id);
  liveOwnerO18.delete(id);
  forgetWorkspaceO18(id);
  return true;
}
