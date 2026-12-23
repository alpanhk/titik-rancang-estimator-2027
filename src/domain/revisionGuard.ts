// Guard revisi termin (agen 2 · validasi U06) — murni, tanpa React/store.
// Kontrak: koordinasi/validasi-api-2.md. Prinsip: termin terbit membekukan dasar
// opname per aktivitas; perubahan lingkup/harga/volume sesudahnya ditahan,
// riwayat lama tanpa snapshot dianggap ambigu (tidak mengarang alokasi).
import { activities, compute, effectiveProgressAt } from "./compute";
import type { Project, TermEntry, WorkItem } from "./types";

export interface FrozenBasisEntry { pct: number; amount: number }

/**
 * Bekukan dasar per aktivitas pada minggu termin.
 * I-PF-02 (J): basis yang dipilih dan didokumentasikan adalah NILAI RAB (opname) aktivitas,
 * yaitu `row.total × pct` — sumber yang sama dengan gross opname/termin. Sebelumnya dipakai
 * `row.totalDirect`, yang untuk baris harga langsung diturunkan dengan membalik markup
 * (`row.direct = row.price / (1 + pc/100)`) sehingga menyimpan angka 104.347,826 untuk
 * aktivitas 120.000. Tidak ada pembalikan markup tersembunyi lagi.
 */
export function snapshotTermBasis(p: Project, week: number): Record<string, FrozenBasisEntry> {
  const basis: Record<string, FrozenBasisEntry> = {};
  if (!p) return basis;
  for (const a of activities(p, week).filter((x) => !x.summary)) {
    const pct = effectiveProgressAt(p, a.id, week).pct;
    if (pct > 0) basis[a.id] = { pct, amount: (a.row.total * pct) / 100 };
  }
  return basis;
}

export interface FrozenInfo {
  frozenIds: Set<string>;
  ambiguousIds: Set<string>;
  terms: TermEntry[];
  maxTermWeek: number;
}

/** Aktivitas tertermin dari snapshot basis; termin lama tanpa basis → ambigu (opname s.d. minggu termin). */
export function frozenInfo(p: Project): FrozenInfo {
  const terms = p?.commercial?.terms ?? [];
  const frozenIds = new Set<string>();
  const ambiguousIds = new Set<string>();
  for (const t of terms) {
    if (t.basis && Object.keys(t.basis).length) {
      for (const id of Object.keys(t.basis)) frozenIds.add(id);
    } else {
      for (const o of p.commercial?.opname ?? []) if (o.week <= t.week) ambiguousIds.add(o.activityId);
    }
  }
  return { frozenIds, ambiguousIds, terms, maxTermWeek: terms.reduce((mx, t) => Math.max(mx, t.week), -1) };
}

/** ID baris item turunan aktivitas terbeku/ambigu (termasuk aktivitas itu sendiri bila item). */
function protectedItemIds(p: Project, frozen: FrozenInfo): Set<string> {
  const protectedActs = new Set([...frozen.frozenIds, ...frozen.ambiguousIds]);
  if (!protectedActs.size) return new Set();
  const c = compute(p);
  const out = new Set<string>();
  for (const row of c.rows) {
    if (row.type !== "item") continue;
    let cur: typeof row | undefined = row;
    while (cur) {
      if (protectedActs.has(cur.id)) { out.add(row.id); break; }
      cur = cur.parent ? c.byId.get(cur.parent) : undefined;
    }
  }
  // Aktivitas itu sendiri dapat berupa item pada data lama.
  for (const id of protectedActs) if (p.items.some((i) => i.id === id)) out.add(id);
  return out;
}

const j = (v: unknown) => JSON.stringify(v ?? null);

function itemValueChanged(a: WorkItem, b: WorkItem): boolean {
  return (
    a.qty !== b.qty || a.qtyExpr !== b.qtyExpr || j(a.vol) !== j(b.vol) ||
    // A12: tabel volume aktif (beserta ref/refIds di dalamnya) adalah dasar
    // perhitungan volume, jadi perubahan pada pekerjaan tertermin ikut ditahan.
    j(a.volTables) !== j(b.volTables) || a.activeVolTableId !== b.activeVolTableId ||
    a.price !== b.price || a.priceExpr !== b.priceExpr || a.ahsp !== b.ahsp ||
    a.unit !== b.unit || j(a.el) !== j(b.el) || a.measure !== b.measure
  );
}

export interface RevisionCheck { ok: boolean; reasons: string[] }

/**
 * Periksa transisi proyek: sesudah termin terbit, perubahan yang menyentuh dasar
 * terbeku (lingkup/volume/harga/penghapusan/opname historis/termin lama) ditolak.
 * Edit tak terkait, pekerjaan baru, dan opname minggu mendatang tetap boleh.
 */
export function checkRevisionChange(before: Project, after: Project): RevisionCheck {
  if (!before || !after || before === after) return { ok: true, reasons: [] };
  const frozen = frozenInfo(before);
  if (!frozen.terms.length) return { ok: true, reasons: [] };
  const reasons: string[] = [];
  const prot = protectedItemIds(before, frozen);
  const afterById = new Map(after.items.map((i) => [i.id, i]));

  for (const it of before.items) {
    if (!prot.has(it.id)) continue;
    const next = afterById.get(it.id);
    if (!next) { reasons.push(`Pekerjaan tertermin "${it.name || it.id}" dihapus`); continue; }
    if (itemValueChanged(it, next)) reasons.push(`Lingkup/volume/harga pekerjaan tertermin "${next.name || it.id}" berubah`);
  }

  // Harga global yang mengenai terbeku: priceOv sumber terpakai AHSP terproteksi.
  const usedRes = new Set<string>();
  for (const it of before.items) {
    if (!prot.has(it.id) || !it.ahsp) continue;
    const def = after.customAhsp?.find((a) => a.code === it.ahsp) ?? before.customAhsp?.find((a) => a.code === it.ahsp);
    def?.comps.forEach(([rid]) => usedRes.add(rid));
  }
  if (j(before.priceOv) !== j(after.priceOv)) {
    const changedKeys = new Set([...Object.keys(before.priceOv ?? {}), ...Object.keys(after.priceOv ?? {})]
      .filter((k) => before.priceOv?.[k] !== after.priceOv?.[k]));
    if ([...changedKeys].some((k) => usedRes.has(k))) reasons.push("Harga manual sumber daya tertermin berubah");
  }
  if (j(before.snapshotProyek?.hargaEfektif) !== j(after.snapshotProyek?.hargaEfektif))
    reasons.push("Harga terkunci (snapshot) proyek berubah");
  if (j(before.info.overhead) !== j(after.info.overhead) || j(before.info.profit) !== j(after.info.profit) ||
      j(before.info.ppn) !== j(after.info.ppn) || j(before.info.priceBookId) !== j(after.info.priceBookId))
    reasons.push("Tarif proyek (overhead/profit/PPN/buku harga) berubah sesudah termin");
  // Komponen AHSP terproteksi berubah definisinya.
  for (const code of new Set(before.items.filter((i) => prot.has(i.id) && i.ahsp).map((i) => i.ahsp!))) {
    const bDef = before.customAhsp?.find((a) => a.code === code);
    const aDef = after.customAhsp?.find((a) => a.code === code);
    if (j(bDef?.comps) !== j(aDef?.comps)) reasons.push(`Komponen AHSP ${code} tertermin berubah`);
  }
  // Harga dasar kustom sumber terpakai berubah.
  for (const rid of usedRes) {
    const bRes = before.customResources?.find((r) => r.id === rid);
    const aRes = after.customResources?.find((r) => r.id === rid);
    if (bRes && aRes && bRes.price !== aRes.price) reasons.push(`Harga dasar sumber daya tertermin ${rid} berubah`);
  }
  // Jadwal aktivitas terbeku berubah. Revisi time schedule yang dibuka secara sadar oleh pengguna dikecualikan.
  for (const aid of after.schedule?.revisi === true ? [] : [...frozen.frozenIds, ...frozen.ambiguousIds]) {
    if (j(before.sched?.[aid]) !== j(after.sched?.[aid])) reasons.push("Jadwal aktivitas tertermin berubah");
  }
  // Opname historis (minggu <= termin terakhir) untuk aktivitas terbeku/ambigu tidak boleh berubah;
  // entri baru pada minggu > termin tetap boleh.
  const bOps = before.commercial?.opname ?? [];
  const aOps = after.commercial?.opname ?? [];
  const aOpById = new Map(aOps.map((o) => [o.id, o]));
  const protActs = new Set([...frozen.frozenIds, ...frozen.ambiguousIds]);
  for (const o of bOps) {
    const next = aOpById.get(o.id);
    if (!next) { if (protActs.has(o.activityId)) reasons.push(`Opname historis aktivitas ${o.activityId} dihapus`); continue; }
    if (protActs.has(o.activityId) && o.week <= frozen.maxTermWeek && j(o) !== j(next))
      reasons.push(`Opname historis aktivitas ${o.activityId} minggu ${o.week} berubah`);
  }
  for (const o of aOps) {
    if (!bOps.some((b) => b.id === o.id) && protActs.has(o.activityId) && o.week <= frozen.maxTermWeek)
      reasons.push(`Opname baru dimundurkan ke minggu termin (${o.week}) untuk aktivitas tertermin`);
  }
  // Termin lama tidak boleh diubah/dihapus; hanya boleh bertambah di akhir.
  const aTerms = after.commercial?.terms ?? [];
  frozen.terms.forEach((t, idx) => {
    if (j(aTerms[idx]) !== j(t)) reasons.push(`Termin terbit "${t.name}" berubah atau terhapus`);
  });

  // Pekerjaan BARU di bawah aktivitas terbeku TIDAK diblokir di sini (kontrak guard:
  // pekerjaan baru tetap boleh) — terdeteksi terpisah oleh addedUnderTermedActivities
  // agar pemanggil dapat meminta tinjau ulang lingkup (U06) tanpa mengubah termin lama.

  if (reasons.length)
    reasons.push("Buat revisi terpisah (duplikasi proyek) untuk perubahan lingkup ini — riwayat termin awal tidak diubah.");
  return { ok: reasons.length === 0, reasons };
}

/**
 * U06 advisory: ID pekerjaan BARU (tidak ada di `before`) yang berada di bawah aktivitas
 * tertermin/ambigu — lingkup bab tertermin berubah walau termin lama tetap utuh.
 * Tidak memblokir (kontrak guard: pekerjaan baru tetap boleh); pemanggil/UI memakai
 * daftar ini untuk meminta tinjau ulang / revisi terpisah.
 */
export function addedUnderTermedActivities(before: Project, after: Project): string[] {
  if (!before || !after || before === after) return [];
  const frozen = frozenInfo(before);
  const protActs = new Set([...frozen.frozenIds, ...frozen.ambiguousIds]);
  if (!protActs.size) return [];
  const prot = protectedItemIds(before, frozen);
  const beforeIds = new Set(before.items.map((i) => i.id));
  const afterRowById = new Map(compute(after).rows.map((r) => [r.id, r]));
  const out: string[] = [];
  for (const it of after.items) {
    if (beforeIds.has(it.id) || it.type !== "item") continue;
    let cur = afterRowById.get(it.id)?.parent ?? null;
    while (cur) {
      if (protActs.has(cur) || prot.has(cur)) { out.push(it.id); break; }
      cur = afterRowById.get(cur)?.parent ?? null;
    }
  }
  return out;
}

export interface ExportReadiness {
  /** Galat integritas layar (compute lokal) — bisa 0 walau ekspor terblokir. */
  integrityErrors: number;
  /** Galat mesin berversi/builder yang memblokir keluaran final. */
  versionedErrors: { id: string; msg: string }[];
  finalizationBlockers: string[];
  /** Daftar alasan blokir siap tampil (versi + finalisasi). */
  blockers: string[];
  exportBlocked: boolean;
  /** Draf/simpan tetap selalu boleh — blokir hanya untuk final. */
  draftAllowed: true;
}

/** Ringkasan satu baris penghalang ekspor untuk tooltip/notice panel; "" bila siap. */
export function exportBlockerSummary(r: ExportReadiness): string {
  if (!r.exportBlocked) return "";
  return `Ekspor final ditahan: ${r.blockers[0] ?? ""}`;
}

/**
 * Pisahkan integritas proyek dari kesiapan ekspor (U09): panel validasi dapat membaca
 * 0 galat layar sementara mesin berversi/builder menolak final dengan daftar masalah.
 * Keduanya dilaporkan terpisah; yang memblokir final adalah versi + penahan revisi.
 */
export function exportReadiness(
  p: Project,
  counts: { integrityErrors: number; versionedErrors: { id: string; msg: string }[] },
): ExportReadiness {
  const fin = finalizationBlockers(p);
  const blockers = [
    ...counts.versionedErrors.map((e) => `${e.id}: ${e.msg}`),
    ...fin,
  ];
  return {
    integrityErrors: counts.integrityErrors,
    versionedErrors: counts.versionedErrors,
    finalizationBlockers: fin,
    blockers,
    exportBlocked: blockers.length > 0,
    draftAllowed: true,
  };
}

/**
 * Penahan finalisasi: termin tanpa snapshot dasar (riwayat lama ambigu) atau aktivitas
 * tertermin yang hilang dari proyek saat ini. Tidak mengarang alokasi pengganti.
 */
export function finalizationBlockers(p: Project): string[] {
  if (!p) return [];
  const frozen = frozenInfo(p);
  const out: string[] = [];
  for (const t of frozen.terms) {
    if (!t.basis || !Object.keys(t.basis).length)
      out.push(`Termin "${t.name}" (minggu ${t.week}) terbit sebelum pembekuan dasar — riwayat opname ambigu dan finalisasi ditahan sampai ditinjau manual`);
  }
  const ids = new Set(p.items.map((i) => i.id));
  for (const id of frozen.frozenIds) if (!ids.has(id)) out.push(`Aktivitas tertermin ${id} tidak lagi ada di proyek — finalisasi ditahan`);
  return out;
}
