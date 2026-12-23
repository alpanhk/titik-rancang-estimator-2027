// REKAP MULTI-RAB (O4) — agregasi biaya dari leaf RAB sampai induk (RAB -> gedung -> lokasi -> proyek).
//
// Prinsip:
// - Angka per sheet SELALU dari mesin kanonis yang sama dengan dokumen RAB:
//   buildNextComputeRequest -> computeCanonical -> summaryFromComputeSuccess (B/11),
//   bukan rumus rekap kedua. PPN/overhead/profit/pembulatan tidak pernah dihitung dua kali:
//   baris induk hanya menjumlahkan nilai sheet keturunan satu kali.
// - Kontrak tipe O1 (multiO.ts) dicerminkan secara struktural di sini sampai modul itu
//   tersedia; saat integrasi ganti ke `import type` dari ./multiO (uji ulang tercatat di
//   agen/4/hasil-1.md). Tidak ada stub produksi milik agen lain.
// - Cache per sheet memakai WeakMap atas objek Project (proyek immutable): tidak bocor,
//   tidak mencampur sheet berbeda, dan otomatis kedaluwarsa saat objek proyek diganti.
// - Opsi level PPN/overhead/profit/pembulatan adalah PRATINJAU what-if: angka kanonis
//   per RAB tidak diubah dan tidak ada data proyek yang dimutasi di sini.
import { hasNonppnSource, computeCanonical } from "./n3canonical";
import type { NextComputeSuccess } from "./n3canonical";
import type { MultiNode, MultiRab } from "./multiO";
import { buildNextComputeRequest, summaryFromComputeSuccess } from "./nextRequest";
import type { VersionedSummary } from "./nextRequest";
import type { Project } from "./types";

// Kontrak O1 dipakai langsung dari pemiliknya (type-only + areaOf), tidak diduplikasi.
export type { MultiNode, MultiRab } from "./multiO";

/** true bila proyek membawa data multi-RAB (tanpa memaksa perlakuan multi pada proyek lama). */
export function isMultiO(p: Project | null | undefined): boolean {
  return !!p?.multiRab;
}

function multiRabOfO(p: Project): MultiRab | null {
  return p.multiRab ?? null;
}

// ---------- Angka dasar ----------
const finite = (v: unknown, d = 0): number => (typeof v === "number" && isFinite(v) ? v : d);

/** Pembulatan aman: langkah <= 0 berarti tanpa pembulatan (bukan dibagi nol). */
export function roundO(v: number, step: number, down: boolean): number {
  if (!isFinite(v)) return v;
  if (!(step > 0) || !isFinite(step)) return v;
  return (down ? Math.floor(v / step) : Math.round(v / step)) * step;
}

const nfCache = new Map<number, Intl.NumberFormat>();
function nfO(d: number): Intl.NumberFormat {
  let f = nfCache.get(d);
  if (!f) {
    f = new Intl.NumberFormat("id-ID", { minimumFractionDigits: Math.min(Math.max(d, 0), 20), maximumFractionDigits: Math.min(Math.max(d, 0), 20) });
    nfCache.set(d, f);
  }
  return f;
}
/** Angka gaya Indonesia (1.234.567,89) tanpa simbol. */
export function formatAngkaO(n: number, d = 2): string {
  const v = isFinite(n) ? n : 0;
  return nfO(d).format(Object.is(v, -0) || Math.abs(v) < 1e-9 ? 0 : v);
}
/** Mata uang Indonesia: "Rp 1.234.567" (dibulatkan ke rupiah penuh secara tampilan). */
export function formatRupiahO(n: number): string {
  return `Rp ${formatAngkaO(Math.round(isFinite(n) ? n : 0), 0)}`;
}

// ---------- Tipe hasil ----------
export type RekapSheetStatusO = "ok" | "kosong" | "belum-lengkap" | "gagal";
export type RekapStatusO = RekapSheetStatusO | "tanpa-sheet" | "grup";

export interface RekapBabO {
  id: string;
  name: string;
  /** Jumlah sebelum PPN termasuk markup sekali (alokasi proporsional terhadap biaya langsung bab). */
  dasar: number;
  ppn: number;
  total: number;
  items: number;
  nonppnItems: number;
  /** Jumlah sheet asal (dipakai rekap bab gabungan antar sheet). */
  sheets?: number;
}

export interface SheetSummaryO {
  a: number;
  x: number;
  dpp: number;
  ppnRate: number;
  pajak: number;
  totalAkhir: number;
  bulat: number;
  pembulatan: number;
  rap: number;
  direct: number;
  markup: number;
  items: number;
  taxableItems: number;
  nonTaxItems: number;
}

export interface SheetRekapO {
  id: string;
  name: string;
  status: RekapSheetStatusO;
  summary: SheetSummaryO;
  bab: RekapBabO[];
  issues: string[];
  issueCount: number;
  error?: string;
}

const emptySummaryO = (ppnRate: number): SheetSummaryO => ({
  a: 0, x: 0, dpp: 0, ppnRate, pajak: 0, totalAkhir: 0, bulat: 0, pembulatan: 0,
  rap: 0, direct: 0, markup: 0, items: 0, taxableItems: 0, nonTaxItems: 0,
});

// ---------- Cache per sheet (aman: WeakMap atas objek Project immutable) ----------
let sheetCache = new WeakMap<Project, SheetRekapO>();
let forestCache = new WeakMap<Project, ForestO>();
/** Hanya untuk uji: buang cache tanpa menyentuh data proyek. */
export function resetRekapCacheO(): void {
  sheetCache = new WeakMap();
  forestCache = new WeakMap();
}

function computeSheetRekapO(p: Project): SheetRekapO {
  const id = typeof p?.id === "string" ? p.id : "";
  const name = typeof p?.info?.name === "string" ? p.info.name : "";
  const ppnRate = finite(p?.info?.ppn);
  if (!p || !Array.isArray(p.items)) {
    const msg = "Proyek tidak memiliki daftar item (items bukan daftar)";
    return { id, name, status: "gagal", summary: emptySummaryO(ppnRate), bab: [], issues: [msg], issueCount: 1, error: msg };
  }
  try {
    const { request, builderIssues } = buildNextComputeRequest(p);
    const res = computeCanonical(request);
    if (!res.ok) {
      const msg = `${res.error.code}: ${res.error.message}`;
      return { id, name, status: "gagal", summary: emptySummaryO(ppnRate), bab: [], issues: [msg], issueCount: 1, error: msg };
    }
    const sum = summaryFromComputeSuccess(p, res);
    const allIssues = [...builderIssues, ...res.issues];
    const itemCount = p.items.reduce((n, it) => n + (it && it.type === "item" ? 1 : 0), 0);
    const hasError = allIssues.some((i) => i.sev === "error");
    const status: RekapSheetStatusO = itemCount === 0 ? "kosong" : hasError ? "belum-lengkap" : "ok";
    const bab = babFromCanonicalO(p, res, sum);
    const issues = allIssues.slice(0, 12).map((i) => `${i.sev.toUpperCase()}${i.id ? ` ${i.id}` : ""}: ${i.msg}`);
    return {
      id,
      name,
      status,
      summary: {
        a: sum.a, x: sum.x, dpp: sum.dpp, ppnRate: sum.ppnRate, pajak: sum.pajak,
        totalAkhir: sum.totalAkhir, bulat: sum.bulat, pembulatan: sum.pembulatan,
        rap: sum.rap, direct: sum.direct, markup: sum.markupAmount,
        items: itemCount, taxableItems: sum.taxableItems, nonTaxItems: sum.nonTaxItems,
      },
      bab,
      issues,
      issueCount: allIssues.length,
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { id, name, status: "gagal", summary: emptySummaryO(ppnRate), bab: [], issues: [msg], issueCount: 1, error: msg };
  }
}

/** Ringkasan kanonis satu sheet (RAB) + rincian per bab. Hasil di-cache per objek proyek. */
export function sheetRekapO(p: Project): SheetRekapO {
  const hit = sheetCache.get(p);
  if (hit) return hit;
  const out = computeSheetRekapO(p);
  sheetCache.set(p, out);
  return out;
}

/**
 * Rincian per bab dari respons kanonis. Jumlah kelompok (group) TIDAK ditambahkan
 * (itu subtotal agregat) — hanya baris item yang dijumlahkan, sehingga tidak ada
 * subtotal ganda. Markup dialokasikan proporsional terhadap biaya langsung sehingga
 * Σ dasar bab = A sheet, dan PPN per bab memakai DPP bab (Σ PPN bab = PPN sheet).
 */
function babFromCanonicalO(p: Project, res: NextComputeSuccess, sum: VersionedSummary): RekapBabO[] {
  const byId = new Map(p.items.filter((it) => it && typeof it.id === "string").map((it) => [it.id, it]));
  const groupPathToId = new Map<string, string>();
  const acc = new Map<string, { id: string; name: string; direct: number; x: number; items: number; nonppnItems: number }>();
  const ensure = (id: string, name: string) => {
    let e = acc.get(id);
    if (!e) {
      e = { id, name, direct: 0, x: 0, items: 0, nonppnItems: 0 };
      acc.set(id, e);
    }
    return e;
  };
  for (const row of res.rows) {
    const it = byId.get(row.id);
    if (row.type === "group") {
      if (!row.path.includes(".")) {
        groupPathToId.set(row.path, row.id);
        ensure(row.id, it?.name || row.path);
      }
      continue;
    }
    let babId = "tanpa-bab";
    let babName = "Tanpa bab";
    const sep = row.path.indexOf("·");
    if (sep >= 0) {
      const top = row.path.slice(0, sep).split(".")[0];
      const gid = groupPathToId.get(top);
      if (gid) {
        babId = gid;
        babName = byId.get(gid)?.name || top;
      }
    }
    const e = ensure(babId, babName);
    const amount = finite(row.amount);
    e.direct += amount;
    e.items++;
    if (hasNonppnSource(it?.source ?? "")) {
      e.x += amount;
      e.nonppnItems++;
    }
  }
  const factor = sum.direct > 0 ? sum.a / sum.direct : 1;
  const rate = finite(sum.ppnRate);
  return [...acc.values()].map((e) => {
    const dasar = e.direct * factor;
    const ppn = ((dasar - e.x) * rate) / 100;
    return { id: e.id, name: e.name, dasar, ppn, total: dasar + ppn, items: e.items, nonppnItems: e.nonppnItems, sheets: 1 };
  });
}

// ---------- Pohon ----------
interface TreeNodeO {
  node: MultiNode;
  children: TreeNodeO[];
  parent: TreeNodeO | null;
  depth: number;
  index: number;
  /** Area efektif hasil warisan leluhur (sama dengan areaOf O1 pada pohon sah), dihitung sekali O(n). */
  area: string;
}

interface ForestO {
  multi: MultiRab | null;
  roots: TreeNodeO[];
  byId: Map<string, TreeNodeO>;
  order: TreeNodeO[];
  activeId: string;
  issues: string[];
}

function buildForestO(p: Project): ForestO {
  const hit = forestCache.get(p);
  if (hit) return hit;
  const mr = multiRabOfO(p);
  if (!mr) {
    const node: MultiNode = { id: typeof p.id === "string" && p.id ? p.id : "root", parentId: null, kind: "rab", name: p.info?.name ?? "" };
    const tn: TreeNodeO = { node, children: [], parent: null, depth: 0, index: 0, area: "" };
    const out: ForestO = { multi: null, roots: [tn], byId: new Map([[node.id, tn]]), order: [tn], activeId: node.id, issues: [] };
    forestCache.set(p, out);
    return out;
  }
  const issues: string[] = [];
  const rawNodes = Array.isArray(mr.nodes) ? mr.nodes : [];
  if (!Array.isArray(mr.nodes)) issues.push("multiRab.nodes bukan daftar — pohon dibaca kosong");
  const byId = new Map<string, TreeNodeO>();
  const list: TreeNodeO[] = [];
  rawNodes.forEach((n, i) => {
    if (!n || typeof n.id !== "string" || !n.id) {
      issues.push(`Node ke-${i + 1} tanpa id valid — dilewati`);
      return;
    }
    if (byId.has(n.id)) {
      issues.push(`ID node ganda: ${n.id} — entri pertama dipakai`);
      return;
    }
    const tn: TreeNodeO = { node: n, children: [], parent: null, depth: 0, index: i, area: "" };
    byId.set(n.id, tn);
    list.push(tn);
  });
  // Deteksi siklus berbasis id sebelum pemasangan induk.
  const hasCycleO = (tn: TreeNodeO): boolean => {
    const seen = new Set<string>([tn.node.id]);
    let cur: string | null | undefined = tn.node.parentId;
    while (cur) {
      if (seen.has(cur)) return true;
      seen.add(cur);
      const nx = byId.get(cur);
      if (!nx) break;
      cur = nx.node.parentId;
    }
    return false;
  };
  for (const tn of list) {
    const pid = tn.node.parentId;
    if (pid === null || pid === undefined || pid === "") continue;
    const parent = byId.get(pid);
    if (!parent) {
      issues.push(`Node ${tn.node.id} yatim: induk ${pid} tidak ada (diperlakukan sebagai akar)`);
      continue;
    }
    if (hasCycleO(tn)) {
      issues.push(`Siklus pohon pada node ${tn.node.id} (diperlakukan sebagai akar)`);
      continue;
    }
    tn.parent = parent;
    parent.children.push(tn);
  }
  for (const tn of list) tn.children.sort((a, b) => a.index - b.index);
  const roots = list.filter((tn) => !tn.parent).sort((a, b) => a.index - b.index);
  const order: TreeNodeO[] = [];
  const stack = [...roots].reverse();
  while (stack.length) {
    const tn = stack.pop() as TreeNodeO;
    tn.depth = tn.parent ? tn.parent.depth + 1 : 0;
    tn.area = tn.node.area || (tn.parent ? tn.parent.area : "");
    order.push(tn);
    for (let i = tn.children.length - 1; i >= 0; i--) stack.push(tn.children[i]);
  }
  const sheets = mr.sheets && typeof mr.sheets === "object" ? mr.sheets : {};
  if (!mr.sheets || typeof mr.sheets !== "object") issues.push("multiRab.sheets bukan objek — semua sheet nonaktif dianggap tidak ada");
  const activeId = typeof mr.activeId === "string" ? mr.activeId : "";
  if (activeId && !byId.has(activeId)) issues.push(`Sheet aktif ${activeId} tidak memiliki node di pohon`);
  if (activeId && sheets[activeId]) issues.push(`Sheet aktif ${activeId} juga ada di multiRab.sheets; bidang root dipakai dan salinan di sheets diabaikan agar tidak dihitung dua kali`);
  for (const k of Object.keys(sheets)) if (!byId.has(k)) issues.push(`Sheet nonaktif ${k} tidak memiliki node (tidak ikut direkap)`);
  const out: ForestO = { multi: mr, roots, byId, order, activeId, issues };
  forestCache.set(p, out);
  return out;
}

/** Sheet milik satu node: node aktif memakai bidang Project root; lainnya dari multiRab.sheets. */
export function sheetOfNodeO(p: Project, nodeId: string): Project | null {
  const f = buildForestO(p);
  if (!f.multi) return nodeId === f.roots[0]?.node.id ? p : null;
  if (nodeId === f.activeId) return p;
  const s = f.multi.sheets?.[nodeId];
  return s && typeof s === "object" ? s : null;
}

/** Area efektif satu node (warisan leluhur), dibaca dari indeks pohon O(n) sekali bangun.
 *  Semantik sama dengan areaOf O1 untuk pohon sah; tidak membangun indeks ulang per baris. */
export function areaOfNodeO(p: Project, nodeId: string): string {
  return buildForestO(p).byId.get(nodeId)?.area ?? "";
}

// ---------- Opsi rekap ----------
export type RekapLevelO = "sheet" | "lokasi" | "gedung" | "proyek";
export interface RekapOptionsO {
  /** Level penerapan PPN. Default "sheet" = PPN bawaan tiap RAB (kanonis persis). */
  ppnLevel?: RekapLevelO;
  /** Level penerapan overhead. Default "sheet" = overhead bawaan tiap RAB. */
  overheadLevel?: RekapLevelO;
  /** Level penerapan profit. Default "sheet" = profit bawaan tiap RAB. */
  profitLevel?: RekapLevelO;
  /** Level penerapan pembulatan. Default "sheet" = pembulatan bawaan tiap RAB. */
  roundingLevel?: RekapLevelO;
  /** Langkah pembulatan pratinjau (default info.rounding proyek aktif / 1000). */
  rounding?: number;
  /** Arah pembulatan pratinjau (default info.roundDown proyek aktif / true). */
  roundDown?: boolean;
  /** Persen pratinjau; kosong = info proyek aktif. Tidak menulis ke proyek. */
  overheadPct?: number;
  profitPct?: number;
  ppnPct?: number;
}

export interface RekapRowO {
  id: string;
  name: string;
  kind: string;
  dasar: number;
  ppn: number;
  total: number;
  depth?: number;
  parentId?: string | null;
  area?: string;
  hasSheet?: boolean;
  sheetCount?: number;
  leaf?: boolean;
  status?: RekapStatusO;
  bulat?: number;
  incompleteSheets?: number;
  failedSheets?: number;
}

export interface RekapResultO {
  rows: RekapRowO[];
  dasar: number;
  ppn: number;
  total: number;
  /** Total sesudah pembulatan (per sheet pada level "sheet"; per unit pada level lain). */
  bulat: number;
  /** bulat − total (koreksi pembulatan, ditampilkan apa adanya). */
  pembulatan: number;
  dpp: number;
  x: number;
  direct: number;
  /** overhead + profit yang benar-benar diterapkan (dasar − direct). */
  markup: number;
  ppnRate: number;
  rounding: number;
  roundDown: boolean;
  sheetCount: number;
  incompleteSheets: number;
  failedSheets: number;
  kosongSheets: number;
  /** Node berjenis RAB yang tidak memiliki sheet sama sekali. */
  tanpaSheetSheets: number;
  level: { ppn: RekapLevelO; overhead: RekapLevelO; profit: RekapLevelO; pembulatan: RekapLevelO };
  /** true bila ada opsi selain nilai bawaan (angka = simulasi, bukan data proyek). */
  preview: boolean;
  /** true bila semua sheet berstatus ok (tidak belum lengkap/gagal/kosong). */
  final: boolean;
  ok: boolean;
  issues: string[];
}

interface AggO {
  dasar: number;
  ppn: number;
  total: number;
  bulat: number;
  x: number;
  direct: number;
  sheets: number;
  incomplete: number;
  failed: number;
  kosong: number;
  tanpaSheet: number;
  duplikat: number;
}

const zeroAggO = (): AggO => ({ dasar: 0, ppn: 0, total: 0, bulat: 0, x: 0, direct: 0, sheets: 0, incomplete: 0, failed: 0, kosong: 0, tanpaSheet: 0, duplikat: 0 });
function mergeAggO(a: AggO, b: AggO): void {
  a.dasar += b.dasar; a.ppn += b.ppn; a.total += b.total; a.bulat += b.bulat;
  a.x += b.x; a.direct += b.direct; a.sheets += b.sheets;
  a.incomplete += b.incomplete; a.failed += b.failed; a.kosong += b.kosong; a.tanpaSheet += b.tanpaSheet; a.duplikat += b.duplikat;
}

const LEVELS = new Set<RekapLevelO>(["sheet", "lokasi", "gedung", "proyek"]);
const normLevelO = (v: RekapLevelO | undefined): RekapLevelO => (v && LEVELS.has(v) ? v : "sheet");

function subtreeOrderO(tn: TreeNodeO): TreeNodeO[] {
  const out: TreeNodeO[] = [];
  const st: TreeNodeO[] = [tn];
  while (st.length) {
    const x = st.pop() as TreeNodeO;
    out.push(x);
    for (let i = x.children.length - 1; i >= 0; i--) st.push(x.children[i]);
  }
  return out;
}

function unitIdForO(tn: TreeNodeO, level: RekapLevelO, scopeRoot: TreeNodeO | null): string {
  if (level === "sheet") return tn.node.id;
  let cur: TreeNodeO | null = tn;
  while (cur) {
    if (String(cur.node.kind) === level) return cur.node.id;
    if (scopeRoot && cur === scopeRoot) break;
    cur = cur.parent;
  }
  return scopeRoot ? scopeRoot.node.id : "root";
}

interface EntryO {
  tn: TreeNodeO;
  project: Project;
  sr: SheetRekapO;
}

/**
 * Rekap penuh dengan opsi level (pratinjau). `rekapO(p,rootId)` = fungsi ini tanpa opsi
 * (semua level "sheet"), sehingga angka bawaan selalu kanonis persis per RAB.
 */
export function rekapOpsiO(p: Project, rootId: string | undefined, opts: RekapOptionsO = {}): RekapResultO {
  const forest = buildForestO(p);
  const scopeIssues: string[] = [];
  let scopeRoot: TreeNodeO | null = null;
  let nodes: TreeNodeO[];
  if (rootId !== undefined && rootId !== null && rootId !== "" && rootId !== "root") {
    const tn = forest.byId.get(rootId);
    if (!tn) {
      scopeIssues.push(`Node rekap tidak ditemukan: ${rootId}`);
      nodes = [];
    } else {
      scopeRoot = tn;
      nodes = subtreeOrderO(tn);
    }
  } else {
    nodes = forest.order;
    if (!forest.multi && rootId === "root") {
      // proyek tunggal: "root" adalah alias node implisit
      scopeRoot = forest.roots[0] ?? null;
    }
  }
  // Proyek tunggal: rootId proyek.id juga diterima.
  if (!forest.multi && nodes.length && rootId && rootId !== "root" && rootId !== p.id && rootId !== forest.roots[0]?.node.id) {
    scopeIssues.push(`Node rekap tidak ditemukan: ${rootId}`);
    nodes = [];
  }
  const scopeSet = new Set(nodes.map((n) => n.node.id));
  if (scopeRoot && !scopeSet.has(scopeRoot.node.id)) scopeRoot = null;

  const info = p.info ?? ({} as Project["info"]);
  const ppnLevel = normLevelO(opts.ppnLevel);
  const overheadLevel = normLevelO(opts.overheadLevel);
  const profitLevel = normLevelO(opts.profitLevel);
  const roundingLevel = normLevelO(opts.roundingLevel);
  const overheadPct = opts.overheadPct !== undefined ? finite(opts.overheadPct) : finite(info.overhead);
  const profitPct = opts.profitPct !== undefined ? finite(opts.profitPct) : finite(info.profit);
  const ppnPct = opts.ppnPct !== undefined ? finite(opts.ppnPct) : finite(info.ppn);
  const rounding = opts.rounding !== undefined ? finite(opts.rounding) : info.rounding !== undefined ? finite(info.rounding) : 1000;
  const roundDown = opts.roundDown !== undefined ? !!opts.roundDown : info.roundDown !== undefined ? !!info.roundDown : true;

  // Kumpulkan sheet dalam cakupan, satu kali per sheet. Semua sheet BERBAGI id kontainer
  // (kontrak O1 §5), jadi dedupe hanya boleh memakai identitas objek Project: objek yang
  // sama dirujuk dua node = hitung sekali + laporkan; id sama pada objek berbeda = sah.
  const entries: EntryO[] = [];
  const seenProject = new Map<Project, string>();
  const duplikatNodes = new Set<string>();
  for (const tn of nodes) {
    const proj = sheetOfNodeO(p, tn.node.id);
    if (!proj) continue;
    const prev = seenProject.get(proj);
    if (prev !== undefined && prev !== tn.node.id) {
      scopeIssues.push(`Objek sheet yang sama dipakai dua node (${prev} dan ${tn.node.id}) — dihitung sekali di ${prev}`);
      duplikatNodes.add(tn.node.id);
      continue;
    }
    seenProject.set(proj, tn.node.id);
    entries.push({ tn, project: proj, sr: sheetRekapO(proj) });
  }

  const allSheetLevel = ppnLevel === "sheet" && overheadLevel === "sheet" && profitLevel === "sheet" && roundingLevel === "sheet";
  const vals: { a: number; ppn: number; total: number; bulat: number; x: number; direct: number }[] = entries.map((e) => {
    const s = e.sr.summary;
    return allSheetLevel
      ? { a: s.a, ppn: s.pajak, total: s.totalAkhir, bulat: s.bulat, x: s.x, direct: s.direct }
      : { a: s.direct, ppn: 0, total: 0, bulat: 0, x: s.x, direct: s.direct };
  });

  if (!allSheetLevel) {
    // 1) Overhead & profit: sekali per unit level terpilih (alokasi linear = adil, jumlah utuh).
    entries.forEach((e, i) => {
      const s = e.sr.summary;
      const oh = overheadLevel === "sheet" ? finite(e.project.info?.overhead) : overheadPct;
      const pr = profitLevel === "sheet" ? finite(e.project.info?.profit) : profitPct;
      vals[i].a = s.direct + (s.direct * oh) / 100 + (s.direct * pr) / 100;
    });
    // 2) PPN: sekali per unit level PPN, lalu dialokasikan menurut DPP sheet.
    const markupSheet = overheadLevel === "sheet" && profitLevel === "sheet";
    if (ppnLevel === "sheet") {
      entries.forEach((e, i) => {
        // Bila markup dihitung ulang di level lain, PPN sheet dihitung dari DPP hasil hitung ulang
        // itu (tarif sheet), bukan mencampur PPN lama dengan dasar baru.
        vals[i].ppn = markupSheet ? e.sr.summary.pajak : ((vals[i].a - vals[i].x) * finite(e.project.info?.ppn)) / 100;
      });
    } else {
      const units = new Map<string, number[]>();
      entries.forEach((e, i) => {
        const u = unitIdForO(e.tn, ppnLevel, scopeRoot);
        const arr = units.get(u) ?? [];
        arr.push(i);
        units.set(u, arr);
      });
      for (const idxs of units.values()) {
        const aU = idxs.reduce((s, i) => s + vals[i].a, 0);
        const xU = idxs.reduce((s, i) => s + vals[i].x, 0);
        const dppU = aU - xU;
        const ppnU = (dppU * ppnPct) / 100;
        idxs.forEach((i) => {
          const dppI = vals[i].a - vals[i].x;
          const share = dppU !== 0 ? dppI / dppU : aU !== 0 ? vals[i].a / aU : 1 / idxs.length;
          vals[i].ppn = ppnU * share;
        });
      }
    }
    // 3) Total sebelum pembulatan, lalu pembulatan sekali per unit level pembulatan.
    entries.forEach((_, i) => { vals[i].total = vals[i].a + vals[i].ppn; });
    if (roundingLevel === "sheet") {
      entries.forEach((e, i) => {
        vals[i].bulat = roundO(
          vals[i].total,
          e.project.info?.rounding !== undefined ? finite(e.project.info.rounding) : 1000,
          e.project.info?.roundDown !== undefined ? !!e.project.info.roundDown : true,
        );
      });
    } else {
      const units = new Map<string, number[]>();
      entries.forEach((e, i) => {
        const u = unitIdForO(e.tn, roundingLevel, scopeRoot);
        const arr = units.get(u) ?? [];
        arr.push(i);
        units.set(u, arr);
      });
      for (const idxs of units.values()) {
        const totalU = idxs.reduce((s, i) => s + vals[i].total, 0);
        const roundedU = roundO(totalU, rounding, roundDown);
        const delta = roundedU - totalU;
        const weightU = idxs.reduce((s, i) => s + vals[i].total, 0);
        idxs.forEach((i) => {
          const share = weightU !== 0 ? vals[i].total / weightU : 1 / idxs.length;
          vals[i].bulat = vals[i].total + delta * share;
        });
      }
    }
  }

  // Nilai milik tiap node, lalu agregasi post-order (anak sudah final sebelum induk).
  const own = new Map<string, AggO>();
  for (const id of duplikatNodes) {
    const a = zeroAggO();
    a.duplikat++;
    own.set(id, a);
  }
  entries.forEach((e, i) => {
    const a = own.get(e.tn.node.id) ?? zeroAggO();
    const v = vals[i];
    a.dasar += v.a;
    a.ppn += v.ppn;
    a.total += v.total;
    a.bulat += v.bulat;
    a.x += v.x;
    a.direct += v.direct;
    a.sheets++;
    if (e.sr.status === "belum-lengkap") a.incomplete++;
    else if (e.sr.status === "gagal") a.failed++;
    else if (e.sr.status === "kosong") a.kosong++;
    own.set(e.tn.node.id, a);
  });
  for (const tn of nodes) {
    if (!own.has(tn.node.id) && String(tn.node.kind) === "rab") {
      const a = zeroAggO();
      a.tanpaSheet++;
      own.set(tn.node.id, a);
    }
  }
  const agg = new Map<string, AggO>();
  for (let i = nodes.length - 1; i >= 0; i--) {
    const tn = nodes[i];
    const a = own.get(tn.node.id) ?? zeroAggO();
    const copy: AggO = { ...a };
    for (const ch of tn.children) {
      const ca = agg.get(ch.node.id);
      if (ca) mergeAggO(copy, ca);
    }
    agg.set(tn.node.id, copy);
  }

  const rows: RekapRowO[] = nodes.map((tn) => {
    const a = agg.get(tn.node.id) ?? zeroAggO();
    const proj = sheetOfNodeO(p, tn.node.id);
    const sr = proj ? sheetRekapO(proj) : null;
    let status: RekapStatusO;
    if (a.failed > 0) status = "gagal";
    else if (a.incomplete > 0 || a.duplikat > 0) status = "belum-lengkap";
    else if (a.tanpaSheet > 0) status = "tanpa-sheet";
    else if (a.sheets === 0) status = tn.children.length ? "kosong" : String(tn.node.kind) === "rab" ? "tanpa-sheet" : "kosong";
    else if (a.kosong === a.sheets) status = "kosong";
    else status = "ok";
    return {
      id: tn.node.id,
      name: tn.node.name || sr?.name || "(tanpa nama)",
      kind: forest.multi ? String(tn.node.kind) : "rab",
      dasar: a.dasar,
      ppn: a.ppn,
      total: a.total,
      depth: tn.depth,
      parentId: tn.parent ? tn.parent.node.id : null,
      area: areaOfNodeO(p, tn.node.id),
      hasSheet: !!proj,
      sheetCount: a.sheets,
      leaf: tn.children.length === 0,
      status,
      bulat: a.bulat,
      incompleteSheets: a.incomplete,
      failedSheets: a.failed,
    };
  });

  // Total hasil = agregat akar cakupan, bukan penjumlahan semua baris (induk sudah inklusif).
  const totalAgg = zeroAggO();
  if (scopeRoot) {
    const a = agg.get(scopeRoot.node.id);
    if (a) mergeAggO(totalAgg, a);
  } else {
    for (const r of forest.roots) {
      const a = agg.get(r.node.id);
      if (a) mergeAggO(totalAgg, a);
    }
  }

  const preview =
    ppnLevel !== "sheet" || overheadLevel !== "sheet" || profitLevel !== "sheet" || roundingLevel !== "sheet" ||
    overheadPct !== finite(info.overhead) || profitPct !== finite(info.profit) || ppnPct !== finite(info.ppn) ||
    rounding !== (info.rounding !== undefined ? finite(info.rounding) : 1000) || roundDown !== (info.roundDown !== undefined ? !!info.roundDown : true);
  const issues = [...forest.issues, ...scopeIssues];
  return {
    rows,
    dasar: totalAgg.dasar,
    ppn: totalAgg.ppn,
    total: totalAgg.total,
    bulat: totalAgg.bulat,
    pembulatan: totalAgg.bulat - totalAgg.total,
    dpp: totalAgg.dasar - totalAgg.x,
    x: totalAgg.x,
    direct: totalAgg.direct,
    markup: totalAgg.dasar - totalAgg.direct,
    ppnRate: ppnPct,
    rounding,
    roundDown,
    sheetCount: totalAgg.sheets,
    incompleteSheets: totalAgg.incomplete,
    failedSheets: totalAgg.failed,
    kosongSheets: totalAgg.kosong,
    tanpaSheetSheets: totalAgg.tanpaSheet,
    level: { ppn: ppnLevel, overhead: overheadLevel, profit: profitLevel, pembulatan: roundingLevel },
    preview,
    final: totalAgg.sheets > 0 && totalAgg.incomplete === 0 && totalAgg.failed === 0 && totalAgg.kosong === 0 && totalAgg.tanpaSheet === 0 && issues.length === 0,
    ok: totalAgg.failed === 0 && issues.length === 0,
    issues,
  };
}

/**
 * KONTRAK O4 (wajib):
 * rekapO(p, rootId?) -> { rows:[{id,name,kind,dasar,ppn,total}], dasar, ppn, total }.
 * - dasar = sebelum PPN termasuk markup sekali; total = sesudah PPN sebelum pembulatan.
 * - rootId kosong = seluruh pohon proyek (root implisit); rootId node = drilldown subtree.
 * - Proyek lama tanpa multiRab = satu baris sheet implisit, angka kanonis proyek itu.
 * - rows bersifat hierarkis/inklusif (baris induk sudah memuat keturunan): jangan
 *   menjumlahkan semua baris; pakai total hasil atau baris leaf.
 */
export function rekapO(p: Project, rootId?: string): RekapResultO {
  return rekapOpsiO(p, rootId, {});
}

/** Rincian bab gabungan untuk subtree (dipakai drilldown UI / ekspor A6). */
export function babRekapO(p: Project, rootId?: string): RekapBabO[] {
  const forest = buildForestO(p);
  let nodes: TreeNodeO[];
  if (rootId && rootId !== "root") {
    const tn = forest.byId.get(rootId);
    if (!tn && !forest.multi && rootId !== p.id) return [];
    nodes = tn ? subtreeOrderO(tn) : forest.order;
  } else {
    nodes = forest.order;
  }
  const acc = new Map<string, RekapBabO>();
  const seen = new Set<Project>();
  for (const tn of nodes) {
    const proj = sheetOfNodeO(p, tn.node.id);
    if (!proj) continue;
    if (seen.has(proj)) continue;
    seen.add(proj);
    for (const b of sheetRekapO(proj).bab) {
      const key = b.name.trim().toLowerCase() || b.id;
      const cur = acc.get(key) ?? { id: `bab:${key}`, name: b.name, dasar: 0, ppn: 0, total: 0, items: 0, nonppnItems: 0, sheets: 0 };
      cur.dasar += b.dasar;
      cur.ppn += b.ppn;
      cur.total += b.total;
      cur.items += b.items;
      cur.nonppnItems += b.nonppnItems;
      cur.sheets = (cur.sheets ?? 0) + 1;
      acc.set(key, cur);
    }
  }
  return [...acc.values()];
}

/** Daftar id node yang valid bagi pemilih cakupan (urutan pohon). */
export function nodeIdsRekapO(p: Project): string[] {
  return buildForestO(p).order.map((n) => n.node.id);
}

/** Satu RAB penyusun dalam cakupan rekap (dihitung tepat sekali per objek Project). */
export interface RekapSheetMemberO {
  nodeId: string;
  name: string;
  kind: string;
  /** Jalur node dari akar pohon (lokasi / gedung / RAB). */
  path: string;
  projectId: string;
  /** Menunjuk proyek akar (sheet aktif). */
  active: boolean;
  status: RekapStatusO;
  dasar: number;
  ppn: number;
  total: number;
  bulat: number;
}

export interface RekapScopeO {
  rootId: string | null;
  members: RekapSheetMemberO[];
  /** Jumlah anggota yang benar-benar memiliki sheet (bukan node RAB kosong). */
  sheets: number;
  /** Node RAB dalam cakupan yang tidak memiliki sheet. */
  tanpaSheet: number;
  dasar: number;
  ppn: number;
  total: number;
  bulat: number;
  /** Node yang memakai objek Project yang sama dengan node lain (dilewati, tidak dihitung dua kali). */
  duplicates: { nodeId: string; keptNodeId: string }[];
  issues: string[];
}

function pathOfTreeNodeO(tn: TreeNodeO): string {
  const names: string[] = [];
  let cur: TreeNodeO | null = tn;
  while (cur) {
    names.unshift(cur.node.name || cur.node.id);
    cur = cur.parent;
  }
  return names.join(" / ");
}

/**
 * Daftar RAB penyusun untuk satu cakupan rekap + jumlahnya. Memakai pohon dan
 * dedupe identitas objek yang SAMA dengan rekapOpsiO, sehingga daftar ini dapat
 * dipakai membuktikan tiap RAB dihitung sekali (bukan hitung ulang angka).
 */
export function sheetsRekapO(p: Project, rootId?: string, opts: { onlyActive?: boolean } = {}): RekapScopeO {
  const forest = buildForestO(p);
  const issues: string[] = [];
  let nodes: TreeNodeO[];
  if (rootId !== undefined && rootId !== null && rootId !== "" && rootId !== "root") {
    const tn = forest.byId.get(rootId);
    if (!tn) {
      if (!forest.multi && rootId === p.id) nodes = forest.order;
      else {
        issues.push(`Node rekap tidak ditemukan: ${rootId}`);
        nodes = [];
      }
    } else nodes = subtreeOrderO(tn);
  } else nodes = forest.order;
  if (opts.onlyActive) {
    nodes = nodes.filter((tn) => tn.node.id === forest.activeId || sheetOfNodeO(p, tn.node.id) === p);
    if (!nodes.length) issues.push("RAB aktif tidak memiliki node dalam cakupan ini — tidak ada sheet aktif yang dihitung.");
  }
  const out: RekapScopeO = {
    rootId: rootId && rootId !== "root" ? rootId : null,
    members: [], sheets: 0, tanpaSheet: 0,
    dasar: 0, ppn: 0, total: 0, bulat: 0,
    duplicates: [], issues,
  };
  const seen = new Map<Project, string>();
  for (const tn of nodes) {
    const proj = sheetOfNodeO(p, tn.node.id);
    if (!proj) {
      if (String(tn.node.kind) === "rab") out.tanpaSheet++;
      continue;
    }
    const kept = seen.get(proj);
    if (kept !== undefined) {
      out.duplicates.push({ nodeId: tn.node.id, keptNodeId: kept });
      out.issues.push(`Sheet ${tn.node.id} memakai objek proyek yang sama dengan ${kept} — dilewati agar tidak dihitung dua kali.`);
      continue;
    }
    seen.set(proj, tn.node.id);
    const sr = sheetRekapO(proj);
    out.members.push({
      nodeId: tn.node.id,
      name: tn.node.name || sr.name || "(tanpa nama)",
      kind: String(tn.node.kind),
      path: pathOfTreeNodeO(tn),
      projectId: proj.id,
      active: proj === p,
      status: sr.status,
      dasar: sr.summary.a,
      ppn: sr.summary.pajak,
      total: sr.summary.totalAkhir,
      bulat: sr.summary.bulat,
    });
    out.sheets++;
    out.dasar += sr.summary.a;
    out.ppn += sr.summary.pajak;
    out.total += sr.summary.totalAkhir;
    out.bulat += sr.summary.bulat;
  }
  return out;
}

export interface NodeInfoO {
  id: string;
  name: string;
  kind: string;
  depth: number;
  parentId: string | null;
  area: string;
}
/** Metadata node ringan (tanpa menghitung sheet) untuk pemilih cakupan/drilldown UI. */
export function nodeListRekapO(p: Project): NodeInfoO[] {
  const f = buildForestO(p);
  return f.order.map((n) => ({
    id: n.node.id,
    name: n.node.name || "(tanpa nama)",
    kind: f.multi ? String(n.node.kind) : "rab",
    depth: n.depth,
    parentId: n.parent ? n.parent.node.id : null,
    area: areaOfNodeO(p, n.node.id),
  }));
}

/** Masalah struktur pohon/sheet yang terdeteksi saat membaca (bukan validasi penuh O1). */
export function issuesRekapO(p: Project): string[] {
  const f = buildForestO(p);
  return [...f.issues];
}
