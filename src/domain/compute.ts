// BUSINESS LOGIC ADAPTER (simulasi). Antarmuka fungsi ini adalah titik sambung ke mesin produksi (Rust R17) nantinya.
// Aturan yang diikuti: ID stabil (B01), volume = rincian atau input langsung (B02), harga langsung bila tanpa analisa (B04),
// komponen = koefisien × harga dasar (B05), subtotal kelompok = agregat anak (B09), pajak di rekap (B10).
import { AHSP_LIST, AHSP_MAP, RESOURCES, RES_MAP, priceBook } from "@/data/master";
import type { Ahsp, Project, Resource, SnapshotProyek, WorkItem, OpnameEntry, ActualEntry } from "./types";
import { volSum } from "./volume";
// A12: volume RAB mengikuti aturan keluaran tunggal P1. Bila tabel aktif punya kolom
// keluaran, sel dinilai mesin rumus A3 dan rincian lama/qty diabaikan (anti hitung ganda).
// Modul jembatan murni dipakai agar compute tidak mengimpor volumeP2 (yang memuat state).
import { itemVolumeA12 } from "./volumeA12";

export interface AhspLine {
  r: Resource;
  coef: number;
  amount: number;
  /** Harga efektif yang dipakai (setelah penyesuaian proyek). */
  effPrice: number;
  overridden: boolean;
}
export interface AhspCalc {
  a: Ahsp;
  lines: AhspLine[];
  upah: number;
  bahan: number;
  alat: number;
  direct: number;
  ohp: number;
  total: number;
  /** ID komponen yang tidak ditemukan di master/proyek (tahap 1: tidak lagi dilewati diam-diam). */
  missing: string[];
  /** ID komponen dengan koefisien tidak sah (negatif atau bukan angka). */
  badCoef: string[];
  /** ID komponen berkoefisien > 0 tetapi harga efektif tidak positif (nol/negatif/bukan angka). */
  badPrice: string[];
  /** AHSP tidak memiliki komponen sama sekali. */
  empty: boolean;
  /** Ada komponen tetapi semua koefisien tepat 0. */
  allZeroCoef: boolean;
}

const ahspCache = new Map<string, AhspCalc | null>();
export const projectAhsp = (p?: Project | null) => [...AHSP_LIST, ...(p?.customAhsp ?? [])];
export const projectResources = (p?: Project | null) => [...RESOURCES, ...(p?.customResources ?? [])];
export const ahspByCode = (p: Project | null | undefined, code: string) => p?.customAhsp?.find((a) => a.code === code) ?? AHSP_MAP.get(code);
/** Harga beku snapshot proyek (L41/L95) untuk satu sumber daya; undefined bila proyek belum dipin / sumber daya tak terpin. */
export function snapshotPriceOf(p: Project | null | undefined, resourceId: string): number | undefined {
  return p?.snapshotProyek?.hargaEfektif.find((e) => e.resourceId === resourceId)?.hargaEfektif;
}
/**
 * Urutan harga efektif jalur legacy: override proyek (priceOv) > snapshotProyek.hargaEfektif >
 * harga master hidup × faktorSaatPin (proyek terpin) / × faktor buku harga terkini (proyek tak terpin).
 * Snapshot ditegakkan di sini agar pembaruan master tidak mengubah RAB lama yang sudah dipin (L41).
 */
const effPrice = (r: Resource, ov: Record<string, number> | undefined, factor: number, snap: Map<string, number>, pinFactor?: number) => {
  if (ov && ov[r.id] !== undefined) return ov[r.id];
  const frozen = snap.get(r.id);
  if (frozen !== undefined) return frozen;
  return r.price * (pinFactor ?? factor);
};

export function effPriceOfResource(p: Project | null | undefined, r: Resource): number {
  const factor = priceBook(p?.info.priceBookId).factor;
  const pinFactor = p?.snapshotProyek?.faktorSaatPin;
  const snap = new Map<string, number>((p?.snapshotProyek?.hargaEfektif ?? []).map((e) => [e.resourceId, e.hargaEfektif]));
  return effPrice(r, p?.priceOv, factor, snap, pinFactor);
}

/**
 * Bekukan snapshotProyek dari harga efektif proyek SAAT INI (master hidup × faktor buku harga,
 * dengan override priceOv ikut dibekukan sebagai hargaEfektif — hargaDasarSaatPin tetap harga dasar master).
 * Hash snapshot adalah tanggung jawab pemanggil (SHA-256 atas serialisasi kanonis; L41) — fungsi ini
 * tidak menghitung hash palsu. Mengembalikan proyek BARU; proyek asal tidak berubah.
 */
export function freezeProjectSnapshot(
  p: Project,
  meta: { datasetId: string; versiDatasetDipin: string; schemaVersion: string; dikunciPada: string; hashSnapshot: string; statusVerifikasiSaatPin?: string },
): Project {
  const book = priceBook(p.info.priceBookId);
  const factor = book.factor;
  const seen = new Set<string>();
  const hargaEfektif = projectResources(p).flatMap((r) => {
    if (seen.has(r.id)) return [];
    seen.add(r.id);
    return [{
      resourceId: r.id,
      datasetId: meta.datasetId,
      versiDataset: meta.versiDatasetDipin,
      satuan: r.unit,
      hargaDasarSaatPin: r.price,
      faktorSaatPin: factor,
      hargaEfektif: p.priceOv && p.priceOv[r.id] !== undefined ? p.priceOv[r.id] : r.price * factor,
      statusVerifikasiSaatPin: meta.statusVerifikasiSaatPin ?? "belum-diverifikasi",
    }];
  });
  const snapshotProyek: SnapshotProyek = {
    datasetId: meta.datasetId,
    versiDatasetDipin: meta.versiDatasetDipin,
    priceBookId: book.id,
    faktorSaatPin: factor,
    schemaVersion: meta.schemaVersion,
    hargaEfektif,
    dikunciPada: meta.dikunciPada,
    hashSnapshot: meta.hashSnapshot,
  };
  return { ...p, snapshotProyek };
}
/** Database proyek tidak pernah menulis balik ke master: buku harga + override + custom digabung saat hitung. */
export function ahspCalc(code: string | undefined, pctOhp: number, priceOv?: Record<string, number>, project?: Project | null): AhspCalc | null {
  if (!code) return null;
  const factor = priceBook(project?.info.priceBookId).factor;
  // Pin snapshot (L95): harga beku ikut terpisah di kunci cache — proyek tak terpin dan
  // proyek terpin dengan isi pin sama tidak boleh saling menelan hasil hitung.
  const pinFactor = project?.snapshotProyek?.faktorSaatPin;
  const snap = new Map<string, number>((project?.snapshotProyek?.hargaEfektif ?? []).map((e) => [e.resourceId, e.hargaEfektif]));
  const snapKey = `${pinFactor ?? ""}|${JSON.stringify([...snap.entries()].sort((a, b) => a[0].localeCompare(b[0])))}`;
  const key = `${code}|${pctOhp}|${factor}|${JSON.stringify(priceOv ?? {})}|${JSON.stringify(project?.customAhsp ?? [])}|${JSON.stringify(project?.customResources ?? [])}|snap:${snapKey}`;
  if (ahspCache.has(key)) return ahspCache.get(key) ?? null;
  const a = ahspByCode(project, code);
  let res: AhspCalc | null = null;
  if (a) {
    const missing: string[] = [];
    const badCoef: string[] = [];
    const badPrice: string[] = [];
    const lines: AhspLine[] = a.comps.flatMap(([id, coef]) => {
      if (!(coef >= 0)) badCoef.push(id);
      const r = project?.customResources?.find((x) => x.id === id) ?? RES_MAP.get(id);
      if (!r) {
        missing.push(id);
        return [];
      }
      const pr = effPrice(r, priceOv, factor, snap, pinFactor);
      if (coef > 0 && !(pr > 0)) badPrice.push(id);
      const byOv = !!priceOv && priceOv[id] !== undefined && priceOv[id] !== r.price;
      const frozen = snap.get(id);
      const bySnap = frozen !== undefined && !(priceOv && priceOv[id] !== undefined) && frozen !== r.price * factor;
      return [{ r, coef, amount: coef * pr, effPrice: pr, overridden: byOv || bySnap }];
    });
    const sum = (k: Resource["kind"]) => lines.filter((l) => l.r.kind === k).reduce((s, l) => s + l.amount, 0);
    const upah = sum("upah");
    const bahan = sum("bahan");
    const alat = sum("alat");
    const direct = upah + bahan + alat;
    const ohp = (direct * pctOhp) / 100;
    res = {
      a, lines, upah, bahan, alat, direct, ohp, total: direct + ohp,
      missing, badCoef, badPrice,
      empty: a.comps.length === 0,
      allZeroCoef: a.comps.length > 0 && a.comps.every(([, k]) => k === 0),
    };
  }
  ahspCache.set(key, res);
  return res;
}

export const ohpPct = (p: Project) => (p.info.overhead || 0) + (p.info.profit || 0);
/**
 * Volume neto satu pekerjaan (A12): keluaran tabel aktif P1 dinilai mesin A3 bila ada;
 * selain itu perilaku lama (rincian lama `volSum`, lalu qty langsung).
 * Kosong ≠ nol di dalam tabel: baris tanpa nilai tidak pernah dihitung 0.
 */
export const itemVolume = (it: WorkItem, p?: Project, sheetId?: string): number => itemVolumeA12(it, volSum, p, sheetId);

export interface Issue {
  id: string;
  sev: "error" | "warn" | "info";
  msg: string;
}
export interface Row {
  id: string;
  idx: number;
  level: number;
  type: "group" | "item";
  no: string;
  path: string;
  name: string;
  unit: string;
  ahsp: string;
  volume: number;
  price: number;
  direct: number;
  total: number;
  totalDirect: number;
  parent: string | null;
  hasKids: boolean;
  nItems: number;
  src: "rinci" | "bim" | "langsung" | "";
  issues: Issue[];
  item: WorkItem;
}
export interface Computed {
  rows: Row[];
  byId: Map<string, Row>;
  total: number;
  totalDirect: number;
  nItems: number;
  issues: Issue[];
}

const ROMAN: [number, string][] = [
  [1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"],
];
export function roman(n: number) {
  let s = "";
  for (const [v, r] of ROMAN) while (n >= v) { s += r; n -= v; }
  return s;
}

const memo = new WeakMap<Project, Computed>();
export function compute(p: Project): Computed {
  const hit = memo.get(p);
  if (hit) return hit;
  const pc = ohpPct(p);
  const rows: Row[] = [];
  const byId = new Map<string, Row>();
  const stack: Row[] = [];
  const counters = new Map<string, { g: number; i: number }>();
  const issues: Issue[] = [];
  let total = 0;
  let totalDirect = 0;
  let nItems = 0;
  p.items.forEach((it, idx) => {
    while (stack.length && stack[stack.length - 1].level >= it.level) stack.pop();
    const parent = stack[stack.length - 1] ?? null;
    const ck = parent?.id ?? "";
    const c = counters.get(ck) ?? { g: 0, i: 0 };
    counters.set(ck, c);
    const row: Row = {
      id: it.id, idx, level: it.level, type: it.type, no: "", path: "", name: it.name, unit: it.unit ?? "", ahsp: it.ahsp ?? "",
      volume: 0, price: 0, direct: 0, total: 0, totalDirect: 0, parent: parent?.id ?? null, hasKids: false, nItems: 0, src: "", issues: [], item: it,
    };
    if (it.type === "group") {
      c.g++;
      row.no = parent ? `${parent.no}.${c.g}` : roman(c.g);
      row.path = row.no;
    } else {
      c.i++;
      row.no = String(c.i);
      row.path = parent ? `${parent.no}·${c.i}` : String(c.i);
      const calc = ahspCalc(it.ahsp, pc, p.priceOv, p);
      row.volume = itemVolume(it, p);
      row.src = it.vol && it.vol.length ? (it.vol.some((r) => r.src === "bim") ? "bim" : "rinci") : "langsung";
      if (calc) {
        row.price = calc.total;
        row.direct = calc.direct;
      } else {
        row.price = it.price ?? 0;
        row.direct = row.price / (1 + pc / 100);
      }
      row.total = row.volume * row.price;
      row.totalDirect = row.volume * row.direct;
      const add = (sev: Issue["sev"], msg: string) => row.issues.push({ id: it.id, sev, msg });
      if (!it.name.trim()) add("warn", "Uraian pekerjaan belum diisi");
      if (it.ahsp && !calc) add("error", `Kode AHSP ${it.ahsp} tidak ada di database`);
      if (!it.ahsp && !(row.price > 0)) add("error", "Harga satuan belum ada — pilih AHSP atau isi harga langsung");
      if (calc) {
        if (calc.empty) add("error", `AHSP ${calc.a.code} belum memiliki komponen — harga satuan menjadi Rp0`);
        if (calc.missing.length) add("error", `Komponen AHSP hilang: ${calc.missing.join(", ")}`);
        if (calc.badCoef.length) add("error", `Koefisien komponen tidak sah: ${calc.badCoef.join(", ")}`);
        if (calc.allZeroCoef) add("error", `Semua koefisien AHSP nol: ${calc.a.comps.map((x) => x[0]).join(", ")}`);
        if (calc.badPrice.length) add("error", `Harga efektif komponen tidak positif: ${calc.badPrice.join(", ")}`);
        if (!calc.empty && !calc.missing.length && !calc.badCoef.length && !calc.allZeroCoef && !calc.badPrice.length && !(calc.total > 0)) {
          add("error", `Harga satuan AHSP ${calc.a.code} tidak positif`);
        }
      }
      if (it.qtyError && !it.vol?.length) add("error", `Rumus volume ${it.qtyExpr ?? ""} galat: ${it.qtyError} — nilai sah terakhir dipertahankan`);
      if (!isFinite(row.volume) || row.volume < 0) add("error", "Volume negatif atau tidak sah");
      else if (!(row.volume > 0)) add("warn", "Volume nol atau negatif");
      if (!row.unit) add("warn", "Satuan belum diisi");
      else if (calc && calc.a.unit !== row.unit) add("warn", `Satuan pekerjaan (${row.unit}) berbeda dengan AHSP (${calc.a.unit})`);
      total += row.total;
      totalDirect += row.totalDirect;
      nItems++;
      for (const g of stack) {
        g.total += row.total;
        g.totalDirect += row.totalDirect;
        g.nItems++;
      }
    }
    if (parent) parent.hasKids = true;
    rows.push(row);
    byId.set(row.id, row);
    if (it.type === "group") stack.push(row);
  });
  rows.forEach((r) => {
    if (r.type === "group" && !r.hasKids) r.issues.push({ id: r.id, sev: "info", msg: "Kelompok belum berisi pekerjaan" });
    issues.push(...r.issues);
  });
  const res: Computed = { rows, byId, total, totalDirect, nItems, issues };
  memo.set(p, res);
  return res;
}

export function ancestors(c: Computed, id: string): Row[] {
  const out: Row[] = [];
  let r = c.byId.get(id);
  while (r && r.parent) {
    r = c.byId.get(r.parent);
    if (r) out.unshift(r);
  }
  return out;
}

// ---- Jadwal & pengendalian (simulasi sederhana, linear) ----
export interface Act {
  id: string;
  row: Row;
  start: number;
  end: number;
  prog: number;
  plan: number;
  actual: number;
  summary: boolean;
  /** Sumber progres terpadu pada minggu laporan (register opname atau fallback lama). */
  progSource: "opname" | "legacy" | "none";
  /** Minggu entri opname terpilih; null bila dari fallback lama. */
  progWeek: number | null;
}
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
export const clampPct = (x: number) => (typeof x === "number" && isFinite(x) ? Math.max(0, Math.min(100, x)) : 0);

/** Minggu laporan: parameter eksplisit yang valid, selain itu minggu status proyek (p.info.minggu). Tidak pernah Infinity. */
export function reportWeekOf(p: Project, week?: number): number {
  const w = week !== undefined && isFinite(week) ? week : p.info?.minggu ?? 0;
  return Math.max(0, isFinite(w) ? w : 0);
}

export interface EffectiveProgress {
  pct: number;
  week: number | null;
  source: "opname" | "legacy" | "none";
  entryId?: string;
}

// ---------- Jadwal rinci: progres dan biaya bab diwariskan ke pekerjaannya ----------
type Catatan = { prog: Record<string, number>; opname: OpnameEntry[]; act: Record<string, number>; actual: ActualEntry[] };
const catatanMemo = new WeakMap<Project, Catatan>();
/**
 * Catatan lapangan efektif. Saat sebuah bab dirinci menjadi jadwal per pekerjaan, opname yang dulu dicatat pada bab itu
 * berlaku untuk pekerjaan yang belum punya catatan sendiri, dan biaya aktualnya dibagi menurut biaya langsung.
 * Data tersimpan tidak diubah. Proyek tanpa bab dirinci memakai catatan apa adanya.
 */
export function catatanLapangan(p: Project): Catatan {
  const hit = catatanMemo.get(p);
  if (hit) return hit;
  const dasar: Catatan = { prog: p.prog ?? {}, opname: p.commercial?.opname ?? [], act: p.act ?? {}, actual: p.commercial?.actualEntries ?? [] };
  let out = dasar;
  const tercatat = new Set<string>([...Object.keys(dasar.prog), ...Object.keys(dasar.act), ...dasar.opname.map((x) => x?.activityId), ...dasar.actual.map((x) => x?.activityId)]);
  if (tercatat.size && Object.keys(p.sched ?? {}).length) {
    const c = compute(p), dirinci = barisDirinci(p, c);
    if ([...tercatat].some((id) => dirinci.has(id))) {
      // unit = pekerjaan atau sub-bab berjadwal yang tidak dirinci lagi
      const tertutup = new Set<string>(), unit: Row[] = [];
      for (const r of c.rows) {
        if (r.parent && tertutup.has(r.parent)) { tertutup.add(r.id); continue; }
        if (r.type === "item") unit.push(r);
        else if (p.sched[r.id] && !dirinci.has(r.id)) { tertutup.add(r.id); unit.push(r); }
      }
      const leluhur = (r: Row) => { const l: string[] = []; for (let g = r.parent; g; g = c.byId.get(g)?.parent ?? null) if (dirinci.has(g)) l.push(g); return l; };
      const dasarBiaya = new Map<string, number>();
      for (const u of unit) for (const g of leluhur(u)) dasarBiaya.set(g, (dasarBiaya.get(g) ?? 0) + Math.max(0, u.totalDirect));
      const sendiri = new Set([...Object.keys(dasar.prog), ...dasar.opname.map((x) => x?.activityId)]);
      const prog = { ...dasar.prog }, opname = [...dasar.opname], act = { ...dasar.act };
      let actual = dasar.actual.filter((x) => !x || !dirinci.has(x.activityId) || !dasarBiaya.get(x.activityId));
      const bagi: ActualEntry[] = [];
      for (const u of unit) {
        const atas = leluhur(u);
        if (!sendiri.has(u.id)) {
          const g = atas.find((x) => sendiri.has(x));
          if (g) {
            if (typeof dasar.prog[g] === "number") prog[u.id] = dasar.prog[g];
            for (const x of dasar.opname) if (x?.activityId === g) opname.push({ ...x, activityId: u.id });
          }
        }
        for (const g of atas) {
          const total = dasarBiaya.get(g) ?? 0, porsi = total > 0 ? Math.max(0, u.totalDirect) / total : 0;
          if (!porsi) continue;
          if (typeof dasar.act[g] === "number") act[u.id] = (act[u.id] ?? 0) + dasar.act[g] * porsi;
          for (const x of dasar.actual) if (x?.activityId === g) bagi.push({ ...x, id: `${x.id}>${u.id}`, activityId: u.id, amount: x.amount * porsi });
        }
      }
      for (const g of dirinci) if (dasarBiaya.get(g)) delete act[g];
      if (bagi.length) actual = actual.concat(bagi);
      out = { prog, opname, act, actual };
    }
  }
  catatanMemo.set(p, out);
  return out;
}
/** Grup yang punya keturunan berjadwal sendiri: jendelanya hanya menjadi bawaan bagi pekerjaan di bawahnya. */
export function barisDirinci(p: Project, c: Computed = compute(p)): Set<string> {
  const out = new Set<string>();
  for (const r of c.rows) if (p.sched[r.id]) for (let g = r.parent; g && !out.has(g); g = c.byId.get(g)?.parent ?? null) out.add(g);
  return out;
}

/**
 * Satu-satunya resolver progres terpadu (panel lama + register opname), per minggu laporan:
 * entri opname terbesar <= minggu laporan menang; minggu sama -> entri terakhir dalam register menang.
 * Tanpa entri <= minggu laporan, jatuh ke progres lama tak bertanggal (p.prog) apa adanya.
 * Entri > minggu laporan tidak pernah dipakai (termasuk untuk tampilan minggu lampau).
 */
export function effectiveProgressMap(p: Project, week?: number): Map<string, EffectiveProgress> {
  const w = reportWeekOf(p, week);
  const out = new Map<string, EffectiveProgress>();
  const cat = catatanLapangan(p);
  for (const [id, v] of Object.entries(cat.prog)) {
    if (typeof v === "number" && isFinite(v)) out.set(id, { pct: clampPct(v), week: null, source: "legacy" });
  }
  for (const x of cat.opname) {
    if (!x || typeof x.week !== "number" || !isFinite(x.week) || x.week > w) continue;
    const cur = out.get(x.activityId);
    if (!cur || cur.source !== "opname" || x.week >= (cur.week ?? -Infinity)) {
      out.set(x.activityId, { pct: clampPct(x.pct), week: x.week, source: "opname", entryId: x.id });
    }
  }
  return out;
}
export function effectiveProgressAt(p: Project, activityId: string, week?: number): EffectiveProgress {
  return effectiveProgressMap(p, week).get(activityId) ?? { pct: 0, week: null, source: "none" };
}

/**
 * Menulis progres panel lama ke register opname pada minggu laporan (entri baru selalu
 * terappend terakhir, sehingga menang pada minggu yang sama) tanpa menulis balik
 * p.prog lama — nilai lama tetap menjadi fallback untuk minggu sebelum entri itu.
 */
export function withProgressAt(p: Project, activityId: string, pct: number, week?: number, note = "", entryId?: string): Project {
  const entry = {
    id: entryId || `OP-${activityId}-wl${reportWeekOf(p, week)}-${(p.commercial?.opname?.length ?? 0) + 1}`,
    week: reportWeekOf(p, week),
    activityId,
    pct: clampPct(pct),
    note,
  };
  return { ...p, commercial: { ...(p.commercial ?? {}), opname: [...(p.commercial?.opname ?? []), entry] } };
}

/** Biaya aktual terpadu per minggu laporan: legacy p.act (tak bertanggal, fallback) + entri <= minggu laporan. */
export function actualCostAt(p: Project, activityId: string, week?: number): number {
  const w = reportWeekOf(p, week);
  const cat = catatanLapangan(p), legacy = cat.act[activityId];
  const base = typeof legacy === "number" && isFinite(legacy) ? legacy : 0;
  return (
    base +
    cat.actual.reduce((s, x) => {
      if (!x || x.activityId !== activityId || typeof x.week !== "number" || !isFinite(x.week) || x.week > w) return s;
      return s + (typeof x.amount === "number" && isFinite(x.amount) ? x.amount : 0);
    }, 0)
  );
}

/** Rekam progres efektif aktivitas terjadwal untuk snapshot baseline — persis resolver pada minggu laporan yang sama. */
export function progressSnapshotAt(p: Project, week?: number): Record<string, number> {
  const eff = effectiveProgressMap(p, week);
  const out: Record<string, number> = {};
  for (const a of activities(p, week).filter((x) => !x.summary)) out[a.id] = eff.get(a.id)?.pct ?? a.prog;
  return out;
}

export function activityOf(p: Project, c: Computed, id: string | null): string | null {
  let r = id ? c.byId.get(id) : undefined;
  if (!r) return null;
  const daun = new Set(activities(p).filter((a) => !a.summary).map((a) => a.id));
  while (r) {
    if (daun.has(r.id) || p.sched[r.id]) return r.id;
    r = r.parent ? c.byId.get(r.parent) : undefined;
  }
  return null;
}

const actMemo = new WeakMap<Project, Map<number, Act[]>>();
/** Aktivitas pada minggu laporan (default p.info.minggu): progres & aktual terpadu dibatasi minggu itu, tanpa kebocoran masa depan. */
export function activities(p: Project, week?: number): Act[] {
  const w = reportWeekOf(p, week);
  let byWeek = actMemo.get(p);
  if (!byWeek) {
    byWeek = new Map<number, Act[]>();
    actMemo.set(p, byWeek);
  }
  const hit = byWeek.get(w);
  if (hit) return hit;
  const c = compute(p);
  const eff = effectiveProgressMap(p, w);
  const agg = new Map<string, { start: number; end: number; w: number; wp: number; wpl: number; act: number; src: Act["progSource"]; wk: number | null }>();
  const leaves = new Map<string, Act>();
  // Kegiatan daun: bab berjadwal yang belum dirinci, atau pekerjaan. Di bawah bab yang sudah dirinci, pekerjaan tanpa
  // jadwal sendiri mengikuti jendela babnya, sehingga tidak ada yang hilang atau terhitung dua kali.
  const dirinci = barisDirinci(p, c), tertutup = new Set<string>(), jendela = new Map<string, { start: number; dur: number }>();
  for (const r of c.rows) {
    if (r.parent && tertutup.has(r.parent)) { tertutup.add(r.id); continue; }
    const sendiri = p.sched[r.id], warisan = r.parent ? jendela.get(r.parent) : undefined;
    let s: { start: number; dur: number } | undefined = sendiri ?? warisan;
    if (r.type === "group") {
      if (sendiri && !dirinci.has(r.id)) tertutup.add(r.id);
      else { if (s) jendela.set(r.id, s); s = undefined; }
    }
    if (!s) continue;
    const ep = eff.get(r.id) ?? { pct: 0, week: null, source: "none" as const };
    const a: Act = { id: r.id, row: r, start: s.start, end: s.start + s.dur, prog: ep.pct, plan: clamp01((w - s.start) / Math.max(1, s.dur)) * 100, actual: actualCostAt(p, r.id, w), summary: false, progSource: ep.source, progWeek: ep.week };
    leaves.set(r.id, a);
    let par = r.parent;
    while (par) {
      const g = agg.get(par) ?? { start: Infinity, end: -Infinity, w: 0, wp: 0, wpl: 0, act: 0, src: "none" as Act["progSource"], wk: null };
      g.start = Math.min(g.start, a.start);
      g.end = Math.max(g.end, a.end);
      g.w += r.total;
      g.wp += r.total * a.prog;
      g.wpl += r.total * a.plan;
      g.act += a.actual;
      if (a.progSource === "opname") g.src = "opname";
      else if (a.progSource === "legacy" && g.src !== "opname") g.src = "legacy";
      if (a.progWeek !== null) g.wk = g.wk === null ? a.progWeek : Math.max(g.wk, a.progWeek);
      agg.set(par, g);
      par = c.byId.get(par)?.parent ?? null;
    }
  }
  const out: Act[] = [];
  for (const r of c.rows) {
    const l = leaves.get(r.id);
    if (l) out.push(l);
    else {
      const g = agg.get(r.id);
      if (g) out.push({ id: r.id, row: r, start: g.start, end: g.end, prog: g.w ? g.wp / g.w : 0, plan: g.w ? g.wpl / g.w : 0, actual: g.act, summary: true, progSource: g.src, progWeek: g.wk });
    }
  }
  byWeek.set(w, out);
  return out;
}

/** Kurva S rencana: bobot kumulatif (%) per minggu dari distribusi linear tiap aktivitas. */
export function sCurve(p: Project, week?: number): number[] {
  const leaves = activities(p, week).filter((a) => !a.summary);
  const tot = leaves.reduce((s, a) => s + a.row.total, 0) || 1;
  const out: number[] = [];
  for (let t = 0; t <= p.info.durasi; t++) out.push((leaves.reduce((s, a) => s + a.row.total * clamp01((t - a.start) / Math.max(1, a.end - a.start)), 0) / tot) * 100);
  return out;
}

export interface Need {
  r: Resource;
  qty: number;
  amount: number;
}
/** Kebutuhan sumber daya = Σ volume pekerjaan × koefisien AHSP. */
export function resourceNeeds(p: Project): Need[] {
  const c = compute(p);
  const m = new Map<string, Need>();
  for (const r of c.rows) {
    if (r.type !== "item") continue;
    const calc = ahspCalc(r.ahsp, 0, p.priceOv, p);
    if (!calc) continue;
    for (const l of calc.lines) {
      const n = m.get(l.r.id) ?? { r: l.r, qty: 0, amount: 0 };
      n.qty += r.volume * l.coef;
      n.amount = n.qty * l.effPrice;
      m.set(l.r.id, n);
    }
  }
  return [...m.values()].sort((a, b) => a.r.id.localeCompare(b.r.id));
}

export function ahspUsage(c: Computed, code: string): Row[] {
  return c.rows.filter((r) => r.type === "item" && r.ahsp === code);
}

/** Item yang tidak dikenakan pajak ditandai token NONPPN pada uraian (kompatibel R17: peka kapital, tidak menempel huruf/angka/garis bawah).
 * LEGACY jalur browser lama. Jalur kanonis N3 (L20) memakai Item.source token [NONPPN] — lihat
 * hasNonppnSource/isCanonicalNonTaxable/nonppnConfirmationList di ./n3canonical (di-re-export di bawah). */
export const isNonTaxable = (name: string) => /(?:^|[^A-Za-z0-9_])NONPPN(?:$|[^A-Za-z0-9_])/.test(name);
export {
  analysisRate,
  hasNonppnSource,
  isCanonicalNonTaxable,
  nameHasLegacyNonppnToken,
  nonppnConfirmationList,
  projectMarkupPct,
} from "./n3canonical";
export type { NonppnConfirmation } from "./n3canonical";

export interface Summary {
  /** A — Σ Jumlah Harga seluruh pekerjaan (sebelum pajak). */
  a: number;
  /** X — nilai pekerjaan yang tidak dikenakan pajak (token NONPPN). */
  x: number;
  /** Dasar pengenaan pajak = A − X. */
  dpp: number;
  /** Tarif pajak dari pengaturan proyek (bukan konstanta). */
  ppnRate: number;
  /** Pajak = PPN% × DPP. */
  pajak: number;
  /** Total akhir = A + Pajak. */
  totalAkhir: number;
  /** Pembulatan ke bawah kelipatan Rp1.000 (koreksi ditampilkan, bukan disembunyikan). */
  bulat: number;
  pembulatan: number;
  /** Biaya langsung (dasar RAP, harga langsung diasumsikan sudah termasuk penambahan biaya). */
  rap: number;
  /** Jumlah pekerjaan non-NONPPN / seluruh item. */
  taxableItems: number;
  nonTaxItems: number;
}

const sumCache = new WeakMap<Project, Summary>();
/** Satu-satunya sumber perhitungan total proyek — seluruh tampilan (footer, status bar, rekap, laporan) memakai fungsi ini. */
export function summarize(p: Project): Summary {
  const hit = sumCache.get(p);
  if (hit) return hit;
  const c = compute(p);
  let x = 0;
  let taxableItems = 0;
  let nonTaxItems = 0;
  for (const r of c.rows) {
    if (r.type !== "item") continue;
    if (isNonTaxable(r.item.name)) {
      x += r.total;
      nonTaxItems++;
    } else taxableItems++;
  }
  const a = c.total;
  const dpp = a - x;
  const ppnRate = p.info.ppn || 0;
  const pajak = (dpp * ppnRate) / 100;
  const totalAkhir = a + pajak;
  const bulat = Math.floor(totalAkhir / 1000) * 1000;
  const res: Summary = { a, x, dpp, ppnRate, pajak, totalAkhir, bulat, pembulatan: bulat - totalAkhir, rap: c.totalDirect, taxableItems, nonTaxItems };
  sumCache.set(p, res);
  return res;
}

// ---- Gerbang keluaran final (tahap 1 roadmap) -------------------------------------------------
// Galat (sev "error") memblokir keluaran final tender: Workbook Excel, CSV, dan cetak/PDF.
// Simpan draf, snapshot, ekspor JSON proyek, dan seluruh hitung draf TIDAK diblokir — gerbang ini
// hanya dibaca oleh jalur final, bukan oleh compute()/summarize().
/** Seluruh galat pemblokir final beserta ID baris (Issue.id) dan ID komponen pada pesannya. */
export const blockingIssues = (p: Project): Issue[] => compute(p).issues.filter((i) => i.sev === "error");
/** Benar hanya bila tidak ada galat pemblokir; peringatan (mis. volume nol) tidak memblokir. */
export const canFinalize = (p: Project): boolean => blockingIssues(p).length === 0;
/** Pesan blokir siap tampil untuk toast/banner; null bila final diizinkan. */
export function finalBlockMessage(p: Project): string | null {
  const b = blockingIssues(p);
  if (!b.length) return null;
  const head = b.slice(0, 3).map((i) => `${i.id}: ${i.msg}`).join("; ");
  return `Keluaran final diblokir — ${b.length} galat data harus diperbaiki dulu (${head}${b.length > 3 ? " …" : ""}). Draf tetap dapat disimpan.`;
}
