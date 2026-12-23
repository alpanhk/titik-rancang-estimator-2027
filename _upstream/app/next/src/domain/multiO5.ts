// Domain Multi-RAB O5: salin item/bab antar RAB, duplikasi sheet & seluruh gedung,
// template terhubung, penyesuaian dengan override, pratinjau & sinkronisasi propagasi.
//
// Murni (tanpa store/React): setiap fungsi menerima Project dan mengembalikan hasil baru;
// input tidak pernah dimutasi. Struktur multiRab didefinisikan struktural di sini agar modul
// tetap dapat dikompilasi sebelum domain/multiO.ts milik A1 tersedia; bentuknya mengikuti
// kontrak O1 (MultiRab/MultiNode). Saat multiO.ts tersedia, tipe ini kompatibel struktur.

import type { BbsRow, CommercialState, PriceTrace, Project, ScheduleState, WorkItem } from "./types";

// ---------- Tipe struktural kontrak O1 ----------

export type Mode5 = "bebas" | "terhubung" | "penyesuaian";
export type JenisNode5 = "lokasi" | "gedung" | "rab";

export interface MultiNode5 {
  id: string;
  parentId: string | null;
  kind: JenisNode5;
  name: string;
  area?: string;
  locked?: boolean;
  templateId?: string;
  mode?: Mode5;
  overrides?: string[];
}

export interface MultiRab5 {
  version: 1;
  activeId: string;
  nodes: MultiNode5[];
  sheets: Record<string, Project>;
}

/** Project dengan bidang multiRab opsional (ditaruh di types.ts oleh A1 pada integrasi). */
export interface MultiProject5 extends Project {
  multiRab?: MultiRab5;
}

export interface Sheet5 {
  node: MultiNode5;
  project: Project;
  active: boolean;
}

export type Hasil5 =
  | { ok: true; project: Project; pesan: string; peringatan: string[]; nodeBaru?: string; sheetBaru?: string[] }
  | { ok: false; alasan: string };

const sukses = (project: Project, pesan: string, peringatan: string[] = [], extra: { nodeBaru?: string; sheetBaru?: string[] } = {}): Hasil5 => ({
  ok: true,
  project,
  pesan,
  peringatan,
  ...extra,
});
const gagal = (alasan: string): Hasil5 => ({ ok: false, alasan });

// ---------- Utilitas kecil ----------

type IdMap = Map<string, string>;

const salinDalam = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

function dorongPeringatan(arr: string[], msg: string) {
  if (arr.length < 50) arr.push(msg);
  else if (arr.length === 50) arr.push("… peringatan lain dipotong");
}

function unik(id: string, taken: Set<string>): string {
  let out = id;
  let n = 2;
  while (taken.has(out)) out = `${id}-${n++}`;
  taken.add(out);
  return out;
}

function blokAkhir(items: WorkItem[], i: number): number {
  let j = i + 1;
  while (j < items.length && items[j].level > items[i].level) j++;
  return j;
}

const kunciItem = (i: WorkItem): string =>
  JSON.stringify([i.type, i.level, i.name, i.unit, i.ahsp, i.price, i.priceExpr, i.qty, i.qtyExpr, i.code, i.loc, i.cat, i.source, i.measure, i.el, i.vol]);

// ---------- Akses struktur multi ----------

export function multiOf5(p: Project): MultiRab5 | undefined {
  const m = (p as MultiProject5).multiRab;
  return m && m.version === 1 ? m : undefined;
}

export function stripMulti5(p: Project): Project {
  if (!("multiRab" in (p as MultiProject5))) return p;
  const { multiRab: _drop, ...rest } = p as MultiProject5;
  void _drop;
  return rest as Project;
}

export function node5(p: Project, id: string): MultiNode5 | undefined {
  return multiOf5(p)?.nodes.find((n) => n.id === id);
}

/** Node sintetis untuk RAB akar (root proyek implisit). */
export function akar5(p: Project): MultiNode5 {
  return { id: p.id, parentId: null, kind: "rab", name: p.info.name };
}

/** id sheet aktif: node id, p.id untuk proyek tunggal/akar implisit, null bila multi tanpa activeId sah. */
export function activeSheetId5(p: Project): string | null {
  const m = multiOf5(p);
  if (!m) return p.id;
  if (m.activeId && m.nodes.some((n) => n.id === m.activeId)) return m.activeId;
  return null;
}

/** Sheet (Project polos tanpa multiRab) untuk sebuah id RAB. */
export function sheetOf5(p: Project, id: string): Project | undefined {
  const m = multiOf5(p);
  if (!m) return id === p.id ? p : undefined;
  const aktif = activeSheetId5(p);
  if (id === aktif || (aktif === null && id === p.id)) return stripMulti5(p);
  return m.sheets[id];
}

export function urutanPohon5(nodes: MultiNode5[]): MultiNode5[] {
  const byParent = new Map<string | null, MultiNode5[]>();
  for (const n of nodes) {
    const arr = byParent.get(n.parentId) ?? [];
    arr.push(n);
    byParent.set(n.parentId, arr);
  }
  const out: MultiNode5[] = [];
  const seen = new Set<string>();
  const jalan = (parent: string | null) => {
    for (const n of byParent.get(parent) ?? []) {
      if (seen.has(n.id)) continue;
      seen.add(n.id);
      out.push(n);
      jalan(n.id);
    }
  };
  jalan(null);
  for (const n of nodes) {
    if (seen.has(n.id)) continue;
    seen.add(n.id);
    out.push(n);
    jalan(n.id);
  }
  return out;
}

function anak5(nodes: MultiNode5[], parentId: string | null): MultiNode5[] {
  return nodes.filter((n) => n.parentId === parentId);
}

/** Sub-pohon mulai dari rootId, urut kedalaman (pre-order) mengikuti urutan saudara. */
function subtree5(nodes: MultiNode5[], rootId: string): MultiNode5[] {
  const out: MultiNode5[] = [];
  const jalan = (id: string) => {
    const n = nodes.find((x) => x.id === id);
    if (!n || out.some((x) => x.id === id)) return;
    out.push(n);
    for (const c of anak5(nodes, id)) jalan(c.id);
  };
  jalan(rootId);
  return out;
}

function leluhur5(nodes: MultiNode5[], id: string): MultiNode5[] {
  const out: MultiNode5[] = [];
  const seen = new Set<string>([id]);
  let cur = nodes.find((n) => n.id === id)?.parentId ?? null;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const n = nodes.find((x) => x.id === cur);
    if (!n) break;
    out.push(n);
    cur = n.parentId;
  }
  return out;
}

export function areaOf5(p: Project, id: string): string {
  const m = multiOf5(p);
  if (!m) return "";
  const n = m.nodes.find((x) => x.id === id);
  if (!n) return "";
  if (n.area?.trim()) return n.area.trim();
  for (const a of leluhur5(m.nodes, id)) if (a.area?.trim()) return a.area.trim();
  return "";
}

export function lockedOf5(p: Project, id: string): boolean {
  const m = multiOf5(p);
  if (!m) return false;
  const n = m.nodes.find((x) => x.id === id);
  if (!n) return false;
  return !!n.locked || leluhur5(m.nodes, id).some((a) => !!a.locked);
}

export function listSheets5(p: Project): Sheet5[] {
  const m = multiOf5(p);
  if (!m) return [{ node: akar5(p), project: p, active: true }];
  const out: Sheet5[] = [];
  if (activeSheetId5(p) === null) out.push({ node: akar5(p), project: stripMulti5(p), active: true });
  for (const n of urutanPohon5(m.nodes)) {
    if (n.kind !== "rab") continue;
    const project = sheetOf5(p, n.id);
    if (project) out.push({ node: n, project, active: n.id === activeSheetId5(p) });
  }
  return out;
}

function tulisSheet5(p: Project, sheetId: string, next: Project): Project {
  const m = multiOf5(p);
  if (!m) return next;
  const aktif = activeSheetId5(p);
  if (sheetId === aktif || (aktif === null && sheetId === p.id)) {
    const bersih = stripMulti5(next);
    return { ...bersih, multiRab: m };
  }
  return { ...p, multiRab: { ...m, sheets: { ...m.sheets, [sheetId]: stripMulti5(next) } } };
}

function ubahNode5(p: Project, id: string, patch: Partial<MultiNode5>): Project {
  const m = multiOf5(p);
  if (!m) return p;
  const nodes = m.nodes.map((n) => {
    if (n.id !== id) return n;
    const next: MultiNode5 = { ...n, ...patch };
    for (const k of Object.keys(patch) as (keyof MultiNode5)[]) if (patch[k] === undefined) delete next[k];
    return next;
  });
  return { ...p, multiRab: { ...m, nodes } };
}

function semuaId5(p: Project): Set<string> {
  const out = new Set<string>();
  const tambahProject = (proj: Project) => {
    out.add(proj.id);
    for (const it of proj.items) {
      out.add(it.id);
      for (const v of it.vol ?? []) out.add(v.id);
    }
    for (const b of proj.bbs ?? []) out.add(b.id);
    for (const d of proj.schedule?.dependencies ?? []) out.add(d.id);
    for (const x of proj.commercial?.actualEntries ?? []) out.add(x.id);
    for (const x of proj.commercial?.opname ?? []) out.add(x.id);
    for (const x of proj.commercial?.terms ?? []) out.add(x.id);
    for (const x of proj.commercial?.payments ?? []) out.add(x.id);
  };
  tambahProject(stripMulti5(p));
  const m = multiOf5(p);
  if (m) {
    for (const n of m.nodes) out.add(n.id);
    for (const s of Object.values(m.sheets)) tambahProject(s);
  }
  return out;
}

/** Token id baru yang konsisten per operasi (M51, M52, …) dan tidak bentrok dengan apa pun. */
function token5(p: Project): string {
  const taken = semuaId5(p);
  const dipakai = new Set<number>();
  for (const id of taken) {
    const m = /^M5(\d+)(?:-|$)/.exec(id);
    if (m) dipakai.add(Number(m[1]));
  }
  let n = 1;
  while (dipakai.has(n)) n++;
  return `M5${n}`;
}

function auxIds5(p: Project): Set<string> {
  const out = new Set<string>();
  for (const b of p.bbs ?? []) out.add(b.id);
  for (const d of p.schedule?.dependencies ?? []) out.add(d.id);
  for (const x of p.commercial?.actualEntries ?? []) out.add(x.id);
  for (const x of p.commercial?.opname ?? []) out.add(x.id);
  for (const x of p.commercial?.terms ?? []) out.add(x.id);
  for (const x of p.commercial?.payments ?? []) out.add(x.id);
  return out;
}

// ---------- Ekstraksi relasi item (jadwal, progres, BBS, komersial, jejak harga) ----------

interface Refs5 {
  notes: Record<string, string>;
  sched: Record<string, { start: number; dur: number }>;
  prog: Record<string, number>;
  act: Record<string, number>;
  bbs?: BbsRow[];
  schedule?: ScheduleState;
  commercial?: CommercialState;
  priceTraces?: PriceTrace[];
  warnings: string[];
}

function petaRecord5<T>(rec: Record<string, T> | undefined, map: IdMap): Record<string, T> {
  const out: Record<string, T> = {};
  if (!rec) return out;
  for (const [k, v] of Object.entries(rec)) {
    const nk = map.get(k);
    if (nk !== undefined) out[nk] = v;
  }
  return out;
}

/**
 * Membangun relasi milik item yang disalin.
 * `segar` = operasi salin sebagian ke sheet lain: id objek relasi dibuat baru dan
 * baseline jadwal dilewati (bukan milik sebagian item). `takenAux` mencegah bentrok.
 */
function ekstrakRefs5(src: Project, map: IdMap, token: string, segar: boolean, takenAux: Set<string>, warn: string[]): Refs5 {
  const out: Refs5 = {
    notes: petaRecord5(src.notes, map),
    sched: petaRecord5(src.sched, map),
    prog: petaRecord5(src.prog, map),
    act: petaRecord5(src.act, map),
    warnings: warn,
  };

  // Rujukan yatim pada sumber dilaporkan, tidak disalin.
  const itemIds = new Set(src.items.map((i) => i.id));
  for (const [nama, rec] of [
    ["catatan", src.notes],
    ["jadwal", src.sched],
    ["progres", src.prog],
    ["aktual", src.act],
  ] as const) {
    const yatim = Object.keys(rec ?? {}).filter((k) => !itemIds.has(k));
    if (yatim.length) dorongPeringatan(warn, `${yatim.length} rujukan ${nama} yatim di sumber tidak disalin`);
  }

  if (src.bbs?.length) {
    const bbs: BbsRow[] = [];
    for (const b of src.bbs) {
      const itemId = map.get(b.itemId);
      if (!itemId) {
        dorongPeringatan(warn, `Baris BBS ${b.id} dilewati: item induk tidak ikut disalin`);
        continue;
      }
      const id = segar ? unik(`${token}-BBS-${bbs.length + 1}`, takenAux) : b.id;
      bbs.push({ ...b, id, itemId });
    }
    if (bbs.length) out.bbs = bbs;
  }

  if (src.schedule) {
    const s = src.schedule;
    const next: ScheduleState = {};
    if (s.calendar) next.calendar = { ...s.calendar, workdays: [...s.calendar.workdays], holidays: [...s.calendar.holidays] };
    if (s.crew) next.crew = petaRecord5(s.crew, map);
    if (s.dependencies?.length) {
      const deps: NonNullable<ScheduleState["dependencies"]> = [];
      for (const d of s.dependencies) {
        const from = map.get(d.from);
        const to = map.get(d.to);
        if (!from || !to) {
          dorongPeringatan(warn, `Dependensi ${d.id} dilewati: aktivitas sumber tidak ikut disalin`);
          continue;
        }
        const id = segar ? unik(`${token}-DEP-${deps.length + 1}`, takenAux) : d.id;
        deps.push({ ...d, id, from, to });
      }
      if (deps.length) next.dependencies = deps;
    }
    if (s.baseline) {
      if (segar) dorongPeringatan(warn, "Baseline jadwal tidak disalin pada salin sebagian");
      else next.baseline = { ...s.baseline, sched: petaRecord5(s.baseline.sched, map), prog: petaRecord5(s.baseline.prog, map) };
    }
    if (Object.keys(next).length) out.schedule = next;
  }

  if (src.commercial) {
    const c = src.commercial;
    const next: CommercialState = {};
    if (!segar) {
      if (c.retentionPct !== undefined) next.retentionPct = c.retentionPct;
      if (c.downPaymentPct !== undefined) next.downPaymentPct = c.downPaymentPct;
    }
    const mapEntri = <T extends { id: string; activityId: string }>(list: T[] | undefined, prefix: string): T[] | undefined => {
      if (!list) return undefined;
      const hasil: T[] = [];
      for (const x of list) {
        const activityId = map.get(x.activityId);
        if (!activityId) continue;
        const id = segar ? unik(`${token}-${prefix}-${hasil.length + 1}`, takenAux) : x.id;
        hasil.push({ ...x, id, activityId });
      }
      return hasil.length ? hasil : undefined;
    };
    const aktual = mapEntri(c.actualEntries, "AK");
    const opname = mapEntri(c.opname, "OP");
    if (aktual) next.actualEntries = aktual;
    if (opname) next.opname = opname;
    if (!segar) {
      if (c.terms) next.terms = c.terms.map((t) => ({ ...t, basis: t.basis ? petaRecord5(t.basis, map) : undefined }));
      if (c.payments) next.payments = c.payments.map((x) => ({ ...x }));
    } else if ((c.terms?.length ?? 0) || (c.payments?.length ?? 0)) {
      dorongPeringatan(warn, "Termin dan pembayaran (data kontrak proyek) tidak disalin");
    }
    if (Object.keys(next).length) out.commercial = next;
  }

  if (src.priceTraces?.length) {
    const traces: PriceTrace[] = [];
    for (const t of src.priceTraces) {
      const rowIds = t.rowIds.map((r) => map.get(r)).filter((x): x is string => !!x);
      if (t.rowIds.length && !rowIds.length) {
        dorongPeringatan(warn, `Jejak harga ${t.resourceId} dilewati: tidak ada baris terkait yang ikut`);
        continue;
      }
      traces.push({ ...t, rowIds });
    }
    if (traces.length) out.priceTraces = traces;
  }

  return out;
}

// ---------- Klon satu sheet penuh ----------

export interface OpsiCloneSheet5 {
  /** true = pertahankan id item (mode template agar override & sinkron dapat mencocokkan). */
  keepItemIds: boolean;
  token: string;
  /** Identitas kontainer proyek induk (kontrak O1 §2.5): id & info.name tiap sheet = root. */
  containerId: string;
  containerName: string;
}

export interface HasilCloneSheet5 {
  project: Project;
  map: IdMap;
  warnings: string[];
}

export function cloneSheet5(src: Project, opts: OpsiCloneSheet5): HasilCloneSheet5 {
  const bersih = stripMulti5(src);
  const warnings: string[] = [];
  const map: IdMap = new Map();
  const takenItem = new Set<string>();
  for (const it of bersih.items) {
    let nid = opts.keepItemIds ? it.id : `${opts.token}-${it.id}`;
    nid = unik(nid, takenItem);
    map.set(it.id, nid);
  }
  const items: WorkItem[] = bersih.items.map((it) => {
    const nid = map.get(it.id)!;
    const copy = salinDalam(it) as WorkItem;
    copy.id = nid;
    if (copy.vol) copy.vol = copy.vol.map((v, i) => ({ ...v, id: opts.keepItemIds ? v.id : `${nid}-v${i + 1}` }));
    return copy;
  });
  const refs = ekstrakRefs5(bersih, map, opts.token, false, new Set<string>(), warnings);
  // Setiap sheet tersimpan adalah nilai polos dengan identitas kontainer induk
  // (id & info.name = root). Judul tampilan sheet tetap berasal dari node.name.
  const project: Project = {
    ...bersih,
    id: opts.containerId,
    info: { ...bersih.info, name: opts.containerName },
    items,
    notes: refs.notes,
    sched: refs.sched,
    prog: refs.prog,
    act: refs.act,
    sample: false,
  };
  if (refs.bbs?.length) project.bbs = refs.bbs;
  else delete project.bbs;
  if (refs.schedule) project.schedule = refs.schedule;
  else delete project.schedule;
  if (refs.commercial) project.commercial = refs.commercial;
  else delete project.commercial;
  if (refs.priceTraces?.length) project.priceTraces = refs.priceTraces;
  else delete project.priceTraces;
  return { project, map, warnings };
}

// ---------- Salin item/bab antar RAB ----------

export interface PermintaanSalin5 {
  dari: string;
  ke: string;
  itemIds: string[];
  mode?: Mode5;
  /** Template tujuan untuk mode terhubung/penyesuaian; default node sheet sumber. */
  templateId?: string;
  /** Sisipkan setelah baris ini di RAB tujuan (bab/ item). Kosong = akhir. */
  insertAfterId?: string | null;
  /** Override tambahan (id item) yang dilindungi dari sinkron berikutnya. */
  overrides?: string[];
}

function blokTerpilih(items: WorkItem[], ids: string[]): { start: number; end: number }[] {
  const set = new Set(ids);
  const blocks: { start: number; end: number }[] = [];
  for (let i = 0; i < items.length; i++) {
    if (!set.has(items[i].id)) continue;
    const end = items[i].type === "group" ? blokAkhir(items, i) : i + 1;
    if (!blocks.some((b) => i >= b.start && i < b.end)) blocks.push({ start: i, end });
    i = end - 1;
  }
  return blocks;
}

export function salinItem5(p: Project, req: PermintaanSalin5): Hasil5 {
  const src = sheetOf5(p, req.dari);
  const dst = sheetOf5(p, req.ke);
  if (!src) return gagal(`RAB sumber "${req.dari}" tidak ditemukan`);
  if (!dst) return gagal(`RAB tujuan "${req.ke}" tidak ditemukan`);
  if (lockedOf5(p, req.ke)) return gagal(`RAB tujuan "${node5(p, req.ke)?.name ?? dst.info.name}" terkunci — buka kunci sebelum menyalin`);
  let mode: Mode5 = req.mode ?? "bebas";
  const warnings: string[] = [];
  if (req.dari === req.ke && mode !== "bebas") {
    mode = "bebas";
    dorongPeringatan(warnings, "Sumber dan tujuan sama: mode terhubung dinonaktifkan menjadi bebas");
  }
  const blocks = blokTerpilih(src.items, req.itemIds);
  if (!blocks.length) return gagal("Tidak ada item/bab yang dipilih");
  const dipilih = blocks.flatMap((b) => src.items.slice(b.start, b.end));

  let templateNode: MultiNode5 | undefined;
  if (mode !== "bebas") {
    const ns = node5(p, req.dari);
    const nt = node5(p, req.ke);
    if (!nt) return gagal("RAB tujuan bukan node multi-RAB — mode template tidak dapat dipakai");
    if (!ns) return gagal("RAB sumber belum memiliki node sheet — aktifkan multi-RAB terlebih dahulu");
    templateNode = ns;
    const templateId = req.templateId ?? ns.id;
    if (!node5(p, templateId)) return gagal(`Template "${templateId}" tidak ditemukan`);
    if (templateMencapai5(multiOf5(p)!.nodes, templateId, nt.id)) return gagal("Relasi template akan membentuk siklus");
  }

  const token = token5(p);
  const takenItem = new Set(dst.items.map((i) => i.id));
  const map: IdMap = new Map();
  if (mode !== "bebas") {
    const bentrok = dipilih.filter((i) => takenItem.has(i.id));
    if (bentrok.length) return gagal(`ID item "${bentrok[0].id}" sudah ada di RAB tujuan (${bentrok.length} bentrok) — pakai mode bebas`);
    for (const it of dipilih) map.set(it.id, it.id);
  } else {
    for (const it of dipilih) {
      let nid = `${token}-${it.id}`;
      nid = unik(nid, takenItem);
      map.set(it.id, nid);
    }
  }

  let at = dst.items.length;
  let delta = 0;
  const after = req.insertAfterId ? dst.items.findIndex((i) => i.id === req.insertAfterId) : -1;
  if (after >= 0) {
    const ref = dst.items[after];
    if (ref.type === "group") {
      at = blokAkhir(dst.items, after);
      delta = ref.level + 1 - dipilih[0].level;
    } else {
      at = after + 1;
      delta = ref.level - dipilih[0].level;
    }
  } else {
    const minLevel = Math.min(...dipilih.map((i) => i.level));
    delta = -minLevel;
  }
  if (dipilih.some((i) => i.level + delta < 0)) return gagal("Tingkat baris hasil salin tidak sah");

  const kodeTaken = new Set(dst.items.map((i) => i.code).filter((x): x is string => !!x));
  const disalin: WorkItem[] = dipilih.map((it) => {
    const nid = map.get(it.id)!;
    const copy = salinDalam(it) as WorkItem;
    copy.id = nid;
    copy.level = it.level + delta;
    if (copy.vol) copy.vol = copy.vol.map((v, i) => ({ ...v, id: mode === "bebas" ? `${nid}-v${i + 1}` : v.id }));
    if (copy.code) {
      const asli = copy.code;
      let kode = asli;
      let n = 2;
      while (kodeTaken.has(kode)) kode = `${asli}-${n++}`;
      if (kode !== asli) dorongPeringatan(warnings, `Kode "${asli}" bentrok di RAB tujuan → "${kode}"`);
      kodeTaken.add(kode);
      copy.code = kode;
    }
    return copy;
  });

  const takenAux = auxIds5(dst);
  const refs = ekstrakRefs5(src, map, token, true, takenAux, warnings);

  let next: Project = {
    ...dst,
    items: [...dst.items.slice(0, at), ...disalin, ...dst.items.slice(at)],
    notes: { ...dst.notes, ...refs.notes },
    sched: { ...dst.sched, ...refs.sched },
    prog: { ...dst.prog, ...refs.prog },
    act: { ...dst.act, ...refs.act },
  };
  if (refs.bbs?.length) next.bbs = [...(next.bbs ?? []), ...refs.bbs];
  if (refs.schedule) {
    const s: ScheduleState = { ...(next.schedule ?? {}) };
    if (refs.schedule.calendar && !s.calendar) s.calendar = refs.schedule.calendar;
    if (refs.schedule.crew) s.crew = { ...(s.crew ?? {}), ...refs.schedule.crew };
    if (refs.schedule.dependencies) s.dependencies = [...(s.dependencies ?? []), ...refs.schedule.dependencies];
    if (refs.schedule.baseline) {
      if (s.baseline) dorongPeringatan(warnings, "Baseline jadwal tujuan dipertahankan; baseline sumber tidak digabung");
      else s.baseline = refs.schedule.baseline;
    }
    next.schedule = s;
  }
  if (refs.commercial) {
    const c: CommercialState = { ...(next.commercial ?? {}) };
    if (refs.commercial.actualEntries) c.actualEntries = [...(c.actualEntries ?? []), ...refs.commercial.actualEntries];
    if (refs.commercial.opname) c.opname = [...(c.opname ?? []), ...refs.commercial.opname];
    next.commercial = c;
  }
  if (refs.priceTraces?.length) next.priceTraces = [...(next.priceTraces ?? []), ...refs.priceTraces];

  next = tulisSheet5(p, req.ke, next);
  if (mode !== "bebas" && templateNode) {
    const tn = node5(next, req.ke)!;
    const templateId = req.templateId ?? templateNode.id;
    const overrides = [...new Set([...(tn.overrides ?? []), ...(req.overrides ?? [])])];
    next = ubahNode5(next, req.ke, { mode, templateId, overrides });
  }
  return sukses(next, `Menyalin ${disalin.length} baris ke "${node5(p, req.ke)?.name ?? dst.info.name}" (mode ${mode})`, warnings);
}

// ---------- Duplikasi sheet ----------

export interface OpsiDuplikatSheet5 {
  mode?: Mode5;
  name?: string;
  templateId?: string;
}

export function duplikatSheet5(p: Project, nodeId: string, opts: OpsiDuplikatSheet5 = {}): Hasil5 {
  const m = multiOf5(p);
  if (!m) return gagal("Multi-RAB belum aktif");
  const n = m.nodes.find((x) => x.id === nodeId);
  if (!n) return gagal(`Node "${nodeId}" tidak ditemukan`);
  if (n.kind !== "rab") return gagal(`Node "${n.name}" bukan RAB`);
  if (n.parentId && lockedOf5(p, n.parentId)) return gagal(`Induk "${node5(p, n.parentId)?.name ?? n.parentId}" terkunci — buka kunci sebelum menambah sheet`);
  const src = sheetOf5(p, nodeId);
  if (!src) return gagal(`Isi sheet "${n.name}" tidak ditemukan`);

  const mode: Mode5 = opts.mode ?? n.mode ?? (n.templateId ? "terhubung" : "bebas");
  const token = token5(p);
  const newNodeId = unik(`${token}-N1`, semuaId5(p));
  const nama = opts.name?.trim() || `${n.name} (salinan)`;
  const keep = mode !== "bebas";
  const templateId = keep ? (opts.templateId ?? n.templateId ?? n.id) : undefined;
  if (templateId) {
    if (!m.nodes.some((x) => x.id === templateId)) return gagal(`Template "${templateId}" tidak ditemukan`);
  }

  const clone = cloneSheet5(src, { keepItemIds: keep, token, containerId: p.id, containerName: p.info.name });
  const node: MultiNode5 = {
    ...n,
    id: newNodeId,
    name: nama,
    locked: false,
    ...(keep ? { mode, templateId, overrides: [...(n.overrides ?? [])] } : { mode: undefined, templateId: undefined, overrides: undefined }),
  };
  const idx = m.nodes.findIndex((x) => x.id === nodeId);
  const nodes = [...m.nodes.slice(0, idx + 1), node, ...m.nodes.slice(idx + 1)];
  const next: Project = {
    ...p,
    multiRab: { ...m, nodes, sheets: { ...m.sheets, [newNodeId]: clone.project } },
  };
  return sukses(next, `Sheet "${nama}" dibuat (nonaktif) dengan ${clone.project.items.length} baris`, clone.warnings, { nodeBaru: newNodeId });
}

// ---------- Duplikasi seluruh gedung ----------

export interface OpsiDuplikatGedung5 {
  mode?: Mode5;
  name?: string;
  /** Kode wilayah empat digit untuk gedung salinan; anak tanpa area eksplisit mewarisi. */
  area?: string;
}

export function duplikatGedung5(p: Project, nodeId: string, opts: OpsiDuplikatGedung5 = {}): Hasil5 {
  const m = multiOf5(p);
  if (!m) return gagal("Multi-RAB belum aktif");
  const akar = m.nodes.find((x) => x.id === nodeId);
  if (!akar) return gagal(`Node "${nodeId}" tidak ditemukan`);
  if (akar.kind !== "gedung") return gagal(`Node "${akar.name}" bukan gedung`);
  if (akar.parentId && lockedOf5(p, akar.parentId)) return gagal(`Induk "${node5(p, akar.parentId)?.name ?? akar.parentId}" terkunci — buka kunci sebelum menduplikasi gedung`);
  if (opts.area !== undefined && opts.area !== "" && !/^\d{4}$/.test(opts.area.trim())) return gagal(`Kode wilayah "${opts.area}" harus empat digit`);

  const warnings: string[] = [];
  const token = token5(p);
  const taken = semuaId5(p);
  const subtree = subtree5(m.nodes, nodeId);
  const idMap = new Map<string, string>();
  subtree.forEach((n, i) => idMap.set(n.id, unik(`${token}-N${i + 1}`, taken)));

  const nodesBaru: MultiNode5[] = [];
  const sheetsBaru: Record<string, Project> = {};
  const sheetIds: string[] = [];
  for (const lama of subtree) {
    const nid = idMap.get(lama.id)!;
    const parentLama = lama.parentId && idMap.has(lama.parentId) ? idMap.get(lama.parentId)! : lama.id === nodeId ? akar.parentId : null;
    const mode: Mode5 = opts.mode ?? lama.mode ?? (lama.templateId ? "terhubung" : "bebas");
    let templateId = lama.templateId;
    if (templateId && idMap.has(templateId)) templateId = idMap.get(templateId);
    if (templateId && mode === "bebas") {
      dorongPeringatan(warnings, `Tautan template "${lama.name}" dilepas pada salinan bebas`);
      templateId = undefined;
    }
    if (templateId === nid) templateId = undefined;
    const area = lama.id === nodeId ? (opts.area?.trim() || lama.area) : opts.area?.trim() ? undefined : lama.area;
    const overrides = mode === "bebas" ? undefined : [...(lama.overrides ?? [])];
    const node: MultiNode5 = {
      ...lama,
      id: nid,
      parentId: parentLama,
      name: lama.id === nodeId ? opts.name?.trim() || `${lama.name} (salinan)` : lama.name,
      area,
      ...(templateId ? { templateId } : { templateId: undefined }),
      ...(lama.mode || mode !== "bebas" ? { mode } : { mode: undefined }),
      ...(overrides?.length ? { overrides } : { overrides: undefined }),
    };
    nodesBaru.push(node);
    if (lama.kind !== "rab") continue;
    const src = sheetOf5(p, lama.id);
    if (!src) {
      dorongPeringatan(warnings, `Sheet "${lama.name}" tidak ditemukan — node disalin tanpa isi`);
      continue;
    }
    const clone = cloneSheet5(src, { keepItemIds: mode !== "bebas", token, containerId: p.id, containerName: p.info.name });
    sheetsBaru[nid] = clone.project;
    sheetIds.push(nid);
    for (const w of clone.warnings) dorongPeringatan(warnings, w);
  }

  const idx = m.nodes.findIndex((x) => x.id === nodeId);
  const nodes = [...m.nodes.slice(0, idx + 1), ...nodesBaru, ...m.nodes.slice(idx + 1)];
  const next: Project = {
    ...p,
    multiRab: { ...m, nodes, sheets: { ...m.sheets, ...sheetsBaru } },
  };
  return sukses(next, `Gedung "${akar.name}" diduplikasi: ${nodesBaru.length} node, ${sheetIds.length} sheet`, warnings, {
    nodeBaru: idMap.get(nodeId)!,
    sheetBaru: sheetIds,
  });
}

// ---------- Template: pratinjau & sinkronisasi ----------

function templateMencapai5(nodes: MultiNode5[], dari: string, tujuan: string): boolean {
  let cur: string | undefined = dari;
  const seen = new Set<string>();
  while (cur) {
    if (cur === tujuan) return true;
    if (seen.has(cur)) return false;
    seen.add(cur);
    cur = nodes.find((n) => n.id === cur)?.templateId;
  }
  return false;
}

export interface RinciPropagasi5 {
  id: string;
  nama: string;
  status: "ubah" | "tambah" | "override" | "usang";
}

export interface BarisPropagasi5 {
  targetId: string;
  targetName: string;
  area: string;
  status: "siap" | "terkunci" | "siklus" | "tanpa-sheet";
  diperbarui: number;
  ditambah: number;
  dilewatiOverride: number;
  usang: number;
  rinci: RinciPropagasi5[];
  rincianTerpotong: boolean;
}

export type Pratinjau5 =
  | {
      ok: true;
      templateId: string;
      templateNama: string;
      baris: BarisPropagasi5[];
      total: { diperbarui: number; ditambah: number; dilewatiOverride: number; usang: number };
    }
  | { ok: false; alasan: string };

export function pratinjauPropagasi5(p: Project, templateId: string): Pratinjau5 {
  const m = multiOf5(p);
  if (!m) return { ok: false, alasan: "Multi-RAB belum aktif" };
  const tpl = sheetOf5(p, templateId);
  const nodeTpl = m.nodes.find((n) => n.id === templateId);
  if (!tpl || !nodeTpl) return { ok: false, alasan: `Template "${templateId}" tidak ditemukan` };
  const baris: BarisPropagasi5[] = [];
  const total = { diperbarui: 0, ditambah: 0, dilewatiOverride: 0, usang: 0 };
  for (const n of urutanPohon5(m.nodes)) {
    if (n.templateId !== templateId) continue;
    const row: BarisPropagasi5 = {
      targetId: n.id,
      targetName: n.name,
      area: areaOf5(p, n.id),
      status: "siap",
      diperbarui: 0,
      ditambah: 0,
      dilewatiOverride: 0,
      usang: 0,
      rinci: [],
      rincianTerpotong: false,
    };
    if (templateMencapai5(m.nodes, templateId, n.id)) {
      row.status = "siklus";
      baris.push(row);
      continue;
    }
    if (lockedOf5(p, n.id)) {
      row.status = "terkunci";
      baris.push(row);
      continue;
    }
    const sheet = sheetOf5(p, n.id);
    if (!sheet) {
      row.status = "tanpa-sheet";
      baris.push(row);
      continue;
    }
    const tMap = new Map(tpl.items.map((i) => [i.id, i]));
    const sMap = new Map(sheet.items.map((i) => [i.id, i]));
    const ov = new Set(n.overrides ?? []);
    const catat = (id: string, nama: string, status: RinciPropagasi5["status"]) => {
      if (row.rinci.length < 100) row.rinci.push({ id, nama, status });
      else row.rincianTerpotong = true;
    };
    for (const [id, ti] of tMap) {
      const si = sMap.get(id);
      if (ov.has(id)) {
        if (si) {
          row.dilewatiOverride++;
          catat(id, si.name, "override");
        }
        continue;
      }
      if (!si) {
        row.ditambah++;
        catat(id, ti.name, "tambah");
      } else if (kunciItem(ti) !== kunciItem(si)) {
        row.diperbarui++;
        catat(id, ti.name, "ubah");
      }
    }
    for (const si of sheet.items) {
      if (tMap.has(si.id)) continue;
      row.usang++;
      catat(si.id, si.name, "usang");
    }
    total.diperbarui += row.diperbarui;
    total.ditambah += row.ditambah;
    total.dilewatiOverride += row.dilewatiOverride;
    total.usang += row.usang;
    baris.push(row);
  }
  return { ok: true, templateId, templateNama: nodeTpl.name, baris, total };
}

export interface OpsiSinkron5 {
  targetIds?: string[];
  /** Override baru per target (id item) yang dipertahankan sebelum sinkron. */
  overrideBaru?: Record<string, string[]>;
}

export function sinkronTemplate5(p: Project, templateId: string, opts: OpsiSinkron5 = {}): Hasil5 {
  const m = multiOf5(p);
  if (!m) return gagal("Multi-RAB belum aktif");
  const tpl = sheetOf5(p, templateId);
  if (!tpl) return gagal(`Template "${templateId}" tidak ditemukan`);
  const targets = urutanPohon5(m.nodes).filter((n) => n.templateId === templateId && (!opts.targetIds || opts.targetIds.includes(n.id)));
  if (!targets.length) return gagal("Tidak ada RAB yang tertaut ke template ini");
  const warnings: string[] = [];
  let next = p;
  let diubah = 0;
  let ditambah = 0;
  let overrideDilindungi = 0;
  for (const target of targets) {
    if (templateMencapai5(m.nodes, templateId, target.id)) {
      dorongPeringatan(warnings, `"${target.name}" dilewati: relasi template membentuk siklus`);
      continue;
    }
    if (lockedOf5(next, target.id)) {
      dorongPeringatan(warnings, `"${target.name}" dilewati: terkunci`);
      continue;
    }
    const node = node5(next, target.id)!;
    const sheet = sheetOf5(next, target.id);
    if (!sheet) {
      dorongPeringatan(warnings, `"${target.name}" dilewati: isi sheet tidak ditemukan`);
      continue;
    }
    const overrideBaru = [...new Set([...(node.overrides ?? []), ...(opts.overrideBaru?.[target.id] ?? [])])];
    const ov = new Set(overrideBaru);
    const tMap = new Map(tpl.items.map((i) => [i.id, i]));
    const sMap = new Map(sheet.items.map((i) => [i.id, i]));
    let items: WorkItem[] = sheet.items.map((si) => {
      if (ov.has(si.id)) return si;
      const ti = tMap.get(si.id);
      if (!ti) return si;
      if (kunciItem(ti) === kunciItem(si)) return si;
      diubah++;
      const copy = salinDalam(ti) as WorkItem;
      copy.id = si.id;
      return copy;
    });
    const hadir = new Set(items.map((i) => i.id));
    const tplItems = tpl.items;
    for (let i = 0; i < tplItems.length; i++) {
      const ti = tplItems[i];
      if (hadir.has(ti.id) || ov.has(ti.id)) continue;
      // Sisipkan setelah ujung blok item template terdekat yang sudah hadir.
      let at = items.length;
      for (let j = i - 1; j >= 0; j--) {
        const idx = items.findIndex((x) => x.id === tplItems[j].id);
        if (idx >= 0) {
          at = tplItems[j].type === "group" ? blokAkhir(items, idx) : idx + 1;
          break;
        }
      }
      const copy = salinDalam(ti) as WorkItem;
      items = [...items.slice(0, at), copy, ...items.slice(at)];
      hadir.add(copy.id);
      ditambah++;
    }
    for (const id of ov) {
      if (!sMap.has(id)) {
        dorongPeringatan(warnings, `Override "${id}" pada "${target.name}" menunjuk item yang tidak ada`);
      }
    }
    overrideDilindungi += [...ov].filter((id) => sMap.has(id)).length;
    const nextSheet: Project = { ...sheet, items };
    next = tulisSheet5(next, target.id, nextSheet);
    if (opts.overrideBaru?.[target.id]?.length || overrideBaru.length !== (node.overrides?.length ?? 0)) {
      next = ubahNode5(next, target.id, { overrides: overrideBaru.length ? overrideBaru : undefined });
    }
  }
  return sukses(
    next,
    `Sinkron template "${m.nodes.find((n) => n.id === templateId)?.name ?? templateId}": ${diubah} diperbarui, ${ditambah} ditambah, ${overrideDilindungi} override dilindungi`,
    warnings,
  );
}

// ---------- Ubah override ----------

export function ubahOverride5(p: Project, nodeId: string, itemIds: string[], aksi: "tambah" | "lepas" | "ganti"): Hasil5 {
  const m = multiOf5(p);
  if (!m) return gagal("Multi-RAB belum aktif");
  const n = m.nodes.find((x) => x.id === nodeId);
  if (!n) return gagal(`Node "${nodeId}" tidak ditemukan`);
  if (lockedOf5(p, nodeId)) return gagal(`Node "${n.name}" terkunci`);
  const sheet = sheetOf5(p, nodeId);
  const ada = new Set(sheet?.items.map((i) => i.id) ?? []);
  const lama = new Set(n.overrides ?? []);
  if (aksi === "ganti") {
    const asing = itemIds.filter((id) => !ada.has(id));
    if (asing.length) return gagal(`Override "${asing[0]}" tidak ada di sheet`);
    const next = [...new Set(itemIds)];
    return sukses(ubahNode5(p, nodeId, { overrides: next.length ? next : undefined }), `${next.length} override disimpan`, []);
  }
  const asing = aksi === "tambah" ? itemIds.filter((id) => !ada.has(id)) : [];
  if (asing.length) return gagal(`Override "${asing[0]}" tidak ada di sheet`);
  for (const id of itemIds) {
    if (aksi === "tambah") lama.add(id);
    else lama.delete(id);
  }
  const next = [...lama];
  return sukses(ubahNode5(p, nodeId, { overrides: next.length ? next : undefined }), `${next.length} override tersimpan`, []);
}

// ---------- Validasi ----------

export function validate5(p: Project): string[] {
  const err: string[] = [];
  const m = multiOf5(p);
  if (!m) return err;
  const ids = new Set<string>();
  for (const n of m.nodes) {
    if (!n.id) err.push("Node tanpa id");
    else if (ids.has(n.id)) err.push(`Node id ganda: ${n.id}`);
    ids.add(n.id);
  }
  for (const n of m.nodes) {
    if (n.parentId && !ids.has(n.parentId)) err.push(`Node ${n.id}: induk "${n.parentId}" tidak ada`);
    if (n.parentId === n.id) err.push(`Node ${n.id}: induk menunjuk dirinya sendiri`);
    const jalur = new Set<string>([n.id]);
    let cur = n.parentId;
    while (cur) {
      if (jalur.has(cur)) {
        err.push(`Node ${n.id}: siklus induk`);
        break;
      }
      jalur.add(cur);
      cur = m.nodes.find((x) => x.id === cur)?.parentId ?? null;
    }
    if (n.kind !== "lokasi" && n.kind !== "gedung" && n.kind !== "rab") err.push(`Node ${n.id}: jenis tidak dikenal`);
    if (n.area !== undefined && n.area !== "" && !/^\d{4}$/.test(n.area)) err.push(`Node ${n.id}: kode wilayah "${n.area}" bukan empat digit`);
    if (!n.name.trim()) err.push(`Node ${n.id}: nama kosong`);
    if (n.templateId) {
      if (!ids.has(n.templateId)) err.push(`Node ${n.id}: template "${n.templateId}" tidak ada (rujukan yatim)`);
      else if (templateMencapai5(m.nodes, n.templateId, n.id)) err.push(`Node ${n.id}: relasi template membentuk siklus`);
    }
    if (n.mode && !n.templateId) err.push(`Node ${n.id}: mode "${n.mode}" tanpa template`);
  }
  if (m.activeId && !ids.has(m.activeId)) err.push(`Sheet aktif "${m.activeId}" tidak ada di pohon`);
  const aktif = m.activeId && ids.has(m.activeId) ? m.activeId : null;
  for (const n of m.nodes) {
    if (n.kind !== "rab") continue;
    if (n.id === aktif) {
      if (m.sheets[n.id]) err.push(`Sheet aktif ${n.id} juga tersimpan di sheets (kembar)`);
    } else if (!m.sheets[n.id]) err.push(`Sheet RAB ${n.id} tidak memiliki isi di sheets`);
  }
  for (const k of Object.keys(m.sheets)) {
    const n = m.nodes.find((x) => x.id === k);
    if (!n) err.push(`sheets: kunci "${k}" tidak punya node`);
    else if (n.kind !== "rab") err.push(`sheets: kunci "${k}" bukan node RAB`);
    if (k === aktif) err.push(`sheets: sheet aktif "${k}" tidak boleh disimpan ganda`);
  }

  const periksaSheet = (proj: Project, label: string) => {
    if ("multiRab" in (proj as MultiProject5)) err.push(`${label}: berisi multiRab (rujukan siklik)`);
    const itemIds = new Set<string>();
    for (const it of proj.items) {
      if (itemIds.has(it.id)) err.push(`${label}: item id ganda "${it.id}"`);
      itemIds.add(it.id);
      const volIds = new Set<string>();
      for (const v of it.vol ?? []) {
        if (volIds.has(v.id)) err.push(`${label}: volume id ganda "${v.id}" pada item ${it.id}`);
        volIds.add(v.id);
      }
    }
    for (const [nama, rec] of [
      ["catatan", proj.notes],
      ["jadwal", proj.sched],
      ["progres", proj.prog],
      ["aktual", proj.act],
    ] as const)
      for (const k of Object.keys(rec ?? {})) if (!itemIds.has(k)) err.push(`${label}: rujukan ${nama} yatim "${k}"`);
    for (const b of proj.bbs ?? []) if (!itemIds.has(b.itemId)) err.push(`${label}: BBS ${b.id} menunjuk item yatim "${b.itemId}"`);
    for (const d of proj.schedule?.dependencies ?? []) {
      if (!itemIds.has(d.from)) err.push(`${label}: dependensi ${d.id} dari aktivitas yatim "${d.from}"`);
      if (!itemIds.has(d.to)) err.push(`${label}: dependensi ${d.id} ke aktivitas yatim "${d.to}"`);
    }
    for (const x of proj.commercial?.actualEntries ?? []) if (!itemIds.has(x.activityId)) err.push(`${label}: aktual ${x.id} menunjuk aktivitas yatim`);
    for (const x of proj.commercial?.opname ?? []) if (!itemIds.has(x.activityId)) err.push(`${label}: opname ${x.id} menunjuk aktivitas yatim`);
  };
  periksaSheet(stripMulti5(p), "sheet aktif");
  for (const [k, s] of Object.entries(m.sheets)) periksaSheet(s, `sheet ${k}`);

  for (const n of m.nodes) {
    if (!n.overrides?.length) continue;
    const sheet = sheetOf5(p, n.id);
    if (!sheet) continue;
    const ada = new Set(sheet.items.map((i) => i.id));
    for (const id of n.overrides) if (!ada.has(id)) err.push(`Node ${n.id}: override "${id}" menunjuk item yang tidak ada`);
  }
  return err;
}

/** Ringkasan jumlah sheet/area untuk UI (murni). */
export function ringkasSheet5(p: Project): { total: number; area: string[]; terkunci: number } {
  const sheets = listSheets5(p);
  const area = [...new Set(sheets.map((s) => areaOf5(p, s.node.id)).filter(Boolean))].sort();
  return { total: sheets.length, area, terkunci: sheets.filter((s) => lockedOf5(p, s.node.id)).length };
}

export { anak5 as childrenOf5, leluhur5 as ancestorsOf5 };
