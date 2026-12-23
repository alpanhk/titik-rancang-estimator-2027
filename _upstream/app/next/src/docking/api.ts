// O12 DOCKING API — aksi panel yang semantiknya BERBEDA JELAS satu sama lain.
//
//   dock      : menaruh panel ke pohon workspace (bukan floating, bukan auto-hide).
//   float     : melepas panel menjadi jendela mengambang DI DALAM jendela induk.
//   autoHide  : melipat panel ke strip tepi; isinya muncul sebagai flyout.
//   pin       : mengunci panel agar tetap terbuka di workspace; menolak float/auto-hide.
//   maximize  : hanya status tampilan (satu grup memenuhi area), tidak memindah panel.
//   detach    : mengeluarkan panel dari layout ini (handoff, mis. jendela OS O15),
//               mempertahankan memori posisi agar bisa dikembalikan, tanpa menyentuh data.
//
// Semua fungsi murni: masukan tidak diubah, hasil adalah Layout baru. Tanpa React/DOM.
// Semantik tiap verb diuji di agen/O3/o12-docking.test.mjs.

import * as M from "./model";
import {
  clamp, fitRect, num,
  FLYOUT_MARGIN, MIN_FLOAT_H, MIN_FLOAT_W,
  type RectLike,
} from "./geometry";
import type { AutoHide, EdgeZone, FloatWin, GroupNode, Layout, LayoutNode, Rect, Side, Zone } from "./model";

export interface Refusal {
  panel: string;
  reason: string;
}
export interface OpResult {
  layout: Layout;
  changed: boolean;
  refused: Refusal[];
}
export interface ReconcileResult {
  layout: Layout;
  changed: boolean;
  fixes: string[];
}
export interface Area {
  w: number;
  h: number;
}
export interface ReconcileOpts {
  /** Saring id panel yang tidak dikenal (mis. layout tersimpan dari versi lama). */
  valid?: (panel: string) => boolean;
  /** Daftar id layar yang tersedia sekarang; float dengan layar hilang ditarik kembali. */
  screens?: readonly string[];
  /** Layar aktif saat ini (dicatat untuk integrasi O15; tidak mengubah rect). */
  currentScreen?: string;
  /** devicePixelRatio saat ini. Rect disimpan dalam piksel CSS sehingga DPI tidak menskalakan ulang. */
  dpr?: number;
  minFloatW?: number;
  minFloatH?: number;
}
export interface DockTarget {
  /** Sisi tujuan. "center" hanya bermakna bila gid menunjuk grup. */
  zone: Zone;
  /** Grup acuan; tanpa gid berarti sisi workspace. */
  gid?: string;
  ratio?: number;
}
/** Rect floating + tag layar opsional (dipakai kontrak multi-monitor O15). */
export type FloatRect = Partial<Rect> & { screen?: string };
export interface DockHistory {
  past: Layout[];
  present: Layout;
  future: Layout[];
  limit: number;
}
export type DockAction =
  | { kind: "dock"; panels: string[]; target?: DockTarget; ratio?: number }
  | { kind: "float"; panels: string[]; rect?: FloatRect; area?: Area }
  | { kind: "autohide"; panels: string[]; side?: Side; size?: number; area?: Area }
  | { kind: "pin"; panels: string[] }
  | { kind: "unpin"; panels: string[] }
  | { kind: "maximize"; gid: string | null; on?: boolean }
  | { kind: "detach"; panels: string[] };

// ---------- util kecil ----------
const clampRatio = (v: unknown, d = 0.5) => clamp(num(v, d), 0.05, 0.95);
const uniq = <T,>(xs: readonly T[]): T[] => [...new Set(xs)];

/** Perbandingan struktur yang tidak peduli urutan kunci objek. */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null || typeof a !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  for (const k of new Set([...Object.keys(ao), ...Object.keys(bo)])) if (!deepEqual(ao[k], bo[k])) return false;
  return true;
}

const mk = (before: Layout, layout: Layout, refused: Refusal[]): OpResult => ({ layout, changed: !deepEqual(before, layout), refused });

function cleanPanels(panels: readonly string[] | undefined, refused: Refusal[]): string[] {
  const out: string[] = [];
  for (const p of panels ?? []) {
    if (typeof p !== "string" || !p) {
      refused.push({ panel: String(p), reason: "id panel kosong" });
      continue;
    }
    if (!out.includes(p)) out.push(p);
  }
  return out;
}

const sameRect = (a: RectLike, b: RectLike) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

function normalizeRect(r: Partial<Rect> | null | undefined, area?: Area): Rect {
  const raw = { x: Math.max(0, num(r?.x, 32)), y: Math.max(0, num(r?.y, 48)), w: Math.max(1, num(r?.w, 480)), h: Math.max(1, num(r?.h, 340)) };
  if (area && area.w >= 1 && area.h >= 1) return fitRect(raw, area);
  const s = { w: Math.max(MIN_FLOAT_W, raw.w), h: Math.max(MIN_FLOAT_H, raw.h) };
  return { x: raw.x, y: raw.y, ...s };
}

// ---------- normalisasi struktur ----------
function cleanGroup(raw: unknown, valid: (p: string) => boolean): GroupNode | null {
  if (!raw || typeof raw !== "object") return null;
  const g = raw as Record<string, unknown>;
  const tabsIn = Array.isArray(g.tabs) ? g.tabs : [];
  const tabs = uniq(tabsIn.filter((t): t is string => typeof t === "string" && t.length > 0 && valid(t)));
  if (!tabs.length) return null;
  const id = typeof g.id === "string" && g.id ? g.id : M.nid("g");
  return { type: "group", id, tabs, active: typeof g.active === "string" && tabs.includes(g.active) ? g.active : tabs[0] };
}

function alignSizes(raw: unknown, n: number): number[] {
  const src = Array.isArray(raw) ? raw : [];
  const out = Array.from({ length: n }, (_, i) => {
    const v = num(src[i], NaN);
    return Number.isFinite(v) && v > 0 ? v : 1;
  });
  const sum = out.reduce((a, b) => a + b, 0) || 1;
  return Math.abs(sum - 100) > 1e-6 ? out.map((v) => (v / sum) * 100) : out;
}

function cleanNode(raw: unknown, valid: (p: string) => boolean): LayoutNode | null {
  if (!raw || typeof raw !== "object") return null;
  const n = raw as Record<string, unknown>;
  if (n.type === "group") return cleanGroup(n, valid);
  if (n.type === "split") {
    const kids = (Array.isArray(n.children) ? n.children : []).map((c) => cleanNode(c, valid)).filter((c): c is LayoutNode => !!c);
    if (!kids.length) return null;
    if (kids.length === 1) return kids[0];
    return {
      type: "split",
      id: typeof n.id === "string" && n.id ? n.id : M.nid("s"),
      dir: n.dir === "col" ? "col" : "row",
      children: kids,
      sizes: alignSizes(n.sizes, kids.length),
    };
  }
  return null;
}

function normalizeStructure(l: Layout, valid: (p: string) => boolean): string[] {
  const fixes: string[] = [];
  const root0 = l.root;
  l.root = cleanNode(l.root, valid);
  if (!deepEqual(root0, l.root)) fixes.push("pohon layout diperbaiki");

  // Satu panel hanya boleh berada di satu tempat: urutan kemenangan = docked, float, auto-hide.
  const seen = new Set<string>();
  const take = (tabs: string[]): string[] => {
    const out: string[] = [];
    for (const t of tabs) if (!seen.has(t)) { seen.add(t); out.push(t); }
    return out;
  };
  M.dockedGroups(l.root).forEach((g) => {
    const t = take(g.tabs);
    if (t.length !== g.tabs.length) fixes.push(`tab ganda pada grup ${g.id}`);
    g.tabs = t;
    if (!g.tabs.includes(g.active)) g.active = g.tabs[0] ?? "";
  });

  const floatsIn = Array.isArray(l.floats) ? l.floats : [];
  const floats: FloatWin[] = [];
  for (const raw of floatsIn) {
    const r = raw as unknown as Record<string, unknown>;
    if (!r || typeof r !== "object") continue;
    const g = cleanGroup(r.group, valid);
    if (!g) continue;
    const f: FloatWin = {
      id: typeof r.id === "string" && r.id ? r.id : M.nid("f"),
      x: Math.max(0, num(r.x, 32)),
      y: Math.max(0, num(r.y, 48)),
      w: Math.max(1, num(r.w, 480)),
      h: Math.max(1, num(r.h, 340)),
      z: Math.max(0, Math.round(num(r.z, floats.length + 1))),
      group: g,
    };
    if (r.max === true) f.max = true;
    if (typeof r.screen === "string" && r.screen) f.screen = r.screen;
    floats.push(f);
  }
  // dedupe tab float terhadap docked dan antar-float
  const kept: FloatWin[] = [];
  for (const f of floats) {
    const t = take(f.group.tabs);
    if (!t.length) continue;
    f.group.tabs = t;
    if (!t.includes(f.group.active)) f.group.active = t[0];
    kept.push(f);
  }
  if (!deepEqual(floatsIn, kept)) fixes.push("daftar floating diperbaiki");
  l.floats = kept;

  // Id grup/jendela harus unik agar React key dan pencarian grup tidak ambigu.
  const usedG = new Set<string>();
  M.dockedGroups(l.root).forEach((g) => {
    if (usedG.has(g.id)) {
      g.id = M.nid("g");
      fixes.push("id grup ganda diperbaiki");
    }
    usedG.add(g.id);
  });
  const usedF = new Set<string>();
  l.floats.forEach((f) => {
    if (usedG.has(f.group.id)) {
      f.group.id = M.nid("g");
      fixes.push("id grup float ganda diperbaiki");
    }
    usedG.add(f.group.id);
    if (usedF.has(f.id)) {
      f.id = M.nid("f");
      fixes.push("id float ganda diperbaiki");
    }
    usedF.add(f.id);
  });

  const ahIn = Array.isArray(l.autohide) ? l.autohide : [];
  const ahSeen = new Set<string>();
  const ah: AutoHide[] = [];
  for (const raw of ahIn) {
    const a = raw as unknown as Record<string, unknown>;
    if (!a || typeof a.panel !== "string" || !valid(a.panel) || seen.has(a.panel) || ahSeen.has(a.panel)) continue;
    if (a.side !== "left" && a.side !== "right" && a.side !== "bottom") continue;
    ahSeen.add(a.panel);
    ah.push({ panel: a.panel, side: a.side, size: Math.max(1, num(a.size, 300)) });
  }
  if (!deepEqual(ahIn, ah)) fixes.push("strip auto-hide diperbaiki");
  l.autohide = ah;
  M.cleanup(l);

  // Pin hanya bermakna untuk panel yang benar-benar ter-dock di workspace.
  const docked = new Set(M.dockedGroups(l.root).flatMap((g) => g.tabs));
  const pinIn = Array.isArray(l.pinned) ? l.pinned : [];
  const pinned = uniq(pinIn.filter((p): p is string => typeof p === "string" && valid(p) && docked.has(p)));
  if (!deepEqual(pinIn, pinned)) fixes.push("daftar pin diperbaiki");
  l.pinned = pinned;

  // Maksimalkan: satu saja, dan rujukannya harus ada.
  const dockedIds = new Set(M.dockedGroups(l.root).map((g) => g.id));
  if (typeof l.max !== "string" || !dockedIds.has(l.max)) {
    if (l.max !== null) fixes.push("status maksimalkan direset");
    l.max = null;
  }
  const firstMaxFloat = l.floats.find((f) => f.max) ?? null;
  if (l.max !== null) l.floats.forEach((f) => { if (f.max) delete f.max; });
  else if (firstMaxFloat) l.floats.forEach((f) => { if (f !== firstMaxFloat && f.max) delete f.max; });

  // Memori posisi: hanya angka nyata.
  const memIn = l.mem && typeof l.mem === "object" ? l.mem : {};
  const mem: Record<string, Rect> = {};
  for (const [k, v] of Object.entries(memIn)) {
    if (!valid(k) || !v || typeof v !== "object") continue;
    const r = v as Partial<Rect>;
    const x = num(r.x, NaN);
    const y = num(r.y, NaN);
    const w = num(r.w, NaN);
    const h = num(r.h, NaN);
    if (![x, y, w, h].every(Number.isFinite)) continue;
    mem[k] = { x, y, w: Math.max(1, w), h: Math.max(1, h) };
  }
  l.mem = mem;
  return fixes;
}

// ---------- rekonsiliasi geometri (resize / DPI / monitor lepas) ----------
function reconcileGeometry(l: Layout, area: Area, opts: ReconcileOpts, fixes: string[]): void {
  if (!(area.w >= 1) || !(area.h >= 1)) return; // area tersembunyi: jangan hancurkan layout
  const minW = Math.max(1, opts.minFloatW ?? MIN_FLOAT_W);
  const minH = Math.max(1, opts.minFloatH ?? MIN_FLOAT_H);
  const screens = opts.screens;
  l.floats.forEach((f) => {
    if (screens && f.screen && !screens.includes(f.screen)) {
      fixes.push(`float ${f.id}: layar ${f.screen} hilang → ditarik ke layar aktif`);
      delete f.screen;
    }
    const r = fitRect(f, area, minW, minH);
    if (!sameRect(f, r)) {
      Object.assign(f, r);
      fixes.push(`float ${f.id}: dijepit ke area ${area.w}×${area.h}`);
    }
    if (!f.max) f.group.tabs.forEach((t) => { l.mem[t] = { x: f.x, y: f.y, w: f.w, h: f.h }; });
    else f.group.tabs.forEach((t) => { if (!l.mem[t]) l.mem[t] = { x: f.x, y: f.y, w: f.w, h: f.h }; });
  });
  for (const [panel, r] of Object.entries(l.mem)) {
    const nr = fitRect(r, area, minW, minH);
    if (!sameRect(r, nr)) {
      l.mem[panel] = nr;
      fixes.push(`memori ${panel}: dijepit`);
    }
  }
  l.autohide.forEach((a) => {
    const hi = Math.max(1, (a.side === "bottom" ? area.h - 32 : area.w - FLYOUT_MARGIN));
    const lo = Math.min(120, hi);
    const size = clamp(a.size, lo, hi);
    if (size !== a.size) {
      a.size = size;
      fixes.push(`auto-hide ${a.panel}: ukuran dijepit`);
    }
  });
}

/** Normalisasi + penjepitan layout terhadap area saat ini (resize, DPI, monitor lepas). */
export function reconcileLayout(input: Layout, area?: Area, opts: ReconcileOpts = {}): ReconcileResult {
  const src = input && typeof input === "object" ? input : M.emptyLayout();
  const l = M.clone(src) as Layout;
  const fixes = normalizeStructure(l, opts.valid ?? (() => true));
  if (area) reconcileGeometry(l, area, opts, fixes);
  return { layout: l, changed: !deepEqual(input, l), fixes };
}

/** Memulihkan layout tersimpan (termasuk versi lama/rusak sebagian) tanpa reset data. */
export function restoreLayout(saved: unknown, area?: Area, opts: ReconcileOpts = {}): ReconcileResult {
  const base: Layout = M.emptyLayout();
  if (saved && typeof saved === "object") {
    const s = saved as Record<string, unknown>;
    if ("root" in s) base.root = s.root as LayoutNode;
    if ("floats" in s) base.floats = s.floats as FloatWin[];
    if ("autohide" in s) base.autohide = s.autohide as AutoHide[];
    if ("max" in s) base.max = (typeof s.max === "string" ? s.max : null) as string | null;
    if ("mem" in s) base.mem = s.mem as Record<string, Rect>;
    if ("pinned" in s) base.pinned = s.pinned as string[];
  }
  return reconcileLayout(base, area, opts);
}

// ---------- operasi panel ----------
function removeEverywhere(l: Layout, panel: string, keepPin: boolean): void {
  for (const g of M.allGroups(l)) {
    const i = g.tabs.indexOf(panel);
    if (i < 0) continue;
    const f = M.floatOf(l, g.id);
    if (f && (!f.max || !l.mem[panel])) l.mem[panel] = { x: f.x, y: f.y, w: f.w, h: f.h };
    g.tabs.splice(i, 1);
    if (g.active === panel) g.active = g.tabs[Math.max(0, i - 1)] ?? g.tabs[0] ?? "";
  }
  l.autohide = (l.autohide ?? []).filter((a) => a.panel !== panel);
  if (!keepPin) l.pinned = (l.pinned ?? []).filter((p) => p !== panel);
}

const prep = (l: Layout): Layout => reconcileLayout(l).layout;

/** Lokasi sebuah panel sekarang. */
export function layoutLocation(l: Layout, panel: string): "docked" | "float" | "autohide" | "none" {
  if (M.dockedGroups(l.root).some((g) => g.tabs.includes(panel))) return "docked";
  if ((l.floats ?? []).some((f) => f.group.tabs.includes(panel))) return "float";
  if ((l.autohide ?? []).some((a) => a.panel === panel)) return "autohide";
  return "none";
}
export const isPinned = (l: Layout, panel: string): boolean => (l.pinned ?? []).includes(panel);

/** DOCK: pindahkan panel ke pohon workspace (sisi/grup tertentu). */
export function dock(l: Layout, panels: string[], target?: DockTarget, ratio?: number): OpResult {
  const refused: Refusal[] = [];
  const ids = cleanPanels(panels, refused);
  if (!ids.length) return { layout: l, changed: false, refused };
  const out = prep(l);
  if (target?.gid && !M.findGroup(out, target.gid)) {
    ids.forEach((p) => refused.push({ panel: p, reason: `grup tujuan ${target.gid} tidak ditemukan` }));
    return { layout: l, changed: false, refused };
  }
  const zone: Zone = target?.zone ?? "right";
  const t: M.Target = target?.gid
    ? { kind: "group", gid: target.gid, zone }
    : { kind: "root", zone: zone === "center" ? "left" : (zone as EdgeZone) };
  // movePanels sudah melepas panel dari grup/float/auto-hide asal, termasuk saat
  // target adalah grup asal panel itu sendiri (tidak boleh ada panel hilang).
  M.movePanels(out, ids, t, clampRatio(ratio ?? target?.ratio), ids[0]);
  M.cleanup(out);
  const g = M.groupOf(out, ids[0]);
  if (g) g.active = ids[0];
  return mk(l, out, refused);
}

/** FLOAT: jadikan panel jendela mengambang di dalam area kerja. */
export function float(l: Layout, panels: string[], rect?: FloatRect, area?: Area): OpResult {
  const refused: Refusal[] = [];
  const ids = cleanPanels(panels, refused);
  if (!ids.length) return { layout: l, changed: false, refused };
  const out = prep(l);
  const pinned = new Set(out.pinned ?? []);
  const allowed = ids.filter((p) => {
    if (!pinned.has(p)) return true;
    refused.push({ panel: p, reason: "panel dipin: lepas pin dulu sebelum float" });
    return false;
  });
  if (!allowed.length) return { layout: l, changed: false, refused };
  const base = rect ? normalizeRect(rect, area) : undefined;
  const host = out.floats.find((f) => f.group.tabs.includes(allowed[0]));
  if (host && allowed.every((p) => host.group.tabs.includes(p))) {
    if (base) {
      Object.assign(host, base);
      if (rect?.screen) host.screen = rect.screen;
      host.group.tabs.forEach((t) => { out.mem[t] = { ...base }; });
    }
    return mk(l, out, refused);
  }
  allowed.forEach((p) => removeEverywhere(out, p, true));
  M.cleanup(out);
  const n = out.floats.length;
  const r = base ?? normalizeRect({ x: 32 + n * 24, y: 48 + n * 24, w: 480, h: 340 }, area);
  M.movePanels(out, allowed, { kind: "float", rect: r }, 0.5, allowed[0]);
  M.cleanup(out);
  if (rect?.screen) {
    const made = out.floats.find((f) => f.group.tabs.includes(allowed[0]));
    if (made) made.screen = rect.screen;
  }
  return mk(l, out, refused);
}

/** AUTO-HIDE: lipat panel ke strip tepi; isinya tampil sebagai flyout. */
export function autoHide(l: Layout, panels: string[], side: Side = "left", size = 300, area?: Area): OpResult {
  const refused: Refusal[] = [];
  const ids = cleanPanels(panels, refused);
  if (!ids.length) return { layout: l, changed: false, refused };
  const out = prep(l);
  const pinned = new Set(out.pinned ?? []);
  const allowed = ids.filter((p) => {
    if (!pinned.has(p)) return true;
    refused.push({ panel: p, reason: "panel dipin: lepas pin dulu sebelum auto-hide" });
    return false;
  });
  if (!allowed.length) return { layout: l, changed: false, refused };
  const hi = Math.max(1, area ? (side === "bottom" ? area.h - 32 : area.w - FLYOUT_MARGIN) : 4000);
  const lo = Math.min(120, hi);
  const s = clamp(num(size, 300), lo, hi);
  allowed.forEach((p) => removeEverywhere(out, p, true));
  M.cleanup(out);
  M.toAutoHide(out, allowed, side, s);
  return mk(l, out, refused);
}

/** PIN: pastikan panel terbuka dan ter-dock, lalu kunci agar tidak bisa di-float/auto-hide. */
export function pin(l: Layout, panels: string[]): OpResult {
  const refused: Refusal[] = [];
  const ids = cleanPanels(panels, refused);
  if (!ids.length) return { layout: l, changed: false, refused };
  let out = prep(l);
  const open = ids.filter((p) => {
    if (M.isOpen(out, p)) return true;
    refused.push({ panel: p, reason: "panel tidak terbuka: buka dulu sebelum dipin" });
    return false;
  });
  const docked = new Set(M.dockedGroups(out.root).flatMap((g) => g.tabs));
  const needDock = open.filter((p) => !docked.has(p));
  if (needDock.length) {
    const r = dock(out, needDock, { zone: "right", ratio: 0.25 });
    out = r.layout;
    refused.push(...r.refused);
  }
  out.pinned = uniq([...(out.pinned ?? []), ...open]);
  return mk(l, out, refused);
}

/** UNPIN: lepas kunci; posisi panel tidak berubah. */
export function unpin(l: Layout, panels: string[]): OpResult {
  const refused: Refusal[] = [];
  const ids = cleanPanels(panels, refused);
  if (!ids.length) return { layout: l, changed: false, refused };
  const out = prep(l);
  out.pinned = (out.pinned ?? []).filter((p) => !ids.includes(p));
  return mk(l, out, refused);
}

/** MAXIMIZE: satu grup memenuhi area (docked) atau satu float penuh. Tidak memindah panel. */
export function maximize(l: Layout, gid: string | null, on = true): OpResult {
  const out = prep(l);
  if (gid === null) {
    out.max = null;
    out.floats.forEach((f) => { delete f.max; });
    return mk(l, out, []);
  }
  const g = M.findGroup(out, gid);
  if (!g) return { layout: l, changed: false, refused: [{ panel: gid, reason: "grup tidak ditemukan" }] };
  const f = M.floatOf(out, gid);
  if (on) {
    out.max = f ? null : gid;
    out.floats.forEach((x) => { if (x === f) x.max = true; else delete x.max; });
  } else if (f) delete f.max;
  else if (out.max === gid) out.max = null;
  return mk(l, out, []);
}

/** Toggle maksimalkan untuk grup (docked atau floating). */
export function toggleMaximize(l: Layout, gid: string): OpResult {
  const out = prep(l);
  const f = out.floats.find((x) => x.group.id === gid);
  const on = f ? !f.max : out.max !== gid;
  return maximize(out, gid, on);
}

/** DETACH: keluarkan panel dari layout ini sambil menyimpan memori posisi (handoff ke host lain). */
export function detach(l: Layout, panels: string[]): OpResult {
  const refused: Refusal[] = [];
  const ids = cleanPanels(panels, refused);
  if (!ids.length) return { layout: l, changed: false, refused };
  const out = prep(l);
  ids.forEach((p) => removeEverywhere(out, p, false));
  M.cleanup(out);
  return mk(l, out, refused);
}

/** Dispatcher tunggal untuk integrasi (A12/O15). */
export function applyDockAction(l: Layout, a: DockAction, area?: Area): OpResult {
  switch (a.kind) {
    case "dock": return dock(l, a.panels, a.target, a.ratio);
    case "float": return float(l, a.panels, a.rect, a.area ?? area);
    case "autohide": return autoHide(l, a.panels, a.side, a.size, a.area ?? area);
    case "pin": return pin(l, a.panels);
    case "unpin": return unpin(l, a.panels);
    case "maximize": return maximize(l, a.gid, a.on);
    case "detach": return detach(l, a.panels);
  }
}

// ---------- riwayat layout (untuk "pulihkan layout lama") ----------
export function createHistory(present: Layout, limit = 25): DockHistory {
  return { past: [], present: M.clone(present), future: [], limit: Math.max(1, Math.floor(limit)) };
}
export function commitHistory(h: DockHistory, next: Layout): DockHistory {
  const n = M.clone(next);
  if (deepEqual(n, h.present)) return h;
  return { past: [...h.past, h.present].slice(-h.limit), present: n, future: [], limit: h.limit };
}
export function undoHistory(h: DockHistory): DockHistory {
  const prev = h.past[h.past.length - 1];
  if (!prev) return h;
  return { past: h.past.slice(0, -1), present: M.clone(prev), future: [h.present, ...h.future].slice(0, h.limit), limit: h.limit };
}
export function redoHistory(h: DockHistory): DockHistory {
  const next = h.future[0];
  if (!next) return h;
  return { past: [...h.past, h.present].slice(-h.limit), present: M.clone(next), future: h.future.slice(1), limit: h.limit };
}
export const canUndo = (h: DockHistory): boolean => h.past.length > 0;
export const canRedo = (h: DockHistory): boolean => h.future.length > 0;
