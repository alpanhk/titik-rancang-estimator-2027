// Model tampilan Multi RAB milik A2. Fungsi murni tanpa state global:
// pohon lokasi/gedung/RAB, tab, pencarian lintas RAB, perbandingan dua sheet,
// serta perencanaan perpindahan (drag-drop / keyboard) yang aman.
// Tipe di sini struktural dan kompatibel dengan MultiNode/SheetO milik A1
// (domain/multiO.ts); tidak ada data bisnis yang disimpan di lapisan UI.

export type NodeKind = "lokasi" | "gedung" | "rab";

/** Bentuk tampilan MultiNode (A1). Field sama persis dengan kontrak O1. */
export interface MultiNodeLike {
  id: string;
  parentId: string | null;
  kind: NodeKind;
  name: string;
  area?: string;
  locked?: boolean;
  templateId?: string;
  mode?: "bebas" | "terhubung" | "penyesuaian";
  overrides?: string[];
}

/** Bentuk item RAB yang cukup untuk pencarian/ringkasan (tanpa mengimpor domain). */
export interface ItemLike {
  id: string;
  name: string;
  type?: "group" | "item";
  level?: number;
  ahsp?: string;
  code?: string;
  unit?: string;
  qty?: number;
  price?: number;
  vol?: unknown[];
}

export interface SheetLike {
  node: MultiNodeLike;
  project: { id: string; info?: { name?: string }; items?: ItemLike[] };
}

/** Baris navigator: hasil pipih pohon dengan area/kunci warisan induk. */
export interface TreeRow {
  node: MultiNodeLike;
  depth: number;
  /** Indeks di antara saudara kandung (urutan array = urutan saudara). */
  index: number;
  /** Indeks baris induk pada hasil pipih; null untuk akar. */
  parentIndex: number | null;
  hasChildren: boolean;
  /** Kode wilayah empat digit efektif (warisan induk terdekat). */
  area: string;
  /** Node yang mengunci baris ini (diri sendiri atau leluhur); null bila tidak terkunci. */
  lockedBy: { id: string; name: string } | null;
  /** parentId menunjuk node yang tidak ada (data perlu diperbaiki). */
  orphan: boolean;
  /** Node berada dalam siklus induk (tidak tercapai dari akar). */
  cycle: boolean;
}

const AREA_RE = /^\d{4}$/;
export const isAreaCode = (v: string) => AREA_RE.test(v.trim());
export const normArea = (v: string | undefined) => (v && AREA_RE.test(v.trim()) ? v.trim() : "");

export const KIND_LABEL: Record<NodeKind, string> = { lokasi: "Lokasi", gedung: "Gedung", rab: "RAB" };
export const KIND_ORDER: NodeKind[] = ["lokasi", "gedung", "rab"];

/** Aturan isi pohon tampilan sesuai kontrak A1: hanya RAB yang tidak boleh punya anak. */
export function allowedChildKind(parent: NodeKind | null, child: NodeKind): { ok: boolean; reason?: string } {
  void child;
  if (parent === "rab") return { ok: false, reason: "RAB tidak dapat memiliki isi di dalamnya" };
  return { ok: true };
}

/**
 * Pipihkan node menjadi baris pohon berurutan (akar lebih dulu, lalu anak).
 * Tahan data rusak: node yatim tampil sebagai akar bertanda, siklus tidak membuat loop tak berujung.
 */
export function buildTreeRows(nodes: readonly MultiNodeLike[]): TreeRow[] {
  if (!Array.isArray(nodes)) return [];
  const byId = new Map<string, MultiNodeLike>();
  for (const n of nodes) if (!byId.has(n.id)) byId.set(n.id, n);
  const children = new Map<string | null, MultiNodeLike[]>();
  for (const n of nodes) {
    const pid = n.parentId && byId.has(n.parentId) ? n.parentId : null;
    const arr = children.get(pid) ?? [];
    arr.push(n);
    children.set(pid, arr);
  }
  const out: TreeRow[] = [];
  const rowIndex = new Map<string, number>();
  const visited = new Set<string>();
  const walk = (pid: string | null, depth: number, parentIndex: number | null, parentArea: string, parentLock: { id: string; name: string } | null) => {
    const list = children.get(pid) ?? [];
    list.forEach((node, index) => {
      if (visited.has(node.id)) return;
      visited.add(node.id);
      const area = normArea(node.area) || parentArea;
      const lockedBy = node.locked ? { id: node.id, name: node.name } : parentLock;
      const kids = (children.get(node.id) ?? []).filter((k) => !visited.has(k.id));
      const row: TreeRow = {
        node,
        depth,
        index,
        parentIndex,
        hasChildren: kids.length > 0,
        area,
        lockedBy,
        orphan: !!node.parentId && !byId.has(node.parentId),
        cycle: false,
      };
      rowIndex.set(node.id, out.length);
      out.push(row);
      walk(node.id, depth + 1, out.length - 1, area, lockedBy);
    });
  };
  walk(null, 0, null, "", null);
  // Sisa node (siklus atau induk hilang berantai) tetap ditampilkan sekali agar data tidak "hilang diam-diam".
  for (const n of nodes) {
    if (visited.has(n.id)) continue;
    const area = normArea(n.area);
    const lockedBy = n.locked ? { id: n.id, name: n.name } : null;
    const row: TreeRow = {
      node: n,
      depth: 0,
      index: out.length,
      parentIndex: null,
      hasChildren: false,
      area,
      lockedBy,
      orphan: !!n.parentId && !byId.has(n.parentId),
      cycle: true,
    };
    visited.add(n.id);
    rowIndex.set(n.id, out.length);
    out.push(row);
  }
  return out;
}

/** Sembunyikan keturunan node yang dilipat. */
export function visibleTreeRows(rows: readonly TreeRow[], collapsed: Readonly<Record<string, true>>): TreeRow[] {
  const out: TreeRow[] = [];
  let hideDepth = Infinity;
  for (const r of rows) {
    if (r.depth > hideDepth) continue;
    hideDepth = Infinity;
    out.push(r);
    if (r.hasChildren && collapsed[r.node.id]) hideDepth = r.depth;
  }
  return out;
}

/** Urutan sheet pada pohon (dipakai tab dan pencarian). RAB boleh berada di akar/lokasi/gedung. */
export function rabNodesInOrder(rows: readonly TreeRow[]): TreeRow[] {
  return rows.filter((r) => r.node.kind === "rab");
}

/** Jalur nama dari akar sampai node (untuk remah/roti dan pesan konfirmasi). */
export function pathOf(rows: readonly TreeRow[], id: string): string[] {
  const byId = new Map(rows.map((r) => [r.node.id, r]));
  const out: string[] = [];
  let cur = byId.get(id);
  let guard = 0;
  while (cur && guard++ < rows.length + 1) {
    out.unshift(cur.node.name);
    cur = cur.parentIndex === null ? undefined : rows[cur.parentIndex];
  }
  return out;
}

// ---------- Pilihan node vs RAB aktif ----------

/**
 * Dua hal yang sering tertukar di UI: node yang SEDANG DIPILIH (boleh lokasi atau
 * gedung) dan RAB yang SEDANG AKTIF (lembar kerja). Memilih induk tidak boleh
 * mengganti RAB aktif; model ini hanya membaca, tidak mengubah proyek.
 */
export interface NavSelection {
  /** Pilihan eksplisit pengguna; null bila belum ada. */
  selected: TreeRow | null;
  /** Node RAB aktif (lembar kerja). */
  active: TreeRow | null;
  /** Baris yang ditampilkan sebagai pilihan: pilihan eksplisit, jatuh ke RAB aktif. */
  shown: TreeRow | null;
  shownIsActive: boolean;
  activePath: string[];
  shownPath: string[];
}

export function navSelectionModel(rows: readonly TreeRow[], selectedId: string | null | undefined, activeId: string): NavSelection {
  const active = rows.find((r) => r.node.id === activeId) ?? null;
  const selected = selectedId ? rows.find((r) => r.node.id === selectedId) ?? null : null;
  const shown = selected ?? active;
  return {
    selected,
    active,
    shown,
    shownIsActive: !!shown && shown.node.id === activeId,
    activePath: activeId ? pathOf(rows, activeId) : [],
    shownPath: shown ? pathOf(rows, shown.node.id) : [],
  };
}

export interface NodePickAction {
  selectId: string;
  /** RAB yang boleh diaktifkan; null = pilihan ini tidak mengganti lembar kerja. */
  switchSheetId: string | null;
}

/**
 * Aturan satu klik pada pohon: lokasi/gedung hanya dipilih, RAB boleh diaktifkan.
 * Induk tidak pernah mengganti dokumen yang sedang dibuka.
 */
export function nodePickAction(rows: readonly TreeRow[], id: string, activeId: string): NodePickAction {
  const row = rows.find((r) => r.node.id === id);
  if (!row || row.node.kind !== "rab" || id === activeId) return { selectId: id, switchSheetId: null };
  return { selectId: id, switchSheetId: id };
}

// ---------- Cakupan rekap ----------

/** Dari mana cakupan rekap diambil: node terpilih, RAB aktif, atau seluruh proyek. */
export type RekapScopeMode = "pilih" | "aktif" | "proyek";

export interface RekapScope {
  mode: RekapScopeMode;
  /** Kosong = seluruh proyek. */
  id?: string;
  source: "terpilih" | "aktif" | "proyek";
  kind: NodeKind | "proyek";
  name: string;
  label: string;
  path: string[];
}

/**
 * Cakupan rekap mengikuti pilihan Navigator tanpa memindahkan sheet:
 * gedung/lokasi terpilih = rekap subtree itu, RAB terpilih = rekap RAB itu,
 * tanpa pilihan = RAB aktif. Mode "proyek" mengembalikan seluruh pohon.
 */
export function rekapScopeOf(rows: readonly TreeRow[], selectedId: string | null | undefined, activeId: string, mode: RekapScopeMode = "pilih"): RekapScope {
  if (mode === "proyek") return { mode, source: "proyek", kind: "proyek", name: "Seluruh proyek", label: "Seluruh proyek", path: [] };
  const id = mode === "aktif" ? activeId : selectedId ?? activeId;
  // Pilihan lama yang node-nya sudah hilang jatuh ke RAB aktif, bukan diam-diam
  // berubah menjadi rekap seluruh proyek.
  const row = (id ? rows.find((r) => r.node.id === id) : undefined) ?? rows.find((r) => r.node.id === activeId);
  if (!row) return { mode, source: "proyek", kind: "proyek", name: "Seluruh proyek", label: "Seluruh proyek", path: [] };
  const path = pathOf(rows, row.node.id);
  return {
    mode,
    id: row.node.id,
    source: row.node.id === activeId ? "aktif" : "terpilih",
    kind: row.node.kind,
    name: row.node.name,
    label: path.join(" / ") || row.node.name,
    path,
  };
}

// ---------- Tab ----------

export interface TabsModel {
  /** Id tab urut pohon; tab yang dibuka tetapi node-nya sudah hilang ditaruh di akhir. */
  order: string[];
  activeId: string;
}

/** Hitung tab: hanya yang dibuka, urut pohon, tab aktif selalu ikut tampil. */
export function tabsModel(allSheetIds: readonly string[], open: Readonly<Record<string, true>>, activeId: string): TabsModel {
  const set = new Set(allSheetIds);
  const order = allSheetIds.filter((id) => open[id]);
  for (const id of Object.keys(open)) if (!set.has(id) && open[id]) order.push(id);
  if (activeId && !order.includes(activeId)) order.push(activeId);
  return { order, activeId };
}

/** Tutup tab; bila tab aktif ditutup, pilih tetangga kanan lalu kiri. */
export function closeTab(
  open: Readonly<Record<string, true>>,
  order: readonly string[],
  activeId: string,
  closeId: string,
): { open: Record<string, true>; activeId: string; switched: boolean } {
  const next: Record<string, true> = { ...open };
  delete next[closeId];
  let nextActive = activeId;
  let switched = false;
  if (activeId === closeId) {
    const i = order.indexOf(closeId);
    const candidate = order[i + 1] ?? order[i - 1] ?? "";
    if (candidate && candidate !== closeId) {
      nextActive = candidate;
      next[candidate] = true;
      switched = true;
    }
  }
  return { open: next, activeId: nextActive, switched };
}

/** Tab berikutnya/sebelumnya (Ctrl+Tab / Ctrl+Shift+Tab) dengan pembungkusan. */
export function nextTabId(order: readonly string[], activeId: string, dir: 1 | -1): string | null {
  if (!order.length) return null;
  const i = order.indexOf(activeId);
  if (i < 0) return order[0];
  return order[(i + dir + order.length) % order.length] ?? null;
}

// ---------- Pencarian lintas RAB ----------

export interface SearchHit {
  sheetId: string;
  sheetName: string;
  itemId: string;
  name: string;
  code: string;
  ahsp: string;
  unit: string;
  type: "group" | "item";
  groupPath: string;
}

export interface SearchResult {
  hits: SearchHit[];
  /** Jumlah seluruh kecocokan (bukan hanya yang ditampilkan). */
  total: number;
  perSheet: { id: string; name: string; count: number }[];
  truncated: boolean;
  query: string;
}

/** Jalur kelompok tiap baris (dari level), agar hasil pencarian dapat dibaca tanpa membuka sheet. */
export function groupPaths(items: readonly ItemLike[]): Map<string, string> {
  const out = new Map<string, string>();
  const stack: { name: string; level: number }[] = [];
  for (const it of items) {
    const level = it.level ?? 0;
    while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
    out.set(it.id, stack.map((s) => s.name).join(" / "));
    if ((it.type ?? "item") === "group") stack.push({ name: it.name, level });
  }
  return out;
}

const norm = (s: string) => s.toLowerCase().trim();

/**
 * Cari lintas sheet tanpa menghitung ulang harga. Setiap kata kunci harus cocok
 * pada nama/kode/AHSP (AND). Hasil dibatasi `limit` agar 1000 sheet tetap ringan,
 * tetapi hitungan per sheet dihitung penuh supaya pengguna tahu ada yang tersembunyi.
 * Jalur kelompok dihitung malas hanya untuk hasil yang ditampilkan.
 */
export function searchSheets(sheets: readonly SheetLike[], query: string, limit = 200): SearchResult {
  const q = norm(query);
  const tokens = q.split(/\s+/).filter(Boolean);
  const empty: SearchResult = { hits: [], total: 0, perSheet: [], truncated: false, query };
  if (!tokens.length) return empty;
  const hits: SearchHit[] = [];
  const perSheet: { id: string; name: string; count: number }[] = [];
  let total = 0;
  for (const s of sheets) {
    const items = s.project.items ?? [];
    const stack: { name: string; level: number }[] = [];
    let count = 0;
    for (const it of items) {
      const level = it.level ?? 0;
      while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
      // Huruf kecil sekali per baris; hindari locale dan penggabungan saat tidak perlu.
      let hay = it.name.toLowerCase();
      if (it.code) hay += ` ${it.code.toLowerCase()}`;
      if (it.ahsp) hay += ` ${it.ahsp.toLowerCase()}`;
      let match = true;
      for (const t of tokens) {
        if (!hay.includes(t)) {
          match = false;
          break;
        }
      }
      if (match) {
        count++;
        total++;
        if (hits.length < limit) {
          hits.push({
            sheetId: s.node.id,
            sheetName: s.node.name,
            itemId: it.id,
            name: it.name,
            code: it.code ?? "",
            ahsp: it.ahsp ?? "",
            unit: it.unit ?? "",
            type: it.type === "group" ? "group" : "item",
            groupPath: stack.map((x) => x.name).join(" / "),
          });
        }
      }
      if ((it.type ?? "item") === "group") stack.push({ name: it.name, level });
    }
    if (count) perSheet.push({ id: s.node.id, name: s.node.name, count });
  }
  return { hits, total, perSheet, truncated: total > hits.length, query };
}

// ---------- Perbandingan dua sheet ----------

export interface CompareRow {
  id: string;
  name: string;
  type: "group" | "item";
  unit: string;
  ahsp: string;
  volume: number;
  price: number;
  total: number;
}
export interface CompareInput {
  id: string;
  name: string;
  rows: readonly CompareRow[];
}
export type CompareStatus = "same" | "changed" | "onlyA" | "onlyB";
export interface CompareLine {
  key: string;
  name: string;
  unit: string;
  status: CompareStatus;
  a?: { id: string; volume: number; price: number; total: number; ahsp: string };
  b?: { id: string; volume: number; price: number; total: number; ahsp: string };
  changes: ("volume" | "price" | "total" | "ahsp")[];
}
export interface CompareSummary {
  id: string;
  name: string;
  nItems: number;
  /** Jumlah biaya langsung baris (sebelum PPN/markup) — bukan total resmi. */
  total: number;
}
export interface CompareResult {
  a: CompareSummary;
  b: CompareSummary;
  lines: CompareLine[];
  counts: Record<CompareStatus, number>;
}

const itemKey = (r: CompareRow) => `${r.type}|${norm(r.name)}|${norm(r.unit)}`;

function summarize(input: CompareInput): CompareSummary {
  const rows = input.rows.filter((r) => r.type === "item");
  return { id: input.id, name: input.name, nItems: rows.length, total: rows.reduce((a, r) => a + (Number.isFinite(r.total) ? r.total : 0), 0) };
}

/**
 * Bandingkan dua sheet berdampingan. Harga tiap sisi tetap milik sheet-nya:
 * tidak ada penjumlahan silang dan tidak ada harga sheet B yang dipakai di A.
 */
export function compareSheets(a: CompareInput, b: CompareInput): CompareResult {
  const mapA = new Map<string, CompareRow[]>();
  const mapB = new Map<string, CompareRow[]>();
  for (const r of a.rows) {
    if (r.type !== "item") continue;
    const k = itemKey(r);
    mapA.set(k, [...(mapA.get(k) ?? []), r]);
  }
  for (const r of b.rows) {
    if (r.type !== "item") continue;
    const k = itemKey(r);
    mapB.set(k, [...(mapB.get(k) ?? []), r]);
  }
  const keys: string[] = [];
  for (const k of mapA.keys()) keys.push(k);
  for (const k of mapB.keys()) if (!mapA.has(k)) keys.push(k);
  const lines: CompareLine[] = [];
  const counts: Record<CompareStatus, number> = { same: 0, changed: 0, onlyA: 0, onlyB: 0 };
  for (const k of keys) {
    const la = mapA.get(k) ?? [];
    const lb = mapB.get(k) ?? [];
    const n = Math.max(la.length, lb.length);
    for (let i = 0; i < n; i++) {
      const ra = la[i];
      const rb = lb[i];
      let status: CompareStatus;
      const changes: CompareLine["changes"] = [];
      if (ra && rb) {
        if (ra.volume !== rb.volume) changes.push("volume");
        if (ra.price !== rb.price) changes.push("price");
        if (ra.total !== rb.total) changes.push("total");
        if (ra.ahsp !== rb.ahsp) changes.push("ahsp");
        status = changes.length ? "changed" : "same";
      } else status = ra ? "onlyA" : "onlyB";
      counts[status]++;
      lines.push({
        key: n > 1 ? `${k}#${i + 1}` : k,
        name: (ra ?? rb)!.name,
        unit: (ra ?? rb)!.unit,
        status,
        a: ra ? { id: ra.id, volume: ra.volume, price: ra.price, total: ra.total, ahsp: ra.ahsp } : undefined,
        b: rb ? { id: rb.id, volume: rb.volume, price: rb.price, total: rb.total, ahsp: rb.ahsp } : undefined,
        changes,
      });
    }
  }
  lines.sort((x, y) => x.name.localeCompare(y.name, "id"));
  return { a: summarize(a), b: summarize(b), lines, counts };
}

/** Ringkasan ringan sheet tanpa komputasi harga penuh (jumlah baris/pekerjaan). */
export function sheetBadges(items: readonly ItemLike[] | undefined): { nItems: number; nGroups: number } {
  let nItems = 0;
  let nGroups = 0;
  for (const it of items ?? []) {
    if (it.type === "group") nGroups++;
    else nItems++;
  }
  return { nItems, nGroups };
}

// ---------- Rencana pindah node (drag-drop & keyboard) ----------

export interface DropPlan {
  ok: boolean;
  parentId?: string | null;
  index?: number;
  reason?: string;
}

const isDescendantRow = (rows: readonly TreeRow[], candidateId: string, ancestorId: string): boolean => {
  let cur = rows.find((r) => r.node.id === candidateId);
  let guard = 0;
  while (cur && guard++ < rows.length + 1) {
    if (cur.parentIndex === null) return false;
    cur = rows[cur.parentIndex];
    if (cur?.node.id === ancestorId) return true;
  }
  return false;
};

/**
 * Rencana pindah untuk drag-drop: `zone` "inside" = jadi anak terakhir,
 * "before"/"after" = sisip di antara saudara target. Menolak siklus dan jenis anak yang tidak sah.
 */
export function dropPlan(rows: readonly TreeRow[], dragId: string, overId: string, zone: "inside" | "before" | "after"): DropPlan {
  const drag = rows.find((r) => r.node.id === dragId);
  const over = rows.find((r) => r.node.id === overId);
  if (!drag || !over) return { ok: false, reason: "Node tidak ditemukan" };
  if (dragId === overId) return { ok: false, reason: "Tidak dapat memindah node ke dirinya sendiri" };
  if (isDescendantRow(rows, overId, dragId)) return { ok: false, reason: "Tidak dapat memindah node ke dalam keturunannya" };
  if (zone === "inside") {
    const allowed = allowedChildKind(over.node.kind, drag.node.kind);
    if (!allowed.ok) return { ok: false, reason: allowed.reason };
    return { ok: true, parentId: over.node.id, index: Number.MAX_SAFE_INTEGER };
  }
  const parentId = over.node.parentId;
  const parentRow = parentId ? rows.find((r) => r.node.id === parentId) : undefined;
  const allowed = allowedChildKind(parentRow ? parentRow.node.kind : null, drag.node.kind);
  if (!allowed.ok) return { ok: false, reason: allowed.reason };
  const siblings = rows.filter((r) => r.node.parentId === parentId && !r.cycle);
  const withoutDrag = siblings.filter((r) => r.node.id !== dragId);
  const overIdx = withoutDrag.findIndex((r) => r.node.id === overId);
  if (overIdx < 0) return { ok: false, reason: "Target bukan saudara yang sah" };
  return { ok: true, parentId, index: overIdx + (zone === "after" ? 1 : 0) };
}

export interface TreeKeyAction {
  focusId?: string;
  toggle?: string;
  activate?: string;
  rename?: string;
  remove?: string;
  move?: { id: string; parentId: string | null; index: number };
  reason?: string;
}

/**
 * Alternatif keyboard untuk drag-drop dan navigasi pohon.
 * ↓/↑ pindah fokus · → buka/anak pertama · ← lipat/induk · Home/End · Enter pilih ·
 * Spasi lipat · F2 ganti nama · Delete hapus · Alt+↑/↓ urutkan · Alt+→ masukkan · Alt+← keluarkan.
 */
export function treeKeyAction(
  rows: readonly TreeRow[],
  visible: readonly TreeRow[],
  currentId: string | null,
  key: string,
  collapsed: Readonly<Record<string, true>> = {},
  alt = false,
): TreeKeyAction {
  if (!visible.length) return {};
  const cur = currentId ? visible.find((r) => r.node.id === currentId) : undefined;
  const i = cur ? visible.indexOf(cur) : -1;
  if (!cur) return { focusId: visible[0].node.id };
  if (key === "Home") return { focusId: visible[0].node.id };
  if (key === "End") return { focusId: visible[visible.length - 1].node.id };
  if (key === "ArrowDown") {
    if (!alt) return i + 1 < visible.length ? { focusId: visible[i + 1].node.id } : {};
    const siblings = rows.filter((r) => r.node.parentId === cur.node.parentId);
    const si = siblings.findIndex((r) => r.node.id === cur.node.id);
    if (si + 1 >= siblings.length) return { reason: "Sudah di urutan terakhir" };
    return { move: { id: cur.node.id, parentId: cur.node.parentId, index: si + 1 } };
  }
  if (key === "ArrowUp") {
    if (!alt) return i > 0 ? { focusId: visible[i - 1].node.id } : {};
    const siblings = rows.filter((r) => r.node.parentId === cur.node.parentId);
    const si = siblings.findIndex((r) => r.node.id === cur.node.id);
    if (si <= 0) return { reason: "Sudah di urutan pertama" };
    return { move: { id: cur.node.id, parentId: cur.node.parentId, index: si - 1 } };
  }
  if (key === "ArrowRight") {
    if (!alt) {
      if (!cur.hasChildren) return {};
      if (collapsed[cur.node.id]) return { toggle: cur.node.id };
      const next = visible[i + 1];
      return next && next.depth > cur.depth ? { focusId: next.node.id } : {};
    }
    // Masukkan ke bawah saudara sebelumnya.
    const siblings = rows.filter((r) => r.node.parentId === cur.node.parentId);
    const si = siblings.findIndex((r) => r.node.id === cur.node.id);
    const prev = siblings[si - 1];
    if (!prev) return { reason: "Tidak ada saudara sebelumnya untuk induk" };
    const allowed = allowedChildKind(prev.node.kind, cur.node.kind);
    if (!allowed.ok) return { reason: allowed.reason };
    return { move: { id: cur.node.id, parentId: prev.node.id, index: Number.MAX_SAFE_INTEGER } };
  }
  if (key === "ArrowLeft") {
    if (!alt) {
      if (cur.hasChildren && !collapsed[cur.node.id]) return { toggle: cur.node.id };
      return cur.parentIndex !== null ? { focusId: rows[cur.parentIndex].node.id } : {};
    }
    if (cur.parentIndex === null) return { reason: "Sudah di akar" };
    const parent = rows[cur.parentIndex];
    const grand = parent.parentIndex === null ? null : rows[parent.parentIndex];
    const parentSiblings = rows.filter((r) => r.node.parentId === (grand?.node.id ?? null));
    const pIdx = parentSiblings.findIndex((r) => r.node.id === parent.node.id);
    return { move: { id: cur.node.id, parentId: grand?.node.id ?? null, index: pIdx + 1 } };
  }
  if (key === " " || key === "Spacebar") return cur.hasChildren ? { toggle: cur.node.id } : {};
  if (key === "Enter") return { activate: cur.node.id };
  if (key === "F2") return { rename: cur.node.id };
  if (key === "Delete") return { remove: cur.node.id };
  return {};
}

// ---------- Draf node & konfirmasi ----------

export interface NodeDraft {
  kind: NodeKind;
  name: string;
  area: string;
  parentId: string | null;
}

/** Validasi isian pembuatan/penggantian nama node; alasan ditampilkan di dialog. */
export function validateNodeDraft(d: NodeDraft, rows: readonly TreeRow[], editingId?: string): string[] {
  const out: string[] = [];
  const name = d.name.trim();
  if (!name) out.push("Nama wajib diisi");
  if (name.length > 120) out.push("Nama maksimal 120 karakter");
  if (d.area.trim() && !isAreaCode(d.area)) out.push("Kode wilayah harus empat digit angka (contoh 3504)");
  const parentRow = d.parentId ? rows.find((r) => r.node.id === d.parentId) : undefined;
  const allowed = allowedChildKind(parentRow ? parentRow.node.kind : null, d.kind);
  if (!allowed.ok) out.push(allowed.reason ?? "Jenis node tidak sah di induk ini");
  const dup = rows.find((r) => r.node.id !== editingId && r.node.parentId === d.parentId && norm(r.node.name) === norm(name));
  if (dup && !editingId) out.push(`Nama "${name}" sudah dipakai di induk yang sama`);
  return out;
}

export interface DeleteImpact {
  /** Node turunan (tidak ikut terhapus: dipromosikan ke induk oleh removeNode). */
  descendants: number;
  /** Jumlah sheet RAB yang ikut terhapus (0 atau 1 untuk node itu sendiri). */
  sheets: number;
  /** Nama sheet bila isinya berdata (perlu peringatan lebih tegas). */
  filledSheets: string[];
  lockedBy: { id: string; name: string } | null;
  message: string;
}

/**
 * Dampak hapus node sesuai kontrak A1: anak DIPROMOSIKAN ke induk, hanya node itu
 * (dan sheet RAB-nya bila ada) yang hilang. Dihitung sebelum konfirmasi.
 */
export function deleteImpact(rows: readonly TreeRow[], sheets: readonly SheetLike[], id: string): DeleteImpact {
  const row = rows.find((r) => r.node.id === id);
  let descendants = 0;
  if (row) {
    let i = rows.indexOf(row) + 1;
    while (i < rows.length && rows[i].depth > row.depth) {
      descendants++;
      i++;
    }
  }
  const sheet = sheets.find((s) => s.node.id === id);
  const filled = !!sheet && (sheet.project.items ?? []).length > 0;
  const name = row?.node.name ?? id;
  const parts = [`Hapus "${name}"?`];
  if (descendants > 0) parts.push(`${descendants} node turunan tetap ada dan dipindahkan ke induk.`);
  if (row?.node.kind === "rab") parts.push(`Sheet RAB${filled ? " yang berisi data" : ""} "${name}" ikut dihapus; sheet lain menjadi aktif bila perlu.`);
  parts.push("Tindakan ini dapat diurungkan dengan Ctrl+Z sesudahnya.");
  return { descendants, sheets: sheet ? 1 : 0, filledSheets: filled ? [name] : [], lockedBy: row?.lockedBy ?? null, message: parts.join(" ") };
}
