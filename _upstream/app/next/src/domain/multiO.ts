// MULTI-RAB (O1) — pohon lokasi/gedung/RAB + pertukaran sheet aktif.
// Murni dan immutable: setiap fungsi mengembalikan Project baru dan tidak pernah
// mengubah masukan. Kesalahan dilempar sebagai MultiOError SEBELUM hasil dibuat.
// Sheet aktif selalu berupa bidang root Project; `multiRab.sheets` hanya berisi
// sheet NONAKTIF (key = node.id). Lihat agen/1/api.md untuk kontrak lengkap.
import type { Project } from "./types";

/** Skema berkas khusus multi (skema tunggal lama tetap 6). */
export const MULTI_SCHEMA = 7;
export const MULTI_MAX_NODES = 20000;
export const MULTI_MAX_SHEETS = 20000;
export const MULTI_MAX_DEPTH = 64;

export type MultiKind = "lokasi" | "gedung" | "rab";
export type MultiMode = "bebas" | "terhubung" | "penyesuaian";

export interface MultiNode {
  id: string;
  parentId: string | null;
  kind: MultiKind;
  name: string;
  /** Kode wilayah empat digit; diwariskan dari induk bila kosong. */
  area?: string;
  locked?: boolean;
  templateId?: string;
  mode?: MultiMode;
  overrides?: string[];
}

export interface MultiRab {
  version: 1;
  /** Node RAB yang datanya berada di bidang root Project. */
  activeId: string;
  /** Urutan array = urutan saudara (difilter parentId). */
  nodes: MultiNode[];
  /** HANYA sheet nonaktif; nilai Project polos tanpa multiRab. */
  sheets: Record<string, Project>;
}

export type SheetO = { node: MultiNode; project: Project };

/** Konfirmasi eksplisit untuk memindah wilayah sheet yang sudah berisi harga. */
export interface AreaConfirm {
  izinkanPindahWilayah?: boolean;
}

/** Kesalahan kontrak multi: operasi ditolak sebelum ada perubahan. */
export class MultiOError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = "MultiOError";
    this.code = code;
  }
}

const KIND = new Set<MultiKind>(["lokasi", "gedung", "rab"]);
const MODE = new Set<MultiMode>(["bebas", "terhubung", "penyesuaian"]);
const AREA_RE = /^\d{4}$/;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isProjectLike = (v: unknown): v is Project =>
  isRecord(v) && Array.isArray(v.items) && isRecord(v.info);

/** Project tanpa lapisan multi (dipakai untuk sheet aktif / nilai tersimpan). */
function withoutMulti(p: Project): Project {
  const { multiRab: _m, ...rest } = p;
  void _m;
  return rest;
}

function nodeError(msg: string): never {
  throw new MultiOError(msg);
}

function assertNodeField(n: MultiNode): void {
  if (!isRecord(n)) nodeError("Node multi bukan objek");
  if (typeof n.id !== "string" || !n.id.trim()) nodeError("Node multi tanpa id");
  if (n.parentId !== null && typeof n.parentId !== "string") nodeError(`Node "${n.id}": parentId harus teks atau null`);
  if (!KIND.has(n.kind)) nodeError(`Node "${n.id}": jenis "${String(n.kind)}" tidak dikenal`);
  if (typeof n.name !== "string") nodeError(`Node "${n.id}": nama harus teks`);
  if (n.area !== undefined && !(typeof n.area === "string" && AREA_RE.test(n.area)))
    nodeError(`Node "${n.id}": area "${String(n.area)}" bukan kode wilayah empat digit`);
  if (n.locked !== undefined && typeof n.locked !== "boolean") nodeError(`Node "${n.id}": locked harus boolean`);
  if (n.templateId !== undefined && typeof n.templateId !== "string") nodeError(`Node "${n.id}": templateId harus teks`);
  if (n.mode !== undefined && !MODE.has(n.mode)) nodeError(`Node "${n.id}": mode "${String(n.mode)}" tidak dikenal`);
  if (n.overrides !== undefined && (!Array.isArray(n.overrides) || !n.overrides.every((x) => typeof x === "string")))
    nodeError(`Node "${n.id}": overrides harus daftar teks`);
}

function cleanNode(n: MultiNode): MultiNode {
  return {
    id: n.id,
    parentId: n.parentId,
    kind: n.kind,
    name: n.name,
    ...(n.area !== undefined ? { area: n.area } : {}),
    ...(n.locked !== undefined ? { locked: n.locked } : {}),
    ...(n.templateId !== undefined ? { templateId: n.templateId } : {}),
    ...(n.mode !== undefined ? { mode: n.mode } : {}),
    ...(n.overrides !== undefined ? { overrides: [...n.overrides] } : {}),
  };
}

/** Perbandingan dangkal node termasuk isi overrides. */
function sameNode(a: MultiNode, b: MultiNode): boolean {
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  const va = a as unknown as Record<string, unknown>;
  const vb = b as unknown as Record<string, unknown>;
  for (const k of ka) {
    if (k === "overrides") {
      const x = a.overrides ?? [];
      const y = b.overrides ?? [];
      if (x.length !== y.length || x.some((v, i) => v !== y[i])) return false;
    } else if (va[k] !== vb[k]) return false;
  }
  return true;
}

function childrenMap(nodes: MultiNode[]): Map<string | null, MultiNode[]> {
  const map = new Map<string | null, MultiNode[]>();
  for (const n of nodes) {
    const arr = map.get(n.parentId);
    if (arr) arr.push(n);
    else map.set(n.parentId, [n]);
  }
  return map;
}

/** Urutan pohon DFS pre-order; aman terhadap siklus/yatim (dilewati). */
function treeOrder(nodes: MultiNode[]): MultiNode[] {
  const kids = childrenMap(nodes);
  const out: MultiNode[] = [];
  const seen = new Set<string>();
  const stack = [...(kids.get(null) ?? [])].reverse();
  while (stack.length) {
    const n = stack.pop() as MultiNode;
    if (seen.has(n.id)) continue;
    seen.add(n.id);
    out.push(n);
    const ch = kids.get(n.id);
    if (ch) for (let i = ch.length - 1; i >= 0; i--) stack.push(ch[i]);
  }
  return out;
}

/** Himpunan id node dalam subtree (termasuk akar) tanpa risiko siklus. */
function subtreeIds(nodes: MultiNode[], id: string): Set<string> {
  const kids = childrenMap(nodes);
  const out = new Set<string>();
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop() as string;
    if (out.has(cur)) continue;
    out.add(cur);
    for (const c of kids.get(cur) ?? []) stack.push(c.id);
  }
  return out;
}

function nodeById(m: MultiRab, id: string): MultiNode | undefined {
  return m.nodes.find((n) => n.id === id);
}

/** Area efektif dengan indeks node yang sudah dibangun (hindari O(n²)). */
function areaIn(by: Map<string, MultiNode>, id: string): string {
  const seen = new Set<string>();
  let cur = by.get(id);
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    if (cur.area) return cur.area;
    cur = cur.parentId ? by.get(cur.parentId) : undefined;
  }
  return "";
}

/** Kunci warisan dengan indeks node yang sudah dibangun. */
function lockedIn(by: Map<string, MultiNode>, id: string): boolean {
  const seen = new Set<string>();
  let cur = by.get(id);
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    if (cur.locked === true) return true;
    cur = cur.parentId ? by.get(cur.parentId) : undefined;
  }
  return false;
}

const nodeIndex = (m: MultiRab) => new Map(m.nodes.map((n) => [n.id, n]));

/** Area efektif: area node sendiri, lalu leluhur terdekat. */
export function areaOf(p: Project, id: string): string {
  const m = p.multiRab;
  if (!m) return "";
  return areaIn(nodeIndex(m), id);
}

/** Kunci warisan: true bila node atau salah satu leluhurnya terkunci. */
export function lockedO(p: Project, id: string): boolean {
  const m = p.multiRab;
  if (!m) return false;
  return lockedIn(nodeIndex(m), id);
}

/** Daftar masalah multi; kosong = sah. Proyek tanpa multi selalu sah (perilaku 02). */
export function validateMulti(p: Project): string[] {
  const out: string[] = [];
  const m = p.multiRab;
  if (!m) return out;
  if (!isRecord(m)) return ["multiRab bukan objek"];
  if (m.version !== 1) out.push(`version multi ${String(m.version)} tidak didukung (hanya 1)`);
  if (!Array.isArray(m.nodes)) return [...out, "nodes bukan daftar"];
  if (m.nodes.length > MULTI_MAX_NODES) out.push(`nodes ${m.nodes.length} melebihi batas ${MULTI_MAX_NODES}`);
  const by = new Map<string, MultiNode>();
  m.nodes.forEach((n, i) => {
    if (!isRecord(n)) return out.push(`nodes[${i}] bukan objek`);
    if (typeof n.id !== "string" || !n.id) return out.push(`nodes[${i}] tanpa id`);
    if (by.has(n.id)) out.push(`id node ganda "${n.id}"`);
    else by.set(n.id, n as MultiNode);
    try {
      assertNodeField(n as unknown as MultiNode);
    } catch (e) {
      out.push(e instanceof Error ? e.message : String(e));
    }
  });
  // Induk ada, tanpa siklus, kedalaman wajar, RAB tidak beranak.
  for (const n of by.values()) {
    if (n.parentId !== null && !by.has(n.parentId)) out.push(`node "${n.id}" yatim: induk "${n.parentId}" tidak ada`);
    if (n.parentId !== null && by.get(n.parentId)?.kind === "rab") out.push(`RAB "${n.parentId}" tidak boleh punya anak ("${n.id}")`);
    const seen = new Set<string>([n.id]);
    let cur: MultiNode | undefined = n;
    let depth = 0;
    while (cur && cur.parentId !== null) {
      if (seen.has(cur.parentId)) {
        out.push(`siklus induk pada node "${n.id}"`);
        break;
      }
      seen.add(cur.parentId);
      cur = by.get(cur.parentId);
      if (++depth > MULTI_MAX_DEPTH) {
        out.push(`kedalaman node "${n.id}" melebihi batas ${MULTI_MAX_DEPTH}`);
        break;
      }
    }
  }
  if (typeof m.activeId !== "string" || !m.activeId) out.push("activeId kosong");
  else {
    const a = by.get(m.activeId);
    if (!a) out.push(`activeId "${m.activeId}" tidak menunjuk node`);
    else if (a.kind !== "rab") out.push(`activeId "${m.activeId}" bukan node RAB`);
  }
  if (!isRecord(m.sheets)) {
    out.push("sheets bukan objek");
    return out;
  }
  const keys = Object.keys(m.sheets);
  if (keys.length > MULTI_MAX_SHEETS) out.push(`sheets ${keys.length} melebihi batas ${MULTI_MAX_SHEETS}`);
  for (const k of keys) {
    const n = by.get(k);
    if (!n) out.push(`sheet "${k}" tanpa node`);
    else if (n.kind !== "rab") out.push(`sheet "${k}" bukan node RAB`);
    if (k === m.activeId) out.push(`sheet aktif "${k}" tidak boleh disimpan di sheets`);
    const sv: unknown = m.sheets[k];
    if (!isProjectLike(sv)) {
      out.push(`sheet "${k}" bukan Project (items/info tidak sah)`);
      continue;
    }
    if (sv === p) out.push(`sheet "${k}" merujuk proyek induk (referensi siklik)`);
    if (sv.multiRab !== undefined) out.push(`sheet "${k}" berisi multiRab bersarang`);
    if (sv.id !== p.id) out.push(`sheet "${k}" ber-id "${sv.id}" berbeda dari proyek induk "${p.id}"`);
  }
  for (const n of by.values()) {
    if (n.kind === "rab" && n.id !== m.activeId && !Object.prototype.hasOwnProperty.call(m.sheets, n.id))
      out.push(`node RAB "${n.id}" tanpa sheet`);
  }
  return out;
}

/** Mengaktifkan multi pada proyek tunggal. Idempoten bila sudah multi. */
export function enableMulti(p: Project, name?: string): Project {
  if (p.multiRab) return p;
  const node: MultiNode = {
    id: "MN-1",
    parentId: null,
    kind: "rab",
    name: (name ?? "").trim() || p.info.name || "RAB 1",
  };
  const multi: MultiRab = { version: 1, activeId: node.id, nodes: [node], sheets: {} };
  return { ...p, info: { ...p.info, schema: MULTI_SCHEMA }, multiRab: multi };
}

/**
 * Semua sheet RAB urut pohon. Proyek tunggal = satu sheet implisit.
 * `rootId` membatasi ke subtree node tersebut. Sheet aktif dikembalikan tanpa multiRab.
 */
export function listSheets(p: Project, rootId?: string): SheetO[] {
  const m = p.multiRab;
  if (!m) {
    if (rootId !== undefined && rootId !== p.id) throw new MultiOError(`Node "${rootId}" tidak ada pada proyek tunggal`);
    return [{ node: { id: p.id, parentId: null, kind: "rab", name: p.info.name }, project: p }];
  }
  if (rootId !== undefined && !nodeById(m, rootId)) throw new MultiOError(`Node "${rootId}" tidak ditemukan`);
  const scope = rootId === undefined ? null : subtreeIds(m.nodes, rootId);
  const active = withoutMulti(p);
  const out: SheetO[] = [];
  for (const n of treeOrder(m.nodes)) {
    if (n.kind !== "rab") continue;
    if (scope && !scope.has(n.id)) continue;
    const project = n.id === m.activeId ? active : m.sheets[n.id];
    if (!project) continue; // rusak: dilaporkan validateMulti
    out.push({ node: n, project });
  }
  return out;
}

/** Menukar sheet aktif. Navigasi: isi tiap sheet netto tidak berubah. */
export function switchSheet(p: Project, id: string): Project {
  const m = p.multiRab;
  if (!m) {
    if (id === p.id) return p;
    throw new MultiOError(`Sheet "${id}" tidak ada pada proyek tunggal`);
  }
  if (id === m.activeId) return p;
  const node = nodeById(m, id);
  if (!node || node.kind !== "rab") throw new MultiOError(`Sheet "${id}" bukan node RAB`);
  const target = m.sheets[id];
  if (!target) throw new MultiOError(`Isi sheet "${id}" tidak ditemukan`);
  const sheets: Record<string, Project> = { ...m.sheets, [m.activeId]: withoutMulti(p) };
  delete sheets[id];
  return {
    ...target,
    id: p.id,
    info: { ...target.info, name: p.info.name },
    multiRab: { ...m, activeId: id, sheets },
  };
}

/** Sheet kosong baru: info diwarisi root, isi RAB kosong, pustaka dibagi referensi. */
function blankSheet(p: Project, node: MultiNode): Project {
  return {
    id: p.id,
    info: { ...p.info, name: p.info.name, schema: MULTI_SCHEMA },
    items: [],
    notes: {},
    sched: {},
    prog: {},
    act: {},
    hasModel: false,
    customResources: p.customResources,
    customAhsp: p.customAhsp,
    // A12: pengaturan rincian volume dan pustaka templat sheet diwarisi dari root
    // (sama seperti pustaka bersama) agar sheet baru tidak kehilangan preferensi.
    ...(p.volume ? { volume: p.volume } : {}),
    ...(p.volumeTemplates?.length ? { volumeTemplates: p.volumeTemplates } : {}),
  };
}

/** Menambah node di akhir urutan saudara; RAB baru mendapat sheet kosong (tetap nonaktif). */
export function addNode(p: Project, node: MultiNode): Project {
  const m = p.multiRab;
  if (!m) throw new MultiOError("Multi-RAB belum aktif pada proyek ini");
  assertNodeField(node);
  if (m.nodes.some((n) => n.id === node.id)) throw new MultiOError(`ID node "${node.id}" sudah dipakai`);
  if (Object.prototype.hasOwnProperty.call(m.sheets, node.id)) throw new MultiOError(`ID node "${node.id}" bentrok dengan kunci sheet`);
  if (node.parentId !== null) {
    const parent = nodeById(m, node.parentId);
    if (!parent) throw new MultiOError(`Induk "${node.parentId}" tidak ditemukan`);
    if (parent.kind === "rab") throw new MultiOError(`RAB "${parent.id}" tidak boleh punya anak`);
    if (lockedO(p, parent.id)) throw new MultiOError(`Induk "${parent.id}" terkunci`);
  }
  const clean = cleanNode(node);
  const nodes = [...m.nodes, clean];
  const sheets = clean.kind === "rab" ? { ...m.sheets, [clean.id]: blankSheet(p, clean) } : m.sheets;
  return { ...p, multiRab: { ...m, nodes, sheets } };
}

/** Mengubah metadata node. id/parentId/kind tidak dapat diubah di sini. */
export function updateNode(p: Project, id: string, patch: Partial<MultiNode>, opts?: AreaConfirm): Project {
  const m = p.multiRab;
  if (!m) throw new MultiOError("Multi-RAB belum aktif pada proyek ini");
  const idx = m.nodes.findIndex((n) => n.id === id);
  if (idx < 0) throw new MultiOError(`Node "${id}" tidak ditemukan`);
  const n = m.nodes[idx];
  if (patch.id !== undefined && patch.id !== n.id) throw new MultiOError("ID node tidak dapat diubah lewat updateNode");
  if (patch.parentId !== undefined && patch.parentId !== n.parentId) throw new MultiOError("Induk node tidak dapat diubah lewat updateNode — gunakan moveNode");
  if (patch.kind !== undefined && patch.kind !== n.kind) throw new MultiOError("Jenis node tidak dapat diubah lewat updateNode");

  const keys = Object.keys(patch);
  const unlockOnly = keys.length === 1 && keys[0] === "locked" && patch.locked === false;
  if (lockedO(p, id) && !unlockOnly) throw new MultiOError(`Node "${id}" terkunci (atau induknya) — buka kunci dulu`);

  const u: MultiNode = { ...n };
  if ("name" in patch && patch.name !== undefined) {
    if (typeof patch.name !== "string") throw new MultiOError(`Node "${id}": nama harus teks`);
    u.name = patch.name;
  }
  if ("area" in patch) {
    if (patch.area === undefined || patch.area === "") delete u.area;
    else if (typeof patch.area === "string" && AREA_RE.test(patch.area)) u.area = patch.area;
    else throw new MultiOError(`Node "${id}": area "${String(patch.area)}" bukan kode wilayah empat digit`);
  }
  if ("locked" in patch) {
    if (patch.locked === undefined) delete u.locked;
    else if (typeof patch.locked === "boolean") u.locked = patch.locked;
    else throw new MultiOError(`Node "${id}": locked harus boolean`);
  }
  if ("templateId" in patch) {
    if (patch.templateId === undefined || patch.templateId === "") delete u.templateId;
    else if (typeof patch.templateId === "string") u.templateId = patch.templateId;
    else throw new MultiOError(`Node "${id}": templateId harus teks`);
  }
  if ("mode" in patch) {
    if (patch.mode === undefined) delete u.mode;
    else if (MODE.has(patch.mode)) u.mode = patch.mode;
    else throw new MultiOError(`Node "${id}": mode "${String(patch.mode)}" tidak dikenal`);
  }
  if ("overrides" in patch) {
    if (patch.overrides === undefined) delete u.overrides;
    else if (Array.isArray(patch.overrides) && patch.overrides.every((x) => typeof x === "string")) u.overrides = [...patch.overrides];
    else throw new MultiOError(`Node "${id}": overrides harus daftar teks`);
  }
  const nodes = [...m.nodes];
  nodes[idx] = u;
  if (sameNode(n, u)) return p; // tidak ada perubahan nyata
  const np: Project = { ...p, multiRab: { ...m, nodes } };
  assertAreaSafe(p, np, id, opts);
  return np;
}

/** Memindah node + keturunannya ke posisi `index` di antara saudara baru (dijepit). */
export function moveNode(p: Project, id: string, parentId: string | null, index: number, opts?: AreaConfirm): Project {
  const m = p.multiRab;
  if (!m) throw new MultiOError("Multi-RAB belum aktif pada proyek ini");
  const node = nodeById(m, id);
  if (!node) throw new MultiOError(`Node "${id}" tidak ditemukan`);
  if (lockedO(p, id)) throw new MultiOError(`Node "${id}" terkunci (atau induknya)`);
  if (parentId !== null) {
    const parent = nodeById(m, parentId);
    if (!parent) throw new MultiOError(`Induk "${parentId}" tidak ditemukan`);
    if (parentId === id) throw new MultiOError("Node tidak dapat menjadi induk dirinya sendiri");
    if (parent.kind === "rab") throw new MultiOError(`RAB "${parent.id}" tidak boleh punya anak`);
    if (lockedO(p, parentId)) throw new MultiOError(`Induk "${parentId}" terkunci`);
    // anti-siklus: induk tujuan tidak boleh keturunan node
    const seen = new Set<string>();
    let cur: MultiNode | undefined = parent;
    while (cur && !seen.has(cur.id)) {
      if (cur.id === id) throw new MultiOError(`Tidak dapat memindah "${id}" ke dalam keturunannya ("${parentId}")`);
      seen.add(cur.id);
      cur = cur.parentId ? nodeById(m, cur.parentId) : undefined;
    }
  }
  const rest = m.nodes.filter((n) => n.id !== id);
  const sibs = rest.filter((n) => n.parentId === parentId);
  const raw = Number.isFinite(index) ? Math.trunc(index) : sibs.length;
  const at = Math.max(0, Math.min(raw, sibs.length));
  let pos: number;
  if (at < sibs.length) pos = rest.indexOf(sibs[at]);
  else if (sibs.length) pos = rest.indexOf(sibs[sibs.length - 1]) + 1;
  else pos = rest.length;
  const moved: MultiNode = node.parentId === parentId ? node : { ...node, parentId };
  const nodes = [...rest.slice(0, pos), moved, ...rest.slice(pos)];
  if (nodes.length === m.nodes.length && nodes.every((n, i) => n === m.nodes[i])) return p; // tidak berubah
  const np: Project = { ...p, multiRab: { ...m, nodes } };
  assertAreaSafe(p, np, id, opts);
  return np;
}

/** Menghapus node; anak dipromosikan ke induk pada posisi yang sama. */
export function removeNode(p: Project, id: string): Project {
  const m = p.multiRab;
  if (!m) throw new MultiOError("Multi-RAB belum aktif pada proyek ini");
  const node = nodeById(m, id);
  if (!node) throw new MultiOError(`Node "${id}" tidak ditemukan`);
  if (lockedO(p, id)) throw new MultiOError(`Node "${id}" terkunci (atau induknya)`);
  const idx = m.nodes.findIndex((n) => n.id === id);
  const children = m.nodes.filter((n) => n.parentId === id);
  const childSet = new Set(children.map((c) => c.id));
  const rest = m.nodes.filter((n) => n.id !== id && !childSet.has(n.id));
  const before = m.nodes.slice(0, idx).filter((n) => n.id !== id && !childSet.has(n.id)).length;
  const promoted = children.map((c) => ({ ...c, parentId: node.parentId }));
  const nodes = [...rest.slice(0, before), ...promoted, ...rest.slice(before)];
  let sheets = m.sheets;
  if (node.kind === "rab" && m.activeId !== id) {
    sheets = { ...sheets };
    delete sheets[id];
  }
  if (m.activeId !== id) return { ...p, multiRab: { ...m, nodes, sheets } };

  // Sheet aktif dihapus: pilih RAB pengganti terdekat, aktifkan dari sheets.
  const oldOrder = treeOrder(m.nodes).filter((n) => n.kind === "rab").map((n) => n.id);
  const pos = oldOrder.indexOf(id);
  const newOrder = treeOrder(nodes).filter((n) => n.kind === "rab").map((n) => n.id);
  if (!newOrder.length) throw new MultiOError("Tidak dapat menghapus satu-satunya RAB — minimal satu sheet harus tetap ada");
  const targetId = newOrder[Math.max(0, Math.min(pos < 0 ? 0 : pos, newOrder.length - 1))];
  const target = m.sheets[targetId];
  if (!target) throw new MultiOError(`Sheet RAB pengganti "${targetId}" tidak ditemukan`);
  sheets = { ...sheets };
  delete sheets[targetId];
  delete sheets[id];
  return {
    ...target,
    id: p.id,
    info: { ...target.info, name: p.info.name },
    multiRab: { ...m, activeId: targetId, nodes, sheets },
  };
}

/** Mengganti isi satu sheet; identitas kontainer dinormalkan dari root. */
export function replaceSheet(p: Project, id: string, next: Project): Project {
  const m = p.multiRab;
  if (!m) throw new MultiOError("Multi-RAB belum aktif pada proyek ini");
  const node = nodeById(m, id);
  if (!node) throw new MultiOError(`Node "${id}" tidak ditemukan`);
  if (node.kind !== "rab") throw new MultiOError(`Node "${id}" bukan RAB`);
  if (lockedO(p, id)) throw new MultiOError(`Sheet "${id}" terkunci (atau induknya)`);
  if (next.multiRab !== undefined) throw new MultiOError("Sheet tidak boleh berisi multiRab bersarang");
  if (!isProjectLike(next)) throw new MultiOError("Pengganti sheet bukan Project yang sah (items/info)");
  const normalized: Project = { ...next, id: p.id, info: { ...next.info, name: p.info.name } };
  if (id === m.activeId) return { ...normalized, multiRab: m };
  return { ...p, multiRab: { ...m, sheets: { ...m.sheets, [id]: normalized } } };
}

// ---------- konfirmasi pindah wilayah ----------

function sheetOf(p: Project, id: string): Project | undefined {
  const m = p.multiRab;
  if (!m) return p;
  if (m.activeId === id) return withoutMulti(p);
  return m.sheets[id];
}

function sheetHasPrices(pr: Project): boolean {
  if (pr.snapshotProyek) return true;
  if (pr.priceOv && Object.keys(pr.priceOv).length > 0) return true;
  if (pr.priceTraces && pr.priceTraces.length > 0) return true;
  return pr.items.some((it) => (typeof it.price === "number" && it.price > 0) || !!it.priceExpr || !!it.ahsp);
}

function areaShiftRisk(p: Project, np: Project, id: string): { from: string; to: string; names: string[] } | null {
  if (!p.multiRab || !np.multiRab) return null;
  const scope = subtreeIds(p.multiRab.nodes, id);
  const byP = nodeIndex(p.multiRab);
  const byN = nodeIndex(np.multiRab);
  const names: string[] = [];
  let from = "";
  let to = "";
  for (const n of treeOrder(p.multiRab.nodes)) {
    if (n.kind !== "rab" || !scope.has(n.id)) continue;
    const a1 = areaIn(byP, n.id);
    const a2 = areaIn(byN, n.id);
    if (a1 === a2) continue;
    const sh = sheetOf(p, n.id);
    if (!sh || !sheetHasPrices(sh)) continue;
    names.push(n.name || n.id);
    if (!from && a1) from = a1;
    if (!to && a2) to = a2;
  }
  if (!names.length) return null;
  return { from, to, names };
}

function assertAreaSafe(p: Project, np: Project, id: string, opts?: AreaConfirm): void {
  const risk = areaShiftRisk(p, np, id);
  if (!risk || opts?.izinkanPindahWilayah) return;
  throw new MultiOError(
    `Pindah wilayah ${risk.from || "(tanpa area)"} → ${risk.to || "(tanpa area)"} menggeser ${risk.names.length} sheet berharga` +
      ` (${risk.names.slice(0, 3).join(", ")}${risk.names.length > 3 ? ", …" : ""}) — minta konfirmasi pengguna lalu ulangi dengan izinkanPindahWilayah`,
    "BUTUH_KONFIRMASI_WILAYAH",
  );
}
