"use client";
// LAYOUT STATE + WORKSPACE MANAGER. Hanya berisi susunan panel/ribbon — tidak ada data proyek di sini.
import { createStore, uid, useStore } from "@/core/store";
import * as M from "@/docking/model";
import type { Layout, Rect, Side, Target } from "@/docking/model";
import { PRESET_MAP, PRESETS } from "@/docking/presets";
import { PANEL_MAP, PANELS } from "@/registry/meta";

export interface CustomWs {
  id: string;
  name: string;
  saved: Layout;
}
export interface LayoutState {
  ws: string;
  live: Record<string, Layout>;
  custom: CustomWs[];
  ribbonTab: string;
  /** Versi susunan bawaan; naik bila susunan pabrik dirapikan. */
  v?: number;
  ribbonCollapsed: boolean;
  /** false = ribbon klasik multi-baris (bawaan utama); true = ribbon satu baris ringkas (opsional) */
  ribbonCompact: boolean;
  locked: boolean;
  focus: string | null;
  flyout: string | null;
  hint: boolean;
  hist: Layout[];
}

const valid = (id: string) => PANEL_MAP.has(id);
const buildWs = (id: string, custom: CustomWs[]): Layout => {
  const c = custom.find((x) => x.id === id);
  if (c) return M.clone(c.saved);
  return (PRESET_MAP.get(id) ?? PRESETS[0]).build();
};

const VERSI_SUSUNAN = 3, DIRAPIKAN = new Set(["siklus", "perencana", "pengawas", "kontraktor", "lapor"]);
export const layoutStore = createStore<LayoutState>(
  { ws: "siklus", live: {}, custom: [], ribbonTab: "proyek", ribbonCollapsed: false, ribbonCompact: false, locked: false, focus: "doc.siklus", flyout: null, hint: true, hist: [] },
  "tr.layout.v1",
  (s) => {
    const { hist: _h, ...rest } = s;
    void _h;
    return rest;
  },
);

(function boot() {
  const s = layoutStore.get();
  const live: Record<string, Layout> = {};
  // Susunan bawaan yang dirapikan dibangun ulang satu kali; workspace buatan pengguna tidak disentuh.
  const lama = s.v !== VERSI_SUSUNAN;
  Object.entries(s.live || {}).forEach(([k, l]) => {
    if (lama && DIRAPIKAN.has(k)) return;
    try {
      live[k] = M.sanitize(l, valid);
    } catch {
      /* layout rusak → dibangun ulang */
    }
  });
  let ws = s.ws;
  // Pertama kali dibuka di layar sempit: RAB penuh, panel lain di tepi, ribbon terlipat. Pilihan pengguna sesudahnya tidak disentuh.
  const small = typeof window !== "undefined" && window.innerWidth < 760 && !Object.keys(live).length;
  if (small) { ws = "siklus"; layoutStore.set({ ribbonCollapsed: true }); }
  if (!PRESET_MAP.has(ws) && !s.custom.some((c) => c.id === ws)) ws = "estimasi";
  if (!live[ws]) live[ws] = buildWs(ws, s.custom);
  layoutStore.set({ live, ws, hist: [], v: VERSI_SUSUNAN, ...(lama ? { ribbonTab: "proyek", focus: M.allGroups(live[ws])[0]?.active ?? null } : {}) });
})();

export const useLayout = () => useStore(layoutStore, (s) => s.live[s.ws]);
export const useLayoutState = <R,>(sel: (s: LayoutState) => R) => useStore(layoutStore, sel);
export const getLayout = () => {
  const s = layoutStore.get();
  return s.live[s.ws];
};
export const wsName = (s: LayoutState, id = s.ws) => PRESET_MAP.get(id)?.name ?? s.custom.find((c) => c.id === id)?.name ?? id;
export const isCustomWs = (id: string) => !PRESET_MAP.has(id);

/** Menerapkan perubahan layout pada salinan; history=true menyimpan susunan sebelumnya (untuk "Pulihkan layout sebelumnya"). */
export function apply(fn: (l: Layout) => Layout | void, history = true) {
  const s = layoutStore.get();
  const cur = s.live[s.ws];
  const next = M.clone(cur);
  const r = fn(next) ?? next;
  // Tidak ada perubahan nyata (mis. resize dengan ukuran identik): jangan dorong
  // riwayat undo dan jangan ganti referensi layout. Bandingkan isi, bukan referensi,
  // karena `next` selalu salinan baru.
  if (JSON.stringify(r) === JSON.stringify(cur)) {
    if (s.flyout && !r.autohide.some((a) => a.panel === s.flyout)) layoutStore.set({ flyout: null });
    return;
  }
  const patch: Partial<LayoutState> = { live: { ...s.live, [s.ws]: r } };
  if (history) patch.hist = [...s.hist.slice(-24), cur];
  if (s.flyout && !r.autohide.some((a) => a.panel === s.flyout)) patch.flyout = null;
  layoutStore.set(patch);
}

const topZ = (l: Layout) => Math.max(0, ...l.floats.map((f) => f.z));
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(Math.max(a, b), v));
const areaSize = () => {
  const el = typeof document !== "undefined" ? document.getElementById("dock-area") : null;
  return el ? { w: el.clientWidth, h: el.clientHeight } : { w: 1200, h: 600 };
};
export function defaultFloatRect(l: Layout, panel: string): Rect {
  const m = l.mem[panel];
  const a = areaSize();
  const meta = PANEL_MAP.get(panel);
  const w = Math.min(m?.w ?? meta?.fw ?? 480, a.w - 24);
  const h = Math.min(m?.h ?? meta?.fh ?? 340, a.h - 24);
  const n = l.floats.length;
  return { x: clamp(m?.x ?? (a.w - w) / 2 + n * 26, 0, a.w - w), y: clamp(m?.y ?? 56 + n * 26, 0, a.h - h), w, h };
}

const kindOf = (p: string) => PANEL_MAP.get(p)?.kind;
function placeDefault(l: Layout, id: string) {
  const meta = PANEL_MAP.get(id);
  if (!meta) return;
  if (!l.root) {
    l.root = M.mkGroup([id]);
    return;
  }
  const docked = M.dockedGroups(l.root);
  const docG = docked.find((g) => g.tabs.some((t) => kindOf(t) === "doc"));
  if (meta.kind === "doc") {
    if (docG) {
      docG.tabs.push(id);
      docG.active = id;
    } else M.insertRoot(l, "left", M.mkGroup([id]), 0.62);
    return;
  }
  // Gabung dengan kelompok panel sejenis; pilih yang terakhir (biasanya panel sekunder) agar tidak menutupi panel utama sisi itu.
  const mate = [...docked].reverse().find((g) => g !== docG && g.tabs.some((t) => kindOf(t) === "tool" && PANEL_MAP.get(t)?.side === meta.side));
  if (mate) {
    mate.tabs.push(id);
    mate.active = id;
    return;
  }
  if (meta.side === "bottom" && docG) M.insertRel(l, docG.id, "bottom", M.mkGroup([id]), 0.32);
  else M.insertRoot(l, meta.side === "center" ? "right" : meta.side, M.mkGroup([id]), meta.side === "bottom" ? 0.3 : meta.side === "left" ? 0.2 : 0.25);
}

function ratioFor(l: Layout, panels: string[], t: Target): number {
  const moving = panels.some((p) => kindOf(p) === "doc");
  if (t.kind === "root") return moving ? 0.5 : t.zone === "left" ? 0.2 : t.zone === "right" ? 0.25 : 0.3;
  if (t.kind === "group") {
    const tg = M.findGroup(l, t.gid);
    return !moving && !!tg && tg.tabs.some((p) => kindOf(p) === "doc") ? 0.3 : 0.5;
  }
  return 0.5;
}

// ---------- Operasi panel ----------
export const setFocus = (panel: string | null) => layoutStore.get().focus !== panel && layoutStore.set({ focus: panel });
export const setFlyout = (panel: string | null) => layoutStore.set({ flyout: panel });

export function openPanel(id: string) {
  if (!valid(id)) return;
  const l = getLayout();
  if (l.autohide.some((a) => a.panel === id)) {
    layoutStore.set({ flyout: id, focus: id });
    return;
  }
  const exists = !!M.groupOf(l, id);
  apply((n) => {
    if (!exists) placeDefault(n, id);
    M.cleanup(n);
    // Satu tab "sementara": halaman yang dibuka dari menu menggantikan halaman sementara sebelumnya, sedangkan tab
    // bawaan susunan tetap. Workspace buatan pengguna tidak diubah.
    let hasil = n;
    const bawaan = PRESET_MAP.get(layoutStore.get().ws);
    if (!exists && bawaan && PANEL_MAP.get(id)?.kind === "doc") {
      const tetap = new Set(M.openPanels(bawaan.build())), grup = M.groupOf(n, id);
      const buang = grup ? grup.tabs.filter((t) => t !== id && !tetap.has(t) && PANEL_MAP.get(t)?.kind === "doc") : [];
      if (buang.length) hasil = M.closePanels(n, buang);
    }
    const g = M.groupOf(hasil, id);
    if (g) {
      g.active = id;
      const f = M.floatOf(hasil, g.id);
      if (f) f.z = topZ(hasil) + 1;
      if (hasil.max && hasil.max !== g.id) hasil.max = null;
    }
    return hasil;
  }, !exists);
  layoutStore.set({ focus: id });
}
function ensureFocus() {
  const s = layoutStore.get();
  const l = getLayout();
  if (s.focus && M.groupOf(l, s.focus)) return;
  const groups = M.allGroups(l);
  const next = groups[0]?.active ?? null;
  if (next !== s.focus) layoutStore.set({ focus: next });
}
export function closePanel(id: string) {
  const s = layoutStore.get();
  const prevG = M.groupOf(getLayout(), id);
  apply((n) => M.closePanels(n, [id]));
  if (s.focus === id) {
    const still = prevG ? M.findGroup(getLayout(), prevG.id) : null;
    if (still?.active) layoutStore.set({ focus: still.active });
    else ensureFocus();
  }
}
export function togglePanel(id: string) {
  if (M.isOpen(getLayout(), id)) closePanel(id);
  else openPanel(id);
}

/** Di mana sebuah panel berada saat ini. Auto-hide dihitung terbuka (aksarnya tetap tersedia). */
export type PanelPlacement = "closed" | "docked" | "floating" | "autohide";
export function panelPlacement(id: string, l: Layout | null | undefined = getLayout()): PanelPlacement {
  if (!l) return "closed";
  if (l.autohide.some((a) => a.panel === id)) return "autohide";
  if (l.floats.some((f) => f.group.tabs.includes(id))) return "floating";
  if (M.groupOf(l, id)) return "docked";
  return "closed";
}
export const isPanelDocked = (id: string) => panelPlacement(id) === "docked";
export const isPanelAutoHidden = (id: string) => panelPlacement(id) === "autohide";
export const isPanelFloating = (id: string) => panelPlacement(id) === "floating";

/**
 * Membuka panel tanpa menghapus akses auto-hide: bila panel sedang di rail,
 * yang ditampilkan adalah flyout-nya, bukan panel yang dicabut dari tepi.
 */
export function openPanelAccess(id: string) {
  const s = layoutStore.get();
  const l = s.live[s.ws];
  if (l?.autohide.some((a) => a.panel === id)) {
    layoutStore.set({ flyout: id, focus: id });
    return;
  }
  openPanel(id);
}

/**
 * Sama seperti openPanelAccess, tetapi flyout auto-hide dapat ditutup lagi tanpa
 * menghapus rail-nya. Panel yang belum terlihat dibawa ke depan lebih dulu;
 * hanya panel yang sudah terlihat dan fokus yang ditutup.
 */
export function togglePanelAccess(id: string) {
  const s = layoutStore.get();
  const l = s.live[s.ws];
  if (l?.autohide.some((a) => a.panel === id)) {
    if (s.flyout === id) layoutStore.set({ flyout: null });
    else layoutStore.set({ flyout: id, focus: id });
    return;
  }
  if (isPanelVisible(l, id) && s.focus === id) closePanel(id);
  else openPanel(id);
}
export function closeGroup(gid: string) {
  apply((n) => {
    const g = M.findGroup(n, gid);
    return g ? M.closePanels(n, [...g.tabs]) : n;
  });
  ensureFocus();
}
export function closeOthers(panel: string) {
  apply((n) => {
    const g = M.groupOf(n, panel);
    return g ? M.closePanels(n, g.tabs.filter((t) => t !== panel)) : n;
  });
  ensureFocus();
}
export function closeBimPanels() {
  apply((n) => M.closePanels(n, PANELS.filter((p) => p.bim).map((p) => p.id)));
  ensureFocus();
}
export function activate(gid: string, panel: string) {
  const g = M.findGroup(getLayout(), gid);
  if (g && g.active !== panel)
    apply((n) => {
      const gg = M.findGroup(n, gid);
      if (gg) gg.active = panel;
    }, false);
  setFocus(panel);
}

/** True bila panel sedang terlihat aktif (bukan tertutup dan bukan tersembunyi di belakang tab lain). */
export function isPanelVisible(l: Layout | null | undefined, panelId: string): boolean {
  if (!l) return false;
  if (l.max) {
    const mg = M.findGroup(l, l.max);
    return !!mg && mg.active === panelId;
  }
  const dg = M.dockedGroups(l.root).some((g) => g.active === panelId);
  if (dg) return true;
  if (l.floats.some((f) => f.group.active === panelId)) return true;
  return layoutStore.get().flyout === panelId;
}

/**
 * Mengaktifkan tab panel detail yang SUDAH terbuka di layout tanpa membuka panel baru,
 * tanpa mencuri fokus keyboard, dan tanpa menimpa panel aktif yang sedang dikunci konteksnya.
 */
export function revealOpenTab(panelId: string, isTabLocked?: (id: string) => boolean) {
  const l = getLayout();
  if (!l || l.max) return;
  const g = M.dockedGroups(l.root).find((grp) => grp.tabs.includes(panelId));
  if (!g || g.active === panelId) return;
  if (isTabLocked && isTabLocked(g.active)) return;
  apply((n) => {
    const gg = M.findGroup(n, g.id);
    if (gg && gg.tabs.includes(panelId)) gg.active = panelId;
  }, false);
}

/** Menyembunyikan panel Timeline 4D bila proyek belum memiliki jadwal (tetap dapat dibuka manual). */
export function hideTimelineIfOpen() {
  const l = getLayout();
  if (!l || !M.isOpen(l, "tool.tl")) return;
  apply((n) => M.closePanels(n, ["tool.tl"]), false);
  ensureFocus();
}
export function movePanel(panel: string, target: Target) {
  apply((n) => M.movePanels(n, [panel], target, ratioFor(n, [panel], target), panel));
  setFocus(panel);
}
export function moveGroup(gid: string, target: Target) {
  apply((n) => {
    const g = M.findGroup(n, gid);
    if (!g) return n;
    const tabs = [...g.tabs];
    return M.movePanels(n, tabs, target, ratioFor(n, tabs, target), g.active);
  });
}
export function floatPanel(panel: string, rect?: Rect) {
  apply((n) => M.movePanels(n, [panel], { kind: "float", rect: rect ?? defaultFloatRect(n, panel) }, 0.5, panel));
  setFocus(panel);
}
export function floatGroup(gid: string, rect?: Rect) {
  apply((n) => {
    const g = M.findGroup(n, gid);
    if (!g) return n;
    return M.movePanels(n, [...g.tabs], { kind: "float", rect: rect ?? defaultFloatRect(n, g.active) }, 0.5, g.active);
  });
}
/** Mengembalikan panel (floating / auto-hide) ke posisi dock bawaannya. */
export function dockPanels(panels: string[]) {
  apply((n) => {
    panels.forEach((p) => M.detach(n, p));
    M.cleanup(n);
    panels.forEach((p) => placeDefault(n, p));
    M.cleanup(n);
    const g = M.groupOf(n, panels[0]);
    if (g) g.active = panels[0];
  });
  setFocus(panels[0] ?? null);
}
export function dockFloat(fid: string) {
  const f = getLayout().floats.find((x) => x.id === fid);
  if (f) dockPanels([f.group.active, ...f.group.tabs.filter((t) => t !== f.group.active)]);
}
export function autoHide(panels: string[], side?: Side) {
  // Satu panel hanya boleh punya satu entri rail: entri lama diganti, bukan
  // ditambah lagi (kalau tidak, strip auto-hide menampilkan tombol ganda).
  const list = [...new Set(panels)];
  const first = list[0];
  if (!first) return;
  const existing = getLayout().autohide.find((a) => a.panel === first);
  let s: Side = side ?? existing?.side ?? "left";
  let size = existing?.size ?? 300;
  const a = typeof document !== "undefined" ? document.getElementById("dock-area")?.getBoundingClientRect() : null;
  const gEl = typeof document !== "undefined" ? (document.querySelector(`[data-panel="${first}"]`)?.closest("[data-group-id]") as HTMLElement | null) : null;
  if (a && gEl) {
    const r = gEl.getBoundingClientRect();
    const cx = (r.left + r.width / 2 - a.left) / a.width;
    const cy = (r.top + r.height / 2 - a.top) / a.height;
    if (!side) s = cy > 0.62 && r.width > a.width * 0.45 ? "bottom" : cx < 0.5 ? "left" : "right";
    size = clamp(s === "bottom" ? r.height : r.width, 200, s === "bottom" ? 420 : 520);
  } else if (!side && !existing) {
    const d = PANEL_MAP.get(first)?.side;
    s = d === "right" || d === "bottom" ? d : "left";
  }
  apply((n) => {
    list.forEach((p) => {
      n.autohide = n.autohide.filter((x) => x.panel !== p);
    });
    return M.toAutoHide(n, list, s, size);
  });
}
export function setAutoHideSize(panel: string, size: number) {
  apply((n) => {
    const a = n.autohide.find((x) => x.panel === panel);
    if (a) a.size = size;
  }, false);
}
export function toggleMax(gid: string) {
  apply((n) => {
    const f = M.floatOf(n, gid);
    if (f) f.max = !f.max;
    else n.max = n.max === gid ? null : gid;
  }, false);
}
export function toggleMaxPanel(panel: string | null) {
  const l = getLayout();
  if (l.max) return toggleMax(l.max);
  const g = panel ? M.groupOf(l, panel) : null;
  const t = g ?? M.dockedGroups(l.root)[0];
  if (t) toggleMax(t.id);
}
export function setSizes(splitId: string, sizes: number[], history = true) {
  const l = getLayout();
  const s = l ? M.findSplit(l.root, splitId) : null;
  // Ukuran identik = bukan perubahan: keluar lebih awal agar riwayat undo bersih.
  if (s && s.sizes.length === sizes.length && s.sizes.every((v, i) => v === sizes[i])) return;
  apply((n) => {
    const sp = M.findSplit(n.root, splitId);
    if (sp && sp.sizes.length === sizes.length) sp.sizes = sizes;
  }, history);
}
export function setFloatRect(fid: string, rect: Rect) {
  apply((n) => {
    const f = n.floats.find((x) => x.id === fid);
    if (!f) return;
    Object.assign(f, rect);
    f.group.tabs.forEach((t) => (n.mem[t] = { ...rect }));
  }, false);
}
export function raiseFloat(fid: string) {
  const l = getLayout();
  const f = l.floats.find((x) => x.id === fid);
  if (f && f.z < topZ(l))
    apply((n) => {
      const ff = n.floats.find((x) => x.id === fid);
      if (ff) ff.z = topZ(n) + 1;
    }, false);
}
/** Menarik kembali floating window yang berada di luar area kerja. */
export function rescueFloats() {
  const a = areaSize();
  apply((n) => {
    n.floats.forEach((f, i) => {
      f.max = false;
      // Ukuran tidak pernah melebihi area (margin 24 hanya bila muat).
      f.w = clamp(f.w, 1, Math.max(1, a.w - 24));
      f.h = clamp(f.h, 1, Math.max(1, a.h - 24));
      const maxX = Math.max(0, a.w - f.w);
      const maxY = Math.max(0, a.h - f.h);
      // Kaskade hanya untuk posisi yang keluar area; hasil kaskade tetap dijepit
      // agar tidak ada jendela lepas di luar layar pada area kecil (911x512).
      f.x = clamp(f.x, 0, maxX) === f.x ? f.x : clamp(40 + i * 26, 0, maxX);
      f.y = clamp(f.y, 0, maxY) === f.y ? f.y : clamp(40 + i * 26, 0, maxY);
    });
  });
}

// ---------- Workspace Manager ----------
export function switchWorkspace(id: string, opts?: { hasSchedule?: boolean }) {
  const s = layoutStore.get();
  if (id === s.ws) {
    if (opts?.hasSchedule === false && id === "plan") hideTimelineIfOpen();
    return;
  }
  let target = s.live[id] ? M.clone(s.live[id]) : buildWs(id, s.custom);
  // Proyek tanpa jadwal tidak langsung menampilkan Timeline 4D saat membuka workspace Planning.
  if (opts?.hasSchedule === false && id === "plan" && M.isOpen(target, "tool.tl")) {
    target = M.closePanels(target, ["tool.tl"]);
  }
  const live = { ...s.live, [id]: target };
  layoutStore.set({ ws: id, live, flyout: null, hist: [] });
}
export function saveWorkspaceAs(name: string): string {
  const s = layoutStore.get();
  const id = `c-${uid("")}`;
  const cur = M.clone(s.live[s.ws]);
  layoutStore.set({ custom: [...s.custom, { id, name: name.trim() || "Workspace Saya", saved: cur }], live: { ...s.live, [id]: M.clone(cur) }, ws: id, hist: [] });
  return id;
}
export function saveWorkspace(): boolean {
  const s = layoutStore.get();
  if (!isCustomWs(s.ws)) return false;
  layoutStore.set({ custom: s.custom.map((c) => (c.id === s.ws ? { ...c, saved: M.clone(s.live[s.ws]) } : c)) });
  return true;
}
export function renameWorkspace(id: string, name: string) {
  const s = layoutStore.get();
  layoutStore.set({ custom: s.custom.map((c) => (c.id === id ? { ...c, name: name.trim() || c.name } : c)) });
}
export function deleteWorkspace(id: string) {
  const s = layoutStore.get();
  if (!isCustomWs(id)) return;
  const live = { ...s.live };
  delete live[id];
  const ws = s.ws === id ? "estimasi" : s.ws;
  if (!live[ws]) live[ws] = buildWs(ws, s.custom);
  layoutStore.set({ custom: s.custom.filter((c) => c.id !== id), live, ws });
}
export function resetWorkspace() {
  const s = layoutStore.get();
  layoutStore.set({ live: { ...s.live, [s.ws]: buildWs(s.ws, s.custom) }, hist: [...s.hist.slice(-24), s.live[s.ws]], flyout: null });
}
export function restorePrevLayout(): boolean {
  const s = layoutStore.get();
  const prev = s.hist[s.hist.length - 1];
  if (!prev) return false;
  layoutStore.set({ live: { ...s.live, [s.ws]: prev }, hist: s.hist.slice(0, -1), flyout: null });
  return true;
}

/** Berpindah fokus antar kelompok panel (docked & floating) lewat keyboard (F6 / Shift+F6). */
export function focusAdjacentGroup(dir: 1 | -1): string | null {
  const s = layoutStore.get();
  const groups = M.allGroups(s.live[s.ws]);
  if (!groups.length) return null;
  const curIdx = s.focus ? groups.findIndex((g) => g.tabs.includes(s.focus!)) : -1;
  const next = groups[(curIdx + dir + groups.length) % groups.length];
  const f = M.floatOf(s.live[s.ws], next.id);
  if (f) raiseFloat(f.id);
  setFocus(next.active);
  return next.active;
}

/** Berpindah tab di dalam kelompok panel aktif lewat keyboard (Ctrl+PageDown / Ctrl+PageUp). */
export function cycleGroupTab(dir: 1 | -1): string | null {
  const s = layoutStore.get();
  const l = s.live[s.ws];
  const g = s.focus ? M.groupOf(l, s.focus) : M.dockedGroups(l.root)[0];
  if (!g || g.tabs.length < 2) return null;
  const i = g.tabs.indexOf(g.active);
  const next = g.tabs[(i + dir + g.tabs.length) % g.tabs.length];
  activate(g.id, next);
  return next;
}
