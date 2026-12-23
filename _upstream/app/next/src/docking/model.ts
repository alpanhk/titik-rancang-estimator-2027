// DOCKING ENGINE — model layout (murni, dapat diserialisasi ke JSON) dan operasi strukturnya.
// Tidak bergantung pada React maupun data proyek. Identitas panel berupa string stabil (mis. "doc.rab").

export type Zone = "center" | "left" | "right" | "top" | "bottom";
export type Side = "left" | "right" | "bottom";
export interface GroupNode {
  type: "group";
  id: string;
  tabs: string[];
  active: string;
}
export interface SplitNode {
  type: "split";
  id: string;
  dir: "row" | "col";
  children: LayoutNode[];
  sizes: number[];
}
export type LayoutNode = GroupNode | SplitNode;
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface FloatWin extends Rect {
  id: string;
  z: number;
  max?: boolean;
  /** Disiapkan untuk desktop multi-monitor: id layar tujuan jendela OS. */
  screen?: string;
  group: GroupNode;
}
export interface AutoHide {
  panel: string;
  side: Side;
  size: number;
}
export interface Layout {
  root: LayoutNode | null;
  floats: FloatWin[];
  autohide: AutoHide[];
  /** id grup yang sedang dimaksimalkan */
  max: string | null;
  /** posisi floating terakhir tiap panel */
  mem: Record<string, Rect>;
  /**
   * O12: panel yang dipin — tetap terbuka di workspace dan tidak boleh
   * di-auto-hide/di-float sampai dilepas pinnya. Opsional agar layout lama
   * (tanpa bidang ini) tetap dapat dipulihkan.
   */
  pinned?: string[];
}
export type EdgeZone = Exclude<Zone, "center">;
export type Target = { kind: "group"; gid: string; zone: Zone; index?: number } | { kind: "root"; zone: EdgeZone } | { kind: "float"; rect: Rect };

let seq = 0;
export const nid = (p: string) => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;
export const mkGroup = (tabs: string[], active?: string): GroupNode => ({ type: "group", id: nid("g"), tabs: [...tabs], active: active && tabs.includes(active) ? active : tabs[0] });
export const mkSplit = (dir: "row" | "col", sizes: number[], ...children: LayoutNode[]): SplitNode => ({ type: "split", id: nid("s"), dir, sizes, children });
export const clone = (l: Layout): Layout => JSON.parse(JSON.stringify(l)) as Layout;
export const emptyLayout = (): Layout => ({ root: null, floats: [], autohide: [], max: null, mem: {}, pinned: [] });

export function dockedGroups(n: LayoutNode | null, out: GroupNode[] = []): GroupNode[] {
  if (!n) return out;
  if (n.type === "group") out.push(n);
  else n.children.forEach((c) => dockedGroups(c, out));
  return out;
}
export const allGroups = (l: Layout) => [...dockedGroups(l.root), ...l.floats.map((f) => f.group)];
export const findGroup = (l: Layout, gid: string) => allGroups(l).find((g) => g.id === gid) ?? null;
export const groupOf = (l: Layout, panel: string) => allGroups(l).find((g) => g.tabs.includes(panel)) ?? null;
export const floatOf = (l: Layout, gid: string) => l.floats.find((f) => f.group.id === gid) ?? null;
export const isOpen = (l: Layout, panel: string) => !!groupOf(l, panel) || l.autohide.some((a) => a.panel === panel);
export const openPanels = (l: Layout) => [...allGroups(l).flatMap((g) => g.tabs), ...l.autohide.map((a) => a.panel)];

export function findSplit(n: LayoutNode | null, id: string): SplitNode | null {
  if (!n || n.type === "group") return null;
  if (n.id === id) return n;
  for (const c of n.children) {
    const r = findSplit(c, id);
    if (r) return r;
  }
  return null;
}

function prune(n: LayoutNode): LayoutNode | null {
  if (n.type === "group") return n.tabs.length ? n : null;
  const kids: LayoutNode[] = [];
  const sizes: number[] = [];
  n.children.forEach((c, i) => {
    const r = prune(c);
    if (!r) return;
    const slot = n.sizes[i] ?? 1;
    if (r.type === "split" && r.dir === n.dir) {
      const tot = r.sizes.reduce((a, b) => a + b, 0) || 1;
      r.children.forEach((cc, j) => {
        kids.push(cc);
        sizes.push((slot * r.sizes[j]) / tot);
      });
    } else {
      kids.push(r);
      sizes.push(slot);
    }
  });
  if (!kids.length) return null;
  if (kids.length === 1) return kids[0];
  n.children = kids;
  n.sizes = sizes;
  return n;
}

/** Merapikan pohon: buang grup kosong, satukan split searah, perbaiki tab aktif. */
export function cleanup(l: Layout): Layout {
  l.root = l.root ? prune(l.root) : null;
  l.floats = l.floats.filter((f) => f.group.tabs.length);
  allGroups(l).forEach((g) => {
    if (!g.tabs.includes(g.active)) g.active = g.tabs[0];
  });
  if (l.max && !findGroup(l, l.max)) l.max = null;
  return l;
}

function remember(l: Layout, panel: string) {
  const g = groupOf(l, panel);
  const f = g ? floatOf(l, g.id) : null;
  if (f && !f.max) l.mem[panel] = { x: f.x, y: f.y, w: f.w, h: f.h };
}

/** Melepas satu panel dari grup / auto-hide tanpa merapikan pohon. */
export function detach(l: Layout, panel: string) {
  remember(l, panel);
  const g = groupOf(l, panel);
  if (g) {
    const i = g.tabs.indexOf(panel);
    g.tabs.splice(i, 1);
    if (g.active === panel) g.active = g.tabs[Math.max(0, i - 1)] ?? "";
  }
  l.autohide = l.autohide.filter((a) => a.panel !== panel);
}

function parentOf(n: LayoutNode, gid: string): SplitNode | null {
  if (n.type === "group") return null;
  for (const c of n.children) {
    if (c.type === "group") {
      if (c.id === gid) return n;
    } else {
      const r = parentOf(c, gid);
      if (r) return r;
    }
  }
  return null;
}

const dirOf = (z: EdgeZone) => (z === "left" || z === "right" ? "row" : "col");
const isBefore = (z: EdgeZone) => z === "left" || z === "top";

/** Dock relatif terhadap grup lain (nested split). */
export function insertRel(l: Layout, gid: string, zone: EdgeZone, ng: GroupNode, ratio: number) {
  const dir = dirOf(zone);
  const before = isBefore(zone);
  const pair = (t: LayoutNode): SplitNode => mkSplit(dir, before ? [ratio, 1 - ratio] : [1 - ratio, ratio], ...(before ? [ng, t] : [t, ng]));
  if (!l.root) {
    l.root = ng;
    return;
  }
  if (l.root.type === "group") {
    l.root = pair(l.root);
    return;
  }
  const par = parentOf(l.root, gid);
  if (!par) {
    insertRoot(l, zone, ng, ratio);
    return;
  }
  const i = par.children.findIndex((c) => c.type === "group" && c.id === gid);
  const s = par.sizes[i] ?? 1;
  if (par.dir === dir) {
    par.children.splice(before ? i : i + 1, 0, ng);
    par.sizes.splice(i, 1, ...(before ? [s * ratio, s * (1 - ratio)] : [s * (1 - ratio), s * ratio]));
  } else {
    par.children[i] = pair(par.children[i]);
  }
}

/** Dock relatif terhadap seluruh workspace. */
export function insertRoot(l: Layout, zone: EdgeZone, ng: GroupNode, ratio: number) {
  if (!l.root) {
    l.root = ng;
    return;
  }
  const dir = dirOf(zone);
  const before = isBefore(zone);
  if (l.root.type === "split" && l.root.dir === dir) {
    const tot = l.root.sizes.reduce((a, b) => a + b, 0) || 1;
    const s = (tot * ratio) / (1 - ratio);
    if (before) {
      l.root.children.unshift(ng);
      l.root.sizes.unshift(s);
    } else {
      l.root.children.push(ng);
      l.root.sizes.push(s);
    }
  } else {
    l.root = mkSplit(dir, before ? [ratio, 1 - ratio] : [1 - ratio, ratio], ...(before ? [ng, l.root] : [l.root, ng]));
  }
}

/** Memindahkan satu atau beberapa panel ke target. Panel lain di grup asal TIDAK ikut berpindah. */
export function movePanels(l: Layout, panels: string[], target: Target, ratio = 0.5, activate?: string): Layout {
  if (!panels.length) return l;
  if (target.kind === "group") {
    const tg = findGroup(l, target.gid);
    if (!tg) return l;
    const zone: Zone = floatOf(l, tg.id) ? "center" : target.zone;
    if (zone === "center") {
      let idx = Math.min(target.index ?? tg.tabs.length, tg.tabs.length);
      panels.forEach((p) => {
        const cur = tg.tabs.indexOf(p);
        if (cur >= 0) {
          tg.tabs.splice(cur, 1);
          if (cur < idx) idx--;
        } else detach(l, p);
      });
      tg.tabs.splice(idx, 0, ...panels);
      tg.active = activate ?? panels[0];
    } else {
      if (tg.tabs.length === panels.length && panels.every((p) => tg.tabs.includes(p))) return l;
      panels.forEach((p) => detach(l, p));
      insertRel(l, tg.id, zone, mkGroup(panels, activate), ratio);
    }
  } else if (target.kind === "root") {
    panels.forEach((p) => detach(l, p));
    cleanup(l);
    insertRoot(l, target.zone, mkGroup(panels, activate), ratio);
  } else {
    panels.forEach((p) => detach(l, p));
    const z = Math.max(0, ...l.floats.map((f) => f.z)) + 1;
    l.floats.push({ id: nid("f"), ...target.rect, z, group: mkGroup(panels, activate) });
    panels.forEach((p) => (l.mem[p] = { ...target.rect }));
  }
  return cleanup(l);
}

export function closePanels(l: Layout, panels: string[]): Layout {
  panels.forEach((p) => detach(l, p));
  return cleanup(l);
}

export function toAutoHide(l: Layout, panels: string[], side: Side, size: number): Layout {
  panels.forEach((p) => {
    detach(l, p);
    l.autohide.push({ panel: p, side, size });
  });
  return cleanup(l);
}

/** Membuang id panel yang tidak dikenal (mis. layout tersimpan dari versi lama). */
export function sanitize(l: Layout, valid: (id: string) => boolean): Layout {
  const out: Layout = { ...emptyLayout(), ...l };
  allGroups(out).forEach((g) => {
    g.tabs = g.tabs.filter(valid);
  });
  out.autohide = (out.autohide ?? []).filter((a) => valid(a.panel));
  out.floats = out.floats ?? [];
  out.mem = out.mem ?? {};
  return cleanup(out);
}
