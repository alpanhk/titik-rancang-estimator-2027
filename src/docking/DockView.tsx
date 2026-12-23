"use client";
// DOCKING ENGINE — tampilan. Merender pohon layout, splitter, grup tab, floating window, auto-hide,
// serta drag & drop berbasis pointer event (kompas docking, pratinjau, Esc untuk batal).
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as RPE, type ReactNode } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronDown, Dock, ExternalLink, GripVertical, Maximize2, Minimize2, MoreVertical, Pin, PinOff, Square, X } from "lucide-react";
import { cls } from "@/core/cls";
import { createStore, useStore } from "@/core/store";
import { PANEL_MAP, panelTitle } from "@/registry/meta";
import { openMenu, toast, type MenuItem } from "@/state/app";
import {
  activate, apply, autoHide, closeGroup, closeOthers, closePanel, defaultFloatRect, dockPanels, floatPanel, getLayout, layoutStore, moveGroup, movePanel, raiseFloat,
  setAutoHideSize, setFloatRect, setFlyout, setFocus, setSizes, toggleMax, useLayout, useLayoutState,
} from "@/state/layout";
import * as M from "./model";
import { reconcileLayout } from "./api";
import { fitRect, FLYOUT_MARGIN, MIN_FLOAT_H, MIN_FLOAT_W, MIN_GROUP_H, MIN_GROUP_W } from "./geometry";
import type { AutoHide, EdgeZone, FloatWin, GroupNode, LayoutNode, Rect, Side, SplitNode, Target, Zone } from "./model";

type Render = (id: string) => ReactNode;
/** Kait perluasan dari shell (indikator kunci konteks, menu jendela OS, dan lepas panel saat diseret keluar jendela utama). */
export const dockHooks: {
  badge: (id: string) => ReactNode;
  extraMenu: (id: string) => MenuItem[];
  detachOutsideWindow?: (panelId: string) => void;
} = { badge: () => null, extraMenu: () => [] };

const EDGES: EdgeZone[] = ["left", "right", "top", "bottom"];
const ZONES: Zone[] = ["center", ...EDGES];
/** clamp aman: selalu menghasilkan nilai di antara kedua batas walau batas terbalik (area kecil). */
const clamp = (v: number, a: number, b: number) => {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  return Math.max(lo, Math.min(hi, v));
};
const toRect = (r: DOMRect): Rect => ({ x: r.left, y: r.top, w: r.width, h: r.height });
const inRect = (r: Rect, x: number, y: number) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
const B = 30;
const GAP = 3;

function compassRects(R: Rect): Record<Zone, Rect> {
  const cx = R.x + R.w / 2 - B / 2;
  const cy = R.y + R.h / 2 - B / 2;
  const o = B + GAP;
  return { center: { x: cx, y: cy, w: B, h: B }, left: { x: cx - o, y: cy, w: B, h: B }, right: { x: cx + o, y: cy, w: B, h: B }, top: { x: cx, y: cy - o, w: B, h: B }, bottom: { x: cx, y: cy + o, w: B, h: B } };
}
function rootRects(A: Rect): Record<EdgeZone, Rect> {
  const cx = A.x + A.w / 2 - B / 2;
  const cy = A.y + A.h / 2 - B / 2;
  return { left: { x: A.x + 8, y: cy, w: B, h: B }, right: { x: A.x + A.w - 8 - B, y: cy, w: B, h: B }, top: { x: cx, y: A.y + 8, w: B, h: B }, bottom: { x: cx, y: A.y + A.h - 8 - B, w: B, h: B } };
}
function edgePreview(R: Rect, z: EdgeZone, ratio: number): Rect {
  if (z === "left") return { x: R.x, y: R.y, w: R.w * ratio, h: R.h };
  if (z === "right") return { x: R.x + R.w * (1 - ratio), y: R.y, w: R.w * ratio, h: R.h };
  if (z === "top") return { x: R.x, y: R.y, w: R.w, h: R.h * ratio };
  return { x: R.x, y: R.y + R.h * (1 - ratio), w: R.w, h: R.h * ratio };
}

// ---------- Drag & drop ----------
type Src = { kind: "panel"; panel: string } | { kind: "group"; gid: string } | { kind: "float"; fid: string };
interface Hit {
  target: Target | null;
  preview: Rect | null;
  bar: boolean;
  compass: Rect | null;
  centerOnly: boolean;
  zone: Zone | null;
  rootZone: EdgeZone | null;
  willFloat: boolean;
}
interface DragState extends Hit {
  label: string;
  x: number;
  y: number;
  area: Rect;
  hasRoot: boolean;
}
const dragStore = createStore<{ d: DragState | null }>({ d: null });
const NONE: Hit = { target: null, preview: null, bar: false, compass: null, centerOnly: false, zone: null, rootZone: null, willFloat: false };

function hitTest(x: number, y: number, src: Src): Hit {
  const areaEl = document.getElementById("dock-area");
  if (!areaEl) return NONE;
  const A = toRect(areaEl.getBoundingClientRect());
  const mode = src.kind === "float" ? "compass" : "position";
  const l = getLayout();
  if (!l.root) return inRect(A, x, y) ? { ...NONE, target: { kind: "root", zone: "left" }, preview: A } : { ...NONE, willFloat: mode === "position" };
  const rr = rootRects(A);
  for (const z of EDGES) if (inRect(rr[z], x, y)) return { ...NONE, target: { kind: "root", zone: z }, rootZone: z, preview: edgePreview(A, z, z === "left" || z === "right" ? 0.22 : 0.3) };
  let gEl: HTMLElement | null = null;
  for (const el of document.elementsFromPoint(x, y)) {
    const g = (el as HTMLElement).closest?.("[data-group-id]") as HTMLElement | null;
    if (!g) continue;
    if (src.kind === "float" && g.closest(`[data-float-id="${src.fid}"]`)) continue;
    gEl = g;
    break;
  }
  if (!gEl) return { ...NONE, willFloat: mode === "position" };
  const gid = gEl.dataset.groupId ?? "";
  const g = M.findGroup(l, gid);
  if (!g) return NONE;
  const R = toRect(gEl.getBoundingClientRect());
  const inFloat = !!gEl.closest("[data-float-id]");
  const selfGroup = src.kind === "group" ? src.gid === gid : src.kind === "panel" ? g.tabs.includes(src.panel) : false;
  const single = selfGroup && (src.kind === "group" || g.tabs.length === 1);
  const base: Hit = { ...NONE, compass: R, centerOnly: inFloat };
  const head = gEl.querySelector("[data-grphead]");
  if (head) {
    const H = head.getBoundingClientRect();
    if (y >= H.top && y <= H.bottom) {
      if (src.kind === "group" && selfGroup) return base;
      let idx = 0;
      let bx = H.left + 2;
      gEl.querySelectorAll("[data-tab-id]").forEach((t) => {
        const r = t.getBoundingClientRect();
        if (x > r.left + r.width / 2) {
          idx++;
          bx = r.right;
        }
      });
      return { ...base, zone: "center", target: { kind: "group", gid, zone: "center", index: idx }, preview: { x: bx - 1, y: H.top + 2, w: 3, h: H.height - 4 }, bar: true };
    }
  }
  let zone: Zone | null = null;
  if (mode === "compass") {
    const cr = compassRects(R);
    for (const z of ZONES) if ((z === "center" || !inFloat) && inRect(cr[z], x, y)) zone = z;
    if (!zone) return base;
  } else if (inFloat) zone = "center";
  else {
    const fx = (x - R.x) / R.w;
    const fy = (y - R.y) / R.h;
    const d: Record<EdgeZone, number> = { left: fx, right: 1 - fx, top: fy, bottom: 1 - fy };
    let m: EdgeZone = "left";
    for (const z of EDGES) if (d[z] < d[m]) m = z;
    zone = d[m] < 0.26 ? m : "center";
  }
  if (zone === "center" && selfGroup) return base;
  if (zone !== "center" && single) return base;
  return { ...base, zone, target: { kind: "group", gid, zone }, preview: zone === "center" ? R : edgePreview(R, zone, 0.5) };
}

export function beginDrag(e: RPE, src: Src) {
  if (e.button !== 0 || layoutStore.get().locked) return;
  const l0 = getLayout();
  const sx = e.clientX;
  const sy = e.clientY;
  let active = false;
  const fEl = src.kind === "float" ? document.querySelector<HTMLElement>(`[data-float-id="${src.fid}"]`) : null;
  const f0 = src.kind === "float" ? l0.floats.find((f) => f.id === src.fid) : null;
  if (src.kind === "float" && (!fEl || !f0 || f0.max)) return;
  const fx = fEl?.offsetLeft ?? 0;
  const fy = fEl?.offsetTop ?? 0;
  const srcGroup = src.kind === "group" ? M.findGroup(l0, src.gid) : (f0?.group ?? null);
  const label = src.kind === "panel" ? panelTitle(src.panel) : srcGroup ? (srcGroup.tabs.length > 1 ? `${panelTitle(srcGroup.active)} +${srcGroup.tabs.length - 1} tab` : panelTitle(srcGroup.active)) : "";
  let last: Hit = NONE;
  let lx = sx;
  let ly = sy;
  const area = (): Rect => {
    const el = document.getElementById("dock-area");
    return el ? toRect(el.getBoundingClientRect()) : { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight };
  };
  const move = (ev: PointerEvent) => {
    lx = ev.clientX;
    ly = ev.clientY;
    if (!active) {
      if (Math.hypot(lx - sx, ly - sy) < 5) return;
      active = true;
      document.body.classList.add("is-dragging");
    }
    const A = area();
    if (fEl) {
      // Jendela mengambang selalu utuh di dalam area: titlebar & tombol tidak pernah keluar layar.
      const fw = fEl.offsetWidth;
      const fh = fEl.offsetHeight;
      fEl.style.left = `${clamp(fx + lx - sx, 0, Math.max(0, A.w - fw))}px`;
      fEl.style.top = `${clamp(fy + ly - sy, 0, Math.max(0, A.h - fh))}px`;
    }
    last = hitTest(lx, ly, src);
    dragStore.set({ d: { ...last, label, x: lx, y: ly, area: A, hasRoot: !!getLayout().root } });
  };
  const finish = (commit: boolean) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", key, true);
    document.body.classList.remove("is-dragging");
    dragStore.set({ d: null });
    if (!active) return;
    if (!commit) {
      if (fEl) {
        fEl.style.left = `${fx}px`;
        fEl.style.top = `${fy}px`;
      }
      toast("Pemindahan panel dibatalkan (Esc) — susunan tidak berubah");
      return;
    }
    if (src.kind === "float") {
      if (!fEl || !f0) return;
      if (last.target) moveGroup(f0.group.id, last.target);
      else setFloatRect(src.fid, { x: fEl.offsetLeft, y: fEl.offsetTop, w: fEl.offsetWidth, h: fEl.offsetHeight });
      return;
    }
    // Bila diseret keluar batas jendela utama, lepas ke Jendela OS Independen (Multi-Monitor)!
    const outsideMainWindow = lx < 2 || ly < 2 || lx > window.innerWidth - 2 || ly > window.innerHeight - 2;
    if (outsideMainWindow && dockHooks.detachOutsideWindow) {
      const pid = src.kind === "panel" ? src.panel : (srcGroup?.active ?? "");
      if (pid) {
        dockHooks.detachOutsideWindow(pid);
        return;
      }
    }
    let target = last.target;
    if (!target && last.willFloat) {
      const A = area();
      const pid = src.kind === "panel" ? src.panel : (srcGroup?.active ?? "");
      const r = fitRect(defaultFloatRect(getLayout(), pid), A);
      target = { kind: "float", rect: { ...r, x: clamp(lx - A.x - 60, 0, Math.max(0, A.w - r.w)), y: clamp(ly - A.y - 12, 0, Math.max(0, A.h - r.h)) } };
    }
    if (!target) return;
    if (src.kind === "panel") movePanel(src.panel, target);
    else moveGroup(src.gid, target);
  };
  const up = () => finish(true);
  const cancel = () => finish(false);
  const key = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      finish(false);
    }
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("keydown", key, true);
}

const ZICON: Record<Zone, typeof Square> = { center: Square, left: ArrowLeft, right: ArrowRight, top: ArrowUp, bottom: ArrowDown };

function DragOverlay() {
  const d = useStore(dragStore, (s) => s.d);
  if (!d) return null;
  const cr = d.compass ? compassRects(d.compass) : null;
  const rr = rootRects(d.area);
  const hint = d.target ? (d.target.kind === "root" ? "Dock ke sisi workspace" : d.bar ? "Sisipkan sebagai tab" : d.zone === "center" ? "Gabung sebagai tab" : "Dock di samping panel ini") : d.willFloat ? "Lepas → floating window" : "Geser ke penanda";
  return (
    <div className="drag-layer">
      {d.preview && <div className={cls("drag-preview", d.bar && "bar")} style={{ left: d.preview.x, top: d.preview.y, width: d.preview.w, height: d.preview.h }} />}
      {d.hasRoot &&
        EDGES.map((z) => {
          const I = ZICON[z];
          return (
            <div key={z} className={cls("dz root", d.rootZone === z && "on")} style={{ left: rr[z].x, top: rr[z].y }}>
              <I />
            </div>
          );
        })}
      {cr &&
        ZONES.filter((z) => z === "center" || !d.centerOnly).map((z) => {
          const I = ZICON[z];
          return (
            <div key={z} className={cls("dz", d.zone === z && !d.rootZone && !d.bar && "on")} style={{ left: cr[z].x, top: cr[z].y }}>
              <I />
            </div>
          );
        })}
      <div className="drag-ghost" style={{ left: Math.max(8, Math.min(d.x + 14, window.innerWidth - 230)), top: Math.max(8, Math.min(d.y + 18, window.innerHeight - 30)) }}>
        <b>{d.label}</b>
        <span>{hint} · Esc batal</span>
      </div>
    </div>
  );
}

// ---------- Menu panel (alternatif tanpa drag) ----------
export function panelMenu(panel: string, gid: string | null): MenuItem[] {
  const l = getLayout();
  const locked = layoutStore.get().locked;
  const g = gid ? M.findGroup(l, gid) : null;
  const f = g ? M.floatOf(l, g.id) : null;
  const auto = l.autohide.some((a) => a.panel === panel);
  const meta = PANEL_MAP.get(panel);
  const others = M.allGroups(l).filter((x) => x.id !== gid);
  const maxed = g ? (f ? !!f.max : l.max === g.id) : false;
  const root = (zone: EdgeZone, label: string, icon: typeof Square): MenuItem => ({ label, icon, disabled: locked, run: () => movePanel(panel, { kind: "root", zone }) });
  const setFSize = (fw: number, fh: number, center = false): MenuItem => ({
    label: center ? `Pusatkan & ukuran sedang (${fw}×${fh})` : `${fw} × ${fh} px`,
    disabled: locked,
    run: () => {
      if (!f) return;
      const areaEl = document.getElementById("dock-area");
      const area = { w: areaEl ? areaEl.clientWidth : window.innerWidth, h: areaEl ? areaEl.clientHeight : window.innerHeight };
      const r = fitRect({ x: center ? (area.w - fw) / 2 : f.x, y: center ? (area.h - fh) / 2 : f.y, w: fw, h: fh }, area);
      setFloatRect(f.id, r);
    },
  });
  const items: (MenuItem | false | null)[] = [
    { head: `${meta?.title ?? panel}${locked ? " · terkunci" : ""}` },
    f || auto ? { label: "Dock kembali ke workspace", icon: Dock, disabled: locked, run: () => dockPanels([panel]) } : null,
    !f ? { label: "Lepas menjadi floating", icon: ExternalLink, keys: "Alt+Shift+F", disabled: locked, run: () => floatPanel(panel) } : null,
    !f && !auto ? { label: "Auto-hide ke tepi", icon: Pin, keys: "Alt+Shift+H", disabled: locked, run: () => autoHide([panel]) } : null,
    g && g.tabs.length > 1 && !f && !auto ? { label: "Auto-hide semua tab di kelompok ini", icon: Pin, disabled: locked, run: () => autoHide([...g.tabs]) } : null,
    g ? { label: maxed ? "Restore ukuran" : "Maksimalkan", icon: maxed ? Minimize2 : Maximize2, keys: "Alt+Shift+Enter", run: () => toggleMax(g.id) } : null,
    f ? { head: "Ukuran jendela (tanpa mouse)" } : null,
    f ? setFSize(380, 260) : null,
    f ? setFSize(560, 400, true) : null,
    f ? setFSize(760, 520) : null,
    { sep: true },
    { head: "Pindahkan ke sisi workspace" },
    root("left", "Kiri", ArrowLeft),
    root("right", "Kanan", ArrowRight),
    root("top", "Atas", ArrowUp),
    root("bottom", "Bawah", ArrowDown),
    g && g.tabs.length > 1 && !f ? { head: "Pisahkan dari kelompok tab" } : null,
    g && g.tabs.length > 1 && !f ? { label: "Pisahkan ke kiri", icon: ArrowLeft, disabled: locked, run: () => movePanel(panel, { kind: "group", gid: g.id, zone: "left" }) } : null,
    g && g.tabs.length > 1 && !f ? { label: "Pisahkan ke kanan", icon: ArrowRight, disabled: locked, run: () => movePanel(panel, { kind: "group", gid: g.id, zone: "right" }) } : null,
    g && g.tabs.length > 1 && !f ? { label: "Pisahkan ke atas", icon: ArrowUp, disabled: locked, run: () => movePanel(panel, { kind: "group", gid: g.id, zone: "top" }) } : null,
    g && g.tabs.length > 1 && !f ? { label: "Pisahkan ke bawah", icon: ArrowDown, disabled: locked, run: () => movePanel(panel, { kind: "group", gid: g.id, zone: "bottom" }) } : null,
    others.length ? { head: "Pindahkan & gabung tab dengan" } : null,
    ...others.map((o): MenuItem => ({ label: o.tabs.slice(0, 3).map(panelTitle).join(", ") + (o.tabs.length > 3 ? "…" : "") + (M.floatOf(l, o.id) ? " (floating)" : ""), disabled: locked, run: () => movePanel(panel, { kind: "group", gid: o.id, zone: "center" }) })),
    ...dockHooks.extraMenu(panel),
    { sep: true },
    { label: "Tutup panel ini", icon: X, keys: "Alt+W", run: () => closePanel(panel) },
    g && g.tabs.length > 1 ? { label: "Tutup tab lain di kelompok ini", run: () => closeOthers(panel) } : null,
    g && g.tabs.length > 1 ? { label: "Tutup semua tab di kelompok ini", run: () => closeGroup(g.id) } : null,
  ];
  return items.filter((x): x is MenuItem => !!x);
}

// ---------- Splitter ----------
function startSplit(e: RPE, s: SplitNode, i: number, el: HTMLElement | null) {
  if (!el || e.button !== 0 || layoutStore.get().locked) return;
  e.preventDefault();
  const a = el.children[i * 2] as HTMLElement | undefined;
  const b = el.children[(i + 1) * 2] as HTMLElement | undefined;
  if (!a || !b) return;
  const horiz = s.dir === "row";
  const pa = horiz ? a.offsetWidth : a.offsetHeight;
  const pb = horiz ? b.offsetWidth : b.offsetHeight;
  const tot = pa + pb;
  if (!(tot > 1)) return;
  const wsum = (s.sizes[i] ?? 1) + (s.sizes[i + 1] ?? 1);
  const start = horiz ? e.clientX : e.clientY;
  // Minimum grid: jangan biarkan panel mengecil di bawah batas yang masih bisa dipakai.
  const min = Math.min(Math.max(horiz ? MIN_GROUP_W : MIN_GROUP_H, horiz ? 110 : 64), tot / 2);
  const sizes = [...s.sizes];
  const cl = horiz ? "is-resizing-x" : "is-resizing-y";
  document.body.classList.add(cl);
  const move = (ev: PointerEvent) => {
    const na = clamp(pa + (horiz ? ev.clientX : ev.clientY) - start, min, tot - min);
    sizes[i] = (wsum * na) / tot;
    sizes[i + 1] = wsum - sizes[i];
    a.style.flexGrow = String(sizes[i]);
    b.style.flexGrow = String(sizes[i + 1]);
  };
  const done = (commit: boolean) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", key, true);
    document.body.classList.remove(cl);
    if (commit) setSizes(s.id, sizes);
    else {
      a.style.flexGrow = String(s.sizes[i]);
      b.style.flexGrow = String(s.sizes[i + 1]);
    }
  };
  const up = () => done(true);
  const cancel = () => done(false);
  const key = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") {
      ev.stopPropagation();
      done(false);
    }
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("keydown", key, true);
}
function equalize(s: SplitNode, i: number) {
  if (layoutStore.get().locked) return;
  const sizes = [...s.sizes];
  const half = (sizes[i] + sizes[i + 1]) / 2;
  sizes[i] = half;
  sizes[i + 1] = half;
  setSizes(s.id, sizes);
}

function nudgeSplit(s: SplitNode, i: number, deltaFrac: number, el?: HTMLElement | null) {
  if (layoutStore.get().locked) return;
  const sizes = [...s.sizes];
  const wsum = (sizes[i] ?? 1) + (sizes[i + 1] ?? 1);
  const sumAll = sizes.reduce((a, b) => a + b, 0) || 1;
  const horiz = s.dir === "row";
  const total = el ? (horiz ? el.clientWidth : el.clientHeight) : 0;
  const pairPx = total > 0 ? (wsum / sumAll) * total : 0;
  const minPx = horiz ? MIN_GROUP_W : MIN_GROUP_H;
  const minFrac = pairPx > 0 ? Math.min(0.45, minPx / pairPx) : 0.1;
  const na = clamp((sizes[i] ?? 1) + wsum * deltaFrac, wsum * minFrac, wsum * (1 - minFrac));
  sizes[i] = na;
  sizes[i + 1] = wsum - na;
  setSizes(s.id, sizes, true);
}

function SplitView({ s, render }: { s: SplitNode; render: Render }) {
  const ref = useRef<HTMLDivElement>(null);
  const horiz = s.dir === "row";
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Minimum grid adaptif: saat ruang cukup pakai batas normal; saat jendela sangat kecil
  // batas diturunkan agar tidak ada anak yang terdorong keluar area (tombol tetap terjangkau).
  const n = Math.max(1, s.children.length);
  const minW = horiz ? Math.min(MIN_GROUP_W, box.w / n) : 0;
  const minH = horiz ? Math.min(MIN_GROUP_H, box.h) : Math.min(MIN_GROUP_H, box.h / n);
  return (
    <div ref={ref} className={cls("split", s.dir)} data-split={s.id}>
      {s.children.map((c, i) => (
        <Fragment key={c.id}>
          {i > 0 && (
            <div
              className={cls("splitter", s.dir)}
              role="separator"
              tabIndex={0}
              aria-orientation={horiz ? "vertical" : "horizontal"}
              aria-label={horiz ? "Ubah lebar panel — seret atau tekan panah kiri/kanan" : "Ubah tinggi panel — seret atau tekan panah atas/bawah"}
              aria-valuenow={Math.round(((s.sizes[i - 1] ?? 1) / ((s.sizes[i - 1] ?? 1) + (s.sizes[i] ?? 1))) * 100)}
              aria-valuemin={10}
              aria-valuemax={90}
              title="Seret atau fokus lalu tekan panah untuk mengubah ukuran · klik ganda / Enter untuk menyamakan"
              onPointerDown={(e) => startSplit(e, s, i - 1, ref.current)}
              onDoubleClick={() => equalize(s, i - 1)}
              onKeyDown={(e) => {
                const step = e.shiftKey ? 0.1 : e.ctrlKey || e.metaKey ? 0.015 : 0.05;
                if (horiz && e.key === "ArrowLeft") return void (e.preventDefault(), nudgeSplit(s, i - 1, -step, ref.current));
                if (horiz && e.key === "ArrowRight") return void (e.preventDefault(), nudgeSplit(s, i - 1, step, ref.current));
                if (!horiz && e.key === "ArrowUp") return void (e.preventDefault(), nudgeSplit(s, i - 1, -step, ref.current));
                if (!horiz && e.key === "ArrowDown") return void (e.preventDefault(), nudgeSplit(s, i - 1, step, ref.current));
                if (e.key === "Enter" || e.key === "Home") return void (e.preventDefault(), equalize(s, i - 1));
              }}
            />
          )}
          <div className="split-child" style={{ flex: `${s.sizes[i] ?? 1} 1 0px`, minWidth: minW, minHeight: minH }}>
            <NodeView node={c} render={render} />
          </div>
        </Fragment>
      ))}
    </div>
  );
}
function NodeView({ node, render }: { node: LayoutNode; render: Render }) {
  return node.type === "group" ? <GroupView g={node} render={render} /> : <SplitView s={node} render={render} />;
}

// ---------- Grup tab ----------
function GroupView({ g, render, float, tight }: { g: GroupNode; render: Render; float?: FloatWin; tight?: boolean }) {
  const maxed = useLayoutState((s) => s.live[s.ws]?.max === g.id);
  const focus = useLayoutState((s) => s.focus);
  const stripRef = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  const nTabs = g.tabs.length;
  useLayoutEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    const check = () => setOverflow(el.scrollWidth > el.clientWidth + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [nTabs]);
  useLayoutEffect(() => {
    const el = stripRef.current;
    const t = el?.querySelector<HTMLElement>(`[data-tab-id="${g.active}"]`);
    if (!el || !t) return;
    if (t.offsetLeft < el.scrollLeft) el.scrollLeft = t.offsetLeft;
    else if (t.offsetLeft + t.offsetWidth > el.scrollLeft + el.clientWidth) el.scrollLeft = t.offsetLeft + t.offsetWidth - el.clientWidth;
  }, [g.active, overflow, nTabs]);
  const isMax = float ? !!float.max : maxed;
  return (
    <div className={cls("grp", !float && maxed && "max", focus === g.active && "focus")} data-group-id={g.id} onPointerDownCapture={() => setFocus(g.active)}>
      <div
        className="grp-head"
        data-grphead
        onPointerDown={(e) => beginDrag(e, float ? { kind: "float", fid: float.id } : { kind: "group", gid: g.id })}
        onDoubleClick={() => toggleMax(g.id)}
        onContextMenu={(e) => {
          e.preventDefault();
          openMenu(e, panelMenu(g.active, g.id));
        }}
      >
        {float && (
          <span className="grip" title="Seret untuk memindahkan jendela">
            <GripVertical />
          </span>
        )}
        <div className="tabstrip" data-tabstrip ref={stripRef}>
          {/* Tablist kosong memiliki tab lewat aria-owns: tombol tutup tetap di luar
              widget tab sehingga tidak ada kontrol interaktif bersarang di dalam tab. */}
          <div className="tablist" role="tablist" aria-label="Panel yang terbuka" aria-owns={g.tabs.map((id) => `tab-${id}`).join(" ")} />
          {g.tabs.map((id, ti) => {
            const meta = PANEL_MAP.get(id);
            if (!meta) return null;
            const Icon = meta.icon;
            return (
              <div key={id} className={cls("tabwrap", id === g.active && "active")} data-tab-id={id}>
                <div
                  role="tab"
                  id={`tab-${id}`}
                  tabIndex={id === g.active ? 0 : -1}
                  aria-selected={id === g.active}
                  className={cls("tab", id === g.active && "active", meta.kind === "doc" && "doc")}
                  title={`${meta.title} — ${meta.desc}\nSeret tab untuk memindahkan panel ini saja · panah kiri/kanan ganti tab · Delete menutup tab · klik ganda untuk maksimalkan · klik kanan untuk menu`}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    e.stopPropagation();
                    activate(g.id, id);
                    beginDrag(e, { kind: "panel", panel: id });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === "Home" || e.key === "End") {
                      e.preventDefault();
                      e.stopPropagation();
                      const ni = e.key === "Home" ? 0 : e.key === "End" ? g.tabs.length - 1 : (ti + (e.key === "ArrowRight" ? 1 : -1) + g.tabs.length) % g.tabs.length;
                      const nid = g.tabs[ni];
                      activate(g.id, nid);
                      document.getElementById(`tab-${nid}`)?.focus();
                    } else if (e.key === "Delete") {
                      e.preventDefault();
                      e.stopPropagation();
                      closePanel(id);
                    } else if ((e.shiftKey && e.key === "F10") || e.key === "ContextMenu") {
                      e.preventDefault();
                      e.stopPropagation();
                      const rect = e.currentTarget.getBoundingClientRect();
                      openMenu({ x: rect.left, y: rect.bottom + 2 }, panelMenu(id, g.id));
                    }
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    toggleMax(g.id);
                  }}
                  onAuxClick={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      closePanel(id);
                    }
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    openMenu(e, panelMenu(id, g.id));
                  }}
                >
                  <Icon className="ico" />
                  <span className="tab-t">{meta.title}</span>
                  {dockHooks.badge(id)}
                </div>
                <button className="tab-x" aria-label={`Tutup ${meta.title}`} title={`Tutup ${meta.title}`} tabIndex={-1} onPointerDown={stop} onDoubleClick={stop} onClick={() => closePanel(id)}>
                  <X />
                </button>
              </div>
            );
          })}
        </div>
        <div className="grp-ctl" onPointerDown={stop} onDoubleClick={stop}>
          {overflow && (
            <button
              className="hbtn"
              aria-label="Daftar semua tab di kelompok ini"
              title="Daftar semua tab di kelompok ini"
              onClick={(e) =>
                openMenu(
                  e,
                  g.tabs.map((t) => ({ label: panelTitle(t), icon: PANEL_MAP.get(t)?.icon, checked: t === g.active, run: () => activate(g.id, t) })),
                )
              }
            >
              <ChevronDown />
            </button>
          )}
          <button className="hbtn" data-act="menu" aria-label="Menu panel" title="Menu panel: pindahkan, pisahkan, gabung, float… (Alt+Shift+M)" onClick={(e) => openMenu(e, panelMenu(g.active, g.id))}>
            <MoreVertical />
          </button>
          {float ? (
            <button className="hbtn" data-act="dock" aria-label="Dock kembali ke workspace" title="Dock kembali ke workspace" onClick={() => dockPanels([g.active, ...g.tabs.filter((t) => t !== g.active)])}>
              <Dock />
            </button>
          ) : (
            <>
              <button className="hbtn opt" data-act="autohide" aria-label="Auto-hide ke tepi" title="Auto-hide: sembunyikan panel aktif ke tepi (Alt+Shift+H)" onClick={() => autoHide([g.active])}>
                <Pin />
              </button>
              <button className="hbtn opt" data-act="float" aria-label="Lepas menjadi floating window" title="Lepas panel aktif menjadi floating di dalam ruang kerja (Alt+Shift+F)" onClick={() => floatPanel(g.active)}>
                <Square />
              </button>
              {dockHooks.detachOutsideWindow && (
                <button
                  className="hbtn opt"
                  data-act="detach-os"
                  aria-label="Lepas ke jendela desktop independen"
                  title="Lepas panel ke Jendela Desktop Independen / Monitor Kedua (seret keluar jendela utama atau klik di sini)"
                  onClick={() => dockHooks.detachOutsideWindow?.(g.active)}
                >
                  <ExternalLink />
                </button>
              )}
            </>
          )}
          <button className="hbtn opt2" data-act="max" aria-label={isMax ? "Restore panel" : "Maksimalkan panel"} title={isMax ? "Restore (Alt+Shift+Enter)" : "Maksimalkan (Alt+Shift+Enter)"} onClick={() => toggleMax(g.id)}>
            {isMax ? <Minimize2 /> : <Maximize2 />}
          </button>
          <button className="hbtn" data-act="close" aria-label="Tutup panel aktif" title="Tutup panel aktif (Alt+W)" onClick={() => closePanel(g.active)}>
            <X />
          </button>
        </div>
      </div>
      <div className="grp-body" data-panel={g.active} style={tight ? { overflow: "auto" } : undefined}>
        {render(g.active)}
      </div>
    </div>
  );
}

// ---------- Floating window ----------
const HANDLES = ["n", "s", "e", "w", "ne", "nw", "se", "sw"] as const;
const HANDLE_CURSOR: Record<(typeof HANDLES)[number], string> = {
  n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize",
  ne: "nesw-resize", sw: "nesw-resize", nw: "nwse-resize", se: "nwse-resize",
};
function startResize(e: RPE, f: FloatWin, dir: (typeof HANDLES)[number], el: HTMLElement | null) {
  if (!el || e.button !== 0 || layoutStore.get().locked) return;
  e.preventDefault();
  e.stopPropagation();
  const curArea = () => {
    const a = document.getElementById("dock-area");
    return { w: a ? a.clientWidth : window.innerWidth, h: a ? a.clientHeight : window.innerHeight };
  };
  // r0 = rect yang SEDANG terlihat (sudah dijepit render), bukan angka tersimpan yang mungkin usang.
  const r0 = fitRect({ x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight }, curArea());
  const sx = e.clientX;
  const sy = e.clientY;
  let r = { ...r0 };
  const move = (ev: PointerEvent) => {
    const area = curArea();
    const dx = ev.clientX - sx;
    const dy = ev.clientY - sy;
    const minW = Math.min(MIN_FLOAT_W, Math.max(1, area.w));
    const minH = Math.min(MIN_FLOAT_H, Math.max(1, area.h));
    r = { ...r0 };
    if (dir.includes("e")) {
      const maxW = Math.max(1, area.w - r0.x);
      r.w = clamp(r0.w + dx, Math.min(minW, maxW), maxW);
    }
    if (dir.includes("s")) {
      const maxH = Math.max(1, area.h - r0.y);
      r.h = clamp(r0.h + dy, Math.min(minH, maxH), maxH);
    }
    if (dir.includes("w")) {
      const right = Math.max(1, Math.min(area.w, r0.x + r0.w));
      r.w = clamp(r0.w - dx, Math.min(minW, right), right);
      r.x = right - r.w;
    }
    if (dir.includes("n")) {
      const bottom = Math.max(1, Math.min(area.h, r0.y + r0.h));
      r.h = clamp(r0.h - dy, Math.min(minH, bottom), bottom);
      r.y = bottom - r.h;
    }
    r = fitRect(r, area);
    Object.assign(el.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
  };
  const done = (commit: boolean) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", key, true);
    document.body.classList.remove("is-resizing");
    document.body.style.cursor = "";
    if (commit) {
      const cur = getLayout().floats.find((x) => x.id === f.id);
      if (!cur || cur.x !== r.x || cur.y !== r.y || cur.w !== r.w || cur.h !== r.h) setFloatRect(f.id, r);
    } else Object.assign(el.style, { left: `${r0.x}px`, top: `${r0.y}px`, width: `${r0.w}px`, height: `${r0.h}px` });
  };
  const up = () => done(true);
  const cancel = () => done(false);
  const key = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      done(false);
    }
  };
  document.body.classList.add("is-resizing");
  document.body.style.cursor = HANDLE_CURSOR[dir];
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("keydown", key, true);
}

function FloatView({ f, area, render }: { f: FloatWin; area: { w: number; h: number }; render: Render }) {
  const ref = useRef<HTMLDivElement>(null);
  // Sebelum area terukur (render awal/SSR) pakai viewport logis bawaan agar tidak melompat jauh.
  const measured = area.w >= 1 && area.h >= 1;
  const box = fitRect(f, measured ? area : { w: 1280, h: 720 });
  const tight = box.w < MIN_FLOAT_W || box.h < MIN_FLOAT_H;
  const style = f.max
    ? { left: 0, top: 0, width: "100%", height: "100%", zIndex: 60 + Math.max(0, f.z), minWidth: 0, minHeight: 0 }
    : { left: box.x, top: box.y, width: box.w, height: box.h, zIndex: 60 + Math.max(0, f.z), minWidth: tight ? 0 : undefined, minHeight: tight ? 0 : undefined };
  return (
    <div ref={ref} className={cls("float", f.max && "max")} data-float-id={f.id} style={style} onPointerDownCapture={() => raiseFloat(f.id)}>
      <GroupView g={f.group} render={render} float={f} tight={tight} />
      {!f.max && HANDLES.map((d) => <div key={d} data-rz={d} className={`rz rz-${d}`} onPointerDown={(e) => startResize(e, f, d, ref.current)} />)}
    </div>
  );
}

// ---------- Auto-hide ----------
function Strip({ side, items }: { side: Side; items: AutoHide[] }) {
  const flyout = useLayoutState((s) => s.flyout);
  if (!items.length) return null;
  return (
    <div className={cls("ah-strip", side)} style={{ overflow: "auto", maxWidth: side === "bottom" ? "100%" : undefined, maxHeight: side === "bottom" ? undefined : "100%" }}>
      {items.map((a) => {
        const m = PANEL_MAP.get(a.panel);
        if (!m) return null;
        const I = m.icon;
        return (
          <button
            key={a.panel}
            className={cls("ah-tab", flyout === a.panel && "on")}
            data-ah={a.panel}
            style={{ flex: "none" }}
            title={`${m.title} (auto-hide) — klik untuk menampilkan, klik kanan untuk pilihan`}
            onClick={() => setFlyout(flyout === a.panel ? null : a.panel)}
            onContextMenu={(e) => {
              e.preventDefault();
              openMenu(e, panelMenu(a.panel, null));
            }}
          >
            <I className="ico" />
            <span>{m.title}</span>
          </button>
        );
      })}
    </div>
  );
}

function Flyout({ a, render, area }: { a: AutoHide; render: Render; area: { w: number; h: number } }) {
  const ref = useRef<HTMLDivElement>(null);
  const m = PANEL_MAP.get(a.panel);
  if (!m) return null;
  const I = m.icon;
  const horiz = a.side !== "bottom";
  const limits = () => {
    const el = typeof document !== "undefined" ? document.getElementById("dock-area") : null;
    const live = horiz ? (el ? el.clientWidth : area.w) : (el ? el.clientHeight : area.h);
    const span = live >= 1 ? live : horiz ? 900 : 600;
    const hi = Math.max(1, span - FLYOUT_MARGIN);
    return { lo: Math.min(horiz ? 180 : 120, hi), hi };
  };
  const lim = limits();
  const shown = clamp(a.size, lim.lo, lim.hi);
  const style = horiz ? { width: shown } : { height: shown };
  const rz = (e: RPE) => {
    const el = ref.current;
    if (!el || e.button !== 0 || layoutStore.get().locked) return;
    e.preventDefault();
    e.stopPropagation();
    const s0 = horiz ? el.offsetWidth : el.offsetHeight;
    const p0 = horiz ? e.clientX : e.clientY;
    let s = s0;
    const cl = horiz ? "is-resizing-x" : "is-resizing-y";
    document.body.classList.add(cl);
    const move = (ev: PointerEvent) => {
      const { lo, hi } = limits();
      const d = (horiz ? ev.clientX : ev.clientY) - p0;
      s = clamp(a.side === "left" ? s0 + d : s0 - d, lo, hi);
      if (horiz) el.style.width = `${s}px`;
      else el.style.height = `${s}px`;
    };
    const done = (commit: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      document.body.classList.remove(cl);
      if (commit) setAutoHideSize(a.panel, s);
      else if (horiz) el.style.width = `${s0}px`;
      else el.style.height = `${s0}px`;
    };
    const up = () => done(true);
    const cancel = () => done(false);
    const key = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        done(false);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
  };
  return (
    <div ref={ref} className={cls("flyout", a.side)} style={style} data-flyout={a.panel} onPointerDownCapture={() => setFocus(a.panel)}>
      <div className="grp-head">
        <div className="fly-title">
          <I className="ico" />
          <span>{m.title}</span>
          <em>auto-hide</em>
        </div>
        <div className="grp-ctl">
          <button className="hbtn" data-act="pin" aria-label="Pin panel ke workspace" title="Pin: dock permanen di workspace" onClick={() => dockPanels([a.panel])}>
            <PinOff />
          </button>
          <button className="hbtn" aria-label="Lepas menjadi floating" title="Lepas menjadi floating" onClick={() => floatPanel(a.panel)}>
            <ExternalLink />
          </button>
          <button className="hbtn" aria-label="Sembunyikan flyout" title="Sembunyikan (Esc)" onClick={() => setFlyout(null)}>
            <X />
          </button>
        </div>
      </div>
      <div className="grp-body" data-panel={a.panel}>
        {render(a.panel)}
      </div>
      <div
        className={cls("fly-rz", a.side)}
        data-fly-rz={a.side}
        role="separator"
        tabIndex={0}
        aria-orientation={horiz ? "vertical" : "horizontal"}
        aria-valuenow={Math.round(shown)}
        aria-valuemin={lim.lo}
        aria-valuemax={lim.hi}
        aria-label={`Ubah ukuran flyout ${m.title}`}
        title="Seret atau tekan panah untuk mengubah ukuran flyout"
        onPointerDown={rz}
        onKeyDown={(e) => {
          if (layoutStore.get().locked) return;
          const step = e.shiftKey ? 48 : 20;
          const { lo, hi } = limits();
          if (horiz && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
            e.preventDefault();
            const sign = (a.side === "left" ? 1 : -1) * (e.key === "ArrowRight" ? 1 : -1);
            setAutoHideSize(a.panel, clamp(shown + sign * step, lo, hi));
          } else if (!horiz && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
            e.preventDefault();
            const sign = e.key === "ArrowUp" ? 1 : -1;
            setAutoHideSize(a.panel, clamp(shown + sign * step, lo, hi));
          }
        }}
      />
    </div>
  );
}

// ---------- Root ----------
export function DockView({ render, empty }: { render: Render; empty: ReactNode }) {
  const layout = useLayout();
  const flyout = useLayoutState((s) => s.flyout);
  const areaRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  // O12: setiap perubahan area (resize jendela, zoom/DPI, monitor lepas) merekonsiliasi layout:
  // float dijepit utuh ke dalam area, ukuran minumum dijaga, dan layout lama dinormalisasi.
  useLayoutEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    let raf = 0;
    let mq: MediaQueryList | null = null;
    const sync = () => {
      raf = 0;
      const area = { w: el.clientWidth, h: el.clientHeight };
      setSize(area);
      if (area.w < 1 || area.h < 1) return; // panel tersembunyi: jangan ubah layout
      // Jangan menulis layout di tengah gestur seret/resize; gestur itu sendiri sudah
      // menjepit ke area terkini dan menyimpan rect final saat pointerup.
      const busy = ["is-dragging", "is-resizing", "is-resizing-x", "is-resizing-y"].some((c) => document.body.classList.contains(c));
      if (busy) return;
      const cur = getLayout();
      const res = reconcileLayout(cur, area, { dpr: window.devicePixelRatio });
      if (res.changed) apply(() => res.layout, false);
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(sync);
    };
    const onDpr = () => {
      watchDpr();
      schedule();
    };
    const watchDpr = () => {
      mq?.removeEventListener("change", onDpr);
      mq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      mq.addEventListener("change", onDpr);
    };
    sync();
    const ro = new ResizeObserver(schedule);
    ro.observe(el);
    window.addEventListener("resize", schedule);
    window.visualViewport?.addEventListener("resize", schedule);
    watchDpr();
    return () => {
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("resize", schedule);
      window.visualViewport?.removeEventListener("resize", schedule);
      mq?.removeEventListener("change", onDpr);
    };
  }, []);
  useEffect(() => {
    if (!flyout) return;
    const on = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest?.(".flyout, .ah-strip, .ctx-menu, .dlg-back, .ribbon, .titlebar, .palette")) return;
      setFlyout(null);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) setFlyout(null);
    };
    window.addEventListener("pointerdown", on, true);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", on, true);
      window.removeEventListener("keydown", key);
    };
  }, [flyout]);
  const ah = (side: Side) => layout.autohide.filter((a) => a.side === side);
  const fly = flyout ? layout.autohide.find((a) => a.panel === flyout) : null;
  return (
    <div className="dock-wrap">
      <Strip side="left" items={ah("left")} />
      <div className="dock-col">
        <div id="dock-area" ref={areaRef} className="dock-area">
          {layout.root ? <NodeView node={layout.root} render={render} /> : empty}
          {layout.floats.map((f) => (
            <FloatView key={f.id} f={f} area={size} render={render} />
          ))}
          {fly && <Flyout key={fly.panel} a={fly} render={render} area={size} />}
        </div>
        <Strip side="bottom" items={ah("bottom")} />
      </div>
      <Strip side="right" items={ah("right")} />
      <DragOverlay />
    </div>
  );
}
