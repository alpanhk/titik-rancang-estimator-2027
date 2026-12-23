// O8 · Utilitas optimasi reusable + fixture benchmark deterministik untuk Multi-RAB.
//
// KEPEMILIKAN: modul ini milik agen O8. Jangan ubah file pemilik lain
// (multiO.ts/A1, MultiWorkspace.tsx/A2, rekapO.ts/A4, multiO3.ts/A3).
//
// INTEGRASI: tipe M8* adalah alias type-only dari domain/multiO.ts (A1) sejak
// kontrak O1 mendarat. Tidak ada impor runtime ke modul A1, jadi utilitas ini tetap
// murni dan dapat dipakai A1/A2/A3/A4 tanpa ketergantungan melingkar.
//
// Tidak ada pencetakan fixture di modul ini: laporan angka dilakukan pemanggil.

import { AHSP_MAP, AHSP_LIST, RESOURCES } from "@/data/master";
import { defaultInfo } from "@/data/sample";
import { compute as computeSheet } from "./compute";
import type { MultiKind, MultiNode, MultiRab } from "./multiO";
import type { Project, WorkItem } from "./types";

// ============================================================================
// 1. Tipe cermin kontrak O1 (alias type-only)
// ============================================================================

export type M8Kind = MultiKind;
export type M8Node = MultiNode;
export type M8Multi = MultiRab;
/** Project sudah membawa `multiRab?` (A1); alias ini menjaga nama API O8 stabil. */
export type M8Project = Project;

/** Satu sheet terdaftar: node pohon + isi proyeknya (aktif = Project root). */
export interface M8SheetRef {
  id: string;
  name: string;
  project: Project;
}

export const M8_VERSION = 1;
/** Kunci anak level akar pada peta anak (root proyek implisit). */
export const M8_ROOT = "";

// ============================================================================
// 2. Indeks pohon O(n) untuk A1/A2/A4
// ============================================================================

export interface M8TreeIndex {
  byId: Map<string, M8Node>;
  /** Anak per induk, urutan sesuai urutan array nodes. Kunci M8_ROOT = anak akar. */
  children: Map<string, M8Node[]>;
  parentOf: Map<string, string | null>;
  /** Urutan pohon (DFS pre-order) seluruh node. */
  order: string[];
  /** Urutan pohon khusus node RAB. */
  sheetIds: string[];
  /** Kode wilayah efektif hasil warisan induk (O(1) per query). */
  areaOf: Map<string, string>;
  /** Kunci efektif hasil warisan induk (O(1) per query). */
  lockedOf: Map<string, boolean>;
  depthOf: Map<string, number>;
  duplicates: string[];
  /** Node tidak terjangkau dari akar (yatim/siklus). */
  unreachable: string[];
}

/**
 * Membangun seluruh indeks pohon dalam SATU lintasan O(n).
 * A1 memakai ini untuk areaOf/lockedO/validateMulti; A2 untuk navigator
 * (anak langsung tanpa filter berulang); A4 untuk daftar sheet berurutan.
 */
export function indexMulti(multi: M8Multi): M8TreeIndex {
  const byId = new Map<string, M8Node>();
  const parentOf = new Map<string, string | null>();
  const duplicates: string[] = [];
  for (const n of multi.nodes) {
    if (byId.has(n.id)) duplicates.push(n.id);
    else byId.set(n.id, n);
    parentOf.set(n.id, n.parentId ?? null);
  }
  const children = new Map<string, M8Node[]>();
  for (const n of multi.nodes) {
    // Urutan array nodes = urutan saudara; jangan diurutkan ulang.
    const key = n.parentId ?? M8_ROOT;
    const list = children.get(key);
    if (list) list.push(n);
    else children.set(key, [n]);
  }

  const order: string[] = [];
  const areaOf = new Map<string, string>();
  const lockedOf = new Map<string, boolean>();
  const depthOf = new Map<string, number>();
  const seen = new Set<string>();
  interface Frame { id: string; area: string; locked: boolean; depth: number }
  const stack: Frame[] = [];
  const rootKids = children.get(M8_ROOT) ?? [];
  for (let i = rootKids.length - 1; i >= 0; i--) stack.push({ id: rootKids[i].id, area: "", locked: false, depth: 0 });
  while (stack.length) {
    const cur = stack.pop() as Frame;
    if (seen.has(cur.id)) continue; // ID ganda/siklus: kunjungi sekali saja
    const node = byId.get(cur.id);
    if (!node) continue;
    seen.add(cur.id);
    const area = node.area ? node.area : cur.area;
    const locked = cur.locked || !!node.locked;
    const depth = cur.depth + 1;
    order.push(cur.id);
    areaOf.set(cur.id, area);
    lockedOf.set(cur.id, locked);
    depthOf.set(cur.id, depth);
    const kids = children.get(cur.id) ?? [];
    for (let i = kids.length - 1; i >= 0; i--) stack.push({ id: kids[i].id, area, locked, depth });
  }
  const unreachable = multi.nodes.filter((n) => !seen.has(n.id)).map((n) => n.id);
  const sheetIds = order.filter((id) => byId.get(id)?.kind === "rab");
  return { byId, children, parentOf, order, sheetIds, areaOf, lockedOf, depthOf, duplicates, unreachable };
}

/** Isi proyek satu sheet: sheet aktif = Project root, lainnya = multi.sheets. */
export function sheetProjectOf(project: M8Project, index: M8TreeIndex, nodeId: string): Project | undefined {
  const multi = project.multiRab;
  if (!multi) return project; // proyek tunggal: satu sheet implisit
  if (multi.activeId === nodeId) return project;
  void index;
  return multi.sheets[nodeId];
}

/** Daftar sheet berurutan pohon. Proyek tunggal menghasilkan satu sheet implisit. */
export function sheetRefsOf(project: M8Project, index?: M8TreeIndex): M8SheetRef[] {
  const multi = project.multiRab;
  if (!multi) return [{ id: project.id, name: project.info.name, project }];
  const idx = index ?? indexMulti(multi);
  const out: M8SheetRef[] = [];
  for (const id of idx.sheetIds) {
    const p = sheetProjectOf(project, idx, id);
    if (p) out.push({ id, name: idx.byId.get(id)?.name ?? id, project: p });
  }
  return out;
}

// ============================================================================
// 3. Validasi struktur & pemeriksaan batas
// ============================================================================

/**
 * Validasi independen atas invarian multi (A1 tetap pemilik validateMulti produksi;
 * ini pemeriksaan silang untuk fixture/benchmark, bukan pengganti).
 * Mengembalikan daftar masalah; kosong = lolos.
 */
export function validateMultiInvariants(multi: M8Multi): string[] {
  const out: string[] = [];
  const index = indexMulti(multi);
  if (index.duplicates.length) out.push(`ID node ganda: ${index.duplicates.join(", ")}`);
  for (const n of multi.nodes) {
    if (n.parentId !== null && !index.byId.has(n.parentId)) out.push(`Node ${n.id}: induk ${n.parentId} tidak ada (yatim)`);
    if (n.area !== undefined && !/^\d{4}$/.test(n.area)) out.push(`Node ${n.id}: area "${n.area}" bukan kode wilayah empat digit`);
  }
  if (index.unreachable.length) out.push(`Node tidak terjangkau dari akar: ${index.unreachable.join(", ")}`);
  const cycleSeen = new Set<string>();
  for (const n of multi.nodes) {
    const path = new Set<string>();
    let cur: string | null = n.id;
    while (cur && !path.has(cur)) {
      path.add(cur);
      cur = index.parentOf.get(cur) ?? null;
    }
    if (cur && !cycleSeen.has(cur)) {
      cycleSeen.add(cur);
      out.push(`Siklus induk terdeteksi pada ${cur}`);
    }
  }
  const active = index.byId.get(multi.activeId);
  if (!active) out.push(`activeId ${multi.activeId} tidak ada di pohon`);
  else if (active.kind !== "rab") out.push(`activeId ${multi.activeId} bukan node RAB (jenis ${active.kind})`);
  for (const [id, sheet] of Object.entries(multi.sheets)) {
    const node = index.byId.get(id);
    if (!node) out.push(`Sheet ${id}: node tidak ada`);
    else if (node.kind !== "rab") out.push(`Sheet ${id}: node bukan RAB (jenis ${node.kind})`);
    if ((sheet as M8Project).multiRab) out.push(`Sheet ${id}: berisi multiRab bersarang (dilarang)`);
    if (!sheet.id) out.push(`Sheet ${id}: Project.id kosong`);
  }
  for (const rid of index.sheetIds) {
    if (rid !== multi.activeId && !multi.sheets[rid]) out.push(`RAB ${rid}: tidak aktif dan tidak punya sheet tersimpan`);
  }
  for (const n of multi.nodes) {
    if (n.kind === "rab" && (index.children.get(n.id)?.length ?? 0) > 0) out.push(`RAB ${n.id}: punya anak (RAB harus daun)`);
  }
  return out;
}

/**
 * Batas keras yang dicerminkan dari state/project.ts (tidak diimpor agar modul ini
 * tidak bergantung pada file A1 yang sedang berubah): proyek terserialisasi 64 MiB
 * dan tiap koleksi maks 60.000 entri. Rekomendasi O8 adalah ambang kewaspadaan.
 */
export const M8_HARD_LIMITS = { projectBytes: 64 * 1024 * 1024, collectionEntries: 60000 } as const;
export const M8_RECOMMENDED = { nodes: 20000, sheets: 5000, itemsPerSheet: 20000, depth: 8 } as const;

export interface M8LimitFinding {
  code: string;
  severity: "error" | "warn" | "info";
  message: string;
  measured: number;
  limit: number;
}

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

interface CollectionScan { max: number; path: string; cyclic: boolean }

function scanCollections(value: unknown, path: string, out: CollectionScan, seen: WeakSet<object>): void {
  if (Array.isArray(value)) {
    if (value.length > out.max) { out.max = value.length; out.path = path; }
    for (let i = 0; i < value.length; i++) scanCollections(value[i], `${path}[${i}]`, out, seen);
    return;
  }
  if (value && typeof value === "object") {
    if (seen.has(value)) { out.cyclic = true; return; }
    seen.add(value);
    const rec = value as Record<string, unknown>;
    const keys = Object.keys(rec);
    if (keys.length > out.max) { out.max = keys.length; out.path = path; }
    for (const k of keys) scanCollections(rec[k], `${path}.${k}`, out, seen);
  }
}

/**
 * Periksa ukuran terhadap batas impor produk dan rekomendasi skala O8.
 * `serialized` opsional agar pemanggil tidak menyerialisasi dua kali.
 */
export function checkMultiLimits(project: M8Project, opts: { serialized?: string } = {}): M8LimitFinding[] {
  const serialized = opts.serialized ?? JSON.stringify(project);
  const bytes = utf8ByteLength(serialized);
  const findings: M8LimitFinding[] = [];
  const scan: CollectionScan = { max: 0, path: "", cyclic: false };
  scanCollections(project, "project", scan, new WeakSet());
  const multi = project.multiRab;
  const nodes = multi?.nodes.length ?? 0;
  const sheets = multi ? Object.keys(multi.sheets).length + 1 : 1;
  const index = multi ? indexMulti(multi) : null;
  const maxDepth = index ? Math.max(0, ...index.order.map((id) => index.depthOf.get(id) ?? 0)) : 0;
  const perSheet = [countItemRows(project), ...Object.values(multi?.sheets ?? {}).map(countItemRows)];
  const maxItems = Math.max(0, ...perSheet);

  if (bytes > M8_HARD_LIMITS.projectBytes)
    findings.push({ code: "bytes", severity: "error", message: `Proyek ${(bytes / 1048576).toFixed(1)} MiB melebihi batas impor 64 MiB`, measured: bytes, limit: M8_HARD_LIMITS.projectBytes });
  else if (bytes > M8_HARD_LIMITS.projectBytes * 0.75)
    findings.push({ code: "bytes", severity: "warn", message: `Proyek ${(bytes / 1048576).toFixed(1)} MiB mendekati batas 64 MiB`, measured: bytes, limit: M8_HARD_LIMITS.projectBytes });

  if (scan.max > M8_HARD_LIMITS.collectionEntries)
    findings.push({ code: "collection", severity: "error", message: `Koleksi ${scan.path} berisi ${scan.max} entri melebihi batas ${M8_HARD_LIMITS.collectionEntries}`, measured: scan.max, limit: M8_HARD_LIMITS.collectionEntries });
  else if (scan.max > M8_HARD_LIMITS.collectionEntries * 0.75)
    findings.push({ code: "collection", severity: "warn", message: `Koleksi ${scan.path} berisi ${scan.max} entri mendekati batas ${M8_HARD_LIMITS.collectionEntries}`, measured: scan.max, limit: M8_HARD_LIMITS.collectionEntries });

  if (nodes > M8_RECOMMENDED.nodes)
    findings.push({ code: "nodes", severity: "warn", message: `${nodes} node melebihi rekomendasi ${M8_RECOMMENDED.nodes}`, measured: nodes, limit: M8_RECOMMENDED.nodes });
  if (sheets > M8_RECOMMENDED.sheets)
    findings.push({ code: "sheets", severity: "warn", message: `${sheets} sheet melebihi rekomendasi ${M8_RECOMMENDED.sheets}`, measured: sheets, limit: M8_RECOMMENDED.sheets });
  if (maxDepth > M8_RECOMMENDED.depth)
    findings.push({ code: "depth", severity: "warn", message: `Kedalaman pohon ${maxDepth} melebihi rekomendasi ${M8_RECOMMENDED.depth}`, measured: maxDepth, limit: M8_RECOMMENDED.depth });
  if (maxItems > M8_RECOMMENDED.itemsPerSheet)
    findings.push({ code: "itemsPerSheet", severity: maxItems > M8_HARD_LIMITS.collectionEntries ? "error" : "warn", message: `Sheet terbesar ${maxItems} baris melebihi rekomendasi ${M8_RECOMMENDED.itemsPerSheet}`, measured: maxItems, limit: M8_RECOMMENDED.itemsPerSheet });

  findings.push({
    code: "ringkasan", severity: "info",
    message: `${nodes} node, ${sheets} sheet, ${perSheet.reduce((a, b) => a + b, 0)} baris item, ${(bytes / 1048576).toFixed(1)} MiB terserialisasi; koleksi terbesar ${scan.max} entri di ${scan.path || "-"}`,
    measured: bytes, limit: M8_HARD_LIMITS.projectBytes,
  });
  if (scan.cyclic) findings.push({ code: "siklus", severity: "error", message: "Graf objek mengandung referensi siklik (tidak boleh disimpan)", measured: 1, limit: 1 });
  return findings;
}

export function countItemRows(p: Project): number {
  let n = 0;
  for (const it of p.items) if (it.type === "item") n++;
  return n;
}

// ============================================================================
// 4. Fixture benchmark deterministik
// ============================================================================

export interface M8FixtureOptions {
  lokasi?: number;
  gedungPerLokasi?: number;
  rabTotal?: number;
  items?: number;
  seed?: number;
}

export const M8_FIXTURE_FULL: Required<M8FixtureOptions> = { lokasi: 50, gedungPerLokasi: 10, rabTotal: 1000, items: 100000, seed: 20260808 };
export const M8_FIXTURE_SMALL: Required<M8FixtureOptions> = { lokasi: 3, gedungPerLokasi: 2, rabTotal: 8, items: 300, seed: 20260808 };

export interface M8Counts {
  lokasi: number;
  gedung: number;
  rab: number;
  sheetsStored: number;
  items: number;
  nodes: number;
  itemsMin: number;
  itemsMax: number;
}

export interface M8Fixture {
  project: M8Project;
  counts: M8Counts;
  meta: { seed: number; options: Required<M8FixtureOptions>; activeId: string; rabAtRoot: number; rabAtLokasi: number; rabAtGedung: number };
}

/** PRNG deterministik kecil (mulberry32) — tidak memakai Math.random. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pad = (n: number, w: number) => String(n).padStart(w, "0");
const RAB_DISCIPLINES = ["Struktur", "Arsitektur", "MEP", "Biaya Umum & SMKK"] as const;

/** Bagi total bulat ke bobot (largest remainder), minimal 1 tiap slot. */
function allocate(total: number, weights: number[]): number[] {
  const n = weights.length;
  if (!n) return [];
  if (total < n) throw new Error(`allocate: total ${total} < jumlah slot ${n}`);
  const sum = weights.reduce((s, w) => s + w, 0) || n;
  const raw = weights.map((w) => (total * (w || 1)) / sum);
  const base = raw.map((x) => Math.max(1, Math.floor(x)));
  let used = base.reduce((s, x) => s + x, 0);
  while (used > total) {
    let k = 0;
    for (let i = 1; i < n; i++) if (base[i] > base[k]) k = i;
    if (base[k] <= 1) break;
    base[k]--;
    used--;
  }
  const frac = raw.map((x, i) => ({ i, f: x - Math.floor(x) }));
  frac.sort((a, b) => b.f - a.f || a.i - b.i);
  let left = total - used;
  for (let j = 0; left > 0; j = (j + 1) % n) { base[frac[j].i]++; left--; }
  return base;
}

function buildSheetProject(node: M8Node, nItems: number, rng: () => number, lokasiName: string, projectId: string): Project {
  const items: WorkItem[] = [];
  const notes: Record<string, string> = {};
  // Tiap sheet memakai jendela kode AHSP sempit (6–15 kode) agar sebaran
  // pemakaian resource realistis, bukan semua sheet memakai semua AHSP.
  const seedNum = parseInt(node.id.replace(/\D/g, ""), 10) || 1;
  const window = 6 + (seedNum % 10);
  const start = (seedNum * 13) % AHSP_LIST.length;
  let made = 0;
  let bab = 0;
  while (made < nItems) {
    bab++;
    items.push({ id: `${node.id}-B${bab}`, level: 0, type: "group", name: `Bab ${bab} · pekerjaan sintetis` });
    const take = Math.min(nItems - made, 8 + Math.floor(rng() * 14));
    for (let k = 0; k < take; k++, made++) {
      const id = `${node.id}-I${made + 1}`;
      const qty = Math.round((0.5 + rng() * 30) * 4) / 4;
      if (made % 10 < 7) {
        const ahsp = AHSP_LIST[(start + (made % window)) % AHSP_LIST.length];
        const it: WorkItem = { id, level: 1, type: "item", name: `Pekerjaan ${ahsp.code} · baris ${made + 1}`, unit: ahsp.unit, ahsp: ahsp.code };
        if (made % 3 === 0) {
          it.vol = [
            { id: `${id}-v1`, ket: "Volume sintetis", kind: "n", n: qty },
            { id: `${id}-v2`, ket: "Faktor", kind: "faktor", n: 1 },
          ];
        } else it.qty = qty;
        items.push(it);
      } else {
        items.push({
          id, level: 1, type: "item", name: `Pekerjaan harga langsung ${made + 1}`,
          unit: ["m2", "m3", "kg", "unit"][made % 4], qty,
          price: Math.round((50000 + rng() * 500000) / 100) * 100,
        });
      }
      if (made % 37 === 0) notes[id] = "catatan sintetis O8";
    }
  }
  const project: Project = {
    id: projectId,
    info: defaultInfo(`RAB ${node.name}`, lokasiName),
    items, notes, sched: {}, prog: {}, act: {}, hasModel: false,
  };
  if (nItems % 11 === 0) project.priceOv = { [RESOURCES[(nItems + 3) % RESOURCES.length].id]: 123456 };
  if (nItems % 25 === 0) {
    const cr = { id: `${node.id}-CR1`, kind: "bahan" as const, name: "Bahan khusus sintetis", unit: "kg", price: 12000 };
    project.customResources = [cr];
    project.customAhsp = [{ code: `${node.id}-CA1`, name: "Analisa khusus sintetis", unit: "m2", comps: [[cr.id, 1]] }];
  }
  return project;
}

/**
 * Fixture deterministik: 50 lokasi, 500 gedung, 1000 RAB, 100000 baris item tersebar.
 * RAB ditempatkan di root (biaya umum), langsung di lokasi (SMKK), dan di gedung
 * agar ketiga penempatan kontrak ikut teruji. Tanpa cetak data besar.
 */
export function buildMultiFixture(opts: M8FixtureOptions = {}): M8Fixture {
  const o: Required<M8FixtureOptions> = { ...M8_FIXTURE_FULL, ...opts };
  if (o.lokasi < 1 || o.gedungPerLokasi < 0 || o.rabTotal < 1) throw new Error("buildMultiFixture: jumlah lokasi/gedung/RAB tidak sah");
  if (o.items < o.rabTotal) throw new Error(`buildMultiFixture: items (${o.items}) harus >= jumlah RAB (${o.rabTotal})`);
  const rng = mulberry32(o.seed);
  const nGedung = o.lokasi * o.gedungPerLokasi;

  const rabAtRoot = 1;
  const rabAtLokasi = Math.min(o.lokasi, o.rabTotal - rabAtRoot);
  const rabAtGedung = o.rabTotal - rabAtRoot - rabAtLokasi;
  if (rabAtGedung > 0 && nGedung === 0) throw new Error("buildMultiFixture: RAB tersisa tetapi tidak ada gedung");

  const nodes: M8Node[] = [];
  const rabNodes: M8Node[] = [];
  const rabOwner = new Map<string, string>();
  const lokasiNames: string[] = [];
  let rabSeq = 0;
  const makeRab = (parentId: string | null, ownerName: string) => {
    rabSeq++;
    const id = `R${pad(rabSeq, 4)}`;
    const discipline = RAB_DISCIPLINES[(rabSeq - 1) % RAB_DISCIPLINES.length];
    const n: M8Node = { id, parentId, kind: "rab", name: `${ownerName} · ${discipline}` };
    if (rabSeq % 19 === 0) n.locked = true;
    if (rabSeq % 23 === 0) {
      n.templateId = `TPL-${pad((rabSeq % 7) + 1, 2)}`;
      n.mode = rabSeq % 2 ? "terhubung" : "penyesuaian";
      n.overrides = [`${id}-I1`];
    }
    nodes.push(n);
    rabNodes.push(n);
    rabOwner.set(id, ownerName);
  };

  for (let i = 0; i < o.lokasi; i++) {
    const lid = `L${pad(i + 1, 2)}`;
    const name = `Lokasi ${pad(i + 1, 2)} (sintetis)`;
    lokasiNames.push(name);
    const n: M8Node = { id: lid, parentId: null, kind: "lokasi", name, area: String(3501 + (i % 50)) };
    if (i % 17 === 0) n.locked = true;
    nodes.push(n);
    for (let g = 0; g < o.gedungPerLokasi; g++) {
      const gid = `${lid}-G${pad(g + 1, 2)}`;
      const gn: M8Node = { id: gid, parentId: lid, kind: "gedung", name: `Gedung ${pad(i * o.gedungPerLokasi + g + 1, 3)}` };
      if ((i * o.gedungPerLokasi + g) % 53 === 0) gn.locked = true;
      nodes.push(gn);
    }
  }
  // RAB level lokasi (satu per lokasi bila muat), lalu RAB level gedung, lalu RAB root.
  for (let i = 0; i < rabAtLokasi; i++) makeRab(`L${pad(i + 1, 2)}`, lokasiNames[i]);
  for (let j = 0; j < rabAtGedung; j++) {
    // Sebar bergilir ke seluruh gedung; j dapat melebihi jumlah gedung.
    const g = j % nGedung;
    const perLokasi = Math.max(1, o.gedungPerLokasi);
    const lok = Math.floor(g / perLokasi);
    const ged = g % perLokasi;
    makeRab(`L${pad(lok + 1, 2)}-G${pad(ged + 1, 2)}`, lokasiNames[lok]);
  }
  for (let r = 0; r < rabAtRoot; r++) makeRab(null, "Proyek");

  // Sebar 100000 baris item ke 1000 RAB (bobot deterministik, total pasti).
  const weights = rabNodes.map(() => 20 + rng() * 180);
  const perSheet = allocate(o.items, weights);

  const sheets = new Map<string, Project>();
  const PROJECT_ID = "P-MULTI8";
  rabNodes.forEach((node, i) => {
    sheets.set(node.id, buildSheetProject(node, perSheet[i], rng, rabOwner.get(node.id) ?? "Proyek", PROJECT_ID));
  });

  const activeId = rabNodes[0].id;
  const active = sheets.get(activeId) as Project;
  sheets.delete(activeId);
  const project: M8Project = {
    ...active,
    id: PROJECT_ID,
    info: { ...active.info, name: "Proyek Benchmark Multi O8 (sintetis)" },
    multiRab: { version: M8_VERSION, activeId, nodes, sheets: Object.fromEntries(sheets) },
  };
  return {
    project,
    counts: fixtureCounts(project),
    meta: { seed: o.seed, options: o, activeId, rabAtRoot, rabAtLokasi, rabAtGedung },
  };
}

/** Hitung ulang jumlah fixture dari isi proyek (dipakai juga sesudah roundtrip). */
export function fixtureCounts(project: M8Project): M8Counts {
  const multi = project.multiRab;
  const per = [countItemRows(project), ...Object.values(multi?.sheets ?? {}).map(countItemRows)];
  let lokasi = 0;
  let gedung = 0;
  let rab = multi ? 0 : 1;
  for (const n of multi?.nodes ?? []) {
    if (n.kind === "lokasi") lokasi++;
    else if (n.kind === "gedung") gedung++;
    else rab++;
  }
  return {
    lokasi, gedung, rab,
    sheetsStored: Object.keys(multi?.sheets ?? {}).length,
    items: per.reduce((a, b) => a + b, 0),
    nodes: multi?.nodes.length ?? 0,
    itemsMin: Math.min(...per),
    itemsMax: Math.max(...per),
  };
}

// ============================================================================
// 5. Serialisasi & roundtrip ekspor/impor
// ============================================================================

/** Serialisasi polos Project (bukan format berkas produk; format berkas milik A1). */
export function serializeMulti(project: M8Project): string {
  return JSON.stringify(project);
}

/** Hash non-kriptografis FNV-1a + panjang, cukup untuk bukti kesetaraan roundtrip. */
export function hashText(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `fnv1a:${(h >>> 0).toString(16).padStart(8, "0")}:${s.length}`;
}

export interface M8Roundtrip {
  ok: boolean;
  bytes: number;
  ms: number;
  hashBefore: string;
  hashAfter: string;
  countsBefore: M8Counts;
  countsAfter: M8Counts;
}

export function roundtripMulti(project: M8Project, serialized = serializeMulti(project)): M8Roundtrip {
  const t0 = performance.now();
  const parsed = JSON.parse(serialized) as M8Project;
  const after = serializeMulti(parsed);
  const ms = performance.now() - t0;
  const hashBefore = hashText(serialized);
  const hashAfter = hashText(after);
  const countsBefore = fixtureCounts(project);
  const countsAfter = fixtureCounts(parsed);
  return {
    ok: hashBefore === hashAfter && JSON.stringify(countsBefore) === JSON.stringify(countsAfter),
    bytes: utf8ByteLength(serialized), ms, hashBefore, hashAfter, countsBefore, countsAfter,
  };
}

// ============================================================================
// 6. Referensi switching & edit HSD (pembanding benchmark, BUKAN produksi A1/A3)
// ============================================================================

function plainProject(p: M8Project): Project {
  const { multiRab: _multi, ...rest } = p;
  void _multi;
  return rest;
}

/**
 * Referensi pindah sheet dengan structural sharing: pohon dipakai bersama, hanya
 * sheet aktif lama/baru yang ditukar. Dipakai benchmark untuk menunjukkan biaya
 * minimal; implementasi produksi tetap milik A1 (mutateMulti, validasi, undo).
 */
export function switchSheetRef(project: M8Project, targetId: string, index?: M8TreeIndex): M8Project {
  const multi = project.multiRab;
  if (!multi) throw new Error("switchSheetRef: proyek tanpa multiRab");
  if (targetId === multi.activeId) return project;
  const idx = index ?? indexMulti(multi);
  const node = idx.byId.get(targetId);
  if (!node || node.kind !== "rab") throw new Error(`switchSheetRef: ${targetId} bukan node RAB`);
  const target = multi.sheets[targetId];
  if (!target) throw new Error(`switchSheetRef: sheet ${targetId} tidak tersimpan`);
  const oldActive = plainProject(project);
  // Ganti kunci target di posisi yang sama agar urutan record stabil.
  const sheets: Record<string, Project> = {};
  for (const [k, v] of Object.entries(multi.sheets)) sheets[k === targetId ? multi.activeId : k] = k === targetId ? oldActive : v;
  return {
    ...target,
    id: project.id,
    info: { ...target.info, name: project.info.name },
    multiRab: { ...multi, activeId: targetId, sheets },
  };
}

/**
 * Referensi transaksi edit HSD: satu proyek baru, sheet lain tetap objek yang sama.
 * Implementasi produksi (pin/lock/validasi/undo) milik A1/A3.
 */
export function applyHsdEditRef(project: M8Project, sheetId: string, overrides: Record<string, number>, index?: M8TreeIndex): M8Project {
  for (const [id, price] of Object.entries(overrides)) {
    if (!id || typeof price !== "number" || !isFinite(price) || price <= 0) throw new Error(`applyHsdEditRef: harga "${id}" harus angka positif`);
  }
  const multi = project.multiRab;
  if (!multi) {
    if (sheetId !== project.id) throw new Error(`applyHsdEditRef: sheet ${sheetId} tidak ada`);
    return { ...project, priceOv: { ...project.priceOv, ...overrides } };
  }
  if (sheetId === multi.activeId) return { ...project, priceOv: { ...project.priceOv, ...overrides } };
  const idx = index ?? indexMulti(multi);
  const node = idx.byId.get(sheetId);
  if (!node || node.kind !== "rab") throw new Error(`applyHsdEditRef: ${sheetId} bukan node RAB`);
  const sheet = multi.sheets[sheetId];
  if (!sheet) throw new Error(`applyHsdEditRef: sheet ${sheetId} tidak tersimpan`);
  return {
    ...project,
    multiRab: { ...multi, sheets: { ...multi.sheets, [sheetId]: { ...sheet, priceOv: { ...sheet.priceOv, ...overrides } } } },
  };
}

// ============================================================================
// 7. Utilitas cache, agregasi, dan pemakaian resource (A3/A4)
// ============================================================================

/**
 * Cache nilai per sheet berbasis identitas objek Project (WeakMap).
 * Edit yang membuat proyek baru otomatis invalid; sheet tak berubah memakai hasil lama.
 * Inilah pola yang disarankan untuk rekap A4 dan pratinjau A3.
 */
export function createSheetValueCache<V>(computeValue: (p: Project) => V): (p: Project) => V {
  const cache = new WeakMap<Project, { value: V }>();
  return (p: Project): V => {
    const hit = cache.get(p);
    if (hit) return hit.value;
    const value = computeValue(p);
    cache.set(p, { value });
    return value;
  };
}

export interface M8SheetSum {
  rows: { id: string; name: string; value: number }[];
  total: number;
}

/** Agregasi nilai numerik per sheet tanpa menghitung ulang sheet yang tidak berubah. */
export function sumSheetValues(refs: M8SheetRef[], valueOf: (p: Project) => number): M8SheetSum {
  const rows: M8SheetSum["rows"] = [];
  let total = 0;
  for (const r of refs) {
    const value = valueOf(r.project);
    rows.push({ id: r.id, name: r.name, value });
    total += value;
  }
  return { rows, total };
}

export interface M8ResourceUsage {
  /** resourceId → ID sheet yang memakainya. */
  byResource: Map<string, Set<string>>;
  /** kode AHSP → ID sheet yang memakainya. */
  byAhsp: Map<string, Set<string>>;
  sheets: number;
  links: number;
}

function pushSet<T>(map: Map<T, Set<string>>, key: T, value: string): void {
  const set = map.get(key);
  if (set) set.add(value);
  else map.set(key, new Set([value]));
}

/**
 * Indeks balik resource → sheet dari seluruh AHSP yang dipakai.
 * A3 memakainya untuk membatasi hitung ulang HSD hanya pada sheet terdampak.
 */
export function buildResourceUsageIndex(refs: M8SheetRef[]): M8ResourceUsage {
  const byResource = new Map<string, Set<string>>();
  const byAhsp = new Map<string, Set<string>>();
  let links = 0;
  for (const ref of refs) {
    const custom = new Map((ref.project.customAhsp ?? []).map((a) => [a.code, a] as const));
    for (const it of ref.project.items) {
      if (!it.ahsp) continue;
      const a = custom.get(it.ahsp) ?? AHSP_MAP.get(it.ahsp);
      if (!a) continue;
      pushSet(byAhsp, it.ahsp, ref.id);
      for (const [rid] of a.comps) {
        pushSet(byResource, rid, ref.id);
        links++;
      }
    }
  }
  return { byResource, byAhsp, sheets: refs.length, links };
}

/** Gabungan sheet yang memakai salah satu resource. */
export function sheetsUsing(index: M8ResourceUsage, resourceIds: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const rid of resourceIds) for (const sid of index.byResource.get(rid) ?? []) out.add(sid);
  return out;
}

// ============================================================================
// 8. Metrik bantu & runner benchmark
// ============================================================================

export interface M8Timing { n: number; mean: number; p50: number; p95: number; max: number }

export function timing(samples: number[]): M8Timing {
  const s = [...samples].sort((a, b) => a - b);
  const at = (q: number) => (s.length ? s[Math.min(s.length - 1, Math.max(0, Math.ceil(s.length * q) - 1))] : 0);
  return { n: s.length, mean: s.reduce((a, b) => a + b, 0) / (s.length || 1), p50: at(0.5), p95: at(0.95), max: s[s.length - 1] ?? 0 };
}

export interface M8Memory { heapUsed: number; rss: number; external: number }

export function memorySnapshot(): M8Memory {
  if (typeof process === "undefined" || typeof process.memoryUsage !== "function") return { heapUsed: 0, rss: 0, external: 0 };
  const m = process.memoryUsage();
  return { heapUsed: m.heapUsed, rss: m.rss, external: m.external };
}

/** GC eksplisit bila runtime dijalankan dengan --expose-gc; false bila tidak tersedia. */
export function tryGc(): boolean {
  const g = (globalThis as { gc?: () => void }).gc;
  if (g) { g(); return true; }
  return false;
}

export interface M8BenchOptions extends M8FixtureOptions {
  switchIterations?: number;
  hsdIterations?: number;
  hsdResources?: number;
}

export interface M8BenchResult {
  fixture: M8Counts & { serializedBytes: number; hash: string };
  buildMs: number;
  memory: { heapUsedBefore: number; heapUsedAfter: number; heapDelta: number; gcTersedia: boolean };
  serialize: { ms: number; bytes: number };
  roundtrip: { ok: boolean; ms: number; hashEqual: boolean };
  index: { ms: number; nodes: number; sheets: number; maxDepth: number };
  switching: { iterations: number; tanpaIndeks: M8Timing; denganIndeks: M8Timing; speedupP95: number };
  /** Bukti structural sharing: setelah satu switch hanya satu sheet berubah identitas. */
  switchSharing: { sheets: number; sharedAfterSwitch: number; changed: number };
  hsd: {
    resources: string[];
    resourceSheetCounts: number[];
    editedSheet: M8Timing;
    eagerAllSheetsMs: number;
    affectedSheets: number;
    affectedMs: number;
    visibleOnlyMs: number;
    usageIndexMs: number;
    usageLinks: number;
    /** Skenario resource langka: membuktikan hitung ulang terarah menghemat. */
    singleResource: string;
    singleAffectedSheets: number;
    singleAffectedMs: number;
  };
  invariants: string[];
  limits: M8LimitFinding[];
  recommendations: string[];
}

function pickTargets(ids: string[], n: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(ids[(i * 37 + 1) % ids.length]);
  return out;
}

/** Baseline anti-pola: setiap pindah sheet membangun ulang urutan pohon dan menelusuri induk. */
function naiveSwitchCost(multi: M8Multi, targetId: string): { sheets: number; area: string } {
  const order: string[] = [];
  const walk = (parent: string | null): void => {
    for (const n of multi.nodes.filter((x) => (x.parentId ?? null) === parent)) { order.push(n.id); walk(n.id); }
  };
  walk(null);
  const sheetIds = order.filter((id) => multi.nodes.find((n) => n.id === id)?.kind === "rab");
  const target = multi.nodes.find((n) => n.id === targetId);
  if (!target) throw new Error(`naiveSwitchCost: target ${targetId} tidak ada`);
  let area = "";
  let cur: M8Node | undefined = target;
  while (cur) {
    if (cur.area) area = cur.area;
    const parentId: string | null = cur.parentId;
    cur = parentId ? multi.nodes.find((n) => n.id === parentId) : undefined;
  }
  return { sheets: sheetIds.length, area };
}

const ms = (x: number) => (x < 1 ? `${(x * 1000).toFixed(0)} µs` : `${x.toFixed(1)} ms`);
const mib = (bytes: number) => `${(bytes / 1048576).toFixed(1)} MiB`;

/**
 * Benchmark lengkap O8: bangun fixture, hitung jumlah, ukur serialisasi/roundtrip,
 * indeks, switching (dengan vs tanpa indeks), structural sharing, edit HSD
 * (satu sheet / semua sheet / sheet terdampak / terlihat saja), memori, dan batas.
 * Hanya mengembalikan angka; tidak mencetak fixture.
 */
export function runMultiBench(opts: M8BenchOptions = {}): M8BenchResult {
  const { switchIterations = 60, hsdIterations = 25, hsdResources = 5, ...fixtureOpts } = opts;
  const gcTersedia = tryGc();
  const memBefore = memorySnapshot();
  const tBuild0 = performance.now();
  const fixture = buildMultiFixture(fixtureOpts);
  const buildMs = performance.now() - tBuild0;
  const memAfter = memorySnapshot();
  const project = fixture.project;
  const multi = project.multiRab as M8Multi;

  const tSer0 = performance.now();
  const serialized = serializeMulti(project);
  const serializeMs = performance.now() - tSer0;
  const bytes = utf8ByteLength(serialized);
  const hash = hashText(serialized);
  const rt = roundtripMulti(project, serialized);

  const tIdx0 = performance.now();
  const index = indexMulti(multi);
  const indexMs = performance.now() - tIdx0;
  const maxDepth = Math.max(0, ...index.order.map((id) => index.depthOf.get(id) ?? 0));

  const targets = pickTargets(index.sheetIds.filter((id) => id !== multi.activeId), switchIterations);
  const tNaive: number[] = [];
  for (const id of targets) {
    const t0 = performance.now();
    naiveSwitchCost(multi, id);
    tNaive.push(performance.now() - t0);
  }
  const tFast: number[] = [];
  let cur = project;
  for (const id of targets) {
    const t0 = performance.now();
    cur = switchSheetRef(cur, id, index);
    tFast.push(performance.now() - t0);
  }
  const tanpaIndeks = timing(tNaive);
  const denganIndeks = timing(tFast);

  // Bukti sharing: satu switch hanya mengubah satu entri sheets.
  const beforeSwitch = project;
  const switchTarget = index.sheetIds.find((id) => id !== multi.activeId) ?? multi.activeId;
  const afterSwitch = switchSheetRef(project, switchTarget, index);
  let shared = 0;
  for (const [k, v] of Object.entries(beforeSwitch.multiRab?.sheets ?? {})) if (afterSwitch.multiRab?.sheets[k] === v) shared++;

  const refs = sheetRefsOf(project, index);
  const tUse0 = performance.now();
  const usage = buildResourceUsageIndex(refs);
  const usageIndexMs = performance.now() - tUse0;
  const usedResources = [...usage.byResource.entries()]
    .sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0]))
    .slice(0, hsdResources)
    .map(([id]) => id);
  const override: Record<string, number> = {};
  usedResources.forEach((id, i) => { override[id] = 1000 + i * 100; });

  const tEdit: number[] = [];
  for (let i = 0; i < hsdIterations; i++) {
    const sid = index.sheetIds[(i * 13) % index.sheetIds.length];
    const t0 = performance.now();
    const next = applyHsdEditRef(project, sid, override, index);
    const sheet = sheetProjectOf(next, index, sid);
    if (sheet) computeSheet(sheet);
    tEdit.push(performance.now() - t0);
  }
  const editedSheet = timing(tEdit);

  const tEager0 = performance.now();
  let eager = project;
  for (const sid of index.sheetIds) eager = applyHsdEditRef(eager, sid, override, index);
  for (const sid of index.sheetIds) {
    const sheet = sheetProjectOf(eager, index, sid);
    if (sheet) computeSheet(sheet);
  }
  const eagerAllSheetsMs = performance.now() - tEager0;

  const affected = sheetsUsing(usage, usedResources);
  const tAff0 = performance.now();
  let inc = project;
  for (const sid of affected) inc = applyHsdEditRef(inc, sid, override, index);
  for (const sid of affected) {
    const sheet = sheetProjectOf(inc, index, sid);
    if (sheet) computeSheet(sheet);
  }
  const affectedMs = performance.now() - tAff0;

  // Resource paling langka: menunjukkan manfaat hitung ulang terarah sesungguhnya.
  const rare = [...usage.byResource.entries()].sort((a, b) => a[1].size - b[1].size || a[0].localeCompare(b[0]))[0];
  let singleAffectedSheets = 0;
  let singleAffectedMs = 0;
  const singleResource = rare?.[0] ?? "";
  if (rare) {
    singleAffectedSheets = rare[1].size;
    const t0 = performance.now();
    let single = project;
    for (const sid of rare[1]) single = applyHsdEditRef(single, sid, { [rare[0]]: 4321 }, index);
    for (const sid of rare[1]) {
      const sheet = sheetProjectOf(single, index, sid);
      if (sheet) computeSheet(sheet);
    }
    singleAffectedMs = performance.now() - t0;
  }

  const tVis0 = performance.now();
  const firstId = index.sheetIds[0];
  const visible = applyHsdEditRef(project, firstId, override, index);
  const visibleSheet = sheetProjectOf(visible, index, firstId);
  if (visibleSheet) computeSheet(visibleSheet);
  const visibleOnlyMs = performance.now() - tVis0;

  const invariants = validateMultiInvariants(multi);
  const limits = checkMultiLimits(project, { serialized });

  const recommendations = [
    `A1: pakai indexMulti sekali (${ms(indexMs)} untuk ${index.order.length} node); areaOf/lockedO lalu O(1) per query, bukan menelusuri induk tiap panggilan.`,
    `A1: navigasi tab jangan masuk riwayat undo. Satu snapshot proyek penuh ~${mib(bytes)}; 60 langkah undo ~${mib(bytes * 60)}. switchSheetRef dengan structural sharing mengubah ${afterSwitch.multiRab ? 1 : 0} sheet per pindah (${shared} sheet tetap objek sama).`,
    `A2: navigator baca index.children langsung. Baseline tanpa indeks p95 ${ms(tanpaIndeks.p95)} vs dengan indeks p95 ${ms(denganIndeks.p95)} (${(tanpaIndeks.p95 / Math.max(denganIndeks.p95, 0.000001)).toFixed(0)}×).`,
    `A3: bangun indeks pemakaian resource sekali (${ms(usageIndexMs)}, ${usage.links} tautan). Edit HSD bersama ${usedResources.length} resource teratas: ${affected.size}/${index.sheetIds.length} sheet terdampak, hitung ulang terarah ${ms(affectedMs)} vs eager semua sheet ${ms(eagerAllSheetsMs)}; sheet terlihat saja ${ms(visibleOnlyMs)}. Resource langka ${singleResource}: ${singleAffectedSheets} sheet ${ms(singleAffectedMs)}. Utamakan hitung ulang lazy per sheet terlihat/terdampak, bukan eager seluruh pohon.`,
    `A4: cache nilai per sheet dengan createSheetValueCache (WeakMap identitas Project); agregasi ulang hanya sheet yang berubah, bukan 1000 sheet setiap render.`,
    `Batas: fixture ${mib(bytes)} (batas impor 64 MiB), koleksi terbesar ${limits.find((f) => f.code === "ringkasan")?.message.match(/koleksi terbesar (\d+)/)?.[1] ?? "?"} entri (batas 60000).`,
    `O8: ulangi benchmark ini setelah multiO.ts (A1), rekapO.ts (A4), dan multiO3.ts (A3) mendarat untuk uji integrasi nyata.`,
  ];

  return {
    fixture: { ...fixture.counts, serializedBytes: bytes, hash },
    buildMs,
    memory: { heapUsedBefore: memBefore.heapUsed, heapUsedAfter: memAfter.heapUsed, heapDelta: memAfter.heapUsed - memBefore.heapUsed, gcTersedia },
    serialize: { ms: serializeMs, bytes },
    roundtrip: { ok: rt.ok, ms: rt.ms, hashEqual: rt.hashBefore === rt.hashAfter },
    index: { ms: indexMs, nodes: index.order.length, sheets: index.sheetIds.length, maxDepth },
    switching: { iterations: switchIterations, tanpaIndeks, denganIndeks, speedupP95: tanpaIndeks.p95 / Math.max(denganIndeks.p95, 0.000001) },
    switchSharing: { sheets: Object.keys(beforeSwitch.multiRab?.sheets ?? {}).length, sharedAfterSwitch: shared, changed: Object.keys(beforeSwitch.multiRab?.sheets ?? {}).length - shared },
    hsd: {
      resources: usedResources,
      resourceSheetCounts: usedResources.map((id) => usage.byResource.get(id)?.size ?? 0),
      editedSheet, eagerAllSheetsMs, affectedSheets: affected.size, affectedMs, visibleOnlyMs,
      usageIndexMs, usageLinks: usage.links, singleResource, singleAffectedSheets, singleAffectedMs,
    },
    invariants,
    limits,
    recommendations,
  };
}
